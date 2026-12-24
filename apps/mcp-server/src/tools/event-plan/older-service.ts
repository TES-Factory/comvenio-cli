// An operation can reach an environment before the service that answers it. FastAPI then answers 404 "Not Found" (no such
// path) or 405 "Method Not Allowed" (the path has other methods). Read as an unknown object that would send the person
// looking for a wrong id; it is named instead. A service's own 404 has another text and stays as it is.
import { createConnectorError, isConnectorError, type RequestContext } from "@comvenio/connector-contracts";

export const unknownFunction = (context: RequestContext): Error => createConnectorError({
  code: "VALIDATION_FAILED", message: "Comvenio kennt diese Funktion an dieser Stelle noch nicht.", request_id: context.request_id,
  retryable: false, detail: "event_function_unknown_service",
});

/**
 * The one 404 of the event-service for every write that names the expected club (event-write-club-guard v1 § 2.3): the
 * texts of its routes ("point not found", …) reach the caller on reads only. What a write's 404 means follows from what
 * was read before it.
 */
export const GUARDED_NOT_FOUND = "Not found";

/** The refusal hook of a route (handlers.ts RouteSpec.refusal): the missing route, or undefined to keep the refusal. */
export function olderServiceRefusal(error: unknown, _input: unknown, context: RequestContext): Error | undefined {
  if (!isConnectorError(error)) return undefined;
  const detail = error.detail ?? "";
  const missing = (error.code === "NOT_FOUND" && detail === "Not Found") || (error.code === "VALIDATION_FAILED" && /^Method Not Allowed$/iu.test(detail));
  return missing ? unknownFunction(context) : undefined;
}
