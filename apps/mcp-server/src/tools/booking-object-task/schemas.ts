import type { JsonValue } from "@comvenio/connector-contracts";
import { z } from "zod";

import { isIanaTimeZone } from "../event-plan/calendar.ts";
import type { K10ActionId, K10ActionSchemaContract, K10ResultCheck } from "./types.ts";

const uuid = z.string().uuid();
const short = z.string().trim().min(1).max(300);
const text = z.string().max(30_000);
const dateTime = z.string().datetime({ offset: true });
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/u);
const timezone = z.string().min(3).max(100).refine(isIanaTimeZone, "IANA-Zeitzone erforderlich.");
const confirmation = z.object({ preview_id: uuid, confirmation_token: z.string().min(32).max(256) }).strict();
const pagination = { limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).default(0) } as const;
const range = { from: dateTime, to: dateTime, timezone } as const;
const club = { club_id: uuid } as const;

const grouped = <N extends string, T extends z.ZodRawShape>(operation: N, shape: T) =>
  z.object({ ...club, operation: z.literal(operation), ...shape, confirmation: confirmation.optional() }).strict();
const single = <T extends z.ZodRawShape>(shape: T) => z.object({ ...club, ...shape, confirmation: confirmation.optional() }).strict();
const union = (items: [z.ZodObject<any>, z.ZodObject<any>, ...z.ZodObject<any>[]]) => z.discriminatedUnion("operation", items);
const contract = (input: z.ZodType, results?: Readonly<Record<string, K10ResultCheck>>, output: z.ZodType = z.json()): K10ActionSchemaContract => ({ input, output, ...(results ? { results } : {}) });

const reservationStatus = z.enum(["requested", "approved", "rejected", "cancelled"]);
const participantStatus = z.enum(["invited", "accepted", "declined", "cancelled"]);
const objectType = z.enum(["static", "portable", "event"]);
const bookingGranularity = z.enum(["15min", "30min", "hourly", "timedate"]);
const guestFeeMode = z.enum(["per_booking", "per_hour"]);
const weekday = z.enum(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]);
const taskStatus = z.enum(["open", "in_progress", "completed", "cancelled"]);
const taskPriority = z.enum(["low", "medium", "high"]);
const taskPhase = z.enum(["preparation", "execution", "followup"]);
const systemTaskType = z.enum(["none", "create_event", "manage_event", "assign_shift", "create_news", "create_object", "manage_object", "create_meeting", "manage_meeting", "create_protocol", "create_supply", "manage_supply", "manage_shopping"]);
const taskContextType = z.enum(["club", "event", "object", "meeting", "supply"]);

// The club comes from the sign-in; the handlers set it on every participant.
const participantCreate = z.object({
  member_id: uuid.optional(),
  status: participantStatus.default("invited"),
  is_guest: z.boolean().default(false),
  guest_name: short.optional(),
  guest_email: z.string().email().max(320).optional(),
}).strict().superRefine((value, context) => {
  if (value.is_guest && !value.member_id && !value.guest_name) context.addIssue({ code: "custom", message: "Gastname oder Mitglied ist erforderlich." });
  if (!value.is_guest && !value.member_id) context.addIssue({ code: "custom", message: "Mitglied ist erforderlich." });
});

const bookingCreateFields = {
  object_id: uuid,
  start_time: dateTime,
  end_time: dateTime,
  timezone,
  status: reservationStatus.default("requested"),
  title: short.default("Buchung"),
  comment: text.optional(),
  resp_member_id: uuid.optional(),
  participants: z.array(participantCreate).max(500).optional(),
} as const;

