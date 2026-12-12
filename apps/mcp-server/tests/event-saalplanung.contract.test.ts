// Saalplanung (contracts event-festival-guest-clubs v4, event-festival-catering v4 and
// event-lageplan-3d v2, accepted by Tom 2026-12-09, DEV only; services: event-service #212-#217,
// supply-service #51-#54). The CLI side:
// - guest clubs: locality (planner and guest), flag_slot (planner only), my_tables in mine;
// - own groups: seat_front;
// - table suggestion: rule mode (rules, release_inactive), confirm with release_table_ids and
//   vacate_table_ids, the rule fields of the answer;
// - cai.plan.14.model: detail plans (points optional), special_names, the public plan with tent_area_id;
// - cai.plan.15.layout (new, DEV only): lock with acceptance, unlock with reason, pin, keep_clear;
// - cai.event.28: sold_out per event card; cai.event.38: the public cards as a guest reads them;
// - menu items: deposit; cai.menu.12.allergen_review (new, DEV only): review and confirm.
import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type ComvenioApiClient, type ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { K11_ACTION_DEFINITIONS } from "../src/tools/supply-menu-shopping/definitions.ts";
import { executeK11Operation } from "../src/tools/supply-menu-shopping/handlers.ts";
import { buildK11Preview } from "../src/tools/supply-menu-shopping/preview.ts";
import { K11_ACTION_SCHEMAS } from "../src/tools/supply-menu-shopping/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "44444444-4444-4444-8444-444444444444";
const fest = "22222222-2222-4222-8222-222222222222";
const day = "55555555-5555-4555-8555-555555555555";
const guestClub = "33333333-3333-4333-8333-333333333333";
const plan = "88888888-8888-4888-8888-888888888888";
const table1 = "99999999-9999-4999-8999-999999999991";
const table2 = "99999999-9999-4999-8999-999999999992";
const table3 = "99999999-9999-4999-8999-999999999993";
const zone = "abababab-abab-4bab-8bab-abababababab";
const area = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
const group = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const eventMenu = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const menu = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const item1 = "12121212-1212-4212-8212-121212121212";
const item2 = "13131313-1313-4313-8313-131313131313";
const file = "14141414-1414-4414-8414-141414141414";
const image = "15151515-1515-4515-8515-151515151515";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];

const GC = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as const;
const OG = "cai.event.33.own_group_get_set" as const;
const TB = "cai.event.34.table_suggest_confirm" as const;
const MN = "cai.event.28.menu_list_assign_unassign" as const;
const AN = "cai.event.38.public_anchor_sources" as const;
const MODEL = "cai.plan.14.model" as const;
const LAYOUT = "cai.plan.15.layout" as const;
const REVIEW = "cai.menu.12.allergen_review" as const;
type K8 = typeof GC | typeof OG | typeof TB | typeof MN | typeof AN | typeof MODEL | typeof LAYOUT;

