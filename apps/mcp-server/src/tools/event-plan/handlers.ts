import type { ComvenioApiClient, ComvenioHttpMethod } from "@comvenio/comvenio-client";
import {
  checkEventCopyValues, createConnectorError, EVENT_COPY_ENTRIES, EVENT_COPY_VERSION, eventCopyHiddenReason, eventCopyVisibilityNotice,
  HOURS_INVALID_REASONS, isConnectorError, parseEventCopyServiceRefusal, planningWarnings, withPlanningWarnings, type JsonValue, type RequestContext,
} from "@comvenio/connector-contracts";

import { copyRefusalError } from "../../copy-refusal.ts";
import { fieldNotSavedError } from "../../field-not-saved.ts";
import { publicExternalSyncConfig, publicExternalSyncResult } from "../../run-reports.ts";
import { privateCalendarEvent, privateCalendarEvents, redactEventPlanValue } from "./privacy.ts";
import { rangeQuery, type LocalDateRange } from "./calendar.ts";
import { ASSEMBLY_KEYS, festivalRootId, GUEST_CLUBS_BY_HAND, namesAssembly, namesByHandFields, namesMealService, namesReservedSeats, readGuestCapabilities, requireGuestCapability, type GuestCapabilityKey } from "./guest-capabilities.ts";
import { FESTIVAL_REQUEST_CONTENT, GUEST_CLUB_READ_KEYS, HELD_REASONS, MEAL_OPTION_READ_FIELDS, MEAL_READ_FIELDS, MOMENT_FIELDS, PLACE_TEXT_NOTICE, PLAN_STAND_NOTICE, SCAFFOLD_MAX_ASSETS, SCAFFOLD_MAX_WARNINGS, SCAFFOLD_PHASES, UNRESOLVED_REASONS } from "./schemas.ts";
import { EVENT_CLUB_PREFLIGHT, K8_ACTION_DEFINITIONS } from "./definitions.ts";
import { neededWriterStage, writerStage } from "./scaffold-count.ts";
import { EVENT_DELETE, eventDeleteDryRun, eventDeletePath } from "./event-delete.ts";
import { FESTIVAL_SETUP, FESTIVAL_SETUP_SET, festivalSetupPath, festivalSetupReason, festivalSetupWrite } from "./festival-setup.ts";
import { confirmBreakQuery, PUBLIC_ADDRESS, publicAddressBody, publicAddressPath, publicAddressRefusal, publicAddressSet } from "./public-address.ts";
import {
  STUDIO_PUBLICATION_CONFIRM, STUDIO_PUBLICATION_LIST, STUDIO_PUBLICATION_PREVIEW, STUDIO_PUBLICATION_REJECT, STUDIO_PUBLICATION_SHOW,
  STUDIO_PUBLICATION_WITHDRAW, studioPublicationConfirm, studioPublicationList, studioPublicationPath, studioPublicationPreviewCreate,
  studioPublicationRefusal, studioPublicationReject, studioPublicationShow, studioPublicationsPath, studioPublicationWithdraw,
} from "./studio-publication.ts";
import { FESTIVAL_LEAD, festivalLeadGet, festivalLeadPath, festivalLeadSet } from "./festival-lead.ts";
import { ANNOUNCE, announceList, announceMine, announceSend, SUPPLY_REQUESTS, supplyAction, supplyList, supplyMine, supplyReport } from "./festival-durchsage.ts";
import { AREA_MERGE, areaMergeCompareView, areaMergePath, areaMergeReportView, areaMergeRequest, areaMergeRollbackView, areaMergeStatusView } from "./area-merge.ts";
import { boundStand, feedCount, feedDecisionView, feedModerationView, findFeedPost, requireFeedPost, requireFeedReports, requireImageReleasable, textOrNull } from "./feed-moderation.ts";
import { LABEL_RULE_SENTENCE, namesRoleType, readRoleTypes, roleTypeReview, roleTypesMissing, roleTypesPath, roleTypesUnavailable } from "./festival-role-types.ts";
import { planIllustrate } from "./plan-illustration.ts";
import { planCompose } from "./plan-labels.ts";
import { planExport } from "./plan-picture.ts";
import type { K8ActionId } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };
type PathBuilder = (input: JsonObject) => string;
type BodyBuilder = (input: JsonObject) => JsonValue | undefined;
type QueryBuilder = (input: JsonObject) => Record<string, string | string[]> | undefined;

interface RouteSpec {
  method: ComvenioHttpMethod;
  service: "event" | "supply" | "message" | "content" | "club";
  path: PathBuilder;
  body?: BodyBuilder;
  query?: QueryBuilder;
  deleted_id?: string;
  response?: (value: JsonValue, input: JsonObject, context: RequestContext) => JsonValue;
  /** 404 details that mean "nothing there yet": answered with null instead of NOT_FOUND. */
  empty_on?: readonly string[];
  /** Reads what the request needs before it is sent (fields are added to the input). */
  prepare?: (input: JsonObject, client: ComvenioApiClient, context: RequestContext) => Promise<JsonObject>;
  /** Sends the read version as If-Match (optimistic locking); undefined sends none. */
  if_match?: (input: JsonObject) => string | undefined;
  /** Sends If-None-Match: * when it answers true (create only, festival profile). */
  create_only?: (input: JsonObject) => boolean;
  /** Wraps the answer as { [key]: answer, version: ETag } so a later write can send it back. */
  versioned?: string;
  /**
   * The reason a 409 version_conflict of this route reaches the caller with: the bare code is the
   * tournament series' reviewed form and would name a series (public-tool-error V2_SENTENCES).
   */
  version_conflict?: string;
  /** Builds the answer from the body and the ETag itself (the page skeleton, its own fields). */
  with_etag?: (value: JsonValue, etag: string | null, input: JsonObject, carryoverLost: string | null | undefined) => JsonValue;
  /** The answer is a CSV file, not JSON: returned as text without the UTF-8 BOM. */
  csv?: { filename: string | ((input: JsonObject) => string); html?: (input: JsonObject) => boolean };
  /**
   * A 409 whose coded object is an answer for the caller (scope_changed with its preview):
   * returns what the caller gets, or undefined to keep the refusal.
   */
  on_conflict?: (detail: JsonValue, input: JsonObject, context: RequestContext) => JsonValue | undefined;
  /**
   * Renames a refusal of this route to its reviewed reason (same code, same "nothing written"
   * mark); undefined keeps the refusal as it is.
   */
  refusal_reason?: (detail: string, code: string) => string | undefined;
  /**
   * Replaces a refusal by its reviewed reason from the coded object of the answer (`{"detail": {"code": …}}`, any
   * status); undefined keeps it (festival-areas v1: counts of a day, the festival root of an area).
   */
  coded_refusal?: (coded: JsonValue, error: unknown, context: RequestContext, input: JsonObject) => Error | undefined;
  /** Replaces a refusal of this route by the connector's own error (event-copy v1 § 5.2); undefined keeps it. */
  refusal?: (error: unknown, input: JsonObject, context: RequestContext) => Error | undefined;
  /** Adds a second read to the shaped answer (the planner's venue, event-weather-proxy v1.1 § 6). */
  /**
   * Reads more than one route for one answer (the page's programme over its festival days); used
   * instead of the single request, after `prepare`. Only for reads.
   */
  run?: (input: JsonObject, client: ComvenioApiClient, context: RequestContext, bound?: JsonObject, idempotencyKey?: string | null) => Promise<JsonValue>;
  /** Runs after the response mapping; `raw` is the service answer before it. */
  after?: (answer: JsonValue, input: JsonObject, client: ComvenioApiClient, context: RequestContext, raw: JsonValue) => Promise<JsonValue>;
}

function record(value: JsonValue): JsonObject {
  if (value === null || Array.isArray(value) || typeof value !== "object") throw new Error("Die validierte K8-Eingabe ist kein Objekt.");
  return value;
}

function asObject(value: JsonValue): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function object(input: JsonObject, key: string): JsonObject {
  const value = input[key];
  if (value === null || Array.isArray(value) || typeof value !== "object") throw new Error(`Die validierte K8-Eingabe enthält kein Objekt ${key}.`);
  return value;
}

function string(input: JsonObject, key: string): string {
  const value = input[key];
  if (typeof value !== "string") throw new Error(`Die validierte K8-Eingabe enthält kein ${key}.`);
  return value;
}

function without(input: JsonObject, keys: readonly string[]): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([key]) => !keys.includes(key)));
}

function nested(key: string, merge: BodyBuilder | null = null): BodyBuilder {
  return (input) => ({ ...object(input, key), ...(merge ? record(merge(input) ?? {}) : {}) });
}

function direct(excluded: readonly string[] = ["operation", "club_id", "confirmation"]): BodyBuilder {
  return (input) => without(input, excluded);
}

function range(input: JsonObject): LocalDateRange {
  return object(input, "range") as LocalDateRange;
}

/** Same UTC date and time one year later; 29 February becomes 28 February. */
export function oneYearLater(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error("Die Startzeit des Events ist ungültig.");
  const next = new Date(date.getTime());
  next.setUTCFullYear(date.getUTCFullYear() + 1);
  if (next.getUTCMonth() !== date.getUTCMonth()) next.setUTCDate(0);
  return next.toISOString();
}

/** A version as the caller sees it: without W/ and quotes (simulation 2026-12-07, S5). */
export function plainVersion(etag: string | null): string | null {
  if (etag === null) return null;
  const value = etag.trim().replace(/^W\//u, "").replace(/^"(.*)"$/u, "$1");
  return value === "" ? null : value;
}

/** The If-Match value: quoted exactly once, whether the caller sends it raw or quoted. */
export function quotedVersion(version: string): string {
  return `"${plainVersion(version) ?? ""}"`;
}

const WRITE_HINTS = {
  given_version: "Auf die mitgegebene Fassung geschrieben.",
  current_state: "Ohne mitgegebene Fassung auf den aktuellen Stand geschrieben.",
  unprotected: "Der Festdienst prüft noch keine Fassungen: ohne Schutz vor gleichzeitigen Änderungen geschrieben.",
} as const;

/** UUIDs compared case-insensitively: the schema keeps the caller's spelling (finding 6). */
function sameId(left: JsonValue | undefined, right: JsonValue | undefined): boolean {
  return typeof left === "string" && typeof right === "string" && left.toLowerCase() === right.toLowerCase();
}

/** A refusal before any write; the reason is a reviewed code with its fixed public sentence. */
function refusal(context: RequestContext, code: "CONFLICT" | "NOT_FOUND" | "VALIDATION_FAILED", reason: string, message: string) {
  return createConnectorError({ code, message, request_id: context.request_id, retryable: false, detail: reason });
}

/**
 * Read-back of the fields of homepage-datenanker v1.5 (§ 2.1, § 4.1, § 9 step 4): a change counts as
 * saved only when a read after the write shows each sent field with the value the service keeps
 * (text trimmed, blank = none, colour in lower case, ids in any case). An older service drops an
 * unknown field silently; then the CLI must not report it as saved. The write itself happened, so
 * the refusal is no "nothing written": the other fields of the same change are saved.
 */
type ReadBackKind = "text" | "color" | "id" | "value";
const V15_FIELDS: Readonly<Record<string, ReadBackKind>> = {
  day_title: "text", day_color: "color", day_image_file_id: "id", day_image_alt: "text", day_image_credit: "text", day_image_kind: "value",
  image_kind: "value", place_text: "text", public_stand_date: "value",
};
function kept(kind: ReadBackKind, sent: JsonValue, stored: JsonValue | undefined): boolean {
  // A read that does not carry the field confirms nothing, also not a deleted value: an answer
  // without the key (an older service, a reader without the field) is no null (v1.5.3, codex 5).
  if (stored === undefined) return false;
  const now = stored;
  if (sent === null) return now === null;
  if (kind === "text") return typeof sent === "string" && (sent.trim() === "" ? now === null : now === sent.trim());
  if (kind === "color" || kind === "id") return typeof sent === "string" && typeof now === "string" && now.toLowerCase() === sent.toLowerCase();
  return now === sent;
}
/** The v1.5 fields of `changes` that `stored` does not show as sent (empty when nothing was sent). */
function notKept(changes: JsonObject, stored: JsonObject): string[] {
  return Object.keys(changes).filter((name) => V15_FIELDS[name] !== undefined && !kept(V15_FIELDS[name]!, changes[name]!, stored[name]));
}
const sentV15 = (changes: JsonObject) => Object.keys(changes).some((name) => V15_FIELDS[name] !== undefined);
/**
 * Reads the object back when v1.5 fields were sent and throws field_not_saved unless all of them
 * are kept; a failed read is no confirmation either.
 */
async function readBack(changes: JsonObject, context: RequestContext, read: () => Promise<JsonObject | null>): Promise<void> {
  if (!sentV15(changes)) return;
  let stored: JsonObject | null;
  try {
    stored = await read();
  } catch {
    stored = null;
  }
  const missing = stored === null ? Object.keys(changes).filter((name) => V15_FIELDS[name] !== undefined) : notKept(changes, stored);
  if (missing.length > 0) {
    throw fieldNotSavedError(context, missing);
  }
}

function optionalString(input: JsonObject, key: string): string | undefined {
  const value = input[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * The festival (or festival day) must belong to the selected club: the service checks only the
 * person's rights, which may also cover another club (codex 2026-12-07, finding 2).
 */
async function festivalOfClub(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const fest = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(string(input, "event_id"))}`, context }));
  if (!sameId(fest.club_id, input.club_id)) {
    throw refusal(context, "VALIDATION_FAILED", "festival_not_in_club", "Das Fest gehört nicht zum gewählten Verein.");
  }
  return input;
}

/**
 * The read that binds a write to the selected club. A private event of another creator (or a
 * template) may be closed to the person although the write is allowed. When the refusal says
 * that the event-service guards writes by X-Expected-Club-Id, the CLI does not judge and the
 * service decides; a service without the guard keeps the refusal (contract
 * event-write-club-guard v1 § 3.2, stage A). Null means "not readable, the service checks".
 */
async function readForClubCheck(path: string, client: ComvenioApiClient, context: RequestContext, writesToGuard = true): Promise<JsonObject | null> {
  // Only a write that goes to the event-service itself may be left to its guard: the menu
  // assignment writes to supply, which has none (codex event-write-club-guard build round).
  let guarded = false;
  try {
    return asObject(await client.request<JsonValue>({ method: "GET", service: "event", path, context, on_club_guard: (value) => { guarded = value; } }));
  } catch (error) {
    if (writesToGuard && guarded && isConnectorError(error) && (error.code === "PERMISSION_DENIED" || error.code === "NOT_FOUND")) return null;
    throw error;
  }
}

/**
 * Any event the call writes on must belong to the selected club: the service checks only the
 * person's rights, which may also cover another club. Runs for every operation whose definition
 * declares the event read as preflight and that brings no check of its own (handover 2026-12-07).
 */
async function eventOfClub(input: JsonObject, client: ComvenioApiClient, context: RequestContext, writesToGuard = true): Promise<JsonObject> {
  const event = await readForClubCheck(`/events/${encodeURIComponent(string(input, "event_id"))}`, client, context, writesToGuard);
  if (event && !sameId(event.club_id, input.club_id)) {
    throw refusal(context, "VALIDATION_FAILED", "event_not_in_club", "Das Event gehört nicht zum gewählten Verein.");
  }
  return input;
}

/**
 * instantiate creates the new event in the template's club, not in the one the call names: the
 * template must belong to the selected club (codex Altbefunde 2026-12-07, finding 2).
 */
async function templateOfClub(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const template = await readForClubCheck(`/events/${encodeURIComponent(string(input, "template_id"))}`, client, context);
  if (template && !sameId(template.club_id, input.club_id)) {
    throw refusal(context, "VALIDATION_FAILED", "event_not_in_club", "Das Event gehört nicht zum gewählten Verein.");
  }
  return input;
}

/** The attribution line of a geocoded coordinate (event-weather-proxy v1.1 § 3, § 6). */
export const VENUE_ATTRIBUTION = "Koordinate ermittelt mit Nominatim · © OpenStreetMap-Mitwirkende (https://www.openstreetmap.org/copyright)";
const VENUE_ADDRESS_FIELDS = { venue_street: 200, venue_postal_code: 20, venue_city: 120 } as const;
const VENUE_COORD_SOURCES = new Set(["geocoded", "manual"]);
const VENUE_GEOCODE_STATES = new Set(["ok", "not_found", "failed", "busy"]);

/** Thrown for an answer of GET …/venue that is not an EventVenueRead; handled like a failed read. */
class VenueReadInvalid extends Error {}

/**
 * Only the reviewed fields of GET /events/{event_id}/venue (v1.1 § 1.1), checked as EventVenueRead:
 * an answer that does not match is a failed read, never an empty venue (codex CLI 2026-12-08,
 * finding 4). The attribution is built from the checked source: the line for a geocoded
 * coordinate, null otherwise.
 */
function venueOf(value: JsonValue): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new VenueReadInvalid();
  const row = value as JsonObject;
  const optionalText = (name: string, ok: (text: string) => boolean): JsonValue => {
    const field = row[name];
    if (field === null || field === undefined) return null;
    if (typeof field !== "string" || !ok(field)) throw new VenueReadInvalid();
    return field;
  };
  const coordinate = (name: string, limit: number): JsonValue => {
    const field = row[name];
    if (field === null || field === undefined) return null;
    if (typeof field !== "number" || !Number.isFinite(field) || Math.abs(field) > limit) throw new VenueReadInvalid();
    return field;
  };
  const venue: JsonObject = {};
  for (const [name, max] of Object.entries(VENUE_ADDRESS_FIELDS)) venue[name] = optionalText(name, (text) => [...text].length <= max);
  venue.venue_country = optionalText("venue_country", (text) => /^[A-Z]{2}$/u.test(text));
  venue.venue_lat = coordinate("venue_lat", 90);
  venue.venue_lng = coordinate("venue_lng", 180);
  if ((venue.venue_lat === null) !== (venue.venue_lng === null)) throw new VenueReadInvalid();
  venue.venue_coord_source = optionalText("venue_coord_source", (text) => VENUE_COORD_SOURCES.has(text));
  venue.venue_geocode_status = optionalText("venue_geocode_status", (text) => VENUE_GEOCODE_STATES.has(text));
  venue.venue_geocoded_at = optionalText("venue_geocoded_at", (text) =>
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u.test(text) && !Number.isNaN(Date.parse(text)));
  if (typeof row.venue_revision !== "number" || !Number.isSafeInteger(row.venue_revision) || row.venue_revision < 0) throw new VenueReadInvalid();
  venue.venue_revision = row.venue_revision;
  venue.attribution = venue.venue_coord_source === "geocoded" && venue.venue_lat !== null ? VENUE_ATTRIBUTION : null;
  return venue;
}

async function withVenue(
  answer: JsonValue,
  input: JsonObject,
  client: ComvenioApiClient,
  context: RequestContext,
  leaveOut: (error: unknown) => boolean,
  fallback?: null,
): Promise<JsonValue> {
  let venue: JsonValue | undefined;
  try {
    venue = venueOf(await client.request({ method: "GET", service: "event", path: `/events/${string(input, "event_id")}/venue`, context }));
  } catch (error) {
    if (error instanceof VenueReadInvalid) {
      // A malformed answer is a failed read: show leaves the venue out, update says null.
      venue = fallback;
    } else {
      if (!leaveOut(error)) throw error;
      venue = fallback;
    }
  }
  return venue === undefined ? answer : { ...asObject(answer), venue };
}

/**
 * The venue is read only for an event of the selected club: the service checks manage_events at
 * the event itself, so a planner of two clubs would otherwise read the other club's address in
 * this club's context (codex CLI 2026-12-08, finding 1).
 */
function eventOfSelectedClub(raw: JsonValue, input: JsonObject): boolean {
  const row = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return typeof row.club_id === "string" && sameId(row.club_id, input.club_id);
}

function declaresEventPreflight(actionId: K8ActionId, operation: string): boolean {
  const definition = K8_ACTION_DEFINITIONS[actionId]?.operations[operation];
  return definition?.backend_routes.some((item) => item.method === "GET" && item.purpose === "preflight"
    && item.normalized_path_template === EVENT_CLUB_PREFLIGHT) ?? false;
}

/**
 * The guest club's own row (v2 § 2): read with mine?club_id and bound to the selected club. A
 * service that names no invited_club_id is refused: rows of another club the person also manages
 * would pass otherwise (codex 2026-12-07, finding 1).
 */
async function ownGuestClubRow(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const rows = await client.request<JsonValue>({
    method: "GET", service: "event", context,
    path: `/events/${encodeURIComponent(string(input, "event_id"))}/guest-clubs/mine`,
    query: { club_id: string(input, "club_id") },
  });
  const row = Array.isArray(rows) ? rows.map(asObject).find((item) => sameId(item.id, input.guest_club_id)) : undefined;
  if (!row || typeof row.invited_club_id !== "string" || !sameId(row.invited_club_id, input.club_id)) {
    throw refusal(context, "NOT_FOUND", "festival_guest_club_not_in_club", "Diese Einladung gehört nicht zum gewählten Verein.");
  }
  return row;
}

/** The guest club's own row as the guest club may see it: contacts masked, the host's notice whole. */
function selfView(value: JsonValue): JsonObject {
  const row = asObject(value);
  return {
    ...record(redactEventPlanValue(row)),
    ...(row.privacy_notice !== undefined ? { privacy_notice: row.privacy_notice } : {}),
  };
}

const key = (actionId: K8ActionId, operation: string) => `${actionId}:${operation}`;
const specs = new Map<string, RouteSpec>();
const add = (actionId: K8ActionId, operation: string, spec: RouteSpec) => specs.set(key(actionId, operation), spec);
const fixed = (path: string): PathBuilder => () => path;
const by = (prefix: string, field: string, suffix = ""): PathBuilder => (input) => `${prefix}${encodeURIComponent(string(input, field))}${suffix}`;
const simple = (
  actionId: K8ActionId,
  operation: string,
  method: ComvenioHttpMethod,
  path: PathBuilder,
  options: Partial<Omit<RouteSpec, "method" | "path">> = {},
) => add(actionId, operation, { method, service: "event", path, ...options });

simple("cai.event.01.list", "list", "GET", by("/events/club/", "club_id"), {
  query: (input) => ({ ...rangeQuery(range(input)), ...(typeof input.view === "string" ? { view: input.view } : {}), ...(typeof input.complexity === "string" ? { complexity: input.complexity } : {}) }),
  response: (value, input, context) => ({
    items: privateCalendarEvents(value, range(input).timezone),
    range: input.range!,
    limit: input.limit!,
    cursor: null,
    capability_version: context.capability_version,
  }),
});
simple("cai.event.02.show", "show", "GET", by("/events/", "event_id"), {
  response: (value, _input, context) => privateCalendarEvent(value, context.timezone),
  // Without manage_events, or for an event of another club, the venue is left out without an error (v1.1 § 6).
  after: (answer, input, client, context, raw) => eventOfSelectedClub(raw, input)
    ? withVenue(answer, input, client, context, (error) => isConnectorError(error) && error.code === "PERMISSION_DENIED")
    : Promise.resolve(answer),
});
simple("cai.event.03.create", "create", "POST", fixed("/events/"), { body: nested("event", (input) => ({ club_id: string(input, "club_id") })) });
/** The image reasons of a festival day: the same content-service check as an area image (v1.5 § 4.1). */
function dayImageReason(detail: string, code: string): string | undefined {
  if (code === "CONFLICT" && detail === "design_check_unavailable") return "day_image_check_unavailable";
  if (code === "VALIDATION_FAILED" && /^day_image_invalid(?::|$)/u.test(detail)) {
    const reason = detail.slice("day_image_invalid: ".length);
    return (AREA_IMAGE_REASONS as readonly string[]).includes(reason) ? `day_image_invalid: ${reason}` : "day_image_invalid";
  }
  return undefined;
}
simple("cai.event.04.update", "update", "PATCH", by("/events/", "event_id"), {
  body: nested("changes"),
  refusal_reason: dayImageReason,
  // Only after a PATCH with venue fields; the write already happened, so a failed read leaves
  // venue null instead of turning the answer into an error that invites a second write.
  // The stored result of a repeat carries no venue (domain-runtime STORED_RESULT, finding 2).
  // Festival day fields (v1.5 § 4.1) count as saved only after the event is read back.
  after: async (answer, input, client, context, raw) => {
    await readBack(object(input, "changes"), context, async () =>
      asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(string(input, "event_id"))}`, context })));
    return Object.keys(object(input, "changes")).some((name) => name.startsWith("venue_"))
      ? (eventOfSelectedClub(raw, input) ? withVenue(answer, input, client, context, () => true, null) : { ...asObject(answer), venue: null })
      : answer;
  },
});
simple("cai.event.05.publish", "publish", "PATCH", by("/events/", "event_id"), { body: (input) => ({ status: "confirmed", ...(input.make_public === true ? { visibility_scope: "public" } : {}) }) });
simple("cai.event.06.delete", "delete", "DELETE", by("/events/", "event_id"), { deleted_id: "event_id" });

const template = "cai.event.07.template_list_create_clone_instantiate" as const;
simple(template, "list", "GET", (i) => `/events/club/${string(i, "club_id")}/templates`);
simple(template, "create", "POST", fixed("/events/"), { body: nested("template", (i) => ({ club_id: string(i, "club_id"), is_template: true })) });
simple(template, "clone", "POST", by("/events/", "event_id", "/clone-as-template"), { body: (i) => typeof i.title === "string" ? { title: i.title } : undefined });
simple(template, "instantiate", "POST", by("/events/", "template_id", "/event-from-template"), { prepare: templateOfClub, body: nested("instance") });

const series = "cai.event.08.series_list_show_create_materialize_promote_recurring_promote_yearly_n" as const;
simple(series, "list", "GET", by("/event-series/by-club/", "club_id"));
simple(series, "show", "GET", by("/event-series/", "series_id"));
// The event-service reads the department of a series as default_department_id.
const seriesBody = (values: JsonObject): JsonObject => {
  const { department_id: department, ...rest } = values;
  return department === undefined ? rest : { ...rest, default_department_id: department };
};
simple(series, "create", "POST", fixed("/event-series/"), { body: (i) => ({ club_id: string(i, "club_id"), ...seriesBody(object(i, "series")) }) });
simple(series, "update", "PATCH", by("/event-series/", "series_id"), { body: (i) => seriesBody(object(i, "changes")) });
simple(series, "delete", "DELETE", by("/event-series/", "series_id"), { deleted_id: "series_id" });
simple(series, "materialize", "POST", by("/event-series/", "series_id", "/materialize"), { body: (i) => { const window = rangeQuery(range(i)); return { window_start: window.start!, window_end: window.end! }; } });
simple(series, "materialize_next", "POST", by("/event-series/", "series_id", "/materialize-next"), { body: (i) => ({ start_time: string(i, "start_time") }) });
simple(series, "promote_recurring", "POST", by("/events/", "event_id", "/promote-to-recurring-series"), { body: nested("recurrence") });
simple(series, "promote_yearly", "POST", by("/events/", "event_id", "/promote-to-yearly-series"), { body: nested("recurrence") });
simple(series, "assign_series", "POST", by("/events/", "event_id", "/assign-to-series"), { body: (i) => ({ series_id: string(i, "series_id") }) });

const area = "cai.event.09.area_list_add_show_update_delete_bulk_copy" as const;
simple(area, "list", "GET", by("/events/areas/by-event/", "event_id"));
simple(area, "add", "POST", fixed("/events/areas/"), { body: nested("area", (i) => ({ event_id: string(i, "event_id"), club_id: string(i, "club_id") })) });
simple(area, "show", "GET", by("/events/areas/", "area_id"));
/** content-service reasons of an area image (homepage-datenanker v1.4 § 1.2, event-service area_image.py). */
export const AREA_IMAGE_REASONS = ["datei_fremd", "datei_nicht_fertig", "datei_privat", "datei_ordner", "datei_typ", "v4_stufe"] as const;
/**
 * The refusals of PATCH …/areas/{area_id} by their reviewed reasons: the 503 of the image check is
 * the image's own (the bare design_check_unavailable names the page skeleton); the 422 of a changed
 * old column at an area whose hours moved to /hours names the area id, so only the code passes
 * (v1.4.2 § 2); an image reason the CLI does not know is cut to the code.
 */
function areaUpdateReason(detail: string, code: string): string | undefined {
  if (code === "CONFLICT" && detail === "design_check_unavailable") return "area_image_check_unavailable";
  if (code === "VALIDATION_FAILED" && /^area_hours_migrated(?::|$)/u.test(detail)) return "area_hours_migrated";
  if (code === "VALIDATION_FAILED" && /^area_image_invalid(?::|$)/u.test(detail)) {
    const reason = detail.slice("area_image_invalid: ".length);
    return (AREA_IMAGE_REASONS as readonly string[]).includes(reason) ? `area_image_invalid: ${reason}` : "area_image_invalid";
  }
  return undefined;
}
simple(area, "update", "PATCH", by("/events/areas/", "area_id"), {
  body: nested("changes"), refusal_reason: areaUpdateReason,
  // image_kind (v1.5 § 3.4) counts as saved only after the area is read back.
  after: async (answer, input, client, context) => {
    await readBack(object(input, "changes"), context, async () =>
      asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/areas/${encodeURIComponent(string(input, "area_id"))}`, context })));
    return answer;
  },
});
simple(area, "delete", "DELETE", by("/events/areas/", "area_id"), { deleted_id: "area_id" });
simple(area, "bulk", "POST", fixed("/events/areas/bulk"), { body: (i) => ({ club_id: string(i, "club_id"), event_id: string(i, "event_id"), areas: i.areas! }) });
// area-color-palette v1 § 0, § 5: the service copies the named areas (source_area_ids); until
// 2026-12-11 the action sent source_event_id, which the service does not know. Sent unchanged.
simple(area, "copy", "POST", fixed("/events/areas/copy-to-events"), {
  prepare: (input, client, context) => copyOfClub(input, client, context),
  body: (i) => ({ source_area_ids: i.source_area_ids!, target_event_ids: i.target_event_ids! }),
});
/**
 * copy names source areas and target events from outside: each source area's event and each target
 * event must belong to the selected club before anything is written (the service checks only the
 * person's rights, which may also cover another club).
 */
async function copyOfClub(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const ids = (key: string) => (Array.isArray(input[key]) ? input[key] : []).filter((id): id is string => typeof id === "string");
  for (const areaId of new Set(ids("source_area_ids").map((id) => id.toLowerCase()))) await areaOfClub({ ...input, area_id: areaId }, client, context);
  for (const eventId of new Set(ids("target_event_ids").map((id) => id.toLowerCase()))) await eventOfClub({ ...input, event_id: eventId }, client, context);
  return input;
}
/**
 * An area names no event: it is read first, and its event must belong to the selected club. The
 * service checks only the person's rights, which may also cover another club.
 */
async function areaOfClub(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const row = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/areas/${encodeURIComponent(string(input, "area_id"))}`, context }));
  if (typeof row.event_id !== "string") throw refusal(context, "NOT_FOUND", "area_not_found", "Diesen Bereich gibt es nicht.");
  await eventOfClub({ ...input, event_id: row.event_id }, client, context);
  return input;
}
/**
 * One opening window as the planner reads it (EventAreaHoursRead). fest-planungswarnungen v1 § 3.2,
 * § 8.2: warnings per window with the CLI's own texts; missing when the service sent none.
 */
