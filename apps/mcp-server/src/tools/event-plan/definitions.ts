import type { OAuthScope } from "@comvenio/connector-contracts";
import type { ActionRisk, PermissionPolicy } from "@comvenio/tool-catalog";

import {
  K8_ACTION_IDS,
  type K8ActionDefinition,
  type K8ActionId,
  type K8BackendRoute,
  type K8Domain,
  type K8OperationDefinition,
} from "./types.ts";

const EVENT_READ = ["event.read"] as const;
const EVENT_WRITE = ["event.write"] as const;

function policy(
  all_of: string[] = [],
  any_of: string[] = [],
  department_scope: PermissionPolicy["department_scope"] = "optional",
): PermissionPolicy {
  return { all_of, any_of, owner_or_self_allowed: false, department_scope, backend_audit_refs: [] };
}

function route(
  method: K8BackendRoute["method"],
  service: K8BackendRoute["service"],
  normalized_path_template: string,
  purpose: K8BackendRoute["purpose"] = method === "GET" ? "read" : "mutation",
): K8BackendRoute {
  return { method, service, normalized_path_template, purpose };
}

function op(input: {
  name: string;
  scopes?: readonly OAuthScope[];
  permissions?: PermissionPolicy;
  risk?: ActionRisk;
  routes: readonly K8BackendRoute[];
  effect?: K8OperationDefinition["external_effect"];
  job?: boolean;
}): K8OperationDefinition {
  const risk = input.risk ?? "read";
  return Object.freeze({
    operation: input.name,
    required_scopes: Object.freeze([...(input.scopes ?? (risk === "read" ? EVENT_READ : EVENT_WRITE))]),
    permission_policy: Object.freeze(structuredClone(input.permissions ?? policy(risk === "read" ? ["view_events"] : ["manage_events"]))),
    risk_class: risk,
    execution_gate: input.job ? "job" : risk === "critical_write" ? "event_confirmation" : risk === "reversible_write" ? "write_safety" : "inline",
    backend_routes: Object.freeze(input.routes.map((item) => Object.freeze({ ...item }))),
    external_effect: input.effect ?? (risk === "read" ? "none" : "comvenio_private"),
  });
}

function action(input: {
  action_id: K8ActionId;
  domain: K8Domain;
  source_action: string;
  operations: readonly K8OperationDefinition[];
  blocker?: string;
}): K8ActionDefinition {
  return Object.freeze({
    action_id: input.action_id,
    domain: input.domain,
    source_action: input.source_action,
    source_path: input.domain === "plan" ? "src/commands/plan.ts" : input.domain === "club" ? "src/commands/action.ts" : "src/commands/event.ts; src/commands/event-operations.ts",
    operations: Object.freeze(Object.fromEntries(input.operations.map((item) => [item.operation, item]))),
    publication_state: input.blocker ? "blocked" : "implemented",
    blocker: input.blocker ?? null,
  });
}

const read = (name: string, path: string, service: K8BackendRoute["service"] = "event") =>
  op({ name, routes: [route("GET", service, path)] });
/** The event read that binds a write on /events/{event_id}… to the selected club. */
export const EVENT_CLUB_PREFLIGHT = "/events/{event_id}";
// A write on an event of the event-service first reads the event: it must belong to the selected
// club, as the festival actions check since #331 (handover 2026-12-07, older event actions).
const write = (name: string, method: K8BackendRoute["method"], path: string, risk: ActionRisk = "reversible_write", service: K8BackendRoute["service"] = "event") =>
  op({
    name,
    risk,
    routes: service === "event" && path.startsWith(EVENT_CLUB_PREFLIGHT)
      ? [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route(method, service, path)]
      : [route(method, service, path)],
  });
// A write that names the host's event in its body (or under another path) reads it first as well
// (codex Altbefunde 2026-12-07, finding 2).
const hostWrite = (name: string, method: K8BackendRoute["method"], path: string, risk: ActionRisk = "reversible_write", service: K8BackendRoute["service"] = "event", effect?: K8OperationDefinition["external_effect"]) =>
  op({ name, risk, effect, routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route(method, service, path)] });
/** The template read that binds instantiate to the selected club: the new event lands in the template's club. */
export const TEMPLATE_CLUB_PREFLIGHT = "/events/{template_id}";

/** The area read that binds an area operation to the selected club: its event is read next. */
const AREA_CLUB_PREFLIGHT = [route("GET", "event", "/events/areas/{area_id}", "preflight"), route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight")];
/** A public anchor source of the festival page, read as a guest reads it (cai.event.38). */
const anchorSource = (name: string, path: string, service: K8BackendRoute["service"] = "event") =>
  op({ name, routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", service, path)] });

/**
 * The club's festival requests (event-anfrage v1.2 § 1.1, § 4): reading and handling need
 * manage_events (festival department or club-wide); take_over needs manage_sponsors in the target
 * department in addition. manage_sponsors alone reads no request any more.
 */
const FESTIVAL_REQUESTS = "/clubs/{club_id}/event-anfragen";
const FESTIVAL_REQUEST_POLICY = policy(["manage_events"]);
const FESTIVAL_REQUEST_TAKE_OVER_POLICY = policy(["manage_events", "manage_sponsors"]);

/** Festival role types of a festival and the club's templates (festival-roles v1 § 3.1, § 3.3; event-service). */
const FESTIVAL_ROLE_TYPES = "/events/{event_id}/festival-role-types";
const FESTIVAL_ROLE_TEMPLATES = "/clubs/{club_id}/festival-role-templates";

/** The setup state of a festival (festival-setup v1 § 2, § 4; event-service). */
const FESTIVAL_SETUP_ROUTE = "/events/{event_id}/festival-setup";
/** The festival lead of a festival (festival-setup v2 § 2.3, § 2.4; event-service). */
const FESTIVAL_LEAD_ROUTE = "/events/{event_id}/festival-lead";
/** The short address and the preview of an event (event-kurzadresse v1 § 4; event-service). */
const PUBLIC_ADDRESS_ROUTE = "/events/{event_id}/public-address";
/** Publications from Comvenio Studio, the club's routes (publication v1 § 7; event-service). */
const STUDIO_PUBLICATIONS = "/events/{event_id}/studio-publications";
const STUDIO_PUBLICATION = `${STUDIO_PUBLICATIONS}/{publication_id}`;

/** The Instagram connections of a club (fest-social-publishing v1 § 2; event-service). */
const SOCIAL_CONNECTIONS_ROUTE = "/clubs/{club_id}/social-connections";

/** The merge of the day areas of a festival (festival-areas v1 § 7.4; event-service). */
const AREA_MERGE = "/events/{event_id}/areas/merge";

/** The versions of the guest-club contracts the event-service fulfils (event-festival-guest-clubs v6 § 6.7). */
const GUEST_CAPABILITIES_PREFLIGHT = route("GET", "event", "/events/{event_id}/guest-capabilities", "preflight");
const GUEST_CLUB_READ = route("GET", "event", "/events/{event_id}/guest-clubs", "preflight");
// The plan's aggregate names its event; that event (the festival or one of its days) is read as /events/{event_id}.
const GUEST_PLAN_PREFLIGHT = [route("GET", "event", "/events/map-plans/{plan_id}/map", "preflight")];
const v6Write = (name: string, risk: ActionRisk, routes: readonly K8BackendRoute[]) =>
  op({ name, risk, routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), GUEST_CAPABILITIES_PREFLIGHT, ...routes] });
const v6Read = (name: string, routes: readonly K8BackendRoute[]) =>
  op({ name, permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), ...routes] });
/**
 * guest-clubs v6 § 4, § 2.3, § 7, § 8.3; public-sections v4 § 2.4; lageplan-3d v5 § 1. The service answers all of
 * them only to planners of the festival (manage_events). lock_code, link_request_decide and the replacing writes
 * are confirmed; the settings are a reversible write (§ 11 names no confirmation for them).
 */
const GUEST_CLUB_V6_OPERATIONS: readonly K8OperationDefinition[] = [
  v6Read("capabilities", [route("GET", "event", "/events/{event_id}/guest-capabilities")]),
  v6Write("lock_code", "critical_write", [GUEST_CLUB_READ, route("POST", "event", "/events/{event_id}/guest-clubs/{guest_club_id}/lock-code")]),
  v6Read("view_codes_summary", [route("GET", "event", "/events/{event_id}/guest-clubs/{guest_club_id}/view-codes/summary")]),
  v6Write("revoke_view_codes", "critical_write", [GUEST_CLUB_READ, route("POST", "event", "/events/{event_id}/guest-clubs/{guest_club_id}/view-codes/revoke-all")]),
  v6Read("link_requests", [route("GET", "event", "/events/{event_id}/guest-clubs/link-requests")]),
  v6Write("link_request_decide", "critical_write", [GUEST_CLUB_READ, route("POST", "event", "/events/{event_id}/guest-clubs/{guest_club_id}/link-requests/{request_id}/{decision}")]),
  v6Read("guest_settings_get", [route("GET", "event", "/events/{event_id}/guest-settings")]),
  v6Write("guest_settings_set", "reversible_write", [route("PUT", "event", "/events/{event_id}/guest-settings")]),
  v6Read("guest_program_get", [route("GET", "event", "/events/{event_id}/guest-program")]),
  v6Write("guest_program_set", "critical_write", [route("PUT", "event", "/events/{event_id}/guest-program")]),
  v6Read("guest_surroundings_get", [...GUEST_PLAN_PREFLIGHT, route("GET", "event", "/events/map-plans/{plan_id}/guest-surroundings")]),
  v6Write("guest_surroundings_set", "critical_write", [...GUEST_PLAN_PREFLIGHT, route("PUT", "event", "/events/map-plans/{plan_id}/guest-surroundings")]),
  v6Write("guest_surroundings_delete", "critical_write", [...GUEST_PLAN_PREFLIGHT, route("DELETE", "event", "/events/map-plans/{plan_id}/guest-surroundings")]),
];
/**
 * guest-clubs v2 § 11.3: the state of the host's own data for the privacy notice (planner). v6 § 2.3, § 6: the view codes
 * of the guest club's own page, bound to the own invitation (mine) of the selected club; the host's event may not be
 * readable for it. Creating a view code stays out: its answer carries the code in clear text (v6 § 11, GQ-A4).
 */
