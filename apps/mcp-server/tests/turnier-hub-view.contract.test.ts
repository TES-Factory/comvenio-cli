import { describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";
import recorded from "./fixtures/tournament-hub.json" with { type: "json" };
import { K9_ACTION_DEFINITIONS as definitions } from "../src/tools/meeting-tournament/definitions.ts";
import { K9_ACTION_SCHEMAS as schemas } from "../src/tools/meeting-tournament/schemas.ts";
import type { K9ActionId } from "../src/tools/meeting-tournament/types.ts";
import { answering, lost, readOf, recordedConnector, type Answer, type Recordings, type Row } from "./support/recorded.ts";
import { throughRuntime } from "./support/runtime.ts";

// What everybody, a player and the management read of a tournament beyond the first view (contract turnier-ansicht
// v2 § 3 to § 8, v3 § 1 to § 3; turnier-vereine v1 § 8). The answers were given by the tournament-service itself;
// names are invented.

const answers = recorded as unknown as Recordings;
const HOST = "00000000-0000-4000-8000-00000000c001";
const view = "cai.turnier.16.view", play = "cai.turnier.12.play", matches = "cai.turnier.15.matches", clubs = "cai.turnier.17.clubs", guest = "cai.turnier.18.guest";
const body = (name: string) => answers[name]!.body as Row;
/** The id in the path of a recording, `at` counted after /v2. */
const id = (name: string, at: number) => answers[name]!.path.split("/")[at + 1]!;
const query = (name: string) => answers[name]!.query as Row;

/** recording, action, input, the key of the answer (null: as it is), the right it needs (null: any signed-in person). */
const READS: [string, K9ActionId, Row, string | null, string | null][] = [
  ["view_rankings", view, { operation: "rankings", scope: "series", series_id: query("view_rankings").series_id!, limit: 1 }, "rankings", null],
  ["view_chronicle", view, { operation: "chronicle", series_id: id("view_chronicle", 3) }, "chronicle", null],
  ["view_head_to_head", view, { operation: "head_to_head", series_id: id("view_head_to_head", 3), a: query("view_head_to_head").a!, b: query("view_head_to_head").b! }, "head_to_head", null],
  ["view_club_tournaments", view, { operation: "club_tournaments", status: "finished" }, "club_tournaments", null],
  ["view_games", view, { operation: "games", tournament_id: id("view_games", 3), round: 1 }, "games", null],
  ["football_games", view, { operation: "games", tournament_id: id("football_games", 3), round: 1, competition: "main" }, "games", null],
  ["view_match", view, { operation: "match", tournament_id: id("view_match", 3), ref: "w-1-1" }, "match", null],
  ["view_match_running", view, { operation: "match", tournament_id: id("view_match_running", 3), ref: "w-1-1" }, "match", null],
  ["football_match", view, { operation: "match", tournament_id: id("football_match", 3), ref: "b-main-1" }, "match", null],
  ["football_match_played", view, { operation: "match", tournament_id: id("football_match_played", 3), ref: "b-main-1" }, "match", null],
  ["tennis_match", view, { operation: "match", tournament_id: id("tennis_match", 3), ref: "b-main-1" }, "match", null],
  ["tennis_match_played", view, { operation: "match", tournament_id: id("tennis_match_played", 3), ref: "b-main-1" }, "match", null],
  ["view_ticker", view, { operation: "ticker", tournament_id: id("view_ticker", 3), kinds: ["game_confirmed", "round_drawn"] }, null, null],
  ["view_ticker_steps", view, { operation: "ticker", tournament_id: id("view_ticker_steps", 3), kinds: ["play_booked", "play_withdrawn"], round: 1 }, null, null],
  ["football_ticker", view, { operation: "ticker", tournament_id: id("football_ticker", 3) }, null, null],
  ["tennis_ticker", view, { operation: "ticker", tournament_id: id("tennis_ticker", 3) }, null, null],
  ["football_live_read", matches, { operation: "live_read", match_id: id("football_live_read", 2) }, null, "manage_tournaments"],
  ["tennis_live_read", matches, { operation: "live_read", match_id: id("tennis_live_read", 2) }, null, "manage_tournaments"],
  ["football_live_before", matches, { operation: "live_read", match_id: id("football_live_before", 2) }, null, "manage_tournaments"],
  ["club_previous", clubs, { operation: "previous", tournament_id: id("club_previous", 2) }, null, "manage_tournament_participants"],
  ["club_previous_none", clubs, { operation: "previous", tournament_id: id("club_previous_none", 2) }, null, "manage_tournament_participants"],
  ["club_roster", guest, { operation: "public_roster", tournament_id: id("club_roster", 3), team_id: id("club_roster", 5) }, null, null],
];
/** Counters of the service for its own caches; nobody can do anything with them. */
const INTERNAL = [".cache_generation", ".cheers_version"];

describe("tournament hub: rankings, chronicle, games, live and the clubs of last time", () => {
  test.each(READS)("%s: one read, nothing of the answer lost", async (name, action, input, key, right) => {
    const { call, sent } = recordedConnector(answers, HOST, [name], right ? { [right]: true } : {});
    const result = await call(action, input);
    expect(result.status).toBe("completed");
    expect(sent).toHaveLength(1);
    const operation = Object.values(definitions[action].operations).find((entry) => entry.operation === input.operation)!;
    expect(operation).toMatchObject({ risk_class: "read", execution_gate: "inline", required_scopes: ["event.read"] });
    const shown = schemas[action].output.parse(result.result) as Row;
    expect(lost(body(name), key ? shown[key] : shown).filter((path) => !INTERNAL.includes(path))).toEqual([]);
    if (!right) return;
    expect(await recordedConnector(answers, HOST, [name], {}).refusal(action, input)).toMatchObject({ code: "PERMISSION_DENIED" });
  });

  test("a side carries the club of its team, and where its roster may be read", () => {
    const side = { start_no: 1, label: "TSV Wiesenegg U11", club: { name: "TSV Wiesenegg", logo_url: "https://x/1.png", roster: true, club_team_id: HOST } };
    const shown = schemas[view].output.parse({ match: { ref: "b-main-1", home: side, away: null } }) as Row;
    expect(lost({ ref: "b-main-1", home: side, away: null }, shown.match)).toEqual([]);
  });

  test("a ticker line of a Schleiferl match names both people of a side", () => {
    const line = { seq: 1, kind: "match_confirmed", data: { competition: "main", home: [{ start_no: 1 }, { start_no: 2 }], away: [{ start_no: 3 }], result: { outcome: "awarded", winner: "home" } } };
    expect(lost(line, (schemas[view].output.parse({ items: [line] }) as { items: JsonValue[] }).items[0])).toEqual([]);
  });

  test("filters the service would refuse are refused before the call", () => {
    const refused: [K9ActionId, Row][] = [
      [view, { operation: "rankings", scope: "track", series_id: HOST }], [view, { operation: "rankings", scope: "series", series_id: HOST, track_id: HOST }],
      [view, { operation: "rankings", scope: "series", series_id: HOST, order: "luck" }], [view, { operation: "head_to_head", series_id: HOST, a: "1", b: `${HOST}:2` }],
      [view, { operation: "games", tournament_id: HOST }], [view, { operation: "match", tournament_id: HOST, ref: "../1" }],
      [view, { operation: "ticker", tournament_id: HOST, kinds: [] }], [view, { operation: "ticker", tournament_id: HOST, kinds: ["goal,evil"] }],
      [view, { operation: "cheer", tournament_id: HOST, ref: "w-1-1" }], [view, { operation: "rankings_objection" }],
      // The person comes from the sign-in, never from the input.
      [view, { operation: "rankings_objection", object: true, user_id: HOST }], [view, { operation: "cheer", tournament_id: HOST, ref: "w-1-1", side: "home", user_id: HOST }],
      [play, { operation: "table_dispute", tournament_id: HOST, table_no: 1, home: { wins: 1, points: 15 } }],
    ];
    for (const [action, input] of refused) expect([input, schemas[action].input.safeParse({ club_id: HOST, ...input }).success]).toEqual([input, false]);
  });

  test.each([
    ["view_rankings_invalid", view, { operation: "rankings", scope: "track", series_id: query("view_rankings_invalid").series_id! }, "", ""],
    ["view_round_invalid", view, { operation: "games", tournament_id: id("view_round_invalid", 3), round: 7 }, "VALIDATION_FAILED", "Diesen Durchgang gibt es im Turnier nicht."],
    ["view_kinds_invalid", view, { operation: "ticker", tournament_id: id("view_kinds_invalid", 3), kinds: ["bad"] }, "VALIDATION_FAILED", "Mindestens eine Art (kinds) kennt der Ticker nicht."],
    ["football_live_off", matches, { operation: "live_read", match_id: id("football_live_off", 2) }, "CONFLICT", "Live-Stände sind für dieses Turnier ausgeschaltet."],
    ["club_roster_unknown", guest, { operation: "public_roster", tournament_id: id("club_roster_unknown", 3), team_id: id("club_roster_unknown", 5) }, "NOT_FOUND", "Dieser Kader ist nicht öffentlich."],
  ] as [string, K9ActionId, Row, string, string][])("%s: refused with a sentence", async (name, action, input, code, sentence) => {
    const { refusal } = recordedConnector(answers, HOST, [name]);
    if (!code) return expect(schemas[action].input.safeParse({ club_id: HOST, ...input }).success).toBe(false);
    const refused = await refusal(action, input);
    expect(refused.code).toBe(code);
    expect(refused.detail).toContain(sentence);
  });
});

const TID = id("view_match_running", 3);
const matchRead = (cheers: JsonValue) => readOf(answers.view_match_running!, answers.view_match_running!.path, { ...body("view_match_running"), cheers });
/** The games a player reads, in the round the tournament is in. */
const reported = readOf(answers.player_games!, answers.player_games!.path, { ...body("player_games"), games: [{ ...(body("player_games").games as Row[])[0]!, status: "entered", reported_side: "home",
  result: (body("table_reported") as Row).result! }] });
// Who sits where is drawn anew with every recording.
const seat = (side: string) => { const at = (body("player_games").games as Row[])[0]![side] as Row; return String(at.name ?? at.label); };
const viewed = (side: string) => String((body("view_match_running")[side] as Row).label);
/** recording of the write, action, input, reads of the preview, what the person must see, what may not stand there. */
const WRITES: [string, K9ActionId, Row, (string | Answer)[], string[], string[]?][] = [
  ["view_cheer", view, { operation: "cheer", tournament_id: TID, ref: "w-1-1", side: "home" }, [matchRead({ home: 0, away: 0, open: true, mine: null })],
    [`Spiel ${viewed("home")} gegen ${viewed("away")}`, `Daumen für ${viewed("home")} drücken`, "Zu sehen ist nur die Anzahl"]],
  ["view_rankings_objection", view, { operation: "rankings_objection", object: true }, [],
    ["Eigene Teilnahmen", "Widerspruch einlegen", "Ranglisten", "auch frühere", "In den Turnieren selbst ändert sich nichts"]],
  ["table_dispute", play, { operation: "table_dispute", tournament_id: id("table_dispute", 2), table_no: 1 }, [reported],
    ["Tisch 1", `${seat("home")} gegen ${seat("away")}`, "Ergebnis 1:0 (15:9) bestreiten", "Die Turnierleitung entscheidet"]],
];
describe("tournament hub: what a person changes for themselves", () => {
  test.each(WRITES)("%s: previewed in words, confirmed, sent once", async (name, action, input, reads, seen, unseen = []) => {
    const { summary, result, write } = await recordedConnector(answers, HOST, [...reads, name], {}).confirmed(action, input);
    for (const part of seen) expect(summary).toContain(part);
    for (const part of unseen) expect(summary).not.toContain(part);
    const { path, method, request } = answers[name]!;
    expect({ path: write.path, method: write.method, body: write.body ?? {} }).toEqual({ path, method, body: request ?? {} });
    const key = action === view ? String(input.operation) : null, shown = schemas[action].output.parse(result) as Row;
    expect(lost(body(name), key ? shown[key] : shown).filter((entry) => !INTERNAL.includes(entry))).toEqual([]);
    const operation = Object.values(definitions[action].operations).find((entry) => entry.operation === input.operation)!;
    expect(operation).toMatchObject({ risk_class: "critical_write", execution_gate: "agenda_confirmation", required_scopes: ["event.write"] });
  });

  test.each(WRITES)("%s: through the whole runtime the person reads that sentence", async (_name, action, input, reads, seen) => {
    const first = await throughRuntime(HOST, action, input, answering(answers, reads), { permissions: {} });
    expect(first.isError ? first : null).toBe(null);
    for (const part of seen) expect(first.structuredContent.data.preview.safe_summary).toContain(part);
  });

  test("a vote that cannot count any more is refused before the write", async () => {
    const vote = (cheers: JsonValue, side: JsonValue) => recordedConnector(answers, HOST, [matchRead(cheers)], {}).refusal(view, { operation: "cheer", tournament_id: TID, ref: "w-1-1", side });
    expect((await vote({ home: 1, away: 0, open: false, mine: null }, "home")).detail).toBe("Für dieses Spiel lässt sich kein Daumen mehr drücken.");
    expect((await vote(null, "home")).detail).toBe("Diese Mitmachfunktion ist für das Turnier ausgeschaltet.");
    expect((await recordedConnector(answers, HOST, [matchRead({ home: 0, away: 0, open: true, mine: null }), "view_engagement_off"], {})
      .refusal(view, { operation: "cheer", tournament_id: TID, ref: "w-1-1", side: "home", confirmation: undefined as never })).detail).toBe("");
  });

  test("taking back: the vote, the objection", async () => {
    const back = await recordedConnector(answers, HOST, [matchRead({ home: 1, away: 0, open: true, mine: "home" })], {}).preview(view, { operation: "cheer", tournament_id: TID, ref: "w-1-1", side: null });
    expect(back.summary).toContain(`Daumen für ${viewed("home")} zurücknehmen`);
    const again = await recordedConnector(answers, HOST, [], {}).preview(view, { operation: "rankings_objection", object: false });
    expect(again.summary).toContain("Widerspruch zurücknehmen");
  });
});
