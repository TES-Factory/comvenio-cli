import { afterEach, describe, expect, test } from "bun:test";
import type { CimdClientPin } from "@comvenio/auth";
import { OAUTH_SCOPE_VALUES } from "@comvenio/connector-contracts";

import {
  createMcpDeploymentCandidate,
  readMcpProcessConfig,
} from "../src/bootstrap.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import type { McpHttpServer } from "../src/http/server.ts";
import {
  mcpStartupFailureRecord,
  serializeMcpStartupFailure,
} from "../src/startup-diagnostics.ts";
import { NEWS_WIDGET_ASSET_PATH } from "../src/widgets/news/resource.ts";

let activeServer: McpHttpServer | null = null;
const sharedStateEncryptionKey = "A".repeat(43);

afterEach(async () => {
  if (activeServer) await activeServer.drain(2_000);
  activeServer = null;
  globalThis.fetch = outward;
});

/** The two services the readiness asks, healthy; the server under test itself is on this machine. */
const outward = globalThis.fetch;
const healthyServices = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  return ["https://api.comvenio.app/auth/.well-known/oauth-authorization-server", "https://api.comvenio.app/role/health"].includes(url)
    ? Response.json({})
    : outward(input, init);
}) as unknown as typeof fetch;

describe("production MCP process bootstrap", () => {
  test("classifies startup failures without logging secrets or connection targets", () => {
    expect(mcpStartupFailureRecord(
      new Error("MCP_SHARED_STATE_REDIS_URL ist für Production erforderlich."),
    )).toEqual({
      event: "comvenio_mcp_start_failed",
      reason: "invalid_runtime_configuration",
      configuration_field: "MCP_SHARED_STATE_REDIS_URL",
    });

    const redisError = Object.assign(
      new Error("connect ECONNREFUSED redis.internal:6379"),
      { code: "ECONNREFUSED" },
    );
    expect(mcpStartupFailureRecord(redisError)).toEqual({
      event: "comvenio_mcp_start_failed",
      reason: "shared_state_unavailable",
      error_code: "ECONNREFUSED",
    });
    expect(JSON.stringify(mcpStartupFailureRecord(redisError))).not.toContain("redis.internal");
    expect(serializeMcpStartupFailure(redisError)).toBe(
      "{\"event\":\"comvenio_mcp_start_failed\",\"reason\":\"shared_state_unavailable\",\"error_code\":\"ECONNREFUSED\"}\n",
    );
    expect(serializeMcpStartupFailure(redisError)).not.toContain("redis.internal");

    const listenerError = Object.assign(
      new Error("listen EADDRINUSE: address already in use"),
      { code: "EADDRINUSE" },
    );
    expect(mcpStartupFailureRecord(listenerError)).toEqual({
      event: "comvenio_mcp_start_failed",
      reason: "listener_unavailable",
      error_code: "EADDRINUSE",
    });
  });

  test("derives a strict production host allowlist and Railway port", () => {
    const config = readMcpProcessConfig({
      PORT: "8080",
      RAILWAY_PUBLIC_DOMAIN: "comvenio-cli-production.up.railway.app",
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      MCP_EDGE_SHARED_SECRET: "test-only-mcp-edge-secret-32-characters",
      MCP_SHARED_STATE_ENCRYPTION_KEY: sharedStateEncryptionKey,
      MCP_SHARED_STATE_REDIS_URL: "rediss://redis.example.test:6380/0",
      MCP_RELEASE_SCOPE: "full_connector_v1",
      INTERNAL_API_KEY: "test-internal-key",
      MCP_PROD_ALLOWED_HOSTS: "mcp-review.comvenio.app",
      MCP_PROD_ALLOWED_ORIGINS: "https://chatgpt.com,https://claude.ai",
    });
    const {
      cimd_client_pins: rawClientPins,
      ...processConfig
    } = config;
    const clientPins = rawClientPins as {
      contract_version: "1.0.0";
      release_state: string;
      pins: CimdClientPin[];
    };

    expect(processConfig).toEqual({
      environment: "production",
      host: "0.0.0.0",
      port: 8080,
      public_origin: "https://mcp.comvenio.app",
      cli_oauth_client_id: "https://api.comvenio.app/auth/oauth/clients/comvenio-cli",
      cli_oauth_resource: "https://mcp.comvenio.app/cli",
      edge_shared_secret: "test-only-mcp-edge-secret-32-characters",
      api_base_url: "https://api.comvenio.app",
      auth_base_url: "https://api.comvenio.app/auth",
      internal_api_key: "test-internal-key",
      openai_apps_challenge_token: null,
      release_scope: "full_connector_v1",
      shared_state_encryption_key: sharedStateEncryptionKey,
      shared_state_redis_url: "rediss://redis.example.test:6380/0",
      allowed_hosts: [
        "mcp.comvenio.app",
        "comvenio-cli-production.up.railway.app",
        "healthcheck.railway.app",
        "mcp-review.comvenio.app",
      ],
      allowed_origins: ["https://chatgpt.com", "https://claude.ai"],
      jobs_files: null,
      jobs_files_missing: [
        "JOB_BINDING_SECRET",
        "MCP_CLAMD_HOST",
        "MCP_CLAMD_PORT",
        "MCP_UPLOAD_S3_ACCESS_KEY_ID",
        "MCP_UPLOAD_S3_BUCKET",
        "MCP_UPLOAD_S3_ENDPOINT",
        "MCP_UPLOAD_S3_REGION",
        "MCP_UPLOAD_S3_SECRET_ACCESS_KEY",
      ],
    });
    expect(clientPins.contract_version).toBe("1.0.0");
    expect(clientPins.release_state).toBe("BLOCKED");
    expect(clientPins.pins).toHaveLength(1);
    expect(clientPins.pins[0]?.provider).toBe("openai");
    expect(clientPins.pins[0]?.enabled).toBe(true);
    expect(clientPins.pins[0]?.allowed_scopes).toEqual([...OAUTH_SCOPE_VALUES]);
  });

  test("rejects invalid ports and duplicate allowlist entries", () => {
    expect(() => readMcpProcessConfig({
      PORT: "0",
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      MCP_EDGE_SHARED_SECRET: "test-only-mcp-edge-secret-32-characters",
      MCP_SHARED_STATE_ENCRYPTION_KEY: sharedStateEncryptionKey,
      MCP_SHARED_STATE_REDIS_URL: "redis://redis.example.test:6379/0",
      INTERNAL_API_KEY: "test-internal-key",
    })).toThrow("PORT");
    expect(() => readMcpProcessConfig({
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      MCP_EDGE_SHARED_SECRET: "test-only-mcp-edge-secret-32-characters",
      MCP_SHARED_STATE_ENCRYPTION_KEY: sharedStateEncryptionKey,
      MCP_SHARED_STATE_REDIS_URL: "redis://redis.example.test:6379/0",
      INTERNAL_API_KEY: "test-internal-key",
      MCP_PROD_ALLOWED_HOSTS: "mcp.example.test,mcp.example.test",
    })).toThrow("doppelte");
    expect(() => readMcpProcessConfig({
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      MCP_EDGE_SHARED_SECRET: "test-only-mcp-edge-secret-32-characters",
      MCP_SHARED_STATE_ENCRYPTION_KEY: sharedStateEncryptionKey,
      MCP_SHARED_STATE_REDIS_URL: "redis://redis.example.test:6379/0",
      INTERNAL_API_KEY: "test-internal-key",
      MCP_RELEASE_SCOPE: "all",
    })).toThrow("MCP_RELEASE_SCOPE");
    expect(readMcpProcessConfig({
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      MCP_EDGE_SHARED_SECRET: "test-only-mcp-edge-secret-32-characters",
      MCP_SHARED_STATE_ENCRYPTION_KEY: sharedStateEncryptionKey,
      MCP_SHARED_STATE_REDIS_URL: "redis://redis.example.test:6379/0",
      INTERNAL_API_KEY: "test-internal-key",
      MCP_RELEASE_SCOPE: "club_agent_bridge_v1",
    }).release_scope).toBe("club_agent_bridge_v1");
  });

  test("requires a strong edge secret in production", () => {
    expect(() => readMcpProcessConfig({
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      INTERNAL_API_KEY: "test-internal-key",
    })).toThrow("MCP_EDGE_SHARED_SECRET");
    expect(() => readMcpProcessConfig({
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      MCP_EDGE_SHARED_SECRET: "too-short",
      INTERNAL_API_KEY: "test-internal-key",
    })).toThrow("MCP_EDGE_SHARED_SECRET");
  });

  test("requires a shared Redis state store in production", () => {
    expect(() => readMcpProcessConfig({
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      MCP_EDGE_SHARED_SECRET: "test-only-mcp-edge-secret-32-characters",
      INTERNAL_API_KEY: "test-internal-key",
    })).toThrow("MCP_SHARED_STATE_REDIS_URL");
    expect(() => readMcpProcessConfig({
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      MCP_EDGE_SHARED_SECRET: "test-only-mcp-edge-secret-32-characters",
      MCP_SHARED_STATE_REDIS_URL: "https://redis.example.test",
      INTERNAL_API_KEY: "test-internal-key",
    })).toThrow("MCP_SHARED_STATE_REDIS_URL");
    expect(() => readMcpProcessConfig({
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      MCP_EDGE_SHARED_SECRET: "test-only-mcp-edge-secret-32-characters",
      MCP_SHARED_STATE_REDIS_URL: "redis://redis.example.test:6379/0",
      INTERNAL_API_KEY: "test-internal-key",
    })).toThrow("MCP_SHARED_STATE_ENCRYPTION_KEY");
    expect(() => readMcpProcessConfig({
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      MCP_EDGE_SHARED_SECRET: "test-only-mcp-edge-secret-32-characters",
      MCP_SHARED_STATE_ENCRYPTION_KEY: "too-short",
      MCP_SHARED_STATE_REDIS_URL: "redis://redis.example.test:6379/0",
      INTERNAL_API_KEY: "test-internal-key",
    })).toThrow("MCP_SHARED_STATE_ENCRYPTION_KEY");
  });

  test("requires an explicit release scope in production", () => {
    expect(() => readMcpProcessConfig({
      MCP_PUBLIC_ORIGIN: "https://mcp.comvenio.app",
      MCP_EDGE_SHARED_SECRET: "test-only-mcp-edge-secret-32-characters",
      MCP_SHARED_STATE_ENCRYPTION_KEY: sharedStateEncryptionKey,
      MCP_SHARED_STATE_REDIS_URL: "redis://redis.example.test:6379/0",
      INTERNAL_API_KEY: "test-internal-key",
    })).toThrow("MCP_RELEASE_SCOPE");
  });

  test("starts on TCP, serves health and OAuth metadata, and stays fail-closed", async () => {
    globalThis.fetch = healthyServices;
    activeServer = createMcpDeploymentCandidate({
      environment: "production",
      host: "0.0.0.0",
      port: 8080,
      public_origin: "https://mcp.comvenio.app",
      cli_oauth_client_id: "https://api.comvenio.app/auth/oauth/clients/comvenio-cli",
      cli_oauth_resource: "https://mcp.comvenio.app/cli",
      edge_shared_secret: "test-only-mcp-edge-secret-32-characters",
      shared_state_encryption_key: sharedStateEncryptionKey,
      shared_state_redis_url: "redis://redis.example.test:6379/0",
      api_base_url: "https://api.comvenio.app",
      auth_base_url: "https://api.comvenio.app/auth",
      internal_api_key: "test-internal-key",
      openai_apps_challenge_token: "openai-domain-proof-token",
      cimd_client_pins: { contract_version: "1.0.0", release_state: "BLOCKED", pins: [] },
      release_scope: "personal_productivity_v1",
      allowed_hosts: ["127.0.0.1", "healthcheck.railway.app"],
      allowed_origins: [],
      jobs_files: null,
      jobs_files_missing: [],
    }, new InMemoryDomainStateStore());
    const address = await activeServer.listen(0, "127.0.0.1");
    const base = `http://127.0.0.1:${address.port}`;

    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok" });

    const railwayHealth = await fetch(`${base}/health`, {
      headers: { host: "healthcheck.railway.app" },
    });
    expect(railwayHealth.status).toBe(200);

    const rejectedHost = await fetch(`${base}/health`, {
      headers: { host: "attacker.example" },
    });
    expect(rejectedHost.status).toBe(403);

    const directMetadata = await fetch(`${base}/.well-known/oauth-protected-resource`);
    expect(directMetadata.status).toBe(403);

    const edgeHeaders = { "x-comvenio-edge-secret": "test-only-mcp-edge-secret-32-characters" };
    const metadata = await fetch(`${base}/.well-known/oauth-protected-resource`, {
      headers: edgeHeaders,
    });
    expect(metadata.status).toBe(200);
    expect(await metadata.json()).toEqual(expect.objectContaining({
      resource: "https://mcp.comvenio.app",
      authorization_servers: ["https://api.comvenio.app/auth"],
      resource_documentation: "https://www.comvenio.app/datenschutz",
    }));
    const cliMetadata = await fetch(
      `${base}/.well-known/oauth-protected-resource/cli`,
      { headers: edgeHeaders },
    );
    expect(cliMetadata.status).toBe(200);
    expect(await cliMetadata.json()).toEqual(expect.objectContaining({
      resource: "https://mcp.comvenio.app/cli",
      authorization_servers: ["https://api.comvenio.app/auth"],
      resource_documentation: "https://www.comvenio.app/datenschutz",
    }));

    const challenge = await fetch(`${base}/.well-known/openai-apps-challenge`, {
      headers: edgeHeaders,
    });
    expect(challenge.status).toBe(200);
    expect(challenge.headers.get("cache-control")).toBe("no-store");
    expect(await challenge.text()).toBe("openai-domain-proof-token");

    const directWidgetAsset = await fetch(`${base}${NEWS_WIDGET_ASSET_PATH}`);
    expect(directWidgetAsset.status).toBe(403);
    const widgetAsset = await fetch(`${base}${NEWS_WIDGET_ASSET_PATH}`, { headers: edgeHeaders });
    expect(widgetAsset.status).toBe(200);

    const readiness = await fetch(`${base}/ready`, { headers: edgeHeaders });
    expect(readiness.status).toBe(503);
    expect(await readiness.json()).toEqual({ status: "not_ready" });

    // Railway's healthcheck sends no edge secret: /health/ready stays open and
    // reveals nothing but ready or not_ready.
    const deployReadiness = await fetch(`${base}/health/ready`, {
      headers: { host: "healthcheck.railway.app" },
    });
    expect([200, 503]).toContain(deployReadiness.status);
    expect(Object.keys(await deployReadiness.json() as object)).toEqual(["status"]);
    expect(deployReadiness.headers.get("cache-control")).toBe("no-store");

    const initialize = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        ...edgeHeaders,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "bootstrap-contract-test", version: "1.0.0" },
        },
      }),
    });
    expect(initialize.status).toBe(200);
    expect(await initialize.json()).toEqual(expect.objectContaining({
      jsonrpc: "2.0",
      id: 1,
      result: expect.objectContaining({
        serverInfo: { name: "comvenio-mcp-server", version: "1.0.0" },
      }),
    }));

    const resources = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        ...edgeHeaders,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "resources/list", params: {} }),
    });
    expect(resources.status).toBe(200);
    const listed = (await resources.json() as { result: { resources: Array<{ uri: string }> } }).result.resources
      .map((resource) => resource.uri);
    // The two widgets plus the public help articles (05-ki-zugang), nothing else.
    expect(listed.filter((uri) => !uri.startsWith("comvenio://hilfe/"))).toEqual([
      "ui://comvenio/event-calendar",
      "ui://comvenio/news",
    ]);
    expect(listed).toContain("comvenio://hilfe/de/fehler/scope-required");

    const widget = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        ...edgeHeaders,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "resources/read",
        params: { uri: "ui://comvenio/news" },
      }),
    });
    expect(widget.status).toBe(200);
    expect(await widget.json()).toMatchObject({
      result: {
        contents: [{
          uri: "ui://comvenio/news",
          mimeType: "text/html;profile=mcp-app",
        }],
      },
    });
  });
});
