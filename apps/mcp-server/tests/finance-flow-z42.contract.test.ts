import { describe, expect, test } from "bun:test";

import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import { createConnectorError } from "@comvenio/connector-contracts";
import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createK14ToolSet, HUB_ACTION_DEFINITIONS, HUB_ACTION_SCHEMAS } from "../src/tools/finance/index.ts";
import { REPAYMENT_APPLICATION_NOTE } from "../src/tools/finance/hub.ts";
import { buildK14Preview, PRIVATE_NAMES_HINT } from "../src/tools/finance/preview.ts";
import { redactFinanceValue } from "../src/tools/finance/privacy.ts";
import type { K14ActionId } from "../src/tools/finance/types.ts";

// finanz-fluss v1.3 (stage Z4.2): funding case and decisions, coverage, loan schedule,
// instalments, liquidity, final costs. Routes exactly as in finance-service #160.

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const actorId = "44444444-4444-4444-8444-444444444444";
const entryId = "33333333-3333-4333-8333-333333333333";
const accountId = "22222222-2222-4222-8222-222222222222";
const investmentId = "66666666-6666-4666-8666-666666666666";
const itemId = "99999999-9999-4999-8999-999999999999";
const sourceId = "55555555-5555-4555-8555-555555555555";
const caseId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const detailId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const decisionId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const departmentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const PLAN: K14ActionId = "cai.finance.32.investment_plan";
const ITEM: K14ActionId = "cai.finance.33.investment_item";
const FUNDING: K14ActionId = "cai.finance.34.investment_funding";

/** The answers of an own project: one item, one grant source, one loan, one funding case. */
const projectAnswer = (request: ComvenioApiRequest): JsonValue | undefined => {
  if (request.path === `/investment-plans/${investmentId}`) return { plan: { id: investmentId, club_id: clubId } };
  if (request.path === `/investment-plans/${investmentId}/items`) return [{ id: itemId, investment_plan_id: investmentId }];
  if (request.path === `/investment-plans/${investmentId}/funding-sources`) return [{ id: sourceId, investment_plan_id: investmentId }];
  if (request.path === `/investment-plans/${investmentId}/loan-details`) return [{ id: detailId, funding_source_id: sourceId }];
  if (request.path === `/funding-cases/${caseId}` && request.method === "GET") return { id: caseId, club_id: clubId, investment_plan_id: investmentId, conditions_check: { state: "MET", checked_at: "2026-05-12T12:00:00Z", checked_by: actorId } };
  if (request.path === `/clubs/${clubId}/money-accounts`) return [{ id: accountId, club_id: clubId }];
  if (request.path === `/entries/${entryId}`) return { id: entryId, club_id: clubId };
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
function refusing(code: "NOT_FOUND", path: string, rest: (request: ComvenioApiRequest) => JsonValue) {
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(request);
      if (request.path === path) throw createConnectorError({ code, message: "Not Found", request_id: context.request_id, retryable: false });
      return rest(request) as T;
    },
  };
  return { calls, client };
}
const run = (client: ComvenioApiClient, action_id: K14ActionId, input: Record<string, JsonValue>, ctx: RequestContext = context, snapshot: CapabilitySnapshot = manager) =>
  createK14ToolSet({ client, write_safety: allowWrites, confirmation: confirmAll }).execute({ action_id, input: { club_id: clubId, ...input }, context: ctx, capability_snapshot: snapshot });

