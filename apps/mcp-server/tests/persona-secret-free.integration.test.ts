// Contract dev-personas-kennwort v1 § 6.2, § 2.3, § 2.5 and § 12 (comvenio-cli): through the real
// HTTP server of the connector. 04 with preview, confirmation and repeat, 01 with call and repeat:
// no answer and no stored record carries a secret. With swapped upstreams no request body and no
// credentials reach any target. Synthetic identifiers and values only.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import {
  ExactProviderHintResolver,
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
const SECRET = `cvgs_${"Z".repeat(43)}`;
const HASH = "d".repeat(64);
const DEV_API = "https://apidev.comvenio.app";
const DEV_AUTH = "https://apidev.comvenio.app/auth";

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
  // An auth-service before § 6.2 still sends a secret; it must not get through.
  client_secret: SECRET,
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
  const upstreams = { api: DEV_API, auth: DEV_AUTH };
  let subject = adminId;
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
      if (url.pathname === "/auth/dev/personas" && request.method === "POST") {
        const founded = body.includes("own_club");
        return Response.json(created(founded), { status: 201 });
      }
      if (url.pathname === `/auth/dev/personas/${personaId}/password` && request.method === "POST") {
        return Response.json({ user_id: personaId, password_set_at: "2026-12-10T10:00:00+00:00" });
      }
      return Response.json({ detail: "unexpected" }, { status: 404 });
    }) as typeof fetch;
    store = new InMemoryDomainStateStore();
    const recording = recordingStore(store, stored);
    const options: McpRuntimeOptions = {
      environment: "development",
      public_origin: "https://mcpdev.comvenio.app",
      edge_shared_secret: null,
      allowed_hosts: ["127.0.0.1"],
      allowed_origins: [],
      authenticator: { async authenticate() { return principal(subject); } },
      cli_authenticator: { async authenticate() { return principal(subject); } },
      cli_resource: "https://mcpdev.comvenio.app/cli",
      provider_resolver: new ExactProviderHintResolver(),
      capability_resolver: { async resolve() { return capability(subject); } },
      access_policy: createRuntimeAccessPolicy("development", "full_connector_v1"),
      server_factory: (requestContext) => createRuntimeServer({
        domain_state_store: recording,
        environment: "development",
        api_base_url: upstreams.api,
        auth_base_url: upstreams.auth,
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

  async function callTool(name: string, arguments_: Record<string, JsonValue>): Promise<{ answer: ToolAnswer; raw: string }> {
    const response = await originalFetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: arguments_ } }),
    });
    expect(response.status).toBe(200);
    const raw = await response.text();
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

  // § 2.5: the connector bases swapped one at a time. Nothing arrives anywhere.
  for (const [name, api, auth] of [
    ["COMVENIO_API_BASE_URL on PROD", "https://api.comvenio.app", DEV_AUTH],
    ["AUTH_SERVICE_BASE_URL on PROD", DEV_API, "https://api.comvenio.app/auth"],
    ["a look-alike host", "https://apidev.comvenio.app.example.test", DEV_AUTH],
    ["no AUTH_SERVICE_BASE_URL", DEV_API, undefined],
  ] as const) {
    test(`swapped upstream (${name}): 01, 04 and 05 send no body and no credentials`, async () => {
      upstreams.api = api;
      upstreams.auth = auth as string;
      const before = captured.length;
      try {
        subject = adminId;
        const one = await callTool(domainToolName("cai.persona.01.create"), {
          input: { first_name: "Gast", client_secret_hash: HASH }, idempotency_key: crypto.randomUUID(),
        });
        const four = await callTool(domainToolName("cai.persona.04.found_club"), {
          input: { first_name: "Gast", club_name: "FEST-SIM Gastverein 1", client_secret_hash: HASH }, idempotency_key: crypto.randomUUID(),
        });
        subject = personaId;
        const hash = await Bun.password.hash("synthetic-password-for-the-test", { algorithm: "bcrypt", cost: 12 });
        const five = await callTool(domainToolName("cai.persona.05.password"), {
          input: { user_id: personaId, password_hash: hash }, idempotency_key: crypto.randomUUID(),
        });
        for (const result of [one, four, five]) {
          expect(result.answer.result.isError).toBe(true);
          expect(result.answer.result.structuredContent.code).toBe("CONFIG_INVALID");
        }
        expect(captured.length).toBe(before);
      } finally {
        upstreams.api = DEV_API;
        upstreams.auth = DEV_AUTH;
      }
    });
  }
});
