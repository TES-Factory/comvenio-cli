// Contract finance-payment-notes-cli v1 §§ 4.3, 4.4 through the real HTTP server and the domain
// runtime: the first call of a critical step writes nothing and shows the sentence of the preview;
// only action_confirm writes, once. A state changed in between refuses the confirmation; a sent
// write without a readable answer is never sent a second time with the same key.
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
const accountId = "33333333-3333-4333-8333-333333333333";
const planId = "55555555-5555-4555-8555-555555555555";
const positionId = "66666666-6666-4666-8666-666666666666";
const groupId = "abababab-abab-4bab-8bab-abababababa1";
const e = (n: number) => `eeeeeeee-eeee-4eee-8eee-${String(n).padStart(12, "0")}`;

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

const entry = (n: number, extra: Record<string, JsonValue> = {}): Record<string, JsonValue> => ({
  id: e(n), budget_position_id: positionId, club_id: clubId, finance_plan_id: planId, journal_number: 100 + n, entry_number: n,
  description: "Getränke", revenue_cents: null, expense_cents: 1000 * n, booking_date: "2026-12-30", receipt_state: "MISSING",
  money_account_id: accountId, source_type: "MANUAL", approved_at: null, locked_at: null, reversal_of_entry_id: null, reversed_by_entry_id: null,
  created_at: "2026-12-30T09:00:00Z", payment_date: "2026-12-30", payment_date_origin: "ASSUMED", payment_date_unconfirmed: true,
  payment_date_correction: null, document_group_id: null, ...extra,
});
const group = (extra: Record<string, JsonValue> = {}): Record<string, JsonValue> => ({
  id: groupId, club_id: clubId, plan_id: planId, money_account_id: accountId, payment_date: "2027-01-05", effective_payment_date: "2027-01-05",
  state: "OPEN", fixed: false, payment_cents: -3000, group_total_cents: null, reversal_group_of: null, group_correction_id: null, reason: null, former_entries: null,
  parts: [{ entry_id: e(1), position_id: positionId, amount_cents: -1000 }, { entry_id: e(2), position_id: positionId, amount_cents: -2000 }],
  entries: [e(1), e(2)], ...extra,
});

