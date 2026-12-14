// festival-announcement v1.1 § 8 (accepted for DEV only, 2026-12-14): cai.event.46.announce and
// cai.event.47.supply_requests. announce asks the event-service only for its preview (§ 2.6); only the
// confirmation sends (§ 2.1.1) with the bound vorschau_id and a schluessel formed from the idempotency key.
// 201 and 200 are success; 409 empfaenger_geaendert names the new count and asks for a new confirmation,
// the CLI never sends again by itself. supply_requests reads the list and the own requests, reports and
// takes over, brings or gives back with the version. Every code of § 10 reaches the caller with a reason.
import { describe, expect, test } from "bun:test";

import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { DEVELOPMENT_RELEASED_ACTION_IDS } from "../src/development-only.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { festivalKey } from "../src/tools/event-plan/festival-durchsage.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";
import { K8_EVENT_ACTION_IDS } from "../src/tools/event-plan/types.ts";

const ANNOUNCE = "cai.event.46.announce" as const;
const SUPPLY = "cai.event.47.supply_requests" as const;
// Placeholder ids only (public repository).
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const fest = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const request = "44444444-4444-4444-8444-444444444444";
const preview = "55555555-5555-4555-8555-555555555555";
const newPreview = "66666666-6666-4666-8666-666666666666";
const announcement = "77777777-7777-4777-8777-777777777777";
const subject = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

type Fail = { status: number; code: "CONFLICT" | "NOT_FOUND" | "VALIDATION_FAILED" | "PERMISSION_DENIED" | "RATE_LIMITED"; body: Record<string, unknown>; nothing_written?: true };
interface Fake { client: any; requests: any[]; answers: Map<string, unknown>; fails: Map<string, Fail>; eventClub: string }

function fake(): Fake {
  const state: Fake = { client: null, requests: [], answers: new Map(), fails: new Map(), eventClub: club };
  state.client = {
    timeout_ms: 15000,
    request: async (r: any) => {
      state.requests.push(r);
      const route = `${r.method} ${r.path}`;
      const fail = state.fails.get(route);
      if (fail) {
        // As the client does: the coded body goes to on_error_detail, the error names the code.
        r.on_error_detail?.(fail.status, fail.body);
        throw createConnectorError({
          code: fail.code, message: "x", request_id: "synthetic", retryable: false, detail: String(fail.body.code),
          ...(fail.nothing_written ? { nothing_written: true as const } : {}),
        });
      }
      if (state.answers.has(route)) return state.answers.get(route);
      if (r.method === "GET" && r.path === `/events/${fest}`) return { id: fest, club_id: state.eventClub, title: "Gründungsfest" };
      if (r.method === "GET" && r.path === `/events/areas/${area}`) return { id: area, event_id: fest, name: "Schank 1" };
      throw new Error(`unexpected ${route}`);
    },
  };
  return state;
}

const capability = {
  subject_id: subject, member_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", club_id: club, department_ids: [], permissions: { manage_events: true },
  sources: [], capability_version: "E".repeat(43), generated_at: "2026-12-14T12:00:00.000Z", observed_at: "2026-12-14T12:00:00.000Z", expires_at: "2099-12-12T12:05:00.000Z",
} as any;
const toolContext = {
  request_id: "11111111-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic", subject_id: subject,
  oauth_grant_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", club_id: club, department_id: null, scopes: ["event.write", "event.read"],
  capability_version: "E".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
} as any;
const sets = (f: Fake) => createK8ToolSets({ client: f.client, write_safety: { async execute(_request, mutation) { return mutation(); } } });
const run = (set: ReturnType<typeof sets>, actionId: string, input: Record<string, unknown>, key: string | null = KEY) =>
  set.event.execute({ action_id: actionId as never, input: { club_id: club, ...input }, context: toolContext, capability_snapshot: capability, idempotency_key: key } as any);
const writes = (f: Fake, path?: string) => f.requests.filter((r) => r.method !== "GET" && (path === undefined || r.path === path));
const caught = async (promise: Promise<unknown>) => promise.then(() => null, (error) => error);

