import { describe, expect, test } from "bun:test";

import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import { createConnectorError, isConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";
import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createComvenioApiClient } from "@comvenio/comvenio-client";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createK14ToolSet, HUB_ACTION_DEFINITIONS } from "../src/tools/finance/index.ts";
import { buildK14Preview } from "../src/tools/finance/preview.ts";
import type { K14ActionId } from "../src/tools/finance/types.ts";

// Contracts finanz-fluss v1 § 8 and v1.1a § 14 (party comvenio-cli): the reconciliation of a plan
// (cai.finance.28), the held rows and the deviations of a cash report (cai.finance.26), the cash
// shortfall cases (cai.finance.24) and the new codes of the service. The service is finance-service
// #155 (position kind) and #156 (money readers on the effective payment day).

const MONEY: K14ActionId = "cai.finance.24.money_account";
const REPORT: K14ActionId = "cai.finance.26.cash_report";
const RESULT: K14ActionId = "cai.finance.28.plan_result";

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const actorId = "44444444-4444-4444-8444-444444444444";
const planId = "55555555-5555-4555-8555-555555555555";
const reportId = "66666666-6666-4666-8666-666666666666";
const caseId = "abababab-abab-4bab-8bab-abababababab";
const accountId = "99999999-9999-4999-8999-999999999999";
const resolverId = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
const versionId = "efefefef-efef-4fef-8fef-efefefefefef";

const context = (): RequestContext => ({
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
});
const snapshot = (permissions: Record<string, boolean>): CapabilitySnapshot => ({
  member_id: actorId,
  subject_id: actorId,
  club_id: clubId,
  department_ids: [],
  permissions,
  sources: [],
  capability_version: "test-1",
  generated_at: "2026-12-08T00:00:00Z",
  observed_at: "2026-12-08T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
});
const treasurer = snapshot({ manage_finances: true });
const auditor = snapshot({ view_finances: true });
const allowWrites = { async execute(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };
const confirmAll = { async confirmOrPreview(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };

function recording(answer: (request: ComvenioApiRequest) => JsonValue) {
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> { calls.push(request); return answer(request) as T; },
  };
  return { calls, client };
}
const run = (client: ComvenioApiClient, action_id: K14ActionId, input: Record<string, JsonValue>, capability_snapshot = treasurer) =>
  createK14ToolSet({ client, write_safety: allowWrites, confirmation: confirmAll })
    .execute({ action_id, input: { club_id: clubId, ...input }, context: context(), capability_snapshot });

const shortfallCase = (club = clubId): JsonValue => ({
  id: caseId, club_id: club, money_account_id: accountId, first_day: "2026-03-02", last_day: "2026-03-04",
  lowest_balance_cents: -4500, shortfall_cents: 4500, causes: ["entry"], status: "RESOLVED_MANUALLY",
  responsible_user_id: actorId, counted_balance_cents: 0, counted_at: "2026-03-05T10:00:00Z", evidence_kind: "COUNT_PROTOCOL",
  receipt_file_id: null, substitute_reference: "Zählprotokoll 3/2026", resolution_reason: "Kasse gezählt",
  resolved_by: resolverId, resolved_at: "2026-03-05T11:00:00Z", revision: 2,
});

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}

