// Measures the per-request cost of the connector's server factory: how long
// createRuntimeServer takes for a fully authorised member in full_connector_v1,
// and how long a tools/list on the fresh server takes (server side only: the raw
// JSON-RPC answer, serialized as the HTTP transport would). Run with
//   bun run apps/mcp-server/scripts/bench-runtime-server.ts [iterations]
// The numbers are CPU time on the single thread; no network is involved.
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { OAUTH_SCOPE_VALUES, type OAuthScope } from "@comvenio/connector-contracts";

import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";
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

const iterations = Number(process.argv[2] ?? 30);

/** Every permission key named anywhere in the action definitions. */
function permissionKeys(): string[] {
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
        walk(child, inPolicy || key === "all_of" || key === "any_of" || key === "permission_policy");
      }
    }
  };
  for (const definitions of [K7_ACTION_DEFINITIONS, K8_ACTION_DEFINITIONS, K9_ACTION_DEFINITIONS,
    K10_ACTION_DEFINITIONS, K11_ACTION_DEFINITIONS, K12_ACTION_DEFINITIONS, K13_ACTION_DEFINITIONS,
    K14_ACTION_DEFINITIONS]) walk(definitions, false);
  return [...keys].filter((key) => /^[a-z][a-z_]+$/u.test(key)).sort();
}

export function benchContext(input: {
  request_id: string;
  club_id: string;
  subject_id: string;
  scopes: readonly OAuthScope[];
  permissions: Record<string, boolean>;
}): StatelessTransportContext {
  const now = new Date();
  const capabilityVersion = "C".repeat(43);
  const snapshot: CapabilitySnapshot = {
    subject_id: input.subject_id,
    member_id: "99999999-9999-4999-8999-999999999999",
    club_id: input.club_id,
    department_ids: [],
    permissions: input.permissions,
    sources: [],
    capability_version: capabilityVersion,
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
  return {
    provider_request: {
      request_id: input.request_id,
      provider: null,
      client_kind: "unknown",
      authenticated: true,
      protocol_version: null,
      received_at: now.toISOString(),
    },
    request: {
      request_id: input.request_id,
      surface: "cli",
      provider: null,
      subject_id: input.subject_id,
      oauth_grant_id: "88888888-8888-4888-8888-888888888888",
      club_id: input.club_id,
      department_id: null,
      scopes: [...input.scopes],
      capability_version: capabilityVersion,
      locale: "de-DE",
      timezone: "Europe/Berlin",
    },
    capability_snapshot: snapshot,
    backend_actor_token: "backend-actor-token",
    risk: "write",
    called_tools: ["cv_member_read"],
  };
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
}

async function main(): Promise<void> {
  const permissions = Object.fromEntries(permissionKeys().map((key) => [key, true]));
  const store = new InMemoryDomainStateStore();
  const build: number[] = [];
  const list: number[] = [];
  let toolCount = 0;
  let bytes = 0;
  let listHash = "";
  for (let index = 0; index < iterations; index++) {
    const context = benchContext({
      request_id: crypto.randomUUID(),
      club_id: "0ec34e70-999a-47c4-a1b1-bdb293110fa5",
      subject_id: "77777777-7777-4777-8777-777777777777",
      scopes: OAUTH_SCOPE_VALUES.filter((scope) => scope !== "public.read"),
      permissions,
    });
    const started = performance.now();
    const server = createRuntimeServer({
      environment: "development",
      api_base_url: "http://127.0.0.1:9",
      public_origin: "https://mcpdev.comvenio.app",
      context,
      club_agent_capabilities: [],
      club_agent_functions: [],
      domain_state_store: store,
      release_scope: "full_connector_v1",
      job_files: null,
    });
    build.push(performance.now() - started);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const answer = new Promise<unknown>((resolve) => {
      clientTransport.onmessage = (message) => resolve(message);
    });
    await clientTransport.start();
    const listStarted = performance.now();
    await clientTransport.send({ jsonrpc: "2.0", id: index, method: "tools/list", params: {} });
    const message = await answer as { result: { tools: unknown[] } };
    const encoded = JSON.stringify(message.result);
    bytes = encoded.length;
    listHash = new Bun.CryptoHasher("sha256").update(encoded).digest("hex").slice(0, 16);
    list.push(performance.now() - listStarted);
    toolCount = message.result.tools.length;
    await clientTransport.close();
    await server.close();
  }
  const report = (name: string, values: number[]) => {
    const warm = values.slice(1);
    console.log(`${name}: first=${values[0]!.toFixed(1)} ms, warm median=${percentile(warm, 0.5).toFixed(1)} ms, p90=${percentile(warm, 0.9).toFixed(1)} ms (n=${warm.length})`);
  };
  console.log(`tools=${toolCount}, list_bytes=${bytes}, list_sha256=${listHash}, permissions=${Object.keys(permissions).length}, iterations=${iterations}`);
  report("createRuntimeServer", build);
  report("tools/list", list);
}

if (import.meta.main) await main();
