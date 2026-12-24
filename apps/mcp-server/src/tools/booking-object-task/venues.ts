import { z } from "zod";

import type { JsonValue } from "@comvenio/connector-contracts";

// Plans of a site, blocks and free times of the object-service (contract objekt-anlage v1): bodies and answers as
// app/schemas/Object/Venues.py has them, checked before the network where the rule needs no other data.

export const layouts = "cai.object.10.layout_list_show_create_update_delete";
export const blocks = "cai.object.11.block_list_create_lift";
export const availability = "cai.booking.13.availability_check_search";
export const isVenueAction = (action: string) => action === layouts || action === blocks || action === availability;

type Row = { [key: string]: JsonValue };
const uuid = z.string().uuid();
const dateTime = z.string().datetime({ offset: true });
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/u);
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const ordered = (start?: string | null, end?: string | null) => !start || !end || Date.parse(start) < Date.parse(end);

// ── Plans ──
export const SPORTS = { tennis: "Tennis", football: "Fußball", watten: "Watten", other: "andere Sportart" } as const;
const sport = z.enum(["tennis", "football", "watten", "other"]);
const itemId = z.string().regex(/^[A-Za-z0-9_-]{1,16}$/u);
/** x and y are the centre, w and h the size at r = 0, on an area of 1000 × 600. */
const element = {
  id: itemId, name: z.string().trim().min(1).max(24), x: z.int().min(0).max(1000), y: z.int().min(0).max(600),
  w: z.int().min(10).max(1000), h: z.int().min(10).max(600), r: z.literal([0, 90, 180, 270]),
};
/** `show` says how the linked object stands; the same item may come back with an update. */
const place = z.strictObject({
  ...element, kind: z.literal("place"), object_id: uuid.nullish(), parent_id: itemId.nullish(),
  surface: z.enum(["clay", "grass", "artificial_turf", "indoor"]).nullish(), object_state: z.enum(["ok", "inactive", "deleted", "foreign"]).nullish(),
});
const landmark = z.strictObject({
  ...element, kind: z.literal("landmark"),
  mark: z.enum(["clubhouse", "entrance", "parking", "path", "tree", "stand", "bar", "stage", "door", "window", "pillar", "toilets"]),
});
const header = {
  department_id: uuid, name: z.string().trim().min(1).max(36), sport, building_id: uuid.nullish(), room_id: uuid.nullish(),
  template: z.enum(["grid", "row", "staggered", "two_small", "u_shape", "rows"]).nullish(),
  canvas: z.strictObject({ width: z.literal(1000), height: z.literal(600) }).optional(),
};
const version = z.int().positive();
const plan = {
  ...header,
  items: z.array(z.discriminatedUnion("kind", [place, landmark])).min(1).max(120).refine((items) => {
    const places = items.filter((item) => item.kind === "place");
    return places.length > 0 && places.length <= 60 && items.length - places.length <= 60 && unique(items.map((item) => item.id))
      && unique(places.map((item) => item.name)) && unique(places.flatMap((item) => item.object_id ? [item.object_id.toLowerCase()] : []));
  }, "1 bis 60 Spielflächen und höchstens 60 Orientierungspunkte; Kennungen, Namen der Spielflächen und Buchungsobjekte je nur einmal."),
};
export const layoutInputs = {
  list: { sport: sport.optional() }, show: { layout_id: uuid }, create: plan, update: { layout_id: uuid, version, ...plan }, delete: { layout_id: uuid, version },
};
/** At most one of building and room. */
export const oneLocation = (value: { building_id?: string | null; room_id?: string | null }) => !value.building_id || !value.room_id;
/** The document as the service takes it: the state of an object is its answer, never an input. */
export const layoutBody = (input: Row): Row => {
  const { operation: _operation, confirmation: _confirmation, layout_id: _layout, items, ...rest } = input;
  return { ...rest, items: (items as Row[]).map(({ object_state: _state, ...item }) => item) };
};

