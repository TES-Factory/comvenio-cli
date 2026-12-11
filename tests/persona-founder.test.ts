// Contract dev-personas-own-club v1.1, part comvenio-cli (§ 5): the founding persona of a DEV test
// club gets admin.write and role.write. The gateway accepts them on a machine token only with the
// founder mark of the auth-service and only in the development environment; the CLI client only on
// the persona path; `persona create|delete` run on the founder's own grant under COMVENIO_AS_PERSONA.
// Offline: recording fetch, in-memory key store. Synthetic identifiers and values only.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { IntrospectionBearerAuthenticator } from "../apps/mcp-server/src/http/auth.ts";
import type { ProviderRegistrationResolver } from "../apps/mcp-server/src/http/types.ts";
import { fetchMachineAccessToken, oauthRuntime } from "../src/oauth/client.ts";
import { founderConnection, loadPersonaState, resetActAsTokenCache, type ActAsDeps } from "../src/persona/act-as.ts";
import { isPersonaError } from "../src/persona/errors.ts";
import { createPersona, deletePersona, foundClubPersona, type AdminConnection, type PersonaDeps } from "../src/persona/flows.ts";
import { memoryBackend, memoryIndex, PersonaKeyStore } from "../src/persona/keystore.ts";
import { PERSONA_TARGETS } from "../src/persona/targets.ts";

const FOUNDER = "33333333-3333-4333-8333-333333333333";
const MEMBER = "55555555-5555-4555-8555-555555555555";
const TEST_CLUB = "22222222-2222-4222-8222-222222222222";
const CLIENT_ID = `cvg_client_${"f".repeat(24)}`;
const SECRET = `cvgs_${"F".repeat(43)}`;
const originalFetch = globalThis.fetch;

