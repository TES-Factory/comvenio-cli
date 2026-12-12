// Area leads and area notes must send what the event-service accepts (EventAreaLeadCreate/Update,
// EventAreaNoteCreate/Update). Before 2026-12-11 lead add sent only {member_id, role} without
// club_id and event_area_id: every add ended in 422 VALIDATION_FAILED (simulation on DEV,
// POST /events/areas/<id>/leads 422). The service calls the label `title`; `role` stays an alias.
// Notes have no is_public in the service (it was dropped silently), and the note update is a PUT
// that needs the content.
import { expect, test } from "bun:test";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const area = "33333333-3333-4333-8333-333333333333";
const member = "44444444-4444-4444-8444-444444444444";
const lead = "55555555-5555-4555-8555-555555555555";
const note = "66666666-6666-4666-8666-666666666666";

const leads = "cai.event.11.lead_list_add_update_delete" as const;
const notes = "cai.event.12.area_note_list_add_update_delete" as const;

async function run(action: keyof typeof K8_ACTION_SCHEMAS, operation: string, raw: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, operation, ...raw }) as Args[2];
  const requests: any[] = [];
  const client = { request: async (request: unknown) => { requests.push(request); return { id: lead }; } } as unknown as Args[4];
  await executeK8Operation(action as Args[0], operation, input, { club_id: club, request_id: "synthetic" } as Args[3], client);
  return requests;
}

const parses = (action: keyof typeof K8_ACTION_SCHEMAS, raw: Record<string, unknown>) =>
  K8_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw }).success;

test("lead add sends club_id, event_area_id and member_id", async () => {
  const [request] = await run(leads, "add", { area_id: area, lead: { member_id: member } });
  expect(request).toMatchObject({ method: "POST", path: `/events/areas/${area}/leads`, body: { club_id: club, event_area_id: area, member_id: member } });
});

test("lead add sends title and is_default under the service's names", async () => {
  const [request] = await run(leads, "add", { area_id: area, lead: { member_id: member, title: "Bereichsleitung", is_default: true } });
  expect(request.body).toEqual({ club_id: club, event_area_id: area, member_id: member, title: "Bereichsleitung", is_default: true });
});

test("lead add maps the old name role to title", async () => {
  const [request] = await run(leads, "add", { area_id: area, lead: { member_id: member, role: "Bereichsleitung" } });
  expect(request.body).toEqual({ club_id: club, event_area_id: area, member_id: member, title: "Bereichsleitung" });
});

test("lead add refuses title and role together", () => {
  expect(parses(leads, { operation: "add", area_id: area, lead: { member_id: member, title: "A", role: "B" } })).toBe(false);
});

test("lead add refuses a club or area of its own in the lead", () => {
  expect(parses(leads, { operation: "add", area_id: area, lead: { member_id: member, club_id: club } })).toBe(false);
  expect(parses(leads, { operation: "add", area_id: area, lead: { member_id: member, event_area_id: area } })).toBe(false);
});

test("lead update sends title and is_default", async () => {
  const [request] = await run(leads, "update", { lead_id: lead, changes: { title: "Kasse", is_default: false } });
  expect(request).toMatchObject({ method: "PATCH", path: `/events/areas/leads/${lead}`, body: { title: "Kasse", is_default: false } });
});

test("lead update maps role to title", async () => {
  const [request] = await run(leads, "update", { lead_id: lead, changes: { role: "Kasse" } });
  expect(request.body).toEqual({ title: "Kasse" });
});

for (const bad of [{ member_id: member }, {}, { title: "A", role: "B" }]) {
  test(`lead update refuses what the service ignores ${JSON.stringify(bad)}`, () => {
    expect(parses(leads, { operation: "update", lead_id: lead, changes: bad })).toBe(false);
  });
}

test("note add sends only the content", async () => {
  const [request] = await run(notes, "add", { area_id: area, note: { content: "Strom geprüft" } });
  expect(request).toMatchObject({ method: "POST", path: `/events/areas/${area}/notes` });
  expect(request.body).toEqual({ content: "Strom geprüft" });
});

test("note add refuses is_public, which the service does not know", () => {
  expect(parses(notes, { operation: "add", area_id: area, note: { content: "x", is_public: true } })).toBe(false);
});

test("note update sends the content with PUT", async () => {
  const [request] = await run(notes, "update", { note_id: note, changes: { content: "neu" } });
  expect(request).toMatchObject({ method: "PUT", path: `/events/areas/notes/${note}`, body: { content: "neu" } });
});

test("note update without content is refused before any call", () => {
  expect(parses(notes, { operation: "update", note_id: note, changes: {} })).toBe(false);
});

// `action show` lists the nested fields of an object that describe themselves; the required member of a
// lead must be one of them (found in the DEV run W8: the show text hid the mandatory lead.member_id).
test("action show names the required lead.member_id of lead add", async () => {
  const { z } = await import("zod");
  const { inputVariants, formatActionDescription } = await import("../../../src/commands/action-output.ts");
  const inputSchema = z.toJSONSchema(K8_ACTION_SCHEMAS[leads].input);
  const add = inputVariants(inputSchema).find((variant) => variant.operation === "add")!;
  const lead = add.fields.find((field) => field.name === "lead")!;
  expect(lead.nested?.find((inner) => inner.name === "lead.member_id")).toMatchObject({ type: "string", required: true });
  expect(formatActionDescription(leads, { name: "x", title: "Leitung", inputSchema } as never)).toContain("lead.member_id (string, Pflicht)");
});
