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
  // Platform advertising of a firm (contract advertising-portal v2, party comvenio-cli): the person's own advertising
  // accounts, never a club; what Comvenio does itself has no action (advertising.ts).
  "cai.advertising.01.account_list",
  "cai.advertising.02.package_list",
  "cai.advertising.03.campaign_list",
  "cai.advertising.04.campaign_show",
  "cai.advertising.05.booking_list",
  "cai.advertising.06.campaign_create",
  "cai.advertising.07.campaign_update",
  "cai.advertising.08.creative_create",
  "cai.advertising.09.creative_update",
  "cai.advertising.10.campaign_submit",
  "cai.advertising.11.campaign_pause",
  "cai.advertising.12.campaign_resume",
  "cai.advertising.13.offer_cancel",
  "cai.advertising.14.offer_request",
] as const;

export type K7ActionId = (typeof K7_ACTION_IDS)[number];
export type K7Domain = "whoami" | "club" | "member" | "team" | "teams" | "role" | "feedback" | "chronicle" | "profile" | "persona" | "follow" | "notification" | "advertising";
export type K7ExecutionGate = "inline" | "write_safety" | "job" | "blocked";
export type K7PublicationState = "implemented" | "blocked";

export interface K7BackendRoute {
  route_id: `route.${number}` | null;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  service: "user" | "club" | "member" | "role" | "event" | "ai" | "message" | "content" | "auth" | "notify" | "marketing";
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
