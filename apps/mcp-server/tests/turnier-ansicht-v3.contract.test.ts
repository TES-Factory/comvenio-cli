import { expect, test } from "bun:test";
import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { publicToolError } from "../src/public-tool-error.ts";
import { K9_ACTION_DEFINITIONS as defs, K9_ACTION_SCHEMAS as schemas, executeK9Operation } from "../src/tools/meeting-tournament";

const view = "cai.turnier.16.view";
const play = "cai.turnier.12.play";
const edition = "cai.turnier.03.tournament";
const club_id = "11111111-1111-4111-8111-111111111111";
const tournament_id = "22222222-2222-4222-8222-222222222222";
const second = "33333333-3333-4333-8333-333333333333";
const context: RequestContext = {
  club_id, request_id: second, surface: "cli", provider: null, subject_id: second, oauth_grant_id: second,
  department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
};
const base = "/v2/tournaments/" + tournament_id;
const visible = "/v2/view/tournaments/" + tournament_id;
const ref = "w-3-4";
const round_schedule = [
  { round: 1, starts_at: "2027-07-10T10:30:00+02:00", status: "binding" },
  { round: 2, starts_at: "2027-07-10T13:00:00+02:00", status: "planned" },
];
type Data = Record<string, unknown>;

async function read(action: typeof view | typeof play, operation: string, fields: Data, path: string, query: Data, reply: Data) {
  const sent: Data[] = [];
  const client = { request: async (req: Data) => { sent.push(req); return reply; } } as never;
  const input = schemas[action].input.parse({ club_id, operation, tournament_id, ...fields });
  const result = await executeK9Operation(action, operation, input as never, context, client);
  expect(defs[action].operations[operation]).toMatchObject({ risk_class: "read", required_scopes: ["event.read"], permission_policy: { owner_or_self_allowed: true } });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ method: "GET", path });
  expect(sent[0]!.query).toEqual({ club_id, ...(action === play ? { view: "player" } : {}), ...query });
  return schemas[action].output.parse(result);
}

test("ticker pages keep the cursor across an unknown kind, a booking, its withdrawal and the next play", async () => {
  const data = { ref, round: 3, table_no: 4, partie_no: 4, step_no: 10, play_no: 10, side: "home", points: 2, home_points: 15, away_points: 12 };
  const booked = { seq: 118, at: "2027-07-10T14:36:00Z", kind: "play_booked", ref_seq: null, withdrawn: true, highlight: false, data };
  const pages = [
    { seq: 117, kind: "future_kind" },
    booked,
    { ...booked, seq: 121, kind: "play_withdrawn", ref_seq: 118, withdrawn: false, data: { ...data, step_no: 11, home_points: 14 } },
    { ...booked, seq: 122, withdrawn: false, data: { ...data, step_no: 12, play_no: 11, side: "away", home_points: 14, away_points: 14 } },
  ];
  const kinds = "play_booked,play_withdrawn";
  const filter = { kinds, round: 3, start_no: 4, highlights: false };
  let after = 116;
  for (const item of pages) {
    const expected = { reset_seq: 80, filters: ["kinds"], items: [item], last_seq: item.seq, has_more: item.seq < 122 };
    const page = await read(view, "ticker", { after, limit: 1 }, visible + "/ticker", { after: String(after), limit: "1" }, expected);
    expect(page).toEqual(expected);
    after = (page as typeof expected).last_seq;
  }
  for (const page of [
    { items: [], last_seq: 117, has_more: false },
    { reset_seq: 80, filters: ["kinds"], items: [booked], last_seq: 118, has_more: true },
    { reset_seq: 130, filters: ["kinds"], items: [], last_seq: 117, has_more: false },
  ]) {
    expect(await read(view, "ticker", { ...filter, after: 117, limit: 1 }, visible + "/ticker",
      { kinds, round: "3", start_no: "4", highlights: "false", after: "117", limit: "1" }, page)).toEqual(page);
  }
});

