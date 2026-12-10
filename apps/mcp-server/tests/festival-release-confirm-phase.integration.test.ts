// CLI finding 11 (codex-cli-festival-v2.md): a write whose pre-read fails was reported as
// OUTCOME_UNKNOWN, because the write coordinator marked the call as dispatched before the
// mutation ran its preparing GETs. The phase is now set when the first write request leaves.
// Full path through the real HTTP server: action call → preview → action_confirm, with a
// festival action (cai.event.34 release, catering v3 § 2.2) and real HTTP answers.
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
// Test identifiers, not real ones.
const DAY = "d1111111-1111-4111-8111-111111111111";
const PLAN = "e1111111-1111-4111-8111-111111111111";
const TABLE_1 = "f1111111-1111-4111-8111-111111111111";
const TABLE_2 = "f2222222-2222-4222-8222-222222222222";
const tool = domainToolName("cai.event.34.table_suggest_confirm");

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

const day = (): Record<string, JsonValue> => ({
  id: DAY, club_id: clubId, title: "Festsonntag", status: "confirmed", visibility_scope: "public",
  start_time: "2027-06-13T08:00:00Z", end_time: "2027-06-13T20:00:00Z",
});

describe("festival release: the phase of a failed confirmation", () => {
  const upstream: { method: string; path: string }[] = [];
  // Behaviour of the mocked event-service, switched per test.
  // dayReadsLeft: how many more reads of the day succeed before it answers 503 (null = always).
  const mode = { dayReadsLeft: null as number | null, release: "ok" as "ok" | "fail" };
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
        if (url.pathname.endsWith(`/events/${DAY}`) && request.method === "GET") {
          if (mode.dayReadsLeft === null) return Response.json(day());
          if (mode.dayReadsLeft > 0) {
            mode.dayReadsLeft -= 1;
            return Response.json(day());
          }
          return Response.json({ detail: "down" }, { status: 503 });
        }
        if (url.pathname.endsWith(`/events/${DAY}/table-suggestion/release`) && request.method === "POST") {
          if (mode.release === "fail") return Response.json({ detail: "down" }, { status: 503 });
          return Response.json({ released: [TABLE_1, TABLE_2], tables_version: "t6" });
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

  const releases = () => upstream.filter((entry) => entry.method === "POST" && entry.path.endsWith("/table-suggestion/release")).length;

  async function previewAndConfirm(idempotencyKey: string): Promise<ToolAnswer> {
    mode.dayReadsLeft = null;
    const preview = await callTool(tool, {
      input: { operation: "release", event_id: DAY, plan_id: PLAN, version: "t5", table_ids: [TABLE_1, TABLE_2] },
      idempotency_key: idempotencyKey,
    });
    expect(preview.result.isError).not.toBe(true);
    expect(preview.result.structuredContent.widget).toBe("confirmation");
    const confirmation = preview.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };
    return { confirmation } as unknown as ToolAnswer;
  }

  async function confirm(handle: ToolAnswer): Promise<ToolAnswer> {
    const { confirmation } = handle as unknown as { confirmation: { preview_id: string; confirmation_token: string; idempotency_key: string } };
    return await callTool("action_confirm", {
      preview_id: confirmation.preview_id,
      confirmation_token: confirmation.confirmation_token,
      idempotency_key: confirmation.idempotency_key,
    });
  }

  test("a pre-read that fails during action_confirm is a failed read, not an unknown outcome — nothing is released", async () => {
    // The renewed preview of action_confirm reads the day and passes; the pre-read inside the
    // write (festivalOfClub) is the next read of the day and fails before any POST leaves.
    const handle = await previewAndConfirm("c1111111-1111-4111-8111-111111111111");
    const before = releases();
    const readsBefore = upstream.filter((entry) => entry.method === "GET").length;
    mode.dayReadsLeft = 1;
    try {
      const confirmed = await confirm(handle);
      // The renewed preview read once; the failing pre-read was sent (and retried) after it.
      expect(upstream.filter((entry) => entry.method === "GET").length - readsBefore).toBeGreaterThanOrEqual(2);
      expect(confirmed.result.isError).toBe(true);
      expect(confirmed.result.structuredContent.code).toBe("UPSTREAM_UNAVAILABLE");
      expect(releases()).toBe(before);
    } finally {
      mode.dayReadsLeft = null;
    }
  });

  test("a release that fails after it was sent stays an unknown outcome — one POST", async () => {
    const handle = await previewAndConfirm("c2222222-2222-4222-8222-222222222222");
    const before = releases();
    mode.release = "fail";
    try {
      const confirmed = await confirm(handle);
      expect(confirmed.result.isError).toBe(true);
      expect(confirmed.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
      expect(releases()).toBe(before + 1);
    } finally {
      mode.release = "ok";
    }
  });

  test("a repeat with the same key after an unknown outcome writes nothing a second time", async () => {
    // codex Altbefunde 2026-12-07, finding 1: the key was freed after the lost answer, so the
    // same write could run twice. It stays held now; the repeat is refused before any POST.
    const key = "c4444444-4444-4444-8444-444444444444";
    const first = await previewAndConfirm(key);
    const before = releases();
    mode.release = "fail";
    try {
      const confirmed = await confirm(first);
      expect(confirmed.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
    } finally {
      mode.release = "ok";
    }
    const repeat = await confirm(await previewAndConfirm(key));
    expect(repeat.result.isError).toBe(true);
    expect(repeat.result.structuredContent.code).toBe("CONFLICT");
    expect(releases()).toBe(before + 1);
  });

  test("a confirmed release answers with the released tables and the new version", async () => {
    const handle = await previewAndConfirm("c3333333-3333-4333-8333-333333333333");
    const before = releases();
    const confirmed = await confirm(handle);
    expect(confirmed.result.isError).not.toBe(true);
    expect(JSON.stringify(confirmed.result.structuredContent)).toContain("t6");
    expect(releases()).toBe(before + 1);
  });
});
