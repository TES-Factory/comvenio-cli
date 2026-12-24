import type { CapabilitySnapshot } from "@comvenio/auth";
import type { ComvenioApiClient, ComvenioHttpMethod } from "@comvenio/comvenio-client";
import type { JsonValue, OAuthScope, RequestContext } from "@comvenio/connector-contracts";
import type { ActionRisk, PermissionPolicy } from "@comvenio/tool-catalog";
import type { z } from "zod";

export const K8_EVENT_ACTION_IDS = [
  "cai.event.01.list",
  "cai.event.02.show",
  "cai.event.03.create",
  "cai.event.04.update",
  "cai.event.05.publish",
  "cai.event.06.delete",
  "cai.event.07.template_list_create_clone_instantiate",
  "cai.event.08.series_list_show_create_materialize_promote_recurring_promote_yearly_n",
  "cai.event.09.area_list_add_show_update_delete_bulk_copy",
  "cai.event.10.assignment_list_add_remove_clear",
  "cai.event.11.lead_list_add_update_delete",
  "cai.event.12.area_note_list_add_update_delete",
  "cai.event.13.program_list_add_update_delete_reorder",
  "cai.event.14.contact_list_add_update_delete",
  "cai.event.15.resource_list_add_set_remove_link_show_link_update_link_delete_usage_u",
  "cai.event.16.attachment_list_show_add_update_delete",
  "cai.event.17.tag_category_and_assignment_workflows",
  "cai.event.18.sponsor_and_sponsor_program_workflows",
  "cai.event.19.invitation_and_club_invitation_workflows",
  "cai.event.20.registration_list_add_stats_show_update_adjust_delete_aggregate",
  "cai.event.22.design_theme_and_asset_workflows",
  "cai.event.23.copy_set_reset",
  "cai.event.24.dj_settings_and_request_workflows",
  "cai.event.25.external_sync_workflows",
  "cai.event.26.instance_previous_next_compare_clone_next",
  "cai.event.27.child_list_create_invitation_summary",
  "cai.event.28.menu_list_assign_unassign",
  "cai.event.29.guest_club_list_invite_resend_update_cancel_respond",
  "cai.event.30.parade_get_set_export",
  "cai.event.31.festival_kinds_profile_template_apply",
  "cai.event.32.meal_get_set_orders_summary_export_order",
  "cai.event.33.own_group_get_set",
  "cai.event.34.table_suggest_confirm",
  "cai.event.35.page_scaffold",
  "cai.event.36.feed_list_post_moderation_approve_reject",
  // homepage-datenanker v1.3: image of a moment (guest-feed upload with ticket) and the public
  // anchor sources of the festival page as a guest reads them (both DEV only).
  "cai.event.37.feed_image_upload",
  "cai.event.38.public_anchor_sources",
  // event-anfrage v1 § 3.3, § 4.4: the club's festival requests (page "Festanfragen"), DEV only.
  "cai.event.39.festival_requests",
  // festival-overview v1 § 8: the festival's overview for the planner's festival square, DEV only.
  "cai.event.41.festival_overview",
  // event-festival-public-sections v3 § 1.4: the festival roles with consent per purpose (Festzug, 3D plan), DEV only.
  "cai.event.40.festival_roles",
  // festival-roles v1 § 3.1-3.3, § 10.2: the festival's role types and the club's templates, DEV only.
  "cai.event.42.festival_role_types",
  // guest-feed v2.1 § 2: the emergency brake "Mitmachen pausieren" of a festival, DEV only.
  "cai.event.43.live_pause",
  // festival-areas v1 § 7, § 8: the merge of the day areas of a festival (dry run, run, roll back, compare), DEV only.
  "cai.event.44.area_merge",
  // event-loeschen v1 § 7: deleting a festival day or an event with all its days; stage 1 only the preview (dry run), DEV only.
  "cai.event.45.event_delete",
  // festival-announcement v1.1 § 8: the announcement to the helpers (preview, then confirmation), its list and the own ones, DEV only.
  "cai.event.46.announce",
  // festival-announcement v1.1 § 6, § 8: supply requests of a festival (list, own, report, take over, brought, give back), DEV only.
  "cai.event.47.supply_requests",
  // festival-setup v1 § 6: the setup state of a festival (read) and "eingerichtet" / skipped steps (write), DEV only.
  "cai.event.48.festival_setup",
  "cai.event.49.festival_setup_set",
  // festival-setup v2 § 2.3, § 2.4, § 4: the festival lead of a festival (get, set), DEV only.
  "cai.event.50.festival_lead",
  // event-kurzadresse v1 § 4, § 4.9: the short address and the preview of an event (show, check, set, delete, release), DEV only.
  "cai.event.51.public_address",
  // publication v1 § 7.6, v2 § 5.3, § 13: publications from Comvenio Studio (list, show, preview; confirm, reject and
  // withdraw with confirmation), DEV only.
  "cai.event.52.studio_publication_list",
  "cai.event.53.studio_publication_show",
  "cai.event.54.studio_publication_preview",
  "cai.event.55.studio_publication_confirm",
  "cai.event.56.studio_publication_reject",
  "cai.event.57.studio_publication_withdraw",
] as const;

