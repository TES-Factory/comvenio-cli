// The DEV-only actions and the fixed DEV upstreams (contract dev-personas-kennwort v1 § 2.3). A
// small module without runtime dependencies: the HTTP context checks it before a bearer token is
// introspected, the domain runtime before an action runs.
import { createHash } from "node:crypto";

/** The MCP tool name of an action id. */
export function actionToolName(actionId: string): string {
  const base = actionId.replace(/^cai\./u, "cv_").replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
  if (base.length <= 64) return base;
  const hash = createHash("sha256").update(actionId).digest("hex").slice(0, 8);
  return `${base.slice(0, 55).replace(/_+$/u, "")}_${hash}`;
}

/**
 * Actions released only on DEV until their services run on PROD: the free event page needs
 * event-service and web-page with contract event-seite-geruest v1 on the environment (§ 9.5).
 * An entry leaves this list with the PROD release, which Tom decides.
 */
// cai.plan.14.model: the 3D site plan, accepted for DEV only (contract event-lageplan-3d v1).
// cai.event.36.feed_…: the event's guest feed (moments), DEV only for the Jagabluat festival page.
// cai.event.37/38: image of a moment and the public anchor sources (homepage-datenanker v1.3), DEV only.
// cai.plan.15.layout, cai.menu.12.allergen_review: Saalplanung (catering v4, lageplan-3d v2), DEV only.
// cai.event.39.festival_requests: the club's festival requests (event-anfrage v1, v1.1: DEV only).
// cai.event.41.festival_overview: the festival's overview (festival-overview v1 § 8, DEV only).
// cai.plan.16.surroundings, cai.event.40.festival_roles: surroundings of the 3D plan, festival roles with
// consent per purpose (lageplan-3d v3, public-sections v3: accepted for DEV only, Tom 2026-12-11).
// cai.club.41.event_copy_defaults: the club stage of the texts of the event pages (event-copy v1 § 5.4, DEV only).
// cai.plan.17.surfaces: sponsors on the surfaces of the 3D plan (lageplan-3d v3.2, accepted for DEV only, Tom 2026-12-11).
// cai.event.42.festival_role_types: role types of a festival and templates of the club (festival-roles v1,
// accepted for DEV only, Tom 2026-12-11).
// cai.event.43.live_pause and the moderation of cai.event.36 (approve with leinwand, leinwand, report_decide):
// guest-feed v2.1, accepted for DEV only (Tom 2026-12-12).
// cai.event.44.area_merge: the merge of the day areas of a festival (festival-areas v1 § 7, § 8, accepted for DEV
// only, 2026-12-11).
// cai.event.45.event_delete: deleting a festival day or an event (event-loeschen v1 § 7, accepted for DEV only, 2026-12-13).
// cai.event.46.announce, cai.event.47.supply_requests: announcements and supply requests of a festival
// (festival-announcement v1.1 § 8, accepted for DEV only, 2026-12-14).
// cai.event.48.festival_setup, cai.event.49.festival_setup_set: festival-setup v1 § 6, accepted 2026-12-15, DEV only.
// cai.task.15.help_offer: "Ich helfe gern", the help offers of a festival (shift-confirmation v1.1 § 7,
// accepted for DEV only, 2026-12-13).
export const DEVELOPMENT_RELEASED_ACTION_IDS: ReadonlySet<string> = new Set([
  "cai.event.35.page_scaffold", "cai.plan.14.model", "cai.event.36.feed_list_post_moderation_approve_reject",
  "cai.event.37.feed_image_upload", "cai.event.38.public_anchor_sources", "cai.event.39.festival_requests",
  "cai.plan.15.layout", "cai.menu.12.allergen_review", "cai.plan.16.surroundings", "cai.event.40.festival_roles",
  "cai.event.41.festival_overview", "cai.club.41.event_copy_defaults",
  "cai.event.42.festival_role_types",
  "cai.plan.17.surfaces",
  "cai.event.43.live_pause",
  "cai.event.44.area_merge",
  "cai.event.45.event_delete",
  "cai.event.46.announce",
  "cai.event.47.supply_requests",
  // festival-setup v1 § 6, accepted 2026-12-15, DEV only.
  "cai.event.48.festival_setup",
  "cai.event.49.festival_setup_set",
  // festival-setup v2 § 2.3, § 2.4, § 4, accepted 2026-12-15, DEV only.
  "cai.event.50.festival_lead",
  // event-kurzadresse v1 § 4.9, accepted 2026-12-19, DEV only (the event-service has it on dev).
  "cai.event.51.public_address",
  // publication v1 § 7.6 and v2 (accepted for DEV only; PROD only after F1-F15, v1 § 18): the club's view of Studio
  // publications. An entry leaves this list with the PROD release of event-service S43, which Tom decides.
  "cai.event.52.studio_publication_list",
  "cai.event.53.studio_publication_show",
  "cai.event.54.studio_publication_preview",
  "cai.event.55.studio_publication_confirm",
  "cai.event.56.studio_publication_reject",
  "cai.event.57.studio_publication_withdraw",
  // comvenio-sign-in v3 § 6, § 9 Nr. 1.5: the club switch for the sign-in with Comvenio Studio; on PROD only
  // with the release of v3 (§ 9 Nr. 7 f.), which Tom decides (2026-12-19).
  "cai.club.45.studio_sign_in_permission_get",
  "cai.club.46.studio_sign_in_permission_set",
  "cai.club.47.studio_sign_in_permission_revoke",
  "cai.task.15.help_offer",
  // advertising-portal v2 § 12 (feature 2026-12-24-1/S8): the marketing-service answers this contract on DEV first. The
  // entries leave this list together, in a pull request of their own, after service and advertising portal with v2 run
  // on PROD (§ 12: the CLI comes last).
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
]);
/**
 * Actions that exist only on DEV (Test-Personas, Tom 2026-12-05): never in the production
 * catalog, never in the provider submissions, never registered on a production connector.
 * The backend route is closed on production as well (auth-service /dev/personas).
 */