const operation = (action: string, op: string) => HUB_ACTION_DEFINITIONS[action]!.operations[op]!;
const routeOf = (action: string, op: string) => operation(action, op).backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`);

/** A coverage answer of the service at F1 (data set K21), with computed_status beside status. */
const COVERAGE = {
  investment_plan_id: investmentId, as_of: "2026-12-06", cost_forecast_cents: 15_100_000,
  equity_capital: { amount_cents: 3_500_000, as_of: "2026-01-01" },
  expected: { coverage_cents: 11_200_000, own_need_cents: 3_900_000, buffer_cents: -400_000, missing_cents: 400_000, computed_status: "KNAPP", status: "KNAPP" },
  secured: { coverage_cents: 10_480_000, own_need_cents: 4_620_000, buffer_cents: -1_120_000, missing_cents: 1_120_000, computed_status: "NICHT_MACHBAR", status: "NICHT_MACHBAR" },
  sources: [], status_caveats: ["FINAL_COSTS_UNCONFIRMED"],
};

describe("finanz-fluss v1.3: Routen, Freigabestufen, Rechte", () => {
  test("Routen wie im Dienst", () => {
    expect(routeOf(PLAN, "coverage")).toContain("GET /investment-plans/{investment_plan_id}/coverage");
    expect(routeOf(PLAN, "liquidity")).toContain("GET /investment-plans/{investment_plan_id}/liquidity");
    expect(routeOf(PLAN, "loan_instalments")).toContain("GET /clubs/{club_id}/finance/loan-instalments");
    expect(routeOf(PLAN, "project_versions")).toContain("GET /flow-versions");
    expect(routeOf(ITEM, "final_cost")).toContain("PATCH /investment-items/{item_id}/final-cost");
    expect(routeOf(FUNDING, "funding_case_create")).toContain("POST /investment-plans/{investment_plan_id}/funding-sources/{source_id}/funding-case");
    expect(routeOf(FUNDING, "funding_case_show")).toContain("GET /funding-cases/{case_id}");
    expect(routeOf(FUNDING, "funding_case_update")).toContain("PATCH /funding-cases/{case_id}");
    expect(routeOf(FUNDING, "decisions")).toContain("GET /funding-cases/{case_id}/decisions");
    expect(routeOf(FUNDING, "decision_create")).toContain("POST /funding-cases/{case_id}/decisions");
    expect(routeOf(FUNDING, "loan_schedule")).toContain("GET /loan-details/{detail_id}/schedule");
    expect(routeOf(FUNDING, "instalment_book")).toContain("POST /loan-details/{detail_id}/instalments/{no}/book");
  });

  test("Bescheide, Fördervorgang und Raten verlangen eine Bestätigung; Lesen braucht finance.read", () => {
    for (const op of ["funding_case_create", "funding_case_update", "decision_create", "instalment_book"]) {
      expect(operation(FUNDING, op).execution_gate, op).toBe("confirmation");
      expect(operation(FUNDING, op).required_scopes, op).toEqual(["finance.write"]);
      expect(operation(FUNDING, op).permission_policy.any_of, op).toEqual(["manage_finances", "manage_club_settings"]);
    }
    expect(operation(ITEM, "final_cost").execution_gate).toBe("write_safety");
    for (const [action, op] of [[PLAN, "coverage"], [PLAN, "liquidity"], [PLAN, "loan_instalments"], [PLAN, "project_versions"], [FUNDING, "funding_case_show"], [FUNDING, "decisions"], [FUNDING, "loan_schedule"]] as const) {
      expect(operation(action, op).required_scopes, op).toEqual(["finance.read"]);
      expect(operation(action, op).permission_policy.any_of, op).toContain("view_finances");
    }
  });

  test("B10: jede neue Operation ist vereinsweit — keine Abteilung in der Eingabe", () => {
    const ops: Array<[string, string]> = [
      [PLAN, "coverage"], [PLAN, "liquidity"], [PLAN, "loan_instalments"], [PLAN, "project_versions"], [ITEM, "final_cost"],
      ...["funding_case_create", "funding_case_show", "funding_case_update", "decisions", "decision_create", "loan_schedule", "instalment_book"].map((op): [string, string] => [FUNDING, op]),
    ];
    for (const [action, op] of ops) {
      expect(operation(action, op).permission_policy.department_scope, op).toBe("forbidden");
    }
    const parsed = HUB_ACTION_SCHEMAS[PLAN]!.input.safeParse({ club_id: clubId, department_id: departmentId, operation: "coverage", investment_plan_id: investmentId });
    expect(parsed.success).toBe(false);
  });

  test("eine Abteilungsrolle erhält über Z4.2 nichts", async () => {
    const departmentContext = { ...context, department_id: departmentId };
    const rec = recording((request) => projectAnswer(request) ?? COVERAGE);
    await expect(run(rec.client, PLAN, { operation: "coverage", investment_plan_id: investmentId }, departmentContext, { ...manager, department_ids: [departmentId] }))
      .rejects.toBeDefined();
    expect(rec.calls).toEqual([]);
  });
});

describe("finanz-fluss v1.3 B2: Ampel nur aus der neuen Deckung", () => {
  test("coverage gibt status nur aus secured, mit status_caveats, nie computed_status", async () => {
    const rec = recording((request) => projectAnswer(request) ?? COVERAGE);
    const result = await run(rec.client, PLAN, { operation: "coverage", investment_plan_id: investmentId, as_of: "2026-12-06", as_recorded: "2026-12-06T23:59:59Z" });
    const read = rec.calls.at(-1)!;
    expect(`${read.method} ${read.path}`).toBe(`GET /investment-plans/${investmentId}/coverage`);
    expect(read.query).toEqual({ as_of: "2026-12-06", as_recorded: "2026-12-06T23:59:59Z" });
    const answer = result.result as Record<string, any>;
    expect(answer.secured).toMatchObject({ status: "NICHT_MACHBAR", missing_cents: 1_120_000 });
    expect(answer.secured!.computed_status).toBeUndefined();
    expect(answer.expected).toEqual({ coverage_cents: 11_200_000, own_need_cents: 3_900_000, buffer_cents: -400_000, missing_cents: 400_000 });
    expect(answer.status_caveats).toEqual(["FINAL_COSTS_UNCONFIRMED"]);
    expect(JSON.stringify(result.result)).not.toContain("computed_status");
    expect(JSON.stringify(result.result)).not.toContain("KNAPP");
  });

  test("OPEN_REVIEW geht mit seinen Hinweisen durch; ohne bestätigtes Kapital oder ohne Hinweise keine Ampel", async () => {
    const review = recording((request) => projectAnswer(request) ?? { ...COVERAGE, secured: { ...COVERAGE.secured, status: "OPEN_REVIEW", computed_status: "MACHBAR" } });
    expect(((await run(review.client, PLAN, { operation: "coverage", investment_plan_id: investmentId })).result as any).secured.status).toBe("OPEN_REVIEW");

    const unconfirmed = recording((request) => projectAnswer(request) ?? { ...COVERAGE, status_caveats: ["CAPITAL_UNCONFIRMED"], secured: { ...COVERAGE.secured, status: "MACHBAR" } });
    const a = (await run(unconfirmed.client, PLAN, { operation: "coverage", investment_plan_id: investmentId })).result as any;
    expect(a.secured.status).toBeNull();
    expect(a.status_caveats).toEqual(["CAPITAL_UNCONFIRMED"]);

    const { status_caveats: _gone, ...bare } = COVERAGE;
    const noCaveats = recording((request) => projectAnswer(request) ?? { ...bare, secured: { ...COVERAGE.secured, status: "MACHBAR" } });
    const b = (await run(noCaveats.client, PLAN, { operation: "coverage", investment_plan_id: investmentId })).result as any;
    expect(b.secured.status).toBeNull();
    expect(b.status_caveats).toEqual([]);
    expect(JSON.stringify(b)).not.toContain("MACHBAR");
  });

  test("die vier alten Ansichten bleiben PLAN_ONLY ohne Ampel, auch mit einem neuen Block im Dashboard", async () => {
    const rec = recording((request): JsonValue => request.path.endsWith("/dashboard")
      ? { plan: { id: investmentId, club_id: clubId }, feasibility: { status: "MACHBAR", funding_cents: 1 }, funding: { total_funding_cents: 1, own_share_cents: 0 } }
      : request.path.endsWith("/feasibility") ? { status: "MACHBAR", funding_cents: 1 }
      : request.path.endsWith("/funding-summary") ? { total_funding_cents: 1, own_share_cents: 0 }
      : request.path.endsWith("/flow") ? { investment_plan_id: investmentId, totals: { planned_cents: 1 }, items: [], sources: [], years: [] }
      : projectAnswer(request) ?? {});
    for (const op of ["dashboard", "feasibility", "funding_summary", "flow"]) {
      const result = await run(rec.client, PLAN, { operation: op, investment_plan_id: investmentId });
      expect(result.result, op).toMatchObject({ coverage_basis: "PLAN_ONLY" });
      expect(JSON.stringify(result.result), op).not.toContain("MACHBAR");
    }
  });

  test("Mischversion: ein Dienst ohne Z4.2 antwortet 404 — „Deckung noch nicht verfügbar“, kein Fehler, keine Ampel", async () => {
    for (const [op, path, word] of [
      ["coverage", `/investment-plans/${investmentId}/coverage`, "Deckung"],
      ["liquidity", `/investment-plans/${investmentId}/liquidity`, "Liquidität"],
    ] as const) {
      const old = refusing("NOT_FOUND", path, (request) => projectAnswer(request) ?? {});
      const result = await run(old.client, PLAN, { operation: op, investment_plan_id: investmentId });
      expect(result.result, op).toMatchObject({ available: false, investment_plan_id: investmentId });
      expect(String((result.result as any).message), op).toContain(`${word} noch nicht verfügbar`);
    }
    // An unknown project stays a plain 404: the preflight finds nothing.
    const gone = refusing("NOT_FOUND", `/investment-plans/${investmentId}`, () => ({}));
    await expect(run(gone.client, PLAN, { operation: "coverage", investment_plan_id: investmentId })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test("liquidity schickt until; reach geht nur mit seinen Hinweisen", async () => {
    const rec = recording((request) => projectAnswer(request) ?? { investment_plan_id: investmentId, secured: { reach: "DOES_NOT_REACH" }, expected: { reach: "REACHES" } });
    const result = await run(rec.client, PLAN, { operation: "liquidity", investment_plan_id: investmentId, as_of: "2026-12-31", as_recorded: "2027-01-05T23:59:59Z", until: "2027-01-31" });
    expect(rec.calls.at(-1)!.query).toEqual({ as_of: "2026-12-31", as_recorded: "2027-01-05T23:59:59Z", until: "2027-01-31" });
    expect((result.result as any).secured.reach).toBeNull();
    expect((result.result as any).expected.reach).toBeNull();
  });
});

describe("Gegenlesen 704caf8d..51b24773: Antwortabgleich, Datensparsamkeit, Anzeigeregel", () => {
  test("8: Deckung und Liquidität eines anderen Vorhabens gehen nicht hinaus", async () => {
    const otherPlan = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    for (const op of ["coverage", "liquidity"]) {
      const rec = recording((request) => projectAnswer(request) ?? { ...COVERAGE, investment_plan_id: otherPlan, status_caveats: [] });
      await expect(run(rec.client, PLAN, { operation: op, investment_plan_id: investmentId }), op).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    }
  });

  test("8: Rate 2 angefordert, Antwort für Rate 1 — Fehler, keine Ausgabe", async () => {
    const data = { existing_entry_ids: [entryId], payment_date: "2026-06-30" };
    const wrong = recording((request) => projectAnswer(request) ?? { id: decisionId, loan_detail_id: detailId, no: 1, document_group_id: caseId, warnings: [] });
    let shown: unknown = null;
    await expect((async () => { shown = await run(wrong.client, FUNDING, { operation: "instalment_book", investment_plan_id: investmentId, detail_id: detailId, no: 2, data }); })()).rejects.toBeDefined();
    expect(shown).toBeNull();
    const otherLoan = recording((request) => projectAnswer(request) ?? { id: decisionId, loan_detail_id: caseId, no: 2, document_group_id: caseId, warnings: [] });
    await expect(run(otherLoan.client, FUNDING, { operation: "instalment_book", investment_plan_id: investmentId, detail_id: detailId, no: 2, data })).rejects.toBeDefined();
  });

  test("11: Deckung ohne Quellen- und Postentitel und ohne Freitexte zum Kapital; mit include_texts vollständig", async () => {
    const answer = {
      ...COVERAGE, status_caveats: [],
      equity_capital: { amount_cents: 3_500_000, origin: "Tagesgeld bei Max Muster", binding: "Rücklage laut Beschluss" },
      items: [{ id: itemId, title: "Rohbau Fa. Muster", final_cost_cents: 9_500_000 }],
      sources: [{ id: sourceId, title: "Darlehen Max Muster", type: "LOAN", planned_cents: 6_000_000 }],
    };
    const rec = recording((request) => projectAnswer(request) ?? answer);
    const plain = (await run(rec.client, PLAN, { operation: "coverage", investment_plan_id: investmentId })).result as Record<string, any>;
    expect(JSON.stringify(plain)).not.toContain("Muster");
    expect(JSON.stringify(plain)).not.toContain("Rücklage");
    expect(plain.items[0]).toEqual({ id: itemId, final_cost_cents: 9_500_000 });
    expect(plain.sources[0]).toMatchObject({ id: sourceId, planned_cents: 6_000_000 });
    expect(plain.texts_omitted).toBe(true);
    expect(rec.calls.at(-1)!.query ?? {}).toEqual({});
    const full = (await run(rec.client, PLAN, { operation: "coverage", investment_plan_id: investmentId, include_texts: true })).result as Record<string, any>;
    expect(full.sources[0].title).toBe("Darlehen Max Muster");
    expect(full.equity_capital.origin).toBe("Tagesgeld bei Max Muster");
    expect(rec.calls.at(-1)!.query ?? {}).toEqual({});
  });

  test("11: Liquidität ohne Titel in den Zeilen; feste Bezeichnungen bleiben", async () => {
    const answer = {
      investment_plan_id: investmentId, status_caveats: [], expected: { reach: "DOES_NOT_REACH" }, secured: { reach: "DOES_NOT_REACH" },
      open_flows: [
        { date: "2026-12-15", kind: "COST_REST", label: "Rohbau Fa. Muster", amount_cents: -6_650_000, secured: true },
        { date: "2026-12-06", kind: "LOAN_INSTALMENTS_DUE", label: "6 Raten", amount_cents: -201_462, secured: true },
      ],
      undated: [{ date: null, kind: "DONATION", label: "Spende Max Muster", amount_cents: 1, secured: false, reason: "NO_DATE" }],
    };
    const rec = recording((request) => projectAnswer(request) ?? answer);
    const plain = (await run(rec.client, PLAN, { operation: "liquidity", investment_plan_id: investmentId })).result as Record<string, any>;
    expect(JSON.stringify(plain)).not.toContain("Muster");
    expect(plain.open_flows[1].label).toBe("6 Raten");
    expect(plain.expected.reach).toBe("DOES_NOT_REACH");
    const full = (await run(rec.client, PLAN, { operation: "liquidity", investment_plan_id: investmentId, include_texts: true })).result as Record<string, any>;
    expect(full.open_flows[0].label).toBe("Rohbau Fa. Muster");
  });

  test("11: Versionen nennen nur Art, Zeit und geänderte Felder — frühere Zwecke nur mit include_texts", async () => {
    const versions = [{ object_type: "FUNDING_CASE", object_id: caseId, version_no: 2, action: "UPDATE", at: "2026-12-10T10:00:00Z", by: actorId, reason: "Max Muster rief an",
      before: { purpose: "Anbau für Max Muster", counterparty: "Max Muster", basis: "DECISION" }, after: { purpose: "Anbau", counterparty: null, basis: "DECISION" } }];
    const rec = recording((request) => request.path === "/flow-versions" ? versions : projectAnswer(request)!);
    const plain = (await run(rec.client, PLAN, { operation: "project_versions", investment_plan_id: investmentId, object_type: "FUNDING_CASE", object_id: caseId })).result as any[];
    expect(plain).toEqual([{ object_type: "FUNDING_CASE", object_id: caseId, version_no: 2, action: "UPDATE", at: "2026-12-10T10:00:00Z", changed_fields: ["counterparty", "purpose"], reason_present: true }]);
    expect(rec.calls.at(-1)!.query).toEqual({ object_type: "FUNDING_CASE", object_id: caseId });
    const full = (await run(rec.client, PLAN, { operation: "project_versions", investment_plan_id: investmentId, object_type: "FUNDING_CASE", object_id: caseId, include_texts: true })).result as any[];
    expect(full[0].before.counterparty).toBe("Max Muster");
    expect(JSON.stringify(full)).not.toContain(actorId);
  });

  test("18: Rückforderung mit Zinsen trägt den Hinweis auf die Anzeigeregel — in Deckung und Bescheid", async () => {
    const answer = { ...COVERAGE, status_caveats: [], sources: [{ id: sourceId, repayment_open_cents: 1_000_000, repayment_interest_cents: 50_000 }, { id: caseId, repayment_open_cents: 0, repayment_interest_cents: 0 }] };
    const rec = recording((request) => projectAnswer(request) ?? (answer as JsonValue));
    const shown = (await run(rec.client, PLAN, { operation: "coverage", investment_plan_id: investmentId })).result as Record<string, any>;
    expect(shown.sources[0].repayment_application_note).toBe(REPAYMENT_APPLICATION_NOTE);
    expect(shown.sources[1].repayment_application_note).toBeUndefined();
    const decision = recording((request) => projectAnswer(request) ?? { id: decisionId, funding_case_id: caseId, kind: "REVOCATION", repayment_interest_cents: 50_000, warnings: [] });
    const made = (await run(decision.client, FUNDING, { operation: "decision_create", case_id: caseId, data: { kind: "REVOCATION", decided_on: "2026-12-18", idempotency_key: "z" } })).result as Record<string, any>;
    expect(made.repayment_application_note).toBe(REPAYMENT_APPLICATION_NOTE);
  });

  test("9: Doppelbescheid — ohne confirm_duplicate 409 mit Code, mit confirm_duplicate angelegt", async () => {
    const body = { kind: "REVOCATION", decided_on: "2026-12-18", valid_claim_cents: 1_000_000, repayment_cents: 1_400_000, repayment_due: "2027-01-31", idempotency_key: "bsd2-cli" };
    const service = recording((request) => {
      const answer = projectAnswer(request);
      if (answer !== undefined) return answer;
      if ((request.body as Record<string, JsonValue>).confirm_duplicate !== true) {
        throw createConnectorError({ code: "CONFLICT", message: "Conflict", detail: `decision_duplicate_suspected: Decision ${decisionId} has the same kind, date and claim`, request_id: context.request_id, retryable: false });
      }
      return { id: decisionId, funding_case_id: caseId, kind: "REVOCATION", warnings: [] };
    });
    const refused = run(service.client, FUNDING, { operation: "decision_create", case_id: caseId, data: body });
    await expect(refused).rejects.toMatchObject({ code: "CONFLICT" });
    const error = await refused.catch((cause) => cause);
    expect(publicToolError(context, "https://mcp.comvenio.app", error, "write", FUNDING).structuredContent).toMatchObject({ code: "CONFLICT", detail: "decision_duplicate_suspected" });
    const made = await run(service.client, FUNDING, { operation: "decision_create", case_id: caseId, data: { ...body, confirm_duplicate: true } });
    expect((made.result as Record<string, any>).id).toBe(decisionId);
    expect(service.calls.filter((call) => call.method === "POST").map((call) => (call.body as Record<string, JsonValue>).confirm_duplicate)).toEqual([undefined, true]);
  });
});

describe("Gegenlesen 704caf8d..51b24773, 9: Vorschau vor der Bestätigung", () => {
  const definition = HUB_ACTION_DEFINITIONS[FUNDING]!;
  const plans = [
    { id: investmentId, club_id: clubId, year: 2026, period_start: "2026-01-01", period_end: "2026-12-31", department_id: null },
    { id: caseId, club_id: clubId, year: 2026, period_start: "2026-01-01", period_end: "2026-12-31", department_id: departmentId },
    { id: itemId, club_id: clubId, year: 2027, period_start: "2027-01-01", period_end: "2027-12-31", department_id: null },
  ];
  const schedule = { loan_detail_id: detailId, rows: [{ no: 2, due_date: "2026-06-30", interest_cents: 14_000, principal_cents: 19_577, payment_cents: 33_577 }] };
  const reads = (request: ComvenioApiRequest): JsonValue => request.path === `/clubs/${clubId}/finance-plans` ? plans : request.path === `/loan-details/${detailId}/schedule` ? schedule : {};

  test("instalment_book: Ratennummer, Zins, Tilgung, Zahlungstag, Haushalt und die Abweichung vom Plan", async () => {
    const rec = recording(reads);
    const input = { club_id: clubId, operation: "instalment_book", investment_plan_id: investmentId, detail_id: detailId, no: 2,
      data: { interest_cents: 15_000, principal_cents: 18_577, booking_date: "2026-06-30", payment_date: "2026-07-01", money_account_id: accountId, receipt_exemption_reason: "Kontoauszug" } };
    const preview = await buildK14Preview(definition, definition.operations.instalment_book!, input, context, rec.client);
    expect(preview.effects).toContainEqual(expect.objectContaining({
      type: "loan_instalment_booking", mode: "BOOK", no: 2, due_date: "2026-06-30", interest_cents: 15_000, principal_cents: 18_577,
      schedule_interest_cents: 14_000, schedule_principal_cents: 19_577, differs_from_schedule: true, payment_date: "2026-07-01", finance_plan_id: investmentId, finance_plan_year: 2026,
    }));
    for (const text of ["Rate 2", "fällig 2026-06-30", "Zins 150,00 €", "Tilgung 185,77 €", "Zahlungstag 2026-07-01", "Haushalt 2026", "Weicht vom Tilgungsplan ab"]) expect(preview.safe_summary, text).toContain(text);
    // Without reads (the confirmed call) the input alone is shown, never a guess.
    const bare = await buildK14Preview(definition, definition.operations.instalment_book!, input, context);
    expect(bare.effects).toContainEqual(expect.objectContaining({ schedule_read: false, finance_plan_id: null, differs_from_schedule: null }));
  });

  test("decision_create: Art, Anspruch, Rückforderung, Zielhaushalt des offenen Postens; confirm_duplicate sichtbar — beide Entscheidungen", async () => {
    const body = { kind: "REVOCATION", decided_on: "2026-12-18", valid_claim_cents: 1_000_000, repayment_cents: 1_400_000, repayment_due: "2027-01-31", idempotency_key: "bsd2", reason: "Max Muster" };
    const plain = await buildK14Preview(definition, definition.operations.decision_create!, { club_id: clubId, operation: "decision_create", case_id: caseId, data: body }, context, recording(reads).client);
    expect(plain.effects).toContainEqual(expect.objectContaining({ type: "funding_decision", kind: "REVOCATION", valid_claim_cents: 1_000_000, repayment_cents: 1_400_000,
      opens_open_item: true, open_item_plan_id: investmentId, open_item_plan_year: 2026, confirm_duplicate: false, reason_present: true }));
    for (const text of ["REVOCATION", "Anspruch 10.000,00 €".replace(".", ""), "Rückforderung 14000,00 €", "Haushalt 2026"]) expect(plain.safe_summary, text).toContain(text);
    expect(plain.safe_summary).not.toContain("Doppelerfassung");
    expect(plain.safe_summary).toContain(PRIVATE_NAMES_HINT);
    expect(JSON.stringify(plain)).not.toContain("Muster");
    const twice = await buildK14Preview(definition, definition.operations.decision_create!, { club_id: clubId, operation: "decision_create", case_id: caseId, data: { ...body, confirm_duplicate: true } }, context, recording(reads).client);
    expect(twice.effects).toContainEqual(expect.objectContaining({ type: "funding_decision", confirm_duplicate: true }));
    expect(twice.safe_summary).toContain("Doppelerfassung bewusst bestätigt (confirm_duplicate)");
    const interest = await buildK14Preview(definition, definition.operations.decision_create!, { club_id: clubId, operation: "decision_create", case_id: caseId, data: { ...body, repayment_interest_cents: 50_000, repayment_interest_due: "2027-01-31" } }, context, recording(reads).client);
    expect(interest.safe_summary).toContain("Anzeigeregel");
  });

  test("funding_case_*: Grundlage, Bedingungen, Raten, Felder — Freitexte nur als vorhanden, mit der Bitte zu privaten Namen", async () => {
    for (const operation of ["funding_case_create", "funding_case_update"] as const) {
      const data = { basis: "DECISION", purpose: "Anbau für Max Muster", counterparty: "Max Muster", conditions_check: { state: "OPEN" },
        instalments: [{ reference: "1", due_date: "2026-06-01", amount_cents: 2_400_000 }, { reference: "2", due_date: "2026-12-28", amount_cents: 1_600_000 }] };
      const preview = await buildK14Preview(definition, definition.operations[operation]!, { club_id: clubId, operation, investment_plan_id: investmentId, source_id: sourceId, case_id: caseId, data }, context);
      expect(preview.effects).toContainEqual(expect.objectContaining({ type: "funding_case_change", basis: "DECISION", conditions_state: "OPEN", instalments: 2, instalments_cents: 4_000_000, texts_present: ["purpose", "counterparty"] }));
      expect(preview.safe_summary).toContain(PRIVATE_NAMES_HINT);
      expect(JSON.stringify(preview)).not.toContain("Muster");
    }
  });
});

describe("Kennungen von Personen", () => {
  test("wer etwas eingereicht oder geändert hat, geht nicht hinaus; andere Werte unter by bleiben", () => {
    const answer = { timeline: [{ kind: "VERSION", by: actorId, version_no: 2 }], submitted_by: actorId, reversed_by_entry_id: caseId, group: { by: "MONTH" } };
    expect(redactFinanceValue(answer)).toEqual({ timeline: [{ kind: "VERSION", version_no: 2 }], reversed_by_entry_id: caseId, group: { by: "MONTH" } });
    expect(redactFinanceValue(answer, ["by"])).toMatchObject({ timeline: [{ by: actorId }] });
  });
});

describe("Prüfung vor dem Abschluss", () => {
  test("audit_check nennt Regeln und Zahlen, aber nicht die Kennung der Person, die geprüft hat", async () => {
    const planId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const rec = recording((request): JsonValue => request.path.endsWith("/audit-check")
      ? { plan_id: planId, year: 2027, status: "ACTIVE", checked_at: "2027-03-07T09:00:00Z", checked_by: actorId, entry_count: 3, rules: [], summary: { errors: 0, notes: 1, check_failed: 0 } }
      : { id: planId, club_id: clubId, year: 2027, status: "ACTIVE" });
    const result = await run(rec.client, "cai.finance.21.plan_period", { operation: "audit_check", plan_id: planId });
    expect(result.result).toMatchObject({ plan_id: planId, checked_at: "2027-03-07T09:00:00Z", summary: { notes: 1 } });
    expect(JSON.stringify(result.result)).not.toContain(actorId);
  });
});

describe("finanz-fluss v1.3 B4/B5: Fördervorgang und Bescheide", () => {
  test("funding_case_create prüft die Quelle im Vorhaben des Vereins und schickt den Rumpf", async () => {
    const body = { basis: "DECISION", purpose: "Anbau", conditions_check: { state: "MET" } };
    const rec = recording((request) => projectAnswer(request) ?? (request.method === "POST" ? { id: caseId, club_id: clubId, conditions_check: { state: "MET", checked_by: actorId } } : {}));
    const result = await run(rec.client, FUNDING, { operation: "funding_case_create", investment_plan_id: investmentId, source_id: sourceId, data: body });
    const post = rec.calls.at(-1)!;
    expect(`${post.method} ${post.path}`).toBe(`POST /investment-plans/${investmentId}/funding-sources/${sourceId}/funding-case`);
    expect(post.body).toEqual(body);
    expect(JSON.stringify(result.result)).not.toContain(actorId);

    const foreignSource = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const foreign = recording((request) => projectAnswer(request) ?? {});
    await expect(run(foreign.client, FUNDING, { operation: "funding_case_create", investment_plan_id: investmentId, source_id: foreignSource, data: body })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(foreign.calls.every((call) => call.method === "GET")).toBe(true);
  });

  test("ein Fördervorgang eines anderen Vereins wird weder gelesen noch beschieden", async () => {
    const foreign = recording(() => ({ id: caseId, club_id: otherClubId, investment_plan_id: investmentId }));
    for (const input of [
      { operation: "funding_case_show", case_id: caseId },
      { operation: "decisions", case_id: caseId },
      { operation: "funding_case_update", case_id: caseId, data: { conditions_check: { state: "MET" } } },
      { operation: "decision_create", case_id: caseId, data: { kind: "APPROVAL", decided_on: "2026-05-12", valid_claim_cents: 1, idempotency_key: "bsd1" } },
    ] as Array<Record<string, JsonValue>>) {
      await expect(run(foreign.client, FUNDING, input), String(input.operation)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    }
    expect(foreign.calls.every((call) => call.method === "GET")).toBe(true);
  });

  test("funding_case_show liest mit Stichtag und ohne Prüferkennung", async () => {
    const rec = recording((request) => projectAnswer(request)!);
    const result = await run(rec.client, FUNDING, { operation: "funding_case_show", case_id: caseId, as_of: "2026-12-06", as_recorded: "2026-12-10T23:59:59Z" });
    expect(rec.calls.at(-1)!.query).toEqual({ as_of: "2026-12-06", as_recorded: "2026-12-10T23:59:59Z" });
    expect((result.result as any).conditions_check).toEqual({ state: "MET", checked_at: "2026-05-12T12:00:00Z" });
    expect(JSON.stringify(result.result)).not.toContain(actorId);
  });

  test("decision_create verlangt den eigenen Schlüssel und schickt expected_open_item_plan_id mit", async () => {
    const noKey = recording((request) => projectAnswer(request) ?? {});
    await expect(run(noKey.client, FUNDING, { operation: "decision_create", case_id: caseId, data: { kind: "APPROVAL", decided_on: "2026-05-12" } })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(noKey.calls).toEqual([]);

    const body = { kind: "REVOCATION", decided_on: "2026-12-18", valid_claim_cents: 1_000_000, repayment_cents: 1_400_000, repayment_due: "2027-01-31", idempotency_key: "bsd2", expected_open_item_plan_id: investmentId };
    const rec = recording((request) => projectAnswer(request) ?? { id: decisionId, funding_case_id: caseId, kind: "REVOCATION", created_by: actorId, open_item_plan_id: investmentId, warnings: [] });
    const result = await run(rec.client, FUNDING, { operation: "decision_create", case_id: caseId, data: body });
    const post = rec.calls.at(-1)!;
    expect(`${post.method} ${post.path}`).toBe(`POST /funding-cases/${caseId}/decisions`);
    expect(post.body).toEqual(body);
    expect(post.redirect).toBe("manual");
    expect(JSON.stringify(result.result)).not.toContain(actorId);
  });

  test("decisions gehört zum angefragten Vorgang", async () => {
    const other = recording((request) => request.path.endsWith("/decisions") ? [{ id: decisionId, funding_case_id: otherClubId }] : projectAnswer(request)!);
    await expect(run(other.client, FUNDING, { operation: "decisions", case_id: caseId })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });
});

describe("finanz-fluss v1.3 B6/B7/B9/B1: Darlehen, Raten, Kapital, Schlusskosten", () => {
  test("loan_schedule prüft das Darlehen im Vorhaben und gehört zu ihm", async () => {
    const rec = recording((request) => projectAnswer(request) ?? { loan_detail_id: detailId, schedule_state: "COMPLETE", rows: [] });
    await run(rec.client, FUNDING, { operation: "loan_schedule", investment_plan_id: investmentId, detail_id: detailId, as_of: "2026-12-06" });
    expect(`${rec.calls.at(-1)!.method} ${rec.calls.at(-1)!.path}`).toBe(`GET /loan-details/${detailId}/schedule`);
    const foreignDetail = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    await expect(run(rec.client, FUNDING, { operation: "loan_schedule", investment_plan_id: investmentId, detail_id: foreignDetail })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });

  test("instalment_book: genau eins von Beleg oder Eigenbeleggrund, payment_date Pflicht; vor dem Senden geprüft", async () => {
    const cases: Array<[Record<string, JsonValue>, string]> = [
      [{ interest_cents: 15_500, principal_cents: 18_077, booking_date: "2026-05-30", money_account_id: accountId, receipt_exemption_reason: "Kontoauszug" }, "payment_date_required"],
      [{ interest_cents: 15_500, principal_cents: 18_077, booking_date: "2026-05-30", payment_date: "2026-05-30", money_account_id: accountId }, "instalment_receipt_ambiguous"],
      [{ interest_cents: 15_500, principal_cents: 18_077, booking_date: "2026-05-30", payment_date: "2026-05-30", receipt_file_id: entryId, receipt_exemption_reason: "Kontoauszug" }, "instalment_receipt_ambiguous"],
      [{ interest_cents: 15_500, payment_date: "2026-05-30", receipt_exemption_reason: "Kontoauszug" }, "booking_date_required"],
      [{ existing_entry_ids: [entryId], interest_cents: 1 }, "instalment_entries_invalid"],
      [{ existing_entry_ids: [entryId, entryId] }, "instalment_entries_invalid"],
    ];
    for (const [data, detail] of cases) {
      const rec = recording((request) => projectAnswer(request) ?? {});
      await expect(run(rec.client, FUNDING, { operation: "instalment_book", investment_plan_id: investmentId, detail_id: detailId, no: 1, data }), detail)
        .rejects.toMatchObject({ code: "VALIDATION_FAILED", detail });
      expect(rec.calls, detail).toEqual([]);
    }
  });

  test("instalment_book bucht mit Konto des Vereins; Zuordnen prüft die Buchungen", async () => {
    const answer = { id: decisionId, loan_detail_id: detailId, no: 1, document_group_id: caseId, interest_entry_id: entryId, principal_entry_id: entryId, warnings: [] };
    const data = { interest_cents: 15_500, principal_cents: 18_077, booking_date: "2026-05-30", payment_date: "2026-05-30", money_account_id: accountId, receipt_exemption_reason: "Kontoauszug" };
    const rec = recording((request) => projectAnswer(request) ?? answer);
    await run(rec.client, FUNDING, { operation: "instalment_book", investment_plan_id: investmentId, detail_id: detailId, no: 1, data });
    const post = rec.calls.at(-1)!;
    expect(`${post.method} ${post.path}`).toBe(`POST /loan-details/${detailId}/instalments/1/book`);
    expect(post.body).toEqual(data);
    expect(rec.calls.some((call) => call.path === `/clubs/${clubId}/money-accounts`)).toBe(true);

    const assign = recording((request) => projectAnswer(request) ?? { ...answer, no: 2 });
    await run(assign.client, FUNDING, { operation: "instalment_book", investment_plan_id: investmentId, detail_id: detailId, no: 2, data: { existing_entry_ids: [entryId], payment_date: "2026-06-30" } });
    expect(assign.calls.some((call) => call.path === `/entries/${entryId}`)).toBe(true);

    const foreignEntry = recording((request) => request.path === `/entries/${entryId}` ? { id: entryId, club_id: otherClubId } : projectAnswer(request) ?? answer);
    await expect(run(foreignEntry.client, FUNDING, { operation: "instalment_book", investment_plan_id: investmentId, detail_id: detailId, no: 2, data: { existing_entry_ids: [entryId] } }))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(foreignEntry.calls.every((call) => call.method === "GET")).toBe(true);
  });

  test("B9: eine Kapitalbestätigung ohne bestätigten Betrag wird abgelehnt, bevor etwas gesendet wird", async () => {
    const rec = recording((request) => projectAnswer(request) ?? { id: investmentId, club_id: clubId });
    await expect(run(rec.client, PLAN, { operation: "update", investment_plan_id: investmentId, data: { available_capital_contains_project_inflows: false } }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "capital_confirmation_required" });
    expect(rec.calls).toEqual([]);
    const fields = { available_capital_as_of: "2026-01-01", available_capital_origin: "Tagesgeldkonto", available_capital_binding: "Projektrücklage", available_capital_contains_project_inflows: false, available_capital_confirmed_cents: 3_500_000 };
    await run(rec.client, PLAN, { operation: "update", investment_plan_id: investmentId, data: fields });
    expect(rec.calls.at(-1)!.body).toEqual(fields);
  });

  test("B1: final_cost prüft den Posten im Vorhaben und schickt Betrag und Grund", async () => {
    const rec = recording((request) => projectAnswer(request) ?? { id: itemId, status: "COMPLETED", final_cost_cents: 760_000 });
    await run(rec.client, ITEM, { operation: "final_cost", investment_plan_id: investmentId, item_id: itemId, final_cost_cents: 760_000, reason: "Schlussrechnung" });
    const patch = rec.calls.at(-1)!;
    expect(`${patch.method} ${patch.path}`).toBe(`PATCH /investment-items/${itemId}/final-cost`);
    expect(patch.body).toEqual({ final_cost_cents: 760_000, reason: "Schlussrechnung" });
  });

  test("project_versions: nur Objekte des Vorhabens, ohne Autorkennung", async () => {
    const rec = recording((request) => request.path === "/flow-versions" ? [{ object_type: "LOAN_TERMS", object_id: detailId, version_no: 1, action: "UPDATE", by: actorId }] : projectAnswer(request)!);
    const result = await run(rec.client, PLAN, { operation: "project_versions", investment_plan_id: investmentId, object_type: "LOAN_TERMS", object_id: detailId });
    expect(rec.calls.at(-1)!.query).toEqual({ object_type: "LOAN_TERMS", object_id: detailId });
    expect(JSON.stringify(result.result)).not.toContain(actorId);
    await expect(run(rec.client, PLAN, { operation: "project_versions", investment_plan_id: investmentId, object_type: "PLAN_CAPITAL", object_id: detailId })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });
});

describe("finanz-fluss v1.3 B13: Codes", () => {
  const CODES = [
    "funding_case_exists", "funding_case_in_use", "funding_case_type_invalid", "funding_case_role_unsupported", "funding_case_basis_invalid",
    "funding_case_purpose_required", "assessment_ref_invalid", "decision_changed", "decision_claim_invalid", "decision_correction_target_invalid",
    "decision_duplicate_suspected", "decision_idempotency_conflict", "decision_order_invalid", "decision_reason_required", "decision_repayment_invalid",
    "open_item_plan_mismatch", "loan_terms_invalid", "loan_schedule_incomplete", "loan_schedule_negative_amortization", "final_cost_below_paid",
    "item_not_completed", "instalment_unknown", "instalment_amount_invalid", "instalment_positions_missing", "instalment_entries_invalid",
    "instalment_position_not_club_wide", "flow_link_node_not_club_wide", "instalment_already_booked", "instalment_entry_taken",
    "instalment_link_changed", "instalment_entry_changed", "instalment_loan_repaid", "instalment_receipt_ambiguous", "booking_date_required",
    "payment_date_required", "liquidity_window_invalid", "capital_confirmation_mismatch", "capital_confirmation_required",
    // missed until 2026-12-14
    "take_over_duplicate_line", "take_over_sphere_required", "flow_link_conflict", "flow_node_changed",
    "transfer_position_no_project", "reassign_transfer_entry", "reassign_external_source", "invalid_reference_date",
    // from the stock
    "plan_closed", "entry_locked", "document_group_entry_taken", "payment_date_confirmation_required", "status_transition_invalid", "repayment_terms_loan_only",
  ];

  test("jeder neue Code ist geprüft und erreicht den Kunden nackt, ohne die Kennung im Satz", () => {
    for (const code of CODES) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
    const cases = [
      ["CONFLICT", `decision_duplicate_suspected: Decision ${decisionId} has the same kind, date and claim — send confirm_duplicate to record it anyway`],
      ["CONFLICT", `open_item_plan_mismatch: The repayment lands in plan ${caseId}`],
      ["CONFLICT", `instalment_entry_taken: Entry ${entryId} belongs to another instalment`],
      ["VALIDATION_FAILED", `final_cost_below_paid: Final costs below the paid ${entryId}`],
      ["VALIDATION_FAILED", "take_over_sphere_required: The club is nonprofit in 2030: every part needs its tax sphere"],
      ["VALIDATION_FAILED", "loan_schedule_negative_amortization: The rate does not cover the interest"],
    ] as const;
    for (const [code, detail] of cases) {
      const error = createConnectorError({ code, message: "x", detail, request_id: context.request_id, retryable: false });
      const shown = publicToolError(context, "https://mcp.comvenio.app", error, "write", FUNDING);
      expect(shown.structuredContent, detail).toMatchObject({ code, detail: detail.split(":")[0] });
      for (const id of [decisionId, caseId, entryId]) expect(JSON.stringify(shown)).not.toContain(id);
    }
  });
});

// Gegenlesen 51b24773..1aba4c74 (codex, round 2).
describe("Gegenlesen 51b24773..1aba4c74: eine Eingabe für Vorschau und Ausführung, Prüfung vor dem Lesen", () => {
  const plans = [{ id: investmentId, club_id: clubId, year: 2026, period_start: "2026-01-01", period_end: "2026-12-31", department_id: null, status: "ACTIVE" }];
  const capture = () => {
    const seen: Array<Record<string, any>> = [];
    return { seen, policy: { async confirmOrPreview(request: Record<string, any>, mutation: () => Promise<JsonValue>) { seen.push(request); return mutation(); } } };
  };
  const runWith = (client: ComvenioApiClient, confirmation: object, input: Record<string, JsonValue>, ctx: RequestContext = context) =>
    createK14ToolSet({ client, write_safety: allowWrites, confirmation: confirmation as never }).execute({ action_id: FUNDING, input: { club_id: clubId, ...input }, context: ctx, capability_snapshot: manager });

  test("R2-8: Zahlen und Wahrheitswerte als Text — die Vorschau zeigt, was gesendet wird", async () => {
    const service = recording((request) => projectAnswer(request) ?? (request.path === `/clubs/${clubId}/finance-plans` ? plans : { id: decisionId, funding_case_id: caseId, kind: "REVOCATION", warnings: [] }));
    const { seen, policy } = capture();
    await runWith(service.client, policy, { operation: "decision_create", case_id: caseId, data: {
      kind: "REVOCATION", decided_on: "2026-12-18", valid_claim_cents: " 1000000 ", repayment_cents: "1400000", repayment_due: "2027-01-31", idempotency_key: "bsd2", confirm_duplicate: "true",
    } });
    expect(seen[0]!.effects).toContainEqual(expect.objectContaining({ type: "funding_decision", valid_claim_cents: 1_000_000, repayment_cents: 1_400_000, confirm_duplicate: true, opens_open_item: true }));
    expect(seen[0]!.safe_summary).toContain("Rückforderung 14000,00 €");
    expect(seen[0]!.safe_summary).toContain("Doppelerfassung bewusst bestätigt");
    const post = service.calls.find((call) => call.method === "POST")!;
    expect(post.body).toMatchObject({ valid_claim_cents: 1_000_000, repayment_cents: 1_400_000, confirm_duplicate: true });
    // "false" and "0" are no confirmation; the preview says so and the service gets false.
    const again = recording((request) => projectAnswer(request) ?? (request.path === `/clubs/${clubId}/finance-plans` ? plans : { id: decisionId, funding_case_id: caseId, kind: "APPROVAL", warnings: [] }));
    const second = capture();
    await runWith(again.client, second.policy, { operation: "decision_create", case_id: caseId, data: { kind: "APPROVAL", decided_on: "2026-05-12", valid_claim_cents: 4_000_000, idempotency_key: "bsd1", confirm_duplicate: "0" } });
    expect(second.seen[0]!.effects).toContainEqual(expect.objectContaining({ type: "funding_decision", confirm_duplicate: false }));
    expect(again.calls.find((call) => call.method === "POST")!.body).toMatchObject({ confirm_duplicate: false });
  });

  test("R2-8: was der Dienst anders läse, wird vor der Vorschau abgelehnt — ohne einen Aufruf", async () => {
    const refusedInputs: Array<Record<string, JsonValue>> = [
      { kind: "REVOCATION", decided_on: "2026-12-18", valid_claim_cents: 1_000_000, repayment_cents: "14.000,00", idempotency_key: "k" },
      { kind: "REVOCATION", decided_on: "2026-12-18", valid_claim_cents: 1_000_000, repayment_cents: 1.5, idempotency_key: "k" },
      { kind: "REVOCATION", decided_on: "2026-12-18", valid_claim_cents: 1_000_000, idempotency_key: "k", confirm_duplicate: "ja" },
    ];
    for (const data of refusedInputs) {
      const service = recording((request) => projectAnswer(request) ?? plans);
      await expect(run(service.client, FUNDING, { operation: "decision_create", case_id: caseId, data })).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "service_type_invalid" });
      expect(service.calls).toEqual([]);
    }
    const rate = recording((request) => projectAnswer(request) ?? {});
    await expect(run(rate.client, FUNDING, { operation: "instalment_book", investment_plan_id: investmentId, detail_id: detailId, no: 1,
      data: { interest_cents: "15500", principal_cents: "abc", booking_date: "2026-05-30", payment_date: "2026-05-30", receipt_exemption_reason: "Kontoauszug" } })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(rate.calls).toEqual([]);
  });

  test("R2-9: das Darlehen eines fremden Vorhabens — kein Tilgungsplan, keine Buchung wird für die Vorschau gelesen", async () => {
    const service = recording((request) => request.path === `/investment-plans/${investmentId}/loan-details` ? [] : projectAnswer(request) ?? { loan_detail_id: detailId, rows: [{ no: 2, interest_cents: 1, principal_cents: 2 }] });
    const { seen, policy } = capture();
    await expect(runWith(service.client, policy, { operation: "instalment_book", investment_plan_id: investmentId, detail_id: detailId, no: 2,
      data: { interest_cents: 15_000, principal_cents: 18_577, booking_date: "2026-06-30", payment_date: "2026-06-30", money_account_id: accountId, receipt_exemption_reason: "Kontoauszug" } }))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(seen).toEqual([]);
    expect(service.calls.some((call) => call.path.includes("/schedule") || call.path.startsWith("/entries/"))).toBe(false);
    // A foreign case: no plan list is read for the dialog either.
    const foreign = recording((request) => request.path === `/funding-cases/${caseId}` ? { id: caseId, club_id: otherClubId } : plans);
    await expect(run(foreign.client, FUNDING, { operation: "decision_create", case_id: caseId, data: { kind: "REVOCATION", decided_on: "2026-12-18", valid_claim_cents: 1, repayment_cents: 1, idempotency_key: "k" } }))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(foreign.calls.map((call) => call.path)).toEqual([`/funding-cases/${caseId}`]);
  });
});

describe("Gegenlesen 51b24773..1aba4c74, 10: Vorschau mit den tatsächlichen Buchungen und dem Zustand des Zielhaushalts", () => {
  const definition = HUB_ACTION_DEFINITIONS[FUNDING]!;
  const plan = (status: string) => ({ id: investmentId, club_id: clubId, year: 2026, period_start: "2026-01-01", period_end: "2026-12-31", department_id: null, status });
  const secondEntry = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const entry = (id: string, cents: number, extra: object = {}) => ({ id, club_id: clubId, expense_cents: cents, revenue_cents: null, booking_date: "2026-06-30", finance_plan_id: investmentId,
    payment_date: "2026-07-01", payment_date_origin: "ENTERED", document_group_id: null, description: "Max Muster", ...extra });
  const assignInput = (data: Record<string, JsonValue>) => ({ club_id: clubId, operation: "instalment_book", investment_plan_id: investmentId, detail_id: detailId, no: 2, data });
  const reads = (entries: Record<string, JsonValue>, plans: JsonValue = [plan("ACTIVE")]) => recording((request) => entries[request.path] ?? (request.path === `/clubs/${clubId}/finance-plans` ? plans
    : request.path === `/loan-details/${detailId}/schedule` ? { loan_detail_id: detailId, rows: [{ no: 2, due_date: "2026-06-30", interest_cents: 14_000, principal_cents: 19_577 }] } : {}));

  test("Zuordnen: Beträge, Haushalt und wirksamer Zahlungstag der Buchungen", async () => {
    const rec = reads({ [`/entries/${entryId}`]: entry(entryId, 14_100), [`/entries/${secondEntry}`]: entry(secondEntry, 19_477) });
    const preview = await buildK14Preview(definition, definition.operations.instalment_book!, assignInput({ existing_entry_ids: [entryId, secondEntry] }), context, rec.client);
    expect(preview.effects).toContainEqual(expect.objectContaining({ type: "loan_instalment_booking", mode: "ASSIGN", entries_read: true, effective_payment_date: "2026-07-01", effective_payment_date_basis: "STATED",
      entries: [expect.objectContaining({ entry_id: entryId, expense_cents: 14_100, finance_plan_id: investmentId, finance_plan_year: 2026, payment_date: "2026-07-01" }), expect.objectContaining({ entry_id: secondEntry, expense_cents: 19_477 })] }));
    for (const text of ["141,00 €", "194,77 €", "Haushalt 2026", "wirksamer Zahlungstag 2026-07-01"]) expect(preview.safe_summary, text).toContain(text);
    expect(JSON.stringify(preview)).not.toContain("Muster");
    // A day sent wins over the stated one; in a payment group the group's day counts, the sent day does not.
    const sent = await buildK14Preview(definition, definition.operations.instalment_book!, assignInput({ existing_entry_ids: [entryId], payment_date: "2026-07-03", confirm_payment_date: true }), context, rec.client);
    expect(sent.effects).toContainEqual(expect.objectContaining({ effective_payment_date: "2026-07-03", effective_payment_date_basis: "SENT" }));
    const grouped = reads({ [`/entries/${entryId}`]: entry(entryId, 14_100, { document_group_id: caseId, payment_date: "2026-07-02" }) });
    const group = await buildK14Preview(definition, definition.operations.instalment_book!, assignInput({ existing_entry_ids: [entryId], payment_date: "2026-07-03" }), context, grouped.client);
    expect(group.effects).toContainEqual(expect.objectContaining({ effective_payment_date: "2026-07-02", effective_payment_date_basis: "GROUP" }));
    expect(group.safe_summary).toContain("Zahlungstag der Zahlungsgruppe 2026-07-02");
    // Only assumed days and nothing sent: the service will ask for the day.
    const assumed = reads({ [`/entries/${entryId}`]: entry(entryId, 14_100, { payment_date_origin: "ASSUMED" }) });
    const none = await buildK14Preview(definition, definition.operations.instalment_book!, assignInput({ existing_entry_ids: [entryId] }), context, assumed.client);
    expect(none.effects).toContainEqual(expect.objectContaining({ effective_payment_date: null, effective_payment_date_basis: "NONE" }));
    expect(none.safe_summary).toContain("verlangt payment_date");
  });

  test("Bescheid: offener, geschlossener und fehlender Zielhaushalt — der offene Posten nur beim offenen", async () => {
    const body = { kind: "REVOCATION", decided_on: "2026-12-18", valid_claim_cents: 1_000_000, repayment_cents: 1_400_000, repayment_due: "2027-01-31", idempotency_key: "bsd2" };
    const show = (plans: JsonValue, data: Record<string, JsonValue> = body) => buildK14Preview(definition, definition.operations.decision_create!, { club_id: clubId, operation: "decision_create", case_id: caseId, data }, context, reads({}, plans).client);
    const open = await show([plan("ACTIVE")]);
    expect(open.effects).toContainEqual(expect.objectContaining({ opens_open_item: true, open_item_outcome: "ITEM_CREATED", open_item_plan_state: "OPEN", open_item_plan_year: 2026 }));
    expect(open.safe_summary).toContain("als offenen Posten im Haushalt 2026 an");
    const closed = await show([plan("CLOSED")]);
    expect(closed.effects).toContainEqual(expect.objectContaining({ opens_open_item: false, open_item_outcome: "DECISION_WITHOUT_ITEM", open_item_plan_state: "CLOSED" }));
    expect(closed.safe_summary).toContain("ist geschlossen");
    expect(closed.safe_summary).toContain("repayment_open_item_not_created");
    expect(closed.safe_summary).not.toContain("legt die Rückforderung");
    const missing = await show([]);
    expect(missing.effects).toContainEqual(expect.objectContaining({ opens_open_item: false, open_item_outcome: "DECISION_WITHOUT_ITEM", open_item_plan_state: "MISSING" }));
    expect(missing.safe_summary).toContain("Kein Vereinshaushalt umfasst den 2026-12-18");
    // With the expected plan named: a missing plan of the day refuses the whole decision (open_item_plan_mismatch).
    const refused = await show([], { ...body, expected_open_item_plan_id: investmentId });
    expect(refused.effects).toContainEqual(expect.objectContaining({ opens_open_item: false, open_item_outcome: "REFUSED_PLAN_MISMATCH" }));
    expect(refused.safe_summary).toContain("open_item_plan_mismatch");
    const unread = await buildK14Preview(definition, definition.operations.decision_create!, { club_id: clubId, operation: "decision_create", case_id: caseId, data: body }, context);
    expect(unread.effects).toContainEqual(expect.objectContaining({ opens_open_item: false, open_item_outcome: "UNREAD" }));
  });
});

describe("Gegenlesen 51b24773..1aba4c74, 11: Schlusskosten beim Fertigmelden nur vereinsweit", () => {
  test("complete mit data.final_cost_cents im Abteilungskontext wird abgelehnt, ohne zu senden", async () => {
    const departmentContext = { ...context, department_id: departmentId };
    const departmentRole = { ...manager, department_ids: [departmentId] };
    const rec = recording((request) => projectAnswer(request) ?? { id: itemId, status: "COMPLETED" });
    await expect(run(rec.client, ITEM, { operation: "complete", investment_plan_id: investmentId, item_id: itemId, data: { completed_on: "2026-12-20", final_cost_cents: 9_500_000 } }, departmentContext, departmentRole))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH", message: expect.stringContaining("Schlusskosten") });
    expect(rec.calls).toEqual([]);
    // The refusal is the final cost: without it the same context completes the item.
    const plainDone = recording((request) => request.path === `/investment-plans/${investmentId}` ? { plan: { id: investmentId, club_id: clubId, department_id: departmentId } }
      : projectAnswer(request) ?? { id: itemId, status: "COMPLETED" });
    await run(plainDone.client, ITEM, { operation: "complete", investment_plan_id: investmentId, item_id: itemId, data: { completed_on: "2026-12-20" } }, departmentContext, departmentRole);
    expect(plainDone.calls.some((call) => call.method === "POST")).toBe(true);
    const club = recording((request) => projectAnswer(request) ?? { id: itemId, status: "COMPLETED" });
    await run(club.client, ITEM, { operation: "complete", investment_plan_id: investmentId, item_id: itemId, data: { completed_on: "2026-12-20", final_cost_cents: 9_500_000 } });
    expect(club.calls.some((call) => call.method === "POST")).toBe(true);
  });
});
