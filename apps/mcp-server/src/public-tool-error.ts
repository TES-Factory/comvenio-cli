import {
  formatPublicError,
  HOURS_INVALID_REASONS,
  isConnectorError,
  publicErrorCode,
  publicFieldNames,
  liveReason,
  publicLiveRefusal,
  publicVisibilityRefusal,
  publicReasonSentence,
  renderPublicError,
  type RequestContext,
} from "@comvenio/connector-contracts";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { copyRefusalExtras } from "./copy-refusal.ts";
import { insufficientScopeToolResult } from "./oauth-tool-challenge.ts";
import { FINANCE_DETAIL_CODES } from "./finance-detail-codes.ts";
import { PERSONA_SERVICE_DETAIL_CODES } from "./development-only.ts";
import { SLOT_PART_WORDS } from "./tools/event-plan/scaffold-count.ts";
import { isClubAction } from "./tools/meeting-tournament/clubs.ts";
import { bookingRefusal } from "./tools/meeting-tournament/booking.ts";
import { clubRefusal } from "./tools/meeting-tournament/clubs-refusals.ts";
import { hubRefusal } from "./tools/meeting-tournament/hub-refusals.ts";
import { venueRefusal } from "./tools/booking-object-task/venue-refusals.ts";

/**
 * Service codes whose reason may reach the customer, each reviewed for what it
 * reveals. The automations of the ai-service (automatisierungen-07 DC-3); a new
 * code joins only after the same review.
 */
/**
 * shift-confirmation v1 § 1, § 3: fixed codes of the task-service. Sent as "<code>", "<code>: <text>"
 * or {"code": …}; only the bare code passes, never a text beside it.
 */
const SHIFT_DETAIL_CODES: readonly string[] = [
  "anfrage_noetig", "schicht_voll", "zustand_passt_nicht", "schicht_begonnen", "schicht_vorbei",
  "schicht_abgesagt", "schicht_abgeschlossen", "keine_schicht", "typwechsel_mit_einteilungen",
  // Beside the contract's list (task-service PR #54): a self entry overlapping an own assignment.
  "ueberschneidung",
];
const SHIFT_DETAIL_SET: ReadonlySet<string> = new Set(SHIFT_DETAIL_CODES);

/**
 * persona-grant-reissue v1 § 9 Nr. 4: the auth-service's conflict codes of the reissue route, sent
 * as {"code": …, "message": …}. The CLI decides by them whether its pending secret stays; only the
 * bare code passes, never the text beside it. They name the state of a test persona of the
 * caller's own club (DEV only), nothing of another club.
 */
const PERSONA_REISSUE_DETAIL_SET: ReadonlySet<string> = new Set([
  "PERSONA_SECRET_REUSED", "PERSONA_REISSUE_RUNNING", "PERSONA_BINDING_AMBIGUOUS", "PERSONA_SCOPES_EMPTY",
]);

const PUBLIC_DETAIL_CODES: ReadonlySet<string> = new Set([
  // event-wochenvorschau v1 § 10: fixed codes the cai.club.11/12 handler reads back from the
  // event-service and ai-service texts (switch, move, key reused, events unreadable, input), and
  // its own plan_id refusal. They come after the club check of the sign-in and name only the
  // state of the caller's own club, nothing of another club or person.
  "weekly_preview_switch_in_progress",
  "weekly_preview_moved",
  "idempotency_conflict",
  "weekly_preview_source_unavailable",
  "weekly_preview_invalid",
  "weekly_preview_plan_id_required",
  // event-wochenvorschau v1.2 W7, W13 S5/S10: the CLI's own refusal of the weekend for a club not
  // in mode `neu` (before any write), and the ai-service's refusal of an outdated client. Both
  // name only the state of the caller's own club or of this program.
  "weekly_preview_weekend_unavailable",
  "automation_client_outdated",
  // v1.2 W5.2, W13 S1/S10: the ai-service's refusal to save weekend (personal automation, club
  // not switched yet); fixed words about the caller's own club, read back from `reason`.
  "weekend_club_only",
  "weekend_not_switched",
  "automation_changed",
  "automation_paused",
  "automation_limit_reached",
  "function_not_automatable",
  "standing_not_allowed",
  "invalid_args",
  "invalid_schedule",
  "invalid_trigger",
  // club-service club_studio_share.py (club-data-read v1 § 4.2, § 4.4), answered only after
  // manage_club_settings as a real club role in the club of the sign-in: a space id bound to another
  // club (the code names no club), a source outside the register or not offered here. share_changed is
  // the connector's own stop of cai.club.43/44 before any write.
  "space_taken",
  "share_source_unknown",
  "source_unknown",
  "share_changed",
  // 404 of the revocation; shown only for cai.club.44 (REVIEWED_NOT_FOUND).
  "share_not_found",
  // club-service club_studio_sign_in_permission (comvenio-sign-in v3 § 4.9, § 6), after manage_club_settings
  // as a real club role in the club of the sign-in: the text of the board is outdated; permission_not_found
  // is the 404 of the revocation (REVIEWED_NOT_FOUND); permission_conflict is the connector's own stop of
  // cai.club.46/47 before any write.
  "notice_outdated",
  "permission_not_found",
  "permission_conflict",
  // club-service club_home_publish.py, 409 on a stale base (community-hub 15 DC-3,
  // BUG 15339d90): the client turns it into the bare code (no changed/added/removed
  // rows), and cai.community.06.club_page publish only sends after assertOwnClubPage
  // tied the tab to the club of the sign-in — the code says nothing about another club.
  "tab_changed",
  // club-service community hub, 409 on a stale version (community-hub 14 DC-3, BUG 947fd9fc):
  // community_error() writes "<CODE>: <fixed text>", the client adds tab ids only as UUIDs.
  // Both answer only after the right check — require_tab_write (member club, can_edit) and
  // _require_responsible on the design — and the CLI refuses a community outside the club
  // of the sign-in (COMMUNITY_NOT_IN_CLUB) before any call; the ids are the caller's own tabs.
  "TAB_VERSION_CONFLICT",
  "DESIGN_VERSION_CONFLICT",
  // finance-service app/routes/finance_crypto.py and app/crypto (Datenhoheit Stufe 2): the
  // state of the caller's own club key. They answer only after the finance right of the
  // caller in the club of the sign-in (cai.finance.40.crypto, the K14 club check) and say
  // nothing about any other club or person. The CLI turns them into its next step.
  "finance_locked",
  "club_encryption_not_set_up",
  "unlock_invalid",
  "device_revoked",
  "public_key_invalid",
  // event-service app/routes/team_season_calendar_sync.py, 409 after _require_manager of the
  // subscription's season (contract calendar-sync-duplicates v1 §3): the duplicate set changed
  // since the preview, or a sync of the subscription runs. Fixed words, nothing of another club.
  "DUPLICATES_CHANGED",
  "CALENDAR_SYNC_ALREADY_RUNNING",
  // event-service app/crud/festival_supply.py (event-festival-catering-supply v1 § 12.13, § 12.14,
  // § 12.17), only after the planner check on the selected club's festival: a newer calculation
  // was stored, the list was computed for another scope, a quantity overflows. The client keeps
  // the code; the nested preview and the stored scope stay behind.
  "superseded",
  "scope_changed",
  "quantity_too_large",
  // event-service app/routes/event_page_scaffold.py (event-seite-geruest v1 § 2.2, § 8): fixed
  // codes after manage_events on the event and the CLI's check that the event belongs to the
  // selected club. A stale or missing If-Match, a body over the limits, the write lock and an
  // unreachable design check say nothing about another club or person. The service's
  // version_conflict reaches the customer as scaffold_version_conflict (handlers.ts): the bare
  // code already carries the tournament series' sentence.
  "scaffold_version_conflict",
  "scaffold_event_changed",
  "if_match_required",
  "scaffold_too_large",
  "scaffold_writes_disabled",
  "design_check_unavailable",
  // 404 of show, mode and delete; shown only for cai.event.35 (REVIEWED_NOT_FOUND).
  "scaffold_not_found",
  // message-service and event-service refusals of the moderation (guest-feed v2 § 3 Nr. 9, § 6, § 7; v2.1): the
  // post's state, a report that is open or decided, and the brake of a festival day. They come after the right
  // check (manage_events) in the event of the selected club and say nothing about another club or person.
  "neu_pruefen",
  "leinwand_nicht_erlaubt",
  "meldung_offen",
  "bereits_entschieden",
  "nur_entfernen",
  "live_pause_requires_festival",
  // cai.menu.12.allergen_review confirm (event-lageplan-3d v2 § 4.4): the handler names the 412 and
  // the 428 of the supply-service by these codes, answered after the club is in the path and the
  // menu write right was checked; they say nothing about another club or person.
  "allergen_review_stale",
  "allergen_review_version_missing",
  // event-seite-geruest v3 § 2, § 5: phase rows are not released yet (503, nothing written);
  // the general skeleton still has phase rows (409 of delete without a phase); the CLI's own
  // stop before delete with a phase when the service does not know phases yet.
  "scaffold_phases_disabled",
  "phase_scaffolds_exist",
  "scaffold_phases_unknown",
  // event-seite-geruest v4 stage 3 (§ 6 E8): event-service routes/event_menu_template.py after
  // manage_events and the CLI's club check: no template (404, shown only for cai.event.35), the
  // stage not switched on (404 stufe_aus) and two first takeovers at once (409, renamed by the
  // handler). Fixed words of the own event.
  "menu_template_not_found",
  "stufe_aus",
  "menu_template_version_conflict",
  // event-seite-geruest v4 § 12 "Alte CLI": the stored skeleton or the written one holds forms of
  // a newer v4 stage than the rules_version the writer sent (409). A fixed word of the own event.
  "scaffold_neuere_formen",
  // event-seite-geruest v5.4 § 4: a recheck that writes back would drop a stored form of writer
  // stage 7 (409, nothing written). A fixed word of the own event.
  "scaffold_formen_verloren",
  // event-service app/routes/event_map_model.py (event-lageplan-3d v1 § 3): the model is larger
  // than 6 MiB, or the file check could not reach the content-service (nothing written).
  "plan_3d_too_large",
  "file_check_unavailable",
  // cai.plan.16.surroundings (event-lageplan-3d v3 § 2.2, § 6.5, § 11) and the refusals the connector names itself
  // after the right check on the plan's event (handlers.ts surroundingsRefusal, modelSetPrepare, parade, profile,
  // respond): fixed words of the caller's own plan or festival.
  "surroundings_version_conflict",
  "surroundings_unknown_service",
  "surroundings_origin_unconfirmed",
  // cai.plan.17.surfaces (event-lageplan-3d v3.2 § 1, § 6): a changed version, an older service.
  "surfaces_version_conflict",
  "surfaces_unknown_service",
  "parade_role_not_in_festival",
  "parade_route_without_anchor",
  "cloth_color_invalid",
  // cai.event.40/41 (festival-roles v1 § 3.1 Nr. 1, § 6, § 10.4): the connector's own codes after the check that
  // the festival belongs to the selected club: an older service without role types, a type that should go but
  // still has persons (the service names the club's label, the code does not), templates of another club.
  "festival_role_types_unavailable",
  "festival_role_type_has_persons",
  "festival_role_templates_other_club",
  // guest-clubs v6 § 6.7, § 11; public-sections v4 § 1.3; catering v4.2 § 2.2; lageplan-3d v5 § 1.4: an older
  // service ("Dienst zu alt"), a plan of another festival, the 409 that names positions or meals (list form
  // below), and the service's refusals of the guest surroundings. Fixed words of the caller's own festival.
  "guest_service_too_old",
  "guest_plan_not_in_festival",
  "parade_assembly_other_group",
  "parade_assembly_dropped",
  "meal_service_lost",
  "guest_surroundings_ids_taken",
  "guest_surroundings_main_plan_only",
  // job-file-tools.ts: an upload type that follows a DEV-only action outside that release.
  "mime_not_released",
  // event-service PATCH /events/areas/{area_id} (homepage-datenanker v1.4 § 1.2, v1.4.2 § 2), after
  // manage_events on the area's event and the club guard: the image refused or its check
  // unreachable (renamed by the area handler), a changed old hours column. Fixed words only.
  "area_image_invalid",
  "area_image_check_unavailable",
  "area_hours_migrated",
  // fest-planungswarnungen v1 § 7, § 8.4: PUT /events/areas/{area_id}/hours refuses a window by a
  // fixed reason (COLON_DETAIL_FORMS), after manage_events on the area's event and the CLI's club
  // check (areaOfClub). Fixed words of the caller's own request, no day and no time.
  "hours_invalid",
  // fest-planungswarnungen v1 § 6: 409 of a table write with {"code", "message"}; the client keeps
  // the code. Each answers after manage_events on the table's festival day and names a rule of the
  // caller's own plan (taken, changed meanwhile, two parties, number taken), no other party.
  "table_occupied",
  "table_occupation_changed",
  "table_two_parties",
  "table_number_taken",
  // area-color-palette v1 § 2 Nr. 2: 422 of an area write whose colour is outside the palette; the
  // client keeps only the code (never the message that may quote the value). Fixed word, after
  // manage_events at the area's event; the sentence lists the palette, nothing of another club.
  "farbe_nicht_in_palette",
  // festival-overview v1 § 2.1: 409 keine_festwurzel / kein_fest, renamed by the overview handler,
  // only after the right check on the festival root and the CLI's club check of the event.
  "festival_overview_not_root",
  "festival_overview_not_festival",
  // festival-overview v1.1 § 2.1, § 4.8: 422 tag_ungueltig / tag_nicht_im_fest and of the flag, renamed by the handlers.
  "festival_overview_tag_invalid",
  "festival_overview_tag_not_in_festival",
  // festival-setup v1 § 1 Nr. 2, 3, § 4: 409 keine_festwurzel / kein_fest and 422 schritt_unbekannt, renamed by the
  // handlers (festival-setup.ts) after the CLI's club check of the festival; the 404 passes only for its actions
  // (REVIEWED_NOT_FOUND_MANY). Fixed words of the caller's own festival.
  "festival_setup_nicht_gefunden",
  "festival_setup_keine_festwurzel",
  "festival_setup_kein_fest",
  "festival_setup_schritt_unbekannt",
  // festival-setup v2 § 2.3, § 2.4 (cai.event.50.festival_lead, festival-lead.ts): the event-service's codes, renamed
  // after the CLI's club check of the festival; the 404 and the 403 pass only for their action. Fixed words.
  "festival_lead_nicht_gefunden",
  "festival_lead_keine_festwurzel",
  "festival_lead_kein_fest",
  "festival_lead_auswahl_ohne_recht",
  "festival_lead_zu_viele",
  "festival_lead_doppelt",
  "festival_lead_kein_mitglied",
  "festival_lead_nicht_pruefbar",
  // event-kurzadresse v1 § 4.10 (cai.event.51.public_address): the event-service's codes, prefixed; fixed words.
  "public_address_disabled",
  "public_address_take_over_forbidden",
  "public_address_path_taken",
  "public_address_path_former_reserved",
  "public_address_subpage_name_duplicate",
  "public_address_former_name_recent",
  "public_address_name_invalid",
  "public_address_name_reserved",
  "public_address_preview_text_invalid",
  "public_address_preview_not_confirmed",
  "public_address_preview_image_invalid",
  "public_address_root_only",
  "public_address_limit",
  "public_address_body_invalid",
  // publication v1 § 12, v2 § 17 (cai.event.52 to .57, studio-publication.ts): the event-service's codes, prefixed; fixed
  // words. state_changed is the connector's own (withdraw after a changed state).
  "studio_publication_not_previewable",
  "studio_publication_not_confirmable",
  "studio_publication_confirmation_mismatch",
  "studio_publication_confirmation_blocked",
  "studio_publication_activation_time_passed",
  "studio_publication_review_pending",
  "studio_publication_reviewer_conflict",
  "studio_publication_not_withdrawable",
  "studio_publication_target_changed",
  "studio_publication_kill_switch",
  "studio_publication_rules_changed",
  "studio_publication_state_changed",
  // publication v2 § 11.1, § 17: rahmen in the header, or without the switch.
  "slot_kind_not_allowed",
  "contact_dienstnummer_member",
  "contact_dienstnummer_confirmation_missing",
  // shift-confirmation v1 § 1, § 3 (SC-A11): the task-service's 409 refusals of a self entry, an
  // assignment, a response, a confirmation or a type change. Each answers after the right check
  // and names the state of the caller's own shift or assignment, nothing of another person or club.
  ...SHIFT_DETAIL_CODES,
  // shift-confirmation v1 § 3.1: 403 and 404 of the task-service, passed only through
  // REVIEWED_REFUSALS and REVIEWED_NOT_FOUND (cai.task.08.assign).
  "einteilung_nur_planer",
  "mitglied_unbekannt",
  // 404 of confirm, reject and respond (REVIEWED_NOT_FOUND, cai.task.12): an unknown or foreign
  // assignment, the same answer for both.
  "nicht_gefunden",
  // 503 of the task-service, member-service out of reach; marked by the client (nothing written).
  "mitglied_nicht_pruefbar",
  "mitglieder_nicht_verfuegbar",
  // menu-sold-out-staff v1 § 1: 503 of the switch route, marked by the client (nothing written).
  "pruefung_nicht_moeglich",
  // event-copy v1 § 2.1 Nr. 5, § 5.2: the texts of the event page, raised by the connector itself
  // (copy-refusal.ts) before sending or from the 422 of the event-service or club-service, after
  // the club check of the event. Fixed words; the keys and the festival root travel apart.
  "copy_key_steuerung",
  "copy_key_steuerung_teils",
  "copy_event_not_carrier",
  // festival-areas v1 § 7.4 (cai.event.44.area_merge, area-merge.ts): the event-service's codes of the merge
  // routes, prefixed by the connector, after manage_events at the festival root and the CLI's club check of the
  // festival. Fixed words of the caller's own festival and run; lauf_abgebrochen also in its list form below.
  "area_merge_fest_schon_umgestellt",
  "area_merge_fest_wird_umgestellt",
  "area_merge_keine_festwurzel",
  "area_merge_kein_mehrtagesfest",
  "area_merge_fest_ohne_tage",
  "area_merge_lauf_unbekannt",
  "area_merge_plan_hash_abweichend",
  "area_merge_stand_abweichend",
  "area_merge_gesperrt",
  "area_merge_lauf_abgebrochen",
  "area_merge_lauf_nicht_freigebbar",
  "area_merge_lauf_nicht_zurueckspielbar",
  "area_merge_lauf_nicht_vergleichbar",
  // festival-announcement v1.1 § 10 (festival-durchsage.ts): the event-service's codes of announcements and supply
  // requests, prefixed by the connector; fixed words of the caller's own festival. The 404 and the 403 pass only for
  // their actions (REVIEWED_NOT_FOUND_MANY, REVIEWED_REFUSALS); the forms with counts in FESTIVAL_LIST_FORMS.
  "festival_announcement_vorschau_fehlt",
  "festival_announcement_feld_unzulaessig",
  "festival_announcement_text_telefonnummer",
  "festival_announcement_text_email",
  "festival_announcement_text_unzulaessig",
  "festival_announcement_keine_empfangenden",
  "festival_announcement_zu_viele_empfangende",
  "festival_announcement_vorschau_unbekannt",
  "festival_announcement_nicht_gefunden",
  "festival_announcement_vorschau_passt_nicht",
  "festival_announcement_vorschau_abgelaufen",
  "festival_announcement_vorschau_verbraucht",
  "festival_announcement_empfaenger_geaendert",
  "festival_announcement_keine_festwurzel",
  "festival_announcement_schluessel_belegt",
  "festival_supply_feld_unzulaessig",
  "festival_supply_text_unzulaessig",
  "festival_supply_artikel_nicht_auf_karte",
  "festival_supply_schon_gemeldet",
  "festival_supply_schluessel_belegt",
  "festival_supply_schon_uebernommen",
  "festival_supply_schon_gebracht",
  "festival_supply_stand_veraltet",
  "festival_supply_keine_festwurzel",
  "festival_supply_nicht_deine_uebernahme",
  "festival_supply_nicht_gefunden",
  "empfaenger_nicht_ermittelbar",
  // event-loeschen v1 § 2.1, § 11 (cai.event.45.event_delete, event-delete.ts): the event-service's codes of the
  // dry run, prefixed by the connector, after the CLI's club check of the event. Fixed words of the caller's own
  // event; the 404 and the 403 pass only for their action (REVIEWED_NOT_FOUND, REVIEWED_REFUSALS).
  "event_delete_event_nicht_gefunden",
  "event_delete_recht_wurzel_noetig",
  "event_delete_fest_wird_umgestellt",
  "event_delete_lauf_unterbrochen",
  "event_delete_loeschung_laeuft",
  // festival-areas v1 § 2.3 to § 4 (handlers.ts AREA_DAY_CODES): the codes of the day routes, prefixed by the connector; the forms
  // with counts (tag_hat_eintraege) or the festival root (bereich_gehoert_zum_fest) also in FESTIVAL_LIST_FORMS.
  "area_day_fest_nicht_umgestellt",
  "area_day_bereich_gehoert_zum_fest",
  "area_day_text_leer",
  "area_day_stand_veraltet",
  "area_day_tag_hat_eintraege",
  "area_day_pruefung_nicht_moeglich",
  "area_day_tag_nicht_im_fest",
  "area_day_bereich_tag_inaktiv",
  "area_day_bereich_nicht_im_fest",
  "area_day_bereich_name_vergeben",
  "area_day_tagesroute_verwenden",
  "area_day_tag_noetig",
  "area_day_tag_passt_nicht",
  "area_day_karte_nicht_am_tag",
  "area_day_fest_wird_umgestellt",
  "area_day_bereich_zusammengefuehrt",
  // festival-areas v1 § 3 Nr. 5 (cai.task.05/06/07 with day_event_id): the task-service's refusals of a festival day,
  // prefixed by the connector (booking-object-task/handlers.ts). Fixed words of the caller's own task and day.
  "task_day_tag_nicht_im_fest",
  "task_day_tag_passt_nicht",
  "task_day_fest_nicht_umgestellt",
  "task_day_bereich_tag_inaktiv",
  "task_day_pruefung_nicht_moeglich",
  // shift-confirmation v1.1 § 2, § 7 (cai.task.15.help_offer): the task-service's codes of the help offers,
  // prefixed by the connector. Each names the state of the festival or of the caller's own offer, nothing of
  // another person; the 404 passes only for its action (REVIEWED_NOT_FOUND_MANY).
  "help_offer_nicht_gefunden",
  "help_offer_keine_festwurzel",
  "help_offer_kein_fest",
  "help_offer_fest_vorbei",
  "help_offer_fest_wird_umgestellt",
  "help_offer_zu_viele_angebote",
  "help_offer_pruefung_nicht_moeglich",
]);