describe("finance-payment-notes-cli v1 through the runtime", () => {
  const upstream: { method: string; path: string; body: string }[] = [];
  let groupState = group();
  // One stored entry 3: a set that went through is read back, a refused one leaves it (Gegenlesen ece91862, 7).
  let entryThree = entry(3);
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
        const body = await request.text();
        upstream.push({ method: request.method, path: url.pathname, body });
        const path = url.pathname.replace(/^\/finance/u, "");
        if (request.method === "GET" && path === `/clubs/${clubId}/money-accounts`) return Response.json([{ id: accountId, club_id: clubId, name: "Kasse", kind: "CASH" }]);
        if (request.method === "GET" && path === `/document-groups/${groupId}`) return Response.json(groupState);
        const read = /^\/entries\/([^/]+)$/u.exec(path);
        if (request.method === "GET" && read?.[1] === e(3)) return Response.json(entryThree);
        if (request.method === "GET" && read) return Response.json(entry(Number(read[1]!.slice(-12)), Number(read[1]!.slice(-12)) <= 2 ? { document_group_id: groupId } : {}));
        if (request.method === "PUT" && path === `/entries/${e(3)}/payment-date`) {
          // Like the service: over the turn of the year the day is only noted, never set (§ 2.1).
          if (!(JSON.parse(body) as { payment_date: string }).payment_date.startsWith("2026-")) {
            return Response.json({ detail: `payment_date_crosses_year: The payment day of entry ${e(3)} would move from 2026-12-30 to 2027-01-05` }, { status: 409 });
          }
          entryThree = entry(3, { payment_date: (JSON.parse(body) as { payment_date: string }).payment_date, payment_date_origin: "ENTERED", payment_date_unconfirmed: false });
          return Response.json(entryThree);
        }
        // A sent approval whose answer does not arrive readable (unknown outcome).
        if (request.method === "POST" && path === `/document-groups/${groupId}/approve`) return new Response("{kaputt", { status: 200, headers: { "content-type": "application/json" } });
        if (request.method === "POST" && path === `/document-groups/${groupId}/dissolve`) return Response.json(group({ state: "DISSOLVED", entries: [], parts: [], payment_cents: 0, former_entries: [e(1), e(2)] }));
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
  const writes = (method: string, suffix: string) => upstream.filter((call) => call.method === method && call.path.endsWith(suffix)).length;
  const summaryOf = (answer: ToolAnswer) => String((answer.result.structuredContent.data as { preview: { safe_summary: string } }).preview.safe_summary);

  test("set: the confirmation view shows the sentence of the preview; only action_confirm writes, once", async () => {
    const shown = await rpc(domainToolName("cai.finance.46.payment_date"), {
      input: { operation: "set", entry_id: e(3), payment_date: "2026-12-31" }, idempotency_key: "46464646-4646-4464-8464-464646464601",
    });
    expect(shown.result.isError).not.toBe(true);
    expect(shown.result.structuredContent.widget).toBe("confirmation");
    expect(summaryOf(shown)).toContain("Die Herkunft wird ENTERED");
    expect(summaryOf(shown)).toContain("Nr. 103");
    expect(writes("PUT", `/entries/${e(3)}/payment-date`)).toBe(0);
    const done = await rpc("action_confirm", shown.result._meta!["comvenio/confirmation"] as Record<string, JsonValue>);
    expect(done.result.isError).not.toBe(true);
    expect(writes("PUT", `/entries/${e(3)}/payment-date`)).toBe(1);
    expect(JSON.stringify(done.result.structuredContent)).toContain("ENTERED");
    expect(entryThree).toMatchObject({ payment_date: "2026-12-31", payment_date_origin: "ENTERED" });
  });

  test("set over the turn of the year: the preview says it, the service refuses, the entry stays ASSUMED", async () => {
    entryThree = entry(3);
    const stored = structuredClone(entryThree);
    const before = writes("PUT", `/entries/${e(3)}/payment-date`);
    const shown = await rpc(domainToolName("cai.finance.46.payment_date"), {
      input: { operation: "set", entry_id: e(3), payment_date: "2027-01-05" }, idempotency_key: "46464646-4646-4464-8464-464646464602",
    });
    expect(summaryOf(shown)).toContain("payment_date_crosses_year");
    expect(writes("PUT", `/entries/${e(3)}/payment-date`)).toBe(before);
    const refused = await rpc("action_confirm", shown.result._meta!["comvenio/confirmation"] as Record<string, JsonValue>);
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: "payment_date_crosses_year" });
    expect(JSON.stringify(refused.result.structuredContent)).not.toContain(e(3));
    const read = await rpc(domainToolName("cai.finance.46.payment_date"), { input: { operation: "show", entry_id: e(3) } });
    expect(JSON.stringify(read.result.structuredContent)).toContain("ASSUMED");
    expect(entryThree).toEqual(stored);
  });

  test("dissolve: a member that joined after the preview refuses the confirmation, nothing is written", async () => {
    groupState = group();
    const shown = await rpc(domainToolName("cai.finance.47.document_group"), {
      input: { operation: "dissolve", group_id: groupId, reason: "falsch zusammengestellt" }, idempotency_key: "47474747-4747-4474-8474-474747474701",
    });
    expect(summaryOf(shown)).toContain("endgültig aufgelöst");
    // The view counts the members, not the generic 1 (Gegenlesen bc4e4228, 8).
    expect(JSON.stringify(shown.result.structuredContent)).toContain('"affected_total":2');
    groupState = group({ entries: [e(1), e(2), e(3)], parts: [...(group().parts as JsonValue[]), { entry_id: e(3), position_id: positionId, amount_cents: -3000 }], payment_cents: -6000 });
    const refused = await rpc("action_confirm", shown.result._meta!["comvenio/confirmation"] as Record<string, JsonValue>);
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent.code).toBe("CONFLICT");
    expect(writes("POST", `/document-groups/${groupId}/dissolve`)).toBe(0);
    groupState = group();
  });

  test("approve: an unreadable answer is an unknown outcome; the same key never sends it again", async () => {
    groupState = group();
    const key = "47474747-4747-4474-8474-474747474702";
    for (let attempt = 0; attempt < 2; attempt++) {
      const shown = await rpc(domainToolName("cai.finance.47.document_group"), { input: { operation: "approve", group_id: groupId }, idempotency_key: key });
      expect(summaryOf(shown)).toContain("schreibt die offenen Mitglieder fest");
      const done = await rpc("action_confirm", shown.result._meta!["comvenio/confirmation"] as Record<string, JsonValue>);
      expect(done.result.isError).toBe(true);
      expect(done.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
    }
    expect(writes("POST", `/document-groups/${groupId}/approve`)).toBe(1);
  });
});