function hoursView(value: JsonValue): JsonObject {
  const row = asObject(value);
  const text = (field: JsonValue | undefined): JsonValue => typeof field === "string" ? field : null;
  const warnings = planningWarnings(row.warnings);
  return {
    id: row.id ?? null, area_id: row.area_id ?? null, day: text(row.day), opens_at: text(row.opens_at), closes_at: text(row.closes_at), note: text(row.note),
    ...(warnings !== undefined ? { warnings: warnings as JsonValue[] } : {}),
  };
}
const hoursList = (value: JsonValue): JsonValue[] => Array.isArray(value) ? value.map(hoursView) : [];
/**
 * fest-planungswarnungen v1 § 7, § 8.4: the service refuses the windows with "hours_invalid: <grund>";
 * a reason this CLI does not know is cut to the bare code, which has its own sentence.
 */
function hoursSetReason(detail: string, code: string): string | undefined {
  if (code !== "VALIDATION_FAILED" || !/^hours_invalid(?::|$)/u.test(detail)) return undefined;
  const reason = detail.slice("hours_invalid: ".length);
  return (HOURS_INVALID_REASONS as readonly string[]).includes(reason) ? `hours_invalid: ${reason}` : "hours_invalid";
}
/**
 * § 8.5: the CLI's own check of end <= start, before any request, names the same reason and sentence
 * as the service for the first such window. The other three reasons only the service decides.
 */
function hoursInOrder(input: JsonObject, context: RequestContext, key = "hours"): void {
  const list = input[key];
  const windows = Array.isArray(list) ? list.map(asObject) : [];
  if (windows.some((window) => !(Date.parse(String(window.closes_at)) > Date.parse(String(window.opens_at))))) {
    throw refusal(context, "VALIDATION_FAILED", "hours_invalid: ende_vor_beginn", "Das Ende muss nach dem Beginn liegen.");
  }
}
simple(area, "hours_show", "GET", by("/events/areas/", "area_id", "/hours"), { prepare: areaOfClub, response: hoursList });
// festival-areas v1 § 2.3, § 2.4, § 8: the day rows of an area of a merged festival; the answers pass as the service
// stored them (K28: the write is read back from its own answer, schemas.ts daySaved, dayHoursSaved).
const dayPath = (suffix: string): PathBuilder => (i) => `/events/areas/${encodeURIComponent(string(i, "area_id"))}${suffix}/${encodeURIComponent(string(i, "day_event_id"))}`;
simple(area, "days_show", "GET", by("/events/areas/", "area_id", "/days"), { prepare: areaOfClub, response: (value) => value });
simple(area, "day_set", "PUT", dayPath("/days"), {
  prepare: areaOfClub,
  body: (i) => ({ is_active: i.is_active!, public_text: i.public_text ?? null, version: i.version ?? null }),
  response: (value) => value,
});
simple(area, "hours_set", "PUT", by("/events/areas/", "area_id", "/hours"), {
  prepare: (input, client, context) => {
    hoursInOrder(input, context);
    return areaOfClub(input, client, context);
  },
  body: (i) => ({ hours: Array.isArray(i.hours) ? i.hours : [] }),
  response: hoursList,
  refusal_reason: hoursSetReason,
});
simple(area, "hours_day_set", "PUT", dayPath("/hours/days"), {
  prepare: (input, client, context) => {
    hoursInOrder(input, context, "windows");
    return areaOfClub(input, client, context);
  },
  body: (i) => ({ windows: Array.isArray(i.windows) ? i.windows : [], version: i.version ?? null }),
  response: (value) => value,
  refusal_reason: hoursSetReason,
});

/**
 * festival-areas v1 § 2.3, § 2.4, § 3, § 4, menu-sold-out-staff v1.1 § 3: the codes of the services' refusals at the
 * day routes, as the reviewed reasons area_day_<code> (fixed sentences in public-errors.ts). The prefix keeps a bare
 * word of another service from taking these sentences. pruefung_nicht_moeglich of the supply-service is the reviewed
 * bare reason of the staff check and stays as it is there (supplyRoute).
 */
export const AREA_DAY_CODES: readonly string[] = [
  "fest_nicht_umgestellt", "bereich_gehoert_zum_fest", "text_leer", "stand_veraltet", "tag_hat_eintraege", "pruefung_nicht_moeglich",
  "tag_nicht_im_fest", "bereich_tag_inaktiv", "bereich_nicht_im_fest", "bereich_name_vergeben", "tagesroute_verwenden", "tag_noetig",
  "tag_passt_nicht", "karte_nicht_am_tag", "fest_wird_umgestellt", "bereich_zusammengefuehrt",
];
const AREA_DAY_CODE_SET: ReadonlySet<string> = new Set(AREA_DAY_CODES);
const AREA_DAY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const areaDayCode = (word: string, supplyRoute: boolean): string | undefined =>
  AREA_DAY_CODE_SET.has(word) && !(supplyRoute && word === "pruefung_nicht_moeglich") ? word : undefined;
const areaDayRenamed = (error: unknown, context: RequestContext, detail: string): Error | undefined => {
  if (!isConnectorError(error)) return undefined;
  return createConnectorError({
    code: error.code, message: error.message, request_id: context.request_id, retryable: error.retryable, detail,
    ...(error.nothing_written === true ? { nothing_written: true as const } : {}),
  });
};
/** A counted number of a day as a plain count; anything else "?" (not countable, never read as 0). */
const dayCount = (value: JsonValue | undefined): string => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 1_000_000 ? String(value) : "?";
/** The reviewed reason of a coded refusal: with the counts of a day (tag_hat_eintraege) or the festival root (bereich_gehoert_zum_fest). */
function areaDayCoded(supplyRoute: boolean): NonNullable<RouteSpec["coded_refusal"]> {
  return (coded, error, context) => {
    const word = typeof asObject(coded).code === "string" ? String(asObject(coded).code) : "";
    if (areaDayCode(word, supplyRoute) === undefined) return undefined;
    const object = asObject(coded);
    let detail = `area_day_${word}`;
    if (word === "tag_hat_eintraege" && object.counts !== null && typeof object.counts === "object" && !Array.isArray(object.counts)) {
      const counts = asObject(object.counts);
      detail += ` (fenster: ${dayCount(counts.windows)}, programm: ${dayCount(counts.program)}, aufgaben: ${dayCount(counts.tasks)}, schichten: ${dayCount(counts.shifts)}, karten: ${dayCount(counts.menus_own)})`;
    } else if (word === "bereich_gehoert_zum_fest" && typeof object.festival_id === "string" && AREA_DAY_UUID.test(object.festival_id)) {
      detail += ` (fest: ${object.festival_id.toLowerCase()})`;
    }
    return areaDayRenamed(error, context, detail);
  };
}
/** A refusal that came as a plain code (no coded object): the reviewed reason of the same word. */
const areaDayReason = (supplyRoute: boolean, own?: (detail: string, code: string) => string | undefined) => (detail: string, code: string): string | undefined => {
  const named = own?.(detail, code);
  if (named !== undefined) return named;
  const word = detail.split(/[\s(:]/u)[0] ?? "";
  return areaDayCode(word, supplyRoute) !== undefined ? `area_day_${word}` : undefined;
};

const assignment = "cai.event.10.assignment_list_add_remove_clear" as const;
simple(assignment, "list", "GET", by("/events/areas/", "area_id", "/assignments"));
// festival-areas v1 § 3.6: the day of a team entry (null or missing = every day); "remove" names the day it ends,
// "clear" a day or alle_tage explicitly (the service answers 422 tag_noetig at a merged festival otherwise).
simple(assignment, "add", "POST", by("/events/areas/", "area_id", "/assign-member"), {
  body: (i) => ({ club_id: i.club_id!, event_id: i.event_id!, event_area_id: i.area_id!, member_id: i.member_id!, ...(i.day_event_id !== undefined ? { day_event_id: i.day_event_id } : {}) }),
});
simple(assignment, "remove", "DELETE", (i) => `/events/areas/${string(i, "area_id")}/assign-member/${string(i, "member_id")}`, {
  deleted_id: "member_id", query: (i) => (typeof i.day_event_id === "string" ? { day_event_id: i.day_event_id } : undefined),
});
simple(assignment, "clear", "DELETE", by("/events/areas/", "area_id", "/assignments"), {
  deleted_id: "area_id",
  query: (i): Record<string, string> | undefined => (typeof i.day_event_id === "string" ? { day_event_id: i.day_event_id } : i.alle_tage === true ? { alle_tage: "true" } : undefined),
});

const crudGroup = (
  actionId: K8ActionId,
  parentName: string,
  entityName: string,
  base: string,
  entityBase: string,
  payloadKey: string,
) => {
  simple(actionId, "list", "GET", by(base, parentName));
  simple(actionId, "add", "POST", by(base, parentName), { body: nested(payloadKey) });
  simple(actionId, "update", entityName === "note_id" ? "PUT" : "PATCH", by(entityBase, entityName), { body: nested("changes") });
  simple(actionId, "delete", "DELETE", by(entityBase, entityName), { deleted_id: entityName });
};
crudGroup("cai.event.11.lead_list_add_update_delete", "area_id", "lead_id", "/events/areas/", "/events/areas/leads/", "lead");
crudGroup("cai.event.12.area_note_list_add_update_delete", "area_id", "note_id", "/events/areas/", "/events/areas/notes/", "note");
// The two parent collections use explicit suffixes.
specs.get(key("cai.event.11.lead_list_add_update_delete", "list"))!.path = by("/events/areas/", "area_id", "/leads");
specs.get(key("cai.event.11.lead_list_add_update_delete", "add"))!.path = by("/events/areas/", "area_id", "/leads");
specs.get(key("cai.event.12.area_note_list_add_update_delete", "list"))!.path = by("/events/areas/", "area_id", "/notes");
specs.get(key("cai.event.12.area_note_list_add_update_delete", "list"))!.query = (i) => ({ limit: String(i.limit), offset: String(i.offset) });
specs.get(key("cai.event.12.area_note_list_add_update_delete", "add"))!.path = by("/events/areas/", "area_id", "/notes");
// EventAreaLeadCreate needs the club (from OAuth) and the area of the lead (checked against the path);
// without them every add ended in 422 (simulation on DEV, 2026-12-11). The service names the label
// title; role is the connector's former name of it.
const leadLabelAsTitle = (lead: JsonObject): JsonObject => {
  const { role, ...rest } = lead;
  return role === undefined || "title" in rest ? rest : { ...rest, title: role };
};
specs.get(key("cai.event.11.lead_list_add_update_delete", "add"))!.body = (i) => ({
  ...leadLabelAsTitle(object(i, "lead")), club_id: string(i, "club_id"), event_area_id: string(i, "area_id"),
});
specs.get(key("cai.event.11.lead_list_add_update_delete", "update"))!.body = (i) => leadLabelAsTitle(object(i, "changes"));

crudGroup("cai.event.13.program_list_add_update_delete_reorder", "event_id", "item_id", "/events/", "/events/program-items/", "item");
specs.get(key("cai.event.13.program_list_add_update_delete_reorder", "list"))!.path = by("/events/", "event_id", "/program-items");
specs.get(key("cai.event.13.program_list_add_update_delete_reorder", "add"))!.path = by("/events/", "event_id", "/program-items");
// The event-service needs the club and the area of a programme item (EventProgramItemCreate);
// without them every add ended in 422 (vereinsjahr simulation on DEV, 2026-12-05).
specs.get(key("cai.event.13.program_list_add_update_delete_reorder", "add"))!.body = nested("item", (i) => ({ club_id: string(i, "club_id") }));
/**
 * event-live-status v1 § 3: the planner answer names a start without an end (ende_fehlt, set by the
 * event-service). The CLI says the planner's sentence at add and update; an answer without the
 * field (a service before v1) gets no hint: the CLI does not compute it itself.
 */
const PROGRAM_END_MISSING = "Ohne Ende zeigt die Festseite nicht, dass dieser Punkt gerade läuft.";
/**
 * fest-planungswarnungen v1 § 3.1, § 8.2: the planner answer of a programme item carries warnings;
 * the CLI shows them with its own texts (an unknown code as "unbekannt") and computes none.
 */
const programItem = (raw: JsonValue): JsonValue => withPlanningWarnings(redactEventPlanValue(raw));
const programAnswer = (raw: JsonValue): JsonValue => {
  // The same redaction as every other answer of the event plan (no user ids of the planners).
  const value = programItem(raw);
  if (value === null || typeof value !== "object" || Array.isArray(value) || value.ende_fehlt !== true) return value;
  return { ...value, hint: PROGRAM_END_MISSING };
};
specs.get(key("cai.event.13.program_list_add_update_delete_reorder", "list"))!.response = (raw) => Array.isArray(raw) ? raw.map(programItem) : programItem(raw);
specs.get(key("cai.event.13.program_list_add_update_delete_reorder", "add"))!.response = programAnswer;
specs.get(key("cai.event.13.program_list_add_update_delete_reorder", "update"))!.response = programAnswer;
/**
 * place_text (v1.5 § 2.1): the service answers the write with the stored item (there is no read of
 * one item by its id), so that answer is the read-back. The fixed privacy sentence comes with it.
 * 422 program_place_with_area: a place text together with an area of its own.
 */
const programPlace = (key_: string) => async (answer: JsonValue, input: JsonObject, _client: ComvenioApiClient, context: RequestContext, raw: JsonValue): Promise<JsonValue> => {
  const changes = object(input, key_);
  await readBack(changes, context, async () => asObject(raw));
  return "place_text" in changes && changes.place_text !== null ? { ...asObject(answer), place_text_notice: PLACE_TEXT_NOTICE } : answer;
};
const programPlaceReason = (detail: string, code: string) =>
  code === "VALIDATION_FAILED" && /^program_place_with_area(?::|$)/u.test(detail) ? "program_place_with_area" : undefined;
specs.get(key("cai.event.13.program_list_add_update_delete_reorder", "add"))!.after = programPlace("item");
specs.get(key("cai.event.13.program_list_add_update_delete_reorder", "update"))!.after = programPlace("changes");
specs.get(key("cai.event.13.program_list_add_update_delete_reorder", "add"))!.refusal_reason = programPlaceReason;
specs.get(key("cai.event.13.program_list_add_update_delete_reorder", "update"))!.refusal_reason = programPlaceReason;
// EventProgramItemReorder wants [{id, sort_order}]; item_ids carries the new order (gaps of 10 leave room).
simple("cai.event.13.program_list_add_update_delete_reorder", "reorder", "PUT", by("/events/", "event_id", "/program-items/reorder"), {
  body: (i) => ({ items: (i.item_ids as string[]).map((id, index) => ({ id, sort_order: (index + 1) * 10 })) }),
});
crudGroup("cai.event.14.contact_list_add_update_delete", "event_id", "contact_id", "/events/", "/events/contacts/", "contact");
specs.get(key("cai.event.14.contact_list_add_update_delete", "list"))!.path = by("/events/", "event_id", "/contacts");
specs.get(key("cai.event.14.contact_list_add_update_delete", "add"))!.path = by("/events/", "event_id", "/contacts");
// EventContactCreate needs the club (from OAuth) and the area of the contact.
specs.get(key("cai.event.14.contact_list_add_update_delete", "add"))!.body = nested("contact", (i) => ({ club_id: string(i, "club_id") }));

const resource = "cai.event.15.resource_list_add_set_remove_link_show_link_update_link_delete_usage_u" as const;
simple(resource, "list", "GET", by("/events/", "event_id", "/resources"));
simple(resource, "add", "POST", by("/events/", "event_id", "/resources"), { body: (i) => ({ targets: [object(i, "resource")] }) });
simple(resource, "set", "PUT", by("/events/", "event_id", "/resources"), { body: (i) => ({ targets: i.resources! }) });
simple(resource, "remove", "DELETE", by("/events/", "event_id", "/resources"), { query: (i) => ({ target_type: string(i, "target_type"), target_id: string(i, "target_id") }), deleted_id: "target_id" });
simple(resource, "link_show", "GET", by("/event-resource-links/", "link_id"));
simple(resource, "link_update", "PATCH", by("/event-resource-links/", "link_id"), { body: nested("changes") });
simple(resource, "link_delete", "DELETE", by("/event-resource-links/", "link_id"), { deleted_id: "link_id" });
simple(resource, "usage", "GET", fixed("/events/resource-usage/"), { query: (i) => ({ target_type: string(i, "target_type"), target_id: string(i, "target_id"), ...rangeQuery(range(i)), ...(typeof i.status === "string" ? { statuses: i.status } : {}) }) });
simple(resource, "usage_batch", "POST", fixed("/events/resource-usage/batch"), { body: (i) => ({ targets: i.targets!, ...rangeQuery(range(i)) }) });

const attachment = "cai.event.16.attachment_list_show_add_update_delete" as const;
simple(attachment, "list", "GET", by("/events/", "event_id", "/attachments"), { query: (i) => typeof i.attachment_type === "string" ? { attachment_type: i.attachment_type } : undefined });
simple(attachment, "show", "GET", by("/events/attachments/", "attachment_id"));
/** Names of the event-service: the linked record is attachment_id, the description is note. */
const attachmentBody = ({ file_id, description, ...rest }: JsonObject): JsonObject => ({
  ...rest,
  ...(file_id === undefined ? {} : { attachment_id: file_id }),
  ...(description === undefined ? {} : { note: description }),
});
simple(attachment, "add", "POST", by("/events/", "event_id", "/attachments"), {
  body: (i) => ({ event_id: i.event_id!, club_id: i.club_id!, ...attachmentBody(object(i, "attachment")) }),
});
simple(attachment, "update", "PATCH", by("/events/attachments/", "attachment_id"), { body: (i) => attachmentBody(object(i, "changes")) });
simple(attachment, "delete", "DELETE", by("/events/attachments/", "attachment_id"), { deleted_id: "attachment_id" });

const tag = "cai.event.17.tag_category_and_assignment_workflows" as const;
simple(tag, "category_list", "GET", by("/events/tags/category/by-club/", "club_id"));
simple(tag, "category_show", "GET", by("/events/tags/category/", "category_id"));
simple(tag, "category_add", "POST", fixed("/events/tags/category"), { body: nested("category", (i) => ({ club_id: i.club_id! })) });
simple(tag, "category_update", "PATCH", by("/events/tags/category/", "category_id"), { body: nested("changes") });
simple(tag, "category_delete", "DELETE", by("/events/tags/category/", "category_id"), { deleted_id: "category_id" });
simple(tag, "tag_list", "GET", (i) => `/events/tags/by-club/${string(i, "club_id")}${typeof i.category_id === "string" ? `/by-category/${i.category_id}` : ""}`);
simple(tag, "tag_show", "GET", by("/events/tags/", "tag_id"));
simple(tag, "tag_add", "POST", fixed("/events/tags/"), { body: nested("tag", (i) => ({ club_id: i.club_id! })) });
simple(tag, "tag_update", "PATCH", by("/events/tags/", "tag_id"), { body: nested("changes") });
simple(tag, "tag_delete", "DELETE", by("/events/tags/", "tag_id"), { deleted_id: "tag_id" });
simple(tag, "assigned", "GET", (i) => `/events/tags/assigned-tags/by-event/${string(i, "event_id")}/by-club/${string(i, "club_id")}`);
simple(tag, "assignment_list", "GET", by("/events/tags/assign/by-event/", "event_id"));
simple(tag, "assign", "POST", fixed("/events/tags/assign"), { body: (i) => ({ event_id: i.event_id!, tag_id: i.tag_id!, club_id: i.club_id! }) });
simple(tag, "unassign", "DELETE", by("/events/tags/assign/", "assignment_id"), { deleted_id: "assignment_id" });
simple(tag, "clear", "DELETE", by("/events/tags/assign/by-event/", "event_id"), { deleted_id: "event_id" });

const sponsor = "cai.event.18.sponsor_and_sponsor_program_workflows" as const;
simple(sponsor, "link_list", "GET", by("/events/", "event_id", "/sponsor-links"));
simple(sponsor, "link_add", "POST", by("/events/", "event_id", "/sponsor-links"), { body: nested("link", (input) => ({ club_id: string(input, "club_id") })) });
simple(sponsor, "link_delete", "DELETE", by("/events/sponsor-links/", "link_id"), { deleted_id: "link_id" });
/**
 * link_update names the link: the event of the call must belong to the selected club, and the link
 * to that event. Otherwise a planner of two clubs could change a link of the other club.
 */
async function sponsorLinkOfEvent(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  await eventOfClub(input, client, context);
  const rows = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(string(input, "event_id"))}/sponsor-links`, context });
  if (Array.isArray(rows) && rows.map(asObject).some((row) => sameId(row.id, input.link_id))) return input;
  throw refusal(context, "NOT_FOUND", "sponsor_link_not_in_event", "Diese Sponsor-Verknüpfung gehört nicht zu diesem Event.");
}
/** The link as the planner's list shows it after the write (v1.5 § 6.1 read-back). */
async function sponsorLinkRow(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject | null> {
  const rows = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(string(input, "event_id"))}/sponsor-links`, context });
  return Array.isArray(rows) ? rows.map(asObject).find((row) => sameId(row.id, input.link_id)) ?? null : null;
}
simple(sponsor, "link_update", "PATCH", by("/events/sponsor-links/", "link_id"), {
  prepare: sponsorLinkOfEvent, body: nested("changes"),
  after: async (answer, input, client, context) => {
    await readBack(object(input, "changes"), context, () => sponsorLinkRow(input, client, context));
    return answer;
  },
});
simple(sponsor, "tier_list", "GET", by("/events/", "event_id", "/sponsor-tier-mappings"));
simple(sponsor, "tier_add", "POST", by("/events/", "event_id", "/sponsor-tier-mappings"), { body: nested("mapping") });
simple(sponsor, "tier_update", "PATCH", by("/events/sponsor-tier-mappings/", "mapping_id"), { body: nested("changes") });
simple(sponsor, "tier_delete", "DELETE", by("/events/sponsor-tier-mappings/", "mapping_id"), { deleted_id: "mapping_id" });
simple(sponsor, "tier_sync", "POST", by("/events/", "event_id", "/sponsor-tier-mappings/sync"));
simple(sponsor, "program_by_sponsor", "GET", by("/events/sponsor-links/", "link_id", "/program-items"));
simple(sponsor, "program_by_item", "GET", by("/events/program-items/", "item_id", "/sponsor-links"));
simple(sponsor, "program_add", "POST", by("/events/sponsor-links/", "link_id", "/program-items"), { body: (i) => ({ program_item_id: i.item_id! }) });
simple(sponsor, "program_delete", "DELETE", (i) => `/events/sponsor-links/${string(i, "link_id")}/program-items/${string(i, "item_id")}`, { deleted_id: "item_id" });

const invitation = "cai.event.19.invitation_and_club_invitation_workflows" as const;
simple(invitation, "member_mine", "GET", fixed("/events/invitations/my-invitations"));
simple(invitation, "member_list", "GET", by("/events/invitations/by-event/", "event_id"));
simple(invitation, "member_show", "GET", by("/events/invitations/", "invitation_id"));
simple(invitation, "member_add", "POST", fixed("/events/invitations/"), { body: nested("invitation", (i) => ({ club_id: i.club_id! })) });
for (const [operation, path, ids] of [
  ["member_add_groups", "/events/invitations/invite-groups", "group_ids"],
  ["member_add_departments", "/events/invitations/invite-departments", "department_ids"],
  ["member_add_org_groups", "/events/invitations/invite-organization-groups", "organization_group_ids"],
] as const) simple(invitation, operation, "POST", fixed(path), { body: (i) => ({ event_id: i.event_id!, club_id: i.club_id!, [ids]: i[ids]! }) });
simple(invitation, "member_update", "PATCH", by("/events/invitations/", "invitation_id"), { body: nested("changes") });
simple(invitation, "member_status", "PATCH", by("/events/invitations/status/", "invitation_id"), { body: (i) => ({ status: i.status! }) });
simple(invitation, "member_delete", "DELETE", by("/events/invitations/", "invitation_id"), { deleted_id: "invitation_id" });
simple(invitation, "member_notified", "GET", by("/events/invitations/by-event/", "event_id", "/notified"));
simple(invitation, "club_list", "GET", by("/events/club-invitations/by-event/", "event_id"));
simple(invitation, "club_attending", "GET", by("/events/club-invitations/by-event/", "event_id", "/attending"));
simple(invitation, "club_incoming", "GET", by("/events/club-invitations/by-invited-club/", "club_id"));
simple(invitation, "club_accepted", "GET", by("/events/club-invitations/by-invited-club/", "club_id", "/accepted"), { query: (i) => i.range ? rangeQuery(range(i)) : undefined });
simple(invitation, "club_show", "GET", by("/events/club-invitations/", "invitation_id"));
simple(invitation, "club_add", "POST", fixed("/events/club-invitations/"), { body: direct() });
simple(invitation, "club_external", "POST", fixed("/club-event-invitations/external"), { body: direct() });
simple(invitation, "club_self_join", "POST", fixed("/events/club-invitations/self-join"), { body: (i) => ({ event_id: i.event_id!, club_id: i.club_id! }) });
simple(invitation, "club_update", "PATCH", by("/events/club-invitations/", "invitation_id"), { body: direct(["operation", "club_id", "invitation_id", "confirmation"]) });
simple(invitation, "club_respond", "PATCH", by("/events/club-invitations/", "invitation_id", "/respond"), { body: direct(["operation", "club_id", "invitation_id", "confirmation"]) });
simple(invitation, "club_delete", "DELETE", by("/events/club-invitations/", "invitation_id"), { deleted_id: "invitation_id" });

const registration = "cai.event.20.registration_list_add_stats_show_update_adjust_delete_aggregate" as const;
simple(registration, "list", "GET", by("/events/", "event_id", "/attendee-registrations"));
simple(registration, "add", "POST", by("/events/", "event_id", "/attendee-registrations"), { body: nested("registration") });
simple(registration, "stats", "GET", by("/events/", "event_id", "/attendee-stats"));
simple(registration, "show", "GET", by("/event-attendee-registrations/", "registration_id"));
simple(registration, "update", "PATCH", by("/event-attendee-registrations/", "registration_id"), { body: nested("changes") });
// EventAttendeeRegistrationAdminAdjust names the fields admin_adjustment_count/_reason (was 422 on every call).
simple(registration, "adjust", "PATCH", by("/event-attendee-registrations/", "registration_id", "/admin-adjust"), {
  body: (i) => ({ admin_adjustment_count: i.participant_count!, admin_adjustment_reason: i.reason ?? null }),
});
simple(registration, "delete", "DELETE", by("/event-attendee-registrations/", "registration_id"), { deleted_id: "registration_id" });
simple(registration, "aggregate", "GET", by("/club-event-invitations/", "invitation_id", "/aggregate"));

const design = "cai.event.22.design_theme_and_asset_workflows" as const;
// No theme yet is no error (NOT_FOUND until 2026-12-06).
simple(design, "theme_show", "GET", by("/events/", "event_id", "/design/theme"), { empty_on: ["No design theme configured"] });
simple(design, "theme_set", "PUT", by("/events/", "event_id", "/design/theme"), { body: nested("theme", (i) => ({ event_id: i.event_id!, club_id: i.club_id! })) });
simple(design, "theme_delete", "DELETE", by("/events/", "event_id", "/design/theme"), { deleted_id: "event_id" });
simple(design, "asset_list", "GET", by("/events/", "event_id", "/design/assets"));
simple(design, "asset_delete", "DELETE", (i) => `/events/${string(i, "event_id")}/design/assets/${string(i, "asset_id")}`, { deleted_id: "asset_id" });

const copy = "cai.event.23.copy_set_reset" as const;
const copyDefaults = "cai.club.41.event_copy_defaults" as const;

/**
 * event-copy v1 § 5.2: the values are checked against the CLI's copy of the directory before any
 * request, also before the club check of the event; a refusal sends nothing.
 */
function copyChecked(input: JsonObject, context: RequestContext): void {
  const refusal = checkEventCopyValues(object(input, "values"));
  if (refusal) throw copyRefusalError(context, refusal);
}

/** § 2.1 Nr. 5, § 3: the 422 of the event-service or club-service as the connector's own refusal. */
function copyServiceRefusal(error: unknown, _input: JsonObject, context: RequestContext): Error | undefined {
  if (!isConnectorError(error) || error.code !== "VALIDATION_FAILED" || typeof error.detail !== "string") return undefined;
  const refusal = parseEventCopyServiceRefusal(error.detail);
  return refusal ? copyRefusalError(context, refusal) : undefined;
}

