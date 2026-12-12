// festival-areas v1 § 7, § 8 (accepted for DEV only, 2026-12-11): the merge of the day areas of a festival
// over the CLI. cai.event.44.area_merge reads the state (status), writes only a report (dry_run, no
// confirmation), runs the released dry run and plays it back (run, rollback: preview and confirmation)
// and compares (compare). The service's refusals reach the caller as reviewed reasons area_merge_<code>.
import { describe, expect, test } from "bun:test";

import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { DEVELOPMENT_RELEASED_ACTION_IDS } from "../src/development-only.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";
import { K8_EVENT_ACTION_IDS } from "../src/tools/event-plan/types.ts";

type Args = Parameters<typeof executeK8Operation>;
const MERGE = "cai.event.44.area_merge" as const;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const fest = "22222222-2222-4222-8222-222222222222";
const day1 = "23232323-2323-4232-8232-232323232301";
const day2 = "23232323-2323-4232-8232-232323232302";
const festZelt = "33333333-3333-4333-8333-333333333301";
const dayZelt = "33333333-3333-4333-8333-333333333302";
const dayBar = "33333333-3333-4333-8333-333333333303";
const festDefault = "33333333-3333-4333-8333-333333333304";
const dayDefault = "33333333-3333-4333-8333-333333333305";
const runId = "44444444-4444-4444-8444-444444444444";
const otherRun = "44444444-4444-4444-8444-444444444499";
const rowA = "55555555-5555-4555-8555-555555555501";
const rowB = "55555555-5555-4555-8555-555555555502";
const rowC = "55555555-5555-4555-8555-555555555503";
const scaffold = "66666666-6666-4666-8666-666666666666";
const subject = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);
const context = { club_id: club, subject_id: subject, request_id: "synthetic" } as Args[3];
const BASE = `/events/${fest}/areas/merge`;

const dryRunReport = (over: Record<string, unknown> = {}) => ({
  festival_id: fest, club_id: club, days: [day1, day2],
  pairs: [
    { from_area_id: dayZelt, to_area_id: festZelt, day_event_id: day1, kind: "paar" },
    { from_area_id: dayDefault, to_area_id: festDefault, day_event_id: day1, kind: "standard" },
  ],
  promoted: [{ area_id: dayBar, day_event_ids: [day2] }],
  blocked: [
    { reason: "stammdaten_abweichend", area_id: dayZelt, to_area_id: festZelt, day_event_id: day2, fields: ["color"] },
    { reason: "zeile_gesperrt", table: "event_contacts", row_id: rowC, why: "anderes_event" },
    { reason: "zeile_gesperrt", table: "event_area_notes", row_id: rowB, why: "fremder_verein" },
    { reason: "dienst_gesperrt", service: "task-service", gruende: { schicht_tag_unklar: 2 } },
  ],
  rows: [
    { table: "event_program_items", row_id: rowA, action: "umhaengen", reason: null, from_area_id: dayZelt, to_area_id: festZelt, day_event_id: day1, set: { event_area_id: festZelt } },
    { table: "event_program_items", row_id: rowB, action: "umhaengen", reason: null, from_area_id: dayZelt, to_area_id: festZelt, day_event_id: day1, set: { event_area_id: festZelt } },
    { table: "event_area_hours", row_id: rowC, action: "gleich", reason: "schon_am_ziel", from_area_id: dayZelt, to_area_id: festZelt, day_event_id: day1, set: {} },
    { table: "event_areas", row_id: dayBar, action: "tag_setzen", reason: "hochgestuft", from_area_id: null, to_area_id: null, day_event_id: null, set: { active_on_new_days: "False" } },
  ],
  matrix: [
    { area_id: festZelt, day_event_id: day1, is_active: true, public_text: null },
    { area_id: festZelt, day_event_id: day2, is_active: true, public_text: "Festzelt am Samstag" },
  ],
  slots: [{ scaffold_id: scaffold, slot: "bereich-zelt", area_id: dayZelt }],
  services: {
    "content-service": { status: "nichts_zu_tun", plan_hash: null },
    "task-service": { status: "gesperrt", plan_hash: OTHER_HASH, gruende: { schicht_tag_unklar: 2 }, balance: { tasks: 3 }, rights_equal: true },
    "supply-service": { status: "bereit", plan_hash: OTHER_HASH, gruende: {} },
  },
  balance: { event_program_items: { umhaengen: 2, tag_setzen: 0, gleich: 0, gesperrt: 0, neu: 0 }, event_area_days: { umhaengen: 0, tag_setzen: 0, gleich: 0, gesperrt: 0, neu: 4 } },
  rights_equal: true,
  plan_hash: HASH,
  own_plan_hash: OTHER_HASH,
  entscheidungen: {},
  guest_after_hash: { [festZelt]: "x" },
  gastausgabe_bereiche: [festZelt],
  merge_run_id: runId,
  status: "trockenlauf",
  freigebbar: false,
  ...over,
});
const statusAnswer = (over: Record<string, unknown> = {}, run: Record<string, unknown> = {}) => ({
  festival_id: fest, areas_merged_at: null, wird_umgestellt: false,
  laeufe: [{ merge_run_id: runId, status: "trockenlauf", plan_hash: HASH, created_at: "2026-12-12T10:00:00+00:00", gesperrt: 0, ...run }],
  ...over,
});

