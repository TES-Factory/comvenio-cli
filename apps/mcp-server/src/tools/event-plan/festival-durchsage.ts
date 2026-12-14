/**
 * Announcements to the helpers and supply requests of a festival (contract festival-announcement v1.1 § 2, § 6,
 * § 8, accepted for DEV only 2026-12-14): cai.event.46.announce and cai.event.47.supply_requests.
 *
 * announce: the call asks the event-service only for its preview (§ 2.6, it stores the preview and sends
 * nothing); the confirmation sends (§ 2.1.1) with the vorschau_id the preview read and a `schluessel` formed
 * from the idempotency key, so a repeat sends the same key. 201 and 200 are success. 409 empfaenger_geaendert
 * names the new count and asks for a new call and confirmation; the CLI never sends again by itself.
 *
 * The services' codes (§ 10) are renamed to reviewed reasons festival_announcement_<code> and
 * festival_supply_<code>, so a bare word of another service never takes their sentences.
 */
import { createHash, randomUUID } from "node:crypto";

import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import type { K8OperationDefinition } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };

export const ANNOUNCE = "cai.event.46.announce" as const;
export const SUPPLY_REQUESTS = "cai.event.47.supply_requests" as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function asObject(value: JsonValue | undefined): JsonObject {
  return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function text(input: JsonObject, key: string): string {
  const value = input[key];
  if (typeof value !== "string") throw new Error(`Die validierte Eingabe enthält kein ${key}.`);
  return value;
}

/**
 * The service's `schluessel` (§ 2.1.1, § 6.1.2) formed from the idempotency key of the call: a UUID, the same for
 * the same key and scope. Without a key (never for a confirmed or tracked write) a fresh one.
 */
export function festivalKey(scope: "announce" | "supply", idempotencyKey: string | null | undefined): string {
  if (!idempotencyKey) return randomUUID();
  const hex = createHash("sha256").update(`festival-announcement v1.1\n${scope}\n${idempotencyKey}`).digest("hex");
  // Version 8 (custom) and the RFC 4122 variant, so the service reads it as a UUID.
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function refusal(context: RequestContext, code: "CONFLICT" | "NOT_FOUND" | "VALIDATION_FAILED", reason: string, message: string): Error {
  return createConnectorError({ code, message, request_id: context.request_id, retryable: false, detail: reason });
}

/**
 * The festival must belong to the selected club; the service checks only the person's rights, which may also cover
 * another club. A helper who may not read the event leaves the check to the service when it guards by
 * X-Expected-Club-Id (event-write-club-guard v1 § 3.2).
 */
async function festivalOfClub(eventId: string, input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<void> {
  let guarded = false;
  let event: JsonObject;
  try {
    event = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(eventId)}`, context, on_club_guard: (value) => { guarded = value; } }));
  } catch (error) {
    if (guarded && isConnectorError(error) && (error.code === "PERMISSION_DENIED" || error.code === "NOT_FOUND")) return;
    throw error;
  }
  if (typeof event.club_id !== "string" || typeof input.club_id !== "string" || event.club_id.toLowerCase() !== input.club_id.toLowerCase()) {
    throw refusal(context, "VALIDATION_FAILED", "event_not_in_club", "Das Event gehört nicht zum gewählten Verein.");
  }
}

/** An area names its festival: read first, its festival must belong to the selected club. */
async function areaOfClub(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<void> {
  const area = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/areas/${encodeURIComponent(text(input, "area_id"))}`, context }));
  if (typeof area.event_id !== "string") throw refusal(context, "NOT_FOUND", "area_not_found", "Diesen Bereich gibt es nicht.");
  await festivalOfClub(area.event_id, input, client, context);
}