/**
 * A text of the directory in the club's language (AGENTS.md): no source file references of the web app
 * (`Hero.tsx:125`, `:722-728`), no internal field names. The meaning stays; only the evidence goes.
 */
export function copyKundenText(text: string): string {
  return text
    .replace(/\s*\([^()]*?(?:\.tsx|`:\d)[^()]*?\)/g, "")
    .replace(/`[^`]*\.tsx[^`]*`/g, "")
    .replace(/`:\d[^`]*`/g, "")
    .replace(/\s*\([^()]*?(?:homepage-datenanker|event-copy|event-seite-geruest)[^()]*?\)/g, "")
    .replace(/`is_sponsored = false`/g, "nicht als bezahlte Werbung gekennzeichnet")
    .replace(/`supporter`/g, "Förderer")
    .replace(/`feature_profile`/g, "Module des Fests")
    .replace(/`config\.title`/g, "Titel des Abschnitts")
    .replace(/\s+([,;.)])/g, "$1")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/[,;]\s*$/g, "")
    .trim();
}

/**
 * § 5.1: the entries of the copy; ort is a prefix of standard_orte, herkunft exact. Shown in the club's
 * language (AGENTS.md): without `standard_leser` (file and line of the web app) and without file
 * references in `bedingung` and `ohne_text`; an unreachable fixed reader reads "die Standardseite zeigt ihn nicht".
 */
function copyKeys(input: JsonObject): JsonValue {
  const ort = typeof input.ort === "string" ? input.ort : null;
  const herkunft = typeof input.herkunft === "string" ? input.herkunft : null;
  const eintraege = EVENT_COPY_ENTRIES.filter((entry) =>
    (ort === null || entry.standard_orte.some((place) => place.startsWith(ort)))
    && (herkunft === null || entry.herkunft === herkunft))
    .map(({ standard_leser: _leser, ...entry }) => ({
      ...entry,
      bedingung: entry.herkunft === "unerreichbar"
        ? "Copy-Slot im Gerüst; die Standardseite zeigt ihn nicht"
        : copyKundenText(entry.bedingung),
      ohne_text: copyKundenText(entry.ohne_text),
    }));
  return { fassung: EVENT_COPY_VERSION, anzahl: eintraege.length, eintraege: structuredClone(eintraege) as unknown as JsonValue };
}

/**
 * § 5.3, § 5.4: each stored value with "anzeigbar" / "nicht anzeigbar" and, where the service names
 * it, "sichtbar: <wo>" / "derzeit nicht sichtbar (<Grund>)". The service's fields stay unchanged; the
 * texts are the club's own (no redaction of the map).
 */
function copyListAnswer(value: JsonValue): JsonValue {
  const answer = asObject(value);
  const rows = Array.isArray(answer.eintraege) ? answer.eintraege : [];
  return {
    ...answer,
    eintraege: rows.map((item) => {
      const row = asObject(item);
      const key = typeof row.schluessel === "string" ? row.schluessel : "";
      const wo = Array.isArray(row.wo) ? row.wo.filter((place): place is string => typeof place === "string") : [];
      const shown: JsonObject = { ...row, anzeige: row.anzeigbar === true ? "anzeigbar" : "nicht anzeigbar" };
      if (typeof row.sichtbar === "boolean") {
        shown.sichtbarkeit = row.sichtbar
          ? `sichtbar: ${wo.join(", ")}`
          : `derzeit nicht sichtbar (${row.anzeigbar === true || row.hinweis !== undefined ? eventCopyHiddenReason(row.hinweis, key, "de") : "nicht anzeigbar"})`;
      }
      return shown;
    }),
  };
}

/**
 * § 2.1 Nr. 6, § 5.2: the answer of set keeps `sichtbarkeit` unchanged and adds one notice per entry:
 * a warning for a form that is saved but not visible now, the information "ausgeblendet", or the
 * matching place. Never an error. An older service without sichtbarkeit adds nothing.
 */
function copySetAnswer(value: JsonValue): JsonValue {
  const answer = asObject(value);
  if (!Array.isArray(answer.sichtbarkeit)) return answer;
  const hinweise = answer.sichtbarkeit.flatMap((row) => {
    const notice = eventCopyVisibilityNotice(asObject(row), "de");
    return notice ? [notice as unknown as JsonValue] : [];
  });
  return { ...answer, hinweise };
}

/**
 * A stored value of the club stage as its typed answer shows it (BUG da6abb50): plain values, a list
 * or a flat object of plain values unchanged; anything nested deeper as its JSON text.
 */
const plainValue = (value: JsonValue) => value === null || ["string", "number", "boolean"].includes(typeof value);
function copyValueShown(value: JsonValue): JsonValue {
  if (plainValue(value)) return value;
  if (Array.isArray(value)) return value.every(plainValue) ? value : JSON.stringify(value);
  return Object.values(value as JsonObject).every(plainValue) ? value : JSON.stringify(value);
}
function copyDefaultsList(value: JsonValue): JsonValue {
  const answer = asObject(copyListAnswer(value));
  const rows = Array.isArray(answer.eintraege) ? answer.eintraege : [];
  return { ...answer, eintraege: rows.map((row) => ({ ...asObject(row), wert: copyValueShown(asObject(row).wert ?? null) })) };
}
const copyDefaultsMap = (value: JsonValue): JsonValue =>
  Object.fromEntries(Object.entries(asObject(value)).map(([key, entry]) => [key, copyValueShown(entry)]));

/** An older service has no …/zuruecksetzen: FastAPI answers the POST on the DELETE path with 405. */
const oldServiceWithoutReset = (error: unknown) =>
  isConnectorError(error) && error.code === "VALIDATION_FAILED" && error.detail === "Method Not Allowed";
const deletableName = (name: string) => name.length >= 1 && name.length <= 100 && !name.includes("/");

/**
 * § 2.1 Nr. 7, § 5.2: reset sends every name (keys, or key as before) to …/zuruecksetzen and answers
 * { entfernt, fehlten }. An event-service before event-copy v1 has only DELETE …/{key}: then each name
 * goes by DELETE (404 = fehlte), so reset keeps working there; names DELETE cannot address keep the 405.
 */
async function copyReset(input: JsonObject, client: ComvenioApiClient, context: RequestContext, service: "event" | "club", base: string): Promise<JsonValue> {
  const names = Array.isArray(input.keys) ? input.keys.filter((name): name is string => typeof name === "string") : [string(input, "key")];
  try {
    const answer = asObject(await client.request<JsonValue>({ method: "POST", service, path: `${base}/zuruecksetzen`, body: { schluessel: names }, context }));
    return { entfernt: answer.entfernt ?? [], fehlten: answer.fehlten ?? [] };
  } catch (error) {
    if (service !== "event" || !oldServiceWithoutReset(error) || !names.every(deletableName)) throw error;
    const entfernt: string[] = [];
    const fehlten: string[] = [];
    for (const name of [...new Set(names)]) {
      try {
        await client.request({ method: "DELETE", service, path: `${base}/${encodeURIComponent(name)}`, context });
        entfernt.push(name);
      } catch (deleteError) {
        if (isConnectorError(deleteError) && deleteError.code === "NOT_FOUND") fehlten.push(name);
        else throw deleteError;
      }
    }
    return { entfernt, fehlten };
  }
}

// § 5.1: no request at all.
add(copy, "keys", { method: "GET", service: "event", path: fixed("/event-copy-keys"), run: async (input) => copyKeys(input) });
// § 2.5, § 5.3: the stored values of the event of the selected club.
simple(copy, "list", "GET", by("/events/", "event_id", "/public-hub-copy"), {
  prepare: (input, client, context) => eventOfClub(input, client, context, false),
  response: copyListAnswer,
});
// The event-service takes the map under `copy` (PublicHubCopyPatch; homepage-datenanker v1.5.2 § 2.3).
simple(copy, "set", "PATCH", by("/events/", "event_id", "/public-hub-copy"), {
  prepare: async (input, client, context) => {
    copyChecked(input, context);
    return eventOfClub(input, client, context);
  },
  body: (i) => ({ copy: i.values! }),
  refusal: copyServiceRefusal,
  response: copySetAnswer,
});
simple(copy, "reset", "POST", by("/events/", "event_id", "/public-hub-copy/zuruecksetzen"), {
  prepare: (input, client, context) => eventOfClub(input, client, context),
  run: (input, client, context) => copyReset(input, client, context, "event", `/events/${encodeURIComponent(string(input, "event_id"))}/public-hub-copy`),
});

// event-copy v1 § 3, § 5.4: the club stage, a default for all event pages of the club; the club is the
// one of the sign-in (the tool set binds club_id to it). Same check before sending as cai.event.23 set.
const clubCopy = (i: JsonObject) => `/clubs/${encodeURIComponent(string(i, "club_id"))}/event-copy-defaults`;
add(copyDefaults, "list", { method: "GET", service: "club", path: (i) => `${clubCopy(i)}/eintraege`, response: copyDefaultsList });
add(copyDefaults, "set", {
  method: "PATCH", service: "club", path: clubCopy,
  prepare: async (input, _client, context) => {
    copyChecked(input, context);
    return input;
  },
  body: (i) => object(i, "values"),
  refusal: copyServiceRefusal,
  response: copyDefaultsMap,
});
add(copyDefaults, "reset", {
  method: "POST", service: "club", path: (i) => `${clubCopy(i)}/zuruecksetzen`,
  run: (input, client, context) => copyReset(input, client, context, "club", clubCopy(input)),
});

const dj = "cai.event.24.dj_settings_and_request_workflows" as const;
// Vertrag event-dj-admin-read v1 (Tom 2026-12-06): the manager paths; the public ones
// answered NOT_FOUND for a draft, a non-public event or one without public_dj.
simple(dj, "settings", "GET", by("/events/", "event_id", "/dj/settings"));
simple(dj, "requests", "GET", by("/events/", "event_id", "/dj/requests"));
simple(dj, "settings_set", "PATCH", by("/events/", "event_id", "/dj/settings"), { body: direct(["operation", "club_id", "event_id"]) });
simple(dj, "request_status", "PATCH", by("/events/dj/requests/", "request_id", "/status"), { body: (i) => ({ status: i.status! }) });
simple(dj, "reset", "POST", by("/events/", "event_id", "/dj/requests/reset"));

const sync = "cai.event.25.external_sync_workflows" as const;
// BUG 7b331d46: a sync run reports exception texts in errors, only their number passes.
const syncConfig = { response: (value: JsonValue) => publicExternalSyncConfig(redactEventPlanValue(value)) };
const syncResult = { response: (value: JsonValue) => publicExternalSyncResult(redactEventPlanValue(value)) };
simple(sync, "list", "GET", by("/external-team-syncs/by-club/", "club_id"), syncConfig);
simple(sync, "add", "POST", fixed("/external-team-syncs/"), { body: nested("sync", (i) => ({ club_id: i.club_id! })), ...syncConfig });
simple(sync, "show", "GET", by("/external-team-syncs/", "sync_id"), syncConfig);
simple(sync, "update", "PATCH", by("/external-team-syncs/", "sync_id"), { body: nested("changes"), ...syncConfig });
simple(sync, "delete", "DELETE", by("/external-team-syncs/", "sync_id"), { deleted_id: "sync_id" });
simple(sync, "matches", "GET", by("/external-team-syncs/", "sync_id", "/matches"));
simple(sync, "run", "POST", by("/external-team-syncs/sync/", "club_id"), syncResult);
simple(sync, "stats", "GET", by("/external-team-syncs/stats/", "club_id"));
simple(sync, "provider_run", "POST", by("/external-team-syncs/sync/by-provider/", "provider_id"), syncResult);

const instance = "cai.event.26.instance_previous_next_compare_clone_next" as const;
// The first or last instance of a series has no neighbour: null, not NOT_FOUND (2026-12-06).
simple(instance, "previous", "GET", by("/events/", "event_id", "/previous-instance"), { empty_on: ["No previous instance in series"] });
simple(instance, "next", "GET", by("/events/", "event_id", "/next-instance"), { empty_on: ["No next instance in series"] });
// The service compares with the previous instance of the series (/series-compare); the
// path /compare/{other} never existed and always ended in NOT_FOUND (until 2026-12-06).
simple(instance, "compare", "GET", by("/events/", "event_id", "/series-compare"));
// The event-service has no /clone-next (the branch always failed until 2026-12-06): the next
// edition comes from the event's yearly series (materialize-next, full copy of its template).
// Without start_time it is the same date and time one year later.
simple(instance, "clone_next", "POST", by("/event-series/", "series_id", "/materialize-next"), {
  prepare: async (input, client, context) => {
    const event = record(await client.request({ method: "GET", service: "event", path: `/events/${encodeURIComponent(string(input, "event_id"))}`, context }));
    // The next edition lands in the series' club: the event must belong to the selected one
    // (codex Altbefunde 2026-12-07, finding 2).
    if (!sameId(event.club_id, input.club_id)) {
      throw refusal(context, "VALIDATION_FAILED", "event_not_in_club", "Das Event gehört nicht zum gewählten Verein.");
    }
    const seriesId = typeof event.series_id === "string" ? event.series_id : null;
    const series = seriesId
      ? record(await client.request({ method: "GET", service: "event", path: `/event-series/${encodeURIComponent(seriesId)}`, context }))
      : null;
    if (!seriesId || series?.series_type !== "YEARLY_TEMPLATE") {
      throw createConnectorError({ code: "VALIDATION_FAILED", message: "Das Event gehört zu keiner Jahresserie.", request_id: context.request_id, retryable: false, detail: "event_not_in_yearly_series" });
    }
    return { ...input, series_id: seriesId, start_time: typeof input.start_time === "string" ? input.start_time : oneYearLater(string(event, "start_time")) };
  },
  body: (i) => ({ start_time: string(i, "start_time") }),
});

const child = "cai.event.27.child_list_create_invitation_summary" as const;
simple(child, "list", "GET", by("/events/", "event_id", "/children"));
// The event-service takes EventCreate for a festival day, where department_id is required, but the
// action and its documentation leave it out: without it the day takes the festival's department,
// read in the same club check that runs anyway (found 2026-12-09 on DEV, a 422 before).
simple(child, "create", "POST", by("/events/", "event_id", "/children"), {
  prepare: async (input, client, context) => {
    const festival = await readForClubCheck(`/events/${encodeURIComponent(string(input, "event_id"))}`, client, context);
    if (festival && !sameId(festival.club_id, input.club_id)) {
      throw refusal(context, "VALIDATION_FAILED", "event_not_in_club", "Das Event gehört nicht zum gewählten Verein.");
    }
    const day = object(input, "child");
    if (typeof day.department_id === "string") return input;
    const department = festival ? optionalString(festival, "department_id") : undefined;
    if (!department) {
      throw refusal(context, "VALIDATION_FAILED", "child_department_missing", "Das Fest hat keine Abteilung: bitte child.department_id angeben.");
    }
    return { ...input, child: { ...day, department_id: department } };
  },
  body: nested("child", (i) => ({ club_id: i.club_id! })),
});
simple(child, "invitation_summary", "GET", by("/events/", "event_id", "/child-invitation-summary"));

const menu = "cai.event.28.menu_list_assign_unassign" as const;
simple(menu, "list", "GET", by("/menu/events/", "event_id", "/menus"), { service: "supply" });
simple(menu, "assign", "POST", fixed("/menu/events/menus"), { service: "supply", body: direct() });
simple(menu, "unassign", "DELETE", by("/menu/events/menus/", "event_menu_id"), { service: "supply", deleted_id: "event_menu_id" });
/**
 * The card must be one of the named event's cards, and the event the selected club's: the
 * supply-service checks only the person's right at the card's club (lageplan-3d v2 § 4.4).
 */
async function eventMenuOfEvent(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  // The write goes to supply, which has no club guard: the event read must answer (codex event-write-club-guard).
  await eventOfClub(input, client, context, false);
  const cards = await client.request<JsonValue>({ method: "GET", service: "supply", path: `/menu/events/${encodeURIComponent(string(input, "event_id"))}/menus`, context });
  const card = Array.isArray(cards) ? cards.map(asObject).find((item) => sameId(item.id, input.event_menu_id)) : undefined;
  if (!card) throw refusal(context, "NOT_FOUND", "event_menu_not_in_event", "Die Speisekarte gehört nicht zu diesem Event.");
  return input;
}
// "heute aus" (menu-sold-out-staff v1 § 3.1, § 5): one item of this card on or off, added or removed
// on its own under the card's lock, so a switch of the counter is never overwritten. The answer
// {event_menu_id, menu_item_id, sold_out, version} passes unchanged; schemas.ts checks its form.
simple(menu, "sold_out", "PUT", (i) => `/menu/events/menus/${encodeURIComponent(string(i, "event_menu_id"))}/sold-out/${encodeURIComponent(string(i, "menu_item_id"))}`, {
  service: "supply", prepare: eventMenuOfEvent,
  // menu-sold-out-staff v1.1 § 3: the festival day goes in the body (mandatory at a card of a merged festival).
  body: (i) => ({ sold_out: i.sold_out!, ...(typeof i.day_event_id === "string" ? { day_event_id: i.day_event_id } : {}) }),
  response: (value) => value,
});
// festival-areas v1 § 4.2, § 4.3, § 8: the card rule of an area on one festival day. The day must be the selected
// club's before anything is sent (the supply-service guards by the person's right at the card's club).
const dayRulePath = (i: JsonObject) => `/menu/events/${encodeURIComponent(string(i, "event_id"))}/areas/${encodeURIComponent(string(i, "event_area_id"))}/menu-rule`;
const dayEventOfClub = (input: JsonObject, client: ComvenioApiClient, context: RequestContext) => eventOfClub(input, client, context, false);
simple(menu, "day_rule", "PUT", dayRulePath, { service: "supply", prepare: dayEventOfClub, body: (i) => ({ mode: i.mode! }), response: (value) => value });
simple(menu, "day_rule_reset", "DELETE", dayRulePath, { service: "supply", prepare: dayEventOfClub, response: (value) => value });
simple(menu, "day_rule_show", "GET", (i) => `/menu/events/${encodeURIComponent(string(i, "event_id"))}/areas/${encodeURIComponent(string(i, "event_area_id"))}/effective-menus`, {
  service: "supply", prepare: dayEventOfClub, query: (i) => (typeof i.day_event_id === "string" ? { day_event_id: i.day_event_id } : undefined), response: (value) => value,
});

/** Gives the day routes' operations the reviewed reasons of the services (festival-areas v1 § 8, menu-sold-out-staff v1.1 § 5). */
function applyAreaDayReasons(actionId: K8ActionId, operations: readonly string[], supplyRoute = false): void {
  for (const operation of operations) {
    const spec = specs.get(key(actionId, operation));
    if (!spec) throw new Error(`Keine Route für ${actionId} ${operation}.`);
    spec.refusal_reason = areaDayReason(supplyRoute, spec.refusal_reason);
    spec.coded_refusal = areaDayCoded(supplyRoute);
  }
}
applyAreaDayReasons(area, ["add", "bulk", "copy", "update", "hours_set", "days_show", "day_set", "hours_day_set"]);
applyAreaDayReasons(assignment, ["add", "remove", "clear"]);
applyAreaDayReasons("cai.event.11.lead_list_add_update_delete", ["add"]);
applyAreaDayReasons(menu, ["assign", "sold_out", "day_rule", "day_rule_reset", "day_rule_show"], true);

// Festival pages (contracts event-festival-guest-clubs v1, event-festival-public-sections v1,
// event-festival-checklist v1). The guest-club rows carry contact data: the default redaction masks
// contact_name/contact_phone/external_email like on registrations.
const guestClub = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as const;
const CLOTH_COLOR_NOTICE = "Tischdeckenfarbe nicht gesendet: Der Festdienst kennt die Farbe noch nicht (die eigene Einladung zeigt keine Vereinsfarbe). Zu- oder Absage sind gesendet.";
const guestClubPath = (suffix = ""): PathBuilder => (i) =>
  `/events/${encodeURIComponent(string(i, "event_id"))}/guest-clubs/${encodeURIComponent(string(i, "guest_club_id"))}${suffix}`;
// The planner's list carries contact data, arrivals and the seating plan switches (catering v3
// § 1.3, § 5): the festival must be the selected club's (codex CLI catering v3, finding 1).
simple(guestClub, "list", "GET", by("/events/", "event_id", "/guest-clubs"), { prepare: festivalOfClub });
// The rows of the selected club only (event-festival-guest-clubs v2 § 2). A service on v1 ignores
// club_id and names no invited_club_id: then nothing is given out, since rows of another club the
// person also manages would show (codex 2026-12-07, finding 1). The host's privacy notice goes out
// as the service wrote it: it is addressed to the guest club (§ 4.1, § 12.6), not personal data
// of the guest club, so its contact data is not masked (finding 9).
simple(guestClub, "mine", "GET", by("/events/", "event_id", "/guest-clubs/mine"), {
  query: (i) => ({ club_id: string(i, "club_id") }),
  response: (value, input, context) => {
    const rows = Array.isArray(value) ? value.map(asObject) : [];
    if (rows.some((row) => typeof row.invited_club_id !== "string")) {
      throw refusal(context, "CONFLICT", "festival_club_unbound", "Der Festdienst ordnet Einladungen noch keinem Verein zu.");
    }
    return rows
      .filter((row) => sameId(row.invited_club_id, input.club_id))
      // The host's contact (guest-clubs v6 § 7) is meant for the guest club, like the notice: not masked.
      // The host's seats and marks are no part of the guest club's view (v6.1 § 5): never given out, whatever the answer carries.
      .map((row) => {
        const { reserved_seats: _seats, seats_needed: _needed, entry_marks: _marks, ...own } = selfView(row);
        return { ...own, ...(row.host_contact !== undefined ? { host_contact: row.host_contact } : {}) };
      });
  },
});
// guest-clubs v6.1 § 1, § 4: the service names its reason as a code. The row that already has the name goes on by
// its id, never by its name; every other code passes as it is (public-tool-error).
const guestClubCoded: NonNullable<RouteSpec["coded_refusal"]> = (coded, error, context) => {
  const answer = asObject(coded);
  if (answer.code !== "guest_club_exists") return undefined;
  const id = typeof answer.guest_club_id === "string" && UUID_FORM.test(answer.guest_club_id) ? [answer.guest_club_id.toLowerCase()] : [];
  return areaDayRenamed(error, context, listDetail("guest_club_exists", "Gastverein", id));
};
/** guest-clubs v6.1 § 7: a new field goes only to a service that knows it; an older one would drop it in silence. */
const byHandCapability = (operation: string) => async (input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> => {
  if (namesByHandFields(operation, input)) await requireGuestCapability(string(input, "event_id"), "guest_clubs", GUEST_CLUBS_BY_HAND, client, context);
  return input;
};
/** Whether two values of a guest club mean the same: an instant in any time zone, arrivals per day in any order, "" and 0 as cleared. */
function sameGuestValue(name: string, sent: JsonValue | undefined, stored: JsonValue | undefined): boolean {
  if (name === "day_arrivals") {
    const days = (value: JsonValue | undefined) => (Array.isArray(value) ? value : []).map(asObject)
      .map((item) => `${String(item.day_event_id).toLowerCase()} ${Date.parse(String(item.arrival_at))}`).sort().join("|");
    return days(sent) === days(stored);
  }
  const plain = (value: JsonValue | undefined): JsonValue => {
    if (value === undefined || value === "" || (name === "flag_slot" && value === 0)) return null;
    if (typeof value !== "string") return value;
    if (name === "arrival_at" || name === "response_deadline") return Date.parse(value);
    return name === "cloth_color" || name === "guest_id" ? value.toLowerCase() : value.trim();
  };
  return plain(sent) === plain(stored);
}
/** The planner's row shows the colour in effect only (guest-clubs v5 § 1.6). */
const rowKey = (name: string) => name === "cloth_color" ? "effective_cloth_color" : name === "external_club_name" ? "club_name" : name;
/** The named fields whose sent value the answer does not show: the write was answered with 2xx but did not take them. */
function notTaken(names: readonly string[], sent: JsonObject, answer: JsonValue): string[] {
  const row = asObject(answer);
  return names.filter((name) => sent[name] !== undefined
    // null keeps the arrivals; an emptied colour falls back to the club's, which the row does not tell apart.
    && !(name === "day_arrivals" && sent[name] === null) && !(name === "cloth_color" && sent[name] === "")
    && !sameGuestValue(name, sent[name], row[rowKey(name)]));
}
const ENTER_HINT = "Von Hand als zugesagt eingetragen; es wurde nichts verschickt.";
const LETTER_HINT = "Für die Einladung per Brief angelegt; es ging keine E-Mail hinaus. Den Brief mit Code erstellt die Festleitung im Planer.";
// The festival must be the selected club's before a mail goes out (codex CLI catering, finding 3).
simple(guestClub, "invite", "POST", by("/events/", "event_id", "/guest-clubs"), {
  prepare: async (input, client, context) => byHandCapability("invite")(await festivalOfClub(input, client, context), client, context),
  body: nested("guest_club"),
  coded_refusal: guestClubCoded,
  after: async (answer, input, _client, context, raw) => {
    const sent = object(input, "guest_club");
    const missing = notTaken(["reserved_seats", "delivery"], sent, raw);
    if (missing.length > 0) throw fieldNotSavedError(context, missing);
    return sent.delivery === "letter" ? { ...record(answer), write_hint: LETTER_HINT } : answer;
  },
});
// guest-clubs v6.1 § 4.1: no invitation. The way goes as delivery "manual", which the caller never sets.
simple(guestClub, "enter", "POST", by("/events/", "event_id", "/guest-clubs"), {
  prepare: async (input, client, context) => byHandCapability("enter")(await festivalOfClub(input, client, context), client, context),
  body: (i) => ({ ...object(i, "guest_club"), delivery: "manual" }),
  coded_refusal: guestClubCoded,
  after: async (answer, input, _client, context, raw) => {
    const { allow_same_name: _asked, ...sent } = object(input, "guest_club");
    const missing = notTaken([...Object.keys(sent), "delivery"], { ...sent, delivery: "manual" }, raw);
    if (missing.length > 0) throw fieldNotSavedError(context, missing);
    return { ...record(answer), write_hint: ENTER_HINT };
  },
});
simple(guestClub, "resend", "POST", guestClubPath("/resend"));
// v2 § 3, § 11.13: with the caller's version the write is bound to it; without one it goes onto
// the state read just before, and the answer says so (write_basis). The row is always read: a
// service on v1 ignores If-Match, so a given version is refused there instead of being claimed
// (codex 2026-12-07, finding 3), and a row that is not found stops the write (finding 6).
simple(guestClub, "update", "PATCH", guestClubPath(), {
  prepare: async (input, client, context) => {
    // Bound to the selected club first (codex CLI catering v3, finding 1).
    await festivalOfClub(input, client, context);
    await byHandCapability("update")(input, client, context);
    const rows = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(string(input, "event_id"))}/guest-clubs`, context });
    const row = Array.isArray(rows) ? rows.map(asObject).find((item) => sameId(item.id, input.guest_club_id)) : undefined;
    if (!row) throw refusal(context, "NOT_FOUND", "festival_guest_club_missing", "Den Gastverein gibt es bei diesem Fest nicht.");
    const version = optionalString(row, "version");
    if (!version && optionalString(input, "version")) {
      throw refusal(context, "CONFLICT", "festival_version_unsupported", "Der Festdienst prüft noch keine Fassungen.");
    }
    return { ...input, read_row: row, ...(version ? { read_version: version } : {}) };
  },
  body: nested("changes"),
  coded_refusal: guestClubCoded,
  if_match: (i) => {
    const version = optionalString(i, "version") ?? optionalString(i, "read_version");
    return version ? quotedVersion(version) : undefined;
  },
  response: (value, input) => {
    const basis = optionalString(input, "version") ? "given_version" : optionalString(input, "read_version") ? "current_state" : "unprotected";
    return {
      ...record(redactEventPlanValue(value)),
      write_basis: basis,
      write_hint: WRITE_HINTS[basis],
    };
  },
  // What changed is said from the row before and after, not from the request (guest-clubs v6.1 § 7): a sent new field
  // the service does not show is not reported as saved.
  after: async (answer, input, _client, context, raw) => {
    const sent = object(input, "changes");
    const missing = notTaken(["reserved_seats", "club_name", "cloth_color", "table_public", "public_consent"], sent, raw);
    if (missing.length > 0) throw fieldNotSavedError(context, missing);
    const before = object(input, "read_row");
    const after = asObject(raw);
    const fields = Object.keys(sent).filter((name) => name !== "club_agreed" && name !== "allow_same_name");
    const changed = fields.filter((name) => !sameGuestValue(name, before[rowKey(name)], after[rowKey(name)])).sort();
    return { ...record(answer), changed, ...(changed.length === 0 ? { change_hint: "Es hat sich nichts geändert: Die Angaben standen schon so da, oder der Festdienst hat sie nicht übernommen." } : {}) };
  },
});
simple(guestClub, "cancel", "DELETE", guestClubPath(), { deleted_id: "guest_club_id" });
// v2 § 4.2, § 11.7, § 12.2: the action reads the guest club's own row (mine) for the row version
// and the text versions shown to the guest; versions the caller gives (the ones it showed) win
// over the ones read (codex 2026-12-07, finding 5). contact_informed comes only from the caller,
// inside response (the schema refuses a contact without it); it is never derived from a read.
simple(guestClub, "respond", "POST", guestClubPath("/respond"), {
  prepare: async (input, client, context) => {
    // Switching on what becomes public (consent v2 § 12.4, seating plan catering v1 § 12.8 B1/B2)
    // goes only on the state and the texts the caller showed: row version and notice version from
    // mine, for the consent also its text version. A version read here could carry a withdrawal
    // or a new text the caller never saw (codex CLI catering, finding 4). Switching off needs
    // nothing; the service on v1 (no versions) can no longer take a consent.
    const response = object(input, "response");
    const needs = [
      ...(response.public_consent === true || response.table_public === true ? ["version", "privacy_notice_version"] : []),
      ...(response.public_consent === true ? ["consent_text_version"] : []),
    ].filter((key) => !optionalString(input, key));
    if (needs.length > 0) {
      // mine names the notice version privacy_notice.text_version; respond takes it as
      // privacy_notice_version (test festival 2026-12-10): the sentence says where each value is.
      const from: Record<string, string> = {
        version: "version (aus mine: version)",
        privacy_notice_version: "privacy_notice_version (aus mine: privacy_notice.text_version)",
        consent_text_version: "consent_text_version (aus mine: consent_text_version)",
      };
      throw refusal(context, "VALIDATION_FAILED", "festival_switch_on_needs_versions", `Freigaben nur mit der gezeigten Fassung einschalten: bitte ${needs.map((key) => from[key] ?? key).join(", ")} mitsenden.`);
    }
    const rows = await client.request<JsonValue>({
      method: "GET", service: "event", context,
      path: `/events/${encodeURIComponent(string(input, "event_id"))}/guest-clubs/mine`,
      query: { club_id: string(input, "club_id") },
    });
    const row = Array.isArray(rows) ? rows.map(asObject).find((item) => sameId(item.id, input.guest_club_id)) : undefined;
    // Bound to the selected club (v2 § 2). A service on v1 names no invited_club_id; there the
    // service's own check (manage_events in the invited club) stays the only one, as before.
    if (!row || (typeof row.invited_club_id === "string" && !sameId(row.invited_club_id, input.club_id))) {
      throw refusal(context, "NOT_FOUND", "festival_guest_club_not_in_club", "Diese Einladung gehört nicht zum gewählten Verein.");
    }
    const version = optionalString(row, "version");
    if (!version && optionalString(input, "version")) {
      throw refusal(context, "CONFLICT", "festival_version_unsupported", "Der Festdienst prüft noch keine Fassungen.");
    }
    const notice = row.privacy_notice !== null && typeof row.privacy_notice === "object" && !Array.isArray(row.privacy_notice)
      ? optionalString(row.privacy_notice, "text_version") : undefined;
    const consentVersion = optionalString(row, "consent_text_version");
    return {
      ...input,
      ...(version ? { read_version: version } : {}),
      ...(notice ? { read_privacy_notice_version: notice } : {}),
      ...(consentVersion ? { read_consent_text_version: consentVersion } : {}),
      // guest-clubs v5 § 3: the own invitation shows club_color only on a service that knows the colour.
      ...("club_color" in row ? { cloth_color_known: true } : {}),
    };
  },
  refusal_reason: (detail, code) => code === "VALIDATION_FAILED" && /Farbe bitte als #rrggbb/u.test(detail) ? "cloth_color_invalid" : undefined,
  response: (value, input) => ({
    ...record(redactEventPlanValue(value)),
    ...(object(input, "response").cloth_color !== undefined && input.cloth_color_known !== true ? { cloth_notice: CLOTH_COLOR_NOTICE } : {}),
  }),
  body: (input) => {
    const response = object(input, "response");
    const consent = response.public_consent === true
      ? optionalString(input, "consent_text_version") ?? optionalString(input, "read_consent_text_version") : undefined;
    const notice = optionalString(input, "privacy_notice_version") ?? optionalString(input, "read_privacy_notice_version");
    // The colour goes only to a service that shows club_color; the answer (accept, decline) goes in any case.
    const { cloth_color: clothColor, ...rest } = response;
    return {
      ...(input.cloth_color_known === true && clothColor !== undefined ? response : rest),
      ...(notice ? { privacy_notice_version: notice } : {}),
      ...(consent ? { consent_text_version: consent } : {}),
    };
  },
  if_match: (i) => {
    const version = optionalString(i, "version") ?? optionalString(i, "read_version");
    return version ? quotedVersion(version) : undefined;
  },
});

// Withdrawal of the public consent and/or of the name on the seating plan (catering v1 § 12.1,
// § 12.8 B3; guest-clubs v3 § 1): only switches off, without If-Match, bound to the selected club.
simple(guestClub, "withdraw", "POST", guestClubPath("/consent"), {
  prepare: async (input, client, context) => {
    await ownGuestClubRow(input, client, context);
    return input;
  },
  body: (i) => ({
    ...(i.public_consent === false ? { public_consent: false } : {}),
    ...(i.table_public === false ? { table_public: false } : {}),
  }),
  response: (_value, input) => ({
    withdrawn: true,
    public_consent: input.public_consent === false ? false : null,
    table_public: input.table_public === false ? false : null,
  }),
});

/** Runs the preparation steps in order; each may add to the input or refuse. */
const checked = (...steps: Array<(input: JsonObject, client: ComvenioApiClient, context: RequestContext) => Promise<JsonObject>>) =>
  async (input: JsonObject, client: ComvenioApiClient, context: RequestContext) => {
    let current = input;
    for (const step of steps) current = await step(current, client, context);
    return current;
  };
// ── event-festival-guest-clubs v6 § 11 (accepted for DEV only, Tom 2026-12-11) ───────────────────────────
// Planner operations without any code: no letter-code, no route with X-Guest-Club-Token (GQ-A4). Every answer
// is shaped field by field, so a key the service may add later (or a code by mistake) never reaches the output.
// Every write reads the capabilities first (§ 6.7) and stops with "Dienst zu alt" on an older service.
const UUID_FORM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** "<code> (<label>: a, b)": the reviewed list form of a 409 that names positions or ids (public-tool-error). */
function listDetail(code: string, label: string, items: readonly (string | number)[]): string {
  return items.length > 0 ? `${code} (${label}: ${items.join(", ")})` : code;
}
function positionsOf(value: JsonValue | undefined): number[] {
  const list = (Array.isArray(value) ? value : []).filter((item): item is number => typeof item === "number" && Number.isSafeInteger(item))
    .map((item) => Math.abs(item)).filter((item) => item >= 1 && item <= 999);
  return [...new Set(list)].sort((a, b) => a - b).slice(0, 40);
}
const PARADE_ASSEMBLY_MESSAGES: Readonly<Record<string, string>> = {
  parade_assembly_other_group: "Treffzeit und Aufstellort gehören zu einer anderen Gruppe – bitte ausdrücklich setzen oder leeren.",
  parade_assembly_dropped: "Treffzeit und Aufstellort weggelassener Gruppen gingen verloren – bitte mitsenden oder bestätigen.",
};
function sameInstant(sent: JsonValue, stored: JsonValue | undefined): boolean {
  if (stored === undefined) return false;
  if (sent === null || stored === null) return sent === stored;
  return typeof sent === "string" && typeof stored === "string" && Date.parse(sent) === Date.parse(stored);
}
/** public-sections v4 § 1.3: the sent assembly fields the echo does not show, as "<field>_position_<n>". */
function paradeEchoMissing(input: JsonObject, answer: JsonValue): string[] {
  const echo = Array.isArray(asObject(answer).groups) ? (asObject(answer).groups as JsonValue[]).map(asObject) : [];
  const missing: string[] = [];
  for (const sent of (Array.isArray(input.groups) ? input.groups : []).map(asObject)) {
    const named = ASSEMBLY_KEYS.filter((key) => sent[key] !== undefined);
    if (named.length === 0) continue;
    const row = (typeof sent.id === "string" ? echo.find((item) => sameId(item.id, sent.id)) : undefined)
      ?? echo.find((item) => item.position === sent.position);
    for (const key of named) {
      const value = sent[key]!;
      const stored = row?.[key];
      const kept = key === "assembly_at" ? sameInstant(value, stored)
        : key === "assembly_plan_id" ? stored !== undefined && (value === null ? stored === null : sameId(value, stored))
        : stored !== undefined && stored === value;
      if (!kept) missing.push(`${key}_position_${String(sent.position)}`);
    }
  }
  return missing;
}
const pickKeys = (row: JsonObject, keys: readonly string[]): JsonObject =>
  Object.fromEntries(keys.filter((name) => row[name] !== undefined).map((name) => [name, row[name]!]));
/** A guest club row of the planner (GuestClubRead), contacts masked, only the reviewed keys. */
const guestClubView = (value: JsonValue): JsonObject => pickKeys(record(redactEventPlanValue(asObject(value))), GUEST_CLUB_READ_KEYS);
/** § 6.7 before every write: the festival itself (the v6 routes take only the festival, not a day). */
const v6Capability = (key: GuestCapabilityKey, version: string) => async (input: JsonObject, client: ComvenioApiClient, context: RequestContext) => {
  await requireGuestCapability(string(input, "event_id"), key, version, client, context);
  return input;
};
/** The guest club must be a row of this festival; its version binds the write unless the caller gave one (If-Match). */
async function festivalGuestClub(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const rows = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(string(input, "event_id"))}/guest-clubs`, context });
  const row = Array.isArray(rows) ? rows.map(asObject).find((item) => sameId(item.id, input.guest_club_id)) : undefined;
  if (!row) throw refusal(context, "NOT_FOUND", "festival_guest_club_missing", "Den Gastverein gibt es bei diesem Fest nicht.");
  const version = optionalString(input, "version") ?? optionalString(row, "version");
  return { ...input, ...(version ? { read_version: version } : {}) };
}
const v6RowVersion = (i: JsonObject) => {
  const version = optionalString(i, "read_version");
  return version ? quotedVersion(version) : undefined;
};
const guestClubWrite = checked(festivalOfClub, v6Capability("guest_clubs", "v6"), festivalGuestClub);

simple(guestClub, "capabilities", "GET", by("/events/", "event_id", "/guest-capabilities"), {
  prepare: festivalOfClub,
  // A missing route counts as nothing there (§ 6.7).
  run: async (input, client, context) => readGuestCapabilities(string(input, "event_id"), client, context),
});
// § 4: lock without cancellation; include_view_codes (default true) locks the view codes as well.
simple(guestClub, "lock_code", "POST", guestClubPath("/lock-code"), {
  prepare: guestClubWrite,
  body: (i) => ({ include_view_codes: i.include_view_codes !== false }),
  if_match: v6RowVersion,
  response: guestClubView,
});
// § 2.3: the counts only, never a code or a hash.
simple(guestClub, "view_codes_summary", "GET", guestClubPath("/view-codes/summary"), {
  prepare: festivalOfClub,
  response: (value) => {
    const row = asObject(value);
    const count = (entry: JsonValue | undefined) => typeof entry === "number" && Number.isSafeInteger(entry) && entry >= 0 ? entry : 0;
    return { active: count(row.active), revoked: count(row.revoked) };
  },
});
simple(guestClub, "revoke_view_codes", "POST", guestClubPath("/view-codes/revoke-all"), {
  prepare: guestClubWrite,
  if_match: v6RowVersion,
  response: guestClubView,
});
const LINK_REQUEST_KEYS = ["id", "guest_club_id", "club_id", "club_name", "state", "created_at", "expires_at", "approved_at"] as const;
const linkRequestView = (value: JsonValue): JsonObject => {
  const row = asObject(value);
  return Object.fromEntries(LINK_REQUEST_KEYS.map((name) => [name, row[name] === undefined ? null : row[name]!]));
};
// § 8.3: the planner's list with the target club's name and the state.
simple(guestClub, "link_requests", "GET", by("/events/", "event_id", "/guest-clubs/link-requests"), {
  prepare: festivalOfClub,
  response: (value) => ({ link_requests: (Array.isArray(value) ? value : []).map(linkRequestView) }),
});
// § 8.3: approve only sets the state; the guest club completes the link with its code (not in the CLI).
simple(guestClub, "link_request_decide", "POST", (i) => `${guestClubPath("/link-requests/")(i)}${encodeURIComponent(string(i, "request_id"))}/${string(i, "decision") === "approve" ? "approve" : "reject"}`, {
  prepare: guestClubWrite,
  if_match: v6RowVersion,
  response: linkRequestView,
});
// § 7: the host's contact for guest clubs and the text on the other days; never public.
const GUEST_SETTINGS_KEYS = ["contact_kind", "contact_label", "contact_phone", "contact_email", "contact_onsite_text", "other_days_text", "contact_confirmed_at"] as const;
const GUEST_SETTINGS_CONTACT = ["contact_label", "contact_phone", "contact_email", "contact_onsite_text"] as const;
function guestSettingsView(value: JsonValue, etag: string | null): JsonObject {
  const row = asObject(value);
  return {
    ...Object.fromEntries(GUEST_SETTINGS_KEYS.map((name) => [name, row[name] === undefined ? null : row[name]!])),
    version: optionalString(row, "version") ?? plainVersion(etag),
  };
}
simple(guestClub, "guest_settings_get", "GET", by("/events/", "event_id", "/guest-settings"), { prepare: festivalOfClub, with_etag: guestSettingsView });
simple(guestClub, "guest_settings_set", "PUT", by("/events/", "event_id", "/guest-settings"), {
  prepare: checked(festivalOfClub, v6Capability("guest_clubs", "v6")),
  body: (i) => object(i, "settings"),
  if_match: (i) => quotedVersion(string(i, "version")),
  with_etag: guestSettingsView,
  // GQ-A8: a setting counts as saved only when the echo shows it ("" clears). contact_kind is cleared by the
  // service when no contact field is left, so it is checked only while one is.
  after: async (answer, input, _client, context) => {
    const sent = object(input, "settings");
    const stored = asObject(answer);
    const contactLeft = GUEST_SETTINGS_CONTACT.some((name) => typeof stored[name] === "string" && stored[name] !== "");
    const missing = Object.keys(sent).filter((name) => {
      if (name === "contact_kind" && !contactLeft) return false;
      const value = sent[name];
      const expected = typeof value === "string" && value.trim() === "" ? null : value;
      return stored[name] !== expected;
    });
    if (missing.length > 0) throw fieldNotSavedError(context, missing);
    return answer;
  },
});
// public-sections v4 § 2.4: notes at public programme items and own guest items; never public.
const NOTE_KEYS = ["id", "program_item_id", "audience", "guest_club_ids", "note"] as const;
const ITEM_KEYS = ["id", "day_event_id", "start_time", "end_time", "time_label", "title", "place_text", "area_id", "audience", "guest_club_ids", "note", "sort_order"] as const;
const entryWarnings = (value: JsonValue | undefined): JsonObject[] => (Array.isArray(value) ? value : []).map(asObject)
  .filter((item) => typeof item.code === "string" && typeof item.text === "string").map((item) => ({ code: item.code!, text: item.text! }));
function guestProgramView(value: JsonValue, etag: string | null): JsonObject {
  const row = asObject(value);
  const shape = (entry: JsonValue, keys: readonly string[]) => {
    const item = asObject(entry);
    return {
      ...Object.fromEntries(keys.filter((name) => item[name] !== undefined).map((name) => [name, item[name]!])),
      guest_club_ids: Array.isArray(item.guest_club_ids) ? item.guest_club_ids : [],
      warnings: entryWarnings(item.warnings),
    };
  };
  return {
    version: optionalString(row, "version") ?? plainVersion(etag),
    notes: (Array.isArray(row.notes) ? row.notes : []).map((entry) => shape(entry, NOTE_KEYS)),
    items: (Array.isArray(row.items) ? row.items : []).map((entry) => {
      const item: JsonObject = shape(entry, ITEM_KEYS);
      return { ...item, sort_order: typeof item.sort_order === "number" ? item.sort_order : 0 };
    }),
  };
}
simple(guestClub, "guest_program_get", "GET", by("/events/", "event_id", "/guest-program"), { prepare: festivalOfClub, with_etag: guestProgramView });
simple(guestClub, "guest_program_set", "PUT", by("/events/", "event_id", "/guest-program"), {
  prepare: checked(festivalOfClub, v6Capability("public_sections", "v4")),
  body: (i) => ({ notes: i.notes ?? [], items: i.items ?? [] }),
  if_match: (i) => quotedVersion(string(i, "version")),
  with_etag: guestProgramView,
});
// lageplan-3d v5 § 1: the guest surroundings of a main plan of this festival (the festival's or a day's).
async function guestPlanOfFestival(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const aggregate = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/map-plans/${encodeURIComponent(string(input, "plan_id"))}/map`, context }));
  const plan = asObject(aggregate.plan ?? null);
  const planEvent = typeof plan.event_id === "string" ? plan.event_id : null;
  let ofFestival = planEvent !== null && sameId(planEvent, input.event_id);
  if (!ofFestival && planEvent !== null) {
    const day = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(planEvent)}`, context }));
    ofFestival = sameId(day.parent_event_id, input.event_id) && sameId(day.club_id, input.club_id);
  }
  if (!ofFestival) throw refusal(context, "VALIDATION_FAILED", "guest_plan_not_in_festival", "Der Plan gehört nicht zu diesem Fest.");
  return input;
}
const coordinates = (value: JsonValue | undefined): number[] => (Array.isArray(value) ? value : []).filter((n): n is number => typeof n === "number").slice(0, 2);
function guestSurroundingsView(value: JsonValue, etag: string | null): JsonObject {
  const row = asObject(value);
  const list = (entry: JsonValue | undefined) => (Array.isArray(entry) ? entry : []).map(asObject);
  return {
    version: optionalString(row, "version") ?? plainVersion(etag),
    rights_confirmed: row.rights_confirmed !== false,
    places: list(row.places).map((place) => ({
      id: place.id ?? "", kind: place.kind ?? "", name: place.name ?? "", text: place.text === undefined ? null : place.text!, position: coordinates(place.position),
    })),
    ways: list(row.ways).map((way) => ({ id: way.id ?? "", name: way.name ?? "", kind: way.kind ?? "", points: (Array.isArray(way.points) ? way.points : []).map(coordinates) })),
    warnings: list(row.warnings).map((warning) => ({ code: warning.code ?? "", way_id: warning.way_id ?? null, place_id: warning.place_id ?? null })),
  };
}
const guestSurroundingsPath = by("/events/map-plans/", "plan_id", "/guest-surroundings");
const guestSurroundingsRefusal = (detail: string, code: string): string | undefined => {
  if (code === "VALIDATION_FAILED" && detail === "guest_surroundings_invalid: ids") return "guest_surroundings_ids_taken";
  if (code === "VALIDATION_FAILED" && detail === "guest_surroundings_invalid: plan") return "guest_surroundings_main_plan_only";
  return undefined;
};
simple(guestClub, "guest_surroundings_get", "GET", guestSurroundingsPath, {
  prepare: checked(festivalOfClub, guestPlanOfFestival),
  empty_on: ["no guest surroundings"],
  with_etag: guestSurroundingsView,
});
// The first creation sends If-None-Match: * (§ 1.1); with the version read it replaces under If-Match.
simple(guestClub, "guest_surroundings_set", "PUT", guestSurroundingsPath, {
  prepare: checked(festivalOfClub, v6Capability("lageplan", "v5"), guestPlanOfFestival),
  body: (i) => ({ rights_confirmed: true, places: i.places ?? [], ways: i.ways ?? [] }),
  if_match: (i) => (optionalString(i, "version") ? quotedVersion(string(i, "version")) : undefined),
  create_only: (i) => optionalString(i, "version") === undefined,
  refusal_reason: guestSurroundingsRefusal,
  with_etag: guestSurroundingsView,
});
simple(guestClub, "guest_surroundings_delete", "DELETE", guestSurroundingsPath, {
  prepare: checked(festivalOfClub, v6Capability("lageplan", "v5"), guestPlanOfFestival),
  if_match: (i) => quotedVersion(string(i, "version")),
  deleted_id: "plan_id",
});

