import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createK14ToolSet, FinanceConfirmationPolicy, HUB_ACTION_DEFINITIONS, HUB_ACTION_SCHEMAS } from "../src/tools/finance/index.ts";
import type { K14ActionId } from "../src/tools/finance/types.ts";

// Contract finance-opening-correction v1 (Fassung 3) § 8 and § 10 no. 5 (party comvenio-cli): the
// system position (§ 3) and the correction of a fixed opening balance (§ 2) at
// cai.finance.24.money_account. The preview reads the service's preview route; the confirmation
// sends the three expected values of that preview and an Idempotency-Key made per preview.

const MONEY: K14ActionId = "cai.finance.24.money_account";
// Test identifiers, not real ones.
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const actorId = "44444444-4444-4444-8444-444444444444";
const planId = "55555555-5555-4555-8555-555555555555";
const accountId = "99999999-9999-4999-8999-999999999999";
const successorId = "abababab-abab-4bab-8bab-abababababab";
const entryId = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
const fileId = "efefefef-efef-4fef-8fef-efefefefefef";
const positionId = "a1111111-1111-4111-8111-111111111111";

const BASE = `/clubs/${clubId}/finance-plans/by-id/${planId}`;
const POST_PATH = `${BASE}/money-accounts/${accountId}/opening-corrections`;
const PREVIEW_PATH = `${POST_PATH}/preview`;
const POSITION_PATH = `${BASE}/opening-corrections/position`;

const context = (department_id: string | null = null): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777",
  surface: "mcp",
  provider: "anthropic",
  subject_id: actorId,
  oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: clubId,
  department_id,
  scopes: ["finance.read", "finance.write"],
  capability_version: "test-1",
  locale: "de-DE",
  timezone: "Europe/Berlin",
});
const snapshot = (permissions: Record<string, boolean>): CapabilitySnapshot => ({
  member_id: actorId,
  subject_id: actorId,
  club_id: clubId,
  department_ids: [],
  permissions,
  sources: [],
  capability_version: "test-1",
  generated_at: "2026-12-21T00:00:00Z",
  observed_at: "2026-12-21T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
});
const treasurer = snapshot({ manage_finances: true });
const auditor = snapshot({ view_finances: true });
// The idempotency key of the CLI call, as the write coordinator of the runtime names it.
const CLI_KEY = "f3000001-0000-4000-8000-000000000001";
const allowWrites = { async execute(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); }, idempotency_key: () => CLI_KEY };

const REASON = "Anfangsbestand 2.500,00 € erfasst, Kontoauszug vom 01.01.2023 zeigt 1.500,00 €.";
const data = (extra: Record<string, JsonValue> = {}): Record<string, JsonValue> => ({
  amount_cents: -100000, booking_date: "2023-01-01", evidence_kind: "BANK_STATEMENT", reason: REASON,
  receipt_file_id: fileId, found_on: "2026-12-21", confirm_opening_error: true, ...extra,
});
const correctionInput = (extra: Record<string, JsonValue> = {}) => ({ operation: "opening_correction", plan_id: planId, account_id: accountId, data: data(extra) });

