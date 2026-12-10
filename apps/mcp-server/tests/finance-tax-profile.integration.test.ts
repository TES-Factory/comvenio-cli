// steuerprofil v1 § 7 through the real HTTP server and the domain runtime (second reading
// c13a79a9): the confirmation view of recalculate shows the business preview (finding 3),
// and tax number and VAT id stay masked in the answer, its text and the replay store of
// `set` (finding 2).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import {
  ExactProviderHintResolver,
  McpHttpServer,
  NullTelemetrySink,
  type AuthenticatedConnectorPrincipal,
  type McpRuntimeOptions,
} from "../src/http/index.ts";
import { createRuntimeAccessPolicy, createRuntimeServer } from "../src/runtime-tools.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { domainToolName } from "../src/domain-runtime.ts";
import { formatCliError, toPublicError } from "../../../src/errors.ts";
import { ConnectorClientError } from "../../../src/mcp/client.ts";

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "77777777-7777-4777-8777-777777777777";
// Test identifiers, not real ones.
const STORED_NUMBER = "999/999/90001";
const NEW_NUMBER = "999/999/90002";
const VAT_ID = "DE999999001";
const tool = domainToolName("cai.finance.42.tax_profile");

/** Records every call of the state store with its arguments. */
class RecordingStateStore extends InMemoryDomainStateStore {
  readonly calls: { method: string; args: string }[] = [];
  #record(method: string, args: unknown[]) { this.calls.push({ method, args: JSON.stringify(args) }); }
  override async putConfirmation(...args: Parameters<InMemoryDomainStateStore["putConfirmation"]>) { this.#record("putConfirmation", args); return super.putConfirmation(...args); }
  override async acquireWrite(...args: Parameters<InMemoryDomainStateStore["acquireWrite"]>) { this.#record("acquireWrite", args); return super.acquireWrite(...args); }
  /** Lets the next completeWrite fail once, as a store outage after the write. */
  failNextComplete = false;
  override async completeWrite(...args: Parameters<InMemoryDomainStateStore["completeWrite"]>) {
    this.#record("completeWrite", args);
    if (this.failNextComplete) { this.failNextComplete = false; throw new Error("store down"); }
    return super.completeWrite(...args);
  }
}

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    client_id: "https://provider.example/client.json",
    provider: null,
    club_id: clubId,
    scopes: ["club.read", "finance.read", "finance.write"],
    expires_at_epoch_seconds: Math.floor(Date.now() / 1_000) + 900,
    backend_actor_token: "backend-actor-token",
  };
}

