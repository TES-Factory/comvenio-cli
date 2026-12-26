// Contract finance-key-grant-cli v1 § 2, § 5, § 6, § 8 T1 (and T3 for the connector): the two
// operations waiting_devices and grant_add of cai.finance.40.crypto. Unit level through the
// FinanceToolSet with the real confirmation policy (binding A3, refusals A4), and through the real
// HTTP server and domain runtime for the preview, action_confirm and the absence of `wrapped` in
// every answer and log line (A1).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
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
import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { createK14ToolSet, HUB_ACTION_DEFINITIONS } from "../src/tools/finance/index.ts";
import { HUB_ACTION_SCHEMAS } from "../src/tools/finance/hub.ts";

const ACTION = "cai.finance.40.crypto";
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const actorId = "77777777-7777-4777-8777-777777777777";
const targetUser = "12121212-1212-4212-8212-121212121212";
const deviceId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const otherDevice = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const grantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const departmentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
// The sealed grant as the CLI sends it (b64u): unique enough to grep for in every answer and log.
const WRAPPED = `AgWRAPPED${"Q".repeat(60)}SENTINEL${"Z".repeat(40)}`;
const PUBLIC_KEY = `B${"K".repeat(86)}`;

const waitingDevice = { id: deviceId, user_id: targetUser, kind: "browser", label: "Browser Prüfer", public_key: PUBLIC_KEY, created_at: "2026-12-15T08:00:00+00:00", revoked_at: null };
const accessList = {
  grants: [{ id: "99999999-9999-4999-8999-999999999999", kind: "device", user_id: actorId, device_id: otherDevice, credential_id: null, created_at: "2026-12-01T08:00:00+00:00", created_by: actorId }],
  has_recovery: true,
  recovery: { id: "98989898-9898-4898-8898-989898989898", kind: "recovery", user_id: null, device_id: null, credential_id: null, created_at: "2026-12-01T08:00:00+00:00", created_by: actorId },
  devices: [{ id: otherDevice, user_id: actorId, kind: "cli", label: "CLI Kasse", public_key: PUBLIC_KEY, created_at: "2026-12-01T08:00:00+00:00" }],
  waiting_devices: [waitingDevice],
};
const grantInput = { club_id: clubId, operation: "grant_add", grant_id: grantId, user_id: targetUser, device_id: deviceId, wrapped: WRAPPED };

const context: RequestContext = {
  request_id: "76767676-7676-4767-8767-767676767676",
  surface: "mcp",
  provider: "anthropic",
  subject_id: actorId,
  oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: clubId,
  department_id: null,
  scopes: ["finance.read", "finance.write"],
  capability_version: "test-1",
  locale: "de-DE",
  timezone: "Europe/Berlin",
};
const snapshot: CapabilitySnapshot = {
  member_id: actorId,
  subject_id: actorId,
  club_id: clubId,
  department_ids: [departmentId],
  permissions: { manage_finances: true },
  sources: [],
  capability_version: "test-1",
  generated_at: "2026-12-15T00:00:00Z",
  observed_at: "2026-12-15T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
};
const allowWrites = { async execute(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };

function recording(handler: (request: ComvenioApiRequest) => JsonValue | Promise<JsonValue>) {
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> { calls.push(request); return await handler(request) as T; },
  };
  return { calls, client };
}
function service(answer: (request: ComvenioApiRequest) => JsonValue | Promise<JsonValue> = () => ({ id: grantId, kind: "device", user_id: targetUser, device_id: deviceId, credential_id: null, created_at: "2026-12-15T09:00:00+00:00", created_by: actorId })) {
  return recording((request) => (request.method === "GET" && request.path.endsWith("/members-with-access") ? accessList : answer(request)));
}
const posts = (calls: ComvenioApiRequest[]) => calls.filter((call) => call.method === "POST");