// The answer of GET …/opening-corrections/preview (OpeningCorrectionPreview of the service).
const preview = (over: Record<string, JsonValue> = {}): JsonValue => ({
  plan_id: planId, money_account_id: accountId, money_account_name: "Girokonto",
  opening_input_cents: 250000, opening_date: "2023-01-01", derivation_state: "INPUT",
  corrections_cents: 0, amount_cents: -100000, end_balance_cents: 250000, end_balance_after_cents: 150000,
  ledger_version: 7, earliest_booking_date: "2023-01-01",
  successor_checks: [{ plan_id: successorId, gap_cents_before: 100000, gap_cents_after: 0, opening_date_ok: true }],
  refusals: [], recommended: true,
  purpose_note: "Eine Bestandskorrektur berichtigt nur einen falsch erfassten Anfangsbestand. Fehlt eine Einnahme oder Ausgabe des Jahres, wird sie als Buchung auf ihre Position nachgeholt, nicht als Bestandskorrektur.",
  tax_note: "Wurde für ein betroffenes Jahr schon eine Steuererklärung oder ein Mittelverwendungsnachweis abgegeben: … § 153 Abs. 1 AO … § 63 Abs. 3 AO …",
  notes: ["Eine Bestandskorrektur berichtigt nur einen falsch erfassten Anfangsbestand."],
  ...over,
});
// The answer 201 of POST …/opening-corrections (OpeningCorrectionRead).
const booked: JsonValue = {
  entry_id: entryId, journal_number: 21, money_account_id: accountId, amount_cents: -100000, booking_date: "2023-01-01",
  opening_input_cents: 250000, corrections_cents: -100000, end_balance_cents: 150000, receipt_state: "RECEIPT",
  successor_checks: [{ plan_id: successorId, gap_cents_before: 100000, gap_cents_after: 0, opening_date_ok: true }],
};

function service(answers: { preview?: () => JsonValue; post?: (request: ComvenioApiRequest) => JsonValue } = {}) {
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(structuredClone({ ...request, context: undefined }) as unknown as ComvenioApiRequest);
      if (request.method === "GET" && request.path === PREVIEW_PATH) {
        const amount = Number((request.query as Record<string, string>).amount_cents);
        return (answers.preview ?? (() => preview({ amount_cents: amount, end_balance_after_cents: 250000 + amount })))() as T;
      }
      if (request.method === "POST" && request.path === POST_PATH) return (answers.post ?? (() => booked))(request) as T;
      if (request.method === "POST" && request.path === POSITION_PATH) return { position_id: positionId, created: true } as JsonValue as T;
      throw new Error(`unexpected ${request.method} ${request.path}`);
    },
  };
  return { calls, client };
}
function toolSet(client: ComvenioApiClient, confirmation = new FinanceConfirmationPolicy()) {
  return createK14ToolSet({ client, write_safety: allowWrites, confirmation });
}
const call = (set: ReturnType<typeof toolSet>, input: Record<string, JsonValue>, capability_snapshot = treasurer, ctx = context()) =>
  set.execute({ action_id: MONEY, input: { club_id: clubId, ...input }, context: ctx, capability_snapshot });

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}

type PreviewResult = { status: string; result: { confirmation_required: true; preview: { preview_id: string; confirmation_token: string; effects: Record<string, JsonValue>[]; safe_summary?: string } } };
async function previewOf(set: ReturnType<typeof toolSet>, extra: Record<string, JsonValue> = {}) {
  const shown = await call(set, correctionInput(extra)) as unknown as PreviewResult;
  expect(shown.status).toBe("confirmation_required");
  return shown.result.preview;
}

describe("finance-opening-correction v1 § 8: operations, routes, scope", () => {
  const operation = (op: string) => HUB_ACTION_DEFINITIONS[MONEY]!.operations[op]!;
  const routes = (op: string) => operation(op).backend_routes.map((route) => `${route.method} ${route.normalized_path_template}`);

  test("opening_correction_position (§ 3): POST of the service, risk write, scope finance.write", () => {
    expect(routes("opening_correction_position")).toEqual(["POST /clubs/{club_id}/finance-plans/by-id/{plan_id}/opening-corrections/position"]);
    expect(operation("opening_correction_position").risk_class).toBe("reversible_write");
    expect(operation("opening_correction_position").execution_gate).toBe("write_safety");
    expect(operation("opening_correction_position").required_scopes).toEqual(["finance.write"]);
    // § 2/§ 3: only the club level corrects, never a department (§ 9).
    expect(operation("opening_correction_position").permission_policy.department_scope).toBe("forbidden");
  });

  test("opening_correction (§ 2): reads the preview route, then the POST; critical with confirmation, scope finance.write", () => {
    expect(routes("opening_correction")).toEqual([
      "GET /clubs/{club_id}/finance-plans/by-id/{plan_id}/money-accounts/{account_id}/opening-corrections/preview",
      "POST /clubs/{club_id}/finance-plans/by-id/{plan_id}/money-accounts/{account_id}/opening-corrections",
    ]);
    expect(operation("opening_correction").risk_class).toBe("critical_write");
    expect(operation("opening_correction").execution_gate).toBe("confirmation");
    expect(operation("opening_correction").required_scopes).toEqual(["finance.write"]);
    expect(operation("opening_correction").permission_policy.department_scope).toBe("forbidden");
  });
});

