import { createConnectorError, type ConnectorError, type RequestContext } from "@comvenio/connector-contracts";

/** A field name as the CLI sends it; nothing else is ever shown as a field that was not taken over. */
export const FIELD_NAME = /^[a-z][a-z0-9_]{0,63}$/u;

// Errors raised by the connector itself after a write the service answered with 2xx, when reading
// back did not show a sent field. Only the connector puts an error here, so a service cannot
// claim it by its text (decision 2026-12-11, homepage-datenanker v1.5.3).
const NOT_SAVED = new WeakMap<Error, readonly string[]>();

/**
 * The refusal of a read-back (homepage-datenanker v1.5 § 9 Nr. 4, v1.5.3): the write was answered
 * with 2xx, but these sent fields do not show as kept. The change counts as not saved; the write
 * coordinator reports it as FIELD_NOT_SAVED without holding the key.
 */
export function fieldNotSavedError(context: RequestContext, fields: readonly string[]): Error & ConnectorError {
  const named = fields.filter((field) => FIELD_NAME.test(field));
  const error = createConnectorError({
    code: "CONFLICT",
    message: `Nicht als gespeichert bestätigt: ${named.join(", ")}.`,
    request_id: context.request_id,
    retryable: false,
    detail: "field_not_saved",
  });
  NOT_SAVED.set(error, Object.freeze([...named]));
  return error;
}

/** The fields of a read-back refusal raised by fieldNotSavedError, else null. */
export function notSavedFields(error: unknown): readonly string[] | null {
  return error instanceof Error ? NOT_SAVED.get(error) ?? null : null;
}