describe("finance-key-grant-cli v1 § 2: definitions", () => {
  test("waiting_devices reads with finance.read, grant_add is critical with finance.write; both club-wide", () => {
    const ops = HUB_ACTION_DEFINITIONS[ACTION]!.operations;
    expect(ops.waiting_devices).toMatchObject({ risk_class: "read", execution_gate: "inline", required_scopes: ["finance.read"] });
    expect(ops.waiting_devices!.permission_policy.department_scope).toBe("forbidden");
    expect(ops.waiting_devices!.backend_routes).toEqual([{ method: "GET", service: "finance", normalized_path_template: "/finance-crypto/clubs/{club_id}/members-with-access", purpose: "read" }]);
    expect(ops.grant_add).toMatchObject({ risk_class: "critical_write", execution_gate: "confirmation", required_scopes: ["finance.write"] });
    expect(ops.grant_add!.permission_policy.department_scope).toBe("forbidden");
    expect(ops.grant_add!.backend_routes).toEqual([
      { method: "GET", service: "finance", normalized_path_template: "/finance-crypto/clubs/{club_id}/members-with-access", purpose: "preflight" },
      { method: "POST", service: "finance", normalized_path_template: "/finance-crypto/clubs/{club_id}/grants", purpose: "mutation" },
    ]);
  });

  test("the input is strict: UUIDs, wrapped as b64u of at most 4096 characters, no kind, no department", () => {
    const input = HUB_ACTION_SCHEMAS[ACTION]!.input;
    expect(input.safeParse(grantInput).success).toBe(true);
    expect(input.safeParse({ ...grantInput, wrapped: "A".repeat(4096) }).success).toBe(true);
    expect(input.safeParse({ ...grantInput, wrapped: "A".repeat(4097) }).success).toBe(false);
    expect(input.safeParse({ ...grantInput, wrapped: "AB+/=" }).success).toBe(false);
    expect(input.safeParse({ ...grantInput, wrapped: "" }).success).toBe(false);
    expect(input.safeParse({ ...grantInput, device_id: "geraet" }).success).toBe(false);
    expect(input.safeParse({ ...grantInput, kind: "recovery" }).success).toBe(false);
    expect(input.safeParse({ ...grantInput, department_id: departmentId }).success).toBe(false);
    const { user_id: _user, ...withoutUser } = grantInput;
    expect(input.safeParse(withoutUser).success).toBe(false);
    expect(input.safeParse({ club_id: clubId, operation: "waiting_devices" }).success).toBe(true);
    expect(input.safeParse({ club_id: clubId, operation: "waiting_devices", device_id: deviceId }).success).toBe(false);
  });

  test("§ 5: the codes reach the CLI", () => {
    for (const code of ["grant_manage_required", "target_has_no_finance_right", "device_not_waiting"]) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
  });
});

