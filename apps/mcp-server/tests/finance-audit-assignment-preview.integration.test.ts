// finance-audit-assignment v1.3 § 5, T10: the preview of create reaches the CLI with its typed
// effects (may_confirm, independent, confirm_hints). The confirmation widget carries only the
// sentence of the preview, so the effects travel in _meta["comvenio/preview"].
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

const ACTION = "cai.finance.48.audit_assignment";
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const actorId = "77777777-7777-4777-8777-777777777777";
const planId = "55555555-5555-4555-8555-555555555555";
const userId = "66666666-6666-4666-8666-666666666666";

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: actorId,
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
    subject_id: actorId, member_id: "99999999-9999-4999-8999-999999999999", club_id: clubId, department_ids: [],
    permissions: { manage_finances: true }, sources: [], capability_version: "C".repeat(43),
    generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

describe("finance-audit-assignment v1.3 T10: preview effects reach the CLI", () => {
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path.endsWith("/audit-candidates")) return Response.json([{ user_id: userId, member_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", independent: false, not_independent_reason: "BOOKED" }]);
        if (path.endsWith(`/finance-plans/by-id/${planId}`)) return Response.json({ id: planId, club_id: clubId, year: 2026, period_start: "2026-01-01", period_end: "2026-12-31" });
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
      upstreams: { api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth" },
      provider_resolver: new ExactProviderHintResolver(),
      capability_resolver: { async resolve() { return capability(); } },
      access_policy: createRuntimeAccessPolicy("development", "full_connector_v1"),
      server_factory: (requestContext) => createRuntimeServer({
        domain_state_store: store, environment: "development", api_base_url: `http://127.0.0.1:${api.port}`,
        public_origin: "https://mcpdev.comvenio.app", context: requestContext, club_agent_capabilities: [], release_scope: "full_connector_v1",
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
    try { if (server) await server.drain(); } finally { await store?.close(); await api?.stop(true); }
  });

  test("create: may_confirm false with its hint is in _meta, not only in the sentence", async () => {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: domainToolName(ACTION), arguments: {
        input: { operation: "create", finance_plan_id: planId, user_id: userId, valid_until: "2026-12-20" },
        idempotency_key: "41414141-4141-4141-8141-414141414141",
      } } }),
    });
    expect(response.status).toBe(200);
    const body = await response.json() as { result: { isError?: boolean; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };
    expect(body.result.isError).not.toBe(true);
    expect(body.result.structuredContent.widget).toBe("confirmation");
    const effects = (body.result._meta?.["comvenio/preview"] as { effects: Array<Record<string, JsonValue>> }).effects;
    const effect = effects.find((entry) => entry.type === "audit_assignment_create")!;
    expect(effect).toMatchObject({ may_confirm: false, independent: false, not_independent_reason: "BOOKED", confirm_hints: ["not_independent", "valid_until_not_after_period_end"] });
  });
});
