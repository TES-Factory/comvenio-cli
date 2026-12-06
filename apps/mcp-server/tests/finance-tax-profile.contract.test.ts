import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { FinanceConfirmationPolicy, K14_ACTION_DEFINITIONS, K14_ACTION_SCHEMAS, createK14ToolSet } from "../src/tools/finance/index.ts";

// Contract steuerprofil v1 § 7 (part): cai.finance.42.tax_profile (list, show, set,
// recalculate) and cai.finance.43.tax_values (list), against the finance-service
// routes of §§ 1, 2 and 3.3. VAT per entry, the VAT default of a position and the
// simulator follow with contract v2.

const PROFILE = "cai.finance.42.tax_profile" as const;
const VALUES = "cai.finance.43.tax_values" as const;
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const departmentId = "22222222-2222-4222-8222-222222222222";
const actorId = "44444444-4444-4444-8444-444444444444";

const context = (extra: Partial<RequestContext> = {}): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777",
  surface: "mcp",
  provider: "anthropic",
  subject_id: actorId,
  oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: clubId,
  department_id: null,
  scopes: ["finance.read", "finance.write"],
  capability_version: "test-1",
  locale: "de-DE",
  timezone: "Europe/Berlin",
  ...extra,
});
const snapshot = (permissions: Record<string, boolean>): CapabilitySnapshot => ({
  member_id: actorId,
  subject_id: actorId,
  club_id: clubId,
  department_ids: [],
  permissions,
  sources: [],
  capability_version: "test-1",
  generated_at: "2026-12-06T00:00:00Z",
  observed_at: "2026-12-06T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
});
const treasurer = snapshot({ manage_finances: true });
// buchhaltung-16-01: view_finances reads and never writes.
const auditor = snapshot({ view_finances: true });

const allowWrites = { async execute(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };

// TaxProfileRead of the service (app/schemas/tax.py).
const profile = (extra: Record<string, JsonValue> = {}): JsonValue => ({
  club_id: clubId, year: 2026, legal_form: "EV", nonprofit: true, vat_regime: "REGULAR", small_business_opt_out_since: null,
  input_tax: "PARTIAL", input_tax_share_bp: 2500, filing_period: "QUARTER", profit_method: "EUER",
  tax_number: "143/123/45678", vat_id: "DE123456789", stored: true, source_year: 2026, warnings: [],
  updated_at: "2026-12-06T10:00:00Z", updated_by: actorId, ...extra,
});
const setInput = {
  club_id: clubId, operation: "set", year: 2026, legal_form: "EV", nonprofit: true, vat_regime: "REGULAR",
  input_tax: "PARTIAL", input_tax_share_bp: 2500, filing_period: "QUARTER", profit_method: "EUER",
};

function recording(answer: (request: ComvenioApiRequest) => JsonValue) {
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> { calls.push(request); return answer(request) as T; },
  };
  return { calls, client };
}
const route = (id: string, operation: string) => K14_ACTION_DEFINITIONS[id as typeof PROFILE]!.operations[operation]!;

