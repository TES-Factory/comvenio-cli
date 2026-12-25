import { actionToolName, DEVELOPMENT_ONLY_ACTION_IDS, developmentUpstreamsHold, type DomainUpstreams } from "./development-only.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";

import type {
  CapabilitySnapshot,
  OAuthEnvironment,
} from "@comvenio/auth";
import { isUnreadableSuccess, type ComvenioApiClient } from "@comvenio/comvenio-client";
import {
  ACTION_CONFIRM_INPUT_SCHEMA,
  CLI_UPDATE_REQUIRED,
  CONFIRMATION_WIDGET_SCHEMA,
  PERSON_BY_EFFECTS,
  cliStopsForPerson,
  createConnectorError,
  createProviderNeutralResult,
  isConnectorError,
  leftToPerson,
  type ImageContent,
  type JsonValue,
  type OAuthScope,
  type RequestContext,
} from "@comvenio/connector-contracts";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import {
  confirmationMatchHash,
  type DomainStateStore,
} from "./domain-state-store.ts";
import { HELP_TOOL_HINT } from "./help-tool.ts";
import type {
  JobFilePlatform,
  JobFileRequestBinding,
} from "./jobs/platform.ts";
import { fieldNotSavedResult, publicToolError, savedResponseUnreadable } from "./public-tool-error.ts";
import { fieldNotSavedError, notSavedFields } from "./field-not-saved.ts";
import { BoundedCache, memoizeByIdentity } from "./schema-cache.ts";
import type { ToolSecurityScheme } from "./tool-security-schemes.ts";
import {
  ConfirmationWidgetCapabilityPolicy,
  hasWriteAuthority,
} from "./widgets/confirmation/policy.ts";
import {
  ConfirmationWidgetProjector,
} from "./widgets/confirmation/projector.ts";
import {
  confirmationActionToolMetadata,
  confirmationToolMetadata,
} from "./widgets/confirmation/resource.ts";
import {
  K7_ACTION_DEFINITIONS,
  K7_ACTION_SCHEMAS,
  createK7ToolSets,
} from "./tools/identity-club-member-team-role/index.ts";
import {
  EventConfirmationPolicy,
  K8_ACTION_DEFINITIONS,
  K8_ACTION_SCHEMAS,
  createK8ToolSets,
} from "./tools/event-plan/index.ts";
import {
  AgendaActionPolicy,
  K9_ACTION_DEFINITIONS,
  K9_ACTION_SCHEMAS,
  createK9ToolSets,
} from "./tools/meeting-tournament/index.ts";
import {
  AvailabilityContract,
  BookingConflictPolicy,
  K10_ACTION_DEFINITIONS,
  K10_ACTION_SCHEMAS,
  createK10ToolSets,
} from "./tools/booking-object-task/index.ts";
import {
  K11_ACTION_DEFINITIONS,
  K11_ACTION_SCHEMAS,
  SupplyChangeConfirmationPolicy,
  createK11ToolSets,
} from "./tools/supply-menu-shopping/index.ts";
import {
  ContentChangeConfirmationPolicy,
  K12_ACTION_DEFINITIONS,
  K12_ACTION_SCHEMAS,
  createK12ToolSets,
} from "./tools/content-homepage-news-data/index.ts";
import {
  K13_ACTION_DEFINITIONS,
  K13_ACTION_SCHEMAS,
  SponsorConfirmationPolicy,
  createK13ToolSet,
} from "./tools/sponsor-marketing/index.ts";
import {
  FinanceConfirmationPolicy,
  K14_ACTION_DEFINITIONS,
  K14_ACTION_SCHEMAS,
  createK14ToolSet,
} from "./tools/finance/index.ts";

import { K7_ACTION_HANDLERS } from "./tools/identity-club-member-team-role/handlers.ts";
import { hasK8OperationHandler } from "./tools/event-plan/handlers.ts";
import { hasK9OperationHandler } from "./tools/meeting-tournament/handlers.ts";
import { hasK10OperationHandler } from "./tools/booking-object-task/handlers.ts";
import { hasK11OperationHandler } from "./tools/supply-menu-shopping/handlers.ts";
import { hasK12OperationHandler } from "./tools/content-homepage-news-data/handlers.ts";
import { hasK13OperationHandler } from "./tools/sponsor-marketing/handlers.ts";
import { hasK14OperationHandler, isAnswerWithheld } from "./tools/finance/handlers.ts";
import { auditUnknownOutcome, storedAuditExtendResult, storedAuditLinkResult } from "./tools/finance/audit-link.ts";

type ActionRisk = "read" | "reversible_write" | "critical_write";

interface DomainOperation {
  operation: string;
  required_scopes: readonly OAuthScope[];
  risk_class: ActionRisk;
  execution_gate: string;
  external_effect?: "none" | "comvenio_private" | "comvenio_public" | "third_party";
  permission_policy?: unknown;
  backend_routes?: readonly unknown[];
}

interface DomainDefinition {
  action_id: string;
  domain: string;
  source_action: string;
  source_path?: string;
  permission_policy?: unknown;
  backend_routes?: readonly unknown[];
  publication_state: "implemented" | "blocked";
  blocker: string | null;
  required_scopes?: readonly OAuthScope[];
  risk_class?: ActionRisk;
  execution_gate?: string;
  operations?: Readonly<Record<string, DomainOperation>>;
}

interface DomainSchemaContract {
  input: z.ZodType;
  output: z.ZodType;
}

interface DomainToolSet {
  listVisible(input: {
    context: RequestContext;
    capability_snapshot: CapabilitySnapshot | null;
    provider_tool_updates: "dynamic";
  }): DomainDefinition[];
  execute(input: {
    action_id: never;
    input: unknown;
    context: RequestContext;
    capability_snapshot: CapabilitySnapshot | null;
    bound?: Record<string, JsonValue>;
    /** The call's idempotency key; a tool set may form a service key from it (festival-announcement v1.1 § 8). */
    idempotency_key?: string | null;
  }): Promise<Record<string, JsonValue>>;
  /** K7: the read before a critical preview and what its confirmation binds (homepage-geruest-modus v2.3 § 4.1). */
  prepareConfirmation?(input: {
    action_id: never;
    input: unknown;
    context: RequestContext;
    capability_snapshot: CapabilitySnapshot | null;
  }): Promise<{ safe_summary: string; bound: Record<string, JsonValue> } | undefined>;
}

interface DomainMutationRequest {
  definition: { action_id: string };
  operation?: { operation: string };
  input: JsonValue;
  context: RequestContext;
  /** Checked before a repeat is answered with the stored result (event-anfrage v1.2 § 4). */
  replay_guard?: () => Promise<void>;
}

/** The phase a tool call reached: set once it hands a write to the backend or starts a job. */
interface DomainCallPhase {
  write_dispatched: boolean;
  /** Set once a write request of this call (any method but GET) came back successful. */
  write_step_succeeded?: boolean;
  /**
   * Set once the write coordinator holds the result of this call's write: the handler returned
   * (every write request of it was answered with 2xx) and the result is stored under the key, or
   * a repeat met that stored result. A failure after this point — the tool set's check of the
   * answer against the output schema — is no unknown outcome but SAVED_RESPONSE_UNREADABLE
   * (decision 2026-12-11). `saved_id` is the id of the saved object where it is certain.
   */
  saved?: { saved_id: string | null };
  /** Set once a POST of this call came back with 2xx: a repeat of the write would create again. */
  write_created?: boolean;
  /** The id of what the last POST of this call created, where its answer names it as a UUID. */
  created_id?: string;
  /** Set when a write request came back with 2xx but no readable JSON (isUnreadableSuccess). */
  unreadable_write?: boolean;
  /**
   * Set when the write was answered with 2xx but reading back did not show these sent fields
   * (homepage-datenanker v1.5.3): FIELD_NOT_SAVED, the change counts as not saved, no lock.
   */
  not_saved?: { fields: string[]; created_id: string | null };
}

interface DomainCallSafety {
  action_id: string;
  operation: string;
  idempotency_key: string | null;
  /** The checked input of the call; the job starter compares a held job against it. */
  input: JsonValue;
  phase: DomainCallPhase;
}

interface PendingDomainConfirmation {
  preview_id: string;
  subject_id: string;
  club_id: string;
  capability_version: string;
  action_id: string;
  tool_name: string;
  operation: string;
  input: JsonValue;
  idempotency_key: string;
  expires_at: number;
}

export interface DomainToolSummary extends Record<string, JsonValue> {
  name: string;
  title: string;
  description: string;
  required_scopes: OAuthScope[];
  read_only: boolean;
  risk_class: ActionRisk;
}

export interface DomainRuntimeRegistration {
  tools: DomainToolSummary[];
  blocked_action_ids: string[];
  /** Jobs and files bound to this request; null while the uploads-and-jobs group is off. */
  job_binding: JobFileRequestBinding | null;
}

export const FULL_CONNECTOR_REPLACEMENTS = Object.freeze({
  "cai.login.01.login_token": "oauth_connect",
  "cai.logout.01.logout": "oauth_disconnect",
  "cai.club.01.info": "cv_whoami_read",
  "cai.role.15.effective": "cv_permissions_explain_read",
});

const DOMAIN_LABELS: Record<string, string> = {
  whoami: "Verbindung",
  club: "Verein",
  member: "Mitglieder",
  team: "Teams",
  role: "Rollen",
  event: "Veranstaltungen",
  plan: "Lagepläne",
  meeting: "Sitzungen",
  tournament: "Turniere",
  booking: "Buchungen",
  object: "Objekte",
  task: "Aufgaben",
  recipe: "Rezepte",
  ingredient: "Zutaten",
  "ingredient-category": "Zutatenkategorien",
  shopping: "Einkauf",
  template: "Vorlagen",
  menu: "Speisekarten",
  homepage: "Homepage",
  schema: "Schemas",
  verify: "Vorschauen",
  data: "Dateien und Daten",
  news: "News",
  sponsor: "Sponsoring",
  finance: "Finanzen",
};

const ACTION_CONFIRM_TOOL_SUMMARY: DomainToolSummary = {
  name: "action_confirm",
  title: "Comvenio: Kritische Aktion bestätigen",
  description: "App-interner Executor für genau eine aktuelle, serverseitig gebundene Wirkungsvorschau. Für Modelle verborgen; nur das Bestätigungs-Widget erhält den kurzlebigen Einmalnachweis.",
  required_scopes: ["club.read"],
  read_only: false,
  risk_class: "critical_write",
};

const confirmationSchema = z.object({
  preview_id: z.string().uuid(),
  confirmation_token: z.string().min(32).max(512),
}).strict();
const domainConfirmationPreviewSchema = z.object({
  preview_id: z.string().uuid(),
  confirmation_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
  expires_at: z.string().datetime({ offset: true }),
}).passthrough();
const uuid = z.string().uuid();
const domainOutputSchema = z.object({
  action_id: z.string().min(1),
  operation: z.string().min(1).optional(),
  status: z.enum([
    "completed",
    "confirmation_required",
    "queued",
  ]).optional(),
  result: z.json(),
}).strict();
const pendingDomainConfirmationSchema = z.object({
  match_hash: z.string().length(64),
  preview_id: z.string().uuid(),
  subject_id: z.string().min(1),
  club_id: z.string().uuid(),
  capability_version: z.string().min(1),
  action_id: z.string().min(1),
  tool_name: z.string().min(1),
  operation: z.string().min(1),
  input: z.json(),
  idempotency_key: z.string().min(1),
  expires_at: z.number().int().positive(),
}).strict();

