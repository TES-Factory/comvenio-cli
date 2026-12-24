import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  createParityReport,
  loadReviewInventory,
  validateBackendRoutePermissionAudit,
  type BackendRoutePermissionAudit,
} from "../../tool-catalog/src/index.ts";
import type { CapabilitySnapshot } from "../../auth/src/index.ts";
import type { ComvenioApiClient, ComvenioApiRequest } from "../../comvenio-client/src/index.ts";
import type { JsonValue, OAuthScope, RequestContext } from "../src/index.ts";
import {
  K7_ACTION_DEFINITIONS,
  K7_ACTION_IDS,
  K7_ACTION_SCHEMAS,
  createK7ToolSets,
  type K7ExecutionDependencies,
} from "../../../apps/mcp-server/src/tools/identity-club-member-team-role/index.ts";
import {
  EventConfirmationPolicy,
  K8_ACTION_DEFINITIONS,
  K8_ACTION_IDS,
  K8_ACTION_SCHEMAS,
  K8_EVENT_ACTION_IDS,
  K8_PLAN_ACTION_IDS,
  createK8ToolSets,
  eventDaySegments,
  localDateBoundaryUtc,
  publicCalendarEvent,
  redactEventPlanValue,
  type K8ExecutionDependencies,
} from "../../../apps/mcp-server/src/tools/event-plan/index.ts";
import {
  AgendaActionPolicy,
  K9_ACTION_DEFINITIONS,
  K9_ACTION_IDS,
  K9_ACTION_SCHEMAS,
  K9_MEETING_ACTION_IDS,
  K9_TOURNAMENT_ACTION_IDS,
  TournamentJobPolicy,
  createK9ToolSets,
  stableTournamentMatches,
  type K9ExecutionDependencies,
} from "../../../apps/mcp-server/src/tools/meeting-tournament/index.ts";
import {
  AvailabilityContract,
  BookingConflictPolicy,
  K10_ACTION_DEFINITIONS,
  K10_ACTION_IDS,
  K10_ACTION_SCHEMAS,
  K10_BOOKING_ACTION_IDS,
  K10_OBJECT_ACTION_IDS,
  K10_TASK_ACTION_IDS,
  availabilityRequestsForMutation,
  createK10ToolSets,
  minimizeGuestStatistics,
  type K10ExecutionDependencies,
  type K10MutationRequest,
} from "../../../apps/mcp-server/src/tools/booking-object-task/index.ts";
import { PublicResponseRedactor } from "../../../apps/mcp-server/src/public/index.ts";
import {
  K11_ACTION_DEFINITIONS,
  K11_ACTION_IDS,
  K11_ACTION_SCHEMAS,
  K11_INGREDIENT_ACTION_IDS,
  K11_INGREDIENT_CATEGORY_ACTION_IDS,
  K11_MENU_ACTION_IDS,
  K11_RECIPE_ACTION_IDS,
  K11_SHOPPING_ACTION_IDS,
  K11_TEMPLATE_ACTION_IDS,
  createK11ToolSets,
  type K11ExecutionDependencies,
} from "../../../apps/mcp-server/src/tools/supply-menu-shopping/index.ts";
import {
  K12_ACTION_DEFINITIONS,
  K12_ACTION_IDS,
  K12_ACTION_SCHEMAS,
  K12_COMMUNITY_ACTION_IDS,
  K12_DATA_ACTION_IDS,
  K12_HOMEPAGE_ACTION_IDS,
  K12_NEWS_ACTION_IDS,
  K12_SCHEMA_ACTION_IDS,
  K12_VERIFY_ACTION_IDS,
  createK12ToolSets,
  type K12ExecutionDependencies,
} from "../../../apps/mcp-server/src/tools/content-homepage-news-data/index.ts";
import {
  K13_ACTION_DEFINITIONS,
  K13_ACTION_SCHEMAS,
  K13_SPONSOR_ACTION_IDS,
  MarketingAssetContract,
  SponsorConfirmationPolicy,
  SponsorToolSet,
  SponsorVisibilityPolicy,
  createK13ToolSet,
  type K13ExecutionDependencies,
} from "../../../apps/mcp-server/src/tools/sponsor-marketing/index.ts";
import {
  K14_ACTION_DEFINITIONS,
  K14_ACTION_SCHEMAS,
  K14_FINANCE_ACTION_IDS,
} from "../../../apps/mcp-server/src/tools/finance/index.ts";
import {
  FULL_CONNECTOR_REPLACEMENTS,
  fullDomainCatalogSummary,
  fullDomainProtectedToolDescriptors,
  fullDomainReviewToolSummaries,
} from "../../../apps/mcp-server/src/domain-runtime.ts";