// Data anchors, R7 and R8 (homepage-datenanker v1 §A.5): the class names the rule, never a value.
const DATA_ANCHOR_REASONS: readonly string[] = [
  "data_source_unknown", "data_filter_unknown", "data_filter_invalid", "data_repeat_missing", "data_repeat_extra",
  "data_marker_value", "data_outside_anchor", "data_placement", "data_field_unknown", "data_field_role",
  "data_combination", "data_format_unknown", "data_fixed_resource", "data_credit_missing", "data_template_size",
  "data_template_altered",
  // homepage-datenanker v1.3 § 0.1 and event-seite-geruest v5 § 1 (club-service geruest_datenanker):
  // a filter the template binds (area_id in bereich, day_event_id in festtag), a source outside
  // its template (festtag, festtag_bereiche, news_artikel).
  "data_filter_forbidden", "data_source_context",
  // homepage-datenanker v1.5 § 5.2: karte_ab, karte_ab_angebot and karte_ab_pfand not together in
  // one element with data-wenn="karte_ab" (club-service geruest_datenanker._preis_vollstaendig).
  "data_preis_unvollstaendig",
];
/**
 * event-seite-geruest v5: club-service geruest_v5_endzustand (§ 7, a rule without condition hides
 * text or image in the resting state) and event-service check_tischplan_bereiche (§ 5.1, the table
 * plan names no public area of the festival). Fixed words of the caller's own skeleton.
 */
export const V5_REASONS: readonly string[] = ["bewegung_endzustand", "tischplan_bereich"];
/**
 * event-seite-geruest v5.4 § 4, § 5 Nr. 2 b and v5.4.1 § 3: the event-service refuses a form of
 * writer stage 7 while v4 stage 4 is not switched on (stufe); the club-service refuses
 * data-nav-leiste, data-nav-leiste-breite or data-nav-scheibe in another place, with another value
 * or below stage 4 (nav_leiste). Fixed words of the caller's own skeleton.
 */
export const V54_REASONS: readonly string[] = ["stufe", "nav_leiste"];
/** event-seite-geruest v5.6 § 1.1: the placeholder of event.powered is a link, button or form element. */
export const V56_REASONS: readonly string[] = ["slot_platz"];
/** event-copy v1 § 1.4: a copy slot event.copy names a key outside the directory (club-service check). */
export const COPY_SLOT_REASONS: readonly string[] = ["copy_key"];
/** publication v2 § 11.1: the form of a frame slot (club-service geruest_rahmen). */
export const RAHMEN_SLOT_REASONS: readonly string[] = ["rahmen_config"];
/** club-service geruest_v2_bewegung.MOTION_GRUENDE after the reasons of v1 § 5. */
export const MOTION_REASONS: readonly string[] = [
  "animation_name_unknown", "keyframes_property", "motion_count", "motion_flash", "motion_css_declaration",
  "motion_header", "keyframes_duplicate",
];
/**
 * club-service app/routes/internal_design.py `_check_header`: "scaffold_invalid: kopf_<word>". The
 * form and slot rules, the HTML refusals, R1, R2, R3, R5 (lower case) and the data anchor classes
 * (a data anchor has no place in the header). Fixed words only, never a value of the header.
 */
export const HEADER_REASONS: readonly string[] = [
  "format", "slot_name", "slot_kind", "slot_config", "slot_style", "nav_missing", "nav_extra", "link", "link_scheme",
  "verein_missing", "id_duplicate", "html", "image_source", "svg_href", "svg_url", "r1", "r2", "r3", "r5",
  ...DATA_ANCHOR_REASONS,
].map((word) => `kopf_${word}`);

/**
 * club-service geruest_v4_vokabular (event-seite-geruest v4 § 1.1, § 1.2): "scaffold_invalid:
 * vokabular_<regel>" for the behaviour vocabulary data-cv-*, in the order of precedence of the
 * check, plus vokabular_veraendert (the cleaning changed a valid attribute). v4 § 7: a data
 * anchor of the source event without data-field in a newly written skeleton (data_ohne_feld).
 * Fixed words only, never a name or value of the skeleton.
 */
export const VOCABULARY_REASONS: readonly string[] = [
  "vokabular_attribut", "vokabular_element", "vokabular_name", "vokabular_wert", "vokabular_datenanker",
  "vokabular_kombination", "vokabular_kontext", "vokabular_dialog_inhalt", "vokabular_doppelt", "vokabular_anzahl",
  "vokabular_ziel", "vokabular_veraendert", "data_ohne_feld",
];
/**
 * event-seite-geruest v4 stage 3 (§ 5): event-service img_src (Bestandsregel) and v4_stufe,
 * club-service asset_form and asset_unbekannt. They can follow a phase like the rules above.
 */
export const FILE_STAGE_REASONS: readonly string[] = ["img_src", "v4_stufe", "asset_form", "asset_unbekannt"];
/** club-service check_thema (v4 § 5 "Design-Themen"): the form, a colour or a font of the theme. */
export const THEME_REASONS: readonly string[] = ["thema_form", "thema_farbe", "thema_schrift"];
/** club-service kartenvorlage (v4 § 6 E8): "scaffold_invalid: kartenvorlage_<grund>". */
export const MENU_TEMPLATE_REASONS: readonly string[] = [
  "format", "pflicht_fehlt", "pflicht_doppelt", "pflicht_ort", "pflicht_verborgen", "liste", "marker", "vokabular",
  "datenanker", "slot_art", "slots",
].map((word) => `kartenvorlage_${word}`);
/** content-service vereinsablage (dateien-schnittstelle § 1): why a referenced file is refused. */
export const FILE_REASONS: readonly string[] = [
  "datei_fremd", "datei_nicht_fertig", "datei_privat", "datei_ordner", "datei_typ", "datei_zu_gross",
  "video_format", "video_dauer", "untertitel_format", "inhalt_format",
];
/**
 * "scaffold_invalid: <file reason>; wo: <place>" (event-service _resolve_files, v4 § 5), also
 * behind a phase. The place is a field path of the caller's own request: slots.<slot name> (with
 * .poster / .untertitel of a video), assets.<asset name>, html.img, fonts.heading|body, each
 * also in the header (kopf.), and thema. Slot and asset names follow the name patterns the input
 * schema allows (a-z, 0-9, hyphen), written by the caller; no file id, nothing of another club.
 */
const FILE_PLACE = new RegExp(
  `^scaffold_invalid: (?:${FILE_REASONS.join("|")}); wo: `
  + "(?:(?:kopf\\.)?(?:slots\\.[a-z0-9][a-z0-9-]{0,62}(?:\\.poster|\\.untertitel)?|html\\.img)|assets\\.[a-z][a-z0-9-]{1,30}|fonts\\.(?:heading|body)|thema)"
  + "(?:; phase: (?:PRE_EVENT|LIVE|POST_EVENT))?$",
  "u",
);
/** event-service routes/event_menu_template.py: "kartenvorlage_invalid: <grund>" of the file. */
const MENU_TEMPLATE_FILE_REASONS: readonly string[] = [
  "datei_fremd", "datei_nicht_fertig", "datei_privat", "datei_ordner", "datei_typ", "datei_zu_gross", "inhalt_format", "format", "size",
];
/** event-service geruest_zaehlregel (v4 § 7): "scaffold_too_large: <part>" once the service counts per part. */
export const SLOT_PART_REASONS: readonly string[] = SLOT_PART_WORDS;

/**
 * A phase row that fails the check when the page is switched on again names its phase after the
 * fixed reason: "<reason>; phase: <PHASE>" (event-seite-geruest v3 § 2). Fixed words only.
 */
const withPhases = (reasons: readonly string[]): string[] =>
  reasons.flatMap((reason) => ["PRE_EVENT", "LIVE", "POST_EVENT"].map((phase) => `${reason}; phase: ${phase}`));
