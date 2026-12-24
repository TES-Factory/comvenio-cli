import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, type ComvenioApiClient, type ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { CLAIM_REFUSAL_CODES } from "../src/tools/finance/expense-claims.ts";
import { createK14ToolSet, FinanceConfirmationPolicy, HUB_ACTION_DEFINITIONS, HUB_ACTION_SCHEMAS } from "../src/tools/finance/index.ts";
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
// No real account: the check digits do not fit.
const IBAN = "DE00123456789012345678";

const context = (department_id: string | null = null): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic", subject_id: actorId,
  oauth_grant_id: "88888888-8888-4888-8888-888888888888", club_id: clubId, department_id,
  scopes: ["finance.read", "finance.write"], capability_version: "test-1", locale: "de-DE", timezone: "Europe/Berlin",
});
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
const approvedClaim = (over: Row = {}): Row => claim({ status: "APPROVED", approved_amount_cents: 123450, budget_position_id: positionId, approved_at: "2026-05-03T00:00:00Z", ...over });
const scan = (over: Row = {}): Row => ({
  id: scanId, club_id: clubId, file_id: entryId, kind: "EXPENSE_CLAIM", status: "PENDING_REVIEW", submitted_by: memberId, file_sha256: "ab", ocr_result: { total_cents: 1 },
  suggestion: { position_id: positionId }, analysis_attempts: 1, expense_record_id: claimId, event_id: null, event_title: null, claim: claim(), ...over,
});
const position = (over: Row = {}): Row => ({ id: positionId, club_id: clubId, finance_plan_id: planId, department_id: null, name: "Maifest", ...over });
const plan = (over: Row = {}): Row => ({ id: planId, club_id: clubId, year: thisYear, status: "ACTIVE", department_id: null, period_start: `${thisYear}-01-01`, period_end: `${thisYear}-12-31`, ...over });
const cash = (over: Row = {}): Row => ({ id: cashId, club_id: clubId, name: "Hauptkasse", kind: "CASH", iban_last4: null, is_default: true, archived_at: null, department_id: null, ...over });
const bank = (over: Row = {}): Row => ({ id: bankId, club_id: clubId, name: "Girokonto", kind: "BANK", iban_last4: "4321", is_default: true, archived_at: null, department_id: null, ...over });