test("protected events on separate pages carry start numbers only", async () => {
  const data = { ref, round: 3, table_no: 4, partie_no: 4, home: { start_no: 4 }, away: { start_no: 11 } };
  for (const item of [
    { seq: 125, kind: "penalty_booked", ref_seq: null, withdrawn: true, data: { ...data, step_no: 12, side: "away", points: 1 } },
    { seq: 126, kind: "protected_withdrawn", ref_seq: 125, withdrawn: false, data: { ...data, step_no: 13 } },
  ]) {
    const after = item.seq - 1;
    const unsafe = { ...item, label: "private", data: { ...item.data, home: { start_no: 4, label: "private" }, writer_name: "private" } };
    expect(await read(view, "ticker", { after, limit: 1 }, visible + "/ticker", { after: String(after), limit: "1" }, { items: [unsafe] }))
      .toEqual({ items: [item] });
  }
});

test("match preserves capped scores, protected undo and score-only steps after expiry", async () => {
  const steps = [
    { step_no: 10, play_no: 10, side: "home", points: 2, home: 15, away: 12, undoes_step_no: null, protected: false },
    { step_no: 11, play_no: null, side: null, points: null, home: 14, away: 12, undoes_step_no: 10, protected: false },
    { step_no: 12, play_no: null, side: "away", points: 1, home: 14, away: 13, undoes_step_no: null, protected: true },
    { step_no: 13, play_no: null, side: null, points: null, home: 14, away: 12, undoes_step_no: 12, protected: true },
  ];
  for (const complete of [true, false]) {
    const part = { partie_no: 4, steps: complete ? steps : steps.map(({ home, away }) => ({ home, away })) };
    const course = { complete, truncated: false, partien: [part] };
    const reply = { reset_seq: 80, ref, course, head_to_head: null };
    const unsafe = part.steps.map(step => ({ ...step, kind: "game", rule: "rule", note: "private", writer: "private", label: "private" }));
    expect(await read(view, "match", { ref }, visible + "/matches/" + ref, {},
      { ...reply, course: { ...course, partien: [{ ...part, steps: unsafe }] } })).toEqual(reply);
  }
  expect(schemas[view].input.safeParse({ club_id, tournament_id, operation: "match", ref: "../games" }).success).toBe(false);
  const legacy = { ref, course: { partien: [{ partie_no: 1, steps: [{ home: 2, away: 0 }] }] } };
  expect(schemas[view].output.parse(legacy)).toEqual(legacy);
});

test("a hidden match never triggers a lookup with broader rights", async () => {
  const paths: string[] = [];
  const client = { request: async ({ path }: { path: string }) => { paths.push(path); throw new Error("not_found"); } } as never;
  await expect(executeK9Operation(view, "match", { club_id, tournament_id, ref }, context, client)).rejects.toThrow("not_found");
  expect(paths).toEqual([visible + "/matches/" + ref]);
});

test("table and round use the supplied totals and latest play across sheets, including uncertain and legacy scores", async () => {
  const score = { partie_no: 4, home_points: 14, away_points: 14, partien: { home: 1, away: 2 } };
  for (const live of [
    { ...score, total_points: { home: 48, away: 51 }, last_play: { side: "away", points: 2 } },
    { ...score, away_points: 12, total_points: { home: 48, away: 49 }, last_play: { side: "home", points: 3 } },
    // Two open sheets. The displayed sheet stays the same as the last play alternates.
    { ...score, partie_no: 2, home_points: 10, total_points: { home: 44, away: 51 }, last_play: { side: "home", points: 2 } },
    { ...score, partie_no: 2, home_points: 10, total_points: { home: 44, away: 54 }, last_play: { side: "away", points: 3 } },
    { ...score, partie_no: 2, total_points: { home: 48, away: 54 }, last_play: null },
    { ...score, total_points: null, last_play: null }, score, null,
  ]) {
    const tables = [{ ref, table_no: 4, live }];
    const reply = { core: { tables, round_schedule } };
    expect(await read(view, "tournament", {}, visible, {}, reply)).toEqual(reply);
    expect(await read(view, "games", { round: 3 }, visible + "/games", { round: "3" }, { items: tables })).toEqual({ items: tables });
  }
  const live = { ...score, tense_from: { home: { home: 14, away: 12 }, away: null }, last_play: null };
  expect(schemas[view].output.parse({ items: [{ ref, live }] })).toEqual({ items: [{ ref, live }] });
});

