import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import { createConnectorError, isConnectorError } from "@comvenio/connector-contracts";
import type { ComvenioApiBinary, ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createComvenioApiClient } from "@comvenio/comvenio-client";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { createK14ToolSet, HUB_ACTION_DEFINITIONS, hubOperationCount } from "../src/tools/finance/index.ts";
import { publicToolError } from "../src/public-tool-error.ts";

// Finance Hub vollständig (hub.ts): die Sicherheitsbausteine von K14 gelten
// für jede neue Teiloperation — Mandant, Vorprüfung, Bestätigung, Datenschutz.

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const actorId = "44444444-4444-4444-8444-444444444444";
const planId = "55555555-5555-4555-8555-555555555555";
const entryId = "33333333-3333-4333-8333-333333333333";
const reportId = "66666666-6666-4666-8666-666666666666";
const accountId = "99999999-9999-4999-8999-999999999999";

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
  generated_at: "2026-09-23T00:00:00Z",
  observed_at: "2026-09-23T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
};
const allowWrites = { async execute(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };
const confirmAll = { async confirmOrPreview(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };

function recording(answer: (request: ComvenioApiRequest) => JsonValue, bytes?: ComvenioApiBinary) {
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> { calls.push(request); return answer(request) as T; },
    ...(bytes ? { async requestBytes(request: ComvenioApiRequest) { calls.push(request); return bytes; } } : {}),
  };
  return { calls, client };
}

describe("Finance Hub: Inventar", () => {
  test("29 Aktionen mit ihren Teiloperationen, keine davon öffnet einen Plan wieder", () => {
    // +1 budget-saison-03 (cai.finance.37.budget_season), +1 buchhaltung-13-04 (cai.finance.38.entry_detail),
    // +1 bereich-als-sicht-04 (cai.finance.39.budget_period), +1 Datenhoheit Stufe 2 (cai.finance.40.crypto),
    // +2 steuerprofil v1 (cai.finance.42.tax_profile, cai.finance.43.tax_values),
    // +1 steuerprofil v2.5 § H.2 (cai.finance.45.payment_date_probe),
    // +2 finance-payment-notes-cli v1 (cai.finance.46.payment_date, cai.finance.47.document_group),
    // +1 finance-audit-assignment v1 (cai.finance.48.audit_assignment),
    // +3 steuerprofil v2 (cai.finance.49.tax_clarification, .50.tax_declaration, .51.input_tax_key).
    expect(Object.keys(HUB_ACTION_DEFINITIONS)).toHaveLength(29);
    expect(hubOperationCount()).toBeGreaterThan(70);
    const routes = Object.values(HUB_ACTION_DEFINITIONS).flatMap((definition) => Object.values(definition.operations).flatMap((operation) => operation.backend_routes));
    // finanz-fluss v1.1a § 6.5: shortfall_reopen reopens a cash shortfall case, never a plan.
    const shortfallReopen = "/clubs/{club_id}/finance/cash-shortfalls/{case_id}/reopen";
    // finanz-fluss v1.2 A3: item_reopen reopens a completed investment item, never a plan.
    const itemReopen = "/investment-items/{item_id}/reopen";
    // steuerprofil v2.4 § C: reopen of a clarification case a person closed by hand, never a plan.
    const clarificationReopen = "/clubs/{club_id}/tax/clarifications/{clarification_id}/reopen";
    expect(routes.some((route) => route.normalized_path_template.includes("reopen")
      && ![shortfallReopen, itemReopen, clarificationReopen].includes(route.normalized_path_template))).toBe(false);
  });

  test("kritische Schreibvorgänge verlangen eine Bestätigung", () => {
    const gate = (id: string, op: string) => HUB_ACTION_DEFINITIONS[id]!.operations[op]!.execution_gate;
    expect(gate("cai.finance.22.plan_lifecycle", "close")).toBe("confirmation");
    expect(gate("cai.finance.22.plan_lifecycle", "next_period")).toBe("confirmation");
    expect(gate("cai.finance.25.entry_correction", "reverse")).toBe("confirmation");
    expect(gate("cai.finance.26.cash_report", "approve")).toBe("confirmation");
    // Correction loop: the bulk approval fixes entries — confirmed like the report's approval.
    expect(gate("cai.finance.26.cash_report", "approve_entries")).toBe("confirmation");
    expect(gate("cai.finance.25.entry_correction", "objection_create")).toBe("write_safety");
    expect(gate("cai.finance.30.audit_export", "create")).toBe("confirmation");
    expect(gate("cai.finance.24.money_account", "reconciliation")).toBe("inline");
  });
});

describe("Finance Hub: Mandant und Vorprüfung", () => {
  test("ein Storno an einer Buchung eines anderen Vereins wird vor dem Schreiben abgewiesen", async () => {
    const { calls, client } = recording(() => ({ id: entryId, club_id: otherClubId }));
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: confirmAll });
    await expect(finance.execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "reverse", entry_id: entryId, data: { reason: "Doppelt gebucht" } },
      context,
      capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(calls.map((call) => call.method)).toEqual(["GET"]);
  });

  test("der Beleg einer Buchung eines anderen Vereins wird vor dem Laden abgewiesen (buchhaltung-16-02)", async () => {
    const { calls, client } = recording(() => ({ id: entryId, club_id: otherClubId }));
    const finance = createK14ToolSet({ client });
    await expect(finance.execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "receipt_file", entry_id: entryId },
      context,
      capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /entries/${entryId}`]);
  });

  test("der Beleg einer Buchung wird ohne Weiterleitung angehängt (Gegenlesen 649702f4, 3)", async () => {
    const receiptFileId = "abababab-abab-4bab-8bab-abababababab";
    const { calls, client } = recording((request): JsonValue => request.method === "GET"
      ? { id: entryId, club_id: clubId }
      : { id: entryId, club_id: clubId, receipt_file_id: receiptFileId });
    await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "receipt", entry_id: entryId, data: { receipt_file_id: receiptFileId } },
      context,
      capability_snapshot: manager,
    });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /entries/${entryId}`, `PUT /entries/${entryId}/receipt`]);
    // A 307/308 after the sent PUT is an unknown outcome, never a second request.
    expect(calls[1]?.redirect).toBe("manual");
  });

  test("Korrekturschleife: eine Beanstandung wird nur über die Liste ihrer vereinseigenen Buchung zurückgezogen", async () => {
    const objectionId = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
    const input = { club_id: clubId, operation: "objection_withdraw", entry_id: entryId, objection_id: objectionId, data: { note: "Beleg gefunden" } };
    const own = recording((request): JsonValue => request.method === "GET"
      ? [{ id: objectionId, club_id: clubId, booking_entry_id: entryId }]
      : { id: objectionId, club_id: clubId, resolution: "WITHDRAWN" });
    await createK14ToolSet({ client: own.client, write_safety: allowWrites })
      .execute({ action_id: "cai.finance.25.entry_correction", input, context, capability_snapshot: manager });
    expect(own.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `GET /entries/${entryId}/objections`,
      `POST /objections/${objectionId}/withdraw`,
    ]);
    expect(own.calls[1]?.body).toEqual({ note: "Beleg gefunden" });

    // Not in the list of this entry, or listed under another club: refused before the write.
    for (const rows of [[], [{ id: objectionId, club_id: otherClubId }]]) {
      const foreign = recording(() => rows as JsonValue);
      await expect(createK14ToolSet({ client: foreign.client, write_safety: allowWrites })
        .execute({ action_id: "cai.finance.25.entry_correction", input, context, capability_snapshot: manager }))
        .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
      expect(foreign.calls).toHaveLength(1);
    }
  });

  test("Umsatzsteuer je Buchung und Vorgabe am Posten (steuerprofil v1 § 3.2, § 4, § 7)", async () => {
    const positionId = "acacacac-acac-4cac-8cac-acacacacacac";
    const run = async (input: Record<string, JsonValue>, owner = clubId) => {
      const target = recording(() => ({ id: String(input.entry_id ?? input.position_id), club_id: owner }));
      const outcome = await createK14ToolSet({ client: target.client, write_safety: allowWrites })
        .execute({ action_id: "cai.finance.25.entry_correction", input: { club_id: clubId, ...input }, context, capability_snapshot: manager })
        .then(() => null, (error: unknown) => error);
      return { calls: target.calls, outcome };
    };
    const entry = { operation: "entry_vat", entry_id: entryId, vat_treatment: "TAXABLE", vat_rate_bp: 1900 };
    const position = { operation: "vat_default", position_id: positionId, vat_treatment: "EXEMPT", vat_rate_bp: null, input_tax_share_bp: null };

    const changed = await run({ ...entry, reason: "Nachtrag" });
    expect(changed.outcome).toBeNull();
    expect(changed.calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /entries/${entryId}`, `PUT /entries/${entryId}/vat`]);
    expect(changed.calls[1]?.body).toEqual({ vat_treatment: "TAXABLE", vat_rate_bp: 1900, reason: "Nachtrag" });
    const preset = await run(position);
    expect(preset.outcome).toBeNull();
    expect(preset.calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /positions/${positionId}`, `PUT /positions/${positionId}/vat-default`]);
    expect(preset.calls[1]?.body).toEqual({ vat_treatment: "EXEMPT", vat_rate_bp: null, input_tax_share_bp: null });

    // Another club: refused before the write.
    for (const input of [entry, position]) {
      const foreign = await run(input, otherClubId);
      expect(foreign.outcome).toMatchObject({ code: "TENANT_MISMATCH" });
      expect(foreign.calls.map((call) => call.method)).toEqual(["GET"]);
    }
    // An omitted field would clear a stored value in silence: refused before any call.
    const { vat_rate_bp: _rate, ...withoutRate } = entry;
    const { input_tax_share_bp: _share, ...withoutShare } = position;
    for (const input of [withoutRate, withoutShare, { ...entry, vat_treatment: "REDUCED" }]) {
      const refused = await run(input);
      expect(refused.outcome).toMatchObject({ code: "VALIDATION_FAILED" });
      expect(refused.calls).toHaveLength(0);
    }
  });

  test("ein Geldkonto, das nicht in der Liste des Vereins steht, wird nicht geändert", async () => {
    const { calls, client } = recording(() => [{ id: "12121212-1212-4212-8212-121212121212", club_id: clubId }]);
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: clubId, operation: "update", account_id: accountId, data: { name: "Kasse" } },
      context,
      capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.query).toEqual({ include_archived: "true" });
  });

  test("die Freigabe eines Kassenberichts prüft den Bericht und schickt dann den Rumpf", async () => {
    const { calls, client } = recording((request): JsonValue => request.method === "GET"
      ? { id: reportId, club_id: clubId }
      : { id: reportId, club_id: clubId, report_status: "APPROVED", approved_by: actorId });
    const finance = createK14ToolSet({ client, write_safety: allowWrites, confirmation: confirmAll });
    const result = await finance.execute({
      action_id: "cai.finance.26.cash_report",
      input: { club_id: clubId, operation: "approve", report_id: reportId, data: { force: true } },
      context,
      capability_snapshot: manager,
    });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /reports/cash/${reportId}`, `POST /reports/cash/${reportId}/approve`]);
    expect(calls[1]?.body).toEqual({ force: true });
    // Personenkennungen fallen heraus (redactFinanceValue).
    expect(result.result).toEqual({ id: reportId, club_id: clubId, report_status: "APPROVED" });
  });

  test("Investitionsplan: die Herkunft steht in der Dashboard-Antwort unter plan", async () => {
    // GET /investment-plans/{id} answers {plan, items, …} — first seen in PROD on 2026-09-23.
    const dashboard = (club: string): JsonValue => ({ plan: { id: planId, club_id: club }, items: [], total_estimated_cost_cents: 0 });
    const own = recording((request): JsonValue => request.method === "GET" ? dashboard(clubId) : { id: entryId, investment_plan_id: planId });
    const finance = createK14ToolSet({ client: own.client, write_safety: allowWrites });
    const input = { club_id: clubId, operation: "create", investment_plan_id: planId, data: { title: "Rohbau", estimated_cost_cents: 100 } };
    await finance.execute({ action_id: "cai.finance.33.investment_item", input, context, capability_snapshot: manager });
    expect(own.calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /investment-plans/${planId}`, `POST /investment-plans/${planId}/items`]);

    const foreign = recording(() => dashboard(otherClubId));
    await expect(createK14ToolSet({ client: foreign.client, write_safety: allowWrites }).execute({ action_id: "cai.finance.33.investment_item", input, context, capability_snapshot: manager }))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(foreign.calls).toHaveLength(1);
  });

  test("Szenario: der Plan steht in der Detail-Antwort unter scenario", async () => {
    // GET /scenarios/{id} answers {scenario, entries, liquidity} — seen in PROD on 2026-09-23.
    const scenarioId = "abababab-abab-4bab-8bab-abababababab";
    const { calls, client } = recording((request): JsonValue => {
      if (request.path === `/scenarios/${scenarioId}`) return { scenario: { id: scenarioId, investment_plan_id: planId }, entries: [], liquidity: {} };
      if (request.path === `/investment-plans/${planId}`) return { plan: { id: planId, club_id: clubId }, items: [] };
      return [];
    });
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await finance.execute({ action_id: "cai.finance.35.investment_scenario", input: { club_id: clubId, operation: "auto_generate", scenario_id: scenarioId }, context, capability_snapshot: manager });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /scenarios/${scenarioId}`, `GET /investment-plans/${planId}`, `POST /scenarios/${scenarioId}/auto-generate`]);
  });

  test("eine Antwort mit fremdem Verein wird verworfen", async () => {
    const { client } = recording(() => ({ id: planId, club_id: otherClubId }));
    const finance = createK14ToolSet({ client });
    await expect(finance.execute({
      action_id: "cai.finance.21.plan_period",
      input: { club_id: clubId, operation: "show", plan_id: planId },
      context,
      capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });

  test("eine Eingabe für einen anderen Verein erreicht den Dienst nicht", async () => {
    const { calls, client } = recording(() => ({}));
    const finance = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(finance.execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: otherClubId, operation: "create", data: { name: "Kasse", kind: "CASH" } },
      context,
      capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(calls).toHaveLength(0);
  });
});

describe("Finance Hub: Prüfexport als Datei", () => {
  test("liefert Bytes als base64 mit Prüfsumme", async () => {
    const bytes = new TextEncoder().encode("PK-zip-inhalt");
    const { calls, client } = recording(() => null, { content_type: "application/zip", bytes });
    const finance = createK14ToolSet({ client });
    const result = await finance.execute({
      action_id: "cai.finance.30.audit_export",
      input: { club_id: clubId, operation: "download", plan_id: planId, export_id: reportId },
      context,
      capability_snapshot: manager,
    });
    expect(calls[0]?.path).toBe(`/clubs/${clubId}/finance-plans/by-id/${planId}/audit-exports/${reportId}/download`);
    expect(result.result).toEqual({
      content_type: "application/zip",
      size_bytes: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      content_base64: Buffer.from(bytes).toString("base64"),
    });
  });
});

describe("Finance Hub: Paket mit Belegen (finanz-pruefsicherheit v1c § 4-6)", () => {
  const base = `/clubs/${clubId}/finance-plans/by-id/${planId}/audit-exports/${reportId}`;

  test("package and packages are read operations", () => {
    const operations = HUB_ACTION_DEFINITIONS["cai.finance.30.audit_export"]!.operations;
    expect(Object.keys(operations)).toEqual(expect.arrayContaining(["package", "packages"]));
    expect(operations.package!.execution_gate).toBe("inline");
    expect(operations.packages!.execution_gate).toBe("inline");
  });

  test("package returns the bytes like download, on the package route", async () => {
    const bytes = new TextEncoder().encode("PK-paket-mit-belegen");
    const { calls, client } = recording(() => null, { content_type: "application/zip", bytes });
    const result = await createK14ToolSet({ client }).execute({
      action_id: "cai.finance.30.audit_export",
      input: { club_id: clubId, operation: "package", plan_id: planId, export_id: reportId },
      context,
      capability_snapshot: manager,
    });
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.path).toBe(`${base}/package`);
    expect(result.result).toEqual({
      content_type: "application/zip",
      size_bytes: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      content_base64: Buffer.from(bytes).toString("base64"),
    });
  });

  test("packages lists as JSON on the packages route", async () => {
    const { calls, client } = recording(() => [{ package_id: "p-1" }]);
    const result = await createK14ToolSet({ client }).execute({
      action_id: "cai.finance.30.audit_export",
      input: { club_id: clubId, operation: "packages", plan_id: planId, export_id: reportId },
      context,
      capability_snapshot: manager,
    });
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.path).toBe(`${base}/packages`);
    expect(result.result).toEqual([{ package_id: "p-1" }]);
  });

  test("package needs plan_id and export_id", async () => {
    const { calls, client } = recording(() => null, { content_type: "application/zip", bytes: new Uint8Array(1) });
    await expect(createK14ToolSet({ client }).execute({
      action_id: "cai.finance.30.audit_export",
      input: { club_id: clubId, operation: "package", plan_id: planId },
      context,
      capability_snapshot: manager,
    })).rejects.toBeDefined();
    expect(calls).toHaveLength(0);
  });
});

// budget-organigramm-04 (cai.finance.36): Baum, Rahmen, Abrechnung, Rubriken, Aufteilen.
describe("Finance Hub: Budget im Organigramm", () => {
  const jugendId = "abababab-abab-4bab-8bab-abababababab";
  const rubricId = "cdcdcdcd-1111-4ddd-8ddd-cdcdcdcdcdcd";
  const positionId = "efefefef-efef-4fef-8fef-efefefefefef";
  const action = "cai.finance.36.budget_organigram";

  test("TC-01: neun Teiloperationen, der Rahmen und das Löschen einer Rubrik verlangen eine Bestätigung", () => {
    const operations = HUB_ACTION_DEFINITIONS[action]!.operations;
    expect(Object.keys(operations).sort()).toEqual(
      ["frame_set", "frame_versions", "position_split", "rubric_create", "rubric_delete", "rubric_update", "rubrics", "statement", "tree"],
    );
    expect(operations.frame_set!.execution_gate).toBe("confirmation");
    expect(operations.rubric_delete!.execution_gate).toBe("confirmation");
    expect(operations.position_split!.execution_gate).toBe("write_safety");
    expect(operations.tree!.execution_gate).toBe("inline");
  });

  test("TC-02: der Baum ruft genau GET …/budget-tree und nimmt Knoten mehrerer Abteilungen an", async () => {
    const { calls, client } = recording(() => ({ plan_id: planId, nodes: [
      { node_kind: "DEPARTMENT", node_id: jugendId, department_id: jugendId, name: "Jugend" },
      { node_kind: "DEPARTMENT", node_id: accountId, department_id: accountId, name: "Tennis" },
    ], totals: { scope: "CLUB" } }));
    const result = await createK14ToolSet({ client }).execute({
      action_id: action, input: { club_id: clubId, operation: "tree", plan_id: planId }, context, capability_snapshot: manager,
    });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/finance-plans/by-id/${planId}/budget-tree`]);
    expect((result.result as { nodes: unknown[] }).nodes).toHaveLength(2);
  });

  test("TC-03: der Rahmen geht mit Rumpf an PUT …/frames/{kind}/{id}, der Verein als club", async () => {
    const { calls, client } = recording(() => ({ node_kind: "CLUB", node_id: null, amount_cents: 5750000 }));
    await createK14ToolSet({ client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: action,
      input: { club_id: clubId, operation: "frame_set", plan_id: planId, node_kind: "CLUB", node_id: "club", data: { amount_cents: 5750000 } },
      context, capability_snapshot: manager,
    });
    const put = calls.find((call) => call.method === "PUT");
    expect(put?.path).toBe(`/clubs/${clubId}/finance-plans/by-id/${planId}/frames/CLUB/club`);
    expect(put?.body).toEqual({ amount_cents: 5750000 });
  });

  test("DC-8: die Vorschau des Rahmens nennt alten und neuen Betrag und den Grund", async () => {
    const { client } = recording((call): JsonValue => call.method === "GET"
      ? { plan_id: planId, nodes: [{ node_kind: "DEPARTMENT", node_id: jugendId, frame_cents: 800000 }], totals: { scope: "CLUB" } }
      : {});
    const result = await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: action,
      input: { club_id: clubId, operation: "frame_set", plan_id: planId, node_kind: "DEPARTMENT", node_id: jugendId, data: { amount_cents: 900000, reason: "Zuschuss Gemeinde" } },
      context, capability_snapshot: manager,
    });
    expect(result.status).toBe("confirmation_required");
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "frame_change")).toMatchObject({
      old_amount_cents: 800000, old_amount_read: true, new_amount_cents: 900000, reason: "Zuschuss Gemeinde",
    });
  });

  test("DC-2: die Vorschau des Löschens nennt jeden Unterposten, der mitgeht", async () => {
    const childId = "abcdabcd-0000-4000-8000-000000000001";
    const { calls, client } = recording((call): JsonValue => call.path === `/positions/${positionId}`
      ? { id: positionId, club_id: clubId, finance_plan_id: planId, name: "Neue Trikots", child_count: 1 }
      : [
          { id: positionId, club_id: clubId, parent_position_id: null, name: "Neue Trikots", expense_planned_cents: 30000 },
          { id: childId, club_id: clubId, parent_position_id: positionId, name: "E1", expense_planned_cents: 15000 },
        ]);
    const result = await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.12.position_delete", input: { club_id: clubId, position_id: positionId }, context, capability_snapshot: manager,
    });
    expect(result.status).toBe("confirmation_required");
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    const removals = effects.filter((effect) => effect.type === "position_removal");
    expect(removals.map((effect) => effect.position_id)).toEqual([positionId, childId]);
    expect(removals[0]).toMatchObject({ sub_positions_read: true });
  });

  test("R2-02: sieht die Leitung nicht alle Unterposten, sagt die Vorschau das", async () => {
    const { client } = recording((call): JsonValue => call.path === `/positions/${positionId}`
      ? { id: positionId, club_id: clubId, finance_plan_id: planId, name: "Neue Trikots", child_count: 2 }
      : [{ id: "abcdabcd-0000-4000-8000-000000000001", club_id: clubId, parent_position_id: positionId, name: "E1" }]);
    const result = await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.12.position_delete", input: { club_id: clubId, position_id: positionId }, context, capability_snapshot: manager,
    });
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects[1]).toMatchObject({ type: "position_removal", sub_positions_read: false });
  });

  test("TC-04: eine ungültige Knotenart erreicht den Dienst nicht", async () => {
    const { calls, client } = recording(() => ({}));
    await expect(createK14ToolSet({ client, confirmation: confirmAll }).execute({
      action_id: action,
      input: { club_id: clubId, operation: "frame_set", plan_id: planId, node_kind: "SPARTE", node_id: jugendId, data: { amount_cents: 1 } },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toHaveLength(0);
  });

  test("Rubriken: geerbte Zeilen tragen die Abteilung des Vorfahren und werden angenommen", async () => {
    const { calls, client } = recording(() => [
      { id: rubricId, club_id: clubId, name: "Trikots", department_id: accountId, inherited: true },
    ]);
    const result = await createK14ToolSet({ client }).execute({
      action_id: action, input: { club_id: clubId, operation: "rubrics", department_id: jugendId }, context, capability_snapshot: manager,
    });
    expect(calls[0]?.path).toBe(`/clubs/${clubId}/departments/${jugendId}/budget-rubrics`);
    expect(result.result).toHaveLength(1);
  });

  test("Rubrik ändern: nur, wenn sie im Katalog der Abteilung steht", async () => {
    const input = { club_id: clubId, operation: "rubric_update", department_id: jugendId, rubric_id: rubricId, data: { name: "Spielkleidung" } };
    const own = recording((request): JsonValue => request.method === "GET"
      ? [{ id: rubricId, club_id: clubId, name: "Trikots", department_id: jugendId }]
      : { id: rubricId, club_id: clubId, name: "Spielkleidung", department_id: jugendId });
    await createK14ToolSet({ client: own.client, write_safety: allowWrites })
      .execute({ action_id: action, input, context, capability_snapshot: manager });
    expect(own.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `GET /clubs/${clubId}/departments/${jugendId}/budget-rubrics`,
      `PATCH /budget-rubrics/${rubricId}`,
    ]);
    const foreign = recording(() => [] as JsonValue);
    await expect(createK14ToolSet({ client: foreign.client, write_safety: allowWrites })
      .execute({ action_id: action, input, context, capability_snapshot: manager }))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(foreign.calls).toHaveLength(1);
  });

  test("Aufteilen prüft den Posten und schickt den Rumpf an PUT /positions/{id}/split", async () => {
    const { calls, client } = recording((request): JsonValue => request.method === "GET"
      ? { id: positionId, club_id: clubId }
      : { position: { id: positionId, club_id: clubId }, children: [], deleted_ids: [] });
    const body = { own_expense_planned_cents: 30000, children: [{ department_id: jugendId, expense_planned_cents: 60000 }] };
    await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: action, input: { club_id: clubId, operation: "position_split", position_id: positionId, data: body }, context, capability_snapshot: manager,
    });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /positions/${positionId}`, `PUT /positions/${positionId}/split`]);
    expect(calls[1]?.body).toEqual(body);
  });
});

// budget-saison-03 (cai.finance.37): Saisons, Saisonbaum, Saisonrahmen, Vorschlag.
describe("Finance Hub: Saison und Haushaltsjahr", () => {
  const action = "cai.finance.37.budget_season";
  const jugendId = "abababab-abab-4bab-8bab-abababababab";

  test("TC-01: fünf Teiloperationen, nur der Saisonrahmen verlangt eine Bestätigung", () => {
    const operations = HUB_ACTION_DEFINITIONS[action]!.operations;
    expect(Object.keys(operations).sort()).toEqual(
      ["frame_proposal", "season_frame_set", "season_frame_versions", "season_tree", "seasons"],
    );
    expect(operations.season_frame_set!.execution_gate).toBe("confirmation");
    for (const op of ["seasons", "season_tree", "season_frame_versions", "frame_proposal"]) {
      expect(operations[op]!.execution_gate, op).toBe("inline");
    }
  });

  test("TC-02: der Saisonbaum ruft genau GET …/budget-seasons/{season_start}/tree", async () => {
    const { calls, client } = recording(() => ({ season_start: "2026-07-01", season_end: "2027-04-30", label: "2026/27",
      plans: [], uncovered: [], nodes: [], totals: { scope: "CLUB" } }));
    await createK14ToolSet({ client }).execute({
      action_id: action, input: { club_id: clubId, operation: "season_tree", season_start: "2026-07-01" }, context, capability_snapshot: manager,
    });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/budget-seasons/2026-07-01/tree`]);
  });

  test("TC-03: der Saisonrahmen antwortet zuerst mit Vorschau (alt, neu, Grund); eine ungültige Knotenart erreicht den Dienst nicht", async () => {
    const { calls, client } = recording((call): JsonValue => call.method === "GET"
      ? { season_start: "2026-07-01", nodes: [{ node_kind: "DEPARTMENT", node_id: jugendId, frame_cents: 900000 }], totals: { scope: "CLUB" } }
      : {});
    const result = await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: action,
      input: { club_id: clubId, operation: "season_frame_set", season_start: "2026-07-01", node_kind: "DEPARTMENT", node_id: jugendId, data: { amount_cents: 1000000, reason: "Beschluss Jugendausschuss" } },
      context, capability_snapshot: manager,
    });
    expect(result.status).toBe("confirmation_required");
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "frame_change")).toMatchObject({
      season_start: "2026-07-01", old_amount_cents: 900000, new_amount_cents: 1000000, reason: "Beschluss Jugendausschuss",
    });
    const refused = recording(() => ({}));
    await expect(createK14ToolSet({ client: refused.client, confirmation: confirmAll }).execute({
      action_id: action,
      input: { club_id: clubId, operation: "season_frame_set", season_start: "2026-07-01", node_kind: "SPARTE", node_id: jugendId, data: { amount_cents: 1 } },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(refused.calls).toHaveLength(0);
  });

  test("TC-04: der Vorschlag ruft GET …/by-id/{plan_id}/frames/{kind}/{id}/proposal", async () => {
    const { calls, client } = recording(() => ({ frame_cents: null, proposal_cents: 995000, parts: [] }));
    await createK14ToolSet({ client }).execute({
      action_id: action, input: { club_id: clubId, operation: "frame_proposal", plan_id: planId, node_kind: "DEPARTMENT", node_id: jugendId },
      context, capability_snapshot: manager,
    });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `GET /clubs/${clubId}/finance-plans/by-id/${planId}/frames/DEPARTMENT/${jugendId}/proposal`,
    ]);
  });
});

