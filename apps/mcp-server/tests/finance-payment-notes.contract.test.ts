import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { executeK14Operation } from "../src/tools/finance/handlers.ts";
import { FinanceConfirmationPolicy, K14_ACTION_DEFINITIONS, K14_ACTION_SCHEMAS, createK14ToolSet } from "../src/tools/finance/index.ts";
import type { K14ActionId } from "../src/tools/finance/types.ts";

// Contract finance-payment-notes-cli v1 (Fassung 3) § 7, party comvenio-cli: the payment day of an
// entry with its chain of notes (cai.finance.46.payment_date) and the payment groups
// (cai.finance.47.document_group). The service is finance-service origin/dev 0c06234
// (app/routes/payment_dates.py, app/routes/document_groups.py).

const DAY: K14ActionId = "cai.finance.46.payment_date";
const GROUP: K14ActionId = "cai.finance.47.document_group";

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const departmentId = "22222222-2222-4222-8222-222222222222";
const accountId = "33333333-3333-4333-8333-333333333333";
const otherAccountId = "33333333-3333-4333-8333-33333333aaaa";
const actorId = "44444444-4444-4444-8444-444444444444";
const planId = "55555555-5555-4555-8555-555555555555";
const positionId = "66666666-6666-4666-8666-666666666666";
// Person ids of the service's answer (created_by, approved_by, locked_by): never in an output.
const personId = "99999999-9999-4999-8999-999999999991";
const groupId = "abababab-abab-4bab-8bab-abababababa1";
const reversalGroupId = "abababab-abab-4bab-8bab-abababababa2";
const newGroupId = "abababab-abab-4bab-8bab-abababababa3";
const headId = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdc1";
const correctionId = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdc2";
const e = (n: number) => `eeeeeeee-eeee-4eee-8eee-${String(n).padStart(12, "0")}`;
// Synthetic personal data in the free texts of the service's answer.
const PERSON = "Max Mustermann";
const IBAN = "DE02 1203 0000 0000 2020 51";
const noteId = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdc3";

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
const snapshot = (permissions: Record<string, boolean>, extra: Partial<CapabilitySnapshot> = {}): CapabilitySnapshot => ({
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
  ...extra,
});
const treasurer = snapshot({ manage_finances: true });
const auditor = snapshot({ view_finances: true });
const allowWrites = { async execute(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };
const confirmAll = { async confirmOrPreview(_request: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } };

type Row = Record<string, JsonValue>;
// BookingEntryRead of the service with every payment field (steuerprofil v2.5 § A.5).
const entry = (n: number, extra: Row = {}): Row => ({
  id: e(n), budget_position_id: positionId, club_id: clubId, finance_plan_id: planId, journal_number: 100 + n, entry_number: n,
  description: `Getränke für ${PERSON}`, revenue_cents: null, expense_cents: 1000 * n, booking_date: "2026-12-30",
  receipt_file_id: null, receipt_exemption_reason: `Bon verloren, ${PERSON}`, receipt_state: "MISSING", money_account_id: accountId,
  source_type: "MANUAL", source_id: null, source_reference: null, notes: `${PERSON}, Diagnose Grippe`,
  approved_by: personId, approved_at: null, locked_at: null, locked_by: null, lock_reason: null,
  reversal_of_entry_id: null, reversal_reason: null, reversed_by_entry_id: null, created_by: personId, created_at: "2026-12-30T09:00:00Z",
  payment_date: "2026-12-30", payment_date_origin: "ASSUMED", payment_date_unconfirmed: true, payment_date_correction: null, document_group_id: null,
  ...extra,
});
const head = (extra: Row = {}): Row => ({
  id: headId, payment_date: "2027-01-05", reason: `Kontoauszug von ${PERSON}`, group_correction_id: null, supersedes_id: null,
  chain_no: 1, kind: "DAY", link_origin: "ROUTE", receipt_file_id: null, partner_entry_id: null, created_at: "2027-01-06T10:00:00.123456Z", created_by: personId,
  ...extra,
});
// DocumentGroupRead of the service (SP:142-164) with members 1 and 2.
const group = (extra: Row = {}, members: number[] = [1, 2]): Row => ({
  id: groupId, club_id: clubId, plan_id: planId, money_account_id: accountId, payment_date: "2026-12-31", effective_payment_date: "2026-12-31",
  state: "OPEN", fixed: false, payment_cents: -members.reduce((sum, n) => sum + 1000 * n, 0), group_total_cents: null,
  invoice_gross_cents: null, credited_advances_cents: null, tax_cents: null, reversal_group_of: null, group_correction_id: null,
  reason: `Sammelzahlung ${PERSON}`, former_entries: null,
  parts: members.map((n) => ({ entry_id: e(n), position_id: positionId, amount_cents: -1000 * n, tax_sphere: null, position_kind: null, flow_link: null, withholding_id: null })),
  entries: members.map(e),
  ...extra,
});
const accounts = (): JsonValue => [
  { id: accountId, club_id: clubId, name: `Girokonto ${PERSON} ${IBAN}`, kind: "BANK", iban_last4: "2051", archived: false },
  { id: otherAccountId, club_id: otherClubId, name: "Fremdkonto", kind: "BANK", archived: false },
];

/** A small finance service: entries, groups and accounts; every write answers like the routes. */
function service() {
  const entries = new Map<string, Row>();
  for (const n of [1, 2]) entries.set(e(n), entry(n, { document_group_id: groupId }));
  for (const n of [3, 4]) entries.set(e(n), entry(n));
  const groups = new Map<string, Row>([[groupId, group()]]);
  const calls: ComvenioApiRequest[] = [];
  const overrides = new Map<string, (request: ComvenioApiRequest) => JsonValue>();
  const answer = (request: ComvenioApiRequest): JsonValue => {
    const key = `${request.method} ${request.path}`;
    const override = overrides.get(key);
    if (override) return override(request);
    const body = (request.body ?? {}) as Row;
    if (request.method === "GET" && request.path === `/clubs/${clubId}/money-accounts`) return accounts();
    let match = /^\/entries\/([^/]+)$/u.exec(request.path);
    if (request.method === "GET" && match && entries.has(match[1]!)) return entries.get(match[1]!)!;
    match = /^\/document-groups\/([^/]+)$/u.exec(request.path);
    if (request.method === "GET" && match && groups.has(match[1]!)) return groups.get(match[1]!)!;
    match = /^\/entries\/([^/]+)\/payment-date$/u.exec(request.path);
    if (request.method === "PUT" && match) return { ...entries.get(match[1]!)!, payment_date: body.payment_date!, payment_date_origin: "ENTERED", payment_date_unconfirmed: false };
    // finanz-fluss v1.4 § 2 no. 3: the check route of both notes; here no closed plan is touched.
    if (request.method === "POST" && /^\/(?:entries|document-groups)\/[^/]+\/payment-date-correction\/check$/u.test(request.path)) {
      return { confirmation_required: false, closed_plan_ids: [], closed_periods: [] };
    }
    // finanz-fluss v1.6 § 2.10 no. 5: the check route of a group reversal; here no closed plan is touched.
    if (request.method === "POST" && /^\/document-groups\/[^/]+\/reverse\/check$/u.test(request.path)) {
      return { confirmation_required: false, closed_plan_ids: [], closed_periods: [], refusals: [], cash_shortfalls: [], tax_note: null };
    }
    match = /^\/entries\/([^/]+)\/payment-date-correction$/u.exec(request.path);
    if (request.method === "POST" && match) {
      const row = entries.get(match[1]!)!;
      const old = row.payment_date_correction as Row | null;
      return { ...row, payment_date_correction: head({
        id: noteId, kind: body.kind ?? "DAY", payment_date: body.payment_date ?? null, supersedes_id: body.supersedes_id ?? null, chain_no: Number(old?.chain_no ?? 0) + 1,
      }) };
    }
    if (request.method === "POST" && request.path === `/clubs/${clubId}/document-groups`) {
      return group({ id: newGroupId, money_account_id: body.money_account_id!, payment_date: body.payment_date!, group_total_cents: body.group_total_cents ?? null }, (body.entry_ids as string[]).map((id) => Number(id.slice(-12))));
    }
    match = /^\/document-groups\/([^/]+)\/reverse$/u.exec(request.path);
    if (request.method === "POST" && match) {
      const sum = Number(groups.get(match[1]!)!.payment_cents);
      const members = (groups.get(match[1]!)!.entries as string[]).map((id) => Number(id.slice(-12)) + 10);
      return group({ id: reversalGroupId, reversal_group_of: match[1]!, fixed: true, payment_cents: -sum }, members);
    }
    match = /^\/document-groups\/([^/]+)\/(entries|dissolve|approve|payment-date-correction)(?:\/([^/]+))?$/u.exec(request.path);
    if (match && groups.has(match[1]!)) {
      const row = groups.get(match[1]!)!;
      const members = (row.entries as string[]).map((id) => Number(id.slice(-12)));
      const asked = ((body.entry_ids ?? []) as string[]).map((id) => Number(id.slice(-12)));
      if (match[2] === "approve") return { ...row, state: "APPROVED" };
      if (match[2] === "dissolve") return { ...row, state: "DISSOLVED", entries: [], parts: [], payment_cents: 0, former_entries: row.entries! };
      if (match[2] === "payment-date-correction") return { ...row, group_correction_id: noteId, fixed: true, effective_payment_date: body.payment_date ?? row.effective_payment_date! };
      if (request.method === "DELETE") return group({}, members.filter((n) => e(n) !== match![3]));
      return group({}, request.method === "PUT" ? asked : [...new Set([...members, ...asked])]);
    }
    throw createConnectorError({ code: "NOT_FOUND", message: "x", detail: "document_group_not_found: Payment group not found", request_id: context().request_id, retryable: false });
  };
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> { calls.push(request); return structuredClone(answer(request)) as T; },
  };
  // The check route of a note (finanz-fluss v1.4 § 2 no. 3) writes nothing.
  // The check route of a group reversal (finanz-fluss v1.6 § 2.10 no. 5) neither.
  const writes = () => calls.filter((call) => call.method !== "GET" && !call.path.endsWith("/payment-date-correction/check") && !call.path.endsWith("/reverse/check"));
  return { client, calls, writes, entries, groups, overrides };
}