/** Codes of the announcement routes (§ 10) that become festival_announcement_<code>. */
const ANNOUNCE_CODES: ReadonlySet<string> = new Set([
  "vorschau_fehlt", "feld_unzulaessig", "keine_empfangenden", "zu_viele_empfangende", "vorschau_unbekannt", "vorschau_passt_nicht",
  "vorschau_abgelaufen", "vorschau_verbraucht", "empfaenger_geaendert", "keine_festwurzel", "schluessel_belegt", "nicht_gefunden",
]);
/** Codes of the supply routes (§ 10) that become festival_supply_<code>. */
const SUPPLY_CODES: ReadonlySet<string> = new Set([
  "feld_unzulaessig", "artikel_nicht_auf_karte", "schon_gemeldet", "schluessel_belegt", "schon_uebernommen", "schon_gebracht",
  "stand_veraltet", "keine_festwurzel", "nicht_deine_uebernahme", "nicht_gefunden",
]);
const UNITS: ReadonlySet<string> = new Set(["stueck", "flasche", "kiste", "fass", "sack", "pack"]);

const integer = (value: JsonValue | undefined): number | null => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null);

/** The reviewed reason of a refusal, from the service's code and its coded body; undefined keeps the refusal. */
function reasonOf(scope: "announce" | "supply", word: string, coded: JsonObject): string | undefined {
  if (scope === "announce" && word === "text_unzulaessig") {
    return coded.grund === "telefonnummer" || coded.grund === "email" ? `festival_announcement_text_${coded.grund}` : "festival_announcement_text_unzulaessig";
  }
  if (scope === "supply" && word === "text_unzulaessig") return "festival_supply_text_unzulaessig";
  if (scope === "announce" && word === "empfaenger_geaendert") {
    const count = integer(coded.adressiert);
    return count === null ? "festival_announcement_empfaenger_geaendert" : `festival_announcement_empfaenger_geaendert (adressiert: ${count})`;
  }
  if (scope === "supply" && word === "schon_gemeldet") {
    const count = integer(coded.menge);
    const unit = typeof coded.einheit === "string" && UNITS.has(coded.einheit) ? coded.einheit : null;
    return count !== null && unit !== null ? `festival_supply_schon_gemeldet (menge: ${count}, einheit: ${unit})` : "festival_supply_schon_gemeldet";
  }
  const codes = scope === "announce" ? ANNOUNCE_CODES : SUPPLY_CODES;
  return codes.has(word) ? `${scope === "announce" ? "festival_announcement" : "festival_supply"}_${word}` : undefined;
}

/**
 * One request of these routes: a refusal with a code of § 10 becomes its reviewed reason; the "nothing stored" mark
 * stays where the client set it and is set for the 4xx of § 10 (the service refuses before it stores anything).
 */
