// A festival day (cai.event.27 create) without department_id: the event-service takes the
// EventCreate schema there, where department_id is required, so the documented call without it
// ended in a 422 (found 2026-12-09 on DEV with the seating test festival). The day belongs to the
// festival's department: the action takes it from the festival read it does anyway.
import { describe, expect, test } from "bun:test";

import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const festival = "22222222-2222-4222-8222-222222222222";
const festivalDepartment = "33333333-3333-4333-8333-333333333333";
const otherDepartment = "44444444-4444-4444-8444-444444444444";
const actionId = "cai.event.27.child_list_create_invitation_summary";

function client(parent: Record<string, unknown>) {
  const requests: { method: string; path: string; body?: unknown }[] = [];
  const fake = {
    request: async (request: { method: string; path: string; body?: unknown }) => {
      requests.push(request);
      if (request.method === "GET" && request.path === `/events/${festival}`) return { id: festival, club_id: club, ...parent };
      return { id: "55555555-5555-4555-8555-555555555555" };
    },
  } as unknown as Args[4];
  return { fake, requests };
}

function input(child: Record<string, unknown>) {
  return K8_ACTION_SCHEMAS[actionId].input.parse({
    club_id: club,
    operation: "create",
    event_id: festival,
    child: {
      title: "Samstag", event_type: "party", visibility_scope: "public", organizer_type: "member",
      start_time: "2027-06-19T16:00:00+02:00", end_time: "2027-06-20T01:00:00+02:00", ...child,
    },
  }) as Args[2];
}

const context = { club_id: club, request_id: "synthetic" } as Args[3];
const writes = (requests: { method: string }[]) => requests.filter((request) => request.method !== "GET");

describe("cai.event.27 create: the day takes the festival's department when none is given", () => {
  test("without department_id the POST carries the festival's department", async () => {
    const { fake, requests } = client({ department_id: festivalDepartment });
    await executeK8Operation(actionId, "create", input({}), context, fake);
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0]).toMatchObject({ method: "POST", path: `/events/${festival}/children`, body: { club_id: club, department_id: festivalDepartment } });
  });

  test("a given department_id is kept", async () => {
    const { fake, requests } = client({ department_id: festivalDepartment });
    await executeK8Operation(actionId, "create", input({ department_id: otherDepartment }), context, fake);
    expect(writes(requests)[0]).toMatchObject({ body: { department_id: otherDepartment } });
  });

  test("a festival without department and no department_id is refused before anything is written", async () => {
    const { fake, requests } = client({ department_id: null });
    await expect(executeK8Operation(actionId, "create", input({}), context, fake)).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "child_department_missing" });
    expect(writes(requests)).toEqual([]);
  });

  test("a festival of another club is still refused", async () => {
    const { fake, requests } = client({ club_id: "99999999-9999-4999-8999-999999999999", department_id: festivalDepartment });
    await expect(executeK8Operation(actionId, "create", input({}), context, fake)).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "event_not_in_club" });
    expect(writes(requests)).toEqual([]);
  });
});