const toolSet = (client: ComvenioApiClient, confirmation: unknown = confirmAll, write_safety: unknown = allowWrites) =>
  createK14ToolSet({ client, write_safety: write_safety as never, confirmation: confirmation as never });
const run = (client: ComvenioApiClient, action_id: K14ActionId, input: Row, who = treasurer, ctx = context()) =>
  toolSet(client).execute({ action_id, input: { club_id: clubId, ...input }, context: ctx, capability_snapshot: who });

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}

// Every critical operation with an input the small service answers.
const CRITICAL: readonly [K14ActionId, Row][] = [
  [DAY, { operation: "set", entry_id: e(3), payment_date: "2026-12-31", reason: `Bank von ${PERSON}` }],
  [DAY, { operation: "note", entry_id: e(3), kind: "DAY", payment_date: "2027-01-05", reason: `Kontoauszug, ${PERSON} krank` }],
  [GROUP, { operation: "create", money_account_id: accountId, payment_date: "2026-12-31", entry_ids: [e(3), e(4)] }],
  [GROUP, { operation: "add", group_id: groupId, entry_ids: [e(3)], confirm_payment_date: true }],
  [GROUP, { operation: "replace", group_id: groupId, entry_ids: [e(1), e(3)], confirm_payment_date: true, reason: `ohne ${PERSON}` }],
  [GROUP, { operation: "dissolve", group_id: groupId, reason: "falsch zusammengestellt" }],
  [GROUP, { operation: "approve", group_id: groupId, note: `geprüft von ${PERSON}` }],
  [GROUP, { operation: "reverse", group_id: groupId, reason: "doppelt gebucht" }],
  [GROUP, { operation: "note", group_id: groupId, kind: "DAY", payment_date: "2027-01-06", reason: "Kontoauszug" }],
];

describe("finance-payment-notes-cli v1 § 2: operations, routes, gates, rights", () => {
  const operation = (action: K14ActionId, op: string) => K14_ACTION_DEFINITIONS[action].operations[op]!;
  const routes = (action: K14ActionId, op: string) => operation(action, op).backend_routes.map((route) => `${route.method} ${route.normalized_path_template}`);
  const write = (action: K14ActionId, op: string) => operation(action, op).backend_routes.at(-1)!;

  test("46 and 47 are the two new actions; 44 stays reserved", () => {
    expect(K14_ACTION_DEFINITIONS[DAY]).toBeDefined();
    expect(K14_ACTION_DEFINITIONS[GROUP]).toBeDefined();
    expect(Object.keys(K14_ACTION_DEFINITIONS).some((id) => id.startsWith("cai.finance.44."))).toBe(false);
    expect(Object.keys(K14_ACTION_DEFINITIONS[DAY].operations)).toEqual(["show", "set", "note"]);
    expect(Object.keys(K14_ACTION_DEFINITIONS[GROUP].operations)).toEqual(["show", "create", "add", "replace", "remove", "dissolve", "approve", "reverse", "note"]);
  });

  test("each operation calls exactly the route of the service", () => {
    const expected: [K14ActionId, string, string][] = [
      [DAY, "show", "GET /entries/{entry_id}"],
      [DAY, "set", "PUT /entries/{entry_id}/payment-date"],
      [DAY, "note", "POST /entries/{entry_id}/payment-date-correction"],
      [GROUP, "show", "GET /document-groups/{group_id}"],
      [GROUP, "create", "POST /clubs/{club_id}/document-groups"],
      [GROUP, "add", "POST /document-groups/{group_id}/entries"],
      [GROUP, "replace", "PUT /document-groups/{group_id}/entries"],
      [GROUP, "remove", "DELETE /document-groups/{group_id}/entries/{entry_id}"],
      [GROUP, "dissolve", "POST /document-groups/{group_id}/dissolve"],
      [GROUP, "approve", "POST /document-groups/{group_id}/approve"],
      [GROUP, "reverse", "POST /document-groups/{group_id}/reverse"],
      [GROUP, "note", "POST /document-groups/{group_id}/payment-date-correction"],
    ];
    for (const [action, op, route] of expected) {
      const last = write(action, op);
      expect(`${last.method} ${last.normalized_path_template}`, op).toBe(route);
      expect(last.purpose, op).toBe(op === "show" ? "read" : "mutation");
    }
    // The preflights are named in the route contract (§ 4.1).
    expect(routes(DAY, "set")).toContain("GET /entries/{entry_id}");
    expect(routes(DAY, "note")).toContain("GET /entries/{entry_id}");
    expect(routes(GROUP, "show")).toContain("GET /clubs/{club_id}/money-accounts");
    expect(routes(GROUP, "create")).toEqual(expect.arrayContaining(["GET /entries/{entry_id}", "GET /clubs/{club_id}/money-accounts"]));
    for (const op of ["add", "replace", "remove", "dissolve", "approve", "reverse", "note"]) {
      expect(routes(GROUP, op), op).toEqual(expect.arrayContaining(["GET /document-groups/{group_id}", "GET /clubs/{club_id}/money-accounts", "GET /entries/{entry_id}"]));
    }
  });

  test("show reads inline; remove is a write; everything else is critical with a confirmation", () => {
    const kinds: [K14ActionId, string, string, string][] = [
      [DAY, "show", "read", "inline"], [DAY, "set", "critical_write", "confirmation"], [DAY, "note", "critical_write", "confirmation"],
      [GROUP, "show", "read", "inline"], [GROUP, "remove", "reversible_write", "write_safety"],
      ...(["create", "add", "replace", "dissolve", "approve", "reverse", "note"].map((op) => [GROUP, op, "critical_write", "confirmation"] as [K14ActionId, string, string, string])),
    ];
    for (const [action, op, risk, gate] of kinds) {
      expect(String(operation(action, op).risk_class), `${action} ${op}`).toBe(risk);
      expect(String(operation(action, op).execution_gate), `${action} ${op}`).toBe(gate);
    }
  });

  test("§ 3: show reads with view_finances; every write needs manage_finances or manage_club_settings; club context only (§ 1)", () => {
    for (const action of [DAY, GROUP]) {
      for (const branch of Object.values(K14_ACTION_DEFINITIONS[action].operations)) {
        const anyOf = [...branch.permission_policy.any_of].sort();
        expect(anyOf, branch.operation).toEqual(branch.risk_class === "read"
          ? ["manage_club_settings", "manage_finances", "view_finances"]
          : ["manage_club_settings", "manage_finances"]);
        expect(branch.required_scopes, branch.operation).toEqual([branch.risk_class === "read" ? "finance.read" : "finance.write"]);
        expect(branch.permission_policy.department_scope, branch.operation).toBe("forbidden");
      }
    }
  });
});