describe("finanz-fluss v1.1a: operations and their routes", () => {
  const operation = (action: string, op: string) => HUB_ACTION_DEFINITIONS[action]!.operations[op]!;
  const routes = (action: string, op: string) => operation(action, op).backend_routes.map((route) => `${route.method} ${route.normalized_path_template}`);

  test("each new operation calls exactly the route of the service; reading needs no confirmation", () => {
    expect(routes(RESULT, "reconciliation")).toContain("GET /clubs/{club_id}/finance-plans/by-id/{plan_id}/reconciliation");
    expect(routes(REPORT, "deviations")).toContain("GET /reports/cash/{report_id}/deviations");
    expect(routes(MONEY, "shortfalls")).toContain("GET /clubs/{club_id}/finance/cash-shortfalls");
    expect(routes(MONEY, "shortfall_show")).toContain("GET /clubs/{club_id}/finance/cash-shortfalls/{case_id}");
    expect(routes(MONEY, "shortfall_versions")).toContain("GET /clubs/{club_id}/finance/cash-shortfalls/{case_id}/versions");
    expect(routes(MONEY, "shortfall_assign")).toContain("POST /clubs/{club_id}/finance/cash-shortfalls/{case_id}/assign");
    expect(routes(MONEY, "shortfall_resolve")).toContain("POST /clubs/{club_id}/finance/cash-shortfalls/{case_id}/resolve");
    expect(routes(MONEY, "shortfall_reopen")).toContain("POST /clubs/{club_id}/finance/cash-shortfalls/{case_id}/reopen");
    // The preview reads the case before the confirmation; the route contract names that read.
    expect(routes(MONEY, "shortfall_resolve")).toContain("GET /clubs/{club_id}/finance/cash-shortfalls/{case_id}");
    for (const [action, op] of [[RESULT, "reconciliation"], [REPORT, "deviations"], [MONEY, "shortfalls"], [MONEY, "shortfall_show"], [MONEY, "shortfall_versions"]] as const)
      expect(operation(action, op).execution_gate, op).toBe("inline");
    // A case resolved by hand no longer blocks the close of the year: confirmed by a human.
    expect(operation(MONEY, "shortfall_resolve").execution_gate).toBe("confirmation");
    expect(operation(MONEY, "shortfall_assign").execution_gate).toBe("write_safety");
    expect(operation(MONEY, "shortfall_reopen").execution_gate).toBe("write_safety");
  });

  test("reconciliation carries as_of and as_recorded as the query; a bad day never reaches the service", async () => {
    const { calls, client } = recording(() => ({ plan_id: planId, reconciled: true }));
    await run(client, RESULT, { operation: "reconciliation", plan_id: planId, as_of: "2026-12-31", as_recorded: "2027-01-15T08:00:00Z" });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/finance-plans/by-id/${planId}/reconciliation`]);
    expect(calls[0]?.query).toEqual({ as_of: "2026-12-31", as_recorded: "2027-01-15T08:00:00Z" });

    const bad = recording(() => ({}));
    // Each limit on its own (Gegenlesen c2f5d308 round 2, 10): hour, minute, second, offset, day.
    const wrongs: Record<string, string>[] = [
      { as_of: "31.12.2026" }, { as_of: "2026-02-31" }, { as_of: "2026-13-01" },
      { as_recorded: "2027-01-15T24:00:00Z" }, { as_recorded: "2027-01-15T23:60:00Z" }, { as_recorded: "2027-01-15T23:59:60Z" },
      { as_recorded: "2027-01-15T08:00:00+24:00" }, { as_recorded: "2027-01-15T08:00:00+01:60" }, { as_recorded: "2027-02-30T08:00:00Z" },
    ];
    for (const wrong of wrongs)
      await expect(run(bad.client, RESULT, { operation: "reconciliation", plan_id: planId, ...wrong }), JSON.stringify(wrong)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(bad.calls).toHaveLength(0);
  });

  test("entries passes as=current; deviations checks the report of the club first", async () => {
    const { calls, client } = recording((request): JsonValue => request.path === `/reports/cash/${reportId}`
      ? { id: reportId, club_id: clubId }
      : { report_id: reportId, deviations: [] });
    await run(client, REPORT, { operation: "entries", report_id: reportId, as: "current" });
    await run(client, REPORT, { operation: "deviations", report_id: reportId });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `GET /reports/cash/${reportId}`, `GET /reports/cash/${reportId}/entries`,
      `GET /reports/cash/${reportId}`, `GET /reports/cash/${reportId}/deviations`,
    ]);
    expect(calls[1]?.query).toEqual({ as: "current" });

    const foreign = recording(() => ({ id: reportId, club_id: otherClubId }));
    await expect(run(foreign.client, REPORT, { operation: "deviations", report_id: reportId })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(foreign.calls).toHaveLength(1);
  });

  test("shortfall cases: the list filters by status; who resolved or changed a case stays in the service", async () => {
    const { calls, client } = recording((request): JsonValue => request.path.endsWith("/versions")
      ? [{ id: versionId, case_id: caseId, revision: 2, action: "RESOLVE", origin: "ROUTE", reason_code: "manual", by: resolverId, at: "2026-03-05T11:00:00Z",
        before: { status: "OPEN", resolved_by: null }, after: { status: "RESOLVED_MANUALLY", resolved_by: resolverId } }]
      : [shortfallCase()]);
    const list = await run(client, MONEY, { operation: "shortfalls", status: "OPEN" });
    expect(calls[0]?.path).toBe(`/clubs/${clubId}/finance/cash-shortfalls`);
    expect(calls[0]?.query).toEqual({ status: "OPEN" });
    const shown = JSON.stringify(list.result);
    expect(shown).toContain("responsible_user_id");
    expect(shown).not.toContain("resolved_by");

    const versions = await run(client, MONEY, { operation: "shortfall_versions", case_id: caseId });
    const text = JSON.stringify(versions.result);
    expect(text).not.toContain('"by"');
    expect(text).not.toContain("resolved_by");
    // The value itself, not only the field name: the resolver appears nowhere (Gegenlesen c2f5d308, 8).
    expect(text).not.toContain(resolverId);
    expect(shown).not.toContain(resolverId);
    expect(text).toContain("RESOLVED_MANUALLY");
  });

  test("an answer for another case is dropped: versions carry no club, only their case (Gegenlesen c2f5d308, 9)", async () => {
    const otherCase = "12121212-1212-4212-8212-121212121212";
    const versions = recording(() => [{ id: versionId, case_id: otherCase, revision: 1, action: "OPEN", origin: "SERVICE", reason_code: "sync", at: "2026-03-02T00:00:00Z" }]);
    await expect(run(versions.client, MONEY, { operation: "shortfall_versions", case_id: caseId })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    const show = recording(() => ({ ...(shortfallCase() as Record<string, JsonValue>), id: otherCase }));
    await expect(run(show.client, MONEY, { operation: "shortfall_show", case_id: caseId })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    // One case answers as that case: an empty list proves nothing (round 2, 6).
    for (const op of ["shortfall_show", "shortfall_reopen"]) {
      const empty = recording(() => []);
      await expect(run(empty.client, MONEY, { operation: op, case_id: caseId, ...(op === "shortfall_reopen" ? { reason: "Zählung falsch" } : {}) }), op).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    }
  });

  test("shortfall cases need „Finanzen verwalten“, also to read; a case of another club is dropped", async () => {
    const { calls, client } = recording(() => [shortfallCase()]);
    await expect(run(client, MONEY, { operation: "shortfalls" }, auditor)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(calls).toHaveLength(0);

    const foreign = recording(() => shortfallCase(otherClubId));
    await expect(run(foreign.client, MONEY, { operation: "shortfall_show", case_id: caseId })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });

  test("assign, resolve and reopen send the body the service reads", async () => {
    const { calls, client } = recording(() => shortfallCase());
    await run(client, MONEY, { operation: "shortfall_assign", case_id: caseId, responsible_user_id: actorId });
    await run(client, MONEY, { operation: "shortfall_assign", case_id: caseId, responsible_user_id: null });
    const evidence = { counted_balance_cents: 0, counted_at: "2026-03-05T10:00:00Z", resolution_reason: "Kasse gezählt", evidence_kind: "COUNT_PROTOCOL", substitute_reference: "Zählprotokoll 3/2026" };
    await run(client, MONEY, { operation: "shortfall_resolve", case_id: caseId, data: evidence });
    await run(client, MONEY, { operation: "shortfall_reopen", case_id: caseId, reason: "Zählung war falsch" });
    const writes = calls.filter((call) => call.method === "POST");
    expect(writes.map((call) => call.path)).toEqual([
      `/clubs/${clubId}/finance/cash-shortfalls/${caseId}/assign`, `/clubs/${clubId}/finance/cash-shortfalls/${caseId}/assign`,
      `/clubs/${clubId}/finance/cash-shortfalls/${caseId}/resolve`, `/clubs/${clubId}/finance/cash-shortfalls/${caseId}/reopen`,
    ]);
    expect(writes.map((call) => call.body)).toEqual([{ responsible_user_id: actorId }, { responsible_user_id: null }, evidence, { reason: "Zählung war falsch" }]);

    const short = recording(() => ({}));
    await expect(run(short.client, MONEY, { operation: "shortfall_reopen", case_id: caseId, reason: "x" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(short.calls).toHaveLength(0);
  });

  test("the preview of a manual resolution names the case and the count; a case of another club shows nothing", async () => {
    const definition = HUB_ACTION_DEFINITIONS[MONEY]!;
    const operation = definition.operations.shortfall_resolve!;
    const input = { club_id: clubId, operation: "shortfall_resolve", case_id: caseId, data: { counted_balance_cents: 0, counted_at: "2026-03-05T10:00:00Z", evidence_kind: "COUNT_PROTOCOL" } };
    const own = recording(() => ({ ...(shortfallCase() as Record<string, JsonValue>), status: "OPEN" }));
    const preview = await buildK14Preview(definition, operation, input, context(), own.client);
    expect(own.calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/finance/cash-shortfalls/${caseId}`]);
    expect(preview.effects).toContainEqual(expect.objectContaining({
      type: "cash_shortfall_resolution", case_read: true, first_day: "2026-03-02", last_day: "2026-03-04", shortfall_cents: 4500,
      status: "OPEN", counted_balance_cents: 0, evidence_kind: "COUNT_PROTOCOL", case_stops_blocking: true,
    }));
    // The visible sentence names days, amount and count: finance run confirms by itself (Gegenlesen c2f5d308, 1).
    expect(preview.safe_summary).toContain("2026-03-02");
    expect(preview.safe_summary).toContain("45,00 €");
    expect(preview.safe_summary).toContain("gezählt 0,00 €");
    expect(preview.safe_summary).toContain("andere offene Fälle der Kasse sperren weiter");

    // A case already resolved stops nothing, and the sentence says the service refuses (Gegenlesen c2f5d308, 2; round 2, 4).
    const done = recording(() => shortfallCase());
    const resolved = await buildK14Preview(definition, operation, input, context(), done.client);
    expect(resolved.effects).toContainEqual(expect.objectContaining({ type: "cash_shortfall_resolution", case_read: true, case_stops_blocking: false }));
    expect(resolved.safe_summary).toContain("ist nicht offen");
    expect(resolved.safe_summary).not.toContain("soll von Hand geklärt werden");

    // Free text typed as evidence kind or count time never reaches the dialog (round 2, 5).
    const typed = { ...input, data: { counted_balance_cents: 0, counted_at: "Max Mustermann", evidence_kind: "Max Mustermann" } };
    const own2 = recording(() => ({ ...(shortfallCase() as Record<string, JsonValue>), status: "OPEN" }));
    const shownTyped = await buildK14Preview(definition, operation, typed, context(), own2.client);
    expect(JSON.stringify(shownTyped)).not.toContain("Mustermann");

    // A case not read, or of another club, gets no confirmation at all (round 2, 2).
    const foreign = recording(() => shortfallCase(otherClubId));
    await expect(buildK14Preview(definition, operation, input, context(), foreign.client)).rejects.toMatchObject({ code: "CONFLICT" });
    const broken = recording(() => { throw new Error("read failed"); });
    await expect(buildK14Preview(definition, operation, input, context(), broken.client)).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("finanz-fluss v1.1a § 14: codes", () => {
  const NEW_CODES = [
    "payment_day_in_closed_period", "money_account_foreign", "report_not_approved",
    "cash_shortfall_open", "cash_shortfall_evidence_required", "cash_shortfall_reason_required",
    "cash_shortfall_transition_invalid", "cash_shortfall_filter_invalid",
    "position_kind_parent_mismatch", "position_kind_reason_required",
  ];

  test("every new refusal is a reviewed finance code and reaches the customer bare, without the day or account it names", () => {
    for (const code of NEW_CODES) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
    const cases = [
      ["VALIDATION_FAILED", `payment_day_in_closed_period: The payment day 2026-03-02 on the account ${accountId} lies in a closed period`],
      ["CONFLICT", `money_account_foreign: The account of this entry is no account of this club — ${accountId}`],
      ["VALIDATION_FAILED", "report_not_approved: Only an approved report holds rows — read it with as=current"],
      ["VALIDATION_FAILED", `cash_shortfall_open: The cash box ${accountId} was below zero on 2026-03-02`],
      ["VALIDATION_FAILED", "cash_shortfall_evidence_required: A shortfall is resolved by hand only with counted_at"],
      ["CONFLICT", `cash_shortfall_transition_invalid: Only an open case can be resolved by hand (${caseId})`],
    ] as const;
    for (const [code, detail] of cases) {
      const error = createConnectorError({ code, message: "x", detail, request_id: context().request_id, retryable: false });
      const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", MONEY);
      expect(shown.structuredContent, detail).toMatchObject({ code, detail: detail.split(":")[0] });
      expect(JSON.stringify(shown)).not.toContain(accountId);
      expect(JSON.stringify(shown)).not.toContain(caseId);
    }
  });

  test("cash_shortfall_not_found stays a 404 without a reason; switch_evidence_unavailable is not a free conflict code", () => {
    expect(FINANCE_DETAIL_CODES.has("cash_shortfall_not_found")).toBe(false);
    expect(FINANCE_DETAIL_CODES.has("switch_evidence_unavailable")).toBe(false);
    expect(publicReasonSentence("CONFLICT", "switch_evidence_unavailable", "de")).toContain("Es wurde nichts geschrieben.");
  });
});

describe("finanz-fluss v1.1a § 7: switch_evidence_unavailable (503, nothing written)", () => {
  const SENTENCE = "switch_evidence_unavailable: The evidence of the switch to the effective payment day could not be completed (FinanceLocked) — nothing was written, send the request again later";
  const answering = (detail: JsonValue) => createComvenioApiClient(
    { gatewayBaseUrl: "https://api.comvenio.app" },
    { fetch: async () => new Response(JSON.stringify({ detail }), { status: 503 }) },
  );
  const close = (client: ReturnType<typeof answering>, service: ComvenioApiRequest["service"] = "finance") =>
    client.request({ method: "POST", service, path: `/clubs/${clubId}/finance-plans/by-id/${planId}/close`, context: context(), body: {} });

  test("the client reads the finance 503 as a definite CONFLICT with the bare code", async () => {
    for (const detail of [SENTENCE, { code: "switch_evidence_unavailable" }, "switch_evidence_unavailable"]) {
      const error = await failure(close(answering(detail)));
      expect(error.code, JSON.stringify(detail)).toBe("CONFLICT");
      expect(error.retryable).toBe(false);
      expect(error.detail).toBe("switch_evidence_unavailable");
      expect(error.message).not.toContain("FinanceLocked");
    }
  });

  test("the same 503 of another service, or a finance 503 that only mentions the code, stays an outage", async () => {
    expect((await failure(close(answering(SENTENCE), "event"))).code).toBe("UPSTREAM_UNAVAILABLE");
    for (const detail of [
      { code: "content_service_unavailable", message: "switch_evidence_unavailable" },
      "The service is down - switch_evidence_unavailable may follow",
      "switch_evidence_unavailable_soon: not the switch rule",
    ]) expect((await failure(close(answering(detail)))).code, JSON.stringify(detail)).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("the connector names the code and says nothing was written; a write is not OUTCOME_UNKNOWN", async () => {
    const error = await failure(close(answering(SENTENCE)));
    const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", "cai.finance.22.plan_lifecycle");
    expect(shown.structuredContent).toMatchObject({ code: "CONFLICT", detail: "switch_evidence_unavailable" });
    expect(String(shown.structuredContent?.message)).toContain("Es wurde nichts geschrieben.");
    expect(JSON.stringify(shown)).not.toContain("OUTCOME_UNKNOWN");
    expect(JSON.stringify(shown)).not.toContain("FinanceLocked");
  });

  test("a conflict of the finance service that only begins with the code gets no sentence without the client's mark", () => {
    const error = createConnectorError({ code: "CONFLICT", message: "x", detail: SENTENCE, request_id: context().request_id, retryable: false });
    const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", "cai.finance.22.plan_lifecycle");
    expect(String(shown.structuredContent?.message)).not.toContain("Es wurde nichts geschrieben.");
  });
});
