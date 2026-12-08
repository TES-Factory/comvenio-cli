// The connector builds its tool catalog once per process instead of once per request
// (connector CPU 2026-12-06). These tests hold the two promises of that change:
//   1. Visibility is unchanged: the cached tools/list is the SDK's own list, tool for
//      tool and byte for byte, for every rights context — also after the caches are warm
//      and with other contexts in between.
//   2. Nothing of one request reaches the next: a second request with another club,
//      other scopes or fewer rights sees exactly its own tools, calls with its own club
//      and actor, and is refused an operation only the first request could see.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { OAUTH_SCOPE_VALUES, type OAuthScope } from "@comvenio/connector-contracts";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import {
  ExactProviderHintResolver,
  McpHttpServer,
  NullTelemetrySink,
  type AgentCapabilityProjection,
  type AgentFunctionDescriptor,
  type AuthenticatedConnectorPrincipal,
  type StatelessTransportContext,
} from "../src/http/index.ts";
import { domainToolName } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import {
  createRuntimeAccessPolicy,
  createRuntimeServer,
  type ConnectorReleaseScope,
} from "../src/runtime-tools.ts";
import { sdkReferenceToolList } from "../src/tool-security-schemes.ts";
import {
  K7_ACTION_DEFINITIONS,
  K8_ACTION_DEFINITIONS,
  K9_ACTION_DEFINITIONS,
  K10_ACTION_DEFINITIONS,
  K11_ACTION_DEFINITIONS,
  K12_ACTION_DEFINITIONS,
  K13_ACTION_DEFINITIONS,
  K14_ACTION_DEFINITIONS,
} from "../src/tools/index.ts";

const clubA = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const clubB = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const subjectA = "77777777-7777-4777-8777-777777777777";
const subjectB = "66666666-6666-4666-8666-666666666666";
const ALL_SCOPES = OAUTH_SCOPE_VALUES.filter((scope) => scope !== "public.read");

/** Every permission key the action definitions name, all granted. */
function allPermissions(): Record<string, boolean> {
  const keys = new Set<string>();
  const walk = (value: unknown, inPolicy: boolean): void => {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (inPolicy && typeof item === "string") keys.add(item);
        else walk(item, inPolicy);
      }
      return;
    }
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        walk(child, inPolicy || key === "all_of" || key === "any_of");
      }
    }
  };
  for (const definitions of [K7_ACTION_DEFINITIONS, K8_ACTION_DEFINITIONS, K9_ACTION_DEFINITIONS,
    K10_ACTION_DEFINITIONS, K11_ACTION_DEFINITIONS, K12_ACTION_DEFINITIONS, K13_ACTION_DEFINITIONS,
    K14_ACTION_DEFINITIONS]) walk(definitions, false);
  return Object.fromEntries([...keys].map((key) => [key, true]));
}