// Festival catering, stage A (contracts event-festival-catering v1 § 2, § 10–12 and v2).
const meals = "cai.event.32.meal_get_set_orders_summary_export_order" as const;
const ownGroups = "cai.event.33.own_group_get_set" as const;
const tables = "cai.event.34.table_suggest_confirm" as const;
// The catering routes take only strong versions (catering v2 § 2.5): a weak one is refused here
// instead of being sent as strong (codex CLI catering, finding 8).
const ifMatchGiven = (i: JsonObject) => quotedVersion(string(i, "version"));
async function strongVersion(input: JsonObject, _client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  if (/^\s*W\//u.test(string(input, "version"))) {
    throw refusal(context, "VALIDATION_FAILED", "festival_weak_version", "Bitte die Fassung ohne W/ mitsenden, so wie sie gelesen wurde.");
  }
  return input;
}
const PARTY_KEYS = ["guest_club_id", "own_group_id"] as const;
/** A party as confirm takes it: exactly the one id that is set (codex CLI catering, finding 9). */
function party(value: JsonValue | undefined): JsonValue {
  const item = asObject(value ?? null);
  const key = PARTY_KEYS.find((name) => typeof item[name] === "string");
  return key ? { [key]: item[key]! } : {};
}
const withParty = (value: JsonValue): JsonObject => ({ ...asObject(value), party: party(asObject(value).party) });
const mealReportBody = (i: JsonObject): JsonValue => ({
  catalog_version: string(i, "catalog_version"),
  meals: i.meals ?? [],
  ...(i.meal_note !== undefined ? { meal_note: i.meal_note } : {}),
  // Stage B § 13.4: only as the caller took it from mine (allergen_version), never filled in here.
  ...(i.allergen_versions_seen !== undefined ? { allergen_versions_seen: i.allergen_versions_seen } : {}),
});

// G3: a meal goes back as get returned it. The read fields stay behind (the service forbids
// extras) and a price read as text ("12.50") goes as the number the service also accepts.
const READ_ONLY_MEAL: ReadonlySet<string> = new Set(MEAL_READ_FIELDS);
const READ_ONLY_OPTION: ReadonlySet<string> = new Set(MEAL_OPTION_READ_FIELDS);
const withoutFields = (value: any, fields: ReadonlySet<string>): any =>
  Object.fromEntries(Object.entries(value ?? {}).filter(([key]) => !fields.has(key)));
function mealForSet(meal: any): any {
  if (!meal || typeof meal !== "object") return meal;
  const options = Array.isArray(meal.options)
    ? meal.options.map((option: any) => {
      const kept = withoutFields(option, READ_ONLY_OPTION);
      return typeof kept.price_display === "string" ? { ...kept, price_display: Number(kept.price_display) } : kept;
    })
    : meal.options;
  return { ...withoutFields(meal, READ_ONLY_MEAL), ...(options === undefined ? {} : { options }) };
}

simple(meals, "get", "GET", by("/events/", "event_id", "/meals"), { prepare: festivalOfClub });
// Replaces the whole catalogue with the version read (If-Match is mandatory, § 2); a dish with
// orders cannot be removed or renamed (409 of the service, § 10.12).
simple(meals, "set", "PUT", by("/events/", "event_id", "/meals"), {
  // catering v4.2 § 4: the service fields only when the service reports v4.2 (an older one refuses them
  // with its strict form; the CLI says so before it writes).
  prepare: checked(strongVersion, festivalOfClub, async (input, client, context) => {
    if (namesMealService(input)) await requireGuestCapability(string(input, "event_id"), "catering", "v4.2", client, context);
    return input;
  }),
  body: (i) => ({
    meals: (Array.isArray(i.meals) ? i.meals : []).map(mealForSet),
    ...(i.confirm_drop_meal_ids !== undefined ? { confirm_drop_meal_ids: i.confirm_drop_meal_ids } : {}),
  }),
  if_match: ifMatchGiven,
  // § 2.2: a stored meal with service fields never goes silently; the 409 names the meals.
  on_conflict: (detail, _input, context) => {
    const coded = asObject(detail);
    if (coded.code !== "meal_service_lost") return undefined;
    const ids = (Array.isArray(coded.meal_ids) ? coded.meal_ids : []).filter((id): id is string => typeof id === "string" && UUID_FORM.test(id))
      .map((id) => id.toLowerCase());
    throw refusal(context, "CONFLICT", listDetail("meal_service_lost", "Mahlzeiten", [...new Set(ids)].sort().slice(0, 20)), "Ausgabe und Hinweis von Mahlzeiten gingen verloren.");
  },
});
simple(meals, "orders", "GET", by("/events/", "event_id", "/meals/orders"), { prepare: festivalOfClub });
simple(meals, "summary", "GET", by("/events/", "event_id", "/meals/summary"), { prepare: festivalOfClub });
// The kitchen list carries sums per dish; the serving list group, arrival, dish and count, never
// the meal note (§ 10.20).
simple(meals, "export", "GET", (i) => `/events/${encodeURIComponent(string(i, "event_id"))}/meals/${encodeURIComponent(string(i, "meal_id"))}/export`, {
  prepare: festivalOfClub,
  query: (i) => ({ audience: string(i, "audience"), ...(i.audience === "allergens" ? { format: optionalString(i, "format") ?? "csv" } : {}) }),
  csv: {
    filename: (i) => (i.format === "html" ? "allergenkarte.html" : ({ serving: "essen-ausgabe.csv", allergens: "allergenkarte.csv" } as Record<string, string>)[string(i, "audience")] ?? "essen-kueche.csv"),
    // Stage B § 12.7: the printable allergen card.
    html: (i) => i.audience === "allergens" && i.format === "html",
  },
});
// The guest club's own report (§ 10.13): bound to its own row (mine); row version and catalogue
// version come only from the caller, so a report never lands on a state it has not seen (codex
// CLI catering, finding 1).
simple(meals, "order", "POST", guestClubPath("/meal-orders"), {
  prepare: checked(strongVersion, async (input, client, context) => {
    await ownGuestClubRow(input, client, context);
    return input;
  }),
  body: mealReportBody,
  if_match: ifMatchGiven,
  response: (value) => selfView(value),
});
// Report by phone through the host, also after the deadline (§ 10.15): the festival must be the
// selected club's; the guest club's version comes from the caller (meals orders).
simple(meals, "host_order", "PUT", guestClubPath("/meal-orders"), {
  prepare: checked(strongVersion, festivalOfClub),
  body: mealReportBody,
  if_match: ifMatchGiven,
  response: (value) => redactEventPlanValue(value),
});

// ── Stage B (contract event-festival-catering-supply v1; § 13 before § 12 before § 0-11) ──────
// Every route reads the festival first and binds it to the selected club; the event-service
// takes the club for the supply-service from the checked festival, never from the caller.
simple(meals, "menu_search", "GET", by("/events/", "event_id", "/meals/menu-items"), {
  prepare: festivalOfClub,
  query: (i) => ({
    ...(typeof i.q === "string" && i.q !== "" ? { q: i.q } : {}),
    ...(typeof i.limit === "number" ? { limit: String(i.limit) } : {}),
  }),
});
// The festival lead's release (§ 12.2, § 13.1, § 13.5): on the meals version as read (If-Match,
// 412 when someone changed the meals) and on the proposal as seen (409 when it changed).
simple(meals, "allergen_release", "PUT", (i) => `/events/${encodeURIComponent(string(i, "event_id"))}/meals/options/${encodeURIComponent(string(i, "option_id"))}/allergen-release`, {
  prepare: checked(strongVersion, festivalOfClub),
  body: (i) => ({
    allergens: i.allergens ?? [],
    ...(typeof i.details === "string" && i.details.trim() !== "" ? { details: i.details.trim() } : {}),
    ...(typeof i.cross_contact_note === "string" && i.cross_contact_note.trim() !== "" ? { cross_contact_note: i.cross_contact_note.trim() } : {}),
    proposal_version: string(i, "proposal_version"),
  }),
  if_match: ifMatchGiven,
});
/** The scope as the service stores it: "all" or the sorted ids, each once (§ 12.14). */
function shoppingScope(input: JsonObject): JsonValue {
  return Array.isArray(input.meal_ids) ? [...new Set(input.meal_ids.map((id) => String(id).toLowerCase()))].sort() : "all";
}
const sameScope = (left: JsonValue | undefined, right: JsonValue): boolean =>
  left === "all" ? right === "all" : Array.isArray(left) && Array.isArray(right)
    && JSON.stringify([...new Set(left.map((id) => String(id).toLowerCase()))].sort()) === JSON.stringify(right);
const shoppingBody = (dryRun: boolean): BodyBuilder => (i) => ({
  ...(Array.isArray(i.meal_ids) ? { meal_ids: shoppingScope(i) } : {}),
  buffer_percent: typeof i.buffer_percent === "number" ? i.buffer_percent : 0,
  dry_run: dryRun,
  replace_scope: i.replace_scope === true,
  drop_unresolved: Array.isArray(i.drop_unresolved) ? i.drop_unresolved : [],
  ...(!dryRun && typeof i.request_id === "string" ? { request_id: i.request_id } : {}),
});
/**
 * The answer must match the call: a preview that reports a write, or a generation without the
 * stored list, is no proof of what happened (like the table release receipt, catering v3).
 */
const UNRESOLVED: ReadonlySet<string> = new Set(UNRESOLVED_REASONS);
const UUID_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** The fixed reason of the supply-service; an unknown one passes as other, never as free text. */
const unresolvedOf = (value: JsonValue | undefined): JsonValue[] =>
  (Array.isArray(value) ? value.map(asObject) : []).map((entry) => ({
    menu_item_id: entry.menu_item_id ?? null,
    reason: typeof entry.reason === "string" && UNRESOLVED.has(entry.reason) ? entry.reason : "other",
  }));
