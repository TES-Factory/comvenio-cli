import { randomUUID } from "node:crypto";

import {
  isConnectorError,
  normalizeRequestContext,
  type McpClientKind,
  type ProviderId,
  type RequestContext,
  type UUID,
} from "@comvenio/connector-contracts";

import { DEVELOPMENT_ONLY_TOOL_NAMES, developmentUpstreamsHold, type DomainUpstreams } from "../development-only.ts";
import { extractBearerToken } from "./auth.ts";
import { runtimeError } from "./errors.ts";
import type {
  BearerAuthenticator,
  CapabilityContextResolver,
  McpRuntimeOptions,
  ProviderResolver,
  RequestRisk,
  StatelessTransportContext,
} from "./types.ts";

type JsonObject = Record<string, unknown>;

interface RequestedTenantContext {
  club_id: string | null;
  department_id: string | null;
}

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function messages(body: unknown): JsonObject[] {
  const values = Array.isArray(body) ? body : [body];
  return values.map(object).filter((value): value is JsonObject => value !== null);
}

/**
 * Whether any message calls a DEV-only tool by name, or confirms a preview. Which action a
 * confirmation belongs to is known only after the preview is read, after the token check; so on
 * DEV every confirmation counts, and none goes out while the upstreams are not the DEV ones.
 */
function callsDevelopmentOnlyTool(body: unknown): boolean {
  return messages(body).some((message) => {
    const name = object(message.params)?.name;
    return message.method === "tools/call" && typeof name === "string"
      && (DEVELOPMENT_ONLY_TOOL_NAMES.has(name) || name === "action_confirm");
  });
}

/** Tool names when every message is a tools/call with a string name, else null. */
export function calledTools(body: unknown): string[] | null {
  const list = messages(body);
  if (list.length === 0) return null;
  const names: string[] = [];
  for (const message of list) {
    const params = message.params as JsonObject | undefined;
    if (message.method !== "tools/call" || typeof params?.name !== "string") return null;
    names.push(params.name);
  }
  return names;
}

function requestRisk(body: unknown): RequestRisk {
  return messages(body).some((message) => message.method === "tools/call") ? "write" : "read";
}

function mcpClientKind(body: unknown): McpClientKind {
  const names = [...new Set(messages(body)
    .filter((message) => message.method === "initialize")
    .map((message) => object(object(message.params)?.clientInfo)?.name)
    .filter((name): name is string => typeof name === "string")
    .map((name) => name.trim().toLocaleLowerCase("en-US"))
    .filter(Boolean))];
  if (names.length !== 1) return "unknown";
  const name = names[0]!;
  if (name.includes("claude") || name.includes("anthropic")) return "claude";
  if (name.includes("codex")) return "codex";
  if (name.includes("chatgpt")) return "chatgpt";
  return "unknown";
}

function singleRequestedValue(values: Array<string | null>, field: string, requestId: UUID): string | null {
  const present = [...new Set(values.filter((value): value is string => value !== null))];
  if (present.length > 1) {
    throw runtimeError({
      code: "TENANT_MISMATCH",
      message: `${field} ist innerhalb der Anfrage widersprüchlich.`,
      request_id: requestId,
      retryable: false,
    });
  }
  return present[0] ?? null;
}

function requestedTenant(body: unknown, requestId: UUID): RequestedTenantContext {
  const argumentsList = messages(body)
    .filter((message) => message.method === "tools/call")
    .map((message) => object(object(message.params)?.arguments))
    .filter((value): value is JsonObject => value !== null);
  const value = (arguments_: JsonObject, key: string): string | null => {
    const candidate = arguments_[key];
    if (candidate === undefined || candidate === null) return null;
    if (typeof candidate !== "string") {
      throw runtimeError({
        code: "VALIDATION_FAILED",
        message: `${key} ist ungültig.`,
        request_id: requestId,
        retryable: false,
      });
    }
    return candidate;
  };
  return {
    club_id: singleRequestedValue(argumentsList.map((item) => value(item, "club_id")), "club_id", requestId),
    department_id: singleRequestedValue(
      argumentsList.map((item) => value(item, "department_id")),
      "department_id",
      requestId,
    ),
  };
}

