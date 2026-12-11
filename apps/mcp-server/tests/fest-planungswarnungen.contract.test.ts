// Contract fest-planungswarnungen v1 (accepted 2026-12-11, DEV only), part comvenio-cli (§ 8):
// - warnings: the CLI shows {code, text, member_id?} with its own fixed texts (§ 2.1), never the
//   service's text; member_id only at doppelt_eingeteilt and only as a UUID; an unknown code is
//   replaced whole by "unbekannt"; a missing field stays missing (§ 8.1).
// - Where: cai.event.13 list/add/update, cai.event.09 hours_show/hours_set, cai.task.05-09 (§ 8.2).
// - Refusals: hours_invalid: <grund> (§ 7) and the table codes (§ 6) with their sentences; hours_set
//   cuts an unknown reason to hours_invalid; the CLI's own check of end <= start names
//   hours_invalid: ende_vor_beginn before any request (§ 8.4, § 8.5).
// The services are built in parallel: every answer here is a sample of the contract's forms.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import {
  createConnectorError,
  HOURS_INVALID_REASONS,
  PLANNING_WARNING_TEXTS,
  planningWarnings,
  publicReasonSentence,
  type JsonValue,
} from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import {
  ExactProviderHintResolver,
  McpHttpServer,
  NullTelemetrySink,
  type AuthenticatedConnectorPrincipal,
} from "../src/http/index.ts";
import { domainToolName } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createRuntimeAccessPolicy, createRuntimeServer } from "../src/runtime-tools.ts";
import { executeK10Operation } from "../src/tools/booking-object-task/handlers.ts";
import { K10_ACTION_SCHEMAS } from "../src/tools/booking-object-task/schemas.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type K8Args = Parameters<typeof executeK8Operation>;
type K10Args = Parameters<typeof executeK10Operation>;
const AREA = "cai.event.09.area_list_add_show_update_delete_bulk_copy" as const;
const PROGRAM = "cai.event.13.program_list_add_update_delete_reorder" as const;
const TABLE = "cai.plan.07.table_create_duplicate_update_delete" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const item = "44444444-4444-4444-8444-444444444444";
const task = "55555555-5555-4555-8555-555555555555";
const member = "6f1c0000-0000-4000-8000-000000000001";
const otherMember = "6f1c0000-0000-4000-8000-000000000002";
const table = "66666666-6666-4666-8666-666666666666";
const plan = "77777777-7777-4777-8777-777777777777";
const k8Context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as K8Args[3];
const k10Context = { club_id: club, request_id: "synthetic" } as K10Args[3];

const rc = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
  subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});

const FIXED = {
  ausserhalb_fest: "Die Zeit liegt außerhalb des Fests.",
  ausserhalb_festtag: "Der Programmpunkt liegt außerhalb seines Festtags.",
  ausserhalb_oeffnungszeit: "Der Programmpunkt liegt außerhalb der Öffnungszeiten seines Bereichs.",
  doppelt_eingeteilt: "Diese Person ist zur selben Zeit schon in einer anderen Schicht eingeteilt.",
  pruefung_unvollstaendig: "Ob die Schicht im Zeitraum des Fests liegt, ließ sich gerade nicht prüfen.",
  aufbau_nach_beginn: "Der Aufbau liegt nicht vor dem Beginn des Fests.",
  abbau_vor_ende: "Der Abbau liegt nicht nach dem Ende des Fests.",
  zu_weit_vom_fest: "Die Zeit liegt mehr als 14 Tage vom Fest entfernt.",
} as const;
const UNKNOWN = { code: "unbekannt", text: "Unbekannter Hinweis des Dienstes." };
// The service's own text never reaches the output, even a changed one.
const serviceText = "Der Service schreibt hier etwas anderes: Max Mustermann, Bühne 20:15";