/** contributions {menu_item_id: quantity} as a typed list; keys that are no id stay behind. */
function shoppingItem(value: JsonValue): JsonObject {
  const entry = record(redactEventPlanValue(value));
  const shares = asObject(entry.contributions ?? null);
  return {
    ...entry,
    contributions: entry.contributions === null || entry.contributions === undefined ? null
      : Object.entries(shares).filter(([id]) => UUID_KEY.test(id)).map(([id, quantity]) => ({ menu_item_id: id, quantity })),
  };
}
const shoppingReceipt = (dryRun: boolean) => (value: JsonValue, input: JsonObject, context: RequestContext): JsonValue => {
  const answer = asObject(value);
  const buffer = typeof input.buffer_percent === "number" ? input.buffer_percent : 0;
  // The answer must be for this call: mode, scope and buffer (codex CLI stage B, finding 6). A
  // replayed generation (same request_id) is marked replayed by the service and must fit as well.
  const fits = (dryRun ? answer.dry_run === true : answer.dry_run === false && typeof answer.shopping_list_id === "string" && answer.shopping_list_id !== "")
    && sameScope(answer.scope, shoppingScope(input))
    && Math.abs(Number(answer.buffer_percent) - buffer) < 0.005;
  if (!fits) {
    throw createConnectorError({
      code: "UPSTREAM_UNAVAILABLE", retryable: false, request_id: context.request_id, detail: "festival_shopping_receipt",
      message: dryRun
        ? "Der Festdienst hat die Vorschau nicht als Vorschau bestätigt. Bitte die Einkaufsliste lesen, bevor weitergearbeitet wird."
        : "Der Festdienst hat die Einkaufsliste nicht als gespeichert bestätigt. Bitte die Einkaufsliste lesen; eine Wiederholung mit derselben request_id ist sicher.",
    });
  }
  return { ...record(redactEventPlanValue(value)), unresolved: unresolvedOf(answer.unresolved) };
};
/** "all" or 1 to 100 meal ids, as the service stores a scope; anything else is no scope. */
function scopeOf(value: JsonValue | undefined): JsonValue | null {
  if (value === "all") return "all";
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) return null;
  return value.every((id) => typeof id === "string" && UUID_KEY.test(id)) ? value.map((id) => String(id).toLowerCase()) : null;
}
const COUNT_NAMES = ["added", "updated", "removed", "kept_purchased", "kept_manual"] as const;
const isCount = (value: JsonValue | undefined): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
/**
 * The changes of a preview: all five counts and the kept dishes with their portions. Anything
 * missing or malformed is no basis for replacing the scope: null keeps the refusal (codex G2-2).
 */
function changesOf(value: JsonValue | undefined): JsonObject | null {
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) return null;
  const out: JsonObject = {};
  for (const name of COUNT_NAMES) {
    const number = value[name];
    if (!isCount(number)) return null;
    out[name] = number;
  }
  const kept = value.kept_unresolved ?? [];
  if (!Array.isArray(kept)) return null;
  const entries = kept.map(asObject);
  if (!entries.every((entry) => typeof entry.menu_item_id === "string" && UUID_KEY.test(entry.menu_item_id) && Number.isSafeInteger(entry.portions))) return null;
  out.kept_unresolved = entries.map((entry) => ({ menu_item_id: entry.menu_item_id as string, portions: entry.portions as number }));
  return out;
}
/** The buffer as the service writes it ("10.00" or 10): a finite number from 0 to 50, else null (codex G2-1). */
function bufferOf(value: JsonValue | undefined): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && /^\d{1,2}(?:\.\d{1,2})?$/u.test(value) ? Number(value) : null;
  return number !== null && Number.isFinite(number) && number >= 0 && number <= 50 ? number : null;
}
const SCOPE_NEXT_STEP = "Die Einkaufsliste wurde für einen anderen Umfang berechnet (stored_scope). preview zeigt die Änderungen, "
  + "wenn der Umfang ersetzt wird; ersetzen mit shopping_generate und replace_scope: true.";
/**
 * § 12.14: a dry run on another scope than the stored list's answers 409 scope_changed with the
 * stored scope and the preview of the new scope (G2, DEV-Gegenprobe Stufe B). The caller gets
 * both, reviewed like a receipt: the preview must be a dry run for the asked scope and buffer.
 */
function shoppingScopeChanged(detail: JsonValue, input: JsonObject): JsonValue | undefined {
  const info = asObject(detail);
  const preview = asObject(info.preview ?? null);
  const scope = shoppingScope(input);
  const stored = scopeOf(info.stored_scope);
  const buffer = typeof input.buffer_percent === "number" ? input.buffer_percent : 0;
  const previewBuffer = bufferOf(preview.buffer_percent);
  const changes = changesOf(preview.changes);
  if (info.code !== "scope_changed" || stored === null || preview.dry_run !== true || !sameScope(preview.scope, scope)
    || previewBuffer === null || Math.abs(previewBuffer - buffer) >= 0.005 || changes === null) return undefined;
  const list = typeof preview.shopping_list_id === "string" && UUID_KEY.test(preview.shopping_list_id) ? preview.shopping_list_id : null;
  return {
    scope_changed: true,
    stored_scope: stored,
    scope,
    dry_run: true,
    preview: {
      shopping_list_id: list,
      scope,
      buffer_percent: preview.buffer_percent as string | number,
      unresolved: unresolvedOf(preview.unresolved),
      changes,
    },
    next_step: SCOPE_NEXT_STEP,
  };
}
// § 12.14: the dry run computes the changes without writing; scope_changed (409) says the list was
// computed for another scope: the preview passes the stored scope and the changes on, the
// generation stays a refusal (nothing was written; replace_scope: true replaces the scope).
simple(meals, "shopping_preview", "POST", by("/events/", "event_id", "/meals/shopping-list"), {
  prepare: festivalOfClub, body: shoppingBody(true), response: shoppingReceipt(true), on_conflict: shoppingScopeChanged,
});
// § 13.11: a repeat with the same request_id within 24 hours gets the first call's result.
simple(meals, "shopping_generate", "POST", by("/events/", "event_id", "/meals/shopping-list"), {
  prepare: festivalOfClub, body: shoppingBody(false), response: shoppingReceipt(false),
});
// No list yet is an empty answer (the service's 404 sentence), not an error.
simple(meals, "shopping_get", "GET", by("/events/", "event_id", "/meals/shopping-list"), {
  prepare: festivalOfClub, empty_on: ["Für dieses Fest gibt es noch keine Einkaufsliste"],
  response: (value) => {
    const answer = record(redactEventPlanValue(value));
    return { ...answer, items: (Array.isArray(answer.items) ? answer.items : []).map(shoppingItem) };
  },
});
// § 12.15, § 12.16: one item at a time; only the given fields go (the service tells left out from null).
simple(meals, "shopping_check", "PATCH", (i) => `/events/${encodeURIComponent(string(i, "event_id"))}/meals/shopping-list/items/${encodeURIComponent(string(i, "item_id"))}`, {
  prepare: festivalOfClub, body: (i) => object(i, "changes"),
  response: (value) => shoppingItem(value),
});

simple(ownGroups, "get", "GET", by("/events/", "event_id", "/own-groups"), { prepare: festivalOfClub });
const groupsOf = (value: JsonValue | undefined): JsonObject[] => (Array.isArray(value) ? value : []).map(asObject);
simple(ownGroups, "set", "PUT", by("/events/", "event_id", "/own-groups"), {
  // guest-clubs v6.1 § 2: seats kept free only at a service that knows them; without the key the call goes as before.
  prepare: checked(strongVersion, festivalOfClub, async (input, client, context) => {
    if (namesReservedSeats(input)) await requireGuestCapability(string(input, "event_id"), "guest_clubs", GUEST_CLUBS_BY_HAND, client, context);
    return input;
  }),
  body: (i) => ({ groups: i.groups ?? [], release_tables: i.release_tables === true }),
  if_match: ifMatchGiven,
  // § 1.4: the service names the group by its label, which is free text: the position in the sent list goes on.
  coded_refusal: (coded, error, context, input) => {
    const answer = asObject(coded);
    if (answer.code !== "reserved_below_reported") return undefined;
    const at = groupsOf(input.groups).findIndex((group) => group.label === answer.label);
    return areaDayRenamed(error, context, listDetail("reserved_below_reported", "Position", at >= 0 ? [at + 1] : []));
  },
  after: async (answer, input, _client, context, raw) => {
    const stored = groupsOf(asObject(raw).groups);
    const missing = groupsOf(input.groups).flatMap((group, index) => {
      if (group.reserved_seats === undefined) return [];
      const same = (item: JsonObject) => typeof group.id === "string" ? sameId(item.id, group.id) : item.label === group.label;
      return stored.some((item) => same(item) && (item.reserved_seats ?? null) === group.reserved_seats) ? [] : [`reserved_seats_gruppe_${index + 1}`];
    });
    if (missing.length > 0) throw fieldNotSavedError(context, missing);
    return answer;
  },
});

const HELD_REASON_SET: ReadonlySet<string> = new Set(HELD_REASONS);
const TABLE_ISSUES = new Set(["capacity", "registration_missing", "club_missing", "user_missing", "unknown_type"]);
// event_id is the festival day (§ 10.22). inconsistent_tables[].reason is a fixed code of the
// service; it passes as code, an unknown one as other, never as free text.
simple(tables, "suggest", "GET", by("/events/", "event_id", "/table-suggestion"), {
  prepare: festivalOfClub,
  // catering v4 § 2.1: rules as a comma list (also empty: the rule mode without rules);
  // without rules the legacy call. release_inactive goes only in the rule mode.
  query: (i) => ({
    plan_id: string(i, "plan_id"),
    ...(Array.isArray(i.rules) ? { rules: i.rules.map(String).join(",") } : {}),
    ...(Array.isArray(i.rules) && i.release_inactive === true ? { release_inactive: "true" } : {}),
  }),
  response: (value) => {
    const answer = record(redactEventPlanValue(value));
    const issues = Array.isArray(answer.inconsistent_tables) ? answer.inconsistent_tables.map(asObject) : [];
    const list = (key: string) => (Array.isArray(answer[key]) ? (answer[key] as JsonValue[]).map(withParty) : []);
    // catering v3 § 2.1: the reason is a fixed code of the service; an unknown one passes as other.
    const held = Array.isArray(answer.held_by_inactive) ? answer.held_by_inactive.map(asObject) : null;
    // catering v4 § 2.6: the tables the rule mode would free, with the same fixed reasons.
    const release = Array.isArray(answer.release) ? answer.release.map(asObject) : null;
    const heldReason = (item: JsonObject) => ({ ...item, reason: typeof item.reason === "string" && HELD_REASON_SET.has(item.reason) ? item.reason : "other" });
    return {
      ...answer,
      assignments: list("assignments"),
      unassigned: list("unassigned"),
      ...(held ? { held_by_inactive: held.map(heldReason) } : {}),
      ...(release ? { release: release.map(heldReason) } : {}),
      inconsistent_tables: issues.map((item) => ({
        id: item.id ?? null,
        number: typeof item.number === "number" ? item.number : null,
        code: typeof item.reason === "string" && TABLE_ISSUES.has(item.reason) ? item.reason : "other",
      })),
    };
  },
});
// The suggestion's version is mandatory: the assignment is written only onto the situation the
// caller saw (412 otherwise, § 10.9), all tables or none.
simple(tables, "confirm", "POST", by("/events/", "event_id", "/table-suggestion/confirm"), {
  prepare: checked(strongVersion, festivalOfClub),
  // catering v4 § 3.1: rules and release_inactive bind the confirmation to the rule-mode call;
  // the two lists go only when given (an older service forbids unknown keys).
  body: (i) => ({
    plan_id: string(i, "plan_id"),
    assignments: i.assignments ?? [],
    ...(Array.isArray(i.rules) ? { rules: i.rules } : {}),
    ...(Array.isArray(i.rules) && i.release_inactive === true ? { release_inactive: true } : {}),
    ...(Array.isArray(i.release_table_ids) ? { release_table_ids: i.release_table_ids } : {}),
    ...(Array.isArray(i.vacate_table_ids) ? { vacate_table_ids: i.vacate_table_ids } : {}),
  }),
  if_match: ifMatchGiven,
  response: (value) => {
    const answer = record(redactEventPlanValue(value));
    return { ...answer, assigned: Array.isArray(answer.assigned) ? answer.assigned.map(withParty) : [] };
  },
});

// Frees tables of parties that need none (catering v3 § 2.2): the day must be the selected club's,
// the suggestion's version as read is mandatory (412 with the current suggestion otherwise: read
// the suggestion again), all named tables or none.
simple(tables, "release", "POST", by("/events/", "event_id", "/table-suggestion/release"), {
  prepare: checked(strongVersion, festivalOfClub),
  body: (i) => ({ plan_id: string(i, "plan_id"), table_ids: i.table_ids ?? [] }),
  if_match: ifMatchGiven,
  // A receipt without the new version or without exactly the named tables is no proof of the
  // write: the outcome is unclear, not a success (codex CLI catering v3, finding 4).
  response: (value, input, context) => {
    const answer = asObject(value);
    const asked = new Set((Array.isArray(input.table_ids) ? input.table_ids : []).map((id) => String(id).toLowerCase()));
    const released = Array.isArray(answer.released) ? answer.released.map((id) => String(id).toLowerCase()) : [];
    const complete = released.length === asked.size && released.every((id) => asked.has(id));
    if (!complete || typeof answer.tables_version !== "string" || answer.tables_version === "") {
      throw createConnectorError({
        code: "UPSTREAM_UNAVAILABLE", retryable: false, request_id: context.request_id, detail: "festival_release_receipt",
        message: "Der Festdienst hat die Freigabe nicht vollständig bestätigt. Bitte den Vorschlag neu lesen, bevor erneut freigegeben wird.",
      });
    }
    return { released: answer.released as JsonValue[], tables_version: answer.tables_version };
  },
});

const parade = "cai.event.30.parade_get_set_export" as const;
simple(parade, "get", "GET", by("/events/", "event_id", "/parade"), { versioned: "groups" });
// public-sections v3 § 1.2, § 6: flag and role_ids are sent only when the caller names them (missing keeps).
// On an older service (rows without flag) they are not sent and the answer says so; an empty list is
// written and the echo says it. The header X-Parade-Carryover-Lost names the positions that lost them.
const paradeFieldsNamed = (i: JsonObject) => Array.isArray(i.groups) && i.groups.some((group) => {
  const row = asObject(group);
  return row.flag !== undefined || row.role_ids !== undefined;
});
const PARADE_OLD_SERVICE = "Aufstellung gespeichert; Fahne und Personen nicht gespeichert (Dienst zu alt).";
simple(parade, "set", "PUT", by("/events/", "event_id", "/parade"), {
  prepare: async (input, client, context) => {
    await eventOfClub(input, client, context, true);
    // public-sections v4 § 4: assembly fields only when the festival's service reports v4; an older one
    // would drop them silently (strict form missing), so they are refused before anything is written.
    if (namesAssembly(input)) {
      await requireGuestCapability(await festivalRootId(string(input, "event_id"), client, context), "public_sections", "v4", client, context);
    }
    if (!paradeFieldsNamed(input)) return input;
    const rows = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(string(input, "event_id"))}/parade`, context });
    const list = Array.isArray(rows) ? rows.map(asObject) : [];
    if (list.length === 0) return { ...input, parade_echo_check: true };
    if (list.some((row) => "flag" in row)) return input;
    const groups = (input.groups as JsonValue[]).map((group) => {
      const { flag: _flag, role_ids: _roles, ...rest } = asObject(group);
      return rest;
    });
    return { ...input, groups, parade_fields_dropped: true };
  },
  body: (i) => ({ groups: i.groups!, ...(i.confirm_drop_assembly_group_ids !== undefined ? { confirm_drop_assembly_group_ids: i.confirm_drop_assembly_group_ids } : {}) }),
  if_match: (i) => quotedVersion(string(i, "version")),
  refusal_reason: (detail, code) => code === "VALIDATION_FAILED" && /Rolle gehört nicht zu diesem Fest/u.test(detail) ? "parade_role_not_in_festival" : undefined,
  // § 1.3: the 409 names the positions; the CLI shows them and nothing is written.
  on_conflict: (detail, _input, context) => {
    const coded = asObject(detail);
    const reason = coded.code === "assembly_other_group" ? "parade_assembly_other_group" : coded.code === "assembly_dropped" ? "parade_assembly_dropped" : null;
    if (reason === null) return undefined;
    throw refusal(context, "CONFLICT", listDetail(reason, "Positionen", positionsOf(coded.positions)), PARADE_ASSEMBLY_MESSAGES[reason]!);
  },
  // § 1.3 "Echo prüfen": every sent assembly field must come back; otherwise "nicht gespeichert" with the positions.
  after: async (answer, input, _client, context) => {
    const missing = paradeEchoMissing(input, answer);
    if (missing.length > 0) throw fieldNotSavedError(context, missing);
    return answer;
  },
  with_etag: (value, etag, input, lost) => {
    const groups = redactEventPlanValue(value);
    const rows = Array.isArray(groups) ? groups.map(asObject) : [];
    const echoLacksFields = input.parade_echo_check === true && rows.length > 0 && !rows.some((row) => "flag" in row);
    return {
      groups,
      version: plainVersion(etag),
      ...(typeof lost === "string" ? { carryover_lost: lost.split(",").map((part) => part.trim()).filter((part) => /^\d+$/u.test(part)).map(Number) } : {}),
      ...(input.parade_fields_dropped === true || echoLacksFields ? { notice: PARADE_OLD_SERVICE } : {}),
    };
  },
});
// Only the announcer list: the list of the festival lead carries contact names and phone numbers.
simple(parade, "export", "GET", by("/events/", "event_id", "/parade/export"), {
  query: () => ({ audience: "announcer", format: "csv" }),
  csv: { filename: "aufstellung-sprecher.csv" },
});

// Festival roles with consent per purpose (public-sections v3 § 1.4): the whole list is replaced with the
// version read (If-Match). member_id comes along: leaving it out of a set would unlink the member.
const festivalRoles = "cai.event.40.festival_roles" as const;
// festival-roles v1 § 10.1: role_type_id and role_label (the club's label of the type) pass; role is the mirror.
const ROLE_FIELDS = [
  "id", "event_id", "role", "role_type_id", "role_label", "member_id", "display_name", "title", "sort_order", "is_public", "public_basis", "consent_at", "consent_text_version",
  "is_minor", "guardian_confirmed", "minor_age_14_plus", "minor_own_consent",
  "consent_parade", "consent_parade_at", "consent_parade_text_version", "consent_plan", "consent_plan_at", "consent_plan_text_version",
] as const;
function rolesView(value: JsonValue, etag: string | null): JsonObject {
  const rows = Array.isArray(value) ? value.map(asObject) : [];
  return {
    roles: rows.map((row) => Object.fromEntries(ROLE_FIELDS.filter((name) => row[name] !== undefined).map((name) => [name, row[name]!]))),
    version: plainVersion(etag),
  };
}
simple(festivalRoles, "get", "GET", by("/events/", "event_id", "/festival-roles"), { prepare: festivalOfClub, with_etag: rolesView });
simple(festivalRoles, "set", "PUT", by("/events/", "event_id", "/festival-roles"), {
  // festival-roles v1 § 6: a set that names role_type_id reads the types first; an older service ends
  // without writing. Only rows with an old role go to an older service.
  prepare: async (input, client, context) => {
    const checked = await festivalOfClub(input, client, context);
    if (namesRoleType(input.roles)) await readRoleTypes(string(input, "event_id"), client, context);
    return checked;
  },
  body: (i) => ({ roles: i.roles! }),
  if_match: (i) => quotedVersion(string(i, "version")),
  with_etag: rolesView,
});

// Festival role types and club templates (festival-roles v1 § 3.1-3.3, § 10.2-10.5).
const roleTypes = "cai.event.42.festival_role_types" as const;
const TYPE_FIELDS = [
  "id", "event_id", "label", "label_plural", "short_label", "icon", "head_text", "sort_order", "im_einsatz_nennen", "legacy_key",
  "source_template_id", "person_count", "consented_person_count",
] as const;
const TEMPLATE_FIELDS = ["id", "label", "label_plural", "short_label", "icon", "head_text", "sort_order", "im_einsatz_nennen"] as const;
const pick = (row: JsonObject, fields: readonly string[]): JsonObject =>
  Object.fromEntries(fields.filter((name) => row[name] !== undefined).map((name) => [name, row[name]!]));
const rows = (value: JsonValue): JsonObject[] => Array.isArray(value) ? value.map(asObject) : [];
function typesView(types: JsonObject[], etag: string | null, durchsicht = false): JsonObject {
  const shaped = types.map((row) => pick(row, TYPE_FIELDS));
  return {
    types: shaped,
    version: plainVersion(etag),
    ...(durchsicht ? { durchsicht: roleTypeReview(shaped), durchsicht_hinweis: LABEL_RULE_SENTENCE } : {}),
  };
}
/** The 409 of § 3.1 Nr. 1 names the club's label; it passes as a fixed code without it. */
function roleTypeRefusal(detail: string, code: string): string | undefined {
  if (code === "CONFLICT" && /^Die Festrolle „[^\n]{0,300}“ hat noch Personen$/u.test(detail)) return "festival_role_type_has_persons";
  return undefined;
}
/** § 10.4: the templates of the club of the sign-in only; the input's club is bound by OAuth, checked again. */
async function ownClubTemplates(input: JsonObject, _client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  if (!sameId(input.club_id, context.club_id ?? undefined)) {
    throw refusal(context, "VALIDATION_FAILED", "festival_role_templates_other_club", "Festrollen-Vorlagen gibt es nur für den angemeldeten Verein.");
  }
  return input;
}
const templatesPath = (input: JsonObject) => `/clubs/${encodeURIComponent(string(input, "club_id"))}/festival-role-templates`;
/** Reads the club's templates; an older service ends without writing (§ 6). */
async function readTemplates(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  let etag: string | null = null;
  let value: JsonValue;
  try {
    value = await client.request<JsonValue>({ method: "GET", service: "event", path: templatesPath(input), context, on_etag: (header) => { etag = header; } });
  } catch (error) {
    if (roleTypesMissing(error)) throw roleTypesUnavailable(context);
    throw error;
  }
  return { templates: rows(value).map((row) => pick(row, TEMPLATE_FIELDS)), version: plainVersion(etag) };
}
add(roleTypes, "get", {
  method: "GET", service: "event", path: by("/events/", "event_id", "/festival-role-types"), prepare: festivalOfClub,
  run: async (input, client, context) => {
    const { types, etag } = await readRoleTypes(string(input, "event_id"), client, context);
    return typesView(types, etag, input.durchsicht === true);
  },
});
simple(roleTypes, "set", "PUT", by("/events/", "event_id", "/festival-role-types"), {
  // § 6: the read before the write recognises an older service; nothing is written there.
  prepare: async (input, client, context) => {
    const checked = await festivalOfClub(input, client, context);
    await readRoleTypes(string(input, "event_id"), client, context);
    return checked;
  },
  body: (i) => ({ types: i.types! }),
  if_match: (i) => quotedVersion(string(i, "version")),
  with_etag: (value, etag) => typesView(rows(value), etag),
  refusal_reason: roleTypeRefusal,
});
add(roleTypes, "suggestions", {
  method: "GET", service: "event", path: by("/events/", "event_id", "/festival-role-types/suggestions"), prepare: festivalOfClub,
  run: async (input, client, context) => {
    let value: JsonValue;
    try {
      value = await client.request<JsonValue>({ method: "GET", service: "event", path: `${roleTypesPath(string(input, "event_id"))}/suggestions`, context });
    } catch (error) {
      if (roleTypesMissing(error)) throw roleTypesUnavailable(context);
      throw error;
    }
    const answer = asObject(value);
    return {
      club: rows(answer.club ?? null).map((row) => pick(row, TEMPLATE_FIELDS)),
      platform: rows(answer.platform ?? null).map((row) => pick(row, ["label", "label_plural", "head_text", "icon"])),
    };
  },
});
add(roleTypes, "templates_get", {
  method: "GET", service: "event", path: templatesPath, prepare: ownClubTemplates, run: readTemplates,
});
simple(roleTypes, "templates_set", "PUT", templatesPath, {
  // The club of the sign-in only (§ 10.4); the read before the write recognises an older service (§ 6).
  prepare: async (input, client, context) => {
    const checked = await ownClubTemplates(input, client, context);
    await readTemplates(checked, client, context);
    return checked;
  },
  body: (i) => ({ templates: i.templates! }),
  if_match: (i) => quotedVersion(string(i, "version")),
  with_etag: (value, etag) => ({ templates: rows(value).map((row) => pick(row, TEMPLATE_FIELDS)), version: plainVersion(etag) }),
});

const festival = "cai.event.31.festival_kinds_profile_template_apply" as const;
simple(festival, "kinds", "GET", fixed("/festival-kinds"));
// A festival without a profile yet answers null, not NOT_FOUND.
// The version comes along so profile_set can send it back (S7).
simple(festival, "profile", "GET", by("/events/", "event_id", "/festival-profile"), {
  empty_on: ["Noch kein Festprofil"],
  versioned: "profile",
  // public-sections v3 § 6: with durchsicht every public free text of profile and parade is listed.
  after: async (answer, input, client, context) => {
    if (input.durchsicht !== true) return answer;
    const shaped = asObject(answer);
    const profile = asObject(shaped.profile ?? null);
    let groups: JsonValue = [];
    try {
      groups = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(string(input, "event_id"))}/parade`, context });
    } catch (error) {
      if (!isConnectorError(error)) throw error;
    }
    // festival-roles v1 § 10.5: the public labels of the role types join the review; an older service
    // without types (or a refusal) leaves them out.
    let typeTexts: JsonObject[] = [];
    try {
      typeTexts = roleTypeReview((await readRoleTypes(string(input, "event_id"), client, context)).types);
    } catch (error) {
      if (!isConnectorError(error)) throw error;
    }
    return { ...shaped, durchsicht: [...publicTexts(profile, Array.isArray(groups) ? groups.map(asObject) : []), ...typeTexts] };
  },
});
/** The public free texts of a festival profile and its parade, for the review (public-sections v3 § 1.5, § 2.6). */
function publicTexts(profile: JsonObject, groups: JsonObject[]): JsonObject[] {
  const out: JsonObject[] = [];
  const add = (feld: string, text: JsonValue | undefined) => {
    if (typeof text === "string" && text.trim() !== "") out.push({ feld, text: text.length > 6_000 ? text.slice(0, 6_000) : text });
  };
  const list = (value: JsonValue | undefined): JsonObject[] => Array.isArray(value) ? value.map(asObject) : [];
  add("motto", profile.motto);
  list(profile.greetings).forEach((entry, index) => {
    add(`grusswort_${index + 1}_autor`, entry.author_name); add(`grusswort_${index + 1}_titel`, entry.author_title); add(`grusswort_${index + 1}_text`, entry.text);
  });
  const travel = asObject(profile.travel ?? null);
  for (const [name, value] of Object.entries(travel)) add(`anreise_${name}`, value);
  list(profile.faq).forEach((entry, index) => { add(`frage_${index + 1}`, entry.question); add(`antwort_${index + 1}`, entry.answer); });
  list(profile.chronik).forEach((entry) => { add(`chronik_${String(entry.jahr ?? "")}_titel`, entry.titel); add(`chronik_${String(entry.jahr ?? "")}_text`, entry.text); });
  const route = asObject(profile.parade_route ?? null);
  add("festzug_aufstellung", route.assembly_text); add("festzug_start", route.start_text); add("festzug_ziel", route.end_text);
  const rules = asObject(profile.festordnung ?? null);
  if (rules.status === "published") {
    add("festordnung_geltungsbereich", rules.scope_text);
    list(rules.rules).forEach((rule, index) => { add(`festordnung_${index + 1}_titel`, rule.title); add(`festordnung_${index + 1}_text`, rule.text); });
  }
  groups.forEach((group) => add(`festzug_gruppe_${String(group.position ?? "")}`, group.name));
  return out;
}
const PROFILE_ECHO_FIELDS = ["start_text", "end_text"] as const;
/** After a write: the new fields of public-sections v3 that were sent must show in the answer (older service, silent drop). */
function profileNotKept(sent: JsonObject, stored: JsonObject): string[] {
  const missing: string[] = [];
  const route = sent.parade_route !== null && typeof sent.parade_route === "object" && !Array.isArray(sent.parade_route) ? sent.parade_route : null;
  const storedRoute = asObject(stored.parade_route ?? null);
  for (const name of PROFILE_ECHO_FIELDS) {
    const value = route?.[name];
    if (typeof value === "string" && value.trim() !== "" && storedRoute[name] !== value.trim() && storedRoute[name] !== value) missing.push(name);
  }
  const rules = sent.festordnung;
  if (rules !== null && rules !== undefined && typeof rules === "object" && !Array.isArray(rules)) {
    const storedRules = stored.festordnung;
    if (storedRules === null || storedRules === undefined || typeof storedRules !== "object" || Array.isArray(storedRules) || storedRules.status !== rules.status) missing.push("festordnung");
  }
  return missing;
}
// S7, contract event-festival-public-sections v1 § 9.1: with the read version If-Match, without one
// the write may only create (If-None-Match: *). Replaces the whole profile; it is public.
simple(festival, "profile_set", "PUT", by("/events/", "event_id", "/festival-profile"), {
  // The festival must belong to the selected club: the service only checks the person's rights,
  // which may also cover another club (codex 2026-12-07, finding 2).
  prepare: festivalOfClub,
  body: (i) => object(i, "profile"),
  if_match: (i) => {
    const version = optionalString(i, "version");
    return version ? quotedVersion(version) : undefined;
  },
  create_only: (i) => optionalString(i, "version") === undefined,
  versioned: "profile",
  refusal_reason: (detail, code) => code === "VALIDATION_FAILED" && /Route ohne Tag, Zeit oder Plan/u.test(detail) ? "parade_route_without_anchor" : undefined,
  // v3 § 6: only the fields the caller named go out (missing keeps); the echo must show them.
  after: async (answer, input, _client, context) => {
    const stored = asObject(asObject(answer).profile ?? null);
    const missing = profileNotKept(object(input, "profile"), stored);
    if (missing.length > 0) throw fieldNotSavedError(context, missing);
    return answer;
  },
});
// OUTSIDE_FESTIVAL: a template day or its program item lies outside the festival (event-service #247).
const SKIP_CODES = new Set(["NOT_MULTI_DAY", "EXISTS", "NO_MATCHING_DAY", "OUTSIDE_FESTIVAL", "TASK_SERVICE_UNAVAILABLE"]);
simple(festival, "template_apply", "POST", by("/events/", "event_id", "/festival-template/apply"), {
  body: direct(["operation", "club_id", "confirmation", "event_id"]),
  // skipped[].reason is a fixed code of the service; an unknown one becomes OTHER, never free text.
  response: (value) => {
    const answer = record(redactEventPlanValue(value));
    const skipped = Array.isArray(answer.skipped) ? answer.skipped : [];
    return {
      ...answer,
      skipped: skipped.map((entry) => {
        const item = record(entry);
        const reason = typeof item.reason === "string" && SKIP_CODES.has(item.reason) ? item.reason : "OTHER";
        return { what: item.what ?? "task", name: typeof item.name === "string" ? item.name : "", code: reason };
      }),
    };
  },
});

