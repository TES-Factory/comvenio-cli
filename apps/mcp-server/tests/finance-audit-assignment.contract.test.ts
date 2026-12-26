import { describe, expect, test } from "bun:test";

import { createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createK14ToolSet, FinanceConfirmationPolicy, HUB_ACTION_DEFINITIONS } from "../src/tools/finance/index.ts";
import { FINANCE_AREAS } from "../../../src/commands/finance-connector.ts";

// Contract finance-audit-assignment v1 § 3, § 8: list, create (with preview and confirmation)
// and end of the assignment of a member to a budget year. GET /mine and the reading as an
// auditor are not part of the CLI.

const ACTION = "cai.finance.48.audit_assignment";
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const actorId = "44444444-4444-4444-8444-444444444444";
const planId = "55555555-5555-4555-8555-555555555555";
const userId = "66666666-6666-4666-8666-666666666666";
const assignmentId = "99999999-9999-4999-8999-999999999999";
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
    generated_at: "2026-12-15T00:00:00Z", observed_at: "2026-12-15T00:00:00Z", expires_at: "2099-01-01T00:00:00Z",
  };
}
const manager = snapshot({ manage_finances: true });
const allowWrites = { async execute(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };

function row(extra: Record<string, JsonValue> = {}): Record<string, JsonValue> {
  return {
    id: assignmentId, club_id: clubId, finance_plan_id: planId, plan_year: 2026, plan_label: "Haushalt 2026", user_id: userId,
    valid_until: "2027-03-31", active: true, has_finance_right: false, created_by: actorId, created_at: "2026-12-15T09:30:00Z",
    ended_by: null, ended_at: null, ...extra,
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
const run = (finance: ReturnType<typeof toolSet>, input: Record<string, JsonValue>, snap: CapabilitySnapshot = manager, ctx: RequestContext = context) =>
  finance.execute({ action_id: ACTION as never, input: { club_id: clubId, ...input }, context: ctx, capability_snapshot: snap });
const confirmWith = (preview: { preview_id: string; confirmation_token: string }) => ({ preview_id: preview.preview_id, confirmation_token: preview.confirmation_token });

describe("finance-audit-assignment: Inventar und Routen (§ 3, § 8)", () => {
  test("eine Aktion mit den Schritten der Verwaltung; nur ihre Routen (v2 § 12: finance-audit-link.contract.test.ts)", () => {
    const definition = HUB_ACTION_DEFINITIONS[ACTION]!;
    expect(definition.domain).toBe("finance");
    expect(Object.keys(definition.operations).sort()).toEqual(["access_events", "access_summary", "candidates", "create", "device_remove", "end", "extend", "list", "notice", "reissue"]);
    const base = "/clubs/{club_id}/finance/audit-assignments";
    const plan = "/clubs/{club_id}/finance-plans/by-id/{finance_plan_id}";
    const routes = (name: string) => definition.operations[name]!.backend_routes.map((route) => `${route.method} ${route.normalized_path_template}`);
    expect(routes("list")).toEqual([`GET ${base}`]);
    // v1.3 § 5: the preview of create reads the candidates and the plan; v2 § 12: the four-eyes setting of the club.
    expect(routes("create")).toEqual([`GET ${plan}/audit-candidates`, `GET ${plan}`, "GET /clubs/{club_id}/finance-settings", `POST ${base}`]);
    expect(routes("end")).toEqual([`POST ${base}/{assignment_id}/end`]);
    // v1.4 § 2.5 (resend) and v1.3 § 1.6 (candidates).
    expect(routes("notice")).toEqual([`POST ${base}/{assignment_id}/notice`]);
    expect(routes("candidates")).toEqual([`GET ${plan}/audit-candidates`]);
    // No GET /mine, and no reading as an auditor.
    expect(Object.values(definition.operations).flatMap((operation) => operation.backend_routes).some((route) => route.normalized_path_template.includes("mine"))).toBe(false);
  });

  test("Scopes, Risiko und Recht: lesen finance.read, schreiben finance.write mit Bestätigung, immer Schreibrecht des Vereins", () => {
    const operations = HUB_ACTION_DEFINITIONS[ACTION]!.operations;
    expect(operations.list).toMatchObject({ required_scopes: ["finance.read"], risk_class: "read", execution_gate: "inline" });
    expect(operations.create).toMatchObject({ required_scopes: ["finance.write"], risk_class: "critical_write", execution_gate: "confirmation" });
    expect(operations.end).toMatchObject({ required_scopes: ["finance.write"], risk_class: "critical_write", execution_gate: "confirmation" });
    expect(operations.notice).toMatchObject({ required_scopes: ["finance.write"], risk_class: "critical_write", execution_gate: "confirmation" });
    expect(operations.candidates).toMatchObject({ required_scopes: ["finance.read"], risk_class: "read", execution_gate: "inline" });
    for (const operation of Object.values(operations)) {
      // view_finances reaches nothing here: the list names persons (§ 3).
      expect(operation.permission_policy.any_of).toEqual(["manage_finances", "manage_club_settings"]);
      expect(operation.permission_policy.department_scope).toBe("forbidden");
    }
  });

  test("der Bereich heißt im CLI audit-assignment; die Codes aus § 3 stehen in FINANCE_DETAIL_CODES", () => {
    expect(FINANCE_AREAS["audit-assignment"]).toBe(ACTION);
    for (const code of ["audit_plan_is_draft", "audit_assignment_exists", "audit_evidence_pending", "audit_assignment_ended", "audit_assignment_date_invalid", "audit_assignee_not_member"]) {
      expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
    }
    // The 404 is not listed: it names nothing. The 503 member_service_unavailable is listed since v2 § 12.
    // v1.3 § 5 and v1.4 § 2: the new reasons of the assignment, the confirmation and the resend.
    for (const code of ["audit_assignee_not_independent", "plan_period_not_ended", "audit_label_assignee_only", "audit_notice_limit"]) {
      expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
    }
    expect(FINANCE_DETAIL_CODES.has("audit_assignment_not_found")).toBe(false);
    expect(FINANCE_DETAIL_CODES.has("member_service_unavailable")).toBe(true);
  });
});

describe("finance-audit-assignment: list", () => {
  test("GET ohne include_ended; Antwort mit Hinweis, wo die Person ein Finanzrecht hat; created_by fällt weg", async () => {
    const { calls, client } = recording(() => [row(), row({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", has_finance_right: true })]);
    const answer = await run(toolSet(client), { operation: "list" });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/finance/audit-assignments`]);
    expect(calls[0]?.query ?? {}).toEqual({});
    expect(answer.status).toBe("completed");
    const rows = answer.result as Array<Record<string, JsonValue>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: assignmentId, plan_year: 2026, plan_label: "Haushalt 2026", valid_until: "2027-03-31", active: true, has_finance_right: false });
    expect(rows[0]).not.toHaveProperty("created_by");
    expect(rows[0]).not.toHaveProperty("finance_right_note");
    expect(rows[1]).toMatchObject({ has_finance_right: true });
    expect(String(rows[1]?.finance_right_note)).toContain("begrenzt sie nicht");
  });

  test("include_ended wird als Abfrage gesendet; eine beendete Zeile trägt ended_at", async () => {
    const ended = row({ active: false, ended_at: "2026-12-16T08:00:00Z", ended_by: actorId });
    const { calls, client } = recording(() => [ended]);
    const answer = await run(toolSet(client), { operation: "list", include_ended: true });
    expect(calls[0]?.query).toEqual({ include_ended: "true" });
    expect((answer.result as Array<Record<string, JsonValue>>)[0]).toMatchObject({ active: false, ended_at: "2026-12-16T08:00:00Z" });
  });

  test("eine Zeile eines anderen Vereins wird abgewiesen", async () => {
    const { client } = recording(() => [row({ club_id: otherClubId })]);
    await expect(run(toolSet(client), { operation: "list" })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });

  test("mit view_finances allein ist die Liste nicht erlaubt; im Abteilungskontext auch nicht", async () => {
    const { calls, client } = recording(() => []);
    await expect(run(toolSet(client), { operation: "list" }, snapshot({ view_finances: true }))).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(run(toolSet(client), { operation: "list" }, manager, { ...context, department_id: departmentId })).rejects.toBeDefined();
    expect(calls).toHaveLength(0);
  });
});

describe("finance-audit-assignment: create mit Vorschau und Bestätigung", () => {
  const input = { operation: "create", finance_plan_id: planId, user_id: userId, valid_until: "2027-03-31" };

  test("der erste Aufruf zeigt die Vorschau und sendet nichts; erst die Bestätigung schreibt, mit genau dem Rumpf aus § 3", async () => {
    const { calls, client } = recording(() => row());
    const finance = toolSet(client);
    const shown = await run(finance, input);
    // The preview only reads (candidates and plan, v1.3 § 5); nothing is written.
    expect(calls.every((call) => call.method === "GET")).toBe(true);
    expect(shown.status).toBe("confirmation_required");
    const preview = (shown.result as { preview: { preview_id: string; confirmation_token: string; summary: string; safe_summary: string; effects: Array<Record<string, JsonValue>> } }).preview;
    expect(preview.summary).toBe("audit-assignment: create");
    expect(preview.safe_summary).toContain("2027-03-31");
    expect(preview.safe_summary).toContain("begrenzt die Zuweisung sie nicht");
    expect(preview.effects.map((effect) => effect.type)).toEqual(["backend_mutation", "audit_assignment_create"]);
    expect(preview.effects[1]).toMatchObject({ finance_plan_id: planId, user_id: userId, valid_until: "2027-03-31", read_only: true });

    const done = await run(finance, { ...input, confirmation: confirmWith(preview) });
    expect(done.status).toBe("completed");
    const posts = calls.filter((call) => call.method === "POST");
    expect(posts.map((call) => call.path)).toEqual([`/clubs/${clubId}/finance/audit-assignments`]);
    expect(posts[0]?.body).toEqual({ finance_plan_id: planId, user_id: userId, valid_until: "2027-03-31" });
    expect(done.result).toMatchObject({ id: assignmentId, active: true, has_finance_right: false });
  });

  test("die Bestätigung gilt nur für genau diese Eingabe", async () => {
    const { calls, client } = recording(() => row());
    const finance = toolSet(client);
    const shown = await run(finance, input);
    const preview = (shown.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
    await expect(run(finance, { ...input, valid_until: "2027-06-30", confirmation: confirmWith(preview) })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });

  test("Eingabe streng: fehlende oder fremde Felder und kein Kalendertag werden vor jedem Aufruf abgewiesen", async () => {
    const { calls, client } = recording(() => row());
    const finance = toolSet(client);
    const { user_id: _user, ...withoutUser } = input;
    for (const bad of [withoutUser, { ...input, valid_until: "2027-02-31" }, { ...input, valid_until: "31.03.2027" }, { ...input, user_id: "kein-uuid" }, { ...input, member_id: userId }]) {
      await expect(run(finance, bad)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    }
    expect(calls).toHaveLength(0);
  });

  test("Antwort eines anderen Vereins nach dem Schreiben wird nicht als Erfolg ausgegeben", async () => {
    const { client } = recording(() => row({ club_id: otherClubId }));
    const finance = toolSet(client);
    const shown = await run(finance, input);
    const preview = (shown.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
    await expect(run(finance, { ...input, confirmation: confirmWith(preview) })).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  test("ohne Schreib-Scope keine Vorschau", async () => {
    const { calls, client } = recording(() => row());
    await expect(run(toolSet(client), input, manager, { ...context, scopes: ["finance.read"] })).rejects.toMatchObject({ code: "SCOPE_REQUIRED" });
    expect(calls).toHaveLength(0);
  });
});

describe("finance-audit-assignment: end", () => {
  const input = { operation: "end", assignment_id: assignmentId };

  test("Vorschau, dann POST /{id}/end ohne Rumpffelder; Antwort active false", async () => {
    const { calls, client } = recording(() => row({ active: false, ended_at: "2026-12-16T08:00:00Z", ended_by: actorId }));
    const finance = toolSet(client);
    const shown = await run(finance, input);
    expect(calls).toHaveLength(0);
    expect(shown.status).toBe("confirmation_required");
    const preview = (shown.result as { preview: { preview_id: string; confirmation_token: string; subject: string; summary: string; safe_summary: string } }).preview;
    expect(preview.subject).toBe(assignmentId);
    expect(preview.summary).toBe("audit-assignment: end");
    expect(preview.safe_summary).toContain("lebt nicht wieder auf");

    const done = await run(finance, { ...input, confirmation: confirmWith(preview) });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`POST /clubs/${clubId}/finance/audit-assignments/${assignmentId}/end`]);
    expect(calls[0]?.body).toEqual({});
    expect(done.result).toMatchObject({ id: assignmentId, active: false, ended_at: "2026-12-16T08:00:00Z" });
  });

  test("eine Kennung, die keine UUID ist, geht nie in den Pfad", async () => {
    const { calls, client } = recording(() => row());
    await expect(run(toolSet(client), { operation: "end", assignment_id: "../../mine" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toHaveLength(0);
  });
});

// ── v1.3 § 1.5, § 1.6, § 5: independence in the list, candidates, may_confirm in the preview ─────
const candidatesPath = `/clubs/${clubId}/finance-plans/by-id/${planId}/audit-candidates`;
const planPath = `/clubs/${clubId}/finance-plans/by-id/${planId}`;
const candidate = (extra: Record<string, JsonValue> = {}): Record<string, JsonValue> => ({ user_id: userId, member_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", independent: true, not_independent_reason: null, ...extra });
const planRow = (extra: Record<string, JsonValue> = {}): Record<string, JsonValue> => ({ id: planId, club_id: clubId, year: 2026, period_start: "2026-01-01", period_end: "2026-12-31", ...extra });

describe("finance-audit-assignment v1.3: list und candidates", () => {
  test("list trägt independent, den Grund und den Stand des Hinweises", async () => {
    const { client } = recording(() => [
      row({ independent: true, not_independent_reason: null, notice_created_state: "QUEUED" }),
      row({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", independent: false, not_independent_reason: "BOOKED", notice_created_state: "FAILED" }),
    ]);
    const rows = (await run(toolSet(client), { operation: "list" })).result as Array<Record<string, JsonValue>>;
    expect(rows[0]).toMatchObject({ independent: true, not_independent_reason: null, notice_created_state: "QUEUED" });
    expect(rows[1]).toMatchObject({ independent: false, not_independent_reason: "BOOKED", notice_created_state: "FAILED" });
  });

  test("list nimmt die echte Antwort des Dienstes: notice ist null, alle Felder stehen, Zeitstempel mit Mikrosekunden", async () => {
    // AuditAssignmentListRead inherits notice (Optional, default None) from AuditAssignmentRead,
    // so the service sends "notice": null on every list row.
    const real = (extra: Record<string, JsonValue> = {}) => row({
      created_at: "2026-12-15T09:30:00.123456Z", ended_by: null, ended_at: null, notice: null,
      independent: true, not_independent_reason: null, notice_created_state: null, ...extra,
    });
    const { client } = recording(() => [real(), real({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", has_finance_right: true, notice_created_state: "NOT_CONFIGURED" })]);
    const rows = (await run(toolSet(client), { operation: "list" })).result as Array<Record<string, JsonValue>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).not.toHaveProperty("created_by");
    expect(rows[0]).toMatchObject({ independent: true, notice_created_state: null });
  });

  test("ein unbekannter Grund oder Stand wird nicht ausgegeben", async () => {
    const { client } = recording(() => [row({ independent: false, not_independent_reason: "Max Mustermann hat gebucht" })]);
    await expect(run(toolSet(client), { operation: "list" })).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  test("candidates: GET audit-candidates des Plans; nur user_id, member_id, independent und Grund", async () => {
    const { calls, client } = recording(() => [candidate({ roles: ["x"], display_name: "Name" }), candidate({ user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", independent: false, not_independent_reason: "FINANCE_RIGHT" })]);
    const answer = await run(toolSet(client), { operation: "candidates", finance_plan_id: planId });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET ${candidatesPath}`]);
    const rows = answer.result as Array<Record<string, JsonValue>>;
    expect(rows).toHaveLength(2);
    expect(Object.keys(rows[0]!).sort()).toEqual(["independent", "member_id", "not_independent_reason", "user_id"]);
    expect(rows[1]).toMatchObject({ independent: false, not_independent_reason: "FINANCE_RIGHT" });
  });

  test("candidates: ohne Schreibrecht verweigert, Plan-Kennung muss eine UUID sein", async () => {
    const { calls, client } = recording(() => []);
    await expect(run(toolSet(client), { operation: "candidates", finance_plan_id: planId }, snapshot({ view_finances: true }))).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(run(toolSet(client), { operation: "candidates", finance_plan_id: "../x" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toHaveLength(0);
  });
});

describe("finance-audit-assignment v1.3 § 5: may_confirm in der Vorschau von create", () => {
  const input = { operation: "create", finance_plan_id: planId, user_id: userId, valid_until: "2027-03-31" };
  async function previewOf(candidates: JsonValue | "fail", plan: JsonValue | "fail", extra: Record<string, JsonValue> = {}) {
    const { calls, client } = recording((request) => {
      const answer = request.path === candidatesPath ? candidates : request.path === planPath ? plan : row();
      if (answer === "fail") throw new Error("nicht lesbar");
      return answer;
    });
    const shown = await run(toolSet(client), { ...input, ...extra });
    const preview = (shown.result as { preview: { safe_summary: string; effects: Array<Record<string, JsonValue>> } }).preview;
    return { calls, preview, effect: preview.effects[1]! };
  }

  test("unabhängig und Zugang über das Ende des Zeitraums hinaus: may_confirm true, keine Warnung", async () => {
    const { calls, effect, preview } = await previewOf([candidate()], planRow());
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET ${candidatesPath}`, `GET ${planPath}`]);
    expect(effect).toMatchObject({ may_confirm: true, independent: true, period_end: "2026-12-31", confirm_hints: [] });
    expect(effect).not.toHaveProperty("may_mark_as_audited");
    // The person sees which year it is about, not only the id of the plan (B-2026-12-22-28-382).
    expect(preview.safe_summary).toContain(`darf den Plan für 2026 (${planId}) bis einschließlich 2027-03-31`);
    expect((await previewOf([candidate()], "fail")).preview.safe_summary).toContain(`darf den Plan ${planId} bis`);
    expect((await previewOf([candidate()], planRow({ club_id: otherClubId }))).preview.safe_summary).not.toContain("2026");
    expect(preview.safe_summary).toContain("2027-03-31");
    expect(preview.safe_summary).toContain("bestätigen");
  });

  test("valid_until nicht nach period_end: may_confirm false mit der Warnung der Web-App", async () => {
    for (const validUntil of ["2026-12-31", "2026-06-30"]) {
      const { effect, preview } = await previewOf([candidate()], planRow(), { valid_until: validUntil });
      expect(effect).toMatchObject({ may_confirm: false, confirm_hints: ["valid_until_not_after_period_end"] });
      expect(preview.safe_summary).toContain("kann die Person lesen, aber nicht bestätigen");
    }
  });

  test("befangene Person: may_confirm false, Grund genannt, ruht", async () => {
    const { effect, preview } = await previewOf([candidate({ independent: false, not_independent_reason: "CLOSED" })], planRow());
    expect(effect).toMatchObject({ may_confirm: false, independent: false, not_independent_reason: "CLOSED", confirm_hints: ["not_independent"] });
    expect(preview.safe_summary).toContain("nicht unabhängig");
    expect(preview.safe_summary.length).toBeLessThanOrEqual(1000);
  });

  test("Zeitraum ohne Ende: may_confirm false; beides kann zusammen gelten", async () => {
    const open = await previewOf([candidate()], planRow({ period_end: null }));
    expect(open.effect).toMatchObject({ may_confirm: false, period_end: null, confirm_hints: ["period_undefined"] });
    const both = await previewOf([candidate({ independent: false, not_independent_reason: "BOOKED" })], planRow(), { valid_until: "2026-12-31" });
    expect(both.effect.confirm_hints).toEqual(["not_independent", "valid_until_not_after_period_end"]);
  });

  test("nicht lesbar oder Person nicht in der Auswahl: may_confirm null, nie eine geratene Zahl", async () => {
    const unreadable = await previewOf("fail", "fail");
    expect(unreadable.effect).toMatchObject({ may_confirm: null, independent: null, period_end: null });
    expect(unreadable.effect.confirm_hints).toEqual(["independence_unknown", "period_unknown"]);
    const absent = await previewOf([candidate({ user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" })], planRow());
    expect(absent.effect).toMatchObject({ may_confirm: null, independent: null });
  });

  test("ein Plan eines anderen Vereins wird nicht gelesen", async () => {
    const { effect } = await previewOf([candidate()], planRow({ club_id: otherClubId }));
    expect(effect).toMatchObject({ may_confirm: null, period_end: null });
  });
});

describe("finance-audit-assignment v1.4: notice und das Feld notice", () => {
  test("create und end tragen notice; ein anderer Wert wird nicht ausgegeben", async () => {
    const created = recording((request) => (request.method === "GET" ? [] : row({ notice: "QUEUED" })));
    const finance = toolSet(created.client);
    const input = { operation: "create", finance_plan_id: planId, user_id: userId, valid_until: "2027-03-31" };
    const preview = ((await run(finance, input)).result as { preview: { preview_id: string; confirmation_token: string } }).preview;
    expect((await run(finance, { ...input, confirmation: confirmWith(preview) })).result).toMatchObject({ id: assignmentId, notice: "QUEUED" });

    const ended = recording(() => row({ active: false, ended_at: "2026-12-16T08:00:00Z", notice: "NOT_CONFIGURED" }));
    const endSet = toolSet(ended.client);
    const endInput = { operation: "end", assignment_id: assignmentId };
    const endPreview = ((await run(endSet, endInput)).result as { preview: { preview_id: string; confirmation_token: string } }).preview;
    expect((await run(endSet, { ...endInput, confirmation: confirmWith(endPreview) })).result).toMatchObject({ notice: "NOT_CONFIGURED" });

    const wrong = recording((request) => (request.method === "GET" ? [] : row({ notice: "SENT" })));
    const wrongSet = toolSet(wrong.client);
    const wrongPreview = ((await run(wrongSet, input)).result as { preview: { preview_id: string; confirmation_token: string } }).preview;
    await expect(run(wrongSet, { ...input, confirmation: confirmWith(wrongPreview) })).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  const input = { operation: "notice", assignment_id: assignmentId };
  test("Vorschau, dann POST /{id}/notice mit leerem Rumpf; Antwort mit notice", async () => {
    const { calls, client } = recording(() => row({ notice: "QUEUED", notice_created_state: "QUEUED" }));
    const finance = toolSet(client);
    const shown = await run(finance, input);
    expect(calls).toHaveLength(0);
    expect(shown.status).toBe("confirmation_required");
    const preview = (shown.result as { preview: { preview_id: string; confirmation_token: string; subject: string; summary: string; safe_summary: string } }).preview;
    expect(preview.subject).toBe(assignmentId);
    expect(preview.summary).toBe("audit-assignment: notice");
    expect(preview.safe_summary).toContain("höchstens 3");
    const done = await run(finance, { ...input, confirmation: confirmWith(preview) });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`POST /clubs/${clubId}/finance/audit-assignments/${assignmentId}/notice`]);
    expect(calls[0]?.body).toEqual({});
    expect(done.result).toMatchObject({ id: assignmentId, notice: "QUEUED" });
  });

  test("409 audit_assignment_ended und 429 audit_notice_limit behalten Art und Code", async () => {
    for (const [code, detail] of [["CONFLICT", "audit_assignment_ended"], ["RATE_LIMITED", "audit_notice_limit"]] as const) {
      const { calls, client } = recording((request) => {
        if (request.method === "POST") throw createConnectorError({ code, message: "abgelehnt", detail, request_id: context.request_id, retryable: false });
        return [];
      });
      const finance = toolSet(client);
      const preview = ((await run(finance, input)).result as { preview: { preview_id: string; confirmation_token: string } }).preview;
      await expect(run(finance, { ...input, confirmation: confirmWith(preview) })).rejects.toMatchObject({ code, detail });
      expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
    }
  });

  test("eine Kennung, die keine UUID ist, geht nie in den Pfad", async () => {
    const { calls, client } = recording(() => row());
    await expect(run(toolSet(client), { operation: "notice", assignment_id: "../../x" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toHaveLength(0);
  });
});

describe("finance-audit-assignment v1.3 § 2: audit_label_assignee_only (403)", () => {
  const LABEL_ACTION = "cai.finance.21.plan_period";
  const labelInput = { operation: "audit_label_set", plan_id: planId };
  test("403 audit_label_assignee_only bei audit_label_set behält seinen Code; jede andere 403 bleibt allgemein", async () => {
    for (const [detail, kept] of [["audit_label_assignee_only", true], ["finance_permission_required", false]] as const) {
      const { client } = recording(() => { throw createConnectorError({ code: "PERMISSION_DENIED", message: "abgelehnt", detail, request_id: context.request_id, retryable: false }); });
      const error = await toolSet(client).execute({ action_id: LABEL_ACTION as never, input: { club_id: clubId, ...labelInput }, context, capability_snapshot: manager }).catch((e: unknown) => e);
      expect(error).toMatchObject({ code: "PERMISSION_DENIED" });
      expect((error as { detail?: string }).detail).toBe(kept ? detail : undefined);
    }
  });
});

describe("finance-audit-assignment v1.3/v1.4: die Codes erreichen den Menschen", () => {
  test("409, 403 und 429 tragen ihren Code als detail", () => {
    const cases: Array<[string, string, string, number | undefined]> = [
      ["CONFLICT", "audit_assignee_not_independent", ACTION, undefined],
      ["CONFLICT", "plan_period_not_ended", "cai.finance.21.plan_period", undefined],
      ["CONFLICT", "audit_assignment_ended", ACTION, undefined],
      ["PERMISSION_DENIED", "audit_label_assignee_only", "cai.finance.21.plan_period", undefined],
      ["RATE_LIMITED", "audit_notice_limit", ACTION, 60],
    ];
    for (const [code, detail, action, wait] of cases) {
      const failure = createConnectorError({ code, message: "x", detail, request_id: context.request_id, retryable: false, ...(wait ? { retry_after_seconds: wait } : {}) } as never);
      const result = publicToolError(context, "https://example.test", failure, "write", action);
      expect(JSON.stringify(result.structuredContent ?? result.content), `${code} ${detail}`).toContain(`"detail":"${detail}"`);
    }
  });

  test("dieselben Codes unter einer fremden Action bleiben ohne detail (403 und 429)", () => {
    for (const [code, detail] of [["PERMISSION_DENIED", "audit_label_assignee_only"], ["RATE_LIMITED", "audit_notice_limit"]] as const) {
      const failure = createConnectorError({ code, message: "x", detail, request_id: context.request_id, retryable: false } as never);
      expect(JSON.stringify(publicToolError(context, "https://example.test", failure, "write", "cai.finance.01.plan_list").structuredContent)).not.toContain(`"detail":"${detail}"`);
    }
  });
});