// buchhaltung-13-04 (cai.finance.38 und die Ergänzungen an .18, .21, .27).
describe("Finance Hub: Buchung im Detail", () => {
  const action = "cai.finance.38.entry_detail";
  const transferId = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
  const jugendId = "abababab-abab-4bab-8bab-abababababab";
  const tennisId = "efefefef-efef-4fef-8fef-efefefefefef";

  test("TC-01: entry und open_items, beide lesend; Detail liest erst die Herkunft der Buchung", async () => {
    const operations = HUB_ACTION_DEFINITIONS[action]!.operations;
    expect(Object.keys(operations).sort()).toEqual(["entry", "open_items"]);
    for (const op of ["entry", "open_items"]) expect(operations[op]!.execution_gate, op).toBe("inline");

    const { calls, client } = recording((call): JsonValue => call.path.endsWith("/detail")
      ? { entry: { id: entryId, club_id: clubId }, timeline: [], allowed_actions: { correct: true } }
      : { id: entryId, club_id: clubId });
    await createK14ToolSet({ client }).execute({
      action_id: action, input: { club_id: clubId, operation: "entry", entry_id: entryId }, context, capability_snapshot: manager,
    });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /entries/${entryId}`, `GET /entries/${entryId}/detail`]);

    const open = recording(() => ({ counts: { OBJECTION_TO_ANSWER: 0 }, items: [] }));
    await createK14ToolSet({ client: open.client }).execute({
      action_id: action, input: { club_id: clubId, operation: "open_items", plan_id: planId }, context, capability_snapshot: manager,
    });
    expect(open.calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/finance/open-items`]);
    expect(open.calls[0]?.query).toEqual({ plan_id: planId });
  });

  test("TC-02: journal mit nur node_kind scheitert vor dem Aufruf; mit beiden trägt die Abfrage beide Felder", async () => {
    const refused = recording(() => ({}));
    await expect(createK14ToolSet({ client: refused.client }).execute({
      action_id: "cai.finance.21.plan_period", input: { club_id: clubId, operation: "journal", plan_id: planId, node_kind: "DEPARTMENT" },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(refused.calls).toHaveLength(0);

    const { calls, client } = recording(() => ({ plan: {}, rows: [], next_after: null, next_before: null, totals: {} }));
    await createK14ToolSet({ client }).execute({
      action_id: "cai.finance.21.plan_period",
      input: { club_id: clubId, operation: "journal", plan_id: planId, node_kind: "DEPARTMENT", node_id: jugendId, order: "desc", before_journal_number: 40 },
      context, capability_snapshot: manager,
    });
    expect(calls[0]?.path).toBe(`/clubs/${clubId}/finance-plans/by-id/${planId}/journal`);
    expect(calls[0]?.query).toEqual({ node_kind: "DEPARTMENT", node_id: jugendId, order: "desc", before_journal_number: "40" });
  });

  test("bereich-als-sicht: journal filtert „ungeplant“ wie die Oberfläche (filter-ungeplant)", async () => {
    const { calls, client } = recording(() => ({ plan: {}, rows: [], next_after: null, next_before: null, totals: {} }));
    await createK14ToolSet({ client }).execute({
      action_id: "cai.finance.21.plan_period",
      input: { club_id: clubId, operation: "journal", plan_id: planId, filter: "unplanned" },
      context, capability_snapshot: manager,
    });
    expect(calls[0]?.query).toEqual({ filter: "unplanned" });
    await expect(createK14ToolSet({ client }).execute({
      action_id: "cai.finance.21.plan_period",
      input: { club_id: clubId, operation: "journal", plan_id: planId, filter: "alles" },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  test("TC-03: entry_update trägt den Grund im PATCH-Rumpf und verlangt eine Bestätigung", async () => {
    const changes = { expense_cents: 28000, reason: "Rechnung nachgerechnet" };
    const preview = recording(() => ({ id: entryId, club_id: clubId }));
    const asked = await createK14ToolSet({ client: preview.client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.18.entry_update", input: { club_id: clubId, entry_id: entryId, changes }, context, capability_snapshot: manager,
    });
    expect(asked.status).toBe("confirmation_required");
    expect(preview.calls.some((call) => call.method === "PATCH")).toBe(false);
    const effects = (asked.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "booking_correction")).toMatchObject({ fields: ["expense_cents"], reason: "Rechnung nachgerechnet" });

    const { calls, client } = recording(() => ({ id: entryId, club_id: clubId }));
    await createK14ToolSet({ client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.18.entry_update", input: { club_id: clubId, entry_id: entryId, changes }, context, capability_snapshot: manager,
    });
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.path).toBe(`/entries/${entryId}`);
    expect(patch?.body).toMatchObject({ reason: "Rechnung nachgerechnet", expense_cents: 28000 });
  });

  test("R1-13: ein Grund allein ist keine Änderung und erreicht den Dienst nicht", async () => {
    const { calls, client } = recording(() => ({ id: entryId, club_id: clubId }));
    await expect(createK14ToolSet({ client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.18.entry_update", input: { club_id: clubId, entry_id: entryId, changes: { reason: "nur ein Grund" } }, context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toHaveLength(0);
  });

  test("TC-04: transfer confirm ist kritisch, die Vorschau liest show; die Zahl der Operationen bleibt", async () => {
    const operations = HUB_ACTION_DEFINITIONS["cai.finance.27.department_transfer"]!.operations;
    // list, account_choices, show, create, confirm, reject, withdraw, reverse — wie vor 13-04.
    expect(Object.keys(operations)).toHaveLength(8);
    for (const step of ["confirm", "reject", "withdraw"]) expect(operations[step]!.execution_gate, step).toBe("confirmation");

    const show = { id: transferId, club_id: clubId, amount_cents: 25000, from_department_id: jugendId, to_department_id: tennisId, status: "REQUESTED", reason: "Hallenzeit" };
    const preview = recording(() => show);
    const asked = await createK14ToolSet({ client: preview.client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.27.department_transfer", input: { club_id: clubId, operation: "confirm", transfer_id: transferId }, context, capability_snapshot: manager,
    });
    expect(asked.status).toBe("confirmation_required");
    expect(preview.calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /clubs/${clubId}/department-transfers/${transferId}`]);
    const effects = (asked.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "department_transfer_decision")).toMatchObject({
      step: "confirm", transfer_read: true, amount_cents: 25000, from_department_id: jugendId, to_department_id: tennisId, status: "REQUESTED",
    });

    const { calls, client } = recording(() => show);
    await createK14ToolSet({ client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.27.department_transfer", input: { club_id: clubId, operation: "confirm", transfer_id: transferId }, context, capability_snapshot: manager,
    });
    expect(calls.filter((call) => call.method === "POST").map((call) => call.path)).toEqual([`/clubs/${clubId}/department-transfers/${transferId}/confirm`]);
  });

  test("TC-05: transfer reject mit decision_note schickt den Rumpf", async () => {
    const { calls, client } = recording(() => ({ id: transferId, club_id: clubId, status: "REJECTED" }));
    await createK14ToolSet({ client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.27.department_transfer",
      input: { club_id: clubId, operation: "reject", transfer_id: transferId, data: { decision_note: "Kein Budget mehr" } },
      context, capability_snapshot: manager,
    });
    const post = calls.find((call) => call.method === "POST");
    expect(post?.path).toBe(`/clubs/${clubId}/department-transfers/${transferId}/reject`);
    expect(post?.body).toEqual({ decision_note: "Kein Budget mehr" });
  });
});


// bereich-als-sicht-04 (cai.finance.39 und die Ergänzungen an .24 und .25).
describe("Finance Hub: Bereich als Sicht", () => {
  const action = "cai.finance.39.budget_period";
  const mobileId = "acacacac-acac-4cac-8cac-acacacacacac";
  const jugendId = "abababab-abab-4bab-8bab-abababababab";
  const groupId = "adadadad-adad-4dad-8dad-adadadadadad";
  const plan2026 = "a2020202-2026-4026-8026-202620262026";
  const plan2027 = "a2020202-2027-4027-8027-202720272027";

  test("TC-06: acht Teiloperationen; Schreiben verlangt eine Bestätigung, Lesen nicht", () => {
    const operations = HUB_ACTION_DEFINITIONS[action]!.operations;
    expect(Object.keys(operations).sort()).toEqual(
      ["frame_set", "frame_versions", "set", "show", "statement", "tree", "window_position_create", "window_position_update"],
    );
    for (const op of ["set", "frame_set", "window_position_create", "window_position_update"]) expect(operations[op]!.execution_gate, op).toBe("confirmation");
    for (const op of ["show", "tree", "frame_versions", "statement"]) expect(operations[op]!.execution_gate, op).toBe("inline");
    const accounts = HUB_ACTION_DEFINITIONS["cai.finance.24.money_account"]!.operations;
    expect(accounts.grant_set!.execution_gate).toBe("confirmation");
    expect(accounts.grant_revoke!.execution_gate).toBe("confirmation");
    expect(accounts.grants!.execution_gate).toBe("inline");
    expect(accounts.booking_accounts!.execution_gate).toBe("inline");
    expect(HUB_ACTION_DEFINITIONS["cai.finance.25.entry_correction"]!.operations.entry_create_unplanned!.execution_gate).toBe("confirmation");
  });

  test("TC-01: period show ruft genau GET …/budget-periods/DEPARTMENT/{id}; der Baum das Fenster", async () => {
    const { calls, client } = recording(() => ({ node_kind: "DEPARTMENT", node_id: mobileId, period_kind: "CUSTOM", source: "own", windows: [] }));
    await createK14ToolSet({ client }).execute({
      action_id: action, input: { club_id: clubId, operation: "show", node_kind: "DEPARTMENT", node_id: mobileId }, context, capability_snapshot: manager,
    });
    await createK14ToolSet({ client }).execute({
      action_id: action, input: { club_id: clubId, operation: "tree", node_kind: "DEPARTMENT", node_id: mobileId, window_start: "2026-04-01" }, context, capability_snapshot: manager,
    });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `GET /clubs/${clubId}/budget-periods/DEPARTMENT/${mobileId}`,
      `GET /clubs/${clubId}/budget-periods/DEPARTMENT/${mobileId}/2026-04-01/tree`,
    ]);
  });

  test("R3-8: fehlt ein Haushalt im Fenster, zeigt die Vorschau keine Teile, sondern die Lücke und den Weg", async () => {
    const { client } = recording((call): JsonValue => {
      if (call.path.endsWith(`/budget-periods/DEPARTMENT/${mobileId}`)) {
        return { windows: [{ start: "2026-04-01", end: "2027-03-31", label: "2026/27", current: true }] };
      }
      if (call.path.endsWith("/finance-plans")) {
        return [{ id: plan2026, club_id: clubId, department_id: null, label: "2026", period_start: "2026-01-01", period_end: "2026-12-31" }];
      }
      return {};
    });
    const result = await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: action,
      input: { club_id: clubId, operation: "window_position_create", node_kind: "DEPARTMENT", node_id: mobileId, window_start: "2026-04-01",
        data: { name: "Testgeräte", expense_planned_cents: 120000 } },
      context, capability_snapshot: manager,
    });
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "window_position")).toMatchObject({
      parts_read: true,
      executable: false,
      uncovered: [{ from: "2027-01-01", until: "2027-03-31" }],
      parts: [],
      refusal: "window_plan_missing",
    });
  });

  test("TC-02: window_position_create zeigt die Teile je Haushalt, bevor etwas angelegt wird", async () => {
    const { calls, client } = recording((call): JsonValue => {
      if (call.path.endsWith(`/budget-periods/DEPARTMENT/${mobileId}`)) {
        return { windows: [{ start: "2026-04-01", end: "2027-03-31", label: "2026/27", current: true }] };
      }
      if (call.path.endsWith("/finance-plans")) {
        return [
          { id: plan2026, club_id: clubId, department_id: null, label: "2026", period_start: "2026-01-01", period_end: "2026-12-31" },
          { id: plan2027, club_id: clubId, department_id: null, label: "2027", period_start: "2027-01-01", period_end: "2027-12-31" },
        ];
      }
      return {};
    });
    const result = await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: action,
      input: { club_id: clubId, operation: "window_position_create", node_kind: "DEPARTMENT", node_id: mobileId, window_start: "2026-04-01",
        data: { name: "Testgeräte", expense_planned_cents: 120000 } },
      context, capability_snapshot: manager,
    });
    expect(result.status).toBe("confirmation_required");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "window_position")).toMatchObject({
      parts_read: true,
      executable: true,
      uncovered: [],
      parts: [
        { plan_id: plan2026, planned_from: "2026-04-01", planned_until: "2026-12-31", expense_planned_cents: 90000 },
        { plan_id: plan2027, planned_from: "2027-01-01", planned_until: "2027-03-31", expense_planned_cents: 30000 },
      ],
    });

    const done = recording(() => ({ window_group_id: groupId, parts: [] }));
    await createK14ToolSet({ client: done.client, confirmation: confirmAll, write_safety: allowWrites }).execute({
      action_id: action,
      input: { club_id: clubId, operation: "window_position_create", node_kind: "DEPARTMENT", node_id: mobileId, window_start: "2026-04-01",
        data: { name: "Testgeräte", expense_planned_cents: 120000 } },
      context, capability_snapshot: manager,
    });
    // The confirmed run reads for its preview first; it writes exactly once.
    expect(done.calls.filter((call) => call.method !== "GET").map((call) => `${call.method} ${call.path}`)).toEqual([
      `POST /clubs/${clubId}/budget-periods/DEPARTMENT/${mobileId}/2026-04-01/positions`,
    ]);
    const update = recording(() => ({ window_group_id: groupId, parts: [] }));
    await createK14ToolSet({ client: update.client, confirmation: confirmAll, write_safety: allowWrites }).execute({
      action_id: action, input: { club_id: clubId, operation: "window_position_update", window_group_id: groupId, data: { expense_planned_cents: 150000 } },
      context, capability_snapshot: manager,
    });
    expect(update.calls[0]).toMatchObject({ method: "PATCH", path: `/clubs/${clubId}/budget-positions/groups/${groupId}`, body: { expense_planned_cents: 150000 } });
  });

  test("TC-03: grant_set belegt zuerst die Herkunft des Kontos und nennt Konto und Eigentümer in der Vorschau", async () => {
    const accounts = [{ id: accountId, club_id: clubId, name: "Girokonto Verein", department_id: null }];
    const { calls, client } = recording((call): JsonValue => call.method === "GET" ? accounts : {});
    const result = await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: clubId, operation: "grant_set", account_id: accountId, node_kind: "DEPARTMENT", node_id: jugendId, data: { reason: "Jugend ohne eigenes Konto" } },
      context, capability_snapshot: manager,
    });
    expect(result.status).toBe("confirmation_required");
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "account_grant")).toMatchObject({
      account_name: "Girokonto Verein", node_kind: "DEPARTMENT", node_id: jugendId, reason: "Jugend ohne eigenes Konto",
    });
    expect(calls.some((call) => call.method === "PUT")).toBe(false);

    const done = recording((call): JsonValue => call.method === "GET" ? accounts : { id: groupId });
    await createK14ToolSet({ client: done.client, confirmation: confirmAll, write_safety: allowWrites }).execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: clubId, operation: "grant_set", account_id: accountId, node_kind: "DEPARTMENT", node_id: jugendId },
      context, capability_snapshot: manager,
    });
    // Preview and preflight both read the account list; the grant is written after the preflight.
    expect(done.calls.map((call) => `${call.method} ${call.path}`).slice(-2)).toEqual([
      `GET /clubs/${clubId}/money-accounts`,
      `PUT /money-accounts/${accountId}/grants/DEPARTMENT/${jugendId}`,
    ]);
    // An account of another club never reaches the write.
    const foreign = recording((call): JsonValue => call.method === "GET" ? [{ id: accountId, club_id: otherClubId }] : {});
    await expect(createK14ToolSet({ client: foreign.client, confirmation: confirmAll, write_safety: allowWrites }).execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: clubId, operation: "grant_set", account_id: accountId, node_kind: "DEPARTMENT", node_id: jugendId },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(foreign.calls.some((call) => call.method === "PUT")).toBe(false);
  });

  test("TC-04: entry_create_unplanned ohne Rubrik und Kategorie scheitert vor dem Aufruf; mit Rubrik nennt die Vorschau den neuen Posten", async () => {
    const refused = recording(() => ({}));
    await expect(createK14ToolSet({ client: refused.client, confirmation: confirmAll, write_safety: allowWrites }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "entry_create_unplanned", plan_id: planId, data: { node_kind: "DEPARTMENT", node_id: jugendId, description: "Kabel", expense_cents: 1299, booking_date: "2026-08-12" } },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(refused.calls).toHaveLength(0);

    const rubricId = "aeaeaeae-aeae-4eae-8eae-aeaeaeaeaeae";
    const { calls, client } = recording((call): JsonValue => call.method === "GET" ? [] : {});
    const result = await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "entry_create_unplanned", plan_id: planId,
        data: { node_kind: "DEPARTMENT", node_id: jugendId, rubric_id: rubricId, description: "Kabel", expense_cents: 1299, booking_date: "2026-08-12", money_account_id: accountId } },
      context, capability_snapshot: manager,
    });
    expect(result.status).toBe("confirmation_required");
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "unplanned_entry")).toMatchObject({ creates_position: true, rubric_id: rubricId, money_account_id: accountId });
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    const done = recording(() => ({ id: entryId, club_id: clubId, position_created: true }));
    await createK14ToolSet({ client: done.client, confirmation: confirmAll, write_safety: allowWrites }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "entry_create_unplanned", plan_id: planId, data: { node_kind: "DEPARTMENT", node_id: jugendId, category: "Store-Gebühren", description: "Kabel", expense_cents: 1299, booking_date: "2026-08-12" } },
      context, capability_snapshot: manager,
    });
    expect(done.calls.filter((call) => call.method !== "GET").map((call) => `${call.method} ${call.path}`)).toEqual([`POST /clubs/${clubId}/finance-plans/by-id/${planId}/entries/unplanned`]);
  });

  test("TC-05: booking_accounts trägt Knotenart und Knoten als Abfrage", async () => {
    const { calls, client } = recording(() => ({ node_kind: "DEPARTMENT", node_id: jugendId, node_name: "Jugend", accounts: [] }));
    await createK14ToolSet({ client }).execute({
      action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "booking_accounts", plan_id: planId, node_kind: "DEPARTMENT", node_id: jugendId },
      context, capability_snapshot: manager,
    });
    expect(calls[0]).toMatchObject({ method: "GET", path: `/clubs/${clubId}/finance-plans/by-id/${planId}/booking-accounts`, query: { node_kind: "DEPARTMENT", node_id: jugendId } });
  });

  test("TD-S2 in der Vorschau rechnet wie der Dienst: kumulativ gerundet, Summe exakt", async () => {
    const { windowShare } = await import("../src/tools/finance/preview.ts");
    const span: [string, string] = ["2026-04-01", "2027-03-31"];
    const parts = [windowShare(150000, span, ["2026-04-01", "2026-12-31"]), windowShare(150000, span, ["2027-01-01", "2027-03-31"])];
    expect(parts).toEqual([112500, 37500]);
    const odd = [windowShare(1000, ["2026-04-15", "2026-06-10"], ["2026-04-15", "2026-04-30"]), windowShare(1000, ["2026-04-15", "2026-06-10"], ["2026-05-01", "2026-06-10"])];
    expect(odd[0]! + odd[1]!).toBe(1000);
  });
});


// bereich-als-sicht-04, Fremdprüfung Runde 2.
describe("Finance Hub: Bereich als Sicht — Runde 2", () => {
  const action = "cai.finance.39.budget_period";
  const mobileId = "acacacac-acac-4cac-8cac-acacacacacac";
  const jugendId = "abababab-abab-4bab-8bab-abababababab";

  test("R2-6: die Vorschau rechnet exakt wie der Dienst (Grenzfall aus der Prüfung)", async () => {
    const { windowShare } = await import("../src/tools/finance/preview.ts");
    // Sollwert aus budget_seasons.share des finance-service.
    expect(windowShare(181080915, ["2061-03-28", "2061-12-05"], ["2061-07-02", "2061-09-23"])).toBe(59726170);
  });

  test("R2-5: nur node_id und ohne window_start — DEPARTMENT und das laufende Fenster aus show", async () => {
    const { calls, client } = recording((call): JsonValue => call.path.endsWith(`/budget-periods/DEPARTMENT/${mobileId}`)
      ? { windows: [{ start: "2026-04-01", end: "2027-03-31", label: "2026/27", current: true }] }
      : { nodes: [], totals: { scope: "NODE" } });
    await createK14ToolSet({ client }).execute({
      action_id: action, input: { club_id: clubId, operation: "tree", node_id: mobileId }, context, capability_snapshot: manager,
    });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `GET /clubs/${clubId}/budget-periods/DEPARTMENT/${mobileId}`,
      `GET /clubs/${clubId}/budget-periods/DEPARTMENT/${mobileId}/2026-04-01/tree`,
    ]);
    const accounts = recording(() => ({ accounts: [] }));
    await createK14ToolSet({ client: accounts.client }).execute({
      action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "booking_accounts", plan_id: planId, node_id: jugendId },
      context, capability_snapshot: manager,
    });
    expect(accounts.calls[0]?.query).toEqual({ node_kind: "DEPARTMENT", node_id: jugendId });
  });

  test("R2-5: ohne laufendes Fenster und ohne window_start — VALIDATION_FAILED vor dem Baum", async () => {
    const { calls, client } = recording(() => ({ windows: [{ start: "2025-04-01", end: "2026-03-31", label: "2025/26", current: false }] }));
    await expect(createK14ToolSet({ client }).execute({
      action_id: action, input: { club_id: clubId, operation: "statement", node_id: mobileId }, context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls.every((call) => !call.path.endsWith("/statement"))).toBe(true);
  });

  test("TC-05: Fehler des Dienstes kommen mit ihrem Code unverändert an", async () => {
    for (const [op, input, code] of [
      ["window_position_create", { node_kind: "DEPARTMENT", node_id: mobileId, window_start: "2026-04-01", data: { name: "Testgeräte", expense_planned_cents: 120000 } }, "window_plan_missing"],
    ] as const) {
      const failing: ComvenioApiClient = {
        timeout_ms: 15_000,
        async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
          if (request.method === "GET") return { windows: [] } as unknown as T;
          throw createConnectorError({ code: "CONFLICT", message: `Der Comvenio-Dienst hat die Anfrage abgelehnt: ${code}: There is no club plan for Januar 2027`, request_id: context.request_id, retryable: false });
        },
      };
      await expect(createK14ToolSet({ client: failing, confirmation: confirmAll, write_safety: allowWrites }).execute({
        action_id: action, input: { club_id: clubId, operation: op, ...input }, context, capability_snapshot: manager,
      })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining(code) });
    }
    const refused: ComvenioApiClient = {
      timeout_ms: 15_000,
      async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
        if (request.method === "GET") return [] as unknown as T;
        throw createConnectorError({ code: "VALIDATION_FAILED", message: "Der Comvenio-Dienst hat die Anfrage abgelehnt: money_account_not_granted: The account Girokonto belongs to Verein", request_id: context.request_id, retryable: false });
      },
    };
    await expect(createK14ToolSet({ client: refused, confirmation: confirmAll, write_safety: allowWrites }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "entry_create_unplanned", plan_id: planId, data: { node_kind: "DEPARTMENT", node_id: jugendId, category: "Kabel", description: "Kabel", expense_cents: 1299, booking_date: "2026-08-12", money_account_id: accountId } },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringContaining("money_account_not_granted") });
  });

  test("R2-4: Freigaben eines fremden Vereins fallen am Vereinsabgleich der Antwort", async () => {
    const { client } = recording(() => [{ id: accountId, club_id: otherClubId, money_account_id: accountId, node_kind: "DEPARTMENT", node_id: jugendId }]);
    await expect(createK14ToolSet({ client }).execute({
      action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "grants", account_id: accountId }, context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });
});

// buchhaltung-14-02: Übertrag zwischen zwei Konten des Vereins über money-account.
describe("buchhaltung-14-02: Kontoübertrag", () => {
  const cashId = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1";
  const bankId = "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2";
  const transferId = "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3";
  const cash = { id: cashId, club_id: clubId, name: "Barkasse", kind: "CASH", department_id: null };
  const bank = { id: bankId, club_id: clubId, name: "Raiffeisenbank Girokonto", kind: "BANK", department_id: null };
  const accounts = [cash, bank];
  const transfer = {
    id: transferId, from_account_id: cashId, to_account_id: bankId, from_account_name: "Barkasse", to_account_name: "Raiffeisenbank Girokonto",
    amount_cents: 4700000, transfer_date: "2025-12-31", reason: "Einzahlungen aus der Barkasse 2025", status: "BOOKED",
    from_journal_number: 41, to_journal_number: 42,
  };
  const body = { from_account_id: cashId, to_account_id: bankId, amount_cents: 4700000, transfer_date: "2025-12-31", reason: "Einzahlungen aus der Barkasse 2025" };

  test("Operationen: Lesen inline, Anlegen und Storno mit Bestätigung", () => {
    const ops = HUB_ACTION_DEFINITIONS["cai.finance.24.money_account"]!.operations;
    expect(ops.transfers!.execution_gate).toBe("inline");
    expect(ops.transfer_show!.execution_gate).toBe("inline");
    expect(ops.transfer_create!.execution_gate).toBe("confirmation");
    expect(ops.transfer_reverse!.execution_gate).toBe("confirmation");
    expect(ops.transfer_create!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`)).toEqual([
      "GET /clubs/{club_id}/money-accounts", "POST /clubs/{club_id}/account-transfers",
    ]);
  });

  test("TC-01: transfer_create zeigt zuerst die Vorschau; nach Bestätigung genau ein POST", async () => {
    const { calls, client } = recording((call): JsonValue => call.method === "GET" ? accounts : {});
    const result = await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "transfer_create", data: body }, context, capability_snapshot: manager,
    });
    expect(result.status).toBe("confirmation_required");
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "account_transfer")).toMatchObject({
      accounts_read: true, from_account_name: "Barkasse", to_account_name: "Raiffeisenbank Girokonto",
      amount_cents: 4700000, transfer_date: "2025-12-31", reason: "Einzahlungen aus der Barkasse 2025", entries: 2,
    });
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    const done = recording((call): JsonValue => call.method === "GET" ? accounts : transfer);
    const booked = await createK14ToolSet({ client: done.client, confirmation: confirmAll, write_safety: allowWrites }).execute({
      action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "transfer_create", data: body }, context, capability_snapshot: manager,
    });
    expect(done.calls.filter((call) => call.method === "POST").map((call) => `${call.method} ${call.path}`)).toEqual([`POST /clubs/${clubId}/account-transfers`]);
    expect(done.calls.find((call) => call.method === "POST")!.body).toEqual(body);
    expect(JSON.stringify(booked.result)).toContain(transferId);
  });

  test("TC-02: gleiche Konten → VALIDATION_FAILED vor jedem Aufruf", async () => {
    for (const data of [{ ...body, to_account_id: cashId }, { ...body, amount_cents: 0 }, { reason: "ohne Konten", amount_cents: 100 }]) {
      const refused = recording(() => accounts);
      await expect(createK14ToolSet({ client: refused.client, confirmation: confirmAll, write_safety: allowWrites }).execute({
        action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "transfer_create", data }, context, capability_snapshot: manager,
      })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
      expect(refused.calls).toHaveLength(0);
    }
  });

  test("TC-03: Konto eines anderen Vereins → TENANT_MISMATCH, kein POST", async () => {
    const foreignRows: JsonValue = [cash, { ...bank, club_id: otherClubId }];
    const withoutBank: JsonValue = [cash];
    for (const rows of [foreignRows, withoutBank]) {
      const foreign = recording((call): JsonValue => call.method === "GET" ? rows : transfer);
      await expect(createK14ToolSet({ client: foreign.client, confirmation: confirmAll, write_safety: allowWrites }).execute({
        action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "transfer_create", data: body }, context, capability_snapshot: manager,
      })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
      expect(foreign.calls.some((call) => call.method === "POST")).toBe(false);
    }
  });

  test("TC-04: transfer_reverse zeigt Journalnummern; ein Fehler des Dienstes kommt mit Code an", async () => {
    // finanz-fluss v1.6 § 2.10 no. 5: the check route of the reversal touches no closed year here.
    const unprotected = { confirmation_required: false, closed_plan_ids: [], closed_periods: [], refusals: [], cash_shortfalls: [], tax_note: null };
    const answer = (call: ComvenioApiRequest): JsonValue => call.path.endsWith("/money-accounts") ? accounts : call.path.endsWith("/reverse/check") ? unprotected : transfer;
    const { calls, client } = recording(answer);
    const result = await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: clubId, operation: "transfer_reverse", transfer_id: transferId, data: { reason: "Falscher Betrag" } }, context, capability_snapshot: manager,
    });
    expect(result.status).toBe("confirmation_required");
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "account_transfer_reversal")).toMatchObject({
      transfer_read: true, status: "BOOKED", amount_cents: 4700000, from_journal_number: 41, to_journal_number: 42, reason: "Falscher Betrag",
    });
    // Only the check route (writes nothing) before the confirmation.
    expect(calls.filter((call) => call.method === "POST").map((call) => call.path)).toEqual([`/clubs/${clubId}/account-transfers/${transferId}/reverse/check`]);

    const refusing: ComvenioApiClient = {
      timeout_ms: 15_000,
      async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
        if (request.method === "GET") return answer(request) as T;
        throw createConnectorError({ code: "VALIDATION_FAILED", message: "Der Comvenio-Dienst hat die Anfrage abgelehnt: period_reported: approved cash reports close every day up to the end of the plan", request_id: context.request_id, retryable: false });
      },
    };
    await expect(createK14ToolSet({ client: refusing, confirmation: confirmAll, write_safety: allowWrites }).execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: clubId, operation: "transfer_reverse", transfer_id: transferId, data: { reason: "Falscher Betrag" } }, context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringContaining("period_reported") });
  });

  test("transfers liest mit Konto- und Planfilter", async () => {
    const { calls, client } = recording(() => [transfer]);
    await createK14ToolSet({ client }).execute({
      action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "transfers", money_account_id: cashId, plan_id: planId }, context, capability_snapshot: manager,
    });
    expect(calls[0]).toMatchObject({ method: "GET", path: `/clubs/${clubId}/account-transfers`, query: { money_account_id: cashId, plan_id: planId } });
  });
});

