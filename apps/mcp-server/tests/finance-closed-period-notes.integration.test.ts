// Contract finanz-fluss v1.4 § 3 and § 8 no. 2 (party comvenio-cli) through the real HTTP server,
// the domain runtime and both confirmation layers, against a small service of the contract's form:
// - the preview of a note reads the check route with the body it will send and shows the hint per
//   closed plan (wording per audit_state and direction), the closed periods in its effects and the
//   plan ids in its binding;
// - only action_confirm writes, and it sends exactly confirmed_closed_plan_ids of the preview;
// - the input never carries confirmed_closed_plan_ids (VALIDATION_FAILED);
// - without the check route (older service, 404/405) nothing is written (CONFLICT);
// - 422 closed_period_confirmation_required reaches the caller as its code with the fixed sentence;
// - cai.finance.24 reconciliation and cai.finance.28 reconciliation/result pass the new fields
//   of § 4 unchanged, for the club and for the auditor.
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

// Test identifiers, not real ones.
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "c7777777-7777-4777-8777-777777777777";
const accountId = "c3333333-3333-4333-8333-333333333333";
const plan2022 = "c5555555-5555-4555-8555-555555552022";
const plan2023 = "c5555555-5555-4555-8555-555555552023";
const positionId = "c6666666-6666-4666-8666-666666666666";
const groupId = "cbababab-abab-4bab-8bab-abababababa1";
const noteId = "ccdcdcdc-cdcd-4dcd-8dcd-cdcdcdcdcdc3";
const e = (n: number) => `ceeeeeee-eeee-4eee-8eee-${String(n).padStart(12, "0")}`;
const ACCOUNT_NAME = "Girokonto Max Mustermann";

type Row = Record<string, JsonValue>;
let permissions: Record<string, boolean> = { manage_finances: true };

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "c8888888-8888-4888-8888-888888888888",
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
    member_id: "c9999999-9999-4999-8999-999999999999",
    club_id: clubId,
    department_ids: [],
    permissions,
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

const entry = (n: number, extra: Row = {}): Row => ({
  id: e(n), budget_position_id: positionId, club_id: clubId, finance_plan_id: plan2023, journal_number: 100 + n, entry_number: n,
  description: "Getränke", revenue_cents: null, expense_cents: 1000, booking_date: "2023-01-31", receipt_state: "MISSING",
  money_account_id: accountId, source_type: "MANUAL", approved_at: null, locked_at: null, reversal_of_entry_id: null, reversed_by_entry_id: null,
  created_at: "2023-01-31T09:00:00Z", payment_date: "2023-01-31", payment_date_origin: "ENTERED", payment_date_unconfirmed: false,
  payment_date_correction: null, document_group_id: n >= 2 ? groupId : null, ...extra,
});
/** What the tests change at the group the service answers with. */
let groupExtra: Row = {};
const group = (extra: Row = {}): Row => ({
  id: groupId, club_id: clubId, plan_id: plan2023, money_account_id: accountId, payment_date: "2023-01-31", effective_payment_date: "2023-01-31",
  state: "APPROVED", fixed: false, payment_cents: -2000, group_total_cents: null, reversal_group_of: null, group_correction_id: null, reason: null, former_entries: null,
  parts: [{ entry_id: e(2), position_id: positionId, amount_cents: -1000 }, { entry_id: e(3), position_id: positionId, amount_cents: -1000 }],
  entries: [e(2), e(3)], ...extra,
});

/**
 * One entry of closed_periods (§ 2 no. 3), with the free texts the service sends — in the form of
 * the service after finanz-fluss v1.5 § 4 no. 2 (money_account_kind, receipt_required); a CLI after
 * v1.5 refuses a check without them once a closed year is touched (v1.5 § 6 no. 5, own test file).
 * The receipt of a note into an audited year is given (receipt_file_id), so nothing is refused.
 */
