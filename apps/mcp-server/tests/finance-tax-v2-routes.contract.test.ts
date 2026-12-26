import { describe, expect, test } from "bun:test";

import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createK14ToolSet, FinanceConfirmationPolicy, HUB_ACTION_DEFINITIONS, HUB_ACTION_SCHEMAS } from "../src/tools/finance/index.ts";
import { openingCorrectionBody } from "../src/tools/finance/opening-correction.ts";
import { FINANCE_AREAS } from "../../../src/commands/finance-connector.ts";

// Contract steuerprofil v2.2 § A (input tax keys), v2.4 § C (clarification cases) and v2 § 5
// (declarations towards the tax office): the routes of the finance-service as connector actions.

const CLARIFICATION = "cai.finance.49.tax_clarification";
const DECLARATION = "cai.finance.50.tax_declaration";
const KEY = "cai.finance.51.input_tax_key";
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const actorId = "44444444-4444-4444-8444-444444444444";
const caseId = "99999999-9999-4999-8999-999999999999";
const declarationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const keyId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const evidenceId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const departmentId = "88888888-8888-4888-8888-888888888888";

const context: RequestContext = {
  request_id: "77777777-7777-4777-8777-777777777777",
  surface: "mcp",
  provider: "anthropic",
  subject_id: actorId,
  oauth_grant_id: "22222222-2222-4222-8222-222222222222",
  club_id: clubId,
  department_id: null,
  scopes: ["finance.read", "finance.write"],
  capability_version: "test-1",
  locale: "de-DE",
  timezone: "Europe/Berlin",
};
function snapshot(permissions: Record<string, boolean>): CapabilitySnapshot {
  return {
    member_id: actorId, subject_id: actorId, club_id: clubId, department_ids: [], permissions, sources: [], capability_version: "test-1",
    generated_at: "2026-12-16T00:00:00Z", observed_at: "2026-12-16T00:00:00Z", expires_at: "2099-01-01T00:00:00Z",
  };
}
const manager = snapshot({ manage_finances: true });
const viewer = snapshot({ view_finances: true });
const allowWrites = { async execute(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };

function caseRow(extra: Record<string, JsonValue> = {}): Record<string, JsonValue> {
  return {
    id: caseId, kind: "DECLARATION_UNRESOLVED", revision: 3, source: { declaration_id: declarationId, kind: "SMALL_BUSINESS_WAIVER" },
    periods: ["2026-01", "2026-02"], affects: ["VAT"],
    cause: { status: "UNCONFIRMED", reasons: ["deadline"], effective_from: "2026-01-01", own_end: null, ordered_period: null, involved: [] },
    manual_resolution: true, amount_known_cents: null, status: "OPEN", resolved_amount_cents: null, resolved_tax_cents: null,
    resolution_reference: null, evidence_file_id: null, resolved_by: null, resolved_at: null, reason: null,
    created_at: "2026-12-10T09:00:00Z", updated_at: "2026-12-10T09:00:00Z", ...extra,
  };
}
function declarationRow(extra: Record<string, JsonValue> = {}): Record<string, JsonValue> {
  return {
    id: declarationId, club_id: clubId, kind: "SMALL_BUSINESS_WAIVER", effective_from: "2026-01-01", effective_until: null, declared_on: "2026-02-01",
    received_by_office_on: null, decisive_on: "2026-02-01", revokes_id: null, ordered_period: null, ground: null, activity_scope: null,
    confirmed_effective: false, document_file_id: null, authority_reference: "12345/678/90123", note: null, binding_until: "2030-12-31",
    status: { value: "EFFECTIVE", basis: "RULE_PENDING_ADVISOR", reasons: [] }, created_at: "2026-12-10T09:00:00Z", updated_at: null, ...extra,
  };
}
function keyRow(extra: Record<string, JsonValue> = {}): Record<string, JsonValue> {
  return {
    id: keyId, year: 2026, name: "Halle", method: "FLOOR_AREA", share_bp: 5000, provisional: true, area_total_m2: "100.00", area_deductible_m2: "50.00",
    reason: "Fläche", object_id: null, final_share_bp: null, finalized_at: null, finalized_by: null, created_at: "2026-12-10T09:00:00Z", updated_at: null,
    in_use: false, adjustment_cents: { value: null, basis: "RULE_PENDING_ADVISOR", reasons: ["no_events"] }, ...extra,
  };
}
function recording(answer: (request: ComvenioApiRequest) => JsonValue) {
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> { calls.push(request); return answer(request) as T; },
  };
  return { calls, client };
}
const toolSet = (client: ComvenioApiClient) => createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
const run = (finance: ReturnType<typeof toolSet>, action: string, input: Record<string, JsonValue>, snap: CapabilitySnapshot = manager, ctx: RequestContext = context) =>
  finance.execute({ action_id: action as never, input: { club_id: clubId, ...input }, context: ctx, capability_snapshot: snap });
