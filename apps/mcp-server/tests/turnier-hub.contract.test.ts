import { expect, test } from "bun:test";
import { publicToolError } from "../src/public-tool-error.ts";
import { createConnectorError, type RequestContext } from "@comvenio/connector-contracts";
import { K9_ACTION_DEFINITIONS as defs, K9_ACTION_SCHEMAS as schemas, executeK9Operation, type K9ActionId } from "../src/tools/meeting-tournament";
import { K10_ACTION_DEFINITIONS as venues, K10_ACTION_SCHEMAS as forms, executeK10Operation, type K10ActionId } from "../src/tools/booking-object-task";

const club_id = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
const other = "33333333-3333-4333-8333-333333333333";
const context = { club_id } as RequestContext;
const series = "cai.turnier.02.series";
const tracks = "cai.turnier.11.tracks";
const places = "cai.turnier.12.places";
const view = "cai.turnier.16.view";
const play = "cai.turnier.12.play";
const control = "cai.turnier.05.control";
const edition = "cai.turnier.03.tournament";
const layout = "cai.object.10.layout_list_show_create_update_delete";
const blocks = "cai.object.11.block_list_create_lift";
const availability = "cai.booking.13.availability_check_search";
const tournament = { tournament_id: id };
const base = "/v2/tournaments/" + id;
const title = "Winterwatten";
const info = { year: 2019, title, champion_label: "FC Nord", informed: true };
const rhythm = { title, every_years: 2, month: 1 };
const imported = { layout_id: other, layout_version: 2, item_ids: ["p1"] };
const side = { wins: 1, points: 15 };
const guard = { client_op_id: other, expect_version: 0 };
const claim = { ...guard, game_id: other, writer_gen: 1 };
const sign = { notice: 2, hide_name: false };
const sheet = { side: "home", kind: "correction", undoes_seq: 2, client_entry_id: other, after_seq: 2, writer_gen: 0 };
const slot = { start_time: "2027-01-02T10:00:00Z", end_time: "2027-01-02T12:00:00Z" };
const plan = { name: "Halle", sport: "watten", department_id: id,
  items: [{ kind: "place", id: "p1", name: "Tisch 1", x: 100, y: 100, w: 50, h: 60, r: 0 }] };
const search = { object_ids: [{ object_id: id, parent_object_id: other }], from_date: "2027-01-01", days: 28, start_local: "10:00", end_local: "12:00" };

type Data = Record<string, unknown>;
function route(action: K9ActionId | K10ActionId, operation: string, input: Data, method: string, path: string, body?: Data, query?: Data) {
  test(action + " " + operation, async () => {
    const sent: Data[] = [];
    const client = { request: async (req: Data) => { sent.push(req); return {}; } } as never;
    const raw = { club_id, operation, ...input };
    if (action.startsWith("cai.turnier.")) {
      const key = action as K9ActionId;
      await executeK9Operation(key, operation, schemas[key].input.parse(raw) as never, context, client);
      query = { club_id, ...(action === play ? { view: "player" } : {}), ...query };
      expect(defs[key].operations[operation]!.required_scopes).toEqual([method === "GET" ? "event.read" : "event.write"]);
    } else {
      const key = action as K10ActionId;
      await executeK10Operation(key, operation, forms[key].input.parse(raw) as never, context, client);
      const op = venues[key].operations[operation]!;
      expect(op.required_scopes).toEqual([key === availability ? "booking.read" : key === layout && method === "GET" ? "object.read" : "object.write"]);
      expect(op.execution_gate).toBe(method === "GET" || key === availability ? "inline" : "booking_confirmation");
      expect(op.backend_routes[0]!.purpose).toBe(op.risk_class === "read" ? "read" : "mutation");
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method, path });
    expect(sent[0]!.query).toEqual(query);
    expect(sent[0]!.body).toEqual(body);
  });
}

