// The payout of an expense claim through the real HTTP server, the domain runtime, the write
// coordinator and both confirmation layers: preview, action_confirm, one POST; a lost answer is an
// unknown outcome that names the way on, and the paid claim gets no second confirmation.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import { ExactProviderHintResolver, McpHttpServer, NullTelemetrySink, type AuthenticatedConnectorPrincipal } from "../src/http/index.ts";
import { createRuntimeAccessPolicy, createRuntimeServer } from "../src/runtime-tools.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { domainToolName } from "../src/domain-runtime.ts";

// Test identifiers, not real ones.
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "e7777777-7777-4777-8777-777777777777";
const planId = "e5555555-5555-4555-8555-555555555555";
const positionId = "a1111111-1111-4111-8111-111111111111";
const cashId = "91111111-9999-4999-8999-999999999999";
const entryId = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
const CLAIM = { books: "c1000001-0000-4000-8000-000000000001", lostAnswer: "c1000001-0000-4000-8000-000000000002", maybePaid: "c1000001-0000-4000-8000-000000000003", many: "c1000001-0000-4000-8000-000000000004" } as const;
const suspectId = "ab000001-0000-4000-8000-000000000001";
const year = Number(new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date()).slice(0, 4));
const tool = domainToolName("cai.finance.25.entry_correction");

