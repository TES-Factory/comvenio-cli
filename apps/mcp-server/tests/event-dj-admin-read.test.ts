// Vertrag event-dj-admin-read v1 (Tom 2026-12-06): settings and requests of cai.event.24
// read the manager paths of the event-service. The public paths answered NOT_FOUND for a
// draft, a non-public event or one without public_dj (Event-Hub-Prüfung DEV 2026-12-06).
import { expect, test } from "bun:test";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const action = "cai.event.24.dj_settings_and_request_workflows" as const;

for (const operation of ["settings", "requests"] as const) {
  test(`${operation} reads the manager path`, async () => {
    const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, operation, event_id: event }) as Args[2];
    const requests: any[] = [];
    const client = { request: async (r: unknown) => { requests.push(r); return { enabled: false }; } } as unknown as Args[4];
    await executeK8Operation(action, operation, input, { club_id: club, request_id: "synthetic" } as Args[3], client);
    expect(requests[0]).toMatchObject({ method: "GET", path: `/events/${event}/dj/${operation}` });
    const definition = K8_ACTION_DEFINITIONS[action].operations[operation]!;
    expect(definition.backend_routes[0]!.normalized_path_template).toBe(`/events/{event_id}/dj/${operation}`);
    expect(definition.permission_policy.all_of).toEqual(["manage_events"]);
  });
}
