import type { ComvenioHttpMethod } from "@comvenio/comvenio-client";
import type { OAuthScope } from "@comvenio/connector-contracts";
import { managed, managedSeries, managedCompetition } from "./management.ts";
import { ceremonyRoutes } from "./ceremony.ts";
import type { ActionRisk, PermissionPolicy } from "@comvenio/tool-catalog";

import {
  K9_ACTION_IDS,
  type K9ActionDefinition,
  type K9ActionId,
  type K9BackendRoute,
  type K9Domain,
  type K9ExecutionGate,
  type K9OperationDefinition,
} from "./types.ts";

type PermissionProfile = "player" | "meeting_view" | "meeting_manage" | "agenda_add" | "agenda_manage" | "notes_add" | "vote" | "validate" | "tournament_view" | "tournament_schedule" | "tournament_manage" | "tournament_participants" | "tournament_results" | "tournament_review" | "guest_club";

const permissions: Record<PermissionProfile, string[]> = {
  // A player acts with their own account and needs no club permission; the tournament-service
  // decides (registered and confirmed player of this game, or club rights).
  player: [],
  // Reading needs no club permission: can_view is granted per protocol, not per club, so a club
  // right would hide every meeting from people who only hold protocol rights. The meeting service
  // checks can_view (or participation) on each read route and filters every list.
  meeting_view: [],
  meeting_manage: ["meeting_manage", "can_manage_protocol", "manage_meetings"],
  agenda_add: ["meeting_manage", "can_add_agenda_items", "can_manage_agenda_items", "manage_meetings"],
  agenda_manage: ["meeting_manage", "can_manage_agenda_items", "can_manage_protocol", "manage_meetings"],
  notes_add: ["meeting_manage", "can_add_notes", "can_manage_protocol", "manage_meetings"],
  vote: ["meeting_manage", "can_vote", "can_manage_protocol", "manage_meetings"],
  // can_validate is gone (contract meeting-validate-right v1, section 3): approval roles only.
  validate: ["meeting_manage", "can_manage_protocol", "manage_meetings"],
  tournament_view: ["tournament_view", "view_tournaments", "manage_tournaments"],
  tournament_schedule: ["tournament_view", "view_tournaments", "manage_tournaments", "manage_tournament_results"],
  tournament_manage: ["tournament_manage", "manage_tournaments"],
  tournament_participants: ["tournament_manage", "manage_tournament_participants", "register_tournament_participant", "manage_tournaments"],
  tournament_results: ["tournament_manage", "manage_tournament_results", "manage_tournaments"],
  // turnier-vereine v1 § 10 no. 1: inviting, reviewing and reading rosters. Not register_tournament_participant,
  // which every member has.
  tournament_review: ["tournament_manage", "manage_tournaments", "manage_tournament_participants"],
  // turnier-vereine v1 § 4: a trainer may report a team without any club right, so no club right is named here;
  // the member- and the tournament-service decide per team and season.
  guest_club: [],
};

function policy(profile: PermissionProfile): PermissionPolicy {
  return {
    all_of: [],
    any_of: [...permissions[profile]],
    owner_or_self_allowed: profile === "player" || profile === "guest_club" || profile === "meeting_view",
    department_scope: "optional",
    backend_audit_refs: [`k9:${profile}`],
  };
}

function route(method: ComvenioHttpMethod, service: K9BackendRoute["service"], path: string, purpose?: K9BackendRoute["purpose"]): K9BackendRoute {
  return { method, service, normalized_path_template: path, purpose: purpose ?? (method === "GET" ? "read" : "mutation") };
}

interface OpInput {
  name: string;
  domain: K9Domain;
  method?: ComvenioHttpMethod;
  path?: string;
  routes?: K9BackendRoute[];
  permission: PermissionProfile;
  risk?: ActionRisk;
  gate?: K9ExecutionGate;
  scopes?: OAuthScope[];
  effect?: K9OperationDefinition["external_effect"];
}

function op(input: OpInput): K9OperationDefinition {
  const risk = input.risk ?? (input.method === "GET" ? "read" : "reversible_write");
  return {
    operation: input.name,
    required_scopes: input.scopes ?? [input.domain === "meeting" ? (risk === "read" ? "meeting.read" : "meeting.write") : (risk === "read" ? "event.read" : "event.write")],
    permission_policy: policy(input.permission),
    risk_class: risk,
    execution_gate: input.gate ?? (risk === "read" ? "inline" : risk === "critical_write" ? "agenda_confirmation" : "write_safety"),
    backend_routes: input.routes ?? [route(input.method!, input.domain, input.path!)],
    external_effect: input.effect ?? (risk === "read" ? "none" : "comvenio_private"),
  };
}

const meetingRead = (name: string, path: string, permission: PermissionProfile = "meeting_view") => op({ name, domain: "meeting", method: "GET", path, permission });
const meetingWrite = (name: string, method: ComvenioHttpMethod, path: string, permission: PermissionProfile = "meeting_manage", critical = false) => op({ name, domain: "meeting", method, path, permission, ...(critical ? { risk: "critical_write" as const } : {}) });
// Writes that name a decision read it first: it must belong to the club of the sign-in (demo-data gap 4).
const decisionChecked = (operation: K9OperationDefinition): K9OperationDefinition => ({
  ...operation, backend_routes: [route("GET", "meeting", "/decisions/{decision_id}/agenda-item", "preflight"), ...operation.backend_routes],
});
const withPresets = (operation: K9OperationDefinition): K9OperationDefinition => ({
  ...operation, backend_routes: [route("GET", "tournament", "/v2/presets", "preflight"), ...operation.backend_routes],
});
// The preview names the clubs that may hear of a cancellation, a deletion or a move (turnier-vereine v1.1 § 12).
const namesClubs = (operation: K9OperationDefinition): K9OperationDefinition => ({
  ...operation, backend_routes: [...operation.backend_routes, route("GET", "tournament", "/v2/tournaments/{tournament_id}/clubs", "preflight")],
});
// And the line of the series a tournament moves to (turnier-hub-oberflaeche v2 § 3.2).
const namesLine = (operation: K9OperationDefinition): K9OperationDefinition => ({
  ...operation, backend_routes: [...operation.backend_routes, route("GET", "tournament", "/v2/series/{series_id}/tracks", "preflight")],
});
const tournamentRead = (name: string, path: string, permission: PermissionProfile = "tournament_view") => op({ name, domain: "tournament", method: "GET", path, permission });
const playerRead = (name: string, path: string) => op({ name, domain: "tournament", method: "GET", path, permission: "player" });
const playerWrite = (name: string, method: ComvenioHttpMethod, path: string, critical = false) => op({ name, domain: "tournament", method, path, permission: "player", ...(critical ? { risk: "critical_write" as const } : {}) });
const tournamentWrite = (name: string, method: ComvenioHttpMethod, path: string, permission: PermissionProfile = "tournament_manage", critical = false) => op({ name, domain: "tournament", method, path, permission, ...(critical ? { risk: "critical_write" as const } : {}) });

