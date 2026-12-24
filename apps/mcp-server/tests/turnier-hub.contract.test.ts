import { expect, test } from "bun:test";
import { createComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import { toPublicError, formatCliError } from "../../../src/errors.ts";
import { ConnectorClientError } from "../../../src/mcp/client.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K9_ACTION_DEFINITIONS } from "../src/tools/meeting-tournament/definitions.ts";
import { executeK9Operation } from "../src/tools/meeting-tournament/handlers.ts";
import { K9_ACTION_SCHEMAS } from "../src/tools/meeting-tournament/schemas.ts";

const club_id = "22222222-2222-4222-8222-222222222222";
const tournament_id = "11111111-1111-4111-8111-111111111111";
const match_id = "33333333-3333-4333-8333-333333333333";
const context = { request_id: tournament_id, surface: "cli", provider: null, subject_id: match_id, oauth_grant_id: match_id,
  club_id, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
const tournament = "cai.turnier.03.tournament";
const matches = "cai.turnier.15.matches";
const play = "cai.turnier.12.play";
const list = { operation: "list", tournament_id };
const live = { operation: "live", match_id, run: 1, version: 0 };
const goal = { regular: { home: 1, away: 0 }, period: "first_half", minute: 12 };
const tennis = { sets: [{ home: 3, away: 2, tiebreak: null, match_tiebreak: false }] };

function fixture(...answers: unknown[]) {
  const sent: { method: string; path: string; query?: unknown; body?: unknown }[] = [];
  const client = { request: async (req: typeof sent[number]) => { sent.push(req); return answers.shift() ?? {}; } };
  return { sent, async call(input: { operation: string } & Record<string, unknown>, id: typeof tournament | typeof matches | typeof play = matches) {
    const schema = K9_ACTION_SCHEMAS[id];
    const parsed = schema.input.parse({ ...input, club_id }) as JsonValue;
    return schema.output.parse(await executeK9Operation(id, input.operation, parsed, context, client as never));
  } };
}

test("day options are siblings of settings, preserving omissions, false, zero and explicit null", async () => {
  const options = { auto_assign_places: true, match_duration_minutes: 480, break_minutes: 180, public_table_stats: false, public_day_plan: true };
  const changes = { auto_assign_places: false, match_duration_minutes: null, break_minutes: 0, names_retention: { winners: null, others: 20 } };
  const { call, sent } = fixture({}, options, changes, { tournaments: [options] });
  expect(await call({ operation: "create", title: "Cup", preset: "fussball_ko", ...options }, tournament)).toEqual(options);
  expect(sent[1]).toMatchObject({ method: "POST", path: "/v2/tournaments", body: options });
  expect(await call({ operation: "update", tournament_id, changes }, tournament)).toEqual(changes);
  expect(sent[2]?.body).toEqual(changes);
  expect(await call({ operation: "list" }, tournament)).toEqual({ tournaments: [options] });
  await call({ operation: "update", tournament_id, changes: { names_retention: null } }, tournament);
  expect(sent[4]?.body).toEqual({ names_retention: null });
  for (const bad of [{ match_duration_minutes: 0 }, { match_duration_minutes: 481 }, { break_minutes: -1 }, { break_minutes: 181 },
    { break_minutes: 1.5 }, { auto_assign_places: 1 }, { public_table_stats: null }, { public_day_plan: "true" }, { names_retention: { others: 21 } }]) {
    expect(K9_ACTION_SCHEMAS[tournament].input.safeParse({ club_id, tournament_id, operation: "update", changes: bad }).success).toBe(false);
  }
});

test("filtered matches keep the edition plan, player responses omit management scores", async () => {
  const row = { id: match_id, stage: "semi", queue_pos: 2, planned_at: "2026-12-19T09:35:00Z", expected_at: "2026-12-19T09:45:00Z", delay_minutes: 10 };
  const full = { matches: [{ ...row, delay_minutes: 0 }, row, { stage: null, queue_pos: null, planned_at: null, expected_at: null, delay_minutes: null }] };
  const { call, sent } = fixture(full, { matches: [row] });
  expect(await call(list)).toEqual(full);
  expect(await call({ ...list, round: 2 })).toEqual({ matches: [row] });
  expect(sent[1]?.query).toEqual({ club_id, round: "2", view: "management" });
  const changes = { place_id: tournament_id, starts_at: null };
  await call({ operation: "patch", match_id, changes });
  expect(sent[2]?.body).toEqual(changes);
  expect(K9_ACTION_SCHEMAS["cai.turnier.12.play"].output.parse({ matches: [{ ...row, live_run: 1, live: null }] })).toEqual({ matches: [row] });
});

for (const state of [tennis, goal]) test(`list, live, resume and reset ${Object.keys(state)[0]}`, async () => {
  const current = { run: 1, version: 1, ...state };
  const empty = { run: 2, version: 0 };
  const rows = (live_run: number, live: unknown) => ({ matches: [{ id: match_id, result_version: 8, live_run, live }] });
  const { sent, call } = fixture(rows(1, null), current, rows(1, current), empty, rows(2, null));
  expect(await call(list)).toEqual(rows(1, null));
  expect(await call({ ...live, ...state })).toEqual(current);
  expect(await call(list)).toEqual(rows(1, current));
  expect(await call({ ...live, version: 1, confirm: true })).toEqual(empty);
  expect(await call(list)).toEqual(rows(2, null));
  expect(sent.map(r => r.method)).toEqual(["GET", "PUT", "GET", "DELETE", "GET"]);
  expect(sent[1]?.path).toBe(`/v2/matches/${match_id}/live`);
  expect(sent[3]?.path).toBe(sent[1]?.path);
  expect(sent[1]?.body).toEqual({ ...state, run: 1, version: 0 });
  expect(sent[3]?.body).toEqual({ confirm: true, run: 1, version: 1 });
});

test("live requires both comparison values and exactly one complete score or explicit reset", () => {
  for (const variant of [{}, { confirm: false }, { confirm: true, version: undefined }, { ...goal, run: 0 }, { ...goal, version: -1 },
    { ...goal, run: undefined }, { ...goal, result_version: 3 }, { ...goal, minute: 151 }, { ...goal, ...tennis },
    { ...tennis, confirm: true }, { sets: [] }, { sets: [{ home: 1, away: 1, name: "private" }] }]) {
    expect(K9_ACTION_SCHEMAS[matches].input.safeParse({ club_id, ...live, ...variant }).success).toBe(false);
  }
});

for (const state of [tennis, goal]) test(`a player reads and reports the live score of the own match, ${Object.keys(state)[0]}`, async () => {
  const current = { run: 1, version: 1, ...state };
  const { sent, call } = fixture({ run: 1, version: 0 }, current, current);
  expect(await call({ operation: "live_read", match_id }, play)).toEqual({ run: 1, version: 0 });
  expect(await call({ ...live, ...state }, play)).toEqual(current);
  expect(await call({ operation: "live_read", match_id }, play)).toEqual(current);
  // The view of the player, never the one of the management, and no club that would ask for its rights.
  const query = { view: "player" }, path = `/v2/matches/${match_id}/live`;
  expect(sent.map(({ method, path, query, body }) => ({ method, path, query, body }))).toEqual([
    { method: "GET", path, query, body: undefined }, { method: "PUT", path, query, body: { ...state, run: 1, version: 0 } },
    { method: "GET", path, query, body: undefined },
  ]);
});

test("a player cannot reset the live score, and sends exactly one complete score", () => {
  const parses = (input: Record<string, unknown>) => K9_ACTION_SCHEMAS[play].input.safeParse({ club_id, ...live, ...input }).success;
  expect(parses(goal)).toBe(true);
  expect(parses(tennis)).toBe(true);
  for (const variant of [{}, { confirm: true }, { ...goal, confirm: true }, { ...goal, ...tennis }, { ...goal, run: undefined },
    { ...goal, version: undefined }, { regular: goal.regular }, { sets: [] }]) expect(parses(variant)).toBe(false);
  expect(Object.keys(K9_ACTION_DEFINITIONS[play].operations.live!.backend_routes)).toHaveLength(1);
});

async function refused(input: Record<string, JsonValue>, status: number, body: unknown, action: typeof matches | typeof play = matches) {
  let calls = 0;
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, { fetch: async () => {
    calls++;
    return Response.json(body, { status });
  } });
  try {
    await executeK9Operation(action, "live", { club_id, ...live, ...input }, context, client);
  } catch (error) {
    expect(calls).toBe(1);
    const result = publicToolError(context, "https://mcp.comvenio.app", error, "write", action);
    return toPublicError(new ConnectorClientError("live", result.structuredContent), { lang: "de" });
  }
  throw new Error("expected refusal");
}

test("stale live PUT and DELETE show only the safe current score, even after reset", async () => {
  for (const current of [{ run: 2, version: 0 }, { run: 2, version: 3, ...goal }, { run: 1, version: 2, ...tennis }]) {
    const error = await refused(current.version ? { confirm: true } : goal, 409, { detail: "live_version_conflict", current: { ...current, name: "private" } });
    expect(error).toMatchObject({ code: "CONFLICT", detail: "live_version_conflict", current });
    expect(JSON.stringify(error)).not.toContain("private");
    expect(formatCliError(error)).toContain("Lauf");
  }
});

test("a player learns the current score of the other device and the field to correct", async () => {
  const current = { run: 1, version: 3, ...goal };
  const stale = await refused(goal, 409, { detail: "live_version_conflict", current: { ...current, name: "private" } }, play);
  expect(stale).toMatchObject({ code: "CONFLICT", detail: "live_version_conflict", current });
  expect(JSON.stringify(stale)).not.toContain("private");
  const wrong = await refused(goal, 422, { detail: "live_invalid", t2_reason: "minute" }, play);
  expect(wrong).toMatchObject({ code: "VALIDATION_FAILED", t2_reason: "minute" });
  expect(await refused(goal, 403, { detail: "forbidden" }, play)).toMatchObject({ code: "PERMISSION_DENIED" });
  expect(formatCliError(await refused(goal, 409, { detail: "live_scores_off" }, play))).toContain("Live-Stände sind für dieses Turnier ausgeschaltet");
});

test("a refused live score says what is wrong with it, not that a field is missing", async () => {
  const said: [string, string][] = [["goals_step", "höchstens ein Tor"], ["minute", "steht nur bei einem neuen Tor"], ["period", "Spielphase (period) und Tore"],
    ["sets", "Sende alle Sätze"], ["set_2", "Satz 2 passt nicht"], ["set_3", "match_tiebreak: true"], ["run", "live_read"], ["version", "live_read"], ["confirm", "live_read"]];
  for (const action of [play, matches] as const) for (const [t2_reason, part] of said) {
    const text = formatCliError(await refused(goal, 422, { detail: "live_invalid", t2_reason }, action));
    expect(text).toContain(part);
    expect(text).not.toContain("Ein Feld fehlt");
  }
});

test("half-time goal keeps both reasons and a useful sentence", async () => {
  const reason = { t2_reason: "period", t2_reason_detail: "goals_in_half_time" };
  const error = await refused({ ...goal, period: "half_time" }, 422, { detail: "live_invalid", ...reason });
  expect(error).toMatchObject({ code: "VALIDATION_FAILED", ...reason });
  expect(formatCliError(error)).toContain("In der Pause lassen sich Tore nicht ändern");
});