const SCAFFOLD_PHASE_REASONS: readonly string[] = withPhases([
  "html", "format", "slot_name", "slot_kind", "slot_config", "slot_style", "link_scheme", "image_source", "R1", "R2", "R3", "R5",
  "font", "svg_href", "svg_url", ...DATA_ANCHOR_REASONS, ...HEADER_REASONS, ...VOCABULARY_REASONS, ...FILE_STAGE_REASONS,
  ...V5_REASONS, ...V54_REASONS, ...V56_REASONS, ...COPY_SLOT_REASONS,
]);
const CSS_PHASE_REASONS: readonly string[] = withPhases([
  "syntax", "at_rule", "pattern", "z_index", "size", "keyframes_name", "motion_duration", "motion_value", "motion_important", ...MOTION_REASONS,
]);

/**
 * Codes reviewed together with the fixed text the club-service puts after
 * "<CODE>: " — community_error() in community_tab_access.py and community_pages.py,
 * the bulk conflict in community_home.py — and whether the client may add the tab
 * ids. Only they may end at ':'; every other code keeps its exact form, or free
 * text after "invalid_args:" would reach the customer (review e20d7bdd).
 */
const COLON_DETAIL_FORMS: ReadonlyMap<string, { texts: ReadonlySet<string>; tabs: boolean }> = new Map([
  ["TAB_VERSION_CONFLICT", {
    texts: new Set([
      "die Seite wurde inzwischen geändert, bitte neu laden",
      "mindestens eine Seite wurde inzwischen geändert",
    ]),
    tabs: true,
  }],
  ["DESIGN_VERSION_CONFLICT", {
    texts: new Set(["das Design wurde inzwischen geändert, bitte neu laden"]),
    tabs: false,
  }],
  // The design check of the club-service, forwarded by the event-service for the free event page
  // (event-seite-geruest v1 § 3, v1.1 § 3.3; homepage-geruest-modus v1 § 5): "<code>: <reason>"
  // with a fixed reason word. They name a rule of the caller's own skeleton, nothing else.
  ["custom_css_rejected", {
    texts: new Set([
      "syntax", "at_rule", "pattern", "z_index", "size", "keyframes_name", "motion_duration", "motion_value", "motion_important",
      // motion_css and its joint rules with the CSS (homepage-geruest-modus v2 § 4.2, § 4.3; event-seite-geruest v2 § 5).
      ...MOTION_REASONS,
      ...CSS_PHASE_REASONS,
    ]),
    tabs: false,
  }],
  // event-service app/utils/venue.py (event-weather-proxy v1.1 § 1.2): "venue_invalid: <reason>"
  // after manage_events and the club check, before anything is written. The reason is a fixed
  // rule or field name of the request, never its value.
  ["venue_invalid", {
    texts: new Set(["coordinate_pair", "geocode_with_coordinate", "address_incomplete", "read_only", "unknown_field", "venue_geocode", "venue_street", "venue_postal_code", "venue_city", "venue_country", "venue_lat", "venue_lng"]),
    tabs: false,
  }],
  // The checks of a 3D site plan model (event-lageplan-3d v1 § 3): "plan_3d_invalid: <part>" with
  // a fixed part word, answered after manage_events on the plan; it names the caller's own body.
  ["plan_3d_invalid", {
    // v3 § 7.2, § 7.3: names of festival roles in the model (persons_unavailable for now, persons: a role of another festival).
    texts: new Set(["model", "image", "file", "points", "text", "plan", "persons_unavailable", "persons"]),
    tabs: false,
  }],
  // The checks of the surroundings of a 3D plan (event-lageplan-3d v3 § 2.6): "plan_surroundings_invalid: <part>".
  ["plan_surroundings_invalid", {
    texts: new Set(["places", "ways", "legend", "text", "credits", "image", "surfaces", "plan"]),
    tabs: false,
  }],
  // The checks of the sponsor surfaces (event-lageplan-3d v3.2 § 1): "plan_surfaces_invalid: <part>".
  ["plan_surfaces_invalid", {
    texts: new Set(["node", "sponsor", "file", "plan", "form"]),
    tabs: false,
  }],
  ["scaffold_invalid", {
    texts: new Set([
      "html", "format", "slot_name", "slot_kind", "slot_config", "slot_style", "link_scheme", "image_source", "R1", "R2", "R3", "R5",
      // Unknown family in `fonts` (event-seite-geruest v2 § 2); an SVG reference that is no `#id`
      // or could load from outside (homepage-geruest-modus v2 § 3.1, event-seite-geruest v2 § 8).
      "font", "svg_href", "svg_url",
      ...DATA_ANCHOR_REASONS,
      // The own header (event-seite-geruest v2 § 1, homepage-geruest-modus v2 § 2): "kopf_" and a fixed word.
      ...HEADER_REASONS,
      // v3 § 2: a phase row needs mode scaffold; a phase row that fails the check when the page is
      // switched on names its phase after the fixed reason ("<reason>; phase: <PHASE>").
      "phase_mode",
      ...SCAFFOLD_PHASE_REASONS,
      // v4 § 1.2 and § 7: the behaviour vocabulary and data anchors without a field.
      ...VOCABULARY_REASONS,
      // v4 stage 3 (§ 5, § 6 E8): files and assets, the design theme, the menu template.
      ...FILE_STAGE_REASONS,
      ...THEME_REASONS,
      ...MENU_TEMPLATE_REASONS,
      // event-seite-geruest v5 § 5.1, § 7: the table plan's area and the resting state of motion.
      ...V5_REASONS,
      // event-seite-geruest v5.4 § 4, v5.4.1 § 3: stage 4 switched off, the bottom bar's markup.
      ...V54_REASONS,
      ...V56_REASONS,
      // event-copy v1 § 1.4: the key of a copy slot.
      ...COPY_SLOT_REASONS,
      // publication v2 § 11.1: the form of a frame slot.
      ...RAHMEN_SLOT_REASONS,
    ]),
    tabs: false,
  }],
  // v4 § 6 E8: the menu template file refused by the club storage or by its own form and size.
  ["kartenvorlage_invalid", {
    texts: new Set(MENU_TEMPLATE_FILE_REASONS),
    tabs: false,
  }],
  // The image of an area (v1.4 § 1.2): "area_image_invalid: <grund>" with a fixed reason of the club
  // storage check or the stage switch; it names the caller's own file, never its id.
  ["area_image_invalid", {
    texts: new Set(["datei_fremd", "datei_nicht_fertig", "datei_privat", "datei_ordner", "datei_typ", "v4_stufe"]),
    tabs: false,
  }],
  // fest-planungswarnungen v1 § 7: "hours_invalid: <grund>" with one of four fixed reasons.
  ["hours_invalid", { texts: new Set(HOURS_INVALID_REASONS), tabs: false }],
  // v1.4.2 § 2: "area_hours_migrated: use PUT /events/areas/<id>/hours …" names the area id: only the code.
  ["area_hours_migrated", { texts: new Set(), tabs: false }],
  // event-copy v1 § 2.1 Nr. 5: "copy_value_invalid: <grund>" with a fixed reason; the keys travel apart.
  ["copy_value_invalid", { texts: new Set(["leer", "zu_lang", "kein_text"]), tabs: false }],
  // v4 § 7: the part over its limit once the service counts per part; the bare code stays as before.
  ["scaffold_too_large", {
    texts: new Set(SLOT_PART_REASONS),
    tabs: false,
  }],
]);

/**
 * The named fields packages/comvenio-client/src/client.ts (detailExtras) puts
 * after a snake_case code, in its order, that may reach the customer. The counts
 * are integers only (review 4a98b68e, a name in "live_version: Verein_B");
 * paused_reason only the values the ai-service sets. `field` stays out: the
 * service fills it from the input or an exception text, and a word pattern does
 * not tell a field from a name (review b729144d, "field: Max.Mustermann").
 */
const DETAIL_EXTRA_FIELDS: readonly string[] = ["live_version", "limit", "paused_reason"];
const DETAIL_EXTRA_INTEGER_FIELDS: ReadonlySet<string> = new Set(["live_version", "limit"]);
/** ai-service: routes/automations.py, services/automations/approval.py, runner.py, delivery.py, migrate.py. */
const PAUSED_REASONS: ReadonlySet<string> = new Set(["manual", "repeated_failures", "actor_lost_permission", "migrated_paused"]);
/** A safe integer as detailExtras writes it (Number.isSafeInteger, review b71abf05). */
const DETAIL_EXTRA_INTEGER = /^-?(?:0|[1-9][0-9]{0,15})$/u;
const TAB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** The client cuts its line to 300 characters, the last three "..." (upstreamBody). */
const MAX_DETAIL_CHARS = 300;
const CUT_MARK = "...";

/** tournament-service app/models/tournament.py TournamentStatusEnum. */
const TOURNAMENT_STATUS = "(?:TournamentStatusEnum\\.)?(draft|registration|draw|scheduled|active|completed|archived|cancelled)";
const TOURNAMENT_STATUS_LIST = "(none|(?:draft|registration|draw|scheduled|active|completed|archived|cancelled)(?:, (?:draft|registration|draw|scheduled|active|completed|archived|cancelled)){0,7})";
const SMALL_COUNT = "(0|[1-9][0-9]{0,5})";

/**
 * The tournament lifecycle refusals of the tournament-service (Turnier-Analyse
 * 2026-12-05, D3): fixed English texts whose only variable parts are status values
 * and counts. Each passes as a fixed German sentence rebuilt from those parts alone,
 * never as the service's text; any other form stays out. They answer only after
 * the club check of the tournament tools (tool-sets.ts) and name no person or club.
 * Sources: routes/tournaments.py start, crud/tournament.py
 * validate_tournament_status_transition, crud/draw_session.py.
 */
const TOURNAMENT_DETAIL_FORMS: readonly { pattern: RegExp; sentence: (match: RegExpExecArray) => string }[] = [
  {
    pattern: new RegExp(`^Cannot start tournament\\. Status: ${TOURNAMENT_STATUS}$`, "u"),
    sentence: (m) => `Start im Status ${m[1]} nicht möglich; erst die Anmeldung öffnen (Status registration).`,
  },
  {
    pattern: new RegExp(`^Not enough confirmed participants\\. Need ${SMALL_COUNT}, have ${SMALL_COUNT}$`, "u"),
    sentence: (m) => `Zu wenige bestätigte Teilnehmer: ${m[2]} von mindestens ${m[1]}.`,
  },
  {
    pattern: new RegExp(
      `^Invalid tournament status transition: ${TOURNAMENT_STATUS} -> ${TOURNAMENT_STATUS}\\. Allowed next states: ${TOURNAMENT_STATUS_LIST}$`,
      "u",
    ),
    sentence: (m) => `Statuswechsel ${m[1]} → ${m[2]} ist nicht erlaubt. Möglich: ${m[3] === "none" ? "keiner" : m[3]}.`,
  },
  {
    pattern: /^Draw session must be completed before confirmation$/u,
    sentence: () => "Die Auslosung ist noch nicht abgeschlossen; erst alle Ziehungen ausführen.",
  },
  {
    pattern: /^At least two confirmed participants are required for a draw$/u,
    sentence: () => "Für die Auslosung braucht es mindestens zwei bestätigte Teilnehmer.",
  },
  {
    pattern: /^A completed or archived tournament cannot be reset for re-draw\.$/u,
    sentence: () => "Ein abgeschlossenes oder archiviertes Turnier lässt sich nicht neu auslosen.",
  },
];

/**
 * Turnier-Kern v2 (tournament-service app/v2/errors.py): a snake_case code with named
 * extras, as packages/comvenio-client/src/client.ts (detailExtras) writes them. Counts pass
 * as integers, the t2_ words only from the fixed sets of the service; the sentence is
 * rebuilt from those parts alone. Any other field or value: null (the code alone is not
 * in PUBLIC_DETAIL_CODES, so nothing of it reaches the customer).
 */
const V2_INTEGER_FIELDS: ReadonlySet<string> = new Set([
  "round", "open_games", "round_count", "done", "planned", "games_per_match", "wins", "min_points", "max_points",
  "needed", "have", "need", "start_no", "partie_no", "current", "missing", "unknown", "byes", "table_no",
  "set_no", "match_no", "expected", "given", "minimum", "rounds",
  // turnier-ansicht v1: the current version of a series
  "version", "editions", "active_editions", "tracks", "history", "count", "year",
]);
const V2_WORDS: Readonly<Record<string, ReadonlySet<string>>> = {
  t2_status: new Set(["draft", "open", "running", "finished", "cancelled"]),
  t2_reason: new Set([
    "auto_assign_places", "match_duration_minutes", "break_minutes", "public_table_stats", "public_day_plan",
    "expected_version", "request_id", "partner", "partner.solo_id", "solo_id", "solo_duplicate", "mode", "notice", "changes",
    "starts_at", "registration.closes_at", "registration.partner_mode", "partner_mode", "closes_at", "settings.entry_fee",
    "guest_ref", "state", "body", "expected_status", "max_entries", "entry_mode", "venue", "partner.notice",
    "shape", "wins_sum", "points_range", "side", "kind", "game_min_2", "penalty_range", "correction_range",
    "entry_twice", "entries_mismatch", "bye_count", "name_missing", "start_no_unknown",
    "display_name", "team_name", "as", "settings", "solo_unknown", "rule", "value_before", "points",
    "not_tense", "not_overbid",
    // turnier-rahmen v1
    "result_entry", "frame_settings", "key", "competition_id", "count", "expires_at", "competition",
    // tennis-core v1: seed list
    "numbers", "entry_id", "byes",
    // tennis-core v3: groups
    "size", "advance",
    // turnier-rahmen v3
    "gender", "members",
    // turnier-ansicht v1
    "visibility", "appearance", "names_retention", "slug", "title", "description", "version", "video", "public_names", "age_key",
    // turnier-mitmachen v1: tip_invalid
    "start_no",
  ]),
  // turnier-ansicht v1: anonymize_not_available names the sport
  sport: new Set(["watten", "tennis", "football"]),
  // tennis-core v1 (rules.validate_result) and watten-result-entry v1 (dispute)
  reason: new Set([
    "games", "tiebreak", "set_score", "tiebreak_missing", "tiebreak_score", "tiebreak_not_allowed", "match_tiebreak_required",
    "match_tiebreak_not_allowed", "match_tiebreak_score", "set_after_decision", "retired_after_decision", "match_not_decided",
    "winner_mismatch", "winner_missing", "winner", "sets_missing", "sets_count", "completed_not_allowed", "retired_at", "type",
    "own_side", "no_report", "confirmed", "next_match_played", "round_closed", "other_side_reported",
    "goals", "extra_time_not_allowed", "extra_time_missing", "penalties_not_allowed", "penalties_missing", "penalties_level", "draw_in_knockout",
  ]),
  reported_side: new Set(["home", "away"]),
  rule: new Set(["tense_bid", "overbid"]),
  t2_setting: new Set([
    "round_count", "games_per_match", "target_points", "tense_at", "draw", "bye_result", "ranking", "penalty_rule_break",
    "penalty_tense", "prizes", "entry_fee", "settings", "tense_at_not_below_target", "bye_wins_above_games",
    "bye_points_out_of_range", "ranking_not_distinct", "bye_result.wins", "bye_result.points",
    "tense_bid_rule", "overbid_rule", "tense_penalty_hand", "overbid_game_value", "result_entry",
    // tennis-core v1
    "scoring", "scoring.best_of", "scoring.set_games", "scoring.final_set", "scoring.match_tiebreak_to", "scoring.no_ad",
    "draw", "draw.seeds", "draw.seed_source", "draw.byes", "draw.seed_protection",
    "knockout", "knockout.third_place", "knockout.consolation", "knockout.placement", "walkover_score",
    // tennis-core v3
    "groups", "groups.count", "groups.advance", "groups.crossover", "groups.ranking", "groups.allocation", "groups.placement",
    // fussball-core v1
    "points", "points.win", "points.draw", "points.loss", "knockout_tiebreak",
    // tennis-core v5
    "schleiferl", "schleiferl.rounds", "schleiferl.play", "schleiferl.match", "schleiferl.match.mode", "schleiferl.match.games",
    "schleiferl.avoid_repeat", "schleiferl.mixed", "schleiferl.sit_out", "schleiferl.sit_out_score", "schleiferl.ranking", "schleiferl.courts",
  ]),
};
// Lists of start numbers, as app/v2/draw.py start_no_list writes them.
const V2_LIST_FIELDS: Readonly<Record<string, RegExp>> = { missing_start_nos: /^[0-9]{1,4}(?:,[0-9]{1,4}){0,19}$/u };
const STATUS_DE: Readonly<Record<string, string>> = { draft: "Entwurf", open: "Anmeldung offen", running: "läuft", finished: "abgeschlossen", cancelled: "abgesagt" };
type V2Extras = Readonly<Record<string, string>>;
// The next step from a status, so a refused step tells what to do instead.
const STATUS_NEXT: Readonly<Record<string, string>> = {
  draft: " Zuerst die Anmeldung öffnen (operation: open).",
  open: " Erst starten (operation: start) oder zurück in den Entwurf (operation: draft).",
  running: " Das Turnier läuft; ändern lässt es sich nur noch über Ergebnisse, Abschluss (finish) oder Zurücksetzen (reset).",
  finished: " Das Turnier ist abgeschlossen; zum Üben mit operation: reset neu beginnen.",
  cancelled: " Das Turnier ist abgesagt.",
};

