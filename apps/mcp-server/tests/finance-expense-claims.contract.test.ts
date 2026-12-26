import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, type ComvenioApiClient, type ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, renderPublicError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { toPublicError } from "../../../src/errors.ts";
import { ConnectorClientError } from "../../../src/mcp/client.ts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { CLAIM_REFUSAL_CODES, noteClaimRefusal } from "../src/tools/finance/expense-claims.ts";
import { createK14ToolSet, FinanceConfirmationPolicy, HUB_ACTION_DEFINITIONS, HUB_ACTION_SCHEMAS, K14_ACTION_DEFINITIONS } from "../src/tools/finance/index.ts";
import type { K14ActionId, K14MutationRequest } from "../src/tools/finance/types.ts";

// The three routes of finance-service for claims and receipts at cai.finance.25.entry_correction:
// POST /receipt-scans/{id}/analyze (belegerfassung-02 § 4.3), POST /receipt-scans/{id}/approve-claim
// (-03 § 4.4) and POST /expense-claims/{id}/settle (-05 § 4.3). Codes and shapes are those of
// app/routes/receipt_scans.py, app/routes/expense_claims.py and app/crud/receipt_assignment.py.

const ENTRY: K14ActionId = "cai.finance.25.entry_correction";
// Test identifiers, not real ones.
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "0ec34e70-999a-47c4-a1b1-bdb293110fff";
const actorId = "44444444-4444-4444-8444-444444444444";
const scanId = "33333333-3333-4333-8333-333333333333";
const claimId = "c1111111-1111-4111-8111-111111111111";
const positionId = "a1111111-1111-4111-8111-111111111111";
const planId = "55555555-5555-4555-8555-555555555555";
const cashId = "91111111-9999-4999-8999-999999999999";
const bankId = "92222222-9999-4999-8999-999999999999";
const entryId = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
const eventId = "e1111111-1111-4111-8111-111111111111";
const memberId = "d1111111-1111-4111-8111-111111111111";
const youthId = "91000000-1111-4111-8111-111111111111";
const teamId = "92000000-1111-4111-8111-111111111111";
const youthBankId = "93333333-9999-4999-8999-999999999999";
const suspectId = "ab000001-0000-4000-8000-000000000001";
const suspect2Id = "ab000002-0000-4000-8000-000000000002";
// No real account: the check digits do not fit.
const IBAN = "DE00123456789012345678";

const context = (department_id: string | null = null): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic", subject_id: actorId,
  oauth_grant_id: "88888888-8888-4888-8888-888888888888", club_id: clubId, department_id,
  scopes: ["finance.read", "finance.write"], capability_version: "test-1", locale: "de-DE", timezone: "Europe/Berlin",
});
/** The CLI: the only surface that shows a person preview_effects. */
const cliContext = (): RequestContext => ({ ...context(), surface: "cli", provider: null });
const snapshot = (permissions: Record<string, boolean>): CapabilitySnapshot => ({
  member_id: actorId, subject_id: actorId, club_id: clubId, department_ids: [], permissions, sources: [], capability_version: "test-1",
  generated_at: "2026-12-21T00:00:00Z", observed_at: "2026-12-21T00:00:00Z", expires_at: "2099-01-01T00:00:00Z",
});
const treasurer = snapshot({ manage_finances: true });
const auditor = snapshot({ view_finances: true });

const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
const thisYear = Number(today.slice(0, 4));
const german = (day: string) => day.split("-").reverse().join(".");

type Row = Record<string, JsonValue>;
const claim = (over: Row = {}): Row => ({
  id: claimId, club_id: clubId, status: "SUBMITTED", title: "Getränke Maifest", amount_cents: 123450, approved_amount_cents: null,
  expense_date: "2026-05-01T00:00:00Z", payout_wish: "CASH", iban: null, account_holder: null, member_id: memberId, submitted_by: memberId,
  budget_position_id: null, settlement_method: null, money_account_id: null, settled_at: null, booking_entry_id: null, reject_reason: null,
  notes: null, receipt_scan_id: scanId, created_at: "2026-05-02T00:00:00Z", approved_at: null, ...over,
});
// open_amount_cents and payouts: ExpenseClaimRead of finance-service #212, the approved amount less the standing entries of the claim.
const approvedClaim = (over: Row = {}): Row => claim({
  status: "APPROVED", approved_amount_cents: 123450, open_amount_cents: over.approved_amount_cents ?? 123450, payouts: [], budget_position_id: positionId, approved_at: "2026-05-03T00:00:00Z", ...over,
});
const payout = (over: Row = {}): Row => ({ entry_id: suspectId, journal_number: 17, booking_date: `${thisYear}-01-02`, amount_cents: 50000, ...over });
const scan = (over: Row = {}): Row => ({
  id: scanId, club_id: clubId, file_id: entryId, kind: "EXPENSE_CLAIM", status: "PENDING_REVIEW", submitted_by: memberId, file_sha256: "ab", ocr_result: { total_cents: 1 },
  suggestion: { position_id: positionId }, analysis_attempts: 1, expense_record_id: claimId, event_id: null, event_title: null, claim: claim(), ...over,
});
const position = (over: Row = {}): Row => ({ id: positionId, club_id: clubId, finance_plan_id: planId, department_id: null, name: "Maifest", ...over });
const plan = (over: Row = {}): Row => ({ id: planId, club_id: clubId, year: thisYear, status: "ACTIVE", department_id: null, period_start: `${thisYear}-01-01`, period_end: `${thisYear}-12-31`, ...over });
const cash = (over: Row = {}): Row => ({ id: cashId, club_id: clubId, name: "Hauptkasse", kind: "CASH", iban_last4: null, is_default: false, archived_at: null, department_id: null, ...over });
const bank = (over: Row = {}): Row => ({ id: bankId, club_id: clubId, name: "Girokonto", kind: "BANK", iban_last4: "4321", is_default: true, archived_at: null, department_id: null, ...over });

// A row of GET …/by-id/{plan_id}/booking-accounts (BookingAccountRead): what the node of the position may book on, and why.
const allowed = (over: Row = {}): Row => ({ id: cashId, name: "Hauptkasse", kind: "CASH", department_id: null, reason_code: "CLUB_ACCOUNT", reason: "Vereinskonto", default: false, grant_id: null, ...over });
const allowedBank = (over: Row = {}): Row => allowed({ id: bankId, name: "Girokonto", kind: "BANK", default: true, ...over });
const youthBank = (over: Row = {}): Row => allowed({ id: youthBankId, name: "Jugendkonto", kind: "BANK", department_id: youthId, reason_code: "OWN_DEPARTMENT", reason: "eigene Abteilung", default: true, ...over });
const entry = (over: Row = {}): Row => ({
  id: suspectId, club_id: clubId, finance_plan_id: planId, budget_position_id: positionId, journal_number: 17, entry_number: 3, description: "Auslage: Getränke Maifest",
  revenue_cents: null, expense_cents: 123450, booking_date: `${thisYear}-01-02`, receipt_file_id: null, reversed_by_entry_id: null, ...over,
});

interface State { scan: Row; claim: Row; position: Row; plans: Row[]; accounts: Row[]; booking: (query: Record<string, string>) => Row[]; entries: Row[]; post: (request: ComvenioApiRequest) => JsonValue }
function service(over: Partial<State> = {}) {
  const state: State = {
    scan: scan(), claim: approvedClaim(), position: position(), plans: [plan()], accounts: [cash(), bank()], booking: () => [allowed(), allowedBank()], entries: [entry()],
    post: (request) => request.path.endsWith("/settle")
      ? approvedClaim({ status: "PAID", iban: "…5678", account_holder: "Test Person", settlement_method: "CASH", money_account_id: cashId, booking_entry_id: entryId, settled_at: "2026-12-24T10:00:00Z", open_amount_cents: 0, payouts: [payout({ entry_id: entryId, amount_cents: 123450 })] })
      : scan({ status: request.path.endsWith("/analyze") ? "PROCESSING" : "APPROVED", analysis_attempts: 2, claim: null }),
    ...over,
  };
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(structuredClone({ ...request, context: undefined, on_error_detail: undefined }) as unknown as ComvenioApiRequest);
      const answer = (value: JsonValue) => structuredClone(value) as T;
      if (request.method === "POST") return answer(state.post(request));
      if (request.path === `/receipt-scans/${scanId}`) return answer(state.scan);
      if (request.path === `/expense-claims/${claimId}`) return answer(state.claim);
      if (request.path === `/positions/${positionId}`) return answer(state.position);
      if (request.path === `/clubs/${clubId}/finance-plans`) return answer(state.plans);
      if (request.path === `/clubs/${clubId}/money-accounts`) return answer(state.accounts);
      if (request.path === `/clubs/${clubId}/finance-plans/by-id/${planId}/booking-accounts`) {
        return answer({ node_kind: request.query?.node_kind ?? "CLUB", node_id: request.query?.node_id ?? null, node_name: "Verein", accounts: state.booking(request.query as Record<string, string>) });
      }
      const booked = state.entries.find((row) => request.path === `/entries/${String(row.id)}`);
      if (booked) return answer(booked);
      throw new Error(`unexpected ${request.method} ${request.path}`);
    },
  };
  return { state, calls, client, posts: () => calls.filter((call) => call.method === "POST") };
}
const effects: K14MutationRequest[] = [];
const writes = { async execute(request: K14MutationRequest, mutation: () => Promise<JsonValue>) { effects.push(request); return mutation(); } };
const toolSet = (client: ComvenioApiClient) => createK14ToolSet({ client, write_safety: writes, confirmation: new FinanceConfirmationPolicy() });
type Set = ReturnType<typeof toolSet>;
const call = (set: Set, input: Row, capability_snapshot = treasurer, ctx = context()) => set.execute({ action_id: ENTRY, input: { club_id: clubId, ...input }, context: ctx, capability_snapshot });
type Preview = { preview_id: string; confirmation_token: string; effects: Row[]; safe_summary: string; subject: string };
async function previewOf(set: Set, input: Row, ctx = context()): Promise<Preview> {
  const shown = await call(set, input, treasurer, ctx);
  expect(shown.status).toBe("confirmation_required");
  return (shown.result as unknown as { preview: Preview }).preview;
}
const confirmed = (input: Row, shown: Preview): Row => ({ ...input, confirmation: { preview_id: shown.preview_id, confirmation_token: shown.confirmation_token } });
async function failure(promise: Promise<unknown>) {
  try { await promise; } catch (error) { if (isConnectorError(error)) return error; throw error; }
  throw new Error("Expected a connector error");
}
const visible = (error: unknown) => publicToolError(context(), "https://mcp.comvenio.app", error, "write", ENTRY).structuredContent as { code: string; message: string; cause: string; detail?: string; notes?: string[] };

const analyze: Row = { operation: "receipt_analyze", scan_id: scanId };
const approve = (over: Row = {}): Row => ({ operation: "receipt_approve_claim", scan_id: scanId, amount_cents: 123450, position_id: positionId, ...over });
const settle = (over: Row = {}): Row => ({ operation: "expense_claim_settle", claim_id: claimId, settlement_method: "CASH", ...over });