describe("finance-payment-notes-cli v1 § 2: strict input", () => {
  const parse = (action: K14ActionId, input: Row) => K14_ACTION_SCHEMAS[action].input.safeParse({ club_id: clubId, ...input });
  const ids = (count: number) => Array.from({ length: count }, (_, n) => e(n + 1));

  test("entry_ids take 1 to 25 ids without a repeat, for create, add and replace", () => {
    for (const op of ["create", "add", "replace"]) {
      const base: Row = op === "create" ? { operation: op, money_account_id: accountId, payment_date: "2027-01-05" } : { operation: op, group_id: groupId };
      expect(parse(GROUP, { ...base, entry_ids: ids(25) }).success, op).toBe(true);
      expect(parse(GROUP, { ...base, entry_ids: ids(26) }).success, op).toBe(false);
      expect(parse(GROUP, { ...base, entry_ids: [] }).success, op).toBe(false);
      expect(parse(GROUP, { ...base, entry_ids: [e(1), e(1)] }).success, op).toBe(false);
    }
  });

  test("no field beyond the contract, no department, no other operation", () => {
    expect(parse(DAY, { operation: "show", entry_id: e(1) }).success).toBe(true);
    expect(parse(DAY, { operation: "show", entry_id: e(1), department_id: departmentId }).success).toBe(false);
    expect(parse(DAY, { operation: "show", entry_id: e(1), description: "x" }).success).toBe(false);
    expect(parse(DAY, { operation: "list" }).success).toBe(false);
    expect(parse(GROUP, { operation: "list" }).success).toBe(false);
    expect(parse(GROUP, { operation: "show", group_id: groupId, department_id: null }).success).toBe(false);
    expect(parse(GROUP, { operation: "approve", group_id: groupId, reason: "x" }).success).toBe(false);
  });

  test("days are real calendar days of 1900–2999; reasons 3–500 where the service needs them", () => {
    expect(parse(DAY, { operation: "set", entry_id: e(1), payment_date: "2027-01-05" }).success).toBe(true);
    for (const bad of ["2027-02-30", "05.01.2027", "3000-01-01", "1899-12-31"]) expect(parse(DAY, { operation: "set", entry_id: e(1), payment_date: bad }).success, bad).toBe(false);
    expect(parse(DAY, { operation: "set", entry_id: e(1), payment_date: "2027-01-05", reason: "x".repeat(501) }).success).toBe(false);
    expect(parse(DAY, { operation: "note", entry_id: e(1), payment_date: "2027-01-05", reason: "ab" }).success).toBe(false);
    expect(parse(DAY, { operation: "note", entry_id: e(1), payment_date: "2027-01-05" }).success).toBe(false);
    expect(parse(GROUP, { operation: "dissolve", group_id: groupId, reason: "  x " }).success).toBe(false);
    expect(parse(GROUP, { operation: "reverse", group_id: groupId, reason: "doppelt", booking_date: "2027-02-29" }).success).toBe(false);
    expect(parse(GROUP, { operation: "approve", group_id: groupId, note: "x".repeat(501) }).success).toBe(false);
  });

  test("§ 5: every reason and the approval note carry the hint against names, health and account data", () => {
    // The exported input schema carries the hint, as `action show` and the provider see it.
    const text = JSON.stringify(z.toJSONSchema(K14_ACTION_SCHEMAS[DAY].input)) + JSON.stringify(z.toJSONSchema(K14_ACTION_SCHEMAS[GROUP].input));
    // set, note (46); replace, dissolve, reverse, note (47) and the approval note.
    expect(text.split("ohne Namen Dritter und ohne Gesundheits- oder Kontodaten").length - 1).toBe(7);
  });

  test("a note checks its kind before any call: DAY needs a day, the others refuse one, a withdrawal names its link", async () => {
    const cases: [K14ActionId, Row][] = [
      [DAY, { operation: "note", entry_id: e(3), kind: "DAY", reason: "ohne Tag" }],
      [DAY, { operation: "note", entry_id: e(3), kind: "CLARIFICATION", payment_date: "2027-01-05", reason: "mit Tag" }],
      [DAY, { operation: "note", entry_id: e(3), kind: "WITHDRAWAL", reason: "ohne Glied" }],
      [GROUP, { operation: "note", group_id: groupId, reason: "ohne Tag" }],
      [GROUP, { operation: "note", group_id: groupId, kind: "WITHDRAWAL", reason: "ohne Gruppenvermerk" }],
    ];
    for (const [action, input] of cases) {
      const { client, calls } = service();
      expect((await failure(run(client, action, input))).code, JSON.stringify(input)).toBe("VALIDATION_FAILED");
      expect(calls, JSON.stringify(input)).toHaveLength(0);
    }
  });
});

describe("finance-payment-notes-cli v1 § 4.3: no write before the confirmation", () => {
  test("every critical operation answers with a preview and sends nothing; only the confirmation writes, once", async () => {
    for (const [action, input] of CRITICAL) {
      const { client, writes } = service();
      const finance = toolSet(client, new FinanceConfirmationPolicy());
      const shown = await finance.execute({ action_id: action, input: { club_id: clubId, ...input }, context: context(), capability_snapshot: treasurer });
      expect(shown.status, `${action} ${input.operation}`).toBe("confirmation_required");
      expect(writes(), `${action} ${input.operation}`).toHaveLength(0);
      const preview = (shown.result as { preview: { preview_id: string; confirmation_token: string; safe_summary: string } }).preview;
      expect(preview.safe_summary.length, `${input.operation}`).toBeGreaterThan(20);
      const done = await finance.execute({
        action_id: action, input: { club_id: clubId, ...input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } },
        context: context(), capability_snapshot: treasurer,
      });
      expect(done.status, `${action} ${input.operation}`).toBe("completed");
      expect(writes(), `${action} ${input.operation}`).toHaveLength(1);
    }
  });

  test("the sentence names the effect in words", async () => {
    const words: Record<string, string> = {
      "46 set": "Herkunft wird ENTERED", "46 note": "wird nie gelöscht", "47 create": "Herkunft wird ENTERED", "47 add": "Herkunft wird ENTERED",
      "47 replace": "Herkunft wird ENTERED", "47 dissolve": "endgültig", "47 approve": "schreibt die offenen Mitglieder fest", "47 reverse": "endgültig",
      "47 note": "wird nie gelöscht",
    };
    for (const [action, input] of CRITICAL) {
      const { client } = service();
      const shown = await toolSet(client, new FinanceConfirmationPolicy()).execute({ action_id: action, input: { club_id: clubId, ...input }, context: context(), capability_snapshot: treasurer });
      const summary = (shown.result as { preview: { safe_summary: string } }).preview.safe_summary;
      expect(summary, `${action} ${input.operation}`).toContain(words[`${action.slice(12, 14)} ${String(input.operation)}`]!);
    }
  });

  test("the group preview names state, account, day, members with amount and payment_cents", async () => {
    const { client } = service();
    const shown = await toolSet(client, new FinanceConfirmationPolicy()).execute({ action_id: GROUP, input: { club_id: clubId, operation: "dissolve", group_id: groupId, reason: "falsch" + "e Gruppe" }, context: context(), capability_snapshot: treasurer });
    const summary = (shown.result as { preview: { safe_summary: string } }).preview.safe_summary;
    for (const part of ["offen (OPEN)", "Bankkonto (IBAN-Ende 2051, Kennung 33333333)", "31.12.2026", "Nr. 101 -10,00 €", "Nr. 102 -20,00 €", "Zahlung -30,00 €"]) expect(summary).toContain(part);
  });

  test("the entry preview names day, origin, head of the chain, new day and kind", async () => {
    const { client, entries } = service();
    entries.set(e(3), entry(3, { payment_date_correction: head(), payment_date: "2027-01-05" }));
    const shown = await toolSet(client, new FinanceConfirmationPolicy()).execute({
      action_id: DAY, input: { club_id: clubId, operation: "note", entry_id: e(3), kind: "DAY", payment_date: "2027-01-07", reason: "Auszug", supersedes_id: headId },
      context: context(), capability_snapshot: treasurer,
    });
    const summary = (shown.result as { preview: { safe_summary: string } }).preview.safe_summary;
    for (const part of ["Nr. 103", "Ausgabe 30,00 €", "Zahlungstag 05.01.2027", "angenommen (ASSUMED)", "Glied 1 (Tag (DAY), 05.01.2027)", "Tag (DAY) mit dem Tag 07.01.2027", "Folgeglied von Glied 1"]) expect(summary).toContain(part);
  });
});

describe("finance-payment-notes-cli v1 § 4.3: the confirmation is bound to the state it showed", () => {
  type Change = (world: ReturnType<typeof service>) => void;
  const changes: [string, K14ActionId, Row, Change][] = [
    ["a member joined", GROUP, { operation: "approve", group_id: groupId }, (w) => { w.entries.set(e(4), entry(4, { document_group_id: groupId })); w.groups.set(groupId, group({}, [1, 2, 4])); }],
    ["an amount changed", GROUP, { operation: "approve", group_id: groupId }, (w) => { const g = group(); (g.parts as Row[])[0]!.amount_cents = -1500; w.groups.set(groupId, g); }],
    ["the state changed", GROUP, { operation: "reverse", group_id: groupId, reason: "doppelt gebucht" }, (w) => { w.groups.set(groupId, group({ state: "APPROVED", fixed: true })); }],
    ["the group head changed", GROUP, { operation: "note", group_id: groupId, kind: "DAY", payment_date: "2027-01-06", reason: "Kontoauszug" }, (w) => { w.groups.set(groupId, group({ group_correction_id: correctionId })); }],
    ["the entry head changed", DAY, { operation: "note", entry_id: e(3), kind: "DAY", payment_date: "2027-01-05", reason: "Kontoauszug" }, (w) => { w.entries.set(e(3), entry(3, { payment_date_correction: head() })); }],
    ["the entry day changed", DAY, { operation: "set", entry_id: e(3), payment_date: "2027-01-05" }, (w) => { w.entries.set(e(3), entry(3, { payment_date: "2026-12-31" })); }],
    ["a joining entry changed", GROUP, { operation: "add", group_id: groupId, entry_ids: [e(3)], confirm_payment_date: true }, (w) => { w.entries.set(e(3), entry(3, { expense_cents: 9999 })); }],
  ];

  test("a change between preview and confirmation writes nothing and asks for a new preview", async () => {
    for (const [name, action, input, change] of changes) {
      const world = service();
      const finance = toolSet(world.client, new FinanceConfirmationPolicy());
      const shown = await finance.execute({ action_id: action, input: { club_id: clubId, ...input }, context: context(), capability_snapshot: treasurer });
      const preview = (shown.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
      change(world);
      const refused = await failure(finance.execute({
        action_id: action, input: { club_id: clubId, ...input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } },
        context: context(), capability_snapshot: treasurer,
      }));
      expect(refused.code, name).toBe("CONFLICT");
      expect(refused.message, name).toContain("neue Vorschau");
      expect(world.writes(), name).toHaveLength(0);
    }
  });
});