interface Fake { client: Args[4]; requests: any[]; answers: Map<string, unknown>; fail: Map<string, { status: number; detail: Record<string, unknown>; code: "CONFLICT" | "NOT_FOUND" | "VALIDATION_FAILED" }>; event: Record<string, unknown> }
function fake(event: Record<string, unknown> = {}): Fake {
  const state: Fake = { client: null as never, requests: [], answers: new Map(), fail: new Map(), event };
  state.client = {
    request: async (r: any) => {
      state.requests.push(r);
      const key = `${r.method} ${r.path}`;
      const failure = state.fail.get(key);
      if (failure) {
        // As the client does: the coded object of a 409 goes to on_error_detail, the error names the code.
        r.on_error_detail?.(failure.status, failure.detail);
        throw createConnectorError({ code: failure.code, message: "x", request_id: "synthetic", retryable: false, detail: String(failure.detail.code) });
      }
      if (key === `GET /events/${fest}`) return { id: fest, club_id: club, title: "Gründungsfest", parent_event_id: null, ...state.event };
      if (state.answers.has(key)) return state.answers.get(key);
      throw new Error(`unexpected ${key}`);
    },
  } as unknown as Args[4];
  return state;
}
const input = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[MERGE].input.parse({ club_id: club, event_id: fest, ...raw }) as Args[2];
const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[MERGE].input.safeParse({ club_id: club, event_id: fest, ...raw });
const writes = (f: Fake) => f.requests.filter((r) => r.method !== "GET");
const outputOk = (value: unknown) => {
  const parsed = K8_ACTION_SCHEMAS[MERGE].output.safeParse(value);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues.slice(0, 3)));
  return true;
};

const capability = {
  subject_id: subject, member_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", club_id: club, department_ids: [], permissions: { manage_events: true },
  sources: [], capability_version: "E".repeat(43), generated_at: "2026-12-12T12:00:00.000Z", observed_at: "2026-12-12T12:00:00.000Z", expires_at: "2099-12-12T12:05:00.000Z",
} as any;
const toolContext = {
  request_id: "11111111-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic", subject_id: subject,
  oauth_grant_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", club_id: club, department_id: null, scopes: ["event.write", "event.read"],
  capability_version: "E".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
} as any;
// One tool set per fake: the confirmation store lives in it, as in the runtime.
const sets = new WeakMap<Fake, ReturnType<typeof createK8ToolSets>["event"]>();
const toolSet = (f: Fake) => {
  if (!sets.has(f)) sets.set(f, createK8ToolSets({ client: f.client, write_safety: { async execute(_request, mutation) { return mutation(); } } }).event);
  return sets.get(f)!;
};
const call = (f: Fake, raw: Record<string, unknown>, confirmation?: any) =>
  toolSet(f).execute({ action_id: MERGE as never, input: { club_id: club, event_id: fest, ...raw, ...(confirmation ? { confirmation } : {}) }, context: toolContext, capability_snapshot: capability });
