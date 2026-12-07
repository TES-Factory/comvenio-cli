import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K14_ACTION_DEFINITIONS, K14_ACTION_SCHEMAS, K14_FINANCE_ACTION_IDS, createK14ToolSet } from "../src/tools/finance/index.ts";

// Contract steuerprofil v2.5 § H.1 and § H.2: cai.finance.45.payment_date_probe reads the D15
// probe of the finance-service (GET /clubs/{club_id}/finance/payment-dates/d15-probe) — per
// reversal the old and the new effective day and what moves between them. Reads only, no
// preview, club-wide, and only with „Finanzen verwalten“ (view_finances does not reach).
// § C: the new codes of the payment dates and payment groups reach the customer as bare codes.

const PROBE = "cai.finance.45.payment_date_probe" as const;
const PATH = "/clubs/{club_id}/finance/payment-dates/d15-probe";
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const departmentId = "22222222-2222-4222-8222-222222222222";
const accountId = "33333333-3333-4333-8333-333333333333";
const actorId = "44444444-4444-4444-8444-444444444444";
const planId = "55555555-5555-4555-8555-555555555555";
const originalId = "66666666-6666-4666-8666-666666666661";
const reversalId = "66666666-6666-4666-8666-666666666662";
const missingOriginalId = "66666666-6666-4666-8666-666666666663";
const missingReversalId = "66666666-6666-4666-8666-666666666664";
const reportId = "77777777-7777-4777-8777-777777777771";
const followerPlanId = "88888888-8888-4888-8888-888888888881";

const context = (extra: Partial<RequestContext> = {}): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777",
  surface: "mcp",
  provider: "anthropic",
  subject_id: actorId,
  oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: clubId,
  department_id: null,
  scopes: ["club.read", "finance.read"],
  capability_version: "test-1",
  locale: "de-DE",
  timezone: "Europe/Berlin",
  ...extra,
});
const snapshot = (permissions: Record<string, boolean>, extra: Partial<CapabilitySnapshot> = {}): CapabilitySnapshot => ({
  member_id: actorId,
  subject_id: actorId,
  club_id: clubId,
  department_ids: [],
  permissions,
  sources: [],
  capability_version: "test-1",
  generated_at: "2026-12-07T00:00:00Z",
  observed_at: "2026-12-07T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
  ...extra,
});
const treasurer = snapshot({ manage_finances: true });
const clubAdmin = snapshot({ manage_club_settings: true });
// buchhaltung-16-01: view_finances reads — but not the probe (§ H.1: „Finanzen verwalten“).
const auditor = snapshot({ view_finances: true });

// PaymentDateProbe of the service (app/schemas/payment_date.py), as FastAPI writes it: the
// alias `from` of ProbeDays, a timestamp with offset, a pair with and one without original.
const pair = (extra: Record<string, JsonValue> = {}): Record<string, JsonValue> => ({
  original_entry_id: originalId, reversal_entry_id: reversalId, money_account_id: accountId,
  original_booking_date: "2026-03-02", reversal_booking_date: "2026-04-10",
  old_effective_date: "2026-04-10", new_effective_date: "2026-03-02", amount_cents: -4550,
  changed: true, original_locked: true, reversal_locked: false, original_missing: false, missing_reason: null,
  balance_days: { from: "2026-03-02", to: "2026-04-09" },
  cash_reports: [{ cash_report_id: reportId, report_status: "APPROVED", effects: ["TOTALS", "CLOSING"] }],
  carry_over_plan_ids: [],
  ...extra,
});
const missingPair = (): Record<string, JsonValue> => ({
  original_entry_id: missingOriginalId, reversal_entry_id: missingReversalId, money_account_id: null,
  original_booking_date: null, reversal_booking_date: "2026-05-01", old_effective_date: "2026-05-01",
  new_effective_date: null, amount_cents: 1200, changed: null, original_locked: null, reversal_locked: true,
  original_missing: true, missing_reason: "DELETED", balance_days: null, cash_reports: null, carry_over_plan_ids: null,
});
const probe = (extra: Record<string, JsonValue> = {}): Record<string, JsonValue> => ({
  club_id: clubId,
  generated_at: "2026-12-07T10:15:30.123456Z",
  filter: { money_account_id: null, plan_id: null, only_changed: true },
  sums: { pairs: 2, pairs_changed: 1, cents_changed: 4550, locked_pairs: 2, missing_originals: 1, accounts: 1, cash_reports: 1, approved_cash_reports: 1, carry_over_plans: 0 },
  pairs: [pair(), missingPair()],
  next_after_reversal_entry_id: null,
  ...extra,
});