describe("finance-payment-notes-cli v1 § 4.1: preflight, nothing written for another club", () => {
  test("an entry of another club: TENANT_MISMATCH for show, set and note, no write", async () => {
    for (const input of [
      { operation: "show", entry_id: e(3) } as Row,
      { operation: "set", entry_id: e(3), payment_date: "2027-01-05" },
      { operation: "note", entry_id: e(3), kind: "DAY", payment_date: "2027-01-05", reason: "Kontoauszug" },
    ]) {
      const world = service();
      world.entries.set(e(3), entry(3, { club_id: otherClubId }));
      expect((await failure(run(world.client, DAY, input))).code, String(input.operation)).toBe("TENANT_MISMATCH");
      expect(world.writes(), String(input.operation)).toHaveLength(0);
      // Nothing further of the foreign entry is read.
      expect(world.calls, String(input.operation)).toHaveLength(1);
    }
  });

  test("the partner of a reversal pair of another club stops a note", async () => {
    const world = service();
    world.entries.set(e(3), entry(3, { reversed_by_entry_id: e(4) }));
    world.entries.set(e(4), entry(4, { club_id: otherClubId, reversal_of_entry_id: e(3) }));
    expect((await failure(run(world.client, DAY, { operation: "note", entry_id: e(3), kind: "CLARIFICATION", reason: "Klarstellung" }))).code).toBe("TENANT_MISMATCH");
    expect(world.writes()).toHaveLength(0);
  });

  test("the handler checks again by itself before it writes — also without a preview in front of it", async () => {
    type Case = [K14ActionId, Row, (world: ReturnType<typeof service>) => void];
    const foreignEntry = (n: number) => (world: ReturnType<typeof service>) => { world.entries.set(e(n), entry(n, { club_id: otherClubId })); };
    const foreignGroup = (world: ReturnType<typeof service>) => { world.groups.set(groupId, group({ club_id: otherClubId })); };
    const foreignAccount = (world: ReturnType<typeof service>) => { world.groups.set(groupId, group({ money_account_id: otherAccountId })); };
    const cases: Case[] = [
      [DAY, { operation: "set", entry_id: e(3), payment_date: "2027-01-05" }, foreignEntry(3)],
      [DAY, { operation: "note", entry_id: e(3), kind: "DAY", payment_date: "2027-01-05", reason: "Kontoauszug" }, foreignEntry(3)],
      // The partner of a pair (§ 4.1).
      [DAY, { operation: "note", entry_id: e(3), kind: "CLARIFICATION", reason: "Klarstellung" }, (world) => {
        world.entries.set(e(3), entry(3, { reversed_by_entry_id: e(4) }));
        world.entries.set(e(4), entry(4, { club_id: otherClubId, reversal_of_entry_id: e(3) }));
      }],
      [GROUP, { operation: "create", money_account_id: accountId, payment_date: "2027-01-05", entry_ids: [e(3), e(4)] }, foreignEntry(4)],
      [GROUP, { operation: "create", money_account_id: otherAccountId, payment_date: "2027-01-05", entry_ids: [e(3)] }, () => undefined],
      [GROUP, { operation: "add", group_id: groupId, entry_ids: [e(3), e(4)] }, foreignEntry(4)],
      [GROUP, { operation: "replace", group_id: groupId, entry_ids: [e(1), e(4)] }, foreignEntry(4)],
      [GROUP, { operation: "remove", group_id: groupId, entry_id: e(4) }, foreignEntry(4)],
      ...(["add", "replace", "remove", "dissolve", "approve", "reverse", "note"].flatMap((op) => {
        const input: Row = { operation: op, group_id: groupId, ...(op === "add" || op === "replace" ? { entry_ids: [e(3)] } : {}), ...(op === "remove" ? { entry_id: e(1) } : {}),
          ...(["dissolve", "reverse", "note"].includes(op) ? { reason: "Grund genug" } : {}), ...(op === "note" ? { payment_date: "2027-01-06" } : {}) };
        return [[GROUP, input, foreignGroup], [GROUP, input, foreignAccount]] as Case[];
      })),
      // A note of a reversed group with a group of reversals of another club.
      [GROUP, { operation: "note", group_id: groupId, kind: "CLARIFICATION", reason: "Klarstellung" }, (world) => {
        world.entries.set(e(1), entry(1, { document_group_id: groupId, reversed_by_entry_id: e(11) }));
        world.entries.set(e(11), entry(11, { document_group_id: reversalGroupId, reversal_of_entry_id: e(1) }));
        world.groups.set(groupId, group({ state: "REVERSED" }));
        world.groups.set(reversalGroupId, group({ id: reversalGroupId, club_id: otherClubId, reversal_group_of: groupId }, [11]));
      }],
    ];
    for (const [action, input, prepare] of cases) {
      const world = service();
      prepare(world);
      const error = await failure(executeK14Operation(action, String(input.operation), { club_id: clubId, ...input }, context(), world.client));
      expect(error.code, `${action} ${JSON.stringify(input)}`).toBe("TENANT_MISMATCH");
      expect(world.writes(), `${action} ${JSON.stringify(input)}`).toHaveLength(0);
    }
  });

  test("a group of another club with a successful answer: TENANT_MISMATCH for every operation, no write, no further read", async () => {
    for (const op of ["show", "add", "replace", "remove", "dissolve", "approve", "reverse", "note"]) {
      const world = service();
      world.groups.set(groupId, group({ club_id: otherClubId }));
      const input: Row = { operation: op, group_id: groupId, ...(op === "add" || op === "replace" ? { entry_ids: [e(3)] } : {}), ...(op === "remove" ? { entry_id: e(1) } : {}),
        ...(["dissolve", "reverse", "note"].includes(op) ? { reason: "Grund genug" } : {}), ...(op === "note" ? { payment_date: "2027-01-06" } : {}) };
      expect((await failure(run(world.client, GROUP, input))).code, op).toBe("TENANT_MISMATCH");
      expect(world.writes(), op).toHaveLength(0);
      expect(world.calls.filter((call) => call.path.startsWith("/entries/")), op).toHaveLength(0);
    }
  });

  test("an unknown group is NOT_FOUND without its sentence; nothing is written", async () => {
    const world = service();
    const error = await failure(run(world.client, GROUP, { operation: "dissolve", group_id: newGroupId, reason: "Grund genug" }));
    expect(error.code).toBe("NOT_FOUND");
    expect(error.detail).toBeUndefined();
    expect(world.writes()).toHaveLength(0);
  });

  test("an outage of the club service (503) stays UPSTREAM_UNAVAILABLE; nothing is written", async () => {
    const world = service();
    world.overrides.set(`GET /document-groups/${groupId}`, () => { throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "x", detail: "club_service_unavailable", request_id: context().request_id, retryable: true }); });
    for (const op of ["show", "approve", "remove"]) {
      const input: Row = { operation: op, group_id: groupId, ...(op === "remove" ? { entry_id: e(1) } : {}) };
      expect((await failure(run(world.client, GROUP, input))).code, op).toBe("UPSTREAM_UNAVAILABLE");
    }
    expect(world.writes()).toHaveLength(0);
  });

  test("mixed entry_ids (one of another club) stop create, add and replace", async () => {
    for (const input of [
      { operation: "create", money_account_id: accountId, payment_date: "2027-01-05", entry_ids: [e(3), e(4)] } as Row,
      { operation: "add", group_id: groupId, entry_ids: [e(3), e(4)] },
      { operation: "replace", group_id: groupId, entry_ids: [e(1), e(4)] },
    ]) {
      const world = service();
      world.entries.set(e(4), entry(4, { club_id: otherClubId }));
      expect((await failure(run(world.client, GROUP, input))).code, String(input.operation)).toBe("TENANT_MISMATCH");
      expect(world.writes(), String(input.operation)).toHaveLength(0);
    }
  });

  test("an account of another club or no account of the list stops create", async () => {
    for (const account of [otherAccountId, "33333333-3333-4333-8333-33333333bbbb"]) {
      const world = service();
      const error = await failure(run(world.client, GROUP, { operation: "create", money_account_id: account, payment_date: "2027-01-05", entry_ids: [e(3)] }));
      expect(error.code).toBe("TENANT_MISMATCH");
      expect(error.message).not.toContain(account);
      expect(world.writes()).toHaveLength(0);
    }
  });

  test("account proof: a stock group with an account of another club gives TENANT_MISMATCH at show, preview and write, without the account id", async () => {
    const cases: [Row, unknown][] = [
      [{ operation: "show", group_id: groupId }, confirmAll],
      [{ operation: "dissolve", group_id: groupId, reason: "Grund genug" }, new FinanceConfirmationPolicy()],
      [{ operation: "remove", group_id: groupId, entry_id: e(1) }, confirmAll],
    ];
    for (const [input, confirmation] of cases) {
      const world = service();
      world.groups.set(groupId, group({ money_account_id: otherAccountId }));
      const promise = toolSet(world.client, confirmation).execute({ action_id: GROUP, input: { club_id: clubId, ...input }, context: context(), capability_snapshot: treasurer });
      const error = await failure(promise);
      expect(error.code, String(input.operation)).toBe("TENANT_MISMATCH");
      expect(JSON.stringify({ message: error.message, detail: error.detail ?? null }), String(input.operation)).not.toContain(otherAccountId);
      expect(JSON.stringify(publicToolError(context(), "https://mcp.comvenio.app", error, "read", GROUP))).not.toContain(otherAccountId);
      expect(world.writes(), String(input.operation)).toHaveLength(0);
    }
  });
});

