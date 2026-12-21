import type { CapabilitySnapshot } from "@comvenio/auth";
import type { ComvenioApiClient, ComvenioHttpMethod } from "@comvenio/comvenio-client";
import type { JsonValue, OAuthScope, RequestContext } from "@comvenio/connector-contracts";
import type { ActionRisk, PermissionPolicy } from "@comvenio/tool-catalog";
import type { z } from "zod";

// 06 fehlt mit Absicht: `plan-reopen` verlangt im Dienst eine PLATTFORMROLLE
// (finance_plans.py:183 — `is_platform_admin`, also MasterAdmin oder
// Developer), kein Vereinsrecht. Die `PermissionPolicy` des Connectors kennt
// nur Vereinsrechte aus dem Capability-Snapshot; sie kann eine Plattformrolle
// gar nicht pruefen. Die Aktion waere damit fuer jeden Vereinsnutzer sichtbar,
// bestaetigungspflichtig — und danach immer 403. Eine Attrappe. Wer ein
// geschlossenes Jahr wieder oeffnen muss, tut es ueber das CLI mit einem
// Plattform-Konto: `comvenio finance plan-reopen --year <jahr> --reason "…"`.
// Gefunden in der Fremdvalidierung Runde 1 (2026-09-21).
export const K14_FINANCE_ACTION_IDS = [
  "cai.finance.01.plan_list", "cai.finance.02.plan_show", "cai.finance.03.plan_create", "cai.finance.04.plan_update",
  "cai.finance.05.plan_close", "cai.finance.07.plan_copy", "cai.finance.08.position_list",
  "cai.finance.09.position_create", "cai.finance.10.position_show", "cai.finance.11.position_update", "cai.finance.12.position_delete",
  "cai.finance.13.position_import_shopping", "cai.finance.14.summary", "cai.finance.15.entry_list", "cai.finance.16.entry_create",
  "cai.finance.17.entry_show", "cai.finance.18.entry_update", "cai.finance.19.entry_delete", "cai.finance.20.entry_approve",
  // Finance Hub vollständig (hub.ts, 2026-09-23): alles, was der Dienst über Plan, Position und
  // Buchung hinaus kann — damit das CLI über die OAuth-Anmeldung den ganzen Bereich bedient.
  "cai.finance.21.plan_period", "cai.finance.22.plan_lifecycle", "cai.finance.23.settings", "cai.finance.24.money_account",
  "cai.finance.25.entry_correction", "cai.finance.26.cash_report", "cai.finance.27.department_transfer", "cai.finance.28.plan_result",
  "cai.finance.29.procedure_doc", "cai.finance.30.audit_export", "cai.finance.31.finance_views", "cai.finance.32.investment_plan",
  "cai.finance.33.investment_item", "cai.finance.34.investment_funding", "cai.finance.35.investment_scenario", "cai.finance.36.budget_organigram",
  // budget-saison-03: Saisons, Saisonbaum, Saisonrahmen, Vorschlag des Haushaltsrahmens.
  "cai.finance.37.budget_season",
  "cai.finance.38.entry_detail",
  // bereich-als-sicht-04: Zeitraum einer Abteilung, Sicht, Rahmen je Fenster, Posten im Fenster.
  "cai.finance.39.budget_period",
  // Datenhoheit Stufe 2 (R-06, D-08): status, own device key, own grant and unlock —
  // the CLI unlocks before each finance command with its paired device key.
  "cai.finance.40.crypto",
  // Receipt for a booking entry from a local file (--file): connector upload, then a job that
  // stores it as a finance receipt of the entry's plan and attaches it to the entry.
  "cai.finance.41.receipt_upload",
  // Contract steuerprofil v1 § 7: the tax profile of the club per year with the recalculation
  // of the VAT of its entries, and the year dependent tax values.
  "cai.finance.42.tax_profile", "cai.finance.43.tax_values",
  // Contract steuerprofil v2.5 § H.2: the read-only D15 probe of the payment dates.
  // 44 is held for cai.finance.44.tax_profile_v2 (steuerprofil v2).
  "cai.finance.45.payment_date_probe",
  // Contract finance-payment-notes-cli v1 § 1: the payment day of an entry with its chain of notes,
  // and the payment groups.
  "cai.finance.46.payment_date", "cai.finance.47.document_group",
  // Contract finance-audit-assignment v1 § 3, § 8: who audits which budget year, until when.
  // Managing side only (list, create, end); reading as an auditor is not part of the CLI.
  "cai.finance.48.audit_assignment",
  // Contracts steuerprofil v2.4 § C, v2 § 5 and v2.2 § A: the clarification cases, the declarations
  // towards the tax office and the input tax allocation keys of the club.
  "cai.finance.49.tax_clarification", "cai.finance.50.tax_declaration", "cai.finance.51.input_tax_key",
] as const;