function jwt(claims: Record<string, unknown>): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part(claims)}.signature`;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

// --- § 5.1 gateway --------------------------------------------------------------------------------

describe("gateway: founder scopes on a machine token", () => {
  const SUBJECT = "7f2a9c1e-1d2b-4c3d-8e4f-5a6b7c8d9e0f";
  const GRANT = "3c1e9c1e-1d2b-4c3d-8e4f-5a6b7c8d9e0f";
  const CLUB = "9a1e9c1e-1d2b-4c3d-8e4f-5a6b7c8d9e0f";
  const OTHER = "8a1e9c1e-1d2b-4c3d-8e4f-5a6b7c8d9e0f";
  const JTI = "5b1e9c1e-1d2b-4c3d-8e4f-5a6b7c8d9e0f";
  const CLI_AUDIENCE = "https://mcp.example.test/cli" as const;
  const now = new Date("2026-12-11T08:00:00Z");
  const nowSeconds = Math.floor(now.getTime() / 1_000);

  const founder = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    active: true, sub: SUBJECT, grant_id: GRANT, client_id: CLIENT_ID, client_kind: "machine", club_id: CLUB,
    scope: "admin.write club.read club.write role.write", aud: CLI_AUDIENCE, iat: nowSeconds - 10,
    exp: nowSeconds + 900, jti: JTI, persona_founder_club_id: CLUB, ...overrides,
  });

  const noRegistrations: ProviderRegistrationResolver = {
    async resolve() {
      throw new Error("a machine token must not reach the provider registrations");
    },
  };

  const call = (result: unknown, environment: "development" | "production" = "development") =>
    new IntrospectionBearerAuthenticator({
      introspection: { introspect: async () => result },
      registrations: noRegistrations,
      actor_tokens: { exchange: async () => ({ access_token: "backend-actor-token-xyz", token_type: "Bearer", expires_in: 300 }) },
      audience: CLI_AUDIENCE,
      accept_machine_clients: true,
      now: () => now,
    }).authenticate({ raw_token: "machine-access-token", request_id: "1b1e9c1e-1d2b-4c3d-8e4f-5a6b7c8d9e0f", environment, risk: "write" });

  test("development accepts admin.write and role.write with the founder mark of the same club", async () => {
    const principal = await call(founder());
    expect(principal.scopes).toEqual(["admin.write", "club.read", "club.write", "role.write"]);
    expect(principal.club_id).toBe(CLUB);
  });

  test("production rejects them even with the mark", async () => {
    await expect(call(founder(), "production")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  test("without the mark, with the mark of another club or with a mark that is no string: rejected", async () => {
    const { persona_founder_club_id: _mark, ...unmarked } = founder();
    for (const answer of [unmarked, founder({ persona_founder_club_id: OTHER }), founder({ persona_founder_club_id: true })]) {
      await expect(call(answer)).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    }
  });

  test("connector.grants and member.read.details stay blocked for a founder", async () => {
    for (const scope of ["admin.write connector.grants", "member.read.details role.write"]) {
      await expect(call(founder({ scope }))).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    }
  });

  test("the mark is refused on an answer that is no machine answer", async () => {
    const { client_kind: _kind, ...notMachine } = founder({ client_id: "https://client.example.test/cimd.json" });
    await expect(call(notMachine)).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  test("a plain machine token with the mark still passes (the mark opens nothing by itself)", async () => {
    const principal = await call(founder({ scope: "club.read event.read" }));
    expect(principal.scopes).toEqual(["club.read", "event.read"]);
  });
});

// --- § 5.2 CLI client -------------------------------------------------------------------------------

describe("client: founder scopes only on the persona path", () => {
  const runtime = oauthRuntime("https://api.example.test", "https://mcp.example.test");
  const answer = (scope: string) => {
    globalThis.fetch = (async () => Response.json({ access_token: "machine-access-token", token_type: "Bearer", expires_in: 900, scope })) as unknown as typeof fetch;
  };

  test("the COMVENIO_CLIENT_ID path keeps rejecting admin.write and role.write", async () => {
    for (const scope of ["club.read admin.write", "club.read role.write"]) {
      answer(scope);
      await expect(fetchMachineAccessToken(runtime, { clientId: CLIENT_ID, clientSecret: SECRET })).rejects.toThrow("unzulässige Scopes");
    }
  });

  test("the persona path accepts them, never connector.grants or member.read.details", async () => {
    answer("admin.write club.read role.write");
    const token = await fetchMachineAccessToken(runtime, { clientId: CLIENT_ID, clientSecret: SECRET }, { allowFounderScopes: true });
    expect(token.scopes).toEqual(["admin.write", "club.read", "role.write"]);
    for (const scope of ["admin.write connector.grants", "member.read.details"]) {
      answer(scope);
      await expect(fetchMachineAccessToken(runtime, { clientId: CLIENT_ID, clientSecret: SECRET }, { allowFounderScopes: true }))
        .rejects.toThrow("unzulässige Scopes");
    }
  });
});

// --- § 5.3 persona create|delete under COMVENIO_AS_PERSONA ------------------------------------------

describe("COMVENIO_AS_PERSONA=<founder>: persona create and delete", () => {
  let keystore: PersonaKeyStore;
  let scope: string;
  let tools: Array<{ tool: string; args: Record<string, unknown>; authorization: string | null }>;
  const founderToken = () => jwt({ sub: FOUNDER, club_id: TEST_CLUB, aud: PERSONA_TARGETS.connector, client_kind: "machine" });

  beforeEach(async () => {
    resetActAsTokenCache();
    scope = "admin.write club.read club.write role.write";
    tools = [];
    const backend = memoryBackend(new Map());
    keystore = new PersonaKeyStore(() => backend, memoryIndex());
    await keystore.save(FOUNDER, {
      client_id: CLIENT_ID, client_secret: SECRET, email: "persona-gast-1@personas.comvenio.internal", club_id: TEST_CLUB,
      password_current: null, password_pending: null,
    });
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
      const body = await request.text();
      if (request.url === `${PERSONA_TARGETS.auth}/oauth/token`) {
        return Response.json({ access_token: founderToken(), token_type: "Bearer", expires_in: 900, scope });
      }
      if (request.url === PERSONA_TARGETS.connector) {
        const parsed = JSON.parse(body) as { id: unknown; params: { name: string; arguments: Record<string, unknown> } };
        tools.push({ tool: parsed.params.name, args: parsed.params.arguments, authorization: request.headers.get("authorization") });
        const result = parsed.params.name === "cv_persona_01_create"
          ? { structuredContent: { action_id: "cai.persona.01.create", result: {
            user_id: MEMBER, name: "Kassier Testperson", email: "persona-kassier-1@personas.comvenio.internal",
            grant_id: "44444444-4444-4444-8444-444444444444", expires_at: "2027-01-10T10:00:00+00:00",
            club_id: TEST_CLUB, member_id: "m1", client_id: `cvg_client_${"c".repeat(24)}` } } }
          : parsed.params.name === "action_confirm"
            ? { structuredContent: { action_id: "cai.persona.03.delete", result: { deleted: true, id: MEMBER } } }
            : { structuredContent: { widget: "confirmation" },
              _meta: { "comvenio/confirmation": { preview_id: "p-1", confirmation_token: "t-1", idempotency_key: String(parsed.params.arguments.idempotency_key) } } };
        return Response.json({ jsonrpc: "2.0", id: parsed.id, result });
      }
      return Response.json({ detail: "unexpected" }, { status: 599 });
    }) as typeof fetch;
  });

  const actAs = (): ActAsDeps => ({ env: { COMVENIO_AS_PERSONA: FOUNDER }, keystore, storedSignIn: () => null });
  const deps = (): PersonaDeps => ({
    env: { COMVENIO_AS_PERSONA: FOUNDER },
    keystore,
    admin: async (): Promise<AdminConnection> => { throw new Error("the admin sign-in must not be used"); },
    founder: (id: string) => founderConnection(id, actAs()),
    persona: async () => { throw new Error("must not sign in as another persona"); },
    random: (size) => Buffer.alloc(size, 0x42),
    now: () => 1_000_000,
    deviceKey: () => ({ remove: async () => undefined }),
  });

  test("the persona path signs in with founder scopes", async () => {
    const state = await loadPersonaState(FOUNDER, actAs());
    expect(state.oauth.scopes).toContain("admin.write");
    expect(state.clubId).toBe(TEST_CLUB);
  });

  test("create runs on the founder's grant in its test club and stores the new persona", async () => {
    const created = await createPersona({ first_name: "Kassier" }, deps());
    expect(created).toMatchObject({ user_id: MEMBER, club_id: TEST_CLUB });
    expect(tools.map((entry) => entry.tool)).toEqual(["cv_persona_01_create"]);
    expect(tools[0]!.authorization).toBe(`Bearer ${founderToken()}`);
    expect((await keystore.require(MEMBER)).club_id).toBe(TEST_CLUB);
  });

  test("a persona without admin.write is no founder: nothing is sent", async () => {
    scope = "club.read club.write";
    const error = await createPersona({ first_name: "Kassier" }, deps()).catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_ACT_AS_NOT_FOUNDER")).toBe(true);
    const deleted = await deletePersona({ persona: MEMBER, yes: true }, deps()).catch((caught: unknown) => caught);
    expect(isPersonaError(deleted, "PERSONA_ACT_AS_NOT_FOUNDER")).toBe(true);
    expect(tools).toEqual([]);
  });

  test("delete of another persona runs on the founder's grant without founded_club_id", async () => {
    await keystore.save(MEMBER, {
      client_id: `cvg_client_${"c".repeat(24)}`, client_secret: `cvgs_${"M".repeat(43)}`, email: "persona-kassier-1@personas.comvenio.internal",
      club_id: TEST_CLUB, password_current: null, password_pending: null,
    });
    expect(await deletePersona({ persona: MEMBER, yes: true }, deps())).toEqual({ deleted: true, id: MEMBER, keychain_removed: true });
    expect(tools[0]).toMatchObject({ tool: "cv_persona_03_delete", args: { input: { user_id: MEMBER } } });
    expect(await keystore.load(MEMBER)).toBeNull();
  });

  test("the founder itself, --founded-club and found-club stay refused; nothing is sent", async () => {
    const results = [
      await deletePersona({ persona: FOUNDER, yes: true }, deps()).catch((caught: unknown) => caught),
      await deletePersona({ persona: MEMBER, founded_club: TEST_CLUB, yes: true }, deps()).catch((caught: unknown) => caught),
      await foundClubPersona({ first_name: "X", club_name: "FEST-SIM Weiter", yes: true }, deps()).catch((caught: unknown) => caught),
    ];
    for (const error of results) expect(isPersonaError(error, "PERSONA_ACT_AS_CONFLICT")).toBe(true);
    expect(tools).toEqual([]);
  });
});
