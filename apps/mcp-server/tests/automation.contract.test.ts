import { describe, expect, test } from "bun:test";

import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";

const clubId = "11111111-1111-4111-8111-111111111111";
const departmentId = "22222222-2222-4222-8222-222222222222";
const automationId = "33333333-3333-4333-8333-333333333333";
const runId = "44444444-4444-4444-8444-444444444444";
const userId = "55555555-5555-4555-8555-555555555555";

const routes = [
  ["cai.club.16.automation_list", "GET", "/automations/{club_id}", "read"],
  ["cai.club.17.automation_options", "GET", "/automations/{club_id}/options", "read"],
  ["cai.club.18.automation_show", "GET", "/automations/{club_id}/{automation_id}", "read"],
  ["cai.club.19.automation_runs", "GET", "/automations/{club_id}/{automation_id}/runs", "read"],
  ["cai.club.20.automation_create", "POST", "/automations/{club_id}", "critical_write"],
  ["cai.club.21.automation_update", "PATCH", "/automations/{club_id}/{automation_id}", "critical_write"],
  ["cai.club.22.automation_pause", "POST", "/automations/{club_id}/{automation_id}/pause", "reversible_write"],
  ["cai.club.23.automation_resume", "POST", "/automations/{club_id}/{automation_id}/resume", "reversible_write"],
  ["cai.club.24.automation_run", "POST", "/automations/{club_id}/{automation_id}/run", "critical_write"],
  ["cai.club.25.automation_delete", "DELETE", "/automations/{club_id}/{automation_id}", "critical_write"],
] as const;

const automation = {
  id: automationId, club_id: clubId, kind: "club", department_id: null, owner_user_id: null,
  name: "Wochenvorschau Verein", capability_id: "weekly_preview.create",
  args: { department_id: departmentId, team_ids: [], range: "next_week", telegram: false },
  trigger: { type: "schedule", rrule: "FREQ=WEEKLY;BYDAY=FR;BYHOUR=17;BYMINUTE=0", timezone: "Europe/Berlin" },
  output: { type: "channel", department_id: null }, approval_mode: "click", objection_hours: null,
  enabled: true, paused_reason: null, failure_streak: 0, next_run_at: "2026-10-09T15:00:00+00:00",
  last_run_at: null, runs_today: 0, last_run: null, version: 3,
  created_by: userId, updated_by: userId,
  created_at: "2026-10-01T10:00:00+00:00", updated_at: "2026-10-02T10:00:00+00:00",
};