function snapshotFor(input: {
  club_id: string;
  subject_id: string;
  permissions: Record<string, boolean>;
}): CapabilitySnapshot {
  const now = new Date();
  return {
    subject_id: input.subject_id,
    member_id: "99999999-9999-4999-8999-999999999999",
    club_id: input.club_id,
    department_ids: [],
    permissions: input.permissions,
    sources: [],
    capability_version: `${input.club_id.slice(0, 1).toUpperCase()}`.repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

function contextFor(input: {
  club_id: string | null;
  subject_id: string | null;
  scopes: readonly OAuthScope[];
  permissions: Record<string, boolean>;
}): StatelessTransportContext {
  const requestId = crypto.randomUUID();
  const authenticated = input.subject_id !== null && input.club_id !== null;
  const snapshot = authenticated
    ? snapshotFor({ club_id: input.club_id!, subject_id: input.subject_id!, permissions: input.permissions })
    : null;
  return {
    provider_request: {
      request_id: requestId,
      provider: null,
      client_kind: "unknown",
      authenticated,
      protocol_version: null,
      received_at: new Date().toISOString(),
    },
    request: {
      request_id: requestId,
      surface: "cli",
      provider: null,
      subject_id: input.subject_id,
      oauth_grant_id: authenticated ? "88888888-8888-4888-8888-888888888888" : null,
      club_id: input.club_id,
      department_id: null,
      scopes: authenticated ? [...input.scopes] : ["public.read"],
      capability_version: snapshot?.capability_version ?? null,
      locale: "de-DE",
      timezone: "Europe/Berlin",
    },
    capability_snapshot: snapshot,
    backend_actor_token: authenticated ? `actor-${input.subject_id}` : null,
    risk: "read",
    called_tools: null,
  };
}

const releasedAgentCapability = {
  key: "tasks.check_mine",
  capability_id: "tasks.check_mine",
  capability_version: 1,
  status: "implemented",
  source: "capability_gate",
  channels: ["mcp", "cli"],
  advertisable: true,
  agent_selectable: true,
  user_invocable: true,
  externally_exposed: true,
  release_id: "release-test",
  executor_id: "tasks.check_mine",
  executor_version: "executor-test",
  policy_version: "policy-test",
  input_schema_hash: "input-test",
  output_schema_hash: "output-test",
  evidence_bundle_id: "evidence-test",
  evidence_bundle_hash: "evidence-hash-test",
} satisfies AgentCapabilityProjection;

const agentFunctions: AgentFunctionDescriptor[] = [{
  capability_id: "club.faq.answer",
  title: "Vereinsfrage beantworten",
  description: "Beantwortet eine Frage zum Verein.",
  risk_level: 0,
  approval_required: false,
  input_schema: {
    type: "object",
    properties: { question: { type: "string", minLength: 1, maxLength: 500 } },
    required: ["question"],
    additionalProperties: false,
  },
  capability_version: 1,
  input_schema_hash: "sha256:a",
}];

interface Scenario {
  name: string;
  release_scope: ConnectorReleaseScope;
  context: () => StatelessTransportContext;
  agents?: boolean;
}

const scenarios: Scenario[] = [
  {
    name: "voller Connector, alle Scopes und Rechte",
    release_scope: "full_connector_v1",
    context: () => contextFor({ club_id: clubA, subject_id: subjectA, scopes: ALL_SCOPES, permissions: allPermissions() }),
  },
  {
    name: "voller Connector, nur Lese-Scopes und wenige Rechte",
    release_scope: "full_connector_v1",
    context: () => contextFor({
      club_id: clubB,
      subject_id: subjectB,
      scopes: ["club.read", "member.read.basic", "event.read", "task.read"],
      permissions: { view_members: true, view_events: true },
    }),
  },
  {
    name: "voller Connector, nur Finanzen",
    release_scope: "full_connector_v1",
    context: () => contextFor({
      club_id: clubB,
      subject_id: subjectB,
      scopes: ["club.read", "finance.read", "finance.write"],
      permissions: { manage_finances: true },
    }),
  },
  {
    name: "Club-Agent-Brücke mit Funktionen",
    release_scope: "club_agent_bridge_v1",
    agents: true,
    context: () => contextFor({ club_id: clubA, subject_id: subjectA, scopes: ["club.read", "club.write"], permissions: {} }),
  },
  {
    name: "ohne Anmeldung",
    release_scope: "full_connector_v1",
    context: () => contextFor({ club_id: null, subject_id: null, scopes: [], permissions: {} }),
  },
];

function buildServer(scenario: Scenario): McpServer {
  return createRuntimeServer({
    environment: "development",
    api_base_url: "http://127.0.0.1:9",
    public_origin: "https://mcpdev.comvenio.app",
    context: scenario.context(),
    club_agent_capabilities: scenario.agents ? [releasedAgentCapability] : [],
    club_agent_functions: scenario.agents ? agentFunctions : [],
    domain_state_store: new InMemoryDomainStateStore(),
    release_scope: scenario.release_scope,
  });
}

/** tools/list through the server's real request path, as the HTTP transport serves it. */
async function servedToolList(server: McpServer): Promise<unknown> {
  const [client, transport] = InMemoryTransport.createLinkedPair();
  await server.connect(transport);
  const answer = new Promise<{ result: unknown }>((resolve) => {
    client.onmessage = (message) => resolve(message as { result: unknown });
  });
  await client.start();
  await client.send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  const { result } = await answer;
  const served = JSON.parse(JSON.stringify(result));
  await client.close();
  return served;
}

describe("cached tools/list equals the SDK's own list", () => {
  test("for every rights context, cold and warm, with other contexts in between", async () => {
    const served = new Map<string, unknown>();
    // Two rounds: the first fills the caches, the second runs entirely on them.
    for (const round of [1, 2]) {
      for (const scenario of scenarios) {
        const server = buildServer(scenario);
        const reference = JSON.parse(JSON.stringify(await sdkReferenceToolList(server)));
        const list = await servedToolList(server);
        expect(list).toEqual(reference);
        if (round === 1) served.set(scenario.name, list);
        else expect(list).toEqual(served.get(scenario.name));
        await server.close();
      }
    }
    // The contexts really differ: otherwise the comparison above proves little.
    const names = (key: string) => ((served.get(key) as { tools: Array<{ name: string }> }).tools)
      .map((tool) => tool.name);
    const full = names(scenarios[0]!.name);
    const readOnly = names(scenarios[1]!.name);
    const anonymous = names(scenarios[4]!.name);
    expect(full.length).toBeGreaterThan(300);
    expect(readOnly.length).toBeLessThan(full.length);
    expect(readOnly).not.toContain(domainToolName("cai.member.03.add"));
    expect(anonymous.every((name) => !name.startsWith("cv_"))).toBe(true);
    expect(names(scenarios[3]!.name)).toContain("cv_fn_club_faq_answer");
    // Ten full tool lists, each against the SDK's own conversion: the time grows with the catalog
    // and stood at the default 5 s on a loaded machine (479 tools, 2026-12-08). The test checks
    // equality, not speed.
  }, 20_000);

  test("shares the converted schemas between requests and keeps them frozen", async () => {
    const first = buildServer(scenarios[0]!);
    const second = buildServer(scenarios[0]!);
    const listOf = async (server: McpServer) => {
      const handler = (server.server as unknown as {
        _requestHandlers: Map<string, (request: unknown, extra: unknown) => Promise<{ tools: Array<Record<string, unknown>> }>>;
      })._requestHandlers.get("tools/list")!;
      return (await handler({ method: "tools/list", params: {} }, {})).tools;
    };
    const [a, b] = [await listOf(first), await listOf(second)];
    const memberList = domainToolName("cai.member.01.list");
    const toolA = a.find((tool) => tool.name === memberList)!;
    const toolB = b.find((tool) => tool.name === memberList)!;
    expect(toolA.inputSchema).toBe(toolB.inputSchema);
    expect(toolA.outputSchema).toBe(toolB.outputSchema);
    expect(Object.isFrozen(toolA.inputSchema)).toBe(true);
    expect(() => {
      (toolA.inputSchema as Record<string, unknown>).type = "string";
    }).toThrow();
    // Per-tool fields that are copied per list stay separate objects.
    expect(toolA._meta).not.toBe(toolB._meta);
    await Promise.all([first.close(), second.close()]);
  });
});

describe("two requests one after the other keep their own context", () => {
  const upstream: Array<{ path: string; authorization: string | null }> = [];
  let api: ReturnType<typeof Bun.serve>;
  let server: McpHttpServer;
  let baseUrl: string;

  const principals: Record<string, AuthenticatedConnectorPrincipal> = {
    "token-a": {
      subject_id: subjectA,
      oauth_grant_id: "88888888-8888-4888-8888-888888888888",
      client_id: "https://provider.example/client.json",
      provider: null,
      club_id: clubA,
      scopes: [...ALL_SCOPES],
      expires_at_epoch_seconds: Math.floor(Date.now() / 1_000) + 900,
      backend_actor_token: "actor-token-a",
    },
    "token-b": {
      subject_id: subjectB,
      oauth_grant_id: "55555555-5555-4555-8555-555555555555",
      client_id: "https://provider.example/client.json",
      provider: null,
      club_id: clubB,
      scopes: ["club.read", "member.read.basic", "event.read", "event.write"],
      expires_at_epoch_seconds: Math.floor(Date.now() / 1_000) + 900,
      backend_actor_token: "actor-token-b",
    },
  };
  const permissionsBySubject: Record<string, Record<string, boolean>> = {
    [subjectA]: allPermissions(),
    // B may read members and events, but not manage events: the write operations of the
    // event actions are invisible to B, the read operations of the same actions visible.
    [subjectB]: { view_members: true, view_events: true },
  };

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        upstream.push({ path: new URL(request.url).pathname, authorization: request.headers.get("authorization") });
        return Response.json([]);
      },
    });
    const principal = (token: string) => {
      const found = principals[token];
      if (!found) throw new Error("unknown token");
      return structuredClone(found);
    };
    server = new McpHttpServer({
      environment: "development",
      public_origin: "https://mcpdev.comvenio.app",
      edge_shared_secret: null,
      allowed_hosts: ["127.0.0.1"],
      allowed_origins: [],
      authenticator: { async authenticate(input) { return principal(input.raw_token); } },
      cli_authenticator: { async authenticate(input) { return principal(input.raw_token); } },
      cli_resource: "https://mcpdev.comvenio.app/cli",
      provider_resolver: new ExactProviderHintResolver(),
      capability_resolver: {
        async resolve(input) {
          return snapshotFor({
            club_id: input.context.club_id!,
            subject_id: input.context.subject_id!,
            permissions: permissionsBySubject[input.context.subject_id!]!,
          });
        },
      },
      access_policy: createRuntimeAccessPolicy("development", "full_connector_v1"),
      server_factory: (context) => createRuntimeServer({
        domain_state_store: new InMemoryDomainStateStore(),
        environment: "development",
        api_base_url: `http://127.0.0.1:${api.port}`,
        public_origin: "https://mcpdev.comvenio.app",
        context,
        club_agent_capabilities: [],
        release_scope: "full_connector_v1",
      }),
      readiness_dependencies: [
        { name: "catalog", required: true, async check() { return true; } },
        { name: "auth", required: true, async check() { return true; } },
      ],
      telemetry: new NullTelemetrySink(),
    });
    const address = await server.listen(0, "127.0.0.1");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    try {
      if (server) await server.drain();
    } finally {
      api?.stop(true);
    }
  });

  async function post(token: string, method: string, params: Record<string, unknown>): Promise<any> {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": "2025-06-18",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: crypto.randomUUID(), method, params }),
    });
    expect(response.status).toBe(200);
    return response.json();
  }

  const toolNames = (body: any): string[] => body.result.tools.map((tool: { name: string }) => tool.name);
  // B sees two read operations of this action (list, show) and none of its writes.
  const areaTool = domainToolName("cai.event.09.area_list_add_show_update_delete_bulk_copy");
  const memberAdd = domainToolName("cai.member.03.add");
  const memberList = domainToolName("cai.member.01.list");
  const areaAdd = {
    input: {
      operation: "add",
      event_id: "12121212-1212-4121-8121-121212121212",
      area: { name: "Bühne" },
    },
    idempotency_key: "14141414-1414-4141-8141-141414141414",
  };

  test("the second request sees its own tools, its own club and its own actor", async () => {
    // A: everything, which fills every cache entry for the full catalog.
    const listA = toolNames(await post("token-a", "tools/list", {}));
    const whoamiA = await post("token-a", "tools/call", { name: "cv_whoami_read", arguments: {} });
    expect(whoamiA.result.structuredContent.club_id).toBe(clubA);
    // A may call the write operation: the call schema of A's visible definition accepts it.
    const addA = await post("token-a", "tools/call", { name: areaTool, arguments: areaAdd });
    expect(JSON.stringify(addA.result)).not.toContain("nicht sichtbar");
    upstream.length = 0;
    await post("token-a", "tools/call", { name: memberList, arguments: { input: { limit: 10, offset: 0 } } });
    expect(upstream.map((call) => call.path)).toEqual([`/member/members/by_club/${clubA}`]);
    expect(upstream[0]!.authorization).toBe("Bearer actor-token-a");

    // B: right after A, on the same process and the same caches.
    const listB = toolNames(await post("token-b", "tools/list", {}));
    expect(listB.length).toBeLessThan(listA.length);
    expect(listA).toContain(memberAdd);
    expect(listB).not.toContain(memberAdd);
    expect(listB).toContain(areaTool);
    const whoamiB = await post("token-b", "tools/call", { name: "cv_whoami_read", arguments: {} });
    expect(whoamiB.result.structuredContent.club_id).toBe(clubB);
    expect([...whoamiB.result.structuredContent.scopes].sort())
      .toEqual([...principals["token-b"]!.scopes].sort());

    upstream.length = 0;
    await post("token-b", "tools/call", { name: memberList, arguments: { input: { limit: 10, offset: 0 } } });
    expect(upstream.map((call) => call.path)).toEqual([`/member/members/by_club/${clubB}`]);
    expect(upstream[0]!.authorization).toBe("Bearer actor-token-b");

    // A tool only A sees does not exist for B.
    upstream.length = 0;
    const hidden = await post("token-b", "tools/call", {
      name: memberAdd,
      arguments: { input: { member: { first_name: "Eva", last_name: "Muster" } }, idempotency_key: areaAdd.idempotency_key },
    });
    expect(hidden.result.isError).toBe(true);
    expect(JSON.stringify(hidden.result)).toContain("not found");
    expect(upstream).toEqual([]);

    // The same tool for both, but B sees only its read operation: A's call schema (which
    // admits "add") must not answer for B.
    const addB = await post("token-b", "tools/call", { name: areaTool, arguments: areaAdd });
    expect(addB.result.isError).toBe(true);
    // Hidden by the rights: a refusal, not an input error (B21 retest).
    expect(JSON.stringify(addB.result)).toContain("PERMISSION_DENIED");
    expect(JSON.stringify(addB.result)).not.toContain("VALIDATION_FAILED");
    expect(upstream).toEqual([]);

    // And back to A: B's narrower schema does not stick either.
    const addAgain = await post("token-a", "tools/call", { name: areaTool, arguments: areaAdd });
    expect(JSON.stringify(addAgain.result)).not.toContain("nicht sichtbar");
    expect(toolNames(await post("token-a", "tools/list", {}))).toEqual(listA);
  });
});
