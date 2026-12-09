import { describe, expect, test } from "bun:test";

import { DEVELOPMENT_ONLY_ACTION_IDS, availableIn, developmentUpstreamsHold } from "../src/domain-runtime.ts";
import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import { PERSONA_PASSWORD_HASH } from "../src/tools/identity-club-member-team-role/schemas.ts";

// Contract dev-personas-kennwort v1 (Tom 2026-12-10). Synthetic identifiers and values only.
const clubId = "11111111-1111-4111-8111-111111111111";
const userId = "33333333-3333-4333-8333-333333333333";
const otherUser = "55555555-5555-4555-8555-555555555555";
const grantId = "44444444-4444-4444-8444-444444444444";
const hash = "a".repeat(64);
const SECRET = `cvgs_${"S".repeat(43)}`;
const ID = "cai.persona.05.password" as const;

async function run(id: keyof typeof K7_ACTION_SCHEMAS, raw: Record<string, unknown>, answer: unknown, subject = userId) {
  const { K7_ACTION_HANDLERS } = await import("../src/tools/identity-club-member-team-role/handlers.ts");
  const handler = K7_ACTION_HANDLERS[id];
  if (!handler) throw new Error(`Missing handler ${id}`);
  type Args = Parameters<typeof handler>;
  const context = { club_id: clubId, subject_id: subject, request_id: "req-1" } as unknown as Args[1];
  const calls: Array<Record<string, unknown>> = [];
  const client = { request: async (request: Record<string, unknown>) => { calls.push(request); return answer; } } as unknown as Args[2];
  const parsed = K7_ACTION_SCHEMAS[id].input.parse(raw) as Args[0];
  try {
    return { calls, context, result: await handler(parsed, context, client), error: null };
  } catch (error) {
    return { calls, context, result: null, error };
  }
}

describe("cai.persona.05.password (§ 3)", () => {
  test("DEV only, self case, reversible write on the persona's password route", () => {
    const definition = K7_ACTION_DEFINITIONS[ID];
    expect(DEVELOPMENT_ONLY_ACTION_IDS.has(ID)).toBe(true);
    expect(availableIn(ID, "production")).toBe(false);
    expect(availableIn(ID, "development")).toBe(true);
    expect(definition.domain).toBe("persona");
    expect(definition.risk_class).toBe("reversible_write");
    expect(definition.required_scopes).toEqual(["club.write"]);
    expect(definition.permission_policy).toMatchObject({ all_of: [], any_of: [], owner_or_self_allowed: true, department_scope: "optional" });
    expect(definition.backend_routes).toEqual([
      { route_id: null, method: "POST", service: "auth", normalized_path_template: "/dev/personas/{user_id}/password", purpose: "mutation" },
    ]);
  });

  test("the input is user_id plus a bcrypt hash of the accepted form, nothing else", async () => {
    const schema = K7_ACTION_SCHEMAS[ID].input;
    const bunHash = await Bun.password.hash("synthetic-password-for-the-test", { algorithm: "bcrypt", cost: 12 });
    expect(PERSONA_PASSWORD_HASH.test(bunHash)).toBe(true);
    expect(schema.parse({ club_id: clubId, user_id: userId, password_hash: bunHash })).toEqual({ club_id: clubId, user_id: userId, password_hash: bunHash });
    // A password instead of a hash, another variant or cost, a non-canonical last character.
    const rejected = [
      "synthetic-password-for-the-test",
      bunHash.replace("$2b$", "$2a$"),
      bunHash.replace("$12$", "$10$"),
      `${bunHash.slice(0, -1)}b`,
    ];
    for (const value of rejected) {
      expect(schema.safeParse({ club_id: clubId, user_id: userId, password_hash: value }).success).toBe(false);
    }
    expect(schema.safeParse({ club_id: clubId, user_id: userId, password_hash: bunHash, password: "x" }).success).toBe(false);
  });

  test("the persona itself: the hash goes to the route, nothing else", async () => {
    const bunHash = await Bun.password.hash("synthetic-password-for-the-test", { algorithm: "bcrypt", cost: 12 });
    const answer = { user_id: userId, password_set_at: "2026-12-10T10:00:00+00:00" };
    const { calls, context, result } = await run(ID, { club_id: clubId, user_id: userId, password_hash: bunHash }, answer);
    expect(calls).toEqual([{ method: "POST", service: "auth", path: `/dev/personas/${userId}/password`, context, body: { password_hash: bunHash } }]);
    expect(K7_ACTION_SCHEMAS[ID].output.parse(result)).toEqual(answer);
  });

  test("another person is refused before anything is sent", async () => {
    const bunHash = await Bun.password.hash("synthetic-password-for-the-test", { algorithm: "bcrypt", cost: 12 });
    const { calls, error } = await run(ID, { club_id: clubId, user_id: userId, password_hash: bunHash }, {}, otherUser);
    expect(calls).toEqual([]);
    expect((error as { code?: string }).code).toBe("PERMISSION_DENIED");
  });
});

