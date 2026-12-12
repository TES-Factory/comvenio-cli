// Festival role types (contract festival-roles v1, accepted by Tom 2026-12-11, DEV only): the read the
// CLI does before it names a type, the older service (§ 6), the review of the public labels (§ 8.3,
// § 10.5) and the new person on a known row (§ 2.2). Shared by handlers.ts and preview.ts.
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

type JsonObject = { [key: string]: JsonValue };

/** § 6, word for word: the service does not know role types yet. */
export const ROLE_TYPES_UNAVAILABLE = "Festrollen-Arten nicht verfügbar (Dienst zu alt).";
/** § 10.1, word for word: part of the confirmation of every write of festival roles. */
export const NO_RIGHTS_SENTENCE = "Festrollen geben keine Rechte. Wer planen soll, braucht eine Rolle im Verein.";
/** § 2.2, word for word: a changed name or member on a known row is a new person. */
export const NEW_PERSON_SENTENCE = "Neue Person: Einwilligungen bitte neu erfassen.";
/** § 8.3: labels name a role, never a person; shown with the review and the confirmation. */
export const LABEL_RULE_SENTENCE = "Bezeichnungen benennen eine Rolle, nie eine Person („Festfrau“, nicht „Festfrau Carolin“). Eine Bezeichnung erscheint öffentlich, sobald eine Person dieser Art öffentlich ist; ein Name darin umginge die Einwilligung einer anderen Person.";

export const roleTypesPath = (eventId: string) => `/events/${encodeURIComponent(eventId)}/festival-role-types`;

const asObject = (value: JsonValue | undefined): JsonObject =>
  value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};

/**
 * An older service has no route: 404 (not the festival's own "Event not found", the festival was read
 * just before) or 405 (arrives as VALIDATION_FAILED "Method Not Allowed"). An empty list with an ETag is
 * a new service without types (§ 6).
 */
export function roleTypesMissing(error: unknown): boolean {
  if (!isConnectorError(error)) return false;
  const detail = error.detail ?? "";
  return (error.code === "NOT_FOUND" && detail !== "Event not found")
    || (error.code === "VALIDATION_FAILED" && /Method Not Allowed/iu.test(detail));
}

export function roleTypesUnavailable(context: RequestContext) {
  return createConnectorError({
    code: "VALIDATION_FAILED", message: ROLE_TYPES_UNAVAILABLE, request_id: context.request_id, retryable: false,
    detail: "festival_role_types_unavailable",
  });
}

/** Reads the festival's role types; an older service ends without writing (§ 6). */
export async function readRoleTypes(
  eventId: string,
  client: ComvenioApiClient,
  context: RequestContext,
): Promise<{ types: JsonObject[]; etag: string | null }> {
  let etag: string | null = null;
  try {
    const value = await client.request<JsonValue>({ method: "GET", service: "event", path: roleTypesPath(eventId), context, on_etag: (header) => { etag = header; } });
    return { types: Array.isArray(value) ? value.map(asObject) : [], etag };
  } catch (error) {
    if (roleTypesMissing(error)) throw roleTypesUnavailable(context);
    throw error;
  }
}

/** True when a set of cai.event.40 names a type: only then the types are read first (§ 6). */
export function namesRoleType(roles: JsonValue | undefined): boolean {
  return Array.isArray(roles) && roles.some((role) => typeof asObject(role).role_type_id === "string");
}

/**
 * The public labels of the types for the review (§ 10.5): every type with a consented person
 * (consented_person_count > 0: public basis, parade or plan). That is more than the list of the
 * page shows, never less (the parade shows the label too, § 4.4).
 */
export function roleTypeReview(types: JsonObject[]): JsonObject[] {
  const out: JsonObject[] = [];
  types.forEach((type, index) => {
    if (typeof type.consented_person_count !== "number" || type.consented_person_count <= 0) return;
    const add = (part: string, text: JsonValue | undefined) => {
      if (typeof text === "string" && text.trim() !== "") out.push({ feld: `festrolle_${index + 1}_${part}`, text: text.slice(0, 200) });
    };
    add("bezeichnung", type.label);
    add("mehrzahl", type.label_plural);
    add("kopfzeile", type.head_text);
    add("kurzzeichen", type.short_label);
  });
  return out;
}

const personName = (value: JsonValue | undefined) => (typeof value === "string" ? value : "").trim().normalize("NFC");
const memberOf = (value: JsonValue | undefined) => (typeof value === "string" ? value.toLowerCase() : null);

/**
 * § 2.2: the rows of a set whose known id gets another member or another name (trimmed, NFC). A left
 * out member_id is null at the service, so it counts as a change from a stored member too.
 */
export function newPersons(sent: JsonValue | undefined, stored: JsonValue): number {
  const byId = new Map((Array.isArray(stored) ? stored.map(asObject) : [])
    .filter((row) => typeof row.id === "string")
    .map((row) => [String(row.id).toLowerCase(), row]));
  let count = 0;
  for (const entry of Array.isArray(sent) ? sent.map(asObject) : []) {
    const row = typeof entry.id === "string" ? byId.get(entry.id.toLowerCase()) : undefined;
    if (!row) continue;
    if (memberOf(entry.member_id) !== memberOf(row.member_id) || personName(entry.display_name) !== personName(row.display_name)) count += 1;
  }
  return count;
}
