import {
  createCapabilitySnapshot,
  PositiveReadIntrospectionCache,
  type CapabilitySnapshot,
  type HttpsUrl,
} from "@comvenio/auth";
import {
  OAUTH_SCOPE_VALUES,
  type OAuthScope,
  type ProviderId,
  type RequestContext,
} from "@comvenio/connector-contracts";
import { z } from "zod";

import { runtimeError } from "./errors.ts";
import type {
  ActorTokenPort,
  AgentCapabilityProjection,
  AgentFunctionDescriptor,
  CapabilityContextResolver,
  IntrospectionPort,
  ProviderRegistrationResolver,
  RuntimeOAuthClientRegistration,
} from "./types.ts";

const UPSTREAM_TIMEOUT_MS = 1_500;
// The sign-in checks (introspect, actor token, capabilities) gate every request. Under parallel
// load the event loop is busy building servers; a 1.5 s timer then fired before an answer that
// had already arrived was read (scenario W 2026-12-05: AUTH_TEMPORARILY_UNAVAILABLE with 11
// parallel calls). They get more room; optional lookups keep the short limit.
const AUTH_TIMEOUT_MS = 5_000;
const CAPABILITY_TTL_MS = 30_000;
const agentCapabilityProjectionSchema = z.object({
  key: z.string().trim().min(1),
  capability_id: z.string().trim().min(1),
  capability_version: z.number().int().positive(),
  status: z.literal("implemented"),
  source: z.literal("capability_gate"),
  channels: z.array(z.string().trim().min(1)).min(1),
  advertisable: z.literal(true),
  agent_selectable: z.literal(true),
  user_invocable: z.literal(true),
  externally_exposed: z.literal(true),
  release_id: z.string().trim().min(1).nullable(),
  executor_id: z.string().trim().min(1),
  executor_version: z.string().trim().min(1),
  policy_version: z.string().trim().min(1),
  input_schema_hash: z.string().trim().min(1),
  output_schema_hash: z.string().trim().min(1),
  evidence_bundle_id: z.string().trim().min(1),
  evidence_bundle_hash: z.string().trim().min(1).nullable(),
});
const agentCapabilityResponseSchema = z.array(z.unknown());

const agentFunctionSchema = z.object({
  capability_id: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/u),
  title: z.string().min(1).max(200),
  description: z.string().max(2000),
  risk_level: z.number().int().min(0).max(3),
  approval_required: z.boolean(),
  input_schema: z.record(z.string(), z.unknown()),
  capability_version: z.number().int().min(0),
  input_schema_hash: z.string().nullable().optional(),
});
const agentFunctionListSchema = z.object({ items: z.array(z.unknown()) });

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface CimdPin {
  client_id: HttpsUrl;
  provider: ProviderId;
  metadata_sha256: string;
  allowed_scopes: OAuthScope[];
  enabled: boolean;
}

interface CimdPinDocument {
  contract_version: "1.0.0";
  release_state: "BLOCKED" | "READY";
  pins: CimdPin[];
}

