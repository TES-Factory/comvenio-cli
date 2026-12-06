import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { formatCliError, toPublicError } from "../../../src/errors.ts";
import { ConnectorClientError } from "../../../src/mcp/client.ts";
import { fullDomainOperationContracts, writesNothing } from "../src/domain-runtime.ts";
import { recalculationStale } from "../src/tools/finance/preview.ts";
import { FinanceConfirmationPolicy, K14_ACTION_DEFINITIONS, K14_ACTION_SCHEMAS, createK14ToolSet } from "../src/tools/finance/index.ts";

// Contract steuerprofil v1 § 7 (part): cai.finance.42.tax_profile (list, show, set,
// recalculate) and cai.finance.43.tax_values (list), against the finance-service
// routes of §§ 1, 2 and 3.3. VAT per entry, the VAT default of a position and the
// simulator follow with contract v2. Second reading c13a79a9 (findings 1–10).

const PROFILE = "cai.finance.42.tax_profile" as const;
const VALUES = "cai.finance.43.tax_values" as const;
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const departmentId = "22222222-2222-4222-8222-222222222222";
const actorId = "44444444-4444-4444-8444-444444444444";
// Test identifiers, not real ones.
const TAX_NUMBER = "999/999/90001";
const VAT_ID = "DE999999001";

const context = (extra: Partial<RequestContext> = {}): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777",
  surface: "mcp",
  provider: "anthropic",
  subject_id: actorId,
  oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: clubId,
  department_id: null,
  scopes: ["club.read", "finance.read", "finance.write"],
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
  generated_at: "2026-12-06T00:00:00Z",
  observed_at: "2026-12-06T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
  ...extra,
});
const treasurer = snapshot({ manage_finances: true });
// buchhaltung-16-01: view_finances reads and never writes.
const auditor = snapshot({ view_finances: true });
// A signed-in member without any finance right.
const member = snapshot({});

const allowWrites = { async execute(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };

// TaxProfileRead of the service (app/schemas/tax.py).
const profile = (extra: Record<string, JsonValue> = {}): Record<string, JsonValue> => ({
  club_id: clubId, year: 2026, legal_form: "EV", nonprofit: true, vat_regime: "REGULAR", small_business_opt_out_since: null,
  input_tax: "PARTIAL", input_tax_share_bp: 2500, filing_period: "QUARTER", profit_method: "EUER",
  tax_number: TAX_NUMBER, vat_id: VAT_ID, stored: true, source_year: 2026, warnings: [],
  updated_at: "2026-12-06T10:00:00Z", updated_by: actorId, ...extra,
});
const setInput = {
  club_id: clubId, operation: "set", year: 2026, legal_form: "EV", nonprofit: true, vat_regime: "REGULAR",
  input_tax: "PARTIAL", input_tax_share_bp: 2500, filing_period: "QUARTER", profit_method: "EUER",
};
const missing = () => createConnectorError({
  code: "NOT_FOUND", message: "x", detail: "tax_profile_missing: The club has no tax profile for 2026 and none of an earlier year",
  request_id: context().request_id, retryable: false,
});

// steuerprofil v2 § 3.4: every answer of a year carries its mark in ETag (also a 404), and
// the preview of the recalculation (`{"preview": true}`) counts at that mark.
const yearOf = (path: string) => /\/tax-profiles\/(\d{4})/u.exec(path)?.[1] ?? null;
const markOf = (year: string | number, revision: string | number = 1) => `"t${year}-p${revision}-snone-r0-f0"`;
const PREVIEW_COUNTS = { would_recalculate: 12, unchanged: 3, locked_skipped: 1, cross_year_reversals: 2 };
const isPreview = (request: ComvenioApiRequest) => request.method === "POST" && (request.body as Record<string, JsonValue> | undefined)?.preview === true;
/** The calls that change something: every one but the reads and the preview of the service. */
const writes = (calls: ComvenioApiRequest[]) => calls.filter((call) => call.method !== "GET" && !isPreview(call));
function recording(answer: (request: ComvenioApiRequest) => JsonValue, options: { mark?: (request: ComvenioApiRequest) => string | null; preview?: (request: ComvenioApiRequest, mark: string) => JsonValue } = {}) {
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(request);
      const year = yearOf(request.path);
      const mark = options.mark ? options.mark(request) : year ? markOf(year) : null;
      request.on_etag?.(mark);
      if (isPreview(request) && mark !== null) {
        if (options.preview) return options.preview(request, mark) as T;
        const plain = mark.slice(1, -1);
        return { preview_token: `${plain}-d4`, profile_etag: plain, data_revision: 4, ...PREVIEW_COUNTS, sample: [] } as unknown as T;
      }
      return answer(request) as T;
    },
  };
  return { calls, client };
}
const route = (id: string, operation: string) => K14_ACTION_DEFINITIONS[id as typeof PROFILE]!.operations[operation]!;
// PUT echoes the body as the stored profile of the year.
const echo = (stored: () => JsonValue) => (request: ComvenioApiRequest): JsonValue => (request.method === "GET"
  ? stored()
  : profile({ ...(request.body as Record<string, JsonValue>), warnings: [] }));

