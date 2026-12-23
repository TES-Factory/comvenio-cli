// Contract finanz-fluss v1.5 § 6 and § 11 no. 2 (party comvenio-cli) through the real HTTP server,
// the domain runtime and both confirmation layers, against a small service of the contract's form:
// - the hint names „Bankkonto IBAN-Ende …“ and „Kasse Kennung …“, never the name of the account;
// - a cash box without a shortfall gets its sentence, tax_note its short form in safe_summary and
//   the full sentence in the effects; the longest case with one plan stays within 1,000 characters;
// - refusals of the check route: no confirmation, nothing sent, the first code with one sentence
//   per code;
// - an older service without refusals: CONFLICT when a closed year is touched, else as before;
// - refusals, cash_shortfalls and receipt_required are part of the binding;
// - 422 payment_date_receipt_required and cash_negative at the confirmation pass as their code
//   with the sentence that the state changed since the preview;
// - cai.finance.28 reconciliation: explained_deviations[] without reason, for every kind.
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
const bankId = "c3333333-3333-4333-8333-333333333333";
const cashId = "cacacaca-3333-4333-8333-33333333cccc";
const plan2022 = "c5555555-5555-4555-8555-555555552022";
const plan2023 = "c5555555-5555-4555-8555-555555552023";
const positionId = "c6666666-6666-4666-8666-666666666666";
const groupId = "cbababab-abab-4bab-8bab-abababababa1";
const noteId = "ccdcdcdc-cdcd-4dcd-8dcd-cdcdcdcdcdc3";
const receiptId = "cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcfc1";
const e = (n: number) => `ceeeeeee-eeee-4eee-8eee-${String(n).padStart(12, "0")}`;
const BANK_NAME = "Girokonto Max Mustermann";
const CASH_NAME = "Kasse Erika Musterfrau";
// finance-opening-correction v2 § 4 no. 5, the fixed sentence of the service (finanz-fluss v1.5 § 5 no. 1).
const TAX_NOTE = "Wurde für ein betroffenes Jahr schon eine Steuererklärung oder ein Mittelverwendungsnachweis abgegeben: Erkennt der Verein nachträglich, dass eine Erklärung unrichtig oder unvollständig ist und es dadurch zu einer Verkürzung von Steuern kommen kann oder gekommen ist, muss er das nach § 153 Abs. 1 AO unverzüglich anzeigen und richtigstellen. Bei gemeinnützigen Vereinen kann auch § 63 Abs. 3 AO betroffen sein. Comvenio gibt den Hinweis, verantwortlich ist der Verein.";
const SHORT_TAX = "Wurde für ein betroffenes Jahr schon eine Steuererklärung oder ein Mittelverwendungsnachweis abgegeben, kann eine Anzeige und Berichtigung nach § 153 Abs. 1 AO nötig sein (ggf. § 63 Abs. 3 AO); voller Hinweis in tax_note.";
const CASH_SENTENCE = "Der Vermerk ändert die Tagesbestände der Kasse (Kasse Kennung cacacaca) im Kassenbuch von 2022; kein Tag fällt dadurch unter null.";
const RECEIPT_REFUSAL = "Ein Vermerk, der Geld in das geprüfte Jahr 2022 oder aus ihm verschiebt, braucht einen Beleg (receipt_file_id), etwa den Kontoauszug. Nichts wurde geschrieben.";
const CASH_REFUSAL = "Der Vermerk ließe die Kasse (Kasse Kennung cacacaca) am 30.12.2022 im abgeschlossenen Jahr 2022 auf -5,00 € fallen. Das Kassenbuch eines abgeschlossenen Jahres darf nicht unter null fallen. Nichts wurde geschrieben.";
// finanz-fluss v1.7 § 2 no. 8, § 5 no. 1: an opening entered by hand. The check route names only the
// code, so the sentences name every case (no opening, opening from the year before, next year closed, an approved report).
const OPENING_REFUSAL = "Der Anfangsbestand des Kontos im Jahr nach diesem Zahlungstag steht fest, weil er nicht aus dem Vorjahr übernommen wurde. Das abgeschlossene Jahr davor darf ihm nicht widersprechen. Nichts wurde geschrieben.";
const OPENING_WAY = "Der Weg: das abgeschlossene Jahr und alle abgeschlossenen Jahre danach wiedereröffnen und im ersten den Anfangsbestand des Kontos prüfen. Fehlt er, eintragen; lässt er sich nicht eintragen, weil er aus dem Vorjahr kommt, die Differenz buchen. Dann den Zahlungstag erfassen und die Jahre der Reihe nach wieder abschließen. Wiedereröffnen kann nur Comvenio, bitte dort darum.";
const OPENING_HELD = "Hält ein genehmigter Kassenbericht den Anfangsbestand fest, geht das nicht; dann bleibt der Zahlungstag im laufenden Jahr.";
const STATE_CHANGED = "Es wurde nichts geschrieben. Der Stand hat sich seit der Vorschau geändert; bitte die Vorschau neu anfordern.";
const OLD_SERVICE = "Der Finanzdienst kennt die Prüfung auf Beleg und Kassenbestand im abgeschlossenen Jahr noch nicht";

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
    subject_id: subjectId, member_id: "c9999999-9999-4999-8999-999999999999", club_id: clubId, department_ids: [], permissions, sources: [],
    capability_version: "C".repeat(43), generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

