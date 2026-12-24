import { z } from "zod";

// The same closed sports vocabulary applies to live scores and the current score on conflict.
export const livePair = { run: z.int().positive(), version: z.int().nonnegative() };
const point = z.int().min(0).max(250);
const goal = z.int().min(0).max(99);
export const liveSet = z.object({
  home: point, away: point, tiebreak: z.array(point).length(2).nullish(), match_tiebreak: z.boolean().optional(),
});
export const liveGoals = z.object({ home: goal, away: goal });
export const livePeriod = z.enum(["first_half", "half_time", "second_half", "extra_time", "penalties", "full_time"]);
export const liveMinute = z.int().min(0).max(150).nullish();
export const liveScoreFields = {
  sets: z.array(liveSet).min(1).max(5), regular: liveGoals, period: livePeriod,
  extra_time: liveGoals.nullish(), penalties: liveGoals.nullish(), minute: liveMinute,
};
const { sets, ...football } = liveScoreFields;
const active = { run: livePair.run, version: z.int().positive() };
export const activeLiveScore = z.union([z.object({ ...active, sets }), z.object({ ...active, ...football })]);
const current = z.union([activeLiveScore, z.object({ run: livePair.run, version: z.literal(0) })]);

export const liveRefusal = z.union([
  z.object({ detail: z.literal("live_version_conflict"), current }),
  z.object({
    detail: z.literal("live_invalid"),
    t2_reason: z.enum(["period", "minute", "goals_step", "sets", "set_1", "set_2", "set_3", "set_4", "set_5", "version", "run", "confirm"]),
    t2_reason_detail: z.literal("goals_in_half_time").optional(),
  }),
]);
export type LiveRefusal = z.infer<typeof liveRefusal>;

/** The key of the sentence in PUBLIC_REASON_SENTENCES: what is wrong with the live score, not only that it is. */
export const liveReason = (refusal: LiveRefusal): string =>
  refusal.detail === "live_invalid" ? refusal.t2_reason_detail ?? `live_${refusal.t2_reason}` : refusal.detail;

export function publicLiveRefusal(code: string | number, value: unknown): LiveRefusal | undefined {
  const parsed = liveRefusal.safeParse(value);
  if (!parsed.success) return;
  const reason = parsed.data;
  if (reason.detail === "live_version_conflict") return code === 409 || code === "CONFLICT" ? reason : undefined;
  if (reason.t2_reason_detail && reason.t2_reason !== "period") return;
  return code === 422 || code === "VALIDATION_FAILED" ? reason : undefined;
}