// "1 Begegnung" / "3 Begegnungen": the counts are integers as strings.
const count = (n: string | undefined, one: string, many: string): string => `${n ?? "?"} ${n === "1" ? one : many}`;

const V2_SENTENCES: Readonly<Record<string, (x: V2Extras) => string | null>> = {
  tournament_status_invalid: (x) => `Im Status „${STATUS_DE[x.t2_status ?? ""] ?? "?"}“ ist das nicht möglich.${STATUS_NEXT[x.t2_status ?? ""] ?? ""}`,
  not_enough_entries: (x) => `Zu wenige Teams: ${x.have ?? "?"} von mindestens ${x.need ?? 2}.`,
  round_not_complete: (x) => `Durchgang ${x.round ?? "?"}: noch ${count(x.open_games, "Begegnung", "Begegnungen")} ohne bestätigtes Ergebnis.`,
  round_pairings_missing: (x) => `Für Durchgang ${x.round ?? "?"} fehlen die Paarungen (Auslosung manuell: pairings eintragen).`,
  round_limit_reached: (x) => `Alle ${x.round_count ?? "?"} Durchgänge sind gespielt; jetzt abschließen (finish).`,
  rounds_missing: (x) => `Erst ${x.done ?? "?"} von ${x.planned ?? "?"} Durchgängen gespielt; vorzeitig abschließen nur mit early: true.`,
  round_not_current: (x) => `Paarungen gehen nur für den laufenden Durchgang ${x.current ?? "?"}.`,
  round_has_results: (x) => `Durchgang ${x.round ?? "?"} hat schon Ergebnisse; die Paarungen lassen sich nicht mehr ändern.`,
  round_has_sheets: (x) => `Durchgang ${x.round ?? "?"}: An einem Tisch läuft schon ein Zettel; die Paarungen lassen sich nicht mehr ändern.`,
  result_invalid: (x) => {
    if (x.t2_reason === "wins_sum") return `Die Siege beider Teams müssen zusammen ${x.games_per_match ?? "?"} ergeben.`;
    if (x.t2_reason === "points_range") {
      if (x.min_points !== undefined && x.min_points === x.max_points) return `Mit ${x.wins ?? "?"} Siegen sind genau ${x.min_points} Punkte möglich.`;
      return `Mit ${x.wins ?? "?"} Siegen sind ${x.min_points ?? "?"} bis ${x.max_points ?? "?"} Punkte möglich.`;
    }
    return "Das Ergebnis braucht Siege und Punkte für beide Teams.";
  },
  raise_exceeds_target: (x) => `Ein Spiel zählt hier höchstens ${x.needed ?? "?"} Punkte. Wurde am Tisch überreizt, als Regelverstoß eintragen (kind: violation, rule: overbid); die Folge legt das Turnier fest.`,
  rule_not_active: () => "Dieses Turnier straft Überreizen nicht; das Spiel mit höchstens dem Bedarf eintragen.",
  violation_not_applicable: (x) => x.t2_reason === "not_tense"
    ? "Die Seite ist nicht gespannt; gespannt geboten liegt nicht vor."
    : "Die Seite braucht so viele Punkte noch; das ist kein Überreizen.",
  scoresheet_finished: () => "Die Partie ist schon entschieden; möglich ist nur noch eine Korrektur (kind: correction).",
  score_entry_invalid: (x) => ({
    game_min_2: "Ein Spiel zählt mindestens 2 Punkte.", penalty_range: "Eine Strafe zählt 1 bis 10 Punkte.",
    correction_range: "Eine Korrektur darf nicht 0 sein und höchstens das Partieziel betragen.",
    rule: "Die Regel (rule) gehört nur zu einem Regelverstoß (kind: violation) und ist dort Pflicht.",
    value_before: "Der Wert vor dem Bieten (value_before) gehört nur zum Überreizen (rule: overbid).",
    points: "Für diesen Eintrag fehlen die Punkte (points).",
  } as Record<string, string>)[x.t2_reason ?? ""] ?? "Der Eintrag passt nicht zum Punktezettel.",
  pairings_invalid: (x) => ({
    mode: "Wähle entweder Paare von Hand oder ein Los.",
    solo_duplicate: "Jede Einzelanmeldung darf nur einmal in der Auswahl stehen.",
    competition: "Beide Personen müssen im selben Wettbewerb angemeldet sein.",
    entry_twice: x.start_no ? `Startnummer ${x.start_no} steht doppelt in den Paarungen.` : "Ein Team steht doppelt in den Paarungen.",
    entries_mismatch: `Die Paarungen passen nicht zu den Teams: ${x.missing ?? "?"} ${x.missing === "1" ? "fehlt" : "fehlen"}, ${x.unknown ?? "?"} ${x.unknown === "1" ? "ist" : "sind"} unbekannt.`
      + (x.missing_start_nos ? ` Es fehlen die Startnummern ${x.missing_start_nos.split(",").join(", ")}.` : ""),
    start_no_unknown: `Startnummer ${x.start_no ?? "?"} gehört zu keinem angemeldeten Team.`,
    solo_unknown: "Ein Einzelspieler der Paarung ist nicht (mehr) offen; die offene Liste zeigt die Operation list.",
    bye_count: `Freilose: ${x.byes ?? "?"}; erlaubt ist genau eines bei ungerader Teamzahl, sonst keines.`,
  } as Record<string, string>)[x.t2_reason ?? ""] ?? "Die Paarungen sind ungültig.",
  settings_invalid: (x) => `Die Einstellung ${x.t2_setting ?? "settings"} ist ungültig.`,
  settings_locked: (x) => `Die Einstellung ${x.t2_setting ?? "?"} lässt sich im Status „${STATUS_DE[x.t2_status ?? ""] ?? "?"}“ nicht mehr ändern.`,
  entry_invalid: (x: V2Extras) => x.t2_reason === "notice" ? "Bestätige die erfolgte Information mit Hinweisfassung 2."
    : x.t2_reason === "request_id" ? "Für diese Anlage fehlt eine gültige Auftragskennung."
    : x.t2_reason === "gender"
    ? "Das Geschlecht ist f, m oder d (nur für Mixed, freiwillig)."
    : x.t2_reason === "members"
      ? "Ein Einzel hat genau eine Person."
      : "Jedes Team braucht einen Namen.",
  entry_duplicate_name: () => "Ein Team mit diesem Namen ist schon angemeldet.",
  entry_start_no_taken: (x) => `Die Startnummer ${x.start_no ?? "?"} ist schon vergeben.`,
  entry_start_no_locked: () => "Startnummern lassen sich nach dem Start nicht mehr ändern.",
  game_is_bye: () => "Das ist ein Freilos; es hat kein Ergebnis zum Eintragen.",
  game_result_missing: () => "Zum Bestätigen fehlt noch ein eingetragenes Ergebnis.",
  game_already_confirmed: () => "Das Ergebnis ist schon bestätigt; nur noch Korrekturen am Punktezettel sind möglich.",
  partien_complete: (x) => `Alle ${x.games_per_match ?? "?"} Partien dieser Begegnung haben schon einen Punktezettel.`,
  // Self-registration (app/v2/registration.py)
  registration_closed: () => "Die Anmeldung ist geschlossen: ausgeschaltet, Anmeldeschluss vorbei oder das Turnier läuft schon.",
  already_registered: () => "Du bist für dieses Turnier schon angemeldet; deine Anmeldung zeigt die Operation mine.",
  invite_invalid: () => "Dieser Einladungslink gilt nicht mehr: schon benutzt, abgelaufen oder unbekannt. Der Kapitän kann einen neuen erzeugen (invite).",
  invite_own_team: () => "Das ist der Einladungslink deines eigenen Teams; annehmen muss ihn dein Partner.",
  team_complete: () => "Dein Team ist schon vollständig; ein neuer Einladungslink ist nicht nötig.",
  management_disabled: () => "Die neue Turnierverwaltung ist momentan nicht freigeschaltet. Bitte später neu laden.",
  management_version_required: () => "Lade den Stand neu und bestätige die Änderung mit der angezeigten Version.",
  request_key_reused: () => "Die Auftragskennung gehört zu einer anderen Eingabe. Prüfe zuerst den Beleg.",
  confirm_required: () => "Die Bestätigung fehlt. Bitte eine neue Vorschau anfordern.",
  invite_other_tournament: () => "Der Partnerlink gehört zu einem anderen Turnier.",
  solo_not_open: () => "Diese Einzelanmeldung steht nicht mehr zur Auswahl. Bitte die Liste neu laden.",
  pair_not_waiting: () => "Dieser Start wartet nicht mehr auf eine zweite Person.",
  pair_in_use: () => "Das Paar ist bereits zugeteilt. Prüfe Setzung, Gruppen und Spiele.",
  pair_not_splittable: () => "Nur bestätigte Paare mit zwei eindeutig zugeordneten Personen lassen sich lösen.",
  pair_change_required: () => "Prüfe die Paarbesetzung. Verwende Ergänzen oder Lösen für einen Partnerwechsel.",
  start_no_exhausted: () => "Es gibt keine weitere Startnummer bis 9999.",
  solos_unpaired: () => "Es gibt noch offene Einzelanmeldungen. Bitte vor dem Start zuordnen.",
  partners_missing: () => "Mindestens einem Paar fehlt die zweite Person.",
  pairs_invalid: () => "Prüfe die Besetzung der bestätigten Paare vor der Auslosung.",
  not_ready: () => "Das Turnier ist noch nicht startbereit. Prüfe die offenen Punkte mit readiness.",
  draw_changed: () => "Die Auslosung hat sich geändert. Bitte eine neue Vorschau prüfen.",
  tournament_fields_locked: () => "In dieser Phase ist mindestens ein Feld gesperrt. Bitte die bearbeitbaren Felder neu laden.",
  history_year_taken: () => "Für dieses Jahr ist die Linie bereits belegt. Prüfe Nachträge und Turniertermine.",
  series_in_use: () => "Die Serie enthält Ausgaben, Linien oder Nachträge. Nur leere Serien lassen sich löschen.",
  series_empty: () => "Eine leere Serie lässt sich nicht archivieren.",
  series_active: () => "Mindestens eine Ausgabe ist noch aktiv. Prüfe auch Entwürfe und offene Anmeldungen.",
  series_archived: () => "Stelle die Serie vor dieser Änderung aus dem Archiv wieder her.",
  registration_invalid: (x) => ({
    partner: "Wähle eine offene Einzelanmeldung oder gib einen Gastnamen an.",
    "registration.closes_at": "Der Meldeschluss muss vor dem Beginn liegen.",
    closes_at: "Prüfe Zeitpunkt und Zeitzone. Der Meldeschluss muss vor dem Beginn liegen.",
    "registration.partner_mode": "Für diesen Modus wird ein Paarwettbewerb benötigt.",
    display_name: "Der Name für die Anmeldung fehlt oder ist zu lang (höchstens 120 Zeichen).",
    team_name: "Der Teamname fehlt oder ist zu lang.",
    as: "Anmelden geht als team oder als solo.",
    settings: "Die Einstellungen der Anmeldung sind ungültig (max_entries 2–500, partner_mode draw oder organizer).",
  } as Record<string, string>)[x.t2_reason ?? ""] ?? "Die Anmeldung ist ungültig.",
  // With hidden results the service names no table and lets nobody but the leaders take over.
  table_claimed: (x) => `${x.table_no === undefined ? "Der Tisch" : `Tisch ${x.table_no}`} ist gesperrt: Dort schreibt schon jemand anderes. Freigeben kann nur diese Person (release) oder die Turnierleitung. Bei offenen Ergebnissen kann, wer hier mitspielt, vor der Ergebnismeldung mit claim und takeover: true übernehmen.`,
  partie_exists: (x) => `Für Partie ${x.partie_no ?? "?"} gibt es schon einen Punktezettel.`,
  preset_unknown: () => "Unbekannte Voreinstellung; erlaubt: preiswatten, preiswatten_11, watten_abend_6.",
  preset_required: () => "Ein Turnier entsteht immer aus einer Vorlage (preset); die Vorlagen zeigt cai.turnier.01.presets.",
  sport_not_supported: () => "Diese Sportart gibt es im neuen Turnierkern noch nicht (zurzeit: watten).",
  request_timeout: () => "Die Angaben sind nicht rechtzeitig beim Turnierdienst angekommen. Es wurde nichts geändert. Bitte den Auftrag noch einmal senden.",
  body_too_large: () => "Die Angaben sind zu umfangreich. Es wurde nichts geändert. Teile sie auf mehrere Aufträge auf.",
  // The age class of a tournament (turnier-ansicht v2 § 11, sport-register v1 § 4)
  age_class_unconfirmed: () => "Ein Turnier für Erwachsene braucht die Bestätigung, dass nur Erwachsene teilnehmen: confirm_adults: true mitsenden.",
  age_class_locked: () => "Aus einem Jugendturnier wird nur vor dem Start ein Turnier für Erwachsene.",
  age_key_in_use: () => "Zu dieser Altersklasse passt mindestens eine gemeldete Mannschaft nicht. Ziehe sie erst zurück oder wähle eine andere Altersklasse.",
  age_key_unsupported: () => "Der Turnierdienst kennt die Altersklasse in dieser Umgebung noch nicht. Es wurde nichts geändert.",
  // turnier-ansicht v1
  slug_taken: () => "Dieser Kurzname ist schon vergeben (auch ein früherer Name bleibt zwei Jahre reserviert); bitte einen anderen wählen.",
  names_not_informed: () => "Namen erscheinen erst, wenn alle Eingetragenen informiert sind: beim Umschalten names_informed: true, beim Eintragen oder Umbenennen informed: true mitsenden.",
  tournament_anonymized: () => "Das Turnier ist anonymisiert: Namen eintragen, Namen anzeigen und Zurücksetzen gehen nicht mehr.",
  confirm_mismatch: () => "Zur Sicherheit muss confirm_title genau dem Titel des Turniers entsprechen.",
  anonymize_not_available: () => "Anonymisieren gibt es zurzeit nur für Watten-Turniere.",
  version_conflict: (x) => `Der Stand hat sich geändert${x.version ? ` (aktuelle Fassung ${x.version})` : ""}. Bitte neu laden und die Änderung erneut prüfen.`,
  not_found: () => "Nicht gefunden – oder für diese Anmeldung nicht sichtbar.",
  series_invalid: (x) => ({
    visibility: "Sichtbarkeit (visibility): admins, members oder public.",
    appearance: "Gestaltung (appearance): club oder sport.",
    names_retention: "Namensfristen (names_retention): winners und others in Jahren von 0 bis 20, oder null für unbegrenzt.",
    slug: "Kurzname (slug): 3 bis 40 Zeichen aus a–z, 0–9 und Bindestrich, nicht am Rand; admin, api, neu, new, t, id und public sind gesperrt.",
    title: "Der Titel braucht 1 bis 200 Zeichen.", description: "Die Beschreibung darf höchstens 2000 Zeichen haben.",
    version: "Die aktuelle Fassung (version) der Serie fehlt; sie steht in cai.turnier.02.series (show).",
  } as Record<string, string>)[x.t2_reason ?? ""] ?? "Die Einstellungen der Serie sind ungültig.",
  tournament_invalid: (x) => ({
    starts_at: "Prüfe Beginn und Zeitzone. Eine Kopie muss später beginnen als die Vorlage derselben Linie.",
    "settings.entry_fee": "Gib das Startgeld in ganzen Euro von 0 bis 100000 an oder entferne es.",
    auto_assign_places: "Die automatische Platzvergabe lässt sich bei Tennis und Fußball ein- oder ausschalten.",
    match_duration_minutes: "Die Spieldauer beträgt 1 bis 480 ganze Minuten oder bleibt offen.",
    break_minutes: "Die Wechselpause beträgt 0 bis 180 ganze Minuten.",
    public_table_stats: "Öffentliche Tabellenzahlen lassen sich bei Tennis und Fußball ein- oder ausschalten.",
    public_day_plan: "Der öffentliche Tagesplan lässt sich bei Tennis und Fußball ein- oder ausschalten.",
    names_retention: "Die Namensfrist beträgt 0 bis 20 Jahre oder bleibt unbefristet.",
    visibility: "Sichtbarkeit (visibility): admins, members oder public.",
    public_names: "Namen (public_names): start_no oder names.",
    slug: "Kurzname (slug): 3 bis 40 Zeichen aus a–z, 0–9 und Bindestrich, nicht am Rand; admin, api, neu, new, t, id und public sind gesperrt.",
    video: "Video: provider youtube oder vimeo und die Kennung des Videos (6 bis 20 Zeichen), keine Adresse.",
    age_key: "Altersklasse (age_key): ADULT, U5 bis U23 oder O30 bis O80.",
  } as Record<string, string>)[x.t2_reason ?? ""] ?? "Die Einstellungen des Turniers sind ungültig.",
  format_not_supported: () => "Dieses Format gibt es im neuen Turnierkern noch nicht (zurzeit: rounds).",
  club_id_missing: () => "Ein freier Punktezettel braucht den Verein.",
  draw_mode_manual: () => "Bei manueller Auslosung trägt die Leitung die Paarungen ein (pairings).",
  // Frame of the tournament (turnier-rahmen v1): competitions, invitations, frame settings.
  competition_not_found: () => "Diesen Wettbewerb gibt es in diesem Turnier nicht; die Wettbewerbe zeigt cai.turnier.13.competitions (list).",
  competition_key_taken: () => "Ein Wettbewerb mit diesem Schlüssel (key) besteht in diesem Turnier schon.",
  competition_in_use: () => "Der Wettbewerb lässt sich nicht löschen: Er hat Teilnehmende oder ist der Hauptwettbewerb main.",
  competition_invalid: (x) => x.t2_reason === "key"
    ? "Der Schlüssel (key) eines Wettbewerbs besteht aus a–z, 0–9 und _ (höchstens 32 Zeichen)."
    : "Die Kennung des Wettbewerbs (competition_id) ist ungültig.",
  entry_kind_not_allowed: () => "Diese Art von Teilnehmenden (pair, team, single) passt nicht zum Wettbewerb.",
  invitation_required: () => "Für dieses Turnier braucht die Anmeldung eine Einladung der Turnierleitung (invitation_token).",
  invitation_not_found: () => "Diese Einladung gibt es für dieses Turnier nicht; bitte den Code prüfen oder die Turnierleitung fragen.",
  invitation_expired: () => "Diese Einladung ist abgelaufen; die Turnierleitung kann eine neue ausstellen (invitations_create).",
  invitation_revoked: () => "Diese Einladung wurde von der Turnierleitung zurückgezogen.",
  invitation_used: () => "Diese Einladung ist schon aufgebraucht; die Turnierleitung kann eine neue ausstellen.",
  invitation_competition_mismatch: () => "Die Einladung gilt für einen anderen Wettbewerb; competition_id weglassen oder passend wählen.",
  invitation_invalid: (x) => x.t2_reason === "expires_at"
    ? "Das Ablaufdatum der Einladung (expires_at) muss in der Zukunft liegen."
    : "Anzahl (count 1–200) oder Nutzungen (max_uses 1–500) der Einladung sind ungültig.",
  frame_settings_invalid: (x) => x.t2_reason === "result_entry"
    ? "result_entry erlaubt organizer, report_confirm oder report_final."
    : `Die Rahmen-Einstellung ${x.t2_reason ?? "?"} gibt es nicht; erlaubt ist result_entry.`,
};