// Fremdprüfung Runde 2 (Teil B): echte Bestätigung, geschlossene Vorschau, Abteilungskontext.
describe("buchhaltung-14-02: Fremdprüfung Runde 2", () => {
  const cashId = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1";
  const bankId = "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2";
  const youthCashId = "e4e4e4e4-e4e4-4e4e-8e4e-e4e4e4e4e4e4";
  const youthBankId = "f5f5f5f5-f5f5-4f5f-8f5f-f5f5f5f5f5f5";
  const defaultDepartmentId = "abababab-abab-4bab-8bab-abababababab";
  const youthId = "cdcdcdcd-cdcd-4cdc-8cdc-cdcdcdcdcdcd";
  const accounts: JsonValue = [
    { id: cashId, club_id: clubId, name: "Barkasse", kind: "CASH", department_id: defaultDepartmentId },
    { id: bankId, club_id: clubId, name: "Raiffeisenbank Girokonto", kind: "BANK", department_id: defaultDepartmentId },
    { id: youthCashId, club_id: clubId, name: "Jugendkasse", kind: "CASH", department_id: youthId },
    { id: youthBankId, club_id: clubId, name: "Jugendkonto", kind: "BANK", department_id: youthId },
  ];
  const body = { from_account_id: cashId, to_account_id: bankId, amount_cents: 4700000, transfer_date: "2025-12-31", reason: "Einzahlungen aus der Barkasse 2025" };
  type Preview = { preview: { preview_id: string; confirmation_token: string; effects: Record<string, unknown>[] } };

  test("B4: Vorschau → Token → bestätigter Aufruf bucht genau einmal; ein fremdes Token oder eine geänderte Eingabe bucht nicht", async () => {
    const { calls, client } = recording((call): JsonValue => call.method === "GET" ? accounts : { id: "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3" });
    const tools = createK14ToolSet({ client, write_safety: allowWrites });
    const first = await tools.execute({ action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "transfer_create", data: { ...body } }, context, capability_snapshot: manager });
    expect(first.status).toBe("confirmation_required");
    const { preview_id, confirmation_token } = (first.result as Preview).preview;

    // Another amount with the token of the first preview: no write.
    await expect(tools.execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: clubId, operation: "transfer_create", data: { ...body, amount_cents: 1 }, confirmation: { preview_id, confirmation_token } }, context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    const second = await createK14ToolSet({ client, write_safety: allowWrites }).execute({ action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "transfer_create", data: { ...body } }, context, capability_snapshot: manager });
    const token = (second.result as Preview).preview;
    const tools2 = createK14ToolSet({ client, write_safety: allowWrites });
    await expect(tools2.execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: clubId, operation: "transfer_create", data: { ...body }, confirmation: { preview_id: token.preview_id, confirmation_token: token.confirmation_token } }, context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });

    const confirmed = await tools.execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: clubId, operation: "transfer_create", data: { ...body }, confirmation: { preview_id, confirmation_token } }, context, capability_snapshot: manager,
    });
    expect(confirmed.status).toBe("completed");
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  test("B2: ohne Datum nennt die Vorschau den Buchungstag, und der POST trägt denselben", async () => {
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
    const { calls, client } = recording((call): JsonValue => call.method === "GET" ? accounts : { id: "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3" });
    const tools = createK14ToolSet({ client, write_safety: allowWrites });
    const withoutDate = { from_account_id: cashId, to_account_id: bankId, amount_cents: 1000, reason: "Wechselgeld" };
    const first = await tools.execute({ action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "transfer_create", data: { ...withoutDate } }, context, capability_snapshot: manager });
    const preview = (first.result as Preview).preview;
    expect(preview.effects.find((effect) => effect.type === "account_transfer")).toMatchObject({ transfer_date: today });
    await tools.execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: clubId, operation: "transfer_create", data: { ...withoutDate }, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } }, context, capability_snapshot: manager,
    });
    expect(calls.find((call) => call.method === "POST")!.body).toMatchObject({ transfer_date: today });
  });

  test("B2: scheitert das Lesen der Konten oder des Übertrags, gibt es keine Vorschau und keinen POST", async () => {
    const failing: ComvenioApiClient & { posts: number } = {
      timeout_ms: 15_000,
      posts: 0,
      async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
        if (request.method === "POST") { failing.posts += 1; return {} as T; }
        throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "Finance-Service nicht erreichbar", request_id: context.request_id, retryable: true });
      },
    };
    await expect(createK14ToolSet({ client: failing, write_safety: allowWrites }).execute({
      action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "transfer_create", data: { ...body } }, context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    await expect(createK14ToolSet({ client: failing, write_safety: allowWrites }).execute({
      action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "transfer_reverse", transfer_id: "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3", data: { reason: "Falscher Betrag" } }, context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(failing.posts).toBe(0);
  });

  test("B3: im Abteilungskontext nur Konten dieser Abteilung", async () => {
    const youthContext: RequestContext = { ...context, department_id: youthId };
    const youthManager: CapabilitySnapshot = { ...manager, department_ids: [youthId] };
    const refused = recording((call): JsonValue => call.method === "GET" ? accounts : {});
    await expect(createK14ToolSet({ client: refused.client, confirmation: confirmAll, write_safety: allowWrites }).execute({
      action_id: "cai.finance.24.money_account", input: { club_id: clubId, operation: "transfer_create", data: { ...body } }, context: youthContext, capability_snapshot: youthManager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(refused.calls.some((call) => call.method === "POST")).toBe(false);

    const own = recording((call): JsonValue => call.method === "GET" ? accounts : { id: "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3" });
    await createK14ToolSet({ client: own.client, confirmation: confirmAll, write_safety: allowWrites }).execute({
      action_id: "cai.finance.24.money_account",
      input: { club_id: clubId, operation: "transfer_create", data: { ...body, from_account_id: youthCashId, to_account_id: youthBankId } }, context: youthContext, capability_snapshot: youthManager,
    });
    expect(own.calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });
});

describe("Finance Hub: Verknüpfung einer Position (buchhaltung-10-01/-04)", () => {
  const positionId = "abababab-abab-4bab-8bab-abababababab";
  const eventId = "cdcdcdcd-0000-4000-8000-000000000001";
  const roomId = "cdcdcdcd-0000-4000-8000-000000000002";

  test("link_set prüft die Position des Vereins und schickt Ziel, Rolle und Bestätigung", async () => {
    const own = recording((request): JsonValue => request.method === "GET"
      ? { id: positionId, club_id: clubId }
      : { id: positionId, club_id: clubId, context_type: "EVENT", context_id: eventId, event_role: "PRESALE" });
    await createK14ToolSet({ client: own.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "position_link_set", position_id: positionId, target_type: "EVENT", target_id: eventId, role: "PRESALE", confirm_closed_plan: true },
      context, capability_snapshot: manager,
    });
    // Preview and preflight read the position; the one write comes last.
    expect(own.calls.slice(0, -1).map((call) => `${call.method} ${call.path}`)).toEqual([`GET /positions/${positionId}`, `GET /positions/${positionId}`]);
    const put = own.calls.at(-1)!;
    expect(`${put.method} ${put.path}`).toBe(`PUT /positions/${positionId}/link`);
    expect(put.body).toEqual({ target_type: "EVENT", target_id: eventId, role: "PRESALE", confirm_closed_plan: true });

    const foreign = recording(() => ({ id: positionId, club_id: otherClubId }));
    await expect(createK14ToolSet({ client: foreign.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "position_link_set", position_id: positionId, target_type: "ROOM", target_id: roomId },
      context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(foreign.calls.every((call) => call.method === "GET")).toBe(true);
  });

  test("die Vorschau nennt von einer Position eines anderen Vereins nichts", async () => {
    const foreign = recording((): JsonValue => ({ id: positionId, club_id: otherClubId, name: "Fremdes Fest", context_type: "EVENT", context_id: eventId }));
    const result = await createK14ToolSet({ client: foreign.client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "position_link_remove", position_id: positionId },
      context, capability_snapshot: manager,
    });
    expect(result.status).toBe("confirmation_required");
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "position_link_change")).toMatchObject({ position_read: false, name: null, from: null });
    expect(JSON.stringify(result.result)).not.toContain("Fremdes Fest");
  });

  test("Codex CLI-R1: setzen und lösen verlangen eine Bestätigung; die Vorschau nennt altes und neues Ziel", async () => {
    const gate = (op: string) => HUB_ACTION_DEFINITIONS["cai.finance.25.entry_correction"]!.operations[op]!.execution_gate;
    expect([gate("position_link_set"), gate("position_link_remove")]).toEqual(["confirmation", "confirmation"]);
    const own = recording((): JsonValue => ({ id: positionId, club_id: clubId, name: "Maifest", context_type: "GENERAL", context_id: null, event_role: "MAIN" }));
    const result = await createK14ToolSet({ client: own.client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "position_link_set", position_id: positionId, target_type: "EVENT", target_id: eventId, confirm_closed_plan: true },
      context, capability_snapshot: manager,
    });
    expect(result.status).toBe("confirmation_required");
    expect(own.calls.every((call) => call.method === "GET")).toBe(true);
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "position_link_change")).toMatchObject({
      position_id: positionId, position_read: true, name: "Maifest",
      from: { type: "GENERAL", id: null, role: "MAIN" }, to: { type: "EVENT", id: eventId, role: "MAIN" }, closed_plan_confirmed: true,
    });
  });

  test("link_remove trägt die Bestätigung als Abfrage", async () => {
    const own = recording((): JsonValue => ({ id: positionId, club_id: clubId }));
    await createK14ToolSet({ client: own.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "position_link_remove", position_id: positionId, confirm_closed_plan: true },
      context, capability_snapshot: manager,
    });
    const removal = own.calls.filter((call) => call.method === "DELETE");
    expect(removal.map((call) => call.path)).toEqual([`/positions/${positionId}/link`]);
    expect(removal[0]?.query).toEqual({ confirm_closed_plan: "true" });
  });

  test("Lesewege: Auswahl, Vereinsübersicht, Event und Ort", async () => {
    const run = async (input: JsonObjectInput) => {
      const own = recording((): JsonValue => ({ club_id: clubId }));
      await createK14ToolSet({ client: own.client }).execute({ action_id: "cai.finance.31.finance_views", input: { club_id: clubId, ...input }, context, capability_snapshot: manager });
      return own.calls[0]!;
    };
    const options = await run({ operation: "link_options", kind: "ROOM" });
    expect([options.method, options.path, options.query]).toEqual(["GET", `/clubs/${clubId}/finance/link-options`, { kind: "ROOM" }]);
    const links = await run({ operation: "event_links", conflicts_only: true });
    expect([links.path, links.query]).toEqual([`/clubs/${clubId}/finance/event-links`, { conflicts_only: "true" }]);
    expect((await run({ operation: "event_link_view", event_id: eventId })).path).toBe(`/clubs/${clubId}/finance/event/${eventId}/links`);
    expect((await run({ operation: "location_links", kind: "BUILDING", location_id: roomId })).path)
      .toBe(`/clubs/${clubId}/finance/location/BUILDING/${roomId}/links`);
  });

  test("Analyse über Jahre: Rangliste und Ziel (buchhaltung-10-05)", async () => {
    const run = async (input: JsonObjectInput) => {
      const own = recording((): JsonValue => ({ kind: "ROOM", rows: [] }));
      await createK14ToolSet({ client: own.client }).execute({ action_id: "cai.finance.31.finance_views", input: { club_id: clubId, ...input }, context, capability_snapshot: manager });
      return own.calls[0]!;
    };
    const ranking = await run({ operation: "analysis_ranking", kind: "DEPARTMENT" });
    expect([ranking.method, ranking.path, ranking.query]).toEqual(["GET", `/clubs/${clubId}/finance/analysis/ranking`, { kind: "DEPARTMENT" }]);
    expect((await run({ operation: "analysis_target", kind: "EVENT", target_id: eventId })).path)
      .toBe(`/clubs/${clubId}/finance/analysis/EVENT/${eventId}`);
  });

  test("Serie als Ziel: Auswahl und Verknüpfung (TD-10-28)", async () => {
    const own = recording((): JsonValue => ([]));
    await createK14ToolSet({ client: own.client }).execute({
      action_id: "cai.finance.31.finance_views",
      input: { club_id: clubId, operation: "link_options", kind: "EVENT_SERIES" },
      context, capability_snapshot: manager,
    });
    expect([own.calls[0]!.path, own.calls[0]!.query]).toEqual([`/clubs/${clubId}/finance/link-options`, { kind: "EVENT_SERIES" }]);
  });

  test("Beleg-Eingang: lesen, fremden Beleg abweisen, eigenen buchen (belegerfassung-03)", async () => {
    const scanId = "33333333-3333-4333-8333-333333333333";
    const liste = recording((): JsonValue => ([]));
    await createK14ToolSet({ client: liste.client }).execute({ action_id: "cai.finance.31.finance_views", input: { club_id: clubId, operation: "receipt_inbox", status: "all" }, context, capability_snapshot: manager });
    expect([liste.calls[0]!.path, liste.calls[0]!.query]).toEqual([`/clubs/${clubId}/receipt-scans`, { status: "all" }]);

    const fremd = recording((): JsonValue => ({ id: scanId, club_id: "44444444-4444-4444-8444-444444444444" }));
    await expect(createK14ToolSet({ client: fremd.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "receipt_book", scan_id: scanId, data: { position_id: positionId } },
      context, capability_snapshot: manager,
    })).rejects.toBeDefined();
    expect(fremd.calls.every((call) => call.method === "GET")).toBe(true);

    const eigen = recording((): JsonValue => ({ id: scanId, club_id: clubId }));
    await createK14ToolSet({ client: eigen.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "receipt_book", scan_id: scanId, data: { position_id: positionId, amount_cents: 100, booking_date: "2026-07-01", description: "x" } },
      context, capability_snapshot: manager,
    });
    const post = eigen.calls.find((call) => call.method === "POST");
    expect(post?.path).toBe(`/receipt-scans/${scanId}/book`);
  });

  test("Beleg zum Event: Event setzen und auf den Event-Posten buchen (belegerfassung-10)", async () => {
    const scanId = "33333333-3333-4333-8333-333333333333";
    const eigen = recording((): JsonValue => ({ id: scanId, club_id: clubId }));
    await createK14ToolSet({ client: eigen.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "receipt_event_set", scan_id: scanId, data: { event_id: eventId } },
      context, capability_snapshot: manager,
    });
    const put = eigen.calls.find((call) => call.method === "PUT");
    expect([put?.path, put?.body]).toEqual([`/receipt-scans/${scanId}/event`, { event_id: eventId }]);

    const fremd = recording((): JsonValue => ({ id: scanId, club_id: "44444444-4444-4444-8444-444444444444" }));
    await expect(createK14ToolSet({ client: fremd.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "receipt_event_set", scan_id: scanId, data: { event_id: null } },
      context, capability_snapshot: manager,
    })).rejects.toBeDefined();
    expect(fremd.calls.every((call) => call.method === "GET")).toBe(true);

    // Without position_id only the receipt is checked; the service chooses the position.
    const buchen = recording((): JsonValue => ({ id: scanId, club_id: clubId }));
    await createK14ToolSet({ client: buchen.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "receipt_book", scan_id: scanId, data: { create_event_position: true, amount_cents: 100, booking_date: "2026-07-01", description: "x" } },
      context, capability_snapshot: manager,
    });
    const post = buchen.calls.find((call) => call.method === "POST");
    expect([post?.path, (post?.body as { create_event_position?: boolean })?.create_event_position]).toEqual([`/receipt-scans/${scanId}/book`, true]);
  });

  test("Beleg-Eingang: ein Ziel eines fremden Vereins erreicht den Dienst nicht (Codex R1)", async () => {
    const scanId = "33333333-3333-4333-8333-333333333333";
    const fremdesZiel = recording((request): JsonValue => ({
      id: request.path.startsWith("/receipt-scans") ? scanId : positionId,
      club_id: request.path.startsWith("/receipt-scans") ? clubId : "44444444-4444-4444-8444-444444444444",
    }));
    await expect(createK14ToolSet({ client: fremdesZiel.client, write_safety: allowWrites, confirmation: confirmAll }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "receipt_book", scan_id: scanId, data: { position_id: positionId, amount_cents: 100, booking_date: "2026-07-01", description: "x" } },
      context, capability_snapshot: manager,
    })).rejects.toBeDefined();
    expect(fremdesZiel.calls.every((call) => call.method === "GET")).toBe(true);
  });

  test("Beleg anhängen ist endgültig: Bestätigung mit Vorschau der Buchung (Codex R1)", async () => {
    const scanId = "33333333-3333-4333-8333-333333333333";
    const entryId = "55555555-5555-4555-8555-555555555555";
    expect(HUB_ACTION_DEFINITIONS["cai.finance.25.entry_correction"]!.operations["receipt_attach"]!.execution_gate).toBe("confirmation");
    const own = recording((request): JsonValue => (request.path.startsWith("/entries")
      ? { id: entryId, club_id: clubId, entry_number: 42, description: "Getränke Maifest", booking_date: "2026-05-01", expense_cents: 45900 }
      : { id: scanId, club_id: clubId }));
    const result = await createK14ToolSet({ client: own.client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.25.entry_correction",
      input: { club_id: clubId, operation: "receipt_attach", scan_id: scanId, data: { entry_id: entryId } },
      context, capability_snapshot: manager,
    });
    expect(result.status).toBe("confirmation_required");
    expect(own.calls.every((call) => call.method === "GET")).toBe(true);
    const effects = (result.result as { preview: { effects: Record<string, unknown>[] } }).preview.effects;
    expect(effects.find((effect) => effect.type === "receipt_attach")).toMatchObject({ entry_id: entryId, entry_number: 42, permanent: true });
  });

  test("eine unbekannte Analyseart erreicht den Dienst nicht", async () => {
    const own = recording((): JsonValue => ({}));
    await expect(createK14ToolSet({ client: own.client }).execute({
      action_id: "cai.finance.31.finance_views",
      input: { club_id: clubId, operation: "analysis_target", kind: "TEAM", target_id: roomId },
      context, capability_snapshot: manager,
    })).rejects.toBeDefined();
    expect(own.calls).toHaveLength(0);
  });

  test("eine unbekannte Ortsart erreicht den Dienst nicht", async () => {
    const own = recording((): JsonValue => ({}));
    await expect(createK14ToolSet({ client: own.client }).execute({
      action_id: "cai.finance.31.finance_views",
      input: { club_id: clubId, operation: "location_links", kind: "EVENT", location_id: roomId },
      context, capability_snapshot: manager,
    })).rejects.toBeDefined();
    expect(own.calls).toHaveLength(0);
  });
});

