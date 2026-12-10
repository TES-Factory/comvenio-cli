// The reached phase decides the public error (finding 5 of the fourth reading 9b283a7e):
// a call that failed before it handed a write to the backend wrote nothing, so a failed
// preview read is UPSTREAM_UNAVAILABLE — for every gate with a preview, here the event
// confirmation of "publish". A failure after the write was sent stays OUTCOME_UNKNOWN.
// Through the real HTTP server and the domain runtime.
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
import { domainToolName, fullDomainOperationContracts } from "../src/domain-runtime.ts";

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "77777777-7777-4777-8777-777777777777";
// Test identifiers, not real ones.
const EVENT_UNREADABLE = "a1111111-1111-4111-8111-111111111111";
const EVENT_WRITE_FAILS = "a2222222-2222-4222-8222-222222222222";
const publishTool = domainToolName("cai.event.05.publish");
const updateTool = domainToolName("cai.event.04.update");

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    client_id: "https://provider.example/client.json",
    provider: null,
    club_id: clubId,
    scopes: ["club.read", "event.read", "event.write"],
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
    permissions: { view_events: true, manage_events: true },
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

const event = (id: string): Record<string, JsonValue> => ({
  id, club_id: clubId, title: "Sommerfest", status: "draft", visibility_scope: "member",
  start_time: "2027-07-01T16:00:00Z", end_time: "2027-07-01T22:00:00Z",
});

describe("a failed call is classified by the phase it reached", () => {
  const upstream: { method: string; path: string }[] = [];
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        upstream.push({ method: request.method, path: url.pathname });
        // The event that cannot be read: its preview fails before any write.
        if (url.pathname.endsWith(`/events/${EVENT_UNREADABLE}`)) return Response.json({ detail: "down" }, { status: 503 });
        // The event that can be read, but whose write fails without an answer.
        if (url.pathname.endsWith(`/events/${EVENT_WRITE_FAILS}`) && request.method === "GET") return Response.json(event(EVENT_WRITE_FAILS));
        if (url.pathname.endsWith(`/events/${EVENT_WRITE_FAILS}`) && request.method === "PATCH") return Response.json({ detail: "down" }, { status: 503 });
        return Response.json({ detail: "unexpected" }, { status: 404 });
      },
    });
    store = new InMemoryDomainStateStore();
    const options: McpRuntimeOptions = {
      environment: "development",
      public_origin: "https://mcpdev.comvenio.app",
      edge_shared_secret: null,
      allowed_hosts: ["127.0.0.1"],
      allowed_origins: [],
      authenticator: { async authenticate() { return principal(); } },
      cli_authenticator: { async authenticate() { return principal(); } },
      cli_resource: "https://mcpdev.comvenio.app/cli",
      // On DEV a confirmation runs only against the fixed DEV upstreams (dev-personas-kennwort v1 § 2.3).
      upstreams: { api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth" },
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
    try {
      if (server) await server.drain();
    } finally {
      await store?.close();
      await api?.stop(true);
    }
  });

  type ToolAnswer = { result: { isError?: boolean; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };

  async function callTool(name: string, arguments_: Record<string, JsonValue>): Promise<ToolAnswer> {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: arguments_ } }),
    });
    expect(response.status).toBe(200);
    return await response.json() as ToolAnswer;
  }

  const patches = (eventId: string) => upstream.filter((entry) => entry.method === "PATCH" && entry.path.endsWith(`/events/${eventId}`)).length;

  test("publish: a preview whose read answers 503 is a failed read, not an unknown outcome — and nothing is patched", async () => {
    const answer = await callTool(publishTool, {
      input: { event_id: EVENT_UNREADABLE, make_public: true },
      idempotency_key: "b1111111-1111-4111-8111-111111111111",
    });
    expect(answer.result.isError).toBe(true);
    expect(answer.result.structuredContent.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(upstream.some((entry) => entry.method === "GET" && entry.path.endsWith(`/events/${EVENT_UNREADABLE}`))).toBe(true);
    expect(patches(EVENT_UNREADABLE)).toBe(0);
  });

  test("publish: a write that fails after it was sent stays an unknown outcome — one PATCH", async () => {
    const idempotencyKey = "b2222222-2222-4222-8222-222222222222";
    const preview = await callTool(publishTool, {
      input: { event_id: EVENT_WRITE_FAILS, make_public: true },
      idempotency_key: idempotencyKey,
    });
    expect(preview.result.isError).not.toBe(true);
    expect(preview.result.structuredContent.widget).toBe("confirmation");
    expect(patches(EVENT_WRITE_FAILS)).toBe(0);
    const confirmation = preview.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };
    const confirmed = await callTool("action_confirm", {
      preview_id: confirmation.preview_id,
      confirmation_token: confirmation.confirmation_token,
      idempotency_key: confirmation.idempotency_key,
    });
    expect(confirmed.result.isError).toBe(true);
    expect(confirmed.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
    expect(patches(EVENT_WRITE_FAILS)).toBe(1);
  });

  test("update on the tool call path: a write that fails after it was sent stays an unknown outcome", async () => {
    const before = patches(EVENT_WRITE_FAILS);
    const answer = await callTool(updateTool, {
      input: { event_id: EVENT_WRITE_FAILS, changes: { title: "Sommerfest 2027" } },
      idempotency_key: "b3333333-3333-4333-8333-333333333333",
    });
    expect(answer.result.isError).toBe(true);
    expect(answer.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
    expect(patches(EVENT_WRITE_FAILS)).toBe(before + 1);
  });
});

test("every writing operation passes the write coordinator or the job starter, which mark the phase", () => {
  // An inline gate runs its handler directly; a write there would leave the phase unmarked
  // and a failure after it would read as "nothing written".
  const unmarked = fullDomainOperationContracts()
    .filter((row) => row.risk_class !== "read" && row.execution_gate === "inline")
    .map((row) => `${row.action_id}/${row.operation}`);
  expect(unmarked).toEqual([]);
});
