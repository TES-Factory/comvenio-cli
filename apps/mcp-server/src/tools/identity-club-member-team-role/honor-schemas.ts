import { z } from "zod";

import type { HonorActionId, K7ActionSchemaContract } from "./types.ts";

// Inputs are strict: who created or awarded an honor comes from the sign-in, never from the caller,
// and a field the club cannot set is refused instead of dropped. Outputs are lenient: the answer is
// checked after the write, so an unexpected value must not make a saved change look unsaved.

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).refine((value) => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}, "Das Datum gibt es nicht.");
const instant = z.string().datetime({ offset: true });
const name = z.string().trim().min(1).max(160);
const longText = z.string().trim().max(2_000).nullable();
const years = z.number().int().min(1).max(200);
const sortOrder = z.number().int().min(0).max(10_000);

/** How many honors one call may touch; a planning may bring more, see the handlers. */
export const MAX_HONOR_IDS = 200;
const honorIds = z.array(uuid).min(1).max(MAX_HONOR_IDS)
  .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, "Jede Ehrung nur einmal nennen.");

const honorType = z.enum(["MEMBERSHIP_ANNIVERSARY", "BIRTHDAY", "CUSTOM"]);
const awardMode = z.enum(["AUTOMATIC", "MANUAL"]);
const certificateMode = z.enum(["NONE", "TEMPLATE_AI"]);
const notEmpty = (value: Record<string, unknown>) => Object.values(value).some((entry) => entry !== undefined);
const NOT_EMPTY = "Mindestens ein Feld ist erforderlich.";

const one = (field: string) => z.object({ club_id: uuid, [field]: uuid }).strict();
const club = z.object({ club_id: uuid }).strict();
const contract = (input: z.ZodType, output: z.ZodType): K7ActionSchemaContract => ({ input, output });

// ── Chains and rules ─────────────────────────────────────────────────────────

const signatureSlot = z.object({ position_id: uuid, label: name, slot_order: z.number().int().min(0).max(100).optional() }).strict();
const chainFields = z.object({
  name,
  description: longText.optional(),
  honor_type: honorType,
  department_id: uuid.nullable().optional(),
  interval_years: years.nullable().optional(),
  start_from_years: z.number().int().min(0).max(200).nullable().optional(),
  default_title_pattern: name.nullable().optional(),
  auto_cascade_lower: z.boolean().optional(),
  sort_order: sortOrder.optional(),
  default_certificate_mode: certificateMode.optional(),
  default_certificate_template_file_id: uuid.nullable().optional(),
  watermark_mode: z.enum(["none", "logo", "custom"]).optional(),
  watermark_file_id: uuid.nullable().optional(),
  watermark_opacity: z.number().min(0).max(1).optional(),
  signature_slots: z.array(signatureSlot).max(10).nullable().optional(),
}).strict();
const chainCreate = chainFields.refine(
  (value) => value.watermark_mode !== "custom" || typeof value.watermark_file_id === "string",
  "watermark_mode custom braucht watermark_file_id.",
);
const chainPatch = chainFields.partial().refine(notEmpty, NOT_EMPTY);

const ruleFields = z.object({
  name,
  description: longText.optional(),
  min_years: z.number().int().min(0).max(200).optional(),
  sort_order: sortOrder.optional(),
  award_mode: awardMode.optional(),
  certificate_mode: certificateMode.optional(),
  certificate_template_file_id: uuid.nullable().optional(),
}).strict();
const ruleCreate = ruleFields.extend({ honor_chain_id: uuid }).strict().refine(
  (value) => value.award_mode === "MANUAL" || (value.min_years !== undefined && value.min_years > 0),
  "Eine Regel nach Jahren braucht min_years ab 1; ohne Jahre award_mode MANUAL angeben.",
);
const rulePatch = ruleFields.partial().refine(notEmpty, NOT_EMPTY);