type Answer = unknown | ((request: any) => unknown);
function fakeClient(answers: Record<string, Answer>) {
  const requests: any[] = [];
  const client = {
    timeout_ms: 15_000,
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      return typeof answer === "function" ? (answer as (request: any) => unknown)(r) : answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (action: K8, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw });
async function run(action: K8, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(action, raw.operation as string, input, context, client);
  const parsed = K8_ACTION_SCHEMAS[action].output.safeParse(result);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues.slice(0, 3)));
  return { result: result as any, parsed: parsed.data as any, requests };
}
async function refused(action: K8, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const error = await executeK8Operation(action, raw.operation as string, input, context, client).then(() => null, (e) => e);
  return { error, requests };
}
const routesOf = (action: K8, operation: string) =>
  K8_ACTION_DEFINITIONS[action].operations[operation]!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template} ${r.purpose}`);

const FEST = `/events/${fest}`;
const DAY = `/events/${day}`;
const ownFest = { [`GET ${FEST}`]: { id: fest, title: "Gründungsfest", club_id: club } };
const ownDay = { [`GET ${DAY}`]: { id: day, title: "Festsonntag", club_id: club } };
const PLAN_MAP = `/events/map-plans/${plan}/map`;
const planAggregate = {
  plan: { id: plan, event_id: day, name: "Festzelt innen", parent_zone_id: zone, crs_mode: "image", image_width: 1200, image_height: 600, real_width_m: 40, real_height_m: 20, has_model: true, layout_locked: false, layout_locked_at: null },
  zones: [{ id: zone, plan_id: plan, name: "Notausgang Ost", keep_clear: true, crs_mode: "image", shape_type: "polygon", linked_areas: [] }],
  legacy_areas: [],
  tables: [
    { id: table1, event_id: day, plan_id: plan, number: 1, capacity: 10, shape: "rect", furniture_type: "beer_set", rotation: 0, pos_x: 100, pos_y: 200, assignment_type: "club", assigned_club_id: otherClub, assignment_label: "TSV Beispiel", pinned: true },
    { id: table2, event_id: day, plan_id: plan, number: 2, capacity: 10, shape: "rect", furniture_type: "beer_set", rotation: 90, pos_x: 160, pos_y: 200, assignment_type: "none", pinned: false },
  ],
  markers: [],
};
const ownPlan = { [`GET ${PLAN_MAP}`]: planAggregate, [`GET ${DAY}`]: { id: day, club_id: club } };

// ── guest clubs v4 ────────────────────────────────────────────────────────────
describe("guest clubs v4: locality, flag_slot, my_tables", () => {
  const rows = [{ id: guestClub, event_id: fest, status: "accepted", club_name: "SV Altenstetten", flag_delegation: true, version: "v1", locality: "Altenstetten", flag_slot: 4 }];

  test("the planner sets locality and flag_slot; both go in the body", async () => {
    const { requests, parsed } = await run(GC, { operation: "update", event_id: fest, guest_club_id: guestClub, version: "v1", changes: { locality: " Altenstetten ", flag_slot: 4 } }, {
      ...ownFest, [`GET ${FEST}/guest-clubs`]: rows,
      [`PATCH ${FEST}/guest-clubs/${guestClub}`]: { ...rows[0], version: "v2" },
    });
    expect(requests.at(-1)).toMatchObject({ method: "PATCH", body: { locality: "Altenstetten", flag_slot: 4 } });
    expect(parsed).toMatchObject({ locality: "Altenstetten", flag_slot: 4 });
  });

  test("flag_slot: 0 clears, 1-40 sets, anything else is refused before any call", () => {
    for (const ok of [0, 1, 40]) expect(parse(GC, { operation: "update", event_id: fest, guest_club_id: guestClub, changes: { flag_slot: ok } }).success).toBe(true);
    for (const bad of [41, -1, 1.5, "4", null]) expect(parse(GC, { operation: "update", event_id: fest, guest_club_id: guestClub, changes: { flag_slot: bad } }).success).toBe(false);
  });

  test("locality: empty clears; line breaks, postcodes and more than 80 characters are refused", () => {
    const update = (locality: unknown) => parse(GC, { operation: "update", event_id: fest, guest_club_id: guestClub, changes: { locality } }).success;
    expect(update("")).toBe(true);
    expect(update("Ober-Motzing")).toBe(true);
    expect(update("x".repeat(80))).toBe(true);
    expect(update("x".repeat(81))).toBe(false);
    expect(update("Alten\nstetten")).toBe(false);
    expect(update("93099 Motzing")).toBe(false);
    expect(update("Hauptstr. 123")).toBe(true);
    expect(update(null)).toBe(false);
  });

  test("the guest gives locality over respond; flag_slot is the planner's alone", () => {
    expect(parse(GC, { operation: "respond", event_id: fest, guest_club_id: guestClub, response: { accept: true, locality: "Altenstetten" } }).success).toBe(true);
    expect(parse(GC, { operation: "respond", event_id: fest, guest_club_id: guestClub, response: { accept: true, flag_slot: 3 } }).success).toBe(false);
  });

  test("the invitation takes the locality as pre-filled by the planner", () => {
    expect(parse(GC, { operation: "invite", event_id: fest, guest_club: { invited_club_id: otherClub, locality: "Altenstetten" } }).success).toBe(true);
  });

  test("mine carries locality, flag_slot and my_tables (also without consent)", async () => {
    const own = { ...rows[0], invited_club_id: club, public_consent: false, my_tables: [
      { day_event_id: day, plan_id: plan, table_id: table1, number: 1 },
      { day_event_id: day, plan_id: null, table_id: table2, number: null },
    ] };
    const { parsed } = await run(GC, { operation: "mine", event_id: fest }, { [`GET ${FEST}/guest-clubs/mine`]: [own] });
    expect(parsed[0]).toMatchObject({ locality: "Altenstetten", flag_slot: 4 });
    expect(parsed[0].my_tables).toEqual(own.my_tables);
  });

  test("the planner's list shows locality and flag_slot", async () => {
    const { parsed } = await run(GC, { operation: "list", event_id: fest }, { ...ownFest, [`GET ${FEST}/guest-clubs`]: rows });
    expect(parsed[0]).toMatchObject({ locality: "Altenstetten", flag_slot: 4 });
  });
});

// ── own groups: seat_front ────────────────────────────────────────────────────
describe("own groups: seat_front (catering v4 § 2.3)", () => {
  test("set sends seat_front, get shows it; left out keeps", async () => {
    const answer = { version: "g2", groups: [{ id: group, label: "Ehrengäste", persons: 12, needs_tables: true, public_on_map: false, orders: [], seat_front: true }] };
    const { requests, parsed } = await run(OG, { operation: "set", event_id: fest, version: "g1", groups: [{ id: group, label: "Ehrengäste", persons: 12, seat_front: true }, { label: "Helfer", persons: 20 }] }, {
      ...ownFest, [`PUT ${FEST}/own-groups`]: answer,
    });
    const groups = requests.at(-1).body.groups;
    expect(groups[0].seat_front).toBe(true);
    expect("seat_front" in groups[1]).toBe(false);
    expect(parsed.groups[0].seat_front).toBe(true);
  });
});

// ── table suggestion: rule mode ───────────────────────────────────────────────
describe("table suggestion: rule mode, release and vacate (catering v4 § 2, § 3)", () => {
  const ruleAnswer = {
    version: "s9", day_event_id: day, plan_id: plan, seats_free: 120, seats_needed: 90, shortfall: 0,
    assignments: [{ party: { guest_club_id: guestClub, own_group_id: null }, name: "SV Altenstetten", persons: 18, already_seated: 0, table_ids: [table2, table3], seats: 20, tier: 3, split: false }],
    unassigned: [], inconsistent_tables: [], held_by_inactive: [],
    rules: ["bands_stage", "same_locality"], release_inactive: true, rules_applied: ["bands_stage", "same_locality"],
    rules_ignored: [{ rule: "blocks", reason: "no_scale" }], stage_marker_id: zone,
    release: [{ table_id: table1, number: 1, seats: 10, party: { type: "guest_club", id: guestClub, name: "FC Absage" }, reason: "declined" }],
    release_truncated: false,
  };

  test("rules go as a comma list; release_inactive only with rules", async () => {
    const { requests, parsed } = await run(TB, { operation: "suggest", event_id: day, plan_id: plan, rules: ["same_locality", "bands_stage"], release_inactive: true }, {
      ...ownDay, [`GET ${DAY}/table-suggestion`]: ruleAnswer,
    });
    expect(requests.at(-1).query).toEqual({ plan_id: plan, rules: "same_locality,bands_stage", release_inactive: "true" });
    expect(parsed).toMatchObject({ rules: ["bands_stage", "same_locality"], release_inactive: true, rules_ignored: [{ rule: "blocks", reason: "no_scale" }], stage_marker_id: zone, release_truncated: false });
    expect(parsed.assignments[0]).toMatchObject({ tier: 3, split: false });
    expect(parsed.release[0]).toMatchObject({ table_id: table1, reason: "declined" });
    expect(parse(TB, { operation: "suggest", event_id: day, plan_id: plan, release_inactive: true }).success).toBe(false);
  });

  test("an empty rule list is the rule mode without rules; no rules is the legacy call", async () => {
    const empty = await run(TB, { operation: "suggest", event_id: day, plan_id: plan, rules: [] }, { ...ownDay, [`GET ${DAY}/table-suggestion`]: { ...ruleAnswer, rules: [] } });
    expect(empty.requests.at(-1).query).toEqual({ plan_id: plan, rules: "" });
    const legacy = await run(TB, { operation: "suggest", event_id: day, plan_id: plan }, { ...ownDay, [`GET ${DAY}/table-suggestion`]: { ...ruleAnswer, rules: undefined } });
    expect(legacy.requests.at(-1).query).toEqual({ plan_id: plan });
  });

  test("unknown or doubled rules are refused before any call", () => {
    expect(parse(TB, { operation: "suggest", event_id: day, plan_id: plan, rules: ["stage_first"] }).success).toBe(false);
    expect(parse(TB, { operation: "suggest", event_id: day, plan_id: plan, rules: ["bands_stage", "bands_stage"] }).success).toBe(false);
    expect(parse(TB, { operation: "suggest", event_id: day, plan_id: plan, rules: ["patron_front", "honor_front", "bands_stage", "flags_front", "same_locality"] }).success).toBe(true);
  });

  test("confirm carries rules, release_inactive and both lists; assignments may be empty with a list", async () => {
    const { requests, parsed } = await run(TB, { operation: "confirm", event_id: day, plan_id: plan, version: "s9", rules: ["bands_stage"], release_inactive: true, release_table_ids: [table1], vacate_table_ids: [], assignments: [] }, {
      ...ownDay, [`POST ${DAY}/table-suggestion/confirm`]: { assigned: [], tables_version: "t2", released: [table1], vacated: [] },
    });
    expect(requests.at(-1)).toMatchObject({ if_match: "\"s9\"", body: { plan_id: plan, assignments: [], rules: ["bands_stage"], release_inactive: true, release_table_ids: [table1], vacate_table_ids: [] } });
    expect(parsed).toMatchObject({ released: [table1], vacated: [] });
  });

  test("moving a club: vacate its tables on this plan and assign the new ones", async () => {
    const { requests } = await run(TB, { operation: "confirm", event_id: day, plan_id: plan, version: "s9", assignments: [{ party: { guest_club_id: guestClub }, table_ids: [table2, table3] }], vacate_table_ids: [table1] }, {
      ...ownDay, [`POST ${DAY}/table-suggestion/confirm`]: { assigned: [{ table_id: table2, party: { guest_club_id: guestClub } }, { table_id: table3, party: { guest_club_id: guestClub } }], tables_version: "t3", released: [], vacated: [table1] },
    });
    expect(requests.at(-1).body).toEqual({ plan_id: plan, assignments: [{ party: { guest_club_id: guestClub }, table_ids: [table2, table3] }], vacate_table_ids: [table1] });
  });

  test("confirm: nothing to do, a table in both lists, more than 300, or release_inactive without rules are refused", () => {
    const base = { operation: "confirm", event_id: day, plan_id: plan, version: "s9" };
    expect(parse(TB, { ...base, assignments: [] }).success).toBe(false);
    expect(parse(TB, { ...base, release_table_ids: [table1], vacate_table_ids: [table1] }).success).toBe(false);
    expect(parse(TB, { ...base, release_table_ids: [table1, table1] }).success).toBe(false);
    const many = Array.from({ length: 301 }, (_, i) => `99999999-9999-4999-8999-${String(i).padStart(12, "0")}`);
    expect(parse(TB, { ...base, release_table_ids: many }).success).toBe(false);
    expect(parse(TB, { ...base, release_table_ids: [table1], release_inactive: true }).success).toBe(false);
    expect(parse(TB, { ...base, release_table_ids: [table1] }).success).toBe(true);
  });

  test("the preview names tables assigned, vacated and released", async () => {
    const { client } = fakeClient(ownDay);
    const definition = K8_ACTION_DEFINITIONS[TB];
    const preview = await buildEventPreview(definition, definition.operations.confirm!, { club_id: club, operation: "confirm", event_id: day, plan_id: plan, version: "s9", assignments: [{ party: { guest_club_id: guestClub }, table_ids: [table2, table3] }], vacate_table_ids: [table1], release_table_ids: [] }, context, client);
    expect(preview.effects).toContainEqual({ type: "tables_assigned", tables: 2, parties: 1 });
    expect(preview.effects).toContainEqual({ type: "tables_vacated", tables: 1 });
    expect(preview.safe_summary).toContain("geräumt");
  });
});

// ── 3D model of a detail plan ─────────────────────────────────────────────────
describe("cai.plan.14.model on a detail plan (lageplan-3d v2 § 1, § 2.3, § 6)", () => {
  const model = { file_id: file, image_alt: "Festzelt innen", credits: [{ text: "Modell: Festleitung" }], rights_confirmed: true };
  const stored = { ...model, image_file_id: image, size_bytes: 1000, sha256: "a".repeat(64), stale: false, special_names: ["ausgabe", "eingang", "fahnenwand_1", "schaenke"] };

  test("a detail plan needs no points; show names the special names", async () => {
    expect(parse(MODEL, { operation: "set", plan_id: plan, model }).success).toBe(true);
    const { parsed } = await run(MODEL, { operation: "show", plan_id: plan }, { ...ownPlan, [`GET /events/map-plans/${plan}/model`]: stored });
    expect(parsed.special_names).toEqual(["ausgabe", "eingang", "fahnenwand_1", "schaenke"]);
  });

  test("public_map reads the public plan with tent_area_id, tables in the public form only", async () => {
    const publicPlan = {
      plan: planAggregate.plan, zones: [], legacy_areas: [], markers: [], tent_area_id: area,
      tables: [{ id: table1, event_id: day, number: 1, capacity: 10, shape: "rect", furniture_type: "beer_set", rotation: 0, pos_x: 100, pos_y: 200, assignment_type: "club", assignment_label: null, is_reserved: true, is_mine: false, registration_id: "leak" }],
    };
    const { parsed, requests } = await run(MODEL, { operation: "public_map", plan_id: plan }, { ...ownPlan, [`GET /public/map-plans/${plan}/map`]: publicPlan });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${PLAN_MAP}`, `GET ${DAY}`, `GET /public/map-plans/${plan}/map`]);
    expect(parsed).toMatchObject({ plan_id: plan, tent_area_id: area });
    expect(parsed.tables[0]).toMatchObject({ id: table1, number: 1, is_reserved: true, label: null });
    expect(JSON.stringify(parsed)).not.toContain("leak");
    expect(routesOf(MODEL, "public_map").at(-1)).toBe("GET /public/map-plans/{plan_id}/map read");
  });

  test("public_map passes the released name (named) in assignment_label with logo_credit; a reserved table stays nameless", async () => {
    // event-service _to_public_table: a released table (view.mode == "named") carries the name in
    // assignment_label with is_reserved=false; label is always null in public.
    const publicPlan = {
      plan: planAggregate.plan, zones: [], legacy_areas: [], markers: [], tent_area_id: area,
      tables: [
        { id: table1, event_id: day, label: null, number: 1, capacity: 10, shape: "rect", furniture_type: "beer_set", rotation: 0, pos_x: 100, pos_y: 200, assignment_type: "free", assignment_label: "Ehrengäste", logo_file_id: file, logo_credit: "Foto: Vereinsarchiv", is_reserved: false, is_mine: true, registration_id: "leak-reg", assigned_user_id: "leak-user", assigned_guest_id: "leak-guest" },
        { id: table2, event_id: day, label: null, number: 2, capacity: 10, shape: "rect", furniture_type: "beer_set", rotation: 0, pos_x: 300, pos_y: 200, assignment_type: "free", is_reserved: true, is_mine: false },
      ],
    };
    const { parsed } = await run(MODEL, { operation: "public_map", plan_id: plan }, { ...ownPlan, [`GET /public/map-plans/${plan}/map`]: publicPlan });
    expect(parsed.tables[0]).toMatchObject({ id: table1, label: null, assignment_label: "Ehrengäste", logo_file_id: file, logo_credit: "Foto: Vereinsarchiv", is_reserved: false });
    expect(parsed.tables[1]).toMatchObject({ id: table2, label: null, assignment_label: null, logo_file_id: null, logo_credit: null, is_reserved: true });
    for (const row of parsed.tables) {
      for (const key of ["registration_id", "assigned_user_id", "assigned_guest_id", "is_mine"]) expect(row).not.toHaveProperty(key);
    }
    expect(JSON.stringify(parsed)).not.toContain("leak");
  });
});

