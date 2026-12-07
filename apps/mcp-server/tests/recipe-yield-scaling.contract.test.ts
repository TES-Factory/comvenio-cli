// Finding F18 of the codex round on catering supply stage B (event-festival-catering-supply v1
// § 3, § 12.19): an ingredient quantity belongs to the whole recipe, which yields yield_portions
// portions. The recipe view scaled it by the requested portions alone (2 kg for four portions
// showed 4 kg for two); it now uses quantity × portions / yield_portions, one for older services.
import { describe, expect, test } from "bun:test";

import { scaleRecipeQuantities, yieldPortions } from "../src/tools/supply-menu-shopping/calculation.ts";
import { K11_ACTION_SCHEMAS } from "../src/tools/supply-menu-shopping/schemas.ts";

const flour = "11111111-1111-4111-8111-111111111111";
const recipe = (yieldValue?: unknown) => ({
  id: "22222222-2222-4222-8222-222222222222",
  name: "Schweinebraten",
  total_ingredient_cost: "12.50",
  ...(yieldValue === undefined ? {} : { yield_portions: yieldValue }),
  recipe_ingredients: [
    { ingredient_id: flour, quantity: 2, unit: "kg", ingredient: { id: flour, name: "Schweinehals" } },
    { ingredient_id: null, quantity: null, unit: null, ingredient: { id: "33333333-3333-4333-8333-333333333333", name: "Salz" } },
  ],
});
const scaled = (value: unknown, portions: number) => scaleRecipeQuantities(value as never, portions) as any;

describe("recipe view: quantities per portion with the recipe's yield (F18)", () => {
  test("2 kg for four portions are 1 kg for two", () => {
    const result = scaled(recipe(4), 2);
    expect(result.scaled_ingredients[0]).toMatchObject({ quantity: 1, unit: "kg", quantity_state: "KNOWN" });
    expect(result.yield_portions_used).toBe(4);
    expect(result.requested_portions).toBe(2);
  });

  test("the service's Decimal arrives as a string", () => {
    expect(scaled(recipe("8.00"), 12).scaled_ingredients[0].quantity).toBe(3);
  });

  test("without yield_portions (older service) one portion as before", () => {
    const result = scaled(recipe(), 3);
    expect(result.scaled_ingredients[0].quantity).toBe(6);
    expect(result.yield_portions_used).toBe(1);
  });

  test("a value outside 0.01 to 10,000 or not a number counts as one portion", () => {
    for (const value of [0, -2, 20_000, "abc", null, ""]) expect(yieldPortions(value as never)).toBe(1);
    expect(yieldPortions(0.5)).toBe(0.5);
    expect(scaled(recipe(0.5), 1).scaled_ingredients[0].quantity).toBe(4);
  });

  test("the division leaves no float rest; a missing quantity stays missing", () => {
    const result = scaled({ ...recipe(3), recipe_ingredients: [{ ingredient_id: flour, quantity: 0.1, unit: "kg" }, ...recipe().recipe_ingredients.slice(1)] }, 1);
    expect(result.scaled_ingredients[0].quantity).toBe(0.03333333333);
    expect(result.scaled_ingredients[1]).toMatchObject({ quantity: null, quantity_state: "MISSING" });
  });

  test("a tiny valid quantity does not round to zero (0.001 kg for 10,000 portions)", () => {
    const result = scaled({ ...recipe(10_000), recipe_ingredients: [{ ingredient_id: flour, quantity: 0.001, unit: "kg" }] }, 1);
    expect(result.scaled_ingredients[0].quantity).toBe(1e-7);
  });

  test("an ingredient of another club (old import) shows neither name nor data (codex finding 2)", () => {
    const club = "44444444-4444-4444-8444-444444444444";
    const foreign = { ingredient_id: flour, quantity: 1, unit: "kg", ingredient: { id: flour, name: "Geheimzutat Verein B", club_id: "55555555-5555-4555-8555-555555555555", cost_per_unit: "9.99", supplier: "Lieferant B" } };
    const own = { ingredient_id: flour, quantity: 2, unit: "kg", ingredient: { id: flour, name: "Mehl", club_id: club } };
    const result = scaleRecipeQuantities({ ...recipe(2), recipe_ingredients: [foreign, own] } as never, 2, undefined, club) as any;
    expect(JSON.stringify(result)).not.toContain("Verein B");
    expect(result.recipe_ingredients).toEqual([own]);
    expect(result.scaled_ingredients).toEqual([
      { ingredient_id: null, name: null, quantity: null, unit: null, quantity_state: "FOREIGN" },
      { ingredient_id: flour, name: "Mehl", quantity: 2, unit: "kg", quantity_state: "KNOWN" },
    ]);
  });
});

describe("recipe show after the supply-service withholds foreign ingredients (G5)", () => {
  test("a row flagged foreign_ingredient (ingredient withheld) counts as foreign, not as a known quantity", () => {
    const club = "44444444-4444-4444-8444-444444444444";
    const withheld = { ingredient_id: "66666666-6666-4666-8666-666666666666", quantity: 1, unit: "kg", ingredient: null, foreign_ingredient: true };
    const own = { ingredient_id: flour, quantity: 2, unit: "kg", ingredient: { id: flour, name: "Mehl", club_id: club }, foreign_ingredient: false };
    const result = scaleRecipeQuantities({ ...recipe(2), recipe_ingredients: [withheld, own] } as never, 2, undefined, club) as any;
    expect(JSON.stringify(result)).not.toContain("66666666-6666-4666-8666-666666666666");
    expect(result.recipe_ingredients).toEqual([own]);
    expect(result.scaled_ingredients).toEqual([
      { ingredient_id: null, name: null, quantity: null, unit: null, quantity_state: "FOREIGN" },
      { ingredient_id: flour, name: "Mehl", quantity: 2, unit: "kg", quantity_state: "KNOWN" },
    ]);
  });
});

describe("recipe update: the yield is kept by the CLI (contract § 8, § 12.19)", () => {
  const update = (changes: Record<string, unknown>) => K11_ACTION_SCHEMAS["cai.recipe.05.update"].input.safeParse({ club_id: flour, recipe_id: flour, changes });
  test("0.01 to 10,000 with two decimals", () => {
    expect(update({ yield_portions: 8 }).success).toBe(true);
    expect(update({ yield_portions: 0.5 }).success).toBe(true);
    expect(update({ yield_portions: 0 }).success).toBe(false);
    expect(update({ yield_portions: 10_000.01 }).success).toBe(false);
    expect(update({ yield_portions: 2.125 }).success).toBe(false);
    expect(update({ yield_portions: null }).success).toBe(false);
  });
});
