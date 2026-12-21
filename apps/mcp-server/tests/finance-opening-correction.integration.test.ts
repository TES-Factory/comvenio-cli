// finance-opening-correction v1 § 8 through the real HTTP server, the domain runtime, the write
// coordinator and both confirmation layers (Gegenlesen PR #475, findings 1, 3 and 4):
// - the Idempotency-Key of the service derives from the idempotency key of the CLI call, which
//   the CLI makes per preview; a repetition with that key uses the same service key;
// - a repetition after a lost answer never books twice: the coordinator answers the first result
//   (or keeps an unknown outcome), and whatever reaches the service carries the same key;
// - the preview hands its typed effects (every following year, notes) to the CLI beside the widget;
// - the preview sends the booking date of the later booking to the preview route.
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

// Test identifiers, not real ones.
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "e7777777-7777-4777-8777-777777777777";
const planId = "e5555555-5555-4555-8555-555555555555";
const fileId = "efefefef-efef-4fef-8fef-efefefefefef";
// One account per behaviour of the service.
const ACCOUNT = {
  books: "e1000001-0000-4000-8000-000000000001",
  downOnce: "e1000001-0000-4000-8000-000000000002",
  refusedOnce: "e1000001-0000-4000-8000-000000000003",
  manyYears: "e1000001-0000-4000-8000-000000000004",
} as const;
const successors = (count: number) => Array.from({ length: count }, (_, index) => ({
  plan_id: `e900000${index}-0000-4000-8000-000000000000`, gap_cents_before: 100000, gap_cents_after: 0, opening_date_ok: index !== 2,
}));
const PURPOSE = "Eine Bestandskorrektur berichtigt nur einen falsch erfassten Anfangsbestand. Fehlt eine Einnahme oder Ausgabe des Jahres, wird sie als Buchung auf ihre Position nachgeholt, nicht als Bestandskorrektur.";
const TAX = "Wurde für ein betroffenes Jahr schon eine Steuererklärung oder ein Mittelverwendungsnachweis abgegeben: … § 153 Abs. 1 AO … § 63 Abs. 3 AO … Comvenio gibt den Hinweis, verantwortlich ist der Verein.";
const tool = domainToolName("cai.finance.24.money_account");

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "e8888888-8888-4888-8888-888888888888",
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
    subject_id: subjectId, member_id: "e9999999-9999-4999-8999-999999999999", club_id: clubId, department_ids: [],
    permissions: { manage_finances: true }, sources: [], capability_version: "C".repeat(43),
    generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

