import { describe, expect, test } from "bun:test";

import { createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { PUBLIC_REASON_SENTENCES, renderPublicError } from "../../../packages/connector-contracts/src/public-errors.ts";
import { createComvenioApiClient, type ComvenioApiClient, type ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { storedWriteResult } from "../src/domain-runtime.ts";
import { notSavedFields } from "../src/field-not-saved.ts";
import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createK14ToolSet, FinanceConfirmationPolicy, HUB_ACTION_DEFINITIONS } from "../src/tools/finance/index.ts";

// Contract finance-audit-assignment v2 § 12, § 8.1, § 8.2, § 8.4 and v2.1 § 5, § 8: the auditor
// without an account (kind LINK) in the management over the CLI. The answers have the form of the
// finance-service (AuditAssignmentRead, AuditAssignmentListRead, AccessSummary, AccessEvents).

const ACTION = "cai.finance.48.audit_assignment";
const SETTINGS = "cai.finance.23.settings";
const CRYPTO = "cai.finance.40.crypto";
const FOUR_EYES_CALL = `comvenio action call cai.finance.23.settings --input '{"operation":"four_eyes_off"}'`;
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const actorId = "44444444-4444-4444-8444-444444444444";
const planId = "55555555-5555-4555-8555-555555555555";
const userId = "66666666-6666-4666-8666-666666666666";
const assignmentId = "99999999-9999-4999-8999-999999999999";
const auditorKey = "c9e4c9e4-c9e4-49e4-89e4-c9e4c9e4c9e4";
const deviceId = "d0d0d0d0-d0d0-40d0-80d0-d0d0d0d0d0d0";
const EMAIL = "erika@example.org";
const CODE = "K7M4-Q9TP";
const BASIS = "Mitgliederversammlung vom 14.03.2026, TOP 5";
const baseUrl = `/clubs/${clubId}/finance/audit-assignments`;
const planPath = `/clubs/${clubId}/finance-plans/by-id/${planId}`;
const settingsPath = `/clubs/${clubId}/finance-settings`;

const context: RequestContext = {
  request_id: "77777777-7777-4777-8777-777777777777", surface: "cli", provider: null, subject_id: actorId,
  oauth_grant_id: "22222222-2222-4222-8222-222222222222", club_id: clubId, department_id: null,
  scopes: ["finance.read", "finance.write"], capability_version: "test-1", locale: "de-DE", timezone: "Europe/Berlin",
};
const snapshot = (permissions: Record<string, boolean>): CapabilitySnapshot => ({
  member_id: actorId, subject_id: actorId, club_id: clubId, department_ids: [], permissions, sources: [], capability_version: "test-1",
  generated_at: "2026-12-22T00:00:00Z", observed_at: "2026-12-22T00:00:00Z", expires_at: "2099-01-01T00:00:00Z",
});
const manager = snapshot({ manage_finances: true });
const allowWrites = { async execute(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };

type Row = Record<string, JsonValue>;
const summary = (extra: Row = {}): Row => ({
  redeem_count: 2, first_redeemed_at: "2027-01-08T09:20:00Z", last_redeemed_at: "2027-01-09T10:00:00Z", last_access_at: "2027-01-09T10:15:00.123456Z",
  device_state: "APPROVED", device_waiting_since: null, device_approved_at: "2027-01-08T18:00:00Z", device_approved_by_name: "Vera Vorstand",
  labeled: false, labeled_at: null, remark_count: 1, ...extra,
});
/** AuditAssignmentRead of a person without an account; link.code only where the service sends it. */
const linkRow = (extra: Row = {}): Row => ({
  id: assignmentId, club_id: clubId, finance_plan_id: planId, plan_year: 2026, plan_label: "Haushalt 2026", user_id: null, auditor_kind: "LINK",
  valid_until: "2027-03-31", active: true, has_finance_right: false, created_at: "2027-01-08T09:12:00.123456Z", ended_at: null,
  created_by: actorId, ended_by: null, auditor_key: auditorKey, auditor_name: "Erika Muster", auditor_email: EMAIL, appointment_basis: BASIS,
  created_by_name: "Karl Kasse", access_detail_visibility: "AFTER_END", extended_from_id: null,
  link: { issued_at: "2027-01-08T09:12:00Z", issued_by: actorId, link_state: "ISSUED", reissue_count: 0, code: null },
  similar_check: null, four_eyes_possible: null, hints: [], independent: null, not_independent_reason: null, notice: null, ...extra,
});
const withCode = (extra: Row = {}): Row => linkRow({
  link: { issued_at: "2027-01-08T09:12:00Z", issued_by: actorId, link_state: "ISSUED", reissue_count: 0, code: CODE },
  similar_check: "FULL", four_eyes_possible: false, hints: ["FOUR_EYES_NOT_POSSIBLE"], independent: true, notice: "QUEUED", ...extra,
});
const accountFields: Row = {
  user_id: userId, auditor_kind: "ACCOUNT", auditor_key: null, auditor_name: null, auditor_email: null, appointment_basis: null, link: null,
};

function recording(answer: (request: ComvenioApiRequest) => JsonValue) {
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> { calls.push(request); return answer(request) as T; },
  };
  return { calls, client };
}
const toolSet = (client: ComvenioApiClient) => createK14ToolSet({ client, write_safety: allowWrites, confirmation: new FinanceConfirmationPolicy() });
const run = (finance: ReturnType<typeof toolSet>, input: Row, snap: CapabilitySnapshot = manager, action: string = ACTION, ctx: RequestContext = context) =>
  finance.execute({ action_id: action as never, input: { club_id: clubId, ...input }, context: ctx, capability_snapshot: snap });
type Preview = { preview_id: string; confirmation_token: string; summary: string; safe_summary: string; effects: Row[] };
const previewOf = async (finance: ReturnType<typeof toolSet>, input: Row, action: string = ACTION): Promise<Preview> => {
  const shown = await run(finance, input, manager, action);
  expect(shown.status).toBe("confirmation_required");
  return (shown.result as unknown as { preview: Preview }).preview;
};
const confirmed = async (finance: ReturnType<typeof toolSet>, input: Row, action: string = ACTION) => {
  const preview = await previewOf(finance, input, action);
  return run(finance, { ...input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } }, manager, action);
};
/** The plan and the settings the preview of create reads. */
const previewReads = (request: ComvenioApiRequest, fourEyes: JsonValue = true): JsonValue | undefined =>
  request.path === planPath ? { id: planId, club_id: clubId, year: 2026, period_start: "2026-01-01", period_end: "2026-12-31" }
    : request.path === settingsPath ? { club_id: clubId, audit_link_four_eyes: fourEyes } : undefined;

const createInput: Row = {
  operation: "create", finance_plan_id: planId, auditor: { name: "Erika Muster", email: EMAIL }, appointment_basis: BASIS, valid_until: "2027-03-31",
};