const ANNOUNCE_TEXT = { event_id: fest, text: "TEST: Bitte alle um 18 Uhr zum Festzelt.", ziel: "im_dienst" };
const previewAnswer = { vorschau_id: preview, adressiert: 31, gueltig_bis: "2026-12-14T18:05:00+01:00", push: { title: "Durchsage: Gründungsfest", body: "TEST: Bitte alle um 18 Uhr zum Festzelt." } };
const sentAnswer = { id: announcement, adressiert: 31, versand: "angenommen", gesendet_at: "2026-12-14T17:00:30+00:00", gelesen: 0 };
const VORSCHAU = `/events/${fest}/announcements/vorschau`;
const SEND = `/events/${fest}/announcements`;

describe("festival-announcement v1.1 § 8: the two actions are defined, DEV only", () => {
  test("the next free numbers of the event actions", () => {
    expect(K8_EVENT_ACTION_IDS).toContain(ANNOUNCE);
    expect(K8_EVENT_ACTION_IDS).toContain(SUPPLY);
  });

  test("announce is a critical write with the confirmation; list needs manage_events, mine any member", () => {
    const ops = K8_ACTION_DEFINITIONS[ANNOUNCE].operations;
    expect(Object.keys(ops).sort()).toEqual(["announce", "list", "mine"]);
    expect(ops.announce!.risk_class).toBe("critical_write");
    expect(ops.announce!.execution_gate).toBe("event_confirmation");
    expect(ops.announce!.permission_policy.all_of).toEqual(["manage_events"]);
    expect(ops.announce!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET /events/{event_id} preflight",
      "POST /events/{event_id}/announcements/vorschau preflight",
      "POST /events/{event_id}/announcements mutation",
    ]);
    expect(ops.list!.permission_policy.all_of).toEqual(["manage_events"]);
    expect(ops.mine!.permission_policy.all_of).toEqual([]);
  });

  test("supply_requests: the reads, report and the three state changes without a confirmation", () => {
    const ops = K8_ACTION_DEFINITIONS[SUPPLY].operations;
    expect(Object.keys(ops).sort()).toEqual(["gebracht", "list", "mine", "report", "uebernehmen", "zurueckgeben"]);
    for (const name of ["report", "uebernehmen", "gebracht", "zurueckgeben"]) {
      expect(ops[name]!.risk_class).toBe("reversible_write");
      expect(ops[name]!.permission_policy.all_of).toEqual([]);
    }
    expect(ops.list!.permission_policy.all_of).toEqual([]);
  });

  test("only on DEV", () => {
    for (const id of [ANNOUNCE, SUPPLY]) {
      expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(id)).toBe(true);
      expect(availableIn(id, "development")).toBe(true);
      expect(availableIn(id, "production")).toBe(false);
    }
  });

  test("input: the circle, areas only with bereiche, text 1–180 characters", () => {
    const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[ANNOUNCE].input.safeParse({ club_id: club, operation: "announce", ...raw }).success;
    expect(parse(ANNOUNCE_TEXT)).toBe(true);
    expect(parse({ ...ANNOUNCE_TEXT, ziel: "bereiche", area_ids: [area] })).toBe(true);
    expect(parse({ ...ANNOUNCE_TEXT, ziel: "bereiche" })).toBe(false);
    expect(parse({ ...ANNOUNCE_TEXT, area_ids: [area] })).toBe(false);
    expect(parse({ ...ANNOUNCE_TEXT, ziel: "verein" })).toBe(false);
    expect(parse({ ...ANNOUNCE_TEXT, text: "x".repeat(181) })).toBe(false);
    expect(parse({ ...ANNOUNCE_TEXT, text: "  " })).toBe(false);
  });
});