describe("steuerprofil v1 § 7: definition", () => {
  test("cai.finance.42.tax_profile: list, show, set, recalculate on the routes of §§ 1 and 3.3", () => {
    expect(Object.keys(K14_ACTION_DEFINITIONS[PROFILE].operations).sort()).toEqual(["list", "recalculate", "set", "show"]);
    const paths = (operation: string) => route(PROFILE, operation).backend_routes.map((entry) => `${entry.method} ${entry.normalized_path_template} ${entry.purpose}`);
    expect(paths("list")).toEqual(["GET /clubs/{club_id}/tax-profiles read"]);
    expect(paths("show")).toEqual(["GET /clubs/{club_id}/tax-profiles/{year} read"]);
    expect(paths("set")).toEqual(["PUT /clubs/{club_id}/tax-profiles/{year} mutation"]);
    expect(paths("recalculate")).toEqual(["POST /clubs/{club_id}/tax-profiles/{year}/recalculate mutation"]);
  });

  test("reading needs finance.read and a finance right including view_finances; writing finance.write and manage rights", () => {
    for (const operation of ["list", "show"]) {
      const branch = route(PROFILE, operation);
      expect([branch.risk_class, branch.execution_gate, branch.required_scopes]).toEqual(["read", "inline", ["finance.read"]]);
      expect(branch.permission_policy.any_of).toContain("view_finances");
    }
    for (const operation of ["set", "recalculate"]) {
      const branch = route(PROFILE, operation);
      expect(branch.required_scopes).toEqual(["finance.write"]);
      expect(branch.permission_policy.any_of.sort()).toEqual(["manage_club_settings", "manage_finances"]);
    }
  });

  test("set replaces the profile without a preview; recalculate rewrites the VAT of the year after a preview", () => {
    expect([route(PROFILE, "set").risk_class, route(PROFILE, "set").execution_gate]).toEqual(["reversible_write", "write_safety"]);
    expect([route(PROFILE, "recalculate").risk_class, route(PROFILE, "recalculate").execution_gate]).toEqual(["critical_write", "confirmation"]);
  });

  test("cai.finance.43.tax_values: one reading operation on GET /tax-values (§ 2)", () => {
    expect(Object.keys(K14_ACTION_DEFINITIONS[VALUES].operations)).toEqual(["list"]);
    const branch = route(VALUES, "list");
    expect(branch.backend_routes.map((entry) => `${entry.method} ${entry.normalized_path_template}`)).toEqual(["GET /tax-values"]);
    expect([branch.risk_class, branch.execution_gate, branch.required_scopes]).toEqual(["read", "inline", ["finance.read"]]);
  });
});

describe("steuerprofil v1 § 7: input", () => {
  const parse = (id: string, input: unknown) => K14_ACTION_SCHEMAS[id as typeof PROFILE].input.safeParse(input);

  test("set takes the whole body of § 1, profit_method included", () => {
    expect(parse(PROFILE, setInput).success).toBe(true);
    for (const field of ["legal_form", "nonprofit", "vat_regime", "input_tax", "filing_period", "profit_method"]) {
      const { [field]: _dropped, ...rest } = setInput as Record<string, unknown>;
      expect(parse(PROFILE, rest).success, field).toBe(false);
    }
    expect(parse(PROFILE, { ...setInput, tax_number: "143/123/45678", vat_id: "DE123456789", small_business_opt_out_since: 2024 }).success).toBe(true);
  });

  test("the enums of § 1 and nothing else", () => {
    expect(parse(PROFILE, { ...setInput, legal_form: "VEREIN" }).success).toBe(false);
    expect(parse(PROFILE, { ...setInput, vat_regime: "KLEINUNTERNEHMER" }).success).toBe(false);
    expect(parse(PROFILE, { ...setInput, profit_method: "BILANZ" }).success).toBe(false);
    expect(parse(PROFILE, { ...setInput, filing_period: "WEEK" }).success).toBe(false);
    for (const legal of ["EV", "NEV", "GMBH", "GGMBH", "UG", "AG", "EINZELUNTERNEHMEN", "GBR", "STIFTUNG", "KDOER", "SONSTIGE"]) {
      expect(parse(PROFILE, { ...setInput, legal_form: legal }).success, legal).toBe(true);
    }
  });

  test("no field beyond the contract — VAT per entry and the position default follow with v2", () => {
    expect(parse(PROFILE, { ...setInput, vat_treatment: "TAXABLE" }).success).toBe(false);
    expect(parse(PROFILE, { ...setInput, tax_number: "x".repeat(33) }).success).toBe(false);
    expect(parse(PROFILE, { club_id: clubId, operation: "show" }).success).toBe(false);
    expect(parse(PROFILE, { club_id: clubId, operation: "recalculate", year: 2026, data: {} }).success).toBe(false);
  });

  test("tax_values takes an optional day", () => {
    expect(parse(VALUES, { club_id: clubId, operation: "list" }).success).toBe(true);
    expect(parse(VALUES, { club_id: clubId, operation: "list", on: "2026-07-01" }).success).toBe(true);
    expect(parse(VALUES, { club_id: clubId, operation: "list", on: "01.07.2026" }).success).toBe(false);
  });
});

