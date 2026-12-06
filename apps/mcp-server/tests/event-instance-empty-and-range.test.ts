// Event Hub check on DEV, 2026-12-06:
// - previous/next of the first or last series instance and theme_show without a theme
//   came back as NOT_FOUND although nothing was wrong; they answer null now.
// - compare called /events/{id}/compare/{other}, a path the event-service never had
//   (always NOT_FOUND); the service compares with the previous instance (/series-compare).
// - a list over more than 366 days ended in UNKNOWN_ERROR (thrown after validation).
import { expect, test } from "bun:test";
import { createConnectorError } from "@comvenio/connector-contracts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const instance = "cai.event.26.instance_previous_next_compare_clone_next" as const;
const design = "cai.event.22.design_theme_and_asset_workflows" as const;

function notFound(detail: string) {
  return createConnectorError({ code: "NOT_FOUND", message: "abgelehnt", request_id: "synthetic", retryable: false, detail });
}

async function run(action: typeof instance | typeof design, operation: string, raw: Record<string, unknown>, answer: () => unknown) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, operation, ...raw }) as Args[2];
  const requests: any[] = [];
  const client = { request: async (request: unknown) => { requests.push(request); return answer(); } } as unknown as Args[4];
  const result = await executeK8Operation(action, operation, input, { club_id: club, request_id: "synthetic" } as Args[3], client);
  return { result, request: requests[0] };
}

for (const [operation, detail] of [["previous", "No previous instance in series"], ["next", "No next instance in series"]] as const) {
  test(`${operation} without a neighbour is null`, async () => {
    const { result } = await run(instance, operation, { event_id: event }, () => { throw notFound(detail); });
    expect(result).toBeNull();
  });
}

test("a missing event stays NOT_FOUND", async () => {
  await expect(run(instance, "previous", { event_id: event }, () => { throw notFound("Event not found"); })).rejects.toMatchObject({ code: "NOT_FOUND" });
});

test("theme_show without a theme is null", async () => {
  const { result } = await run(design, "theme_show", { event_id: event }, () => { throw notFound("No design theme configured"); });
  expect(result).toBeNull();
});

test("compare asks the service's series comparison", async () => {
  const { request } = await run(instance, "compare", { event_id: event }, () => ({ has_previous: false }));
  expect(request).toMatchObject({ method: "GET", path: `/events/${event}/series-compare` });
});

test("a list over more than 366 days is refused with a reason", () => {
  const parsed = K8_ACTION_SCHEMAS["cai.event.01.list"].input.safeParse({ club_id: club, range: { from: "2026-01-01", to: "2027-12-31" } });
  expect(parsed.success).toBe(false);
  expect(JSON.stringify(parsed.error?.issues)).toContain("366 Tage");
  expect(K8_ACTION_SCHEMAS["cai.event.01.list"].input.safeParse({ club_id: club, range: { from: "2026-01-01", to: "2027-01-01" } }).success).toBe(true);
});