function normalizeBaseUrl(value: string, field: string): HttpsUrl {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${field} ist keine gültige URL.`);
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error(`${field} muss eine kanonische HTTPS-URL sein.`);
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/u, "") as HttpsUrl;
}

function endpoint(base: HttpsUrl, path: string): string {
  return `${base}${path}`;
}

async function jsonResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Ungültige JSON-Antwort.");
  }
}

async function timedFetch(
  fetchImpl: FetchLike,
  input: string,
  init: RequestInit,
  timeoutMs: number = UPSTREAM_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function internalHeaders(internalApiKey: string, requestId: string): Record<string, string> {
  return {
    Accept: "application/json",
    "Content-Type": "application/x-www-form-urlencoded",
    "x-internal-api-key": internalApiKey,
    "x-request-id": requestId,
  };
}

export class HttpIntrospectionPort implements IntrospectionPort {
  readonly #authBaseUrl: HttpsUrl;
  readonly #internalApiKey: string;
  readonly #fetch: FetchLike;
  readonly #cache = new PositiveReadIntrospectionCache();
  readonly #now: () => number;
  readonly #redirect: "error" | "follow";

  constructor(input: {
    auth_base_url: string;
    internal_api_key: string;
    fetch?: FetchLike;
    now?: () => number;
    /** Refuse 3xx: token and internal key reach no second address (on DEV, dev-personas-kennwort v1). */
    reject_redirects?: boolean;
  }) {
    this.#redirect = input.reject_redirects ? "error" : "follow";
    this.#authBaseUrl = normalizeBaseUrl(input.auth_base_url, "AUTH_SERVICE_BASE_URL");
    this.#internalApiKey = input.internal_api_key;
    if (!this.#internalApiKey || /[\r\n]/u.test(this.#internalApiKey)) {
      throw new Error("INTERNAL_API_KEY ist ungültig.");
    }
    this.#fetch = input.fetch ?? globalThis.fetch.bind(globalThis);
    this.#now = input.now ?? Date.now;
  }

  async introspect(input: Parameters<IntrospectionPort["introspect"]>[0]): Promise<unknown> {
    if (!input.force_fresh) {
      const cached = this.#cache.get(input.raw_token, "read", this.#now());
      if (cached) return cached;
    }
    const response = await timedFetch(this.#fetch, endpoint(this.#authBaseUrl, "/oauth/introspect"), {
      method: "POST",
      redirect: this.#redirect,
      headers: internalHeaders(this.#internalApiKey, input.request_id),
      body: new URLSearchParams({
        token: input.raw_token,
        token_type_hint: "access_token",
        resource: input.audience,
      }),
    }, AUTH_TIMEOUT_MS);
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Introspection fehlgeschlagen (${response.status}).`);
    }
    const result = await jsonResponse(response);
    // A machine-grant answer carries `client_kind` and a `cvg_client_…` id,
    // which the shared cache validator rejects. Such tokens are introspected
    // fresh on every call instead; the authenticator checks the answer.
    const machineAnswer = result !== null && typeof result === "object" && !Array.isArray(result)
      && Object.hasOwn(result, "client_kind");
    if (!machineAnswer) this.#cache.put(input.raw_token, result, this.#now());
    return result;
  }
}

export class HttpActorTokenPort implements ActorTokenPort {
  readonly #authBaseUrl: HttpsUrl;
  readonly #internalApiKey: string;
  readonly #fetch: FetchLike;
  readonly #redirect: "error" | "follow";

  constructor(input: { auth_base_url: string; internal_api_key: string; fetch?: FetchLike; reject_redirects?: boolean }) {
    this.#redirect = input.reject_redirects ? "error" : "follow";
    this.#authBaseUrl = normalizeBaseUrl(input.auth_base_url, "AUTH_SERVICE_BASE_URL");
    this.#internalApiKey = input.internal_api_key;
    if (!this.#internalApiKey || /[\r\n]/u.test(this.#internalApiKey)) {
      throw new Error("INTERNAL_API_KEY ist ungültig.");
    }
    this.#fetch = input.fetch ?? globalThis.fetch.bind(globalThis);
  }