// ── layout: lock, unlock, pin, keep_clear ─────────────────────────────────────
describe("cai.plan.15.layout (catering v4 § 1, § 4), DEV only", () => {
  test("released on DEV only; risks and routes", () => {
    expect(availableIn(LAYOUT, "production")).toBe(false);
    expect(availableIn(LAYOUT, "development")).toBe(true);
    const ops = K8_ACTION_DEFINITIONS[LAYOUT].operations;
    expect(Object.keys(ops).sort()).toEqual(["keep_clear", "lock", "pin", "show", "unlock"]);
    expect(ops.show!.risk_class).toBe("read");
    expect(ops.lock!.risk_class).toBe("reversible_write");
    expect(ops.unlock!.risk_class).toBe("critical_write");
    expect(ops.unlock!.execution_gate).toBe("event_confirmation");
    expect(ops.pin!.risk_class).toBe("reversible_write");
    expect(ops.keep_clear!.risk_class).toBe("reversible_write");
    expect(routesOf(LAYOUT, "lock").at(-1)).toBe("PATCH /events/map-plans/{plan_id} mutation");
    expect(routesOf(LAYOUT, "pin").at(-1)).toBe("PATCH /events/tables/{table_id} mutation");
    expect(routesOf(LAYOUT, "keep_clear").at(-1)).toBe("PATCH /events/map-zones/{zone_id} mutation");
    for (const name of Object.keys(ops)) expect(routesOf(LAYOUT, name)[0]).toBe("GET /events/map-plans/{plan_id}/map preflight");
  });

  test("show: lock state, keep_clear zones and pinned tables", async () => {
    const { parsed } = await run(LAYOUT, { operation: "show", plan_id: plan }, ownPlan);
    expect(parsed).toMatchObject({ plan_id: plan, layout_locked: false, detail_plan: true });
    expect(parsed.keep_clear_zones).toEqual([{ id: zone, name: "Notausgang Ost" }]);
    expect(parsed.tables).toEqual([
      { id: table1, number: 1, capacity: 10, pinned: true, assigned: true },
      { id: table2, number: 2, capacity: 10, pinned: false, assigned: false },
    ]);
  });

  test("lock sends layout_locked true; unlock needs a reason of 1-200 characters", async () => {
    const { requests } = await run(LAYOUT, { operation: "lock", plan_id: plan }, { ...ownPlan, [`PATCH /events/map-plans/${plan}`]: { ...planAggregate.plan, layout_locked: true, layout_locked_at: "2026-12-09T20:00:00Z" } });
    expect(requests.at(-1)).toMatchObject({ method: "PATCH", body: { layout_locked: true } });
    expect(parse(LAYOUT, { operation: "unlock", plan_id: plan }).success).toBe(false);
    expect(parse(LAYOUT, { operation: "unlock", plan_id: plan, reason: "x".repeat(201) }).success).toBe(false);
    expect(parse(LAYOUT, { operation: "unlock", plan_id: plan, reason: "   " }).success).toBe(false);
    const unlock = await run(LAYOUT, { operation: "unlock", plan_id: plan, reason: "Notausgang verlegt" }, { ...ownPlan, [`PATCH /events/map-plans/${plan}`]: { ...planAggregate.plan, layout_locked: false } });
    expect(unlock.requests.at(-1).body).toEqual({ layout_locked: false, layout_unlock_reason: "Notausgang verlegt" });
    expect(unlock.parsed).toMatchObject({ plan_id: plan, layout_locked: false });
  });

  test("pin: the table must be on the plan; only pinned goes", async () => {
    const { requests, parsed } = await run(LAYOUT, { operation: "pin", plan_id: plan, table_id: table2, pinned: true }, { ...ownPlan, [`PATCH /events/tables/${table2}`]: { ...planAggregate.tables[1], pinned: true } });
    expect(requests.at(-1).body).toEqual({ pinned: true });
    expect(parsed).toMatchObject({ id: table2, pinned: true });
    const { error, requests: sent } = await refused(LAYOUT, { operation: "pin", plan_id: plan, table_id: table3, pinned: true }, ownPlan);
    expect(error).toMatchObject({ code: "NOT_FOUND", detail: "table_not_on_plan" });
    expect(sent.every((r) => r.method === "GET")).toBe(true);
  });

  test("keep_clear: the zone must be on the plan; only keep_clear goes", async () => {
    const { requests, parsed } = await run(LAYOUT, { operation: "keep_clear", plan_id: plan, zone_id: zone, keep_clear: false }, { ...ownPlan, [`PATCH /events/map-zones/${zone}`]: { ...planAggregate.zones[0], keep_clear: false } });
    expect(requests.at(-1).body).toEqual({ keep_clear: false });
    expect(parsed).toMatchObject({ id: zone, keep_clear: false });
    const { error } = await refused(LAYOUT, { operation: "keep_clear", plan_id: plan, zone_id: area, keep_clear: true }, ownPlan);
    expect(error).toMatchObject({ code: "NOT_FOUND", detail: "zone_not_on_plan" });
  });

  test("a plan of another club is refused before any write", async () => {
    const { error, requests } = await refused(LAYOUT, { operation: "lock", plan_id: plan }, { [`GET ${PLAN_MAP}`]: planAggregate, [`GET ${DAY}`]: { id: day, club_id: otherClub } });
    expect(error).toMatchObject({ detail: "event_not_in_club" });
    expect(requests.every((r) => r.method === "GET")).toBe(true);
  });

  test("the unlock preview names the reason and the acceptance point", async () => {
    const { client } = fakeClient(ownPlan);
    const definition = K8_ACTION_DEFINITIONS[LAYOUT];
    const preview = await buildEventPreview(definition, definition.operations.unlock!, { club_id: club, operation: "unlock", plan_id: plan, reason: "Notausgang verlegt" }, context, client);
    expect(preview.effects).toContainEqual({ type: "layout_unlocked", reason: "Notausgang verlegt" });
    expect(preview.safe_summary).toContain("Abnahme");
  });
});