const ruleOutput = z.object({
  id: uuid,
  honor_chain_id: uuid,
  name: z.string(),
  description: z.string().nullable().optional(),
  min_years: z.number().nullable().optional(),
  sort_order: z.number().nullable().optional(),
  award_mode: z.string().nullable().optional(),
  certificate_mode: z.string().nullable().optional(),
  certificate_template_file_id: uuid.nullable().optional(),
}).strip();
const chainOutput = z.object({
  id: uuid,
  club_id: uuid,
  name: z.string(),
  description: z.string().nullable().optional(),
  honor_type: z.string(),
  department_id: uuid.nullable().optional(),
  interval_years: z.number().nullable().optional(),
  start_from_years: z.number().nullable().optional(),
  default_title_pattern: z.string().nullable().optional(),
  auto_cascade_lower: z.boolean().nullable().optional(),
  sort_order: z.number().nullable().optional(),
  default_certificate_mode: z.string().nullable().optional(),
  default_certificate_template_file_id: uuid.nullable().optional(),
  watermark_mode: z.string().nullable().optional(),
  watermark_file_id: uuid.nullable().optional(),
  watermark_opacity: z.number().nullable().optional(),
  signature_slots: z.array(z.object({
    position_id: z.string().nullable().optional(),
    label: z.string().nullable().optional(),
    slot_order: z.number().nullable().optional(),
  }).strip()),
}).strip();
const deleted = z.object({ deleted: z.literal(true), id: uuid }).strict();

// ── Honors ───────────────────────────────────────────────────────────────────

const honorCreate = z.object({
  member_id: uuid,
  title: name,
  honor_type: honorType,
  due_date: day,
  milestone_years: years.nullable().optional(),
  description: longText.optional(),
  notes: longText.optional(),
  honor_chain_id: uuid.optional(),
  honor_rule_id: uuid.optional(),
  department_id: uuid.optional(),
  honored_at: z.union([day, instant]).optional(),
}).strict();
const honorPatch = z.object({
  title: name,
  due_date: day,
  milestone_years: years.nullable(),
  description: longText,
  notes: longText,
  honored_at: z.union([day, instant]).nullable(),
}).strict().partial().refine(notEmpty, NOT_EMPTY);

const honorOutput = z.object({
  id: uuid,
  member_id: uuid,
  title: z.string(),
  status: z.enum(["open", "awarded"]),
  honor_type: z.string().nullable().optional(),
  milestone_years: z.number().nullable().optional(),
  due_date: z.string().nullable().optional(),
  honored_at: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  honor_chain_id: uuid.nullable().optional(),
  honor_rule_id: uuid.nullable().optional(),
  department_id: uuid.nullable().optional(),
  certificate_file_id: uuid.nullable().optional(),
  invitation_file_id: uuid.nullable().optional(),
}).strip();
const count = z.number().int().nonnegative();
const page = {
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0),
};
const paged = (item: z.ZodType) => z.object({ items: z.array(item), total: count, limit: count, offset: count }).strip();
const idList = z.array(uuid);

// One planning or named honors, never both: the preview names what the choice came to.
const honorChoice = { honor_ids: honorIds.optional(), planning_id: uuid.optional() };
const oneChoice = (value: { honor_ids?: unknown; planning_id?: unknown }) =>
  (value.honor_ids === undefined) !== (value.planning_id === undefined);
const ONE_CHOICE = "Entweder honor_ids oder planning_id angeben.";

const dueFilter = { cutoff_date: day, honor_chain_id: uuid.optional(), department_id: uuid.optional() };
const dueOutput = z.object({
  member_id: uuid,
  first_name: z.string().nullable(),
  last_name: z.string().nullable(),
  honor_chain_id: uuid,
  chain_name: z.string().nullable(),
  honor_rule_id: uuid.nullable(),
  rule_name: z.string().nullable(),
  honor_type: z.string().nullable().optional(),
  milestone_years: z.number().nullable(),
  due_date: z.string().nullable(),
  department_id: uuid.nullable().optional(),
  existing_honor_id: uuid.nullable(),
  status: z.enum(["due", "open", "awarded"]),
}).strip();

// ── Plannings ────────────────────────────────────────────────────────────────