describe("Comvenio connector inventory contract", () => {
  const inventory = loadReviewInventory();
  const generatedRoot = resolve(import.meta.dir, "../../tool-catalog/generated");

  test("pins the complete 26/303/572 baseline and eight virtual tools", () => {
    expect(inventory.actions.entries).toHaveLength(303);
    expect(new Set(inventory.actions.entries.map((entry) => entry.domain)).size).toBe(26);
    expect(inventory.routes.routes).toHaveLength(572);
    expect(new Set(inventory.routes.routes.map((entry) => entry.source_locator)).size).toBe(572);
    expect(inventory.provider_contract.virtual_tools).toHaveLength(8);
    expect(inventory.actions.entries.filter((entry) => entry.domain === "schema"))
      .toEqual(expect.arrayContaining([expect.objectContaining({ coverage_status: "core-partial" })]));
  });

  test("covers every legacy action by a blocked candidate or exact OAuth replacement", () => {
    const candidateIds = inventory.migration.discovered_candidates
      .map((entry) => entry.legacy_action_id);
    const replacementIds = inventory.migration.oauth_lifecycle_replacements
      .map((entry) => entry.legacy_action_id);
    expect(candidateIds).toHaveLength(301);
    expect(replacementIds.sort()).toEqual([
      "cai.login.01.login_token",
      "cai.logout.01.logout",
    ]);
    expect(new Set([...candidateIds, ...replacementIds]).size).toBe(303);
    expect(inventory.migration.discovered_candidates.every((entry) =>
      entry.state === "DISCOVERED" && entry.published === false && entry.blockers.length === 5)).toBe(true);
  });

  // Zurueckgebaut am 2026-09-16 (Bug 13d5e2ab, Entscheidung Tom): Die Routen
  // /events/budget-link des event-service sind entfernt, weil sie keinen Leser
  // hatten und ihre POST-Route ihr CRUD ohne await rief — die Tabelle wurde ueber
  // den Dienst nie befuellt. Das Inventar bleibt die datierte Momentaufnahme des
  // Standes von damals; diese Liste nennt, was seither entfallen ist.
  const RETIRED_LEGACY_ACTION_IDS = new Set(["cai.event.21.budget_show_set_delete"]);

  test("covers all 303 legacy actions minus the retired ones plus additive procurement and screenshot by an executable adapter or exact replacement", () => {
    const directActionIds = [
      ...K7_ACTION_IDS,
      ...K8_ACTION_IDS,
      ...K9_ACTION_IDS,
      ...K10_ACTION_IDS,
      ...K11_ACTION_IDS,
      ...K12_ACTION_IDS,
      ...K13_SPONSOR_ACTION_IDS,
      ...K14_FINANCE_ACTION_IDS,
    ];
    const definitions = {
      ...K7_ACTION_DEFINITIONS,
      ...K8_ACTION_DEFINITIONS,
      ...K9_ACTION_DEFINITIONS,
      ...K10_ACTION_DEFINITIONS,
      ...K11_ACTION_DEFINITIONS,
      ...K12_ACTION_DEFINITIONS,
      ...K13_ACTION_DEFINITIONS,
      ...K14_ACTION_DEFINITIONS,
    } as Record<string, {
      publication_state: "implemented" | "blocked";
      source_path: string;
      backend_routes?: readonly unknown[];
      operations?: Readonly<Record<string, {
        backend_routes: readonly unknown[];
      }>>;
    }>;
    const schemas = {
      ...K7_ACTION_SCHEMAS,
      ...K8_ACTION_SCHEMAS,
      ...K9_ACTION_SCHEMAS,
      ...K10_ACTION_SCHEMAS,
      ...K11_ACTION_SCHEMAS,
      ...K12_ACTION_SCHEMAS,
      ...K13_ACTION_SCHEMAS,
      ...K14_ACTION_SCHEMAS,
    } as Record<string, unknown>;
    const inventoryActionIds = inventory.actions.entries
      .map((entry) => entry.id)
      .sort();
    const candidateActionIds = inventory.migration.discovered_candidates
      .map((entry) => entry.legacy_action_id)
      .sort();
    const summary = fullDomainCatalogSummary();
    const directActionIdSet = new Set<string>(directActionIds);
    const additiveActionIds = directActionIds
      .filter((actionId) => !candidateActionIds.includes(actionId))
      .sort();

    // +1 budget-organigramm-04 (cai.finance.36.budget_organigram), +1 budget-saison-03 (cai.finance.37.budget_season), +1 buchhaltung-13-04 (cai.finance.38.entry_detail),
    // +1 bereich-als-sicht-04 (cai.finance.39.budget_period),
    // +1 Datenhoheit Stufe 2: device key and unlock of the CLI (cai.finance.40.crypto),
    // +2 mannschaftstermine-05 over OAuth (cai.teams.30.termin_list, cai.teams.31.termin_create),
    // +2 Wochenvorschau over OAuth (cai.club.11.weekly_preview_create, cai.club.12.weekly_preview_list),
    // +2 forum read access (cai.club.13.forum_board_list, cai.club.14.forum_thread_list),
    // +1 homepage conversion (cai.homepage.05.convert),
    // +1 club font upload of the design contract (cai.club.15.font_upload),
    // +5 community page through the club of the sign-in (community-hub 14, cai.community.01..05),
    // +10 automations over OAuth (automatisierungen-07, cai.club.16..25),
    // +1 own club pages in a community (community-hub 15, cai.community.06.club_page),
    // +1 change a team termin over OAuth (cai.teams.32.termin_update, team prefix in old titles),
    // +2 feedback to Comvenio through the CLI (task 15c9ab96, cai.feedback.01.create, cai.feedback.02.list),
    // +1 chronicle backfill for platform admins (task ee9703ef, cai.chronicle.01.backfill),
    // +4 header of the own public profile (task a9cc471d, cai.profile.01..04),
    // +10 Turnier-Kern v2 with Preiswatten (cai.turnier.01..10, /v2 of the tournament-service),
    // +2 self-registration by QR code and play at one's own table (cai.turnier.11..12),
    // +3 test personas, DEV only (cai.persona.01..03, auth-service /dev/personas),
    // +1 receipt for a booking entry from a local file (cai.finance.41.receipt_upload),
    // +2 sync duplicates of a calendar subscription (contract calendar-sync-duplicates v1, cai.teams.33..34),
    // +1 competitions of a tournament (cai.turnier.13, contract turnier-rahmen v1),
    // +10 follow requests of the signed-in person (contract folgeanfragen v1, cai.follow.01..10),
    // +1 own notification inbox, also without a club (contract notify-ohne-verein v1, cai.notification.01.inbox),
    // +2 tax profile and tax values (contract steuerprofil v1 § 7, cai.finance.42..43),
    // +2 tennis core: draw and matches (contract tennis-core v1, cai.turnier.14..15),
    // +3 festival pages: guest clubs, parade, festival kind and template (contracts
    //    event-festival-guest-clubs v1, event-festival-public-sections v1, event-festival-checklist v1, cai.event.29..31),
    // +3 festival catering: meals, own groups, table suggestion (contract event-festival-catering v1/v2, cai.event.32..34),
    // +1 tournament view (contract turnier-ansicht v1, cai.turnier.16.view),
    // +1 test persona with its own club, DEV only (contract dev-personas-own-club v1, cai.persona.04.found_club).
    // +6 club friendships over OAuth (contract club-friendships-cli v1, cai.club.26..31),
    // +1 D15 probe of the payment dates (contract steuerprofil v2.5 § H.2, cai.finance.45.payment_date_probe),
    // +1 recipe links of a menu item (G4 DEV-Gegenprobe Festbedarf Stufe B, cai.menu.11.item_recipes).
    // +1 free event page, DEV only until the PROD release (contract event-seite-geruest v1 § 8, cai.event.35.page_scaffold).
    // +2 payment day with its chain of notes and payment groups (contract finance-payment-notes-cli v1, cai.finance.46..47).
    // +8 org chart positions and club messenger (contract cli-organigramm-messenger v1, cai.club.32..39).
    // +1 3D model of a site plan, DEV only (contract event-lageplan-3d v1 § 6, cai.plan.14.model).
    // +1 guest feed (moments) of an event, DEV only (Jagabluat festival page, cai.event.36.feed_list_post_moderation_approve_reject).
    // +2 image of a moment and public anchor sources, DEV only (contract homepage-datenanker v1.3, cai.event.37..38).
    // +2 Saalplanung, DEV only (contracts event-festival-catering v4, event-lageplan-3d v2: cai.plan.15.layout, cai.menu.12.allergen_review).
    // +1 password of a test persona, DEV only (contract dev-personas-kennwort v1 § 3, cai.persona.05.password).
    // +1 remove a club font family (contract homepage-geruest-modus v2.3 § 4.1, cai.club.40.font_remove).
    // +1 festival requests of the club, DEV only (contract event-anfrage v1 § 3.3, § 4.4, cai.event.39.festival_requests).
    // +1 festival overview (festival-overview v1 § 8, cai.event.41.festival_overview), +2 surroundings of a 3D plan and festival roles with consent per purpose, DEV only (contracts event-lageplan-3d v3 § 11, event-festival-public-sections v3 § 1.4: cai.plan.16.surroundings, cai.event.40.festival_roles).
    // +1 club stage of the texts of the event pages, DEV only (contract event-copy v1 § 5.4, cai.club.41.event_copy_defaults).
    // +1 festival role types and club templates, DEV only (contract festival-roles v1 § 10.2, cai.event.42.festival_role_types).
    // +1 sponsor surfaces of a 3D plan, DEV only (contract event-lageplan-3d v3.2 § 6, cai.plan.17.surfaces).
    // +1 emergency brake of the festival page, DEV only (contract guest-feed v2.1 § 2, cai.event.43.live_pause).
    // +1 merge of the day areas of a festival, DEV only (contract festival-areas v1 § 7, § 8, cai.event.44.area_merge).
    // +1 deleting a festival day or an event, stage 1 preview only, DEV only (contract event-loeschen v1 § 7, cai.event.45.event_delete).
    // +3 release of club data for Comvenio Studio (contract club-data-read v1 § 4.4, cai.club.42..44).
    // +2 announcements and supply requests of a festival, DEV only (contract festival-announcement v1.1 § 8, cai.event.46.announce, cai.event.47.supply_requests).
    // +1 "Ich helfe gern", the help offers of a festival, DEV only (contract shift-confirmation v1.1 § 7, cai.task.15.help_offer).
    // +1 new grant for an existing test persona, DEV only (contract persona-grant-reissue v1 § 8, cai.persona.06.reissue).
    // +1 audit assignment of a budget year to a member (contract finance-audit-assignment v1 § 3, § 8, cai.finance.48.audit_assignment).
    // +2 setup state of a festival and "eingerichtet", DEV only (contract festival-setup v1 § 6, cai.event.48.festival_setup, cai.event.49.festival_setup_set).
    // +1 festival lead of a festival, DEV only (contract festival-setup v2 § 4, cai.event.50.festival_lead).
    // +3 clarification cases, declarations and input tax keys (contracts steuerprofil v2.4 § C, v2 § 5, v2.2 § A, cai.finance.49 to .51).
    // +1 short address and preview of an event, DEV only (contract event-kurzadresse v1 § 4.9, cai.event.51.public_address).
    // +3 club switch for the sign-in with Comvenio Studio (contract comvenio-sign-in v3 § 4.9, § 6, cai.club.45..47).
    // +3 birthdate, joining and leaving the test family of a test persona, DEV only (contract dev-personas-kennwort v2 § E, cai.persona.07..09).
    // +6 publications from Comvenio Studio, DEV only (contracts publication v1 § 7.6, v2, cai.event.52 to .57).
    // +2 clubs and teams in a tournament, DEV only (contract turnier-vereine v1 § 12, cai.turnier.17.clubs, cai.turnier.18.guest).
    // +2 lines of a series, playing areas of a tournament (contract turnier-hub-oberflaeche v2 § 3.11, cai.turnier.11.tracks, cai.turnier.12.places).
    // +3 plans of a site, blocks and free times (contract objekt-anlage v1 § 7, cai.booking.13, cai.object.10, cai.object.11).
    expect(directActionIds).toHaveLength(522);
    expect(new Set(directActionIds).size).toBe(522);
    expect(additiveActionIds).toEqual([
      // Free times of several objects (objekt-anlage v1 § 3, § 7): no legacy command.
      "cai.booking.13.availability_check_search",
      // Chronicle backfill (user-service, task ee9703ef): no legacy command; MasterAdmin only.
      "cai.chronicle.01.backfill",
      // Wochenvorschau (ai-service): the classic command ran on the device token only.
      "cai.club.11.weekly_preview_create",
      "cai.club.12.weekly_preview_list",
      // Forum (message-service): read boards and threads; the service decides visibility.
      "cai.club.13.forum_board_list",
      "cai.club.14.forum_thread_list",
      // Vereinsschrift (homepage-generator 18): the classic `club font-upload` never reached main (K4).
      "cai.club.15.font_upload",
      // Automatisierungen (ai-service, automatisierungen-07): the classic `automation` command
      // left with the device token (D-GTA-03); D16 brings them back as actions.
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
      "cai.club.26.friendship_list",
      "cai.club.27.friendship_requests",
      "cai.club.28.friendship_check",
      "cai.club.29.friendship_request",
      "cai.club.30.friendship_respond",
      "cai.club.31.friendship_end",
      "cai.club.32.position_list",
      "cai.club.33.position_create",
      "cai.club.34.position_update",
      "cai.club.35.position_delete",
      "cai.club.36.channel_list",
      "cai.club.37.channel_create",
      "cai.club.38.message_list",
      "cai.club.39.message_post",
      // Remove a club font family (homepage-geruest-modus v2.3): no legacy command.
      "cai.club.40.font_remove",
      // Club stage of the texts of the event pages (event-copy v1 § 5.4, DEV only): no legacy command.
      "cai.club.41.event_copy_defaults",
      // Release of club data for Comvenio Studio (club-data-read v1 § 4.4): no legacy command.
      "cai.club.42.studio_share_get",
      "cai.club.43.studio_share_set",
      "cai.club.44.studio_share_revoke",
      // Club switch for the sign-in with Comvenio Studio (comvenio-sign-in v3 § 4.9, § 6): no legacy command.
      "cai.club.45.studio_sign_in_permission_get",
      "cai.club.46.studio_sign_in_permission_set",
      "cai.club.47.studio_sign_in_permission_revoke",
      // Kein Legacy-Gegenstueck: Die Seite einer Community (community-hub 14)
      // entstand nach dem Legacy-Inventar; der Verein der Anmeldung muss
      // Mitgliedsverein der Community sein.
      "cai.community.01.show",
      "cai.community.02.preview",
      "cai.community.03.apply",
      "cai.community.04.screenshot",
      "cai.community.05.design",
      "cai.community.06.club_page",
      // Festival pages (contracts event-festival-* v1, accepted 2026-12-06): no legacy command.
      "cai.event.29.guest_club_list_invite_resend_update_cancel_respond",
      "cai.event.30.parade_get_set_export",
      "cai.event.31.festival_kinds_profile_template_apply",
      // Festival catering (contract event-festival-catering v1/v2, accepted 2026-12-07): no legacy command.
      "cai.event.32.meal_get_set_orders_summary_export_order",
      "cai.event.33.own_group_get_set",
      "cai.event.34.table_suggest_confirm",
      // Free event page (contract event-seite-geruest v1 § 8, accepted 2026-12-07): no legacy command.
      "cai.event.35.page_scaffold",
      // Guest feed (moments) of an event (message-service, 2026-12-09, DEV only): no legacy command.
      "cai.event.36.feed_list_post_moderation_approve_reject",
      // Festival page anchors (contract homepage-datenanker v1.3, accepted 2026-12-09, DEV only): no legacy command.
      "cai.event.37.feed_image_upload",
      "cai.event.38.public_anchor_sources",
      // Festival requests of the club (contract event-anfrage v1 § 3.3, accepted 2026-12-10, DEV only): no legacy command.
      "cai.event.39.festival_requests",
      // Festival roles with consent per purpose (contract event-festival-public-sections v3 § 1.4, DEV only): no legacy command.
      "cai.event.40.festival_roles",
      // Festival overview for the planner's festival square (contract festival-overview v1 § 8, accepted 2026-12-11, DEV only): no legacy command.
      "cai.event.41.festival_overview",
      // Festival role types and club templates (contract festival-roles v1 § 10.2, DEV only): no legacy command.
      "cai.event.42.festival_role_types",
      // Emergency brake "Mitmachen pausieren" of a festival (contract guest-feed v2.1 § 2, DEV only): no legacy command.
      "cai.event.43.live_pause",
      // Merge of the day areas of a festival (contract festival-areas v1 § 7, § 8, DEV only): no legacy command.
      "cai.event.44.area_merge",
      // Deleting a festival day or an event with all its days (contract event-loeschen v1 § 7, DEV only): stage 1 preview; no legacy command.
      "cai.event.45.event_delete",
      // Announcements to the helpers and supply requests of a festival (contract festival-announcement v1.1 § 8, DEV only): no legacy command.
      "cai.event.46.announce",
      "cai.event.47.supply_requests",
      // The setup state of a festival and "eingerichtet" (contract festival-setup v1 § 6, DEV only): no legacy command.
      "cai.event.48.festival_setup",
      "cai.event.49.festival_setup_set",
      // The festival lead of a festival (contract festival-setup v2 § 4, DEV only): no legacy command.
      "cai.event.50.festival_lead",
      // The short address and the preview of an event (contract event-kurzadresse v1 § 4.9, DEV only): no legacy command.
      "cai.event.51.public_address",
      // Publications from Comvenio Studio (contracts publication v1 § 7.6, v2, DEV only): no legacy command.
      "cai.event.52.studio_publication_list",
      "cai.event.53.studio_publication_show",
      "cai.event.54.studio_publication_preview",
      "cai.event.55.studio_publication_confirm",
      "cai.event.56.studio_publication_reject",
      "cai.event.57.studio_publication_withdraw",
      // Feedback to Comvenio: user-service /users/me/feedback, context cli/<agent> <version>.
      "cai.feedback.01.create",
      "cai.feedback.02.list",
      // Kein Legacy-Gegenstueck: Das Legacy-Inventar vom 2026-07-14 kannte die
      // Vereinsbuchhaltung nicht. Die 19 Aktionen decken Jahresplan, Posten und
      // Buchungen des finance-service ab; Rechnungen, Beitraege, Spenden und
      // Auszahlungen desselben Dienstes bleiben bewusst draussen.
      //
      // Die 06 fehlt: `plan-reopen` verlangt im Dienst eine Plattformrolle
      // (finance_plans.py:183, `is_platform_admin`), kein Vereinsrecht. Die
      // PermissionPolicy kennt nur Vereinsrechte — die Aktion waere sichtbar,
      // bestaetigungspflichtig und danach immer 403. Fremdvalidierung
      // Runde 1, 2026-09-21.
      "cai.finance.01.plan_list",
      "cai.finance.02.plan_show",
      "cai.finance.03.plan_create",
      "cai.finance.04.plan_update",
      "cai.finance.05.plan_close",
      "cai.finance.07.plan_copy",
      "cai.finance.08.position_list",
      "cai.finance.09.position_create",
      "cai.finance.10.position_show",
      "cai.finance.11.position_update",
      "cai.finance.12.position_delete",
      "cai.finance.13.position_import_shopping",
      "cai.finance.14.summary",
      "cai.finance.15.entry_list",
      "cai.finance.16.entry_create",
      "cai.finance.17.entry_show",
      "cai.finance.18.entry_update",
      "cai.finance.19.entry_delete",
      "cai.finance.20.entry_approve",
      // Finance Hub vollständig (hub.ts, 2026-09-23): der Rest des finance-service,
      // damit das CLI über die OAuth-Anmeldung den ganzen Bereich bedient.
      "cai.finance.21.plan_period",
      "cai.finance.22.plan_lifecycle",
      "cai.finance.23.settings",
      "cai.finance.24.money_account",
      "cai.finance.25.entry_correction",
      "cai.finance.26.cash_report",
      "cai.finance.27.department_transfer",
      "cai.finance.28.plan_result",
      "cai.finance.29.procedure_doc",
      "cai.finance.30.audit_export",
      "cai.finance.31.finance_views",
      "cai.finance.32.investment_plan",
      "cai.finance.33.investment_item",
      "cai.finance.34.investment_funding",
      "cai.finance.35.investment_scenario",
      "cai.finance.36.budget_organigram",
      "cai.finance.37.budget_season",
      "cai.finance.38.entry_detail",
      "cai.finance.39.budget_period",
      "cai.finance.40.crypto",
      // The classic `finance beleg-hochladen` left with the device token; the receipt now comes
      // as a connector upload (--file) and a job attaches it to the entry.
      "cai.finance.41.receipt_upload",
      // Contract steuerprofil v1 § 7: tax profile per year and the tax values — new in the service.
      "cai.finance.42.tax_profile",
      "cai.finance.43.tax_values",
      // Contract steuerprofil v2.5 § H.2: the read-only D15 probe — new in the service.
      "cai.finance.45.payment_date_probe",
      // Contract finance-payment-notes-cli v1 § 1: payment day and notes of an entry, payment groups — new in the service.
      "cai.finance.46.payment_date",
      "cai.finance.47.document_group",
      // Contract finance-audit-assignment v1 § 3, § 8: who audits which budget year — new in the service.
      "cai.finance.48.audit_assignment",
      // Contracts steuerprofil v2.4 § C, v2 § 5, v2.2 § A: clarification cases, declarations, input tax keys — new in the service.
      "cai.finance.49.tax_clarification",
      "cai.finance.50.tax_declaration",
      "cai.finance.51.input_tax_key",
      // Follow requests (user-service /follows, contract folgeanfragen v1): always the signed-in
      // person, no legacy command.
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
      // Kein Legacy-Gegenstueck: Der Weg vom Vorschau-Datensatz zum Bild
      // entstand erst, als ein entferntes Modell die Homepage bauen sollte.
      "cai.homepage.04.screenshot",
      // Kein Legacy-Gegenstueck: `homepage convert` gab es im CLI, aber nie
      // als eigene Action — der Befehl selbst entfiel mit K4, bevor er
      // migriert wurde. cai.homepage.05.convert (comvenio-cli-doku 06 §4.3,
      // 2026-09-29) uebernimmt seinen Algorithmus additiv ins Werkzeug.
      "cai.homepage.05.convert",
      // Recipe links of a menu item (supply-service /menu/menu-items/{id}/recipes, G4): the
      // web-page sets them in MenuItemRecipeManager; no legacy command.
      "cai.menu.11.item_recipes",
      // Allergen review of a menu item (contract event-lageplan-3d v2 § 4.4, DEV only): no legacy command.
      "cai.menu.12.allergen_review",
      // Own notification inbox (notify-service /notifications/inbox): the signed-in person only,
      // entries without a club included; no legacy command.
      "cai.notification.01.inbox",
      // Plans of a site and blocks of an object (objekt-anlage v1 § 7): no legacy command.
      "cai.object.10.layout_list_show_create_update_delete",
      "cai.object.11.block_list_create_lift",
      // Test personas (auth-service /dev/personas, Tom 2026-12-05): DEV only, no legacy command.
      "cai.persona.01.create",
      "cai.persona.02.list",
      "cai.persona.03.delete",
      "cai.persona.04.found_club",
      "cai.persona.05.password",
      "cai.persona.06.reissue",
      "cai.persona.07.birthdate",
      "cai.persona.08.club_join",
      "cai.persona.09.club_leave",
      // 3D model of a site plan (contract event-lageplan-3d v1 § 6, accepted 2026-12-09 for DEV):
      // no legacy command.
      "cai.plan.14.model",
      // Layout of a plan: lock, unlock, pin, keep_clear (contract event-festival-catering v4 § 1, § 4,
      // DEV only): no legacy command.
      "cai.plan.15.layout",
      // Surroundings of a 3D plan (contract event-lageplan-3d v3 § 11, DEV only): no legacy command.
      "cai.plan.16.surroundings",
      // Sponsor surfaces of a 3D plan (contract event-lageplan-3d v3.2 § 6, DEV only): no legacy command.
      "cai.plan.17.surfaces",
      // Header of the own public profile (task a9cc471d): user-service /profile/me/design and the
      // content-service header routes; always the signed-in person, no legacy command.
      "cai.profile.01.show",
      "cai.profile.02.design_update",
      "cai.profile.03.header_upload",
      "cai.profile.04.header_remove",
      "cai.shopping.procurement.activate",
      "cai.shopping.procurement.add",
      "cai.shopping.procurement.list",
      "cai.shopping.procurement.purchase",
      "cai.shopping.procurement.template_create",
      "cai.shopping.procurement.template_deactivate",
      "cai.shopping.procurement.template_update",
      "cai.shopping.procurement.templates",
      // "Ich helfe gern", the help offers of a festival (contract shift-confirmation v1.1 § 7, DEV only): no legacy command.
      "cai.task.15.help_offer",
      // Saisonale Mannschaften (K9): additive CLI namespace `comvenio teams`.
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
      // Mannschaftstermine 05: the season's termine over the OAuth grant.
      "cai.teams.30.termin_list",
      "cai.teams.31.termin_create",
      "cai.teams.32.termin_update",
      // Sync duplicates (contract calendar-sync-duplicates v1): preview and confirmed cleanup.
      "cai.teams.33.sync_duplicates",
      "cai.teams.34.sync_duplicates_cleanup",
      // Turnier-Kern v2 (tournament-service /v2): new core beside the frozen legacy tournament code.
      "cai.turnier.01.presets",
      "cai.turnier.02.series",
      "cai.turnier.03.tournament",
      "cai.turnier.04.entries",
      "cai.turnier.05.control",
      "cai.turnier.06.pairings",
      "cai.turnier.07.games",
      "cai.turnier.08.result",
      "cai.turnier.09.evaluate",
      "cai.turnier.10.scoresheet",
      "cai.turnier.11.registration",
      "cai.turnier.11.tracks",
      "cai.turnier.12.places",
      "cai.turnier.12.play",
      "cai.turnier.13.competitions",
      "cai.turnier.14.tennis_draw",
      "cai.turnier.15.matches",
      // The view of tournaments (turnier-ansicht v1): no legacy command.
      "cai.turnier.16.view",
      // Clubs and teams in a tournament (turnier-vereine v1): no legacy command.
      "cai.turnier.17.clubs",
      "cai.turnier.18.guest",
    ]);
    expect(candidateActionIds
      .filter((actionId) => !RETIRED_LEGACY_ACTION_IDS.has(actionId))
      .every((actionId) => directActionIdSet.has(actionId))).toBe(true);
    // Eine zurueckgebaute Aktion darf nicht wieder auftauchen, ohne dass diese
    // Liste dazu Stellung nimmt.
    expect([...RETIRED_LEGACY_ACTION_IDS].some((actionId) => directActionIdSet.has(actionId))).toBe(false);
    expect([...RETIRED_LEGACY_ACTION_IDS].every((actionId) => candidateActionIds.includes(actionId))).toBe(true);
    expect(Object.keys(definitions).sort()).toEqual([...directActionIds].sort());
    expect(Object.keys(schemas).sort()).toEqual([...directActionIds].sort());
    expect(summary).toMatchObject({
      discovered_actions: 522,
      published_domain_actions: 520,
      blocked_action_ids: [
        "cai.club.01.info",
        "cai.role.15.effective",
      ],
    });
    expect(Object.keys(FULL_CONNECTOR_REPLACEMENTS).sort()).toEqual([
      "cai.club.01.info",
      "cai.login.01.login_token",
      "cai.logout.01.logout",
      "cai.role.15.effective",
    ]);

    for (const actionId of directActionIds) {
      const definition = definitions[actionId]!;
      expect(schemas[actionId]).toBeDefined();
      expect(definition.source_path).toMatch(/^src\/commands\/.+\.ts$/u);
      const routeCount = definition.backend_routes?.length
        ?? Object.values(definition.operations ?? {})
          .reduce((count, operation) => count + operation.backend_routes.length, 0);
      expect(routeCount).toBeGreaterThan(0);
      if (definition.publication_state === "blocked") {
        expect(
          Object.prototype.hasOwnProperty.call(FULL_CONNECTOR_REPLACEMENTS, actionId),
        ).toBe(true);
      }
    }

    const publishedDirectActionIds = directActionIds.filter((actionId) =>
      definitions[actionId]!.publication_state === "implemented");
    const coveredActionIds = new Set([
      ...publishedDirectActionIds,
      ...Object.keys(FULL_CONNECTOR_REPLACEMENTS),
    ]);
    expect([...coveredActionIds].sort()).toEqual(
      [
        ...inventoryActionIds.filter((actionId) => !RETIRED_LEGACY_ACTION_IDS.has(actionId)),
        ...additiveActionIds,
      ].sort(),
    );

    const reviewScopes = new Map(fullDomainReviewToolSummaries().map((tool) => [
      tool.name,
      tool.required_scopes,
    ]));
    const accessScopes = new Map(fullDomainProtectedToolDescriptors().map((tool) => [
      tool.tool_name,
      tool.required_scopes,
    ]));
    expect(accessScopes).toEqual(reviewScopes);
    expect(accessScopes.get("cv_event_01_list")).toEqual(["event.read"]);
    expect(accessScopes.get("cv_member_03_add")).toEqual(["admin.write"]);
  });

  test("fails published parity until audited operations replace discovered candidates", () => {
    const report = createParityReport({
      action_inventory: inventory.actions,
      operation_catalog_version: "foundation-empty",
      operations: [],
      oauth_lifecycle_replacements: inventory.migration.oauth_lifecycle_replacements,
    });
    expect(report.missing_action_ids).toHaveLength(301);
    expect(report).toMatchObject({
      legacy_actions_total: 303,
      oauth_lifecycle_replacements: [
        "cai.login.01.login_token",
        "cai.logout.01.logout",
      ],
      status: "fail",
    });
  });

  test("keeps generated operation and provider artifacts blocked by default", () => {
    const operations = Bun.YAML.parse(readFileSync(resolve(generatedRoot, "operations.v1.yaml"), "utf8"));
    const providers = Bun.YAML.parse(
      readFileSync(resolve(generatedRoot, "provider-tools.v1.yaml"), "utf8"),
    ) as {
      publication_state: string;
      domain_tools: unknown[];
      virtual_tools: Array<{ publication_state: string }>;
    };
    expect(operations).toMatchObject({
      publication_state: "BLOCKED",
      operations: [],
      unpublished_migration_candidates: 301,
    });
    expect(providers.publication_state).toBe("BLOCKED");
    expect(providers.domain_tools).toEqual([]);
    expect(providers.virtual_tools).toHaveLength(8);
    expect(providers.virtual_tools.every((tool: { publication_state: string }) =>
      tool.publication_state === "DISCOVERED")).toBe(true);
  });

  test("refuses the raw backend audit draft as a publication authority", () => {
    expect(() => validateBackendRoutePermissionAudit(
      inventory.backend_permission_audit_draft as unknown as BackendRoutePermissionAudit,
      new Set(),
    )).toThrow("unklassifizierte Routen");
  });

  test("contains no generic dispatch tool or secret-bearing generated telemetry", () => {
    const serialized = JSON.stringify(inventory);
    expect(inventory.provider_contract.virtual_tools.every((tool) =>
      tool.tool_name.length <= 64
      && !/(?:generic.?api.?request|run_cli_command|shell|api_request)/iu.test(tool.tool_name))).toBe(true);
    expect(serialized).not.toMatch(/cvn_[a-z0-9_-]+/iu);
    expect(serialized).not.toContain("Authorization: Bearer");
  });
});