const SET_REASONS: Readonly<Record<string, string>> = {
  games: "Spiele sind ganze Zahlen von 0 bis 99.",
  tiebreak: "Tiebreak-Punkte sind ganze Zahlen von 0 bis 99.",
  set_score: "Das ist kein gültiger Satzstand (zum Beispiel 6:4, 7:5 oder 7:6 mit Tiebreak).",
  tiebreak_missing: "Bei 7:6 fehlt der Tiebreak (tiebreak: [7, 5]).",
  tiebreak_score: "Der Tiebreak geht bis 7 mit 2 Punkten Vorsprung und muss zum Satz passen.",
  tiebreak_not_allowed: "Einen Tiebreak gibt es nur beim Satzstand 7:6.",
  match_tiebreak_required: "Der entscheidende Satz ist bei diesem Turnier ein Match-Tiebreak (match_tiebreak: true).",
  match_tiebreak_not_allowed: "Ein Match-Tiebreak geht nur als entscheidender Satz und nur, wenn das Turnier ihn vorsieht.",
  match_tiebreak_score: "Der Match-Tiebreak geht bis 10 (oder 7) mit 2 Punkten Vorsprung.",
  set_after_decision: "Das Spiel war vor diesem Satz schon entschieden.",
  completed_not_allowed: "Ergänzte Sätze setzt die App bei einer Aufgabe selbst.",
  retired_at: "Der Stand bei der Aufgabe ist ungültig.",
};
const MATCH_REASONS: Readonly<Record<string, string>> = {
  retired_after_decision: "Bei einer Aufgabe darf das Spiel noch nicht entschieden sein.",
  match_not_decided: "Die Sätze entscheiden das Spiel nicht.",
  winner_mismatch: "Der Sieger (winner) passt nicht zu den Sätzen.",
  winner_missing: "Es fehlt der Sieger (winner: home oder away).",
  winner: "Sieger ist home oder away.",
  sets_missing: "Es fehlen die Sätze.",
  sets_count: "Das sind mehr Sätze, als das Turnier spielt.",
  type: "Die Ergebnisart ist unbekannt (played, walkover, retired, no_show, no_contest).",
  // fussball-core v1
  goals: "Tore sind ganze Zahlen von 0 bis 99, je home und away.",
  extra_time_not_allowed: "Eine Verlängerung gibt es hier nicht (nur im K.-o. bei Gleichstand, je nach knockout_tiebreak).",
  extra_time_missing: "Bei Gleichstand im K.-o. braucht dieses Turnier die Verlängerung (extra_time).",
  penalties_not_allowed: "Ein Elfmeterschießen gibt es hier nicht (nur im K.-o. bei Gleichstand, je nach knockout_tiebreak).",
  penalties_missing: "Bei Gleichstand im K.-o. braucht es das Elfmeterschießen (penalties).",
  penalties_level: "Das Elfmeterschießen braucht einen Sieger.",
  draw_in_knockout: "Im K.-o. braucht es einen Sieger; die Verlängerung endete unentschieden.",
};
const DISPUTE_REASONS: Readonly<Record<string, string>> = {
  own_side: "Der eigenen Meldung kann man nicht widersprechen.",
  no_report: "Es gibt keine Meldung einer Seite, der man widersprechen kann.",
  confirmed: "Das Ergebnis ist schon bestätigt; ändern kann es nur die Turnierleitung.",
  next_match_played: "Das Folgespiel hat schon ein Ergebnis; jetzt entscheidet die Turnierleitung.",
  round_closed: "Die nächste Runde ist schon ausgelost; jetzt entscheidet die Turnierleitung.",
};
// result_invalid is shared: Watten names t2_reason, a tennis match names reason (and set_no).
const wattenResultInvalid = V2_SENTENCES.result_invalid!;
Object.assign(V2_SENTENCES as Record<string, (x: V2Extras) => string | null>, {
  // tennis-core v1
  result_invalid: (x: V2Extras) => {
    if (x.reason === undefined) return wattenResultInvalid(x);
    const set = SET_REASONS[x.reason];
    if (set) return x.set_no ? `Satz ${x.set_no}: ${set}` : set;
    return MATCH_REASONS[x.reason] ?? "Das Ergebnis ist ungültig.";
  },
  no_contest_in_knockout: () => "Ohne Wertung (no_contest) geht im K.-o. nicht: Aus diesem Spiel muss jemand weiterkommen.",
  next_match_played: (x: V2Extras) => `Das Folgespiel${x.match_no ? ` ${x.match_no}` : ""} hat schon ein Ergebnis; die Korrektur ginge nur, wenn es dort zurückgenommen wird.`,
  not_applicable: (x: V2Extras) => x.t2_setting === "groups.allocation"
    ? "Gruppen von Hand einteilen geht nur bei einem Gruppenformat mit groups.allocation = manual."
    : "Das gibt es bei dieser Sportart nicht (Tennis: Spiele über cai.turnier.15.matches, kein nächster Durchgang im K.-o.).",
  // tennis-core v5
  rounds_complete: (x: V2Extras) => `Alle ${x.rounds ?? ""} Runden sind ausgelost; jetzt abschließen (operation: finish).`.replace("Alle  ", "Alle "),
  rounds_open: (x: V2Extras) => `Es sind erst ${x.current ?? "?"} von ${x.rounds ?? "?"} Runden ausgelost; zuerst die nächste Runde (operation: next_round).`,
  // tennis-core v3
  groups_invalid: (x: V2Extras) => ({
    count: `Diese Gruppe gibt es nicht oder sie ist doppelt: Das Turnier hat ${x.expected ?? "die eingestellten"} Gruppen (A, B, …).`,
    entry_id: "Ein Eintrag gehört nicht zu diesem Wettbewerb oder steht in zwei Gruppen.",
    size: "Die Gruppen dürfen höchstens um eine Person voneinander abweichen und brauchen je mindestens zwei.",
    advance: "Aus jeder Gruppe kommen mehr weiter, als sie Teilnehmende hat, oder es kommen weniger als zwei in den K.-o.",
  } as Record<string, string>)[x.t2_reason ?? ""] ?? "Die Gruppeneinteilung ist ungültig.",
  seeds_invalid: (x: V2Extras) => ({
    numbers: "Die Setzplätze müssen 1, 2, 3 … ohne Lücke und ohne Doppelung sein.",
    entry_id: "Ein Eintrag der Setzliste gehört nicht zu diesem Wettbewerb.",
    byes: "Ein Freilos gehört nicht zu diesem Wettbewerb oder ist doppelt.",
    count: `Die Setzliste ist zu lang: Dieses Feld hat höchstens ${x.expected ?? "?"} Gesetzte.`,
  } as Record<string, string>)[x.t2_reason ?? ""] ?? "Die Setzliste ist ungültig.",
  setting_not_available: (x: V2Extras) => `Die Einstellung ${x.t2_setting ?? "?"} kommt mit einer späteren Ausbaustufe des Tennis-Kerns.`,
  byes_invalid: (x: V2Extras) => `Freilose: Die Auslosung braucht ${x.expected ?? "?"}, angegeben ${x.given ?? "?"}.`,
  entries_too_few: (x: V2Extras) => `Zu wenige Teilnehmende für die Auslosung (mindestens ${x.minimum ?? 2}).`,
  match_not_ready: (x: V2Extras) => `Spiel ${x.match_no ?? "?"}: Es stehen noch nicht beide Seiten fest.`,
  match_is_bye: () => "Ein Freilos hat kein Ergebnis.",
  matches_open: () => "Es sind noch Spiele ohne bestätigtes Ergebnis; erst danach abschließen.",
  // watten-result-entry v1, also for tennis matches
  result_entry_not_allowed: (x: V2Extras) => x.reason === "other_side_reported"
    ? "Die andere Seite hat schon gemeldet: bestätigen (confirm) oder widersprechen (dispute)."
    : "Bei diesem Turnier darfst du dieses Ergebnis nicht eintragen oder bestätigen; das regelt die Turnierleitung (result_entry).",
  result_set_by_management: () => "Das Ergebnis hat die Turnierleitung gesetzt; eine Meldung ändert es nicht.",
  dispute_not_allowed: (x: V2Extras) => DISPUTE_REASONS[x.reason ?? ""] ?? "Widersprechen geht hier nicht.",
  game_disputed: () => "Das Ergebnis ist strittig; die Turnierleitung entscheidet.",
  game_result_confirmed: () => "Das Ergebnis ist schon bestätigt; ändern kann es nur die Turnierleitung.",
  result_already_reported: () => "Die andere Seite hat schon gemeldet: bestätigen (match_confirm) oder widersprechen (match_dispute).",
  // turnier-mitmachen v1
  reaction_not_allowed: () => "Auf Regelverstöße und Strafen gibt es keine Reaktionen.",
  tips_closed: () => "Tipps sind geschlossen: Der letzte Durchgang ist ausgelost oder das Turnier ist vorbei.",
  tip_invalid: (x: V2Extras) => `Startnummer ${x.start_no ?? "?"} ist kein bestätigter Eintrag dieses Turniers.`,
});