describe("finance-audit-assignment v2 § 8.2: list mit Zeilen ohne Konto", () => {
  test("eine Zeile der Art LINK (user_id null) wird ausgegeben, mit Name, E-Mail, Beschluss, Link ohne Code und Zusammenfassung", async () => {
    const { client } = recording(() => [
      linkRow({ independent: true, notice_created_state: "QUEUED", device_state: "PENDING", device_waiting_since: "2027-01-08T09:20:00Z", four_eyes_possible: true, summary: summary() }),
      linkRow({ ...accountFields, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", independent: true, notice_created_state: null, device_state: null, device_waiting_since: null, summary: summary({ device_state: null, device_approved_by_name: null }) }),
    ]);
    const rows = (await run(toolSet(client), { operation: "list", kinds: ["ACCOUNT", "LINK"] })).result as Row[];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      user_id: null, auditor_kind: "LINK", auditor_key: auditorKey, auditor_name: "Erika Muster", auditor_email: EMAIL, appointment_basis: BASIS,
      access_detail_visibility: "AFTER_END", device_state: "PENDING", device_waiting_since: "2027-01-08T09:20:00Z", four_eyes_possible: true,
      link: { link_state: "ISSUED", reissue_count: 0, issued_by: actorId }, summary: { redeem_count: 2, device_approved_by_name: "Vera Vorstand" },
    });
    expect(rows[0]).not.toHaveProperty("created_by");
    expect(rows[1]).toMatchObject({ user_id: userId, auditor_kind: "ACCOUNT", link: null });
  });

  test("eine Zeile mit user_id null ist auch ohne kinds in der Eingabe lesbar", async () => {
    const { client } = recording(() => [linkRow({ independent: true, notice_created_state: "QUEUED" })]);
    expect(((await run(toolSet(client), { operation: "list" })).result as Row[])[0]).toMatchObject({ user_id: null, auditor_name: "Erika Muster" });
  });

  test("nach der Löschung des Protokolls bleibt die Liste lesbar: keine Zahl, dafür der Tag der Löschung", async () => {
    const purged = summary({ redeem_count: null, first_redeemed_at: null, last_redeemed_at: null, last_access_at: null, purged_at: "2029-01-02T03:00:00Z" });
    const { client } = recording(() => [linkRow({ active: false, auditor_email: null, summary: purged })]);
    const [row] = (await run(toolSet(client), { operation: "list", kinds: ["LINK"] })).result as Row[];
    expect(row!.summary).toMatchObject({ redeem_count: null, purged_at: "2029-01-02T03:00:00Z" });
  });

  test("kinds geht als Komma-Liste an den Dienst; ohne kinds bleibt die Abfrage wie bisher", async () => {
    const { calls, client } = recording(() => []);
    await run(toolSet(client), { operation: "list", kinds: ["ACCOUNT", "LINK"], include_ended: true });
    await run(toolSet(client), { operation: "list" });
    expect(calls.map((call) => call.query ?? {})).toEqual([{ kinds: "ACCOUNT,LINK", include_ended: "true" }, {}]);
  });

  test("ein Code, den der Dienst gegen den Vertrag in der Liste schickte, wird nicht ausgegeben", async () => {
    const { client } = recording(() => [withCode({ notice: null, notice_created_state: "QUEUED" })]);
    const answer = await run(toolSet(client), { operation: "list", kinds: ["LINK"] });
    expect(JSON.stringify(answer)).not.toContain(CODE);
  });

  test("eine Antwort der Art ACCOUNT nach v2 (independent null, neue Felder) bleibt für create und end lesbar", async () => {
    const account = linkRow({ ...accountFields, notice: "QUEUED" });
    const { client } = recording((request) => (request.method === "GET" ? [] : account));
    const done = await confirmed(toolSet(client), { operation: "create", finance_plan_id: planId, user_id: userId, valid_until: "2027-03-31" });
    expect(done.result).toMatchObject({ id: assignmentId, user_id: userId, notice: "QUEUED" });
    const ended = recording(() => linkRow({ ...accountFields, active: false, ended_at: "2027-01-10T08:00:00Z", notice: "QUEUED" }));
    expect((await confirmed(toolSet(ended.client), { operation: "end", assignment_id: assignmentId })).result).toMatchObject({ active: false });
  });
});

describe("finance-audit-assignment v2 § 12: Inventar", () => {
  test("neue Teiloperationen mit Route, Risiko, Scope und Recht wie die Geschwister", () => {
    const operations = HUB_ACTION_DEFINITIONS[ACTION]!.operations;
    expect(Object.keys(operations).sort()).toEqual(["access_events", "access_summary", "candidates", "create", "device_remove", "end", "extend", "list", "notice", "reissue"]);
    const base = "/clubs/{club_id}/finance/audit-assignments";
    const routes = (name: string) => operations[name]!.backend_routes.map((route) => `${route.method} ${route.normalized_path_template}`);
    expect(routes("reissue")).toEqual([`POST ${base}/{assignment_id}/link/reissue`]);
    expect(routes("extend")).toEqual([`POST ${base}/{assignment_id}/extend`]);
    expect(routes("device_remove")).toEqual([`DELETE ${base}/{assignment_id}/devices/{device_id}`]);
    expect(routes("access_summary")).toEqual([`GET ${base}/{assignment_id}/access-summary`]);
    expect(routes("access_events")).toEqual([`GET ${base}/{assignment_id}/access-events`]);
    for (const name of ["reissue", "extend", "device_remove"]) {
      expect(operations[name], name).toMatchObject({ required_scopes: ["finance.write"], risk_class: "critical_write", execution_gate: "confirmation" });
    }
    for (const name of ["access_summary", "access_events"]) {
      expect(operations[name], name).toMatchObject({ required_scopes: ["finance.read"], risk_class: "read", execution_gate: "inline" });
    }
    for (const operation of Object.values(operations)) {
      expect(operation.permission_policy.any_of).toEqual(["manage_finances", "manage_club_settings"]);
      expect(operation.permission_policy.department_scope).toBe("forbidden");
    }
    // No session over the audit link in the CLI (§ 12).
    expect(Object.values(operations).flatMap((operation) => operation.backend_routes).some((route) => route.normalized_path_template.includes("/audit-link/"))).toBe(false);
  });
});

