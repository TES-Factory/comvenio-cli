// Contract event-festival-catering v3 (content decided by Tom 2026-12-07, event-service #184):
// the planner frees tables of parties that need none (release, all or nothing, on the read
// suggestion's version and with a confirmation); guest clubs and planners give an arrival per
// festival day (day_arrivals, with a time zone; [] clears, left out keeps); the summary, the
// suggestion and the planner's guest club list carry the new read fields.
import { describe, expect, test } from "bun:test";
import { createConnectorError } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "44444444-4444-4444-8444-444444444444";
const fest = "22222222-2222-4222-8222-222222222222";
const day = "55555555-5555-4555-8555-555555555555";
const day2 = "55555555-5555-4555-8555-555555555556";
const guestClub = "33333333-3333-4333-8333-333333333333";
const meal = "66666666-6666-4666-8666-666666666666";
const option = "77777777-7777-4777-8777-777777777777";
const plan = "88888888-8888-4888-8888-888888888888";
const table1 = "99999999-9999-4999-8999-999999999991";
const table2 = "99999999-9999-4999-8999-999999999992";
const group = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ME = "cai.event.32.meal_get_set_orders_summary_export_order" as const;
const TB = "cai.event.34.table_suggest_confirm" as const;
const GC = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as const;
type Action = typeof ME | typeof TB | typeof GC;
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];

type Answer = unknown | ((request: any) => unknown);
function fakeClient(answers: Record<string, Answer>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      return typeof answer === "function" ? (answer as (request: any) => unknown)(r) : answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}

const parse = (action: Action, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw });

async function run(action: Action, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(action, raw.operation as string, input, context, client);
  const parsed = K8_ACTION_SCHEMAS[action].output.safeParse(result);
  expect(parsed.success).toBe(true);
  return { result: result as any, parsed: parsed.data as any, requests };
}

async function refused(action: Action, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const error = await executeK8Operation(action, raw.operation as string, input, context, client).then(() => null, (e) => e);
  return { error, requests };
}

const FEST = `/events/${fest}`;
const DAY = `/events/${day}`;
const MINE = `${FEST}/guest-clubs/mine`;
const ownDay = { [`GET ${DAY}`]: { id: day, title: "Festsonntag", club_id: club } };
const ownFest = { [`GET ${FEST}`]: { id: fest, title: "100 Jahre FF Beispiel", club_id: club } };