function recording(answer: (request: ComvenioApiRequest) => JsonValue) {
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> { calls.push(request); return answer(request) as T; },
  };
  return { calls, client };
}
const branch = () => K14_ACTION_DEFINITIONS[PROBE].operations.report!;
const run = (client: ComvenioApiClient, input: Record<string, JsonValue>, who: CapabilitySnapshot = treasurer, ctx: RequestContext = context()) =>
  createK14ToolSet({ client }).execute({ action_id: PROBE, input: { club_id: clubId, operation: "report", ...input }, context: ctx, capability_snapshot: who });

describe("steuerprofil v2.5 § H.2: definition", () => {
  test("number 45 is the probe and nothing else; 44 stays free for cai.finance.44.tax_profile_v2", () => {
    const ids = [...K14_FINANCE_ACTION_IDS] as string[];
    expect(ids.filter((id) => id.startsWith("cai.finance.45."))).toEqual([PROBE]);
    // The reserved tax_profile_v2 may join at 44 (steuerprofil v2.5 § H.2); no other action may take it.
    expect(ids.filter((id) => id.startsWith("cai.finance.44.")).every((id) => id === "cai.finance.44.tax_profile_v2")).toBe(true);
  });

  test("one operation report: GET of the club route, read, inline, finance.read, source payment-date-probe", () => {
    const definition = K14_ACTION_DEFINITIONS[PROBE];
    expect(definition.source_action).toBe("payment-date-probe");
    expect(Object.keys(definition.operations)).toEqual(["report"]);
    expect(branch().backend_routes.map((entry) => `${entry.method} ${entry.service} ${entry.normalized_path_template} ${entry.purpose}`))
      .toEqual([`GET finance ${PATH} read`]);
    expect([branch().risk_class, branch().execution_gate, branch().required_scopes, branch().external_effect]).toEqual(["read", "inline", ["finance.read"], "none"]);
  });

  test("access manage: manage_finances or manage_club_settings, never view_finances (§ H.1 Rechte)", () => {
    expect([...branch().permission_policy.any_of].sort()).toEqual(["manage_club_settings", "manage_finances"]);
    expect(branch().permission_policy.all_of).toEqual([]);
    expect(branch().permission_policy.owner_or_self_allowed).toBe(false);
  });

  test("club-wide: department_scope forbidden", () => {
    expect(branch().permission_policy.department_scope).toBe("forbidden");
  });
});

describe("steuerprofil v2.5 § H.2: input", () => {
  const parse = (input: unknown) => K14_ACTION_SCHEMAS[PROBE].input.safeParse(input);
  const base = { club_id: clubId, operation: "report" };

  test("every parameter of § H.1 is optional", () => {
    expect(parse(base).success).toBe(true);
    expect(parse({ ...base, money_account_id: accountId, plan_id: planId, only_changed: false, after_reversal_entry_id: reversalId, limit: 500 }).success).toBe(true);
  });

  test("limit 1–500, ids as uuid, only_changed as bool", () => {
    expect(parse({ ...base, limit: 1 }).success).toBe(true);
    for (const limit of [0, 501, 2.5, "200"]) expect(parse({ ...base, limit }).success, String(limit)).toBe(false);
    expect(parse({ ...base, money_account_id: "konto" }).success).toBe(false);
    expect(parse({ ...base, plan_id: "plan" }).success).toBe(false);
    expect(parse({ ...base, after_reversal_entry_id: "x" }).success).toBe(false);
    expect(parse({ ...base, only_changed: "true" }).success).toBe(false);
  });

  test("no department, no field beyond § H.1", () => {
    expect(parse({ ...base, department_id: departmentId }).success).toBe(false);
    expect(parse({ ...base, department_id: null }).success).toBe(false);
    expect(parse({ ...base, data: {} }).success).toBe(false);
    expect(parse({ ...base, as_recorded: "2026-12-01T00:00:00Z" }).success).toBe(false);
  });
});