function k8Client(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: club, title: "Gründungsfest" };
      if (r.method === "GET" && r.path === `/events/areas/${area}`) return { id: area, event_id: event };
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      return answer;
    },
  } as unknown as K8Args[4];
  return { client, requests };
}

async function k8(action: K8Args[0], raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as K8Args[2];
  const { client, requests } = k8Client(answers);
  const result = await executeK8Operation(action, raw.operation as string, input, k8Context, client);
  expect(K8_ACTION_SCHEMAS[action].output.safeParse(result).success).toBe(true);
  return { result: result as any, requests };
}

async function k10(action: K10Args[0], operation: string, raw: Record<string, unknown>, answer: unknown) {
  const input = K10_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as K10Args[2];
  const client = { request: async () => answer } as unknown as K10Args[4];
  const result = await executeK10Operation(action, operation, input, k10Context, client);
  expect(K10_ACTION_SCHEMAS[action].output.safeParse(result).success).toBe(true);
  return result as any;
}

describe("the CLI's own warning texts (§ 2.1, § 8.1)", () => {
  test("the eight codes carry exactly the fixed texts of the contract (v1 and v1.2)", () => {
    expect(PLANNING_WARNING_TEXTS).toEqual(FIXED);
  });

  test("setup and teardown codes (v1.2 § 1) keep their code and fixed text, never become unbekannt", () => {
    const shown = planningWarnings([
      { code: "aufbau_nach_beginn", text: serviceText },
      { code: "abbau_vor_ende", text: serviceText, member_id: member },
      { code: "zu_weit_vom_fest", text: serviceText },
    ]);
    expect(shown).toEqual([
      { code: "aufbau_nach_beginn", text: FIXED.aufbau_nach_beginn },
      { code: "abbau_vor_ende", text: FIXED.abbau_vor_ende },
      { code: "zu_weit_vom_fest", text: FIXED.zu_weit_vom_fest },
    ]);
  });

  test("the service's text is replaced by the CLI's own", () => {
    expect(planningWarnings([{ code: "ausserhalb_fest", text: serviceText }])).toEqual([{ code: "ausserhalb_fest", text: FIXED.ausserhalb_fest }]);
  });

  test("an unknown code is replaced whole, nothing of it passes", () => {
    const shown = planningWarnings([{ code: "neuer_code_v2", text: serviceText, member_id: member }]);
    expect(shown).toEqual([UNKNOWN]);
    expect(JSON.stringify(shown)).not.toContain("neuer_code_v2");
    expect(planningWarnings([{ text: serviceText }, "ausserhalb_fest", null])).toEqual([UNKNOWN, UNKNOWN, UNKNOWN]);
  });

  test("member_id only at doppelt_eingeteilt and only as a UUID", () => {
    expect(planningWarnings([{ code: "doppelt_eingeteilt", text: serviceText, member_id: member }]))
      .toEqual([{ code: "doppelt_eingeteilt", text: FIXED.doppelt_eingeteilt, member_id: member }]);
    expect(planningWarnings([{ code: "doppelt_eingeteilt", text: "x", member_id: "Max Mustermann" }]))
      .toEqual([{ code: "doppelt_eingeteilt", text: FIXED.doppelt_eingeteilt }]);
    expect(planningWarnings([{ code: "ausserhalb_fest", text: "x", member_id: member }]))
      .toEqual([{ code: "ausserhalb_fest", text: FIXED.ausserhalb_fest }]);
  });

  test("a missing field stays missing, an empty list stays empty (§ 1.7)", () => {
    expect(planningWarnings(undefined)).toBeUndefined();
    expect(planningWarnings([])).toEqual([]);
  });

  test("the order of the service is kept; the CLI computes nothing (§ 1.1)", () => {
    const answer: JsonValue[] = [
      { code: "doppelt_eingeteilt", text: "a", member_id: otherMember },
      { code: "ausserhalb_fest", text: "b" },
    ];
    expect(planningWarnings(answer)!.map((entry) => entry.code)).toEqual(["doppelt_eingeteilt", "ausserhalb_fest"]);
  });
});

