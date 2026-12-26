// Decision 2026-12-07: changing rights and revoking a finance device need a preview and an
// explicit confirmation. cai.role.07.permission_set writes to the same route as the confirmed
// cai.role.08.permissions_show_apply (POST /roles/{role_id}/permissions/apply) and was the way
// around that confirmation; cai.role.09.assign hands a role to a member; device_revoke of
// cai.finance.40.crypto ends the finance access of a device. Through the real HTTP server and
// the domain runtime: the first call writes nothing and answers with a confirmation, only
// action_confirm sends the write.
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
import { K7_ACTION_DEFINITIONS } from "../src/tools/identity-club-member-team-role/definitions.ts";
import { HUB_ACTION_DEFINITIONS } from "../src/tools/finance/index.ts";

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "77777777-7777-4777-8777-777777777777";
const roleId = "12121212-1212-4212-8212-121212121212";
const memberId = "34343434-3434-4434-8434-343434343434";
const assignmentId = "56565656-5656-4656-8656-565656565656";
const deviceId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    client_id: "https://provider.example/client.json",
    provider: null,
    club_id: clubId,
    scopes: ["club.read", "admin.write", "finance.read", "finance.write"],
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
    permissions: { manage_roles: true, manage_finances: true },
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

const matrixAnswer = {
  role_id: roleId,
  mode: "patch",
  before: { manage_events: false },
  after: { manage_events: true },
  changed: ["manage_events"],
  changes: [{ permission_key: "manage_events", before: false, after: true }],
};