describe("announce: preview first, sending only with the confirmation (W3-A2)", () => {
  test("announce without confirm calls only the preview and shows count, circle and push", async () => {
    const f = fake();
    f.answers.set(`POST ${VORSCHAU}`, previewAnswer);
    const result = await run(sets(f), ANNOUNCE, { operation: "announce", ...ANNOUNCE_TEXT });
    expect(result.status).toBe("confirmation_required");
    expect(writes(f).map((r) => r.path)).toEqual([VORSCHAU]);
    expect(writes(f)[0].body).toEqual({ text: ANNOUNCE_TEXT.text, ziel: "im_dienst" });
    const shown = (result.result as any).preview;
    expect(shown.affected_count).toBe(31);
    expect(shown.safe_summary).toContain("31");
    const effect = shown.effects.find((e: any) => e.type === "festival_announcement");
    expect(effect).toMatchObject({ adressiert: 31, ziel: "im_dienst", push_title: "Durchsage: Gründungsfest", push_body: ANNOUNCE_TEXT.text, gueltig_bis: previewAnswer.gueltig_bis });
  });

  test("confirm sends once with the bound vorschau_id and the schluessel formed from the idempotency key; 201 and 200 are success", async () => {
    for (const status of [201, 200]) {
      const f = fake();
      f.answers.set(`POST ${VORSCHAU}`, previewAnswer);
      f.answers.set(`POST ${SEND}`, { ...sentAnswer, ...(status === 200 ? { versand: "ausstehend" } : {}) });
      const set = sets(f);
      const first = await run(set, ANNOUNCE, { operation: "announce", ...ANNOUNCE_TEXT });
      const { preview_id, confirmation_token } = (first.result as any).preview;
      const done = await run(set, ANNOUNCE, { operation: "announce", ...ANNOUNCE_TEXT, confirmation: { preview_id, confirmation_token } });
      expect(done.status).toBe("completed");
      expect((done.result as any).id).toBe(announcement);
      // The confirmation asks for no second preview: one preview, one send.
      expect(writes(f).map((r) => r.path)).toEqual([VORSCHAU, SEND]);
      expect(writes(f, SEND)[0].body).toEqual({ text: ANNOUNCE_TEXT.text, ziel: "im_dienst", vorschau_id: preview, schluessel: festivalKey("announce", KEY) });
    }
  });

  test("the schluessel is a UUID, the same for the same idempotency key, another for another key", () => {
    expect(festivalKey("announce", KEY)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
    expect(festivalKey("announce", KEY)).toBe(festivalKey("announce", KEY));
    expect(festivalKey("announce", KEY)).not.toBe(festivalKey("announce", "bbbbbbbb-0000-4000-8000-000000000000"));
    expect(festivalKey("announce", KEY)).not.toBe(festivalKey("supply", KEY));
  });

  test("409 empfaenger_geaendert names the new count and sends nothing again by itself", async () => {
    const f = fake();
    f.answers.set(`POST ${VORSCHAU}`, previewAnswer);
    f.fails.set(`POST ${SEND}`, { status: 409, code: "CONFLICT", body: { code: "empfaenger_geaendert", adressiert: 32, vorschau_id: newPreview, gueltig_bis: "2026-12-14T18:06:00+01:00" } });
    const set = sets(f);
    const first = await run(set, ANNOUNCE, { operation: "announce", ...ANNOUNCE_TEXT });
    const { preview_id, confirmation_token } = (first.result as any).preview;
    const error = await caught(run(set, ANNOUNCE, { operation: "announce", ...ANNOUNCE_TEXT, confirmation: { preview_id, confirmation_token } }));
    expect(error).toMatchObject({ code: "CONFLICT", detail: "festival_announcement_empfaenger_geaendert (adressiert: 32)", nothing_written: true });
    expect(writes(f, SEND)).toHaveLength(1);
    const shown = publicToolError(toolContext, "https://mcp.example", error, "write", ANNOUNCE);
    expect((shown.structuredContent as any).detail).toBe("festival_announcement_empfaenger_geaendert (adressiert: 32)");
    expect(shown.content[0]!.type === "text" && shown.content[0]!.text).toContain("Grund: festival_announcement_empfaenger_geaendert (adressiert: 32)");
  });

  test("a text with a phone number or a mail address is refused at the preview with its reason", async () => {
    for (const grund of ["telefonnummer", "email"]) {
      const f = fake();
      f.fails.set(`POST ${VORSCHAU}`, { status: 422, code: "VALIDATION_FAILED", body: { code: "text_unzulaessig", grund } });
      const error = await caught(run(sets(f), ANNOUNCE, { operation: "announce", ...ANNOUNCE_TEXT }));
      expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: `festival_announcement_text_${grund}` });
      expect(publicReasonSentence("VALIDATION_FAILED", `festival_announcement_text_${grund}`, "de")).toBeTruthy();
    }
  });

  test("a festival of another club is refused before the preview", async () => {
    const f = fake();
    f.eventClub = otherClub;
    const error = await caught(run(sets(f), ANNOUNCE, { operation: "announce", ...ANNOUNCE_TEXT }));
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "event_not_in_club" });
    expect(writes(f)).toEqual([]);
  });

  test("a 201 without the contract's form is no success (SAVED_RESPONSE_UNREADABLE in the runtime)", async () => {
    const f = fake();
    f.answers.set(`POST ${VORSCHAU}`, previewAnswer);
    f.answers.set(`POST ${SEND}`, { ok: true });
    const set = sets(f);
    const first = await run(set, ANNOUNCE, { operation: "announce", ...ANNOUNCE_TEXT });
    const { preview_id, confirmation_token } = (first.result as any).preview;
    const error = await caught(run(set, ANNOUNCE, { operation: "announce", ...ANNOUNCE_TEXT, confirmation: { preview_id, confirmation_token } }));
    expect(error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  test("list carries the read count as a number only, mine the own read time", async () => {
    const f = fake();
    f.answers.set(`GET ${SEND}`, [{ id: announcement, text: "TEST", ziel: "alle", area_ids: [], adressiert: 31, gelesen: 24, versand: "angenommen", versand_status: "angenommen", gesendet_at: "2026-12-14T17:00:30+00:00", leser: ["x"] }]);
    f.answers.set(`GET ${SEND}/mine`, [{ id: announcement, event_id: fest, text: "TEST", gesendet_at: "2026-12-14T17:00:30+00:00", gelesen_at: null }]);
    const list = await run(sets(f), ANNOUNCE, { operation: "list", event_id: fest });
    expect(list.result).toEqual([{ id: announcement, text: "TEST", ziel: "alle", area_ids: [], adressiert: 31, gelesen: 24, versand: "angenommen", gesendet_at: "2026-12-14T17:00:30+00:00" }]);
    const mine = await run(sets(f), ANNOUNCE, { operation: "mine", event_id: fest });
    expect((mine.result as any[])[0]).toMatchObject({ id: announcement, gelesen_at: null });
  });
});

describe("supply_requests (§ 6)", () => {
  const view = { id: request, status: "offen", version: 0, artikel_name: "Spezi", menge: 2, einheit: "kiste", dringlichkeit: "fehlt_jetzt", offen_seit: "2026-12-14T17:00:00+00:00", gebracht_at: null, area_id: area, bereich: "Schank 1", hinweis: null, uebernommen_at: null, ist_meine_uebernahme: false };

  test("list asks with the status filter after the club check", async () => {
    const f = fake();
    f.answers.set(`GET /events/${fest}/supply-requests`, [view]);
    const result = await run(sets(f), SUPPLY, { operation: "list", event_id: fest, status: "offen" });
    expect(result.result).toEqual([view]);
    const sent = f.requests.find((r) => r.path === `/events/${fest}/supply-requests`);
    expect(sent.query).toEqual({ status: "offen" });
  });

  test("report sends the fields and a schluessel formed from the idempotency key", async () => {
    const f = fake();
    f.answers.set(`POST /events/areas/${area}/supply-requests`, { id: request, status: "offen", versand: "angenommen", artikel_name: "Eis" });
    const result = await run(sets(f), SUPPLY, { operation: "report", area_id: area, artikel_art: "betrieb", betrieb: "eis", menge: 2, einheit: "sack", dringlichkeit: "bald" });
    expect(result.result).toEqual({ id: request, status: "offen", versand: "angenommen", artikel_name: "Eis" });
    expect(writes(f)[0].body).toEqual({ artikel_art: "betrieb", betrieb: "eis", menge: 2, einheit: "sack", dringlichkeit: "bald", schluessel: festivalKey("supply", KEY) });
  });

  test("report input: fields per article kind, 1–99, the fixed units", () => {
    const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[SUPPLY].input.safeParse({ club_id: club, operation: "report", area_id: area, menge: 1, einheit: "kiste", dringlichkeit: "bald", ...raw }).success;
    expect(parse({ artikel_art: "karte", menu_item_id: request, day_event_id: fest })).toBe(true);
    expect(parse({ artikel_art: "karte", menu_item_id: request })).toBe(false);
    expect(parse({ artikel_art: "betrieb", betrieb: "glaeser" })).toBe(true);
    expect(parse({ artikel_art: "betrieb", betrieb: "glaeser", menu_item_id: request })).toBe(false);
    expect(parse({ artikel_art: "sonstiges", artikel_text: "Servietten" })).toBe(true);
    expect(parse({ artikel_art: "sonstiges", artikel_text: "Servietten", menge: 100 })).toBe(false);
    expect(parse({ artikel_art: "betrieb", betrieb: "eis", einheit: "liter" })).toBe(false);
    expect(parse({ artikel_art: "betrieb", betrieb: "eis", hinweis: "x".repeat(81) })).toBe(false);
  });

  test("409 schon_gemeldet names count and unit; trotzdem goes on", async () => {
    const f = fake();
    f.fails.set(`POST /events/areas/${area}/supply-requests`, { status: 409, code: "CONFLICT", body: { code: "schon_gemeldet", id: request, status: "offen", offen_seit: "2026-12-14T17:00:00+00:00", menge: 2, einheit: "kiste" } });
    const error = await caught(run(sets(f), SUPPLY, { operation: "report", area_id: area, artikel_art: "betrieb", betrieb: "eis", menge: 2, einheit: "kiste", dringlichkeit: "bald" }));
    expect(error).toMatchObject({ code: "CONFLICT", detail: "festival_supply_schon_gemeldet (menge: 2, einheit: kiste)" });
    const shown = publicToolError(toolContext, "https://mcp.example", error, "write", SUPPLY);
    expect((shown.structuredContent as any).detail).toBe("festival_supply_schon_gemeldet (menge: 2, einheit: kiste)");
  });

  test("uebernehmen sends the version, after checking that the request belongs to the festival", async () => {
    const f = fake();
    f.answers.set(`GET /events/${fest}/supply-requests`, [view]);
    f.answers.set(`POST /events/supply-requests/${request}/uebernehmen`, { ...view, status: "uebernommen", version: 1, ist_meine_uebernahme: true });
    const result = await run(sets(f), SUPPLY, { operation: "uebernehmen", event_id: fest, request_id: request, version: 0 });
    expect((result.result as any).status).toBe("uebernommen");
    expect(writes(f)[0].body).toEqual({ version: 0 });
  });

  test("a request that is not in this festival's list is refused before the write", async () => {
    const f = fake();
    f.answers.set(`GET /events/${fest}/supply-requests`, []);
    const error = await caught(run(sets(f), SUPPLY, { operation: "gebracht", event_id: fest, request_id: request, version: 1 }));
    expect(error).toMatchObject({ code: "NOT_FOUND", detail: "festival_supply_nicht_gefunden" });
    expect(writes(f)).toEqual([]);
  });

  test("403 nicht_deine_uebernahme and the 409 of the state reach the caller with a reason", async () => {
    const cases: Array<[Fail, string, string]> = [
      [{ status: 403, code: "PERMISSION_DENIED", body: { code: "nicht_deine_uebernahme" } }, "PERMISSION_DENIED", "festival_supply_nicht_deine_uebernahme"],
      [{ status: 409, code: "CONFLICT", body: { code: "schon_uebernommen", meldung: view } }, "CONFLICT", "festival_supply_schon_uebernommen"],
      [{ status: 409, code: "CONFLICT", body: { code: "schon_gebracht", meldung: view } }, "CONFLICT", "festival_supply_schon_gebracht"],
      [{ status: 409, code: "CONFLICT", body: { code: "stand_veraltet", meldung: view } }, "CONFLICT", "festival_supply_stand_veraltet"],
    ];
    for (const [fail, code, detail] of cases) {
      const f = fake();
      f.answers.set(`GET /events/${fest}/supply-requests`, [view]);
      f.fails.set(`POST /events/supply-requests/${request}/zurueckgeben`, fail);
      const error = await caught(run(sets(f), SUPPLY, { operation: "zurueckgeben", event_id: fest, request_id: request, version: 1 }));
      expect(error).toMatchObject({ code, detail });
      const shown = publicToolError(toolContext, "https://mcp.example", error, "write", SUPPLY);
      expect((shown.structuredContent as any).detail).toBe(detail);
    }
  });
});

describe("every code of § 10 has a reviewed sentence", () => {
  const announceCodes: Array<[string, string]> = [
    ["VALIDATION_FAILED", "vorschau_fehlt"], ["VALIDATION_FAILED", "feld_unzulaessig"], ["VALIDATION_FAILED", "keine_empfangenden"],
    ["VALIDATION_FAILED", "zu_viele_empfangende"], ["NOT_FOUND", "vorschau_unbekannt"], ["CONFLICT", "vorschau_passt_nicht"],
    ["CONFLICT", "vorschau_abgelaufen"], ["CONFLICT", "vorschau_verbraucht"], ["CONFLICT", "empfaenger_geaendert"],
    ["CONFLICT", "keine_festwurzel"], ["CONFLICT", "schluessel_belegt"],
  ];
  const supplyCodes: Array<[string, string]> = [
    ["VALIDATION_FAILED", "feld_unzulaessig"], ["VALIDATION_FAILED", "artikel_nicht_auf_karte"], ["CONFLICT", "schon_gemeldet"],
    ["CONFLICT", "schluessel_belegt"], ["CONFLICT", "schon_uebernommen"], ["CONFLICT", "schon_gebracht"], ["CONFLICT", "stand_veraltet"],
    ["CONFLICT", "keine_festwurzel"], ["PERMISSION_DENIED", "nicht_deine_uebernahme"], ["NOT_FOUND", "nicht_gefunden"],
  ];
  test("announce and supply codes, both languages", () => {
    for (const [code, word] of announceCodes) {
      expect(publicReasonSentence(code as never, `festival_announcement_${word}`, "de")).toBeTruthy();
      expect(publicReasonSentence(code as never, `festival_announcement_${word}`, "en")).toBeTruthy();
    }
    for (const [code, word] of supplyCodes) {
      expect(publicReasonSentence(code as never, `festival_supply_${word}`, "de")).toBeTruthy();
      expect(publicReasonSentence(code as never, `festival_supply_${word}`, "en")).toBeTruthy();
    }
    expect(publicReasonSentence("CONFLICT", "empfaenger_nicht_ermittelbar", "de")).toBeTruthy();
    expect(publicReasonSentence("CONFLICT", "pruefung_nicht_moeglich", "de")).toBeTruthy();
  });

  test("each service code is renamed for its action", async () => {
    for (const [code, word] of announceCodes) {
      const f = fake();
      f.fails.set(`POST ${VORSCHAU}`, { status: 409, code: code as never, body: { code: word } });
      const error = await caught(run(sets(f), ANNOUNCE, { operation: "announce", ...ANNOUNCE_TEXT }));
      expect(error.detail.startsWith(`festival_announcement_${word}`)).toBe(true);
    }
  });
});