const entry = (n: number, extra: Row = {}): Row => ({
  id: e(n), budget_position_id: positionId, club_id: clubId, finance_plan_id: plan2023, journal_number: 100 + n, entry_number: n,
  description: "Getränke", revenue_cents: null, expense_cents: 1000, booking_date: "2023-01-31", receipt_state: "MISSING",
  money_account_id: bankId, source_type: "MANUAL", approved_at: null, locked_at: null, reversal_of_entry_id: null, reversed_by_entry_id: null,
  created_at: "2023-01-31T09:00:00Z", payment_date: "2023-01-31", payment_date_origin: "ENTERED", payment_date_unconfirmed: false,
  payment_date_correction: null, document_group_id: n >= 2 ? groupId : null, ...extra,
});
const group = (extra: Row = {}): Row => ({
  id: groupId, club_id: clubId, plan_id: plan2023, money_account_id: bankId, payment_date: "2023-01-31", effective_payment_date: "2023-01-31",
  state: "APPROVED", fixed: false, payment_cents: -2000, group_total_cents: null, reversal_group_of: null, group_correction_id: null, reason: null, former_entries: null,
  parts: [{ entry_id: e(2), position_id: positionId, amount_cents: -1000 }, { entry_id: e(3), position_id: positionId, amount_cents: -1000 }],
  entries: [e(2), e(3)], ...extra,
});

/** One entry of closed_periods in the form of v1.5 § 4 no. 2, with the free texts the service sends. */
const period = (extra: Row = {}): Row => {
  const row: Row = {
    plan_id: plan2022, year: 2022, label: "Haushalt 2022 Max Mustermann", department_id: null,
    period_start: "2022-01-01", period_end: "2022-12-31", closed_at: "2026-12-21T09:30:00Z",
    audit_state: "AUDITED", audit_confirmations: 2, audit_required: 2,
    money_account_id: bankId, money_account_name: BANK_NAME, money_account_kind: "BANK", direction: "INTO", amount_cents: -1000, entry_ids: [e(1)], ...extra,
  };
  if (!("receipt_required" in extra)) row.receipt_required = row.audit_state === "AUDITED" && row.direction !== "WITHIN";
  return row;
};
const cashPeriod = (extra: Row = {}): Row => period({ money_account_id: cashId, money_account_name: CASH_NAME, money_account_kind: "CASH", ...extra });
const shortfall = (extra: Row = {}): Row => ({ plan_id: plan2022, year: 2022, money_account_id: cashId, day: "2022-12-30", balance_cents: -500, balance_before_cents: 500, ...extra });
/** The answer of the check route after v1.5 § 4 no. 3. */
const answer = (periods: Row[], extra: Row = {}): Row => ({
  confirmation_required: periods.length > 0,
  closed_plan_ids: [...new Set(periods.map((row) => String(row.plan_id)))].sort(),
  closed_periods: periods,
  refusals: [], cash_shortfalls: [],
  tax_note: periods.some((row) => row.direction !== "WITHIN") ? TAX_NOTE : null,
  ...extra,
});
/** The answer of a service after v1.4: without refusals, cash_shortfalls, tax_note and the two fields per entry. */
const olderAnswer = (periods: Row[]): Row => ({
  confirmation_required: periods.length > 0,
  closed_plan_ids: [...new Set(periods.map((row) => String(row.plan_id)))].sort(),
  closed_periods: periods.map(({ money_account_kind: _kind, receipt_required: _receipt, ...rest }) => rest),
});

