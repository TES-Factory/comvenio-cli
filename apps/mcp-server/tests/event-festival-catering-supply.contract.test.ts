// Contract event-festival-catering-supply v1 (stage B, accepted by Tom 2026-12-07; event-service
// #187, supply-service #46; § 13 takes precedence over § 12, § 12 over § 0-11): options bound to a
// dish of the club's menu, the dish search, the release of the allergens by the festival lead
// (confirmed, If-Match), the festival's shopping list (dry_run preview, confirmed generation, read,
// tick off), the allergen card, the allergens in the guest view and allergen_versions_seen in the
// guest club's meal report.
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
const guestClub = "33333333-3333-4333-8333-333333333333";
const meal = "66666666-6666-4666-8666-666666666666";
const option = "77777777-7777-4777-8777-777777777777";
const option2 = "77777777-7777-4777-8777-777777777778";
const menuItem = "88888888-8888-4888-8888-888888888888";
const menuItem2 = "88888888-8888-4888-8888-888888888889";
const menu = "13425da1-0000-4000-8000-000000000000";
const list = "99999999-9999-4999-8999-999999999999";
const item = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const request = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ME = "cai.event.32.meal_get_set_orders_summary_export_order" as const;
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];

type Answer = unknown | ((request: any) => unknown);
function fakeClient(answers: Record<string, Answer>, csv = "") {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return typeof answer === "function" ? (answer as (request: any) => unknown)(r) : answer;
    },
    requestBytes: async (r: any) => {
      requests.push(r);
      return { content_type: "text/csv", bytes: new TextEncoder().encode(csv) };
    },
  } as unknown as Args[4];
  return { client, requests };
}

const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[ME].input.safeParse({ club_id: club, ...raw });

async function run(raw: Record<string, unknown>, answers: Record<string, Answer>, csv = "") {
  const input = K8_ACTION_SCHEMAS[ME].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers, csv);
  const result = await executeK8Operation(ME, raw.operation as string, input, context, client);
  const parsed = K8_ACTION_SCHEMAS[ME].output.safeParse(result);
  expect(parsed.success).toBe(true);
  return { result: result as any, parsed: parsed.data as any, requests };
}

async function refused(raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[ME].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const error = await executeK8Operation(ME, raw.operation as string, input, context, client).then(() => null, (e) => e);
  return { error, requests };
}

async function preview(raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const { client, requests } = fakeClient(answers);
  const definition = K8_ACTION_DEFINITIONS[ME];
  const result = await buildEventPreview(definition, definition.operations[raw.operation as string]!, { club_id: club, ...raw }, context, client);
  return { preview: result, requests };
}

const FEST = `/events/${fest}`;
const MINE = `${FEST}/guest-clubs/mine`;
const ownFest = { [`GET ${FEST}`]: { id: fest, title: "FEST-SIM 100 Jahre FF Beispiel", club_id: club } };
const gluten = { type: "gluten", name: "Gluten", symbol: "🌾" };
const milk = { type: "lactose", name: "Milch/Laktose", symbol: "🥛" };

