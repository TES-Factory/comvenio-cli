import { describe, expect, test } from "bun:test";
import { toJSONSchema } from "zod";

import { OWN_ID_ACTIONS, type JsonValue } from "@comvenio/connector-contracts";
import recorded from "./fixtures/tournament-hub.json" with { type: "json" };
import { K9_ACTION_DEFINITIONS as definitions } from "../src/tools/meeting-tournament/definitions.ts";
import { HUB_REFUSAL_CODES, hubRefusal } from "../src/tools/meeting-tournament/hub-refusals.ts";
import { K9_ACTION_SCHEMAS as schemas } from "../src/tools/meeting-tournament/schemas.ts";
import { idempotencyKeyText } from "../src/domain-runtime.ts";
import { createK9ToolSets } from "../src/tools/meeting-tournament/tool-sets.ts";
import type { K9ActionId } from "../src/tools/meeting-tournament/types.ts";
import { answering, lost, readOf, recordedConnector, type Answer, type Recordings, type Row } from "./support/recorded.ts";
import { samePerson, throughRuntime } from "./support/runtime.ts";

// What the tournament hub adds to the actions that were there before it (contract turnier-hub-oberflaeche v2 § 3.3 to
// § 3.12 and v6 § 4): a tournament from its line or an earlier one, round times, guarded results, the undone booking.
// The answers were given by the tournament-service itself; names and clubs are invented.

const answers = recorded as unknown as Recordings;
const HOST = "00000000-0000-4000-8000-00000000c001";
const OTHER = "00000000-0000-4000-8000-0000000000ff", UNUSED = "00000000-0000-4000-8000-0000000000fe";
const presets = "cai.turnier.01.presets", series = "cai.turnier.02.series", edition = "cai.turnier.03.tournament", result = "cai.turnier.08.result";
const sheet = "cai.turnier.10.scoresheet", registration = "cai.turnier.11.registration", control = "cai.turnier.05.control", play = "cai.turnier.12.play", matches = "cai.turnier.15.matches";
const MANAGED = { club_id: HOST, view: "management" }, PLAYER = { view: "player" };
const connector = (service: (string | Answer)[], permissions?: Record<string, boolean>) => recordedConnector(answers, HOST, service, permissions);
const body = (name: string) => answers[name]!.body as Row;
const request = (name: string) => answers[name]!.request as Row;
const at = (name: string, part: number) => answers[name]!.path.split("/")[part]!;
const parses = (action: K9ActionId, value: Row) => schemas[action].input.safeParse({ club_id: HOST, ...value }).success;

const EDITION = String(body("edition").id), HALL = String(body("hall").id), SERIES = String(body("series_create").id), LINE = String(body("track_create").id);
const GAME = at("result_guarded", 3), SHEET = at("sheet_entry", 3), MATCH = at("ball_match_guarded", 3);
const without = (value: Row, ...keys: string[]) => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key))) as Row;
const theEdition = (more: Row = {}) => readOf(answers.edition!, `/v2/tournaments/${EDITION}`, { ...body("edition"), ...more });
const theLines = readOf(answers.tracks!, `/v2/series/${SERIES}/tracks`, { tracks: [body("track_create"), body("track_create_summer")] });
const catalog = { ...answers.presets!, body: { ...body("presets"), capabilities: { tournament_management: { supported: true, enabled: false } } } } as Answer;
const change = (changes: Row) => ({ operation: "update", tournament_id: EDITION, changes });
const update = (name: string) => change(request(name));

