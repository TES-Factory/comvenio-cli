// clone_next called POST /events/{id}/clone-next, a route the event-service never had
// (always NOT_FOUND until 2026-12-06). The next edition comes from the yearly series:
// POST /event-series/{series_id}/materialize-next (Tom 2026-12-06: build it via the series).
import { expect, test } from "bun:test";
import { executeK8Operation, oneYearLater } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const series = "33333333-3333-4333-8333-333333333333";
const action = "cai.event.26.instance_previous_next_compare_clone_next" as const;

async function run(raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, operation: "clone_next", ...raw }) as Args[2];
  const requests: any[] = [];
  const client = {
    request: async (request: any) => {
      requests.push(request);
      return answers[`${request.method} ${request.path}`] ?? { id: "44444444-4444-4444-8444-444444444444" };
    },
  } as unknown as Args[4];
  const result = await executeK8Operation(action, "clone_next", input, { club_id: club, request_id: "synthetic" } as Args[3], client);
  return { result, requests };
}

const yearly = {
  [`GET /events/${event}`]: { id: event, club_id: club, series_id: series, start_time: "2026-07-18T14:00:00Z" },
  [`GET /event-series/${series}`]: { id: series, series_type: "YEARLY_TEMPLATE" },
};

test("the next edition comes from the yearly series, one year later by default", async () => {
  const { requests } = await run({ event_id: event }, yearly);
  expect(requests.at(-1)).toMatchObject({ method: "POST", path: `/event-series/${series}/materialize-next`, body: { start_time: "2027-07-18T14:00:00.000Z" } });
});

test("a given start time is used", async () => {
  const { requests } = await run({ event_id: event, start_time: "2027-07-24T14:00:00Z" }, yearly);
  expect(requests.at(-1)).toMatchObject({ body: { start_time: "2027-07-24T14:00:00Z" } });
});

test("an event without a yearly series is refused with the reviewed reason and nothing is written", async () => {
  const answers = { [`GET /events/${event}`]: { id: event, club_id: club, series_id: null, start_time: "2026-07-18T14:00:00Z" } };
  let requests: any[] = [];
  await expect((async () => { ({ requests } = await run({ event_id: event }, answers)); })()).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "event_not_in_yearly_series" });
  expect(requests.some((r) => r.method !== "GET")).toBe(false);
});

test("a recurring (not yearly) series is refused too", async () => {
  const answers = { ...yearly, [`GET /event-series/${series}`]: { id: series, series_type: "RECURRING" } };
  await expect(run({ event_id: event }, answers)).rejects.toMatchObject({ detail: "event_not_in_yearly_series" });
});

test("29 February moves to 28 February", () => {
  expect(oneYearLater("2028-02-29T10:00:00Z")).toBe("2029-02-28T10:00:00.000Z");
});

test("the catalogue names the routes clone_next and compare really use", () => {
  const ops = K8_ACTION_DEFINITIONS[action].operations;
  expect(ops.clone_next!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`)).toEqual([
    "GET /events/{event_id}", "GET /event-series/{series_id}", "POST /event-series/{series_id}/materialize-next"]);
  expect(ops.compare!.backend_routes[0]!.normalized_path_template).toBe("/events/{event_id}/series-compare");
});