// einteilung_nur_planer (shift-confirmation v1 § 3.1): assignments to shifts in a bulk creation
// need manage_tasks for the shift; it names the caller's missing right, nothing of another club.
// weekly_preview_rights (event-wochenvorschau v1 § 10): the caller lacks event rights in the department.
// event_delete_recht_wurzel_noetig (event-loeschen v1 § 2.6): deleting this festival day also touches structures of
// the festival root, where the caller lacks manage_events; it names the caller's missing right, nothing else.
const REVIEWED_REFUSALS: ReadonlySet<string> = new Set(["invitation_required", "result_entry_not_allowed", "einteilung_nur_planer", "weekly_preview_rights", "event_delete_recht_wurzel_noetig", "festival_supply_nicht_deine_uebernahme"]);
// finance-key-grant-cli v1 § 5: the two refusals of a device grant, only for cai.finance.40.crypto
// (the tool set passes them only for grant_add). Both answer after the finance check in the club
// of the sign-in: the caller may not give access, or the person of the caller's own club has
// neither a finance right nor an assignment. Without the code the CLI could not name the next step.
const REVIEWED_REFUSALS_OF_ACTION: ReadonlyMap<string, string> = new Map([
  ["grant_manage_required", "cai.finance.40.crypto"],
  ["target_has_no_finance_right", "cai.finance.40.crypto"],
  // finance-audit-assignment v1.3 § 2: only a person with an effective, independent assignment sets the label.
  ["audit_label_assignee_only", "cai.finance.21.plan_period"],
  // festival-setup v2 § 2.4: naming needs the club-wide view_members; tells nothing about another club or person.
  ["festival_lead_auswahl_ohne_recht", "cai.event.50.festival_lead"],
  // event-kurzadresse v1 § 4.10: the switch of the club and the missing right at the other event; they name no other club.
  ["public_address_disabled", "cai.event.51.public_address"],
  ["public_address_take_over_forbidden", "cai.event.51.public_address"],
  // publication v2 § 8.1 Nr. 1, § 17: a reviewer of this order may not confirm it; names no other person.
  ["studio_publication_reviewer_conflict", "cai.event.55.studio_publication_confirm"],
]);
// One 404 names its reason, and only for its own action: the club of the sign-in has no tax
// profile at all (steuerprofil v1 § 1). The club comes from the sign-in, so the reason tells
// nothing about another club.
const REVIEWED_NOT_FOUND: ReadonlyMap<string, string> = new Map([
  ["tax_profile_missing", "cai.finance.42.tax_profile"],
  // The event has no skeleton yet: set with create: true (event-seite-geruest v1 § 8). Answered
  // only after manage_events and the CLI's club check, so it tells nothing about another club.
  ["scaffold_not_found", "cai.event.35.page_scaffold"],
  // v4 stage 3: the event has no menu template; the service has not switched stage 3 on yet.
  ["menu_template_not_found", "cai.event.35.page_scaffold"],
  ["stufe_aus", "cai.event.35.page_scaffold"],
  // shift-confirmation v1 § 3.1: the target member is not an active member of the shift's club.
  // The same answer for an unknown member and one of another club; the club is the sign-in's.
  ["mitglied_unbekannt", "cai.task.08.assign"],
  // confirm, reject, respond: the assignment is unknown, deleted or not the caller's (one answer).
  ["nicht_gefunden", "cai.task.12.assignment_list_show_update_delete"],
  // festival-areas v1 § 7.4: the run is unknown at the selected club's festival (after the club check).
  ["area_merge_lauf_unbekannt", "cai.event.44.area_merge"],
  // event-loeschen v1 § 2.1, § 2.6: the event is unknown; the service answers an event of another club the same way.
  ["event_delete_event_nicht_gefunden", "cai.event.45.event_delete"],
  // club-data-read v1 § 4.4: the club of the sign-in has no active release for Comvenio Studio.
  ["share_not_found", "cai.club.44.studio_share_revoke"],
  // comvenio-sign-in v3 § 6: the club of the sign-in has no active permission for the sign-in with Comvenio.
  ["permission_not_found", "cai.club.47.studio_sign_in_permission_revoke"],
  // finance-key-grant-cli v1 § 5: the preview of grant_add found the device not in the club's
  // waiting list; nothing was sent. The list is the one of the club of the sign-in.
  ["device_not_waiting", "cai.finance.40.crypto"],
  // finance-opening-correction v1 § 2, § 3: plan or account not of the club of the sign-in, or not
  // kept in the plan. The tool set passes it only for the two correction operations; its reviewed
  // sentence ("Nicht gefunden – oder für diese Anmeldung nicht sichtbar.") is the visible detail.
  ["not_found", "cai.finance.24.money_account"],
]);
// event-wochenvorschau v1 § 10: the mode route answers 404 to a caller who is not a member of the
// club of the sign-in; the same answer for create and list, it names nothing of another club.
const REVIEWED_NOT_FOUND_MANY: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["weekly_preview_not_found", new Set(["cai.club.11.weekly_preview_create", "cai.club.12.weekly_preview_list"])],
  // festival-announcement v1.1 § 10: the preview or the request is unknown for this person at this festival.
  ["festival_announcement_vorschau_unbekannt", new Set(["cai.event.46.announce"])],
  ["festival_announcement_nicht_gefunden", new Set(["cai.event.46.announce"])],
  ["festival_supply_nicht_gefunden", new Set(["cai.event.47.supply_requests"])],
  // festival-setup v1 § 1 Nr. 3: the same answer for no right, an unknown festival and one of another club.
  ["festival_setup_nicht_gefunden", new Set(["cai.event.48.festival_setup", "cai.event.49.festival_setup_set"])],
  // festival-setup v2 § 2.3, § 2.4: the same answer for no right, an unknown festival and one of another club.
  ["festival_lead_nicht_gefunden", new Set(["cai.event.50.festival_lead"])],
  // shift-confirmation v1.1 § 2.1, § 2.2, § 2.5: unknown, foreign or not visible festival, no active membership,
  // or an offer that is not the caller's: one answer for all, it tells nothing about another club or person.
  ["help_offer_nicht_gefunden", new Set(["cai.task.15.help_offer"])],
]);

// Fixed sentences of the meeting service, passed only when the reason is exactly one of them:
// they name the state of a meeting (a vote running, the phase already moved on) and carry no
// data of the caller or of another club. Any other meeting text stays cut (BUG 8916dcef).
const MEETING_SENTENCES: ReadonlySet<string> = new Set([
  "Das Meeting kann nicht beendet werden, solange eine Abstimmung läuft.",
  "Die Phase wurde inzwischen schon weitergeschaltet. Bitte die Seite prüfen.",
  // A refusal that names the missing approval role, not a club right (B21 retest 2).
  "Dazu brauchst du eine Freigaberolle (Schriftführer, Moderator, Vorsitzender).",
  // Cancelling a decision that is closed already (meeting-phase-conflicts v2).
  "Die Entscheidung ist bereits storniert.",
  "Die Entscheidung ist bereits abgeschlossen und kann nicht mehr storniert werden.",
  // Confirming and revoking in the approval phase, and publishing (B21 retest 3): each names a
  // rule of the protocol, not a club right or an object of another club.
  "Du kannst nur für dich selbst bestätigen.",
  "Das Protokoll ist nicht in der Freigabe und kann deshalb nicht bestätigt werden.",
  "Du kannst nur deine eigene Bestätigung widerrufen.",
  "Eine Bestätigung kann nur während der Freigabe widerrufen werden.",
  "Zum Veröffentlichen brauchst du das Recht, das Protokoll zu verwalten.",
  "Das Protokoll ist nicht in der Freigabe und kann deshalb nicht veröffentlicht werden.",
  "Veröffentlichen nicht möglich: Es gibt keine Teilnehmer mit Freigaberolle (Schriftführer, Moderator, Vorsitzender).",
  // meeting-flow v2: "Weiter", the speaker of a note, own notes, the late record.
  "Der TOP wurde inzwischen schon gewechselt. Bitte die Seite prüfen.",
  "Der TOP kann nicht gewechselt werden, solange eine Abstimmung läuft.",
  "Dieser TOP gehört nicht zur Tagesordnung dieser Sitzung.",
  "Der Sprecher nimmt an dieser Sitzung nicht teil.",
  "Du kannst nur deine eigenen Notizen ändern.",
  "Nachtragen geht nur für Sitzungen, die schon stattgefunden haben.",
  // meeting-flow v2: a public vote counted by show of hands, not mixed with named votes.
  "Für diese Abstimmung sind schon Stimmen mit Namen erfasst; Handzeichen als Zahl gehen dann nicht mehr.",
  "Für diese Abstimmung sind schon Handzeichen als Zahl erfasst; Stimmen mit Namen gehen dann nicht mehr.",
]);

// A festival refusal (403) that names the relation of the two clubs, not a club right or an
// object of another club: the inviting club knows its own friendships and communities
// (event-service create_guest_club; test festival 2026-12-10).
const FESTIVAL_REFUSALS: ReadonlySet<string> = new Set([
  "Vereine müssen in derselben Gemeinschaft oder befreundet sein",
]);

// Fixed sentences of the event-service festival routes (contracts event-festival-guest-clubs
// v1/v2, event-festival-public-sections v1): each names a rule of the festival or a stale
// version, never a person, a contact or an object of another club. Passed only when the
// reason is exactly one of them (simulation 2026-12-07, S4). Left out on purpose: sentences
// with a club name ("<name> hat abgesagt") and "Diesen Verein gibt es nicht" (would tell
// whether a foreign club id exists).
const FESTIVAL_SENTENCES: ReadonlySet<string> = new Set([
  ...FESTIVAL_REFUSALS,
  "Gastvereine gehören zum Fest, nicht zum Festtag",
  "Diese Einladung gilt nicht mehr",
  "Die Rückmeldefrist ist vorbei – bitte direkt beim Gastgeber melden",
  "Es gibt schon einen Patenverein",
  "Private Veranstaltungen können keine Vereine einladen",
  "Die Einladung gehört nicht zu diesem Fest",
  "Ein Verein kann sich nicht selbst einladen",
  "Bitte zuerst eine Rückmeldefrist festlegen",
  "Dieser Verein ist schon eingeladen",
  "Comvenio-Vereine sehen die Einladung im Club-Hub",
  "Der Tischgast gehört nicht zu diesem Fest",
  "Die Freigabe ist nach 90 Tagen ohnehin beendet",
  "Bitte die gelesene Fassung mitschicken (If-Match)",
  "Jemand hat die Liste inzwischen geändert – bitte neu laden",
  "Jede Zugnummer darf nur einmal vorkommen",
  "Ein Gastverein kann nur einmal im Zug stehen",
  "Unbekannte Gruppe in der Aufstellung",
  "Der Gastverein gehört nicht zu diesem Fest",
  "Nur Mitglieder des ausrichtenden Vereins",
  "Unbekannte Festrolle",
  // festival-roles v1 § 2.1, § 3.1, § 3.3, § 3.4 (event-service app/crud/festival_role_types.py): rules of the
  // festival's own role types and the club's own templates, after manage_events on the festival or the club;
  // no label, person or object of another club.
  "Festrolle gehört nicht zu diesem Fest",
  // public-sections v4 § 1.4, § 2 (event-service app/crud/event_festival.py, event_guest_program.py), catering v4.2
  // § 1 (event_festival_catering.py), guest-clubs v6 § 7, § 8.3 (guest_club_v6.py), lageplan-3d v5 § 1.1
  // (event_map_guest_surroundings.py): rules of the planner's own festival, after manage_events on it.
  "Treffzeit liegt nicht am Tag des Festzugs",
  "Treffzeit liegt nach dem Start",
  "Festtag ohne Datum",
  "Aufstellort gibt es im Plan nicht",
  "Hinweise gibt es nur an öffentlichen Programmpunkten",
  "Gastvereine nur bei der Zielgruppe „bestimmte Gastvereine“ angeben",
  "Bitte mindestens einen Gastverein wählen",
  "Der Festtag gehört nicht zu diesem Fest",
  "Der Bereich gehört nicht zu diesem Festtag oder ist nicht öffentlich",
  "Der Programmpunkt liegt nicht am Festtag",
  "Das Ende muss nach dem Beginn liegen",
  "Unbekannter Eintrag im Programm für Gastvereine",
  "Je Programmpunkt gibt es nur einen Hinweis",
  "Bereich gehört nicht zu diesem Festtag",
  "Ausgabeende liegt nicht am Festtag",
  "Ausgabeende muss nach der Ausgabe liegen",
  "Preise bitte an der Auswahl angeben",
  "Die Einstellungen wurden inzwischen geändert – bitte neu laden",
  "Bitte angeben, ob es ein Funktionskontakt ist oder die Person eingewilligt hat",
  "Bezeichnung ohne Telefonnummer oder Ziffernfolge",
  "Der Gastverein wurde inzwischen geändert",
  "Bitte die aktuelle Fassung mitsenden",
  "Die Anfrage ist abgelaufen",
  "Nur eine offene Anfrage lässt sich bestätigen",
  "Nur eine offene Anfrage lässt sich ablehnen",
  "Die Gast-Umgebung wurde inzwischen geändert – bitte neu laden",
  "Die Gast-Umgebung gibt es schon – bitte neu laden",
  "Diese Festrolle gibt es schon",
  "Höchstens 40 Festrollen je Fest",
  "Höchstens drei Festrollen im Festkopf",
  "Diese Vorlage gehört nicht zum ausrichtenden Verein",
  "Diese Festrolle gibt es bei diesem Fest nicht. Bitte die Seite neu laden oder die CLI aktualisieren.",
  "Bitte eine Festrolle wählen",
  "Diese Vorlage gehört nicht zu diesem Verein",
  "Höchstens 40 Vorlagen je Verein",
  "Das Festprofil gehört zum Fest, nicht zum Festtag",
  "Das Festprofil wurde gerade angelegt – bitte neu laden",
  "Neues Festprofil bitte mit If-None-Match: * anlegen",
  "Jemand hat das Festprofil inzwischen geändert – bitte neu laden",
  "Der Festtag gehört nicht zu diesem Fest",
  "Die Festart wird gerade angewandt – bitte kurz warten",
  "Unbekannte Festart",
  "Bitte zuerst den Festbeginn festlegen",
  // event-festival-guest-clubs v2 (§ 3, § 4.2, § 11.3)
  "Bitte die aktuelle Fassung mitsenden",
  "Der Gastverein wurde inzwischen geändert",
  "Der Datenschutzhinweis wurde geändert – bitte die Seite neu laden",
  "Der Freigabetext wurde geändert – bitte erneut bestätigen",
  "Bitte zuerst Anschrift und E-Mail des Vereins in den Vereinsangaben ergänzen",
  "Der Gastgeber hat seine Kontaktangaben noch nicht vollständig hinterlegt",
  // event-festival-catering v1 (§ 2, § 10, § 11; event-service app/crud/event_festival_catering.py).
  // The sentences with a dish, group or club name pass without the name (FESTIVAL_NAMED below).
  "Essen lässt sich erst nach der Zusage melden",
  "Die Auswahl wurde geändert – bitte prüfen",
  "Die Auswahl gehört nicht zu diesem Fest",
  "Der Plan gehört nicht zu diesem Festtag",
  "Der Tisch gehört nicht zu diesem Festtag oder Plan",
  "Einige Rückmeldelinks laufen vorher ab – bitte die Frist früher setzen oder die Links neu versenden",
  "Jemand hat die Mahlzeiten inzwischen geändert – bitte neu laden",
  "Jemand hat die eigenen Gruppen inzwischen geändert – bitte neu laden",
  "Unbekannte Mahlzeit",
  "Jede Mahlzeit darf nur einmal vorkommen",
  "Die Bestellfrist muss vor der Ausgabe liegen",
  "Unbekannte Auswahl",
  "Jede Auswahl darf nur einmal vorkommen",
  "Unbekannte Gruppe",
  "Jede Gruppe darf nur einmal vorkommen",
  "Die Mahlzeit gehört nicht zu diesem Fest",
  "Die Auswahl gehört nicht zu dieser Mahlzeit",
  "Bitte beim Gastgeber melden",
  "Die Bestellfristen sind vorbei – Hinweise bitte direkt beim Gastgeber",
  "Ein Tisch darf nur einmal vorkommen",
  "Zu viele Tische in einer Bestätigung",
  "Jede Partei darf nur einmal vorkommen",
  "Der Festtag gehört inzwischen nicht mehr zu diesem Fest",
  "Die Lage hat sich geändert – bitte den Vorschlag neu laden",
  "Die Gruppe gehört nicht zu diesem Fest",
  "Bitte den Freigabetext bestätigen",
  "Bitte den Datenschutzhinweis bestätigen",
  // event-service routes/event_festival.py STALE_GUEST: the own row changed meanwhile (412).
  "Die Rückmeldung wurde inzwischen geändert – bitte prüfen und erneut senden",
  // event-festival-catering v3 § 1.1 (arrival per festival day).
  "Die Ankunft gehört zu keinem Festtag dieses Fests",
  "Je Festtag nur eine Ankunft",
  "Bitte die Ankunftszeit mit Zeitzone senden",
  // event-festival-catering-supply v1 (stage B; event-service festival_allergens.py,
  // festival_supply.py, event_festival_catering.py): binding, release, guest confirmation and the
  // shopping list. None names a dish, a club or an object of another club; the 404 sentences of the
  // proxies are fixed words of the event-service, never the supply-service's own text.
  "Dieses Gericht gibt es auf der Speisekarte des Vereins nicht",
  "Die Speisekarte ist gerade nicht erreichbar – bitte gleich noch einmal",
  "Bitte die Seite neu laden – Allergenangaben fehlen",
  "Die Allergenangaben haben sich geändert – bitte die Seite neu laden",
  "Bitte zuerst ein Gericht der Speisekarte verknüpfen",
  "Der Vorschlag hat sich geändert – bitte neu laden",
  "Jedes Allergen nur einmal",
  "Bei Gluten oder Schalenfrüchten bitte die genaue Art angeben (z. B. Weizen, Haselnuss)",
  "Bitte den Namen des Caterers angeben",
  "Bitte mindestens eine Mahlzeit wählen oder keine Angabe für alle",
  "Zu viele Portionen für ein Gericht – bitte Mengen prüfen",
  "Die Einkaufsliste lässt sich so nicht berechnen – bitte Mengen und Auswahl prüfen",
  "Für dieses Fest gibt es noch keine Einkaufsliste",
  "Position nicht gefunden",
  "Keine Speisekarte gefunden",
  "Auswahl nicht gefunden",
  "Die Änderung wurde abgelehnt",
]);

