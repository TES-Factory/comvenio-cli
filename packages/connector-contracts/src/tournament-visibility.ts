import { z } from "zod";

export const visibilityField = z.enum([
  "reveal_run", "step", "results_hidden", "reveal_mode", "results_state", "revealed_at", "reveal_step", "reveal_steps", "cache_generation",
]);
const invalid = z.union([
  z.object({ detail: z.literal("tournament_invalid"), t2_reason: visibilityField }),
  z.object({ detail: z.literal("results_hidden_knockout") }),
]);
const conflict = z.union([
  z.object({ detail: z.enum(["results_visibility_disabled", "results_visibility_locked", "reveal_run_changed",
    "reveal_not_allowed", "engagement_off", "request_key_reused"]) }),
  z.object({ detail: z.literal("reveal_step_conflict"), reveal_step: z.int().nonnegative(), reveal_steps: z.int().positive() }),
]);
export type VisibilityRefusal = z.infer<typeof invalid> | z.infer<typeof conflict>;

export function publicVisibilityRefusal(code: string | number, value: unknown): VisibilityRefusal | undefined {
  if (code === 422 || code === "VALIDATION_FAILED") return invalid.safeParse(value).data;
  if (code === 409 || code === "CONFLICT") return conflict.safeParse(value).data;
}