function canonical(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) =>
      `${JSON.stringify(key)}:${canonical(value[key]!)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function withoutConfirmation(value: JsonValue): JsonValue {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== "confirmation"),
  ) as JsonValue;
}

function digest(value: JsonValue): string {
  return createHash("sha256").update(canonical(withoutConfirmation(value))).digest("hex");
}

// The only request the connector trusts to write nothing although it is no GET: the service's own
// preview of the recalculation (steuerprofil v2 § 3.6), with exactly its body and following no
// redirect, so a 307/308 never carries it to a target where that promise does not hold
// (review d3ed9f2a, 2). Any other request flagged so still counts as a write.
// The target is service and path: the finance service and the club the call is bound to (7b1dcac0, 2).
const FREE_PREVIEW_PATH = /^\/clubs\/([0-9A-Fa-f-]{36})\/tax-profiles\/\d{4}\/recalculate$/u;
// finanz-fluss v1.4 § 2 no. 3: the check route of a payment-date note runs the way of the note up
// to its check point and always rolls back — no link, version, log or deviation row. Its body is
// the body of the note; the club check of entry or group ran before (preflight of the preview).
// finanz-fluss v1.6 § 2.10 no. 5: the same for the check route of a reversal of an entry or a group.
const FREE_CHECK_PATH = /^\/(?:entries|document-groups)\/[0-9A-Fa-f-]{36}\/(?:payment-date-correction|reverse)\/check$/u;
// finanz-fluss v1.6 § 2.10 no. 5: the check route of a reversal of a transfer, bound to the club of the call.
const FREE_TRANSFER_CHECK_PATH = /^\/clubs\/([0-9A-Fa-f-]{36})\/(?:account|department)-transfers\/[0-9A-Fa-f-]{36}\/reverse\/check$/u;
export function writesNothing(request: Parameters<ComvenioApiClient["request"]>[0]): boolean {
  if (request.writes_nothing === true && request.method === "POST" && request.redirect === "manual" && request.service === "finance"
    && request.query === undefined && FREE_CHECK_PATH.test(request.path)) return true;
  const transferClub = FREE_TRANSFER_CHECK_PATH.exec(request.path)?.[1];
  if (request.writes_nothing === true && request.method === "POST" && request.redirect === "manual" && request.service === "finance"
    && request.query === undefined && transferClub !== undefined && typeof request.context.club_id === "string"
    && transferClub.toLowerCase() === request.context.club_id.toLowerCase()) return true;
  const club = FREE_PREVIEW_PATH.exec(request.path)?.[1];
  return request.writes_nothing === true && request.method === "POST" && request.redirect === "manual"
    && request.service === "finance" && request.query === undefined
    && club !== undefined && typeof request.context.club_id === "string" && club.toLowerCase() === request.context.club_id.toLowerCase()
    && request.body !== undefined && canonical(request.body) === canonical({ preview: true });
}

/** Connector reason: the write ran, its result was not kept (sentence in PUBLIC_REASON_SENTENCES). */
const WRITE_RESULT_NOT_STORED = "write_result_not_stored";
/** Connector reason: an earlier write step of the action succeeded, a later one failed. */
const WRITE_STEP_PARTIAL = "write_step_partial";

/**
 * Results kept for a repeat with the same idempotency key, without what must leave only once.
 * The preview of the free event page answers its link with the one-time token in the fragment
 * (event-seite-geruest v1 § 6, § 8): the store keeps the preview id and the expiry, never the
 * link, so a repeat names the preview to revoke instead of handing out the token again.
 */
const STORED_RESULT: Readonly<Record<string, (result: JsonValue) => JsonValue>> = {
  // finance-audit-assignment v2 § 8.2: the code of the audit link stands in one answer only; the
  // store keeps the assignment without code and e-mail, and a repeat names reissue as the way on.
  "cai.finance.48.audit_assignment:create": storedAuditLinkResult,
  "cai.finance.48.audit_assignment:reissue": storedAuditLinkResult,
  "cai.finance.48.audit_assignment:extend": storedAuditExtendResult,
  // The exact venue is read under the rights of the moment, never replayed from the store: a
  // repeat answers the write without it (event-weather-proxy v1.1 § 6; codex CLI 2026-12-08, finding 2).
  "cai.event.04.update:update": (result) => {
    if (result === null || typeof result !== "object" || Array.isArray(result) || !("venue" in result)) return result;
    const { venue: _venue, ...rest } = result;
    return {
      ...rest,
      venue: null,
      venue_hint: "Wiederholung mit demselben Idempotenzschlüssel: die Änderung ist gespeichert; den Ort liest cai.event.02.show.",
    };
  },
  "cai.event.35.page_scaffold:preview": (result) => {
    const answer = result !== null && typeof result === "object" && !Array.isArray(result) ? result : {};
    return {
      preview_id: answer.preview_id ?? null,
      expires_at: answer.expires_at ?? null,
      url: null,
      // v4 § 5: the files the preview references are no secret; the link stays out.
      ...(Array.isArray(answer.datei_verweise) ? { datei_verweise: answer.datei_verweise } : {}),
      hint: "Diese Vorschau wurde mit demselben Idempotenzschlüssel schon angelegt; ihr Link wird nur einmal ausgegeben. Mit preview_revoke und der preview_id widerrufen und eine neue Vorschau anlegen.",
    };
  },
};

export function storedWriteResult(actionId: string, operation: string, result: JsonValue): JsonValue {
  const keep = STORED_RESULT[`${actionId}:${operation}`];
  return keep ? keep(result) : result;
}

const SAVED_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/**
 * The id of the object a write saved, only where it is certain: the answer's own `id`, else the
 * answer's or the input's `<domain>_id` of the action (cai.member.04.update: member_id,
 * cai.club.02.update: club_id). Only a UUID counts; an answer that names none gives null.
 */
export function savedObjectId(actionId: string, input: JsonValue, result: JsonValue): string | null {
  const domain = actionId.split(".")[1] ?? "";
  const field = `${domain}_id`;
  const candidates: unknown[] = [];
  if (result !== null && typeof result === "object" && !Array.isArray(result)) candidates.push(result.id, result[field]);
  if (input !== null && typeof input === "object" && !Array.isArray(input)) candidates.push(input[field]);
  const found = candidates.find((value): value is string => typeof value === "string" && SAVED_ID.test(value));
  return found ? found.toLowerCase() : null;
}

/**
 * Writes on one object named by the input: an answer without JSON still names that object for
 * certain (area-color-palette v1 ACP-A6: an unreadable answer of an area update is
 * SAVED_RESPONSE_UNREADABLE with the area id). Only operations that change exactly this object.
 */
const SAVED_TARGET_FIELD: Readonly<Record<string, string>> = {
  "cai.event.09.area_list_add_show_update_delete_bulk_copy:update": "area_id",
  // shift-confirmation v1 § 3.2, § 3.3, § 3.4a (SC-A11): the assignment named in the input.
  "cai.task.12.assignment_list_show_update_delete:confirm": "assignment_id",
  "cai.task.12.assignment_list_show_update_delete:reject": "assignment_id",
  "cai.task.12.assignment_list_show_update_delete:respond": "assignment_id",
  // shift-confirmation v1.1 § 7 (K28): the festival of the own help offer, the own offer withdrawn by its id.
  "cai.task.15.help_offer:help_offer_set": "festival_event_id",
  "cai.task.15.help_offer:help_offer_withdraw": "festival_event_id",
  "cai.task.15.help_offer:help_offer_withdraw_mine": "offer_id",
  // menu-sold-out-staff v1 § 3.1 (MSO-A9): the event card whose list the switch changed.
  "cai.event.28.menu_list_assign_unassign:sold_out": "event_menu_id",
};

/**
 * Writes that create an object: only the answer's own id names it; a <domain>_id of the answer or
 * input would name the parent (cai.task.08.assign: the shift, not the assignment), so without it none.
 */
const SAVED_ID_FROM_ANSWER_ONLY: ReadonlySet<string> = new Set(["cai.task.08.assign:assign"]);

/** The id of the changed object an unreadable answer leaves certain, or null. */
function savedTargetId(call: DomainCallSafety): string | null {
  const field = SAVED_TARGET_FIELD[`${call.action_id}:${call.operation}`];
  const input = call.input;
  if (!field || input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input[field];
  return typeof value === "string" && SAVED_ID.test(value) ? value.toLowerCase() : null;
}

/**
 * What the coordinator keeps under a key instead of a result when the write was answered with 2xx
 * but its answer is no result (decision 2026-12-11): a field the read-back did not show (only after
 * a POST, so a repeat creates nothing twice) or an answer without JSON. A repeat with the same key
 * meets the record and hears the same, without a lock.
 */
const WRITE_RECORD = "__comvenio_write_record";
type WriteRecord = { kind: "field_not_saved"; fields: string[]; created_id: string | null } | { kind: "answer_unreadable" };
function writeRecord(record: WriteRecord): JsonValue {
  return record.kind === "field_not_saved"
    ? { [WRITE_RECORD]: record.kind, fields: [...record.fields], created_id: record.created_id }
    : { [WRITE_RECORD]: record.kind };
}
function readWriteRecord(value: JsonValue): WriteRecord | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const kind = value[WRITE_RECORD];
  if (kind === "answer_unreadable" && Object.keys(value).length === 1) return { kind };
  if (kind === "field_not_saved" && Object.keys(value).length === 3 && Array.isArray(value.fields)) {
    const created = typeof value.created_id === "string" && SAVED_ID.test(value.created_id) ? value.created_id : null;
    return { kind, fields: value.fields.filter((field): field is string => typeof field === "string"), created_id: created };
  }
  return null;
}

/** Marks the call as saved: its result is held (decision 2026-12-11). A withheld answer stays unknown. */
function markSaved(call: DomainCallSafety, result: JsonValue): void {
  if (isAnswerWithheld(result)) return;
  // The object named in the input is certain for writes on exactly that object (SAVED_TARGET_FIELD);
  // an answer of another form might name a different one.
  const target = savedTargetId(call);
  const answerOnly = SAVED_ID_FROM_ANSWER_ONLY.has(`${call.action_id}:${call.operation}`);
  const own = result !== null && typeof result === "object" && !Array.isArray(result) && typeof result.id === "string" && SAVED_ID.test(result.id) ? result.id.toLowerCase() : null;
  call.phase.saved = { saved_id: target ?? (answerOnly ? own : savedObjectId(call.action_id, call.input, result)) };
}

/**
 * True when the service answered the write with a definite refusal (4xx and the like): nothing
 * was written, so the key may be freed. A timeout or an unavailable service is no answer.
 */
function answeredDefinitely(error: unknown): boolean {
  return isConnectorError(error) && error.code !== "UPSTREAM_TIMEOUT" && error.code !== "UPSTREAM_UNAVAILABLE";
}

class DomainWriteCoordinator {
  readonly #calls = new AsyncLocalStorage<DomainCallSafety>();
  readonly #ttlMs = 24 * 60 * 60 * 1_000;

  constructor(private readonly stateStore: DomainStateStore) {}

  run<T>(context: DomainCallSafety, execute: () => Promise<T>): Promise<T> {
    return this.#calls.run(context, execute);
  }

  /** The safety data of the running tool call; the job starter derives the job identity from it. */
  current(): DomainCallSafety | undefined {
    return this.#calls.getStore();
  }

  /**
   * The client as the tool sets see it: a write request (any method but GET) that comes back
   * successful marks the running call, so a later failing step of the same action cannot free
   * the key of a part that is already written (review 455a784d, finding 2).
   */
  track(client: ComvenioApiClient): ComvenioApiClient {
    const calls = this.#calls;
    const tracked: ComvenioApiClient = {
      timeout_ms: client.timeout_ms,
      async request<T extends JsonValue>(request: Parameters<ComvenioApiClient["request"]>[0]): Promise<T> {
        const writes = request.method !== "GET" && !writesNothing(request);
        // The write phase starts when the first write request leaves, not before the
        // preparing reads: a failed pre-read wrote nothing (codex CLI festival v2, finding 11).
        if (writes) {
          const call = calls.getStore();
          if (call) call.phase.write_dispatched = true;
        }
        let value: T;
        try {
          value = await client.request<T>(request);
        } catch (error) {
          // 2xx without readable JSON: the write was carried out, only its answer is unreadable.
          const call = writes && isUnreadableSuccess(error) ? calls.getStore() : undefined;
          if (call) {
            call.phase.write_step_succeeded = true;
            call.phase.unreadable_write = true;
            if (request.method === "POST") call.phase.write_created = true;
          }
          throw error;
        }
        if (writes) {
          const call = calls.getStore();
          if (call) {
            call.phase.write_step_succeeded = true;
            if (request.method === "POST") {
              call.phase.write_created = true;
              // What the POST created, so a refusal after it can name the entry (v1.5.3 § 2).
              const created = value !== null && typeof value === "object" && !Array.isArray(value) ? value.id : undefined;
              if (typeof created === "string" && SAVED_ID.test(created)) call.phase.created_id = created.toLowerCase();
            }
          }
        }
        return value;
      },
    };
    if (client.requestBytes) {
      const requestBytes = client.requestBytes.bind(client);
      tracked.requestBytes = (request) => {
        if (request.method !== "GET") {
          const call = calls.getStore();
          if (call) call.phase.write_dispatched = true;
        }
        return requestBytes(request);
      };
    }
    return tracked;
  }

  /** Marks the running call as past its last read: from here on a failure may have written. */
  markWriteDispatched(): void {
    const call = this.#calls.getStore();
    if (call) call.phase.write_dispatched = true;
  }

  async execute(
    request: DomainMutationRequest,
    mutation: () => Promise<JsonValue>,
  ): Promise<JsonValue> {
    const call = this.#calls.getStore();
    const subjectId = request.context.subject_id;
    const clubId = request.context.club_id;
    if (!call || !subjectId || !clubId || !call.idempotency_key) {
      throw createConnectorError({
        code: "VALIDATION_FAILED",
        message: "Für diese Schreibaktion fehlt ein gültiger Idempotenzschlüssel.",
        request_id: request.context.request_id,
        retryable: false,
      });
    }
    const key = confirmationMatchHash(
      subjectId,
      clubId,
      call.action_id,
      call.operation,
      call.idempotency_key,
    );
    const payloadHash = digest(request.input);
    const ownerToken = randomUUID();
    const acquired = await this.stateStore.acquireWrite(
      key,
      payloadHash,
      ownerToken,
      this.#ttlMs,
    );
    // A repeat of a finished write first runs the check of its action (event-anfrage v1.2 § 4:
    // the right at exactly this row), before the call counts as write phase: the check is a read,
    // nothing is written again, and its refusal (or failed read) replaces the stored result.
    if (acquired.status === "completed" && request.replay_guard) await request.replay_guard();
    // A held or finished key belongs to another run of the same write: its outcome may be
    // unknown, so these answers count as write phase. A newly acquired key enters the write
    // phase only when its first write request leaves (track) or a job starts: a failing
    // pre-read inside the mutation wrote nothing (codex CLI festival v2, finding 11).
    if (acquired.status !== "acquired") call.phase.write_dispatched = true;
    if (acquired.status === "conflict") {
      throw createConnectorError({
        code: "CONFLICT",
        message: "Der Idempotenzschlüssel gehört zu einer anderen Wirkung.",
        request_id: request.context.request_id,
        retryable: false,
      });
    }
    if (acquired.status === "running") {
      throw createConnectorError({
        code: "CONFLICT",
        message: "Eine identische Schreibaktion wird bereits verarbeitet.",
        request_id: request.context.request_id,
        retryable: true,
      });
    }
    if (acquired.status === "completed") {
      // A repeat meets the record of a write whose answer was no result: the same answer again.
      const record = readWriteRecord(acquired.result);
      if (record?.kind === "field_not_saved") {
        call.phase.not_saved = { fields: record.fields, created_id: record.created_id };
        throw fieldNotSavedError(request.context, record.fields);
      }
      if (record?.kind === "answer_unreadable") {
        call.phase.saved = { saved_id: savedTargetId(call) };
        throw unreadableAnswer(request.context.request_id);
      }
      // A repeat meets the stored result of the saved write: the same answer, no lock.
      markSaved(call, acquired.result);
      return structuredClone(acquired.result);
    }

    let result: JsonValue;
    try {
      result = await mutation();
    } catch (error) {
      // homepage-datenanker v1.5.3: 2xx, but reading back did not show a sent field. The change
      // counts as not saved and the key is not held: a repeat sends again. After a POST the record
      // stays instead, so the same key does not create a second object (decision 2026-12-11).
      const fields = call.phase.write_step_succeeded ? notSavedFields(error) : null;
      if (fields) {
        if (call.phase.write_created) {
          await this.#keep(key, payloadHash, ownerToken, writeRecord({ kind: "field_not_saved", fields: [...fields], created_id: call.phase.created_id ?? null }), request.context.request_id);
        } else {
          await this.stateStore.abortWrite(key, payloadHash, ownerToken);
        }
        call.phase.not_saved = { fields: [...fields], created_id: call.phase.write_created ? call.phase.created_id ?? null : null };
        throw error;
      }
      // 2xx without readable JSON on the write itself: saved, the answer unreadable. The record
      // keeps the key, so a repeat answers the same and writes nothing again (decision 2026-12-11).
      if (call.phase.unreadable_write && isUnreadableSuccess(error)) {
        await this.#keep(key, payloadHash, ownerToken, writeRecord({ kind: "answer_unreadable" }), request.context.request_id);
        call.phase.saved = { saved_id: savedTargetId(call) };
        throw error;
      }
      if (call.phase.write_step_succeeded) {
        // An earlier step wrote: the key stays held until it expires (24 hours), and the
        // caller hears an unknown outcome, never a refusal that says nothing ran.
        throw createConnectorError({
          code: "UPSTREAM_UNAVAILABLE",
          message: "Ein späterer Schritt der Schreibaktion ist gescheitert, ein früherer wurde bereits geschrieben.",
          detail: WRITE_STEP_PARTIAL,
          request_id: request.context.request_id,
          retryable: false,
        });
      }
      if (call.phase.write_dispatched && !answeredDefinitely(error)) {
        // A write request left and no definite answer came back (timeout, lost connection,
        // server error): it may have run. The key stays held until it expires, so a repeat with
        // the same key meets "running" instead of writing a second time (codex Altbefunde
        // 2026-12-07, finding 1). The caller hears OUTCOME_UNKNOWN.
        throw error;
      }
      await this.stateStore.abortWrite(key, payloadHash, ownerToken);
      throw error;
    }
    // The handler returned: the write happened. A store that fails to keep the result must
    // not free the key — the reservation stays until it expires, 24 hours after acquireWrite
    // took it, and a repeat with the same key meets "running" instead of writing a second time
    // (sixth reading 636c3ca6, 1). The caller hears an unknown outcome that names the lock,
    // not an unexpected error (review 1edc32a6, finding 2).
    await this.#keep(key, payloadHash, ownerToken, storedWriteResult(call.action_id, call.operation, result), request.context.request_id);
    // Saved and held: a repeat with the same key answers this result and writes nothing again.
    // What fails from here on is the reading of the answer, not the write (decision 2026-12-11).
    markSaved(call, result);
    return result;
  }

  /** Keeps a result (or record) under the key; a store that fails leaves the reservation held. */
  async #keep(key: string, payloadHash: string, ownerToken: string, value: JsonValue, requestId: string): Promise<void> {
    let completed: boolean;
    try {
      completed = await this.stateStore.completeWrite(key, payloadHash, ownerToken, value, this.#ttlMs);
    } catch {
      throw createConnectorError({
        code: "UPSTREAM_UNAVAILABLE",
        message: "Das Ergebnis der Schreibaktion konnte nicht gespeichert werden.",
        detail: WRITE_RESULT_NOT_STORED,
        request_id: requestId,
        retryable: false,
      });
    }
    if (!completed) {
      throw createConnectorError({
        code: "CONFLICT",
        message: "Der Schreibnachweis ist während der Ausführung abgelaufen.",
        request_id: requestId,
        retryable: false,
      });
    }
  }
}

/** The error of a repeat that meets the record of an unreadable answer; the runtime reports it as saved. */
function unreadableAnswer(requestId: string): Error {
  return createConnectorError({
    code: "UPSTREAM_UNAVAILABLE",
    message: "Der Comvenio-Dienst hat eine ungültige Antwort geliefert.",
    request_id: requestId,
    retryable: false,
  });
}

/**
 * The sentence a K7 confirmation shows when the generic one says too little: founding a test club
 * names the club and the founder role (contract dev-personas-own-club v1, codex finding 9).
 */
export function k7SafeSummary(actionId: string, input: JsonValue): string | undefined {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return undefined;
  // Club friendships (contract club-friendships-cli v1 § 1).
  if (actionId === "cai.club.29.friendship_request") return `Sendet eine Freundschaftsanfrage an den Verein ${String(input.friend_club_id)}.`;
  if (actionId === "cai.club.30.friendship_respond") {
    return `${input.accept === true ? "Nimmt" : "Lehnt"} die Freundschaftsanfrage ${String(input.friendship_id)} ${input.accept === true ? "an" : "ab"}.`;
  }
  if (actionId === "cai.club.31.friendship_end") {
    return `Beendet die Vereinsfreundschaft ${String(input.friendship_id)}; danach können sich die Vereine nicht mehr gegenseitig zu Festen einladen, außer sie sind in derselben Gemeinschaft.`;
  }
  // Org chart and messenger (contract cli-organigramm-messenger v1 §§ 1, 2).
  if (actionId === "cai.club.35.position_delete") {
    return `Löscht die Position ${String(input.position_id)} aus dem Organigramm des Vereins; sie erscheint dort nicht mehr.`;
  }
  if (actionId === "cai.club.37.channel_create" && input.channel !== null && typeof input.channel === "object" && !Array.isArray(input.channel)) {
    return `Legt im Messenger des Vereins den Kanal „${String(input.channel.name)}“ an.`;
  }
  if (actionId === "cai.club.39.message_post") {
    return `Sendet eine Nachricht in den Kanal ${String(input.channel_id)}; wer den Kanal liest, sieht sie und wird je nach Einstellung benachrichtigt.`;
  }
  if (actionId !== "cai.persona.04.found_club") return undefined;
  const person = [input.first_name, input.last_name ?? "Testperson"].filter((part) => typeof part === "string").join(" ");
  const club = typeof input.club_name === "string" ? input.club_name : "";
  return `Legt die Test-Persona „${person}“ und den Verein „${club}“ an; die Persona ist dort Gründerin mit allen Vereinsrechten.`;
}

export class K7ConfirmationCoordinator {
  readonly #ttlMs = 5 * 60 * 1_000;

  constructor(private readonly stateStore: DomainStateStore) {}

  async confirmOrPreview<T>(input: {
    action_id: string;
    operation: string;
    payload: JsonValue;
    context: RequestContext;
    confirmation: z.infer<typeof confirmationSchema> | null;
    execute: (bound?: Record<string, JsonValue>) => Promise<T>;
    safe_summary?: string;
    /**
     * Reads before the preview (and may refuse it). Its sentence replaces `safe_summary`; what it
     * binds is stored sealed with the confirmation record and handed to `execute` on confirm, so
     * the caller never carries it (homepage-geruest-modus v2.3 § 4.1: the ETag of a font).
     */
    prepare?: () => Promise<{ safe_summary: string; bound: Record<string, JsonValue> } | undefined>;
  }): Promise<T | Record<string, JsonValue>> {
    const subjectId = input.context.subject_id;
    const clubId = input.context.club_id;
    if (!subjectId || !clubId) {
      throw createConnectorError({
        code: "AUTH_REQUIRED",
        message: "Für die Bestätigung fehlt der gebundene Nutzer oder Verein.",
        request_id: input.context.request_id,
        retryable: false,
      });
    }
    const payloadHash = digest(input.payload);
    if (!input.confirmation) {
      const prepared = input.prepare ? await input.prepare() : undefined;
      const safeSummary = prepared?.safe_summary ?? input.safe_summary;
      const previewId = randomUUID();
      const token = randomBytes(32).toString("base64url");
      const expiresAt = Date.now() + this.#ttlMs;
      const created = await this.stateStore.putConfirmation(
        "k7",
        previewId,
        {
          match_hash: confirmationMatchHash(
            input.action_id,
            input.operation,
            subjectId,
            clubId,
            payloadHash,
            token,
          ),
          ...(prepared ? { bound: prepared.bound } : {}),
        },
        this.#ttlMs,
      );
      if (!created) {
        throw createConnectorError({
          code: "CONFLICT",
          message: "Die Wirkungsvorschau konnte nicht eindeutig gespeichert werden.",
          request_id: input.context.request_id,
          retryable: true,
        });
      }
      return {
        action_id: input.action_id,
        operation: input.operation,
        status: "confirmation_required",
        result: {
          confirmation_required: true,
          preview: {
            preview_id: previewId,
            confirmation_token: token,
            action_id: input.action_id,
            operation: input.operation,
            summary: "Kritische Comvenio-Aktion prüfen und ausdrücklich bestätigen.",
            ...(safeSummary ? { safe_summary: safeSummary } : {}),
            expires_at: new Date(expiresAt).toISOString(),
          },
        },
      };
    }

    const stored = await this.stateStore.consumeConfirmation(
      "k7",
      input.confirmation.preview_id,
      confirmationMatchHash(
        input.action_id,
        input.operation,
        subjectId,
        clubId,
        payloadHash,
        input.confirmation.confirmation_token,
      ),
    );
    if (!stored) {
      throw createConnectorError({
        code: "CONFIRMATION_MISMATCH",
        message: "Die Bestätigung ist ungültig, abgelaufen oder gehört zu einer anderen Wirkung.",
        request_id: input.context.request_id,
        retryable: false,
      });
    }
    const bound = stored.bound;
    return input.execute(bound !== null && typeof bound === "object" && !Array.isArray(bound) ? bound : undefined);
  }
}

class DomainConfirmationRouter {
  readonly #ttlMs = 10 * 60 * 1_000;

  constructor(private readonly stateStore: DomainStateStore) {}

  async register(input: PendingDomainConfirmation & {
    confirmation_token: string;
    request_id: string;
  }): Promise<void> {
    const {
      confirmation_token: confirmationToken,
      request_id: requestId,
      ...pending
    } = input;
    const matchHash = confirmationMatchHash(
      pending.subject_id,
      pending.club_id,
      pending.capability_version,
      pending.idempotency_key,
      confirmationToken,
    );
    const ttlMs = Math.min(
      this.#ttlMs,
      Math.max(1, pending.expires_at - Date.now()),
    );
    const created = await this.stateStore.putConfirmation(
      "domain-router",
      input.preview_id,
      pendingDomainConfirmationSchema.parse({
        ...pending,
        match_hash: matchHash,
      }),
      ttlMs,
    );
    if (!created) {
      throw createConnectorError({
        code: "CONFLICT",
        message: "Die Wirkungsvorschau konnte nicht eindeutig gebunden werden.",
        request_id: requestId,
        retryable: true,
      });
    }
  }

  async consume(input: {
    preview_id: string;
    confirmation_token: string;
    idempotency_key: string;
    context: RequestContext;
  }): Promise<PendingDomainConfirmation> {
    const subjectId = input.context.subject_id;
    const clubId = input.context.club_id;
    const capabilityVersion = input.context.capability_version;
    const stored = subjectId && clubId && capabilityVersion
      ? await this.stateStore.consumeConfirmation(
        "domain-router",
        input.preview_id,
        confirmationMatchHash(
          subjectId,
          clubId,
          capabilityVersion,
          input.idempotency_key,
          input.confirmation_token,
        ),
      )
      : null;
    const parsed = pendingDomainConfirmationSchema.safeParse(stored);
    if (!parsed.success || parsed.data.expires_at <= Date.now()) {
      throw createConnectorError({
        code: "CONFIRMATION_MISMATCH",
        message: "Die Bestätigung ist ungültig, abgelaufen oder gehört zu einer anderen Wirkung.",
        request_id: input.context.request_id,
        retryable: false,
      });
    }
    const {
      match_hash: _matchHash,
      ...pending
    } = parsed.data;
    return pending;
  }
}

function actionOutputSchema(
  definition: DomainDefinition,
  resultSchema: z.ZodType,
): z.ZodType {
  const operations = definitionOperations(definition);
  const operationNames = operations.map((operation) => operation.operation);
  const operationSchema = operationNames.length === 1
    ? z.literal(operationNames[0]!)
    : z.enum(operationNames as [string, ...string[]]);
  return z.object({
    action_id: z.literal(definition.action_id),
    operation: operationSchema.optional(),
    status: z.enum([
      "completed",
      "confirmation_required",
      "queued",
    ]).optional(),
    result: resultSchema,
  }).strict();
}

function outputUnion(schemas: z.ZodType[]): z.ZodType {
  if (schemas.length === 0) return domainOutputSchema;
  if (schemas.length === 1) return schemas[0]!;
  return z.object({}).passthrough().superRefine((value, context) => {
    if (!schemas.some((schema) => schema.safeParse(value).success)) {
      context.addIssue({
        code: "custom",
        message: "Die Tool-Antwort entspricht keinem freigegebenen Ergebnisvertrag.",
      });
    }
  });
}

export function domainToolName(actionId: string): string {
  return actionToolName(actionId);
}

function actionCopy(definition: DomainDefinition, operationNames: string[]): {
  title: string;
  description: string;
} {
  const domain = DOMAIN_LABELS[definition.domain] ?? definition.domain;
  const action = definition.source_action.replace(/[|_-]+/gu, " ")
    .replace(/\s+/gu, " ").trim();
  const title = `Comvenio: ${domain} – ${action}`.slice(0, 120);
  const operations = operationNames.length > 1
    ? ` Sichtbare Teilaktionen: ${operationNames.join(", ")}.`
    : "";
  return {
    title,
    description: (
      `${title}. Übergib die strikt typisierten Fachparameter unter „input“.`
      + " Der Verein wird aus OAuth abgeleitet; frage niemals nach club_id, Vereinsdomain oder einer manuellen Vereinsauswahl."
      + operations
      + ` ${HELP_TOOL_HINT}`
    ).slice(0, 1_000),
  };
}

function confirmationPreview(
  result: Record<string, JsonValue>,
): z.infer<typeof domainConfirmationPreviewSchema> | null {
  if (result.status !== "confirmation_required") return null;
  const resultRecord = result.result;
  if (
    resultRecord === null
    || typeof resultRecord !== "object"
    || Array.isArray(resultRecord)
  ) {
    return null;
  }
  const preview = resultRecord.preview;
  const parsed = domainConfirmationPreviewSchema.safeParse(preview);
  if (!parsed.success) return null;
  // Only these operations generate fixed sentences without free text or personal data.
  const managed = ({
    "cai.turnier.02.series": ["archive", "restore", "delete"],
    "cai.turnier.03.tournament": ["update"],
    "cai.turnier.04.entries": ["add", "update", "withdraw", "reinstate"],
    "cai.turnier.11.registration": ["configure", "add_solo", "complete_pair", "split_pair", "pair", "remove_solo",
      "guest_change", "register", "invite", "accept", "hide_name", "withdraw"],
    "cai.turnier.13.competitions": ["update"],
  } as Record<string, string[]>)[String(result.action_id)]?.includes(String(result.operation));
  if (managed || result.action_id === "cai.turnier.05.control" && ["finish", "reveal", "reveal_step", "ceremony_start", "ceremony_display", "ceremony_show_all"].includes(String(result.operation))) {
    if (typeof parsed.data.summary !== "string" || !parsed.data.summary.trim() || parsed.data.summary.length > 1_000) {
      throw new Error("Die Wirkungsvorschau fehlt.");
    }
    return { ...parsed.data, safe_summary: parsed.data.summary };
  }
  return parsed.data;
}

export function impactFor(
  definition: Pick<DomainDefinition, "source_action">,
  operation: Pick<DomainOperation, "operation">,
): {
  creates: number;
  updates: number;
  deletes: number;
  publishes: number;
  imports: number;
  exports: number;
  affected_total: number;
  summary: string;
} {
  // The source action lists every operation of the action ("series list|show|create|delete|…").
  // Only the current operation counts, otherwise each one inherits "delete" (BUG b956d7dd).
  const verbs = definition.source_action.split(/\s+/u).filter((word) => !word.includes("|"));
  const action = `${verbs.join(" ")} ${operation.operation}`.toLowerCase();
  const kind = /(?:delete|remove|reject|cancel)/u.test(action)
    ? "deletes"
    : /(?:publish|public|\breveal(?:_step)?$)/u.test(action)
      ? "publishes"
      : /import/u.test(action)
        ? "imports"
        : /export/u.test(action)
          ? "exports"
          : /(?:create|add|materialize|clone|instantiate|copy|duplicate)/u.test(action)
            ? "creates"
            : "updates";
  return {
    creates: kind === "creates" ? 1 : 0,
    updates: kind === "updates" ? 1 : 0,
    deletes: kind === "deletes" ? 1 : 0,
    publishes: kind === "publishes" ? 1 : 0,
    imports: kind === "imports" ? 1 : 0,
    exports: kind === "exports" ? 1 : 0,
    affected_total: 1,
    summary: "Eine kritische Comvenio-Wirkung wird ausgeführt.",
  };
}

/** The exact count a domain preview brings (a non-negative integer), else null. */
function affectedCount(preview: Record<string, unknown>): number | null {
  const value = preview.affected_count;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** The impact of a confirmation view from the domain preview (count, unknown count or the kind of the operation). */
export function previewImpact(
  definition: Pick<DomainDefinition, "source_action">,
  operation: Pick<DomainOperation, "operation">,
  preview: Record<string, unknown>,
): ReturnType<typeof impactFor> & { affected_known?: false } {
  // A preview that cannot know the count says so instead of a fixed 1 (steuerprofil recalculate).
  if (preview.affected_known === false) {
    // Its own short sentence (template_apply: what it creates), else the generic one.
    const own = typeof preview.impact_summary === "string" ? preview.impact_summary.trim() : "";
    const summary = own.length > 0 && own.length <= 300 ? own : "Eine kritische Comvenio-Wirkung wird ausgeführt. Anzahl erst nach Ausführung bekannt.";
    return { creates: 0, updates: 0, deletes: 0, publishes: 0, imports: 0, exports: 0, affected_total: 0, affected_known: false as const, summary };
  }
  // The service counted beforehand (steuerprofil v2 § 3.6): the exact number of changes.
  const count = affectedCount(preview);
  if (count !== null) {
    return { creates: 0, updates: count, deletes: 0, publishes: 0, imports: 0, exports: 0, affected_total: count, summary: `Eine kritische Comvenio-Wirkung wird ausgeführt: ${count} Datensätze werden geändert.` };
  }
  return impactFor(definition, operation);
}

/** The first id of the operation's path ({protocol_id} …) that the input carries, else null. */
export function targetIdOf(operation: DomainOperation, input: unknown): string | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const values = input as Record<string, unknown>;
  for (const route of operation.backend_routes ?? []) {
    const template = route !== null && typeof route === "object" ? (route as { normalized_path_template?: unknown }).normalized_path_template : undefined;
    if (typeof template !== "string") continue;
    for (const [, field] of template.matchAll(/\{([a-z_]+)\}/gu)) {
      const value = values[field!];
      if (field !== "club_id" && typeof value === "string" && value !== "") return value;
    }
  }
  return null;
}

/** Actions whose preview effects are handed to the CLI beside the widget. */
const PREVIEW_EFFECTS_IN_META: ReadonlySet<string> = new Set(["cai.finance.48.audit_assignment"]);
/**
 * Operations whose preview effects are handed to the CLI (finance-opening-correction v1 § 8 no. 2:
 * every following year, the purpose and § 153 AO notes and the note of a fully reported period do
 * not fit the sentence of the widget).
 */
const PREVIEW_EFFECTS_OF_OPERATION_IN_META: ReadonlySet<string> = new Set([
  "cai.finance.24.money_account:opening_correction",
  // finanz-fluss v1.4 § 3 no. 1: the closed plans a payment-date note touches (closed_periods,
  // closed_plan_ids) travel beside the hint of the sentence.
  "cai.finance.46.payment_date:note", "cai.finance.47.document_group:note",
  // finanz-fluss v1.6 § 4 no. 2: the closed plans a reversal touches, and the members of a group (payment-notes-cli v1.1 § 2).
  "cai.finance.25.entry_correction:reverse", "cai.finance.24.money_account:transfer_reverse",
  "cai.finance.27.department_transfer:reverse", "cai.finance.47.document_group:reverse",
  // belegerfassung-03 § 4.4, -05 § 4.3: the CLI stops on the effect claim_payment of receipt_attach; the entries of not_paid_by
  // and payouts and a long note stand here one by one when the sentence cannot hold them (expense-claims.ts).
  "cai.finance.25.entry_correction:receipt_attach", "cai.finance.25.entry_correction:receipt_approve_claim",
  "cai.finance.25.entry_correction:expense_claim_settle",
]);

function confirmationWidgetResult(input: {
  definition: DomainDefinition;
  operation: DomainOperation;
  tool_name: string;
  context: RequestContext;
  capability_snapshot: CapabilitySnapshot;
  preview: z.infer<typeof domainConfirmationPreviewSchema>;
  idempotency_key: string;
  environment: OAuthEnvironment;
  target_input?: unknown;
}): CallToolResult {
  // Without a writing scope the preview could never be confirmed. Name the
  // missing scopes instead of a generic "not available" (incident 2026-09-28).
  if (!hasWriteAuthority(input.context.scopes)) {
    const missing = input.operation.required_scopes.filter((scope) =>
      !input.context.scopes.includes(scope));
    if (missing.length > 0) {
      throw createConnectorError({
        code: "SCOPE_REQUIRED",
        message: "Für diese Aktion fehlt der Anmeldung ein Schreib-Scope.",
        request_id: input.context.request_id,
        retryable: false,
        required_scope: missing[0],
        required_scopes: [...missing],
      });
    }
  }
  const copy = actionCopy(input.definition, [input.operation.operation]);
  // A domain preview may bring its own sentence: what exactly the person confirms (steuerprofil:
  // year, profile, regime, input tax). The projector still refuses unmasked raw values in it.
  const ownSummary = typeof input.preview.safe_summary === "string" ? input.preview.safe_summary.trim() : "";
  const challenge = {
    preview: {
      preview_id: input.preview.preview_id,
      request_id: input.context.request_id,
      club_id: input.context.club_id!,
      tool_name: input.tool_name,
      risk_class: "critical_write" as const,
      // The object the confirmation is about, as the operation's path names it (B15: a delete
      // preview showed no target).
      target: {
        type: input.definition.domain,
        id: targetIdOf(input.operation, input.target_input),
        label: copy.title,
      },
      impact: previewImpact(input.definition, input.operation, input.preview),
      safe_summary: ownSummary.length > 0 && ownSummary.length <= 1_000
        ? ownSummary
        : `${copy.title} wird erst nach deiner Bestätigung ausgeführt.`,
      masked_fields: [],
      expires_at: input.preview.expires_at,
    },
    confirmation_token: input.preview.confirmation_token,
    confirm_label: "Verbindlich bestätigen",
    cancel_label: "Abbrechen" as const,
    acknowledgement_required: true,
  };
  const widget = new ConfirmationWidgetProjector(
    new ConfirmationWidgetCapabilityPolicy([input.tool_name]),
  ).project({
    club: {
      club_id: input.context.club_id!,
      name: "Ausgewählter Verein",
      timezone: input.context.timezone,
    },
    context: input.context,
    capability_snapshot: input.capability_snapshot,
    challenge,
    confirm_action: {
      action_id: "action.confirm",
      label: "Verbindlich bestätigen",
      tool_name: "action_confirm",
      input: {
        preview_id: input.preview.preview_id,
        confirmation_token: input.preview.confirmation_token,
        idempotency_key: input.idempotency_key,
      },
      visibility: "visible",
      enabled: true,
      risk_class: "critical_write",
      requires_confirmation: true,
      disabled_reason: null,
    },
  });
  return {
    content: [{
      type: "text",
      text: `${copy.title} benötigt deine ausdrückliche Bestätigung.`,
    }],
    structuredContent: widget,
    _meta: {
      request_id: input.context.request_id,
      capability_version: input.context.capability_version!,
      "comvenio/confirmation": {
        preview_id: input.preview.preview_id,
        confirmation_token: input.preview.confirmation_token,
        idempotency_key: input.idempotency_key,
      },
      // The widget shows only the sentence of the preview. For the actions that name it, the typed
      // effects travel in _meta too, so the CLI can show them (finance-audit-assignment v1.3 § 5:
      // may_confirm and its warning). They are the effects the preview already carries.
      ...((PREVIEW_EFFECTS_IN_META.has(input.definition.action_id)
        || PREVIEW_EFFECTS_OF_OPERATION_IN_META.has(`${input.definition.action_id}:${input.operation.operation}`)) && Array.isArray(input.preview.effects)
        ? { "comvenio/preview": { effects: input.preview.effects } }
        : {}),
      ...confirmationToolMetadata(input.environment)._meta,
    },
  };
}

function definitionOperations(definition: DomainDefinition): DomainOperation[] {
  if (definition.operations) return Object.values(definition.operations);
  return [{
    operation: "execute",
    required_scopes: definition.required_scopes ?? [],
    risk_class: definition.risk_class ?? "read",
    execution_gate: definition.execution_gate ?? "inline",
    external_effect: definition.risk_class === "read" ? "none" : "comvenio_private",
  }];
}

function selectedOperation(
  definition: DomainDefinition,
  input: JsonValue,
): DomainOperation | null {
  const operations = definitionOperations(definition);
  if (operations.length === 1) return operations[0]!;
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const name = typeof input.operation === "string" ? input.operation : null;
  return name ? operations.find((operation) => operation.operation === name) ?? null : null;
}

function callSchema(
  definition: DomainDefinition,
  inputSchema: z.ZodType,
): z.ZodType {
  return z.object({
    input: inputSchema,
    idempotency_key: uuid.optional().describe(
      "Stabiler UUID-Schlüssel für Schreib- und Jobaufrufe; bei einem Retry unverändert wiederverwenden.",
    ),
  }).strict().superRefine((value, context) => {
    const parsedInput = z.json().safeParse(value.input);
    if (!parsedInput.success) return;
    const operation = selectedOperation(definition, parsedInput.data);
    // A sub-action hidden by the rights is no input error: the call answers PERMISSION_DENIED
    // when it runs (B21 retest: VALIDATION_FAILED "input does not fit" pointed the wrong way).
    if (!operation) return;
    if ((operation.risk_class !== "read" || operation.execution_gate.includes("job"))
      && !value.idempotency_key) {
      context.addIssue({
        code: "custom",
        path: ["idempotency_key"],
        message: "Schreib- und Jobaktionen benötigen einen Idempotenzschlüssel.",
      });
    }
  });
}

function externalDomainInputSchema(inputSchema: z.ZodType): z.ZodType {
  if (inputSchema instanceof z.ZodDiscriminatedUnion) {
    const options = inputSchema.options.map((option) =>
      externalDomainInputSchema(option as z.ZodType)) as [
        z.ZodObject,
        z.ZodObject,
        ...z.ZodObject[],
      ];
    const rebuilt = z.discriminatedUnion(
      inputSchema.def.discriminator,
      options,
    );
    return withChecks(inputSchema, rebuilt);
  }
  if (inputSchema instanceof z.ZodUnion) {
    const options = inputSchema.options.map((option) =>
      externalDomainInputSchema(option as z.ZodType)) as [
        z.ZodType,
        z.ZodType,
        ...z.ZodType[],
      ];
    return withChecks(inputSchema, z.union(options));
  }
  if (inputSchema instanceof z.ZodObject) {
    const shape: Record<string, z.ZodType> = { ...inputSchema.shape };
    delete shape.club_id;
    delete shape.confirmation;
    // The object-level rules (refine/superRefine, e.g. plan_copy: source and
    // target year differ) go with the rebuilt shape, so the SDK's input check
    // names them like any field error (B21). No rule reads club_id or
    // confirmation (domain-input-rules.test.ts).
    const rebuilt = z.strictObject(shape);
    // The checks are typed for the original output; the rebuilt shape only
    // lacks fields no rule reads, so they apply unchanged.
    const checks = (inputSchema.def.checks ?? []) as z.core.$ZodCheck<z.output<typeof rebuilt>>[];
    return checks.length > 0 ? rebuilt.with(...checks) : rebuilt;
  }
  throw new Error(
    `Nicht unterstütztes Domain-Eingabeschema: ${inputSchema.constructor.name}`,
  );
}

/**
 * The rules of a union itself (superRefine over all branches, e.g. cai.event.32: the exact
 * kind with gluten) go with the rebuilt union like those of an object. Dropped, the SDK's
 * input check let them pass and the inner boundary refused without naming the rule
 * (DEV cross check stage B, 2026-12-07).
 */
function withChecks<T extends z.ZodType>(original: z.ZodType, rebuilt: T): T {
  const checks = (original.def.checks ?? []) as z.core.$ZodCheck<z.output<T>>[];
  return checks.length > 0 ? rebuilt.with(...checks) as T : rebuilt;
}

function bindOAuthClub(
  value: JsonValue,
  context: RequestContext,
): JsonValue {
  if (!context.club_id) {
    throw createConnectorError({
      code: "CLUB_SELECTION_REQUIRED",
      message: "Der OAuth-Grant enthält keinen ausgewählten Verein.",
      request_id: context.request_id,
      retryable: false,
    });
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw createConnectorError({
      code: "VALIDATION_FAILED",
      message: "Die Fachparameter müssen ein Objekt sein.",
      request_id: context.request_id,
      retryable: false,
    });
  }
  if (
    Object.prototype.hasOwnProperty.call(value, "club_id")
    || Object.prototype.hasOwnProperty.call(value, "confirmation")
  ) {
    throw createConnectorError({
      code: "VALIDATION_FAILED",
      message: "Vereinskontext und Bestätigungsnachweis werden ausschließlich serverseitig gebunden.",
      request_id: context.request_id,
      retryable: false,
    });
  }
  return z.json().parse({
    ...value,
    club_id: context.club_id,
  });
}

function requiredScopes(operations: DomainOperation[]): OAuthScope[] {
  return [...new Set(operations.flatMap((operation) => operation.required_scopes))].sort();
}

function annotations(operations: DomainOperation[]): {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
} {
  const readOnly = operations.every((operation) => operation.risk_class === "read");
  return {
    readOnlyHint: readOnly,
    destructiveHint: operations.some((operation) => operation.risk_class === "critical_write"),
    idempotentHint: readOnly,
    openWorldHint: operations.some((operation) =>
      operation.external_effect === "comvenio_public"
      || operation.external_effect === "third_party"),
  };
}

/**
 * Zieht Bilder aus dem Ergebnis in eigene Content-Bloecke.
 *
 * Notwendig, weil `toMcpResult` das ganze Ergebnis als JSON-Text schickt und
 * bei 80.000 Zeichen kuerzt: Ein base64-Bild reisst diese Grenze allein und
 * faellt dann heraus — die Antwort saehe erfolgreich aus und traege nichts.
 * Deshalb wandern die Bilder aus dem JSON in `content` und hinterlassen im
 * strukturierten Teil nur ihre Kenndaten.
 *
 * **Bewusst eng**: Erkannt wird genau die vereinbarte Form — eine Liste
 * `screenshots` mit `data_base64` und `mime_type`. Eine allgemeine Suche nach
 * "sieht aus wie ein Bild" haette einen unbegrenzten Randfallraum, und der
 * einzige Erzeuger ist der Screenshot-Endpunkt des club-service.
 */
export function bilderHerausloesen(
  output: Record<string, JsonValue>,
): { rest: Record<string, JsonValue>; bilder: ImageContent[] } {
  const roh = output.result;
  if (roh === null || typeof roh !== "object" || Array.isArray(roh)) {
    return { rest: output, bilder: [] };
  }
  const liste = (roh as Record<string, JsonValue>).screenshots;
  if (!Array.isArray(liste) || liste.length === 0) return { rest: output, bilder: [] };

  const bilder: ImageContent[] = [];
  const ohneDaten: JsonValue[] = [];
  for (const eintrag of liste) {
    if (eintrag === null || typeof eintrag !== "object" || Array.isArray(eintrag)) {
      ohneDaten.push(eintrag);
      continue;
    }
    const feld = eintrag as Record<string, JsonValue>;
    const daten = feld.data_base64;
    const typ = feld.mime_type;
    if (typeof daten !== "string" || typeof typ !== "string") {
      ohneDaten.push(eintrag);
      continue;
    }
    bilder.push({ type: "image", data: daten, mimeType: typ });
    // Die Kenndaten bleiben: Ein Modell soll sagen koennen, welches Bild es
    // gerade beschreibt, ohne die Reihenfolge raten zu muessen.
    const { data_base64: _weg, ...kenndaten } = feld;
    ohneDaten.push({ ...kenndaten, data_in_content: true });
  }
  if (bilder.length === 0) return { rest: output, bilder: [] };

  return {
    rest: { ...output, result: { ...(roh as Record<string, JsonValue>), screenshots: ohneDaten } },
    bilder,
  };
}

function toMcpResult(
  context: RequestContext,
  output: Record<string, JsonValue>,
): CallToolResult {
  const { rest, bilder } = bilderHerausloesen(output);
  const encoded = JSON.stringify(rest);
  return {
    ...createProviderNeutralResult(
      context,
      rest,
      [
        {
          type: "text",
          text: encoded.length <= 80_000
            ? encoded
            : JSON.stringify({
                action_id: rest.action_id,
                status: rest.status ?? "completed",
                truncated: true,
              }),
        },
        ...bilder,
      ],
    ),
    structuredContent: rest,
  };
}

function executionError(
  context: RequestContext,
  publicOrigin: string,
  error: unknown,
  effect: "read" | "write",
  actionId?: string,
  phase?: DomainCallPhase,
  unknownOutcomeReason: string | null = null,
): CallToolResult {
  // The write is saved and held (2xx, result stored under the key): whatever failed after it —
  // in every tool set the check of the answer against the output schema — is no unknown outcome
  // (decision 2026-12-11). One place for all tool sets instead of each check on its own.
  // homepage-datenanker v1.5.3: a sent field the read-back did not show, without lock.
  if (phase?.not_saved) return fieldNotSavedResult(context, phase.not_saved.fields, phase.not_saved.created_id);
  if (phase?.saved) return savedResponseUnreadable(context, phase.saved.saved_id);
  return publicToolError(context, publicOrigin, error, effect, actionId, unknownOutcomeReason);
}

/** The way on after an unknown outcome, for the steps where "check the state" alone would mislead. */
const UNKNOWN_OUTCOME_REASON: Readonly<Record<string, (input: JsonValue) => string | null>> = {
  "cai.finance.48.audit_assignment:create": (input) => auditUnknownOutcome("create", input),
  "cai.finance.48.audit_assignment:reissue": (input) => auditUnknownOutcome("reissue", input),
  // A payout recorded or not: never pay or approve again before the receipt was looked at.
  "cai.finance.25.entry_correction:receipt_analyze": () => "receipt_analyze_unknown",
  "cai.finance.25.entry_correction:receipt_approve_claim": () => "receipt_approve_claim_unknown",
  "cai.finance.25.entry_correction:expense_claim_settle": () => "expense_claim_settle_unknown",
};
function unknownOutcomeReason(actionId: string, operation: string | undefined, input: JsonValue): string | null {
  return UNKNOWN_OUTCOME_REASON[`${actionId}:${operation}`]?.(input) ?? null;
}

function asToolSet(value: unknown): DomainToolSet {
  return value as DomainToolSet;
}

function definitionMap(
  definitions: Readonly<Record<string, unknown>>,
): Readonly<Record<string, DomainDefinition>> {
  return definitions as Readonly<Record<string, DomainDefinition>>;
}

function schemaMap(
  schemas: Readonly<Record<string, unknown>>,
): Readonly<Record<string, DomainSchemaContract>> {
  return schemas as Readonly<Record<string, DomainSchemaContract>>;
}

const DOMAIN_CONTRACT_GROUPS = [
  { family: "identity-club-member-team-role", definitions: definitionMap(K7_ACTION_DEFINITIONS), schemas: schemaMap(K7_ACTION_SCHEMAS),
    hasHandler: (id: string, operation: string) => Object.hasOwn(K7_ACTION_HANDLERS, id) },
  { family: "event-plan", definitions: definitionMap(K8_ACTION_DEFINITIONS), schemas: schemaMap(K8_ACTION_SCHEMAS),
    hasHandler: (id: string, operation: string) => hasK8OperationHandler(id as Parameters<typeof hasK8OperationHandler>[0], operation) },
  { family: "meeting-tournament", definitions: definitionMap(K9_ACTION_DEFINITIONS), schemas: schemaMap(K9_ACTION_SCHEMAS),
    hasHandler: (id: string, operation: string) => hasK9OperationHandler(id as Parameters<typeof hasK9OperationHandler>[0], operation) },
  { family: "booking-object-task", definitions: definitionMap(K10_ACTION_DEFINITIONS), schemas: schemaMap(K10_ACTION_SCHEMAS),
    hasHandler: (id: string, operation: string) => hasK10OperationHandler(id as Parameters<typeof hasK10OperationHandler>[0], operation) },
  { family: "supply-menu-shopping", definitions: definitionMap(K11_ACTION_DEFINITIONS), schemas: schemaMap(K11_ACTION_SCHEMAS),
    hasHandler: (id: string, operation: string) => hasK11OperationHandler(id as Parameters<typeof hasK11OperationHandler>[0], operation) },
  { family: "content-homepage-news-data", definitions: definitionMap(K12_ACTION_DEFINITIONS), schemas: schemaMap(K12_ACTION_SCHEMAS),
    hasHandler: (id: string, operation: string) => hasK12OperationHandler(id as Parameters<typeof hasK12OperationHandler>[0], operation) },
  { family: "sponsor-marketing", definitions: definitionMap(K13_ACTION_DEFINITIONS), schemas: schemaMap(K13_ACTION_SCHEMAS),
    hasHandler: (id: string, operation: string) => hasK13OperationHandler(id as Parameters<typeof hasK13OperationHandler>[0], operation) },
  { family: "finance", definitions: definitionMap(K14_ACTION_DEFINITIONS), schemas: schemaMap(K14_ACTION_SCHEMAS),
    hasHandler: (id: string, operation: string) => hasK14OperationHandler(id as Parameters<typeof hasK14OperationHandler>[0], operation) }
] as const;
const ALL_DEFINITION_MAPS = DOMAIN_CONTRACT_GROUPS.map((group) => group.definitions);

function highestRisk(operations: DomainOperation[]): ActionRisk {
  if (operations.some((operation) => operation.risk_class === "critical_write")) {
    return "critical_write";
  }
  if (operations.some((operation) =>
    operation.risk_class === "reversible_write")) {
    return "reversible_write";
  }
  return "read";
}

export {
  DEVELOPMENT_ONLY_ACTION_IDS,
  DEVELOPMENT_RELEASED_ACTION_IDS,
  DEVELOPMENT_UPSTREAMS,
  developmentUpstreamsHold,
  type DomainUpstreams,
} from "./development-only.ts";

export function availableIn(actionId: string, environment: OAuthEnvironment): boolean {
  return environment !== "production" || !DEVELOPMENT_ONLY_ACTION_IDS.has(actionId);
}

export function fullDomainReviewToolSummaries(environment: OAuthEnvironment = "production"): DomainToolSummary[] {
  const summaries = ALL_DEFINITION_MAPS
    .flatMap((items) => Object.values(items))
    .filter((definition) => definition.publication_state === "implemented" && availableIn(definition.action_id, environment))
    .map((definition) => {
      const operations = definitionOperations(definition);
      return {
        name: actionToolName(definition.action_id),
        ...actionCopy(
          definition,
          operations.map((operation) => operation.operation),
        ),
        required_scopes: requiredScopes(operations),
        read_only: operations.every(
          (operation) => operation.risk_class === "read",
        ),
        risk_class: highestRisk(operations),
      };
    });
  return [...summaries, structuredClone(ACTION_CONFIRM_TOOL_SUMMARY)]
    .sort((left, right) => left.name.localeCompare(right.name));
}

export interface DomainOperationContract {
  action_id: string;
  operation: string;
  source_action: string;
  source_path: string | null;
  handler: string;
  handler_present: boolean;
  dispatch_kind: "direct_handler" | "job_port" | "missing";
  dispatch_source: string;
  publication_state: string;
  blocker: string | null;
  required_scopes: readonly OAuthScope[];
  permission_policy: unknown;
  execution_gate: string;
  risk_class: ActionRisk;
  external_effect: string;
  backend_routes: readonly unknown[];
  input_schema: unknown;
  output_schema: unknown;
  input_schema_hash: string | null;
  output_schema_hash: string | null;
  schema_error: string | null;
}

function canonicalContractValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalContractValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, canonicalContractValue(item)]));
  }
  return value;
}

function contractHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonicalContractValue(value))).digest("hex");
}

/** Offline inventory from the same definitions and handlers used by registration.
 * Does not grant access, register tools or call services. A schema conversion
 * failure remains explicit rather than hashing an invented permissive schema.
 */
export function fullDomainOperationContracts(): DomainOperationContract[] {
  const rows: DomainOperationContract[] = [];
  for (const group of DOMAIN_CONTRACT_GROUPS) {
    for (const definition of Object.values(group.definitions)) {
      const schema = group.schemas[definition.action_id];
      let inputSchema: unknown = null;
      let outputSchema: unknown = null;
      let schemaError: string | null = null;
      try {
        if (!schema) throw new Error("missing_schema");
        inputSchema = z.toJSONSchema(schema.input);
        outputSchema = z.toJSONSchema(schema.output);
      } catch {
        schemaError = "schema_not_representable";
      }
      for (const operation of definitionOperations(definition)) {
        const hasHandler = group.hasHandler(definition.action_id, operation.operation);
        const usesJobPort = ["job", "confirmed_job"].includes(operation.execution_gate);
        const handler = `apps/mcp-server/src/tools/${group.family}/handlers.ts#${definition.action_id}/${operation.operation}`;
        rows.push({
          action_id: definition.action_id,
          operation: operation.operation,
          source_action: definition.source_action,
          source_path: definition.source_path ?? null,
          handler,
          handler_present: hasHandler,
          // A declared job port is not evidence of an injected worker.
          dispatch_kind: usesJobPort ? "job_port" : hasHandler ? "direct_handler" : "missing",
          dispatch_source: usesJobPort
            ? `apps/mcp-server/src/tools/${group.family}/${["sponsor-marketing", "finance"].includes(group.family) ? "tool-set" : "tool-sets"}.ts#job_starter.start`
            : handler,
          publication_state: definition.publication_state,
          blocker: definition.blocker,
          required_scopes: [...operation.required_scopes],
          permission_policy: structuredClone(operation.permission_policy ?? definition.permission_policy ?? null),
          execution_gate: operation.execution_gate,
          risk_class: operation.risk_class,
          external_effect: operation.external_effect ?? "none",
          backend_routes: structuredClone(operation.backend_routes ?? definition.backend_routes ?? []),
          input_schema: structuredClone(inputSchema),
          output_schema: structuredClone(outputSchema),
          // Hash the operation discriminator together with the complete action
          // schema: unions are preserved, never approximated by a branch guess.
          input_schema_hash: inputSchema === null ? null : contractHash({ operation: operation.operation, schema: inputSchema }),
          output_schema_hash: outputSchema === null ? null : contractHash({ operation: operation.operation, schema: outputSchema }),
          schema_error: schemaError,
        });
      }
    }
  }
  return rows.sort((a, b) => `${a.action_id}/${a.operation}`.localeCompare(`${b.action_id}/${b.operation}`));
}

