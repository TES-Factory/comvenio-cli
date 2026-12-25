import type { LiveRefusal } from "./tournament-live.ts";
export * from "./tournament-live.ts";
import type { VisibilityRefusal } from "./tournament-visibility.ts";
export * from "./tournament-visibility.ts";

export type UUID = string;
export type IanaTimeZone = string;
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type ClientSurface = "cli" | "mcp";
export type ProviderId = "openai" | "anthropic";
export type McpClientKind = "chatgpt" | "codex" | "claude" | "unknown";

export const CONNECTOR_RELEASE_SCOPE_VALUES = [
  "personal_productivity_v1",
  "club_agent_bridge_v1",
  "full_connector_v1",
] as const;

export type ConnectorReleaseScope =
  (typeof CONNECTOR_RELEASE_SCOPE_VALUES)[number];

export function parseConnectorReleaseScope(
  value: string | undefined,
  fallback: ConnectorReleaseScope = "personal_productivity_v1",
): ConnectorReleaseScope {
  const candidate = value ?? fallback;
  if ((CONNECTOR_RELEASE_SCOPE_VALUES as readonly string[]).includes(candidate)) {
    return candidate as ConnectorReleaseScope;
  }
  throw new Error(
    "MCP_RELEASE_SCOPE muss personal_productivity_v1, "
    + "club_agent_bridge_v1 oder full_connector_v1 sein.",
  );
}

export const OAUTH_SCOPE_VALUES = [
  "public.read",
  "club.read",
  "club.write",
  "member.read.basic",
  "member.read.details",
  "member.write",
  "team.read",
  "team.write",
  "role.read.self",
  "role.write",
  "event.read",
  "event.write",
  "booking.read",
  "object.read",
  "content.write",
  "content.read",
  "booking.write",
  "object.write",
  "task.read",
  "task.write",
  "supply.read",
  "supply.write",
  "meeting.read",
  "meeting.write",
  "sponsor.read",
  "sponsor.write",
  "finance.read",
  "finance.write",
  "admin.write",
  "files.read",
  "files.write",
  "files.export",
  "files.import",
  "connector.grants",
] as const;

export type OAuthScope = (typeof OAUTH_SCOPE_VALUES)[number];

/**
 * Scopes a machine grant (OAuth client credentials per club) never carries
 * (D-GTA-07): roles, admin changes, connector grants and member details stay
 * with people. The auth-service rejects them when a grant is created; the CLI
 * and the MCP gateway reject a machine token that carries one anyway.
 */
export const MACHINE_GRANT_BLOCKED_SCOPES = [
  "admin.write",
  "role.write",
  "connector.grants",
  "member.read.details",
] as const satisfies readonly OAuthScope[];

/**
 * The only blocked scopes a machine grant may carry, and only as the founder grant of a DEV test
 * club (contract dev-personas-own-club v1.1 § 2): the auth-service checks the grant on every token
 * and marks the introspection with `persona_founder_club_id`; the gateway accepts them only with
 * that mark and only in the development environment.
 */
export const FOUNDER_PERSONA_SCOPES = ["admin.write", "role.write"] as const satisfies readonly OAuthScope[];

export function isFounderPersonaScope(scope: string): scope is OAuthScope {
  return (FOUNDER_PERSONA_SCOPES as readonly string[]).includes(scope);
}

export function isMachineGrantScope(scope: string): scope is OAuthScope {
  return (OAUTH_SCOPE_VALUES as readonly string[]).includes(scope)
    && !(MACHINE_GRANT_BLOCKED_SCOPES as readonly string[]).includes(scope);
}

export interface RequestContext {
  request_id: UUID;
  surface: ClientSurface;
  provider: ProviderId | null;
  subject_id: UUID | null;
  oauth_grant_id: UUID | null;
  club_id: UUID | null;
  department_id: UUID | null;
  scopes: OAuthScope[];
  capability_version: string | null;
  locale: "de-DE";
  timezone: IanaTimeZone;
}

export interface TextContent {
  type: "text";
  text: string;
}

