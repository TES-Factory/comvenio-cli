// event-loeschen v1 § 2.1, § 7, § 11 (accepted for DEV only, 2026-12-13), stage 1: cai.event.45.event_delete
// with its only operation preview. It runs the event-service's dry run (a stored report, nothing is deleted)
// without a confirmation, passes the report on and sums it up. The service's refusals reach the caller as
// reviewed reasons event_delete_<code>. run, status, deleted_list and restore follow in stage 2.
import { describe, expect, test } from "bun:test";

import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { DEVELOPMENT_RELEASED_ACTION_IDS } from "../src/development-only.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";
import { K8_EVENT_ACTION_IDS } from "../src/tools/event-plan/types.ts";

type Args = Parameters<typeof executeK8Operation>;
const DELETE = "cai.event.45.event_delete" as const;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const day = "22222222-2222-4222-8222-222222222222";
const runId = "44444444-4444-4444-8444-444444444444";
const subject = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const person = "cccccccc-cccc-4ccc-8ccc-cccccccccc01";
const HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);
const context = { club_id: club, subject_id: subject, request_id: "synthetic" } as Args[3];
const PATH = `/events/${day}/deletion/dry-run`;

// The stage-1 answer of the event-service (§ 2.1 plus stufe, geprueft/hinweis per service, teilwert/markiert/codes per kind).
const report = () => ({
  vertrag: "event-loeschen/1",
  stufe: 1,
  deletion_run_id: runId,
  art: "festtag",
  event_id: day,
  event_ids: [day],
  plan_hash: HASH,
  gueltig_bis: "2026-12-13T12:15:00+00:00",
  bestaetigungen_noetig: ["veroeffentlicht", "eingeteilte_betroffen"],
  gesperrt: [
    { service: "tournament-service", code: "dienst_nicht_pruefbar", anzahl: 1 },
    { service: "event-service", code: "fremde_zuordnung", anzahl: 2 },
  ],
  dienste: [
    {
      service: "event-service", vertrag: "event-loeschen/1", plan_hash: OTHER_HASH, geprueft: true, hinweis: null,
      arten: [
        { art: "event_areas", loeschen: 3, nur_verbergen: 0, bleibt: 1, sperrt: 2, schon_geloescht: 1, teilwert: 2, markiert: 0, codes: ["fremde_zuordnung"] },
        { art: "event_page_preview_links", loeschen: 0, nur_verbergen: 4, bleibt: 0, sperrt: 0, schon_geloescht: 0, teilwert: 0, markiert: 1, codes: [] },
      ],
    },
    { service: "tournament-service", vertrag: "event-loeschen/1", plan_hash: null, geprueft: false, hinweis: "nicht geprüft (Stufe 3)", arten: [] },
  ],
  personen_betroffen: { eingeteilte: 3, eingeladene: 2 },
  im_betrieb: null,
  benachrichtigung_vorgabe: true,
  recht_wurzel_noetig: false,
});

interface Fake { client: Args[4]; requests: any[]; answer: unknown; fail: { status: number; code: "CONFLICT" | "NOT_FOUND" | "VALIDATION_FAILED" | "PERMISSION_DENIED"; detail: unknown } | null; event: Record<string, unknown> }
function fake(event: Record<string, unknown> = {}): Fake {
  const state: Fake = { client: null as never, requests: [], answer: report(), fail: null, event };
  state.client = {
    request: async (r: any) => {
      state.requests.push(r);
      if (r.method === "GET" && r.path === `/events/${day}`) return { id: day, club_id: club, title: "Festtag Samstag", parent_event_id: "33333333-3333-4333-8333-333333333333", ...state.event };
      if (r.method === "POST" && r.path === PATH) {
        if (state.fail) {
          // As the client does: a coded detail object goes to on_error_detail, the error names the code.
          const coded = state.fail.detail;
          if (coded !== null && typeof coded === "object") r.on_error_detail?.(state.fail.status, coded);
          const detail = coded !== null && typeof coded === "object" ? String((coded as { code?: unknown }).code) : undefined;
          throw createConnectorError({ code: state.fail.code, message: "x", request_id: "synthetic", retryable: false, ...(detail ? { detail } : {}) });
        }
        return state.answer;
      }
      throw new Error(`unexpected ${r.method} ${r.path}`);
    },
  } as unknown as Args[4];
  return state;
}
const input = (raw: Record<string, unknown> = {}) => K8_ACTION_SCHEMAS[DELETE].input.parse({ club_id: club, operation: "preview", event_id: day, ...raw }) as Args[2];
const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[DELETE].input.safeParse({ club_id: club, ...raw });
const writes = (f: Fake) => f.requests.filter((r) => r.method !== "GET");
const outputOk = (value: unknown) => {
  const parsed = K8_ACTION_SCHEMAS[DELETE].output.safeParse(value);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues.slice(0, 3)));
  return true;
};

