// Contract dev-personas-kennwort v1 § 6.2, § 2.3, § 2.5 and § 12 (comvenio-cli): through the real
// HTTP server of the connector. 04 with preview, confirmation and repeat, 01 with call and repeat:
// no answer and no stored record carries a secret. With swapped upstreams no request body and no
// credentials reach any target: the bearer token is introspected by the real HTTP port against
// the configured AUTH_SERVICE_BASE_URL and the rights are loaded from COMVENIO_API_BASE_URL, so a
// check after either would let the token and the internal key out. Synthetic values only.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import {
  ExactProviderHintResolver,
  HttpIntrospectionPort,
  McpHttpServer,
  NullTelemetrySink,
  type AuthenticatedConnectorPrincipal,
  type McpRuntimeOptions,
} from "../src/http/index.ts";
import { createRuntimeAccessPolicy, createRuntimeServer } from "../src/runtime-tools.ts";
import { InMemoryDomainStateStore, type DomainStateStore } from "../src/domain-state-store.ts";
import { domainToolName } from "../src/domain-runtime.ts";

const clubId = "57eb2f95-0000-4000-8000-000000000001";
const adminId = "77777777-7777-4777-8777-777777777777";
const personaId = "33333333-3333-4333-8333-333333333333";
const foundedId = "22222222-2222-4222-8222-222222222222";
// v2 § C: a club of the persona's test family, not the grant's club (clubId).
const familyClub = "66666666-6666-4666-8666-666666666666";
const SECRET = `cvgs_${"Z".repeat(43)}`;
const HASH = "d".repeat(64);
const DEV_API = "https://apidev.comvenio.app";
const DEV_AUTH = "https://apidev.comvenio.app/auth";
const BEARER = "cli-token-synthetic-0123456789";
const INTERNAL_KEY = "internal-key-synthetic-0123456789";

type Captured = { url: string; method: string; body: string; authorization: string | null };

function principal(subject: string): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subject,
    oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    client_id: "https://provider.example/client.json",
    provider: null,
    club_id: clubId,
    scopes: ["club.read", "club.write"],
    expires_at_epoch_seconds: Math.floor(Date.now() / 1_000) + 900,
    backend_actor_token: "backend-actor-token",
  };
}

