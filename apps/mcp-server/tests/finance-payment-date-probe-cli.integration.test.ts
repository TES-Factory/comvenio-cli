// steuerprofil v2.5 § H.2 (Gegenlesen a1da7de6, 3): the registered command
//   comvenio finance run payment-date-probe report --input '{"only_changed": true, "limit": 200}'
// from the cac parser through the CLI's connector client, the real MCP HTTP server and the domain
// runtime to a test finance-service on 127.0.0.1. The sign-in is a machine grant whose token
// request is answered here; every other address than the two local servers is refused, so no
// request leaves the machine.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { cac } from "cac";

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
import { registerFinanceCommands } from "../../../src/commands/finance.ts";
import { resetMachineTokenCache } from "../../../src/auth.ts";
import { reportCliError } from "../../../src/cli-error-report.ts";

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "d7777777-7777-4777-8777-777777777777";
const accountId = "33333333-3333-4333-8333-333333333333";
const unknownAccountId = "39999999-9999-4999-8999-999999999999";
const originalId = "66666666-6666-4666-8666-666666666661";
const reversalId = "66666666-6666-4666-8666-666666666662";
const reportId = "77777777-7777-4777-8777-777777777771";
// Test values in the form of a machine grant, not a real grant.
const CLIENT_ID = "cvg_client_probe45";
const CLIENT_SECRET = "cvgs_nur_fuer_den_test";
const TOKEN_URL = "https://apidev.comvenio.app/auth/oauth/token";
const CONNECTOR_URL = "https://mcpdev.comvenio.app/cli";

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "d8888888-8888-4888-8888-888888888888",
    client_id: CLIENT_ID,
    provider: null,
    club_id: clubId,
    scopes: ["club.read", "finance.read"],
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

// PaymentDateProbe as the finance-service writes it (app/schemas/payment_date.py).
const probe = {
  club_id: clubId,
  generated_at: "2026-12-07T10:15:30.123456Z",
  filter: { money_account_id: null, plan_id: null, only_changed: true },
  sums: { pairs: 1, pairs_changed: 1, cents_changed: 4550, locked_pairs: 1, missing_originals: 0, accounts: 1, cash_reports: 1, approved_cash_reports: 1, carry_over_plans: 0 },
  pairs: [{
    original_entry_id: originalId, reversal_entry_id: reversalId, money_account_id: accountId,
    original_booking_date: "2026-03-02", reversal_booking_date: "2026-04-10",
    old_effective_date: "2026-04-10", new_effective_date: "2026-03-02", amount_cents: -4550,
    changed: true, original_locked: true, reversal_locked: false, original_missing: false, missing_reason: null,
    balance_days: { from: "2026-03-02", to: "2026-04-09" },
    cash_reports: [{ cash_report_id: reportId, report_status: "APPROVED", effects: ["TOTALS", "CLOSING"] }],
    carry_over_plan_ids: [],
  }],
  next_after_reversal_entry_id: null,
};