describe("finance-payment-notes-cli v1 § 1: club context only", () => {
  test("both actions are hidden in a department context, and a call is refused without a service call", async () => {
    const inDepartment = context({ department_id: departmentId });
    const member = snapshot({ manage_finances: true }, { department_ids: [departmentId] });
    const world = service();
    const visible = toolSet(world.client).listVisible({ context: inDepartment, capability_snapshot: member }).map((definition) => definition.action_id);
    expect(visible).not.toContain(DAY);
    expect(visible).not.toContain(GROUP);
    for (const [action, input] of [[DAY, { operation: "show", entry_id: e(1) }], [GROUP, { operation: "show", group_id: groupId }], ...CRITICAL] as [K14ActionId, Row][]) {
      expect((await failure(run(world.client, action, input, member, inDepartment))).code, `${action} ${input.operation}`).toBe("TENANT_MISMATCH");
    }
    expect(world.calls).toHaveLength(0);
  });

  test("view_finances sees and reads show, writes nothing", async () => {
    const world = service();
    const visible = toolSet(world.client).listVisible({ context: context(), capability_snapshot: auditor });
    for (const action of [DAY, GROUP]) expect(Object.keys(visible.find((definition) => definition.action_id === action)!.operations)).toEqual(["show"]);
    await run(world.client, DAY, { operation: "show", entry_id: e(1) }, auditor);
    await run(world.client, GROUP, { operation: "show", group_id: groupId }, auditor);
    expect((await failure(run(world.client, GROUP, { operation: "remove", group_id: groupId, entry_id: e(1) }, auditor))).code).toBe("PERMISSION_DENIED");
    expect(world.writes()).toHaveLength(0);
  });
});