const capability = {
  subject_id: subject, member_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", club_id: club, department_ids: [], permissions: { manage_events: true },
  sources: [], capability_version: "E".repeat(43), generated_at: "2026-12-13T12:00:00.000Z", observed_at: "2026-12-13T12:00:00.000Z", expires_at: "2099-12-12T12:05:00.000Z",
} as any;
const toolContext = {
  request_id: "11111111-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic", subject_id: subject,
  oauth_grant_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", club_id: club, department_id: null, scopes: ["event.write", "event.read"],
  capability_version: "E".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
} as any;
const call = (f: Fake, raw: Record<string, unknown> = {}) =>
  createK8ToolSets({ client: f.client, write_safety: { async execute(_request, mutation) { return mutation(); } } }).event
    .execute({ action_id: DELETE as never, input: { club_id: club, operation: "preview", event_id: day, ...raw }, context: toolContext, capability_snapshot: capability });

describe("event-loeschen v1 § 7: cai.event.45.event_delete is defined, stage 1 preview only, DEV only", () => {
  test("the next free number of the event actions", () => {
    expect(K8_EVENT_ACTION_IDS).toContain(DELETE);
    expect(K8_EVENT_ACTION_IDS.filter((id) => id.startsWith("cai.event.45."))).toEqual([DELETE]);
  });

  test("only preview: reversible_write, no confirmation, the dry-run route after the club check", () => {
    const ops = K8_ACTION_DEFINITIONS[DELETE].operations;
    // Stage 2 adds run, status, deleted_list and restore.
    expect(Object.keys(ops)).toEqual(["preview"]);
    const preview = ops.preview!;
    expect(preview.risk_class).toBe("reversible_write");
    expect(preview.execution_gate).toBe("write_safety");
    expect(preview.required_scopes).toEqual(["event.write"] as never);
    expect(preview.permission_policy.all_of).toEqual(["manage_events"]);
    expect(preview.backend_routes).toEqual([
      { method: "GET", service: "event", normalized_path_template: "/events/{event_id}", purpose: "preflight" },
      { method: "POST", service: "event", normalized_path_template: "/events/{event_id}/deletion/dry-run", purpose: "mutation" },
    ]);
  });

  test("only on DEV", () => {
    expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(DELETE)).toBe(true);
    expect(availableIn(DELETE, "development")).toBe(true);
    expect(availableIn(DELETE, "production")).toBe(false);
  });

  test("input: operation preview and event_id, nothing else", () => {
    expect(parse({ operation: "preview", event_id: day }).success).toBe(true);
    expect(parse({ operation: "preview" }).success).toBe(false);
    expect(parse({ operation: "preview", event_id: "kein-uuid" }).success).toBe(false);
    expect(parse({ operation: "preview", event_id: day, bestaetigungen: ["veroeffentlicht"] }).success).toBe(false);
    for (const later of ["run", "status", "deleted_list", "restore"]) expect(parse({ operation: later, event_id: day }).success).toBe(false);
  });
});

