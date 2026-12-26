import { ToolVisibilityPolicy, type CapabilitySnapshot, type ProviderToolUpdateMode } from "@comvenio/auth";
import { createConnectorError, isConnectorError, normalizeRequestContext, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";
import { refusalNotes, withRefusalNotes } from "../../refusal-notes.ts";
import { K14_ACTION_DEFINITIONS, validateK14Definitions } from "./definitions.ts";
import { AUDIT_ASSIGNMENT_ACTION } from "./audit-link.ts";
import { CLAIM_CRITICAL, noteClaimRefusal } from "./expense-claims.ts";
import { executeK14Operation, hasK14OperationHandler, isAnswerWithheld } from "./handlers.ts";
import { checkBeforePreview, normalizeServiceInput } from "./hub.ts";
import { OPENING_CORRECTION_ACTION, OPENING_CORRECTION_OPERATION, openingCorrectionNotFound, rememberCliKey } from "./opening-correction.ts";
import { PAYMENT_NOTES_CRITICAL, REVERSAL_CRITICAL } from "./payment-notes.ts";
import { FinanceConfirmationPolicy } from "./policies.ts";
import { buildK14Preview, detailCode, DEVICE_NOT_WAITING, recalculationTokens, TAX_PROFILE_MISSING } from "./preview.ts";
import { RECEIPT_UPLOAD_ACTION_ID, readReceiptPositionTarget, readReceiptTarget } from "./receipt-upload.ts";
import { K14_ACTION_SCHEMAS } from "./schemas.ts";
import type { K14ActionDefinition, K14ActionResult, K14ExecutionDependencies, K14ExecutionRequest, K14MutationRequest, K14OperationDefinition } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };

// Alles, was am Plan selbst haengt — Lesen wie Schreiben.
const PLAN_ACTIONS = new Set<string>([
  "cai.finance.01.plan_list", "cai.finance.02.plan_show", "cai.finance.03.plan_create",
  "cai.finance.04.plan_update", "cai.finance.05.plan_close", "cai.finance.07.plan_copy",
]);
// finance-key-grant-cli v1 § 5: the refusals of grant_add that keep their code.
const GRANT_REFUSALS: ReadonlyMap<string, { code: string; message: string }> = new Map([
  ["grant_manage_required", { code: "grant_manage_required", message: "Zugang zum Finanzschlüssel gibt nur, wer Finanzen oder den Verein verwaltet (Kassier, Vereinsadmin) und entsperrt ist." }],
  ["target_has_no_finance_right", { code: "target_has_no_finance_right", message: "Die Person hat weder ein Finanzrecht noch eine wirksame Prüferzuweisung; erst Recht oder Zuweisung geben." }],
  // finance-audit-assignment v2 § 2.3 no. 4: the device of a person without an account.
  ["audit_link_four_eyes", { code: "audit_link_four_eyes", message: "Dieses Gerät darf nur eine andere Person freigeben: Wer den Code des Prüflinks kennt, gibt es nicht selbst frei." }],
]);
const AUDIT_LABEL_ASSIGNEE_ONLY = "audit_label_assignee_only";
const AUDIT_DEVICE_NOT_FOUND = "audit_device_not_found";
// Previews that bind the confirmation to the state they read: the confirmed call reads it
// again, and a changed state stops it (steuerprofil, second reading c13a79a9 finding 4).
// finance-payment-notes-cli v1 § 4.3: every critical step of the payment day and the payment
// groups binds its confirmation to a fingerprint of the read state; a change refuses the write.
// finance-opening-correction v1 § 8: the correction binds the figures of the service's preview.
const REREAD_ON_CONFIRM = new Set<string>(["cai.finance.42.tax_profile:recalculate", ...PAYMENT_NOTES_CRITICAL, ...REVERSAL_CRITICAL, ...CLAIM_CRITICAL, "cai.finance.24.money_account:opening_correction"]);