const bookingChanges = z.object({
  start_time: dateTime.optional(),
  end_time: dateTime.optional(),
  title: short.optional(),
  comment: text.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Mindestens eine Änderung ist erforderlich.");

const objectFields = {
  name: short,
  description: text.nullable().optional(),
  type: objectType,
  is_active: z.boolean().default(true),
  booking_granularity: bookingGranularity,
  min_duration_minutes: z.number().int().min(1).max(2_147_483_647).nullable().optional(),
  max_duration_minutes: z.number().int().min(1).max(2_147_483_647).nullable().optional(),
  approval_required: z.boolean().default(false),
  max_participants: z.number().int().min(1).max(1_000).nullable().optional(),
  guest_fee: z.number().min(0).nullable().optional(),
  guest_fee_mode: guestFeeMode.nullable().optional(),
  guest_fee_per_person: z.boolean().default(true),
} as const;

const objectChanges = z.object({
  name: short.optional(), description: text.nullable().optional(), type: objectType.optional(), is_active: z.boolean().optional(),
  booking_granularity: bookingGranularity.optional(), min_duration_minutes: z.number().int().min(1).max(2_147_483_647).nullable().optional(),
  max_duration_minutes: z.number().int().min(1).max(2_147_483_647).nullable().optional(), approval_required: z.boolean().optional(),
  max_participants: z.number().int().min(1).max(1_000).nullable().optional(), guest_fee: z.number().min(0).nullable().optional(),
  guest_fee_mode: guestFeeMode.nullable().optional(), guest_fee_per_person: z.boolean().optional(), sponsor_deal_id: uuid.nullable().optional(),
  is_sponsored: z.boolean().optional(), sponsor_label: short.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Mindestens eine Änderung ist erforderlich.");

// The object-service accepts a building without address in its schema, but stores the address
// in a NOT NULL column (models/Building/ClubBuilding.py): null ended in a server error and
// OUTCOME_UNKNOWN (demo-data gap 6). Required here; an update keeps the stored one.
const buildingAddress = z.string().trim().min(1, "Ein Gebäude braucht eine Adresse.").max(1_000);
const buildingFields = { name: short, description: text.nullable().optional(), address: buildingAddress, department_id: uuid } as const;
const buildingChanges = z.object({ name: short.optional(), description: text.nullable().optional(), address: buildingAddress.optional(), department_id: uuid.optional() }).strict().refine((value) => Object.keys(value).length > 0);
const roomFields = { name: short, description: text.nullable().optional(), capacity: z.number().int().min(0).max(100_000).nullable().optional(), building_id: uuid, booking: z.boolean().default(false) } as const;
const roomChanges = z.object({ name: short.optional(), description: text.nullable().optional(), capacity: z.number().int().min(0).max(100_000).nullable().optional(), building_id: uuid.optional(), booking: z.boolean().optional() }).strict().refine((value) => Object.keys(value).length > 0);

const bookingRuleFields = {
  object_id: uuid, weekday, start_time: time, end_time: time,
  valid_from_month: z.number().int().min(1).max(12).nullable().optional(), valid_from_day: z.number().int().min(1).max(31).nullable().optional(),
  valid_until_month: z.number().int().min(1).max(12).nullable().optional(), valid_until_day: z.number().int().min(1).max(31).nullable().optional(),
} as const;
const bookingRuleChanges = z.object({
  weekday: weekday.optional(), start_time: time.optional(), end_time: time.optional(),
  valid_from_month: z.number().int().min(1).max(12).nullable().optional(), valid_from_day: z.number().int().min(1).max(31).nullable().optional(),
  valid_until_month: z.number().int().min(1).max(12).nullable().optional(), valid_until_day: z.number().int().min(1).max(31).nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);
const taskRuleFields = { object_id: uuid, title: short, description: text.nullable().optional(), priority: taskPriority.default("medium"), due_offset_days: z.number().int().min(0).max(36_500).default(0) } as const;
const taskRuleChanges = z.object({ title: short.optional(), description: text.nullable().optional(), priority: taskPriority.optional(), due_offset_days: z.number().int().min(0).max(36_500).optional() }).strict().refine((value) => Object.keys(value).length > 0);

const taskFields = {
  title: short, description: text.nullable().optional(), department_id: uuid.nullable().optional(), status: taskStatus.default("open"), priority: taskPriority.default("medium"),
  due_date: dateTime.nullable().optional(), reminder_active: z.boolean().default(false), reminder_date: dateTime.nullable().optional(), is_template: z.boolean().default(false),
  parent_task_id: uuid.nullable().optional(), completion_rate: z.number().int().min(0).max(100).nullable().optional(), completed_at: dateTime.nullable().optional(),
  system_task_type: systemTaskType.default("none"), system_data_id: uuid.nullable().optional(), task_phase: taskPhase.nullable().optional(),
  scheduled_start: dateTime.nullable().optional(), scheduled_end: dateTime.nullable().optional(), required_assignees: z.number().int().min(1).nullable().optional(),
  max_assignees: z.number().int().min(1).nullable().optional(), task_context_id: uuid,
  // shift-confirmation v1 § 2: release of a shift for taking over; only sent when given (the
  // service keeps false, and refuses the field from someone without manage_tasks with 403).
  self_takeover: z.boolean().optional(),
  // festival-areas v1 § 3 Nr. 5: the festival day of a task or shift at an area of a merged festival;
  // null or not sent = the whole festival. The task-service checks that the day belongs to the area's festival.
  day_event_id: uuid.nullable().optional(),
} as const;
const taskChanges = z.object({
  title: short.optional(), description: text.nullable().optional(), status: taskStatus.optional(), priority: taskPriority.optional(), due_date: dateTime.nullable().optional(),
  reminder_active: z.boolean().optional(), reminder_date: dateTime.nullable().optional(), is_template: z.boolean().optional(), parent_task_id: uuid.nullable().optional(),
  completion_rate: z.number().int().min(0).max(100).nullable().optional(), completed_at: dateTime.nullable().optional(), system_task_type: systemTaskType.optional(),
  system_data_id: uuid.nullable().optional(), task_phase: taskPhase.nullable().optional(), scheduled_start: dateTime.nullable().optional(), scheduled_end: dateTime.nullable().optional(),
  required_assignees: z.number().int().min(1).nullable().optional(), max_assignees: z.number().int().min(1).nullable().optional(),
  self_takeover: z.boolean().optional(),
  // festival-areas v1 § 3 Nr. 5: null = for the whole festival again; not sent = unchanged.
  day_event_id: uuid.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Mindestens eine Änderung ist erforderlich.");
const checklistItem = z.object({ title: short, description: text.nullable().optional(), order_index: z.number().int().min(0).max(100_000).default(0) }).strict();
const assignment = z.object({ member_id: uuid, is_responsible: z.boolean().default(false) }).strict();

/**
 * The answers of the shift writes (shift-confirmation v1 § 3, § 4, § 10). A form other than these is
 * no success: for a saved write the runtime reports it as SAVED_RESPONSE_UNREADABLE (SC-A11).
 */
const stateCode = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u);
const assignmentAnswer = z.object({
  id: uuid,
  state: stateCode.optional(),
  bestaetigt_durch: stateCode.nullable().optional(),
});
const settledAssignment = assignmentAnswer.extend({ state: z.literal("confirmed"), bestaetigt_durch: stateCode.nullable() });
function field(value: JsonValue, key: string): JsonValue | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value[key] : undefined;
}
const sameId = (a: JsonValue | undefined, b: JsonValue | undefined) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
/** The assignment named in the input, now confirmed (§ 3.2, § 3.3). */
const confirmedAssignment: K10ResultCheck = (result, input) => settledAssignment.safeParse(result).success && sameId(field(result, "id"), field(input, "assignment_id"));
const assignmentChecks: Readonly<Record<string, K10ResultCheck>> = {
  confirm: confirmedAssignment,
  // § 3.2: zusage true answers the confirmed assignment; false is deleted (204) and becomes
  // {declined: true, id} in the handler, any other answer to it has another form.
  respond: (result, input) => field(input, "zusage") === false
    ? field(result, "declined") === true && sameId(field(result, "id"), field(input, "assignment_id")) && Object.keys(result as object).length === 2
    : confirmedAssignment(result, input),
};
// § 3.1, § 11: an assignment with its id; state is missing only from an older service (entered).
const assignChecks: Readonly<Record<string, K10ResultCheck>> = { assign: (result) => assignmentAnswer.safeParse(result).success };

/**
 * festival-areas v1 § 3 Nr. 5: a task written with a festival day must come back with that day
 * (the task-service drops day_event_id from its answer when it is null). A service that does not
 * know the field ignores it; the answer then lacks the day, and the saved write is reported as
 * SAVED_RESPONSE_UNREADABLE instead of a silent success without the day.
 */
const dayOf = (value: JsonValue | undefined): string | null => (typeof value === "string" ? value.toLowerCase() : null);
const sameDay = (answer: JsonValue | undefined, sent: JsonValue | undefined) => dayOf(field(answer ?? null, "day_event_id")) === dayOf(sent);
const dayChecks = {
  create: ((result, input) => {
    const sent = field(field(input, "task") ?? null, "day_event_id");
    return sent === undefined || sameDay(result, sent);
  }) as K10ResultCheck,
  bulk: ((result, input) => {
    const items = field(input, "items");
    if (!Array.isArray(items)) return true;
    const sent = items.map((item) => field(field(item, "task") ?? null, "day_event_id"));
    if (sent.every((day) => day === undefined)) return true;
    if (!Array.isArray(result) || result.length !== sent.length) return false;
    const count = (days: (string | null)[]) => days.reduce<Record<string, number>>((all, day) => ({ ...all, [day ?? "-"]: (all[day ?? "-"] ?? 0) + 1 }), {});
    const want = count(sent.map(dayOf));
    const got = count(result.map((task) => dayOf(field(task, "day_event_id"))));
    return Object.keys(want).length === Object.keys(got).length && Object.entries(want).every(([day, n]) => got[day] === n);
  }) as K10ResultCheck,
  update: ((result, input) => {
    const sent = field(field(input, "changes") ?? null, "day_event_id");
    return sent === undefined || sameDay(result, sent);
  }) as K10ResultCheck,
};

/**
 * shift-confirmation v1.1 § 2.1, § 2.5, § 7 (K28): the answers of the own help offer. A write reads
 * back its state; another form is SAVED_RESPONSE_UNREADABLE with the festival or offer id, never a
 * second write.
 */
const isoOrNull = dateTime.nullable();
const ownOffer = z.object({ festival_event_id: uuid, angeboten: z.boolean(), angeboten_at: isoOrNull }).strict();
const ownOfferIs = (offered: boolean): K10ResultCheck => (result, input) => {
  const parsed = ownOffer.safeParse(result);
  return parsed.success && parsed.data.angeboten === offered && (parsed.data.angeboten_at !== null) === offered
    && sameId(field(result, "festival_event_id"), field(input, "festival_event_id"));
};
const offerList = z.object({
  festival_event_id: uuid, stand: dateTime, gesamt: z.number().int().min(0), ohne_einsatz: z.number().int().min(0),
  angebote: z.array(z.object({ member_id: uuid, angeboten_at: dateTime, einsatz: z.boolean(), anfrage_offen: z.number().int().min(0) }).strict()),
}).strict();
const myOffers = z.object({
  angebote: z.array(z.object({
    offer_id: uuid, angeboten_at: dateTime,
    fest: z.object({ festival_event_id: uuid, titel: z.string().max(300), beginn: isoOrNull }).strict().nullable(),
  }).strict()),
}).strict();
const withdrawnOffer = z.object({ offer_id: uuid, angeboten: z.literal(false) }).strict();
/** The published output of cai.task.15: exactly the four forms of § 2.1, § 2.2 and § 2.5, nothing open. */
const helpOfferOutput = z.union([ownOffer, withdrawnOffer, offerList, myOffers]);
const helpOfferChecks: Readonly<Record<string, K10ResultCheck>> = {
  help_offer_get: (result, input) => ownOffer.safeParse(result).success && sameId(field(result, "festival_event_id"), field(input, "festival_event_id")),
  help_offer_set: ownOfferIs(true),
  help_offer_withdraw: ownOfferIs(false),
  help_offers_list: (result, input) => offerList.safeParse(result).success && sameId(field(result, "festival_event_id"), field(input, "festival_event_id")),
  help_offers_mine: (result) => myOffers.safeParse(result).success,
  help_offer_withdraw_mine: (result, input) => withdrawnOffer.safeParse(result).success && sameId(field(result, "offer_id"), field(input, "offer_id")),
};

const layoutSport = z.enum(["tennis", "football", "watten", "other"]);
const itemId = z.string().regex(/^[A-Za-z0-9_-]{1,16}$/u);
const rectangle = {
  id: itemId, name: z.string().trim().min(1).max(24), x: z.int().min(0).max(1000), y: z.int().min(0).max(600),
  w: z.int().min(10).max(1000), h: z.int().min(10).max(600), r: z.literal([0, 90, 180, 270]),
};
const place = z.strictObject({
  ...rectangle, kind: z.literal("place"), object_id: uuid.nullish(), parent_id: itemId.nullish(),
  surface: z.enum(["clay", "grass", "artificial_turf", "indoor"]).nullish(),
});
const landmark = z.strictObject({
  ...rectangle, kind: z.literal("landmark"),
  mark: z.enum(["clubhouse", "entrance", "parking", "path", "tree", "stand", "bar", "stage", "door", "window", "pillar", "toilets"]),
});
const layoutHeader = {
  department_id: uuid, name: z.string().trim().min(1).max(36), sport: layoutSport, building_id: uuid.nullish(), room_id: uuid.nullish(),
  template: z.enum(["grid", "row", "staggered", "two_small", "u_shape", "rows"]).nullish(),
  canvas: z.strictObject({ width: z.literal(1000), height: z.literal(600) }).optional(),
};
const layoutInput = {
  ...layoutHeader,
  items: z.array(z.discriminatedUnion("kind", [place, landmark])).min(1).max(120).refine((items) => {
    const places = items.filter((item) => item.kind === "place");
    const objects = places.flatMap((p) => p.object_id ? [p.object_id.toLowerCase()] : []);
    return places.length > 0 && places.length <= 60 && items.length - places.length <= 60 &&
      new Set(items.map((item) => item.id)).size === items.length && new Set(objects).size === objects.length &&
      new Set(places.map((p) => p.name.toLowerCase())).size === places.length;
  }),
};
const layoutVersion = { version: z.int().positive() };
const savedLayout = z.object({ ...club, ...layoutHeader, ...layoutVersion, id: uuid, updated_at: dateTime });
const layoutOutput = savedLayout.extend({
  items: z.array(z.discriminatedUnion("kind", [
    place.strip().extend({ object_state: z.enum(["ok", "inactive", "deleted", "foreign"]).nullish() }), landmark.strip(),
  ])).max(120),
});
const venuePreview = z.object({
  confirmation_required: z.literal(true),
  preview: z.object({
    preview_id: uuid, confirmation_token: z.string().max(512), action_id: short, operation: short, subject: short,
    summary: text, expires_at: dateTime, availability: z.tuple([]),
    effects: z.array(z.object({ type: short, risk_class: short.optional(), enabled: z.boolean().optional(), recoverable: z.boolean().optional(),
      value: z.object({ is_active: z.boolean().nullable() }).optional() })).max(20),
  }),
});
const blockReason = z.enum(["rain", "damage", "maintenance", "other"]);
const period = { start_time: dateTime, end_time: dateTime };
const blockPeriod = z.object({ start_time: dateTime, end_time: dateTime.nullable(), reason: blockReason });
const blockRead = blockPeriod.extend({ id: uuid, object_id: uuid });
const selection = {
  object_ids: z.array(z.union([uuid, z.strictObject({ object_id: uuid, parent_object_id: uuid.nullish() })])).min(1).max(60)
    .refine((refs) => new Set(refs.map((ref) => (typeof ref === "string" ? ref : ref.object_id).toLowerCase())).size === refs.length),
};
const busy = z.array(z.object(period));
const availabilityOutput = z.object({
  ...period, checked_at: dateTime,
  objects: z.array(z.object({
    object_id: uuid, state: z.enum(["unavailable", "blocked", "busy", "outside_rules", "free"]), approval_required: z.boolean(),
    busy, block: blockPeriod.nullish(), parent_busy: busy.nullish(), next_busy_from: dateTime.nullish(),
    rule: z.object({ kind: z.enum(["overnight", "window", "granularity", "duration"]), detail: bookingGranularity.nullish() }).nullish(),
  })).max(60),
});
const ordered = (start?: string | null, end?: string | null) => !start || !end || Date.parse(start) < Date.parse(end);

const schemas: Record<K10ActionId, K10ActionSchemaContract> = {
  "cai.booking.01.list": contract(union([grouped("list", { ...range, ...pagination }), grouped("list_object", { object_id: uuid, ...range, ...pagination })])),
  "cai.booking.02.show": contract(single({ reservation_id: uuid, timezone })),
  "cai.booking.03.create": contract(single(bookingCreateFields).refine((value) => Date.parse(value.start_time) < Date.parse(value.end_time), "Das Ende muss nach dem Beginn liegen.")),
  "cai.booking.04.update": contract(single({ reservation_id: uuid, object_id: uuid, timezone, changes: bookingChanges })),
  "cai.booking.05.approve": contract(single({ reservation_id: uuid, object_id: uuid })),
  "cai.booking.06.reject": contract(single({ reservation_id: uuid, object_id: uuid, reason: text.optional() })),
  "cai.booking.07.cancel": contract(single({ reservation_id: uuid, object_id: uuid, reason: text.optional() })),
  "cai.booking.08.delete": contract(single({ reservation_id: uuid })),
  "cai.booking.09.bulk": contract(single({
    ...bookingCreateFields, group_ids: z.array(uuid).max(500).optional(),
    portable_reservations: z.array(z.object({ object_id: uuid, start_time: dateTime, end_time: dateTime, title: short.optional() }).strict()).max(100).optional(),
  })),
  "cai.booking.10.participant_list_show_add_add_groups_update_remove": contract(union([
    grouped("list", { reservation_id: uuid, ...pagination }), grouped("show", { participant_id: uuid }),
    grouped("add", { reservation_id: uuid, participant: participantCreate }), grouped("add_groups", { reservation_id: uuid, group_ids: z.array(uuid).min(1).max(500) }),
    grouped("update", { participant_id: uuid, status: participantStatus }), grouped("remove", { participant_id: uuid }),
  ])),
  "cai.booking.11.link_list_club_add_remove": contract(union([
    grouped("list", { reservation_id: uuid }), grouped("club", { ...pagination }), grouped("add", { primary_reservation_id: uuid, linked_reservation_id: uuid }), grouped("remove", { link_id: uuid }),
  ])),
  "cai.booking.12.stats_object_guests": contract(union([
    grouped("object", { object_id: uuid, year: z.number().int().min(2000).max(2200), month: z.number().int().min(1).max(12).optional() }),
    grouped("guests", { from_date: dateTime.optional(), to_date: dateTime.optional(), limit: z.number().int().min(1).max(100).default(50) }),
  ])),

  "cai.booking.13.availability_check_search": contract(union([
    grouped("check", { ...selection, ...period }).refine(({ start_time, end_time }) =>
      ordered(start_time, end_time) && Date.parse(end_time) - Date.parse(start_time) <= 86_400_000),
    grouped("search", { ...selection, start_local: time, end_local: time, from_date: z.iso.date(), days: z.int().min(1).max(28) })
      .refine(({ start_local, end_local }) => start_local.padEnd(8, ":00") < end_local.padEnd(8, ":00")),
  ]), undefined, z.union([availabilityOutput, z.object({ date: z.iso.date().nullable(), approval_required_any: z.boolean().nullish() })])),
  "cai.object.10.layout_list_show_create_update_delete": contract(union([
    grouped("list", { sport: layoutSport.optional() }), grouped("show", { layout_id: uuid }), grouped("create", layoutInput),
    grouped("update", { layout_id: uuid, ...layoutVersion, ...layoutInput }), grouped("delete", { layout_id: uuid, ...layoutVersion }),
  ]), undefined, z.union([venuePreview, layoutOutput, z.array(savedLayout.extend({ place_count: z.int() })).max(50), z.object({ deleted: z.literal(true), id: uuid })])),
  "cai.object.11.block_list_create_lift": contract(union([
    grouped("list", { object_id: uuid.optional(), from: dateTime.optional(), to: dateTime.optional() }).refine((i) => ordered(i.from, i.to)),
    grouped("create", { object_id: uuid, reason: blockReason, start_time: dateTime.nullish(), end_time: dateTime.nullish() })
      .refine((i) => ordered(i.start_time, i.end_time)),
    grouped("lift", { block_id: uuid }),
  ]), undefined, z.union([venuePreview, blockRead, z.array(blockRead)])),
  "cai.object.01.list": contract(single({ type: objectType.optional(), ...pagination })),
  "cai.object.02.show": contract(single({ object_id: uuid })),
  "cai.object.03.create": contract(single({ department_id: uuid, room_id: uuid.nullable().optional(), is_default: z.boolean().default(false), object: z.object(objectFields).strict() })),
  "cai.object.04.update": contract(single({ object_id: uuid, changes: objectChanges })),
  "cai.object.05.delete": contract(single({ object_id: uuid, force: z.literal(true) })),
  "cai.object.06.building_list_show_create_update_delete": contract(union([
    grouped("list", { department_id: uuid.optional(), with_rooms: z.boolean().default(true) }), grouped("show", { building_id: uuid, with_rooms: z.boolean().default(true) }),
    grouped("create", { building: z.object(buildingFields).strict() }), grouped("update", { building_id: uuid, changes: buildingChanges }), grouped("delete", { building_id: uuid, force: z.literal(true) }),
  ])),
  "cai.object.07.room_list_show_create_update_delete": contract(union([
    grouped("list", { building_id: uuid.optional() }), grouped("show", { room_id: uuid }), grouped("create", { room: z.object(roomFields).strict() }),
    grouped("update", { room_id: uuid, changes: roomChanges }), grouped("delete", { room_id: uuid, force: z.literal(true) }),
  ])),
  "cai.object.08.booking_rule_list_show_create_bulk_update_delete": contract(union([
    grouped("list", { ...pagination }), grouped("list_object", { object_id: uuid }), grouped("show", { rule_id: uuid }),
    grouped("create", { rule: z.object(bookingRuleFields).strict() }), grouped("bulk", { rules: z.array(z.object(bookingRuleFields).strict()).min(1).max(500) }),
    grouped("update", { rule_id: uuid, changes: bookingRuleChanges }), grouped("delete", { rule_id: uuid }),
  ])),
  "cai.object.09.task_rule_list_show_create_update_delete": contract(union([
    grouped("list", { ...pagination }), grouped("list_object", { object_id: uuid }), grouped("show", { rule_id: uuid }),
    grouped("create", { rule: z.object(taskRuleFields).strict() }), grouped("update", { rule_id: uuid, changes: taskRuleChanges }), grouped("delete", { rule_id: uuid }),
  ])),

  "cai.task.01.list": contract(union([grouped("list", { ...pagination }), grouped("mine", { ...pagination })])),
  "cai.task.02.show": contract(single({ task_id: uuid })),
  "cai.task.03.show_subtasks": contract(single({ task_id: uuid })),
  "cai.task.04.show_chain": contract(single({ task_id: uuid })),
  "cai.task.05.create": contract(single({ task: z.object(taskFields).strict() }), { create: dayChecks.create }),
  "cai.task.06.bulk": contract(single({ items: z.array(z.object({ task: z.object(taskFields).strict(), checklist_items: z.array(checklistItem).max(500).default([]), assignments: z.array(assignment).max(500).default([]) }).strict()).min(1).max(100) }), { create: dayChecks.bulk }),
  "cai.task.07.update": contract(single({ task_id: uuid, changes: taskChanges }), { update: dayChecks.update }),
  "cai.task.08.assign": contract(single({ task_id: uuid, assignment }), assignChecks),
  "cai.task.09.done": contract(single({ task_id: uuid, completed_at: dateTime })),
  "cai.task.10.delete": contract(single({ task_id: uuid })),
  "cai.task.11.context_list_show_create_update_delete": contract(union([
    grouped("list", { ...pagination }), grouped("show", { context_id: uuid }), grouped("create", { context: z.object({ context_type: taskContextType, context_id: uuid, is_default: z.boolean().default(false) }).strict() }),
    grouped("update", { context_id: uuid, is_default: z.boolean() }), grouped("delete", { context_id: uuid }),
  ])),
  "cai.task.12.assignment_list_show_update_delete": contract(union([
    grouped("list", { task_id: uuid }), grouped("show", { assignment_id: uuid }), grouped("update", { assignment_id: uuid, is_responsible: z.boolean() }), grouped("delete", { assignment_id: uuid }),
    // shift-confirmation v1 § 3.2, § 3.3, § 3.4a: planner confirms or rejects a request, the
    // assigned person responds to an invitation.
    grouped("confirm", { assignment_id: uuid }), grouped("reject", { assignment_id: uuid }), grouped("respond", { assignment_id: uuid, zusage: z.boolean() }),
  ]), assignmentChecks),
  "cai.task.13.note_list_add_update_delete": contract(union([
    grouped("list", { task_id: uuid }), grouped("add", { task_id: uuid, content: text.min(1) }), grouped("update", { note_id: uuid, content: text.min(1) }), grouped("delete", { note_id: uuid }),
  ])),
  "cai.task.14.checklist_list_add_update_toggle_delete_reorder": contract(union([
    grouped("list", { task_id: uuid }), grouped("add", { task_id: uuid, item: checklistItem }),
    grouped("update", { item_id: uuid, changes: z.object({ title: short.optional(), description: text.nullable().optional(), is_completed: z.boolean().optional() }).strict().refine((value) => Object.keys(value).length > 0) }),
    grouped("toggle", { item_id: uuid }), grouped("delete", { item_id: uuid }), grouped("reorder", { task_id: uuid, ordered_ids: z.array(uuid).min(1).max(500) }),
  ])),
  // shift-confirmation v1.1 § 7: always for the signed-in person; no field names another person.
  "cai.task.15.help_offer": contract(union([
    grouped("help_offer_get", { festival_event_id: uuid }), grouped("help_offer_set", { festival_event_id: uuid }),
    grouped("help_offer_withdraw", { festival_event_id: uuid }), grouped("help_offers_list", { festival_event_id: uuid, nur_ohne_einsatz: z.boolean().default(false) }),
    grouped("help_offers_mine", {}), grouped("help_offer_withdraw_mine", { offer_id: uuid }),
  ]), helpOfferChecks, helpOfferOutput),
};

export const K10_ACTION_SCHEMAS: Readonly<Record<K10ActionId, K10ActionSchemaContract>> = Object.freeze(schemas);