// ── event cards: sold_out and the public cards ────────────────────────────────
describe("event cards: sold_out and the public cards (lageplan-3d v2 § 4.4)", () => {
  const cards = [{ id: eventMenu, event_id: fest, menu_id: menu, event_area_id: area, club_id: club, sold_out_item_ids: [] }];

  // menu-sold-out-staff v1 § 5: one item per call over the switch route, never the whole list.
  test("sold_out switches one item of the card; the card must belong to the event of the club", async () => {
    const { requests } = await run(MN, { operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item1, sold_out: true }, {
      ...ownFest, [`GET /menu/events/${fest}/menus`]: cards,
      [`PUT /menu/events/menus/${eventMenu}/sold-out/${item1}`]: { event_menu_id: eventMenu, menu_item_id: item1, sold_out: true, version: 2 },
    });
    expect(requests.at(-1)).toMatchObject({ method: "PUT", service: "supply", body: { sold_out: true } });
    const other = await refused(MN, { operation: "sold_out", event_id: fest, event_menu_id: group, menu_item_id: item1, sold_out: false }, { ...ownFest, [`GET /menu/events/${fest}/menus`]: cards });
    expect(other.error).toMatchObject({ code: "NOT_FOUND", detail: "event_menu_not_in_event" });
    expect(parse(MN, { operation: "sold_out", event_id: fest, event_menu_id: eventMenu, sold_out_item_ids: [item1] }).success).toBe(false);
    const definition = K8_ACTION_DEFINITIONS[MN].operations.sold_out!;
    expect(definition.risk_class).toBe("critical_write");
    expect(definition.external_effect).toBe("comvenio_public");
  });

  test("the public cards carry age_group, deposit, allergens_confirmed and sold_out", async () => {
    const card = {
      id: eventMenu, event_id: fest, event_area_id: area, menu_id: menu, notes: null, menu_name: "Schänke", design_config: null,
      menu_items: [{ id: item1, name: "Helles", description: null, price: "4.20", price_options: [{ label: "0,5 l", price: 4.2, deposit: 1 }], category: "Bier", type_of_recipe: "drink", is_available: true, allergens: [{ type: "gluten", name: "Gluten", symbol: "G" }], colorants: [], age_group: "teen", deposit: "1.00", allergens_confirmed: true, sold_out: true }],
    };
    const { requests, parsed } = await run(AN, { operation: "menus", event_id: fest }, { ...ownFest, [`GET /menu/events/${fest}/public-menus`]: [card] });
    expect(requests.at(-1)).toMatchObject({ service: "supply", query: { club_id: club } });
    expect(parsed.quelle).toBe("menus");
    expect(parsed.items[0].menu_items[0]).toMatchObject({ age_group: "teen", deposit: "1.00", allergens_confirmed: true, sold_out: true, price_options: [{ label: "0,5 l", price: 4.2, deposit: 1 }] });
  });
});

