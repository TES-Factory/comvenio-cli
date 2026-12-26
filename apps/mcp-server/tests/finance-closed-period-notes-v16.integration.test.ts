// Contract finanz-fluss v1.6 § 3, § 4 no. 2 and § 7 no. 2 (party comvenio-cli) and
// finance-payment-notes-cli v1.1 § 4, through the real HTTP server, the domain runtime and both
// confirmation layers, against a small service of the contract's form:
// - length probes: per case the measured length of the full form and of the shown form; the full
//   form up to 1,000 characters, else the short form (at most 900 in every case of § 7 no. 2), else
//   CONFLICT with closed_period_hint_too_long and no write; the shown form is always exactly one of
//   both built texts, never cut;
// - OPENING (§ 2.11, F-38) as its own sentence or appended to the hint of its plan;
// - the four ways of a reversal with the check route, confirmation and receipt; without the route
//   (404) as before (F-28), a receipt of the call then named as not stored and not sent;
// - payment-notes-cli v1.1: a group with 30 members in the short form, the proof that the preview
//   output of the CLI shows every member with its number and amount, and the switch of the double;
// - finanz-fluss v1.7 § 5 no. 1: per way a check route that names only OPENING (case A for the plan
//   of the day, a following year closed after the note) — confirmation offered, the hint only the
//   line „Eröffnung“ with closing, cash and tax sentence, the receipt asked for and sent.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import { CLI_CALL_META, type JsonValue } from "@comvenio/connector-contracts";
import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicReasonSentence } from "../../../packages/connector-contracts/src/public-errors.ts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import { CliConnectorClient } from "../../../src/mcp/client.ts";
import { formatCallText } from "../../../src/commands/action-output.ts";
import { findConfirmation, runHub } from "../../../src/commands/finance-connector.ts";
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
import { SUMMARY_FORM_SEAM, type SummaryForms } from "../src/tools/finance/payment-notes.ts";

// Test identifiers, not real ones.
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "c7777777-7777-4777-8777-777777777777";
const bankId = "c3333333-3333-4333-8333-333333333333";
const cashId = "cacacaca-3333-4333-8333-33333333ccc1";
const cash2Id = "cbcbcbcb-3333-4333-8333-33333333ccc2";
const cash3Id = "cdcdcdcd-3333-4333-8333-33333333ccc3";
const positionId = "c6666666-6666-4666-8666-666666666666";
const groupId = "cbababab-abab-4bab-8bab-abababababa1";
const bigGroupId = "cbabab30-abab-4bab-8bab-abababababa2";
const transferId = "c2121212-1212-4212-8212-121212121212";
const departmentTransferId = "c2323232-2323-4323-8323-232323232323";
const noteId = "ccdcdcdc-cdcd-4dcd-8dcd-cdcdcdcdcdc3";
const receiptId = "cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcfc1";
const plan = (year: number) => `c5555555-5555-4555-8555-55555555${year}`;
const e = (n: number) => `ceeeeeee-eeee-4eee-8eee-${String(n).padStart(12, "0")}`;
const BANK_NAME = "Girokonto Max Mustermann";
const TAX_NOTE = "Wurde für ein betroffenes Jahr schon eine Steuererklärung oder ein Mittelverwendungsnachweis abgegeben: Erkennt der Verein nachträglich, dass eine Erklärung unrichtig oder unvollständig ist und es dadurch zu einer Verkürzung von Steuern kommen kann oder gekommen ist, muss er das nach § 153 Abs. 1 AO unverzüglich anzeigen und richtigstellen. Bei gemeinnützigen Vereinen kann auch § 63 Abs. 3 AO betroffen sein. Comvenio gibt den Hinweis, verantwortlich ist der Verein.";
const SHORTER_TAX = "Bei schon abgegebener Erklärung ggf. Anzeige nach § 153 Abs. 1 AO (ggf. § 63 Abs. 3 AO); voller Hinweis in tax_note.";
const STATE = "abgeschlossen am 21.12.2026, 2 von 2 Prüfbestätigungen";
const TOO_LONG = "passt auch gekürzt nicht in die Bestätigung";
// F-28: the sentence of the preview when a receipt goes to a service before v1.6.
const RECEIPT_NOT_STORED = "Der Beleg (receipt_file_id) wird bei dieser Fassung des Finanzdienstes nicht am Storno gespeichert; das Storno läuft ohne Beleg.";
const RECEIPT_NOT_KEPT = "Der Beleg (receipt_file_id) wird nicht am Storno gespeichert, weil es den Endbestand keines abgeschlossenen Jahres gegenüber dessen Abschluss ändert; das Storno läuft ohne Beleg.";
// The worst case of § 3 no. 4: seven-digit amounts, five-digit journal numbers.
const BIG = 123_456_789;

type Row = Record<string, JsonValue>;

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
    subject_id: subjectId, member_id: "c9999999-9999-4999-8999-999999999999", club_id: clubId, department_ids: [], permissions: { manage_finances: true }, sources: [],
    capability_version: "C".repeat(43), generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

const entryRow = (n: number, extra: Row = {}): Row => ({
  id: e(n), budget_position_id: positionId, club_id: clubId, finance_plan_id: plan(2023), journal_number: 100 + n, entry_number: n,
  description: "Getränke", revenue_cents: null, expense_cents: 1000, booking_date: "2023-01-31", receipt_state: "MISSING",
  money_account_id: cashId, source_type: "MANUAL", approved_at: null, locked_at: null, reversal_of_entry_id: null, reversed_by_entry_id: null,
  created_at: "2023-01-31T09:00:00Z", payment_date: "2023-01-31", payment_date_origin: "ENTERED", payment_date_unconfirmed: false,
  payment_date_correction: null, document_group_id: null, ...extra,
});
const groupRow = (id: string, members: number[], amount: number, extra: Row = {}): Row => ({
  id, club_id: clubId, plan_id: plan(2023), money_account_id: cashId, payment_date: "2023-01-31", effective_payment_date: "2023-01-31",
  state: "APPROVED", fixed: false, payment_cents: -amount * members.length, group_total_cents: null, reversal_group_of: null, group_correction_id: null, reason: null, former_entries: null,
  parts: members.map((n) => ({ entry_id: e(n), position_id: positionId, amount_cents: -amount })), entries: members.map(e), ...extra,
});

/** One entry of closed_periods (v1.5 § 4 no. 2, v1.6 § 2.10 no. 2), with the free texts the service sends. */
const period = (year: number, extra: Row = {}): Row => {
  const row: Row = {
    plan_id: plan(year), year, label: `Haushalt ${year} Max Mustermann`, department_id: null,
    period_start: `${year}-01-01`, period_end: `${year}-12-31`, closed_at: "2026-12-21T09:30:00Z",
    audit_state: "AUDITED", audit_confirmations: 2, audit_required: 2,
    money_account_id: bankId, money_account_name: BANK_NAME, money_account_kind: "BANK", direction: "INTO", amount_cents: -1000, entry_ids: [e(1)], ...extra,
  };
  if (!("receipt_required" in extra)) row.receipt_required = row.audit_state === "AUDITED" && row.direction !== "WITHIN";
  return row;
};
const cash = (year: number, extra: Row = {}, account = cashId): Row => period(year, { money_account_id: account, money_account_name: "Kasse Erika Musterfrau", money_account_kind: "CASH", ...extra });
const answer = (periods: Row[], extra: Row = {}): Row => ({
  confirmation_required: periods.length > 0,
  closed_plan_ids: [...new Set(periods.map((row) => String(row.plan_id)))].sort(),
  closed_periods: periods,
  refusals: [], cash_shortfalls: [],
  tax_note: periods.some((row) => row.direction !== "WITHIN") ? TAX_NOTE : null,
  ...extra,
});

