import type { CapabilitySnapshot } from "@comvenio/auth";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import type {
  JsonValue,
  OAuthScope,
  RequestContext,
} from "@comvenio/connector-contracts";
import type {
  ActionRisk,
  DepartmentScope,
  PermissionPolicy,
} from "@comvenio/tool-catalog";
import type { z } from "zod";

export const K7_ACTION_IDS = [
  "cai.whoami.01.whoami",
  "cai.club.01.info",
  "cai.club.02.update",
  "cai.club.03.settings",
  "cai.club.04.settings_update",
  "cai.club.05.design",
  "cai.club.06.department_list",
  "cai.club.07.department_show",
  "cai.club.08.department_add",
  "cai.club.09.department_update",
  "cai.club.10.department_delete",
  "cai.club.11.weekly_preview_create",
  "cai.club.12.weekly_preview_list",
  "cai.club.13.forum_board_list",
  "cai.club.14.forum_thread_list",
  "cai.club.15.font_upload",
  "cai.club.16.automation_list",
  "cai.club.17.automation_options",
  "cai.club.18.automation_show",
  "cai.club.19.automation_runs",
  "cai.club.20.automation_create",
  "cai.club.21.automation_update",
  "cai.club.22.automation_pause",
  "cai.club.23.automation_resume",
  "cai.club.24.automation_run",
  "cai.club.25.automation_delete",
  // Club friendships (contract club-friendships-cli v1, Tom 2026-12-07: "Ja, allgemein").
  "cai.club.26.friendship_list",
  "cai.club.27.friendship_requests",
  "cai.club.28.friendship_check",
  "cai.club.29.friendship_request",
  "cai.club.30.friendship_respond",
  "cai.club.31.friendship_end",
  // Org chart positions and the club messenger (contract cli-organigramm-messenger v1, draft).
  "cai.club.32.position_list",
  "cai.club.33.position_create",
  "cai.club.34.position_update",
  "cai.club.35.position_delete",
  "cai.club.36.channel_list",
  "cai.club.37.channel_create",
  "cai.club.38.message_list",
  "cai.club.39.message_post",
  "cai.club.40.font_remove",
  // Release of club data for Comvenio Studio (contract club-data-read v1 § 4.4).
  "cai.club.42.studio_share_get",
  "cai.club.43.studio_share_set",
  "cai.club.44.studio_share_revoke",
  // Club switch for the sign-in with Comvenio Studio (contract comvenio-sign-in v3 § 4.9, § 6; 45 to 47 were free).
  "cai.club.45.studio_sign_in_permission_get",
  "cai.club.46.studio_sign_in_permission_set",
  "cai.club.47.studio_sign_in_permission_revoke",
  // An organ with its positions (contract club-position-delete v1.1).
  "cai.club.48.group_delete",
  "cai.member.01.list",
  "cai.member.02.show",
  "cai.member.03.add",
  "cai.member.04.update",
  "cai.member.05.remove",
  "cai.member.06.import",
  "cai.member.07.family_list",
  "cai.member.08.family_show",
  "cai.member.09.family_add",
  "cai.member.10.family_update",
  "cai.member.11.family_delete",
  "cai.member.12.status_list",
  "cai.member.13.status_show",
  "cai.member.14.status_add",
  "cai.member.15.status_update",
  "cai.member.16.status_delete",
  "cai.member.17.period_list",
  "cai.member.18.period_show",
  "cai.member.19.period_add",
  "cai.member.20.period_update",
  "cai.member.21.period_delete",
  // Honors: chains, rules, due and awarded honors, plannings, certificates and invitations.
  "cai.member.22.honor_chain_list",
  "cai.member.23.honor_chain_show",
  "cai.member.24.honor_chain_create",
  "cai.member.25.honor_chain_update",
  "cai.member.26.honor_chain_delete",
  "cai.member.27.honor_rule_list",
  "cai.member.28.honor_rule_create",
  "cai.member.29.honor_rule_update",
  "cai.member.30.honor_rule_delete",
  "cai.member.31.honor_list",
  "cai.member.32.honor_awarded",
  "cai.member.33.honor_show",
  "cai.member.34.honor_create",
  "cai.member.35.honor_update",
  "cai.member.36.honor_delete",
  "cai.member.37.honor_mark",
  "cai.member.38.honor_due",
  "cai.member.39.honor_create_from_due",
  "cai.member.40.honor_planning_list",
  "cai.member.41.honor_planning_show",
  "cai.member.42.honor_planning_create",
  "cai.member.43.honor_planning_update",
  "cai.member.44.honor_planning_delete",
  "cai.member.45.honor_certificate_start",
  "cai.member.46.honor_invitation_start",
  "cai.member.47.honor_document_delete",
  // Member groups and distribution lists.
  "cai.member.48.group_list",
  "cai.member.49.group_show",
  "cai.member.50.group_members",
  "cai.member.51.group_create",
  "cai.member.52.group_update",
  "cai.member.53.group_delete",
  "cai.member.54.group_invite",
  "cai.member.55.group_invite_accept",
  "cai.member.56.group_invite_decline",
  "cai.member.57.group_leave",
  "cai.member.58.group_member_remove",
  "cai.member.59.group_admin_grant",
  "cai.member.60.group_admin_revoke",
  "cai.member.61.distribution_list",
  "cai.member.62.distribution_add",
  "cai.member.63.distribution_remove",
  // Who holds which position and belongs to which department.
  "cai.member.64.position_assignment_list",
  "cai.member.65.position_assign",
  "cai.member.66.position_assignment_update",
  "cai.member.67.position_assignment_end",
  "cai.member.68.position_assignment_delete",
  "cai.member.69.department_assignment_list",
  "cai.member.70.department_assign",
  "cai.member.71.department_unassign",
  "cai.member.72.department_members",
  // Evaluations and the merge of a duplicate.
  "cai.member.73.birthday_list",
  "cai.member.74.member_statistics",
  "cai.member.75.duplicate_candidates",
  "cai.member.76.duplicate_merge",
  "cai.member.77.import_check",
  "cai.team.01.list",
  "cai.team.02.show",
  "cai.team.03.create",
  "cai.team.04.update",
  "cai.team.05.delete",
  "cai.team.06.member_list_add_update_remove",
  "cai.team.07.resource_list_add_update_remove",
  // Saisonale Mannschaften (K9): CLI namespace `comvenio teams` mirrored 1:1.
  // Confirmation contract per Lastenheft 09 §6/DC-5: every important mutation
  // (create, archive, lifecycle, activation, deactivation, sync-now, resolve,
  // roster/competition writes) runs through the K7 confirmation coordinator.
  "cai.teams.01.list",
  "cai.teams.02.show",
  "cai.teams.03.create",
  "cai.teams.04.update",
  "cai.teams.05.archive",
  "cai.teams.06.season_list",
  "cai.teams.07.season_create",
  "cai.teams.08.season_correct",
  "cai.teams.09.season_activate",
  "cai.teams.10.season_complete",
  "cai.teams.11.roster_list",
  "cai.teams.12.roster_add",
  "cai.teams.13.roster_update",
  "cai.teams.14.roster_remove",
  "cai.teams.15.roster_carry_over_preview",
  "cai.teams.16.roster_carry_over",
  "cai.teams.17.competition_list",
  "cai.teams.18.competition_create",
  "cai.teams.19.competition_update",
  "cai.teams.20.competition_delete",
  "cai.teams.21.ical_list",
  "cai.teams.22.ical_create",
  "cai.teams.23.ical_preview",
  "cai.teams.24.ical_activate",
  "cai.teams.25.ical_deactivate",
  "cai.teams.26.sync_now",
  "cai.teams.27.sync_runs",
  "cai.teams.28.clarification_list",
  "cai.teams.29.clarification_resolve",
  "cai.teams.30.termin_list",
  "cai.teams.31.termin_create",
  "cai.teams.32.termin_update",
  "cai.teams.33.sync_duplicates",
  "cai.teams.34.sync_duplicates_cleanup",
  "cai.role.01.list",
  "cai.role.02.show",
  "cai.role.03.create",
  "cai.role.04.update",
  "cai.role.05.delete",
  "cai.role.06.permission_defs",
  "cai.role.07.permission_set",
  "cai.role.08.permissions_show_apply",
  "cai.role.09.assign",
  "cai.role.10.unassign",
  "cai.role.11.assignments",
  "cai.role.12.position_link",
  "cai.role.13.position_unlink",
  "cai.role.14.position_list",
  "cai.role.15.effective",
  "cai.feedback.01.create",
  "cai.feedback.02.list",
  "cai.chronicle.01.backfill",
  // Test personas, DEV only (domain-runtime DEVELOPMENT_ONLY_ACTION_IDS; auth-service /dev/personas).
  "cai.persona.01.create",
  "cai.persona.02.list",
  "cai.persona.03.delete",
  "cai.persona.04.found_club",
  // The persona sets its own sign-in password (contract dev-personas-kennwort v1 § 3).
  "cai.persona.05.password",
  // A new grant for an existing persona (contract persona-grant-reissue v1 § 8).
  "cai.persona.06.reissue",
  // The persona's birthdate and its memberships in the test family (contract dev-personas-kennwort v2 § E).
  "cai.persona.07.birthdate",
  "cai.persona.08.club_join",
  "cai.persona.09.club_leave",
  "cai.profile.01.show",
  "cai.profile.02.design_update",
  "cai.profile.03.header_upload",
  "cai.profile.04.header_remove",
  // Follow requests of the signed-in person (contract folgeanfragen v1, user-service /follows).
  "cai.follow.01.request",
  "cai.follow.02.unfollow",
  "cai.follow.03.status",
  "cai.follow.04.requests",
  "cai.follow.05.requests_sent",
  "cai.follow.06.accept",
  "cai.follow.07.reject",
  "cai.follow.08.follower_remove",
  "cai.follow.09.followers",
  "cai.follow.10.following",
  // Own notification inbox, also entries without a club (contract notify-ohne-verein v1).
  "cai.notification.01.inbox",
] as const;

