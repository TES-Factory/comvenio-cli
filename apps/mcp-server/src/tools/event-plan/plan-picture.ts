import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

/**
 * The site plan as a picture (cai.plan.11 export, .12 illustrate, .13 compose).
 *
 * The picture itself is the export page of the web app, rendered on the user's own computer: the
 * page GelaendeplanExportPage is made for that and gives the same picture as "Als Bild teilen". The
 * connector checks club and event, names the page and gives what only a sign-in may read (the title
 * of the event) or what the page cannot tell (frame and label positions for the AI picture).
 *
 * Everything about the plan comes from the PUBLIC plan answer, the one the export page reads. So an
 * internal zone or marker never reaches the picture, the plan data or the prompt, whatever the
 * person of the sign-in may see; a plan guests cannot open has no picture here, as in the web app.
 */

export type JsonObject = { [key: string]: JsonValue };

/** Leaflet frame of the export page: x to the right, y upwards (lng/lat or image pixels). */
export type PlanFrame = { crs: "geo" | "image"; min_x: number; min_y: number; max_x: number; max_y: number };
const asObject = (value: JsonValue | undefined): JsonObject =>
  value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};
const rows = (value: JsonValue | undefined): JsonObject[] => (Array.isArray(value) ? value.map(asObject) : []);
export const text = (value: JsonValue | undefined): string | null => {
  if (typeof value !== "string") return null;
  // One line: the names go into a prompt and onto the picture.
  const line = value.replace(/[\p{Cc}\s]+/gu, " ").trim();
  return line === "" ? null : line.slice(0, 200);
};
export const number = (value: JsonValue | undefined): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
export const id = (value: JsonValue | undefined): string | null => (typeof value === "string" ? value.toLowerCase() : null);
export const ids = (value: JsonValue | undefined): Set<string> =>
  new Set(Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string").map((entry) => entry.toLowerCase()) : []);
const required = (input: JsonObject, key: string): string => {
  const value = input[key];
  if (typeof value !== "string") throw new Error(`Die validierte K8-Eingabe enthält kein ${key}.`);
  return value;
};

export function refusal(context: RequestContext, code: "VALIDATION_FAILED" | "CONFLICT", reason: string, message: string): Error {
  return createConnectorError({ code, message, request_id: context.request_id, retryable: false, detail: reason });
}

/** Plan geometry as [x, y] points; a geo plan drops points outside the world, as the export page does. */
export function points(geometry: JsonValue | undefined, geo: boolean, firstRingOnly: boolean): [number, number][] {
  if (typeof geometry !== "string") return [];
  let raw: unknown;
  try {
    const parsed = JSON.parse(geometry) as { coordinates?: unknown };
    raw = firstRingOnly ? (parsed.coordinates as unknown[] | undefined)?.[0] : parsed.coordinates;
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): [number, number][] => {
    if (!Array.isArray(entry)) return [];
    const [x, y] = entry as unknown[];
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return [];
    return geo && (Math.abs(x) > 180 || Math.abs(y) > 90) ? [] : [[x, y]];
  });
}

/** Where a table or marker stands: lng/lat on a geo plan, pos_x/pos_y on an image plan. */
export function position(row: JsonObject, geo: boolean): [number, number] | null {
  const x = number(geo ? row.lng : row.pos_x);
  const y = number(geo ? row.lat : row.pos_y);
  if (x === null || y === null || (geo && (Math.abs(x) > 180 || Math.abs(y) > 90))) return null;
  return [x, y];
}

/**
 * The older public areas of the plan (legacy_areas: drawn before plans had zones) in the shape of a zone. The page draws
 * them on every plan of the event; on a floor plan one from the map is less than a pixel, so it is not named.
 */
