import { describe, expect, test } from "bun:test";

import { createConnectorError } from "@comvenio/connector-contracts";

import { DEVELOPMENT_ONLY_ACTION_IDS, availableIn } from "../src/domain-runtime.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";

// Contract persona-grant-reissue v1 § 8 (Tom 2026-12-14, DEV only). Synthetic identifiers and values only.
const ID = "cai.persona.06.reissue" as const;
const clubId = "11111111-1111-4111-8111-111111111111";
const foundedId = "22222222-2222-4222-8222-222222222222";
const userId = "33333333-3333-4333-8333-333333333333";
const adminId = "77777777-7777-4777-8777-777777777777";
const grantId = "44444444-4444-4444-8444-444444444444";
const oldGrant = "66666666-6666-4666-8666-666666666666";
const hash = "a".repeat(64);
const SECRET = `cvgs_${"S".repeat(43)}`;
const answer = {
  user_id: userId, club_id: clubId, email: "persona-gast-1@personas.comvenio.internal", grant_id: grantId,
  client_id: `cvg_client_${"b".repeat(24)}`, expires_at: "2027-01-13T10:00:00+00:00", revoked_grant_ids: [oldGrant],
  founded_club_id: null, replayed: false,
};

type Args = [unknown, unknown, unknown];

async function handlerFor(kind: "handler" | "preparer") {
  const module = await import("../src/tools/identity-club-member-team-role/handlers.ts");
  const fn = kind === "handler" ? module.K7_ACTION_HANDLERS[ID] : module.K7_CONFIRMATION_PREPARERS[ID];
  if (!fn) throw new Error(`Missing ${kind} for ${ID}`);
  return fn as unknown as (...args: Args) => Promise<unknown>;
}

async function run(kind: "handler" | "preparer", raw: Record<string, unknown>, reply: (request: Record<string, unknown>) => unknown, subject = adminId) {
  const fn = await handlerFor(kind);
  const context = { club_id: clubId, subject_id: subject, request_id: "req-1" };
  const calls: Array<Record<string, unknown>> = [];
  const client = { request: async (request: Record<string, unknown>) => { calls.push(request); return reply(request); } };
  const parsed = K7_ACTION_SCHEMAS[ID].input.parse(raw);
  try {
    return { calls, context, result: await fn(parsed, context, client), error: null as unknown };
  } catch (error) {
    return { calls, context, result: null, error };
  }
}

