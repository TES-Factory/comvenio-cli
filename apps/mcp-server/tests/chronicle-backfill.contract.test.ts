import { describe, expect, test } from "bun:test";

import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import { K7_ACTION_HANDLERS } from "../src/tools/identity-club-member-team-role/handlers.ts";

const clubId = "11111111-1111-4111-8111-111111111111";

type Handler = NonNullable<(typeof K7_ACTION_HANDLERS)["cai.chronicle.01.backfill"]>;
type Args = Parameters<Handler>;

describe("Chronicle backfill over the CLI (cai.chronicle.01.backfill, task ee9703ef)", () => {
  test("posts to the admin route of the user-service and is a confirmed write", () => {
    const definition = K7_ACTION_DEFINITIONS["cai.chronicle.01.backfill"];
    expect(definition.backend_routes).toHaveLength(1);
    expect(definition.backend_routes[0]).toMatchObject({ method: "POST", service: "user", normalized_path_template: "/chronicle/admin/backfill" });
    expect(definition.risk_class).toBe("critical_write");
    expect(definition.confirmation).toBe("required");
    expect(definition.required_scopes).toEqual(["admin.write"]);
    expect(definition.publication_state).toBe("implemented");
  });

  test("sends no body: the user-service decides who may start it (MasterAdmin)", async () => {
    const requests: Record<string, unknown>[] = [];
    const client = { request: async (request: Record<string, unknown>) => { requests.push(request); return { status: "ok" }; } } as unknown as Args[2];
    const input = K7_ACTION_SCHEMAS["cai.chronicle.01.backfill"].input.parse({ club_id: clubId }) as Args[0];
    await K7_ACTION_HANDLERS["cai.chronicle.01.backfill"]!(input, { surface: "cli", club_id: clubId } as Args[1], client);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: "POST", service: "user", path: "/chronicle/admin/backfill" });
    expect(requests[0]!.body).toBeUndefined();
  });

  test("input takes only the club of the sign-in", () => {
    expect(() => K7_ACTION_SCHEMAS["cai.chronicle.01.backfill"].input.parse({ club_id: clubId, user_id: clubId })).toThrow();
  });

  test("output keeps the counts and drops anything else", () => {
    const out = K7_ACTION_SCHEMAS["cai.chronicle.01.backfill"].output.parse({
      status: "ok", members: 12, created: 30, failed: 0, users: 9, user_ids: ["x"],
    }) as Record<string, unknown>;
    expect(out).toEqual({ status: "ok", members: 12, created: 30, failed: 0, users: 9 });
  });

  test("output keeps the corrections of a second run", () => {
    const out = K7_ACTION_SCHEMAS["cai.chronicle.01.backfill"].output.parse({
      status: "ok", members: 83, created: 4, updated: 61, failed: 0, users: 40,
    }) as Record<string, unknown>;
    expect(out.updated).toBe(61);
  });
});