describe("finance-audit-assignment v2 § 8.2: create ohne Konto", () => {
  test("Vorschau ohne E-Mail und ohne Schreiben; dann der Rumpf des Vertrags; die Antwort trägt den Code", async () => {
    const { calls, client } = recording((request) => previewReads(request) ?? withCode());
    const finance = toolSet(client);
    const preview = await previewOf(finance, createInput);
    expect(calls.map((call) => `${call.method} ${call.path}`).sort()).toEqual([`GET ${planPath}`, `GET ${settingsPath}`].sort());
    expect(JSON.stringify(preview)).not.toContain(EMAIL);
    expect(preview.safe_summary).toContain("Erika Muster");
    expect(preview.safe_summary).toContain(`darf den Plan für 2026 (${planId}) bis`);
    expect(preview.safe_summary).toContain("genau einmal");
    expect(preview.safe_summary.length).toBeLessThanOrEqual(1000);
    expect(preview.effects[1]).toMatchObject({ type: "audit_assignment_create", auditor_kind: "LINK", auditor_name: "Erika Muster", appointment_basis: BASIS, valid_until: "2027-03-31" });

    const done = await run(finance, { ...createInput, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } });
    const posts = calls.filter((call) => call.method === "POST");
    expect(posts.map((call) => call.path)).toEqual([baseUrl]);
    expect(posts[0]?.body).toEqual({ finance_plan_id: planId, auditor: { name: "Erika Muster", email: EMAIL }, appointment_basis: BASIS, valid_until: "2027-03-31" });
    expect(done.result).toMatchObject({
      id: assignmentId, auditor_email: EMAIL, link: { code: CODE, link_state: "ISSUED" }, notice: "QUEUED", similar_check: "FULL",
      four_eyes_possible: false, hints: ["FOUR_EYES_NOT_POSSIBLE"],
    });
    expect(String((done.result as Row).link_code_note)).toContain("nicht per E-Mail");
  });

  test("confirm_similar_name geht nur mit, wenn es gesetzt ist, und steht in der Vorschau", async () => {
    const { calls, client } = recording((request) => previewReads(request) ?? withCode());
    const finance = toolSet(client);
    const input = { ...createInput, confirm_similar_name: true };
    const preview = await previewOf(finance, input);
    expect(preview.effects[1]).toMatchObject({ confirm_similar_name: true });
    await run(finance, { ...input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } });
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({ confirm_similar_name: true });
  });

  test("may_confirm und four_eyes_possible: nur, was vor dem Anlegen feststeht, sonst null", async () => {
    const effectOf = async (fourEyes: JsonValue, extra: Row = {}) => {
      const { client } = recording((request) => previewReads(request, fourEyes) ?? withCode());
      return (await previewOf(toolSet(client), { ...createInput, ...extra })).effects[1]!;
    };
    // Four eyes on: whether a second person can approve the device is known only after the creation.
    expect(await effectOf(true)).toMatchObject({ may_confirm: null, independent: null, four_eyes_possible: null, period_end: "2026-12-31", confirm_hints: ["independence_unknown", "four_eyes_unknown"] });
    // Four eyes off: the service answers true as well (§ 2.3 no. 6).
    expect(await effectOf(false)).toMatchObject({ four_eyes_possible: true, confirm_hints: ["independence_unknown"] });
    // An older service has no such setting: unknown.
    expect(await effectOf(null)).toMatchObject({ four_eyes_possible: null });
    // The access ends with the period: the person can never confirm, whoever it is.
    expect(await effectOf(true, { valid_until: "2026-12-31" })).toMatchObject({ may_confirm: false });
  });

  test("genau eines von user_id und auditor; Name, E-Mail und Beschluss vor jeder Vorschau geprüft, mit dem Code des Dienstes", async () => {
    const { calls, client } = recording(() => withCode());
    const finance = toolSet(client);
    const { auditor: _auditor, ...nobody } = createInput;
    const { appointment_basis: _basis, ...withoutBasis } = createInput;
    const cases: Array<[Row, string]> = [
      [nobody, "audit_assignee_ambiguous"],
      [{ ...createInput, user_id: userId }, "audit_assignee_ambiguous"],
      [{ operation: "create", finance_plan_id: planId, user_id: userId, valid_until: "2027-03-31", appointment_basis: BASIS }, "audit_assignee_ambiguous"],
      [{ operation: "create", finance_plan_id: planId, user_id: userId, valid_until: "2027-03-31", confirm_similar_name: true }, "audit_assignee_ambiguous"],
      [withoutBasis, "audit_appointment_required"],
      [{ ...createInput, appointment_basis: "  " }, "audit_appointment_required"],
      [{ ...createInput, auditor: { name: "E", email: EMAIL } }, "audit_auditor_invalid"],
      [{ ...createInput, auditor: { name: "Erika Muster", email: "keine-adresse" } }, "audit_auditor_invalid"],
    ];
    for (const [input, detail] of cases) {
      const error = await run(finance, input).catch((cause: unknown) => cause) as { code: string; detail?: string; message: string };
      expect({ code: error.code, detail: error.detail }, detail).toEqual({ code: "VALIDATION_FAILED", detail });
      expect(error.message).not.toContain(EMAIL);
    }
    await expect(run(finance, { ...createInput, auditor: { name: "Erika Muster", email: EMAIL, phone: "1" } })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toHaveLength(0);
  });
});