describe("Automatisierungen over OAuth (automatisierungen-07, cai.club.16–25)", () => {
  test("TC-01: ten actions on the routes of 01 with scope and risk of §4", () => {
    for (const [id, method, path, risk] of routes) {
      const definition = K7_ACTION_DEFINITIONS[id as keyof typeof K7_ACTION_DEFINITIONS];
      expect(definition.domain).toBe("club");
      expect(definition.backend_routes).toEqual([
        { route_id: null, method, service: "ai", normalized_path_template: path, purpose: method === "GET" ? "read" : "mutation" },
      ]);
      expect(definition.risk_class).toBe(risk);
      expect(definition.required_scopes).toEqual([risk === "read" ? "club.read" : "club.write"]);
      expect(definition.confirmation).toBe(risk === "critical_write" ? "required" : "none");
      expect(definition.publication_state).toBe("implemented");
    }
  });

  test("create takes the fields of AutomationCreate and refuses unknown ones before the service", () => {
    const schema = K7_ACTION_SCHEMAS["cai.club.20.automation_create"].input;
    const input = { club_id: clubId, automation: { kind: "club", name: "Wochenvorschau", capability_id: "weekly_preview.create", trigger: { type: "manual" } } };
    expect(schema.parse(input)).toEqual(input);
    expect(() => schema.parse({ ...input, automation: { ...input.automation, approve: true } })).toThrow();
    expect(() => schema.parse({ ...input, automation: { ...input.automation, kind: "team" } })).toThrow();
    expect(() => schema.parse({ ...input, automation: { ...input.automation, trigger: { type: "cron" } } })).toThrow();
    expect(() => schema.parse({ ...input, automation: { ...input.automation, objection_hours: 49 } })).toThrow();
  });

  test("update needs expected_version and at least one change", () => {
    const schema = K7_ACTION_SCHEMAS["cai.club.21.automation_update"].input;
    expect(() => schema.parse({ club_id: clubId, automation_id: automationId, changes: { name: "Neu" } })).toThrow();
    expect(() => schema.parse({ club_id: clubId, automation_id: automationId, changes: { expected_version: 3 } })).toThrow();
    expect(schema.parse({ club_id: clubId, automation_id: automationId, changes: { expected_version: 3, enabled: false } }))
      .toEqual({ club_id: clubId, automation_id: automationId, changes: { expected_version: 3, enabled: false } });
  });

  test("delete needs expected_version; pause and resume take it optionally", () => {
    expect(() => K7_ACTION_SCHEMAS["cai.club.25.automation_delete"].input.parse({ club_id: clubId, automation_id: automationId })).toThrow();
    expect(K7_ACTION_SCHEMAS["cai.club.22.automation_pause"].input.parse({ club_id: clubId, automation_id: automationId }))
      .toEqual({ club_id: clubId, automation_id: automationId });
    expect(() => K7_ACTION_SCHEMAS["cai.club.23.automation_resume"].input.parse({ club_id: clubId, automation_id: automationId, approve: true })).toThrow();
  });

  test("the answers keep the automation and its runs and drop the authors", () => {
    const shown = K7_ACTION_SCHEMAS["cai.club.18.automation_show"].output.parse(automation) as Record<string, unknown>;
    expect(shown.version).toBe(3);
    expect(shown).not.toHaveProperty("created_by");
    const run = { id: runId, automation_id: automationId, trigger_type: "manual", state: "awaiting_approval", created_at: "2026-10-06T10:00:00+00:00" };
    const runs = K7_ACTION_SCHEMAS["cai.club.19.automation_runs"].output.parse({ items: [run] }) as { items: Array<Record<string, unknown>> };
    expect(runs.items[0]?.state).toBe("awaiting_approval");
    expect(K7_ACTION_SCHEMAS["cai.club.24.automation_run"].output.parse(run)).toEqual(run);
    const list = K7_ACTION_SCHEMAS["cai.club.16.automation_list"].output.parse({ items: [] }) as { items: unknown[] };
    expect(list.items).toEqual([]);
  });

  test("each handler calls its route of 01 with query and body where the service reads them", async () => {
    const { K7_ACTION_HANDLERS } = await import("../src/tools/identity-club-member-team-role/handlers.ts");
    const base = `/automations/${clubId}`;
    const one = `${base}/${automationId}`;
    const cases: Array<[keyof typeof K7_ACTION_SCHEMAS, Record<string, unknown>, Record<string, unknown>]> = [
      ["cai.club.16.automation_list", { club_id: clubId, kind: "club", department_id: departmentId, capability_id: "weekly_preview.create" },
        { method: "GET", path: base, query: { kind: "club", department_id: departmentId, capability_id: "weekly_preview.create" } }],
      ["cai.club.17.automation_options", { club_id: clubId, kind: "personal", capability_id: "weekly_preview.create" },
        { method: "GET", path: `${base}/options`, query: { kind: "personal", capability_id: "weekly_preview.create" } }],
      ["cai.club.18.automation_show", { club_id: clubId, automation_id: automationId }, { method: "GET", path: one }],
      ["cai.club.19.automation_runs", { club_id: clubId, automation_id: automationId }, { method: "GET", path: `${one}/runs` }],
      ["cai.club.20.automation_create", { club_id: clubId, automation: { kind: "personal", name: "N", capability_id: "c", trigger: { type: "manual" } } },
        { method: "POST", path: base, body: { kind: "personal", name: "N", capability_id: "c", trigger: { type: "manual" } } }],
      ["cai.club.21.automation_update", { club_id: clubId, automation_id: automationId, changes: { expected_version: 3, enabled: false } },
        { method: "PATCH", path: one, body: { expected_version: 3, enabled: false } }],
      // event-wochenvorschau v1.2 W13 S5: with args, the ranges this CLI knows travel along.
      ["cai.club.21.automation_update", { club_id: clubId, automation_id: automationId, changes: { expected_version: 3, args: { range: "weekend" } } },
        { method: "PATCH", path: one, body: { expected_version: 3, args: { range: "weekend" }, known_ranges: ["next_week", "next_7_days", "this_week", "today", "weekend"] } }],
      ["cai.club.22.automation_pause", { club_id: clubId, automation_id: automationId },
        { method: "POST", path: `${one}/pause`, query: {} }],
      ["cai.club.23.automation_resume", { club_id: clubId, automation_id: automationId, expected_version: 5 },
        { method: "POST", path: `${one}/resume`, query: { expected_version: "5" } }],
      ["cai.club.24.automation_run", { club_id: clubId, automation_id: automationId, idempotency_key: "k-1" },
        { method: "POST", path: `${one}/run`, body: { idempotency_key: "k-1" } }],
      ["cai.club.25.automation_delete", { club_id: clubId, automation_id: automationId, expected_version: 3 },
        { method: "DELETE", path: one, query: { expected_version: "3" } }],
    ];
    for (const [id, raw, expected] of cases) {
      const handler = K7_ACTION_HANDLERS[id];
      if (!handler) throw new Error(`Missing handler ${id}`);
      type Args = Parameters<typeof handler>;
      const context = { club_id: clubId } as unknown as Args[1];
      const calls: Array<Record<string, unknown>> = [];
      // DELETE answers 204 without a body; the client returns null then.
      const client = { request: async (request: Record<string, unknown>) => { calls.push(request); return null; } } as unknown as Args[2];
      const result = await handler(K7_ACTION_SCHEMAS[id].input.parse(raw) as Args[0], context, client);
      expect(calls).toEqual([{ service: "ai", context, ...expected }]);
      if (id === "cai.club.25.automation_delete") expect(result).toEqual({ deleted: true, id: automationId });
    }
  });

  test("TC-07: a stale version reaches the action answer as CONFLICT with live_version", async () => {
    const { createComvenioApiClient } = await import("@comvenio/comvenio-client");
    const { createK7ToolSets } = await import("../src/tools/identity-club-member-team-role/tool-sets.ts");
    const { publicToolError } = await import("../src/public-tool-error.ts");
    const context = {
      request_id: "66666666-6666-4666-8666-666666666666", surface: "cli", provider: null, subject_id: userId,
      oauth_grant_id: "77777777-7777-4777-8777-777777777777", club_id: clubId, department_id: null,
      scopes: ["club.read", "club.write"], capability_version: "A".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
    } as const;
    const snapshot = {
      subject_id: userId, member_id: runId, club_id: clubId, department_ids: [], permissions: {}, sources: [],
      capability_version: context.capability_version, generated_at: new Date().toISOString(),
      observed_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString(),
    };
    const sent: Array<{ method: string; path: string; body: unknown }> = [];
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://apidev.comvenio.app" }, {
      fetch: async (url, init) => {
        sent.push({ method: String(init?.method), path: new URL(String(url)).pathname, body: init?.body ? JSON.parse(String(init.body)) : null });
        return Response.json({ detail: "automation_changed", live_version: 4 }, { status: 409 });
      },
    });
    const club = createK7ToolSets({ client, write_safety: { async execute(_request, mutation) { return mutation(); } } }).club;
    let caught: unknown = null;
    try {
      await club.execute({
        action_id: "cai.club.21.automation_update",
        input: { club_id: clubId, automation_id: automationId, changes: { expected_version: 3, enabled: false } },
        context: context as never,
        capability_snapshot: snapshot as never,
      });
    } catch (error) { caught = error; }
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: "PATCH", body: { expected_version: 3, enabled: false } });
    expect(sent[0]!.path).toEndWith(`/automations/${clubId}/${automationId}`);
    const answer = publicToolError(context as never, "https://mcp.comvenio.app", caught, "write");
    expect(answer.structuredContent).toMatchObject({ code: "CONFLICT", detail: "automation_changed (live_version: 4)" });
    expect((answer.content[0] as { text: string }).text).toContain("Grund: automation_changed (live_version: 4)");
  });

  test("options require the kind", () => {
    const schema = K7_ACTION_SCHEMAS["cai.club.17.automation_options"].input;
    expect(() => schema.parse({ club_id: clubId })).toThrow();
    expect(schema.parse({ club_id: clubId, kind: "personal" })).toEqual({ club_id: clubId, kind: "personal" });
  });

  // event-wochenvorschau v1.2 W4.4, W13 S5, S10: the ai-service refuses args of a client that does
  // not know the stored range with 409 {"detail": "automation_changed", "reason": "automation_client_outdated"}.
  test("S5: an outdated-client 409 reaches the person as its own reload sentence", async () => {
    const { createComvenioApiClient } = await import("@comvenio/comvenio-client");
    const { createK7ToolSets } = await import("../src/tools/identity-club-member-team-role/tool-sets.ts");
    const { publicToolError } = await import("../src/public-tool-error.ts");
    const context = {
      request_id: "66666666-6666-4666-8666-666666666666", surface: "cli", provider: null, subject_id: userId,
      oauth_grant_id: "77777777-7777-4777-8777-777777777777", club_id: clubId, department_id: null,
      scopes: ["club.read", "club.write"], capability_version: "A".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
    } as const;
    const snapshot = {
      subject_id: userId, member_id: runId, club_id: clubId, department_ids: [], permissions: {}, sources: [],
      capability_version: context.capability_version, generated_at: new Date().toISOString(),
      observed_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString(),
    };
    const sent: Array<{ body: unknown }> = [];
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://apidev.comvenio.app" }, {
      fetch: async (_url, init) => {
        sent.push({ body: init?.body ? JSON.parse(String(init.body)) : null });
        return Response.json({ detail: "automation_changed", reason: "automation_client_outdated" }, { status: 409 });
      },
    });
    const club = createK7ToolSets({ client, write_safety: { async execute(_request, mutation) { return mutation(); } } }).club;
    let caught: unknown = null;
    try {
      await club.execute({
        action_id: "cai.club.21.automation_update",
        input: { club_id: clubId, automation_id: automationId, changes: { expected_version: 3, args: { range: "next_week" } } },
        context: context as never,
        capability_snapshot: snapshot as never,
      });
    } catch (error) { caught = error; }
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toMatchObject({ known_ranges: ["next_week", "next_7_days", "this_week", "today", "weekend"] });
    const answer = publicToolError(context as never, "https://mcp.comvenio.app", caught, "write", "cai.club.21.automation_update");
    expect(answer.structuredContent).toMatchObject({ code: "CONFLICT", detail: "automation_client_outdated" });
    const text = (answer.content[0] as { text: string }).text;
    expect(text).toContain("Bitte lade die Automatisierung neu");
    expect(text).not.toContain("automation_changed");
  });

  test("S5: a plain stale version stays automation_changed with live_version", async () => {
    const { createComvenioApiClient } = await import("@comvenio/comvenio-client");
    const { K7_ACTION_HANDLERS } = await import("../src/tools/identity-club-member-team-role/handlers.ts");
    const handler = K7_ACTION_HANDLERS["cai.club.21.automation_update"]!;
    type Args = Parameters<typeof handler>;
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://apidev.comvenio.app" }, {
      fetch: async () => Response.json({ detail: "automation_changed", live_version: 4 }, { status: 409 }),
    });
    const context = {
      request_id: "66666666-6666-4666-8666-666666666666", surface: "cli", provider: null, subject_id: userId,
      oauth_grant_id: "77777777-7777-4777-8777-777777777777", club_id: clubId, department_id: null,
      scopes: ["club.read", "club.write"], capability_version: "A".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
    } as unknown as Args[1];
    const input = K7_ACTION_SCHEMAS["cai.club.21.automation_update"].input.parse({ club_id: clubId, automation_id: automationId, changes: { expected_version: 3, name: "Neu" } });
    const caught = await handler(input as Args[0], context, client as unknown as Args[2]).then(() => null, (error: unknown) => error);
    expect(caught).toMatchObject({ code: "CONFLICT", detail: "automation_changed (live_version: 4)" });
  });

  // event-wochenvorschau v1.2 W5.2, W13 S1, S10: saving weekend is refused with 422
  // {"detail": "capability_input_invalid", "field": "range", "reason": …}; each reason gets its own sentence.
  for (const [reason, sentence] of [
    ["weekend_club_only", "Das Wochenende gibt es bisher nur für Vereinsautomatisierungen."],
    ["weekend_not_switched", "Die Wochenendvorschau gibt es für diesen Verein noch nicht."],
  ] as const) {
    for (const actionId of ["cai.club.20.automation_create", "cai.club.21.automation_update"] as const) {
      test(`S10: ${actionId} 422 ${reason} reaches the person as its fixed sentence`, async () => {
        const { createComvenioApiClient } = await import("@comvenio/comvenio-client");
        const { K7_ACTION_HANDLERS } = await import("../src/tools/identity-club-member-team-role/handlers.ts");
        const { publicToolError } = await import("../src/public-tool-error.ts");
        const handler = K7_ACTION_HANDLERS[actionId]!;
        type Args = Parameters<typeof handler>;
        const context = {
          request_id: "66666666-6666-4666-8666-666666666666", surface: "cli", provider: null, subject_id: userId,
          oauth_grant_id: "77777777-7777-4777-8777-777777777777", club_id: clubId, department_id: null,
          scopes: ["club.read", "club.write"], capability_version: "A".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
        } as unknown as Args[1];
        const client = createComvenioApiClient({ gatewayBaseUrl: "https://apidev.comvenio.app" }, {
          fetch: async () => Response.json({ detail: "capability_input_invalid", field: "range", reason }, { status: 422 }),
        });
        const raw = actionId === "cai.club.20.automation_create"
          ? { club_id: clubId, automation: { kind: "personal", name: "N", capability_id: "weekly_preview.create", trigger: { type: "manual" }, args: { range: "weekend" } } }
          : { club_id: clubId, automation_id: automationId, changes: { expected_version: 3, args: { range: "weekend" } } };
        const input = K7_ACTION_SCHEMAS[actionId].input.parse(raw);
        const caught = await handler(input as Args[0], context, client as unknown as Args[2]).then(() => null, (error: unknown) => error);
        expect(caught).toMatchObject({ code: "VALIDATION_FAILED", detail: reason });
        const answer = publicToolError(context as never, "https://mcp.comvenio.app", caught, "write", actionId);
        expect(answer.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: reason });
        const text = (answer.content[0] as { text: string }).text;
        expect(text).toContain(sentence);
        expect(text).not.toContain("capability_input_invalid");
      });
    }
  }

  test("S10: another capability_input_invalid stays as it was", async () => {
    const { createComvenioApiClient } = await import("@comvenio/comvenio-client");
    const { K7_ACTION_HANDLERS } = await import("../src/tools/identity-club-member-team-role/handlers.ts");
    const handler = K7_ACTION_HANDLERS["cai.club.21.automation_update"]!;
    type Args = Parameters<typeof handler>;
    const context = {
      request_id: "66666666-6666-4666-8666-666666666666", surface: "cli", provider: null, subject_id: userId,
      oauth_grant_id: "77777777-7777-4777-8777-777777777777", club_id: clubId, department_id: null,
      scopes: ["club.read", "club.write"], capability_version: "A".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
    } as unknown as Args[1];
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://apidev.comvenio.app" }, {
      fetch: async () => Response.json({ detail: "capability_input_invalid", field: "range" }, { status: 422 }),
    });
    const input = K7_ACTION_SCHEMAS["cai.club.21.automation_update"].input.parse({ club_id: clubId, automation_id: automationId, changes: { expected_version: 3, args: { range: "x" } } });
    const caught = await handler(input as Args[0], context, client as unknown as Args[2]).then(() => null, (error: unknown) => error);
    expect(caught).toMatchObject({ code: "VALIDATION_FAILED", detail: "capability_input_invalid (field: range)" });
  });
});