export function fullDomainCatalogSummary(): {
  discovered_actions: number;
  published_domain_actions: number;
  blocked_action_ids: string[];
  replacement_action_ids: string[];
} {
  const definitions = ALL_DEFINITION_MAPS.flatMap((items) => Object.values(items));
  const blocked = definitions
    .filter((definition) => definition.publication_state !== "implemented")
    .map((definition) => definition.action_id)
    .sort();
  return {
    discovered_actions: definitions.length,
    published_domain_actions: definitions.length - blocked.length,
    blocked_action_ids: blocked,
    replacement_action_ids: Object.keys(FULL_CONNECTOR_REPLACEMENTS).sort(),
  };
}

export function fullDomainProtectedToolDescriptors(environment: OAuthEnvironment = "production"): Array<{
  tool_name: string;
  required_scopes: OAuthScope[];
}> {
  const summaries = fullDomainReviewToolSummaries(environment);
  const names = summaries.map((summary) => summary.name);
  if (new Set(names).size !== names.length) {
    throw new Error("Der vollständige Domain-Katalog enthält kollidierende Toolnamen.");
  }
  return summaries.map((summary) => ({
    tool_name: summary.name,
    required_scopes: [...summary.required_scopes],
  })).sort((left, right) => left.tool_name.localeCompare(right.tool_name));
}