const settings = { title, sport: "football", slug: "cup", appearance: "sport", visibility: "members" };
route(series, "create", settings, "POST", "/v2/series", { club_id, ...settings });
route(series, "history_list", { series_id: id }, "GET", "/v2/series/" + id + "/history");
route(series, "history_add", { series_id: id, ...info }, "POST", "/v2/series/" + id + "/history", info);
route(series, "history_update", { history_id: id, version: 1, changes: { story: null } }, "PATCH", "/v2/history/" + id, { version: 1, story: null });
route(series, "history_delete", { history_id: id }, "DELETE", "/v2/history/" + id);
route(tracks, "list", { series_id: id }, "GET", "/v2/series/" + id + "/tracks");
route(tracks, "list_club", { suggest_until: "2027-01-01" }, "GET", "/v2/tracks", undefined, { suggest_until: "2027-01-01" });
route(tracks, "create", { series_id: id, ...rhythm }, "POST", "/v2/series/" + id + "/tracks", rhythm);
route(tracks, "update", { track_id: id, version: 2, changes: { every_years: null } }, "PATCH", "/v2/tracks/" + id, { version: 2, every_years: null });
route(tracks, "delete", { track_id: id }, "DELETE", "/v2/tracks/" + id);
const copy = { title, series_id: id, track: rhythm, copy_from: other, request_key: id, places: [{ name: "A" }], registration: { open: true } };
route(edition, "create", copy, "POST", "/v2/tournaments", { ...copy, club_id, settings: {}, is_public: false });
const changes = { age_class: "adults", confirm_adults: true, track_id: null };
route(edition, "update", { ...tournament, changes }, "PATCH", base, changes);
route(edition, "delete", { ...tournament, confirm: true }, "DELETE", base, { confirm: true });
route(control, "readiness", tournament, "GET", base + "/readiness");
route(control, "draw_preview", { ...tournament, seed: 0 }, "GET", base + "/draw-preview", undefined, { seed: "0" });
const start = { seed: 0, expect_fingerprint: "sha256:" + "a".repeat(64) };
route(control, "start", { ...tournament, ...start }, "POST", base + "/start", start);
route(places, "list", tournament, "GET", base + "/places");
route(places, "create", { ...tournament, places: copy.places }, "POST", base + "/places", { places: copy.places });
route(places, "from_layout", { ...tournament, ...imported }, "POST", base + "/places/from-layout", imported);
route(places, "unlink_layout", tournament, "DELETE", base + "/layout");
route(places, "update", { place_id: id, version: 3, changes: { name: "B" } }, "PATCH", "/v2/places/" + id, { version: 3, name: "B" });
route(places, "reorder", { ...tournament, place_ids: [id] }, "PUT", base + "/places/order", { place_ids: [id] });
route(places, "block", { place_id: id, reason: "Regen" }, "POST", "/v2/places/" + id + "/block", { reason: "Regen" });
route(places, "unblock", { place_id: id }, "POST", "/v2/places/" + id + "/unblock");
route(places, "delete", { place_id: id }, "DELETE", "/v2/places/" + id);
route(places, "move", { ...tournament, game_id: id, to_place_id: other }, "POST", base + "/moves", { game_id: id, to_place_id: other });
route("cai.turnier.04.entries", "update", { ...tournament, entry_id: other, changes: { informed: true, notice: 2 } }, "PATCH", base + "/entries/" + other, { informed: true, notice: 2 });
const registration = { as: "solo", display_name: "Gast", ...sign };
route("cai.turnier.11.registration", "register", { ...tournament, ...registration }, "POST", base + "/register", registration);
const accept = { display_name: "Gast", token: "x".repeat(24), ...sign };
route("cai.turnier.11.registration", "accept", accept, "POST", "/v2/invites/accept", accept);
for (const [action, op] of [["cai.turnier.10.scoresheet", "entry"], [play, "sheet_entry"]] as const)
  route(action, op, { scoresheet_id: id, ...sheet }, "POST", "/v2/scoresheets/" + id + "/entries", sheet);
