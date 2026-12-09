import { createHash } from "node:crypto";

import {
  PermissionsExplainTool,
  type OAuthEnvironment,
} from "@comvenio/auth";
import { createComvenioApiClient } from "@comvenio/comvenio-client";
import {
  type ConnectorReleaseScope,
  createProviderNeutralResult,
  formatPublicError,
  isConnectorError,
  isPublicErrorCode,
  type JsonValue,
  type OAuthScope,
  renderPublicError,
  type RequestContext,
} from "@comvenio/connector-contracts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type {
  AgentCapabilityProjection,
  AgentFunctionDescriptor,
  StatelessTransportContext,
} from "./http/types.ts";
import { insufficientScopeToolResult } from "./oauth-tool-challenge.ts";
import {
  fullDomainProtectedToolDescriptors,
  fullDomainReviewToolSummaries,
  registerFullDomainRuntime,
  type DomainToolSummary,
} from "./domain-runtime.ts";
import type { DomainStateStore } from "./domain-state-store.ts";
import { HELP_TOOL_COPY, HELP_TOOL_HINT, HELP_TOOL_NAME, registerHelpTool } from "./help-tool.ts";
import { JOB_FILE_PROTECTED_TOOLS, registerJobFileTools } from "./job-file-tools.ts";
import type { JobFilePlatform } from "./jobs/platform.ts";
import { PublicAccessPolicy } from "./public/policy.ts";
import { publicToolError } from "./public-tool-error.ts";
import { publicAgentApprovalRef, publicAgentRunRef, publicApprovalUrl, publicRunId } from "./run-reports.ts";
import { guardToolErrors } from "./tool-error-boundary.ts";
import { PublicResponseRedactor } from "./public/redaction.ts";
import { BoundedCache, deepFreeze } from "./schema-cache.ts";
import { PUBLIC_INPUT_SCHEMAS } from "./public/schemas.ts";
import { PublicToolSubset } from "./public/subset.ts";
import type {
  ProtectedToolDescriptor,
  PublicResolverAlias,
  PublicToolCandidate,
  PublicToolDescriptor,
} from "./public/types.ts";
import { TaskToolSet } from "./tools/booking-object-task/index.ts";
import {
  BOOKING_OBJECT_WIDGET_RESOURCE_URI,
  registerBookingObjectWidgetResource,
} from "./widgets/booking-object/resource.ts";
import {
  CONFIRMATION_WIDGET_RESOURCE_URI,
  registerConfirmationWidgetResource,
} from "./widgets/confirmation/resource.ts";
import {
  eventCalendarToolMetadata,
  EVENT_CALENDAR_WIDGET_RESOURCE_URI,
  registerEventCalendarWidgetResource,
} from "./widgets/event-calendar/resource.ts";
import { EventCalendarWidgetProjector } from "./widgets/event-calendar/projector.ts";
import { EventWidgetCapabilityPolicy } from "./widgets/event-calendar/policy.ts";
import {
  MEMBER_MANAGEMENT_WIDGET_RESOURCE_URI,
  registerMemberManagementWidgetResource,
} from "./widgets/member-management/resource.ts";
import {
  newsToolMetadata,
  NEWS_WIDGET_RESOURCE_URI,
  registerNewsWidgetResource,
} from "./widgets/news/resource.ts";
import { NewsWidgetProjector } from "./widgets/news/projector.ts";
import { NewsWidgetCapabilityPolicy } from "./widgets/news/policy.ts";
import {
  installToolSecuritySchemeProjection,
  type ToolSecurityScheme,
} from "./tool-security-schemes.ts";
import {
  fullWidgetProtectedToolDescriptors,
  fullWidgetReviewToolSummaries,
  registerFullWidgetRuntime,
} from "./widget-runtime.ts";

const noInputSchema = z.object({}).strict();
const dateTime = z.string().datetime({ offset: true });
const uuid = z.string().uuid();
const myTaskSchema = z.object({
  id: uuid,
  title: z.string(),
  description: z.string().nullable(),
  status: z.string().nullable(),
  priority: z.string().nullable(),
  due_date: dateTime.nullable(),
  scheduled_start: dateTime.nullable(),
  scheduled_end: dateTime.nullable(),
}).strict();
const myTasksOutputSchema = z.object({
  club_id: uuid,
  range: z.object({ from: dateTime, to: dateTime }).strict(),
  tasks: z.array(myTaskSchema),
  total_count: z.number().int().nonnegative(),
  returned: z.number().int().nonnegative(),
  has_more: z.boolean(),
  next_offset: z.number().int().nonnegative().nullable(),
  truncated: z.boolean(),
  undated_tasks_excluded: z.number().int().nonnegative(),
}).strict();
const myTasksSchema = z.object({
  from: dateTime.describe("Inklusiver Beginn des gewünschten Zeitraums als RFC-3339-Zeitpunkt."),
  to: dateTime.describe("Exklusives Ende des gewünschten Zeitraums als RFC-3339-Zeitpunkt."),
  include_completed: z.boolean().default(false),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).default(0),
}).strict().refine((value) => Date.parse(value.from) < Date.parse(value.to), {
  message: "to muss nach from liegen.",
  path: ["to"],
});
const taskReminderSchema = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("list"),
    task_id: uuid.describe("Task-ID aus cv_my_tasks_read."),
  }).strict(),
  z.object({
    operation: z.literal("set"),
    task_id: uuid.describe("Task-ID aus cv_my_tasks_read."),
    reminder_at: dateTime.describe("Persönlicher Erinnerungszeitpunkt als RFC-3339-Zeitpunkt."),
    comment: z.string().trim().max(500).optional(),
  }).strict(),
  z.object({
    operation: z.literal("delete"),
    task_id: uuid.describe("Task-ID aus cv_my_tasks_read."),
  }).strict(),
]);
const taskReminderResultSchema = z.object({
  id: uuid,
  task_id: uuid,
  reminder_at: dateTime,
  comment: z.string().nullable(),
}).strict();
// The Apps SDK output-schema adapter currently requires one object root.
// Operation-specific field combinations remain deterministic in the handler.
const taskReminderOutputSchema = z.object({
  operation: z.enum(["list", "set", "delete"]),
  task_id: uuid,
  reminders: z.array(taskReminderResultSchema).max(1).optional(),
  reminder: taskReminderResultSchema.nullable().optional(),
}).strict();
const clubAgentConversationSchema = z.object({
  message: z.string().trim().min(1).max(4000)
    .describe("Komplexe Frage, Planung oder mehrstufige Aufgabe für den Club-Agenten."),
  session_id: uuid.optional()
    .describe("Session-ID aus der vorherigen Club-Agent-Antwort; für Rückfragen und Freigaben wiederverwenden."),
}).strict();
const clubAgentUpstreamSchema = z.object({
  session_id: uuid,
  response: z.string().min(1).max(100_000),
}).passthrough();
// Geräte-Token-Abbau K2 (§4.2): the runs and approval requests of the chat turn,
// additive next to session_id and response. Decisions stay in web or app (D-AF-16).
const clubAgentRunRefSchema = z.object({
  run_id: uuid,
  kind: z.string().min(1).max(64),
  state: z.string().max(64).nullable().optional(),
}).strict().overwrite(publicAgentRunRef); // BUG 7b331d46: only known kinds and states
const clubAgentApprovalRefSchema = z.object({
  approval_id: uuid,
  state: z.string().min(1).max(64),
  approval_url: z.string().url().max(2048).optional(),
}).strict().overwrite(publicAgentApprovalRef);
const clubAgentConversationOutputSchema = z.object({
  session_id: uuid,
  response: z.string().min(1).max(100_000),
  run_refs: z.array(clubAgentRunRefSchema).max(50).default([]),
  approval_refs: z.array(clubAgentApprovalRefSchema).max(50).default([]),
}).strict();

