import { expect, test } from "bun:test";
import { z } from "zod";
import { createComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import { toPublicError } from "../../../src/errors.ts";
import { ConnectorClientError } from "../../../src/mcp/client.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K9_ACTION_DEFINITIONS as definitions } from "../src/tools/meeting-tournament/definitions.ts";
import { executeK9Operation } from "../src/tools/meeting-tournament/handlers.ts";
import { buildK9Preview } from "../src/tools/meeting-tournament/preview.ts";
import { K9_ACTION_SCHEMAS as schemas } from "../src/tools/meeting-tournament/schemas.ts";

const club_id = "22222222-2222-4222-8222-222222222222";
const tournament_id = "11111111-1111-4111-8111-111111111111";
const game_id = "33333333-3333-4333-8333-333333333333";
const reveal_run = "44444444-4444-4444-8444-444444444444";
const context = { request_id: tournament_id, surface: "cli", provider: null, subject_id: game_id, oauth_grant_id: game_id,
  club_id, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
const ids = ["", "cai.turnier.01.presets", "cai.turnier.02.series", "cai.turnier.03.tournament", "cai.turnier.04.entries",
  "cai.turnier.05.control", "cai.turnier.06.pairings", "cai.turnier.07.games", "cai.turnier.08.result", "cai.turnier.09.evaluate",
  "cai.turnier.10.scoresheet", "cai.turnier.11.registration", "cai.turnier.12.play", "cai.turnier.13.competitions",
  "cai.turnier.14.tennis_draw", "cai.turnier.15.matches", "cai.turnier.16.view"] as const;
type Action = Exclude<typeof ids[number], "">;
const id = (n: number) => ids[n] as Action;
const target = { tournament_id };
const hidden = { results_hidden: true, results_state: "hidden", reveal_step: 0, revealed_at: null, cache_generation: 1 };
const management = { ...hidden, reveal_mode: "manual", reveal_run, reveal_steps: 2, version: 6 };
const personal = { ...hidden, my_points: [{ competition: "main", start_no: 7, points: 0 }, { competition: "side", start_no: 2, points: null }] };
const result = { home: { wins: 3, points: 52 }, away: { wins: 1, points: 34 } };
const caps = (supported: boolean, enabled: boolean) => ({ capabilities: { results_visibility: { supported, enabled } } });
const enabled = caps(true, true);
const create = { title: "Cup", preset: "preiswatten" };

const order = { run_id: reveal_run, expected_version: 1, request_id: game_id };
const permission = { can_control_ceremony: true };
const capability = { capabilities: { ceremony: { supported: true, enabled: true } } };

test("16 keeps a neutral wait and never accepts a future picture or a row outside the released places", async () => {
  const wait = { step: 0, kind: "waiting", rank: null, entries: [] };
  const neutral = { ...hidden, ceremony_mode: "active", revealed_places: [], revealed_from_rank: null,
    ceremony: { state: "waiting", display_step: 0, display_version: 1, ceremony_steps: [wait] } };
  const row = { competition: "main", group: null, rank: 4, rank_to: 4, start_no: 2, label: "Secret" };
  const list = { step: 1, kind: "list", rank: null, entries: [row] };
  const injected = { ...neutral, ceremony: { ...neutral.ceremony, ceremony_steps: [wait, list] } };
  const f = fixture(neutral, injected, { ...injected, results_state: "partial", ceremony: { ...injected.ceremony, display_step: 1 } },
    { ceremony: neutral.ceremony, ceremony_mode: "active", items: [] });
  expect(await f.call(16, "tournament", target)).toEqual(neutral);
  for (let i = 0; i < 2; i++) expect(JSON.stringify(await f.call(16, "tournament", target))).not.toContain("Secret");
  expect(await f.call(16, "ticker", target)).toEqual({ items: [] });
});

test("05 explicit alias replay keeps the full original command and uses the returned current state", async () => {
  const body = { ...order, direction: "next" };
  const replay = { changed: false, viewer_permissions: permission, id: tournament_id, cache_generation: 1,
    ceremony: { run_id: reveal_run, display_version: 7, display_step: 0, next_display_step: 1, state: "waiting" } };
  const f = fixture({ ...replay, changed: true }, replay);
  await f.call(5, "reveal_step", { ...target, ...body });
  expect(await f.call(5, "reveal_step", { ...target, ...body })).toEqual(replay);
  expect(f.sent.map(req => req.body)).toEqual([body, body]);
});

test("01, 03 and 16 preserve separate ceremony projections through rollout and reduced reads", async () => {
  const f = fixture(capability, hidden, { viewer_permissions: { can_control_ceremony: false } }, ...["legacy", "active", "paused", "active"].map(ceremony_mode => ({ ceremony_mode })));
  expect(await f.call(1, "list")).toEqual(capability);
  expect(await f.call(3, "show", target)).toEqual(hidden);
  expect(await f.call(3, "ceremony_control", target)).toEqual({ viewer_permissions: { can_control_ceremony: false } });
  expect(f.sent[2]).toMatchObject({ method: "GET", path: `/v2/tournaments/${tournament_id}/ceremony/control`, query: { club_id, view: "management" } });
  for (const ceremony_mode of ["legacy", "active", "paused", "active"]) {
    expect(await f.call(16, "tournament", target)).toEqual({ ceremony_mode });
  }
});

test("03 full plan, 16 visible rows, 05 compact response at every picture, including gaps and 51 shared winners", async () => {
  for (const ranks of [[3, 3, 2, 1], [2, 1], [3, 3, 1, 1], Array<number>(51).fill(1)]) {
    const podium = [...new Set(ranks)];
    const steps = ["waiting", "list", "podium", ...podium.map(() => "rank")].map((kind, step) => ({
      kind, step, rank: podium[step - 3] ?? null, release_target: Math.max(0, step - 2),
    }));
    const rows = ranks.map((rank, i) => ({ rank, rank_to: rank + ranks.filter(r => r === rank).length - 1,
      competition: "main", group: null, start_no: i + 1, label: "Team " + i }));
    for (const open of [false, true]) {
      let released = 0;
      for (const [version, display_step] of [...steps.map(s => s.step), 2].entries()) {
        const final = display_step === steps.length - 1;
        released = open ? 0 : Math.max(released, steps[display_step]!.release_target);
        const common = { state: final ? "final" : display_step ? "presenting" : "waiting", display_step, display_version: version + 1,
          ceremony_started_at: version ? "2026-12-19T13:00:00Z" : null, ceremony_completed_at: version >= steps.length - 1 ? "2026-12-19T13:01:00Z" : null };
        const privateStage = { ...common, run_id: reveal_run, next_display_step: final ? null : display_step + 1 };
        const detail = { ...management, ceremony: { ...privateStage, ceremony_steps: steps }, reveal_steps: podium.length,
          results_hidden: !open, results_state: open ? "open" : version ? "partial" : "hidden", reveal_step: released };
        const control = { id: tournament_id, cache_generation: 1, viewer_permissions: permission, ceremony: privateStage };
        const pictures = steps.slice(0, display_step + 1).map(({ step, kind, rank }) => ({ step, kind, rank, entries: rows.filter(r => r.rank === rank) }));
        const view = { ceremony_mode: "active", results_state: detail.results_state, results_hidden: !open,
          revealed_places: rows.filter(r => podium.indexOf(r.rank) < released), revealed_from_rank: podium[released - 1] ?? null,
          ceremony: { ...common, ceremony_steps: pictures } };
        const f = fixture(detail, control, { ...view, run_id: reveal_run, ceremony: { ...view.ceremony, ...privateStage, release_target: 2 } },
          { ...control, changed: true, ceremony: detail.ceremony, entries: rows, reveal_run });
        expect(await f.call(3, "show", target)).toEqual(detail);
        expect(await f.call(3, "ceremony_control", target)).toEqual(control);
        expect(await f.call(16, "tournament", target)).toEqual(view);
        if (!version) continue;
        const direction = version === steps.length ? "previous" : "next";
        const body = { ...order, expected_version: version, direction };
        expect(await f.call(5, direction === "next" ? "reveal_step" : "ceremony_display", { ...target, ...body })).toEqual({ ...control, changed: true });
        expect(f.sent.at(-1)?.body).toEqual(body);
      }
    }
  }
});

test("05 strict forms and critical management gate, no mixing of numeric and versioned targets", () => {
  for (const operation of ["ceremony_start", "ceremony_display", "ceremony_show_all", "reveal", "reveal_step"]) {
    const input = { club_id, ...target, operation, ...order, ...(["ceremony_display", "reveal_step"].includes(operation) ? { direction: "next" } : {}) };
    expect(definitions[id(5)].operations[operation]).toMatchObject({ risk_class: "critical_write", execution_gate: "agenda_confirmation",
      external_effect: "comvenio_public", permission_policy: { any_of: ["tournament_manage", "manage_tournaments"] } });
    expect(schemas[id(5)].input.parse(input)).toEqual(input);
    for (const bad of [{ reveal_run }, { step: 1 }, { request_id: "bad" }, { run_id: undefined }, { expected_version: true },
      { expected_version: -1 }, { expected_version: 0.1 }, { direction: operation === "ceremony_display" ? undefined : "previous" }]) {
      expect(schemas[id(5)].input.safeParse({ ...input, ...bad }).success).toBe(false);
    }
  }
});

test("05 conflicts expose only reviewed fields and never retry or downgrade the order", async () => {
  for (const detail of ["ceremony_disabled", "ceremony_not_allowed", "ceremony_request_conflict", "ceremony_input_too_fast",
    "ceremony_version_required", "ceremony_version_conflict", "reveal_run_changed", "tournament_invalid"]) {
    const error = { detail, ...(detail === "ceremony_version_conflict" ? { display_version: 0 } : {}),
      ...(detail === "tournament_invalid" ? { t2_reason: "run_id" } : {}) };
    const f = http(() => Response.json({ ...error, current: management }, { status: detail === "tournament_invalid" ? 422 : 409 }));
    const answer = await f.run(5, "reveal_step", { ...target, ...order, direction: "next" });
    expect(answer).toMatchObject(error);
    expect(answer).not.toHaveProperty("current");
    expect(f.calls).toHaveLength(1);
  }
});

type Request = { path: string; method: string; query?: Record<string, string>; body?: unknown };
function fixture(...answers: unknown[]) {
  const sent: Request[] = [];
  const client = { request: async (req: Request) => {
    sent.push(req);
    if (!answers.length) throw Error("Unexpected request " + req.path);
    return answers.shift();
  } } as never;
  return { sent, client, async call(n: number, op: string, fields = {}, transport: ReturnType<typeof createComvenioApiClient> = client) {
    const schema = schemas[id(n)];
    const input = schema.input.parse({ club_id, ...([1, 6, 7].includes(n) ? {} : { operation: op }), ...fields }) as JsonValue;
    const raw = await executeK9Operation(id(n), op, input, context, transport);
    return schema.output.parse(raw);
  } };
}

test("01 lists presets without a description, as the service sends them", async () => {
  // Only the Watten presets carry a text; the service sends null for all others (B-2026-12-22-18-19).
  const catalog = { ...enabled, sports: ["watten", "tennis"], formats: ["rounds", "knockout"], presets: [
    { key: "preiswatten", label: "Preiswatten", sport: "watten", format: "rounds", description: "Three rounds", settings: { round_count: 3 }, frame_settings: {} },
    { key: "tennis_ko", label: "Tennis", sport: "tennis", format: "knockout", description: null, settings: {}, frame_settings: {} }] };
  expect(await fixture(catalog).call(1, "list")).toEqual(catalog);
});

test("01 before 03, defaults come from the resolved sport, replay and copy do not copy state", async () => {
  for (const [preset, results_hidden] of [["preiswatten", true], ["tennis_liga", false], ["fussball_liga", false]] as const) {
    const response = { results_hidden, reveal_mode: "manual", sport: preset === "preiswatten" ? "watten" : preset === "tennis_liga" ? "tennis" : "football" };
    const f = fixture(enabled, enabled, response, enabled, response);
    expect(await f.call(1, "list")).toEqual(enabled);
    for (const source of [{ preset }, { copy_from: tournament_id }]) {
      expect(await f.call(3, "create", { ...source, title: "Cup", request_key: game_id })).toEqual(response);
      expect(f.sent.at(-2)?.path).toBe("/v2/presets");
      expect(f.sent.at(-1)?.body).toMatchObject({ ...source, request_key: game_id });
      expect(f.sent.at(-1)?.body).not.toHaveProperty("results_hidden");
    }
  }
  const changes = { results_hidden: false, reveal_mode: "on_finish" };
  const f = fixture(enabled, changes, enabled, changes, { tournaments: [management, { title: "Alt" }] });
  expect(await f.call(3, "create", { ...create, ...changes })).toEqual(changes);
  expect(f.sent[1]?.body).toMatchObject(changes);
  expect(await f.call(3, "update", { ...target, changes })).toEqual(changes);
  expect(f.sent[3]?.body).toEqual(changes);
  expect(await f.call(3, "list")).toEqual({ tournaments: [management, { title: "Alt" }] });
  for (const bad of [{ results_hidden: 0 }, { reveal_mode: "auto" }, { reveal_step: 2 }, { reveal_run }, { revealed_at: null }]) {
    expect(schemas[id(3)].input.safeParse({ club_id, operation: "create", ...create, ...bad }).success).toBe(false);
  }
});

test("no silent fallback if support is missing, inactive, contradictory or ignored", async () => {
  for (const signal of [{}, caps(false, true), caps(true, false)]) {
    const f = fixture(signal);
    await expect(f.call(3, "create", { ...create, results_hidden: true })).rejects.toMatchObject({ detail: "results_visibility_disabled" });
    expect(f.sent.map(r => r.method)).toEqual(["GET"]);
    const legacy = fixture(signal, { title: "Cup" });
    expect(await legacy.call(3, "create", create)).toEqual({ title: "Cup" });
  }
  const f = fixture(enabled, { results_hidden: false });
  await expect(f.call(3, "create", { ...create, results_hidden: true })).rejects.toMatchObject({ detail: "field_not_saved" });
  expect(f.sent.map(r => r.method)).toEqual(["GET", "POST"]);
});

const controls = [
  ["finish", { early: true }], ["reset", {}], ["reveal", {}], ["reveal_step", { step: 2 }],
] as const;
for (const [op, args] of controls) test("05 " + op + " binds the displayed run and never refreshes it", async () => {
  const input = { ...target, ...args };
  for (const bad of [undefined, "", 1, "old"]) {
    expect(schemas[id(5)].input.safeParse({ club_id, operation: op, ...input, reveal_run: bad }).success).toBe(false);
  }
  const f = fixture(management);
  expect(await f.call(5, op, { ...input, reveal_run })).toEqual(management);
  expect(f.sent).toHaveLength(1);
  expect(f.sent[0]).toMatchObject({ method: "POST", path: "/v2/tournaments/" + tournament_id + "/" + op.replace("_", "/"),
    query: { club_id, view: "management" }, body: { reveal_run, ...args } });
});

test("05 preview shows target, same and delayed steps leave all places protected until explicit release", async () => {
  const step = (step: number) => ({ ...target, reveal_run, step });
  for (const bad of [0, true, "1", 1.5, -1]) {
    expect(schemas[id(5)].input.safeParse({ club_id, operation: "reveal_step", ...step(1), step: bad }).success).toBe(false);
  }
  const f = fixture({ ...management, title: "Cup", status: "finished", secret: "private" }, { ceremony_mode: "legacy" });
  const def = definitions[id(5)];
  for (const name of ["reveal", "reveal_step"]) expect(def.operations[name]?.execution_gate).toBe("agenda_confirmation");
  const preview = await buildK9Preview(def, def.operations.reveal_step!, { club_id, ...step(1) }, context, f.client);
  expect(preview.summary).toContain("Schritt 1");
  expect(JSON.stringify(preview)).not.toContain("private");
  expect(f.sent[0]?.query?.view).toBe("management");
  const places = [1, 2, 2].map((rank, i) => ({ competition: "main", group: null, rank, rank_to: rank === 1 ? 1 : 3, start_no: i + 1, label: "Paar " + (i + 1) }));
  for (const [goal, reveal_step, changed] of [[1, 1, true], [1, 1, false], [2, 2, true], [1, 2, false]] as const) {
    const partial = { ...hidden, results_state: "partial", reveal_step };
    const response = { ...management, ...partial, changed, version: 6 + reveal_step };
    const view = { ...partial, revealed_from_rank: 3 - reveal_step, revealed_places: places.slice(2 - reveal_step), core: { standings: [], podium: [] } };
    const pair = fixture(response, view);
    expect(await pair.call(5, "reveal_step", step(goal))).toEqual(response);
    expect(pair.sent[0]?.body).toEqual({ reveal_run, step: goal });
    expect(await pair.call(16, "tournament", target)).toEqual(view);
    expect(pair.sent[1]?.query?.view).toBeUndefined();
  }
  const open = { ...management, results_hidden: false, results_state: "open", reveal_step: 2, revealed_at: "2026-12-19T13:00:00Z" };
  for (const changed of [true, false]) expect(await fixture({ ...open, changed }).call(5, "reveal", { ...target, reveal_run })).toEqual({ ...open, changed });
});

test("03, 07, 09, 10, 12, 14 and 15 retain partial rows, both own sides and distinct zero/null totals", async () => {
  const foreign = { home: { start_no: 5, label: "Paar 5" }, away: null, is_bye: true, result: null };
  const own = { result, status: "entered" };
  const groups = [{ name: "A", table: [] }];
  const games = { ...personal, games: [own, foreign] };
  const matches = { ...personal, matches: [{ result: null, delay_minutes: null, planned_at: "2026-12-19T10:35:00Z" }] };
  const summary = { tournament: hidden, games_reported: 1, games_total: 2, games_confirmed: 0, podium: [], shared_ranks: [] };
  const cases: [number, string, object, object][] = [
    [3, "show", target, { ...personal, rounds: [{ games_reported: 1 }] }], [7, "list", target, games],
    [9, "summary", target, summary], [9, "standings", target, { ...personal, rows: [] }],
    [10, "list", { game_id }, { scoresheets: [{ game_result: result }] }],
    [12, "games", { ...target, round: 2 }, games], [12, "standings", target, { ...personal, rows: [] }],
    [12, "matches", target, matches], [12, "groups", target, { groups }], [12, "bracket", target, { rounds: [] }],
    [14, "bracket", target, { rounds: [] }], [15, "groups", target, { groups }], [15, "list", target, matches],
  ];
  for (const [n, op, input, response] of cases) {
    const f = fixture(response);
    expect(await f.call(n, op, input)).toEqual(response);
    expect(f.sent[0]?.query?.view).toBe(n === 12 ? "player" : "management");
    expect(f.sent).toHaveLength(1);
  }
  for (const n of [7, 15]) {
    const empty = { ...hidden, my_points: [], [n === 7 ? "games" : "matches"]: [] };
    expect(await fixture(empty).call(n, "list", target)).toEqual(empty);
  }
  expect(schemas[id(9)].output.safeParse({ rows: null }).success).toBe(false);
  expect(schemas[id(7)].output.safeParse({ games: [{ result: {} }] }).success).toBe(false);
});

test("16 keeps only supplied schedule, counters and ceremony fields, no management data", async () => {
  const stats = { games_total: 2, games_reported: 1, games_confirmed: 0 };
  const progress = { round: 1, rounds_planned: 2, games_in_round: 2, games_reported_in_round: 1, games_confirmed_in_round: 0 };
  const core = { settings: {}, stats, tables: [{ ref: "w-1-3", table_no: 3, round: 1, is_bye: true, away: null, live: null, result: null }], standings: [], podium: [] };
  const main = { matches_total: 1, matches_reported: 0, matches_confirmed: 1 };
  const side = { matches_total: 2, matches_reported: 2, matches_confirmed: 0 };
  for (const data of [core, { stats: main, stats_by_competition: { main, side }, competitions: [{ key: "main", standings: [], podium: [], groups: [{ table: [] }] }] }]) {
    const view = { ...hidden, progress, core: data, revealed_places: [], revealed_from_rank: null, engagement: { reactions: false, tips: false, cheers: false } };
    expect(await fixture({ ...view, reveal_run, reveal_steps: 3, my_points: [] }).call(16, "tournament", target)).toEqual(view);
  }
  for (const bad of [{ stats: null }, { standings: null }]) expect(schemas[id(16)].output.safeParse({ core: bad }).success).toBe(false);
  const ticker = { items: [], last_seq: 42, has_more: false, reset_seq: 0 };
  expect(await fixture(ticker).call(16, "ticker", { ...target, after: 42 })).toEqual(ticker);
  const card = { editions: [{ results_state: "partial", rank: null, my_points: personal.my_points }] };
  expect(await fixture(card).call(16, "player_card")).toEqual(card);
});

for (const count of [10, 11, 50, 51, 501]) test("unbroken ties in series, summary and ceremony: " + count, async () => {
  const rows = Array.from({ length: count }, (_, i) => ({ label: "Paar " + (i + 1), rank: 1 }));
  const podium = rows.map(({ label, rank }) => ({ rank, name: label }));
  const places = rows.map((r, i) => ({ ...r, competition: "main", group: null, start_no: i + 1, rank_to: count }));
  // Previous output contracts for the four podium paths. Feed the same envelopes to both generations.
  const oldRank = z.object({ rank: z.int(), label: z.string().nullable() });
  const oldName = z.object({ rank: z.int(), name: z.string().nullable() });
  const oldSeries = z.object({ honor_roll: z.array(z.object({ podium: z.array(oldName).max(10) })) });
  const oldEditions = z.object({ editions: z.array(z.object({ podium: z.array(oldRank).max(10) })) });
  const oldView = z.object({ core: z.object({ podium: z.array(oldRank).max(10), stats: z.object({}).optional() }) });
  const oldSummary = z.object({ podium: z.array(oldName).max(50) });
  const series = { series_id: game_id };
  for (const results_state of ["hidden", "partial", "open"]) {
    const open = results_state === "open";
    const item = { results_state, podium: open ? podium : [] };
    const edition = { results_state, podium: open ? rows : [] };
    const core = { podium: edition.podium, standings: edition.podium };
    const view = { results_state, core, revealed_places: results_state === "partial" ? places : [] };
    const f = fixture({ honor_roll: [item] }, { editions: [edition] }, view, item, view);
    expect(oldSeries.safeParse({ honor_roll: [item] }).success).toBe(!open || count <= 10);
    expect(oldEditions.safeParse({ editions: [edition] }).success).toBe(!open || count <= 10);
    expect(oldView.safeParse(view).success).toBe(!open || count <= 10);
    expect(oldSummary.safeParse(item).success).toBe(!open || count <= 50);
    expect(oldView.safeParse({ core: { podium: [], stats: null } }).success).toBe(false);
    expect(await f.call(2, "show", series)).toEqual({ honor_roll: [item] });
    expect(await f.call(16, "series", series)).toEqual({ editions: [edition] });
    expect(await f.call(16, "tournament", target)).toEqual(view);
    expect(await f.call(9, "summary", target)).toEqual(item);
    expect(await f.call(16, "tournament", target)).toEqual(view);
  }
});

function http(reply: (url: URL, init: RequestInit) => Response) {
  const calls: URL[] = [];
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, { fetch: async (url, init) => {
    const path = new URL(String(url));
    calls.push(path);
    return reply(path, init ?? {});
  } });
  return { calls, async run(n: number, op: string, input: object) {
    try {
      return await fixture().call(n, op, input, client);
    } catch (error) {
      const out = publicToolError(context, "https://mcp.comvenio.app", error, "write", id(n));
      return toPublicError(new ConnectorClientError("turnier", out.structuredContent), { lang: "de" });
    }
  } };
}

test("05 stale finish, reset and both reveals, invalid input and step conflicts never retry", async () => {
  for (const [op, args] of controls) {
    const f = http(() => Response.json({ detail: "reveal_run_changed", current: management }, { status: 409 }));
    const answer = await f.run(5, op, { ...target, ...args, reveal_run });
    expect(answer).toMatchObject({ code: "CONFLICT", detail: "reveal_run_changed" });
    expect(answer).not.toHaveProperty("current");
    expect(f.calls).toHaveLength(1);
  }
  for (const [status, error] of [[409, { detail: "reveal_step_conflict", reveal_step: 1, reveal_steps: 2 }],
    [409, { detail: "reveal_not_allowed" }], [422, { detail: "tournament_invalid", t2_reason: "step" }]] as const) {
    const f = http(() => Response.json({ ...error, result, secret: "private" }, { status }));
    const response = await f.run(5, "reveal_step", { ...target, reveal_run, step: 3 });
    expect(response).toMatchObject(error);
    expect(response).not.toHaveProperty("result");
    expect(f.calls).toHaveLength(1);
  }
});

test("03/13 locked changes in either direction, pure knockout and paused participation", async () => {
  const cases: [number, string, object, number, string][] = [
    [3, "update", { ...target, changes: { results_hidden: true } }, 409, "results_visibility_locked"],
    [3, "update", { ...target, changes: { results_hidden: false } }, 409, "results_visibility_locked"],
    [3, "create", { ...create, preset: "tennis_ko", results_hidden: true }, 422, "results_hidden_knockout"],
    [13, "create", { ...target, key: "second", title: "Nebenrunde", format: "knockout" }, 422, "results_hidden_knockout"],
    [16, "tip", { ...target, start_no: 1 }, 409, "engagement_off"],
  ];
  for (const [n, op, input, status, detail] of cases) {
    const f = http(url => url.pathname.endsWith("/presets") ? Response.json(enabled) : Response.json({ detail }, { status }));
    expect(await f.run(n, op, input)).toMatchObject({ detail });
    expect(f.calls).toHaveLength(n === 3 ? 2 : 1);
  }
});

test("06 three starts, table and bye, management only", async () => {
  const pairings = [{ home_start_no: 1, away_start_no: 2 }, { home_start_no: 3 }];
  const raw = { round: { number: 1 }, games: [{ table_no: 1, result: null }, { table_no: 2, is_bye: true, result: { home: result.home, away: null } }] };
  for (const manager of [true, false]) {
    const saved: unknown[] = [];
    const f = http((url, init) => {
      if (!manager || url.searchParams.get("view") !== "management") return Response.json({ detail: "forbidden" }, { status: 403 });
      saved.push(JSON.parse(String(init.body)));
      return Response.json(raw);
    });
    const output = await f.run(6, "set", { ...target, round: 1, pairings });
    if (manager) expect(output).toEqual(raw);
    else expect(output).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(saved).toEqual(manager ? [{ pairings }] : []);
    expect(f.calls).toHaveLength(1);
  }
});

for (const table of [false, true]) for (const operation of ["set", "confirm", "claim", "release"]) {
  const op = (table ? "table_" : "") + operation;
  test("08 " + op + " on fresh state, foreign target is opaque", async () => {
    const input = { ...table ? { ...target, table_no: 1, round: 2 } : { game_id }, ...operation === "set" ? result : {} };
    for (const manager of [true, false]) {
      const previous = { id: game_id, claimed: operation === "release", status: operation === "confirm" ? "entered" : "open",
        result: operation === "confirm" ? result : null, result_version: 2, writer_gen: 1 };
      let stored = previous;
      const f = http((url, init) => {
        if (!manager || url.searchParams.get("view") !== "management") return Response.json({ detail: "not_found" }, { status: 404 });
        const body = JSON.parse(String(init.body ?? "{}"));
        stored = { ...previous, claimed: operation === "claim", result_version: 3,
          status: operation === "set" ? "entered" : operation === "confirm" ? "confirmed" : "open",
          result: operation === "set" ? { home: body.home, away: body.away } : previous.result };
        return Response.json(stored);
      });
      const output = await f.run(8, op, input);
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]?.pathname.endsWith((table ? "/tables/1/" : "/games/" + game_id + "/") + (operation === "set" ? "result" : operation))).toBe(true);
      if (table) expect(f.calls[0]?.searchParams.get("round")).toBe("2");
      if (manager) {
        expect(stored).not.toBe(previous);
        expect(output).toEqual(stored);
      } else {
        expect(stored).toBe(previous);
        expect(output).toMatchObject({ code: "NOT_FOUND" });
        expect(JSON.stringify(output)).not.toContain(game_id);
        expect(output).not.toHaveProperty("result");
      }
    }
  });
}

