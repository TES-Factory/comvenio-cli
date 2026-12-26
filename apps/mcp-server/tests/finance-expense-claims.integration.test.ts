// The payout of an expense claim through the real HTTP server, the domain runtime, the write
// coordinator and both confirmation layers: preview, action_confirm, one POST; a lost answer is an
// unknown outcome that names the way on, and the paid claim gets no second confirmation. The CLI's own
// client runs against the same server: what it confirms by itself and what of the preview reaches it.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { CLI_CALL_META, type JsonValue } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import { ExactProviderHintResolver, McpHttpServer, NullTelemetrySink, type AuthenticatedConnectorPrincipal } from "../src/http/index.ts";
import { createRuntimeAccessPolicy, createRuntimeServer } from "../src/runtime-tools.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { domainToolName } from "../src/domain-runtime.ts";
import { runClassic, runHub } from "../../../src/commands/finance-connector.ts";
import { CliConnectorClient } from "../../../src/mcp/client.ts";

// Test identifiers, not real ones.
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "e7777777-7777-4777-8777-777777777777";
const planId = "e5555555-5555-4555-8555-555555555555";
const positionId = "a1111111-1111-4111-8111-111111111111";
const cashId = "91111111-9999-4999-8999-999999999999";
const entryId = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
const CLAIM = { books: "c1000001-0000-4000-8000-000000000001", lostAnswer: "c1000001-0000-4000-8000-000000000002", maybePaid: "c1000001-0000-4000-8000-000000000003", many: "c1000001-0000-4000-8000-000000000004", open: "c1000001-0000-4000-8000-000000000005" } as const;
const SCAN = { claim: "d1000001-0000-4000-8000-000000000001", club: "d1000001-0000-4000-8000-000000000002" } as const;
const manyIds = Array.from({ length: 1_000 }, (_, index) => `ab0000ff-0000-4000-8000-${String(index).padStart(12, "0")}`);
const suspectId = "ab000001-0000-4000-8000-000000000001";
const year = Number(new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date()).slice(0, 4));
const tool = domainToolName("cai.finance.25.entry_correction");