// GET /events/{id}/meals of the service in stage B (MealsRead, event_festival_catering.py).
const mealsRead = {
  version: "m7",
  catalog_version: "c3",
  meals: [{
    id: meal, day_event_id: day, day_title: "Festsonntag", name: "Mittagessen", served_at: "2027-06-13T12:00:00+02:00", order_deadline: null, sort_order: 0,
    operator: "caterer", operator_name: "FEST-SIM Metzgerei Huber", allergens_unchecked: 1,
    options: [{
      id: option, name: "Schweinebraten", kind: "regular", price_display: "12.50", is_active: true, sort_order: 0, has_orders: true,
      menu_item_id: menuItem, menu_item_name: "Schweinebraten mit Knödel", operator: null, operator_name: null,
      operator_effective: "caterer", operator_name_effective: "FEST-SIM Metzgerei Huber",
      allergen_state: "released", proposal_state: "ok",
      proposal: { allergens: [gluten, milk], proposal_version: "sha256:p1" },
      yield_ok: true, yield_confirmed: false, yield_hint: "Ausbeute ungeprüft – 1 Portion angenommen",
      release: { allergens: [gluten, milk], details: "Weizen", cross_contact_note: null, release_version: "sha256:r1", proposal_version: "sha256:p1", released_at: "2027-05-01T10:00:00+02:00", released_by: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", outdated_at: null },
      allergens: [gluten, milk], deviates_from_proposal: false, deviation_hint: null, verified_live: true,
    }, {
      id: option2, name: "Käsespätzle", kind: "vegetarian", price_display: null, is_active: true, sort_order: 1, has_orders: false,
      menu_item_id: null, menu_item_name: null, operator: null, operator_name: null, operator_effective: "caterer", operator_name_effective: "FEST-SIM Metzgerei Huber",
      allergen_state: "not_linked", proposal_state: "not_linked", proposal: null, yield_ok: null, yield_confirmed: null, yield_hint: null,
      release: null, allergens: [], deviates_from_proposal: null, deviation_hint: null, verified_live: false,
    }],
  }],
  allergen_texts: { export_hint: "Für lose Ware müssen die Angaben am Stand vor dem Kauf bzw. vor der Übergabe zugänglich sein." },
  shopping: { shopping_list_id: list, scope: "all", buffer_percent: "10.00", generated_at: "2027-05-02T09:00:00+02:00", generation: 3, stale: false },
};

describe("get: the stage B read fields reach the planner", () => {
  test("binding, operator, proposal, release, yield and the list state pass; released_by does not", async () => {
    const { parsed } = await run({ operation: "get", event_id: fest }, { ...ownFest, [`GET ${FEST}/meals`]: mealsRead });
    const first = parsed.meals[0].options[0];
    expect(parsed.meals[0]).toMatchObject({ operator: "caterer", operator_name: "FEST-SIM Metzgerei Huber", allergens_unchecked: 1 });
    expect(first).toMatchObject({
      menu_item_id: menuItem, menu_item_name: "Schweinebraten mit Knödel", operator_effective: "caterer", allergen_state: "released", proposal_state: "ok",
      proposal: { proposal_version: "sha256:p1" }, yield_confirmed: false, yield_hint: "Ausbeute ungeprüft – 1 Portion angenommen", verified_live: true,
      release: { release_version: "sha256:r1", details: "Weizen" }, allergens: [gluten, milk],
    });
    expect(first.release.released_by).toBeUndefined();
    expect(parsed.shopping).toMatchObject({ shopping_list_id: list, scope: "all", stale: false, generation: 3 });
    expect(parsed.allergen_texts.export_hint).toContain("lose Ware");
  });

  test("a read from the stage A service (no new fields) still fits", async () => {
    const stageA = { version: "m1", catalog_version: "c1", meals: [{ id: meal, day_event_id: day, name: "Mittagessen", served_at: null, order_deadline: null, sort_order: 0, options: [{ id: option, name: "Schweinebraten", kind: "regular", price_display: null, is_active: true, sort_order: 0 }] }] };
    const { parsed } = await run({ operation: "get", event_id: fest }, { ...ownFest, [`GET ${FEST}/meals`]: stageA });
    expect(parsed.meals[0].options[0].name).toBe("Schweinebraten");
  });
});

describe("set: options bound to a dish of the menu (§ 2, § 12.9, § 13.15)", () => {
  const meals = (opt: Record<string, unknown>, extra: Record<string, unknown> = {}) => [{ id: meal, day_event_id: day, name: "Mittagessen", ...extra, options: [{ id: option, name: "Schweinebraten", kind: "regular", ...opt }] }];

  test("menu_item_id, operator and operator_name pass; left out stays left out (keep), null passes (unbind)", async () => {
    const { requests } = await run({ operation: "set", event_id: fest, version: "m7", meals: [...meals({ menu_item_id: menuItem, operator: "caterer", operator_name: "FEST-SIM Metzgerei Huber" }, { operator: "host_club" })] }, {
      ...ownFest, [`PUT ${FEST}/meals`]: mealsRead,
    });
    expect(requests[1].body.meals[0]).toMatchObject({ operator: "host_club", options: [{ menu_item_id: menuItem, operator: "caterer", operator_name: "FEST-SIM Metzgerei Huber" }] });
    expect(requests[1].if_match).toBe("\"m7\"");

    const kept = await run({ operation: "set", event_id: fest, version: "m7", meals: meals({}) }, { ...ownFest, [`PUT ${FEST}/meals`]: mealsRead });
    expect("menu_item_id" in kept.requests[1].body.meals[0].options[0]).toBe(false);
    const unbound = await run({ operation: "set", event_id: fest, version: "m7", meals: meals({ menu_item_id: null }) }, { ...ownFest, [`PUT ${FEST}/meals`]: mealsRead });
    expect(unbound.requests[1].body.meals[0].options[0].menu_item_id).toBeNull();
  });

  test("a caterer needs a name, at the meal and at the option; unknown operators are refused", () => {
    expect(parse({ operation: "set", event_id: fest, version: "m7", meals: meals({ operator: "caterer" }) }).success).toBe(false);
    expect(parse({ operation: "set", event_id: fest, version: "m7", meals: meals({}, { operator: "caterer", operator_name: "  " }) }).success).toBe(false);
    expect(parse({ operation: "set", event_id: fest, version: "m7", meals: meals({ operator: "verein" }) }).success).toBe(false);
    expect(parse({ operation: "set", event_id: fest, version: "m7", meals: meals({ menu_item_id: "kein-uuid" }) }).success).toBe(false);
    expect(parse({ operation: "set", event_id: fest, version: "m7", meals: meals({ operator: "caterer", operator_name: "x".repeat(201) }) }).success).toBe(false);
    expect(parse({ operation: "set", event_id: fest, version: "m7", meals: meals({ operator: "host_club" }) }).success).toBe(true);
  });

  test("the preview names how many bindings change and how many releases that resets", async () => {
    const { preview: result } = await preview({ operation: "set", event_id: fest, version: "m7", meals: [{ id: meal, day_event_id: day, name: "Mittagessen", options: [
      { id: option, name: "Schweinebraten", kind: "regular", menu_item_id: menuItem2 },
      { id: option2, name: "Käsespätzle", kind: "vegetarian" },
    ] }] }, { ...ownFest, [`GET ${FEST}/meals`]: mealsRead });
    expect(result.effects).toContainEqual({ type: "meal_bindings", bound: 1, changed: 1, releases_reset: 1, options: [
      { name: "Schweinebraten", menu_item: "Schweinebraten mit Knödel", allergens: ["gluten", "lactose"], state_after: "not_released", cause: "binding" },
    ] });
    expect(result.safe_summary).toContain("1 Freigaben der Allergene werden zurückgesetzt: Schweinebraten (Schweinebraten mit Knödel) → „nicht freigegeben“");
  });

  test("unbinding leads to „keine Angaben hinterlegt“ (not_linked, § 13.1)", async () => {
    const { preview: result } = await preview({ operation: "set", event_id: fest, version: "m7", meals: [{ id: meal, day_event_id: day, name: "Mittagessen", options: [
      { id: option, name: "Schweinebraten", kind: "regular", menu_item_id: null },
    ] }] }, { ...ownFest, [`GET ${FEST}/meals`]: mealsRead });
    expect((result.effects.find((e: any) => e.type === "meal_bindings") as any).options[0]).toMatchObject({ state_after: "not_linked", cause: "binding" });
    expect(result.safe_summary).toContain("„keine Angaben hinterlegt“");
  });

  test("another operator at the meal resets inherited releases too (§ 13.15)", async () => {
    const { preview: result } = await preview({ operation: "set", event_id: fest, version: "m7", meals: [{ id: meal, day_event_id: day, name: "Mittagessen", operator: "host_club", options: [
      { id: option, name: "Schweinebraten", kind: "regular" },
    ] }] }, { ...ownFest, [`GET ${FEST}/meals`]: mealsRead });
    expect(result.effects).toContainEqual(expect.objectContaining({ type: "meal_bindings", changed: 0, releases_reset: 1 }));
    expect((result.effects.find((e: any) => e.type === "meal_bindings") as any).options[0].cause).toBe("operator");
    // Same operator and name at the meal: nothing is reset.
    const same = await preview({ operation: "set", event_id: fest, version: "m7", meals: [{ id: meal, day_event_id: day, name: "Mittagessen", operator: "caterer", operator_name: "FEST-SIM Metzgerei Huber", options: [
      { id: option, name: "Schweinebraten", kind: "regular" },
    ] }] }, { ...ownFest, [`GET ${FEST}/meals`]: mealsRead });
    expect(same.preview.effects).toContainEqual({ type: "meal_bindings", bound: 1, changed: 0, releases_reset: 0 });
  });

  test("the preview of a festival of another club stops before it reads the meals (codex finding 1)", async () => {
    const { client, requests } = fakeClient({ [`GET ${FEST}`]: { id: fest, title: "Fest von Verein B", club_id: otherClub }, [`GET ${FEST}/meals`]: mealsRead });
    const definition = K8_ACTION_DEFINITIONS[ME];
    for (const raw of <Array<Record<string, any>>>[
      { operation: "set", event_id: fest, version: "m7", meals: [] },
      { operation: "allergen_release", event_id: fest, option_id: option, version: "m7", allergens: [], proposal_version: "p" },
      { operation: "shopping_generate", event_id: fest },
    ]) {
      requests.length = 0;
      const error = await buildEventPreview(definition, definition.operations[raw.operation]!, { club_id: club, ...raw } as any, context, client).then(() => null, (e) => e);
      expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_not_in_club" });
      expect(requests.map((r) => r.path)).toEqual([FEST]);
    }
  });
});

describe("menu_search: dishes of the club's menu (§ 12.11)", () => {
  test("route and risk: a read with the festival preflight", () => {
    const definition = K8_ACTION_DEFINITIONS[ME].operations.menu_search!;
    expect(definition.risk_class).toBe("read");
    expect(definition.required_scopes).toEqual(["event.read"]);
    expect(definition.backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`)).toEqual(["GET /events/{event_id}", "GET /events/{event_id}/meals/menu-items"]);
  });

  test("q and limit go as query; the hits pass", async () => {
    const { parsed, requests } = await run({ operation: "menu_search", event_id: fest, q: "braten", limit: 10 }, {
      ...ownFest, [`GET ${FEST}/meals/menu-items`]: { items: [{ id: menuItem, name: "Schweinebraten mit Knödel", menu_id: menu, menu_name: "FEST-SIM Festkarte", selling_price: "12.50" }] },
    });
    expect(requests[1].query).toEqual({ q: "braten", limit: "10" });
    expect(parsed.items[0]).toEqual({ id: menuItem, name: "Schweinebraten mit Knödel", menu_id: menu, menu_name: "FEST-SIM Festkarte", selling_price: "12.50" });
  });

  test("limits: q at most 100 characters, limit 1 to 50", () => {
    expect(parse({ operation: "menu_search", event_id: fest, q: "x".repeat(101) }).success).toBe(false);
    expect(parse({ operation: "menu_search", event_id: fest, limit: 51 }).success).toBe(false);
    expect(parse({ operation: "menu_search", event_id: fest, limit: 0 }).success).toBe(false);
    expect(parse({ operation: "menu_search", event_id: fest }).success).toBe(true);
  });

  test("a festival of another club is refused before the search", async () => {
    const { error, requests } = await refused({ operation: "menu_search", event_id: fest }, { [`GET ${FEST}`]: { id: fest, club_id: otherClub } });
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_not_in_club" });
    expect(requests).toHaveLength(1);
  });
});

describe("allergen_release: the festival lead releases what guests see (§ 12.2, § 13.1, § 13.5)", () => {
  const release = { operation: "allergen_release", event_id: fest, option_id: option, version: "m7", allergens: ["gluten", "lactose"], details: "Weizen", proposal_version: "sha256:p1" };
  const PATH = `PUT ${FEST}/meals/options/${option}/allergen-release`;

  test("route, risk and scope: confirmed write with the festival preflight", () => {
    const definition = K8_ACTION_DEFINITIONS[ME].operations.allergen_release!;
    expect(definition.risk_class).toBe("critical_write");
    expect(definition.execution_gate).toBe("event_confirmation");
    expect(definition.required_scopes).toEqual(["event.write"]);
    expect(definition.backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`)).toEqual(["GET /events/{event_id}", "PUT /events/{event_id}/meals/options/{option_id}/allergen-release"]);
  });

  test("checks the club, sends the meals version as If-Match and the release in the body", async () => {
    const { parsed, requests } = await run({ ...release, cross_contact_note: "Gleiche Küche wie Nussgerichte" }, { ...ownFest, [PATH]: mealsRead });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${FEST}`, PATH]);
    expect(requests[1].if_match).toBe("\"m7\"");
    expect(requests[1].body).toEqual({ allergens: ["gluten", "lactose"], details: "Weizen", cross_contact_note: "Gleiche Küche wie Nussgerichte", proposal_version: "sha256:p1" });
    expect(parsed.version).toBe("m7");
  });

  test("an empty list is a release of none of the 14; it must be sent explicitly", async () => {
    const { requests } = await run({ ...release, allergens: [], details: undefined }, { ...ownFest, [PATH]: mealsRead });
    expect(requests[1].body).toEqual({ allergens: [], proposal_version: "sha256:p1" });
    expect(parse({ ...release, allergens: undefined }).success).toBe(false);
  });

  test("the 14 types of the supply-service, each once; gluten and nuts need the exact kind", () => {
    expect(parse({ ...release, allergens: ["milk"] }).success).toBe(false);
    expect(parse({ ...release, allergens: ["gluten", "gluten"] }).success).toBe(false);
    expect(parse({ ...release, details: undefined }).success).toBe(false);
    expect(parse({ ...release, allergens: ["nuts"], details: "  " }).success).toBe(false);
    expect(parse({ ...release, allergens: ["nuts"], details: "Haselnuss" }).success).toBe(true);
    expect(parse({ ...release, allergens: ["mustard", "celery"], details: undefined }).success).toBe(true);
    expect(parse({ ...release, details: "x".repeat(301) }).success).toBe(false);
    expect(parse({ ...release, proposal_version: undefined }).success).toBe(false);
    expect(parse({ ...release, version: undefined }).success).toBe(false);
  });

  test("a weak version is refused before any call", async () => {
    const { error, requests } = await refused({ ...release, version: "W/\"m7\"" }, { ...ownFest, [PATH]: mealsRead });
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_weak_version" });
    expect(requests).toHaveLength(0);
  });

  test("a festival of another club is refused before the write", async () => {
    const { error, requests } = await refused(release, { [`GET ${FEST}`]: { id: fest, club_id: otherClub }, [PATH]: mealsRead });
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_not_in_club" });
    expect(requests.map((r) => r.method)).toEqual(["GET"]);
  });

  test("the preview names the dish, what guests see (kind and cross contact once) and the festival lead's statement", async () => {
    const answers = { ...ownFest, [`GET ${FEST}/meals`]: mealsRead };
    const { preview: result } = await preview({ ...release, cross_contact_note: "Gleiche Küche wie Nussgerichte" }, answers);
    expect(result.effects).toContainEqual({ type: "allergen_release", allergens: ["gluten", "lactose"], allergen_details: "Weizen", cross_contact_note: "Gleiche Küche wie Nussgerichte", option: "Schweinebraten (Schweinebraten mit Knödel)" });
    expect(result.safe_summary).toContain("für „Schweinebraten (Schweinebraten mit Knödel)“");
    expect(result.safe_summary).toContain("Gäste sehen ab jetzt: Gluten, Milch/Laktose.");
    expect(result.safe_summary!.split("Weizen").length - 1).toBe(1);
    expect(result.safe_summary).toContain("Hinweis zu Spuren: Gleiche Küche wie Nussgerichte");
    expect(result.safe_summary).toContain("einschließlich zugekaufter Produkte");
    expect(result.safe_summary!.length).toBeLessThanOrEqual(1_000);
    const mustard = await preview({ ...release, allergens: ["mustard"], details: "Senfsaat aus der Soße" }, answers);
    expect(mustard.preview.safe_summary).toContain("Genaue Art: Senfsaat aus der Soße");
    const none = await preview({ ...release, allergens: [], details: undefined }, answers);
    expect(none.preview.safe_summary).toContain("Keine der 14 Hauptallergene");
    const long = await preview({ ...release, details: "W".repeat(300), cross_contact_note: "N".repeat(300), allergens: ["gluten", "crustaceans", "eggs", "fish", "peanuts", "soy", "lactose", "nuts", "celery", "mustard", "sesame", "sulfites", "lupin", "molluscs"] }, answers);
    expect(long.preview.safe_summary!.length).toBeLessThanOrEqual(1_000);
    expect(long.preview.safe_summary).toContain("Genaue Art: WWW");
    expect(long.preview.safe_summary).toContain("Hinweis zu Spuren: NNN");
    expect(long.preview.safe_summary).toContain("einschließlich zugekaufter Produkte");
    expect((long.preview.effects.find((e: any) => e.type === "allergen_release") as any).allergen_details).toBe("W".repeat(300));
  });
});

// ShoppingListResult of the event-service (§ 4.1, § 12.14, § 13.11).
const result = (dryRun: boolean, scope: unknown = "all", buffer = "10.00") => ({
  shopping_list_id: dryRun ? null : list, generation: dryRun ? 3 : 4, scope, buffer_percent: buffer, demand_version: "sha256:d", calc_version: dryRun ? null : "sha256:c",
  portions: [{ menu_item_id: menuItem, menu_item_name: "Schweinebraten mit Knödel", portions: 120 }],
  unlinked_options: [{ option_id: option2, name: "Käsespätzle", portions: 30 }],
  unresolved: [{ menu_item_id: menuItem2, reason: "no_recipe" }],
  changes: { added: 2, updated: 1, kept_unresolved: [] },
  cost_partial: true, total_estimated_cost: "88.40", generated_at: dryRun ? null : "2027-05-02T09:00:00+02:00", dry_run: dryRun, replayed: false,
});
const SHOP = `POST ${FEST}/meals/shopping-list`;

describe("shopping_preview and shopping_generate: the festival's shopping list (§ 4, § 12.12-12.14, § 13.11)", () => {
  test("preview is a read (dry_run), generate a confirmed write; both on the same route with the festival preflight", () => {
    const ops = K8_ACTION_DEFINITIONS[ME].operations;
    expect(ops.shopping_preview!.risk_class).toBe("read");
    expect(ops.shopping_preview!.execution_gate).toBe("inline");
    expect(ops.shopping_preview!.permission_policy.all_of).toEqual(["manage_events"]);
    expect(ops.shopping_generate!.risk_class).toBe("critical_write");
    expect(ops.shopping_generate!.execution_gate).toBe("event_confirmation");
    for (const name of ["shopping_preview", "shopping_generate"]) {
      expect(ops[name]!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`)).toEqual(["GET /events/{event_id}", "POST /events/{event_id}/meals/shopping-list"]);
    }
  });

  test("preview sends dry_run: true and the scope as given; nothing else is filled in", async () => {
    const { parsed, requests } = await run({ operation: "shopping_preview", event_id: fest, meal_ids: [meal], buffer_percent: 10 }, { ...ownFest, [SHOP]: result(true, [meal]) });
    expect(requests[1].body).toEqual({ meal_ids: [meal], buffer_percent: 10, dry_run: true, replace_scope: false, drop_unresolved: [] });
    expect(parsed).toMatchObject({ dry_run: true, portions: [{ portions: 120 }], unlinked_options: [{ name: "Käsespätzle" }], changes: { added: 2 }, unresolved: [{ menu_item_id: menuItem2, reason: "no_recipe" }] });
  });

  test("an unknown reason of the supply-service passes as other, never as free text", async () => {
    const odd = { ...result(true), unresolved: [{ menu_item_id: menuItem2, reason: "Rezept von Verein B fehlt" }] };
    const { parsed } = await run({ operation: "shopping_preview", event_id: fest, buffer_percent: 10 }, { ...ownFest, [SHOP]: odd });
    expect(parsed.unresolved).toEqual([{ menu_item_id: menuItem2, reason: "other" }]);
  });

  test("generate sends dry_run: false, replace_scope, drop_unresolved and the caller's request_id", async () => {
    const { parsed, requests } = await run({ operation: "shopping_generate", event_id: fest, buffer_percent: 12.5, replace_scope: true, drop_unresolved: [menuItem2], request_id: request }, { ...ownFest, [SHOP]: result(false, "all", "12.50") });
    expect(requests[1].body).toEqual({ buffer_percent: 12.5, dry_run: false, replace_scope: true, drop_unresolved: [menuItem2], request_id: request });
    expect(parsed).toMatchObject({ shopping_list_id: list, generation: 4, dry_run: false });
  });

  test("an answer that does not match the call is no proof: preview that wrote, generate without a list", async () => {
    const wrote = await refused({ operation: "shopping_preview", event_id: fest, buffer_percent: 10 }, { ...ownFest, [SHOP]: result(false) });
    expect(wrote.error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE", detail: "festival_shopping_receipt" });
    const empty = await refused({ operation: "shopping_generate", event_id: fest, buffer_percent: 10 }, { ...ownFest, [SHOP]: result(true) });
    expect(empty.error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE", detail: "festival_shopping_receipt" });
    // Another scope or buffer than asked (e.g. an earlier result): no proof either (codex finding 6).
    const scope = await refused({ operation: "shopping_generate", event_id: fest, meal_ids: [meal], buffer_percent: 10 }, { ...ownFest, [SHOP]: result(false, "all") });
    expect(scope.error).toMatchObject({ detail: "festival_shopping_receipt" });
    const buffer = await refused({ operation: "shopping_generate", event_id: fest, buffer_percent: 5 }, { ...ownFest, [SHOP]: result(false) });
    expect(buffer.error).toMatchObject({ detail: "festival_shopping_receipt" });
  });

  test("limits: meal_ids 1 to 100 (not empty), buffer 0 to 50 with two decimals, drop_unresolved at most 500", () => {
    expect(parse({ operation: "shopping_preview", event_id: fest, meal_ids: [] }).success).toBe(false);
    expect(parse({ operation: "shopping_preview", event_id: fest, buffer_percent: 50.01 }).success).toBe(false);
    expect(parse({ operation: "shopping_preview", event_id: fest, buffer_percent: 10.125 }).success).toBe(false);
    expect(parse({ operation: "shopping_preview", event_id: fest, buffer_percent: -1 }).success).toBe(false);
    expect(parse({ operation: "shopping_preview", event_id: fest, request_id: request }).success).toBe(false);
    expect(parse({ operation: "shopping_generate", event_id: fest, drop_unresolved: Array.from({ length: 501 }, () => menuItem) }).success).toBe(false);
    expect(parse({ operation: "shopping_generate", event_id: fest, buffer_percent: 12.5 }).success).toBe(true);
    expect(parse({ operation: "shopping_generate", event_id: fest, buffer_percent: 12.5 }).success).toBe(true);
  });

  test("duplicate meal ids are merged (§ 12.14), sorted and lower case like the stored scope", async () => {
    const upper = meal.toUpperCase();
    const { requests } = await run({ operation: "shopping_preview", event_id: fest, meal_ids: [meal, upper], buffer_percent: 10 }, { ...ownFest, [SHOP]: result(true, [meal]) });
    expect(requests[1].body.meal_ids).toEqual([meal]);
  });

  // § 12.14: the 409 scope_changed carries the stored scope and the preview of the new scope
  // (G2, DEV-Gegenprobe Stufe B). The event-service passes the supply-service's preview on.
  const supplyPreview = (scope: unknown) => ({
    shopping_list_id: list, generation: 5, scope, demand_version: "sha256:d2", calc_version: "sha256:c2", buffer_percent: "10.00",
    unresolved: [{ menu_item_id: menuItem2, reason: "Rezept von Verein B fehlt" }],
    changes: { added: 1, updated: 2, removed: 3, kept_purchased: 1, kept_manual: 0, kept_unresolved: [{ menu_item_id: menuItem2, portions: 40 }] },
    dry_run: true, replayed: false,
  });
  const scopeChanged = (stored: unknown, previewScope: unknown) => (r: any) => {
    r.on_error_detail?.(409, { code: "scope_changed", message: "Die Einkaufsliste wurde für einen anderen Umfang berechnet", stored_scope: stored, preview: supplyPreview(previewScope) });
    throw createConnectorError({ code: "CONFLICT", message: "abgelehnt: scope_changed", request_id: context.request_id, retryable: false, detail: "scope_changed" });
  };

  test("preview on another scope (409 scope_changed) gives the caller the stored scope and the preview", async () => {
    const { parsed, requests } = await run({ operation: "shopping_preview", event_id: fest, meal_ids: [meal], buffer_percent: 10 }, { ...ownFest, [SHOP]: scopeChanged("all", [meal]) });
    expect(requests[1].body).toMatchObject({ meal_ids: [meal], dry_run: true, replace_scope: false });
    expect(parsed).toMatchObject({
      scope_changed: true, stored_scope: "all", scope: [meal], dry_run: true,
      preview: { shopping_list_id: list, scope: [meal], buffer_percent: "10.00", changes: { added: 1, updated: 2, removed: 3, kept_unresolved: [{ menu_item_id: menuItem2, portions: 40 }] } },
    });
    // The supply-service's reason passes only as a fixed word (as in every other answer).
    expect(parsed.preview.unresolved).toEqual([{ menu_item_id: menuItem2, reason: "other" }]);
    expect(parsed.next_step).toContain("replace_scope");
    const stored = await run({ operation: "shopping_preview", event_id: fest, buffer_percent: 10 }, { ...ownFest, [SHOP]: scopeChanged([meal], "all") });
    expect(stored.parsed).toMatchObject({ scope_changed: true, stored_scope: [meal], scope: "all" });
  });

  test("scope_changed whose preview is for another scope, or with an odd stored scope, stays an error", async () => {
    const other = await refused({ operation: "shopping_preview", event_id: fest, meal_ids: [meal], buffer_percent: 10 }, { ...ownFest, [SHOP]: scopeChanged("all", "all") });
    expect(other.error).toMatchObject({ code: "CONFLICT", detail: "scope_changed" });
    const odd = await refused({ operation: "shopping_preview", event_id: fest, buffer_percent: 10 }, { ...ownFest, [SHOP]: scopeChanged("Festsonntag von Verein B", "all") });
    expect(odd.error).toMatchObject({ code: "CONFLICT", detail: "scope_changed" });
    // codex G2-1, G2-2: a buffer that is no number, or a preview without its changes, is no receipt.
    const conflict = (preview: Record<string, unknown>) => (r: any) => {
      r.on_error_detail?.(409, { code: "scope_changed", stored_scope: [meal], preview: { ...supplyPreview("all"), ...preview } });
      throw createConnectorError({ code: "CONFLICT", message: "abgelehnt: scope_changed", request_id: context.request_id, retryable: false, detail: "scope_changed" });
    };
    for (const broken of [{ buffer_percent: "unbekannt" }, { buffer_percent: null }, { changes: undefined }, { changes: { added: -1 } }, { changes: { added: "viele" } }]) {
      const answer = await refused({ operation: "shopping_preview", event_id: fest, buffer_percent: 10 }, { ...ownFest, [SHOP]: conflict(broken) });
      expect(answer.error).toMatchObject({ code: "CONFLICT", detail: "scope_changed" });
    }
  });

  test("generate on another scope stays a refusal: nothing was written", async () => {
    const { error } = await refused({ operation: "shopping_generate", event_id: fest, meal_ids: [meal], buffer_percent: 10 }, { ...ownFest, [SHOP]: scopeChanged("all", [meal]) });
    expect(error).toMatchObject({ code: "CONFLICT", detail: "scope_changed" });
  });

  test("the generate preview says what happens, and that dropped dishes lose their items", async () => {
    const all = await preview({ operation: "shopping_generate", event_id: fest, buffer_percent: 10 }, ownFest);
    expect(all.preview.effects).toContainEqual({ type: "shopping_list", meals: null, buffer_percent: 10, replace_scope: false, dropped: 0 });
    expect(all.preview.safe_summary).toContain("Erzeugt oder aktualisiert die Einkaufsliste des Fests");
    expect(all.preview.effects.some((e: any) => e.type === "destructive_change")).toBe(false);
    const dropped = await preview({ operation: "shopping_generate", event_id: fest, meal_ids: [meal], replace_scope: true, drop_unresolved: [menuItem2] }, ownFest);
    expect(dropped.preview.effects).toContainEqual({ type: "shopping_list", meals: 1, buffer_percent: 0, replace_scope: true, dropped: 1 });
    expect(dropped.preview.effects).toContainEqual({ type: "destructive_change", recoverable: false });
    expect(dropped.preview.safe_summary).toContain("sofern sie weiterhin nicht auflösbar sind");
    expect(dropped.preview.safe_summary!.length).toBeLessThanOrEqual(1_000);
  });
});