const confirmationOf = (answer: any) => ({ preview_id: answer.result.preview.preview_id, confirmation_token: answer.result.preview.confirmation_token });

describe("festival-areas v1 § 8: cai.event.44.area_merge is defined, DEV only", () => {
  test("the next free number of the event actions", () => {
    expect(K8_EVENT_ACTION_IDS).toContain(MERGE);
    expect(K8_EVENT_ACTION_IDS.filter((id) => id.startsWith("cai.event.44."))).toEqual([MERGE]);
  });

  test("operations, risk, scopes, rights and routes", () => {
    const ops = K8_ACTION_DEFINITIONS[MERGE].operations;
    expect(Object.keys(ops).sort()).toEqual(["compare", "dry_run", "rollback", "run", "status"]);
    const expected: Array<[string, string, string, string, string]> = [
      ["status", "GET", "/events/{event_id}/areas/merge", "read", "event.read"],
      ["dry_run", "POST", "/events/{event_id}/areas/merge/dry-run", "reversible_write", "event.write"],
      ["run", "POST", "/events/{event_id}/areas/merge/run", "critical_write", "event.write"],
      ["rollback", "POST", "/events/{event_id}/areas/merge/rollback", "critical_write", "event.write"],
      ["compare", "POST", "/events/{event_id}/areas/merge/compare", "read", "event.read"],
    ];
    for (const [name, method, path, risk, scope] of expected) {
      const op = ops[name]!;
      expect(op.risk_class).toBe(risk as never);
      expect(op.required_scopes).toEqual([scope] as never);
      expect(op.permission_policy.all_of).toEqual(["manage_events"]);
      // The festival of the selected club is read first.
      expect(op.backend_routes[0]).toMatchObject({ method: "GET", service: "event", normalized_path_template: "/events/{event_id}", purpose: "preflight" });
      expect(op.backend_routes.at(-1)).toMatchObject({ method, service: "event", normalized_path_template: path });
    }
    // dry_run writes a report, nothing else: no confirmation; run and rollback only after one.
    expect(ops.dry_run!.execution_gate).toBe("write_safety");
    expect(ops.run!.execution_gate).toBe("event_confirmation");
    expect(ops.rollback!.execution_gate).toBe("event_confirmation");
    expect(ops.compare!.execution_gate).toBe("inline");
    // The preview of run and rollback reads the state of the runs.
    for (const name of ["run", "rollback"]) {
      expect(ops[name]!.backend_routes.some((r) => r.method === "GET" && r.normalized_path_template === "/events/{event_id}/areas/merge" && r.purpose === "preflight")).toBe(true);
    }
  });

  test("only on DEV", () => {
    expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(MERGE)).toBe(true);
    expect(availableIn(MERGE, "development")).toBe(true);
    expect(availableIn(MERGE, "production")).toBe(false);
  });

  test("input: plan_hash and decisions in their form", () => {
    expect(parse({ operation: "run", merge_run_id: runId, plan_hash: HASH }).success).toBe(true);
    expect(parse({ operation: "run", merge_run_id: runId, plan_hash: "kurz" }).success).toBe(false);
    expect(parse({ operation: "run", merge_run_id: runId }).success).toBe(false);
    expect(parse({ operation: "dry_run" }).success).toBe(true);
    expect(parse({ operation: "dry_run", entscheidungen: { [`${dayZelt}:${day2}`]: "festbereich_gewinnt" } }).success).toBe(true);
    expect(parse({ operation: "dry_run", entscheidungen: { [`${dayZelt}:${day2}`]: "tagesbereich_gewinnt" } }).success).toBe(false);
    expect(parse({ operation: "dry_run", entscheidungen: { [dayZelt]: "festbereich_gewinnt" } }).success).toBe(false);
    expect(parse({ operation: "rollback", merge_run_id: runId }).success).toBe(true);
    expect(parse({ operation: "compare", merge_run_id: runId }).success).toBe(true);
    expect(parse({ operation: "status", merge_run_id: runId }).success).toBe(false);
  });
});

