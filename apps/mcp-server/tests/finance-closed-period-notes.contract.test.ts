import { describe, expect, test } from "bun:test";

import { isConnectorError, publicReasonSentence, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { writesNothing } from "../src/domain-runtime.ts";
import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { K14_ACTION_DEFINITIONS, createK14ToolSet } from "../src/tools/finance/index.ts";
import type { K14ActionId } from "../src/tools/finance/types.ts";

// Contract finanz-fluss v1.4 § 3 and § 8 no. 2, party comvenio-cli: route contract, strict input,
// codes and the request the runtime trusts to write nothing. The flow through the runtime is in
// finance-closed-period-notes.integration.test.ts.

const DAY: K14ActionId = "cai.finance.46.payment_date";
const GROUP: K14ActionId = "cai.finance.47.document_group";
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const entryId = "ceeeeeee-eeee-4eee-8eee-000000000001";
const groupId = "cbababab-abab-4bab-8bab-abababababa1";
const planId = "c5555555-5555-4555-8555-555555552022";

const context = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic", subject_id: "44444444-4444-4444-8444-444444444444",
  oauth_grant_id: "88888888-8888-4888-8888-888888888888", club_id: clubId, department_id: null, scopes: ["finance.read", "finance.write"],
  capability_version: "test-1", locale: "de-DE", timezone: "Europe/Berlin",
});
const snapshot: CapabilitySnapshot = {
  member_id: "44444444-4444-4444-8444-444444444444", subject_id: "44444444-4444-4444-8444-444444444444", club_id: clubId, department_ids: [],
  permissions: { manage_finances: true }, sources: [], capability_version: "test-1",
  generated_at: "2026-12-21T00:00:00Z", observed_at: "2026-12-21T00:00:00Z", expires_at: "2099-01-01T00:00:00Z",
};

describe("finanz-fluss v1.4 § 3: route contract, input, codes", () => {
  const routes = (action: K14ActionId) => K14_ACTION_DEFINITIONS[action].operations.note!.backend_routes.map((route) => `${route.method} ${route.normalized_path_template} ${route.purpose}`);

  test("§ 3 no. 1: the note names the check route as a preflight before its write", () => {
    expect(routes(DAY)).toEqual(expect.arrayContaining(["POST /entries/{entry_id}/payment-date-correction/check preflight", "GET /clubs/{club_id}/money-accounts preflight"]));
    expect(routes(DAY).at(-1)).toBe("POST /entries/{entry_id}/payment-date-correction mutation");
    expect(routes(GROUP)).toContain("POST /document-groups/{group_id}/payment-date-correction/check preflight");
    expect(routes(GROUP).at(-1)).toBe("POST /document-groups/{group_id}/payment-date-correction mutation");
    // set needs no check: it never crosses a year (payment_date_crosses_year).
    expect(K14_ACTION_DEFINITIONS[DAY].operations.set!.backend_routes.map((route) => route.normalized_path_template)).not.toContain("/entries/{entry_id}/payment-date-correction/check");
  });

  test("§ 3 no. 3: an input with confirmed_closed_plan_ids is VALIDATION_FAILED, nothing is read", async () => {
    let calls = 0;
    const client: ComvenioApiClient = { timeout_ms: 15_000, async request<T extends JsonValue>(): Promise<T> { calls += 1; return null as T; } };
    const set = createK14ToolSet({ client, write_safety: { async execute(_r: unknown, mutation: () => Promise<JsonValue>) { return mutation(); } } } as never);
    for (const [action, input] of [
      [DAY, { operation: "note", entry_id: entryId, kind: "DAY", payment_date: "2022-12-30", reason: "Kontoauszug", confirmed_closed_plan_ids: [planId] }],
      [GROUP, { operation: "note", group_id: groupId, kind: "DAY", payment_date: "2022-12-30", reason: "Kontoauszug", confirmed_closed_plan_ids: [planId] }],
    ] as const) {
      let error: unknown = null;
      try { await set.execute({ action_id: action, input: input as unknown as JsonValue, context: context(), capability_snapshot: snapshot }); } catch (cause) { error = cause; }
      expect(isConnectorError(error) && error.code).toBe("VALIDATION_FAILED");
    }
    expect(calls).toBe(0);
  });

  test("§ 3 no. 4: both codes pass as reviewed finance codes, each with its fixed sentence", () => {
    expect(FINANCE_DETAIL_CODES.has("closed_period_confirmation_required")).toBe(true);
    expect(FINANCE_DETAIL_CODES.has("closed_period_check_missing")).toBe(true);
    expect(publicReasonSentence("VALIDATION_FAILED", "closed_period_confirmation_required", "de")).toBe("Es wurde nichts geschrieben. Der Stand hat sich seit der Vorschau geändert; bitte die Vorschau neu anfordern.");
    expect(publicReasonSentence("CONFLICT", "closed_period_check_missing", "de")).toContain("kennt die Prüfung auf abgeschlossene Jahre noch nicht");
  });

  test("§ 2 no. 3: only the check route of a note counts as a request that writes nothing", () => {
    const base = { method: "POST" as const, service: "finance" as const, context: context(), body: { kind: "DAY" }, writes_nothing: true as const, redirect: "manual" as const };
    expect(writesNothing({ ...base, path: `/entries/${entryId}/payment-date-correction/check` })).toBe(true);
    expect(writesNothing({ ...base, path: `/document-groups/${groupId}/payment-date-correction/check` })).toBe(true);
    // The note itself, another service, a redirect that is followed or no flag: a write.
    expect(writesNothing({ ...base, path: `/entries/${entryId}/payment-date-correction` })).toBe(false);
    expect(writesNothing({ ...base, service: "event", path: `/entries/${entryId}/payment-date-correction/check` })).toBe(false);
    expect(writesNothing({ ...base, redirect: undefined, path: `/entries/${entryId}/payment-date-correction/check` } as never)).toBe(false);
    expect(writesNothing({ ...base, writes_nothing: undefined, path: `/entries/${entryId}/payment-date-correction/check` } as never)).toBe(false);
  });
});