type Sent = { method: string; path: string; query: string; key: string | null; body: string };
type ToolAnswer = { result: { isError?: boolean; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };

describe("finance-opening-correction v1 § 8 through the runtime", () => {
  const upstream: Sent[] = [];
  // The state of each account in the service: the sum of corrections and the ledger version.
  const corrections = new Map<string, number>();
  const versions = new Map<string, number>();
  let downOnce = true;
  let refusedOnce = true;
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request: Request) => {
        const url = new URL(request.url);
        const body = request.method === "GET" ? "" : await request.text();
        upstream.push({ method: request.method, path: url.pathname, query: url.search, key: request.headers.get("Idempotency-Key"), body });
        const match = url.pathname.match(/^\/finance\/clubs\/[0-9a-f-]{36}\/finance-plans\/by-id\/[0-9a-f-]{36}\/money-accounts\/([0-9a-f-]{36})\/opening-corrections(\/preview)?$/u);
        if (!match) return Response.json({ detail: "not_found: unexpected" }, { status: 404 });
        const account = match[1]!;
        const sum = corrections.get(account) ?? 0;
        const version = versions.get(account) ?? 7;
        if (match[2]) {
          const amount = Number(url.searchParams.get("amount_cents"));
          return Response.json({
            plan_id: planId, money_account_id: account, money_account_name: "Girokonto", opening_input_cents: 250000,
            opening_date: "2023-01-01", derivation_state: "INPUT", corrections_cents: sum, amount_cents: amount,
            end_balance_cents: 250000 + sum, end_balance_after_cents: 250000 + sum + amount, ledger_version: version,
            earliest_booking_date: "2023-01-01", successor_checks: successors(account === ACCOUNT.manyYears ? 5 : 1),
            refusals: [], recommended: true, purpose_note: PURPOSE, tax_note: TAX, notes: [PURPOSE],
          });
        }
        if (account === ACCOUNT.downOnce && downOnce) {
          // Booked in the service, the answer lost on the way back.
          downOnce = false;
          corrections.set(account, sum - 100000);
          versions.set(account, version + 1);
          return Response.json({ detail: "down" }, { status: 503 });
        }
        if (account === ACCOUNT.refusedOnce && refusedOnce) {
          refusedOnce = false;
          return Response.json({ detail: "period_reported: 2023-01-01 lies in an approved cash report of Girokonto" }, { status: 409 });
        }
        corrections.set(account, sum - 100000);
        versions.set(account, version + 1);
        return Response.json({
          entry_id: "e2222222-2222-4222-8222-222222222222", journal_number: 21, money_account_id: account, amount_cents: -100000,
          booking_date: "2023-01-01", opening_input_cents: 250000, corrections_cents: sum - 100000, end_balance_cents: 150000 + sum,
          receipt_state: "RECEIPT", successor_checks: [],
        }, { status: 201 });
      },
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

  let rpc = 0;
  async function callTool(name: string, arguments_: Record<string, JsonValue>): Promise<ToolAnswer> {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpc, method: "tools/call", params: { name, arguments: arguments_ } }),
    });
    expect(response.status).toBe(200);
    return await response.json() as ToolAnswer;
  }
  const input = (account: string) => ({
    operation: "opening_correction", plan_id: planId, account_id: account,
    data: { amount_cents: -100000, booking_date: "2023-01-01", evidence_kind: "BANK_STATEMENT", reason: "Anfangsbestand 2.500,00 € erfasst, Kontoauszug zeigt 1.500,00 €.", receipt_file_id: fileId, found_on: "2026-12-21", confirm_opening_error: true },
  });
  async function preview(account: string, key: string) {
    const shown = await callTool(tool, { input: input(account), idempotency_key: key });
    expect(shown.result.isError).not.toBe(true);
    return shown;
  }
  async function confirm(shown: ToolAnswer) {
    return callTool("action_confirm", shown.result._meta?.["comvenio/confirmation"] as Record<string, JsonValue>);
  }
  const posts = (account: string) => upstream.filter((row) => row.method === "POST" && row.path.endsWith(`/money-accounts/${account}/opening-corrections`));
  const previews = (account: string) => upstream.filter((row) => row.method === "GET" && row.path.endsWith(`/money-accounts/${account}/opening-corrections/preview`));

  test("the preview sends the booking date and hands every following year and the notes to the CLI", async () => {
    const shown = await preview(ACCOUNT.manyYears, "e3000001-0000-4000-8000-000000000001");
    const query = new URLSearchParams(previews(ACCOUNT.manyYears)[0]!.query);
    expect(query.get("amount_cents")).toBe("-100000");
    expect(query.get("booking_date")).toBe("2023-01-01");
    const effects = (shown.result._meta?.["comvenio/preview"] as { effects: Array<Record<string, JsonValue>> }).effects;
    const effect = effects.find((row) => row.type === "opening_correction")!;
    expect(effect.successor_checks).toEqual(successors(5));
    expect(effect.purpose_note).toBe(PURPOSE);
    expect(effect.tax_note).toBe(TAX);
    expect(effect.notes).toEqual([PURPOSE]);
    // The free reason of the caller is not repeated in the preview.
    expect(JSON.stringify(effect)).not.toContain("Kontoauszug zeigt");
    expect(posts(ACCOUNT.manyYears)).toHaveLength(0);
  });

  test("a repetition after a lost answer: the same CLI key answers the first booking, one POST", async () => {
    const key = "e3000001-0000-4000-8000-000000000002";
    const first = await confirm(await preview(ACCOUNT.books, key));
    expect(first.result.isError).not.toBe(true);
    // The documented way: the same call with the same key, a new preview, its confirmation.
    const repeated = await confirm(await preview(ACCOUNT.books, key));
    expect(repeated.result.isError).not.toBe(true);
    expect(repeated.result.structuredContent).toEqual(first.result.structuredContent);
    expect(posts(ACCOUNT.books)).toHaveLength(1);
    const sent = posts(ACCOUNT.books)[0]!;
    expect(sent.key).toMatch(/^opening-correction-[0-9a-f]{48}$/u);
    expect(JSON.parse(sent.body)).toMatchObject({ expected_corrections_cents: 0, expected_end_balance_cents: 250000, expected_ledger_version: 7 });
  });

  test("the identical confirmation sent twice is refused the second time and sends nothing", async () => {
    const key = "e3000001-0000-4000-8000-000000000005";
    const shown = await preview(ACCOUNT.books, key);
    const before = posts(ACCOUNT.books).length;
    await confirm(shown);
    const twice = await confirm(shown);
    expect(twice.result.isError).toBe(true);
    expect(twice.result.structuredContent.code).toBe("CONFIRMATION_MISMATCH");
    expect(posts(ACCOUNT.books)).toHaveLength(before + 1);
  });

  test("an unknown outcome at the service: a repetition with the same key never sends a second POST", async () => {
    const key = "e3000001-0000-4000-8000-000000000003";
    const first = await confirm(await preview(ACCOUNT.downOnce, key));
    expect(first.result.isError).toBe(true);
    expect(first.result.structuredContent.code).toBe("OUTCOME_UNKNOWN");
    const repeated = await confirm(await preview(ACCOUNT.downOnce, key));
    expect(repeated.result.isError).toBe(true);
    expect(posts(ACCOUNT.downOnce)).toHaveLength(1);
  });

  test("a refusal frees the key: the repetition reaches the service with the same Idempotency-Key", async () => {
    const key = "e3000001-0000-4000-8000-000000000004";
    const first = await confirm(await preview(ACCOUNT.refusedOnce, key));
    expect(first.result.isError).toBe(true);
    expect(first.result.structuredContent.detail).toBe("period_reported");
    const repeated = await confirm(await preview(ACCOUNT.refusedOnce, key));
    expect(repeated.result.isError).not.toBe(true);
    const keys = posts(ACCOUNT.refusedOnce).map((row) => row.key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]!);
    // Another CLI key is another correction: another service key.
    const other = await confirm(await preview(ACCOUNT.refusedOnce, "e3000001-0000-4000-8000-000000000006"));
    expect(other.result.isError).not.toBe(true);
    expect(posts(ACCOUNT.refusedOnce)[2]!.key).not.toBe(keys[0]);
  });
});