  async exchange(input: Parameters<ActorTokenPort["exchange"]>[0]): Promise<unknown> {
    const response = await timedFetch(this.#fetch, endpoint(this.#authBaseUrl, "/oauth/actor-token"), {
      method: "POST",
      redirect: this.#redirect,
      headers: internalHeaders(this.#internalApiKey, input.request_id),
      body: new URLSearchParams({
        token: input.raw_token,
        token_type_hint: "access_token",
        resource: input.audience,
      }),
    }, AUTH_TIMEOUT_MS);
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Actor-Token-Austausch fehlgeschlagen (${response.status}).`);
    }
    return jsonResponse(response);
  }
}

export class PinnedProviderRegistrationResolver implements ProviderRegistrationResolver {
  readonly #registrations = new Map<HttpsUrl, RuntimeOAuthClientRegistration>();

  constructor(document: unknown, nativeCliClientId?: HttpsUrl) {
    const value = document as Partial<CimdPinDocument>;
    if (value?.contract_version !== "1.0.0" || !Array.isArray(value.pins)) {
      throw new Error("Die CIMD-Pin-Allowlist ist ungültig.");
    }
    for (const raw of value.pins) {
      if (!raw || typeof raw !== "object") throw new Error("Die CIMD-Pin-Allowlist ist ungültig.");
      const pin = raw as CimdPin;
      const clientId = normalizeBaseUrl(pin.client_id, "CIMD client_id");
      if (clientId !== pin.client_id || !["openai", "anthropic"].includes(pin.provider)
        || !/^[a-f0-9]{64}$/u.test(pin.metadata_sha256) || typeof pin.enabled !== "boolean"
        || !Array.isArray(pin.allowed_scopes) || pin.allowed_scopes.length === 0
        || new Set(pin.allowed_scopes).size !== pin.allowed_scopes.length
        || pin.allowed_scopes.some((scope) => !(OAUTH_SCOPE_VALUES as readonly string[]).includes(scope))
        || this.#registrations.has(clientId)) {
        throw new Error("Die CIMD-Pin-Allowlist ist ungültig.");
      }
      this.#registrations.set(clientId, {
        client_id: clientId,
        provider: pin.provider,
        redirect_uris: [],
        allowed_scopes: [...pin.allowed_scopes].sort(),
        token_endpoint_auth_method: "none",
        pkce_method: "S256",
        metadata_sha256: pin.metadata_sha256,
        enabled: pin.enabled,
      });
    }
    if (nativeCliClientId) {
      const clientId = normalizeBaseUrl(
        nativeCliClientId,
        "Native CLI client_id",
      );
      if (clientId !== nativeCliClientId || this.#registrations.has(clientId)) {
        throw new Error("Die native CLI-Registrierung ist ungÃ¼ltig.");
      }
      this.#registrations.set(clientId, {
        client_id: clientId,
        provider: null,
        redirect_uris: [],
        allowed_scopes: [...OAUTH_SCOPE_VALUES].sort(),
        token_endpoint_auth_method: "none",
        pkce_method: "S256",
        metadata_sha256: "native-cli",
        enabled: true,
      });
    }
  }

  async resolve(clientId: HttpsUrl): Promise<RuntimeOAuthClientRegistration | null> {
    const registration = this.#registrations.get(clientId);
    return registration ? structuredClone(registration) : null;
  }

  isReleaseReady(): boolean {
    const enabled = new Set([...this.#registrations.values()]
      .filter((registration) => registration.enabled)
      .map((registration) => registration.provider)
      .filter((provider): provider is ProviderId => provider !== null));
    return enabled.size === 2 && enabled.has("openai") && enabled.has("anthropic");
  }
}

interface CachedCapability {
  snapshot: CapabilitySnapshot;
  cached_at_ms: number;
}

function capabilityKey(context: RequestContext): string {
  return `${context.subject_id}:${context.club_id}:${context.department_id ?? ""}`;
}

export class HttpCapabilityContextResolver implements CapabilityContextResolver {
  readonly #apiBaseUrl: HttpsUrl;
  readonly #fetch: FetchLike;
  readonly #now: () => Date;
  readonly #cache = new Map<string, CachedCapability>();
  readonly #inflight = new Map<string, Promise<CapabilitySnapshot>>();

  constructor(input: { api_base_url: string; fetch?: FetchLike; now?: () => Date }) {
    this.#apiBaseUrl = normalizeBaseUrl(input.api_base_url, "COMVENIO_API_BASE_URL");
    if (new URL(this.#apiBaseUrl).origin !== this.#apiBaseUrl) {
      throw new Error("COMVENIO_API_BASE_URL muss ein HTTPS-Origin ohne Pfad sein.");
    }
    this.#fetch = input.fetch ?? globalThis.fetch.bind(globalThis);
    this.#now = input.now ?? (() => new Date());
  }

  async resolve(input: Parameters<CapabilityContextResolver["resolve"]>[0]): Promise<CapabilitySnapshot> {
    const { context } = input;
    if (!context.subject_id || !context.club_id) {
      throw runtimeError({
        code: "CLUB_SELECTION_REQUIRED",
        message: "Für die Rechteprüfung muss ein Verein ausgewählt sein.",
        request_id: context.request_id,
        retryable: false,
      });
    }
    const key = capabilityKey(context);
    const nowMs = this.#now().getTime();
    const cached = this.#cache.get(key);
    if (!input.force_recheck && cached && nowMs - cached.cached_at_ms >= 0
      && nowMs - cached.cached_at_ms <= CAPABILITY_TTL_MS
      && (!context.capability_version || context.capability_version === cached.snapshot.capability_version)) {
      return structuredClone(cached.snapshot);
    }
    const pending = this.#inflight.get(key);
    if (pending && !input.force_recheck) return structuredClone(await pending);
    const request = this.#load(input);
    this.#inflight.set(key, request);
    try {
      const snapshot = await request;
      this.#cache.set(key, { snapshot, cached_at_ms: nowMs });
      return structuredClone(snapshot);
    } finally {
      if (this.#inflight.get(key) === request) this.#inflight.delete(key);
    }
  }

  async #load(input: Parameters<CapabilityContextResolver["resolve"]>[0]): Promise<CapabilitySnapshot> {
    const parameters = new URLSearchParams({ club_id: input.context.club_id! });
    if (input.context.department_id) parameters.set("department_id", input.context.department_id);
    let response: Response;
    try {
      response = await timedFetch(
        this.#fetch,
        `${this.#apiBaseUrl}/role/permissions/effective/self?${parameters.toString()}`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${input.backend_actor_token}`,
            "x-request-id": input.context.request_id,
          },
        },
        AUTH_TIMEOUT_MS,
      );
    } catch {
      throw runtimeError({
        code: "UPSTREAM_UNAVAILABLE",
        message: "Die aktuellen Berechtigungen können derzeit nicht geladen werden.",
        request_id: input.context.request_id,
        retryable: true,
      });
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw runtimeError({
        code: response.status === 401 ? "AUTH_REQUIRED"
          : response.status === 403 || response.status === 404 ? "PERMISSION_DENIED"
            : "UPSTREAM_UNAVAILABLE",
        message: response.status >= 500
          ? "Die aktuellen Berechtigungen können derzeit nicht geladen werden."
          : "Der gewählte Vereins- oder Abteilungskontext ist nicht erlaubt.",
        request_id: input.context.request_id,
        retryable: response.status >= 500,
      });
    }
    let snapshot: CapabilitySnapshot;
    try {
      snapshot = createCapabilitySnapshot({
        subject_id: input.context.subject_id!,
        response: await jsonResponse(response),
        observed_at: this.#now(),
      });
    } catch {
      throw runtimeError({
        code: "UPSTREAM_UNAVAILABLE",
        message: "Die Berechtigungsantwort ist ungültig.",
        request_id: input.context.request_id,
        retryable: false,
      });
    }
    if (snapshot.club_id !== input.context.club_id
      || (input.context.department_id !== null
        && !snapshot.department_ids.includes(input.context.department_id))) {
      throw runtimeError({
        code: "TENANT_MISMATCH",
        message: "Der Berechtigungskontext gehört zu einem anderen Verein oder einer anderen Abteilung.",
        request_id: input.context.request_id,
        retryable: false,
      });
    }
    return snapshot;
  }
}

