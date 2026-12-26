// Review 1edc32a6, findings 1 and 4, through the real HTTP server and the domain runtime: once
// the POST of a new booking or of recalculate was sent, an unknown outcome (a 3xx that is not
// followed, an unreadable answer, an answer of another club, a 5xx) keeps the idempotency key.
// A second call with the same key reports the same unknown outcome and sends nothing — for a
// booking that is the difference between one entry and two. A refusal that shows nothing was
// written (405) frees the key: the same key writes once the cause is gone.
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
import { runHub } from "../../../src/commands/finance-connector.ts";
import { CliConnectorClient, ConnectorClientError } from "../../../src/mcp/client.ts";
import { formatCliError, toPublicError } from "../../../src/errors.ts";

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const subjectId = "d7777777-7777-4777-8777-777777777777";
// Test identifiers, not real ones: one position per answer of the service.
const POSITION = {
  unavailable: "d1000001-0000-4000-8000-000000000001",
  redirect: "d1000001-0000-4000-8000-000000000002",
  unreadable: "d1000001-0000-4000-8000-000000000003",
  foreign: "d1000001-0000-4000-8000-000000000004",
  refusedOnce: "d1000001-0000-4000-8000-000000000005",
} as const;
// The same answers for the booking of cai.finance.25 (the CLI's `finance entry-create`), on
// positions of their own so the POSTs of both actions are counted apart (review 455a784d, 1).
const POSITION_25 = {
  unavailable: "d2500001-0000-4000-8000-000000000001",
  redirect: "d2500001-0000-4000-8000-000000000002",
  unreadable: "d2500001-0000-4000-8000-000000000003",
  foreign: "d2500001-0000-4000-8000-000000000004",
} as const;
// The same answers once more, for `finance run entry entry_create` of the CLI.
const POSITION_RUN = {
  unavailable: "d2600001-0000-4000-8000-000000000001",
  redirect: "d2600001-0000-4000-8000-000000000002",
  unreadable: "d2600001-0000-4000-8000-000000000003",
  foreign: "d2600001-0000-4000-8000-000000000004",
} as const;
const answerOf = (id: string): string | undefined => [POSITION, POSITION_25, POSITION_RUN]
  .flatMap((set) => Object.entries(set)).find(([, value]) => value === id)?.[0];
// One year of recalculate per answer.
const YEAR = { unavailable: 2031, redirect: 2032, unreadable: 2033, foreign: 2034 } as const;
// The confirmed POST refused with 409 tax_profile_needs_v2 (Gegenlesen 9a555bb3, candidate).
const NEEDS_V2_YEAR = 2035;
// Review d3ed9f2a: the renewed preview of the confirmation fails (4), the preview is redirected (2),
// the data revision moves after a run, so the next preview has another token (3).
const PREVIEW = { downOnConfirm: 2041, moved: 2042, tokenMoves: 2043, countsMove: 2044 } as const;
// 7b1dcac0, 1: the counted scope changes after a run while the token stays.
const counted = new Map<number, number>();
const previewCalls = new Map<number, number>();
const dataRevision = new Map<number, number>();
// The receipt PUT (cai.finance.25 receipt, Gegenlesen bed90572, 1): 307, 308 and a refusal.
const RECEIPT = {
  redirect307: "f1000001-0000-4000-8000-000000000001",
  redirect308: "f1000001-0000-4000-8000-000000000002",
  alreadySet: "f1000001-0000-4000-8000-000000000003",
} as const;
const receiptFileId = "c3333333-3333-4333-8333-333333333333";
// steuerprofil v2.9 § 7 (Gegenlesen 96b423bf, 2): a reversal stopped by the clock rule wrote
// nothing; one stopped by an outage may have run.
const REVERSE = {
  clockBehind: "f2000001-0000-4000-8000-000000000001",
  contentDown: "f2000001-0000-4000-8000-000000000002",
} as const;
let clockRefusals = 0;
const entryTool = domainToolName("cai.finance.16.entry_create");
const correctionTool = domainToolName("cai.finance.25.entry_correction");
const profileTool = domainToolName("cai.finance.42.tax_profile");

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "d8888888-8888-4888-8888-888888888888",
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
    member_id: "d9999999-9999-4999-8999-999999999999",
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

