/**
 * The setup state of a festival and "eingerichtet" (contract festival-setup v1 § 2, § 4, § 6, accepted 2026-12-15,
 * DEV only): cai.event.48.festival_setup and cai.event.49.festival_setup_set.
 *
 * The event-service computes every state; the CLI shows the answer of § 2 unchanged (null stays null, FS-A6). A write
 * goes to one of the four routes of § 4 and is then read back over the read route; it counts as saved only when the
 * write's answer and the read-back have the form of § 2 and show the follow-up state of § 4. Anything else returns a
 * value that fails the action's output check, which the runtime reports as SAVED_RESPONSE_UNREADABLE (never "saved").
 *
 * The service's codes (§ 1 Nr. 2, 3, § 4: nicht_gefunden, keine_festwurzel, kein_fest, schritt_unbekannt) become the
 * reviewed reasons festival_setup_<code>, so a bare word of another service never takes their sentences.
 */
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";

type JsonObject = { [key: string]: JsonValue };

export const FESTIVAL_SETUP = "cai.event.48.festival_setup" as const;
export const FESTIVAL_SETUP_SET = "cai.event.49.festival_setup_set" as const;

/**
 * festival-setup v2 § 1 (replaces the six steps of v1 § 2): the four basic steps in their fixed order; another step
 * comes only with a new version. A dropped step (schichten, leute_einladen, gaeste_partner) is refused before sending.
 */
export const FESTIVAL_SETUP_STEPS = ["tage_ort", "gelaende_bereiche", "festleitung_team", "gestalten"] as const;

const uuid = z.string().uuid();
const code = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u);
const dateTime = z.string().datetime({ offset: true });

/**
 * § 2: the numbers of the six steps of v1, whole numbers and truth values only, each optional (a step carries its own).
 * Typed, not open: a number of a later version that this CLI does not know is left out, never shown as something else.
 */
const count = z.number().int().min(0);
const festivalSetupNumbers = z.object({
  tage: count.optional(), ort_gesetzt: z.boolean().optional(),
  bereiche: count.optional(), mit_leitung: count.optional(),
  schichten: count.optional(), plaetze_soll: count.optional(), bereichstage_ohne_schicht: count.optional(),
  plaetze_bestaetigt: count.optional(), eingeladen: count.optional(), plaetze_offen: count.optional(),
  gastvereine_eingeladen: count.optional(), antwort_fehlt: count.optional(), sponsoren: count.optional(),
  oeffentliche_bereiche: count.optional(), festseite_veroeffentlicht: z.boolean().optional(),
  // festival-setup v2 § 1, § 4: the lead of the festival (0 to 2) and whether the festival page has content.
  festleitung: count.optional(), festseite_angelegt: z.boolean().optional(),
}).strip();

/**
 * The answer of § 2 as the event-service sends it, never completed: every field is required, null stays null
 * (eingerichtet_at, eingerichtet_quelle, zustand, section, zahlen), codes pass as sent (a later step or state is shown,
 * not guessed). zahlen holds only the typed numbers of § 2.
 */
export const festivalSetupAnswer = z.object({
  event_id: uuid,
  stand: dateTime,
  eingerichtet_at: dateTime.nullable(),
  eingerichtet_quelle: code.nullable(),
  unvollstaendig: z.array(z.string().min(1).max(64)).max(10),
  fertig: z.number().int().min(0),
  schritte: z.array(z.object({
    schritt: code,
    zustand: code.nullable(),
    uebersprungen: z.boolean(),
    raum: code,
    section: code.nullable(),
    zahlen: festivalSetupNumbers.nullable(),
  }).strip()).max(20),
}).strip();
type FestivalSetupAnswer = z.infer<typeof festivalSetupAnswer>;

const asObject = (value: JsonValue | undefined): JsonObject =>
  value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};

/**
 * § 4: the follow-up state of the write named by the input, as the answer of § 2 shows it.
 * - eingerichtet true (PUT): eingerichtet_at and its source set, the transfer of § 5 closed ("bestand" not listed);
 * - eingerichtet false (DELETE): eingerichtet_at and its source null, the transfer closed;
 * - uebersprungen true / false (PUT / DELETE): the named step is (not) in the list of skipped steps.
 */