// B-2026-12-22-28-386: every finance command of a club with encryption asks for a paired device,
// also a read. The service keeps both routes to the devices of the caller.
describe("the own device with the reading finance right", () => {
  const with_ = (permissions: Record<string, boolean>): CapabilitySnapshot => ({ ...snapshot, permissions });
  const reader = with_({ view_finances: true });
  const ownDevice = { id: deviceId, user_id: actorId, kind: "cli", label: "CLI Leserin", public_key: PUBLIC_KEY, created_at: "2026-12-26T08:00:00+00:00" };
  const register = { club_id: clubId, operation: "device_register", label: "CLI Leserin", public_key: PUBLIC_KEY };
  const revoke = { club_id: clubId, operation: "device_revoke", device_id: deviceId };
  const own = () => recording((request) => (request.method === "GET" ? { devices: [ownDevice] } : request.method === "POST" ? ownDevice : null));

  test("view_finances registers its own device", async () => {
    const { calls, client } = own();
    const answer = await createK14ToolSet({ client, write_safety: allowWrites }).execute({ action_id: ACTION, input: register, context, capability_snapshot: reader });
    expect(answer.status).not.toBe("confirmation_required");
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual(["POST /finance-crypto/me/devices"]);
  });

  test("view_finances revokes its own device, with preview and confirmation", async () => {
    const { calls, client } = own();
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const shown = await finance.execute({ action_id: ACTION, input: revoke, context, capability_snapshot: reader });
    expect(shown.status).toBe("confirmation_required");
    expect(calls.every((call) => call.method === "GET")).toBe(true);
    const { preview_id, confirmation_token } = (shown.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
    await finance.execute({ action_id: ACTION, input: { ...revoke, confirmation: { preview_id, confirmation_token } }, context, capability_snapshot: reader });
    expect(calls.filter((call) => call.method !== "GET").map((call) => `${call.method} ${call.path}`)).toEqual([`DELETE /finance-crypto/me/devices/${deviceId}`]);
  });

  test("without a finance right, without finance.write and for a foreign device nothing is sent", async () => {
    const { calls, client } = own();
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    for (const input of [register, revoke]) {
      await expect(finance.execute({ action_id: ACTION, input, context, capability_snapshot: with_({ manage_events: true }) })).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      await expect(finance.execute({ action_id: ACTION, input, context: { ...context, scopes: ["finance.read"] }, capability_snapshot: reader })).rejects.toBeDefined();
    }
    await expect(finance.execute({ action_id: ACTION, input: grantInput, context, capability_snapshot: reader })).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(calls).toHaveLength(0);
  });

  test("no other writing step of the finance area opens with view_finances", () => {
    const open = Object.values(HUB_ACTION_DEFINITIONS).flatMap((definition) => Object.values(definition.operations)
      .filter((operation) => operation.risk_class !== "read" && operation.permission_policy.any_of.includes("view_finances"))
      .map((operation) => `${definition.action_id} ${operation.operation}`));
    expect(open).toEqual([`${ACTION} device_register`, `${ACTION} device_revoke`]);
    for (const name of ["device_register", "device_revoke"]) expect(HUB_ACTION_DEFINITIONS[ACTION]!.operations[name]!.required_scopes).toEqual(["finance.write"]);
  });
});

describe("finance-key-grant-cli v1 § 2: waiting_devices", () => {
  test("answers only the waiting devices with id, user_id, kind, label, public_key, created_at", async () => {
    const { calls, client } = service();
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const answer = await finance.execute({ action_id: ACTION, input: { club_id: clubId, operation: "waiting_devices" }, context, capability_snapshot: snapshot });
    expect(answer.result).toEqual({ waiting_devices: [{ id: deviceId, user_id: targetUser, kind: "browser", label: "Browser Prüfer", public_key: PUBLIC_KEY, created_at: "2026-12-15T08:00:00+00:00" }] });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /finance-crypto/clubs/${clubId}/members-with-access`]);
  });

  test("not in a department context", async () => {
    const { calls, client } = service();
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({ action_id: ACTION, input: { club_id: clubId, operation: "waiting_devices" }, context: { ...context, department_id: departmentId }, capability_snapshot: snapshot })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe("finance-key-grant-cli v1 § 2, A3, A4: grant_add", () => {
  test("the preview names person and device, sends nothing and carries neither wrapped nor the public key", async () => {
    const { calls, client } = service();
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const answer = await finance.execute({ action_id: ACTION, input: grantInput, context, capability_snapshot: snapshot });
    expect(answer.status).toBe("confirmation_required");
    const preview = (answer.result as { preview: { summary: string; safe_summary: string; effects: Record<string, JsonValue>[] } }).preview;
    expect(preview.summary).toBe("crypto: grant_add");
    expect(preview.effects).toContainEqual({ type: "device_grant", action_id: ACTION, operation: "grant_add", grant_id: grantId, device_id: deviceId, user_id: targetUser, device_read: true, label: "Browser Prüfer", kind: "browser", created_at: "2026-12-15T08:00:00+00:00", opens_finance_access: true });
    expect(preview.safe_summary).toContain("Browser Prüfer");
    expect(preview.safe_summary).toContain(targetUser);
    expect(preview.safe_summary).toContain("2026-12-15");
    expect(posts(calls)).toHaveLength(0);
    expect(JSON.stringify(answer)).not.toContain(WRAPPED);
    expect(JSON.stringify(answer)).not.toContain(PUBLIC_KEY);
  });

  test("without the device in the waiting list: 404 device_not_waiting, nothing sent", async () => {
    const { calls, client } = service();
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({ action_id: ACTION, input: { ...grantInput, device_id: otherDevice }, context, capability_snapshot: snapshot }))
      .rejects.toMatchObject({ code: "NOT_FOUND", detail: "device_not_waiting" });
    // A device that waits for another person is not the one named either.
    await expect(finance.execute({ action_id: ACTION, input: { ...grantInput, user_id: actorId }, context, capability_snapshot: snapshot }))
      .rejects.toMatchObject({ code: "NOT_FOUND", detail: "device_not_waiting" });
    expect(posts(calls)).toHaveLength(0);
  });

  test("the confirmation sends exactly {id, kind: device, user_id, device_id, wrapped} and answers without wrapped", async () => {
    // A service that echoed the sealed grant: the answer still leaves without it.
    const { calls, client } = service(() => ({ id: grantId, kind: "device", user_id: targetUser, device_id: deviceId, credential_id: null, created_at: "2026-12-15T09:00:00+00:00", created_by: actorId, wrapped: WRAPPED }));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const shown = await finance.execute({ action_id: ACTION, input: grantInput, context, capability_snapshot: snapshot });
    const { preview_id, confirmation_token } = (shown.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
    const done = await finance.execute({ action_id: ACTION, input: { ...grantInput, confirmation: { preview_id, confirmation_token } }, context, capability_snapshot: snapshot });
    expect(done.status).toBe("completed");
    expect(done.result).toEqual({ id: grantId, kind: "device", user_id: targetUser, device_id: deviceId, created_at: "2026-12-15T09:00:00+00:00" });
    expect(posts(calls)).toHaveLength(1);
    expect(posts(calls)[0]!.path).toBe(`/finance-crypto/clubs/${clubId}/grants`);
    expect(posts(calls)[0]!.body).toEqual({ id: grantId, kind: "device", user_id: targetUser, device_id: deviceId, wrapped: WRAPPED });
    expect(JSON.stringify(done)).not.toContain(WRAPPED);
  });

  test("A3: the confirmation is bound to device_id, grant_id and wrapped of the preview", async () => {
    for (const change of [{ device_id: otherDevice }, { grant_id: "abababab-abab-4bab-8bab-abababababab" }, { wrapped: `${WRAPPED}X` }]) {
      const { calls, client } = recording((request): JsonValue => (request.method === "GET" ? { ...accessList, waiting_devices: [waitingDevice, { ...waitingDevice, id: otherDevice }] } : { id: grantId, kind: "device", user_id: targetUser, device_id: deviceId, created_at: null }));
      const finance = createK14ToolSet({ client, write_safety: allowWrites });
      const shown = await finance.execute({ action_id: ACTION, input: grantInput, context, capability_snapshot: snapshot });
      const { preview_id, confirmation_token } = (shown.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
      await expect(finance.execute({ action_id: ACTION, input: { ...grantInput, ...change, confirmation: { preview_id, confirmation_token } }, context, capability_snapshot: snapshot }))
        .rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
      expect(posts(calls)).toHaveLength(0);
    }
  });

  test("A4: 403 and 423 end the call with their code; the connector sends once and tries nothing else", async () => {
    const refusals: [number, string, string][] = [
      [403, "PERMISSION_DENIED", "grant_manage_required"],
      [403, "PERMISSION_DENIED", "target_has_no_finance_right"],
      [423, "CONFLICT", "finance_locked"],
      [409, "CONFLICT", "club_encryption_not_set_up"],
    ];
    for (const [, code, detail] of refusals) {
      const { calls, client } = service(() => { throw createConnectorError({ code: code as "CONFLICT", message: "abgelehnt", detail, request_id: context.request_id, retryable: false }); });
      const finance = createK14ToolSet({ client, write_safety: allowWrites });
      const shown = await finance.execute({ action_id: ACTION, input: grantInput, context, capability_snapshot: snapshot });
      const { preview_id, confirmation_token } = (shown.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
      await expect(finance.execute({ action_id: ACTION, input: { ...grantInput, confirmation: { preview_id, confirmation_token } }, context, capability_snapshot: snapshot }))
        .rejects.toMatchObject({ code, detail });
      expect(posts(calls)).toHaveLength(1);
    }
  });

  test("another 403 stays the generic refusal", async () => {
    const { client } = service(() => { throw createConnectorError({ code: "PERMISSION_DENIED", message: "abgelehnt", detail: "finance_permission_required", request_id: context.request_id, retryable: false }); });
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const shown = await finance.execute({ action_id: ACTION, input: grantInput, context, capability_snapshot: snapshot });
    const { preview_id, confirmation_token } = (shown.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
    const error = await finance.execute({ action_id: ACTION, input: { ...grantInput, confirmation: { preview_id, confirmation_token } }, context, capability_snapshot: snapshot }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "PERMISSION_DENIED" });
    expect((error as { detail?: string }).detail).toBeUndefined();
  });
});

// ── Through the real HTTP server: the preview, action_confirm, the public error, the logs ─────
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
    subject_id: actorId,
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

describe("finance-key-grant-cli v1 A1: wrapped leaves no answer and no log line", () => {
  const upstream: { method: string; path: string; body: string }[] = [];
  const logs: string[] = [];
  const originals = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  let grantAnswer: { status: number; body: unknown } = { status: 201, body: {} };
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  beforeAll(async () => {
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      console[level] = (...args: unknown[]) => { logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")); };
    }
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        upstream.push({ method: request.method, path: url.pathname, body: await request.text() });
        if (url.pathname === `/finance/finance-crypto/clubs/${clubId}/members-with-access`) return Response.json(accessList);
        if (url.pathname === `/finance/finance-crypto/clubs/${clubId}/grants` && request.method === "POST") return Response.json(grantAnswer.body, { status: grantAnswer.status });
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
    Object.assign(console, originals);
    try {
      if (server) await server.drain();
    } finally {
      await store?.close();
      await api?.stop(true);
    }
  });

  type ToolAnswer = { result: { isError?: boolean; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };
  async function rpc(name: string, args: Record<string, JsonValue>): Promise<{ text: string; body: ToolAnswer }> {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    return { text, body: JSON.parse(text) as ToolAnswer };
  }
  const { club_id: _club, ...cliInput } = grantInput;

  test("preview without POST, action_confirm sends once; wrapped in no answer and no log", async () => {
    grantAnswer = { status: 201, body: { id: grantId, kind: "device", user_id: targetUser, device_id: deviceId, credential_id: null, created_at: "2026-12-15T09:00:00+00:00", created_by: actorId } };
    const before = upstream.length;
    const shown = await rpc(domainToolName(ACTION), { input: cliInput, idempotency_key: "41414141-4141-4141-8141-414141414141" });
    expect(shown.body.result.isError).not.toBe(true);
    expect(shown.body.result.structuredContent.widget).toBe("confirmation");
    expect(shown.text).toContain("Browser Prüfer");
    expect(upstream.slice(before).filter((entry) => entry.method === "POST")).toHaveLength(0);
    const confirmation = shown.body.result._meta?.["comvenio/confirmation"] as Record<string, JsonValue>;
    const done = await rpc("action_confirm", confirmation);
    expect(done.body.result.isError).not.toBe(true);
    const sent = upstream.slice(before).filter((entry) => entry.method === "POST");
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!.body)).toEqual({ id: grantId, kind: "device", user_id: targetUser, device_id: deviceId, wrapped: WRAPPED });
    expect(shown.text).not.toContain(WRAPPED);
    expect(done.text).not.toContain(WRAPPED);
    expect(logs.join("\n")).not.toContain(WRAPPED);
  });

  test("a refusal names only its reviewed code and never wrapped", async () => {
    grantAnswer = { status: 403, body: { detail: { code: "target_has_no_finance_right", echo: WRAPPED } } };
    const shown = await rpc(domainToolName(ACTION), { input: cliInput, idempotency_key: "42424242-4242-4242-8242-424242424242" });
    const done = await rpc("action_confirm", shown.body.result._meta?.["comvenio/confirmation"] as Record<string, JsonValue>);
    expect(done.body.result.isError).toBe(true);
    expect(done.body.result.structuredContent.detail).toBe("target_has_no_finance_right");
    expect(done.text).not.toContain(WRAPPED);
    expect(logs.join("\n")).not.toContain(WRAPPED);
  });

  test("device_not_waiting reaches the CLI as the reason of the 404", async () => {
    const answer = await rpc(domainToolName(ACTION), { input: { ...cliInput, device_id: otherDevice }, idempotency_key: "43434343-4343-4343-8343-434343434343" });
    expect(answer.body.result.isError).toBe(true);
    expect(answer.body.result.structuredContent.detail).toBe("device_not_waiting");
    expect(answer.text).not.toContain(WRAPPED);
  });
});