function protocolVersion(value: string | undefined, requestId: UUID): string | null {
  if (value === undefined) return null;
  const normalized = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(normalized)) {
    throw runtimeError({
      code: "VALIDATION_FAILED",
      message: "Die MCP-Protokollversion ist ungültig.",
      request_id: requestId,
      retryable: false,
    });
  }
  return normalized;
}

export class ExactProviderHintResolver implements ProviderResolver {
  resolve(input: { provider_hint: string | null }): ProviderId | null {
    return input.provider_hint === "openai" || input.provider_hint === "anthropic"
      ? input.provider_hint
      : null;
  }
}

export class StatelessTransportContextFactory {
  readonly #environment: McpRuntimeOptions["environment"];
  readonly #surface: "mcp" | "cli";
  readonly #authenticator: BearerAuthenticator;
  readonly #providerResolver: ProviderResolver;
  readonly #capabilityResolver: CapabilityContextResolver;
  readonly #now: () => Date;
  readonly #requestId: () => UUID;
  readonly #upstreams: DomainUpstreams | undefined;

  constructor(input: Pick<McpRuntimeOptions,
    "environment" | "authenticator" | "provider_resolver" | "capability_resolver" | "now" | "request_id" | "upstreams"
  > & { surface?: "mcp" | "cli" }) {
    this.#upstreams = input.upstreams;
    this.#environment = input.environment;
    this.#surface = input.surface ?? "mcp";
    this.#authenticator = input.authenticator;
    this.#providerResolver = input.provider_resolver;
    this.#capabilityResolver = input.capability_resolver;
    this.#now = input.now ?? (() => new Date());
    this.#requestId = input.request_id ?? (() => randomUUID());
  }