/**
 * Ein Bild in der Tool-Antwort.
 *
 * Bis zum 2026-08-29 konnte eine Antwort nur Text tragen, und das war eine
 * echte Grenze, keine Auslassung: Ein Modell, das eine Homepage baut, kann
 * ihre Vorschau nicht oeffnen — die URL hilft dem Menschen, nicht ihm. Ohne
 * Bild baut es blind.
 *
 * Feldnamen nach MCP (`type`/`data`/`mimeType`), nicht nach unserer
 * Schreibweise: Der Block geht unveraendert an den Client.
 */
export interface ImageContent {
  type: "image";
  /** Base64, ohne data:-Praefix. */
  data: string;
  mimeType: string;
}

export type ResultContent = TextContent | ImageContent;

export interface ProviderNeutralResult<T extends JsonValue> {
  content: ResultContent[];
  structuredContent: T;
  _meta: {
    request_id: UUID;
    capability_version?: string;
    widget_resource_uri?: string;
  };
  isError?: boolean;
}

export const CONNECTOR_ERROR_CODES = [
  "CONFIG_INVALID",
  "AUTH_REQUIRED",
  "AUTH_TEMPORARILY_UNAVAILABLE",
  "SCOPE_REQUIRED",
  "CLUB_SELECTION_REQUIRED",
  "PERMISSION_DENIED",
  "TENANT_MISMATCH",
  "COMMUNITY_NOT_IN_CLUB",
  "VALIDATION_FAILED",
  "CONFIRMATION_REQUIRED",
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_MISMATCH",
  "CONFLICT",
  "RATE_LIMITED",
  "UPSTREAM_TIMEOUT",
  "UPSTREAM_UNAVAILABLE",
  "NOT_FOUND",
] as const;

export type ConnectorErrorCode = (typeof CONNECTOR_ERROR_CODES)[number];

export interface ConnectorError {
  live_refusal?: LiveRefusal;
  visibility_refusal?: VisibilityRefusal;
  code: ConnectorErrorCode;
  message: string;
  request_id: UUID;
  retryable: boolean;
  retry_after_seconds?: number;
  required_scope?: OAuthScope;
  /** All missing scopes when more than one is needed; wins over required_scope. */
  required_scopes?: OAuthScope[];
  /**
   * The service's own reason, one cleaned line (`automation_changed (live_version: 4)`).
   * Shown to the customer only for CONFLICT and VALIDATION_FAILED (automatisierungen-07 DC-3).
   */
  detail?: string;
  /**
   * Set only by the client, for a refusal whose contract promises that the service wrote
   * nothing (finance-service 503 recording_clock_behind, steuerprofil v2.9 § 7). The sentence
   * "nothing was written" of such a reason needs this mark: a service cannot set it by its text
   * (Gegenlesen c61ed429).
   */
  nothing_written?: true;
}

const INVALID_REQUEST_ID = "00000000-0000-0000-0000-000000000000";
const CONNECTOR_ERRORS = new WeakSet<Error>();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CLIENT_SURFACES = new Set<ClientSurface>(["cli", "mcp"]);
const PROVIDERS = new Set<ProviderId>(["openai", "anthropic"]);
const OAUTH_SCOPES = new Set<OAuthScope>(OAUTH_SCOPE_VALUES);

function invalidContext(requestId: string, message: string): Error & ConnectorError {
  return createConnectorError({
    code: "CONFIG_INVALID",
    message,
    request_id: requestId,
    retryable: false,
  });
}

function normalizeNullableUuid(
  value: string | null,
  field: string,
  requestId: string,
): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !UUID_PATTERN.test(value.trim())) {
    throw invalidContext(requestId, `${field} ist ungültig.`);
  }
  return value.trim();
}

// Zones that Intl accepted once. The answer depends only on the string and the
// runtime's time zone data, so it holds for the life of the process. Building a
// DateTimeFormat costs ~0.1 ms, and the visibility check normalizes the context
// once per tool and operation: several hundred times per connector request.
// Only accepted zones are kept, and only a few: callers cannot grow the set.
const KNOWN_TIME_ZONES = new Set<string>();
const KNOWN_TIME_ZONES_LIMIT = 32;

function isIanaTimeZone(value: string): boolean {
  if (KNOWN_TIME_ZONES.has(value)) return true;
  try {
    new Intl.DateTimeFormat("de-DE", { timeZone: value }).format(0);
  } catch {
    return false;
  }
  if (KNOWN_TIME_ZONES.size < KNOWN_TIME_ZONES_LIMIT) KNOWN_TIME_ZONES.add(value);
  return true;
}

