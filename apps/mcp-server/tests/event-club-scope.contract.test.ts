// Older event actions wrote on any event the person may manage, also one of another club than
// the selected one (handover 2026-12-07; the festival actions check it since #331). Every write
// on /events/{event_id}… now reads the event first and stops when it belongs to another club.
import { describe, expect, test } from "bun:test";

import { createConnectorError } from "@comvenio/connector-contracts";

import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const event = "22222222-2222-4222-8222-222222222222";

// Writes that bind themselves differently: the guest side reads its own row (mine) instead of the
// host's event, and an upload runs as a job with its own binding.
const OWN_BINDING = new Set([
  "cai.event.22.design_theme_and_asset_workflows/asset_upload",
  "cai.event.29.guest_club_list_invite_resend_update_cancel_respond/respond",
  "cai.event.29.guest_club_list_invite_resend_update_cancel_respond/withdraw",
  // guest-clubs v6 § 2.3: a view code of the guest club's own page; event-calls-complete.contract.test.ts proves the binding.
  "cai.event.29.guest_club_list_invite_resend_update_cancel_respond/revoke_own_view_code",
  "cai.event.32.meal_get_set_orders_summary_export_order/order",
]);

test("every write on an event of the event-service declares the event read as preflight", () => {
  const missing: string[] = [];
  for (const [actionId, definition] of Object.entries(K8_ACTION_DEFINITIONS)) {
    for (const [name, operation] of Object.entries(definition.operations)) {
      if (operation.risk_class === "read") continue;
      const write = operation.backend_routes.find((route) => route.purpose === "mutation");
      if (!write || write.service !== "event" || !write.normalized_path_template.startsWith("/events/{event_id}")) continue;
      if (OWN_BINDING.has(`${actionId}/${name}`)) continue;
      const preflight = operation.backend_routes.some((route) => route.method === "GET" && route.purpose === "preflight" && route.normalized_path_template === "/events/{event_id}");
      if (!preflight) missing.push(`${actionId}/${name}`);
    }
  }
  expect(missing).toEqual([]);
});

// Writes that name the host's event in the body or under another path (codex Altbefunde
// 2026-12-07, finding 2). club_self_join is left out on purpose: it names another club's event.
const HOST_WRITES = [
  "cai.event.09.area_list_add_show_update_delete_bulk_copy/add",
  "cai.event.09.area_list_add_show_update_delete_bulk_copy/bulk",
  "cai.event.10.assignment_list_add_remove_clear/add",
  "cai.event.17.tag_category_and_assignment_workflows/assign",
  "cai.event.17.tag_category_and_assignment_workflows/clear",
  "cai.event.19.invitation_and_club_invitation_workflows/member_add_groups",
  "cai.event.19.invitation_and_club_invitation_workflows/member_add_departments",
  "cai.event.19.invitation_and_club_invitation_workflows/member_add_org_groups",
  "cai.event.19.invitation_and_club_invitation_workflows/club_add",
  "cai.event.19.invitation_and_club_invitation_workflows/club_external",
  "cai.event.28.menu_list_assign_unassign/assign",
];

test("writes that name the host's event outside the path declare the event read as preflight", () => {
  const missing = HOST_WRITES.filter((key) => {
    const [actionId, name] = key.split("/") as [keyof typeof K8_ACTION_DEFINITIONS, string];
    return !K8_ACTION_DEFINITIONS[actionId].operations[name]!.backend_routes.some((route) => route.method === "GET" && route.purpose === "preflight" && route.normalized_path_template === "/events/{event_id}");
  });
  expect(missing).toEqual([]);
});

function client(eventClub: string) {
  const requests: { method: string; path: string }[] = [];
  const fake = {
    request: async (request: { method: string; path: string }) => {
      requests.push(request);
      if (request.method === "GET" && request.path === `/events/${event}`) return { id: event, club_id: eventClub, series_id: event, start_time: "2026-07-04T10:00:00+02:00" };
      if (request.method === "GET" && request.path === `/event-series/${event}`) return { id: event, series_type: "YEARLY_TEMPLATE" };
      return { id: event };
    },
  } as unknown as Args[4];
  return { fake, requests };
}

const CASES: Array<[keyof typeof K8_ACTION_SCHEMAS, string, Record<string, unknown>]> = [
  ["cai.event.04.update", "update", { event_id: event, changes: { title: "Sommerfest" } }],
  ["cai.event.05.publish", "publish", { event_id: event, make_public: false }],
  ["cai.event.06.delete", "delete", { event_id: event }],
  ["cai.event.13.program_list_add_update_delete_reorder", "reorder", { event_id: event, item_ids: [event] }],
  ["cai.event.29.guest_club_list_invite_resend_update_cancel_respond", "resend", { event_id: event, guest_club_id: event }],
  ["cai.event.07.template_list_create_clone_instantiate", "instantiate", { template_id: event, instance: { start_time: "2027-07-04T10:00:00+02:00", end_time: "2027-07-04T18:00:00+02:00" } }],
  ["cai.event.26.instance_previous_next_compare_clone_next", "clone_next", { event_id: event }],
  ["cai.event.09.area_list_add_show_update_delete_bulk_copy", "add", { event_id: event, area: { name: "Bar" } }],
  ["cai.event.17.tag_category_and_assignment_workflows", "clear", { event_id: event }],
  ["cai.event.19.invitation_and_club_invitation_workflows", "club_add", { event_id: event, invited_club_id: otherClub, invitation_type: "public" }],
  ["cai.event.19.invitation_and_club_invitation_workflows", "club_external", { event_id: event, external_email: "kontakt@example.com", external_club_name: "SV Beispiel" }],
  ["cai.event.28.menu_list_assign_unassign", "assign", { event_id: event, event_area_id: event, menu_id: event }],
];

