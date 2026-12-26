// Booking a place has to send what the event-service reads (EventResourceLinkBulkAddRequest and
// …BulkSetRequest: `targets`). `add` sent the place itself, the service took that for an empty list and
// answered 201: "completed", and nothing was booked (seen on DEV on 2026-12-26). `set` sent a bare list: 422.
import { expect, test } from "bun:test";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const room = "44444444-4444-4444-8444-444444444444";
const link = "55555555-5555-4555-8555-555555555555";
const places = "cai.event.15.resource_list_add_set_remove_link_show_link_update_link_delete_usage_u" as const;

async function run(operation: string, raw: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[places].input.parse({ club_id: club, operation, ...raw }) as Args[2];
  const requests: any[] = [];
  const client = { request: async (request: any) => { 
    if (request.method === "GET") return { id: event, club_id: club };  // whose event it is, asked before
    requests.push(request);
    return [{ id: link }];
  } } as unknown as Args[4];
  await executeK8Operation(places as Args[0], operation, input, { club_id: club, request_id: "synthetic" } as Args[3], client);
  return requests;
}

const parses = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[places].input.safeParse({ club_id: club, ...raw }).success;

test("add sends the place in the list the service reads", async () => {
  const [request] = await run("add", { event_id: event, resource: { target_type: "room", target_id: room, event_area_id: area } });
  expect(request).toMatchObject({ method: "POST", path: `/events/${event}/resources` });
  expect(request.body).toEqual({ targets: [{ target_type: "room", target_id: room, event_area_id: area }] });
});

test("set sends every place in the same list, also none", async () => {
  const resources = [{ target_type: "room", target_id: room }, { target_type: "building", target_id: area }];
  const [request] = await run("set", { event_id: event, resources });
  expect(request).toMatchObject({ method: "PUT", path: `/events/${event}/resources`, body: { targets: resources } });
  expect((await run("set", { event_id: event, resources: [] }))[0].body).toEqual({ targets: [] });
});

test("the use of a place is asked with the name the service reads for the status", async () => {
  const requests: any[] = [];
  const input = K8_ACTION_SCHEMAS[places].input.parse({ club_id: club, operation: "usage", target_type: "room", target_id: room, status: "draft",
    range: { from: "2027-05-01", to: "2027-05-02" } }) as Args[2];
  await executeK8Operation(places as Args[0], "usage", input, { club_id: club, request_id: "synthetic" } as Args[3],
    { request: async (request: any) => { requests.push(request); return []; } } as unknown as Args[4]);
  expect(requests[0].query).toMatchObject({ target_type: "room", target_id: room, statuses: "draft" });
  expect(requests[0].query.status).toBeUndefined();
});

test("replacing every place is critical like removing one", () => {
  const risk = (name: string) => K8_ACTION_DEFINITIONS[places].operations[name]?.risk_class;
  expect(risk("set")).toBe("critical_write");
  expect(risk("add")).toBe("reversible_write");
});

test("a link is changed with kind and id only", async () => {
  const [request] = await run("link_update", { link_id: link, changes: { target_id: room } });
  expect(request).toMatchObject({ method: "PATCH", path: `/event-resource-links/${link}`, body: { target_id: room } });
  expect(parses({ operation: "link_update", link_id: link, changes: {} })).toBe(false);
  expect(parses({ operation: "link_update", link_id: link, changes: { event_area_id: area } })).toBe(false);
});

for (const extra of [{ quantity: 2 }, { notes: "Bestuhlung" }]) {
  test(`what the service never stored is refused: ${Object.keys(extra)[0]}`, () => {
    expect(parses({ operation: "add", event_id: event, resource: { target_type: "object", target_id: room, ...extra } })).toBe(false);
  });
}

test("only the kinds of place the service knows", () => {
  expect(parses({ operation: "add", event_id: event, resource: { target_type: "hall", target_id: room } })).toBe(false);
});