const catalogCheck = route("GET", "tournament", "/v2/presets", "preflight");
function gatedRead(name: string, path: string, permission: PermissionProfile = "tournament_manage") {
  return op({ name, domain: "tournament", permission, risk: "read",
    routes: [route("GET", "tournament", path), catalogCheck] });
}
function personalWrite(name: string, path: string) {
  const select = name === "register" || name === "accept";
  return op({ name, domain: "tournament", permission: "player", risk: "critical_write",
    routes: [
      route("POST", "tournament", path),
      ...(select ? [catalogCheck, route("POST", "tournament", "/v2/tournaments/{tournament_id}/register/options", "preflight")]
        : [route("GET", "tournament", "/v2/tournaments/{tournament_id}/register", "preflight")]),
    ],
  });
}
function managementWrite(name: string, method: ComvenioHttpMethod, path: string, publicChange = false, legacy = false) {
  const read = path.startsWith(managedSeries) ? "/v2/series/{series_id}"
    : path.endsWith("/guest-cases") ? "/v2/tournaments/{tournament_id}/guest-cases"
    : path === managed || path === managedCompetition ? "/v2/tournaments/{tournament_id}"
    : "/v2/tournaments/{tournament_id}/registrations";
  return op({ name, domain: "tournament", permission: "tournament_manage", risk: "critical_write",
    effect: publicChange ? "comvenio_public" : "comvenio_private",
    routes: [
      ...(legacy ? [route(method, "tournament", path.replace("/management/", "/"))] : []),
      route(method, "tournament", path),
      catalogCheck,
      route("GET", "tournament", read, "preflight"),
      ...(name === "add" ? [route("GET", "tournament", "/v2/tournaments/{tournament_id}", "preflight")] : []),
    ],
  });
}

// Clubs and teams in a tournament (turnier-vereine v1): every write is previewed and confirmed. The preview reads what
// the summary names: the club it goes to and what becomes public.
const clubSettings = "/v2/tournaments/{tournament_id}/clubs/settings";
const clubCall = "/v2/tournaments/{tournament_id}/clubs/call";
const clubList = "/v2/tournaments/{tournament_id}/clubs";
const clubTeam = "/v2/club-teams/{team_id}";
const guestPage = "/v2/tournaments/{tournament_id}/guest";
const areaCheck = route("GET", "tournament", "/v2/clubs/{club_id}/tournament-invitations", "preflight");
function clubRead(name: string, path: string, permission: PermissionProfile, more: { routes?: K9BackendRoute[]; scopes?: OAuthScope[] } = {}) {
  return op({ name, domain: "tournament", permission, risk: "read", ...(more.scopes ? { scopes: more.scopes } : {}),
    routes: [...(path ? [route("GET", "tournament", path)] : []), ...(more.routes ?? []), areaCheck] });
}
function clubWrite(name: string, method: ComvenioHttpMethod, path: string, permission: PermissionProfile, reads: K9BackendRoute[], publicChange = false) {
  return op({ name, domain: "tournament", permission, risk: "critical_write",
    effect: publicChange ? "comvenio_public" : "comvenio_private",
    routes: [route(method, "tournament", path), ...reads, areaCheck] });
}
const before = (path: string, method: ComvenioHttpMethod = "GET", service: K9BackendRoute["service"] = "tournament") => route(method, service, path, "preflight");

// The tournament hub (turnier-hub-oberflaeche v2 § 3.11, v6 § 4.2): every write is previewed and confirmed. No route
// reads a single line, year or area, so the preview reads the list it stands in.
const seriesTracks = "/v2/series/{series_id}/tracks", seriesHistory = "/v2/series/{series_id}/history";
const editionPath = "/v2/tournaments/{tournament_id}", editionPlaces = editionPath + "/places";
function hubWrite(name: string, method: ComvenioHttpMethod, path: string, reads: K9BackendRoute[], more: { permission?: PermissionProfile; public?: boolean; scopes?: OAuthScope[] } = {}) {
  return op({ name, domain: "tournament", permission: more.permission ?? "tournament_manage", risk: "critical_write", ...(more.scopes ? { scopes: more.scopes } : {}),
    effect: more.public ? "comvenio_public" : "comvenio_private", routes: [route(method, "tournament", path), ...reads] });
}
const viewed = "/v2/view/tournaments/{tournament_id}";
const seriesReads = [before("/v2/series/{series_id}"), before(seriesTracks)];
const placeReads = [before(editionPath), before(editionPlaces)];

function action(action_id: K9ActionId, domain: K9Domain, source_action: string, operations: K9OperationDefinition[]): K9ActionDefinition {
  return {
    action_id,
    domain,
    source_action,
    source_path: domain === "meeting" ? "src/commands/meeting.ts" : action_id.startsWith("cai.turnier.") ? "src/commands/turnier.ts" : "src/commands/tournament.ts",
    operations: Object.freeze(Object.fromEntries(operations.map((operation) => [operation.operation, operation]))),
    publication_state: "implemented",
    blocker: null,
  };
}