describe("steuerprofil v1 § 7: definition", () => {
  test("cai.finance.42.tax_profile: list, show, set, recalculate — every route it calls is named (finding 8)", () => {
    expect(Object.keys(K14_ACTION_DEFINITIONS[PROFILE].operations).sort()).toEqual(["list", "recalculate", "set", "show"]);
    const paths = (operation: string) => route(PROFILE, operation).backend_routes.map((entry) => `${entry.method} ${entry.normalized_path_template} ${entry.purpose}`);
    expect(paths("list")).toEqual(["GET /clubs/{club_id}/tax-profiles read"]);
    expect(paths("show")).toEqual(["GET /clubs/{club_id}/tax-profiles/{year} read"]);
    expect(paths("set")).toEqual(["GET /clubs/{club_id}/tax-profiles/{year} preflight", "PUT /clubs/{club_id}/tax-profiles/{year} mutation"]);
    expect(paths("recalculate")).toEqual([
      "GET /clubs/{club_id}/tax-profiles/{year} preflight", "POST /clubs/{club_id}/tax-profiles/{year}/recalculate preflight",
      "POST /clubs/{club_id}/tax-profiles/{year}/recalculate mutation",
    ]);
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
      expect([...branch.permission_policy.any_of].sort()).toEqual(["manage_club_settings", "manage_finances"]);
    }
  });

  test("the tax profile is never offered in a department context (finding 5)", () => {
    for (const operation of ["list", "show", "set", "recalculate"]) expect(route(PROFILE, operation).permission_policy.department_scope).toBe("forbidden");
  });

  test("set replaces the profile without a preview; recalculate stays a critical write — a deliberate deviation from v1 § 7 (finding 8)", () => {
    expect([route(PROFILE, "set").risk_class, route(PROFILE, "set").execution_gate]).toEqual(["reversible_write", "write_safety"]);
    expect([route(PROFILE, "recalculate").risk_class, route(PROFILE, "recalculate").execution_gate]).toEqual(["critical_write", "confirmation"]);
  });

  test("cai.finance.43.tax_values: GET /tax-values, only the sign-in — no finance right (§ 2, finding 6)", () => {
    expect(Object.keys(K14_ACTION_DEFINITIONS[VALUES].operations)).toEqual(["list"]);
    const branch = route(VALUES, "list");
    expect(branch.backend_routes.map((entry) => `${entry.method} ${entry.normalized_path_template}`)).toEqual(["GET /tax-values"]);
    expect([branch.risk_class, branch.execution_gate, branch.required_scopes]).toEqual(["read", "inline", ["club.read"]]);
    expect([branch.permission_policy.all_of, branch.permission_policy.any_of]).toEqual([[], []]);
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
    expect(parse(PROFILE, { ...setInput, tax_number: TAX_NUMBER, vat_id: VAT_ID, small_business_opt_out_since: 2024 }).success).toBe(true);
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

  test("the service's rules decide share and VAT id — the schema does not take their code away (finding 7, second reading 8 and 11)", () => {
    expect(parse(PROFILE, { ...setInput, input_tax_share_bp: -1 }).success).toBe(true);
    expect(parse(PROFILE, { ...setInput, input_tax_share_bp: 20_000 }).success).toBe(true);
    expect(parse(PROFILE, { ...setInput, vat_id: "D".repeat(65) }).success).toBe(true);
    expect(parse(PROFILE, { ...setInput, vat_id: "D".repeat(1001) }).success).toBe(true);
    expect(parse(PROFILE, { ...setInput, small_business_opt_out_since: 3100 }).success).toBe(true);
    expect(parse(PROFILE, { ...setInput, small_business_opt_out_since: 1899 }).success).toBe(true);
  });

  test("no field beyond the contract — VAT per entry and the position default follow with v2; no department", () => {
    expect(parse(PROFILE, { ...setInput, vat_treatment: "TAXABLE" }).success).toBe(false);
    expect(parse(PROFILE, { ...setInput, tax_number: "x".repeat(33) }).success).toBe(false);
    expect(parse(PROFILE, { club_id: clubId, operation: "show" }).success).toBe(false);
    expect(parse(PROFILE, { club_id: clubId, operation: "recalculate", year: 2026, data: {} }).success).toBe(false);
    expect(parse(PROFILE, { ...setInput, department_id: departmentId }).success).toBe(false);
    expect(parse(PROFILE, { club_id: clubId, operation: "list", department_id: null }).success).toBe(false);
  });

  test("tax_values takes an optional day", () => {
    expect(parse(VALUES, { club_id: clubId, operation: "list" }).success).toBe(true);
    expect(parse(VALUES, { club_id: clubId, operation: "list", on: "2026-07-01" }).success).toBe(true);
    expect(parse(VALUES, { club_id: clubId, operation: "list", on: "01.07.2026" }).success).toBe(false);
  });
});

describe("steuerprofil v1 § 7: reading", () => {
  test("list and show read the club of the sign-in; a year without its own profile names the asked year and its source (finding 9)", async () => {
    const { calls, client } = recording((request) => (request.path.endsWith("/tax-profiles") ? [profile()] : profile({ year: 2027, stored: false, source_year: 2025 })));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const list = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "list" }, context: context(), capability_snapshot: auditor });
    const show = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2027 }, context: context(), capability_snapshot: auditor });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/tax-profiles`, `GET /clubs/${clubId}/tax-profiles/2027`]);
    expect(Array.isArray(list.result) && list.result.length).toBe(1);
    expect(show.result).toMatchObject({ year: 2027, stored: false, source_year: 2025, input_tax_share_bp: 2500 });
    expect(JSON.stringify([list.result, show.result])).not.toContain("updated_by");
  });

  test("tax number and VAT id leave the connector only masked — last four characters (finding 2)", async () => {
    const { client } = recording((request) => (request.path.endsWith("/tax-profiles") ? [profile()] : profile()));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const list = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "list" }, context: context(), capability_snapshot: auditor });
    const show = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: auditor });
    expect(show.result).toMatchObject({ tax_number: "...0001", vat_id: "...9001" });
    expect(JSON.stringify([list, show])).not.toContain(TAX_NUMBER);
    expect(JSON.stringify([list, show])).not.toContain(VAT_ID);
    const short = recording(() => profile({ tax_number: "1234", vat_id: null }));
    const shown = await createK14ToolSet({ client: short.client, write_safety: allowWrites })
      .execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: auditor });
    expect(shown.result).toMatchObject({ tax_number: "...", vat_id: null });
  });

  test("an answer with a value of contract v2 does not break the reading (draft steuerprofil v2)", async () => {
    const { client } = recording(() => profile({ vat_regime: "NOT_ENTREPRENEUR", filing_period: "EXEMPT", profit_method: "OUTSIDE_HUB", input_tax: null, input_tax_share_bp: null }));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const show = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: auditor });
    expect(show.result).toMatchObject({ vat_regime: "NOT_ENTREPRENEUR", filing_period: "EXEMPT", profit_method: "OUTSIDE_HUB" });
  });

  test("a waiver year the service holds stays readable, whatever it is (second reading 8)", async () => {
    const { client } = recording((request) => (request.path.endsWith("/tax-profiles") ? [profile({ small_business_opt_out_since: 1899 })] : profile({ small_business_opt_out_since: 1899 })));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const show = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: auditor });
    const list = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "list" }, context: context(), capability_snapshot: auditor });
    expect(show.result).toMatchObject({ small_business_opt_out_since: 1899 });
    expect(list.result).toEqual([expect.objectContaining({ small_business_opt_out_since: 1899 })]);
  });

  test("only the fields of the contract leave the handler — a v2 note or amount does not (second reading 9)", async () => {
    const { client } = recording(() => profile({ profit_method_note: "Freitext zur Berechtigung", outside_hub_revenue_cents: 123_456 }));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const show = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: auditor });
    expect(JSON.stringify(show)).not.toContain("Freitext");
    expect(JSON.stringify(show)).not.toContain("123456");
  });

  test("a profile of another club is refused", async () => {
    const { client } = recording(() => profile({ club_id: otherClubId }));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    await expect(finance.execute({ action_id: PROFILE, input: { club_id: otherClubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });

  test("show without any profile keeps the code tax_profile_missing for the customer (finding 7)", async () => {
    const { client } = recording(() => { throw missing(); });
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const error = await finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: auditor }).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: "NOT_FOUND" });
    const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "read", PROFILE);
    expect(shown.structuredContent).toMatchObject({ detail: "tax_profile_missing" });
    expect(JSON.stringify(shown)).not.toContain("none of an earlier year");
  });
});

describe("steuerprofil v1 § 7: set keeps what is not named (finding 1)", () => {
  test("an omitted optional field keeps the stored value of the same year; the PUT sends the whole body", async () => {
    const { calls, client } = recording(echo(() => profile({ small_business_opt_out_since: 2022 })));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const answer = await finance.execute({ action_id: PROFILE, input: { ...setInput, filing_period: "MONTH" }, context: context(), capability_snapshot: treasurer });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/tax-profiles/2026`, `PUT /clubs/${clubId}/tax-profiles/2026`]);
    expect(calls[1]!.body).toEqual({
      legal_form: "EV", nonprofit: true, vat_regime: "REGULAR", small_business_opt_out_since: 2022, input_tax: "PARTIAL",
      input_tax_share_bp: 2500, filing_period: "MONTH", profit_method: "EUER", tax_number: TAX_NUMBER, vat_id: VAT_ID,
    });
    expect(answer.result).toMatchObject({ kept_from_stored: ["small_business_opt_out_since", "tax_number", "vat_id"], tax_number: "...0001" });
    expect(JSON.stringify(answer)).not.toContain(TAX_NUMBER);
  });

  test("steuerprofil v2 § 3.7: the PUT carries If-Match with the mark of its own read, also for a year without profile", async () => {
    const { calls, client } = recording(echo(() => profile()), { mark: (request) => (request.method === "GET" ? markOf(2026, 7) : null) });
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: treasurer });
    expect(calls[0]!.if_match).toBeUndefined();
    expect(calls[1]).toMatchObject({ method: "PUT", if_match: "\"t2026-p7-snone-r0-f0\"" });
    // 404 tax_profile_missing carries the mark of the first write (§ 3.4).
    const first = recording((request) => { if (request.method === "GET") throw missing(); return profile(); }, { mark: () => "\"t2026-pnone-snone-r0-f3\"" });
    await createK14ToolSet({ client: first.client, write_safety: allowWrites }).execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: treasurer });
    expect(first.calls[1]).toMatchObject({ method: "PUT", if_match: "\"t2026-pnone-snone-r0-f3\"" });
  });

  test("without a usable mark of the read nothing is written: no PUT, the connector's own code", async () => {
    for (const mark of [null, "*", "W/\"t2026-p1-snone-r0-f0\"", "\"t2025-p1-snone-r0-f0\"", "\"t2026-p1\""]) {
      const { calls, client } = recording(echo(() => profile()), { mark: () => mark });
      const finance = createK14ToolSet({ client, write_safety: allowWrites });
      const error = await finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: treasurer }).catch((cause: unknown) => cause);
      expect(error, String(mark)).toMatchObject({ code: "CONFLICT", detail: "tax_profile_mark_missing" });
      expect(calls.filter((call) => call.method === "PUT")).toHaveLength(0);
    }
  });

  test("only an explicit null clears a field", async () => {
    const { calls, client } = recording(echo(() => profile()));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await finance.execute({ action_id: PROFILE, input: { ...setInput, tax_number: null }, context: context(), capability_snapshot: treasurer });
    expect(calls[1]!.body).toMatchObject({ tax_number: null, vat_id: VAT_ID });
  });

  test("a stored share or waiver the new body rules out is refused with its code until it is set to null (second reading 4)", async () => {
    const { input_tax_share_bp: _share, ...full } = setInput;
    const cases: [Record<string, JsonValue>, string][] = [
      [{ ...full, input_tax: "NONE" }, "tax_profile_share_invalid"],
      [{ ...full, input_tax: "NONE", vat_regime: "SMALL_BUSINESS", input_tax_share_bp: null }, "tax_profile_opt_out_invalid"],
    ];
    for (const [input, code] of cases) {
      const { calls, client } = recording(echo(() => profile({ small_business_opt_out_since: 2022 })));
      const finance = createK14ToolSet({ client, write_safety: allowWrites });
      const error = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer }).catch((cause: unknown) => cause);
      expect(error, code).toMatchObject({ code: "VALIDATION_FAILED", detail: code });
      expect(calls.filter((call) => call.method === "PUT")).toHaveLength(0);
    }
    const { calls, client } = recording(echo(() => profile({ small_business_opt_out_since: 2022 })));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await finance.execute({ action_id: PROFILE, input: { ...full, input_tax: "NONE", vat_regime: "SMALL_BUSINESS", input_tax_share_bp: null, small_business_opt_out_since: null }, context: context(), capability_snapshot: treasurer });
    expect(calls[1]!.body).toMatchObject({ input_tax_share_bp: null, small_business_opt_out_since: null, tax_number: TAX_NUMBER });
  });

  test("a masked or empty tax number or VAT id is refused before any call (second reading 5)", async () => {
    const cases: [Record<string, JsonValue>, string][] = [
      [{ tax_number: "...0001" }, "tax_profile_tax_number_invalid"],
      [{ tax_number: "..." }, "tax_profile_tax_number_invalid"],
      [{ tax_number: "" }, "tax_profile_tax_number_invalid"],
      [{ tax_number: "   " }, "tax_profile_tax_number_invalid"],
      // The service strips the value before storing it: a mask behind blanks is still a mask (third reading 1).
      [{ tax_number: " ...0001" }, "tax_profile_tax_number_invalid"],
      [{ tax_number: "\t...0001\n" }, "tax_profile_tax_number_invalid"],
      [{ vat_id: " ...9001" }, "tax_profile_vat_id_invalid"],
      // Whitespace as Python's str.strip() knows it, beyond JavaScript's trim() (fourth reading 1).
      [{ tax_number: "...0001" }, "tax_profile_tax_number_invalid"],
      [{ tax_number: "" }, "tax_profile_tax_number_invalid"],
      [{ tax_number: "...0001" }, "tax_profile_tax_number_invalid"],
      [{ vat_id: "...9001" }, "tax_profile_vat_id_invalid"],
      [{ vat_id: "...9001" }, "tax_profile_vat_id_invalid"],
      [{ vat_id: " " }, "tax_profile_vat_id_invalid"],
      [{ vat_id: "D".repeat(1001) }, "tax_profile_vat_id_invalid"],
      [{ small_business_opt_out_since: 1899 }, "tax_profile_opt_out_invalid"],
    ];
    for (const [extra, code] of cases) {
      const { calls, client } = recording(echo(() => profile()));
      const finance = createK14ToolSet({ client, write_safety: allowWrites });
      const error = await finance.execute({ action_id: PROFILE, input: { ...setInput, ...extra }, context: context(), capability_snapshot: treasurer }).catch((cause: unknown) => cause);
      expect(error, JSON.stringify(extra).slice(0, 40)).toMatchObject({ code: "VALIDATION_FAILED", detail: code });
      expect(publicToolError(context(), "https://mcp.comvenio.app", error, "write").structuredContent).toMatchObject({ detail: code });
      expect(calls).toHaveLength(0);
    }
  });

  test("without a stored profile of the year the omitted fields stay empty", async () => {
    const { calls, client } = recording((request) => { if (request.method === "GET") throw missing(); return echo(() => null)(request); });
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const answer = await finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: treasurer });
    expect(calls[1]!.body).toMatchObject({ tax_number: null, vat_id: null, small_business_opt_out_since: null });
    expect(answer.result).not.toHaveProperty("not_carried_over");
  });

  test("an inherited profile of an earlier year carries nothing over — every value it holds stands as a hint", async () => {
    const { calls, client } = recording(echo(() => profile({ year: 2026, stored: false, source_year: 2024, small_business_opt_out_since: 2022 })));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const { input_tax_share_bp: _share, ...full } = setInput;
    const answer = await finance.execute({ action_id: PROFILE, input: { ...full, input_tax: "NONE", vat_regime: "SMALL_BUSINESS" }, context: context(), capability_snapshot: treasurer });
    expect(calls[1]!.body).toMatchObject({ tax_number: null, vat_id: null, input_tax_share_bp: null, small_business_opt_out_since: null });
    expect(answer.result).toMatchObject({ not_carried_over: { source_year: 2024, fields: ["small_business_opt_out_since", "input_tax_share_bp", "tax_number", "vat_id"] } });
    expect(JSON.stringify(answer)).not.toContain(TAX_NUMBER);
  });

  test("an incomplete or foreign read answer writes nothing — a missing stored would turn the own profile into an inherited one (third reading 4)", async () => {
    const { stored: _stored, ...withoutStored } = profile();
    const { tax_number: _number, ...withoutNumber } = profile();
    const answers: Record<string, JsonValue>[] = [withoutStored, withoutNumber, profile({ year: 2025 }), profile({ source_year: "2026" }), profile({ stored: "true" }), profile({ vat_id: 42 })];
    for (const answer of answers) {
      const { calls, client } = recording((request) => (request.method === "GET" ? answer : profile()));
      const finance = createK14ToolSet({ client, write_safety: allowWrites });
      await expect(finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: treasurer }))
        .rejects.toMatchObject({ code: "CONFLICT", detail: "tax_profile_stored_invalid" });
      expect(calls.filter((call) => call.method === "PUT")).toHaveLength(0);
    }
  });

  test("every character Python's str.strip() removes counts as blank, U+FEFF does not (fourth reading 1)", async () => {
    // [c for c in range(0x110000) if chr(c).isspace()] in CPython.
    const python = [0x9, 0xa, 0xb, 0xc, 0xd, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000];
    for (const point of python) {
      const { calls, client } = recording(echo(() => profile()));
      const finance = createK14ToolSet({ client, write_safety: allowWrites });
      const blank = String.fromCodePoint(point);
      await expect(finance.execute({ action_id: PROFILE, input: { ...setInput, tax_number: `${blank}...0001${blank}` }, context: context(), capability_snapshot: treasurer }), point.toString(16))
        .rejects.toMatchObject({ detail: "tax_profile_tax_number_invalid" });
      expect(calls).toHaveLength(0);
    }
    const { calls, client } = recording(echo(() => profile()));
    await createK14ToolSet({ client, write_safety: allowWrites })
      .execute({ action_id: PROFILE, input: { ...setInput, tax_number: "﻿999/999/90003" }, context: context(), capability_snapshot: treasurer });
    expect(calls.filter((call) => call.method === "PUT")).toHaveLength(1);
  });

  test("a long run of blanks is refused by length first and never takes quadratic time (fifth reading 1)", async () => {
    for (const vatId of [`D${" ".repeat(300_000)}E`, `D${"\u0085".repeat(990)}E`]) {
      const { calls, client } = recording(echo(() => profile()));
      const finance = createK14ToolSet({ client, write_safety: allowWrites });
      const started = performance.now();
      const error = await finance.execute({ action_id: PROFILE, input: { ...setInput, vat_id: vatId }, context: context(), capability_snapshot: treasurer }).catch((cause: unknown) => cause);
      expect(performance.now() - started).toBeLessThan(250);
      if (vatId.length > 1000) {
        expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "tax_profile_vat_id_invalid" });
        expect(calls).toHaveLength(0);
      }
    }
  });

  test("a stored number in the mask form or blank is not carried over — no PUT (fourth reading 3)", async () => {
    const storedValues: Record<string, JsonValue>[] = [{ tax_number: "...0001" }, { vat_id: "" }, { tax_number: " ...0001" }];
    for (const stored of storedValues) {
      const { calls, client } = recording((request) => (request.method === "GET" ? profile(stored) : profile()));
      const finance = createK14ToolSet({ client, write_safety: allowWrites });
      // Nothing was written: a conflict with its code, never an unknown outcome (fifth reading 3).
      await expect(finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: treasurer }))
        .rejects.toMatchObject({ code: "CONFLICT", detail: "tax_profile_stored_invalid" });
      expect(calls.filter((call) => call.method === "PUT")).toHaveLength(0);
    }
  });

  test("the exported output schema takes both promised timestamp forms (fifth reading 4)", () => {
    const row = fullDomainOperationContracts().find((entry) => entry.action_id === PROFILE)!;
    const patterns: string[] = [];
    const formats: string[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (node === null || typeof node !== "object") return;
      const record = node as Record<string, unknown>;
      const properties = record.properties as Record<string, Record<string, unknown>> | undefined;
      const stamp = properties?.updated_at;
      if (stamp) {
        const options = (stamp.anyOf as Record<string, unknown>[] | undefined) ?? [stamp];
        for (const option of options) {
          if (typeof option.pattern === "string") patterns.push(option.pattern);
          if (typeof option.format === "string") formats.push(option.format);
        }
      }
      Object.values(record).forEach(walk);
    };
    walk(row.output_schema);
    expect(patterns.length).toBeGreaterThan(0);
    expect(formats).toEqual([]);
    for (const pattern of patterns) {
      for (const stamp of ["2026-12-06T10:00:00.123456", "2026-12-06T10:00:00Z", "2026-12-06T10:00:00.123456+00:00"]) expect(new RegExp(pattern, "u").test(stamp), stamp).toBe(true);
      for (const stamp of ["interner Vermerk", "2026-02-31T25:00:00", "2026-13-01T10:00:00", "2026-12-32T10:00:00", "2026-12-06T10:60:00"]) expect(new RegExp(pattern, "u").test(stamp), stamp).toBe(false);
    }
  });

  // Review 1edc32a6, finding 5: the exported pattern bounds the calendar itself — a provider that
  // checks only the exported schema refuses the same days as the local check.
  const exportedStampPatterns = (): RegExp[] => {
    const row = fullDomainOperationContracts().find((entry) => entry.action_id === PROFILE)!;
    const patterns: RegExp[] = [];
    // Every occurrence of a stamp, each with its own pattern (Gegenlesen 29eed0a7, 2).
    const occurrences: { key: string; patterns: number }[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (node === null || typeof node !== "object") return;
      const record = node as Record<string, unknown>;
      for (const key of ["updated_at", "profile_updated_at"]) {
        const stamp = (record.properties as Record<string, Record<string, unknown>> | undefined)?.[key];
        if (!stamp) continue;
        let found = 0;
        for (const option of (stamp.anyOf as Record<string, unknown>[] | undefined) ?? [stamp]) {
          if (typeof option.pattern === "string") { patterns.push(new RegExp(option.pattern, "u")); found++; }
        }
        occurrences.push({ key, patterns: found });
      }
      Object.values(record).forEach(walk);
    };
    walk(row.output_schema);
    // The single profile, the list entry and the preview: three stamps, none without its pattern.
    expect(occurrences.filter((o) => o.key === "updated_at").length).toBeGreaterThanOrEqual(2);
    expect(occurrences.filter((o) => o.key === "profile_updated_at").length).toBeGreaterThanOrEqual(1);
    expect(occurrences.filter((o) => o.patterns === 0)).toEqual([]);
    return patterns;
  };
  const showsStamp = async (stamp: string) => {
    const { client } = recording(() => profile({ updated_at: stamp }));
    return createK14ToolSet({ client, write_safety: allowWrites })
      .execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: auditor });
  };

  test("31 February with a valid time: refused by the exported pattern and the local check", async () => {
    for (const pattern of exportedStampPatterns()) expect(pattern.test("2026-02-31T10:00:00")).toBe(false);
    await expect(showsStamp("2026-02-31T10:00:00")).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  test("29 February of a leap year (2028): taken by the exported pattern and the local check", async () => {
    for (const pattern of exportedStampPatterns()) expect(pattern.test("2028-02-29T10:00:00")).toBe(true);
    await expect(showsStamp("2028-02-29T10:00:00")).resolves.toMatchObject({ status: "completed" });
  });

  test("29 February of a common year (2027): refused by the exported pattern and the local check", async () => {
    for (const pattern of exportedStampPatterns()) expect(pattern.test("2027-02-29T10:00:00")).toBe(false);
    await expect(showsStamp("2027-02-29T10:00:00")).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  test("the century rule: 2000 is a leap year, 1900 and 2100 are not", () => {
    for (const pattern of exportedStampPatterns()) {
      expect(pattern.test("2000-02-29T10:00:00")).toBe(true);
      expect(pattern.test("1900-02-29T10:00:00")).toBe(false);
      expect(pattern.test("2100-02-29T10:00:00")).toBe(false);
      for (const day of ["2026-04-30", "2026-04-31", "2026-06-31", "2026-09-31", "2026-11-31", "2026-12-31", "2026-02-28"]) {
        expect(pattern.test(`${day}T10:00:00`), day).toBe(!["2026-04-31", "2026-06-31", "2026-09-31", "2026-11-31"].includes(day));
      }
    }
  });

  test("updated_at must be a timestamp — free text there is not an answer (fourth reading 4)", async () => {
    // Free text, impossible times and impossible calendar days are refused (sixth reading 4).
    for (const stamp of ["interner Vermerk", "2026-02-31T25:00:00", "2026-02-31T10:00:00", "2026-13-01T10:00:00Z", "2026-12-06T10:60:00", "2026-12-06T10:00:61"]) {
      const { client } = recording(() => profile({ updated_at: stamp }));
      const finance = createK14ToolSet({ client, write_safety: allowWrites });
      await expect(finance.execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: auditor }), stamp)
        .rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    }
    for (const stamp of ["2026-12-06T10:00:00Z", "2026-12-06T10:00:00.123456+00:00", "2026-12-06T10:00:00.123456", "2028-02-29T23:59:59", null]) {
      const ok = recording(() => profile({ updated_at: stamp }));
      await createK14ToolSet({ client: ok.client, write_safety: allowWrites })
        .execute({ action_id: PROFILE, input: { club_id: clubId, operation: "show", year: 2026 }, context: context(), capability_snapshot: auditor });
    }
  });

  test("a set answer outside the contract is refused before it is kept — no free text in warnings (third reading 5)", async () => {
    const { client } = recording((request) => (request.method === "GET" ? profile() : profile({ warnings: ["Freitext mit Leerzeichen"] })));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  test("a read that fails for another reason writes nothing — and says so instead of an unknown outcome", async () => {
    const { calls, client } = recording((request) => {
      if (request.method === "GET") throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "x", request_id: context().request_id, retryable: true });
      return profile();
    });
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: treasurer })).rejects.toMatchObject({ code: "CONFLICT", detail: "tax_profile_read_failed" });
    expect(calls.filter((call) => call.method === "PUT")).toHaveLength(0);
  });

  test("view_finances may read the profile but never set it", async () => {
    const { calls, client } = recording(() => profile());
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: auditor }))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(calls).toHaveLength(0);
  });
});