export function createConnectorError(input: ConnectorError): Error & ConnectorError {
  const error = new Error(input.message) as Error & ConnectorError;
  error.name = "ConnectorError";
  error.code = input.code;
  error.request_id = input.request_id;
  error.retryable = input.retryable;
  if (input.live_refusal) error.live_refusal = input.live_refusal;
  if (input.visibility_refusal) error.visibility_refusal = input.visibility_refusal;
  if (input.retry_after_seconds !== undefined) {
    error.retry_after_seconds = input.retry_after_seconds;
  }
  if (input.required_scope !== undefined) {
    error.required_scope = input.required_scope;
  }
  if (input.required_scopes !== undefined) {
    error.required_scopes = [...input.required_scopes];
  }
  if (input.detail !== undefined) {
    error.detail = input.detail;
  }
  if (input.nothing_written === true) {
    error.nothing_written = true;
  }
  CONNECTOR_ERRORS.add(error);
  return error;
}

export function isConnectorError(value: unknown): value is Error & ConnectorError {
  return value instanceof Error && CONNECTOR_ERRORS.has(value);
}

export function normalizeRequestContext(context: RequestContext): RequestContext {
  const requestId = typeof context.request_id === "string" ? context.request_id.trim() : "";
  if (!UUID_PATTERN.test(requestId)) {
    throw invalidContext(INVALID_REQUEST_ID, "Die Request-ID ist ungültig.");
  }
  if (!CLIENT_SURFACES.has(context.surface)) {
    throw invalidContext(requestId, "Die Client-Oberfläche ist ungültig.");
  }
  if (context.provider !== null && !PROVIDERS.has(context.provider)) {
    throw invalidContext(requestId, "Der KI-Provider ist ungültig.");
  }
  if (context.locale !== "de-DE") {
    throw invalidContext(requestId, "Die Locale ist ungültig.");
  }
  if (typeof context.timezone !== "string" || !isIanaTimeZone(context.timezone.trim())) {
    throw invalidContext(requestId, "Die Zeitzone ist ungültig.");
  }
  if (!Array.isArray(context.scopes) || !context.scopes.every((scope) => OAUTH_SCOPES.has(scope))) {
    throw invalidContext(requestId, "Der OAuth-Scope-Kontext ist ungültig.");
  }
  if (context.surface === "cli" && context.provider !== null) {
    throw invalidContext(requestId, "Ein CLI-Kontext darf keinen KI-Provider setzen.");
  }
  if (context.surface === "mcp" && context.oauth_grant_id !== null && context.provider === null) {
    throw invalidContext(requestId, "Ein authentifizierter MCP-Kontext benötigt den geprüften KI-Provider.");
  }
  if (context.capability_version !== null
    && (typeof context.capability_version !== "string" || !context.capability_version.trim())) {
    throw invalidContext(requestId, "Die Capability-Version ist ungültig.");
  }

  return {
    ...context,
    request_id: requestId,
    subject_id: normalizeNullableUuid(context.subject_id, "Die Subject-ID", requestId),
    oauth_grant_id: normalizeNullableUuid(context.oauth_grant_id, "Die OAuth-Grant-ID", requestId),
    club_id: normalizeNullableUuid(context.club_id, "Die Club-ID", requestId),
    department_id: normalizeNullableUuid(context.department_id, "Die Abteilungs-ID", requestId),
    scopes: [...new Set(context.scopes)].sort(),
    capability_version: context.capability_version?.trim() ?? null,
    timezone: context.timezone.trim(),
  };
}

export function createProviderNeutralResult<T extends JsonValue>(
  context: RequestContext,
  structuredContent: T,
  content: ResultContent[] = [],
): ProviderNeutralResult<T> {
  const normalized = normalizeRequestContext(context);
  return {
    content,
    structuredContent,
    _meta: {
      request_id: normalized.request_id,
      ...(normalized.capability_version
        ? { capability_version: normalized.capability_version }
        : {}),
    },
  };
}

export * from "./safety/index.ts";
export * from "./jobs/index.ts";
export * from "./uploads/index.ts";
export * from "./widgets/index.ts";
export * from "./public-errors.ts";
export * from "./person-confirmation.ts";
export * from "./planning-warnings.ts";
export * from "./area-color-palette.ts";
export * from "./event-copy.ts";