// ── Blocks: a reason of four, never a text, so that nobody is named there ──
export const REASONS = { rain: "Regen", damage: "Schaden", maintenance: "Wartung", other: "Sonstiges" } as const;
const reason = z.enum(["rain", "damage", "maintenance", "other"]);
export const blockInputs = {
  list: { object_id: uuid.optional(), from: dateTime.optional(), to: dateTime.optional() },
  create: { object_id: uuid, reason, start_time: dateTime.nullish(), end_time: dateTime.nullish() },
  lift: { block_id: uuid },
};
export const blockTimes = (value: { from?: string; to?: string; start_time?: string | null; end_time?: string | null }) =>
  ordered(value.from, value.to) && ordered(value.start_time, value.end_time);

// ── Free times ──
const object_ids = z.array(z.union([uuid, z.strictObject({ object_id: uuid, parent_object_id: uuid.nullish() })])).min(1).max(60)
  .refine((refs) => unique(refs.map((ref) => (typeof ref === "string" ? ref : ref.object_id).toLowerCase())), "Jedes Buchungsobjekt nur einmal.");
export const availabilityInputs = {
  check: { object_ids, start_time: dateTime, end_time: dateTime },
  search: { object_ids, start_local: time, end_local: time, from_date: z.iso.date(), days: z.int().min(1).max(28) },
};
export const withinADay = ({ start_time, end_time }: { start_time: string; end_time: string }) =>
  ordered(start_time, end_time) && Date.parse(end_time) - Date.parse(start_time) <= 86_400_000;
export const sameDay = ({ start_local, end_local }: { start_local: string; end_local: string }) => start_local.padEnd(8, ":00") < end_local.padEnd(8, ":00");

// ── Answers: only what stands here passes, so no title, person or club of a booking ──
const preview = z.object({
  confirmation_required: z.literal(true),
  preview: z.object({
    preview_id: uuid, confirmation_token: z.string().max(512), action_id: z.string().max(100), operation: z.string().max(40),
    subject: z.string().max(200), summary: z.string().max(1000), expires_at: dateTime,
    // Always empty: no free time is asked for a plan or a block. A closed item type, or the output counts as open.
    availability: z.array(uuid).max(0),
    effects: z.array(z.object({ type: z.string().max(60), risk_class: z.string().max(40).optional(), enabled: z.boolean().optional(), recoverable: z.boolean().optional() })).max(10),
  }),
});
const saved = z.object({ ...header, club_id: uuid, id: uuid, version, updated_at: dateTime });
const layout = saved.extend({ items: z.array(z.discriminatedUnion("kind", [place.strip(), landmark.strip()])).max(120) });
const period = { start_time: dateTime, end_time: dateTime };
const busy = z.array(z.object(period));
const blocked = { reason, start_time: dateTime, end_time: dateTime.nullable() };
const block = z.object({ ...blocked, id: uuid, object_id: uuid });
export const layoutOutput = z.union([preview, layout, z.array(saved.extend({ place_count: z.int() })).max(50), z.object({ deleted: z.literal(true), id: uuid })]);
export const blockOutput = z.union([preview, block, z.array(block)]);
export const availabilityOutput = z.union([
  z.object({
    ...period, checked_at: dateTime,
    objects: z.array(z.object({
      object_id: uuid, state: z.enum(["unavailable", "blocked", "busy", "outside_rules", "free"]), approval_required: z.boolean(),
      busy, parent_busy: busy.nullish(), block: z.object(blocked).nullish(), next_busy_from: dateTime.nullish(),
      rule: z.object({ kind: z.enum(["overnight", "window", "granularity", "duration"]), detail: z.enum(["15min", "30min", "hourly", "timedate"]).nullish() }).nullish(),
    })).max(60),
  }),
  z.object({ date: z.iso.date().nullable(), approval_required_any: z.boolean().nullish() }),
]);