describe("steuerprofil v1 § 7: recalculate (findings 3, 4)", () => {
  const input = { club_id: clubId, operation: "recalculate", year: 2027 };
  const confirmWith = (preview: { preview_id: string; confirmation_token: string }) => ({ ...input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } });
  type Preview = { preview_id: string; confirmation_token: string; safe_summary: string; impact_summary: string; effects: Record<string, JsonValue>[] };

  test("the preview names year, source, regime, input tax, share and the exact counters; it posts only after the confirmation", async () => {
    const { calls, client } = recording((request) => (request.method === "GET"
      ? profile({ year: 2027, stored: false, source_year: 2026 })
      : { recalculated: 12, unchanged: 3, locked_skipped: 1 }));
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
    const first = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer });
    expect(first.status).toBe("confirmation_required");
    // steuerprofil v2 § 3.7: the read and the free preview of the service, no write.
    expect(calls.map((call) => `${call.method} ${call.path} ${JSON.stringify(call.body ?? null)}`)).toEqual([
      `GET /clubs/${clubId}/tax-profiles/2027 null`, `POST /clubs/${clubId}/tax-profiles/2027/recalculate {"preview":true}`,
    ]);
    const preview = (first.result as { preview: Preview }).preview;
    expect(preview.effects).toContainEqual(expect.objectContaining({
      type: "vat_recalculation", year: 2027, profile_found: true, stored: false, source_year: 2026,
      vat_regime: "REGULAR", input_tax: "PARTIAL", input_tax_share_bp: 2500, locked_entries_skipped: true,
    }));
    for (const part of ["2027", "2026", "Regelbesteuerung", "anteilig 25,00 %", "Gesperrte Buchungen"]) expect(preview.safe_summary).toContain(part);
    expect(preview.safe_summary).toContain("Storno");
    // The service counts the walk beforehand (steuerprofil v2 § 3.6): the exact counters.
    expect((first.result as { preview: Record<string, JsonValue> }).preview).not.toHaveProperty("affected_known");
    expect(preview.effects).toContainEqual(expect.objectContaining({ type: "vat_recalculation", ...PREVIEW_COUNTS, data_revision: 4 }));
    expect(preview.safe_summary).toContain("Neu berechnet werden 12 Buchungen, unverändert bleiben 3, gesperrt und übersprungen 1, Stornos in anderen Jahren 2.");
    expect(preview.safe_summary).not.toContain("Anzahl erst nach Ausführung bekannt");
    expect(JSON.stringify(preview)).not.toContain(TAX_NUMBER);
    const done = await finance.execute({ action_id: PROFILE, input: confirmWith(preview), context: context(), capability_snapshot: treasurer });
    expect(done).toMatchObject({ status: "completed", result: { recalculated: 12, unchanged: 3, locked_skipped: 1 } });
    // The confirmation reads and previews again, then posts with the token of that preview.
    expect(calls.slice(2).map((call) => `${call.method} ${call.path} ${JSON.stringify(call.body ?? null)}`)).toEqual([
      `GET /clubs/${clubId}/tax-profiles/2027 null`, `POST /clubs/${clubId}/tax-profiles/2027/recalculate {"preview":true}`,
      `POST /clubs/${clubId}/tax-profiles/2027/recalculate {"preview_token":"t2027-p1-snone-r0-f0-d4"}`,
    ]);
  });

  test("entries that changed between preview and confirmation (another data revision) stop with a conflict and post nothing", async () => {
    let data = 4;
    const { calls, client } = recording((request) => (request.method === "GET" ? profile() : { recalculated: 1, unchanged: 0, locked_skipped: 0 }), {
      preview: (_request, mark) => ({ preview_token: `${mark.slice(1, -1)}-d${data}`, profile_etag: mark.slice(1, -1), data_revision: data, ...PREVIEW_COUNTS }),
    });
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
    const first = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer });
    data = 5;
    // The connector names the reason as the service would (review d3ed9f2a, 5).
    await expect(finance.execute({ action_id: PROFILE, input: confirmWith((first.result as { preview: Preview }).preview), context: context(), capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "CONFLICT", detail: "tax_recalculate_preview_stale", message: expect.stringContaining("neue Vorschau") });
    expect(writes(calls)).toHaveLength(0);
  });

  test("counters that changed under the same token stop the confirmed run (review d3ed9f2a, 1)", async () => {
    let counts = PREVIEW_COUNTS;
    const { calls, client } = recording(() => profile(), {
      preview: (_request, mark) => ({ preview_token: `${mark.slice(1, -1)}-d4`, profile_etag: mark.slice(1, -1), data_revision: 4, ...counts }),
    });
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
    const first = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer });
    // A reversal in the next year: the service counts one more change, its token stays.
    counts = { ...PREVIEW_COUNTS, would_recalculate: 13 };
    await expect(finance.execute({ action_id: PROFILE, input: confirmWith((first.result as { preview: Preview }).preview), context: context(), capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "CONFLICT", detail: "tax_recalculate_preview_stale" });
    expect(writes(calls)).toHaveLength(0);
  });

  test("only the exact preview of the bound club's finance service writes nothing (7b1dcac0, 2)", () => {
    const own = context();
    const free = { method: "POST" as const, service: "finance", path: `/clubs/${clubId}/tax-profiles/2027/recalculate`, context: own, body: { preview: true }, writes_nothing: true as const, redirect: "manual" as const };
    expect(writesNothing(free)).toBe(true);
    // Upper case of the same club is the same club.
    expect(writesNothing({ ...free, path: `/clubs/${clubId.toUpperCase()}/tax-profiles/2027/recalculate` })).toBe(true);
    for (const other of [
      { ...free, service: "member" }, { ...free, path: `/clubs/${otherClubId}/tax-profiles/2027/recalculate` },
      { ...free, method: "PUT" as const }, { ...free, body: { preview: true, preview_token: "x" } },
      { ...free, redirect: undefined }, { ...free, query: { a: "1" } }, { ...free, writes_nothing: undefined },
      // Only the club id ignores case, never the route (5dc333d0, 1).
      { ...free, path: `/clubs/${clubId}/tax-profiles/2027/RECALCULATE` }, { ...free, path: `/CLUBS/${clubId}/tax-profiles/2027/recalculate` },
    ]) expect(writesNothing(other)).toBe(false);
  });

  test("a confirmed binding of the earlier form names its mark: an unchanged profile reads as changed entries (7b1dcac0, 3)", () => {
    const current = { preview_token: "t2027-p1-snone-r0-f0-d5", profile_etag: "t2027-p1-snone-r0-f0", data_revision: 5, ...PREVIEW_COUNTS };
    expect(recalculationStale("tax_recalculate:t2027-p1-snone-r0-f0-d4", current, context())).toMatchObject({ detail: "tax_recalculate_preview_stale" });
    expect(recalculationStale("tax_recalculate:t2027-p2-snone-r0-f0-d4", current, context())).toMatchObject({ detail: "tax_profile_revision_mismatch" });
  });

  test("the preview POST follows no redirect (review d3ed9f2a, 2)", async () => {
    const { calls, client } = recording(() => profile());
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
    await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer });
    const previews = calls.filter(isPreview);
    expect(previews).toHaveLength(1);
    expect(previews[0]).toMatchObject({ redirect: "manual", writes_nothing: true });
  });

  test("the idempotency key of the run is bound to the confirmed token (review d3ed9f2a, 3)", async () => {
    const keyed: JsonValue[] = [];
    const recordingWrites = { async execute(request: { input: JsonValue }, mutation: () => Promise<JsonValue>) { keyed.push(request.input); return mutation(); } };
    const { client } = recording((request) => (request.method === "GET" ? profile() : { recalculated: 12, unchanged: 3, locked_skipped: 1 }));
    const finance = createK14ToolSet({ client, write_safety: recordingWrites, confirmation: new FinanceConfirmationPolicy() });
    const first = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer });
    await finance.execute({ action_id: PROFILE, input: confirmWith((first.result as { preview: Preview }).preview), context: context(), capability_snapshot: treasurer });
    expect(keyed).toEqual([expect.objectContaining({ operation: "recalculate", year: 2027, preview_binding: "tax_recalculate:t2027-p1-snone-r0-f0-d4:12-3-1-2" })]);
  });

  test("a preview counted at another mark than the read, or outside its form, gives no confirmable preview and posts nothing", async () => {
    const answers: ((mark: string) => JsonValue)[] = [
      // Changed between the read and the preview: the sentence would name another profile.
      (mark) => ({ preview_token: "t2027-p2-snone-r0-f0-d4", profile_etag: "t2027-p2-snone-r0-f0", data_revision: 4, ...PREVIEW_COUNTS, _: mark }),
      // A token that does not belong to its mark and data revision.
      (mark) => ({ preview_token: `${mark.slice(1, -1)}-d9`, profile_etag: mark.slice(1, -1), data_revision: 4, ...PREVIEW_COUNTS }),
      // A counter that is no count, a mark of another year, the v1 answer of an old service.
      (mark) => ({ preview_token: `${mark.slice(1, -1)}-d4`, profile_etag: mark.slice(1, -1), data_revision: 4, ...PREVIEW_COUNTS, would_recalculate: -1 }),
      () => ({ preview_token: "t2026-p1-snone-r0-f0-d4", profile_etag: "t2026-p1-snone-r0-f0", data_revision: 4, ...PREVIEW_COUNTS }),
      () => ({ recalculated: 12, unchanged: 3, locked_skipped: 1 }),
    ];
    for (const answer of answers) {
      const { calls, client } = recording(() => profile(), { preview: (_request, mark) => answer(mark) });
      const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
      const error = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer }).catch((cause: unknown) => cause);
      expect(isConnectorError(error) && ["CONFLICT", "UPSTREAM_UNAVAILABLE"].includes(error.code)).toBe(true);
      expect(writes(calls)).toHaveLength(0);
    }
  });

  test("a read without a usable mark gives no confirmable preview", async () => {
    for (const mark of [null, "*", "W/\"t2027-p1-snone-r0-f0\"", "\"t2026-p1-snone-r0-f0\""]) {
      const { calls, client } = recording(() => profile(), { mark: () => mark });
      const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
      await expect(finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(writes(calls)).toHaveLength(0);
    }
  });

  test("a profile that changed between preview and confirmation stops with a conflict and posts nothing", async () => {
    let inputTax = "FULL";
    const { calls, client } = recording((request) => (request.method === "GET"
      ? profile({ input_tax: inputTax, input_tax_share_bp: null, updated_at: inputTax === "FULL" ? "2026-12-06T10:00:00Z" : "2026-12-06T11:00:00Z" })
      : { recalculated: 1, unchanged: 0, locked_skipped: 0 }), { mark: () => markOf(2027, inputTax === "FULL" ? 1 : 2) });
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
    const first = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer });
    inputTax = "NONE";
    await expect(finance.execute({ action_id: PROFILE, input: confirmWith((first.result as { preview: Preview }).preview), context: context(), capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "CONFLICT", detail: "tax_profile_revision_mismatch", message: expect.stringContaining("Steuerprofil") });
    expect(writes(calls)).toHaveLength(0);
  });

  test("without any profile (404 tax_profile_missing) the preview says so — the entries keep open amounts", async () => {
    const { client } = recording(() => { throw missing(); });
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
    const first = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer });
    const preview = (first.result as { preview: Preview }).preview;
    expect(preview.effects).toContainEqual(expect.objectContaining({ type: "vat_recalculation", profile_found: false, vat_regime: null }));
    expect(preview.safe_summary).toContain("kein Steuerprofil");
  });

  test("a failed read, another 404 or a profile of another club gives no confirmable preview", async () => {
    const failures: (() => JsonValue)[] = [
      () => { throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "x", request_id: context().request_id, retryable: true }); },
      () => { throw createConnectorError({ code: "NOT_FOUND", message: "x", detail: "plan_not_found", request_id: context().request_id, retryable: false }); },
      () => { throw createConnectorError({ code: "NOT_FOUND", message: "x", request_id: context().request_id, retryable: false }); },
      () => profile({ club_id: otherClubId }),
    ];
    for (const failure of failures) {
      const { calls, client } = recording(failure);
      const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
      const error = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer }).catch((cause: unknown) => cause);
      expect(isConnectorError(error)).toBe(true);
      expect(writes(calls)).toHaveLength(0);
    }
  });
});