describe("a tournament and its series", () => {
  test("a preset says which sport it is for and which settings it knows", async () => {
    const { call } = connector(["presets"], { view_tournaments: true });
    const shown = (await call(presets, {})).result as Row;
    expect(lost(body("presets"), shown)).toEqual([]);
  });

  test("a new series takes its sport, look, visibility and short name", async () => {
    const { call, sent } = connector(["series_create"]);
    const shown = (await call(series, { operation: "create", ...without(request("series_create"), "club_id") })).result as Row;
    expect(sent.at(-1)!.body).toEqual(request("series_create"));
    expect(lost(body("series_create"), shown)).toEqual([]);
    expect(parses(series, { operation: "create", title: "Sommercup", sport: "football" })).toBe(true);
    expect(parses(series, { operation: "create", title: "Sommercup", sport: "chess" })).toBe(false);
  });

  test("a series ranks by titles, wins or points", async () => {
    const { version, ...changes } = request("series_ranking_order");
    const order = { operation: "update", series_id: SERIES, version: version!, changes };
    const { call, sent } = connector(["series_ranking_order"]);
    const shown = (await call(series, order)).result as Row;
    expect(sent.at(-1)!.body).toEqual(request("series_ranking_order"));
    expect(shown.ranking_order).toBe("wins");
    expect(parses(series, { ...order, changes: { ranking_order: "goals" } })).toBe(false);
  });

  // Tournament from a preset with line, areas and registration; and from an earlier one with a line of its own.
  test.each(["edition_create", "edition_copy"])("%s sends what was asked and keeps the answer", async (name) => {
    const { call, sent } = connector([{ ...answers.presets!, query: MANAGED }, name]);
    const shown = (await call(edition, { operation: "create", ...without(request(name), "club_id") })).result as Row;
    expect(sent.at(-1)!.body).toEqual({ settings: {}, is_public: false, ...request(name) });
    expect(lost(body(name), shown)).toEqual([]);
  });

  // The service takes the visibility from the source, and nobody was asked before: the answer says who sees the copy.
  test.each([
    ["public", "Das neue Turnier ist schon öffentlich zu sehen: Die Sichtbarkeit kommt aus der Vorlage. Ändern lässt sie sich mit update und changes.visibility."],
    ["members", "Das neue Turnier ist schon für Mitglieder zu sehen: Die Sichtbarkeit kommt aus der Vorlage. Ändern lässt sie sich mit update und changes.visibility."],
    ["admins", "Das neue Turnier sieht nur die Turnierleitung: Die Sichtbarkeit kommt aus der Vorlage. Ändern lässt sie sich mit update und changes.visibility."],
    [undefined, undefined],
  ])("a copy says that it is seen as its source: %s", async (visibility, note) => {
    const { visibility: _, ...rest } = body("edition_copy") as Row;
    const { call } = connector([{ ...answers.presets!, query: MANAGED }, { ...answers.edition_copy!, body: { ...rest, ...(visibility ? { visibility } : {}) } as Row }]);
    const shown = (await call(edition, { operation: "create", ...without(request("edition_copy"), "club_id") })).result as Row;
    expect(shown.visibility).toBe(visibility as string);
    expect(shown.visibility_note).toBe(note as string);
  });

  test("a tournament from a preset says nothing about a source", async () => {
    const { call } = connector([{ ...answers.presets!, query: MANAGED }, "edition_create"]);
    expect((await call(edition, { operation: "create", ...without(request("edition_create"), "club_id") })).result).not.toHaveProperty("visibility_note");
  });

  test("a line belongs to a series, and a tournament has one line", () => {
    const wanted = { operation: "create", title: "Winterwatten", preset: "preiswatten" };
    expect(parses(edition, { ...wanted, series_id: SERIES, track_id: LINE })).toBe(true);
    expect(parses(edition, { ...wanted, track_id: LINE })).toBe(false);
    expect(parses(edition, { ...wanted, track: { title: "Winterwatten" } })).toBe(false);
    expect(parses(edition, { ...wanted, series_id: SERIES, track_id: LINE, track: { title: "Winterwatten" } })).toBe(false);
    expect(parses(edition, { ...wanted, series_id: SERIES, track: { title: "Winterwatten", every_years: 1 } })).toBe(false); // a rhythm has a month
    expect(parses(edition, { ...wanted, places: [{ name: "Tisch 1" }, { name: "TISCH 1" }] })).toBe(false);
    expect(parses(edition, { ...wanted, places: [{ name: "Kleinfeld A", parent_name: "Hauptplatz" }, { name: "Hauptplatz" }] })).toBe(true);
    expect(parses(edition, { ...wanted, registration: { open: true, max_entries: 1 } })).toBe(false);
  });

  const CHANGES: [string, Row, (string | Answer)[], string[]][] = [
    ["edition_schedule", {}, [], ["Durchgang 1 am 16.01.2099, 19:00 Uhr, verbindlich", "ersetzt alle bisherigen Zeiten"]],
    ["edition_engagement", {}, [], ["Reaktionen an, Tipps aus, Daumen an"]],
    ["edition_adults", {}, [], ["für Erwachsene", "Bestätigt wird, dass nur Erwachsene teilnehmen"]],
    ["edition_reporters", { age_class: "adults" }, [], ["Live-Stände", "Spielende"]],
    ["edition_track_cleared", { track_id: LINE, series_id: SERIES }, [theLines], ["gehört danach zu keiner Linie", "„Winterwatten“"]],
  ];
  test.each(CHANGES)("%s is written as recorded, and the person reads what changes", async (name, state, reads, seen) => {
    const { confirmed } = connector([name, catalog, theEdition(state), ...reads]);
    const { summary, write, result } = await confirmed(edition, update(name));
    for (const part of seen) expect(summary).toContain(part);
    expect(write).toEqual({ service: "tournament", method: "PATCH", path: `/v2/tournaments/${EDITION}`, query: MANAGED, body: request(name) });
    expect(lost(body(name), result)).toEqual([]);
    const person = await throughRuntime(HOST, edition, update(name), answering(answers, [catalog, theEdition(state), ...reads]));
    expect(person.structuredContent.data.preview.safe_summary).toBe(summary);
  });

  test("live scores of the players reach as far as the players may report results", async () => {
    const adults = { age_class: "adults" }, reporters = change({ live_scores: "reporters" });
    const said = async (state: Row, input = reporters) => (await connector([catalog, theEdition({ ...adults, ...state })]).preview(edition, input)).summary;
    for (const result_entry of ["report_confirm", "report_final"]) expect(await said({ frame_settings: { result_entry } })).toContain("auch die Spielenden");
    for (const result_entry of ["organizer", null]) {
      const text = await said({ frame_settings: { result_entry } });
      expect(text).toContain("Live-Stände trägt trotzdem nur die Turnierleitung ein");
      expect(text).not.toContain("auch die Spielenden");
    }
    const both = change({ live_scores: "reporters", frame_settings: { result_entry: "report_confirm" } });
    expect(await said({ frame_settings: { result_entry: "organizer" } }, both)).toContain("auch die Spielenden");
  });

  test("another line is named by its title, one that is not in the series is refused before the write", async () => {
    const { preview, refusal, writes } = connector([catalog, theEdition({ track_id: null, series_id: SERIES }), theLines]);
    expect((await preview(edition, change({ track_id: LINE }))).summary).toContain("Linie „Winterwatten“");
    const letters = "abcdef00-0000-4000-8000-0000000000aa";
    const sameLine = connector([catalog, theEdition({ track_id: null, series_id: SERIES }), readOf(theLines, theLines.path, { tracks: [{ ...(body("track_create") as Row), id: letters }] })]);
    expect((await sameLine.preview(edition, change({ track_id: letters.toUpperCase() }))).summary).toContain("Linie „Winterwatten“");
    expect(await refusal(edition, change({ track_id: OTHER }))).toMatchObject({ code: "NOT_FOUND", detail: "Das Turnier oder die Linie gibt es beim eigenen Verein nicht. Die Turniere zeigt list, die Linien einer Serie cai.turnier.11.tracks (list)." });
    const alone = connector([catalog, theEdition({ track_id: null, series_id: null })]);
    expect((await alone.refusal(edition, change({ track_id: LINE }))).detail).toBe("Eine Linie gehört zu einer Serie. Dieses Turnier gehört zu keiner.");
    expect(writes()).toHaveLength(0);
  });

  test("clearing the round times says so, and wrong ones are refused before the network", async () => {
    const { preview } = connector([catalog, theEdition()]);
    expect((await preview(edition, change({ round_schedule: [] }))).summary).toContain("Alle Rundenzeiten entfernen");
    const time = { round: 1, starts_at: "2099-01-16T19:00:00+01:00", status: "binding" };
    expect(parses(edition, change({ round_schedule: [time, time] }))).toBe(false);
    expect(parses(edition, change({ round_schedule: [{ ...time, starts_at: "2099-01-16T19:00:00" }] }))).toBe(false); // a time has its zone
    expect(parses(edition, change({ round_schedule: [{ ...time, status: "maybe" }] }))).toBe(false);
  });

  test("the service would keep live scores of the management without a word: the preview says why", async () => {
    // Recorded: PATCH live_scores "off" without the age class answers 200 and stays "management".
    expect(body("edition_live_scores").live_scores).toBe("management");
    const { refusal, writes } = connector([catalog, theEdition()]);
    expect((await refusal(edition, update("edition_live_scores"))).detail).toBe("Live-Stände lassen sich nur bei einem Turnier für Erwachsene umstellen. Sonst trägt sie immer die Turnierleitung ein.");
    expect(writes()).toHaveLength(0);
    const both = connector([catalog, theEdition()]);
    expect((await both.preview(edition, change({ age_class: "adults", confirm_adults: true, live_scores: "off" }))).summary).toContain("Live-Stände ausschalten");
  });

  // The service stores "management" for every tournament that is not one for adults (settings.py), whatever stood there.
  test.each([
    ["reporters", { age_class: "youth" }, "Live-Stände trägt danach nur noch die Turnierleitung ein."],
    ["off", { age_class: "youth" }, "Live-Stände sind danach wieder möglich, eintragen kann sie nur die Turnierleitung."],
    ["reporters", { age_class: null }, "Live-Stände trägt danach nur noch die Turnierleitung ein."],
    ["reporters", { age_key: "U15" }, "Live-Stände trägt danach nur noch die Turnierleitung ein."],
    ["management", { age_class: "youth" }, null], ["reporters", { age_key: "O40" }, null], ["reporters", { age_class: "youth", live_scores: "management" }, "Live-Stände trägt nur die Turnierleitung ein."],
  ] as [string, Row, string | null][])("live scores %s when the age changes to %p", async (live_scores, next, sentence) => {
    const { preview } = connector([catalog, theEdition({ age_class: "adults", age_key: null, live_scores })]);
    const { summary } = await preview(edition, change(next));
    if (sentence) expect(summary).toContain(sentence);
    expect(summary.match(/Live-Stände/gu)?.length ?? 0).toBe(sentence ? 1 : 0);
  });

  test("one of age class and age key, and adults only when confirmed", async () => {
    expect(parses(edition, change({ age_class: "youth", age_key: "U15" }))).toBe(false);
    expect(parses(edition, change({ confirm_adults: true }))).toBe(false);
    const { refusal, preview } = connector([catalog, theEdition()]);
    expect((await refusal(edition, update("edition_age_unconfirmed"))).code).toBe("CONFLICT");
    expect((await preview(edition, change({ age_class: "youth" }))).summary).toContain("keine Namen von Personen");
  });
});