route("cai.turnier.08.result", "table_confirm", { ...tournament, table_no: 2, ...claim }, "POST", base + "/tables/2/confirm", claim);
route("cai.turnier.08.result", "set", { game_id: id, ...guard, home: side, away: side }, "PUT", "/v2/games/" + id + "/result", { ...guard, home: side, away: side, confirm: false });
route("cai.turnier.04.entries", "add", { ...tournament, entries: [{ name: "Team" }], informed: true, notice: 2 }, "POST", base + "/entries", { entries: [{ name: "Team", members: [] }], informed: true, notice: 2 });
route(series, "update", { series_id: id, version: 3, changes: { ranking_order: "wins" } }, "PATCH", "/v2/series/" + id, { version: 3, ranking_order: "wins" });
route(play, "claim", { game_id: id, takeover: true }, "POST", "/v2/games/" + id + "/claim", { takeover: true });
route(play, "match_dispute", { match_id: id, ...guard }, "POST", "/v2/matches/" + id + "/dispute", guard);
route("cai.turnier.15.matches", "confirm", { match_id: id, ...guard }, "POST", "/v2/matches/" + id + "/confirm", guard);
for (const op of ["claim", "release", "set", "confirm", "dispute"]) {
  const values = { ...claim, ...(op === "set" ? { home: side, away: side } : {}) };
  route(play, "table_" + op, { ...tournament, table_no: 1, ...values }, op === "set" ? "PUT" : "POST", base + "/tables/1/" + (op === "set" ? "result" : op), values);
}
const scope = { series_id: id, track_id: other, scope: "track" };
route(view, "rankings", scope, "GET", "/v2/view/rankings", undefined, scope);
route(view, "chronicle", { series_id: id, competition: "main" }, "GET", "/v2/view/series/" + id + "/chronicle", undefined, { competition: "main" });
const refs = { a: id + ":1", b: id + ":2" };
route(view, "head_to_head", { series_id: id, ...refs }, "GET", "/v2/view/series/" + id + "/head-to-head", undefined, refs);
route(view, "club_tournaments", { limit: 1 }, "GET", "/v2/view/clubs/" + club_id + "/tournaments", undefined, { limit: "1" });
route(view, "rankings_objection", { object: true }, "PUT", "/v2/view/players/me/rankings-objection", { object: true });
route(layout, "list", { sport: "watten" }, "GET", "/object-layouts/club/" + club_id, undefined, { sport: "watten" });
route(layout, "show", { layout_id: id }, "GET", "/object-layouts/" + id);
route(layout, "create", plan, "POST", "/object-layouts/", { club_id, ...plan });
route(layout, "update", { layout_id: id, version: 1, ...plan }, "PUT", "/object-layouts/" + id, { club_id, version: 1, ...plan });
route(layout, "delete", { layout_id: id, version: 1 }, "DELETE", "/object-layouts/" + id, undefined, { version: "1" });
route(blocks, "list", { object_id: id }, "GET", "/object-blocks/club/" + club_id, undefined, { object_id: id });
route(blocks, "create", { object_id: id, reason: "rain" }, "POST", "/object-blocks/", { club_id, object_id: id, reason: "rain" });
route(blocks, "lift", { block_id: id }, "POST", "/object-blocks/" + id + "/lift");
route(availability, "check", { object_ids: [id], ...slot }, "POST", "/object-availability", { club_id, object_ids: [id], ...slot });
route(availability, "search", search, "POST", "/object-availability/search", { club_id, ...search });

test("changes on new actions require confirmation while availability never writes", () => {
  for (const action of [tracks, places, layout, blocks, availability] as const) {
    for (const op of Object.values({ ...defs, ...venues }[action].operations)) {
      if (op.risk_class !== "read") expect(op.risk_class).toBe("critical_write");
    }
  }
});

test("show reviewed conflict messages without echoing private input", () => {
  const reason = (detail: string) => (publicToolError({ ...context, request_id: other, surface: "cli" }, "https://example.invalid",
    createConnectorError({ code: "CONFLICT", message: "private", request_id: other, retryable: false, detail }), "write")
    .structuredContent as { detail?: string }).detail;
  expect(reason("game_changed (t2_status: confirmed)")).toContain("Spiel");
  expect(reason("layout_version_conflict")).toContain("Anlage");
  expect(reason("history_invalid (t2_reason: informed)")).toContain("informiert");
  expect(reason("writer_changed")).toContain("Schreibrecht");
});