describe("status", () => {
  test("the state of the festival and its runs", async () => {
    const f = fake();
    f.answers.set(`GET ${BASE}`, statusAnswer());
    const result = await executeK8Operation(MERGE, "status", input({ operation: "status" }), context, f.client) as any;
    expect(outputOk(result)).toBe(true);
    expect(result).toEqual({
      festival_id: fest, areas_merged_at: null, wird_umgestellt: false,
      laeufe: [{ merge_run_id: runId, status: "trockenlauf", plan_hash: HASH, created_at: "2026-12-12T10:00:00+00:00", gesperrt: 0 }],
    });
  });

  test("a festival of another club is not read", async () => {
    const f = fake({ club_id: otherClub });
    f.answers.set(`GET ${BASE}`, statusAnswer());
    await expect(executeK8Operation(MERGE, "status", input({ operation: "status" }), context, f.client)).rejects.toMatchObject({ detail: "event_not_in_club" });
    expect(f.requests.some((r) => r.path === BASE)).toBe(false);
  });

  test("a festival day: 422 keine_festwurzel becomes area_merge_keine_festwurzel", async () => {
    const f = fake();
    f.fail.set(`GET ${BASE}`, { status: 422, code: "VALIDATION_FAILED", detail: { code: "keine_festwurzel", festival_id: fest } });
    await expect(executeK8Operation(MERGE, "status", input({ operation: "status" }), context, f.client)).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "area_merge_keine_festwurzel" });
  });
});

describe("dry_run", () => {
  test("writes only the report, without a confirmation, and sums it up", async () => {
    const f = fake();
    f.answers.set(`POST ${BASE}/dry-run`, dryRunReport());
    const answer = await call(f, { operation: "dry_run" });
    expect(answer.status).toBe("completed");
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0]).toMatchObject({ method: "POST", path: `${BASE}/dry-run`, body: {} });
    const result = answer.result as any;
    expect(outputOk(result)).toBe(true);
    expect(result).toMatchObject({ merge_run_id: runId, plan_hash: HASH, status: "trockenlauf", freigebbar: false, rights_equal: true, gastausgabe_bereiche: [festZelt] });
    expect(result.zusammenfassung).toEqual({
      freigebbar: false,
      paare: [{ art: "paar", anzahl: 1 }, { art: "standard", anzahl: 1 }],
      hochstufungen: 1,
      sperren: [{ reason: "dienst_gesperrt", anzahl: 1 }, { reason: "stammdaten_abweichend", anzahl: 1 }, { reason: "zeile_gesperrt", anzahl: 2 }],
      zeilen: [
        { table: "event_area_hours", action: "gleich", anzahl: 1 },
        { table: "event_areas", action: "tag_setzen", anzahl: 1 },
        { table: "event_program_items", action: "umhaengen", anzahl: 2 },
      ],
      dienste: [{ name: "content", status: "nichts_zu_tun" }, { name: "supply", status: "bereit" }, { name: "task", status: "gesperrt" }],
    });
    // The full rows stay in the answer (--json), each set field as a pair.
    expect(result.rows).toHaveLength(4);
    expect(result.rows[0]).toEqual({ table: "event_program_items", row_id: rowA, action: "umhaengen", reason: null, from_area_id: dayZelt, to_area_id: festZelt, day_event_id: day1, set: [{ feld: "event_area_id", wert: festZelt }] });
    expect(result.services).toContainEqual({ name: "task", status: "gesperrt", plan_hash: OTHER_HASH, gruende: [{ reason: "schicht_tag_unklar", anzahl: 2 }] });
    expect(result.blocked).toContainEqual({ reason: "stammdaten_abweichend", angaben: [{ feld: "area_id", wert: dayZelt }, { feld: "day_event_id", wert: day2 }, { feld: "fields", wert: "color" }, { feld: "to_area_id", wert: festZelt }] });
    expect(result.blocked).toContainEqual({ reason: "dienst_gesperrt", angaben: [{ feld: "gruende.schicht_tag_unklar", wert: "2" }, { feld: "service", wert: "task" }] });
    expect(result.balance).toContainEqual({ table: "event_area_days", action: "neu", anzahl: 4 });
    expect(result.matrix).toContainEqual({ area_id: festZelt, day_event_id: day2, is_active: true, public_text: "Festzelt am Samstag" });
    expect(result.slots).toEqual([{ scaffold_id: scaffold, slot: "bereich-zelt", area_id: dayZelt }]);
    // Internal parts of the stored report and service names never pass.
    const text = JSON.stringify(result);
    for (const hidden of ["own_plan_hash", "guest_after_hash", "entscheidungen", "club_id", "-service"]) expect(text).not.toContain(hidden);
  });

  test("decisions are sent as given", async () => {
    const f = fake();
    f.answers.set(`POST ${BASE}/dry-run`, dryRunReport({ blocked: [], freigebbar: true }));
    const key = `${dayZelt}:${day2}`;
    const result = await executeK8Operation(MERGE, "dry_run", input({ operation: "dry_run", entscheidungen: { [key]: "festbereich_gewinnt" } }), context, f.client) as any;
    expect(writes(f)[0].body).toEqual({ entscheidungen: { [key]: "festbereich_gewinnt" } });
    expect(result.freigebbar).toBe(true);
    expect(result.zusammenfassung.sperren).toEqual([]);
  });

  test("an unknown word of the service stays readable as unbekannt, never breaks the answer", async () => {
    const f = fake();
    f.answers.set(`POST ${BASE}/dry-run`, dryRunReport({ blocked: [{ reason: "Freitext mit Leerzeichen", x: { y: { z: 1 } } }] }));
    const result = await executeK8Operation(MERGE, "dry_run", input({ operation: "dry_run" }), context, f.client) as any;
    expect(outputOk(result)).toBe(true);
    expect(result.blocked[0].reason).toBe("unbekannt");
  });

  test("refusals of the service: already merged, merge running, no days", async () => {
    const cases: Array<[number, "CONFLICT" | "VALIDATION_FAILED", string]> = [
      [409, "CONFLICT", "fest_schon_umgestellt"],
      [423, "CONFLICT", "fest_wird_umgestellt"],
      [422, "VALIDATION_FAILED", "fest_ohne_tage"],
      [422, "VALIDATION_FAILED", "keine_festwurzel"],
      [422, "VALIDATION_FAILED", "kein_mehrtagesfest"],
    ];
    for (const [status, code, detail] of cases) {
      const f = fake();
      f.fail.set(`POST ${BASE}/dry-run`, { status, code, detail: { code: detail } });
      await expect(executeK8Operation(MERGE, "dry_run", input({ operation: "dry_run" }), context, f.client)).rejects.toMatchObject({ code, detail: `area_merge_${detail}` });
    }
  });
});