export const K9_ACTION_DEFINITIONS: Readonly<Record<K9ActionId, K9ActionDefinition>> = Object.freeze({
  "cai.meeting.01.series_list_show_create_update_delete": action("cai.meeting.01.series_list_show_create_update_delete", "meeting", "series list|show|create|update|delete", [
    meetingRead("list", "/meetings/by_club/{club_id}"), meetingRead("show", "/meetings/{series_id}"),
    meetingWrite("create", "POST", "/meetings/"), meetingWrite("update", "PATCH", "/meetings/{series_id}"), meetingWrite("delete", "DELETE", "/meetings/{series_id}", "meeting_manage", true),
  ]),
  "cai.meeting.02.protocol_list_show_create_update_delete_advance_revert_updates_validat": action("cai.meeting.02.protocol_list_show_create_update_delete_advance_revert_updates_validat", "meeting", "protocol list|show|create|update|delete|advance|revert|updates|validation|publish", [
    meetingRead("list", "/protocols/?club_id={club_id}"), meetingRead("show", "/protocols/{protocol_id}/view"), meetingWrite("create", "POST", "/protocols/"),
    meetingWrite("update", "PATCH", "/protocols/{protocol_id}"), meetingWrite("delete", "DELETE", "/protocols/{protocol_id}", "meeting_manage", true),
    meetingWrite("advance", "POST", "/protocol-management/{protocol_id}/advance-phase", "meeting_manage", true), meetingWrite("revert", "POST", "/protocol-management/{protocol_id}/revert-phase", "meeting_manage", true),
    meetingRead("updates", "/protocol-management/{protocol_id}/updates"), meetingRead("validation", "/protocol-validation/protocols/{protocol_id}/validation-status"),
    meetingWrite("publish", "POST", "/protocol-validation/protocols/{protocol_id}/publish", "meeting_manage", true),
  ]),
  "cai.meeting.03.agenda_list_show_create_update_delete_reorder_start_complete_skip_appr": action("cai.meeting.03.agenda_list_show_create_update_delete_reorder_start_complete_skip_appr", "meeting", "agenda list|show|create|update|delete|reorder|start|complete|skip|approve|next", [
    meetingRead("list", "/agenda-items/protocol/{protocol_id}"), meetingRead("show", "/agenda-items/{agenda_item_id}"),
    meetingWrite("create", "POST", "/agenda-items/protocol/{protocol_id}", "agenda_add", true), meetingWrite("update", "PATCH", "/agenda-items/{agenda_item_id}", "agenda_manage", true),
    meetingWrite("delete", "DELETE", "/agenda-items/{agenda_item_id}", "agenda_manage", true), meetingWrite("reorder", "POST", "/agenda-management/protocol/{protocol_id}/reorder", "agenda_manage", true),
    meetingWrite("start", "POST", "/agenda-management/{agenda_item_id}/start", "agenda_manage", true), meetingWrite("complete", "POST", "/agenda-management/{agenda_item_id}/complete", "agenda_manage", true),
    meetingWrite("skip", "POST", "/agenda-management/{agenda_item_id}/skip", "agenda_manage", true), meetingWrite("approve", "POST", "/agenda-management/{agenda_item_id}/approve", "validate", true),
    meetingWrite("next", "POST", "/agenda-management/protocol/{protocol_id}/next", "agenda_manage", true),
  ]),
  "cai.meeting.04.note_list_list_protocol_create_update_delete": action("cai.meeting.04.note_list_list_protocol_create_update_delete", "meeting", "note list|list-protocol|create|update|delete", [
    meetingRead("list", "/agenda-notes/agenda-item/{agenda_item_id}"), meetingRead("list_protocol", "/agenda-notes/protocol/{protocol_id}"),
    meetingWrite("create", "POST", "/agenda-notes/", "notes_add"), meetingWrite("update", "PATCH", "/agenda-notes/{note_id}", "notes_add"), meetingWrite("delete", "DELETE", "/agenda-notes/{note_id}", "notes_add", true),
  ]),
  "cai.meeting.05.participant_list_add_update_remove_validate_unvalidate": action("cai.meeting.05.participant_list_add_update_remove_validate_unvalidate", "meeting", "participant list|add|update|remove|validate|unvalidate", [
    meetingRead("list", "/participants/{protocol_id}"), meetingWrite("add", "POST", "/participants/{protocol_id}"), meetingWrite("update", "PATCH", "/participants/{participant_id}"),
    meetingWrite("remove", "DELETE", "/participants/{participant_id}", "meeting_manage", true), meetingWrite("validate", "POST", "/protocol-validation/participants/{participant_id}/validate", "validate"), meetingWrite("unvalidate", "DELETE", "/protocol-validation/participants/{participant_id}/validate", "validate", true),
  ]),
  "cai.meeting.06.decision_create_agenda_update_cancel_option_add_options_add_promote": action("cai.meeting.06.decision_create_agenda_update_cancel_option_add_options_add_promote", "meeting", "decision create|agenda|update|cancel|option-add|options-add|promote", [
    meetingWrite("create", "POST", "/decisions/agenda-item/{agenda_item_id}", "meeting_manage", true), meetingRead("agenda", "/decisions/{decision_id}/agenda-item"),
    meetingWrite("update", "PATCH", "/decisions/{decision_id}", "meeting_manage", true), meetingWrite("cancel", "POST", "/decisions/{decision_id}/cancel", "meeting_manage", true),
    decisionChecked(meetingWrite("option_add", "POST", "/decisions/{decision_id}/options", "meeting_manage", true)), decisionChecked(meetingWrite("options_add", "POST", "/decisions/{decision_id}/options/batch", "meeting_manage", true)),
    meetingWrite("promote", "POST", "/decisions/{decision_id}/promote-to-resolution", "meeting_manage", true),
  ]),
  "cai.meeting.07.voting_open_close_results_eligible_tally": action("cai.meeting.07.voting_open_close_results_eligible_tally", "meeting", "voting open|close|results|eligible|tally", [
    meetingWrite("open", "POST", "/votes/{decision_id}/open", "meeting_manage", true), meetingWrite("close", "POST", "/votes/{decision_id}/close", "meeting_manage", true),
    meetingRead("results", "/votes/{decision_id}/results"), meetingRead("eligible", "/votes/{decision_id}/eligible-voters"), meetingWrite("tally", "POST", "/votes/{decision_id}/offline-tally/{option_id}", "meeting_manage", true),
  ]),
  "cai.meeting.08.vote_cast_cast_bulk_proxy_proxy_bulk_option_retract_retract": action("cai.meeting.08.vote_cast_cast_bulk_proxy_proxy_bulk_option_retract_retract", "meeting", "vote cast|cast-bulk|proxy|proxy-bulk|option-retract|retract", [
    decisionChecked(meetingWrite("cast", "POST", "/votes/{decision_id}/cast", "vote", true)), decisionChecked(meetingWrite("cast_bulk", "POST", "/votes/{decision_id}/cast/bulk", "vote", true)),
    decisionChecked(meetingWrite("proxy", "POST", "/votes/{decision_id}/proxy", "vote", true)), decisionChecked(meetingWrite("proxy_bulk", "POST", "/votes/{decision_id}/proxy/bulk", "vote", true)),
    meetingWrite("option_retract", "DELETE", "/votes/{decision_id}/option/{option_id}", "vote", true), meetingWrite("retract", "DELETE", "/votes/{decision_id}", "vote", true),
  ]),
  "cai.meeting.09.resolution_list_list_protocol_show_history_create_update_approve_decli": action("cai.meeting.09.resolution_list_list_protocol_show_history_create_update_approve_decli", "meeting", "resolution list|list-protocol|show|history|create|update|approve|decline|delete", [
    meetingRead("list", "/resolutions/?club_id={club_id}"), meetingRead("list_protocol", "/resolutions/protocol/{protocol_id}"), meetingRead("show", "/resolutions/{resolution_id}"), meetingRead("history", "/resolutions/{resolution_id}/history"),
    meetingWrite("create", "POST", "/resolutions/", "meeting_manage", true), meetingWrite("update", "PATCH", "/resolutions/{resolution_id}", "meeting_manage", true),
    meetingWrite("approve", "POST", "/resolutions/{resolution_id}/approve", "validate", true), meetingWrite("decline", "POST", "/resolutions/{resolution_id}/decline", "validate", true), meetingWrite("delete", "DELETE", "/resolutions/{resolution_id}", "meeting_manage", true),
  ]),
  "cai.meeting.10.entry_list_show_show_agenda_create_update_delete": action("cai.meeting.10.entry_list_show_show_agenda_create_update_delete", "meeting", "entry list|show|show-agenda|create|update|delete", [
    meetingRead("list", "/protocol-entries/protocol/{protocol_id}"), meetingRead("show", "/protocol-entries/{entry_id}"), meetingRead("show_agenda", "/protocol-entries/agenda-item/{agenda_item_id}"),
    meetingWrite("create", "POST", "/protocol-entries/{agenda_item_id}"), meetingWrite("update", "PUT", "/protocol-entries/{entry_id}"), meetingWrite("delete", "DELETE", "/protocol-entries/{entry_id}", "meeting_manage", true),
  ]),
  "cai.meeting.11.attachment_list_add_remove": action("cai.meeting.11.attachment_list_add_remove", "meeting", "attachment list|add|remove", [
    meetingRead("list", "/protocol-entries/{entry_id}/attachments"),
    op({ name: "add", domain: "meeting", method: "POST", path: "/protocol-entries/{entry_id}/attachments", permission: "meeting_manage", scopes: ["meeting.write", "files.write"], gate: "job", risk: "critical_write" }),
    meetingWrite("remove", "DELETE", "/protocol-entries/attachments/{attachment_id}", "meeting_manage", true),
  ]),

  "cai.tournament.01.series_list": action("cai.tournament.01.series_list", "tournament", "series-list", [tournamentRead("list", "/tournament-series/?club_id={club_id}")]),
  "cai.tournament.02.series_show": action("cai.tournament.02.series_show", "tournament", "series-show", [tournamentRead("show", "/tournament-series/{series_id}")]),
  "cai.tournament.03.series_create": action("cai.tournament.03.series_create", "tournament", "series-create", [tournamentWrite("create", "POST", "/tournament-series/")]),
  "cai.tournament.04.series_update": action("cai.tournament.04.series_update", "tournament", "series-update", [tournamentWrite("update", "PATCH", "/tournament-series/{series_id}")]),
  "cai.tournament.05.series_delete": action("cai.tournament.05.series_delete", "tournament", "series-delete", [tournamentWrite("delete", "DELETE", "/tournament-series/{series_id}", "tournament_manage", true)]),
  "cai.tournament.06.execution_create": action("cai.tournament.06.execution_create", "tournament", "execution-create", [tournamentWrite("create", "POST", "/tournament-series/{series_id}/executions")]),
  "cai.tournament.07.execution_link": action("cai.tournament.07.execution_link", "tournament", "execution-link", [tournamentWrite("link", "PATCH", "/tournaments/{tournament_id}")]),
  "cai.tournament.08.list": action("cai.tournament.08.list", "tournament", "list", [tournamentRead("list", "/tournaments/?club_id={club_id}")]),
  "cai.tournament.09.show": action("cai.tournament.09.show", "tournament", "show", [tournamentRead("show", "/tournaments/{tournament_id}")]),
  "cai.tournament.10.update": action("cai.tournament.10.update", "tournament", "update", [tournamentWrite("update", "PATCH", "/tournaments/{tournament_id}")]),
  "cai.tournament.11.delete": action("cai.tournament.11.delete", "tournament", "delete", [tournamentWrite("delete", "DELETE", "/tournaments/{tournament_id}", "tournament_manage", true)]),
  "cai.tournament.12.status": action("cai.tournament.12.status", "tournament", "status", [tournamentWrite("set", "PATCH", "/tournaments/{tournament_id}", "tournament_manage", true)]),
  "cai.tournament.13.participants": action("cai.tournament.13.participants", "tournament", "participants", [tournamentRead("list", "/tournaments/{tournament_id}/participants")]),
  "cai.tournament.14.mannschaft": action("cai.tournament.14.mannschaft", "tournament", "mannschaft", [op({ name: "create", domain: "tournament", permission: "tournament_participants", risk: "reversible_write", routes: [route("POST", "tournament", "/tournaments/{tournament_id}/participants"), route("POST", "tournament", "/tournaments/{tournament_id}/participants/{participant_id}/members")] })]),
  "cai.tournament.15.participant": action("cai.tournament.15.participant", "tournament", "participant", [tournamentWrite("create", "POST", "/tournaments/{tournament_id}/participants", "tournament_participants")]),
  "cai.tournament.16.participant_withdraw": action("cai.tournament.16.participant_withdraw", "tournament", "participant-withdraw", [tournamentWrite("withdraw", "PATCH", "/tournaments/{tournament_id}/participants/{participant_id}", "tournament_participants", true)]),
  "cai.tournament.17.participant_reinstate": action("cai.tournament.17.participant_reinstate", "tournament", "participant-reinstate", [tournamentWrite("reinstate", "PATCH", "/tournaments/{tournament_id}/participants/{participant_id}", "tournament_participants")]),
  "cai.tournament.18.participant_remove": action("cai.tournament.18.participant_remove", "tournament", "participant-remove", [tournamentWrite("remove", "DELETE", "/tournaments/{tournament_id}/participants/{participant_id}", "tournament_participants", true)]),
  "cai.tournament.19.start": action("cai.tournament.19.start", "tournament", "start", [tournamentWrite("start", "POST", "/tournaments/{tournament_id}/start", "tournament_manage", true)]),
  "cai.tournament.20.matches": action("cai.tournament.20.matches", "tournament", "matches", [op({ name: "list", domain: "tournament", permission: "tournament_view", risk: "read", routes: [route("GET", "tournament", "/tournaments/{tournament_id}/matches"), route("GET", "tournament", "/tournaments/{tournament_id}/participants")] })]),
  "cai.tournament.21.matches_clear": action("cai.tournament.21.matches_clear", "tournament", "matches-clear", [tournamentWrite("clear", "POST", "/tournaments/{tournament_id}/matches/clear", "tournament_manage", true)]),
  "cai.tournament.22.reset": action("cai.tournament.22.reset", "tournament", "reset", [tournamentWrite("reset", "POST", "/tournaments/{tournament_id}/reset", "tournament_manage", true)]),
  "cai.tournament.23.redraw": action("cai.tournament.23.redraw", "tournament", "redraw", [op({ name: "redraw", domain: "tournament", permission: "tournament_manage", risk: "critical_write", gate: "job", routes: [route("POST", "tournament", "/tournaments/{tournament_id}/reset"), route("POST", "tournament", "/tournaments/{tournament_id}/matches/clear"), route("POST", "tournament", "/tournaments/{tournament_id}/draw-sessions"), route("POST", "tournament", "/draw-sessions/{draw_session_id}/confirm")] })]),
  "cai.tournament.24.standings": action("cai.tournament.24.standings", "tournament", "standings", [tournamentRead("show", "/tournaments/{tournament_id}/standings")]),
  "cai.tournament.25.preview": action("cai.tournament.25.preview", "tournament", "preview", [op({ name: "export", domain: "tournament", permission: "tournament_view", risk: "critical_write", gate: "job", scopes: ["event.read", "files.export"], routes: [route("GET", "tournament", "/tournaments/{tournament_id}", "preflight"), route("GET", "tournament", "/tournaments/{tournament_id}/participants", "preflight"), route("GET", "tournament", "/tournaments/{tournament_id}/matches", "preflight"), route("GET", "tournament", "/tournaments/{tournament_id}/standings", "preflight")] })]),
  "cai.tournament.26.draw": action("cai.tournament.26.draw", "tournament", "draw", [tournamentWrite("create", "POST", "/tournaments/{tournament_id}/draw-sessions")]),
  "cai.tournament.27.draw_confirm": action("cai.tournament.27.draw_confirm", "tournament", "draw-confirm", [op({ name: "confirm", domain: "tournament", permission: "tournament_manage", risk: "critical_write", routes: [route("GET", "tournament", "/tournaments/{tournament_id}/draw-sessions/current", "preflight"), route("POST", "tournament", "/draw-sessions/{draw_session_id}/confirm")] })]),
  "cai.tournament.28.schedule_generate": action("cai.tournament.28.schedule_generate", "tournament", "schedule-generate", [op({ name: "generate", domain: "tournament", permission: "tournament_manage", risk: "critical_write", gate: "job", routes: [route("POST", "tournament", "/tournaments/{tournament_id}/schedule/generate")] })]),
  "cai.tournament.29.match_schedule": action("cai.tournament.29.match_schedule", "tournament", "match-schedule", [op({ name: "set", domain: "tournament", permission: "tournament_manage", risk: "reversible_write", routes: [route("PATCH", "tournament", "/matches/{match_id}"), route("PATCH", "tournament", "/matches/{match_id}/schedule")] })]),
  "cai.tournament.30.match_delete": action("cai.tournament.30.match_delete", "tournament", "match-delete", [tournamentWrite("delete", "DELETE", "/matches/{match_id}", "tournament_manage", true)]),
  "cai.tournament.31.match_result": action("cai.tournament.31.match_result", "tournament", "match-result", [tournamentWrite("set", "POST", "/matches/{match_id}/result", "tournament_results")]),
  "cai.tournament.32.deadline": action("cai.tournament.32.deadline", "tournament", "deadline", [
    op({ name: "show", domain: "tournament", permission: "tournament_view", risk: "read", routes: [route("GET", "tournament", "/tournaments/{tournament_id}"), route("GET", "tournament", "/tournaments/{tournament_id}/matches")] }), tournamentWrite("set_deadline", "PATCH", "/tournaments/{tournament_id}/matches/deadline", "tournament_manage"),
    op({ name: "set_policy", domain: "tournament", permission: "tournament_manage", risk: "reversible_write", routes: [route("GET", "tournament", "/tournaments/{tournament_id}", "preflight"), route("PATCH", "tournament", "/tournaments/{tournament_id}")] }),
  ]),

  // Turnier-Kern v2: every route below lives under /v2 of the tournament-service.
  "cai.turnier.01.presets": action("cai.turnier.01.presets", "tournament", "turnier presets", [tournamentRead("list", "/v2/presets")]),
  "cai.turnier.02.series": action("cai.turnier.02.series", "tournament", "turnier series list|show|create|update|delete|archive|restore|history_list|history_add|history_update|history_delete", [
    gatedRead("list", "/v2/series?club_id={club_id}", "tournament_view"), tournamentRead("show", "/v2/series/{series_id}"), tournamentWrite("create", "POST", "/v2/series"),
    // View settings of a series (turnier-ansicht v1, 1.1): visibility, name periods, look, short name.
    tournamentWrite("update", "PATCH", "/v2/series/{series_id}"),
    managementWrite("delete", "DELETE", managedSeries, true),
    managementWrite("archive", "POST", managedSeries + "/archive", true),
    managementWrite("restore", "POST", managedSeries + "/restore", true),
    // The years before Comvenio (turnier-hub-oberflaeche v2 § 3.5): only the management reads them, never the public view.
    tournamentRead("history_list", seriesHistory, "tournament_manage"),
    hubWrite("history_add", "POST", seriesHistory, seriesReads),
    hubWrite("history_update", "PATCH", "/v2/history/{history_id}", [...seriesReads, before(seriesHistory)]),
    hubWrite("history_delete", "DELETE", "/v2/history/{history_id}", [before("/v2/series/{series_id}"), before(seriesHistory)]),
  ]),
  "cai.turnier.03.tournament": action("cai.turnier.03.tournament", "tournament", "turnier tournament list|show|ceremony_control|create|update|delete|anonymize", [
    tournamentRead("list", "/v2/tournaments?club_id={club_id}"), tournamentRead("show", "/v2/tournaments/{tournament_id}"),
    playerRead("ceremony_control", "/v2/tournaments/{tournament_id}/ceremony/control"),
    withPresets(tournamentWrite("create", "POST", "/v2/tournaments")), namesLine(namesClubs(managementWrite("update", "PATCH", managed, true, true))),
    namesClubs(tournamentWrite("delete", "DELETE", "/v2/tournaments/{tournament_id}", "tournament_manage", true)),
    // Irreversible (turnier-ansicht v1, 7.3): names and person links of a finished tournament removed.
    tournamentWrite("anonymize", "POST", "/v2/tournaments/{tournament_id}/anonymize", "tournament_manage", true),
  ]),
  "cai.turnier.04.entries": action("cai.turnier.04.entries", "tournament", "turnier entries add|update|withdraw|reinstate", [
    managementWrite("add", "POST", managed + "/entries", true, true),
    ...["update", "withdraw", "reinstate"].map(name => managementWrite(name, "PATCH", managed + "/entries/{entry_id}", true, true)),
  ]),
  "cai.turnier.05.control": action("cai.turnier.05.control", "tournament", "turnier control readiness|draw_preview|open|draft|start|next_round|finish|cancel|reset|ceremony_start|ceremony_display|ceremony_show_all|reveal_step|reveal", [
    gatedRead("readiness", "/v2/tournaments/{tournament_id}/readiness"),
    gatedRead("draw_preview", "/v2/tournaments/{tournament_id}/draw-preview"),
    tournamentWrite("open", "POST", "/v2/tournaments/{tournament_id}/open"), tournamentWrite("draft", "POST", "/v2/tournaments/{tournament_id}/draft"),
    tournamentWrite("start", "POST", "/v2/tournaments/{tournament_id}/start"), tournamentWrite("next_round", "POST", "/v2/tournaments/{tournament_id}/next-round"),
    tournamentWrite("finish", "POST", "/v2/tournaments/{tournament_id}/finish", "tournament_manage", true),
    namesClubs(tournamentWrite("cancel", "POST", "/v2/tournaments/{tournament_id}/cancel", "tournament_manage", true)),
    tournamentWrite("reset", "POST", "/v2/tournaments/{tournament_id}/reset", "tournament_manage", true),
    ...Object.entries(ceremonyRoutes).map(([name, path]) => op({
      name, domain: "tournament", permission: "tournament_manage", risk: "critical_write", effect: "comvenio_public",
      routes: [
        route("GET", "tournament", "/v2/tournaments/{tournament_id}", "preflight"),
        route("GET", "tournament", "/v2/presets", "preflight"),
        route("GET", "tournament", "/v2/view/tournaments/{tournament_id}", "preflight"),
        route("POST", "tournament", `/v2/tournaments/{tournament_id}/${path}`),
      ],
    })),
  ]),
  "cai.turnier.06.pairings": action("cai.turnier.06.pairings", "tournament", "turnier pairings", [tournamentWrite("set", "POST", "/v2/tournaments/{tournament_id}/rounds/{round}/pairings")]),
  "cai.turnier.07.games": action("cai.turnier.07.games", "tournament", "turnier games", [tournamentRead("list", "/v2/tournaments/{tournament_id}/games", "tournament_schedule")]),
  "cai.turnier.08.result": action("cai.turnier.08.result", "tournament", "turnier result set|confirm|table_set|table_confirm|claim|release|table_claim|table_release", [
    tournamentWrite("set", "PUT", "/v2/games/{game_id}/result", "tournament_results"), tournamentWrite("confirm", "POST", "/v2/games/{game_id}/confirm", "tournament_results"),
    tournamentWrite("table_set", "PUT", "/v2/tournaments/{tournament_id}/tables/{table_no}/result", "tournament_results"),
    tournamentWrite("table_confirm", "POST", "/v2/tournaments/{tournament_id}/tables/{table_no}/confirm", "tournament_results"),
    tournamentWrite("claim", "POST", "/v2/games/{game_id}/claim", "tournament_results"),
    tournamentWrite("release", "POST", "/v2/games/{game_id}/release", "tournament_results"),
    tournamentWrite("table_claim", "POST", "/v2/tournaments/{tournament_id}/tables/{table_no}/claim", "tournament_results"),
    tournamentWrite("table_release", "POST", "/v2/tournaments/{tournament_id}/tables/{table_no}/release", "tournament_results"),
  ]),
  "cai.turnier.09.evaluate": action("cai.turnier.09.evaluate", "tournament", "turnier evaluate standings|summary", [
    tournamentRead("standings", "/v2/tournaments/{tournament_id}/standings"), tournamentRead("summary", "/v2/tournaments/{tournament_id}/summary"),
  ]),
  "cai.turnier.10.scoresheet": action("cai.turnier.10.scoresheet", "tournament", "turnier scoresheet create|show|entry|list", [
    tournamentWrite("create", "POST", "/v2/scoresheets", "tournament_results"), tournamentRead("show", "/v2/scoresheets/{scoresheet_id}"),
    tournamentWrite("entry", "POST", "/v2/scoresheets/{scoresheet_id}/entries", "tournament_results"), tournamentRead("list", "/v2/games/{game_id}/scoresheets"),
  ]),
  "cai.turnier.11.registration": action("cai.turnier.11.registration", "tournament", "turnier registration status|options|configure|list|add_solo|complete_pair|split_pair|receipt|guest_cases|guest_change|hide_name|pair|remove_solo|register|mine|invite|accept|withdraw|invitations_create|invitations_list|invitation_revoke", [
    playerRead("status", "/v2/public/tournaments/{tournament_id}/registration"),
    op({ name: "options", domain: "tournament", permission: "player", risk: "read",
      routes: [route("POST", "tournament", "/v2/tournaments/{tournament_id}/register/options", "read"), catalogCheck] }),
    tournamentRead("list", "/v2/tournaments/{tournament_id}/registrations", "tournament_manage"),
    gatedRead("receipt", "/v2/tournaments/{tournament_id}/registration-receipts/{request_id}"),
    gatedRead("guest_cases", "/v2/tournaments/{tournament_id}/guest-cases"),
    managementWrite("guest_change", "POST", managed + "/guest-cases", true),
    managementWrite("configure", "PUT", managed + "/registration", true, true),
    managementWrite("add_solo", "POST", managed + "/solos"),
    managementWrite("complete_pair", "POST", managed + "/entries/{entry_id}/complete", true),
    managementWrite("split_pair", "POST", managed + "/entries/{entry_id}/split", true),
    managementWrite("pair", "POST", managed + "/solos/pair", true, true),
    managementWrite("remove_solo", "DELETE", managed + "/solos/{solo_id}", false, true),
    personalWrite("register", "/v2/tournaments/{tournament_id}/register"),
    playerRead("mine", "/v2/tournaments/{tournament_id}/register"),
    personalWrite("invite", "/v2/tournaments/{tournament_id}/register/invite"),
    personalWrite("accept", "/v2/invites/accept"),
    personalWrite("withdraw", "/v2/tournaments/{tournament_id}/register/withdraw"),
    // The own objection to showing the name (turnier-ansicht v1, 1.3), on every own entry.
    personalWrite("hide_name", "/v2/tournaments/{tournament_id}/register/hide-name"),
    // Invitations of the management (turnier-rahmen v1): the tokens are shown once on creation.
    tournamentWrite("invitations_create", "POST", "/v2/tournaments/{tournament_id}/invitations"),
    tournamentRead("invitations_list", "/v2/tournaments/{tournament_id}/invitations", "tournament_manage"),
    tournamentWrite("invitation_revoke", "POST", "/v2/invitations/{invitation_id}/revoke", "tournament_manage", true),
  ]),
  // A registered player at their own table: check in, report, keep the sheets; with result_entry the other side
  // confirms or disputes (watten-result-entry v1, section 6); the service decides who is a side.
  "cai.turnier.12.play": action("cai.turnier.12.play", "tournament", "turnier play tournament|games|standings|claim|release|set|confirm|dispute|table_dispute|sheet_create|sheet_entry|sheet_list|matches|bracket|groups|match_set|match_confirm|match_dispute|live|live_read", [
    // The tournament itself: the own entry in full, the others by their public label.
    playerRead("tournament", "/v2/tournaments/{tournament_id}"),
    playerRead("games", "/v2/tournaments/{tournament_id}/games"), playerRead("standings", "/v2/tournaments/{tournament_id}/standings"),
    playerWrite("claim", "POST", "/v2/games/{game_id}/claim"), playerWrite("release", "POST", "/v2/games/{game_id}/release"),
    playerWrite("set", "PUT", "/v2/games/{game_id}/result"),
    playerWrite("confirm", "POST", "/v2/games/{game_id}/confirm"), playerWrite("dispute", "POST", "/v2/games/{game_id}/dispute"),
    // By the number of the table, as it stands in front of the players; previewed with the result that is disputed.
    hubWrite("table_dispute", "POST", editionPath + "/tables/{table_no}/dispute", [before(editionPath + "/games")], { permission: "player" }),
    playerWrite("sheet_create", "POST", "/v2/scoresheets"), playerWrite("sheet_entry", "POST", "/v2/scoresheets/{scoresheet_id}/entries"),
    playerRead("sheet_list", "/v2/games/{game_id}/scoresheets"),
    // Tennis (tennis-core v1): a side reports, the other side confirms or disputes; the service decides who is a side.
    playerRead("matches", "/v2/tournaments/{tournament_id}/matches"), playerRead("bracket", "/v2/tournaments/{tournament_id}/bracket"),
    playerRead("groups", "/v2/tournaments/{tournament_id}/groups"),
    playerWrite("match_set", "PUT", "/v2/matches/{match_id}/result"), playerWrite("match_confirm", "POST", "/v2/matches/{match_id}/confirm"),
    playerWrite("match_dispute", "POST", "/v2/matches/{match_id}/dispute"),
    // Where the tournament lets the players report (live_scores: reporters); only the management resets (cai.turnier.15).
    playerRead("live_read", "/v2/matches/{match_id}/live"), playerWrite("live", "PUT", "/v2/matches/{match_id}/live"),
  ]),
  // The lines of a series, each with its own rhythm (turnier-hub-oberflaeche v2 § 3.2).
  "cai.turnier.11.tracks": action("cai.turnier.11.tracks", "tournament", "turnier tracks list|list_club|create|update|delete", [
    tournamentRead("list", seriesTracks), tournamentRead("list_club", "/v2/tracks"),
    hubWrite("create", "POST", seriesTracks, [before("/v2/series/{series_id}")]),
    hubWrite("update", "PATCH", "/v2/tracks/{track_id}", seriesReads),
    hubWrite("delete", "DELETE", "/v2/tracks/{track_id}", seriesReads),
  ]),
  // The tables, courts and fields of a tournament (turnier-hub-oberflaeche v2 § 3.14). A name shows at the games.
  "cai.turnier.12.places": action("cai.turnier.12.places", "tournament", "turnier places list|create|from_layout|unlink_layout|update|reorder|block|unblock|delete|move", [
    // The service lets readers of the club, helpers and confirmed players read.
    playerRead("list", editionPlaces),
    hubWrite("create", "POST", editionPlaces, placeReads, { public: true }),
    hubWrite("from_layout", "POST", editionPlaces + "/from-layout", [...placeReads, before("/object-layouts/{layout_id}", "GET", "object")],
      { public: true, scopes: ["event.write", "object.read"] }),
    hubWrite("unlink_layout", "DELETE", editionPath + "/layout", placeReads),
    hubWrite("update", "PATCH", "/v2/places/{place_id}", placeReads, { public: true }),
    hubWrite("reorder", "PUT", editionPlaces + "/order", placeReads),
    hubWrite("block", "POST", "/v2/places/{place_id}/block", placeReads, { permission: "tournament_results" }),
    hubWrite("unblock", "POST", "/v2/places/{place_id}/unblock", placeReads, { permission: "tournament_results", public: true }),
    hubWrite("delete", "DELETE", "/v2/places/{place_id}", [...placeReads, before(editionPath + "/games"), before(editionPath + "/matches")]),
    hubWrite("move", "POST", editionPath + "/moves", [...placeReads, before(editionPath + "/games"), before(editionPath + "/matches")],
      { permission: "tournament_results", public: true }),
  ]),
  // Competitions of a tournament (turnier-rahmen v1): every tournament has `main`.
  "cai.turnier.13.competitions": action("cai.turnier.13.competitions", "tournament", "turnier competitions list|create|update|delete", [
    tournamentRead("list", "/v2/tournaments/{tournament_id}/competitions"),
    tournamentWrite("create", "POST", "/v2/tournaments/{tournament_id}/competitions"),
    managementWrite("update", "PATCH", managedCompetition, true, true),
    tournamentWrite("delete", "DELETE", "/v2/competitions/{competition_id}", "tournament_manage", true),
  ]),
  // Tennis core (contract tennis-core v1, v3): seed list, manual byes, groups by hand and the bracket of a competition.
  "cai.turnier.14.tennis_draw": action("cai.turnier.14.tennis_draw", "tournament", "turnier tennis_draw seeds_list|seeds_set|byes_set|groups_set|bracket", [
    tournamentRead("seeds_list", "/v2/tournaments/{tournament_id}/seeds"),
    tournamentWrite("seeds_set", "PUT", "/v2/tournaments/{tournament_id}/seeds"),
    tournamentWrite("byes_set", "PUT", "/v2/tournaments/{tournament_id}/draw"),
    tournamentWrite("groups_set", "PUT", "/v2/tournaments/{tournament_id}/groups"),
    tournamentRead("bracket", "/v2/tournaments/{tournament_id}/bracket"),
  ]),
  // Tennis matches for the management: results, confirming, court and time; the group tables.
  "cai.turnier.15.matches": action("cai.turnier.15.matches", "tournament", "turnier matches list|groups|set|confirm|patch|live|live_read", [
    tournamentRead("list", "/v2/tournaments/{tournament_id}/matches", "tournament_schedule"),
    tournamentRead("groups", "/v2/tournaments/{tournament_id}/groups"),
    tournamentWrite("set", "PUT", "/v2/matches/{match_id}/result", "tournament_results"),
    tournamentWrite("confirm", "POST", "/v2/matches/{match_id}/confirm", "tournament_results"),
    tournamentWrite("patch", "PATCH", "/v2/matches/{match_id}"),
    op({ name: "live", domain: "tournament", permission: "tournament_manage", risk: "critical_write", routes: [
      route("PUT", "tournament", "/v2/matches/{match_id}/live"),
      route("DELETE", "tournament", "/v2/matches/{match_id}/live"),
    ] }),
    tournamentRead("live_read", "/v2/matches/{match_id}/live", "tournament_manage"),
  ]),
  // The view (turnier-ansicht v1): what a guest, a club member or the management sees; the
  // service decides by the token which level applies.
  // Taking part (turnier-mitmachen v1): the own player card, a reaction in the ticker, a tip on the winner.
  "cai.turnier.16.view": action("cai.turnier.16.view", "tournament", "turnier view tournament|games|match|ticker|series|rankings|chronicle|head_to_head|club_tournaments|resolve|player_card|react|tip|cheer|rankings_objection", [
    playerRead("tournament", "/v2/view/tournaments/{tournament_id}"),
    playerRead("ticker", "/v2/view/tournaments/{tournament_id}/ticker"),
    playerRead("series", "/v2/view/series/{series_id}"),
    op({ name: "resolve", domain: "tournament", permission: "player", risk: "read", routes: [
      route("GET", "tournament", "/v2/view/resolve/{slug}"), route("GET", "tournament", "/v2/view/resolve/{slug}/{edition}"),
    ] }),
    playerRead("player_card", "/v2/view/players/me"),
    playerWrite("react", "PUT", "/v2/view/tournaments/{tournament_id}/ticker/{seq}/reaction"),
    playerWrite("tip", "PUT", "/v2/tournaments/{tournament_id}/tip"),
    // turnier-ansicht v2 § 3 to § 8, v3: the games of a round, one game, rankings and chronicle over the editions.
    playerRead("games", viewed + "/games"), playerRead("match", viewed + "/matches/{ref}"),
    playerRead("rankings", "/v2/view/rankings"), playerRead("chronicle", "/v2/view/series/{series_id}/chronicle"),
    playerRead("head_to_head", "/v2/view/series/{series_id}/head-to-head"), playerRead("club_tournaments", "/v2/view/clubs/{club_id}/tournaments"),
    // Only the own thumb and the own objection; the person comes from the sign-in.
    hubWrite("cheer", "PUT", viewed + "/matches/{ref}/cheer", [before(viewed + "/matches/{ref}")], { permission: "player", public: true }),
    hubWrite("rankings_objection", "PUT", "/v2/view/players/me/rankings-objection", [], { permission: "player", public: true }),
  ]),
  // The host of a tournament (turnier-vereine v1 § 2, § 3, § 5, § 7).
  "cai.turnier.17.clubs": action("cai.turnier.17.clubs", "tournament", "turnier clubs settings_get|settings_set|call_preview|search|previous|invite|overview|team|correct|remind|revoke|confirm|waitlist|reject|withdraw|roster|hide|add_team", [
    clubRead("settings_get", clubSettings, "tournament_manage"),
    clubWrite("settings_set", "PUT", clubSettings, "tournament_manage", [before(clubSettings), before(clubCall)], true),
    clubRead("call_preview", clubCall, "tournament_manage"),
    clubRead("search", clubList + "/search", "tournament_review"),
    clubRead("previous", clubList + "/previous", "tournament_review"),
    clubWrite("invite", "POST", clubList + "/invitations", "tournament_review", [before("/v2/tournaments/{tournament_id}"), before(clubList), before("/clubs/batch", "GET", "club")]),
    clubRead("overview", clubList, "tournament_review"),
    clubRead("team", clubTeam, "tournament_review"),
    clubWrite("correct", "PATCH", "/v2/club-invitations/{invitation_id}", "tournament_review", [before(clubList)], true),
    ...(["remind", "revoke"] as const).map((name) =>
      clubWrite(name, "POST", `/v2/club-invitations/{invitation_id}/${name}`, "tournament_review", [before(clubList)])),
    ...(["confirm", "waitlist", "reject", "withdraw"] as const).map((name) =>
      clubWrite(name, "POST", `${clubTeam}/${name}`, "tournament_review", [before(clubTeam)], name === "confirm" || name === "withdraw")),
    clubWrite("roster", "PUT", clubTeam + "/roster", "tournament_review", [before(clubTeam)], true),
    clubWrite("hide", "POST", clubTeam + "/hide", "tournament_review", [before(clubTeam)], true),
    clubWrite("add_team", "POST", clubList + "/teams", "tournament_review", [
      before(clubList + "/teams", "POST"), before("/v2/tournaments/{tournament_id}"), before(clubList), before("/clubs/batch", "GET", "club"),
    ], true),
  ]),
  // The club that is invited or answers a call (turnier-vereine v1 § 4, § 7). `club_id` is always the club of the sign-in.
  "cai.turnier.18.guest": action("cai.turnier.18.guest", "tournament", "turnier guest invitations|calls|show|teams|public_roster|respond|report|roster|hide|withdraw", [
    clubRead("invitations", "/v2/clubs/{club_id}/tournament-invitations", "guest_club"),
    clubRead("calls", "/v2/public/tournament-calls", "guest_club", { routes: [route("GET", "tournament", "/v2/public/tournaments/{tournament_id}/call")] }),
    clubRead("show", guestPage, "guest_club", { routes: [route("GET", "tournament", clubTeam)] }),
    clubRead("teams", "", "guest_club", { scopes: ["event.read", "club.read"], routes: [
      route("GET", "member", "/clubs/{club_id}/tournament-teams"), route("GET", "member", "/team-seasons/{team_season_id}/tournament-roster"),
    ] }),
    // Names and numbers both clubs released, for everybody who sees the tournament (turnier-vereine v1 § 8 no. 7).
    playerRead("public_roster", "/v2/public/tournaments/{tournament_id}/club-teams/{team_id}/roster"),
    clubWrite("respond", "POST", "/v2/club-invitations/{invitation_id}/respond", "guest_club", [before(guestPage)]),
    clubWrite("report", "POST", guestPage + "/teams", "guest_club", [before(guestPage), before(guestPage + "/teams", "POST")], true),
    clubWrite("roster", "PUT", clubTeam + "/roster", "guest_club", [before(clubTeam)], true),
    clubWrite("hide", "POST", clubTeam + "/hide", "guest_club", [before(clubTeam)], true),
    clubWrite("withdraw", "POST", clubTeam + "/withdraw", "guest_club", [before(clubTeam)], true),
  ]),
});

export function validateK9Definitions(): void {
  if (Object.keys(K9_ACTION_DEFINITIONS).length !== K9_ACTION_IDS.length) throw new Error("K9-Aktionsinventar und Definitionen sind nicht deckungsgleich.");
  for (const actionId of K9_ACTION_IDS) {
    const definition = K9_ACTION_DEFINITIONS[actionId];
    if (!definition || Object.keys(definition.operations).length === 0) throw new Error(`${actionId}: Operationen fehlen.`);
    for (const [name, operation] of Object.entries(definition.operations)) {
      if (name !== operation.operation || operation.backend_routes.length === 0) throw new Error(`${actionId}:${name}: ungültige Branch-Definition.`);
      if (operation.risk_class === "read" && operation.execution_gate !== "inline") throw new Error(`${actionId}:${name}: Read darf kein Write-Gate verwenden.`);
      if (operation.risk_class === "critical_write" && !["agenda_confirmation", "job"].includes(operation.execution_gate)) throw new Error(`${actionId}:${name}: kritische Aktion ohne Bestätigung oder Job.`);
    }
  }
}