describe("finance-audit-assignment v2 § 8.2: reissue, extend, device_remove", () => {
  test("reissue: Vorschau, POST /{id}/link/reissue mit leerem Rumpf, neuer Code in der Antwort", async () => {
    const { calls, client } = recording(() => withCode({ similar_check: null }));
    const finance = toolSet(client);
    const preview = await previewOf(finance, { operation: "reissue", assignment_id: assignmentId });
    expect(calls).toHaveLength(0);
    expect(preview.summary).toBe("audit-assignment: reissue");
    expect(preview.safe_summary).toContain("bisherige");
    expect(preview.effects[1]).toMatchObject({ type: "audit_link_reissue", assignment_id: assignmentId });
    const done = await run(finance, { operation: "reissue", assignment_id: assignmentId, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`POST ${baseUrl}/${assignmentId}/link/reissue`]);
    expect(calls[0]?.body).toEqual({});
    expect(done.result).toMatchObject({ link: { code: CODE } });
  });

  test("extend: POST /{id}/extend mit valid_until; neue Zeile ohne Code und ohne Codehinweis", async () => {
    const { calls, client } = recording(() => linkRow({ extended_from_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", valid_until: "2027-06-30" }));
    const finance = toolSet(client);
    const input = { operation: "extend", assignment_id: assignmentId, valid_until: "2027-06-30" };
    const preview = await previewOf(finance, input);
    expect(preview.safe_summary).toContain("2027-06-30");
    expect(preview.effects[1]).toMatchObject({ type: "audit_assignment_extend", assignment_id: assignmentId, valid_until: "2027-06-30" });
    const done = await run(finance, { ...input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } });
    expect(calls.map((call) => [`${call.method} ${call.path}`, call.body])).toEqual([[`POST ${baseUrl}/${assignmentId}/extend`, { valid_until: "2027-06-30" }]]);
    expect(done.result).toMatchObject({ extended_from_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", valid_until: "2027-06-30" });
    expect((done.result as { link: Row }).link).not.toHaveProperty("code");
    expect(done.result).not.toHaveProperty("link_code_note");
  });

  test("device_remove: DELETE /{id}/devices/{device_id}; 204 heißt entfernt", async () => {
    const { calls, client } = recording(() => null);
    const finance = toolSet(client);
    const input = { operation: "device_remove", assignment_id: assignmentId, device_id: deviceId };
    const preview = await previewOf(finance, input);
    expect(preview.effects[1]).toMatchObject({ type: "audit_device_remove", assignment_id: assignmentId, device_id: deviceId });
    const done = await run(finance, { ...input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`DELETE ${baseUrl}/${assignmentId}/devices/${deviceId}`]);
    expect(done.result).toEqual({ deleted: true });
  });

  test("Kennungen, die keine UUID sind, gehen nie in den Pfad", async () => {
    const { calls, client } = recording(() => null);
    const finance = toolSet(client);
    for (const operation of ["reissue", "access_summary", "access_events"]) {
      await expect(run(finance, { operation, assignment_id: "../../mine" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    }
    await expect(run(finance, { operation: "device_remove", assignment_id: assignmentId, device_id: "../x" })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toHaveLength(0);
  });

  test("end einer Zuweisung ohne Konto: Antwort lesbar, ohne E-Mail und ohne Code", async () => {
    const { client } = recording(() => linkRow({ active: false, ended_at: "2027-01-10T08:00:00Z", link: null, notice: "QUEUED" }));
    const done = await confirmed(toolSet(client), { operation: "end", assignment_id: assignmentId });
    expect(done.result).toMatchObject({ active: false, auditor_kind: "LINK", auditor_name: "Erika Muster", notice: "QUEUED" });
    expect(JSON.stringify(done.result)).not.toContain(EMAIL);
  });
});

describe("der Code gehört nur ins CLI: Anlegen ohne Konto und reissue über einen KI-Assistenten", () => {
  const assistant: RequestContext = { ...context, surface: "mcp", provider: "anthropic" };

  test("create mit auditor und reissue enden vor jedem Aufruf, mit Satz und Weg", async () => {
    const { calls, client } = recording((request) => previewReads(request) ?? withCode());
    for (const input of [createInput, { operation: "reissue", assignment_id: assignmentId }]) {
      const error = await run(toolSet(client), input, manager, ACTION, assistant).catch((cause: unknown) => cause) as { code: string; detail?: string };
      expect({ code: error.code, detail: error.detail }, String(input.operation)).toEqual({ code: "CONFLICT", detail: "audit_link_code_cli_only" });
      const shown = JSON.stringify(publicToolError(assistant, "https://example.test", error, "read", ACTION));
      expect(shown).toContain("KI-Assistenten");
      expect(shown).toContain("Web-App");
      expect(shown).toContain("comvenio finance run audit-assignment");
      expect(shown).not.toContain(EMAIL);
    }
    expect(calls).toHaveLength(0);
    expect(await Bun.file(new URL("../../../docs/fehlerbilder.md", import.meta.url)).text()).toContain("| `Fehler CONFLICT` mit `audit_link_code_cli_only`");
  });

  test("eine im CLI erzeugte Vorschau bestätigt der Weg über den Assistenten nicht", async () => {
    const { calls, client } = recording((request) => previewReads(request) ?? withCode());
    const finance = toolSet(client);
    for (const input of [createInput, { operation: "reissue", assignment_id: assignmentId }] as Row[]) {
      const { preview_id, confirmation_token } = await previewOf(finance, input);
      await expect(run(finance, { ...input, confirmation: { preview_id, confirmation_token } }, manager, ACTION, assistant)).rejects.toMatchObject({ code: "CONFLICT", detail: "audit_link_code_cli_only" });
    }
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(0);
  });

  test("ein Mitglied mit Konto zuweisen bleibt möglich; ein Code, den der Dienst dabei gegen den Vertrag schickte, kommt nicht heraus", async () => {
    const { client } = recording((request) => (request.method === "GET" ? [] : withCode({ user_id: userId, auditor_kind: "ACCOUNT" })));
    const finance = toolSet(client);
    const input: Row = { operation: "create", finance_plan_id: planId, user_id: userId, valid_until: "2027-03-31" };
    const { preview_id, confirmation_token } = ((await run(finance, input, manager, ACTION, assistant)).result as unknown as { preview: Preview }).preview;
    const done = await run(finance, { ...input, confirmation: { preview_id, confirmation_token } }, manager, ACTION, assistant);
    expect(done.result).toMatchObject({ user_id: userId });
    expect(JSON.stringify(done)).not.toContain(CODE);
  });
});

describe("finance-audit-assignment v2 § 7.4: access_summary und access_events", () => {
  test("access_summary nennt auch, wer das Gerät freigegeben hat", async () => {
    const { calls, client } = recording(() => summary());
    const answer = await run(toolSet(client), { operation: "access_summary", assignment_id: assignmentId });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET ${baseUrl}/${assignmentId}/access-summary`]);
    expect(answer.result).toEqual(summary() as never);
  });

  test("access_events: before, limit und kinds als Abfrage; die Zeilen mit Zuweisung und Einzelheiten", async () => {
    const event: Row = {
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", audit_assignment_id: assignmentId, at: "2027-01-09T10:15:00.123456Z", kind: "DEVICE_APPROVED",
      route: null, target_id: deviceId, status: null, session_id: null, details: { device_id: deviceId, by: actorId }, row_hash: "a".repeat(64), prev_hash: "0".repeat(64),
    };
    // v2.1 § 7 no. 2: a redemption another service prevented carries the error code as the reason.
    const prevented: Row = { ...event, id: "efefefef-efef-4fef-8fef-efefefefefef", kind: "REDEEM_OK", route: "POST /audit-link/redeem", target_id: null, status: 503, details: { matched: null, independent: null, reason: "member_service_unavailable" } };
    const { calls, client } = recording(() => ({ detail_visible: true, summary: summary(), events: [event, prevented] }));
    const answer = await run(toolSet(client), { operation: "access_events", assignment_id: assignmentId, kinds: ["DEVICE_APPROVED", "READ"], limit: 20, before: "2027-02-01T00:00:00Z" });
    expect(calls.map((call) => [call.path, call.query])).toEqual([[`${baseUrl}/${assignmentId}/access-events`, { kinds: "DEVICE_APPROVED,READ", limit: "20", before: "2027-02-01T00:00:00Z" }]]);
    const { row_hash: _row, prev_hash: _prev, ...shown } = event;
    expect(answer.result).toMatchObject({ detail_visible: true, events: [shown, { details: { reason: "member_service_unavailable" } }] });
    expect(answer.result).not.toHaveProperty("detail_note");
  });

  test("zurückgehaltene Einzelzeilen werden als solche benannt, nicht als leeres Protokoll", async () => {
    const { client } = recording(() => ({ detail_visible: false, summary: summary(), events: [] }));
    const result = (await run(toolSet(client), { operation: "access_events", assignment_id: assignmentId })).result as Row;
    expect(result).toMatchObject({ detail_visible: false, events: [] });
    expect(String(result.detail_note)).toContain("nach Ende der Prüfung sichtbar");
  });

  test("mit view_finances allein ist das Protokoll nicht erlaubt", async () => {
    const { calls, client } = recording(() => summary());
    for (const operation of ["access_summary", "access_events"]) {
      await expect(run(toolSet(client), { operation, assignment_id: assignmentId }, snapshot({ view_finances: true }))).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    }
    expect(calls).toHaveLength(0);
  });
});

describe("finance-audit-assignment v2 § 12: Einstellungen", () => {
  const audit = { audit_link_four_eyes: true, audit_access_detail_visibility: "AFTER_END", audit_person_retention_years: 3 };
  test("show und update zeigen die drei Einstellungen; andere gesperrte Felder bleiben weg", async () => {
    const { calls, client } = recording(() => ({ club_id: clubId, required_auditors: 2, ...audit, created_by: actorId, audit_log: "x" }));
    const finance = toolSet(client);
    const shown = await run(finance, { operation: "show" }, manager, SETTINGS);
    expect(shown.result).toMatchObject(audit);
    expect(shown.result).not.toHaveProperty("created_by");
    expect(shown.result).not.toHaveProperty("audit_log");
    const updated = await run(finance, { operation: "update", data: { audit_person_retention_years: 3 } }, manager, SETTINGS);
    expect(updated.result).toMatchObject(audit);
    expect(calls[1]?.body).toEqual({ audit_person_retention_years: 3 });
  });

  // An older finance-service answers 200 and drops the fields it does not know.
  test("ein gesendetes Feld, das in der Antwort fehlt, heißt „nicht übernommen“, nie „completed“", async () => {
    const { client } = recording(() => ({ club_id: clubId, required_auditors: 2 }));
    const error = await run(toolSet(client), { operation: "update", data: { required_auditors: 2, audit_link_four_eyes: true, audit_person_retention_years: 5 } }, manager, SETTINGS)
      .then((answer) => { throw new Error(`answered ${answer.status}`); }, (cause: unknown) => cause);
    expect(notSavedFields(error)).toEqual(["audit_link_four_eyes", "audit_person_retention_years"]);
    const known = recording(() => ({ club_id: clubId, required_auditors: null, ...audit }));
    expect((await run(toolSet(known.client), { operation: "update", data: { required_auditors: null } }, manager, SETTINGS)).status).toBe("completed");
  });

  // The CLI before this change confirms "finance run settings four_eyes_off" by itself; "action call"
  // never confirms, in no version (measured with the CLI of main, 2026-12-23).
  test("jeder Hinweis nennt den Aufruf, den auch eine ältere CLI nicht selbst bestätigt", async () => {
    for (const lang of ["de", "en"] as const) {
      const shown = renderPublicError({ code: "VALIDATION_FAILED", lang, reason: "audit_link_four_eyes_off_confirm" });
      expect(shown.message, lang).toContain(FOUR_EYES_CALL);
      expect(shown.message, lang).not.toContain("finance run settings four_eyes_off");
    }
    for (const path of ["docs/fehlerbilder.md", "docs/finanzen.md", "docs/en/fehlerbilder.md", "docs/en/finanzen.md"]) {
      const text = (await Bun.file(new URL(`../../../${path}`, import.meta.url)).text()).replace(/\s+/gu, " ");
      expect(text.includes(FOUR_EYES_CALL), path).toBe(true);
      expect(text.includes("finance run settings four_eyes_off"), path).toBe(false);
    }
  });

  test("update schaltet das Vier-Augen-Prinzip nicht ab, auch nicht mit einem Wert, den der Dienst als falsch liest", async () => {
    const { calls, client } = recording(() => ({ club_id: clubId, ...audit }));
    for (const value of [false, "false", 0, "off", null] as JsonValue[]) {
      const error = await run(toolSet(client), { operation: "update", data: { required_auditors: 2, audit_link_four_eyes: value } }, manager, SETTINGS).catch((cause: unknown) => cause) as { code: string; detail?: string };
      expect({ code: error.code, detail: error.detail }, String(value)).toEqual({ code: "VALIDATION_FAILED", detail: "audit_link_four_eyes_off_confirm" });
      expect(String((publicToolError(context, "https://example.test", error, "read", SETTINGS).structuredContent as Row).message)).toContain(FOUR_EYES_CALL);
    }
    expect(calls).toHaveLength(0);
    expect((await run(toolSet(client), { operation: "update", data: { audit_link_four_eyes: true } }, manager, SETTINGS)).status).toBe("completed");
  });

  test("four_eyes_off: erst die Vorschau mit den Folgen, dann genau dieses eine Feld; auch über einen KI-Assistenten", async () => {
    for (const ctx of [context, { ...context, surface: "mcp", provider: "anthropic" } as RequestContext]) {
      const { calls, client } = recording(() => ({ club_id: clubId, ...audit, audit_link_four_eyes: false }));
      const finance = toolSet(client);
      const shown = await run(finance, { operation: "four_eyes_off" }, manager, SETTINGS, ctx);
      expect(shown.status).toBe("confirmation_required");
      const { preview } = shown.result as unknown as { preview: Preview };
      expect(calls).toHaveLength(0);
      expect(preview.safe_summary).toContain("Vier-Augen-Prinzip");
      expect(preview.safe_summary).toContain("dieselbe Person");
      expect(preview.effects[1]).toMatchObject({ type: "audit_four_eyes_off", audit_link_four_eyes: false });
      const done = await run(finance, { operation: "four_eyes_off", confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } }, manager, SETTINGS, ctx);
      expect(calls.map((call) => [`${call.method} ${call.path}`, call.body])).toEqual([[`PUT ${settingsPath}`, { audit_link_four_eyes: false }]]);
      expect(done.result).toMatchObject({ audit_link_four_eyes: false });
    }
    expect(HUB_ACTION_DEFINITIONS[SETTINGS]!.operations.four_eyes_off).toMatchObject({ required_scopes: ["finance.write"], risk_class: "critical_write", execution_gate: "confirmation" });
    expect(HUB_ACTION_DEFINITIONS[SETTINGS]!.operations.update).toMatchObject({ risk_class: "reversible_write", execution_gate: "write_safety" });
  });
});

describe("was die Antwort neben dem Code sagt", () => {
  // The service refuses a control or unseen sign in the name with the same code (finance-service 9c8333c).
  test("audit_auditor_invalid nennt auch das unsichtbare Zeichen im Namen", async () => {
    expect(renderPublicError({ code: "VALIDATION_FAILED", lang: "de", reason: "audit_auditor_invalid" }).message).toContain("ohne unsichtbare Zeichen");
    expect(renderPublicError({ code: "VALIDATION_FAILED", lang: "en", reason: "audit_auditor_invalid" }).message).toContain("without invisible characters");
    for (const [path, words] of [["docs/fehlerbilder.md", ["unsichtbares Zeichen", "neu tippen"]], ["docs/en/fehlerbilder.md", ["invisible character", "type the name"]]] as const) {
      const line = (await Bun.file(new URL(`../../../${path}`, import.meta.url)).text()).split("\n").find((entry) => entry.startsWith("|") && entry.includes("`audit_auditor_invalid`"));
      for (const word of words) expect(line, path).toContain(word);
    }
  });

  const issued = async (extra: Row, input: Row = createInput): Promise<Row> => {
    const { client } = recording((request) => previewReads(request) ?? withCode(extra));
    return (await confirmed(toolSet(client), input)).result as Row;
  };
  test("ging die E-Mail nicht hinaus, behauptet die Antwort nicht, der Link sei unterwegs, und nennt reissue", async () => {
    for (const input of [createInput, { operation: "reissue", assignment_id: assignmentId }] as Row[]) {
      for (const notice of ["FAILED", "NOT_CONFIGURED"]) {
        const answer = await issued({ notice }, input);
        const note = String(answer.link_code_note);
        expect(answer.link, notice).toMatchObject({ code: CODE });
        expect(note, notice).not.toContain("geht getrennt per E-Mail");
        expect(note, notice).toContain("keinen Link");
        expect(note, notice).toContain("comvenio finance run audit-assignment reissue");
        expect(note.includes("Support"), notice).toBe(notice === "NOT_CONFIGURED");
      }
      expect(String((await issued({ notice: "QUEUED" }, input)).link_code_note)).toContain("geht getrennt per E-Mail");
    }
  });

  test("der Hinweis FOUR_EYES_NOT_POSSIBLE wird erklärt, mit beiden Auswegen; ohne ihn steht nichts da", async () => {
    const note = String((await issued({})).four_eyes_note);
    expect(note).toContain("zweite Person");
    expect(note).toContain(FOUR_EYES_CALL);
    expect(await issued({ four_eyes_possible: true, hints: [] })).not.toHaveProperty("four_eyes_note");
  });

  test("die Vorschau von extend ist ein Satz nach dem anderen", async () => {
    const { client } = recording(() => linkRow());
    const preview = await previewOf(toolSet(client), { operation: "extend", assignment_id: assignmentId, valid_until: "2027-06-30" });
    expect(preview.safe_summary).toContain("mit neuer Kennung an. Bei einer Person ohne Konto");
    expect(preview.safe_summary).not.toContain("; Bei");
  });
});

describe("finance-audit-assignment v2: der Code im gespeicherten Ergebnis", () => {
  test("create und reissue: gespeichert wird ohne Code und ohne E-Mail, mit dem Weg zu einem neuen Code", () => {
    for (const operation of ["create", "reissue"]) {
      const kept = storedWriteResult(ACTION, operation, withCode({ link_code_note: "x" })) as Row;
      expect(JSON.stringify(kept), operation).not.toContain(CODE);
      expect(JSON.stringify(kept), operation).not.toContain(EMAIL);
      expect(kept).toMatchObject({ id: assignmentId, link: { link_state: "ISSUED" } });
      expect(String(kept.link_code_note)).toContain("reissue");
    }
    // extend gives no code out; its answer names the e-mail (§ 8.2), the store keeps none of it.
    const extended = storedWriteResult(ACTION, "extend", linkRow()) as Row;
    expect(JSON.stringify(extended)).not.toContain(EMAIL);
    expect(extended).toMatchObject({ id: assignmentId, link: { link_state: "ISSUED" } });
    expect(extended).not.toHaveProperty("link_code_note");
    // An assignment with an account has no code: its stored result stays the answer.
    const account = linkRow({ ...accountFields, notice: "QUEUED" });
    expect(storedWriteResult(ACTION, "create", account)).not.toHaveProperty("link_code_note");
  });
});

// The codes of § 8.1, § 8.2, § 8.4 and v2.1 § 8 with the kind the CLI shows.
const CODES: Readonly<Record<string, string>> = {
  audit_session_invalid: "AUTH_REQUIRED", device_id_required: "VALIDATION_FAILED", no_grant: "PERMISSION_DENIED",
  audit_link_approval_declaration_required: "VALIDATION_FAILED", audit_link_not_found: "NOT_FOUND", audit_link_expired: "CONFLICT",
  audit_link_code_wrong: "AUTH_REQUIRED", audit_link_locked: "CONFLICT", audit_link_rate_limited: "RATE_LIMITED", audit_link_device_limit: "CONFLICT",
  audit_link_four_eyes: "PERMISSION_DENIED", audit_session_recheck_required: "CONFLICT", audit_independence_declaration_required: "VALIDATION_FAILED",
  audit_bundle_running: "CONFLICT", audit_link_not_configured: "CONFLICT", user_service_unavailable: "CONFLICT",
  member_service_unavailable: "UPSTREAM_UNAVAILABLE", audit_log_unavailable: "UPSTREAM_UNAVAILABLE",
  audit_assignee_ambiguous: "VALIDATION_FAILED", audit_auditor_name_similar: "CONFLICT", audit_auditor_invalid: "VALIDATION_FAILED",
  audit_appointment_required: "VALIDATION_FAILED", audit_link_use_reissue: "CONFLICT", audit_link_reissue_limit: "RATE_LIMITED",
  audit_remark_text_invalid: "VALIDATION_FAILED", audit_remark_entry_invalid: "VALIDATION_FAILED", audit_remark_limit: "CONFLICT",
  audit_remark_closed: "CONFLICT", audit_remark_answered: "CONFLICT",
  audit_assignment_not_link: "CONFLICT", audit_link_device_removed: "CONFLICT", audit_device_not_found: "NOT_FOUND", audit_remark_not_found: "NOT_FOUND",
  audit_remark_not_yours: "PERMISSION_DENIED", kinds_invalid: "VALIDATION_FAILED",
  audit_assignment_exists: "CONFLICT", device_unknown: "VALIDATION_FAILED", audit_member_check_unavailable: "CONFLICT",
  audit_link_four_eyes_off_confirm: "VALIDATION_FAILED",
};

describe("finance-audit-assignment v2 § 12: die Codes", () => {
  test("jeder Code steht in FINANCE_DETAIL_CODES, hat seine Art mit deutschem und englischem Satz und eine Zeile in docs/fehlerbilder.md und docs/en/fehlerbilder.md", async () => {
    const docs = await Bun.file(new URL("../../../docs/fehlerbilder.md", import.meta.url)).text();
    const english = await Bun.file(new URL("../../../docs/en/fehlerbilder.md", import.meta.url)).text();
    for (const [code, kind] of Object.entries(CODES)) {
      expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
      expect(PUBLIC_REASON_SENTENCES[code]?.code, code).toBe(kind as never);
      expect(PUBLIC_REASON_SENTENCES[code]!.de.length, code).toBeGreaterThan(20);
      expect(PUBLIC_REASON_SENTENCES[code]!.en.length, code).toBeGreaterThan(20);
      expect(docs.split("\n").some((line) => line.startsWith(`| \`Fehler ${kind}\` mit`) && line.split("|")[1]!.includes(`\`${code}\``)), `${code}: ${kind}`).toBe(true);
      expect(english.split("\n").some((line) => line.startsWith("|") && line.split("|")[1]!.includes(kind) && line.split("|")[1]!.includes(`\`${code}\``)), `en ${code}: ${kind}`).toBe(true);
    }
  });

  test("ähnlicher Name und schon zugewiesen: zuerst nachsehen, dann reissue; --confirm-similar-name nur für eine andere Person", () => {
    for (const code of ["audit_auditor_name_similar", "audit_assignment_exists"]) {
      for (const lang of ["de", "en"] as const) {
        const sentence = PUBLIC_REASON_SENTENCES[code]![lang];
        expect(sentence, `${code} ${lang}`).toContain("list --kinds ACCOUNT,LINK");
        expect(sentence, `${code} ${lang}`).toContain("reissue");
      }
    }
    const { de, en } = PUBLIC_REASON_SENTENCES.audit_auditor_name_similar!;
    for (const sentence of [de, en]) expect(sentence.indexOf("list --kinds")).toBeLessThan(sentence.indexOf("--confirm-similar-name"));
  });

  test("ein entferntes Gerät: audit_link_device_removed gehört zur erneuten Anmeldung, device_unknown zur Freigabe (v2.2 § 5 Nr. 3)", async () => {
    expect(PUBLIC_REASON_SENTENCES.audit_link_device_removed!.de).toContain("neuen Geräteschlüssel");
    expect(PUBLIC_REASON_SENTENCES.audit_link_device_removed!.de).not.toContain("freigeben");
    const rows = (await Bun.file(new URL("../../../docs/fehlerbilder.md", import.meta.url)).text()).split("\n");
    const row = (code: string) => rows.find((line) => line.startsWith("| `Fehler") && line.split("|")[1]!.includes(`\`${code}\``)) ?? "";
    expect(row("audit_link_device_removed").split("|")[1]).not.toContain("finance grant");
    expect(row("device_unknown").split("|")[1]).toContain("finance grant --device");
    // The form of the service: 422 {"detail": {"code": "device_unknown", "grant": …}}.
    const refused = await createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, {
      fetch: async () => new Response(JSON.stringify({ detail: { code: "device_unknown", grant: "abababab-abab-4bab-8bab-abababababab" } }), { status: 422 }),
    }).request({ method: "POST", service: "finance", path: `/clubs/${clubId}/finance/crypto/grants`, context, body: {} }).catch((cause: unknown) => cause);
    const shown = JSON.stringify(publicToolError(context, "https://example.test", refused, "write", CRYPTO).structuredContent);
    expect(shown).toContain('"detail":"device_unknown"');
    expect(shown).toContain(PUBLIC_REASON_SENTENCES.device_unknown!.de.slice(0, 40));
  });

  test("409 audit_auditor_name_similar nennt die ähnlichen Namen, geprüft und begrenzt", async () => {
    const answer = { detail: "audit_auditor_name_similar: A similar name", similar_to: ["Erika Musterfrau", "Er\u001b[31mika", 7, "erika@example.org", "x".repeat(500), "Erik Muster"] };
    const api = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, {
      fetch: async (url) => {
        const path = new URL(String(url)).pathname;
        if (path.endsWith(baseUrl)) return new Response(JSON.stringify(answer), { status: 409 });
        return Response.json(path.endsWith("/finance-settings") ? { club_id: clubId, audit_link_four_eyes: true } : { id: planId, club_id: clubId, year: 2026, period_start: "2026-01-01", period_end: "2026-12-31" });
      },
    });
    const error = await confirmed(toolSet(api), createInput).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: "CONFLICT" });
    const shown = publicToolError(context, "https://example.test", error, "write", ACTION).structuredContent as Row;
    expect(shown).toMatchObject({ code: "CONFLICT", detail: "audit_auditor_name_similar" });
    expect(String(shown.message)).toContain("reissue");
    const notes = JSON.stringify(shown.notes);
    expect(notes).toContain("Erika Musterfrau");
    expect(notes).toContain("Erik Muster");
    expect(notes).not.toContain(EMAIL);
    expect(notes).not.toContain("x".repeat(130));
    expect(notes).not.toContain("u001b");
  });

  test("409, 422 und 429 der Verwaltung erreichen den Menschen mit Code und Satz, in der Form des Dienstes", () => {
    for (const code of ["audit_auditor_name_similar", "audit_link_use_reissue", "audit_assignment_not_link", "audit_auditor_invalid", "audit_appointment_required", "audit_assignee_ambiguous", "kinds_invalid", "audit_link_reissue_limit"]) {
      const kind = CODES[code]!;
      const failure = createConnectorError({ code: kind as never, message: "x", detail: `${code}: The English text of the service, erika@example.org`, request_id: context.request_id, retryable: false });
      const shown = JSON.stringify(publicToolError(context, "https://example.test", failure, "write", ACTION));
      expect(shown, code).toContain(`"detail":"${code}"`);
      expect(shown, code).toContain(PUBLIC_REASON_SENTENCES[code]!.de.slice(0, 40));
      expect(shown, code).not.toContain("English text");
      expect(shown, code).not.toContain(EMAIL);
    }
  });

  test("429 audit_notice_limit behält seinen Code auch in der Form des Dienstes", () => {
    const failure = createConnectorError({ code: "RATE_LIMITED", message: "x", detail: "audit_notice_limit: The notice was sent again 3 times already", request_id: context.request_id, retryable: false });
    expect(JSON.stringify(publicToolError(context, "https://example.test", failure, "write", ACTION).structuredContent)).toContain('"detail":"audit_notice_limit"');
    expect(JSON.stringify(publicToolError(context, "https://example.test", failure, "write", "cai.finance.01.plan_list").structuredContent)).not.toContain('"detail":"audit_notice_limit"');
  });

  test("404 audit_device_not_found nennt das Gerät; jede andere 404 bleibt allgemein", async () => {
    const input = { operation: "device_remove", assignment_id: assignmentId, device_id: deviceId };
    for (const [detail, kept] of [["audit_device_not_found", true], ["audit_assignment_not_found", false]] as const) {
      const { client } = recording(() => { throw createConnectorError({ code: "NOT_FOUND", message: "x", detail: `${detail}: Unknown`, request_id: context.request_id, retryable: false }); });
      const error = await confirmed(toolSet(client), input).catch((cause: unknown) => cause) as { code: string; detail?: string };
      expect({ code: error.code, detail: error.detail }).toEqual({ code: "NOT_FOUND", detail: kept ? detail : undefined });
      const shown = JSON.stringify(publicToolError(context, "https://example.test", error, "write", ACTION).structuredContent);
      expect(shown.includes(`"detail":"${detail}"`)).toBe(kept);
    }
  });

  test("403 audit_link_four_eyes bei grant_add behält seinen Code; unter einer anderen Operation bleibt die 403 allgemein", async () => {
    const denied = () => createConnectorError({ code: "PERMISSION_DENIED", message: "x", detail: "audit_link_four_eyes: Someone who knows the code", request_id: context.request_id, retryable: false });
    const target = { id: deviceId, user_id: userId, kind: "browser", label: "Browser", public_key: "p", created_at: null };
    const { calls, client } = recording((request) => { if (request.method === "POST") throw denied(); return { waiting_devices: [target] }; });
    const grant = { operation: "grant_add", grant_id: "abababab-abab-4bab-8bab-abababababab", user_id: userId, device_id: deviceId, wrapped: "x".repeat(80) };
    const error = await confirmed(toolSet(client), grant, CRYPTO).catch((cause: unknown) => cause) as { code: string; detail?: string };
    expect(calls.some((call) => call.method === "POST")).toBe(true);
    expect({ code: error.code, detail: error.detail }).toEqual({ code: "PERMISSION_DENIED", detail: "audit_link_four_eyes" });
    const shown = JSON.stringify(publicToolError(context, "https://example.test", error, "write", CRYPTO));
    expect(shown).toContain('"detail":"audit_link_four_eyes"');
    expect(shown).toContain("Vier-Augen-Prinzip");

    const other = recording(() => { throw denied(); });
    const generic = await confirmed(toolSet(other.client), { operation: "reissue", assignment_id: assignmentId }).catch((cause: unknown) => cause) as { code: string; detail?: string };
    expect({ code: generic.code, detail: generic.detail }).toEqual({ code: "PERMISSION_DENIED", detail: undefined });
  });

  test("503 audit_link_not_configured und user_service_unavailable heißen: nichts geschrieben", async () => {
    const answering = (detail: string, service: ComvenioApiRequest["service"] = "finance") => createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" }, { fetch: async () => new Response(JSON.stringify({ detail }), { status: 503 }) },
    ).request({ method: "POST", service, path: `${baseUrl}/${assignmentId}/link/reissue`, context, body: {} }).then(() => { throw new Error("expected a refusal"); }, (cause: unknown) => cause as { code: string; detail?: string; nothing_written?: boolean });
    for (const code of ["audit_link_not_configured", "user_service_unavailable"]) {
      const error = await answering(`${code}: The English text`);
      expect(error, code).toMatchObject({ code: "CONFLICT", detail: code, nothing_written: true });
      expect(JSON.stringify(publicToolError(context, "https://example.test", error, "write", ACTION).structuredContent), code).toContain("Es wurde nichts geschrieben.");
      // The same word of another service, or as the text of a 409, claims nothing.
      expect((await answering(`${code}: The English text`, "event")).code, code).toBe("UPSTREAM_UNAVAILABLE");
      const claimed = createConnectorError({ code: "CONFLICT", message: "x", detail: code, request_id: context.request_id, retryable: false });
      expect(JSON.stringify(publicToolError(context, "https://example.test", claimed, "write", ACTION).structuredContent), code).not.toContain("Es wurde nichts geschrieben.");
    }
  });

  // The service asks for rights and membership before it stores anything on these three routes, and
  // never after the commit; on every other route and for a read the 503 stays an outage.
  test("503 member_service_unavailable: nichts geschrieben bei create, reissue und extend, sonst ein Ausfall", async () => {
    const answering = (method: "GET" | "POST" | "PUT", path: string, service: ComvenioApiRequest["service"] = "finance", code = "member_service_unavailable") => createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" }, { fetch: async () => new Response(JSON.stringify({ detail: `${code}: The rights could not be established` }), { status: 503 }), sleep: async () => {} },
    ).request({ method, service, path, context, ...(method === "GET" ? {} : { body: {} }) }).then(() => { throw new Error("expected a refusal"); }, (cause: unknown) => cause as { code: string; detail?: string; nothing_written?: boolean });
    for (const path of [baseUrl, `${baseUrl}/${assignmentId}/link/reissue`, `${baseUrl}/${assignmentId}/extend`]) {
      const error = await answering("POST", path);
      expect(error, path).toMatchObject({ code: "CONFLICT", detail: "audit_member_check_unavailable", nothing_written: true });
      expect(publicToolError(context, "https://example.test", error, "write", ACTION).structuredContent, path).toMatchObject({ code: "CONFLICT", detail: "audit_member_check_unavailable" });
      expect(JSON.stringify(publicToolError(context, "https://example.test", error, "write", ACTION).structuredContent), path).toContain("Es wurde nichts geschrieben.");
      expect((await answering("POST", path, "event")).code, path).toBe("UPSTREAM_UNAVAILABLE");
    }
    for (const path of [`${baseUrl}/${assignmentId}/end`, `${baseUrl}/${assignmentId}/notice`, `${baseUrl}/${assignmentId}/extend/x`, `${baseUrl}/../finance-plans`.replace("/..", ""), `/clubs/${clubId}/finance-plans`]) {
      const outage = await answering("POST", path);
      expect(outage.code, path).toBe("UPSTREAM_UNAVAILABLE");
      expect(publicToolError(context, "https://example.test", outage, "write", ACTION).structuredContent, path).toMatchObject({ code: "OUTCOME_UNKNOWN" });
    }
    // finance_right_unavailable (v2.2 § 5 no. 7): only create asks for it, before its lock as well.
    const right = await answering("POST", baseUrl, "finance", "finance_right_unavailable");
    expect(right).toMatchObject({ code: "CONFLICT", detail: "audit_member_check_unavailable", nothing_written: true });
    expect(JSON.stringify(publicToolError(context, "https://example.test", right, "write", ACTION).structuredContent)).toContain("Es wurde nichts geschrieben.");
    for (const [method, path, service] of [
      ["POST", `${baseUrl}/${assignmentId}/link/reissue`, "finance"], ["POST", `${baseUrl}/${assignmentId}/extend`, "finance"], ["POST", `${baseUrl}/${assignmentId}/end`, "finance"],
      ["POST", baseUrl, "event"], ["GET", baseUrl, "finance"],
    ] as const) expect((await answering(method, path, service, "finance_right_unavailable")).code, `${method} ${path} ${service}`).toBe("UPSTREAM_UNAVAILABLE");
    const read = await answering("GET", baseUrl);
    expect(publicToolError(context, "https://example.test", read, "read", ACTION).structuredContent).toMatchObject({ code: "UPSTREAM_UNAVAILABLE", detail: "member_service_unavailable" });
    // The same word as the text of a 409 claims nothing.
    const claimed = createConnectorError({ code: "CONFLICT", message: "x", detail: "audit_member_check_unavailable", request_id: context.request_id, retryable: false });
    expect(JSON.stringify(publicToolError(context, "https://example.test", claimed, "write", ACTION).structuredContent)).not.toContain("Es wurde nichts geschrieben.");
  });
});
