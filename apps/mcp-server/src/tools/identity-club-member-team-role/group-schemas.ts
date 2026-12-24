import { z } from "zod";

import type { GroupActionId, K7ActionSchemaContract } from "./types.ts";

// Inputs are strict: who created a group or invited someone comes from the sign-in, never from the
// caller. Outputs are lenient: the answer is checked after the write, so an unexpected value must
// not make a saved change look unsaved.

const uuid = z.string().uuid();
const name = z.string().trim().min(1).max(160);
const description = z.string().trim().max(2_000).nullable();
const notEmpty = (value: Record<string, unknown>) => Object.values(value).some((entry) => entry !== undefined);

/** How many members one call may add to a distribution list; each is read in the club first. */
export const MAX_LIST_MEMBERS = 100;
const memberIds = z.array(uuid).min(1).max(MAX_LIST_MEMBERS)
  .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, "Jedes Mitglied nur einmal nennen.");

const club = z.object({ club_id: uuid }).strict();
const group = z.object({ club_id: uuid, group_id: uuid }).strict();
const groupMember = z.object({ club_id: uuid, group_id: uuid, member_id: uuid }).strict();
const contract = (input: z.ZodType, output: z.ZodType): K7ActionSchemaContract => ({ input, output });

const groupFields = {
  id: uuid,
  club_id: uuid,
  name: z.string(),
  description: z.string().nullable().optional(),
  group_type: z.string(),
  created_at: z.string().nullable().optional(),
};
const groupOutput = z.object(groupFields).strip();
const listedGroup = z.object({
  ...groupFields,
  my_status: z.enum(["member", "pending"]).nullable(),
  my_is_owner: z.boolean(),
  my_is_admin: z.boolean(),
}).strip();
const membership = z.object({
  member_id: uuid,
  status: z.enum(["member", "invited", "requested"]),
  is_owner: z.boolean(),
  is_admin: z.boolean(),
  since: z.string().nullable(),
}).strip();
const removed = z.object({ removed: z.literal(true), group_id: uuid, member_id: uuid.nullable() }).strict();
const count = z.number().int().nonnegative();
const page = {
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0),
};

export const GROUP_ACTION_SCHEMAS: Readonly<Record<GroupActionId, K7ActionSchemaContract>> = Object.freeze({
  "cai.member.48.group_list": contract(club, z.array(listedGroup)),
  "cai.member.49.group_show": contract(group, groupOutput),
  "cai.member.50.group_members": contract(
    z.object({ club_id: uuid, group_id: uuid, ...page }).strict(),
    z.object({ items: z.array(membership), total: count, limit: count, offset: count }).strip(),
  ),
  "cai.member.51.group_create": contract(
    z.object({
      club_id: uuid,
      group: z.object({ name, description: description.optional(), group_type: z.enum(["group", "distribution_list"]).default("group") }).strict(),
    }).strict(),
    groupOutput,
  ),
  "cai.member.52.group_update": contract(
    z.object({
      club_id: uuid,
      group_id: uuid,
      changes: z.object({ name, description }).strict().partial().refine(notEmpty, "Mindestens ein Feld ist erforderlich."),
    }).strict(),
    groupOutput,
  ),
  "cai.member.53.group_delete": contract(group, z.object({ deleted: z.literal(true), id: uuid }).strict()),
  "cai.member.54.group_invite": contract(groupMember, membership),
  "cai.member.55.group_invite_accept": contract(group, membership),
  "cai.member.56.group_invite_decline": contract(group, removed),
  "cai.member.57.group_leave": contract(group, removed),
  "cai.member.58.group_member_remove": contract(groupMember, removed),
  "cai.member.59.group_admin_grant": contract(groupMember, membership),
  "cai.member.60.group_admin_revoke": contract(groupMember, membership),
  "cai.member.61.distribution_list": contract(club, z.array(groupOutput)),
  "cai.member.62.distribution_add": contract(
    z.object({ club_id: uuid, group_id: uuid, member_ids: memberIds }).strict(),
    z.object({
      complete: z.boolean(), requested_count: count, added_count: count, added_ids: z.array(uuid), missing_ids: z.array(uuid),
      already_listed_ids: z.array(uuid),
    }).strip(),
  ),
  "cai.member.63.distribution_remove": contract(groupMember, removed),
});