export function showsFollowUpState(value: unknown, input: unknown): boolean {
  const parsed = festivalSetupAnswer.safeParse(value);
  const sent = asObject(input as JsonValue);
  if (!parsed.success) return false;
  const state: FestivalSetupAnswer = parsed.data;
  if (sent.operation === "eingerichtet" && typeof sent.eingerichtet === "boolean") {
    if (state.unvollstaendig.includes("bestand")) return false;
    return sent.eingerichtet
      ? state.eingerichtet_at !== null && state.eingerichtet_quelle !== null
      : state.eingerichtet_at === null && state.eingerichtet_quelle === null;
  }
  if (sent.operation === "uebersprungen" && typeof sent.schritt === "string" && typeof sent.uebersprungen === "boolean") {
    const step = state.schritte.find((item) => item.schritt === sent.schritt);
    return step !== undefined && step.uebersprungen === sent.uebersprungen;
  }
  return false;
}

/** The reviewed reason of a refusal of these routes; undefined keeps the refusal. */
export function festivalSetupReason(detail: string, errorCode: string): string | undefined {
  if (errorCode === "NOT_FOUND" && detail === "nicht_gefunden") return "festival_setup_nicht_gefunden";
  if (errorCode === "CONFLICT" && (detail === "keine_festwurzel" || detail === "kein_fest")) return `festival_setup_${detail}`;
  if (errorCode === "VALIDATION_FAILED" && detail === "schritt_unbekannt") return "festival_setup_schritt_unbekannt";
  return undefined;
}

function renamed(error: unknown, context: RequestContext): unknown {
  if (!isConnectorError(error)) return error;
  const reason = festivalSetupReason(error.detail ?? "", error.code);
  if (reason === undefined) return error;
  return createConnectorError({
    code: error.code, message: error.message, request_id: context.request_id, retryable: error.retryable, detail: reason,
    ...(error.nothing_written === true ? { nothing_written: true as const } : {}),
  });
}

export const festivalSetupPath = (eventId: string, suffix = "") => `/events/${encodeURIComponent(eventId)}/festival-setup${suffix}`;

/** § 4: the route of the write the input names. */
function writeRoute(input: JsonObject): { method: "PUT" | "DELETE"; path: string } {
  const eventId = String(input.event_id);
  if (input.operation === "eingerichtet") {
    return { method: input.eingerichtet === true ? "PUT" : "DELETE", path: festivalSetupPath(eventId, "/eingerichtet") };
  }
  return {
    method: input.uebersprungen === true ? "PUT" : "DELETE",
    path: festivalSetupPath(eventId, `/schritte/${encodeURIComponent(String(input.schritt))}/uebersprungen`),
  };
}

/**
 * Marks a saved write whose answer or read-back did not show the follow-up state: no field of § 2, so the output check
 * fails after the write and the runtime reports SAVED_RESPONSE_UNREADABLE. Nothing of the answers is shown.
 */
const NOT_READ_BACK: JsonObject = { festival_setup_zurueckgelesen: false };

/**
 * One write of § 4, then the read-back (§ 6, FS-A6). A refusal of the write (4xx) becomes its reason and nothing is read
 * back; an answer that cannot be read at all stays the client's error (the runtime knows it was written).
 */
export async function festivalSetupWrite(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const route = writeRoute(input);
  let written: JsonValue;
  try {
    written = await client.request<JsonValue>({ method: route.method, service: "event", path: route.path, context });
  } catch (error) {
    throw renamed(error, context);
  }
  if (!showsFollowUpState(written, input)) return NOT_READ_BACK;
  let readBack: JsonValue;
  try {
    readBack = await client.request<JsonValue>({ method: "GET", service: "event", path: festivalSetupPath(String(input.event_id)), context });
  } catch {
    // A failed read-back confirms nothing (FS-A6); the write itself was saved.
    return NOT_READ_BACK;
  }
  return showsFollowUpState(readBack, input) ? readBack : NOT_READ_BACK;
}
