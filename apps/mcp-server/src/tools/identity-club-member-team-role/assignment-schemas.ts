import { z } from "zod";

import type { AssignmentActionId, K7ActionSchemaContract } from "./types.ts";

// Inputs are strict: who assigned a position comes from the sign-in, never from the caller.
// Outputs are lenient: the answer is checked after the write, so an unexpected value must not make
// a saved change look unsaved.

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).refine((value) => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}, "Das Datum gibt es nicht.");
const notes = z.string().trim().max(2_000).nullable();
const contract = (input: z.ZodType, output: z.ZodType): K7ActionSchemaContract => ({ input, output });
const assignment = z.object({ club_id: uuid, assignment_id: uuid }).strict();
const count = z.number().int().nonnegative();
const page = {
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0),
};
const paged = (entry: z.ZodType) => z.object({ items: z.array(entry), total: count, limit: count, offset: count }).strip();

const termOutput = z.object({
  id: uuid,
  member_id: uuid,
  position_id: uuid,
  start_date: z.string().nullable(),
  end_date: z.string().nullable(),
  status: z.enum(["active", "planned", "ended"]),
  notes: z.string().nullable(),
}).strip();
const departmentOutput = z.object({ id: uuid, member_id: uuid, department_id: uuid, is_default: z.boolean(), created_at: z.string().nullable() }).strip();
const departmentMember = z.object({
  member_id: uuid,
  display_name: z.string(),
  status_label: z.string().nullable(),
  department_labels: z.array(z.string()),
  email_masked: z.string().nullable(),
  phone_masked: z.string().nullable(),
}).strip();

export const ASSIGNMENT_ACTION_SCHEMAS: Readonly<Record<AssignmentActionId, K7ActionSchemaContract>> = Object.freeze({
  "cai.member.64.position_assignment_list": contract(
    z.object({ club_id: uuid, member_id: uuid.optional(), position_id: uuid.optional(), include_inactive: z.boolean().default(false), ...page }).strict()
      .refine((value) => value.member_id === undefined || value.position_id === undefined, "Entweder member_id oder position_id angeben."),
    paged(termOutput),
  ),
  "cai.member.65.position_assign": contract(
    z.object({ club_id: uuid, member_id: uuid, position_id: uuid, start_date: day, end_date: day.optional(), notes: notes.optional() }).strict()
      .refine((value) => value.end_date === undefined || value.end_date >= value.start_date, "end_date darf nicht vor start_date liegen."),
    termOutput,
  ),
  "cai.member.66.position_assignment_update": contract(
    z.object({
      club_id: uuid,
      assignment_id: uuid,
      changes: z.object({ end_date: day.nullable(), notes }).strict().partial()
        .refine((value) => Object.values(value).some((entry) => entry !== undefined), "Mindestens ein Feld ist erforderlich."),
    }).strict(),
    termOutput,
  ),
  "cai.member.67.position_assignment_end": contract(z.object({ club_id: uuid, assignment_id: uuid, end_date: day.optional() }).strict(), termOutput),
  "cai.member.68.position_assignment_delete": contract(assignment, z.object({ deleted: z.literal(true), id: uuid }).strict()),
  "cai.member.69.department_assignment_list": contract(z.object({ club_id: uuid, member_id: uuid }).strict(), z.array(departmentOutput)),
  "cai.member.70.department_assign": contract(z.object({ club_id: uuid, member_id: uuid, department_id: uuid }).strict(), departmentOutput),
  "cai.member.71.department_unassign": contract(
    assignment,
    z.object({ complete: z.boolean(), id: uuid, member_id: uuid, department_id: uuid, still_assigned: z.boolean().nullable() }).strip(),
  ),
  "cai.member.72.department_members": contract(z.object({ club_id: uuid, department_id: uuid, ...page }).strict(), paged(departmentMember)),
});