describe("01 and 04 without a secret (§ 6.2)", () => {
  const created = {
    user_id: userId, name: "Gast Testperson", email: "persona-gast-1@personas.comvenio.internal",
    grant_id: grantId, expires_at: "2027-01-06T10:00:00+00:00", club_id: clubId, member_id: null,
    client_id: `cvg_client_${"a".repeat(24)}`,
  };

  test("client_secret_hash is required and must be a SHA-256 in hex", () => {
    const create = K7_ACTION_SCHEMAS["cai.persona.01.create"].input;
    expect(create.safeParse({ club_id: clubId, first_name: "Gast" }).success).toBe(false);
    expect(create.safeParse({ club_id: clubId, first_name: "Gast", client_secret_hash: SECRET }).success).toBe(false);
    expect(create.safeParse({ club_id: clubId, first_name: "Gast", client_secret_hash: hash.toUpperCase() }).success).toBe(false);
    expect(create.parse({ club_id: clubId, first_name: "Gast", client_secret_hash: hash })).toMatchObject({ client_secret_hash: hash });
    const found = K7_ACTION_SCHEMAS["cai.persona.04.found_club"].input;
    expect(found.safeParse({ club_id: clubId, first_name: "Gast", club_name: "FEST-SIM Verein" }).success).toBe(false);
    expect(found.safeParse({ club_id: clubId, first_name: "Gast", club_name: "FEST-SIM Verein", client_secret_hash: hash }).success).toBe(true);
  });

  test("the handlers pass the hash on and never return a secret, even when the service sends one", async () => {
    const one = await run("cai.persona.01.create", { club_id: clubId, first_name: "Gast", client_secret_hash: hash }, { ...created, client_secret: SECRET });
    expect(one.calls[0]).toMatchObject({ method: "POST", path: "/dev/personas", body: { first_name: "Gast", client_secret_hash: hash } });
    expect(JSON.stringify(one.result)).not.toContain(SECRET);
    expect(JSON.stringify(one.result)).not.toContain("client_secret");
    const founded = { ...created, founded_club_id: clubId, founded_club: { id: clubId, name: "FEST-SIM Verein", slug: "test-fest-sim-verein" }, client_secret: SECRET };
    const four = await run("cai.persona.04.found_club", { club_id: clubId, first_name: "Gast", club_name: "FEST-SIM Verein", client_secret_hash: hash }, founded);
    expect(four.calls[0]).toMatchObject({ body: { first_name: "Gast", own_club: { name: "FEST-SIM Verein" }, client_secret_hash: hash } });
    expect(JSON.stringify(four.result)).not.toContain(SECRET);
  });

  test("the output schemas carry no client_secret", () => {
    const parsed = K7_ACTION_SCHEMAS["cai.persona.01.create"].output.parse({ ...created, client_secret: SECRET });
    expect(JSON.stringify(parsed)).not.toContain(SECRET);
  });
});

describe("fixed DEV upstreams (§ 2.3)", () => {
  test("only exactly the two DEV addresses hold", () => {
    expect(developmentUpstreamsHold({ api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth" })).toBe(true);
    expect(developmentUpstreamsHold({ api_base_url: "https://apidev.comvenio.app/", auth_base_url: "https://apidev.comvenio.app/auth/" })).toBe(true);
    for (const upstreams of [
      undefined,
      { api_base_url: "https://apidev.comvenio.app" },
      { api_base_url: "https://api.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth" },
      { api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://api.comvenio.app/auth" },
      { api_base_url: "https://apidev.comvenio.app.example.test", auth_base_url: "https://apidev.comvenio.app/auth" },
      { api_base_url: "https://user@apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth" },
      { api_base_url: "http://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth" },
    ]) {
      expect(developmentUpstreamsHold(upstreams)).toBe(false);
    }
  });
});
