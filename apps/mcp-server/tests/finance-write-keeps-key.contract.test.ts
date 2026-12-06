import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FinanceConfirmationPolicy, createK14ToolSet } from "../src/tools/finance/index.ts";

// Review 1edc32a6, finding 1: once the write of recalculate or of a new booking was sent, an
// unknown outcome keeps the idempotency key — a second call with the same key never sends it
// again. The timeout is checked here, with a write safety that keeps the key like the runtime's
// coordinator (store on return, free on throw); the HTTP cases run through the real runtime in
// finance-write-keeps-key.integration.test.ts.

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const actorId = "44444444-4444-4444-8444-444444444444";
// Test identifiers, not real ones.
const positionId = "a1111111-1111-4111-8111-111111111111";
const ENTRY = "cai.finance.16.entry_create" as const;
const PROFILE = "cai.finance.42.tax_profile" as const;

const context = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777",
  surface: "mcp",
  provider: "anthropic",
  subject_id: actorId,
  oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: clubId,
  department_id: null,
  scopes: ["club.read", "finance.read", "finance.write"],
  capability_version: "test-1",
  locale: "de-DE",
  timezone: "Europe/Berlin",
});
const treasurer: CapabilitySnapshot = {
  member_id: actorId,
  subject_id: actorId,
  club_id: clubId,
  department_ids: [],
  permissions: { manage_finances: true },
  sources: [],
  capability_version: "test-1",
  generated_at: "2026-12-06T00:00:00Z",
  observed_at: "2026-12-06T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
};

/** Keeps the key like the runtime: a returned result is replayed, a thrown error frees the key. */
function keyKeepingWrites() {
  const done = new Map<string, JsonValue>();
  return {
    async execute(request: { input: JsonValue }, mutation: () => Promise<JsonValue>): Promise<JsonValue> {
      const key = JSON.stringify(request.input);
      if (done.has(key)) return structuredClone(done.get(key)!);
      const result = await mutation();
      done.set(key, result);
      return result;
    },
  };
}

function timingOut(read: (request: ComvenioApiRequest) => JsonValue) {
  const writes: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      // steuerprofil v2 § 3.4/3.6: every answer of a year carries its mark; the preview of the
      // recalculation writes nothing and is answered, not timed out.
      const year = /\/tax-profiles\/(\d{4})/u.exec(request.path)?.[1];
      if (year) request.on_etag?.(`"t${year}-p1-snone-r0-f0"`);
      if (request.method === "GET") return read(request) as T;
      if (year && (request.body as { preview?: unknown } | undefined)?.preview === true) {
        return { preview_token: `t${year}-p1-snone-r0-f0-d4`, profile_etag: `t${year}-p1-snone-r0-f0`, data_revision: 4, would_recalculate: 1, unchanged: 0, locked_skipped: 0, cross_year_reversals: 0 } as unknown as T;
      }
      writes.push(request);
      throw createConnectorError({ code: "UPSTREAM_TIMEOUT", message: "x", request_id: context().request_id, retryable: false });
    },
  };
  return { writes, client };
}

describe("a timeout after the sent write keeps the key (review 1edc32a6, finding 1)", () => {
  test("entry_create: two calls with the same key send one POST, both report an unknown outcome", async () => {
    const { writes, client } = timingOut(() => ({ id: positionId, club_id: clubId, department_id: null }));
    const finance = createK14ToolSet({ client, write_safety: keyKeepingWrites() });
    const input = { club_id: clubId, position_id: positionId, description: "Hallenmiete", expense_cents: 12_000, booking_date: "2026-03-01" };
    for (let round = 0; round < 2; round++) {
      // UPSTREAM_UNAVAILABLE in the write phase is OUTCOME_UNKNOWN for the customer.
      await expect(finance.execute({ action_id: ENTRY, input, context: context(), capability_snapshot: treasurer }))
        .rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    }
    expect(writes.map((request) => `${request.method} ${request.path}`)).toEqual([`POST /positions/${positionId}/entries`]);
    // The POST of a booking follows no redirect: a 307 would send it a second time.
    expect(writes[0]!.redirect).toBe("manual");
  });

  test("receipt: two calls with the same key send one PUT (Gegenlesen e440dfc4, 3)", async () => {
    const entryId = "b2222222-2222-4222-8222-222222222222";
    const fileId = "c3333333-3333-4333-8333-333333333333";
    const { writes, client } = timingOut(() => ({ id: entryId, club_id: clubId }));
    const finance = createK14ToolSet({ client, write_safety: keyKeepingWrites() });
    const input = { club_id: clubId, operation: "receipt", entry_id: entryId, data: { receipt_file_id: fileId } };
    for (let round = 0; round < 2; round++) {
      await expect(finance.execute({ action_id: "cai.finance.25.entry_correction", input, context: context(), capability_snapshot: treasurer }))
        .rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    }
    expect(writes.map((request) => `${request.method} ${request.path}`)).toEqual([`PUT /entries/${entryId}/receipt`]);
  });

  test("recalculate: two confirmed calls with the same key send one POST", async () => {
    const profile = {
      club_id: clubId, year: 2027, legal_form: "EV", nonprofit: true, vat_regime: "REGULAR", small_business_opt_out_since: null,
      input_tax: "FULL", input_tax_share_bp: null, filing_period: "QUARTER", profit_method: "EUER",
      tax_number: null, vat_id: null, stored: true, source_year: 2027, warnings: [], updated_at: "2026-12-06T10:00:00Z",
    };
    const { writes, client } = timingOut(() => profile);
    const finance = createK14ToolSet({ client, write_safety: keyKeepingWrites(), confirmation: new FinanceConfirmationPolicy() });
    const input = { club_id: clubId, operation: "recalculate", year: 2027 };
    for (let round = 0; round < 2; round++) {
      const first = await finance.execute({ action_id: PROFILE, input, context: context(), capability_snapshot: treasurer });
      const preview = (first.result as { preview: { preview_id: string; confirmation_token: string } }).preview;
      const confirmed = { ...input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } };
      await expect(finance.execute({ action_id: PROFILE, input: confirmed, context: context(), capability_snapshot: treasurer }))
        .rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    }
    expect(writes.map((request) => `${request.method} ${request.path}`)).toEqual([`POST /clubs/${clubId}/tax-profiles/2027/recalculate`]);
    expect(writes[0]!.body).toEqual({ preview_token: "t2027-p1-snone-r0-f0-d4" });
  });
});