type JsonObjectInput = Record<string, JsonValue>;

describe("Finance Hub: Grund eines abgelehnten Downloads an der MCP-Grenze (BUG b8327c6d)", () => {
  async function refusedDownload(status: number, body: unknown) {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://apidev.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify(body), { status }) },
    );
    try {
      await createK14ToolSet({ client }).execute({
        action_id: "cai.finance.30.audit_export",
        input: { club_id: clubId, operation: "download", plan_id: planId, export_id: reportId },
        context,
        capability_snapshot: manager,
      });
    } catch (error) {
      if (isConnectorError(error)) return { error, result: publicToolError(context, "https://mcp.comvenio.app", error, "read") };
      throw error;
    }
    throw new Error("Expected a refused download");
  }

  test("ein geprüfter Grund kommt an, wie beim JSON-Weg", async () => {
    const { error, result } = await refusedDownload(422, { detail: "invalid_args" });
    expect(error.detail).toBe("invalid_args");
    expect(result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "invalid_args" });
  });

  test("ein ungeprüfter Grund bleibt draußen — die Grenze lässt nur geprüfte Codes durch (review R3)", async () => {
    const { error, result } = await refusedDownload(422, { detail: "receipt_invalid: file belongs to another club" });
    expect(error.detail).toBe("receipt_invalid: file belongs to another club");
    expect(result.structuredContent).not.toHaveProperty("detail");
    expect((result.content[0] as { text: string }).text).not.toContain("another club");
  });
});

describe("Datenprüfung 2026-12-19: account_choices", () => {
  const jugendId = "abababab-abab-4bab-8bab-abababababab";

  test("sends the department as query, the service requires it", async () => {
    const { calls, client } = recording(() => [] as JsonValue);
    await createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.27.department_transfer", input: { club_id: clubId, operation: "account_choices", department_id: jugendId }, context, capability_snapshot: manager,
    });
    expect(calls[0]).toMatchObject({ method: "GET", path: `/clubs/${clubId}/department-transfers/account-choices`, query: { department_id: jugendId } });
  });

  test("without a department nothing is sent", async () => {
    const { calls, client } = recording(() => [] as JsonValue);
    await expect(createK14ToolSet({ client, write_safety: allowWrites }).execute({
      action_id: "cai.finance.27.department_transfer", input: { club_id: clubId, operation: "account_choices" }, context, capability_snapshot: manager,
    })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toHaveLength(0);
  });
});