interface State { scan: Row; claim: Row; position: Row; plans: Row[]; accounts: Row[]; post: (request: ComvenioApiRequest) => JsonValue }
function service(over: Partial<State> = {}) {
  const state: State = {
    scan: scan(), claim: approvedClaim(), position: position(), plans: [plan()], accounts: [cash(), bank()],
    post: (request) => request.path.endsWith("/settle")
      ? approvedClaim({ status: "PAID", iban: "…5678", account_holder: "Test Person", settlement_method: "CASH", money_account_id: cashId, booking_entry_id: entryId, settled_at: "2026-12-24T10:00:00Z" })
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
async function previewOf(set: Set, input: Row): Promise<Preview> {
  const shown = await call(set, input);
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
    expect(parse(settle({ money_account_id: cashId, settled_on: "2026-12-24", budget_position_id: positionId, note: "Quittung liegt bei" }))).toBe(true);
    // The settle route drops an unknown field without a word; here it is refused.
    for (const wrong of [{ account_id: cashId }, { data: {} }, { settlement_method: "PAYPAL" }, { settled_on: "2026-02-31" }, { settled_on: "24.12.2026" }, { note: "x".repeat(501) }, { department_id: cashId }] as Row[]) expect(parse(settle(wrong)), JSON.stringify(wrong)).toBe(false);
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
      + "Im Journal entsteht noch nichts und es fließt kein Geld: Gebucht wird erst beim Erstatten (expense_claim_settle). "
      + "Danach lässt sich die Auslage nicht mehr ablehnen oder zurückziehen. Das Mitglied erhält einen Hinweis.",
    );
    expect(shown.effects.find((effect) => effect.type === "expense_claim_approve")).toMatchObject({ claim_id: claimId, claimed_cents: 123450, approved_cents: 123450, position_id: positionId, books_entry: false });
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
    expect(less.safe_summary).toContain("Es wird weniger anerkannt als eingereicht; das Mitglied liest die Begründung.");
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

describe("expense_claim_settle", () => {
  test("the preview names amount, claim, account, day and the journal; what it resolved is sent explicitly", async () => {
    const { client, posts } = service();
    const set = toolSet(client);
    const shown = await previewOf(set, settle());
    expect(shown.safe_summary).toBe(
      `Auslage „Getränke Maifest“ erstatten: 1.234,50 € bar am ${german(today)}, Kasse „Hauptkasse“. `
      + "Comvenio zahlt nichts aus, es verbucht die Auszahlung nur: Das Geld muss selbst übergeben oder überwiesen werden. "
      + `Im Journal entsteht eine Ausgabe über 1.234,50 € auf Position „Maifest“ (Haushaltsplan ${thisYear}) mit eigener Journalnummer; sie wartet dort auf die Freigabe. `
      + "Der Beleg gehört danach fest zu dieser Buchung und die Auslage ist erledigt. Das lässt sich nicht zurücknehmen; ein Storno der Buchung öffnet die Auslage nicht wieder. "
      + "Das Mitglied erhält einen Hinweis.",
    );
    expect(shown.subject).toBe(claimId);
    expect(shown.effects.find((effect) => effect.type === "expense_claim_settle")).toMatchObject({ claim_id: claimId, amount_cents: 123450, money_account_id: cashId, settled_on: today, position_id: positionId, books_entry: true, moves_money: false });
    expect(posts()).toHaveLength(0);
    const done = await call(set, confirmed(settle(), shown));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]).toMatchObject({ path: `/expense-claims/${claimId}/settle`, redirect: "manual", body: { settlement_method: "CASH", money_account_id: cashId, settled_on: today, budget_position_id: positionId } });
    expect(done.result).toEqual({
      claim_id: claimId, club_id: clubId, status: "PAID", title: "Getränke Maifest", amount_cents: 123450, approved_amount_cents: 123450, settlement_method: "CASH",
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

  test("the account: by its kind, the only default, else it must be named", async () => {
    const chosen = async (accounts: Row[], input: Row, over: Row = {}) => {
      const { client } = service({ accounts, claim: approvedClaim({ iban: IBAN, ...over }) });
      return (await previewOf(toolSet(client), input)).effects.find((effect) => effect.type === "expense_claim_settle")!.money_account_id;
    };
    const second = cash({ id: entryId, name: "Jugendkasse", is_default: false });
    expect(await chosen([cash(), bank()], settle({ settlement_method: "TRANSFER" }))).toBe(bankId);
    expect(await chosen([second, cash()], settle())).toBe(cashId);
    expect(await chosen([second, cash()], settle({ money_account_id: entryId }))).toBe(entryId);
    expect(await chosen([cash(), bank()], settle({ settlement_method: "OTHER", money_account_id: bankId }))).toBe(bankId);
    const cases: [Row[], Row, string][] = [
      // A default stands per department: two of them are no choice.
      [[cash(), cash({ id: entryId, department_id: eventId })], settle(), "money_account_required"],
      [[bank()], settle(), "account_method_mismatch"],
      [[cash({ archived_at: "2026-01-01T00:00:00Z" })], settle(), "account_method_mismatch"],
      [[cash(), bank()], settle({ money_account_id: bankId }), "account_method_mismatch"],
      [[cash(), bank()], settle({ settlement_method: "OTHER" }), "account_method_mismatch"],
    ];
    for (const [accounts, input, code] of cases) {
      const { client, posts } = service({ accounts });
      expect((await failure(call(toolSet(client), input))).detail, JSON.stringify(input)).toBe(code);
      expect(posts()).toHaveLength(0);
    }
  });

  test("what the service would refuse gets no confirmation, with the service's code", async () => {
    const cases: [Partial<State>, Row, string][] = [
      [{ claim: claim() }, settle(), "claim_not_approved"],
      [{ claim: approvedClaim({ status: "PAID" }) }, settle(), "claim_not_approved"],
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
      (state) => { state.position.name = "Sommerfest"; },
      (state) => { state.accounts = [cash({ is_default: false }), cash({ id: entryId, name: "Jugendkasse" })]; },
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
    [409, "claim_not_approved"], [409, "claim_missing"], [409, "own_submission"], [409, "bank_details_required"], [409, "plan_closed"],
    [409, "receipt_scan_processed"], [409, "receipt_action_pending"], [409, "receipt_plan_fixed"], [409, "receipt_move_refused"], [409, "receipt_checksum_mismatch"],
    [409, "flow_node_changed"], [409, "journal_number_conflict"], [409, "transit_position_fixed"],
    [422, "correction_position_fixed"], [422, "position_required"], [422, "position_other_club"], [422, "position_not_in_period"], [422, "booking_date_in_future"],
    [422, "booking_date_outside_period"], [422, "account_method_mismatch"], [422, "money_account_required"], [422, "money_account_invalid"], [422, "money_account_archived"],
    [422, "money_account_not_granted"], [422, "money_account_other_department"], [422, "money_account_kept_elsewhere"], [422, "booking_before_opening"],
    [422, "period_reported"], [422, "payment_day_in_closed_period"], [422, "cash_negative"], [422, "receipt_file_invalid"],
  ];
  const APPROVE: [number, string][] = [
    [404, "receipt_scan_not_found"], [409, "receipt_scan_kind"], [409, "receipt_scan_processed"], [409, "own_submission"], [409, "receipt_action_pending"], [409, "receipt_plan_fixed"],
    [409, "claim_missing"], [409, "claim_not_submitted"], [409, "plan_closed"], [409, "event_in_other_plan"], [409, "presale_plan_mismatch"],
    [422, "position_conflict"], [422, "position_required"], [422, "position_other_club"], [422, "event_required"], [422, "event_not_found"], [422, "plan_not_found"],
    [422, "amount_invalid"], [422, "note_required"],
  ];
  const ANALYZE: [number, string][] = [[404, "receipt_scan_not_found"], [409, "receipt_scan_processed"], [409, "receipt_action_pending"]];
  const PUBLIC: Record<number, string> = { 403: "PERMISSION_DENIED", 404: "NOT_FOUND", 409: "CONFLICT", 413: "VALIDATION_FAILED", 422: "VALIDATION_FAILED" };

  /** The service over HTTP: reads answer, the POST refuses with the code and a text that must not leave. */
  async function refusal(input: Row, status: number, detail: string) {
    const { client: reads } = service();
    const http = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, {
      fetch: async (url, init) => {
        const path = new URL(String(url)).pathname.replace(/^\/finance/u, "");
        if ((init?.method ?? "GET") === "POST") return new Response(JSON.stringify({ detail }), { status, headers: { "Content-Type": "application/json" } });
        return Response.json(await reads.request({ method: "GET", service: "finance", path, context: context() }));
      },
    });
    const set = toolSet(http);
    const critical = input.operation !== "receipt_analyze";
    return visible(await failure(call(set, critical ? confirmed(input, await previewOf(set, input)) : input)));
  }

  for (const [input, codes, prefix] of [
    [settle(), SETTLE, "Es wurde nichts gebucht. "], [approve(), APPROVE, "Die Auslage wurde nicht anerkannt. "], [analyze, ANALYZE, "Es wurde keine Auswertung gestartet. "],
  ] as const) {
    test(`${String(input.operation)}: ${codes.length} refusals`, async () => {
      for (const [status, code] of codes) {
        const answer = await refusal(input, status, `${code}: text of the service ${memberId}`);
        expect(answer.code, code).toBe(PUBLIC[status]!);
        expect(answer.cause, code).toStartWith(prefix);
        expect(answer.cause.length, code).toBeGreaterThan(prefix.length + 20);
        expect(answer.notes, code).toHaveLength(2);
        // A 403 and a 404 name no code, as everywhere in the connector.
        if (status !== 403 && status !== 404) expect(answer.detail, code).toBe(code);
        expect(JSON.stringify(answer), code).not.toContain("text of the service");
        expect(JSON.stringify(answer), code).not.toContain(memberId);
      }
    });
  }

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
