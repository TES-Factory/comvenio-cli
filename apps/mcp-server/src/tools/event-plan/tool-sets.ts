import { ToolVisibilityPolicy, type CapabilitySnapshot, type ProviderToolUpdateMode } from "@comvenio/auth";
import {
  createConnectorError,
  isConnectorError,
  normalizeRequestContext,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";
import { z } from "zod";

import { K8_ACTION_DEFINITIONS, validateK8Definitions } from "./definitions.ts";
import { executeK8Operation, hasK8OperationHandler, k8ReplayGuard } from "./handlers.ts";
import { EventConfirmationPolicy } from "./preview-confirmation.ts";
import { buildEventPreview } from "./preview.ts";
import { K8_ACTION_SCHEMAS } from "./schemas.ts";
import type {
  K8ActionDefinition,
  K8ActionId,
  K8ActionResult,
  K8Domain,
  K8ExecutionDependencies,
  K8ExecutionRequest,
  K8OperationDefinition,
} from "./types.ts";

export interface K8VisibilityRequest {
  context: RequestContext;
  capability_snapshot: CapabilitySnapshot | null;
  provider_tool_updates?: ProviderToolUpdateMode;
}

function connectorError(
  context: RequestContext,
  code: Parameters<typeof createConnectorError>[0]["code"],
  message: string,
): Error {
  return createConnectorError({ code, message, request_id: context.request_id, retryable: false });
}

function assertJsonValue(value: unknown, context: RequestContext): asserts value is JsonValue {
  if (!z.json().safeParse(value).success) throw connectorError(context, "VALIDATION_FAILED", "Die Tool-Eingabe enthält ungültige JSON-Werte.");
}

function inputOperation(definition: K8ActionDefinition, input: JsonValue): K8OperationDefinition {
  const data = input !== null && typeof input === "object" && !Array.isArray(input) ? input : {};
  const names = Object.keys(definition.operations);
  const name = typeof data.operation === "string" ? data.operation : names.length === 1 ? names[0] : null;
  const operation = name ? definition.operations[name] : null;
  if (!operation) throw new Error("Die Teiloperation ist nicht definiert.");
  return operation;
}

function targetDepartmentIds(value: JsonValue): string[] {
  if (value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(targetDepartmentIds);
  return Object.entries(value).flatMap(([key, entry]) => key === "department_id" && typeof entry === "string" ? [entry] : targetDepartmentIds(entry));
}

function visibilityDecision(
  visibility: ToolVisibilityPolicy,
  actionId: K8ActionId,
  operation: K8OperationDefinition,
  context: RequestContext,
  snapshot: CapabilitySnapshot | null,
  providerToolUpdates: ProviderToolUpdateMode,
) {
  return visibility.evaluate({
    tool: {
      tool_name: `${actionId}:${operation.operation}`,
      required_scopes: operation.required_scopes,
      permission_policy: operation.permission_policy,
      is_public: false,
    },
    context,
    snapshot,
    provider_tool_updates: providerToolUpdates,
    catalog_contains_tool: true,
  });
}

function decisionError(
  operation: K8OperationDefinition,
  context: RequestContext,
  reason: ReturnType<typeof visibilityDecision>["reason"],
): Error {
  if (reason === "SCOPE_REQUIRED") {
    return createConnectorError({ code: "SCOPE_REQUIRED", message: "Der OAuth-Grant enthält nicht alle erforderlichen Event-/Datei-Scopes.", request_id: context.request_id, retryable: false, required_scope: operation.required_scopes[0] });
  }
  if (reason === "TENANT_MISMATCH" || reason === "DEPARTMENT_MISMATCH") return connectorError(context, "TENANT_MISMATCH", "Der Vereins- oder Abteilungskontext ist nicht zulässig.");
  if (reason === "CONTEXT_MISSING") return connectorError(context, "CLUB_SELECTION_REQUIRED", "Bitte wähle zuerst einen Verein aus.");
  return connectorError(context, "PERMISSION_DENIED", "Die Event-/Plan-Aktion ist im aktuellen Berechtigungskontext nicht erlaubt.");
}

function confirmationFrom(input: JsonValue): { preview_id: string; confirmation_token: string } | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input.confirmation;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return typeof value.preview_id === "string" && typeof value.confirmation_token === "string"
    ? { preview_id: value.preview_id, confirmation_token: value.confirmation_token }
    : null;
}

function validateK8RuntimeCoverage(): void {
  for (const definition of Object.values(K8_ACTION_DEFINITIONS)) {
    if (!K8_ACTION_SCHEMAS[definition.action_id]) throw new Error(`${definition.action_id}: Schema fehlt.`);
    for (const operation of Object.values(definition.operations)) {
      if (operation.execution_gate !== "job" && !hasK8OperationHandler(definition.action_id, operation.operation)) {
        throw new Error(`${definition.action_id}:${operation.operation}: Handler fehlt.`);
      }
    }
  }
}

/**
 * Operations that ask for a confirmation in one direction only (guest-feed v2.1): the safe direction
 * (a moment off the canvas, the brake pulled) is written at once, the other one is confirmed. Their
 * risk class stays critical_write, so the preview and the confirmation route work as for any other
 * critical write; the rule only lets the safe call skip them.
 */
const CONFIRMS_WHEN: Readonly<Record<string, (input: { [key: string]: JsonValue }) => boolean>> = {
  "cai.event.36.feed_list_post_moderation_approve_reject:leinwand": (input) => input.leinwand === true,
  "cai.event.43.live_pause:set": (input) => input.pausiert === false,
  // guest-clubs v6.1 § 4.4: only switching a public naming on is confirmed; every other change, also switching off, goes as before.
  "cai.event.29.guest_club_list_invite_resend_update_cancel_respond:update": (input) => {
    const changes = input.changes;
    return changes !== null && typeof changes === "object" && !Array.isArray(changes) && (changes.table_public === true || changes.public_consent === true);
  },
  // festival-overview v1.1 § 4.8: setting the flag is confirmed, taking it back is the safe direction.
  "cai.event.14.contact_list_add_update_delete:dienstnummer": (input) => input.dienstnummer === true,
  // festival-setup v1 § 6: resetting "eingerichtet" brings the setup list back for every planner, so it is confirmed;
  // setting it is the planner's own click in the list and needs no confirmation.
  "cai.event.49.festival_setup_set:eingerichtet": (input) => input.eingerichtet === false,
};

export function confirmsBeforeWriting(actionId: string, operation: string, input: JsonValue): boolean {
  const rule = CONFIRMS_WHEN[`${actionId}:${operation}`];
  if (rule === undefined) return true;
  return input !== null && typeof input === "object" && !Array.isArray(input) ? rule(input) : true;
}

export abstract class K8ToolSet {
  readonly domain: K8Domain;
  readonly #dependencies: K8ExecutionDependencies;
  readonly #visibility: ToolVisibilityPolicy;
  readonly #confirmation: EventConfirmationPolicy;

  protected constructor(
    domain: K8Domain,
    dependencies: K8ExecutionDependencies,
    visibility: ToolVisibilityPolicy = new ToolVisibilityPolicy(),
  ) {
    validateK8Definitions();
    validateK8RuntimeCoverage();
    this.domain = domain;
    this.#dependencies = dependencies;
    this.#visibility = visibility;
    this.#confirmation = new EventConfirmationPolicy();
  }

  listDefinitions(): K8ActionDefinition[] {
    return Object.values(K8_ACTION_DEFINITIONS).filter((item) => item.domain === this.domain).map((item) => structuredClone(item));
  }

  listVisible(input: K8VisibilityRequest): K8ActionDefinition[] {
    const context = normalizeRequestContext(input.context);
    return this.listDefinitions().flatMap((definition) => {
      if (definition.publication_state !== "implemented") return [];
      const operations = Object.fromEntries(Object.values(definition.operations).filter((operation) => {
        if ((operation.execution_gate === "write_safety" || operation.execution_gate === "event_confirmation") && !this.#dependencies.write_safety) return false;
        if (operation.execution_gate === "job" && !this.#dependencies.job_starter?.supports(definition.action_id, operation.operation)) return false;
        return visibilityDecision(this.#visibility, definition.action_id, operation, context, input.capability_snapshot, input.provider_tool_updates ?? "dynamic").visible;
      }).map((operation) => [operation.operation, operation]));
      return Object.keys(operations).length ? [{ ...definition, operations }] : [];
    });
  }

  async execute(requestInput: K8ExecutionRequest): Promise<K8ActionResult> {
    const context = normalizeRequestContext(requestInput.context);
    const definition = K8_ACTION_DEFINITIONS[requestInput.action_id];
    if (!definition || definition.domain !== this.domain || definition.publication_state !== "implemented") {
      throw connectorError(context, "NOT_FOUND", "Die angeforderte Event-/Plan-Aktion ist nicht verfügbar.");
    }
    let input: unknown;
    try {
      input = K8_ACTION_SCHEMAS[definition.action_id].input.parse(requestInput.input);
    } catch (error) {
      if (error instanceof z.ZodError) throw connectorError(context, "VALIDATION_FAILED", "Die Tool-Eingabe entspricht nicht dem freigegebenen Event-/Plan-Schema.");
      throw error;
    }
    assertJsonValue(input, context);
    let operation: K8OperationDefinition;
    try {
      operation = inputOperation(definition, input);
    } catch {
      throw connectorError(context, "VALIDATION_FAILED", "Die angeforderte Teiloperation ist nicht freigegeben.");
    }
    if (context.club_id === null) throw connectorError(context, "CLUB_SELECTION_REQUIRED", "Bitte wähle zuerst einen Verein aus.");
    const data = input !== null && typeof input === "object" && !Array.isArray(input) ? input : {};
    if (data.club_id !== context.club_id) throw connectorError(context, "TENANT_MISMATCH", "Der Tool-Aufruf gehört nicht zum ausgewählten Verein.");

    const decision = visibilityDecision(this.#visibility, definition.action_id, operation, context, requestInput.capability_snapshot, "dynamic");
    if (!decision.authorized) throw decisionError(operation, context, decision.reason);
    const snapshot = requestInput.capability_snapshot;
    if (!snapshot) throw connectorError(context, "PERMISSION_DENIED", "Der aktuelle Berechtigungskontext fehlt.");
    if (context.department_id !== null && targetDepartmentIds(input).some((id) => id !== context.department_id)) {
      throw connectorError(context, "TENANT_MISMATCH", "Die Aktion überschreitet den gewählten Abteilungskontext.");
    }

    const idempotencyKey = requestInput.idempotency_key ?? null;
    const mutation = async (bound?: { [key: string]: JsonValue }) => executeK8Operation(definition.action_id, operation.operation, input, context, this.#dependencies.client, bound, idempotencyKey);
    const replayGuard = k8ReplayGuard(definition.action_id, operation.operation, input, context, this.#dependencies.client);
    const replay = replayGuard ? { replay_guard: replayGuard } : {};
    try {
      let result: JsonValue;
      const confirmed = operation.execution_gate === "event_confirmation" && confirmsBeforeWriting(definition.action_id, operation.operation, input);
      const gate = operation.execution_gate === "event_confirmation" && !confirmed ? "write_safety" : operation.execution_gate;
      if (gate === "job") {
        if (!this.#dependencies.job_starter) throw connectorError(context, "CONFIG_INVALID", "Der sichere Event-Datei-Job-Start ist nicht konfiguriert.");
        result = await this.#dependencies.job_starter.start({ definition, operation, input, context, capability_snapshot: snapshot });
      } else if (gate === "write_safety") {
        if (!this.#dependencies.write_safety) throw connectorError(context, "CONFIG_INVALID", "Der Write-Safety-Flow ist nicht konfiguriert.");
        result = await this.#dependencies.write_safety.execute({ definition, operation, input, context, capability_snapshot: snapshot, ...replay }, () => mutation());
      } else if (gate === "event_confirmation") {
        if (!this.#dependencies.write_safety) throw connectorError(context, "CONFIG_INVALID", "Der Write-Safety-Flow ist nicht konfiguriert.");
        const preview = await buildEventPreview(definition, operation, input, context, this.#dependencies.client, idempotencyKey);
        const confirmationPort = this.#dependencies.event_confirmation ?? this.#confirmation;
        try {
          result = await confirmationPort.confirmOrPreview({ mutation: { definition, operation, input, context, capability_snapshot: snapshot }, ...preview, confirmation: confirmationFrom(input) }, (bound) => this.#dependencies.write_safety!.execute({ definition, operation, input, context, capability_snapshot: snapshot, ...replay }, () => mutation(bound)));
        } catch (error) {
          if (!isConnectorError(error) && error instanceof Error && /Bestätigung/u.test(error.message)) {
            throw connectorError(context, "CONFIRMATION_MISMATCH", "Die Bestätigung ist ungültig, abgelaufen oder passt nicht mehr zur Wirkungsvorschau.");
          }
          throw error;
        }
      } else {
        result = await mutation();
      }
      const contract = K8_ACTION_SCHEMAS[definition.action_id];
      const parsed = contract.output.safeParse(result);
      if (!parsed.success) throw connectorError(context, "UPSTREAM_UNAVAILABLE", "Der Fachservice hat keine freigegebene Event-/Plan-Antwort geliefert.");
      assertJsonValue(parsed.data, context);
      const needsConfirmation = parsed.data !== null && typeof parsed.data === "object" && !Array.isArray(parsed.data) && parsed.data.confirmation_required === true;
      // menu-sold-out-staff v1 MSO-A9: the answer of a completed write must have the contract's form;
      // another form fails here, after the write was saved (SAVED_RESPONSE_UNREADABLE in the runtime).
      const check = needsConfirmation ? undefined : contract.results?.[operation.operation];
      if (check && !check(parsed.data, input)) throw connectorError(context, "UPSTREAM_UNAVAILABLE", "Der Fachservice hat keine freigegebene Event-/Plan-Antwort geliefert.");
      return { action_id: definition.action_id, operation: operation.operation, status: needsConfirmation ? "confirmation_required" : "completed", result: parsed.data };
    } catch (error) {
      if (isConnectorError(error) && error.code === "PERMISSION_DENIED") {
        await this.#dependencies.on_backend_forbidden?.({ action_id: definition.action_id, operation: operation.operation, context });
        // The service's reason stays on the error: publicToolError lets only reviewed sentences
        // (a festival invitation between clubs that are neither friends nor in one community)
        // reach the customer, any other text stays cut. Dropping it here showed only the
        // catalog sentence "your role lacks the right" (test festival 2026-12-10).
        throw createConnectorError({
          code: "PERMISSION_DENIED",
          message: "Der Fachservice hat die Event-/Plan-Aktion im aktuellen Kontext abgelehnt.",
          request_id: context.request_id,
          retryable: false,
          ...(error.detail !== undefined ? { detail: error.detail } : {}),
        });
      }
      if (isConnectorError(error) && error.code === "NOT_FOUND") {
        // One reviewed reason survives: the event has no page skeleton yet, the next step is
        // set with create: true (event-seite-geruest v1 § 8; public-tool-error REVIEWED_NOT_FOUND).
        if (definition.action_id === "cai.event.35.page_scaffold" && error.detail === "scaffold_not_found") {
          throw createConnectorError({ code: "NOT_FOUND", message: "Dieses Event hat noch kein Gerüst.", request_id: context.request_id, retryable: false, detail: "scaffold_not_found" });
        }
        // v4 stage 3: the event has no menu template (delete), or the service has not switched on
        // stage 3 yet (404 stufe_aus of the menu template). Both fixed words of the own event.
        if (definition.action_id === "cai.event.35.page_scaffold" && error.detail === "menu_template_not_found") {
          throw createConnectorError({ code: "NOT_FOUND", message: "Dieses Event hat keine Kartenvorlage.", request_id: context.request_id, retryable: false, detail: "menu_template_not_found" });
        }
        if (definition.action_id === "cai.event.35.page_scaffold" && error.detail === "stufe_aus") {
          throw createConnectorError({ code: "NOT_FOUND", message: "Diese Funktion ist noch nicht freigegeben.", request_id: context.request_id, retryable: false, detail: "stufe_aus" });
        }
        // guest-feed v2.1 GF21-A3: the CLI's own stop before a write, the post or report is not in this event's
        // moderation list (fixed words with their sentences in public-errors.ts).
        if (definition.action_id === "cai.event.36.feed_list_post_moderation_approve_reject" && (error.detail === "feed_post_unknown" || error.detail === "feed_report_unknown")) {
          throw createConnectorError({ code: "NOT_FOUND", message: error.message, request_id: context.request_id, retryable: false, detail: error.detail });
        }
        // festival-areas v1 § 7.4: the run is unknown at this festival (the connector's preview or the service's 404).
        if (definition.action_id === "cai.event.44.area_merge" && error.detail === "area_merge_lauf_unbekannt") {
          throw createConnectorError({ code: "NOT_FOUND", message: "Diesen Lauf gibt es für dieses Fest nicht.", request_id: context.request_id, retryable: false, detail: error.detail });
        }
        // event-loeschen v1 § 2.1: the event is unknown (or of another club) at the dry run; the reviewed reason.
        if (definition.action_id === "cai.event.45.event_delete" && error.detail === "event_delete_event_nicht_gefunden") {
          throw createConnectorError({ code: "NOT_FOUND", message: "Dieses Event gibt es nicht.", request_id: context.request_id, retryable: false, detail: error.detail });
        }
        // festival-announcement v1.1 § 10: the preview or the request is unknown at this festival; the reviewed reasons.
        if ((definition.action_id === "cai.event.46.announce" || definition.action_id === "cai.event.47.supply_requests")
          && (error.detail === "festival_announcement_vorschau_unbekannt" || error.detail === "festival_announcement_nicht_gefunden" || error.detail === "festival_supply_nicht_gefunden")) {
          throw createConnectorError({ code: "NOT_FOUND", message: error.message, request_id: context.request_id, retryable: false, detail: error.detail });
        }
        // festival-setup v1 § 1 Nr. 3: no right, an unknown festival or one of another club; the same reviewed reason.
        if ((definition.action_id === "cai.event.48.festival_setup" || definition.action_id === "cai.event.49.festival_setup_set") && error.detail === "festival_setup_nicht_gefunden") {
          throw createConnectorError({ code: "NOT_FOUND", message: "Dieses Fest gibt es für dich nicht.", request_id: context.request_id, retryable: false, detail: error.detail });
        }
        // festival-setup v2 § 2.3, § 2.4: the same reviewed reason for the festival lead.
        if (definition.action_id === "cai.event.50.festival_lead" && error.detail === "festival_lead_nicht_gefunden") {
          throw createConnectorError({ code: "NOT_FOUND", message: "Dieses Fest gibt es für dich nicht.", request_id: context.request_id, retryable: false, detail: error.detail });
        }
        throw connectorError(context, "NOT_FOUND", "Die angeforderte Event-/Plan-Ressource wurde nicht gefunden.");
      }
      throw error;
    }
  }
}

export class EventToolSet extends K8ToolSet {
  constructor(dependencies: K8ExecutionDependencies) { super("event", dependencies); }
}

export class PlanToolSet extends K8ToolSet {
  constructor(dependencies: K8ExecutionDependencies) { super("plan", dependencies); }
}

/** event-copy v1 § 5.4: the club stage of the texts of the event pages (cai.club.41). */
export class ClubCopyToolSet extends K8ToolSet {
  constructor(dependencies: K8ExecutionDependencies) { super("club", dependencies); }
}

export function createK8ToolSets(dependencies: K8ExecutionDependencies): { event: EventToolSet; plan: PlanToolSet; club: ClubCopyToolSet } {
  return { event: new EventToolSet(dependencies), plan: new PlanToolSet(dependencies), club: new ClubCopyToolSet(dependencies) };
}
