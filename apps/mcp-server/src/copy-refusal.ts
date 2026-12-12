import {
  createConnectorError,
  publicCopyKeys,
  type ConnectorError,
  type EventCopyRefusal,
  type EventCopyServiceRefusal,
  type RequestContext,
} from "@comvenio/connector-contracts";

/**
 * The refusals of the texts of an event page (contract event-copy v1 § 2.1 Nr. 5, § 5.2), raised by
 * the connector itself: before sending (its check against the copy of the directory) or from the
 * 422 of the event-service or club-service. The keys and the festival root travel beside the error,
 * so only the connector can attach them; publicToolError shows them as `keys` and `event_id`.
 */
export interface CopyRefusalExtras {
  /** COPY_KEY_NOT_SHOWN for a key that no page can show; otherwise VALIDATION_FAILED with its reason. */
  public_code: "COPY_KEY_NOT_SHOWN" | "VALIDATION_FAILED";
  keys: readonly string[];
  event_id: string | null;
}

const EXTRAS = new WeakMap<Error, CopyRefusalExtras>();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** The connector error of a copy refusal; nothing was written. */
export function copyRefusalError(context: RequestContext, refusal: EventCopyRefusal | EventCopyServiceRefusal): Error & ConnectorError {
  const keys = refusal.kind === "carrier" ? [] : publicCopyKeys(refusal.keys);
  const eventId = refusal.kind === "carrier" && UUID.test(refusal.event_id) ? refusal.event_id : null;
  const control = refusal.kind === "key" && "control" in refusal ? refusal.control : null;
  const detail = refusal.kind === "key"
    ? control === "alle" ? "copy_key_steuerung" : control === "teils" ? "copy_key_steuerung_teils" : undefined
    : refusal.kind === "carrier" ? "copy_event_not_carrier" : `copy_value_invalid: ${refusal.reason}`;
  const message = refusal.kind === "key"
    ? `Text wird nicht angezeigt: ${keys.join(", ")}. Es wurde nichts geändert.`
    : refusal.kind === "carrier"
      ? "Es wurde nichts geändert. Texte gehören an die Festwurzel."
      : `Es wurde nichts geändert (${refusal.reason}).`;
  const error = createConnectorError({
    code: "VALIDATION_FAILED",
    message,
    request_id: context.request_id,
    retryable: false,
    ...(detail !== undefined ? { detail } : {}),
  });
  EXTRAS.set(error, Object.freeze({ public_code: refusal.kind === "key" ? "COPY_KEY_NOT_SHOWN" : "VALIDATION_FAILED", keys: Object.freeze([...keys]), event_id: eventId }));
  return error;
}

/** The keys and festival root of an error raised by copyRefusalError, else null. */
export function copyRefusalExtras(error: unknown): CopyRefusalExtras | null {
  return error instanceof Error ? EXTRAS.get(error) ?? null : null;
}