const confirmWith = (preview: { preview_id: string; confirmation_token: string }) => ({ preview_id: preview.preview_id, confirmation_token: preview.confirmation_token });
const previewOf = (shown: { result: JsonValue }) => (shown.result as { preview: { preview_id: string; confirmation_token: string; summary: string; safe_summary: string; subject: string; effects: Array<Record<string, JsonValue>> } }).preview;
const lines = (calls: ComvenioApiRequest[]) => calls.map((call) => `${call.method} ${call.path}`);

describe("steuerprofil v2: Inventar, Routen, Scopes, Risiko", () => {
  test("drei Aktionen mit den Teiloperationen der drei Routen-Dateien", () => {
    expect(Object.keys(HUB_ACTION_DEFINITIONS[CLARIFICATION]!.operations).sort()).toEqual(["list", "reopen", "resolve", "show", "versions"]);
    expect(Object.keys(HUB_ACTION_DEFINITIONS[DECLARATION]!.operations).sort()).toEqual(["create", "delete", "list", "show", "update"]);
    expect(Object.keys(HUB_ACTION_DEFINITIONS[KEY]!.operations).sort()).toEqual(["create", "delete", "finalize", "list", "show", "turnover_suggestion", "update"]);
  });

  test("Routen exakt wie im Dienst; ein Lesen vor dem Ändern ist als Vorprüfung benannt", () => {
    const routes = (action: string, name: string) => HUB_ACTION_DEFINITIONS[action]!.operations[name]!.backend_routes.map((route) => `${route.method} ${route.normalized_path_template} ${route.purpose}`);
    const base = "/clubs/{club_id}/tax";
    expect(routes(CLARIFICATION, "list")).toEqual([`GET ${base}/clarifications read`]);
    expect(routes(CLARIFICATION, "show")).toEqual([`GET ${base}/clarifications/{clarification_id} read`]);
    expect(routes(CLARIFICATION, "versions")).toEqual([`GET ${base}/clarifications/{clarification_id}/versions read`]);
    expect(routes(CLARIFICATION, "resolve")).toEqual([`POST ${base}/clarifications/{clarification_id}/resolve mutation`]);
    expect(routes(CLARIFICATION, "reopen")).toEqual([`POST ${base}/clarifications/{clarification_id}/reopen mutation`]);
    expect(routes(DECLARATION, "list")).toEqual([`GET ${base}/declarations read`]);
    expect(routes(DECLARATION, "create")).toEqual([`POST ${base}/declarations mutation`]);
    expect(routes(DECLARATION, "update")).toEqual([`GET ${base}/declarations/{declaration_id} preflight`, `PUT ${base}/declarations/{declaration_id} mutation`]);
    expect(routes(DECLARATION, "delete")).toEqual([`DELETE ${base}/declarations/{declaration_id} mutation`]);
    expect(routes(KEY, "list")).toEqual([`GET ${base}/input-tax-keys read`]);
    expect(routes(KEY, "create")).toEqual([`POST ${base}/input-tax-keys mutation`]);
    expect(routes(KEY, "update")).toEqual([`GET ${base}/input-tax-keys/{key_id} preflight`, `PUT ${base}/input-tax-keys/{key_id} mutation`]);
    expect(routes(KEY, "delete")).toEqual([`DELETE ${base}/input-tax-keys/{key_id} mutation`]);
    expect(routes(KEY, "finalize")).toEqual([`POST ${base}/input-tax-keys/{key_id}/finalize mutation`]);
    expect(routes(KEY, "turnover_suggestion")).toEqual([`GET ${base}/input-tax-keys/{key_id}/turnover-suggestion read`]);
    // The clarification routes have no POST to create and no DELETE (v2.4 § C.1).
    const clarificationRoutes = Object.values(HUB_ACTION_DEFINITIONS[CLARIFICATION]!.operations).flatMap((operation) => operation.backend_routes);
    expect(clarificationRoutes.some((route) => route.method === "DELETE" || (route.normalized_path_template.endsWith("/clarifications") && route.method === "POST"))).toBe(false);
  });

  test("Lesen finance.read ohne Bestätigung; Schreiben finance.write; Löschen, Festschreiben und Erledigen von Hand mit Bestätigung", () => {
    const risk = (action: string, name: string) => {
      const operation = HUB_ACTION_DEFINITIONS[action]!.operations[name]!;
      return `${operation.required_scopes.join(",")} ${operation.risk_class} ${operation.execution_gate}`;
    };
    for (const [action, name] of [[CLARIFICATION, "list"], [CLARIFICATION, "show"], [CLARIFICATION, "versions"], [DECLARATION, "list"], [DECLARATION, "show"], [KEY, "list"], [KEY, "show"], [KEY, "turnover_suggestion"]] as const) {
      expect(risk(action, name)).toBe("finance.read read inline");
      expect(HUB_ACTION_DEFINITIONS[action]!.operations[name]!.permission_policy.any_of).toContain("view_finances");
    }
    for (const [action, name] of [[CLARIFICATION, "reopen"], [DECLARATION, "create"], [DECLARATION, "update"], [KEY, "create"], [KEY, "update"]] as const) {
      expect(risk(action, name)).toBe("finance.write reversible_write write_safety");
      expect(HUB_ACTION_DEFINITIONS[action]!.operations[name]!.permission_policy.any_of).toEqual(["manage_finances", "manage_club_settings"]);
    }
    for (const [action, name] of [[CLARIFICATION, "resolve"], [DECLARATION, "delete"], [KEY, "delete"], [KEY, "finalize"]] as const) {
      expect(risk(action, name)).toBe("finance.write critical_write confirmation");
    }
    // All three belong to the club as a whole (the profile, v2.1 § A).
    for (const action of [CLARIFICATION, DECLARATION, KEY]) {
      for (const operation of Object.values(HUB_ACTION_DEFINITIONS[action]!.operations)) expect(operation.permission_policy.department_scope).toBe("forbidden");
    }
  });

  test("die Bereiche heißen im CLI tax-clarification, tax-declaration und input-tax-key; die Codes der Routen stehen in FINANCE_DETAIL_CODES", () => {
    expect(FINANCE_AREAS["tax-clarification"]).toBe(CLARIFICATION);
    expect(FINANCE_AREAS["tax-declaration"]).toBe(DECLARATION);
    expect(FINANCE_AREAS["input-tax-key"]).toBe(KEY);
    for (const code of [
      "clarification_filter_invalid", "clarification_status_invalid", "clarification_reason_required", "clarification_reason_invalid", "clarification_resolution_incomplete",
      "clarification_resolution_invalid", "clarification_evidence_invalid", "clarification_resolved_by_source", "clarification_stale", "clarification_transition_invalid",
      "clarification_audit_failed", "tax_declaration_kind_invalid", "tax_declaration_effective_invalid", "tax_declaration_field_required", "tax_declaration_revokes_nothing",
      "tax_declaration_document_invalid", "tax_declaration_referenced", "input_tax_key_area_invalid", "input_tax_key_final", "input_tax_key_in_use", "input_tax_key_method_invalid",
      "input_tax_key_method_unspecified", "input_tax_key_name_taken", "input_tax_key_object_invalid", "input_tax_key_reason_required", "input_tax_key_share_invalid",
      "input_tax_key_whole_percent", "input_tax_key_year_invalid",
    ]) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
    // A 404 names nothing (like audit_assignment_not_found).
    for (const code of ["clarification_not_found", "tax_declaration_not_found", "input_tax_key_not_found"]) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(false);
  });
});

