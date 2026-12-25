// finance-audit-assignment v2 § 8.2, § 12: the code of the audit link leaves the connector exactly
// once, in the answer of the confirmed create or reissue. The full path runs through the real HTTP
// server with a fake finance-service, and every sink is searched for the code: the state store
// (confirmations and stored write results), telemetry, the console, every request to a service and
// every other answer — previews, effects, errors, the repeat with the same key, list, extend, end.
// The one answer goes only to the CLI (/cli): over an AI assistant (/mcp) both steps are refused.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { CLI_CALL_META, type JsonValue } from "@comvenio/connector-contracts";
import { renderPublicError } from "../../../packages/connector-contracts/src/public-errors.ts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import { runHub } from "../../../src/commands/finance-connector.ts";
import { CliConnectorClient } from "../../../src/mcp/client.ts";
import {
  ExactProviderHintResolver,
  McpHttpServer,
  type AuthenticatedConnectorPrincipal,
  type McpRuntimeOptions,
} from "../src/http/index.ts";
import { createRuntimeAccessPolicy, createRuntimeServer } from "../src/runtime-tools.ts";
import { InMemoryDomainStateStore, type DomainStateStore } from "../src/domain-state-store.ts";
import { domainToolName } from "../src/domain-runtime.ts";

const ACTION = "cai.finance.48.audit_assignment";
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const actorId = "77777777-7777-4777-8777-777777777777";
const planId = "55555555-5555-4555-8555-555555555555";
const assignmentId = "99999999-9999-4999-8999-999999999999";
const deviceId = "d0d0d0d0-d0d0-40d0-80d0-d0d0d0d0d0d0";
const EMAIL = "erika@example.org";
// The codes the fake service hands out, one per link.
const CODES = { create: "K7M4-Q9TP", reissue: "ZX3W-81HN", unreadable: "QQ7R-55TV", assistant: "N4WB-6YTC", cli: "J2KM-9PWA" } as const;
const ANY_CODE = new RegExp(Object.values(CODES).flatMap((code) => [code, code.replace("-", "")]).join("|"), "iu");
const BASE = `/finance/clubs/${clubId}/finance/audit-assignments`;

function principal(): AuthenticatedConnectorPrincipal {
  return {
    subject_id: actorId, oauth_grant_id: "88888888-8888-4888-8888-888888888888", client_id: "https://provider.example/client.json", provider: null,
    club_id: clubId, scopes: ["club.read", "finance.read", "finance.write"], expires_at_epoch_seconds: Math.floor(Date.now() / 1_000) + 900,
    backend_actor_token: "backend-actor-token",
  };
}
function capability(): CapabilitySnapshot {
  const now = new Date();
  return {
    subject_id: actorId, member_id: "99999999-9999-4999-8999-999999999998", club_id: clubId, department_ids: [], permissions: { manage_finances: true },
    sources: [], capability_version: "C".repeat(43), generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}
type Row = Record<string, JsonValue>;
const row = (code: string | null, extra: Row = {}): Row => ({
  id: assignmentId, club_id: clubId, finance_plan_id: planId, plan_year: 2026, plan_label: "Haushalt 2026", user_id: null, auditor_kind: "LINK",
  valid_until: "2027-03-31", active: true, has_finance_right: false, created_at: "2027-01-08T09:12:00Z", ended_at: null, created_by: actorId, ended_by: null,
  auditor_key: "c9e4c9e4-c9e4-49e4-89e4-c9e4c9e4c9e4", auditor_name: "Erika Muster", auditor_email: EMAIL, appointment_basis: "Mitgliederversammlung vom 14.03.2026",
  created_by_name: "Karl Kasse", access_detail_visibility: "AFTER_END", extended_from_id: null, similar_check: "FULL", four_eyes_possible: true, hints: [],
  link: { issued_at: "2027-01-08T09:12:00Z", issued_by: actorId, link_state: "ISSUED", reissue_count: 0, code },
  independent: true, not_independent_reason: null, notice: "QUEUED", ...extra,
});

/** Every argument and every answer of the store, as the sealed Redis store would get it. */
function spied(inner: InMemoryDomainStateStore, seen: string[]): DomainStateStore {
  return new Proxy(inner, {
    get(target, name) {
      const value = Reflect.get(target, name, target) as unknown;
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        seen.push(`${String(name)} ${JSON.stringify(args)}`);
        const answer = await (value as (...all: unknown[]) => unknown).apply(target, args);
        seen.push(`${String(name)} -> ${JSON.stringify(answer)}`);
        return answer;
      };
    },
  }) as unknown as DomainStateStore;
}