// ── supply: deposit and the allergen review ───────────────────────────────────
const supplyContext = { request_id: "synthetic", club_id: club } as unknown as RequestContext;
function supplyClient(answers: Record<string, JsonValue>): { client: ComvenioApiClient; calls: ComvenioApiRequest[] } {
  const calls: ComvenioApiRequest[] = [];
  return {
    calls,
    client: {
      timeout_ms: 15_000,
      async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
        calls.push(request);
        const answer = answers[`${request.method} ${request.path}`];
        if (answer === undefined) throw new Error(`unexpected ${request.method} ${request.path}`);
        return answer as T;
      },
    },
  };
}

describe("menu items: deposit (lageplan-3d v2 § 4.4)", () => {
  test("add_item and update_item take deposit, also per variant", () => {
    expect(K11_ACTION_SCHEMAS["cai.menu.04.add_item"].input.safeParse({ club_id: club, menu_id: menu, item: { name: "Helles", selling_price: 4.2, deposit: 1, price_options: [{ label: "0,5 l", price: 4.2, deposit: 1 }] } }).success).toBe(true);
    expect(K11_ACTION_SCHEMAS["cai.menu.05.update_item"].input.safeParse({ club_id: club, item_id: item1, changes: { deposit: null } }).success).toBe(true);
    expect(K11_ACTION_SCHEMAS["cai.menu.05.update_item"].input.safeParse({ club_id: club, item_id: item1, changes: { deposit: -1 } }).success).toBe(false);
  });
});

