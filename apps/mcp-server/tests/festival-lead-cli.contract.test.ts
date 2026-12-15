// Contract festival-setup v2 (accepted 2026-12-15, DEV only), CLI part (§ 4, § 7 row comvenio-cli):
// - the setup state carries the new numbers festleitung (int) and festseite_angelegt (bool); null stays null;
// - cai.event.50.festival_lead reads GET /events/{event_id}/festival-lead (§ 2.3) and sets the whole lead with
//   PUT (§ 2.4), then reads back over § 2.3 and compares the member ids with the sent list (FS-A6): anything else is
//   SAVED_RESPONSE_UNREADABLE, never "saved";
// - the service's codes (§ 2.4: 403, 422, 503; § 2.3: 404, 409) reach the caller as festival_lead_<code> reasons.
// Test identifiers only (the repository is public), no real ones.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { DEVELOPMENT_RELEASED_ACTION_IDS } from "../src/development-only.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";
import { K8_EVENT_ACTION_IDS } from "../src/tools/event-plan/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const SETUP = "cai.event.48.festival_setup" as const;
const LEAD = "cai.event.50.festival_lead" as const;

const club = "a1a1a1a1-1111-4111-8111-111111111111";
const otherClub = "a2a2a2a2-2222-4222-8222-222222222222";
const fest = "b1b1b1b1-1111-4111-8111-111111111111";
const subject = "d1d1d1d1-1111-4111-8111-111111111111";
const resl = "c3c3c3c3-3333-4333-8333-333333333333";
const sepp = "c4c4c4c4-4444-4444-8444-444444444444";
const KEY = "e1e1e1e1-1111-4111-8111-111111111111";

const SETUP_READ = `/events/${fest}/festival-setup`;
const LEAD_PATH = `/events/${fest}/festival-lead`;

const lead = (...entries: { member_id: string; name: string | null; aktiv: boolean | null }[]) => ({
  event_id: fest, festleitung: entries, unvollstaendig: [] as string[],
});
const TWO = lead({ member_id: resl, name: "Resl Testperson", aktiv: true }, { member_id: sepp, name: "Sepp Huber", aktiv: true });
const ONE = lead({ member_id: resl, name: "Resl Testperson", aktiv: true });
const NONE = lead();

const SETUP_V2 = {
  event_id: fest, stand: "2026-12-15T10:00:00+01:00", eingerichtet_at: null, eingerichtet_quelle: null, unvollstaendig: [] as string[], fertig: 2,
  schritte: [
    { schritt: "tage_ort", zustand: "fertig", uebersprungen: false, raum: "gestalten", section: "stammdaten", zahlen: { tage: 3, ort_gesetzt: true } },
    { schritt: "gelaende_bereiche", zustand: "fertig", uebersprungen: false, raum: "gelaende", section: null, zahlen: { bereiche: 2, mit_leitung: 1 } },
    { schritt: "festleitung_team", zustand: "teilweise", uebersprungen: false, raum: "gestalten", section: "festleitung", zahlen: { festleitung: 2, bereiche: 2, mit_leitung: 1 } },
    { schritt: "gestalten", zustand: "offen", uebersprungen: false, raum: "gestalten", section: "festseite", zahlen: { festseite_angelegt: false, festseite_veroeffentlicht: false, oeffentliche_bereiche: 0 } },
  ],
};

type Fail = { status: number; code: "CONFLICT" | "NOT_FOUND" | "VALIDATION_FAILED" | "PERMISSION_DENIED"; body: Record<string, unknown>; nothing_written?: true };
interface Fake { client: any; requests: any[]; answers: Map<string, unknown[]>; fails: Map<string, Fail>; eventClub: string }
function fake(): Fake {
  const state: Fake = { client: null, requests: [], answers: new Map(), fails: new Map(), eventClub: club };
  state.client = {
    timeout_ms: 15000,
    request: async (r: any) => {
      state.requests.push(r);
      const route = `${r.method} ${r.path}`;
      const fail = state.fails.get(route);
      if (fail) {
        throw createConnectorError({ code: fail.code, message: "x", request_id: "synthetic", retryable: false, detail: String(fail.body.code), ...(fail.nothing_written ? { nothing_written: true as const } : {}) });
      }
      const list = state.answers.get(route);
      if (list && list.length > 0) {
        const answer = list.length > 1 ? list.shift() : list[0];
        if (answer instanceof Error) throw answer;
        return answer;
      }
      if (r.method === "GET" && r.path === `/events/${fest}`) return { id: fest, club_id: state.eventClub, title: "Gründungsfest" };
      throw new Error(`unexpected ${route}`);
    },
  };
  return state;
}
const answer = (f: Fake, route: string, ...values: unknown[]) => f.answers.set(route, values);
const capability = {
  subject_id: subject, member_id: "c1c1c1c1-1111-4111-8111-111111111111", club_id: club, department_ids: [], permissions: { manage_events: true, view_events: true, view_members: true },
  sources: [], capability_version: "E".repeat(43), generated_at: "2026-12-15T09:00:00.000Z", observed_at: "2026-12-15T09:00:00.000Z", expires_at: "2099-12-12T12:05:00.000Z",
} as any;
const toolContext = {
  request_id: "f1f1f1f1-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic", subject_id: subject,
  oauth_grant_id: "f2f2f2f2-2222-4222-8222-222222222222", club_id: club, department_id: null, scopes: ["event.write", "event.read"],
  capability_version: "E".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
} as any;
const sets = (f: Fake) => createK8ToolSets({ client: f.client, write_safety: { async execute(_request, mutation) { return mutation(); } } });
const run = (set: ReturnType<typeof sets>, actionId: string, input: Record<string, unknown>) =>
  set.event.execute({ action_id: actionId as never, input: { club_id: club, ...input }, context: toolContext, capability_snapshot: capability, idempotency_key: KEY } as any);
