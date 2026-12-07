import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";

import type { CapabilitySnapshot } from "@comvenio/auth";

import { K11_ACTION_DEFINITIONS } from "../src/tools/supply-menu-shopping/definitions.ts";
import { executeK11Operation } from "../src/tools/supply-menu-shopping/handlers.ts";
import { buildK11Preview } from "../src/tools/supply-menu-shopping/preview.ts";
import { K11_ACTION_SCHEMAS } from "../src/tools/supply-menu-shopping/schemas.ts";
import { createK11ToolSets } from "../src/tools/supply-menu-shopping/tool-sets.ts";

// G4 (DEV-Gegenprobe Festbedarf Stufe B): link a recipe to an existing menu item afterwards. The
// supply-service has the routes (/menu/menu-items/{menu_item_id}/recipes, used by the web-page's
// MenuItemRecipeManager); the CLI had no action for them.
const ACTION = "cai.menu.11.item_recipes" as const;
const clubId = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const itemId = "33333333-3333-4333-8333-333333333333";
const recipeId = "44444444-4444-4444-8444-444444444444";
const linkId = "66666666-6666-4666-8666-666666666666";
const context = { request_id: "55555555-5555-4555-8555-555555555555", club_id: clubId } as unknown as RequestContext;

const ITEM = `/menu/items/${itemId}`;
const LINKS = `/menu/menu-items/${itemId}/recipes`;
const recipe = (club = clubId) => ({
  id: recipeId, club_id: club, name: "Schweinebraten", yield_portions: "10.00", yield_confirmed: true, selling_price: "14.50",
  recipe_ingredients: [{ ingredient_id: "77777777-7777-4777-8777-777777777777", quantity: "1.5", unit: "kg", ingredient: { name: "Schweinehals", cost_per_unit: "9.00", supplier: "Metzgerei" } }],
});
const link = (club = clubId) => ({ id: linkId, menu_item_id: itemId, recipe_id: recipeId, role: "main", sort_order: 0, is_active: true, created_at: "2026-12-07T10:00:00Z", recipe: recipe(club) });

function fake(answers: Record<string, JsonValue | Error>): { client: ComvenioApiClient; calls: ComvenioApiRequest[] } {
  const calls: ComvenioApiRequest[] = [];
  return {
    calls,
    client: {
      timeout_ms: 15_000,
      async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
        calls.push(request);
        const answer = answers[`${request.method} ${request.path}`];
        if (answer === undefined) throw new Error(`unexpected ${request.method} ${request.path}`);
        if (answer instanceof Error) throw answer;
        return answer as T;
      },
    },
  };
}
const ownItem = { [`GET ${ITEM}`]: { id: itemId, club_id: clubId, name: "Schweinebraten mit Knödel", recipe_id: null, recipe_links: [] } };
const legacyId = "77777777-7777-4777-8777-777777777771";