describe("preview", () => {
  test("runs the dry run without a confirmation, passes the report unchanged and sums it up", async () => {
    const f = fake();
    const answer = await call(f);
    expect(answer.status).toBe("completed");
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0]).toMatchObject({ method: "POST", service: "event", path: PATH });
    const result = answer.result as any;
    expect(outputOk(result)).toBe(true);
    expect(result.bericht).toEqual(report());
    const text: string = result.zusammenfassung;
    expect(text).toContain("Trockenlauf: es wurde nichts gelöscht.");
    expect(text).toContain("Art: Festtag");
    expect(text).toContain("Events: 1");
    expect(text).toContain("Sperrgründe: dienst_nicht_pruefbar (tournament: 1), fremde_zuordnung (event: 2)");
    expect(text).toContain("Bestätigungen nötig: veroeffentlicht, eingeteilte_betroffen");
    expect(text).toContain("Betroffene Personen: 3 eingeteilt, 2 eingeladen");
    expect(text).toContain("event: löschen 3, nur verbergen 4, bleibt 1, sperrt 2, schon gelöscht 1, Teilwert 2, markiert 1");
    expect(text).toContain("tournament: nicht geprüft (Stufe 3)");
    expect(text).toContain("Gültig bis: 2026-12-13T12:15:00+00:00");
  });

  test("an event with all its days, nothing blocked", async () => {
    const f = fake({ parent_event_id: null });
    f.answer = { ...report(), art: "event", event_ids: [day, runId], gesperrt: [], bestaetigungen_noetig: [], recht_wurzel_noetig: true, im_betrieb: { event_id: day, grund: "tag_ohne_zeit" } };
    const result = (await call(f)).result as any;
    expect(outputOk(result)).toBe(true);
    expect(result.zusammenfassung).toContain("Art: Event mit allen Festtagen");
    expect(result.zusammenfassung).toContain("Events: 2");
    expect(result.zusammenfassung).toContain("Sperrgründe: keine");
    expect(result.zusammenfassung).toContain("Bestätigungen nötig: keine");
    expect(result.zusammenfassung).toContain("Recht an der Festwurzel nötig: ja");
    expect(result.zusammenfassung).toContain("Im Betrieb: ja (tag_ohne_zeit)");
  });

  test("a service that did not answer is nicht prüfbar with its code, not a stage-3 service", async () => {
    const f = fake();
    const raw = report() as any;
    raw.dienste.push({ service: "task-service", vertrag: null, plan_hash: null, geprueft: false, hinweis: "nicht prüfbar (http_503)", arten: [] });
    raw.gesperrt.push({ service: "task-service", code: "dienst_nicht_pruefbar", anzahl: 1 });
    raw.im_betrieb = { event_id: null, grund: "schichten_unbekannt" };
    f.answer = raw;
    const result = (await call(f)).result as any;
    expect(outputOk(result)).toBe(true);
    expect(result.bericht).toEqual(raw);
    expect(result.zusammenfassung).toContain("task: nicht prüfbar (http_503)");
    expect(result.zusammenfassung).toContain("tournament: nicht geprüft (Stufe 3)");
    expect(result.zusammenfassung).toContain("Im Betrieb: ja (schichten_unbekannt)");
  });

  test("internal parts of a service answer never pass (EL-A11: person ids, dependencies)", async () => {
    const f = fake();
    const raw = report() as any;
    raw.personen = [person];
    raw.dienste[0].personen = [person];
    raw.dienste[0].abhaengige_fuer = { task: [person] };
    raw.dienste[0].arten[0].intern = "x";
    raw.gesperrt[0].detail = "Verein B";
    f.answer = raw;
    const result = (await call(f)).result as any;
    expect(outputOk(result)).toBe(true);
    expect(result.bericht).toEqual(report());
    expect(JSON.stringify(result)).not.toContain(person);
    expect(JSON.stringify(result)).not.toContain("Verein B");
  });

  test("an answer outside the form of § 2.1 fails the output check instead of being guessed", async () => {
    const f = fake();
    f.answer = { ...report(), plan_hash: "kurz" };
    await expect(call(f)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  test("an event of another club is not sent to the dry run", async () => {
    const f = fake({ club_id: otherClub });
    await expect(executeK8Operation(DELETE, "preview", input(), context, f.client)).rejects.toMatchObject({ detail: "event_not_in_club" });
    expect(writes(f)).toHaveLength(0);
  });
});

describe("refusals of the dry run (§ 2.1, § 11)", () => {
  const cases: Array<[number, "CONFLICT" | "NOT_FOUND" | "PERMISSION_DENIED", string]> = [
    [404, "NOT_FOUND", "event_nicht_gefunden"],
    [403, "PERMISSION_DENIED", "recht_wurzel_noetig"],
    [423, "CONFLICT", "fest_wird_umgestellt"],
    [409, "CONFLICT", "lauf_unterbrochen"],
    [409, "CONFLICT", "loeschung_laeuft"],
    [423, "CONFLICT", "loeschung_laeuft"],
  ];
  for (const [status, code, detail] of cases) {
    test(`${status} ${detail} becomes event_delete_${detail}, also through the tool set`, async () => {
      const f = fake();
      f.fail = { status, code, detail: { code: detail } };
      await expect(executeK8Operation(DELETE, "preview", input(), context, f.client)).rejects.toMatchObject({ code, detail: `event_delete_${detail}` });
      await expect(call(f)).rejects.toMatchObject({ code, detail: `event_delete_${detail}` });
    });
  }

  test("a bare 403 and a 422 stay as they are", async () => {
    const f = fake();
    f.fail = { status: 403, code: "PERMISSION_DENIED", detail: null };
    const bare = await executeK8Operation(DELETE, "preview", input(), context, f.client).catch((e) => e);
    expect(bare.code).toBe("PERMISSION_DENIED");
    expect(bare.detail).toBeUndefined();
    f.fail = { status: 422, code: "VALIDATION_FAILED", detail: { code: "fassung_unbekannt" } };
    const invalid = await executeK8Operation(DELETE, "preview", input(), context, f.client).catch((e) => e);
    expect(invalid).toMatchObject({ code: "VALIDATION_FAILED", detail: "fassung_unbekannt" });
  });

  for (const [, code, detail] of cases) {
    const reason = `event_delete_${detail}`;
    test(`${reason} has its reviewed sentence de/en and reaches the caller`, () => {
      expect(publicReasonSentence(code, reason, "de")).toBeTruthy();
      expect(publicReasonSentence(code, reason, "en")).toBeTruthy();
      const published = publicToolError({ request_id: "synthetic" } as any, "https://example.org", createConnectorError({ code, message: "x", request_id: "synthetic", retryable: false, detail: reason }), "write", DELETE) as any;
      expect(published.structuredContent.detail).toBe(reason);
    });
  }

  test("the bare words of the service take no sentence of the deletion", () => {
    expect(publicReasonSentence("CONFLICT", "loeschung_laeuft", "de")).toBeNull();
    expect(publicReasonSentence("CONFLICT", "lauf_unterbrochen", "de")).toBeNull();
  });
});