const period = (extra: Row = {}): Row => {
  const row: Row = {
    plan_id: plan2022, year: 2022, label: "Haushalt 2022 Max Mustermann", department_id: null,
    period_start: "2022-01-01", period_end: "2022-12-31", closed_at: "2026-12-21T09:30:00Z",
    audit_state: "AUDITED", audit_confirmations: 2, audit_required: 2,
    money_account_id: accountId, money_account_name: ACCOUNT_NAME, money_account_kind: "BANK", direction: "INTO", amount_cents: -1000, entry_ids: [e(1)], ...extra,
  };
  return { ...row, receipt_required: row.audit_state === "AUDITED" && row.direction !== "WITHIN" };
};
const required = (periods: Row[]): Row => ({
  confirmation_required: periods.length > 0,
  closed_plan_ids: [...new Set(periods.map((row) => String(row.plan_id)))].sort(),
  closed_periods: periods,
  refusals: [], cash_shortfalls: [], tax_note: periods.some((row) => row.direction !== "WITHIN") ? "Wurde für ein betroffenes Jahr schon … (TAX_NOTE)" : null,
});

describe("finanz-fluss v1.4 § 3 through the runtime", () => {
  const upstream: { method: string; path: string; body: string }[] = [];
  // What the check route answers now; null: the route is missing (older service, 404); "405": method.
  let check: Row | null | "405" = required([period()]);
  // The service refuses the next note with 422 although the confirmation matches (a closure in between).
  let refuseNext = false;
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  const reconciliation: Row = {
    plan_id: plan2022, period_start: "2022-01-01", period_end: "2022-12-31",
    accounts: [{
      account: { id: accountId, club_id: clubId, name: "Girokonto", kind: "BANK" }, plan_only: false, entry_count: 4,
      opening_balance_cents: 250000, revenue_cents: 571000, expense_cents: 572000, opening_corrections_cents: 0,
      computed_balance_cents: 249000, statement_balance_cents: 250000, statement_date: "2022-12-31", difference_cents: -1000,
      period_revenue_cents: 571000, period_expense_cents: 572000, period_opening_corrections_cents: 0, period_end_balance_cents: 249000,
      post_close_notes_cents: -1000, period_post_close_notes_cents: -1000, difference_open_cents: 0,
    }, {
      account: { id: "c3333333-3333-4333-8333-33333333aaaa", club_id: clubId, name: "Jugendkasse", kind: "CASH" }, plan_only: true, entry_count: 1,
      opening_balance_cents: null, revenue_cents: 1000, expense_cents: 0, computed_balance_cents: null, statement_balance_cents: null, difference_cents: null,
      period_revenue_cents: null, period_expense_cents: null, period_end_balance_cents: null,
      post_close_notes_cents: 0, period_post_close_notes_cents: null, difference_open_cents: null,
    }],
    entries_without_account: { count: 0, revenue_cents: 0, expense_cents: 0 },
  };
  const deviation: Row = {
    kind: "PAYMENT_DATE_CORRECTION", entry_id: e(1), correction_id: noteId, money_account_id: accountId, amount_cents: -1000,
    booked_payment_date: "2023-01-31", corrected_payment_date: "2022-12-30", recorded_at: "2026-12-21T10:00:00Z", reason: "Kontoauszug",
    direction: "INTO", entry_plan_id: plan2023, closed_period_confirmed: true,
  };
  const planReconciliation: Row = { plan_id: plan2022, explained_deviations: [deviation], explained_deviation_cents: -1000, timing_cents: -1000, difference_cents: 0 };
  const planResult: Row = {
    plan_id: plan2022,
    balances: {
      accounts: [{ money_account_id: accountId, statement_balance_cents: 250000, computed_balance_cents: 249000, difference_cents: 1000, post_close_notes_cents: -1000, difference_open_cents: 0 }],
      difference_cents: 1000, deviates: true, post_close_notes_cents: -1000, unexplained_difference_cents: 0, deviates_unexplained: false,
    },
  };

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        const body = await request.text();
        upstream.push({ method: request.method, path: url.pathname, body });
        const path = url.pathname.replace(/^\/finance/u, "");
        if (request.method === "GET" && path === `/clubs/${clubId}/money-accounts`) {
          return Response.json([{ id: accountId, club_id: clubId, name: ACCOUNT_NAME, kind: "BANK", iban_last4: "2051" }]);
        }
        if (request.method === "GET" && path === `/document-groups/${groupId}`) return Response.json(group(groupExtra));
        const read = /^\/entries\/([^/]+)$/u.exec(path);
        if (request.method === "GET" && read) return Response.json(entry(Number(read[1]!.slice(-12))));
        if (request.method === "POST" && path.endsWith("/payment-date-correction/check")) {
          if (check === null) return Response.json({ detail: "Not Found" }, { status: 404 });
          if (check === "405") return Response.json({ detail: "Method Not Allowed" }, { status: 405 });
          return Response.json(check);
        }
        if (request.method === "POST" && path.endsWith("/payment-date-correction")) {
          const sent = JSON.parse(body) as Row;
          const wanted = check !== null && check !== "405" ? (check.closed_plan_ids as string[]) : [];
          const given = Array.isArray(sent.confirmed_closed_plan_ids) ? (sent.confirmed_closed_plan_ids as string[]) : [];
          if (refuseNext || [...wanted].sort().join() !== [...given].sort().join()) {
            refuseNext = false;
            return Response.json({ detail: `closed_period_confirmation_required: The note moves money into the closed and audited plan 2022 (${plan2022}) — read …/payment-date-correction/check and repeat with confirmed_closed_plan_ids` }, { status: 422 });
          }
          if (path.startsWith("/document-groups/")) return Response.json(group({ group_correction_id: noteId, effective_payment_date: sent.payment_date ?? "2023-01-31" }));
          return Response.json(entry(1, { payment_date: sent.payment_date ?? "2023-01-31", payment_date_origin: "ENTERED", payment_date_correction: {
            id: noteId, kind: sent.kind ?? "DAY", chain_no: 1, payment_date: sent.payment_date ?? null, supersedes_id: null, group_correction_id: null, created_at: "2026-12-21T10:00:00Z",
          } }));
        }
        if (request.method === "GET" && path === `/clubs/${clubId}/finance-plans/by-id/${plan2022}/money-accounts/reconciliation`) return Response.json(reconciliation);
        if (request.method === "GET" && path === `/clubs/${clubId}/finance-plans/by-id/${plan2022}/reconciliation`) return Response.json(planReconciliation);
        if (request.method === "GET" && path === `/clubs/${clubId}/finance-plans/by-id/${plan2022}/result`) return Response.json(planResult);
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
    try {
      if (server) await server.drain();
    } finally {
      await store?.close();
      await api?.stop(true);
    }
  });

  type ToolAnswer = { result: { isError?: boolean; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };
  let rpcId = 0;
  async function rpc(name: string, args: Record<string, JsonValue>): Promise<ToolAnswer> {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
    });
    expect(response.status).toBe(200);
    return JSON.parse(await response.text()) as ToolAnswer;
  }
  const DAY_TOOL = domainToolName("cai.finance.46.payment_date");
  const GROUP_TOOL = domainToolName("cai.finance.47.document_group");
  const entryNote = { operation: "note", entry_id: e(1), kind: "DAY", payment_date: "2022-12-30", reason: "Kontoauszug zeigt 30.12.2022" };
  const groupNote = { operation: "note", group_id: groupId, kind: "DAY", payment_date: "2022-12-30", reason: "Kontoauszug zeigt 30.12.2022" };
  const writes = (suffix: string) => upstream.filter((call) => call.method === "POST" && call.path.endsWith(suffix));
  const checks = (suffix: string) => upstream.filter((call) => call.method === "POST" && call.path.endsWith(`${suffix}/check`));
  const summaryOf = (answer: ToolAnswer) => String((answer.result.structuredContent.data as { preview: { safe_summary: string } }).preview.safe_summary);
  const effectsOf = (answer: ToolAnswer) => (answer.result._meta?.["comvenio/preview"] as { effects: Row[] }).effects;
  const confirm = (shown: ToolAnswer) => rpc("action_confirm", shown.result._meta!["comvenio/confirmation"] as Record<string, JsonValue>);
  let key = 0;
  const nextKey = () => `c4646464-4646-4464-8464-${String(++key).padStart(12, "0")}`;
  const ENTRY_NOTE = `/entries/${e(1)}/payment-date-correction`;
  const GROUP_NOTE = `/document-groups/${groupId}/payment-date-correction`;

  test("§ 3 no. 1, 2: the preview reads the check route and shows the hint; only the confirmation writes, with the plan ids of the preview", async () => {
    check = required([period()]);
    const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(shown.result.isError).not.toBe(true);
    expect(shown.result.structuredContent.widget).toBe("confirmation");
    const summary = summaryOf(shown);
    expect(summary).toContain("Achtung: Der Vermerk verschiebt 10,00 € (Bankkonto IBAN-Ende 2051) in das geprüfte Jahr 2022 (abgeschlossen am 21.12.2026, 2 von 2 Prüfbestätigungen).");
    expect(summary).toContain("Der Abschlussbeleg und gespeicherte Exporte bleiben unverändert. Live gerechnete Werte und neue Exporte von 2022 zeigen den Vermerk als erklärte Abweichung; das Folgejahr zeigt ihn als Überleitung.");
    // Built from the fields, never a sentence or a free text of the service.
    expect(summary).not.toContain(ACCOUNT_NAME);
    expect(summary).not.toContain("Haushalt 2022");
    // The check route got the body the note will send, without a confirmation.
    const sentCheck = JSON.parse(checks(ENTRY_NOTE).at(-1)!.body) as Row;
    expect(sentCheck).toEqual({ kind: "DAY", payment_date: "2022-12-30", reason: "Kontoauszug zeigt 30.12.2022" });
    const change = effectsOf(shown).find((row) => row.type === "payment_date_change")!;
    expect(change.closed_plan_ids).toEqual([plan2022]);
    expect(change.closed_periods).toEqual([{
      plan_id: plan2022, year: 2022, department_id: null, period_start: "2022-01-01", period_end: "2022-12-31", closed_at: "2026-12-21T09:30:00Z",
      audit_state: "AUDITED", audit_confirmations: 2, audit_required: 2, money_account_id: accountId, money_account_kind: "BANK", direction: "INTO", amount_cents: -1000,
      entry_ids: [e(1)], receipt_required: true,
    }]);
    expect(writes(ENTRY_NOTE)).toHaveLength(0);

    const done = await confirm(shown);
    expect(done.result.isError).not.toBe(true);
    expect(writes(ENTRY_NOTE)).toHaveLength(1);
    expect(JSON.parse(writes(ENTRY_NOTE)[0]!.body)).toEqual({ kind: "DAY", payment_date: "2022-12-30", reason: "Kontoauszug zeigt 30.12.2022", confirmed_closed_plan_ids: [plan2022] });
  });

  test("§ 3 no. 1: wording per audit_state and direction", async () => {
    const cases: [Row[], string[]][] = [
      [[period({ audit_state: "IN_PROGRESS", audit_confirmations: 1, direction: "OUT_OF", amount_cents: 1000 })],
        ["verschiebt 10,00 € (Bankkonto IBAN-Ende 2051) aus dem abgeschlossenen Jahr 2022 (Prüfung läuft, 1 von 2; abgeschlossen am 21.12.2026)."]],
      [[period({ audit_state: "NOT_AUDITED", audit_confirmations: 0, direction: "WITHIN", amount_cents: 0 })],
        ["verschiebt den Zahlungstag (Bankkonto IBAN-Ende 2051) innerhalb des abgeschlossenen Jahres 2022 (abgeschlossen am 21.12.2026)."]],
      [[period({ direction: "WITHIN", amount_cents: 0 })], ["innerhalb des geprüften Jahres 2022 (abgeschlossen am 21.12.2026, 2 von 2 Prüfbestätigungen)"]],
      [[period({ direction: "OUT_OF", amount_cents: 1000 })], ["aus dem geprüften Jahr 2022"]],
      [[period({ audit_state: "NOT_AUDITED", audit_confirmations: 0 })], ["in das abgeschlossene Jahr 2022 (abgeschlossen am 21.12.2026)"]],
      [[period({ audit_state: "IN_PROGRESS", audit_confirmations: 1 })], ["in das abgeschlossene Jahr 2022 (Prüfung läuft, 1 von 2;"]],
      // Two closed plans: one hint each, the years once in the closing sentence.
      [[period({ direction: "OUT_OF", amount_cents: 1000 }), period({ plan_id: plan2023, year: 2023, period_start: "2023-01-01", period_end: "2023-12-31", audit_state: "NOT_AUDITED", audit_confirmations: 0 })],
        ["aus dem geprüften Jahr 2022", "Achtung: Der Vermerk verschiebt 10,00 € (Bankkonto IBAN-Ende 2051) in das abgeschlossene Jahr 2023", "neue Exporte von 2022 und 2023"]],
    ];
    for (const [periods, texts] of cases) {
      check = required(periods);
      const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
      expect(shown.result.isError, JSON.stringify(periods)).not.toBe(true);
      for (const text of texts) expect(summaryOf(shown), text).toContain(text);
    }
    check = required([period()]);
  });

  test("§ 3 no. 1, § 1 no. 3: the closing words say per direction what happens (B-2026-12-21-32-01)", async () => {
    const SHIFT = "Live gerechnete Werte und neue Exporte von";
    const DEVIATION = "als erklärte Abweichung";
    const FOLLOWING = "Überleitung";
    const plan2023Period = { plan_id: plan2023, year: 2023, period_start: "2023-01-01", period_end: "2023-12-31" };
    const summaryFor = async (periods: Row[]) => {
      check = required(periods);
      const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
      expect(shown.result.isError, JSON.stringify(periods)).not.toBe(true);
      return summaryOf(shown);
    };
    // WITHIN: the day moves inside the closed year; totals, balances and the following year stay.
    const within = await summaryFor([period({ direction: "WITHIN", amount_cents: 0 })]);
    expect(within).toContain("Der Abschlussbeleg und gespeicherte Exporte bleiben unverändert.");
    expect(within).toContain("Im Jahr 2022 ändern sich Kassenbuch und Tagesbestände, und neue Exporte von 2022 führen den Vermerk in zahlungsvermerke.csv; Jahressummen, Endbestände und das Folgejahr bleiben gleich.");
    // B-2026-12-21-34-02: new exports do carry the note (zahlungsvermerke.csv), so not „nur“.
    expect(within).not.toContain("ändern sich nur");
    expect(within).not.toContain(SHIFT);
    expect(within).not.toContain(DEVIATION);
    expect(within).not.toContain(FOLLOWING);
    // INTO and OUT_OF keep the sentence of § 3 no. 1.
    for (const direction of ["INTO", "OUT_OF"]) {
      const moved = await summaryFor([period({ direction, amount_cents: direction === "INTO" ? -1000 : 1000 })]);
      expect(moved).toContain("Live gerechnete Werte und neue Exporte von 2022 zeigen den Vermerk als erklärte Abweichung; das Folgejahr zeigt ihn als Überleitung.");
      expect(moved).not.toContain("Kassenbuch");
    }
    // Mixed: a shift in 2023 and a move inside 2022. With the short tax note of v1.5 § 6 no. 2 the
    // full form exceeds 1,000 characters (1,197); since finanz-fluss v1.6 § 3 the short form is
    // shown, with the short closing sentence per direction.
    const mixed = await summaryFor([period({ direction: "WITHIN", amount_cents: 0 }), period(plan2023Period)]);
    expect(mixed.length).toBeLessThanOrEqual(900);
    expect(mixed).toContain("neue Werte und Exporte von 2023 zeigen den Vermerk als erklärte Abweichung.");
    expect(mixed).toContain("Im Jahr 2022 ändern sich Kassenbuch, Tagesbestände und neue Exporte, nicht Endbestände und Folgejahr.");
    // WITHIN and a shift in the same year (two accounts): the shift decides, the year is named once.
    const both = await summaryFor([period({ direction: "WITHIN", amount_cents: 0 }), period()]);
    expect(both).toContain("neue Exporte von 2022 zeigen");
    expect(both).not.toContain("Kassenbuch");
    check = required([period()]);
  });

  test("§ 3 no. 1: without a touched closed plan the preview stays as before and the note sends no confirmation", async () => {
    check = required([]);
    const before = writes(ENTRY_NOTE).length;
    const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(summaryOf(shown)).not.toContain("Achtung");
    const change = effectsOf(shown).find((row) => row.type === "payment_date_change")!;
    expect(change.closed_plan_ids).toEqual([]);
    expect(change.closed_periods).toEqual([]);
    const done = await confirm(shown);
    expect(done.result.isError).not.toBe(true);
    expect(writes(ENTRY_NOTE)).toHaveLength(before + 1);
    expect(JSON.parse(writes(ENTRY_NOTE).at(-1)!.body)).not.toHaveProperty("confirmed_closed_plan_ids");
    check = required([period()]);
  });

  test("§ 3 no. 3: confirmed_closed_plan_ids is no input of the connector", async () => {
    const calls = upstream.length;
    for (const [tool, input] of [[DAY_TOOL, entryNote], [GROUP_TOOL, groupNote]] as const) {
      const refused = await rpc(tool, { input: { ...input, confirmed_closed_plan_ids: [plan2022] }, idempotency_key: nextKey() });
      expect(refused.result.isError).toBe(true);
      // The strict input schema refuses it before the runtime runs (the tool set's own parse
      // answers VALIDATION_FAILED, see the contract test of this file's name).
      expect(JSON.stringify(refused.result)).toContain("Unrecognized key");
      expect(JSON.stringify(refused.result)).toContain("confirmed_closed_plan_ids");
    }
    expect(upstream.length).toBe(calls);
  });

  test("§ 3 no. 4: without the check route (404 or 405) the CLI writes nothing and says why", async () => {
    for (const missing of [null, "405"] as const) {
      check = missing;
      const before = writes(ENTRY_NOTE).length + writes(GROUP_NOTE).length;
      for (const [tool, input] of [[DAY_TOOL, entryNote], [GROUP_TOOL, groupNote]] as const) {
        const refused = await rpc(tool, { input, idempotency_key: nextKey() });
        expect(refused.result.isError).toBe(true);
        expect(refused.result.structuredContent.code).toBe("CONFLICT");
        expect(JSON.stringify(refused.result.structuredContent)).toContain("kennt die Prüfung auf abgeschlossene Jahre noch nicht");
      }
      expect(writes(ENTRY_NOTE).length + writes(GROUP_NOTE).length).toBe(before);
    }
    check = required([period()]);
  });

  test("§ 3 no. 2: a touched plan that changed after the preview refuses the confirmation, nothing is written", async () => {
    check = required([]);
    const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    const before = writes(ENTRY_NOTE).length;
    check = required([period()]);
    const refused = await confirm(shown);
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: "preview_outdated" });
    // finance-payment-notes-cli v1 § 4.3: the person is asked for a new preview, not only told of a conflict.
    expect(JSON.stringify(refused.result.structuredContent)).toContain("Der Stand hat sich seit der Vorschau geändert; bitte eine neue Vorschau anfordern.");
    expect(writes(ENTRY_NOTE)).toHaveLength(before);
  });

  test("§ 3 no. 4: 422 closed_period_confirmation_required passes as its code with the fixed sentence", async () => {
    check = required([period()]);
    const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    refuseNext = true;
    const refused = await confirm(shown);
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "closed_period_confirmation_required" });
    const text = JSON.stringify(refused.result.structuredContent);
    expect(text).toContain("Der Stand hat sich seit der Vorschau geändert; bitte die Vorschau neu anfordern.");
    expect(text).not.toContain(plan2022);
  });

  test("§ 3 no. 1, 2: the group note reads its check route and sends the plan ids of the preview", async () => {
    check = required([period({ entry_ids: [e(2), e(3)], amount_cents: -2000 })]);
    const shown = await rpc(GROUP_TOOL, { input: groupNote, idempotency_key: nextKey() });
    expect(shown.result.isError).not.toBe(true);
    expect(summaryOf(shown)).toContain("Achtung: Der Vermerk verschiebt 20,00 € (Bankkonto IBAN-Ende 2051) in das geprüfte Jahr 2022");
    expect(JSON.parse(checks(GROUP_NOTE).at(-1)!.body)).toEqual({ kind: "DAY", payment_date: "2022-12-30", reason: "Kontoauszug zeigt 30.12.2022" });
    const change = effectsOf(shown).find((row) => row.type === "document_group_change")!;
    expect(change.closed_plan_ids).toEqual([plan2022]);
    expect(writes(GROUP_NOTE)).toHaveLength(0);
    const done = await confirm(shown);
    expect(done.result.isError).not.toBe(true);
    expect(writes(GROUP_NOTE)).toHaveLength(1);
    expect(JSON.parse(writes(GROUP_NOTE)[0]!.body)).toMatchObject({ confirmed_closed_plan_ids: [plan2022] });
  });

  test("payment-notes-cli v1 § 4.3: a group whose members do not fit says so and names the way on", async () => {
    const members = Array.from({ length: 70 }, (_, n) => e(n + 2));
    groupExtra = { payment_cents: -70_000, entries: members, parts: members.map((id) => ({ entry_id: id, position_id: positionId, amount_cents: -1000 })) };
    check = required([]);
    try {
      const before = writes(GROUP_NOTE).length;
      const refused = await rpc(GROUP_TOOL, { input: groupNote, idempotency_key: nextKey() });
      expect(refused.result.isError).toBe(true);
      expect(refused.result.structuredContent.code).toBe("CONFLICT");
      const text = JSON.stringify(refused.result.structuredContent);
      expect(text).toContain("Die Vorschau passt nicht vollständig in die Bestätigung (über 1.000 Zeichen, meist zu viele Mitglieder); es wurde nichts geschrieben.");
      expect(text).toContain("Die Gruppe bitte in der Web-App bearbeiten.");
      expect(writes(GROUP_NOTE)).toHaveLength(before);
    } finally {
      groupExtra = {};
      check = required([period()]);
    }
  });

  test("§ 3 no. 1: an entry id the call does not move is no check answer; nothing is shown or written", async () => {
    check = required([period({ entry_ids: [e(9)] })]);
    const before = writes(ENTRY_NOTE).length;
    const refused = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent.code).toBe("CONFLICT");
    expect(writes(ENTRY_NOTE)).toHaveLength(before);
    check = required([period()]);
  });

  for (const [who, rights] of [["club", { manage_finances: true }], ["auditor", { view_finances: true }]] as const) {
    test(`§ 3 no. 5: cai.finance.24 and cai.finance.28 pass the fields of § 4 unchanged (${who})`, async () => {
      permissions = rights;
      try {
        const accounts = await rpc(domainToolName("cai.finance.24.money_account"), { input: { operation: "reconciliation", plan_id: plan2022 } });
        expect(accounts.result.isError).not.toBe(true);
        const rows = JSON.stringify(accounts.result.structuredContent);
        for (const text of ['"post_close_notes_cents":-1000', '"period_post_close_notes_cents":-1000', '"difference_open_cents":0', '"period_post_close_notes_cents":null', '"difference_open_cents":null', '"post_close_notes_cents":0']) {
          expect(rows, text).toContain(text);
        }
        const plan = await rpc(domainToolName("cai.finance.28.plan_result"), { input: { operation: "reconciliation", plan_id: plan2022 } });
        expect(plan.result.isError).not.toBe(true);
        const explained = JSON.stringify(plan.result.structuredContent);
        for (const text of ['"direction":"INTO"', `"entry_plan_id":"${plan2023}"`, '"closed_period_confirmed":true', `"money_account_id":"${accountId}"`]) expect(explained, text).toContain(text);
        const result = await rpc(domainToolName("cai.finance.28.plan_result"), { input: { operation: "result", plan_id: plan2022 } });
        expect(result.result.isError).not.toBe(true);
        const balances = JSON.stringify(result.result.structuredContent);
        for (const text of ['"post_close_notes_cents":-1000', '"difference_open_cents":0', '"unexplained_difference_cents":0', '"deviates_unexplained":false', '"deviates":true']) {
          expect(balances, text).toContain(text);
        }
      } finally {
        permissions = { manage_finances: true };
      }
    });
  }
});