describe("steuerprofil v2.5 § H.1/§ H.2: reading", () => {
  test("without parameters: one GET of the club route, no query, no body, nothing written", async () => {
    const { calls, client } = recording(() => probe());
    const answer = await run(client, {});
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/finance/payment-dates/d15-probe`]);
    expect(calls[0]!.query).toBeUndefined();
    expect(calls[0]!.body).toBeUndefined();
    expect(answer.status).toBe("completed");
  });

  test("the parameters go as query, false included", async () => {
    const { calls, client } = recording(() => probe({ filter: { money_account_id: accountId, plan_id: planId, only_changed: false } }));
    await run(client, { money_account_id: accountId, plan_id: planId, only_changed: false, after_reversal_entry_id: reversalId, limit: 50 });
    expect(calls[0]!.query).toEqual({ money_account_id: accountId, plan_id: planId, only_changed: "false", after_reversal_entry_id: reversalId, limit: "50" });
  });

  test("the answer of § H.1 passes unchanged and typed — pairs with and without original", async () => {
    const { client } = recording(() => probe({ next_after_reversal_entry_id: missingReversalId }));
    const answer = await run(client, {}, clubAdmin);
    expect(answer.result).toEqual(probe({ next_after_reversal_entry_id: missingReversalId }));
  });

  test("OPENING and every report status and pair field of § H.1 are taken", async () => {
    const opening = pair({ cash_reports: [
      { cash_report_id: reportId, report_status: "DRAFT", effects: ["OPENING"] },
      { cash_report_id: "77777777-7777-4777-8777-777777777772", report_status: "SUBMITTED", effects: ["TOTALS", "OPENING", "CLOSING"] },
    ], carry_over_plan_ids: [followerPlanId], original_locked: false, changed: true, missing_reason: null });
    const { client } = recording(() => probe({ pairs: [opening] }));
    const answer = await run(client, {});
    expect(answer.result).toMatchObject({ pairs: [{ carry_over_plan_ids: [followerPlanId], cash_reports: [{ effects: ["OPENING"] }, { report_status: "SUBMITTED" }] }] });
  });

  test("one pair with 10,001 cash reports and as many carry-over plans passes whole — limit counts pairs (Gegenlesen a1da7de6, 2)", async () => {
    const id = (n: number, head: string) => `${head}-7777-4777-8777-${n.toString(16).padStart(12, "0")}`;
    const reports = Array.from({ length: 10_001 }, (_, n) => ({ cash_report_id: id(n, "77777777"), report_status: "APPROVED", effects: ["TOTALS", "CLOSING"] }));
    const plans = Array.from({ length: 10_001 }, (_, n) => id(n, "88888888"));
    const { client } = recording(() => probe({ pairs: [pair({ cash_reports: reports, carry_over_plan_ids: plans })] }));
    const answer = await run(client, { limit: 1 });
    const [only] = (answer.result as { pairs: { cash_reports: unknown[]; carry_over_plan_ids: unknown[] }[] }).pairs;
    expect(only!.cash_reports).toHaveLength(10_001);
    expect(only!.carry_over_plan_ids).toHaveLength(10_001);
  });

  test("an unchanged pair (only_changed=false) carries no balance days", async () => {
    const same = pair({ new_effective_date: "2026-04-10", changed: false, balance_days: null, cash_reports: [], carry_over_plan_ids: [] });
    const { client } = recording(() => probe({ pairs: [same], filter: { money_account_id: null, plan_id: null, only_changed: false } }));
    const answer = await run(client, { only_changed: false });
    expect(answer.result).toMatchObject({ pairs: [{ changed: false, balance_days: null }] });
  });

  test("an answer that does not fit the contract is not passed on", async () => {
    const wrong: Record<string, JsonValue>[] = [
      probe({ pairs: [pair({ cash_reports: [{ cash_report_id: reportId, report_status: "APPROVED", effects: ["Bestand geändert"] }] })] }),
      probe({ pairs: [pair({ missing_reason: "Original von Max Mustermann gelöscht" })] }),
      probe({ pairs: [pair({ balance_days: { from: "2. März", to: "2026-04-09" } })] }),
      probe({ sums: { pairs: 2 } }),
      probe({ generated_at: "gestern" }),
    ];
    for (const answer of wrong) {
      const { client } = recording(() => answer);
      await expect(run(client, {})).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    }
  });

  test("a probe of another club is refused", async () => {
    const { client } = recording(() => probe({ club_id: otherClubId }));
    await expect(run(client, {})).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    const other = recording(() => probe());
    await expect(createK14ToolSet({ client: other.client }).execute({ action_id: PROBE, input: { club_id: otherClubId, operation: "report" }, context: context(), capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(other.calls).toHaveLength(0);
  });
});

describe("steuerprofil v2.5 § H.2: who sees and calls it", () => {
  test("view_finances alone neither sees the probe nor calls it — no request reaches the service", async () => {
    const { calls, client } = recording(() => probe());
    const finance = createK14ToolSet({ client });
    expect(finance.listVisible({ context: context(), capability_snapshot: auditor }).map((definition) => definition.action_id)).not.toContain(PROBE);
    await expect(run(client, {}, auditor)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(calls).toHaveLength(0);
  });

  test("manage_finances and manage_club_settings see it with finance.read", () => {
    const finance = createK14ToolSet({ client: recording(() => probe()).client });
    for (const who of [treasurer, clubAdmin]) {
      expect(finance.listVisible({ context: context(), capability_snapshot: who }).map((definition) => definition.action_id)).toContain(PROBE);
    }
  });

  test("hidden and refused in a department context", async () => {
    const inDepartment = context({ department_id: departmentId });
    const member = snapshot({ manage_finances: true }, { department_ids: [departmentId] });
    const { calls, client } = recording(() => probe());
    const finance = createK14ToolSet({ client });
    expect(finance.listVisible({ context: inDepartment, capability_snapshot: member }).map((definition) => definition.action_id)).not.toContain(PROBE);
    await expect(run(client, {}, member, inDepartment)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(calls).toHaveLength(0);
  });

  test("the service's 403 stays PERMISSION_DENIED without its sentence", async () => {
    const { client } = recording(() => { throw createConnectorError({ code: "PERMISSION_DENIED", message: "x", detail: "finance_permission_required: Finance permission required for this club", request_id: context().request_id, retryable: false }); });
    const error = await run(client, {}).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(JSON.stringify(publicToolError(context(), "https://mcp.comvenio.app", error, "read", PROBE))).not.toContain("for this club");
  });
});

describe("steuerprofil v2.5 § C and § H.1: codes", () => {
  // § C (Ergänzung zu v2 § 21) with § H.1; entry_locked and the stock codes stand already.
  const SECTION_C = [
    "payment_date_crosses_year", "payment_date_correction_exists", "payment_date_correction_transfer",
    "payment_date_correction_department_transfer", "payment_date_correction_reversed", "payment_date_correction_unchanged",
    "payment_date_reason_required", "payment_date_confirmation_required",
    "document_group_sum_mismatch", "document_group_club_mismatch", "document_group_movement_mismatch",
    "document_group_transfer_entry", "document_group_incomplete", "document_group_not_found", "document_group_not_open",
    "document_group_fixed", "document_group_changed", "document_group_entry_taken", "document_group_entry_not_member",
    "document_group_empty", "document_group_in_kind", "document_group_reason_required",
    "payment_date_probe_filter_unknown", "payment_date_probe_too_large", "entry_locked",
  ];
  const STOCK = [
    "entry_reversal_fixed", "entry_already_reversed", "reversal_of_reversal", "reversal_reason_required", "four_eyes_self_approval",
    "entry_objected", "plan_read_only", "plan_not_bookable", "period_reported", "booking_before_opening", "no_open_day", "cash_negative",
    // v2.7 § 2 (403 of the group routes) and § 4 (number conflict of the group reversal).
    "finance_permission_required", "journal_number_conflict",
  ];

  test("every code of § C is a reviewed finance code", () => {
    for (const code of [...SECTION_C, ...STOCK]) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
  });

  test("the probe's 422 reaches the customer as the bare code, never its sentence", async () => {
    const refusals = [
      ["payment_date_probe_filter_unknown", "payment_date_probe_filter_unknown: The money account is unknown or belongs to another club"],
      ["payment_date_probe_too_large", "payment_date_probe_too_large: 61234 pairs exceed 50000 — filter by money_account_id or plan_id"],
    ] as const;
    for (const [code, detail] of refusals) {
      const { client } = recording(() => { throw createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail, request_id: context().request_id, retryable: false }); });
      const error = await run(client, { money_account_id: accountId }).catch((cause: unknown) => cause);
      expect(error, code).toMatchObject({ code: "VALIDATION_FAILED" });
      const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "read", PROBE);
      expect(shown.structuredContent, code).toMatchObject({ detail: code });
      expect(JSON.stringify(shown)).not.toContain("another club");
      expect(JSON.stringify(shown)).not.toContain("61234");
    }
  });

  test("a code of § C on an existing write (PATCH of an entry, single approval) passes as the bare code", () => {
    const cases = [
      ["CONFLICT", "payment_date_crosses_year: The payment date would cross the calendar year — reverse the entry and book it again"],
      ["CONFLICT", "document_group_incomplete: The entry belongs to the payment group 99999999-9999-4999-8999-999999999999 — use the route of the group"],
      ["VALIDATION_FAILED", "document_group_movement_mismatch: Entry 99999999-9999-4999-8999-999999999999 is on another account"],
      ["VALIDATION_FAILED", "document_group_sum_mismatch: The members sum to 1200, the group says 1500"],
    ] as const;
    for (const [code, detail] of cases) {
      const error = createConnectorError({ code, message: "x", detail, request_id: context().request_id, retryable: false });
      const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", "cai.finance.18.entry_update");
      expect(shown.structuredContent).toMatchObject({ detail: detail.split(":")[0] });
      expect(JSON.stringify(shown)).not.toContain("99999999-9999-4999-8999-999999999999");
    }
  });
});
