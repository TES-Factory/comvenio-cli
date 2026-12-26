import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

/**
 * The versions of the guest-club contracts the event-service fulfils (event-festival-guest-clubs v6 § 6.7):
 * GET /events/{festival_id}/guest-capabilities, planners of the festival only. Planner and CLI write the
 * fields of a contract only when its version is reported; otherwise they stop before the first write with
 * "Dienst zu alt". A missing route (404) means nothing is there.
 */
export type GuestCapabilityKey = "guest_clubs" | "public_sections" | "catering" | "lageplan";
export type GuestCapabilities = Record<GuestCapabilityKey, string | null> & { view_codes_enabled: boolean };

const KEYS: readonly GuestCapabilityKey[] = ["guest_clubs", "public_sections", "catering", "lageplan"];
const VERSION = /^v([0-9]{1,3})(?:\.([0-9]{1,3}))?$/u;
export const NO_GUEST_CAPABILITIES: GuestCapabilities = Object.freeze({
  guest_clubs: null, public_sections: null, catering: null, lageplan: null, view_codes_enabled: false,
});
/** The reason and its sentence when the service does not report the needed version (§ 6.7). */
export const GUEST_SERVICE_TOO_OLD = "guest_service_too_old";
const TOO_OLD_MESSAGE = "Dienst zu alt: Der Festdienst kennt diese Angaben für Gastvereine noch nicht. Es wurde nichts geschrieben.";

/** Only the five keys, each version in its reviewed form ("v6", "v4.2"); anything else counts as not there. */
export function capabilitiesView(value: JsonValue): GuestCapabilities {
  const row = value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
  const out: GuestCapabilities = { ...NO_GUEST_CAPABILITIES };
  for (const key of KEYS) {
    const entry = row[key];
    out[key] = typeof entry === "string" && VERSION.test(entry) ? entry : null;
  }
  out.view_codes_enabled = row.view_codes_enabled === true;
  return out;
}

function parts(version: string | null): [number, number] | null {
  const match = version === null ? null : VERSION.exec(version);
  return match ? [Number(match[1]), Number(match[2] ?? 0)] : null;
}

/** Whether `reported` is at least `required` ("v4.2" >= "v4", "v6" >= "v6"). */
export function atLeast(reported: string | null, required: string): boolean {
  const have = parts(reported);
  const need = parts(required);
  if (!have || !need) return false;
  return have[0] > need[0] || (have[0] === need[0] && have[1] >= need[1]);
}

export async function readGuestCapabilities(festivalId: string, client: ComvenioApiClient, context: RequestContext): Promise<GuestCapabilities> {
  try {
    return capabilitiesView(await client.request<JsonValue>({
      method: "GET", service: "event", path: `/events/${encodeURIComponent(festivalId)}/guest-capabilities`, context,
    }));
  } catch (error) {
    // The route is missing on an older service: everything counts as not there (§ 6.7).
    if (isConnectorError(error) && error.code === "NOT_FOUND") return { ...NO_GUEST_CAPABILITIES };
    throw error;
  }
}

/** Stops before any write unless the service reports at least `version` for `key` (§ 6.7). */
export async function requireGuestCapability(
  festivalId: string,
  key: GuestCapabilityKey,
  version: string,
  client: ComvenioApiClient,
  context: RequestContext,
): Promise<void> {
  const capabilities = await readGuestCapabilities(festivalId, client, context);
  if (!atLeast(capabilities[key], version)) {
    throw createConnectorError({ code: "VALIDATION_FAILED", message: TOO_OLD_MESSAGE, request_id: context.request_id, retryable: false, detail: GUEST_SERVICE_TOO_OLD });
  }
}

/** The festival of an event: its parent for a festival day, else the event itself. */
export async function festivalRootId(eventId: string, client: ComvenioApiClient, context: RequestContext): Promise<string> {
  const event = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(eventId)}`, context });
  const row = event !== null && typeof event === "object" && !Array.isArray(event) ? event : {};
  return typeof row.parent_event_id === "string" && row.parent_event_id !== "" ? row.parent_event_id : eventId;
}

/** public-sections v4 § 1: the keys of a parade group that need the capability. */
export const ASSEMBLY_KEYS = ["assembly_at", "assembly_plan_id", "assembly_place_id"] as const;
/** catering v4.2 § 1: the keys of a meal that need the capability. */
export const MEAL_SERVICE_KEYS = ["service_area_id", "service_until", "guest_note"] as const;

const objects = (value: JsonValue | undefined) => (Array.isArray(value) ? value : [])
  .filter((item): item is Record<string, JsonValue> => item !== null && typeof item === "object" && !Array.isArray(item));

/** A parade set that names an assembly field or confirms dropped assembly groups. */
export function namesAssembly(input: Record<string, JsonValue>): boolean {
  return input.confirm_drop_assembly_group_ids !== undefined
    || objects(input.groups).some((group) => ASSEMBLY_KEYS.some((key) => group[key] !== undefined));
}

/** guest-clubs v6.1 § 7: the new keys of an invitation and of a change; a call without them goes as before. */
const INVITE_V61_KEYS = ["delivery", "reserved_seats", "allow_same_name"] as const;
const UPDATE_V61_KEYS = ["reserved_seats", "club_name", "cloth_color", "table_public", "public_consent", "club_agreed", "allow_same_name"] as const;
export const GUEST_CLUBS_BY_HAND = "v6.1";

/** Whether this write of cai.event.29 needs guest_clubs >= v6.1: always for enter, else only with a new key. */
export function namesByHandFields(operation: string, input: Record<string, JsonValue>): boolean {
  if (operation === "enter") return true;
  const names = operation === "invite" ? INVITE_V61_KEYS : operation === "update" ? UPDATE_V61_KEYS : [];
  const body = objects([(operation === "invite" ? input.guest_club : input.changes) ?? null])[0] ?? {};
  return names.some((key) => body[key] !== undefined);
}

/** An own-groups set that names the seats kept free (guest-clubs v6.1 § 2). */
export function namesReservedSeats(input: Record<string, JsonValue>): boolean {
  return objects(input.groups).some((group) => group.reserved_seats !== undefined);
}

/** A meals set that names a service field or confirms dropped meals. */
export function namesMealService(input: Record<string, JsonValue>): boolean {
  return input.confirm_drop_meal_ids !== undefined
    || objects(input.meals).some((meal) => MEAL_SERVICE_KEYS.some((key) => meal[key] !== undefined));
}