describe("finanz-fluss v1.6 § 3, § 4 no. 2 and payment-notes-cli v1.1 through the runtime", () => {
  const upstream: { method: string; path: string; body: string }[] = [];
  const entries = new Map<string, Row>();
  const groups = new Map<string, Row>();
  let check: Row | "file_invalid" = answer([]);
  // The check route of a reversal; "missing" answers 404 like a service before v1.6.
  let reverseCheck: Row | "missing" | "not_allowed" | "file_invalid" = answer([]);
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;
  let forms: SummaryForms[] = [];

  function reset(): void {
    entries.clear();
    groups.clear();
    for (const n of [1, 2, 3, 9]) entries.set(e(n), entryRow(n));
    for (const n of [2, 3]) entries.set(e(n), entryRow(n, { document_group_id: groupId }));
    groups.set(groupId, groupRow(groupId, [2, 3], 1000));
    const thirty = Array.from({ length: 30 }, (_, index) => 200 + index);
    // Seven-digit amounts: the list of the members alone does not fit 1,000 characters (v1 § 7, „Großer Satz“).
    for (const n of thirty) entries.set(e(n), entryRow(n, { document_group_id: bigGroupId, expense_cents: BIG }));
    groups.set(bigGroupId, groupRow(bigGroupId, thirty, BIG));
    check = answer([]);
    reverseCheck = answer([]);
    SUMMARY_FORM_SEAM.group_members_in_effects = true;
  }
  /** e(1) and e(9) as a reversal pair. */
  function pair(big = false): void {
    const amount = big ? BIG : 1000;
    entries.set(e(1), entryRow(1, { reversed_by_entry_id: e(9), expense_cents: amount, ...(big ? { journal_number: 10001 } : {}) }));
    entries.set(e(9), entryRow(9, { reversal_of_entry_id: e(1), revenue_cents: amount, expense_cents: null, ...(big ? { journal_number: 10009 } : {}) }));
  }
  function bigEntry(): void {
    entries.set(e(1), entryRow(1, { expense_cents: BIG, journal_number: 10001 }));
  }
  function bigGroup(): void {
    for (const n of [2, 3]) entries.set(e(n), entryRow(n, { document_group_id: groupId, expense_cents: BIG, journal_number: 10000 + n }));
    groups.set(groupId, groupRow(groupId, [2, 3], BIG));
  }

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        const body = await request.text();
        upstream.push({ method: request.method, path: url.pathname.replace(/^\/finance/u, ""), body });
        const path = url.pathname.replace(/^\/finance/u, "");
        if (request.method === "GET" && path === `/clubs/${clubId}/money-accounts`) {
          return Response.json([
            { id: bankId, club_id: clubId, name: BANK_NAME, kind: "BANK", iban_last4: "2051" },
            { id: cashId, club_id: clubId, name: "Kasse Erika Musterfrau", kind: "CASH", iban_last4: null },
            { id: cash2Id, club_id: clubId, name: "Kasse Jugend", kind: "CASH", iban_last4: null },
            { id: cash3Id, club_id: clubId, name: "Kasse Fest", kind: "CASH", iban_last4: null },
          ]);
        }
        const group = /^\/document-groups\/([^/]+)$/u.exec(path);
        if (request.method === "GET" && group && groups.has(group[1]!)) return Response.json(groups.get(group[1]!));
        const read = /^\/entries\/([^/]+)$/u.exec(path);
        if (request.method === "GET" && read && entries.has(read[1]!)) return Response.json(entries.get(read[1]!));
        const transfer = { id: transferId, club_id: clubId, from_account_id: cashId, to_account_id: bankId, amount_cents: 1000, transfer_date: "2023-01-31", status: "BOOKED", from_journal_number: 41, to_journal_number: 42 };
        if (request.method === "GET" && path === `/clubs/${clubId}/account-transfers/${transferId}`) return Response.json(transfer);
        if (request.method === "POST" && path.endsWith("/payment-date-correction/check")) {
          return check === "file_invalid" ? Response.json({ detail: "receipt_file_invalid: file belongs to another plan" }, { status: 422 }) : Response.json(check);
        }
        if (request.method === "POST" && path.endsWith("/reverse/check")) {
          if (reverseCheck === "missing") return Response.json({ detail: "Not Found" }, { status: 404 });
          if (reverseCheck === "not_allowed") return Response.json({ detail: "Method Not Allowed" }, { status: 405 });
          if (reverseCheck === "file_invalid") return Response.json({ detail: "receipt_file_invalid: file belongs to another plan" }, { status: 422 });
          return Response.json(reverseCheck);
        }
        if (request.method === "POST" && path.endsWith("/payment-date-correction")) {
          const sent = JSON.parse(body) as Row;
          const id = path.split("/")[2]!;
          if (path.startsWith("/document-groups/")) return Response.json({ ...groups.get(id)!, group_correction_id: noteId, effective_payment_date: sent.payment_date ?? "2023-01-31" });
          return Response.json({ ...entries.get(id)!, payment_date: sent.payment_date ?? "2023-01-31", payment_date_correction: {
            id: noteId, kind: sent.kind ?? "DAY", chain_no: 1, payment_date: sent.payment_date ?? null, supersedes_id: null, group_correction_id: null, created_at: "2026-12-21T10:00:00Z",
          } });
        }
        if (request.method === "POST" && path === `/entries/${e(1)}/reverse`) {
          return Response.json({ ...entries.get(e(1))!, id: e(99), journal_number: 199, revenue_cents: 1000, expense_cents: null, reversal_of_entry_id: e(1) }, { status: 201 });
        }
        if (request.method === "POST" && path === `/clubs/${clubId}/account-transfers/${transferId}/reverse`) return Response.json({ ...transfer, status: "REVERSED" });
        if (request.method === "POST" && path === `/clubs/${clubId}/department-transfers/${departmentTransferId}/reverse`) {
          return Response.json({ id: departmentTransferId, club_id: clubId, status: "REVERSED" });
        }
        if (request.method === "POST" && path === `/document-groups/${groupId}/reverse`) {
          // A service before v1.6 forbids unknown fields at the group reversal (DocumentGroupReverse, extra="forbid").
          if (typeof reverseCheck === "string" && "receipt_file_id" in (JSON.parse(body || "{}") as Row)) {
            return Response.json({ detail: [{ type: "extra_forbidden", loc: ["body", "receipt_file_id"], msg: "Extra inputs are not permitted" }] }, { status: 422 });
          }
          return Response.json(groupRow("cbababab-abab-4bab-8bab-abababababa9", [12, 13], -1000, { reversal_group_of: groupId, fixed: true }));
        }
        return Response.json({ detail: "Not Found" }, { status: 404 });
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
    SUMMARY_FORM_SEAM.observe = null;
    SUMMARY_FORM_SEAM.group_members_in_effects = true;
    try {
      if (server) await server.drain();
    } finally {
      await store?.close();
      await api?.stop(true);
    }
  });
  beforeEach(() => {
    reset();
    upstream.length = 0;
    forms = [];
    SUMMARY_FORM_SEAM.observe = (seen) => { forms.push(seen); };
  });
  afterEach(() => { SUMMARY_FORM_SEAM.observe = null; });

  type ToolAnswer = { result: { isError?: boolean; content?: { type: string; text: string }[]; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };
  let rpcId = 0;
  // As the CLI calls it (its `_meta` says that it stops for a person); null is a CLI from before that rule.
  async function rpc(name: string, args: Record<string, JsonValue>, meta: object | null = CLI_CALL_META): Promise<ToolAnswer> {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args, ...(meta ? { _meta: meta } : {}) } }),
    });
    expect(response.status).toBe(200);
    return JSON.parse(await response.text()) as ToolAnswer;
  }
  const DAY_TOOL = domainToolName("cai.finance.46.payment_date");
  const GROUP_TOOL = domainToolName("cai.finance.47.document_group");
  const ENTRY_TOOL = domainToolName("cai.finance.25.entry_correction");
  const ACCOUNT_TOOL = domainToolName("cai.finance.24.money_account");
  const DEPARTMENT_TOOL = domainToolName("cai.finance.27.department_transfer");
  const entryNote = { operation: "note", entry_id: e(1), kind: "DAY", payment_date: "2022-12-30", reason: "Kontoauszug zeigt 30.12.2022" };
  const groupNote = (id = groupId) => ({ operation: "note", group_id: id, kind: "DAY", payment_date: "2022-12-30", reason: "Kontoauszug zeigt 30.12.2022" });
  const summaryOf = (shown: ToolAnswer) => String((shown.result.structuredContent.data as { preview: { safe_summary: string } }).preview.safe_summary);
  const effectsOf = (shown: ToolAnswer) => (shown.result._meta?.["comvenio/preview"] as { effects: Row[] }).effects;
  const confirm = (shown: ToolAnswer) => rpc("action_confirm", shown.result._meta!["comvenio/confirmation"] as Record<string, JsonValue>);
  const textOf = (shown: ToolAnswer) => (shown.result.content ?? []).map((part) => part.text).join("\n");
  const posts = (suffix: string) => upstream.filter((call) => call.method === "POST" && call.path.endsWith(suffix));
  let key = 0;
  const nextKey = () => `c4646464-4646-4464-8464-${String(++key).padStart(12, "0")}`;
  /** The forms of the last preview: both built texts and the one shown. */
  const lastForms = () => forms.at(-1)!;

  // § 7 no. 2: the cases of the length probe. Measured with the formats of § 3 no. 3; full = length of
  // the full form (stage 1), short = length of the short form (stage 2), form = the one shown (or overflow).
  type Probe = { name: string; tool: string; input: Row; setup: () => void; full: number; short: number; form: "full" | "short" | "overflow"; offered?: boolean };
  const pairIds = [e(1), e(9)];
  const PROBES: Probe[] = [
    { name: "one plan, one cash box, INTO (v1.5: 984)", tool: DAY_TOOL, input: entryNote, setup: () => { check = answer([cash(2022)]); }, full: 972, short: 564, form: "full" },
    { name: "bank and cash box (v1.5: 1,037)", tool: DAY_TOOL, input: entryNote, setup: () => { check = answer([period(2022), cash(2022)]); }, full: 1037, short: 629, form: "short", offered: true },
    { name: "two plans, WITHIN 2022 and INTO 2023 (v1.5: 1,197)", tool: DAY_TOOL, input: entryNote,
      setup: () => { check = answer([period(2022, { direction: "WITHIN", amount_cents: 0 }), period(2023)]); }, full: 1197, short: 774, form: "short" },
    { name: "reversal pair, WITHIN, bank (v1.5: 902)", tool: DAY_TOOL, input: entryNote,
      setup: () => { pair(); check = answer([period(2022, { direction: "WITHIN", amount_cents: 0, entry_ids: pairIds })]); }, full: 902, short: 417, form: "full" },
    { name: "reversal pair, WITHIN, cash box", tool: DAY_TOOL, input: entryNote,
      setup: () => { pair(); check = answer([cash(2022, { direction: "WITHIN", amount_cents: 0, entry_ids: pairIds })]); }, full: 1031, short: 478, form: "short" },
    { name: "reversal pair, INTO, cash box", tool: DAY_TOOL, input: entryNote,
      setup: () => { pair(); check = answer([cash(2022, { entry_ids: pairIds })]); }, full: 1183, short: 612, form: "short", offered: true },
    { name: "reversal pair, OUT_OF, bank", tool: DAY_TOOL, input: entryNote,
      setup: () => { pair(); check = answer([period(2022, { direction: "OUT_OF", amount_cents: 1000, entry_ids: pairIds })]); }, full: 1056, short: 553, form: "short" },
    { name: "reversal pair, INTO, year not audited", tool: DAY_TOOL, input: entryNote,
      setup: () => { pair(); check = answer([period(2022, { audit_state: "NOT_AUDITED", audit_confirmations: 0, entry_ids: pairIds })]); }, full: 1033, short: 530, form: "short" },
    { name: "group of two, INTO, cash box, audited", tool: GROUP_TOOL, input: groupNote(),
      setup: () => { check = answer([cash(2022, { entry_ids: [e(2), e(3)], amount_cents: -2000 })]); }, full: 1056, short: 586, form: "short" },
    { name: "worst case § 3 no. 4, note (pair, INTO and OUT_OF in two plans, two cash boxes, both audited, tax; computed 887)", tool: DAY_TOOL, input: entryNote,
      setup: () => {
        pair(true);
        check = answer([cash(2022, { amount_cents: -BIG, entry_ids: pairIds }), cash(2023, { direction: "OUT_OF", amount_cents: BIG, entry_ids: pairIds }, cash2Id)]);
      }, full: 1498, short: 859, form: "short" },
    { name: "worst case § 3 no. 4, reversal (group of two, plan of the day and following year OPENING, two cash boxes, both audited, tax; computed 848)", tool: GROUP_TOOL,
      input: { operation: "reverse", group_id: groupId, reason: "Doppelt gebucht", receipt_file_id: receiptId },
      setup: () => {
        bigGroup();
        reverseCheck = answer([cash(2022, { amount_cents: 2 * BIG, entry_ids: [e(2), e(3)] }), cash(2023, { direction: "OPENING", amount_cents: 2 * BIG, entry_ids: [e(2), e(3)] }, cash2Id)]);
      }, full: 1353, short: 826, form: "short" },
    { name: "reversal of an entry, case B, cash box, audited, tax", tool: ENTRY_TOOL,
      input: { operation: "reverse", entry_id: e(1), data: { reason: "Doppelt gebucht" }, receipt_file_id: receiptId },
      setup: () => { reverseCheck = answer([cash(2022, { amount_cents: 1000 })]); }, full: 761, short: 556, form: "full" },
    { name: "note at a pair from Y to Y-1, both closed, OPENING appended to Y (computed 884)", tool: DAY_TOOL, input: entryNote,
      setup: () => {
        pair(true);
        check = answer([
          cash(2023, { direction: "OUT_OF", amount_cents: BIG, entry_ids: pairIds }),
          cash(2023, { direction: "OPENING", amount_cents: BIG, entry_ids: pairIds }),
          cash(2022, { amount_cents: -BIG, entry_ids: pairIds }),
        ]);
      }, full: 1522, short: 883, form: "short" },
    { name: "note at a pair from Y+1 to Y-1, OPENING of Y as its own sentence (computed 870)", tool: DAY_TOOL, input: entryNote,
      setup: () => {
        pair(true);
        // Y+1 is open: INTO Y-1 and the opening of Y, two plans.
        check = answer([
          cash(2022, { amount_cents: -BIG, entry_ids: pairIds }, cash2Id),
          cash(2023, { direction: "OPENING", amount_cents: -BIG, entry_ids: pairIds }, cash2Id),
        ]);
      }, full: 1500, short: 870, form: "short" },
    { name: "three plans, group reversal (Y-2 and Y in case B, Y-1 over the opening, three cash boxes; computed 1,065)", tool: GROUP_TOOL,
      input: { operation: "reverse", group_id: groupId, reason: "Doppelt gebucht", receipt_file_id: receiptId },
      setup: () => {
        bigGroup();
        reverseCheck = answer([
          cash(2021, { amount_cents: BIG, entry_ids: [e(2)] }),
          cash(2022, { direction: "OPENING", amount_cents: BIG, entry_ids: [e(2)] }, cash2Id),
          cash(2023, { amount_cents: BIG, entry_ids: [e(3)] }, cash3Id),
        ]);
      }, full: 1656, short: 1062, form: "overflow" },
    { name: "three plans, note at a pair to Y-2, chain Y-1 and Y, three cash boxes (computed 1,106)", tool: DAY_TOOL, input: entryNote,
      setup: () => {
        pair(true);
        check = answer([
          cash(2021, { amount_cents: -BIG, entry_ids: pairIds }),
          cash(2022, { direction: "OPENING", amount_cents: -BIG, entry_ids: pairIds }, cash2Id),
          cash(2023, { direction: "OPENING", amount_cents: -BIG, entry_ids: pairIds }, cash3Id),
        ]);
      }, full: 1798, short: 1106, form: "overflow" },
    { name: "three plans, note at an entry to Y-2, chain Y-1 and Y, three cash boxes (computed 1,051)", tool: DAY_TOOL, input: entryNote,
      setup: () => {
        bigEntry();
        check = answer([
          cash(2021, { amount_cents: -BIG }),
          cash(2022, { direction: "OPENING", amount_cents: -BIG }, cash2Id),
          cash(2023, { direction: "OPENING", amount_cents: -BIG }, cash3Id),
        ]);
      }, full: 1580, short: 1051, form: "overflow" },
    { name: "three plans, note at an entry to Y-2, chain Y-1 and Y, bank (computed 868)", tool: DAY_TOOL, input: entryNote,
      setup: () => {
        bigEntry();
        check = answer([period(2021, { amount_cents: -BIG }), period(2022, { direction: "OPENING", amount_cents: -BIG }), period(2023, { direction: "OPENING", amount_cents: -BIG })]);
      }, full: 1193, short: 868, form: "short", offered: true },
  ];

  for (const probe of PROBES) {
    test(`§ 7 no. 2 length probe: ${probe.name}`, async () => {
      probe.setup();
      const before = upstream.filter((call) => call.method === "POST" && !call.path.endsWith("/check")).length;
      const shown = await rpc(probe.tool, { input: probe.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      const built = lastForms();
      // Measured, reported with the build (both lengths per case).
      console.log(`LEN | ${probe.name} | full ${built.full.length} | short ${built.short.length} | shown ${built.shown === null ? "-" : built.shown.length}`);
      // The measured lengths of both forms (§ 7 no. 2: per case in the test).
      expect(built.full.length).toBe(probe.full);
      expect(built.short.length).toBe(probe.short);
      if (probe.form === "overflow") {
        expect(built.full.length).toBeGreaterThan(1_000);
        expect(built.short.length).toBeGreaterThan(1_000);
        expect(built.shown).toBeNull();
        expect(shown.result.isError).toBe(true);
        // The reason, not only CONFLICT (Gegenlesung): the connector's own code with its sentence.
        expect(shown.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: "closed_period_hint_too_long" });
        expect(textOf(shown)).toContain(TOO_LONG);
        expect(shown.result._meta?.["comvenio/confirmation"]).toBeUndefined();
        expect(upstream.filter((call) => call.method === "POST" && !call.path.endsWith("/check")).length).toBe(before);
        return;
      }
      expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
      const summary = summaryOf(shown);
      // Never cut: the shown text is exactly one of both built texts.
      expect([built.full, built.short]).toContain(summary);
      expect(summary).toBe(built.shown!);
      if (probe.form === "full") {
        expect(summary).toBe(built.full);
        expect(summary.length).toBeLessThanOrEqual(1_000);
      } else {
        expect(built.full.length).toBeGreaterThan(1_000);
        expect(summary).toBe(built.short);
        expect(summary.length).toBeLessThanOrEqual(900);
      }
      if (probe.offered) expect(shown.result._meta?.["comvenio/confirmation"]).toBeDefined();
    });
  }

  test("§ 3 no. 3: the short form keeps every amount, account, year and state of the full form; the operation sentence word for word", async () => {
    // Entry: bank and cash box in one plan.
    check = answer([period(2022), cash(2022)]);
    const single = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    const one = lastForms();
    expect(summaryOf(single)).toBe(one.short);
    expect(one.short).toContain(`Achtung: Der Vermerk verschiebt 10,00 € (Bankkonto IBAN-Ende 2051) in das geprüfte Jahr 2022 und 10,00 € (Kasse Kennung cacacaca) in das geprüfte Jahr 2022 (${STATE}).`);
    expect(one.short).toContain("Abschlussbeleg und gespeicherte Exporte bleiben unverändert; neue Werte und Exporte von 2022 zeigen den Vermerk als erklärte Abweichung.");
    expect(one.short).toContain("Kassenbuch 2022 (Kasse Kennung cacacaca): kein Tag unter null.");
    expect(one.short).toContain(SHORTER_TAX);
    expect(one.short).toContain("Vorgang: Vermerk Tag zum 30.12.2022 an Buchung Nr. 101 (Ausgabe 10,00 €); Einzelheiten in effects.");
    expect(one.short).not.toContain(BANK_NAME);
    // Pair with seven-digit amounts and five-digit numbers: no thousands separator.
    pair(true);
    check = answer([cash(2022, { amount_cents: -BIG, entry_ids: pairIds }), cash(2023, { direction: "OUT_OF", amount_cents: BIG, entry_ids: pairIds }, cash2Id)]);
    await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    const two = lastForms();
    expect(two.shown).toBe(two.short);
    expect(two.short).toContain("1234567,89 € (Kasse Kennung cacacaca) in das geprüfte Jahr 2022");
    expect(two.short).toContain("Vorgang: Vermerk Tag zum 30.12.2022 an Buchung Nr. 10001 (Ausgabe 1234567,89 €) und ihrem Stornopaar Nr. 10009 (Einnahme 1234567,89 €); Einzelheiten in effects.");
    expect(two.short).not.toContain("1.234.567");
    // Every amount, account, year and state of the full hint is in the short form.
    for (const part of ["1234567,89 €", "Kasse Kennung cacacaca", "Kasse Kennung cbcbcbcb", "2022", "2023", STATE]) expect(two.short, part).toContain(part);
    // Group: count and sum, the details in the effects (payment-notes-cli v1.1 § 1).
    check = answer([cash(2022, { entry_ids: [e(2), e(3)], amount_cents: -2000 })]);
    const group = await rpc(GROUP_TOOL, { input: groupNote(), idempotency_key: nextKey() });
    expect(summaryOf(group)).toContain("Vorgang: Vermerk Tag zum 30.12.2022 an Beleggruppe cbababab mit 2 Mitgliedern (Summe -20,00 €); Einzelheiten in effects.");
  });

  test("§ 2.11, F-38: OPENING appended to the hint of its plan or as its own sentence, in both forms", async () => {
    // Y to Y-1, both closed: OUT_OF of 2023 with its opening appended before the state.
    check = answer([cash(2023, { direction: "OUT_OF", amount_cents: 1000 }), cash(2023, { direction: "OPENING", amount_cents: 1000 }), cash(2022)]);
    const appended = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(appended.result.isError, JSON.stringify(appended.result.structuredContent)).not.toBe(true);
    const sentence = `Achtung: Der Vermerk verschiebt 10,00 € (Kasse Kennung cacacaca) aus dem geprüften Jahr 2023, Eröffnung 10,00 € (${STATE}).`;
    expect(lastForms().full).toContain(sentence);
    expect(lastForms().short).toContain(sentence);
    expect(lastForms().full).not.toContain("Damit ändert sich die Eröffnung");
    // INTO 2022 and the opening of 2023 alone: its own sentence with sign.
    check = answer([cash(2022), cash(2023, { direction: "OPENING", amount_cents: -1000 })]);
    const own = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(own.result.isError, JSON.stringify(own.result.structuredContent)).not.toBe(true);
    const opening = `Achtung: Damit ändert sich die Eröffnung des geprüften Jahres 2023 um -10,00 € (Kasse Kennung cacacaca) (${STATE}).`;
    expect(lastForms().full).toContain(opening);
    expect(lastForms().short).toContain(opening);
    // OPENING is never named like WITHIN.
    expect(summaryOf(own)).not.toContain("innerhalb");
    // The cash book of the following year: its own sentence.
    expect(lastForms().full).toContain("Der Vermerk ändert die Tagesbestände der Kasse (Kasse Kennung cacacaca) im Kassenbuch von 2023; kein Tag fällt dadurch unter null.");
    // Confirmed: both plans.
    const done = await confirm(own);
    expect(done.result.isError, JSON.stringify(done.result.structuredContent)).not.toBe(true);
    expect(JSON.parse(posts(`/entries/${e(1)}/payment-date-correction`).at(-1)!.body).confirmed_closed_plan_ids).toEqual([plan(2022), plan(2023)]);
    // An audited OPENING needs a receipt (receipt_required true); a false value is no answer.
    check = answer([cash(2022), cash(2023, { direction: "OPENING", amount_cents: -1000, receipt_required: false })]);
    const broken = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(broken.result.structuredContent.code).toBe("CONFLICT");
  });

  test("§ 3 no. 5: the reason „too long“ — CONFLICT with closed_period_hint_too_long, no write; FINANCE_DETAIL_CODES and the public sentence know it", async () => {
    // Twelve plans with a cash box each: a hint that no short form can carry.
    const years = Array.from({ length: 12 }, (_, index) => 2010 + index);
    check = answer(years.map((year) => cash(year)));
    const before = posts(`/entries/${e(1)}/payment-date-correction`).length;
    const refused = await rpc(DAY_TOOL, { input: entryNote, idempotency_key: nextKey() });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: "closed_period_hint_too_long" });
    expect(textOf(refused)).toContain(TOO_LONG);
    expect(posts(`/entries/${e(1)}/payment-date-correction`)).toHaveLength(before);
    expect(FINANCE_DETAIL_CODES.has("closed_period_hint_too_long")).toBe(true);
    expect(publicReasonSentence("CONFLICT", "closed_period_hint_too_long", "de")).toContain(TOO_LONG);
    const fehlerbilder = await Bun.file(new URL("../../../docs/fehlerbilder.md", import.meta.url)).text();
    expect(fehlerbilder).toContain("closed_period_hint_too_long");
  });

  // ── § 4 no. 2: the four ways of a reversal ──────────────────────────────
  type Way = { name: string; area: string; tool: string; input: Row; write: string; check: string; entryIds: string[] };
  const WAYS: Way[] = [
    { name: "cai.finance.25 reverse", area: "entry", tool: ENTRY_TOOL, input: { operation: "reverse", entry_id: e(1), data: { reason: "Doppelt gebucht" } },
      write: `/entries/${e(1)}/reverse`, check: `/entries/${e(1)}/reverse/check`, entryIds: [e(1)] },
    { name: "cai.finance.24 transfer_reverse", area: "money-account", tool: ACCOUNT_TOOL, input: { operation: "transfer_reverse", transfer_id: transferId, data: { reason: "Falscher Betrag" } },
      write: `/clubs/${clubId}/account-transfers/${transferId}/reverse`, check: `/clubs/${clubId}/account-transfers/${transferId}/reverse/check`, entryIds: [e(41), e(42)] },
    { name: "cai.finance.27 reverse", area: "transfer", tool: DEPARTMENT_TOOL, input: { operation: "reverse", transfer_id: departmentTransferId, data: { reason: "Falsche Abteilung" } },
      write: `/clubs/${clubId}/department-transfers/${departmentTransferId}/reverse`, check: `/clubs/${clubId}/department-transfers/${departmentTransferId}/reverse/check`, entryIds: [e(51), e(52)] },
    { name: "cai.finance.47 reverse", area: "document-group", tool: GROUP_TOOL, input: { operation: "reverse", group_id: groupId, reason: "Doppelt gebucht" },
      write: `/document-groups/${groupId}/reverse`, check: `/document-groups/${groupId}/reverse/check`, entryIds: [e(2), e(3)] },
  ];
  const HINT = `Achtung: Das Storno ändert den Endbestand des geprüften Jahres 2022 um 10,00 € (Kasse Kennung cacacaca) (${STATE}).`;

  for (const way of WAYS) {
    test(`§ 4 no. 2 ${way.name}: case B — check route with the body, hint, confirmation, confirmed plans and receipt sent`, async () => {
      reverseCheck = answer([cash(2022, { amount_cents: 1000, entry_ids: way.entryIds })]);
      const input = { ...way.input, receipt_file_id: receiptId };
      const shown = await rpc(way.tool, { input: input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
      const asked = posts(way.check).at(-1)!;
      expect(JSON.parse(asked.body)).toMatchObject({ receipt_file_id: receiptId });
      expect(JSON.parse(asked.body)).not.toHaveProperty("confirmed_closed_plan_ids");
      const summary = summaryOf(shown);
      // The group sentence names its members: the full form of the group exceeds 1,000, the short form is shown.
      const built = lastForms();
      expect(summary).toBe(built.shown!);
      expect(summary).toBe(way.tool === GROUP_TOOL ? built.short : built.full);
      expect(summary.length).toBeLessThanOrEqual(1_000);
      expect(built.full).toContain(HINT);
      expect(built.short).toContain(HINT);
      expect(built.full).toContain("Das Storno folgt dem Zahlungstag der Buchung.");
      expect(built.full).toContain("live gerechnete Werte und neue Exporte von 2022 zeigen das Storno als erklärte Abweichung.");
      expect(built.full).toContain("Das Storno ändert die Tagesbestände der Kasse (Kasse Kennung cacacaca) im Kassenbuch von 2022; kein Tag fällt dadurch unter null.");
      expect(built.short).toContain("neue Werte und Exporte von 2022 zeigen das Storno als erklärte Abweichung.");
      const change = effectsOf(shown).find((row) => Array.isArray(row.closed_periods))!;
      expect(change.closed_plan_ids).toEqual([plan(2022)]);
      expect(change.tax_note).toBe(TAX_NOTE);
      expect(posts(way.write)).toHaveLength(0);
      const done = await confirm(shown);
      expect(done.result.isError, JSON.stringify(done.result.structuredContent)).not.toBe(true);
      expect(posts(way.write)).toHaveLength(1);
      expect(JSON.parse(posts(way.write)[0]!.body)).toMatchObject({ confirmed_closed_plan_ids: [plan(2022)], receipt_file_id: receiptId });
      upstream.length = 0;
    });

    test(`§ 4 no. 2 ${way.name}: refusals — no confirmation, nothing sent`, async () => {
      reverseCheck = answer([cash(2022, { amount_cents: 1000, entry_ids: way.entryIds })], { refusals: ["payment_date_receipt_required"] });
      const refused = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(refused.result.isError).toBe(true);
      expect(refused.result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "payment_date_receipt_required" });
      expect(textOf(refused)).toContain("Ein Storno, das den Bestand des geprüften Jahres 2022 ändert, braucht einen Beleg (receipt_file_id)");
      expect(refused.result._meta?.["comvenio/confirmation"]).toBeUndefined();
      expect(posts(way.write)).toHaveLength(0);
      reverseCheck = answer([cash(2022, { amount_cents: 1000, entry_ids: way.entryIds })], {
        refusals: ["cash_negative"], cash_shortfalls: [{ plan_id: plan(2022), year: 2022, money_account_id: cashId, day: "2022-12-30", balance_cents: -500, balance_before_cents: 500 }],
      });
      const cashRefused = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(cashRefused.result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "cash_negative" });
      expect(textOf(cashRefused)).toContain("Das Storno ließe die Kasse (Kasse Kennung cacacaca) am 30.12.2022 im abgeschlossenen Jahr 2022 auf -5,00 € fallen.");
      expect(posts(way.write)).toHaveLength(0);
    });

    test(`v1.7 § 2 no. 8 ${way.name}: an opening entered by hand — refused with the way, also without closed periods, before receipt and cash`, async () => {
      const sentences = [
        "Nichts wurde geschrieben. Auf einem betroffenen Konto beginnt ein späteres Jahr mit einem Anfangsbestand, der nicht aus dem Vorjahr übernommen wurde; das abgeschlossene Jahr davor muss auf ihm enden. Verhindert ein genehmigter Kassenbericht das Wiedereröffnen oder den neuen Abschluss, berichtige den Betrag mit einer Buchung im laufenden Jahr.",
        "Der Weg: das abgeschlossene Jahr und alle abgeschlossenen Jahre danach wiedereröffnen lassen (das kann nur Comvenio, bitte dort darum). Im ersten den Anfangsbestand des Kontos prüfen: Fehlt er oder ist er falsch, eintragen; geht das nicht, die Differenz zum Kontoauszug buchen. Dann das Storno ausführen und die Jahre der Reihe nach wieder abschließen.",
      ];
      reverseCheck = answer([], { refusals: ["payment_day_in_closed_period"] });
      const refused = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(refused.result.isError).toBe(true);
      expect(refused.result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "payment_day_in_closed_period", notes: sentences });
      expect(textOf(refused)).toContain(sentences.join(" "));
      expect(refused.result._meta?.["comvenio/confirmation"]).toBeUndefined();
      reverseCheck = answer([cash(2022, { amount_cents: 1000, entry_ids: way.entryIds })], { refusals: ["payment_day_in_closed_period", "payment_date_receipt_required"] });
      const both = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(both.result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "payment_day_in_closed_period" });
      expect(both.result.structuredContent.notes).toHaveLength(3);
      expect(textOf(both)).toContain("Ein Storno, das den Bestand des geprüften Jahres 2022 ändert, braucht einen Beleg");
      expect(posts(way.write)).toHaveLength(0);
    });

    test(`§ 4 no. 2 ${way.name}: case A — no hint, no confirmed plans`, async () => {
      reverseCheck = answer([]);
      const shown = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
      expect(summaryOf(shown)).not.toContain("Achtung");
      expect(posts(way.check)).toHaveLength(1);
      const done = await confirm(shown);
      expect(done.result.isError, JSON.stringify(done.result.structuredContent)).not.toBe(true);
      expect(JSON.parse(posts(way.write).at(-1)!.body)).not.toHaveProperty("confirmed_closed_plan_ids");
      upstream.length = 0;
    });

    test(`§ 4 no. 2 ${way.name}: case B over two years — two hints (INTO, OPENING), both plans confirmed`, async () => {
      reverseCheck = answer([cash(2022, { amount_cents: 1000, entry_ids: way.entryIds }), cash(2023, { direction: "OPENING", amount_cents: 1000, entry_ids: way.entryIds })]);
      const shown = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
      const built = lastForms();
      for (const form of [built.full, built.short]) {
        expect(form).toContain(HINT);
        expect(form).toContain(`Achtung: Damit ändert sich die Eröffnung des geprüften Jahres 2023 um 10,00 € (Kasse Kennung cacacaca) (${STATE}).`);
      }
      const done = await confirm(shown);
      expect(done.result.isError, JSON.stringify(done.result.structuredContent)).not.toBe(true);
      expect(JSON.parse(posts(way.write).at(-1)!.body).confirmed_closed_plan_ids).toEqual([plan(2022), plan(2023)]);
      upstream.length = 0;
    });

    test(`v1.7 § 5 no. 1 ${way.name}: only OPENING (case A for the plan of the day, following year closed after the note) — confirmation offered, the hint only the line „Eröffnung“, receipt sent`, async () => {
      // v1.7 § 2 no. 4, § 7 case 45: the check route names the following year alone, no INTO.
      reverseCheck = answer([cash(2023, { direction: "OPENING", amount_cents: 1000, entry_ids: way.entryIds })]);
      const input = { ...way.input, receipt_file_id: receiptId };
      const shown = await rpc(way.tool, { input: input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
      expect(shown.result._meta?.["comvenio/confirmation"]).toBeDefined();
      expect(JSON.parse(posts(way.check).at(-1)!.body)).toMatchObject({ receipt_file_id: receiptId });
      const built = lastForms();
      const opening = `Achtung: Damit ändert sich die Eröffnung des geprüften Jahres 2023 um 10,00 € (Kasse Kennung cacacaca) (${STATE}).`;
      for (const form of [built.full, built.short]) {
        expect(form).toContain(opening);
        // No line of the plan of the day: the hint is only the line „Eröffnung“.
        expect(form).not.toContain("Das Storno ändert den Endbestand");
        expect(form.match(/Achtung:/gu)).toHaveLength(1);
      }
      expect(summaryOf(shown)).toBe(built.shown!);
      // Closing, cash and tax sentence as v1.6 § 4 no. 2, for the following year.
      expect(built.full).toContain("Das Storno folgt dem Zahlungstag der Buchung. Der Abschlussbeleg und gespeicherte Exporte bleiben unverändert; live gerechnete Werte und neue Exporte von 2023 zeigen das Storno als erklärte Abweichung.");
      expect(built.full).toContain("Das Storno ändert die Tagesbestände der Kasse (Kasse Kennung cacacaca) im Kassenbuch von 2023; kein Tag fällt dadurch unter null.");
      expect(built.full).toContain("voller Hinweis in tax_note.");
      expect(built.short).toContain("Abschlussbeleg und gespeicherte Exporte bleiben unverändert; neue Werte und Exporte von 2023 zeigen das Storno als erklärte Abweichung.");
      expect(built.short).toContain("Kassenbuch 2023 (Kasse Kennung cacacaca): kein Tag unter null.");
      expect(built.short).toContain(SHORTER_TAX);
      const change = effectsOf(shown).find((row) => Array.isArray(row.closed_periods))!;
      expect(change.closed_plan_ids).toEqual([plan(2023)]);
      expect(change.tax_note).toBe(TAX_NOTE);
      expect(posts(way.write)).toHaveLength(0);
      const done = await confirm(shown);
      expect(done.result.isError, JSON.stringify(done.result.structuredContent)).not.toBe(true);
      expect(posts(way.write)).toHaveLength(1);
      expect(JSON.parse(posts(way.write)[0]!.body)).toMatchObject({ confirmed_closed_plan_ids: [plan(2023)], receipt_file_id: receiptId });
      upstream.length = 0;
    });

    test(`v1.7 § 5 no. 1 ${way.name}: only OPENING of an audited year without a receipt — refused with the receipt sentence, no confirmation, nothing sent`, async () => {
      // v1.7 § 2 no. 2, § 7 case 46: receipt_required at an OPENING entry leads to the receipt.
      reverseCheck = answer([cash(2023, { direction: "OPENING", amount_cents: 1000, entry_ids: way.entryIds })], { refusals: ["payment_date_receipt_required"] });
      const refused = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(refused.result.isError).toBe(true);
      expect(refused.result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "payment_date_receipt_required" });
      expect(textOf(refused)).toContain("Ein Storno, das den Bestand des geprüften Jahres 2023 ändert, braucht einen Beleg (receipt_file_id), etwa den Kontoauszug. Nichts wurde geschrieben.");
      expect(refused.result._meta?.["comvenio/confirmation"]).toBeUndefined();
      expect(posts(way.write)).toHaveLength(0);
      // A year closed, not audited: no receipt, the confirmation names the year as „abgeschlossen“.
      reverseCheck = answer([period(2023, { direction: "OPENING", amount_cents: 1000, entry_ids: way.entryIds, audit_state: "NOT_AUDITED", audit_confirmations: 0 })]);
      const shown = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
      expect(summaryOf(shown)).toContain(`Achtung: Damit ändert sich die Eröffnung des abgeschlossenen Jahres 2023 um 10,00 € (Bankkonto IBAN-Ende 2051) (abgeschlossen am 21.12.2026).`);
      const done = await confirm(shown);
      expect(done.result.isError, JSON.stringify(done.result.structuredContent)).not.toBe(true);
      const sent = JSON.parse(posts(way.write).at(-1)!.body) as Row;
      expect(sent.confirmed_closed_plan_ids).toEqual([plan(2023)]);
      expect(sent).not.toHaveProperty("receipt_file_id");
      upstream.length = 0;
    });

    test(`§ 4 no. 2, F-28 ${way.name}: check route 404 or 405 (service before v1.6) — the reversal as before, without a hint`, async () => {
      for (const missing of ["missing", "not_allowed"] as const) {
        upstream.length = 0;
        reverseCheck = missing;
        const shown = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
        expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
        expect(summaryOf(shown)).not.toContain("Achtung");
        const done = await confirm(shown);
        expect(done.result.isError, JSON.stringify(done.result.structuredContent)).not.toBe(true);
        expect(posts(way.write), missing).toHaveLength(1);
        expect(JSON.parse(posts(way.write)[0]!.body)).not.toHaveProperty("confirmed_closed_plan_ids");
      }
    });

    test(`F-28 ${way.name}: a receipt against a service before v1.6 — the preview says it is not stored, the reversal runs as before without it`, async () => {
      for (const missing of ["missing", "not_allowed"] as const) {
        upstream.length = 0;
        reverseCheck = missing;
        const input = { ...way.input, receipt_file_id: receiptId };
        const shown = await rpc(way.tool, { input: input as Record<string, JsonValue>, idempotency_key: nextKey() });
        expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
        expect(summaryOf(shown), missing).toContain(RECEIPT_NOT_STORED);
        expect(summaryOf(shown)).not.toContain("Achtung");
        expect(effectsOf(shown).some((row) => row.receipt_stored === false), missing).toBe(true);
        const done = await confirm(shown);
        expect(done.result.isError, JSON.stringify(done.result.structuredContent)).not.toBe(true);
        expect(posts(way.write), missing).toHaveLength(1);
        // The body as before v1.6: the old service ignores the field (entry, transfers) or refuses it (group).
        expect(JSON.parse(posts(way.write)[0]!.body)).not.toHaveProperty("receipt_file_id");
        expect(JSON.parse(posts(way.write)[0]!.body)).not.toHaveProperty("confirmed_closed_plan_ids");
      }
      // Without a receipt no such sentence; with the route (v1.6) the receipt is sent.
      reverseCheck = "missing";
      const plain = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(summaryOf(plain)).not.toContain(RECEIPT_NOT_STORED);
      reverseCheck = answer([]);
      const without = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(summaryOf(without)).not.toContain("receipt_file_id");
      expect(effectsOf(without).some((row) => row.receipt_stored === false)).toBe(false);
      const current = await rpc(way.tool, { input: { ...way.input, receipt_file_id: receiptId } as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(summaryOf(current)).not.toContain(RECEIPT_NOT_STORED);
      // § 2.10 no. 3: without a touched closed year no reversal keeps the receipt; the person reads it before the confirmation.
      expect(summaryOf(current)).toContain(RECEIPT_NOT_KEPT);
      expect(effectsOf(current).some((row) => row.receipt_stored === false)).toBe(true);
      await confirm(current);
      expect(JSON.parse(posts(way.write).at(-1)!.body)).toMatchObject({ receipt_file_id: receiptId });
      upstream.length = 0;
    });

    test(`receipt_file_invalid ${way.name}: the refusal names the receipt file, no confirmation, nothing sent`, async () => {
      upstream.length = 0;
      reverseCheck = "file_invalid";
      const refused = await rpc(way.tool, { input: { ...way.input, receipt_file_id: receiptId } as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(refused.result.isError).toBe(true);
      expect(refused.result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "receipt_file_invalid" });
      // The two entries of a department transfer lie in two plans: no file fits both.
      expect(textOf(refused)).toContain(way.area === "transfer"
        ? "Das Storno eines Übertrags zwischen zwei Haushaltsplänen nimmt keinen Beleg an, denn eine Belegdatei gehört nur zu einem Plan. Bitte ohne receipt_file_id erneut aufrufen. Nichts wurde geschrieben."
        : "Die Belegdatei (receipt_file_id) gehört nicht zum Haushaltsplan dieses Vorgangs oder ist nicht abrufbar.");
      expect(textOf(refused)).not.toContain("Ein Feld fehlt");
      expect(refused.result._meta?.["comvenio/confirmation"]).toBeUndefined();
      expect(posts(way.write)).toHaveLength(0);
      reverseCheck = answer([]);
    });

    test(`v1.6 § 2.10 no. 1 ${way.name}: \`comvenio finance run\` stops before a closed year or a receipt that is not stored; a person confirms`, async () => {
      // The CLI's own client against this connector, without --no-confirm.
      const cli = new CliConnectorClient({
        endpoint: "https://mcpdev.comvenio.app/cli",
        access_token: "cli-token",
        fetch: ((_url: string | URL | Request, init?: RequestInit) => fetch(`${baseUrl}/cli`, init)) as typeof fetch,
      });
      const { operation, ...rest } = way.input;
      const run = (more: Row = {}) => runHub(cli, way.area, String(operation), { input: JSON.stringify({ ...rest, ...more }), idempotencyKey: nextKey() } as never);
      upstream.length = 0;
      reverseCheck = answer([cash(2023, { direction: "OPENING", amount_cents: 1000, entry_ids: way.entryIds })]);
      const closed = await run({ receipt_file_id: receiptId });
      expect(posts(way.write)).toHaveLength(0);
      expect(closed.confirmation_required).toBe(true);
      expect(String(closed.next_step)).toStartWith("comvenio action confirm --preview-id ");
      expect(JSON.stringify(closed)).toContain("Achtung: Damit ändert sich die Eröffnung des geprüften Jahres 2023");
      await cli.confirm({ ...findConfirmation(closed)!, idempotency_key: String(closed.idempotency_key) });
      expect(JSON.parse(posts(way.write)[0]!.body)).toMatchObject({ confirmed_closed_plan_ids: [plan(2023)] });
      // F-28: the receipt would be lost without a word.
      upstream.length = 0;
      reverseCheck = "missing";
      const lost = await run({ receipt_file_id: receiptId });
      expect(posts(way.write)).toHaveLength(0);
      expect(JSON.stringify(lost)).toContain(RECEIPT_NOT_STORED);
      // § 2.10 no. 3: a receipt at a reversal of an open year is lost as well.
      reverseCheck = answer([]);
      const unkept = await run({ receipt_file_id: receiptId });
      expect(posts(way.write)).toHaveLength(0);
      expect(unkept.confirmation_required).toBe(true);
      expect(JSON.stringify(unkept)).toContain(RECEIPT_NOT_KEPT);
      // The receipt in the free `data` of the call is lost the same way (the group takes no `data`).
      if (way.area !== "document-group") {
        for (const [state, sentence] of [[answer([]), RECEIPT_NOT_KEPT], ["missing", RECEIPT_NOT_STORED]] as const) {
          reverseCheck = state;
          const inData = await run({ data: { ...(way.input.data as Row), receipt_file_id: receiptId } });
          expect(posts(way.write)).toHaveLength(0);
          expect(inData.confirmation_required).toBe(true);
          expect(JSON.stringify(inData)).toContain(sentence);
        }
      }
      // No closed year: one command, as before. A group always stops (payment-notes-cli v1 § 4.3).
      reverseCheck = answer([]);
      const open = await run();
      expect(posts(way.write)).toHaveLength(way.area === "document-group" ? 0 : 1);
      expect(open.confirmation_required ?? false).toBe(way.area === "document-group");
      upstream.length = 0;
    });

    test(`v1.6 § 2.10 no. 1 ${way.name}: a CLI from before the rule gets no confirmation for a closed year or a receipt that is not stored`, async () => {
      // It confirms these three by itself; the group it leaves to a person already.
      const older = way.area !== "document-group";
      const input = way.input as Record<string, JsonValue>;
      for (const [state, more] of [[answer([cash(2022, { amount_cents: 1000, entry_ids: way.entryIds })]), {}], [answer([]), { receipt_file_id: receiptId }]] as const) {
        reverseCheck = state;
        const shown = await rpc(way.tool, { input: { ...input, ...more }, idempotency_key: nextKey() }, null);
        expect(shown.result.isError ?? false).toBe(older);
        expect(shown.result._meta?.["comvenio/confirmation"] === undefined).toBe(older);
        if (older) {
          // The sentence travels in `detail`: that CLI prints it as it comes and does not know the code.
          expect(shown.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: expect.stringMatching(/^cli_update_required: Es wurde nichts geschrieben\. .+ Das CLI bitte aktualisieren/u) });
          expect(textOf(shown)).toContain("Es wurde nichts geschrieben. Diesen Schritt muss ein Mensch nach der Vorschau bestätigen");
        }
      }
      // An open year without a receipt: as before, also for that CLI.
      reverseCheck = answer([]);
      const open = await rpc(way.tool, { input, idempotency_key: nextKey() }, null);
      expect(open.result._meta?.["comvenio/confirmation"]).toBeDefined();
      expect(posts(way.write)).toHaveLength(0);
    });

    test(`§ 4 no. 2 ${way.name}: a change between preview and confirmation writes nothing`, async () => {
      reverseCheck = answer([cash(2022, { amount_cents: 1000, entry_ids: way.entryIds })]);
      const shown = await rpc(way.tool, { input: way.input as Record<string, JsonValue>, idempotency_key: nextKey() });
      expect(shown.result.isError).not.toBe(true);
      reverseCheck = answer([cash(2022, { amount_cents: 1000, entry_ids: way.entryIds }), cash(2023, { direction: "OPENING", amount_cents: 1000, entry_ids: way.entryIds })]);
      const refused = await confirm(shown);
      expect(refused.result.isError).toBe(true);
      expect(refused.result.structuredContent.code).toBe("CONFLICT");
      expect(posts(way.write)).toHaveLength(0);
    });
  }

  test("receipt_file_invalid at a note: with a second receipt the refusal names both fields", async () => {
    pair();
    check = "file_invalid";
    const note = { ...entryNote, receipt_file_id: receiptId };
    const one = await rpc(DAY_TOOL, { input: note, idempotency_key: nextKey() });
    expect(textOf(one)).toContain("Die Belegdatei (receipt_file_id) gehört nicht zum Haushaltsplan dieses Vorgangs");
    const two = await rpc(DAY_TOOL, { input: { ...note, partner_receipt_file_id: "cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcfc2" }, idempotency_key: nextKey() });
    expect(two.result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "receipt_file_invalid" });
    expect(textOf(two)).toContain("Eine der beiden Belegdateien (receipt_file_id, partner_receipt_file_id) gehört nicht zum Haushaltsplan ihrer Buchung oder ist nicht abrufbar.");
    expect(posts("/payment-date-correction")).toHaveLength(0);
  });

  test("§ 4 no. 2: confirmed_closed_plan_ids is no input of a reversal", async () => {
    const refused = await rpc(ENTRY_TOOL, { input: { operation: "reverse", entry_id: e(1), data: { reason: "Doppelt gebucht", confirmed_closed_plan_ids: [plan(2022)] } }, idempotency_key: nextKey() });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent.code).toBe("VALIDATION_FAILED");
    expect(posts(`/entries/${e(1)}/reverse`)).toHaveLength(0);
  });

  test("§ 2.10 no. 7.5: an entry of a source with an objection of the system — the reversal with confirmation is possible", async () => {
    entries.set(e(1), entryRow(1, { source_type: "SHOP", source_id: "c1010101-0101-4101-8101-010101010101" }));
    reverseCheck = answer([cash(2022, { amount_cents: 1000 })]);
    const shown = await rpc(ENTRY_TOOL, { input: { operation: "reverse", entry_id: e(1), data: { reason: "Quelle hat zurückgenommen" } }, idempotency_key: nextKey() });
    expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
    expect(summaryOf(shown)).toContain(HINT);
    const done = await confirm(shown);
    expect(done.result.isError, JSON.stringify(done.result.structuredContent)).not.toBe(true);
    expect(JSON.parse(posts(`/entries/${e(1)}/reverse`).at(-1)!.body)).toMatchObject({ confirmed_closed_plan_ids: [plan(2022)] });
    upstream.length = 0;
  });

  // ── finance-payment-notes-cli v1.1 § 4 ──────────────────────────────────
  const thirtyIds = Array.from({ length: 30 }, (_, index) => e(200 + index));
  test("payment-notes-cli v1.1 § 4 no. 1, 4: a group of 30 members, INTO — short form with count and sum, 30 members in the effects, confirmation offered, never cut", async () => {
    check = answer([cash(2022, { entry_ids: thirtyIds, amount_cents: -30 * BIG })]);
    const shown = await rpc(GROUP_TOOL, { input: groupNote(bigGroupId), idempotency_key: nextKey() });
    expect(shown.result.isError, JSON.stringify(shown.result.structuredContent)).not.toBe(true);
    const summary = summaryOf(shown);
    const built = lastForms();
    console.log(`LEN | v1.1 group of 30 | full ${built.full.length} | short ${built.short.length} | shown ${summary.length}`);
    expect(summary.length).toBeLessThanOrEqual(1_000);
    expect(summary).toBe(built.short);
    expect([built.full, built.short]).toContain(summary);
    expect(summary).toContain("mit 30 Mitgliedern (Summe -37037036,70 €)");
    const change = effectsOf(shown).find((row) => row.type === "document_group_change")!;
    const members = (change.group as { members: Row[] }).members;
    expect(members).toHaveLength(30);
    for (const [index, member] of members.entries()) expect(member).toMatchObject({ journal_number: 300 + index, amount_cents: -BIG });
    expect(shown.result._meta?.["comvenio/confirmation"]).toBeDefined();
  });

  test("payment-notes-cli v1.1 § 4 no. 2: the same group without a closed year — CONFLICT as in v1, not the reason „too long“", async () => {
    check = answer([]);
    const refused = await rpc(GROUP_TOOL, { input: groupNote(bigGroupId), idempotency_key: nextKey() });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent.code).toBe("CONFLICT");
    expect(refused.result.structuredContent.detail).not.toBe("closed_period_hint_too_long");
  });

  test("payment-notes-cli v1.1 § 4 no. 3: without the proof (switch of the double) — the members in the sentence, too long: closed_period_hint_too_long", async () => {
    SUMMARY_FORM_SEAM.group_members_in_effects = false;
    check = answer([cash(2022, { entry_ids: thirtyIds, amount_cents: -30 * BIG })]);
    const before = posts(`/document-groups/${bigGroupId}/payment-date-correction`).length;
    const refused = await rpc(GROUP_TOOL, { input: groupNote(bigGroupId), idempotency_key: nextKey() });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: "closed_period_hint_too_long" });
    expect(lastForms().short).toContain("Nr. 300 -1234567,89 €; Nr. 301 -1234567,89 €");
    expect(posts(`/document-groups/${bigGroupId}/payment-date-correction`)).toHaveLength(before);
    // A group of two still fits with its members listed.
    check = answer([cash(2022, { entry_ids: [e(2), e(3)], amount_cents: -2000 })]);
    const small = await rpc(GROUP_TOOL, { input: groupNote(), idempotency_key: nextKey() });
    expect(small.result.isError, JSON.stringify(small.result.structuredContent)).not.toBe(true);
    expect(summaryOf(small)).toContain("an Beleggruppe cbababab mit 2 Mitgliedern (Nr. 102 -10,00 €; Nr. 103 -10,00 €)");
  });

  test("v1.1 § 2: the preview output of a group shows every member with its number and amount (comvenio action call and comvenio finance run)", async () => {
    // The CLI's own client against this connector: the same path as `comvenio action call` and `comvenio finance run`.
    const cli = new CliConnectorClient({
      endpoint: "https://mcpdev.comvenio.app/cli",
      access_token: "cli-token",
      fetch: ((_url: string | URL | Request, init?: RequestInit) => fetch(`${baseUrl}/cli`, init)) as typeof fetch,
    });
    check = answer([cash(2022, { entry_ids: thirtyIds, amount_cents: -30 * BIG })]);
    const callKey = nextKey();
    const called = await cli.callAction({ action_id: "cai.finance.47.document_group", input: groupNote(bigGroupId) as never, idempotency_key: callKey });
    const actionText = formatCallText(called, callKey);
    const run = await runHub(cli, "document-group", "note", { input: JSON.stringify(groupNote(bigGroupId)), idempotencyKey: nextKey() } as never);
    // `comvenio finance run` prints the result as JSON (finance.ts output).
    const runText = JSON.stringify(run, null, 2);
    for (const text of [actionText, runText]) {
      expect(text).toContain("mit 30 Mitgliedern (Summe -37037036,70 €)");
      const shown = JSON.parse(text.split("\n\nBestätigen")[0]!) as { preview_effects: Row[] };
      const change = shown.preview_effects.find((row) => row.type === "document_group_change")!;
      const members = (change.group as { members: Row[] }).members;
      expect(members).toHaveLength(30);
      for (let index = 0; index < 30; index++) {
        // Each member with its number and amount, in the printed text.
        expect(members[index]).toMatchObject({ journal_number: 300 + index, amount_cents: -BIG });
        expect(text).toContain(`"journal_number": ${300 + index}`);
      }
    }
    expect(actionText).toContain("comvenio action confirm --preview-id");
  });

});
