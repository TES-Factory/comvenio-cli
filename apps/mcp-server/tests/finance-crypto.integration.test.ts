// Datenhoheit Stufe 2 (R-06, D-08, AK-08): cai.finance.40.crypto through the real HTTP
// server, the domain runtime and a recording state store. The club secret of `unlock`
// may reach exactly one place — the body of the finance-service request — and nothing
// else: no state store (no idempotency entry, no hash of it), no log line, no answer,
// no error text.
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
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { domainToolName } from "../src/domain-runtime.ts";

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "77777777-7777-4777-8777-777777777777";
const deviceId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const grantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
// The sentinel: a club secret as the CLI sends it (b64u), unique enough to grep for.
const SENTINEL = `GEHEIM${"Q".repeat(40)}SENTINEL${"Z".repeat(40)}ENDE`;
const tool = domainToolName("cai.finance.40.crypto");

/** Records every call of the state store with its arguments. */
class RecordingStateStore extends InMemoryDomainStateStore {
  readonly calls: { method: string; args: string }[] = [];
  #record(method: string, args: unknown[]) { this.calls.push({ method, args: JSON.stringify(args) }); }
  override async putConfirmation(...args: Parameters<InMemoryDomainStateStore["putConfirmation"]>) { this.#record("putConfirmation", args); return super.putConfirmation(...args); }
  override async consumeConfirmation(...args: Parameters<InMemoryDomainStateStore["consumeConfirmation"]>) { this.#record("consumeConfirmation", args); return super.consumeConfirmation(...args); }
  override async acquireWrite(...args: Parameters<InMemoryDomainStateStore["acquireWrite"]>) { this.#record("acquireWrite", args); return super.acquireWrite(...args); }
  override async completeWrite(...args: Parameters<InMemoryDomainStateStore["completeWrite"]>) { this.#record("completeWrite", args); return super.completeWrite(...args); }
  override async abortWrite(...args: Parameters<InMemoryDomainStateStore["abortWrite"]>) { this.#record("abortWrite", args); return super.abortWrite(...args); }
}

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    client_id: "https://provider.example/client.json",
    provider: null,
    club_id: clubId,
    scopes: ["club.read", "finance.read", "finance.write"],
    expires_at_epoch_seconds: Math.floor(Date.now() / 1_000) + 900,
    backend_actor_token: "backend-actor-token",
  };
}

function capability(): CapabilitySnapshot {
  const now = new Date();
  return {
    subject_id: subjectId,
    member_id: "99999999-9999-4999-8999-999999999999",
    club_id: clubId,
    department_ids: [],
    permissions: { manage_finances: true },
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

describe("cai.finance.40.crypto — the club secret goes only to the finance-service", () => {
  const upstream: { method: string; path: string; query: string; body: string; auth: string | null }[] = [];
  const logs: string[] = [];
  const originals = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  let unlockAnswer: { status: number; body: unknown } = { status: 200, body: { unlocked_until: "2026-12-05T15:00:00+00:00", deferred_pending: 1 } };
  let api: ReturnType<typeof Bun.serve>;
  let store: RecordingStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  beforeAll(async () => {
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      console[level] = (...args: unknown[]) => { logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")); };
    }
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        upstream.push({ method: request.method, path: url.pathname, query: url.search, body: await request.text(), auth: request.headers.get("authorization") });
        if (url.pathname === `/finance/finance-crypto/clubs/${clubId}/unlock`) return Response.json(unlockAnswer.body, { status: unlockAnswer.status });
        if (url.pathname === `/finance/finance-crypto/clubs/${clubId}/grants/mine`) {
          return Response.json({ grants: [{ id: grantId, kind: "device", user_id: subjectId, device_id: deviceId, credential_id: null, created_at: "2026-12-05T10:00:00+00:00", created_by: subjectId, salt: null, wrapped: "AgAA" }] });
        }
        if (url.pathname === `/finance/finance-crypto/clubs/${clubId}/status`) {
          return Response.json({ club_id: clubId, set_up: true, public_key: "BAAA", unlocked: false, unlocked_until: null, can_set_up: false, deferred_pending: 0, my_grants: [] });
        }
        if (url.pathname === "/finance/finance-crypto/me/devices" && request.method === "POST") {
          return Response.json({ id: deviceId, user_id: subjectId, kind: "cli", label: "Laptop", public_key: "B".repeat(87), created_at: "2026-12-05T10:00:00+00:00" }, { status: 201 });
        }
        return Response.json({ detail: "unexpected" }, { status: 404 });
      },
    });
    store = new RecordingStateStore();
    const options: McpRuntimeOptions = {
      environment: "development",
      public_origin: "https://mcpdev.comvenio.app",
      edge_shared_secret: null,
      allowed_hosts: ["127.0.0.1"],
      allowed_origins: [],
      authenticator: { async authenticate() { return principal(); } },
      cli_authenticator: { async authenticate() { return principal(); } },
      cli_resource: "https://mcpdev.comvenio.app/cli",
      provider_resolver: new ExactProviderHintResolver(),
      capability_resolver: { async resolve() { return capability(); } },
      access_policy: createRuntimeAccessPolicy("development", "full_connector_v1"),
      server_factory: (requestContext) => createRuntimeServer({
        domain_state_store: store,
        environment: "development",
        api_base_url: `http://127.0.0.1:${api.port}`,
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
    Object.assign(console, originals);
    try {
      if (server) await server.drain();
    } finally {
      await store?.close();
      await api?.stop(true);
    }
  });

  async function call(input: Record<string, JsonValue>, idempotencyKey?: string) {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: { input, ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}) } } }),
    });
    return { status: response.status, text: await response.text() };
  }

  test("a /cli answer names where it spent its time (Server-Timing, durations only)", async () => {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    await response.text();
    expect(response.headers.get("server-timing")).toMatch(/^ctx;dur=\d+, factory;dur=\d+(, [a-z]+;dur=\d+)*$/);
  });

  test("unlock sends the secret only in the body to the finance-service and stores nothing", async () => {
    const before = store.calls.length;
    const answer = await call({ operation: "unlock", secret: SENTINEL });
    expect(answer.status).toBe(200);
    const body = JSON.parse(answer.text) as { result: { isError?: boolean; structuredContent: { result: JsonValue } } };
    expect(body.result.isError).not.toBe(true);
    expect(body.result.structuredContent.result).toEqual({ unlocked_until: "2026-12-05T15:00:00+00:00", deferred_pending: 1 });

    const sent = upstream.filter((r) => r.path.endsWith("/unlock"));
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!.body)).toEqual({ secret: SENTINEL });
    expect(sent[0]!.auth).toBe("Bearer backend-actor-token");
    expect(sent[0]!.path + sent[0]!.query).not.toContain(SENTINEL);

    // Inline: neither the input nor a hash of it reaches the state store.
    expect(store.calls.slice(before)).toEqual([]);
    expect(answer.text).not.toContain(SENTINEL);
    expect(logs.join("\n")).not.toContain(SENTINEL);
  });

  test("a refused unlock names only the reviewed code, never the secret", async () => {
    unlockAnswer = { status: 400, body: { detail: { code: "unlock_invalid", echo: SENTINEL } } };
    const answer = await call({ operation: "unlock", secret: SENTINEL });
    unlockAnswer = { status: 200, body: { unlocked_until: "2026-12-05T15:00:00+00:00", deferred_pending: 1 } };
    const body = JSON.parse(answer.text) as { result: { isError?: boolean; structuredContent: Record<string, JsonValue> } };
    expect(body.result.isError).toBe(true);
    expect(body.result.structuredContent.detail).toBe("unlock_invalid");
    expect(answer.text).not.toContain(SENTINEL);
    expect(JSON.stringify(store.calls)).not.toContain(SENTINEL);
    expect(logs.join("\n")).not.toContain(SENTINEL);
  });

  test("an invalid secret is refused by the schema without echoing it", async () => {
    const sentBefore = upstream.length;
    const answer = await call({ operation: "unlock", secret: `${SENTINEL}!` });
    expect(answer.text).not.toContain(SENTINEL);
    expect(upstream.length).toBe(sentBefore); // refused before any request
    expect(logs.join(" ")).not.toContain(SENTINEL);
  });

  test("423 finance_locked reaches the CLI as a reviewed conflict code", async () => {
    unlockAnswer = { status: 423, body: { detail: { code: "finance_locked", club_id: clubId } } };
    const answer = await call({ operation: "unlock", secret: SENTINEL });
    unlockAnswer = { status: 200, body: { unlocked_until: "2026-12-05T15:00:00+00:00", deferred_pending: 1 } };
    const body = JSON.parse(answer.text) as { result: { structuredContent: Record<string, JsonValue> } };
    expect(body.result.structuredContent.error).toBe("conflict");
    expect(body.result.structuredContent.detail).toBe("finance_locked");
  });

  test("grant_mine asks for the device grant of the caller in the club of the sign-in", async () => {
    const answer = await call({ operation: "grant_mine", device_id: deviceId });
    const body = JSON.parse(answer.text) as { result: { structuredContent: { result: { grants: { id: string; wrapped: string }[] } } } };
    expect(body.result.structuredContent.result.grants[0]).toMatchObject({ id: grantId, wrapped: "AgAA" });
    const sent = upstream.filter((r) => r.path.endsWith("/grants/mine")).at(-1)!;
    expect(sent.query).toBe(`?device_id=${deviceId}&kind=device`);
  });

  test("device_register registers a CLI device for the club of the sign-in", async () => {
    const answer = await call({ operation: "device_register", label: "Laptop", public_key: "B".repeat(87) }, "12345678-1234-4234-8234-123456789012");
    const body = JSON.parse(answer.text) as { result: { isError?: boolean; structuredContent: { result: { id: string } } } };
    expect(body.result.isError).not.toBe(true);
    expect(body.result.structuredContent.result.id).toBe(deviceId);
    const sent = upstream.filter((r) => r.path.endsWith("/me/devices")).at(-1)!;
    expect(JSON.parse(sent.body)).toEqual({ kind: "cli", label: "Laptop", public_key: "B".repeat(87), club_id: clubId });
  });
});
