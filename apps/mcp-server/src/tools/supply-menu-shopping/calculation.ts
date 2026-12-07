import { createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

type JsonObject = { [key: string]: JsonValue };

function record(value: JsonValue): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function number(value: JsonValue | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/**
 * Portions one recipe yields (supply-service yield_portions, 0.01 to 10,000). An older service
 * without the field, or a value out of range, counts as one portion as before.
 */
export function yieldPortions(value: JsonValue | undefined): number {
  const parsed = number(value);
  return parsed !== null && parsed >= 0.01 && parsed <= 10_000 ? parsed : 1;
}

/** Ten significant digits hide the float rest of the division and keep tiny quantities (0.001 / 10,000). */
const rounded = (value: number) => Number(value.toPrecision(10));

/**
 * An ingredient of another club (old recipe imports took the source's ingredient_id, contract
 * § 12.10): neither its name nor its prices leave the service through this view (codex CLI
 * stage B, finding 2). Only a nested ingredient that names another club counts as foreign.
 */
function foreignIngredient(entry: JsonValue, clubId: string | undefined): boolean {
  // The supply-service withholds such an ingredient itself and flags the row (G5).
  if (record(entry).foreign_ingredient === true) return true;
  const owner = record(record(entry).ingredient ?? null).club_id;
  return clubId !== undefined && typeof owner === "string" && owner.toLowerCase() !== clubId.toLowerCase();
}

// The quantity of an ingredient belongs to the whole recipe, which yields yield_portions
// portions: per requested portion it is quantity / yield_portions (finding F18 of the codex
// round on catering supply stage B; 2 kg for four portions are 1 kg for two, not 4 kg).
export function scaleRecipeQuantities(recipeValue: JsonValue, portions: number, context?: RequestContext, clubId?: string): JsonValue {
  if (!Number.isInteger(portions) || portions < 1 || portions > 500) {
    if (context) throw createConnectorError({ code: "VALIDATION_FAILED", message: "Die Portionenzahl muss zwischen 1 und 500 liegen.", request_id: context.request_id, retryable: false });
    throw new Error("Ungültige Portionenzahl.");
  }
  const recipe = record(recipeValue);
  const ingredients = Array.isArray(recipe.recipe_ingredients) ? recipe.recipe_ingredients : [];
  const yields = yieldPortions(recipe.yield_portions);
  return {
    ...recipe,
    recipe_ingredients: ingredients.filter((entry) => !foreignIngredient(entry, clubId)),
    requested_portions: portions,
    yield_portions_used: yields,
    scaled_ingredients: ingredients.map((entry) => {
      if (foreignIngredient(entry, clubId)) return { ingredient_id: null, name: null, quantity: null, unit: null, quantity_state: "FOREIGN" };
      const relation = record(entry);
      const baseQuantity = number(relation.quantity);
      return {
        ingredient_id: relation.ingredient_id ?? record(relation.ingredient ?? {}).id ?? null,
        name: record(relation.ingredient ?? {}).name ?? null,
        quantity: baseQuantity === null ? null : rounded((baseQuantity * portions) / yields),
        unit: relation.unit ?? null,
        quantity_state: baseQuantity === null ? "MISSING" : "KNOWN",
      };
    }),
    cost_state: recipe.total_ingredient_cost === null || recipe.total_ingredient_cost === undefined ? "UNKNOWN" : "KNOWN",
  };
}
