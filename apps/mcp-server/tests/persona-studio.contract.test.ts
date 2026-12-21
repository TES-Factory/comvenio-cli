import { describe, expect, test } from "bun:test";

import { createConnectorError } from "@comvenio/connector-contracts";

import { DEVELOPMENT_ONLY_ACTION_IDS, DEVELOPMENT_RELEASED_ACTION_IDS, availableIn } from "../src/domain-runtime.ts";
import { PERSONA_SERVICE_DETAIL_CODES } from "../src/development-only.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createK7ToolSets, K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";

// Contract dev-personas-kennwort v2 § E (Tom 2026-12-20, DEV only). Synthetic identifiers and values only.
const clubId = "11111111-1111-4111-8111-111111111111";
const targetClub = "22222222-2222-4222-8222-222222222222";
const userId = "33333333-3333-4333-8333-333333333333";
const otherUser = "55555555-5555-4555-8555-555555555555";
const IDS = ["cai.persona.07.birthdate", "cai.persona.08.club_join", "cai.persona.09.club_leave"] as const;
type Id = (typeof IDS)[number];

type Args = [unknown, unknown, unknown];

async function run(id: Id, raw: Record<string, unknown>, answer: unknown, subject = userId, kind: "handler" | "preparer" = "handler") {
  const module = await import("../src/tools/identity-club-member-team-role/handlers.ts");
  const fn = (kind === "handler" ? module.K7_ACTION_HANDLERS[id] : module.K7_CONFIRMATION_PREPARERS[id]) as unknown as ((...args: Args) => Promise<unknown>) | undefined;
  if (!fn) throw new Error(`Missing ${kind} ${id}`);
  const context = { club_id: clubId, subject_id: subject, request_id: "req-1" };
  const calls: Array<Record<string, unknown>> = [];
  const client = { request: async (request: Record<string, unknown>) => { calls.push(request); return answer; } };
  const parsed = K7_ACTION_SCHEMAS[id].input.parse(raw);
  try {
    return { calls, context, result: await fn(parsed, context, client), error: null as unknown };
  } catch (error) {
    return { calls, context, result: null, error };
  }
}