describe("cai.menu.11.item_recipes: recipe links of a menu item (G4)", () => {
  test("definition: list a read, add a write, remove a confirmed write; each reads the item first", () => {
    const ops = K11_ACTION_DEFINITIONS[ACTION].operations;
    expect(Object.keys(ops).sort()).toEqual(["add", "list", "remove"]);
    expect(ops.list!.risk_class).toBe("read");
    expect(ops.add!.risk_class).toBe("reversible_write");
    expect(ops.remove!.risk_class).toBe("critical_write");
    expect(ops.add!.permission_policy.any_of).toEqual(["manage_club_settings", "manage_menus"]);
    expect(ops.add!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET /menu/items/{menu_item_id} preflight", "POST /menu/menu-items/{menu_item_id}/recipes mutation",
    ]);
    expect(ops.remove!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`)).toEqual([
      "GET /menu/items/{menu_item_id}", "DELETE /menu/menu-items/{menu_item_id}/recipes/{recipe_id}",
    ]);
  });

  test("input: role from the service's list, sort order bounded, nothing else", () => {
    const input = K11_ACTION_SCHEMAS[ACTION].input;
    expect(input.parse({ club_id: clubId, operation: "add", menu_item_id: itemId, recipe_id: recipeId })).toMatchObject({ role: "main", sort_order: 0 });
    expect(input.safeParse({ club_id: clubId, operation: "add", menu_item_id: itemId, recipe_id: recipeId, role: "sauce", sort_order: 2 }).success).toBe(true);
    expect(input.safeParse({ club_id: clubId, operation: "add", menu_item_id: itemId, recipe_id: recipeId, role: "dessert" }).success).toBe(false);
    expect(input.safeParse({ club_id: clubId, operation: "add", menu_item_id: itemId, recipe_id: recipeId, sort_order: -1 }).success).toBe(false);
    expect(input.safeParse({ club_id: clubId, operation: "add", menu_item_id: itemId, recipe_id: recipeId, quantity: 3 }).success).toBe(false);
    expect(input.safeParse({ club_id: clubId, operation: "remove", menu_item_id: itemId }).success).toBe(false);
  });

  test("add reads the item in the selected club, then links; the answer names the recipe without its ingredients", async () => {
    const { client, calls } = fake({ ...ownItem, [`POST ${LINKS}`]: link() });
    const answer = await executeK11Operation(ACTION, "add", { club_id: clubId, operation: "add", menu_item_id: itemId, recipe_id: recipeId, role: "main", sort_order: 0 }, context, client);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${ITEM}`, `POST ${LINKS}`]);
    expect(calls[1]!.body).toEqual({ recipe_id: recipeId, role: "main", sort_order: 0 });
    expect(answer).toEqual({
      id: linkId, menu_item_id: itemId, recipe_id: recipeId, role: "main", sort_order: 0, is_active: true, created_at: "2026-12-07T10:00:00Z",
      recipe: { id: recipeId, name: "Schweinebraten", yield_portions: "10.00", yield_confirmed: true },
    });
    expect(JSON.stringify(answer)).not.toContain("Metzgerei");
    expect(K11_ACTION_SCHEMAS[ACTION].output.safeParse(answer).success).toBe(true);
  });

  test("a menu item of another club is refused before anything is written", async () => {
    const { client, calls } = fake({ [`GET ${ITEM}`]: { id: itemId, club_id: otherClub, name: "fremd" }, [`POST ${LINKS}`]: link() });
    const error = await executeK11Operation(ACTION, "add", { club_id: clubId, operation: "add", menu_item_id: itemId, recipe_id: recipeId, role: "main", sort_order: 0 }, context, client).then(() => null, (e) => e);
    expect(error).toMatchObject({ code: "TENANT_MISMATCH" });
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  });

  test("list passes the active links; a recipe of another club in an answer is refused", async () => {
    const { client } = fake({ ...ownItem, [`GET ${LINKS}`]: [link()] });
    const answer = await executeK11Operation(ACTION, "list", { club_id: clubId, operation: "list", menu_item_id: itemId }, context, client);
    expect(answer).toEqual({ menu_item_id: itemId, links: [expect.objectContaining({ recipe_id: recipeId, role: "main", recipe: { id: recipeId, name: "Schweinebraten", yield_portions: "10.00", yield_confirmed: true } })] });
    expect(K11_ACTION_SCHEMAS[ACTION].output.safeParse(answer).success).toBe(true);
    const foreign = fake({ ...ownItem, [`GET ${LINKS}`]: [link(otherClub)] });
    const error = await executeK11Operation(ACTION, "list", { club_id: clubId, operation: "list", menu_item_id: itemId }, context, foreign.client).then(() => null, (e) => e);
    expect(error).toMatchObject({ code: "TENANT_MISMATCH" });
  });

  test("remove unlinks after the item check and says what went", async () => {
    const { client, calls } = fake({ ...ownItem, [`DELETE ${LINKS}/${recipeId}`]: null });
    const answer = await executeK11Operation(ACTION, "remove", { club_id: clubId, operation: "remove", menu_item_id: itemId, recipe_id: recipeId }, context, client);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${ITEM}`, `DELETE ${LINKS}/${recipeId}`]);
    expect(answer).toEqual({ removed: true, menu_item_id: itemId, recipe_id: recipeId });
    expect(K11_ACTION_SCHEMAS[ACTION].output.safeParse(answer).success).toBe(true);
  });

  test("the remove preview names the recipe and that the link can be set again", async () => {
    const { client } = fake({ [`GET /recipe/club/${clubId}/recipes/${recipeId}`]: recipe() });
    const definition = K11_ACTION_DEFINITIONS[ACTION];
    const preview = await buildK11Preview(definition, definition.operations.remove!, { club_id: clubId, operation: "remove", menu_item_id: itemId, recipe_id: recipeId }, context, client);
    expect(preview.subject).toBe("Schweinebraten");
    expect(preview.effects).toContainEqual({ type: "destructive_change", recoverable: true });
  });

  // codex round (DEV-Gegenprobe Stufe B): G4-1, G4-3, G4-4, G4-5, G4-7.
  test("G4-1: remove through the tool set answers the confirmation first, then unlinks", async () => {
    const { client, calls } = fake({ ...ownItem, [`GET /recipe/club/${clubId}/recipes/${recipeId}`]: recipe(), [`DELETE ${LINKS}/${recipeId}`]: null });
    const sets = createK11ToolSets({ client, write_safety: { async execute(_request, mutation) { return mutation(); } } });
    const full = {
      request_id: "55555555-5555-4555-8555-555555555555", surface: "mcp", provider: "anthropic", subject_id: "12121212-1212-4212-8212-121212121212",
      oauth_grant_id: "13131313-1313-4313-8313-131313131313", club_id: clubId, department_id: null, scopes: ["supply.read", "supply.write"],
      capability_version: "E".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
    } as unknown as RequestContext;
    const snapshot = {
      subject_id: "12121212-1212-4212-8212-121212121212", member_id: "14141414-1414-4414-8414-141414141414", club_id: clubId, department_ids: [],
      permissions: { manage_menus: true }, sources: [], capability_version: "E".repeat(43), generated_at: "2026-12-07T12:00:00.000Z",
      observed_at: "2026-12-07T12:00:00.000Z", expires_at: "2099-12-07T12:05:00.000Z",
    } as unknown as CapabilitySnapshot;
    const input = { club_id: clubId, operation: "remove", menu_item_id: itemId, recipe_id: recipeId };
    const first = await sets.menu.execute({ action_id: ACTION, input, context: full, capability_snapshot: snapshot });
    expect(first.status).toBe("confirmation_required");
    const preview = (first.result as any).preview;
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    const second = await sets.menu.execute({ action_id: ACTION, input: { ...input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } }, context: full, capability_snapshot: snapshot });
    expect(second).toMatchObject({ status: "completed", result: { removed: true, recipe_id: recipeId } });
  });

  test("G4-3: the first extra link of an item with only the old recipe_id takes that recipe over as main first", async () => {
    const sauce = "45454545-4545-4545-8545-454545454545";
    const { client, calls } = fake({
      [`GET ${ITEM}`]: { id: itemId, club_id: clubId, name: "Braten", recipe_id: legacyId, recipe_links: [] },
      [`POST ${LINKS}`]: link(),
    });
    await executeK11Operation(ACTION, "add", { club_id: clubId, operation: "add", menu_item_id: itemId, recipe_id: sauce, role: "sauce", sort_order: 1 }, context, client);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${ITEM}`, `POST ${LINKS}`, `POST ${LINKS}`]);
    expect(calls[1]!.body).toEqual({ recipe_id: legacyId, role: "main", sort_order: 0 });
    expect(calls[2]!.body).toEqual({ recipe_id: sauce, role: "sauce", sort_order: 1 });
    // Linking the old recipe itself needs no takeover.
    const same = fake({ [`GET ${ITEM}`]: { id: itemId, club_id: clubId, name: "Braten", recipe_id: recipeId, recipe_links: [] }, [`POST ${LINKS}`]: link() });
    await executeK11Operation(ACTION, "add", { club_id: clubId, operation: "add", menu_item_id: itemId, recipe_id: recipeId, role: "main", sort_order: 0 }, context, same.client);
    expect(same.calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  test("G4-4: a recipe already linked is answered with its link, not linked twice", async () => {
    const { client, calls } = fake({ [`GET ${ITEM}`]: { id: itemId, club_id: clubId, name: "Braten", recipe_id: null, recipe_links: [link()] } });
    const answer = await executeK11Operation(ACTION, "add", { club_id: clubId, operation: "add", menu_item_id: itemId, recipe_id: recipeId, role: "main", sort_order: 0 }, context, client);
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
    expect(answer).toMatchObject({ id: linkId, recipe_id: recipeId, already_linked: true });
    expect(K11_ACTION_SCHEMAS[ACTION].output.safeParse(answer).success).toBe(true);
  });

  test("G4-5: an item read without its club or with another id is no proof", async () => {
    for (const item of [{ id: itemId, name: "Braten" }, { id: recipeId, club_id: clubId, name: "Braten" }] as JsonValue[]) {
      const { client, calls } = fake({ [`GET ${ITEM}`]: item, [`POST ${LINKS}`]: link() });
      const error = await executeK11Operation(ACTION, "add", { club_id: clubId, operation: "add", menu_item_id: itemId, recipe_id: recipeId, role: "main", sort_order: 0 }, context, client).then(() => null, (e) => e);
      expect(error).toMatchObject({ code: "TENANT_MISMATCH" });
      expect(calls.map((c) => c.method)).toEqual(["GET"]);
    }
  });

  test("G4-7: more links than the answer holds are marked, not dropped silently", async () => {
    const many = Array.from({ length: 101 }, () => link());
    const { client } = fake({ ...ownItem, [`GET ${LINKS}`]: many });
    const answer = await executeK11Operation(ACTION, "list", { club_id: clubId, operation: "list", menu_item_id: itemId }, context, client) as any;
    expect(answer.links).toHaveLength(100);
    expect(answer.links_truncated).toBe(true);
    expect(K11_ACTION_SCHEMAS[ACTION].output.safeParse(answer).success).toBe(true);
  });
});