describe("finanz-fluss v1.5 § 6 through the runtime", () => {
  const upstream: { method: string; path: string; body: string }[] = [];
  let check: Row = answer([period()]);
  // The service refuses the next note with this 422 (the state changed after the preview).
  let refuseNext: string | null = null;
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  const deviations: Row[] = [
    {
      kind: "PAYMENT_DATE_CORRECTION", entry_id: e(1), correction_id: noteId, moving_correction_id: "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd01", money_account_id: bankId, amount_cents: -1000,
      booked_payment_date: "2023-01-31", corrected_payment_date: "2022-12-30", recorded_at: "2026-12-21T10:00:00Z", reason: "Kontoauszug Erika Musterfrau",
      direction: "INTO", entry_plan_id: plan2023, closed_period_confirmed: true,
    },
    // finanz-fluss v1.6 § 2.3, § 4 no. 2: the entry of a reversal names its original; reason is the reason of the reversal.
    {
      kind: "PAYMENT_DATE_CORRECTION", entry_id: e(9), reversal_of_entry_id: e(1), correction_id: noteId, moving_correction_id: "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd01", money_account_id: bankId, amount_cents: 1000,
      booked_payment_date: null, corrected_payment_date: "2022-12-30", recorded_at: "2026-12-22T10:00:00Z", reason: "Storno wegen Erika Musterfrau",
      direction: "INTO", entry_plan_id: plan2023, closed_period_confirmed: true,
    },
    { kind: "TIMING", entry_id: e(2), correction_id: null, money_account_id: bankId, amount_cents: -500, reason: "Überweisung Max Mustermann am Jahresende" },
    { kind: "OPENING_CORRECTION", entry_id: null, correction_id: "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd02", money_account_id: cashId, amount_cents: 200, reason: "Zählprotokoll" },
  ];
  const planReconciliation: Row = { plan_id: plan2022, explained_deviations: deviations, explained_deviation_cents: -300, timing_cents: -1000, difference_cents: 0 };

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
          return Response.json([
            { id: bankId, club_id: clubId, name: BANK_NAME, kind: "BANK", iban_last4: "2051" },
            { id: cashId, club_id: clubId, name: CASH_NAME, kind: "CASH", iban_last4: null },
          ]);
        }
        if (request.method === "GET" && path === `/document-groups/${groupId}`) return Response.json(group());
        const read = /^\/entries\/([^/]+)$/u.exec(path);
        if (request.method === "GET" && read) return Response.json(entry(Number(read[1]!.slice(-12))));
        if (request.method === "POST" && path.endsWith("/payment-date-correction/check")) return Response.json(check);
        if (request.method === "POST" && path.endsWith("/payment-date-correction")) {
          const sent = JSON.parse(body) as Row;
          if (refuseNext !== null) {
            const code = refuseNext;
            refuseNext = null;
            const sentence = code === "cash_negative"
              ? `cash_negative: Cash on 2022-12-30 would be -5.00 on the cash box (${cashId}) in the closed plan 2022 (${plan2022}) — a note must not take the cash book of a closed year below zero`
              : code === "payment_day_in_closed_period"
              ? "payment_day_in_closed_period: The account Kasse Erika Musterfrau has no opening in the closed plan 2022-01-01–2022-12-31, and its opening in the plan 2023-01-01–2023-12-31 was entered by hand — reopen the closed plan, enter the opening balance of the account there, record the payment day and close it again"
              : `payment_date_receipt_required: The note moves money into the audited plan 2022 (${plan2022}) — a note into or out of an audited year needs a receipt (receipt_file_id), such as the bank statement`;
            return Response.json({ detail: sentence }, { status: 422 });
          }
          if (path.startsWith("/document-groups/")) return Response.json(group({ group_correction_id: noteId, effective_payment_date: sent.payment_date ?? "2023-01-31" }));
          return Response.json(entry(1, { payment_date: sent.payment_date ?? "2023-01-31", payment_date_origin: "ENTERED", payment_date_correction: {
            id: noteId, kind: sent.kind ?? "DAY", chain_no: 1, payment_date: sent.payment_date ?? null, supersedes_id: null, group_correction_id: null, created_at: "2026-12-21T10:00:00Z",
          } }));
        }
        if (request.method === "GET" && path === `/clubs/${clubId}/finance-plans/by-id/${plan2022}/reconciliation`) return Response.json(planReconciliation);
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

  type ToolAnswer = { result: { isError?: boolean; content?: { type: string; text: string }[]; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };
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
  const ENTRY_NOTE = `/entries/${e(1)}/payment-date-correction`;
  const GROUP_NOTE = `/document-groups/${groupId}/payment-date-correction`;
  const writes = (suffix: string) => upstream.filter((call) => call.method === "POST" && call.path.endsWith(suffix));
  const summaryOf = (shown: ToolAnswer) => String((shown.result.structuredContent.data as { preview: { safe_summary: string } }).preview.safe_summary);
  const effectsOf = (shown: ToolAnswer) => (shown.result._meta?.["comvenio/preview"] as { effects: Row[] }).effects;
  const confirm = (shown: ToolAnswer) => rpc("action_confirm", shown.result._meta!["comvenio/confirmation"] as Record<string, JsonValue>);
  const textOf = (shown: ToolAnswer) => (shown.result.content ?? []).map((part) => part.text).join("\n");
  let key = 0;
  const nextKey = () => `c4646464-4646-4464-8464-${String(++key).padStart(12, "0")}`;

  test("§ 6 no. 1, 2: the cash box by its id; cash sentence, short tax form, full tax_note in the effects; within 1,000 characters; confirm writes", async () => {
    // The longest case of one entry: an entry has one account, so one plan and one account; a cash
    // box adds the cash sentence, INTO the short tax form.
    check = answer([cashPeriod()]);
    const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
    const summary = summaryOf(shown);
    expect(summary).toContain("Achtung: Der Vermerk verschiebt 10,00 € (Kasse Kennung cacacaca) in das geprüfte Jahr 2022 (abgeschlossen am 21.12.2026, 2 von 2 Prüfbestätigungen).");
    expect(summary).toContain(CASH_SENTENCE);
    expect(summary).toContain(SHORT_TAX);
    // The full sentence of the service stays out of the sentence of the confirmation.
    expect(summary).not.toContain("Comvenio gibt den Hinweis");
    for (const name of [BANK_NAME, CASH_NAME, "Haushalt 2022"]) expect(summary).not.toContain(name);
    expect(summary.length).toBeLessThanOrEqual(1_000);
    const change = effectsOf(shown).find((row) => row.type === "payment_date_change")!;
    expect(change.tax_note).toBe(TAX_NOTE);
    expect(change.closed_periods).toEqual([
      { plan_id: plan2022, year: 2022, department_id: null, period_start: "2022-01-01", period_end: "2022-12-31", closed_at: "2026-12-21T09:30:00Z",
        audit_state: "AUDITED", audit_confirmations: 2, audit_required: 2, money_account_id: cashId, money_account_kind: "CASH", direction: "INTO", amount_cents: -1000,
        entry_ids: [e(1)], receipt_required: true },
    ]);
    expect(JSON.stringify(effectsOf(shown))).not.toContain(CASH_NAME);
    const before = writes(ENTRY_NOTE).length;
    const done = await confirm(shown);
    expect(done.result.isError, JSON.stringify(done.result.structuredContent)).not.toBe(true);
    expect(writes(ENTRY_NOTE)).toHaveLength(before + 1);
    expect(JSON.parse(writes(ENTRY_NOTE).at(-1)!.body)).toMatchObject({ confirmed_closed_plan_ids: [plan2022] });
  });

  test("§ 6 no. 1: the bank account by the end of its IBAN, never its name", async () => {
    check = answer([period()]);
    const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(summaryOf(shown)).toContain("Achtung: Der Vermerk verschiebt 10,00 € (Bankkonto IBAN-Ende 2051) in das geprüfte Jahr 2022");
    expect(summaryOf(shown)).not.toContain(BANK_NAME);
  });

  test("§ 6 no. 2, § 11 no. 2: length probe with one plan, two accounts (bank and cash box) and all sentences — since v1.6 § 3 the short form, never cut", async () => {
    check = answer([period(), cashPeriod()]);
    const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    // The full form measured 1,037 characters with the sentence of the entry; finanz-fluss v1.6 § 3
    // shows the short form instead (the measured cases are in finance-closed-period-notes-v16).
    expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
    expect(summaryOf(shown).length).toBeLessThanOrEqual(900);
    expect(shown.result._meta?.["comvenio/confirmation"]).toBeDefined();
  });

  test("§ 5 no. 1, § 6 no. 2: only WITHIN — no short form, tax_note null; the cash sentence stays for a cash box", async () => {
    check = answer([cashPeriod({ direction: "WITHIN", amount_cents: 0 })]);
    const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(shown.result.isError).not.toBe(true);
    const summary = summaryOf(shown);
    expect(summary).toContain("verschiebt den Zahlungstag (Kasse Kennung cacacaca) innerhalb des geprüften Jahres 2022");
    expect(summary).toContain(CASH_SENTENCE);
    expect(summary).not.toContain("§ 153");
    const change = effectsOf(shown).find((row) => row.type === "payment_date_change")!;
    expect(change.tax_note).toBeNull();
  });

  test("§ 6 no. 2: a bank account alone gets no cash sentence", async () => {
    check = answer([period()]);
    const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(summaryOf(shown)).not.toContain("Kassenbuch von");
    expect(summaryOf(shown)).toContain(SHORT_TAX);
  });

  test("§ 6 no. 3: refusals — no confirmation, nothing sent, the code with its sentence (entry and group)", async () => {
    const cases: [Row, string, string[]][] = [
      [answer([period()], { refusals: ["payment_date_receipt_required"] }), "payment_date_receipt_required", [RECEIPT_REFUSAL]],
      [answer([cashPeriod()], { refusals: ["cash_negative"], cash_shortfalls: [shortfall()] }), "cash_negative", [CASH_REFUSAL]],
      // Both codes: both sentences, the code of the first.
      [answer([cashPeriod()], { refusals: ["payment_date_receipt_required", "cash_negative"], cash_shortfalls: [shortfall()] }), "payment_date_receipt_required", [RECEIPT_REFUSAL, CASH_REFUSAL]],
      // finanz-fluss v1.7 § 2 no. 8, § 5 no. 1: the opening entered by hand, also without any closed period, before the other two.
      [answer([], { refusals: ["payment_day_in_closed_period"] }), "payment_day_in_closed_period", [OPENING_REFUSAL, OPENING_WAY, OPENING_HELD]],
      [answer([period()], { refusals: ["payment_day_in_closed_period", "payment_date_receipt_required"] }), "payment_day_in_closed_period", [OPENING_REFUSAL, OPENING_WAY, OPENING_HELD, RECEIPT_REFUSAL]],
      [answer([cashPeriod()], { refusals: ["payment_day_in_closed_period", "payment_date_receipt_required", "cash_negative"], cash_shortfalls: [shortfall()] }), "payment_day_in_closed_period", [OPENING_REFUSAL, OPENING_WAY, OPENING_HELD, RECEIPT_REFUSAL, CASH_REFUSAL]],
    ];
    for (const [tool, input, suffix] of [[DAY_TOOL, entryNote, ENTRY_NOTE], [GROUP_TOOL, groupNote, GROUP_NOTE]] as const) {
      for (const [shape, code, sentences] of cases) {
        const periods = (shape.closed_periods as Row[]).map((row) => ({ ...row, entry_ids: tool === GROUP_TOOL ? [e(2), e(3)] : [e(1)] }));
        check = { ...shape, closed_periods: periods };
        const before = writes(suffix).length;
        const refused = await rpc(tool, { input, idempotency_key: nextKey() });
        expect(refused.result.isError, `${tool} ${code}`).toBe(true);
        expect(refused.result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: code });
        expect(refused.result.structuredContent.notes).toEqual(sentences);
        const text = textOf(refused);
        for (const sentence of sentences) expect(text).toContain(sentence);
        expect(text).not.toContain(cashId);
        expect(text).not.toContain(CASH_NAME);
        expect(refused.result._meta?.["comvenio/confirmation"]).toBeUndefined();
        expect(writes(suffix)).toHaveLength(before);
      }
    }
  });

  test("§ 6 no. 5: an older service without refusals — CONFLICT when a closed year is touched, else as before", async () => {
    check = olderAnswer([period()]);
    const before = writes(ENTRY_NOTE).length + writes(GROUP_NOTE).length;
    for (const [tool, input] of [[DAY_TOOL, entryNote], [GROUP_TOOL, { ...groupNote }]] as const) {
      if (tool === GROUP_TOOL) check = olderAnswer([period({ entry_ids: [e(2), e(3)] })]);
      const refused = await rpc(tool, { input, idempotency_key: nextKey() });
      expect(refused.result.isError).toBe(true);
      expect(refused.result.structuredContent.code).toBe("CONFLICT");
      expect(textOf(refused)).toContain(OLD_SERVICE);
    }
    expect(writes(ENTRY_NOTE).length + writes(GROUP_NOTE).length).toBe(before);
    // No closed year: the note runs as before.
    check = olderAnswer([]);
    const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
    const done = await confirm(shown);
    expect(done.result.isError).not.toBe(true);
    expect(JSON.parse(writes(ENTRY_NOTE).at(-1)!.body)).not.toHaveProperty("confirmed_closed_plan_ids");
  });

  test("§ 6 no. 3: refusals, cash_shortfalls and receipt_required are bound — a change of receipt_required after the preview writes nothing", async () => {
    // With a receipt the note may go into the year in any audit state; between preview and
    // confirmation the year becomes audited (the receipt is now required): another state, no write.
    check = answer([period({ audit_state: "IN_PROGRESS", audit_confirmations: 1 })]);
    const withReceipt = { ...entryNote, receipt_file_id: receiptId };
    const shown = await rpc(DAY_TOOL, { input: withReceipt, idempotency_key: nextKey() });
    expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
    expect((effectsOf(shown).find((row) => row.type === "payment_date_change")!.closed_periods as Row[])[0]!.receipt_required).toBe(false);
    const before = writes(ENTRY_NOTE).length;
    check = answer([period()]);
    const refused = await confirm(shown);
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent.code).toBe("CONFLICT");
    expect(writes(ENTRY_NOTE)).toHaveLength(before);
  });

  test("§ 6 no. 3: a refusal that appears between preview and confirmation stops the confirmation, nothing is sent", async () => {
    check = answer([cashPeriod()]);
    const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(shown.result.isError).not.toBe(true);
    const before = writes(ENTRY_NOTE).length;
    check = answer([cashPeriod()], { refusals: ["cash_negative"], cash_shortfalls: [shortfall()] });
    const refused = await confirm(shown);
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent).toMatchObject({ detail: "cash_negative" });
    expect(writes(ENTRY_NOTE)).toHaveLength(before);
  });

  test("§ 6 no. 3: 422 payment_day_in_closed_period, payment_date_receipt_required or cash_negative at the confirmation — the code passes, the state changed, nothing written", async () => {
    for (const code of ["payment_day_in_closed_period", "payment_date_receipt_required", "cash_negative"]) {
      check = answer([period()]);
      const shown = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
      expect(shown.result.isError).not.toBe(true);
      refuseNext = code;
      const refused = await confirm(shown);
      expect(refused.result.isError, code).toBe(true);
      expect(refused.result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: code });
      expect(refused.result.structuredContent.notes).toEqual([STATE_CHANGED]);
      const text = textOf(refused);
      expect(text).toContain(STATE_CHANGED);
      expect(text).not.toContain(plan2022);
      expect(text).not.toContain(cashId);
    }
  });

  test("§ 4: an answer that does not fit together is no answer; nothing is shown or written", async () => {
    const broken: Row[] = [
      // receipt_required against audit_state and direction.
      answer([period({ receipt_required: false })]),
      answer([period({ direction: "WITHIN", amount_cents: 0, receipt_required: true })]),
      // an unknown refusal, or closed_period_confirmation_required (never in refusals).
      answer([period()], { refusals: ["closed_period_confirmation_required"] }),
      answer([period()], { refusals: ["cash_negative", "payment_date_receipt_required"], cash_shortfalls: [shortfall()] }),
      // v1.7 § 5 no. 1: payment_day_in_closed_period stands before the other two.
      answer([period()], { refusals: ["payment_date_receipt_required", "payment_day_in_closed_period"] }),
      // cash_negative without a shortfall, or a shortfall without cash_negative.
      answer([cashPeriod()], { refusals: ["cash_negative"] }),
      answer([cashPeriod()], { cash_shortfalls: [shortfall()] }),
      // a shortfall on a bank account, or on an account the answer does not list.
      answer([period()], { refusals: ["cash_negative"], cash_shortfalls: [shortfall({ money_account_id: bankId })] }),
      // a shortfall that is not below zero.
      answer([cashPeriod()], { refusals: ["cash_negative"], cash_shortfalls: [shortfall({ balance_cents: 0 })] }),
      // an unknown kind of account, a tax note that is no text.
      answer([period({ money_account_kind: "IN_KIND" })]),
      answer([period()], { tax_note: 5 }),
      // with refusals the answer must carry the other fields of v1.5.
      { ...answer([period()]), cash_shortfalls: undefined } as unknown as Row,
    ];
    for (const shape of broken) {
      check = JSON.parse(JSON.stringify(shape)) as Row;
      const before = writes(ENTRY_NOTE).length;
      const refused = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
      expect(refused.result.isError, JSON.stringify(shape)).toBe(true);
      expect(refused.result.structuredContent.code, JSON.stringify(shape)).toBe("CONFLICT");
      expect(writes(ENTRY_NOTE)).toHaveLength(before);
    }
  });

  for (const [who, rights] of [["club", { manage_finances: true }], ["auditor", { view_finances: true }]] as const) {
    test(`§ 6 no. 4, v1.6 § 4 no. 2: cai.finance.28 reconciliation without reason at every kind, reversal_of_entry_id passes, all other fields unchanged (${who})`, async () => {
      permissions = rights;
      try {
        const plan = await rpc(domainToolName("cai.finance.28.plan_result"), { input: { operation: "reconciliation", plan_id: plan2022 } });
        expect(plan.result.isError, JSON.stringify(plan.result.structuredContent)).not.toBe(true);
        const text = JSON.stringify(plan.result.structuredContent);
        for (const reason of ["Kontoauszug Erika Musterfrau", "Storno wegen Erika Musterfrau", "Überweisung Max Mustermann", "Zählprotokoll", '"reason"']) expect(text, reason).not.toContain(reason);
        // The answer of the service, wherever the tool result carries it.
        const find = (value: JsonValue): Row | null => {
          if (value === null || typeof value !== "object") return null;
          if (!Array.isArray(value) && Array.isArray(value.explained_deviations)) return value as Row;
          for (const inner of Object.values(value)) { const hit = find(inner as JsonValue); if (hit) return hit; }
          return null;
        };
        const data = find(plan.result.structuredContent as JsonValue)!;
        expect(data.explained_deviations).toEqual(deviations.map(({ reason: _reason, ...rest }) => rest));
        expect(data.explained_deviation_cents).toBe(-300);
      } finally {
        permissions = { manage_finances: true };
      }
    });
  }
});