export interface K14VisibilityRequest { context: RequestContext; capability_snapshot: CapabilitySnapshot | null; provider_tool_updates?: ProviderToolUpdateMode; }
function error(context: RequestContext, code: Parameters<typeof createConnectorError>[0]["code"], message: string): Error { return createConnectorError({ code, message, request_id: context.request_id, retryable: false }); }
function assertJson(value: unknown, context: RequestContext): asserts value is JsonValue { if (!z.json().safeParse(value).success) throw error(context, "VALIDATION_FAILED", "Die Tool-Eingabe enthält ungültige JSON-Werte."); }
function operationFor(definition: K14ActionDefinition, input: JsonValue): K14OperationDefinition { const row = input !== null && typeof input === "object" && !Array.isArray(input) ? input : {}; const names = Object.keys(definition.operations); const name = typeof row.operation === "string" ? row.operation : names.length === 1 ? names[0] : null; const operation = name ? definition.operations[name] : null; if (!operation) throw new Error("Operation fehlt."); return operation; }
// Sucht ein ausdrueckliches `department_id: null` — im Rumpf wie in `changes`.
function setztAbteilungAufNull(value: JsonValue): boolean {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(setztAbteilungAufNull);
  return Object.entries(value).some(([key, entry]) => (key === "department_id" && entry === null) || setztAbteilungAufNull(entry));
}
function valuesFor(value: JsonValue, keys: Set<string>): string[] { if (value === null || typeof value !== "object") return []; if (Array.isArray(value)) return value.flatMap((entry) => valuesFor(entry, keys)); return Object.entries(value).flatMap(([key, entry]) => keys.has(key) && typeof entry === "string" ? [entry] : valuesFor(entry, keys)); }
function confirmationFrom(input: JsonValue): { preview_id: string; confirmation_token: string } | null { if (input === null || typeof input !== "object" || Array.isArray(input)) return null; const value = input.confirmation; return value !== null && typeof value === "object" && !Array.isArray(value) && typeof value.preview_id === "string" && typeof value.confirmation_token === "string" ? { preview_id: value.preview_id, confirmation_token: value.confirmation_token } : null; }
function withoutConfirmation(input: JsonValue): JsonValue { if (input === null || typeof input !== "object" || Array.isArray(input)) return input; return Object.fromEntries(Object.entries(input).filter(([key]) => key !== "confirmation")) as JsonValue; }
function visibilityDecision(visibility: ToolVisibilityPolicy, definition: K14ActionDefinition, operation: K14OperationDefinition, context: RequestContext, snapshot: CapabilitySnapshot | null, updates: ProviderToolUpdateMode) { return visibility.evaluate({ tool: { tool_name: `${definition.action_id}:${operation.operation}`, required_scopes: operation.required_scopes, permission_policy: operation.permission_policy, is_public: false }, context, snapshot, provider_tool_updates: updates, catalog_contains_tool: true }); }
function decisionError(operation: K14OperationDefinition, context: RequestContext, reason: ReturnType<typeof visibilityDecision>["reason"]): Error {
  if (reason === "SCOPE_REQUIRED") return createConnectorError({ code: "SCOPE_REQUIRED", message: "Der OAuth-Grant enthält den benötigten Finanz-Scope nicht.", request_id: context.request_id, retryable: false, required_scope: operation.required_scopes[0] });
  if (["TENANT_MISMATCH", "DEPARTMENT_MISMATCH"].includes(reason)) return error(context, "TENANT_MISMATCH", "Der Vereins- oder Abteilungskontext ist nicht zulässig.");
  if (reason === "CONTEXT_MISSING") return error(context, "CLUB_SELECTION_REQUIRED", "Bitte wähle zuerst einen Verein aus.");
  // Eine veraltete Berechtigungsauskunft ist kein fehlendes Recht. Als
  // PERMISSION_DENIED gemeldet — so machen es die anderen Bereiche — würde sie
  // den Menschen dazu bringen, seine Rechte zu prüfen, und die stimmen. Zu
  // erneuern ist die Verbindung, und genau das sagt AUTH_REQUIRED. Ein eigener
  // Code wäre treffender, aber die Fehler-Union teilen sich alle Bereiche.
  if (reason === "VERSION_STALE") return error(context, "AUTH_REQUIRED", "Die Berechtigungsauskunft ist veraltet. Bitte die Verbindung erneuern.");
  return error(context, "PERMISSION_DENIED", "Die Finanz-Aktion ist im aktuellen Berechtigungskontext nicht erlaubt.");
}
function validateRuntime(): void {
  for (const definition of Object.values(K14_ACTION_DEFINITIONS)) {
    if (!K14_ACTION_SCHEMAS[definition.action_id]) throw new Error(`${definition.action_id}: Schema fehlt.`);
    // A job operation has no inline handler: a registered background executor carries it out.
    for (const operation of Object.values(definition.operations)) if (operation.execution_gate !== "job" && !hasK14OperationHandler(definition.action_id, operation.operation)) throw new Error(`${definition.action_id}:${operation.operation}: Handler fehlt.`);
  }
}