describe("cai.persona.07..09 (v2 § E Nr. 1)", () => {
  test("DEV only, not released, self actions with the classes of § E", () => {
    const expected: Record<Id, { risk: "read" | "reversible_write" | "critical_write"; method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string }> = {
      "cai.persona.07.birthdate": { risk: "reversible_write", method: "PUT", path: "/dev/personas/{user_id}/birthdate" },
      "cai.persona.08.club_join": { risk: "reversible_write", method: "POST", path: "/dev/personas/{user_id}/clubs" },
      "cai.persona.09.club_leave": { risk: "critical_write", method: "DELETE", path: "/dev/personas/{user_id}/clubs/{club_id}" },
    };
    for (const id of IDS) {
      const definition = K7_ACTION_DEFINITIONS[id];
      expect(DEVELOPMENT_ONLY_ACTION_IDS.has(id)).toBe(true);
      expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(id)).toBe(false);
      expect(availableIn(id, "production")).toBe(false);
      expect(availableIn(id, "development")).toBe(true);
      expect(definition.domain).toBe("persona");
      expect(definition.risk_class).toBe(expected[id].risk);
      expect(definition.required_scopes).toEqual(["club.write"]);
      expect(definition.permission_policy).toMatchObject({ all_of: [], any_of: [], owner_or_self_allowed: true, department_scope: "optional" });
      expect(definition.backend_routes).toEqual([
        { route_id: null, method: expected[id].method, service: "auth", normalized_path_template: expected[id].path, purpose: "mutation" },
      ]);
    }
  });

  test("inputs: user_id with birthdate (day or null) or target_club_id; nothing else", () => {
    const birth = K7_ACTION_SCHEMAS["cai.persona.07.birthdate"].input;
    expect(birth.parse({ club_id: clubId, user_id: userId, birthdate: "2010-01-01" })).toEqual({ club_id: clubId, user_id: userId, birthdate: "2010-01-01" });
    expect(birth.parse({ club_id: clubId, user_id: userId, birthdate: null })).toMatchObject({ birthdate: null });
    for (const bad of ["2010-01-01T00:00:00Z", "01.01.2010", "2010-1-1", ""]) {
      expect(birth.safeParse({ club_id: clubId, user_id: userId, birthdate: bad }).success).toBe(false);
    }
    expect(birth.safeParse({ club_id: clubId, user_id: userId }).success).toBe(false);
    for (const id of ["cai.persona.08.club_join", "cai.persona.09.club_leave"] as const) {
      const schema = K7_ACTION_SCHEMAS[id].input;
      expect(schema.safeParse({ club_id: clubId, user_id: userId, target_club_id: targetClub }).success).toBe(true);
      expect(schema.safeParse({ club_id: clubId, user_id: userId }).success).toBe(false);
      expect(schema.safeParse({ club_id: clubId, user_id: userId, target_club_id: "x" }).success).toBe(false);
      expect(schema.safeParse({ club_id: clubId, user_id: userId, target_club_id: targetClub, member_id: "m" }).success).toBe(false);
    }
  });

  test("07: the body is exactly {birthdate}, also for null; the result names no day (v2.1 § 2.15)", async () => {
    const set = await run("cai.persona.07.birthdate", { club_id: clubId, user_id: userId, birthdate: "2010-02-28" }, { user_id: userId, birthdate: "2010-02-28" });
    expect(set.calls).toEqual([{ method: "PUT", service: "auth", path: `/dev/personas/${userId}/birthdate`, context: set.context, body: { birthdate: "2010-02-28" } }]);
    expect(K7_ACTION_SCHEMAS["cai.persona.07.birthdate"].output.parse(set.result)).toEqual({ user_id: userId, birthdate_set: true });
    expect(JSON.stringify(set.result)).not.toContain("2010-02-28");
    const cleared = await run("cai.persona.07.birthdate", { club_id: clubId, user_id: userId, birthdate: null }, { user_id: userId, birthdate: null });
    expect(cleared.calls[0]).toMatchObject({ body: { birthdate: null } });
    expect(K7_ACTION_SCHEMAS["cai.persona.07.birthdate"].output.parse(cleared.result)).toEqual({ user_id: userId, birthdate_set: false });
    // The old form with the day does not pass the output schema.
    expect(K7_ACTION_SCHEMAS["cai.persona.07.birthdate"].output.safeParse({ user_id: userId, birthdate_set: true, birthdate: "2010-02-28" }).success).toBe(false);
  });

  test("08 and 09: the grant club and target_club_id differ; the route gets the target as club_id", async () => {
    const join = await run("cai.persona.08.club_join", { club_id: clubId, user_id: userId, target_club_id: targetClub },
      { user_id: userId, club_id: targetClub, member_id: "77777777-7777-4777-8777-777777777777" });
    expect(join.calls).toEqual([{ method: "POST", service: "auth", path: `/dev/personas/${userId}/clubs`, context: join.context, body: { club_id: targetClub } }]);
    expect(K7_ACTION_SCHEMAS["cai.persona.08.club_join"].output.parse(join.result)).toEqual({ user_id: userId, club_id: targetClub, member_id: "77777777-7777-4777-8777-777777777777" });
    const leave = await run("cai.persona.09.club_leave", { club_id: clubId, user_id: userId, target_club_id: targetClub }, null);
    expect(leave.calls).toEqual([{ method: "DELETE", service: "auth", path: `/dev/personas/${userId}/clubs/${targetClub}`, context: leave.context }]);
    expect(leave.result).toEqual({ left: true, user_id: userId, club_id: targetClub });
  });

  test("another person is refused before anything is sent (handlers and the 09 preview)", async () => {
    const inputs: Record<Id, Record<string, unknown>> = {
      "cai.persona.07.birthdate": { club_id: clubId, user_id: userId, birthdate: "2010-01-01" },
      "cai.persona.08.club_join": { club_id: clubId, user_id: userId, target_club_id: targetClub },
      "cai.persona.09.club_leave": { club_id: clubId, user_id: userId, target_club_id: targetClub },
    };
    for (const id of IDS) {
      const { calls, error } = await run(id, inputs[id], {}, otherUser);
      expect(calls).toEqual([]);
      expect((error as { code?: string }).code).toBe("PERMISSION_DENIED");
    }
    const preview = await run("cai.persona.09.club_leave", inputs["cai.persona.09.club_leave"], {}, otherUser, "preparer");
    expect(preview.calls).toEqual([]);
    expect((preview.error as { code?: string }).code).toBe("PERMISSION_DENIED");
  });

  test("the 09 preview names persona and target club and reads nothing", async () => {
    const { calls, result } = await run("cai.persona.09.club_leave", { club_id: clubId, user_id: userId, target_club_id: targetClub }, {}, userId, "preparer");
    expect(calls).toEqual([]);
    expect(result).toMatchObject({ bound: { user_id: userId, target_club_id: targetClub } });
    expect((result as { safe_summary: string }).safe_summary).toContain(targetClub);
  });
});