/** A table taken meanwhile (catering v1 § 10.9): only its number passes, digits only. */
const FESTIVAL_TABLE_TAKEN = /^Tisch [1-9][0-9]{0,3} ist inzwischen belegt$/u;

/**
 * Service sentences that carry a dish, group or club name (event_festival_catering.py): the
 * caller gets the same sentence without the name, so the reason stays clear and no name leaves
 * the service (codex CLI catering, finding 11).
 */
const NAME = "„[^“”\\n]{1,255}[“”]";
const FESTIVAL_NAMED: ReadonlyArray<readonly [RegExp, string]> = [
  [new RegExp(`^Für ${NAME} gibt es schon Bestellungen – bitte eine neue Mahlzeit anlegen$`, "u"), "Für diese Mahlzeit gibt es schon Bestellungen – bitte eine neue Mahlzeit anlegen"],
  [new RegExp(`^Für ${NAME} gibt es schon Bestellungen – bitte eine neue Auswahl anlegen und diese deaktivieren$`, "u"), "Für diese Auswahl gibt es schon Bestellungen – bitte eine neue Auswahl anlegen und diese deaktivieren"],
  [new RegExp(`^Für ${NAME} gibt es schon Bestellungen – bitte deaktivieren statt löschen$`, "u"), "Für einen Eintrag gibt es schon Bestellungen – bitte deaktivieren statt löschen"],
  [new RegExp(`^${NAME} ist nicht mehr bestellbar$`, "u"), "Eine Auswahl ist nicht mehr bestellbar"],
  [new RegExp(`^${NAME} hat noch Tische – bitte zuerst freigeben$`, "u"), "Eine Gruppe hat noch Tische – bitte zuerst freigeben"],
  [new RegExp(`^Den Festtag zu ${NAME} gibt es nicht mehr – bitte beim Gastgeber melden$`, "u"), "Den Festtag zu einer Mahlzeit gibt es nicht mehr – bitte beim Gastgeber melden"],
  [new RegExp(`^Die Bestellfrist für ${NAME} ist vorbei – bitte direkt beim Gastgeber melden$`, "u"), "Die Bestellfrist für eine Mahlzeit ist vorbei – bitte direkt beim Gastgeber melden"],
  [new RegExp(`^Die Tische reichen für ${NAME} nicht \\([0-9]{1,5} von [0-9]{1,5} Plätzen\\)$`, "u"), "Die Tische reichen für eine Partei nicht"],
  [new RegExp(`^${NAME} ist nicht für Tische vorgesehen$`, "u"), "Eine Partei ist nicht für Tische vorgesehen"],
  // catering v3 § 2.2: a table without number is named by its label, which may carry a name or a
  // number-like code; the sentence always passes without it (codex CLI catering v3, finding 7).
  [/^Tisch .{0,300} ist nicht mehr von einer abgesagten Partei belegt$/u, "Ein Tisch ist nicht mehr von einer abgesagten Partei belegt – bitte den Vorschlag neu laden"],
];

/**
 * The 409 of public-sections v4 § 1.3 and catering v4.2 § 2.2 as the event-plan handlers write it: a fixed code
 * and the positions of the caller's own parade (numbers) or the ids of its own meals (UUIDs), nothing else.
 */