describe("cai.event.09 hours_show and hours_set carry warnings per window (§ 3.2, § 8.2)", () => {
  const window = { id: "88888888-8888-4888-8888-888888888888", area_id: area, day: "2027-06-18", opens_at: "2027-06-18T18:00:00+02:00", closes_at: "2027-06-19T01:00:00+02:00", note: null };

  test("hoursView keeps warnings with the CLI's text", async () => {
    const stored = [{ ...window, warnings: [{ code: "ausserhalb_fest", text: serviceText }] }];
    const { result } = await k8(AREA, { operation: "hours_show", area_id: area }, { [`GET /events/areas/${area}/hours`]: stored });
    expect(result[0].warnings).toEqual([{ code: "ausserhalb_fest", text: FIXED.ausserhalb_fest }]);
    const set = await k8(AREA, { operation: "hours_set", area_id: area, hours: [{ opens_at: window.opens_at, closes_at: window.closes_at }] }, { [`PUT /events/areas/${area}/hours`]: stored });
    expect(set.result[0].warnings).toEqual([{ code: "ausserhalb_fest", text: FIXED.ausserhalb_fest }]);
  });

  test("a derived window (id null) keeps its warnings too", async () => {
    const stored = [{ ...window, id: null, warnings: [] }];
    const { result } = await k8(AREA, { operation: "hours_show", area_id: area }, { [`GET /events/areas/${area}/hours`]: stored });
    expect(result[0]).toMatchObject({ id: null, warnings: [] });
  });

  test("without warnings in the answer the field is missing", async () => {
    const { result } = await k8(AREA, { operation: "hours_show", area_id: area }, { [`GET /events/areas/${area}/hours`]: [window] });
    expect("warnings" in result[0]).toBe(false);
  });

  test("an unknown code becomes unbekannt", async () => {
    const stored = [{ ...window, warnings: [{ code: "ausserhalb_mond", text: serviceText }] }];
    const { result } = await k8(AREA, { operation: "hours_show", area_id: area }, { [`GET /events/areas/${area}/hours`]: stored });
    expect(result[0].warnings).toEqual([UNKNOWN]);
  });
});

describe("cai.event.13 programme items carry warnings next to hint (§ 3.1, § 8.2)", () => {
  const stored = {
    id: item, event_id: event, area_id: area, title: "Eröffnung", start_time: "2027-06-18T23:00:00+02:00", end_time: null, ende_fehlt: true,
    warnings: [{ code: "ausserhalb_festtag", text: serviceText }, { code: "ausserhalb_oeffnungszeit", text: serviceText }],
  };
  const expected = [{ code: "ausserhalb_festtag", text: FIXED.ausserhalb_festtag }, { code: "ausserhalb_oeffnungszeit", text: FIXED.ausserhalb_oeffnungszeit }];

  test("add shows the warnings next to the hint of ende_fehlt", async () => {
    const { result } = await k8(PROGRAM, { operation: "add", event_id: event, item: { area_id: area, title: "Eröffnung", start_time: stored.start_time } }, { [`POST /events/${event}/program-items`]: stored });
    expect(result.warnings).toEqual(expected);
    expect(result.hint).toBe("Ohne Ende zeigt die Festseite nicht, dass dieser Punkt gerade läuft.");
  });

  test("update shows the warnings of the merged state", async () => {
    const { result } = await k8(PROGRAM, { operation: "update", item_id: item, changes: { end_time: "2027-06-19T00:30:00+02:00" } }, { [`PATCH /events/program-items/${item}`]: { ...stored, ende_fehlt: false } });
    expect(result.warnings).toEqual(expected);
    expect("hint" in result).toBe(false);
  });

  test("list shows the warnings per item; an item without the field has none", async () => {
    const plain = { id: "99999999-9999-4999-8999-999999999999", event_id: event, area_id: area, title: "Festzug" };
    const { result } = await k8(PROGRAM, { operation: "list", event_id: event }, { [`GET /events/${event}/program-items`]: [stored, plain] });
    expect(result[0].warnings).toEqual(expected);
    expect("warnings" in result[1]).toBe(false);
  });

  test("an unknown code in the list becomes unbekannt", async () => {
    const { result } = await k8(PROGRAM, { operation: "list", event_id: event }, { [`GET /events/${event}/program-items`]: [{ ...stored, warnings: [{ code: "x_neu", text: serviceText }] }] });
    expect(result[0].warnings).toEqual([UNKNOWN]);
  });
});