describe("promised refusals pass as bare codes (v2 § E Nr. 3)", () => {
  const context = {
    request_id: "11111111-1111-4111-8111-111111111111", surface: "mcp", provider: "openai", subject_id: userId,
    oauth_grant_id: "44444444-4444-4444-8444-444444444444", club_id: clubId, department_id: null, scopes: ["club.write"],
    capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  } as never;
  const capability = {
    subject_id: userId, member_id: "99999999-9999-4999-8999-999999999999", club_id: clubId, department_ids: [], permissions: {},
    sources: [], capability_version: "C".repeat(43), generated_at: new Date().toISOString(), observed_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };

  function persona(error: Error) {
    return createK7ToolSets({
      client: { timeout_ms: 15_000, request: async () => { throw error; } } as never,
      write_safety: { async execute(_request: unknown, mutation: () => Promise<unknown>) { return mutation(); } } as never,
    }).persona;
  }

  for (const [status, code, detail] of [
    [403, "PERMISSION_DENIED", "PERSONA_SELF_ONLY"],
    [403, "PERMISSION_DENIED", "PERSONA_FAMILY_ONLY"],
    [404, "NOT_FOUND", "PERSONA_NOT_MEMBER"],
    [409, "CONFLICT", "PERSONA_MEMBERSHIP_CHANGED"],
    [422, "VALIDATION_FAILED", "PERSONA_BIRTHDATE_INVALID"],
  ] as const) {
    test(`${status} ${detail}: the tool set and the public error keep the code, never the text beside it`, async () => {
      const upstream = createConnectorError({ code, message: "x", detail: `${detail}: Freier Text mit Verein ${targetClub}`, request_id: "req-1", retryable: false });
      const caught = await persona(upstream).execute({
        action_id: "cai.persona.09.club_leave",
        input: { club_id: clubId, user_id: userId, target_club_id: targetClub },
        context,
        capability_snapshot: capability as never,
      }).catch((error: unknown) => error) as { code?: string; detail?: string };
      expect(caught.code).toBe(code);
      // 403 and 404 are reduced to the bare code in the tool set; conflicts and refused input keep
      // the service's line until the public error cuts it (as for every other action).
      if (status === 403 || status === 404) expect(caught.detail).toBe(detail);
      const shown = publicToolError(context, "https://mcpdev.comvenio.app", caught as Error, "write", "cai.persona.09.club_leave");
      expect((shown.structuredContent as { detail?: string }).detail).toBe(detail);
      expect(JSON.stringify(shown)).not.toContain(targetClub);
    });
  }

  test("a 403 without a promised code stays generic", async () => {
    const upstream = createConnectorError({ code: "PERMISSION_DENIED", message: "x", detail: "something_else", request_id: "req-1", retryable: false });
    const caught = await persona(upstream).execute({
      action_id: "cai.persona.07.birthdate",
      input: { club_id: clubId, user_id: userId, birthdate: "2010-01-01" },
      context,
      capability_snapshot: capability as never,
    }).catch((error: unknown) => error) as { code?: string; detail?: string };
    expect(caught.code).toBe("PERMISSION_DENIED");
    expect(caught.detail).toBeUndefined();
  });

  test("the delete conflicts of § D are among the promised codes", () => {
    for (const code of ["PERSONA_FOREIGN_MEMBERSHIP", "PERSONA_MEMBERSHIP_CHANGED", "PERSONA_HOME_CLUB", "PERSONA_MEMBER_CONFLICT"]) {
      expect(PERSONA_SERVICE_DETAIL_CODES.has(code)).toBe(true);
    }
  });
});