// Schemas of the domain tools, built once per process instead of once per request
// (connector CPU 2026-12-06: ~420 tools rebuilt and converted on every POST). Each value
// is a pure function of its key; see schema-cache.ts. The external input schema and the
// output schemas depend only on the static catalog; the call schema also on the visible
// definition, which is part of its key in full (a JSON copy), so a request never gets a
// schema built for operations it does not see.
const EXTERNAL_INPUT_SCHEMAS = new WeakMap<z.ZodType, z.ZodType>();
const ACTION_OUTPUT_SCHEMAS = new WeakMap<DomainDefinition, z.ZodType>();
const CRITICAL_OUTPUT_SCHEMAS = new WeakMap<z.ZodType, z.ZodType>();
const CALL_SCHEMAS = new BoundedCache<string, z.ZodType>(4_096);
const CONFIRMED_OUTPUT_SCHEMAS = new BoundedCache<string, z.ZodType>(256);

function cachedCallSchema(definition: DomainDefinition, canonicalInput: z.ZodType): z.ZodType {
  const external = memoizeByIdentity(EXTERNAL_INPUT_SCHEMAS, canonicalInput,
    () => externalDomainInputSchema(canonicalInput));
  // The visible definition is plain catalog data (a filtered structuredClone); its JSON
  // is the whole of what callSchema reads from it.
  return CALL_SCHEMAS.getOrCreate(JSON.stringify(definition),
    () => callSchema(structuredClone(definition), external));
}