function capability(): CapabilitySnapshot {
  const now = new Date();
  return {
    subject_id: subjectId,
    member_id: "99999999-9999-4999-8999-999999999999",
    club_id: clubId,
    department_ids: [],
    permissions: { manage_finances: true },
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

const profile = (year: number, extra: Record<string, JsonValue> = {}) => ({
  club_id: clubId, year, legal_form: "EV", nonprofit: true, vat_regime: "REGULAR", small_business_opt_out_since: null,
  input_tax: "PARTIAL", input_tax_share_bp: 2500, filing_period: "QUARTER", profit_method: "EUER",
  tax_number: STORED_NUMBER, vat_id: VAT_ID, stored: true, source_year: year, warnings: [],
  updated_at: "2026-12-06T10:00:00Z", updated_by: subjectId, ...extra,
});

// steuerprofil v2 § 3.4/3.6: every answer of a year carries its mark in ETag, and
// `{"preview": true}` is the free preview of the service (writes nothing), counted at that mark.
const previews: { path: string }[] = [];
// Review d3ed9f2a, 6: the shown scope for 0, 1,000,000 and 1,000,001 changes.
const COUNTED: Record<number, number> = { 2050: 0, 2051: 1_000_000, 2052: 1_000_001 };
async function withTaxMark(request: Request, answer: (request: Request) => Promise<Response>): Promise<Response> {
  const url = new URL(request.url);
  const year = /\/tax-profiles\/(\d{4})/u.exec(url.pathname)?.[1];
  if (!year) return answer(request);
  const mark = `t${year}-p1-snone-r0-f0`;
  if (request.method === "POST" && url.pathname.endsWith("/recalculate")) {
    const text = await request.clone().text();
    if (text && (JSON.parse(text) as { preview?: unknown }).preview === true) {
      previews.push({ path: url.pathname });
      return Response.json({
        preview_token: `${mark}-d4`, profile_etag: mark, data_revision: 4,
        would_recalculate: COUNTED[Number(year)] ?? 12, unchanged: 3, locked_skipped: 1, cross_year_reversals: 0, sample: [],
      }, { headers: { ETag: `"${mark}"` } });
    }
  }
  const response = await answer(request);
  const headers = new Headers(response.headers);
  headers.set("ETag", `"${mark}"`);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

describe("cai.finance.42.tax_profile through the runtime", () => {
  const upstream: { method: string; path: string; body: string; if_match: string | null }[] = [];
  let api: ReturnType<typeof Bun.serve>;
  let store: RecordingStateStore;
  // The clock of the replay store: moves a reservation past its 24 hours.
  let storeClockOffset = 0;
  let refusedPuts = 0;
  let server: McpHttpServer;
  let baseUrl: string;

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (incoming) => withTaxMark(incoming, async (request: Request) => {
        const url = new URL(request.url);
        const body = await request.text();
        upstream.push({ method: request.method, path: url.pathname, body, if_match: request.headers.get("if-match") });
        if (url.pathname === `/finance/clubs/${clubId}/tax-profiles/2026/recalculate` && request.method === "POST") {
          return Response.json({ recalculated: 12, unchanged: 3, locked_skipped: 1 });
        }
        if (url.pathname === `/finance/clubs/${clubId}/tax-profiles/2027` && request.method === "GET") {
          return Response.json(profile(2027, { stored: false, source_year: 2026 }));
        }
        if (url.pathname === `/finance/clubs/${clubId}/tax-profiles/2026` && request.method === "GET") return Response.json(profile(2026));
        const counted = /\/tax-profiles\/(205\d)$/u.exec(url.pathname)?.[1];
        if (counted && Number(counted) in COUNTED && request.method === "GET") return Response.json(profile(Number(counted)));
        // The profile of 2028 cannot be read (third reading 6); 2025 answers a set with free text in warnings (5).
        if (url.pathname === `/finance/clubs/${clubId}/tax-profiles/2028`) return Response.json({ detail: "down" }, { status: 503 });
        if (url.pathname === `/finance/clubs/${clubId}/tax-profiles/2025` && request.method === "GET") return Response.json(profile(2025));
        // 2023: a PUT that answers 200 with broken JSON; 2022: 200 with another club (fifth reading 2).
        if (url.pathname.endsWith("/tax-profiles/2023") && request.method === "GET") return Response.json(profile(2023));
        if (url.pathname.endsWith("/tax-profiles/2023") && request.method === "PUT") return new Response("{kaputt", { status: 200, headers: { "content-type": "application/json" } });
        if (url.pathname.endsWith("/tax-profiles/2022") && request.method === "GET") return Response.json(profile(2022));
        if (url.pathname.endsWith("/tax-profiles/2022") && request.method === "PUT") return Response.json(profile(2022, { club_id: "11111111-1111-4111-8111-111111111111" }));
        // 2020: a normal PUT whose result the store fails to keep (sixth reading 1).
        if (url.pathname.endsWith("/tax-profiles/2020") && request.method === "GET") return Response.json(profile(2020));
        if (url.pathname.endsWith("/tax-profiles/2020") && request.method === "PUT") return Response.json(profile(2020, JSON.parse(body) as Record<string, JsonValue>));
        // 2019 answers the PUT with 303 to a 404, 2018 with 307 to a second PUT (sixth reading 2).
        if (url.pathname.endsWith("/tax-profiles/2019") && request.method === "GET") return Response.json(profile(2019));
        if (url.pathname.endsWith("/tax-profiles/2019") && request.method === "PUT") return new Response(null, { status: 303, headers: { location: `${url.origin}/finance/clubs/${clubId}/moved/2019` } });
        if (url.pathname.endsWith("/tax-profiles/2018") && request.method === "GET") return Response.json(profile(2018));
        if (url.pathname.endsWith("/tax-profiles/2018") && request.method === "PUT") return new Response(null, { status: 307, headers: { location: `${url.origin}/finance/clubs/${clubId}/moved/2018` } });
        if (url.pathname.endsWith("/moved/2018") && request.method === "PUT") return Response.json(profile(2018, JSON.parse(body) as Record<string, JsonValue>));
        // 2017 refuses the first PUT with 405, then stores it (review 1edc32a6, finding 4).
        if (url.pathname.endsWith("/tax-profiles/2017") && request.method === "GET") return Response.json(profile(2017));
        if (url.pathname.endsWith("/tax-profiles/2017") && request.method === "PUT") {
          if (refusedPuts++ === 0) return Response.json({ detail: "Method Not Allowed" }, { status: 405 });
          return Response.json(profile(2017, JSON.parse(body) as Record<string, JsonValue>));
        }
        // 2021: the stored number is a mask — the set stops before the PUT (fifth reading 3).
        if (url.pathname.endsWith("/tax-profiles/2021") && request.method === "GET") return Response.json(profile(2021, { tax_number: "...0001" }));
        // 2024 answers a set with free text in updated_at (fourth reading 4).
        if (url.pathname === `/finance/clubs/${clubId}/tax-profiles/2024` && request.method === "GET") return Response.json(profile(2024));
        if (url.pathname === `/finance/clubs/${clubId}/tax-profiles/2024` && request.method === "PUT") {
          return Response.json(profile(2024, { ...(JSON.parse(body) as Record<string, JsonValue>), updated_at: "interner Vermerk" }));
        }
        if (url.pathname === `/finance/clubs/${clubId}/tax-profiles/2025` && request.method === "PUT") {
          return Response.json(profile(2025, { ...(JSON.parse(body) as Record<string, JsonValue>), warnings: ["Freitext mit Leerzeichen"] }));
        }
        if (url.pathname === `/finance/clubs/${clubId}/tax-profiles/2026` && request.method === "PUT") {
          // A v2 answer carries more than v1 knows: a note and an amount (second reading 9).
          return Response.json(profile(2026, { ...(JSON.parse(body) as Record<string, JsonValue>), profit_method_note: "Freitext zur Berechtigung", outside_hub_revenue_cents: 123456 }));
        }
        return Response.json({ detail: "unexpected" }, { status: 404 });
      }),
    });
    store = new RecordingStateStore(() => Date.now() + storeClockOffset);
    const options: McpRuntimeOptions = {
      environment: "development",
      public_origin: "https://mcpdev.comvenio.app",
      edge_shared_secret: null,
      allowed_hosts: ["127.0.0.1"],
      allowed_origins: [],
      authenticator: { async authenticate() { return principal(); } },
      cli_authenticator: { async authenticate() { return principal(); } },
      cli_resource: "https://mcpdev.comvenio.app/cli",
      // On DEV a confirmation runs only against the fixed DEV upstreams (dev-personas-kennwort v1 § 2.3).
      upstreams: { api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth" },
      provider_resolver: new ExactProviderHintResolver(),
      capability_resolver: { async resolve() { return capability(); } },
      access_policy: createRuntimeAccessPolicy("development", "full_connector_v1"),
      server_factory: (requestContext) => createRuntimeServer({
        domain_state_store: store,
        environment: "development",
        api_base_url: `http://127.0.0.1:${api.port}`,
        public_origin: "https://mcpdev.comvenio.app",
        context: requestContext,
        club_agent_capabilities: [],
        release_scope: "full_connector_v1",
      }),
      readiness_dependencies: [
        { name: "catalog", required: true, async check() { return true; } },
        { name: "auth", required: true, async check() { return true; } },
      ],
      telemetry: new NullTelemetrySink(),
    };
    server = new McpHttpServer(options);
    const address = await server.listen(0, "127.0.0.1");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    try {
      if (server) await server.drain();
    } finally {
      await store?.close();
      await api?.stop(true);
    }
  });

  async function call(input: Record<string, JsonValue>, idempotencyKey?: string) {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: { input, ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}) } } }),
    });
    return { status: response.status, text: await response.text() };
  }

  test("the confirmation view of recalculate names year, source, regime, input tax and the locked entries", async () => {
    const answer = await call({ operation: "recalculate", year: 2027 }, "12345678-1234-4234-8234-123456789012");
    expect(answer.status).toBe(200);
    const body = JSON.parse(answer.text) as { result: { isError?: boolean; structuredContent: { widget: string; data: { preview: { safe_summary: string; impact: Record<string, JsonValue> } } } } };
    expect(body.result.isError).not.toBe(true);
    expect(body.result.structuredContent.widget).toBe("confirmation");
    const summary = body.result.structuredContent.data.preview.safe_summary;
    for (const part of ["2027", "von 2026 (für 2027 übernommen)", "Regelbesteuerung", "anteilig 25,00 %", "Gesperrte Buchungen werden übersprungen"]) expect(summary).toContain(part);
    expect(answer.text).not.toContain(STORED_NUMBER);
    // steuerprofil v2 § 3.6/3.7: the service counted beforehand — the exact number, no fixed "1".
    expect(body.result.structuredContent.data.preview.impact).toMatchObject({ updates: 12, affected_total: 12 });
    expect(body.result.structuredContent.data.preview.impact).not.toHaveProperty("affected_known");
    expect(body.result.structuredContent.data.preview.impact.summary).toContain("12 Datensätze werden geändert");
    expect(summary).toContain("Neu berechnet werden 12 Buchungen");
    // Only the free preview of the service before the confirmation, no write.
    expect(previews.map((entry) => entry.path)).toEqual([`/finance/clubs/${clubId}/tax-profiles/2027/recalculate`]);
    expect(upstream.filter((entry) => entry.method === "POST")).toHaveLength(0);
  });

  test("review d3ed9f2a, 6: the confirmation shows the exact counted scope, also above one million", async () => {
    for (const [year, count] of Object.entries(COUNTED)) {
      const answer = await call({ operation: "recalculate", year: Number(year) }, `1234567${year.slice(-1)}-1234-4234-8234-12345678${year}`);
      const body = JSON.parse(answer.text) as { result: { structuredContent: { widget: string; data: { preview: { impact: Record<string, JsonValue> } } } } };
      expect(body.result.structuredContent.widget).toBe("confirmation");
      expect(body.result.structuredContent.data.preview.impact).toMatchObject({ updates: count, affected_total: count });
      expect(String(body.result.structuredContent.data.preview.impact.summary)).toContain(`${count} Datensätze werden geändert`);
    }
  });

  test("a preview whose read fails is a failed read, not an unknown outcome — and nothing is posted (third reading 6)", async () => {
    const answer = await call({ operation: "recalculate", year: 2028 }, "32345678-1234-4234-8234-123456789012");
    const body = JSON.parse(answer.text) as { result: { isError?: boolean; structuredContent: Record<string, JsonValue> } };
    expect(body.result.isError).toBe(true);
    expect(body.result.structuredContent.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(upstream.filter((entry) => entry.method === "POST")).toHaveLength(0);
  });

  test("a set answer outside the contract never reaches the replay store, and the key keeps the write (third and fourth reading)", async () => {
    for (const [year, text] of [[2025, "Freitext"], [2024, "interner Vermerk"], [2023, "kaputt"], [2022, "11111111-1111-4111-8111-111111111111"]] as const) {
      const key = `4234567${year - 2020}-1234-4234-8234-123456789012`;
      const input = {
        operation: "set", year, legal_form: "EV", nonprofit: true, vat_regime: "REGULAR", input_tax: "PARTIAL",
        input_tax_share_bp: 2500, filing_period: "MONTH", profit_method: "EUER",
      };
      const before = store.calls.length;
      const first = await call(input, key);
      // The same key again: the write already ran, so no second PUT — the same refusal instead.
      const again = await call(input, key);
      for (const answer of [first, again]) {
        const body = JSON.parse(answer.text) as { result: { isError?: boolean; structuredContent: Record<string, JsonValue> } };
        expect(body.result.isError).toBe(true);
        expect(body.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
        expect(answer.text).not.toContain(text);
      }
      expect(upstream.filter((entry) => entry.method === "PUT" && entry.path.endsWith(`/${year}`))).toHaveLength(1);
      expect(JSON.stringify(store.calls.slice(before))).not.toContain(text);
    }
  });

  test("a set that stops before the PUT says nothing was written: a conflict with its code, no PUT (fifth reading 3)", async () => {
    const answer = await call({
      operation: "set", year: 2021, legal_form: "EV", nonprofit: true, vat_regime: "REGULAR", input_tax: "PARTIAL",
      input_tax_share_bp: 2500, filing_period: "MONTH", profit_method: "EUER",
    }, "52345678-1234-4234-8234-123456789012");
    const body = JSON.parse(answer.text) as { result: { isError?: boolean; structuredContent: Record<string, JsonValue>; content: { type: string; text: string }[] } };
    expect(body.result.isError).toBe(true);
    expect(body.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: "tax_profile_stored_invalid" });
    // The public answer says it in words, not only by the code (sixth reading 3) — in the
    // structured message and, checked on its own, in the text content (review 1edc32a6, 3).
    expect(String(body.result.structuredContent.message)).toContain("Es wurde nichts geschrieben.");
    const text = body.result.content.filter((part) => part.type === "text").map((part) => part.text).join(" ");
    expect(text).toContain("Es wurde nichts geschrieben.");
    // The CLI reads code and detail of this answer: terminal text and --json say it too.
    const rendered = toPublicError(new ConnectorClientError("x", body.result.structuredContent), { lang: "de" });
    expect(formatCliError(rendered)).toContain("Es wurde nichts geschrieben.");
    expect(JSON.stringify(rendered)).toContain("Es wurde nichts geschrieben.");
    expect(upstream.filter((entry) => entry.method === "PUT" && entry.path.endsWith("/2021"))).toHaveLength(0);
  });

  const setYear = (year: number) => ({
    operation: "set", year, legal_form: "EV", nonprofit: true, vat_regime: "REGULAR", input_tax: "PARTIAL",
    input_tax_share_bp: 2500, filing_period: "MONTH", profit_method: "EUER",
  });
  const puts = (year: number) => upstream.filter((entry) => entry.method === "PUT" && entry.path.endsWith(`/${year}`)).length;

  test("a store that fails to keep the result after the PUT keeps the reservation — the same key never writes twice (sixth reading 1)", async () => {
    store.failNextComplete = true;
    const key = "62345678-1234-4234-8234-123456789012";
    const first = await call(setYear(2020), key);
    // The PUT ran: the first answer is an unknown outcome that names the lock, not UNKNOWN_ERROR
    // (review 1edc32a6, finding 2).
    const failed = JSON.parse(first.text) as { result: { isError?: boolean; structuredContent: Record<string, JsonValue>; content: { text: string }[] } };
    expect(failed.result.isError).toBe(true);
    expect(failed.result.structuredContent).toMatchObject({ code: "OUTCOME_UNKNOWN", detail: "write_result_not_stored" });
    expect(String(failed.result.structuredContent.message)).toContain("24 Stunden");
    expect(failed.result.content.map((part) => part.text).join(" ")).toContain("24 Stunden");
    const again = await call(setYear(2020), key);
    const body = JSON.parse(again.text) as { result: { isError?: boolean; structuredContent: Record<string, JsonValue> } };
    expect(body.result.isError).toBe(true);
    expect(body.result.structuredContent.code).toBe("CONFLICT");
    expect(puts(2020)).toBe(1);
    // Just before the 24 hours from the reservation end, the key still holds; after them it writes again.
    storeClockOffset = 24 * 60 * 60 * 1_000 - 60_000;
    try {
      const late = JSON.parse((await call(setYear(2020), key)).text) as { result: { isError?: boolean; structuredContent: Record<string, JsonValue> } };
      expect(late.result.structuredContent.code).toBe("CONFLICT");
      expect(puts(2020)).toBe(1);
      storeClockOffset = 24 * 60 * 60 * 1_000 + 1;
      const expired = JSON.parse((await call(setYear(2020), key)).text) as { result: { isError?: boolean } };
      expect(expired.result.isError).not.toBe(true);
      expect(puts(2020)).toBe(2);
    } finally {
      storeClockOffset = 0;
    }
  });

  test("a 405 shows nothing was written: it frees the key, and the same key writes once (review 1edc32a6, finding 4)", async () => {
    const key = "92345678-1234-4234-8234-123456789012";
    const refused = JSON.parse((await call(setYear(2017), key)).text) as { result: { isError?: boolean; structuredContent: Record<string, JsonValue> } };
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent.code).toBe("VALIDATION_FAILED");
    const stored = JSON.parse((await call(setYear(2017), key)).text) as { result: { isError?: boolean; structuredContent: { result: Record<string, JsonValue> } } };
    expect(stored.result.isError).not.toBe(true);
    expect(stored.result.structuredContent.result).toMatchObject({ year: 2017, filing_period: "MONTH" });
    expect(puts(2017)).toBe(2);
  });

  test("a redirect after the sent PUT is followed by nothing: unknown outcome, key kept, one PUT (sixth reading 2)", async () => {
    for (const [year, key] of [[2019, "72345678-1234-4234-8234-123456789012"], [2018, "82345678-1234-4234-8234-123456789012"]] as const) {
      for (let round = 0; round < 2; round++) {
        const answer = await call(setYear(year), key);
        const body = JSON.parse(answer.text) as { result: { isError?: boolean; structuredContent: Record<string, JsonValue> } };
        expect(body.result.isError).toBe(true);
        expect(body.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
      }
      expect(puts(year)).toBe(1);
      expect(upstream.filter((entry) => entry.path.includes("/moved/"))).toHaveLength(0);
    }
  });

  test("set sends the full numbers to the service only — answer, text and replay store see them masked", async () => {
    const key = "22345678-1234-4234-8234-123456789012";
    const input = {
      operation: "set", year: 2026, legal_form: "EV", nonprofit: true, vat_regime: "REGULAR", input_tax: "PARTIAL",
      input_tax_share_bp: 2500, filing_period: "MONTH", profit_method: "EUER", tax_number: NEW_NUMBER,
    };
    const before = store.calls.length;
    const first = await call(input, key);
    const body = JSON.parse(first.text) as { result: { isError?: boolean; structuredContent: { result: Record<string, JsonValue> } } };
    expect(body.result.isError).not.toBe(true);
    expect(body.result.structuredContent.result).toMatchObject({ tax_number: "...0002", vat_id: "...9001", kept_from_stored: ["vat_id"] });
    const sent = upstream.filter((entry) => entry.method === "PUT").at(-1)!;
    // steuerprofil v2 § 3.7: conditional on the mark of its own read, through the real client.
    expect(sent.if_match).toBe("\"t2026-p1-snone-r0-f0\"");
    expect(JSON.parse(sent.body)).toMatchObject({ tax_number: NEW_NUMBER, vat_id: VAT_ID, filing_period: "MONTH" });
    const replay = await call(input, key);
    expect(upstream.filter((entry) => entry.method === "PUT" && entry.path.endsWith("/2026"))).toHaveLength(1);
    for (const text of [first.text, replay.text, JSON.stringify(store.calls.slice(before).filter((entry) => entry.method === "completeWrite"))]) {
      expect(text).not.toContain(NEW_NUMBER);
      expect(text).not.toContain(STORED_NUMBER);
      expect(text).not.toContain(VAT_ID);
      expect(text).not.toContain("Freitext");
      expect(text).not.toContain("123456");
    }
    expect(store.calls.slice(before).some((entry) => entry.method === "completeWrite")).toBe(true);
  });

  test("steuerprofil v2 § 3.7: the confirmed recalculation posts the token of the preview it showed", async () => {
    const preview = await call({ operation: "recalculate", year: 2026 }, "92345678-1234-4234-8234-123456789012");
    const shown = JSON.parse(preview.text) as { result: { _meta?: Record<string, JsonValue> } };
    const confirmation = shown.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "action_confirm", arguments: confirmation } }),
    });
    const done = JSON.parse(await response.text()) as { result: { isError?: boolean; structuredContent: Record<string, JsonValue> } };
    expect(done.result.isError).not.toBe(true);
    const posted = upstream.filter((entry) => entry.method === "POST" && entry.path.endsWith("/2026/recalculate"));
    expect(posted.map((entry) => JSON.parse(entry.body) as JsonValue)).toEqual([{ preview_token: "t2026-p1-snone-r0-f0-d4" }]);
  });
});
