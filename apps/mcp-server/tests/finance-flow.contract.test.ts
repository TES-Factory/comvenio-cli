import { describe, expect, test } from "bun:test";

import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { createK14ToolSet, HUB_ACTION_DEFINITIONS } from "../src/tools/finance/index.ts";
import { minimizePosition } from "../src/tools/finance/privacy.ts";

// finanz-fluss v1.2 (stage Z4.1): link a position to a project, classify, take over,
// read the flow, complete an item, move an entry. Routes exactly as in finance-service.

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const actorId = "44444444-4444-4444-8444-444444444444";
const positionId = "22222222-2222-4222-8222-222222222222";
const entryId = "33333333-3333-4333-8333-333333333333";
const planId = "55555555-5555-4555-8555-555555555555";
const investmentId = "66666666-6666-4666-8666-666666666666";
const itemId = "99999999-9999-4999-8999-999999999999";
const foreignItemId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/** The answers of an own project with one item and the plan of the club. */
const projectAnswer = (request: ComvenioApiRequest): JsonValue | undefined => {
  if (request.path === `/investment-plans/${investmentId}`) return { plan: { id: investmentId, club_id: clubId } };
  if (request.path === `/investment-plans/${investmentId}/items`) return [{ id: itemId, investment_plan_id: investmentId }];
  if (request.path === `/investment-plans/${investmentId}/funding-sources`) return [];
  if (request.path === `/clubs/${clubId}/finance-plans/by-id/${planId}`) return { id: planId, club_id: clubId };
  return undefined;
};

const context: RequestContext = {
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
};
const manager: CapabilitySnapshot = {
  member_id: actorId,
  subject_id: actorId,
  club_id: clubId,
  department_ids: [],
  permissions: { manage_finances: true },
  sources: [],
  capability_version: "test-1",
  generated_at: "2026-12-09T00:00:00Z",
  observed_at: "2026-12-09T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
};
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

