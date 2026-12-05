// A domain rule (refine/superRefine on the action's input object) reaches the
// caller as an input error with its own sentence, never as UNKNOWN_ERROR
// (Vereinsjahr-Simulation B21: plan_copy with source year = target year).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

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

/** The bodies of every `.refine(` and `.superRefine(` call in a source text. */
function ruleBodies(source: string): string[] {
  const bodies: string[] = [];
  for (const match of source.matchAll(/\.(?:super)?[Rr]efine\(/gu)) {
    let depth = 1;
    let index = match.index + match[0].length;
    while (depth > 0 && index < source.length) {
      const char = source[index];
      if (char === "(") depth++;
      if (char === ")") depth--;
      index++;
    }
    bodies.push(source.slice(match.index, index));
  }
  return bodies;
}

describe("domain rules travel with the external input schema", () => {
  test("no rule reads club_id or confirmation — both are removed from the external schema", () => {
    const tools = join(import.meta.dir, "../src/tools");
    const offending: string[] = [];
    let rules = 0;
    for (const family of readdirSync(tools)) {
      let source: string;
      try { source = readFileSync(join(tools, family, "schemas.ts"), "utf8"); } catch { continue; }
      for (const body of ruleBodies(source)) {
        rules++;
        if (/\bclub_id\b|\bconfirmation\b/u.test(body)) offending.push(`${family}: ${body.slice(0, 120)}`);
      }
    }
    expect(rules).toBeGreaterThan(10);
    expect(offending).toEqual([]);
  });
});

describe("cai.finance.07.plan_copy — same source and target year", () => {
  const upstream: string[] = [];
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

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

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        upstream.push(new URL(request.url).pathname);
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

  async function call(input: Record<string, JsonValue>) {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: domainToolName("cai.finance.07.plan_copy"), arguments: { input, idempotency_key: "12345678-1234-4234-8234-123456789012" } } }),
    });
    return { status: response.status, text: await response.text() };
  }

  test("is refused as an input error with the rule's own sentence, before any request", async () => {
    const answer = await call({ year: 2026, source_year: 2026 });
    const body = JSON.parse(answer.text) as { result: { isError?: boolean; content: { text: string }[] } };
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0]!.text).toContain("Quell- und Zieljahr dürfen nicht dasselbe sein.");
    expect(answer.text).not.toContain("UNKNOWN_ERROR");
    expect(upstream).toEqual([]);
  });
});