export function registerFullDomainRuntime(input: {
  server: McpServer;
  client: ComvenioApiClient;
  context: RequestContext;
  capability_snapshot: CapabilitySnapshot;
  environment: OAuthEnvironment;
  public_origin: string;
  state_store: DomainStateStore;
  advertised_security_schemes: Map<string, readonly ToolSecurityScheme[]>;
  job_files?: JobFilePlatform | null;
  /** The configured upstreams; without them no DEV-only action runs (§ 2.3, fail closed). */
  upstreams?: DomainUpstreams;
}): DomainRuntimeRegistration {
  const writeCoordinator = new DomainWriteCoordinator(input.state_store);
  // Every tool set writes through the tracked client (review 455a784d, finding 2).
  input = { ...input, client: writeCoordinator.track(input.client) };
  // Without the uploads-and-jobs group no job_starter exists and every job action stays hidden.
  const jobBinding = input.job_files?.bind({
    context: input.context,
    capability_snapshot: input.capability_snapshot,
    call: () => writeCoordinator.current(),
  }) ?? null;
  // Starting a job is a write: the wrapper marks the call's phase before the start.
  const jobStarter = jobBinding
    ? {
        job_starter: {
          supports: (actionId: string, operation: string) =>
            jobBinding.job_starter.supports(actionId, operation),
          start: (request: Parameters<typeof jobBinding.job_starter.start>[0]) => {
            writeCoordinator.markWriteDispatched();
            return jobBinding.job_starter.start(request);
          },
        },
      }
    : {};
  const k7Confirmation = new K7ConfirmationCoordinator(input.state_store);
  const domainConfirmationRouter = new DomainConfirmationRouter(
    input.state_store,
  );
  const eventConfirmation = new EventConfirmationPolicy({
    state_store: input.state_store,
  });
  const agendaConfirmation = new AgendaActionPolicy({
    state_store: input.state_store,
  });
  const supplyConfirmation = new SupplyChangeConfirmationPolicy({
    state_store: input.state_store,
  });
  const contentConfirmation = new ContentChangeConfirmationPolicy(
    undefined,
    input.state_store,
  );
  const sponsorConfirmation = new SponsorConfirmationPolicy(
    undefined,
    input.state_store,
  );
  const financeConfirmation = new FinanceConfirmationPolicy(
    undefined,
    input.state_store,
  );
  const bookingConfirmation = new BookingConflictPolicy(
    new AvailabilityContract(input.client),
    { preview_store: input.state_store },
  );
  const writeSafety = {
    execute: (
      request: DomainMutationRequest,
      mutation: () => Promise<JsonValue>,
    ) => writeCoordinator.execute(request, mutation),
    // finance-opening-correction v1 § 8 no. 3: the service key follows the key of the CLI call.
    idempotency_key: () => writeCoordinator.current()?.idempotency_key ?? null,
  };
  const groups: Array<{
    sets: DomainToolSet[];
    definitions: Readonly<Record<string, DomainDefinition>>;
    schemas: Readonly<Record<string, DomainSchemaContract>>;
  }> = [];

  const k7 = createK7ToolSets({ client: input.client, write_safety: writeSafety, ...jobStarter });
  groups.push({
    sets: Object.values(k7).map(asToolSet),
    definitions: definitionMap(K7_ACTION_DEFINITIONS),
    schemas: schemaMap(K7_ACTION_SCHEMAS),
  });
  const k8 = createK8ToolSets({
    client: input.client,
    write_safety: writeSafety,
    event_confirmation: eventConfirmation,
    ...jobStarter,
  });
  groups.push({
    sets: Object.values(k8).map(asToolSet),
    definitions: definitionMap(K8_ACTION_DEFINITIONS),
    schemas: schemaMap(K8_ACTION_SCHEMAS),
  });
  const k9 = createK9ToolSets({
    client: input.client,
    write_safety: writeSafety,
    agenda_confirmation: agendaConfirmation,
    ...jobStarter,
  });
  groups.push({
    sets: Object.values(k9).map(asToolSet),
    definitions: definitionMap(K9_ACTION_DEFINITIONS),
    schemas: schemaMap(K9_ACTION_SCHEMAS),
  });
  const k10 = createK10ToolSets({
    client: input.client,
    write_safety: writeSafety,
    booking_conflict: bookingConfirmation,
  });
  groups.push({
    sets: Object.values(k10).map(asToolSet),
    definitions: definitionMap(K10_ACTION_DEFINITIONS),
    schemas: schemaMap(K10_ACTION_SCHEMAS),
  });
  const k11 = createK11ToolSets({
    client: input.client,
    write_safety: writeSafety,
    confirmation: supplyConfirmation,
    ...jobStarter,
  });
  groups.push({
    sets: Object.values(k11).map(asToolSet),
    definitions: definitionMap(K11_ACTION_DEFINITIONS),
    schemas: schemaMap(K11_ACTION_SCHEMAS),
  });
  const k12 = createK12ToolSets({
    client: input.client,
    write_safety: writeSafety,
    confirmation: contentConfirmation,
    ...jobStarter,
  });
  groups.push({
    sets: Object.values(k12).map(asToolSet),
    definitions: definitionMap(K12_ACTION_DEFINITIONS),
    schemas: schemaMap(K12_ACTION_SCHEMAS),
  });
  const k13 = createK13ToolSet({
    client: input.client,
    write_safety: writeSafety,
    confirmation: sponsorConfirmation,
    ...jobStarter,
  });
  groups.push({
    sets: [asToolSet(k13)],
    definitions: definitionMap(K13_ACTION_DEFINITIONS),
    schemas: schemaMap(K13_ACTION_SCHEMAS),
  });
  const k14 = createK14ToolSet({
    client: input.client,
    write_safety: writeSafety,
    confirmation: financeConfirmation,
    ...jobStarter,
  });
  groups.push({
    sets: [asToolSet(k14)],
    definitions: definitionMap(K14_ACTION_DEFINITIONS),
    schemas: schemaMap(K14_ACTION_SCHEMAS),
  });

  interface RegisteredDomainAction {
    set: DomainToolSet;
    definition: DomainDefinition;
    schema: DomainSchemaContract;
    output_schema: z.ZodType;
    tool_name: string;
  }

  const registered = new Set<string>();
  const runtimeActions = new Map<string, RegisteredDomainAction>();
  const summaries: DomainToolSummary[] = [];

  async function executeAction(input_: {
    runtime: RegisteredDomainAction;
    parsed_input: JsonValue;
    idempotency_key: string | null;
    confirmation: z.infer<typeof confirmationSchema> | null;
    phase?: DomainCallPhase;
  }): Promise<Record<string, JsonValue>> {
    const definition = input_.runtime.definition;
    // Before validation, preview or write: a DEV-only action against other upstreams sends
    // nothing (contract dev-personas-kennwort v1 § 2.3), also not from action_confirm.
    if (DEVELOPMENT_ONLY_ACTION_IDS.has(definition.action_id) && !developmentUpstreamsHold(input.upstreams)) {
      throw createConnectorError({
        code: "CONFIG_INVALID",
        message: "Diese Aktion läuft nur gegen die festen Ziele der Entwicklungsumgebung.",
        request_id: input.context.request_id,
        retryable: false,
      });
    }
    const k7Critical = !definition.operations
      && definition.risk_class === "critical_write";
    const executionInput = !k7Critical && input_.confirmation
      && input_.parsed_input !== null
      && typeof input_.parsed_input === "object"
      && !Array.isArray(input_.parsed_input)
      ? z.json().parse({
          ...input_.parsed_input,
          confirmation: input_.confirmation,
        })
      : input_.parsed_input;
    // Second boundary behind the SDK's input check (and the only one for a
    // confirmation): a failed domain rule is the caller's input. Thrown bare, the
    // ZodError reached the caller as UNKNOWN_ERROR (Vereinsjahr-Simulation B21).
    // The issue texts stay internal: they may quote the input.
    if (!input_.runtime.schema.input.safeParse(executionInput).success) {
      throw createConnectorError({
        code: "VALIDATION_FAILED",
        message: "Die Eingabe verletzt eine Regel der Aktion.",
        request_id: input.context.request_id,
        retryable: false,
      });
    }
    const operation = selectedOperation(definition, executionInput);
    if (!operation) {
      throw createConnectorError({
        code: "PERMISSION_DENIED",
        message: "Die Teilaktion ist im aktuellen Rechtekontext nicht sichtbar.",
        request_id: input.context.request_id,
        retryable: false,
      });
    }
    const execute = (bound?: Record<string, JsonValue>) => writeCoordinator.run({
      action_id: definition.action_id,
      operation: operation.operation,
      idempotency_key: input_.idempotency_key,
      input: executionInput,
      phase: input_.phase ?? { write_dispatched: false },
    }, async () => {
      // A key that already holds a job puts the call past its last read before any pre-read of
      // the tool set: the earlier call's job may still write (review 65a93b90, finding 1). A
      // failed lookup leaves that open, so the call then counts as writing too.
      if (operation.execution_gate === "job" && jobBinding) {
        let held = true;
        try {
          held = await jobBinding.job_starter.holdsJob(definition.action_id, input.context);
        } finally {
          if (held) writeCoordinator.markWriteDispatched();
        }
      }
      return input_.runtime.set.execute({
        action_id: definition.action_id as never,
        input: executionInput,
        context: input.context,
        capability_snapshot: input.capability_snapshot,
        ...(bound ? { bound } : {}),
        idempotency_key: input_.idempotency_key,
      });
    });
    const prepareSet = input_.runtime.set;
    const result = k7Critical
      ? await k7Confirmation.confirmOrPreview({
          action_id: definition.action_id,
          operation: operation.operation,
          payload: input_.parsed_input,
          context: input.context,
          confirmation: input_.confirmation,
          execute,
          safe_summary: k7SafeSummary(definition.action_id, input_.parsed_input),
          ...(prepareSet.prepareConfirmation ? {
            prepare: () => prepareSet.prepareConfirmation!({
              action_id: definition.action_id as never,
              input: executionInput,
              context: input.context,
              capability_snapshot: input.capability_snapshot,
            }),
          } : {}),
        })
      : await execute();
    const parsedResult = z.record(z.string(), z.json()).parse(result);
    if (!confirmationPreview(parsedResult)) {
      input_.runtime.output_schema.parse(parsedResult);
    }
    return parsedResult;
  }

  for (const group of groups) {
    for (const set of group.sets) {
      const visible = set.listVisible({
        context: input.context,
        capability_snapshot: input.capability_snapshot,
        provider_tool_updates: "dynamic",
      });
      for (const definition of visible.sort((left, right) =>
        left.action_id.localeCompare(right.action_id))) {
        if (registered.has(definition.action_id)) continue;
        if (!availableIn(definition.action_id, input.environment)) continue;
        const schema = group.schemas[definition.action_id];
        const canonicalDefinition = group.definitions[definition.action_id];
        if (!schema || !canonicalDefinition) {
          throw new Error(
            `${definition.action_id}: Runtime-Schema oder Definition fehlt.`,
          );
        }
        const operations = definitionOperations(definition);
        const riskClass = highestRisk(operations);
        const toolName = actionToolName(definition.action_id);
        const scopes = requiredScopes(operations);
        const copy = actionCopy(
          definition,
          operations.map((operation) => operation.operation),
        );
        const securitySchemes: ToolSecurityScheme[] = [{
          type: "oauth2",
          scopes,
        }];
        const inputSchema = cachedCallSchema(definition, schema.input);
        const runtime: RegisteredDomainAction = {
          set,
          definition: canonicalDefinition,
          schema,
          output_schema: memoizeByIdentity(ACTION_OUTPUT_SCHEMAS, canonicalDefinition,
            () => actionOutputSchema(canonicalDefinition, schema.output)),
          tool_name: toolName,
        };
        runtimeActions.set(definition.action_id, runtime);
        input.advertised_security_schemes.set(toolName, securitySchemes);
        registerAppTool(input.server, toolName, {
          ...copy,
          inputSchema,
          outputSchema: riskClass === "critical_write"
            ? memoizeByIdentity(CRITICAL_OUTPUT_SCHEMAS, runtime.output_schema, () => outputUnion([
              runtime.output_schema,
              CONFIRMATION_WIDGET_SCHEMA,
            ]))
            : runtime.output_schema,
          annotations: annotations(operations),
          _meta: {
            ...(riskClass === "critical_write"
              ? confirmationToolMetadata(input.environment)._meta
              : {}),
            "comvenio/actionId": definition.action_id,
            securitySchemes: structuredClone(securitySchemes),
          },
        }, async (arguments_, extra) => {
          const parsed = inputSchema.parse(arguments_) as {
            input: unknown;
            idempotency_key?: string;
          };
          const parsedInput = bindOAuthClub(
            z.json().parse(parsed.input),
            input.context,
          );
          const phase: DomainCallPhase = { write_dispatched: false };
          try {
            const result = await executeAction({
              runtime,
              parsed_input: parsedInput,
              idempotency_key: parsed.idempotency_key ?? null,
              confirmation: null,
              phase,
            });
            const preview = confirmationPreview(result);
            if (preview) {
              if (
                !parsed.idempotency_key
                || !input.context.subject_id
                || !input.context.club_id
                || !input.context.capability_version
              ) {
                throw createConnectorError({
                  code: "CONFIG_INVALID",
                  message: "Die Wirkungsvorschau ist nicht vollständig an den aktuellen Kontext gebunden.",
                  request_id: input.context.request_id,
                  retryable: false,
                });
              }
              const operation = selectedOperation(
                canonicalDefinition,
                parsedInput,
              );
              if (!operation || operation.risk_class !== "critical_write") {
                throw createConnectorError({
                  code: "CONFIG_INVALID",
                  message: "Die Wirkungsvorschau gehört zu keiner kritischen Teilaktion.",
                  request_id: input.context.request_id,
                  retryable: false,
                });
              }
              // An older CLI confirms these steps by itself (person-confirmation.ts): without a person no
              // closed year changes and no entry pays a claim, so it gets no confirmation.
              const step = `${canonicalDefinition.action_id}:${operation.operation}`;
              if (input.context.surface === "cli" && PERSON_BY_EFFECTS.has(step)
                && leftToPerson(step, preview.effects) && !cliStopsForPerson(extra._meta)) {
                throw createConnectorError({
                  code: "CONFLICT",
                  message: "Diese Fassung des CLI hält vor der Bestätigung nicht für einen Menschen an.",
                  request_id: input.context.request_id,
                  retryable: false,
                  detail: CLI_UPDATE_REQUIRED,
                });
              }
              await domainConfirmationRouter.register({
                preview_id: preview.preview_id,
                confirmation_token: preview.confirmation_token,
                request_id: input.context.request_id,
                subject_id: input.context.subject_id,
                club_id: input.context.club_id,
                capability_version: input.context.capability_version,
                action_id: canonicalDefinition.action_id,
                tool_name: toolName,
                operation: operation.operation,
                input: parsedInput,
                idempotency_key: parsed.idempotency_key,
                expires_at: Date.parse(preview.expires_at),
              });
              return confirmationWidgetResult({
                definition: canonicalDefinition,
                operation,
                tool_name: toolName,
                context: input.context,
                capability_snapshot: input.capability_snapshot,
                preview,
                idempotency_key: parsed.idempotency_key,
                environment: input.environment,
                target_input: parsedInput,
              });
            }
            return toMcpResult(input.context, result);
          } catch (error) {
            // The reached phase decides the effect, not the gate's name: a call that failed
            // before it handed a write to the backend or started a job wrote nothing. A failed
            // preview behind any confirmation (the write runs in action_confirm) or a failed
            // pre-read is a failed read, not an unknown outcome. Every write passes the write
            // coordinator or the job starter, which mark the phase; an unknown operation counts
            // as writing.
            const operation = selectedOperation(canonicalDefinition, parsedInput);
            const wroteNothing = operation !== null && !phase.write_dispatched;
            return executionError(
              input.context,
              input.public_origin,
              error,
              operation?.risk_class === "read" || wroteNothing ? "read" : "write",
              canonicalDefinition.action_id,
              phase,
              unknownOutcomeReason(canonicalDefinition.action_id, operation?.operation, parsedInput),
            );
          }
        });
        registered.add(definition.action_id);
        summaries.push({
          name: toolName,
          ...copy,
          required_scopes: scopes,
          read_only: riskClass === "read",
          risk_class: riskClass,
        });
      }
    }
  }

  const visibleCritical = [...runtimeActions.values()].filter((runtime) =>
    highestRisk(definitionOperations(runtime.definition))
    === "critical_write");
  if (visibleCritical.length > 0) {
    const confirmedActionOutputSchema = CONFIRMED_OUTPUT_SCHEMAS.getOrCreate(
      visibleCritical.map((runtime) => runtime.definition.action_id).join(" "),
      () => outputUnion(visibleCritical.map((runtime) => runtime.output_schema)),
    );
    const securitySchemes: ToolSecurityScheme[] = [{
      type: "oauth2",
      scopes: ["club.read"],
    }];
    input.advertised_security_schemes.set(
      ACTION_CONFIRM_TOOL_SUMMARY.name,
      securitySchemes,
    );
    registerAppTool(input.server, ACTION_CONFIRM_TOOL_SUMMARY.name, {
      title: ACTION_CONFIRM_TOOL_SUMMARY.title,
      description: ACTION_CONFIRM_TOOL_SUMMARY.description,
      inputSchema: ACTION_CONFIRM_INPUT_SCHEMA,
      outputSchema: confirmedActionOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ...confirmationActionToolMetadata()._meta,
        securitySchemes: structuredClone(securitySchemes),
      },
    }, async (arguments_) => {
      const phase: DomainCallPhase = { write_dispatched: false };
      // The action of the confirmed preview: its reviewed reasons pass on confirm as on call
      // (finance-key-grant-cli v1 § 5: the refusals of grant_add arrive only here).
      let confirmedActionId: string | undefined;
      let wayOn: string | null = null;
      try {
        const parsed = ACTION_CONFIRM_INPUT_SCHEMA.parse(arguments_);
        const pending = await domainConfirmationRouter.consume({
          ...parsed,
          context: input.context,
        });
        confirmedActionId = pending.action_id;
        wayOn = unknownOutcomeReason(pending.action_id, pending.operation, pending.input);
        const runtime = runtimeActions.get(pending.action_id);
        const stillVisible = runtime?.set.listVisible({
          context: input.context,
          capability_snapshot: input.capability_snapshot,
          provider_tool_updates: "dynamic",
        }).some((definition) =>
          definition.action_id === pending.action_id);
        if (
          !runtime
          || runtime.tool_name !== pending.tool_name
          || !stillVisible
        ) {
          throw createConnectorError({
            code: "PERMISSION_DENIED",
            message: "Die kritische Aktion ist im aktuellen Rechtekontext nicht mehr verfügbar.",
            request_id: input.context.request_id,
            retryable: false,
          });
        }
        const operation = selectedOperation(
          runtime.definition,
          pending.input,
        );
        if (
          !operation
          || operation.operation !== pending.operation
          || operation.risk_class !== "critical_write"
        ) {
          throw createConnectorError({
            code: "CONFIRMATION_MISMATCH",
            message: "Die bestätigte Teilaktion stimmt nicht mehr mit der Vorschau überein.",
            request_id: input.context.request_id,
            retryable: false,
          });
        }
        const result = await executeAction({
          runtime,
          parsed_input: pending.input,
          idempotency_key: pending.idempotency_key,
          confirmation: {
            preview_id: parsed.preview_id,
            confirmation_token: parsed.confirmation_token,
          },
          phase,
        });
        if (confirmationPreview(result)) {
          throw createConnectorError({
            code: "CONFLICT",
            message: "Die Vorschau konnte nicht atomar bestätigt werden. Bitte erstelle eine neue Vorschau.",
            request_id: input.context.request_id,
            retryable: false,
          });
        }
        return toMcpResult(input.context, result);
      } catch (error) {
        // The reached phase decides, as in action_call: a confirmation that failed before it
        // handed the write to the write coordinator (the renewed preview, the binding check)
        // wrote nothing (review d3ed9f2a, 4). From the coordinator on it may have written.
        return executionError(input.context, input.public_origin, error, phase.write_dispatched ? "write" : "read", confirmedActionId, phase, wayOn);
      }
    });
  }

  return {
    tools: summaries.sort((left, right) => left.name.localeCompare(right.name)),
    blocked_action_ids: fullDomainCatalogSummary().blocked_action_ids,
    job_binding: jobBinding,
  };
}
