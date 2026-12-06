// Review 455a784d, finding 2: a refusal (405/415) frees the idempotency key only while no write
// step of the action has succeeded. Creating a tournament team takes two POSTs — the team, then
// its member. When the first succeeded and the second is refused, the key stays held and the
// answer is an unknown outcome: a repeat with the same key must not create the team again.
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
const subjectId = "e7777777-7777-4777-8777-777777777777";
// Test identifiers, not real ones.
const tournamentId = "e1111111-1111-4111-8111-111111111111";
const participantId = "e2222222-2222-4222-8222-222222222222";
const memberId = "e3333333-3333-4333-8333-333333333333";
const teamTool = domainToolName("cai.tournament.14.mannschaft");

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "e8888888-8888-4888-8888-888888888888",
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
    member_id: "e9999999-9999-4999-8999-999999999999",
    club_id: clubId,
    department_ids: [],
    permissions: { manage_tournaments: true },
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

type ToolAnswer = { result: { isError?: boolean; structuredContent: Record<string, JsonValue> } };

describe("a refusal after a successful write step keeps the key (review 455a784d, finding 2)", () => {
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
        if (url.pathname === `/tournament/tournaments/${tournamentId}` && request.method === "GET") {
          return Response.json({ id: tournamentId, club_id: clubId, name: "Vereinsmeisterschaft", status: "registration" });
        }
        if (url.pathname === `/tournament/tournaments/${tournamentId}/participants` && request.method === "POST") {
          return Response.json({ id: participantId, tournament_id: tournamentId, name: "Team A", participant_kind: "team", registration_status: "confirmed" }, { status: 201 });
        }
        // The second step is refused: the team exists, its member does not.
        if (url.pathname === `/tournament/tournaments/${tournamentId}/participants/${participantId}/members` && request.method === "POST") {
          return Response.json({ detail: "Unsupported Media Type" }, { status: 415 });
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

  test("team created, member refused with 415: two calls with the same key send one team POST", async () => {
    const key = "e4444444-4444-4444-8444-444444444444";
    const input = { tournament_id: tournamentId, name: "Team A", member_id: memberId };
    const first = await callTool(teamTool, { input, idempotency_key: key });
    expect(first.result.isError).toBe(true);
    // The team exists: not a refusal that says nothing was written.
    expect(first.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
    expect(String(first.result.structuredContent.message)).toContain("24 Stunden");
    const again = await callTool(teamTool, { input, idempotency_key: key });
    expect(again.result.isError).toBe(true);
    expect(again.result.structuredContent.code).not.toBe("VALIDATION_FAILED");
    const teams = upstream.filter((row) => row.method === "POST" && row.path === `/tournament/tournaments/${tournamentId}/participants`);
    expect(teams).toHaveLength(1);
  });
});