export type K7ActionId = (typeof K7_ACTION_IDS)[number];
export type HonorActionId = Extract<K7ActionId, `cai.member.${string}.honor_${string}`>;
export type GroupActionId = Extract<K7ActionId, `cai.member.${string}.group_${string}` | `cai.member.${string}.distribution_${string}`>;
export type AssignmentActionId = Extract<K7ActionId, `cai.member.${string}.position_${string}` | `cai.member.${string}.department_${string}`>;
export type StructureDeleteActionId = Extract<K7ActionId, "cai.club.35.position_delete" | "cai.club.48.group_delete">;
export type InsightActionId = Extract<K7ActionId, `cai.member.${string}.birthday_list` | `cai.member.${string}.member_statistics` | `cai.member.${string}.duplicate_${string}`>;
export type MemberImportActionId = Extract<K7ActionId, "cai.member.06.import" | "cai.member.77.import_check">;
export type K7Domain = "whoami" | "club" | "member" | "team" | "teams" | "role" | "feedback" | "chronicle" | "profile" | "persona" | "follow" | "notification";
export type K7ExecutionGate = "inline" | "write_safety" | "job" | "blocked";
export type K7PublicationState = "implemented" | "blocked";

export interface K7BackendRoute {
  route_id: `route.${number}` | null;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  service: "user" | "club" | "member" | "role" | "event" | "ai" | "message" | "content" | "auth" | "notify";
  normalized_path_template: string;
  purpose: "read" | "mutation" | "preflight";
}

