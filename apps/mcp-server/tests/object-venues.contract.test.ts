import { describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";
import recorded from "./fixtures/object-venues.json" with { type: "json" };
import { K10_ACTION_DEFINITIONS as definitions } from "../src/tools/booking-object-task/definitions.ts";
import { K10_ACTION_SCHEMAS as schemas } from "../src/tools/booking-object-task/schemas.ts";
import { createK10ToolSets } from "../src/tools/booking-object-task/tool-sets.ts";
import type { K10ActionId } from "../src/tools/booking-object-task/types.ts";
import { answering, lost, readOf, recordedConnector, type Answer, type Kit, type Recordings, type Row } from "./support/recorded.ts";
import { throughRuntime } from "./support/runtime.ts";

// Plans of a site, blocks and free times (contract objekt-anlage v1). The answers were given by the object-service
// itself; names and clubs are invented.

const answers = recorded as unknown as Recordings;
const HOME = "00000000-0000-4000-8000-00000000c001", DEPARTMENT = "00000000-0000-4000-8000-00000000d001";
const UNKNOWN = "00000000-0000-4000-8000-0000000000ff";
const layouts = "cai.object.10.layout_list_show_create_update_delete", blocks = "cai.object.11.block_list_create_lift", free = "cai.booking.13.availability_check_search";
type Action = typeof layouts | typeof blocks | typeof free;

const kit: Kit<K10ActionId> = {
  definitions, scopes: ["object.read", "object.write", "booking.read"],
  tool: (dependencies) => {
    const sets = createK10ToolSets(dependencies as Parameters<typeof createK10ToolSets>[0]);
    return { execute: (request) => (request.action_id === free ? sets.booking : sets.object).execute(request) };
  },
};
const connector = (service: (string | Answer)[], permissions: Record<string, boolean> = { manage_objects: true }) => recordedConnector<K10ActionId>(answers, HOME, service, permissions, kit);
const body = (name: string) => answers[name]!.body as Row;
/** The input of a recorded call: its body or query, without the club of the sign-in. */
const input = (name: string, operation: string, more: Row = {}) => {
  const { club_id: _club, ...rest } = (answers[name]!.request ?? answers[name]!.query) as Row;
  return { operation, ...rest, ...more } as Row;
};

const PLAN = String(body("layout_create").id), HALL = String(body("layout_create_hall").id);
const COURT1 = String(body("object_court1").id), COURT2 = String(answers.block_fixed!.request!.object_id), OPEN = String(body("block_open").id);
/** What the preview reads of an object; the service says much more, also bookings with their titles. */
const court = (id: string, name: string, more: Row = {}) => readOf({ ...answers.object_court1!, query: {} }, `/objects/${id}`, { ...body("object_court1"), id, name, ...more });
const gone = (path: string): Answer => ({ service: "object", method: "GET", path, query: {}, request: null, status: 404, body: { detail: "Object not found" } });

/** recording of the accepted write, action, input, what the preview reads, what the person must see, what may not stand there. */
const WRITES: [string, Action, Row, (string | Answer)[], string[], string[]?][] = [
  ["layout_create", layouts, input("layout_create", "create"), [],
    ["Anlagenplan „Tennisanlage Wiesenegg“ (Tennis) anlegen", "2 Spielflächen: Platz 1, Platz 2", "1 Orientierungspunkt", "2 Spielflächen sind mit Buchungsobjekten verbunden", "Alle Mitglieder"]],
  ["layout_create_hall", layouts, input("layout_create_hall", "create"), [], ["Anlagenplan „Gaststube“ (Watten) anlegen", "Tisch 1, Tisch 2", "Gebäude"], ["Orientierungspunkt", "Buchungsobjekt"]],
  ["layout_update", layouts, input("layout_update", "update", { layout_id: PLAN }), ["layout_show"],
    ["Anlagenplan „Tennisanlage Wiesenegg“ ändern", "neuer Name „Tennisanlage Süd“", "neu: Platz 3", "entfernt: Platz 2", "umbenannt: Platz 1 in Centercourt", "Turniere behalten"], ["verschoben"]],
  ["layout_delete", layouts, { operation: "delete", layout_id: HALL, version: 1 }, [readOf(answers.layout_create_hall!, `/object-layouts/${HALL}`)],
    ["Anlagenplan „Gaststube“ mit 2 Spielflächen löschen", "Buchungsobjekte, Buchungen und Sperren bleiben", "nicht rückgängig"]],
  ["block_open", blocks, input("block_open", "create"), [court(COURT1, "Platz 1")],
    ["„Platz 1“ sperren", "Grund: Regen", "ab 05.05.2035, 14:00 Uhr, bis die Sperre aufgehoben wird", "Neue Buchungen", "Bestehende Buchungen", "bleiben"], ["Privat"]],
  ["block_fixed", blocks, input("block_fixed", "create"), [court(COURT2, "Platz 2")],
    ["„Platz 2“ sperren", "Grund: Wartung", "von 06.05.2035, 08:00 Uhr, bis 06.05.2035, 12:00 Uhr"]],
  ["block_now", blocks, input("block_now", "create"), [court(String(answers.block_now!.request!.object_id), "Platz 3")], ["ab sofort", "Grund: Sonstiges"]],
  ["block_lift", blocks, { operation: "lift", block_id: OPEN }, ["blocks", court(COURT1, "Platz 1")],
    ["Sperre von „Platz 1“ aufheben", "Regen", "ab 05.05.2035, 14:00 Uhr", "wieder buchen"]],
];

/** The blocks of the club, and more of the same object. */
const blocksWith = (...more: Row[]) => readOf(answers.blocks!, answers.blocks!.path, [...(answers.blocks!.body as unknown as Row[]), ...more] as unknown as Row);
/** What was promised before the second step and does not hold any more: another block, another name. */
const OVERTAKEN: [string, Action, Row, (string | Answer)[], Answer[], string][] = [
  ["block_lift", blocks, { operation: "lift", block_id: OPEN }, ["blocks", court(COURT1, "Platz 1")],
    [blocksWith({ ...body("block_open"), id: UNKNOWN }), court(COURT1, "Platz 1")], "Für dieses Objekt bleibt noch 1 andere Sperre."],
  ["block_open", blocks, input("block_open", "create"), [court(COURT1, "Platz 1")], [court(COURT1, "Festwiese")], "„Festwiese“ sperren"],
  ["layout_delete", layouts, { operation: "delete", layout_id: HALL, version: 1 }, [readOf(answers.layout_create_hall!, `/object-layouts/${HALL}`)],
    [readOf(answers.layout_create_hall!, `/object-layouts/${HALL}`, { ...body("layout_create_hall"), name: "Festsaal" })], "Anlagenplan „Festsaal“"],
];

const READS: [string, Action, Row][] = [
  ["layouts_empty", layouts, { operation: "list" }],
  ["layouts", layouts, { operation: "list" }],
  ["layouts_tennis", layouts, { operation: "list", sport: "tennis" }],
  ["layout_show", layouts, { operation: "show", layout_id: PLAN }],
  ["blocks", blocks, { operation: "list" }],
  ["blocks_filtered", blocks, input("blocks_filtered", "list")],
  ["available", free, input("available", "check")],
  ["available_grid", free, input("available_grid", "check")],
  ["available_blocked", free, input("available_blocked", "check")],
  ["free_day", free, input("free_day", "search")],
  ["no_free_day", free, input("no_free_day", "search")],
];

test.each(OVERTAKEN)("%s: a confirmation holds only for the sentence that was read", async (name, action, order, before, after, sentence) => {
  const reads = before.map((entry) => ({ ...(typeof entry === "string" ? answers[entry]! : entry) }));
  const { preview, refusal, call, writes } = connector([name, ...reads]);
  const { confirmation } = await preview(action, order);
  after.forEach((entry, at) => Object.assign(reads[at]!, entry));
  expect((await refusal(action, { ...order, confirmation })).code).toBe("CONFIRMATION_MISMATCH");
  expect(writes()).toHaveLength(0);
  const again = await preview(action, order);
  expect(again.summary).toContain(sentence);
  await call(action, { ...order, confirmation: again.confirmation });
  expect(writes()).toHaveLength(1);
});

describe("plans of a site, blocks and free times", () => {
  test("rights, scope, risk and effect of every operation", () => {
    const rows = ([layouts, blocks, free] as Action[]).flatMap((action) => Object.values(definitions[action].operations).map((operation) => [
      action.split(".").slice(1, 3).join("."), operation.operation, operation.required_scopes.join(" "), operation.risk_class, operation.execution_gate, operation.permission_policy.any_of.join(" ")]));
    const [manage, block] = ["object_manage manage_objects", "confirm_object_bookings manage_objects"];
    expect(rows).toEqual([
      ["object.10", "list", "object.read", "read", "inline", ""],
      ["object.10", "show", "object.read", "read", "inline", ""],
      ["object.10", "create", "object.write", "critical_write", "booking_confirmation", manage],
      ["object.10", "update", "object.write", "critical_write", "booking_confirmation", manage],
      ["object.10", "delete", "object.write", "critical_write", "booking_confirmation", manage],
      ["object.11", "list", "object.write", "read", "inline", ""],
      ["object.11", "create", "object.write", "critical_write", "booking_confirmation", block],
      ["object.11", "lift", "object.write", "critical_write", "booking_confirmation", block],
      ["booking.13", "check", "booking.read", "read", "inline", ""],
      ["booking.13", "search", "booking.read", "read", "inline", ""],
    ]);
    // A question in the body is no write: nothing may treat it as one.
    for (const operation of Object.values(definitions[free].operations)) expect(operation.backend_routes).toEqual([expect.objectContaining({ method: "POST", purpose: "read" })]);
  });

  test("the bodies of the contract pass, everything beside them is refused before the network", () => {
    const parses = (action: Action, value: Row) => schemas[action].input.safeParse({ club_id: HOME, ...value }).success;
    for (const [, action, order] of [...WRITES, ...READS]) expect(parses(action, order)).toBe(true);
    const plan = input("layout_create", "create"), [first, second, entrance] = plan.items as Row[];
    const items = (...list: Row[]) => ({ ...plan, items: list });
    expect(parses(layouts, items(first!, { ...second!, name: "platz 1" }))).toBe(true); // the service tells these names apart
    expect(parses(layouts, items(first!, { ...second!, name: "Platz 1" }))).toBe(false);
    expect(parses(layouts, items(first!, { ...second!, id: "p1" }))).toBe(false);
    expect(parses(layouts, items(first!, { ...second!, object_id: first!.object_id! }))).toBe(false);
    expect(parses(layouts, items(entrance!))).toBe(false); // no place at all
    expect(parses(layouts, items({ ...first!, r: 45 }))).toBe(false);
    expect(parses(layouts, items({ ...first!, w: 5 }))).toBe(false);
    expect(parses(layouts, items(...Array.from({ length: 61 }, (_, at) => ({ ...first!, id: `p${at}`, name: `Platz ${at}`, object_id: null }))))).toBe(false);
    expect(parses(layouts, { ...plan, building_id: UNKNOWN, room_id: UNKNOWN })).toBe(false);
    expect(parses(layouts, { ...plan, name: "x".repeat(37) })).toBe(false);
    expect(parses(layouts, { ...input("layout_create", "update"), layout_id: PLAN })).toBe(false); // the version it was read in
    expect(parses(layouts, { operation: "delete", layout_id: PLAN })).toBe(false);
    const block = { operation: "create", object_id: COURT1, reason: "rain" };
    expect(parses(blocks, block)).toBe(true);
    expect(parses(blocks, { ...block, reason: "Huber hat den Platz ruiniert" })).toBe(false); // no free text
    expect(parses(blocks, { ...block, start_time: "2035-05-05T14:00:00Z", end_time: "2035-05-05T14:00:00Z" })).toBe(false);
    expect(parses(blocks, { ...block, start_time: "2035-05-05T14:00:00" })).toBe(false); // a time has its zone
    const time = input("available", "check");
    expect(parses(free, { ...time, object_ids: [] })).toBe(false);
    expect(parses(free, { ...time, object_ids: [COURT1, { object_id: COURT1 }] })).toBe(false);
    expect(parses(free, { ...time, end_time: "2035-05-07T15:00:00+02:00" })).toBe(false); // more than a day
    expect(parses(free, input("free_day", "search", { days: 29 }))).toBe(false);
    expect(parses(free, input("free_day", "search", { end_local: "13:00" }))).toBe(false);
  });

  test.each(READS)("%s reaches its route and keeps every field", async (name, action, order) => {
    const { call, sent } = connector([name], {}); // every member of the club
    const { result, status } = await call(action, order);
    expect(status).toBe("completed");
    const { method, path, request, query } = answers[name]!;
    expect(sent).toEqual([{ service: "object", method, path, query: query as Record<string, string>, body: request }]);
    expect(lost(answers[name]!.body, result)).toEqual([]);
  });

  test.each(WRITES)("%s is written as recorded, only after its preview", async (name, action, order, reads, seen, hidden = []) => {
    const { confirmed } = connector([name, ...reads]);
    const { summary, effects, write, result } = await confirmed(action, order);
    for (const part of seen) expect(summary).toContain(part);
    for (const part of hidden) expect(summary).not.toContain(part);
    const { method, path, request, query } = answers[name]!;
    expect(write).toEqual({ service: "object", method, path, query: Object.fromEntries(Object.entries(query).map(([key, value]) => [key, String(value)])), body: name === "block_lift" ? null : request });
    expect(lost(order.operation === "delete" ? { deleted: true, id: HALL } : answers[name]!.body, result)).toEqual([]);
    expect(effects.some((effect) => effect.type === "destructive_change")).toBe(order.operation === "delete");
  });

  test.each(WRITES)("%s: through the whole runtime the person reads that sentence, not a general one", async (_name, action, order, reads, seen) => {
    const first = await throughRuntime(HOME, action, order, answering(answers, reads));
    expect(first.isError ? first : null).toBe(null);
    for (const part of seen) expect(first.structuredContent.data.preview.safe_summary).toContain(part);
  });

  test.each(READS)("%s: through the whole runtime the answer keeps every field", async (name, action, order) => {
    const answer = await throughRuntime(HOME, action, order, answering(answers, [name]));
    expect(answer.isError ? answer : null).toBe(null);
    expect(lost(answers[name]!.body, answer.structuredContent.result)).toEqual([]);
  });

  test("a plan goes back as show gave it, without the state of its objects", async () => {
    const { club_id: _club, id: _id, updated_at: _at, ...plan } = body("layout_show");
    const { preview, call, writes } = connector(["layout_show", { ...answers.layout_update!, body: body("layout_show") }]);
    const order = { operation: "update", layout_id: PLAN, ...plan } as Row;
    const { summary, confirmation } = await preview(layouts, order);
    expect(summary).toContain("Es ändert sich nichts, nur die Nummer der Fassung.");
    await call(layouts, { ...order, confirmation });
    expect(JSON.stringify(writes()[0]!.body)).not.toContain("object_state");
  });

  test("the preview counts what moves and names no more than fits", async () => {
    const plan = input("layout_create", "create"), [first, second, entrance] = plan.items as Row[];
    const { preview } = connector(["layout_show"]);
    const moved = await preview(layouts, { ...plan, operation: "update", layout_id: PLAN, version: 1, items: [{ ...first!, x: 210 }, { ...second!, object_id: null }, { ...entrance!, r: 180 }] });
    expect(moved.summary).toContain("2 Elemente verschoben oder in der Größe geändert");
    expect(moved.summary).toContain("1 Spielfläche mit anderem oder ohne Buchungsobjekt");
    const many = Array.from({ length: 60 }, (_, at) => ({ id: `n${at}`, kind: "place", name: `Biergartentisch Nr. ${at + 1}`, x: 60 + (at % 10) * 95, y: 40 + Math.floor(at / 10) * 95, w: 60, h: 40, r: 0 }));
    const big = await connector([]).preview(layouts, { ...plan, items: many });
    expect(big.summary).toContain("60 Spielflächen: Biergartentisch Nr. 1, ");
    expect(big.summary).toMatch(/und \d+ weitere/u);
  });

  test("a preview that no longer holds is refused before the write", async () => {
    const { refusal, writes } = connector(["layout_changed", "blocks", court(COURT1, "Platz 1", { club_id: UNKNOWN }), gone(`/objects/${UNKNOWN}`)]);
    const stale = await refusal(layouts, input("layout_version", "update", { layout_id: PLAN }));
    expect(stale).toMatchObject({ code: "CONFLICT", detail: "Der Anlagenplan hat inzwischen eine andere Fassung, aktuell ist Fassung 2. Lies ihn neu (show) und trage die Änderung dort ein." });
    expect(await refusal(blocks, { operation: "lift", block_id: UNKNOWN })).toMatchObject({
      code: "NOT_FOUND", detail: "Diese Sperre gibt es beim eigenen Verein nicht, oder sie ist schon aufgehoben oder vorbei. Die laufenden und kommenden Sperren zeigt cai.object.11 (list)." });
    // An object of another club reads like one that does not exist.
    for (const object_id of [COURT1, UNKNOWN]) {
      expect(await refusal(blocks, { operation: "create", object_id, reason: "rain" })).toMatchObject({
        code: "NOT_FOUND", detail: "Dieses Buchungsobjekt gibt es beim eigenen Verein nicht. Die Objekte zeigt cai.object.01.list." });
    }
    expect(writes()).toHaveLength(0);
  });

  test("a plan of another club is never read out nor deleted", async () => {
    const foreign = readOf(answers.layout_show!, `/object-layouts/${PLAN}`, { ...body("layout_show"), club_id: UNKNOWN });
    const { refusal, writes } = connector([foreign]);
    expect((await refusal(layouts, { operation: "show", layout_id: PLAN })).code).toBe("TENANT_MISMATCH");
    expect((await refusal(layouts, { operation: "delete", layout_id: PLAN, version: 1 })).code).toBe("NOT_FOUND");
    expect(writes()).toHaveLength(0);
  });

  const REFUSED: [string, Action, Row, (string | Answer)[], string, string][] = [
    ["layout_name", layouts, input("layout_name", "create"), [], "CONFLICT", "Einen Anlagenplan mit diesem Namen gibt es im Verein schon. Nimm einen anderen, etwa mit dem Ort."],
    ["layout_overlap", layouts, input("layout_overlap", "create"), [], "VALIDATION_FAILED",
      "Der Anlagenplan wurde nicht gespeichert: Element p4 liegt nicht ganz auf der Fläche von 1000 × 600; Element p1 überschneidet sich mit einem anderen; das Buchungsobjekt von Element p5 gibt es beim eigenen Verein nicht."],
    ["layout_version", layouts, input("layout_version", "update", { layout_id: PLAN }), ["layout_show"], "CONFLICT", "aktuell ist Fassung 2"],
    ["layout_delete_version", layouts, { operation: "delete", layout_id: HALL, version: 9 }, [readOf(answers.layout_create_hall!, `/object-layouts/${HALL}`, { ...body("layout_create_hall"), version: 9 })], "CONFLICT", "aktuell ist Fassung 1"],
    ["layout_forbidden", layouts, input("layout_forbidden", "create"), [], "PERMISSION_DENIED", "manage_objects"],
    ["block_lifted", blocks, { operation: "lift", block_id: OPEN }, ["blocks", court(COURT1, "Platz 1")], "CONFLICT", "Diese Sperre ist schon aufgehoben."],
    ["block_limit", blocks, input("block_limit", "create"), [court(COURT2, "Platz 2")], "CONFLICT", "schon 10 Sperren"],
    ["block_invalid", blocks, input("block_invalid", "create"), [court(COURT1, "Platz 1")], "VALIDATION_FAILED", "Das Ende der Sperre liegt nach ihrem Beginn"],
    ["block_forbidden", blocks, input("block_forbidden", "create"), [court(COURT1, "Platz 1")], "PERMISSION_DENIED", "confirm_object_bookings"],
  ];
  test.each(REFUSED)("%s names the reason in a German sentence", async (name, action, order, reads, code, sentence) => {
    const { preview, refusal } = connector([name, ...reads]);
    const { confirmation } = await preview(action, order);
    const shown = await refusal(action, { ...order, confirmation });
    expect(shown.code).toBe(code);
    expect(shown.detail).toContain(sentence);
  });

  test("a plan with many faults names six and counts the rest, never a text of the service", async () => {
    const faults = (errors: JsonValue[]): Answer => ({ ...answers.layout_overlap!, request: null, body: { detail: { code: "LAYOUT_INVALID", message: "Huber", errors } } });
    const order = input("layout_create", "create");
    const seen = async (answer: Answer) => {
      const { preview, refusal } = connector([answer]);
      const { confirmation } = await preview(layouts, order);
      return (await refusal(layouts, { ...order, confirmation })).detail;
    };
    const many = await seen(faults(Array.from({ length: 9 }, (_, at) => ({ rule: "outside_canvas", item_id: `platzplatzplatz${at}` }))));
    expect(many.match(/liegt nicht ganz/gu)).toHaveLength(6);
    expect(many).toEndWith("; dazu 3 weitere Fehler.");
    expect(await seen(faults([{ rule: "no_place", item_id: null }, { rule: "Huber wohnt hier", item_id: "p1" }, { rule: "surface", item_id: "Huber wohnt hier" }])))
      .toBe("Der Anlagenplan wurde nicht gespeichert: es fehlt eine Spielfläche; die Angabe surface passt nicht.");
    expect(await seen(faults([]))).toBe("Der Anlagenplan wurde nicht gespeichert: Seine Angaben passen nicht.");
  });

  test("reading: an unknown plan and a question the service does not take", async () => {
    const { refusal } = connector(["layout_unknown", { ...answers.available_invalid!, request: null }]);
    expect(await refusal(layouts, { operation: "show", layout_id: String(answers.layout_unknown!.path.split("/").at(-1)) })).toMatchObject({
      code: "NOT_FOUND", detail: "Diesen Anlagenplan gibt es beim eigenen Verein nicht. Die Anlagenpläne zeigt cai.object.10 (list)." });
    expect(await refusal(free, input("available", "check"))).toMatchObject({ code: "VALIDATION_FAILED", detail: expect.stringContaining("höchstens 24 Stunden") });
  });

  test("whoever only plays may neither plan nor block; who confirms bookings may block", async () => {
    const block = input("block_open", "create"), plan = input("layout_create", "create");
    const player = connector([], { view_objects: true });
    expect((await player.refusal(layouts, plan)).code).toBe("PERMISSION_DENIED");
    expect((await player.refusal(blocks, block)).code).toBe("PERMISSION_DENIED");
    const desk = connector([court(COURT1, "Platz 1")], { confirm_object_bookings: true });
    expect((await desk.refusal(layouts, plan)).code).toBe("PERMISSION_DENIED");
    expect((await desk.preview(blocks, block)).summary).toContain("Platz 1");
  });

  test("no answer says who booked, what for or who blocked", () => {
    const secret: Row = { title: "Privat", comment: "Privat", created_by: UNKNOWN, booking_club_id: UNKNOWN };
    const out = (action: Action, value: JsonValue) => JSON.stringify(schemas[action].output.parse(value));
    const answer = structuredClone(body("available")) as { objects: Row[] };
    for (const row of answer.objects) Object.assign(row, secret);
    Object.assign((answer.objects[1]!.busy as Row[])[0]!, secret);
    expect(out(free, answer as unknown as JsonValue)).not.toMatch(/Privat|created_by|booking_club_id/u);
    expect(out(blocks, (answers.blocks!.body as Row[]).map((row) => ({ ...row, ...secret })) as JsonValue)).not.toMatch(/Privat|created_by/u);
    expect(DEPARTMENT).toBe(String(body("layout_show").department_id));
  });
});