/** A word of the abort detail (area-merge.ts abortDetail): a code or an error class name, or "?". */
const ABORT_WORD = String.raw`(?:\?|[A-Za-z][A-Za-z0-9_.]{0,63})`;
/** A count of a day (handlers.ts dayCount): digits or "?" for "not countable". */
const DAY_COUNT = String.raw`(?:\?|[0-9]{1,7})`;
const FESTIVAL_LIST_FORMS = [
  // festival-areas v1 § 2.4: the entries of the day that stop its deactivation; numbers or "?" only.
  new RegExp(String.raw`^area_day_tag_hat_eintraege \(fenster: ${DAY_COUNT}, programm: ${DAY_COUNT}, aufgaben: ${DAY_COUNT}, schichten: ${DAY_COUNT}, karten: ${DAY_COUNT}\)$`, "u"),
  // festival-areas v1 § 3.1: the festival root an area has to be created at.
  /^area_day_bereich_gehoert_zum_fest \(fest: [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\)$/u,
  // festival-areas v1 § 7.4: the aborted run with step, service, reason and what was played back (words only).
  new RegExp(String.raw`^area_merge_lauf_abgebrochen \(schritt: ${ABORT_WORD}, dienst: ${ABORT_WORD}, grund: ${ABORT_WORD}, zurueckgespielt: (?:keine|${ABORT_WORD}=${ABORT_WORD}(?:; ${ABORT_WORD}=${ABORT_WORD}){0,5})\)$`, "u"),
  /^parade_assembly_(?:other_group|dropped) \(Positionen: [1-9][0-9]{0,2}(?:, [1-9][0-9]{0,2}){0,39}\)$/u,
  // festival-announcement v1.1 § 2.1.1, § 6.1.2 (festival-durchsage.ts): the new count of recipients; count and unit
  // of the request already reported (a unit from the fixed list). Numbers and fixed words only.
  /^festival_announcement_empfaenger_geaendert \(adressiert: [0-9]{1,6}\)$/u,
  /^festival_supply_schon_gemeldet \(menge: [0-9]{1,2}, einheit: (?:stueck|flasche|kiste|fass|sack|pack)\)$/u,
  /^meal_service_lost \(Mahlzeiten: [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:, [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}){0,19}\)$/u,
];
function festivalListDetail(detail: string): string | null {
  return FESTIVAL_LIST_FORMS.some((form) => form.test(detail)) ? detail : null;
}
/** The code of a reviewed list form, for its fixed sentence; null for anything else. */
function festivalListCode(detail: string | null): string | null {
  return detail !== null && festivalListDetail(detail) !== null ? detail.split(" (")[0]! : null;
}

function festivalNamed(detail: string): string | null {
  for (const [pattern, sentence] of FESTIVAL_NAMED) if (pattern.test(detail)) return sentence;
  return null;
}

function turnierDetail(detail: string): string | null {
  const match = /^([a-z][a-z0-9_]{2,63})(?: \((.*)\))?$/u.exec(detail);
  const sentence = match ? V2_SENTENCES[match[1]!] : undefined;
  if (!match || !sentence) return null;
  const extras: Record<string, string> = {};
  for (const part of match[2] ? match[2].split(", ") : []) {
    const separator = part.indexOf(": ");
    if (separator < 0) return null;
    const field = part.slice(0, separator);
    const value = part.slice(separator + 2);
    if (V2_INTEGER_FIELDS.has(field)) {
      if (!DETAIL_EXTRA_INTEGER.test(value) || !Number.isSafeInteger(Number(value))) return null;
    } else if (V2_LIST_FIELDS[field]) {
      if (!V2_LIST_FIELDS[field]!.test(value)) return null;
    } else if (!V2_WORDS[field]?.has(value)) return null;
    extras[field] = value;
  }
  return sentence(extras);
}

function tournamentDetail(detail: string): string | null {
  const v2 = turnierDetail(detail);
  if (v2 !== null) return v2;
  for (const form of TOURNAMENT_DETAIL_FORMS) {
    const match = form.pattern.exec(detail);
    if (match) return form.sentence(match);
  }
  return null;
}

/** " (live_version: 4, limit: 5)" exactly as detailExtras writes it. */
function reviewedExtras(rest: string): boolean {
  if (!rest.startsWith(" (") || !rest.endsWith(")")) return false;
  let previous = -1;
  for (const part of rest.slice(2, -1).split(", ")) {
    const separator = part.indexOf(": ");
    if (separator < 0) return false;
    const field = part.slice(0, separator);
    const index = DETAIL_EXTRA_FIELDS.indexOf(field);
    const value = part.slice(separator + 2);
    const reviewed = DETAIL_EXTRA_INTEGER_FIELDS.has(field)
      ? DETAIL_EXTRA_INTEGER.test(value) && Number.isSafeInteger(Number(value))
      : PAUSED_REASONS.has(value);
    if (index <= previous || !reviewed) return false;
    previous = index;
  }
  return true;
}

/**
 * " (Tabs: <uuid>, …)" as the client writes it, rebuilt from the ids alone. A list
 * the client cut at 300 characters keeps its whole ids; null for anything else.
 */
function reviewedTabs(rest: string, cut: boolean): string | null {
  if (!rest.startsWith(" (Tabs: ")) return null;
  let list = rest.slice(" (Tabs: ".length);
  if (!cut && list.endsWith(")")) list = list.slice(0, -1);
  else if (cut) list = list.slice(0, -CUT_MARK.length).replace(/(?:^|, ?)[0-9a-f-]*$/iu, "");
  else return null;
  if (list === "") return "";
  const ids = list.split(", ");
  return ids.length <= 10 && ids.every((id) => TAB_ID.test(id)) ? ` (Tabs: ${ids.join(", ")})` : null;
}

/**
 * The part of the service's reason that may reach the customer: a reviewed code in
 * its reviewed form — the code, the extras of the client, for the version conflicts
 * the fixed text and the tab ids. Anything else behind a reviewed code is cut to the
 * code (BUG 8916dcef: free text after the first word reached MCP text,
 * structuredContent and the CLI); an unreviewed code gives null. The code is the
 * first word; it ends at a space or '(', for the version conflicts also at ':'.
 */
function publicDetail(detail: string): string | null {
  if (MEETING_SENTENCES.has(detail) || FESTIVAL_SENTENCES.has(detail) || FESTIVAL_TABLE_TAKEN.test(detail)) return detail;
  const listed = festivalListDetail(detail);
  if (listed !== null) return listed;
  const named = festivalNamed(detail);
  if (named !== null) return named;
  // v4 § 5: a refused file names its place in the caller's own skeleton.
  if (detail.length < MAX_DETAIL_CHARS && FILE_PLACE.test(detail)) return detail;
  const tournament = tournamentDetail(detail);
  if (tournament !== null) return tournament;
  const word = detail.split(/[\s(]/u)[0] ?? "";
  // Longer than the client's line, or cut without its mark: not a form the client wrote.
  const cut = detail.length === MAX_DETAIL_CHARS && detail.endsWith(CUT_MARK);
  const shaped = detail.length < MAX_DETAIL_CHARS || cut;
  const colon = word.endsWith(":") ? COLON_DETAIL_FORMS.get(word.slice(0, -1)) : undefined;
  if (colon) {
    const code = word.slice(0, -1);
    const rest = detail.slice(word.length);
    const text = [...colon.texts].find((fixed) => rest === ` ${fixed}` || rest.startsWith(` ${fixed} `));
    if (text === undefined || !shaped) return code;
    const tail = rest.slice(text.length + 1);
    if (tail === "") return cut ? code : `${code}: ${text}`;
    const tabs = colon.tabs ? reviewedTabs(tail, cut) : null;
    return tabs === null ? code : `${code}: ${text}${tabs}`;
  }
  // finance-service "<code>: <text>" or {"code": …}: the bare code only, never the text.
  const financeCode = word.endsWith(":") ? word.slice(0, -1) : word;
  if (FINANCE_DETAIL_CODES.has(financeCode)) return financeCode;
  // shift-confirmation v1: the task-service's code, with or without text after it: the code only.
  if (SHIFT_DETAIL_SET.has(financeCode)) return financeCode;
  if (PERSONA_REISSUE_DETAIL_SET.has(financeCode)) return financeCode;
  // dev-personas-kennwort v2 § E Nr. 3: the persona routes' promised codes, the code only.
  if (PERSONA_SERVICE_DETAIL_CODES.has(financeCode)) return financeCode;
  if (!PUBLIC_DETAIL_CODES.has(word)) return null;
  const rest = detail.slice(word.length);
  if (rest === "" || !shaped) return word;
  // {"code": "TAB_VERSION_CONFLICT", "tabs": […]} without a message: the client
  // writes the code and the tab ids (review 4a98b68e).
  const form = COLON_DETAIL_FORMS.get(word);
  if (form) {
    const tabs = form.tabs ? reviewedTabs(rest, cut) : null;
    return tabs ? `${word}${tabs}` : word;
  }
  return !cut && reviewedExtras(rest) ? detail : word;
}

/**
 * The refusals of removing a club font (homepage-geruest-modus v2.3 § 4.1, § 4.4), as the handlers
 * of identity-club-member-team-role write them, each only for its own actions. Roles and phases
 * come from fixed words; an event is named by the title the caller's own sign-in could read (one
 * line, without quotation marks, at most 120 characters) or neutrally; font ids only as UUIDs.
 * The club-service answers these only after manage_club_settings in the club of the sign-in.
 */
const FONT_EVENT = String.raw`(?:„[^„“”"\n]{1,120}“|eine Veranstaltung des Vereins)`;
const FONT_PART = String.raw`(?:die Schriftrolle „(?:Überschrift|Fließtext)“`
  + String.raw`|die Veranstaltungsseite von ${FONT_EVENT}(?: \((?:vor|während|nach) der Veranstaltung\))?`
  + String.raw`|das Design-Thema von ${FONT_EVENT}`
  + String.raw`|[1-9][0-9]{0,3} weitere Stellen)`;
const FONT_IN_USE = new RegExp(
  String.raw`^(?:Die Schrift wurde gerade verwendet und bleibt eingetragen\. )?`
  + String.raw`Die Schrift wird noch verwendet: ${FONT_PART}(?:, ${FONT_PART}){0,22}\. `
  + String.raw`Erst die Schriftrolle im Vereinsdesign \(cai\.club\.05\.design\) bzw\. die Veranstaltungsseite oder das Thema auf eine andere Schrift umstellen, dann entfernen\.$`,
  "u",
);
const FONT_ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const FONT_REMOVE_REQUIRED = new RegExp(
  String.raw`^Die Schriftliste ließe eingetragene Vereinsschriften weg(?: \(${FONT_ID}(?:, ${FONT_ID}){0,19}\))?\. `
  + String.raw`Um eine einzelne Vereinsschrift aus dem Register zu entfernen, verwende die Aktion ‚Schrift entfernen‘ \(cai\.club\.40\.font_remove\); `
  + String.raw`zum Ändern die vollständige Liste aus cai\.club\.03\.settings senden\.$`,
  "iu",
);
const FONT_REMOVE_SENTENCES: ReadonlySet<string> = new Set([
  "Die Schrift wurde inzwischen geändert; Vorschau neu erzeugen.",
  "Einzelne Schnitte lassen sich noch nicht entfernen.",
  "Die Kennung ist im Schriftregister des Vereins nicht eindeutig; bitte den Support kontaktieren.",
]);
const FONT_REFUSAL_FORMS: ReadonlyMap<string, (detail: string) => boolean> = new Map([
  ["cai.club.40.font_remove", (detail: string) => FONT_REMOVE_SENTENCES.has(detail) || FONT_IN_USE.test(detail)],
  ["cai.club.04.settings_update", (detail: string) => FONT_REMOVE_REQUIRED.test(detail)],
  ["cai.club.05.design", (detail: string) => FONT_REMOVE_REQUIRED.test(detail)],
]);

function fontRefusalDetail(actionId: string | undefined, detail: string | undefined): string | null {
  if (actionId === undefined || detail === undefined || detail.length > 4_000) return null;
  return FONT_REFUSAL_FORMS.get(actionId)?.(detail) ? detail : null;
}

/** Reasons whose fixed sentence says nothing was written: only with the client's mark. */
const MARKED_REASONS: ReadonlySet<string> = new Set(["recording_clock_behind", "switch_evidence_unavailable", "scaffold_writes_disabled", "scaffold_phases_disabled", "design_check_unavailable", "file_check_unavailable", "area_image_check_unavailable", "pruefung_nicht_moeglich", "mitglied_nicht_pruefbar", "mitglieder_nicht_verfuegbar", "empfaenger_nicht_ermittelbar", "festival_lead_nicht_pruefbar"]);

/**
 * The customer-facing tool error: public code, cause and next command from
 * docs/fehler/katalog.json. A missing scope keeps the OAuth step-up challenge
 * so providers can re-authorize; `error` keeps the internal code for existing
 * consumers, `code` is the public one.
 */
/**
 * dev-personas-kennwort v2 § E Nr. 3: a 403 or 404 of a persona action names the service's promised
 * code (PERSONA_SELF_ONLY, PERSONA_NOT_MEMBER, …). The K7 tool set has reduced it to the bare code;
 * it names the caller's own persona and nothing of another club.
 */
function personaRefusalDetail(actionId: string | undefined, detail: string): boolean {
  return actionId?.startsWith("cai.persona.") === true && PERSONA_SERVICE_DETAIL_CODES.has(detail);
}

export function publicToolError(
  context: RequestContext,
  publicOrigin: string,
  error: unknown,
  effect: "read" | "write",
  actionId?: string,
): CallToolResult {
  const connectorError = isConnectorError(error) ? error : null;
  // event-copy v1 § 5.2: a copy refusal of the connector names its keys and the festival root.
  const copy = copyRefusalExtras(error);
  const code = copy?.public_code ?? (connectorError ? publicErrorCode({ ...connectorError, effect }) : "UNKNOWN_ERROR");
  // Clubs and teams have sentences of their own for the same codes (clubs-refusals.ts).
  const visibility = actionId?.startsWith("cai.turnier.") && !isClubAction(actionId) && connectorError?.visibility_refusal
    ? publicVisibilityRefusal(code, connectorError.visibility_refusal) : undefined;
  const live = (actionId === "cai.turnier.15.matches" || actionId === "cai.turnier.12.play") && connectorError?.live_refusal
    ? publicLiveRefusal(code, connectorError.live_refusal) : undefined;
  // The reason as the reviewed code: a finance-service conflict arrives as "<code>: <text>",
  // and its fixed sentence belongs to the code (Gegenlesen 98d46ef7, 1).
  const statedReason = connectorError?.detail === undefined
    ? null
    : connectorError.code === "CONFLICT"
    ? publicDetail(connectorError.detail) ?? connectorError.detail
    : connectorError.detail;
  // A reason that says "nothing was written" counts only with the client's mark: a service
  // cannot claim it by its text (recording_clock_behind, steuerprofil v2.9 § 7; Gegenlesen c61ed429).
  const marked = connectorError?.nothing_written === true;
  const markedChecked = statedReason !== null && MARKED_REASONS.has(statedReason) && !marked ? null : statedReason;
  // FPS-1: a 422 of the finance-service arrives as "<code>" or "<code>: <english text>". Its
  // reviewed code (not the text) selects the sentence of the code, like the conflicts above.
  const financeRefusal = connectorError?.code === "VALIDATION_FAILED" && markedChecked !== null
    ? publicDetail(markedChecked) : null;
  const reviewedReason = financeRefusal !== null && FINANCE_DETAIL_CODES.has(financeRefusal) ? financeRefusal : markedChecked;
  const requiredScopes = connectorError?.required_scopes
    ?? (connectorError?.required_scope ? [connectorError.required_scope] : []);
  const retryAfter = code === "RATE_LIMITED" && typeof connectorError?.retry_after_seconds === "number"
    && Number.isFinite(connectorError.retry_after_seconds) && connectorError.retry_after_seconds > 0
    ? Math.ceil(connectorError.retry_after_seconds) : null;
  const rendered = renderPublicError({
    code,
    lang: "de",
    request_id: context.request_id,
    required_scopes: requiredScopes,
    granted_scopes: context.scopes,
    // Two connector reasons mean the write stopped before its request: the shared error model
    // adds "Es wurde nichts geschrieben." to the message, so the text, the CLI's terminal text
    // and its --json say it too (steuerprofil v1 § 7, review 1edc32a6, finding 3).
    // A reviewed list form (positions, meals) takes the sentence of its code.
    reason: (live && liveReason(live)) ?? visibility?.detail ?? festivalListCode(reviewedReason) ?? reviewedReason,
    // The real waiting time of a RATE_LIMITED answer (test festival 2026-12-10).
    retry_after_seconds: retryAfter,
    ...(copy ? { keys: copy.keys, event_id: copy.event_id } : {}),
  });
  // A connector reason with its own sentence (write_result_not_stored) travels as `detail`, so
  // the CLI renders the same sentence in its language.
  const reasonDetail = reviewedReason !== null && publicReasonSentence(code, reviewedReason, "de") !== null ? reviewedReason : null;
  const publicFields = {
    code: rendered.code,
    message: rendered.message,
    cause: rendered.cause,
    next_command: rendered.next_command,
    help: rendered.help,
    request_id: context.request_id,
  };
  // The service's reason names the way forward for a conflict or a refused input
  // (automation_changed with live_version, automatisierungen-07 DC-3) — but only for
  // reviewed codes: a free service text can tell a foreign club's file from a missing
  // one (finance receipts, review R3). Refusals and unknown objects keep the catalog
  // sentence: a 404 says nothing about existence. Only the reviewed form of the
  // reason passes, never free text behind a reviewed code (BUG 8916dcef).
  // One refusal names its cause: a tournament that takes registrations only by invitation.
  // It tells nothing about a club right or an object, and without it the catalog sentence
  // ("your role lacks the right") would point the wrong way (turnier-rahmen v1).
  const reviewedRefusal = connectorError?.code === "PERMISSION_DENIED" && connectorError.detail !== undefined
    // A reviewed refusal may carry checked extras (result_entry_not_allowed names its reason).
    && (REVIEWED_REFUSALS.has(connectorError.detail.split(" (")[0]!) || MEETING_SENTENCES.has(connectorError.detail)
      || (actionId?.startsWith("cai.event.29.") === true && FESTIVAL_REFUSALS.has(connectorError.detail))
      || (actionId !== undefined && REVIEWED_REFUSALS_OF_ACTION.get(connectorError.detail) === actionId)
      || personaRefusalDetail(actionId, connectorError.detail));
  const reviewedNotFound = connectorError?.code === "NOT_FOUND" && connectorError.detail !== undefined
    && actionId !== undefined && (REVIEWED_NOT_FOUND.get(connectorError.detail) === actionId
      || REVIEWED_NOT_FOUND_MANY.get(connectorError.detail)?.has(actionId) === true
      || personaRefusalDetail(actionId, connectorError.detail));
  const fontDetail = connectorError?.code === "CONFLICT" || connectorError?.code === "VALIDATION_FAILED"
    ? fontRefusalDetail(actionId, connectorError.detail)
    : null;
  // Clubs and teams in a tournament (turnier-vereine v1): every refusal has its own sentence, also a 403, a 429 and
  // an unknown team; none of them tells more than the caller's own club may know.
  const clubDetail = actionId !== undefined && isClubAction(actionId) && connectorError?.detail ? clubRefusal(connectorError.detail) : null;
  // The tournament hub: sentences of its own for the codes of cai.turnier, a 404 only with the reason of its operation (hub.ts).
  const hubDetail = clubDetail === null && actionId?.startsWith("cai.turnier.") === true && connectorError?.detail ? hubRefusal(connectorError.detail) : null;
  // Plans, blocks and free times of the object-service (objekt-anlage v1): the same, each only for its own action.
  // The deletions of the old tournament area: why nothing was deleted, a 403 included (turnier-platzbuchung v1 § 4).
  const bookingDetail = connectorError?.detail ? bookingRefusal(actionId, connectorError.detail) : null;
  const passedDetail = clubDetail ?? hubDetail ?? bookingDetail ?? venueRefusal(actionId, connectorError?.detail) ?? fontDetail ?? (connectorError?.detail
    // finance-audit-assignment v1.4 § 2.5: the limit of the resend names itself (a wait of a minute does not lift it).
    && (connectorError.code === "CONFLICT" || connectorError.code === "VALIDATION_FAILED" || reviewedRefusal || reviewedNotFound
      || (connectorError.code === "RATE_LIMITED" && actionId === "cai.finance.48.audit_assignment" && connectorError.detail === "audit_notice_limit"))
    ? publicDetail(connectorError.detail)
    : null);
  // A reason that says "nothing was written" travels as detail only with the client's mark too:
  // the CLI turns the detail into that sentence (codex round event-lageplan-3d, finding 10).
  const detail = passedDetail !== null && MARKED_REASONS.has(passedDetail) && !marked ? null : passedDetail;
  // Assistants read the article through the public help tool (05-ki-zugang).
  const assistantHint = `Hilfe: comvenio_hilfe mit operation "fehler" und code "${rendered.code}".`;
  // The marked reason is shown as the reason as well, also in the text (Gegenlesen c61ed429).
  const markedReason = marked && reasonDetail !== null && MARKED_REASONS.has(reasonDetail) ? reasonDetail : null;
  const shownReason = detail ?? markedReason;
  const copyKeys = copy && copy.public_code === "VALIDATION_FAILED" && copy.keys.length > 0 ? ` (${copy.keys.join(", ")})` : "";
  const reason = shownReason ? `\nGrund: ${shownReason}${copyKeys}` : "";
  const content = [{ type: "text" as const, text: `${formatPublicError(rendered)}${reason}\n${assistantHint}` }];
  if (connectorError?.code === "SCOPE_REQUIRED" && requiredScopes.length > 0) {
    return insufficientScopeToolResult({
      public_origin: publicOrigin,
      required_scopes: requiredScopes,
      context,
    });
  }
  return {
    content,
    structuredContent: {
      error: connectorError?.code.toLowerCase() ?? "upstream_unavailable",
      ...(connectorError?.required_scope ? { required_scope: connectorError.required_scope } : {}),
      ...publicFields,
      ...(detail ?? reasonDetail ? { detail: detail ?? reasonDetail } : {}),
      ...live,
      ...visibility,
      ...(retryAfter !== null ? { retry_after_seconds: retryAfter } : {}),
      ...(copy && copy.keys.length > 0 ? { keys: [...copy.keys] } : {}),
      ...(copy?.event_id ? { event_id: copy.event_id } : {}),
    },
    _meta: { request_id: context.request_id },
    isError: true,
  };
}

const SAVED_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/**
 * A write the service saved (2xx, result held under the idempotency key) whose answer did not fit
 * the action's output schema (decision 2026-12-11). Not OUTCOME_UNKNOWN: the outcome is known, a
 * repeat with the same key answers the same and writes nothing again. `saved_id` names the saved
 * object where the write coordinator found it certainly (a UUID); nothing of the answer itself
 * is shown, it did not pass the check.
 */
export function savedResponseUnreadable(context: RequestContext, savedId: string | null): CallToolResult {
  const rendered = renderPublicError({ code: "SAVED_RESPONSE_UNREADABLE", lang: "de", request_id: context.request_id });
  const id = savedId !== null && SAVED_ID.test(savedId) ? savedId : null;
  const assistantHint = `Hilfe: comvenio_hilfe mit operation "fehler" und code "${rendered.code}".`;
  return {
    content: [{ type: "text" as const, text: `${formatPublicError(rendered)}${id ? `\nKennung: ${id}` : ""}\n${assistantHint}` }],
    structuredContent: {
      error: "saved_response_unreadable",
      code: rendered.code,
      message: rendered.message,
      cause: rendered.cause,
      next_command: rendered.next_command,
      help: rendered.help,
      request_id: context.request_id,
      ...(id ? { saved_id: id } : {}),
    },
    _meta: { request_id: context.request_id },
    isError: true,
  };
}

/**
 * homepage-datenanker v1.5.3 (decision 2026-12-11): the service answered the write with 2xx, but
 * reading back did not show these sent fields. The change counts as not saved; the key is not
 * held, so the same call may be sent again. Only field names are shown.
 */
export function fieldNotSavedResult(context: RequestContext, fields: readonly string[], createdId: string | null = null): CallToolResult {
  const names = publicFieldNames(fields);
  // After a create (POST) the entry exists: its id, so the field is set by a change, not a second create.
  const created = createdId !== null && SAVED_ID.test(createdId) ? createdId : null;
  const rendered = renderPublicError({ code: "FIELD_NOT_SAVED", lang: "de", request_id: context.request_id, fields: names });
  const assistantHint = `Hilfe: comvenio_hilfe mit operation "fehler" und code "${rendered.code}".`;
  return {
    content: [{ type: "text" as const, text: `${formatPublicError(rendered)}${created ? `\nAngelegt, Kennung: ${created}` : ""}\n${assistantHint}` }],
    structuredContent: {
      error: "field_not_saved",
      code: rendered.code,
      message: rendered.message,
      cause: rendered.cause,
      next_command: rendered.next_command,
      help: rendered.help,
      request_id: context.request_id,
      ...(names.length > 0 ? { fields: names } : {}),
      ...(created ? { saved_id: created } : {}),
    },
    _meta: { request_id: context.request_id },
    isError: true,
  };
}
