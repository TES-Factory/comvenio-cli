// Contracts event-festival-catering v1 (§ 2, § 7, § 10–12) and v2 (§ 1, § 2), accepted by Tom
// 2026-12-07, event-festival-guest-clubs v3 (§ 1, § 2) and event-festival-public-sections v2
// (§ 6.2): meals, own groups and the table suggestion reach the event-service paths of the
// contract; replacing a list or assigning tables needs the read version and a confirmation;
// a meal report is bound to the selected club and sends only the catalogue version the caller
// showed; the preview of a meal report shows the statement at the meal note; withdrawals only
// switch off; an invitation names where its address comes from. Every planner route checks the
// festival's club first; the catering writes take only the caller's strong version (codex CLI
// catering findings 1, 3, 8).
import { describe, expect, test } from "bun:test";
import { createConnectorError } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview, MEAL_NOTE_NOTICE, MEAL_REPORT_INTRO } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "44444444-4444-4444-8444-444444444444";
const fest = "22222222-2222-4222-8222-222222222222";
const day = "55555555-5555-4555-8555-555555555555";
const guestClub = "33333333-3333-4333-8333-333333333333";
const meal = "66666666-6666-4666-8666-666666666666";
const option = "77777777-7777-4777-8777-777777777777";
const plan = "88888888-8888-4888-8888-888888888888";
const table1 = "99999999-9999-4999-8999-999999999991";
const table2 = "99999999-9999-4999-8999-999999999992";
const group = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ME = "cai.event.32.meal_get_set_orders_summary_export_order" as const;
const OG = "cai.event.33.own_group_get_set" as const;
const TB = "cai.event.34.table_suggest_confirm" as const;
const GC = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as const;
const FE = "cai.event.31.festival_kinds_profile_template_apply" as const;
type Action = typeof ME | typeof OG | typeof TB | typeof GC | typeof FE;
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
    requestBytes: async (r: any) => {
      requests.push(r);
      // The two audiences get different lists (catering v1 § 10.17); the note never appears in either.
      const csv = r.query?.audience === "serving"
        ? "﻿Partei;Auswahl;Anzahl\r\nTSV Beispiel;Schweinebraten;40\r\n"
        : "﻿Auswahl;Art;Summe\r\nSchweinebraten;Normal;312\r\n";
      return { content_type: "text/csv", bytes: new TextEncoder().encode(csv) };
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
const mealsAnswer = {
  version: "m3", catalog_version: "c9",
  meals: [{ id: meal, day_event_id: day, day_title: "Festsonntag", name: "Mittagessen", served_at: "2027-06-13T12:00:00+02:00", order_deadline: null, sort_order: 0,
    options: [{ id: option, name: "Schweinebraten", kind: "regular", price_display: "12.50", is_active: true, sort_order: 0, has_orders: true }] }],
};
const ownGroupsAnswer = { version: "g2", groups: [{ id: group, label: "Feuerwehr Helfer", persons: 12, needs_tables: true, public_on_map: false, orders: [], no_meal: [], reported_meal_ids: [], table_count: 0 }] };
const selfRow = {
  id: guestClub, event_id: fest, invited_club_id: club, status: "accepted", club_name: "TSV Beispiel", version: "s4",
  festival_title: "100 Jahre FF Beispiel", festival_days: [], deadline_passed: false, public_consent: false,
  consent_text_version: "festival-guest-consent-v3", consent_text: "…", catalog_version: "c9", table_public: true, table_public_until: null,
  contact_name: "Max Muster", contact_phone: "0171 2345678",
  meals: [{ id: meal, day_event_id: day, day_title: "Festsonntag", name: "Mittagessen", served_at: null, order_deadline_effective: null, order_deadline_passed: false,
    options: [{ id: option, name: "Schweinebraten", kind: "regular", price_display: "12.50" }] }],
  meal_orders: [{ option_id: option, quantity: 40, meal_id: meal, meal_name: "Mittagessen", option_name: "Schweinebraten", kind: "regular", is_active: true, read_only: false }],
  meal_reports: [{ meal_id: meal, no_meal: false, reported_at: "2027-05-01T10:00:00+00:00" }],
  meal_note: { kinds: ["late_arrival"], text: "Bus kommt gegen 12 Uhr" },
  meal_note_notice: { text: "Ihr Hinweis geht nur an die Festleitung (Text des Dienstes).", text_version: "mn-1" },
  privacy_notice: { text_version: "gc-privacy+abc", state: "complete", controller: { name: "FF Beispiel e. V.", homepage_public: true }, meal_note: { text: "Hinweis zum Essen …", text_version: "gc-privacy+abc" } },
};
const plannerRow = { id: guestClub, event_id: fest, status: "accepted", club_name: "TSV Beispiel", version: "r8", contact_phone: "0171 2345678" };
const ordersAnswer = {
  catalog_version: "c9",
  guest_clubs: [{ guest_club_id: guestClub, name: "TSV Beispiel", status: "accepted", version: "r7", persons: 45, meal_note: null, orders: [], reports: [] }],
  own_groups: ownGroupsAnswer,
};
const report = { catalog_version: "c9", meals: [{ meal_id: meal, items: [{ option_id: option, quantity: 40 }] }] };
const ownFest = { [`GET ${FEST}`]: { id: fest, title: "100 Jahre FF Beispiel", club_id: club } };
const ownDay = { [`GET ${DAY}`]: { id: day, title: "Festsonntag", club_id: club } };

describe("routes, risk and scopes follow the contract (catering v1 § 7, § 10.22)", () => {
  const cases: Array<[Action, string, string, string, string]> = [
    [ME, "get", "GET", `${FEST}/meals`, "read"],
    [ME, "set", "PUT", `${FEST}/meals`, "critical_write"],
    [ME, "orders", "GET", `${FEST}/meals/orders`, "read"],
    [ME, "summary", "GET", `${FEST}/meals/summary`, "read"],
    [ME, "export", "GET", `${FEST}/meals/${meal}/export`, "read"],
    [ME, "order", "POST", `${FEST}/guest-clubs/${guestClub}/meal-orders`, "critical_write"],
    [ME, "host_order", "PUT", `${FEST}/guest-clubs/${guestClub}/meal-orders`, "reversible_write"],
    [OG, "get", "GET", `${FEST}/own-groups`, "read"],
    [OG, "set", "PUT", `${FEST}/own-groups`, "critical_write"],
    [TB, "suggest", "GET", `${DAY}/table-suggestion`, "read"],
    [TB, "confirm", "POST", `${DAY}/table-suggestion/confirm`, "critical_write"],
    [GC, "withdraw", "POST", `${FEST}/guest-clubs/${guestClub}/consent`, "reversible_write"],
  ];
  for (const [action, operation, method, path, risk] of cases) {
    test(`${action.split(".").slice(0, 3).join(".")} ${operation}: ${method} ${path}`, () => {
      const definition = K8_ACTION_DEFINITIONS[action].operations[operation]!;
      expect(definition.risk_class).toBe(risk as never);
      const last = definition.backend_routes.at(-1)!;
      expect(last.method).toBe(method as never);
      expect(path.replace(fest, "{event_id}").replace(day, "{event_id}").replace(guestClub, "{guest_club_id}").replace(meal, "{meal_id}")).toBe(last.normalized_path_template);
      expect(definition.required_scopes).toEqual(risk === "read" ? ["event.read"] : ["event.write"]);
      expect(definition.execution_gate).toBe(risk === "critical_write" ? "event_confirmation" : risk === "read" ? "inline" : "write_safety");
    });
  }

  test("every confirmed catering operation declares a preflight read (lesson S3)", () => {
    for (const [action, operation] of [[ME, "set"], [ME, "order"], [OG, "set"], [TB, "confirm"]] as const) {
      const routes = K8_ACTION_DEFINITIONS[action].operations[operation]!.backend_routes;
      expect(routes.some((route) => route.method === "GET" && route.purpose === "preflight")).toBe(true);
    }
    for (const [action, operation] of [[ME, "set"], [OG, "set"], [TB, "confirm"]] as const) {
      expect(K8_ACTION_DEFINITIONS[action].operations[operation]!.backend_routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/events/{event_id}", purpose: "preflight" });
    }
  });

  test("every planner operation reads the festival (day) first (codex finding 3)", () => {
    const planner: Array<[Action, string]> = [[ME, "get"], [ME, "set"], [ME, "orders"], [ME, "summary"], [ME, "export"], [ME, "host_order"], [OG, "get"], [OG, "set"], [TB, "suggest"], [TB, "confirm"], [GC, "invite"]];
    for (const [action, operation] of planner) {
      expect(K8_ACTION_DEFINITIONS[action].operations[operation]!.backend_routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/events/{event_id}", purpose: "preflight" });
    }
  });

  test("assigning tables and showing own groups are public effects", () => {
    expect(K8_ACTION_DEFINITIONS[TB].operations.confirm!.external_effect).toBe("comvenio_public");
    expect(K8_ACTION_DEFINITIONS[OG].operations.set!.external_effect).toBe("comvenio_public");
  });
});

describe("meals: the catalogue (catering v1 § 2, § 10.12, § 10.18)", () => {
  test("get answers the catalogue with its versions", async () => {
    const { parsed } = await run(ME, { operation: "get", event_id: fest }, { ...ownFest, [`GET ${FEST}/meals`]: mealsAnswer });
    expect(parsed).toMatchObject({ version: "m3", catalog_version: "c9" });
    expect(parsed.meals[0].options[0].price_display).toBe("12.50");
  });

  test("set checks the festival's club, sends the version once quoted and replaces the list", async () => {
    const { requests } = await run(ME, { operation: "set", event_id: fest, version: "\"m3\"", meals: [{ day_event_id: day, name: "Mittagessen", options: [{ name: "Schweinebraten", kind: "regular", price_display: 12.5 }] }] }, {
      [`GET ${FEST}`]: { id: fest, club_id: club },
      [`PUT ${FEST}/meals`]: mealsAnswer,
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${FEST}`, `PUT ${FEST}/meals`]);
    expect(requests[1].if_match).toBe("\"m3\"");
    expect(requests[1].body).toEqual({ meals: [{ day_event_id: day, name: "Mittagessen", options: [{ name: "Schweinebraten", kind: "regular", price_display: 12.5, is_active: true }] }] });
  });

  test("a weak version is refused before any call (codex finding 8)", async () => {
    for (const [action, raw] of [
      [ME, { operation: "set", event_id: fest, version: "W/\"m3\"", meals: [] }],
      [ME, { operation: "order", event_id: fest, guest_club_id: guestClub, version: "W/\"s4\"", ...report }],
      [ME, { operation: "host_order", event_id: fest, guest_club_id: guestClub, version: "W/r7", ...report }],
      [OG, { operation: "set", event_id: fest, version: "W/\"g2\"", groups: [] }],
      [TB, { operation: "confirm", event_id: day, plan_id: plan, version: "W/\"t5\"", assignments: [{ party: { guest_club_id: guestClub }, table_ids: [table1] }] }],
    ] as Array<[Action, Record<string, unknown>]>) {
      const { error, requests } = await refused(action, raw, {});
      expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_weak_version" });
      expect(requests).toHaveLength(0);
    }
  });

  test("planner reads of a festival of another club are refused before the read (codex finding 3)", async () => {
    for (const [action, raw, path] of [
      [ME, { operation: "get", event_id: fest }, `GET ${FEST}/meals`],
      [ME, { operation: "orders", event_id: fest }, `GET ${FEST}/meals/orders`],
      [ME, { operation: "summary", event_id: fest }, `GET ${FEST}/meals/summary`],
      [ME, { operation: "export", event_id: fest, meal_id: meal }, ""],
      [OG, { operation: "get", event_id: fest }, `GET ${FEST}/own-groups`],
      [TB, { operation: "suggest", event_id: day, plan_id: plan }, `GET ${DAY}/table-suggestion`],
      [GC, { operation: "invite", event_id: fest, guest_club: { invited_club_id: otherClub } }, `POST ${FEST}/guest-clubs`],
    ] as Array<[Action, Record<string, unknown>, string]>) {
      const { error, requests } = await refused(action, raw, { [`GET ${FEST}`]: { id: fest, club_id: otherClub }, [`GET ${DAY}`]: { id: day, club_id: otherClub }, ...(path ? { [path]: {} } : {}) });
      expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_not_in_club" });
      expect(requests).toHaveLength(1);
    }
  });

  test("set on a festival of another club is refused before the write", async () => {
    const { error, requests } = await refused(ME, { operation: "set", event_id: fest, version: "m3", meals: [] }, {
      [`GET ${FEST}`]: { id: fest, club_id: otherClub }, [`PUT ${FEST}/meals`]: mealsAnswer,
    });
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_not_in_club" });
    expect(requests.map((r) => r.method)).toEqual(["GET"]);
  });

  test("set needs the read version, prices in cents, a deadline before serving", () => {
    expect(parse(ME, { operation: "set", event_id: fest, meals: [] }).success).toBe(false);
    const base = { day_event_id: day, name: "Mittagessen", options: [{ name: "Braten", kind: "regular" }] };
    expect(parse(ME, { operation: "set", event_id: fest, version: "m3", meals: [{ ...base, options: [{ name: "Braten", kind: "regular", price_display: 12.555 }] }] }).success).toBe(false);
    expect(parse(ME, { operation: "set", event_id: fest, version: "m3", meals: [{ ...base, options: [{ name: "Braten", kind: "regular", price_display: 0 }] }] }).success).toBe(true);
    expect(parse(ME, { operation: "set", event_id: fest, version: "m3", meals: [{ ...base, served_at: "2027-06-13T12:00:00+02:00", order_deadline: "2027-06-13T13:00:00+02:00" }] }).success).toBe(false);
    expect(parse(ME, { operation: "set", event_id: fest, version: "m3", meals: [{ ...base, options: [] }] }).success).toBe(false);
  });

  // G3 (DEV cross-check stage B): get returns price_display as a decimal string ("12.50"); a meal
  // read and given back unchanged must pass set. The service takes a Decimal either way.
  test("set takes back the price text that get returned", async () => {
    const base = { day_event_id: day, name: "Mittagessen" };
    expect(parse(ME, { operation: "set", event_id: fest, version: "m3", meals: [{ ...base, options: [{ name: "Braten", kind: "regular", price_display: "12.50" }] }] }).success).toBe(true);
    expect(parse(ME, { operation: "set", event_id: fest, version: "m3", meals: [{ ...base, options: [{ name: "Braten", kind: "regular", price_display: "12.555" }] }] }).success).toBe(false);
    expect(parse(ME, { operation: "set", event_id: fest, version: "m3", meals: [{ ...base, options: [{ name: "Braten", kind: "regular", price_display: "zwölf" }] }] }).success).toBe(false);
    expect(parse(ME, { operation: "set", event_id: fest, version: "m3", meals: [{ ...base, options: [{ name: "Braten", kind: "regular", price_display: "-1" }] }] }).success).toBe(false);
    const { requests } = await run(ME, { operation: "set", event_id: fest, version: "\"m3\"", meals: [{ ...base, options: [{ name: "Schweinebraten", kind: "regular", price_display: "12.50" }] }] }, {
      [`GET ${FEST}`]: { id: fest, club_id: club }, [`PUT ${FEST}/meals`]: mealsAnswer,
    });
    expect(requests[1].body.meals[0].options[0].price_display).toBe(12.5);
  });

  test("set takes back the meals exactly as get returned them; the read fields stay behind (G3, codex G3-1)", async () => {
    // MealRead and MealOptionRead of the event-service (event_festival_catering.py): every read field.
    const menuItem = "88888888-8888-4888-8888-888888888888";
    const read = {
      ...mealsAnswer.meals[0], operator: null, operator_name: null, allergens_unchecked: 1,
      options: [{
        ...mealsAnswer.meals[0]!.options[0], menu_item_id: menuItem, menu_item_name: "Schweinebraten mit Knödel", operator: null, operator_name: null,
        operator_effective: "host_club", operator_name_effective: null, allergen_state: "released", proposal_state: "current",
        proposal: { allergens: [{ type: "gluten", name: "Gluten", symbol: "A" }], proposal_version: "p1" }, yield_ok: true, yield_confirmed: true, yield_hint: null,
        release: { allergens: [{ type: "gluten", name: "Gluten", symbol: "A" }], details: null, cross_contact_note: null, release_version: "r1", proposal_version: "p1", released_at: "2027-05-01T10:00:00+00:00", released_by: club, outdated_at: null },
        allergens: [{ type: "gluten", name: "Gluten", symbol: "A" }], deviates_from_proposal: false, deviation_hint: null, verified_live: true,
      }],
    };
    expect(parse(ME, { operation: "set", event_id: fest, version: "m3", meals: [read] }).success).toBe(true);
    const { requests } = await run(ME, { operation: "set", event_id: fest, version: "\"m3\"", meals: [read] }, {
      [`GET ${FEST}`]: { id: fest, club_id: club }, [`PUT ${FEST}/meals`]: mealsAnswer,
    });
    expect(requests[1].body.meals).toEqual([{
      id: meal, day_event_id: day, name: "Mittagessen", served_at: "2027-06-13T12:00:00+02:00", order_deadline: null, sort_order: 0, operator: null, operator_name: null,
      options: [{ id: option, name: "Schweinebraten", kind: "regular", price_display: 12.5, is_active: true, sort_order: 0, menu_item_id: menuItem, operator: null, operator_name: null }],
    }]);
  });

  test("export sends the audience and returns the list as text without BOM", async () => {
    const { result, requests } = await run(ME, { operation: "export", event_id: fest, meal_id: meal, audience: "serving" }, ownFest);
    expect(requests[1]).toMatchObject({ method: "GET", path: `${FEST}/meals/${meal}/export`, query: { audience: "serving" } });
    expect(result).toMatchObject({ filename: "essen-ausgabe.csv", content_type: "text/csv" });
    expect(result.csv).toBe("Partei;Auswahl;Anzahl\r\nTSV Beispiel;Schweinebraten;40\r\n");
    const kitchen = await run(ME, { operation: "export", event_id: fest, meal_id: meal }, ownFest);
    expect(kitchen.requests[1].query).toEqual({ audience: "kitchen" });
    expect(kitchen.result.filename).toBe("essen-kueche.csv");
    expect(kitchen.result.csv).toBe("Auswahl;Art;Summe\r\nSchweinebraten;Normal;312\r\n");
  });

  test("orders and summary answer the typed planner views", async () => {
    const orders = await run(ME, { operation: "orders", event_id: fest }, { ...ownFest, [`GET ${FEST}/meals/orders`]: ordersAnswer });
    expect(orders.parsed.guest_clubs[0]).toMatchObject({ guest_club_id: guestClub, version: "r7" });
    const summary = await run(ME, { operation: "summary", event_id: fest }, { ...ownFest, [`GET ${FEST}/meals/summary`]: {
      meals: [{ id: meal, name: "Mittagessen", day_event_id: day, served_at: null, options: [{ id: option, name: "Braten", kind: "regular", is_active: true, total: 40, guest_clubs: 40, own_groups: 0 }], total: 40,
        parties: [{ type: "guest_club", id: guestClub, name: "TSV Beispiel", persons: 45, ordered: 40, exceeds_persons: false, arrival_at: null }],
        not_reported: [{ type: "own_group", own_group_id: group, guest_club_id: null, name: "Feuerwehr Helfer" }] }],
      accepted_persons: 45, own_group_persons: 12 } });
    expect(summary.parsed.meals[0].not_reported[0]).toMatchObject({ type: "own_group", own_group_id: group });
  });
});

describe("meal report of the guest club itself (catering v1 § 10.13, v2 § 1)", () => {
  test("reads its own row, sends the caller's row version as If-Match and the caller's catalogue version", async () => {
    const { parsed, requests } = await run(ME, { operation: "order", event_id: fest, guest_club_id: guestClub, version: "s4", ...report, meal_note: { kinds: ["late_arrival"], text: "Bus kommt gegen 12 Uhr" } }, {
      [`GET ${MINE}`]: [selfRow], [`POST ${FEST}/guest-clubs/${guestClub}/meal-orders`]: selfRow,
    });
    expect(requests[0]).toMatchObject({ method: "GET", path: MINE, query: { club_id: club } });
    expect(requests[1]).toMatchObject({ method: "POST", if_match: "\"s4\"" });
    expect(requests[1].body).toEqual({ ...report, meals: [{ meal_id: meal, no_meal: false, items: [{ option_id: option, quantity: 40 }] }], meal_note: { kinds: ["late_arrival"], text: "Bus kommt gegen 12 Uhr" } });
    // Its own row: catering fields and the statement pass, the contact stays masked.
    expect(parsed).toMatchObject({ catalog_version: "c9", table_public: true, meal_note_notice: { text_version: "mn-1" } });
    expect(parsed.meal_orders[0]).toMatchObject({ option_id: option, quantity: 40 });
    expect(JSON.stringify(parsed)).not.toContain("2345678");
    expect(parsed.privacy_notice.controller.homepage_public).toBe(true);
  });

  test("the row version as read is mandatory, the action never fills it in (codex finding 1)", async () => {
    expect(parse(ME, { operation: "order", event_id: fest, guest_club_id: guestClub, ...report }).success).toBe(false);
    expect(parse(ME, { operation: "host_order", event_id: fest, guest_club_id: guestClub, ...report }).success).toBe(false);
    const { requests } = await run(ME, { operation: "order", event_id: fest, guest_club_id: guestClub, version: "s2", ...report }, {
      [`GET ${MINE}`]: [selfRow], [`POST ${FEST}/guest-clubs/${guestClub}/meal-orders`]: selfRow,
    });
    expect(requests[1].if_match).toBe("\"s2\"");
  });

  test("the catalogue version is never filled in by the action", () => {
    const { catalog_version: _, ...withoutCatalog } = report;
    expect(parse(ME, { operation: "order", event_id: fest, guest_club_id: guestClub, ...withoutCatalog }).success).toBe(false);
    expect(parse(ME, { operation: "host_order", event_id: fest, guest_club_id: guestClub, ...withoutCatalog }).success).toBe(false);
  });

  test("a row of another club or without club binding is refused before the write", async () => {
    for (const row of [{ ...selfRow, invited_club_id: otherClub }, { ...selfRow, invited_club_id: undefined }]) {
      const { error, requests } = await refused(ME, { operation: "order", event_id: fest, guest_club_id: guestClub, version: "s4", ...report }, {
        [`GET ${MINE}`]: [row], [`POST ${FEST}/guest-clubs/${guestClub}/meal-orders`]: selfRow,
      });
      expect(error).toMatchObject({ code: "NOT_FOUND", detail: "festival_guest_club_not_in_club" });
      expect(requests.map((r) => r.method)).toEqual(["GET"]);
    }
  });

  test("the meal note knows no health related kind and no more than 200 characters (§ 11.13)", () => {
    const at = (meal_note: unknown) => parse(ME, { operation: "order", event_id: fest, guest_club_id: guestClub, version: "s4", ...report, meal_note }).success;
    expect(at({ kinds: ["wheelchair_places"] })).toBe(false);
    expect(at({ kinds: ["high_chairs", "high_chairs"] })).toBe(false);
    expect(at({ kinds: [], text: "x".repeat(201) })).toBe(false);
    expect(at({ kinds: ["other"], text: "Zwei Kinderstühle" })).toBe(true);
    expect(at(null)).toBe(true);
  });

  test("not eating and quantities exclude each other; each meal and option once", () => {
    const at = (meals: unknown) => parse(ME, { operation: "order", event_id: fest, guest_club_id: guestClub, version: "s4", catalog_version: "c9", meals }).success;
    expect(at([{ meal_id: meal, no_meal: true, items: [{ option_id: option, quantity: 2 }] }])).toBe(false);
    expect(at([{ meal_id: meal, no_meal: true, items: [] }])).toBe(true);
    expect(at([{ meal_id: meal, items: [{ option_id: option, quantity: 1 }, { option_id: option.toUpperCase(), quantity: 2 }] }])).toBe(false);
    expect(at([{ meal_id: meal }, { meal_id: meal }])).toBe(false);
  });

  test("the preview shows the service's statement at the meal note and reads no foreign festival", async () => {
    const { client, requests } = fakeClient({ [`GET ${MINE}`]: [selfRow] });
    const definition = K8_ACTION_DEFINITIONS[ME];
    const preview = await buildEventPreview(definition, definition.operations.order!, { club_id: club, operation: "order", event_id: fest, guest_club_id: guestClub, ...report }, context, client);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${MINE}`]);
    expect(preview.subject).toBe("Essensmeldung: 100 Jahre FF Beispiel");
    expect(preview.effects).toContainEqual({ type: "meal_note_notice", notice: "Ihr Hinweis geht nur an die Festleitung (Text des Dienstes).", notice_version: "mn-1" });
    // The confirmation dialog shows safe_summary: the statement must be in it (codex finding 2).
    expect(preview.safe_summary).toContain("Ihr Hinweis geht nur an die Festleitung (Text des Dienstes).");
    expect(preview.safe_summary).toContain(MEAL_REPORT_INTRO);
    expect(preview.safe_summary!.length).toBeLessThanOrEqual(1_000);
  });

  test("without the service's statement the preview shows the text of catering v2 § 1.2", async () => {
    const { meal_note_notice: _, privacy_notice: __, ...older } = selfRow;
    const { client } = fakeClient({ [`GET ${MINE}`]: [older] });
    const definition = K8_ACTION_DEFINITIONS[ME];
    const preview = await buildEventPreview(definition, definition.operations.order!, { club_id: club, operation: "order", event_id: fest, guest_club_id: guestClub, ...report }, context, client);
    expect(preview.effects).toContainEqual({ type: "meal_note_notice", notice: MEAL_NOTE_NOTICE, notice_version: null });
    expect(MEAL_NOTE_NOTICE).toContain("keine Gesundheitsangaben");
    expect(MEAL_NOTE_NOTICE).toContain("30 Tage nach dem letzten Festtag gelöscht");
    expect(preview.safe_summary).toContain(MEAL_NOTE_NOTICE);
  });

  test("the confirmation output keeps safe_summary (lesson S3)", () => {
    const shape = { preview_id: plan, confirmation_token: "t".repeat(40), action_id: ME, operation: "order", subject: "Essensmeldung: Fest", summary: "s", effects: [], expires_at: "2027-01-01T00:00:00Z", safe_summary: "Hinweis zum Essen: …" };
    const parsed = K8_ACTION_SCHEMAS[ME].output.safeParse({ confirmation_required: true, preview: shape });
    expect(parsed.success).toBe(true);
    expect((parsed.data as any).preview.safe_summary).toBe("Hinweis zum Essen: …");
  });
});

describe("meal report by the host (catering v1 § 10.15)", () => {
  test("checks the festival's club and writes on the guest club's version the caller read (meals orders)", async () => {
    const { parsed, requests } = await run(ME, { operation: "host_order", event_id: fest, guest_club_id: guestClub, version: "r7", ...report }, {
      [`GET ${FEST}`]: { id: fest, club_id: club }, [`PUT ${FEST}/guest-clubs/${guestClub}/meal-orders`]: plannerRow,
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${FEST}`, `PUT ${FEST}/guest-clubs/${guestClub}/meal-orders`]);
    expect(requests[1].if_match).toBe("\"r7\"");
    expect(parsed).toMatchObject({ version: "r8" });
    expect(JSON.stringify(parsed)).not.toContain("2345678");
  });

  test("a stale version ends in the conflict, sent once", async () => {
    const conflict = createConnectorError({ code: "CONFLICT", message: "HTTP 412", detail: "Der Gastverein wurde inzwischen geändert", request_id: "synthetic", retryable: false });
    const { error, requests } = await refused(ME, { operation: "host_order", event_id: fest, guest_club_id: guestClub, version: "r1", ...report }, {
      [`GET ${FEST}`]: { id: fest, club_id: club }, [`PUT ${FEST}/guest-clubs/${guestClub}/meal-orders`]: () => { throw conflict; },
    });
    expect(error).toMatchObject({ code: "CONFLICT" });
    expect(requests.filter((r) => r.method === "PUT")).toHaveLength(1);
    expect(requests.at(-1).if_match).toBe("\"r1\"");
  });
});

describe("own groups (catering v1 § 2, § 11.2, § 11.14, § 12.8 B5)", () => {
  test("set sends the version, groups without public display by default and release_tables", async () => {
    const { requests } = await run(OG, { operation: "set", event_id: fest, version: "g2", groups: [{ label: "Feuerwehr Helfer", persons: 12 }] }, {
      [`GET ${FEST}`]: { id: fest, club_id: club }, [`PUT ${FEST}/own-groups`]: ownGroupsAnswer,
    });
    expect(requests[1]).toMatchObject({ method: "PUT", if_match: "\"g2\"" });
    expect(requests[1].body).toEqual({ groups: [{ label: "Feuerwehr Helfer", persons: 12, needs_tables: true, public_on_map: false, orders: [], no_meal: [] }], release_tables: false });
  });

  test("the label says: group name, no names of persons", () => {
    // The label field carries the hint the calling model reads (codex finding 12).
    const groups = (K8_ACTION_SCHEMAS[OG].input as any).options.find((o: any) => o.shape.operation.value === "set").shape.groups;
    expect(groups.element.shape.label.description).toBe("Gruppenname, keine Personennamen");
    expect(parse(OG, { operation: "set", event_id: fest, version: "g2", groups: [{ label: " ", persons: 1 }] }).success).toBe(false);
    expect(parse(OG, { operation: "set", event_id: fest, groups: [] }).success).toBe(false);
  });

  test("the preview counts the groups shown on the public seating plan", async () => {
    const { client } = fakeClient({ [`GET ${FEST}`]: { id: fest, title: "Fest", club_id: club } });
    const definition = K8_ACTION_DEFINITIONS[OG];
    const preview = await buildEventPreview(definition, definition.operations.set!, { club_id: club, operation: "set", event_id: fest, version: "g2", groups: [{ label: "A", persons: 1, public_on_map: true }, { label: "B", persons: 1, public_on_map: false }] }, context, client);
    expect(preview.effects).toContainEqual({ type: "own_groups_public", public_groups: 1 });
  });
});

describe("table suggestion and confirmation (catering v1 § 4, § 10.1–10.10, § 11.4–11.6)", () => {
  const suggestion = {
    version: "t5", day_event_id: day, plan_id: plan, seats_free: 16, seats_needed: 45, shortfall: 29,
    assignments: [{ party: { guest_club_id: guestClub, own_group_id: null }, name: "TSV Beispiel", persons: 12, already_seated: 0, table_ids: [table1, table2], seats: 16 }],
    unassigned: [{ party: { guest_club_id: null, own_group_id: group }, name: "Feuerwehr Helfer", persons: 33, missing_seats: 33 }],
    inconsistent_tables: [{ id: table1, number: 4, reason: "capacity" }, { id: table2, number: null, reason: "Tisch von Max Mustermann kaputt" }],
  };

  test("suggest sends the plan and turns the service's reasons into fixed codes", async () => {
    const { parsed, requests } = await run(TB, { operation: "suggest", event_id: day, plan_id: plan }, { ...ownDay, [`GET ${DAY}/table-suggestion`]: suggestion });
    expect(requests[1]).toMatchObject({ method: "GET", path: `${DAY}/table-suggestion`, query: { plan_id: plan } });
    expect(parsed.inconsistent_tables).toEqual([{ id: table1, number: 4, code: "capacity" }, { id: table2, number: null, code: "other" }]);
    expect(JSON.stringify(parsed)).not.toContain("Mustermann");
  });

  test("the suggestion's parties go into confirm as they are: exactly one id (codex finding 9)", async () => {
    const { parsed } = await run(TB, { operation: "suggest", event_id: day, plan_id: plan }, { ...ownDay, [`GET ${DAY}/table-suggestion`]: suggestion });
    expect(parsed.assignments[0].party).toEqual({ guest_club_id: guestClub });
    expect(parsed.unassigned[0].party).toEqual({ own_group_id: group });
    const next = parse(TB, { operation: "confirm", event_id: day, plan_id: plan, version: parsed.version, assignments: parsed.assignments.map((a: any) => ({ party: a.party, table_ids: a.table_ids })) });
    expect(next.success).toBe(true);
  });

  test("confirm checks the day's club and writes onto the suggestion's version", async () => {
    const { requests } = await run(TB, { operation: "confirm", event_id: day, plan_id: plan, version: "t5", assignments: [{ party: { guest_club_id: guestClub }, table_ids: [table1, table2] }] }, {
      [`GET ${DAY}`]: { id: day, club_id: club }, [`POST ${DAY}/table-suggestion/confirm`]: { assigned: [{ table_id: table1, party: { guest_club_id: guestClub } }], tables_version: "v9" },
    });
    expect(requests[1]).toMatchObject({ method: "POST", if_match: "\"t5\"", body: { plan_id: plan, assignments: [{ party: { guest_club_id: guestClub }, table_ids: [table1, table2] }] } });
  });

  test("the answer of a large confirmation fits the output (codex finding 5)", async () => {
    const assigned = Array.from({ length: 5_000 }, () => ({ table_id: table1, party: { guest_club_id: guestClub, own_group_id: null } }));
    const { parsed } = await run(TB, { operation: "confirm", event_id: day, plan_id: plan, version: "t5", assignments: [{ party: { guest_club_id: guestClub }, table_ids: [table1] }] }, {
      ...ownDay, [`POST ${DAY}/table-suggestion/confirm`]: { assigned, tables_version: "v9" },
    });
    expect(parsed.assigned).toHaveLength(5_000);
    expect(parsed.assigned[0].party).toEqual({ guest_club_id: guestClub });
  });

  test("confirm on a day of another club is refused before the write", async () => {
    const { error, requests } = await refused(TB, { operation: "confirm", event_id: day, plan_id: plan, version: "t5", assignments: [{ party: { own_group_id: group }, table_ids: [table1] }] }, {
      [`GET ${DAY}`]: { id: day, club_id: otherClub }, [`POST ${DAY}/table-suggestion/confirm`]: {},
    });
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_not_in_club" });
    expect(requests.map((r) => r.method)).toEqual(["GET"]);
  });

  test("confirm needs the version and exactly one party per assignment", () => {
    expect(parse(TB, { operation: "confirm", event_id: day, plan_id: plan, assignments: [{ party: { guest_club_id: guestClub }, table_ids: [table1] }] }).success).toBe(false);
    expect(parse(TB, { operation: "confirm", event_id: day, plan_id: plan, version: "t5", assignments: [{ party: { guest_club_id: guestClub, own_group_id: group }, table_ids: [table1] }] }).success).toBe(false);
    expect(parse(TB, { operation: "confirm", event_id: day, plan_id: plan, version: "t5", assignments: [] }).success).toBe(false);
  });

  test("the preview names how many tables and parties the confirmation assigns", async () => {
    const { client } = fakeClient({ [`GET ${DAY}`]: { id: day, title: "Festsonntag", club_id: club } });
    const definition = K8_ACTION_DEFINITIONS[TB];
    const preview = await buildEventPreview(definition, definition.operations.confirm!, { club_id: club, operation: "confirm", event_id: day, plan_id: plan, version: "t5", assignments: [{ party: { guest_club_id: guestClub }, table_ids: [table1, table2] }, { party: { own_group_id: group }, table_ids: [table1] }] }, context, client);
    expect(preview.effects).toContainEqual({ type: "tables_assigned", tables: 3, parties: 2 });
  });
});

describe("guest clubs: withdrawal, seating plan switch, address source (catering v1 § 12, guest-clubs v3)", () => {
  test("withdraw only switches off, without If-Match, bound to the selected club", async () => {
    const { parsed, requests } = await run(GC, { operation: "withdraw", event_id: fest, guest_club_id: guestClub, table_public: false }, {
      [`GET ${MINE}`]: [selfRow], [`POST ${FEST}/guest-clubs/${guestClub}/consent`]: { public_consent: null, table_public: false },
    });
    expect(requests[1]).toMatchObject({ method: "POST", path: `${FEST}/guest-clubs/${guestClub}/consent`, body: { table_public: false } });
    expect(requests[1].if_match).toBeUndefined();
    expect(parsed).toEqual({ withdrawn: true, public_consent: null, table_public: false });
    expect(parse(GC, { operation: "withdraw", event_id: fest, guest_club_id: guestClub, table_public: true }).success).toBe(false);
    expect(parse(GC, { operation: "withdraw", event_id: fest, guest_club_id: guestClub }).success).toBe(false);
    const foreign = await refused(GC, { operation: "withdraw", event_id: fest, guest_club_id: guestClub, public_consent: false }, {
      [`GET ${MINE}`]: [{ ...selfRow, invited_club_id: otherClub }], [`POST ${FEST}/guest-clubs/${guestClub}/consent`]: {},
    });
    expect(foreign.error).toMatchObject({ code: "NOT_FOUND" });
    expect(foreign.requests.map((r) => r.method)).toEqual(["GET"]);
  });

  test("respond passes the seating plan switch and the logo credit with the row version", async () => {
    const { requests } = await run(GC, { operation: "respond", event_id: fest, guest_club_id: guestClub, response: { accept: true, table_public: false, logo_credit: "Foto: Vereinsarchiv" } }, {
      [`GET ${MINE}`]: [selfRow], [`POST ${FEST}/guest-clubs/${guestClub}/respond`]: selfRow,
    });
    expect(requests[1].if_match).toBe("\"s4\"");
    expect(requests[1].body).toMatchObject({ accept: true, table_public: false, logo_credit: "Foto: Vereinsarchiv", privacy_notice_version: "gc-privacy+abc" });
  });

  test("switching the seating plan on needs the row and notice versions the caller showed (codex finding 4)", async () => {
    const on = { operation: "respond", event_id: fest, guest_club_id: guestClub, response: { accept: true, table_public: true } };
    const missing = await refused(GC, on, { [`GET ${MINE}`]: [selfRow], [`POST ${FEST}/guest-clubs/${guestClub}/respond`]: selfRow });
    expect(missing.error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_switch_on_needs_versions" });
    expect(missing.requests).toHaveLength(0);
    // guest-clubs v3 § 6.9: the notice version carries a ".hash" suffix per guest club; it passes unchanged.
    const { requests } = await run(GC, { ...on, version: "s4", privacy_notice_version: "gc-privacy+abc.9f3e" }, {
      [`GET ${MINE}`]: [selfRow], [`POST ${FEST}/guest-clubs/${guestClub}/respond`]: selfRow,
    });
    expect(requests.at(-1)).toMatchObject({ if_match: "\"s4\"", body: { table_public: true, privacy_notice_version: "gc-privacy+abc.9f3e" } });
  });

  test("invite names where the address comes from; other needs a note, a note needs other", async () => {
    const guest = { external_email: "vorstand@example.org", external_club_name: "SV Muster" };
    const { requests } = await run(GC, { operation: "invite", event_id: fest, guest_club: { ...guest, address_source: "club_website" } }, { ...ownFest, [`POST ${FEST}/guest-clubs`]: plannerRow });
    expect(requests[1].body).toMatchObject({ address_source: "club_website" });
    // guest-clubs v3 § 2, § 6.1: required with an e-mail address; a Comvenio club comes from the directory.
    expect(parse(GC, { operation: "invite", event_id: fest, guest_club: guest }).success).toBe(false);
    expect(parse(GC, { operation: "invite", event_id: fest, guest_club: { invited_club_id: otherClub, address_source: "comvenio_directory" } }).success).toBe(true);
    expect(parse(GC, { operation: "invite", event_id: fest, guest_club: { invited_club_id: otherClub, address_source: "club_website" } }).success).toBe(false);
    expect(parse(GC, { operation: "invite", event_id: fest, guest_club: { ...guest, address_source: "other" } }).success).toBe(false);
    expect(parse(GC, { operation: "invite", event_id: fest, guest_club: { ...guest, address_source: "other", address_source_note: "Kreisverband" } }).success).toBe(true);
    expect(parse(GC, { operation: "invite", event_id: fest, guest_club: { ...guest, address_source: "club_website", address_source_note: "x" } }).success).toBe(false);
    expect(parse(GC, { operation: "invite", event_id: fest, guest_club: { ...guest, address_source: "telefonbuch" } }).success).toBe(false);
  });

  test("update adds the source later; the note goes only with other (guest-clubs v3 § 6.8)", async () => {
    const at = (changes: unknown) => parse(GC, { operation: "update", event_id: fest, guest_club_id: guestClub, changes }).success;
    expect(at({ address_source: "previous_event" })).toBe(true);
    expect(at({ address_source: "other", address_source_note: "Kreisverband" })).toBe(true);
    expect(at({ address_source: "other" })).toBe(false);
    expect(at({ address_source_note: "Kreisverband" })).toBe(false);
    expect(at({ address_source: "club_website", address_source_note: "x" })).toBe(false);
  });

  test("mine keeps the catering fields and the statement at the meal note", async () => {
    const { parsed } = await run(GC, { operation: "mine", event_id: fest }, { [`GET ${MINE}`]: [selfRow] });
    expect(parsed[0]).toMatchObject({ catalog_version: "c9", table_public: true, meal_note: { kinds: ["late_arrival"] }, meal_note_notice: { text_version: "mn-1" } });
    expect(parsed[0].meals[0].options[0].id).toBe(option);
  });
});

describe("greetings: rights in text and photo (public-sections v2 § 6.2)", () => {
  test("the rights are sent, off by default", async () => {
    const { requests } = await run(FE, { operation: "profile_set", event_id: fest, profile: { festival_kind: "founding_anniversary", greetings: [{ author_name: "Bürgermeisterin", text: "Grußwort", text_rights_confirmed: true }] } }, {
      [`GET ${FEST}`]: { id: fest, club_id: club }, [`PUT ${FEST}/festival-profile`]: { id: fest, event_id: fest, festival_kind: "founding_anniversary" },
    });
    expect(requests[1].body.greetings[0]).toMatchObject({ text_rights_confirmed: true, photo_rights_confirmed: false });
  });

  test("the preview names greetings and photos that stay off the public page", async () => {
    const { client } = fakeClient({ [`GET ${FEST}`]: { id: fest, title: "Fest", club_id: club } });
    const definition = K8_ACTION_DEFINITIONS[FE];
    const preview = await buildEventPreview(definition, definition.operations.profile_set!, { club_id: club, operation: "profile_set", event_id: fest, profile: { festival_kind: "festival", greetings: [
      { author_name: "A", text: "x", public_basis: "consent", text_rights_confirmed: true, photo_file_id: table1, photo_consent: true },
      { author_name: "B", text: "y" },
      { author_name: "C", text: "z", public_basis: "public_office", text_rights_confirmed: true },
      { author_name: "D", text: "w", text_rights_confirmed: true },
    ] } }, context, client);
    // B lacks text rights, D lacks a basis (codex finding 6); A's photo lacks the photo rights.
    expect(preview.effects).toContainEqual({ type: "greetings_not_public", greetings_without_text_rights: 2, photos_without_rights: 1 });
    expect(preview.safe_summary).toContain("2 Grußworte");
  });
});

describe("fixed catering sentences reach the caller, names stay out", () => {
  function text(detail: string): string {
    const result = publicToolError({ request_id: "req", scopes: ["event.write"] } as never, "https://example.invalid", createConnectorError({ code: "CONFLICT", message: "intern", detail, request_id: "req", retryable: false }), "write", ME);
    return (result.content[0] as { text: string }).text;
  }
  for (const sentence of [
    "Die Auswahl wurde geändert – bitte prüfen",
    "Essen lässt sich erst nach der Zusage melden",
    "Die Lage hat sich geändert – bitte den Vorschlag neu laden",
    "Tisch 12 ist inzwischen belegt",
    "Einige Rückmeldelinks laufen vorher ab – bitte die Frist früher setzen oder die Links neu versenden",
    "Die Rückmeldung wurde inzwischen geändert – bitte prüfen und erneut senden",
  ]) {
    test(sentence, () => expect(text(sentence)).toContain(`Grund: ${sentence}`));
  }
  test("sentences with a name pass without the name (codex finding 11)", () => {
    for (const [sentence, shown] of [
      ["Die Bestellfrist für „Mittagessen“ ist vorbei – bitte direkt beim Gastgeber melden", "Die Bestellfrist für eine Mahlzeit ist vorbei – bitte direkt beim Gastgeber melden"],
      ["„Feuerwehr Helfer“ hat noch Tische – bitte zuerst freigeben", "Eine Gruppe hat noch Tische – bitte zuerst freigeben"],
      ["Für „Schweinebraten“ gibt es schon Bestellungen – bitte deaktivieren statt löschen", "Für einen Eintrag gibt es schon Bestellungen – bitte deaktivieren statt löschen"],
      ["Die Tische reichen für „TSV Beispiel“ nicht (8 von 12 Plätzen)", "Die Tische reichen für eine Partei nicht"],
      ["„Schweinebraten“ ist nicht mehr bestellbar", "Eine Auswahl ist nicht mehr bestellbar"],
    ]) {
      const shownText = text(sentence!);
      expect(shownText).toContain(`Grund: ${shown}`);
      expect(shownText).not.toContain("„");
    }
  });
  test("a sentence with a dish or club name stays out", () => {
    expect(text("Für „Schweinebraten“ gibt es schon Bestellungen – bitte deaktivieren statt löschen")).not.toContain("Schweinebraten");
    expect(text("Die Tische reichen für „TSV Beispiel“ nicht (8 von 12 Plätzen)")).not.toContain("TSV Beispiel");
    expect(text("Tisch Max ist inzwischen belegt")).not.toContain("Max");
  });
});