  async create(input: {
    authorization?: string;
    host?: string;
    origin?: string;
    user_agent?: string;
    provider_hint?: string;
    protocol_version?: string;
    body: unknown;
  }): Promise<StatelessTransportContext> {
    const requestId = this.#requestId();
    const receivedAt = this.#now();
    // Before the bearer token is introspected or exchanged and before the rights are loaded: a
    // call of a DEV-only tool on a connector whose upstreams are not the fixed DEV ones sends no
    // credentials anywhere (contract dev-personas-kennwort v1 § 2.3, § 2.5). Without configured
    // upstreams the check fails closed.
    if (this.#environment === "development" && callsDevelopmentOnlyTool(input.body)
      && !developmentUpstreamsHold(this.#upstreams)) {
      throw runtimeError({
        code: "CONFIG_INVALID",
        message: "Diese Aktion läuft nur gegen die festen Ziele der Entwicklungsumgebung.",
        request_id: requestId,
        retryable: false,
      });
    }
    const risk = requestRisk(input.body);
    const clientKind = mcpClientKind(input.body);
    const tenant = requestedTenant(input.body, requestId);
    const rawToken = extractBearerToken(input.authorization, requestId);
    const principal = rawToken === null ? null : await this.#authenticator.authenticate({
      raw_token: rawToken,
      request_id: requestId,
      environment: this.#environment,
      risk,
    });
    const detectedProvider = await this.#providerResolver.resolve({
      host: input.host ?? null,
      origin: input.origin ?? null,
      user_agent: input.user_agent ?? null,
      provider_hint: input.provider_hint ?? null,
    });
    if (principal && detectedProvider && principal.provider !== detectedProvider) {
      throw runtimeError({
        code: "TENANT_MISMATCH",
        message: "Der OAuth-Client passt nicht zum aufrufenden KI-Provider.",
        request_id: requestId,
        retryable: false,
      });
    }
    const provider = principal?.provider ?? null;
    if (principal?.club_id && tenant.club_id && principal.club_id !== tenant.club_id) {
      throw runtimeError({
        code: "TENANT_MISMATCH",
        message: "Der angeforderte Verein stimmt nicht mit dem OAuth-Grant überein.",
        request_id: requestId,
        retryable: false,
      });
    }
    const clubId = principal?.club_id ?? tenant.club_id;
    if (tenant.department_id !== null && clubId === null) {
      throw runtimeError({
        code: "VALIDATION_FAILED",
        message: "Eine Abteilung benötigt einen expliziten Verein.",
        request_id: requestId,
        retryable: false,
      });
    }
    let request = normalizeRequestContext({
      request_id: requestId,
      surface: this.#surface,
      provider,
      subject_id: principal?.subject_id ?? null,
      oauth_grant_id: principal?.oauth_grant_id ?? null,
      club_id: clubId,
      department_id: tenant.department_id,
      scopes: principal?.scopes ?? ["public.read"],
      capability_version: null,
      locale: "de-DE",
      timezone: "Europe/Berlin",
    });
    const requiresCapability = request.subject_id !== null && request.club_id !== null
      && request.scopes.some((scope) => scope !== "public.read");
    const capabilitySnapshot = requiresCapability
      ? await this.#capabilityResolver.resolve({
        context: request,
        force_recheck: risk === "write",
        backend_actor_token: principal!.backend_actor_token,
      }).catch((error: unknown) => {
        // The rights are loaded while the context is built, before any tool
        // runs. A transient failure here is therefore safe to repeat — unlike
        // UPSTREAM_UNAVAILABLE from a tool, which may follow a write. Only
        // this code tells a client it may retry without risking a double write.
        if (isConnectorError(error) && error.code === "UPSTREAM_UNAVAILABLE" && error.retryable) {
          throw runtimeError({
            code: "AUTH_TEMPORARILY_UNAVAILABLE",
            message: error.message,
            request_id: requestId,
            retryable: true,
          });
        }
        throw error;
      })
      : null;
    if (capabilitySnapshot) {
      if (capabilitySnapshot.subject_id !== request.subject_id
        || capabilitySnapshot.club_id !== request.club_id) {
        throw runtimeError({
          code: "TENANT_MISMATCH",
          message: "Der Rechtekontext gehört zu einem anderen Verein oder Benutzer.",
          request_id: requestId,
          retryable: false,
        });
      }
      request = normalizeRequestContext({
        ...request,
        capability_version: capabilitySnapshot.capability_version,
      });
    }
    return {
      provider_request: {
        request_id: requestId,
        provider,
        client_kind: clientKind,
        authenticated: principal !== null,
        protocol_version: protocolVersion(input.protocol_version, requestId),
        received_at: receivedAt.toISOString(),
      },
      request,
      capability_snapshot: capabilitySnapshot,
      backend_actor_token: principal?.backend_actor_token ?? null,
      risk,
      called_tools: calledTools(input.body),
    };
  }
}

export function assertStatelessContext(value: StatelessTransportContext): StatelessTransportContext {
  const normalized = normalizeRequestContext(value.request);
  if (value.provider_request.request_id !== normalized.request_id
    || value.provider_request.provider !== normalized.provider
    || value.provider_request.authenticated !== (normalized.subject_id !== null)
    || (value.capability_snapshot !== null
      && value.capability_snapshot.capability_version !== normalized.capability_version)) {
    throw runtimeError({
      code: "CONFIG_INVALID",
      message: "Der zustandslose Transportkontext ist inkonsistent.",
      request_id: normalized.request_id,
      retryable: false,
    });
  }
  return {
    ...value,
    provider_request: { ...value.provider_request },
    request: normalized,
    capability_snapshot: value.capability_snapshot ? structuredClone(value.capability_snapshot) : null,
    backend_actor_token: value.backend_actor_token,
  };
}