const operation = (action: string, op: string) => HUB_ACTION_DEFINITIONS[action]!.operations[op]!;
const routeOf = (action: string, op: string) => operation(action, op).backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`);

describe("finanz-fluss v1.2: Vorhaben und Haushalt", () => {
  test("Routen und Freigabestufen wie im Dienst", () => {
    const entry = "cai.finance.25.entry_correction";
    expect(routeOf(entry, "flow_link_set")).toContain("PUT /positions/{position_id}/flow-link");
    expect(routeOf(entry, "flow_link_remove")).toContain("DELETE /positions/{position_id}/flow-link");
    expect(routeOf(entry, "classification")).toContain("PUT /positions/{position_id}/classification");
    expect(routeOf(entry, "flow_versions")).toContain("GET /flow-versions");
    expect(routeOf(entry, "entry_reassign")).toContain("POST /entries/{entry_id}/reassign");
    expect(routeOf("cai.finance.32.investment_plan", "flow")).toContain("GET /investment-plans/{investment_plan_id}/flow");
    expect(routeOf("cai.finance.32.investment_plan", "take_over")).toContain("POST /investment-plans/{investment_plan_id}/take-over");
    expect(routeOf("cai.finance.33.investment_item", "complete")).toContain("POST /investment-items/{item_id}/complete");
    expect(routeOf("cai.finance.33.investment_item", "reopen")).toContain("POST /investment-items/{item_id}/reopen");
    // Moving a link or an entry is confirmed by a human after a preview.
    for (const op of ["flow_link_set", "flow_link_remove", "entry_reassign"]) {
      expect(operation(entry, op).execution_gate).toBe("confirmation");
    }
    // A take-over creates and links positions: confirmed too (Gegenlesen 1b519f34, 3).
    expect(operation("cai.finance.32.investment_plan", "take_over").execution_gate).toBe("confirmation");
  });

  test("flow_link_set prüft den Posten des Vereins und schickt Ziel, Funktion und Grund", async () => {
    const own = recording((request): JsonValue => projectAnswer(request) ?? { id: positionId, club_id: clubId });
    await createK14ToolSet({ client: own.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "flow_link_set", position_id: positionId, investment_plan_id: investmentId, target_type: "INVESTMENT_ITEM", target_id: itemId, function: "COST", reason: "Rohbau" },
      context, capability_snapshot: manager,
    });
    const put = own.calls.at(-1)!;
    expect(`${put.method} ${put.path}`).toBe(`PUT /positions/${positionId}/flow-link`);
    expect(put.body).toEqual({ target_type: "INVESTMENT_ITEM", target_id: itemId, function: "COST", reason: "Rohbau" });

    const foreign = recording(() => ({ id: positionId, club_id: otherClubId }));
    await expect(createK14ToolSet({ client: foreign.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "flow_link_set", position_id: positionId, investment_plan_id: investmentId, target_type: "INVESTMENT_ITEM", target_id: itemId, function: "COST" },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(foreign.calls.every((call) => call.method === "GET")).toBe(true);
  });

  test("ein Ziel außerhalb der Vorhaben des Vereins wird nicht verknüpft", async () => {
    const own = recording((request): JsonValue => projectAnswer(request) ?? { id: positionId, club_id: clubId });
    await expect(createK14ToolSet({ client: own.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "flow_link_set", position_id: positionId, investment_plan_id: investmentId, target_type: "INVESTMENT_ITEM", target_id: foreignItemId, function: "COST" },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(own.calls.every((call) => call.method === "GET")).toBe(true);
  });

  test("eine Übernahmezeile mit fremdem Ziel oder ein fremder Haushalt schreibt nichts", async () => {
    for (const [line, planAnswer] of [
      [{ target_type: "INVESTMENT_ITEM", target_id: foreignItemId, function: "COST", amount_cents: 1 }, { id: planId, club_id: clubId }],
      [{ target_type: "INVESTMENT_ITEM", target_id: itemId, function: "COST", amount_cents: 1 }, { id: planId, club_id: otherClubId }],
    ] as const) {
      const rec = recording((request): JsonValue => request.path === `/clubs/${clubId}/finance-plans/by-id/${planId}` ? planAnswer : projectAnswer(request) ?? {});
      await expect(createK14ToolSet({ client: rec.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
        action_id: "cai.finance.32.investment_plan",
        input: { club_id: clubId, operation: "take_over", investment_plan_id: investmentId, data: { finance_plan_id: planId, preview: false, lines: [line] } },
        context, capability_snapshot: manager,
      })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
      expect(rec.calls.every((call) => call.method === "GET")).toBe(true);
    }
  });

  test("eine Postenkennung besteht nicht als Förderquelle, ein Abteilungshaushalt ist kein Ziel", async () => {
    const cases: Array<[JsonValue, JsonValue, string]> = [
      [{ target_type: "FUNDING_SOURCE", target_id: itemId, function: "GRANT", amount_cents: 1 }, { id: planId, club_id: clubId }, "TENANT_MISMATCH"],
      [{ target_type: "INVESTMENT_ITEM", target_id: itemId, function: "COST", amount_cents: 1 }, { id: planId, club_id: clubId, department_id: actorId }, "VALIDATION_FAILED"],
    ];
    for (const [line, planAnswer, code] of cases) {
      const rec = recording((request): JsonValue => request.path === `/clubs/${clubId}/finance-plans/by-id/${planId}` ? planAnswer : projectAnswer(request) ?? {});
      await expect(createK14ToolSet({ client: rec.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
        action_id: "cai.finance.32.investment_plan",
        input: { club_id: clubId, operation: "take_over", investment_plan_id: investmentId, data: { finance_plan_id: planId, preview: false, lines: [line] } },
        context, capability_snapshot: manager,
      })).rejects.toMatchObject({ code });
      expect(rec.calls.every((call) => call.method === "GET")).toBe(true);
    }
  });

  test("das Dashboard trägt keine Ampel und nimmt die Planwerte aus der Finanzierung", async () => {
    const own = recording((request): JsonValue => request.path.endsWith("/dashboard")
      ? { plan: { id: investmentId, club_id: clubId }, feasibility: { funding_cents: 5_200_000, own_share_cents: 9_900_000, status: "MACHBAR" },
          funding: { total_funding_cents: 11_200_000, own_share_cents: 3_900_000 } }
      : projectAnswer(request) ?? {});
    const result = await createK14ToolSet({ client: own.client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.32.investment_plan",
      input: { club_id: clubId, operation: "dashboard", investment_plan_id: investmentId },
      context, capability_snapshot: manager,
    });
    const answer = result.result as { feasibility: Record<string, unknown>; funding: Record<string, unknown> };
    expect(answer.feasibility.status).toBeNull();
    expect(answer.feasibility.planned_funding_cents).toBeUndefined();
    expect(answer.funding).toMatchObject({ planned_funding_cents: 11_200_000, rest_by_plan_cents: 3_900_000 });
    expect(JSON.stringify(result.result)).not.toContain("MACHBAR");
  });

  test("Machbarkeit und Dashboard tragen keine Ampel (v1.2 N1)", async () => {
    const own = recording((request): JsonValue => request.path.endsWith("/feasibility")
      ? { total_cost_cents: 100, funding_cents: 100, own_share_cents: 0, available_capital_cents: 0, buffer_cents: 0, status: "MACHBAR" }
      : projectAnswer(request) ?? {});
    const result = await createK14ToolSet({ client: own.client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.32.investment_plan",
      input: { club_id: clubId, operation: "feasibility", investment_plan_id: investmentId },
      context, capability_snapshot: manager,
    });
    expect(result.result).toMatchObject({ status: null, coverage_basis: "PLAN_ONLY" });
    expect(JSON.stringify(result.result)).not.toContain("MACHBAR");
  });

  test("flow liest mit Stichtag und Erfassungsstand, take_over schickt die Vorschau", async () => {
    const own = recording((request): JsonValue => projectAnswer(request) ?? { lines: [] });
    const tools = createK14ToolSet({ client: own.client, write_safety: allowWrites, confirmation: confirmAll });
    await tools.execute({
      action_id: "cai.finance.32.investment_plan",
      input: { club_id: clubId, operation: "flow", investment_plan_id: investmentId, as_of: "2026-12-06", as_recorded: "2026-12-06T23:59:59Z" },
      context, capability_snapshot: manager,
    });
    const read = own.calls.at(-1)!;
    expect(`${read.method} ${read.path}`).toBe(`GET /investment-plans/${investmentId}/flow`);
    expect(read.query).toEqual({ as_of: "2026-12-06", as_recorded: "2026-12-06T23:59:59Z" });

    const body = { finance_plan_id: planId, preview: true, lines: [{ target_type: "INVESTMENT_ITEM", target_id: itemId, function: "COST", amount_cents: 9500000 }] };
    await tools.execute({
      action_id: "cai.finance.32.investment_plan",
      input: { club_id: clubId, operation: "take_over", investment_plan_id: investmentId, data: body },
      context, capability_snapshot: manager,
    });
    const post = own.calls.at(-1)!;
    expect(`${post.method} ${post.path}`).toBe(`POST /investment-plans/${investmentId}/take-over`);
    expect(post.body).toEqual(body);
  });

  test("ein fremdes Vorhaben wird weder gelesen noch übernommen", async () => {
    const foreign = recording(() => ({ plan: { id: investmentId, club_id: otherClubId } }));
    await expect(createK14ToolSet({ client: foreign.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.32.investment_plan",
      input: { club_id: clubId, operation: "take_over", investment_plan_id: investmentId, data: { finance_plan_id: planId, lines: [] } },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(foreign.calls.every((call) => call.method === "GET")).toBe(true);
  });

  test("entry_reassign prüft die Buchung des Vereins und schickt Ziel und Grund", async () => {
    const own = recording((request): JsonValue => request.method === "GET"
      ? (request.path.startsWith("/positions") ? { id: positionId, club_id: clubId } : { id: entryId, club_id: clubId })
      : { id: entryId, changed: true });
    await createK14ToolSet({ client: own.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "entry_reassign", entry_id: entryId, position_id: positionId, reason: "Bausteinaktion" },
      context, capability_snapshot: manager,
    });
    const post = own.calls.at(-1)!;
    expect(`${post.method} ${post.path}`).toBe(`POST /entries/${entryId}/reassign`);
    expect(post.body).toEqual({ position_id: positionId, reason: "Bausteinaktion" });
    expect(own.calls.some((call) => call.method === "GET" && call.path === `/positions/${positionId}`)).toBe(true);

    // In a department context the entry's own position must stand there too: one of another
    // department moves nothing.
    const departmentContext = { ...context, department_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
    const otherPosition = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const split = recording((request): JsonValue => request.path === `/entries/${entryId}`
      ? { id: entryId, club_id: clubId, budget_position_id: otherPosition }
      : request.path === `/positions/${otherPosition}` ? { id: otherPosition, club_id: clubId, department_id: actorId }
        : { id: positionId, club_id: clubId, department_id: departmentContext.department_id });
    await expect(createK14ToolSet({ client: split.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "entry_reassign", entry_id: entryId, position_id: positionId, reason: "Bausteinaktion" },
      context: departmentContext, capability_snapshot: { ...manager, department_ids: [departmentContext.department_id] },
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH", message: expect.stringContaining("Position der Buchung") });
    expect(split.calls.every((call) => call.method === "GET")).toBe(true);

    // A target position of another club: nothing is moved.
    const foreign = recording((request): JsonValue => request.path.startsWith("/positions") ? { id: positionId, club_id: otherClubId } : { id: entryId, club_id: clubId });
    await expect(createK14ToolSet({ client: foreign.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "entry_reassign", entry_id: entryId, position_id: positionId, reason: "Bausteinaktion" },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(foreign.calls.every((call) => call.method === "GET")).toBe(true);
  });

  test("flow_versions fragt den Posten des Vereins", async () => {
    const own = recording((request): JsonValue => request.method === "GET" && request.path.startsWith("/positions")
      ? { id: positionId, club_id: clubId } : []);
    await createK14ToolSet({ client: own.client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "flow_versions", position_id: positionId, object_type: "FLOW_LINK" },
      context, capability_snapshot: manager,
    });
    const read = own.calls.at(-1)!;
    expect(`${read.method} ${read.path}`).toBe("GET /flow-versions");
    expect(read.query).toEqual({ object_type: "FLOW_LINK", object_id: positionId });
  });

  test("ein Posten nennt von seiner Verknüpfung nur Typ, Funktion und Jahr", () => {
    const out = minimizePosition({ id: positionId, club_id: clubId, position_kind: "PROJECT_FUNDING", review_state: null,
      flow_link: { target_type: "FUNDING_SOURCE", target_id: itemId, target_title: "Spende Familie Muster", function: "DONATION", slice_year: 2026 } }) as Record<string, unknown>;
    expect(out.flow_link).toEqual({ target_type: "FUNDING_SOURCE", function: "DONATION", slice_year: 2026 });
    expect(out.position_kind).toBe("PROJECT_FUNDING");
    expect(JSON.stringify(out)).not.toContain("Muster");
  });

  test("die Art eines Postens ändert sich nicht im Abteilungskontext", async () => {
    const departmentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const rec = recording((): JsonValue => ({ id: positionId, club_id: clubId, department_id: departmentId }));
    await expect(createK14ToolSet({ client: rec.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.11.position_update",
      input: { club_id: clubId, position_id: positionId, changes: { position_kind: "PROJECT_COST" } },
      context: { ...context, department_id: departmentId }, capability_snapshot: { ...manager, department_ids: [departmentId] },
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringContaining("Vereinskontext") });
    expect(rec.calls).toHaveLength(0);
  });
});