describe("steuerprofil v1 § 7: club and department (finding 5)", () => {
  test("no operation of the tax profile in a department context; it is not even listed there", async () => {
    const { calls, client } = recording(() => []);
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const department = context({ department_id: departmentId });
    const scoped = snapshot({ manage_finances: true }, { department_ids: [departmentId] });
    for (const input of [{ club_id: clubId, operation: "list" }, { club_id: clubId, operation: "show", year: 2026 }, setInput]) {
      await expect(finance.execute({ action_id: PROFILE, input, context: department, capability_snapshot: scoped }))
        .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    }
    expect(calls).toHaveLength(0);
    const visible = finance.listVisible({ context: department, capability_snapshot: scoped }).map((definition) => definition.action_id);
    expect(visible).not.toContain(PROFILE);
    expect(visible).toContain(VALUES);
    expect(finance.listVisible({ context: context(), capability_snapshot: treasurer }).map((definition) => definition.action_id)).toContain(PROFILE);
  });

  test("a department named in the input is refused too, even in the club-wide context", async () => {
    const { calls, client } = recording(() => profile());
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({ action_id: PROFILE, input: { ...setInput, department_id: departmentId }, context: context(), capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toHaveLength(0);
  });
});

describe("steuerprofil v1 § 2: tax values (finding 6)", () => {
  const row = { key: "VAT_RATE_STANDARD", value: 1900, valid_from: "2007-01-01", valid_until: null, source: "§ 12 Abs. 1 UStG", note: null };

  test("tax_values passes `on` as the query and types the rows of § 2", async () => {
    const { calls, client } = recording(() => [row]);
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const on = await finance.execute({ action_id: VALUES, input: { club_id: clubId, operation: "list", on: "2026-07-01" }, context: context(), capability_snapshot: auditor });
    await finance.execute({ action_id: VALUES, input: { club_id: clubId, operation: "list" }, context: context(), capability_snapshot: auditor });
    expect(calls[0]).toMatchObject({ method: "GET", path: "/tax-values", query: { on: "2026-07-01" } });
    expect(calls[1]!.query).toBeUndefined();
    expect(on.result).toEqual([row]);
  });

  test("a signed-in member without any finance right and without a finance scope reads them", async () => {
    const { client } = recording(() => [row]);
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const readOnly = context({ scopes: ["club.read", "role.read.self"] });
    expect(finance.listVisible({ context: readOnly, capability_snapshot: member }).map((definition) => definition.action_id)).toEqual([VALUES]);
    const answer = await finance.execute({ action_id: VALUES, input: { club_id: clubId, operation: "list" }, context: readOnly, capability_snapshot: member });
    expect(answer.result).toEqual([row]);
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
    // steuerprofil v2 § 3.7 (CLI follow-up of stage v2a).
    "tax_profile_needs_v2", "tax_profile_revision_mismatch", "tax_recalculate_preview_stale",
  ];

  test("every code of §§ 1–5 as the service writes it is a reviewed finance code", () => {
    for (const code of codes) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
  });

  test("a refusal of the service reaches the customer as the bare code, never with the sentence", async () => {
    const refusal = (code: "VALIDATION_FAILED" | "CONFLICT", detail: string) => createConnectorError({ code, message: "x", detail, request_id: context().request_id, retryable: false });
    const { client } = recording((request) => {
      if (request.method === "GET") return profile();
      throw refusal("VALIDATION_FAILED", "tax_profile_share_invalid: PARTIAL input tax needs input_tax_share_bp between 1 and 9999");
    });
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const error = await finance.execute({ action_id: PROFILE, input: { ...setInput, input_tax_share_bp: -1 }, context: context(), capability_snapshot: treasurer }).catch((cause: unknown) => cause);
    expect(isConnectorError(error) && error.code).toBe("VALIDATION_FAILED");
    const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write");
    expect(shown.structuredContent).toMatchObject({ detail: "tax_profile_share_invalid" });
    expect(JSON.stringify(shown)).not.toContain("between 1 and 9999");
    const closed = publicToolError(context(), "https://mcp.comvenio.app",
      refusal("CONFLICT", "tax_profile_year_closed: The club holds a closed finance plan of 2027, which takes the profile of 2026, — reopen it first"), "write");
    expect(closed.structuredContent).toMatchObject({ detail: "tax_profile_year_closed" });
  });

  test("only tax_profile_missing of the tax profile passes as the reason of a NOT_FOUND (second reading 11)", () => {
    const notFound = (detail: string, actionId?: string) => publicToolError(context(), "https://mcp.comvenio.app",
      createConnectorError({ code: "NOT_FOUND", message: "x", detail, request_id: context().request_id, retryable: false }), "read", actionId);
    expect(notFound("tax_profile_missing", PROFILE).structuredContent).toMatchObject({ detail: "tax_profile_missing" });
    expect(notFound("plan_not_found", PROFILE).structuredContent).not.toHaveProperty("detail");
    expect(notFound("tax_profile_missing", "cai.finance.25.entry_correction").structuredContent).not.toHaveProperty("detail");
    expect(notFound("tax_profile_missing").structuredContent).not.toHaveProperty("detail");
  });
});

// Gegenlesen 98d46ef7, findings 1 and 3: a 409 tax_profile_needs_v2 in the contract form reaches
// the customer as CONFLICT with the bare code and the sentence that nothing was written — for
// list, show, set (its read before the PUT and the PUT itself) and recalculate (preview and
// confirmation), down to the CLI's terminal text and --json.
describe("steuerprofil v2 § 3.7: tax_profile_needs_v2 to the customer", () => {
  const needsV2 = () => createConnectorError({
    code: "CONFLICT", message: "x", request_id: context().request_id, retryable: false,
    detail: "tax_profile_needs_v2: The tax profile of 2026 cannot be shown in v1 (regime_changes_in_year) — read and write it over v2",
  });
  const recalc = { club_id: clubId, operation: "recalculate", year: 2026 };

  async function refused(answer: (request: ComvenioApiRequest) => JsonValue, input: Record<string, JsonValue>, effect: "read" | "write") {
    const { calls, client } = recording(answer);
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
    const capability = effect === "read" ? auditor : treasurer;
    const error = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: capability }).catch((cause: unknown) => cause);
    return { error, calls };
  }

  function expectShown(error: unknown, effect: "read" | "write") {
    expect(isConnectorError(error) && error.code).toBe("CONFLICT");
    const tool = publicToolError(context(), "https://mcp.comvenio.app", error, effect, PROFILE);
    expect(tool.structuredContent).toMatchObject({ code: "CONFLICT", detail: "tax_profile_needs_v2" });
    expect(String(tool.structuredContent!.message).split("Es wurde nichts geschrieben.")).toHaveLength(2);
    expect(JSON.stringify(tool)).not.toContain("regime_changes_in_year");
    const de = toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "de" });
    expect(formatCliError(de)).toContain("Es wurde nichts geschrieben.");
    expect(formatCliError(de)).toContain("tax_profile_needs_v2");
    expect(JSON.stringify(de)).toContain("Es wurde nichts geschrieben.");
    expect(formatCliError(toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "en" }))).toContain("Nothing was written.");
  }

  test("list and show", async () => {
    const inputs: Record<string, JsonValue>[] = [{ club_id: clubId, operation: "list" }, { club_id: clubId, operation: "show", year: 2026 }];
    for (const input of inputs) {
      const { error } = await refused(() => { throw needsV2(); }, input, "read");
      expectShown(error, "read");
    }
  });

  test("set: refused on the read before the PUT and on the PUT itself", async () => {
    const onRead = await refused(() => { throw needsV2(); }, setInput, "write");
    expectShown(onRead.error, "write");
    expect(onRead.calls.filter((call) => call.method === "PUT")).toHaveLength(0);
    const onPut = await refused((request) => { if (request.method === "GET") return profile(); throw needsV2(); }, setInput, "write");
    expectShown(onPut.error, "write");
  });

  test("recalculate: refused on the preview read and on the confirmed POST", async () => {
    const onPreview = await refused(() => { throw needsV2(); }, recalc, "write");
    expectShown(onPreview.error, "write");
    expect(onPreview.calls.filter((call) => call.method === "POST")).toHaveLength(0);

    const { client } = recording((request) => { if (request.method === "GET") return profile(); throw needsV2(); });
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
    const first = await finance.execute({ action_id: PROFILE, input: recalc, context: context(), capability_snapshot: treasurer });
    const preview = (first.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
    const error = await finance.execute({
      action_id: PROFILE, input: { ...recalc, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } },
      context: context(), capability_snapshot: treasurer,
    }).catch((cause: unknown) => cause);
    expectShown(error, "write");
  });
});