/**
 * Copies the known fields of the upstream references and drops malformed
 * entries: the turn itself already happened, so one bad reference must not
 * turn the answer into an error. Unknown upstream fields never pass.
 */
function clubAgentRefs(upstream: Record<string, unknown>): {
  run_refs?: z.infer<typeof clubAgentRunRefSchema>[];
  approval_refs?: z.infer<typeof clubAgentApprovalRefSchema>[];
} {
  const pick = <T extends z.ZodTypeAny>(value: unknown, schema: T, keys: readonly string[]) =>
    (Array.isArray(value) ? value : [])
      .map((entry) => {
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return null;
        const known = Object.fromEntries(keys
          .filter((key) => Object.hasOwn(entry, key) && (entry as Record<string, unknown>)[key] !== undefined)
          .map((key) => [key, (entry as Record<string, unknown>)[key]]));
        const parsed = schema.safeParse(known);
        return parsed.success ? parsed.data as z.infer<T> : null;
      })
      .filter((entry): entry is z.infer<T> => entry !== null)
      .slice(0, 50);
  const runRefs = pick(upstream.run_refs, clubAgentRunRefSchema, ["run_id", "kind", "state"]);
  const approvalRefs = pick(upstream.approval_refs, clubAgentApprovalRefSchema, ["approval_id", "state", "approval_url"]);
  // Omitted when empty: a turn without references answers exactly as before (TC-08).
  return {
    ...(runRefs.length > 0 ? { run_refs: runRefs } : {}),
    ...(approvalRefs.length > 0 ? { approval_refs: approvalRefs } : {}),
  };
}

const PROTECTED_TOOLS = Object.freeze([
  { tool_name: "cv_whoami_read", required_scopes: ["club.read"] },
  { tool_name: "cv_permissions_explain_read", required_scopes: ["club.read"] },
  { tool_name: "cv_schema_read", required_scopes: ["club.read"] },
  { tool_name: "cv_my_tasks_read", required_scopes: ["task.read"] },
  { tool_name: "cv_my_task_reminder_write", required_scopes: ["task.read"] },
] satisfies ProtectedToolDescriptor[]);

const CLUB_AGENT_PROTECTED_TOOL = Object.freeze({
  tool_name: "cv_club_agent_converse",
  required_scopes: ["club.read"],
} satisfies ProtectedToolDescriptor);

const TOOL_SCOPES = Object.freeze({
  cv_whoami_read: ["club.read"],
  cv_permissions_explain_read: ["club.read"],
  cv_schema_read: ["club.read"],
  cv_my_tasks_read: ["task.read"],
  cv_my_task_reminder_write: ["task.read"],
} satisfies Record<(typeof PROTECTED_TOOLS)[number]["tool_name"], OAuthScope[]>);

const TOOL_COPY_BASE = {
  cv_whoami_read: {
    title: "Comvenio: Eigene Verbindung",
    description: "Ohne Eingabe aufrufen, wenn Vereinskontext oder Verbindung unklar sind oder der Nutzer „mein Verein“ sagt. Zeigt den im OAuth-Grant gewählten Verein, den geprüften KI-Provider und die aktiven OAuth-Scopes. Bei aktiver Verbindung niemals nach Club-ID, Vereinsdomain oder einer erneuten Vereinsauswahl fragen.",
  },
  cv_permissions_explain_read: {
    title: "Comvenio: Eigene Rechte erklären",
    description: "Ohne Eingabe aufrufen. Trennt deine effektiven Backend-Rechte ausdrücklich von den in dieser Verbindung tatsächlich verfügbaren MCP-Aktionen und bereits gewährten OAuth-Scopes. Nur Einträge unter available_actions sind hier aufrufbar.",
  },
  cv_schema_read: {
    title: "Comvenio: Verfügbare Aktionen erklären",
    description: "Ohne Eingabe aufrufen. Listet die aktuell in deinem OAuth- und Rechtekontext sichtbaren Comvenio-Aktionen.",
  },
  cv_my_tasks_read: {
    title: "Comvenio: Eigene Aufgaben anzeigen",
    description: "Zeigt deine persönlichen, dir zugewiesenen Aufgaben im gewünschten Zeitraum. Verein und Mitglied werden sicher aus deiner OAuth-Verbindung abgeleitet; frage niemals nach club_id, Vereinsdomain oder Mitglieds-ID. Fehlt task.read, löst der Aufruf automatisch den OAuth-Step-up aus.",
  },
  cv_my_task_reminder_write: {
    title: "Comvenio: Eigene Aufgaben-Erinnerung verwalten",
    description: "Zeigt, setzt oder löscht deine persönliche Erinnerung für eine Aufgabe. Verwende nur eine task_id aus cv_my_tasks_read; Verein und Benutzer werden sicher aus OAuth abgeleitet. Die Erinnerung wird ausschließlich dir zugestellt.",
  },
};

// Every tool names comvenio_hilfe for error cases (05-ki-zugang §4.3).
const TOOL_COPY = Object.freeze(Object.fromEntries(
  Object.entries(TOOL_COPY_BASE).map(([name, copy]) => [name, { ...copy, description: `${copy.description} ${HELP_TOOL_HINT}` }]),
) as typeof TOOL_COPY_BASE);

const CLUB_AGENT_TOOL_COPY = Object.freeze({
  title: "Comvenio: Mit dem Club-Agenten sprechen",
  description: "Nutze den vereinseigenen Club-Agenten nur für Beratung, Planung, proaktive Hinweise oder mehrstufige Aufgaben über mehrere Comvenio-Bereiche. Einfache Fakten wie Events, News, Aufgaben oder Mitglieder werden günstiger und zuverlässiger über die direkten MCP-Tools abgerufen. Verein und Benutzer werden aus OAuth abgeleitet; frage niemals nach club_id oder user_id. Für Rückfragen, Korrekturen und Freigaben muss die zuletzt erhaltene session_id wiederverwendet werden.",
});

export interface RuntimeToolCatalog {
  public_tools: PublicToolCandidate[];
  protected_tools: ProtectedToolDescriptor[];
  /** Public tools without a backend call: the embedded customer help (05-ki-zugang). */
  static_public_tools: string[];
}

export type { ConnectorReleaseScope } from "@comvenio/connector-contracts";

export interface PublishedRuntimeCatalog {
  release_scope: ConnectorReleaseScope;
  tools: PublishedRuntimeToolContract[];
  tool_names: string[];
  tool_count: number;
  tool_catalog_sha256: string;
  widget_resource_uris: string[];
  widget_contract_count: number;
  widget_catalog_sha256: string;
}