describe("run: preview, confirmation, refusals", () => {
  test("only after the confirmation; the preview names run and plan_hash", async () => {
    const f = fake();
    f.answers.set(`GET ${BASE}`, statusAnswer());
    f.answers.set(`POST ${BASE}/run`, { ...dryRunReport(), status: "gelaufen", wiederholt: false, services: { "task-service": "gelaufen" }, areas_merged_at: "2026-12-12T11:00:00+00:00", freigebbar: undefined });
    const first = await call(f, { operation: "run", merge_run_id: runId, plan_hash: HASH });
    expect(first.status).toBe("confirmation_required");
    expect(writes(f)).toHaveLength(0);
    const preview = (first.result as any).preview;
    expect(preview.safe_summary).toContain("Trockenlauf");
    expect(preview.effects).toContainEqual(expect.objectContaining({ type: "area_merge_run", merge_run_id: runId, plan_hash: HASH }));
    const second = await call(f, { operation: "run", merge_run_id: runId, plan_hash: HASH }, confirmationOf(first));
    expect(second.status).toBe("completed");
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0]).toMatchObject({ method: "POST", path: `${BASE}/run`, body: { merge_run_id: runId, plan_hash: HASH } });
    const result = second.result as any;
    expect(outputOk(result)).toBe(true);
    expect(result).toMatchObject({ merge_run_id: runId, status: "gelaufen", wiederholt: false, areas_merged_at: "2026-12-12T11:00:00+00:00" });
    expect(result.services).toEqual([{ name: "task", status: "gelaufen", plan_hash: null, gruende: [] }]);
  });

  test("a confirmation is bound to its run and plan_hash", async () => {
    const f = fake();
    f.answers.set(`GET ${BASE}`, statusAnswer({}, {}));
    const first = await call(f, { operation: "run", merge_run_id: runId, plan_hash: HASH });
    await expect(call(f, { operation: "run", merge_run_id: runId, plan_hash: OTHER_HASH }, confirmationOf(first))).rejects.toThrow();
    expect(writes(f)).toHaveLength(0);
  });

  test("the preview stops an unknown run, another plan_hash, a blocked run and a festival being merged", async () => {
    const definition = K8_ACTION_DEFINITIONS[MERGE];
    const preview = (f: Fake, raw: Record<string, unknown>) => buildEventPreview(definition, definition.operations.run!, { club_id: club, operation: "run", event_id: fest, merge_run_id: runId, plan_hash: HASH, ...raw }, context, f.client);
    const unknown = fake();
    unknown.answers.set(`GET ${BASE}`, statusAnswer({ laeufe: [] }));
    await expect(preview(unknown, {})).rejects.toMatchObject({ code: "NOT_FOUND", detail: "area_merge_lauf_unbekannt" });
    const other = fake();
    other.answers.set(`GET ${BASE}`, statusAnswer());
    await expect(preview(other, { plan_hash: OTHER_HASH })).rejects.toMatchObject({ code: "CONFLICT", detail: "area_merge_plan_hash_abweichend" });
    const blocked = fake();
    blocked.answers.set(`GET ${BASE}`, statusAnswer({}, { gesperrt: 3 }));
    await expect(preview(blocked, {})).rejects.toMatchObject({ code: "CONFLICT", detail: "area_merge_gesperrt" });
    const running = fake();
    running.answers.set(`GET ${BASE}`, statusAnswer({ wird_umgestellt: true }));
    await expect(preview(running, {})).rejects.toMatchObject({ code: "CONFLICT", detail: "area_merge_fest_wird_umgestellt" });
    const done = fake();
    done.answers.set(`GET ${BASE}`, statusAnswer({}, { status: "abgebrochen" }));
    await expect(preview(done, {})).rejects.toMatchObject({ code: "CONFLICT", detail: "area_merge_lauf_nicht_freigebbar" });
    const foreign = fake({ club_id: otherClub });
    foreign.answers.set(`GET ${BASE}`, statusAnswer());
    await expect(preview(foreign, {})).rejects.toMatchObject({ detail: "festival_not_in_club" });
    expect(foreign.requests.some((r) => r.path === BASE)).toBe(false);
  });

  test("every 409/423/404 of the run reaches the caller as its reviewed reason, without a second try", async () => {
    const cases: Array<[number, "CONFLICT" | "NOT_FOUND", string]> = [
      [409, "CONFLICT", "stand_abweichend"],
      [409, "CONFLICT", "gesperrt"],
      [409, "CONFLICT", "plan_hash_abweichend"],
      [409, "CONFLICT", "lauf_nicht_freigebbar"],
      [423, "CONFLICT", "fest_wird_umgestellt"],
      [404, "NOT_FOUND", "lauf_unbekannt"],
    ];
    for (const [status, code, detail] of cases) {
      const f = fake();
      f.fail.set(`POST ${BASE}/run`, { status, code, detail: { code: detail } });
      await expect(executeK8Operation(MERGE, "run", input({ operation: "run", merge_run_id: runId, plan_hash: HASH }), context, f.client)).rejects.toMatchObject({ code, detail: `area_merge_${detail}` });
      expect(writes(f)).toHaveLength(1);
    }
  });

  test("409 lauf_abgebrochen names step, service, reason and what was played back", async () => {
    const f = fake();
    f.fail.set(`POST ${BASE}/run`, { status: 409, code: "CONFLICT", detail: { code: "lauf_abgebrochen", schritt: "dienst_lauf", service: "supply-service", grund: "http_503", zurueckgespielt: { "supply-service": "zurueckgespielt", "task-service": "zurueckgespielt" } } });
    const error = await executeK8Operation(MERGE, "run", input({ operation: "run", merge_run_id: runId, plan_hash: HASH }), context, f.client).catch((e) => e);
    expect(error).toMatchObject({ code: "CONFLICT" });
    expect(error.detail).toBe("area_merge_lauf_abgebrochen (schritt: dienst_lauf, dienst: supply, grund: http_503, zurueckgespielt: supply=zurueckgespielt; task=zurueckgespielt)");
    // The public error keeps this form and takes the sentence of its code.
    const published = publicToolError({ request_id: "synthetic" } as any, "https://example.org", error, "write", MERGE) as any;
    expect(published.structuredContent.detail).toBe(error.detail);
    expect(published.content[0].text).toContain("zurückgespielt");
    // A free text in a field never passes; it is shown as "?".
    const g = fake();
    g.fail.set(`POST ${BASE}/run`, { status: 409, code: "CONFLICT", detail: { code: "lauf_abgebrochen", schritt: "event service kaputt", service: "Verein B", grund: "token=abc", zurueckgespielt: {} } });
    const other = await executeK8Operation(MERGE, "run", input({ operation: "run", merge_run_id: runId, plan_hash: HASH }), context, g.client).catch((e) => e);
    expect(other.detail).toBe("area_merge_lauf_abgebrochen (schritt: ?, dienst: ?, grund: ?, zurueckgespielt: keine)");
  });
});