test("12 forces player for every write, including sheets, even with management rights", async () => {
  for (const [op, fields] of Object.entries({
    set: { game_id, ...result }, confirm: { game_id }, claim: { game_id }, release: { game_id }, dispute: { game_id },
    sheet_create: { game_id }, sheet_entry: { scoresheet_id: game_id, side: "home", points: 2 }, sheet_list: { game_id },
    match_set: { match_id: game_id, type: "played", goals: { home: 2, away: 1 } }, match_confirm: { match_id: game_id },
    match_dispute: { match_id: game_id, type: "played", goals: { home: 2, away: 1 } },
    live_read: { match_id: game_id }, live: { match_id: game_id, run: 1, version: 0, sets: [{ home: 3, away: 2 }] },
  })) {
    const f = fixture({});
    await f.call(12, op, fields);
    expect(f.sent[0]?.query).toEqual({ view: "player" });
  }
  const f = http((url) => url.searchParams.get("view") === "player" && url.pathname.endsWith("/confirm")
    ? Response.json({ detail: "forbidden" }, { status: 403 }) : Response.json({ result, status: "entered" }));
  expect(await f.run(12, "set", { game_id, ...result })).toEqual({ result, status: "entered" });
  expect(await f.run(12, "confirm", { game_id })).toMatchObject({ code: "PERMISSION_DENIED" });
  expect(f.calls).toHaveLength(2);
});