describe("finance-opening-correction v1 § 8: input schema", () => {
  const schema = HUB_ACTION_SCHEMAS[MONEY]!.input;
  const parse = (input: Record<string, JsonValue>) => schema.safeParse({ club_id: clubId, ...input }).success;

  test("the fields of § 2 without the expected values; the connector fills those from the preview", () => {
    expect(parse(correctionInput())).toBe(true);
    expect(parse(correctionInput({ receipt_file_id: null, evidence_kind: "OTHER" }))).toBe(true);
    for (const kind of ["BANK_STATEMENT", "CASH_COUNT", "PRIOR_CLOSING", "OTHER"]) expect(parse(correctionInput({ evidence_kind: kind })), kind).toBe(true);
    // extra=forbid like the service; the expected values are never typed by the caller.
    expect(parse(correctionInput({ expected_corrections_cents: 0 }))).toBe(false);
    expect(parse(correctionInput({ expected_ledger_version: 7 }))).toBe(false);
    expect(parse(correctionInput({ unknown: 1 }))).toBe(false);
    expect(parse(correctionInput({ evidence_kind: "RECEIPT" }))).toBe(false);
    expect(parse(correctionInput({ amount_cents: 1.5 }))).toBe(false);
    expect(parse(correctionInput({ booking_date: "01.01.2023" }))).toBe(false);
    expect(parse(correctionInput({ found_on: "2023-02-30" }))).toBe(false);
    // A department never corrects (§ 9): club-wide input without department_id.
    expect(parse({ ...correctionInput(), department_id: "12121212-1212-4212-8212-121212121212" })).toBe(false);
    expect(parse({ operation: "opening_correction_position", plan_id: planId })).toBe(true);
    expect(parse({ operation: "opening_correction_position", plan_id: "x" })).toBe(false);
  });

  test("the rules of the service stay with the service: amount 0, short reason and a missing receipt reach it", () => {
    // Its codes (correction_amount_invalid, reason_required, receipt_required, opening_error_not_confirmed) pass unchanged.
    expect(parse(correctionInput({ amount_cents: 0 }))).toBe(true);
    expect(parse(correctionInput({ reason: "kurz" }))).toBe(true);
    expect(parse(correctionInput({ receipt_file_id: null }))).toBe(true);
    expect(parse(correctionInput({ confirm_opening_error: false }))).toBe(true);
  });
});

describe("finance-opening-correction v1 § 8: the system position", () => {
  test("POST without body; the answer passes", async () => {
    const { calls, client } = service();
    const result = await call(toolSet(client), { operation: "opening_correction_position", plan_id: planId });
    expect(result.result).toEqual({ position_id: positionId, created: true });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`POST ${POSITION_PATH}`]);
    expect(calls[0]?.body).toBeUndefined();
  });

  test("a department context or a read right alone never reaches the service", async () => {
    const { calls, client } = service();
    await expect(call(toolSet(client), { operation: "opening_correction_position", plan_id: planId }, auditor)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(call(toolSet(client), { operation: "opening_correction_position", plan_id: planId }, treasurer, context("12121212-1212-4212-8212-121212121212"))).rejects.toBeDefined();
    expect(calls).toHaveLength(0);
  });
});