describe("cai.menu.12.allergen_review (lageplan-3d v2 § 4.4), DEV only", () => {
  const review = {
    menu_item_id: item1, name: "Helles", version: "abc123", allergens_confirmed: false, has_recipe: true,
    recipes: [{ recipe_id: group, name: "Helles vom Fass", role: "main", ingredients: [{ ingredient_id: item2, name: "Gerstenmalz", quantity: "0.1", unit: "kg", allergens: [{ type: "gluten", name: "Gluten", symbol: "G" }], colorants: [] }] }],
    allergens: [{ type: "gluten", name: "Gluten", symbol: "G" }], colorants: [],
  };
  const PATH = `/menu/club/${club}/menu-items/${item1}`;

  test("released on DEV only; review reads, confirm is a confirmed public write", () => {
    expect(availableIn(REVIEW, "production")).toBe(false);
    const ops = K11_ACTION_DEFINITIONS[REVIEW].operations;
    expect(Object.keys(ops).sort()).toEqual(["confirm", "review"]);
    expect(ops.review!.risk_class).toBe("read");
    expect(ops.confirm!.risk_class).toBe("critical_write");
    expect(ops.confirm!.execution_gate).toBe("confirmation");
    expect(ops.confirm!.external_effect).toBe("comvenio_public");
    expect(ops.confirm!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`)).toEqual(["POST /menu/club/{club_id}/menu-items/{menu_item_id}/confirm-allergens"]);
  });

  test("review returns the review view with its version", async () => {
    const input = K11_ACTION_SCHEMAS[REVIEW].input.parse({ club_id: club, operation: "review", menu_item_id: item1 });
    const { client, calls } = supplyClient({ [`GET ${PATH}/allergen-review`]: review });
    const result = await executeK11Operation(REVIEW, "review", input as JsonValue, supplyContext, client);
    expect(calls[0]!.path).toBe(`${PATH}/allergen-review`);
    const parsed = K11_ACTION_SCHEMAS[REVIEW].output.parse(result) as any;
    expect(parsed).toMatchObject({ version: "abc123", allergens_confirmed: false, has_recipe: true });
    expect(parsed.recipes[0].ingredients[0]).toMatchObject({ name: "Gerstenmalz", quantity: "0.1", unit: "kg" });
  });

  test("confirm sends the seen version as If-Match and nothing else", async () => {
    expect(K11_ACTION_SCHEMAS[REVIEW].input.safeParse({ club_id: club, operation: "confirm", menu_item_id: item1 }).success).toBe(false);
    const input = K11_ACTION_SCHEMAS[REVIEW].input.parse({ club_id: club, operation: "confirm", menu_item_id: item1, expected_version: "abc123" });
    const { client, calls } = supplyClient({ [`POST ${PATH}/confirm-allergens`]: { ...review, allergens_confirmed: true } });
    const result = await executeK11Operation(REVIEW, "confirm", input as JsonValue, supplyContext, client);
    expect(calls[0]).toMatchObject({ method: "POST", path: `${PATH}/confirm-allergens`, if_match: "\"abc123\"" });
    expect(calls[0]!.body).toBeUndefined();
    expect((K11_ACTION_SCHEMAS[REVIEW].output.parse(result) as any).allergens_confirmed).toBe(true);
  });

  test("the preview says what becomes public", async () => {
    const { client } = supplyClient({});
    const preview = await buildK11Preview(K11_ACTION_DEFINITIONS[REVIEW], K11_ACTION_DEFINITIONS[REVIEW].operations.confirm!, { club_id: club, operation: "confirm", menu_item_id: item1, expected_version: "abc123" }, supplyContext, client);
    expect(preview.effects).toContainEqual({ type: "allergens_confirmed_public", version: "abc123" });
  });

  // 412: the recipes changed between review and confirm; 428: the reviewed version did not
  // arrive. Both leave the item unconfirmed, and the caller has to load the review again.
  async function refusedConfirm(status: number, detail: string) {
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://apidev.comvenio.app" }, { fetch: async () => new Response(JSON.stringify({ detail }), { status }) });
    const input = K11_ACTION_SCHEMAS[REVIEW].input.parse({ club_id: club, operation: "confirm", menu_item_id: item1, expected_version: "abc123" });
    const context: RequestContext = {
      request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
      subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
      club_id: club, department_id: null, scopes: ["supply.read", "supply.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
    } as RequestContext;
    try {
      await executeK11Operation(REVIEW, "confirm", input as JsonValue, context, client);
    } catch (error) {
      if (!isConnectorError(error)) throw error;
      const shown = publicToolError(context, "https://example.invalid", error, "write", REVIEW);
      return { error, text: (shown.content[0] as { text: string }).text, structured: shown.structuredContent as Record<string, unknown> };
    }
    throw new Error("Expected a refused confirmation");
  }

  test("412: the version is stale, the caller reloads the review and confirms again", async () => {
    const { error, text, structured } = await refusedConfirm(412, "Rezeptur wurde inzwischen geändert, bitte neu prüfen.");
    expect(error.code).toBe("CONFLICT");
    expect(error.detail).toBe("allergen_review_stale");
    expect(structured.detail).toBe("allergen_review_stale");
    expect(text).toContain("veraltet");
    expect(text).toContain("review");
    expect(text).toContain("erneut bestätigen");
  });

  test("428: the reviewed version did not arrive, the caller reloads the review and confirms again", async () => {
    const { error, text, structured } = await refusedConfirm(428, "If-Match mit der geprüften Fassung fehlt.");
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.detail).toBe("allergen_review_version_missing");
    expect(structured.detail).toBe("allergen_review_version_missing");
    expect(text).toContain("Fassung");
    expect(text).toContain("review");
    expect(text).toContain("erneut bestätigen");
  });

  test("other refusals keep their own code (422 without recipe, 404)", async () => {
    expect((await refusedConfirm(422, "Artikel ohne Rezeptur: keine Allergene zu bestätigen.")).error.detail).not.toBe("allergen_review_version_missing");
    expect((await refusedConfirm(404, "Menu item not found")).error.code).toBe("NOT_FOUND");
  });
});