/** How long a successful Club-Agent answer is reused for the same person, club and scopes. */
const AGENT_CAPABILITY_TTL_MS = 30_000;
const AGENT_CAPABILITY_CACHE_MAX = 1_000;

export class HttpAgentCapabilityResolver {
  readonly #apiBaseUrl: HttpsUrl;
  readonly #fetch: FetchLike;
  readonly #now: () => number;
  // Both answers cost a round trip to the ai-service on EVERY connector request (about 3 s on
  // DEV, scenario W 2026-12-05), also for calls that never touch the Club-Agent. Only successful
  // answers are kept, per kind, club, person and scopes, for 30 s; the ai-service still checks
  // every Club-Agent call itself.
  readonly #cache = new Map<string, { at: number; value: unknown }>();

  constructor(input: { api_base_url: string; fetch?: FetchLike; now?: () => number }) {
    this.#now = input.now ?? Date.now;
    this.#apiBaseUrl = normalizeBaseUrl(
      input.api_base_url,
      "COMVENIO_API_BASE_URL",
    );
    if (new URL(this.#apiBaseUrl).origin !== this.#apiBaseUrl) {
      throw new Error(
        "COMVENIO_API_BASE_URL muss ein HTTPS-Origin ohne Pfad sein.",
      );
    }
    this.#fetch = input.fetch ?? globalThis.fetch.bind(globalThis);
  }