async function festivalRequest(
  scope: "announce" | "supply",
  client: ComvenioApiClient,
  context: RequestContext,
  request: { method: "GET" | "POST"; path: string; body?: JsonValue; query?: Record<string, string> },
): Promise<JsonValue> {
  let coded: JsonObject = {};
  try {
    return await client.request<JsonValue>({
      ...request, service: "event", context,
      on_error_detail: (_status, detail) => { coded = asObject(detail); },
    });
  } catch (error) {
    if (!isConnectorError(error) || error.detail === undefined) throw error;
    const word = typeof coded.code === "string" ? coded.code : error.detail.split(/[\s(:]/u)[0]!;
    const reason = reasonOf(scope, word, coded);
    if (reason === undefined) throw error;
    throw createConnectorError({
      code: error.code, message: error.message, request_id: context.request_id, retryable: error.retryable, detail: reason,
      ...(error.code === "CONFLICT" || error.code === "VALIDATION_FAILED" || error.nothing_written === true ? { nothing_written: true as const } : {}),
    });
  }
}

// ── announce (§ 2.1.1, § 2.6, § 8) ──────────────────────────────────────

function announceContent(input: JsonObject): JsonObject {
  return {
    text: text(input, "text"),
    ziel: text(input, "ziel"),
    ...(Array.isArray(input.area_ids) ? { area_ids: input.area_ids } : {}),
  };
}

const ZIEL_DE: Readonly<Record<string, string>> = { im_dienst: "Helfer im Dienst (jetzt und in der nächsten Stunde)", alle: "alle eingeteilten Helfer des Fests", bereiche: "Helfer der gewählten Bereiche" };

/**
 * The preview of announce (§ 2.6): the festival of the club, then the event-service's own preview. It binds the
 * vorschau_id and the schluessel to the confirmation. A confirmation reads nothing again: the write sends what
 * the preview read (one preview, one send).
 */
export async function announcePreview(
  operation: K8OperationDefinition,
  input: JsonObject,
  context: RequestContext,
  client: ComvenioApiClient,
  idempotencyKey: string | null | undefined,
): Promise<{ subject: string; summary: string; effects: JsonValue[]; safe_summary?: string; affected_count?: number; bound?: JsonObject }> {
  const subject = "Durchsage an Helfer";
  if (input.confirmation !== undefined) return { subject, summary: "Durchsage senden.", effects: [] };
  const eventId = text(input, "event_id");
  await festivalOfClub(eventId, input, client, context);
  const answer = asObject(await festivalRequest("announce", client, context, {
    method: "POST", path: `/events/${encodeURIComponent(eventId)}/announcements/vorschau`, body: announceContent(input),
  }));
  const previewId = typeof answer.vorschau_id === "string" && UUID.test(answer.vorschau_id) ? answer.vorschau_id : null;
  const count = integer(answer.adressiert);
  if (previewId === null || count === null) {
    throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "Der Fachservice hat keine freigegebene Vorschau geliefert.", request_id: context.request_id, retryable: false });
  }
  const push = asObject(answer.push);
  const ziel = text(input, "ziel");
  const areas = Array.isArray(input.area_ids) ? input.area_ids.length : 0;
  const sentence = `Die Durchsage geht an ${count} ${count === 1 ? "Person" : "Personen"} (${ZIEL_DE[ziel] ?? ziel}) als Push und im Posteingang. Erst die Bestätigung sendet; die Vorschau gilt bis ${typeof answer.gueltig_bis === "string" ? answer.gueltig_bis : "in 5 Minuten"}.`;
  return {
    subject,
    summary: sentence,
    effects: [
      { type: "risk", risk_class: operation.risk_class },
      { type: "external_effect", external_effect: operation.external_effect },
      { type: "backend_recheck", enabled: true },
      {
        type: "festival_announcement", adressiert: count, ziel,
        ...(ziel === "bereiche" ? { bereiche: areas } : {}),
        ...(typeof push.title === "string" ? { push_title: push.title.slice(0, 400) } : {}),
        ...(typeof push.body === "string" ? { push_body: push.body.slice(0, 400) } : {}),
        ...(typeof answer.gueltig_bis === "string" ? { gueltig_bis: answer.gueltig_bis.slice(0, 64) } : {}),
      },
    ],
    // The dialog sentence without the text (it may name persons; it stays in the effect the caller sees).
    safe_summary: `An ${count} Helfer senden (${ZIEL_DE[ziel] ?? ziel}).`,
    affected_count: count,
    bound: { vorschau_id: previewId, schluessel: festivalKey("announce", idempotencyKey) },
  };
}

/** The confirmed send (§ 2.1.1) with what the preview bound. */
export async function announceSend(input: JsonObject, client: ComvenioApiClient, context: RequestContext, bound: JsonObject | undefined): Promise<JsonValue> {
  const previewId = bound?.vorschau_id;
  const key = bound?.schluessel;
  if (typeof previewId !== "string" || typeof key !== "string") {
    // Never a send without a preview the person confirmed (W3-A2).
    throw refusal(context, "VALIDATION_FAILED", "festival_announcement_vorschau_fehlt", "Erst die Vorschau anfordern und bestätigen.");
  }
  const eventId = text(input, "event_id");
  await festivalOfClub(eventId, input, client, context);
  return festivalRequest("announce", client, context, {
    method: "POST", path: `/events/${encodeURIComponent(eventId)}/announcements`,
    body: { ...announceContent(input), vorschau_id: previewId, schluessel: key },
  });
}