describe("comvenio finance run payment-date-probe report against a test service (steuerprofil v2.5 § H.2)", () => {
  const upstream: { method: string; path: string; search: string }[] = [];
  const originalFetch = globalThis.fetch;
  const savedEnv = { id: process.env.COMVENIO_CLIENT_ID, secret: process.env.COMVENIO_CLIENT_SECRET, env: process.env.COMVENIO_ENV };
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request: Request) => {
        const url = new URL(request.url);
        upstream.push({ method: request.method, path: url.pathname, search: url.search });
        // No club key set up: the CLI's unlock step finds nothing to open.
        if (url.pathname === `/finance/finance-crypto/clubs/${clubId}/status`) return Response.json({ detail: "Not Found" }, { status: 404 });
        if (request.method === "GET" && url.pathname === `/finance/clubs/${clubId}/finance/payment-dates/d15-probe`) {
          if (url.searchParams.get("money_account_id") === unknownAccountId) {
            return Response.json({ detail: "payment_date_probe_filter_unknown: The money account is unknown or belongs to another club" }, { status: 422 });
          }
          return Response.json(probe);
        }
        return Response.json({ detail: "unexpected" }, { status: 404 });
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
      cli_resource: CONNECTOR_URL,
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

    // The CLI signs in with a machine grant (no browser, no state file, no key store) and talks
    // to the connector of DEV: both addresses are answered here.
    process.env.COMVENIO_CLIENT_ID = CLIENT_ID;
    process.env.COMVENIO_CLIENT_SECRET = CLIENT_SECRET;
    process.env.COMVENIO_ENV = "dev";
    resetMachineTokenCache();
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const target = input instanceof Request ? input.url : String(input);
      if (target === TOKEN_URL) {
        return Response.json({ access_token: "machine-access-token", token_type: "Bearer", expires_in: 900, scope: "club.read finance.read" });
      }
      if (target === CONNECTOR_URL) return originalFetch(`${baseUrl}/cli`, init);
      // The runtime's calls to the test finance-service and the connector itself stay local.
      if (target.startsWith(`http://127.0.0.1:${api.port}/`) || target.startsWith(`${baseUrl}/`)) return originalFetch(input, init);
      throw new Error(`no request leaves the test: ${target}`);
    }) as typeof fetch;
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    for (const [name, value] of [["COMVENIO_CLIENT_ID", savedEnv.id], ["COMVENIO_CLIENT_SECRET", savedEnv.secret], ["COMVENIO_ENV", savedEnv.env]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    resetMachineTokenCache();
    try {
      if (server) await server.drain();
    } finally {
      await store?.close();
      await api?.stop(true);
    }
  });

  /**
   * The registered command as `comvenio …` runs it. A failure goes through reportCliError, the
   * report main() in src/index.ts writes to stderr; the test reads what it really wrote
   * (Gegenlesen efd5601).
   */
  async function comvenio(...args: string[]): Promise<{ stdout: string; stderr: string; failed: boolean }> {
    const cli = cac("comvenio");
    registerFinanceCommands(cli);
    const printed: string[] = [];
    const originalLog = console.log;
    console.log = (...parts: unknown[]) => { printed.push(parts.map(String).join(" ")); };
    try {
      cli.parse(["bun", "comvenio", ...args], { run: false });
      expect(cli.matchedCommand?.name).toBe("finance");
      await cli.runMatchedCommand();
      return { stdout: printed.join("\n"), stderr: "", failed: false };
    } catch (error) {
      const written: string[] = [];
      reportCliError(error, args, { ...process.env, LANG: "de_DE.UTF-8" }, (text) => { written.push(text); });
      return { stdout: printed.join("\n"), stderr: written.join("\n"), failed: true };
    } finally {
      console.log = originalLog;
    }
  }

  const probeCalls = () => upstream.filter((row) => row.path.endsWith("/finance/payment-dates/d15-probe"));

  test("success: the service gets only_changed=true&limit=200, the terminal shows the probe", async () => {
    upstream.length = 0;
    const result = await comvenio("finance", "run", "payment-date-probe", "report", "--input", '{"only_changed": true, "limit": 200}');
    expect(result.failed).toBe(false);
    expect(probeCalls().map((row) => `${row.method} ${row.path}`)).toEqual([`GET /finance/clubs/${clubId}/finance/payment-dates/d15-probe`]);
    // only_changed=true&limit=200, in whatever order the client writes them, and nothing else.
    expect(Object.fromEntries(new URLSearchParams(probeCalls()[0]!.search))).toEqual({ only_changed: "true", limit: "200" });
    // Reads only: nothing but GETs reached the service.
    expect(upstream.every((row) => row.method === "GET")).toBe(true);
    const printed = JSON.parse(result.stdout) as { result?: unknown };
    expect(JSON.stringify(printed)).toContain(reversalId);
    expect(printed).toMatchObject({ result: { club_id: clubId, sums: { pairs: 1, pairs_changed: 1, cents_changed: 4550 }, pairs: [{ reversal_entry_id: reversalId, balance_days: { from: "2026-03-02", to: "2026-04-09" } }] } });
  });

  test("HTTP 422 payment_date_probe_filter_unknown: the terminal names the code, not the service's sentence", async () => {
    upstream.length = 0;
    const result = await comvenio("finance", "run", "payment-date-probe", "report", "--input", `{"money_account_id": "${unknownAccountId}"}`);
    expect(result.failed).toBe(true);
    expect(probeCalls().map((row) => `${row.method} ${row.path}`)).toEqual([`GET /finance/clubs/${clubId}/finance/payment-dates/d15-probe`]);
    expect(Object.fromEntries(new URLSearchParams(probeCalls()[0]!.search))).toEqual({ money_account_id: unknownAccountId });
    expect(result.stderr).toContain("Fehler VALIDATION_FAILED");
    expect(result.stderr).toContain("payment_date_probe_filter_unknown");
    expect(result.stderr).not.toContain("another club");
    expect(result.stdout).toBe("");
  });
});
