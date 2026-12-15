/**
 * The festival lead of a festival (contract festival-setup v2 § 2.3, § 2.4, § 4, accepted 2026-12-15, DEV only):
 * cai.event.50.festival_lead with get and set.
 *
 * One or two members of the festival's club, named by a planner; the naming grants no right. The CLI shows the answer of
 * § 2.3 unchanged (name and aktiv null stay null). set sends the whole lead in order (an empty list removes it), then
 * reads back over § 2.3; it counts as saved only when the write's answer and the read-back name exactly the sent member
 * ids in the sent order (FS-A6). Anything else returns a value that fails the action's output check, which the runtime
 * reports as SAVED_RESPONSE_UNREADABLE (never "saved").
 *
 * The service's codes become the reviewed reasons festival_lead_<code> (§ 2.4 festleitung_<x> → festival_lead_<x>).
 */
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";

type JsonObject = { [key: string]: JsonValue };

export const FESTIVAL_LEAD = "cai.event.50.festival_lead" as const;

/** § 2.2: at most two people. */
export const FESTIVAL_LEAD_MAX = 2;

/** The answer of § 2.3, never completed: every field required, null stays null. */
export const festivalLeadAnswer = z.object({
  event_id: z.string().uuid(),
  festleitung: z.array(z.object({
    member_id: z.string().uuid(),
    name: z.string().min(1).max(200).nullable(),
    aktiv: z.boolean().nullable(),
  }).strip()).max(FESTIVAL_LEAD_MAX),
  unvollstaendig: z.array(z.string().min(1).max(64)).max(10),
}).strip();

const asObject = (value: JsonValue | undefined): JsonObject =>
  value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};

/** § 2.4: the answer names exactly the sent member ids in the sent order. */
export function showsSentLead(value: unknown, input: unknown): boolean {
  const parsed = festivalLeadAnswer.safeParse(value);
  const sent = asObject(input as JsonValue).member_ids;
  if (!parsed.success || !Array.isArray(sent)) return false;
  const shown = parsed.data.festleitung.map((entry) => entry.member_id.toLowerCase());
  return shown.length === sent.length && sent.every((id, i) => typeof id === "string" && id.toLowerCase() === shown[i]);
}

const SERVICE_CODES: ReadonlyMap<string, string> = new Map([
  ["PERMISSION_DENIED festleitung_auswahl_ohne_recht", "festival_lead_auswahl_ohne_recht"],
  ["VALIDATION_FAILED festleitung_zu_viele", "festival_lead_zu_viele"],
  ["VALIDATION_FAILED festleitung_doppelt", "festival_lead_doppelt"],
  ["VALIDATION_FAILED festleitung_kein_mitglied", "festival_lead_kein_mitglied"],
  ["CONFLICT festleitung_nicht_pruefbar", "festival_lead_nicht_pruefbar"],
  ["CONFLICT keine_festwurzel", "festival_lead_keine_festwurzel"],
  ["CONFLICT kein_fest", "festival_lead_kein_fest"],
  ["NOT_FOUND nicht_gefunden", "festival_lead_nicht_gefunden"],
]);

/** The reviewed reason of a refusal of these routes; undefined keeps the refusal. */
export function festivalLeadReason(detail: string, errorCode: string): string | undefined {
  return SERVICE_CODES.get(`${errorCode} ${detail}`);
}

function renamed(error: unknown, context: RequestContext): unknown {
  if (!isConnectorError(error)) return error;
  const reason = festivalLeadReason(error.detail ?? "", error.code);
  if (reason === undefined) return error;
  return createConnectorError({
    code: error.code, message: error.message, request_id: context.request_id, retryable: error.retryable, detail: reason,
    ...(error.nothing_written === true ? { nothing_written: true as const } : {}),
  });
}

export const festivalLeadPath = (eventId: string) => `/events/${encodeURIComponent(eventId)}/festival-lead`;

/** No field of § 2.3: the output check fails after the write, the runtime reports SAVED_RESPONSE_UNREADABLE. */
const NOT_READ_BACK: JsonObject = { festival_lead_zurueckgelesen: false };

/** § 2.4 then the read-back over § 2.3 (FS-A6). A refusal (4xx, 503) becomes its reason; nothing is read back. */
export async function festivalLeadSet(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const path = festivalLeadPath(String(input.event_id));
  const memberIds = Array.isArray(input.member_ids) ? input.member_ids : [];
  let written: JsonValue;
  try {
    written = await client.request<JsonValue>({ method: "PUT", service: "event", path, body: { member_ids: memberIds }, context });
  } catch (error) {
    throw renamed(error, context);
  }
  if (!showsSentLead(written, input)) return NOT_READ_BACK;
  let readBack: JsonValue;
  try {
    readBack = await client.request<JsonValue>({ method: "GET", service: "event", path, context });
  } catch {
    return NOT_READ_BACK;
  }
  return showsSentLead(readBack, input) ? readBack : NOT_READ_BACK;
}

/** § 2.3: one read; a refusal becomes its reason. */
export async function festivalLeadGet(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  try {
    return await client.request<JsonValue>({ method: "GET", service: "event", path: festivalLeadPath(String(input.event_id)), context });
  } catch (error) {
    throw renamed(error, context);
  }
}