describe("cai.task.05-09 carry the warnings of a shift (§ 4, § 8.2)", () => {
  const shift = {
    id: task, club_id: club, title: "Schicht Bar", system_task_type: "assign_shift",
    scheduled_start: "2027-06-18T18:00:00+02:00", scheduled_end: "2027-06-18T22:00:00+02:00",
    assignments: [{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", task_id: task, member_id: member, is_responsible: false }],
    warnings: [{ code: "ausserhalb_fest", text: serviceText }, { code: "doppelt_eingeteilt", text: serviceText, member_id: member }],
  };
  const expected = [{ code: "ausserhalb_fest", text: FIXED.ausserhalb_fest }, { code: "doppelt_eingeteilt", text: FIXED.doppelt_eingeteilt, member_id: member }];
  const taskInput = { title: "Schicht Bar", task_context_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", system_task_type: "assign_shift" };

  test("cai.task.05.create", async () => {
    expect((await k10("cai.task.05.create", "create", { task: taskInput }, { ...shift, warnings: [{ code: "pruefung_unvollstaendig", text: serviceText }] })).warnings)
      .toEqual([{ code: "pruefung_unvollstaendig", text: FIXED.pruefung_unvollstaendig }]);
  });

  test("cai.task.06.bulk per task", async () => {
    const result = await k10("cai.task.06.bulk", "create", { items: [{ task: taskInput }, { task: taskInput }] }, [shift, { ...shift, warnings: [] }]);
    expect(result[0].warnings).toEqual(expected);
    expect(result[1].warnings).toEqual([]);
  });

  test("cai.task.07.update", async () => {
    expect((await k10("cai.task.07.update", "update", { task_id: task, changes: { scheduled_end: "2027-06-18T23:00:00+02:00" } }, shift)).warnings).toEqual(expected);
  });

  test("cai.task.08.assign with doppelt_eingeteilt and member_id", async () => {
    const assigned = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", task_id: task, member_id: member, is_responsible: false, warnings: [{ code: "doppelt_eingeteilt", text: serviceText, member_id: member }] };
    const result = await k10("cai.task.08.assign", "assign", { task_id: task, assignment: { member_id: member } }, assigned);
    expect(result.warnings).toEqual([{ code: "doppelt_eingeteilt", text: FIXED.doppelt_eingeteilt, member_id: member }]);
  });

  test("cai.task.09.done (the same PUT route as update) with doppelt_eingeteilt", async () => {
    const result = await k10("cai.task.09.done", "complete", { task_id: task, completed_at: "2027-06-18T23:00:00+02:00" }, shift);
    expect(result.warnings).toEqual(expected);
  });

  test("without warnings (no planning right, older service) the field is missing", async () => {
    const { warnings: _dropped, ...plain } = shift;
    const result = await k10("cai.task.07.update", "update", { task_id: task, changes: { title: "Bar" } }, plain);
    expect("warnings" in result).toBe(false);
  });

  test("an unknown code at a shift becomes unbekannt, its member id stays out", async () => {
    const result = await k10("cai.task.08.assign", "assign", { task_id: task, assignment: { member_id: member } }, { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", task_id: task, member_id: member, warnings: [{ code: "ruhezeit", text: serviceText, member_id: otherMember }] });
    expect(result.warnings).toEqual([UNKNOWN]);
  });
});

/** The real client against a service that answers with `status` and `body`. */
async function refused<T extends K8Args[0]>(action: T, raw: Record<string, unknown>, status: number, body: unknown) {
  const requests: string[] = [];
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, {
    fetch: async (url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const path = new URL(String(url)).pathname;
      requests.push(`${method} ${path}`);
      if (method === "GET" && path === `/event/events/areas/${area}`) return Response.json({ id: area, event_id: event });
      if (method === "GET" && path === `/event/events/${event}`) return Response.json({ id: event, club_id: club });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    },
  });
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as K8Args[2];
  try {
    await executeK8Operation(action, raw.operation as string, input, rc(), client);
  } catch (error) {
    if (isConnectorError(error)) return { error, requests };
    throw error;
  }
  throw new Error("Expected a connector error");
}

const shown = (error: ReturnType<typeof createConnectorError>, action: string) => {
  const answer = publicToolError(rc(), "https://mcp.comvenio.app", error, "write", action);
  const structured = answer.structuredContent as { detail?: string; message: string; code: string };
  return { detail: structured.detail, message: structured.message, code: structured.code, text: (answer.content[0] as { text: string }).text };
};

describe("hours_invalid: <grund> (§ 7, § 8.4)", () => {
  const SENTENCES: Record<string, string> = {
    ende_vor_beginn: "Das Ende muss nach dem Beginn liegen.",
    zu_lang: "Ein Zeitfenster gilt für einen Tag (höchstens 24 Stunden); bitte je Tag ein Fenster.",
    tag_passt_nicht: "Der angegebene Tag passt nicht zum Beginn des Zeitfensters.",
    ueberschneidung: "Zwei Zeitfenster überschneiden sich.",
  };
  const window = { opens_at: "2027-06-18T18:00:00+02:00", closes_at: "2027-06-19T01:00:00+02:00" };

  test("the four reasons of the contract", () => {
    expect([...HOURS_INVALID_REASONS] as string[]).toEqual(Object.keys(SENTENCES));
  });

  for (const [reason, sentence] of Object.entries(SENTENCES)) {
    test(`422 hours_invalid: ${reason} arrives with "Es wurde nichts geändert." and the fixed sentence`, async () => {
      const { error } = await refused(AREA, { operation: "hours_set", area_id: area, hours: [window] }, 422, { detail: `hours_invalid: ${reason}` });
      expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: `hours_invalid: ${reason}` });
      expect(publicReasonSentence("VALIDATION_FAILED", `hours_invalid: ${reason}`, "de")).toBe(`Es wurde nichts geändert. ${sentence}`);
      expect(publicReasonSentence("VALIDATION_FAILED", `hours_invalid: ${reason}`, "en")).toStartWith("Nothing was changed. ");
      const answer = shown(error, AREA);
      expect(answer.detail).toBe(`hours_invalid: ${reason}`);
      expect(answer.message).toContain(`Es wurde nichts geändert. ${sentence}`);
    });
  }

  test("an unknown reason is cut to hours_invalid, which has its own sentence", async () => {
    const { error } = await refused(AREA, { operation: "hours_set", area_id: area, hours: [window] }, 422, { detail: "hours_invalid: mondphase 2027-06-18" });
    expect(error.detail).toBe("hours_invalid");
    expect(publicReasonSentence("VALIDATION_FAILED", "hours_invalid", "de")).toBe("Es wurde nichts geändert. Die Öffnungszeiten sind ungültig.");
    expect(shown(error, AREA).detail).toBe("hours_invalid");
  });

  test("a raw service text after a known reason never passes (only the reviewed form)", () => {
    const raw = shown(createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail: "hours_invalid: ueberschneidung am 2027-06-18 18:00", request_id: "r", retryable: false }), AREA);
    expect(raw.detail).toBe("hours_invalid");
  });

  test("the CLI's own check names ende_vor_beginn for end <= start, before any request (§ 8.5)", async () => {
    for (const hours of [
      [{ opens_at: window.closes_at, closes_at: window.opens_at }],
      [{ opens_at: window.opens_at, closes_at: window.opens_at }],
      // An earlier window with another fault (too long) and a later one with end <= start: the CLI names ende_vor_beginn.
      [{ opens_at: "2027-06-18T08:00:00+02:00", closes_at: "2027-06-19T12:00:00+02:00" }, { opens_at: window.closes_at, closes_at: window.opens_at }],
    ]) {
      const { error, requests } = await refused(AREA, { operation: "hours_set", area_id: area, hours }, 500, {});
      expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "hours_invalid: ende_vor_beginn" });
      expect(requests).toEqual([]);
      expect(shown(error, AREA).message).toContain("Es wurde nichts geändert. Das Ende muss nach dem Beginn liegen.");
    }
  });
});

