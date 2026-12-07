// Finding F18 of the codex round on catering supply stage B (event-festival-catering-supply v1
// § 3, § 12.19): an ingredient quantity belongs to the whole recipe, which yields yield_portions
// portions. The recipe view scaled it by the requested portions alone (2 kg for four portions
// showed 4 kg for two); it now uses quantity × portions / yield_portions, one for older services.
import { describe, expect, test } from "bun:test";

import { scaleRecipeQuantities, yieldPortions } from "../src/tools/supply-menu-shopping/calculation.ts";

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
    expect(result.scaled_ingredients[0].quantity).toBe(0.033333);
    expect(result.scaled_ingredients[1]).toMatchObject({ quantity: null, quantity_state: "MISSING" });
  });
});
