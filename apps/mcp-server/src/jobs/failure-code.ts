import { CONNECTOR_ERROR_CODES, isConnectorError, type JobErrorCode } from "@comvenio/connector-contracts";

const FAILED = "Der Hintergrundauftrag ist fehlgeschlagen.";
const CODE_MARK = " Code: ";
const KNOWN_CODES: ReadonlySet<string> = new Set([...CONNECTOR_ERROR_CODES, "OUTCOME_UNKNOWN" satisfies JobErrorCode]);

/**
 * An executor sent a write and got no usable answer: a timeout, a broken connection, a server error
 * or an answer that confirms nothing. The service may have stored it, so the job ends as
 * OUTCOME_UNKNOWN and nobody is told to repeat it.
 */
export class JobOutcomeUnknownError extends Error {
  override readonly name = "JobOutcomeUnknownError";
}

/**
 * Sends one write of a job. A refusal of the service (4xx) keeps its own error; every error that
 * leaves open whether the write happened becomes JobOutcomeUnknownError.
 */
export async function sendJobWrite<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (isConnectorError(error) && error.code !== "UPSTREAM_TIMEOUT" && error.code !== "UPSTREAM_UNAVAILABLE") throw error;
    throw new JobOutcomeUnknownError("The service did not confirm the write.");
  }
}

/**
 * The failure text BullMQ stores for a job: the fixed sentence, followed by the connector code
 * of the executor's refusal when there is one. The code comes from the fixed enum, so the text
 * still carries no input, file name or upstream answer.
 */
export function jobFailureMessage(code: JobErrorCode | null): string {
  return code ? `${FAILED}${CODE_MARK}${code}` : FAILED;
}

/** The connector code in a stored failure text, or null for any other text. */
export function jobFailureCode(failedReason: string | null | undefined): JobErrorCode | null {
  if (typeof failedReason !== "string" || !failedReason.startsWith(`${FAILED}${CODE_MARK}`)) return null;
  const code = failedReason.slice(FAILED.length + CODE_MARK.length);
  return KNOWN_CODES.has(code) ? code as JobErrorCode : null;
}

/** The code of an executor's error: an unknown outcome, or a real connector error from the fixed enum. */
export function executorErrorCode(error: unknown): JobErrorCode | null {
  if (error instanceof JobOutcomeUnknownError) return "OUTCOME_UNKNOWN";
  return isConnectorError(error) && KNOWN_CODES.has(error.code) ? error.code : null;
}
