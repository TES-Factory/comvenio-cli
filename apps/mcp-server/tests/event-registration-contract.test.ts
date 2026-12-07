// Registrations must send what the event-service accepts (EventAttendeeRegistrationCreate,
// -Update, -AdminAdjust) and must not hand out guests' contact data unmasked.
// Before 2026-12-06: add sent participant_count/external_name/external_email, which the
// service dropped silently (every registration counted 1 person, without name); adjust
// sent participant_count/reason and always ended in 422; contact_name/_email/_phone of
// registrations came back unmasked while external_name/_email were masked.
import { expect, test } from "bun:test";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { redactEventPlanValue } from "../src/tools/event-plan/privacy.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const action = "cai.event.20.registration_list_add_stats_show_update_adjust_delete_aggregate" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const reg = "33333333-3333-4333-8333-333333333333";
const schema = K8_ACTION_SCHEMAS[action].input;

async function run(operation: string, raw: Record<string, unknown>) {
  const input = schema.parse({ club_id: club, operation, ...raw }) as Args[2];
  const requests: any[] = [];
// The generic club check reads the event first (older event actions, handover 2026-12-07).
  const client = { request: async (request: any) => { requests.push(request); if (request.method === "GET" && /^\/events\/[0-9a-f-]{36}$/u.test(request.path)) return { id: event, club_id: club }; return { id: reg }; } } as unknown as Args[4];
  await executeK8Operation(action, operation, input, { club_id: club, request_id: "synthetic" } as Args[3], client);
  return requests.filter((request) => !(request.method === "GET" && /^\/events\/[0-9a-f-]{36}$/u.test(request.path)))[0];
}

test("add sends attendee_count and the contact fields of the service", async () => {
  const request = await run("add", { event_id: event, registration: { attendee_count: 3, contact_name: "Anna", contact_email: "anna@example.org", notes: "ab 18 Uhr" } });
  expect(request).toMatchObject({ method: "POST", path: `/events/${event}/attendee-registrations`, body: { attendee_count: 3, contact_name: "Anna", contact_email: "anna@example.org", notes: "ab 18 Uhr" } });
});

test("update can cancel with the service's status values", async () => {
  const request = await run("update", { registration_id: reg, changes: { status: "CANCELLED" } });
  expect(request).toMatchObject({ method: "PATCH", path: `/event-attendee-registrations/${reg}`, body: { status: "CANCELLED" } });
});

test("adjust sends admin_adjustment_count and admin_adjustment_reason", async () => {
  const request = await run("adjust", { registration_id: reg, participant_count: 12, reason: "Helfer ohne Anmeldung" });
  expect(request).toMatchObject({ method: "PATCH", path: `/event-attendee-registrations/${reg}/admin-adjust`, body: { admin_adjustment_count: 12, admin_adjustment_reason: "Helfer ohne Anmeldung" } });
});

for (const bad of [{ participant_count: 3 }, { external_name: "Anna" }, { member_id: reg }, { status: "maybe" }]) {
  test(`fields the service does not take are refused ${JSON.stringify(bad)}`, () => {
    expect(() => schema.parse({ club_id: club, operation: "update", registration_id: reg, changes: bad })).toThrow();
  });
}

test("guests' contact data of a registration comes back masked", () => {
  const out = redactEventPlanValue({ id: reg, attendee_count: 2, contact_name: "Anna Beispiel", contact_email: "anna@example.org", contact_phone: "+49 170 1234567" }) as Record<string, unknown>;
  expect(out).not.toHaveProperty("contact_name");
  expect(out).not.toHaveProperty("contact_email");
  expect(out).not.toHaveProperty("contact_phone");
  expect(out.contact_email_masked).toBe("a***@e***.org");
  expect(out.contact_phone_masked).toBe("***4567");
  expect(out.attendee_count).toBe(2);
});
