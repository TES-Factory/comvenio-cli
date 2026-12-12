// festival-areas v1 § 2.3, § 2.4, § 3.6, § 4.2, § 8 (accepted for DEV only, 2026-12-11), CLI part (W8):
// - cai.event.09: days_show, day_set (version-bound day row), hours_day_set (windows of one day only);
//   add/bulk/copy at a festival day answer the reviewed reason with the festival root.
// - cai.event.10 / cai.event.11: lead and team with day_event_id, "remove all" with day_event_id or alle_tage.
// - cai.event.28: assign at a festival day, day_rule / day_rule_reset / day_rule_show (card rule per day),
//   sold_out with day_event_id (menu-sold-out-staff v1.1 § 5).
// - Every write is read back from the service's answer (K28): an answer of another form is no success.
// - Every refusal code of the services is a reviewed reason area_day_<code> with a fixed sentence.
// The services are built in parallel: every answer here is a sample of the contract's forms.
import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence, type RequestContext } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const AREA = "cai.event.09.area_list_add_show_update_delete_bulk_copy" as const;
const TEAM = "cai.event.10.assignment_list_add_remove_clear" as const;
const LEAD = "cai.event.11.lead_list_add_update_delete" as const;
const MENU = "cai.event.28.menu_list_assign_unassign" as const;

// Test identifiers, not real ones.
const club = "a1a1a1a1-1111-4111-8111-111111111111";
const otherClub = "a2a2a2a2-2222-4222-8222-222222222222";
const fest = "b1b1b1b1-1111-4111-8111-111111111111";
const day1 = "b2b2b2b2-2222-4222-8222-222222222201";
const day2 = "b2b2b2b2-2222-4222-8222-222222222202";
const area = "c1c1c1c1-1111-4111-8111-111111111111";
const member = "c2c2c2c2-2222-4222-8222-222222222222";
const eventMenu = "d1d1d1d1-1111-4111-8111-111111111111";
const menu = "e1e1e1e1-1111-4111-8111-111111111111";
const item = "f1f1f1f1-1111-4111-8111-111111111111";
const subject = "abababab-1111-4111-8111-111111111111";
const k8Context = { club_id: club, subject_id: subject, request_id: "synthetic" } as Args[3];

const DAY_PATH = `/events/areas/${area}/days/${day1}`;
const HOURS_PATH = `/events/areas/${area}/hours/days/${day1}`;
const RULE_PATH = `/menu/events/${day1}/areas/${area}/menu-rule`;
const SOLD_PATH = `/menu/events/menus/${eventMenu}/sold-out/${item}`;

const dayRow = (over: Record<string, unknown> = {}) => ({ day_event_id: day1, is_active: true, public_text: "Festzelt am Freitag", version: 4, ...over });
const windowIn = { opens_at: "2026-07-17T16:00:00+02:00", closes_at: "2026-07-17T23:30:00+02:00", note: null };
const hoursAnswer = (over: Record<string, unknown> = {}) => ({
  area_id: area, day_event_id: day1, version: 5,
  windows: [{ id: "99999999-9999-4999-8999-999999999991", area_id: area, day: "2026-07-17", opens_at: "2026-07-17T14:00:00Z", closes_at: "2026-07-17T21:30:00Z", note: null, day_event_id: day1 }],
  ...over,
});
const ruleAnswer = (over: Record<string, unknown> = {}) => ({ mode: "eigene", gesetzt: true, aktiv: true, karten: [eventMenu], ...over });
const switched = (soldOut: boolean, over: Record<string, unknown> = {}) => ({ event_menu_id: eventMenu, menu_item_id: item, sold_out: soldOut, version: 7, ...over });

const cards = [{ id: eventMenu, event_id: fest, menu_id: menu, event_area_id: area, club_id: club, sold_out_item_ids: [] }];