describe("steuerprofil v1 § 7: calls", () => {
  test("list and show read the club of the sign-in; the answer is typed and drops updated_by", async () => {
    const { calls, client } = recording((request) => (request.path.endsWith("/tax-profiles") ? [profile()] : profile({ stored: false, source_year: 2025 })));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const list = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "list" }, context: context(), capability_snapshot: auditor });
    const show = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2027 }, context: context(), capability_snapshot: auditor });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/tax-profiles`, `GET /clubs/${clubId}/tax-profiles/2027`]);
    expect(Array.isArray(list.result) && list.result.length).toBe(1);
    expect(show.result).toMatchObject({ year: 2026, stored: false, source_year: 2025, input_tax_share_bp: 2500, tax_number: "143/123/45678" });
    expect(JSON.stringify([list.result, show.result])).not.toContain("updated_by");
  });

  test("set sends the whole body with PUT — an omitted optional field goes as null", async () => {
    const { calls, client } = recording(() => profile({ warnings: ["recalculate_needed"] }));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const answer = await finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: treasurer });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "PUT", service: "finance", path: `/clubs/${clubId}/tax-profiles/2026` });
    expect(calls[0]!.body).toEqual({
      legal_form: "EV", nonprofit: true, vat_regime: "REGULAR", small_business_opt_out_since: null, input_tax: "PARTIAL",
      input_tax_share_bp: 2500, filing_period: "QUARTER", profit_method: "EUER", tax_number: null, vat_id: null,
    });
    expect(answer).toMatchObject({ status: "completed", result: { warnings: ["recalculate_needed"] } });
  });

  test("view_finances may read the profile but never set it", async () => {
    const { calls, client } = recording(() => profile());
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: auditor }))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(calls).toHaveLength(0);
  });

  test("recalculate shows a preview with the profile that applies, and posts only after the confirmation", async () => {
    const { calls, client } = recording((request) => (request.method === "GET"
      ? profile({ year: 2027, stored: false, source_year: 2026 })
      : { recalculated: 12, unchanged: 3, locked_skipped: 1 }));
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
    const input = { club_id: clubId, operation: "recalculate", year: 2027 };
    const first = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer });
    expect(first.status).toBe("confirmation_required");
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/tax-profiles/2027`]);
    const preview = (first.result as { preview: { preview_id: string; confirmation_token: string; effects: Record<string, JsonValue>[] } }).preview;
    expect(preview.effects).toContainEqual(expect.objectContaining({
      type: "vat_recalculation", year: 2027, profile_read: true, profile_found: true, stored: false, source_year: 2026,
      vat_regime: "REGULAR", input_tax: "PARTIAL", input_tax_share_bp: 2500, locked_entries_skipped: true,
    }));
    const done = await finance.execute({
      action_id: PROFILE, input: { ...input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } },
      context: context(), capability_snapshot: treasurer,
    });
    expect(done).toMatchObject({ status: "completed", result: { recalculated: 12, unchanged: 3, locked_skipped: 1 } });
    expect(calls.at(-1)).toMatchObject({ method: "POST", path: `/clubs/${clubId}/tax-profiles/2027/recalculate` });
  });

  test("recalculate without any profile: the preview says so — the entries keep open amounts (NO_PROFILE)", async () => {
    const { client } = recording(() => {
      throw createConnectorError({ code: "NOT_FOUND", message: "x", detail: "tax_profile_missing", request_id: context().request_id, retryable: false });
    });
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
    const first = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "recalculate", year: 2026 }, context: context(), capability_snapshot: treasurer });
    const effects = (first.result as { preview: { effects: Record<string, JsonValue>[] } }).preview.effects;
    expect(effects).toContainEqual(expect.objectContaining({ type: "vat_recalculation", profile_read: true, profile_found: false, vat_regime: null }));
  });

  test("a profile of another club is refused", async () => {
    const { client } = recording(() => profile({ club_id: otherClubId }));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    await expect(finance.execute({ action_id: PROFILE, input: { club_id: otherClubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });

  test("the tax profile belongs to the club: no operation in a department context; the tax values are law and stay open", async () => {
    const { calls, client } = recording(() => []);
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const department = context({ department_id: departmentId });
    const scoped = snapshot({ manage_finances: true });
    for (const input of [{ club_id: clubId, operation: "list" }, { club_id: clubId, operation: "show", year: 2026 }, setInput]) {
      await expect(finance.execute({ action_id: PROFILE, input, context: department, capability_snapshot: scoped }))
        .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    }
    expect(calls).toHaveLength(0);
    const values = await finance.execute({ action_id: VALUES, input: { club_id: clubId, operation: "list" }, context: department, capability_snapshot: { ...scoped, department_ids: [departmentId] } });
    expect(values.status).toBe("completed");
  });

  test("tax_values passes `on` as the query and types the rows of § 2", async () => {
    const row = { key: "VAT_RATE_STANDARD", value: 1900, valid_from: "2007-01-01", valid_until: null, source: "§ 12 Abs. 1 UStG", note: null };
    const { calls, client } = recording(() => [row]);
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const on = await finance.execute({ action_id: VALUES, input: { club_id: clubId, operation: "list", on: "2026-07-01" }, context: context(), capability_snapshot: auditor });
    await finance.execute({ action_id: VALUES, input: { club_id: clubId, operation: "list" }, context: context(), capability_snapshot: auditor });
    expect(calls[0]).toMatchObject({ method: "GET", path: "/tax-values", query: { on: "2026-07-01" } });
    expect(calls[1]!.query).toBeUndefined();
    expect(on.result).toEqual([row]);
  });

  test("an answer outside the contract is not passed on", async () => {
    const { client } = recording(() => ({ unexpected: "Max Mustermann" }));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({ action_id: VALUES, input: { club_id: clubId, operation: "list" }, context: context(), capability_snapshot: auditor }))
      .rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });
});

describe("steuerprofil v1 § 7: codes", () => {
  const codes = [
    "tax_profile_share_invalid", "tax_profile_regime_input_tax", "tax_profile_opt_out_invalid", "tax_profile_vat_id_invalid",
    "tax_profile_missing", "tax_profile_year_closed", "vat_treatment_invalid", "vat_rate_required", "vat_rate_not_allowed",
    "vat_rate_unknown", "entry_reversal_fixed",
  ];

  test("every code of §§ 1–5 as the service writes it is a reviewed finance code", () => {
    for (const code of codes) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
  });

  test("a refusal of the service reaches the customer as the bare code, never with the sentence", async () => {
    const refusal = (code: "VALIDATION_FAILED" | "CONFLICT", detail: string) => createConnectorError({ code, message: "x", detail, request_id: context().request_id, retryable: false });
    const { client } = recording(() => { throw refusal("VALIDATION_FAILED", "tax_profile_share_invalid: PARTIAL input tax needs input_tax_share_bp between 1 and 9999"); });
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const error = await finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: treasurer }).catch((cause: unknown) => cause);
    expect(isConnectorError(error) && error.code).toBe("VALIDATION_FAILED");
    const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write");
    expect(shown.structuredContent).toMatchObject({ detail: "tax_profile_share_invalid" });
    expect(JSON.stringify(shown)).not.toContain("between 1 and 9999");
    const closed = publicToolError(context(), "https://mcp.comvenio.app",
      refusal("CONFLICT", "tax_profile_year_closed: The club holds a closed finance plan of 2027, which takes the profile of 2026, — reopen it first"), "write");
    expect(closed.structuredContent).toMatchObject({ detail: "tax_profile_year_closed" });
  });
});