export const K8_PLAN_ACTION_IDS = [
  "cai.plan.01.list",
  "cai.plan.02.show",
  "cai.plan.03.create",
  "cai.plan.04.update",
  "cai.plan.05.delete",
  "cai.plan.06.zone_list_create_update_delete_link_unlink",
  "cai.plan.07.table_create_duplicate_update_delete",
  "cai.plan.08.marker_create_update_delete",
  "cai.plan.09.guest_list_add_update_delete",
  "cai.plan.10.detail",
  "cai.plan.11.export",
  "cai.plan.12.illustrate",
  "cai.plan.13.compose",
  "cai.plan.14.model",
  // Saalplanung (event-festival-catering v4 § 1, § 4): lock, unlock with reason, pin, keep_clear (DEV only).
  "cai.plan.15.layout",
  // event-lageplan-3d v3 § 2, § 11: the surroundings of a main plan (places, ways, legend, surfaces), DEV only.
  "cai.plan.16.surroundings",
  // event-lageplan-3d v3.2 § 6: sponsors of the festival on the surfaces flaeche_* of the model, DEV only.
  "cai.plan.17.surfaces",
] as const;

// event-copy v1 § 5.4: the club stage of the texts of all event pages of the club (club-service), DEV only.
export const K8_CLUB_ACTION_IDS = [
  "cai.club.41.event_copy_defaults",
  // fest-social-publishing v1 § 2: the club's Instagram connections (event-service): list, check, disconnect. DEV only.
  "cai.club.48.social_connections",
] as const;

export const K8_ACTION_IDS = [...K8_EVENT_ACTION_IDS, ...K8_PLAN_ACTION_IDS, ...K8_CLUB_ACTION_IDS] as const;

export type K8ActionId = (typeof K8_ACTION_IDS)[number];
export type K8Domain = "event" | "plan" | "club";
export type K8ExecutionGate = "inline" | "write_safety" | "event_confirmation" | "job";

export interface K8BackendRoute {
  method: ComvenioHttpMethod;
  // message: the event's guest feed (moments), cai.event.36/37/38; content: the guest-feed image
  // upload (cai.event.37) and the event's public news (cai.event.38); club: the friendship check
  // in the preview of a guest club invitation (cai.event.29 invite).
  // connector: answered by the connector itself without a request (cai.event.23 keys, event-copy v1 § 5.1).
  service: "event" | "supply" | "message" | "content" | "club" | "connector";
  normalized_path_template: string;
  purpose: "read" | "mutation" | "preflight";
}

export interface K8OperationDefinition {
  operation: string;
  required_scopes: readonly OAuthScope[];
  permission_policy: PermissionPolicy;
  risk_class: ActionRisk;
  execution_gate: K8ExecutionGate;
  backend_routes: readonly K8BackendRoute[];
  external_effect: "none" | "comvenio_private" | "comvenio_public" | "third_party";
}

