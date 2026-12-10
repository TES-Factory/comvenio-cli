import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type {
  ActiveIntrospection,
  CapabilitySnapshot,
  OAuthClientRegistration,
  OAuthEnvironment,
  HttpsUrl,
} from "@comvenio/auth";
import type {
  McpClientKind,
  OAuthScope,
  ProviderId,
  RequestContext,
  UUID,
} from "@comvenio/connector-contracts";
import type { McpRequestAccessPolicy } from "../public/types.ts";

export type RequestRisk = "read" | "write";

export interface ProviderRequestContext {
  request_id: UUID;
  provider: ProviderId | null;
  client_kind: McpClientKind;
  authenticated: boolean;
  protocol_version: string | null;
  received_at: string;
}

export interface AgentCapabilityProjection {
  key: string;
  capability_id: string;
  capability_version: number;
  status: "implemented";
  source: "capability_gate";
  channels: string[];
  advertisable: true;
  agent_selectable: true;
  user_invocable: true;
  externally_exposed: true;
  release_id: string | null;
  executor_id: string;
  executor_version: string;
  policy_version: string;
  input_schema_hash: string;
  output_schema_hash: string;
  evidence_bundle_id: string;
  evidence_bundle_hash: string | null;
}

/** Agent-Funktionen K2 (Strang 02 §11): a released function the MCP channel may call. */
export interface AgentFunctionDescriptor {
  capability_id: string;
  title: string;
  description: string;
  risk_level: number;
  approval_required: boolean;
  input_schema: Record<string, unknown>;
  capability_version: number;
  input_schema_hash: string | null;
}

export interface AuthenticatedConnectorPrincipal {
  subject_id: UUID;
  oauth_grant_id: UUID;
  /** Provider or CLI client (HTTPS id), or a machine grant (`cvg_client_…`). */
  client_id: `https://${string}` | `cvg_client_${string}`;
  provider: ProviderId | null;
  club_id: UUID | null;
  scopes: OAuthScope[];
  expires_at_epoch_seconds: number;
  backend_actor_token: string;
}

export interface BearerAuthenticator {
  authenticate(input: {
    raw_token: string;
    request_id: UUID;
    environment: OAuthEnvironment;
    risk: RequestRisk;
  }): Promise<AuthenticatedConnectorPrincipal>;
}

export interface IntrospectionPort {
  introspect(input: {
    raw_token: string;
    request_id: UUID;
    audience: HttpsUrl;
    force_fresh: boolean;
  }): Promise<unknown>;
}

export interface ProviderRegistrationResolver {
  resolve(clientId: ActiveIntrospection["client_id"]): Promise<RuntimeOAuthClientRegistration | null>;
}

export type RuntimeOAuthClientRegistration = Omit<OAuthClientRegistration, "provider"> & {
  provider: ProviderId | null;
};

export interface ActorTokenPort {
  exchange(input: {
    raw_token: string;
    request_id: UUID;
    audience: HttpsUrl;
  }): Promise<unknown>;
}

export interface ProviderResolverInput {
  host: string | null;
  origin: string | null;
  user_agent: string | null;
  provider_hint: string | null;
}

export interface ProviderResolver {
  resolve(input: ProviderResolverInput): Promise<ProviderId | null> | ProviderId | null;
}

export interface CapabilityContextResolver {
  resolve(input: {
    context: RequestContext;
    force_recheck: boolean;
    backend_actor_token: string;
  }): Promise<CapabilitySnapshot>;
}

export interface StatelessTransportContext {
  provider_request: ProviderRequestContext;
  request: RequestContext;
  capability_snapshot: CapabilitySnapshot | null;
  backend_actor_token: string | null;
  risk: RequestRisk;
  /**
   * Names of the called tools when the request holds only tools/call messages; null for any
   * other request (tools/list, initialize, …). Lets the factory skip work a call does not need.
   */
  called_tools?: readonly string[] | null;
}

export type McpServerFactory = (
  context: StatelessTransportContext,
) => McpServer | Promise<McpServer>;

export interface ReadinessDependency {
  name: string;
  required: boolean;
  /**
   * "release": a product release gate (for example the provider
   * registrations). It counts for /ready, but not for the deployment
   * readiness on /health/ready: an instance that can serve must go live even
   * while the connector is not yet released to every provider.
   */
  gate?: "release";
  check(): Promise<boolean>;
}

export interface ReadinessInspection {
  ready: boolean;
  dependencies: Array<{
    name: string;
    required: boolean;
    available: boolean;
  }>;
}

export interface SafeTelemetryRecord {
  request_id: UUID;
  provider: ProviderId | null;
  authenticated: boolean;
  route:
    | "/mcp"
    | "/cli"
    | "/health"
    | "/health/ready"
    | "/ready"
    | "/.well-known/oauth-protected-resource"
    | "/.well-known/oauth-protected-resource/cli"
    | "/.well-known/openai-apps-challenge";
  method: "POST" | "GET" | "DELETE";
  status_code: number;
  duration_ms: number;
  outcome: "success" | "rejected" | "failed";
  recorded_at: string;
}

export interface TelemetrySink {
  record(event: SafeTelemetryRecord): void | Promise<void>;
}

export interface McpRuntimeOptions {
  environment: OAuthEnvironment;
  public_origin: HttpsUrl;
  edge_shared_secret: string | null;
  openai_apps_challenge_token?: string | null;
  allowed_hosts: string[];
  allowed_origins: string[];
  authenticator: BearerAuthenticator;
  cli_authenticator: BearerAuthenticator;
  cli_resource: HttpsUrl;
  provider_resolver: ProviderResolver;
  capability_resolver: CapabilityContextResolver;
  access_policy: McpRequestAccessPolicy;
  server_factory: McpServerFactory;
  readiness_dependencies: ReadinessDependency[];
  telemetry: TelemetrySink;
  now?: () => Date;
  request_id?: () => UUID;
  /**
   * COMVENIO_API_BASE_URL and AUTH_SERVICE_BASE_URL. On DEV a call of a DEV-only tool is refused
   * before any credential leaves when they are not the fixed DEV upstreams (dev-personas-kennwort
   * v1 § 2.3); without them it is always refused.
   */
  upstreams?: { api_base_url?: string | undefined; auth_base_url?: string | undefined };
}
