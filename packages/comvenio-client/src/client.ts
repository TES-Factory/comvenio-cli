import {
  createConnectorError,
  isConnectorError,
  normalizeRequestContext,
  publicLiveRefusal,
  publicVisibilityRefusal, type VisibilityRefusal,
  type LiveRefusal,
  OAUTH_SCOPE_VALUES,
  type ConnectorErrorCode,
  type OAuthScope,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";

export type ComvenioHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ComvenioApiRequest {
  method: ComvenioHttpMethod;
  service: string;
  path: string;
  context: RequestContext;
  query?: Record<string, string | string[]>;
  body?: JsonValue;
  /**
   * Multipart body for a file route (the club font upload of
   * homepage-generator 18). POST only and never together with `body`; fetch
   * sets the boundary header itself.
   */
  form?: FormData;
  /**
   * The upload ticket of the message-service for a guest-feed image (guest-feed-approval v1 § 2),
   * sent as `X-Guest-Upload-Ticket`. Only together with `form`; `request` only.
   */
  guest_upload_ticket?: string;
  /** Longer budget for synchronous LLM turns; capped at MAX_REQUEST_TIMEOUT_MS. */
  timeout_ms?: number;
  /**
   * "manual" follows no redirect: a 3xx comes back as an error instead of a second request
   * (a 307 would repeat a sent PUT, a 303 would turn its answer into a GET). For writes
   * whose idempotency key must keep a sent request (steuerprofil v1 § 7, set). Both
   * `request` and `requestBytes` honour it.
   */
  redirect?: "manual";
  /**
   * The mark of a conditional write, sent as `If-Match` exactly as read (steuerprofil v2
   * § 3.4/3.7). `request` only; the caller never sends `*`.
   */
  if_match?: string;
  /**
   * Sends `If-None-Match: *`: the write may only create, never replace (festival profile,
   * event-festival-public-sections v1 § 9.1). `request` only.
   */
  create_only?: true;
  /**
   * Sent as `Idempotency-Key` (finance-opening-correction v1 § 2): the service answers a repeat
   * with the same key and content with its first answer. `request` only.
   */
  idempotency_key?: string;
  /**
   * Receives the `ETag` header of every answer of `request`, refusals included (a 404 of a
   * year without profile carries the mark of its first write), null when there is none.
   */
  on_etag?: (etag: string | null) => void;
  /**
   * Receives the header `X-Parade-Carryover-Lost` of every answer of `request` (event-festival-public-sections
   * v3 § 1.2: the positions of the parade whose stored flag or persons could not be carried over), null when
   * the service sends none.
   */
  on_carryover_lost?: (positions: string | null) => void;
  /**
   * Learns from every answer of `request`, refusals included, whether the event-service guards
   * writes by X-Expected-Club-Id (answer header `X-Expected-Club-Guard: 1`, contract
   * event-write-club-guard v1 § 1, § 3.2).
   */
  on_club_guard?: (guarded: boolean) => void;
  /**
   * Receives the coded object of a refused answer of `request` (`{"detail": {"code": "…", …}}`)
   * with its status, before the error is thrown; never a success or a plain text. The caller
   * reviews what it uses (409 scope_changed carries the stored scope and the preview,
   * event-festival-catering-supply v1 § 12.14).
   */
  on_error_detail?: (status: number, detail: JsonValue) => void;
  /**
   * A POST that writes nothing (the service's own preview, steuerprofil v2 § 3.6): its success is
   * no written step of the running call, so a later refusal still frees the idempotency key.
   */
  writes_nothing?: true;
}

export interface ComvenioApiBinary {
  content_type: string;
  bytes: Uint8Array;
}

export interface ComvenioApiClient {
  readonly timeout_ms: 15000;
  request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T>;
  /**
   * The same request for an answer that is not JSON (the GoBD audit export
   * ZIP). Optional so the many client fakes in the tests stay valid; a caller
   * that needs it checks for it.
   */
  requestBytes?(request: ComvenioApiRequest): Promise<ComvenioApiBinary>;
}

export interface ClientTelemetryEvent {
  request_id: string;
  surface: RequestContext["surface"];
  provider: RequestContext["provider"];
  method: ComvenioHttpMethod;
  service: string;
  attempt: number;
  duration_ms: number;
  outcome: "retry" | "success" | "error";
  status?: number;
  error_code?: ConnectorErrorCode;
}

export interface ComvenioApiClientConfig {
  gatewayBaseUrl: string;
  accessToken?:
    | string
    | null
    | ((context: RequestContext) => string | null | Promise<string | null>);
  telemetry?: (event: ClientTelemetryEvent) => void;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface ComvenioApiClientDependencies {
  fetch?: FetchLike;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
}

const REQUEST_TIMEOUT_MS = 15000 as const;
const MAX_REQUEST_TIMEOUT_MS = 120_000;
const MAX_ATTEMPTS = 3;
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const SERVICE_PATTERN = /^[a-z][a-z0-9-]*$/;
const HTTP_METHODS = new Set<ComvenioHttpMethod>(["GET", "POST", "PUT", "PATCH", "DELETE"]);

function configError(requestId: string, message: string): Error {
  return createConnectorError({
    code: "CONFIG_INVALID",
    message,
    request_id: requestId,
    retryable: false,
  });
}

function normalizeGatewayBaseUrl(value: string, requestId: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw configError(requestId, "Die Comvenio-Basis-URL ist ungültig.");
  }
  if (!(["https:", "http:"] as string[]).includes(url.protocol)) {
    throw configError(requestId, "Die Comvenio-Basis-URL muss HTTP oder HTTPS verwenden.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw configError(requestId, "Die Comvenio-Basis-URL enthält unzulässige Bestandteile.");
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

function validateRequestTarget(request: ComvenioApiRequest): void {
  if (!HTTP_METHODS.has(request.method)) {
    throw configError(request.context.request_id, "Die HTTP-Methode ist ungültig.");
  }
  if (!SERVICE_PATTERN.test(request.service)) {
    throw configError(request.context.request_id, "Der Comvenio-Service ist ungültig.");
  }
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(request.path);
  } catch {
    throw configError(request.context.request_id, "Der Comvenio-Pfad ist ungültig.");
  }
  if (!request.path.startsWith("/")
    || decodedPath.includes("..")
    || /^\/\/+/u.test(request.path)
    || /[?#\\]/u.test(request.path)) {
    throw configError(request.context.request_id, "Der Comvenio-Pfad ist ungültig.");
  }
  if (request.body !== undefined && !isJsonValue(request.body)) {
    throw configError(request.context.request_id, "Der Request-Body ist ungültig.");
  }
  if (request.form !== undefined && (request.body !== undefined || request.method !== "POST"
    || !(request.form instanceof FormData))) {
    throw configError(request.context.request_id, "Ein Formular-Body ist nur allein und nur bei POST zulässig.");
  }
  if (request.guest_upload_ticket !== undefined && (request.form === undefined
    || !/^[A-Za-z0-9._~+/=-]{1,4096}$/u.test(request.guest_upload_ticket))) {
    throw configError(request.context.request_id, "Ein Upload-Ticket gehört nur zu einem Formular-Body.");
  }
}

function buildUrl(base: string, request: ComvenioApiRequest): string {
  const url = new URL(`${base}/${request.service}${request.path}`);
  for (const key of Object.keys(request.query ?? {}).sort()) {
    const rawValue = request.query?.[key];
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    for (const value of values) {
      if (value !== undefined) url.searchParams.append(key, value);
    }
  }
  return url.toString();
}

function isJsonValue(value: unknown, seen = new WeakSet<object>()): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  const valid = Array.isArray(value)
    ? value.every((entry) => isJsonValue(entry, seen))
    : (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
      && Object.values(value as Record<string, unknown>)
        .every((entry) => isJsonValue(entry, seen));
  seen.delete(value);
  return valid;
}

/**
 * The service's own reason for a refusal — `detail` of a FastAPI error, cut
 * to one line. Without it a code like `opening_mismatch` or `cash_negative`,
 * which names the way forward, never reached the person (finance CLI,
 * 2026-09-23). A validation error (a list) gives its first message.
 */
interface UpstreamBody {
  live_refusal?: LiveRefusal;
  visibility_refusal?: VisibilityRefusal;
  detail: string | null;
  /** Set when the service rejected the token for a missing OAuth scope. */
  required_scope: OAuthScope | null;
  /**
   * The service's own code as it sent it: a string detail "<code>" or "<code>: <sentence>", or
   * the `code` of an object detail. Never read from a message beside it (Gegenlesen 5c0dea61).
   */
  code?: string | null;
  /** The parsed detail object when it carries a snake_case code (on_error_detail). */
  coded?: JsonValue;
}

const LEADING_SNAKE_CODE = /^([a-z][a-z0-9_]{2,63})(?::|$)/u;
const SERVICE_ERROR_CODE = /^[A-Z][A-Z0-9_]{2,63}$/u;
const SNAKE_ERROR_CODE = /^[a-z][a-z0-9_]{2,63}$/u;
/**
 * `type` values of a 422 validation list that are a service's own code, not a pydantic word:
 * event-service area colour outside the palette (area-color-palette v1 § 2 Nr. 2), with
 * loc ["body", "color"] or ["body", "areas", <index>, "color"].
 */
const CODED_VALIDATION_TYPES: ReadonlySet<string> = new Set(["farbe_nicht_in_palette"]);
/** Upper bound for an error body that is still parsed (1 MiB of text). */
const MAX_ERROR_BODY_CHARS = 1_048_576;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * Named fields beside a coded `detail` — {"detail": "automation_changed",
 * "live_version": 4} (ai-service, automatisierungen-07 DC-3): the code alone
 * does not say which version is current. Only these fields, only integers or
 * code-like words; anything else stays out of the customer's line.
 */
const DETAIL_EXTRA_FIELDS = [
  "live_version", "limit", "paused_reason", "field",
  // Turnier-Kern v2 (tournament-service app/v2): counts, and words from fixed sets prefixed t2_.
  "round", "open_games", "round_count", "done", "planned", "games_per_match", "wins", "min_points", "max_points",
  "needed", "have", "need", "start_no", "partie_no", "current", "missing", "unknown", "byes", "table_no",
  "t2_reason", "t2_status", "t2_setting", "missing_start_nos",
  // Tennis core (tennis-core v1): set and match numbers, counts, fixed reason words.
  "set_no", "match_no", "expected", "given", "reason", "reported_side",
  // tennis-core v3: the entries a group stage needs at least; v5: the rounds of a schleiferl.
  "minimum", "rounds",
] as const;
const DETAIL_EXTRA_WORD = /^[A-Za-z0-9_.:-]{1,80}$/u;
// A list of start numbers ("3,4,7", at most 20) is the only extra with commas.
const DETAIL_EXTRA_LIST: Partial<Record<(typeof DETAIL_EXTRA_FIELDS)[number], RegExp>> = { missing_start_nos: /^[0-9]{1,4}(?:,[0-9]{1,4}){0,19}$/u };

/**
 * Clubs and teams in a tournament (tournament-service, turnier-vereine v1): lists and a time beside one code, each
 * written as a word of fixed form. Everything else, first of all a name, stays out.
 */
const SHORT_WORD = /^[a-z][a-z_.]{0,39}$/u;
const wordList = (key: string, value: unknown): string[] => {
  const words = Array.isArray(value) ? value.filter((word): word is string => typeof word === "string" && SHORT_WORD.test(word)).slice(0, 8) : [];
  return words.length ? [`${key}: ${words.join(",")}`] : [];
};
const CLUB_REFUSAL_EXTRAS: Readonly<Record<string, (body: Record<string, unknown>) => string[]>> = {
  call_incomplete: (body) => wordList("missing_fields", body.missing),
  host_contact_incomplete: (body) => wordList("missing_fields", body.missing),
  club_status_invalid: (body) => wordList("allowed", body.allowed),
  remind_too_early: (body) => {
    const at = typeof body.can_remind_at === "string" ? Date.parse(body.can_remind_at) : Number.NaN;
    return Number.isFinite(at) ? [`can_remind_at: ${new Date(at).toISOString()}`] : [];
  },
  // The invitations a typed name may mean; the caller names one of them or says that it is another club.
  club_name_in_use: (body) => {
    const ids = (Array.isArray(body.invitations) ? body.invitations : []).flatMap((entry: unknown) => {
      const id = entry !== null && typeof entry === "object" ? (entry as { invitation_id?: unknown }).invitation_id : null;
      return typeof id === "string" && UUID_PATTERN.test(id) ? [id] : [];
    });
    return ids.length ? [`invitations: ${ids.slice(0, 5).join(",")}`] : [];
  },
  // "clubs[3].name": the place in the caller's own list.
  registration_invalid: (body) => {
    const place = typeof body.t2_reason === "string" ? /^(clubs|roster)\[([0-9]{1,3})\](?:\.([a-z_]{1,40}))?$/u.exec(body.t2_reason) : null;
    return place ? [`place: ${place[1]}.${place[2]}${place[3] ? `.${place[3]}` : ""}`] : [];
  },
};

/**
 * Why the tournament-service deleted nothing (turnier-platzbuchung v1 § 4, v1.1): the code, the number of the match and
 * how many bookings are cancelled already. Its `message` and the `reason` of the object-service are texts and stay out.
 */
const BOOKING_REFUSALS: ReadonlySet<string> = new Set(["booking_not_allowed", "booking_not_cancelled", "booking_changed", "tournament_finished"]);
function bookingExtras(detail: Record<string, unknown>): string {
  const parts = ["match_number", "bookings_cancelled"].flatMap((key) => {
    const n = detail[key];
    return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? [`${key}: ${n}`] : [];
  });
  return parts.length ? ` (${parts.join(", ")})` : "";
}

/** The line of a refusal the tournament-service sends inside a 200 (`errors` of a dry run), like that of a refused request. */
export function tournamentRefusalLine(body: Record<string, unknown>): string {
  const code = typeof body.detail === "string" && SNAKE_ERROR_CODE.test(body.detail) ? body.detail : "registration_invalid";
  return `${code}${detailExtras(body, true)}`;
}

function detailExtras(body: Record<string, unknown>, tournament = false): string {
  const parts: string[] = [];
  if (tournament && typeof body.detail === "string" && Object.hasOwn(CLUB_REFUSAL_EXTRAS, body.detail)) {
    parts.push(...CLUB_REFUSAL_EXTRAS[body.detail]!(body));
  }
  if (tournament) {
    for (const key of ["version", "editions", "tracks", "history", "active_editions", "count", "year", "games", "free", "current_version", "result_version", "seq"]) {
      const n = body[key];
      if (typeof n === "number" && Number.isSafeInteger(n) && n >= 0) parts.push(`${key}: ${n}`);
    }
  }
  for (const key of DETAIL_EXTRA_FIELDS) {
    const value = body[key];
    if (typeof value === "number" && Number.isSafeInteger(value)) parts.push(`${key}: ${value}`);
    else if (typeof value === "string" && (DETAIL_EXTRA_LIST[key] ?? DETAIL_EXTRA_WORD).test(value)) parts.push(`${key}: ${value}`);
  }
  return parts.length ? ` (${parts.join(", ")})` : "";
}

/** " (overlap: p1, no_place, more: 3)" or " (current_version: 2)": fixed words, ids and numbers, never a text; more than six rules are counted. */
function layoutExtras(detail: Record<string, unknown>): string {
  const rules = (Array.isArray(detail.errors) ? detail.errors : []).flatMap((entry: unknown) => {
    const { rule, item_id } = (entry ?? {}) as { rule?: unknown; item_id?: unknown };
    if (typeof rule !== "string" || !/^[a-z0-9_]{1,24}$/u.test(rule)) return [];
    return [typeof item_id === "string" && /^[A-Za-z0-9_-]{1,16}$/u.test(item_id) ? `${rule}: ${item_id}` : rule];
  });
  const parts = [...rules.slice(0, 6), ...(rules.length > 6 ? [`more: ${rules.length - 6}`] : [])];
  if (Number.isInteger(detail.current_version)) parts.push(`current_version: ${detail.current_version}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

async function upstreamBody(response: Response, liveMatch = false, tournament = false, tournamentService = false): Promise<UpstreamBody> {
  try {
    // Parse the whole body, bounded: cutting it before JSON.parse broke a valid
    // answer whose rows carry page content (409 tab_changed with live widgets,
    // review bde7ebdf). Only the extracted line below is shortened.
    const text = await response.text();
    if (text.length > MAX_ERROR_BODY_CHARS) return { detail: null, required_scope: null };
    const parsed: unknown = JSON.parse(text);
    const body = parsed !== null && typeof parsed === "object" ? parsed as { detail?: unknown; required_scope?: unknown; code?: unknown } : {};
    // A coded body without detail — {"code": "empfaenger_geaendert", "adressiert": 32, …} (event-service festival
    // routes, festival-announcement v1.1 § 10) — is read like a coded detail object: the code and its plain
    // extras, never free text beside it. Only a snake_case code; anything else stays without a reason.
    const topCoded = body.detail === undefined && !Array.isArray(parsed) && typeof body.code === "string" && SNAKE_ERROR_CODE.test(body.code);
    const detail = topCoded ? parsed : body.detail;
    // A service answers a token without the needed scope with
    // {"detail": "insufficient_scope", "required_scope": "<scope>"}.
    const requiredScope = detail === "insufficient_scope"
      && (OAUTH_SCOPE_VALUES as readonly unknown[]).includes(body.required_scope)
      ? body.required_scope as OAuthScope
      : null;
    let line: string | null = null;
    const ownCode = typeof detail === "string"
      ? LEADING_SNAKE_CODE.exec(detail)?.[1] ?? null
      : detail !== null && typeof detail === "object" && !Array.isArray(detail)
        && typeof (detail as { code?: unknown }).code === "string"
        ? (detail as { code: string }).code
        : null;
    let coded: JsonValue | undefined;
    if (typeof detail === "string") {
      line = SNAKE_ERROR_CODE.test(detail) ? `${detail}${detailExtras(body as Record<string, unknown>, tournament)}` : detail;
    }
    else if (Array.isArray(detail) && detail.length > 0) {
      const first = detail[0] as { msg?: unknown; loc?: unknown; type?: unknown };
      const where = Array.isArray(first.loc) ? first.loc.filter((part) => part !== "body").join(".") : "";
      // A validation entry whose type is a reviewed code of the service names the code alone,
      // never the message beside it (it may quote the refused value).
      if (typeof first.type === "string" && CODED_VALIDATION_TYPES.has(first.type)) {
        return { detail: first.type, required_scope: requiredScope, code: first.type };
      }
      line = typeof first.msg === "string" ? (where ? `${where}: ${first.msg}` : first.msg) : null;
    } else if (detail !== null && typeof detail === "object") {
      // {"code": "TAB_VERSION_CONFLICT", "message": "…", "tabs": [{"tab_id": …}]}
      // (club-service community page): the code names the way forward, the
      // tabs say which pages changed (community-hub 14 DC-3, TC-05). Only a
      // coded error is shown, and only tab ids that are ids; any other object
      // keeps the generic message as before.
      // A snake_case code in an object — {"code": "tab_changed", "changed": […]}
      // (club_home_publish.py, community-hub 15 DC-3) — is shown like a coded
      // string detail: the code and its plain extras, never the nested rows and
      // never a message beside it (review bde7ebdf: free text is not reviewed).
      const entry = detail as { code?: unknown; message?: unknown; tabs?: unknown };
      if (typeof entry.code === "string" && SNAKE_ERROR_CODE.test(entry.code)) {
        line = tournamentService && BOOKING_REFUSALS.has(entry.code)
          ? `${entry.code}${bookingExtras(entry as Record<string, unknown>)}`
          : `${entry.code}${detailExtras(entry as Record<string, unknown>)}`;
        if (isJsonValue(detail)) coded = detail;
      } else if (typeof entry.code === "string" && SERVICE_ERROR_CODE.test(entry.code)) {
        const text = typeof entry.message === "string" ? entry.message : entry.code;
        const code = text.includes(entry.code) ? "" : `${entry.code}: `;
        const tabs = Array.isArray(entry.tabs)
          ? entry.tabs.flatMap((tab) => {
            const id = tab !== null && typeof tab === "object" ? (tab as { tab_id?: unknown }).tab_id : null;
            return typeof id === "string" && UUID_PATTERN.test(id) ? [id] : [];
          }).slice(0, 10)
          : [];
        line = `${code}${text}${tabs.length ? ` (Tabs: ${tabs.join(", ")})` : ""}`;
        // member-service (turnier-vereine v1 § 6): why this person may not report a team; one fixed word.
        // object-service (objekt-anlage v1 § 2.3, § 2.5): the rules a plan breaks, each with the caller's own element.
        if (entry.code === "LAYOUT_INVALID" || entry.code === "LAYOUT_VERSION_CONFLICT") line = `${entry.code}${layoutExtras(detail as Record<string, unknown>)}`;
        if (entry.code === "NO_TEAM_REPORT_RIGHT") line = (entry as { reason?: unknown }).reason === "age_key_missing" ? `${entry.code} (reason: age_key_missing)` : entry.code;
      } else if (entry.code === undefined && typeof (entry as { error?: unknown }).error === "string"
        && SNAKE_ERROR_CODE.test((entry as { error: string }).error)) {
        // {"error": "space_taken"} (club-service studio-data-share, club-data-read v1 § 4.4): the
        // bare code only, never anything beside it.
        line = (entry as { error: string }).error;
      }
    }
    if (!line) return { detail: null, required_scope: requiredScope, code: ownCode };
    // Control characters (terminal escapes) never reach a terminal or an assistant.
    const clean = line.replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim();
    return {
      detail: clean.length > 300 ? `${clean.slice(0, 297)}...` : clean,
      required_scope: requiredScope,
      code: ownCode,
      ...(tournament ? { visibility_refusal: publicVisibilityRefusal(response.status, parsed) } : {}),
      ...(liveMatch ? { live_refusal: publicLiveRefusal(response.status, parsed) } : {}),
      ...(coded !== undefined ? { coded } : {}),
    };
  } catch {
    return { detail: null, required_scope: null };
  }
}

/** finance-service 503 codes that refuse before any write (steuerprofil v2.9 § 7, finanz-fluss v1.1a § 7). */
const FINANCE_NOTHING_WRITTEN_503: ReadonlySet<string> = new Set(["recording_clock_behind", "switch_evidence_unavailable"]);

/** The routes of turnier-vereine v1 in the tournament-service. */
const CLUB_ROUTE = /^\/v2\/(?:club-(?:teams|invitations)|clubs|tournaments\/[^/]+\/(?:clubs|guest))(?:\/|$)/u;

function upstreamError(
  status: number,
  body: UpstreamBody,
  service: ComvenioApiRequest["service"],
  path = "",
): { code: ConnectorErrorCode; retryable: boolean; required_scope?: OAuthScope; detail?: string; nothing_written?: true } {
  if (status === 403 && body.required_scope) {
    return { code: "SCOPE_REQUIRED", retryable: false, required_scope: body.required_scope };
  }
  // finance-service 503 recording_clock_behind (steuerprofil v2.9 § 6, § 7): the service refused
  // before it wrote anything, because its clock does not lie after a recording the write builds
  // on. A definite answer, not an outage: as UPSTREAM_UNAVAILABLE a write would be OUTCOME_UNKNOWN
  // and keep its idempotency key held, although nothing ran. The caller repeats later. Only the
  // finance contract promises that; the same 503 of another service stays an outage (Gegenlesen
  // 96b423bf, 1). The code is the one the service sent, not a word of a message (Gegenlesen
  // 5c0dea61): an outage that only mentions it stays an outage.
  // finanz-fluss v1.1a § 7 adds 503 switch_evidence_unavailable: the evidence of the switch to the
  // effective payment day could not be completed (mostly a locked finance key), the service
  // refused before approval, close or carry-over wrote anything. Read by its code, like the clock.
  if (status === 503 && service === "finance" && typeof body.code === "string" && FINANCE_NOTHING_WRITTEN_503.has(body.code)) {
    // The reason is the bare code: only this form carries the sentence "nothing was written"
    // (PUBLIC_REASON_SENTENCES), never a message of another service that begins with it
    // (Gegenlesen 5c043fdd).
    return { code: "CONFLICT", retryable: false, detail: body.code, nothing_written: true };
  }
  // event-service page skeleton 503 (event-seite-geruest v1 § 3.1, § 9.5): the write lock is
  // set, or the design check of the club-service could not answer. Both refuse before the
  // service writes anything (app/routes/event_page_scaffold.py checks, then writes), so a
  // write is not an unknown outcome. Only these two codes of the event-service, by code.
  // scaffold_phases_disabled (event-seite-geruest v3 § 2): phase rows are not released yet.
  if (status === 503 && service === "event" && (body.code === "scaffold_writes_disabled" || body.code === "design_check_unavailable" || body.code === "scaffold_phases_disabled")) {
    return { code: "CONFLICT", retryable: false, detail: body.code, nothing_written: true };
  }
  // 413 scaffold_too_large: the body exceeds the skeleton's limits; repeating it unchanged will
  // not help, and nothing was written (§ 2.2).
  if (status === 413 && service === "event" && body.code === "scaffold_too_large") {
    return { code: "VALIDATION_FAILED", retryable: false, detail: "scaffold_too_large" };
  }
  // 3D site plan (event-lageplan-3d v1 § 3): the file check runs before anything is stored, so
  // an unreachable content-service is a refusal with nothing written, and a model over 6 MiB
  // will not pass unchanged.
  if (status === 503 && service === "event" && body.code === "file_check_unavailable") {
    return { code: "CONFLICT", retryable: false, detail: body.code, nothing_written: true };
  }
  // menu-sold-out-staff v1 § 1, § 3.1, MSO-A7: the staff check behind the switch route could not
  // run (task- or member-service down); the supply-service refuses with 503 before it writes. A
  // definite refusal, never an unknown outcome. Only this code of the supply-service.
  // festival-areas v1 § 2.4: the event-service's day route refuses the same way when the entries of
  // the day cannot be counted (task- or supply-service down): the day is never deactivated blindly.
  // The task-service refuses the same way when the event-service cannot confirm a festival day of a
  // task (festival-areas v1 § 3 Nr. 5) or the festival readers of a help offer (shift-confirmation
  // v1.1 § 2: "Fällt die Auskunft aus: 503 pruefung_nicht_moeglich, nichts geschrieben").
  if (status === 503 && (service === "supply" || service === "event" || service === "task") && body.code === "pruefung_nicht_moeglich") {
    return { code: "CONFLICT", retryable: false, detail: body.code, nothing_written: true };
  }
  // shift-confirmation v1 (task-service): the member-service could not be asked whether the target
  // or the caller is an active member; the task-service refuses with 503 before it writes. Only
  // these two codes of the task-service.
  // festival-announcement v1.1 § 3.2: the event-service could not resolve the recipients (task-, member- or
  // role-service down) and refused before it stored anything. Only this code of the event-service.
  // festival-setup v2 § 2.4: 503 festleitung_nicht_pruefbar, the member-service could not confirm the members; the
  // event-service refused before it wrote anything.
  if (status === 503 && service === "event" && (body.code === "empfaenger_nicht_ermittelbar" || body.code === "festleitung_nicht_pruefbar")) {
    return { code: "CONFLICT", retryable: false, detail: body.code, nothing_written: true };
  }
  if (status === 503 && service === "task" && (body.code === "mitglied_nicht_pruefbar" || body.code === "mitglieder_nicht_verfuegbar")) {
    return { code: "CONFLICT", retryable: false, detail: body.code, nothing_written: true };
  }
  // tournament-service: the body did not arrive in time or is too large. It is read before any route begins, so nothing ran.
  if (service === "tournament" && status === 408 && body.code === "request_timeout") return { code: "CONFLICT", retryable: false, nothing_written: true };
  if (service === "tournament" && status === 413 && body.code === "body_too_large") return { code: "VALIDATION_FAILED", retryable: false };
  // turnier-platzbuchung v1 § 4: the object- or role-service did not answer, so the tournament-service deleted nothing.
  // A definite answer, not an outage: a second call goes on with the bookings that are left.
  if (service === "tournament" && status === 502 && body.code === "booking_not_cancelled") return { code: "CONFLICT", retryable: false };
  // tournament-service, clubs and teams (turnier-vereine v1 § 3, § 10): a limit that no wait of a minute lifts, and a
  // service beside it that does not answer. It asks the others before it opens its own change, so both are refusals
  // with nothing written.
  if (service === "tournament" && CLUB_ROUTE.test(path)) {
    if (status === 429 && (body.code === "remind_too_early" || body.code === "mail_limit")) return { code: "CONFLICT", retryable: false };
    if (status === 503 && body.code === "service_unavailable") return { code: "CONFLICT", retryable: false, nothing_written: true };
  }
  if (status === 413 && service === "event" && body.code === "plan_3d_too_large") {
    return { code: "VALIDATION_FAILED", retryable: false, detail: "plan_3d_too_large" };
  }
  // dev-personas-kennwort v2.1 § 2.8, § 2.13 (member-service S7, handed on by the auth-service's DEV
  // persona route): the join stored a hidden row with the member role but could not make it
  // visible. A known state to clean up (leave-club, persona delete), not an outage: as
  // UPSTREAM_UNAVAILABLE a write would be an unknown outcome. Something was written, so no
  // nothing_written mark. Only this code of the auth-service; the route answers 404 outside DEV.
  if (status === 503 && service === "auth" && body.code === "PERSONA_JOIN_UNFINISHED") {
    return { code: "CONFLICT", retryable: false, detail: body.code };
  }
  return errorForStatus(status);
}

async function discardResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Response cleanup must not replace the normalized upstream error.
  }
}

/**
 * Every request to the event-service names the club of its context. A write on an object of
 * another club then ends in 404; a read only learns whether the service checks (answer header
 * X-Expected-Club-Guard). Contract event-write-club-guard v1 § 1, § 3.1.
 */
function setExpectedClub(request: ComvenioApiRequest & { context: RequestContext }, headers: Record<string, string>): void {
  if (request.service === "event" && request.context.club_id) {
    headers["X-Expected-Club-Id"] = request.context.club_id;
  }
}

function errorForStatus(status: number): { code: ConnectorErrorCode; retryable: boolean } {
  if (status === 401) return { code: "AUTH_REQUIRED", retryable: false };
  if (status === 403) return { code: "PERMISSION_DENIED", retryable: false };
  if (status === 404) return { code: "NOT_FOUND", retryable: false };
  if (status === 409) return { code: "CONFLICT", retryable: false };
  // finance-service 423 finance_locked (Datenhoheit Stufe 2, R-09): the club's
  // finance data are locked for this user — a state to resolve, not an outage.
  if (status === 423) return { code: "CONFLICT", retryable: false };
  // 410 Gone (e.g. an expired or revoked tournament invitation): a state, not an outage.
  if (status === 410) return { code: "CONFLICT", retryable: false };
  // 412 stale If-Match / 428 missing If-Match (festival parade and profile, tax profile): the
  // caller's state to resolve, not an outage (simulation 2026-12-07).
  if (status === 412) return { code: "CONFLICT", retryable: false };
  if (status === 428) return { code: "VALIDATION_FAILED", retryable: false };
  if (status === 429) return { code: "RATE_LIMITED", retryable: true };
  if (status === 400 || status === 422) return { code: "VALIDATION_FAILED", retryable: false };
  // 405 (method) and 415 (media type) refuse the request as sent: nothing ran, and repeating it
  // unchanged will not help. Counted as an outage, a write kept its key as an unknown outcome
  // (review 1edc32a6, finding 4).
  if (status === 405 || status === 415) return { code: "VALIDATION_FAILED", retryable: false };
  return { code: "UPSTREAM_UNAVAILABLE", retryable: status >= 500 };
}

function retryAfterSeconds(response: Response): number | undefined {
  const raw = response.headers.get("retry-after");
  if (!raw) return undefined;
  const seconds = Number.parseInt(raw, 10);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

// Errors this client raised for a 2xx answer that is no JSON. Only the client puts an error here,
// so a service cannot claim it by its text (decision 2026-12-11).
const UNREADABLE_SUCCESS = new WeakSet<Error>();

function unreadableSuccess(requestId: string): Error {
  const error = createConnectorError({
    code: "UPSTREAM_UNAVAILABLE",
    message: "Der Comvenio-Dienst hat eine ungültige Antwort geliefert.",
    request_id: requestId,
    retryable: false,
  });
  UNREADABLE_SUCCESS.add(error);
  return error;
}

/**
 * True for the error of a request the service answered with 2xx but without readable JSON: the
 * request was carried out, only its answer cannot be read. For a write the connector reports
 * SAVED_RESPONSE_UNREADABLE instead of an unknown outcome.
 */
export function isUnreadableSuccess(error: unknown): boolean {
  return error instanceof Error && UNREADABLE_SUCCESS.has(error);
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

async function resolveAccessToken(
  source: ComvenioApiClientConfig["accessToken"],
  context: RequestContext,
): Promise<string | null> {
  let raw: string | null | undefined;
  try {
    raw = typeof source === "function" ? await source(context) : source;
  } catch (error) {
    if (isConnectorError(error)) throw error;
    throw createConnectorError({
      code: "AUTH_TEMPORARILY_UNAVAILABLE",
      message: "Der Zugriffskontext konnte nicht geladen werden.",
      request_id: context.request_id,
      retryable: true,
    });
  }
  if (raw === null || raw === undefined || raw === "") return null;
  const token = raw.trim();
  if (!token || /[\r\n]/u.test(token)) {
    throw configError(context.request_id, "Das Zugriffstoken ist ungültig.");
  }
  return token;
}

export function createComvenioApiClient(
  config: ComvenioApiClientConfig,
  dependencies: ComvenioApiClientDependencies = {},
): ComvenioApiClient {
  const fetchImpl: FetchLike = dependencies.fetch ?? globalThis.fetch.bind(globalThis);
  const sleep = dependencies.sleep ?? ((milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const now = dependencies.now ?? Date.now;

  const emit = (event: ClientTelemetryEvent): void => {
    try {
      config.telemetry?.(event);
    } catch {
      // Observability must never change request behavior.
    }
  };

  return {
    timeout_ms: REQUEST_TIMEOUT_MS,

    async requestBytes(input: ComvenioApiRequest): Promise<ComvenioApiBinary> {
      const context = normalizeRequestContext(input.context);
      const request = { ...input, context };
      validateRequestTarget(request);
      if (request.form !== undefined || request.body !== undefined) {
        // This path sends no body; refusing beats silently dropping a form or JSON body.
        throw configError(context.request_id, "Ein Datei-Download sendet keinen Request-Body.");
      }
      const base = normalizeGatewayBaseUrl(config.gatewayBaseUrl, context.request_id);
      const url = buildUrl(base, request);
      const token = await resolveAccessToken(config.accessToken, context);
      const headers: Record<string, string> = { Accept: "*/*", "X-Request-ID": context.request_id };
      if (token) headers.Authorization = `Bearer ${token}`;
      setExpectedClub(request, headers);
      const controller = new AbortController();
      // A stored export can be large; the JSON timeout would cut it off.
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS * 4);
      try {
        const response = await fetchImpl(url, {
          method: request.method,
          headers,
          signal: controller.signal,
          ...(request.redirect ? { redirect: request.redirect } : {}),
        });
        if (!response.ok) {
          const body = await upstreamBody(response);
          const mapped = upstreamError(response.status, body, request.service);
          const shown = mapped.detail ?? body.detail;
          throw createConnectorError({
            code: mapped.code,
            message: shown
              ? `Der Comvenio-Dienst hat die Anfrage abgelehnt: ${shown}`
              : "Der Comvenio-Dienst hat die Anfrage abgelehnt.",
            request_id: context.request_id,
            retryable: mapped.retryable,
            ...(mapped.required_scope ? { required_scope: mapped.required_scope } : {}),
            // The cleaned reason, as on the JSON path (BUG b8327c6d); publicToolError
            // lets only reviewed codes through to the customer.
            ...(shown ? { detail: shown } : {}),
            ...(mapped.nothing_written ? { nothing_written: true as const } : {}),
          });
        }
        return {
          content_type: response.headers.get("content-type") ?? "application/octet-stream",
          bytes: new Uint8Array(await response.arrayBuffer()),
        };
      } catch (error) {
        if (isConnectorError(error)) throw error;
        throw createConnectorError({
          code: isAbortError(error) ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE",
          message: "Der Comvenio-Dienst hat die Datei nicht geliefert.",
          request_id: context.request_id,
          retryable: true,
        });
      } finally {
        clearTimeout(timer);
      }
    },

    async request<T extends JsonValue>(input: ComvenioApiRequest): Promise<T> {
      const context = normalizeRequestContext(input.context);
      const request = { ...input, context };
      validateRequestTarget(request);
      const base = normalizeGatewayBaseUrl(config.gatewayBaseUrl, context.request_id);
      const url = buildUrl(base, request);
      const token = await resolveAccessToken(config.accessToken, context);
      const headers: Record<string, string> = {
        Accept: "application/json",
        "X-Request-ID": context.request_id,
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (request.body !== undefined) headers["Content-Type"] = "application/json";
      if (request.if_match !== undefined) headers["If-Match"] = request.if_match;
      if (request.create_only === true) headers["If-None-Match"] = "*";
      if (request.idempotency_key !== undefined) headers["Idempotency-Key"] = request.idempotency_key;
      if (request.guest_upload_ticket !== undefined) headers["X-Guest-Upload-Ticket"] = request.guest_upload_ticket;
      setExpectedClub(request, headers);
      const payload = request.form ?? (request.body === undefined ? undefined : JSON.stringify(request.body));

      const canRetry = request.method === "GET";
      let attempt = 0;

      while (attempt < MAX_ATTEMPTS) {
        attempt++;
        const startedAt = now();
        const controller = new AbortController();
        const budget = Math.min(Math.max(request.timeout_ms ?? REQUEST_TIMEOUT_MS, 1), MAX_REQUEST_TIMEOUT_MS);
        const timer = setTimeout(() => controller.abort(), budget);
        try {
          const response = await fetchImpl(url, {
            method: request.method,
            headers,
            body: payload,
            signal: controller.signal,
            ...(request.redirect ? { redirect: request.redirect } : {}),
          });
          request.on_etag?.(response.headers.get("etag"));
          request.on_carryover_lost?.(response.headers.get("x-parade-carryover-lost"));
          request.on_club_guard?.(response.headers.get("x-expected-club-guard") === "1");

          if (!response.ok) {
            const willRetry = canRetry && RETRYABLE_STATUS.has(response.status) && attempt < MAX_ATTEMPTS;
            const liveMatch = request.service === "tournament" && /^\/v2\/matches\/[^/]+\/live$/u.test(request.path);
            const body = willRetry ? null : await upstreamBody(response, liveMatch, request.service === "tournament" && request.path.startsWith("/v2/"), request.service === "tournament");
            const detail = body?.detail ?? null;
            if (willRetry) await discardResponseBody(response);
            if (willRetry) {
              emit({
                request_id: context.request_id,
                surface: context.surface,
                provider: context.provider,
                method: request.method,
                service: request.service,
                attempt,
                duration_ms: now() - startedAt,
                outcome: "retry",
                status: response.status,
              });
              await sleep(300 * 3 ** (attempt - 1));
              continue;
            }

            if (body?.coded !== undefined) request.on_error_detail?.(response.status, body.coded);
            const mapped = upstreamError(response.status, body ?? { detail: null, required_scope: null }, request.service, request.path);
            const retryAfter = retryAfterSeconds(response);
            emit({
              request_id: context.request_id,
              surface: context.surface,
              provider: context.provider,
              method: request.method,
              service: request.service,
              attempt,
              duration_ms: now() - startedAt,
              outcome: "error",
              status: response.status,
              error_code: mapped.code,
            });
            const shown = mapped.detail ?? detail;
            throw createConnectorError({
              ...(body?.visibility_refusal ? { visibility_refusal: body.visibility_refusal } : {}),
              ...(body?.live_refusal ? { live_refusal: body.live_refusal } : {}),
              code: mapped.code,
              message: shown
                ? `Der Comvenio-Dienst hat die Anfrage abgelehnt: ${shown}`
                : "Der Comvenio-Dienst hat die Anfrage abgelehnt.",
              request_id: context.request_id,
              retryable: mapped.retryable,
              ...(retryAfter === undefined ? {} : { retry_after_seconds: retryAfter }),
              ...(mapped.required_scope ? { required_scope: mapped.required_scope } : {}),
              ...(shown ? { detail: shown } : {}),
              ...(mapped.nothing_written ? { nothing_written: true as const } : {}),
            });
          }

          const text = await response.text();
          let result: unknown = null;
          if (text) {
            try {
              result = JSON.parse(text);
            } catch {
              throw unreadableSuccess(context.request_id);
            }
          }
          if (!isJsonValue(result)) {
            throw unreadableSuccess(context.request_id);
          }
          emit({
            request_id: context.request_id,
            surface: context.surface,
            provider: context.provider,
            method: request.method,
            service: request.service,
            attempt,
            duration_ms: now() - startedAt,
            outcome: "success",
            status: response.status,
          });
          return result as T;
        } catch (error) {
          if (isConnectorError(error)) throw error;
          if (isAbortError(error)) {
            if (canRetry && attempt < MAX_ATTEMPTS) {
              emit({
                request_id: context.request_id,
                surface: context.surface,
                provider: context.provider,
                method: request.method,
                service: request.service,
                attempt,
                duration_ms: now() - startedAt,
                outcome: "retry",
                error_code: "UPSTREAM_TIMEOUT",
              });
              await sleep(300 * 3 ** (attempt - 1));
              continue;
            }
            emit({
              request_id: context.request_id,
              surface: context.surface,
              provider: context.provider,
              method: request.method,
              service: request.service,
              attempt,
              duration_ms: now() - startedAt,
              outcome: "error",
              error_code: "UPSTREAM_TIMEOUT",
            });
            throw createConnectorError({
              code: "UPSTREAM_TIMEOUT",
              message: "Der Comvenio-Dienst hat nicht rechtzeitig geantwortet.",
              request_id: context.request_id,
              retryable: canRetry,
            });
          }
          if (canRetry && attempt < MAX_ATTEMPTS) {
            emit({
              request_id: context.request_id,
              surface: context.surface,
              provider: context.provider,
              method: request.method,
              service: request.service,
              attempt,
              duration_ms: now() - startedAt,
              outcome: "retry",
              error_code: "UPSTREAM_UNAVAILABLE",
            });
            await sleep(300 * 3 ** (attempt - 1));
            continue;
          }
          emit({
            request_id: context.request_id,
            surface: context.surface,
            provider: context.provider,
            method: request.method,
            service: request.service,
            attempt,
            duration_ms: now() - startedAt,
            outcome: "error",
            error_code: "UPSTREAM_UNAVAILABLE",
          });
          throw createConnectorError({
            code: "UPSTREAM_UNAVAILABLE",
            message: "Der Comvenio-Dienst ist vorübergehend nicht erreichbar.",
            request_id: context.request_id,
            retryable: canRetry,
          });
        } finally {
          clearTimeout(timer);
        }
      }

      throw createConnectorError({
        code: "UPSTREAM_UNAVAILABLE",
        message: "Der Comvenio-Dienst ist vorübergehend nicht erreichbar.",
        request_id: context.request_id,
        retryable: canRetry,
      });
    },
  };
}