// Free event page (contract event-seite-geruest v1 § 8, v1.1).
const scaffold = "cai.event.35.page_scaffold" as const;
const SCAFFOLD_WARNING_KEYS = ["klasse", "regel", "schwere", "zeile", "slot", "text"] as const;
/**
 * The skeleton as the caller may edit it, field by field: the slot names and texts are the
 * club's own content, so the generic privacy filter (it strips keys such as "token") must not
 * touch them, and nothing beyond the read model goes out.
 */
function scaffoldView(value: JsonValue, etag: string | null): JsonObject {
  const row = asObject(value);
  const warnings = Array.isArray(row.warnings) ? row.warnings : [];
  const header = asObject(row.header ?? null);
  const fonts = asObject(row.fonts ?? null);
  return {
    scaffold: {
      event_id: row.event_id ?? null,
      mode: row.mode ?? null,
      html: typeof row.html === "string" ? row.html : "",
      css: typeof row.css === "string" ? row.css : "",
      slots: slotList(row.slots),
      // v2 § 0; a service that does not know the fields yet leaves them out.
      header: typeof header.html === "string" ? { html: header.html, slots: slotList(header.slots) } : null,
      fonts: Object.keys(fonts).length > 0 ? fonts : null,
      motion_css: typeof row.motion_css === "string" ? row.motion_css : "",
      // v4 § 5: the stored assets; a service before stage 3 sends none.
      ...(row.assets === undefined ? {} : { assets: assetList(row.assets) }),
      rules_version: row.rules_version ?? null,
      updated_at: row.updated_at ?? null,
      // v3 § 2, § 5: the row's phase; a service before v3 sends none.
      ...(row.phase === undefined ? {} : { phase: scaffoldPhaseOf(row.phase) }),
    },
    ...scaffoldPhaseFields(row),
    // v5.4 § 4.1: a stored form of writer stage 7 needs formen_stand 7 in set and preview.
    ...(neededWriterStage(row) === null ? {} : { formen_stand_noetig: neededWriterStage(row)! }),
    // v4 § 5: the files the write references, only in the answer of a write.
    ...(Array.isArray(row.datei_verweise) ? { datei_verweise: fileReferences(row.datei_verweise) } : {}),
    warnings: warnings.slice(0, SCAFFOLD_MAX_WARNINGS).map((entry) => {
      const item = asObject(entry);
      return Object.fromEntries(SCAFFOLD_WARNING_KEYS.filter((name) => item[name] !== undefined && item[name] !== null).map((name) => [name, item[name]!]));
    }),
    warnings_total: warnings.length,
    // The value set, mode and delete take back as expected_etag (§ 8).
    etag: plainVersion(etag),
  };
}
/** v4 § 5: the stored assets as name and file id; anything else of a row stays out. */
function assetList(value: JsonValue | undefined): JsonValue {
  if (!Array.isArray(value)) return null;
  return value.map(asObject).filter((item) => typeof item.name === "string" && typeof item.file_id === "string")
    .slice(0, SCAFFOLD_MAX_ASSETS).map((item) => ({ name: item.name!, file_id: item.file_id! }));
}
/** v4 § 5: datei_verweise {wo, file_id, typ} of a write; the place names the caller's own skeleton. */
function fileReferences(value: JsonValue[]): JsonObject[] {
  return value.map(asObject)
    .filter((item) => typeof item.wo === "string" && typeof item.file_id === "string" && typeof item.typ === "string")
    .slice(0, 400).map((item) => ({ wo: item.wo!, file_id: item.file_id!, typ: item.typ! }));
}
const SCAFFOLD_PHASE_SET: ReadonlySet<string> = new Set(SCAFFOLD_PHASES);
function scaffoldPhaseOf(value: JsonValue | undefined): JsonValue {
  return typeof value === "string" && SCAFFOLD_PHASE_SET.has(value) ? value : null;
}
/**
 * What only the general row carries (v3 § 2): the stored phase rows with their ETag, the phase
 * the public page shows now and its next boundary. Left out when the service does not send them.
 */
function scaffoldPhaseFields(row: JsonObject): JsonObject {
  if (!Array.isArray(row.phases)) return {};
  return {
    phases: row.phases.map(asObject).filter((item) => scaffoldPhaseOf(item.phase) !== null).slice(0, 3).map((item) => ({
      phase: item.phase!,
      etag: typeof item.etag === "string" ? plainVersion(item.etag) : null,
      rules_version: typeof item.rules_version === "number" ? item.rules_version : null,
      updated_at: typeof item.updated_at === "string" ? item.updated_at : null,
    })),
    current_phase: scaffoldPhaseOf(row.current_phase),
    phase_until: typeof row.phase_until === "string" ? row.phase_until : null,
  };
}
/** ?phase= of show and delete (v3 § 5); none for the general skeleton. */
const phaseQuery = (i: JsonObject): Record<string, string> | undefined => {
  const phase = optionalString(i, "phase");
  return phase ? { phase } : undefined;
};
const phaseBody = (i: JsonObject): JsonObject => {
  const phase = optionalString(i, "phase");
  return phase ? { phase } : {};
};
/**
 * delete with a phase reads that phase itself first and stops without deleting (v3 § 5) when
 * the service does not know phase skeletons yet (the answer has no field phase: an older
 * service would ignore ?phase= and delete the general skeleton) or when the ETag it read is not
 * the caller's expected_etag. The service binds the delete to event, phase, row and version again.
 */
async function phaseOfClubForDelete(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  await eventOfClub(input, client, context);
  const phase = optionalString(input, "phase");
  if (!phase) return input;
  let etag: string | null = null;
  const row = asObject(await client.request<JsonValue>({
    method: "GET", service: "event", context,
    path: `/events/${encodeURIComponent(string(input, "event_id"))}/page-scaffold`,
    query: { phase },
    on_etag: (value: string | null) => { etag = value; },
  }));
  if (row.phase !== phase) {
    throw refusal(context, "CONFLICT", "scaffold_phases_unknown", "Der Dienst kennt noch keine Phasengerüste.");
  }
  if (plainVersion(etag) !== plainVersion(string(input, "expected_etag"))) {
    throw refusal(context, "CONFLICT", "scaffold_version_conflict", "Der Stand wurde inzwischen geändert.");
  }
  return input;
}
/** The slots as the service stores them: show's list ({ name, kind, config }) becomes { name: { kind, config } }. */
function slotObject(value: JsonValue | undefined): JsonObject {
  if (!Array.isArray(value)) return asObject(value ?? null);
  return Object.fromEntries(value.map((entry) => {
    const { name, ...slot } = asObject(entry);
    return [String(name), slot];
  }));
}
/** As a list with the names: the form set and preview take back unchanged. */
function slotList(value: JsonValue | undefined): JsonObject[] {
  return Object.entries(asObject(value ?? null)).map(([name, entry]) => ({ name, ...asObject(entry) }));
}
/** Only the fields the caller named: the service keeps the others (v2 § 0). */
function scaffoldExtras(i: JsonObject): JsonObject {
  const header = i.header === undefined || i.header === null ? i.header : asObject(i.header);
  return {
    ...(header === undefined ? {} : { header: header === null ? null : { html: string(header, "html"), slots: slotObject(header.slots) } }),
    ...(i.fonts === undefined ? {} : { fonts: i.fonts }),
    ...(typeof i.motion_css === "string" ? { motion_css: i.motion_css } : {}),
    // v4 § 5: missing keeps the stored assets, null empties them.
    ...(i.assets === undefined ? {} : { assets: i.assets === null ? null : (i.assets as JsonValue[]).map((item) => ({ name: string(asObject(item), "name"), file_id: string(asObject(item), "file_id") })) }),
  };
}
/**
 * The body of set and preview. rules_version is the writer stage (event-seite-geruest v4 § 12
 * "Alte CLI", v5.4 § 1): a stored skeleton with forms of a higher stage is then refused with 409
 * scaffold_neuere_formen instead of being overwritten unnoticed. v5.4 § 4.1: the caller says with
 * formen_stand which forms it knows; the connector sends min(formen_stand, 7), without it 6, so an
 * old script never replaces a stored video. Never the rules_version of an answer (the
 * club-service's rule number of a stored row); the input schema does not take that field.
 */
const scaffoldBody = (i: JsonObject): JsonObject => ({
  html: string(i, "html"),
  css: typeof i.css === "string" ? i.css : "",
  slots: slotObject(i.slots),
  ...scaffoldExtras(i),
  rules_version: writerStage(i.formen_stand),
});
const expectedEtag = (i: JsonObject) => {
  const etag = optionalString(i, "expected_etag");
  return etag ? quotedVersion(etag) : undefined;
};
// show is a read: the event-service guards only writes by X-Expected-Club-Id, so the event read
// must succeed and name the selected club; no guard may stand in for it.
const eventOfClubForRead = (input: JsonObject, client: ComvenioApiClient, context: RequestContext) => eventOfClub(input, client, context, false);
simple(scaffold, "show", "GET", by("/events/", "event_id", "/page-scaffold"), { prepare: eventOfClubForRead, query: phaseQuery, with_etag: scaffoldView });
simple(scaffold, "set", "PUT", by("/events/", "event_id", "/page-scaffold"), {
  body: (i) => ({ mode: string(i, "mode"), ...scaffoldBody(i), ...phaseBody(i) }),
  if_match: expectedEtag,
  create_only: (i) => i.create === true,
  version_conflict: "scaffold_version_conflict",
  with_etag: scaffoldView,
});
simple(scaffold, "mode", "PATCH", by("/events/", "event_id", "/page-scaffold/mode"), {
  body: (i) => ({ mode: string(i, "mode") }),
  if_match: expectedEtag,
  version_conflict: "scaffold_version_conflict",
  with_etag: scaffoldView,
});
// A soft delete: the row stays empty in mode studio and every preview is revoked (v1.1 § 3.2).
// With a phase only that row and the previews of that phase (v3 § 2, § 5).
simple(scaffold, "delete", "DELETE", by("/events/", "event_id", "/page-scaffold"), {
  prepare: phaseOfClubForDelete,
  query: phaseQuery,
  if_match: expectedEtag,
  version_conflict: "scaffold_version_conflict",
  response: (_value, i): JsonObject => {
    const phase = optionalString(i, "phase");
    return phase
      ? { deleted: true, phase, previews_revoked: "phase", hint: `Das Gerüst der Phase ${phase} ist gelöscht, ebenso die Vorschauen dieser Phase. Die allgemeine Seite und die übrigen Vorschauen bleiben.` }
      : { deleted: true, mode: "studio", previews_revoked: true };
  },
});
/**
 * The preview link holds the one-time token in its fragment (§ 6): it goes out once, as the url,
 * and never as a field of its own. The service answers a path of the web app; the connector does
 * not know the web host of its environment.
 */
simple(scaffold, "preview", "POST", by("/events/", "event_id", "/page-scaffold/preview"), {
  // event-live-status v1 § 6: zeitpunkt only when given; the service binds it to the token.
  body: (i) => ({ ...scaffoldBody(i), ...(typeof i.ttl_hours === "number" ? { ttl_hours: i.ttl_hours } : {}), ...phaseBody(i), ...(typeof i.zeitpunkt === "string" ? { zeitpunkt: i.zeitpunkt } : {}) }),
  // The event changed its department or was locked while the preview was written (v1.1 § 3.4).
  version_conflict: "scaffold_event_changed",
  response: (value) => {
    const answer = asObject(value);
    return {
      preview_id: answer.preview_id ?? null,
      expires_at: answer.expires_at ?? null,
      url: typeof answer.url === "string" ? answer.url : null,
      ...(answer.phase === undefined ? {} : { phase: scaffoldPhaseOf(answer.phase) }),
      ...(typeof answer.zeitpunkt === "string" || answer.zeitpunkt === null ? { zeitpunkt: answer.zeitpunkt } : {}),
      ...(Array.isArray(answer.datei_verweise) ? { datei_verweise: fileReferences(answer.datei_verweise) } : {}),
      hint: "Der Link enthält das Vorschau-Token im Fragment (#t=…): nur an die Personen geben, die die Vorschau sehen sollen. Der Pfad gehört an die Adresse der Web-App dieser Umgebung. preview_revoke mit der preview_id widerruft ihn sofort."
        + (typeof answer.zeitpunkt === "string" ? " Die Vorschau zeigt Phase und Live-Status für den gebundenen Zeitpunkt, mit dem Band „Vorschau für …“." : ""),
    };
  },
});
// The event row may be locked while the preview is revoked (409 version_conflict, v1.1 § 3.4).
// Without preview_id every preview of the event ends (v2 § 11.5); the live skeleton stays.
simple(scaffold, "preview_revoke", "DELETE", (i) => {
  const previewId = optionalString(i, "preview_id");
  const base = `/events/${encodeURIComponent(string(i, "event_id"))}/page-scaffold`;
  return previewId ? `${base}/preview/${encodeURIComponent(previewId)}` : `${base}/previews`;
}, {
  version_conflict: "scaffold_event_changed",
  response: (_value, i): JsonObject => {
    const previewId = optionalString(i, "preview_id");
    return previewId ? { deleted: true, id: previewId } : { deleted: true, previews_revoked: true };
  },
});
// Menu template of the event (v4 § 6 E8, event-service routes/event_menu_template.py): the service
// reads the file of the club storage, the club-service checks it like a skeleton, only the
// checked copy is stored. The file itself stays in the club storage.
function menuTemplateView(value: JsonValue): JsonObject {
  const row = asObject(value);
  const warnings = Array.isArray(row.warnings) ? row.warnings : [];
  return {
    menu_template: {
      file_id: typeof row.file_id === "string" ? row.file_id : "",
      sha256: typeof row.sha256 === "string" ? row.sha256 : "",
      html: typeof row.html === "string" ? row.html : "",
      css: typeof row.css === "string" ? row.css : "",
      slots: slotList(row.slots),
      rules_version: typeof row.rules_version === "number" ? row.rules_version : null,
      updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
    },
    warnings: warnings.slice(0, SCAFFOLD_MAX_WARNINGS).map((entry) => {
      const item = asObject(entry);
      return Object.fromEntries(SCAFFOLD_WARNING_KEYS.filter((name) => item[name] !== undefined && item[name] !== null).map((name) => [name, item[name]!]));
    }),
  };
}
// "Nothing there yet" is an answer, not an error: show answers null.
simple(scaffold, "menu_template_show", "GET", by("/events/", "event_id", "/menu-template"), {
  prepare: eventOfClubForRead,
  empty_on: ["menu_template_not_found"],
  response: menuTemplateView,
});
simple(scaffold, "menu_template_set", "PUT", by("/events/", "event_id", "/menu-template"), {
  body: (i) => ({ file_id: string(i, "file_id") }),
  // Two first takeovers at once meet at the unique index of the service (409 version_conflict).
  version_conflict: "menu_template_version_conflict",
  response: menuTemplateView,
});
simple(scaffold, "menu_template_delete", "DELETE", by("/events/", "event_id", "/menu-template"), {
  response: (): JsonObject => ({
    deleted: true,
    menu_template: true,
    hint: "Die Kartenvorlage des Events ist entfernt; die Speisekarten-Slots zeigen wieder das Plattform-Aussehen. Die Datei bleibt in der Vereinsablage.",
  }),
});
// Design theme of the club storage (v4 § 5, event-service POST /events/{id}/design/thema): the
// checked copy {file_id, sha256, uebernommen_at, farben, schriften, css}; a later change of the
// file changes nothing until it is taken over again.
simple(scaffold, "theme_take_over", "POST", by("/events/", "event_id", "/design/thema"), {
  body: (i) => ({ file_id: string(i, "file_id") }),
  response: (value): JsonObject => {
    const copy = asObject(asObject(value).thema ?? null);
    const fonts = asObject(copy.schriften ?? null);
    return {
      thema: {
        file_id: typeof copy.file_id === "string" ? copy.file_id : "",
        sha256: typeof copy.sha256 === "string" ? copy.sha256 : "",
        uebernommen_at: typeof copy.uebernommen_at === "string" ? copy.uebernommen_at : null,
        farben: Object.entries(asObject(copy.farben ?? null)).filter((entry): entry is [string, string] => typeof entry[1] === "string")
          .slice(0, 32).map(([name, wert]) => ({ name, wert })),
        schriften: Object.keys(fonts).length > 0 ? fonts : null,
        css: typeof copy.css === "string" ? copy.css : "",
      },
      hint: "Comvenio hat eine geprüfte Kopie des Design-Themas gespeichert. Ändert sich die Datei in der Vereinsablage, gilt die Kopie weiter, bis du das Thema erneut übernimmst.",
    };
  },
});

simple("cai.plan.01.list", "list", "GET", by("/events/", "event_id", "/map-plans"));
simple("cai.plan.02.show", "show", "GET", by("/events/map-plans/", "plan_id", "/map"));
simple("cai.plan.03.create", "create", "POST", by("/events/", "event_id", "/map-plans"), { body: nested("plan") });
// public_stand_date (v1.5 § 7): read back from the plan; the fixed planner sentence comes with it.
simple("cai.plan.04.update", "update", "PATCH", by("/events/map-plans/", "plan_id"), {
  body: nested("changes"),
  refusal_reason: (detail, code) => code === "VALIDATION_FAILED" && /^plan_stand_in_future(?::|$)/u.test(detail) ? "plan_stand_in_future" : undefined,
  after: async (answer, input, client, context) => {
    const changes = object(input, "changes");
    await readBack(changes, context, async () =>
      asObject(asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/map-plans/${encodeURIComponent(string(input, "plan_id"))}/map`, context })).plan ?? null));
    return "public_stand_date" in changes ? { ...asObject(answer), notice: PLAN_STAND_NOTICE } : answer;
  },
});
simple("cai.plan.05.delete", "delete", "DELETE", by("/events/map-plans/", "plan_id"), { deleted_id: "plan_id" });

const zone = "cai.plan.06.zone_list_create_update_delete_link_unlink" as const;
simple(zone, "list", "GET", by("/events/map-plans/", "plan_id", "/map"), { response: (value) => redactEventPlanValue(record(value).zones ?? []) });
simple(zone, "create", "POST", fixed("/events/map-zones"), { body: nested("zone", (i) => ({ plan_id: i.plan_id! })) });
simple(zone, "update", "PATCH", by("/events/map-zones/", "zone_id"), { body: nested("changes") });
simple(zone, "delete", "DELETE", by("/events/map-zones/", "zone_id"), { deleted_id: "zone_id" });
simple(zone, "link", "POST", by("/events/map-zones/", "zone_id", "/areas"), { body: (i) => ({ area_id: i.area_id! }) });
simple(zone, "unlink", "DELETE", (i) => `/events/map-zones/${string(i, "zone_id")}/areas/${string(i, "area_id")}`, { deleted_id: "area_id" });

const table = "cai.plan.07.table_create_duplicate_update_delete" as const;
simple(table, "create", "POST", fixed("/events/tables"), { body: nested("table") });
simple(table, "duplicate", "POST", by("/events/tables/", "table_id", "/duplicate"));
simple(table, "update", "PATCH", by("/events/tables/", "table_id"), { body: nested("changes") });
simple(table, "delete", "DELETE", by("/events/tables/", "table_id"), { deleted_id: "table_id" });

const marker = "cai.plan.08.marker_create_update_delete" as const;
/**
 * Contract event-lageplan-marker-sichtbarkeit v1 § 4.2: an older event-service ignores `is_public`
 * silently and would keep an "internal" marker public. Before a write that names it, the CLI reads
 * whether the service knows it (create: `marker_visibility` of the planner aggregate; update: the
 * marker itself, 405 on an older service) and refuses without writing otherwise.
 */
function markerVisibilityUnsupported(context: RequestContext) {
  return refusal(context, "VALIDATION_FAILED", "marker_visibility_unsupported", "Der Dienst kennt die Sichtbarkeit von Markern noch nicht; es wurde nichts geschrieben.");
}
const sentVisibility = (input: JsonObject, field: "marker" | "changes"): boolean => {
  const value = input[field];
  return value !== null && typeof value === "object" && !Array.isArray(value) && "is_public" in value;
};
async function markerVisibilityKnown(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  if (sentVisibility(input, "marker")) {
    const data = asObject(input.marker!);
    const path = typeof data.plan_id === "string"
      ? `/events/map-plans/${encodeURIComponent(data.plan_id)}/map`
      : `/events/${encodeURIComponent(string(data, "event_id"))}/map`;
    const aggregate = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path, context }));
    if (aggregate.marker_visibility !== true) throw markerVisibilityUnsupported(context);
  } else if (sentVisibility(input, "changes")) {
    let current: JsonObject;
    try {
      current = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/map-markers/${encodeURIComponent(string(input, "marker_id"))}`, context }));
    } catch (error) {
      // 405 (route unknown on an older service) arrives as VALIDATION_FAILED: nothing ran.
      if (isConnectorError(error) && error.code === "VALIDATION_FAILED") throw markerVisibilityUnsupported(context);
      throw error;
    }
    if (typeof current.is_public !== "boolean") throw markerVisibilityUnsupported(context);
  }
  return input;
}
/** § 4.3: after the write the answer must carry the wanted value; otherwise the write step counts as partial. */
function markerVisibilityKept(field: "marker" | "changes") {
  return async (answer: JsonValue, input: JsonObject, _client: ComvenioApiClient, context: RequestContext, raw: JsonValue): Promise<JsonValue> => {
    if (!sentVisibility(input, field)) return answer;
    const wanted = asObject(input[field]!).is_public;
    const stored = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as JsonObject).is_public : undefined;
    if (stored !== wanted) {
      throw fieldNotSavedError(context, ["is_public"]);
    }
    return answer;
  };
}
simple(marker, "create", "POST", fixed("/events/map-markers"), { prepare: markerVisibilityKnown, body: nested("marker"), after: markerVisibilityKept("marker") });
simple(marker, "update", "PATCH", by("/events/map-markers/", "marker_id"), { prepare: markerVisibilityKnown, body: nested("changes"), after: markerVisibilityKept("changes") });
simple(marker, "delete", "DELETE", by("/events/map-markers/", "marker_id"), { deleted_id: "marker_id" });

const guest = "cai.plan.09.guest_list_add_update_delete" as const;
simple(guest, "list", "GET", by("/events/", "event_id", "/guests"));
simple(guest, "add", "POST", by("/events/", "event_id", "/guests"), { body: nested("guest") });
simple(guest, "update", "PATCH", by("/events/guests/", "guest_id"), { body: nested("changes") });
simple(guest, "delete", "DELETE", by("/events/guests/", "guest_id"), { deleted_id: "guest_id" });
simple("cai.plan.10.detail", "create", "POST", by("/events/map-zones/", "zone_id", "/detail-plan"), { body: nested("detail_plan") });

// The site plan as a picture: the public plan, the export page and the labels (plan-picture.ts). Reads only; the
// module checks the event of the call itself, it needs its title and its festival.
const ownEventCheck = { prepare: async (input: JsonObject) => input };
add("cai.plan.11.export", "export", { method: "GET", service: "event", path: by("/events/", "event_id", "/map-plans"), ...ownEventCheck, run: (i, c, ctx) => planExport(i, c, ctx) });
add("cai.plan.12.illustrate", "illustrate", { method: "GET", service: "event", path: by("/public/map-plans/", "plan_id", "/map"), ...ownEventCheck, run: (i, c, ctx) => planIllustrate(i, c, ctx) });
add("cai.plan.13.compose", "compose", { method: "GET", service: "event", path: by("/public/map-plans/", "plan_id", "/map"), ...ownEventCheck, run: (i, c, ctx) => planCompose(i, c, ctx) });

// 3D model of a main plan (contract event-lageplan-3d v1 § 2, § 6).
const model3d = "cai.plan.14.model" as const;
/**
 * The plan must belong to an event of the selected club before its model is read or written:
 * the service checks only the person's right, which may cover another club too (codex round
 * finding 1). The plan's event comes from its aggregate, then the event's club is compared.
 */
async function planOfClub(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const aggregate = await readForClubCheck(`/events/map-plans/${encodeURIComponent(string(input, "plan_id"))}/map`, client, context, false);
  const plan = aggregate && aggregate.plan && typeof aggregate.plan === "object" && !Array.isArray(aggregate.plan) ? asObject(aggregate.plan) : null;
  if (!plan || typeof plan.event_id !== "string") {
    throw refusal(context, "VALIDATION_FAILED", "event_not_in_club", "Das Event gehört nicht zum gewählten Verein.");
  }
  await eventOfClub({ ...input, event_id: plan.event_id }, client, context, false);
  return input;
}
/** An https link without user name or password (codex finding 4); anything else is dropped. */
const safeLink = (value: JsonValue | undefined): JsonValue => {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "" ? value : null;
  } catch {
    return null;
  }
};
const nullable = (value: JsonValue | undefined): JsonValue => value === undefined ? null : value;
const cameraOut = (value: JsonValue | undefined): JsonValue => {
  if (value === null || value === undefined) return null;
  const camera = asObject(value);
  return { target: camera.target ?? [], distance: camera.distance ?? 0, azimuth: camera.azimuth ?? 0, elevation: camera.elevation ?? 0 };
};
const PERSONS_TASK = "Modelldatei auf nicht öffentlich stellen und ein Modell ohne den Namen setzen.";
/**
 * The stored model, field by field: image_alt, note, credits and group names are the club's own
 * texts (the generic privacy filter must not touch them). Who confirmed the rights stays with the
 * service; the time of the confirmation comes along.
 */
function modelView(value: JsonValue): JsonObject {
  const row = asObject(value);
  const views = row.view === null || row.view === undefined ? null : asObject(row.view);
  const list = (entry: JsonValue | undefined): JsonValue[] => Array.isArray(entry) ? entry : [];
  return {
    model: {
      file_id: row.file_id ?? null,
      night_image_file_id: nullable(row.night_image_file_id),
      image_file_id: nullable(row.image_file_id),
      image_alt: typeof row.image_alt === "string" ? row.image_alt : "",
      note: nullable(row.note),
      credits: list(row.credits).map((entry) => {
        const credit = asObject(entry);
        return { text: typeof credit.text === "string" ? credit.text : "", url: safeLink(credit.url) };
      }),
      rights_confirmed: row.rights_confirmed === true,
      rights_confirmed_at: nullable(row.rights_confirmed_at),
      start_night: row.start_night === true,
      view: views ? { wide: cameraOut(views.wide), tall: cameraOut(views.tall) } : null,
      lights: list(row.lights),
      groups: list(row.groups).map((entry) => {
        const group = asObject(entry);
        return { id: group.id ?? "", name: group.name ?? "", color: group.color ?? "", filter: group.filter !== false };
      }),
      points: list(row.points).map((entry) => {
        const point = asObject(entry);
        return {
          area_id: point.area_id ?? null, group: nullable(point.group), symbol: nullable(point.symbol),
          position: point.position ?? [], image: nullable(point.image), view: cameraOut(point.view), provisional: point.provisional === true,
        };
      }),
      size_bytes: typeof row.size_bytes === "number" ? row.size_bytes : 0,
      sha256: typeof row.sha256 === "string" ? row.sha256 : "",
      // v3 § 6.1, § 7.3: the nodes flaeche_… for the surfaces, the roles declared for this file.
      ...(Array.isArray(row.surface_nodes) ? { surface_nodes: row.surface_nodes.filter((name): name is string => typeof name === "string") } : {}),
      ...(Array.isArray(row.model_persons) ? { model_persons: row.model_persons.filter((id): id is string => typeof id === "string") } : {}),
    },
    stale: row.stale === true,
    // lageplan-3d v2 § 6: the special names the service found in an inner model.
    special_names: Array.isArray(row.special_names) ? row.special_names.filter((name): name is string => typeof name === "string") : [],
    // v3 § 7.5: a declared role lost its consent; the task says what to do.
    ...(row.persons_withheld === true ? { persons_withheld: true, persons_task: PERSONS_TASK } : {}),
  };
}
simple(model3d, "show", "GET", by("/events/map-plans/", "plan_id", "/model"), { prepare: planOfClub, response: (value) => modelView(value) });
/**
 * lageplan-3d v3 § 6.5, § 11: places and ways of the surroundings stay in metres, so a new model must keep
 * origin and north. While a surroundings is set, the writer confirms that (origin_unchanged); an older
 * service without the route has nothing to confirm.
 */