// Single-operation actions take no operation field; operations behind a confirmation take the
// proof, which in the runtime only the server adds.
function inputFor(actionId: keyof typeof K8_ACTION_SCHEMAS, operation: string, raw: Record<string, unknown>) {
  const proof = { confirmation: { preview_id: event, confirmation_token: "t".repeat(40) } };
  for (const candidate of [{ club_id: club, operation, ...raw }, { club_id: club, operation, ...raw, ...proof }, { club_id: club, ...raw }, { club_id: club, ...raw, ...proof }]) {
    const parsed = K8_ACTION_SCHEMAS[actionId].input.safeParse(candidate);
    if (parsed.success) return parsed.data as Args[2];
  }
  throw new Error(`${actionId}/${operation}: no valid input`);
}

describe("a write on an event of another club is refused before anything is written", () => {
  for (const [actionId, operation, raw] of CASES) {
    test(`${actionId}/${operation}`, async () => {
      const { fake, requests } = client(otherClub);
      await expect(executeK8Operation(actionId as Args[0], operation, inputFor(actionId, operation, raw), { club_id: club, request_id: "synthetic" } as Args[3], fake)).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "event_not_in_club" });
      expect(requests.filter((request) => request.method !== "GET")).toEqual([]);
    });

    test(`${actionId}/${operation} on an event of the selected club goes through`, async () => {
      const { fake, requests } = client(club.toUpperCase());
      await executeK8Operation(actionId as Args[0], operation, inputFor(actionId, operation, raw), { club_id: club, request_id: "synthetic" } as Args[3], fake);
      expect(requests[0]).toMatchObject({ method: "GET", path: `/events/${event}` });
      expect(requests.filter((request) => request.method !== "GET").length).toBe(1);
    });
  }
});

// Contract event-write-club-guard v1 § 3.2 (stage A): a private event of another creator or a
// private template may be closed to the person although the write is allowed. When the refusal
// carries the guard mark of the event-service, the write goes out and the service decides by
// X-Expected-Club-Id; a service without the mark keeps the refusal.
type FakeRequest = { method: string; path: string; context: { request_id: string }; on_club_guard?: (guarded: boolean) => void };

function refusingRead(code: "PERMISSION_DENIED" | "NOT_FOUND" | "UPSTREAM_UNAVAILABLE", guarded: boolean) {
  const requests: FakeRequest[] = [];
  const fake = {
    request: async (request: FakeRequest) => {
      requests.push(request);
      if (request.method === "GET") {
        request.on_club_guard?.(guarded);
        throw createConnectorError({ code, message: "x", request_id: request.context.request_id, retryable: false });
      }
      return { id: event };
    },
  } as unknown as Args[4];
  return { fake, requests };
}

describe("an event the person may not read is left to a guarding event-service", () => {
  const cases: Array<[keyof typeof K8_ACTION_SCHEMAS, string, Record<string, unknown>]> = [
    ["cai.event.04.update", "update", { event_id: event, changes: { title: "Sommerfest" } }],
    ["cai.event.07.template_list_create_clone_instantiate", "instantiate", { template_id: event, instance: { start_time: "2027-07-04T10:00:00+02:00", end_time: "2027-07-04T18:00:00+02:00" } }],
  ];
  for (const code of ["PERMISSION_DENIED", "NOT_FOUND"] as const) {
    for (const [actionId, operation, raw] of cases) {
      test(`${actionId}/${operation} after ${code} with the guard mark writes`, async () => {
        const { fake, requests } = refusingRead(code, true);
        await executeK8Operation(actionId as Args[0], operation, inputFor(actionId, operation, raw), { club_id: club, request_id: "synthetic" } as Args[3], fake);
        expect(requests.filter((request) => request.method !== "GET").length).toBe(1);
      });

      test(`${actionId}/${operation} after ${code} without the guard mark stays refused`, async () => {
        const { fake, requests } = refusingRead(code, false);
        await expect(executeK8Operation(actionId as Args[0], operation, inputFor(actionId, operation, raw), { club_id: club, request_id: "synthetic" } as Args[3], fake)).rejects.toMatchObject({ code });
        expect(requests.filter((request) => request.method !== "GET")).toEqual([]);
      });
    }
  }

  test("a write to another service (menu assignment, supply) keeps the refusal despite the mark", async () => {
    const { fake, requests } = refusingRead("PERMISSION_DENIED", true);
    const actionId = "cai.event.28.menu_list_assign_unassign";
    await expect(executeK8Operation(actionId as Args[0], "assign", inputFor(actionId, "assign", { event_id: event, event_area_id: event, menu_id: event }), { club_id: club, request_id: "synthetic" } as Args[3], fake)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(requests.filter((request) => request.method !== "GET")).toEqual([]);
  });

  test("another failure of the read still stops the write, mark or not", async () => {
    const { fake, requests } = refusingRead("UPSTREAM_UNAVAILABLE", true);
    await expect(executeK8Operation("cai.event.04.update" as Args[0], "update", inputFor("cai.event.04.update", "update", { event_id: event, changes: { title: "x" } }), { club_id: club, request_id: "synthetic" } as Args[3], fake)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(requests.filter((request) => request.method !== "GET")).toEqual([]);
  });
});