const principal = (): AuthenticatedConnectorPrincipal => ({
  subject_id: subjectId, oauth_grant_id: "e8888888-8888-4888-8888-888888888888", client_id: "https://provider.example/client.json", provider: null,
  club_id: clubId, scopes: ["club.read", "finance.read", "finance.write"], expires_at_epoch_seconds: Math.floor(Date.now() / 1_000) + 900, backend_actor_token: "backend-actor-token",
});
function capability(): CapabilitySnapshot {
  const now = new Date();
  return {
    subject_id: subjectId, member_id: "e9999999-9999-4999-8999-999999999999", club_id: clubId, department_ids: [], permissions: { manage_finances: true }, sources: [],
    capability_version: "C".repeat(43), generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}
type ToolAnswer = { result: { isError?: boolean; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };

describe("expense_claim_settle through the runtime", () => {
  const posts: { path: string; body: JsonValue }[] = [];
  const paid = new Set<string>();
  const reads = { now: 0, most: 0 };
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  beforeAll(async () => {
    const claim = (id: string) => ({
      id, club_id: clubId, status: paid.has(id) ? "PAID" : "APPROVED", title: "Getränke Maifest", amount_cents: 4550, approved_amount_cents: 4550, open_amount_cents: paid.has(id) ? 0 : 4550, payouts: [], payout_wish: "CASH",
      iban: null, account_holder: null, member_id: null, submitted_by: subjectId, budget_position_id: positionId, booking_entry_id: paid.has(id) ? entryId : null, receipt_scan_id: null,
    });
    api = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname.replace(/^\/finance/u, "");
        const match = /^\/expense-claims\/([0-9a-f-]{36})(\/settle)?$/u.exec(path);
        if (match?.[2] && request.method === "POST") {
          const body = await request.json() as { not_paid_by?: string[] };
          posts.push({ path, body: body as JsonValue });
          if (match[1] === CLAIM.maybePaid && !body.not_paid_by?.includes(suspectId)) {
            const entries = [{ id: suspectId, journal_number: 17, booking_date: `${year}-01-02`, amount_cents: 4550, description: "Auslage: Getränke Maifest", attachable: true }];
            return Response.json({ detail: `claim_maybe_paid: ${JSON.stringify({ open_amount_cents: 4550, entries })}` }, { status: 409 });
          }
          paid.add(match[1]!);
          // Booked in the service, the answer lost on the way back.
          return match[1] === CLAIM.lostAnswer ? Response.json({ detail: "down" }, { status: 502 }) : Response.json(claim(match[1]!));
        }
        if (match) return Response.json(claim(match[1]!));
        if (path === `/positions/${positionId}`) return Response.json({ id: positionId, club_id: clubId, finance_plan_id: planId, department_id: null, name: "Maifest" });
        if (path === `/clubs/${clubId}/finance-plans`) return Response.json([{ id: planId, club_id: clubId, year, status: "ACTIVE", period_start: `${year}-01-01`, period_end: `${year}-12-31` }]);
        if (path === `/clubs/${clubId}/finance-plans/by-id/${planId}/booking-accounts`) {
          return Response.json({ node_kind: "CLUB", node_id: null, node_name: "Verein", accounts: [{ id: cashId, name: "Hauptkasse", kind: "CASH", department_id: null, reason_code: "CLUB_ACCOUNT", reason: "Vereinskonto", default: false, grant_id: null }] });
        }
        const many = /^\/entries\/ab0000ff-0000-4000-8000-(\d{12})$/u.exec(path);
        if (many) {
          reads.now += 1; reads.most = Math.max(reads.most, reads.now);
          await Bun.sleep(1);
          reads.now -= 1;
          return Response.json({ id: `ab0000ff-0000-4000-8000-${many[1]}`, club_id: clubId, finance_plan_id: planId, budget_position_id: positionId, journal_number: 2000 + Number(many[1]), description: "Getränke", expense_cents: 100, booking_date: `${year}-01-02` });
        }
        if (path === `/entries/${suspectId}`) return Response.json({ id: suspectId, club_id: clubId, finance_plan_id: planId, budget_position_id: positionId, journal_number: 17, description: "Auslage: Getränke Maifest", expense_cents: 4550, booking_date: `${year}-01-02` });
        return Response.json({ detail: "not_found: unexpected" }, { status: 404 });
      },
    });
    store = new InMemoryDomainStateStore();
    server = new McpHttpServer({
      environment: "development", public_origin: "https://mcpdev.comvenio.app", edge_shared_secret: null, allowed_hosts: ["127.0.0.1"], allowed_origins: [],
      authenticator: { async authenticate() { return principal(); } }, cli_authenticator: { async authenticate() { return principal(); } },
      cli_resource: "https://mcpdev.comvenio.app/cli",
      upstreams: { api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth" },
      provider_resolver: new ExactProviderHintResolver(), capability_resolver: { async resolve() { return capability(); } },
      access_policy: createRuntimeAccessPolicy("development", "full_connector_v1"),
      server_factory: (requestContext) => createRuntimeServer({
        domain_state_store: store, environment: "development", api_base_url: `http://127.0.0.1:${api.port}`, public_origin: "https://mcpdev.comvenio.app",
        context: requestContext, club_agent_capabilities: [], release_scope: "full_connector_v1",
      }),
      readiness_dependencies: [{ name: "catalog", required: true, async check() { return true; } }, { name: "auth", required: true, async check() { return true; } }],
      telemetry: new NullTelemetrySink(),
    });
    const address = await server.listen(0, "127.0.0.1");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });
  afterAll(async () => {
    try { if (server) await server.drain(); } finally { await store?.close(); await api?.stop(true); }
  });

  let rpc = 0;
  async function callTool(name: string, arguments_: Record<string, JsonValue>): Promise<ToolAnswer> {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpc, method: "tools/call", params: { name, arguments: arguments_ } }),
    });
    expect(response.status).toBe(200);
    return await response.json() as ToolAnswer;
  }
  const settle = (claim_id: string, key: string, over: Record<string, JsonValue> = {}) => callTool(tool, { input: { operation: "expense_claim_settle", claim_id, settlement_method: "CASH", ...over }, idempotency_key: key });
  const confirm = (shown: ToolAnswer) => callTool("action_confirm", shown.result._meta?.["comvenio/confirmation"] as Record<string, JsonValue>);

  test("preview, confirmation, one POST with the resolved account and day", async () => {
    const shown = await settle(CLAIM.books, "e3000001-0000-4000-8000-000000000001");
    expect(shown.result.isError).not.toBe(true);
    expect(JSON.stringify(shown.result.structuredContent)).toContain("Auslage „Getränke Maifest“ erstatten: 45,50 € bar am");
    expect(posts).toHaveLength(0);
    const done = await confirm(shown);
    expect(done.result.isError).not.toBe(true);
    expect(posts.map((post) => post.path)).toEqual([`/expense-claims/${CLAIM.books}/settle`]);
    expect(posts[0]!.body).toMatchObject({ settlement_method: "CASH", money_account_id: cashId, budget_position_id: positionId });
    expect(JSON.stringify(done.result.structuredContent)).toContain(entryId);
  });

  test("a claim that may be paid already: the refusal names the entry, the next preview asks the person, only then not_paid_by is sent", async () => {
    const refused = await confirm(await settle(CLAIM.maybePaid, "e3000001-0000-4000-8000-000000000004"));
    expect(refused.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: "claim_maybe_paid" });
    expect(String(refused.result.structuredContent.message)).toContain("entscheidet ein Mensch, nie ein Assistent");
    expect(String(refused.result.structuredContent.cause)).toContain(`Nr. 17 vom 02.01.${year} über 45,50 € „Auslage: Getränke Maifest“ (entry_id ${suspectId})`);
    const shown = await settle(CLAIM.maybePaid, "e3000001-0000-4000-8000-000000000005", { not_paid_by: [suspectId] });
    // The confirmation the person sees, not only the preview behind it.
    expect(JSON.stringify(shown.result.structuredContent)).toContain("Frage an den Menschen, der bestätigt: Hat Buchung Nr. 17");
    const sent = () => posts.filter((post) => post.path.includes(CLAIM.maybePaid));
    expect(sent()).toHaveLength(1);
    expect((await confirm(shown)).result.isError).not.toBe(true);
    expect(sent().map((post) => (post.body as { not_paid_by?: string[] }).not_paid_by ?? null)).toEqual([null, [suspectId]]);
  });

  test("a thousand entries in not_paid_by: previewed, confirmed and sent whole, read a few at a time", async () => {
    const ids = Array.from({ length: 1_000 }, (_, index) => `ab0000ff-0000-4000-8000-${String(index).padStart(12, "0")}`);
    const shown = await settle(CLAIM.many, "e3000001-0000-4000-8000-000000000006", { not_paid_by: ids });
    expect(shown.result.isError).not.toBe(true);
    expect(JSON.stringify(shown.result.structuredContent)).toContain("Hat eine dieser 1000 Buchungen zwischen Nr. 2000 und Nr. 2999 (zusammen 1.000,00 €, einzeln unter not_paid_by)");
    expect((await confirm(shown)).result.isError).not.toBe(true);
    expect((posts.find((post) => post.path.includes(CLAIM.many))!.body as { not_paid_by: string[] }).not_paid_by).toEqual(ids);
    expect(reads.most).toBeGreaterThan(1);
    expect(reads.most).toBeLessThanOrEqual(10);
  }, 60_000);

  test("a lost answer: unknown outcome with the way on; the paid claim gets no second confirmation", async () => {
    const lost = await confirm(await settle(CLAIM.lostAnswer, "e3000001-0000-4000-8000-000000000002"));
    expect(lost.result.isError).toBe(true);
    expect(lost.result.structuredContent).toMatchObject({ code: "OUTCOME_UNKNOWN", next_command: "comvenio finance beleg-liste --status all" });
    expect(String(lost.result.structuredContent.cause)).toContain("Das Geld nicht noch einmal auszahlen");
    const again = await settle(CLAIM.lostAnswer, "e3000001-0000-4000-8000-000000000003");
    expect(again.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: "claim_nothing_open" });
    expect(posts.filter((post) => post.path.includes(CLAIM.lostAnswer))).toHaveLength(1);
  });
});