describe("table refusals with a fixed code (§ 6, § 8.4)", () => {
  const MESSAGES: Record<string, string> = {
    table_occupied: "Der Tisch ist schon belegt – bitte zuerst freigeben oder ersetzen",
    table_occupation_changed: "Der Tisch wurde inzwischen anders belegt – bitte neu laden",
    table_two_parties: "Ein Tisch kann nur einer Partei zugeordnet sein.",
    table_number_taken: "Diese Tischnummer ist in diesem Plan an diesem Tag schon vergeben.",
  };

  for (const [code, message] of Object.entries(MESSAGES)) {
    test(`409 ${code} arrives as CONFLICT with "Es wurde nichts geändert." and the fixed message`, async () => {
      const { error } = await refused(TABLE, { operation: "update", table_id: table, changes: { number: 12 } }, 409, { detail: { code, message } });
      expect(error).toMatchObject({ code: "CONFLICT", detail: code });
      const sentence = publicReasonSentence("CONFLICT", code, "de")!;
      expect(sentence).toStartWith(`Es wurde nichts geändert. ${message}`);
      expect(publicReasonSentence("CONFLICT", code, "en")).toStartWith("Nothing was changed. ");
      const answer = shown(error, TABLE);
      expect(answer.detail).toBe(code);
      expect(answer.message).toContain(sentence);
    });
  }

  test("create refuses table_number_taken the same way", async () => {
    const { error } = await refused(TABLE, { operation: "create", table: { plan_id: plan, event_id: event, number: 12 } }, 409, { detail: { code: "table_number_taken", message: MESSAGES.table_number_taken } });
    expect(shown(error, TABLE).detail).toBe("table_number_taken");
  });
});