function olderAreas(map: JsonObject, geo: boolean, hidden: Set<string>): JsonObject[] {
  return rows(map.legacy_areas).filter((area) => {
    const outline = points(area.geometry, geo, true);
    if (hidden.has(id(area.id) ?? "") || outline.length === 0) return false;
    const span = (axis: 0 | 1) => Math.max(...outline.map((point) => point[axis])) - Math.min(...outline.map((point) => point[axis]));
    return geo || (span(0) >= 1 && span(1) >= 1);
  }).map((area) => ({ id: area.id ?? null, name: area.name ?? null, shape_type: "polygon", geometry: area.geometry ?? null }));
}

/** The areas a zone stands for: its name is on the plan already. */
const areasOfZone = (zone: JsonObject): (string | null)[] => [id(zone.area_id), ...rows(zone.linked_areas).map((area) => id(area.id))];

export type VisiblePlan = {
  plan: JsonObject;
  geo: boolean;
  /** The zones of the plan, then the older areas no zone stands for. */
  zones: JsonObject[];
  markers: JsonObject[];
  tables: JsonObject[];
  frame: PlanFrame | null;
};

/** What the export page shows of a public plan answer with these hide settings, and the frame it fits. */
export function visiblePlan(answer: JsonValue, input: JsonObject): VisiblePlan {
  const map = asObject(answer);
  const plan = asObject(map.plan);
  const geo = plan.crs_mode !== "image";
  const hiddenZones = ids(input.hide_zone_ids);
  const hiddenMarkers = ids(input.hide_marker_ids);
  const ownZones = rows(map.zones).filter((zone) => !hiddenZones.has(id(zone.id) ?? ""));
  const older = olderAreas(map, geo, hiddenZones);
  const named = new Set(ownZones.flatMap(areasOfZone));
  const zones = [...ownZones, ...older.filter((area) => !named.has(id(area.id)))];
  const markers = rows(map.markers).filter((marker) => !hiddenMarkers.has(id(marker.id) ?? ""));
  // Tables of the festival and of this day only, as the page filters them.
  const owners = new Set([id(plan.event_id), id(input.event_id)]);
  const tables = input.hide_tables === true ? [] : rows(map.tables).filter((table) => owners.has(id(table.event_id)));
  if (!geo) {
    const frame: PlanFrame = { crs: "image", min_x: 0, min_y: 0, max_x: number(plan.image_width) ?? 1000, max_y: number(plan.image_height) ?? 1000 };
    return { plan, geo, zones, markers, tables, frame };
  }
  const all = [
    ...[...ownZones, ...older].flatMap((zone) => points(zone.geometry, true, zone.shape_type !== "polyline")),
    ...[...tables, ...markers].map((row) => position(row, true)).filter((point): point is [number, number] => point !== null),
  ];
  if (all.length === 0) return { plan, geo, zones, markers, tables, frame: null };
  const xs = all.map(([x]) => x);
  const ys = all.map(([, y]) => y);
  const frame: PlanFrame = { crs: "geo", min_x: Math.min(...xs), min_y: Math.min(...ys), max_x: Math.max(...xs), max_y: Math.max(...ys) };
  return { plan, geo, zones, markers, tables, frame: frame.max_x > frame.min_x && frame.max_y > frame.min_y ? frame : null };
}

type EventHead = { title: string | null };

/** The event of the call: it belongs to the selected club. */
async function readEvent(eventId: string, input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const event = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(eventId)}`, context }));
  if (id(event.club_id) !== id(input.club_id)) throw refusal(context, "VALIDATION_FAILED", "event_not_in_club", "Das Event gehört nicht zum gewählten Verein.");
  return event;
}

/** The plan as every guest reads it, or null when guests cannot open it. */
async function readPublicPlan(planId: string, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject | null> {
  try {
    return asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/public/map-plans/${encodeURIComponent(planId)}/map`, context }));
  } catch (error) {
    if (isConnectorError(error) && error.code === "NOT_FOUND") return null;
    throw error;
  }
}

const notPublic = (context: RequestContext) =>
  refusal(context, "CONFLICT", "plan_not_public", "Der Lageplan ist für Gäste noch nicht sichtbar.");