describe("rollback and compare", () => {
  test("rollback only after the confirmation; the answer counts per result", async () => {
    const f = fake();
    f.answers.set(`GET ${BASE}`, statusAnswer({ areas_merged_at: "2026-12-12T11:00:00+00:00" }, { status: "gelaufen" }));
    f.answers.set(`POST ${BASE}/rollback`, {
      merge_run_id: runId, status: "zurueckgespielt", event_service: { zurueck: 5, abweichend: 1 },
      abweichend: [{ table: "event_area_notes", row_id: rowB, result: "abweichend" }], services: { "task-service": "zurueckgespielt" }, wiederholt: false,
    });
    const first = await call(f, { operation: "rollback", merge_run_id: runId });
    expect(first.status).toBe("confirmation_required");
    expect(writes(f)).toHaveLength(0);
    expect((first.result as any).preview.safe_summary).toContain("Schlüsselfelder");
    const second = await call(f, { operation: "rollback", merge_run_id: runId }, confirmationOf(first));
    expect(second.status).toBe("completed");
    expect(writes(f)[0]).toMatchObject({ method: "POST", path: `${BASE}/rollback`, body: { merge_run_id: runId } });
    const result = second.result as any;
    expect(outputOk(result)).toBe(true);
    expect(result).toEqual({
      merge_run_id: runId, status: "zurueckgespielt", wiederholt: false,
      event_service: [{ ergebnis: "abweichend", anzahl: 1 }, { ergebnis: "zurueck", anzahl: 5 }],
      abweichend: [{ table: "event_area_notes", row_id: rowB, result: "abweichend" }],
      services: [{ name: "task", status: "zurueckgespielt" }],
    });
  });

  test("rollback of a dry run that never ran stops in the preview", async () => {
    const definition = K8_ACTION_DEFINITIONS[MERGE];
    const f = fake();
    f.answers.set(`GET ${BASE}`, statusAnswer());
    await expect(buildEventPreview(definition, definition.operations.rollback!, { club_id: club, operation: "rollback", event_id: fest, merge_run_id: runId }, context, f.client)).rejects.toMatchObject({ code: "CONFLICT", detail: "area_merge_lauf_nicht_zurueckspielbar" });
    const g = fake();
    g.answers.set(`GET ${BASE}`, statusAnswer());
    await expect(buildEventPreview(definition, definition.operations.rollback!, { club_id: club, operation: "rollback", event_id: fest, merge_run_id: otherRun }, context, g.client)).rejects.toMatchObject({ code: "NOT_FOUND", detail: "area_merge_lauf_unbekannt" });
  });

  test("rollback refusal of the service", async () => {
    const f = fake();
    f.fail.set(`POST ${BASE}/rollback`, { status: 409, code: "CONFLICT", detail: { code: "lauf_nicht_zurueckspielbar", status: "trockenlauf" } });
    await expect(executeK8Operation(MERGE, "rollback", input({ operation: "rollback", merge_run_id: runId }), context, f.client)).rejects.toMatchObject({ code: "CONFLICT", detail: "area_merge_lauf_nicht_zurueckspielbar" });
  });

  test("compare reads (scope event.read), the answer is typed", async () => {
    const f = fake();
    f.answers.set(`POST ${BASE}/compare`, {
      merge_run_id: runId, status: "gelaufen", equal: true, rights_equal: true, guest_equal: false, guest_abweichend: [`${festZelt}`],
      services: { "task-service": { equal: true, rights_equal: true, status: "gelaufen" }, "supply-service": { status: "http_503" } },
      rows: [{ table: "event_program_items", row_id: rowA, field: "event_area_id", expected: festZelt, current: festZelt, equal: true }],
    });
    const result = await executeK8Operation(MERGE, "compare", input({ operation: "compare", merge_run_id: runId }), context, f.client) as any;
    expect(outputOk(result)).toBe(true);
    expect(f.requests.at(-1)).toMatchObject({ method: "POST", path: `${BASE}/compare`, body: { merge_run_id: runId } });
    expect(result).toEqual({
      merge_run_id: runId, status: "gelaufen", equal: true, rights_equal: true, guest_equal: false, guest_abweichend: [festZelt],
      services: [{ name: "supply", equal: null, rights_equal: null, status: "http_503" }, { name: "task", equal: true, rights_equal: true, status: "gelaufen" }],
      rows: [{ table: "event_program_items", row_id: rowA, field: "event_area_id", expected: festZelt, current: festZelt, equal: true }],
    });
  });

  test("compare refusal of the service", async () => {
    const f = fake();
    f.fail.set(`POST ${BASE}/compare`, { status: 409, code: "CONFLICT", detail: { code: "lauf_nicht_vergleichbar", status: "trockenlauf" } });
    await expect(executeK8Operation(MERGE, "compare", input({ operation: "compare", merge_run_id: runId }), context, f.client)).rejects.toMatchObject({ code: "CONFLICT", detail: "area_merge_lauf_nicht_vergleichbar" });
  });
});