test("15 and 16 switch from an empty group table to a drawn semi-final in one response", async () => {
  const match = { phase: "knockout", stage: "semi", home: { start_no: 1 }, away: { start_no: 3 }, result: null };
  const group = { name: "A", table: [{ rank: 1, points: 6 }] };
  const prior = { ...hidden, core: { competitions: [{ key: "main", matches: [], groups: [{ name: "A", table: [] }] }] } };
  const after = { results_state: "open", results_hidden: false, revealed_places: [], revealed_from_rank: null,
    core: { competitions: [{ key: "main", matches: [match], groups: [group] }] } };
  const f = fixture({ groups: [{ name: "A", table: [] }] }, prior, { matches: [match] }, { groups: [group] }, after);
  expect(await f.call(15, "groups", target)).toEqual({ groups: [{ name: "A", table: [] }] });
  expect(await f.call(16, "tournament", target)).toEqual(prior);
  expect(await f.call(15, "list", target)).toEqual({ matches: [match] });
  expect(await f.call(15, "groups", target)).toEqual({ groups: [group] });
  expect(await f.call(16, "tournament", target)).toEqual(after);
  expect(f.sent.map(req => req.query?.view)).toEqual(["management", undefined, "management", "management", undefined]);
});

test("personal Watten dispute and score sheet preserve only fields returned for the caller", async () => {
  const dispute = { by_side: "away", result: { home: result.away, away: result.home } };
  const game = { result, dispute, writer_gen: 1, result_version: 3 };
  const sheet = { game_result: result, entries: [{ seq: 1, points: 2 }], writer_gen: 1, result_version: 3 };
  const f = fixture(game, { scoresheets: [sheet] }, { scoresheets: [sheet] });
  expect(await f.call(12, "dispute", { game_id, ...dispute.result })).toEqual(game);
  expect(await f.call(12, "sheet_list", { game_id })).toEqual({ scoresheets: [sheet] });
  expect(await f.call(10, "list", { game_id })).toEqual({ scoresheets: [sheet] });
});