describe("finance-opening-correction v1 § 8 no. 2: the preview", () => {
  test("reads the preview route with the amount and writes nothing", async () => {
    const { calls, client } = service();
    const shown = await previewOf(toolSet(client));
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${PREVIEW_PATH}`]);
    // The day of the later booking goes along (Gegenlesen PR #475, finding 2).
    expect(calls[0]?.query).toEqual({ amount_cents: "-100000", booking_date: "2023-01-01" });
    const effect = shown.effects.find((row) => row.type === "opening_correction")!;
    expect(effect).toMatchObject({
      money_account_id: accountId, money_account_name: "Girokonto", opening_input_cents: 250000, opening_date: "2023-01-01",
      derivation_state: "INPUT", corrections_cents: 0, amount_cents: -100000, end_balance_cents: 250000, end_balance_after_cents: 150000,
      ledger_version: 7, earliest_booking_date: "2023-01-01", booking_date: "2023-01-01", evidence_kind: "BANK_STATEMENT",
      receipt_attached: true, found_on: "2026-12-21", refusals: [], recommended: true,
      successor_checks: [{ plan_id: successorId, gap_cents_before: 100000, gap_cents_after: 0, opening_date_ok: true }],
    });
    expect(String(effect.purpose_note)).toContain("nicht als Bestandskorrektur");
    expect(String(effect.tax_note)).toContain("§ 153 Abs. 1 AO");
    // The sentence names the figures and the purpose (§ 6 no. 6), within the limit of the view.
    expect(shown.safe_summary).toContain("Girokonto");
    expect(shown.safe_summary).toContain("2.500,00 €");
    expect(shown.safe_summary).toContain("-1.000,00 €");
    expect(shown.safe_summary).toContain("1.500,00 €");
    expect(shown.safe_summary).toContain("2023-01-01");
    expect(shown.safe_summary).toContain("Anfangsbestand");
    expect(shown.safe_summary!.length).toBeLessThanOrEqual(1000);
  });

  test("refusals of the service are named in the preview, the codes unchanged", async () => {
    const { client } = service({ preview: () => preview({ refusals: ["opening_not_fixed"], recommended: false }) });
    const shown = await previewOf(toolSet(client));
    expect(shown.effects.find((row) => row.type === "opening_correction")).toMatchObject({ refusals: ["opening_not_fixed"], recommended: false });
    expect(shown.safe_summary).toContain("opening_not_fixed");
  });

  test("a plan fully covered by approved cash reports is named in the sentence (§ 9)", async () => {
    const { client } = service({ preview: () => preview({ refusals: ["period_reported"], recommended: false, earliest_booking_date: null }) });
    const shown = await previewOf(toolSet(client));
    expect(shown.safe_summary).toContain("dafür hat v1 keinen Weg");
  });

  test("an answer of another account, plan or amount is no preview", async () => {
    const overs: Record<string, JsonValue>[] = [{ money_account_id: successorId }, { plan_id: successorId }, { amount_cents: 5 }, { ledger_version: "7" }, { corrections_cents: null }];
    for (const over of overs) {
      const { calls, client } = service({ preview: () => preview(over) });
      await expect(call(toolSet(client), correctionInput()), JSON.stringify(over)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
      expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
    }
  });
});

describe("finance-opening-correction v1 § 8 no. 3: confirmation with key", () => {
  test("sends the three expected values of the preview and an Idempotency-Key made per preview", async () => {
    const { calls, client } = service();
    const set = toolSet(client);
    const shown = await previewOf(set);
    const done = await call(set, { ...correctionInput(), confirmation: { preview_id: shown.preview_id, confirmation_token: shown.confirmation_token } });
    expect(done.status).toBe("completed");
    expect(done.result).toEqual(booked);
    const post = calls.filter((c) => c.method === "POST");
    expect(post).toHaveLength(1);
    expect(post[0]?.path).toBe(POST_PATH);
    expect(post[0]?.body).toEqual({ ...data(), expected_corrections_cents: 0, expected_end_balance_cents: 250000, expected_ledger_version: 7 });
    expect(post[0]?.idempotency_key).toMatch(/^opening-correction-[0-9a-f]{48}$/u);
    expect(post[0]?.idempotency_key!.length).toBeGreaterThanOrEqual(8);
    expect(post[0]?.idempotency_key!.length).toBeLessThanOrEqual(200);
    // A POST that may have run keeps its key: no redirect is followed.
    expect(post[0]?.redirect).toBe("manual");
  });

  test("the key follows the CLI key of the call, not the preview: a new preview with the same CLI key keeps it", async () => {
    // The real repetition through coordinator and both confirmation layers is checked in
    // finance-opening-correction.integration.test.ts; here only the derivation of the key.
    const { calls, client } = service();
    let cliKey = CLI_KEY;
    const set = createK14ToolSet({ client, write_safety: { ...allowWrites, idempotency_key: () => cliKey }, confirmation: new FinanceConfirmationPolicy() });
    for (const key of [CLI_KEY, CLI_KEY, "f3000001-0000-4000-8000-000000000002"]) {
      cliKey = key;
      const shown = await previewOf(set);
      await call(set, { ...correctionInput(), confirmation: { preview_id: shown.preview_id, confirmation_token: shown.confirmation_token } });
    }
    const keys = calls.filter((c) => c.method === "POST").map((c) => c.idempotency_key);
    expect(keys[0]).toBe(keys[1]!);
    expect(keys[2]).not.toBe(keys[0]!);
  });

  test("without a CLI key nothing is sent", async () => {
    const { calls, client } = service();
    const set = createK14ToolSet({ client, write_safety: { ...allowWrites, idempotency_key: () => null }, confirmation: new FinanceConfirmationPolicy() });
    const shown = await previewOf(set);
    await expect(call(set, { ...correctionInput(), confirmation: { preview_id: shown.preview_id, confirmation_token: shown.confirmation_token } })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  test("ids in capitals from the service are the same ids (UUIDs compared without case)", async () => {
    const plan = "abcdef12-abcd-4bcd-8bcd-abcdefabcdef";
    const account = "fedcba98-fedc-4edc-8edc-fedcbafedcba";
    const client: ComvenioApiClient = {
      timeout_ms: 15_000,
      async request<T extends JsonValue>(): Promise<T> { return preview({ plan_id: plan.toUpperCase(), money_account_id: account.toUpperCase() }) as T; },
    };
    const shown = await call(toolSet(client), { ...correctionInput(), plan_id: plan, account_id: account }) as unknown as PreviewResult;
    expect(shown.status).toBe("confirmation_required");
    expect(shown.result.preview.effects.some((row) => row.type === "opening_correction")).toBe(true);
  });

  test("a sent POST without a readable answer keeps the key: the outcome is unknown, never an error that frees it", async () => {
    const { client } = service({ post: () => { throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "timeout", request_id: context().request_id, retryable: true }); } });
    const set = toolSet(client);
    const shown = await previewOf(set);
    const error = await failure(call(set, { ...correctionInput(), confirmation: { preview_id: shown.preview_id, confirmation_token: shown.confirmation_token } }));
    // isAnswerWithheld: the tool set reports the withheld marker as UPSTREAM_UNAVAILABLE after the write.
    expect(error.code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("a change since the preview refuses before the POST with correction_stale", async () => {
    let version = 7;
    const { calls, client } = service({ preview: () => preview({ ledger_version: version }) });
    const set = toolSet(client);
    const shown = await previewOf(set);
    version = 8;
    const error = await failure(call(set, { ...correctionInput(), confirmation: { preview_id: shown.preview_id, confirmation_token: shown.confirmation_token } }));
    expect(error.code).toBe("CONFLICT");
    expect(error.detail).toBe("correction_stale");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  test("a confirmation for other input is refused, nothing is sent", async () => {
    const { calls, client } = service();
    const set = toolSet(client);
    const shown = await previewOf(set);
    await expect(call(set, { ...correctionInput({ amount_cents: -50000 }), confirmation: { preview_id: shown.preview_id, confirmation_token: shown.confirmation_token } }))
      .rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
});

describe("finance-opening-correction v1 § 8 no. 4: the codes of the service pass unchanged", () => {
  // § 2 with booking_before_opening (the opening date of the account) and the codes of § 4 no. 2 and § 5 no. 1.
  const CODES: [number, string][] = [
    [409, "plan_closed"], [409, "opening_not_fixed"], [409, "correction_stale"], [409, "idempotency_conflict"],
    [409, "period_reported"], [409, "successor_opening_fixed"], [422, "opening_derived"], [422, "opening_missing"],
    [422, "opening_derivable"], [422, "correction_kind_unsupported"], [422, "correction_amount_invalid"],
    [422, "reason_required"], [422, "receipt_required"], [422, "opening_error_not_confirmed"],
    [422, "booking_date_outside_plan"], [422, "cash_negative"], [422, "booking_before_opening"],
  ];

  test("every code of § 2 is a reviewed finance code (also correction_position_fixed and opening_corrected)", () => {
    for (const [, code] of CODES) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
    expect(FINANCE_DETAIL_CODES.has("correction_position_fixed")).toBe(true);
    expect(FINANCE_DETAIL_CODES.has("opening_corrected")).toBe(true);
  });

  test("a refusal of the POST reaches the caller as its code, without the text of the service", async () => {
    for (const [status, code] of CODES) {
      const text = `${code}: Girokonto ${accountId} refused`;
      const http = createComvenioApiClient(
        { gatewayBaseUrl: "https://api.comvenio.app" },
        { fetch: async (url) => String(url).includes("/preview")
          ? new Response(JSON.stringify(preview()), { headers: { "Content-Type": "application/json" } })
          : new Response(JSON.stringify({ detail: text }), { status, headers: { "Content-Type": "application/json" } }) },
      );
      const set = toolSet(http);
      const shown = await previewOf(set);
      const error = await failure(call(set, { ...correctionInput(), confirmation: { preview_id: shown.preview_id, confirmation_token: shown.confirmation_token } }));
      expect(error.code, code).toBe(status === 409 ? "CONFLICT" : "VALIDATION_FAILED");
      const visible = publicToolError(context(), "https://mcp.comvenio.app", error, "write", MONEY);
      expect(visible.structuredContent?.detail, code).toBe(code);
      expect(JSON.stringify(visible), code).not.toContain(accountId);
      expect(JSON.stringify(visible), code).not.toContain("Girokonto");
    }
  });

  test("finance_locked (423) passes as the Datenhoheit code", async () => {
    const http = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async (url) => String(url).includes("/preview")
        ? new Response(JSON.stringify(preview()), { headers: { "Content-Type": "application/json" } })
        : new Response(JSON.stringify({ detail: "finance_locked" }), { status: 423, headers: { "Content-Type": "application/json" } }) },
    );
    const set = toolSet(http);
    const shown = await previewOf(set);
    const error = await failure(call(set, { ...correctionInput(), confirmation: { preview_id: shown.preview_id, confirmation_token: shown.confirmation_token } }));
    const visible = publicToolError(context(), "https://mcp.comvenio.app", error, "write", MONEY);
    expect(JSON.stringify(visible.structuredContent)).toContain("finance_locked");
  });

  test("not_found (404) of the preview and of the system position passes as its code, without the text", async () => {
    const http = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: `not_found: Plan or account ${accountId}` }), { status: 404, headers: { "Content-Type": "application/json" } }) },
    );
    for (const input of [correctionInput(), { operation: "opening_correction_position", plan_id: planId }]) {
      const error = await failure(call(toolSet(http), input));
      expect(error.code).toBe("NOT_FOUND");
      expect(error.detail).toBe("not_found");
      const visible = publicToolError(context(), "https://mcp.comvenio.app", error, "write", MONEY);
      // The code reaches the caller with its reviewed sentence; the service's text stays behind.
      expect(visible.structuredContent).toMatchObject({ code: "NOT_FOUND", error: "not_found", detail: "Nicht gefunden – oder für diese Anmeldung nicht sichtbar." });
      expect(JSON.stringify(visible)).not.toContain(accountId);
    }
  });
});

// Contract finance-opening-correction v2 § 3 and § 6 no. 2: the operation `reconciliation` passes the
// three fields of v2 § 1 and § 1a unchanged — name and value, also negative and null. It has no map
// of its own and runs only through redactFinanceValue; a later filter or map must keep them.
describe("finance-opening-correction v2 § 3: reconciliation passes the three fields", () => {
  const RECONCILIATION_PATH = `${BASE}/money-accounts/reconciliation`;
  const otherAccountId = "b2222222-2222-4222-8222-222222222222";
  const answer: JsonValue = {
    accounts: [
      {
        account: { id: accountId, club_id: clubId, name: "Girokonto", kind: "BANK" },
        plan_only: false, entry_count: 3, opening_date: "2021-01-01",
        opening_balance_cents: 250000, opening_effective_cents: 240000, opening_gap_explained_cents: -10000,
        revenue_cents: 671000, expense_cents: 571000, opening_corrections_cents: -100000,
        computed_balance_cents: 240000, statement_balance_cents: 240000, statement_date: "2021-12-31", difference_cents: 0,
        period_revenue_cents: 671000, period_expense_cents: 571000, period_opening_corrections_cents: -120000,
        period_end_balance_cents: 220000,
      },
      {
        account: { id: otherAccountId, club_id: clubId, name: "Jugendkasse", kind: "CASH" },
        plan_only: true, entry_count: 1, opening_balance_cents: null, revenue_cents: 1000, expense_cents: 0,
        computed_balance_cents: null, period_revenue_cents: null, period_expense_cents: null, period_end_balance_cents: null,
        opening_corrections_cents: 0, period_opening_corrections_cents: null, opening_gap_explained_cents: 0,
      },
    ],
    entries_without_account: { count: 0, revenue_cents: 0, expense_cents: 0 },
    switch_evidence: null,
  };
  const FIELDS = ["opening_corrections_cents", "period_opening_corrections_cents", "opening_gap_explained_cents"] as const;

  for (const [who, capability] of [["treasurer", treasurer], ["auditor", auditor]] as const) {
    test(`name and value pass unchanged (${who})`, async () => {
      const calls: ComvenioApiRequest[] = [];
      const client: ComvenioApiClient = {
        timeout_ms: 15_000,
        async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
          calls.push(request);
          if (request.method === "GET" && request.path === RECONCILIATION_PATH) return structuredClone(answer) as T;
          throw new Error(`unexpected ${request.method} ${request.path}`);
        },
      };
      const result = await call(toolSet(client), { operation: "reconciliation", plan_id: planId }, capability);
      expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${RECONCILIATION_PATH}`]);
      const rows = (result.result as { accounts: Record<string, JsonValue>[] }).accounts;
      const sent = (answer as { accounts: Record<string, JsonValue>[] }).accounts;
      expect(rows).toHaveLength(2);
      for (const [index, row] of rows.entries()) {
        for (const field of FIELDS) {
          expect(Object.hasOwn(row, field)).toBe(true);
          expect(row[field]).toEqual(sent[index]![field]!);
        }
      }
      expect(rows[0]).toMatchObject({ opening_corrections_cents: -100000, period_opening_corrections_cents: -120000, opening_gap_explained_cents: -10000 });
      expect(rows[1]).toMatchObject({ opening_corrections_cents: 0, period_opening_corrections_cents: null, opening_gap_explained_cents: 0 });
    });
  }
});