describe("cai.persona.06.reissue (§ 8)", () => {
  test("DEV only, critical write on the reissue route, manage_club_settings", () => {
    const definition = K7_ACTION_DEFINITIONS[ID];
    expect(DEVELOPMENT_ONLY_ACTION_IDS.has(ID)).toBe(true);
    expect(availableIn(ID, "production")).toBe(false);
    expect(availableIn(ID, "development")).toBe(true);
    expect(definition.domain).toBe("persona");
    expect(definition.risk_class).toBe("critical_write");
    expect(definition.required_scopes).toEqual(["club.write"]);
    expect(definition.permission_policy).toMatchObject({ all_of: ["manage_club_settings"] });
    expect(definition.backend_routes).toEqual([
      { route_id: null, method: "POST", service: "auth", normalized_path_template: "/dev/personas/{user_id}/reissue", purpose: "mutation" },
    ]);
  });

  test("input: club, persona, SHA-256 hex hash, optional founded club; nothing else", () => {
    const schema = K7_ACTION_SCHEMAS[ID].input;
    expect(schema.parse({ club_id: clubId, user_id: userId, client_secret_hash: hash })).toEqual({ club_id: clubId, user_id: userId, client_secret_hash: hash });
    expect(schema.safeParse({ club_id: clubId, user_id: userId, client_secret_hash: hash, founded_club_id: foundedId }).success).toBe(true);
    for (const bad of [
      { club_id: clubId, user_id: userId },
      { club_id: clubId, user_id: userId, client_secret_hash: SECRET },
      { club_id: clubId, user_id: userId, client_secret_hash: hash.toUpperCase() },
      { club_id: clubId, user_id: userId, client_secret_hash: hash, client_secret: SECRET },
      { club_id: clubId, user_id: "x", client_secret_hash: hash },
    ]) {
      expect(schema.safeParse(bad).success).toBe(false);
    }
  });

  test("only the hash goes in the body, the founded club as query; the answer is the released form", async () => {
    const { calls, context, result } = await run("handler", { club_id: clubId, user_id: userId, client_secret_hash: hash, founded_club_id: foundedId }, () => answer);
    expect(calls).toEqual([{ method: "POST", service: "auth", path: `/dev/personas/${userId}/reissue`, context,
      body: { client_secret_hash: hash }, query: { founded_club_id: foundedId } }]);
    expect(K7_ACTION_SCHEMAS[ID].output.parse(result)).toEqual(answer);
  });

  test("A4: an answer carrying a secret or a hash is an error, never passed on", async () => {
    for (const leak of [{ client_secret: SECRET }, { client_secret_hash: hash }]) {
      const { result, error } = await run("handler", { club_id: clubId, user_id: userId, client_secret_hash: hash }, () => ({ ...answer, ...leak }));
      expect(result).toBeNull();
      expect((error as { code?: string }).code).toBe("UPSTREAM_UNAVAILABLE");
      expect(JSON.stringify(error)).not.toContain(SECRET);
    }
  });

  test("an answer for another persona is an error", async () => {
    const { error } = await run("handler", { club_id: clubId, user_id: userId, client_secret_hash: hash }, () => ({ ...answer, user_id: adminId }));
    expect((error as { code?: string }).code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("the persona itself is refused before anything is sent", async () => {
    for (const kind of ["handler", "preparer"] as const) {
      const { calls, error } = await run(kind, { club_id: clubId, user_id: userId, client_secret_hash: hash }, () => answer, userId);
      expect(calls).toEqual([]);
      expect((error as { code?: string }).code).toBe("PERMISSION_DENIED");
    }
  });

  test("the preview names the active grant with grant_id and created_at and no secret", async () => {
    const listed = [
      { user_id: adminId, name: "Andere Testperson", email: "x@personas.comvenio.internal", grant_id: oldGrant, expires_at: "2027-01-01T00:00:00+00:00" },
      { user_id: userId, name: "Gast Testperson", email: "persona-gast-1@personas.comvenio.internal", grant_id: grantId,
        expires_at: "2027-01-02T00:00:00+00:00", created_at: "2026-12-03T09:00:00+00:00" },
    ];
    const { calls, context, result } = await run("preparer", { club_id: clubId, user_id: userId, client_secret_hash: hash, founded_club_id: foundedId }, () => listed);
    expect(calls).toEqual([{ method: "GET", service: "auth", path: "/dev/personas", context, query: { founded_club_id: foundedId } }]);
    const prepared = result as { safe_summary: string; bound: Record<string, unknown> };
    expect(prepared.safe_summary).toContain(grantId);
    expect(prepared.safe_summary).toContain("2026-12-03T09:00:00+00:00");
    expect(prepared.safe_summary).toContain("Gast Testperson");
    expect(prepared.safe_summary).not.toContain(hash);
    expect(JSON.stringify(prepared.bound)).not.toContain(hash);
    const none = await run("preparer", { club_id: clubId, user_id: userId, client_secret_hash: hash }, () => []);
    expect((none.result as { safe_summary: string }).safe_summary).toContain("keinen aktiven Zugang");
  });

  test("the service's reissue codes reach the CLI as the bare code, never the text beside it", () => {
    const context = { club_id: clubId, subject_id: adminId, request_id: "req-1" } as never;
    for (const code of ["PERSONA_SECRET_REUSED", "PERSONA_REISSUE_RUNNING", "PERSONA_BINDING_AMBIGUOUS", "PERSONA_SCOPES_EMPTY"]) {
      const error = createConnectorError({ code: "CONFLICT", message: "x", detail: `${code}: Freier Text mit ${SECRET}`, request_id: "req-1", retryable: false });
      const shown = publicToolError(context, "https://mcpdev.comvenio.app", error, "write", ID);
      expect((shown.structuredContent as { detail?: string }).detail).toBe(code);
      expect(JSON.stringify(shown)).not.toContain(SECRET);
    }
  });
});