test("public results preserve labels and exclude administrative data", () => {
  const fields = { state: "outside_rules", approval_required: false, object_id: id, busy: [slot], rule: { kind: "granularity", detail: "15min" } };
  const expected = { ...slot, checked_at: slot.start_time, objects: [fields] };
  expect(forms[availability].output.parse({ ...expected, objects: [{ ...fields, busy: [{ ...slot, title: "hidden", user_id: id }] }] })).toEqual(expected);
  expect(forms[availability].output.parse({ date: null })).toEqual({ date: null });
  const result = { ...plan, id, club_id, version: 3, updated_at: slot.start_time };
  expect(forms[layout].output.parse({ ...result, created_by: other })).toEqual(result);
  expect(schemas[view].output.parse({ ...refs, editions: ["2023", "2024"], a_won: 3, history_ids: [id] })).toEqual({ ...refs, editions: ["2023", "2024"], a_won: 3 });
  const preset = { title, description: null, schema: [{ key: "walkover_score", default: [[6, 0], [6, 0]], advanced: true }] };
  expect(schemas["cai.turnier.01.presets"].output.parse({ presets: [preset] })).toEqual({ presets: [preset] });
  const check = { key: "places", ok: false, blocking: true, need: 2, free: 1 };
  expect(schemas[control].output.parse({ ready: false, checks: [check] })).toEqual({ ready: false, checks: [check] });
  expect(schemas[places].output.parse({ places: [{ busy_game: id, created_by: other }] })).toEqual({ places: [{ busy_game: id }] });
});

test("management, results, object and booking rights stay distinct", () => {
  for (const op of [defs[series].operations.history_list, defs[control].operations.readiness, defs[control].operations.draw_preview, defs["cai.turnier.04.entries"].operations.update])
    expect(op!.permission_policy.any_of).toContain("manage_tournaments");
  for (const op of ["move", "block", "unblock"]) expect(defs[places].operations[op]!.permission_policy.any_of).toContain("manage_tournament_results");
  for (const op of [defs[series].operations.history_delete, defs[tracks].operations.delete, defs[places].operations.delete])
    expect(op!.execution_gate).toBe("agenda_confirmation");
  expect([...venues[blocks].operations.create!.permission_policy.any_of].sort()).toEqual(["confirm_object_bookings", "manage_objects"]);
  expect(venues[layout].operations.update!.permission_policy.any_of).toContain("manage_objects");
});

test("reject ambiguous targets, missing evidence and unsafe bounds", () => {
  const bad: [K9ActionId | K10ActionId, string, Data][] = [
    [tracks, "create", { series_id: id, title, every_years: 3 }], [edition, "create", { ...copy, track_id: id }],
    [series, "history_add", { series_id: id, ...info, informed: false }], [view, "rankings", { ...scope, scope: "series" }],
    [places, "move", { ...tournament, game_id: id, match_id: id, to_place_id: other }],
    [play, "table_confirm", { ...tournament, table_no: 1, ...guard }], [play, "sheet_entry", { ...sheet, scoresheet_id: id, kind: "game" }],
    [layout, "create", { ...plan, items: [...plan.items, ...plan.items] }], [blocks, "create", { object_id: id, reason: "rain", created_by: other }],
    [availability, "search", { ...search, days: 29 }], [availability, "check", { ...slot, object_ids: [id, id] }],
  ];
  for (const [action, operation, fields] of bad)
    expect({ ...schemas, ...forms }[action].input.safeParse({ club_id, operation, ...fields }).success).toBe(false);
});

test("keep public labels, versions and counters, strip private and unrecognised data", () => {
  const evidence = { notice: 2, at: slot.start_time, via: "management" };
  const entry = { members: [{ name: "Team", informed: { ...evidence, user_id: id } }] };
  expect(schemas["cai.turnier.04.entries"].output.parse(entry)).toEqual({ members: [{ name: "Team", informed: evidence }] });
  expect(schemas["cai.turnier.11.registration"].output.parse({ entry })).toEqual({ entry: { members: [{ name: "Team" }] } });
  const row = { rank: 1, label: "Team A", ref: refs.a };
  expect(schemas[view].output.parse({ items: [{ ...row, user_id: id }], history: [info] })).toEqual({ items: [row] });
  expect(schemas[view].output.parse({ honor_roll: [{ winners: [{ label: "Start 1", members: [] }] }] })).toEqual({ honor_roll: [{ winners: [{ label: "Start 1" }] }] });
  expect(schemas[play].output.parse({ writer_gen: 0, result_version: 1, replayed: true, writer_id: id })).toEqual({ writer_gen: 0, result_version: 1, replayed: true });
  expect(schemas[tracks].output.parse({ tracks: [{ suggestion: { date: "2027-01-01", created_by: id } }] })).toEqual({ tracks: [{ suggestion: { date: "2027-01-01" } }] });
  expect(forms[blocks].output.parse([{ id, object_id: other, ...slot, reason: "rain", created_by: other }])).toEqual([{ id, object_id: other, ...slot, reason: "rain" }]);
});
