// Contract shift-confirmation v1 (accepted by Tom 2026-12-11, DEV only), CLI part (§ 10, § 11, § 12
// row comvenio-cli, SC-A11):
// - cai.task.05/07 and cai.task.06 (bulk) take self_takeover; the answer keeps self_takeover and
//   besetzung as the task-service sends them (the CLI computes nothing, § 4).
// - cai.task.08.assign sends the query parameter zustaende=1 (never a header, SC-A7) and answers the
//   assignment with state and bestaetigt_durch; an answer without state (older service) passes (§ 11).
// - cai.task.12 list/show keep state, bestaetigt_durch and state_changed_at, also in assignments
//   embedded in a task (privacy.ts); new operations confirm (§ 3.3), reject (§ 3.4a, answer
//   {rejected: true, id}) and respond (§ 3.2, 204 → {declined: true, id}).
// - Every new write sends exactly one write request. A saved write whose answer has another form is
//   SAVED_RESPONSE_UNREADABLE with the id of the assignment, never OUTCOME_UNKNOWN, never a second write.
// - The refusals of § 3 (409 anfrage_noetig, schicht_voll, zustand_passt_nicht, schicht_begonnen,
//   schicht_vorbei, …, 403 einteilung_nur_planer, 404 mitglied_unbekannt) reach the person with
//   their reason.
// The task-service is built in parallel: every answer here is a sample of the contract's forms.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { CapabilitySnapshot } from "@comvenio/auth";
import { createComvenioApiClient, isConnectorError } from "@comvenio/comvenio-client";
import { publicReasonSentence, type RequestContext } from "@comvenio/connector-contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { domainToolName } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";
import { K10_ACTION_DEFINITIONS } from "../src/tools/booking-object-task/definitions.ts";
import { executeK10Operation } from "../src/tools/booking-object-task/handlers.ts";
import { K10_ACTION_SCHEMAS } from "../src/tools/booking-object-task/schemas.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
type Args = Parameters<typeof executeK10Operation>;
const ASSIGNMENT = "cai.task.12.assignment_list_show_update_delete" as const;

// Test identifiers, not real ones.
const club = "a1a1a1a1-1111-4111-8111-111111111111";
const task = "b1b1b1b1-1111-4111-8111-111111111111";
const context = "b2b2b2b2-2222-4222-8222-222222222222";
const assignment = "c1c1c1c1-1111-4111-8111-111111111111";
const otherAssignment = "c2c2c2c2-2222-4222-8222-222222222222";
const member = "d1d1d1d1-1111-4111-8111-111111111111";
const subject = "e1e1e1e1-1111-4111-8111-111111111111";
const k10Context = { club_id: club, request_id: "synthetic" } as Args[3];

/** § 4 example: soll 4, obergrenze 5; angefragt null for a person without manage_tasks. */
const besetzung = { soll: 4, obergrenze: 5, bestaetigt: 2, eingeladen: 1, angefragt: null, fehlt: 2, frei: 2, buchbar: true, self_takeover: false };
const shift = (extra: Record<string, unknown> = {}) => ({
  id: task, club_id: club, title: "Schank Samstag", system_task_type: "assign_shift", task_context_id: context,
  required_assignees: 4, max_assignees: 5, self_takeover: false, besetzung, ...extra,
});
const assignmentRow = (extra: Record<string, unknown> = {}) => ({
  id: assignment, task_id: task, member_id: member, club_id: club, is_responsible: false,
  state: "requested", bestaetigt_durch: null, state_changed_at: "2026-12-11T18:00:00Z", ...extra,
});

function k10Client(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return answer === "__204__" ? null : answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (action: Args[0], raw: Record<string, unknown>) => K10_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw });
async function run(action: Args[0], operation: string, raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K10_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = k10Client(answers);
  const result = await executeK10Operation(action, operation, input, k10Context, client);
  expect(K10_ACTION_SCHEMAS[action].output.safeParse(result).success).toBe(true);
  return { result: result as any, requests };
}
const writes = (requests: any[]) => requests.filter((r) => r.method !== "GET");

