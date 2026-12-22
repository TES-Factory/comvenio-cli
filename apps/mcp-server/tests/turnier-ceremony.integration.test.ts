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
import { AgendaActionPolicy } from "../src/tools/meeting-tournament/policies.ts";
import { createK9ToolSets } from "../src/tools/meeting-tournament/tool-sets.ts";

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "77777777-7777-4777-8777-777777777777";
const tournament_id = "a1111111-1111-4111-8111-111111111111";
const run_id = "a2222222-2222-4222-8222-222222222222";
const control = domainToolName("cai.turnier.05.control");
function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subjectId,
    oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    client_id: "https://provider.example/client.json",
    provider: null,
    club_id: clubId,
    scopes: ["club.read", "event.read", "event.write"],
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
    permissions: { manage_tournaments: true },
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

describe("05 ceremony confirmation through the CLI", () => {
  const writes: unknown[] = [];
  let mode = "active";
  let detail: Record<string, unknown> = {};
  let enabled = true;
  let conflict = false;
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname.endsWith("/v2/presets")) return Response.json({ capabilities: { ceremony: { supported: true, enabled }, tournament_management: { supported: true, enabled } } });
        if (url.pathname.endsWith(`/view/tournaments/${tournament_id}`)) return Response.json({ ceremony_mode: mode });
        if (url.searchParams.get("view") !== "management") return new Response(null, { status: 403 });
        if (request.method === "GET") return Response.json(detail);
        if (url.pathname.endsWith("/management/tournaments/" + tournament_id)) {
          writes.push({ method: request.method, query: Object.fromEntries(url.searchParams), body: await request.json() });
          return Response.json({ version: 8, changed: true, changed_fields: ["title", "settings.entry_fee"] });
        }
        writes.push({ path: url.pathname.split(tournament_id)[1], body: await request.json() });
        if (conflict) return Response.json({ detail: "ceremony_version_conflict", display_version: 8 }, { status: 409 });
        return Response.json({ id: tournament_id, viewer_permissions: { can_control_ceremony: true }, changed: true,
          cache_generation: 1, ceremony: { run_id, state: "presenting", display_version: 8, display_step: 1,
            next_display_step: 2, ceremony_started_at: "2026-12-19T13:00:00Z", ceremony_completed_at: null } });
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

  type ToolAnswer = { result: { isError?: boolean; structuredContent: Record<string, JsonValue>; _meta?: Record<string, JsonValue> } };

  async function callTool(name: string, arguments_: Record<string, JsonValue>): Promise<ToolAnswer> {
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: arguments_ } }),
    });
    expect(response.status).toBe(200);
    return await response.json() as ToolAnswer;
  }

  const summaryOf = (answer: ToolAnswer) => ((answer.result.structuredContent.data as Record<string, JsonValue>).preview as Record<string, JsonValue>).safe_summary as string;
  const confirmationOf = (answer: ToolAnswer) => answer.result._meta?.["comvenio/confirmation"] as { preview_id: string; confirmation_token: string; idempotency_key: string };

  test("05 refuses expired or swapped confirmations, revoked rights, a changed account and a reset with the same version", async () => {
    setup(2);
    let time = Date.now();
    const policy = new AgendaActionPolicy({ now: () => new Date(time), ttl_ms: 1000 });
    const tournament = createK9ToolSets({
      agenda_confirmation: policy,
      client: { async request(req: { method: string; path: string }) {
        if (req.method !== "GET") writes.push(req);
        if (req.path.endsWith("/presets")) return { capabilities: { ceremony: { supported: true, enabled: true } } };
        if (req.path.includes("/view/")) return { ceremony_mode: "active" };
        return detail;
      } } as never,
      write_safety: { async execute(_request, mutation) { return mutation(); } },
    }).tournament;
    const call = (extra = {}, subject_id = subjectId, manage = true) => tournament.execute({
      action_id: "cai.turnier.05.control",
      input: { club_id: clubId, operation: "ceremony_display", tournament_id, run_id, expected_version: 7,
        request_id: subjectId, direction: "next", ...extra },
      context: { subject_id, club_id: clubId, request_id: crypto.randomUUID(), surface: "cli", provider: null,
        oauth_grant_id: subjectId, department_id: null, scopes: ["event.write"], capability_version: "C".repeat(43),
        locale: "de-DE", timezone: "Europe/Berlin" },
      capability_snapshot: { ...capability(), subject_id, permissions: { manage_tournaments: manage, manage_tournament_results: true } },
    });
    const { preview } = (await call()).result as { preview: { preview_id: string; confirmation_token: string; effects: JsonValue[] } };
    expect(preview.effects).toContainEqual({ type: "domain_effect", operation: "ceremony_display", recoverable: false });
    const confirmation = { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token };
    for (const change of [{ direction: "previous" }, { request_id: crypto.randomUUID() }]) {
      await expect(call({ confirmation, ...change })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    }
    await expect(call({ confirmation }, tournament_id)).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    await expect(call({ confirmation }, subjectId, false)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    detail.reveal_step = 1;
    await expect(call({ confirmation })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    detail.reveal_step = 0;
    time += 1001;
    await expect(call({ confirmation })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    detail.reveal_run = crypto.randomUUID();
    await expect(call()).rejects.toMatchObject({ detail: "reveal_run_changed" });
    expect(writes).toEqual([]);
  });

  test("05 prevents a silent switch to an old release and allows explicit legacy orders before activation", async () => {
    setup();
    const old = () => callTool(control, { input: { tournament_id, operation: "reveal", reveal_run: run_id }, idempotency_key: crypto.randomUUID() });
    expect((await old()).result.isError).toBe(true);
    delete detail.ceremony;
    expect((await old()).result.isError).toBe(true);
    mode = "legacy";
    enabled = false;
    expect(summaryOf(await old())).toContain("endgültig");
    expect(writes).toEqual([]);
  });


  function setup(step = 0, rear = 0, open = false) {
    mode = "active";
    enabled = true;
    conflict = false;
    writes.length = 0;
    const steps = ["waiting", "list", "podium", "rank", "rank"].map((kind, i) => ({
      kind, step: i, rank: i === 3 ? 3 : i === 4 ? 1 : null, release_target: i ? rear + Math.max(0, i - 2) : 0,
    }));
    detail = { id: tournament_id, title: "Privater Name", status: "finished", reveal_run: run_id,
      results_hidden: !open, results_state: open ? "open" : step ? "partial" : "hidden",
      reveal_step: open ? 0 : steps[step]!.release_target, reveal_steps: rear + 2,
      ceremony: { run_id, display_step: step, display_version: 7, next_display_step: step + 1,
        state: step ? "presenting" : "waiting", ceremony_steps: steps,
        ceremony_started_at: step ? "2026-12-19T13:00:00Z" : null, ceremony_completed_at: null } };
  }
  const preview = (operation: string, extra = {}) => callTool(control, {
    input: { tournament_id, operation, run_id, request_id: crypto.randomUUID(), expected_version: 7, ...extra },
    idempotency_key: crypto.randomUUID(),
  });

  test("03 binds a single edition patch to the CLI confirmation and hides the title", async () => {
    setup();
    detail = { id: tournament_id, version: 7, settings: { entry_fee: 12 }, registration: { closes_at: null },
      editable_fields: ["title", "settings.entry_fee"], title: "Privater Name" };
    const changes = { title: "Neuer Name", settings: { entry_fee: 0 } };
    const answer = await callTool(domainToolName("cai.turnier.03.tournament"), {
      input: { tournament_id, operation: "update", expected_version: 7, changes }, idempotency_key: crypto.randomUUID(),
    });
    expect(writes).toEqual([]);
    expect(summaryOf(answer)).toContain("12 € auf 0 €");
    expect(summaryOf(answer)).not.toContain("Name");
    const confirmed = await callTool("action_confirm", confirmationOf(answer));
    expect(confirmed.result.isError).not.toBe(true);
    expect(writes).toEqual([{ method: "PATCH", query: { club_id: clubId, view: "management" }, body: { expected_version: 7, ...changes } }]);
  });

  test("each visible summary describes the exact confirmed transition", async () => {
    for (const [operation, path, direction, step, rear, target, words] of [
      ["ceremony_start", "/ceremony/start", "", 0, 0, 1, ["leere Liste", "0 Rangstufen", "gesperrt"]],
      ["ceremony_start", "/ceremony/start", "", 0, 2, 1, ["2 Rangstufen", "dauerhaft", "verdeckt"]],
      ["ceremony_display", "/ceremony/display", "next", 1, 0, 2, ["Nur Bildwechsel", "keine Rücknahme"]],
      ["ceremony_display", "/ceremony/display", "previous", 3, 0, 2, ["Nur Bildwechsel", "keine Rücknahme"]],
      ["reveal_step", "/reveal/step", "next", 2, 0, 3, ["1 Rangstufe", "Platz 3"]],
      ["ceremony_show_all", "/ceremony/show-all", "", 0, 2, 4, ["4 Rangstufen", "dauerhaft", "verdeckt"]],
      ["reveal", "/reveal", "", 2, 0, 2, ["alle Ergebnisse endgültig öffentlich"]],
    ] as const) {
      setup(step, rear);
      const body = { run_id, expected_version: 7, request_id: crypto.randomUUID(), ...(direction ? { direction } : {}) };
      const answer = await preview(operation, body);
      expect(answer.result.structuredContent).toMatchObject({ widget: "confirmation" });
      const summary = summaryOf(answer);
      for (const word of [`Bild ${step}`, `Bild ${target}`, ...words]) expect(summary).toContain(word);
      expect(summary).not.toContain("Privater Name");
      const confirmation = confirmationOf(answer);
      const bad = await callTool("action_confirm", { ...confirmation, confirmation_token: "x".repeat(43) });
      expect(bad.result.isError).toBe(true);
      expect(writes).toEqual([]);
      const confirmed = await callTool("action_confirm", confirmation);
      expect(confirmed.result.isError).not.toBe(true);
      expect(writes).toEqual([{ path, body }]);
    }
  }, 30000);

  test("missing plan and incompatible modes fail closed, paused allows only versioned full release", async () => {
    setup();
    detail.status = "running";
    detail.ceremony = { run_id, state: "unavailable", display_step: 0, display_version: 0, next_display_step: null,
      ceremony_started_at: null, ceremony_completed_at: null, ceremony_steps: [] };
    detail.reveal_steps = 0;
    expect(summaryOf(await preview("reveal", { expected_version: 0 }))).toContain("endgültig");
    expect((await preview("ceremony_start", { expected_version: 0 })).result.isError).toBe(true);
    setup();
    detail = {};
    expect((await preview("ceremony_start")).result.isError).toBe(true);
    setup();
    for (const signal of ["legacy", "paused", "", "active"]) {
      mode = signal;
      enabled = false;
      expect((await preview("ceremony_start")).result.isError).toBe(true);
    }
    mode = "paused";
    expect(summaryOf(await preview("reveal"))).toContain("endgültig");
    expect(writes).toEqual([]);
  });

  test("open results change only the picture and a conflict never triggers a second write", async () => {
    setup(0, 2, true);
    const answer = await preview("ceremony_start");
    expect(summaryOf(answer)).toContain("Nur Bildwechsel");
    expect(summaryOf(answer)).not.toMatch(/gesperrt|verdeckt|dauerhaft/);
    conflict = true;
    const response = await callTool("action_confirm", confirmationOf(answer));
    expect(response.result.structuredContent).toMatchObject({ detail: "ceremony_version_conflict", display_version: 8 });
    expect(writes).toHaveLength(1);
  });
});
