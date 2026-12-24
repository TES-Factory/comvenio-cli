// The club's Instagram connections (contract fest-social-publishing v1 § 2, event-service routes/connections.py and
// routes/social_oauth.py): list, check, disconnect (cai.club.48.social_connections). Connecting needs the login at
// Instagram in the browser and has no operation. The routes for check and disconnect name only the connection, and the
// service checks only the person's right at the connection's club, which may be another club: the list of the selected
// club is read first and must name the connection.
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

type JsonObject = { [key: string]: JsonValue };

export const SOCIAL_CONNECTIONS = "cai.club.48.social_connections" as const;

const asObject = (value: JsonValue | undefined): JsonObject =>
  value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};
const textOrNull = (value: JsonValue | undefined): JsonValue => (typeof value === "string" ? value : null);
/** Why a connection ended: the service's code word (token_invalid_or_revoked); any other form passes as "other". */
const lockReason = (value: JsonValue | undefined): string | null =>
  typeof value !== "string" || value === "" ? null : /^[a-z][a-z_]{0,63}$/u.test(value) ? value : "other";

export const socialConnectionsPath = (input: JsonObject): string => `/clubs/${encodeURIComponent(String(input.club_id))}/social-connections`;
export const socialConnectionPath = (input: JsonObject, suffix = ""): string => `/connections/${encodeURIComponent(String(input.connection_id))}${suffix}`;

/** One connection field by field: never the account's number at Instagram, never anything of its access. */
function connectionView(value: JsonValue): JsonObject {
  const row = asObject(value);
  return {
    id: row.id ?? null, instagram_username: textOrNull(row.instagram_username), status: typeof row.status === "string" ? row.status : "",
    lock_reason: lockReason(row.lock_reason), environment: textOrNull(row.environment), created_at: textOrNull(row.created_at),
    access_expires_at: textOrNull(row.token_expires_at),
  };
}

/** All connections of the club, also the ended ones; `available`: connecting is switched on at this environment. */
export function socialConnectionsView(value: JsonValue): JsonObject {
  const answer = asObject(value);
  return { available: answer.available === true, connections: (Array.isArray(answer.connections) ? answer.connections : []).map(connectionView) };
}

/** The connection of the selected club; one of another club and an unknown one get the same answer, nothing is sent. */
export async function socialConnectionOfClub(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const list = socialConnectionsView(await client.request<JsonValue>({ method: "GET", service: "event", path: socialConnectionsPath(input), context }));
  const wanted = String(input.connection_id).toLowerCase();
  const row = (list.connections as JsonObject[]).find((item) => typeof item.id === "string" && item.id.toLowerCase() === wanted);
  if (!row) {
    throw createConnectorError({
      code: "NOT_FOUND", message: "Diese Verbindung gibt es in diesem Verein nicht.", request_id: context.request_id, retryable: false,
      detail: "social_connection_not_found",
    });
  }
  return row;
}

export function socialCheckView(value: JsonValue, input: JsonObject): JsonObject {
  const answer = asObject(value);
  return { id: input.connection_id!, connection_ok: answer.connection_ok === true, lock_reason: answer.connection_ok === true ? null : lockReason(answer.reason) };
}

export function socialDisconnectView(value: JsonValue): JsonObject {
  const answer = asObject(value);
  return {
    id: answer.id ?? null, status: typeof answer.status === "string" ? answer.status : "",
    locked_publications: typeof answer.locked_publications === "number" ? answer.locked_publications : 0,
  };
}

/**
 * 502 instagram_unavailable of the check: Instagram did not answer and the service changed nothing. As an outage a
 * write would count as an unknown outcome; this one is known.
 */
export function socialCheckRefusal(error: unknown, _input: JsonObject, context: RequestContext): Error | undefined {
  if (!isConnectorError(error) || error.code !== "UPSTREAM_UNAVAILABLE" || error.detail !== "instagram_unavailable") return undefined;
  return createConnectorError({
    code: "CONFLICT", message: "Instagram war nicht erreichbar.", request_id: context.request_id, retryable: false, detail: "social_instagram_unavailable",
  });
}

/** What disconnecting ends, read from the club's own list before anything is confirmed. */
export async function socialDisconnectPreview(
  input: JsonObject, client: ComvenioApiClient, context: RequestContext,
): Promise<{ subject: string; effects: JsonValue[]; safe_summary: string }> {
  const row = await socialConnectionOfClub(input, client, context);
  const name = typeof row.instagram_username === "string" && row.instagram_username !== "" ? ` @${row.instagram_username}` : "";
  return {
    subject: `Instagram-Verbindung${name}`.slice(0, 500),
    effects: [{ type: "social_connection_disconnect", from: String(row.status).slice(0, 40), to: "inactive" }],
    safe_summary: "Comvenio veröffentlicht über dieses Instagram-Konto danach nichts mehr. Geplante Beiträge werden gesperrt und erscheinen nicht; schon veröffentlichte bleiben bei Instagram stehen. Neu verbinden geht nur im Browser, mit der Anmeldung bei Instagram.",
  };
}