describe("§ 2, § 10: self_takeover on create, bulk and update; besetzung in the answer", () => {
  test("create sends self_takeover and answers self_takeover and besetzung unchanged", async () => {
    const { result, requests } = await run("cai.task.05.create", "create", { task: { title: "Schank Samstag", task_context_id: context, system_task_type: "assign_shift", self_takeover: true } }, {
      "POST /tasks/": shift({ self_takeover: true, besetzung: { ...besetzung, self_takeover: true } }),
    });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0].body).toMatchObject({ title: "Schank Samstag", self_takeover: true, club_id: club });
    expect(result.self_takeover).toBe(true);
    expect(result.besetzung).toEqual({ ...besetzung, self_takeover: true });
  });

  test("without self_takeover nothing is sent for it (the service keeps false, only planners may send it)", async () => {
    const { requests } = await run("cai.task.05.create", "create", { task: { title: "Aufgabe", task_context_id: context } }, { "POST /tasks/": shift() });
    expect("self_takeover" in writes(requests)[0].body).toBe(false);
  });

  test("update sends self_takeover; self_takeover must be a boolean", async () => {
    const { result, requests } = await run("cai.task.07.update", "update", { task_id: task, changes: { self_takeover: false } }, { [`PUT /tasks/${task}`]: shift() });
    expect(writes(requests)[0].body).toEqual({ self_takeover: false });
    expect(result.besetzung).toEqual(besetzung);
    expect(parse("cai.task.07.update", { task_id: task, changes: { self_takeover: "ja" } }).success).toBe(false);
  });

  test("bulk takes self_takeover per task and answers besetzung per shift", async () => {
    const { result, requests } = await run("cai.task.06.bulk", "create", {
      items: [{ task: { title: "Schank", task_context_id: context, system_task_type: "assign_shift", self_takeover: true }, assignments: [{ member_id: member }] }],
    }, { "POST /tasks/bulk": [shift({ self_takeover: true }), { id: context, club_id: club, title: "Ohne Schicht", system_task_type: "none" }] });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0].body.items[0].task).toMatchObject({ self_takeover: true, club_id: club });
    expect(result[0].besetzung).toEqual(besetzung);
    expect(result[1].besetzung).toBeUndefined();
  });

  test("show passes besetzung unchanged, angefragt null stays null (never 0)", async () => {
    const { result } = await run("cai.task.02.show", "show", { task_id: task }, { [`GET /tasks/${task}`]: shift() });
    expect(result.besetzung).toEqual(besetzung);
    expect(result.besetzung.angefragt).toBeNull();
  });
});

describe("§ 4, § 5, SC-A11: state and bestaetigt_durch stay in the field selection (privacy.ts)", () => {
  test("assignments embedded in a task keep state, bestaetigt_durch and state_changed_at", async () => {
    const { result } = await run("cai.task.02.show", "show", { task_id: task }, {
      [`GET /tasks/${task}`]: shift({ assignments: [assignmentRow({ state: "confirmed", bestaetigt_durch: "bestand", user_id: "x", created_by: "y" })] }),
    });
    expect(result.assignments).toEqual([{
      assignment_id: assignment, task_id: task, member_id: member, is_responsible: false,
      state: "confirmed", bestaetigt_durch: "bestand", state_changed_at: "2026-12-11T18:00:00Z",
    }]);
  });

  test("the task list keeps them as well", async () => {
    const { result } = await run("cai.task.01.list", "list", { operation: "list" }, {
      [`GET /tasks/by-club/${club}`]: [shift({ assignments: [assignmentRow({ state: "invited" })] })],
    });
    expect(result[0].assignments[0]).toMatchObject({ state: "invited", bestaetigt_durch: null });
    expect(result[0].besetzung).toEqual(besetzung);
  });

  test("cai.task.12 list and show answer state and bestaetigt_durch", async () => {
    const listed = await run(ASSIGNMENT, "list", { operation: "list", task_id: task }, {
      [`GET /task-assignments/by-task/${task}`]: [assignmentRow(), assignmentRow({ id: otherAssignment, state: "confirmed", bestaetigt_durch: "uebernahme" })],
    });
    expect(listed.result.map((row: any) => [row.state, row.bestaetigt_durch])).toEqual([["requested", null], ["confirmed", "uebernahme"]]);
    const shown = await run(ASSIGNMENT, "show", { operation: "show", assignment_id: assignment }, { [`GET /task-assignments/${assignment}`]: assignmentRow({ state: "invited" }) });
    expect(shown.result).toMatchObject({ state: "invited", bestaetigt_durch: null, state_changed_at: "2026-12-11T18:00:00Z" });
  });

  test("update sends is_responsible only and answers the unchanged state", async () => {
    const { result, requests } = await run(ASSIGNMENT, "update", { operation: "update", assignment_id: assignment, is_responsible: true }, {
      [`PUT /task-assignments/${assignment}`]: assignmentRow({ is_responsible: true, state: "invited" }),
    });
    expect(writes(requests)[0].body).toEqual({ is_responsible: true });
    expect(result.state).toBe("invited");
  });
});

