import type {
  OAuthScope,
} from "@comvenio/connector-contracts";
import type {
  ActionRisk,
  PermissionPolicy,
} from "@comvenio/tool-catalog";

import { k12FilePermissionPolicy } from "../content-homepage-news-data/definitions.ts";
import {
  K7_ACTION_IDS,
  type K7ActionDefinition,
  type K7ActionId,
  type K7BackendRoute,
  type K7Domain,
  type K7ExecutionGate,
} from "./types.ts";

const sourcePath: Record<K7Domain, string> = {
  whoami: "src/commands/whoami.ts",
  club: "src/commands/club.ts",
  member: "src/commands/member.ts",
  team: "src/commands/team.ts",
  teams: "src/commands/teams.ts",
  role: "src/commands/role.ts",
  feedback: "src/commands/action.ts",
  chronicle: "src/commands/action.ts",
  profile: "src/commands/action.ts",
  persona: "src/commands/action.ts",
  follow: "src/commands/action.ts",
  notification: "src/commands/action.ts",
};

const route = (
  route_id: K7BackendRoute["route_id"],
  method: K7BackendRoute["method"],
  service: K7BackendRoute["service"],
  normalized_path_template: string,
  purpose: K7BackendRoute["purpose"] = method === "GET" ? "read" : "mutation",
): K7BackendRoute => ({ route_id, method, service, normalized_path_template, purpose });

function policy(
  all_of: string[] = [],
  department_scope: PermissionPolicy["department_scope"] = "optional",
  owner_or_self_allowed = false,
): PermissionPolicy {
  return {
    all_of,
    any_of: [],
    owner_or_self_allowed,
    department_scope,
    backend_audit_refs: [],
  };
}

function definition(input: {
  action_id: K7ActionId;
  domain: K7Domain;
  source_action: string;
  scopes: readonly OAuthScope[];
  permission?: PermissionPolicy;
  risk?: ActionRisk;
  gate?: K7ExecutionGate;
  routes: readonly K7BackendRoute[];
  blocker?: string;
}): K7ActionDefinition {
  const risk = input.risk ?? "read";
  const gate = input.gate ?? (risk === "read" ? "inline" : "write_safety");
  return Object.freeze({
    action_id: input.action_id,
    domain: input.domain,
    source_action: input.source_action,
    source_path: sourcePath[input.domain],
    required_scopes: Object.freeze([...input.scopes]),
    permission_policy: Object.freeze(structuredClone(input.permission ?? policy())),
    risk_class: risk,
    execution_mode: gate === "job" ? "async_job" : "inline",
    confirmation: risk === "critical_write" ? "required" : "none",
    execution_gate: gate,
    department_scope: (input.permission ?? policy()).department_scope,
    backend_routes: Object.freeze(input.routes.map((item) => Object.freeze({ ...item }))),
    publication_state: input.blocker ? "blocked" : "implemented",
    blocker: input.blocker ?? null,
  });
}

const CLUB_READ = ["club.read"] as const;
const ADMIN_WRITE = ["admin.write"] as const;
// Club-Agent functions that change the club require club.write (ai-service function_runs.required_scope).
const CLUB_WRITE = ["club.write"] as const;
const MEMBER_BASIC = ["member.read.basic"] as const;
const MEMBER_DETAILS = ["member.read.details"] as const;
// Honors name persons: a write reads whom it concerns before it asks for the confirmation.
const HONOR_WRITE = [...MEMBER_DETAILS, ...ADMIN_WRITE] as const;
// Chains and rules are readable with either right; the service decides per department.
const HONOR_RULES_READ: PermissionPolicy = { ...policy(), any_of: ["manage_honors", "view_members"] };

const honorChainPreflight = route(null, "GET", "member", "/honors/chains/{chain_id}", "preflight");
const honorListPreflight = route(null, "GET", "member", "/honors/by-club/{club_id}", "preflight");
const honorPlanningPreflight = route(null, "GET", "member", "/honors/plannings/{planning_id}", "preflight");
const honorMemberPreflight = route(null, "GET", "member", "/members/{member_id}", "preflight");
const honorDepartmentPreflight = route(null, "GET", "club", "/departments/by_dep_id/{department_id}", "preflight");
const honorPositionPreflight = route(null, "GET", "club", "/positions/{position_id}", "preflight");
const honorFilePreflight = route(null, "GET", "content", "/files/{file_id}", "preflight");

// A write that names a person reads the person first. What members change in their own groups needs
// club.write; what the club's administration decides about its members needs admin.write.
const GROUP_PERSON_WRITE = [...MEMBER_BASIC, ...CLUB_WRITE] as const;
const ASSIGNMENT_WRITE = [...MEMBER_BASIC, ...ADMIN_WRITE] as const;
const DUPLICATE_WRITE = [...MEMBER_DETAILS, ...ADMIN_WRITE] as const;

const memberPreflight = route(null, "GET", "member", "/members/{member_id}", "preflight");
const groupPreflight = route(null, "GET", "member", "/member-groups/{group_id}", "preflight");
/** A distribution list counts only for whom made it: its id alone shows nothing (groups.ts, ownGroup). */
const ownListsPreflight = route(null, "GET", "member", "/member-groups/distribution-lists/{club_id}", "preflight");
const groupMembersPreflight = route(null, "GET", "member", "/member-groups/{group_id}/members", "preflight");
const ownGroupsPreflight = route(null, "GET", "member", "/member-groups/by-club/{club_id}", "preflight");
const termPreflight = route(null, "GET", "member", "/member-position-assignments/{assignment_id}", "preflight");
const memberTermsPreflight = route(null, "GET", "member", "/member-position-assignments/by-member/{member_id}", "preflight");
const positionTermsPreflight = route(null, "GET", "member", "/member-position-assignments/by-position/{position_id}", "preflight");
const positionPreflight = route(null, "GET", "club", "/positions/{position_id}", "preflight");
const clubPositionsPreflight = route(null, "GET", "club", "/positions/by_club/{club_id}", "preflight");
const clubTermsPreflight = route(null, "GET", "member", "/member-position-assignments/by-club/{club_id}", "preflight");
const clubMembersPreflight = route(null, "GET", "member", "/members/by_club/{club_id}", "preflight");
const organPreflight = route(null, "GET", "club", "/groups/{group_id}", "preflight");
const positionRolesPreflight = route(null, "GET", "role", "/position-roles/by-position/{position_id}", "preflight");
const departmentPreflight = route(null, "GET", "club", "/departments/by_dep_id/{department_id}", "preflight");
const clubDepartmentsPreflight = route(null, "GET", "club", "/departments/by_club/{club_id}", "preflight");
const memberDepartmentsPreflight = route(null, "GET", "member", "/member-department-assignment/by-member/{member_id}", "preflight");

