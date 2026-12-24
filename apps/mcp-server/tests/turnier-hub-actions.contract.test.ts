import { describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";
import recorded from "./fixtures/tournament-hub.json" with { type: "json" };
import { K9_ACTION_DEFINITIONS as definitions } from "../src/tools/meeting-tournament/definitions.ts";
import { K9_ACTION_SCHEMAS as schemas } from "../src/tools/meeting-tournament/schemas.ts";
import { answering, lost, readOf, recordedConnector, type Answer, type Recordings, type Row } from "./support/recorded.ts";
import { throughRuntime } from "./support/runtime.ts";

// Lines, earlier years and playing areas of the tournament hub (contract turnier-hub-oberflaeche v2 § 3.2, § 3.5,
// § 3.14 and v6 § 4). The answers were given by the tournament-service itself; names and clubs are invented.

const answers = recorded as unknown as Recordings;
const HOST = "00000000-0000-4000-8000-00000000c001";
const UNKNOWN = "00000000-0000-4000-8000-0000000000ff";
const series = "cai.turnier.02.series", tracks = "cai.turnier.19.tracks", places = "cai.turnier.20.places";
type Action = typeof series | typeof tracks | typeof places;
const connector = (service: (string | Answer)[], permissions?: Record<string, boolean>) => recordedConnector(answers, HOST, service, permissions);
const body = (name: string) => answers[name]!.body as Row;
const SERIES = String(body("series_create").id), WINTER = String(body("track_create").id), SUMMER = String(body("track_create_summer").id);
const YEAR = String(body("history_add").id), HALL = String(body("hall").id), BALL = answers.ball_places!.path.split("/")[3]!;
const place = (name: string, from = "places") => String((body(from).places as Row[]).find((row) => row.name === name)!.id);

const SERIES_PATH = `/v2/series/${SERIES}`, HALL_PATH = `/v2/tournaments/${HALL}`;
const theSeries = readOf(answers.series_show!, SERIES_PATH);
const listOf = (path: string, key: string, rows: JsonValue[]) => readOf(answers.tracks!, path, { [key]: rows });
const tracksOf = (...names: string[]) => listOf(`${SERIES_PATH}/tracks`, "tracks", names.map((name) => body(name)));
const historyOf = (...names: string[]) => listOf(`${SERIES_PATH}/history`, "history", names.map((name) => body(name)));
const hall = (more: Row = {}) => readOf(answers.hall!, HALL_PATH, { ...body("hall"), ...more });
const hallPlaces = (name: string) => readOf(answers[name]!, `${HALL_PATH}/places`);
const running = hall({ status: "running", current_round: 1 });
const LAYOUT = String(answers.places_from_layout!.request!.layout_id);
/** The part of a hall plan the preview reads (object-service, GET /object-layouts/{id}); written by hand after its schema. */
const layout = (version = 4): Answer => ({ service: "object", method: "GET", path: `/object-layouts/${LAYOUT}`, query: {}, request: null, status: 200, body: {
  id: LAYOUT, club_id: HOST, name: "Vereinsheim", version, sport: "watten", items: [
    { id: "a", kind: "place", name: "Stammtisch" }, { id: "b", kind: "place", name: "Fenstertisch" }, { id: "c", kind: "place", name: "Nebenzimmer" },
    { id: "t", kind: "landmark", name: "Theke", mark: "bar" },
  ] } });

/** The input of a recorded write: its body, and for a change the version beside `changes`. */
const input = (name: string, operation: string, more: Row = {}) => ({ operation, ...answers[name]!.request, ...more }) as Row;
const change = (name: string, more: Row = {}) => {
  const { version, ...changes } = answers[name]!.request!;
  return { operation: "update", version, changes, ...more } as Row;
};

/** "Start 3 gegen Start 4" of the game a recorded move names: who sits where is drawn anew with every recording. */
const pairing = (move: string, from: string, list: string) => {
  const wanted = answers[move]!.request!, game = (body(from)[list] as Row[]).find((item) => item.id === (wanted.game_id ?? wanted.match_id))!;
  return `Spiel ${["home", "away"].map((side) => `Start ${(game[side] as Row).start_no}`).join(" gegen ")}`;
};

/** recording of the accepted write, action, input, what the preview reads, what the person must see, what may not stand there. */
const WRITES: [string, Action, Row, (string | Answer)[], string[], string[]?][] = [
  ["track_create", tracks, input("track_create", "create", { series_id: SERIES }), [theSeries],
    ["Serie „Wattnacht Wiesenegg“", "Linie „Winterwatten“ anlegen", "jedes Jahr im Januar"]],
  ["track_create_summer", tracks, input("track_create_summer", "create", { series_id: SERIES }), [theSeries], ["Linie „Sommerwatten“ anlegen", "ohne festen Rhythmus"]],
  ["track_update", tracks, change("track_update", { series_id: SERIES, track_id: WINTER }), [theSeries, tracksOf("track_create", "track_create_summer")],
    ["Linie „Winterwatten“ ändern", "Sortierung 1 statt 0"], ["umbenennen"]],
  ["track_delete", tracks, { operation: "delete", series_id: SERIES, track_id: SUMMER }, [theSeries, tracksOf("track_create_summer")],
    ["Linie „Sommerwatten“ endgültig löschen", "nicht rückgängig"]],
  ["history_add", series, input("history_add", "history_add", { series_id: SERIES }), [theSeries, tracksOf("track_create")],
    ["Nachtrag „Winterwatten 2019“ für 2019 anlegen", "Linie „Winterwatten“", "Siegerangabe (15 Zeichen)", "Erinnerung (27 Zeichen)", "Nur die Turnierleitung sieht", "bis Ende 2029"],
    ["Zenta", "Korbi", "Dach"]],
  ["history_update", series, change("history_update", { operation: "history_update", series_id: SERIES, history_id: YEAR }), [theSeries, historyOf("history_add")],
    ["Nachtrag „Winterwatten 2019“ (2019) ändern", "Titel „Erstes Winterwatten“"], ["Zenta"]],
  ["history_delete", series, { operation: "history_delete", series_id: SERIES, history_id: YEAR }, [theSeries, historyOf("history_update")],
    ["Nachtrag „Erstes Winterwatten“ (2019) endgültig löschen", "Siegerangabe und Erinnerung", "nicht rückgängig"], ["Zenta"]],
  ["places_create", places, input("places_create", "create", { tournament_id: HALL }), [hall(), hallPlaces("places_empty")],
    ["Turnier „Hallenwatten“", "3 Spielflächen anlegen: Tisch 1, Tisch 2, Tisch 3"]],
  ["places_from_layout", places, input("places_from_layout", "from_layout", { tournament_id: HALL }), [hall(), hallPlaces("places_empty"), layout()],
    ["Anlagenplan „Vereinsheim“ (Fassung 4)", "2 Spielflächen übernehmen: Stammtisch, Fenstertisch."], ["Nebenzimmer", "Theke"]],
  ["place_update", places, change("place_update", { tournament_id: HALL, place_id: place("Tisch 3") }), [hall(), hallPlaces("places")],
    ["Spielfläche „Tisch 3“", "umbenennen in „Tisch an der Tür“"]],
  ["places_reorder", places, input("places_reorder", "reorder", { tournament_id: HALL }), [hall(), hallPlaces("places")],
    ["neue Reihenfolge: Tisch 2, Tisch 1, Tisch 3, Stammtisch, Fenstertisch"]],
  ["place_block", places, input("place_block", "block", { tournament_id: HALL, place_id: place("Tisch 3") }), [hall(), hallPlaces("places")],
    ["Spielfläche „Tisch 3“ sperren", "Grund: „Tischbein gebrochen“", "Spiele dort bleiben liegen"]],
  ["place_unblock", places, { operation: "unblock", tournament_id: HALL, place_id: place("Tisch 3") }, [hall(), hallPlaces("places_blocked")],
    ["Spielfläche „Tisch an der Tür“ wieder freigeben"]],
  ["place_delete", places, { operation: "delete", tournament_id: HALL, place_id: place("Fenstertisch") }, [hall(), hallPlaces("places_blocked")],
    ["Spielfläche „Fenstertisch“ endgültig löschen", "nicht rückgängig"]],
  ["layout_unlink", places, { operation: "unlink_layout", tournament_id: HALL }, [hall({ venue_mode: "layout" }), hallPlaces("places")],
    ["Verbindung zum Anlagenplan lösen", "Alle 5 Spielflächen bleiben"]],
  ["move_game", places, input("move_game", "move", { tournament_id: HALL }), [running, hallPlaces("places_running"), "hall_games"],
    [pairing("move_game", "hall_games", "games"), "von „Tisch 2“ nach „Tisch an der Tür“"], ["Huber", "Maier"]],
  ["move_place", places, input("move_place", "move", { tournament_id: HALL }), [running, hallPlaces("places_running"),
    readOf(answers.hall_games!, `${HALL_PATH}/games`, { ...body("hall_games"), games: (body("hall_games").games as Row[]).map((game, at) => at ? game : { ...game, place_id: place("Tisch 3") }) })],
    ["1 offenes Spiel von „Tisch an der Tür“ nach „Tisch 2“"]],
  ["ball_places_create", places, input("ball_places_create", "create", { tournament_id: BALL }),
    [readOf(answers.hall!, `/v2/tournaments/${BALL}`, { ...body("hall"), id: BALL, title: "Kleinfeldcup", sport: "football", status: "running", auto_assign_places: true }),
      readOf(answers.ball_places!, `/v2/tournaments/${BALL}/places`, { places: [] })],
    ["1 Spielfläche anlegen: Hauptplatz", "Spiele ohne Platz werden sofort verteilt"]],
  ["ball_move_match", places, input("ball_move_match", "move", { tournament_id: BALL }),
    [readOf(answers.hall!, `/v2/tournaments/${BALL}`, { ...body("hall"), id: BALL, title: "Kleinfeldcup", sport: "football", status: "running", auto_assign_places: true }),
      "ball_places", "ball_matches"],
    [pairing("ball_move_match", "ball_matches", "matches"), "von „Hauptplatz“ nach „Kleinfeld A“"], ["Side"]],
];

const READS: [string, Action, Row][] = [
  ["tracks_empty", tracks, { operation: "list", series_id: SERIES }],
  ["tracks", tracks, { operation: "list", series_id: SERIES }],
  ["tracks_club", tracks, { operation: "list_club", suggest_until: "2100-12-31" }],
  ["history_empty", series, { operation: "history_list", series_id: SERIES }],
  ["history_list", series, { operation: "history_list", series_id: SERIES }],
  ["places_empty", places, { operation: "list", tournament_id: HALL }],
  ["places", places, { operation: "list", tournament_id: HALL }],
  ["places_blocked", places, { operation: "list", tournament_id: HALL }],
  ["places_running", places, { operation: "list", tournament_id: HALL }],
];

describe("tournament hub: lines, earlier years, playing areas", () => {
  test("rights, scope, risk and effect of every operation", () => {
    const hub = (action: Action) => Object.values(definitions[action].operations);
    const names = (action: Action) => hub(action).map((operation) => operation.operation);
    expect(names(tracks)).toEqual(["list", "list_club", "create", "update", "delete"]);
    expect(names(places)).toEqual(["list", "create", "from_layout", "unlink_layout", "update", "reorder", "block", "unblock", "delete", "move"]);
    expect(names(series)).toEqual(expect.arrayContaining(["history_list", "history_add", "history_update", "history_delete"]));
    for (const operation of [...hub(tracks), ...hub(places), ...hub(series).filter(({ operation }) => operation.startsWith("history_"))]) {
      const read = operation.operation.startsWith("list") || operation.operation === "history_list";
      expect(operation.risk_class).toBe(read ? "read" : "critical_write");
      expect(operation.execution_gate).toBe(read ? "inline" : "agenda_confirmation");
      expect(operation.required_scopes).toEqual(operation.operation === "from_layout" ? ["event.write", "object.read"] : [read ? "event.read" : "event.write"]);
      expect(operation.backend_routes.filter((route) => route.purpose === "mutation")).toHaveLength(read ? 0 : 1);
      const results = ["block", "unblock", "move"].includes(operation.operation);
      const rights = operation.permission_policy.any_of;
      if (!read || operation.operation === "history_list") {
        expect(rights).toEqual(results ? ["tournament_manage", "manage_tournament_results", "manage_tournaments"] : ["tournament_manage", "manage_tournaments"]);
      }
    }
  });

  test("the bodies of the contract pass, everything beside them is refused before the network", () => {
    const parses = (action: Action, value: Row) => schemas[action].input.safeParse({ club_id: HOST, ...value }).success;
    for (const [, action, order] of [...WRITES, ...READS]) expect(parses(action, order)).toBe(true);
    const track = { operation: "create", series_id: SERIES, title: "Winterwatten" };
    expect(parses(tracks, { ...track, every_years: 4 })).toBe(false); // a rhythm has a month
    expect(parses(tracks, { ...track, every_years: 11, month: 1 })).toBe(false);
    expect(parses(tracks, { ...track, title: "" })).toBe(false);
    expect(parses(tracks, { operation: "update", series_id: SERIES, track_id: WINTER, version: 1, changes: {} })).toBe(false);
    expect(parses(tracks, { operation: "update", series_id: SERIES, track_id: WINTER, version: 1, changes: { every_years: null } })).toBe(true); // ends the rhythm
    expect(parses(tracks, { operation: "delete", track_id: WINTER })).toBe(false); // the preview names the line of its series
    expect(parses(tracks, { operation: "list_club", suggest_until: "2100" })).toBe(false);
    const year = { operation: "history_add", series_id: SERIES, title: "Winterwatten", year: 2019 };
    expect(parses(series, year)).toBe(true);
    expect(parses(series, { ...year, champion_label: "Zenta und Korbi" })).toBe(false); // the people know of it
    expect(parses(series, { ...year, year: 1650 })).toBe(false);
    expect(parses(series, { ...year, user_id: UNKNOWN })).toBe(false); // never a person's account
    const hallOf = { tournament_id: HALL };
    expect(parses(places, { operation: "create", ...hallOf, places: [] })).toBe(false);
    expect(parses(places, { operation: "create", ...hallOf, places: [{ name: "Tisch 1" }, { name: "TISCH 1" }] })).toBe(false);
    expect(parses(places, { operation: "reorder", ...hallOf, place_ids: [UNKNOWN, UNKNOWN] })).toBe(false);
    expect(parses(places, { operation: "move", ...hallOf, to_place_id: UNKNOWN })).toBe(false);
    expect(parses(places, { operation: "move", ...hallOf, to_place_id: UNKNOWN, game_id: UNKNOWN, match_id: UNKNOWN })).toBe(false);
    expect(parses(places, { operation: "block", ...hallOf, place_id: UNKNOWN, reason: "x".repeat(201) })).toBe(false);
  });

  test.each(READS)("%s reaches its route and keeps every field", async (name, action, order) => {
    const { call, sent } = connector([name], { view_tournaments: true, manage_tournaments: true });
    const { result, status } = await call(action, order);
    expect(status).toBe("completed");
    expect(sent).toHaveLength(1);
    expect(lost(answers[name]!.body, result as JsonValue)).toEqual([]);
  });

  test.each(WRITES)("%s is written as recorded, only after its preview", async (name, action, order, reads, seen, hidden = []) => {
    const { confirmed } = connector([name, ...reads]);
    const { summary, effects, write, result } = await confirmed(action, order);
    for (const part of seen) expect(summary).toContain(part);
    for (const part of hidden) expect(summary).not.toContain(part);
    const { method, path, request, query } = answers[name]!;
    expect(write).toEqual({ service: "tournament", method, path, query: query as Record<string, string>, body: request });
    expect(lost(answers[name]!.body, result)).toEqual([]);
    const final = /delete/u.test(String(order.operation));
    expect(effects.find((effect) => effect.type === "domain_effect")).toMatchObject({ operation: order.operation!, recoverable: !final });
  });

  test.each(WRITES)("%s: through the whole runtime the person reads that sentence, not a general one", async (_name, action, order, reads, seen) => {
    const first = await throughRuntime(HOST, action, order, answering(answers, reads));
    expect(first.isError ? first : null).toBe(null);
    for (const part of seen) expect(first.structuredContent.data.preview.safe_summary).toContain(part);
  });

  test("a preview that no longer holds is refused before the write", async () => {
    const stale = change("track_version_conflict", { series_id: SERIES, track_id: WINTER });
    const { refusal, writes } = connector([theSeries, tracksOf("track_update"), historyOf("history_add"), hall(), hallPlaces("places_blocked"), layout(5)]);
    expect((await refusal(tracks, stale)).detail).toContain("aktuelle Fassung 2");
    expect((await refusal(places, change("place_version_conflict", { tournament_id: HALL, place_id: place("Tisch 3") }))).detail).toContain("aktuelle Fassung 3");
    expect((await refusal(places, input("places_from_layout", "from_layout", { tournament_id: HALL }))).detail).toContain("Fassung 5");
    expect((await refusal(series, change("history_update", { operation: "history_update", series_id: SERIES, history_id: YEAR, version: 7 }))).detail).toContain("aktuelle Fassung 1");
    expect(writes()).toHaveLength(0);
  });

  test("a line in use, an area with games and a missing name never reach the write", async () => {
    const { refusal, writes } = connector([theSeries, "tracks", running, hallPlaces("places_running"), "hall_games"]);
    expect(await refusal(tracks, { operation: "delete", series_id: SERIES, track_id: WINTER })).toMatchObject({
      code: "CONFLICT", detail: "Zu dieser Linie gehören noch 1 Ausgabe und 1 Nachtrag. Löschen lässt sich nur eine Linie ohne beides." });
    expect((await refusal(places, { operation: "reorder", tournament_id: HALL, place_ids: [place("Tisch 1")] })).detail).toContain("alle Spielflächen");
    expect(writes()).toHaveLength(0);
  });

  const REFUSED: [string, Action, Row, (string | Answer)[], string, string][] = [
    ["track_title_taken", tracks, input("track_title_taken", "create", { series_id: SERIES }), [theSeries], "CONFLICT", "Eine Linie mit diesem Titel gibt es in der Serie schon."],
    ["track_in_use", tracks, { operation: "delete", series_id: SERIES, track_id: WINTER }, [theSeries, tracksOf("track_update")], "CONFLICT", "1 Ausgabe und 1 Nachtrag"],
    ["history_year_taken", series, input("history_year_taken", "history_add", { series_id: SERIES }), [theSeries, tracksOf("track_update")], "CONFLICT", "2019"],
    ["place_name_taken", places, input("place_name_taken", "create", { tournament_id: HALL }), [hall(), hallPlaces("places_empty")], "CONFLICT", "Eine Spielfläche mit diesem Namen"],
    ["layout_version_conflict", places, input("layout_version_conflict", "from_layout", { tournament_id: HALL }), [hall(), hallPlaces("places_empty"), layout(3)], "CONFLICT", "Fassung 4"],
    ["place_in_use", places, { operation: "delete", tournament_id: HALL, place_id: place("Tisch 2") }, [hall(), hallPlaces("places")], "CONFLICT", "1 Spiel"],
    ["move_busy", places, input("move_busy", "move", { tournament_id: HALL }), [running, hallPlaces("places_blocked"), "hall_games"], "CONFLICT", "in diesem Durchgang"],
    ["move_blocked", places, input("move_blocked", "move", { tournament_id: HALL }), [running, hallPlaces("places_running"), "hall_games"], "CONFLICT", "gesperrt"],
    ["order_running", places, input("order_running", "reorder", { tournament_id: HALL }), [hall(), hallPlaces("places_running")], "CONFLICT", "läuft"],
  ];
  test.each(REFUSED)("%s names the reason in a German sentence", async (name, action, order, reads, code, sentence) => {
    const { preview, refusal } = connector([name, ...reads]);
    const { confirmation } = await preview(action, order);
    const shown = await refusal(action, { ...order, confirmation });
    expect(shown.code).toBe(code);
    expect(shown.detail).toContain(sentence);
    expect(shown.detail).not.toContain("_");
  });

  test("an unknown thing and one of another club read the same", async () => {
    const { refusal } = connector([theSeries, tracksOf("track_update"), historyOf("history_add"), hall(), hallPlaces("places"),
      { ...answers.track_not_found!, method: "GET", path: `/v2/series/${UNKNOWN}` }, { ...answers.track_not_found!, method: "GET", path: `/v2/tournaments/${UNKNOWN}` }]);
    const seen = async (action: Action, order: Row) => {
      const { code, detail } = await refusal(action, order);
      expect(code).toBe("NOT_FOUND");
      return detail;
    };
    expect(await seen(tracks, { operation: "delete", series_id: SERIES, track_id: UNKNOWN })).toBe("Diese Linie gibt es in der Serie nicht. Die Linien zeigt list.");
    expect(await seen(tracks, { operation: "create", series_id: UNKNOWN, title: "Neu" })).toBe("Diese Serie gibt es beim eigenen Verein nicht. Die Serien zeigt cai.turnier.02.series (list).");
    expect(await seen(series, { operation: "history_delete", series_id: SERIES, history_id: UNKNOWN })).toBe("Diesen Nachtrag gibt es in der Serie nicht. Die Nachträge zeigt history_list.");
    expect(await seen(places, { operation: "delete", tournament_id: HALL, place_id: UNKNOWN })).toBe("Diese Spielfläche gibt es im Turnier nicht. Die Spielflächen zeigt list.");
    expect(await seen(places, { operation: "unlink_layout", tournament_id: UNKNOWN })).toBe("Dieses Turnier gibt es beim eigenen Verein nicht. Die Turniere zeigt cai.turnier.03.tournament (list).");
  });

  test("a year past the name period says that its names are not kept", async () => {
    const { preview } = connector([theSeries]);
    const { summary } = await preview(series, { operation: "history_add", series_id: SERIES, title: "Gründungswatten", year: 1993, champion_label: "Zenta und Korbi", informed: true });
    expect(summary).toContain("Die Siegerangabe wird für 1993 nicht mehr aufbewahrt");
  });

  test("without the right nothing is read or written", async () => {
    const { refusal, sent } = connector([theSeries], { view_tournaments: true });
    for (const [action, order] of [[tracks, WRITES[0]![2]], [series, { operation: "history_list", series_id: SERIES }], [places, WRITES[7]![2]]] as [Action, Row][]) {
      expect((await refusal(action, order)).code).toBe("PERMISSION_DENIED");
    }
    expect(sent).toHaveLength(0);
  });
});