export interface K7ActionDefinition {
  action_id: K7ActionId;
  domain: K7Domain;
  source_action: string;
  source_path: string;
  required_scopes: readonly OAuthScope[];
  permission_policy: PermissionPolicy;
  risk_class: ActionRisk;
  execution_mode: "inline" | "async_job";
  confirmation: "none" | "required";
  execution_gate: K7ExecutionGate;
  department_scope: DepartmentScope;
  backend_routes: readonly K7BackendRoute[];
  publication_state: K7PublicationState;
  blocker: string | null;
}

export interface K7ActionSchemaContract {
  input: z.ZodType;
  output: z.ZodType;
}

export interface K7ExecutionRequest {
  action_id: K7ActionId;
  input: unknown;
  context: RequestContext;
  capability_snapshot: CapabilitySnapshot | null;
  /**
   * What the confirmation preview read and stored with its record (never from the caller), handed
   * to the handler on `action confirm` — the ETag of `cai.club.40.font_remove`
   * (homepage-geruest-modus v2.3 § 4.1).
   */
  bound?: { [key: string]: JsonValue };
}

/** The preview of a critical action that must read first: its sentence and what the confirmation binds. */
export interface K7PreparedConfirmation {
  safe_summary: string;
  bound: { [key: string]: JsonValue };
  /** What the action does to how many records, for the numbers beside the sentence; without it they say 1. */
  affected?: { kind: "creates" | "updates" | "deletes" | "imports"; count: number };
}

export type K7ConfirmationPreparer = (
  input: JsonValue,
  context: RequestContext,
  client: ComvenioApiClient,
) => Promise<K7PreparedConfirmation>;

export interface K7MutationRequest {
  definition: K7ActionDefinition;
  input: JsonValue;
  context: RequestContext;
  capability_snapshot: CapabilitySnapshot;
}

export interface K7WriteSafetyPort {
  execute(
    request: K7MutationRequest,
    mutation: () => Promise<JsonValue>,
  ): Promise<JsonValue>;
}

export interface K7JobStartPort {
  /** True only for an operation with a registered background executor; others stay hidden (D-CAI-023). */
  supports(action_id: string, operation: string): boolean;
  start(request: K7MutationRequest): Promise<JsonValue>;
}

export interface K7ExecutionDependencies {
  client: ComvenioApiClient;
  write_safety?: K7WriteSafetyPort;
  job_starter?: K7JobStartPort;
  on_backend_forbidden?: (input: {
    action_id: K7ActionId;
    context: RequestContext;
  }) => void | Promise<void>;
}

export interface K7ActionResult extends Record<string, JsonValue> {
  action_id: K7ActionId;
  result: JsonValue;
}

export type K7ActionHandler = (
  input: JsonValue,
  context: RequestContext,
  client: ComvenioApiClient,
  bound?: { [key: string]: JsonValue },
) => Promise<JsonValue>;