export const K7_ACTION_DEFINITIONS: Readonly<Record<K7ActionId, K7ActionDefinition>> = Object.freeze({
  "cai.whoami.01.whoami": definition({
    action_id: "cai.whoami.01.whoami", domain: "whoami", source_action: "whoami", scopes: CLUB_READ,
    permission: policy([], "optional", true), routes: [route("route.560", "GET", "user", "/users/me")],
  }),
  "cai.club.01.info": definition({
    action_id: "cai.club.01.info", domain: "club", source_action: "info", scopes: CLUB_READ,
    routes: [route("route.021", "GET", "club", "/clubs/{club_id}")],
    blocker: "GET /clubs/{club_id} besitzt keinen Auth-/RBAC-Guard und liefert ClubRead inklusive Settings; stattdessen bleibt public_club_profile verfügbar.",
  }),
  "cai.club.02.update": definition({
    action_id: "cai.club.02.update", domain: "club", source_action: "update", scopes: ADMIN_WRITE,
    permission: policy(["manage_club_settings"]), risk: "reversible_write",
    routes: [route("route.022", "PUT", "club", "/clubs/{club_id}")],
  }),
  "cai.club.03.settings": definition({
    action_id: "cai.club.03.settings", domain: "club", source_action: "settings", scopes: CLUB_READ,
    routes: [route("route.023", "GET", "club", "/clubs/{club_id}/settings")],
  }),
  "cai.club.04.settings_update": definition({
    action_id: "cai.club.04.settings_update", domain: "club", source_action: "settings-update", scopes: ADMIN_WRITE,
    permission: policy(["manage_club_settings"]), risk: "reversible_write",
    routes: [route("route.024", "PUT", "club", "/clubs/{club_id}/settings")],
  }),
  "cai.club.05.design": definition({
    action_id: "cai.club.05.design", domain: "club", source_action: "design", scopes: ADMIN_WRITE,
    permission: policy(["manage_club_settings"]), risk: "reversible_write",
    routes: [route("route.030", "PUT", "club", "/clubs/{club_id}/settings")],
  }),
  "cai.club.06.department_list": definition({
    action_id: "cai.club.06.department_list", domain: "club", source_action: "department-list", scopes: CLUB_READ,
    routes: [route("route.025", "GET", "club", "/departments/by_club/{club_id}{tree_suffix}")],
  }),
  "cai.club.07.department_show": definition({
    action_id: "cai.club.07.department_show", domain: "club", source_action: "department-show", scopes: CLUB_READ,
    routes: [route("route.026", "GET", "club", "/departments/by_dep_id/{department_id}")],
  }),
  "cai.club.08.department_add": definition({
    action_id: "cai.club.08.department_add", domain: "club", source_action: "department-add", scopes: ADMIN_WRITE,
    permission: policy(["manage_club_areas"]), risk: "reversible_write",
    routes: [route("route.027", "POST", "club", "/departments/{club_id}")],
  }),
  "cai.club.09.department_update": definition({
    action_id: "cai.club.09.department_update", domain: "club", source_action: "department-update", scopes: ADMIN_WRITE,
    permission: policy(["manage_club_areas"]), risk: "reversible_write",
    routes: [route("route.028", "PUT", "club", "/departments/{department_id}")],
  }),
  "cai.club.10.department_delete": definition({
    action_id: "cai.club.10.department_delete", domain: "club", source_action: "department-delete", scopes: ADMIN_WRITE,
    permission: policy(["manage_club_areas"]), risk: "critical_write",
    routes: [route("route.029", "DELETE", "club", "/departments/{department_id}")],
  }),
  // Weekly preview (event-wochenvorschau v1 § 9.3): the mode of the club decides the route — a
  // switched club creates and lists in the event-service, a club in mode `alt` keeps the old
  // routes. The service checks department rights (manage_club_settings or manage_events); the
  // draft is approved only in web or app (no action approves, blocks or replaces).
  "cai.club.11.weekly_preview_create": definition({
    action_id: "cai.club.11.weekly_preview_create", domain: "club", source_action: "weekly-preview-create", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [
      route(null, "GET", "event", "/weekly-previews/club/{club_id}/mode", "preflight"),
      route(null, "POST", "event", "/weekly-previews/club/{club_id}"),
      route(null, "POST", "ai", "/club-agents/{club_id}/weekly-previews/create"),
    ],
  }),
  "cai.club.12.weekly_preview_list": definition({
    action_id: "cai.club.12.weekly_preview_list", domain: "club", source_action: "weekly-preview-list", scopes: CLUB_READ,
    routes: [
      route(null, "GET", "event", "/weekly-previews/club/{club_id}/mode", "preflight"),
      route(null, "GET", "event", "/weekly-previews/club/{club_id}"),
      route(null, "GET", "ai", "/club-agents/{club_id}/weekly-previews"),
    ],
  }),
  // Forum read access (Feature 55e553b2 K3): boards and threads of the club.
  // The message-service decides visibility — private boards by grant, channel
  // archive threads by the archived channel's read right.
  "cai.club.13.forum_board_list": definition({
    action_id: "cai.club.13.forum_board_list", domain: "club", source_action: "forum-board-list", scopes: CLUB_READ,
    routes: [route(null, "GET", "message", "/forum/boards")],
  }),
  "cai.club.14.forum_thread_list": definition({
    action_id: "cai.club.14.forum_thread_list", domain: "club", source_action: "forum-thread-list", scopes: CLUB_READ,
    routes: [route(null, "GET", "message", "/forum/threads")],
  }),

  // Club font for the design contract (homepage-generator 18): a clean
  // connector upload goes to the content-service and into design_settings.fonts.
  "cai.club.15.font_upload": definition({
    action_id: "cai.club.15.font_upload", domain: "club", source_action: "font-upload",
    scopes: [...CLUB_READ, ...ADMIN_WRITE, "files.import", "files.write"],
    // The upload, its completion and the consumption are authorized with the
    // file_write profile of the data actions; the action shows only to members
    // who have it besides manage_club_settings (review K18 R1).
    permission: { ...policy(["manage_club_settings"]), any_of: [...k12FilePermissionPolicy("file_write").any_of] },
    risk: "reversible_write", gate: "job",
    routes: [
      route("route.023", "GET", "club", "/clubs/{club_id}/settings"),
      route(null, "POST", "content", "/fonts/club/{club_id}/upload"),
      route(null, "POST", "club", "/clubs/{club_id}/settings/fonts"),
    ],
  }),
  // Automatisierungen (automatisierungen-07, D16): the classic `automation` command left with the device
  // token (D-GTA-03); these run the routes of 01. The ai-service checks the rights per call (D6:
  // manage_club_settings in the area for club-wide ones, the owner for personal ones, 404 otherwise),
  // and never decides an approval (D-AF-16).
  "cai.club.16.automation_list": definition({
    action_id: "cai.club.16.automation_list", domain: "club", source_action: "automation-list", scopes: CLUB_READ,
    permission: policy([], "optional", true),
    routes: [route(null, "GET", "ai", "/automations/{club_id}")],
  }),
  "cai.club.17.automation_options": definition({
    action_id: "cai.club.17.automation_options", domain: "club", source_action: "automation-options", scopes: CLUB_READ,
    permission: policy([], "optional", true),
    routes: [route(null, "GET", "ai", "/automations/{club_id}/options")],
  }),
  "cai.club.18.automation_show": definition({
    action_id: "cai.club.18.automation_show", domain: "club", source_action: "automation-show", scopes: CLUB_READ,
    permission: policy([], "optional", true),
    routes: [route(null, "GET", "ai", "/automations/{club_id}/{automation_id}")],
  }),
  "cai.club.19.automation_runs": definition({
    action_id: "cai.club.19.automation_runs", domain: "club", source_action: "automation-runs", scopes: CLUB_READ,
    permission: policy([], "optional", true),
    routes: [route(null, "GET", "ai", "/automations/{club_id}/{automation_id}/runs")],
  }),
  "cai.club.20.automation_create": definition({
    action_id: "cai.club.20.automation_create", domain: "club", source_action: "automation-create", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "ai", "/automations/{club_id}")],
  }),
  "cai.club.21.automation_update": definition({
    action_id: "cai.club.21.automation_update", domain: "club", source_action: "automation-update", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "PATCH", "ai", "/automations/{club_id}/{automation_id}")],
  }),
  "cai.club.22.automation_pause": definition({
    action_id: "cai.club.22.automation_pause", domain: "club", source_action: "automation-pause", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "reversible_write",
    routes: [route(null, "POST", "ai", "/automations/{club_id}/{automation_id}/pause")],
  }),
  "cai.club.23.automation_resume": definition({
    action_id: "cai.club.23.automation_resume", domain: "club", source_action: "automation-resume", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "reversible_write",
    routes: [route(null, "POST", "ai", "/automations/{club_id}/{automation_id}/resume")],
  }),
  "cai.club.24.automation_run": definition({
    action_id: "cai.club.24.automation_run", domain: "club", source_action: "automation-run", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "ai", "/automations/{club_id}/{automation_id}/run")],
  }),
  "cai.club.25.automation_delete": definition({
    action_id: "cai.club.25.automation_delete", domain: "club", source_action: "automation-delete", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "DELETE", "ai", "/automations/{club_id}/{automation_id}")],
  }),
  // Club friendships (contract club-friendships-cli v1, Tom 2026-12-07: "Ja, allgemein"): a club
  // invites another Comvenio club to a festival only as friend or in the same community. The club
  // is always the one of the sign-in; the club-service checks manage_communities and who answers.
  "cai.club.26.friendship_list": definition({
    action_id: "cai.club.26.friendship_list", domain: "club", source_action: "friendship-list", scopes: CLUB_READ,
    routes: [route(null, "GET", "club", "/friendships/club/{club_id}")],
  }),
  "cai.club.27.friendship_requests": definition({
    action_id: "cai.club.27.friendship_requests", domain: "club", source_action: "friendship-requests", scopes: CLUB_READ,
    permission: policy(["manage_communities"]),
    routes: [route(null, "GET", "club", "/friendships/club/{club_id}/pending"), route(null, "GET", "club", "/friendships/club/{club_id}/sent")],
  }),
  "cai.club.28.friendship_check": definition({
    action_id: "cai.club.28.friendship_check", domain: "club", source_action: "friendship-check", scopes: CLUB_READ,
    routes: [route(null, "GET", "club", "/friendships/check")],
  }),
  "cai.club.29.friendship_request": definition({
    action_id: "cai.club.29.friendship_request", domain: "club", source_action: "friendship-request", scopes: CLUB_WRITE,
    permission: policy(["manage_communities"]), risk: "critical_write",
    routes: [route(null, "POST", "club", "/friendships/")],
  }),
  "cai.club.30.friendship_respond": definition({
    action_id: "cai.club.30.friendship_respond", domain: "club", source_action: "friendship-respond", scopes: CLUB_WRITE,
    permission: policy(["manage_communities"]), risk: "critical_write",
    routes: [route(null, "PATCH", "club", "/friendships/{friendship_id}/respond")],
  }),
  "cai.club.31.friendship_end": definition({
    action_id: "cai.club.31.friendship_end", domain: "club", source_action: "friendship-end", scopes: CLUB_WRITE,
    permission: policy(["manage_communities"]), risk: "critical_write",
    routes: [route(null, "DELETE", "club", "/friendships/{friendship_id}")],
  }),
  // Org chart positions (club-service /positions; contract cli-organigramm-messenger v1 § 1): the
  // data behind the public org chart. Group and department of a position must be the club's own;
  // an existing position is read first and must belong to the club of the sign-in.
  "cai.club.32.position_list": definition({
    action_id: "cai.club.32.position_list", domain: "club", source_action: "position-list", scopes: CLUB_READ,
    routes: [route(null, "GET", "club", "/positions/by_club/{club_id}")],
  }),
  "cai.club.33.position_create": definition({
    action_id: "cai.club.33.position_create", domain: "club", source_action: "position-create", scopes: ADMIN_WRITE,
    permission: policy(["manage_club_areas"]), risk: "reversible_write",
    routes: [
      route(null, "GET", "club", "/groups/{group_id}", "preflight"),
      route(null, "GET", "club", "/departments/by_dep_id/{department_id}", "preflight"),
      route(null, "POST", "club", "/positions/{club_id}"),
    ],
  }),
  "cai.club.34.position_update": definition({
    action_id: "cai.club.34.position_update", domain: "club", source_action: "position-update", scopes: ADMIN_WRITE,
    permission: policy(["manage_club_areas"]), risk: "reversible_write",
    routes: [
      route(null, "GET", "club", "/positions/{position_id}", "preflight"),
      route(null, "GET", "club", "/groups/{group_id}", "preflight"),
      route(null, "GET", "club", "/departments/by_dep_id/{department_id}", "preflight"),
      route(null, "PUT", "club", "/positions/{position_id}"),
    ],
  }),
  "cai.club.35.position_delete": definition({
    action_id: "cai.club.35.position_delete", domain: "club", source_action: "position-delete", scopes: ADMIN_WRITE,
    permission: policy(["manage_club_areas"]), risk: "critical_write",
    routes: [
      route(null, "GET", "club", "/positions/{position_id}", "preflight"),
      clubTermsPreflight,
      clubMembersPreflight,
      route(null, "DELETE", "club", "/positions/{position_id}"),
    ],
  }),
  // Club messenger (message-service /channels; contract cli-organigramm-messenger v1 § 2): group and
  // announcement channels of the club, their messages, a new channel and a new message. The
  // message-service decides who may read, create and write; a channel is read first and must
  // belong to the club of the sign-in.
  "cai.club.36.channel_list": definition({
    action_id: "cai.club.36.channel_list", domain: "club", source_action: "channel-list", scopes: CLUB_READ,
    routes: [route(null, "GET", "message", "/channels/by-club/{club_id}")],
  }),
  "cai.club.37.channel_create": definition({
    action_id: "cai.club.37.channel_create", domain: "club", source_action: "channel-create", scopes: CLUB_WRITE,
    risk: "critical_write",
    routes: [route(null, "GET", "club", "/departments/by_dep_id/{department_id}", "preflight"), route(null, "POST", "message", "/channels/")],
  }),
  "cai.club.38.message_list": definition({
    action_id: "cai.club.38.message_list", domain: "club", source_action: "message-list", scopes: CLUB_READ,
    routes: [route(null, "GET", "message", "/channels/{channel_id}", "preflight"), route(null, "GET", "message", "/channels/{channel_id}/messages")],
  }),
  "cai.club.39.message_post": definition({
    action_id: "cai.club.39.message_post", domain: "club", source_action: "message-post", scopes: CLUB_WRITE,
    risk: "critical_write",
    routes: [
      route(null, "GET", "message", "/channels/{channel_id}", "preflight"),
      route(null, "GET", "message", "/channels/{channel_id}/members", "preflight"),
      route(null, "POST", "message", "/channels/{channel_id}/messages"),
    ],
  }),
  // Remove a club font family (contract homepage-geruest-modus v2.3 § 4.1): the preview reads the
  // usage and its ETag, the confirmation sends the stored ETag as If-Match. The club-service
  // refuses while a font role, an event page or a theme uses the family; the file stays.
  "cai.club.40.font_remove": definition({
    action_id: "cai.club.40.font_remove", domain: "club", source_action: "font-remove", scopes: [...CLUB_READ, ...ADMIN_WRITE],
    permission: policy(["manage_club_settings"]), risk: "critical_write",
    routes: [
      route(null, "GET", "club", "/clubs/{club_id}/settings/fonts/{font_id}/usage", "preflight"),
      route(null, "DELETE", "club", "/clubs/{club_id}/settings/fonts/{font_id}"),
      route("route.023", "GET", "club", "/clubs/{club_id}/settings", "preflight"),
      route(null, "GET", "event", "/events/{event_id}", "preflight"),
    ],
  }),
  // Release of club data for Comvenio Studio (contract club-data-read v1 § 4.3, § 4.4): the club-service
  // checks manage_club_settings as a real club role (nur_vereinsrolle). Setting and revoking read the
  // release first, so the confirmation names the space and what happens to an active release.
  "cai.club.42.studio_share_get": definition({
    action_id: "cai.club.42.studio_share_get", domain: "club", source_action: "studio-share-get", scopes: CLUB_READ,
    permission: policy(["manage_club_settings"]),
    routes: [route(null, "GET", "club", "/clubs/{club_id}/studio-data-share")],
  }),
  "cai.club.43.studio_share_set": definition({
    action_id: "cai.club.43.studio_share_set", domain: "club", source_action: "studio-share-set", scopes: [...CLUB_READ, ...ADMIN_WRITE],
    permission: policy(["manage_club_settings"]), risk: "critical_write",
    routes: [
      route(null, "GET", "club", "/clubs/{club_id}/studio-data-share", "preflight"),
      route(null, "PUT", "club", "/clubs/{club_id}/studio-data-share"),
    ],
  }),
  "cai.club.44.studio_share_revoke": definition({
    action_id: "cai.club.44.studio_share_revoke", domain: "club", source_action: "studio-share-revoke", scopes: [...CLUB_READ, ...ADMIN_WRITE],
    permission: policy(["manage_club_settings"]), risk: "critical_write",
    routes: [
      route(null, "GET", "club", "/clubs/{club_id}/studio-data-share", "preflight"),
      route(null, "DELETE", "club", "/clubs/{club_id}/studio-data-share"),
    ],
  }),
  // Club switch for the sign-in with Comvenio Studio (contract comvenio-sign-in v3 § 4.9, § 6, H27): the
  // club-service checks manage_club_settings as a real club role, also on GET. Setting and revoking read
  // the permission first, so the confirmation names the text and what is active.
  "cai.club.45.studio_sign_in_permission_get": definition({
    action_id: "cai.club.45.studio_sign_in_permission_get", domain: "club", source_action: "studio-sign-in-permission-get", scopes: CLUB_READ,
    permission: policy(["manage_club_settings"]),
    routes: [route(null, "GET", "club", "/clubs/{club_id}/studio-sign-in-permission")],
  }),
  "cai.club.46.studio_sign_in_permission_set": definition({
    action_id: "cai.club.46.studio_sign_in_permission_set", domain: "club", source_action: "studio-sign-in-permission-set", scopes: [...CLUB_READ, ...ADMIN_WRITE],
    permission: policy(["manage_club_settings"]), risk: "critical_write",
    routes: [
      route(null, "GET", "club", "/clubs/{club_id}/studio-sign-in-permission", "preflight"),
      route(null, "PUT", "club", "/clubs/{club_id}/studio-sign-in-permission"),
    ],
  }),
  "cai.club.47.studio_sign_in_permission_revoke": definition({
    action_id: "cai.club.47.studio_sign_in_permission_revoke", domain: "club", source_action: "studio-sign-in-permission-revoke", scopes: [...CLUB_READ, ...ADMIN_WRITE],
    permission: policy(["manage_club_settings"]), risk: "critical_write",
    routes: [
      route(null, "GET", "club", "/clubs/{club_id}/studio-sign-in-permission", "preflight"),
      route(null, "DELETE", "club", "/clubs/{club_id}/studio-sign-in-permission"),
    ],
  }),
  // An organ goes with its subgroups and positions; the terms in it end first (contract club-position-delete v1.1).
  "cai.club.48.group_delete": definition({
    action_id: "cai.club.48.group_delete", domain: "club", source_action: "group-delete", scopes: ADMIN_WRITE,
    permission: policy(["manage_club_areas"]), risk: "critical_write",
    routes: [
      organPreflight,
      route(null, "GET", "club", "/groups/by_club/{club_id}", "preflight"),
      route(null, "GET", "club", "/positions/by_club/{club_id}", "preflight"),
      clubTermsPreflight,
      clubMembersPreflight,
      route(null, "DELETE", "club", "/groups/{group_id}"),
    ],
  }),

  "cai.member.01.list": definition({
    action_id: "cai.member.01.list", domain: "member", source_action: "list", scopes: MEMBER_BASIC,
    permission: policy(["view_members"]), routes: [route("route.285", "GET", "member", "/members/by_club/{club_id}")],
  }),
  "cai.member.02.show": definition({
    action_id: "cai.member.02.show", domain: "member", source_action: "show", scopes: MEMBER_DETAILS,
    permission: policy(["view_members_details"]), routes: [route("route.286", "GET", "member", "/members/{member_id}")],
  }),
  "cai.member.03.add": definition({
    action_id: "cai.member.03.add", domain: "member", source_action: "add", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "reversible_write",
    routes: [route("route.287", "POST", "member", "/members/")],
  }),
  "cai.member.04.update": definition({
    action_id: "cai.member.04.update", domain: "member", source_action: "update", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "reversible_write",
    routes: [route("route.288", "PATCH", "member", "/members/{member_id}")],
  }),
  "cai.member.05.remove": definition({
    action_id: "cai.member.05.remove", domain: "member", source_action: "remove", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write",
    routes: [route("route.289", "DELETE", "member", "/members/{member_id}")],
  }),
  "cai.member.06.import": definition({
    action_id: "cai.member.06.import", domain: "member", source_action: "import", scopes: DUPLICATE_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write",
    routes: [memberPreflight, route("route.305", "POST", "member", "/members/import/bulk")],
  }),
  "cai.member.07.family_list": definition({
    action_id: "cai.member.07.family_list", domain: "member", source_action: "family-list", scopes: MEMBER_DETAILS,
    permission: policy(["view_members_details"]), routes: [route("route.290", "GET", "member", "/families/by_club/{club_id}")],
  }),
  "cai.member.08.family_show": definition({
    action_id: "cai.member.08.family_show", domain: "member", source_action: "family-show", scopes: MEMBER_DETAILS,
    permission: policy(["view_members_details"]), routes: [route("route.291", "GET", "member", "/families/{family_id}")],
  }),
  "cai.member.09.family_add": definition({
    action_id: "cai.member.09.family_add", domain: "member", source_action: "family-add", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "reversible_write", routes: [route("route.292", "POST", "member", "/families/")],
  }),
  "cai.member.10.family_update": definition({
    action_id: "cai.member.10.family_update", domain: "member", source_action: "family-update", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "reversible_write", routes: [route("route.293", "PATCH", "member", "/families/{family_id}")],
  }),
  "cai.member.11.family_delete": definition({
    action_id: "cai.member.11.family_delete", domain: "member", source_action: "family-delete", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write", routes: [route("route.294", "DELETE", "member", "/families/{family_id}")],
  }),
  "cai.member.12.status_list": definition({
    action_id: "cai.member.12.status_list", domain: "member", source_action: "status-list", scopes: MEMBER_BASIC,
    permission: policy(["view_members"]), routes: [route("route.295", "GET", "member", "/membership-status/by_club/{club_id}")],
  }),
  "cai.member.13.status_show": definition({
    action_id: "cai.member.13.status_show", domain: "member", source_action: "status-show", scopes: MEMBER_DETAILS,
    permission: policy(["view_members_details"]), routes: [route("route.296", "GET", "member", "/membership-status/{status_id}")],
  }),
  "cai.member.14.status_add": definition({
    action_id: "cai.member.14.status_add", domain: "member", source_action: "status-add", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "reversible_write", routes: [route("route.297", "POST", "member", "/membership-status/")],
  }),
  "cai.member.15.status_update": definition({
    action_id: "cai.member.15.status_update", domain: "member", source_action: "status-update", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "reversible_write", routes: [route("route.298", "PATCH", "member", "/membership-status/{status_id}")],
  }),
  "cai.member.16.status_delete": definition({
    action_id: "cai.member.16.status_delete", domain: "member", source_action: "status-delete", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write", routes: [route("route.299", "DELETE", "member", "/membership-status/{status_id}")],
  }),
  "cai.member.17.period_list": definition({
    action_id: "cai.member.17.period_list", domain: "member", source_action: "period-list", scopes: MEMBER_BASIC,
    permission: policy(["view_members"]), routes: [route("route.300", "GET", "member", "/membership-periods/member/{member_id}")],
  }),
  "cai.member.18.period_show": definition({
    action_id: "cai.member.18.period_show", domain: "member", source_action: "period-show", scopes: MEMBER_DETAILS,
    permission: policy(["view_members_details"]), routes: [route("route.301", "GET", "member", "/membership-periods/{period_id}")],
  }),
  "cai.member.19.period_add": definition({
    action_id: "cai.member.19.period_add", domain: "member", source_action: "period-add", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "reversible_write", routes: [route("route.302", "POST", "member", "/membership-periods/")],
  }),
  "cai.member.20.period_update": definition({
    action_id: "cai.member.20.period_update", domain: "member", source_action: "period-update", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "reversible_write", routes: [route("route.303", "PATCH", "member", "/membership-periods/{period_id}")],
  }),
  "cai.member.21.period_delete": definition({
    action_id: "cai.member.21.period_delete", domain: "member", source_action: "period-delete", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write", routes: [route("route.304", "DELETE", "member", "/membership-periods/{period_id}")],
  }),

  // Honors (member-service /honors). manage_honors holds per club or department; the service checks it
  // for every honor, chain and planning. Preflights refuse an id of another club before anything is sent.
  "cai.member.22.honor_chain_list": definition({
    action_id: "cai.member.22.honor_chain_list", domain: "member", source_action: "honor-chain-list", scopes: MEMBER_BASIC,
    permission: HONOR_RULES_READ,
    routes: [route(null, "GET", "member", "/honors/chains/by-club/{club_id}")],
  }),
  "cai.member.23.honor_chain_show": definition({
    action_id: "cai.member.23.honor_chain_show", domain: "member", source_action: "honor-chain-show", scopes: MEMBER_BASIC,
    permission: HONOR_RULES_READ,
    routes: [
      route(null, "GET", "member", "/honors/chains/{chain_id}"),
      route(null, "GET", "member", "/honors/rules/by-chain/{chain_id}"),
    ],
  }),
  "cai.member.24.honor_chain_create": definition({
    action_id: "cai.member.24.honor_chain_create", domain: "member", source_action: "honor-chain-create", scopes: ADMIN_WRITE,
    permission: policy(["manage_honors"]), risk: "reversible_write",
    routes: [
      honorDepartmentPreflight,
      honorPositionPreflight,
      honorFilePreflight,
      route(null, "POST", "member", "/honors/chains"),
    ],
  }),
  "cai.member.25.honor_chain_update": definition({
    action_id: "cai.member.25.honor_chain_update", domain: "member", source_action: "honor-chain-update", scopes: ADMIN_WRITE,
    permission: policy(["manage_honors"]), risk: "reversible_write",
    routes: [
      honorChainPreflight,
      honorDepartmentPreflight,
      honorPositionPreflight,
      honorFilePreflight,
      route(null, "PATCH", "member", "/honors/chains/{chain_id}"),
    ],
  }),
  "cai.member.26.honor_chain_delete": definition({
    action_id: "cai.member.26.honor_chain_delete", domain: "member", source_action: "honor-chain-delete", scopes: ADMIN_WRITE,
    permission: policy(["manage_honors"]), risk: "critical_write",
    routes: [
      honorChainPreflight,
      route(null, "GET", "member", "/honors/rules/by-chain/{chain_id}", "preflight"),
      route(null, "DELETE", "member", "/honors/chains/{chain_id}"),
    ],
  }),
  "cai.member.27.honor_rule_list": definition({
    action_id: "cai.member.27.honor_rule_list", domain: "member", source_action: "honor-rule-list", scopes: MEMBER_BASIC,
    permission: HONOR_RULES_READ,
    routes: [
      route(null, "GET", "member", "/honors/rules/by-club/{club_id}"),
      honorChainPreflight,
      route(null, "GET", "member", "/honors/rules/by-chain/{chain_id}"),
    ],
  }),
  "cai.member.28.honor_rule_create": definition({
    action_id: "cai.member.28.honor_rule_create", domain: "member", source_action: "honor-rule-create", scopes: ADMIN_WRITE,
    permission: policy(["manage_honors"]), risk: "reversible_write",
    routes: [
      honorFilePreflight,
      route(null, "POST", "member", "/honors/rules"),
    ],
  }),
  "cai.member.29.honor_rule_update": definition({
    action_id: "cai.member.29.honor_rule_update", domain: "member", source_action: "honor-rule-update", scopes: ADMIN_WRITE,
    permission: policy(["manage_honors"]), risk: "reversible_write",
    routes: [
      route(null, "GET", "member", "/honors/rules/by-club/{club_id}", "preflight"),
      honorFilePreflight,
      route(null, "PATCH", "member", "/honors/rules/{rule_id}"),
    ],
  }),
  "cai.member.30.honor_rule_delete": definition({
    action_id: "cai.member.30.honor_rule_delete", domain: "member", source_action: "honor-rule-delete", scopes: ADMIN_WRITE,
    permission: policy(["manage_honors"]), risk: "critical_write",
    routes: [
      route(null, "GET", "member", "/honors/rules/by-club/{club_id}", "preflight"),
      route(null, "DELETE", "member", "/honors/rules/{rule_id}"),
    ],
  }),
  "cai.member.31.honor_list": definition({
    action_id: "cai.member.31.honor_list", domain: "member", source_action: "honor-list", scopes: MEMBER_DETAILS,
    permission: policy(["manage_honors"]),
    routes: [
      route(null, "GET", "member", "/honors/by-club/{club_id}"),
      route(null, "GET", "member", "/honors/by-member/{member_id}"),
    ],
  }),
  "cai.member.32.honor_awarded": definition({
    action_id: "cai.member.32.honor_awarded", domain: "member", source_action: "honor-awarded", scopes: MEMBER_DETAILS,
    permission: policy(["view_honors"]),
    routes: [route(null, "GET", "member", "/honors/by-member/{member_id}/confirmed")],
  }),
  // An open honor needs manage_honors, an awarded one view_honors.
  "cai.member.33.honor_show": definition({
    action_id: "cai.member.33.honor_show", domain: "member", source_action: "honor-show", scopes: MEMBER_DETAILS,
    permission: { ...policy(), any_of: ["manage_honors", "view_honors"] },
    routes: [route(null, "GET", "member", "/honors/{honor_id}")],
  }),
  // The member is told at once, by inbox, email or push: a write with confirmation, not a plain create.
  "cai.member.34.honor_create": definition({
    action_id: "cai.member.34.honor_create", domain: "member", source_action: "honor-create", scopes: HONOR_WRITE,
    permission: policy(["manage_honors"]), risk: "critical_write",
    routes: [
      honorMemberPreflight,
      honorDepartmentPreflight,
      route(null, "POST", "member", "/honors/"),
    ],
  }),
  "cai.member.35.honor_update": definition({
    action_id: "cai.member.35.honor_update", domain: "member", source_action: "honor-update", scopes: HONOR_WRITE,
    permission: policy(["manage_honors"]), risk: "reversible_write",
    routes: [
      honorListPreflight,
      route(null, "PATCH", "member", "/honors/{honor_id}"),
    ],
  }),
  "cai.member.36.honor_delete": definition({
    action_id: "cai.member.36.honor_delete", domain: "member", source_action: "honor-delete", scopes: HONOR_WRITE,
    permission: policy(["manage_honors"]), risk: "critical_write",
    routes: [
      honorListPreflight,
      honorMemberPreflight,
      route(null, "POST", "member", "/honors/bulk-delete"),
    ],
  }),
  "cai.member.37.honor_mark": definition({
    action_id: "cai.member.37.honor_mark", domain: "member", source_action: "honor-mark", scopes: HONOR_WRITE,
    permission: policy(["manage_honors"]), risk: "critical_write",
    routes: [
      honorPlanningPreflight,
      honorListPreflight,
      honorMemberPreflight,
      route(null, "POST", "member", "/honors/bulk-mark-honored"),
      route(null, "PATCH", "member", "/honors/plannings/{planning_id}"),
    ],
  }),
  "cai.member.38.honor_due": definition({
    action_id: "cai.member.38.honor_due", domain: "member", source_action: "honor-due", scopes: MEMBER_DETAILS,
    permission: policy(["manage_honors"]),
    routes: [route(null, "POST", "member", "/honors/compute-due", "read")],
  }),
  "cai.member.39.honor_create_from_due": definition({
    action_id: "cai.member.39.honor_create_from_due", domain: "member", source_action: "honor-create-from-due", scopes: HONOR_WRITE,
    permission: policy(["manage_honors"]), risk: "critical_write",
    routes: [
      route(null, "POST", "member", "/honors/compute-due", "preflight"),
      route(null, "POST", "member", "/honors/create-from-due"),
    ],
  }),
  "cai.member.40.honor_planning_list": definition({
    action_id: "cai.member.40.honor_planning_list", domain: "member", source_action: "honor-planning-list", scopes: MEMBER_DETAILS,
    permission: policy(["manage_honors"]),
    routes: [route(null, "GET", "member", "/honors/plannings/by-club/{club_id}")],
  }),
  "cai.member.41.honor_planning_show": definition({
    action_id: "cai.member.41.honor_planning_show", domain: "member", source_action: "honor-planning-show", scopes: MEMBER_DETAILS,
    permission: policy(["manage_honors"]),
    routes: [route(null, "GET", "member", "/honors/plannings/{planning_id}")],
  }),
  "cai.member.42.honor_planning_create": definition({
    action_id: "cai.member.42.honor_planning_create", domain: "member", source_action: "honor-planning-create", scopes: HONOR_WRITE,
    permission: policy(["manage_honors"]), risk: "reversible_write",
    routes: [
      route(null, "GET", "event", "/events/{event_id}", "preflight"),
      honorDepartmentPreflight,
      honorPositionPreflight,
      honorListPreflight,
      route(null, "POST", "member", "/honors/plannings"),
    ],
  }),
  "cai.member.43.honor_planning_update": definition({
    action_id: "cai.member.43.honor_planning_update", domain: "member", source_action: "honor-planning-update", scopes: HONOR_WRITE,
    permission: policy(["manage_honors"]), risk: "reversible_write",
    routes: [
      honorPlanningPreflight,
      honorDepartmentPreflight,
      honorPositionPreflight,
      route(null, "PATCH", "member", "/honors/plannings/{planning_id}"),
    ],
  }),
  "cai.member.44.honor_planning_delete": definition({
    action_id: "cai.member.44.honor_planning_delete", domain: "member", source_action: "honor-planning-delete", scopes: HONOR_WRITE,
    permission: policy(["manage_honors"]), risk: "critical_write",
    routes: [
      honorPlanningPreflight,
      route(null, "DELETE", "member", "/honors/plannings/{planning_id}"),
    ],
  }),
  "cai.member.45.honor_certificate_start": definition({
    action_id: "cai.member.45.honor_certificate_start", domain: "member", source_action: "honor-certificate-start", scopes: HONOR_WRITE,
    permission: policy(["manage_honors"]), risk: "critical_write",
    routes: [
      honorPlanningPreflight,
      honorListPreflight,
      honorMemberPreflight,
      route(null, "POST", "member", "/honors/start-certificate-job"),
    ],
  }),
  // The letters carry the postal address of the members.
  "cai.member.46.honor_invitation_start": definition({
    action_id: "cai.member.46.honor_invitation_start", domain: "member", source_action: "honor-invitation-start", scopes: HONOR_WRITE,
    permission: policy(["manage_honors", "view_members_details"]), risk: "critical_write",
    routes: [
      honorPlanningPreflight,
      honorListPreflight,
      honorMemberPreflight,
      route(null, "POST", "member", "/honors/start-invitation-job"),
    ],
  }),
  "cai.member.47.honor_document_delete": definition({
    action_id: "cai.member.47.honor_document_delete", domain: "member", source_action: "honor-document-delete", scopes: HONOR_WRITE,
    permission: policy(["manage_honors"]), risk: "critical_write",
    routes: [
      honorPlanningPreflight,
      honorListPreflight,
      honorMemberPreflight,
      route(null, "POST", "member", "/honors/bulk-delete-certificates"),
      route(null, "POST", "member", "/honors/bulk-delete-invitations"),
      route(null, "GET", "content", "/files/{file_id}"),
    ],
  }),

  // Member groups and distribution lists (member-service /member-groups). No club right decides here:
  // the service checks owner, admin or the own invitation, and shows a distribution list only to its owner.
  "cai.member.48.group_list": definition({
    action_id: "cai.member.48.group_list", domain: "member", source_action: "group-list", scopes: CLUB_READ,
    routes: [route(null, "GET", "member", "/member-groups/by-club/{club_id}")],
  }),
  "cai.member.49.group_show": definition({
    action_id: "cai.member.49.group_show", domain: "member", source_action: "group-show", scopes: CLUB_READ,
    routes: [ownListsPreflight, route(null, "GET", "member", "/member-groups/{group_id}")],
  }),
  "cai.member.50.group_members": definition({
    action_id: "cai.member.50.group_members", domain: "member", source_action: "group-members", scopes: MEMBER_BASIC,
    routes: [
      groupPreflight,
      ownListsPreflight,
      route(null, "GET", "member", "/member-groups/{group_id}/members"),
    ],
  }),
  "cai.member.51.group_create": definition({
    action_id: "cai.member.51.group_create", domain: "member", source_action: "group-create", scopes: CLUB_WRITE,
    risk: "reversible_write",
    routes: [route(null, "POST", "member", "/member-groups/")],
  }),
  "cai.member.52.group_update": definition({
    action_id: "cai.member.52.group_update", domain: "member", source_action: "group-update", scopes: CLUB_WRITE,
    risk: "reversible_write",
    routes: [
      groupPreflight,
      ownListsPreflight,
      route(null, "PATCH", "member", "/member-groups/{group_id}"),
    ],
  }),
  "cai.member.53.group_delete": definition({
    action_id: "cai.member.53.group_delete", domain: "member", source_action: "group-delete", scopes: CLUB_WRITE,
    risk: "critical_write",
    routes: [
      groupPreflight,
      ownListsPreflight,
      groupMembersPreflight,
      route(null, "DELETE", "member", "/member-groups/{group_id}"),
    ],
  }),
  "cai.member.54.group_invite": definition({
    action_id: "cai.member.54.group_invite", domain: "member", source_action: "group-invite", scopes: GROUP_PERSON_WRITE,
    risk: "reversible_write",
    routes: [
      groupPreflight,
      ownListsPreflight,
      groupMembersPreflight,
      memberPreflight,
      route(null, "POST", "member", "/member-groups/{group_id}/invite/{member_id}"),
    ],
  }),
  "cai.member.55.group_invite_accept": definition({
    action_id: "cai.member.55.group_invite_accept", domain: "member", source_action: "group-invite-accept", scopes: CLUB_WRITE,
    risk: "reversible_write",
    routes: [
      ownGroupsPreflight,
      route(null, "POST", "member", "/member-groups/{group_id}/accept-invite"),
    ],
  }),
  "cai.member.56.group_invite_decline": definition({
    action_id: "cai.member.56.group_invite_decline", domain: "member", source_action: "group-invite-decline", scopes: CLUB_WRITE,
    risk: "critical_write",
    routes: [
      ownGroupsPreflight,
      route(null, "POST", "member", "/member-groups/{group_id}/decline-invite"),
    ],
  }),
  "cai.member.57.group_leave": definition({
    action_id: "cai.member.57.group_leave", domain: "member", source_action: "group-leave", scopes: CLUB_WRITE,
    risk: "critical_write",
    routes: [
      ownGroupsPreflight,
      route(null, "DELETE", "member", "/member-groups/{group_id}/leave"),
    ],
  }),
  "cai.member.58.group_member_remove": definition({
    action_id: "cai.member.58.group_member_remove", domain: "member", source_action: "group-member-remove", scopes: GROUP_PERSON_WRITE,
    risk: "critical_write",
    routes: [
      groupPreflight,
      ownListsPreflight,
      groupMembersPreflight,
      memberPreflight,
      route(null, "DELETE", "member", "/member-groups/{group_id}/member/{member_id}"),
    ],
  }),
  "cai.member.59.group_admin_grant": definition({
    action_id: "cai.member.59.group_admin_grant", domain: "member", source_action: "group-admin-grant", scopes: GROUP_PERSON_WRITE,
    risk: "reversible_write",
    routes: [
      groupPreflight,
      ownListsPreflight,
      groupMembersPreflight,
      route(null, "POST", "member", "/member-groups/{group_id}/promote/{member_id}"),
    ],
  }),
  "cai.member.60.group_admin_revoke": definition({
    action_id: "cai.member.60.group_admin_revoke", domain: "member", source_action: "group-admin-revoke", scopes: GROUP_PERSON_WRITE,
    risk: "reversible_write",
    routes: [
      groupPreflight,
      ownListsPreflight,
      groupMembersPreflight,
      route(null, "DELETE", "member", "/member-groups/{group_id}/demote/{member_id}"),
    ],
  }),
  "cai.member.61.distribution_list": definition({
    action_id: "cai.member.61.distribution_list", domain: "member", source_action: "distribution-list", scopes: CLUB_READ,
    routes: [route(null, "GET", "member", "/member-groups/distribution-lists/{club_id}")],
  }),
  "cai.member.62.distribution_add": definition({
    action_id: "cai.member.62.distribution_add", domain: "member", source_action: "distribution-add", scopes: GROUP_PERSON_WRITE,
    risk: "critical_write",
    routes: [
      groupPreflight,
      ownListsPreflight,
      groupMembersPreflight,
      memberPreflight,
      route(null, "POST", "member", "/member-groups/{group_id}/distribution-members"),
    ],
  }),
  "cai.member.63.distribution_remove": definition({
    action_id: "cai.member.63.distribution_remove", domain: "member", source_action: "distribution-remove", scopes: GROUP_PERSON_WRITE,
    risk: "critical_write",
    routes: [
      groupPreflight,
      ownListsPreflight,
      groupMembersPreflight,
      memberPreflight,
      route(null, "DELETE", "member", "/member-groups/{group_id}/distribution-member/{member_id}"),
    ],
  }),

  // Positions held and departments (member-service). The service checks manage_members for the club or
  // the department; reading the own entries needs no right, those of others view_members.
  "cai.member.64.position_assignment_list": definition({
    action_id: "cai.member.64.position_assignment_list", domain: "member", source_action: "position-assignment-list", scopes: MEMBER_BASIC,
    routes: [
      memberPreflight,
      route(null, "GET", "member", "/member-position-assignments/by-club/{club_id}"),
      route(null, "GET", "member", "/member-position-assignments/by-member/{member_id}"),
      route(null, "GET", "member", "/member-position-assignments/by-position/{position_id}"),
    ],
  }),
  "cai.member.65.position_assign": definition({
    action_id: "cai.member.65.position_assign", domain: "member", source_action: "position-assign", scopes: ASSIGNMENT_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write",
    routes: [
      positionPreflight,
      memberPreflight,
      memberTermsPreflight,
      positionTermsPreflight,
      clubPositionsPreflight,
      organPreflight,
      positionRolesPreflight,
      route(null, "POST", "member", "/member-position-assignments/"),
    ],
  }),
  "cai.member.66.position_assignment_update": definition({
    action_id: "cai.member.66.position_assignment_update", domain: "member", source_action: "position-assignment-update", scopes: ASSIGNMENT_WRITE,
    permission: policy(["manage_members"]), risk: "reversible_write",
    routes: [
      termPreflight,
      route(null, "PATCH", "member", "/member-position-assignments/{assignment_id}"),
    ],
  }),
  "cai.member.67.position_assignment_end": definition({
    action_id: "cai.member.67.position_assignment_end", domain: "member", source_action: "position-assignment-end", scopes: ASSIGNMENT_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write",
    routes: [
      termPreflight,
      positionPreflight,
      memberPreflight,
      organPreflight,
      positionRolesPreflight,
      route(null, "PATCH", "member", "/member-position-assignments/{assignment_id}"),
    ],
  }),
  "cai.member.68.position_assignment_delete": definition({
    action_id: "cai.member.68.position_assignment_delete", domain: "member", source_action: "position-assignment-delete", scopes: ASSIGNMENT_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write",
    routes: [
      termPreflight,
      positionPreflight,
      memberPreflight,
      organPreflight,
      positionRolesPreflight,
      route(null, "DELETE", "member", "/member-position-assignments/{assignment_id}"),
    ],
  }),
  "cai.member.69.department_assignment_list": definition({
    action_id: "cai.member.69.department_assignment_list", domain: "member", source_action: "department-assignment-list", scopes: MEMBER_BASIC,
    routes: [route(null, "GET", "member", "/member-department-assignment/by-member/{member_id}")],
  }),
  "cai.member.70.department_assign": definition({
    action_id: "cai.member.70.department_assign", domain: "member", source_action: "department-assign", scopes: ASSIGNMENT_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write",
    routes: [
      departmentPreflight,
      memberPreflight,
      memberDepartmentsPreflight,
      route(null, "POST", "member", "/member-department-assignment/"),
    ],
  }),
  "cai.member.71.department_unassign": definition({
    action_id: "cai.member.71.department_unassign", domain: "member", source_action: "department-unassign", scopes: ASSIGNMENT_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write",
    routes: [
      route(null, "GET", "member", "/member-department-assignment/{assignment_id}", "preflight"),
      departmentPreflight,
      memberPreflight,
      memberDepartmentsPreflight,
      route(null, "DELETE", "member", "/member-department-assignment/{assignment_id}"),
    ],
  }),
  "cai.member.72.department_members": definition({
    action_id: "cai.member.72.department_members", domain: "member", source_action: "department-members", scopes: MEMBER_BASIC,
    permission: policy(["view_members"]),
    routes: [
      departmentPreflight,
      route(null, "GET", "member", "/members/by_club/{club_id}", "preflight"),
      route(null, "GET", "member", "/members/by_department/{department_id}"),
    ],
  }),

  // Evaluations and the merge of a duplicate (member-service /members).
  "cai.member.73.birthday_list": definition({
    action_id: "cai.member.73.birthday_list", domain: "member", source_action: "birthday-list", scopes: MEMBER_BASIC,
    routes: [route(null, "GET", "member", "/members/by_club/{club_id}/birthdays")],
  }),
  "cai.member.74.member_statistics": definition({
    action_id: "cai.member.74.member_statistics", domain: "member", source_action: "member-statistics", scopes: MEMBER_BASIC,
    permission: policy(["view_member_statistics"]),
    routes: [
      departmentPreflight,
      route(null, "GET", "member", "/members/by_club/{club_id}/statistics"),
    ],
  }),
  "cai.member.75.duplicate_candidates": definition({
    action_id: "cai.member.75.duplicate_candidates", domain: "member", source_action: "duplicate-candidates", scopes: MEMBER_DETAILS,
    permission: policy(["manage_members"]),
    routes: [route(null, "POST", "member", "/members/by_club/{club_id}/match-candidates", "read")],
  }),
  "cai.member.76.duplicate_merge": definition({
    action_id: "cai.member.76.duplicate_merge", domain: "member", source_action: "duplicate-merge", scopes: DUPLICATE_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write",
    routes: [
      memberPreflight,
      memberTermsPreflight,
      clubPositionsPreflight,
      clubDepartmentsPreflight,
      route(null, "GET", "member", "/honors/by-member/{member_id}", "preflight"),
      route(null, "POST", "member", "/members/merge"),
    ],
  }),
  "cai.member.77.import_check": definition({
    action_id: "cai.member.77.import_check", domain: "member", source_action: "import-check", scopes: MEMBER_DETAILS,
    permission: policy(["manage_members"]),
    routes: [route(null, "POST", "member", "/members/import/bulk", "read")],
  }),

  "cai.team.01.list": definition({
    action_id: "cai.team.01.list", domain: "team", source_action: "list", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route("route.494", "GET", "member", "/teams/by-club/{club_id}")],
  }),
  "cai.team.02.show": definition({
    action_id: "cai.team.02.show", domain: "team", source_action: "show", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route("route.495", "GET", "member", "/teams/{team_id}")],
  }),
  "cai.team.03.create": definition({
    action_id: "cai.team.03.create", domain: "team", source_action: "create", scopes: CLUB_WRITE,
    permission: policy(["manage_teams"]), risk: "critical_write", routes: [route("route.496", "POST", "member", "/teams/")],
  }),
  "cai.team.04.update": definition({
    action_id: "cai.team.04.update", domain: "team", source_action: "update", scopes: CLUB_WRITE,
    permission: policy(["manage_teams"]), risk: "critical_write", routes: [route("route.497", "PATCH", "member", "/teams/{team_id}")],
  }),
  "cai.team.05.delete": definition({
    action_id: "cai.team.05.delete", domain: "team", source_action: "delete", scopes: ADMIN_WRITE,
    permission: policy(["manage_teams"]), risk: "critical_write", routes: [route("route.498", "DELETE", "member", "/teams/{team_id}")],
  }),
  "cai.team.06.member_list_add_update_remove": definition({
    action_id: "cai.team.06.member_list_add_update_remove", domain: "team", source_action: "member list|add|update|remove", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write", routes: [
      route("route.499", "GET", "member", "/teams/{team_id}/members"),
      route("route.500", "POST", "member", "/teams/{team_id}/members"),
      route("route.501", "PATCH", "member", "/teams/{team_id}/members/{member_id}"),
      route("route.502", "DELETE", "member", "/teams/{team_id}/members/{member_id}"),
    ],
  }),
  "cai.team.07.resource_list_add_update_remove": definition({
    action_id: "cai.team.07.resource_list_add_update_remove", domain: "team", source_action: "resource list|add|update|remove", scopes: ADMIN_WRITE,
    permission: policy(["manage_members"]), risk: "critical_write", routes: [
      route("route.503", "GET", "member", "/teams/{team_id}/resource-priorities"),
      route("route.504", "POST", "member", "/teams/{team_id}/resource-priorities"),
      route("route.505", "PATCH", "member", "/teams/{team_id}/resource-priorities/{priority_id}"),
      route("route.506", "DELETE", "member", "/teams/{team_id}/resource-priorities/{priority_id}"),
    ],
  }),

  // ── Saisonale Mannschaften (K9) — CLI namespace `comvenio teams` ──
  // route_id null: these call sites are new; ids are assigned by the next
  // gen:connector-inventory run against the verified route catalog.
  // Season-scoped writes (roster/ical/sync/competition/lifecycle) authorize
  // server-side as "Saisonmanager ODER manage_teams" (member-service
  // authorize_team_season_management) — the tool layer therefore does not
  // hard-require a club permission (§18: Toolfilter sind nur zusätzliche UX).
  "cai.teams.01.list": definition({
    action_id: "cai.teams.01.list", domain: "teams", source_action: "list", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [
      route(null, "GET", "member", "/teams/by-club/{club_id}"),
      route(null, "GET", "member", "/teams/by-department/{department_id}"),
    ],
  }),
  "cai.teams.02.show": definition({
    action_id: "cai.teams.02.show", domain: "teams", source_action: "show", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route(null, "GET", "member", "/teams/{team_id}")],
  }),
  "cai.teams.03.create": definition({
    action_id: "cai.teams.03.create", domain: "teams", source_action: "create", scopes: CLUB_WRITE,
    permission: policy(["manage_teams"]), risk: "critical_write",
    routes: [route(null, "POST", "member", "/teams/")],
  }),
  "cai.teams.04.update": definition({
    action_id: "cai.teams.04.update", domain: "teams", source_action: "update", scopes: CLUB_WRITE,
    permission: policy(["manage_teams"]), risk: "critical_write",
    routes: [route(null, "PATCH", "member", "/teams/{team_id}")],
  }),
  "cai.teams.05.archive": definition({
    action_id: "cai.teams.05.archive", domain: "teams", source_action: "archive", scopes: CLUB_WRITE,
    permission: policy(["manage_teams"]), risk: "critical_write",
    routes: [route(null, "PATCH", "member", "/teams/{team_id}")],
  }),
  "cai.teams.06.season_list": definition({
    action_id: "cai.teams.06.season_list", domain: "teams", source_action: "season list", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route(null, "GET", "member", "/teams/{team_id}/seasons")],
  }),
  "cai.teams.07.season_create": definition({
    action_id: "cai.teams.07.season_create", domain: "teams", source_action: "season create", scopes: CLUB_WRITE,
    permission: policy(["manage_teams"]), risk: "critical_write",
    routes: [route(null, "POST", "member", "/teams/{team_id}/seasons")],
  }),
  "cai.teams.08.season_correct": definition({
    action_id: "cai.teams.08.season_correct", domain: "teams", source_action: "season update", scopes: CLUB_WRITE,
    permission: policy(["manage_teams"]), risk: "critical_write",
    routes: [route(null, "POST", "member", "/team-seasons/{team_season_id}/historical-corrections")],
  }),
  "cai.teams.09.season_activate": definition({
    action_id: "cai.teams.09.season_activate", domain: "teams", source_action: "season activate", scopes: CLUB_WRITE,
    permission: policy(["manage_teams"]), risk: "critical_write",
    routes: [route(null, "POST", "member", "/team-seasons/{team_season_id}/transitions/activate")],
  }),
  "cai.teams.10.season_complete": definition({
    action_id: "cai.teams.10.season_complete", domain: "teams", source_action: "season complete", scopes: CLUB_WRITE,
    permission: policy(["manage_teams"]), risk: "critical_write",
    routes: [route(null, "POST", "member", "/team-seasons/{team_season_id}/transitions/complete")],
  }),
  "cai.teams.11.roster_list": definition({
    action_id: "cai.teams.11.roster_list", domain: "teams", source_action: "roster show", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route(null, "GET", "member", "/team-seasons/{team_season_id}/members")],
  }),
  "cai.teams.12.roster_add": definition({
    action_id: "cai.teams.12.roster_add", domain: "teams", source_action: "roster add", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "member", "/team-seasons/{team_season_id}/members")],
  }),
  "cai.teams.13.roster_update": definition({
    action_id: "cai.teams.13.roster_update", domain: "teams", source_action: "roster update", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "PATCH", "member", "/team-season-members/{roster_id}")],
  }),
  "cai.teams.14.roster_remove": definition({
    action_id: "cai.teams.14.roster_remove", domain: "teams", source_action: "roster remove", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "DELETE", "member", "/team-season-members/{roster_id}")],
  }),
  "cai.teams.15.roster_carry_over_preview": definition({
    action_id: "cai.teams.15.roster_carry_over_preview", domain: "teams", source_action: "roster carry-over --preview", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route(null, "POST", "member", "/team-seasons/{team_season_id}/roster-preview", "read")],
  }),
  "cai.teams.16.roster_carry_over": definition({
    action_id: "cai.teams.16.roster_carry_over", domain: "teams", source_action: "roster carry-over", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "member", "/team-seasons/{team_season_id}/roster-carry-over")],
  }),
  "cai.teams.17.competition_list": definition({
    action_id: "cai.teams.17.competition_list", domain: "teams", source_action: "competition list", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route(null, "GET", "member", "/team-seasons/{team_season_id}/competitions")],
  }),
  "cai.teams.18.competition_create": definition({
    action_id: "cai.teams.18.competition_create", domain: "teams", source_action: "competition create", scopes: ADMIN_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "member", "/team-seasons/{team_season_id}/competitions")],
  }),
  "cai.teams.19.competition_update": definition({
    action_id: "cai.teams.19.competition_update", domain: "teams", source_action: "competition update", scopes: ADMIN_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "PATCH", "member", "/team-season-competitions/{competition_id}")],
  }),
  "cai.teams.20.competition_delete": definition({
    action_id: "cai.teams.20.competition_delete", domain: "teams", source_action: "competition delete", scopes: ADMIN_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "DELETE", "member", "/team-season-competitions/{competition_id}")],
  }),
  "cai.teams.21.ical_list": definition({
    action_id: "cai.teams.21.ical_list", domain: "teams", source_action: "ical list", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route(null, "GET", "event", "/team-seasons/{team_season_id}/calendar-subscriptions")],
  }),
  "cai.teams.22.ical_create": definition({
    action_id: "cai.teams.22.ical_create", domain: "teams", source_action: "ical create", scopes: ADMIN_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "event", "/team-seasons/{team_season_id}/calendar-subscriptions")],
  }),
  "cai.teams.23.ical_preview": definition({
    action_id: "cai.teams.23.ical_preview", domain: "teams", source_action: "ical preview", scopes: ADMIN_WRITE,
    permission: policy([], "optional", true), risk: "reversible_write",
    routes: [route(null, "POST", "event", "/calendar-subscriptions/{subscription_id}/preview")],
  }),
  "cai.teams.24.ical_activate": definition({
    action_id: "cai.teams.24.ical_activate", domain: "teams", source_action: "ical activate", scopes: ADMIN_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "event", "/calendar-subscriptions/{subscription_id}/activate")],
  }),
  "cai.teams.25.ical_deactivate": definition({
    action_id: "cai.teams.25.ical_deactivate", domain: "teams", source_action: "ical deactivate", scopes: ADMIN_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "event", "/calendar-subscriptions/{subscription_id}/deactivate")],
  }),
  "cai.teams.26.sync_now": definition({
    action_id: "cai.teams.26.sync_now", domain: "teams", source_action: "sync now", scopes: ADMIN_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "event", "/calendar-subscriptions/{subscription_id}/sync")],
  }),
  "cai.teams.27.sync_runs": definition({
    action_id: "cai.teams.27.sync_runs", domain: "teams", source_action: "sync runs", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route(null, "GET", "event", "/calendar-subscriptions/{subscription_id}/runs")],
  }),
  "cai.teams.28.clarification_list": definition({
    action_id: "cai.teams.28.clarification_list", domain: "teams", source_action: "sync clarifications", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route(null, "GET", "event", "/team-seasons/{team_season_id}/sync-clarifications")],
  }),
  "cai.teams.29.clarification_resolve": definition({
    action_id: "cai.teams.29.clarification_resolve", domain: "teams", source_action: "sync resolve", scopes: ADMIN_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "event", "/sync-clarifications/{clarification_id}/resolve")],
  }),
  // Mannschaftstermine 05 over OAuth: the season's list and a hand-made termin
  // (POST /team-seasons/{id}/termine); the service checks the season right.
  "cai.teams.30.termin_list": definition({
    action_id: "cai.teams.30.termin_list", domain: "teams", source_action: "termin list", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route(null, "GET", "event", "/team-seasons/{team_season_id}/events")],
  }),
  "cai.teams.31.termin_create": definition({
    action_id: "cai.teams.31.termin_create", domain: "teams", source_action: "termin create", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "event", "/team-seasons/{team_season_id}/termine")],
  }),
  // Change one hand-made termin; the service rebuilds the title with the team prefix.
  "cai.teams.32.termin_update": definition({
    action_id: "cai.teams.32.termin_update", domain: "teams", source_action: "termin update", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "PATCH", "event", "/team-seasons/{team_season_id}/termine/{event_id}")],
  }),
  // Contract calendar-sync-duplicates v1 §4: the copies a subscription left behind before the
  // UID move. The preview reads like the runs; the cleanup is confirmed like sync now and
  // reads the preview as preflight, whose fingerprint binds the POST to exactly that set.
  "cai.teams.33.sync_duplicates": definition({
    action_id: "cai.teams.33.sync_duplicates", domain: "teams", source_action: "sync duplicates", scopes: CLUB_READ,
    permission: policy(["view_members"]), routes: [route(null, "GET", "event", "/calendar-subscriptions/{subscription_id}/duplicates")],
  }),
  "cai.teams.34.sync_duplicates_cleanup": definition({
    action_id: "cai.teams.34.sync_duplicates_cleanup", domain: "teams", source_action: "sync duplicates remove", scopes: ADMIN_WRITE,
    permission: policy([], "optional", true), risk: "critical_write", routes: [
      route(null, "GET", "event", "/calendar-subscriptions/{subscription_id}/duplicates", "preflight"),
      route(null, "POST", "event", "/calendar-subscriptions/{subscription_id}/duplicates/cleanup"),
    ],
  }),

  "cai.role.01.list": definition({
    action_id: "cai.role.01.list", domain: "role", source_action: "list", scopes: CLUB_READ,
    routes: [route("route.398", "GET", "role", "/roles/by-club/{club_id}")],
  }),
  "cai.role.02.show": definition({
    action_id: "cai.role.02.show", domain: "role", source_action: "show", scopes: CLUB_READ,
    routes: [route("route.399", "GET", "role", "/roles/{role_id}")],
  }),
  "cai.role.03.create": definition({
    action_id: "cai.role.03.create", domain: "role", source_action: "create", scopes: ADMIN_WRITE,
    permission: policy(["manage_roles"]), risk: "reversible_write", routes: [route("route.400", "POST", "role", "/roles/")],
  }),
  "cai.role.04.update": definition({
    action_id: "cai.role.04.update", domain: "role", source_action: "update", scopes: ADMIN_WRITE,
    permission: policy(["manage_roles"]), risk: "reversible_write", routes: [
      route("route.397", "GET", "role", "/roles/{role_id}", "preflight"),
      route("route.401", "PATCH", "role", "/roles/{role_id}"),
    ],
  }),
  "cai.role.05.delete": definition({
    action_id: "cai.role.05.delete", domain: "role", source_action: "delete", scopes: ADMIN_WRITE,
    permission: policy(["manage_roles"]), risk: "critical_write", routes: [
      route("route.397", "GET", "role", "/roles/{role_id}", "preflight"),
      route("route.402", "DELETE", "role", "/roles/{role_id}"),
    ],
  }),
  "cai.role.06.permission_defs": definition({
    action_id: "cai.role.06.permission_defs", domain: "role", source_action: "permission-defs", scopes: CLUB_READ,
    routes: [route("route.405", "GET", "role", "/permission-definitions/")],
  }),
  // Decision 2026-12-07: the same route and effect as cai.role.08 apply, so the same
  // confirmation; as a direct write it was the way around the confirmation of 08.
  "cai.role.07.permission_set": definition({
    action_id: "cai.role.07.permission_set", domain: "role", source_action: "permission set", scopes: ADMIN_WRITE,
    permission: policy(["manage_roles"]), risk: "critical_write", routes: [
      route("route.397", "GET", "role", "/roles/{role_id}", "preflight"),
      route("route.406", "GET", "role", "/permissions/by-role/{role_id}", "preflight"),
      route("route.407", "GET", "role", "/permission-definitions/", "preflight"),
      route("route.408", "POST", "role", "/roles/{role_id}/permissions/apply"),
    ],
  }),
  "cai.role.08.permissions_show_apply": definition({
    action_id: "cai.role.08.permissions_show_apply", domain: "role", source_action: "permissions show|apply", scopes: ADMIN_WRITE,
    permission: policy(["manage_roles"]), risk: "critical_write", routes: [
      route("route.406", "GET", "role", "/permissions/by-role/{role_id}"),
      route("route.407", "GET", "role", "/permission-definitions/", "preflight"),
      route("route.408", "POST", "role", "/roles/{role_id}/permissions/apply"),
    ],
  }),
  // Decision 2026-12-07: handing a role to a member grants rights, so it needs a confirmation.
  "cai.role.09.assign": definition({
    action_id: "cai.role.09.assign", domain: "role", source_action: "assign", scopes: ADMIN_WRITE,
    permission: policy(["manage_roles"]), risk: "critical_write", routes: [
      route("route.410", "GET", "role", "/member-role-assignments/by-member/{member_id}", "preflight"),
      route("route.411", "POST", "role", "/member-role-assignments/"),
    ],
  }),
  "cai.role.10.unassign": definition({
    action_id: "cai.role.10.unassign", domain: "role", source_action: "unassign", scopes: ADMIN_WRITE,
    permission: policy(["manage_roles"]), risk: "critical_write", routes: [
      route("route.412", "GET", "role", "/member-role-assignments/by_id/{assignment_id}", "preflight"),
      route("route.413", "DELETE", "role", "/member-role-assignments/{assignment_id}"),
    ],
  }),
  "cai.role.11.assignments": definition({
    action_id: "cai.role.11.assignments", domain: "role", source_action: "assignments", scopes: CLUB_READ,
    permission: policy(["manage_roles"]), routes: [route("route.416", "GET", "role", "/member-role-assignments/{selector}")],
  }),
  "cai.role.12.position_link": definition({
    action_id: "cai.role.12.position_link", domain: "role", source_action: "position-link", scopes: ADMIN_WRITE,
    permission: policy(["manage_roles"]), risk: "reversible_write", routes: [
      route("route.417", "GET", "role", "/position-roles/by-position/{position_id}", "preflight"),
      route("route.418", "POST", "role", "/position-roles/"),
    ],
  }),
  "cai.role.13.position_unlink": definition({
    action_id: "cai.role.13.position_unlink", domain: "role", source_action: "position-unlink", scopes: ADMIN_WRITE,
    permission: policy(["manage_roles"]), risk: "critical_write", routes: [
      route("route.419", "GET", "role", "/position-roles/{assignment_id}", "preflight"),
      route("route.420", "DELETE", "role", "/position-roles/{assignment_id}"),
    ],
  }),
  "cai.role.14.position_list": definition({
    action_id: "cai.role.14.position_list", domain: "role", source_action: "position-list", scopes: CLUB_READ,
    permission: policy(["manage_roles"]), routes: [route("route.423", "GET", "role", "/position-roles/by-position/{position_id}")],
  }),
  "cai.role.15.effective": definition({
    action_id: "cai.role.15.effective", domain: "role", source_action: "effective", scopes: CLUB_READ,
    permission: policy([], "optional", true), routes: [route(null, "GET", "role", "/permissions/effective/self")],
    blocker: "Der erforderliche Self-Endpunkt GET /permissions/effective/self ist im Role-Service noch nicht implementiert; der Legacy-Fremdmember-Pfad wird nicht exponiert.",
  }),
  // Feedback to Comvenio (task 15c9ab96): the user-service forwards to the RTS product intake, like web and app.
  // Sending is confirmed: the preview shows subject and text before anything leaves the club.
  "cai.feedback.01.create": definition({
    action_id: "cai.feedback.01.create", domain: "feedback", source_action: "feedback create", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "user", "/users/me/feedback")],
  }),
  "cai.feedback.02.list": definition({
    action_id: "cai.feedback.02.list", domain: "feedback", source_action: "feedback list", scopes: CLUB_READ,
    permission: policy([], "optional", true), routes: [route(null, "GET", "user", "/users/me/feedback")],
  }),
  // Chronicle backfill (user-service, Tom 2026-12-04): memberships, honors and positions from the
  // member-service become chronicle entries — for every club, so only a MasterAdmin may start it
  // (the user-service checks the role). Idempotent; confirmed because it writes across clubs.
  "cai.chronicle.01.backfill": definition({
    action_id: "cai.chronicle.01.backfill", domain: "chronicle", source_action: "chronicle backfill", scopes: ADMIN_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "user", "/chronicle/admin/backfill")],
  }),
  // Test personas on DEV (Tom 2026-12-05: "so könntest du ganze vereine simulieren"): account,
  // membership and a machine grant that acts as the persona. Club admins only; the auth-service
  // route exists only on DEV and only for clubs in PERSONAS_CLUBS (gate club-restriction).
  "cai.persona.01.create": definition({
    action_id: "cai.persona.01.create", domain: "persona", source_action: "persona create", scopes: CLUB_WRITE,
    permission: policy(["manage_club_settings"]), risk: "reversible_write",
    routes: [route(null, "POST", "auth", "/dev/personas")],
  }),
  "cai.persona.02.list": definition({
    action_id: "cai.persona.02.list", domain: "persona", source_action: "persona list", scopes: CLUB_READ,
    permission: policy(["manage_club_settings"]), routes: [route(null, "GET", "auth", "/dev/personas")],
  }),
  "cai.persona.03.delete": definition({
    action_id: "cai.persona.03.delete", domain: "persona", source_action: "persona delete", scopes: CLUB_WRITE,
    permission: policy(["manage_club_settings"]), risk: "critical_write",
    routes: [route(null, "DELETE", "auth", "/dev/personas/{user_id}")],
  }),
  // Contract dev-personas-own-club v1 (Tom 2026-12-07): the persona founds its own test club and
  // acts there as founder. Its own action so 01.create keeps its risk class; confirmed because it
  // creates a club (codex round 2026-12-07, finding 9).
  "cai.persona.04.found_club": definition({
    action_id: "cai.persona.04.found_club", domain: "persona", source_action: "persona found-club", scopes: CLUB_WRITE,
    permission: policy(["manage_club_settings"]), risk: "critical_write",
    routes: [route(null, "POST", "auth", "/dev/personas")],
  }),
  // Contract dev-personas-kennwort v1 § 3: only the persona itself sets the password of its
  // sign-in form, with its own grant (self case like the profile actions). The input is the
  // bcrypt hash; the password itself never leaves the CLI when it is set.
  "cai.persona.05.password": definition({
    action_id: "cai.persona.05.password", domain: "persona", source_action: "persona password", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "reversible_write",
    routes: [route(null, "POST", "auth", "/dev/personas/{user_id}/password")],
  }),
  // Contract persona-grant-reissue v1 § 8 (Tom 2026-12-14, DEV only): revoke the persona's grant and
  // issue a new one for the same persona. Critical: the access of every other machine ends.
  "cai.persona.06.reissue": definition({
    action_id: "cai.persona.06.reissue", domain: "persona", source_action: "persona reissue", scopes: CLUB_WRITE,
    permission: policy(["manage_club_settings"]), risk: "critical_write",
    routes: [route(null, "POST", "auth", "/dev/personas/{user_id}/reissue")],
  }),
  // Contract dev-personas-kennwort v2 § E Nr. 1 (Tom 2026-12-20, DEV only): self actions like 05.
  // The persona sets its own birthdate (§ B.1), joins (§ C.2) or leaves (§ C.4) a club of its test
  // family. The target is target_club_id: the connector binds club_id to the OAuth club.
  "cai.persona.07.birthdate": definition({
    action_id: "cai.persona.07.birthdate", domain: "persona", source_action: "persona birthdate", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "reversible_write",
    routes: [route(null, "PUT", "auth", "/dev/personas/{user_id}/birthdate")],
  }),
  "cai.persona.08.club_join": definition({
    action_id: "cai.persona.08.club_join", domain: "persona", source_action: "persona join-club", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "reversible_write",
    routes: [route(null, "POST", "auth", "/dev/personas/{user_id}/clubs")],
  }),
  // § E Nr. 1 names the class destructive_write; the connector's class with preview and
  // confirmation is critical_write. The route's {club_id} is the input's target_club_id.
  "cai.persona.09.club_leave": definition({
    action_id: "cai.persona.09.club_leave", domain: "persona", source_action: "persona leave-club", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "DELETE", "auth", "/dev/personas/{user_id}/clubs/{club_id}")],
  }),
  // Header of the own public profile (task a9cc471d, Tom 2026-12-04: "header bild … sowie design
  // hintergrund etc per cli tool anbieten"). Always the signed-in person (context.subject_id): the
  // user-service and content-service accept only the own profile, so no club right is involved.
  "cai.profile.01.show": definition({
    action_id: "cai.profile.01.show", domain: "profile", source_action: "profile show", scopes: CLUB_READ,
    permission: policy([], "optional", true),
    routes: [route(null, "GET", "user", "/profile/me"), route(null, "GET", "content", "/avatars/user/{user_id}/header/download-url")],
  }),
  "cai.profile.02.design_update": definition({
    action_id: "cai.profile.02.design_update", domain: "profile", source_action: "profile design", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "reversible_write",
    routes: [route(null, "PUT", "user", "/profile/me/design")],
  }),
  // The image comes as a connector upload (--file) and is moved by a job, like cai.club.15.font_upload.
  "cai.profile.03.header_upload": definition({
    action_id: "cai.profile.03.header_upload", domain: "profile", source_action: "profile header-upload",
    scopes: [...CLUB_WRITE, "files.import", "files.write"],
    permission: { ...policy([], "optional", true), any_of: [...k12FilePermissionPolicy("file_write").any_of] },
    risk: "reversible_write", gate: "job",
    routes: [
      route(null, "POST", "content", "/avatars/user/{user_id}/header/presign-upload"),
      route(null, "POST", "content", "/avatars/header/{file_id}/finalize"),
    ],
  }),
  "cai.profile.04.header_remove": definition({
    action_id: "cai.profile.04.header_remove", domain: "profile", source_action: "profile header-remove", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "DELETE", "content", "/avatars/user/{user_id}/header")],
  }),
  // Follow requests (contract folgeanfragen v1, user-service #70): always the signed-in person
  // (the JWT subject), so no club right is involved. Asking and accepting can be undone
  // (withdraw, remove follower); unfollowing, rejecting and removing a follower delete the
  // follow, so they show a preview and need a confirmation.
  "cai.follow.01.request": definition({
    action_id: "cai.follow.01.request", domain: "follow", source_action: "follow request", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "reversible_write",
    routes: [route(null, "POST", "user", "/follows/{user_id}")],
  }),
  "cai.follow.02.unfollow": definition({
    action_id: "cai.follow.02.unfollow", domain: "follow", source_action: "follow unfollow", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "DELETE", "user", "/follows/{user_id}")],
  }),
  "cai.follow.03.status": definition({
    action_id: "cai.follow.03.status", domain: "follow", source_action: "follow status", scopes: CLUB_READ,
    permission: policy([], "optional", true), routes: [route(null, "GET", "user", "/follows/{user_id}/status")],
  }),
  "cai.follow.04.requests": definition({
    action_id: "cai.follow.04.requests", domain: "follow", source_action: "follow requests", scopes: CLUB_READ,
    permission: policy([], "optional", true), routes: [route(null, "GET", "user", "/follows/me/requests")],
  }),
  "cai.follow.05.requests_sent": definition({
    action_id: "cai.follow.05.requests_sent", domain: "follow", source_action: "follow requests-sent", scopes: CLUB_READ,
    permission: policy([], "optional", true), routes: [route(null, "GET", "user", "/follows/me/requests/sent")],
  }),
  "cai.follow.06.accept": definition({
    action_id: "cai.follow.06.accept", domain: "follow", source_action: "follow accept", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "reversible_write",
    routes: [route(null, "POST", "user", "/follows/me/requests/{follower_id}/accept")],
  }),
  "cai.follow.07.reject": definition({
    action_id: "cai.follow.07.reject", domain: "follow", source_action: "follow reject", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "POST", "user", "/follows/me/requests/{follower_id}/reject")],
  }),
  "cai.follow.08.follower_remove": definition({
    action_id: "cai.follow.08.follower_remove", domain: "follow", source_action: "follow follower-remove", scopes: CLUB_WRITE,
    permission: policy([], "optional", true), risk: "critical_write",
    routes: [route(null, "DELETE", "user", "/follows/me/followers/{follower_id}")],
  }),
  "cai.follow.09.followers": definition({
    action_id: "cai.follow.09.followers", domain: "follow", source_action: "follow followers", scopes: CLUB_READ,
    permission: policy([], "optional", true), routes: [route(null, "GET", "user", "/follows/{user_id}/followers")],
  }),
  "cai.follow.10.following": definition({
    action_id: "cai.follow.10.following", domain: "follow", source_action: "follow following", scopes: CLUB_READ,
    permission: policy([], "optional", true), routes: [route(null, "GET", "user", "/follows/{user_id}/following")],
  }),
  // Own inbox as the web app reads it (notify-service /notifications/inbox): every entry of the
  // signed-in person, also those without a club (follow requests, contract notify-ohne-verein v1).
  "cai.notification.01.inbox": definition({
    action_id: "cai.notification.01.inbox", domain: "notification", source_action: "notification inbox", scopes: CLUB_READ,
    permission: policy([], "optional", true), routes: [route(null, "GET", "notify", "/notifications/inbox")],
  }),
});

export function validateK7Definitions(): void {
  const keys = Object.keys(K7_ACTION_DEFINITIONS);
  if (keys.length !== K7_ACTION_IDS.length
    || K7_ACTION_IDS.some((id) => !Object.hasOwn(K7_ACTION_DEFINITIONS, id))) {
    throw new Error("Die K7-Aktionsdefinitionen bilden das Aktions-Inventar nicht vollständig ab.");
  }
  for (const definition of Object.values(K7_ACTION_DEFINITIONS)) {
    if (definition.publication_state === "blocked" && !definition.blocker) {
      throw new Error(`${definition.action_id}: Blockierter Adapter benötigt einen Blocker.`);
    }
    if (definition.risk_class === "critical_write" && definition.confirmation !== "required") {
      throw new Error(`${definition.action_id}: Kritischer Write benötigt Bestätigung.`);
    }
    if (definition.risk_class !== "read" && definition.execution_gate === "inline") {
      throw new Error(`${definition.action_id}: Write darf nicht direkt ausgeführt werden.`);
    }
    if (definition.backend_routes.length === 0) {
      throw new Error(`${definition.action_id}: Backend-Routen fehlen.`);
    }
  }
}