// The whole action over the connector (§ 11 "über die echte Action"): the domain runtime, the input
// check, the handler and the public error of the CLI channel.
describe("hours_set over the real action", () => {
  const upstream: string[] = [];
  let hoursAnswer: { status: number; body: unknown } = { status: 200, body: [] };
  let api: ReturnType<typeof Bun.serve>;
  let store: InMemoryDomainStateStore;
  let server: McpHttpServer;
  let baseUrl: string;
  const subject = "77777777-7777-4777-8777-777777777777";

  beforeAll(async () => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        upstream.push(`${request.method} ${path}`);
        if (request.method === "GET" && path.endsWith(`/events/areas/${area}`)) return Response.json({ id: area, event_id: event });
        if (request.method === "GET" && path.endsWith(`/events/${event}`)) return Response.json({ id: event, club_id: club, title: "Gründungsfest" });
        if (request.method === "PUT" && path.endsWith(`/events/areas/${area}/hours`)) return Response.json(hoursAnswer.body, { status: hoursAnswer.status });
        return Response.json({ detail: "unexpected" }, { status: 404 });
      },
    });
    store = new InMemoryDomainStateStore();
    const principal = (): AuthenticatedConnectorPrincipal => ({
      subject_id: subject,
      oauth_grant_id: "88888888-8888-4888-8888-888888888888",
      client_id: "https://provider.example/client.json",
      provider: null,
      club_id: club,
      scopes: ["club.read", "event.read", "event.write"],
      expires_at_epoch_seconds: Math.floor(Date.now() / 1_000) + 900,
      backend_actor_token: "backend-actor-token",
    });
    const capability = (): CapabilitySnapshot => {
      const now = new Date();
      return {
        subject_id: subject,
        member_id: "99999999-9999-4999-8999-999999999999",
        club_id: club,
        department_ids: [],
        permissions: { manage_events: true, view_events: true },
        sources: [],
        capability_version: "C".repeat(43),
        generated_at: now.toISOString(),
        observed_at: now.toISOString(),
        expires_at: new Date(now.getTime() + 60_000).toISOString(),
      };
    };
    server = new McpHttpServer({
      environment: "development",
      public_origin: "https://mcpdev.comvenio.app",
      edge_shared_secret: null,
      allowed_hosts: ["127.0.0.1"],
      allowed_origins: [],
      authenticator: { async authenticate() { return principal(); } },
      cli_authenticator: { async authenticate() { return principal(); } },
      cli_resource: "https://mcpdev.comvenio.app/cli",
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
    });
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

  let key = 0;
  async function call(input: Record<string, JsonValue>) {
    key += 1;
    const response = await fetch(`${baseUrl}/cli`, {
      method: "POST",
      headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: "Bearer cli-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: domainToolName(AREA), arguments: { input, idempotency_key: `12345678-1234-4234-8234-${String(key).padStart(12, "0")}` } } }),
    });
    const body = JSON.parse(await response.text()) as { result: { isError?: boolean; structuredContent?: Record<string, unknown>; content: { text: string }[] } };
    return body.result;
  }

  const window = { opens_at: "2027-06-18T18:00:00+02:00", closes_at: "2027-06-19T01:00:00+02:00" };

  for (const reason of ["ende_vor_beginn", "zu_lang", "tag_passt_nicht", "ueberschneidung"]) {
    test(`the service's hours_invalid: ${reason} reaches the caller with its sentence`, async () => {
      hoursAnswer = { status: 422, body: { detail: `hours_invalid: ${reason}` } };
      const result = await call({ operation: "hours_set", area_id: area, hours: [window] });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: `hours_invalid: ${reason}` });
      expect(String(result.structuredContent!.message)).toContain(publicReasonSentence("VALIDATION_FAILED", `hours_invalid: ${reason}`, "de")!);
    });
  }

  test("an unknown reason reaches the caller as hours_invalid", async () => {
    hoursAnswer = { status: 422, body: { detail: "hours_invalid: zu_frueh" } };
    const result = await call({ operation: "hours_set", area_id: area, hours: [window] });
    expect(result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "hours_invalid" });
  });

  test("end <= start: the CLI's own check names ende_vor_beginn, nothing reaches the service", async () => {
    upstream.length = 0;
    const result = await call({ operation: "hours_set", area_id: area, hours: [{ opens_at: window.closes_at, closes_at: window.opens_at }] });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "hours_invalid: ende_vor_beginn" });
    expect(String(result.structuredContent!.message)).toContain("Es wurde nichts geändert. Das Ende muss nach dem Beginn liegen.");
    expect(upstream.filter((entry) => entry.startsWith("PUT"))).toEqual([]);
  });

  test("a successful hours_set carries the warnings with the CLI's text", async () => {
    hoursAnswer = { status: 200, body: [{ id: "88888888-8888-4888-8888-888888888888", area_id: area, day: "2027-06-18", ...window, note: null, warnings: [{ code: "ausserhalb_fest", text: serviceText }] }] };
    const result = await call({ operation: "hours_set", area_id: area, hours: [window] });
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result.structuredContent)).toContain(FIXED.ausserhalb_fest);
    expect(JSON.stringify(result.structuredContent)).not.toContain("Max Mustermann");
  });
});
