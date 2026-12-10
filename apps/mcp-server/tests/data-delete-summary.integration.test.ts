// cai.data.07.delete (Tom 2026-12-10, follow-up of #390): what the person sees
// before a file is deleted is the confirmation widget of the domain runtime, not
// the K12 preview. Its safe_summary names the file — name, type, size, folder —
// for soft_delete; hard_delete of a file in the trash names the id only.
// Through the real HTTP server and the domain runtime (DEV on 2026-12-10 showed
// only the generic sentence).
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
const FILE_ID = "a1111111-1111-4111-8111-111111111111";
const FILE_ODD = "a2222222-2222-4222-8222-222222222222";
const FILE_TRASHED = "a3333333-3333-4333-8333-333333333333";
const FOLDER_ID = "f1111111-1111-4111-8111-111111111111";
const deleteTool = domainToolName("cai.data.07.delete");

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    client_id: "https://provider.example/client.json",
    provider: null,
    club_id: clubId,
    scopes: ["club.read", "files.read", "files.write"],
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
    permissions: { read_files: true, write_files: true },
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

const file = (id: string, filename: string): Record<string, JsonValue> => ({
  id, club_id: clubId, filename, content_type: "application/pdf", size_bytes: 52_431, status: "ready",
  visibility: "club", context_type: "club", folder_id: FOLDER_ID, is_active: true, uploaded_at: "2026-12-01T10:00:00Z",
});

describe("cai.data.07.delete: the confirmation widget names the file", () => {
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
        if (url.pathname.endsWith(`/files/${FILE_ID}`) && request.method === "GET") return Response.json(file(FILE_ID, "Plakat Sommerfest.pdf"));
        if (url.pathname.endsWith(`/files/${FILE_ODD}`) && request.method === "GET") return Response.json(file(FILE_ODD, "IMG20231201123456.jpg"));
        if (url.pathname.endsWith(`/files/${FILE_TRASHED}`) && request.method === "GET") return Response.json({ detail: "File has been deleted" }, { status: 404 });
        if (request.method === "DELETE") return new Response(null, { status: 204 });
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

  const deletes = (id: string) => upstream.filter((entry) => entry.method === "DELETE" && entry.path.endsWith(`/files/${id}`)).length;
  const summaryOf = (answer: ToolAnswer) => ((answer.result.structuredContent.data as Record<string, JsonValue>).preview as Record<string, JsonValue>).safe_summary as string;
  const confirmationOf = (answer: ToolAnswer) => answer.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };

  test("soft_delete: the widget names name, type, size and folder, and nothing is deleted before the confirmation", async () => {
    const preview = await callTool(deleteTool, { input: { operation: "soft_delete", file_id: FILE_ID }, idempotency_key: "b1111111-1111-4111-8111-111111111111" });
    expect(preview.result.isError).not.toBe(true);
    expect(preview.result.structuredContent.widget).toBe("confirmation");
    const summary = summaryOf(preview);
    expect(summary).toBe(`Die Datei „Plakat Sommerfest.pdf“ (application/pdf, 51,2 KB, Ordner ${FOLDER_ID}) wird in den Papierkorb gelegt; mit cai.data.08.restore wiederherstellbar.`);
    expect(deletes(FILE_ID)).toBe(0);
    const confirmation = confirmationOf(preview);
    const confirmed = await callTool("action_confirm", confirmation);
    expect(confirmed.result.isError).not.toBe(true);
    expect(deletes(FILE_ID)).toBe(1);
  });

  test("a file name the widget would refuse as a raw value is left out, the preview still comes", async () => {
    const preview = await callTool(deleteTool, { input: { operation: "soft_delete", file_id: FILE_ODD }, idempotency_key: "b2222222-2222-4222-8222-222222222222" });
    expect(preview.result.isError).not.toBe(true);
    const summary = summaryOf(preview);
    expect(summary).not.toContain("IMG2023");
    expect(summary).toBe(`Die Datei (Name nicht angezeigt; application/pdf, 51,2 KB, Ordner ${FOLDER_ID}) wird in den Papierkorb gelegt; mit cai.data.08.restore wiederherstellbar.`);
    expect(deletes(FILE_ODD)).toBe(0);
  });

  test("hard_delete of a file in the trash: the widget names the id only", async () => {
    const preview = await callTool(deleteTool, { input: { operation: "hard_delete", file_id: FILE_TRASHED }, idempotency_key: "b3333333-3333-4333-8333-333333333333" });
    expect(preview.result.isError).not.toBe(true);
    expect(summaryOf(preview)).toBe(`Die Datei ${FILE_TRASHED} wird endgültig gelöscht; das ist nicht rückgängig zu machen.`);
    expect(deletes(FILE_TRASHED)).toBe(0);
  });
});
