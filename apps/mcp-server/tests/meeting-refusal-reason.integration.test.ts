// A fixed refusal sentence of the meeting-service (HTTP 403) reaches the customer through the
// real path: preview, action_confirm, the domain runtime, the meeting tool set and the
// comvenio-client against a fake service. Before the fix the meeting tool set re-created the
// PERMISSION_DENIED error without its detail, so the customer got only the catalog sentence
// (B21 retest, unvalidate of the caller's own participant on DEV).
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

const clubId = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const subjectId = "e7777777-7777-4777-8777-777777777777";
// Test identifiers, not real ones.
const refusedParticipant = "e1000001-0000-4000-8000-000000000001";
const freeTextParticipant = "e1000001-0000-4000-8000-000000000002";
const SENTENCE = "Dazu brauchst du eine Freigaberolle (Schriftführer, Moderator, Vorsitzender).";
const participantsTool = domainToolName("cai.meeting.05.participant_list_add_update_remove_validate_unvalidate");

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "e8888888-8888-4888-8888-888888888888",
    client_id: "https://provider.example/client.json",
    provider: null,
    club_id: clubId,
    scopes: ["club.read", "meeting.read", "meeting.write"],
    expires_at_epoch_seconds: Math.floor(Date.now() / 1_000) + 900,
    backend_actor_token: "backend-actor-token",
  };
}

function capability(): CapabilitySnapshot {
  const now = new Date();
  return {
    subject_id: subjectId,
    member_id: "e9999999-9999-4999-8999-999999999999",
    club_id: clubId,
    department_ids: [],
    permissions: { manage_meetings: true },
    sources: [],
    capability_version: "M".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

type ToolAnswer = { result: { isError?: boolean; content?: { type: string; text: string }[]; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };

describe("a fixed 403 sentence of the meeting-service reaches the customer (action_confirm)", () => {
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
        const validation = url.pathname.match(/^\/meeting\/protocol-validation\/participants\/([0-9a-f-]{36})\/validate$/u);
        if (validation && request.method === "DELETE") {
          if (validation[1] === refusedParticipant) return Response.json({ detail: SENTENCE }, { status: 403 });
          return Response.json({ detail: "Teilnehmer von Verein X ist gesperrt." }, { status: 403 });
        }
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

  async function callTool(name: string, arguments_: Record<string, JsonValue>): Promise<ToolAnswer> {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: arguments_ } }),
    });
    expect(response.status).toBe(200);
    return await response.json() as ToolAnswer;
  }

  async function unvalidate(participantId: string): Promise<ToolAnswer> {
    const key = `f${participantId.slice(1)}`;
    const preview = await callTool(participantsTool, {
      input: { operation: "unvalidate", participant_id: participantId },
      idempotency_key: key,
    });
    expect(preview.result.isError).not.toBe(true);
    const confirmation = preview.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };
    expect(confirmation).toBeDefined();
    return await callTool("action_confirm", {
      preview_id: confirmation.preview_id,
      confirmation_token: confirmation.confirmation_token,
      idempotency_key: confirmation.idempotency_key,
    });
  }

  test("unvalidate: the 403 sentence travels as detail and as \"Grund:\"", async () => {
    const confirmed = await unvalidate(refusedParticipant);
    expect(upstream.filter((row) => row.method === "DELETE" && row.path.includes(refusedParticipant))).toHaveLength(1);
    expect(confirmed.result.isError).toBe(true);
    expect(confirmed.result.structuredContent.code).toBe("PERMISSION_DENIED");
    expect(confirmed.result.structuredContent.detail).toBe(SENTENCE);
    expect(confirmed.result.content?.[0]?.text).toContain(`Grund: ${SENTENCE}`);
  });

  test("unvalidate: free text behind a 403 stays cut", async () => {
    const confirmed = await unvalidate(freeTextParticipant);
    expect(confirmed.result.isError).toBe(true);
    expect(confirmed.result.structuredContent.code).toBe("PERMISSION_DENIED");
    expect(confirmed.result.structuredContent.detail).toBeUndefined();
    expect(JSON.stringify(confirmed)).not.toContain("Verein X");
  });
});