describe("release: tables of parties that need none (catering v3 § 2.2)", () => {
  test("route, risk and scope: critical write on the festival day with a preflight read", () => {
    const definition = K8_ACTION_DEFINITIONS[TB].operations.release!;
    expect(definition.risk_class).toBe("critical_write");
    expect(definition.execution_gate).toBe("event_confirmation");
    expect(definition.required_scopes).toEqual(["event.write"]);
    const routes = definition.backend_routes;
    expect(routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/events/{event_id}" });
    expect(routes.at(-1)).toMatchObject({ method: "POST", normalized_path_template: "/events/{event_id}/table-suggestion/release" });
  });

  test("checks the day's club and sends the suggestion's version as If-Match, plan and tables in the body", async () => {
    const { parsed, requests } = await run(TB, { operation: "release", event_id: day, plan_id: plan, version: "t5", table_ids: [table1, table2] }, {
      ...ownDay, [`POST ${DAY}/table-suggestion/release`]: { released: [table1, table2], tables_version: "t6" },
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${DAY}`, `POST ${DAY}/table-suggestion/release`]);
    expect(requests[1]).toMatchObject({ if_match: "\"t5\"", body: { plan_id: plan, table_ids: [table1, table2] } });
    expect(parsed).toEqual({ released: [table1, table2], tables_version: "t6" });
  });

  test("the version as read is mandatory; tables 1 to 500, each once", () => {
    expect(parse(TB, { operation: "release", event_id: day, plan_id: plan, table_ids: [table1] }).success).toBe(false);
    expect(parse(TB, { operation: "release", event_id: day, plan_id: plan, version: "t5", table_ids: [] }).success).toBe(false);
    expect(parse(TB, { operation: "release", event_id: day, plan_id: plan, version: "t5", table_ids: [table1, table1] }).success).toBe(false);
    const many = Array.from({ length: 501 }, (_, i) => `99999999-9999-4999-8999-${String(i).padStart(12, "0")}`);
    expect(parse(TB, { operation: "release", event_id: day, plan_id: plan, version: "t5", table_ids: many }).success).toBe(false);
    expect(parse(TB, { operation: "release", event_id: day, plan_id: plan, version: "t5", table_ids: [table1] }).success).toBe(true);
  });

  test("a weak version is refused before any call", async () => {
    const { error, requests } = await refused(TB, { operation: "release", event_id: day, plan_id: plan, version: "W/\"t5\"", table_ids: [table1] }, {
      ...ownDay, [`POST ${DAY}/table-suggestion/release`]: {},
    });
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_weak_version" });
    expect(requests).toHaveLength(0);
  });

  test("a day of another club is refused before the write", async () => {
    const { error, requests } = await refused(TB, { operation: "release", event_id: day, plan_id: plan, version: "t5", table_ids: [table1] }, {
      [`GET ${DAY}`]: { id: day, club_id: otherClub }, [`POST ${DAY}/table-suggestion/release`]: {},
    });
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_not_in_club" });
    expect(requests.map((r) => r.method)).toEqual(["GET"]);
  });

  test("the preview names how many tables become free, all or none", async () => {
    const { client } = fakeClient(ownDay);
    const definition = K8_ACTION_DEFINITIONS[TB];
    const preview = await buildEventPreview(definition, definition.operations.release!, { club_id: club, operation: "release", event_id: day, plan_id: plan, version: "t5", table_ids: [table1, table2] }, context, client);
    expect(preview.effects).toContainEqual({ type: "tables_released", tables: 2 });
    expect(preview.safe_summary).toContain("2 Tische werden frei");
    expect(preview.safe_summary).toContain("alle oder keine");
    // The widget shows the exact count, not a fixed 1 (codex CLI catering v3, finding 6).
    expect(preview.affected_count).toBe(2);
  });

  test("a receipt without the new version or without exactly the named tables is no success (codex finding 4)", async () => {
    for (const receipt of [{}, null, { released: [table1, table2], tables_version: "" }, { released: [table1], tables_version: "t6" }, { released: [table1, "99999999-9999-4999-8999-999999999993"], tables_version: "t6" }]) {
      const { error, requests } = await refused(TB, { operation: "release", event_id: day, plan_id: plan, version: "t5", table_ids: [table1, table2] }, {
        ...ownDay, [`POST ${DAY}/table-suggestion/release`]: receipt,
      });
      expect(error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE", detail: "festival_release_receipt" });
      expect(requests).toHaveLength(2);
    }
  });
});

describe("the suggestion's new fields (catering v3 § 2–4)", () => {
  const suggestion = {
    version: "t5", day_event_id: day, plan_id: plan, seats_free: 16, seats_needed: 45, shortfall: 29,
    assignments: [],
    unassigned: [{ party: { guest_club_id: null, own_group_id: group }, name: "Feuerwehr Helfer", persons: 33, missing_seats: 33, tables_needed: 5 }],
    inconsistent_tables: [],
    held_by_inactive: [{ table_id: table1, number: 7, seats: 8, party: { type: "guest_club", id: guestClub, name: "TSV Beispiel" }, reason: "declined" }],
    typical_capacity: 8, free_tables_left: 1, missing_tables: 4, plan_tables: 0,
    plan_tables_other_days: [{ day_event_id: day2, day_title: "Festabend", tables: 20 }],
    held_elsewhere: [{ day_event_id: day2, day_title: "Festabend", plan_id: plan, tables: 3 }],
  };

  test("suggest passes held tables, tables needed and missing, and the plan's tables on other days", async () => {
    const { parsed } = await run(TB, { operation: "suggest", event_id: day, plan_id: plan }, { ...ownDay, [`GET ${DAY}/table-suggestion`]: suggestion });
    expect(parsed.held_by_inactive).toEqual(suggestion.held_by_inactive);
    expect(parsed.unassigned[0].tables_needed).toBe(5);
    expect(parsed).toMatchObject({ typical_capacity: 8, free_tables_left: 1, missing_tables: 4, plan_tables: 0 });
    expect(parsed.plan_tables_other_days).toEqual(suggestion.plan_tables_other_days);
    expect(parsed.held_elsewhere).toEqual(suggestion.held_elsewhere);
  });

  test("held tables go into release as they are", async () => {
    const { parsed } = await run(TB, { operation: "suggest", event_id: day, plan_id: plan }, { ...ownDay, [`GET ${DAY}/table-suggestion`]: suggestion });
    const next = parse(TB, { operation: "release", event_id: day, plan_id: plan, version: parsed.version, table_ids: parsed.held_by_inactive.map((h: any) => h.table_id) });
    expect(next.success).toBe(true);
  });

  test("a large valid suggestion still fits the output (codex finding 3)", async () => {
    const days = Array.from({ length: 61 }, (_, i) => ({ day_event_id: `55555555-5555-4555-8555-${String(i).padStart(12, "0")}`, day_title: "T".repeat(501), tables: 2 }));
    const held = Array.from({ length: 10_001 }, () => suggestion.held_by_inactive[0]);
    const answer = { ...suggestion, plan_tables_other_days: days, held_elsewhere: days.map((d) => ({ ...d, plan_id: plan })), held_by_inactive: held };
    const { parsed } = await run(TB, { operation: "suggest", event_id: day, plan_id: plan }, { ...ownDay, [`GET ${DAY}/table-suggestion`]: answer });
    expect(parsed.plan_tables_other_days).toHaveLength(61);
    expect(parsed.held_by_inactive).toHaveLength(10_001);
  });

  test("an unknown reason of the service passes as other, never as free text", async () => {
    const answer = { ...suggestion, held_by_inactive: [{ ...suggestion.held_by_inactive[0], reason: "Max Mustermann ist krank" }] };
    const { parsed } = await run(TB, { operation: "suggest", event_id: day, plan_id: plan }, { ...ownDay, [`GET ${DAY}/table-suggestion`]: answer });
    expect(parsed.held_by_inactive[0].reason).toBe("other");
    expect(JSON.stringify(parsed)).not.toContain("Mustermann");
  });

  test("a service before v3 still answers a valid suggestion", async () => {
    const { held_by_inactive: _h, typical_capacity: _t, free_tables_left: _f, missing_tables: _m, plan_tables: _p, plan_tables_other_days: _o, held_elsewhere: _e, ...older } = suggestion;
    const { parsed } = await run(TB, { operation: "suggest", event_id: day, plan_id: plan }, { ...ownDay, [`GET ${DAY}/table-suggestion`]: older });
    expect(parsed.version).toBe("t5");
  });
});

describe("arrival per festival day (catering v3 § 1)", () => {
  const selfRow = {
    id: guestClub, event_id: fest, invited_club_id: club, status: "accepted", club_name: "TSV Beispiel", version: "s4",
    privacy_notice: { text_version: "gc-privacy+abc", state: "complete" },
    day_arrivals: [{ day_event_id: day, arrival_at: "2027-06-13T07:00:00+00:00" }],
  };

  test("respond sends day_arrivals as given, with the time zone", async () => {
    const arrivals = [{ day_event_id: day, arrival_at: "2027-06-13T09:00:00+02:00" }, { day_event_id: day2, arrival_at: "2027-06-12T18:30:00+02:00" }];
    const { parsed, requests } = await run(GC, { operation: "respond", event_id: fest, guest_club_id: guestClub, response: { accept: true, day_arrivals: arrivals } }, {
      [`GET ${MINE}`]: [selfRow], [`POST ${FEST}/guest-clubs/${guestClub}/respond`]: selfRow,
    });
    expect(requests[1].body.day_arrivals).toEqual(arrivals);
    expect(parsed.day_arrivals).toEqual(selfRow.day_arrivals);
  });

  test("an empty list clears; left out sends nothing", async () => {
    const cleared = await run(GC, { operation: "respond", event_id: fest, guest_club_id: guestClub, response: { accept: true, day_arrivals: [] } }, {
      [`GET ${MINE}`]: [selfRow], [`POST ${FEST}/guest-clubs/${guestClub}/respond`]: selfRow,
    });
    expect(cleared.requests[1].body.day_arrivals).toEqual([]);
    const kept = await run(GC, { operation: "respond", event_id: fest, guest_club_id: guestClub, response: { accept: true } }, {
      [`GET ${MINE}`]: [selfRow], [`POST ${FEST}/guest-clubs/${guestClub}/respond`]: selfRow,
    });
    expect("day_arrivals" in kept.requests[1].body).toBe(false);
  });

  test("a time without zone, a day twice or more than 60 entries are refused before any call", () => {
    const respond = (day_arrivals: unknown) => parse(GC, { operation: "respond", event_id: fest, guest_club_id: guestClub, response: { accept: true, day_arrivals } });
    expect(respond([{ day_event_id: day, arrival_at: "2027-06-13T09:00:00" }]).success).toBe(false);
    expect(respond([{ day_event_id: day, arrival_at: "2027-06-13T09:00:00Z" }]).success).toBe(true);
    expect(respond([{ day_event_id: day, arrival_at: "2027-06-13T09:00:00+02:00" }, { day_event_id: day, arrival_at: "2027-06-13T10:00:00+02:00" }]).success).toBe(false);
    expect(respond([{ day_event_id: day, arrival_at: "2027-06-13T09:00:00+02:00", note: "x" }]).success).toBe(false);
    // null keeps the list like leaving it out (catering v3 § 1.2; codex finding 2).
    expect(respond(null).success).toBe(true);
    const many = Array.from({ length: 61 }, (_, i) => ({ day_event_id: `55555555-5555-4555-8555-${String(i).padStart(12, "0")}`, arrival_at: "2027-06-13T09:00:00+02:00" }));
    expect(respond(many).success).toBe(false);
  });

  test("update (planner) sends day_arrivals in the changes, after checking the festival's club", async () => {
    const plannerRow = { id: guestClub, event_id: fest, status: "accepted", club_name: "TSV Beispiel", version: "r8" };
    const arrivals = [{ day_event_id: day, arrival_at: "2027-06-13T11:30:00+02:00" }];
    const { requests } = await run(GC, { operation: "update", event_id: fest, guest_club_id: guestClub, changes: { day_arrivals: arrivals } }, {
      ...ownFest, [`GET ${FEST}/guest-clubs`]: [plannerRow], [`PATCH ${FEST}/guest-clubs/${guestClub}`]: { ...plannerRow, day_arrivals: arrivals },
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${FEST}`, `GET ${FEST}/guest-clubs`, `PATCH ${FEST}/guest-clubs/${guestClub}`]);
    expect(requests[2].body).toEqual({ day_arrivals: arrivals });
  });

  test("null in update is sent as null (keeps the list) and valid changes beside it pass", async () => {
    const plannerRow = { id: guestClub, event_id: fest, status: "accepted", club_name: "TSV Beispiel", version: "r8" };
    const { requests } = await run(GC, { operation: "update", event_id: fest, guest_club_id: guestClub, changes: { day_arrivals: null, attendee_count: 30 } }, {
      ...ownFest, [`GET ${FEST}/guest-clubs`]: [plannerRow], [`PATCH ${FEST}/guest-clubs/${guestClub}`]: plannerRow,
    });
    expect(requests[2].body).toEqual({ day_arrivals: null, attendee_count: 30 });
  });

  test("list and update of a festival of another club are refused before any guest club data is read (codex finding 1)", async () => {
    const foreign = { [`GET ${FEST}`]: { id: fest, club_id: otherClub }, [`GET ${FEST}/guest-clubs`]: [], [`PATCH ${FEST}/guest-clubs/${guestClub}`]: {} };
    for (const raw of [
      { operation: "list", event_id: fest },
      { operation: "update", event_id: fest, guest_club_id: guestClub, changes: { day_arrivals: [] } },
    ]) {
      const { error, requests } = await refused(GC, raw, foreign);
      expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_not_in_club" });
      expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${FEST}`]);
    }
  });
});

describe("summary and the planner's guest club list (catering v3 § 1.5, § 5)", () => {
  test("the summary carries the arrival for the day and the warning count", async () => {
    const summary = {
      meals: [{
        id: meal, name: "Mittagessen", day_event_id: day, served_at: "2027-06-13T12:00:00+02:00",
        options: [{ id: option, name: "Schweinebraten", kind: "regular", is_active: true, total: 40, guest_clubs: 40, own_groups: 0 }],
        total: 40, arrives_after_meal_count: 1,
        parties: [{ type: "guest_club", id: guestClub, name: "TSV Beispiel", persons: 45, ordered: 40, exceeds_persons: false, arrival_at: "2027-06-12T18:00:00+02:00", arrival_for_day: "2027-06-13T13:00:00+02:00", arrival_state: "on_day", arrives_after_meal: true }],
        not_reported: [],
      }],
      accepted_persons: 45, own_group_persons: 0,
    };
    const { parsed } = await run(ME, { operation: "summary", event_id: fest }, { ...ownFest, [`GET ${FEST}/meals/summary`]: summary });
    expect(parsed.meals[0].arrives_after_meal_count).toBe(1);
    expect(parsed.meals[0].parties[0]).toMatchObject({ arrival_for_day: "2027-06-13T13:00:00+02:00", arrival_state: "on_day", arrives_after_meal: true });
  });

  test("the planner's list shows whether name and logo appear on the seating plan now, and the tables held", async () => {
    const row = {
      id: guestClub, event_id: fest, status: "accepted", club_name: "TSV Beispiel", version: "r8",
      table_public: true, table_public_seen_at: "2027-05-01T10:00:00+00:00", table_public_until: "2027-09-11T00:00:00+00:00",
      table_name_public: true, table_logo_public: false, seated_tables: 3,
      day_arrivals: [{ day_event_id: day, arrival_at: "2027-06-13T07:00:00+00:00" }],
    };
    const { parsed } = await run(GC, { operation: "list", event_id: fest }, { ...ownFest, [`GET ${FEST}/guest-clubs`]: [row] });
    expect(parsed[0]).toMatchObject({ table_public: true, table_public_seen_at: row.table_public_seen_at, table_name_public: true, table_logo_public: false, seated_tables: 3, day_arrivals: row.day_arrivals });
  });
});

describe("fixed v3 sentences reach the caller, names stay out", () => {
  function text(detail: string): string {
    const result = publicToolError({ request_id: "req", scopes: ["event.write"] } as never, "https://example.invalid", createConnectorError({ code: "CONFLICT", message: "intern", detail, request_id: "req", retryable: false }), "write", TB);
    return (result.content[0] as { text: string }).text;
  }
  for (const sentence of [
    "Die Ankunft gehört zu keinem Festtag dieses Fests",
    "Je Festtag nur eine Ankunft",
    "Bitte die Ankunftszeit mit Zeitzone senden",
    "Der Festtag gehört inzwischen nicht mehr zu diesem Fest",
    "Die Lage hat sich geändert – bitte den Vorschlag neu laden",
  ]) {
    test(sentence, () => expect(text(sentence)).toContain(`Grund: ${sentence}`));
  }
  test("a table no longer held passes without number or label (codex finding 7)", () => {
    for (const detail of ["Tisch Familie Mustermann ist nicht mehr von einer abgesagten Partei belegt", "Tisch 4711 ist nicht mehr von einer abgesagten Partei belegt", "Tisch  ist nicht mehr von einer abgesagten Partei belegt"]) {
      const shown = text(detail);
      expect(shown).not.toContain("Mustermann");
      expect(shown).not.toContain("4711");
      expect(shown).toContain("Grund: Ein Tisch ist nicht mehr von einer abgesagten Partei belegt – bitte den Vorschlag neu laden");
    }
  });
});