describe("finance-payment-notes-cli v1 § 4.2: answers", () => {
  test("the current answer with payment_date_correction: null is a success; one without payment fields (older service) is CONFLICT", async () => {
    const world = service();
    const shown = await run(world.client, DAY, { operation: "show", entry_id: e(3) });
    expect(shown.result).toEqual({
      entry_id: e(3), booking_date: "2026-12-30", payment_date: "2026-12-30", payment_date_origin: "ASSUMED", payment_date_unconfirmed: true,
      document_group_id: null, head: null, reversal_of_entry_id: null, reversed_by_entry_id: null,
    });
    for (const missing of ["payment_date", "payment_date_origin", "payment_date_unconfirmed", "payment_date_correction"]) {
      const old = service();
      const { [missing]: _gone, ...rest } = entry(3);
      old.entries.set(e(3), rest);
      const error = await failure(run(old.client, DAY, { operation: "show", entry_id: e(3) }));
      expect(error.code, missing).toBe("CONFLICT");
      expect(error.message, missing).toContain("kennt den Zahlungstag noch nicht");
      // The preflight of a write stops there as well: nothing is sent.
      expect((await failure(run(old.client, DAY, { operation: "set", entry_id: e(3), payment_date: "2027-01-05" }))).code, missing).toBe("CONFLICT");
      expect(old.writes(), missing).toHaveLength(0);
    }
  });

  test("show of an entry gives the head of the chain; show of a group the positive list", async () => {
    const world = service();
    world.entries.set(e(3), entry(3, { payment_date_correction: head(), reversed_by_entry_id: e(4) }));
    const shown = await run(world.client, DAY, { operation: "show", entry_id: e(3) });
    expect(shown.result).toMatchObject({ head: { id: headId, kind: "DAY", chain_no: 1, payment_date: "2027-01-05", supersedes_id: null, group_correction_id: null, created_at: "2027-01-06T10:00:00.123456Z" }, reversed_by_entry_id: e(4) });
    const groupShown = await run(world.client, GROUP, { operation: "show", group_id: groupId });
    expect(Object.keys(groupShown.result as Row).sort()).toEqual([
      "club_id", "effective_payment_date", "entries", "fixed", "former_entries", "group_correction_id", "group_id", "group_total_cents",
      "money_account_id", "payment_cents", "payment_date", "plan_id", "reversal_group_of", "state",
    ]);
  });

  test("positive list: free texts and person ids reach neither an answer nor a preview (values checked)", async () => {
    const outputs: string[] = [];
    const world = service();
    world.entries.set(e(3), entry(3, { payment_date_correction: head(), locked_by: personId, lock_reason: `gesperrt von ${PERSON}`, reversal_reason: `${PERSON} hat storniert` }));
    outputs.push(JSON.stringify(await run(world.client, DAY, { operation: "show", entry_id: e(3) })));
    outputs.push(JSON.stringify(await run(world.client, GROUP, { operation: "show", group_id: groupId })));
    for (const [action, input] of CRITICAL) {
      const fresh = service();
      fresh.entries.set(e(3), entry(3, { locked_by: personId, lock_reason: `gesperrt von ${PERSON}` }));
      outputs.push(JSON.stringify(await toolSet(fresh.client, new FinanceConfirmationPolicy()).execute({ action_id: action, input: { club_id: clubId, ...input }, context: context(), capability_snapshot: treasurer })));
      outputs.push(JSON.stringify(await run(fresh.client, action, input)));
    }
    for (const output of outputs) {
      expect(output).not.toContain("Mustermann");
      expect(output).not.toContain("1203 0000");
      expect(output).not.toContain("Grippe");
      expect(output).not.toContain(personId);
    }
  });

  test("a missing or null mandatory id is no success", async () => {
    for (const id of [undefined, null, e(4)]) {
      const world = service();
      world.overrides.set(`GET /entries/${e(3)}`, () => { const row = entry(3); if (id === undefined) delete row.id; else row.id = id; return row; });
      expect((await failure(run(world.client, DAY, { operation: "show", entry_id: e(3) }))).code, String(id)).toBe("TENANT_MISMATCH");
    }
    for (const club of [undefined, null]) {
      const world = service();
      world.overrides.set(`GET /document-groups/${groupId}`, () => { const row = group(); if (club === undefined) delete row.club_id; else row.club_id = club; return row; });
      expect((await failure(run(world.client, GROUP, { operation: "show", group_id: groupId }))).code, String(club)).toBe("TENANT_MISMATCH");
    }
    // After a sent write: the withheld marker, never a success.
    const world = service();
    world.overrides.set(`PUT /entries/${e(3)}/payment-date`, () => { const row = entry(3, { payment_date_origin: "ENTERED" }); row.id = null; return row; });
    const input = { club_id: clubId, operation: "set", entry_id: e(3), payment_date: "2027-01-05" };
    expect(await executeK14Operation(DAY, "set", input, context(), world.client)).toEqual({ answer_withheld: true });
    expect((await failure(run(world.client, DAY, input))).code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("assignment: reverse with another reversal_group_of, create with another account or other members — answer_withheld, no success", async () => {
    const cases: [string, Row, (request: ComvenioApiRequest) => JsonValue][] = [
      ["reverse of another group", { operation: "reverse", group_id: groupId, reason: "doppelt gebucht" }, () => group({ id: reversalGroupId, reversal_group_of: newGroupId, state: "APPROVED" })],
      ["reverse answers the asked group itself", { operation: "reverse", group_id: groupId, reason: "doppelt gebucht" }, () => group({ reversal_group_of: groupId })],
      ["create on another account", { operation: "create", money_account_id: accountId, payment_date: "2027-01-05", entry_ids: [e(3), e(4)] }, () => group({ id: newGroupId, money_account_id: otherAccountId }, [3, 4])],
      ["create with other members", { operation: "create", money_account_id: accountId, payment_date: "2027-01-05", entry_ids: [e(3), e(4)] }, () => group({ id: newGroupId }, [3])],
      ["create with more members", { operation: "create", money_account_id: accountId, payment_date: "2027-01-05", entry_ids: [e(3)] }, () => group({ id: newGroupId }, [3, 4])],
      ["add answers another group", { operation: "add", group_id: groupId, entry_ids: [e(3)] }, () => group({ id: newGroupId })],
    ];
    for (const [name, input, answer] of cases) {
      const world = service();
      const path = input.operation === "create" ? `POST /clubs/${clubId}/document-groups` : input.operation === "add" ? `POST /document-groups/${groupId}/entries` : `POST /document-groups/${groupId}/reverse`;
      world.overrides.set(path, answer);
      expect(await executeK14Operation(GROUP, String(input.operation), { club_id: clubId, ...input }, context(), world.client), name).toEqual({ answer_withheld: true });
      expect((await failure(run(world.client, GROUP, input))).code, name).toBe("UPSTREAM_UNAVAILABLE");
    }
    // The right answers pass.
    const world = service();
    expect((await run(world.client, GROUP, { operation: "reverse", group_id: groupId, reason: "doppelt gebucht" })).result).toMatchObject({ group_id: reversalGroupId, reversal_group_of: groupId });
    expect((await run(world.client, GROUP, { operation: "create", money_account_id: accountId, payment_date: "2027-01-05", entry_ids: [e(4), e(3)] })).result).toMatchObject({ group_id: newGroupId, money_account_id: accountId });
  });

  test("remove: an empty answer of the DELETE is no success", async () => {
    const world = service();
    world.overrides.set(`DELETE /document-groups/${groupId}/entries/${e(1)}`, () => null);
    // The handler itself keeps no "deleted" success: the replay store keeps the withheld marker.
    expect(await executeK14Operation(GROUP, "remove", { club_id: clubId, operation: "remove", group_id: groupId, entry_id: e(1) }, context(), world.client)).toEqual({ answer_withheld: true });
    expect((await failure(run(world.client, GROUP, { operation: "remove", group_id: groupId, entry_id: e(1) }))).code).toBe("UPSTREAM_UNAVAILABLE");
  });
});

describe("finance-payment-notes-cli v1 § 4.3: large groups, pairs, reversed groups", () => {
  test("a group whose members do not fit in 1,000 characters gets no confirmation — never a cut sentence", async () => {
    const world = service();
    const members = Array.from({ length: 60 }, (_, n) => n + 1);
    for (const n of members) world.entries.set(e(n), entry(n, { document_group_id: groupId }));
    world.groups.set(groupId, group({}, members));
    const error = await failure(toolSet(world.client, new FinanceConfirmationPolicy()).execute({
      action_id: GROUP, input: { club_id: clubId, operation: "approve", group_id: groupId }, context: context(), capability_snapshot: treasurer,
    }));
    expect(error.code).toBe("CONFLICT");
    expect(error.message).toContain("Web-App");
    expect(world.writes()).toHaveLength(0);
  });

  test("a pair of reversal: the preview of a note names both entries", async () => {
    const world = service();
    world.entries.set(e(3), entry(3, { reversed_by_entry_id: e(4) }));
    world.entries.set(e(4), entry(4, { reversal_of_entry_id: e(3), expense_cents: null, revenue_cents: 3000 }));
    const shown = await toolSet(world.client, new FinanceConfirmationPolicy()).execute({
      action_id: DAY, input: { club_id: clubId, operation: "note", entry_id: e(3), kind: "CLARIFICATION", reason: "Klarstellung", receipt_file_id: personId.replace("9999", "8888") },
      context: context(), capability_snapshot: treasurer,
    });
    const preview = (shown.result as { preview: { safe_summary: string; effects: Row[] } }).preview;
    expect(preview.safe_summary).toContain("Nr. 103");
    expect(preview.safe_summary).toContain("Stornopaar mit Buchung Nr. 104 (Einnahme 30,00 €");
    expect(preview.safe_summary).toContain("an beiden Buchungen");
    expect(preview.effects).toContainEqual(expect.objectContaining({ type: "payment_date_change", partner: expect.objectContaining({ entry_id: e(4) }) }));
  });

  test("a reversed group: the preview of a note names both groups; a group of reversals of another club stops it", async () => {
    const world = service();
    for (const n of [1, 2]) world.entries.set(e(n), entry(n, { document_group_id: groupId, reversed_by_entry_id: e(n + 10) }));
    for (const n of [11, 12]) world.entries.set(e(n), entry(n, { document_group_id: reversalGroupId, reversal_of_entry_id: e(n - 10), expense_cents: null, revenue_cents: 1000 * (n - 10) }));
    world.groups.set(groupId, group({ state: "REVERSED" }));
    world.groups.set(reversalGroupId, { ...group({ id: reversalGroupId, reversal_group_of: groupId, state: "APPROVED", fixed: true }, [11, 12]), payment_cents: 3000 });
    const input = { club_id: clubId, operation: "note", group_id: groupId, kind: "CLARIFICATION", reason: "Klarstellung", receipt_file_id: personId.replace("9999", "8888") };
    const shown = await toolSet(world.client, new FinanceConfirmationPolicy()).execute({ action_id: GROUP, input, context: context(), capability_snapshot: treasurer });
    const preview = (shown.result as { preview: { safe_summary: string; effects: Row[] } }).preview;
    expect(preview.safe_summary).toContain("storniert (REVERSED)");
    expect(preview.safe_summary).toContain("auch an jedes Mitglied ihrer Gegenbuchungsgruppe");
    expect(preview.safe_summary).toContain("Nr. 111");
    expect(preview.safe_summary).toContain("Nr. 112");
    expect(preview.effects).toContainEqual(expect.objectContaining({ type: "document_group_change", other_group: expect.objectContaining({ group_id: reversalGroupId }) }));

    world.groups.set(reversalGroupId, group({ id: reversalGroupId, club_id: otherClubId, reversal_group_of: groupId }, [11, 12]));
    expect((await failure(toolSet(world.client, new FinanceConfirmationPolicy()).execute({ action_id: GROUP, input, context: context(), capability_snapshot: treasurer }))).code).toBe("TENANT_MISMATCH");
    expect((await failure(run(world.client, GROUP, input))).code).toBe("TENANT_MISMATCH");
    expect(world.writes()).toHaveLength(0);
  });
});

describe("finance-payment-notes-cli v1 § 4.4: the key keeps every write once sent", () => {
  /** Like the write coordinator: a returned result is kept per key and replayed; a thrown error frees the key. */
  function replaying() {
    const kept = new Map<string, JsonValue>();
    let key = "first";
    return {
      use(next: string) { key = next; },
      safety: { async execute(_request: unknown, mutation: () => Promise<JsonValue>) { if (kept.has(key)) return structuredClone(kept.get(key)!); const result = await mutation(); kept.set(key, result); return result; } },
    };
  }
  const WRITES: [K14ActionId, Row, string][] = [
    ...CRITICAL.map(([action, input]) => {
      const op = String(input.operation);
      const target = action === DAY
        ? `${op === "set" ? "PUT" : "POST"} /entries/${e(3)}/${op === "set" ? "payment-date" : "payment-date-correction"}`
        : op === "create" ? `POST /clubs/${clubId}/document-groups`
          : `${op === "replace" ? "PUT" : "POST"} /document-groups/${groupId}/${op === "add" || op === "replace" ? "entries" : op === "note" ? "payment-date-correction" : op}`;
      return [action, input, target] as [K14ActionId, Row, string];
    }),
    [GROUP, { operation: "remove", group_id: groupId, entry_id: e(1) }, `DELETE /document-groups/${groupId}/entries/${e(1)}`],
  ];

  test("every write follows no redirect", async () => {
    for (const [action, input, target] of WRITES) {
      const world = service();
      await run(world.client, action, input);
      const sent = world.writes();
      expect(sent.map((call) => `${call.method} ${call.path}`), target).toEqual([target]);
      expect(sent[0]!.redirect, target).toBe("manual");
    }
  });

  test("after a timeout, a redirect or an unreadable answer the service is called exactly once", async () => {
    const outcomes: [string, () => Response | Promise<Response>][] = [
      ["timeout", () => { throw new DOMException("The operation was aborted.", "AbortError"); }],
      ["redirect", () => new Response(null, { status: 307, headers: { location: "https://api.comvenio.app/finance/elsewhere" } })],
      ["unreadable", () => new Response("{kaputt", { status: 200, headers: { "content-type": "application/json" } })],
    ];
    for (const [action, input, target] of WRITES) {
      for (const [name, outcome] of outcomes) {
        const world = service();
        let sent = 0;
        const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, {
          fetch: async (url: string | URL | Request, init?: RequestInit) => {
            const method = init?.method ?? "GET";
            const path = new URL(String(url)).pathname.replace(/^\/finance/u, "");
            // The check route of a note writes nothing (finanz-fluss v1.4 § 2 no. 3): it answers like a read.
            // So does the check route of a group reversal (finanz-fluss v1.6 § 2.10 no. 5).
            if (method !== "GET" && (path.endsWith("/payment-date-correction/check") || path.endsWith("/reverse/check"))) return Response.json(await world.client.request({ method: "POST", service: "finance", path, context: context() }));
            if (method !== "GET") { sent++; return outcome(); }
            return Response.json(await world.client.request({ method: "GET", service: "finance", path, context: context(), ...(path.endsWith("/money-accounts") ? { query: { include_archived: "true" } } : {}) }));
          },
        });
        const replay = replaying();
        replay.use(`${target}-${name}`);
        const finance = createK14ToolSet({ client, write_safety: replay.safety, confirmation: confirmAll });
        for (let attempt = 0; attempt < 2; attempt++) {
          const error = await failure(finance.execute({ action_id: action, input: { club_id: clubId, ...input }, context: context(), capability_snapshot: treasurer }));
          expect(error.code, `${target} ${name}`).toBe("UPSTREAM_UNAVAILABLE");
        }
        expect(sent, `${target} ${name}`).toBe(1);
      }
    }
  });
});

describe("finance-payment-notes-cli v1 § 5: codes", () => {
  test("every code of the routes is a reviewed finance code", () => {
    const codes = [
      "payment_date_crosses_year", "payment_date_correction_exists", "payment_date_correction_not_current", "payment_date_correction_unknown",
      "payment_date_correction_unchanged", "payment_date_correction_reversed", "payment_date_correction_transfer", "payment_date_correction_department_transfer",
      "payment_date_correction_chain_unclear", "payment_date_correction_chain_not_enabled", "payment_date_correction_changed", "payment_date_reason_required",
      "payment_date_receipt_required", "payment_date_confirmation_required", "payment_day_in_closed_period", "period_reported", "cash_negative",
      "document_group_changed", "document_group_club_mismatch", "document_group_empty", "document_group_entry_not_member", "document_group_entry_taken",
      "document_group_fixed", "document_group_in_kind", "document_group_incomplete", "document_group_movement_mismatch", "document_group_not_found",
      "document_group_not_open", "document_group_reason_required", "document_group_sum_mismatch", "document_group_transfer_entry",
      "entry_locked", "entry_objected", "entry_already_reversed", "four_eyes_self_approval", "plan_read_only", "plan_not_bookable", "no_open_day",
      "reversal_of_reversal", "reversal_reason_required", "receipt_file_invalid", "journal_number_conflict", "finance_permission_required",
    ];
    for (const code of codes) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
    // recording_clock_behind runs only over the marked way of the client (§ 5).
    expect(FINANCE_DETAIL_CODES.has("recording_clock_behind")).toBe(false);
  });

  test("a refusal reaches the customer as the bare code, without the ids of its sentence", async () => {
    const cases: [string, string, Row][] = [
      ["CONFLICT", `payment_date_correction_not_current: The note ${headId} is no longer in effect — the head of the chain is ${correctionId}`, { operation: "note", entry_id: e(3), kind: "DAY", payment_date: "2027-01-05", reason: "Kontoauszug", supersedes_id: headId }],
      ["CONFLICT", `payment_date_crosses_year: The payment day of entry ${e(3)} would move from 2026-12-30 to 2027-01-05`, { operation: "set", entry_id: e(3), payment_date: "2027-01-05" }],
      ["CONFLICT", `payment_date_correction_exists: The entry ${e(3)} already carries a payment day note ${headId}`, { operation: "note", entry_id: e(3), kind: "DAY", payment_date: "2027-01-05", reason: "Kontoauszug" }],
      ["VALIDATION_FAILED", `payment_day_in_closed_period: The payment day 2025-12-30 on the account Girokonto Verein lies in the closed plan 2025-01-01–2025-12-31 — reverse`, { operation: "set", entry_id: e(3), payment_date: "2027-01-05" }],
    ];
    for (const [code, detail, input] of cases) {
      const world = service();
      const path = input.operation === "set" ? `PUT /entries/${e(3)}/payment-date` : `POST /entries/${e(3)}/payment-date-correction`;
      world.overrides.set(path, () => { throw createConnectorError({ code: code as "CONFLICT", message: "x", detail, request_id: context().request_id, retryable: false }); });
      const error = await failure(run(world.client, DAY, input));
      const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", DAY);
      expect(shown.structuredContent, detail).toMatchObject({ code, detail: detail.split(":")[0] });
      const text = JSON.stringify(shown);
      for (const id of [headId, correctionId, e(3), "Girokonto"]) expect(text, detail).not.toContain(id);
    }
    // document_group_empty after remove of the last member: bare code too.
    const world = service();
    world.overrides.set(`DELETE /document-groups/${groupId}/entries/${e(1)}`, () => { throw createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail: `document_group_empty: The entry is the last member — dissolve the group instead (POST /document-groups/${groupId}/dissolve)`, request_id: context().request_id, retryable: false }); });
    const error = await failure(run(world.client, GROUP, { operation: "remove", group_id: groupId, entry_id: e(1) }));
    const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", GROUP);
    expect(shown.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "document_group_empty" });
    expect(JSON.stringify(shown)).not.toContain(groupId);
  });

  test("the 403 without a code word stays PERMISSION_DENIED", async () => {
    const world = service();
    world.overrides.set(`POST /document-groups/${groupId}/approve`, () => { throw createConnectorError({ code: "PERMISSION_DENIED", message: "x", request_id: context().request_id, retryable: false }); });
    expect((await failure(run(world.client, GROUP, { operation: "approve", group_id: groupId }))).code).toBe("PERMISSION_DENIED");
  });
});

