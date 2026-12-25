import {
  createConnectorError,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";
import type {
  ComvenioApiClient,
  ComvenioHttpMethod,
} from "@comvenio/comvenio-client";

// The small helpers every handler file of this tool set shares.

export type JsonObject = { [key: string]: JsonValue };

export function record(value: JsonValue): JsonObject {
  if (value === null || Array.isArray(value) || typeof value !== "object") {
    throw new Error("Die validierte Adaptereingabe ist kein Objekt.");
  }
  return value;
}

export function nested(value: JsonValue, key: string): JsonObject {
  const candidate = record(value)[key];
  if (candidate === null || Array.isArray(candidate) || typeof candidate !== "object") {
    throw new Error(`Die validierte Adaptereingabe enthält kein Objekt ${key}.`);
  }
  return candidate;
}

export function string(value: JsonValue, key: string): string {
  const candidate = record(value)[key];
  if (typeof candidate !== "string") throw new Error(`Die validierte Adaptereingabe enthält kein ${key}.`);
  return candidate;
}

export function without(source: JsonObject, keys: readonly string[]): JsonObject {
  return Object.fromEntries(Object.entries(source).filter(([key]) => !keys.includes(key)));
}

/**
 * Only the named fields, and only with a scalar value (string, number, boolean, null): a field
 * that unexpectedly holds an object or array is dropped whole, so nothing nested reaches the
 * caller or the stored record of the write, which is kept before the output schema is checked.
 */
export function scalarFields(source: JsonObject, keys: readonly string[]): JsonObject {
  const picked: JsonObject = {};
  for (const key of keys) {
    const value = source[key];
    if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") picked[key] = value;
  }
  return picked;
}

export async function request(
  client: ComvenioApiClient,
  context: RequestContext,
  method: ComvenioHttpMethod,
  service: string,
  path: string,
  options: { query?: Record<string, string>; body?: JsonValue; timeout_ms?: number } = {},
): Promise<JsonValue> {
  return client.request({ method, service, path, context, ...options });
}

/**
 * Reads an object of the club-service or message-service by id and refuses it unless it belongs
 * to the club of the sign-in (contract cli-organigramm-messenger v1 § 3): the services check only
 * membership in the object's own club, which a person in two clubs also has.
 */
export async function ownClubObject(
  client: ComvenioApiClient,
  context: RequestContext,
  service: string,
  path: string,
  clubId: string,
): Promise<JsonObject> {
  const value = await request(client, context, "GET", service, path);
  const item = value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
  if (item.club_id !== clubId) {
    throw createConnectorError({
      code: "TENANT_MISMATCH",
      message: "Das Objekt gehört nicht zum Verein der Anmeldung.",
      request_id: context.request_id,
      retryable: false,
    });
  }
  return item;
}

/** A title as one line without quotation marks and without marks that turn the reading direction, so the sentence keeps its reviewed form. */
export function cleanTitle(value: string): string {
  return value.replace(/\p{Bidi_Control}/gu, "").replace(/[„“”"\s\p{Cc}]+/gu, " ").trim().slice(0, 120).trim();
}
