// Older event actions wrote on any event the person may manage, also one of another club than
// the selected one (handover 2026-12-07; the festival actions check it since #331). Every write
// on /events/{event_id}… now reads the event first and stops when it belongs to another club.
import { describe, expect, test } from "bun:test";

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
  "cai.event.31.festival_kinds_profile_template_apply/profile_set",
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

function client(eventClub: string) {
  const requests: { method: string; path: string }[] = [];
  const fake = {
    request: async (request: { method: string; path: string }) => {
      requests.push(request);
      if (request.method === "GET" && request.path === `/events/${event}`) return { id: event, club_id: eventClub };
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