describe("finance-payment-notes-cli v1: Gegenlesen bc4e4228", () => {
  const preview = async (world: ReturnType<typeof service>, action_id: K14ActionId, input: Row) => {
    const shown = await toolSet(world.client, new FinanceConfirmationPolicy()).execute({ action_id, input: { club_id: clubId, ...input }, context: context(), capability_snapshot: treasurer });
    return (shown.result as { preview: { safe_summary: string; effects: Row[] } }).preview;
  };
  const ROUTE: Record<string, string> = {
    create: `POST /clubs/${clubId}/document-groups`, add: `POST /document-groups/${groupId}/entries`, replace: `PUT /document-groups/${groupId}/entries`,
    remove: `DELETE /document-groups/${groupId}/entries/${e(1)}`, dissolve: `POST /document-groups/${groupId}/dissolve`, approve: `POST /document-groups/${groupId}/approve`,
    reverse: `POST /document-groups/${groupId}/reverse`, note: `POST /document-groups/${groupId}/payment-date-correction`,
  };
  const GROUP_WRITES: Row[] = [
    ...CRITICAL.filter(([action]) => action === GROUP).map(([, input]) => input),
    { operation: "remove", group_id: groupId, entry_id: e(1) },
  ];
  /** The handler's result of a write whose answer is replaced. */
  const answered = async (action: K14ActionId, input: Row, route: string, change: (answer: Row) => JsonValue) => {
    const right = service();
    await run(right.client, action, input);
    const sent = right.writes()[0]!;
    // What the small service answers to exactly this request.
    const answer = await service().client.request<JsonValue>(sent);
    const world = service();
    world.overrides.set(route, () => change(structuredClone(answer) as Row));
    return executeK14Operation(action, String(input.operation), { club_id: clubId, ...input }, context(), world.client);
  };

  test("1: an answer on another account is withheld for every write of a group", async () => {
    for (const input of GROUP_WRITES) {
      const op = String(input.operation);
      expect(await answered(GROUP, input, ROUTE[op]!, (answer) => ({ ...answer, money_account_id: otherAccountId })), op).toEqual({ answer_withheld: true });
      expect(await answered(GROUP, input, ROUTE[op]!, (answer) => ({ ...answer, money_account_id: null })), op).toEqual({ answer_withheld: true });
      // The right answer passes.
      expect(await answered(GROUP, input, ROUTE[op]!, (answer) => answer), op).toHaveProperty("group_id");
    }
  });

  test("2: the members of the answer are exactly the requested ones, each once", async () => {
    const create: Row = { operation: "create", money_account_id: accountId, payment_date: "2027-01-05", entry_ids: [e(3), e(4)] };
    // Once with a member missing, once with all of them and one twice.
    for (const entries of [[e(3), e(3)], [e(3), e(4), e(4)]]) expect(await answered(GROUP, create, ROUTE.create!, (answer) => ({ ...answer, entries })), entries.join()).toEqual({ answer_withheld: true });
    const replace: Row = { operation: "replace", group_id: groupId, entry_ids: [e(1), e(3)], confirm_payment_date: true };
    expect(await answered(GROUP, replace, ROUTE.replace!, (answer) => ({ ...answer, entries: [e(1), e(1)] }))).toEqual({ answer_withheld: true });
    const add: Row = { operation: "add", group_id: groupId, entry_ids: [e(3)], confirm_payment_date: true };
    expect(await answered(GROUP, add, ROUTE.add!, (answer) => ({ ...answer, entries: [e(1), e(2)] }))).toEqual({ answer_withheld: true });
  });

  test("3: an unchanged state is no success of any write", async () => {
    for (const input of GROUP_WRITES) {
      const op = String(input.operation);
      if (op === "create") continue;
      const unchanged = op === "reverse" ? group({ id: reversalGroupId, reversal_group_of: groupId }, [11]) : group();
      expect(await answered(GROUP, input, ROUTE[op]!, () => unchanged), op).toEqual({ answer_withheld: true });
    }
    const set: Row = { operation: "set", entry_id: e(3), payment_date: "2026-12-31" };
    const note: Row = { operation: "note", entry_id: e(3), kind: "DAY", payment_date: "2027-01-05", reason: "Kontoauszug" };
    const setRoute = `PUT /entries/${e(3)}/payment-date`;
    const noteRoute = `POST /entries/${e(3)}/payment-date-correction`;
    expect(await answered(DAY, set, setRoute, () => entry(3))).toEqual({ answer_withheld: true });
    expect(await answered(DAY, set, setRoute, (answer) => ({ ...answer, payment_date: "2026-12-29" }))).toEqual({ answer_withheld: true });
    expect(await answered(DAY, set, setRoute, (answer) => ({ ...answer, payment_date_unconfirmed: true }))).toEqual({ answer_withheld: true });
    // A withdrawal leaves no day.
    const withdrawn = service();
    withdrawn.entries.set(e(3), entry(3, { payment_date_correction: head() }));
    const withdrawal = { club_id: clubId, operation: "note", entry_id: e(3), kind: "WITHDRAWAL", reason: "Rücknahme", supersedes_id: headId };
    expect(await executeK14Operation(DAY, "note", withdrawal, context(), withdrawn.client)).toHaveProperty("head.chain_no", 2);
    withdrawn.overrides.set(noteRoute, () => entry(3, { payment_date_correction: head({ id: noteId, kind: "WITHDRAWAL", chain_no: 2, supersedes_id: headId, payment_date: "2027-01-05" }) }));
    expect(await executeK14Operation(DAY, "note", withdrawal, context(), withdrawn.client)).toEqual({ answer_withheld: true });
    expect(await answered(DAY, note, noteRoute, () => entry(3))).toEqual({ answer_withheld: true });
    for (const other of [{ kind: "CLARIFICATION" }, { payment_date: "2027-01-07" }, { chain_no: 0 }, { chain_no: 2 }, { supersedes_id: headId }] as Row[]) {
      expect(await answered(DAY, note, noteRoute, (answer) => ({ ...answer, payment_date_correction: { ...(answer.payment_date_correction as Row), ...other } })), JSON.stringify(other)).toEqual({ answer_withheld: true });
    }
    expect(await answered(DAY, note, noteRoute, (answer) => answer)).toHaveProperty("head.id", noteId);
    // The head the entry carried before is no new link.
    const world = service();
    world.entries.set(e(3), entry(3, { payment_date_correction: head() }));
    world.overrides.set(noteRoute, () => entry(3, { payment_date_correction: head({ payment_date: "2027-01-05", supersedes_id: headId }) }));
    expect(await executeK14Operation(DAY, "note", { club_id: clubId, ...note, supersedes_id: headId }, context(), world.client)).toEqual({ answer_withheld: true });
  });

  test("ece91862, 1–3: the answer shows the whole group the operation leaves", async () => {
    const of = (op: string) => GROUP_WRITES.find((input) => input.operation === op)!;
    const cases: [string, (answer: Row) => JsonValue][] = [
      // The reversal repeats the entries or the sum of the reversed group, or is not fixed.
      ["reverse", (answer) => ({ ...answer, entries: [e(1), e(2)] })],
      ["reverse", (answer) => ({ ...answer, payment_cents: -3000 })],
      ["reverse", (answer) => ({ ...answer, fixed: false })],
      // A member vanished, an unread one stands there.
      ["add", (answer) => ({ ...answer, entries: [e(1), e(3)] })],
      ["add", (answer) => ({ ...answer, entries: [e(1), e(2), e(3), e(9)] })],
      ["remove", (answer) => ({ ...answer, entries: [e(9)] })],
      ["approve", (answer) => ({ ...answer, entries: [e(1), e(2), e(9)] })],
      ["note", (answer) => ({ ...answer, entries: [e(1)] })],
      ["dissolve", (answer) => ({ ...answer, former_entries: [e(1), e(9)] })],
      ["dissolve", (answer) => ({ ...answer, former_entries: null })],
      // Another day or sum than asked.
      ["note", (answer) => ({ ...answer, effective_payment_date: "2026-12-31" })],
      ["create", (answer) => ({ ...answer, payment_date: "2026-12-30" })],
    ];
    for (const [op, change] of cases) expect(await answered(GROUP, of(op), ROUTE[op]!, change), `${op} ${JSON.stringify(change({}))}`).toEqual({ answer_withheld: true });
    const summed: Row = { ...of("create"), group_total_cents: -7000 };
    expect(await answered(GROUP, summed, ROUTE.create!, (answer) => ({ ...answer, group_total_cents: null }))).toEqual({ answer_withheld: true });
    expect(await answered(GROUP, summed, ROUTE.create!, (answer) => ({ ...answer, group_total_cents: -7000 }))).toHaveProperty("group_total_cents", -7000);
  });

  test("ece91862, 6: joining over the turn of the year is announced as the refusal it is", async () => {
    const world = service();
    world.groups.set(groupId, group({ payment_date: "2027-01-05", effective_payment_date: "2027-01-05" }));
    for (const input of [
      { operation: "create", money_account_id: accountId, payment_date: "2027-01-05", entry_ids: [e(3)] } as Row,
      { operation: "add", group_id: groupId, entry_ids: [e(3)], confirm_payment_date: true },
      { operation: "replace", group_id: groupId, entry_ids: [e(1), e(3)], confirm_payment_date: true },
    ]) {
      const shown = await preview(world, GROUP, input);
      expect(shown.safe_summary, String(input.operation)).toContain("für Nr. 103 in einem anderen Jahr; der Dienst lehnt ab (payment_date_crosses_year)");
      expect(shown.safe_summary, String(input.operation)).not.toContain("ENTERED");
    }
  });

  test("4: the fingerprint belongs to the effect of a key: a stored result never answers another state", async () => {
    const world = service();
    const effects: JsonValue[] = [];
    const recordEffect = { async execute(request: { input: JsonValue }, mutation: () => Promise<JsonValue>) { effects.push(structuredClone(request.input)); return mutation(); } };
    const finance = toolSet(world.client, confirmAll, recordEffect);
    const input = { club_id: clubId, operation: "set", entry_id: e(3), payment_date: "2026-12-31" };
    await finance.execute({ action_id: DAY, input, context: context(), capability_snapshot: treasurer });
    await finance.execute({ action_id: DAY, input, context: context(), capability_snapshot: treasurer });
    world.entries.set(e(3), entry(3, { payment_date: "2026-12-29", payment_date_origin: "ENTERED" }));
    await finance.execute({ action_id: DAY, input, context: context(), capability_snapshot: treasurer });
    expect((effects[0] as Row).preview_binding).toStartWith("payment_notes:");
    expect(effects[1]).toEqual(effects[0]!);
    expect((effects[2] as Row).preview_binding).not.toBe((effects[0] as Row).preview_binding);
  });

  test("6: without a readable amount or head there is no confirmation", async () => {
    const cases: [string, K14ActionId, Row, Row][] = [
      ["no amount, create", GROUP, { operation: "create", money_account_id: accountId, payment_date: "2027-01-05", entry_ids: [e(3), e(4)] }, { expense_cents: null }],
      ["no amount, set", DAY, { operation: "set", entry_id: e(3), payment_date: "2026-12-31" }, { expense_cents: null }],
      ["head without id", DAY, { operation: "note", entry_id: e(3), payment_date: "2027-01-05", reason: "Kontoauszug" }, { payment_date_correction: head({ id: null }) }],
      ["head without number", DAY, { operation: "note", entry_id: e(3), payment_date: "2027-01-05", reason: "Kontoauszug" }, { payment_date_correction: head({ chain_no: null }) }],
    ];
    for (const [name, action, input, extra] of cases) {
      const world = service();
      world.entries.set(e(3), entry(3, extra));
      expect((await failure(preview(world, action, input))).code, name).toBe("CONFLICT");
      expect(world.writes(), name).toHaveLength(0);
    }
    // Both fields named, one of them zero: the other one is the amount.
    const world = service();
    world.entries.set(e(3), entry(3, { revenue_cents: 0 }));
    expect((await preview(world, DAY, { operation: "set", entry_id: e(3), payment_date: "2026-12-31" })).safe_summary).toContain("Ausgabe 30,00 €");
  });

  test("8: the confirmation view counts the affected entries", async () => {
    const counted = async (world: ReturnType<typeof service>, action_id: K14ActionId, input: Row) => {
      let count: unknown;
      const look = { async confirmOrPreview(request: { affected_count?: number }, mutation: () => Promise<JsonValue>) { count = request.affected_count; return mutation(); } };
      await toolSet(world.client, look).execute({ action_id, input: { club_id: clubId, ...input }, context: context(), capability_snapshot: treasurer });
      return count;
    };
    expect(await counted(service(), DAY, { operation: "set", entry_id: e(3), payment_date: "2026-12-31" })).toBe(1);
    expect(await counted(service(), GROUP, { operation: "dissolve", group_id: groupId, reason: "Grund genug" })).toBe(2);
    expect(await counted(service(), GROUP, { operation: "add", group_id: groupId, entry_ids: [e(3)], confirm_payment_date: true })).toBe(1);
    // One joins (3), one leaves (2).
    expect(await counted(service(), GROUP, { operation: "replace", group_id: groupId, entry_ids: [e(1), e(3)], confirm_payment_date: true })).toBe(2);
    const half = service();
    half.entries.set(e(1), entry(1, { document_group_id: groupId, locked_at: "2026-12-31T00:00:00Z" }));
    expect(await counted(half, GROUP, { operation: "approve", group_id: groupId })).toBe(1);
    const pair = service();
    pair.entries.set(e(3), entry(3, { reversed_by_entry_id: e(4) }));
    pair.entries.set(e(4), entry(4, { reversal_of_entry_id: e(3) }));
    expect(await counted(pair, DAY, { operation: "note", entry_id: e(3), kind: "CLARIFICATION", reason: "Klarstellung" })).toBe(2);
  });

  test("11: only an unconfirmed day takes over the day of the group, and only with confirm_payment_date", async () => {
    const world = service();
    world.entries.set(e(4), entry(4, { payment_date: "2026-12-31", payment_date_origin: "SOURCE", payment_date_unconfirmed: false }));
    const both = await preview(world, GROUP, { operation: "add", group_id: groupId, entry_ids: [e(3), e(4)], confirm_payment_date: true });
    expect(both.safe_summary).toContain("Mit unbestätigtem Zahlungstag (Nr. 103): Der Tag der Gruppe wird übernommen, die Herkunft wird ENTERED");
    expect(both.safe_summary).toContain("Ein bestätigter Tag bleibt mit seiner Herkunft");
    const refused = await preview(world, GROUP, { operation: "add", group_id: groupId, entry_ids: [e(3)] });
    expect(refused.safe_summary).toContain("Ohne confirm_payment_date lehnt der Dienst ab");
    expect(refused.safe_summary).not.toContain("ENTERED");
    const stated = await preview(world, GROUP, { operation: "add", group_id: groupId, entry_ids: [e(4)] });
    expect(stated.safe_summary).not.toContain("ENTERED");
    expect(stated.safe_summary).not.toContain("confirm_payment_date");
    expect(stated.effects).toContainEqual(expect.objectContaining({ type: "document_group_change", origin_becomes_entered: false }));
  });

  test("12: an id in capitals names the same record, also twice in entry_ids", async () => {
    const world = service();
    expect((await run(world.client, DAY, { operation: "show", entry_id: e(3).toUpperCase() })).result).toMatchObject({ entry_id: e(3) });
    expect(world.calls[0]!.path).toBe(`/entries/${e(3)}`);
    expect((await run(world.client, GROUP, { operation: "create", money_account_id: accountId.toUpperCase(), payment_date: "2027-01-05", entry_ids: [e(3).toUpperCase(), e(4)] })).result).toMatchObject({ group_id: newGroupId });
    expect(K14_ACTION_SCHEMAS[GROUP].input.safeParse({ club_id: clubId, operation: "add", group_id: groupId, entry_ids: [e(3), e(3).toUpperCase()] }).success).toBe(false);
  });
});