// steuerprofil v2 § 3.4/3.7: the refusals of the conditional write and of the bound run reach
// the customer as the reviewed code with its fixed sentence, never with the service's text.
describe("steuerprofil v2 § 3.7: stale mark and stale preview to the customer", () => {
  const conflict = (detail: string) => createConnectorError({ code: "CONFLICT", message: "x", request_id: context().request_id, retryable: false, detail });
  const mismatch = () => conflict('tax_profile_revision_mismatch: The profile of 2026 changed since it was read (now "t2026-p9-snone-r0-f0") — read it again');
  const stale = () => conflict("tax_recalculate_preview_stale: Entries of 2026 changed since the preview (now data revision 7) — preview again");
  const recalc = { club_id: clubId, operation: "recalculate", year: 2026 };

  function expectShown(error: unknown, code: string, de: string, en: string, hidden: string) {
    expect(isConnectorError(error) && error.code).toBe("CONFLICT");
    const tool = publicToolError(context(), "https://mcp.comvenio.app", error, "write", PROFILE);
    expect(tool.structuredContent).toMatchObject({ code: "CONFLICT", detail: code });
    expect(String(tool.structuredContent!.message).split(de)).toHaveLength(2);
    expect(JSON.stringify(tool)).not.toContain(hidden);
    expect(formatCliError(toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "de" }))).toContain(de);
    expect(formatCliError(toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "en" }))).toContain(en);
  }

  test("set: 409 tax_profile_revision_mismatch on the PUT", async () => {
    const { client } = recording((request) => { if (request.method === "GET") return profile(); throw mismatch(); });
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    const error = await finance.execute({ action_id: PROFILE, input: setInput, context: context(), capability_snapshot: treasurer }).catch((cause: unknown) => cause);
    expectShown(error, "tax_profile_revision_mismatch", "Das Steuerprofil wurde inzwischen geändert; bitte neu lesen.", "The tax profile changed meanwhile; read it again.", "t2026-p9");
  });

  test("recalculate: 409 on the confirmed POST, for a changed profile and for changed entries", async () => {
    const cases: [() => Error, string, string, string, string][] = [
      [mismatch, "tax_profile_revision_mismatch", "Das Steuerprofil wurde inzwischen geändert; bitte neu lesen.", "read it again.", "t2026-p9"],
      [stale, "tax_recalculate_preview_stale", "Buchungen des Jahres wurden seit der Vorschau geändert; bitte eine neue Vorschau erstellen.", "create a new preview.", "data revision 7"],
    ];
    for (const [refusal, code, de, en, hidden] of cases) {
      const { calls, client } = recording((request) => { if (request.method === "GET") return profile(); throw refusal(); });
      const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
      const first = await finance.execute({ action_id: PROFILE, input: recalc, context: context(), capability_snapshot: treasurer });
      const preview = (first.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
      const error = await finance.execute({
        action_id: PROFILE, input: { ...recalc, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } },
        context: context(), capability_snapshot: treasurer,
      }).catch((cause: unknown) => cause);
      expectShown(error, code, de, en, hidden);
      expect(writes(calls)).toHaveLength(1);
      expect(writes(calls)[0]!.body).toEqual({ preview_token: "t2026-p1-snone-r0-f0-d4" });
    }
  });

  test("a run without the token of a confirmed preview sends nothing", async () => {
    const { calls, client } = recording(() => profile());
    const { executeK14Operation } = await import("../src/tools/finance/handlers.ts");
    const error = await executeK14Operation(PROFILE, "recalculate", recalc, context(), client).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: "CONFLICT" });
    expect(writes(calls)).toHaveLength(0);
  });
});