describe("deleting a running tournament", () => {
  const running = readOf(answers.hall!, `/v2/tournaments/${HALL}`, { ...body("hall"), status: "running" });
  const nobody = readOf(answers.hall!, `/v2/tournaments/${HALL}/clubs`, { clubs: [] });
  const order = { operation: "delete", tournament_id: HALL };

  test("needs a word of its own, and the person reads that it is running", async () => {
    const { refusal, writes } = connector([running, nobody]);
    expect((await refusal(edition, order)).detail).toBe("Die ausdrückliche Bestätigung fehlt. Ein laufendes Turnier löschst du nur mit confirm: true.");
    expect(writes()).toHaveLength(0);
    const { confirmed } = connector([running, nobody, "delete_confirmed"]);
    const { summary, write, result: shown } = await confirmed(edition, { ...order, confirm: true });
    expect(summary).toContain("läuft gerade");
    expect(summary).toContain("Ergebnisse");
    expect(write).toEqual({ service: "tournament", method: "DELETE", path: `/v2/tournaments/${HALL}`, query: MANAGED, body: { confirm: true } });
    expect(shown.deleted).toBe(true);
    const person = await throughRuntime(HOST, edition, { ...order, confirm: true }, answering(answers, [running, nobody]));
    expect(person.structuredContent.data.preview.safe_summary).toBe(summary);
  });

  test("one that started after the last read is refused by the service with the same sentence", async () => {
    const draft = readOf(answers.hall!, `/v2/tournaments/${HALL}`), f = connector([draft, nobody, "delete_running"]);
    const { confirmation } = await f.preview(edition, order);
    expect((await f.refusal(edition, { ...order, confirmation })).detail).toBe("Die ausdrückliche Bestätigung fehlt. Ein laufendes Turnier löschst du nur mit confirm: true.");
    expect(f.writes()[0]!.body).toBe(null);
  });

  test("the word for a running tournament is refused for any other: nobody confirms it in advance", async () => {
    for (const status of ["draft", "open", "finished", "cancelled"]) {
      const f = connector([inStatus(status), nobody, "delete_confirmed"]);
      const refused = await f.refusal(edition, { ...order, confirm: true });
      expect(refused).toMatchObject({ code: "CONFLICT", detail: "Das Turnier läuft nicht. Sende confirm: true nur bei einem laufenden Turnier; hier ist es nicht nötig." });
      expect(f.writes()).toHaveLength(0);
    }
  });
});

/** The hall tournament in another state; its body may change between the two steps. */
const inStatus = (status: string, more: Row = {}) => readOf(answers.hall!, `/v2/tournaments/${HALL}`, { ...body("hall"), status, ...more });

