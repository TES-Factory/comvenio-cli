import { z } from "zod";

import type { InsightActionId, K7ActionSchemaContract } from "./types.ts";

// Evaluations of the members and the merge of a duplicate. Inputs are strict, outputs are lenient.

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).refine((value) => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}, "Das Datum gibt es nicht.");
const contract = (input: z.ZodType, output: z.ZodType): K7ActionSchemaContract => ({ input, output });
const count = z.number().int().nonnegative();
const buckets = z.array(z.object({ label: z.string(), count }).strip());

export const INSIGHT_ACTION_SCHEMAS: Readonly<Record<InsightActionId, K7ActionSchemaContract>> = Object.freeze({
  "cai.member.73.birthday_list": contract(
    z.object({ club_id: uuid, month: z.number().int().min(1).max(12).optional(), days_ahead: z.number().int().min(1).max(366).optional() }).strict()
      .refine((value) => value.month === undefined || value.days_ahead === undefined, "Entweder month oder days_ahead angeben."),
    z.object({
      items: z.array(z.object({ first_name: z.string().nullable(), last_name: z.string().nullable(), birth_day: z.number(), birth_month: z.number() }).strip()),
      complete: z.boolean(),
    }).strip(),
  ),
  "cai.member.74.member_statistics": contract(
    z.object({ club_id: uuid, department_id: uuid.optional(), scope: z.enum(["active", "history", "all"]).default("active") }).strict(),
    z.object({
      total_members: count,
      average_age: z.number().nullable().optional(),
      linked_count: count,
      unlinked_count: count,
      linked_percent: z.number().optional(),
      created_growth_monthly: buckets.optional(),
      created_growth_yearly: buckets.optional(),
      joined_growth_monthly: buckets.optional(),
      joined_growth_yearly: buckets.optional(),
      user_growth_monthly: buckets.optional(),
      user_growth_yearly: buckets.optional(),
      age_distribution: z.array(z.object({ label: z.string(), min: z.number(), max: z.number(), count }).strip()).optional(),
      department_distribution: z.array(z.object({ department_id: z.string(), name: z.string(), count }).strip()).optional(),
      birthday_counts_by_month: buckets.optional(),
      anniversary_counts_by_month: buckets.optional(),
      members_without_birthdate: count.optional(),
    }).strip(),
  ),
  "cai.member.75.duplicate_candidates": contract(
    z.object({
      club_id: uuid,
      first_name: z.string().trim().min(1).max(160),
      last_name: z.string().trim().min(1).max(160),
      email: z.string().email().max(320).optional(),
      birthdate: day.optional(),
    }).strict(),
    z.array(z.object({
      member_id: uuid,
      first_name: z.string().nullable(),
      last_name: z.string().nullable(),
      email: z.string().nullable(),
      birthdate: z.string().nullable(),
      confidence: z.string().nullable(),
      matched_by: z.string().nullable(),
    }).strip()),
  ),
  "cai.member.76.duplicate_merge": contract(
    z.object({ club_id: uuid, duplicate_member_id: uuid, keep_member_id: uuid }).strict()
      .refine((value) => value.duplicate_member_id.toLowerCase() !== value.keep_member_id.toLowerCase(), "Zwei verschiedene Einträge angeben."),
    z.object({
      status: z.enum(["started", "unconfirmed"]), duplicate_member_id: uuid, keep_member_id: uuid, next_step: z.string(),
    }).strip(),
  ),
});