export type K14ActionId = (typeof K14_FINANCE_ACTION_IDS)[number];
export type K14ExecutionGate = "inline" | "write_safety" | "confirmation" | "job";
export interface K14BackendRoute {
  method: ComvenioHttpMethod;
  // content: only the receipt job (cai.finance.41) stores the file before it attaches it.
  service: "finance" | "content";
  normalized_path_template: string;
  purpose: "read" | "mutation" | "preflight" | "job_input";
}
export interface K14OperationDefinition {
  operation: string;
  required_scopes: readonly OAuthScope[];
  permission_policy: PermissionPolicy;
  risk_class: ActionRisk;
  execution_gate: K14ExecutionGate;
  backend_routes: readonly K14BackendRoute[];
  external_effect: "none" | "comvenio_private" | "comvenio_public";
}
export interface K14ActionDefinition {
  action_id: K14ActionId;
  domain: "finance";
  source_action: string;
  source_path: "src/commands/finance.ts";
  operations: Readonly<Record<string, K14OperationDefinition>>;
  publication_state: "implemented";
  blocker: null;
}
export interface K14ActionSchemaContract { input: z.ZodType; output: z.ZodType; }
export interface K14ExecutionRequest { action_id: K14ActionId; input: unknown; context: RequestContext; capability_snapshot: CapabilitySnapshot | null; }
export interface K14MutationRequest { definition: K14ActionDefinition; operation: K14OperationDefinition; input: JsonValue; context: RequestContext; capability_snapshot: CapabilitySnapshot; }
export interface K14WriteSafetyPort {
  execute(request: K14MutationRequest, mutation: () => Promise<JsonValue>): Promise<JsonValue>;
  /** The idempotency key of the running call (the CLI's key), where the runtime names it. */
  idempotency_key?(): string | null;
}
/** What a preview shows and binds (buildK14Preview). */
export interface K14PreviewContent {
  subject: string;
  summary: string;
  effects: JsonValue[];
  /** A sentence for the confirmation view; without it the view keeps its generic sentence. */
  safe_summary?: string;
  /** The state the preview read; the confirmation reads it again and refuses a changed one. */
  binding?: string;
  /** The refusal for a changed binding with its reason; without it a generic CONFLICT. */
  binding_stale?: (confirmed: string | null) => Error;
  /** false: the number of affected records is known only after the run. */
  affected_known?: false;
  /** The exact number of records the run changes, counted by the service's preview. */
  affected_count?: number;
}
export interface K14ConfirmationRequest extends K14PreviewContent {
  mutation: K14MutationRequest;
  confirmation: { preview_id: string; confirmation_token: string } | null;
}
export interface K14ConfirmationPort {
  confirmOrPreview(request: K14ConfirmationRequest, mutation: () => Promise<JsonValue>): Promise<JsonValue>;
}
export interface K14JobStartPort {
  /** True only for an operation with a registered background executor; others stay hidden (D-CAI-023). */
  supports(action_id: string, operation: string): boolean;
  start(request: K14MutationRequest): Promise<JsonValue>;
}
export interface K14ExecutionDependencies {
  client: ComvenioApiClient;
  write_safety?: K14WriteSafetyPort;
  confirmation?: K14ConfirmationPort;
  job_starter?: K14JobStartPort;
  on_backend_forbidden?: (input: { action_id: K14ActionId; operation: string; context: RequestContext }) => void | Promise<void>;
}
export interface K14ActionResult extends Record<string, JsonValue> {
  action_id: K14ActionId;
  operation: string;
  status: "completed" | "confirmation_required";
  result: JsonValue;
}