describe("§ 3.1, § 10: cai.task.08.assign sends zustaende=1 as query parameter", () => {
  test("one POST with query zustaende=1, no header, the body as before; the answer names state", async () => {
    const { result, requests } = await run("cai.task.08.assign", "assign", { task_id: task, assignment: { member_id: member } }, {
      "POST /task-assignments/": assignmentRow({ state: "requested" }),
    });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0].query).toEqual({ zustaende: "1" });
    expect(writes(requests)[0].headers).toBeUndefined();
    expect(writes(requests)[0].body).toEqual({ member_id: member, is_responsible: false, task_id: task, club_id: club });
    expect(result).toMatchObject({ id: assignment, state: "requested", bestaetigt_durch: null });
  });

  test("an older service without state: the answer passes as it is (§ 11, entered)", async () => {
    const { result } = await run("cai.task.08.assign", "assign", { task_id: task, assignment: { member_id: member } }, {
      "POST /task-assignments/": { id: assignment, task_id: task, member_id: member, club_id: club, is_responsible: false },
    });
    expect(result.id).toBe(assignment);
    expect(result.state).toBeUndefined();
  });
});

describe("§ 3.2, § 3.3, § 3.4a, § 10: confirm, reject, respond", () => {
  test("confirm: one POST …/bestaetigen, answers the assignment", async () => {
    const { result, requests } = await run(ASSIGNMENT, "confirm", { operation: "confirm", assignment_id: assignment }, {
      [`POST /task-assignments/${assignment}/bestaetigen`]: assignmentRow({ state: "confirmed", bestaetigt_durch: "anfrage_bestaetigt" }),
    });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0]).toMatchObject({ method: "POST", service: "task", path: `/task-assignments/${assignment}/bestaetigen` });
    expect(result).toMatchObject({ id: assignment, state: "confirmed", bestaetigt_durch: "anfrage_bestaetigt" });
  });

  test("reject: one POST …/ablehnen, answers {rejected: true, id}", async () => {
    for (const answer of ["__204__", { id: assignment, deleted: true }]) {
      const { result, requests } = await run(ASSIGNMENT, "reject", { operation: "reject", assignment_id: assignment }, {
        [`POST /task-assignments/${assignment}/ablehnen`]: answer,
      });
      expect(writes(requests)).toHaveLength(1);
      expect(writes(requests)[0].path).toBe(`/task-assignments/${assignment}/ablehnen`);
      expect(result).toEqual({ rejected: true, id: assignment });
    }
  });

  test("respond true: one POST …/antwort with {zusage: true}, answers the assignment", async () => {
    const { result, requests } = await run(ASSIGNMENT, "respond", { operation: "respond", assignment_id: assignment, zusage: true }, {
      [`POST /task-assignments/${assignment}/antwort`]: assignmentRow({ state: "confirmed", bestaetigt_durch: "zusage" }),
    });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0].body).toEqual({ zusage: true });
    expect(result).toMatchObject({ state: "confirmed", bestaetigt_durch: "zusage" });
  });

  test("respond false: 204 is „abgesagt“ – {declined: true, id}", async () => {
    const { result, requests } = await run(ASSIGNMENT, "respond", { operation: "respond", assignment_id: assignment, zusage: false }, {
      [`POST /task-assignments/${assignment}/antwort`]: "__204__",
    });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0].body).toEqual({ zusage: false });
    expect(result).toEqual({ declined: true, id: assignment });
  });

  test("respond needs zusage as a boolean; confirm and reject take only the assignment id", () => {
    expect(parse(ASSIGNMENT, { operation: "respond", assignment_id: assignment }).success).toBe(false);
    expect(parse(ASSIGNMENT, { operation: "respond", assignment_id: assignment, zusage: "ja" }).success).toBe(false);
    expect(parse(ASSIGNMENT, { operation: "confirm", assignment_id: assignment, state: "confirmed" }).success).toBe(false);
    expect(parse(ASSIGNMENT, { operation: "reject", assignment_id: "nope" }).success).toBe(false);
  });

  test("the definitions: routes, risk and rights", () => {
    const ops = K10_ACTION_DEFINITIONS[ASSIGNMENT].operations;
    const routes = (name: string) => ops[name]!.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template}`);
    expect(routes("confirm")).toEqual(["POST task /task-assignments/{assignment_id}/bestaetigen"]);
    expect(routes("reject")).toEqual(["POST task /task-assignments/{assignment_id}/ablehnen"]);
    expect(routes("respond")).toEqual(["POST task /task-assignments/{assignment_id}/antwort"]);
    expect(ops.confirm!.permission_policy.any_of).toEqual(["task_manage", "manage_tasks"]);
    expect(ops.reject!.permission_policy.any_of).toEqual(["task_manage", "manage_tasks"]);
    expect(ops.respond!.permission_policy.owner_or_self_allowed).toBe(true);
    expect(ops.reject!.risk_class).toBe("critical_write");
    expect(ops.confirm!.risk_class).toBe("reversible_write");
    expect(ops.respond!.risk_class).toBe("reversible_write");
  });
});

describe("§ 3, SC-A11: the refusals reach the person with their reason", () => {
  const rc = (): RequestContext => ({
    request_id: "f1f1f1f1-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic",
    subject_id: subject, oauth_grant_id: "f2f2f2f2-2222-4222-8222-222222222222",
    club_id: club, department_id: null, scopes: ["task.read", "task.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
  });
  async function refusedWith(status: number, body: unknown) {
    const fetchImpl = (async () => Response.json(body, { status })) as unknown as typeof fetch;
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test" }, { fetch: fetchImpl });
    return client.request({ method: "POST", service: "task", path: "/task-assignments/", context: rc(), body: {} }).then(() => null, (e) => e);
  }
  const CONFLICTS = ["ueberschneidung", "anfrage_noetig", "schicht_voll", "zustand_passt_nicht", "schicht_begonnen", "schicht_vorbei", "schicht_abgesagt", "schicht_abgeschlossen", "keine_schicht", "typwechsel_mit_einteilungen"];

  test("each 409 code of § 3 is kept, in all three forms of the body, and shown with its sentence", async () => {
    for (const code of CONFLICTS) {
      for (const body of [{ detail: code }, { detail: { code, state: "invited" } }, { detail: `${code}: Freier Text des Dienstes mit Max Mustermann` }]) {
        const error = await refusedWith(409, body);
        expect(isConnectorError(error)).toBe(true);
        expect(error.code).toBe("CONFLICT");
        const shown = publicToolError(rc(), "https://mcpdev.comvenio.app", error, "write", "cai.task.08.assign");
        const text = (shown.content[0] as { text: string }).text;
        expect(shown.structuredContent).toMatchObject({ code: "CONFLICT", detail: code });
        expect(text).toContain(`Grund: ${code}`);
        expect(text).not.toContain("Mustermann");
        expect(JSON.stringify(shown)).not.toContain("OUTCOME_UNKNOWN");
        const sentence = publicReasonSentence("CONFLICT", code, "de");
        expect(sentence).not.toBeNull();
        expect(publicReasonSentence("CONFLICT", code, "en")).not.toBeNull();
      }
    }
  });

  test("503 mitglied_nicht_pruefbar / mitglieder_nicht_verfuegbar of the task-service: nothing written, never unknown", async () => {
    for (const code of ["mitglied_nicht_pruefbar", "mitglieder_nicht_verfuegbar"]) {
      for (const body of [{ detail: code }, { detail: { code, message: "member-service down" } }]) {
        const error = await refusedWith(503, body);
        expect(error).toMatchObject({ code: "CONFLICT", detail: code, nothing_written: true });
        const shown = publicToolError(rc(), "https://mcpdev.comvenio.app", error, "write", "cai.task.08.assign");
        expect(shown.structuredContent).toMatchObject({ code: "CONFLICT", detail: code });
        expect(JSON.stringify(shown)).not.toContain("OUTCOME_UNKNOWN");
        expect(publicReasonSentence("CONFLICT", code, "de")).toContain("nichts geschrieben");
        expect(publicReasonSentence("CONFLICT", code, "en")).toContain("Nothing was written");
      }
    }
    // The same 503 of another service stays an outage.
    const fetchImpl = (async () => Response.json({ detail: "mitglied_nicht_pruefbar" }, { status: 503 })) as unknown as typeof fetch;
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test" }, { fetch: fetchImpl });
    const other = await client.request({ method: "POST", service: "event", path: "/x", context: rc(), body: {} }).then(() => null, (e) => e);
    expect(other.code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("404 nicht_gefunden of confirm, reject and respond keeps its reason", async () => {
    const error = await refusedWith(404, { detail: { code: "nicht_gefunden", message: "Einteilung nicht gefunden" } });
    const shown = publicToolError(rc(), "https://mcpdev.comvenio.app", error, "write", ASSIGNMENT);
    expect(shown.structuredContent).toMatchObject({ code: "NOT_FOUND", detail: "nicht_gefunden" });
    expect(publicReasonSentence("NOT_FOUND", "nicht_gefunden", "de")).not.toBeNull();
    expect(publicReasonSentence("NOT_FOUND", "nicht_gefunden", "en")).not.toBeNull();
  });

  test("anfrage_noetig names the way: the shift is not released, a self entry is a request", () => {
    expect(publicReasonSentence("CONFLICT", "anfrage_noetig", "de")).toContain("Anfrage");
    expect(publicReasonSentence("CONFLICT", "zustand_passt_nicht", "de")).toContain("show");
  });

  test("403 einteilung_nur_planer and 404 mitglied_unbekannt keep their reason", async () => {
    const refused = await refusedWith(403, { detail: "einteilung_nur_planer" });
    expect(refused).toMatchObject({ code: "PERMISSION_DENIED", detail: "einteilung_nur_planer" });
    const shown = publicToolError(rc(), "https://mcpdev.comvenio.app", refused, "write", "cai.task.06.bulk");
    expect(shown.structuredContent).toMatchObject({ code: "PERMISSION_DENIED", detail: "einteilung_nur_planer" });
    expect(publicReasonSentence("PERMISSION_DENIED", "einteilung_nur_planer", "de")).toContain("manage_tasks");
    const unknown = await refusedWith(404, { detail: "mitglied_unbekannt" });
    const shownUnknown = publicToolError(rc(), "https://mcpdev.comvenio.app", unknown, "write", "cai.task.08.assign");
    expect(shownUnknown.structuredContent).toMatchObject({ code: "NOT_FOUND", detail: "mitglied_unbekannt" });
    expect(publicReasonSentence("NOT_FOUND", "mitglied_unbekannt", "de")).not.toBeNull();
  });
});

describe("through the connector: saved is success or SAVED_RESPONSE_UNREADABLE, never OUTCOME_UNKNOWN", () => {
  const realFetch = globalThis.fetch;
  const sent: { method: string; path: string; search: string; headers: Headers }[] = [];
  afterEach(() => {
    globalThis.fetch = realFetch;
    sent.length = 0;
  });

  const requestContext: RequestContext = {
    request_id: "a9a9a9a9-1111-4111-8111-111111111111", surface: "mcp", provider: "openai", subject_id: subject,
    oauth_grant_id: "a8a8a8a8-2222-4222-8222-222222222222", club_id: club, department_id: null,
    scopes: ["club.read", "task.read", "task.write"], capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  };
  function snapshot(): CapabilitySnapshot {
    const now = new Date();
    return {
      subject_id: subject, member_id: member, club_id: club, department_ids: [],
      permissions: { manage_tasks: true, task_manage: true, create_tasks: true }, sources: [], capability_version: "C".repeat(43),
      generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
    };
  }
  async function connect(store: InMemoryDomainStateStore): Promise<Client> {
    const transportContext: StatelessTransportContext = {
      provider_request: { request_id: requestContext.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: new Date().toISOString() },
      request: requestContext, capability_snapshot: snapshot(), backend_actor_token: "backend-actor-token-0123456789", risk: "write",
    };
    const server = createRuntimeServer({
      environment: "development", api_base_url: "https://api.example.test", public_origin: "https://mcpdev.comvenio.app",
      context: transportContext, domain_state_store: store, release_scope: "full_connector_v1",
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
    return client;
  }
  /** The mocked task-service: one answer per "METHOD path suffix"; reads of the task for previews. */
  function serve(answers: Record<string, () => Response>) {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = new URL(url instanceof Request ? url.url : String(url));
      const method = init?.method ?? "GET";
      sent.push({ method, path: target.pathname, search: target.search, headers: new Headers(init?.headers) });
      for (const [key, answer] of Object.entries(answers)) {
        const [m, suffix] = key.split(" ");
        if (m === method && target.pathname.endsWith(suffix!)) return answer();
      }
      if (method === "GET" && target.pathname.endsWith(`/tasks/${task}`)) return Response.json(shift());
      return Response.json({ detail: "unexpected" }, { status: 404 });
    }) as unknown as typeof fetch;
  }
  type Answer = { isError?: boolean; structuredContent: Record<string, any>; content: { type: string; text: string }[]; _meta?: Record<string, any> };
  async function call(store: InMemoryDomainStateStore, action: string, input: Record<string, unknown>, key: string): Promise<Answer> {
    const client = await connect(store);
    try {
      return await client.callTool({ name: domainToolName(action), arguments: { input, idempotency_key: key } }) as unknown as Answer;
    } finally {
      await client.close();
    }
  }
  async function confirmed(store: InMemoryDomainStateStore, action: string, input: Record<string, unknown>, key: string): Promise<Answer> {
    const preview = await call(store, action, input, key);
    expect(preview.isError).not.toBe(true);
    expect(preview.structuredContent.widget).toBe("confirmation");
    const confirmation = preview._meta?.["comvenio/confirmation"] as Record<string, string>;
    const client = await connect(store);
    try {
      return await client.callTool({ name: "action_confirm", arguments: confirmation }) as unknown as Answer;
    } finally {
      await client.close();
    }
  }
  const posts = (suffix: string) => sent.filter((r) => r.method === "POST" && r.path.endsWith(suffix)).length;
  // Headers of every request of the CLI's client to the gateway (request id, club binding).
  const CLI_HEADERS = new Set(["x-request-id", "x-expected-club-id"]);
  const allowedHeaders = new Set(["authorization", "content-type", "x-requested-with", "accept", "origin", "x-internal-api-key", "x-client-version", "if-match", "if-none-match", "x-guest-upload-ticket", "x-guest-club-token", "x-scaffold-preview-token"]);

  test("confirm with the contract's answer is a success; one POST", async () => {
    serve({ [`POST /task-assignments/${assignment}/bestaetigen`]: () => Response.json(assignmentRow({ state: "confirmed", bestaetigt_durch: "anfrage_bestaetigt" })) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, ASSIGNMENT, { operation: "confirm", assignment_id: assignment }, "a1a1a1a1-0001-4001-8001-000000000001");
      expect(answer.isError).not.toBe(true);
      expect(answer.structuredContent.status).toBe("completed");
      expect(answer.structuredContent.result).toMatchObject({ state: "confirmed", bestaetigt_durch: "anfrage_bestaetigt" });
      expect(posts("/bestaetigen")).toBe(1);
    } finally {
      await store.close();
    }
  });

  for (const [name, input, suffix, body] of [
    ["confirm", { operation: "confirm", assignment_id: assignment }, "/bestaetigen", { ok: true }],
    ["confirm (other assignment)", { operation: "confirm", assignment_id: assignment }, "/bestaetigen", assignmentRow({ id: otherAssignment, state: "confirmed" })],
    ["respond true", { operation: "respond", assignment_id: assignment, zusage: true }, "/antwort", { id: assignment, task_id: task }],
    ["respond false (answer not 204)", { operation: "respond", assignment_id: assignment, zusage: false }, "/antwort", assignmentRow({ state: "confirmed" })],
  ] as const) {
    test(`${name}: an answer of another form is SAVED_RESPONSE_UNREADABLE with the assignment id, also on repeat, one POST`, async () => {
      serve({ [`POST ${suffix}`]: () => Response.json(body) });
      const store = new InMemoryDomainStateStore();
      try {
        const key = "a1a1a1a1-0002-4002-8002-000000000002";
        for (const answer of [await call(store, ASSIGNMENT, input, key), await call(store, ASSIGNMENT, input, key)]) {
          expect(answer.isError).toBe(true);
          expect(answer.structuredContent).toMatchObject({ code: "SAVED_RESPONSE_UNREADABLE", saved_id: assignment });
          expect(JSON.stringify(answer)).not.toContain("OUTCOME_UNKNOWN");
        }
        expect(posts(suffix)).toBe(1);
      } finally {
        await store.close();
      }
    });
  }

  test("an answer without JSON (confirm) is SAVED_RESPONSE_UNREADABLE with the assignment id, one POST", async () => {
    serve({ [`POST /task-assignments/${assignment}/bestaetigen`]: () => new Response("<html>ok</html>", { status: 200, headers: { "Content-Type": "text/html" } }) });
    const store = new InMemoryDomainStateStore();
    try {
      const key = "a1a1a1a1-0003-4003-8003-000000000003";
      for (const answer of [await call(store, ASSIGNMENT, { operation: "confirm", assignment_id: assignment }, key), await call(store, ASSIGNMENT, { operation: "confirm", assignment_id: assignment }, key)]) {
        expect(answer.structuredContent).toMatchObject({ code: "SAVED_RESPONSE_UNREADABLE", saved_id: assignment });
      }
      expect(posts("/bestaetigen")).toBe(1);
    } finally {
      await store.close();
    }
  });

  test("respond false with 204 is a success „abgesagt“", async () => {
    serve({ [`POST /task-assignments/${assignment}/antwort`]: () => new Response(null, { status: 204 }) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, ASSIGNMENT, { operation: "respond", assignment_id: assignment, zusage: false }, "a1a1a1a1-0004-4004-8004-000000000004");
      expect(answer.isError).not.toBe(true);
      expect(answer.structuredContent.result).toEqual({ declined: true, id: assignment });
      expect(posts("/antwort")).toBe(1);
    } finally {
      await store.close();
    }
  });

  test("assign: query zustaende=1, only gateway headers; an answer without an id is SAVED_RESPONSE_UNREADABLE, one POST", async () => {
    serve({ "POST /task-assignments/": () => Response.json({ state: "requested" }) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, "cai.task.08.assign", { task_id: task, assignment: { member_id: member } }, "a1a1a1a1-0005-4005-8005-000000000005");
      expect(answer.structuredContent.code).toBe("SAVED_RESPONSE_UNREADABLE");
      expect(JSON.stringify(answer)).not.toContain("OUTCOME_UNKNOWN");
      const post = sent.filter((r) => r.method === "POST");
      expect(post).toHaveLength(1);
      expect(new URLSearchParams(post[0]!.search).get("zustaende")).toBe("1");
      // The mark travels as query parameter, never as a header of its own (SC-A7, § 3.1): the
      // request carries only the headers every CLI request carries.
      const names = [...post[0]!.headers.keys()].map((name) => name.toLowerCase());
      expect(names.filter((name) => !allowedHeaders.has(name) && !CLI_HEADERS.has(name))).toEqual([]);
      expect(names.some((name) => /zustaend|shift|confirmation/u.test(name))).toBe(false);
    } finally {
      await store.close();
    }
  });

  test("assign: 409 anfrage_noetig reaches the person as CONFLICT with its reason, nothing unknown", async () => {
    serve({ "POST /task-assignments/": () => Response.json({ detail: "anfrage_noetig" }, { status: 409 }) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, "cai.task.08.assign", { task_id: task, assignment: { member_id: member } }, "a1a1a1a1-0006-4006-8006-000000000006");
      expect(answer.isError).toBe(true);
      expect(answer.structuredContent).toMatchObject({ code: "CONFLICT", detail: "anfrage_noetig" });
      expect(answer.content[0]!.text).toContain("Grund: anfrage_noetig");
    } finally {
      await store.close();
    }
  });

  test("confirm: 404 nicht_gefunden keeps its reason through the task tool set", async () => {
    serve({ [`POST /task-assignments/${assignment}/bestaetigen`]: () => Response.json({ detail: { code: "nicht_gefunden", message: "x" } }, { status: 404 }) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, ASSIGNMENT, { operation: "confirm", assignment_id: assignment }, "a1a1a1a1-0011-4011-8011-000000000011");
      expect(answer.structuredContent).toMatchObject({ code: "NOT_FOUND", detail: "nicht_gefunden" });
    } finally {
      await store.close();
    }
  });

  test("another task action drops the same 404 reason (the task tool set keeps it only for cai.task.12)", async () => {
    serve({ [`GET /tasks/${task}`]: () => Response.json({ detail: { code: "nicht_gefunden", message: "x" } }, { status: 404 }) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, "cai.task.02.show", { task_id: task }, "a1a1a1a1-0014-4014-8014-000000000014");
      expect(answer.structuredContent.code).toBe("NOT_FOUND");
      expect(answer.structuredContent.detail).toBeUndefined();
    } finally {
      await store.close();
    }
  });

  test("assign: 503 mitglied_nicht_pruefbar is CONFLICT with nothing written, and the key is free again", async () => {
    let status = 503;
    serve({ "POST /task-assignments/": () => status === 503 ? Response.json({ detail: { code: "mitglied_nicht_pruefbar", message: "x" } }, { status: 503 }) : Response.json(assignmentRow({ state: "requested" }), { status: 201 }) });
    const store = new InMemoryDomainStateStore();
    try {
      const key = "a1a1a1a1-0012-4012-8012-000000000012";
      const refused = await call(store, "cai.task.08.assign", { task_id: task, assignment: { member_id: member } }, key);
      expect(refused.structuredContent).toMatchObject({ code: "CONFLICT", detail: "mitglied_nicht_pruefbar" });
      expect(JSON.stringify(refused)).not.toContain("OUTCOME_UNKNOWN");
      status = 201;
      const again = await call(store, "cai.task.08.assign", { task_id: task, assignment: { member_id: member } }, key);
      expect(again.isError).not.toBe(true);
      expect(again.structuredContent.result).toMatchObject({ id: assignment, state: "requested" });
    } finally {
      await store.close();
    }
  });

  test("assign: 409 ueberschneidung keeps its reason", async () => {
    serve({ "POST /task-assignments/": () => Response.json({ detail: { code: "ueberschneidung", message: "x" } }, { status: 409 }) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, "cai.task.08.assign", { task_id: task, assignment: { member_id: member } }, "a1a1a1a1-0013-4013-8013-000000000013");
      expect(answer.structuredContent).toMatchObject({ code: "CONFLICT", detail: "ueberschneidung" });
    } finally {
      await store.close();
    }
  });

  test("assign: 404 mitglied_unbekannt keeps its reason through the task tool set", async () => {
    serve({ "POST /task-assignments/": () => Response.json({ detail: "mitglied_unbekannt" }, { status: 404 }) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, "cai.task.08.assign", { task_id: task, assignment: { member_id: member } }, "a1a1a1a1-0007-4007-8007-000000000007");
      expect(answer.structuredContent).toMatchObject({ code: "NOT_FOUND", detail: "mitglied_unbekannt" });
    } finally {
      await store.close();
    }
  });

  test("bulk: 403 einteilung_nur_planer keeps its reason through the task tool set", async () => {
    serve({ "POST /tasks/bulk": () => Response.json({ detail: "einteilung_nur_planer" }, { status: 403 }) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await confirmed(store, "cai.task.06.bulk", {
        items: [{ task: { title: "Schank", task_context_id: context, system_task_type: "assign_shift" }, assignments: [{ member_id: member }] }],
      }, "a1a1a1a1-0008-4008-8008-000000000008");
      expect(answer.isError).toBe(true);
      expect(answer.structuredContent).toMatchObject({ code: "PERMISSION_DENIED", detail: "einteilung_nur_planer" });
    } finally {
      await store.close();
    }
  });

  test("reject after confirmation: one POST, {rejected: true, id}; 409 zustand_passt_nicht keeps its reason", async () => {
    serve({ [`POST /task-assignments/${assignment}/ablehnen`]: () => new Response(null, { status: 204 }) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await confirmed(store, ASSIGNMENT, { operation: "reject", assignment_id: assignment }, "a1a1a1a1-0009-4009-8009-000000000009");
      expect(answer.isError).not.toBe(true);
      expect(answer.structuredContent.result).toEqual({ rejected: true, id: assignment });
      expect(posts("/ablehnen")).toBe(1);
    } finally {
      await store.close();
    }
    serve({ [`POST /task-assignments/${assignment}/ablehnen`]: () => Response.json({ detail: { code: "zustand_passt_nicht", state: "confirmed" } }, { status: 409 }) });
    const second = new InMemoryDomainStateStore();
    try {
      const answer = await confirmed(second, ASSIGNMENT, { operation: "reject", assignment_id: assignment }, "a1a1a1a1-0010-4010-8010-000000000010");
      expect(answer.structuredContent).toMatchObject({ code: "CONFLICT", detail: "zustand_passt_nicht" });
    } finally {
      await second.close();
    }
  });
});

describe("§ 10: documentation names states, release and that a self entry without release is a request", () => {
  for (const [file, words] of [
    ["docs/aufgaben.md", ["ueberschneidung", "nicht_gefunden", "mitglied_nicht_pruefbar", "mitglieder_nicht_verfuegbar", "`invited`", "`requested`", "`confirmed`", "`self_takeover`", "`besetzung`", "Anfrage", "zustaende=1", "\"operation\":\"confirm\"", "\"operation\":\"reject\"", "\"operation\":\"respond\"", "anfrage_noetig"]],
    ["docs/en/aufgaben.md", ["ueberschneidung", "nicht_gefunden", "mitglied_nicht_pruefbar", "mitglieder_nicht_verfuegbar", "`invited`", "`requested`", "`confirmed`", "`self_takeover`", "`besetzung`", "request", "zustaende=1", "\"operation\":\"confirm\"", "\"operation\":\"reject\"", "\"operation\":\"respond\"", "anfrage_noetig"]],
  ] as const) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      for (const word of words) expect(text).toContain(word);
    });
  }
});