async function modelSetPrepare(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  await planOfClub(input, client, context);
  if (input.origin_unchanged === true) return input;
  let exists = false;
  try {
    await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/map-plans/${encodeURIComponent(string(input, "plan_id"))}/surroundings`, context });
    exists = true;
  } catch (error) {
    if (!isConnectorError(error)) throw error;
  }
  if (exists) {
    throw refusal(context, "VALIDATION_FAILED", "surroundings_origin_unconfirmed", "Der Plan hat eine Umgebung. Bitte mit origin_unchanged: true bestätigen, dass das neue Modell denselben Ursprung und dieselbe Nordrichtung hat, sonst die Umgebung neu setzen.");
  }
  return input;
}
simple(model3d, "set", "PUT", by("/events/map-plans/", "plan_id", "/model"), { prepare: modelSetPrepare, body: (i) => object(i, "model"), response: (value) => modelView(value) });
// Removing keeps the files in the club's storage (§ 2 "Beanstandete Datei": delete them or make
// them private with cai.data.10.visibility).
simple(model3d, "remove", "DELETE", by("/events/map-plans/", "plan_id", "/model"), { prepare: planOfClub, deleted_id: "plan_id" });
const numberOrNull = (value: JsonValue | undefined): JsonValue => typeof value === "number" && Number.isFinite(value) ? value : null;
const idOrNull = (value: JsonValue | undefined): JsonValue => typeof value === "string" ? value : null;
// The public plan (catering v4 § 5, lageplan-3d v2 § 1.3), field by field: what a guest sees, no
// registration or person field even if the service sent one.
simple(model3d, "public_map", "GET", (i) => `/public/map-plans/${encodeURIComponent(string(i, "plan_id"))}/map`, {
  prepare: planOfClub,
  response: (value, input) => {
    const answer = asObject(value);
    const plan = answer.plan && typeof answer.plan === "object" && !Array.isArray(answer.plan) ? asObject(answer.plan) : {};
    return {
      plan_id: string(input, "plan_id"),
      tent_area_id: idOrNull(answer.tent_area_id),
      has_model: plan.has_model === true,
      tables: (Array.isArray(answer.tables) ? answer.tables : []).map((entry) => {
        const row = asObject(entry);
        return {
          id: row.id ?? null, number: numberOrNull(row.number), capacity: typeof row.capacity === "number" ? row.capacity : 0,
          shape: typeof row.shape === "string" ? row.shape : "", furniture_type: typeof row.furniture_type === "string" ? row.furniture_type : "custom",
          pos_x: numberOrNull(row.pos_x), pos_y: numberOrNull(row.pos_y), rotation: typeof row.rotation === "number" ? row.rotation : 0,
          length_m: numberOrNull(row.length_m), width_m: numberOrNull(row.width_m),
          assignment_type: typeof row.assignment_type === "string" ? row.assignment_type : "none",
          label: typeof row.label === "string" ? row.label : null,
          // The released name (catering v1 § 12, mode "named"): the service sends it only here.
          assignment_label: typeof row.assignment_label === "string" ? row.assignment_label : null,
          assigned_club_id: idOrNull(row.assigned_club_id), logo_file_id: idOrNull(row.logo_file_id),
          logo_credit: typeof row.logo_credit === "string" ? row.logo_credit : null,
          is_reserved: row.is_reserved === true,
        };
      }),
    };
  },
});

// Surroundings of a main plan (contract event-lageplan-3d v3 § 2, § 11).
const surroundings = "cai.plan.16.surroundings" as const;
const surroundingsPath = by("/events/map-plans/", "plan_id", "/surroundings");
const SURROUNDINGS_UNKNOWN = "Der Dienst kennt die Umgebung noch nicht. Es wurde nichts geschrieben.";
/** An older service has no route: 404 with another text than "no surroundings", or 405. Named, nothing written. */
function surroundingsUnknownService(error: unknown, context: RequestContext): unknown {
  if (!isConnectorError(error)) return error;
  const detail = error.detail ?? "";
  const missing = (error.code === "NOT_FOUND" && detail !== "no surroundings") || (error.code === "VALIDATION_FAILED" && /Method Not Allowed/iu.test(detail));
  return missing ? refusal(context, "VALIDATION_FAILED", "surroundings_unknown_service", SURROUNDINGS_UNKNOWN) : error;
}
const surroundingsRefusal = (detail: string, code: string): string | undefined => {
  if (code === "NOT_FOUND" && detail !== "no surroundings" && detail !== "Plan not found") return "surroundings_unknown_service";
  if (code === "VALIDATION_FAILED" && /Method Not Allowed/iu.test(detail)) return "surroundings_unknown_service";
  if (code === "CONFLICT" && /^Die Umgebung (wurde inzwischen geändert|gibt es schon)/u.test(detail)) return "surroundings_version_conflict";
  if (code === "VALIDATION_FAILED" && /^Bitte die gelesene Fassung mitschicken/u.test(detail)) return "if_match_required";
  return undefined;
};
const numbers = (value: JsonValue | undefined): number[] => Array.isArray(value) ? value.filter((n): n is number => typeof n === "number") : [];
/** The stored surroundings, field by field: the texts are the club's own (the generic privacy filter must not touch them). */
function surroundingsView(value: JsonValue): JsonObject {
  const row = asObject(value);
  const list = (entry: JsonValue | undefined): JsonObject[] => Array.isArray(entry) ? entry.map(asObject) : [];
  const image = row.image === null || row.image === undefined ? null : asObject(row.image);
  return {
    rights_confirmed: row.rights_confirmed === true,
    rights_confirmed_at: nullable(row.rights_confirmed_at),
    credits: list(row.credits).map((credit) => ({ text: typeof credit.text === "string" ? credit.text : "", url: safeLink(credit.url) })),
    image: image ? { file_id: image.file_id ?? "", frame: numbers(image.frame), alt: typeof image.alt === "string" ? image.alt : "" } : null,
    places: list(row.places).map((place) => ({
      id: place.id ?? "", stage: place.stage ?? "", kind: place.kind ?? "", name: place.name ?? "", text: nullable(place.text),
      position: numbers(place.position), image: Array.isArray(place.image) ? numbers(place.image) : null,
      angle: typeof place.angle === "number" ? place.angle : null, prio: typeof place.prio === "number" ? place.prio : 5,
    })),
    ways: list(row.ways).map((way) => ({ id: way.id ?? "", kind: way.kind ?? "", points: Array.isArray(way.points) ? way.points.map(numbers) : [] })),
    legend: list(row.legend).map((entry) => ({ kind: entry.kind ?? "", title: entry.title ?? "", text: nullable(entry.text) })),
    surfaces: list(row.surfaces).map((surface) => ({ node: surface.node ?? "", file_id: surface.file_id ?? "", kind: surface.kind ?? "", credit: nullable(surface.credit) })),
  };
}
/** Every public text and image of the surroundings, for the review before the first public switch (§ 11). */
function surroundingsReview(view: JsonObject): JsonObject[] {
  const out: JsonObject[] = [];
  const add = (feld: string, text: JsonValue | undefined) => { if (typeof text === "string" && text.trim() !== "") out.push({ feld, text }); };
  const list = (entry: JsonValue | undefined): JsonObject[] => Array.isArray(entry) ? entry.map(asObject) : [];
  list(view.credits).forEach((credit, index) => { add(`nennung_${index + 1}`, credit.text); add(`nennung_${index + 1}_link`, credit.url ?? undefined); });
  const image = view.image === null || view.image === undefined ? null : asObject(view.image);
  if (image) { add("bild_datei", image.file_id); add("bild_beschreibung", image.alt); }
  list(view.places).forEach((place) => { add(`ort_${String(place.id)}_name`, place.name); add(`ort_${String(place.id)}_text`, place.text ?? undefined); });
  list(view.legend).forEach((entry, index) => { add(`legende_${index + 1}_titel`, entry.title); add(`legende_${index + 1}_text`, entry.text ?? undefined); });
  list(view.surfaces).forEach((surface) => { add(`flaeche_${String(surface.node)}_datei`, surface.file_id); add(`flaeche_${String(surface.node)}_nennung`, surface.credit ?? undefined); });
  return out;
}
const distance = (a: number[], b: number[]) => Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0));
/** The warnings of § 11 from what show read; a read that fails or is missing adds none. */
function surroundingsWarnings(view: JsonObject, planId: string, model: JsonObject | null, profile: JsonObject | null): JsonObject[] {
  const warnings: JsonObject[] = [];
  const ways = Array.isArray(view.ways) ? view.ways.map(asObject) : [];
  const parade = ways.find((way) => way.kind === "parade");
  const route = asObject(profile?.parade_route ?? null);
  if (parade && profile && !sameId(route.map_plan_id, planId)) {
    warnings.push({ code: "parade_plan_not_linked", text: "Der Plan hat einen Festzugweg, aber parade_route.map_plan_id im Festprofil zeigt nicht auf diesen Plan: Der Weg erscheint öffentlich nicht." });
  }
  if (parade && Array.isArray(route.polyline) && route.polyline.length > 0) {
    warnings.push({ code: "polyline_hides_plan_route", text: "parade_route.polyline ist daneben gesetzt: Die Skizze aus der Polylinie erscheint dann nicht, es gilt der Weg im Plan." });
  }
  const points = parade && Array.isArray(parade.points) ? parade.points.map(numbers) : [];
  const startText = typeof route.start_text === "string" ? route.start_text.trim().toLowerCase() : "";
  if (points.length >= 2 && startText !== "" && startText === (typeof route.end_text === "string" ? route.end_text.trim().toLowerCase() : "") && distance(points[0]!, points.at(-1)!) > 5) {
    warnings.push({ code: "start_end_text_far_apart", text: "start_text und end_text sind gleich, Start und Ziel des Festzugwegs liegen im Plan aber mehr als 5 m auseinander: Die Angaben widersprechen sich." });
  }
  const nodes = model && Array.isArray(model.surface_nodes) ? model.surface_nodes.filter((name): name is string => typeof name === "string") : null;
  if (nodes) {
    for (const surface of Array.isArray(view.surfaces) ? view.surfaces.map(asObject) : []) {
      if (typeof surface.node === "string" && !nodes.includes(surface.node)) warnings.push({ code: "surface_node_missing", text: `Der Flächenknoten ${surface.node} fehlt im aktuellen Modell: Die Fläche erscheint nicht.` });
    }
  }
  return warnings;
}
/** Reads a route for the warnings only: a refusal or an older service just leaves the check out. */
async function readOptional(path: string, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject | null> {
  try {
    const value = await client.request<JsonValue>({ method: "GET", service: "event", path, context });
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch (error) {
    if (isConnectorError(error)) return null;
    throw error;
  }
}
/** The plan bound to the selected club; the festival (root of its event) comes along for the profile read. */
async function planOfClubWithFestival(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const aggregate = await readForClubCheck(`/events/map-plans/${encodeURIComponent(string(input, "plan_id"))}/map`, client, context, false);
  const plan = aggregate && aggregate.plan && typeof aggregate.plan === "object" && !Array.isArray(aggregate.plan) ? asObject(aggregate.plan) : null;
  if (!plan || typeof plan.event_id !== "string") {
    throw refusal(context, "VALIDATION_FAILED", "event_not_in_club", "Das Event gehört nicht zum gewählten Verein.");
  }
  const event = await readForClubCheck(`/events/${encodeURIComponent(plan.event_id)}`, client, context, false);
  if (event && !sameId(event.club_id, input.club_id)) {
    throw refusal(context, "VALIDATION_FAILED", "event_not_in_club", "Das Event gehört nicht zum gewählten Verein.");
  }
  const parent = event && typeof event.parent_event_id === "string" ? event.parent_event_id : plan.event_id;
  return { ...input, festival_event_id: parent };
}
simple(surroundings, "show", "GET", surroundingsPath, {
  prepare: planOfClubWithFestival,
  run: async (input, client, context): Promise<JsonObject> => {
    let etag: string | null = null;
    let row: JsonValue | null = null;
    try {
      row = await client.request<JsonValue>({ method: "GET", service: "event", path: surroundingsPath(input), context, on_etag: (value) => { etag = value; } });
    } catch (error) {
      if (isConnectorError(error) && error.code === "NOT_FOUND" && error.detail === "no surroundings") {
        return { surroundings: null, etag: null, hint: "Für diesen Plan ist noch keine Umgebung gesetzt. Setzen mit set und create: true." };
      }
      throw surroundingsUnknownService(error, context);
    }
    const view = surroundingsView(row);
    const planId = string(input, "plan_id");
    const model = await readOptional(`/events/map-plans/${encodeURIComponent(planId)}/model`, client, context);
    const profile = await readOptional(`/events/${encodeURIComponent(string(input, "festival_event_id"))}/festival-profile`, client, context);
    return { surroundings: view, etag: plainVersion(etag), durchsicht: surroundingsReview(view), warnings: surroundingsWarnings(view, planId, model, profile) };
  },
});
simple(surroundings, "set", "PUT", surroundingsPath, {
  prepare: planOfClub,
  body: (i) => object(i, "surroundings"),
  if_match: (i) => { const etag = optionalString(i, "expected_etag"); return etag ? quotedVersion(etag) : undefined; },
  create_only: (i) => i.create === true,
  refusal_reason: surroundingsRefusal,
  with_etag: (value, etag) => ({ surroundings: surroundingsView(value), etag: plainVersion(etag) }),
});
simple(surroundings, "remove", "DELETE", surroundingsPath, {
  prepare: planOfClub,
  if_match: (i) => quotedVersion(string(i, "expected_etag")),
  refusal_reason: surroundingsRefusal,
  deleted_id: "plan_id",
});

// Sponsor surfaces (event-lageplan-3d v3.2 § 1, § 6): the plan bound to the selected club; show adds
// tier, is_sponsored and the marking from the links of the festival (root and its days).
const surfaces = "cai.plan.17.surfaces" as const;
const surfacesPath = by("/events/map-plans/", "plan_id", "/surfaces");
const surfacesRefusal = (detail: string, code: string): string | undefined => {
  if (code === "NOT_FOUND" && detail !== "Plan not found") return "surfaces_unknown_service";
  if (code === "VALIDATION_FAILED" && /Method Not Allowed/iu.test(detail)) return "surfaces_unknown_service";
  if (code === "CONFLICT" && /^Die Flächen wurden inzwischen geändert/u.test(detail)) return "surfaces_version_conflict";
  return undefined;
};
/** § 3: the marking the page puts on the surface; the texts themselves are the festival's (cai.event.23). */
function surfaceMarking(link: JsonObject | undefined): string | undefined {
  if (!link) return undefined;
  if (link.is_sponsored === true) return "Sponsor (fester Werbehinweis)";
  if (link.tier === "supporter") return "Text sponsoren.unterstuetzt des Fests (Vorgabe „Supported by“)";
  const tier = ["gold", "silver", "bronze", "partner"].includes(String(link.tier)) ? String(link.tier) : "partner";
  return `Text lageplan.flaeche.${tier} des Fests (Vorgabe „Sponsor“)`;
}
const surfacesView = (value: JsonValue, links: JsonObject[] = []): JsonObject => {
  const row = asObject(value);
  const byId = new Map(links.map((link) => [String(link.id), link]));
  const list = Array.isArray(row.surfaces) ? row.surfaces.map(asObject) : [];
  return {
    nodes: Array.isArray(row.nodes) ? row.nodes.filter((n): n is string => typeof n === "string") : [],
    surfaces: list.map((s) => {
      const link = byId.get(String(s.sponsor_link_id));
      const base: JsonObject = { node: s.node ?? null, sponsor_link_id: s.sponsor_link_id ?? null, file_id: s.file_id ?? null };
      return link ? { ...base, tier: link.tier ?? null, is_sponsored: link.is_sponsored === true, kennzeichnung: surfaceMarking(link)! } : base;
    }),
    rights_confirmed_at: typeof row.rights_confirmed_at === "string" ? row.rights_confirmed_at : null,
  };
};
function surfacesError(error: unknown, context: RequestContext): unknown {
  if (!isConnectorError(error)) return error;
  const reason = surfacesRefusal(error.detail ?? "", error.code);
  return reason === "surfaces_unknown_service"
    ? refusal(context, "VALIDATION_FAILED", reason, "Comvenio kennt die Sponsorflächen eines Plans an dieser Stelle noch nicht.")
    : error;
}
simple(surfaces, "show", "GET", surfacesPath, {
  prepare: planOfClubWithFestival,
  run: async (input, client, context): Promise<JsonObject> => {
    let etag: string | null = null;
    let row: JsonValue;
    try {
      row = await client.request<JsonValue>({ method: "GET", service: "event", path: surfacesPath(input), context, on_etag: (value) => { etag = value; } });
    } catch (error) {
      throw surfacesError(error, context);
    }
    const fest = string(input, "festival_event_id");
    const links: JsonObject[] = [];
    const own = await readOptionalList(`/events/${encodeURIComponent(fest)}/sponsor-links`, client, context);
    links.push(...own);
    for (const day of await readOptionalList(`/events/${encodeURIComponent(fest)}/children`, client, context)) {
      if (typeof day.id === "string") links.push(...await readOptionalList(`/events/${encodeURIComponent(day.id)}/sponsor-links`, client, context));
    }
    return { ...surfacesView(row, links), etag: plainVersion(etag) };
  },
});
simple(surfaces, "set", "PUT", surfacesPath, {
  prepare: planOfClub,
  body: (i) => ({
    rights_confirmed: true,
    surfaces: (Array.isArray(i.surfaces) ? i.surfaces.map(asObject) : []).map((s) => ({ node: s.node ?? null, sponsor_link_id: s.sponsor_link_id ?? null, file_id: s.file_id ?? null })),
  }),
  if_match: (i) => quotedVersion(string(i, "expected_etag")),
  refusal_reason: surfacesRefusal,
  with_etag: (value, etag) => ({ ...surfacesView(value), etag: plainVersion(etag) }),
});
/** Reads a list for show only: a refusal leaves it empty. */
async function readOptionalList(path: string, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject[]> {
  try {
    const value = await client.request<JsonValue>({ method: "GET", service: "event", path, context });
    return Array.isArray(value) ? value.map(asObject) : [];
  } catch (error) {
    if (isConnectorError(error)) return [];
    throw error;
  }
}

// Saalplanung (catering v4 § 1, § 4): the layout of a plan. Every operation binds the plan to the
// selected club (planOfClub); pin and keep_clear take only a table or zone of that plan.
const layout = "cai.plan.15.layout" as const;
/** The plan's aggregate, bound to the selected club like planOfClub (one read of the aggregate). */
async function planAggregate(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const aggregate = await readForClubCheck(`/events/map-plans/${encodeURIComponent(string(input, "plan_id"))}/map`, client, context, false);
  const plan = aggregate && aggregate.plan && typeof aggregate.plan === "object" && !Array.isArray(aggregate.plan) ? asObject(aggregate.plan) : null;
  if (!aggregate || !plan || typeof plan.event_id !== "string") {
    throw refusal(context, "VALIDATION_FAILED", "event_not_in_club", "Das Event gehört nicht zum gewählten Verein.");
  }
  await eventOfClub({ ...input, event_id: plan.event_id }, client, context, false);
  return aggregate;
}
const rowsOf = (value: JsonValue | undefined): JsonObject[] => Array.isArray(value) ? value.map(asObject) : [];
async function tableOnPlan(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const aggregate = await planAggregate(input, client, context);
  if (!rowsOf(aggregate.tables).some((row) => sameId(row.id, input.table_id))) {
    throw refusal(context, "NOT_FOUND", "table_not_on_plan", "Den Tisch gibt es auf diesem Plan nicht.");
  }
  return input;
}
async function zoneOnPlan(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const aggregate = await planAggregate(input, client, context);
  if (!rowsOf(aggregate.zones).some((row) => sameId(row.id, input.zone_id))) {
    throw refusal(context, "NOT_FOUND", "zone_not_on_plan", "Die Fläche gibt es auf diesem Plan nicht.");
  }
  return input;
}
const planState = (value: JsonValue, input: JsonObject): JsonValue => {
  const plan = asObject(value);
  return { plan_id: string(input, "plan_id"), layout_locked: plan.layout_locked === true, layout_locked_at: typeof plan.layout_locked_at === "string" ? plan.layout_locked_at : null };
};
simple(layout, "show", "GET", by("/events/map-plans/", "plan_id", "/map"), {
  prepare: planOfClub,
  response: (value, input) => {
    const aggregate = asObject(value);
    const plan = aggregate.plan && typeof aggregate.plan === "object" && !Array.isArray(aggregate.plan) ? asObject(aggregate.plan) : {};
    return {
      plan_id: string(input, "plan_id"),
      name: typeof plan.name === "string" ? plan.name : null,
      detail_plan: typeof plan.parent_zone_id === "string",
      layout_locked: plan.layout_locked === true,
      layout_locked_at: typeof plan.layout_locked_at === "string" ? plan.layout_locked_at : null,
      keep_clear_zones: rowsOf(aggregate.zones).filter((row) => row.keep_clear === true).map((row) => ({ id: row.id ?? null, name: typeof row.name === "string" ? row.name : null })),
      tables: rowsOf(aggregate.tables).map((row) => ({
        id: row.id ?? null, number: numberOrNull(row.number), capacity: typeof row.capacity === "number" ? row.capacity : 0,
        pinned: row.pinned === true, assigned: typeof row.assignment_type === "string" && row.assignment_type !== "none",
      })),
    };
  },
});
simple(layout, "lock", "PATCH", by("/events/map-plans/", "plan_id"), { prepare: planOfClub, body: () => ({ layout_locked: true }), response: planState });
simple(layout, "unlock", "PATCH", by("/events/map-plans/", "plan_id"), {
  prepare: planOfClub, body: (i) => ({ layout_locked: false, layout_unlock_reason: string(i, "reason") }), response: planState,
});
simple(layout, "pin", "PATCH", by("/events/tables/", "table_id"), {
  prepare: tableOnPlan, body: (i) => ({ pinned: i.pinned === true }),
  response: (value) => {
    const row = asObject(value);
    return { id: row.id ?? null, number: numberOrNull(row.number), pinned: row.pinned === true };
  },
});
simple(layout, "keep_clear", "PATCH", by("/events/map-zones/", "zone_id"), {
  prepare: zoneOnPlan, body: (i) => ({ keep_clear: i.keep_clear === true }),
  response: (value) => {
    const row = asObject(value);
    return { id: row.id ?? null, name: typeof row.name === "string" ? row.name : null, keep_clear: row.keep_clear === true };
  },
});

// Guest feed (moments) of an event (message-service app/routes/message.py).
const feed = "cai.event.36.feed_list_post_moderation_approve_reject" as const;
/** A post of the public feed, field by field (PublicEventFeedItem; context, tournament and match ids stay out). */
function feedItemView(value: JsonValue): JsonObject {
  const row = asObject(value);
  return {
    id: row.id ?? null, body: textOrNull(row.body), author_name: textOrNull(row.author_name), avatar_url: textOrNull(row.avatar_url),
    event_id: textOrNull(row.event_id), posted_as_club_id: textOrNull(row.posted_as_club_id),
    image_url: textOrNull(row.image_url), media_type: textOrNull(row.media_type),
    created_at: typeof row.created_at === "string" ? row.created_at : "", reaction_count: feedCount(row.reaction_count),
  };
}
const feedList = (value: JsonValue, view: (row: JsonValue) => JsonObject): JsonValue[] => Array.isArray(value) ? value.map(view) : [];
/**
 * reject and edit name only the post: the event of the call must belong to the selected club, and the
 * post to that event (its whole moderation list, published posts included). Otherwise a planner of two
 * clubs could decide on a post of the other club in this club's context. approve, leinwand and
 * report_decide check the same inside their handlers (feed-moderation.ts).
 */
async function feedPostOfEvent(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  await eventOfClub(input, client, context, false);
  await requireFeedPost(input, client, context);
  return input;
}
simple(feed, "list", "GET", by("/public/event-feed/", "event_id"), {
  service: "message",
  query: (i) => ({ limit: String(i.limit), offset: String(i.offset) }),
  response: (value) => feedList(value, feedItemView),
});
// The signed-in person posts; as_club asks for the club's byline (posted_as_club_id), which the
// service keeps only with a right in that club. An organiser's post skips the approval switch.
simple(feed, "post", "POST", by("/public/event-feed/", "event_id", "/posts"), {
  service: "message",
  body: (i) => {
    const post = object(i, "post");
    return {
      ...(typeof post.body === "string" && post.body !== "" ? { body: post.body } : {}),
      ...(typeof post.image_file_id === "string" ? { image_file_id: post.image_file_id } : {}),
      ...(post.as_club === true ? { posted_as_club_id: string(i, "club_id") } : {}),
    };
  },
  response: (value) => {
    const row = asObject(value);
    return { ...feedItemView(value), moderation_status: typeof row.moderation_status === "string" ? row.moderation_status : "", awaiting_approval: row.awaiting_approval === true };
  },
});
// edit: the service answers FeedItemRead without the moderation state. An edit can send the post
// back to the organisers (pending) or hide it (rejected by the text check), so the state is read
// afterwards; the write already happened, so a failed read leaves moderation_status null.
// The service's 403 means someone else's post or a hidden one (it shows only to its author while
// visible): renamed to feed_post_not_editable, because the bare refusal names the club role.
simple(feed, "edit", "PATCH", by("/feeds/items/", "post_id"), {
  service: "message",
  prepare: feedPostOfEvent,
  body: (i) => {
    const changes = object(i, "changes");
    return {
      ...(typeof changes.title === "string" ? { title: changes.title } : {}),
      ...(typeof changes.body === "string" ? { body: changes.body } : {}),
    };
  },
  response: (value) => {
    const row = asObject(value);
    return {
      id: row.id ?? null, title: textOrNull(row.title), body: textOrNull(row.body), moderation_status: null,
      hidden_by_admin: row.hidden_by_admin === true, flagged_for_review: row.flagged_for_review === true,
      updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
    };
  },
  refusal_reason: (_detail, code) => code === "PERMISSION_DENIED" ? "feed_post_not_editable" : undefined,
  after: async (answer, input, client, context) => {
    try {
      const row = await findFeedPost(input, client, context);
      return { ...asObject(answer), moderation_status: row && typeof row.moderation_status === "string" ? row.moderation_status : null };
    } catch {
      return answer;
    }
  },
});
simple(feed, "moderation", "GET", by("/event-feed/", "event_id", "/moderation"), {
  service: "message",
  query: (i) => ({ include_published: i.include_published === false ? "false" : "true", limit: String(i.limit), offset: String(i.offset) }),
  response: (value) => feedList(value, feedModerationView),
});
// guest-feed v2.1 § 1 Nr. 2: approve reads the post in the event's moderation list first and sends the
// freigabe_stand the preview bound (never one read now: GF21-A1) and, when given, leinwand. Without a bound
// stand (no preview ran) none is sent, and the service lets only an unchanged post through. A refusal of the
// service (409 neu_pruefen, leinwand_nicht_erlaubt, meldung_offen) passes on as it is, with no second try.
add(feed, "approve", {
  method: "POST", service: "message", path: by("/event-feed/posts/", "post_id", "/approve"),
  run: async (input, client, context, bound) => {
    // guest-feed v2.2 § 1 Nr. 5: the confirmation reads the row again and stops when its image is no longer released.
    requireImageReleasable(await requireFeedPost(input, client, context), "approve", context);
    const stand = boundStand(bound);
    const body: JsonObject = { ...(typeof input.leinwand === "boolean" ? { leinwand: input.leinwand } : {}), ...(stand ? { freigabe_stand: stand } : {}) };
    const answer = await client.request<JsonValue>({
      method: "POST", service: "message", path: `/event-feed/posts/${encodeURIComponent(string(input, "post_id"))}/approve`, context,
      ...(Object.keys(body).length > 0 ? { body } : {}),
    });
    return feedModerationView(answer, true);
  },
});
// guest-feed v2.2 § 1 Nr. 3: write answers never carry an image address (nor does a repeat of the call).
simple(feed, "reject", "POST", by("/event-feed/posts/", "post_id", "/reject"), { service: "message", prepare: feedPostOfEvent, response: (value) => feedModerationView(value, true) });
// § 1 Nr. 3: leinwand false (a moment off the canvas) is written at once with the stand just read; true
// comes after a confirmation and sends the stand of its preview (tool-sets.ts CONFIRMS_WHEN).
add(feed, "leinwand", {
  method: "POST", service: "message", path: by("/event-feed/posts/", "post_id", "/leinwand"),
  run: async (input, client, context, bound) => {
    const row = await requireFeedPost(input, client, context);
    const on = input.leinwand === true;
    if (on) requireImageReleasable(row, "leinwand", context);
    const stand = on ? boundStand(bound) : (typeof row.freigabe_stand === "string" && row.freigabe_stand !== "" ? row.freigabe_stand : undefined);
    const answer = await client.request<JsonValue>({
      method: "POST", service: "message", path: `/event-feed/posts/${encodeURIComponent(string(input, "post_id"))}/leinwand`, context,
      body: { leinwand: on, ...(stand ? { freigabe_stand: stand } : {}) },
    });
    return feedModerationView(answer, true);
  },
});
// § 1 Nr. 4: the decision over one report and the further reports of the same post. The report must be in
// the moderation list of this event, the further ones in the same post (feed_report_unknown, nothing written).
add(feed, "report_decide", {
  method: "POST", service: "message", path: by("/event-feed/reports/", "report_id", "/entscheidung"),
  run: async (input, client, context) => {
    const { post } = await requireFeedReports(input, client, context);
    // guest-feed v2.2 § 1 Nr. 5: a decision "bleibt" on a post with an image only in the planner.
    if (input.entscheidung === "bleibt") requireImageReleasable(post, "report_decide", context);
    const further = Array.isArray(input.weitere_report_ids) ? input.weitere_report_ids : [];
    const answer = await client.request<JsonValue>({
      method: "POST", service: "message", path: `/event-feed/reports/${encodeURIComponent(string(input, "report_id"))}/entscheidung`, context,
      body: { entscheidung: string(input, "entscheidung"), begruendung: string(input, "begruendung"), ...(further.length > 0 ? { weitere_report_ids: further } : {}) },
    });
    return feedDecisionView(answer);
  },
});

// The emergency brake "Mitmachen pausieren" (guest-feed v2.1 § 2). The key lives at the festival, a festival
// day follows it; get names the festival of a day. set goes only over PUT /events/{id}/live-pause, never over the
// feature_profile of an event (GF21-A6); a festival day is refused by the service (live_pause_requires_festival).
const livePause = "cai.event.43.live_pause" as const;
const LIVE_PAUSE_KEY = "live_mitmachen_pausiert";
add(livePause, "get", {
  method: "GET", service: "event", path: by("/events/", "event_id"),
  prepare: (input, client, context) => eventOfClub(input, client, context, false),
  run: async (input, client, context) => {
    const eventId = string(input, "event_id");
    const own = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(eventId)}`, context }));
    const festId = typeof own.parent_event_id === "string" && own.parent_event_id !== "" ? own.parent_event_id : null;
    let holder = own;
    if (festId !== null) {
      holder = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(festId)}`, context }));
      if (!sameId(holder.club_id, input.club_id)) throw refusal(context, "VALIDATION_FAILED", "event_not_in_club", "Das Event gehört nicht zum gewählten Verein.");
    }
    const profile = asObject(holder.feature_profile ?? null);
    return { event_id: eventId, pausiert: profile[LIVE_PAUSE_KEY] === true, ...(festId !== null ? { fest_id: festId } : {}) };
  },
});
add(livePause, "set", {
  method: "PUT", service: "event", path: by("/events/", "event_id", "/live-pause"),
  body: (input) => ({ pausiert: input.pausiert === true }),
  // The value the service stored; anything but a boolean fails the output check instead of being guessed.
  response: (value, input) => ({ event_id: string(input, "event_id"), pausiert: asObject(value).pausiert ?? null }),
});

// The merge of the day areas of a festival (festival-areas v1 § 7.4, § 8). The festival is read first by the
// generic preflight (it must belong to the selected club); each route's refusal becomes its reviewed reason
// (area-merge.ts). run sends exactly merge_run_id and plan_hash of the confirmed preview, nothing else.
const areaMerge = AREA_MERGE as K8ActionId;
add(areaMerge, "status", {
  method: "GET", service: "event", path: (input) => areaMergePath(input),
  run: async (input, client, context) => areaMergeStatusView(await areaMergeRequest(client, context, "GET", areaMergePath(input))),
});
add(areaMerge, "dry_run", {
  method: "POST", service: "event", path: (input) => areaMergePath(input, "/dry-run"),
  run: async (input, client, context) => {
    const decisions = input.entscheidungen;
    const body: JsonObject = decisions !== null && typeof decisions === "object" && !Array.isArray(decisions) && Object.keys(decisions).length > 0 ? { entscheidungen: decisions } : {};
    return areaMergeReportView(await areaMergeRequest(client, context, "POST", areaMergePath(input, "/dry-run"), body));
  },
});
add(areaMerge, "run", {
  method: "POST", service: "event", path: (input) => areaMergePath(input, "/run"),
  run: async (input, client, context) => areaMergeReportView(await areaMergeRequest(client, context, "POST", areaMergePath(input, "/run"), {
    merge_run_id: string(input, "merge_run_id"), plan_hash: string(input, "plan_hash"),
  })),
});
add(areaMerge, "rollback", {
  method: "POST", service: "event", path: (input) => areaMergePath(input, "/rollback"),
  run: async (input, client, context) => areaMergeRollbackView(await areaMergeRequest(client, context, "POST", areaMergePath(input, "/rollback"), { merge_run_id: string(input, "merge_run_id") })),
});
add(areaMerge, "compare", {
  method: "POST", service: "event", path: (input) => areaMergePath(input, "/compare"),
  run: async (input, client, context) => areaMergeCompareView(await areaMergeRequest(client, context, "POST", areaMergePath(input, "/compare"), { merge_run_id: string(input, "merge_run_id") })),
});

// Deleting a festival day or an event (event-loeschen v1 § 2.1, § 7), stage 1: the dry run only. The event is read
// first by the generic preflight (it must belong to the selected club); a refusal becomes its reviewed reason
// event_delete_<code> (event-delete.ts). The dry run takes no body.
add(EVENT_DELETE as K8ActionId, "preview", {
  method: "POST", service: "event", path: (input) => eventDeletePath(input, "/dry-run"),
  run: async (input, client, context) => eventDeleteDryRun(input, client, context),
});

// Announcements and supply requests of a festival (festival-announcement v1.1 § 2, § 6, § 8; festival-durchsage.ts).
// announce runs only after the confirmation, with what the preview bound (preview.ts); the club checks run there.
add(ANNOUNCE, "announce", { method: "POST", service: "event", path: by("/events/", "event_id", "/announcements"), prepare: async (input) => input, run: (input, client, context, bound) => announceSend(input, client, context, bound) });
add(ANNOUNCE, "list", { method: "GET", service: "event", path: by("/events/", "event_id", "/announcements"), prepare: async (input) => input, run: (input, client, context) => announceList(input, client, context) });
add(ANNOUNCE, "mine", { method: "GET", service: "event", path: by("/events/", "event_id", "/announcements/mine"), prepare: async (input) => input, run: (input, client, context) => announceMine(input, client, context) });
add(SUPPLY_REQUESTS, "list", { method: "GET", service: "event", path: by("/events/", "event_id", "/supply-requests"), prepare: async (input) => input, run: (input, client, context) => supplyList(input, client, context) });
add(SUPPLY_REQUESTS, "mine", { method: "GET", service: "event", path: by("/events/areas/", "area_id", "/supply-requests/mine"), prepare: async (input) => input, run: (input, client, context) => supplyMine(input, client, context) });
add(SUPPLY_REQUESTS, "report", { method: "POST", service: "event", path: by("/events/areas/", "area_id", "/supply-requests"), prepare: async (input) => input, run: (input, client, context, _bound, key) => supplyReport(input, client, context, key) });
for (const aktion of ["uebernehmen", "gebracht", "zurueckgeben"] as const) {
  add(SUPPLY_REQUESTS, aktion, { method: "POST", service: "event", path: by("/events/supply-requests/", "request_id", `/${aktion}`), prepare: async (input) => input, run: (input, client, context) => supplyAction(aktion, input, client, context) });
}

// Public anchor sources of the festival page (homepage-datenanker v1.3 § 1): the public routes the
// page reads. The services read no token there, so the answer is what a guest sees.
const anchor = "cai.event.38.public_anchor_sources" as const;
const anchorRead = (operation: string, service: RouteSpec["service"], path: PathBuilder, query?: QueryBuilder, response?: (value: JsonValue) => JsonValue) =>
  simple(anchor, operation, "GET", path, {
    service, prepare: (input, client, context) => eventOfClub(input, client, context, false), ...(query ? { query } : {}),
    response: response ?? ((value): JsonValue => Array.isArray(value) ? { quelle: operation, items: value } : { quelle: operation, item: value }),
  });
/** The public cards with the fields the tent shows (lageplan-3d v2 § 4.3, § 4.4), nothing more. */
function menusAnswer(value: JsonValue): JsonValue {
  const pickFrom = (row: JsonObject, keys: readonly string[]): JsonObject => Object.fromEntries(keys.flatMap((name) => row[name] === undefined ? [] : [[name, row[name]!]]));
  const cards = Array.isArray(value) ? value.map(asObject) : [];
  return {
    quelle: "menus",
    items: cards.map((card) => ({
      ...pickFrom(card, ["id", "event_id", "event_area_id", "menu_id", "notes", "menu_name"]),
      menu_items: (Array.isArray(card.menu_items) ? card.menu_items : []).map((entry) => {
        const item = asObject(entry);
        return {
          ...pickFrom(item, ["id", "name", "description", "price", "category", "type_of_recipe", "is_available", "age_group", "deposit", "allergens_confirmed", "sold_out"]),
          price_options: (Array.isArray(item.price_options) ? item.price_options : []).map((option) => pickFrom(asObject(option), ["label", "price", "deposit"])),
          allergens: (Array.isArray(item.allergens) ? item.allergens : []).map((allergen) => pickFrom(asObject(allergen), ["type", "name", "symbol"])),
          colorants: (Array.isArray(item.colorants) ? item.colorants : []).map((colorant) => pickFrom(asObject(colorant), ["type", "name", "e_number"])),
        };
      }),
    })),
  };
}
/** The moments as the page gets them, plus every field the service sent beyond the allowed five. */
function momentsAnswer(value: JsonValue): JsonValue {
  const rows = Array.isArray(value) ? value.map(asObject) : [];
  const allowed = new Set<string>(MOMENT_FIELDS);
  const unexpected = [...new Set(rows.flatMap((row) => Object.keys(row).filter((field) => !allowed.has(field))))].sort();
  return { quelle: "moments", items: rows, unexpected_fields: unexpected };
}
const queryOf = (input: JsonObject, names: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(names).flatMap(([field, name]) => {
    const value = input[field];
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? [[name, String(value)]] : [];
  }));
const publicEvent = (suffix = "") => (input: JsonObject) => `/public/events/${encodeURIComponent(string(input, "event_id"))}${suffix}`;
const publicArea = (suffix = "") => (input: JsonObject) => `${publicEvent("/areas/")(input)}${encodeURIComponent(string(input, "area_id"))}${suffix}`;
anchorRead("areas", "event", publicEvent("/areas"), (i): Record<string, string[]> => (Array.isArray(i.kategorie) ? { area_category: i.kategorie.map(String) } : {}));
anchorRead("area", "event", publicArea());
anchorRead("area_hours", "event", publicArea("/hours"));
/** As the page's ProgrammSection (web-page quellenEvent.ts sortiereProgramm): items with a time or a time label, by start, then sort order. */
function pageProgramOrder(items: JsonValue): JsonObject[] {
  const at = (row: JsonObject) => (typeof row.start_time === "string" && row.start_time !== "" ? Date.parse(row.start_time) : Number.MAX_SAFE_INTEGER);
  const sort = (row: JsonObject) => (typeof row.sort_order === "number" ? row.sort_order : 0);
  return (Array.isArray(items) ? items.map(asObject) : [])
    .filter((row) => Boolean(row.start_time) || Boolean(row.time_label))
    .sort((a, b) => at(a) - at(b) || sort(a) - sort(b));
}
/**
 * The programme anchor of the page (web-page quellenEvent.ts programmPunkte, homepage-datenanker
 * v1.3 § 1.8): on a festival with published days the programmes of the days in day order, each read
 * under the day's own id, and not the festival's own items; otherwise the event's own programme.
 * day_event_id keeps one of those days (an id that is none of them gives nothing); area_id goes to
 * the service like the page's filter. A day the service refuses fails the check instead of being
 * left out silently as on the page.
 */
async function pageProgram(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const eventId = string(input, "event_id");
  const start = (row: JsonObject) => (typeof row.start_time === "string" ? Date.parse(row.start_time) || 0 : 0);
  const days = (await client.request<JsonValue>({ method: "GET", service: "event", path: publicEvent("/children")(input), context }));
  const dayIds = (Array.isArray(days) ? days.map(asObject) : [])
    .sort((a, b) => start(a) - start(b))
    .map((row) => row.id)
    .filter((id): id is string => typeof id === "string");
  const sources = dayIds.length ? dayIds : [eventId];
  const dayFilter = typeof input.day_event_id === "string" ? input.day_event_id : null;
  const chosen = dayFilter ? sources.filter((id) => sameId(id, dayFilter)) : sources;
  const query = queryOf(input, { area_id: "area_id" });
  const items: JsonObject[] = [];
  for (const source of chosen) {
    const answer = await client.request<JsonValue>({
      method: "GET", service: "event", path: `/public/events/${encodeURIComponent(source)}/program-items`, context,
      ...(Object.keys(query).length ? { query } : {}),
    });
    items.push(...pageProgramOrder(answer));
  }
  return { quelle: "program", items };
}
add(anchor, "program", { method: "GET", service: "event", path: publicEvent("/program-items"), prepare: (input, client, context) => eventOfClub(input, client, context, false), run: pageProgram });
anchorRead("live", "event", publicEvent("/live"));

// The club's festival requests (event-anfrage v1 § 3.3, § 3.6, § 4.4). The path binds every call to
// the selected club; the service checks the right per row and purpose and answers 404 for a row the
// person may not read. Answers of writes carry no content of the request: they are kept for a
// repeat under the idempotency key (domain-runtime), and the content belongs only on the page.
const festivalRequests = "cai.event.39.festival_requests" as const;
const requestsOf = (input: JsonObject) => `/clubs/${encodeURIComponent(string(input, "club_id"))}/event-anfragen`;
const requestOf = (suffix = "") => (input: JsonObject) => `${requestsOf(input)}/${encodeURIComponent(string(input, "anfrage_id"))}${suffix}`;
/** The service's "nicht_gefunden" and "ziel_ungueltig" (§ 3.3, § 4.4) as reviewed reasons. */
const festivalRequestRefusal = (detail: string): string | undefined =>
  detail === "nicht_gefunden" ? "festival_request_not_found" : detail === "ziel_ungueltig" ? "festival_request_target_invalid" : undefined;
const ROW_FIELDS = ["id", "event_id", "fest_titel", "zweck", "status", "abgesendet_at", "letzte_antwort_at", "loeschen_faellig_at"] as const;
function festivalRequestRow(value: JsonValue, withContent: boolean): JsonObject {
  const row = asObject(value);
  const keep = withContent ? [...ROW_FIELDS, ...FESTIVAL_REQUEST_CONTENT] : ROW_FIELDS;
  return Object.fromEntries(keep.flatMap((name) => (row[name] === undefined ? [] : [[name, row[name]!]])));
}
simple(festivalRequests, "list", "GET", requestsOf, {
  service: "club",
  query: (input) => ({ status: string(input, "status"), ...queryOf(input, { event_id: "event_id", zweck: "zweck" }) }),
  response: (value, input) => ({
    inhalt: input.inhalt === true,
    items: (Array.isArray(value) ? value : []).map((row) => festivalRequestRow(row, input.inhalt === true)),
  }),
});
simple(festivalRequests, "status", "PATCH", requestOf(), {
  service: "club",
  body: (input) => ({ status: string(input, "status"), ...(typeof input.antwort_am === "string" ? { antwort_am: input.antwort_am } : {}) }),
  refusal_reason: festivalRequestRefusal,
  // § 3.6: a change that makes the row due answers {id, faellig: true} without content.
  response: (value): JsonValue => {
    const row = asObject(value);
    if (row.faellig === true) return { id: row.id ?? null, faellig: true };
    return {
      id: row.id ?? null, zweck: row.zweck ?? null, status: row.status ?? null,
      letzte_antwort_at: row.letzte_antwort_at ?? null, loeschen_faellig_at: row.loeschen_faellig_at ?? null, faellig: false,
    };
  },
});
simple(festivalRequests, "take_over", "POST", requestOf("/uebernehmen"), {
  service: "club",
  body: (input) => ({ club_department_id: string(input, "club_department_id") }),
  refusal_reason: festivalRequestRefusal,
  response: (value) => {
    const row = asObject(value);
    return { id: row.id ?? null, uebernommen_at: row.uebernommen_at ?? null, advertiser_id: row.advertiser_id ?? null };
  },
});
simple(festivalRequests, "delete", "DELETE", requestOf(), {
  service: "club",
  query: (input) => ({ endgueltig: input.endgueltig === true ? "true" : "false" }),
  refusal_reason: festivalRequestRefusal,
  deleted_id: "anfrage_id",
});
/**
 * A repeat of a festival request's change with the same idempotency key (event-anfrage v1.2 § 4):
 * before the stored result is given again, exactly this row is read under the person's current
 * rights. The club-service has no single read of a row; its list answers only the rows the person
 * may read now (right per row at the department of receipt), so a row missing from the list with
 * all states is the service's 404. Then the repeat answers an error without id and status.
 */
async function festivalRequestStillReadable(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<void> {
  const rows = await client.request<JsonValue>({ method: "GET", service: "club", path: requestsOf(input), context, query: { status: "alle" } });
  const wanted = string(input, "anfrage_id").toLowerCase();
  const found = Array.isArray(rows) && rows.some((row) => sameId(asObject(row).id, wanted));
  if (!found) throw refusal(context, "NOT_FOUND", "festival_request_not_found", "Diese Festanfrage gibt es nicht mehr oder du darfst sie nicht bearbeiten.");
}

/**
 * The check a repeat with the same idempotency key runs before its stored result is given again;
 * undefined where the stored result may be answered as it is. status only: take_over and delete
 * are confirmed, and their preview reads the list before any repeat (preview.ts).
 */
export function k8ReplayGuard(actionId: K8ActionId, operation: string, inputValue: JsonValue, context: RequestContext, client: ComvenioApiClient): (() => Promise<void>) | undefined {
  if (actionId !== festivalRequests || operation !== "status") return undefined;
  const input = record(inputValue);
  return () => festivalRequestStillReadable(input, client, context);
}
anchorRead("sponsor_links", "event", publicEvent("/sponsor-links"), (i) => queryOf(i, { area_id: "area_id" }));
anchorRead("festival_days", "event", publicEvent("/children"));
anchorRead("festival", "event", publicEvent("/festival"));
anchorRead("news", "content", publicEvent("/news"), (i) => queryOf(i, { limit: "limit", angepinnt_nur: "pinned_only" }));
anchorRead("news_article", "content", (i) => `${publicEvent("/news/")(i)}${encodeURIComponent(string(i, "news_id"))}`);
anchorRead("menus", "supply", (i) => `/menu/events/${encodeURIComponent(string(i, "event_id"))}/public-menus`, (i) => ({ club_id: string(i, "club_id") }), menusAnswer);
anchorRead("moments", "message", (i) => `/public/event-feed/${encodeURIComponent(string(i, "event_id"))}/anker`, (i) => queryOf(i, { limit: "limit", nur_bilder: "nur_bilder", day_event_id: "day_event_id" }), momentsAnswer);

export function hasK8OperationHandler(actionId: K8ActionId, operation: string): boolean {
  return specs.has(key(actionId, operation));
}

// The festival's overview (festival-overview v1 § 2, § 8): one read of the event-service, the
// answer of § 2.2 unchanged (no redaction, no calculation; the output schema keeps § 2.2 and
// refuses an incomplete answer). The event is read first and must belong to the selected club.
// 409 keine_festwurzel / kein_fest (§ 2.1 Nr. 2) carry the CLI's own reasons.
/** § 2.1, § 4.1: 409 keine_festwurzel / kein_fest and 422 of the day, with the CLI's own reasons. */
function overviewReason(detail: string, code: string): string | undefined {
  if (code === "CONFLICT") return detail === "keine_festwurzel" ? "festival_overview_not_root" : detail === "kein_fest" ? "festival_overview_not_festival" : undefined;
  if (code === "VALIDATION_FAILED") return detail === "tag_ungueltig" ? "festival_overview_tag_invalid" : detail === "tag_nicht_im_fest" ? "festival_overview_tag_not_in_festival" : undefined;
  return undefined;
}
add("cai.event.41.festival_overview", "festival_overview", {
  method: "GET", service: "event", path: by("/events/", "event_id", "/festival-overview"),
  prepare: (input, client, context) => eventOfClub(input, client, context, false),
  refusal_reason: overviewReason,
  // festival-overview v1.1 § 2.1: the optional day goes on as the query parameter tag, nothing else.
  query: (input) => (typeof input.tag === "string" ? { tag: input.tag } : undefined),
  response: (value) => value,
});
// festival-overview v1.1 § 4, § 8: the contacts in the operation, the answer of § 4.1 unchanged (also telefon_bis).
// The event is read first and belongs to the selected club; the service's 409 keine_festwurzel / kein_fest
// carry the same reasons as the overview. The answer is not stored by the CLI.
add("cai.event.41.festival_overview", "einsatz_kontakte", {
  method: "GET", service: "event", path: by("/events/", "event_id", "/einsatz-kontakte"),
  prepare: (input, client, context) => eventOfClub(input, client, context, false),
  query: (input) => (typeof input.tag === "string" ? { tag: input.tag } : undefined),
  refusal_reason: overviewReason,
  response: (value) => value,
});
// The setup state of a festival (festival-setup v1 § 2, § 6): one read of the event-service, the answer of § 2
// unchanged (no calculation; null stays null, FS-A6; the output schema refuses an incomplete answer). The festival is
// read first and must belong to the selected club; 404, 409 keine_festwurzel / kein_fest carry the CLI's own reasons.
add(FESTIVAL_SETUP, "festival_setup", {
  method: "GET", service: "event", path: (input) => festivalSetupPath(string(input, "event_id")),
  prepare: (input, client, context) => eventOfClub(input, client, context, false),
  refusal_reason: festivalSetupReason,
  response: (value) => value,
});
// festival-setup v1 § 4, § 6: the four write routes, each read back over the read route (festival-setup.ts). The
// festival is read first by the generic preflight (it must belong to the selected club) before anything is written.
for (const operation of ["eingerichtet", "uebersprungen"] as const) {
  add(FESTIVAL_SETUP_SET, operation, {
    method: "PUT", service: "event", path: (input) => festivalSetupPath(string(input, "event_id")),
    run: (input, client, context) => festivalSetupWrite(input, client, context),
  });
}
// festival-setup v2 § 2.3: the festival lead, one read, the answer unchanged; the festival is read first and must
// belong to the selected club. § 2.4: the whole lead, then the read-back (festival-lead.ts, FS-A6).
add(FESTIVAL_LEAD, "get", {
  method: "GET", service: "event", path: (input) => festivalLeadPath(string(input, "event_id")),
  prepare: (input, client, context) => eventOfClub(input, client, context, false),
  run: (input, client, context) => festivalLeadGet(input, client, context),
});
add(FESTIVAL_LEAD, "set", {
  method: "PUT", service: "event", path: (input) => festivalLeadPath(string(input, "event_id")),
  run: (input, client, context) => festivalLeadSet(input, client, context),
});
// event-kurzadresse v1 § 4: the short address of an event. The club check of the event runs before every call (the
// routes declare the event read as preflight); the answers are unchanged, the service's codes become reasons.
// set sends `preview_confirmed: true`: it runs only after the confirmation (public-address.ts, preview.ts).
simple(PUBLIC_ADDRESS, "show", "GET", (i) => publicAddressPath(string(i, "event_id")), { response: (value) => value, refusal_reason: publicAddressRefusal });
simple(PUBLIC_ADDRESS, "check", "POST", (i) => `${publicAddressPath(string(i, "event_id"))}/check`, { body: (i) => publicAddressBody(i, false), response: (value) => value, refusal_reason: publicAddressRefusal });
add(PUBLIC_ADDRESS, "set", { method: "PUT", service: "event", path: (i) => publicAddressPath(string(i, "event_id")), prepare: async (input) => input, run: (input, client, context) => publicAddressSet(input, client, context) });
simple(PUBLIC_ADDRESS, "delete", "DELETE", (i) => publicAddressPath(string(i, "event_id")), { deleted_id: "event_id", refusal_reason: publicAddressRefusal });
simple(PUBLIC_ADDRESS, "release_former_path", "DELETE", (i) => `${publicAddressPath(string(i, "event_id"))}/former/path/${encodeURIComponent(string(i, "name"))}`, { query: confirmBreakQuery, deleted_id: "name", refusal_reason: publicAddressRefusal });
simple(PUBLIC_ADDRESS, "release_former_subpage", "DELETE", (i) => `${publicAddressPath(string(i, "event_id"))}/former/subpage/${encodeURIComponent(string(i, "key"))}/${encodeURIComponent(string(i, "name"))}`, { query: confirmBreakQuery, deleted_id: "name", refusal_reason: publicAddressRefusal });
// publication v1 § 7, v2 § 5.3, § 8, § 13: the club's routes of Studio publications. The generic preflight reads the
// event first (it must belong to the selected club); the service's codes become reasons studio_publication_<code>.
// confirm sends what its preview read (bound); withdraw checks the state its preview read (studio-publication.ts).
add(STUDIO_PUBLICATION_LIST, "list", { method: "GET", service: "event", path: (i) => studioPublicationsPath(string(i, "event_id")), run: (i, c, ctx) => studioPublicationList(i, c, ctx) });
add(STUDIO_PUBLICATION_SHOW, "show", { method: "GET", service: "event", path: (i) => studioPublicationPath(string(i, "event_id"), string(i, "publication_id")), refusal_reason: studioPublicationRefusal, run: (i, c, ctx) => studioPublicationShow(i, c, ctx) });
add(STUDIO_PUBLICATION_PREVIEW, "preview", { method: "POST", service: "event", path: (i) => `${studioPublicationPath(string(i, "event_id"), string(i, "publication_id"))}/preview`, run: (i, c, ctx) => studioPublicationPreviewCreate(i, c, ctx) });
add(STUDIO_PUBLICATION_CONFIRM, "confirm", { method: "POST", service: "event", path: (i) => `${studioPublicationPath(string(i, "event_id"), string(i, "publication_id"))}/confirm`, run: (i, c, ctx, bound) => studioPublicationConfirm(i, c, ctx, bound) });
add(STUDIO_PUBLICATION_REJECT, "reject", { method: "POST", service: "event", path: (i) => `${studioPublicationPath(string(i, "event_id"), string(i, "publication_id"))}/reject`, run: (i, c, ctx) => studioPublicationReject(i, c, ctx) });
add(STUDIO_PUBLICATION_WITHDRAW, "withdraw", { method: "POST", service: "event", path: (i) => `${studioPublicationPath(string(i, "event_id"), string(i, "publication_id"))}/withdraw`, run: (i, c, ctx, bound) => studioPublicationWithdraw(i, c, ctx, bound) });
// festival-overview v1.1 § 4.8: the flag of a contact on the route of update, with the confirmation of the person
// in the body (dienstnummer_bestaetigt only when setting). The service checks the club, the member and the right.
simple("cai.event.14.contact_list_add_update_delete", "dienstnummer", "PATCH", by("/events/contacts/", "contact_id"), {
  body: (i) => ({ dienstnummer: i.dienstnummer!, ...(i.dienstnummer === true ? { dienstnummer_bestaetigt: i.dienstnummer_bestaetigt! } : {}) }),
  refusal_reason: (detail, code) => code !== "VALIDATION_FAILED" ? undefined
    : detail === "dienstnummer_nur_ohne_mitglied" ? "contact_dienstnummer_member"
    : detail === "bestaetigung_fehlt" ? "contact_dienstnummer_confirmation_missing"
    : undefined,
});

export async function executeK8Operation(
  actionId: K8ActionId,
  operation: string,
  inputValue: JsonValue,
  context: RequestContext,
  client: ComvenioApiClient,
  bound?: JsonObject,
  idempotencyKey?: string | null,
): Promise<JsonValue> {
  const spec = specs.get(key(actionId, operation));
  if (!spec) throw new Error(`${actionId}:${operation}: Der typisierte Handler fehlt.`);
  // An operation with its own preparation checks the club there (festival actions); the others
  // that declare the event read get the generic check before anything is written.
  const prepare = spec.prepare ?? (declaresEventPreflight(actionId, operation) && typeof record(inputValue).event_id === "string"
    ? (input: JsonObject, apiClient: ComvenioApiClient, ctx: RequestContext) => eventOfClub(input, apiClient, ctx, spec.service === "event")
    : undefined);
  const input = prepare ? await prepare(record(inputValue), client, context) : record(inputValue);
  if (spec.run) return spec.run(input, client, context, bound, idempotencyKey);
  if (spec.csv) return downloadCsv(spec, input, context, client);
  let result: JsonValue;
  let etag: string | null = null;
  const ifMatch = spec.if_match?.(input);
  let conflict: JsonValue | undefined;
  let coded: JsonValue | undefined;
  let carryoverLost: string | null | undefined;
  try {
    result = await client.request({
      method: spec.method,
      service: spec.service,
      path: spec.path(input),
      context,
      ...(spec.query ? { query: spec.query(input) } : {}),
      ...(spec.body ? { body: spec.body(input) } : {}),
      ...(ifMatch !== undefined ? { if_match: ifMatch } : {}),
      ...(spec.create_only?.(input) ? { create_only: true as const } : {}),
      ...(spec.versioned || spec.with_etag ? { on_etag: (value: string | null) => { etag = value; } } : {}),
      ...(spec.with_etag ? { on_carryover_lost: (value: string | null) => { carryoverLost = value; } } : {}),
      ...(spec.on_conflict || spec.coded_refusal ? { on_error_detail: (status: number, detail: JsonValue) => { if (spec.on_conflict && status === 409) conflict = detail; coded = detail; } } : {}),
    });
  } catch (error) {
    if (spec.coded_refusal && coded !== undefined && isConnectorError(error)) {
      const named = spec.coded_refusal(coded, error, context, input);
      if (named) throw named;
    }
    if (spec.on_conflict && conflict !== undefined && isConnectorError(error) && error.code === "CONFLICT") {
      const answer = spec.on_conflict(conflict, input, context);
      if (answer !== undefined) return answer;
    }
    if (spec.version_conflict && isConnectorError(error) && error.code === "CONFLICT" && error.detail === "version_conflict") {
      throw refusal(context, "CONFLICT", spec.version_conflict, "Der Stand wurde inzwischen geändert.");
    }
    if (spec.empty_on && isConnectorError(error) && error.code === "NOT_FOUND" && error.detail && spec.empty_on.includes(error.detail)) return null;
    const own = spec.refusal?.(error, input, context);
    if (own) throw own;
    // A refusal without detail (a bare 403) reaches the hook with "" (cai.event.36 edit).
    const renamed = spec.refusal_reason && isConnectorError(error) ? spec.refusal_reason(error.detail ?? "", error.code) : undefined;
    if (renamed !== undefined && isConnectorError(error)) {
      throw createConnectorError({
        code: error.code, message: error.message, request_id: context.request_id, retryable: error.retryable, detail: renamed,
        ...(error.nothing_written === true ? { nothing_written: true as const } : {}),
      });
    }
    throw error;
  }
  if (spec.deleted_id) return { deleted: true, id: string(input, spec.deleted_id) };
  if (spec.with_etag) {
    const shaped = spec.with_etag(result, etag, input, carryoverLost);
    return spec.after ? spec.after(shaped, input, client, context, result) : shaped;
  }
  if (spec.versioned) {
    const shaped = { [spec.versioned]: redactEventPlanValue(result), version: plainVersion(etag) };
    return spec.after ? spec.after(shaped, input, client, context, result) : shaped;
  }
  const answer = spec.response ? spec.response(result, input, context) : redactEventPlanValue(result);
  return spec.after ? spec.after(answer, input, client, context, result) : answer;
}

async function downloadCsv(spec: RouteSpec, input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<JsonValue> {
  if (!client.requestBytes) {
    throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "Der Datei-Download ist in diesem Client nicht verfügbar.", request_id: context.request_id, retryable: false });
  }
  const file = await client.requestBytes({
    method: spec.method,
    service: spec.service,
    path: spec.path(input),
    context,
    ...(spec.query ? { query: spec.query(input) } : {}),
  });
  const text = new TextDecoder("utf-8").decode(file.bytes).replace(/^\uFEFF/u, "");
  const filename = typeof spec.csv!.filename === "function" ? spec.csv!.filename(input) : spec.csv!.filename;
  if (spec.csv!.html?.(input)) return { filename, content_type: "text/html", html: text };
  return { filename, content_type: "text/csv", csv: text };
}