describe("public reasons of every service code", () => {
  const codes: Array<[string, "CONFLICT" | "NOT_FOUND" | "VALIDATION_FAILED"]> = [
    ["fest_schon_umgestellt", "CONFLICT"], ["fest_wird_umgestellt", "CONFLICT"], ["keine_festwurzel", "VALIDATION_FAILED"], ["kein_mehrtagesfest", "VALIDATION_FAILED"],
    ["fest_ohne_tage", "VALIDATION_FAILED"], ["lauf_unbekannt", "NOT_FOUND"], ["plan_hash_abweichend", "CONFLICT"],
    ["stand_abweichend", "CONFLICT"], ["gesperrt", "CONFLICT"], ["lauf_abgebrochen", "CONFLICT"], ["lauf_nicht_freigebbar", "CONFLICT"],
    ["lauf_nicht_zurueckspielbar", "CONFLICT"], ["lauf_nicht_vergleichbar", "CONFLICT"],
  ];
  for (const [code, kind] of codes) {
    test(`${code}: sentence de and en, passed to the caller`, () => {
      const reason = `area_merge_${code}`;
      expect(publicReasonSentence(kind, reason, "de")).toBeTruthy();
      expect(publicReasonSentence(kind, reason, "en")).toBeTruthy();
      const published = publicToolError({ request_id: "synthetic" } as any, "https://example.org", createConnectorError({ code: kind, message: "x", request_id: "synthetic", retryable: false, detail: reason }), "write", MERGE) as any;
      expect(published.structuredContent.detail).toBe(reason);
    });
  }

  test("a 404 of the run stays a 404 with its reason through the tool set", async () => {
    const f = fake();
    f.fail.set(`POST ${BASE}/compare`, { status: 404, code: "NOT_FOUND", detail: { code: "lauf_unbekannt" } });
    await expect(call(f, { operation: "compare", merge_run_id: runId })).rejects.toMatchObject({ code: "NOT_FOUND", detail: "area_merge_lauf_unbekannt" });
  });

  test("a bare service code of another action keeps no merge sentence", () => {
    expect(publicReasonSentence("CONFLICT", "gesperrt", "de")).toBeNull();
  });
});
