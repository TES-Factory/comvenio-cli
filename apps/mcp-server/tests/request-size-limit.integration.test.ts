// The connector takes at most 256 KiB of JSON per request (decision 2026-12-11). Before, the JSON
// parser that the MCP SDK's createMcpExpressApp mounts applied (express.json() without a limit
// option, body-parser default "100kb"): a larger call (a festival page skeleton with inline SVG
// over cai.event.35, test festival on DEV 2026-12-10) ended in the server's generic error handler
// as VALIDATION_FAILED "Die Anfrage ist ungültig." without a reason. The connector mounts its own
// parser now, and the answer names the limit and the size in the form the CLI shows as the reason
// (structured `error`, public `code`, `detail`).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import {
  ExactProviderHintResolver,
  McpHttpServer,
  NullTelemetrySink,
  type AuthenticatedConnectorPrincipal,
  type McpRuntimeOptions,
} from "../src/http/index.ts";
import { CONNECTOR_REQUEST_LIMIT_BYTES } from "../src/http/server.ts";
import { createRuntimeAccessPolicy, createRuntimeServer } from "../src/runtime-tools.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { ConnectorClientError } from "../../../src/mcp/client.ts";
import { formatCliError, toPublicError } from "../../../src/errors.ts";

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "77777777-7777-4777-8777-777777777777";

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

describe("the request size limit of the connector", () => {
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  beforeAll(async () => {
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
        domain_state_store: store,
        environment: "development",
        api_base_url: "http://127.0.0.1:9",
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
    }
  });

  /** A tools/list request padded to exactly `bytes` bytes of UTF-8 JSON. */
  function body(bytes: number): string {
    const head = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { pad: "" } } });
    const pad = "x".repeat(bytes - new TextEncoder().encode(head).length);
    const text = head.replace('"pad":""', `"pad":"${pad}"`);
    expect(new TextEncoder().encode(text).length).toBe(bytes);
    return text;
  }

  const post = (text: string) => fetch(`${baseUrl}/cli`, {
    method: "POST",
    headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
    body: text,
  });

  test("the limit is 256 KiB", () => {
    expect(CONNECTOR_REQUEST_LIMIT_BYTES).toBe(256 * 1024);
  });

  test("200 KiB and a request at the limit reach the MCP server", async () => {
    expect((await post(body(200 * 1024))).status).toBe(200);
    expect((await post(body(CONNECTOR_REQUEST_LIMIT_BYTES))).status).toBe(200);
  });

  test("one byte more is refused with 413", async () => {
    expect((await post(body(CONNECTOR_REQUEST_LIMIT_BYTES + 1))).status).toBe(413);
  });

  test("300 KiB is refused with 413, and the answer names the limit and the size", async () => {
    const size = 300 * 1024;
    const response = await post(body(size));
    expect(response.status).toBe(413);
    const payload = await response.json() as { error: { message: string; data: Record<string, unknown> } };
    expect(payload.error.data.code).toBe("VALIDATION_FAILED");
    expect(payload.error.data.error).toBe("validation_failed");
    expect(payload.error.data.retryable).toBe(false);
    expect(payload.error.data.limit_bytes).toBe(CONNECTOR_REQUEST_LIMIT_BYTES);
    expect(payload.error.data.size_bytes).toBe(size);
    const detail = String(payload.error.data.detail);
    expect(detail).toContain("307200 Bytes");
    expect(detail).toContain("262144 Bytes (256 KiB)");
    expect(payload.error.message).toContain("262144 Bytes");

    // The CLI shows the reason under the public error (src/errors.ts toPublicError).
    const shown = toPublicError(new ConnectorClientError(payload.error.message, payload.error.data), { lang: "de" });
    expect(shown.code).toBe("VALIDATION_FAILED");
    expect(shown.detail).toBe(detail);
    expect(formatCliError(shown)).toContain("307200 Bytes");
  });

  test("a broken JSON body keeps its own answer", async () => {
    const response = await post("{\"jsonrpc\":");
    expect(response.status).toBe(400);
    const payload = await response.json() as { error: { message: string } };
    expect(payload.error.message).toBe("Der JSON-Request ist ungültig.");
  });
});