const k7ClubId = "33333333-3333-4333-8333-333333333333";
const k7SubjectId = "22222222-2222-4222-8222-222222222222";
const k7MemberId = "66666666-6666-4666-8666-666666666666";
const k7GrantId = "55555555-5555-4555-8555-555555555555";

function k7Context(scopes: OAuthScope[], department_id: string | null = null): RequestContext {
  return {
    request_id: "11111111-1111-4111-8111-111111111111",
    surface: "mcp",
    provider: "openai",
    subject_id: k7SubjectId,
    oauth_grant_id: k7GrantId,
    club_id: k7ClubId,
    department_id,
    scopes,
    capability_version: "K".repeat(43),
    locale: "de-DE",
    timezone: "Europe/Berlin",
  };
}

function k7Capability(permissions: Record<string, boolean>, department_ids: string[] = []): CapabilitySnapshot {
  return {
    subject_id: k7SubjectId,
    member_id: k7MemberId,
    club_id: k7ClubId,
    department_ids,
    permissions,
    sources: [],
    capability_version: "K".repeat(43),
    generated_at: "2026-07-21T12:00:00.000Z",
    observed_at: "2026-07-21T12:00:00.000Z",
    expires_at: "2099-07-21T12:05:00.000Z",
  };
}

function k7Client(handler: (request: ComvenioApiRequest) => Promise<JsonValue>): ComvenioApiClient {
  return {
    timeout_ms: 15000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      return await handler(request) as T;
    },
  };
}

function k7Dependencies(client: ComvenioApiClient): K7ExecutionDependencies {
  return {
    client,
    write_safety: {
      async execute(_request, mutation) { return mutation(); },
    },
    job_starter: {
      supports() { return true; },
      async start() {
        return { job_id: "99999999-9999-4999-8999-999999999999", status: "queued" };
      },
    },
  };
}