export class FinanceToolSet {
  readonly #dependencies: K14ExecutionDependencies; readonly #visibility: ToolVisibilityPolicy; readonly #confirmation: NonNullable<K14ExecutionDependencies["confirmation"]>;
  constructor(dependencies: K14ExecutionDependencies, visibility = new ToolVisibilityPolicy()) { validateK14Definitions(); validateRuntime(); this.#dependencies = dependencies; this.#visibility = visibility; this.#confirmation = dependencies.confirmation ?? new FinanceConfirmationPolicy(); }
  listDefinitions(): K14ActionDefinition[] { return Object.values(K14_ACTION_DEFINITIONS).map((definition) => structuredClone(definition)); }
  // Kein `publicReadContracts`: Es gibt keine öffentliche Sicht auf die
  // Vereinsbuchhaltung, und ein leerer Vertrag wäre eine Einladung, später
  // einen hineinzuschreiben.
  listVisible(input: K14VisibilityRequest): K14ActionDefinition[] {
    const context = normalizeRequestContext(input.context);
    return this.listDefinitions().flatMap((definition) => {
      const operations = Object.fromEntries(Object.values(definition.operations).filter((operation) => {
        if (["write_safety", "confirmation"].includes(operation.execution_gate) && !this.#dependencies.write_safety) return false;
        // A job operation shows only where a background executor is registered for it (D-CAI-023).
        if (operation.execution_gate === "job" && !this.#dependencies.job_starter?.supports(definition.action_id, operation.operation)) return false;
        return visibilityDecision(this.#visibility, definition, operation, context, input.capability_snapshot, input.provider_tool_updates ?? "dynamic").visible;
      }).map((operation) => [operation.operation, operation]));
      return Object.keys(operations).length ? [{ ...definition, operations }] : [];
    });
  }

  async execute(requestInput: K14ExecutionRequest): Promise<K14ActionResult> {
    const context = normalizeRequestContext(requestInput.context);
    const definition = K14_ACTION_DEFINITIONS[requestInput.action_id];
    if (!definition) throw error(context, "NOT_FOUND", "Die angeforderte Finanz-Aktion ist nicht verfügbar.");
    let input: unknown;
    try { input = K14_ACTION_SCHEMAS[definition.action_id].input.parse(requestInput.input); } catch (cause) { if (cause instanceof z.ZodError) throw error(context, "VALIDATION_FAILED", "Die Tool-Eingabe entspricht nicht dem freigegebenen Finanz-Schema."); throw cause; }
    assertJson(input, context);
    let operation: K14OperationDefinition;
    try { operation = operationFor(definition, input); } catch { throw error(context, "VALIDATION_FAILED", "Die angeforderte Teiloperation ist nicht freigegeben."); }
    if (!context.club_id) throw error(context, "CLUB_SELECTION_REQUIRED", "Bitte wähle zuerst einen Verein aus.");
    // Numbers and booleans as text, converted once the way the service converts them: the preview
    // and the execution use this one input (Gegenlesen 51b24773..1aba4c74, 8).
    input = normalizeServiceInput(definition.action_id, operation.operation, input as JsonValue, context);
    assertJson(input, context);
    if (valuesFor(input, new Set(["club_id"])).some((id) => id !== context.club_id)) throw error(context, "TENANT_MISMATCH", "Der Tool-Aufruf gehört nicht zum ausgewählten Verein.");
    if (context.department_id && valuesFor(input, new Set(["department_id"])).some((id) => id !== context.department_id)) throw error(context, "TENANT_MISMATCH", "Die Aktion überschreitet den gewählten Abteilungskontext.");
    // Die vereinsweite Zusammenfassung enthält notwendig die Zahlen aller
    // Abteilungen. Wer in einem Abteilungskontext arbeitet, bekommt sie nicht
    // gefiltert, sondern gar nicht — mit dem Hinweis auf die Aktion, die passt.
    if (definition.action_id === "cai.finance.14.summary" && operation.operation === "total" && context.department_id) {
      throw error(context, "TENANT_MISMATCH", "Die vereinsweite Zusammenfassung ist im Abteilungskontext nicht verfügbar. Nutze die Teiloperation „by_department“.");
    }
    // Ein Jahresplan gehört dem Verein, nicht einer Abteilung: Er trägt das
    // verfügbare Kapital und den Status, der für ALLE Abteilungen gilt. Im
    // Abteilungskontext wäre jede Planaktion eine Grenzüberschreitung — Lesen
    // zeigt das Vereinskapital, Schreiben sperrt oder öffnet das Jahr für
    // Abteilungen, die nichts davon wissen. Der Filter `department_scope`
    // leistet das nicht: `optional` heisst „darf, muss aber nicht", und die
    // Pläne tragen selbst kein `department_id`, an dem der Abgleich greifen
    // könnte. Fremdvalidierung Runde 1 (2026-09-21).
    if (PLAN_ACTIONS.has(definition.action_id) && context.department_id) {
      throw error(context, "TENANT_MISMATCH", "Der Jahresplan gehört dem Verein, nicht einer Abteilung. Wechsle in den vereinsweiten Kontext.");
    }
    // The same for the tax profile (steuerprofil v1 § 1): its regime and input tax decide the
    // VAT of the entries of every department, and it carries the club's tax number.
    if (definition.action_id === "cai.finance.42.tax_profile" && context.department_id) {
      throw error(context, "TENANT_MISMATCH", "Das Steuerprofil gehört dem Verein, nicht einer Abteilung. Wechsle in den vereinsweiten Kontext.");
    }
    // Ein Posten ohne Abteilung ist vereinsweit. Im Abteilungskontext angelegt,
    // entstünde er ausserhalb der eigenen Grenze — deshalb wird sie hier
    // gesetzt statt stillschweigend weggelassen.
    if (definition.action_id === "cai.finance.09.position_create" && context.department_id
      && !valuesFor(input, new Set(["department_id"])).length) {
      throw error(context, "VALIDATION_FAILED", "Im Abteilungskontext braucht ein Budgetposten die eigene Abteilung in „department_id“.");
    }
    // `department_id: null` ist keine Auslassung, sondern eine Verschiebung:
    // Der Posten wird vereinsweit und verlaesst damit die eigene Abteilung.
    // Der Abgleich oben sieht das nicht — `valuesFor` sammelt nur Strings.
    // Fremdvalidierung Runde 2 (2026-09-21).
    if (context.department_id && setztAbteilungAufNull(input)) {
      throw error(context, "TENANT_MISMATCH", "Einen Posten aus der Abteilung in den vereinsweiten Bereich zu verschieben, verlangt einen vereinsweiten Kontext.");
    }
    const decision = visibilityDecision(this.#visibility, definition, operation, context, requestInput.capability_snapshot, "dynamic");
    if (!decision.authorized) throw decisionError(operation, context, decision.reason);
    const snapshot = requestInput.capability_snapshot;
    if (!snapshot) throw error(context, "PERMISSION_DENIED", "Der aktuelle Berechtigungskontext fehlt.");
    const mutationRequest: K14MutationRequest = { definition, operation, input, context, capability_snapshot: snapshot };
    const safeMutationRequest = { ...mutationRequest, input: withoutConfirmation(input) };
    const mutation = () => {
      // finance-opening-correction v1 § 8 no. 3: the service key follows the key of this CLI call.
      if (definition.action_id === OPENING_CORRECTION_ACTION && operation.operation === OPENING_CORRECTION_OPERATION) {
        rememberCliKey(input as JsonObject, this.#dependencies.write_safety?.idempotency_key?.() ?? null);
      }
      return executeK14Operation(definition.action_id, operation.operation, input, context, this.#dependencies.client);
    };
    try {
      let result: JsonValue; let status: K14ActionResult["status"] = "completed";
      if (operation.execution_gate === "job") {
        if (!this.#dependencies.job_starter) throw error(context, "CONFIG_INVALID", "Der sichere Datei-Job-Start ist nicht konfiguriert.");
        // A receipt the service would refuse is refused here, where the caller sees the reason;
        // the job checks again before it consumes the file.
        if (definition.action_id === RECEIPT_UPLOAD_ACTION_ID) {
          // Exactly one of both is set (input schema); a position needs no entry yet (finance-receipt-upload v1 § 2.2).
          const target = input as { entry_id?: string; position_id?: string };
          if (typeof target.position_id === "string") await readReceiptPositionTarget(this.#dependencies.client, context, target.position_id);
          else await readReceiptTarget(this.#dependencies.client, context, String(target.entry_id));
        }
        result = await this.#dependencies.job_starter.start(mutationRequest);
      } else if (operation.execution_gate === "inline") result = await mutation();
      else if (operation.execution_gate === "write_safety") { if (!this.#dependencies.write_safety) throw error(context, "CONFIG_INVALID", "Der Write-Safety-Flow ist nicht konfiguriert."); result = await this.#dependencies.write_safety.execute(safeMutationRequest, mutation); }
      else {
        if (!this.#dependencies.write_safety) throw error(context, "CONFIG_INVALID", "Der Write-Safety-Flow ist nicht konfiguriert.");
        // The preview reads (sub positions, the frame so far) only for the call
        // that shows it; the confirmed call needs no second read — unless the preview
        // binds the confirmation to what it read.
        const reread = REREAD_ON_CONFIRM.has(`${definition.action_id}:${operation.operation}`);
        const previewClient = confirmationFrom(input) && !reread ? undefined : this.#dependencies.client;
        await checkBeforePreview(definition.action_id, operation.operation, input as JsonValue, context, previewClient);
        const preview = await buildK14Preview(definition, operation, input as JsonValue, context, previewClient);
        // The confirmed service preview belongs to the effect — its whole binding, token and
        // counters: a key that ran with one preview never answers another one with its stored
        // result (review d3ed9f2a, 3; 7b1dcac0, 1).
        // The same for the payment day and the groups: a stored "day A" never answers a new
        // confirmation made after the day had changed to B (Gegenlesen bc4e4228, 4).
        // finanz-fluss v1.6 § 4 no. 2: the check of a reversal (closed periods, refusals, tax note) is bound too.
        const bound = recalculationTokens.has(input as JsonObject) || PAYMENT_NOTES_CRITICAL.includes(`${definition.action_id}:${operation.operation}`)
          || REVERSAL_CRITICAL.includes(`${definition.action_id}:${operation.operation}`)
          // The payout too: a stored "day A" never answers a confirmation made for another day or account.
          || CLAIM_CRITICAL.includes(`${definition.action_id}:${operation.operation}`);
        const keyed = bound && preview.binding !== undefined
          ? { ...safeMutationRequest, input: { ...(safeMutationRequest.input as JsonObject), preview_binding: preview.binding } }
          : safeMutationRequest;
        result = await this.#confirmation.confirmOrPreview({ mutation: mutationRequest, ...preview, confirmation: confirmationFrom(input) }, () => this.#dependencies.write_safety!.execute(keyed, mutation));
        if (result !== null && typeof result === "object" && !Array.isArray(result) && result.confirmation_required === true) status = "confirmation_required";
      }
      // A sent write whose outcome is unknown (sendKeepingKey): the key keeps it, the answer is
      // an unknown outcome — also where the output schema would take any JSON (entry_create).
      if (isAnswerWithheld(result)) throw error(context, "UPSTREAM_UNAVAILABLE", "Der Fachservice hat keine freigegebene Antwort geliefert.");
      const parsed = K14_ACTION_SCHEMAS[definition.action_id].output.safeParse(result);
      if (!parsed.success) throw error(context, "UPSTREAM_UNAVAILABLE", "Der Fachservice hat keine freigegebene Antwort geliefert.");
      assertJson(parsed.data, context);
      return { action_id: definition.action_id, operation: operation.operation, status, result: parsed.data };
    } catch (cause) {
      // Expense claims: the sentence of the service's code; a 403 and a 404 keep only that sentence.
      noteClaimRefusal(`${definition.action_id}:${operation.operation}`, cause);
      if (isConnectorError(cause) && cause.code === "PERMISSION_DENIED") {
        await this.#dependencies.on_backend_forbidden?.({ action_id: definition.action_id, operation: operation.operation, context });
        // finance-key-grant-cli v1 § 5: the two refusals of a grant name their next step (a treasurer
        // gives access; the person needs a finance right or an assignment first). Both answer only
        // after the finance check in the club of the sign-in; every other refusal stays generic.
        const grantRefusal = definition.action_id === "cai.finance.40.crypto" && operation.operation === "grant_add" ? GRANT_REFUSALS.get(detailCode(cause.detail) ?? "") : undefined;
        if (grantRefusal) throw createConnectorError({ code: "PERMISSION_DENIED", message: grantRefusal.message, detail: grantRefusal.code, request_id: context.request_id, retryable: false });
        // finance-audit-assignment v1.3 § 2: the label is set only by a person with an effective, independent
        // assignment; a finance right alone no longer suffices. It answers after the finance check of the sign-in's club.
        if (definition.action_id === "cai.finance.21.plan_period" && operation.operation === "audit_label_set" && detailCode(cause.detail) === AUDIT_LABEL_ASSIGNEE_ONLY) {
          throw createConnectorError({ code: "PERMISSION_DENIED", message: "Als geprüft kennzeichnen darf nur, wer für diesen Plan eine wirksame, unabhängige Prüferzuweisung hat.", detail: AUDIT_LABEL_ASSIGNEE_ONLY, request_id: context.request_id, retryable: false });
        }
        throw withRefusalNotes(error(context, "PERMISSION_DENIED", "Der Finance-Service hat die Buchhaltungs-Aktion im aktuellen Kontext abgelehnt."), refusalNotes(cause));
      }
      if (isConnectorError(cause) && cause.code === "NOT_FOUND") {
        // One reason of a 404 names nothing foreign: the club of the sign-in has no tax profile
        // (steuerprofil v1 § 1, finding 7). Every other 404 keeps saying nothing.
        if (definition.action_id === "cai.finance.42.tax_profile" && detailCode(cause.detail) === TAX_PROFILE_MISSING) throw createConnectorError({ code: "NOT_FOUND", message: "Der Verein hat noch kein Steuerprofil, auch keines aus einem Vorjahr.", detail: TAX_PROFILE_MISSING, request_id: context.request_id, retryable: false });
        // finance-key-grant-cli v1 § 5: the preview of grant_add found no waiting device (nothing sent).
        if (definition.action_id === "cai.finance.40.crypto" && operation.operation === "grant_add" && cause.detail === DEVICE_NOT_WAITING) throw cause;
        // finance-opening-correction v1 § 8 no. 4: not_found (plan or account not of the club, or not
        // kept in the plan) passes as its code; the text after it can name an account and stays behind.
        if (definition.action_id === OPENING_CORRECTION_ACTION && openingCorrectionNotFound(operation.operation, cause.detail)) {
          throw createConnectorError({ code: "NOT_FOUND", message: "Der Plan oder das Geldkonto wurde nicht gefunden oder wird in diesem Plan nicht geführt.", detail: "not_found", request_id: context.request_id, retryable: false });
        }
        // finance-audit-assignment v2 § 8.2: the assignment is of the club, the device is none of its devices.
        if (definition.action_id === AUDIT_ASSIGNMENT_ACTION && operation.operation === "device_remove" && detailCode(cause.detail) === AUDIT_DEVICE_NOT_FOUND) {
          throw createConnectorError({ code: "NOT_FOUND", message: "Dieses Gerät gehört nicht zu dieser Zuweisung oder wurde schon entfernt.", detail: AUDIT_DEVICE_NOT_FOUND, request_id: context.request_id, retryable: false });
        }
        throw withRefusalNotes(error(context, "NOT_FOUND", "Der angeforderte Finanz-Datensatz wurde nicht gefunden."), refusalNotes(cause));
      }
      throw cause;
    }
  }
}
export function createK14ToolSet(dependencies: K14ExecutionDependencies): FinanceToolSet { return new FinanceToolSet(dependencies); }