export interface K8ActionDefinition {
  action_id: K8ActionId;
  domain: K8Domain;
  source_action: string;
  source_path: string;
  operations: Readonly<Record<string, K8OperationDefinition>>;
  publication_state: "implemented" | "blocked";
  blocker: string | null;
}

/**
 * The check of a saved write's answer per operation (menu-sold-out-staff v1 MSO-A9): false means the
 * answer has another form than the contract's; the runtime reports that as SAVED_RESPONSE_UNREADABLE.
 */
export type K8ResultCheck = (result: JsonValue, input: JsonValue) => boolean;

export interface K8ActionSchemaContract {
  input: z.ZodType;
  output: z.ZodType;
  results?: Readonly<Record<string, K8ResultCheck>>;
}

export interface EventPreviewContract extends Record<string, JsonValue> {
  preview_id: string;
  confirmation_token: string;
  action_id: K8ActionId;
  operation: string;
  subject: string;
  summary: string;
  effects: JsonValue[];
  expires_at: string;
  // Optional "safe_summary" (the sentence of the confirmation dialog, at most 1,000 characters)
  // travels through the index signature.
}

export interface K8ExecutionRequest {
  action_id: K8ActionId;
  input: unknown;
  context: RequestContext;
  capability_snapshot: CapabilitySnapshot | null;
  /**
   * The idempotency key of the call (the same for call and confirm). festival-announcement v1.1 § 8 forms the
   * service's own `schluessel` from it, so a repeat with the same key sends the same key to the service.
   */
  idempotency_key?: string | null;
}

export interface K8MutationRequest {
  definition: K8ActionDefinition;
  operation: K8OperationDefinition;
  input: JsonValue;
  context: RequestContext;
  capability_snapshot: CapabilitySnapshot;
  /**
   * Runs before a repeat with the same idempotency key is answered with the stored result; a
   * refusal replaces the result (event-anfrage v1.2 § 4: the right at exactly this row).
   */
  replay_guard?: () => Promise<void>;
}

export interface K8WriteSafetyPort {
  execute(request: K8MutationRequest, mutation: () => Promise<JsonValue>): Promise<JsonValue>;
}

export interface K8JobStartPort {
  /** True only for an operation with a registered background executor; others stay hidden (D-CAI-023). */
  supports(action_id: string, operation: string): boolean;
  start(request: K8MutationRequest): Promise<JsonValue>;
}

export interface EventConfirmationRequest {
  mutation: K8MutationRequest;
  subject: string;
  summary: string;
  safe_summary?: string;
  affected_count?: number;
  // The count is known only after the write; impact_summary says what is created instead.
  affected_known?: false;
  impact_summary?: string;
  effects: JsonValue[];
  /**
   * What the preview read and the confirmation must send as the person saw it (guest-feed v2.1
   * GF21-A1: the freigabe_stand of a moment). Stored with the confirmation, handed to the write
   * on confirm, never part of the preview the caller sees.
   */
  bound?: { [key: string]: JsonValue };
  confirmation: { preview_id: string; confirmation_token: string } | null;
}

export interface EventConfirmationPort {
  confirmOrPreview(request: EventConfirmationRequest, mutation: (bound?: { [key: string]: JsonValue }) => Promise<JsonValue>): Promise<JsonValue>;
}

export interface K8ExecutionDependencies {
  client: ComvenioApiClient;
  write_safety?: K8WriteSafetyPort;
  job_starter?: K8JobStartPort;
  event_confirmation?: EventConfirmationPort;
  on_backend_forbidden?: (input: {
    action_id: K8ActionId;
    operation: string;
    context: RequestContext;
  }) => void | Promise<void>;
}

export interface K8ActionResult extends Record<string, JsonValue> {
  action_id: K8ActionId;
  operation: string;
  status: "completed" | "confirmation_required";
  result: JsonValue;
}

export type K8ActionHandler = (
  input: JsonValue,
  context: RequestContext,
  client: ComvenioApiClient,
) => Promise<JsonValue>;