const line = (max: number) => z.string().trim().min(1).max(max).nullable();
/** The letter of a planning; null clears a field, a field left out of a change stays as it is. */
const invitationTemplate = z.object({
  tagline: line(200),
  sender_name: line(200),
  sender_address: line(300),
  accent_color: z.string().regex(/^#[0-9a-f]{6}$/iu).nullable(),
  contact_phone: line(60),
  contact_email: z.string().email().max(320).nullable(),
  contact_website: z.string().trim().max(300).regex(/^(?:https?:\/\/)?[^\s:<>"']+(?::\d{1,5})?(?:\/[^\s<>"']*)?$/iu).nullable(),
  reference_text: line(200),
  signature_position_id: uuid.nullable(),
  signature_position_label: line(160),
  body_template: line(6_000),
  schedule_enabled: z.boolean(),
  schedule_program_item_ids: z.array(uuid).max(100),
  schedule_layout: z.enum(["list", "compact", "table", "table-2col"]),
}).strict().partial().refine(notEmpty, NOT_EMPTY);
const planningCreate = z.object({
  event_id: uuid,
  honor_ids: honorIds,
  title: name.optional(),
  status: z.enum(["DRAFT", "PLANNED", "READY"]).optional(),
  notes: longText.optional(),
  invitation_template: invitationTemplate.optional(),
  invitation_department_id: uuid.nullable().optional(),
}).strict();
const planningPatch = z.object({
  title: name,
  status: z.enum(["DRAFT", "PLANNED", "READY", "COMPLETED", "CANCELLED"]),
  notes: longText,
  invitation_template: invitationTemplate,
  invitation_department_id: uuid.nullable(),
}).strict().partial().refine(notEmpty, NOT_EMPTY);
const planningItem = z.object({
  id: uuid,
  event_id: uuid.nullable().optional(),
  title: z.string().nullable().optional(),
  event_title: z.string().nullable().optional(),
  event_start_time: z.string().nullable().optional(),
  event_end_time: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  honor_count: z.number().nullable().optional(),
  pending_count: z.number().nullable().optional(),
  completed_count: z.number().nullable().optional(),
  certificate_count: z.number().nullable().optional(),
}).strip();
const templateText = z.string().nullable().optional();
const planningOutput = planningItem.extend({
  honor_ids: z.array(uuid),
  invitation_department_id: uuid.nullable().optional(),
  invitation_template: z.object({
    tagline: templateText,
    sender_name: templateText,
    sender_address: templateText,
    accent_color: templateText,
    contact_phone: templateText,
    contact_email: templateText,
    contact_website: templateText,
    reference_text: templateText,
    signature_position_id: templateText,
    signature_position_label: templateText,
    body_template: templateText,
    schedule_enabled: z.boolean().nullable().optional(),
    schedule_program_item_ids: z.array(z.string()).optional(),
    schedule_layout: templateText,
  }).strip().nullable(),
}).strip();

// ── Certificates and invitations ─────────────────────────────────────────────

/** `accepted_count` is what the service took; only equal numbers are a full start. */
const startOutput = z.object({
  kind: z.enum(["certificate", "invitation"]),
  status: z.enum(["started", "unconfirmed"]),
  complete: z.boolean(),
  requested_count: count,
  accepted_count: count,
  honors: z.array(z.object({ honor_id: uuid, previous_file_id: uuid.nullable() }).strip()),
  next_step: z.string(),
}).strip();

export const HONOR_ACTION_SCHEMAS: Readonly<Record<HonorActionId, K7ActionSchemaContract>> = Object.freeze({
  "cai.member.22.honor_chain_list": contract(club, z.array(chainOutput)),
  "cai.member.23.honor_chain_show": contract(one("chain_id"), chainOutput.extend({ rules: z.array(ruleOutput) }).strip()),
  "cai.member.24.honor_chain_create": contract(z.object({ club_id: uuid, chain: chainCreate }).strict(), chainOutput),
  "cai.member.25.honor_chain_update": contract(z.object({ club_id: uuid, chain_id: uuid, changes: chainPatch }).strict(), chainOutput),
  "cai.member.26.honor_chain_delete": contract(one("chain_id"), deleted),
  "cai.member.27.honor_rule_list": contract(z.object({ club_id: uuid, chain_id: uuid.optional() }).strict(), z.array(ruleOutput)),
  "cai.member.28.honor_rule_create": contract(z.object({ club_id: uuid, rule: ruleCreate }).strict(), ruleOutput),
  "cai.member.29.honor_rule_update": contract(z.object({ club_id: uuid, rule_id: uuid, changes: rulePatch }).strict(), ruleOutput),
  "cai.member.30.honor_rule_delete": contract(one("rule_id"), deleted),
  "cai.member.31.honor_list": contract(
    z.object({ club_id: uuid, member_id: uuid.optional(), status: z.enum(["open", "awarded"]).optional(), ...page }).strict(),
    paged(honorOutput),
  ),
  "cai.member.32.honor_awarded": contract(z.object({ club_id: uuid, member_id: uuid, ...page }).strict(), paged(honorOutput)),
  "cai.member.33.honor_show": contract(one("honor_id"), honorOutput),
  "cai.member.34.honor_create": contract(z.object({ club_id: uuid, honor: honorCreate, notify_members: z.boolean().default(false) }).strict(), honorOutput),
  "cai.member.35.honor_update": contract(z.object({ club_id: uuid, honor_id: uuid, changes: honorPatch }).strict(), honorOutput),
  "cai.member.36.honor_delete": contract(
    z.object({ club_id: uuid, honor_ids: honorIds }).strict(),
    z.object({ complete: z.boolean(), requested_count: count, deleted_count: count, deleted_ids: idList, missing_ids: idList }).strip(),
  ),
  "cai.member.37.honor_mark": contract(
    z.object({
      club_id: uuid, ...honorChoice,
      honored_at: z.union([day, instant]).optional(),
      notes: z.string().trim().min(1).max(2_000).optional(),
      publish_feed: z.boolean().default(false),
      notify_members: z.boolean().default(false),
    }).strict().refine(oneChoice, ONE_CHOICE),
    z.object({
      complete: z.boolean(), requested_count: count, marked_count: count, marked_ids: idList, missing_ids: idList,
      already_awarded_ids: idList, honored_at: z.string().nullable(), planning_completed: z.boolean().nullable(),
    }).strip(),
  ),
  "cai.member.38.honor_due": contract(
    z.object({ club_id: uuid, ...dueFilter, include_recorded: z.boolean().default(false), highest_only: z.boolean().default(false), ...page }).strict(),
    paged(dueOutput).extend({ cutoff_date: z.string(), total_due: count }).strip(),
  ),
  "cai.member.39.honor_create_from_due": contract(
    z.object({ club_id: uuid, ...dueFilter, highest_only: z.boolean().default(false) }).strict(),
    z.object({ complete: z.boolean(), expected_count: count, created_count: count, created: z.array(honorOutput) }).strip(),
  ),
  "cai.member.40.honor_planning_list": contract(club, z.array(planningItem)),
  "cai.member.41.honor_planning_show": contract(one("planning_id"), planningOutput),
  "cai.member.42.honor_planning_create": contract(z.object({ club_id: uuid, planning: planningCreate }).strict(), planningOutput),
  "cai.member.43.honor_planning_update": contract(z.object({ club_id: uuid, planning_id: uuid, changes: planningPatch }).strict(), planningOutput),
  "cai.member.44.honor_planning_delete": contract(one("planning_id"), deleted),
  "cai.member.45.honor_certificate_start": contract(
    z.object({
      club_id: uuid, ...honorChoice,
      certificate_date: day.optional(),
      date_format: z.enum(["de_long", "de_short", "en_long", "en_short"]).optional(),
    }).strict().refine(oneChoice, ONE_CHOICE),
    startOutput,
  ),
  "cai.member.46.honor_invitation_start": contract(
    z.object({ club_id: uuid, planning_id: uuid, honor_ids: honorIds.optional() }).strict(),
    startOutput,
  ),
  "cai.member.47.honor_document_delete": contract(
    z.object({ club_id: uuid, kind: z.enum(["certificate", "invitation"]), ...honorChoice }).strict().refine(oneChoice, ONE_CHOICE),
    z.object({
      kind: z.enum(["certificate", "invitation"]), complete: z.boolean(), requested_count: count, deleted_count: count,
      deleted_ids: idList, missing_ids: idList, without_document_ids: idList, remaining_file_ids: idList, next_step: z.string().optional(),
    }).strip(),
  ),
});