const entry = (positionId: string, club = clubId) => ({
  id: "d2222222-2222-4222-8222-222222222222", budget_position_id: positionId, club_id: club, entry_number: 7,
  description: "Hallenmiete", revenue_cents: null, expense_cents: 12_000, booking_date: "2026-03-01",
  receipt_file_id: null, source_type: "MANUAL", created_at: "2026-03-01T09:00:00Z",
});
const profile = (year: number) => ({
  club_id: clubId, year, legal_form: "EV", nonprofit: true, vat_regime: "REGULAR", small_business_opt_out_since: null,
  input_tax: "FULL", input_tax_share_bp: null, filing_period: "QUARTER", profit_method: "EUER",
  tax_number: null, vat_id: null, stored: true, source_year: year, warnings: [], updated_at: "2026-12-06T10:00:00Z",
});

type ToolAnswer = { result: { isError?: boolean; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };

// steuerprofil v2 § 3.4/3.6: every answer of a year carries its mark in ETag, and
// `{"preview": true}` is the free preview of the service (writes nothing), counted at that mark.
const previews: { path: string }[] = [];
async function withTaxMark(request: Request, answer: (request: Request) => Promise<Response>): Promise<Response> {
  const url = new URL(request.url);
  const year = /\/tax-profiles\/(\d{4})/u.exec(url.pathname)?.[1];
  if (!year) return answer(request);
  const mark = `t${year}-p1-snone-r0-f0`;
  if (request.method === "POST" && url.pathname.endsWith("/recalculate")) {
    const text = await request.clone().text();
    if (text && (JSON.parse(text) as { preview?: unknown }).preview === true) {
      previews.push({ path: url.pathname });
      const seen = (previewCalls.get(Number(year)) ?? 0) + 1;
      previewCalls.set(Number(year), seen);
      if (Number(year) === PREVIEW.downOnConfirm && seen > 1) return Response.json({ detail: "down" }, { status: 503 });
      if (Number(year) === PREVIEW.moved) return new Response(null, { status: 307, headers: { location: `${url.origin}/finance/moved/recalculate` } });
      const data = dataRevision.get(Number(year)) ?? 4;
      return Response.json({
        preview_token: `${mark}-d${data}`, profile_etag: mark, data_revision: data,
        would_recalculate: counted.get(Number(year)) ?? 12, unchanged: 3, locked_skipped: 1, cross_year_reversals: 0, sample: [],
      }, { headers: { ETag: `"${mark}"` } });
    }
  }
  const response = await answer(request);
  const headers = new Headers(response.headers);
  headers.set("ETag", `"${mark}"`);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

describe("a sent write keeps its idempotency key (review 1edc32a6, findings 1 and 4)", () => {
  const upstream: { method: string; path: string }[] = [];
  let refusals = 0;
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (incoming) => withTaxMark(incoming, async (request: Request) => {
        const url = new URL(request.url);
        upstream.push({ method: request.method, path: url.pathname });
        const moved = `${url.origin}/finance/moved`;
        const position = url.pathname.match(/^\/finance\/positions\/([0-9a-f-]{36})(\/entries)?$/u);
        if (position && request.method === "GET" && !position[2]) {
          return Response.json({ id: position[1], club_id: clubId, department_id: null, name: "Halle" });
        }
        if (position && request.method === "POST" && position[2]) {
          const id = position[1]!;
          const kind = answerOf(id);
          if (kind === "unavailable") return Response.json({ detail: "down" }, { status: 503 });
          if (kind === "redirect") return new Response(null, { status: 307, headers: { location: `${moved}/entries` } });
          if (kind === "unreadable") return new Response("{kaputt", { status: 201, headers: { "content-type": "application/json" } });
          if (kind === "foreign") return Response.json(entry(id, otherClubId), { status: 201 });
          if (id === POSITION.refusedOnce && refusals++ === 0) return Response.json({ detail: "Method Not Allowed" }, { status: 405 });
          return Response.json(entry(id), { status: 201 });
        }
        const own = url.pathname.match(/^\/finance\/entries\/([0-9a-f-]{36})(\/receipt)?$/u);
        if (own && request.method === "GET" && !own[2]) return Response.json({ ...entry("p1000001-0000-4000-8000-000000000000"), id: own[1] });
        if (own && request.method === "PUT" && own[2]) {
          if (own[1] === RECEIPT.redirect307) return new Response(null, { status: 307, headers: { location: `${moved}/receipt` } });
          if (own[1] === RECEIPT.redirect308) return new Response(null, { status: 308, headers: { location: `${moved}/receipt` } });
          if (own[1] === RECEIPT.alreadySet) {
            return Response.json({ detail: "receipt_already_set: The entry already carries a receipt" }, { status: 409 });
          }
        }
        // finanz-fluss v1.6 § 2.10 no. 5: the check route of the reversal writes nothing; no closed year here.
        if (request.method === "POST" && /^\/finance\/entries\/[0-9a-f-]{36}\/reverse\/check$/u.test(url.pathname)) {
          return Response.json({ confirmation_required: false, closed_plan_ids: [], closed_periods: [], refusals: [], cash_shortfalls: [], tax_note: null });
        }
        const reverse = url.pathname.match(/^\/finance\/entries\/([0-9a-f-]{36})\/reverse$/u);
        if (reverse && request.method === "POST") {
          if (reverse[1] === REVERSE.contentDown) {
            return Response.json({ detail: "content_service_unavailable: The content service did not answer" }, { status: 503 });
          }
          if (reverse[1] === REVERSE.clockBehind && clockRefusals++ === 0) {
            return Response.json({ detail: "recording_clock_behind: The clock of the service lies before a recording this write builds on — nothing was written, send the request again later" }, { status: 503 });
          }
          return Response.json({ ...entry("p1000001-0000-4000-8000-000000000000"), id: "d3333333-3333-4333-8333-333333333333", revenue_cents: 12_000, expense_cents: null }, { status: 201 });
        }
        const tax = url.pathname.match(/^\/finance\/clubs\/[0-9a-f-]{36}\/tax-profiles\/(\d{4})(\/recalculate)?$/u);
        if (tax && request.method === "GET" && !tax[2]) return Response.json(profile(Number(tax[1])));
        if (tax && request.method === "POST" && tax[2]) {
          const year = Number(tax[1]);
          if (year === YEAR.unavailable) return Response.json({ detail: "down" }, { status: 503 });
          if (year === YEAR.redirect) return new Response(null, { status: 307, headers: { location: `${moved}/recalculate` } });
          if (year === YEAR.unreadable) return new Response("{kaputt", { status: 200, headers: { "content-type": "application/json" } });
          if (year === YEAR.foreign) return Response.json({ club_id: otherClubId, recalculated: 1, unchanged: 0, locked_skipped: 0 });
          if (year === NEEDS_V2_YEAR) {
            return Response.json(
              { detail: "tax_profile_needs_v2: The tax profile of 2035 cannot be shown in v1 (regime_changes_in_year) — read and write it over v2" },
              { status: 409 },
            );
          }
          // A run changes entries of the year: the next preview counts at a new data revision.
          if (year === PREVIEW.tokenMoves) dataRevision.set(year, (dataRevision.get(year) ?? 4) + 1);
          if (year === PREVIEW.countsMove) counted.set(year, 13);
          return Response.json({ recalculated: 1, unchanged: 0, locked_skipped: 0 });
        }
        // A followed redirect would land here and write a second time.
        if (url.pathname.startsWith("/finance/moved/")) return Response.json(entry(POSITION.redirect), { status: 201 });
        return Response.json({ detail: "unexpected" }, { status: 404 });
      }),
    });
    store = new InMemoryDomainStateStore();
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

  async function callTool(name: string, arguments_: Record<string, JsonValue>): Promise<ToolAnswer> {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: arguments_ } }),
    });
    expect(response.status).toBe(200);
    return await response.json() as ToolAnswer;
  }

  const posts = (suffix: string) => upstream.filter((row) => row.method === "POST" && row.path.endsWith(suffix)).length;
  const followed = () => upstream.filter((row) => row.path.startsWith("/finance/moved/")).length;
  const booking = (positionId: string) => ({
    position_id: positionId, description: "Hallenmiete", expense_cents: 12_000, booking_date: "2026-03-01",
  });

  for (const [kind, positionId] of Object.entries(POSITION).filter(([kind]) => kind !== "refusedOnce")) {
    test(`entry_create, ${kind}: two calls with the same key report an unknown outcome and send one POST`, async () => {
      const key = `e${positionId.slice(1)}`;
      for (let round = 0; round < 2; round++) {
        const answer = await callTool(entryTool, { input: booking(positionId), idempotency_key: key });
        expect(answer.result.isError).toBe(true);
        expect(answer.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
        expect(JSON.stringify(answer)).not.toContain(otherClubId);
      }
      expect(posts(`/positions/${positionId}/entries`)).toBe(1);
      expect(followed()).toBe(0);
    });
  }

  for (const [kind, positionId] of Object.entries(POSITION_25)) {
    test(`entry_correction entry_create, ${kind}: two calls with the same key report an unknown outcome and send one POST`, async () => {
      const key = `e${positionId.slice(1)}`;
      for (let round = 0; round < 2; round++) {
        const answer = await callTool(correctionTool, {
          input: { operation: "entry_create", position_id: positionId, data: { description: "Hallenmiete", expense_cents: 12_000, booking_date: "2026-03-01" } },
          idempotency_key: key,
        });
        expect(answer.result.isError).toBe(true);
        expect(answer.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
        expect(JSON.stringify(answer)).not.toContain(otherClubId);
      }
      expect(posts(`/positions/${positionId}/entries`)).toBe(1);
      expect(followed()).toBe(0);
    });
  }

  for (const [kind, positionId] of Object.entries(POSITION_RUN)) {
    test(`finance run entry entry_create, ${kind}: the CLI with the same key sends one POST`, async () => {
      // The CLI's own client against this connector: same path as `comvenio finance run`.
      const cli = new CliConnectorClient({
        endpoint: "https://mcpdev.comvenio.app/cli",
        access_token: "cli-token",
        fetch: ((_url: string | URL | Request, init?: RequestInit) => fetch(`${baseUrl}/cli`, init)) as typeof fetch,
      });
      const key = `e${positionId.slice(1)}`;
      const input = JSON.stringify({ position_id: positionId, data: { description: "Hallenmiete", expense_cents: 12_000, booking_date: "2026-03-01" } });
      for (let round = 0; round < 2; round++) {
        const error = await runHub(cli, "entry", "entry_create", { input, idempotencyKey: key }).then(() => null, (cause: unknown) => cause);
        expect(error).toBeInstanceOf(ConnectorClientError);
        expect((error as ConnectorClientError).details).toMatchObject({ code: "OUTCOME_UNKNOWN" });
      }
      expect(posts(`/positions/${positionId}/entries`)).toBe(1);
      expect(followed()).toBe(0);
    });
  }

  const puts = (suffix: string) => upstream.filter((row) => row.method === "PUT" && row.path.endsWith(suffix)).length;
  const receiptInput = (entryId: string) => ({ operation: "receipt", entry_id: entryId, data: { receipt_file_id: receiptFileId } });

  for (const kind of ["redirect307", "redirect308"] as const) {
    test(`receipt, ${kind}: two calls with the same key report an unknown outcome, send one PUT and follow nothing`, async () => {
      const entryId = RECEIPT[kind];
      const key = `e${entryId.slice(1)}`;
      for (let round = 0; round < 2; round++) {
        const answer = await callTool(correctionTool, { input: receiptInput(entryId), idempotency_key: key });
        expect(answer.result.isError).toBe(true);
        expect(answer.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
      }
      expect(puts(`/entries/${entryId}/receipt`)).toBe(1);
      expect(followed()).toBe(0);
    });
  }

  test("receipt, 409 receipt_already_set: the refusal frees the key — the same key sends the PUT again", async () => {
    const entryId = RECEIPT.alreadySet;
    const key = `e${entryId.slice(1)}`;
    for (let round = 0; round < 2; round++) {
      const answer = await callTool(correctionTool, { input: receiptInput(entryId), idempotency_key: key });
      expect(answer.result.isError).toBe(true);
      expect(answer.result.structuredContent.code).toBe("CONFLICT");
      // The reviewed reason reaches the caller (Gegenlesen 64853538, 1).
      expect(answer.result.structuredContent.detail).toBe("receipt_already_set");
    }
    expect(puts(`/entries/${entryId}/receipt`)).toBe(2);
  });

  test("entry_create: a 405 frees the key — the same key books once the service accepts the request", async () => {
    const key = "e1000001-0000-4000-8000-000000000005";
    const refused = await callTool(entryTool, { input: booking(POSITION.refusedOnce), idempotency_key: key });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent.code).toBe("VALIDATION_FAILED");
    const booked = await callTool(entryTool, { input: booking(POSITION.refusedOnce), idempotency_key: key });
    expect(booked.result.isError).not.toBe(true);
    expect(booked.result.structuredContent.result).toMatchObject({ position_id: POSITION.refusedOnce, entry_number: 7 });
    expect(posts(`/positions/${POSITION.refusedOnce}/entries`)).toBe(2);
  });

  async function reverseConfirmed(entryId: string, key: string): Promise<ToolAnswer> {
    const preview = await callTool(correctionTool, { input: { operation: "reverse", entry_id: entryId, data: { reason: "Fehlbuchung" } }, idempotency_key: key });
    expect(preview.result.isError, JSON.stringify(preview)).not.toBe(true);
    expect(preview.result.structuredContent.widget).toBe("confirmation");
    const confirmation = preview.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };
    return callTool("action_confirm", {
      preview_id: confirmation.preview_id, confirmation_token: confirmation.confirmation_token, idempotency_key: confirmation.idempotency_key,
    });
  }

  test("reverse, 503 recording_clock_behind: nothing was written, the key is free — a fresh preview with the same key reaches the service again", async () => {
    const key = "f2000001-0000-4000-8000-0000000000a1";
    const refused = await reverseConfirmed(REVERSE.clockBehind, key);
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent).toMatchObject({ code: "CONFLICT", detail: "recording_clock_behind" });
    expect(String(refused.result.structuredContent.message)).toContain("Es wurde nichts geschrieben.");
    expect(JSON.stringify(refused)).toContain("Grund: recording_clock_behind");
    expect(JSON.stringify(refused)).not.toContain("send the request again later");
    const booked = await reverseConfirmed(REVERSE.clockBehind, key);
    expect(booked.result.isError, JSON.stringify(booked)).not.toBe(true);
    expect(posts(`/entries/${REVERSE.clockBehind}/reverse`)).toBe(2);
  });

  test("reverse, 503 content_service_unavailable: an outage is an unknown outcome — the key stays held and the same key sends no second POST", async () => {
    const key = "f2000001-0000-4000-8000-0000000000a2";
    const first = await reverseConfirmed(REVERSE.contentDown, key);
    expect(first.result.isError).toBe(true);
    expect(first.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
    // The held key meets the repeat as running (domain-runtime: reservation until it expires).
    const again = await reverseConfirmed(REVERSE.contentDown, key);
    expect(again.result.isError).toBe(true);
    expect(again.result.structuredContent.code).toBe("CONFLICT");
    expect(posts(`/entries/${REVERSE.contentDown}/reverse`)).toBe(1);
  });

  for (const [kind, year] of Object.entries(YEAR)) {
    test(`recalculate, ${kind}: a new preview and a second confirmation with the same key send no second POST`, async () => {
      const key = `f${String(year).padStart(7, "0")}-0000-4000-8000-000000000000`;
      for (let round = 0; round < 2; round++) {
        const preview = await callTool(profileTool, { input: { operation: "recalculate", year }, idempotency_key: key });
        expect(preview.result.isError).not.toBe(true);
        expect(preview.result.structuredContent.widget).toBe("confirmation");
        const confirmation = preview.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };
        const confirmed = await callTool("action_confirm", {
          preview_id: confirmation.preview_id,
          confirmation_token: confirmation.confirmation_token,
          idempotency_key: confirmation.idempotency_key,
        });
        expect(confirmed.result.isError).toBe(true);
        expect(confirmed.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
        expect(JSON.stringify(confirmed)).not.toContain(otherClubId);
      }
      expect(posts(`/tax-profiles/${year}/recalculate`)).toBe(1);
      expect(followed()).toBe(0);
    });
  }

  test("recalculate confirmed through action_confirm, 409 tax_profile_needs_v2: the reviewed sentence reaches the CLI and the key is free", async () => {
    // The confirmation path formats the error without the action id (domain-runtime action_confirm).
    const key = `f${String(NEEDS_V2_YEAR).padStart(7, "0")}-0000-4000-8000-000000000000`;
    for (let round = 0; round < 2; round++) {
      const preview = await callTool(profileTool, { input: { operation: "recalculate", year: NEEDS_V2_YEAR }, idempotency_key: key });
      expect(preview.result.structuredContent.widget).toBe("confirmation");
      const confirmation = preview.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };
      const confirmed = await callTool("action_confirm", {
        preview_id: confirmation.preview_id,
        confirmation_token: confirmation.confirmation_token,
        idempotency_key: confirmation.idempotency_key,
      });
      expect(confirmed.result.isError).toBe(true);
      const content = confirmed.result.structuredContent;
      expect(content).toMatchObject({ code: "CONFLICT", detail: "tax_profile_needs_v2" });
      expect(String(content.message).split("Es wurde nichts geschrieben.")).toHaveLength(2);
      expect(JSON.stringify(confirmed)).not.toContain("regime_changes_in_year");
      const cli = toPublicError(new ConnectorClientError("x", content), { lang: "de" });
      expect(formatCliError(cli)).toContain("Es wurde nichts geschrieben.");
      expect(formatCliError(cli)).toContain("tax_profile_needs_v2");
    }
    // A refusal shows nothing was written: the same key sends the confirmed POST again.
    expect(posts(`/tax-profiles/${NEEDS_V2_YEAR}/recalculate`)).toBe(2);
    expect(followed()).toBe(0);
  });

  async function previewAndConfirm(year: number, key: string): Promise<ToolAnswer> {
    const preview = await callTool(profileTool, { input: { operation: "recalculate", year }, idempotency_key: key });
    expect(preview.result.structuredContent.widget).toBe("confirmation");
    const confirmation = preview.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };
    return callTool("action_confirm", {
      preview_id: confirmation.preview_id, confirmation_token: confirmation.confirmation_token, idempotency_key: confirmation.idempotency_key,
    });
  }
  const runs = (year: number) => upstream.filter((row) => row.method === "POST" && row.path.endsWith(`/tax-profiles/${year}/recalculate`)).length;

  test("review d3ed9f2a, 4: a renewed preview that fails in action_confirm is a failed read, not an unknown outcome", async () => {
    const year = PREVIEW.downOnConfirm;
    const confirmed = await previewAndConfirm(year, "f2041000-0000-4000-8000-000000000000");
    expect(confirmed.result.isError).toBe(true);
    // Exactly the failed read of the renewed preview (7b1dcac0, 4): both previews reached the service.
    expect(confirmed.result.structuredContent.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(previewCalls.get(year)).toBe(2);
    expect(runs(year)).toBe(0);
  });

  test("review d3ed9f2a, 2: a redirected preview POST is followed nowhere and gives no confirmable preview", async () => {
    const year = PREVIEW.moved;
    const preview = await callTool(profileTool, { input: { operation: "recalculate", year }, idempotency_key: "f2042000-0000-4000-8000-000000000000" });
    expect(preview.result.isError).toBe(true);
    expect(preview.result.structuredContent.widget).not.toBe("confirmation");
    expect(followed()).toBe(0);
  });

  test("review d3ed9f2a, 3: a key that ran with one preview does not answer another preview with its stored result", async () => {
    const year = PREVIEW.tokenMoves;
    const key = "f2043000-0000-4000-8000-000000000000";
    const first = await previewAndConfirm(year, key);
    expect(first.result.isError).not.toBe(true);
    // The run moved the data revision: the next preview has another token; the same key refuses.
    const second = await previewAndConfirm(year, key);
    expect(second.result.isError).toBe(true);
    expect(second.result.structuredContent.code).toBe("CONFLICT");
    expect(runs(year)).toBe(1);
  });

  test("7b1dcac0, 1: the same key and token with other counters does not replay the first run", async () => {
    const year = PREVIEW.countsMove;
    const key = "f2044000-0000-4000-8000-000000000000";
    expect((await previewAndConfirm(year, key)).result.isError).not.toBe(true);
    const second = await previewAndConfirm(year, key);
    expect(second.result.isError).toBe(true);
    expect(second.result.structuredContent.code).toBe("CONFLICT");
    expect(runs(year)).toBe(1);
  });
});
