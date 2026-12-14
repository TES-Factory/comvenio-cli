// Contract shift-confirmation v1.1 § 7 (accepted by Tom 2026-12-13, DEV only) and festival-areas v1 § 3 Nr. 5,
// CLI part:
// - cai.task.15.help_offer: help_offer_get|set|withdraw (§ 2.1, own offer, no body, club as query parameter),
//   help_offers_list with nur_ohne_einsatz (§ 2.2, ids only: member_id, einsatz, anfrage_offen), help_offers_mine and
//   help_offer_withdraw_mine (§ 2.5). Always for the signed-in person: no input field names another person.
// - Every code of § 2 reaches the person as help_offer_<code> with a fixed sentence; 503 pruefung_nicht_moeglich of
//   the task-service is a refusal with nothing written, never an unknown outcome.
// - A saved own offer whose answer has another form is SAVED_RESPONSE_UNREADABLE with the festival id, one write (K28).
// - cai.task.05/06/07 take day_event_id (UUID or null); the answer must carry the day sent, else the saved write is
//   SAVED_RESPONSE_UNREADABLE (a service without the field ignores it). The day refusals arrive as task_day_<code>.
// Every answer here is a sample of the contract's forms; identifiers are synthetic.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { CapabilitySnapshot } from "@comvenio/auth";
import { createComvenioApiClient } from "@comvenio/comvenio-client";
import { publicReasonSentence, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { DEVELOPMENT_RELEASED_ACTION_IDS } from "../src/development-only.ts";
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
const HELP = "cai.task.15.help_offer" as const;

const club = "a1a1a1a1-1111-4111-8111-111111111111";
const fest = "f1f1f1f1-1111-4111-8111-111111111111";
const day = "f2f2f2f2-2222-4222-8222-222222222222";
const offer = "c1c1c1c1-1111-4111-8111-111111111111";
const member = "d1d1d1d1-1111-4111-8111-111111111111";
const task = "b1b1b1b1-1111-4111-8111-111111111111";
const taskContext = "b2b2b2b2-2222-4222-8222-222222222222";
const subject = "e1e1e1e1-1111-4111-8111-111111111111";
const k10Context = { club_id: club, request_id: "synthetic" } as Args[3];

const own = (offered: boolean) => ({ festival_event_id: fest, angeboten: offered, angeboten_at: offered ? "2026-12-14T18:00:00+00:00" : null });
const list = {
  festival_event_id: fest, stand: "2026-12-14T18:05:00+00:00", gesamt: 2, ohne_einsatz: 1,
  angebote: [
    { member_id: member, angeboten_at: "2026-12-14T18:00:00+00:00", einsatz: false, anfrage_offen: 1, first_name: "Max", email: "max@example.test" },
  ],
};

function k10Client(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return answer;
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
  return { result: result as any, input, requests };
}
const check = (action: Args[0], operation: string, result: unknown, input: unknown) =>
  K10_ACTION_SCHEMAS[action].results![operation]!(result as JsonValue, input as JsonValue);

const rc = (): RequestContext => ({
  request_id: "f9f9f9f9-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic",
  subject_id: subject, oauth_grant_id: "f8f8f8f8-2222-4222-8222-222222222222",
  club_id: club, department_id: null, scopes: ["task.read", "task.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});
/** The real client against a stubbed gateway that refuses with the given status and body. */
async function refused(action: Args[0], operation: string, raw: Record<string, unknown>, status: number, body: unknown) {
  const fetchImpl = (async () => Response.json(body, { status })) as unknown as typeof fetch;
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test" }, { fetch: fetchImpl });
  const input = K10_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  return executeK10Operation(action, operation, input, rc() as Args[3], client as unknown as Args[4]).then(() => null, (e) => e);
}

describe("shift-confirmation v1.1 § 7: the operations, their routes and inputs", () => {
  test("one DEV-only action with the six operations of § 7, read for the own state and mine, planner right for the list", () => {
    const definition = K10_ACTION_DEFINITIONS[HELP];
    expect(Object.keys(definition.operations)).toEqual(["help_offer_get", "help_offer_set", "help_offer_withdraw", "help_offers_list", "help_offers_mine", "help_offer_withdraw_mine"]);
    expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(HELP)).toBe(true);
    const route = (name: string) => definition.operations[name]!.backend_routes[0]!;
    expect(route("help_offer_set")).toMatchObject({ method: "PUT", service: "task", normalized_path_template: "/festival-help-offers/{festival_event_id}/me" });
    expect(route("help_offers_list")).toMatchObject({ method: "GET", normalized_path_template: "/festival-help-offers/{festival_event_id}" });
    expect(route("help_offer_withdraw_mine")).toMatchObject({ method: "DELETE", normalized_path_template: "/festival-help-offers/mine/{offer_id}" });
    expect(definition.operations.help_offers_list!.permission_policy.any_of).toContain("manage_tasks");
    expect(definition.operations.help_offer_set!.permission_policy.any_of).toEqual([]);
    for (const operation of Object.values(definition.operations)) expect(operation.risk_class).not.toBe("critical_write");
    expect(definition.operations.help_offer_set!.required_scopes).toEqual(["task.write"]);
    expect(definition.operations.help_offers_list!.required_scopes).toEqual(["task.read"]);
  });

  test("no input names another person: member_id or any other field is refused", () => {
    expect(parse(HELP, { operation: "help_offer_set", festival_event_id: fest }).success).toBe(true);
    expect(parse(HELP, { operation: "help_offer_set", festival_event_id: fest, member_id: member }).success).toBe(false);
    expect(parse(HELP, { operation: "help_offers_mine", user_id: member }).success).toBe(false);
    expect(parse(HELP, { operation: "help_offer_withdraw_mine", offer_id: "nope" }).success).toBe(false);
    expect(parse(HELP, { operation: "help_offers_list", festival_event_id: fest, nur_ohne_einsatz: "1" }).success).toBe(false);
  });

  test("set sends PUT …/me with club_id as query parameter and no body; the answer is read back", async () => {
    const { result, requests } = await run(HELP, "help_offer_set", { operation: "help_offer_set", festival_event_id: fest }, { [`PUT /festival-help-offers/${fest}/me`]: own(true) });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: "PUT", service: "task", query: { club_id: club } });
    expect(requests[0].body).toBeUndefined();
    expect(requests[0].headers).toBeUndefined();
    expect(result).toEqual(own(true));
  });

  test("get and withdraw use the same path; withdraw answers angeboten false", async () => {
    const got = await run(HELP, "help_offer_get", { operation: "help_offer_get", festival_event_id: fest }, { [`GET /festival-help-offers/${fest}/me`]: own(false) });
    expect(got.result).toEqual(own(false));
    const gone = await run(HELP, "help_offer_withdraw", { operation: "help_offer_withdraw", festival_event_id: fest }, { [`DELETE /festival-help-offers/${fest}/me`]: own(false) });
    expect(gone.requests[0]).toMatchObject({ method: "DELETE", query: { club_id: club } });
    expect(gone.result).toEqual(own(false));
  });

  test("the list sends nur_ohne_einsatz=1 only when asked and keeps only ids (privacy.ts: member_id, einsatz, anfrage_offen)", async () => {
    const only = await run(HELP, "help_offers_list", { operation: "help_offers_list", festival_event_id: fest, nur_ohne_einsatz: true }, { [`GET /festival-help-offers/${fest}`]: list });
    expect(only.requests[0].query).toEqual({ club_id: club, nur_ohne_einsatz: "1" });
    expect(only.result.angebote).toEqual([{ member_id: member, angeboten_at: "2026-12-14T18:00:00+00:00", einsatz: false, anfrage_offen: 1 }]);
    expect(JSON.stringify(only.result)).not.toMatch(/Max|example\.test/u);
    expect(only.result).toMatchObject({ gesamt: 2, ohne_einsatz: 1, festival_event_id: fest });
    expect(check(HELP, "help_offers_list", only.result, only.input)).toBe(true);
    const all = await run(HELP, "help_offers_list", { operation: "help_offers_list", festival_event_id: fest }, { [`GET /festival-help-offers/${fest}`]: list });
    expect(all.requests[0].query).toEqual({ club_id: club });
  });

  test("mine lists the own offers with fest or fest null; withdraw_mine deletes by offer id", async () => {
    const mine = { angebote: [
      { offer_id: offer, angeboten_at: "2026-12-14T18:00:00+00:00", fest: { festival_event_id: fest, titel: "Gründungsfest", beginn: null } },
      { offer_id: day, angeboten_at: "2026-12-13T18:00:00+00:00", fest: null },
    ] };
    const listed = await run(HELP, "help_offers_mine", { operation: "help_offers_mine" }, { "GET /festival-help-offers/mine": mine });
    expect(listed.result).toEqual(mine);
    expect(listed.requests[0].query).toBeUndefined();
    expect(check(HELP, "help_offers_mine", listed.result, listed.input)).toBe(true);
    const gone = await run(HELP, "help_offer_withdraw_mine", { operation: "help_offer_withdraw_mine", offer_id: offer }, { [`DELETE /festival-help-offers/mine/${offer}`]: { offer_id: offer, angeboten: false } });
    expect(gone.result).toEqual({ offer_id: offer, angeboten: false });
    expect(check(HELP, "help_offer_withdraw_mine", gone.result, gone.input)).toBe(true);
  });

  test("answer checks (K28): another form is no success", () => {
    const input = { club_id: club, operation: "help_offer_set", festival_event_id: fest };
    expect(check(HELP, "help_offer_set", own(true), input)).toBe(true);
    expect(check(HELP, "help_offer_set", own(false), input)).toBe(false);
    expect(check(HELP, "help_offer_set", { ...own(true), festival_event_id: day }, input)).toBe(false);
    expect(check(HELP, "help_offer_set", { ok: true }, input)).toBe(false);
    expect(check(HELP, "help_offer_withdraw", own(false), input)).toBe(true);
    expect(check(HELP, "help_offer_withdraw", own(true), input)).toBe(false);
    expect(check(HELP, "help_offer_withdraw_mine", { offer_id: day, angeboten: false }, { offer_id: offer })).toBe(false);
  });
});

describe("shift-confirmation v1.1 § 2, § 7: the refusals reach the person with their reason", () => {
  const cases: [number, unknown, string, string][] = [
    [404, { detail: { code: "nicht_gefunden" } }, "NOT_FOUND", "help_offer_nicht_gefunden"],
    [409, { detail: { code: "keine_festwurzel", root_event_id: fest } }, "CONFLICT", "help_offer_keine_festwurzel"],
    [409, { detail: { code: "kein_fest" } }, "CONFLICT", "help_offer_kein_fest"],
    [409, { detail: { code: "fest_vorbei" } }, "CONFLICT", "help_offer_fest_vorbei"],
    [409, { detail: { code: "zu_viele_angebote" } }, "CONFLICT", "help_offer_zu_viele_angebote"],
    [423, { detail: { code: "fest_wird_umgestellt" } }, "CONFLICT", "help_offer_fest_wird_umgestellt"],
    [503, { detail: { code: "pruefung_nicht_moeglich" } }, "CONFLICT", "help_offer_pruefung_nicht_moeglich"],
  ];
  for (const [status, body, code, detail] of cases) {
    test(`${status} ${detail}`, async () => {
      const error = await refused(HELP, "help_offer_set", { operation: "help_offer_set", festival_event_id: fest }, status, body);
      expect(error).toMatchObject({ code, detail });
      if (status === 503) expect(error.nothing_written).toBe(true);
      const shown = publicToolError(rc(), "https://mcpdev.comvenio.app", error, "write", HELP);
      expect(shown.structuredContent).toMatchObject({ code, detail });
      expect(JSON.stringify(shown)).not.toContain("OUTCOME_UNKNOWN");
      expect(publicReasonSentence(code as "CONFLICT", detail, "de")).not.toBeNull();
      expect(publicReasonSentence(code as "CONFLICT", detail, "en")).not.toBeNull();
    });
  }
});

describe("festival-areas v1 § 3 Nr. 5: day_event_id on create, bulk and update", () => {
  const taskRow = (extra: Record<string, unknown> = {}) => ({ id: task, club_id: club, title: "Schank Freitag", task_context_id: taskContext, system_task_type: "assign_shift", ...extra });

  test("the schemas take a UUID or null, nothing else", () => {
    expect(parse("cai.task.05.create", { task: { title: "Schank", task_context_id: taskContext, day_event_id: day } }).success).toBe(true);
    expect(parse("cai.task.05.create", { task: { title: "Schank", task_context_id: taskContext, day_event_id: null } }).success).toBe(true);
    expect(parse("cai.task.05.create", { task: { title: "Schank", task_context_id: taskContext, day_event_id: "freitag" } }).success).toBe(false);
    expect(parse("cai.task.07.update", { task_id: task, changes: { day_event_id: null } }).success).toBe(true);
    expect(parse("cai.task.06.bulk", { items: [{ task: { title: "Schank", task_context_id: taskContext, day_event_id: day } }] }).success).toBe(true);
  });

  test("create sends the day and passes when the answer carries it; without it the saved write is not a success", async () => {
    const { result, input, requests } = await run("cai.task.05.create", "create", { task: { title: "Schank Freitag", task_context_id: taskContext, day_event_id: day } }, { "POST /tasks/": taskRow({ day_event_id: day }) });
    expect(requests[0].body).toMatchObject({ day_event_id: day, club_id: club });
    expect(result.day_event_id).toBe(day);
    expect(check("cai.task.05.create", "create", result, input)).toBe(true);
    expect(check("cai.task.05.create", "create", taskRow(), input)).toBe(false);
    // Without day_event_id in the input nothing is checked (existing behaviour).
    expect(check("cai.task.05.create", "create", taskRow(), { club_id: club, task: { title: "x" } })).toBe(true);
  });

  test("update with null sends null (whole festival again); the answer must not carry a day", async () => {
    const { result, input, requests } = await run("cai.task.07.update", "update", { task_id: task, changes: { day_event_id: null } }, { [`PUT /tasks/${task}`]: taskRow() });
    expect(requests[0].body).toEqual({ day_event_id: null });
    expect(check("cai.task.07.update", "update", result, input)).toBe(true);
    expect(check("cai.task.07.update", "update", taskRow({ day_event_id: day }), input)).toBe(false);
  });

  test("bulk takes a day per task; the answer must carry the same days", async () => {
    const { result, input, requests } = await run("cai.task.06.bulk", "create", {
      items: [{ task: { title: "Schank Fr", task_context_id: taskContext, day_event_id: day } }, { task: { title: "Aufbau", task_context_id: taskContext } }],
    }, { "POST /tasks/bulk": [taskRow({ day_event_id: day }), taskRow({ id: offer })] });
    expect(requests[0].body.items[0].task).toMatchObject({ day_event_id: day, club_id: club });
    expect("day_event_id" in requests[0].body.items[1].task).toBe(false);
    expect(check("cai.task.06.bulk", "create", result, input)).toBe(true);
    expect(check("cai.task.06.bulk", "create", [taskRow(), taskRow({ id: offer })], input)).toBe(false);
    expect(check("cai.task.06.bulk", "create", [taskRow({ day_event_id: day })], input)).toBe(false);
  });

  for (const [status, word, code] of [
    [422, "tag_nicht_im_fest", "VALIDATION_FAILED"], [422, "tag_passt_nicht", "VALIDATION_FAILED"], [422, "fest_nicht_umgestellt", "VALIDATION_FAILED"],
    [422, "bereich_tag_inaktiv", "VALIDATION_FAILED"], [503, "pruefung_nicht_moeglich", "CONFLICT"],
  ] as const) {
    test(`${status} ${word} becomes task_day_${word}`, async () => {
      const error = await refused("cai.task.07.update", "update", { task_id: task, changes: { day_event_id: day } }, status, { detail: { code: word } });
      expect(error).toMatchObject({ code, detail: `task_day_${word}` });
      if (status === 503) expect(error.nothing_written).toBe(true);
      const shown = publicToolError(rc(), "https://mcpdev.comvenio.app", error, "write", "cai.task.07.update");
      expect(shown.structuredContent).toMatchObject({ code, detail: `task_day_${word}` });
      expect(JSON.stringify(shown)).not.toContain("OUTCOME_UNKNOWN");
      expect(publicReasonSentence(code, `task_day_${word}`, "de")).not.toBeNull();
      expect(publicReasonSentence(code, `task_day_${word}`, "en")).not.toBeNull();
    });
  }
});

describe("through the connector: a saved own offer is success or SAVED_RESPONSE_UNREADABLE, never OUTCOME_UNKNOWN", () => {
  const realFetch = globalThis.fetch;
  const sent: { method: string; path: string; search: string }[] = [];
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
      subject_id: subject, member_id: member, club_id: club, department_ids: [], permissions: {}, sources: [], capability_version: "C".repeat(43),
      generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
    };
  }
  async function call(store: InMemoryDomainStateStore, input: Record<string, unknown>, key: string) {
    const transportContext: StatelessTransportContext = {
      provider_request: { request_id: requestContext.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: new Date().toISOString() },
      request: requestContext, capability_snapshot: snapshot(), backend_actor_token: "backend-actor-token-0123456789", risk: "write",
    };
    const server = createRuntimeServer({
      environment: "development", api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth",
      public_origin: "https://mcpdev.comvenio.app", context: transportContext, domain_state_store: store, release_scope: "full_connector_v1",
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
    try {
      return await client.callTool({ name: domainToolName(HELP), arguments: { input, idempotency_key: key } }) as any;
    } finally {
      await client.close();
    }
  }
  function serve(answer: () => Response) {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = new URL(url instanceof Request ? url.url : String(url));
      sent.push({ method: init?.method ?? "GET", path: target.pathname, search: target.search });
      return answer();
    }) as unknown as typeof fetch;
  }
  const puts = () => sent.filter((r) => r.method === "PUT").length;

  test("a member without any planner right sets the own offer; one PUT with club_id in the query", async () => {
    serve(() => Response.json(own(true)));
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, { operation: "help_offer_set", festival_event_id: fest }, "a1a1a1a1-0101-4001-8001-000000000001");
      expect(answer.isError).not.toBe(true);
      expect(answer.structuredContent.result).toEqual(own(true));
      expect(puts()).toBe(1);
      expect(sent[0]!.path.endsWith(`/festival-help-offers/${fest}/me`)).toBe(true);
      expect(new URLSearchParams(sent[0]!.search).get("club_id")).toBe(club);
    } finally {
      await store.close();
    }
  });

  test("an answer of another form is SAVED_RESPONSE_UNREADABLE with the festival id, also on repeat, one PUT", async () => {
    serve(() => Response.json({ ok: true }));
    const store = new InMemoryDomainStateStore();
    try {
      const key = "a1a1a1a1-0102-4002-8002-000000000002";
      for (const answer of [await call(store, { operation: "help_offer_set", festival_event_id: fest }, key), await call(store, { operation: "help_offer_set", festival_event_id: fest }, key)]) {
        expect(answer.isError).toBe(true);
        expect(answer.structuredContent).toMatchObject({ code: "SAVED_RESPONSE_UNREADABLE", saved_id: fest });
        expect(JSON.stringify(answer)).not.toContain("OUTCOME_UNKNOWN");
      }
      expect(puts()).toBe(1);
    } finally {
      await store.close();
    }
  });

  test("503 pruefung_nicht_moeglich: nothing written, the reason is shown, never unknown", async () => {
    serve(() => Response.json({ detail: { code: "pruefung_nicht_moeglich" } }, { status: 503 }));
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, { operation: "help_offer_set", festival_event_id: fest }, "a1a1a1a1-0103-4003-8003-000000000003");
      expect(answer.structuredContent).toMatchObject({ code: "CONFLICT", detail: "help_offer_pruefung_nicht_moeglich" });
      expect(JSON.stringify(answer)).not.toContain("OUTCOME_UNKNOWN");
    } finally {
      await store.close();
    }
  });
});

describe("documentation names purpose, visibility, deletion and the day", () => {
  for (const [file, words] of [
    ["docs/aufgaben.md", ["cai.task.15.help_offer", "help_offers_list", "nur_ohne_einsatz", "help_offer_withdraw_mine", "gelöscht", "day_event_id", "task_day_tag_nicht_im_fest"]],
    ["docs/en/aufgaben.md", ["cai.task.15.help_offer", "help_offers_list", "nur_ohne_einsatz", "help_offer_withdraw_mine", "deleted", "day_event_id", "task_day_tag_nicht_im_fest"]],
    ["docs/fehlerbilder.md", ["help_offer_fest_vorbei", "help_offer_pruefung_nicht_moeglich", "task_day_bereich_tag_inaktiv"]],
    ["docs/en/fehlerbilder.md", ["help_offer_fest_vorbei", "help_offer_pruefung_nicht_moeglich", "task_day_bereich_tag_inaktiv"]],
  ] as const) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      for (const word of words) expect(text).toContain(word);
    });
  }
});