const OWN_INVITATION = route("GET", "event", "/events/{event_id}/guest-clubs/mine", "preflight");
const OWN_VIEW_CODES = "/events/{event_id}/guest-clubs/{guest_club_id}/account-view-codes";
const GUEST_CLUB_OWN_OPERATIONS: readonly K8OperationDefinition[] = [
  v6Read("organizer_check", [route("GET", "event", "/events/{event_id}/guest-clubs/organizer-check")]),
  op({ name: "own_view_codes", permissions: policy(["manage_events"]), routes: [OWN_INVITATION, route("GET", "event", OWN_VIEW_CODES)] }),
  op({ name: "revoke_own_view_code", risk: "critical_write", routes: [OWN_INVITATION, route("GET", "event", OWN_VIEW_CODES, "preflight"), route("DELETE", "event", `${OWN_VIEW_CODES}/{code_id}`)] }),
];
const planPreflight = [route("GET", "event", "/events/map-plans/{plan_id}/map", "preflight"), route("GET", "event", "/events/{event_id}", "preflight")];

export const K8_ACTION_DEFINITIONS: Readonly<Record<K8ActionId, K8ActionDefinition>> = Object.freeze({
  "cai.event.01.list": action({ action_id: "cai.event.01.list", domain: "event", source_action: "list", operations: [read("list", "/events/club/{club_id}")] }),
  // show and update also read the planner's venue route (event-weather-proxy v1.1 § 6); without
  // manage_events (403) the venue is left out of the answer.
  "cai.event.02.show": action({ action_id: "cai.event.02.show", domain: "event", source_action: "show", operations: [op({ name: "show", routes: [route("GET", "event", "/events/{event_id}"), route("GET", "event", "/events/{event_id}/venue")] })] }),
  "cai.event.03.create": action({ action_id: "cai.event.03.create", domain: "event", source_action: "create", operations: [op({ name: "create", risk: "reversible_write", permissions: policy(["create_events"]), routes: [route("POST", "event", "/events/")] })] }),
  "cai.event.04.update": action({ action_id: "cai.event.04.update", domain: "event", source_action: "update", operations: [op({ name: "update", risk: "reversible_write", effect: "third_party", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("PATCH", "event", "/events/{event_id}"), route("GET", "event", "/events/{event_id}/venue")] })] }),
  "cai.event.05.publish": action({ action_id: "cai.event.05.publish", domain: "event", source_action: "publish", operations: [op({ name: "publish", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("PATCH", "event", "/events/{event_id}")] })] }),
  "cai.event.06.delete": action({ action_id: "cai.event.06.delete", domain: "event", source_action: "delete", operations: [op({ name: "delete", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("DELETE", "event", "/events/{event_id}")] })] }),
  "cai.event.07.template_list_create_clone_instantiate": action({
    action_id: "cai.event.07.template_list_create_clone_instantiate", domain: "event", source_action: "template list|create|clone|instantiate", operations: [
      read("list", "/events/club/{club_id}/templates"),
      op({ name: "create", risk: "reversible_write", permissions: policy(["create_events"]), routes: [route("POST", "event", "/events/")] }),
      write("clone", "POST", "/events/{event_id}/clone-as-template"),
      op({ name: "instantiate", risk: "reversible_write", permissions: policy(["create_events"]), routes: [route("GET", "event", TEMPLATE_CLUB_PREFLIGHT, "preflight"), route("POST", "event", "/events/{template_id}/event-from-template")] }),
    ],
  }),
  "cai.event.08.series_list_show_create_materialize_promote_recurring_promote_yearly_n": action({
    action_id: "cai.event.08.series_list_show_create_materialize_promote_recurring_promote_yearly_n", domain: "event", source_action: "series list|show|create|update|delete|materialize|next|promote-recurring|promote-yearly|assign", operations: [
      read("list", "/event-series/by-club/{club_id}"), read("show", "/event-series/{series_id}"),
      write("create", "POST", "/event-series/"), write("update", "PATCH", "/event-series/{series_id}"),
      write("delete", "DELETE", "/event-series/{series_id}", "critical_write"),
      write("materialize", "POST", "/event-series/{series_id}/materialize", "critical_write"),
      write("materialize_next", "POST", "/event-series/{series_id}/materialize-next", "critical_write"),
      write("promote_recurring", "POST", "/events/{event_id}/promote-to-recurring-series", "critical_write"),
      write("promote_yearly", "POST", "/events/{event_id}/promote-to-yearly-series", "critical_write"),
      write("assign_series", "POST", "/events/{event_id}/assign-to-series", "critical_write"),
    ],
  }),
  "cai.event.09.area_list_add_show_update_delete_bulk_copy": action({
    action_id: "cai.event.09.area_list_add_show_update_delete_bulk_copy", domain: "event", source_action: "area list|add|show|update|delete|bulk|copy", operations: [
      read("list", "/events/areas/by-event/{event_id}"), hostWrite("add", "POST", "/events/areas/"), read("show", "/events/areas/{area_id}"),
      // update reads the area back after a write of image_kind (homepage-datenanker v1.5 § 3.4, § 9 step 4).
      op({ name: "update", risk: "reversible_write", routes: [route("PATCH", "event", "/events/areas/{area_id}"), route("GET", "event", "/events/areas/{area_id}")] }),
      write("delete", "DELETE", "/events/areas/{area_id}", "critical_write"),
      hostWrite("bulk", "POST", "/events/areas/bulk", "critical_write"),
      // copy names source areas (area-color-palette v1 § 5: source_area_ids) and target events: each
      // is read first and must belong to the selected club (handlers.ts copyOfClub).
      op({ name: "copy", risk: "critical_write", routes: [...AREA_CLUB_PREFLIGHT, route("POST", "event", "/events/areas/copy-to-events")] }),
      // Opening hours of an area (homepage-datenanker v1.3 § 1.3, table event_area_hours): one window
      // per day. The area is read first; its event must belong to the selected club. hours_set
      // replaces all windows of the area (an empty list removes them); the page shows them publicly.
      op({ name: "hours_show", routes: [...AREA_CLUB_PREFLIGHT, route("GET", "event", "/events/areas/{area_id}/hours")] }),
      op({ name: "hours_set", risk: "reversible_write", effect: "comvenio_public", routes: [...AREA_CLUB_PREFLIGHT, route("PUT", "event", "/events/areas/{area_id}/hours")] }),
      // festival-areas v1 § 2.3, § 2.4, § 8: the day rows of an area of a merged festival (DEV only until the PROD release,
      // as the services) and the windows of one festival day. Each write is bound to the version of the day row.
      op({ name: "days_show", routes: [...AREA_CLUB_PREFLIGHT, route("GET", "event", "/events/areas/{area_id}/days")] }),
      op({ name: "day_set", risk: "reversible_write", effect: "comvenio_public", routes: [...AREA_CLUB_PREFLIGHT, route("PUT", "event", "/events/areas/{area_id}/days/{day_event_id}")] }),
      op({ name: "hours_day_set", risk: "reversible_write", effect: "comvenio_public", routes: [...AREA_CLUB_PREFLIGHT, route("PUT", "event", "/events/areas/{area_id}/hours/days/{day_event_id}")] }),
    ],
  }),
  "cai.event.10.assignment_list_add_remove_clear": action({ action_id: "cai.event.10.assignment_list_add_remove_clear", domain: "event", source_action: "assignment list|add|remove|clear", operations: [
    read("list", "/events/areas/{area_id}/assignments"), hostWrite("add", "POST", "/events/areas/{area_id}/assign-member"),
    write("remove", "DELETE", "/events/areas/{area_id}/assign-member/{member_id}", "critical_write"), write("clear", "DELETE", "/events/areas/{area_id}/assignments", "critical_write"),
  ] }),
  "cai.event.11.lead_list_add_update_delete": action({ action_id: "cai.event.11.lead_list_add_update_delete", domain: "event", source_action: "lead list|add|update|delete", operations: [read("list", "/events/areas/{area_id}/leads"), write("add", "POST", "/events/areas/{area_id}/leads"), write("update", "PATCH", "/events/areas/leads/{lead_id}"), write("delete", "DELETE", "/events/areas/leads/{lead_id}", "critical_write")] }),
  "cai.event.12.area_note_list_add_update_delete": action({ action_id: "cai.event.12.area_note_list_add_update_delete", domain: "event", source_action: "area-note list|add|update|delete", operations: [read("list", "/events/areas/{area_id}/notes"), write("add", "POST", "/events/areas/{area_id}/notes"), write("update", "PUT", "/events/areas/notes/{note_id}"), write("delete", "DELETE", "/events/areas/notes/{note_id}", "critical_write")] }),
  "cai.event.13.program_list_add_update_delete_reorder": action({ action_id: "cai.event.13.program_list_add_update_delete_reorder", domain: "event", source_action: "program list|add|update|delete|reorder", operations: [read("list", "/events/{event_id}/program-items"), write("add", "POST", "/events/{event_id}/program-items"), write("update", "PATCH", "/events/program-items/{item_id}"), write("delete", "DELETE", "/events/program-items/{item_id}", "critical_write"), write("reorder", "PUT", "/events/{event_id}/program-items/reorder", "critical_write")] }),
  "cai.event.14.contact_list_add_update_delete": action({ action_id: "cai.event.14.contact_list_add_update_delete", domain: "event", source_action: "contact list|add|update|delete", operations: [read("list", "/events/{event_id}/contacts"), write("add", "POST", "/events/{event_id}/contacts"), write("update", "PATCH", "/events/contacts/{contact_id}"), write("delete", "DELETE", "/events/contacts/{contact_id}", "critical_write"),
    // festival-overview v1.1 § 4.8: the flag on the same route as update, but with its own confirmation (setting only).
    write("dienstnummer", "PATCH", "/events/contacts/{contact_id}", "critical_write")] }),
  "cai.event.15.resource_list_add_set_remove_link_show_link_update_link_delete_usage_u": action({
    action_id: "cai.event.15.resource_list_add_set_remove_link_show_link_update_link_delete_usage_u", domain: "event", source_action: "resource list|add|set|remove|link-show|link-update|link-delete|usage|usage-batch", operations: [
      read("list", "/events/{event_id}/resources"), write("add", "POST", "/events/{event_id}/resources"), write("set", "PUT", "/events/{event_id}/resources"),
      write("remove", "DELETE", "/events/{event_id}/resources", "critical_write"), read("link_show", "/event-resource-links/{link_id}"),
      write("link_update", "PATCH", "/event-resource-links/{link_id}"), write("link_delete", "DELETE", "/event-resource-links/{link_id}", "critical_write"),
      read("usage", "/events/resource-usage/"), op({ name: "usage_batch", risk: "read", routes: [route("POST", "event", "/events/resource-usage/batch", "read")] }),
    ],
  }),
  "cai.event.16.attachment_list_show_add_update_delete": action({ action_id: "cai.event.16.attachment_list_show_add_update_delete", domain: "event", source_action: "attachment list|show|add|update|delete", operations: [read("list", "/events/{event_id}/attachments"), read("show", "/events/attachments/{attachment_id}"), write("add", "POST", "/events/{event_id}/attachments"), write("update", "PATCH", "/events/attachments/{attachment_id}"), write("delete", "DELETE", "/events/attachments/{attachment_id}", "critical_write")] }),
  "cai.event.17.tag_category_and_assignment_workflows": action({
    action_id: "cai.event.17.tag_category_and_assignment_workflows", domain: "event", source_action: "tag category and assignment workflows", operations: [
      read("category_list", "/events/tags/category/by-club/{club_id}"), read("category_show", "/events/tags/category/{category_id}"), write("category_add", "POST", "/events/tags/category"), write("category_update", "PATCH", "/events/tags/category/{category_id}"), write("category_delete", "DELETE", "/events/tags/category/{category_id}", "critical_write"),
      read("tag_list", "/events/tags/by-club/{club_id}"), read("tag_show", "/events/tags/{tag_id}"), write("tag_add", "POST", "/events/tags/"), write("tag_update", "PATCH", "/events/tags/{tag_id}"), write("tag_delete", "DELETE", "/events/tags/{tag_id}", "critical_write"),
      read("assigned", "/events/tags/assigned-tags/by-event/{event_id}/by-club/{club_id}"), read("assignment_list", "/events/tags/assign/by-event/{event_id}"), hostWrite("assign", "POST", "/events/tags/assign"), write("unassign", "DELETE", "/events/tags/assign/{assignment_id}", "critical_write"), hostWrite("clear", "DELETE", "/events/tags/assign/by-event/{event_id}", "critical_write"),
    ],
  }),
  "cai.event.18.sponsor_and_sponsor_program_workflows": action({
    action_id: "cai.event.18.sponsor_and_sponsor_program_workflows", domain: "event", source_action: "sponsor and sponsor-program workflows", operations: [
      read("link_list", "/events/{event_id}/sponsor-links"), write("link_add", "POST", "/events/{event_id}/sponsor-links"), write("link_delete", "DELETE", "/events/sponsor-links/{link_id}", "critical_write"),
      // Tier, area, order or the advertising mark of a link (homepage-datenanker v1.3 § 1.5, L2). The
      // link must be one of the named event's, and the event one of the selected club's.
      op({ name: "link_update", risk: "reversible_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/sponsor-links", "preflight"), route("PATCH", "event", "/events/sponsor-links/{link_id}")] }),
      // "Supported by" needs no confirmation (homepage-datenanker v1.5.2 § 1): tier supporter without
      // is_sponsored; link_support_confirm is gone.
      read("tier_list", "/events/{event_id}/sponsor-tier-mappings"), write("tier_add", "POST", "/events/{event_id}/sponsor-tier-mappings"), write("tier_update", "PATCH", "/events/sponsor-tier-mappings/{mapping_id}"), write("tier_delete", "DELETE", "/events/sponsor-tier-mappings/{mapping_id}", "critical_write"), write("tier_sync", "POST", "/events/{event_id}/sponsor-tier-mappings/sync", "critical_write"),
      read("program_by_sponsor", "/events/sponsor-links/{link_id}/program-items"), read("program_by_item", "/events/program-items/{item_id}/sponsor-links"), write("program_add", "POST", "/events/sponsor-links/{link_id}/program-items"), write("program_delete", "DELETE", "/events/sponsor-links/{link_id}/program-items/{item_id}", "critical_write"),
    ],
  }),
  "cai.event.19.invitation_and_club_invitation_workflows": action({
    action_id: "cai.event.19.invitation_and_club_invitation_workflows", domain: "event", source_action: "invitation and club-invitation workflows", operations: [
      read("member_mine", "/events/invitations/my-invitations"), read("member_list", "/events/invitations/by-event/{event_id}"), read("member_show", "/events/invitations/{invitation_id}"),
      write("member_add", "POST", "/events/invitations/"), hostWrite("member_add_groups", "POST", "/events/invitations/invite-groups"), hostWrite("member_add_departments", "POST", "/events/invitations/invite-departments"), hostWrite("member_add_org_groups", "POST", "/events/invitations/invite-organization-groups"),
      write("member_update", "PATCH", "/events/invitations/{invitation_id}"), write("member_status", "PATCH", "/events/invitations/status/{invitation_id}"), write("member_delete", "DELETE", "/events/invitations/{invitation_id}", "critical_write"), read("member_notified", "/events/invitations/by-event/{event_id}/notified"),
      read("club_list", "/events/club-invitations/by-event/{event_id}"), read("club_attending", "/events/club-invitations/by-event/{event_id}/attending"), read("club_incoming", "/events/club-invitations/by-invited-club/{club_id}"), read("club_accepted", "/events/club-invitations/by-invited-club/{club_id}/accepted"), read("club_show", "/events/club-invitations/{invitation_id}"),
      hostWrite("club_add", "POST", "/events/club-invitations/"), hostWrite("club_external", "POST", "/club-event-invitations/external", "critical_write", "event", "third_party"), write("club_self_join", "POST", "/events/club-invitations/self-join", "critical_write"), write("club_update", "PATCH", "/events/club-invitations/{invitation_id}"), write("club_respond", "PATCH", "/events/club-invitations/{invitation_id}/respond", "critical_write"), write("club_delete", "DELETE", "/events/club-invitations/{invitation_id}", "critical_write"),
    ],
  }),
  "cai.event.20.registration_list_add_stats_show_update_adjust_delete_aggregate": action({ action_id: "cai.event.20.registration_list_add_stats_show_update_adjust_delete_aggregate", domain: "event", source_action: "registration list|add|stats|show|update|adjust|delete|aggregate", operations: [read("list", "/events/{event_id}/attendee-registrations"), write("add", "POST", "/events/{event_id}/attendee-registrations"), read("stats", "/events/{event_id}/attendee-stats"), read("show", "/event-attendee-registrations/{registration_id}"), write("update", "PATCH", "/event-attendee-registrations/{registration_id}"), write("adjust", "PATCH", "/event-attendee-registrations/{registration_id}/admin-adjust", "critical_write"), write("delete", "DELETE", "/event-attendee-registrations/{registration_id}", "critical_write"), read("aggregate", "/club-event-invitations/{invitation_id}/aggregate")] }),
  "cai.event.22.design_theme_and_asset_workflows": action({ action_id: "cai.event.22.design_theme_and_asset_workflows", domain: "event", source_action: "design theme and asset workflows", operations: [read("theme_show", "/events/{event_id}/design/theme"), write("theme_set", "PUT", "/events/{event_id}/design/theme"), write("theme_delete", "DELETE", "/events/{event_id}/design/theme", "critical_write"), read("asset_list", "/events/{event_id}/design/assets"), op({ name: "asset_upload", scopes: ["files.write", "event.write"], permissions: policy(["manage_events"]), risk: "critical_write", job: true, routes: [route("POST", "event", "/events/{event_id}/design/assets/upload")] }), write("asset_delete", "DELETE", "/events/{event_id}/design/assets/{asset_id}", "critical_write")] }),
  // Texts of the event page (contract event-copy v1 § 5): keys lists the directory of showable copy
  // keys of the CLI's own copy (no request); list reads the stored values with showable / visible
  // (manage_events, like set); set is checked against the copy before anything is sent; reset
  // removes any stored names over …/zuruecksetzen (an older service without it: DELETE per name).
  "cai.event.23.copy_set_reset": action({ action_id: "cai.event.23.copy_set_reset", domain: "event", source_action: "copy set|reset", operations: [
    op({ name: "keys", routes: [route("GET", "connector", "/event-copy-keys")] }),
    op({ name: "list", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/public-hub-copy")] }),
    write("set", "PATCH", "/events/{event_id}/public-hub-copy"),
    op({ name: "reset", risk: "critical_write", routes: [
      route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"),
      route("POST", "event", "/events/{event_id}/public-hub-copy/zuruecksetzen"),
      route("DELETE", "event", "/events/{event_id}/public-hub-copy/{key}"),
    ] }),
  ] }),
  "cai.event.24.dj_settings_and_request_workflows": action({ action_id: "cai.event.24.dj_settings_and_request_workflows", domain: "event", source_action: "dj settings and request workflows", operations: [op({ name: "settings", permissions: policy(["manage_events"]), routes: [route("GET", "event", "/events/{event_id}/dj/settings")] }), op({ name: "requests", permissions: policy(["manage_events"]), routes: [route("GET", "event", "/events/{event_id}/dj/requests")] }), write("settings_set", "PATCH", "/events/{event_id}/dj/settings"), write("request_status", "PATCH", "/events/dj/requests/{request_id}/status"), write("reset", "POST", "/events/{event_id}/dj/requests/reset", "critical_write")] }),
  "cai.event.25.external_sync_workflows": action({ action_id: "cai.event.25.external_sync_workflows", domain: "event", source_action: "external-sync workflows", operations: [read("list", "/external-team-syncs/by-club/{club_id}"), write("add", "POST", "/external-team-syncs/"), read("show", "/external-team-syncs/{sync_id}"), write("update", "PATCH", "/external-team-syncs/{sync_id}"), write("delete", "DELETE", "/external-team-syncs/{sync_id}", "critical_write"), read("matches", "/external-team-syncs/{sync_id}/matches"), write("run", "POST", "/external-team-syncs/sync/{club_id}", "critical_write"), read("stats", "/external-team-syncs/stats/{club_id}"), op({ name: "provider_run", risk: "critical_write", effect: "third_party", routes: [route("POST", "event", "/external-team-syncs/sync/by-provider/{provider_id}")] })] }),
  "cai.event.26.instance_previous_next_compare_clone_next": action({ action_id: "cai.event.26.instance_previous_next_compare_clone_next", domain: "event", source_action: "instance previous|next|compare|clone-next", operations: [read("previous", "/events/{event_id}/previous-instance"), read("next", "/events/{event_id}/next-instance"), read("compare", "/events/{event_id}/series-compare"), op({ name: "clone_next", risk: "reversible_write", routes: [route("GET", "event", "/events/{event_id}"), route("GET", "event", "/event-series/{series_id}"), route("POST", "event", "/event-series/{series_id}/materialize-next")] })] }),
  "cai.event.27.child_list_create_invitation_summary": action({ action_id: "cai.event.27.child_list_create_invitation_summary", domain: "event", source_action: "child list|create|invitation-summary", operations: [read("list", "/events/{event_id}/children"), write("create", "POST", "/events/{event_id}/children"), read("invitation_summary", "/events/{event_id}/child-invitation-summary")] }),
  // Guest feed (moments) of an event, message-service. Every operation names the event and reads
  // it first: it must belong to the selected club (the service checks only the person's rights).
  // list is the public feed of a published public event; post writes as the signed-in person,
  // optionally under the club's byline, and goes public after the service's checks; moderation,
  // approve and reject need manage_events in the event's club. approve and reject also read the
  // moderation list: the post must belong to the named event. edit changes title and text of a post
  // (PATCH /feeds/items/{item_id} of the message-service): the planner of the club, the post checked
  // against the event like approve; the service lets only the post's author edit, and checks the
  // new text again (an organiser's edit stays public unless the text check flags it).
  // Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in domain-runtime.ts.
  "cai.event.36.feed_list_post_moderation_approve_reject": action({ action_id: "cai.event.36.feed_list_post_moderation_approve_reject", domain: "event", source_action: "feed list|post|edit|moderation|approve|leinwand|report-decide|reject", operations: [
    op({ name: "list", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "message", "/public/event-feed/{event_id}")] }),
    op({ name: "post", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("POST", "message", "/public/event-feed/{event_id}/posts")] }),
    op({ name: "edit", risk: "critical_write", effect: "comvenio_public", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "message", "/event-feed/{event_id}/moderation", "preflight"), route("PATCH", "message", "/feeds/items/{post_id}")] }),
    op({ name: "moderation", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "message", "/event-feed/{event_id}/moderation")] }),
    // guest-feed v2.1 § 1: approve reads the moderation list and the areas for its preview and sends the
    // freigabe_stand the preview read; leinwand asks for a confirmation only to put a moment on the
    // canvas (tool-sets.ts CONFIRMS_WHEN); report_decide always does, it sends messages.
    op({ name: "approve", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "message", "/event-feed/{event_id}/moderation", "preflight"), route("GET", "event", "/events/areas/by-event/{event_id}", "preflight"), route("POST", "message", "/event-feed/posts/{post_id}/approve")] }),
    op({ name: "reject", risk: "reversible_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "message", "/event-feed/{event_id}/moderation", "preflight"), route("POST", "message", "/event-feed/posts/{post_id}/reject")] }),
    op({ name: "leinwand", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "message", "/event-feed/{event_id}/moderation", "preflight"), route("GET", "event", "/events/areas/by-event/{event_id}", "preflight"), route("POST", "message", "/event-feed/posts/{post_id}/leinwand")] }),
    op({ name: "report_decide", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "message", "/event-feed/{event_id}/moderation", "preflight"), route("POST", "message", "/event-feed/reports/{report_id}/entscheidung")] }),
  ] }),
  // The merge of the day areas of a festival (contract festival-areas v1 § 7.4, § 8). The service checks
  // manage_events as a club role at the festival root; the festival is read first and must belong to the
  // selected club. status and compare only read (compare is a POST without a write); dry_run stores a
  // report and changes no data, so it needs no confirmation; run and rollback change the areas of the
  // whole festival and are confirmed, their preview reads the runs (merge_run_id, plan_hash, blocks).
  // Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in development-only.ts.
  "cai.event.44.area_merge": action({ action_id: "cai.event.44.area_merge", domain: "event", source_action: "area-merge status|dry-run|run|rollback|compare", operations: [
    op({ name: "status", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", AREA_MERGE)] }),
    op({ name: "dry_run", risk: "reversible_write", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("POST", "event", `${AREA_MERGE}/dry-run`)] }),
    op({ name: "run", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", AREA_MERGE, "preflight"), route("POST", "event", `${AREA_MERGE}/run`)] }),
    op({ name: "rollback", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", AREA_MERGE, "preflight"), route("POST", "event", `${AREA_MERGE}/rollback`)] }),
    op({ name: "compare", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("POST", "event", `${AREA_MERGE}/compare`, "read")] }),
  ] }),
  // Deleting a festival day or an event with all its days (contract event-loeschen v1 § 2.1, § 7). Stage 1 builds
  // only preview: the event-service's dry run stores a report and deletes nothing, so it is a reversible write
  // without a confirmation (§ 7). The service checks manage_events (§ 2.6); the event is read first and must
  // belong to the selected club. run, status, deleted_list and restore follow in stage 2.
  // Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in development-only.ts.
  "cai.event.45.event_delete": action({ action_id: "cai.event.45.event_delete", domain: "event", source_action: "event-delete preview", operations: [
    op({ name: "preview", risk: "reversible_write", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("POST", "event", "/events/{event_id}/deletion/dry-run")] }),
  ] }),
  // The announcement of the festival lead to the helpers (contract festival-announcement v1.1 § 2, § 8, accepted for
  // DEV only 2026-12-14). announce asks the event-service for its preview (§ 2.6: count, circle, push; it stores only
  // the preview and sends nothing) and shows it with the confirmation; only the confirmation sends (§ 2.1.1) with the
  // bound vorschau_id. list (festival lead) carries the read count as a number only (§ 2.4.1, § 2.7); mine is the
  // person's own announcements. The service checks the rights; the festival is read first and must belong to the club.
  // Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in development-only.ts.
  "cai.event.46.announce": action({ action_id: "cai.event.46.announce", domain: "event", source_action: "announce|list|mine", operations: [
    op({ name: "announce", risk: "critical_write", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("POST", "event", "/events/{event_id}/announcements/vorschau", "preflight"), route("POST", "event", "/events/{event_id}/announcements")] }),
    op({ name: "list", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/announcements")] }),
    op({ name: "mine", permissions: policy([]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/announcements/mine")] }),
  ] }),
  // Supply requests of a festival (contract festival-announcement v1.1 § 6, § 8, DEV only). The rights are the
  // service's (§ 6.2: staff-check of the area to report, supply right or festival lead to list and act, re-checked on
  // every call), so no club role is asked here. Reports and the three state changes carry no confirmation: they are
  // the work at the bar and the festival office; every change sends the version it read (§ 6.6). A state change
  // names its festival; the request must be in that festival's list before the write.
  "cai.event.47.supply_requests": action({ action_id: "cai.event.47.supply_requests", domain: "event", source_action: "supply-requests list|mine|report|uebernehmen|gebracht|zurueckgeben", operations: [
    op({ name: "list", permissions: policy([]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/supply-requests")] }),
    op({ name: "mine", permissions: policy([]), routes: [...AREA_CLUB_PREFLIGHT, route("GET", "event", "/events/areas/{area_id}/supply-requests/mine")] }),
    op({ name: "report", risk: "reversible_write", permissions: policy([]), routes: [...AREA_CLUB_PREFLIGHT, route("POST", "event", "/events/areas/{area_id}/supply-requests")] }),
    ...(["uebernehmen", "gebracht", "zurueckgeben"] as const).map((name) => op({ name, risk: "reversible_write", permissions: policy([]), routes: [
      route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/supply-requests", "preflight"),
      route("POST", "event", `/events/supply-requests/{request_id}/${name}`),
    ] })),
  ] }),
  // The setup state of a festival and "eingerichtet" (contract festival-setup v1 § 2, § 4, § 6, accepted 2026-12-15,
  // DEV only). The event-service computes every state and checks manage_events as club role at the festival root
  // (§ 1 Nr. 3); the CLI reads the festival first (it must belong to the selected club) and shows § 2 unchanged.
  // The write takes one of the four routes of § 4 and reads back over the read route (§ 6, FS-A6). Resetting
  // "eingerichtet" exists in v1 only here and brings the setup list back for every planner: it is confirmed
  // (tool-sets.ts CONFIRMS_WHEN); setting it and skipping a step are not. Released on DEV only (development-only.ts).
  "cai.event.48.festival_setup": action({ action_id: "cai.event.48.festival_setup", domain: "event", source_action: "festival-setup", operations: [
    op({ name: "festival_setup", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", FESTIVAL_SETUP_ROUTE)] }),
  ] }),
  "cai.event.49.festival_setup_set": action({ action_id: "cai.event.49.festival_setup_set", domain: "event", source_action: "festival-setup eingerichtet|uebersprungen", operations: [
    op({ name: "eingerichtet", risk: "critical_write", routes: [
      route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"),
      route("PUT", "event", `${FESTIVAL_SETUP_ROUTE}/eingerichtet`), route("DELETE", "event", `${FESTIVAL_SETUP_ROUTE}/eingerichtet`),
      route("GET", "event", FESTIVAL_SETUP_ROUTE, "read"),
    ] }),
    op({ name: "uebersprungen", risk: "reversible_write", routes: [
      route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"),
      route("PUT", "event", `${FESTIVAL_SETUP_ROUTE}/schritte/{schritt}/uebersprungen`), route("DELETE", "event", `${FESTIVAL_SETUP_ROUTE}/schritte/{schritt}/uebersprungen`),
      route("GET", "event", FESTIVAL_SETUP_ROUTE, "read"),
    ] }),
  ] }),
  // The festival lead of a festival (contract festival-setup v2 § 2.3, § 2.4, § 4, accepted 2026-12-15, DEV only): get
  // reads it (manage_events), set names one or two members (manage_events and the club-wide view_members, § 2.4) and
  // reads back over the read route (FS-A6). The naming grants no right. Released on DEV only (development-only.ts).
  "cai.event.50.festival_lead": action({ action_id: "cai.event.50.festival_lead", domain: "event", source_action: "festival-lead get|set", operations: [
    op({ name: "get", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", FESTIVAL_LEAD_ROUTE)] }),
    op({ name: "set", risk: "reversible_write", permissions: policy(["manage_events", "view_members"]), routes: [
      route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"),
      route("PUT", "event", FESTIVAL_LEAD_ROUTE),
      route("GET", "event", FESTIVAL_LEAD_ROUTE, "read"),
    ] }),
  ] }),
  // The short address and the preview of an event (contract event-kurzadresse v1 § 4, § 4.9, accepted 2026-12-19, DEV
  // only). The service checks manage_events at the event and the club guard; the event is read first and must belong to
  // the selected club. show and check read (check writes nothing); set is confirmed: the preview shows what a messenger
  // will show (§ 4.3 Nr. 4) and only the confirmation sends `preview_confirmed: true`; delete takes the address back
  // (reversible); releasing a former name is confirmed (§ 3.5 Nr. 5). Released on DEV only (development-only.ts).
  "cai.event.51.public_address": action({ action_id: "cai.event.51.public_address", domain: "event", source_action: "public-address show|check|set|delete|release", operations: [
    op({ name: "show", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", PUBLIC_ADDRESS_ROUTE)] }),
    op({ name: "check", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("POST", "event", `${PUBLIC_ADDRESS_ROUTE}/check`, "read")] }),
    op({ name: "set", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("POST", "event", `${PUBLIC_ADDRESS_ROUTE}/check`, "preflight"), route("PUT", "event", PUBLIC_ADDRESS_ROUTE)] }),
    op({ name: "delete", risk: "reversible_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("DELETE", "event", PUBLIC_ADDRESS_ROUTE)] }),
    op({ name: "release_former_path", risk: "critical_write", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("DELETE", "event", `${PUBLIC_ADDRESS_ROUTE}/former/path/{name}`)] }),
    op({ name: "release_former_subpage", risk: "critical_write", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("DELETE", "event", `${PUBLIC_ADDRESS_ROUTE}/former/subpage/{key}/{name}`)] }),
  ] }),
  // Publications from Comvenio Studio (contract publication v1 § 7, v2 § 3, § 5.3, § 8, § 13; accepted for DEV only).
  // The service checks manage_events from a club role at the event's department, without the operator bypass (§ 7.1);
  // the event is read first and must belong to the selected club. confirm, reject and withdraw are confirmed (v1 § 7.6);
  // confirm and withdraw change the public page (comvenio_public). No action for review decisions (v2 § 7.5).
  // Released on DEV only (development-only.ts).
  "cai.event.52.studio_publication_list": action({ action_id: "cai.event.52.studio_publication_list", domain: "event", source_action: "studio-publication list", operations: [
    op({ name: "list", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", STUDIO_PUBLICATIONS)] }),
  ] }),
  "cai.event.53.studio_publication_show": action({ action_id: "cai.event.53.studio_publication_show", domain: "event", source_action: "studio-publication show", operations: [
    op({ name: "show", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", STUDIO_PUBLICATION), route("GET", "event", `${STUDIO_PUBLICATIONS}/output`)] }),
  ] }),
  "cai.event.54.studio_publication_preview": action({ action_id: "cai.event.54.studio_publication_preview", domain: "event", source_action: "studio-publication preview", operations: [
    op({ name: "preview", risk: "reversible_write", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("POST", "event", `${STUDIO_PUBLICATION}/preview`)] }),
  ] }),
  "cai.event.55.studio_publication_confirm": action({ action_id: "cai.event.55.studio_publication_confirm", domain: "event", source_action: "studio-publication confirm", operations: [
    op({ name: "confirm", risk: "critical_write", effect: "comvenio_public", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", STUDIO_PUBLICATION, "preflight"), route("POST", "event", `${STUDIO_PUBLICATION}/confirm`)] }),
  ] }),
  "cai.event.56.studio_publication_reject": action({ action_id: "cai.event.56.studio_publication_reject", domain: "event", source_action: "studio-publication reject", operations: [
    op({ name: "reject", risk: "critical_write", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", STUDIO_PUBLICATION, "preflight"), route("POST", "event", `${STUDIO_PUBLICATION}/reject`)] }),
  ] }),
  "cai.event.57.studio_publication_withdraw": action({ action_id: "cai.event.57.studio_publication_withdraw", domain: "event", source_action: "studio-publication withdraw", operations: [
    op({ name: "withdraw", risk: "critical_write", effect: "comvenio_public", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", STUDIO_PUBLICATION, "preflight"), route("POST", "event", `${STUDIO_PUBLICATION}/withdraw`)] }),
  ] }),
  // The emergency brake "Mitmachen pausieren" of a festival (guest-feed v2.1 § 2): get reads the value of
  // the festival (a festival day follows it), set pulls it at once and lets it go only after a confirmation
  // (tool-sets.ts CONFIRMS_WHEN). Its own route; never a write of the event's feature_profile.
  // Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in development-only.ts.
  "cai.event.43.live_pause": action({ action_id: "cai.event.43.live_pause", domain: "event", source_action: "live-pause get|set", operations: [
    op({ name: "get", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{parent_event_id}", "preflight")] }),
    op({ name: "set", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("PUT", "event", "/events/{event_id}/live-pause")] }),
  ] }),
  // Image of a moment (homepage-datenanker v1.3 § 1.9): the guest-feed upload of the content-service
  // takes only an image with a ticket of the message-service (guest-feed-approval v1 § 2). A job
  // reads the event (selected club), asks for the ticket as the signed-in person, consumes the clean
  // connector file and uploads it; the file id then goes into cai.event.36 post within 60 minutes.
  // Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in domain-runtime.ts.
  "cai.event.37.feed_image_upload": action({ action_id: "cai.event.37.feed_image_upload", domain: "event", source_action: "feed image-upload", operations: [
    op({ name: "upload", scopes: ["event.write", "files.import", "files.write"], risk: "reversible_write", job: true, routes: [
      route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"),
      route("POST", "message", "/public/event-feed/{event_id}/upload-ticket"),
      route("POST", "content", "/public/event-feed/{event_id}/upload"),
    ] }),
  ] }),
  // The public anchor sources of the festival page (homepage-datenanker v1.3 § 1), read through the
  // public routes the page reads, to check on DEV what a guest sees. Every operation names an event
  // of the selected club. Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in domain-runtime.ts.
  "cai.event.38.public_anchor_sources": action({ action_id: "cai.event.38.public_anchor_sources", domain: "event", source_action: "public anchor sources", operations: [
    anchorSource("areas", "/public/events/{event_id}/areas"),
    anchorSource("area", "/public/events/{event_id}/areas/{area_id}"),
    anchorSource("area_hours", "/public/events/{event_id}/areas/{area_id}/hours"),
    // As the page's programme anchor: on a festival with published days the programmes of the days
    // (each read under the day's own id), else the event's own programme.
    op({ name: "program", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/public/events/{event_id}/children"), route("GET", "event", "/public/events/{event_id}/program-items")] }),
    anchorSource("sponsor_links", "/public/events/{event_id}/sponsor-links"),
    anchorSource("festival_days", "/public/events/{event_id}/children"),
    anchorSource("festival", "/public/events/{event_id}/festival"),
    anchorSource("news", "/public/events/{event_id}/news", "content"),
    anchorSource("news_article", "/public/events/{event_id}/news/{news_id}", "content"),
    anchorSource("moments", "/public/event-feed/{event_id}/anker", "message"),
    // The public cards (catering v4 § 7, lageplan-3d v2 § 4.4): age_group, deposit, sold_out, allergens_confirmed.
    anchorSource("menus", "/menu/events/{event_id}/public-menus", "supply"),
    // event-live-status v1 § 5: the status the page reads, at the service clock (no moment from outside).
    anchorSource("live", "/public/events/{event_id}/live"),
    // event-seite-geruest v5 § 1: the areas open on one festival day (event_id = the published festival day).
    anchorSource("festival_day_areas", "/public/events/{event_id}/festtag-bereiche"),
  ] }),
  // The club's festival requests (contract event-anfrage v1 § 3.3, § 3.6, § 4.4; v1.2 § 1.1, § 4):
  // the routes of the page "Festanfragen", bound to the selected club by the path. The service
  // decides per row (manage_events club-wide or in the row's department of receipt; take_over also
  // manage_sponsors in the target department) and answers an unreadable, foreign or due row with
  // 404, never 403. A repeat of status with the same idempotency key first reads the list under the
  // current rights and answers an error instead of the stored result when the row is gone (§ 4).
  // No event read first: the page works without the planner and after the event was deleted (§ 3.3). take_over removes the
  // content of the request for good (§ 4.4 Nr. 4); delete makes it unreachable for the club at
  // once (§ 4.1, § 4.2): both are confirmed, and their preview reads the list to name the request
  // without its content. Correction (§ 3.6 berichtigung) is not offered. Released on DEV only:
  // DEVELOPMENT_RELEASED_ACTION_IDS in development-only.ts.
  "cai.event.39.festival_requests": action({ action_id: "cai.event.39.festival_requests", domain: "event", source_action: "festival-requests list|status|take-over|delete", operations: [
    op({ name: "list", permissions: FESTIVAL_REQUEST_POLICY, routes: [route("GET", "club", FESTIVAL_REQUESTS)] }),
    op({ name: "status", risk: "reversible_write", permissions: FESTIVAL_REQUEST_POLICY, routes: [route("GET", "club", FESTIVAL_REQUESTS, "preflight"), route("PATCH", "club", `${FESTIVAL_REQUESTS}/{anfrage_id}`)] }),
    op({ name: "take_over", risk: "critical_write", permissions: FESTIVAL_REQUEST_TAKE_OVER_POLICY, routes: [route("GET", "club", FESTIVAL_REQUESTS, "preflight"), route("POST", "club", `${FESTIVAL_REQUESTS}/{anfrage_id}/uebernehmen`)] }),
    op({ name: "delete", risk: "critical_write", permissions: FESTIVAL_REQUEST_POLICY, routes: [route("GET", "club", FESTIVAL_REQUESTS, "preflight"), route("DELETE", "club", `${FESTIVAL_REQUESTS}/{anfrage_id}`)] }),
  ] }),
  // The festival's overview for the planner's festival square (contract festival-overview v1 § 2,
  // § 8, accepted by Tom 2026-12-11): the event-service computes it, the CLI shows the answer of
  // § 2.2 unchanged. The service answers only with manage_events as club role (§ 2.1); the event is
  // read first and must belong to the selected club. Released on DEV only (development-only.ts).
  "cai.event.41.festival_overview": action({ action_id: "cai.event.41.festival_overview", domain: "event", source_action: "festival-overview", operations: [
    op({ name: "festival_overview", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/festival-overview")] }),
    // v1.1 § 4, § 8: the contacts in the operation for the member of the club (no planner right: the service
    // answers every active member, a number only with the person's release and an own confirmed shift).
    op({ name: "einsatz_kontakte", permissions: policy(["view_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/einsatz-kontakte")] }),
    // v1 § 4: the next two festivals of the selected club for its calendar; the path names the club, no event is read.
    op({ name: "festival_hints", permissions: policy(["view_events"]), routes: [route("GET", "event", "/events/club/{club_id}/festival-hints")] }),
  ] }),
  // Festival roles with consent per purpose (event-festival-public-sections v3 § 1.4). set replaces the
  // whole list (roles left out are removed), names persons on the public page and in the 3D plan, so it
  // is confirmed. Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in development-only.ts.
  "cai.event.40.festival_roles": action({ action_id: "cai.event.40.festival_roles", domain: "event", source_action: "festival-roles get|set", operations: [
    op({ name: "get", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/festival-roles")] }),
    // festival-roles v1 § 6: a set that names role_type_id reads the types first; the preview reads the
    // stored roles to name a new person on a known row (§ 2.2).
    op({ name: "set", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", FESTIVAL_ROLE_TYPES, "preflight"), route("GET", "event", "/events/{event_id}/festival-roles", "preflight"), route("PUT", "event", "/events/{event_id}/festival-roles")] }),
  ] }),
  // Festival role types and club templates (contract festival-roles v1 § 3.1-3.3, § 10.2-10.5). The types
  // of a festival show publicly (labels, plural, short label, head line), so set is confirmed; templates are
  // proposals of the club without effect on any festival, confirmed as a replacement of the whole list.
  // templates_* work on the club of the sign-in only (§ 10.4). Renaming a type with consented persons needs
  // no further question (question 2, Tom 2026-12-11). Released on DEV only (development-only.ts).
  "cai.event.42.festival_role_types": action({ action_id: "cai.event.42.festival_role_types", domain: "event", source_action: "festival-role-types get|set|suggestions|templates-get|templates-set", operations: [
    op({ name: "get", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", FESTIVAL_ROLE_TYPES)] }),
    op({ name: "set", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", FESTIVAL_ROLE_TYPES, "preflight"), route("PUT", "event", FESTIVAL_ROLE_TYPES)] }),
    op({ name: "suggestions", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", `${FESTIVAL_ROLE_TYPES}/suggestions`)] }),
    op({ name: "templates_get", permissions: policy(["manage_events"]), routes: [route("GET", "event", FESTIVAL_ROLE_TEMPLATES)] }),
    op({ name: "templates_set", risk: "critical_write", routes: [route("GET", "event", FESTIVAL_ROLE_TEMPLATES, "preflight"), route("PUT", "event", FESTIVAL_ROLE_TEMPLATES)] }),
  ] }),
  "cai.event.28.menu_list_assign_unassign": action({ action_id: "cai.event.28.menu_list_assign_unassign", domain: "event", source_action: "menu list|assign|unassign", operations: [read("list", "/menu/events/{event_id}/menus", "supply"), hostWrite("assign", "POST", "/menu/events/menus", "reversible_write", "supply"), write("unassign", "DELETE", "/menu/events/menus/{event_menu_id}", "critical_write", "supply"),
    // lageplan-3d v2 § 4.4, menu-sold-out-staff v1 § 3.1, § 5: "heute aus" per item of an event
    // card over the switch route; public on the festival page, so confirmed. The card must belong to
    // the named event of the selected club (handlers.ts eventMenuOfEvent).
    op({ name: "sold_out", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "supply", "/menu/events/{event_id}/menus", "preflight"), route("PUT", "supply", "/menu/events/menus/{event_menu_id}/sold-out/{menu_item_id}")] }),
    // festival-areas v1 § 4.2, § 4.3, § 8: the card rule of an area on one festival day (event_id = the day), public on the
    // festival page, so confirmed; the planner route reads the effective cards of a day (or of the festival).
    op({ name: "day_rule", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("PUT", "supply", "/menu/events/{event_id}/areas/{event_area_id}/menu-rule")] }),
    op({ name: "day_rule_reset", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("DELETE", "supply", "/menu/events/{event_id}/areas/{event_area_id}/menu-rule")] }),
    op({ name: "day_rule_show", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "supply", "/menu/events/{event_id}/areas/{event_area_id}/effective-menus")] }),
    // menu-sold-out-staff v1.1 § 2: the cards of one area as its bar staff sees them. The right is the service's own (the
    // planner, the area's lead during the event, a confirmed shift there now), so no club role is asked here; the service
    // binds the area to the club of the query.
    op({ name: "staff_menus", permissions: policy([]), routes: [route("GET", "supply", "/menu/events/areas/{event_area_id}/staff-menus")] })] }),
  // Contracts event-festival-guest-clubs v1 § 7/§ 10.13, event-festival-public-sections v1 and
  // event-festival-checklist v1 § 5 (accepted by Tom 2026-12-06). Invitations send a mail to
  // external clubs, so invite and resend need a confirmation; cancel is final.
  "cai.event.29.guest_club_list_invite_resend_update_cancel_respond": action({ action_id: "cai.event.29.guest_club_list_invite_resend_update_cancel_respond", domain: "event", source_action: "guest-club list|mine|invite|resend|update|cancel|respond", operations: [op({ name: "list", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("GET", "event", "/events/{event_id}/guest-clubs")] }), op({ name: "invite", risk: "critical_write", effect: "third_party", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("GET", "club", "/friendships/check", "preflight"), route("POST", "event", "/events/{event_id}/guest-clubs")] }), op({ name: "resend", risk: "critical_write", effect: "third_party", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("POST", "event", "/events/{event_id}/guest-clubs/{guest_club_id}/resend")] }), op({ name: "update", risk: "reversible_write", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("GET", "event", "/events/{event_id}/guest-clubs", "preflight"), route("PATCH", "event", "/events/{event_id}/guest-clubs/{guest_club_id}")] }), write("cancel", "DELETE", "/events/{event_id}/guest-clubs/{guest_club_id}", "critical_write"), op({ name: "respond", risk: "reversible_write", routes: [route("GET", "event", "/events/{event_id}/guest-clubs/mine", "preflight"), route("POST", "event", "/events/{event_id}/guest-clubs/{guest_club_id}/respond")] }), op({ name: "mine", scopes: EVENT_READ, permissions: policy(["manage_events"]), routes: [route("GET", "event", "/events/{event_id}/guest-clubs/mine")] }), op({ name: "withdraw", risk: "reversible_write", routes: [route("GET", "event", "/events/{event_id}/guest-clubs/mine", "preflight"), route("POST", "event", "/events/{event_id}/guest-clubs/{guest_club_id}/consent")] }),
    // event-festival-guest-clubs v6 § 11 (accepted for DEV only, Tom 2026-12-11): planner operations without any
    // code. No letter-code and no route with X-Guest-Club-Token: a code never passes the CLI (GQ-A4). Every write
    // reads the capabilities first (§ 6.7) and stops with "Dienst zu alt" on an older service.
    ...GUEST_CLUB_V6_OPERATIONS, ...GUEST_CLUB_OWN_OPERATIONS] }),
  // public-sections v4 § 4: a set that names assembly fields reads the capabilities of the festival first.
  "cai.event.30.parade_get_set_export": action({ action_id: "cai.event.30.parade_get_set_export", domain: "event", source_action: "parade get|set|export", operations: [read("get", "/events/{event_id}/parade"), op({ name: "set", risk: "critical_write", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), GUEST_CAPABILITIES_PREFLIGHT, route("PUT", "event", "/events/{event_id}/parade")] }), read("export", "/events/{event_id}/parade/export")] }),
  "cai.event.31.festival_kinds_profile_template_apply": action({ action_id: "cai.event.31.festival_kinds_profile_template_apply", domain: "event", source_action: "festival kinds|profile|profile-set|template-apply", operations: [read("kinds", "/festival-kinds"), read("profile", "/events/{event_id}/festival-profile"), op({ name: "profile_set", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("PUT", "event", "/events/{event_id}/festival-profile")] }), write("template_apply", "POST", "/events/{event_id}/festival-template/apply", "critical_write"),
    // event-festival-checklist § 8.2: "Fristen abgleichen", the pending shift of the checklist dates is sent once more.
    // The profile is read first: the write's own 404 does not say what is missing.
    op({ name: "checklist_sync", risk: "reversible_write", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/festival-profile", "preflight"), route("POST", "event", "/events/{event_id}/festival-checklist/sync")] })] }),

  // Festival catering, stage A (contracts event-festival-catering v1 § 7, § 10.15, § 10.22 and v2,
  // accepted by Tom 2026-12-07). Every planner route first reads the festival (day) and checks
  // that it belongs to the selected club (codex CLI catering, finding 3). Replacing the catalogue or the own groups and assigning tables
  // need a confirmation; every confirmed operation declares GET /events/{event_id} as preflight
  // (lesson of simulation S3). The guest club's own meal report is confirmed too: its preview
  // shows the privacy statement at the meal note (catering v2 § 1.2) before anything is sent.
  // Stage B (contract event-festival-catering-supply v1, § 13 before § 12 before § 0-11): dish
  // search, allergen release (confirmed: guests see it), the festival's shopping list (preview as
  // dry_run read, generation confirmed, tick off reversible). The dry_run goes by POST but writes
  // nothing; it needs the planner's right like the generation (usage_batch is the precedent).
  "cai.event.32.meal_get_set_orders_summary_export_order": action({ action_id: "cai.event.32.meal_get_set_orders_summary_export_order", domain: "event", source_action: "meal get|set|orders|summary|export|order|host-order|menu-search|allergen-release|shopping", operations: [
    op({ name: "get", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("GET", "event", "/events/{event_id}/meals")] }),
    // catering v4.2 § 4: a set that names the service fields reads the capabilities first.
    op({ name: "set", risk: "critical_write", routes: [route("GET", "event", "/events/{event_id}", "preflight"), GUEST_CAPABILITIES_PREFLIGHT, route("PUT", "event", "/events/{event_id}/meals")] }),
    op({ name: "orders", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("GET", "event", "/events/{event_id}/meals/orders")] }),
    op({ name: "summary", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("GET", "event", "/events/{event_id}/meals/summary")] }),
    op({ name: "export", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("GET", "event", "/events/{event_id}/meals/{meal_id}/export")] }),
    op({ name: "order", risk: "critical_write", routes: [route("GET", "event", "/events/{event_id}/guest-clubs/mine", "preflight"), route("POST", "event", "/events/{event_id}/guest-clubs/{guest_club_id}/meal-orders")] }),
    op({ name: "host_order", risk: "reversible_write", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("PUT", "event", "/events/{event_id}/guest-clubs/{guest_club_id}/meal-orders")] }),
    op({ name: "menu_search", permissions: policy(["manage_events"]), routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("GET", "event", "/events/{event_id}/meals/menu-items")] }),
    op({ name: "allergen_release", risk: "critical_write", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("PUT", "event", "/events/{event_id}/meals/options/{option_id}/allergen-release")] }),
    op({ name: "shopping_preview", permissions: policy(["manage_events"]), routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("POST", "event", "/events/{event_id}/meals/shopping-list", "read")] }),
    op({ name: "shopping_generate", risk: "critical_write", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("POST", "event", "/events/{event_id}/meals/shopping-list")] }),
    op({ name: "shopping_get", permissions: policy(["manage_events"]), routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("GET", "event", "/events/{event_id}/meals/shopping-list")] }),
    op({ name: "shopping_check", risk: "reversible_write", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("PATCH", "event", "/events/{event_id}/meals/shopping-list/items/{item_id}")] }),
  ] }),
  "cai.event.33.own_group_get_set": action({ action_id: "cai.event.33.own_group_get_set", domain: "event", source_action: "own-group get|set", operations: [
    op({ name: "get", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("GET", "event", "/events/{event_id}/own-groups")] }),
    // A group with public_on_map shows its name on the public seating plan (catering v1 § 12.5).
    op({ name: "set", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("PUT", "event", "/events/{event_id}/own-groups")] }),
  ] }),
  // event_id is the festival day (catering v1 § 10.22), so the preflight reads the day. release
  // frees tables of parties that need none (catering v3 § 2.2): all or none, on the read
  // suggestion, and it takes names off the public seating plan, so it is confirmed too.
  "cai.event.34.table_suggest_confirm": action({ action_id: "cai.event.34.table_suggest_confirm", domain: "event", source_action: "table suggest|confirm|release", operations: [
    op({ name: "suggest", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("GET", "event", "/events/{event_id}/table-suggestion")] }),
    op({ name: "confirm", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("POST", "event", "/events/{event_id}/table-suggestion/confirm")] }),
    op({ name: "release", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", "/events/{event_id}", "preflight"), route("POST", "event", "/events/{event_id}/table-suggestion/release")] }),
  ] }),
  // Free event page (contract event-seite-geruest v1 § 8, v1.1). The service answers the
  // skeleton only with manage_events, also on show. set, mode and delete carry the caller's
  // expected_etag (never a version read by the CLI itself). preview writes a state readable
  // without login by whoever holds the link (§ 6): a write under the idempotency key, whose kept
  // result leaves out the link with the one-time token (domain-runtime STORED_RESULT, codex
  // round finding 2). Its effect stays comvenio_private: only who holds the link with its
  // unguessable token reads the preview (noindex, no-store), nobody finds it on the public page;
  // a public effect would demand a confirmation for every preview (catalog rule), which the
  // contract does not ask for. preview_revoke deletes one preview at once,
  // or every preview of the event when no preview_id is given (v2 § 11.5).
  // Released on DEV only (§ 9.5): DEVELOPMENT_RELEASED_ACTION_IDS in domain-runtime.ts.
  // v4 stage 3 (§ 5, § 6 E8): the menu template and the design theme of a file of the club storage.
  // Both change the public page at once (the service invalidates its design topic), so they are
  // confirmed like set; the service takes them only once stage 3 is switched on.
  "cai.event.35.page_scaffold": action({ action_id: "cai.event.35.page_scaffold", domain: "event", source_action: "page-scaffold show|set|mode|delete|preview|preview-revoke|menu-template show|set|delete|theme-take-over", operations: [
    op({ name: "show", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/page-scaffold")] }),
    op({ name: "set", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("PUT", "event", "/events/{event_id}/page-scaffold")] }),
    op({ name: "mode", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("PATCH", "event", "/events/{event_id}/page-scaffold/mode")] }),
    op({ name: "delete", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("DELETE", "event", "/events/{event_id}/page-scaffold")] }),
    op({ name: "preview", risk: "reversible_write", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("POST", "event", "/events/{event_id}/page-scaffold/preview")] }),
    op({ name: "preview_revoke", risk: "reversible_write", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("DELETE", "event", "/events/{event_id}/page-scaffold/previews"), route("DELETE", "event", "/events/{event_id}/page-scaffold/preview/{preview_id}")] }),
    op({ name: "menu_template_show", permissions: policy(["manage_events"]), routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("GET", "event", "/events/{event_id}/menu-template")] }),
    op({ name: "menu_template_set", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("PUT", "event", "/events/{event_id}/menu-template")] }),
    op({ name: "menu_template_delete", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("DELETE", "event", "/events/{event_id}/menu-template")] }),
    op({ name: "theme_take_over", risk: "critical_write", effect: "comvenio_public", routes: [route("GET", "event", EVENT_CLUB_PREFLIGHT, "preflight"), route("POST", "event", "/events/{event_id}/design/thema")] }),
  ] }),

  "cai.plan.01.list": action({ action_id: "cai.plan.01.list", domain: "plan", source_action: "list", operations: [read("list", "/events/{event_id}/map-plans")] }),
  "cai.plan.02.show": action({ action_id: "cai.plan.02.show", domain: "plan", source_action: "show", operations: [read("show", "/events/map-plans/{plan_id}/map")] }),
  "cai.plan.03.create": action({ action_id: "cai.plan.03.create", domain: "plan", source_action: "create", operations: [write("create", "POST", "/events/{event_id}/map-plans")] }),
  // update reads the plan back after a write of public_stand_date (homepage-datenanker v1.5 § 7, § 9 step 4).
  "cai.plan.04.update": action({ action_id: "cai.plan.04.update", domain: "plan", source_action: "update", operations: [op({ name: "update", risk: "reversible_write", routes: [route("PATCH", "event", "/events/map-plans/{plan_id}"), route("GET", "event", "/events/map-plans/{plan_id}/map")] })] }),
  "cai.plan.05.delete": action({ action_id: "cai.plan.05.delete", domain: "plan", source_action: "delete", operations: [write("delete", "DELETE", "/events/map-plans/{plan_id}", "critical_write")] }),
  "cai.plan.06.zone_list_create_update_delete_link_unlink": action({ action_id: "cai.plan.06.zone_list_create_update_delete_link_unlink", domain: "plan", source_action: "zone list|create|update|delete|link|unlink", operations: [read("list", "/events/map-plans/{plan_id}/map"), write("create", "POST", "/events/map-zones"), write("update", "PATCH", "/events/map-zones/{zone_id}"), write("delete", "DELETE", "/events/map-zones/{zone_id}", "critical_write"), write("link", "POST", "/events/map-zones/{zone_id}/areas"), write("unlink", "DELETE", "/events/map-zones/{zone_id}/areas/{area_id}", "critical_write")] }),
  "cai.plan.07.table_create_duplicate_update_delete": action({ action_id: "cai.plan.07.table_create_duplicate_update_delete", domain: "plan", source_action: "table create|duplicate|update|delete", operations: [write("create", "POST", "/events/tables"), write("duplicate", "POST", "/events/tables/{table_id}/duplicate"), write("update", "PATCH", "/events/tables/{table_id}"), write("delete", "DELETE", "/events/tables/{table_id}", "critical_write")] }),
  // is_public (contract event-lageplan-marker-sichtbarkeit v1 § 4.2): before writing it, create reads the
  // planner aggregate (marker_visibility) and update reads the marker; an older service is refused, nothing written.
  "cai.plan.08.marker_create_update_delete": action({ action_id: "cai.plan.08.marker_create_update_delete", domain: "plan", source_action: "marker create|update|delete", operations: [
    op({ name: "create", risk: "reversible_write", routes: [route("GET", "event", "/events/map-plans/{plan_id}/map", "preflight"), route("GET", "event", "/events/{event_id}/map", "preflight"), route("POST", "event", "/events/map-markers")] }),
    op({ name: "update", risk: "reversible_write", routes: [route("GET", "event", "/events/map-markers/{marker_id}", "preflight"), route("PATCH", "event", "/events/map-markers/{marker_id}")] }),
    write("delete", "DELETE", "/events/map-markers/{marker_id}", "critical_write"),
  ] }),
  "cai.plan.09.guest_list_add_update_delete": action({ action_id: "cai.plan.09.guest_list_add_update_delete", domain: "plan", source_action: "guest list|add|update|delete", operations: [read("list", "/events/{event_id}/guests"), write("add", "POST", "/events/{event_id}/guests"), write("update", "PATCH", "/events/guests/{guest_id}"), write("delete", "DELETE", "/events/guests/{guest_id}", "critical_write")] }),
  "cai.plan.10.detail": action({ action_id: "cai.plan.10.detail", domain: "plan", source_action: "detail", operations: [write("create", "POST", "/events/map-zones/{zone_id}/detail-plan")] }),
  "cai.plan.11.export": action({ action_id: "cai.plan.11.export", domain: "plan", source_action: "export", operations: [op({ name: "export", scopes: ["files.export", "event.read"], permissions: policy(["view_events"]), risk: "critical_write", job: true, routes: [route("GET", "event", "/events/{event_id}/map-plans", "preflight")] })] }),
  "cai.plan.12.illustrate": action({ action_id: "cai.plan.12.illustrate", domain: "plan", source_action: "illustrate", operations: [op({ name: "illustrate", scopes: ["files.export", "event.read"], permissions: policy(["view_events"]), risk: "critical_write", job: true, effect: "third_party", routes: [route("GET", "event", "/events/{event_id}/map-plans", "preflight")] })] }),
  // 3D model of a main plan (contract event-lageplan-3d v1 § 2, § 6). The service answers the
  // model only with manage_events, also on show. set and remove change the public event page.
  // Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in domain-runtime.ts.
  "cai.plan.14.model": action({ action_id: "cai.plan.14.model", domain: "plan", source_action: "model show|set|point|remove", operations: [
    // Every operation binds the plan to the selected club first: its event from the aggregate,
    // then the event's club (handlers.ts planOfClub).
    op({ name: "show", permissions: policy(["manage_events"]), routes: [...planPreflight, route("GET", "event", "/events/map-plans/{plan_id}/model")] }),
    // lageplan-3d v3 § 6.5, § 11: with a surroundings set the writer confirms that origin and north stay, so set reads it first.
    op({ name: "set", risk: "critical_write", effect: "comvenio_public", routes: [...planPreflight, route("GET", "event", "/events/map-plans/{plan_id}/surroundings", "preflight"), route("PUT", "event", "/events/map-plans/{plan_id}/model")] }),
    // lageplan-3d v6.1 § 3: place and group of one point under the version read (If-Match). The preview reads the model
    // and, when a group is named, the public one: a group that becomes public is part of what is confirmed (LP61-A4, E11).
    op({ name: "point_set", risk: "critical_write", effect: "comvenio_public", routes: [...planPreflight, route("GET", "event", "/events/map-plans/{plan_id}/model", "preflight"), route("GET", "event", "/public/map-plans/{plan_id}/model", "preflight"), route("PATCH", "event", "/events/map-plans/{plan_id}/model/points/{area_id}")] }),
    op({ name: "remove", risk: "critical_write", effect: "comvenio_public", routes: [...planPreflight, route("DELETE", "event", "/events/map-plans/{plan_id}/model")] }),
    // lageplan-3d v2 § 1.3, catering v4 § 5: the plan as the public reads it (tent_area_id, tables
    // in the public form), to check on DEV what a guest sees in the tent.
    op({ name: "public_map", routes: [...planPreflight, route("GET", "event", "/public/map-plans/{plan_id}/map")] }),
  ] }),
  // Saalplanung (contract event-festival-catering v4 § 1, § 4, accepted by Tom 2026-12-09, DEV
  // only). Every operation binds the plan to the selected club first (handlers.ts planOfClub);
  // pin and keep_clear also check that the table or zone lies on that plan. Locking is the
  // acceptance point of the layout; unlocking needs a reason and is confirmed.
  // Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in domain-runtime.ts.
  "cai.plan.15.layout": action({ action_id: "cai.plan.15.layout", domain: "plan", source_action: "layout show|lock|unlock|pin|keep-clear", operations: [
    op({ name: "show", permissions: policy(["manage_events"]), routes: [...planPreflight] }),
    op({ name: "lock", risk: "reversible_write", routes: [...planPreflight, route("PATCH", "event", "/events/map-plans/{plan_id}")] }),
    op({ name: "unlock", risk: "critical_write", routes: [...planPreflight, route("PATCH", "event", "/events/map-plans/{plan_id}")] }),
    op({ name: "pin", risk: "reversible_write", routes: [...planPreflight, route("PATCH", "event", "/events/tables/{table_id}")] }),
    op({ name: "keep_clear", risk: "reversible_write", routes: [...planPreflight, route("PATCH", "event", "/events/map-zones/{zone_id}")] }),
  ] }),
  // Surroundings of a main plan (contract event-lageplan-3d v3 § 2, § 11, accepted for DEV only). The
  // service answers them only with manage_events, also on show. set and remove change the public
  // event page; set needs the written confirmation (§ 9.1), create (If-None-Match: *) or the etag read
  // (If-Match). show also reads the model and the festival profile for the warnings of § 11.
  // Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in development-only.ts.
  "cai.plan.16.surroundings": action({ action_id: "cai.plan.16.surroundings", domain: "plan", source_action: "surroundings show|set|remove", operations: [
    op({ name: "show", permissions: policy(["manage_events"]), routes: [...planPreflight, route("GET", "event", "/events/map-plans/{plan_id}/surroundings"), route("GET", "event", "/events/map-plans/{plan_id}/model", "preflight"), route("GET", "event", "/events/{event_id}/festival-profile", "preflight")] }),
    op({ name: "set", risk: "critical_write", effect: "comvenio_public", routes: [...planPreflight, route("PUT", "event", "/events/map-plans/{plan_id}/surroundings")] }),
    op({ name: "remove", risk: "critical_write", effect: "comvenio_public", routes: [...planPreflight, route("DELETE", "event", "/events/map-plans/{plan_id}/surroundings")] }),
  ] }),
  // The club stage of the texts (contract event-copy v1 § 3, § 5.4): a default for all event pages of
  // the club; a text at the festival comes first. club-service routes, manage_club_settings; the club is
  // the one of the sign-in (path). Released on DEV only: DEVELOPMENT_RELEASED_ACTION_IDS in development-only.ts.
  "cai.club.41.event_copy_defaults": action({ action_id: "cai.club.41.event_copy_defaults", domain: "club", source_action: "event-copy-defaults list|set|reset", operations: [
    op({ name: "list", scopes: ["club.read"], permissions: policy(["manage_club_settings"]), routes: [route("GET", "club", "/clubs/{club_id}/event-copy-defaults/eintraege")] }),
    op({ name: "set", scopes: ["admin.write"], permissions: policy(["manage_club_settings"]), risk: "reversible_write", effect: "comvenio_public", routes: [route("PATCH", "club", "/clubs/{club_id}/event-copy-defaults")] }),
    op({ name: "reset", scopes: ["admin.write"], permissions: policy(["manage_club_settings"]), risk: "critical_write", effect: "comvenio_public", routes: [route("POST", "club", "/clubs/{club_id}/event-copy-defaults/zuruecksetzen")] }),
  ] }),
  // The club's Instagram connections (contract fest-social-publishing v1 § 2; event-service). Connecting needs the login
  // at Instagram in the browser and has no operation here. check and disconnect name only the connection, so the club's
  // own list is read first (social-connections.ts). check may end a connection Instagram no longer knows, so it is a
  // write; disconnect also locks the planned posts and is confirmed. Released on DEV only (development-only.ts).
  "cai.club.48.social_connections": action({ action_id: "cai.club.48.social_connections", domain: "club", source_action: "social-connections list|check|disconnect", operations: [
    op({ name: "list", scopes: ["club.read"], permissions: policy(["manage_club_settings"]), routes: [route("GET", "event", SOCIAL_CONNECTIONS_ROUTE)] }),
    op({ name: "check", scopes: ["admin.write"], permissions: policy(["manage_club_settings"]), risk: "reversible_write", routes: [route("GET", "event", SOCIAL_CONNECTIONS_ROUTE, "preflight"), route("POST", "event", "/connections/{connection_id}/test")] }),
    op({ name: "disconnect", scopes: ["admin.write"], permissions: policy(["manage_club_settings"]), risk: "critical_write", routes: [route("GET", "event", SOCIAL_CONNECTIONS_ROUTE, "preflight"), route("DELETE", "event", "/connections/{connection_id}")] }),
  ] }),
  // Sponsor surfaces of a main plan (contract event-lageplan-3d v3.2 § 1, § 6, accepted for DEV only):
  // show reads the surfaces with the links of the festival (root and days) for tier and marking; set
  // replaces the whole list with the written confirmation and the etag of show (If-Match).
  "cai.plan.17.surfaces": action({ action_id: "cai.plan.17.surfaces", domain: "plan", source_action: "surfaces show|set", operations: [
    op({ name: "show", permissions: policy(["manage_events"]), routes: [...planPreflight, route("GET", "event", "/events/map-plans/{plan_id}/surfaces"), route("GET", "event", "/events/{event_id}/sponsor-links", "preflight"), route("GET", "event", "/events/{event_id}/children", "preflight")] }),
    op({ name: "set", risk: "critical_write", effect: "comvenio_public", routes: [...planPreflight, route("PUT", "event", "/events/map-plans/{plan_id}/surfaces")] }),
  ] }),
  "cai.plan.13.compose": action({ action_id: "cai.plan.13.compose", domain: "plan", source_action: "compose", operations: [op({ name: "compose", scopes: ["files.write", "event.write"], permissions: policy(["manage_events"]), risk: "critical_write", job: true, routes: [route("GET", "event", "/events/map-plans/{plan_id}/map", "preflight")] })] }),
});

export function validateK8Definitions(): void {
  if (Object.keys(K8_ACTION_DEFINITIONS).length !== K8_ACTION_IDS.length) {
    throw new Error("K8-Aktionsinventar und Definitionen sind nicht deckungsgleich.");
  }
  for (const actionId of K8_ACTION_IDS) {
    const definition = K8_ACTION_DEFINITIONS[actionId];
    if (!definition || Object.keys(definition.operations).length === 0) throw new Error(`${actionId}: Operationen fehlen.`);
    for (const [name, operation] of Object.entries(definition.operations)) {
      if (name !== operation.operation || operation.backend_routes.length === 0) throw new Error(`${actionId}:${name}: ungültige Branch-Definition.`);
      if (operation.risk_class === "read" && operation.execution_gate !== "inline") throw new Error(`${actionId}:${name}: Read darf kein Write-Gate nutzen.`);
      if (operation.risk_class === "critical_write" && !["event_confirmation", "job"].includes(operation.execution_gate)) throw new Error(`${actionId}:${name}: kritische Aktion ohne Bestätigung/Job.`);
    }
  }
}