export const DEVELOPMENT_ONLY_ACTION_IDS: ReadonlySet<string> = new Set([
  "cai.persona.01.create", "cai.persona.02.list", "cai.persona.03.delete", "cai.persona.04.found_club",
  "cai.persona.05.password", "cai.persona.06.reissue",
  // dev-personas-kennwort v2 § E Nr. 1 (Tom 2026-12-20): birthdate, joining and leaving the test family.
  "cai.persona.07.birthdate", "cai.persona.08.club_join", "cai.persona.09.club_leave",
  ...DEVELOPMENT_RELEASED_ACTION_IDS,
]);

/**
 * The fixed DEV upstreams (contract dev-personas-kennwort v1 § 2.3). COMVENIO_API_BASE_URL and
 * AUTH_SERVICE_BASE_URL can both be overridden; a DEV-only action runs only while both name
 * exactly these addresses, so a connector pointed elsewhere sends nothing for it.
 */
export const DEVELOPMENT_UPSTREAMS = Object.freeze({
  api_base_url: "https://apidev.comvenio.app",
  auth_base_url: "https://apidev.comvenio.app/auth",
});

export type DomainUpstreams = { api_base_url?: string | undefined; auth_base_url?: string | undefined };

export function developmentUpstreamsHold(upstreams: DomainUpstreams | undefined): boolean {
  const exact = (value: string | undefined) => (typeof value === "string" ? value.replace(/\/+$/u, "") : null);
  return exact(upstreams?.api_base_url) === DEVELOPMENT_UPSTREAMS.api_base_url
    && exact(upstreams?.auth_base_url) === DEVELOPMENT_UPSTREAMS.auth_base_url;
}

/** The tool names of the DEV-only actions. */
export const DEVELOPMENT_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([...DEVELOPMENT_ONLY_ACTION_IDS].map(actionToolName));

/**
 * dev-personas-kennwort v2 § B to § D, § E Nr. 3: the auth-service's promised refusals of the persona
 * routes, sent as {"detail": {"code": …}} (some without a message). Only the bare code passes to the
 * caller, never a text beside it; none names a club or another person. They belong to DEV-only
 * actions of the caller's own persona or club.
 */
export const PERSONA_SERVICE_DETAIL_CODES: ReadonlySet<string> = new Set([
  "PERSONA_SELF_ONLY", "PERSONA_CLUB_NOT_ALLOWED", "PERSONA_ONLY", "PERSONA_ROLE_FORBIDDEN", "PERSONA_NOT_FOUND",
  "PERSONA_BIRTHDATE_INVALID", "PERSONA_REQUEST_INVALID", "PERSONA_FAMILY_ONLY", "PERSONA_MEMBER_CONFLICT",
  "PERSONA_HOME_CLUB", "PERSONA_MEMBERSHIP_CHANGED", "PERSONA_NOT_MEMBER", "PERSONA_FOREIGN_MEMBERSHIP",
  // dev-personas-kennwort v2.1 § 2.20 and member-service S7 (503 at the join, handed on unchanged).
  "PERSONA_SCOPE_REQUIRED", "PERSONA_NOT_ACTIVE", "PERSONA_DEPENDENTS_REMAIN", "PERSONA_BINDING_AMBIGUOUS",
  "PERSONA_JOIN_UNFINISHED",
]);

/** The promised persona code at the start of a service detail ("CODE" or "CODE: text"), else null. */
export function personaServiceDetail(detail: unknown): string | null {
  if (typeof detail !== "string") return null;
  const word = detail.split(/[\s(:]/u)[0] ?? "";
  return PERSONA_SERVICE_DETAIL_CODES.has(word) ? word : null;
}