describe("Klärfälle (v2.4 § C)", () => {
  test("list mit Filtern period und status; Antwort ohne die Person, die erledigt hat", async () => {
    const { calls, client } = recording(() => [caseRow({ resolved_by: actorId, status: "RESOLVED_EXTERNALLY", resolution_reference: "Schreiben 12.12.", reason: "Bescheid liegt vor", resolved_at: "2026-12-12T10:00:00Z" })]);
    const answer = await run(toolSet(client), CLARIFICATION, { operation: "list", period: "2026-01", status: "RESOLVED_EXTERNALLY" }, viewer);
    expect(lines(calls)).toEqual([`GET /clubs/${clubId}/tax/clarifications`]);
    expect(calls[0]?.query).toEqual({ period: "2026-01", status: "RESOLVED_EXTERNALLY" });
    const rows = answer.result as Array<Record<string, JsonValue>>;
    expect(rows[0]).toMatchObject({ id: caseId, kind: "DECLARATION_UNRESOLVED", revision: 3, status: "RESOLVED_EXTERNALLY", reason: "Bescheid liegt vor" });
    expect(rows[0]).not.toHaveProperty("resolved_by");
  });

  test("list ohne Filter sendet keine Abfrage; ein Filter, der kein Zeitraum ist, wird vor dem Aufruf abgewiesen", async () => {
    const { calls, client } = recording(() => []);
    const finance = toolSet(client);
    await run(finance, CLARIFICATION, { operation: "list" });
    expect(calls[0]?.query ?? {}).toEqual({});
    await expect(run(finance, CLARIFICATION, { operation: "list", period: "Januar" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toHaveLength(1);
  });

  test("show und versions: Pfad mit Kennung, die Person fällt weg", async () => {
    const version = { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", clarification_id: caseId, revision: 2, action: "RESOLVE", origin: "ROUTE", reason_code: "manual", changed_fields: ["status", "reason"], before: { status: "OPEN", resolved_by: null }, after: { status: "RESOLVED_EXTERNALLY", resolved_by: actorId }, by: actorId, at: "2026-12-12T10:00:00Z" };
    const { calls, client } = recording((request) => (request.path.endsWith("/versions") ? [version] : caseRow()));
    const finance = toolSet(client);
    const shown = await run(finance, CLARIFICATION, { operation: "show", clarification_id: caseId });
    const versions = await run(finance, CLARIFICATION, { operation: "versions", clarification_id: caseId });
    expect(lines(calls)).toEqual([`GET /clubs/${clubId}/tax/clarifications/${caseId}`, `GET /clubs/${clubId}/tax/clarifications/${caseId}/versions`]);
    expect(shown.result).toMatchObject({ id: caseId, manual_resolution: true });
    const row = (versions.result as Array<Record<string, JsonValue>>)[0]!;
    expect(row).toMatchObject({ action: "RESOLVE", origin: "ROUTE", reason_code: "manual", revision: 2 });
    expect(row).not.toHaveProperty("by");
    expect(JSON.stringify(row)).not.toContain(actorId);
    await expect(run(finance, CLARIFICATION, { operation: "show", clarification_id: "../x" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  test("resolve: erst die Vorschau, nichts gesendet; die Bestätigung sendet genau den Rumpf aus § C.5", async () => {
    const { calls, client } = recording(() => caseRow({ status: "RESOLVED_EXTERNALLY", revision: 4, resolution_reference: "Schreiben vom 12.12.", reason: "Bescheid liegt vor", resolved_by: actorId }));
    const finance = toolSet(client);
    const input = { operation: "resolve", clarification_id: caseId, seen_revision: 3, status: "RESOLVED_EXTERNALLY", resolution_reference: "Schreiben vom 12.12.", evidence_file_id: evidenceId, reason: "Bescheid liegt vor" };
    const shown = await run(finance, CLARIFICATION, input);
    expect(calls).toHaveLength(0);
    expect(shown.status).toBe("confirmation_required");
    const preview = previewOf(shown);
    expect(preview.summary).toBe("tax-clarification: resolve");
    expect(preview.subject).toBe(caseId);
    expect(preview.effects.map((effect) => effect.type)).toEqual(["backend_mutation", "tax_clarification_resolve"]);
    expect(preview.safe_summary).toContain("Daten");
    const done = await run(finance, CLARIFICATION, { ...input, confirmation: confirmWith(preview) });
    expect(done.status).toBe("completed");
    expect(lines(calls)).toEqual([`POST /clubs/${clubId}/tax/clarifications/${caseId}/resolve`]);
    expect(calls[0]?.body).toEqual({ seen_revision: 3, status: "RESOLVED_EXTERNALLY", resolution_reference: "Schreiben vom 12.12.", evidence_file_id: evidenceId, reason: "Bescheid liegt vor" });
    expect(done.result).toMatchObject({ id: caseId, status: "RESOLVED_EXTERNALLY", revision: 4 });
    expect(done.result).not.toHaveProperty("resolved_by");
  });

  test("resolve: ein Status außerhalb der beiden erlaubten geht bis zum Dienst (dessen Code); die Beträge der Erledigung gibt es in v2b nicht", async () => {
    const { calls, client } = recording(() => caseRow());
    const finance = toolSet(client);
    // The schema takes any short text so the service answers clarification_status_invalid with its code.
    const shown = await run(finance, CLARIFICATION, { operation: "resolve", clarification_id: caseId, seen_revision: 3, status: "OPEN", reason: "x" });
    expect(shown.status).toBe("confirmation_required");
    await expect(run(finance, CLARIFICATION, { operation: "resolve", clarification_id: caseId, seen_revision: 3, status: "NOT_APPLICABLE", reason: "x", resolved_amount_cents: 100 })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(run(finance, CLARIFICATION, { operation: "resolve", clarification_id: caseId, status: "NOT_APPLICABLE", reason: "x" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toHaveLength(0);
  });

  test("resolve: die Bestätigung gilt nur für genau diese Eingabe", async () => {
    const { calls, client } = recording(() => caseRow());
    const finance = toolSet(client);
    const input = { operation: "resolve", clarification_id: caseId, seen_revision: 3, status: "NOT_APPLICABLE", reason: "gilt nicht" };
    const preview = previewOf(await run(finance, CLARIFICATION, input));
    await expect(run(finance, CLARIFICATION, { ...input, seen_revision: 4, confirmation: confirmWith(preview) })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    expect(calls).toHaveLength(0);
  });

  test("reopen: ohne Vorschau, POST mit seen_revision und Begründung; mit view_finances allein nicht erlaubt", async () => {
    const { calls, client } = recording(() => caseRow({ status: "OPEN", revision: 5 }));
    const finance = toolSet(client);
    const done = await run(finance, CLARIFICATION, { operation: "reopen", clarification_id: caseId, seen_revision: 4, reason: "Bescheid war falsch" });
    expect(done.status).toBe("completed");
    expect(lines(calls)).toEqual([`POST /clubs/${clubId}/tax/clarifications/${caseId}/reopen`]);
    expect(calls[0]?.body).toEqual({ seen_revision: 4, reason: "Bescheid war falsch" });
    await expect(run(finance, CLARIFICATION, { operation: "reopen", clarification_id: caseId, seen_revision: 4, reason: "x" }, viewer)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  test("im Abteilungskontext keine Klärfälle", async () => {
    const { calls, client } = recording(() => [caseRow()]);
    await expect(run(toolSet(client), CLARIFICATION, { operation: "list" }, manager, { ...context, department_id: departmentId })).rejects.toBeDefined();
    expect(calls).toHaveLength(0);
  });
});

describe("Erklärungen gegenüber dem Finanzamt (v2 § 5)", () => {
  test("list und show: das Aktenzeichen verlässt den Connector nur gekürzt", async () => {
    const { calls, client } = recording((request) => (request.path.endsWith(declarationId) ? declarationRow() : [declarationRow()]));
    const finance = toolSet(client);
    const listed = await run(finance, DECLARATION, { operation: "list" }, viewer);
    const shown = await run(finance, DECLARATION, { operation: "show", declaration_id: declarationId }, viewer);
    expect(lines(calls)).toEqual([`GET /clubs/${clubId}/tax/declarations`, `GET /clubs/${clubId}/tax/declarations/${declarationId}`]);
    for (const row of [(listed.result as Array<Record<string, JsonValue>>)[0]!, shown.result as Record<string, JsonValue>]) {
      expect(row).toMatchObject({ id: declarationId, kind: "SMALL_BUSINESS_WAIVER", decisive_on: "2026-02-01", binding_until: "2030-12-31", status: { value: "EFFECTIVE", reasons: [] } });
      expect(row.authority_reference).toBe("...0123");
    }
  });

  test("eine Erklärung eines anderen Vereins wird abgewiesen", async () => {
    const { client } = recording(() => declarationRow({ club_id: otherClubId }));
    await expect(run(toolSet(client), DECLARATION, { operation: "show", declaration_id: declarationId })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });

  test("create: POST mit genau den genannten Feldern", async () => {
    const { calls, client } = recording(() => declarationRow({ kind: "FILING_ORDER", ordered_period: "QUARTER", effective_from: "2026-07-01" }));
    const finance = toolSet(client);
    const done = await run(finance, DECLARATION, { operation: "create", kind: "FILING_ORDER", effective_from: "2026-07-01", ordered_period: "QUARTER", declared_on: "2026-06-20", note: "Bescheid vom Juni" });
    expect(done.status).toBe("completed");
    expect(lines(calls)).toEqual([`POST /clubs/${clubId}/tax/declarations`]);
    expect(calls[0]?.body).toEqual({ kind: "FILING_ORDER", effective_from: "2026-07-01", ordered_period: "QUARTER", declared_on: "2026-06-20", note: "Bescheid vom Juni" });
    expect(done.result).toMatchObject({ kind: "FILING_ORDER", ordered_period: "QUARTER" });
  });

  test("create: Pflichtfelder und Kalendertage werden vor dem Aufruf geprüft; fremde Felder sind kein Rumpf", async () => {
    const { calls, client } = recording(() => declarationRow());
    const finance = toolSet(client);
    for (const bad of ([{ kind: "SMALL_BUSINESS_WAIVER" }, { effective_from: "2026-01-01" }, { kind: "X", effective_from: "2026-02-31" }, { kind: "X", effective_from: "2026-01-01", status: "EFFECTIVE" }, { kind: "x y", effective_from: "2026-01-01" }] as Array<Record<string, JsonValue>>)) {
      await expect(run(finance, DECLARATION, { operation: "create", ...bad })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    }
    expect(calls).toHaveLength(0);
  });

  test("update: liest die gespeicherte Erklärung und behält, was der Aufruf nicht nennt; null leert ausdrücklich", async () => {
    const stored = declarationRow({ kind: "FLAT_RATE_23A_ELECTION", effective_from: "2026-01-01", declared_on: "2026-01-15", document_file_id: evidenceId, note: "alt", confirmed_effective: true });
    const { calls, client } = recording((request) => (request.method === "GET" ? stored : declarationRow({ note: "neu" })));
    const finance = toolSet(client);
    const done = await run(finance, DECLARATION, { operation: "update", declaration_id: declarationId, note: "neu", declared_on: null });
    expect(done.status).toBe("completed");
    expect(lines(calls)).toEqual([`GET /clubs/${clubId}/tax/declarations/${declarationId}`, `PUT /clubs/${clubId}/tax/declarations/${declarationId}`]);
    expect(calls[1]?.body).toEqual({
      kind: "FLAT_RATE_23A_ELECTION", effective_from: "2026-01-01", effective_until: null, declared_on: null, received_by_office_on: null, revokes_id: null,
      ordered_period: null, ground: null, activity_scope: null, confirmed_effective: true, document_file_id: evidenceId, authority_reference: "12345/678/90123", note: "neu",
    });
  });

  test("update: wechselt die Art, bleiben Ordnungszeitraum und Grund der alten Art nicht stehen", async () => {
    const stored = declarationRow({ kind: "FILING_ORDER", ordered_period: "MONTH" });
    const { calls, client } = recording((request) => (request.method === "GET" ? stored : declarationRow()));
    await run(toolSet(client), DECLARATION, { operation: "update", declaration_id: declarationId, kind: "MONTHLY_ELECTION_18_2A" });
    expect(calls[1]?.body).toMatchObject({ kind: "MONTHLY_ELECTION_18_2A", ordered_period: null, ground: null, revokes_id: null });
  });

  test("update: eine gespeicherte Erklärung eines anderen Vereins wird nicht überschrieben", async () => {
    const { calls, client } = recording(() => declarationRow({ club_id: otherClubId }));
    await expect(run(toolSet(client), DECLARATION, { operation: "update", declaration_id: declarationId, note: "x" })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(lines(calls)).toEqual([`GET /clubs/${clubId}/tax/declarations/${declarationId}`]);
  });

  test("delete: Vorschau, dann DELETE; die Antwort ist deleted", async () => {
    const { calls, client } = recording(() => null);
    const finance = toolSet(client);
    const shown = await run(finance, DECLARATION, { operation: "delete", declaration_id: declarationId });
    expect(calls).toHaveLength(0);
    const preview = previewOf(shown);
    expect(preview.summary).toBe("tax-declaration: delete");
    expect(preview.subject).toBe(declarationId);
    expect(preview.effects.map((effect) => effect.type)).toEqual(["backend_mutation", "tax_declaration_delete"]);
    const done = await run(finance, DECLARATION, { operation: "delete", declaration_id: declarationId, confirmation: confirmWith(preview) });
    expect(lines(calls)).toEqual([`DELETE /clubs/${clubId}/tax/declarations/${declarationId}`]);
    expect(done.result).toEqual({ deleted: true });
  });
});

describe("Aufteilungsschlüssel der Vorsteuer (v2.2 § A)", () => {
  test("list mit Jahr, show und turnover_suggestion", async () => {
    const suggestion = { key_id: keyId, year: 2026, value: null, basis: "RULE_PENDING_ADVISOR", reasons: ["no_events"], numerator_cents: null, denominator_cents: null, skipped_lines: [] };
    const { calls, client } = recording((request) => (request.path.endsWith("turnover-suggestion") ? suggestion : request.path.endsWith(keyId) ? keyRow() : [keyRow()]));
    const finance = toolSet(client);
    const listed = await run(finance, KEY, { operation: "list", year: 2026 }, viewer);
    const shown = await run(finance, KEY, { operation: "show", key_id: keyId }, viewer);
    const proposal = await run(finance, KEY, { operation: "turnover_suggestion", key_id: keyId }, viewer);
    expect(lines(calls)).toEqual([`GET /clubs/${clubId}/tax/input-tax-keys`, `GET /clubs/${clubId}/tax/input-tax-keys/${keyId}`, `GET /clubs/${clubId}/tax/input-tax-keys/${keyId}/turnover-suggestion`]);
    expect(calls[0]?.query).toEqual({ year: "2026" });
    expect((listed.result as Array<Record<string, JsonValue>>)[0]).toMatchObject({ id: keyId, method: "FLOOR_AREA", share_bp: 5000, in_use: false });
    expect(shown.result).toMatchObject({ area_total_m2: "100.00", adjustment_cents: { value: null, reasons: ["no_events"] } });
    expect(shown.result).not.toHaveProperty("finalized_by");
    expect(proposal.result).toMatchObject({ key_id: keyId, value: null, basis: "RULE_PENDING_ADVISOR", skipped_lines: [] });
  });

  test("create: POST mit den genannten Feldern des Rumpfs", async () => {
    const { calls, client } = recording(() => keyRow());
    const done = await run(toolSet(client), KEY, { operation: "create", year: 2026, name: "Halle", method: "FLOOR_AREA", area_total_m2: 100, area_deductible_m2: "50.00", reason: "Fläche", provisional: true });
    expect(done.status).toBe("completed");
    expect(lines(calls)).toEqual([`POST /clubs/${clubId}/tax/input-tax-keys`]);
    expect(calls[0]?.body).toEqual({ year: 2026, name: "Halle", method: "FLOOR_AREA", area_total_m2: 100, area_deductible_m2: "50.00", reason: "Fläche", provisional: true });
  });

  test("create: Jahr, Name und Methode sind Pflicht; fremde Felder (final_share_bp, in_use) sind kein Rumpf", async () => {
    const { calls, client } = recording(() => keyRow());
    const finance = toolSet(client);
    for (const bad of ([{ name: "a", method: "OTHER_ECONOMIC" }, { year: 2026, method: "OTHER_ECONOMIC" }, { year: 2026, name: "a" }, { year: 2026, name: "a", method: "OTHER_ECONOMIC", final_share_bp: 1 }, { year: 2026, name: "a", method: "OTHER_ECONOMIC", in_use: true }, { year: 2026, name: "", method: "OTHER_ECONOMIC" }] as Array<Record<string, JsonValue>>)) {
      await expect(run(finance, KEY, { operation: "create", ...bad })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    }
    expect(calls).toHaveLength(0);
  });

  test("update: behält Jahr, Name, Begründung und Flächen, die der Aufruf nicht nennt; bei FLOOR_AREA geht der abgeleitete Anteil nicht mit", async () => {
    const { calls, client } = recording((request) => (request.method === "GET" ? keyRow() : keyRow({ area_deductible_m2: "60.00" })));
    const done = await run(toolSet(client), KEY, { operation: "update", key_id: keyId, area_deductible_m2: 60 });
    expect(done.status).toBe("completed");
    expect(lines(calls)).toEqual([`GET /clubs/${clubId}/tax/input-tax-keys/${keyId}`, `PUT /clubs/${clubId}/tax/input-tax-keys/${keyId}`]);
    expect(calls[1]?.body).toEqual({ year: 2026, name: "Halle", method: "FLOOR_AREA", provisional: true, area_total_m2: "100.00", area_deductible_m2: 60, reason: "Fläche", object_id: null });
  });

  test("update: bei einem Umsatzschlüssel bleibt der Anteil, bei einem Wechsel zur Fläche gehen weder der alte Anteil noch fremde Flächen mit", async () => {
    const turnover = keyRow({ method: "TURNOVER_KEY", share_bp: 3000, area_total_m2: null, area_deductible_m2: null, reason: null });
    const first = recording((request) => (request.method === "GET" ? turnover : keyRow()));
    await run(toolSet(first.client), KEY, { operation: "update", key_id: keyId, name: "Umsatz" });
    expect(first.calls[1]?.body).toEqual({ year: 2026, name: "Umsatz", method: "TURNOVER_KEY", provisional: true, share_bp: 3000, reason: null, object_id: null });
    const second = recording((request) => (request.method === "GET" ? turnover : keyRow()));
    await run(toolSet(second.client), KEY, { operation: "update", key_id: keyId, method: "FLOOR_AREA", area_total_m2: 10, area_deductible_m2: 5, reason: "Fläche" });
    expect(second.calls[1]?.body).toEqual({ year: 2026, name: "Halle", method: "FLOOR_AREA", provisional: true, area_total_m2: 10, area_deductible_m2: 5, reason: "Fläche", object_id: null });
  });

  test("update: ein gespeicherter Schlüssel, der nicht lesbar ist, schreibt nichts", async () => {
    const { calls, client } = recording(() => "kein Schlüssel");
    await expect(run(toolSet(client), KEY, { operation: "update", key_id: keyId, name: "x" })).rejects.toBeDefined();
    expect(lines(calls)).toEqual([`GET /clubs/${clubId}/tax/input-tax-keys/${keyId}`]);
  });

  test("update: ist der gespeicherte Stand nicht lesbar, sagt die Antwort, dass nichts geschrieben wurde (B-2026-12-22-28-385)", async () => {
    for (const [action, input, stored, what] of [
      [KEY, { operation: "update", key_id: keyId, name: "x" }, "kein Schlüssel", "Der gespeicherte Schlüssel"],
      [DECLARATION, { operation: "update", declaration_id: declarationId, note: "x" }, declarationRow({ kind: null }), "Die gespeicherte Erklärung"],
    ] as const) {
      const { calls, client } = recording(() => stored as JsonValue);
      const refused = await run(toolSet(client), action, input as unknown as Record<string, JsonValue>).catch((cause: unknown) => cause);
      const answer = publicToolError(context, "https://example.test", refused, "write", action);
      expect(answer.structuredContent, action).toMatchObject({ code: "CONFLICT", notes: [`${what} ließ sich vor dem Schreiben nicht lesen; es wurde nichts geschrieben. Bitte erneut versuchen.`] });
      expect(JSON.stringify(answer.content), action).toContain("es wurde nichts geschrieben");
      expect(calls.map((call) => call.method), action).toEqual(["GET"]);
    }
  });

  test("eine Bestandskorrektur ohne bestätigte Vorschau nennt den Weg weiter (B-2026-12-22-28-385)", () => {
    let refused: unknown;
    try { openingCorrectionBody({ data: {} }, context); } catch (cause) { refused = cause; }
    expect(publicToolError(context, "https://example.test", refused, "write").structuredContent)
      .toMatchObject({ code: "CONFLICT", notes: ["Zur Bestandskorrektur fehlt die bestätigte Vorschau. Bitte erstelle eine neue Vorschau."] });
  });

  test("finalize: Vorschau nennt den Endanteil und dass der Schlüssel danach unveränderlich ist; die Bestätigung sendet share_bp", async () => {
    const { calls, client } = recording(() => keyRow({ final_share_bp: 4800, finalized_at: "2026-12-16T08:00:00Z", finalized_by: actorId }));
    const finance = toolSet(client);
    const input = { operation: "finalize", key_id: keyId, share_bp: 4800 };
    const shown = await run(finance, KEY, input);
    expect(calls).toHaveLength(0);
    const preview = previewOf(shown);
    expect(preview.summary).toBe("input-tax-key: finalize");
    expect(preview.safe_summary).toContain("4800");
    expect(preview.safe_summary).toContain("unveränderlich");
    expect(preview.effects.map((effect) => effect.type)).toEqual(["backend_mutation", "input_tax_key_finalize"]);
    const done = await run(finance, KEY, { ...input, confirmation: confirmWith(preview) });
    expect(lines(calls)).toEqual([`POST /clubs/${clubId}/tax/input-tax-keys/${keyId}/finalize`]);
    expect(calls[0]?.body).toEqual({ share_bp: 4800 });
    expect(done.result).toMatchObject({ final_share_bp: 4800 });
    expect(done.result).not.toHaveProperty("finalized_by");
  });

  test("delete: Vorschau, dann DELETE", async () => {
    const { calls, client } = recording(() => null);
    const finance = toolSet(client);
    const shown = await run(finance, KEY, { operation: "delete", key_id: keyId });
    const preview = previewOf(shown);
    expect(preview.summary).toBe("input-tax-key: delete");
    expect(preview.effects.map((effect) => effect.type)).toEqual(["backend_mutation", "input_tax_key_delete"]);
    const done = await run(finance, KEY, { operation: "delete", key_id: keyId, confirmation: confirmWith(preview) });
    expect(lines(calls)).toEqual([`DELETE /clubs/${clubId}/tax/input-tax-keys/${keyId}`]);
    expect(done.result).toEqual({ deleted: true });
  });

  test("ohne Schreib-Scope keine Vorschau; die Ausgabe-Schemas nehmen fremden Text nicht als Antwort", async () => {
    const { calls, client } = recording(() => null);
    await expect(run(toolSet(client), KEY, { operation: "delete", key_id: keyId }, manager, { ...context, scopes: ["finance.read"] })).rejects.toMatchObject({ code: "SCOPE_REQUIRED" });
    expect(calls).toHaveLength(0);
    for (const action of [CLARIFICATION, DECLARATION, KEY]) {
      expect(HUB_ACTION_SCHEMAS[action]!.output.safeParse({ detail: "free text" }).success).toBe(false);
    }
  });
});