test("same account reads own table, a public bye and a registration without a role", async () => {
  const game = { result, table_no: 1, confirmed_by_role: null };
  const table = { table_no: 1, home: { start_no: 1, label: "Paar 1" }, result: null, live: null };
  const bye = { table_no: 2, home: { start_no: 3, label: "Paar 3" }, away: null, is_bye: true, result: null, live: null };
  const core = { kind: "watten", standings: [], settings: {}, stats: { games_total: 1, games_confirmed: 1 }, tables: [table, bye] };
  const view = { ...hidden, core, spotlight: null, revealed_places: [], revealed_from_rank: null };
  const player = { ...personal, games: [game] };
  const mine = { role: null, entry: { name: "Paar 1" }, hide_name_mine: false };
  const f = fixture(player, view, mine, { competitions: [{ key: "main", settings: {} }] });
  expect(await f.call(12, "games", target)).toEqual(player);
  expect(await f.call(16, "tournament", target)).toEqual(view);
  expect(await f.call(11, "mine", target)).toEqual(mine);
  expect(await f.call(13, "list", target)).toEqual({ competitions: [{ key: "main", settings: {} }] });
  expect(f.sent.map(r => r.query?.view)).toEqual(["player", undefined, "player", "management"]);
});

test("reset changes the run, automatic finish and manual release remain distinct", async () => {
  const reset = { ...management, reveal_mode: "on_finish", cache_generation: 2, reveal_run: game_id, reveal_steps: 0 };
  const at = "2026-12-19T13:00:00Z";
  const automatic = { ...reset, results_hidden: false, results_state: "open", reveal_mode: "on_finish", revealed_at: at, finished_at: at };
  const f = fixture(reset, automatic);
  expect(await f.call(5, "reset", { ...target, reveal_run })).toEqual(reset);
  expect(await f.call(5, "finish", { ...target, reveal_run: game_id })).toEqual(automatic);
  expect(f.sent.map(req => req.body)).toEqual([{ reveal_run }, { early: false, reveal_run: game_id }]);
});