const ANNOUNCE_ROW_FIELDS = ["id", "text", "ziel", "area_ids", "adressiert", "gelesen", "versand", "gesendet_at"] as const;

/** The lead's list (§ 2.4.1): counts only. */
export async function announceList(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const eventId = text(input, "event_id");
  await festivalOfClub(eventId, input, client, context);
  const rows = await festivalRequest("announce", client, context, { method: "GET", path: `/events/${encodeURIComponent(eventId)}/announcements` });
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const value = asObject(row);
    return Object.fromEntries(ANNOUNCE_ROW_FIELDS.flatMap((field) => (value[field] === undefined ? [] : [[field, value[field]!]])));
  });
}

/** The person's own announcements (§ 2.4.1). */
export async function announceMine(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const eventId = text(input, "event_id");
  await festivalOfClub(eventId, input, client, context);
  const rows = await festivalRequest("announce", client, context, { method: "GET", path: `/events/${encodeURIComponent(eventId)}/announcements/mine` });
  return Array.isArray(rows) ? rows : [];
}

// ── supply requests (§ 6, § 8) ──────────────────────────────────────────

export async function supplyList(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const eventId = text(input, "event_id");
  await festivalOfClub(eventId, input, client, context);
  const rows = await festivalRequest("supply", client, context, {
    method: "GET", path: `/events/${encodeURIComponent(eventId)}/supply-requests`,
    ...(typeof input.status === "string" ? { query: { status: input.status } } : {}),
  });
  return Array.isArray(rows) ? rows : [];
}

export async function supplyMine(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  await areaOfClub(input, client, context);
  const rows = await festivalRequest("supply", client, context, { method: "GET", path: `/events/areas/${encodeURIComponent(text(input, "area_id"))}/supply-requests/mine` });
  return Array.isArray(rows) ? rows : [];
}

const REPORT_FIELDS = ["artikel_art", "menu_item_id", "day_event_id", "betrieb", "artikel_text", "menge", "einheit", "dringlichkeit", "hinweis", "trotzdem"] as const;

/** Report (§ 6.1): the fields of the input and the schluessel formed from the idempotency key. */
export async function supplyReport(input: JsonObject, client: ComvenioApiClient, context: RequestContext, idempotencyKey: string | null | undefined): Promise<JsonValue> {
  await areaOfClub(input, client, context);
  const body: JsonObject = Object.fromEntries(REPORT_FIELDS.flatMap((field) => (input[field] === undefined ? [] : [[field, input[field]!]])));
  body.schluessel = festivalKey("supply", idempotencyKey);
  return festivalRequest("supply", client, context, { method: "POST", path: `/events/areas/${encodeURIComponent(text(input, "area_id"))}/supply-requests`, body });
}

/** Take over, brought, give back (§ 6.6) with the version; the request must be in this festival's list first. */
export async function supplyAction(aktion: "uebernehmen" | "gebracht" | "zurueckgeben", input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const eventId = text(input, "event_id");
  const requestId = text(input, "request_id").toLowerCase();
  await festivalOfClub(eventId, input, client, context);
  const rows = await festivalRequest("supply", client, context, { method: "GET", path: `/events/${encodeURIComponent(eventId)}/supply-requests` });
  const found = Array.isArray(rows) && rows.some((row) => typeof asObject(row).id === "string" && String(asObject(row).id).toLowerCase() === requestId);
  if (!found) throw refusal(context, "NOT_FOUND", "festival_supply_nicht_gefunden", "Diese Meldung gibt es in diesem Fest nicht (mehr).");
  return festivalRequest("supply", client, context, {
    method: "POST", path: `/events/supply-requests/${encodeURIComponent(requestId)}/${aktion}`, body: { version: input.version! },
  });
}
