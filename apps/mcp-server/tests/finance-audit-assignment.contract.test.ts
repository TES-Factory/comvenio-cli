import { describe, expect, test } from "bun:test";

import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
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
  test("eine Aktion mit list, create und end; nur die drei Routen der Verwaltung", () => {
    const definition = HUB_ACTION_DEFINITIONS[ACTION]!;
    expect(definition.domain).toBe("finance");
    expect(Object.keys(definition.operations).sort()).toEqual(["create", "end", "list"]);
    const base = "/clubs/{club_id}/finance/audit-assignments";
    const routes = (name: string) => definition.operations[name]!.backend_routes.map((route) => `${route.method} ${route.normalized_path_template}`);
    expect(routes("list")).toEqual([`GET ${base}`]);
    expect(routes("create")).toEqual([`POST ${base}`]);
    expect(routes("end")).toEqual([`POST ${base}/{assignment_id}/end`]);
    // No GET /mine, and no reading as an auditor.
    expect(Object.values(definition.operations).flatMap((operation) => operation.backend_routes).some((route) => route.normalized_path_template.includes("mine"))).toBe(false);
  });

  test("Scopes, Risiko und Recht: lesen finance.read, schreiben finance.write mit Bestätigung, immer Schreibrecht des Vereins", () => {
    const operations = HUB_ACTION_DEFINITIONS[ACTION]!.operations;
    expect(operations.list).toMatchObject({ required_scopes: ["finance.read"], risk_class: "read", execution_gate: "inline" });
    expect(operations.create).toMatchObject({ required_scopes: ["finance.write"], risk_class: "critical_write", execution_gate: "confirmation" });
    expect(operations.end).toMatchObject({ required_scopes: ["finance.write"], risk_class: "critical_write", execution_gate: "confirmation" });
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
    // The 404 and the 503 are not listed: a 404 names nothing, the 503 is read by its own client path.
    expect(FINANCE_DETAIL_CODES.has("audit_assignment_not_found")).toBe(false);
    expect(FINANCE_DETAIL_CODES.has("member_service_unavailable")).toBe(false);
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
    expect(calls).toHaveLength(0);
    expect(shown.status).toBe("confirmation_required");
    const preview = (shown.result as { preview: { preview_id: string; confirmation_token: string; summary: string; safe_summary: string; effects: Array<Record<string, JsonValue>> } }).preview;
    expect(preview.summary).toBe("audit-assignment: create");
    expect(preview.safe_summary).toContain("2027-03-31");
    expect(preview.safe_summary).toContain("begrenzt die Zuweisung sie nicht");
    expect(preview.effects.map((effect) => effect.type)).toEqual(["backend_mutation", "audit_assignment_create"]);
    expect(preview.effects[1]).toMatchObject({ finance_plan_id: planId, user_id: userId, valid_until: "2027-03-31", read_only: true });

    const done = await run(finance, { ...input, confirmation: confirmWith(preview) });
    expect(done.status).toBe("completed");
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`POST /clubs/${clubId}/finance/audit-assignments`]);
    expect(calls[0]?.body).toEqual({ finance_plan_id: planId, user_id: userId, valid_until: "2027-03-31" });
    expect(done.result).toMatchObject({ id: assignmentId, active: true, has_finance_right: false });
  });

  test("die Bestätigung gilt nur für genau diese Eingabe", async () => {
    const { calls, client } = recording(() => row());
    const finance = toolSet(client);
    const shown = await run(finance, input);
    const preview = (shown.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
    await expect(run(finance, { ...input, valid_until: "2027-06-30", confirmation: confirmWith(preview) })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    expect(calls).toHaveLength(0);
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