const caught = async (promise: Promise<unknown>) => promise.then(() => null, (error) => error);
const writes = (f: Fake) => f.requests.filter((r) => r.method !== "GET");
const leadReads = (f: Fake) => f.requests.filter((r) => r.method === "GET" && r.path === LEAD_PATH);

describe("§ 4: the setup state with the numbers of v2", () => {
  test("festleitung and festseite_angelegt are shown; zahlen null stays null", async () => {
    const f = fake();
    answer(f, `GET ${SETUP_READ}`, SETUP_V2);
    const result = await run(sets(f), SETUP, { operation: "festival_setup", event_id: fest });
    expect(result.result as unknown).toEqual(SETUP_V2);
    const unknown = { ...SETUP_V2, unvollstaendig: ["umstellung"], schritte: SETUP_V2.schritte.map((s) => s.schritt === "festleitung_team" ? { ...s, zustand: null, zahlen: null } : s) };
    expect(K8_ACTION_SCHEMAS[SETUP].output.parse(unknown)).toEqual(unknown);
  });

  test("the numbers are typed: festleitung a whole number, festseite_angelegt a truth value", () => {
    const output = K8_ACTION_SCHEMAS[SETUP].output;
    const withNumbers = (zahlen: Record<string, unknown>) => ({ ...SETUP_V2, schritte: [{ ...SETUP_V2.schritte[2]!, zahlen }] });
    expect(output.safeParse(withNumbers({ festleitung: "zwei" })).success).toBe(false);
    expect(output.safeParse(withNumbers({ festleitung: -1 })).success).toBe(false);
    expect(output.safeParse(withNumbers({ festseite_angelegt: 1 })).success).toBe(false);
  });
});