const principal = (provider: AuthenticatedConnectorPrincipal["provider"] = null): AuthenticatedConnectorPrincipal => ({
  subject_id: subjectId, oauth_grant_id: "e8888888-8888-4888-8888-888888888888", client_id: "https://provider.example/client.json", provider,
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
        const inbox = /^\/receipt-scans\/([0-9a-f-]{36})(\/attach|\/approve-claim)?$/u.exec(path);
        if (inbox) {
          const ofClaim = inbox[1] === SCAN.claim;
          const scan = {
            id: inbox[1]!, club_id: clubId, file_id: "f1000001-0000-4000-8000-000000000001", kind: ofClaim ? "EXPENSE_CLAIM" : "RECEIPT", status: ofClaim ? "APPROVED" : "PENDING_REVIEW", submitted_by: subjectId,
            expense_record_id: ofClaim ? CLAIM.open : null, assigned_plan_id: null, pending_action: null, claim: ofClaim ? { ...claim(CLAIM.open), open_amount_cents: 4000, payouts: [{ entry_id: entryId, journal_number: 9, booking_date: `${year}-01-03`, amount_cents: 550 }] } : null,
          };
          if (request.method === "POST") posts.push({ path, body: await request.json() as JsonValue });
          return Response.json(scan);
        }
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
        if (path === `/entries/${suspectId}`) return Response.json({ id: suspectId, club_id: clubId, finance_plan_id: planId, budget_position_id: positionId, journal_number: 17, description: "Auslage: Getränke Maifest", expense_cents: 4000, booking_date: `${year}-01-02` });
        return Response.json({ detail: "not_found: unexpected" }, { status: 404 });
      },
    });
    store = new InMemoryDomainStateStore();
    server = new McpHttpServer({
      environment: "development", public_origin: "https://mcpdev.comvenio.app", edge_shared_secret: null, allowed_hosts: ["127.0.0.1"], allowed_origins: [],
      authenticator: { async authenticate() { return principal("anthropic"); } }, cli_authenticator: { async authenticate() { return principal(); } },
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
  // "cli" says that it stops for a person, "old-cli" is a CLI from before that rule.
  async function callTool(name: string, arguments_: Record<string, JsonValue>, caller: "cli" | "old-cli" | "mcp" = "cli"): Promise<ToolAnswer> {
    const response = await fetch(`${baseUrl}/${caller === "mcp" ? "mcp" : "cli"}`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpc, method: "tools/call", params: { name, arguments: arguments_, ...(caller === "cli" ? { _meta: CLI_CALL_META } : {}) } }),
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

  /** The client of the CLI as it is, only its address leads to the test server. */
  const cli = () => new CliConnectorClient({
    endpoint: "https://mcpdev.comvenio.app/cli", access_token: "cli-token",
    fetch: ((_url: unknown, init?: RequestInit) => fetch(`${baseUrl}/cli`, init)) as typeof fetch,
  });
  type Shown = Record<string, JsonValue> & { preview_effects: Record<string, JsonValue>[]; confirmation: { preview_id: string; confirmation_token: string }; idempotency_key: string; data: { preview: { safe_summary: string } } };
  const effectOf = (shown: Shown, type: string) => shown.preview_effects.find((effect) => effect.type === type);

  test("a thousand entries in not_paid_by: the CLI gets every one with number, day and amount, sent whole, read a few at a time", async () => {
    const shown = await runHub(cli(), "entry", "expense_claim_settle", { input: JSON.stringify({ claim_id: CLAIM.many, settlement_method: "CASH", not_paid_by: manyIds }) }) as Shown;
    expect(shown.confirmation_required).toBe(true);
    expect(shown.data.preview.safe_summary).toContain("Hat eine dieser 1000 Buchungen (zusammen 1.000,00 €; jede einzeln mit Nummer, Tag und Betrag in preview_effects unter not_paid_by)");
    expect(effectOf(shown, "expense_claim_settle")!.not_paid_by).toEqual(manyIds.map((id, index) => ({ entry_id: id, journal_number: 2000 + index, booking_date: `${year}-01-02`, amount_cents: 100, description: "Getränke" })));
    expect(posts.some((post) => post.path.includes(CLAIM.many))).toBe(false);
    await cli().confirm({ ...shown.confirmation, idempotency_key: shown.idempotency_key });
    expect((posts.find((post) => post.path.includes(CLAIM.many))!.body as { not_paid_by: string[] }).not_paid_by).toEqual(manyIds);
    expect(reads.most).toBeGreaterThan(1);
    expect(reads.most).toBeLessThanOrEqual(10);
  }, 60_000);

  test("a thousand entries for an assistant over MCP: they do not reach the person, so there is no confirmation", async () => {
    const refused = await callTool(tool, { input: { operation: "expense_claim_settle", claim_id: CLAIM.open, settlement_method: "CASH", not_paid_by: manyIds }, idempotency_key: "e3000001-0000-4000-8000-000000000007" }, "mcp");
    expect(refused.result.isError).toBe(true);
    expect(String(refused.result.structuredContent.cause)).toContain("Bereich „Offene Erstattungen“");
    expect(refused.result._meta?.["comvenio/confirmation"]).toBeUndefined();
  }, 60_000);

  test("the CLI stops before an entry pays a claim, on both ways: nothing is sent until the person confirms", async () => {
    const sent = () => posts.filter((post) => post.path === `/receipt-scans/${SCAN.claim}/attach`);
    for (const [index, run] of [
      () => runHub(cli(), "entry", "receipt_attach", { input: JSON.stringify({ scan_id: SCAN.claim, data: { entry_id: suspectId } }) }),
      () => runClassic(cli(), "beleg-anhaengen", SCAN.claim, { entry: suspectId }),
    ].entries()) {
      const shown = await run() as Shown;
      expect(shown.confirmation_required).toBe(true);
      expect(String(shown.next_step)).toStartWith("comvenio action confirm --preview-id ");
      expect(shown.data.preview.safe_summary).toContain("Die Buchung bezahlt damit die Auslage: Offen sind jetzt 40,00 €, danach nichts mehr.");
      expect(effectOf(shown, "claim_payment")).toMatchObject({ entry_id: suspectId, amount_cents: 4000, open_after_cents: 0 });
      expect(sent()).toHaveLength(index);
      await cli().confirm({ ...shown.confirmation, idempotency_key: shown.idempotency_key });
      expect(sent()).toHaveLength(index + 1);
    }
  });

  test("a CLI from before the rule gets no confirmation for an entry that pays a claim; a receipt of the club stays open to it", async () => {
    const before = posts.length;
    const old = (scan: string, n: number) => callTool(tool, { input: { operation: "receipt_attach", scan_id: scan, data: { entry_id: suspectId } }, idempotency_key: `e3000002-0000-4000-8000-00000000000${n}` }, "old-cli");
    const refused = await old(SCAN.claim, 1);
    expect(refused.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: expect.stringMatching(/^cli_update_required: Es wurde nichts geschrieben\. .+ Das CLI bitte aktualisieren/u) });
    expect(refused.result._meta?.["comvenio/confirmation"]).toBeUndefined();
    expect((await old(SCAN.club, 2)).result._meta?.["comvenio/confirmation"]).toBeDefined();
    expect(posts).toHaveLength(before);
  });

  test("a CLI from before the rule gets no confirmation to approve or pay a claim", async () => {
    const before = posts.length;
    const steps: ({ operation: string } & Record<string, JsonValue>)[] = [
      { operation: "receipt_approve_claim", scan_id: SCAN.claim, amount_cents: 4500, position_id: positionId, note: "Pfand abgezogen" },
      { operation: "expense_claim_settle", claim_id: CLAIM.open, settlement_method: "CASH" },
    ];
    for (const [n, input] of steps.entries()) {
      const call = (caller: "cli" | "old-cli", key: string) => callTool(tool, { input, idempotency_key: `e300000${key}-0000-4000-8000-00000000000${n}` }, caller);
      const refused = await call("old-cli", "3");
      expect(refused.result.structuredContent, input.operation).toMatchObject({ code: "CONFLICT", detail: expect.stringMatching(/^cli_update_required: Es wurde nichts geschrieben\. .+ Das CLI bitte aktualisieren/u) });
      expect(refused.result._meta?.["comvenio/confirmation"], input.operation).toBeUndefined();
      expect((await call("cli", "4")).result._meta?.["comvenio/confirmation"], input.operation).toBeDefined();
    }
    expect(posts).toHaveLength(before);
  });

  test("a receipt of the club is attached by the CLI in one go, as before", async () => {
    const done = await runHub(cli(), "entry", "receipt_attach", { input: JSON.stringify({ scan_id: SCAN.club, data: { entry_id: suspectId } }) });
    expect(done.confirmation_required).toBeUndefined();
    expect(posts.filter((post) => post.path === `/receipt-scans/${SCAN.club}/attach`)).toHaveLength(1);
  });

  test("approval and payout stop in the CLI too, and what their sentence only counts arrives", async () => {
    const before = posts.length;
    const approved = await runHub(cli(), "entry", "receipt_approve_claim", { input: JSON.stringify({ scan_id: SCAN.claim, amount_cents: 4500, position_id: positionId, note: "Pfand abgezogen" }) }) as Shown;
    expect(approved.confirmation_required).toBe(true);
    expect(effectOf(approved, "expense_claim_approve")).toMatchObject({ approved_cents: 4500, note: "Pfand abgezogen", payouts: [{ entry_id: entryId, journal_number: 9, booking_date: `${year}-01-03`, amount_cents: 550 }] });
    const settled = await runHub(cli(), "entry", "expense_claim_settle", { input: JSON.stringify({ claim_id: CLAIM.open, settlement_method: "CASH", not_paid_by: [suspectId] }) }) as Shown;
    expect(settled.confirmation_required).toBe(true);
    expect(effectOf(settled, "expense_claim_settle")!.not_paid_by).toEqual([{ entry_id: suspectId, journal_number: 17, booking_date: `${year}-01-02`, amount_cents: 4000, description: "Auslage: Getränke Maifest" }]);
    expect(posts).toHaveLength(before);
  });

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