describe("K7 identity, club, member, team and role contract", () => {
  test("TC-01/TC-02: maps all seven domains and exactly 151 inventoried actions", () => {
    // +1 cai.persona.05.password (dev-personas-kennwort v1, DEV only).
    // +3 cai.club.42..44 release for Comvenio Studio (club-data-read v1 § 4.4).
    // +1 cai.persona.06.reissue (persona-grant-reissue v1 § 8, DEV only).
    // +3 cai.persona.07..09 (dev-personas-kennwort v2 § E, DEV only).
    expect(K7_ACTION_IDS).toHaveLength(151);
    expect(Object.keys(K7_ACTION_DEFINITIONS)).toHaveLength(151);
    expect(Object.keys(K7_ACTION_SCHEMAS)).toHaveLength(151);

    const sets = createK7ToolSets(k7Dependencies(k7Client(async () => null)));
    expect({
      identity: sets.identity.listDefinitions().length,
      club: sets.club.listDefinitions().length,
      member: sets.member.listDefinitions().length,
      team: sets.team.listDefinitions().length,
      teams: sets.teams.listDefinitions().length,
      role: sets.role.listDefinitions().length,
      feedback: sets.feedback.listDefinitions().length,
      chronicle: sets.chronicle.listDefinitions().length,
      profile: sets.profile.listDefinitions().length,
      follow: sets.follow.listDefinitions().length,
      notification: sets.notification.listDefinitions().length,
    }).toEqual({ identity: 1, club: 46, member: 21, team: 7, teams: 34, role: 15, feedback: 2, chronicle: 1, profile: 4, follow: 10, notification: 1 });
    expect(K7_ACTION_IDS.some((id) => /login|logout|log_service|master.?admin/iu.test(id))).toBe(false);
  });

  test("fails closed for the unsafe club profile route and missing self-permission endpoint", async () => {
    expect(K7_ACTION_DEFINITIONS["cai.club.01.info"].publication_state).toBe("blocked");
    expect(K7_ACTION_DEFINITIONS["cai.role.15.effective"].publication_state).toBe("blocked");
    const sets = createK7ToolSets(k7Dependencies(k7Client(async () => {
      throw new Error("blocked handler must not run");
    })));
    await expect(sets.club.execute({
      action_id: "cai.club.01.info",
      input: { club_id: k7ClubId },
      context: k7Context(["club.read"]),
      capability_snapshot: k7Capability({}),
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test("TC-03: member lists are masked and details contain only the explicit allowlist", async () => {
    const calls: string[] = [];
    const sets = createK7ToolSets(k7Dependencies(k7Client(async (request) => {
      calls.push(request.path);
      if (request.path.includes("by_club")) {
        return {
          items: [{
            id: k7MemberId,
            club_id: k7ClubId,
            first_name: "Anna",
            last_name: "Beispiel",
            email: "anna@example.org",
            phone_number: "+49 123 456789",
            user_id: "77777777-7777-4777-8777-777777777777",
            date_of_death: null,
            membership_status: { name: "Aktiv" },
            assignments: [{ department: { name: "Fußball" } }],
          }],
          total: 1,
          limit: 25,
          offset: 0,
          internal_cursor: "secret",
        } as JsonValue;
      }
      return {
        id: k7MemberId,
        club_id: k7ClubId,
        first_name: "Anna",
        last_name: "Beispiel",
        email: "anna@example.org",
        phone_number: "+49 123 456789",
        birthdate: "1990-01-02",
        address: "Musterweg 1",
        postal_code: "12345",
        city: "Berlin",
        state: "Berlin",
        country: "DE",
        joined_at: "2020-01-01",
        left_at: null,
        user_id: "77777777-7777-4777-8777-777777777777",
        invitation_id: "88888888-8888-4888-8888-888888888888",
        created_at: "2020-01-01T00:00:00Z",
      } as JsonValue;
    })));

    const list = await sets.member.execute({
      action_id: "cai.member.01.list",
      input: { club_id: k7ClubId, limit: 25, offset: 0 },
      context: k7Context(["member.read.basic"]),
      capability_snapshot: k7Capability({ view_members: true }),
    });
    expect(list.result).toEqual({
      items: [{
        member_id: k7MemberId,
        display_name: "Anna Beispiel",
        status_label: "Aktiv",
        department_labels: ["Fußball"],
        email_masked: "a***@e***.org",
        phone_masked: "***6789",
      }],
      total: 1,
      limit: 25,
      offset: 0,
    });
    expect(Object.keys((list.result as { items: Array<Record<string, JsonValue>> }).items[0]!).sort()).toEqual([
      "department_labels", "display_name", "email_masked", "member_id", "phone_masked", "status_label",
    ]);

    const detail = await sets.member.execute({
      action_id: "cai.member.02.show",
      input: { club_id: k7ClubId, member_id: k7MemberId },
      context: k7Context(["member.read.details"]),
      capability_snapshot: k7Capability({ view_members_details: true }),
    });
    expect(Object.keys(detail.result as Record<string, JsonValue>).sort()).toEqual([
      "address", "birthdate", "city", "country", "email", "first_name", "joined_at", "last_name",
      "left_at", "member_id", "phone_number", "postal_code", "state",
    ]);
    expect(JSON.stringify({ list, detail })).not.toContain("user_id");
    expect(JSON.stringify({ list, detail })).not.toContain("invitation_id");
    expect(calls).toEqual([`/members/by_club/${k7ClubId}`, `/members/${k7MemberId}`]);
  });

  test("member writes use Write-Safety and never widen their response to detail fields", async () => {
    let safetyCalls = 0;
    const client = k7Client(async () => ({
      id: k7MemberId,
      club_id: k7ClubId,
      first_name: "Anna",
      last_name: "Beispiel",
      email: "anna@example.org",
      phone_number: "+49 123 456789",
      birthdate: "1990-01-02",
      address: "Musterweg 1",
      user_id: "77777777-7777-4777-8777-777777777777",
    }));
    const dependencies = k7Dependencies(client);
    dependencies.write_safety = {
      async execute(_request, mutation) {
        safetyCalls++;
        return mutation();
      },
    };
    const result = await createK7ToolSets(dependencies).member.execute({
      action_id: "cai.member.03.add",
      input: { club_id: k7ClubId, member: { first_name: "Anna", last_name: "Beispiel" } },
      context: k7Context(["admin.write"]),
      capability_snapshot: k7Capability({ manage_members: true }),
    });
    expect(safetyCalls).toBe(1);
    expect(result.result).toEqual({
      member_id: k7MemberId,
      display_name: "Anna Beispiel",
      status_label: null,
      department_labels: [],
      email_masked: "a***@e***.org",
      phone_masked: "***6789",
    });
  });

  test("redacts payment, subscription, custom and audit fields from club settings", async () => {
    const club = createK7ToolSets(k7Dependencies(k7Client(async () => ({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      club_id: k7ClubId,
      organization_type: "SPORTS_CLUB",
      design_settings: {
        homepage_theme: "modern",
        custom_template_config: { font_pair: "friendly", internal_draft_id: "secret" },
      },
      contact_info: { email: "", phone: "", address: "", website: "", social_media: { facebook: "" } },
      payment_settings: { stripe: { secret_key: "sk_live_secret" } },
      subscription_settings: { plan: { name: "paid" } },
      custom_settings: { internal: "secret" },
      created_by: "77777777-7777-4777-8777-777777777777",
    })))).club;
    const result = await club.execute({
      action_id: "cai.club.03.settings",
      input: { club_id: k7ClubId },
      context: k7Context(["club.read"]),
      capability_snapshot: k7Capability({}),
    });
    expect(result.result).toEqual({
      organization_type: "SPORTS_CLUB",
      design_settings: {
        homepage_theme: "modern",
        custom_template_config: { font_pair: "friendly" },
      },
      contact_info: { email: "", phone: "", address: "", website: "", social_media: { facebook: "" } },
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(/payment|subscription|custom_settings|secret_key|created_by/iu);
    expect(() => K7_ACTION_SCHEMAS["cai.club.04.settings_update"].input.parse({
      club_id: k7ClubId,
      settings: { payment_settings: { stripe: { secret_key: "x" } } },
    })).toThrow();
  });

  test("validates empty states, pagination bounds and strict input schemas", () => {
    expect(K7_ACTION_SCHEMAS["cai.member.01.list"].input.parse({ club_id: k7ClubId })).toEqual({
      club_id: k7ClubId, limit: 50, offset: 0,
    });
    expect(() => K7_ACTION_SCHEMAS["cai.member.01.list"].input.parse({ club_id: k7ClubId, limit: 101 })).toThrow();
    expect(() => K7_ACTION_SCHEMAS["cai.member.02.show"].input.parse({
      club_id: k7ClubId, member_id: k7MemberId, include_secrets: true,
    })).toThrow();
    expect(K7_ACTION_SCHEMAS["cai.member.01.list"].output.parse({
      items: [], limit: 50, offset: 0, total: 0,
    })).toEqual({ items: [], limit: 50, offset: 0, total: 0 });
  });

  test("TC-06: schemas and definitions expose no login, log-service, master-admin or free secret payload", () => {
    const serialized = JSON.stringify({ definitions: K7_ACTION_DEFINITIONS, ids: K7_ACTION_IDS });
    expect(serialized).not.toMatch(/log-service|log_service|logincommandtool|master.?admin/iu);
    expect(serialized).not.toMatch(/stripe|secret_key|payment_settings|subscription_settings/iu);
  });
});

const k8EventId = "77777777-7777-4777-8777-777777777777";
const k8PlanId = "88888888-8888-4888-8888-888888888888";

function k8Context(scopes: OAuthScope[]): RequestContext {
  return {
    request_id: "11111111-1111-4111-8111-111111111111",
    surface: "mcp",
    provider: "anthropic",
    subject_id: k7SubjectId,
    oauth_grant_id: k7GrantId,
    club_id: k7ClubId,
    department_id: null,
    scopes,
    capability_version: "E".repeat(43),
    locale: "de-DE",
    timezone: "Europe/Berlin",
  };
}

function k8Capability(permissions: Record<string, boolean>): CapabilitySnapshot {
  return {
    subject_id: k7SubjectId,
    member_id: k7MemberId,
    club_id: k7ClubId,
    department_ids: [],
    permissions,
    sources: [],
    capability_version: "E".repeat(43),
    generated_at: "2026-07-21T12:00:00.000Z",
    observed_at: "2026-07-21T12:00:00.000Z",
    expires_at: "2099-07-21T12:05:00.000Z",
  };
}

function k8Dependencies(client: ComvenioApiClient): K8ExecutionDependencies {
  return {
    client,
    write_safety: { async execute(_request, mutation) { return mutation(); } },
    job_starter: { supports() { return true; }, async start() { return { job_id: "99999999-9999-4999-8999-999999999999", status: "queued" }; } },
  };
}

describe("K8 event and plan adapter contract", () => {
  test("TC-01/TC-02: exposes EventToolSet, PlanToolSet, preview policy and exactly 56/17 action contracts", () => {
    expect(K8_EVENT_ACTION_IDS).toHaveLength(56); // +6 cai.event.52 to .57 studio publications (publication v1, v2, DEV only), +1 cai.event.51.public_address (event-kurzadresse v1, DEV only), +1 cai.event.50.festival_lead (festival-setup v2, DEV only), +2 cai.event.48.festival_setup, cai.event.49.festival_setup_set (festival-setup v1, DEV only), +2 cai.event.46.announce, cai.event.47.supply_requests (festival-announcement v1.1, DEV only), +1 cai.event.45.event_delete (event-loeschen v1, stage 1, DEV only), +1 cai.event.44.area_merge (festival-areas v1, DEV only), +1 cai.event.43.live_pause (guest-feed v2.1, DEV only), +1 cai.event.42.festival_role_types (festival-roles v1), +1 cai.event.40.festival_roles (public-sections v3), +1 cai.event.41.festival_overview (festival-overview v1), +1 cai.event.39.festival_requests (event-anfrage v1), DEV only
    expect(K8_PLAN_ACTION_IDS).toHaveLength(17); // +1 cai.plan.16.surroundings (lageplan-3d v3), +1 cai.plan.17.surfaces (lageplan-3d v3.2), DEV only
    // +1 cai.club.41.event_copy_defaults (event-copy v1 § 5.4, DEV only), the K8 club tool set.
    expect(K8_ACTION_IDS).toHaveLength(74);
    expect(Object.keys(K8_ACTION_DEFINITIONS)).toHaveLength(74);
    expect(Object.keys(K8_ACTION_SCHEMAS)).toHaveLength(74);
    expect(new EventConfirmationPolicy()).toBeInstanceOf(EventConfirmationPolicy);

    const sets = createK8ToolSets(k8Dependencies(k7Client(async () => null)));
    expect(sets.event.listDefinitions()).toHaveLength(56);
    expect(sets.plan.listDefinitions()).toHaveLength(17);
    expect(sets.club.listDefinitions().map((definition) => definition.action_id)).toEqual(["cai.club.41.event_copy_defaults"]);
    for (const definition of Object.values(K8_ACTION_DEFINITIONS)) {
      expect(Object.keys(definition.operations).length).toBeGreaterThan(0);
    }
  });

  test("uses branch-specific write policies instead of legacy aggregate read metadata", () => {
    const sponsor = K8_ACTION_DEFINITIONS["cai.event.18.sponsor_and_sponsor_program_workflows"];
    expect(sponsor.operations.link_list!).toMatchObject({ risk_class: "read", required_scopes: ["event.read"] });
    expect(sponsor.operations.link_add!).toMatchObject({ risk_class: "reversible_write", required_scopes: ["event.write"] });
    expect(sponsor.operations.link_delete!).toMatchObject({ risk_class: "critical_write", execution_gate: "event_confirmation" });
    expect(K8_ACTION_DEFINITIONS["cai.plan.10.detail"].operations.create!).toMatchObject({
      risk_class: "reversible_write",
      required_scopes: ["event.write"],
    });
    expect(K8_ACTION_DEFINITIONS["cai.plan.11.export"].operations.export!.required_scopes).toEqual(["files.export", "event.read"]);
  });

  test("TC-03: minimizes public calendar data and rejects untyped or invalid time input", () => {
    const result = publicCalendarEvent({
      id: k8EventId,
      club_id: k7ClubId,
      department_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      title: "Sommerfest",
      description: "Öffentlich",
      location: "Vereinsheim",
      start_time: "2026-03-28T23:30:00.000Z",
      end_time: "2026-03-30T00:30:00.000Z",
      event_type: "party",
      status: "confirmed",
      created_by: k7SubjectId,
      external_email: "private@example.org",
    }, "Europe/Berlin") as Record<string, JsonValue>;
    expect(Object.keys(result).sort()).toEqual([
      "day_segments", "description", "end_time", "event_type", "location", "start_time", "status", "timezone", "title",
    ]);
    expect(JSON.stringify(result)).not.toMatch(/club_id|department_id|created_by|external_email|private@example/iu);
    expect(() => K8_ACTION_SCHEMAS["cai.event.01.list"].input.parse({
      club_id: k7ClubId,
      range: { from: "2026-07-01", to: "2026-08-01", timezone: "GMT+2" },
    })).toThrow();
    expect(() => K8_ACTION_SCHEMAS["cai.event.02.show"].input.parse({ club_id: k7ClubId, event_id: k8EventId, include_tokens: true })).toThrow();
  });

  test("TC-05: publish/delete produce a server-side preview and mutate only after a matching second confirmation", async () => {
    let patches = 0;
    const client = k7Client(async (request): Promise<JsonValue> => {
      // The event belongs to the selected club: the write checks that before it patches.
      if (request.method === "GET") return { id: k8EventId, club_id: k7ClubId, title: "Sommerfest", status: "draft", visibility_scope: "member" };
      if (request.method === "PATCH") {
        patches++;
        return { id: k8EventId, title: "Sommerfest", status: "confirmed", visibility_scope: "public" };
      }
      return null;
    });
    const event = createK8ToolSets(k8Dependencies(client)).event;
    const request = {
      action_id: "cai.event.05.publish" as const,
      input: { club_id: k7ClubId, event_id: k8EventId, make_public: true },
      context: k8Context(["event.write"]),
      capability_snapshot: k8Capability({ manage_events: true }),
    };
    const first = await event.execute(request);
    expect(first.status).toBe("confirmation_required");
    expect(patches).toBe(0);
    const preview = ((first.result as Record<string, JsonValue>).preview as Record<string, JsonValue>);
    expect(preview).toMatchObject({ action_id: request.action_id, operation: "publish", subject: "Sommerfest" });

    const second = await event.execute({
      ...request,
      input: {
        ...request.input,
        confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token },
      },
    });
    expect(second.status).toBe("completed");
    expect(patches).toBe(1);
  });

  test("TC-06: preserves local calendar days across the Europe/Berlin DST transition", () => {
    expect(localDateBoundaryUtc("2026-03-29", "Europe/Berlin")).toBe("2026-03-28T23:00:00.000Z");
    expect(localDateBoundaryUtc("2026-03-30", "Europe/Berlin")).toBe("2026-03-29T22:00:00.000Z");
    expect(eventDaySegments("2026-03-28T23:30:00.000Z", "2026-03-30T00:30:00.000Z", "Europe/Berlin"))
      .toEqual([
        { local_date: "2026-03-29", timezone: "Europe/Berlin", starts_on_day: true, ends_on_day: false },
        { local_date: "2026-03-30", timezone: "Europe/Berlin", starts_on_day: false, ends_on_day: true },
      ]);
  });

  test("file-producing plan actions accept remote file IDs and never local paths", () => {
    expect(K8_ACTION_SCHEMAS["cai.plan.13.compose"].input.parse({
      club_id: k7ClubId,
      event_id: k8EventId,
      plan_id: k8PlanId,
      illustration_file_id: "99999999-9999-4999-8999-999999999999",
    })).toMatchObject({ draw_lines: true, output_format: "png" });
    expect(() => K8_ACTION_SCHEMAS["cai.plan.13.compose"].input.parse({
      club_id: k7ClubId,
      event_id: k8EventId,
      plan_id: k8PlanId,
      illustration_file_id: "C:\\private\\plan.png",
    })).toThrow();
    expect(JSON.stringify({ definitions: K8_ACTION_DEFINITIONS, schemas: Object.keys(K8_ACTION_SCHEMAS) }))
      .not.toMatch(/readFileSync|frontend-base|playwright-cli|--out|local_path/iu);
  });

  test("redacts nested tokens, credentials and attendee identifiers independent of key spelling", () => {
    const safe = redactEventPlanValue({
      id: k8EventId,
      OAuthToken: "secret-token",
      api_key: "secret-api-key",
      nested: {
        invitation_token_hash: "secret-hash",
        assigned_user_id: k7SubjectId,
        member_id: k7MemberId,
        external_email: "anna@example.org",
        external_name: "Anna Beispiel",
      },
    });
    const serialized = JSON.stringify(safe);
    expect(serialized).not.toMatch(/secret-token|secret-api-key|secret-hash|assigned_user_id|member_id|anna@example|Anna Beispiel/iu);
    expect(serialized).toContain("external_email_masked");
  });
});

const k9TournamentId = "99999999-9999-4999-8999-999999999999";
const k9AgendaId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function k9Dependencies(client: ComvenioApiClient): K9ExecutionDependencies {
  return {
    client,
    write_safety: { async execute(_request, mutation) { return mutation(); } },
    job_starter: { supports() { return true; }, async start() { return { job_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", status: "queued" }; } },
  };
}

describe("K9 meeting and tournament adapter contract", () => {
  test("TC-01/TC-02: exposes all required entities and exactly 11/52 action contracts", () => {
    expect(K9_MEETING_ACTION_IDS).toHaveLength(11);
    expect(K9_TOURNAMENT_ACTION_IDS).toHaveLength(52);  // +2 cai.turnier.11.tracks, cai.turnier.12.places (turnier-hub-oberflaeche v2)
    expect(K9_ACTION_IDS).toHaveLength(63);
    expect(Object.keys(K9_ACTION_DEFINITIONS)).toHaveLength(63);
    expect(Object.keys(K9_ACTION_SCHEMAS)).toHaveLength(63);
    expect(new AgendaActionPolicy()).toBeInstanceOf(AgendaActionPolicy);
    expect(new TournamentJobPolicy()).toBeInstanceOf(TournamentJobPolicy);
    const sets = createK9ToolSets(k9Dependencies(k7Client(async () => null)));
    expect(sets.meeting.listDefinitions()).toHaveLength(11);
    expect(sets.tournament.listDefinitions()).toHaveLength(52);
  });

  test("corrects aggregate risk drift and keeps Meeting/Tournament permissions separate", () => {
    const meeting = K9_ACTION_DEFINITIONS["cai.meeting.03.agenda_list_show_create_update_delete_reorder_start_complete_skip_appr"];
    expect(meeting.operations.list!).toMatchObject({ risk_class: "read", required_scopes: ["meeting.read"] });
    expect(meeting.operations.update!).toMatchObject({ risk_class: "critical_write", execution_gate: "agenda_confirmation", required_scopes: ["meeting.write"] });
    expect(meeting.operations.update!.permission_policy.any_of).toContain("can_manage_agenda_items");
    const participant = K9_ACTION_DEFINITIONS["cai.tournament.14.mannschaft"].operations.create!;
    expect(participant).toMatchObject({ risk_class: "reversible_write", execution_gate: "write_safety", required_scopes: ["event.write"] });
    expect(participant.permission_policy.any_of).toContain("manage_tournament_participants");
  });

  test("TC-03: a participant without meeting-manage rights cannot see agenda mutation branches", () => {
    const meeting = createK9ToolSets(k9Dependencies(k7Client(async () => null))).meeting;
    const definitions = meeting.listVisible({
      context: k8Context(["meeting.read", "meeting.write"]),
      capability_snapshot: k8Capability({ can_view: true }),
    });
    const agenda = definitions.find((definition) => definition.action_id === "cai.meeting.03.agenda_list_show_create_update_delete_reorder_start_complete_skip_appr");
    expect(Object.keys(agenda?.operations ?? {})).toEqual(["list", "show"]);
  });

  test("TC-04: an agenda mutation has no effect before a matching second confirmation", async () => {
    let patches = 0;
    const meeting = createK9ToolSets(k9Dependencies(k7Client(async (request) => {
      if (request.method === "GET") return { id: k9AgendaId, title: "Bericht des Vorstands", status: "planned" };
      patches++;
      return { id: k9AgendaId, title: "Bericht des Vorstands", status: "updated" };
    }))).meeting;
    const request = {
      action_id: "cai.meeting.03.agenda_list_show_create_update_delete_reorder_start_complete_skip_appr" as const,
      input: { club_id: k7ClubId, operation: "update" as const, agenda_item_id: k9AgendaId, changes: { title: "Neuer Titel" } },
      context: k8Context(["meeting.write"]),
      capability_snapshot: k8Capability({ can_manage_agenda_items: true }),
    };
    const first = await meeting.execute(request);
    expect(first.status).toBe("confirmation_required");
    expect(patches).toBe(0);
    const preview = (first.result as Record<string, JsonValue>).preview as Record<string, JsonValue>;
    const second = await meeting.execute({ ...request, input: { ...request.input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } } });
    expect(second.status).toBe("completed");
    expect(patches).toBe(1);
  });

  test("TC-05: a large tournament schedule returns a job handle without backend execution", async () => {
    let calls = 0;
    const tournament = createK9ToolSets(k9Dependencies(k7Client(async () => { calls++; return null; }))).tournament;
    const result = await tournament.execute({
      action_id: "cai.tournament.28.schedule_generate",
      input: { club_id: k7ClubId, tournament_id: k9TournamentId, match_minutes: 15, field_count: 4 },
      context: k8Context(["event.write"]),
      capability_snapshot: k8Capability({ manage_tournaments: true }),
    });
    expect(result.status).toBe("queued");
    expect(result.result).toEqual({ job_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", status: "queued" });
    expect(calls).toBe(0);
  });

  test("TC-06: multi-day tournament matches preserve timezone, day segments and stable ordering", () => {
    const result = stableTournamentMatches([
      { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", starts_at: "2026-03-29T23:00:00.000Z", ends_at: "2026-03-30T00:00:00.000Z", match_number: 3 },
      { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", starts_at: "2026-03-28T23:30:00.000Z", ends_at: "2026-03-30T00:30:00.000Z", match_number: 2 },
      { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", starts_at: "2026-03-28T23:30:00.000Z", ends_at: "2026-03-29T00:00:00.000Z", match_number: 1 },
    ], "Europe/Berlin") as Record<string, JsonValue>;
    expect((result.items as Array<Record<string, JsonValue>>).map((match) => match.id)).toEqual([
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    ]);
    expect((result.items as Array<Record<string, JsonValue>>)[1]!.day_segments).toHaveLength(2);
    expect(result.timezone).toBe("Europe/Berlin");
  });

  test("minimizes participant data and accepts remote file IDs instead of local paths", async () => {
    const tournament = createK9ToolSets(k9Dependencies(k7Client(async () => [{
      id: k7MemberId, name: "Anna Beispiel", participant_kind: "individual", registration_status: "confirmed",
      member_id: k7MemberId, captain_member_id: k7MemberId, email: "anna@example.org", phone: "+49 123", participant_metadata: { secret: "hidden" },
    }]))).tournament;
    const result = await tournament.execute({
      action_id: "cai.tournament.13.participants",
      input: { club_id: k7ClubId, tournament_id: k9TournamentId },
      context: k8Context(["event.read"]),
      capability_snapshot: k8Capability({ view_tournaments: true }),
    });
    expect(result.result).toEqual({ items: [{ participant_id: k7MemberId, name: "Anna Beispiel", participant_kind: "individual", registration_status: "confirmed" }], returned: 1, truncated: false });
    expect(JSON.stringify(result)).not.toMatch(/member_id|email|phone|metadata|secret/iu);
    expect(K9_ACTION_SCHEMAS["cai.meeting.11.attachment_list_add_remove"].input.parse({ club_id: k7ClubId, operation: "add", entry_id: k9AgendaId, file_id: k7MemberId })).toMatchObject({ file_id: k7MemberId });
    expect(() => K9_ACTION_SCHEMAS["cai.meeting.11.attachment_list_add_remove"].input.parse({ club_id: k7ClubId, operation: "add", entry_id: k9AgendaId, file_id: "C:\\private\\protocol.pdf" })).toThrow();
    expect(JSON.stringify(K9_ACTION_DEFINITIONS)).not.toMatch(/log-service|log_service|meetinglogtool|synchronoustournamentbulkrun/iu);
  });
});

const k10ObjectId = "12121212-1212-4212-8212-121212121212";
const k10ReservationId = "13131313-1313-4313-8313-131313131313";

function k10Dependencies(client: ComvenioApiClient): K10ExecutionDependencies {
  return {
    client,
    write_safety: { async execute(_request, mutation) { return mutation(); } },
  };
}

describe("K10 booking, object and task adapter contract", () => {
  test("TC-01/TC-02: exposes all required entities and exactly 13/11/15 action contracts", () => {
    expect(K10_BOOKING_ACTION_IDS).toHaveLength(13); // +1 cai.booking.13 (objekt-anlage v1)
    expect(K10_OBJECT_ACTION_IDS).toHaveLength(11); // +2 cai.object.10, cai.object.11 (objekt-anlage v1)
    expect(K10_TASK_ACTION_IDS).toHaveLength(15); // +1 cai.task.15.help_offer (shift-confirmation v1.1 § 7, DEV only)
    expect(K10_ACTION_IDS).toHaveLength(39);
    expect(Object.keys(K10_ACTION_DEFINITIONS)).toHaveLength(39);
    expect(Object.keys(K10_ACTION_SCHEMAS)).toHaveLength(39);
    const client = k7Client(async () => []);
    const availability = new AvailabilityContract(client);
    expect(new BookingConflictPolicy(availability)).toBeInstanceOf(BookingConflictPolicy);
    const sets = createK10ToolSets(k10Dependencies(client));
    expect(sets.booking.listDefinitions()).toHaveLength(13);
    expect(sets.object.listDefinitions()).toHaveLength(11);
    expect(sets.task.listDefinitions()).toHaveLength(15);
  });

  test("TC-03: booking reads require an explicit club, bounded range and IANA timezone", () => {
    const schema = K10_ACTION_SCHEMAS["cai.booking.01.list"].input;
    expect(schema.parse({
      club_id: k7ClubId,
      operation: "list",
      from: "2026-07-21T08:00:00+02:00",
      to: "2026-07-21T18:00:00+02:00",
      timezone: "Europe/Berlin",
    })).toMatchObject({ club_id: k7ClubId, timezone: "Europe/Berlin", limit: 50, offset: 0 });
    expect(() => schema.parse({ club_id: k7ClubId, operation: "list", timezone: "Europe/Berlin" })).toThrow();
    expect(() => schema.parse({ club_id: k7ClubId, operation: "list", from: "2026-07-21", to: "2026-07-22", timezone: "GMT+2" })).toThrow();
  });

  test("TC-04: a conflict introduced after preview prevents every booking mutation", async () => {
    let reservationReads = 0;
    let posts = 0;
    const client = k7Client(async (request): Promise<JsonValue> => {
      if (request.method === "POST") {
        posts++;
        return { id: k10ReservationId, club_id: k7ClubId, object_id: k10ObjectId };
      }
      if (request.path === `/objects/${k10ObjectId}`) return {
        id: k10ObjectId, club_id: k7ClubId, name: "Vereinsheim", is_active: true, booking_granularity: "30min", min_duration_minutes: 30, max_duration_minutes: 480,
      };
      if (request.path === `/object-reservations/object/${k10ObjectId}`) {
        reservationReads++;
        return reservationReads === 1 ? [] : [{
          id: "14141414-1414-4414-8414-141414141414", club_id: k7ClubId, object_id: k10ObjectId,
          start_time: "2026-07-21T10:30:00+02:00", end_time: "2026-07-21T11:30:00+02:00", status: "approved",
          title: "Private Buchung", resp_member_id: k7MemberId,
        }];
      }
      if (request.path === `/object-booking-rules/object/${k10ObjectId}`) return [];
      return null;
    });
    const booking = createK10ToolSets(k10Dependencies(client)).booking;
    const request = {
      action_id: "cai.booking.03.create" as const,
      input: {
        club_id: k7ClubId, object_id: k10ObjectId,
        start_time: "2026-07-21T10:00:00+02:00", end_time: "2026-07-21T12:00:00+02:00", timezone: "Europe/Berlin", title: "Training",
      },
      context: k8Context(["booking.write", "object.read"]),
      capability_snapshot: k8Capability({}),
    };
    const first = await booking.execute(request);
    expect(first.status).toBe("confirmation_required");
    expect(posts).toBe(0);
    const preview = (first.result as Record<string, JsonValue>).preview as Record<string, JsonValue>;
    expect(JSON.stringify(preview)).not.toMatch(/Private Buchung|resp_member_id/iu);
    await expect(booking.execute({
      ...request,
      input: { ...request.input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } },
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(posts).toBe(0);
  });

  test("TC-05: users without object management can read objects but cannot see write actions", () => {
    const object = createK10ToolSets(k10Dependencies(k7Client(async () => []))).object;
    const visible = object.listVisible({
      context: k8Context(["object.read", "object.write"]),
      capability_snapshot: k8Capability({}),
    });
    expect(visible.map((definition) => definition.action_id)).toContain("cai.object.01.list");
    expect(visible.map((definition) => definition.action_id)).not.toContain("cai.object.03.create");
    expect(visible.map((definition) => definition.action_id)).not.toContain("cai.object.04.update");
  });

  test("TC-06: schemas exclude implicit reservations, cross-club task moves, logs and free payloads", () => {
    expect(() => K10_ACTION_SCHEMAS["cai.task.07.update"].input.parse({
      club_id: k7ClubId, task_id: k10ReservationId, changes: { task_context_id: k10ObjectId },
    })).toThrow();
    expect(() => K10_ACTION_SCHEMAS["cai.booking.03.create"].input.parse({
      club_id: k7ClubId, object_id: k10ObjectId, start_time: "2026-07-21T10:00:00+02:00", end_time: "2026-07-21T12:00:00+02:00",
      timezone: "Europe/Berlin", reservation_hold: true,
    })).toThrow();
    const serialized = JSON.stringify(K10_ACTION_DEFINITIONS);
    expect(serialized).not.toMatch(/log-service|log_service|implicitreservation|crossclubtaskmove/iu);
    expect(serialized).not.toMatch(/local_path|file_path|credential|secret/iu);
  });

  // The service refuses a new booking inside a block (object-service, objekt-anlage v1 § 2.5).
  test("a blocked object is busy for every new time, what a booking already occupies stays changeable", async () => {
    const block = { id: "15151515-1515-4515-8515-151515151515", object_id: k10ObjectId, reason: "Platz gesperrt", start_time: "2026-07-21T11:30:00+02:00" };
    const asked: unknown[] = [];
    const availability = (blocks: JsonValue[]) => new AvailabilityContract(k7Client(async (request): Promise<JsonValue> => {
      if (request.path === `/objects/${k10ObjectId}`) return { id: k10ObjectId, club_id: k7ClubId, name: "Vereinsheim", is_active: true };
      if (request.path === `/object-blocks/club/${k7ClubId}`) { asked.push(request.query); return blocks; }
      return [];
    }));
    const wanted = { club_id: k7ClubId, object_id: k10ObjectId, from: "2026-07-21T10:00:00+02:00", to: "2026-07-21T12:00:00+02:00", timezone: "Europe/Berlin" };
    const context = k8Context(["booking.write", "object.read"]);
    const busy = { status: "BUSY", slots: [{ from: "2026-07-21T09:30:00.000Z", to: "2026-07-21T10:00:00.000Z", status: "BUSY", reason: "OBJECT_BLOCKED" }] };
    // With an end after the booking, and without an end: until somebody lifts it.
    for (const end_time of ["2026-07-21T15:00:00+02:00", null]) {
      const result = await availability([{ ...block, end_time }]).check(wanted, context);
      expect(result).toMatchObject(busy);
      expect(JSON.stringify(result)).not.toContain("gesperrt");
    }
    expect(asked[0]).toEqual({ object_id: k10ObjectId, from: "2026-07-21T08:00:00.000Z", to: "2026-07-21T10:00:00.000Z" });
    // Another object, a block that begins as the booking ends, and no block at all.
    for (const free of [[{ ...block, object_id: k7MemberId, end_time: null }], [{ ...block, start_time: wanted.to, end_time: null }], []]) {
      expect((await availability(free).check(wanted, context)).status).toBe("AVAILABLE");
    }
    // A booking that is changed: only the time it did not occupy before is new (object-service, _newly_taken).
    const changed = (held: { from: string; to: string } | null | undefined, to = wanted.to) =>
      availability([{ ...block, end_time: null }]).check({ ...wanted, to, exclude_reservation_id: k10ReservationId, ...(held === undefined ? {} : { held }) }, context);
    expect(await changed({ from: wanted.from, to: "2026-07-21T11:00:00+02:00" })).toMatchObject(busy);
    expect(await changed({ from: wanted.from, to: "2026-07-21T11:45:00+02:00" })).toMatchObject({ status: "BUSY", slots: [{ from: "2026-07-21T09:45:00.000Z", to: "2026-07-21T10:00:00.000Z" }] });
    expect((await changed({ from: "2026-07-21T11:00:00+02:00", to: "2026-07-21T13:00:00+02:00" })).status).toBe("AVAILABLE");
    // From another object everything is new; an approval changes no time and asks for no block.
    expect(await changed(undefined)).toMatchObject(busy);
    asked.length = 0;
    expect((await changed(null)).status).toBe("AVAILABLE");
    expect(asked).toEqual([]);
  });

  test("which time of a changed booking is new", async () => {
    const stored = { id: k10ReservationId, club_id: k7ClubId, object_id: k10ObjectId, start_time: "2026-07-21T10:00:00+02:00", end_time: "2026-07-21T11:00:00+02:00", status: "approved" };
    const held = { from: stored.start_time, to: stored.end_time };
    const asks = async (operation: "update" | "approve", more: Record<string, JsonValue> = {}, current: Record<string, JsonValue> = {}) => {
      const action = operation === "update" ? "cai.booking.04.update" : "cai.booking.05.approve", definition = K10_ACTION_DEFINITIONS[action];
      const [request] = await availabilityRequestsForMutation({
        definition, operation: definition.operations[operation]!, context: k8Context(["booking.write", "object.read"]), capability_snapshot: k8Capability({}),
        input: { club_id: k7ClubId, reservation_id: k10ReservationId, object_id: k10ObjectId, timezone: "Europe/Berlin", ...more },
      } satisfies K10MutationRequest, k7Client(async (): Promise<JsonValue> => ({ ...stored, ...current })));
      return request!;
    };
    expect(await asks("update", { changes: { end_time: "2026-07-21T12:00:00+02:00" } })).toMatchObject({ from: stored.start_time, to: "2026-07-21T12:00:00+02:00", exclude_reservation_id: k10ReservationId, held });
    expect((await asks("approve")).held).toBeNull();
    // Cancelled, it occupies nothing; on another object neither.
    for (const status of ["cancelled", "rejected"]) expect("held" in await asks("update", { changes: { title: "Neu" } }, { status })).toBe(false);
    expect("held" in await asks("update", { changes: { title: "Neu" } }, { object_id: k7MemberId })).toBe(false);
  });

  test("participants never name a club; the sign-in decides it", () => {
    const participants = K10_ACTION_SCHEMAS["cai.booking.10.participant_list_show_add_add_groups_update_remove"].input;
    expect(participants.parse({
      club_id: k7ClubId, operation: "add", reservation_id: k10ReservationId, participant: { member_id: k7MemberId },
    })).toMatchObject({ participant: { member_id: k7MemberId, status: "invited" } });
    expect(() => participants.parse({
      club_id: k7ClubId, operation: "add", reservation_id: k10ReservationId, participant: { club_id: k7ClubId, member_id: k7MemberId },
    })).toThrow();
    expect(() => K10_ACTION_SCHEMAS["cai.booking.03.create"].input.parse({
      club_id: k7ClubId, object_id: k10ObjectId, start_time: "2026-07-21T10:00:00+02:00", end_time: "2026-07-21T12:00:00+02:00",
      timezone: "Europe/Berlin", participants: [{ club_id: k7ClubId, member_id: k7MemberId }],
    })).toThrow();
  });

  test("a booking with participants sends the signed-in club on each participant", async () => {
    let body: JsonValue | undefined;
    const client = k7Client(async (request): Promise<JsonValue> => {
      if (request.method === "POST") {
        body = request.body;
        return { id: k10ReservationId, club_id: k7ClubId, object_id: k10ObjectId };
      }
      if (request.path === `/objects/${k10ObjectId}`) return {
        id: k10ObjectId, club_id: k7ClubId, name: "Vereinsheim", is_active: true, booking_granularity: "30min", min_duration_minutes: 30, max_duration_minutes: 480,
      };
      if (request.path === `/object-reservations/object/${k10ObjectId}`) return [];
      if (request.path === `/object-booking-rules/object/${k10ObjectId}`) return [];
      return null;
    });
    const booking = createK10ToolSets(k10Dependencies(client)).booking;
    const request = {
      action_id: "cai.booking.03.create" as const,
      input: {
        club_id: k7ClubId, object_id: k10ObjectId, start_time: "2026-07-21T10:00:00+02:00", end_time: "2026-07-21T12:00:00+02:00",
        timezone: "Europe/Berlin", title: "Training", participants: [{ member_id: k7MemberId }],
      },
      context: k8Context(["booking.write", "object.read"]),
      capability_snapshot: k8Capability({}),
    };
    const preview = ((await booking.execute(request)).result as Record<string, JsonValue>).preview as Record<string, JsonValue>;
    await booking.execute({
      ...request,
      input: { ...request.input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } },
    });
    expect((body as Record<string, JsonValue>).participants).toEqual([
      { member_id: k7MemberId, status: "invited", is_guest: false, club_id: k7ClubId },
    ]);
  });

  test("club design accepts the landing flag the public site reads", () => {
    const design = K7_ACTION_SCHEMAS["cai.club.05.design"].input;
    expect(design.parse({ club_id: k7ClubId, design_settings: { custom_template_config: { landing: false } } }))
      .toMatchObject({ design_settings: { custom_template_config: { landing: false } } });
    expect(() => design.parse({ club_id: k7ClubId, design_settings: { custom_template_config: { landing: "no" } } })).toThrow();
  });

  test("guest statistics are aggregate-only and omit guest/member identifiers", () => {
    const result = minimizeGuestStatistics({
      club_id: k7ClubId, total_guests: 2, total_fee: 10,
      members: [{ resp_member_id: k7MemberId, total_guests: 2, total_bookings_with_guests: 1, total_fee: 10, guests: [{ guest_name: "Privat", guest_email: "privat@example.org" }] }],
    });
    expect(result).toEqual({
      club_id: k7ClubId, from_date: null, to_date: null, total_guests: 2, total_fee: 10,
      members: [{ total_guests: 2, total_bookings_with_guests: 1, total_fee: 10 }], truncated: false,
    });
    expect(JSON.stringify(result)).not.toMatch(/resp_member_id|guest_name|guest_email|privat@example/iu);
  });
});

const k11RecipeId = "15151515-1515-4515-8515-151515151515";
const k11MenuId = "16161616-1616-4616-8616-161616161616";
const k11ShoppingListId = "17171717-1717-4717-8717-171717171717";
const k11IngredientId = "18181818-1818-4818-8818-181818181818";

function k11Dependencies(client: ComvenioApiClient): K11ExecutionDependencies {
  return {
    client,
    write_safety: { async execute(_request, mutation) { return mutation(); } },
    job_starter: {
      supports() { return true; },
      async start() {
        return {
          job_id: "19191919-1919-4919-8919-191919191919",
          status: "queued",
          file: { file_id: "20202020-2020-4020-8020-202020202020", mime_type: "application/pdf", name: "einkaufsliste.pdf" },
        };
      },
    },
  };
}

describe("K11 recipe, ingredient, shopping and menu adapter contract", () => {
  test("TC-01/TC-02: exposes all six entities and exactly 6/5/11/23/2/12 actions", () => {
    expect(K11_RECIPE_ACTION_IDS).toHaveLength(6);
    expect(K11_INGREDIENT_ACTION_IDS).toHaveLength(5);
    expect(K11_INGREDIENT_CATEGORY_ACTION_IDS).toHaveLength(11);
    expect(K11_SHOPPING_ACTION_IDS).toHaveLength(23);
    expect(K11_TEMPLATE_ACTION_IDS).toHaveLength(2);
    expect(K11_MENU_ACTION_IDS).toHaveLength(12); // +1 cai.menu.12.allergen_review (lageplan-3d v2, DEV only)
    expect(K11_ACTION_IDS).toHaveLength(59);
    expect(Object.keys(K11_ACTION_DEFINITIONS)).toHaveLength(59);
    expect(Object.keys(K11_ACTION_SCHEMAS)).toHaveLength(59);
    const sets = createK11ToolSets(k11Dependencies(k7Client(async () => [])));
    expect({
      recipe: sets.recipe.listDefinitions().length,
      ingredient: sets.ingredient.listDefinitions().length,
      ingredient_category: sets.ingredient_category.listDefinitions().length,
      shopping: sets.shopping.listDefinitions().length,
      template: sets.template.listDefinitions().length,
      menu: sets.menu.listDefinitions().length,
    }).toEqual({ recipe: 6, ingredient: 5, ingredient_category: 11, shopping: 23, template: 2, menu: 12 });
  });

  test("corrects the legacy from-template risk and confirms implicit ingredient creation", () => {
    const operation = K11_ACTION_DEFINITIONS["cai.recipe.02.from_template"].operations.create!;
    expect(operation).toMatchObject({ risk_class: "critical_write", execution_gate: "confirmation", required_scopes: ["supply.write"] });
    expect(operation.backend_routes).toEqual(expect.arrayContaining([
      expect.objectContaining({ method: "POST", normalized_path_template: "/global-dish-templates/create-recipe" }),
    ]));
  });

  test("TC-03: anonymous menus reuse the public contract and strip costs, suppliers and tenant internals", () => {
    const contracts = createK11ToolSets(k11Dependencies(k7Client(async () => null))).menu.publicReadContracts();
    expect(contracts.map((contract) => contract.alias)).toEqual(["public_menu", "public_event_menu"]);
    expect(contracts[0]).toMatchObject({ normalized_path_template: "/menu/club/{club_id}/menus/{menu_id}/public" });
    const result = new PublicResponseRedactor().redact({
      alias: "public_menu",
      request_id: k8Context([]).request_id,
      expected_club_id: k7ClubId,
      response: {
        id: k11MenuId,
        club_id: k7ClubId,
        name: "Sommerfest",
        description: "Speisen und Getränke",
        category: "Fest",
        supplier: { name: "Interner Lieferant", price_list: "secret" },
        total_ingredient_cost: 99.5,
        design_config: { internal_draft_id: "secret" },
        items: [{
          id: k11IngredientId,
          name: "Vereinsburger",
          selling_price: 7.5,
          price_options: [{ label: "Einzeln", price: 7.5 }, { label: "Menü", price: 10.5 }],
          ingredient_cost: 2.25,
          supplier_id: k11RecipeId,
          is_active: true,
        }],
      },
    });
    expect(result).toEqual({
      id: k11MenuId,
      name: "Sommerfest",
      description: "Speisen und Getränke",
      category: "Fest",
      design: null,
      items: [{ id: k11IngredientId, name: "Vereinsburger", description: null, price: 7.5, price_options: [{ label: "Einzeln", price: 7.5 }, { label: "Menü", price: 10.5 }], category: null, type: null, is_available: true }],
    });
    expect(JSON.stringify(result)).not.toMatch(/club_id|supplier|ingredient_cost|internal|secret/iu);
  });

  test("accepts named price options for menu create and update actions", () => {
    const priceOptions = [{ label: "0,2 l", price: 4.2 }, { label: "Flasche", price: 15.6 }];
    expect(K11_ACTION_SCHEMAS["cai.menu.04.add_item"].input.parse({
      club_id: k7ClubId,
      menu_id: k11MenuId,
      item: { recipe_id: k11RecipeId, name: "Riesling", price_options: priceOptions },
    })).toBeDefined();
    expect(K11_ACTION_SCHEMAS["cai.menu.05.update_item"].input.parse({
      club_id: k7ClubId,
      item_id: k11IngredientId,
      changes: { price_options: priceOptions },
    })).toBeDefined();
  });

  test("TC-04: quantity scaling is read-only and missing prices remain UNKNOWN", async () => {
    const methods: string[] = [];
    const recipe = createK11ToolSets(k11Dependencies(k7Client(async (request) => {
      methods.push(request.method);
      return {
        id: k11RecipeId,
        club_id: k7ClubId,
        name: "Pfannkuchen",
        total_ingredient_cost: null,
        recipe_ingredients: [
          { ingredient_id: k11IngredientId, quantity: 1.5, unit: "kg", ingredient: { id: k11IngredientId, name: "Mehl" } },
          { ingredient_id: k11MenuId, quantity: null, unit: null, ingredient: { id: k11MenuId, name: "Salz" } },
        ],
      };
    }))).recipe;
    const result = await recipe.execute({
      action_id: "cai.recipe.04.show",
      input: { club_id: k7ClubId, recipe_id: k11RecipeId, portions: 4 },
      context: k8Context(["supply.read"]),
      capability_snapshot: k8Capability({ manage_menus: true }),
    });
    expect(methods).toEqual(["GET"]);
    expect(result.result).toMatchObject({
      requested_portions: 4,
      cost_state: "UNKNOWN",
      scaled_ingredients: [
        expect.objectContaining({ ingredient_id: k11IngredientId, quantity: 6, unit: "kg", quantity_state: "KNOWN" }),
        expect.objectContaining({ ingredient_id: k11MenuId, quantity: null, unit: null, quantity_state: "MISSING" }),
      ],
    });
  });

  test("TC-05: large shopping exports return a job and remote file reference without a synchronous backend call", async () => {
    let backendCalls = 0;
    const shopping = createK11ToolSets(k11Dependencies(k7Client(async () => { backendCalls++; return null; }))).shopping;
    const result = await shopping.execute({
      action_id: "cai.shopping.06.show",
      input: { club_id: k7ClubId, operation: "export", shopping_list_id: k11ShoppingListId, format: "pdf" },
      context: k8Context(["supply.read", "files.export"]),
      capability_snapshot: k8Capability({ manage_shopping_lists: true }),
    });
    expect(result.status).toBe("queued");
    expect(result.result).toEqual({
      job_id: "19191919-1919-4919-8919-191919191919",
      status: "queued",
      file: { file_id: "20202020-2020-4020-8020-202020202020", mime_type: "application/pdf", name: "einkaufsliste.pdf" },
    });
    expect(backendCalls).toBe(0);
  });

  test("permission-filtered discovery separates menu writers from shopping managers while Supply governs procurement", () => {
    const sets = createK11ToolSets(k11Dependencies(k7Client(async () => [])));
    const menuWriter = {
      context: k8Context(["supply.read", "supply.write", "files.export"]),
      capability_snapshot: k8Capability({ create_menus: true, manage_menus: true }),
    };
    expect(sets.menu.listVisible(menuWriter).map((definition) => definition.action_id)).toContain("cai.menu.01.create");
    const menuWriterShoppingActions = sets.shopping.listVisible(menuWriter)
      .map((definition) => definition.action_id);
    expect(
      menuWriterShoppingActions.filter((actionId) => !actionId.includes(".procurement.")),
    ).toHaveLength(0);
    expect(
      menuWriterShoppingActions.filter((actionId) => actionId.includes(".procurement.")),
    ).toHaveLength(8);

    const shoppingManager = {
      context: k8Context(["supply.read", "supply.write", "files.export"]),
      capability_snapshot: k8Capability({ manage_shopping_lists: true }),
    };
    expect(sets.shopping.listVisible(shoppingManager).map((definition) => definition.action_id)).toContain("cai.shopping.07.create");
    expect(sets.ingredient.listVisible(shoppingManager).map((definition) => definition.action_id)).not.toContain("cai.ingredient.03.create");
  });

  test("TC-06: schemas exclude auto-purchase, hidden costs, unsafe CSS, local paths and free payloads", () => {
    expect(() => K11_ACTION_SCHEMAS["cai.recipe.01.create"].input.parse({
      club_id: k7ClubId,
      name: "Suppe",
      auto_purchase: true,
      hidden_cost: 5,
    })).toThrow();
    expect(() => K11_ACTION_SCHEMAS["cai.menu.08.style"].input.parse({
      club_id: k7ClubId,
      menu_id: k11MenuId,
      design: { custom_css: "@import url('https://example.org/private.css')" },
    })).toThrow();
    expect(() => K11_ACTION_SCHEMAS["cai.menu.08.style"].input.parse({
      club_id: k7ClubId,
      menu_id: k11MenuId,
      design: { headerImageUrl: "C:\\private\\menu.png" },
    })).toThrow();
    const serialized = JSON.stringify({ definitions: K11_ACTION_DEFINITIONS, schemas: Object.keys(K11_ACTION_SCHEMAS) });
    expect(serialized).not.toMatch(/automaticpurchaseorder|hidden.?cost.?disclosure|backend.?llm|local_path|file_path/iu);
  });
});

const k12NewsId = "21212121-2121-4121-8121-212121212121";
const k12FileId = "22222222-2222-4222-8222-222222222222";
const k12FolderId = "23232323-2323-4323-8323-232323232323";

function k12Dependencies(client: ComvenioApiClient): K12ExecutionDependencies {
  return {
    client,
    write_safety: { async execute(_request, mutation) { return mutation(); } },
    job_starter: {
      supports() { return true; },
      async start() {
        return { job_id: "24242424-2424-4424-8424-242424242424", status: "queued", file: { file_id: "25252525-2525-4525-8525-252525252525", name: "ergebnis.pdf", mime_type: "application/pdf" } };
      },
    },
  };
}

describe("K12 homepage, community, schema, verify, data and news adapter contract", () => {
  test("TC-01/TC-02: exposes six toolsets and exactly 5/6/2/6/35/9 actions", () => {
    // homepage: preview, apply, show, screenshot (2026-08-29) — plus convert
    // (comvenio-cli-doku 06 §4.3, 2026-09-29). Die Zahl ist ein Riegel gegen
    // unbemerkte Aktionen, kein Deckel: Wer eine hinzufuegt, zieht sie hier
    // bewusst mit. community: show, preview, apply, screenshot, design
    // (community-hub 14, 2026-10-06), club_page (community-hub 15, 2026-10-07).
    expect(K12_HOMEPAGE_ACTION_IDS).toHaveLength(5);
    expect(K12_COMMUNITY_ACTION_IDS).toHaveLength(6);
    expect(K12_SCHEMA_ACTION_IDS).toHaveLength(2);
    expect(K12_VERIFY_ACTION_IDS).toHaveLength(6);
    expect(K12_DATA_ACTION_IDS).toHaveLength(35);
    expect(K12_NEWS_ACTION_IDS).toHaveLength(9);
    expect(K12_ACTION_IDS).toHaveLength(63);
    expect(Object.keys(K12_ACTION_DEFINITIONS)).toHaveLength(63);
    expect(Object.keys(K12_ACTION_SCHEMAS)).toHaveLength(63);
    const sets = createK12ToolSets(k12Dependencies(k7Client(async () => [])));
    expect({ homepage: sets.homepage.listDefinitions().length, community: sets.community.listDefinitions().length, schema: sets.schema.listDefinitions().length, verify: sets.verify.listDefinitions().length, data: sets.data.listDefinitions().length, news: sets.news.listDefinitions().length }).toEqual({ homepage: 5, community: 6, schema: 2, verify: 6, data: 35, news: 9 });
    expect(sets.schema.coverage_status).toBe("core-partial");
    expect(sets.schema.listDefinitions().every((definition) => definition.coverage_status === "core-partial")).toBe(true);
  });

  test("TC-03: public news reuse K6 contracts and drop drafts, tenant IDs and management metadata", async () => {
    const news = createK12ToolSets(k12Dependencies(k7Client(async () => ([
      { id: k12NewsId, club_id: k7ClubId, title: "Sommerfest", content: "Öffentlich", teaser: "Rückblick", visibility_scope: "public", is_draft: false, published_at: "2026-07-20T10:00:00Z", created_by: k7SubjectId },
      { id: "26262626-2626-4626-8626-262626262626", club_id: k7ClubId, title: "Interner Entwurf", content: "Geheim", visibility_scope: "public", is_draft: true, created_by: k7SubjectId },
    ] as JsonValue)))).news;
    expect(news.publicReadContracts().map((contract) => contract.alias)).toEqual(["public_news", "public_news_detail", "public_department_news"]);
    const result = await news.execute({
      action_id: "cai.news.01.list",
      input: { club_id: k7ClubId, operation: "public", limit: 20, offset: 0 },
      context: k8Context(["public.read"]),
      capability_snapshot: k8Capability({}),
    });
    expect(JSON.stringify(result)).toContain("Sommerfest");
    expect(JSON.stringify(result)).not.toMatch(/Interner Entwurf|Geheim|created_by|club_id/iu);
  });

  test("TC-04: homepage and news previews create only expiring preview resources", async () => {
    const calls: Array<{ method: string; path: string }> = [];
    const client = k7Client(async (request) => {
      calls.push({ method: request.method, path: request.path });
      if (request.path === "/files/download-url") return { url: "https://files.example.org/signed-cover", expires_in: 300 } as JsonValue;
      return { preview_id: "27272727-2727-4727-8727-272727272727", preview_url: "https://web.comvenio.app/preview/2727", expires_at: "2026-07-21T14:00:00Z" } as JsonValue;
    });
    const sets = createK12ToolSets(k12Dependencies(client));
    const homepage = await sets.homepage.execute({
      action_id: "cai.homepage.01.preview",
      input: { club_id: k7ClubId, tabs: [{ label: "Start", slug: "start", sections: [{ widgets: [{ kind: "news", config: { limit: 5 } }] }] }] },
      context: k8Context(["club.write"]), capability_snapshot: k8Capability({ manage_club_settings: true }),
    });
    expect(homepage.status).toBe("completed");
    const news = await sets.news.execute({
      action_id: "cai.news.07.preview",
      input: { club_id: k7ClubId, title: "Vorschau", content: "<h2>Hallo</h2>", cover_file_id: k12FileId },
      context: k8Context(["content.write"]), capability_snapshot: k8Capability({ manage_news: true }),
    });
    expect(news.status).toBe("completed");
    expect(calls).toEqual([
      { method: "POST", path: `/home-config/${k7ClubId}/preview` },
      { method: "POST", path: "/files/download-url" },
      { method: "POST", path: `/news/club/${k7ClubId}/preview` },
    ]);
    expect(calls.some((call) => /\/bulk$|\/news\/[0-9a-f-]+$/iu.test(call.path))).toBe(false);
  });

  test("TC-05: personal exports require a matching second confirmation and return only a remote file reference", async () => {
    let backendCalls = 0;
    const data = createK12ToolSets(k12Dependencies(k7Client(async () => { backendCalls++; return null; }))).data;
    const request = {
      action_id: "cai.data.35.export_members_bookings" as const,
      input: { club_id: k7ClubId, operation: "members" as const, format: "xlsx" as const },
      context: k8Context(["member.read.details", "files.export"]),
      capability_snapshot: k8Capability({ view_members_details: true }),
    };
    const first = await data.execute(request);
    expect(first.status).toBe("confirmation_required");
    expect(backendCalls).toBe(0);
    const preview = (first.result as Record<string, JsonValue>).preview as Record<string, JsonValue>;
    const second = await data.execute({ ...request, input: { ...request.input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } } });
    expect(second.status).toBe("queued");
    expect(second.result).toEqual({ job_id: "24242424-2424-4424-8424-242424242424", status: "queued", file: { file_id: "25252525-2525-4525-8525-252525252525", name: "ergebnis.pdf", mime_type: "application/pdf" } });
    expect(backendCalls).toBe(0);
  });

  test("file URL resolution never returns presigned URLs to the model", async () => {
    const data = createK12ToolSets(k12Dependencies(k7Client(async () => ({ url: "https://secret-bucket.example.org/object?signature=secret", expires_in: 300 })))).data;
    const result = await data.execute({ action_id: "cai.data.04.url", input: { club_id: k7ClubId, file_id: k12FileId }, context: k8Context(["files.read"]), capability_snapshot: k8Capability({ read_files: true }) });
    expect(result.result).toEqual({ file_id: k12FileId, download_available: true, expires_in: 300 });
    expect(JSON.stringify(result)).not.toMatch(/secret-bucket|signature=|presigned/iu);
  });

  test("permission-filtered discovery keeps file rights and news management separated", () => {
    const sets = createK12ToolSets(k12Dependencies(k7Client(async () => [])));
    const newsManager = { context: k8Context(["content.read", "content.write", "files.read", "files.write"]), capability_snapshot: k8Capability({ manage_news: true }) };
    expect(sets.news.listVisible(newsManager).map((definition) => definition.action_id)).toContain("cai.news.03.create");
    expect(sets.data.listVisible(newsManager).map((definition) => definition.action_id)).not.toContain("cai.data.27.folder_right_add");
    const rightsManager = { context: k8Context(["files.read", "files.write"]), capability_snapshot: k8Capability({ set_rights_files: true }) };
    expect(sets.data.listVisible(rightsManager).map((definition) => definition.action_id)).toContain("cai.data.27.folder_right_add");
    const visibleNews = sets.news.listVisible(rightsManager);
    expect(visibleNews.map((definition) => definition.action_id)).toEqual([
      "cai.news.01.list",
      "cai.news.02.show",
    ]);
    expect(visibleNews.flatMap((definition) => Object.keys(definition.operations))).toEqual([
      "public",
      "public",
    ]);
  });

  test("TC-06: schemas exclude logs, local paths, free HTML scripts and SSRF targets", () => {
    expect(() => K12_ACTION_SCHEMAS["cai.data.06.upload"].input.parse({ club_id: k7ClubId, source_file_id: k12FileId, filename: "C:\\private\\members.xlsx", content_type: "application/vnd.ms-excel", expected_size: 100, context_type: "club" })).toThrow();
    expect(() => K12_ACTION_SCHEMAS["cai.verify.01.url"].input.parse({ club_id: k7ClubId, target_url: "https://127.0.0.1/internal" })).toThrow();
    expect(() => K12_ACTION_SCHEMAS["cai.news.07.preview"].input.parse({ club_id: k7ClubId, title: "X", content: "<script>alert(1)</script>" })).toThrow();
    expect(() => K12_ACTION_SCHEMAS["cai.homepage.01.preview"].input.parse({ club_id: k7ClubId, tabs: [{ label: "Start", slug: "start", sections: [{ widgets: [{ kind: "news", config: { arbitrary_payload: "secret" } }] }] }] })).toThrow();
    expect(() => K12_ACTION_SCHEMAS["cai.data.27.folder_right_add"].input.parse({ club_id: k7ClubId, right: { folder_id: k12FolderId, subject_type: "role", subject_id: k7MemberId } })).toThrow();
    const verify = createK12ToolSets(k12Dependencies(k7Client(async () => null))).verify;
    expect(verify.listVisible({ context: k8Context(["club.read", "files.export"]), capability_snapshot: k8Capability({}) }).map((definition) => definition.action_id)).not.toContain("cai.verify.01.url");
    expect(JSON.stringify(K12_ACTION_DEFINITIONS)).not.toMatch(/log-service|log_service|logserviceinspection|local_path|file_path|playwright-cli|remotion-dir/iu);
  });
});

const k13SponsorId = "31313131-3131-4131-8131-313131313131";
const k13ProductId = "32323232-3232-4232-8232-323232323232";
const k13AssignmentId = "34343434-3434-4434-8434-343434343434";
const k13AssetId = "35353535-3535-4535-8535-353535353535";

function k13Dependencies(client: ComvenioApiClient): K13ExecutionDependencies {
  return {
    client,
    write_safety: { async execute(_request, mutation) { return mutation(); } },
    job_starter: { supports() { return true; }, async start() { return { job_id: "36363636-3636-4636-8636-363636363636", status: "queued", file: { file_id: "37373737-3737-4737-8737-373737373737", name: "sponsorvertrag.pdf", mime_type: "application/pdf" } }; } },
  };
}

describe("K13 sponsor and marketing adapter contract", () => {
  test("TC-01/TC-02: exposes all four required entities and exactly 24 sponsor actions", () => {
    expect(K13_SPONSOR_ACTION_IDS).toHaveLength(24);
    expect(Object.keys(K13_ACTION_DEFINITIONS)).toHaveLength(24);
    expect(Object.keys(K13_ACTION_SCHEMAS)).toHaveLength(24);
    expect(new SponsorToolSet(k13Dependencies(k7Client(async () => []))).listDefinitions()).toHaveLength(24);
    expect(new SponsorVisibilityPolicy()).toBeInstanceOf(SponsorVisibilityPolicy);
    expect(new MarketingAssetContract()).toBeInstanceOf(MarketingAssetContract);
    expect(new SponsorConfirmationPolicy()).toBeInstanceOf(SponsorConfirmationPolicy);
    expect(K13_ACTION_DEFINITIONS["cai.sponsor.15.assignment_list"].operations.list!.risk_class).toBe("read");
  });

  test("TC-03/TC-04: public projection contains only approved presentation fields and private contracts stay private", () => {
    const toolset = createK13ToolSet(k13Dependencies(k7Client(async () => [])));
    const projected = toolset.visibilityPolicy.toPublic({
      id: k13SponsorId,
      company_name: "Muster GmbH",
      logo_url: "https://cdn.example.org/logo.png",
      website_url: "https://muster.example",
      organization_type: "crafts",
      contact_email: "private@example.org",
      contact_phone: "+49 123",
      address: "Privatstraße 1",
      club_id: k7ClubId,
      club_department_id: k8EventId,
      verification_note: "intern",
      contract_file_id: k13AssetId,
    });
    expect(projected).toEqual({ advertiser_id: k13SponsorId, display_name: "Muster GmbH", logo_url: "https://cdn.example.org/logo.png", target_url: "https://muster.example", label: "crafts" });
    expect(JSON.stringify(projected)).not.toMatch(/contact|address|club_id|department|verification|contract|file_id/iu);
    expect(toolset.publicReadContracts()).toEqual([expect.objectContaining({ alias: "public_sponsors", publication_state: "blocked" })]);
    expect(toolset.listVisible({ context: k8Context(["public.read"]), capability_snapshot: k8Capability({}) })).toHaveLength(0);
  });

  test("TC-05: public sponsor changes require a matching second confirmation", async () => {
    const calls: Array<{ method: string; path: string }> = [];
    const sponsor = createK13ToolSet(k13Dependencies(k7Client(async (request) => {
      calls.push({ method: request.method, path: request.path });
      return { id: k13SponsorId, club_id: k7ClubId, company_name: "Muster GmbH", contact_email: "kontakt@example.org", logo_file_id: k13AssetId, is_verified: true };
    })));
    const request = { action_id: "cai.sponsor.06.logo" as const, input: { club_id: k7ClubId, sponsor_id: k13SponsorId, logo_file_id: k13AssetId }, context: k8Context(["sponsor.write", "files.read"]), capability_snapshot: k8Capability({ manage_sponsors: true }) };
    const first = await sponsor.execute(request);
    expect(first.status).toBe("confirmation_required");
    expect(calls).toHaveLength(0);
    const preview = (first.result as Record<string, JsonValue>).preview as Record<string, JsonValue>;
    const second = await sponsor.execute({ ...request, input: { ...request.input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } } });
    expect(second.status).toBe("completed");
    expect(calls).toEqual([{ method: "GET", path: `/files/${k13AssetId}` }, { method: "GET", path: `/advertisers/${k13SponsorId}` }, { method: "PATCH", path: `/advertisers/${k13SponsorId}` }]);
    await expect(sponsor.execute({ ...request, input: { ...request.input, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } } })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
  });

  test("document upload is a server job with a remote asset reference and no synchronous backend call", async () => {
    let calls = 0;
    const sponsor = createK13ToolSet(k13Dependencies(k7Client(async () => { calls++; return null; })));
    const result = await sponsor.execute({ action_id: "cai.sponsor.20.doc_upload", input: { club_id: k7ClubId, assignment_id: k13AssignmentId, asset: { source_file_id: k13AssetId, filename: "vertrag.pdf", content_type: "application/pdf", expected_size: 42 } }, context: k8Context(["sponsor.write", "files.import", "files.write"]), capability_snapshot: k8Capability({ manage_sponsors: true }) });
    expect(result.status).toBe("queued");
    expect(result.result).toEqual({ job_id: "36363636-3636-4636-8636-363636363636", status: "queued", file: { file_id: "37373737-3737-4737-8737-373737373737", name: "sponsorvertrag.pdf", mime_type: "application/pdf" } });
    expect(calls).toBe(0);
  });

  test("TC-06: excludes payment, private public-contract reads, local paths and free asset payloads", () => {
    expect(() => K13_ACTION_SCHEMAS["cai.sponsor.20.doc_upload"].input.parse({ club_id: k7ClubId, assignment_id: k13AssignmentId, asset: { source_file_id: k13AssetId, filename: "C:\\private\\vertrag.pdf", content_type: "application/pdf", expected_size: 42 } })).toThrow();
    expect(() => K13_ACTION_SCHEMAS["cai.sponsor.20.doc_upload"].input.parse({ club_id: k7ClubId, assignment_id: k13AssignmentId, asset: { source_file_id: k13AssetId, filename: "vertrag.pdf", content_type: "application/pdf", expected_size: 42, base64: "secret" } })).toThrow();
    expect(() => K13_ACTION_SCHEMAS["cai.sponsor.03.add"].input.parse({ club_id: k7ClubId, department_id: k8EventId, company_name: "X", contact_email: "x@example.org", website_url: "http://unsafe.example.org" })).toThrow();
    expect(() => K13_ACTION_SCHEMAS["cai.sponsor.03.add"].input.parse({ club_id: k7ClubId, department_id: k8EventId, company_name: "X", contact_email: "x@example.org", website_url: "https://127.0.0.1/internal" })).toThrow();
    expect(() => new MarketingAssetContract().parse({ url: "https://bucket.example.org/private?signature=secret", filename: "x.pdf" })).toThrow();
    expect(JSON.stringify(K13_ACTION_DEFINITIONS)).not.toMatch(/payment|collect|checkout|privatecontractpublicread|log-service|master.?admin|local_path|file_path/iu);
  });
});