describe("§ 2.3, § 2.4: the action of the festival lead, DEV only", () => {
  test("the next free number, get (read) and set (write) with their routes and rights", () => {
    expect(K8_EVENT_ACTION_IDS).toContain(LEAD);
    const ops = K8_ACTION_DEFINITIONS[LEAD].operations;
    expect(Object.keys(ops).sort()).toEqual(["get", "set"]);
    expect(ops.get!.risk_class).toBe("read");
    expect(ops.get!.required_scopes).toEqual(["event.read"]);
    expect(ops.get!.permission_policy.all_of).toEqual(["manage_events"]);
    expect(ops.set!.risk_class).toBe("reversible_write");
    expect(ops.set!.required_scopes).toEqual(["event.write"]);
    expect(ops.set!.permission_policy.all_of).toEqual(["manage_events", "view_members"]);
    expect(ops.set!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET /events/{event_id} preflight",
      "PUT /events/{event_id}/festival-lead mutation",
      "GET /events/{event_id}/festival-lead read",
    ]);
    expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(LEAD)).toBe(true);
    expect(availableIn(LEAD, "development")).toBe(true);
    expect(availableIn(LEAD, "production")).toBe(false);
  });

  test("input: event id, and for set zero to two member ids, nothing else", () => {
    const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[LEAD].input.safeParse({ club_id: club, event_id: fest, ...raw }).success;
    expect(parse({ operation: "get" })).toBe(true);
    expect(parse({ operation: "set", member_ids: [] })).toBe(true);
    expect(parse({ operation: "set", member_ids: [resl] })).toBe(true);
    expect(parse({ operation: "set", member_ids: [resl, sepp] })).toBe(true);
    expect(parse({ operation: "set", member_ids: [resl, sepp, otherClub] })).toBe(false);
    expect(parse({ operation: "set", member_ids: ["Resl"] })).toBe(false);
    expect(parse({ operation: "set" })).toBe(false);
    expect(parse({ operation: "set", member_ids: [resl], name: "Resl" })).toBe(false);
  });

  test("get: one read, the answer unchanged; aktiv null and name null stay null", async () => {
    const f = fake();
    const down = { ...lead({ member_id: resl, name: null, aktiv: null }), unvollstaendig: ["member-service"] };
    answer(f, `GET ${LEAD_PATH}`, down);
    const result = await run(sets(f), LEAD, { operation: "get", event_id: fest });
    expect(result.status).toBe("completed");
    expect(result.result).toEqual(down);
    expect(writes(f)).toEqual([]);
  });

  test("get: a festival of another club is refused before the lead is read", async () => {
    const f = fake();
    f.eventClub = otherClub;
    const error = await caught(run(sets(f), LEAD, { operation: "get", event_id: fest }));
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "event_not_in_club" });
    expect(leadReads(f)).toEqual([]);
  });

  for (const [name, sent, state] of [["two", [resl, sepp], TWO], ["one", [resl], ONE], ["none", [], NONE]] as const) {
    test(`set ${name}: one PUT with the list, then the read-back is the answer`, async () => {
      const f = fake();
      answer(f, `PUT ${LEAD_PATH}`, state);
      answer(f, `GET ${LEAD_PATH}`, state);
      const result = await run(sets(f), LEAD, { operation: "set", event_id: fest, member_ids: sent });
      expect(result.status).toBe("completed");
      expect(writes(f).map((r) => `${r.method} ${r.path}`)).toEqual([`PUT ${LEAD_PATH}`]);
      expect(writes(f)[0].body).toEqual({ member_ids: sent });
      expect(leadReads(f)).toHaveLength(1);
      expect(result.result).toEqual(state);
    });
  }

  const MISMATCH: [string, unknown, unknown][] = [
    ["the read-back has another order", TWO, lead({ member_id: sepp, name: "Sepp Huber", aktiv: true }, { member_id: resl, name: "Resl Testperson", aktiv: true })],
    ["the read-back misses a person", TWO, ONE],
    ["the write answer of another form", { ok: true }, TWO],
    ["the read-back of another form", TWO, { festleitung: "Resl" }],
    ["the read-back fails", TWO, createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "down", request_id: "synthetic", retryable: true })],
  ];
  for (const [name, written, readBack] of MISMATCH) {
    test(`set, ${name}: no success, one write (FS-A6)`, async () => {
      const f = fake();
      answer(f, `PUT ${LEAD_PATH}`, written);
      answer(f, `GET ${LEAD_PATH}`, readBack);
      const error = await caught(run(sets(f), LEAD, { operation: "set", event_id: fest, member_ids: [resl, sepp] }));
      expect(error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
      expect(writes(f)).toHaveLength(1);
    });
  }

  test("§ 2.3, § 2.4 codes: their reasons with sentences, nothing read back", async () => {
    for (const [status, code, service, reason, nothing] of [
      [403, "PERMISSION_DENIED", "festleitung_auswahl_ohne_recht", "festival_lead_auswahl_ohne_recht", false],
      [422, "VALIDATION_FAILED", "festleitung_zu_viele", "festival_lead_zu_viele", false],
      [422, "VALIDATION_FAILED", "festleitung_doppelt", "festival_lead_doppelt", false],
      [422, "VALIDATION_FAILED", "festleitung_kein_mitglied", "festival_lead_kein_mitglied", false],
      [503, "CONFLICT", "festleitung_nicht_pruefbar", "festival_lead_nicht_pruefbar", true],
      [409, "CONFLICT", "keine_festwurzel", "festival_lead_keine_festwurzel", false],
      [409, "CONFLICT", "kein_fest", "festival_lead_kein_fest", false],
      [404, "NOT_FOUND", "nicht_gefunden", "festival_lead_nicht_gefunden", false],
    ] as const) {
      const f = fake();
      f.fails.set(`PUT ${LEAD_PATH}`, { status, code, body: { code: service }, ...(nothing ? { nothing_written: true as const } : {}) });
      const error = await caught(run(sets(f), LEAD, { operation: "set", event_id: fest, member_ids: [resl] }));
      expect(error).toMatchObject({ code, detail: reason });
      expect(leadReads(f)).toEqual([]);
      const shown = publicToolError(toolContext, "https://mcp.example", error, "write", LEAD);
      expect((shown.structuredContent as any).detail).toBe(reason);
      expect(publicReasonSentence(code, reason, "de")).toBeTruthy();
      expect(publicReasonSentence(code, reason, "en")).toBeTruthy();
    }
  });

  test("get: 404, 409 with their reasons", async () => {
    for (const [status, code, service, reason] of [
      [404, "NOT_FOUND", "nicht_gefunden", "festival_lead_nicht_gefunden"],
      [409, "CONFLICT", "kein_fest", "festival_lead_kein_fest"],
    ] as const) {
      const f = fake();
      f.fails.set(`GET ${LEAD_PATH}`, { status, code, body: { code: service } });
      const error = await caught(run(sets(f), LEAD, { operation: "get", event_id: fest }));
      expect(error).toMatchObject({ code, detail: reason });
    }
  });
});

describe("§ 4: documentation", () => {
  for (const file of ["docs/veranstaltungen.md", "docs/en/veranstaltungen.md"]) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      expect(text).toContain(LEAD);
      expect(text).toContain("festleitung_team");
    });
  }
  for (const file of ["docs/fehlerbilder.md", "docs/en/fehlerbilder.md"]) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      for (const reason of ["festival_lead_auswahl_ohne_recht", "festival_lead_kein_mitglied", "festival_lead_nicht_pruefbar"]) {
        expect(text).toContain(reason);
      }
    });
  }
});