/**
 * One plan of the event, as guests see it. The plan lies on the event itself or on the festival the
 * event is a day of; a plan of another event would carry the wrong title.
 */
export async function onePlan(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<{ head: EventHead; answer: JsonObject }> {
  const event = await readEvent(required(input, "event_id"), input, client, context);
  const answer = await readPublicPlan(required(input, "plan_id"), client, context);
  if (!answer) throw notPublic(context);
  const owner = id(asObject(answer.plan).event_id);
  if (owner === null || (owner !== id(input.event_id) && owner !== id(event.parent_event_id))) {
    throw refusal(context, "VALIDATION_FAILED", "plan_not_of_event", "Der Lageplan gehört nicht zu diesem Event.");
  }
  // A parent of another club stays another club's plan.
  if (owner !== id(input.event_id)) await readEvent(owner, input, client, context);
  return { head: { title: text(event.title) }, answer };
}

/** Name and logo of the club as guests see them; the picture goes without them when they cannot be read. */
async function clubHead(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  try {
    const club = asObject(await client.request<JsonValue>({ method: "GET", service: "club", path: `/public/clubs/${encodeURIComponent(required(input, "club_id"))}/profile`, context }));
    return { name: text(club.name), logo_url: typeof club.logo_url === "string" && club.logo_url.startsWith("https://") ? club.logo_url : null };
  } catch {
    return { name: null, logo_url: null };
  }
}

/** The export page of the web app with the same hide settings (GelaendeplanExportPage.tsx). */
export function pagePath(input: JsonObject, planId: string): string {
  const query = new URLSearchParams({ plan: planId });
  const zones = [...ids(input.hide_zone_ids)];
  const markers = [...ids(input.hide_marker_ids)];
  if (zones.length > 0) query.set("hideZones", zones.join(","));
  if (markers.length > 0) query.set("hideMarkers", markers.join(","));
  if (input.hide_tables === true) query.set("hideTables", "1");
  if (input.hide_labels === true) query.set("hideLabels", "1");
  return `/club/${encodeURIComponent(required(input, "club_id"))}/event/${encodeURIComponent(required(input, "event_id"))}/gelaendeplan/export?${query}`;
}

export function planHead(plan: JsonObject): JsonObject {
  return { id: plan.id ?? null, name: text(plan.name), crs_mode: plan.crs_mode === "image" ? "image" : "geo" };
}

/** One call draws at most this many plans; each one is a page the browser on the user's computer has to load. */
const PLANS_PER_CALL = 20;

/** cai.plan.11 export: the plan named, or every plan of the event guests can open. */
export async function planExport(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const picture = (answer: JsonObject): JsonObject => {
    const plan = asObject(answer.plan);
    return { ...planHead(plan), frame: visiblePlan(answer, input).frame, page_path: pagePath(input, String(plan.id)) };
  };
  let title: string | null;
  let plans: JsonObject[];
  const skipped: JsonObject[] = [];
  if (typeof input.plan_id === "string") {
    const { head, answer } = await onePlan(input, client, context);
    title = head.title;
    plans = [picture(answer)];
  } else {
    title = text((await readEvent(required(input, "event_id"), input, client, context)).title);
    const listed = rows(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(required(input, "event_id"))}/map-plans`, context }));
    if (listed.length === 0) throw refusal(context, "VALIDATION_FAILED", "event_without_plan", "Das Event hat keinen Lageplan.");
    plans = [];
    for (const plan of listed) {
      const full = plans.length >= PLANS_PER_CALL;
      const answer = full ? null : await readPublicPlan(String(plan.id), client, context);
      if (answer) plans.push(picture(answer));
      else skipped.push({ id: plan.id ?? null, name: text(plan.name), cause: full ? "over_limit" : "not_public" });
    }
    if (plans.length === 0) throw notPublic(context);
  }
  return {
    event_id: input.event_id!, format: input.format!, aerial_image: input.aerial_image === true,
    head: { event_title: title, club: await clubHead(input, client, context) },
    plans, skipped,
  };
}