test("management sets, replaces, clears or omits the schedule in the existing update", async () => {
  const schema = schemas[edition];
  const input = { club_id, tournament_id, operation: "update" };
  expect(defs[edition].operations.update).toMatchObject({ risk_class: "reversible_write", required_scopes: ["event.write"] });
  const changed = { ...round_schedule[1], starts_at: "2027-07-10T12:00:00Z", status: "binding" };
  for (const changes of [{ round_schedule }, { round_schedule: [changed] }, { round_schedule: [] }, { title: "Cup" }]) {
    const sent: Data[] = [];
    const client = { request: async (req: Data) => { sent.push(req); return changes; } } as never;
    const result = await executeK9Operation(edition, "update", schema.input.parse({ ...input, changes }) as never, context, client);
    expect(sent[0]).toMatchObject({ method: "PATCH", path: base });
    expect(sent[0]!.body).toEqual(changes);
    expect(schema.output.parse(result)).toEqual(changes);
  }
  for (const bad of [null, [changed, changed], ...[{ round: 0 }, { round: 21 }, { starts_at: "2027-07-10T10:00:00" }, { status: "fixed" }, { note: "x" }].map(fields => [{ ...changed, ...fields }])])
    expect(schema.input.safeParse({ ...input, changes: { round_schedule: bad } }).success).toBe(false);
});

test("player tournament keeps prize places per edition and personal tense wins after switching sides", async () => {
  for (const [id, prize_places] of [[tournament_id, 3], [second, 0]] as const) {
    for (const [start_no, tense_turns] of [[4, 1], [11, 0], [4, null]]) {
      const reply = { id, series_id: club_id, prize_places, entries: [{ start_no, tense_turns }, { start_no: start_no === 4 ? 11 : 4, label: "Team" }] };
      expect(await read(play, "tournament", { tournament_id: id }, "/v2/tournaments/" + id, {}, reply)).toEqual(reply);
    }
  }
  for (const reply of [{ entries: [{ start_no: 4 }] }, { entries: [{ seq: 2, side: "home", kind: "game", points: 2 }] }])
    expect(schemas[play].output.parse(reply)).toEqual(reply);
  expect(schemas[view].output.parse({ prize_places: 3, core: { standings: [{ start_no: 4, tense_turns: 1 }] } })).toEqual({ core: { standings: [{ start_no: 4 }] } });
});

test("own game confirmation follows the result version through dispute, decision, replay and reopening", async () => {
  for (const [status, result_version, confirmed_by_role] of [
    ["disputed", 7, null], ["confirmed", 8, "management"], ["confirmed", 8, "management"],
    ["open", 9, null], ["confirmed", 11, "both_sides"], ["confirmed", 12, null],
  ]) {
    const reply = { games: [{ status, result_version, confirmed_by_role }] };
    expect(await read(play, "games", {}, base + "/games", {}, reply)).toEqual(reply);
  }
});

test("422 responses explain kinds and schedule errors without quoting private input", async () => {
  for (const [action, operation, fields, body, text] of [
    [view, "ticker", { kinds: "unknown" }, { detail: "kinds_invalid" }, "play_booked,play_withdrawn"],
    [view, "ticker", { kinds: "" }, { detail: "kinds_invalid" }, "play_booked,play_withdrawn"],
    [edition, "update", { changes: { round_schedule } }, { detail: "tournament_invalid", t2_reason: "round_schedule" }, "Zeitzone"],
  ] as const) {
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://example.invalid" },
      { fetch: async () => Response.json({ ...body, name: "private" }, { status: 422 }) });
    const input = schemas[action].input.parse({ club_id, operation, tournament_id, ...fields });
    try {
      await executeK9Operation(action, operation, input as never, context, client);
      throw new Error("expected 422");
    } catch (error) {
      if (!isConnectorError(error)) throw error;
      expect(error.code).toBe("VALIDATION_FAILED");
      const result = publicToolError(context, "https://example.invalid", error, action === view ? "read" : "write");
      expect(result.structuredContent?.detail).toContain(text);
      expect(result.structuredContent?.detail).not.toContain("private");
    }
  }
});