export interface PublishedRuntimeToolContract {
  name: string;
  title: string;
  description: string;
  required_scopes: OAuthScope[];
  risk_class:
    | "read"
    | "reversible_write"
    | "critical_write"
    | "agent_orchestration";
}

function includesClubAgent(releaseScope: ConnectorReleaseScope): boolean {
  return releaseScope === "club_agent_bridge_v1"
    || releaseScope === "full_connector_v1";
}

function clubAgentBridgeReleased(
  capabilities: readonly AgentCapabilityProjection[],
  environment: OAuthEnvironment,
): boolean {
  return capabilities.some((capability) =>
    environment !== "production"
    || Boolean(capability.release_id && capability.evidence_bundle_hash));
}

function publicCandidates(environment: OAuthEnvironment): PublicToolCandidate[] {
  const policy = new PublicAccessPolicy();
  return policy.list()
    .filter((contract) => contract.publication_state === "verified"
      && (environment === "development" || contract.availability === "all_environments"))
    .map((contract) => ({
      tool_name: contract.alias,
      resolver_alias: contract.alias,
      required_scopes: ["public.read"] as const,
      risk_class: "read" as const,
    }));
}

export function createRuntimeToolCatalog(
  environment: OAuthEnvironment,
  releaseScope: ConnectorReleaseScope = "personal_productivity_v1",
): RuntimeToolCatalog {
  return {
    public_tools: publicCandidates(environment),
    static_public_tools: [HELP_TOOL_NAME],
    protected_tools: [
      ...PROTECTED_TOOLS.map((tool) => ({
        tool_name: tool.tool_name,
        required_scopes: [...tool.required_scopes],
      })),
      ...(includesClubAgent(releaseScope)
        ? [{
          tool_name: CLUB_AGENT_PROTECTED_TOOL.tool_name,
          required_scopes: [...CLUB_AGENT_PROTECTED_TOOL.required_scopes],
        }]
        : []),
      ...(releaseScope === "full_connector_v1"
        ? [
            ...fullDomainProtectedToolDescriptors(environment),
            ...fullWidgetProtectedToolDescriptors(),
          ]
        : []),
    ],
  };
}

export function publishedRuntimeToolNames(
  environment: OAuthEnvironment,
  releaseScope: ConnectorReleaseScope = "personal_productivity_v1",
): string[] {
  const catalog = createRuntimeToolCatalog(environment, releaseScope);
  return [
    ...catalog.public_tools.map((tool) => tool.tool_name),
    ...catalog.static_public_tools,
    ...catalog.protected_tools.map((tool) => tool.tool_name),
  ].sort();
}

export function publishedWidgetResourceUris(
  releaseScope: ConnectorReleaseScope = "personal_productivity_v1",
): string[] {
  return [
    EVENT_CALENDAR_WIDGET_RESOURCE_URI,
    NEWS_WIDGET_RESOURCE_URI,
    ...(releaseScope === "full_connector_v1"
      ? [
          MEMBER_MANAGEMENT_WIDGET_RESOURCE_URI,
          BOOKING_OBJECT_WIDGET_RESOURCE_URI,
          CONFIRMATION_WIDGET_RESOURCE_URI,
        ]
      : []),
  ].sort();
}

export function publishedRuntimeCatalog(
  environment: OAuthEnvironment,
  releaseScope: ConnectorReleaseScope = "personal_productivity_v1",
): PublishedRuntimeCatalog {
  const runtimeCatalog = createRuntimeToolCatalog(environment, releaseScope);
  const publicTools: PublishedRuntimeToolContract[] = new PublicToolSubset({
    public_tools: runtimeCatalog.public_tools,
  }).list().map((tool) => ({
    name: tool.resolver_alias,
    title: tool.title,
    description: tool.description,
    required_scopes: ["public.read"],
    risk_class: "read",
  }));
  if (runtimeCatalog.static_public_tools.includes(HELP_TOOL_NAME)) {
    publicTools.push({
      name: HELP_TOOL_NAME,
      ...HELP_TOOL_COPY,
      required_scopes: ["public.read"],
      risk_class: "read",
    });
  }
  const protectedTools: PublishedRuntimeToolContract[] = [
    ...Object.entries(TOOL_COPY).map(([name, copy]) => ({
      name,
      ...copy,
      required_scopes: [...TOOL_SCOPES[name as keyof typeof TOOL_SCOPES]],
      risk_class: name === "cv_my_task_reminder_write"
        ? "reversible_write" as const
        : "read" as const,
    })),
    ...(includesClubAgent(releaseScope)
      ? [{
          name: CLUB_AGENT_PROTECTED_TOOL.tool_name,
          ...CLUB_AGENT_TOOL_COPY,
          required_scopes: ["club.read"] as OAuthScope[],
          risk_class: "agent_orchestration" as const,
        }]
      : []),
    ...(releaseScope === "full_connector_v1"
      ? [
          ...fullDomainReviewToolSummaries(environment),
          ...fullWidgetReviewToolSummaries(),
        ].map((tool) => ({
          name: tool.name,
          title: tool.title,
          description: tool.description,
          required_scopes: tool.required_scopes,
          risk_class: tool.risk_class,
        }))
      : []),
  ];
  const tools = [...publicTools, ...protectedTools]
    .sort((left, right) => left.name.localeCompare(right.name));
  const toolNames = tools.map((tool) => tool.name);
  const expectedToolNames = publishedRuntimeToolNames(environment, releaseScope);
  if (JSON.stringify(toolNames) !== JSON.stringify(expectedToolNames)) {
    throw new Error(
      "Der Runtime-Reviewkatalog driftet vom ausführbaren Toolkatalog.",
    );
  }
  const widgetResourceUris = publishedWidgetResourceUris(releaseScope);
  return {
    release_scope: releaseScope,
    tools,
    tool_names: toolNames,
    tool_count: toolNames.length,
    tool_catalog_sha256: createHash("sha256")
      .update(toolNames.join("\n"), "utf8")
      .digest("hex"),
    widget_resource_uris: widgetResourceUris,
    widget_contract_count: widgetResourceUris.length,
    widget_catalog_sha256: createHash("sha256")
      .update(widgetResourceUris.join("\n"), "utf8")
      .digest("hex"),
  };
}

export function createRuntimeAccessPolicy(
  environment: OAuthEnvironment,
  releaseScope: ConnectorReleaseScope = "personal_productivity_v1",
  jobFilesEnabled = false,
): PublicToolSubset {
  const catalog = createRuntimeToolCatalog(environment, releaseScope);
  // The K15 platform tools exist only with the uploads-and-jobs group; their
  // scopes feed the OAuth challenge, not the published review catalog.
  return new PublicToolSubset(jobFilesEnabled && releaseScope === "full_connector_v1"
    ? { ...catalog, protected_tools: [...catalog.protected_tools, ...JOB_FILE_PROTECTED_TOOLS] }
    : catalog);
}

function anonymousContext(context: RequestContext): RequestContext {
  return {
    ...context,
    subject_id: null,
    oauth_grant_id: null,
    club_id: null,
    department_id: null,
    scopes: ["public.read"],
    capability_version: null,
  };
}

function pathFor(alias: PublicResolverAlias, input: Record<string, unknown>, template: string): string {
  return template.replace(/\{([a-z_]+)\}/gu, (_match, key: string) => {
    const value = input[key];
    if (typeof value !== "string") throw new Error(`${alias}: Pfadparameter ${key} fehlt.`);
    return encodeURIComponent(value);
  });
}