  #key(kind: string, context: RequestContext): string {
    return [kind, context.club_id, context.subject_id, [...context.scopes].sort().join(",")].join("|");
  }

  #cached<T>(key: string): T | null {
    const hit = this.#cache.get(key);
    if (!hit) return null;
    if (this.#now() - hit.at > AGENT_CAPABILITY_TTL_MS || this.#now() < hit.at) {
      this.#cache.delete(key);
      return null;
    }
    return structuredClone(hit.value) as T;
  }

  #remember(key: string, value: unknown): void {
    if (this.#cache.size >= AGENT_CAPABILITY_CACHE_MAX) {
      const oldest = this.#cache.keys().next().value;
      if (oldest !== undefined) this.#cache.delete(oldest);
    }
    this.#cache.set(key, { at: this.#now(), value: structuredClone(value) });
  }

  async resolve(input: {
    context: RequestContext;
    backend_actor_token: string;
  }): Promise<AgentCapabilityProjection[]> {
    if (!input.context.club_id || !input.context.subject_id) return [];
    const key = this.#key("capabilities", input.context);
    const hit = this.#cached<AgentCapabilityProjection[]>(key);
    if (hit) return hit;
    const parameters = new URLSearchParams({
      hub: "club_agent_dm",
      channel: "mcp",
    });
    try {
      const response = await timedFetch(
        this.#fetch,
        `${this.#apiBaseUrl}/ai/club-agents/${encodeURIComponent(input.context.club_id)}/capabilities?${parameters.toString()}`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${input.backend_actor_token}`,
            "x-request-id": input.context.request_id,
          },
        },
      );
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return [];
      }
      const values = agentCapabilityResponseSchema.parse(
        await jsonResponse(response),
      );
      const capabilities: AgentCapabilityProjection[] = [];
      for (const value of values) {
        const parsed = agentCapabilityProjectionSchema.safeParse(value);
        if (!parsed.success || !parsed.data.channels.includes("mcp")) continue;
        capabilities.push(parsed.data);
      }
      this.#remember(key, capabilities);
      return capabilities;
    } catch {
      // The Club-Agent bridge is optional relative to direct data tools. Any
      // unavailable, denied or malformed gate response hides only this bridge.
      return [];
    }
  }

  /** Agent-Funktionen K2: the released functions of the MCP channel (fail-closed: [] on any error). */
  async resolveFunctions(input: {
    context: RequestContext;
    backend_actor_token: string;
  }): Promise<AgentFunctionDescriptor[]> {
    if (!input.context.club_id || !input.context.subject_id) return [];
    const key = this.#key("functions", input.context);
    const hit = this.#cached<AgentFunctionDescriptor[]>(key);
    if (hit) return hit;
    try {
      const response = await timedFetch(
        this.#fetch,
        `${this.#apiBaseUrl}/ai/club-agents/${encodeURIComponent(input.context.club_id)}/functions?channel=mcp`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${input.backend_actor_token}`,
            "x-request-id": input.context.request_id,
          },
        },
      );
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return [];
      }
      const list = agentFunctionListSchema.parse(await jsonResponse(response));
      const functions: AgentFunctionDescriptor[] = [];
      for (const value of list.items) {
        const parsed = agentFunctionSchema.safeParse(value);
        if (!parsed.success) continue;
        functions.push({ ...parsed.data, input_schema_hash: parsed.data.input_schema_hash ?? null });
      }
      this.#remember(key, functions);
      return functions;
    } catch {
      return [];
    }
  }
}

export function createHttpReadinessCheck(input: {
  url: string;
  fetch?: FetchLike;
}): () => Promise<boolean> {
  const fetchImpl = input.fetch ?? globalThis.fetch.bind(globalThis);
  return async () => {
    try {
      const response = await timedFetch(fetchImpl, input.url, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      await response.body?.cancel().catch(() => undefined);
      return response.ok;
    } catch {
      return false;
    }
  };
}