function capability(subject: string): CapabilitySnapshot {
  const now = new Date();
  return {
    subject_id: subject,
    member_id: "99999999-9999-4999-8999-999999999999",
    club_id: clubId,
    department_ids: [],
    permissions: subject === adminId ? { manage_club_settings: true } : {},
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

const created = (founded: boolean): Record<string, JsonValue> => ({
  user_id: personaId, name: "Gast Testperson", email: "persona-gast-1@personas.comvenio.internal",
  grant_id: "44444444-4444-4444-8444-444444444444", expires_at: "2027-01-06T10:00:00+00:00",
  club_id: founded ? foundedId : clubId, member_id: null, client_id: `cvg_client_${"a".repeat(24)}`,
  ...(founded ? { founded_club_id: foundedId, founded_club: { id: foundedId, name: "FEST-SIM Gastverein 1", slug: "test-gast-1" } } : {}),
});

/** Records everything the connector puts into its state store. */
function recordingStore(inner: InMemoryDomainStateStore, log: string[]): DomainStateStore {
  return new Proxy(inner, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        log.push(JSON.stringify(args));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  }) as unknown as DomainStateStore;
}

describe("persona actions through the connector (dev-personas-kennwort v1)", () => {
  const captured: Captured[] = [];
  const stored: string[] = [];
  const upstreams: { api_base_url: string; auth_base_url: string | undefined } = { api_base_url: DEV_API, auth_base_url: DEV_AUTH };
  // An auth-service before § 6.2 still answers with a secret of its own.
  let legacyAnswer = false;
  // A faulty service that hides a secret inside allowed fields.
  let nestedAnswer = false;
  let subject = adminId;
  // v2 § D: the answer of the delete route (null: 200 as before).
  let deleteRefusal: string | null = null;
  let server: McpHttpServer;
  let baseUrl: string;
  let store: InMemoryDomainStateStore;
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    // Every request that does not go to the local connector is captured and answered here:
    // the swapped targets as well, so a request that reached one of them would be counted.
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
      const url = new URL(request.url);
      if (url.hostname === "127.0.0.1") return originalFetch(input, init);
      const body = await request.text();
      captured.push({ url: request.url, method: request.method, body, authorization: request.headers.get("authorization") });
      if (url.pathname === "/auth/oauth/introspect") return Response.json({ active: true, client_kind: "machine" });
      if (url.pathname === "/rights") return Response.json({});
      if (url.pathname === "/auth/dev/personas" && request.method === "POST") {
        const founded = body.includes("own_club");
        const answer: Record<string, JsonValue> = { ...created(founded), ...(legacyAnswer ? { client_secret: SECRET } : {}) };
        if (nestedAnswer) {
          answer.name = { first: "Gast", client_secret: SECRET };
          answer.grant_id = [SECRET];
          if (founded) answer.founded_club = { id: foundedId, name: "FEST-SIM Gastverein 1", slug: { secret: SECRET } };
        }
        return Response.json(answer, { status: 201 });
      }
      if (url.pathname === `/auth/dev/personas/${personaId}/password` && request.method === "POST") {
        return Response.json(nestedAnswer
          ? { user_id: personaId, password_set_at: { client_secret: SECRET }, extra: SECRET }
          : { user_id: personaId, password_set_at: "2026-12-10T10:00:00+00:00" });
      }
      // dev-personas-kennwort v2 § B.1, § C.2, § C.4, § D (auth-service on DEV, synthetic).
      if (url.pathname === `/auth/dev/personas/${personaId}/birthdate` && request.method === "PUT") {
        return Response.json({ user_id: personaId, birthdate: (JSON.parse(body) as { birthdate: string | null }).birthdate });
      }
      if (url.pathname === `/auth/dev/personas/${personaId}/clubs` && request.method === "POST") {
        const target = (JSON.parse(body) as { club_id: string }).club_id;
        return Response.json({ user_id: personaId, club_id: target, member_id: "abababab-abab-4bab-8bab-abababababab" }, { status: 201 });
      }
      if (url.pathname === `/auth/dev/personas/${personaId}/clubs/${familyClub}` && request.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      if (url.pathname === `/auth/dev/personas/${personaId}` && request.method === "DELETE") {
        if (deleteRefusal !== null) return Response.json({ detail: { code: deleteRefusal } }, { status: 409 });
        return Response.json({ deleted: true });
      }
      return Response.json({ detail: "unexpected" }, { status: 404 });
    }) as typeof fetch;
    // The real introspection port against the configured AUTH_SERVICE_BASE_URL: it sends the
    // bearer token and the internal key. The principal itself is synthetic.
    const authenticator = {
      async authenticate(input: { raw_token: string; request_id: string }) {
        await new HttpIntrospectionPort({ auth_base_url: upstreams.auth_base_url ?? "https://unset.invalid", internal_api_key: INTERNAL_KEY })
          .introspect({ raw_token: input.raw_token, request_id: input.request_id, audience: "https://mcpdev.comvenio.app/cli", force_fresh: true });
        return principal(subject);
      },
    };
    store = new InMemoryDomainStateStore();
    const recording = recordingStore(store, stored);
    const options: McpRuntimeOptions = {
      environment: "development",
      public_origin: "https://mcpdev.comvenio.app",
      edge_shared_secret: null,
      allowed_hosts: ["127.0.0.1"],
      allowed_origins: [],
      upstreams,
      authenticator,
      cli_authenticator: authenticator,
      cli_resource: "https://mcpdev.comvenio.app/cli",
      provider_resolver: new ExactProviderHintResolver(),
      capability_resolver: {
        async resolve(input) {
          // As the HTTP resolver: the backend actor token goes to COMVENIO_API_BASE_URL.
          await fetch(`${upstreams.api_base_url}/rights`, { headers: { authorization: `Bearer ${input.backend_actor_token}` } });
          return capability(subject);
        },
      },
      access_policy: createRuntimeAccessPolicy("development", "full_connector_v1"),
      server_factory: (requestContext) => createRuntimeServer({
        domain_state_store: recording,
        environment: "development",
        api_base_url: upstreams.api_base_url,
        auth_base_url: upstreams.auth_base_url,
        public_origin: "https://mcpdev.comvenio.app",
        context: requestContext,
        club_agent_capabilities: [],
        release_scope: "full_connector_v1",
      }),
      readiness_dependencies: [
        { name: "catalog", required: true, async check() { return true; } },
        { name: "auth", required: true, async check() { return true; } },
      ],
      telemetry: new NullTelemetrySink(),
    };
    server = new McpHttpServer(options);
    const address = await server.listen(0, "127.0.0.1");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    try {
      if (server) await server.drain();
    } finally {
      await store?.close();
    }
  });

  type ToolAnswer = { result: { isError?: boolean; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };

  async function post(name: string, arguments_: Record<string, JsonValue>): Promise<{ status: number; raw: string }> {
    const response = await originalFetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: `Bearer ${BEARER}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: arguments_ } }),
    });
    return { status: response.status, raw: await response.text() };
  }

  async function callTool(name: string, arguments_: Record<string, JsonValue>): Promise<{ answer: ToolAnswer; raw: string }> {
    const { status, raw } = await post(name, arguments_);
    expect(status).toBe(200);
    return { answer: JSON.parse(raw) as ToolAnswer, raw };
  }

  async function preview(key: string) {
    const { answer, raw } = await callTool(domainToolName("cai.persona.04.found_club"), {
      input: { first_name: "Gast", club_name: "FEST-SIM Gastverein 1", client_secret_hash: HASH },
      idempotency_key: key,
    });
    expect(answer.result.isError).not.toBe(true);
    expect(answer.result.structuredContent.widget).toBe("confirmation");
    return { confirmation: answer.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string }, raw };
  }

  async function confirm(confirmation: { preview_id: string; confirmation_token: string; idempotency_key: string }) {
    return callTool("action_confirm", { ...confirmation });
  }

  const posts = () => captured.filter((entry) => entry.method === "POST" && entry.url.endsWith("/auth/dev/personas")).length;

  test("04: preview, confirmation and repeat carry no secret; the service gets only the hash", async () => {
    subject = adminId;
    const key = "c1111111-1111-4111-8111-111111111111";
    const first = await preview(key);
    expect(posts()).toBe(0);
    const confirmed = await confirm(first.confirmation);
    expect(confirmed.answer.result.isError).not.toBe(true);
    expect(posts()).toBe(1);
    expect(captured.at(-1)!.url).toBe(`${DEV_API}/auth/dev/personas`);
    expect(JSON.parse(captured.at(-1)!.body)).toMatchObject({ client_secret_hash: HASH, own_club: { name: "FEST-SIM Gastverein 1" } });
    // Repeat with the same key: answered from the stored record, no second write.
    const again = await preview(key);
    const repeated = await confirm(again.confirmation);
    expect(repeated.answer.result.isError).not.toBe(true);
    expect(posts()).toBe(1);
    expect(repeated.answer.result.structuredContent).toEqual(confirmed.answer.result.structuredContent);
    for (const text of [first.raw, confirmed.raw, again.raw, repeated.raw, ...stored]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain("client_secret\"");
    }
  });

  test("01: call and repeat carry no secret", async () => {
    subject = adminId;
    const before = posts();
    const key = "c2222222-2222-4222-8222-222222222222";
    const call = () => callTool(domainToolName("cai.persona.01.create"), {
      input: { first_name: "Gast", client_secret_hash: HASH }, idempotency_key: key,
    });
    const one = await call();
    const two = await call();
    expect(one.answer.result.isError).not.toBe(true);
    expect(two.answer.result.structuredContent).toEqual(one.answer.result.structuredContent);
    expect(posts()).toBe(before + 1);
    for (const text of [one.raw, two.raw, ...stored]) expect(text).not.toContain(SECRET);
  });

  test("05: the persona sets its own password with the hash", async () => {
    subject = personaId;
    const hash = await Bun.password.hash("synthetic-password-for-the-test", { algorithm: "bcrypt", cost: 12 });
    const { answer } = await callTool(domainToolName("cai.persona.05.password"), {
      input: { user_id: personaId, password_hash: hash }, idempotency_key: "c3333333-3333-4333-8333-333333333333",
    });
    expect(answer.result.isError).not.toBe(true);
    expect(answer.result.structuredContent).toMatchObject({ action_id: "cai.persona.05.password", result: { user_id: personaId } });
    expect(captured.at(-1)).toMatchObject({ url: `${DEV_API}/auth/dev/personas/${personaId}/password` });
    expect(JSON.parse(captured.at(-1)!.body)).toEqual({ password_hash: hash });
    const other = await callTool(domainToolName("cai.persona.05.password"), {
      input: { user_id: adminId, password_hash: hash }, idempotency_key: "c4444444-4444-4444-8444-444444444444",
    });
    expect(other.answer.result.isError).toBe(true);
  });

  // dev-personas-kennwort v2 § E, § H.1 (§ C): from the CLI's call through the connector to the
  // auth-service. The grant club (clubId) and target_club_id differ: the route gets the target.
  test("07: the persona sets and clears its birthdate; the body is exactly {birthdate}", async () => {
    subject = personaId;
    for (const birthdate of ["2010-06-15", null]) {
      const { answer } = await callTool(domainToolName("cai.persona.07.birthdate"), {
        input: { user_id: personaId, birthdate }, idempotency_key: crypto.randomUUID(),
      });
      expect(answer.result.isError).not.toBe(true);
      // v2.1 § 2.15: the result says only whether a day is set.
      expect(answer.result.structuredContent).toMatchObject({ action_id: "cai.persona.07.birthdate", result: { user_id: personaId, birthdate_set: birthdate !== null } });
      if (birthdate !== null) expect(JSON.stringify(answer.result)).not.toContain(birthdate);
      expect(captured.at(-1)).toMatchObject({ url: `${DEV_API}/auth/dev/personas/${personaId}/birthdate`, method: "PUT" });
      expect(JSON.parse(captured.at(-1)!.body)).toEqual({ birthdate });
    }
  });

  test("08: grant club and target_club_id differ; the membership is asked for in the target club", async () => {
    subject = personaId;
    expect(familyClub).not.toBe(clubId);
    const { answer } = await callTool(domainToolName("cai.persona.08.club_join"), {
      input: { user_id: personaId, target_club_id: familyClub }, idempotency_key: crypto.randomUUID(),
    });
    expect(answer.result.isError).not.toBe(true);
    expect(answer.result.structuredContent).toMatchObject({ action_id: "cai.persona.08.club_join", result: { user_id: personaId, club_id: familyClub } });
    expect(captured.at(-1)).toMatchObject({ url: `${DEV_API}/auth/dev/personas/${personaId}/clubs`, method: "POST" });
    expect(JSON.parse(captured.at(-1)!.body)).toEqual({ club_id: familyClub });
    // club_id itself stays the connector's: an input naming it is refused before anything is sent.
    const before = captured.length;
    const bound = await post(domainToolName("cai.persona.08.club_join"), {
      input: { user_id: personaId, club_id: familyClub, target_club_id: familyClub }, idempotency_key: crypto.randomUUID(),
    });
    expect(bound.raw).toContain("isError");
    expect(captured.slice(before).filter((entry) => entry.url.includes("/dev/personas"))).toEqual([]);
  });

  test("09: preview first, nothing sent; the confirmation leaves the target club", async () => {
    subject = personaId;
    const before = captured.length;
    const { answer } = await callTool(domainToolName("cai.persona.09.club_leave"), {
      input: { user_id: personaId, target_club_id: familyClub }, idempotency_key: crypto.randomUUID(),
    });
    expect(answer.result.structuredContent.widget).toBe("confirmation");
    expect(captured.slice(before).filter((entry) => entry.url.includes("/dev/personas"))).toEqual([]);
    const confirmation = answer.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };
    const confirmed = await confirm(confirmation);
    expect(confirmed.answer.result.isError).not.toBe(true);
    expect(captured.at(-1)).toMatchObject({ url: `${DEV_API}/auth/dev/personas/${personaId}/clubs/${familyClub}`, method: "DELETE" });
  });

  test("07 to 09 for another person: refused, nothing reaches the auth-service", async () => {
    subject = adminId;
    const before = captured.length;
    for (const [id, input] of [
      ["cai.persona.07.birthdate", { user_id: personaId, birthdate: "2010-06-15" }],
      ["cai.persona.08.club_join", { user_id: personaId, target_club_id: familyClub }],
      ["cai.persona.09.club_leave", { user_id: personaId, target_club_id: familyClub }],
    ] as const) {
      const { answer } = await callTool(domainToolName(id), { input, idempotency_key: crypto.randomUUID() });
      expect(answer.result.isError).toBe(true);
      expect(answer.result.structuredContent.code).toBe("PERMISSION_DENIED");
    }
    expect(captured.slice(before).filter((entry) => entry.url.includes("/dev/personas"))).toEqual([]);
  });

  for (const code of ["PERSONA_FOREIGN_MEMBERSHIP", "PERSONA_MEMBERSHIP_CHANGED"]) {
    test(`03 delete with 409 ${code}: the confirmation answers CONFLICT with the bare code, no club id`, async () => {
      subject = adminId;
      deleteRefusal = code;
      try {
        const { answer } = await callTool(domainToolName("cai.persona.03.delete"), { input: { user_id: personaId }, idempotency_key: crypto.randomUUID() });
        const confirmation = answer.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };
        const confirmed = await confirm(confirmation);
        expect(confirmed.answer.result.isError).toBe(true);
        expect(confirmed.answer.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: code });
        expect(confirmed.raw).not.toContain(familyClub);
      } finally {
        deleteRefusal = null;
      }
    });
  }

  test("the positive runs did send the token only to the DEV auth base and the actor token only to the DEV API", () => {
    const withToken = captured.filter((entry) => entry.body.includes(BEARER) || entry.authorization?.includes("backend-actor-token"));
    expect(withToken.length).toBeGreaterThan(0);
    for (const entry of withToken) {
      expect([
        `${DEV_AUTH}/oauth/introspect`, `${DEV_API}/rights`, `${DEV_API}/auth/dev/personas`, `${DEV_API}/auth/dev/personas/${personaId}/password`,
        `${DEV_API}/auth/dev/personas/${personaId}/birthdate`, `${DEV_API}/auth/dev/personas/${personaId}/clubs`,
        `${DEV_API}/auth/dev/personas/${personaId}/clubs/${familyClub}`, `${DEV_API}/auth/dev/personas/${personaId}`,
      ]).toContain(entry.url);
    }
  });

  test("an answer with a secret of the service is no success: unknown outcome, secret dropped, no second write", async () => {
    subject = adminId;
    legacyAnswer = true;
    try {
      const before = posts();
      const key = "c5555555-5555-4555-8555-555555555555";
      const call = () => callTool(domainToolName("cai.persona.01.create"), { input: { first_name: "Gast", client_secret_hash: HASH }, idempotency_key: key });
      const one = await call();
      expect(one.answer.result.isError).toBe(true);
      expect(one.answer.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
      const two = await call();
      expect(two.answer.result.isError).toBe(true);
      expect(posts()).toBe(before + 1);
      for (const text of [one.raw, two.raw, ...stored]) expect(text).not.toContain(SECRET);
    } finally {
      legacyAnswer = false;
    }
  });

  test("a secret nested in an allowed field reaches neither the answer nor the stored record (01, 04, 05)", async () => {
    nestedAnswer = true;
    try {
      subject = adminId;
      const one = await callTool(domainToolName("cai.persona.01.create"), {
        input: { first_name: "Gast", client_secret_hash: HASH }, idempotency_key: "c6666666-6666-4666-8666-666666666666",
      });
      const first = await preview("c7777777-7777-4777-8777-777777777777");
      const four = await confirm(first.confirmation);
      subject = personaId;
      const hash = await Bun.password.hash("synthetic-password-for-the-test", { algorithm: "bcrypt", cost: 12 });
      const five = await callTool(domainToolName("cai.persona.05.password"), {
        input: { user_id: personaId, password_hash: hash }, idempotency_key: "c8888888-8888-4888-8888-888888888888",
      });
      for (const text of [one.raw, four.raw, five.raw, ...stored]) expect(text.includes(SECRET)).toBe(false);
    } finally {
      nestedAnswer = false;
    }
  });

  // § 2.5: the connector bases swapped one at a time. Nothing arrives anywhere: no body, no bearer
  // token, no internal key, no actor token, before the call is refused.
  for (const [name, api, auth] of [
    ["COMVENIO_API_BASE_URL on PROD", "https://api.comvenio.app", DEV_AUTH],
    ["AUTH_SERVICE_BASE_URL on PROD", DEV_API, "https://api.comvenio.app/auth"],
    ["a look-alike host", "https://apidev.comvenio.app.example.test", DEV_AUTH],
    ["no AUTH_SERVICE_BASE_URL", DEV_API, undefined],
  ] as const) {
    test(`swapped upstream (${name}): 01, 04, 05, 07, 08, 09 and the confirmation of a 04 preview send no body and no credentials`, async () => {
      subject = adminId;
      // The preview comes from the correctly configured connector; the confirmation meets the swapped one.
      const pending = await preview(crypto.randomUUID());
      upstreams.api_base_url = api;
      upstreams.auth_base_url = auth;
      const before = captured.length;
      try {
        subject = adminId;
        const hash = await Bun.password.hash("synthetic-password-for-the-test", { algorithm: "bcrypt", cost: 12 });
        const calls = [
          await post(domainToolName("cai.persona.01.create"), { input: { first_name: "Gast", client_secret_hash: HASH }, idempotency_key: crypto.randomUUID() }),
          await post(domainToolName("cai.persona.04.found_club"), {
            input: { first_name: "Gast", club_name: "FEST-SIM Gastverein 1", client_secret_hash: HASH }, idempotency_key: crypto.randomUUID(),
          }),
          await post(domainToolName("cai.persona.05.password"), { input: { user_id: personaId, password_hash: hash }, idempotency_key: crypto.randomUUID() }),
          // dev-personas-kennwort v2 § E Nr. 1: the new self actions run only with the fixed DEV targets as well.
          await post(domainToolName("cai.persona.07.birthdate"), { input: { user_id: personaId, birthdate: "2010-06-15" }, idempotency_key: crypto.randomUUID() }),
          await post(domainToolName("cai.persona.08.club_join"), { input: { user_id: personaId, target_club_id: familyClub }, idempotency_key: crypto.randomUUID() }),
          await post(domainToolName("cai.persona.09.club_leave"), { input: { user_id: personaId, target_club_id: familyClub }, idempotency_key: crypto.randomUUID() }),
          await post(domainToolName("cai.persona.02.list"), {}),
          await post("action_confirm", { ...pending.confirmation }),
        ];
        for (const result of calls) {
          expect(result.status).toBe(400);
          expect((JSON.parse(result.raw) as { error: { data: { code: string } } }).error.data.code).toBe("CONFIG_INVALID");
        }
        expect(captured.slice(before)).toEqual([]);
      } finally {
        upstreams.api_base_url = DEV_API;
        upstreams.auth_base_url = DEV_AUTH;
      }
    });
  }

  test("control: the same calls with a non-DEV-only tool do reach the configured auth base", async () => {
    upstreams.auth_base_url = "https://api.comvenio.app/auth";
    const before = captured.length;
    try {
      await post("cv_club_02_list", {});
      expect(captured.slice(before).some((entry) => entry.url === "https://api.comvenio.app/auth/oauth/introspect" && entry.body.includes(BEARER))).toBe(true);
    } finally {
      upstreams.auth_base_url = DEV_AUTH;
    }
  });
});