describe("finance-audit-assignment v2: the code of the audit link leaves exactly once", () => {
  const sinks = { store: [] as string[], telemetry: [] as string[], console: [] as string[], upstream: [] as string[], answers: [] as string[] };
  let nextCode: string = CODES.create;
  let answerFor: ((code: string) => Row) | null = null;
  let failWith: (() => Response) | null = null;
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;
  const restore: Array<() => void> = [];

  beforeAll(async () => {
    for (const name of ["log", "info", "warn", "error", "debug"] as const) {
      const before = console[name];
      console[name] = (...args: unknown[]) => { sinks.console.push(args.map((arg) => (typeof arg === "string" ? arg : Bun.inspect(arg))).join(" ")); };
      restore.push(() => { console[name] = before; });
    }
    for (const stream of [process.stdout, process.stderr]) {
      const before = stream.write.bind(stream);
      stream.write = ((chunk: unknown, ...rest: unknown[]) => { sinks.console.push(String(chunk)); return (before as (...all: unknown[]) => boolean)(chunk, ...rest); }) as typeof stream.write;
      restore.push(() => { stream.write = before as typeof stream.write; });
    }
    api = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        const path = url.pathname;
        sinks.upstream.push(`${request.method} ${path}${url.search} ${await request.text()}`);
        if (path.endsWith(`/finance-plans/by-id/${planId}`)) return Response.json({ id: planId, club_id: clubId, year: 2026, period_start: "2026-01-01", period_end: "2026-12-31" });
        if (failWith && request.method === "POST") return failWith();
        if (path.endsWith("/finance-settings")) return Response.json({ club_id: clubId, audit_link_four_eyes: true });
        if (request.method === "POST" && (path === BASE || path === `${BASE}/${assignmentId}/link/reissue`)) {
          const answer = answerFor ? answerFor(nextCode) : row(nextCode);
          return Response.json(answer, { status: path === BASE ? 201 : 200 });
        }
        if (request.method === "GET" && path === BASE) return Response.json([row(null, { notice: null, notice_created_state: "QUEUED" })]);
        if (path === `${BASE}/${assignmentId}/extend`) return Response.json(row(null, { valid_until: "2027-06-30" }), { status: 201 });
        if (request.method === "DELETE" && path === `${BASE}/${assignmentId}/devices/${deviceId}`) return new Response(null, { status: 204 });
        if (path === `${BASE}/${assignmentId}/end`) return Response.json(row(null, { active: false, ended_at: "2027-01-10T08:00:00Z" }));
        return Response.json({ detail: "unexpected" }, { status: 404 });
      },
    });
    store = new InMemoryDomainStateStore();
    const options: McpRuntimeOptions = {
      environment: "development", public_origin: "https://mcpdev.comvenio.app", edge_shared_secret: null, allowed_hosts: ["127.0.0.1"], allowed_origins: [],
      authenticator: { async authenticate() { return { ...principal(), provider: "anthropic" as const }; } },
      cli_authenticator: { async authenticate() { return principal(); } },
      cli_resource: "https://mcpdev.comvenio.app/cli",
      upstreams: { api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth" },
      provider_resolver: new ExactProviderHintResolver(),
      capability_resolver: { async resolve() { return capability(); } },
      access_policy: createRuntimeAccessPolicy("development", "full_connector_v1"),
      server_factory: (requestContext) => createRuntimeServer({
        domain_state_store: spied(store, sinks.store), environment: "development", api_base_url: `http://127.0.0.1:${api.port}`,
        public_origin: "https://mcpdev.comvenio.app", context: requestContext, club_agent_capabilities: [], release_scope: "full_connector_v1",
      }),
      readiness_dependencies: [
        { name: "catalog", required: true, async check() { return true; } },
        { name: "auth", required: true, async check() { return true; } },
      ],
      telemetry: { record(event) { sinks.telemetry.push(JSON.stringify(event)); } },
    };
    server = new McpHttpServer(options);
    const address = await server.listen(0, "127.0.0.1");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });
  afterAll(async () => {
    for (const undo of restore) undo();
    try { if (server) await server.drain(); } finally { await store?.close(); await api?.stop(true); }
  });

  type ToolAnswer = { isError?: boolean; structuredContent: Row; content: Array<{ text?: string }>; _meta?: Row };
  let route: "/cli" | "/mcp" = "/cli";
  let olderCli = false; // a CLI from before the rule does not say that it stops for a person
  async function rpc(name: string, args: Row): Promise<{ raw: string; result: ToolAnswer }> {
    const response = await fetch(`${baseUrl}${route}`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, ...(route === "/cli" && !olderCli ? { _meta: CLI_CALL_META } : {}) } }),
    });
    const raw = await response.text();
    return { raw, result: (JSON.parse(raw) as { result: ToolAnswer }).result };
  }
  /** Every answer but the one that may carry the code goes to the searched sinks. */
  async function quiet(name: string, args: Row): Promise<ToolAnswer> {
    const { raw, result } = await rpc(name, args);
    sinks.answers.push(raw);
    return result;
  }
  const preview = async (input: Row, key: string): Promise<Row> => {
    const shown = await quiet(domainToolName(ACTION), { input, idempotency_key: key });
    expect(shown.isError).not.toBe(true);
    expect(shown.structuredContent.widget).toBe("confirmation");
    return shown._meta?.["comvenio/confirmation"] as Row;
  };
  const posts = (path: string) => sinks.upstream.filter((line) => line.startsWith(`POST ${path} `)).length;
  function expectNoCode(): void {
    for (const [sink, lines] of Object.entries(sinks)) expect(lines.filter((line) => ANY_CODE.test(line)), sink).toEqual([]);
  }

  const createInput: Row = {
    operation: "create", finance_plan_id: planId, auditor: { name: "Erika Muster", email: EMAIL },
    appointment_basis: "Mitgliederversammlung vom 14.03.2026", valid_until: "2027-03-31",
  };
  const createKey = "41414141-4141-4141-8141-414141414141";

  test("create: the preview shows neither code nor e-mail, the confirmed answer shows the code", async () => {
    const confirmation = await preview(createInput, createKey);
    expect(posts(BASE)).toBe(0);
    expect(sinks.answers.join("\n")).not.toContain(EMAIL);
    const { result } = await rpc("action_confirm", confirmation);
    expect(result.isError).not.toBe(true);
    expect((result.structuredContent.result as { link: Row }).link.code).toBe(CODES.create);
    expect(posts(BASE)).toBe(1);
    // The write result was stored — without the code and without the e-mail.
    const kept = sinks.store.filter((line) => line.startsWith("completeWrite ["));
    expect(kept).toHaveLength(1);
    expect(kept[0]).toContain(assignmentId);
    expect(kept[0]).not.toContain(EMAIL);
    expectNoCode();
  });

  test("the repeat with the same key writes nothing again and names the way to a new code", async () => {
    const answer = await quiet("action_confirm", await preview(createInput, createKey));
    expect(answer.isError).not.toBe(true);
    expect(posts(BASE)).toBe(1);
    const result = answer.structuredContent.result as Row;
    expect(result.id).toBe(assignmentId);
    expect(result.link).not.toHaveProperty("code");
    expect(String(result.link_code_note)).toContain("reissue");
    expectNoCode();
  });

  test("reissue: a new code, once", async () => {
    nextCode = CODES.reissue;
    const { result } = await rpc("action_confirm", await preview({ operation: "reissue", assignment_id: assignmentId }, "42424242-4242-4242-8242-424242424242"));
    expect((result.structuredContent.result as { link: Row }).link.code).toBe(CODES.reissue);
    expectNoCode();
  });

  test("an unreadable answer of the service: the error names the assignment, never the code", async () => {
    nextCode = CODES.unreadable;
    answerFor = (code) => row(code, { link: { issued_at: "2027-01-08T09:12:00Z", issued_by: actorId, link_state: "BROKEN", reissue_count: 1, code } });
    try {
      const answer = await quiet("action_confirm", await preview({ operation: "reissue", assignment_id: assignmentId }, "43434343-4343-4343-8343-434343434343"));
      expect(answer.isError).toBe(true);
      expect(answer.structuredContent.code).toBe("SAVED_RESPONSE_UNREADABLE");
    } finally {
      answerFor = null;
    }
    expectNoCode();
  });

  const CLI_ONLY = "audit_link_code_cli_only";
  const overAssistant = async <T>(run: () => Promise<T>): Promise<T> => {
    route = "/mcp";
    try { return await run(); } finally { route = "/cli"; }
  };
  const expectRefused = (answer: ToolAnswer): void => {
    expect(answer.isError).toBe(true);
    expect(answer.structuredContent).toMatchObject({ code: "CONFLICT", detail: CLI_ONLY });
    expect(JSON.stringify(answer)).not.toContain(EMAIL);
    expect(answer._meta?.["comvenio/confirmation"]).toBeUndefined();
  };
  const REISSUE = `${BASE}/${assignmentId}/link/reissue`;

  test("over an AI assistant (/mcp) create and reissue are refused before any request; no preview, no code", async () => {
    nextCode = CODES.assistant;
    const before = sinks.upstream.length;
    await overAssistant(async () => {
      expectRefused(await quiet(domainToolName(ACTION), { input: createInput, idempotency_key: "45454545-4545-4545-8545-454545454541" }));
      expectRefused(await quiet(domainToolName(ACTION), { input: { operation: "reissue", assignment_id: assignmentId }, idempotency_key: "45454545-4545-4545-8545-454545454542" }));
    });
    expect(sinks.upstream).toHaveLength(before);
    expectNoCode();
  });

  test("a preview made over /cli and confirmed over /mcp writes nothing and gives no code; /cli goes on with a new preview", async () => {
    nextCode = CODES.assistant;
    const created = posts(BASE);
    const reissued = posts(REISSUE);
    for (const [input, key] of [
      [createInput, "46464646-4646-4646-8646-464646464641"], [{ operation: "reissue", assignment_id: assignmentId }, "46464646-4646-4646-8646-464646464642"],
    ] as Array<[Row, string]>) {
      const confirmation = await preview(input, key);
      expectRefused(await overAssistant(() => quiet("action_confirm", confirmation)));
    }
    expect([posts(BASE), posts(REISSUE)]).toEqual([created, reissued]);
    expectNoCode();
    // The key of the refused confirmation is free: the same step over /cli gives the code there.
    const { result } = await rpc("action_confirm", await preview({ operation: "reissue", assignment_id: assignmentId }, "46464646-4646-4646-8646-464646464642"));
    expect((result.structuredContent.result as { link: Row }).link.code).toBe(CODES.assistant);
    expect(posts(REISSUE)).toBe(reissued + 1);
    // And the finished step asked again over /mcp with the same key answers nothing of it.
    expectRefused(await overAssistant(() => quiet(domainToolName(ACTION), { input: { operation: "reissue", assignment_id: assignmentId }, idempotency_key: "46464646-4646-4646-8646-464646464642" })));
    expectNoCode();
  });

  test("over /mcp list, extend, end and device_remove stay possible, without a code", async () => {
    await overAssistant(async () => {
      const listed = await quiet(domainToolName(ACTION), { input: { operation: "list", kinds: ["LINK"] } });
      expect((listed.structuredContent.result as Row[])[0]).toMatchObject({ auditor_kind: "LINK" });
      for (const [input, key] of [
        [{ operation: "extend", assignment_id: assignmentId, valid_until: "2027-06-30" }, "47474747-4747-4747-8747-474747474741"],
        [{ operation: "end", assignment_id: assignmentId }, "47474747-4747-4747-8747-474747474742"],
        [{ operation: "device_remove", assignment_id: assignmentId, device_id: deviceId }, "47474747-4747-4747-8747-474747474743"],
      ] as Array<[Row, string]>) {
        const done = await quiet("action_confirm", await preview(input, key));
        expect(done.isError, String(input.operation)).not.toBe(true);
      }
      // The telemetry sink records /mcp requests.
      await Bun.sleep(20);
    });
    expectNoCode();
  });

  test("list, extend and end carry no code", async () => {
    const listed = await quiet(domainToolName(ACTION), { input: { operation: "list", kinds: ["ACCOUNT", "LINK"] } });
    expect((listed.structuredContent.result as Row[])[0]).toMatchObject({ auditor_kind: "LINK", auditor_email: EMAIL });
    for (const [input, key] of [
      [{ operation: "extend", assignment_id: assignmentId, valid_until: "2027-06-30" }, "44444444-4444-4444-8444-444444444441"],
      [{ operation: "end", assignment_id: assignmentId }, "44444444-4444-4444-8444-444444444442"],
    ] as Array<[Row, string]>) {
      const done = await quiet("action_confirm", await preview(input, key));
      expect(done.isError, String(input.operation)).not.toBe(true);
    }
    expectNoCode();
  });

  test("the store keeps no e-mail of any step, extend included", () => {
    const kept = sinks.store.filter((line) => line.startsWith("completeWrite ["));
    expect(kept.filter((line) => line.includes("2027-06-30")).length).toBeGreaterThan(0);
    expect(kept.filter((line) => line.includes(EMAIL))).toEqual([]);
  });

  test("an unknown outcome of create and reissue names the way: look first, then reissue; extend stays general", async () => {
    failWith = () => Response.json({ detail: "boom" }, { status: 500 });
    try {
      const unknown = async (input: Row, key: string) => {
        const answer = await quiet("action_confirm", await preview(input, key));
        expect(answer.isError, key).toBe(true);
        expect(answer.structuredContent.code, key).toBe("OUTCOME_UNKNOWN");
        return { ...answer.structuredContent, text: String(answer.content[0]?.text) } as Row & { text: string };
      };
      const created = await unknown(createInput, "48484848-4848-4848-8848-484848484841");
      expect(created.detail).toBe("audit_link_create_unknown");
      const similar = await unknown({ ...createInput, confirm_similar_name: true }, "48484848-4848-4848-8848-484848484842");
      expect(similar.detail).toBe("audit_link_create_unknown");
      const reissued = await unknown({ operation: "reissue", assignment_id: assignmentId }, "48484848-4848-4848-8848-484848484843");
      expect(reissued.detail).toBe("audit_link_reissue_unknown");
      for (const shown of [created, similar, reissued]) {
        for (const text of [String(shown.cause), shown.text]) {
          expect(text).toContain("comvenio finance run audit-assignment list --kinds LINK");
          expect(text).toContain("comvenio finance run audit-assignment reissue");
          expect(text.indexOf("list --kinds LINK")).toBeLessThan(text.indexOf("audit-assignment reissue"));
        }
        // The next step is the look, not the general "action call" below "do not create again".
        expect(shown.next_command).toBe("comvenio finance run audit-assignment list --kinds LINK");
        expect(shown.text).toContain("→ comvenio finance run audit-assignment list --kinds LINK");
        expect(shown.text).not.toContain("comvenio action call");
        expect(String(shown.cause)).toContain("mit neuem Idempotenzschlüssel");
        expect(JSON.stringify(shown)).not.toContain(EMAIL);
      }
      expect(String(created.cause)).toContain("--confirm-similar-name");
      const extended = await unknown({ operation: "extend", assignment_id: assignmentId, valid_until: "2027-06-30" }, "48484848-4848-4848-8848-484848484844");
      expect(extended).not.toHaveProperty("detail");
      expect(extended.next_command).toBe("comvenio action call <action-id> --input '<json>'");
      // The same key again: still the way, and nothing is sent a second time.
      const sent = posts(BASE);
      expect((await unknown(createInput, "48484848-4848-4848-8848-484848484841")).detail).toBe("audit_link_create_unknown");
      expect(posts(BASE)).toBe(sent);
    } finally {
      failWith = null;
    }
    expectNoCode();
  });

  test("the CLI shows the way of an unknown create in both languages", async () => {
    for (const lang of ["de", "en"] as const) {
      const rendered = renderPublicError({ code: "OUTCOME_UNKNOWN", lang, reason: "audit_link_create_unknown" });
      expect(rendered.cause).toContain("list --kinds LINK");
      expect(rendered.cause).toContain("reissue");
      expect(rendered.cause).toContain("--confirm-similar-name");
      for (const reason of ["audit_link_create_unknown", "audit_link_reissue_unknown"]) {
        const step = renderPublicError({ code: "OUTCOME_UNKNOWN", lang, reason });
        expect(step.cause, reason).toContain(lang === "de" ? "mit neuem Idempotenzschlüssel" : "with a new idempotency key");
        expect(step.next_command, reason).toBe("comvenio finance run audit-assignment list --kinds LINK");
        // Bound to its code: with another one the general step of that code stays.
        expect(renderPublicError({ code: "CONFLICT", lang, reason }).next_command, reason).toBe(renderPublicError({ code: "CONFLICT", lang }).next_command);
      }
    }
  });

  test("settings: a field the service dropped is reported as not taken over; the four-eyes rule ends only after a confirmation", async () => {
    const SETTINGS = domainToolName("cai.finance.23.settings");
    const puts = () => sinks.upstream.filter((line) => line.startsWith(`PUT /finance/clubs/${clubId}/finance-settings `));
    await overAssistant(async () => {
      const dropped = await quiet(SETTINGS, { input: { operation: "update", data: { audit_person_retention_years: 5 } }, idempotency_key: "50505050-5050-4050-8050-505050505051" });
      expect(dropped.isError).toBe(true);
      expect(dropped.structuredContent).toMatchObject({ code: "FIELD_NOT_SAVED" });
      expect(String(dropped.structuredContent.message)).toContain("audit_person_retention_years");
      const refused = await quiet(SETTINGS, { input: { operation: "update", data: { audit_link_four_eyes: false } }, idempotency_key: "50505050-5050-4050-8050-505050505052" });
      expect(refused.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "audit_link_four_eyes_off_confirm" });
      expect(puts()).toHaveLength(1);
      const shown = await quiet(SETTINGS, { input: { operation: "four_eyes_off" }, idempotency_key: "50505050-5050-4050-8050-505050505053" });
      expect(shown.structuredContent.widget).toBe("confirmation");
      expect(JSON.stringify(shown)).toContain("Vier-Augen-Prinzip");
      expect(puts()).toHaveLength(1);
      expect((await quiet("action_confirm", shown._meta?.["comvenio/confirmation"] as Row)).isError).not.toBe(true);
    });
    expect(puts()).toHaveLength(2);
    expect(puts()[1]).toEndWith('{"audit_link_four_eyes":false}');
  });

  test("a CLI from before the rule gets no confirmation for more time or the end of the four-eyes rule", async () => {
    const before = sinks.upstream.filter((line) => /^(?:POST|PUT) /u.test(line)).length;
    for (const [n, action, input] of [[1, ACTION, { operation: "extend", assignment_id: assignmentId, valid_until: "2027-06-30" }], [2, "cai.finance.23.settings", { operation: "four_eyes_off" }]] as Array<[number, string, Row]>) {
      const call = (key: number) => quiet(domainToolName(action), { input, idempotency_key: `5151515${key}-5151-4151-8151-51515151515${n}` });
      olderCli = true;
      const refused = await call(1).finally(() => { olderCli = false; });
      expect(refused.structuredContent, action).toMatchObject({ code: "CONFLICT", detail: expect.stringMatching(/^cli_update_required: Es wurde nichts geschrieben\. .+ Das CLI bitte aktualisieren/u) });
      expect(refused._meta?.["comvenio/confirmation"], action).toBeUndefined();
      expect((await call(2))._meta?.["comvenio/confirmation"], action).toBeDefined();
    }
    expect(sinks.upstream.filter((line) => /^(?:POST|PUT) /u.test(line))).toHaveLength(before);
  });

  test("a second attempt with a similar name shows whose assignment is there", async () => {
    failWith = () => Response.json({ detail: "audit_auditor_name_similar: A similar name", similar_to: ["Erika Muster"] }, { status: 409 });
    try {
      const answer = await quiet("action_confirm", await preview(createInput, "49494949-4949-4949-8949-494949494941"));
      expect(answer.structuredContent).toMatchObject({ code: "CONFLICT", detail: "audit_auditor_name_similar" });
      expect(JSON.stringify(answer.structuredContent.notes)).toContain("Erika Muster");
      expect(String(answer.content[0]?.text)).toContain("Erika Muster");
    } finally {
      failWith = null;
    }
  });

  test("the CLI prints the code of a reissue once and hands it to no sink", async () => {
    nextCode = CODES.cli;
    const client = new CliConnectorClient({
      endpoint: "https://mcpdev.comvenio.app/cli", access_token: "cli-token",
      fetch: ((_input: unknown, init?: RequestInit) => fetch(`${baseUrl}/cli`, init)) as typeof fetch,
    });
    const answer = JSON.stringify(await runHub(client, "audit-assignment", "reissue", { input: JSON.stringify({ assignment_id: assignmentId }) }));
    expect(answer.split(CODES.cli)).toHaveLength(2);
    expectNoCode();
  });

  test("every sink was really used, so the search is no empty one", () => {
    for (const sink of ["store", "upstream", "answers"] as const) expect(sinks[sink].length, sink).toBeGreaterThan(5);
    expect(sinks.telemetry.length).toBeGreaterThan(0);
  });
});
