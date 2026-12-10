import { CONNECTOR_ERROR_CODES, isConnectorError, type ConnectorErrorCode } from "@comvenio/connector-contracts";

const FAILED = "Der Hintergrundauftrag ist fehlgeschlagen.";
const CODE_MARK = " Code: ";
const KNOWN_CODES: ReadonlySet<string> = new Set(CONNECTOR_ERROR_CODES);

/**
 * The failure text BullMQ stores for a job: the fixed sentence, followed by the connector code
 * of the executor's refusal when there is one. The code comes from the fixed enum, so the text
 * still carries no input, file name or upstream answer.
 */
export function jobFailureMessage(code: ConnectorErrorCode | null): string {
  return code ? `${FAILED}${CODE_MARK}${code}` : FAILED;
}

/** The connector code in a stored failure text, or null for any other text. */
export function jobFailureCode(failedReason: string | null | undefined): ConnectorErrorCode | null {
  if (typeof failedReason !== "string" || !failedReason.startsWith(`${FAILED}${CODE_MARK}`)) return null;
  const code = failedReason.slice(FAILED.length + CODE_MARK.length);
  return KNOWN_CODES.has(code) ? code as ConnectorErrorCode : null;
}

/** The connector code of an executor's error; only a real connector error from the fixed enum. */
export function executorErrorCode(error: unknown): ConnectorErrorCode | null {
  return isConnectorError(error) && KNOWN_CODES.has(error.code) ? error.code : null;
}