function client(answers: Record<string, unknown>, clubOf: string = club) {
  const requests: any[] = [];
  const api = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path === `/events/areas/${area}`) return { id: area, event_id: fest, club_id: clubOf, name: "Festzelt" };
      if (r.method === "GET" && [`/events/${fest}`, `/events/${day1}`, `/events/${day2}`].includes(r.path)) return { id: r.path.split("/").pop(), club_id: clubOf, title: "Gründungsfest" };
      if (r.method === "GET" && r.path === `/menu/events/${fest}/menus`) return cards;
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (typeof answer === "function") return answer(r);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Args[4];
  return { api, requests };
}
const writes = (requests: any[]) => requests.filter((r) => r.method !== "GET");
const parse = (id: keyof typeof K8_ACTION_SCHEMAS, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[id].input.safeParse({ club_id: club, ...raw });
async function run(id: Parameters<typeof executeK8Operation>[0], operation: string, raw: Record<string, unknown>, answers: Record<string, unknown>, clubOf?: string) {
  const input = K8_ACTION_SCHEMAS[id].input.parse({ club_id: club, operation, ...raw }) as Args[2];
  const { api, requests } = client(answers, clubOf);
  const result = await executeK8Operation(id, operation, input, k8Context, api);
  expect(K8_ACTION_SCHEMAS[id].output.safeParse(result).success).toBe(true);
  return { result: result as any, requests };
}
const resultCheck = (id: keyof typeof K8_ACTION_SCHEMAS, operation: string) => (K8_ACTION_SCHEMAS[id] as any).results?.[operation] as ((result: unknown, input: unknown) => boolean) | undefined;
const requestContext = (): RequestContext => ({
  request_id: "f9f9f9f9-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic", subject_id: subject,
  oauth_grant_id: "f8f8f8f8-2222-4222-8222-222222222222", club_id: club, department_id: null, scopes: ["event.read", "event.write"],
  capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});
/** The service answers a refusal: the error as the client would raise it, with the coded object passed to on_error_detail. */
function refused(status: number, code: string, extra: Record<string, unknown> = {}, kind: "CONFLICT" | "VALIDATION_FAILED" | "NOT_FOUND" = status === 409 || status === 423 || status === 410 || status === 503 ? "CONFLICT" : "VALIDATION_FAILED") {
  return (r: any) => {
    r.on_error_detail?.(status, { code, ...extra });
    throw createConnectorError({ code: kind, message: "refused", request_id: "synthetic", retryable: false, detail: code, ...(status === 503 ? { nothing_written: true as const } : {}) });
  };
}
async function refusalOf(id: Parameters<typeof executeK8Operation>[0], operation: string, raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[id].input.parse({ club_id: club, operation, ...raw }) as Args[2];
  const { api, requests } = client(answers);
  const error = await executeK8Operation(id, operation, input, k8Context, api).then(() => null, (e) => e);
  return { error, requests };
}

describe("§ 2.4: days_show reads the day rows of the area", () => {
  test("input: area_id only; GET /events/areas/{id}/days after the club check; the answer passes", async () => {
    expect(parse(AREA, { operation: "days_show", area_id: area }).success).toBe(true);
    expect(parse(AREA, { operation: "days_show" }).success).toBe(false);
    const rows = [dayRow({ counts: { windows: 1, program: 2, tasks: 0, shifts: 0, menus_own: null } }), dayRow({ day_event_id: day2, is_active: false, public_text: null, version: null })];
    const { result, requests } = await run(AREA, "days_show", { area_id: area }, { [`GET /events/areas/${area}/days`]: rows });
    expect(writes(requests)).toEqual([]);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /events/areas/${area}`, `GET /events/${fest}`, `GET /events/areas/${area}/days`]);
    expect(result).toEqual(rows);
  });
  test("an area of another club is refused before the days are read", async () => {
    const input = K8_ACTION_SCHEMAS[AREA].input.parse({ club_id: club, operation: "days_show", area_id: area }) as Args[2];
    const other = client({ [`GET /events/areas/${area}/days`]: [] }, otherClub);
    const refusedError = await executeK8Operation(AREA, "days_show", input, k8Context, other.api).then(() => null, (e) => e);
    expect(isConnectorError(refusedError)).toBe(true);
    expect(other.requests.some((r) => r.path.endsWith("/days"))).toBe(false);
  });
});

describe("§ 2.4: day_set writes the day row bound to its version and reads it back", () => {
  const send = { operation: "day_set", area_id: area, day_event_id: day1, is_active: true, public_text: "Festzelt am Freitag", version: 3 };
  test("input: is_active, public_text (null = the area's text) and version (null = day without row) are all sent", () => {
    expect(parse(AREA, send).success).toBe(true);
    expect(parse(AREA, { ...send, public_text: null, version: null }).success).toBe(true);
    for (const missing of ["is_active", "public_text", "version", "day_event_id"]) {
      const { [missing]: _removed, ...rest } = send as Record<string, unknown>;
      expect(parse(AREA, rest).success).toBe(false);
    }
    expect(parse(AREA, { ...send, version: "3" }).success).toBe(false);
    expect(parse(AREA, { ...send, extra: 1 }).success).toBe(false);
  });
  test("exactly one PUT with the three fields; the stored row is the answer", async () => {
    const { result, requests } = await run(AREA, "day_set", send, { [`PUT ${DAY_PATH}`]: dayRow({ version: 4 }) });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0]).toMatchObject({ method: "PUT", service: "event", path: DAY_PATH });
    expect(writes(requests)[0].body).toEqual({ is_active: true, public_text: "Festzelt am Freitag", version: 3 });
    expect(result).toEqual(dayRow({ version: 4 }));
  });
  test("read back (K28): only the stored row of this day with the sent state and a higher version is success", () => {
    const check = resultCheck(AREA, "day_set")!;
    expect(check).toBeDefined();
    expect(check(dayRow({ version: 4 }), send)).toBe(true);
    expect(check(dayRow({ version: 1 }), { ...send, version: null })).toBe(true);
    expect(check(dayRow({ version: 3 }), send)).toBe(false); // version did not rise
    expect(check(dayRow({ is_active: false }), send)).toBe(false);
    expect(check(dayRow({ public_text: "anders" }), send)).toBe(false);
    expect(check(dayRow({ day_event_id: day2 }), send)).toBe(false);
    expect(check([dayRow()], send)).toBe(false);
    expect(check({ ok: true }, send)).toBe(false);
  });
  test("the definition: club preflight, then the day route; reversible and public", () => {
    const op = K8_ACTION_DEFINITIONS[AREA].operations.day_set!;
    expect(op.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET event /events/areas/{area_id} preflight", "GET event /events/{event_id} preflight",
      "PUT event /events/areas/{area_id}/days/{day_event_id} mutation",
    ]);
    expect(op.risk_class).toBe("reversible_write");
    expect(op.external_effect).toBe("comvenio_public");
    const show = K8_ACTION_DEFINITIONS[AREA].operations.days_show!;
    expect(show.risk_class).toBe("read");
    expect(show.backend_routes.at(-1)).toMatchObject({ method: "GET", normalized_path_template: "/events/areas/{area_id}/days" });
  });
});

describe("§ 2.3: hours_day_set replaces the windows of one day only", () => {
  const send = { operation: "hours_day_set", area_id: area, day_event_id: day1, windows: [windowIn], version: 4 };
  test("input: windows (at most 21, as the service) and version are sent; the old key hours is no input", () => {
    expect(parse(AREA, send).success).toBe(true);
    expect(parse(AREA, { ...send, windows: [] }).success).toBe(true);
    expect(parse(AREA, { ...send, windows: Array.from({ length: 22 }, () => windowIn) }).success).toBe(false);
    expect(parse(AREA, { ...send, version: undefined }).success).toBe(false);
    expect(parse(AREA, { ...send, hours: [windowIn] }).success).toBe(false);
  });
  test("one PUT to the day route with {windows, version}; the answer is the day's windows", async () => {
    const { result, requests } = await run(AREA, "hours_day_set", send, { [`PUT ${HOURS_PATH}`]: hoursAnswer() });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0]).toMatchObject({ method: "PUT", service: "event", path: HOURS_PATH });
    expect(writes(requests)[0].body).toEqual({ windows: [windowIn], version: 4 });
    expect(result.windows).toHaveLength(1);
  });
  test("an end before the start stops before any request (as hours_set)", async () => {
    const bad = { ...send, windows: [{ ...windowIn, closes_at: "2026-07-17T10:00:00+02:00" }] };
    const input = K8_ACTION_SCHEMAS[AREA].input.parse({ club_id: club, ...bad }) as Args[2];
    const { api, requests } = client({});
    const error = await executeK8Operation(AREA, "hours_day_set", input, k8Context, api).then(() => null, (e) => e);
    expect(error).toMatchObject({ detail: "hours_invalid: ende_vor_beginn" });
    expect(requests).toEqual([]);
  });
  test("read back (K28): the area, the day and as many windows as were sent", () => {
    const check = resultCheck(AREA, "hours_day_set")!;
    expect(check).toBeDefined();
    expect(check(hoursAnswer(), send)).toBe(true);
    expect(check(hoursAnswer({ windows: [] }), { ...send, windows: [] })).toBe(true);
    expect(check(hoursAnswer({ windows: [] }), send)).toBe(false);
    expect(check(hoursAnswer({ day_event_id: day2 }), send)).toBe(false);
    expect(check(hoursAnswer({ area_id: member }), send)).toBe(false);
    expect(check([], send)).toBe(false);
  });
  test("the definition: reversible, public; the day route after the club check", () => {
    const op = K8_ACTION_DEFINITIONS[AREA].operations.hours_day_set!;
    expect(op.backend_routes.at(-1)).toMatchObject({ method: "PUT", normalized_path_template: "/events/areas/{area_id}/hours/days/{day_event_id}" });
    expect(op.risk_class).toBe("reversible_write");
    expect(op.external_effect).toBe("comvenio_public");
  });
});

describe("§ 3.6: lead and team with a day", () => {
  test("a lead names its day (null = every day) and the body carries it", async () => {
    expect(parse(LEAD, { operation: "add", area_id: area, lead: { member_id: member, title: "Leitung", day_event_id: day1 } }).success).toBe(true);
    expect(parse(LEAD, { operation: "add", area_id: area, lead: { member_id: member, day_event_id: null } }).success).toBe(true);
    const { requests } = await run(LEAD, "add", { area_id: area, lead: { member_id: member, title: "Leitung", is_default: true, day_event_id: day1 } }, {
      [`POST /events/areas/${area}/leads`]: { id: member, club_id: club, event_area_id: area, member_id: member, day_event_id: day1, is_default: true },
    });
    expect(writes(requests)[0].body).toMatchObject({ member_id: member, title: "Leitung", club_id: club, event_area_id: area, day_event_id: day1 });
  });
  test("team add sends day_event_id; remove sends it as a query; clear needs a day or alle_tage:true", async () => {
    const added = await run(TEAM, "add", { area_id: area, event_id: fest, member_id: member, day_event_id: day1 }, {
      [`POST /events/areas/${area}/assign-member`]: { id: member, event_area_id: area, member_id: member, day_event_id: day1 },
    });
    expect(writes(added.requests)[0].body).toMatchObject({ event_area_id: area, member_id: member, event_id: fest, day_event_id: day1 });
    const everyDay = await run(TEAM, "add", { area_id: area, event_id: fest, member_id: member }, {
      [`POST /events/areas/${area}/assign-member`]: { id: member, event_area_id: area, member_id: member, day_event_id: null },
    });
    expect("day_event_id" in writes(everyDay.requests)[0].body).toBe(false);
    const removed = await run(TEAM, "remove", { area_id: area, member_id: member, day_event_id: day1 }, { [`DELETE /events/areas/${area}/assign-member/${member}`]: {} });
    expect(writes(removed.requests)[0].query).toEqual({ day_event_id: day1 });
    const clearedDay = await run(TEAM, "clear", { area_id: area, day_event_id: day1 }, { [`DELETE /events/areas/${area}/assignments`]: {} });
    expect(writes(clearedDay.requests)[0].query).toEqual({ day_event_id: day1 });
    const clearedAll = await run(TEAM, "clear", { area_id: area, alle_tage: true }, { [`DELETE /events/areas/${area}/assignments`]: {} });
    expect(writes(clearedAll.requests)[0].query).toEqual({ alle_tage: "true" });
    expect(parse(TEAM, { operation: "clear", area_id: area, day_event_id: day1, alle_tage: true }).success).toBe(false);
  });
});

describe("§ 4.2, § 8: the card rule per day (cai.event.28)", () => {
  test("assign at a festival day: event_id is the day, event_area_id the area of the festival root", async () => {
    const { requests } = await run(MENU, "assign", { event_id: day1, event_area_id: area, menu_id: menu }, { [`POST /menu/events/menus`]: { id: eventMenu, event_id: day1, event_area_id: area } });
    expect(writes(requests)[0].body).toMatchObject({ event_id: day1, event_area_id: area, menu_id: menu });
  });
  test("day_rule: PUT {mode} to the rule route of the day, after the club check of the day; the answer is read back", async () => {
    expect(parse(MENU, { operation: "day_rule", event_id: day1, event_area_id: area, mode: "eigene" }).success).toBe(true);
    for (const mode of ["wie_fest", "keine"]) expect(parse(MENU, { operation: "day_rule", event_id: day1, event_area_id: area, mode }).success).toBe(true);
    expect(parse(MENU, { operation: "day_rule", event_id: day1, event_area_id: area, mode: "alle" }).success).toBe(false);
    expect(parse(MENU, { operation: "day_rule", event_id: day1, event_area_id: area }).success).toBe(false);
    const { result, requests } = await run(MENU, "day_rule", { event_id: day1, event_area_id: area, mode: "eigene" }, { [`PUT ${RULE_PATH}`]: ruleAnswer() });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0]).toMatchObject({ method: "PUT", service: "supply", path: RULE_PATH, body: { mode: "eigene" } });
    expect(requests[0]).toMatchObject({ method: "GET", path: `/events/${day1}` });
    expect(result).toEqual(ruleAnswer());
  });
  test("read back (K28): mode as sent and set; reset answers wie_fest, not set; a bare form is no success", () => {
    const rule = resultCheck(MENU, "day_rule")!;
    const reset = resultCheck(MENU, "day_rule_reset")!;
    expect(typeof rule).toBe("function");
    expect(typeof reset).toBe("function");
    const sent = { event_id: day1, event_area_id: area, mode: "keine" };
    expect(rule(ruleAnswer({ mode: "keine", karten: [] }), sent)).toBe(true);
    expect(rule(ruleAnswer({ mode: "wie_fest" }), sent)).toBe(false);
    expect(rule(ruleAnswer({ mode: "keine", gesetzt: false }), sent)).toBe(false);
    expect(rule({ mode: "keine" }, sent)).toBe(false);
    expect(reset(ruleAnswer({ mode: "wie_fest", gesetzt: false }), {})).toBe(true);
    expect(reset(ruleAnswer({ mode: "eigene" }), {})).toBe(false);
    expect(reset(ruleAnswer({ mode: "wie_fest", gesetzt: true }), {})).toBe(false);
  });
  test("day_rule_reset: DELETE without a body", async () => {
    const { result, requests } = await run(MENU, "day_rule_reset", { event_id: day1, event_area_id: area }, { [`DELETE ${RULE_PATH}`]: ruleAnswer({ mode: "wie_fest", gesetzt: false, karten: [] }) });
    expect(writes(requests)[0]).toMatchObject({ method: "DELETE", service: "supply", path: RULE_PATH });
    expect(writes(requests)[0].body).toBeUndefined();
    expect(result.gesetzt).toBe(false);
  });
  test("day_rule_show reads the effective cards of the planner route (festival id, optional day)", async () => {
    const path = `/menu/events/${fest}/areas/${area}/effective-menus`;
    const { result, requests } = await run(MENU, "day_rule_show", { event_id: fest, event_area_id: area, day_event_id: day1 }, { [`GET ${path}`]: ruleAnswer() });
    expect(writes(requests)).toEqual([]);
    expect(requests.at(-1)).toMatchObject({ method: "GET", service: "supply", path, query: { day_event_id: day1 } });
    expect(result).toEqual(ruleAnswer());
  });
  test("the definitions: rule writes are critical and public, with the club check of the event first", () => {
    for (const name of ["day_rule", "day_rule_reset"]) {
      const op = K8_ACTION_DEFINITIONS[MENU].operations[name]!;
      expect(op.risk_class).toBe("critical_write");
      expect(op.external_effect).toBe("comvenio_public");
      expect(op.backend_routes[0]).toMatchObject({ method: "GET", service: "event", purpose: "preflight" });
    }
    expect(K8_ACTION_DEFINITIONS[MENU].operations.day_rule!.backend_routes.at(-1)).toMatchObject({ method: "PUT", service: "supply", normalized_path_template: "/menu/events/{event_id}/areas/{event_area_id}/menu-rule" });
    expect(K8_ACTION_DEFINITIONS[MENU].operations.day_rule_show!.risk_class).toBe("read");
  });
  test("the previews say what changes on that day", async () => {
    const definition = K8_ACTION_DEFINITIONS[MENU];
    const rule = await buildEventPreview(definition, definition.operations.day_rule!, { club_id: club, operation: "day_rule", event_id: day1, event_area_id: area, mode: "keine" }, k8Context, client({}).api);
    expect(rule.safe_summary).toContain("Festtag");
    expect(rule.safe_summary).toContain("keine Karte");
    const eigene = await buildEventPreview(definition, definition.operations.day_rule!, { club_id: club, operation: "day_rule", event_id: day1, event_area_id: area, mode: "eigene" }, k8Context, client({}).api);
    expect(eigene.safe_summary).not.toBe(rule.safe_summary);
    const reset = await buildEventPreview(definition, definition.operations.day_rule_reset!, { club_id: club, operation: "day_rule_reset", event_id: day1, event_area_id: area }, k8Context, client({}).api);
    expect(reset.safe_summary).toContain("Karten des Fests");
  });
});

describe("menu-sold-out-staff v1.1 § 5: sold_out with a festival day", () => {
  const send = { operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: true };
  test("day_event_id is optional input; it goes into the body and the answer names it", async () => {
    expect(parse(MENU, send).success).toBe(true);
    expect(parse(MENU, { ...send, day_event_id: day1 }).success).toBe(true);
    expect(parse(MENU, { ...send, day_event_id: "kein-tag" }).success).toBe(false);
    const { result, requests } = await run(MENU, "sold_out", { ...send, day_event_id: day1 }, { [`PUT ${SOLD_PATH}`]: switched(true, { day_event_id: day1 }) });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0].body).toEqual({ sold_out: true, day_event_id: day1 });
    expect(result).toEqual(switched(true, { day_event_id: day1 }));
  });
  test("without a day the body is as before", async () => {
    const { requests } = await run(MENU, "sold_out", send, { [`PUT ${SOLD_PATH}`]: switched(true) });
    expect(writes(requests)[0].body).toEqual({ sold_out: true });
  });
  test("read back: with a day sent, the answer must name the same day (an older service would switch the whole card)", () => {
    const check = resultCheck(MENU, "sold_out")!;
    const sentDay = { ...send, day_event_id: day1 };
    expect(check(switched(true, { day_event_id: day1 }), sentDay)).toBe(true);
    expect(check(switched(true), sentDay)).toBe(false);
    expect(check(switched(true, { day_event_id: day2 }), sentDay)).toBe(false);
    expect(check(switched(true), send)).toBe(true);
    expect(check(switched(true, { day_event_id: day1 }), send)).toBe(true); // a day card names its own day
    expect(check(switched(false, { day_event_id: day1 }), sentDay)).toBe(false);
  });
  test("the preview names the day when one is sent", async () => {
    const definition = K8_ACTION_DEFINITIONS[MENU];
    const without = await buildEventPreview(definition, definition.operations.sold_out!, { club_id: club, ...send }, k8Context, client({}).api);
    const withDay = await buildEventPreview(definition, definition.operations.sold_out!, { club_id: club, ...send, day_event_id: day1 }, k8Context, client({}).api);
    expect(withDay.safe_summary).toContain("Festtag");
    expect(without.safe_summary).not.toContain("Festtag");
  });
});

/** Every code of the services' day routes: the reviewed reason, its status kind and where it is raised. */
const CODES: { code: string; status: number }[] = [
  { code: "fest_nicht_umgestellt", status: 422 }, { code: "bereich_gehoert_zum_fest", status: 422 }, { code: "text_leer", status: 422 },
  { code: "stand_veraltet", status: 409 }, { code: "tag_hat_eintraege", status: 409 }, { code: "pruefung_nicht_moeglich", status: 503 },
  { code: "tag_nicht_im_fest", status: 422 }, { code: "bereich_tag_inaktiv", status: 422 }, { code: "bereich_nicht_im_fest", status: 422 },
  { code: "bereich_name_vergeben", status: 409 }, { code: "tagesroute_verwenden", status: 422 }, { code: "tag_noetig", status: 422 },
  { code: "tag_passt_nicht", status: 422 }, { code: "karte_nicht_am_tag", status: 422 }, { code: "fest_wird_umgestellt", status: 423 },
  { code: "bereich_zusammengefuehrt", status: 410 },
];

describe("reviewed reasons: every code of the day routes is area_day_<code> with a fixed sentence", () => {
  test("each reviewed reason has a German and an English sentence that says nothing was changed or names the way on", () => {
    for (const { code } of CODES) {
      const de = publicReasonSentence("VALIDATION_FAILED", `area_day_${code}`, "de") ?? publicReasonSentence("CONFLICT", `area_day_${code}`, "de");
      const en = publicReasonSentence("VALIDATION_FAILED", `area_day_${code}`, "en") ?? publicReasonSentence("CONFLICT", `area_day_${code}`, "en");
      expect(typeof de).toBe("string");
      expect(typeof en).toBe("string");
      expect(de!.length).toBeGreaterThan(20);
      expect(de).not.toContain("Error");
    }
  });
  const routes: { id: Parameters<typeof executeK8Operation>[0]; operation: string; raw: Record<string, unknown>; key: string }[] = [
    { id: AREA, operation: "day_set", raw: { area_id: area, day_event_id: day1, is_active: false, public_text: null, version: 1 }, key: `PUT ${DAY_PATH}` },
    { id: AREA, operation: "hours_day_set", raw: { area_id: area, day_event_id: day1, windows: [windowIn], version: 1 }, key: `PUT ${HOURS_PATH}` },
    { id: AREA, operation: "hours_set", raw: { area_id: area, hours: [windowIn] }, key: `PUT /events/areas/${area}/hours` },
    { id: AREA, operation: "add", raw: { event_id: day1, area: { name: "Bar" } }, key: "POST /events/areas/" },
    { id: TEAM, operation: "clear", raw: { area_id: area }, key: `DELETE /events/areas/${area}/assignments` },
    { id: LEAD, operation: "add", raw: { area_id: area, lead: { member_id: member, day_event_id: day1 } }, key: `POST /events/areas/${area}/leads` },
    { id: MENU, operation: "day_rule", raw: { event_id: day1, event_area_id: area, mode: "keine" }, key: `PUT ${RULE_PATH}` },
    { id: MENU, operation: "sold_out", raw: { event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: true, day_event_id: day1 }, key: `PUT ${SOLD_PATH}` },
  ];
  for (const route of routes) {
    test(`${route.operation}: every service code becomes its reviewed reason (and keeps "nothing written")`, async () => {
      for (const { code, status } of CODES.filter((entry) => !["tag_hat_eintraege", "bereich_gehoert_zum_fest"].includes(entry.code))) {
        const { error } = await refusalOf(route.id, route.operation, route.raw, { [route.key]: refused(status, code) });
        expect(isConnectorError(error)).toBe(true);
        // The staff check's 503 of the supply-service keeps its own reviewed bare reason (menu-sold-out-staff v1 § 1).
        const expected = route.id === MENU && code === "pruefung_nicht_moeglich" ? code : `area_day_${code}`;
        expect(error.detail).toBe(expected);
        const shown = publicToolError(requestContext(), "https://mcpdev.comvenio.app", error, "write", route.id);
        expect(shown.structuredContent).toMatchObject({ detail: expected });
      }
    });
  }
  test("a code of another meaning is not renamed", async () => {
    const { error } = await refusalOf(AREA, "day_set", { area_id: area, day_event_id: day1, is_active: true, public_text: null, version: 1 }, { [`PUT ${DAY_PATH}`]: refused(422, "etwas_anderes") });
    expect(error.detail).toBe("etwas_anderes");
  });
  test("tag_hat_eintraege carries the counts of the day, words and numbers only", async () => {
    const raw = { area_id: area, day_event_id: day1, is_active: false, public_text: null, version: 4 };
    const counts = { windows: 2, program: 1, tasks: 0, shifts: 3, menus_own: null };
    const { error } = await refusalOf(AREA, "day_set", raw, { [`PUT ${DAY_PATH}`]: refused(409, "tag_hat_eintraege", { counts }) });
    expect(error.detail).toBe("area_day_tag_hat_eintraege (fenster: 2, programm: 1, aufgaben: 0, schichten: 3, karten: ?)");
    const shown = publicToolError(requestContext(), "https://mcpdev.comvenio.app", error, "write", AREA);
    expect(shown.structuredContent).toMatchObject({ detail: error.detail });
    expect(JSON.stringify(shown.structuredContent)).toContain("Einträge");
    const hostile = await refusalOf(AREA, "day_set", raw, { [`PUT ${DAY_PATH}`]: refused(409, "tag_hat_eintraege", { counts: { windows: "x; DROP", program: -1, tasks: 1.5, shifts: {}, menus_own: 1e9 } }) });
    expect(hostile.error.detail).toBe("area_day_tag_hat_eintraege (fenster: ?, programm: ?, aufgaben: ?, schichten: ?, karten: ?)");
    const bare = await refusalOf(AREA, "day_set", raw, { [`PUT ${DAY_PATH}`]: refused(409, "tag_hat_eintraege") });
    expect(bare.error.detail).toBe("area_day_tag_hat_eintraege");
  });
  test("bereich_gehoert_zum_fest names the festival root (add, bulk, copy)", async () => {
    const root = fest;
    for (const [operation, raw, key] of [
      ["add", { event_id: day1, area: { name: "Bar" } }, "POST /events/areas/"],
      ["bulk", { event_id: day1, areas: [{ name: "Bar" }] }, "POST /events/areas/bulk"],
      ["copy", { source_area_ids: [area], target_event_ids: [day2] }, "POST /events/areas/copy-to-events"],
    ] as const) {
      const { error } = await refusalOf(AREA, operation, raw as Record<string, unknown>, { [key]: refused(422, "bereich_gehoert_zum_fest", { festival_id: root }) });
      expect(error.detail).toBe(`area_day_bereich_gehoert_zum_fest (fest: ${root})`);
      const shown = publicToolError(requestContext(), "https://mcpdev.comvenio.app", error, "write", AREA);
      expect(shown.structuredContent).toMatchObject({ detail: error.detail });
    }
    const hostile = await refusalOf(AREA, "add", { event_id: day1, area: { name: "Bar" } }, { "POST /events/areas/": refused(422, "bereich_gehoert_zum_fest", { festival_id: "nicht-lesbar <script>" }) });
    expect(hostile.error.detail).toBe("area_day_bereich_gehoert_zum_fest");
  });
});

describe("the client: a 503 pruefung_nicht_moeglich of the event-service's day route is a refusal with nothing written", () => {
  async function refusedWith(service: "event" | "supply" | "club", body: unknown) {
    const fetchImpl = (async () => Response.json(body, { status: 503 })) as unknown as typeof fetch;
    const api = createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test" }, { fetch: fetchImpl });
    return api.request({ method: "PUT", service, path: DAY_PATH, context: requestContext(), body: {} }).then(() => null, (e) => e);
  }
  test("event: CONFLICT, nothing written, never an unknown outcome", async () => {
    const error = await refusedWith("event", { detail: { code: "pruefung_nicht_moeglich", counts: { windows: null } } });
    expect(error).toMatchObject({ code: "CONFLICT", detail: "pruefung_nicht_moeglich", nothing_written: true });
  });
  test("day_set shows it as its own reason with nothing written", async () => {
    const answers = { [`PUT ${DAY_PATH}`]: async () => { throw await refusedWith("event", { detail: { code: "pruefung_nicht_moeglich" } }); } };
    const { error } = await refusalOf(AREA, "day_set", { area_id: area, day_event_id: day1, is_active: false, public_text: null, version: 1 }, answers);
    expect(error).toMatchObject({ detail: "area_day_pruefung_nicht_moeglich", nothing_written: true });
    expect(JSON.stringify(publicToolError(requestContext(), "https://mcpdev.comvenio.app", error, "write", AREA))).not.toContain("OUTCOME_UNKNOWN");
  });
  test("a service that is neither event nor supply stays an outage", async () => {
    const error = await refusedWith("club", { detail: "pruefung_nicht_moeglich" });
    expect(error.code).toBe("UPSTREAM_UNAVAILABLE");
  });
});

describe("menu-sold-out-staff v1.1 § 3: sold_out without a day at a card of a merged festival", () => {
  test("the service's 422 tag_noetig becomes the reviewed reason area_day_tag_noetig with the reviewed sentence", async () => {
    const raw = { event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: true };
    const { error } = await refusalOf(MENU, "sold_out", raw, { [`PUT ${SOLD_PATH}`]: refused(422, "tag_noetig") });
    expect(isConnectorError(error)).toBe(true);
    expect(error.detail).toBe("area_day_tag_noetig");
    const shown = publicToolError(requestContext(), "https://mcpdev.comvenio.app", error, "write", MENU);
    expect(shown.structuredContent).toMatchObject({ detail: "area_day_tag_noetig" });
  });
});
