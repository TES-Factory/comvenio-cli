// Program reorder and contacts must send what the event-service accepts
// (EventProgramItemReorder, EventContactCreate/Update). Before 2026-12-06 reorder sent
// {item_ids} and contact add sent phone_number/is_public without club_id/area_id:
// both always ended in 422 (Event-Hub check on DEV, 2026-12-06).
import { expect, test } from "bun:test";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const a = "44444444-4444-4444-8444-444444444444";
const b = "55555555-5555-4555-8555-555555555555";
const contact = "66666666-6666-4666-8666-666666666666";

async function run(action: keyof typeof K8_ACTION_SCHEMAS, operation: string, raw: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, operation, ...raw }) as Args[2];
  const requests: any[] = [];
  const client = { request: async (request: unknown) => { requests.push(request); if ((request as { method?: string; path?: string }).method === "GET" && (request as { path?: string }).path === `/events/${event}`) return { id: event, club_id: club }; return { id: contact }; } } as unknown as Args[4];
  await executeK8Operation(action as Args[0], operation, input, { club_id: club, request_id: "synthetic" } as Args[3], client);
  // The generic club check reads the event first; the tests look at the write.
  return requests.filter((request) => request.method !== "GET" || request.path !== `/events/${event}`);
}

const program = "cai.event.13.program_list_add_update_delete_reorder" as const;
const contacts = "cai.event.14.contact_list_add_update_delete" as const;

test("reorder sends items with id and sort_order in the given order", async () => {
  const [request] = await run(program, "reorder", { event_id: event, item_ids: [b, a] });
  expect(request).toMatchObject({ method: "PUT", path: `/events/${event}/program-items/reorder`, body: { items: [{ id: b, sort_order: 10 }, { id: a, sort_order: 20 }] } });
});

test("contact add sends club_id, area_id, phone and visibility", async () => {
  const [request] = await run(contacts, "add", { event_id: event, contact: { area_id: area, name: "Max", role: "Technik", phone: "+49 1", visibility: "public" } });
  expect(request).toMatchObject({ method: "POST", path: `/events/${event}/contacts`, body: { club_id: club, area_id: area, name: "Max", role: "Technik", phone: "+49 1", visibility: "public" } });
});

test("contact add without area_id is refused before any call", () => {
  expect(() => K8_ACTION_SCHEMAS[contacts].input.parse({ club_id: club, operation: "add", event_id: event, contact: { name: "Max" } })).toThrow();
});

test("contact update sends the backend field names", async () => {
  const [request] = await run(contacts, "update", { contact_id: contact, changes: { phone: "+49 2", visibility: "admin" } });
  expect(request).toMatchObject({ method: "PATCH", path: `/events/contacts/${contact}`, body: { phone: "+49 2", visibility: "admin" } });
});

for (const bad of [{ phone_number: "+49" }, { is_public: true }, { club_id: event }, { visibility: "everyone" }]) {
  test(`contact fields the backend does not know are refused ${JSON.stringify(bad)}`, () => {
    expect(() => K8_ACTION_SCHEMAS[contacts].input.parse({ club_id: club, operation: "update", contact_id: contact, changes: bad })).toThrow();
  });
}
