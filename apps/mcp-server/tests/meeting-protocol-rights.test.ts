// Meeting reads are shown to club members without a club permission; the meeting service decides per
// protocol (view right or invitation). Writes keep their club or meeting permissions.
import { describe, expect, test } from "bun:test";

import type { RequestContext } from "@comvenio/connector-contracts";
import { ToolVisibilityPolicy, type CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import { K9_ACTION_DEFINITIONS } from "../src/tools/meeting-tournament/definitions.ts";

const id = "11111111-1111-4111-8111-111111111111";
const context: RequestContext = {
  request_id: id, subject_id: id, club_id: id, oauth_grant_id: id,
  surface: "mcp", provider: "anthropic", department_id: null,
  scopes: ["club.read", "meeting.read", "meeting.write"], capability_version: "A".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
};
// A club member without any meeting permission in the club role.
const snapshot: CapabilitySnapshot = {
  subject_id: id, member_id: id, club_id: id, department_ids: [], permissions: {}, sources: [],
  capability_version: context.capability_version!, generated_at: "2026-01-01T00:00:00Z",
  observed_at: "2026-01-01T00:00:00Z", expires_at: "2026-01-01T01:00:00Z",
};
const visibility = new ToolVisibilityPolicy(() => new Date("2026-01-01T00:30:00Z"));

const meetingOperations = Object.values(K9_ACTION_DEFINITIONS)
  .flatMap((definition) => Object.values(definition.operations).map((operation) => ({ action: definition.action_id, operation })))
  .filter(({ operation }) => operation.backend_routes.every((route) => route.service === "meeting"));

function decide(operation: (typeof meetingOperations)[number]["operation"]) {
  return visibility.evaluate({
    tool: { tool_name: "meeting", is_public: false, required_scopes: [], permission_policy: operation.permission_policy },
    context, snapshot, catalog_contains_tool: true, provider_tool_updates: "dynamic",
  });
}

describe("meeting reads follow protocol rights, not club rights", () => {
  test("every meeting read is visible to a club member without a meeting permission", () => {
    const reads = meetingOperations.filter(({ operation }) => operation.backend_routes.every((route) => route.method === "GET"));
    expect(reads.length).toBeGreaterThanOrEqual(22);
    for (const { action, operation } of reads) expect([action, operation.operation, decide(operation).authorized]).toEqual([action, operation.operation, true]);
  });

  test("every meeting write still needs a named permission", () => {
    const writes = meetingOperations.filter(({ operation }) => operation.backend_routes.some((route) => route.method !== "GET"));
    expect(writes.length).toBeGreaterThan(0);
    for (const { action, operation } of writes) {
      expect(operation.permission_policy.any_of.length).toBeGreaterThan(0);
      expect([action, operation.operation, decide(operation).authorized]).toEqual([action, operation.operation, false]);
    }
  });
});