test("opaque 404 for wrong game, sheet and live targets has no current data, no second attempt", async () => {
  for (const [n, op, fields] of [[10, "show", { scoresheet_id: game_id }], [12, "sheet_list", { game_id }],
    [12, "match_confirm", { match_id: game_id }], [15, "live", { match_id: game_id, confirm: true, run: 1, version: 1 }]] as const) {
    const f = http(() => Response.json({ detail: "not_found", current: { run: 10, version: 0 }, game_id, result }, { status: 404 }));
    const response = await f.run(n, op, fields);
    expect(response).toMatchObject({ code: "NOT_FOUND" });
    expect(response).not.toHaveProperty("current");
    expect(JSON.stringify(response)).not.toContain(game_id);
    expect(f.calls).toHaveLength(1);
  }
});

test("03 exact keyed replay after deactivation is checked by the service, changed request conflicts", async () => {
  const request = { ...create, results_hidden: false, reveal_mode: "on_finish", request_key: game_id };
  const f = http((url, init) => {
    if (url.pathname.endsWith("/presets")) return Response.json(caps(true, false));
    const input = JSON.parse(String(init.body));
    return input.request_key === game_id && input.results_hidden === false
      ? Response.json({ id: tournament_id, results_hidden: false, reveal_mode: "on_finish" })
      : Response.json({ detail: "request_key_reused" }, { status: 409 });
  });
  expect(await f.run(3, "create", request)).toEqual({ id: tournament_id, results_hidden: false, reveal_mode: "on_finish" });
  expect(await f.run(3, "create", { ...request, results_hidden: true })).toMatchObject({ detail: "request_key_reused" });
  expect(f.calls).toHaveLength(4);
});

test("06 and table 08 preview never include scores, opponents or the release run", async () => {
  for (const [n, operation] of [[6, "set"], [8, "table_set"]] as const) {
    const def = definitions[id(n)];
    const f = fixture({ title: "Cup", status: "running", games: [{ result }], reveal_run });
    const preview = await buildK9Preview(def, def.operations[operation]!, { club_id, tournament_id }, context, f.client);
    expect(preview.subject).toBe("Cup");
    expect(JSON.stringify(preview)).not.toContain("points");
    expect(JSON.stringify(preview)).not.toContain(reveal_run);
    expect(f.sent.map(req => req.method)).toEqual(["GET"]);
  }
});