describe("claims and receipts: routes, risk, rights", () => {
  const operation = (op: string) => HUB_ACTION_DEFINITIONS[ENTRY]!.operations[op]!;
  test("each route of the service with its risk", () => {
    const mutation = (op: string) => operation(op).backend_routes.filter((route) => route.purpose === "mutation").map((route) => `${route.method} ${route.normalized_path_template}`);
    expect(mutation("receipt_analyze")).toEqual(["POST /receipt-scans/{scan_id}/analyze"]);
    expect(mutation("receipt_approve_claim")).toEqual(["POST /receipt-scans/{scan_id}/approve-claim"]);
    expect(mutation("expense_claim_settle")).toEqual(["POST /expense-claims/{claim_id}/settle"]);
    expect([operation("receipt_analyze").risk_class, operation("receipt_analyze").execution_gate]).toEqual(["reversible_write", "write_safety"]);
    for (const op of ["receipt_approve_claim", "expense_claim_settle"]) expect([operation(op).risk_class, operation(op).execution_gate], op).toEqual(["critical_write", "confirmation"]);
  });

  test("the club-wide right to manage finances (has_receipt_inbox_access): never view_finances, never a department", async () => {
    for (const input of [analyze, approve(), settle()]) {
      const op = operation(String(input.operation));
      expect(op.required_scopes).toEqual(["finance.write"]);
      expect(op.permission_policy).toMatchObject({ any_of: ["manage_finances", "manage_club_settings"], department_scope: "forbidden" });
      const { calls, client } = service();
      await expect(call(toolSet(client), input, auditor)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      await expect(call(toolSet(client), input, treasurer, context("12121212-1212-4212-8212-121212121212"))).rejects.toBeDefined();
      expect(calls).toHaveLength(0);
    }
  });
});

describe("claims and receipts: strict input", () => {
  const parse = (input: Row) => HUB_ACTION_SCHEMAS[ENTRY]!.input.safeParse({ club_id: clubId, ...input }).success;
  test("the fields of the service, nothing else", () => {
    expect(parse(analyze)).toBe(true);
    expect(parse({ ...analyze, data: {} })).toBe(false);
    expect(parse(approve({ description: "Getränke", note: "Pfand abgezogen" }))).toBe(true);
    expect(parse(settle({ money_account_id: cashId, settled_on: "2026-12-24", budget_position_id: positionId, note: "Quittung liegt bei", not_paid_by: [suspectId] }))).toBe(true);
    expect(parse(settle({ not_paid_by: Array.from({ length: 1_000 }, () => suspectId) }))).toBe(true);
    for (const wrong of [{ account_id: cashId }, { not_paid_by: [] }, { not_paid_by: suspectId }, { not_paid_by: ["17"] }, { not_paid_by: Array.from({ length: 1_001 }, () => suspectId) }, { data: {} }, { settlement_method: "PAYPAL" }, { settled_on: "2026-02-31" }, { settled_on: "24.12.2026" }, { note: "x".repeat(501) }, { department_id: cashId }] as Row[]) expect(parse(settle(wrong)), JSON.stringify(wrong)).toBe(false);
    for (const wrong of [{ amount_cents: 0 }, { amount_cents: 1.5 }, { amount_cents: 100_000_001 }, { amount_cents: "100" }, { description: "x".repeat(301) }, { money_account_id: cashId }] as Row[]) expect(parse(approve(wrong)), JSON.stringify(wrong)).toBe(false);
    const { settlement_method: _method, ...without } = settle();
    expect(parse(without)).toBe(false);
  });

  test("exactly one way to a position, refused before anything is read", async () => {
    for (const [input, code] of [[approve({ create_event_position: true }), "position_conflict"], [{ operation: "receipt_approve_claim", scan_id: scanId, amount_cents: 100 }, "position_required"]] as const) {
      const { calls, client } = service();
      expect(await failure(call(toolSet(client), input))).toMatchObject({ code: "VALIDATION_FAILED", detail: code });
      expect(calls).toHaveLength(0);
    }
  });
});

describe("receipt_analyze", () => {
  test("starts the run without a body and answers the state, never the values of the earlier run", async () => {
    const { calls, client } = service();
    const result = await call(toolSet(client), analyze);
    expect(result.status).toBe("completed");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET /receipt-scans/${scanId}`, `POST /receipt-scans/${scanId}/analyze`]);
    expect(calls[1]).toMatchObject({ redirect: "manual" });
    expect(calls[1]!.body).toBeUndefined();
    expect(result.result).toEqual({ scan_id: scanId, claim_id: claimId, club_id: clubId, kind: "EXPENSE_CLAIM", status: "PROCESSING", analysis_attempts: 2, event_id: null, event_title: null });
  });

  test("a receipt of another club is refused before the POST", async () => {
    const { client, posts } = service({ scan: scan({ club_id: otherClubId }) });
    await expect(call(toolSet(client), analyze)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(posts()).toHaveLength(0);
  });
});

describe("receipt_approve_claim", () => {
  test("the preview says in words what is approved and that nothing is booked yet; the confirmed call sends the body", async () => {
    const { client, posts } = service();
    const set = toolSet(client);
    const shown = await previewOf(set, approve({ note: "Beleg geprüft" }));
    expect(shown.safe_summary).toBe(
      `Auslage „Getränke Maifest“ über 1.234,50 € mit 1.234,50 € anerkennen, auf Position „Maifest“ (Haushaltsplan ${thisYear}). `
      + "Das Mitglied liest die Begründung: „Beleg geprüft“. "
      + "Im Journal entsteht noch nichts und es fließt kein Geld: Gebucht wird erst beim Erstatten (expense_claim_settle). "
      + "Danach lässt sich die Auslage nicht mehr ablehnen oder zurückziehen. Das Mitglied erhält einen Hinweis.",
    );
    expect(shown.effects.find((effect) => effect.type === "expense_claim_approve")).toMatchObject({ claim_id: claimId, claimed_cents: 123450, approved_cents: 123450, position_id: positionId, note: "Beleg geprüft", own_claim: false, books_entry: false });
    expect(posts()).toHaveLength(0);
    const done = await call(set, confirmed(approve({ note: "Beleg geprüft" }), shown));
    expect(posts().map((c) => c.path)).toEqual([`/receipt-scans/${scanId}/approve-claim`]);
    expect(posts()[0]!.body).toEqual({ position_id: positionId, amount_cents: 123450, note: "Beleg geprüft" });
    // The id for the next step, expense_claim_settle.
    expect(done.result).toMatchObject({ scan_id: scanId, claim_id: claimId, status: "APPROVED" });
  });

  test("a smaller amount, a new title and the event's own position are named", async () => {
    const less = await previewOf(toolSet(service().client), approve({ amount_cents: 100000, note: "Pfand abgezogen", description: "Getränke ohne Pfand" }));
    expect(less.safe_summary).toContain("über 1.234,50 € mit 1.000,00 € anerkennen");
    expect(less.safe_summary).toContain("Es wird weniger anerkannt als eingereicht. Das Mitglied liest die Begründung: „Pfand abgezogen“.");
    expect(less.safe_summary).toContain("Der Titel der Auslage wird ersetzt durch „Getränke ohne Pfand“.");
    const event = service({ scan: scan({ event_id: eventId, event_title: "Maifest 2026" }) });
    const input: Row = { operation: "receipt_approve_claim", scan_id: scanId, amount_cents: 123450, create_event_position: true };
    const shown = await previewOf(toolSet(event.client), input);
    expect(shown.safe_summary).toContain("auf der Hauptposition der Veranstaltung „Maifest 2026“. Fehlt diese Position, legt der Dienst sie im Haushaltsplan des Vereins an, mit 0 € Planung.");
    expect(event.calls.map((c) => c.path)).toEqual([`/receipt-scans/${scanId}`]);
  });

  test("what the service would refuse gets no confirmation, with the service's code", async () => {
    const cases: [Partial<State>, Row, string][] = [
      [{ scan: scan({ kind: "RECEIPT", claim: null }) }, approve(), "receipt_scan_kind"],
      [{ scan: scan({ status: "PROCESSING" }) }, approve(), "receipt_scan_processed"],
      [{ scan: scan({ claim: null }) }, approve(), "claim_missing"],
      [{ scan: scan({ claim: claim({ status: "REJECTED" }) }) }, approve(), "claim_not_submitted"],
      [{}, approve({ amount_cents: 123451 }), "amount_invalid"],
      [{}, approve({ amount_cents: 100, note: "zu kurz" }), "note_required"],
      [{}, { operation: "receipt_approve_claim", scan_id: scanId, amount_cents: 123450, create_event_position: true }, "event_required"],
      [{ plans: [plan({ status: "CLOSED" })] }, approve(), "plan_closed"],
    ];
    for (const [state, input, code] of cases) {
      const { client, posts } = service(state);
      const error = await failure(call(toolSet(client), input));
      expect(error.detail, code).toBe(code);
      expect(visible(error).cause, code).toStartWith("Die Auslage wurde nicht anerkannt. ");
      expect(posts(), code).toHaveLength(0);
    }
  });
});

describe("receipt_approve_claim: the file of a claim that is not approved yet lies in a plan", () => {
  // receipt_assignment.refuse_any_action: refused with every position, also one of that plan.
  test("no position helps, so the sentence names the way that does", async () => {
    for (const input of [approve(), { operation: "receipt_approve_claim", scan_id: scanId, amount_cents: 123450, create_event_position: true }] as Row[]) {
      const { client, posts } = service({ scan: scan({ assigned_plan_id: planId, event_id: eventId }) });
      const error = await failure(call(toolSet(client), input));
      expect([error.code, error.detail]).toEqual(["CONFLICT", "receipt_plan_fixed"]);
      expect(visible(error).cause).toBe("Die Auslage wurde nicht anerkannt. Die Belegdatei liegt schon fest in einem Haushaltsplan, deshalb lässt sich die Auslage nicht mehr anerkennen, gleich auf welcher Position. Mit receipt_attach geht es weiter: mit einer Ausgabe über genau 1.234,50 €, die sie bezahlt hat.");
      expect(posts()).toHaveLength(0);
    }
  });
});

describe("receipts: the answers carry no bank account and no person", () => {
  // ReceiptScanRead of finance-service: _embed_claims puts the claim with the full IBAN into the answer of create, list, single
  // read, event, approve and attach; submitted_by, processed_by and the actor of a pending action stand in every one.
  const holder = "Test Person";
  const deviceId = "9d000000-1111-4111-8111-111111111111";
  const full = scan({
    status: "APPROVED", submitted_by: memberId, processed_by: actorId, locked: false, member_copies: [{ device_id: deviceId, blob: "c2VhbGVk" }],
    pending_action: { art: "settle", ziel: claimId, plan_id: planId, eingaben: { settled_on: "2026-12-24", money_account_id: cashId }, actor: actorId, lease_id: eventId, lease_until: "2026-12-24T10:00:00Z" },
    claim: approvedClaim({ iban: IBAN, account_holder: holder, payout_wish: "TRANSFER" }),
  });
  const club: Row = { scan_id: scanId };
  const cases: [K14ActionId, Row, boolean][] = [
    [ENTRY, { operation: "receipt_scan_create", data: { file_id: entryId, kind: "RECEIPT" } }, false],
    [ENTRY, { operation: "receipt_attach", ...club, data: { entry_id: suspectId } }, false],
    [ENTRY, { operation: "receipt_book", ...club, data: { position_id: positionId, amount_cents: 100, booking_date: "2026-07-01", description: "x" } }, false],
    [ENTRY, { operation: "receipt_reject", ...club, data: { reason: "doppelt eingereicht" } }, false],
    [ENTRY, { operation: "receipt_event_set", ...club, data: { event_id: eventId } }, false],
    [ENTRY, { operation: "receipt_withdraw", ...club }, false],
    ["cai.finance.31.finance_views", { operation: "receipt_inbox", status: "all" }, true],
    ["cai.finance.31.finance_views", { operation: "receipt_scan", ...club }, true],
  ];
  for (const [action_id, input, reading] of cases) {
    test(String(input.operation), async () => {
      const { client: reads } = service({ scan: scan({ status: "APPROVED", claim: approvedClaim() }) });
      const client = {
        ...reads,
        async request(request: ComvenioApiRequest) {
          if (request.method !== "GET") return structuredClone(full);
          if (reading) return structuredClone(request.path === `/clubs/${clubId}/receipt-scans` ? [full] : full);
          return reads.request(request);
        },
      } as ComvenioApiClient;
      const set = toolSet(client);
      const run = (over: Row = {}) => set.execute({ action_id, input: { club_id: clubId, ...input, ...over }, context: context(), capability_snapshot: treasurer });
      let done = await run();
      if (done.status === "confirmation_required") {
        const { preview } = done.result as unknown as { preview: Preview };
        done = await run({ confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } });
      }
      const text = JSON.stringify(done.result);
      for (const secret of [IBAN, holder, actorId, deviceId, "submitted_by", "processed_by", "account_holder", "member_copies", ...(reading ? [] : [memberId])]) expect(text, secret).not.toContain(secret);
      const row = (Array.isArray(done.result) ? done.result[0] : done.result) as Row;
      expect(row).toMatchObject({ id: scanId, status: "APPROVED", kind: "EXPENSE_CLAIM", suggestion: { position_id: positionId }, pending_action: { art: "settle", eingaben: { settled_on: "2026-12-24", money_account_id: cashId } } });
      expect(row.claim).toMatchObject({ id: claimId, title: "Getränke Maifest", open_amount_cents: 123450, payout_wish: "TRANSFER" });
      // Who reads a claim learns whose it is and whether a transfer is possible, not the account.
      if (reading) expect(row.claim).toMatchObject({ member_id: memberId, has_bank_details: true });
    });
  }
});

describe("receipt_approve_claim: correcting an approved claim", () => {
  const approvedScan = (over: Row = {}, claimOver: Row = {}): Row => scan({ status: "APPROVED", claim: approvedClaim(claimOver), ...over });
  const correct = (over: Row = {}): Row => approve({ amount_cents: 100000, note: "Pfand abgezogen", ...over });
  const effect = (shown: Preview) => shown.effects.find((row) => row.type === "expense_claim_approve")!;

  test("the preview shows the old and the new amount; the confirmed call sends the new one", async () => {
    const { client, posts } = service({ scan: approvedScan() });
    const set = toolSet(client);
    const shown = await previewOf(set, correct());
    expect(shown.safe_summary).toBe(
      `Anerkannte Auslage „Getränke Maifest“ über 1.234,50 € berichtigen: bisher 1.234,50 € anerkannt, künftig 1.000,00 €, auf Position „Maifest“ (Haushaltsplan ${thisYear}). `
      + "Es wird weniger anerkannt als eingereicht. Das Mitglied liest die Begründung: „Pfand abgezogen“. "
      + "Im Journal entsteht noch nichts und es fließt kein Geld: Gebucht wird erst beim Erstatten (expense_claim_settle). "
      + "Das Mitglied erhält einen Hinweis mit beiden Beträgen.",
    );
    expect(effect(shown)).toMatchObject({ corrects: true, previous_approved_cents: 123450, approved_cents: 100000, claimed_cents: 123450 });
    await call(set, confirmed(correct(), shown));
    expect(posts().map((c) => [c.path, c.body])).toEqual([[`/receipt-scans/${scanId}/approve-claim`, { position_id: positionId, amount_cents: 100000, note: "Pfand abgezogen" }]]);
  });

  test("after a reversed payout too, up to the claimed amount again; the old reason goes and the preview says so", async () => {
    const { client } = service({ scan: approvedScan({ assigned_plan_id: planId }, { approved_amount_cents: 100000, notes: "Pfand abgezogen" }) });
    const shown = await previewOf(toolSet(client), approve());
    expect(shown.safe_summary).toContain("bisher 1.000,00 € anerkannt, künftig 1.234,50 €");
    expect(shown.safe_summary).toContain("Die bisherige Begründung entfällt.");
  });

  test("only the position changes: the amount stays and nobody is told", async () => {
    const { client } = service({ scan: approvedScan({}, { budget_position_id: eventId }) });
    const shown = await previewOf(toolSet(client), approve());
    expect(shown.safe_summary).toContain("berichtigen: Es bleiben 1.234,50 € anerkannt, künftig auf Position „Maifest“");
    expect(shown.safe_summary).toContain("Das Mitglied erhält keinen Hinweis.");
  });

  test("the position the claim keeps may lie in a closed year, another one may not", async () => {
    const closed = { plans: [plan({ status: "CLOSED" })] };
    expect((await previewOf(toolSet(service({ ...closed, scan: approvedScan() }).client), correct())).safe_summary).toContain("künftig 1.000,00 €");
    expect((await failure(call(toolSet(service({ ...closed, scan: approvedScan({}, { budget_position_id: eventId }) }).client), correct()))).detail).toBe("plan_closed");
  });

  test("what the service would refuse gets no confirmation: a running payout, another plan, a paid claim, nothing new", async () => {
    const action = (minutes: number): Row => ({ art: "settle", plan_id: planId, lease_until: new Date(Date.now() + minutes * 60_000).toISOString() });
    const cases: [Row, Row, string, string][] = [
      [approvedScan({ pending_action: action(4) }), correct(), "receipt_action_pending", "Bleibt es dabei, zuerst den begonnenen Schritt zu Ende führen; vorher lässt sich die Auslage nicht anerkennen."],
      [approvedScan({ assigned_plan_id: eventId }), correct(), "receipt_plan_fixed", "Haushaltsplan"],
      [approvedScan({ status: "BOOKED" }, { status: "PAID" }), correct(), "receipt_scan_processed", "erst nach dem Storno ihrer Buchung berichtigen: reverse, dann receipt_approve_claim, dann expense_claim_settle."],
      [approvedScan({}, { status: "PAID" }), correct(), "claim_not_submitted", "schon entschieden"],
      [approvedScan(), approve(), "receipt_scan_processed", "schon genau so anerkannt"],
      [approvedScan({}, { approved_amount_cents: 100000, notes: "Pfand abgezogen" }), correct(), "receipt_scan_processed", "schon genau so anerkannt"],
      [approvedScan(), approve({ amount_cents: 123451 }), "amount_invalid", "eingereichten Betrag"],
      [approvedScan(), approve({ amount_cents: 100 }), "note_required", "Begründung"],
    ];
    for (const [row, input, code, words] of cases) {
      const { client, posts } = service({ scan: row });
      const error = await failure(call(toolSet(client), input));
      expect(error.detail, code).toBe(code);
      expect(visible(error).cause, code).toContain(words);
      expect(posts(), code).toHaveLength(0);
    }
    // An action whose lease ran out: the service decides whether it can go, and with it the plan it held.
    for (const over of [{ assigned_plan_id: eventId }, { assigned_plan_id: eventId, status: "PENDING_REVIEW", claim: claim() }] as Row[]) {
      const input = over.status === undefined ? correct() : approve();
      expect((await previewOf(toolSet(service({ scan: approvedScan({ pending_action: action(-1), ...over }) }).client), input)).safe_summary).toContain("anerk");
    }
    expect((await previewOf(toolSet(service({ scan: approvedScan({ pending_action: action(-1) }) }).client), correct())).safe_summary).toContain("berichtigen");
  });

  test("a claim that is paid in part: what stays open, never below what is booked, and settled when nothing stays open", async () => {
    const partly = { scan: approvedScan({}, { open_amount_cents: 73450, payouts: [payout()] }) };
    const shown = await previewOf(toolSet(service(partly).client), correct());
    expect(shown.safe_summary).toContain(`Gebucht sind davon schon Nr. 17 vom 02.01.${thisYear} über 500,00 €; offen sind danach noch 500,00 €. `);
    expect(shown.safe_summary).toContain("Gebucht wird erst beim Erstatten (expense_claim_settle).");
    expect(effect(shown)).toMatchObject({ approved_cents: 100000, open_after_cents: 50000, payouts: [payout()], settles_claim: false });

    const settled = await previewOf(toolSet(service(partly).client), correct({ amount_cents: 50000 }));
    expect(settled.safe_summary).toContain(`Gebucht sind davon schon Nr. 17 vom 02.01.${thisYear} über 500,00 €; damit ist nichts mehr offen, und die Auslage ist erledigt: Eine Erstattung mit expense_claim_settle folgt nicht mehr. `);
    expect(settled.safe_summary).not.toContain("Gebucht wird erst beim Erstatten");
    expect(effect(settled)).toMatchObject({ approved_cents: 50000, open_after_cents: 0, settles_claim: true });

    const { client, posts } = service(partly);
    const error = await failure(call(toolSet(client), correct({ amount_cents: 49999 })));
    expect([error.code, error.detail]).toEqual(["VALIDATION_FAILED", "amount_invalid"]);
    expect(visible(error).cause).toBe(`Die Auslage wurde nicht anerkannt. Für diese Auslage sind schon 500,00 € gebucht (Nr. 17 vom 02.01.${thisYear} über 500,00 €), weniger lässt sich nicht anerkennen. Ist eine Buchung falsch, zuerst sie mit reverse stornieren.`);
    expect(posts()).toHaveLength(0);
  });

  test("correcting without the open amount of the service: said, not computed, and nothing is sent", async () => {
    const { open_amount_cents: _open, payouts: _payouts, ...older } = approvedClaim();
    const { client, posts } = service({ scan: scan({ status: "APPROVED", claim: older }) });
    expect(visible(await failure(call(toolSet(client), correct()))).cause).toBe("Die Auslage wurde nicht anerkannt. Der offene Betrag der Auslage ist nicht zu lesen, deshalb gibt es keine Bestätigung. Bitte später erneut versuchen.");
    expect(posts()).toHaveLength(0);
  });

  test("the answer names what is open now, never the bank account in the claim", async () => {
    const { client } = service({ scan: approvedScan(), post: () => approvedScan({}, { approved_amount_cents: 100000, iban: IBAN, account_holder: "Test Person" }) });
    const set = toolSet(client);
    const done = await call(set, confirmed(correct(), await previewOf(set, correct())));
    expect(done.result).toMatchObject({ scan_id: scanId, claim_id: claimId, status: "APPROVED", open_amount_cents: 100000 });
    for (const secret of [IBAN, "Test Person"]) expect(JSON.stringify(done)).not.toContain(secret);
  });

  test("an amount corrected or a payment booked meanwhile refuses the confirmed call before the POST", async () => {
    for (const change of [{ approved_amount_cents: 110000 }, { open_amount_cents: 113450, payouts: [payout({ amount_cents: 10000 })] }] as Row[]) {
      const { state, client, posts } = service({ scan: approvedScan() });
      const set = toolSet(client);
      const shown = await previewOf(set, correct());
      state.scan = approvedScan({}, change);
      expect(visible(await failure(call(set, confirmed(correct(), shown)))).cause).toContain("seit der Vorschau geändert");
      expect(posts()).toHaveLength(0);
    }
  });
});

describe("receipt_attach: an entry that is booked already pays the claim", () => {
  const attach: Row = { operation: "receipt_attach", scan_id: scanId, data: { entry_id: suspectId } };
  const approvedScan = (claimOver: Row = {}): Row => scan({ status: "APPROVED", claim: approvedClaim(claimOver) });
  const effect = (shown: Preview) => shown.effects.find((row) => row.type === "claim_payment");
  const entryWords = `Buchung Nr. 17 vom 02.01.${thisYear} über`;
  const afterwards = "Im Journal entsteht keine neue Buchung. Wird diese Buchung storniert, ist ihr Betrag wieder offen. Das Mitglied erhält einen Hinweis.";

  test("the whole claim: the amount, nothing open afterwards, no payout follows", async () => {
    const { client, posts } = service({ scan: approvedScan() });
    const set = toolSet(client);
    const shown = await previewOf(set, attach);
    expect(shown.safe_summary).toBe(
      `Beleg der Auslage „Getränke Maifest“ an ${entryWords} 1.234,50 € „Auslage: Getränke Maifest“ hängen. `
      + "Die Buchung bezahlt damit die Auslage: Offen sind jetzt 1.234,50 €, danach nichts mehr. "
      + "Die Auslage ist dann erledigt, eine Erstattung mit expense_claim_settle folgt nicht mehr. "
      + `Nur bestätigen, wenn das Mitglied dieses Geld schon erhalten hat. ${afterwards}`,
    );
    expect(effect(shown)).toEqual({
      type: "claim_payment", scan_id: scanId, claim_id: claimId, title: "Getränke Maifest", entry_id: suspectId, journal_number: 17, booking_date: `${thisYear}-01-02`, amount_cents: 123450,
      open_cents: 123450, open_after_cents: 0, payouts: [], approves_claim: false, links_only: false, own_claim: false, books_entry: false, reversal_reopens_claim: true,
    });
    expect(posts()).toHaveLength(0);
    await call(set, confirmed(attach, shown));
    expect(posts().map((c) => [c.path, c.body])).toEqual([[`/receipt-scans/${scanId}/attach`, { entry_id: suspectId }]]);
  });

  test("a part of the claim: what stays open, and that only the rest is paid out later", async () => {
    const { client } = service({ scan: approvedScan({ open_amount_cents: 73450, payouts: [payout({ entry_id: suspect2Id, journal_number: 18 })] }), entries: [entry({ expense_cents: 9000 })] });
    const shown = await previewOf(toolSet(client), attach);
    expect(shown.safe_summary).toContain(`Anerkannt sind 1.234,50 €, gebucht sind davon schon Nr. 18 vom 02.01.${thisYear} über 500,00 €. `);
    expect(shown.safe_summary).toContain("Die Buchung bezahlt damit einen Teil der Auslage: Offen sind jetzt 734,50 €, danach noch 644,50 €. ");
    expect(shown.safe_summary).toContain("Für die 90,00 € dieser Buchung folgt keine Erstattung mehr; mit expense_claim_settle lässt sich nur noch der Rest erstatten. ");
    expect(effect(shown)).toMatchObject({ amount_cents: 9000, open_cents: 73450, open_after_cents: 64450 });
  });

  test("a claim that is not approved yet is approved and paid in one step", async () => {
    // Before the approval the service names no open amount (null).
    const { client } = service({ scan: scan({ claim: claim({ open_amount_cents: null, payouts: [] }) }) });
    const shown = await previewOf(toolSet(client), attach);
    expect(shown.safe_summary).toContain("Die Auslage ist noch nicht anerkannt: Die Buchung erkennt sie mit 1.234,50 € an und bezahlt sie ganz, danach ist nichts mehr offen. ");
    expect(shown.safe_summary).toContain("eine Erstattung mit expense_claim_settle folgt nicht mehr");
    expect(effect(shown)).toMatchObject({ approves_claim: true, open_cents: 123450, open_after_cents: 0 });
  });

  test("an entry with a receipt of its own or in another plan: only the claim is linked, entry and file stay", async () => {
    for (const [scanOver, entryOver, stays] of [
      [{ assigned_plan_id: planId }, { receipt_file_id: eventId }, true],
      [{ assigned_plan_id: eventId }, {}, true],
      [{ assigned_plan_id: planId }, {}, false],
      // The receipt of the claim itself: nothing is attached, nothing is replaced.
      [{ assigned_plan_id: eventId }, { receipt_file_id: entryId }, false],
    ] as [Row, Row, boolean][]) {
      const { client } = service({ scan: { ...approvedScan(), ...scanOver }, entries: [entry(entryOver)] });
      const shown = await previewOf(toolSet(client), attach);
      const words = JSON.stringify([scanOver, entryOver]);
      expect(shown.safe_summary.startsWith(`Auslage „Getränke Maifest“ der ${entryWords} 1.234,50 € „Auslage: Getränke Maifest“ zuordnen. Buchung und Belegdatei bleiben, wie sie sind. `), words).toBe(stays);
      expect(shown.safe_summary.startsWith("Beleg der Auslage"), words).toBe(!stays);
      expect(shown.safe_summary, words).toContain("danach nichts mehr. ");
      expect(effect(shown), words).toMatchObject({ links_only: stays });
    }
  });

  test("a receipt still in the inbox moves into the plan of an entry with a receipt of its own", async () => {
    // receipt_assignment.attach: _move also when only the claim is linked; from then on the plan of the receipt is fixed.
    const { client } = service({ scan: approvedScan(), entries: [entry({ receipt_file_id: eventId })] });
    const shown = await previewOf(toolSet(client), attach);
    expect(shown.safe_summary).toContain(" zuordnen. Die Buchung bleibt, wie sie ist; die Belegdatei der Auslage zieht aus dem Belegeingang fest in den Haushaltsplan der Buchung um. ");
    expect(shown.safe_summary).not.toContain("Belegdatei bleiben");
    expect(effect(shown)).toMatchObject({ links_only: true });
  });

  test("the answer names the open amount of the claim, never its bank account", async () => {
    const attached = { ...approvedScan({ open_amount_cents: 73450, payouts: [payout()], iban: IBAN, account_holder: "Test Person" }) };
    const { client } = service({ scan: approvedScan(), entries: [entry({ expense_cents: 50000 })], post: () => attached });
    const set = toolSet(client);
    const done = await call(set, confirmed(attach, await previewOf(set, attach)));
    expect((done.result as Row).claim).toMatchObject({ id: claimId, status: "APPROVED", open_amount_cents: 73450, payouts: [payout()] });
    for (const secret of [IBAN, "Test Person"]) expect(JSON.stringify(done)).not.toContain(secret);
  });

  test("an entry that pays the claim already: said before the POST, as done and not as a failure", async () => {
    const partly = approvedScan({ open_amount_cents: 73450, payouts: [payout()] });
    const paid = scan({ status: "ATTACHED", claim: approvedClaim({ status: "PAID", open_amount_cents: 0, payouts: [payout({ amount_cents: 123450 })] }) });
    for (const [state, amount, words] of [
      [partly, 50000, "500,00 € zählt schon zur Auslage „Getränke Maifest“. Offen sind noch 734,50 €; den Rest mit expense_claim_settle erstatten."],
      [paid, 123450, "1.234,50 € zählt schon zur Auslage „Getränke Maifest“. Von ihr ist nichts mehr offen."],
    ] as [Row, number, string][]) {
      const { client, posts } = service({ scan: state, entries: [entry({ expense_cents: amount })] });
      const error = await failure(call(toolSet(client), attach));
      expect([error.code, error.detail]).toEqual(["CONFLICT", "entry_pays_claim_already"]);
      const answer = visible(error);
      expect(answer.message).toStartWith("Diese Buchung ist der Auslage schon zugeordnet, dieser Schritt ist erledigt. Es wurde nichts geändert.");
      expect(answer.cause).toBe(`${entryWords} ${words}`);
      expect(JSON.stringify(answer)).not.toContain("nicht angehängt");
      expect(posts()).toHaveLength(0);
    }
    // Counted, but the claim still APPROVED with nothing open (booked by hand before the service settled by itself): the service takes it.
    const covered = service({ scan: approvedScan({ open_amount_cents: 0, payouts: [payout({ amount_cents: 123450 })] }), entries: [entry({ receipt_file_id: entryId })] });
    const shown = await previewOf(toolSet(covered.client), attach);
    expect(shown.safe_summary).toContain("Die Buchung zählt schon zu dieser Auslage, offen ist nichts mehr. Die Auslage ist dann erledigt, ");
    expect(effect(shown)).toMatchObject({ open_cents: 0, open_after_cents: 0 });
    // Another entry on a paid claim is no repetition.
    const { client } = service({ scan: paid, entries: [entry({ id: suspect2Id })] });
    expect((await failure(call(toolSet(client), { ...attach, data: { entry_id: suspect2Id } }))).detail).toBe("receipt_scan_processed");
  });

  test("a transfer between accounts or departments and a corrected opening balance pay no claim", async () => {
    for (const [source_type, words] of [["ACCOUNT_TRANSFER", "eine Umbuchung zwischen Geldkonten"], ["DEPARTMENT_TRANSFER", "eine Umbuchung zwischen Abteilungen"], ["OPENING_CORRECTION", "eine Bestandskorrektur"]] as const) {
      // Submitted or approved, whatever the amount: the service looks at the kind of the entry first.
      for (const state of [approvedScan(), scan({ claim: claim({ open_amount_cents: null, payouts: [] }) })]) {
        const { client, posts } = service({ scan: state, entries: [entry({ source_type, expense_cents: 999 })] });
        const error = await failure(call(toolSet(client), attach));
        expect([error.code, error.detail], source_type).toEqual(["CONFLICT", "entry_no_payout"]);
        expect(visible(error).cause, source_type).toBe(`Der Beleg wurde nicht angehängt. Die Buchung ist ${words}: Das Geld bleibt im Verein. Eine andere Buchung wählen oder die Auslage mit expense_claim_settle erstatten.`);
        expect(posts()).toHaveLength(0);
      }
    }
    const { client } = service({ scan: approvedScan(), entries: [entry({ source_type: "SUPPLY_PURCHASE" })] });
    expect(effect(await previewOf(toolSet(client), attach))).toMatchObject({ entry_id: suspectId, open_after_cents: 0 });
  });

  test("what the service would refuse, and an open amount that cannot be read, get no confirmation", async () => {
    const { open_amount_cents: _open, payouts: _payouts, ...older } = approvedClaim();
    const cases: [Partial<State>, string | undefined, string][] = [
      [{ scan: scan({ status: "APPROVED", claim: older }) }, undefined, "Der offene Betrag der Auslage ist nicht zu lesen, deshalb gibt es keine Bestätigung."],
      [{ scan: approvedScan({ open_amount_cents: 100000 }) }, "amount_mismatch", "Die Buchung geht über 1.234,50 €, offen sind aber nur 1.000,00 €."],
      [{ scan: approvedScan(), entries: [entry({ expense_cents: null, revenue_cents: 123450 })] }, "amount_mismatch", "Eine Auslage bezahlt nur eine Ausgabe."],
      [{ scan: scan(), entries: [entry({ expense_cents: 100 })] }, "amount_mismatch", "dafür braucht es eine Buchung über genau 1.234,50 €"],
      [{ scan: approvedScan(), entries: [entry({ reversed_by_entry_id: entryId })] }, "entry_already_reversed", "Sie bezahlt keine Auslage."],
      [{ scan: approvedScan(), entries: [entry({ reversal_of_entry_id: entryId })] }, "entry_reversal_fixed", "Eine Stornobuchung bezahlt keine Auslage."],
      [{ scan: scan({ status: "BOOKED", claim: approvedClaim({ status: "PAID", open_amount_cents: 0 }) }) }, "receipt_scan_processed", "schon bezahlt oder abgelehnt"],
      [{ scan: scan({ claim: null }) }, "claim_missing", "gehören nicht mehr zusammen"],
    ];
    for (const [state, code, words] of cases) {
      const { client, posts } = service(state);
      const error = await failure(call(toolSet(client), attach));
      expect([error.code, error.detail], words).toEqual(["CONFLICT", code]);
      expect(visible(error).cause).toStartWith("Der Beleg wurde nicht angehängt. ");
      expect(visible(error).cause).toContain(words);
      expect(posts()).toHaveLength(0);
    }
  });

  test("a payment meanwhile refuses the confirmed call before the POST", async () => {
    for (const change of [
      (state: State) => { state.scan = approvedScan({ open_amount_cents: 123400, payouts: [payout({ entry_id: suspect2Id, amount_cents: 50 })] }); },
      (state: State) => { state.entries = [entry({ expense_cents: 5000 })]; },
    ]) {
      const { state, client, posts } = service({ scan: approvedScan(), entries: [entry({ expense_cents: 9000 })] });
      const set = toolSet(client);
      const shown = await previewOf(set, attach);
      change(state);
      expect(visible(await failure(call(set, confirmed(attach, shown)))).cause).toContain("seit der Vorschau geändert");
      expect(posts()).toHaveLength(0);
    }
  });

  test("a receipt of the club stays as it was: it pays no claim", async () => {
    const { client, posts } = service({ scan: scan({ kind: "RECEIPT", claim: null, expense_record_id: null }) });
    const set = toolSet(client);
    const shown = await previewOf(set, attach);
    expect(effect(shown)).toBeUndefined();
    expect(JSON.stringify(shown)).not.toContain("Auslage der");
    expect(shown.effects.find((row) => row.type === "receipt_attach")).toMatchObject({ entry_id: suspectId, permanent: true });
    await call(set, confirmed(attach, shown));
    expect(posts()).toHaveLength(1);
  });
});

describe("expense_claim_settle", () => {
  test("the preview names amount, claim, account, day and the journal; what it resolved is sent explicitly", async () => {
    const { client, posts } = service();
    const set = toolSet(client);
    const shown = await previewOf(set, settle());
    expect(shown.safe_summary).toBe(
      `Auslage „Getränke Maifest“ erstatten: 1.234,50 € bar am ${german(today)}, Kasse „Hauptkasse“. `
      + "Comvenio zahlt nichts aus, es verbucht die Auszahlung nur: Das Geld muss selbst übergeben oder überwiesen werden. "
      + `Im Journal entsteht eine Ausgabe über 1.234,50 € auf Position „Maifest“ (Haushaltsplan ${thisYear}) mit eigener Journalnummer; sie wartet dort auf die Freigabe. `
      + "Der Beleg gehört danach zu dieser Buchung, und die Auslage ist erledigt. Wird die Buchung storniert, ist die Auslage wieder offen: Sie lässt sich neu erstatten, bei falschem Betrag vorher mit receipt_approve_claim berichtigen. "
      + "Das Mitglied erhält einen Hinweis.",
    );
    expect(shown.subject).toBe(claimId);
    expect(shown.effects.find((effect) => effect.type === "expense_claim_settle")).toMatchObject({ claim_id: claimId, amount_cents: 123450, money_account_id: cashId, settled_on: today, position_id: positionId, books_entry: true, moves_money: false });
    expect(posts()).toHaveLength(0);
    const done = await call(set, confirmed(settle(), shown));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]).toMatchObject({ path: `/expense-claims/${claimId}/settle`, redirect: "manual", body: { settlement_method: "CASH", money_account_id: cashId, settled_on: today, budget_position_id: positionId } });
    expect(done.result).toEqual({
      claim_id: claimId, club_id: clubId, status: "PAID", title: "Getränke Maifest", amount_cents: 123450, approved_amount_cents: 123450, open_amount_cents: 0, settlement_method: "CASH",
      payouts: [payout({ entry_id: entryId, amount_cents: 123450 })],
      money_account_id: cashId, budget_position_id: positionId, booking_entry_id: entryId, settled_at: "2026-12-24T10:00:00Z", receipt_scan_id: scanId, notes: null,
    });
  });

  test("the approved amount counts, another wish is named, and no bank account or person leaves", async () => {
    const { client } = service({ claim: approvedClaim({ approved_amount_cents: 100000, payout_wish: "TRANSFER", iban: IBAN, account_holder: "Test Person", title: `Auslage auf ${IBAN}` }) });
    const shown = await previewOf(toolSet(client), settle());
    expect(shown.safe_summary).toStartWith(`Auslage ${claimId.slice(0, 8)} erstatten: 1.000,00 € bar`);
    expect(shown.safe_summary).toContain("Gewünscht hat das Mitglied die Auszahlung per Überweisung.");
    for (const secret of [IBAN, "Test Person", memberId]) expect(JSON.stringify(shown)).not.toContain(secret);
  });

  test("the open amount counts: what is booked already is named, only the rest is paid out", async () => {
    const booked = [payout(), payout({ entry_id: suspect2Id, journal_number: 18, amount_cents: 10000 })];
    const { client } = service({ claim: approvedClaim({ open_amount_cents: 63450, payouts: booked }) });
    const shown = await previewOf(toolSet(client), settle());
    expect(shown.safe_summary).toStartWith(
      `Auslage „Getränke Maifest“ erstatten: 634,50 € bar am ${german(today)}, Kasse „Hauptkasse“. `
      + `Anerkannt sind 1.234,50 €, gebucht sind davon schon Nr. 17 vom 02.01.${thisYear} über 500,00 €; Nr. 18 vom 02.01.${thisYear} über 100,00 €. Offen sind noch 634,50 €. `,
    );
    expect(shown.safe_summary).toContain("Im Journal entsteht eine Ausgabe über 634,50 €");
    expect(shown.effects.find((effect) => effect.type === "expense_claim_settle")).toMatchObject({ amount_cents: 63450, approved_cents: 123450, payouts: booked });
  });

  test("an older service without the open amount: said, not computed, and nothing is sent", async () => {
    for (const over of [{ open_amount_cents: null }, { open_amount_cents: "63450" }, { open_amount_cents: -1 }, { payouts: null }, { payouts: [payout({ amount_cents: null })] }] as Row[]) {
      const { client, posts } = service({ claim: approvedClaim(over) });
      const error = await failure(call(toolSet(client), settle()));
      expect([error.code, visible(error).cause], JSON.stringify(over)).toEqual(["CONFLICT", "Es wurde nichts gebucht. Der offene Betrag der Auslage ist nicht zu lesen, deshalb gibt es keine Bestätigung. Bitte später erneut versuchen."]);
      expect(posts()).toHaveLength(0);
    }
    const { open_amount_cents: _open, payouts: _payouts, ...older } = approvedClaim();
    const { client } = service({ claim: older });
    expect(visible(await failure(call(toolSet(client), settle()))).cause).toContain("Der offene Betrag der Auslage ist nicht zu lesen");
  });

  test("nothing open, also of a paid claim: claim_nothing_open, the entries that cover the claim are named", async () => {
    for (const status of ["APPROVED", "PAID"]) {
      const { client, posts } = service({ claim: approvedClaim({ status, open_amount_cents: 0, payouts: [payout({ amount_cents: 123450 })] }) });
      const error = await failure(call(toolSet(client), settle()));
      expect([error.code, error.detail]).toEqual(["CONFLICT", "claim_nothing_open"]);
      expect(visible(error).cause).toBe(
        `Es wurde nichts gebucht. Von der Auslage ist nichts mehr offen, gebucht sind schon Nr. 17 vom 02.01.${thisYear} über 1.234,50 €. Ist eine Buchung falsch, zuerst sie mit reverse stornieren, dann bei Bedarf den Betrag mit receipt_approve_claim berichtigen und neu erstatten.`,
      );
      expect(posts()).toHaveLength(0);
    }
    // Many of them: their number and sum, never a pointer to an effect a refusal does not show.
    const four = [17, 18, 19, 20].map((journal_number) => payout({ journal_number, amount_cents: 30000 }));
    const error = await failure(call(toolSet(service({ claim: approvedClaim({ status: "PAID", approved_amount_cents: 120000, open_amount_cents: 0, payouts: four }) }).client), settle()));
    expect(visible(error).cause).toContain("gebucht sind schon 4 Buchungen, zusammen 1.200,00 €. ");
  });

  test("a source booked more than was approved (receipt-capture v1.1 § 5 no. 5): paid, nothing open, the higher entry is named as it is", async () => {
    const { client, posts } = service({ claim: approvedClaim({ status: "PAID", open_amount_cents: 0, payouts: [payout({ amount_cents: 130000 })] }) });
    const error = await failure(call(toolSet(client), settle()));
    expect(error.detail).toBe("claim_nothing_open");
    expect(visible(error).cause).toContain(`gebucht sind schon Nr. 17 vom 02.01.${thisYear} über 1.300,00 €. `);
    expect(posts()).toHaveLength(0);
    // The answer of a payout keeps both numbers too: no sum of payouts is held against the approved amount.
    const over = approvedClaim({ status: "PAID", open_amount_cents: 0, payouts: [payout({ amount_cents: 130000 })] });
    const set = toolSet(service({ post: () => over }).client);
    expect((await call(set, confirmed(settle(), await previewOf(set, settle())))).result).toMatchObject({ approved_amount_cents: 123450, open_amount_cents: 0, payouts: [payout({ amount_cents: 130000 })] });
  });

  test("paid before this rule and reversed since: something is open, the way is an entry by hand", async () => {
    const { client, posts } = service({ claim: approvedClaim({ status: "PAID" }) });
    const error = await failure(call(toolSet(client), settle()));
    expect(error.detail).toBe("claim_not_approved");
    expect(visible(error).cause).toBe("Es wurde nichts gebucht. Die Auslage gilt als erstattet, obwohl noch 1.234,50 € offen sind: Ihre Auszahlung wurde storniert, bevor der Dienst eine Auslage danach wieder öffnete. "
      + "Zuerst im Journal nachsehen, ob die Auszahlung seither schon neu gebucht wurde: „comvenio finance run plan-period journal“ mit plan_id. Steht sie dort, nichts mehr buchen. Nur wenn nicht, den Betrag mit ihrer Quittung von Hand buchen (entry_create mit receipt_file_id).");
    expect(posts()).toHaveLength(0);
  });

  const accountOf = (shown: Preview) => shown.effects.find((effect) => effect.type === "expense_claim_settle")!.money_account_id;
  const transfer = (over: Row = {}) => settle({ settlement_method: "TRANSFER", ...over });
  const withBank = approvedClaim({ iban: IBAN });
  const ofYouth = position({ department_id: youthId });

  test("without an account the one the service takes: the default of the position's department, never the club's", async () => {
    // Both departments keep a default account; the club's one is granted to the youth (finance-service test_expense_claim_payout).
    const { calls, client, posts } = service({ claim: withBank, position: ofYouth, booking: () => [allowedBank({ reason_code: "GRANTED", default: false }), youthBank()] });
    const set = toolSet(client);
    const shown = await previewOf(set, transfer());
    expect(accountOf(shown)).toBe(youthBankId);
    expect(shown.safe_summary).toContain("Bankkonto „Jugendkonto“");
    expect(shown.safe_summary).not.toContain("Girokonto");
    expect(calls.find((c) => c.path.endsWith("/booking-accounts"))!.query).toEqual({ node_kind: "DEPARTMENT", node_id: youthId });
    // The club's list says nothing about the department of the claim and is not asked.
    expect(calls.map((c) => c.path)).not.toContain(`/clubs/${clubId}/money-accounts`);
    await call(set, confirmed(transfer(), shown));
    expect(posts()[0]!.body).toMatchObject({ money_account_id: youthBankId });
  });

  test("cash: the department's one till, which is never a default", async () => {
    const till = allowed({ id: entryId, name: "Jugendkasse", department_id: youthId, reason_code: "OWN_DEPARTMENT" });
    expect(accountOf(await previewOf(toolSet(service({ position: ofYouth, booking: () => [allowed({ reason_code: "GRANTED" }), till] }).client), settle()))).toBe(entryId);
    expect(accountOf(await previewOf(toolSet(service().client), settle()))).toBe(cashId);
  });

  test("anything the service would not take by itself must be named: never another account in the preview", async () => {
    const cases: [string, Row[], Row][] = [
      ["a granted default", [allowedBank({ reason_code: "GRANTED", default: true })], transfer()],
      ["the default of an ancestor", [allowedBank({ reason_code: "ANCESTOR", default: true })], transfer()],
      ["an own account that is no default", [allowedBank({ default: false })], transfer()],
      ["a granted till", [allowed({ reason_code: "GRANTED", default: true })], settle()],
      ["two own tills", [allowed({ default: true }), allowed({ id: entryId, name: "Jugendkasse" })], settle()],
      ["no till at all", [allowedBank()], settle()],
      ["none", [], transfer()],
    ];
    for (const [name, booking, input] of cases) {
      const { client, posts } = service({ claim: withBank, booking: () => booking });
      const error = await failure(call(toolSet(client), input));
      expect([error.code, error.detail], name).toEqual(["VALIDATION_FAILED", "money_account_required"]);
      expect(visible(error).cause, name).toContain("Mit money_account_id");
      expect(posts(), name).toHaveLength(0);
    }
  });

  test("the node of the position: its team, without the team its department", async () => {
    const asked: Record<string, string>[] = [];
    const gone = () => { throw createConnectorError({ code: "NOT_FOUND", message: "gone", request_id: context().request_id, retryable: false }); };
    const booking = (known: boolean) => (query: Record<string, string>) => { asked.push(query); return known || query.node_kind !== "TEAM" ? [youthBank()] : gone(); };
    const ofTeam = position({ department_id: youthId, team_id: teamId });
    for (const known of [true, false]) expect(accountOf(await previewOf(toolSet(service({ claim: withBank, position: ofTeam, booking: booking(known) }).client), transfer()))).toBe(youthBankId);
    const team = { node_kind: "TEAM", node_id: teamId };
    expect(asked).toEqual([team, team, { node_kind: "DEPARTMENT", node_id: youthId }]);
    // A department that is gone offers nothing: the account must be named.
    expect((await failure(call(toolSet(service({ claim: withBank, position: ofYouth, booking: gone }).client), transfer()))).detail).toBe("money_account_required");
  });

  test("a named account: of the club, active, of the kind the method needs", async () => {
    const chosen = async (input: Row, accounts = [cash(), bank()]) => {
      const { calls, client } = service({ accounts, claim: withBank });
      const shown = await previewOf(toolSet(client), input);
      expect(calls.some((c) => c.path.endsWith("/booking-accounts"))).toBe(false);
      return accountOf(shown);
    };
    expect(await chosen(settle({ money_account_id: entryId }), [cash(), cash({ id: entryId, name: "Jugendkasse", department_id: youthId })])).toBe(entryId);
    expect(await chosen(settle({ settlement_method: "OTHER", money_account_id: bankId }))).toBe(bankId);
    const cases: [Row[], Row][] = [
      [[cash({ archived_at: "2026-01-01T00:00:00Z" })], settle({ money_account_id: cashId })],
      [[cash(), bank()], settle({ money_account_id: bankId })],
      [[cash()], settle({ money_account_id: bankId })],
      [[cash(), bank()], settle({ settlement_method: "OTHER" })],
    ];
    for (const [accounts, input] of cases) {
      const { client, posts } = service({ accounts });
      expect((await failure(call(toolSet(client), input))).detail, JSON.stringify(input)).toBe("account_method_mismatch");
      expect(posts()).toHaveLength(0);
    }
  });

  test("what the service would refuse gets no confirmation, with the service's code", async () => {
    const cases: [Partial<State>, Row, string][] = [
      [{ claim: claim({ open_amount_cents: null, payouts: [] }) }, settle(), "claim_not_approved"],
      [{ claim: claim({ status: "REJECTED", open_amount_cents: null, payouts: [] }) }, settle(), "claim_not_approved"],
      [{}, settle({ settlement_method: "TRANSFER" }), "bank_details_required"],
      [{ claim: approvedClaim({ budget_position_id: null }) }, settle(), "position_required"],
      [{}, settle({ settled_on: `${thisYear + 1}-01-01` }), "booking_date_in_future"],
      [{}, settle({ settled_on: `${thisYear - 1}-12-31` }), "position_not_in_period"],
      [{ plans: [plan({ status: "DRAFT" })] }, settle(), "plan_closed"],
    ];
    for (const [state, input, code] of cases) {
      const { client, posts } = service(state);
      const error = await failure(call(toolSet(client), input));
      expect(error.detail, code).toBe(code);
      expect(visible(error).cause, code).toStartWith("Es wurde nichts gebucht. ");
      expect(posts(), code).toHaveLength(0);
    }
  });

  test("the state is read again for the confirmed call: a change refuses before the POST", async () => {
    const changes: ((state: State) => void)[] = [
      (state) => { state.claim.approved_amount_cents = 100; },
      (state) => { state.claim.open_amount_cents = 100; },
      (state) => { state.claim.payouts = [payout()]; },
      (state) => { state.position.name = "Sommerfest"; },
      (state) => { state.booking = () => [allowed({ id: entryId, name: "Jugendkasse" })]; },
    ];
    for (const change of changes) {
      const { state, client, posts } = service();
      const set = toolSet(client);
      const shown = await previewOf(set, settle());
      change(state);
      const error = await failure(call(set, confirmed(settle(), shown)));
      expect(error.code).toBe("CONFLICT");
      expect(visible(error).cause).toContain("seit der Vorschau geändert");
      expect(posts()).toHaveLength(0);
    }
  });

  test("not_paid_by: the preview asks the person and names the entry; only the confirmed call says it was none", async () => {
    const { client, posts } = service();
    const set = toolSet(client);
    const input = settle({ not_paid_by: [suspectId] });
    const shown = await previewOf(set, input);
    expect(shown.safe_summary).toStartWith(
      `Frage an den Menschen, der bestätigt: Hat Buchung Nr. 17 vom 02.01.${thisYear} über 1.234,50 € „Auslage: Getränke Maifest“ diese Auslage schon bezahlt? `
      + "Nur bestätigen, wenn nicht; sonst wird sie doppelt bezahlt. Auslage „Getränke Maifest“ erstatten: ",
    );
    expect(shown.effects.find((effect) => effect.type === "expense_claim_settle")!.not_paid_by).toEqual([{ entry_id: suspectId, journal_number: 17, booking_date: `${thisYear}-01-02`, amount_cents: 123450, description: "Auslage: Getränke Maifest" }]);
    expect(posts()).toHaveLength(0);
    await call(set, confirmed(input, shown));
    expect((posts()[0]!.body as Row).not_paid_by).toEqual([suspectId]);
    // Without the field nothing is said to the service.
    await call(set, confirmed(settle(), await previewOf(set, settle())));
    expect(posts()[1]!.body).not.toHaveProperty("not_paid_by");
  });

  test("not_paid_by: several entries, one twice; a description that must not leave stays out; what does not fit gets no confirmation", async () => {
    const more = entry({ id: suspect2Id, journal_number: 18, description: `Überweisung ${IBAN}`, expense_cents: 5000 });
    const { client } = service({ entries: [entry(), more] });
    const shown = await previewOf(toolSet(client), settle({ not_paid_by: [suspectId, suspect2Id, suspectId] }));
    expect(shown.safe_summary).toStartWith(
      `Frage an den Menschen, der bestätigt: Hat eine dieser Buchungen diese Auslage schon bezahlt: Nr. 17 vom 02.01.${thisYear} über 1.234,50 € „Auslage: Getränke Maifest“; Nr. 18 vom 02.01.${thisYear} über 50,00 €? Nur bestätigen, wenn keine davon; `,
    );
    expect(JSON.stringify(shown)).not.toContain(IBAN);
  });

  const long = "Getränke, Grillfleisch und Semmeln für das große Vereinsfest am Sportheim";
  const euros = (value: number) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value).replace(/\s/gu, " ");
  /** `count` entries in question; with long names and another wish the preview is as crowded as it gets. */
  const crowded = (count: number, full = true) => {
    const entries = Array.from({ length: count }, (_, index) => entry({ id: `ab000001-0000-4000-8000-${String(index).padStart(12, "0")}`, journal_number: 1000 + index, expense_cents: 1000 }));
    const { client, posts } = service(full ? { claim: approvedClaim({ title: long, payout_wish: "TRANSFER" }), position: position({ name: long }), booking: () => [allowed({ name: long })], entries } : { entries });
    return { entries, posts, set: toolSet(client), input: settle({ not_paid_by: entries.map((row) => row.id!) }) };
  };

  test("not_paid_by over MCP: every entry stands in the question with number, day and amount, or there is no confirmation", async () => {
    for (const [full, atLeast] of [[true, 2], [false, 5]] as const) {
      let asked = 0;
      for (const count of [2, 3, 4, 5, 6, 7, 8, 9, 10, 50, 1_000]) {
        const { entries, set, input, posts } = crowded(count, full);
        const shown = await previewOf(set, input).catch((error: unknown) => error);
        if (isConnectorError(shown)) {
          expect([shown.code, visible(shown).cause], String(count)).toEqual(["CONFLICT", "Es wurde nichts gebucht. So viele Buchungen passen nicht einzeln in die Bestätigung, und ohne Nummer, Tag und Betrag jeder Buchung kann niemand die Frage beantworten. "
            + "Bitte in der Comvenio-App beantworten und dort erstatten: Finanzen, „Belege“, Bereich „Offene Erstattungen“. Dort steht jede Buchung einzeln."]);
        } else {
          asked = count;
          const { safe_summary: question } = shown as Preview;
          expect(question.length).toBeLessThanOrEqual(1_000);
          for (const row of entries) expect(question, String(count)).toContain(`Nr. ${row.journal_number} vom 02.01.${thisYear} über 10,00 €`);
          expect(question).not.toContain("preview_effects");
        }
        expect(posts()).toHaveLength(0);
      }
      expect(asked).toBeGreaterThanOrEqual(atLeast);
      expect(asked).toBeLessThan(50);
    }
  });

  test("not_paid_by in the CLI: what the question cannot hold stands in preview_effects, each with number, day and amount", async () => {
    for (const count of [50, 1_000]) {
      const { entries, set, input, posts } = crowded(count);
      const shown = await previewOf(set, input, cliContext());
      expect(shown.safe_summary.length).toBeLessThanOrEqual(1_000);
      expect(shown.safe_summary).toStartWith(`Frage an den Menschen, der bestätigt: Hat eine dieser ${count} Buchungen (zusammen ${euros(count * 10)}; jede einzeln mit Nummer, Tag und Betrag in preview_effects unter not_paid_by) diese Auslage schon bezahlt? Nur bestätigen, wenn keine davon; sonst wird sie doppelt bezahlt.`);
      expect(shown.effects.find((effect) => effect.type === "expense_claim_settle")!.not_paid_by).toEqual(entries.map((row) => ({ entry_id: row.id!, journal_number: row.journal_number!, booking_date: row.booking_date!, amount_cents: 1000, description: "Auslage: Getränke Maifest" })));
      expect(posts()).toHaveLength(0);
    }
  });

  test("many payouts: the sentence names each with its day or count and total, and points to preview_effects only where they arrive", async () => {
    const payouts = Array.from({ length: 40 }, (_, index) => payout({ entry_id: `ab000002-0000-4000-8000-${String(index).padStart(12, "0")}`, journal_number: 1000 + index, amount_cents: 1000 }));
    const paid = { status: "APPROVED", open_amount_cents: 83450, payouts, budget_position_id: positionId } as Row;
    const attach: Row = { operation: "receipt_attach", scan_id: scanId, data: { entry_id: suspectId } };
    for (const [input, state] of [
      [settle(), { claim: approvedClaim(paid) }],
      [approve({ amount_cents: 110000, note: "Pfand abgezogen" }), { scan: scan({ status: "APPROVED", claim: approvedClaim(paid) }) }],
      [attach, { scan: scan({ status: "APPROVED", claim: approvedClaim(paid) }), entries: [entry({ expense_cents: 1000 })] }],
    ] as [Row, Partial<State>][]) {
      const words = String(input.operation);
      const assistant = await previewOf(toolSet(service(state).client), input);
      expect(assistant.safe_summary, words).toContain("ebucht sind davon schon 40 Buchungen, zusammen 400,00 €");
      expect(assistant.safe_summary, words).not.toMatch(/unter payouts|preview_effects|Nr\. 1000/u);
      const cli = await previewOf(toolSet(service(state).client), input, cliContext());
      expect(cli.safe_summary, words).toContain("40 Buchungen, zusammen 400,00 € (jede einzeln in preview_effects unter payouts)");
      expect(cli.effects.find((effect) => Array.isArray(effect.payouts))!.payouts, words).toEqual(payouts);
    }
  });

  test("the note stands in the preview in its own words, for the approval and for the payout", async () => {
    const settled = await previewOf(toolSet(service().client), settle({ note: "Bar übergeben  an der Kasse" }));
    expect(settled.safe_summary).toContain("sie wartet dort auf die Freigabe. Notiz an der Buchung: „Bar übergeben an der Kasse“. ");
    expect(settled.effects.find((effect) => effect.type === "expense_claim_settle")!.note).toBe("Bar übergeben  an der Kasse");
    expect((await previewOf(toolSet(service().client), settle())).safe_summary).not.toContain("Notiz");
    // Longer than the sentence holds: shortened nowhere. The CLI shows it in the data, elsewhere it has to be shorter.
    const note = "Pfand abgezogen und Rechnung geteilt, ".repeat(12).trim();
    for (const input of [settle({ note }), approve({ note })]) {
      const { client, posts } = service({ claim: approvedClaim({ title: long, payout_wish: "TRANSFER" }), scan: scan({ claim: claim({ title: long }) }), position: position({ name: long }), booking: () => [allowed({ name: long })] });
      const shown = await previewOf(toolSet(client), input, cliContext());
      expect(shown.effects.some((effect) => effect.note === note)).toBe(true);
      if (shown.safe_summary.includes(note)) { expect((await previewOf(toolSet(client), input)).safe_summary).toContain(note); continue; }
      expect(shown.safe_summary).toContain("im Wortlaut in preview_effects unter note.");
      expect(visible(await failure(call(toolSet(client), input))).cause).toContain("Die Begründung (note) passt nicht im Wortlaut in die Bestätigung. Bitte kürzer fassen.");
      expect(posts()).toHaveLength(0);
    }
    for (const [input, nothing] of [[settle({ note: `Konto ${IBAN}` }), "Es wurde nichts gebucht."], [approve({ note: `Konto ${IBAN}` }), "Die Auslage wurde nicht anerkannt."]] as const) {
      const answer = visible(await failure(call(toolSet(service().client), input)));
      expect(answer.cause).toBe(`${nothing} Die Begründung (note) enthält eine Angabe, die keine Bestätigung zeigt, etwa eine IBAN, eine E-Mail-Adresse oder ein Kennwort. Bitte ohne sie schreiben.`);
    }
  });

  test("the own claim of the person who confirms is allowed and said, in all three previews", async () => {
    const attach: Row = { operation: "receipt_attach", scan_id: scanId, data: { entry_id: suspectId } };
    for (const [submitted_by, own] of [[actorId, true], [actorId.toUpperCase(), true], [memberId, false], [null, false]] as const) {
      for (const [input, state] of [
        [settle(), { claim: approvedClaim({ submitted_by }) }], [approve(), { scan: scan({ claim: claim({ submitted_by }) }) }], [attach, { scan: scan({ status: "APPROVED", claim: approvedClaim({ submitted_by }) }) }],
      ] as [Row, Partial<State>][]) {
        const shown = await previewOf(toolSet(service(state).client), input);
        expect(shown.safe_summary.includes("Es ist deine eigene Auslage."), `${input.operation} ${submitted_by}`).toBe(own);
        expect(shown.effects.find((effect) => effect.own_claim !== undefined)!.own_claim).toBe(own);
        expect(JSON.stringify(shown)).not.toContain(actorId);
      }
    }
  });

  test("an anonymized claim: nobody is told, so no preview promises it", async () => {
    const attach: Row = { operation: "receipt_attach", scan_id: scanId, data: { entry_id: suspectId } };
    // While the claim is open the service keeps the submitter as a pseudonym; the link to the member is gone.
    for (const gone of [{ member_id: null }, { submitted_by: "00000000-0000-0000-0000-000000000000" }, { submitted_by: null }] as Row[]) {
      for (const [input, state] of [
        [settle({ note: "Bar übergeben" }), { claim: approvedClaim(gone) }], [approve({ amount_cents: 100000, note: "Pfand abgezogen" }), { scan: scan({ status: "APPROVED", claim: approvedClaim(gone) }) }],
        [attach, { scan: scan({ status: "APPROVED", claim: approvedClaim(gone) }) }],
      ] as [Row, Partial<State>][]) {
        const shown = await previewOf(toolSet(service(state).client), input);
        expect(shown.safe_summary, `${input.operation} ${JSON.stringify(gone)}`).not.toMatch(/Das Mitglied (erhält|liest)/u);
      }
    }
  });

  test("not_paid_by: long names are shortened before the question gets no confirmation", async () => {
    const { client } = service({ claim: approvedClaim({ title: long, payout_wish: "TRANSFER" }), position: position({ name: long }), booking: () => [allowed({ name: long })], entries: [entry({ description: `Auslage: ${long}` })] });
    const set = toolSet(client);
    const short = `„${long.slice(0, 29)}…“`;
    const asked = (await previewOf(set, settle({ not_paid_by: [suspectId] }))).safe_summary;
    expect(asked.length).toBeLessThanOrEqual(1_000);
    expect(asked).toStartWith(`Frage an den Menschen, der bestätigt: Hat Buchung Nr. 17 vom 02.01.${thisYear} über 1.234,50 € diese Auslage schon bezahlt? `);
    for (const words of [`Auslage ${short} erstatten`, `Kasse ${short}.`, `auf Position ${short}`, "Gewünscht hat das Mitglied", "doppelt bezahlt", "ist die Auslage wieder offen"]) expect(asked).toContain(words);
    // Without the question the full names fit.
    expect((await previewOf(set, settle())).safe_summary).toContain(`Auslage „${long}“ erstatten`);
  });

  test("not_paid_by: an entry of another club is refused, one that changed needs a new preview", async () => {
    const foreign = service({ entries: [entry({ club_id: otherClubId })] });
    await expect(call(toolSet(foreign.client), settle({ not_paid_by: [suspectId] }))).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    const { state, client, posts } = service();
    const set = toolSet(client);
    const input = settle({ not_paid_by: [suspectId] });
    const shown = await previewOf(set, input);
    state.entries = [entry({ expense_cents: 5000 })];
    expect(visible(await failure(call(set, confirmed(input, shown)))).cause).toContain("seit der Vorschau geändert");
    expect(posts()).toHaveLength(0);
  });

  test("a confirmation counts only for its input, and its state is part of the kept effect", async () => {
    const { client, posts } = service();
    const set = toolSet(client);
    const shown = await previewOf(set, settle());
    await expect(call(set, confirmed(settle({ note: "anders" }), shown))).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    expect(posts()).toHaveLength(0);
    const again = await previewOf(set, settle());
    await call(set, confirmed(settle(), again));
    expect((effects.at(-1)!.input as Row).preview_binding).toStartWith("expense_claim:");
  });

  test("a sent POST without an answer stays an unknown outcome and keeps the key", async () => {
    const { client } = service({ post: () => { throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "down", request_id: context().request_id, retryable: true }); } });
    const set = toolSet(client);
    const error = await failure(call(set, confirmed(settle(), await previewOf(set, settle()))));
    expect(error.code).toBe("UPSTREAM_UNAVAILABLE");
    for (const reason of ["receipt_analyze_unknown", "receipt_approve_claim_unknown", "expense_claim_settle_unknown"]) {
      const answer = publicToolError(context(), "https://mcp.comvenio.app", error, "write", ENTRY, reason).structuredContent as { code: string; cause: string; next_command: string };
      expect(answer.code).toBe("OUTCOME_UNKNOWN");
      expect(answer.cause.toLowerCase()).toContain("erst nachsehen");
      expect(answer.next_command).toBe("comvenio finance beleg-liste --status all");
    }
  });
});

describe("claims and receipts: every code of the service with its German sentence", () => {
  const SETTLE: [number, string][] = [
    [404, "expense_claim_not_found"], [404, "receipt_scan_not_found"], [403, "receipt_move_refused"], [413, "receipt_too_large"],
    [409, "claim_nothing_open"], [409, "claim_maybe_paid"], [409, "claim_amount_changed"], [422, "default_department_missing"], [422, "default_department_plan"],
    [409, "claim_not_approved"], [409, "claim_missing"], [409, "bank_details_required"], [409, "plan_closed"],
    [409, "receipt_scan_processed"], [409, "receipt_action_pending"], [409, "receipt_plan_fixed"], [409, "receipt_move_refused"], [409, "receipt_checksum_mismatch"],
    [409, "flow_node_changed"], [409, "journal_number_conflict"], [409, "transit_position_fixed"],
    [422, "correction_position_fixed"], [422, "position_required"], [422, "position_other_club"], [422, "position_not_in_period"], [422, "booking_date_in_future"],
    [422, "booking_date_outside_period"], [422, "account_method_mismatch"], [422, "money_account_required"], [422, "money_account_invalid"], [422, "money_account_archived"],
    [422, "money_account_not_granted"], [422, "money_account_other_department"], [422, "money_account_kept_elsewhere"], [422, "booking_before_opening"],
    [422, "period_reported"], [422, "payment_day_in_closed_period"], [422, "cash_negative"], [422, "receipt_file_invalid"],
  ];
  const APPROVE: [number, string][] = [
    [404, "receipt_scan_not_found"], [409, "receipt_scan_kind"], [409, "receipt_scan_processed"], [409, "receipt_action_pending"], [409, "receipt_plan_fixed"],
    [409, "claim_missing"], [409, "claim_not_submitted"], [409, "plan_closed"], [409, "event_in_other_plan"], [409, "presale_plan_mismatch"],
    [422, "position_conflict"], [422, "position_required"], [422, "position_other_club"], [422, "event_required"], [422, "event_not_found"], [422, "plan_not_found"],
    [422, "amount_invalid"], [422, "note_required"],
  ];
  const ANALYZE: [number, string][] = [[404, "receipt_scan_not_found"], [409, "receipt_scan_processed"], [409, "receipt_action_pending"]];
  const PUBLIC: Record<number, string> = { 403: "PERMISSION_DENIED", 404: "NOT_FOUND", 409: "CONFLICT", 413: "VALIDATION_FAILED", 422: "VALIDATION_FAILED" };

  /** The service over HTTP: reads answer, the POST refuses with the code and a text that must not leave. */
  async function refusal(input: Row, status: number, detail: string, action: K14ActionId = ENTRY) {
    const { client: reads } = service();
    const http = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, {
      fetch: async (url, init) => {
        const path = new URL(String(url)).pathname.replace(/^\/finance/u, "");
        if ((init?.method ?? "GET") === "POST") return new Response(JSON.stringify({ detail }), { status, headers: { "Content-Type": "application/json" } });
        return Response.json(await reads.request({ method: "GET", service: "finance", path, query: Object.fromEntries(new URL(String(url)).searchParams), context: context() }));
      },
    });
    const set = toolSet(http);
    if (action !== ENTRY) return visible(await failure(set.execute({ action_id: action, input: { club_id: clubId, ...input }, context: context(), capability_snapshot: treasurer })));
    const critical = !["receipt_analyze", "entry_create"].includes(String(input.operation));
    return visible(await failure(call(set, critical ? confirmed(input, await previewOf(set, input)) : input)));
  }

  /** The way on in two sentences, for each step its own. */
  const STEPS = ["receipt_action_pending", "receipt_plan_fixed"];
  for (const [input, codes, prefix] of [
    [settle(), SETTLE, "Es wurde nichts gebucht. "], [approve(), APPROVE, "Die Auslage wurde nicht anerkannt. "], [analyze, ANALYZE, "Es wurde keine Auswertung gestartet. "],
  ] as const) {
    test(`${String(input.operation)}: ${codes.length} refusals`, async () => {
      for (const [status, code] of codes) {
        const answer = await refusal(input, status, `${code}: text of the service ${memberId}`);
        expect(answer.code, code).toBe(PUBLIC[status]!);
        expect(answer.cause, code).toStartWith(prefix);
        expect(answer.cause.length, code).toBeGreaterThan(prefix.length + 20);
        // Every sentence arrives: none is too long for a note.
        expect(answer.notes!.join(" "), code).toBe(answer.cause);
        expect(answer.notes!.length, code).toBe(STEPS.includes(code) && input !== analyze ? 3 : 2);
        // A 403 and a 404 name no code, as everywhere in the connector.
        if (status !== 403 && status !== 404) expect(answer.detail, code).toBe(code);
        expect(JSON.stringify(answer), code).not.toContain("text of the service");
        expect(JSON.stringify(answer), code).not.toContain(memberId);
      }
    });
  }

  // finance-service #212: what the correction of a payout answers, on the payout, the entry by hand and the attachment.
  const NEW_CODES = [
    "claim_maybe_paid", "claim_nothing_open", "claim_receipt_overbooked", "claim_amount_changed", "claim_busy", "entry_pays_other_claim", "amount_mismatch", "settlement_account_invalid",
    "entry_pays_claim_already", "entry_no_payout",
  ];
  test("the new refusals: a German and an English sentence with the way on, the same on every route", async () => {
    const byHand: Row = { operation: "entry_create", position_id: positionId, data: { description: "Getränke", expense_cents: 3500, booking_date: today, receipt_file_id: entryId } };
    for (const code of NEW_CODES) {
      expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
      const german = renderPublicError({ code: "CONFLICT", lang: "de", reason: code }).message;
      const english = renderPublicError({ code: "CONFLICT", lang: "en", reason: code }).message;
      expect(german.length, code).toBeGreaterThan(60);
      expect(english.length, code).toBeGreaterThan(60);
      expect(english, code).not.toMatch(/[äöüß„]/u);
      const answer = await refusal(byHand, 409, `${code}: text of the service ${memberId}`);
      expect([answer.code, answer.detail, answer.message], code).toEqual(["CONFLICT", code, german]);
      expect(JSON.stringify(answer), code).not.toContain(memberId);
    }
    // Whether the club paid already is a person's answer, in both languages.
    expect(renderPublicError({ code: "CONFLICT", lang: "de", reason: "claim_maybe_paid" }).message).toContain("entscheidet ein Mensch, nie ein Assistent");
    expect(renderPublicError({ code: "CONFLICT", lang: "en", reason: "claim_maybe_paid" }).message).toContain("for a person to decide, never for an assistant");
  });

  test("an entry of a claim: reversing and changing it name the claim's reason and the way on", async () => {
    const http = (code: string) => createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, {
      fetch: async (_url, init) => (init?.method ?? "GET") === "GET" ? Response.json(entry()) : new Response(JSON.stringify({ detail: `${code}: text of the service ${memberId}` }), { status: 409, headers: { "Content-Type": "application/json" } }),
    });
    const update = async (code: string) => {
      const set = toolSet(http(code));
      const send = (over: Row = {}) => set.execute({
        action_id: "cai.finance.18.entry_update", input: { club_id: clubId, entry_id: suspectId, changes: { expense_cents: 130000, reason: "Betrag berichtigt" }, ...over }, context: context(), capability_snapshot: treasurer,
      });
      const shown = (await send()).result as unknown as { preview: Preview };
      return visible(await failure(send({ confirmation: { preview_id: shown.preview.preview_id, confirmation_token: shown.preview.confirmation_token } })));
    };
    const more = await update("amount_mismatch");
    expect([more.code, more.detail]).toEqual(["CONFLICT", "amount_mismatch"]);
    // A paid claim refuses the correction of its amount, so the message must not send there first.
    expect(more.message).toContain("Ist die Auslage schon erstattet, zuerst ihre Buchung mit reverse stornieren, dann mit receipt_approve_claim berichtigen und mit expense_claim_settle neu erstatten.");
    expect(more.message).toContain("höchstens den Betrag, der noch offen ist");
    // receipt-capture v1.1 § 4: an approved claim is corrected first, without a reversal.
    expect(more.message).toContain("Wurde mehr ausgezahlt, zuerst den anerkannten Betrag mit receipt_approve_claim berichtigen. Ist die Auslage schon erstattet,");
    expect(renderPublicError({ code: "CONFLICT", lang: "en", reason: "amount_mismatch" }).message).toContain("If more was paid out, correct the approved amount with receipt_approve_claim first. If the claim is paid already, reverse its entry with reverse first,");
    const busy = await update("claim_busy");
    expect([busy.code, busy.detail]).toEqual(["CONFLICT", "claim_busy"]);
    expect(busy.message).toContain("Es wurde nichts geändert. In einem Moment mit denselben Angaben erneut versuchen.");
    // The reversal asks the service for its preview first: the same reason there.
    const reversal = visible(await failure(call(toolSet(http("claim_busy")), { operation: "reverse", entry_id: suspectId, data: { reason: "Falscher Betrag gebucht" } })));
    expect([reversal.code, reversal.detail, reversal.message]).toEqual(["CONFLICT", "claim_busy", busy.message]);
    expect(JSON.stringify([more, busy, reversal])).not.toContain(memberId);
  });

  test("receipt_attach, refused only at the POST: the repetition is no failure, a transfer says to choose another entry", async () => {
    const attach: Row = { operation: "receipt_attach", scan_id: scanId, data: { entry_id: suspectId } };
    const again = await refusal(attach, 409, "entry_pays_claim_already: The entry is assigned to this claim already");
    expect(again).toMatchObject({ code: "CONFLICT", detail: "entry_pays_claim_already", cause: "" });
    expect(again.message).toBe("Diese Buchung ist der Auslage schon zugeordnet, dieser Schritt ist erledigt. Es wurde nichts geändert. Den Stand mit den Buchungen der Auslage zeigt „comvenio finance beleg-show <beleg-id>“.");
    const transfer = await refusal(attach, 409, "entry_no_payout: This money stays in the club — the entry pays no claim");
    expect(transfer).toMatchObject({ code: "CONFLICT", detail: "entry_no_payout", cause: "" });
    expect(transfer.message).toBe("Diese Buchung bezahlt keine Auslage: Sie ist eine Umbuchung zwischen Konten oder Abteilungen oder eine Bestandskorrektur, das Geld bleibt im Verein. Es wurde nichts geändert. Eine andere Buchung wählen oder die Auslage mit expense_claim_settle erstatten.");
  });

  // receipt-capture v1.1 § 3: every way that puts the receipt of a claim on another entry. The routes that ask claim_payouts.refuse_receipt.
  describe("the receipt of a claim on another entry, on every way", () => {
    const investmentId = "b1111111-1111-4111-8111-111111111111";
    const detailId = "b2222222-1111-4111-8111-111111111111";
    const ROUTES = [
      "POST /positions/{position_id}/entries", "POST /clubs/{club_id}/finance-plans/by-id/{plan_id}/entries/unplanned", "PATCH /entries/{entry_id}", "PUT /entries/{entry_id}/receipt",
      "POST /loan-details/{detail_id}/instalments/{no}/book",
    ];
    const booked: Row = { description: "Getränke", expense_cents: 5000, booking_date: today, receipt_file_id: entryId };
    const WAYS: Record<string, Row> = {
      "cai.finance.16.entry_create:create": { position_id: positionId, ...booked },
      "cai.finance.18.entry_update:update": { entry_id: suspectId, changes: { receipt_file_id: entryId, reason: "Beleg nachgetragen" } },
      "cai.finance.25.entry_correction:entry_create": { operation: "entry_create", position_id: positionId, data: booked },
      "cai.finance.25.entry_correction:entry_create_unplanned": { operation: "entry_create_unplanned", plan_id: planId, data: { ...booked, node_kind: "CLUB", category: "OTHER" } },
      "cai.finance.25.entry_correction:receipt": { operation: "receipt", entry_id: suspectId, data: { receipt_file_id: entryId } },
      "cai.finance.34.investment_funding:instalment_book": {
        operation: "instalment_book", investment_plan_id: investmentId, detail_id: detailId, no: 1, data: { interest_cents: 1000, principal_cents: 4000, booking_date: today, payment_date: today, receipt_file_id: entryId },
      },
    };

    test("the list is complete: every operation on one of these routes, but the upload, which brings a new file", () => {
      const found = Object.entries(K14_ACTION_DEFINITIONS).flatMap(([id, action]) => Object.values(action.operations)
        .filter((operation) => operation.backend_routes.some((route) => ROUTES.includes(`${route.method} ${route.normalized_path_template}`))).map((operation) => `${id}:${operation.operation}`));
      expect(found.filter((key) => key !== "cai.finance.41.receipt_upload:upload").sort()).toEqual(Object.keys(WAYS).sort());
    });

    /** The write of the way, refused by the service over HTTP. */
    async function refusedBy(key: string, input: Row, detail: string) {
      const action = key.split(":")[0] as K14ActionId;
      const { client: reads } = service();
      const own: Record<string, JsonValue> = {
        [`/investment-plans/${investmentId}`]: { plan: { id: investmentId, club_id: clubId } }, [`/investment-plans/${investmentId}/loan-details`]: [{ id: detailId, funding_source_id: eventId }],
        [`/clubs/${clubId}/finance-plans/by-id/${planId}/positions`]: [], [`/loan-details/${detailId}/schedule`]: { loan_detail_id: detailId, rows: [] },
      };
      let sent = 0;
      const http = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, {
        fetch: async (url, init) => {
          const path = new URL(String(url)).pathname.replace(/^\/finance/u, "");
          if ((init?.method ?? "GET") === "GET") return Response.json(own[path] ?? await reads.request({ method: "GET", service: "finance", path, context: context() }));
          sent += 1;
          return new Response(JSON.stringify({ detail }), { status: 409, headers: { "Content-Type": "application/json" } });
        },
      });
      const set = toolSet(http);
      const send = (over: Row = {}) => set.execute({ action_id: action, input: { club_id: clubId, ...input, ...over }, context: context(), capability_snapshot: treasurer });
      const critical = K14_ACTION_DEFINITIONS[action].operations[key.split(":")[1]!]!.execution_gate === "confirmation";
      const shown = critical ? ((await send()).result as unknown as { preview: Preview }).preview : null;
      const error = await failure(send(shown === null ? {} : { confirmation: { preview_id: shown.preview_id, confirmation_token: shown.confirmation_token } }));
      expect(sent).toBe(1);
      return publicToolError(context(), "https://mcp.comvenio.app", error, "write", action).structuredContent as Record<string, unknown>;
    }

    for (const [key, input] of Object.entries(WAYS)) {
      test(`${key}: claim_receipt_overbooked`, async () => {
        const answer = await refusedBy(key, input, `claim_receipt_overbooked: The receipt belongs to an expense claim approved with 4711 cents, 815 of them are booked — reverse that entry first ${memberId}`);
        expect(answer).toMatchObject({ code: "CONFLICT", detail: "claim_receipt_overbooked", cause: "" });
        // Whatever is open of the claim, and "nothing changed" too: some ways change an entry.
        const german = "Es wurde nichts gebucht und nichts geändert. Der Beleg gehört zu einer Auslage: Jede Ausgabe mit diesem Beleg zählt als ihre Auszahlung, und dieser Betrag ist höher als das, was von der Auslage noch offen ist. "
          + "Gehört die Ausgabe nicht zur Auslage, braucht sie ihren eigenen Beleg. Ist eine vorhandene Auszahlung falsch, zuerst sie mit reverse stornieren und die Auslage dann mit expense_claim_settle neu erstatten.";
        expect(answer.message).toBe(german);
        for (const inner of ["4711", "815", memberId, "reverse that entry"]) expect(JSON.stringify(answer)).not.toContain(inner);
        // The CLI in both languages.
        expect(toPublicError(new ConnectorClientError("x", answer), { lang: "de" }).message).toBe(german);
        expect(toPublicError(new ConnectorClientError("x", answer), { lang: "en" }).message).toStartWith("Nothing was booked and nothing was changed. The receipt belongs to an expense claim: every expense with this receipt counts as its payout, and this amount is higher than what is still open of the claim.");
      });

      // § 3: the receipt waits in the inbox, of a claim before its payout or open again.
      test(`${key}: receipt_scan_open`, async () => {
        const answer = await refusedBy(key, input, "receipt_scan_open: This file waits in the receipt inbox — assign it there");
        expect(answer).toMatchObject({ code: "CONFLICT", detail: "receipt_scan_open", cause: "" });
        expect(answer.message).toBe("Es wurde nichts gebucht und nichts geändert. Dieser Beleg liegt im Belegeingang, ist keiner Buchung zugeordnet und wird nur von dort zugeordnet: eine Auslage mit receipt_approve_claim anerkennen und mit expense_claim_settle erstatten, einen Beleg des Vereins mit receipt_book buchen. Steht die Buchung schon im Journal, den Beleg mit receipt_attach an sie hängen. Ein abgelehnter Beleg lässt sich nicht mehr zuordnen: Die Datei neu hochladen und die neue Datei verwenden.");
        expect(toPublicError(new ConnectorClientError("x", answer), { lang: "en" }).message).toStartWith("Nothing was booked and nothing was changed. This receipt lies in the receipt inbox, is assigned to no entry and is assigned only from there:");
      });
    }
  });

  const suspect = (over: Row = {}): Row => ({ id: suspectId, journal_number: 17, booking_date: "2026-06-01", amount_cents: 4500, description: "Auslage: Getränke Maifest", attachable: true, ...over });
  // As the service writes it: JSON behind the code (claim_payouts.refuse_unassigned, receipt-capture v1.1 § 4).
  const maybePaid = (entries: JsonValue, open: JsonValue = 4500) => `claim_maybe_paid: ${JSON.stringify({ open_amount_cents: open, entries })}`;

  test("claim_maybe_paid names the entries to the person, on the payout and on an entry by hand", async () => {
    const byHand: Row = { operation: "entry_create", position_id: positionId, data: { description: "Getränke", expense_cents: 3500, booking_date: today, receipt_file_id: entryId } };
    const direct: Row = { position_id: positionId, description: "Getränke", expense_cents: 3500, booking_date: today, receipt_file_id: entryId };
    // Longer than the 300 characters of the client's line.
    const text = maybePaid([suspect(), suspect({ id: suspect2Id, journal_number: 21, amount_cents: 9900, description: "Getränke für das Maifest, Rechnung vom Getränkemarkt am Bahnhof", attachable: false })]);
    expect(text.length).toBeGreaterThan(300);
    for (const [input, action] of [[settle(), ENTRY], [byHand, ENTRY], [direct, "cai.finance.16.entry_create"]] as const) {
      const answer = await refusal(input, 409, text, action);
      expect(answer.detail).toBe("claim_maybe_paid");
      expect(answer.notes).toEqual([
        "Es wurde nichts gebucht. Offen sind von der Auslage noch 45,00 €.",
        `Vielleicht hat eine dieser Buchungen die Auslage schon bezahlt: Nr. 17 vom 01.06.2026 über 45,00 € „Auslage: Getränke Maifest“ (entry_id ${suspectId}); Nr. 21 vom 01.06.2026 über 99,00 € „Getränke für das Maifest, Rechnung vom …“ (entry_id ${suspect2Id}, nicht anhängbar).`,
        "Nicht anhängbar heißt: mehr als offen ist, oder nicht auf einer Kasse oder einem Bankkonto gebucht. War sie doch die Auszahlung, zuerst den anerkannten Betrag mit receipt_approve_claim berichtigen oder die Buchung stornieren.",
      ]);
      expect(answer.message).toContain("entscheidet ein Mensch, nie ein Assistent");
    }
  });

  test("claim_maybe_paid: what must not leave stays out; an open amount that cannot be read is left out, not computed", async () => {
    for (const open of [null, -1, "4500", 45.5]) {
      const answer = await refusal(settle(), 409, maybePaid([suspect({ description: `An ${IBAN}` })], open));
      expect(answer.notes, String(open)).toEqual([
        "Es wurde nichts gebucht.",
        `Vielleicht hat diese Buchung die Auslage schon bezahlt: Nr. 17 vom 01.06.2026 über 45,00 € (entry_id ${suspectId}).`,
      ]);
    }
  });

  test("claim_maybe_paid names at least fifty entries, says how to get the rest, and the CLI shows it all", async () => {
    const id = (index: number) => `ab000001-0000-4000-8000-${String(index).padStart(12, "0")}`;
    for (const count of [12, 50, 60, 1_000]) {
      const answer = await refusal(settle(), 409, maybePaid(Array.from({ length: count }, (_, index) => suspect({ attachable: false, id: id(index), journal_number: 1000 + index }))));
      for (const note of answer.notes!) expect(note.length).toBeLessThanOrEqual(400);
      const words = answer.notes!.join(" ");
      for (let index = 0; index < Math.min(count, 50); index += 1) expect(words, `${count}/${index}`).toContain(`Nr. ${1000 + index} vom 01.06.2026 über 45,00 €`);
      const named = words.match(/entry_id/gu)!.length;
      expect(named).toBeGreaterThanOrEqual(Math.min(count, 50));
      if (named === count) expect(words).not.toContain("weitere Buchungen");
      else expect(words).toContain(`${count - named} weitere Buchungen passen nicht in diese Meldung: Der nächste Versuch nennt sie, wenn alle bisher genannten in not_paid_by stehen.`);
      expect(words).toContain("Nicht anhängbar heißt");
      const cli = toPublicError(new ConnectorClientError("x", answer as unknown as Record<string, unknown>), { lang: "de" });
      expect(cli.notes, String(count)).toEqual(answer.notes!);
    }
  });

  test("claim_maybe_paid in another form keeps the sentence and leaks nothing", async () => {
    for (const text of ["claim_maybe_paid: {broken", maybePaid([]), maybePaid([{ id: "x", description: memberId }]), maybePaid(memberId)]) {
      const answer = await refusal(settle(), 409, text);
      expect([answer.detail, answer.notes!.length], text).toEqual(["claim_maybe_paid", 2]);
      expect(JSON.stringify(answer), text).not.toContain(memberId);
    }
  });

  test("a reversed entry pays no claim: attaching says to choose another one", async () => {
    const attach: Row = { operation: "receipt_attach", scan_id: scanId, data: { entry_id: suspectId } };
    const answer = await refusal(attach, 409, "entry_already_reversed: The entry is reversed — it pays no claim");
    expect(answer).toMatchObject({ code: "CONFLICT", detail: "entry_already_reversed" });
    expect(answer.cause).toBe("Der Beleg wurde nicht angehängt. Die Buchung ist storniert, das Geld kam also zurück: Sie bezahlt keine Auslage. Eine andere Buchung wählen oder die Auslage mit expense_claim_settle erstatten.");
  });

  test("a stuck assignment: each step names the way that helps there", async () => {
    const attach: Row = { operation: "receipt_attach", scan_id: scanId, data: { entry_id: suspectId } };
    const cause = async (input: Row) => (await refusal(input, 409, `receipt_action_pending: {"actor": "${memberId}"}`)).cause;
    // The payout is resumed only with the day and the account of the first attempt, whatever day it is.
    const payoutCause = await cause(settle());
    expect(payoutCause).toContain("auch an einem späteren Tag: seinen Tag (settled_on) und sein Geldkonto (money_account_id) ausdrücklich angeben, die übrigen unverändert lassen.");
    expect(payoutCause).toContain("beleg-show <beleg-id>“ unter pending_action.");
    const approval = await cause(approve());
    expect(approval).toContain("zuerst den begonnenen Schritt zu Ende führen");
    const attachment = visible(refusedLater(attach)).cause;
    expect(attachment).toContain("mit derselben Buchung (entry_id) erneut versuchen");
    for (const words of [approval, attachment, await cause(analyze)]) expect(words).not.toMatch(/denselben Angaben|settled_on/u);
    const unknown = renderPublicError({ code: "OUTCOME_UNKNOWN", lang: "de", reason: "expense_claim_settle_unknown" }).cause!;
    for (const words of ["settled_on", "money_account_id", "pending_action"]) expect(unknown).toContain(words);
    const english = renderPublicError({ code: "OUTCOME_UNKNOWN", lang: "en", reason: "expense_claim_settle_unknown" }).cause!;
    for (const words of ["settled_on", "money_account_id", "pending_action"]) expect(english).toContain(words);
  });
  const refusedLater = (input: Row): Error => {
    const error = createConnectorError({ code: "CONFLICT", message: "x", detail: "receipt_action_pending", request_id: context().request_id, retryable: false });
    noteClaimRefusal(`${ENTRY}:${String(input.operation)}`, error);
    return error;
  };

  test("the sentences say what the service does: every unassigned expense, a rejected receipt, no second person", () => {
    const words = (reason: string, lang: "de" | "en") => renderPublicError({ code: "CONFLICT", lang, reason }).message;
    // claim_payouts.refuse_unassigned names every one, whatever its amount or text.
    expect(words("claim_maybe_paid", "de")).toContain("Genannt wird jede davon, auch wenn Betrag oder Text nicht passen.");
    expect(words("claim_maybe_paid", "de")).not.toContain("passende Ausgabe");
    expect(words("claim_maybe_paid", "en")).toContain("Every one of them is named, even if its amount or text does not fit.");
    expect(words("claim_maybe_paid", "en")).not.toContain("matching expense");
    // receipts.refuse_open_scan: every state but ATTACHED and BOOKED, so a rejected receipt too.
    expect(words("receipt_scan_open", "de")).toContain("Ein abgelehnter Beleg lässt sich nicht mehr zuordnen: Die Datei neu hochladen");
    expect(words("receipt_scan_open", "en")).toContain("A rejected receipt cannot be assigned any more: upload the file again");
    // receipt-capture v1 § 3: SELF_APPROVAL_ALLOWED, own_submission is never sent.
    expect(CLAIM_REFUSAL_CODES).not.toContain("own_submission");
  });

  test("no sentence without a route, every code reviewed", () => {
    const named = new Set([...SETTLE, ...APPROVE, ...ANALYZE].map(([, code]) => code));
    expect([...CLAIM_REFUSAL_CODES].sort()).toEqual([...named].sort());
    for (const code of named) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
  });

  test("a 404 without a code (position gone) and finance_locked (423)", async () => {
    expect((await refusal(settle(), 404, "Budget position not found")).cause).toBe("Es wurde nichts gebucht. Den Beleg, die Auslage oder die Position gibt es im Verein nicht, oder das vereinsweite Recht „Finanzen verwalten“ fehlt.");
    expect((await refusal(settle(), 423, "finance_locked")).detail).toBe("finance_locked");
  });

  test("the third analysis (429) names the limit instead of asking to wait", async () => {
    const answer = await refusal(analyze, 429, "analysis_limit_reached: At most 3 analyses per receipt");
    const limit = createConnectorError({ code: "RATE_LIMITED", message: "limit", detail: "analysis_limit_reached", request_id: context().request_id, retryable: true });
    // The text names the code too, as docs/fehlerbilder.md is searched by it.
    expect(JSON.stringify(publicToolError(context(), "https://mcp.comvenio.app", limit, "write", ENTRY).content)).toContain("Grund: analysis_limit_reached");
    expect(answer).toMatchObject({ code: "RATE_LIMITED", detail: "analysis_limit_reached" });
    expect(answer.message).toContain("schon dreimal ausgewertet");
  });
});