describe("what is lost for good is confirmed as it was read", () => {
  const nobody = readOf(answers.hall!, `/v2/tournaments/${HALL}/clubs`, { clubs: [] });
  const run = "00000000-0000-4000-8000-000000000058", at = { tournament_id: HALL }, title = String(body("hall").title);
  const done = (method: string, path: string, answer: Row): Answer => ({ method, path: `/v2/tournaments/${HALL}${path}`, query: MANAGED, request: null, status: 200, body: answer });
  const erased = done("DELETE", "", { deleted: true, id: HALL });
  type Case = [name: string, action: K9ActionId, order: Row, write: Answer, states: string[]];
  const LOSES: Case[] = [
    ["delete", edition, { operation: "delete", ...at }, erased, ["draft", "open", "finished", "cancelled"]],
    ["delete while it runs", edition, { operation: "delete", ...at, confirm: true }, erased, ["running"]],
    ["anonymize", edition, { operation: "anonymize", ...at, confirm_title: title }, done("POST", "/anonymize", { ...body("hall") }), ["finished"]],
    ["cancel", control, { operation: "cancel", ...at }, done("POST", "/cancel", { ...body("hall") }), ["draft", "open", "running"]],
    ["reset", control, { operation: "reset", ...at, reveal_run: run }, done("POST", "/reset", { ...body("hall") }), ["running", "finished"]],
  ];
  const ALL = ["draft", "open", "running", "finished", "cancelled"];

  test.each(LOSES)("%s: another state after the preview needs a new one", async (_name, action, order, write, states) => {
    for (const before of states) for (const after of ALL.filter((state) => state !== before)) {
      const read = inStatus(before), f = connector([read, nobody, write]);
      const { confirmation } = await f.preview(action, order);
      read.body = { ...(read.body as Row), status: after };
      expect([before, after, (await f.refusal(action, { ...order, confirmation })).code]).toEqual([before, after, expect.stringMatching(/^(?:CONFIRMATION_MISMATCH|CONFLICT|VALIDATION_FAILED)$/u)]);
      expect(f.writes()).toHaveLength(0);
    }
  });

  test.each(LOSES)("%s: another title after the preview needs a new one, the same state does not", async (_name, action, order, write, states) => {
    const read = inStatus(states[0]!), f = connector([read, nobody, write]);
    const { confirmation } = await f.preview(action, order);
    read.body = { ...(read.body as Row), title: "Ein anderes Turnier" };
    expect((await f.refusal(action, { ...order, confirmation })).code).toBe("CONFIRMATION_MISMATCH");
    expect(f.writes()).toHaveLength(0);
    // An entry more, a new version: what is lost is still the same.
    const same = inStatus(states[0]!), g = connector([same, nobody, write]);
    const shown = await g.preview(action, order);
    same.body = { ...(same.body as Row), version: 99, entry_count: 7 };
    await g.call(action, { ...order, confirmation: shown.confirmation });
    expect(g.writes()).toHaveLength(1);
  });

  test.each(LOSES)("%s: what cannot be read is not confirmed", async (_name, action, order, write, states) => {
    for (const [status, code] of [[503, "UPSTREAM_UNAVAILABLE"], [403, "PERMISSION_DENIED"], [404, "NOT_FOUND"]] as const) {
      const f = connector([{ ...inStatus(states[0]!), status, body: { detail: status === 404 ? "tournament_not_found" : "forbidden" } }, nobody, write]);
      await expect(f.call(action, order)).rejects.toMatchObject({ code });
      expect(f.writes()).toHaveLength(0);
    }
    // Also not on the way to the write.
    const read = inStatus(states[0]!), f = connector([read, nobody, write]);
    const { confirmation } = await f.preview(action, order);
    Object.assign(read, { status: 503, body: { detail: "service_unavailable" } });
    await expect(f.call(action, { ...order, confirmation })).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(f.writes()).toHaveLength(0);
  });

  test("a preview that cannot read is a failed read for the person, not a write of unknown outcome", async () => {
    const failed: Answer = { ...inStatus("open"), status: 503, body: { detail: "service_unavailable" } };
    const person = await throughRuntime(HOST, edition, { operation: "delete", ...at }, answering(answers, [failed, nobody]));
    expect(person.structuredContent.code).toBe("UPSTREAM_UNAVAILABLE");
  });

  const FINAL = "Das lässt sich nicht rückgängig machen.";
  const READS: [K9ActionId, Row, string, string][] = [
    [edition, { operation: "delete" }, "draft", `löschen. Es ist ein Entwurf. Anmeldungen, Spielflächen, Ticker, Tipps und Reaktionen gehen mit verloren. ${FINAL}`],
    [edition, { operation: "delete" }, "open", `löschen. Es hat noch nicht begonnen. Anmeldungen, Spielflächen, Ticker, Tipps und Reaktionen gehen mit verloren. ${FINAL}`],
    [edition, { operation: "delete", confirm: true }, "running", `löschen. Es läuft gerade. Anmeldungen, Spielflächen, Spiele, Ergebnisse, Ticker, Tipps und Reaktionen gehen mit verloren. ${FINAL}`],
    [edition, { operation: "delete" }, "finished", `löschen. Es ist abgeschlossen. Anmeldungen, Spielflächen, Spiele, Ergebnisse, Ticker, Tipps und Reaktionen gehen mit verloren. ${FINAL}`],
    [edition, { operation: "delete" }, "cancelled", `löschen. Es ist abgesagt. Anmeldungen, Spielflächen, Spiele, Ergebnisse, Ticker, Tipps und Reaktionen gehen mit verloren. ${FINAL}`],
    [edition, { operation: "anonymize", confirm_title: title }, "finished", `anonymisieren. Es ist abgeschlossen. Namen und Vereine der Teams, Spielende mit ihren Konten, Einladungslinks, Kontakte eingeladener Vereine, Spielort, Ticker, Live-Stände, Daumen, Tipps und Reaktionen werden gelöscht. Startnummern, Spiele, Ergebnisse, die Namen eingeladener Vereine und ihrer gemeldeten Mannschaften und interne Notizen bleiben. ${FINAL}`],
    [edition, { operation: "anonymize", confirm_title: title }, "cancelled", `anonymisieren. Es ist abgesagt. Namen und Vereine der Teams, Spielende mit ihren Konten, Einladungslinks, Kontakte eingeladener Vereine, Spielort, Ticker, Live-Stände, Daumen, Tipps und Reaktionen werden gelöscht. Startnummern, Spiele, Ergebnisse, die Namen eingeladener Vereine und ihrer gemeldeten Mannschaften und interne Notizen bleiben. ${FINAL}`],
    [control, { operation: "cancel" }, "draft", "absagen. Es ist ein Entwurf. Die Absage ist endgültig, es lässt sich danach nur noch löschen. Ticker, Tipps und Reaktionen werden gelöscht. Anmeldungen bleiben."],
    [control, { operation: "cancel" }, "running", "absagen. Es läuft gerade. Die Absage ist endgültig, es lässt sich danach nur noch löschen. Ticker, Live-Stände, Daumen, Tipps und Reaktionen werden gelöscht. Anmeldungen, Spiele und Ergebnisse bleiben."],
    [control, { operation: "reset", reveal_run: run }, "running", `zurücksetzen. Es läuft gerade. Danach steht es wieder vor dem Start: Durchgänge, Spiele, Ergebnisse, Endplätze, Siegerehrung, Ticker, Live-Stände, Daumen, Tipps und Reaktionen werden gelöscht. Anmeldungen und Spielflächen bleiben. Wer auf der Warteliste steht, kann nachrücken. ${FINAL}`],
    [control, { operation: "reset", reveal_run: run }, "finished", `zurücksetzen. Es ist abgeschlossen. Danach steht es wieder vor dem Start: Durchgänge, Spiele, Ergebnisse, Endplätze, Siegerehrung, Ticker, Live-Stände, Daumen, Tipps und Reaktionen werden gelöscht. Anmeldungen und Spielflächen bleiben. Wer auf der Warteliste steht, kann nachrücken. ${FINAL}`],
  ];
  test.each(READS)("%s %j, %s: the person reads which tournament and what is lost", async (action, data, status, text) => {
    const order = { ...data, ...at }, seen = `Turnier „${title}“ ${text}`;
    expect((await connector([inStatus(status), nobody]).preview(action, order)).summary).toBe(seen);
    const person = await throughRuntime(HOST, action, order, answering(answers, [inStatus(status), nobody]));
    expect(person.structuredContent.data.preview.safe_summary).toBe(seen);
  });

  test("what the state does not allow is refused before anybody confirms it", async () => {
    for (const [operation, status, word] of [["cancel", "finished", "abgeschlossen"], ["cancel", "cancelled", "abgesagt"], ["reset", "draft", "Entwurf"], ["reset", "open", "offen"], ["reset", "cancelled", "abgesagt"]] as const) {
      const f = connector([inStatus(status), nobody]);
      const { code, detail } = await f.refusal(control, { operation, ...at, ...(operation === "reset" ? { reveal_run: run } : {}) });
      expect([operation, status, code, detail]).toEqual([operation, status, "CONFLICT", expect.stringContaining(word)]); // a conflict, as the service answers it
      expect(f.writes()).toHaveLength(0);
    }
  });

  test("only what has ended is anonymized", async () => {
    for (const status of ["draft", "open", "running"]) {
      const f = connector([inStatus(status), nobody]);
      expect([status, (await f.refusal(edition, { operation: "anonymize", ...at, confirm_title: title })).code]).toEqual([status, "CONFLICT"]);
      expect(f.writes()).toHaveLength(0);
    }
  });

  test("a competition is deleted by its name, and only the one that was shown", async () => {
    const competitions = "cai.turnier.13.competitions", id = "00000000-0000-4000-8000-000000000059", order = { operation: "delete", competition_id: id };
    const gone: Answer = { method: "DELETE", path: `/v2/competitions/${id}`, query: MANAGED, request: null, status: 200, body: { deleted: true } };
    const holding = (name: string) => inStatus("open", { competitions: [{ id: UNUSED, key: "main", title: "Hauptturnier" }, { id, key: "damen", title: name }] });
    const seen = `Wettbewerb „Damenrunde“ im Turnier „${title}“ löschen. Das geht nur vor dem Start und solange niemand für ihn gemeldet ist. ${FINAL}`;
    const f = connector([holding("Damenrunde"), gone]);
    expect((await f.confirmed(competitions, { ...order, ...at })).summary).toBe(seen);
    expect(f.writes()).toHaveLength(1);
    const person = await throughRuntime(HOST, competitions, { ...order, ...at }, answering(answers, [holding("Damenrunde")]));
    expect(person.structuredContent.data.preview.safe_summary).toBe(seen);
    // Renamed since then: the confirmation no longer fits.
    const read = holding("Damenrunde"), g = connector([read, gone]);
    const { confirmation } = await g.preview(competitions, { ...order, ...at });
    read.body = holding("Herrenrunde").body;
    expect((await g.refusal(competitions, { ...order, ...at, confirmation })).code).toBe("CONFIRMATION_MISMATCH");
    expect(g.writes()).toHaveLength(0);
    // The main competition is never deleted; the service says so too, but only after the confirmation.
    expect(await connector([holding("Damenrunde")]).refusal(competitions, { ...order, ...at, competition_id: UNUSED })).toMatchObject({ code: "CONFLICT", detail: expect.stringContaining("Hauptwettbewerb") });
    // One of another tournament is not found; without its tournament the sentence says how to see the name.
    expect((await connector([inStatus("open", { competitions: [] })]).refusal(competitions, { ...order, ...at })).code).toBe("NOT_FOUND");
    expect((await connector([gone]).preview(competitions, order)).summary).toBe(`Wettbewerb 00000000…00000059 löschen. Das geht nur vor dem Start und solange niemand für ihn gemeldet ist. Seinen Namen zeigt die Vorschau, wenn du tournament_id mitgibst. ${FINAL}`);
  });

  test("finishing reads its tournament too", async () => {
    const order = { operation: "finish", ...at, reveal_run: run };
    const failed: Answer = { ...inStatus("running"), status: 503, body: { detail: "service_unavailable" } };
    await expect(connector([failed]).call(control, order)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  // The older actions share the preview: a tournament of the first core, a meeting and an item of its agenda.
  const OLDER: [K9ActionId, Row, string, string, Row][] = [
    ["cai.tournament.11.delete", { tournament_id: OTHER }, "tournament", `/tournaments/${OTHER}`, { id: OTHER, title: "Altes Turnier", status: "draft" }],
    ["cai.tournament.22.reset", { tournament_id: OTHER }, "tournament", `/tournaments/${OTHER}`, { id: OTHER, title: "Altes Turnier", status: "running" }],
    ["cai.tournament.21.matches_clear", { tournament_id: OTHER }, "tournament", `/tournaments/${OTHER}`, { id: OTHER, title: "Altes Turnier", status: "running" }],
    ["cai.meeting.02.protocol_list_show_create_update_delete_advance_revert_updates_validat", { operation: "delete", protocol_id: OTHER }, "meeting", `/protocols/${OTHER}/view`, { id: OTHER, title: "Vorstandssitzung", status: "draft" }],
    ["cai.meeting.03.agenda_list_show_create_update_delete_reorder_start_complete_skip_appr", { operation: "delete", agenda_item_id: OTHER }, "meeting", `/agenda-items/${OTHER}`, { id: OTHER, title: "Kassenbericht", status: "open" }],
  ];
  test.each(OLDER)("%s: bound to the state that was read, and never confirmed unread", async (action, order, service, path, state) => {
    const kind = action.startsWith("cai.meeting.") ? "meeting" : "tournament";
    const kit = { definitions, scopes: ["event.read", "event.write", "meeting.read", "meeting.write"] as never, tool: (dependencies: never) => createK9ToolSets(dependencies)[kind] };
    const read: Answer = { service, method: "GET", path, query: {}, request: null, status: 200, body: state };
    const f = recordedConnector<K9ActionId>(answers, HOST, [read], { manage_tournaments: true, manage_meetings: true, can_manage: true }, kit as never);
    const { confirmation } = await f.preview(action, order);
    read.body = { ...state, status: "published" };
    expect((await f.refusal(action, { ...order, confirmation })).code).toBe("CONFIRMATION_MISMATCH");
    Object.assign(read, { status: 503, body: { detail: "service_unavailable" } });
    await expect(f.call(action, order)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(f.writes()).toHaveLength(0);
  });
});

describe("results with their guards", () => {
  const guard = { client_op_id: OTHER, expect_version: 1, writer_gen: 0 }, ballGuard = { client_op_id: OTHER, expect_version: 1 };
  const score = { home: { wins: 1, points: 15 }, away: { wins: 0, points: 9 } }, goals = { goals: { home: 2, away: 1 }, winner: "home" };
  const table = { tournament_id: HALL, table_no: 1 }, tablePath = `/v2/tournaments/${HALL}/tables/1`;
  const answered = (method: string, path: string, query: Row, ball = false): Answer => ({ ...answers[ball ? "ball_match_guarded" : "result_guarded"]!, method, path, query: query as Record<string, string> });
  // action, operation, input, method, path, body beside the guards
  const GUARDED: [K9ActionId, string, Row, string, string, Row][] = [
    [result, "set", { game_id: GAME, ...score }, "PUT", `/v2/games/${GAME}/result`, { ...score, confirm: false }],
    [result, "confirm", { game_id: GAME }, "POST", `/v2/games/${GAME}/confirm`, {}],
    [result, "claim", { game_id: GAME, name: "Tisch 1" }, "POST", `/v2/games/${GAME}/claim`, { name: "Tisch 1", takeover: false }],
    [result, "release", { game_id: GAME }, "POST", `/v2/games/${GAME}/release`, {}],
    [result, "table_set", { ...table, game_id: GAME, ...score }, "PUT", `${tablePath}/result`, { game_id: GAME, ...score, confirm: false }],
    [result, "table_confirm", { ...table, game_id: GAME }, "POST", `${tablePath}/confirm`, { game_id: GAME }],
    [result, "table_claim", { ...table, game_id: GAME }, "POST", `${tablePath}/claim`, { game_id: GAME, takeover: false }],
    [result, "table_release", { ...table, game_id: GAME }, "POST", `${tablePath}/release`, { game_id: GAME }],
    [play, "set", { game_id: GAME, ...score }, "PUT", `/v2/games/${GAME}/result`, score],
    [play, "confirm", { game_id: GAME }, "POST", `/v2/games/${GAME}/confirm`, {}],
    [play, "dispute", { game_id: GAME, ...score }, "POST", `/v2/games/${GAME}/dispute`, score],
    [play, "claim", { game_id: GAME }, "POST", `/v2/games/${GAME}/claim`, {}],
    [play, "release", { game_id: GAME }, "POST", `/v2/games/${GAME}/release`, {}],
    [matches, "set", { match_id: MATCH, ...goals }, "PUT", `/v2/matches/${MATCH}/result`, { ...goals, confirm: false }],
    [matches, "confirm", { match_id: MATCH }, "POST", `/v2/matches/${MATCH}/confirm`, {}],
    [play, "match_set", { match_id: MATCH, ...goals }, "PUT", `/v2/matches/${MATCH}/result`, goals],
    [play, "match_confirm", { match_id: MATCH }, "POST", `/v2/matches/${MATCH}/confirm`, {}],
    [play, "match_dispute", { match_id: MATCH, ...goals }, "POST", `/v2/matches/${MATCH}/dispute`, goals],
  ];
  const FIRST: Row = { run: 1, version: 0, sets: [{ home: 1, away: 0 }] };
  test.each([["live_read", {}], ["live", FIRST]] as [string, Row][])("%s of a match that is not there says where the matches are", async (operation, score) => {
    const { refusal } = connector([{ ...answered(operation === "live" ? "PUT" : "GET", `/v2/matches/${MATCH}/live`, PLAYER, true), status: 404, body: { detail: "not_found" } } as Answer]);
    expect(await refusal(play, { operation, match_id: MATCH, ...score })).toMatchObject({
      code: "NOT_FOUND", detail: "Dieses Spiel gibt es im Turnier nicht, oder du spielst dort nicht mit. Die Spiele mit ihrer Kennung zeigt matches.",
    });
  });

  test.each(GUARDED)("%s %s takes them and sends them, and works without them as before", async (action, operation, order, method, path, plain) => {
    const ball = order.match_id !== undefined, guards: Row = ball ? ballGuard : guard;
    const service = answered(method, path, action === play ? PLAYER : MANAGED, ball);
    const { call, sent } = connector([service]);
    const shown = (await call(action, { operation, ...order, ...guards })).result as Row;
    expect(sent.at(-1)!.body).toEqual({ ...plain, ...guards });
    expect(shown.changed).toBe(true);
    expect(shown.result_version).toBe(2);
    await call(action, { operation, ...without(order, order.tournament_id ? "game_id" : "") });
    expect(sent.at(-1)!.body ?? {}).toEqual(without(plain, "game_id"));
    if (ball) expect(parses(action, { operation, ...order, writer_gen: 0 })).toBe(false); // a match has no writer
  });

  // Contract turnier-hub-oberflaeche v2 § 3.9: a player of either side may take the table over before the report.
  test("a player takes over the own table and says so, and without the word nothing new is sent", async () => {
    const service = answered("POST", `/v2/games/${GAME}/claim`, PLAYER);
    const { call, sent } = connector([service], { view_tournaments: true });
    await call(play, { operation: "claim", game_id: GAME, takeover: true, name: "Tisch 1" });
    expect(sent.at(-1)!.body).toEqual({ takeover: true, name: "Tisch 1" });
    await call(play, { operation: "claim", game_id: GAME });
    expect(sent.at(-1)!.body ?? {}).toEqual({});
    expect(parses(play, { operation: "claim", game_id: GAME, takeover: "ja" })).toBe(false);
    expect(parses(play, { operation: "release", game_id: GAME, takeover: true })).toBe(false);
  });

  test("at a table every guard needs the game it means", () => {
    for (const [action, operation] of [[result, "table_confirm"], [result, "table_release"], [play, "table_dispute"]] as [K9ActionId, string][]) {
      expect(parses(action, { operation, ...table })).toBe(true);
      expect(parses(action, { operation, ...table, game_id: GAME, ...guard })).toBe(true);
      for (const [key, value] of Object.entries(guard)) expect(parses(action, { operation, ...table, [key]: value })).toBe(false);
    }
    expect(parses(play, { operation: "dispute", game_id: GAME, home: score.home })).toBe(false); // both sides or none
  });

  test("the same order twice is one result, and the answer says so", async () => {
    const { call } = connector(["result_replayed"]);
    const shown = (await call(result, { operation: "set", game_id: GAME, ...request("result_replayed") })).result as Row;
    expect(shown).toMatchObject({ changed: false, replayed: true, result_source: "manual", place_name: "Tisch 2" });
  });

  // No answer came back: the idempotency key of the call stays blocked for a day, the id of the entry does not.
  test.each([["result_replayed", result, { operation: "set", game_id: GAME }], ["sheet_replayed", sheet, { operation: "entry", scoresheet_id: SHEET }]] as [string, K9ActionId, Row][])(
    "%s: after a lost answer the same entry arrives with a new idempotency key, and only with that", async (name, action, order) => {
      const person = samePerson(), first = crypto.randomUUID(), input = { ...order, ...request(name) };
      let asked = 0;
      const lostAnswer = (async () => { asked += 1; throw new TypeError("connection reset"); }) as unknown as typeof fetch;
      const service = ((...call: Parameters<typeof fetch>) => { asked += 1; return answering(answers, [name])(...call); }) as typeof fetch;
      const send = async (reaches: typeof fetch, idempotency_key: string) => (await throughRuntime(HOST, action, input, reaches, { person, idempotency_key })).structuredContent;
      try {
        expect((await send(lostAnswer, first)).code).toBe("OUTCOME_UNKNOWN");
        expect(asked).toBe(1);
        expect((await send(service, first)).code).toBe("CONFLICT");
        expect(asked).toBe(1);
        expect((await send(service, crypto.randomUUID())).result).toMatchObject({ replayed: true });
        expect(asked).toBe(2);
      } finally {
        await person.store.close();
      }
    });

  test("the description of the key says so where an entry has an id of its own, and nowhere else", () => {
    const own = Object.values(schemas).map((entry, at) => [Object.keys(schemas)[at]!, /client_op_id|client_entry_id/u.test(JSON.stringify(toJSONSchema(entry.input, { io: "input" })))] as const);
    expect(own.filter(([, has]) => has).map(([action]) => action).sort()).toEqual([...OWN_ID_ACTIONS].sort());
    for (const [action, has] of own) {
      const text = idempotencyKeyText(action);
      expect(text).toStartWith("Stabiler UUID-Schlüssel für Schreib- und Jobaufrufe; bei einem Retry unverändert wiederverwenden.");
      expect([action, text.includes("neuen Idempotenzschlüssel")]).toEqual([action, has]);
    }
  });

  const REFUSED: [string, K9ActionId, Row, string][] = [
    ["client_op_reused", result, { operation: "set", game_id: GAME, ...request("client_op_reused") }, "Diese Auftragskennung (client_op_id) gehört schon zu einer anderen Eingabe. Nimm für eine neue Eingabe eine neue."],
    ["game_changed", result, { operation: "confirm", game_id: GAME, ...request("game_changed") }, "Das Spiel hat sich geändert: Es ist jetzt eingetragen (Fassung 2). Lies es neu, bevor du schreibst."],
    ["sheet_moved", sheet, { operation: "entry", scoresheet_id: SHEET, ...request("sheet_moved") }, "Auf dem Punktezettel steht inzwischen mehr oder weniger als erwartet: Der letzte Eintrag hat die Nummer 1. Lies ihn neu."],
    ["writer_changed", sheet, { operation: "entry", scoresheet_id: SHEET, ...request("writer_changed") }, "An diesem Tisch schreibt inzwischen ein anderes Gerät. Lies das Spiel neu. Übernehmen kann den Tisch die Turnierleitung, bei offenen Ergebnissen auch, wer dort mitspielt (claim mit takeover: true)."],
    ["undo_not_last", sheet, { operation: "entry", scoresheet_id: SHEET, ...request("undo_not_last") }, "Zurücknehmen lässt sich nur der letzte gültige Eintrag, und auf diesem Zettel ist keiner mehr offen."],
  ];
  test.each(REFUSED)("%s says what to do", async (name, action, order, sentence) => {
    const { refusal } = connector([name]);
    expect(await refusal(action, order)).toMatchObject({ code: "CONFLICT", detail: sentence });
  });
});

describe("the scoresheet", () => {
  const player = (name: string): Answer => ({ ...answers[name]!, query: PLAYER });
  test.each(["sheet_entry", "sheet_replayed", "sheet_undo"])("%s: booked and undone as recorded, by the management and at the own table", async (name) => {
    for (const [action, operation, service] of [[sheet, "entry", name], [play, "sheet_entry", player(name)]] as [K9ActionId, string, string | Answer][]) {
      const { call, sent } = connector([service]);
      const shown = (await call(action, { operation, scoresheet_id: SHEET, ...request(name) })).result as Row;
      expect(sent.at(-1)!.body).toEqual(request(name));
      expect(lost(body(name), shown)).toEqual([]);
    }
  });

  test("only a correction undoes, and an undone booking needs no points", () => {
    const entry = { operation: "entry", scoresheet_id: SHEET, side: "home" };
    expect(parses(sheet, { ...entry, kind: "correction", undoes_seq: 1 })).toBe(true);
    expect(parses(sheet, { ...entry, kind: "game", undoes_seq: 1, points: 3 })).toBe(false);
    expect(parses(sheet, { ...entry, kind: "correction", undoes_seq: 0 })).toBe(false);
  });
});

describe("the tournament as a player sees it", () => {
  const own = `/v2/tournaments/${body("player_tournament").id}`;

  test("reads the player view: the prize places, the own entry in full and the others by their label", async () => {
    const { call, sent } = connector(["player_tournament"], { view_tournaments: true });
    const shown = (await call(play, { operation: "tournament", tournament_id: body("player_tournament").id! })).result as Row;
    expect(sent.map(({ method, path, query }) => ({ method, path, query }))).toEqual([{ method: "GET", path: own, query: PLAYER }]);
    // The account of a player and what only the management may do next stay out of the answer.
    expect([...new Set(lost(body("player_tournament"), shown))].sort()).toEqual([".allowed_next", ".club_id", ".entries..members..user_id"]);
    expect(shown.prize_places).toBe(3);
    const [other, mine] = shown.entries as Row[];
    expect(Object.keys(other!).sort()).toEqual(["entry_id", "label", "start_no"]);
    expect(mine).toMatchObject({ name: "Gast / Paar", tense_turns: null });
  });

  test("is a read for whoever may play, and takes nothing but the tournament", () => {
    const operation = definitions[play].operations.tournament!;
    expect(operation.risk_class).toBe("read");
    expect(operation.permission_policy).toEqual(definitions[play].operations.games!.permission_policy);
    expect(parses(play, { operation: "tournament", tournament_id: EDITION })).toBe(true);
    expect(parses(play, { operation: "tournament", tournament_id: EDITION, view: "management" })).toBe(false);
    expect(parses(play, { operation: "tournament" })).toBe(false);
  });

  test.each(["football", "tennis"])("%s: every field of the matches arrives", async (sport) => {
    const name = `${sport}_player_matches`;
    const { call } = connector([name], { view_tournaments: true });
    const shown = (await call(play, { operation: "matches", tournament_id: at(name, 3) })).result as Row;
    expect(lost(body(name), shown)).toEqual([]);
  });
});

describe("rights and sentences", () => {
  test("invitations belong to the management of the tournament, as in the service", () => {
    for (const operation of ["invitations_create", "invitations_list", "invitation_revoke"]) {
      expect(definitions[registration].operations[operation]!.permission_policy.any_of).toEqual(["tournament_manage", "manage_tournaments"]);
    }
  });

  test("every code of the hub has a sentence without a code in it, with and without its extras", () => {
    const extras = " (editions: 1, history: 2, year: 2019, limit: 60, games: 3, need: 4, free: 1, current_version: 5, result_version: 2, writer_gen: 1, seq: 4, t2_status: entered)";
    for (const code of HUB_REFUSAL_CODES) for (const detail of [code, code + extras]) {
      const sentence = hubRefusal(detail);
      if (sentence === null) continue; // the sentence of the first core stays
      expect(sentence).toMatch(/^[A-ZÄÖÜ].*[.!]$/u);
      expect(sentence).not.toContain("undefined");
      if (detail !== code) expect(sentence).not.toContain("?");
      expect(sentence).not.toContain(code);
    }
  });

  const SENTENCES: [string, string][] = [
    ["capacity_exceeded", "Das Turnier ist voll: Mehr Starts lässt die Platzgrenze (max_entries) nicht zu."],
    ["youth_names_locked", "Namen lassen sich nur bei einem Turnier für Erwachsene öffentlich zeigen."],
    ["entry_invalid (t2_reason: undoes_seq)", "Zurücknehmen geht nur mit einer Korrektur (kind: correction) und der Nummer des Eintrags (undoes_seq)."],
    ["entry_invalid (t2_reason: game_id)", "Zu client_op_id, expect_version und writer_gen gehört an einem Tisch auch das Spiel (game_id)."],
    ["undo_not_last (seq: 7)", "Zurücknehmen lässt sich nur der letzte gültige Eintrag; das ist die Nummer 7."],
    ["tournament_invalid (t2_reason: round_schedule)", "Rundenzeiten gibt es nur beim Watten: für jeden Durchgang des Turniers höchstens eine, mit Zeitzone und planned oder binding."],
    ["series_invalid (t2_reason: ranking_order)", "Eine Serie sortiert nach Titeln (titles), Siegen (wins) oder Punkten (points)."],
    ["client_entry_reused", "Diese Kennung (client_entry_id) gehört schon zu einem anderen Eintrag. Nimm für eine neue Eingabe eine neue."],
  ];
  test.each(SENTENCES)("%s", (detail, sentence) => expect(hubRefusal(detail)).toBe(sentence));

  test("a reason the hub does not know keeps the older sentence", () => {
    expect(hubRefusal("entry_invalid (t2_reason: gender)")).toBe(null);
    expect(hubRefusal("series_invalid (t2_reason: slug)")).toBe(null);
  });
});