// GET /internal/…/festival-shopping-lists/{fest_id} of the supply-service, passed on by the event-service.
const shoppingItem = {
  id: item, name: "Schweinehals", ingredient_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", unit: "kg", quantity: "33.0000", required_quantity: "30.000000", purchased_quantity: null,
  quantity_manual: false, is_purchased: false, purchased_on: null, estimated_cost: "297.00", actual_cost: null, cost_unknown: false, approximate: false,
  generated: true, generated_key: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee:kg", topup: false, needs_more: null, contributions: { [menuItem]: "30.000000" }, notes: null, version: 2,
};
const shoppingList = {
  shopping_list_id: list, name: "FEST-SIM Festbedarf", scope: "all", buffer_percent: "10.00", generation: 4, demand_version: "sha256:d", calc_version: "sha256:c",
  current_calc_version: "sha256:c", calc_stale: false, generated_at: "2027-05-02T09:00:00+02:00", cost_partial: false, total_estimated_cost: "297.00", actual_cost: null,
  portions: [{ menu_item_id: menuItem, portions: 120 }], items: [shoppingItem],
};

describe("shopping_get and shopping_check: read the list and tick off items (§ 12.11, § 12.15, § 12.16)", () => {
  test("routes and risks: get a read, check a reversible write, both with the festival preflight", () => {
    const ops = K8_ACTION_DEFINITIONS[ME].operations;
    expect(ops.shopping_get!.risk_class).toBe("read");
    expect(ops.shopping_check!.risk_class).toBe("reversible_write");
    expect(ops.shopping_check!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`)).toEqual(["GET /events/{event_id}", "PATCH /events/{event_id}/meals/shopping-list/items/{item_id}"]);
  });

  test("the list passes with its items", async () => {
    const { parsed } = await run({ operation: "shopping_get", event_id: fest }, { ...ownFest, [`GET ${FEST}/meals/shopping-list`]: shoppingList });
    expect(parsed).toMatchObject({ shopping_list_id: list, calc_stale: false, items: [{ id: item, quantity: "33.0000", contributions: [{ menu_item_id: menuItem, quantity: "30.000000" }] }] });
  });

  test("an existing list without items keeps its head (codex finding 5)", async () => {
    const { parsed } = await run({ operation: "shopping_get", event_id: fest }, { ...ownFest, [`GET ${FEST}/meals/shopping-list`]: { ...shoppingList, items: [] } });
    expect(parsed).toMatchObject({ shopping_list_id: list, generation: 4, scope: "all", items: [] });
  });

  test("no list yet is an empty answer, not an error", async () => {
    const missing = createConnectorError({ code: "NOT_FOUND", message: "x", request_id: "r", retryable: false, detail: "Für dieses Fest gibt es noch keine Einkaufsliste" });
    const { result: answer } = await run({ operation: "shopping_get", event_id: fest }, { ...ownFest, [`GET ${FEST}/meals/shopping-list`]: missing });
    expect(answer).toBeNull();
  });

  test("tick off: only the given fields go to the service", async () => {
    const PATCH = `PATCH ${FEST}/meals/shopping-list/items/${item}`;
    const { parsed, requests } = await run({ operation: "shopping_check", event_id: fest, item_id: item, changes: { is_purchased: true, actual_cost: 280.5 } }, {
      ...ownFest, [PATCH]: { ...shoppingItem, is_purchased: true, purchased_on: "2027-06-10", purchased_quantity: "33.0000", actual_cost: "280.50" },
    });
    expect(requests[1].body).toEqual({ is_purchased: true, actual_cost: 280.5 });
    expect(parsed).toMatchObject({ id: item, is_purchased: true, purchased_quantity: "33.0000" });
  });

  test("changes: at least one, no null for is_purchased, quantity or quantity_manual, numbers in range", () => {
    const check = (changes: Record<string, unknown>) => parse({ operation: "shopping_check", event_id: fest, item_id: item, changes }).success;
    expect(check({})).toBe(false);
    expect(check({ is_purchased: null })).toBe(false);
    expect(check({ quantity: 0 })).toBe(false);
    expect(check({ quantity: 1_000_000 })).toBe(false);
    expect(check({ actual_cost: 1.005 })).toBe(false);
    expect(check({ quantity: 1.00001 })).toBe(false);
    expect(check({ purchased_quantity: 0.12345 })).toBe(false);
    expect(check({ quantity: 1.2345 })).toBe(true);
    expect(check({ name: "anders" })).toBe(false);
    expect(check({ quantity_manual: false })).toBe(true);
    expect(check({ purchased_on: "2027-06-10", purchased_quantity: 1.25 })).toBe(true);
  });
});

describe("export: the allergen card (§ 12.7, § 13.3, § 13.16)", () => {
  test("audience allergens goes as query and comes back as allergenkarte.csv", async () => {
    const { parsed, requests } = await run({ operation: "export", event_id: fest, meal_id: meal, audience: "allergens" }, ownFest, "﻿Auswahl;Allergene\r\nSchweinebraten;Gluten (Weizen)\r\n");
    expect(parsed).toEqual({ filename: "allergenkarte.csv", content_type: "text/csv", csv: "Auswahl;Allergene\r\nSchweinebraten;Gluten (Weizen)\r\n" });
    expect(requests[1].query).toEqual({ audience: "allergens", format: "csv" });
  });

  test("the printable card: format html for the allergen card only (§ 12.7)", async () => {
    const { parsed, requests } = await run({ operation: "export", event_id: fest, meal_id: meal, audience: "allergens", format: "html" }, ownFest, "<html><body>Allergenkarte</body></html>");
    expect(requests[1].query).toEqual({ audience: "allergens", format: "html" });
    expect(parsed).toEqual({ filename: "allergenkarte.html", content_type: "text/html", html: "<html><body>Allergenkarte</body></html>" });
    expect(parse({ operation: "export", event_id: fest, meal_id: meal, audience: "kitchen", format: "html" }).success).toBe(false);
    const kitchen = await run({ operation: "export", event_id: fest, meal_id: meal, audience: "kitchen" }, ownFest, "Auswahl;Summe\r\n");
    expect(kitchen.requests[1].query).toEqual({ audience: "kitchen" });
  });
});

// GuestClubSelfRead of the service in stage B (§ 12.3, § 12.4, § 13.4).
const mineRow = {
  id: guestClub, event_id: fest, status: "accepted", club_name: "FEST-SIM Gastverein", invited_club_id: club, festival_title: "FEST-SIM 100 Jahre FF Beispiel", version: "g4", catalog_version: "c3",
  meals: [{
    id: meal, day_event_id: day, name: "Mittagessen", served_at: null, order_deadline_effective: null, order_deadline_passed: false,
    options: [
      { id: option, name: "Schweinebraten", kind: "regular", price_display: "12.50", allergen_state: "released", allergens: [gluten, milk], allergen_details: "Weizen", cross_contact_note: null, released_at: "2027-05-01T10:00:00+02:00", allergen_hint: null, allergen_notice: "Allergenangaben von FEST-SIM Metzgerei Huber, geprüft und freigegeben von der Festleitung am 01.05.2027.", allergen_version: "sha256:r1", verified_live: true },
      { id: option2, name: "Käsespätzle", kind: "vegetarian", price_display: null, allergen_state: "not_released", allergens: [], allergen_details: null, cross_contact_note: null, released_at: null, allergen_hint: "Allergenangaben noch nicht freigegeben – bitte bei der Festleitung erfragen", allergen_notice: null, allergen_version: "not_released", verified_live: false },
    ],
  }],
  meal_orders: [{ option_id: option, quantity: 4, meal_id: meal, meal_name: "Mittagessen", option_name: "Schweinebraten", kind: "regular", is_active: true, read_only: false, allergen_changed: true, allergen_hint: "Die Allergenangaben zu „Schweinebraten“ haben sich nach eurer Meldung geändert" }],
  allergen_notice: { text: "Allergenangaben von <Verein bzw. Caterer>, geprüft und freigegeben von der Festleitung am <Datum>.", text_version: "allergen-notice-2026-12-07b" },
};

describe("guest view and the guest club's report (§ 12.3-12.5, § 13.4)", () => {
  const order = { operation: "order", event_id: fest, guest_club_id: guestClub, version: "g4", catalog_version: "c3", meals: [{ meal_id: meal, items: [{ option_id: option, quantity: 4 }, { option_id: option2, quantity: 2 }] }] };
  const ORDER = `POST ${FEST}/guest-clubs/${guestClub}/meal-orders`;

  test("mine shows allergens, state, hint, notice and the version to confirm", async () => {
    const GC = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as const;
    const input = K8_ACTION_SCHEMAS[GC].input.parse({ club_id: club, operation: "mine", event_id: fest }) as Args[2];
    const { client } = fakeClient({ [`GET ${MINE}`]: [mineRow] });
    const answer = await executeK8Operation(GC, "mine", input, context, client);
    const parsed = K8_ACTION_SCHEMAS[GC].output.parse(answer) as any;
    const row = Array.isArray(parsed) ? parsed[0] : parsed;
    expect(row.meals[0].options[0]).toMatchObject({ allergen_state: "released", allergens: [gluten, milk], allergen_details: "Weizen", allergen_version: "sha256:r1", verified_live: true });
    expect(row.meals[0].options[1]).toMatchObject({ allergen_state: "not_released", allergen_hint: "Allergenangaben noch nicht freigegeben – bitte bei der Festleitung erfragen", allergen_version: "not_released" });
    expect(row.meal_orders[0]).toMatchObject({ allergen_changed: true });
    expect(row.allergen_notice).toEqual({ text: mineRow.allergen_notice.text, text_version: "allergen-notice-2026-12-07b" });
  });

  test("allergen_versions_seen goes to the service as the caller gave it; the action never fills it in", async () => {
    const seen = { [option]: "sha256:r1", [option2]: "not_released" };
    const { requests } = await run({ ...order, allergen_versions_seen: seen }, { [`GET ${MINE}`]: [mineRow], [ORDER]: mineRow });
    expect(requests[1].body.allergen_versions_seen).toEqual(seen);
    const without = await run(order, { [`GET ${MINE}`]: [mineRow], [ORDER]: mineRow });
    expect("allergen_versions_seen" in without.requests[1].body).toBe(false);
  });

  test("allergen_versions_seen: option ids as keys, values up to 80 characters, at most 240", () => {
    expect(parse({ ...order, allergen_versions_seen: { "kein-uuid": "x" } }).success).toBe(false);
    expect(parse({ ...order, allergen_versions_seen: { [option]: "x".repeat(81) } }).success).toBe(false);
    expect(parse({ ...order, allergen_versions_seen: { [option]: "" } }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 241 }, (_, i) => [`77777777-7777-4777-8777-${String(i).padStart(12, "0")}`, "x"]));
    expect(parse({ ...order, allergen_versions_seen: many }).success).toBe(false);
  });

  test("the report's preview counts the allergen states of the ordered dishes and the missing confirmations", async () => {
    const { preview: result } = await preview({ ...order, allergen_versions_seen: { [option]: "sha256:r1" } }, { [`GET ${MINE}`]: [mineRow] });
    expect(result.effects).toContainEqual({ type: "allergen_states", released: 1, not_released: 1, outdated: 0, not_linked: 0, missing_seen: 1, changed_seen: 0 });
    const stale = await preview({ ...order, allergen_versions_seen: { [option]: "sha256:r0", [option2]: "not_released" } }, { [`GET ${MINE}`]: [mineRow] });
    expect(stale.preview.effects).toContainEqual(expect.objectContaining({ type: "allergen_states", missing_seen: 0, changed_seen: 1 }));
    expect(stale.preview.safe_summary).toContain("seit dem Lesen geändert");
    expect(result.safe_summary!.length).toBeLessThanOrEqual(1_000);
    expect(result.safe_summary).toContain("Allergene");
  });

  test("the planner's lists carry allergen_changed", async () => {
    const orders = {
      catalog_version: "c3",
      guest_clubs: [{ guest_club_id: guestClub, name: "FEST-SIM Gastverein", status: "accepted", version: "g4", persons: 10, orders: mineRow.meal_orders, reports: [], allergen_changed: true }],
      own_groups: { version: "o1", groups: [{ id: item, label: "Musik", persons: 30, needs_tables: true, public_on_map: false, orders: [], allergen_changed: true }] },
    };
    const { parsed } = await run({ operation: "orders", event_id: fest }, { ...ownFest, [`GET ${FEST}/meals/orders`]: orders });
    expect(parsed.guest_clubs[0].allergen_changed).toBe(true);
    expect(parsed.guest_clubs[0].orders[0]).toMatchObject({ allergen_changed: true });
    expect(parsed.own_groups.groups[0].allergen_changed).toBe(true);
  });
});

describe("service sentences of stage B reach the caller; names stay behind", () => {
  function text(detail: string, code: "CONFLICT" | "VALIDATION_FAILED" = "CONFLICT") {
    const answer = publicToolError({ request_id: "req", scopes: ["event.write"] } as never, "https://example.invalid", createConnectorError({ code, message: "intern", detail, request_id: "req", retryable: false }), "write", ME);
    return (answer.content[0] as { text: string }).text;
  }
  for (const sentence of [
    "Dieses Gericht gibt es auf der Speisekarte des Vereins nicht",
    "Die Speisekarte ist gerade nicht erreichbar – bitte gleich noch einmal",
    "Bitte die Seite neu laden – Allergenangaben fehlen",
    "Die Allergenangaben haben sich geändert – bitte die Seite neu laden",
    "Bitte zuerst ein Gericht der Speisekarte verknüpfen",
    "Der Vorschlag hat sich geändert – bitte neu laden",
    "Jedes Allergen nur einmal",
    "Bei Gluten oder Schalenfrüchten bitte die genaue Art angeben (z. B. Weizen, Haselnuss)",
    "Bitte den Namen des Caterers angeben",
    "Bitte mindestens eine Mahlzeit wählen oder keine Angabe für alle",
    "Zu viele Portionen für ein Gericht – bitte Mengen prüfen",
    "Die Einkaufsliste lässt sich so nicht berechnen – bitte Mengen und Auswahl prüfen",
    "Für dieses Fest gibt es noch keine Einkaufsliste",
    "Position nicht gefunden",
    "Keine Speisekarte gefunden",
    "Auswahl nicht gefunden",
    "Die Änderung wurde abgelehnt",
  ]) {
    test(sentence, () => expect(text(sentence)).toContain(`Grund: ${sentence}`));
  }
  for (const code of ["superseded", "scope_changed", "quantity_too_large"]) {
    test(`code ${code}`, () => expect(text(code)).toContain(`Grund: ${code}`));
  }
  test("a free sentence of the supply-service stays behind", () => {
    expect(text("Festival shopping item not found: 4711")).not.toContain("4711");
  });
});