function queryFor(alias: PublicResolverAlias, input: Record<string, unknown>): Record<string, string> | undefined {
  const query: Record<string, string> = {};
  if (alias === "public_events") {
    query.from = String(input.from);
    query.to = String(input.to);
    query.limit = String(input.limit);
  } else if (["public_training", "public_news"].includes(alias)) {
    query.limit = String(input.limit);
  } else if (alias === "public_department_news") {
    query.department_id = String(input.department_id);
    query.limit = String(input.limit);
  }
  return Object.keys(query).length ? query : undefined;
}

function widgetMetadata(alias: PublicResolverAlias, environment: OAuthEnvironment): Record<string, unknown> | undefined {
  if (alias === "public_events") {
    return eventCalendarToolMetadata(environment)._meta;
  }
  if (["public_news", "public_department_news"].includes(alias)) {
    return newsToolMetadata(environment)._meta;
  }
  return undefined;
}

function noAuthSecuritySchemes(): ToolSecurityScheme[] {
  return [{ type: "noauth" }];
}

function oauthSecuritySchemes(scopes: OAuthScope[]): ToolSecurityScheme[] {
  return [{ type: "oauth2", scopes: [...scopes] }];
}

function withSecurityMetadata(
  metadata: Record<string, unknown> | undefined,
  securitySchemes: ToolSecurityScheme[],
): Record<string, unknown> {
  return {
    ...(metadata ?? {}),
    securitySchemes: structuredClone(securitySchemes),
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function projectPublicWidgetModel(
  alias: PublicResolverAlias,
  parsed: Record<string, unknown>,
  redacted: JsonValue,
): JsonValue | null {
  const clubId = typeof parsed.club_id === "string" ? parsed.club_id : null;
  if (!clubId) return null;

  if (alias === "public_events") {
    const events = Array.isArray(redacted)
      ? redacted.filter((item) => {
        const value = record(item);
        return typeof value?.start === "string" && typeof value.end === "string";
      })
      : [];
    return z.json().parse(new EventCalendarWidgetProjector(new EventWidgetCapabilityPolicy([])).public({
      club: { club_id: clubId, name: "Verein", timezone: "Europe/Berlin" },
      range: { from: String(parsed.from), to: String(parsed.to) },
      source: events as JsonValue,
    }));
  }

  if (alias === "public_news" || alias === "public_department_news") {
    return z.json().parse(new NewsWidgetProjector(new NewsWidgetCapabilityPolicy([])).public({
      club: { club_id: clubId, name: "Verein", timezone: "Europe/Berlin" },
      source: redacted,
    }));
  }
  return null;
}

function safeText(value: JsonValue): string {
  const encoded = JSON.stringify(value);
  return encoded.length <= 80_000 ? encoded : JSON.stringify({ truncated: true });
}

function toMcpResult(result: ReturnType<typeof createProviderNeutralResult>): CallToolResult {
  if (result.structuredContent === null || typeof result.structuredContent !== "object"
    || Array.isArray(result.structuredContent)) {
    throw new Error("Das strukturierte Tool-Ergebnis muss ein Objekt sein.");
  }
  return {
    content: result.content,
    structuredContent: result.structuredContent as Record<string, unknown>,
    _meta: result._meta,
    ...(result.isError === undefined ? {} : { isError: result.isError }),
  };
}

async function executePublic(input: {
  alias: PublicResolverAlias;
  arguments: unknown;
  api_base_url: string;
  context: RequestContext;
}): Promise<CallToolResult> {
  const parsed = PUBLIC_INPUT_SCHEMAS[input.alias].parse(input.arguments) as Record<string, unknown>;
  const policy = new PublicAccessPolicy();
  const contract = policy.assertPublishable(input.alias);
  const context = policy.assertAnonymousContext(anonymousContext(input.context));
  const client = createComvenioApiClient({ gatewayBaseUrl: input.api_base_url });
  let response: JsonValue;
  try {
    response = await client.request({
      method: "GET",
      service: contract.service,
      path: pathFor(input.alias, parsed, contract.normalized_path_template),
      query: queryFor(input.alias, parsed),
      context,
    });
  } catch (error) {
    return policy.normalizeHiddenResource(error, context.request_id);
  }
  const expectedClubId = typeof parsed.club_id === "string" ? parsed.club_id : undefined;
  const redacted = new PublicResponseRedactor(policy).redact({
    alias: input.alias,
    response,
    request_id: context.request_id,
    expected_club_id: expectedClubId,
  });
  const widgetModel = projectPublicWidgetModel(input.alias, parsed, redacted);
  return toMcpResult(createProviderNeutralResult(
    context,
    widgetModel ?? { result: redacted },
    [{ type: "text", text: safeText(redacted) }],
  ));
}

function taskTimestamp(task: Record<string, unknown>): number | null {
  for (const key of ["due_date", "scheduled_start", "scheduled_end"] as const) {
    const value = task[key];
    if (typeof value !== "string") continue;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function projectMyTask(task: Record<string, JsonValue>): z.infer<typeof myTaskSchema> | null {
  const parsed = myTaskSchema.safeParse({
    id: task.id,
    title: task.title,
    description: typeof task.description === "string" ? task.description : null,
    status: typeof task.status === "string" ? task.status : null,
    priority: typeof task.priority === "string" ? task.priority : null,
    due_date: typeof task.due_date === "string" ? task.due_date : null,
    scheduled_start: typeof task.scheduled_start === "string" ? task.scheduled_start : null,
    scheduled_end: typeof task.scheduled_end === "string" ? task.scheduled_end : null,
  });
  return parsed.success ? parsed.data : null;
}

function filterMyTasks(input: {
  result: JsonValue;
  from: string;
  to: string;
  include_completed: boolean;
  limit: number;
  offset: number;
}): Record<string, JsonValue> {
  const resultRecord = record(input.result);
  const resultItems = resultRecord && Array.isArray(resultRecord.items)
    ? resultRecord.items
    : input.result;
  const source = Array.isArray(resultItems)
    ? resultItems.filter((item): item is Record<string, JsonValue> =>
      item !== null && typeof item === "object" && !Array.isArray(item))
    : [];
  const from = Date.parse(input.from);
  const to = Date.parse(input.to);
  let undated = 0;
  const matching = source.flatMap((task) => {
    const timestamp = taskTimestamp(task);
    if (timestamp === null) {
      undated++;
      return [];
    }
    if (task.status === "cancelled" || (!input.include_completed && task.status === "completed")) {
      return [];
    }
    if (timestamp < from || timestamp >= to) return [];
    const projected = projectMyTask(task);
    return projected ? [projected] : [];
  });
  matching.sort((left, right) =>
    (taskTimestamp(left) ?? Number.MAX_SAFE_INTEGER)
    - (taskTimestamp(right) ?? Number.MAX_SAFE_INTEGER)
    || left.id.localeCompare(right.id));
  const tasks = matching.slice(input.offset, input.offset + input.limit);
  const nextOffset = input.offset + tasks.length;
  const hasMore = nextOffset < matching.length;
  return {
    range: { from: input.from, to: input.to },
    tasks,
    total_count: matching.length,
    returned: tasks.length,
    has_more: hasMore,
    next_offset: hasMore ? nextOffset : null,
    truncated: hasMore,
    undated_tasks_excluded: undated,
  };
}

function projectTaskReminder(value: JsonValue): z.infer<typeof taskReminderResultSchema> {
  const source = record(value);
  const parsed = source
    ? taskReminderResultSchema.safeParse({
        id: source.id,
        task_id: source.task_id,
        reminder_at: source.reminder_at,
        comment: typeof source.comment === "string" ? source.comment : null,
      })
    : null;
  if (!parsed || !parsed.success) {
    throw new Error("Der Automation-Service hat keine gültige Reminder-Antwort geliefert.");
  }
  return parsed.data;
}

// Internal codes of these tools that have no public code of the same name.
const PROTECTED_PUBLIC_CODES: Record<string, string> = {
  function_not_found: "NOT_FOUND",
};

/**
 * Customer error of the club-agent and task tools: public code, cause and
 * next command from docs/fehler/katalog.json; the tool's own sentence stays as
 * `detail`, because it names the concrete case (e.g. a reminder in the past).
 */
function protectedToolError(
  context: RequestContext,
  code: string,
  text: string,
): CallToolResult {
  const candidate = PROTECTED_PUBLIC_CODES[code] ?? code.toUpperCase();
  const rendered = renderPublicError({
    code: isPublicErrorCode(candidate) ? candidate : "UNKNOWN_ERROR",
    lang: "de",
    request_id: context.request_id,
  });
  const [first, ...rest] = formatPublicError(rendered).split("\n");
  return {
    content: [{ type: "text", text: [first, `  ${text}`, ...rest].join("\n") }],
    structuredContent: {
      error: code,
      code: rendered.code,
      message: rendered.message,
      cause: rendered.cause,
      next_command: rendered.next_command,
      help: rendered.help,
      request_id: context.request_id,
      detail: text,
    },
    _meta: {
      request_id: context.request_id,
      ...(context.capability_version
        ? { capability_version: context.capability_version }
        : {}),
    },
    isError: true,
  };
}

/**
 * The run states of the ai-service (models/agent_function_run.py FUNCTION_RUN_STATES);
 * any other value is reported as "unknown", never repeated (review 1d99d385).
 */
const RUN_STATES: ReadonlySet<string> = new Set(["pending", "awaiting_approval", "running", "succeeded", "failed", "rejected", "expired"]);

/** Agent-Funktionen K2 (Strang 02 §11): one MCP tool per released function of the MCP channel.
 *
 * `tools/list` follows GET /functions?channel=mcp at connection time — a new function needs no
 * MCP release. A call is POST /functions/{id}/runs; the server checks rights, schema and
 * approval, and a function that needs an approval returns its direct link (decided in the
 * web/app only, D-AF-16). A schema that cannot be expressed is left out (fail-closed).
 */
export function agentFunctionToolName(capabilityId: string): string {
  return `cv_fn_${capabilityId.replace(/\./gu, "_")}`.slice(0, 64);
}

export function agentFunctionScope(riskLevel: number): OAuthScope {
  return riskLevel >= 1 ? "club.write" : "club.read";
}

// zod schema per function input schema (its full JSON is the key, so equal keys mean
// equal schemas); null for a schema that cannot be expressed. Shared across requests so
// that tools/list converts each one once (schema-cache.ts).
const AGENT_FUNCTION_SCHEMAS = new BoundedCache<string, z.ZodType | null>(256);

function agentFunctionSchema(inputSchema: Record<string, unknown>): z.ZodType | null {
  return AGENT_FUNCTION_SCHEMAS.getOrCreate(JSON.stringify(inputSchema), () => {
    try {
      return z.fromJSONSchema(structuredClone(inputSchema) as Parameters<typeof z.fromJSONSchema>[0]);
    } catch {
      return null;
    }
  });
}

function registerAgentFunctionTools(input: {
  server: McpServer;
  functions: readonly AgentFunctionDescriptor[];
  club_id: string;
  context: RequestContext;
  public_origin: string;
  advertised_security_schemes: Map<string, readonly ToolSecurityScheme[]>;
  call: (capabilityId: string, body: JsonValue) => Promise<JsonValue>;
}): string[] {
  const registered: string[] = [];
  for (const fn of input.functions) {
    const schema = agentFunctionSchema(fn.input_schema);
    if (!schema) continue;
    const name = agentFunctionToolName(fn.capability_id);
    if (registered.includes(name)) continue;
    const scope = agentFunctionScope(fn.risk_level);
    const securitySchemes = oauthSecuritySchemes([scope]);
    input.advertised_security_schemes.set(name, securitySchemes);
    registerAppTool(input.server, name, {
      title: fn.title,
      description: fn.approval_required
        ? `${fn.description} Braucht eine Freigabe in Web oder App; das Werkzeug gibt den Link zurück.`
        : fn.description,
      inputSchema: schema,
      _meta: withSecurityMetadata(undefined, securitySchemes),
      annotations: {
        readOnlyHint: fn.risk_level === 0,
        destructiveHint: fn.approval_required,
        idempotentHint: false,
        openWorldHint: false,
      },
    }, async (arguments_) => {
      if (!input.context.scopes.includes(scope)) {
        return insufficientScopeToolResult({
          public_origin: input.public_origin,
          required_scopes: [scope],
          context: input.context,
        });
      }
      try {
        const run = record(await input.call(fn.capability_id, { args: arguments_ as JsonValue }));
        // Only a state word passes, and only a run that succeeded keeps its summary: a
        // failed, cancelled, blocked or unknown run carries no free service text, neither
        // as error nor as a summary about it (reviews b729144d, f5c3a812). The reason is
        // in the run in Web or App.
        const rawState = typeof run?.state === "string" ? run.state : "unknown";
        const state = RUN_STATES.has(rawState) ? rawState : "unknown";
        const succeeded = state === "succeeded";
        const approval = record(run?.approval ?? null);
        // BUG 7b331d46 (review 4a8506f4): the link only as an https link into Comvenio.
        const approvalUrl = publicApprovalUrl(approval?.approval_url);
        const summary = succeeded && typeof run?.result_summary === "string" ? run.result_summary : null;
        const output = {
          run_id: publicRunId(run?.id),
          state,
          result_summary: summary,
          approval_url: approvalUrl,
          error: typeof run?.error === "string" || state === "failed" ? "run_failed" : null,
        };
        const text = approvalUrl
          ? `Die Funktion braucht eine Freigabe. Entscheide in Web oder App: ${approvalUrl}`
          : succeeded
            ? summary ?? "Erledigt."
            : output.error
              ? "Die Funktion ist fehlgeschlagen. Den Grund siehst du am Lauf in Web oder App."
              : `Stand: ${state}`;
        return toMcpResult(createProviderNeutralResult(input.context, output, [{ type: "text", text }]));
      } catch (error) {
        if (isConnectorError(error)) {
          const codes: Record<string, [string, string]> = {
            PERMISSION_DENIED: ["permission_denied", "Diese Funktion darfst du im aktuellen Verein nicht ausführen."],
            NOT_FOUND: ["function_not_found", "Diese Funktion ist nicht verfügbar."],
            VALIDATION_FAILED: ["validation_failed", "Die Angaben passen nicht zur Funktion."],
            CONFLICT: ["conflict", "Dieser Aufruf widerspricht einem früheren mit demselben Schlüssel."],
            RATE_LIMITED: ["rate_limited", "Der Club-Agent ist vorübergehend ausgelastet."],
          };
          if (error.code === "SCOPE_REQUIRED" && error.required_scope) {
            return insufficientScopeToolResult({
              public_origin: input.public_origin,
              required_scopes: error.required_scopes ?? [error.required_scope],
              context: input.context,
            });
          }
          const mapped = codes[error.code];
          if (mapped) return protectedToolError(input.context, mapped[0], mapped[1]);
        }
        throw error;
      }
    });
    registered.push(name);
  }
  return registered;
}

// The public tools of an environment: static catalog data, the same for every request
// (only their registration with its handler stays per request). Frozen, as it is shared.
const PUBLIC_TOOL_DESCRIPTORS = new Map<OAuthEnvironment, readonly PublicToolDescriptor[]>();

function publicToolDescriptors(environment: OAuthEnvironment): readonly PublicToolDescriptor[] {
  let descriptors = PUBLIC_TOOL_DESCRIPTORS.get(environment);
  if (!descriptors) {
    descriptors = deepFreeze(new PublicToolSubset({ public_tools: publicCandidates(environment) }).list());
    PUBLIC_TOOL_DESCRIPTORS.set(environment, descriptors);
  }
  return descriptors;
}

export function createRuntimeServer(input: {
  environment: OAuthEnvironment;
  api_base_url: string;
  /** AUTH_SERVICE_BASE_URL; DEV-only actions check it with api_base_url (dev-personas-kennwort v1 § 2.3). */
  auth_base_url?: string;
  public_origin: string;
  context: StatelessTransportContext;
  club_agent_capabilities?: readonly AgentCapabilityProjection[];
  club_agent_functions?: readonly AgentFunctionDescriptor[];
  domain_state_store: DomainStateStore;
  release_scope?: ConnectorReleaseScope;
  /** Uploads and jobs (K15); null or absent while the configuration group is off. */
  job_files?: JobFilePlatform | null;
}): McpServer {
  const server = new McpServer({ name: "comvenio-mcp-server", version: "1.0.0" });
  // Before the first tool: no tool error passes by the reviewed boundary (BUG b1c53c74).
  guardToolErrors(server, { context: input.context.request, public_origin: input.public_origin });
  const advertisedSecuritySchemes = new Map<string, readonly ToolSecurityScheme[]>();
  registerEventCalendarWidgetResource(server, input.environment);
  registerNewsWidgetResource(server, input.environment);
  const releaseScope = input.release_scope ?? "personal_productivity_v1";
  const clubAgentReleased = includesClubAgent(releaseScope)
    && clubAgentBridgeReleased(
      input.club_agent_capabilities ?? [],
      input.environment,
    );
  if (releaseScope === "full_connector_v1") {
    registerMemberManagementWidgetResource(server, input.environment);
    registerBookingObjectWidgetResource(server, input.environment);
    registerConfirmationWidgetResource(server, input.environment);
  }
  const publicDescriptors = publicToolDescriptors(input.environment);
  let domainTools: DomainToolSummary[] = [];
  for (const descriptor of publicDescriptors) {
    const alias = descriptor.resolver_alias;
    const securitySchemes = noAuthSecuritySchemes();
    advertisedSecuritySchemes.set(alias, securitySchemes);
    const metadata = widgetMetadata(alias, input.environment);
    registerAppTool(server, alias, {
      title: descriptor.title,
      description: descriptor.description,
      inputSchema: PUBLIC_INPUT_SCHEMAS[alias],
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: withSecurityMetadata(metadata, securitySchemes),
    }, async (arguments_) => executePublic({
      alias,
      arguments: arguments_,
      api_base_url: input.api_base_url,
      context: input.context.request,
    }));
  }
  // Public customer documentation for assistants, in every release scope (05-ki-zugang).
  registerHelpTool({
    server,
    context: input.context.request,
    advertised_security_schemes: advertisedSecuritySchemes,
    with_security_metadata: (schemes) => withSecurityMetadata(undefined, schemes),
  });

  if (
    input.context.provider_request.authenticated
    && input.context.capability_snapshot
    && input.context.request.scopes.includes("club.read")
  ) {
    const clubId = input.context.request.club_id;
    const backendActorToken = input.context.backend_actor_token;
    const grantedScopes = new Set(input.context.request.scopes);
    let personalTaskToolsAvailable = false;
    let clubAgentToolAvailable = false;
    const scopesGranted = (scopes: readonly OAuthScope[]): boolean =>
      scopes.every((scope) => grantedScopes.has(scope));
    const availableActionSummaries = () => [
      ...publicDescriptors.map((tool) => ({
        name: tool.resolver_alias,
        title: tool.title,
        description: tool.description,
        required_scopes: ["public.read"] as OAuthScope[],
        scope_granted: true,
        read_only: true,
      })),
      ...Object.entries(TOOL_COPY)
        .filter(([name]) =>
          !["cv_my_tasks_read", "cv_my_task_reminder_write"].includes(name)
          || personalTaskToolsAvailable)
        .map(([name, copy]) => {
          const requiredScopes = TOOL_SCOPES[
            name as keyof typeof TOOL_SCOPES
          ];
          return {
            name,
            ...copy,
            required_scopes: [...requiredScopes],
            scope_granted: scopesGranted(requiredScopes),
            read_only: name !== "cv_my_task_reminder_write",
          };
        }),
      ...(clubAgentToolAvailable
        ? [{
            name: CLUB_AGENT_PROTECTED_TOOL.tool_name,
            ...CLUB_AGENT_TOOL_COPY,
            required_scopes: ["club.read"] as OAuthScope[],
            scope_granted: true,
            read_only: false,
          }]
        : []),
      ...domainTools.map((tool) => ({
        ...tool,
        required_scopes: [...tool.required_scopes],
        scope_granted: scopesGranted(tool.required_scopes),
      })),
    ].sort((left, right) => left.name.localeCompare(right.name));
    const clubReadSecuritySchemes = oauthSecuritySchemes(["club.read"]);
    advertisedSecuritySchemes.set("cv_whoami_read", clubReadSecuritySchemes);
    registerAppTool(server, "cv_whoami_read", {
      ...TOOL_COPY.cv_whoami_read,
      inputSchema: noInputSchema,
      _meta: withSecurityMetadata(undefined, clubReadSecuritySchemes),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async () => {
      const output = {
        club_id: input.context.request.club_id,
        department_id: input.context.request.department_id,
        provider: input.context.request.provider,
        scopes: input.context.request.scopes,
        capability_version: input.context.request.capability_version,
      } satisfies Record<string, JsonValue>;
      return toMcpResult(createProviderNeutralResult(input.context.request, output, [{
        type: "text",
        text: "Deine Comvenio-Verbindung ist aktiv und an den ausgewählten Verein gebunden.",
      }]));
    });

    advertisedSecuritySchemes.set("cv_permissions_explain_read", clubReadSecuritySchemes);
    registerAppTool(server, "cv_permissions_explain_read", {
      ...TOOL_COPY.cv_permissions_explain_read,
      inputSchema: noInputSchema,
      _meta: withSecurityMetadata(undefined, clubReadSecuritySchemes),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async () => {
      if (!clubId) throw new Error("Der OAuth-Grant enthält keinen gebundenen Verein.");
      const explanation = new PermissionsExplainTool().execute(
        {
          club_id: clubId,
          ...(input.context.request.department_id
            ? { department_id: input.context.request.department_id }
            : {}),
        },
        input.context.request,
        input.context.capability_snapshot!,
      );
      const output = {
        club_id: explanation.structuredContent.club_id,
        department_ids: explanation.structuredContent.department_ids,
        capability_version: explanation.structuredContent.capability_version,
        generated_at: explanation.structuredContent.generated_at,
        backend_permissions: {
          allowed: explanation.structuredContent.allowed_capabilities,
          denied: explanation.structuredContent.denied_capabilities,
        },
        available_actions: availableActionSummaries(),
        granted_scopes: [...grantedScopes].sort(),
      } satisfies Record<string, JsonValue>;
      return toMcpResult(createProviderNeutralResult(
        input.context.request,
        output,
        [{
          type: "text",
          text: "Backend-Rechte und tatsächlich verfügbare MCP-Aktionen sind getrennt ausgewiesen. Nur available_actions können in dieser Verbindung aufgerufen werden; scope_granted=false bedeutet, dass der Aufruf zuerst einen OAuth-Step-up auslöst.",
        }],
      ));
    });

    advertisedSecuritySchemes.set("cv_schema_read", clubReadSecuritySchemes);
    registerAppTool(server, "cv_schema_read", {
      ...TOOL_COPY.cv_schema_read,
      inputSchema: noInputSchema,
      _meta: withSecurityMetadata(undefined, clubReadSecuritySchemes),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async () => {
      const tools = availableActionSummaries();
      return toMcpResult(createProviderNeutralResult(input.context.request, {
        tools,
        granted_scopes: [...grantedScopes].sort(),
      }, [{
        type: "text",
        text: `${tools.length} Aktionen sind in diesem Verbindungskontext verfügbar.`,
      }]));
    });

    if (clubId && backendActorToken) {
      const taskReadSecuritySchemes = oauthSecuritySchemes(["task.read"]);
      const apiClient = createComvenioApiClient({
        gatewayBaseUrl: input.api_base_url,
        accessToken: backendActorToken,
      });
      const tasks = new TaskToolSet({
        client: apiClient,
      });
      personalTaskToolsAvailable = tasks.listVisible({
        context: input.context.request,
        capability_snapshot: input.context.capability_snapshot,
        provider_tool_updates: "dynamic",
      }).some((definition) => definition.action_id === "cai.task.01.list");
      if (releaseScope === "full_connector_v1") {
        const domainRuntime = registerFullDomainRuntime({
          server,
          client: apiClient,
          context: input.context.request,
          capability_snapshot: input.context.capability_snapshot,
          environment: input.environment,
          public_origin: input.public_origin,
          state_store: input.domain_state_store,
          advertised_security_schemes: advertisedSecuritySchemes,
          job_files: input.job_files ?? null,
          upstreams: { api_base_url: input.api_base_url, auth_base_url: input.auth_base_url },
        });
        const jobFileTools = domainRuntime.job_binding
          ? registerJobFileTools({
              server,
              context: input.context.request,
              public_origin: input.public_origin,
              binding: domainRuntime.job_binding,
              advertised_security_schemes: advertisedSecuritySchemes,
              environment: input.environment,
            })
          : [];
        const widgetRuntime = registerFullWidgetRuntime({
          server,
          client: apiClient,
          context: input.context.request,
          capability_snapshot: input.context.capability_snapshot,
          environment: input.environment,
          public_origin: input.public_origin,
          available_domain_tool_names: new Set(
            domainRuntime.tools.map((tool) => tool.name),
          ),
          advertised_security_schemes: advertisedSecuritySchemes,
        });
        domainTools = [
          ...widgetRuntime.tools,
          ...domainRuntime.tools,
          ...jobFileTools,
        ].sort((left, right) => left.name.localeCompare(right.name));
      }
      if (clubAgentReleased) {
        clubAgentToolAvailable = true;
        advertisedSecuritySchemes.set(
          CLUB_AGENT_PROTECTED_TOOL.tool_name,
          clubReadSecuritySchemes,
        );
        registerAppTool(server, CLUB_AGENT_PROTECTED_TOOL.tool_name, {
          ...CLUB_AGENT_TOOL_COPY,
          inputSchema: clubAgentConversationSchema,
          outputSchema: clubAgentConversationOutputSchema,
          _meta: withSecurityMetadata(undefined, clubReadSecuritySchemes),
          annotations: {
            readOnlyHint: false,
            destructiveHint: false,
            idempotentHint: false,
            openWorldHint: true,
          },
        }, async (arguments_) => {
          const parsed = clubAgentConversationSchema.parse(arguments_);
          try {
            const response = clubAgentUpstreamSchema.parse(
              await apiClient.request<JsonValue>({
                method: "POST",
                service: "ai",
                path: "/chat/",
                query: { streaming: "false" },
                // A club agent turn can call tools; 15 s cut normal turns off (K2).
                timeout_ms: 90_000,
                body: {
                  message: parsed.message,
                  club_id: clubId,
                  context_type: "club_agent_dm",
                  surface: "mcp",
                  ...(parsed.session_id ? { session_id: parsed.session_id } : {}),
                },
                context: input.context.request,
              }),
            );
            const output = {
              session_id: response.session_id,
              response: response.response,
              ...clubAgentRefs(response),
            } satisfies z.input<typeof clubAgentConversationOutputSchema>;
            return toMcpResult(createProviderNeutralResult(
              input.context.request,
              output,
              [{ type: "text", text: response.response }],
            ));
          } catch (error) {
            if (isConnectorError(error)) {
              if (error.code === "PERMISSION_DENIED") {
                return protectedToolError(
                  input.context.request,
                  "permission_denied",
                  "Der Club-Agent ist in deinem aktuellen Vereins- und Rechtekontext nicht verfügbar.",
                );
              }
              if (error.code === "CONFLICT") {
                return protectedToolError(
                  input.context.request,
                  "club_agent_not_ready",
                  "Der Club-Agent ist für diesen Verein noch nicht vollständig eingerichtet.",
                );
              }
              if (error.code === "RATE_LIMITED") {
                return protectedToolError(
                  input.context.request,
                  "rate_limited",
                  "Der Club-Agent ist vorübergehend ausgelastet. Bitte versuche es später erneut.",
                );
              }
              if (error.code === "VALIDATION_FAILED") {
                return protectedToolError(
                  input.context.request,
                  "validation_failed",
                  "Die Anfrage an den Club-Agenten konnte nicht verarbeitet werden.",
                );
              }
              if (error.code === "NOT_FOUND") {
                return protectedToolError(
                  input.context.request,
                  "not_found",
                  "Zu dieser session_id gibt es keine Unterhaltung mit dem Club-Agenten; beginne eine neue ohne session_id.",
                );
              }
              if (error.code === "UPSTREAM_TIMEOUT") {
                return protectedToolError(
                  input.context.request,
                  "upstream_timeout",
                  "Der Club-Agent hat nicht rechtzeitig geantwortet; die Nachricht kann trotzdem angekommen sein. Sende sie nicht ungeprüft ein zweites Mal.",
                );
              }
            }
            throw error;
          }
        });
      }
      if (includesClubAgent(releaseScope)) {
        registerAgentFunctionTools({
          server,
          functions: input.club_agent_functions ?? [],
          club_id: clubId,
          context: input.context.request,
          public_origin: input.public_origin,
          advertised_security_schemes: advertisedSecuritySchemes,
          call: (capabilityId, body) => apiClient.request<JsonValue>({
            method: "POST",
            service: "ai",
            path: `/club-agents/${encodeURIComponent(clubId)}/functions/${encodeURIComponent(capabilityId)}/runs`,
            body,
            context: input.context.request,
          }),
        });
      }
      if (personalTaskToolsAvailable) {
        advertisedSecuritySchemes.set("cv_my_tasks_read", taskReadSecuritySchemes);
        registerAppTool(server, "cv_my_tasks_read", {
          ...TOOL_COPY.cv_my_tasks_read,
          inputSchema: myTasksSchema,
          outputSchema: myTasksOutputSchema,
          _meta: withSecurityMetadata(undefined, taskReadSecuritySchemes),
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        }, async (arguments_) => {
          const parsed = myTasksSchema.parse(arguments_);
          if (!input.context.request.scopes.includes("task.read")) {
            return insufficientScopeToolResult({
              public_origin: input.public_origin,
              required_scopes: ["task.read"],
              context: input.context.request,
            });
          }
          try {
            const result = await tasks.execute({
              action_id: "cai.task.01.list",
              input: {
                club_id: clubId,
                operation: "mine",
                limit: 100,
                offset: 0,
              },
              context: input.context.request,
              capability_snapshot: input.context.capability_snapshot,
            });
            const output = {
              club_id: clubId,
              ...filterMyTasks({
                result: result.result,
                from: parsed.from,
                to: parsed.to,
                include_completed: parsed.include_completed,
                limit: parsed.limit,
                offset: parsed.offset,
              }),
            } satisfies Record<string, JsonValue>;
            return toMcpResult(createProviderNeutralResult(
              input.context.request,
              output,
              [{ type: "text", text: safeText(output) }],
            ));
          } catch (error) {
            if (isConnectorError(error) && error.code === "SCOPE_REQUIRED") {
              return insufficientScopeToolResult({
                public_origin: input.public_origin,
                required_scopes: [error.required_scope ?? "task.read"],
                context: input.context.request,
              });
            }
            throw error;
          }
        });
      }

      if (personalTaskToolsAvailable) {
        const taskReminderSecuritySchemes = oauthSecuritySchemes(["task.read"]);
        advertisedSecuritySchemes.set(
          "cv_my_task_reminder_write",
          taskReminderSecuritySchemes,
        );
        registerAppTool(server, "cv_my_task_reminder_write", {
          ...TOOL_COPY.cv_my_task_reminder_write,
          inputSchema: taskReminderSchema,
          outputSchema: taskReminderOutputSchema,
          _meta: withSecurityMetadata(undefined, taskReminderSecuritySchemes),
          annotations: {
            readOnlyHint: false,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        }, async (arguments_) => {
          const parsed = taskReminderSchema.parse(arguments_);
          if (!input.context.request.scopes.includes("task.read")) {
            return insufficientScopeToolResult({
              public_origin: input.public_origin,
              required_scopes: ["task.read"],
              context: input.context.request,
            });
          }

          try {
            if (parsed.operation === "list") {
              const response = await apiClient.request<JsonValue>({
                method: "GET",
                service: "automation",
                path: (
                  `/custom_reminders/task/`
                  + encodeURIComponent(parsed.task_id)
                ),
                context: input.context.request,
              });
              if (!Array.isArray(response) || response.length > 1) {
                throw new Error(
                  "Der Automation-Service hat keine gültige Reminder-Liste geliefert.",
                );
              }
              const output = {
                operation: "list",
                task_id: parsed.task_id,
                reminders: response.map(projectTaskReminder),
              } satisfies z.infer<typeof taskReminderOutputSchema>;
              return toMcpResult(createProviderNeutralResult(
                input.context.request,
                output,
                [{
                  type: "text",
                  text: output.reminders.length
                    ? "Deine persönliche Aufgaben-Erinnerung ist gespeichert."
                    : "Für diese Aufgabe ist keine persönliche Erinnerung gespeichert.",
                }],
              ));
            }

            if (parsed.operation === "set") {
              if (Date.parse(parsed.reminder_at) <= Date.now()) {
                return protectedToolError(
                  input.context.request,
                  "validation_failed",
                  "Der Erinnerungszeitpunkt muss in der Zukunft liegen.",
                );
              }
              const response = await apiClient.request<JsonValue>({
                method: "POST",
                service: "automation",
                path: "/custom_reminders/task",
                body: {
                  task_id: parsed.task_id,
                  reminder_at: parsed.reminder_at,
                  ...(parsed.comment ? { comment: parsed.comment } : {}),
                },
                context: input.context.request,
              });
              const output = {
                operation: "set",
                task_id: parsed.task_id,
                reminder: projectTaskReminder(response),
              } satisfies z.infer<typeof taskReminderOutputSchema>;
              return toMcpResult(createProviderNeutralResult(
                input.context.request,
                output,
                [{
                  type: "text",
                  text: "Deine persönliche Aufgaben-Erinnerung wurde gespeichert.",
                }],
              ));
            }

            await apiClient.request({
              method: "DELETE",
              service: "automation",
              path: (
                `/custom_reminders/task/by-task/`
                + encodeURIComponent(parsed.task_id)
              ),
              context: input.context.request,
            });
            const output = {
              operation: "delete",
              task_id: parsed.task_id,
              reminder: null,
            } satisfies z.infer<typeof taskReminderOutputSchema>;
            return toMcpResult(createProviderNeutralResult(
              input.context.request,
              output,
              [{
                type: "text",
                text: "Deine persönliche Aufgaben-Erinnerung wurde gelöscht.",
              }],
            ));
          } catch (error) {
            if (isConnectorError(error) && error.code === "SCOPE_REQUIRED") {
              return insufficientScopeToolResult({
                public_origin: input.public_origin,
                required_scopes: [error.required_scope ?? "task.read"],
                context: input.context.request,
              });
            }
            if (isConnectorError(error) && error.code === "PERMISSION_DENIED") {
              return protectedToolError(
                input.context.request,
                "permission_denied",
                "Die Aufgabe ist in deinem aktuellen Vereins- und Rechtekontext nicht verfügbar.",
              );
            }
            if (isConnectorError(error) && error.code === "NOT_FOUND") {
              return protectedToolError(
                input.context.request,
                "not_found",
                "Die Aufgabe oder Erinnerung wurde nicht gefunden.",
              );
            }
            // list only reads: an unanswered list is a read error, not an unknown write (review b729144d).
            return publicToolError(input.context.request, input.public_origin, error, parsed.operation === "list" ? "read" : "write");
          }
        });
      }
    }
  }
  installToolSecuritySchemeProjection(server, advertisedSecuritySchemes);
  return server;
}