describe("decision 2026-12-07: rights and device revocation only after a confirmation", () => {
  const upstream: { method: string; path: string; body: string }[] = [];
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
        upstream.push({ method: request.method, path: url.pathname, body: await request.text() });
        const path = url.pathname;
        if (path === `/role/roles/${roleId}`) return Response.json({ id: roleId, club_id: clubId, name: "Kassier", is_protected: false });
        if (path === `/role/permissions/by-role/${roleId}`) return Response.json([{ permission_key: "manage_events", allowed: false }]);
        if (path === "/role/permission-definitions/") return Response.json([{ key: "manage_events", description: "Veranstaltungen verwalten", module: "event" }]);
        if (path === `/role/roles/${roleId}/permissions/apply` && request.method === "POST") return Response.json(matrixAnswer);
        if (path === `/role/member-role-assignments/by-member/${memberId}`) return Response.json([]);
        if (path === "/role/member-role-assignments/" && request.method === "POST") {
          return Response.json({ id: assignmentId, club_id: clubId, member_id: memberId, role_id: roleId, scope: "club", department_id: null, is_active: true }, { status: 201 });
        }
        if (path === "/finance/finance-crypto/me/devices" && request.method === "GET") {
          return Response.json({ devices: [{ id: deviceId, user_id: subjectId, kind: "cli", label: "Laptop Kasse", public_key: "B".repeat(87), created_at: "2026-12-05T10:00:00+00:00" }] });
        }
        if (path === `/finance/finance-crypto/me/devices/${deviceId}` && request.method === "DELETE") return new Response(null, { status: 204 });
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

  async function rpc(name: string, args: Record<string, JsonValue>): Promise<ToolAnswer> {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    expect(response.status).toBe(200);
    return JSON.parse(await response.text()) as ToolAnswer;
  }

  /** The call writes nothing and answers with the confirmation; action_confirm then writes. */
  async function previewThenConfirm(actionId: string, input: Record<string, JsonValue>, key: string, write: { method: string; path: string }) {
    const before = upstream.length;
    const shown = await rpc(domainToolName(actionId), { input, idempotency_key: key });
    expect(shown.result.isError).not.toBe(true);
    expect(shown.result.structuredContent.widget).toBe("confirmation");
    const writes = () => upstream.slice(before).filter((entry) => entry.method === write.method && entry.path === write.path);
    expect(writes()).toHaveLength(0);
    const confirmation = shown.result._meta?.["comvenio/confirmation"] as Record<string, JsonValue> | undefined;
    expect(confirmation).toBeDefined();
    const done = await rpc("action_confirm", confirmation!);
    expect(done.result.isError).not.toBe(true);
    expect(writes()).toHaveLength(1);
    return { shown, done };
  }

  test("cai.role.07.permission_set is a critical write like cai.role.08 on the same route", () => {
    const set = K7_ACTION_DEFINITIONS["cai.role.07.permission_set"];
    const apply = K7_ACTION_DEFINITIONS["cai.role.08.permissions_show_apply"];
    expect(set).toMatchObject({ risk_class: "critical_write", confirmation: "required", execution_gate: "write_safety" });
    expect({ risk_class: set.risk_class, confirmation: set.confirmation, execution_gate: set.execution_gate })
      .toEqual({ risk_class: apply.risk_class, confirmation: apply.confirmation, execution_gate: apply.execution_gate });
  });

  test("cai.role.09.assign is a critical write", () => {
    expect(K7_ACTION_DEFINITIONS["cai.role.09.assign"]).toMatchObject({ risk_class: "critical_write", confirmation: "required" });
  });

  test("device_revoke of cai.finance.40.crypto is a critical write, the other operations stay", () => {
    const ops = HUB_ACTION_DEFINITIONS["cai.finance.40.crypto"]!.operations;
    expect(ops.device_revoke).toMatchObject({ risk_class: "critical_write", execution_gate: "confirmation", required_scopes: ["finance.write"] });
    expect(ops.device_register).toMatchObject({ risk_class: "reversible_write", execution_gate: "write_safety" });
    expect(ops.unlock).toMatchObject({ risk_class: "read", execution_gate: "inline" });
  });

  test("unchanged by the decision: create, update and position_link of roles write directly", () => {
    for (const id of ["cai.role.03.create", "cai.role.04.update", "cai.role.12.position_link"] as const) {
      expect(K7_ACTION_DEFINITIONS[id]).toMatchObject({ risk_class: "reversible_write", confirmation: "none" });
    }
  });

  test("cai.role.07.permission_set: preview first, the matrix is applied only after action_confirm", async () => {
    const { done } = await previewThenConfirm(
      "cai.role.07.permission_set",
      { role_id: roleId, permission_key: "manage_events", allowed: true },
      "17171717-1717-4717-8717-171717171717",
      { method: "POST", path: `/role/roles/${roleId}/permissions/apply` },
    );
    const posted = upstream.filter((entry) => entry.method === "POST" && entry.path === `/role/roles/${roleId}/permissions/apply`).at(-1)!;
    expect(JSON.parse(posted.body)).toEqual({ values: { manage_events: true }, replace: false, expected_before: { manage_events: false } });
    expect(JSON.stringify(done.result.structuredContent)).toContain("manage_events");
  });

  test("cai.role.07 and cai.role.08 show the same kind of preview", async () => {
    const single = await rpc(domainToolName("cai.role.07.permission_set"), {
      input: { role_id: roleId, permission_key: "manage_events", allowed: true }, idempotency_key: "27272727-2727-4727-8727-272727272727",
    });
    const matrix = await rpc(domainToolName("cai.role.08.permissions_show_apply"), {
      input: { operation: "apply", role_id: roleId, values: [{ permission_key: "manage_events", allowed: true }] }, idempotency_key: "28282828-2828-4828-8828-282828282828",
    });
    const shape = (answer: ToolAnswer) => {
      const data = answer.result.structuredContent.data as { preview: Record<string, JsonValue> };
      return { widget: answer.result.structuredContent.widget, keys: Object.keys(data.preview).sort(), impact: Object.keys((data.preview.impact ?? {}) as object).sort() };
    };
    expect(shape(single)).toEqual(shape(matrix));
  });

  test("cai.role.09.assign: preview first, the assignment is created only after action_confirm", async () => {
    await previewThenConfirm(
      "cai.role.09.assign",
      { member_id: memberId, role_id: roleId, scope: "club" },
      "19191919-1919-4919-8919-191919191919",
      { method: "POST", path: "/role/member-role-assignments/" },
    );
  });

  test("device_revoke: preview names the device, the DELETE goes out only after action_confirm", async () => {
    const { shown } = await previewThenConfirm(
      "cai.finance.40.crypto",
      { operation: "device_revoke", device_id: deviceId },
      "40404040-4040-4040-8040-404040404040",
      { method: "DELETE", path: `/finance/finance-crypto/me/devices/${deviceId}` },
    );
    expect(JSON.stringify(shown.result.structuredContent)).toContain("Laptop Kasse");
    // The service ends the access of the device in every club (B-2026-12-22-28-388).
    expect(JSON.stringify(shown.result.structuredContent)).toContain("auch nicht in anderen Vereinen");
  });
});
