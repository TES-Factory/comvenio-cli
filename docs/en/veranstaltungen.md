---
id: veranstaltungen
kategorie: thema
domaenen: [event, plan]
stichwoerter: [event, template, series, recurring-event, area, program, invitation, registration, sponsor, festival-day, guest-club, parade, founding-anniversary, flag-consecration]
---

# Events

## Purpose

With the `event` actions you manage your club's events end to end: from templates through recurring dates and multi-day festivals to areas, program, invitations, registrations, sponsors and design.

## Requirements and permissions

Sign in with `comvenio login`; which actions your club has enabled and which scopes they need is shown by `comvenio action list --json`. The fields of an area are shown by `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"event"}'`; offline, without signing in, `comvenio help veranstaltungen` helps. What you can actually do also depends on your role in the club — permissions are checked server-side only.

| Operation | Permission or rule |
|---|---|
| Read visible events | Visibility filter; some catalog and series functions additionally need `view_events` |
| Create event, template or series | `create_events` |
| Manage event and sub-resources (areas, program, contacts, resources, sponsors, design, DJ) | `manage_events` |
| Manage the site plan (`plan`) | also `manage_events` |
| Edit or delete your own area note | only the person who created it |
| Respond to your own invitation | ownership and visibility rule |

A `403` means the permission is missing. A `404` can intentionally appear instead of `403` for data you cannot see.

### Safety rules for agents

- Never call the Comvenio API directly — use only the enabled `event` and `plan` actions (`comvenio action call …`). A missing action must be added to the CLI.
- Before `delete`, `remove`, `clear`, `unassign` and comparably critical operations, ask for explicit confirmation unless the deletion was already clearly requested — the CLI itself requires a preview first for these actions anyway, then `comvenio action confirm`.
- Never pass `club_id` in `--input` — the club comes from the sign-in, the CLI rejects `club_id` in the input.
- For multi-day festivals, create program items on the child event: the festival page shows the programmes of the published festival days in day order as the festival's programme; items on the parent itself do not appear there once the festival has days.
- Never delete the automatically created default area.
- Use `resource … --input '{"operation":"set", …}'` only when the complete target set is known; `operation=add` is additive.
- Show names instead of identifiers as soon as names are available in the responses.

## Workflows

### Materialize a template, series and dates

1. Create a template: `comvenio action call cai.event.07.template_list_create_clone_instantiate --input '{"operation":"create","template":{"department_id":"<department-id>","title":"Darttraining","event_type":"training","visibility_scope":"member","organizer_type":"member","description":"Wöchentliches Training"}}'`.
2. Define a series from the template — `template_event_id` is the template from step 1, the recurrence is an RRULE in `rrule` (e.g. `FREQ=WEEKLY;BYDAY=WE`): `comvenio action call cai.event.08.series_list_show_create_materialize_promote_recurring_promote_yearly_n --input '{"operation":"create","series":{"title":"Darts training Wednesday","template_event_id":"<template-id>","department_id":"<department-id>","timezone":"Europe/Berlin","rrule":"FREQ=WEEKLY;BYDAY=WE","dtstart":"2026-01-07T19:00:00+01:00","duration_minutes":120}}'`.
   **Yearly event on an existing template** (e.g. a shooting contest): `"series_type":"YEARLY_TEMPLATE","materialization_mode":"MANUAL"`, without `rrule`. Create the next date one at a time: `--input '{"operation":"materialize_next","series_id":"<series-id>","start_time":"2027-10-02T18:00:00+02:00"}'` — preview, then `comvenio action confirm`. The date takes over areas, programme and tasks of the template; its end follows from the series' `duration_minutes`. For an **open end** (e.g. a party without a fixed closing time) set `"duration_minutes":null` — on create or via `update` with `"changes":{"duration_minutes":null}`; the dates then have no end. Without a value 120 minutes apply.
   **Attach existing dates to a yearly series** (e.g. earlier shooting contests created without a series): `--input '{"operation":"assign_series","event_id":"<event-id>","series_id":"<series-id>"}'` — preview, then `comvenio action confirm`. Only yearly series of the same club; a second call changes nothing. If the date already belongs to another series or its start is taken in the series, Comvenio refuses (409) instead of moving it. `promote_yearly`, by contrast, creates a new series with its own template.
3. Materialize a concrete time range: a call without confirmation returns a preview — `comvenio action call cai.event.08.series_list_show_create_materialize_promote_recurring_promote_yearly_n --input '{"operation":"materialize","series_id":"<series-id>","range":{"from":"2026-01-01","to":"2026-03-01","timezone":"Europe/Berlin","from_inclusive":true,"to_exclusive":true}}'`. Check the preview, then `comvenio action confirm --preview-id <id> --confirmation-token=<token> --idempotency-key <key>`. `materialize` is idempotent and skips existing dates.

### Create and publish a single event

1. Create an event: `comvenio action call cai.event.03.create --input '{"event":{"department_id":"<department-id>","title":"Sommerfest","event_type":"party","visibility_scope":"public","organizer_type":"member","start_time":"2026-08-15T16:00:00+02:00","end_time":"2026-08-16T01:00:00+02:00","description":"Sommerfest am Vereinsheim","location":"Vereinsheim","event_complexity":"simple"}}'`.
2. Read an event: `comvenio action call cai.event.02.show --input '{"event_id":"<event-id>"}'`. List events (the time range is required): `comvenio action call cai.event.01.list --input '{"range":{"from":"2026-08-01","to":"2026-09-01","timezone":"Europe/Berlin","from_inclusive":true,"to_exclusive":true},"limit":50}'`.
3. Update an event: `comvenio action call cai.event.04.update --input '{"event_id":"<event-id>","changes":{"description":"Neuer Text"}}'`.
4. Publish an event (critical — preview first, then confirmation): `comvenio action call cai.event.05.publish --input '{"event_id":"<event-id>","make_public":true}'`, then `comvenio action confirm --preview-id <id> --confirmation-token=<token> --idempotency-key <key>`. `publish` sets `status=confirmed`; `make_public=true` also sets `visibility_scope=public`.
5. Delete an event (critical): `comvenio action call cai.event.06.delete --input '{"event_id":"<event-id>"}'`, then `comvenio action confirm …`.

### Multi-day festivals with festival days

1. Create the parent event with `event_complexity=multi_day` (see above); it must be public.
2. Manage festival days: `comvenio action call cai.event.27.child_list_create_invitation_summary --input '{"operation":"list","event_id":"<parent-event-id>"}'`, to create one `--input '{"operation":"create","event_id":"<parent-event-id>","child":{"title":"Samstag","event_type":"party","visibility_scope":"public","organizer_type":"member","start_time":"2026-08-15T16:00:00+02:00","end_time":"2026-08-16T01:00:00+02:00"}}'`. Without `department_id` the day takes the festival's department; another department goes into `child` as `"department_id"`.
3. Create program items on the respective child event — the festival's programme on the festival page consists of the programmes of the published festival days; it then does not show items on the parent itself.
   Title, description and times of a festival day are changed by `cai.event.04.update` with the festival day's id: `comvenio action call cai.event.04.update --input '{"event_id":"<festtag-id>","changes":{"description":"Abends in der Festbar."}}'`. The description shows on the festival day page (field `beschreibung` of the source `festtag`).
   Festival day page after the mockup (homepage-datenanker v1.5 § 4, DEV only): `cai.event.04.update` with the festival day's id sets `day_title` (title without date, at most 60 characters, e.g. "Auftakt"), `day_color` (`#rgb` or `#rrggbb`, stored in lower case) and an image with `day_image_file_id`, `day_image_alt` (at most 200), `day_image_credit` (at most 120) and `day_image_kind` (`foto` or `zeichnung`): `--input '{"event_id":"<festival-day-id>","changes":{"day_title":"Auftakt","day_color":"#fdead2","day_image_file_id":"<file-id>","day_image_alt":"Trio Voigas im Festzelt","day_image_credit":"Foto: Musikverein","day_image_kind":"zeichnung"}}'`. Texts without line breaks or control characters; `null` removes a field. Comvenio checks the image like the image of an area (`day_image_invalid`). The fields appear publicly only in the festival's list of days and only while the programme section is visible to guests; the table plan then labels its day tabs with `day_title`. The action reports the fields as saved only when reading the festival day back shows them; otherwise `field_not_saved`.
4. Copy areas between festival days (critical): `comvenio action call cai.event.09.area_list_add_show_update_delete_bulk_copy --input '{"operation":"copy","source_area_ids":["<area-id>","<other-area-id>"],"target_event_ids":["<other-child-event-id>"]}'`, then `comvenio action confirm …`. `source_area_ids` are the areas to copy, all of the same festival day (not the default area); areas and target days must belong to the selected club. The copy chooses no colour: a newly created target area takes the source's identifying colour, an existing one keeps its own.

### Founding anniversary, flag consecration and festival: festival kind, guest clubs, parade

1. Festival kinds with days, areas, programme and deadline checklist: `comvenio action call cai.event.31.festival_kinds_profile_template_apply --input '{"operation":"kinds"}'`.
2. Apply a festival kind (critical; creates festival days, areas, programme items and checklist tasks, a second call skips what exists): `comvenio action call cai.event.31.festival_kinds_profile_template_apply --input '{"operation":"template_apply","event_id":"<parent-event-id>","kind":"flag_consecration"}'`, then `comvenio action confirm …`. Read the festival profile: `--input '{"operation":"profile","event_id":"<parent-event-id>"}'` (`null` without a profile, otherwise `{"profile":…,"version":…}`). Set the festival profile (critical, shows on the public festival page, replaces the whole profile): `--input '{"operation":"profile_set","event_id":"<parent-event-id>","version":"<version from profile>","profile":{"festival_kind":"founding_anniversary","anniversary_years":100}}'`; without `version` the action only creates a new profile and refuses if one exists. The preview names dropped greetings and photos that get deleted. A greeting photo needs `"photo_consent":true`. The club's chronicle is `profile.chronik` (at most 30 entries `{"jahr":1977,"titel":"Gründung","text":"…"}`, title at most 80, text at most 400 characters); without the field the stored chronicle stays, `[]` clears it. It shows publicly and is meant for events: no names, photos or other details of persons without their consent; the preview states this rule.
3. Invite guest clubs (critical; external clubs get an e-mail with a response link): `comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"invite","event_id":"<parent-event-id>","guest_club":{"invited_club_id":"<club-id>","response_deadline":"2027-05-01T12:00:00+02:00"}}'`; external with `"external_email"` and `"external_club_name"`. To invite by letter, or to enter a club by hand after it accepted by phone, see "Enter guest clubs by hand, invite by letter, keep seats free". A Comvenio club can only be invited when both clubs are friends or in the same community; the preview checks this and otherwise refuses with `PERMISSION_DENIED` and the reason (state: `cai.club.28.friendship_check`). List: `--input '{"operation":"list","event_id":"<parent-event-id>"}'` (contact and phone masked). Send the link again: `"operation":"resend"`. Cancel for good: `"operation":"cancel"`. Change (`"operation":"update"`) with `"version"` from the list writes onto that version only; without `version` it writes onto the state just read (the answer says so in `write_basis`; `unprotected` while the festival service checks no versions yet, and then a given `version` is refused). If someone changed it meanwhile, the service refuses: read again.
4. Respond as the invited club: `comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"respond","event_id":"<festival-id>","guest_club_id":"<guest-club-id>","response":{"accept":true,"attendee_count":40,"flag_delegation":true}}'` (right `manage_events` in your own club, until the response deadline). `respond`, `mine` and `withdraw` are the side of the **invited Comvenio club**, signed in to that club. An external guest club (invited by e-mail, without a Comvenio club) responds only through the link in its invitation mail; for it these operations answer `NOT_FOUND`. As the festival organiser, record an acceptance or refusal given by phone with `update` and `"changes":{"status":"accepted"}` or `"declined"`; for invited clubs the public releases are switched only by the guest club itself. Read your own invitation with privacy notice and consent text first: `--input '{"operation":"mine","event_id":"<festival-id>"}'`; `mine` also shows the programme for guest clubs (`program`, `next`), the own place in the parade (`parades`), the arrival, the contact of the host (`host_contact`), hints (`warnings`), changes (`changes`) and links; the action sends the versions it read, or the `privacy_notice_version` and `consent_text_version` you give. `mine` and a public consent (`public_consent: true`) only work once the festival service binds invitations to the club and checks versions. Whoever switches something public on (`public_consent: true` or `table_public: true`) sends the versions shown in `mine`: `version`, the version of the privacy notice (in `mine` the field `privacy_notice.text_version`) as `privacy_notice_version` and, for the consent, `consent_text_version`; otherwise the action refuses. Without switching anything on, the action takes these values from `mine` itself. `table_public` in `mine` is `true` only once the club has sent a response with the seating plan hint; before that its name appears nowhere publicly. Whoever enters a contact person or phone number confirms with `"contact_informed":true` in `response` that the person has been informed; without it the action refuses.
5. Parade: first read `comvenio action call cai.event.30.parade_get_set_export --input '{"operation":"get","event_id":"<parent-event-id>"}'`; the answer carries `version`. New line-up (critical, replaces the whole list): `--input '{"operation":"set","event_id":"<parent-event-id>","version":"<version from get>","groups":[{"position":1,"kind":"band","name":"Brass band"},{"position":2,"kind":"guest_club","guest_club_id":"<guest-club-id>"}]}'`. If someone changed it meanwhile, the service refuses (412): read again. Announcer list as CSV: `"operation":"export"` (the festival lead's list with phone numbers is only in the web app).
6. Invite guest clubs by e-mail address: `"address_source"` is required and names where the address comes from (`comvenio_directory`, `club_website`, `personal_contact`, `previous_event`, or `other` with `"address_source_note"`); mail and privacy notice name the source. A Comvenio club comes from the directory. For older invitations add the source with `"operation":"update"` and `"changes":{"address_source":…}`; without a source the service may refuse a resend. A consent can be withdrawn at any time without a version: `--input '{"operation":"withdraw","event_id":"<festival-id>","guest_club_id":"<guest-club-id>","table_public":false}'` (also `"public_consent":false`; switching on only through `respond`). In `respond`, `"table_public"` switches the club's name on the public seating plan.
7. Greetings of the festival profile appear publicly only with `"text_rights_confirmed":true`, a photo additionally only with `"photo_rights_confirmed":true`; the preview of `profile_set` names what therefore stays off the page.

### Festival catering: meals, own groups, tables

1. Read meals and options: `comvenio action call cai.event.32.meal_get_set_orders_summary_export_order --input '{"operation":"get","event_id":"<parent-event-id>"}'`; the answer carries `version` and `catalog_version`. Replace (critical): `--input '{"operation":"set","event_id":"<parent-event-id>","version":"<version>","meals":[{"day_event_id":"<festival-day-id>","name":"Lunch","order_deadline":"2027-06-01T12:00:00+02:00","options":[{"name":"Roast pork","kind":"regular","price_display":12.5},{"name":"Vegetable strudel","kind":"vegetarian"}]}]}'`. `price_display` is an indicative price per portion incl. VAT in EUR; the report is not binding. An ordered dish cannot be deleted or renamed, only deactivated.
2. Report meals as a guest club (critical; the preview shows the statement at the note field): first read `cai.event.29… "operation":"mine"`, then `--input '{"operation":"order","event_id":"<festival-id>","guest_club_id":"<guest-club-id>","version":"<version from mine>","catalog_version":"<catalog_version from mine>","meals":[{"meal_id":"<meal-id>","items":[{"option_id":"<option-id>","quantity":40}]}],"meal_note":{"kinds":["late_arrival"],"text":"Bus arrives around noon"}}'`. `"no_meal":true` means "we do not eat". The note goes only to the festival lead, appears in no list and is deleted 30 days after the festival; no details of single persons and no health data.
3. Report by phone through the host (also after the deadline): `"operation":"host_order"` with the same fields; `version` is the guest club's version from `"operation":"orders"`. Send versions as read; the action refuses a version with `W/`.
4. Totals per dish: `"operation":"summary"`; kitchen or serving list as CSV: `--input '{"operation":"export","event_id":"<parent-event-id>","meal_id":"<meal-id>","audience":"kitchen"}'` (`serving` for the serving counter, without notes).
5. Own groups (helpers, guests of honour): `comvenio action call cai.event.33.own_group_get_set --input '{"operation":"get","event_id":"<parent-event-id>"}'`, replace (critical) with `"operation":"set"`, `version` and `groups` (`label` is a group name, no names of persons; `public_on_map` shows the name on the public seating plan, off by default). `reserved_seats` (1 to 2000) keeps more seats free than the group has persons; left out, the number stays, `null` takes it back. `get` names the need as `seats_needed`.
6. Table suggestion per festival day: `comvenio action call cai.event.34.table_suggest_confirm --input '{"operation":"suggest","event_id":"<festival-day-id>","plan_id":"<plan-id>"}'`; confirm (critical, all or nothing): `--input '{"operation":"confirm","event_id":"<festival-day-id>","plan_id":"<plan-id>","version":"<version from suggest>","assignments":[{"party":{"guest_club_id":"<guest-club-id>"},"table_ids":["<table-id>"]}]}'`. If the situation changed, the service refuses (412): ask for a new suggestion. For each party the suggestion counts `seats_needed`, the larger one of persons and seats kept free. It also names the shortfall in tables (`missing_tables` of `typical_capacity` seats each, per party `tables_needed`) and, for a plan without tables on that day, the days on which it has tables (`plan_tables_other_days`).
7. Tables of parties that need none (declined, cancelled, removed, no table needed) are listed in the suggestion under `held_by_inactive`; they stay taken until the planner frees them (critical, all or nothing): `--input '{"operation":"release","event_id":"<festival-day-id>","plan_id":"<plan-id>","version":"<version from suggest>","table_ids":["<table-id from held_by_inactive>"]}'`. On 412 ask for a new suggestion. `held_elsewhere` counts such tables in other plans or on other days.
8. Arrival per festival day: `respond` (guest club) and `update` (planner, in `changes`) take `"day_arrivals":[{"day_event_id":"<festival-day-id>","arrival_at":"2027-06-13T09:00:00+02:00"}]`, one arrival per festival day, always with a time zone; `[]` clears the list, leaving it out keeps it. The summary (`summary`) names per party the arrival for the meal's day (`arrival_for_day`, `arrival_state`) and warns about arrivals after the meal starts (`arrives_after_meal`, per meal `arrives_after_meal_count`). The guest club list shows the planner whether name and logo would appear on the public seating plan now (`table_name_public`, `table_logo_public`) and how many tables the club holds (`seated_tables`).
9. Bind a dish of the menu (stage B): search the own club's dishes with `--input '{"operation":"menu_search","event_id":"<parent-event-id>","q":"roast"}'` (at most 50 hits). In `set` each option takes `"menu_item_id":"<dish-id>"`; leaving it out keeps the binding, `null` unbinds it. Who offers the food is `operator` (`host_club`, or `caterer` with `operator_name`) at the meal or at the option. Every change of a binding resets that option's allergen release; the preview says how many. `get` shows per option the supply service's proposal (`proposal`, `proposal_state`), the release (`release`, `allergen_state`), yield hints (`yield_hint`) and the shopping list state (`shopping`, `stale`). A recipe's yield (how many portions its ingredient quantities make) is set with `cai.recipe.05.update` and `"changes":{"yield_portions":4}`; the recipe view `cai.recipe.04.show` scales per portion with it.
10. Release the allergens (critical; bound options only): `--input '{"operation":"allergen_release","event_id":"<parent-event-id>","option_id":"<option-id>","version":"<version from get>","allergens":["gluten","lactose"],"details":"wheat","proposal_version":"<proposal.proposal_version from get>"}'`. Types are the 14 of the supply service (`gluten`, `crustaceans`, `eggs`, `fish`, `peanuts`, `soy`, `lactose`, `nuts`, `celery`, `mustard`, `sesame`, `sulfites`, `lupin`, `molluscs`); with `gluten` or `nuts`, `details` naming the exact kind is required, `[]` means "none of the 14". Guests see only what is released; the preview names the dish, the list, the exact kind, the cross-contact note and the festival lead's statement. If the proposal changed (409), read `get` again.
11. The festival's shopping list: preview without saving `--input '{"operation":"shopping_preview","event_id":"<parent-event-id>","buffer_percent":10}'` (optional `meal_ids`, `replace_scope`, `drop_unresolved`); the answer names `portions`, `unlinked_options`, `unresolved` and `changes`. Create or update (critical) with `"operation":"shopping_generate"` and the same fields, optionally `request_id` (UUID): a repeat with the same `request_id` within 24 hours returns the first result. `scope_changed` means the list was computed for another scope: the preview then answers with `scope_changed: true`, the stored scope `stored_scope` and, under `preview`, the changes for the new scope; replace it with `shopping_generate` and `"replace_scope":true` (without it, creating stops with `scope_changed` and nothing is written). Purchased and manually changed items are kept.
12. Read the list and tick items off: `--input '{"operation":"shopping_get","event_id":"<parent-event-id>"}'` (`null` without a list); change one item with `--input '{"operation":"shopping_check","event_id":"<parent-event-id>","item_id":"<item-id>","changes":{"is_purchased":true,"actual_cost":280.5}}'` (also `purchased_on`, `quantity`, `quantity_manual`, `purchased_quantity`).
13. Allergen card for the serving point as CSV: `"operation":"export"` with `"audience":"allergens"` (printable with `"format":"html"`); options not released or outdated appear with a note. The guest view (`cai.event.29… "operation":"mine"`) shows per option `allergen_state`, `allergens`, `allergen_hint` and `allergen_version`. With the meal report (`order`) the guest club sends the state it saw for every ordered bound option: `"allergen_versions_seen":{"<option-id>":"<allergen_version from mine>"}`. The action never fills it in; if a value is missing the service refuses (428), if it changed as well (409): read `mine` again.

### Designing the event page freely

Instead of the design studio, the public event page can show a skeleton of its own: the club's HTML and CSS with named placeholders (`data-slot`) into which Comvenio puts texts, images and whole sections of the event. The action is currently released on DEV only. Every step needs `manage_events` for the event.

1. Read the skeleton: `comvenio action call cai.event.35.page_scaffold --input '{"operation":"show","event_id":"<event-id>"}'`. The answer names `scaffold` (mode, HTML, CSS, `slots` as a list with `name`), the check's `warnings` and `etag`. Without a skeleton Comvenio answers `scaffold_not_found`.
2. Create the skeleton (critical: preview first, then `comvenio action confirm`). Besides the field limits (HTML 64 KiB, CSS 32 KiB, header 16 KiB, motion CSS 8 KiB), one call may be at most 256 KiB (262144 bytes of JSON) as a whole; above it Comvenio answers `VALIDATION_FAILED` and names the size and the limit. The skeleton itself (HTML, CSS, slots, header, fonts, motion CSS, assets together) may be at most 160 KiB, otherwise `scaffold_too_large`. Better include large inline SVG as a file of the club storage. Large inputs are best passed as a file: `comvenio action call cai.event.35.page_scaffold --input @festival-page.json` with
   ```json
   {"operation":"set","event_id":"<event-id>","create":true,"mode":"studio",
    "html":"<main class=\"fest\"><h1 data-slot=\"titel\"></h1><section aria-label=\"Programme\" data-slot=\"programm\"></section><a data-slot=\"kontakt\"></a></main>",
    "css":".fest{max-width:60rem;margin:0 auto;padding:1rem}.fest h1{font-size:2.5rem}",
    "slots":{"titel":{"kind":"heading","config":{"text":"100 years of the fire brigade"}},
             "programm":{"kind":"event.programm","config":{"title":"Festival programme"}},
             "kontakt":{"kind":"link","config":{"label":"Write to us","href":"mailto:fest@example.org"}}}}
   ```
   Changing works the same way with `"expected_etag":"<etag from show>"` instead of `"create":true`. The action never reads the version itself: if someone else changed it in the meantime, Comvenio refuses with `scaffold_version_conflict` and you read again. `slots` takes the list from `show` back unchanged.
3. Look at a preview without signing in: `--input '{"operation":"preview","event_id":"<event-id>","html":"…","css":"…","slots":{…},"ttl_hours":2}'`. The answer holds `url` with the preview token in its fragment (`#t=…`); the path belongs after the address of the web app. The token appears in this one answer only: give the link only to the people who should see the preview. It is valid for at most 24 hours (30 minutes without `ttl_hours`); `--input '{"operation":"preview_revoke","event_id":"<event-id>","preview_id":"<preview-id>"}'` revokes it at once, without `preview_id` all preview links of the event (the saved skeleton stays). A repeat with the same `--idempotency-key` creates no second preview and names only the `preview_id`, without the link. With `"zeitpunkt"` the preview shows another moment, for example a festival evening (see "Live status" below).
4. Switch (critical): `--input '{"operation":"mode","event_id":"<event-id>","mode":"scaffold","expected_etag":"<etag>"}'`. From then on the public page shows the skeleton as soon as the event is public; Comvenio checks it once more before. `"mode":"studio"` switches back, the skeleton stays stored. Delete (critical): `"operation":"delete"` with `expected_etag`; the page shows the studio again and every preview link ends at once.
5. Skeleton per phase: before the festival, on the festival days and afterwards the page can show a skeleton of its own. `"phase":"PRE_EVENT"` (before the festival), `"LIVE"` (from 00:00 of the first to 24:00 of the last festival day) or `"POST_EVENT"` (afterwards) exists for `show`, `set`, `delete` and `preview`; without `phase` the general skeleton applies. A phase skeleton needs a general skeleton and `"mode":"scaffold"`; only the general skeleton switches the page on and off. It takes nothing from the general skeleton, not even the header: everything that should apply is in it. The same IDs in every phase keep QR codes valid. Anything that should not be public yet belongs in a phase skeleton, not in the texts of the studio. `show` without `phase` names `phases` (existing phase skeletons with their `etag`), `current_phase` and `phase_until` (the next switch). `delete` with `phase` deletes only that phase and its previews, the general page stays; the general skeleton can only be deleted once no phase is left (`phase_scaffolds_exist`). `preview` with `phase` shows the page in that phase.

**Slots.** An entry has only `kind` and `config`. Building blocks: `heading` (`text`), `text` (`content`), `link` (`label`, `href` with `https:`, `mailto:` or `tel:`, optional `new_tab`) and `image` (`file_id` of a public file of the club, `alt`, optional `credit`). Whole sections: `event.anmeldung`, `event.uebersicht`, `event.programm`, `event.turniere`, `event.bereiche`, `event.gelaendeplan`, `event.wetter`, `event.sponsoren`, `event.news`, `event.gaeste-feed`, `event.galerie`, `event.dj-mode`, `event.kontakte`, `event.speisekarten`, `event.festkopf`, `event.fest-grussworte`, `event.fest-rollen`, `event.festzug`, `event.gastvereine`, `event.fest-anreise`, `event.fest-faq`; `config` is empty or `{"title":"…"}` (at most 80 characters). A section the studio hides, or an empty one, leaves its slot empty. At most 60 slots, names from `a-z`, `0-9` and hyphen; with views and dialogs Comvenio counts per part (see “Views, dialogs and large images”). Visible text belongs in slots, not fixed in the HTML (`scaffold_invalid: R1`); every `data-slot` needs its entry and vice versa (`R3`), links and images stand only in slots (`R2`).

**Header, fonts, endless motion.** `set` and `preview` take three more fields. Left out of `set`, a field keeps its stored value; `null` (an empty text for `motion_css`) removes it. In `preview`, leaving it out means empty.
- `header`: an own header instead of the platform bar, `{"html":"…","slots":{…}}` (at most 16 KiB and 20 slots). Exactly one slot of kind `nav`, plus `heading`, `text` and `link`. An `<a data-nav-link="verein">` without `href` is required; `teilen`, `impressum` and `datenschutz` are possible too, as are an `<img data-nav-bild="logo">` and a mobile menu `<details data-nav-menue="800">` inside the nav slot. If the header cannot be operated or reaches past the window, the page shows the platform bar. The legal footer always stays. Without own CSS the platform gives the header defaults: logo at most 56 px high (40 px below 600 px width), the nav slot as a wrapping row, a plain motion button. Every property your own CSS sets wins.
- `fonts`: fonts of this page only, for example `{"heading":{"family":"Young Serif","source":"plattform"},"body":{"family":"Figtree","source":"plattform"}}`; uploaded club fonts with `"source":"verein"` and `font_id`. New (once the service has released stage 1 of event-seite-geruest v4, otherwise `font`): `League Gothic` (400) and `Barlow Semi Condensed` (500, 700).
- `motion_css`: endless motion (at most 8 KiB). It runs only with an own header that holds an empty `<span data-bewegung-schalter></span>`, and never for visitors who asked for less motion. From stage 1 on, rules may also stand in `@media (prefers-reduced-motion: no-preference)` or `@supports (…)`. Scroll-driven motion (`animation-timeline: scroll()`/`view()`) may run longer than 5 s in `css` if the rule stands in `@supports (animation-timeline: …)`; without support the content stays visible at rest. When a visitor pauses motion, everything appears in full at once.

**Views, dialogs and large images.** Subpages and windows work without a script: you write only `data-cv-*` attributes, Comvenio runs them. They take effect once Comvenio has released these forms (stage 2 of event-seite-geruest v4); before that, the check removes them on saving and they have no effect.
- **View:** `<section data-cv-ansicht="programm">` at the top level of the HTML (not inside `main` and not inside a slot) is a page of its own with the address `…/public#/programm`. Opened, it shows instead of the other content; header, club link and legal footer stay. A link `<a data-cv-zeige="programm">` without `href` opens it, in the skeleton or in the nav slot of the header; `<a data-cv-zurueck>` inside the view (or in the template `artikel`, see below) leads back. Direct links, QR codes, reloading and the browser's back and forward show the same view, an unknown name the start page. Old jumps to `#id` stay as they are.
- **Display dialog:** `<section data-cv-dialog="anfahrt">`, also at the top level, opens with `<a data-cv-oeffne="anfahrt">` as a window with a close button and Esc; its first heading is its name. It only shows: no form elements, no link or data anchor slots, no `event.*` sections, no `data-cv-*` links and no dialog inside a dialog.
- **Large image:** `data-cv-gross` on the `<img>` of an image slot (not inside a link, not in a dialog) shows the image large on click, with alt text and credit.
- **Templates for subpages:** `<section data-cv-vorlage="bereich">` is the template of an area's page, `<section data-cv-vorlage="artikel">` that of a news item (`…/public/news/<id>`), `<section data-cv-vorlage="festtag">` that of a festival day (see "Festival day, table plan, Hier bist du and Alle Karten"). Each stands at the top level, at most once per skeleton or phase skeleton.
- **Rules:** Names start with a letter, then `a-z`, `0-9` and hyphen (at most 41 characters), unique across all views and dialogs; at most 40 views and 20 dialogs. An element carries only one `data-cv-*`; the `section` of a view, dialog or template has neither `id` nor `data-slot`; none of this stands in data anchors.
- **Rich text:** `text` slots (`content`) also take `h2`, `h3`, `h4`, `dl` with `dt` and `dd`, `time`, and `details` with `summary`. Comvenio cleans the text on saving and on display. A whole section with subheadings or a price list thus needs one text slot instead of many slots.
- **Limits per part:** main skeleton (everything outside views, dialogs and templates) 60 slots, per view 20, per dialog 10, per template 20, together without the header 200, header still 20. A slot counts where its element stands; a slot without an element counts in the main skeleton, a data anchor as one slot. As long as the forms are not released, 60 slots in all apply. Before sending, the CLI refuses only what is too much in any case; Comvenio checks everything else.
- **Data anchor without a field:** an anchor of the source `event` needs a `data-field`. In a skeleton with `data-cv-*` Comvenio refuses it (`data_ohne_feld`); in an older skeleton a warning stands in `warnings` until it is written again. Visible text belongs in a text slot.
- **Older CLI:** `set` and `preview` send which design forms this CLI knows. If the stored or the sent skeleton holds forms of a newer version, Comvenio refuses (`scaffold_neuere_formen`) so that nothing is lost unnoticed: update the CLI. The field `rules_version` in the answer of `show` is information of the check and is not sent back. Since stage 3, `data-datei` and the slot `event.speisekarte` count as forms of stage 3; since event-seite-geruest v5.1 the template `festtag` and the slots `event.hier`, `event.tischplan` and `event.karten_alle` count as forms of stage 6: a CLI that knows only a lower stage can neither overwrite such a skeleton nor remove these forms unnoticed. This CLI knows stage 10 (see “Video, bottom bar and target disc”, “powered by Comvenio”, “Copy slot” and “Frame for a game”) but sends only what you state in `formen_stand`: 6 without the field, 7 with `"formen_stand":7`, 8 with `"formen_stand":8`, 9 with `"formen_stand":9`, 10 with `"formen_stand":10`. State 7 to 10 only if your script knows the forms of that stage; otherwise it would replace a stored video or mark unnoticed. For a skeleton with a form of stage 7, `show` names `formen_stand_noetig: 7`, with `event.powered` `formen_stand_noetig: 8`, with `event.copy` `formen_stand_noetig: 9`, with `rahmen` `formen_stand_noetig: 10`. An environment whose service does not know a stage yet refuses `set` and `preview` with that stage.

**Video, bottom bar and target disc.** These forms (stage 7, event-seite-geruest v5.4 and v5.4.1) take effect only once Comvenio has released stage 4 of event-seite-geruest v4; before that Comvenio refuses them (`scaffold_invalid: stufe`, at the checker `slot_kind` or `nav_leiste`). Send them with `"formen_stand":7`.
- **Video:** `{"kind":"video","config":{"file_id":"<video-id>","poster_file_id":"<image-id>","untertitel_file_id":"<vtt-id>","beschreibung":"…","selbststart":true}}`. `file_id` (MP4, H.264/AAC, at most 20 MiB and 60 s) and `poster_file_id` are required; subtitles (WebVTT) are required as soon as someone speaks, the description as soon as the picture shows something essential; it is not limited to 80 characters. All files are public in the club storage. Autostart runs muted, only while the video is visible, never with reduced motion or a paused motion switch; the platform's pause button stays operable. There is no video in the header (`kopf_slot_kind`).
- **Bottom bar:** `data-nav-leiste="unten"` at the header element turns the entries of the nav slot into a fixed bar at the bottom below a width, given next to it in `data-nav-leiste-breite` (320 to 1100 px, no spaces). While the bar is active the page hides the header navigation; if it does not fit in one row (1 to 6 entries), everything stays at the top. It is styled only through `--leiste-grund`, `--leiste-text`, `--leiste-akzent` and `--leiste-schrift`.
- **Target disc:** `data-nav-scheibe` without a value at exactly one entry of the nav slot makes it the round disc of the bar; without a mark it is the middle entry (the third of 6).
- Comvenio checks the original HTML: another value, another place, `data-nav-scheibe` more than once or without `data-nav-leiste` gives `scaffold_invalid: nav_leiste`; nothing is removed silently. Look-alike names such as `data-nav-leisten` are no forms.
- If a recheck (`mode` to `scaffold`) would drop a stored form of stage 7 while switching a page, Comvenio writes nothing (`scaffold_formen_verloren`).

**Files, assets, menu card and design theme.** These forms take effect once Comvenio has released them (stage 3 of event-seite-geruest v4); before that Comvenio refuses them (`scaffold_invalid: v4_stufe` or `slot_kind`, for the menu template `stufe_aus`). The page refers only to files of the club storage: a file of your own club, public (`cai.data.10.visibility` with `public`), completely uploaded and in a folder you may read.
- **Assets:** `set` and `preview` take `assets`, a list of named images: `"assets":[{"name":"textur","file_id":"<file-id>"},{"name":"wappen","file_id":"<file-id>"}]` (at most 16, names start with `a-z`, then `a-z`, `0-9` and hyphen, 2 to 31 characters, each name once). Left out of `set`, the stored value stays; `null` removes all. In the HTML `<img data-datei="wappen" alt="Coat of arms">` shows the image, in SVG `<image data-datei="wappen" width="…" height="…">` without `href`; Comvenio sets the address. In CSS the image is a variable: `background: var(--cv-bild-textur, none) repeat;` tiles a texture. A name that is not listed in `assets` is refused (`asset_unbekannt`).
- **Fixed image addresses:** a fixed `<img src>` of an older skeleton stays valid until the skeleton is written again. After that Comvenio refuses it (`scaffold_invalid: img_src`): use an asset or an image slot.
- **Answer:** `set` and `preview` name `datei_verweise`, every file of the skeleton with its place (`wo`, for example `assets.textur`, `slots.hero`, `fonts.heading`), `file_id` and type. `show` names `assets`.
- **Menu card:** the slot `{"kind":"event.speisekarte","config":{"bereich_id":"<area-id>","title":"Drinks at the bar"}}` shows the food and drink menus of a public area as a platform block; `title` (at most 80 characters) is optional; without `bereich_id`, or with a foreign or non-public area, the slot stays empty. It counts as one slot. Whatever the skeleton writes into the slot is not shown.
- **Menu template:** the design of every menu card slot of the event comes from a file of the club storage (`{"format":"kartenvorlage/1","html":"…","css":"…","slots":{…}}`, at most 64 KiB). Upload it with `cai.data.06.upload` and `"typ":"kartenvorlage"` (see [Files](dateien.md)), then take it over (critical): `--input '{"operation":"menu_template_set","event_id":"<event-id>","file_id":"<file-id>"}'` and `comvenio action confirm …`. Comvenio checks the template like a skeleton and stores a copy; if the file changes, the copy stays until you take it over again. Mandatory are `data-pflicht="preis"`, `"allergene"` and `"zusatzstoffe"` once each in the item pattern (`data-karte-position` in `data-karte-liste`) and `data-pflicht="kartenhinweis"` once outside the list; Comvenio always fills their text from the menu data. If a mandatory field is hidden, clipped, too small (below 12 px) or too low in contrast (below 4.5:1) on the page, the page shows the card in the platform look. Read with `menu_template_show` (`null` without a template), remove (critical) with `menu_template_delete`; the file stays in the club storage.
- **Design theme:** colours, fonts and event CSS as a file of the club storage (`{"fassung":1,"farben":{"primary":"#b3122e"},"schriften":{…},"css":"…"}`; at most 32 colours, `schriften` like `fonts`). Upload it with `"typ":"thema"`, then take it over (critical): `--input '{"operation":"theme_take_over","event_id":"<event-id>","file_id":"<file-id>"}'`. Comvenio checks the theme like event CSS and stores a copy with `sha256`; a later change of the file takes effect only after a new takeover. Fixed colour names with an effect on event pages (DEV only): `text-hell` and `text-dunkel` replace white or black as text on area and festival day colours when they reach a contrast of at least 4.5:1 there (homepage-datenanker v1.5 § 3.5); `fuss` (background) and `fuss-text` (text and links) colour the legal footer and the image credits, only as hex values without alpha and with a contrast of at least 4.5:1 to each other, otherwise they stay white (event-seite-geruest v5.5).
  - **Precedence:** what the skeleton sets (event CSS, `fonts`) wins over the theme, the theme over the colours of the design studio. The theme only fills what the skeleton leaves open; a font of the theme counts only for a role (`heading`, `body`) the skeleton does not set.
  - **Colours on the page:** every valid colour `farben.<name>` is available as the CSS variable `--cv-farbe-<name>` (for example `var(--cv-farbe-primary)`). A rule in the skeleton CSS for the same variable always wins. Only Comvenio sets variables starting with `--cv-farbe-`.
  - **Role names:** `primary`, `accent`, `secondary`, `bg` and `text` also replace the colours of the same name of the design studio, so the theme also works where the page uses the studio colours.
  - **Exact names:** the name is compared exactly, without translation. `akzent` is not `accent`: a theme with `akzent` gives `--cv-farbe-akzent` but does not replace the role `accent`. If you mean the role, write `accent`.
  - **Valid** is a name of lower-case letters, digits and hyphens (starting with a letter, at most 31 characters) and a value as a hex colour (3, 4, 6 or 8 digits) or a colour function (`rgb`, `rgba`, `hsl`, `hsla`, `hwb`, `lab`, `lch`, `oklab`, `oklch`). Invalid entries are dropped one by one; a theme with more than 32 colours counts none.
- **Font cuts:** a club font can have up to four files, each with its cut. `cai.club.15.font_upload` takes `weight` (100 to 900 in hundreds) and `style` (`normal` or `italic`), only both together: `comvenio action call cai.club.15.font_upload --file JagaSerif-Bold.woff2 --input '{"family":"Jaga Serif","lizenz":"OFL 1.1","weight":700,"style":"normal"}'`. The file joins the family, the same cut is replaced, the font id of the family stays (the result names it as `font_id`, the file as `file_id`). At most 2 MB per family. Without `weight` and `style` the upload replaces the family as before.

**Festival day, table plan, "Hier bist du" and "Alle Karten" (event-seite-geruest v5).** These forms take effect once Comvenio has released them; before that Comvenio refuses them (`scaffold_invalid: slot_kind`, `vokabular_wert` or `data_source_unknown`). They hold in every phase whose skeleton contains them.
- **Template `festtag`:** `<section data-cv-vorlage="festtag" aria-label="Festtag">` shows the page of every festival day in the festival's skeleton (header, fonts, event CSS and legal footer of the festival); there is no skeleton of its own per day. Without the template the day keeps its current page. The template has two sources of its own, both bound to the day shown: `festtag` (one row: `titel`, `tag`, `start`, `ende`, `beschreibung`, links `vorher` and `nachher` to the neighbouring days, empty at the edges) and `festtag_bereiche` (one row per opening window on that day: `name`, `kurztext`, `farbe`, `von`, `bis`, link `link` to the area page; empty while the areas section is hidden). `program` there shows only that day's programme. Do not set a day filter (`day_event_id`) in the template (`data_filter_forbidden`); Comvenio refuses `festtag` and `festtag_bereiche` outside the template (`data_source_context`).
- **Template `artikel`:** in the template of a news item, `news_artikel` shows the item; `<a data-cv-zurueck>` leads back to where the guest came from (start page, festival day or area), after a direct call to the start page. A `news` list inside it leaves out the item shown. `news_artikel` outside the template: `data_source_context`.
- **"Hier bist du":** the slot `{"kind":"event.hier"}` in the template `bereich` shows a section of the site plan with a pin at the area's place and "Zurück zum Plan". Without a published point it stays empty (`data-leer` holds); outside the template `bereich` it has no effect.
- **Table plan:** the slot `{"kind":"event.tischplan","config":{"area_id":"<area-id>"}}` shows the table plan of an area in 3D and 2D with day tabs, club list, search and the way from the entrance. In the template `bereich` the area is bound (no `area_id` there); on the main page, in views and other templates it needs `area_id` of a public area of the festival or one of its days, otherwise Comvenio refuses (`scaffold_invalid: tischplan_bereich`). The key is `area_id`, not `bereich_id` as for the menu card (`slot_config`). Without a plan on every day the slot stays empty.
- **Alle Karten:** the slot `{"kind":"event.karten_alle"}` in a view (`data-cv-ansicht`) shows the menus of all public areas one after another, each like `event.speisekarte`; outside a view it has no effect. The way in is an `<a data-cv-zeige="…">` to this view, `data-cv-zurueck` leads back. The section `event.speisekarten` stays as it is.
- **Slots:** `event.hier`, `event.tischplan` and `event.karten_alle` take only `title` (at most 80 characters), the table plan also `area_id`; each counts as one slot, and whatever the skeleton writes into the slot is not shown. They do not stand in the header.
- **powered by Comvenio (stage 8, event-seite-geruest v5.6):** the slot `{"kind":"event.powered"}` without configuration (`config` missing, `null` or `{}`) shows the platform's mark “powered by Comvenio”, for example in the dark footer; text, target and image are fixed. The placeholder is a `<span>` or `<div>` (no link or button, else `scaffold_invalid: slot_platz`), not in the header (`kopf_slot_kind`) and not in a dialog. Send it with `"formen_stand":8`; an environment without the forms of v5 refuses it (`slot_kind`).
- **Copy slot (stage 9, event-copy v1, DEV only):** the slot `{"kind":"event.copy","config":{"key":"<copy key>"}}` shows the text of a key of the directory (see “Texts of the event page”) as plain text, never as HTML; `config` has exactly `key`. It reads the text of the carrying event in the phase of the page (`<key>.<PHASE>` before `<key>`) and replaces only the variables of the page such as `{event.title}`; without a text the element stays empty and hidden. Your skeleton decides element and design; the placeholder must be able to carry text (`<span>`, `<div>`, `<p>`, `<h2>` …, no link, button, image or form field, else `scaffold_invalid: slot_platz`), only in the main skeleton, not in the header. A key outside the directory: `scaffold_invalid: copy_key`. Several slots may show the same key. Send it with `"formen_stand":9`.
- **Frame for a game (stage 10, publication v2, DEV only):** the slot `{"kind":"rahmen","config":{"app_key":"faschingsspiel","titel":"Faschingsspiel","hoehe":600}}` shows a game of this event with a start button; `app_key` (a-z, 0-9, hyphen, at most 40 characters), `titel` (1 to 80 characters) and `hoehe` (240 to 900 pixels) are required, `seitenverhaeltnis` (`16:9`, `4:3`, `1:1`, `3:4`, `9:16`) replaces the height, `poster_file_id` is an image of the club storage shown before the start. Only a game that Comvenio reviewed and the club confirmed is shown (see “Publications from Comvenio Studio”); otherwise the place stays empty with “Zurzeit nicht verfügbar”. At most two per row, never in the header (`slot_kind_not_allowed`); a wrong form gives `scaffold_invalid: rahmen_config`. Send it with `"formen_stand":10`. A CLI with a lower stage gets `scaffold_neuere_formen` for a skeleton with `rahmen` and never deletes it.
- **Order on the phone:** in the template `bereich` the order in the HTML is the reading and focus order. Below 600 px width the CSS must not change it with `order` or grid placement (`grid-template-areas`, `grid-row`, `grid-column`, `grid-auto-flow: dense`). Recommended: name with status, map, times, table plan, "Hier bist du", programme, partners.
- **Resting state visible:** in the base style of the CSS, text and images are visible; an animation may lead away from the base style and back, but not replace it. A rule without condition that sets `opacity` below 1, `visibility: hidden`, a `clip-path` cutting everything or a translation out of view on an element with text or image or on one of its ancestors is refused (`scaffold_invalid: bewegung_endzustand`). Write a fade-in as `@keyframes` with `from { opacity: 0 }`, not as `opacity: 0` in the base style.

**Day choice and day marks (event-seite-geruest v5.8, DEV only, only in the template `bereich`).** For a festival whose areas are merged (see "Merge the areas of a festival"), the page of an area has an address of its own per festival day; the template `bereich` serves all of them. These forms take effect once Comvenio has released them; before that Comvenio refuses them.
- **Block `event.tagwahl`:** the slot `{"kind":"event.tagwahl"}` (form like `event.hier`, only `title` with at most 80 characters; there is no slot kind `block`) shows the platform's day choice: "Alle" (first to last day), then every published festival day; a day on which the area is not there is struck through with "nicht da" and has no link. Comvenio builds the links ("Alle" → page of the area, a day → page of the area on that day); the chosen row carries `aria-current="page"`. It is no data anchor and takes no filter, counts as one slot and stands at most once in the template `bereich`. Your CSS may style it; if it hides a link or the chosen row, or is too small or too low in contrast, the page shows the platform's base style. Without it there is no day choice.
- **Day marks:** Comvenio fills them, you place them, anywhere in the template `bereich` (also outside repetitions and in the text of a slot), content as text only:
  - `<span data-cv-tag="wort"></span>`: "am Freitag"; empty without a chosen day.
  - `<span data-cv-tag="titel"></span>` (also `<p>`): "Freitag, 18. Juni"; empty without a day.
  - `<a data-cv-tag-link></a>`: link to the page of the chosen festival day, text "Freitag"; hidden without a day.
  - `<a data-cv-alle-tage></a>`: link to the page "Alle", text "Alle Tage ansehen"; hidden without a day.
- **Example** (template `bereich` with the day choice above the head, path "Freitag / Festzelt", "Geöffnet am Freitag" and "Programm am Freitag"):
   ```json
   {"operation":"preview","event_id":"<festival-id>","phase":"LIVE",
    "html":"<main><h1 data-slot=\"titel\"></h1></main><section data-cv-vorlage=\"bereich\" aria-label=\"Bereich\"><div data-slot=\"b-tage\"></div><header data-slot=\"b-kopf\"><a data-cv-tag-link></a> / <h2 data-field=\"name\"></h2><p data-cv-tag=\"titel\"></p></header><div data-slot=\"b-zeiten-t\"></div><h3>Programm <span data-cv-tag=\"wort\"></span></h3><ul data-slot=\"b-prog\"><li data-repeat><span data-field=\"title\"></span></li></ul></section>",
    "slots":{"titel":{"kind":"heading","config":{"text":"Gründungsfest"}},
             "b-tage":{"kind":"event.tagwahl"},
             "b-kopf":{"kind":"data","config":{"source":"area"}},
             "b-zeiten-t":{"kind":"text","config":{"content":"Geöffnet <span data-cv-tag=\"wort\"></span> <a data-cv-alle-tage></a>"}},
             "b-prog":{"kind":"data","config":{"source":"area_programm"}}}}
   ```
- **Errors:** `event.tagwahl` outside the template `bereich`: `scaffold_invalid: vokabular_kontext`; a day mark outside the template `bereich`, or `data-cv-tag` with a value other than `wort` or `titel`: `scaffold_invalid: vokabular_attribut`; two `event.tagwahl` in one template: `scaffold_invalid: vokabular_anzahl`. The CLI checks only the form of the slot and passes these answers of Comvenio on unchanged. Nothing was written.

**Live status: open, closed, running now, today (event-live-status v1).** DEV only. The fields take effect once Comvenio has released them; before that Comvenio refuses them on save (`scaffold_invalid: data_field_unknown`), and an older web app leaves them empty. Comvenio computes the status **by plan** with its own clock, not with the clock of the device: from the opening hours of the areas (`hours_set`) and from start and end of the program items. The page asks for it again regularly, without reloading. There is a status from the start of the festival days (phase `LIVE`) until 5:00 after the last festival day; a night until 4:59 counts to the day before. Before and after, all new fields are empty and the page shows the times only.
- `areas`, `area`, `festtag_bereiche`: `status_text` (fixed platform text in German: „Jetzt offen bis 1 Uhr“, „Gerade zu, öffnet um 20 Uhr“, „Heute zu, öffnet Samstag um 18 Uhr“ or „Für dieses Fest geschlossen“; full hours without minutes, otherwise e.g. „20:30 Uhr“), `offen_bis` (time, only while open), `oeffnet_um` (time, only when closed now or today), `jetzt_titel` (title of the program item running in this area right now).
- `program`, `area_programm`: `ende` (time, from `end_time`), `laeuft` („läuft gerade“ or empty).
- `festtage`, `festtag`: `heute` („heute“ or empty). The same day is the default of the day tabs in the table plan.

All new fields are empty when there is no status. An area without opening hours has no status; "no hours" does not mean "closed". A program item without an end never counts as „läuft gerade“ (see "Maintain program and contacts"). The area status needs a visible section `bereiche`, `jetzt_titel` and `laeuft` a visible section `programm`. With `data-wenn="offen_bis"` you show something only while the area is open; format times with `data-format="uhrzeit"`. Comvenio sets the texts, the skeleton does not change them. The platform blocks write a small „laut Plan“ below the status. Example of an area list:
   ```html
   <ul data-slot="offen"><li data-repeat><span data-field="name"></span> <b data-wenn="status_text" data-field="status_text"></b><small data-wenn="jetzt_titel"> Jetzt: <span data-field="jetzt_titel"></span></small></li></ul>
   ```
   **Preview with a moment:** `preview` takes `zeitpunkt`, a date and time with offset (such as `2027-06-18T21:30:00+02:00`, or UTC with `Z`). Without an offset the CLI refuses it. The preview computes phase, status span and status for this moment; it decides over a given `phase`. Comvenio binds it to the preview link, and whoever only holds the link cannot change it. The page shows a band „Vorschau für Fr 21:30“, the answer names `zeitpunkt`. Without `zeitpunkt` the preview uses the clock of Comvenio.
   ```bash
   comvenio action call cai.event.35.page_scaffold --input '{"operation":"preview","event_id":"<event-id>","html":"<main><h1 data-slot=\"titel\"></h1></main>","slots":{"titel":{"kind":"heading","config":{"text":"Gründungsfest"}}},"ttl_hours":1,"zeitpunkt":"2027-06-18T21:30:00+02:00"}'
   ```

**Menu card in the area colour, box without a menu (event-seite-geruest v5.2).** DEV only. There is no new form: Comvenio checks nothing new on save, the design stage stays. Everything here takes effect once the web app shows this version. Before that the menu card takes the accent colour of the event, and an area without a menu shows nothing.
- **Menu card place in the template `bereich`:** a slot `event.speisekarte` without `bereich_id` in the template `bereich` shows the menu of the area whose page is open. With `bereich_id` it shows the menu of that area. On the main page and in a view a slot without a menu stays empty as before.
- **Colour `--karte-akzent`:** the variable is an inherited input. If you set it on the slot element or an ancestor, also as `var(--cv-bereich-farbe)`, your value applies. Otherwise, in this order: the area colour `--cv-bereich-farbe` of the menu's area, the event colour `--event-primary`, the club colour `--club-primary`, finally `#7a0019`. In "Alle Karten" every menu card carries the colour of its group, the group "Allgemein" the chain without area colour. If your value is not a valid colour, the rest of the chain applies. Comvenio lays a colour with transparency over the paper (`--karte-papier`) and paints the selected tab opaque in this mixed colour. A menu template reads the effective colour with `var(--karte-akzent)`, also when only the area has a colour.
- **Where the accent acts:** frame, lines and the face of the selected tab. Comvenio chooses black or white for the text on the tab, whichever has more contrast (at least 4.5:1). As a text colour, for example for category headings, the accent applies only from a contrast of 4.5:1 to the paper (4,5:1 in German notation), otherwise `--karte-tinte`. For this Comvenio sets `--karte-akzent-schrift`; Comvenio overwrites a value from the skeleton.
- **Mandatory details** (price, allergens, additives, menu notice): on the menu card in platform look they are always in `--karte-tinte` on `--karte-papier`; accent, area colour and skeleton CSS do not change that. Comvenio measures them after showing, after colouring and on every change of area (colour, covering, clipping). A menu template may style them with `var(--karte-akzent)`. If it fails the check with the effective colour, the page shows the menu card in platform look. If that also fails, for example because skeleton CSS reaches it, the page shows „Die Karte kann gerade nicht angezeigt werden.“ instead of the menu.
- **Box without a menu:** in the template `bereich` (slot without `bereich_id`) and on the area page without template, Comvenio shows a box with the name of the area instead of the missing menu. Only if the area is public, the sections `speisekarten` and `bereiche` are visible to guests and the menu request answered completely; otherwise nothing appears, not even a name. Heading and sentence are fixed German platform texts, the club does not change them: for the category `service` or `info` „Ohne Karte“ and „Für diesen Ort ist derzeit keine Karte abrufbar. Wo er liegt und wann er offen hat, steht auf dieser Seite.“, for `food`, `bar`, `stage` and without category „Noch keine Karte“ and „Für diesen Ort ist derzeit keine Karte abrufbar.“ Below follow „Schon da:“ with up to 6 areas with a menu, from the same event and, for a festival day, also from the festival, and the button „Alle Karten“ to the first view with `event.karten_alle`. In the plan, in "Alle Karten" and at a slot with `bereich_id` there is no box.
- **Motion thresholds** (for `bewegung_endzustand`): refused is every rule without condition with `opacity` below 1 (also 0.99), `visibility: hidden` or `collapse`, a `clip-path: inset(…)` where top plus bottom or left plus right add up to at least 100 % (such as `inset(50%)`), `circle` or `ellipse` with radius 0, and a translation (`transform`, `translate`) by at least 100 % of the own box, 100 `vw` or `vh`, 1000 px or 50 em or rem. Without condition means: at the top level or in `@layer`. Rules in `@media`, `@supports` or `@container` are checked by the page when shown, with the same or stricter thresholds. The own motion of the platform blocks (menu card, "Alle Karten", "Hier bist du", table plan) does not count.

**Designing sections.** In the CSS, `--cv-widget-bg`, `-fg`, `-muted`, `-border`, `-accent`, `-on-accent`, `-radius`, `-shadow`, `-pad`, `-font-heading` and `-font-body` on the slot or above it control the sections `event.*`; `[data-cv-teil="…"]` matches their parts (`kopf`, `titel`, `inhalt`, `liste`, `eintrag`, `meta`, `bild`, `knopf`, `feld`, `leer`, `fehler`, `laden`). `"title":""` hides the heading for the eye only.

**Rules.**
- **Personal data** (names, contacts, greetings, roles) belong in the sections governed by consent (`event.kontakte`, `event.fest-grussworte`, `event.fest-rollen`, `event.gastvereine`), not as fixed text in the skeleton. Only there does a withdrawal take effect at once. Whoever enters them as fixed text anyway is responsible for them and removes them with `set` or `delete`. A preview already shared keeps its copy until it expires: revoke the links concerned with `preview_revoke`, all of them at once without `preview_id` (`delete` revokes all as well).
- **Images** only as an `image` slot with `file_id`: no foreign image addresses, since each one passes the visitors' IP address to a third party. `credit` appears visibly as the caption; name author and licence terms as the rights holder requires (§ 13 UrhG). Comvenio does not check whether a right of use exists.
- **Third parties:** `event.gelaendeplan` (map by Esri) loads in the skeleton only after a visitor's click; the placeholder names provider, purpose and the data passed on. Comvenio loads `event.wetter` (MET Norway) through its own server, without a click and without visitor data going to third parties.
- **Weather:** Weather needs a venue with a coordinate (`cai.event.04.update` with `venue_*`, the coordinate set yourself or with `venue_geocode: true`) or a site plan with a map centre. With `venue_geocode: true` only postcode, city and country go to Nominatim (OpenStreetMap Foundation, UK), never the street; a `422` answer `venue_invalid: <reason>` names the broken rule or field (read-only or unknown fields are refused by the CLI before sending). `venue: null` in the answer of `cai.event.04.update` means the change is saved and only the read afterwards failed (or the call repeated the same idempotency key): read the venue with `cai.event.02.show` instead of writing again.
- **CSS** is checked as on the homepage: no fetches from third parties (`url(…)` of foreign addresses → `custom_css_rejected: pattern`), no `@import`. `@keyframes` are allowed at the top level, name from `a-z`, `0-9` and hyphen (2 to 41 characters, else `keyframes_name`); every animation ends after at most 5 seconds, no `infinite` (else `motion_duration`). Longer and endless motion belongs in `motion_css`. The caption can be styled but should stay visible: do not hide it by clipping a parent element.

**Errors.** `scaffold_invalid: <rule>` and `custom_css_rejected: <reason>` name the rule broken (`html`, `format`, `slot_name`, `slot_kind`, `slot_config`, `slot_style`, `link_scheme`, `image_source`, `R1`, `R2`, `R3`, `R5`; `R4` and `R6` are warnings in `warnings` only; `syntax`, `at_rule`, `pattern`, `z_index`). Also `svg_href` and `svg_url` (an SVG reference that is no `#id` or could load from outside), `font` (unknown font), `kopf_<rule>` for the header (for example `kopf_verein_missing`, `kopf_nav_missing`, `kopf_format`, `kopf_r1`) and for `motion_css` `animation_name_unknown`, `keyframes_property`, `motion_count`, `motion_flash` (an animation repeated more than three times or `infinite` whose steps change `opacity`, `color`, `background-color`, `fill` or `filter` needs at least 1 s per cycle), `motion_css_declaration`, `motion_header` and `keyframes_duplicate`. `scaffold_too_large`: HTML over 64 KiB, CSS over 32 KiB, slots over 64 KiB, header over 16 KiB or `motion_css` over 8 KiB. `scaffold_writes_disabled` and `design_check_unavailable`: nothing was written; designing is locked or the check could not be reached, send again later. Per phase: `scaffold_invalid: phase_mode` (phase skeleton without `mode` scaffold), `scaffold_phases_disabled` (phase skeletons are not released yet, nothing written), `phase_scaffolds_exist` (delete the phases first), `scaffold_phases_unknown` (the service does not know phases yet, nothing deleted). If the check of a phase skeleton fails when the page is switched on, the phase follows the reason (`scaffold_invalid: font; phase: LIVE`) and the page stays with the studio.

Errors of views, dialogs and limits per part:
- `scaffold_too_large: slots_haupt` (more than 60 slots in the main skeleton), `slots_ansicht` (more than 20 in a view), `slots_dialog` (more than 10 in a dialog), `slots_vorlage` (more than 20 in a template), `slots_summe` (more than 200 without the header), `slots_kopf` (more than 20 in the header). Move content or merge several slots into one text slot.
- `scaffold_neuere_formen`: the skeleton holds forms of a newer version than this CLI knows. Nothing was changed; update the CLI and send again.
- `scaffold_invalid: vokabular_<rule>`: `vokabular_attribut` (unknown `data-cv-*`), `vokabular_element` (on the wrong element, for example `data-cv-ansicht` not on `section` or `data-cv-gross` not on the image of an image slot), `vokabular_name` (invalid name), `vokabular_wert` (invalid value, for example an unknown template or a value on `data-cv-zurueck`), `vokabular_datenanker` (inside a data anchor), `vokabular_kombination` (together with `href`, `id`, `data-slot`, a second `data-cv-*` or a link around a large image), `vokabular_kontext` (in the wrong place: view or dialog not at the top level, `data-cv-zurueck` outside a view, a link in a dialog or slot, in the header outside the nav slot), `vokabular_dialog_inhalt` (dialog with a form element, a link or data anchor slot or an `event.*` section), `vokabular_doppelt` (name twice or template more than once), `vokabular_anzahl` (more than 40 views or 20 dialogs), `vokabular_ziel` (the link's view or dialog is missing), `vokabular_veraendert` (cleaning would have changed an attribute, mostly through invalid nesting such as `section` inside `p`).
- `scaffold_invalid: data_ohne_feld`: data anchor of the source `event` without `data-field` in a skeleton with `data-cv-*`.

Errors of festival day, table plan and motion (event-seite-geruest v5):
- `scaffold_invalid: data_source_context`: `festtag` or `festtag_bereiche` outside the template `festtag`, `news_artikel` outside the template `artikel`.
- `scaffold_invalid: data_filter_forbidden`: a filter the template binds itself (`area_id` in the template `bereich`, `day_event_id` in the template `festtag`).
- `scaffold_invalid: data_preis_unvollstaendig`: `karte_ab`, `karte_ab_angebot` and `karte_ab_pfand` do not stand together in one element with `data-wenn="karte_ab"` (homepage-datenanker v1.5 § 5.2).
- `scaffold_invalid: tischplan_bereich`: a table plan outside the template `bereich` names no public area of the festival or its days in `area_id`.
- `scaffold_invalid: bewegung_endzustand`: a CSS rule hides text or an image in the resting state.
- `scaffold_invalid: slot_kind` for `event.hier`, `event.tischplan` or `event.karten_alle`, `vokabular_wert` for the template `festtag`, `data_source_unknown` for `festtag` or `festtag_bereiche`: the forms of v5 are not released in this environment yet. Nothing was written.

Errors with files, assets, menu card and design theme:
- `scaffold_invalid: <grund>; wo: <ort>`: a file of the skeleton was refused; `wo` names the place (`assets.<name>`, `slots.<name>`, `html.img`, `fonts.heading`, with `kopf.` in the header, `thema`). Reasons: `datei_fremd` (unknown, deleted or not from this club's storage), `datei_nicht_fertig` (upload not finished), `datei_privat` (not public), `datei_ordner` (no read right on the folder), `datei_typ` (wrong file type, such as no image), `datei_zu_gross`, `video_format`, `video_dauer`, `untertitel_format`, `inhalt_format` (theme or template is no JSON object).
- `scaffold_invalid: img_src` (fixed image address in a newly written skeleton), `asset_unbekannt` (name in `data-datei` missing from `assets`), `asset_form` (invalid assets), `v4_stufe` (form not released yet).
- `scaffold_invalid: thema_form`, `thema_farbe`, `thema_schrift` and `custom_css_rejected: <grund>`: the design theme has an invalid form, colour, font or CSS.
- `scaffold_invalid: kartenvorlage_<grund>`: `format` (no valid template), `pflicht_fehlt`, `pflicht_doppelt`, `pflicht_ort` (mandatory field in the wrong place, with child elements or in a slot), `pflicht_verborgen` (`hidden`, `aria-hidden` or `inert`), `liste` (list or pattern missing or twice), `marker` (unknown marker), `vokabular` (no `data-cv-*` in the card), `datenanker`, `slot_art` (only `heading`, `text`, `image`), `slots` (more than 20).
- `kartenvorlage_invalid: <grund>`: the menu template file was refused, with the reasons of the club storage or `format` (no JSON object) and `size` (over 64 KiB).
- `file_check_unavailable` or `design_check_unavailable`: the file check could not be reached; nothing was written, send again later. `menu_template_version_conflict`: the template was taken over at the same moment; check with `menu_template_show`. `menu_template_not_found`: the event has no menu template. `stufe_aus`: the menu template is not released yet.

### Set up, staff and document areas

1. Create an area: `comvenio action call cai.event.09.area_list_add_show_update_delete_bulk_copy --input '{"operation":"add","event_id":"<event-id>","area":{"name":"Bühne","description":"Programm und Technik","color":"#5b5bd6","is_public":true,"area_category":"stage"}}'`, or several in one call (critical) with `operation=bulk` and `areas`. Area fields are `name`, `description`, `color`, `is_public`, `public_description` and `area_category`; whether an area is the default area is decided automatically for the event and cannot be set through the action. For the public festival page there are also `kurztext` (at most 80 characters), `symbol` (one of `zelt`, `glas`, `bar`, `wurst`, `besteck`, `watte`, `dosen`, `wc`, `info`) and `sort_order` (0 to 10000, order of the public list).
   **Identifying colour** (`color`, area-color-palette v1, DEV only): a value of the fixed, contrast-checked palette – `#d0312d` rot, `#c4600a` orange, `#9a7b00` senf, `#6b8e23` oliv, `#2e8b47` gruen, `#00807a` petrol, `#1288a8` tuerkis, `#2f6fb3` blau, `#5b5bd6` indigo, `#9b4fc0` violett, `#c2387a` magenta, `#9c6b3c` braun, `#6b7280` grau – in upper or lower case (Comvenio stores it in lower case), or `null` for no colour. This holds for `add`, `update` and `bulk`; the action refuses any other value before sending and names the allowed values, for `bulk` the whole call. If Comvenio itself refuses, the reason is `farbe_nicht_in_palette` and nothing was saved. **Existing colours:** an earlier colour outside the palette stays unchanged as long as you do not change it – `update` without `color` sends no colour field (for instance when renaming).
   Opening hours per day, only through the time windows of the area: `--input '{"operation":"hours_set","area_id":"<area-id>","hours":[{"opens_at":"2027-06-18T20:00:00+02:00","closes_at":"2027-06-19T01:00:00+02:00","note":"Letzte Runde 00:30"}]}'` replaces all windows of the area (always the whole list, at most 21; an empty list removes them; publicly visible). The day follows from the start (Europe/Berlin); an end at exactly 00:00 counts to the day before. Read with `operation=hours_show` and `area_id`. The area must belong to an event of the selected club. A festival tent thus stays one area with several days instead of one area of the same name per festival day. `add`, `update` and `bulk` no longer take `opens_at` and `closes_at` directly on the area; the action refuses them with a pointer to `hours_set`. `show` and `list` still show these old fields; what counts are the windows of `hours_show`.
   If Comvenio refuses the time windows, the answer names a fixed reason (fest-planungswarnungen v1, DEV only): `hours_invalid: ende_vor_beginn` (end not after the start; the action checks this before sending), `hours_invalid: zu_lang` (more than 24 hours), `hours_invalid: tag_passt_nicht` (`day` is not the calendar date of the start) or `hours_invalid: ueberschneidung` (overlap); a reason this CLI does not know appears as `hours_invalid`. Nothing is changed then. If a stored window lies outside the festival, it carries `warnings` with `ausserhalb_fest` in `hours_set` and `hours_show` („Die Zeit liegt außerhalb des Fests.“, the time lies outside the festival); it is stored anyway (see “Planning warnings” below).
   **Festival days of a merged festival (festival-areas v1, DEV only).** Once a festival has merged its areas (`cai.event.44.area_merge`), every area exists once at the festival; what differs per festival day sits in the area's day row. Read: `"operation":"days_show","area_id":"<area-id>"` shows per festival day `is_active`, `public_text`, `version` and `counts` (windows, programme items, tasks, shifts, own cards; `null` means not countable right now). Set: `"operation":"day_set","area_id":"…","day_event_id":"<day-id>","is_active":true,"public_text":null,"version":<version>` (publicly visible; all four fields are required: `public_text: null` means "the area's text", `version: null` a day without a row, otherwise send the version from `days_show`). The answer is the stored row; if it does not match what was sent or the `version` did not rise, the CLI reports `SAVED_RESPONSE_UNREADABLE`. Comvenio refuses to set a day with entries inactive (`area_day_tag_hat_eintraege` with the counts); remove or move the entries one by one first. Windows of a single day: `"operation":"hours_day_set","area_id":"…","day_event_id":"…","windows":[{"opens_at":"…","closes_at":"…"}],"version":<version>` replaces only the windows of that day (at most 21 per area across all days); `hours_set` with the whole list is refused at a merged festival with `area_day_tagesroute_verwenden`. A new area is created at the festival, not at a festival day (`add`, `bulk`, `copy` at a festival day: `area_day_bereich_gehoert_zum_fest` with the id of the festival). Lead (`cai.event.11 add` with `lead.day_event_id`) and team (`cai.event.10 add` with `day_event_id`) apply on one day or, without it or with `null`, on all days; `cai.event.10 remove` with `day_event_id` ends only that day, and `clear` at a merged festival needs `day_event_id` or explicitly `"alle_tage":true`.
   Image of the area (for the area page of the festival page): first upload it as an image (JPEG, PNG, WEBP or AVIF) **publicly** to the club storage (`cai.data.06.upload`, see [Files](dateien.md)), then set it on the existing area: `--input '{"operation":"update","area_id":"<area-id>","changes":{"image_file_id":"<file-id>","image_alt":"Das Festzelt am Abend","image_credit":"Foto: Musikverein"}}'`. `image_alt` is the alternative text (at most 200 characters), `image_credit` the image credit (at most 120 characters); blank counts as not set. `null` removes the image, the alternative text or the credit one by one. Comvenio checks the image when it is set: a file of your own club, public, completely uploaded and in a folder you may read; otherwise nothing is stored (`area_image_invalid`). `add` and `bulk` do not take the image. `show` and `list` show `image_file_id`, `image_alt` and `image_credit`; publicly they appear only while the file meets these conditions. Images of areas take effect once Comvenio has released them (stage 3 of event-seite-geruest v4); before that Comvenio refuses them with `area_image_invalid: v4_stufe`.
   Image kind (v1.5 § 3.4, DEV only): `"image_kind":"zeichnung"` or `"foto"` in the `changes` of `update` (without a value `foto` applies); whether an image appears round or free-standing is up to the event CSS. `image_kind` belongs to the image fields: when the image is missing publicly, the kind is missing too. The category `fun` ("Spiel und Spaß", e.g. swing boat or shooting gallery) joins `stage`, `bar`, `food`, `info` and `service`; the festival page shows a fixed text per category. `image_kind` counts as saved only after the area is read back.
2. Change an area: `operation=update` with `area_id` and `changes`. Delete an area (critical): `operation=delete` with `area_id`, then `comvenio action confirm …`.
3. Assign members: `comvenio action call cai.event.10.assignment_list_add_remove_clear --input '{"operation":"add","area_id":"<area-id>","event_id":"<event-id>","member_id":"<member-id>"}'`; remove (critical) with `operation=remove` and `member_id`, clear (critical) with `operation=clear`.
4. Create an area lead: `comvenio action call cai.event.11.lead_list_add_update_delete --input '{"operation":"add","area_id":"<area-id>","lead":{"member_id":"<member-id>","title":"Bereichsleitung","is_default":true}}'`. `title` is the label of the lead, `is_default` marks the lead mainly in charge; the action adds the club and the area itself. `role` is the former name of `title` and is still accepted, but not together with `title`. Change with `operation=update`, `lead_id` and `changes` (`title`, `is_default`); the member of a lead cannot be changed, delete the lead (critical) and create it again instead.
5. Add a note: `comvenio action call cai.event.12.area_note_list_add_update_delete --input '{"operation":"add","area_id":"<area-id>","note":{"content":"Stromanschluss geprüft"}}'`. Area notes are always internal; there is no `is_public`. Change with `operation=update`, `note_id` and `changes` with the whole new `content`. Listing notes needs `limit` and `offset`: `--input '{"operation":"list","area_id":"<area-id>","limit":20,"offset":0}'`.

### Maintain program and contacts

1. Create a program item: `comvenio action call cai.event.13.program_list_add_update_delete_reorder --input '{"operation":"add","event_id":"<event-id>","item":{"area_id":"<area-id>","title":"Eröffnung","description":"Begrüßung durch den Vorstand","start_time":"2026-08-15T18:00:00+02:00","end_time":"2026-08-15T18:15:00+02:00","time_label":"Sa 18:00","icon":"Music","image_file_id":"<file-id>","sort_order":10}}'`.
2. Change the order (critical): `--input '{"operation":"reorder","event_id":"<event-id>","item_ids":["<program-item-1>","<program-item-2>"]}'` — `item_ids` holds the new order, then `comvenio action confirm …`.
3. Create a contact: `comvenio action call cai.event.14.contact_list_add_update_delete --input '{"operation":"add","event_id":"<event-id>","contact":{"area_id":"<area-id>","name":"Max Mustermann","role":"Technik","email":"max@example.org","phone":"+49...","visibility":"members"}}'`.

Program fields besides title, description and times: `time_label` (displayed time instead of `start_time`, e.g. "Sa ab 18 Uhr"), `icon` (a Lucide icon such as `Music`), `image_file_id` (header image) and `flyer_file_id` (flyer as image or PDF), both files of the club, and the reference `reference_type` (the web app uses `tournament`), `reference_id`, `reference_label` and `reference_url`. `update` can also change `area_id`; the area must belong to the event or its festival.
Place text of a programme item without an area of its own (v1.5 § 2.1, DEV only): `"place_text":"Eingang Giselaweg"` (at most 80 characters, no line break) applies only to an item at the event's default area; with another area Comvenio refuses (`program_place_with_area`). If an `update` moves to another area without `place_text`, Comvenio removes the place text; `"area_id":null` is not allowed. This text is public. No private address and no names of persons without their consent. The answer carries this sentence in `place_text_notice`; the place text counts as saved only when the answer shows it (otherwise `field_not_saved`). It appears publicly only while the programme section is visible.

**End for the live status (event-live-status v1).** An item with `start_time` but without `end_time` never counts as „läuft gerade“ on the festival page; an item with `time_label` only never has a status. The answer of `add`, `update` and `list` carries `ende_fehlt: true` for such an item. At `add` and `update` it adds `hint`: „Ohne Ende zeigt die Festseite nicht, dass dieser Punkt gerade läuft.“ (fixed German sentence: without an end the festival page does not show that this item is running). Fix: `update` with `"changes":{"end_time":"…"}`. If the service answers without `ende_fehlt` (a state before event-live-status v1), the CLI gives no hint.

**Kind of a programme item (event-live-status v2).** `"art"` in the item (`add`, `update`) says what is going on and shows it in the 3D plan of the festival page: `musik` (band, brass band, DJ: notes and a light cone at the place of the item, the band on the stage in the table plan), `festzug` (figures walk the parade way of the surroundings by progress), `einzug` (entry into the tent: figures walk the entry way on the festival ground), `gottesdienst` (a resting sign at the place, no figures; text in the legend), `verlosung` (no effect in the plan, text only). Without a value (`null`) the item has no effect in the plan; at `update`, `"art":null` deletes the kind. The kind is never guessed from the title or the icon. Any other value is refused before the call (the service would answer `program_art_unknown`). `list` shows the kind of every item, also an unknown stored value as it is. **The kind only acts on items with a start and an end:** an item with `start_time` but without `end_time` carries `ende_fehlt` (see above) and never counts as "running now". Example: `"item":{"area_id":"<area-id>","title":"Parade","start_time":"2027-06-20T09:00:00+02:00","end_time":"2027-06-20T10:30:00+02:00","art":"festzug"}`. An older service does not know `art` yet and refuses the field.

**Planning warnings (fest-planungswarnungen v1, DEV only).** Programme items, opening hours and shifts outside the festival are stored, but carry a warning in the answer. The answer of `cai.event.13` (`list`, `add`, `update`, per item next to `hint`) and of `cai.event.09` (`hours_show`, `hours_set`, per time window) then has a field `warnings`: a list of `code` and `text`. The texts are fixed German sentences:

| `code` | `text` | Meaning |
|---|---|---|
| `ausserhalb_fest` | Die Zeit liegt außerhalb des Fests. | The time lies outside the festival. |
| `ausserhalb_festtag` | Der Programmpunkt liegt außerhalb seines Festtags. | The item lies outside its festival day. |
| `ausserhalb_oeffnungszeit` | Der Programmpunkt liegt außerhalb der Öffnungszeiten seines Bereichs. | The item lies outside the opening hours of its area. |
| `doppelt_eingeteilt` | Diese Person ist zur selben Zeit schon in einer anderen Schicht eingeteilt. | This person is already assigned to another shift at the same time. |
| `pruefung_unvollstaendig` | Ob die Schicht im Zeitraum des Fests liegt, ließ sich gerade nicht prüfen. | Whether the shift lies within the festival could not be checked just now. |
| `aufbau_nach_beginn` | Der Aufbau liegt nicht vor dem Beginn des Fests. | Setup does not lie before the start of the festival. |
| `abbau_vor_ende` | Der Abbau liegt nicht nach dem Ende des Fests. | Teardown does not lie after the end of the festival. |
| `zu_weit_vom_fest` | Die Zeit liegt mehr als 14 Tage vom Fest entfernt. | More than 14 days away from the festival (setup or teardown). |
| `unbekannt` | Unbekannter Hinweis des Dienstes. | A warning this CLI does not know. |

An empty list means: checked, nothing found. A missing field means: not checked (no planning right, or a state of Comvenio before this one). `unbekannt` stands for a warning this CLI does not know yet; update the CLI. The CLI computes no warning itself. Remedy: change the times or the area with `update` or `hours_set`, or leave the warning on purpose. The warnings at shifts are described under [Tasks](aufgaben.md).

### Moments (guest feed) of the event page

Moments are the guest feed of an event: visitors and the club post text and images that appear on the public event page. Every operation of `cai.event.36.feed_list_post_moderation_approve_reject` names the event; it must belong to the selected club.

1. Read the public moments (only for a published public event): `comvenio action call cai.event.36.feed_list_post_moderation_approve_reject --input '{"operation":"list","event_id":"<event-id>","limit":50}'`.
2. Post as the club (critical, public): `--input '{"operation":"post","event_id":"<event-id>","post":{"body":"Der Festzug ist gestartet!"}}'`, then `comvenio action confirm …`. The post carries the club's byline (`as_club`, default `true`); without a right in the club the service drops the byline silently. Text at most 500 characters. The service checks text and image before the post goes public; if the club requires approval, a post without organiser rights waits (`awaiting_approval`).
3. Image for a post: `image_file_id` only takes an image from the guest-feed upload of exactly this event, uploaded at most 60 minutes before the post. Any other file of the club is refused by the service ("Das Bild gehört nicht zu diesem Feed"). Upload (DEV only, JPEG, PNG, WebP or GIF up to 10 MB): `comvenio action call cai.event.37.feed_image_upload --file ./festzelt.jpg --input '{"event_id":"<event-id>"}'`. A background job asks for an upload ticket as the signed-in person (only for a published public event) and reports the file ID that then goes into `post.image_file_id`. The image is then stored publicly in the guest feed's storage; it shows only with the post. No photos in which persons can be recognised without their consent.
4. Moderation list (right `manage_events`): `--input '{"operation":"moderation","event_id":"<event-id>"}'` — with `"include_published":false` only waiting, rejected, reported and hidden posts. Each post shows: the check (`pruefung`: `unauffaellig`, `auffaellig` or `nicht_geprueft`), why it waits (`vorlage_grund`), the place the guest chose (`ort_area_id`; `ort_herkunft`: `qr`, `angabe` or `standort`), whether it wants to go on the canvas (`leinwand_wunsch`) and whether it runs there (`leinwand`), the statement on persons (`personen`: `keine` or `einverstanden`), whether a report is open (`meldung_offen`) or the post is hidden for now (`vorlaeufig_verborgen`), the stand `freigabe_stand` and the reports (`meldungen`: id, reason, text of the report, whether a pictured person or a parent reports (`betroffen`), `sperrt`, decision and its reason). A word this CLI does not know yet is shown unchanged. The guest's e-mail address and the name or contact of the reporting person **never** appear. An image address (`image_url`, `thumb_url`) is given only for a **released** post: `pruefung` is exactly `"unauffaellig"`, `meldung_offen` and `vorlaeufig_verborgen` are exactly `false`, every report is decided with `bleibt` and `hidden_by_admin` is `false`. Otherwise both are `null`, and `bild_hinweis` says why (the first sentence that applies): "Bild gemeldet, im Planer ansehen" (report open or without a decision), "Bild auffällig, im Planer ansehen" (flagged), "Bild nicht geprüft, im Planer ansehen" (not checked), "Bild ohne Prüfergebnis, im Planer ansehen" (check still running or an older post) or "Bild zurückgehalten, im Planer ansehen" (held back). So only images explicitly checked as unsuspicious and without an open report go to AI tools; the planner shows flagged images blurred until clicked. The CLI recognises an image by the service's field `hat_bild` (also without a resolvable address). Answers of `approve`, `reject` and `leinwand` never carry an image address ("Bild im Planer ansehen"), not even when the same call is repeated. `vorlage_grund` is shown unchanged, also new values such as `notbremse`, `notbremse_unbekannt` or `wartet_auf_team`. The public lists (`list`, `cai.event.38` `moments`) and the answer to `post` stay as they are: they show only what is public anyway, or what the service returns to the sender.
5. Approve (critical, public): `--input '{"operation":"approve","event_id":"<event-id>","post_id":"<post-id>"}'`, then `comvenio action confirm …`. Without `leinwand` the guest's wish applies if place and statement on persons are there; `"leinwand":false` means "page only", `"leinwand":true` "page and canvas". The preview names what the person must know before releasing: wish, place in words, statement on persons, result of the check, open reports and the hint "Passt die Angabe zu Personen? Minderjährige mit Alkohol nicht freigeben." (does the statement on persons fit? Do not approve minors with alcohol); text and name of the moment are in the effects. The confirmation sends exactly the stand (`freigabe_stand`) the preview read: if the post changed in between, the service answers `neu_pruefen`, the CLI passes that on and does not try again; read `moderation` again and approve again. Other refusals of the service: `leinwand_nicht_erlaubt` (wish, place or statement on persons missing; use `leinwand:false` for the page only) and `meldung_offen` (decide on the report first, step 7). If the post has an image that is not released (see step 4), or the image lacks the statement on persons (`keine` or `einverstanden`), `approve` and `leinwand` with `true` stop before preview and write (`bild_im_planer_pruefen`): such images are released only in the planner, after a person has looked at them; the confirmation reads the post again and stops as well when a report has come in meanwhile. Text moments are not affected. Hide: `operation=reject` with the same fields, without a confirmation; a hidden text moment can be approved again, a hidden image only in the planner. If the post does not belong to the named event, nothing changes (`feed_post_unknown`).
6. Edit a post (critical, public, right `manage_events`): `--input '{"operation":"edit","event_id":"<event-id>","post_id":"<post-id>","changes":{"body":"Treffpunkt an der Bar."}}'`, then `comvenio action confirm …`. `changes` takes `body` (at most 500 characters) and `title` (at most 200 characters, `""` clears it; the moments of the event page show only the text); what is missing stays. Only the author can edit a post, and only while it is not hidden (`feed_post_not_editable`); hide someone else's post (`reject`) and write it anew (`post`). The new text is checked again: if the check flags it, the post is hidden; without organiser rights or when the check cannot be reached, it waits for approval again. The answer names the state afterwards (`moderation_status`; `null` if it could not be read, then look it up with `moderation`). If the post does not belong to the named event, nothing changes (`feed_post_unknown`).
7. Decide on a report (critical, public, right `manage_events`): every report takes the post off page and canvas at once. `--input '{"operation":"report_decide","event_id":"<event-id>","report_id":"<report-id>","entscheidung":"bleibt","begruendung":"The report does not apply."}'`, then `comvenio action confirm …`; `entscheidung` is `bleibt` (visible again) or `entfernt` (hidden). The `begruendung` (1 to 1000 characters) is mandatory and goes into the message to the reporters; every decision triggers messages to reporters and sender, so it exists only with a confirmation. With `weitere_report_ids` (at most 50) you decide on further reports of the **same** post at once. If a pictured person or a parent reports, only `entfernt` is possible (`nur_entfernen`: "Eine betroffene Person hat gemeldet; nur ‚entfernt‘ ist möglich."); if a report is already decided, the service answers `bereits_entschieden`. `bleibt` on a post with an image exists only in the planner (`bild_im_planer_pruefen`); `entfernt` works here too. If the report is not in the moderation list of this event, nothing changes (`feed_report_unknown`).
8. Canvas: `--input '{"operation":"leinwand","event_id":"<event-id>","post_id":"<post-id>","leinwand":false}'` takes a moment off the canvas at once (the safe direction, no confirmation); `"leinwand":true` puts it there only after a confirmation, with the same preview as the approval and the stand of the preview. Without the guest's wish, place or statement on persons the service refuses (`leinwand_nicht_erlaubt`), likewise with an open report (`meldung_offen`).
9. Emergency brake "Mitmachen pausieren" (pause participation; DEV only, right `manage_events`): `comvenio action call cai.event.43.live_pause --input '{"operation":"get","event_id":"<festival-id>"}'` says whether sharing is paused (`pausiert`); for a festival day the festival's value applies (`fest_id`). `--input '{"operation":"set","event_id":"<festival-id>","pausiert":true}'` pulls the brake at once, without a confirmation: new posts and upload tickets of the whole festival are refused (`mitmachen_pausiert`), the canvas stays empty, approved moments stay on the page, moderation goes on. `"pausiert":false` lets it go only after a confirmation ("Teilen wird wieder möglich; die Leinwand zeigt wieder freigegebene Momente."). The brake applies to the whole festival: with the id of a festival day the service answers `live_pause_requires_festival`; use the festival's id then (the day's `parent_event_id`, `cai.event.02.show`).
10. Check what a guest sees (DEV only): `comvenio action call cai.event.38.public_anchor_sources --input '{"operation":"moments","event_id":"<event-id>","nur_bilder":true}'` reads the public answer of the moments. `unexpected_fields` names every field other than `id`, `body`, `image_path`, `published_at` and `club_name`; before an approval the list must be empty (no name, no profile picture).

### Check the public anchors of the festival page (DEV only)

`cai.event.38.public_anchor_sources` reads the public sources the festival page reads without sign-in, and so shows exactly what a guest sees. Every operation names an event of the selected club; the answer carries `quelle` and `items` (list) or `item` (single).

| Operation | Source | Input fields |
|---|---|---|
| `areas` | public areas | `kategorie` (list of `stage`, `bar`, `food`, `info`, `service`, `fun`); each area also with `image_kind` |
| `area`, `area_hours` | one area, its opening hours | `area_id` |
| `program` | programme items (without the responsible member), with `place_text` | `area_id`, `day_event_id` |
| `sponsor_links` | sponsor links with `is_sponsored` and `unpaid_support_confirmed` | `area_id` |
| `festival_days` | festival days with `day_title`, `day_color` and image (only with the programme visible) | — |
| `festival` | festival profile with chronicle | — |
| `news`, `news_article` | news of the event | `limit` (1–50), `angepinnt_nur`; `news_id` |
| `moments` | moments | `limit` (1–24), `nur_bilder`, `day_event_id` |
| `menus` | public menus of the event | — |
| `live` | live status now (areas, programme items, festival days) | — |

- **`program` shows the same set as the festival page's programme:** If the festival has published festival days, the action reads their programmes in day order, each sorted by start and then by order; items on the festival itself are not part of it then. Without festival days the event's own programme applies. Items without a time and without a time label (`time_label`) are not shown by the page, nor by the action. `day_event_id` narrows to one published festival day of the festival; any other id gives an empty list. Every item names the festival day it belongs to in `event_id`.
- **`moments` without `day_event_id`** shows, like the festival page, only the moments of the named event itself; read the moments of a festival day with its id in `day_event_id`.
- **`live`** reads the live status the festival page shows, at the current time: `jetzt`, `phase`, `gueltig_bis`, `heute_day_event_id`, `festkalendertag`, per area `status` (`offen`, `zu`, `heute_zu`, `vorbei`), `offen_bis`, `oeffnet_um`, `jetzt_titel` and the windows of the day (`heute_fenster`, `heute_von`, `heute_bis`), per programme item `status` (`laeuft`, `kommt`, `vorbei`) and per festival day `status` (`heute`, `kommt`, `vorbei`) with `jetzt_titel` and `jetzt_ort`. The page forms the data anchor fields from it: `status_text` from `status` with `offen_bis` or `oeffnet_um` ("Jetzt offen bis …", "Gerade zu, öffnet …"), `laeuft` from a programme item's status `laeuft`, `heute` from a festival day's status `heute`. The public query takes no other moment; check a moment only through a preview of the event page with `zeitpunkt` in the browser.

### Read the festival overview (DEV only)

`cai.event.41.festival_overview` reads the overview of a festival as the festival square in the planner shows it (festival-overview v1, DEV only): `comvenio action call cai.event.41.festival_overview --input '{"operation":"festival_overview","event_id":"<festival-id>"}'`. The id is the festival's (the root with a festival profile), not a festival day's; the festival must belong to the selected club, and you need `manage_events` as a club role (club-wide or in the festival's department). Without the right, for an unknown festival or a festival of another club Comvenio answers the same: not found. A festival day gets `festival_overview_not_root`, an event without festival profile `festival_overview_not_festival`.

**With a day (festival-overview v1.1, DEV only).** `--input '{"operation":"festival_overview","event_id":"<festival-id>","tag":"<day-id>"}'` reads the state of one festival day: shifts, maps and places for that day only; guest clubs, checklist, deadlines and registration deadline still apply to the whole festival (`festweit`). The answer also carries `tag`, `festweit`, `tage` (the festival's days), `schichten_bezug` and `orte` (per place `punkte`, `schichten`, `karte`, `leitung`); `null` stays `null` (never 0), `unvollstaendig` may also name the member data or `umstellung`. Without `tag` the answer is the whole festival as before. Without `operation` the action refuses: since v1.1 it has two sub-operations. An invalid or foreign day gives `festival_overview_tag_invalid` or `festival_overview_tag_not_in_festival`.

**Reading the contacts on duty.** `--input '{"operation":"einsatz_kontakte","event_id":"<festival-id>","tag":"<day-id>"}'` (`tag` optional, otherwise today's day) reads whom a helper can call on duty: `ansprechpartner` (name, functions, source, `telefon`, `notfall`), `meine_schichten` with the following shift and `telefon_bis`. An active member of the club suffices (`view_events`, no planner right). A telephone number appears only if the person released it for the members of their club and the reader has an own confirmed shift of this festival that has not ended, and only until `telefon_bis`; otherwise `telefon: null`. The output is not stored or passed on: numbers belong in no file and no report.

**Naming on duty and service number.** Per festival role type (`cai.event.42.festival_role_types`, also the templates) `"im_einsatz_nennen":true` in `set` makes persons of that type appear as contacts on duty (name visible to helpers and members; telephone number only with the person's release); it grants no right, changes nothing on the festival page and stays unchanged when left out. A contact without a member can be marked as a service or organisation number (such as the control centre of a medical service): `comvenio action call cai.event.14.contact_list_add_update_delete --input '{"operation":"dienstnummer","contact_id":"<contact-id>","dienstnummer":true,"dienstnummer_bestaetigt":true}'`. Only someone who confirms it explicitly (`dienstnummer_bestaetigt: true`, only after the sentence "This is a service or organisation number, not a private number") sets the flag, through the preview and `action confirm`; without it `contact_dienstnummer_confirmation_missing`, on a contact with a member `contact_dienstnummer_member`. `dienstnummer:false` takes it back. Both writes read back after saving: if the answer does not show the value sent (for instance with an older service) it counts as not saved and the CLI says so, never "saved".

The answer comes unchanged as Comvenio computes it; the action computes nothing itself:

- `stand` (moment of the calculation), `fenster_bis` (last day of "this week", today + 7 days, Europe/Berlin), `anmeldeschluss` (date or `null`).
- `unvollstaendig`: the services without a complete answer, each by its name (the task service for shifts and checklist, the menu service for cards); empty means complete. If a service is named there, its figures are missing (`null`), and so are its points and deadlines – that means "state not available", never "done" or 0.
- `zustaende_bekannt`: `true`, `false` (the task service knows no confirmation yet; "confirmed" then only means "assigned") or `null` (task service without answer).
- `kennzahlen`: `gastvereine` (`eingeladen`, `zugesagt`, `abgesagt`, `antwort_fehlt`, `mit_problem`), `schichten` (`plaetze_soll`, `plaetze_bestaetigt`, `plaetze_offen`, `eingeladen`, `angefragt` – `null` without `manage_tasks`) and `karten` (`bereiche_mit_karte`, `bereiche_brauchen_karte`); `schichten` or `karten` are `null` when their service is missing. `null` stays `null`.
- `punkte` ("this week", in the service's order): per point `regel`, `anzahl`, `faellig_am` (date or `null`), `bezug` (ids only: `guest_club_ids`, `area_ids`, `task_ids`) and `raum` (`gaeste`, `leute`, `gelaende`, `gestalten`). The rules:
  - `gastverein_antwort_ueberfaellig`: guest club without answer, response deadline passed (problem).
  - `gastverein_antwort_bald`: guest club without answer, deadline in this window.
  - `gastverein_essen_fehlt`: accepted guest club without meal report, order deadline passed or in this window (passed: problem).
  - `schicht_luecke`: future shift with missing places, without window.
  - `schicht_anfrage_offen`: open request at a future shift (only with `manage_tasks`).
  - `karte_fehlt`: area of kind `bar` or `food` without a card with an active item.
  - `checkliste_faellig`: open checklist task of the festival, due before the end of the window.
  - `checkliste_abgleich_offen`: the checklist's reconciliation is still pending.
  A rule this description does not know yet comes unchanged as well.
- `fristen`: at most five next deadlines with open units (`art` `gastverein_antwort`, `essen` or `checkliste`, `datum`, `offen`), also after the window.

If a field is missing in the answer (for instance `unvollstaendig` or `zustaende_bekannt`) or the read fails, the action reports an error and never an empty state.

### Setup state of a festival (DEV only)

`cai.event.48.festival_setup` reads the setup state of a festival as the setup list in the planner shows it (festival-setup v2, DEV only): `comvenio action call cai.event.48.festival_setup --input '{"operation":"festival_setup","event_id":"<festival-id>"}'`. The id is the festival's (the root with a festival profile); the festival must belong to the selected club, and you need `manage_events` as a club role. Without the right, for an unknown festival or a festival of another club Comvenio answers the same: `festival_setup_nicht_gefunden`. A festival day gets `festival_setup_keine_festwurzel`, an event without festival profile `festival_setup_kein_fest`.

The answer comes unchanged as Comvenio computes it; the action computes nothing itself:

- `eingerichtet_at` (a time or `null`) and `eingerichtet_quelle` (`planer`, `bestand` or `null`): as long as `eingerichtet_at` is `null` and `bestand` is not in `unvollstaendig`, the setup list is the festival's start page in the planner.
- `unvollstaendig`: `umstellung` (areas are being merged) or `bestand` (the transfer of existing festivals is still running; then only `eingerichtet_at` is unknown).
- `fertig`: the number of steps that are done or skipped.
- `schritte`: the four basic steps `tage_ort`, `gelaende_bereiche`, `festleitung_team` (numbers `festleitung`, `bereiche`, `mit_leitung`) and `gestalten` (numbers `festseite_angelegt`, `festseite_veroeffentlicht`, `oeffentliche_bereiche`), each with `zustand` (`fertig`, `teilweise`, `offen` or `null`), `uebersprungen`, `raum`, `section` and `zahlen`. If a source is missing, `zustand` and `zahlen` of the affected step are `null`: that means "state not available", never "open" and never 0. `null` stays `null`.

If a field is missing in the answer or the read fails, the action reports an error and never an empty state.

**Writing.** `cai.event.49.festival_setup_set` has two sub-operations:

```bash
# The festival is set up: the setup list is no longer the start page
comvenio action call cai.event.49.festival_setup_set --input '{"operation":"eingerichtet","event_id":"<festival-id>","eingerichtet":true}'
# Reset (only possible here): preview first, then action confirm
comvenio action call cai.event.49.festival_setup_set --input '{"operation":"eingerichtet","event_id":"<festival-id>","eingerichtet":false}'
# Mark a step as "not needed" (false: "needed after all")
comvenio action call cai.event.49.festival_setup_set --input '{"operation":"uebersprungen","event_id":"<festival-id>","schritt":"festleitung_team","uebersprungen":true}'
```

Resetting brings the setup list back for everyone who plans the festival; skipped steps stay skipped. That is why it goes only through the preview and `action confirm`. Setting and skipping need no confirmation; skipping does not change the step's `zustand`. After every write the CLI reads the setup state back and compares it with the expected follow-up state (set: `eingerichtet_at` not `null`; reset: `null`; the step with the `uebersprungen` sent). The answer is the state read back. If the service's answer or the read-back does not show this state, the CLI reports `SAVED_RESPONSE_UNREADABLE` and never "saved": then read the state with `cai.event.48.festival_setup`. An unknown step gives `festival_setup_schritt_unbekannt`; the former steps `schichten`, `leute_einladen` and `gaeste_partner` are no longer accepted by the CLI (shifts, invitations and guests show as progress on the festival ground).

**Festival lead.** `cai.event.50.festival_lead` reads and sets the festival lead of a festival: one or two active members of the club (festival-setup v2, DEV only). Naming grants no right; whoever should plan needs the role in the club.

```bash
comvenio action call cai.event.50.festival_lead --input '{"operation":"get","event_id":"<festival-id>"}'
# The whole festival lead in order; [] removes it
comvenio action call cai.event.50.festival_lead --input '{"operation":"set","event_id":"<festival-id>","member_ids":["<member-id>"]}'
```

Reading needs `manage_events`, setting also `view_members` club-wide (otherwise `festival_lead_auswahl_ohne_recht`). The answer names `member_id`, `name` and `aktiv` per person; someone who is no longer a member shows with `name` `null` and `aktiv` `false` until the lead is set again. If the member lookup is not available, `name` and `aktiv` are `null` and `unvollstaendig` names it. After setting, the CLI reads the lead back and compares it with the sent list; otherwise `SAVED_RESPONSE_UNREADABLE`. Errors: `festival_lead_zu_viele` (more than two), `festival_lead_doppelt`, `festival_lead_kein_mitglied` (unknown, of another club or left), `festival_lead_nicht_pruefbar` (nothing changed, try again later).

### Short address and preview of an event (DEV only)

`cai.event.51.public_address` reads, checks, sets and removes the own address of a public event and releases former names (event-kurzadresse v1, DEV only). The club gives the event a path (for example `gruendungsfest`) and a preview made of its own title, text and image; whoever shares the link in a messenger sees exactly this preview. It applies only to an event without a parent event that is not a template (not to a festival day). You need `manage_events`; the event must belong to the selected club.

```bash
comvenio action call cai.event.51.public_address --input '{"operation":"show","event_id":"<event-id>"}'
# Check without writing: the normalized name and the problems (taken, reserved, invalid)
comvenio action call cai.event.51.public_address --input '{"operation":"check","event_id":"<event-id>","path":"Gründungsfest","preview_title":"Gründungsfest","preview_description":"12.06.2027 · Festplatz"}'
# Set: the preview first, then action confirm
comvenio action call cai.event.51.public_address --input '{"operation":"set","event_id":"<event-id>","path":"Gründungsfest","preview_title":"Gründungsfest","preview_description":"12.06.2027 · Festplatz","preview_image_file_id":"<file-id>"}'
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> --idempotency-key <key>
# Remove the address (redirects of the old names stay reserved)
comvenio action call cai.event.51.public_address --input '{"operation":"delete","event_id":"<event-id>"}'
# Release a former name (preview, then action confirm; confirm_break if it is not yet 12 months old)
comvenio action call cai.event.51.public_address --input '{"operation":"release_former_path","event_id":"<event-id>","name":"sommerfest"}'
comvenio action call cai.event.51.public_address --input '{"operation":"release_former_subpage","event_id":"<event-id>","key":"map","name":"plan","confirm_break":true}'
```

**Before saving, the preview shows** what a messenger will show: the home page and every subpage (site plan, program, moments, DJ) with address, title and text, the image (or the generated card from title, text and logo that appears when the image becomes invalid) and the notice that address, title, text, place and image are public and should contain no names, phone numbers or addresses of persons. The pages of a public area later carry the area's name as a prefix of the title; they come from the service and are not in the preview. It is saved only with `action confirm`: only then does the CLI send `preview_confirmed: true`. The check already runs at the preview; a problem (taken, reserved, invalid) comes before the confirmation.

Names: lower-case letters, digits and single hyphens, 2 to 63 characters; input is normalized (`Gründungsfest` becomes `gruendungsfest`). A path is unique per club; when the path changes, the old name redirects and stays reserved until you release it or it has delivered no redirect for 12 months. A former path of another own event can be taken over only with `take_over: true` and the right at both events. The answer shows `path`, `public_url`, `resolves_publicly` (is the address publicly resolvable now?), `former_names` and `variants_pending`. Errors: `public_address_path_taken`, `public_address_path_former_reserved`, `public_address_name_reserved`, `public_address_name_invalid`, `public_address_former_name_recent`, `public_address_disabled` and more (see `fehlerbilder.md`).

### Publications from Comvenio Studio (DEV only)

Comvenio Studio submits an accepted version for publication: a skeleton of the event page (`event_page`) or a game (`event_app`). The club looks at, checks and confirms it here (publication v1 and v2, DEV only). You need `manage_events` as a club role in the club or in the event's department; the event must belong to the selected club. Reading needs the scope `event.read`, everything else `event.write`.

```bash
# Orders of the event, newest first
comvenio action call cai.event.52.studio_publication_list --input '{"operation":"list","event_id":"<event-id>"}'
# One order: state, review, size, history and output state with evidence
comvenio action call cai.event.53.studio_publication_show --input '{"operation":"show","event_id":"<event-id>","publication_id":"<order-id>"}' --json
# Preview (24 hours, only while the order is open)
comvenio action call cai.event.54.studio_publication_preview --input '{"operation":"preview","event_id":"<event-id>","publication_id":"<order-id>"}'
# Confirm, reject, withdraw: preview first, then action confirm
comvenio action call cai.event.55.studio_publication_confirm --input '{"operation":"confirm","event_id":"<event-id>","publication_id":"<order-id>"}'
comvenio action call cai.event.56.studio_publication_reject --input '{"operation":"reject","event_id":"<event-id>","publication_id":"<order-id>","reason_text":"Does not fit the festival."}'
comvenio action call cai.event.57.studio_publication_withdraw --input '{"operation":"withdraw","event_id":"<event-id>","publication_id":"<order-id>"}'
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> --idempotency-key <key>
```

- **`show`** names the state (`submitted`, `confirmed`, `active`, `rejected`, `withdrawn`, `expired`, `blocked`, `superseded`, `taken_down`, `revoked_after_activation`, for games also `suspended`), reason (`reason`) and responsibility, checksum, date, deadline (`confirm_by`), `confirmed_at` and `confirmed_by` (`null` until Comvenio names the person) and the history. For a game also the review (`review`: `pending`, `approved`, `rejected`, `revoked`, number of needed and given approvals, date, checklist without names) and the size (`app_bytes`). For a general skeleton the phase rows (`phase_rows`) with their state. Under `output` stands the **output state** of the target, freshly determined on each call: `live`, `not_delivered`, `file_changed`, `overwritten`, `none` or `unknown`, with evidence (`evidence`). For a game `evidence.placement` says whether a public page of the event has a slot `rahmen` with this game; `live` with `placement: true` means: Comvenio delivers exactly this version, and it is placed on the festival page.
- **`confirm`** shows before the confirmation: for whom you confirm and which right it rests on, which version (short checksum, target, for the general row the phase rows that can become visible), when (at once or date and latest moment), what becomes public and what a revocation of the data release does; for a game also the date of Comvenio's approval, the size, the origin it runs on without access to accounts and data, and that Comvenio can switch it off at any time. The confirmation sends exactly the checksum, date and phase states of this preview. If you give `sha256`, it must match the version. A game can be confirmed only after Comvenio's approval (`studio_publication_review_pending`); whoever reviewed it does not confirm it (`studio_publication_reviewer_conflict`).
- **`reject`** ends a submitted order with a reason (1 to 500 characters); Studio sees the reason without your name.
- **`withdraw`** withdraws an open order or takes back a published one (**take-down**: the page or game leaves the delivery at once). The preview says which of the two happens; if the state changed before the confirmation, nothing is sent (`studio_publication_state_changed`).
- Comvenio decides on reviews of games in the review surface; there is no action for that.

Errors: `studio_publication_not_confirmable`, `studio_publication_confirmation_mismatch`, `studio_publication_confirmation_blocked`, `studio_publication_activation_time_passed`, `studio_publication_review_pending`, `studio_publication_target_changed` and more (see `fehlerbilder.md`).

### Merge the areas of a festival (DEV only)

If a festival has its areas twice – once at the festival and once more per festival day as a day area of the same name –, `cai.event.44.area_merge` merges the day areas into the areas of the festival (contract festival-areas v1 § 7, DEV only). Nothing is deleted: programme, time windows, leads, team, notes, tasks, shifts, menus, files and feed then belong to the festival's area with their day; the day areas are only marked as merged. The id is always the festival's (the festival root), never a festival day's; the festival must belong to the selected club, and you need `manage_events` as a club role at the festival root. Reading (`status`, `compare`) needs the scope `event.read`, `dry_run`, `run` and `rollback` need `event.write`.

1. Read the state: `comvenio action call cai.event.44.area_merge --input '{"operation":"status","event_id":"<festival-id>"}'` shows `areas_merged_at` (set = already merged), `wird_umgestellt` (a run is going on; the planner then shows "wird umgestellt") and the latest runs (`laeufe`: `merge_run_id`, `status`, `plan_hash`, `created_at`, the number of blocks `gesperrt`).
2. Dry run (writes only a report, changes no data, without confirmation): `--input '{"operation":"dry_run","event_id":"<festival-id>"}'`. The text output shows the summary: `merge_run_id`, `plan_hash`, whether the run can be released, pairs per kind (`paar`, `standard`, `hochgestuft`), promoted areas (day areas without a partner at the festival), blocks per reason with their count, rows per table and action (`umhaengen`, `tag_setzen`, `gleich`, `gesperrt`, `neu`) and the services involved with their state. The full list of rows, the blocks with their details, the day matrix, the skeleton slots and the balance come with `--json` (`rows`, `blocked`, `matrix`, `slots`, `balance`, `services`, `gastausgabe_bereiche`). Every block stops the whole festival; only when `freigebbar` is `true` can the run go. If the master data of a pair differ (`stammdaten_abweichend`), decide per case with `"entscheidungen":{"<day-area-id>:<festival-day-id>":"festbereich_gewinnt"}` in a new dry run.
3. Run (critical): `--input '{"operation":"run","event_id":"<festival-id>","merge_run_id":"<merge_run_id>","plan_hash":"<plan_hash>"}'`, then `comvenio action confirm …`. The preview reads the festival's runs and stops when the run is unknown, the `plan_hash` does not match, the dry run has blocks or the festival is being merged; the confirmation holds only for exactly this dry run. If the data changed since the dry run, the run stops and plays everything back (`area_merge_stand_abweichend`). If a service stops, `area_merge_lauf_abgebrochen` names the step, the service, the cause and what was played back. A run that already ran answers with its stored report (`wiederholt: true`).
4. Compare: `--input '{"operation":"compare","event_id":"<festival-id>","merge_run_id":"<merge_run_id>"}'` compares after the run (or after playing it back) ids and key fields (`rows`, `equal`), rights (`rights_equal`), the guest output (`guest_equal`, `guest_abweichend`) and per service (`services`).
5. Play back (critical): `--input '{"operation":"rollback","event_id":"<festival-id>","merge_run_id":"<merge_run_id>"}'`, then `comvenio action confirm …`. Only the protocolled key fields (area, day, mode) return; content corrected since stays corrected, deleted rows stay deleted. The answer counts per result (`event_service`: `zurueck`, `abweichend`, `fehlt`), names the differing rows (`abweichend`) and the state per service.

The answers carry ids, codes and counts only. A word this CLI does not know appears as `unbekannt`. Services carry short names (`content`, `message`, `task`, `supply`, `event`).

### Announcement to helpers and supply requests (DEV only)

`cai.event.46.announce` sends an announcement of the festival lead to the helpers with a shift (contract festival-announcement v1.1, DEV only). The call asks **only for the preview**: Comvenio resolves the recipients, names their count, the circle and the push as it appears on the phone, and sends nothing. Only the confirmation sends. It needs `manage_events` for the festival and the scope `event.write`; the festival must belong to the selected club.

```bash
comvenio action call cai.event.46.announce --input '{"operation":"announce","event_id":"<festival-id>","text":"Everyone to the tent at 6 pm, please.","ziel":"im_dienst"}'
comvenio action confirm --preview-id <preview_id> --confirmation-token=<token> --idempotency-key <the same key>
```

- `ziel`: `im_dienst` (shift now and within the next hour), `alle` (all helpers with a shift) or `bereiche` with `area_ids`.
- The text (1 to 180 characters) appears in the push and so on the lock screen: no names, no health details. Comvenio refuses phone numbers and e-mail addresses.
- The preview is valid for 5 minutes. If the circle changed until the confirmation, nothing is sent; the reason names the new count (`adressiert`). Request again and confirm only after checking the count; the CLI never sends again by itself.
- A confirmation with the same idempotency key does not send twice.
- `operation: list` shows the festival lead the announcements with their delivery state and the read count only as a number (`gelesen` of `adressiert`), never names. `operation: mine` shows the own announcements.

`cai.event.47.supply_requests` is the supply between bar and festival office. Comvenio checks the rights on every call (a shift at the area to report, a shift at the festival office or the festival lead to take over):

```bash
comvenio action call cai.event.47.supply_requests --input '{"operation":"report","area_id":"<bar-id>","artikel_art":"betrieb","betrieb":"eis","menge":2,"einheit":"sack","dringlichkeit":"fehlt_jetzt"}'
comvenio action call cai.event.47.supply_requests --input '{"operation":"list","event_id":"<festival-id>","status":"offen"}'
comvenio action call cai.event.47.supply_requests --input '{"operation":"uebernehmen","event_id":"<festival-id>","request_id":"<request>","version":0}'
```

- `report`: `artikel_art` `karte` (with `menu_item_id` and the `day_event_id` of the running festival day), `betrieb` (`eis`, `glaeser`, `becher`) or `sonstiges` (`artikel_text`); `menge` 1 to 99, `einheit` `stueck`, `flasche`, `kiste`, `fass`, `sack`, `pack`; `dringlichkeit` `bald` or `fehlt_jetzt`; `hinweis` up to 80 characters (never in the push). Reporting the same article again within 10 minutes gives `festival_supply_schon_gemeldet`; `trotzdem: true` reports anyway.
- `mine` (with `area_id`): the own requests with their state and the first name of the person bringing it.
- `uebernehmen`, `gebracht`, `zurueckgeben` send the `version` from `list`. If it is old or someone else took over, nothing changes; reload `list`.
- Errors are in [fehlerbilder.md](fehlerbilder.md) under `festival_announcement_…` and `festival_supply_…`.

### Delete a festival day or an event: preview (DEV only, stage 1)

`cai.event.45.event_delete` prepares deleting a festival day or an event with all its festival days (contract event-loeschen v1, DEV only). This stage has only the preview (`preview`): Comvenio runs a dry run, stores its report and **deletes nothing**. The preview needs no confirmation, but the scope `event.write` and `manage_events` (for a festival day at the day, for areas of the whole festival also at the festival; for an event at the event). The event must belong to the selected club. Deleting comes with the next stage (`run` with confirmation), together with the state, the list of deleted events and restoring.

```bash
comvenio action call cai.event.45.event_delete --input '{"operation":"preview","event_id":"<festival-day-id or event-id>"}'
```

- The id of a festival day (with `parent_event_id`) deletes only this day (`art: festtag`); the id of an event without a parent deletes it with all its festival days (`art: event`).
- The text output shows the summary (in German): kind, number of events, blocks per part, confirmations needed, persons concerned (counts only), the sums per part (delete, only hide, stays, blocks, already deleted, partial value, marked) and `gueltig_bis`, plus `deletion_run_id` and `plan_hash`. Parts this stage does not check yet read "nicht geprüft (Stufe 3)" and block at the same time (`dienst_nicht_pruefbar`); a part that did not answer reads "nicht prüfbar (…)".
- With `--json` the full report comes unchanged in `bericht` (`vertrag`, `stufe`, `deletion_run_id`, `art`, `event_id`, `event_ids`, `plan_hash`, `gueltig_bis`, `bestaetigungen_noetig`, `gesperrt`, `dienste` with `arten` per part, `personen_betroffen`, `im_betrieb`, `benachrichtigung_vorgabe`, `recht_wurzel_noetig`) and the summary in `zusammenfassung`. The report never contains ids of persons.
- The report is valid until `gueltig_bis` (15 minutes); a new preview for the same target makes earlier ones invalid.
- Blocks and errors are listed in [fehlerbilder.md](fehlerbilder.md) under `event_delete_…` and the blocks of `cai.event.45.event_delete`.

### Handle festival requests (DEV only)

Sponsor and contact requests that guests send through "Sponsor werden" and "Kontakt" on the festival page are handled with `cai.event.39.festival_requests` – the same list as the page "Festanfragen" in the club area, also after the festival was deleted. Whoever may manage events (`manage_events`) reads and handles them – club-wide or in the festival department, the department the festival was in when the request arrived; this holds for sponsor and contact requests. Taking a request over as a sponsor needs `manage_sponsors` in the target department in addition. Whoever may only manage sponsors (`manage_sponsors`) sees no festival request. A request you may not read, that belongs to another club or whose period has run out does not exist for you (`festival_request_not_found`).

1. View requests: `comvenio action call cai.event.39.festival_requests --input '{"operation":"list"}'` shows the open requests with festival, purpose (`sponsor`, `kontakt`), status, receipt (`abgesendet_at`), last answer and deletion date (`loeschen_faellig_at`), but without content. Filters: `event_id`, `zweck`, `status` (`offen`, default; `beantwortet`; `alle`). Company, name, e-mail, phone and message appear only with `"inhalt":true` – only when you want to answer the request, and do not pass the details on.
2. Mark as answered: `--input '{"operation":"status","anfrage_id":"<request-id>","status":"beantwortet","antwort_am":"2026-12-11"}'` (day of the answer, from the day of receipt up to today); reopen with `"status":"offen"` without `antwort_am`. The answer names status and the new deletion date; if the request is due afterwards, it carries only `"faellig":true` and is gone. A call with the same idempotency key changes nothing a second time: the action first reads the request with your current rights and gives the stored result back only if you may still read it; otherwise it answers `festival_request_not_found`, without id and status. A request opened again meanwhile stays open.
3. Take a sponsor request over into sponsor management (critical): `--input '{"operation":"take_over","anfrage_id":"<request-id>","club_department_id":"<department-id>"}'`, then `comvenio action confirm …`. Comvenio creates company, contact person, e-mail and phone as a sponsor in the department in which you may manage sponsors; the request then loses its content and is deleted after 7 days. Taking over is no consent to advertising. Taking the same request over again creates no second sponsor; Comvenio then refuses another department (`festival_request_target_invalid`).
4. Delete (critical): `--input '{"operation":"delete","anfrage_id":"<request-id>"}'` hides the request at once and deletes it for good after 30 days at the latest; with `"endgueltig":true` it is deleted for good at once (for instance at the request of the person who asked). Then `comvenio action confirm …`.

Comvenio sets the periods itself: sponsor requests six months after the end of the festival, contact requests three months after the last answer, at the latest six months after receipt. Correcting details (name, e-mail, phone, company) is possible only on the page "Festanfragen", not through the action.

### Link files, resources and tags

1. Upload a file through the file actions first (see the separate "Files" article), then link it at the business level: `comvenio action call cai.event.16.attachment_list_show_add_update_delete --input '{"operation":"add","event_id":"<event-id>","attachment":{"file_id":"<file-id>","attachment_type":"flyer","title":"Festflyer"}}'`. Attachment types: `content`, `counter`, `protocol`, `tournament`, `title_picture` (cover image), `flyer`, `news`, `menu`, `shoppinglist`, `canva_embed`; optional are `title` (at most 255 characters) and `description`. Guests see a cover image or a flyer only if the file itself is public; you set that when uploading. `operation=update` changes only `title` and `description`; for another file or type, remove the link with `operation=delete` (here `attachment_id` is the `id` of the link from `operation=list`) and create it again.
2. Link a resource: `operation=add` adds (`resource*:object` with `target_type` (`object`, `room`, `building`), `target_id`, optionally `event_area_id`; only places of the club itself), `operation=set` (critical) replaces the whole set (`resources*:array`), also what was booked automatically; remove (critical) with `operation=remove` and `target_type`/`target_id`. Check utilization: `operation=usage` with `target_type`, `target_id`, `range`, optionally `status`.
3. Create a tag category and tag, then assign: `comvenio action call cai.event.17.tag_category_and_assignment_workflows --input '{"operation":"category_add","category":{"name":"Sportart"}}'`, `--input '{"operation":"tag_add","tag":{"name":"Darts","category_id":"<category-id>"}}'`, `--input '{"operation":"assign","event_id":"<event-id>","tag_id":"<tag-id>"}'`; view assigned tags with `operation=assigned`. `category_update` and `tag_update` expect the full set of partial changes in `changes`.

### Invite members and clubs, capture registrations

1. Invite a member: `comvenio action call cai.event.19.invitation_and_club_invitation_workflows --input '{"operation":"member_add","invitation":{"event_id":"<event-id>","member_id":"<member-id>"}}'`; set the status: `--input '{"operation":"member_status","invitation_id":"<invitation-id>","status":"accepted"}'`.
2. Invite in bulk: `--input '{"operation":"member_add_groups","event_id":"<event-id>","group_ids":["<group-id>"]}'` (for departments `member_add_departments`/`department_ids`, for organizational groups `member_add_org_groups`/`organization_group_ids`).
3. Invite a Comvenio club: `--input '{"operation":"club_add","event_id":"<event-id>","invited_club_id":"<club-id>","invitation_type":"public","message":"Wir freuen uns auf euch."}'`; invite an external club by e-mail (critical): `--input '{"operation":"club_external","event_id":"<event-id>","external_email":"kontakt@example.org","external_club_name":"Dartfreunde Beispiel","invitation_type":"public"}'`, then `comvenio action confirm …`.
4. Capture a manual registration: `--input '{"operation":"add","event_id":"<event-id>","registration":{"attendee_count":3,"contact_name":"Familie Beispiel","notes":"Kommt gegen 18 Uhr"}}'` via `cai.event.20.registration_list_add_stats_show_update_adjust_delete_aggregate`; statistics with `operation=stats`; admin correction (critical) with `operation=adjust`, `registration_id`, `participant_count`, `reason`.

### Maintain sponsors, design, copy, DJ and external match schedule

1. Create sponsor master data through the sponsoring actions (see the separate article); linking it to the event runs through `comvenio action call cai.event.18.sponsor_and_sponsor_program_workflows --input '{"operation":"link_add","event_id":"<event-id>","link":{"advertiser_id":"<advertiser-id>","tier":"gold"}}'`. A paid placement carries `"is_sponsored":true`; the festival page marks it as advertising. Change tier, area, order or the mark: `--input '{"operation":"link_update","event_id":"<event-id>","link_id":"<sponsor-link-id>","changes":{"tier":"partner","area_id":null,"is_sponsored":true}}'` (`tier` from `gold`, `silver`, `bronze`, `partner`, `supporter`; `area_id` `null` makes the link event-wide). The link must belong to the named event (`sponsor_link_not_in_event`).
   "Supported by" (homepage-datenanker v1.5.2, DEV only): a partner appears on the festival page as "Supported by" when its tier is `supporter` and it does not carry `is_sponsored`; there is no confirmation any more. If the partner gets something in return, such as advertising for money, goods or a service, set `"is_sponsored":true`; the page then shows the advertising notice. The club is responsible for that. Set the text "Supported by" with the key `sponsoren.unterstuetzt` (step 4).
2. Link a sponsor to a program item: `--input '{"operation":"program_add","link_id":"<sponsor-link-id>","item_id":"<program-item-id>"}'`.
3. Set the event theme: `comvenio action call cai.event.22.design_theme_and_asset_workflows --input '{"operation":"theme_set","event_id":"<event-id>","theme":{"name":"Festdesign","css_vars":{"primary":"#123456","accent":"#f59e0b","font_heading":"Inter"},"mood_tags":["festlich"]}}'`. List assets with `operation=asset_list`, remove one (critical) with `operation=asset_delete`; upload with `operation=asset_upload` (see below). `theme_set` replaces the whole theme: `name` is required, `css_vars` carries colours and fonts as in the design studio (`primary`, `accent`, `secondary`, `bg`, `text`, `font_heading`, `font_body`, `spacing_mode`, `card_radius`, `shadow_intensity`, `header_style`), plus `base_brief`, `mood_tags` and up to four `reference_image_ids`; whatever is left out is cleared.
   Upload the title picture or the flyer: `comvenio action call cai.event.22.design_theme_and_asset_workflows --file ./titelbild.jpg --input '{"operation":"asset_upload","event_id":"<event-id>","asset_type":"TITLE_PICTURE"}'`. JPEG, PNG, WebP and GIF up to 10 MB are allowed, with `"asset_type":"FLYER"` also PDF. The command takes effect at once, without a separate confirmation: the file becomes public and replaces the previous one of its type in the design studio. Title pictures that were linked to the event before stay linked, and the event page may show one of them; the answer names how many (`other_files`). Look at them with `cai.event.16.attachment_list_show_add_update_delete` (`operation=list`, `attachment_type=title_picture`), remove one (critical) with `operation=delete`. If the command ends with `OUTCOME_UNKNOWN`, the file had already been handed over: do not repeat it, look with `asset_list` first.
4. Merge public-hub copy per key: `comvenio action call cai.event.23.copy_set_reset --input '{"operation":"set","event_id":"<event-id>","values":{"hero.tagline.PRE_EVENT":"Wir freuen uns auf dich.","programm.headline.LIVE":"Unser Programm"}}'`; reset a single key (critical): `--input '{"operation":"reset","event_id":"<event-id>","key":"programm.headline.LIVE"}'`. Keys have the form `{section}.{field}[.{PHASE}]`; only keys of the directory (see “Texts of the event page”). `hero.tagline.PRE_EVENT` is saved; the standard page does not show it, a copy slot does.
   Texts of the festival page (homepage-datenanker v1.5.2 § 2, DEV only): `speisekarte.meide_hinweis` (note below "Ich meide"), `speisekarte.meide_hinweis_kurz` (note on the shortened list), `speisekarte.meide_ohne_zuordnung` (sentence when no group is assigned) and `sponsoren.unterstuetzt` (the text "Supported by"). Set them at the festival root (for a festival day whose parent festival is not public or of another club, at the day itself), without phase. `""` hides the text, `reset` restores the default. The page sets them as text, never as HTML. For a template to show the text "Supported by", it uses `data-field="unterstuetzt"`.
5. DJ settings and requests: `comvenio action call cai.event.24.dj_settings_and_request_workflows --input '{"operation":"settings","event_id":"<event-id>"}'`, requests with `operation=requests`, change settings with `operation=settings_set`, request status with `operation=request_status` and `status` (`played`, `rejected`, `pending`), reset (critical) with `operation=reset`.
6. Create and run an external team synchronization: `comvenio action call cai.event.25.external_sync_workflows --input '{"operation":"add","sync":{"provider_id":"nuliga_tennis","external_club_id":"<provider-club-id>"}}'`, then run it (critical) with `operation=run`, then `comvenio action confirm …`.

### Texts of the event page

You set the texts of the public event page (headings, notes, labels) key by key with `cai.event.23.copy_set_reset`. Only keys a page can show are set: either a fixed place of the standard page or a copy slot in an own skeleton (event-copy v1, DEV only). All keys that can be shown are in the table at the end of this section.

- **Which event carries the texts:** the festival root. An event without a parent festival carries its own texts; a festival day whose parent festival is not public or belongs to another club carries them itself. If you set texts at a festival day that does not carry them, Comvenio refuses (`copy_event_not_carrier`) and names the festival root; set them there. The page always reads the texts at the carrying event, also on the day addresses and subpages.
- **Order:** text at the festival before text of the club (club stage) before default of Comvenio. If a stage sets a key without a phase, it applies in all phases and displaces the phase texts of the lower stages; within the same stage `<key>.<PHASE>` comes before `<key>`.
- **Placeholders:** the page replaces `{phase}`, `{event.title}`, `{event.location}`, `{event.start.weekday}`, `{event.start.date}`, `{event.start.time}`, `{event.duration}`, `{countdown.days}`, `{countdown.hours}` and `{countdown.minutes}`, every occurrence; fixed places know their own placeholders as well (for example `{n}`, `{title}`). Any other text in curly braces appears literally. The four texts of the festival page (`speisekarte.meide_hinweis`, `speisekarte.meide_hinweis_kurz`, `speisekarte.meide_ohne_zuordnung`, `sponsoren.unterstuetzt`) replace nothing.
- **Forms:** with phases `frei` you store `<key>` (all phases) or `<key>.PRE_EVENT`, `.LIVE`, `.POST_EVENT`; with `fest` the phase is already in the key (`banner.LIVE`, `hero.cta.PRE_EVENT`), with `ohne` there is only `<key>`. The length is limited (column "Length", never cut). `""` hides only where the table shows `yes`, and only without a phase.

1. **Look up the keys that can be shown** (no request to Comvenio): `comvenio action call cai.event.23.copy_set_reset --input '{"operation":"keys"}'`, narrowed with `"ort":"standardseite"` (start of the standard place, for example `abschnitt.anmeldung`) or `"herkunft":"systemvorgabe"` (`standard`, `unerreichbar`, `systemvorgabe`, `planer`).
2. **Set:** `--input '{"operation":"set","event_id":"<festival-root-id>","values":{"hero.subtitle":"Three days of music and tradition","programm.headline.LIVE":"On stage now"}}'`. The CLI checks every key and value before sending; if one fails, it sends nothing. An example of a text without a fixed place: `"hero.tagline.PRE_EVENT":"Wir freuen uns auf dich."` is saved, but the standard page does not show it; a copy slot does.
3. **Warning after setting:** the answer holds `sichtbarkeit` per key and `hinweise`: "Saved, but not visible on this page at the moment: <key> (<reason>)." with the reasons "the festival page has no copy slot for it", "only a copy slot in the skeleton can show it" or "appears only in phase <P>"; for visible texts "Matching place for <key>: <place>". An `""` reports "Hidden". This is no error: saved is saved (exit 0). Checked are page, copy slots and phase, not whether the section itself is visible right now.
4. **Read:** `--input '{"operation":"list","event_id":"<event-id>"}'` shows the stored values with type, value, "anzeigbar" or "nicht anzeigbar", "sichtbar: <place>" or "derzeit nicht sichtbar (<reason>)" and hint, plus the carrying event (`traeger`), the page and the phase. Old values that no page can show any more stay stored and show here as "nicht anzeigbar".
5. **Reset** (critical, with confirmation): `--input '{"operation":"reset","event_id":"<event-id>","keys":["programm.headline.LIVE","old.key"]}'` or as before with `"key"`. `keys` takes 1 to 100 stored names, also ones that cannot be shown; the answer names `entfernt` and `fehlten`. Afterwards the text of the next stage applies again.
6. **Club stage** (default for all events of the club; a text at the festival comes first): `comvenio action call cai.club.41.event_copy_defaults --input '{"operation":"list"}'`, set with `{"operation":"set","values":{"anmeldung.headline":"Kommt alle"}}`, reset with `{"operation":"reset","keys":["anmeldung.headline"]}`. Needs the right to manage the club settings; same check before sending, no visibility warning (the stage applies to all festivals).
7. **Copy slot in the skeleton:** a slot `{"kind":"event.copy","config":{"key":"hero.tagline"}}` shows the text of this key as plain text (see "Designing the event page freely"). This way every key of the table appears, also one without a fixed place.

**Refusals** (nothing is saved, not even a valid neighbouring key):
- `COPY_KEY_NOT_SHOWN` "Text is not shown: <key>.": no page can show the key (mistyped, made up, a fixed label of the platform, a double name such as `hero.cta`). The CLI does not offer page layout keys (`_section_…`): "page layout only in the planner". In `--json` the keys are listed under `keys`.
- `VALIDATION_FAILED` with `copy_event_not_carrier`: texts belong to the festival root (in `--json` under `event_id`).
- `VALIDATION_FAILED` with `copy_value_invalid: leer` (this text cannot be hidden; `reset` restores the default), `zu_lang` (the message names the limit) or `kein_text`; the keys are listed in `--json` under `keys`.

**Copy keys that can be shown** (directory event-copy/v1; an empty "Standard place" means: only through a copy slot; `""` = may hide):

<!-- gen:docs textschluessel -->

| Key | Phases | Origin | Standard place (phases) | Length | `""` | Condition (German, as in the directory) |
|---|---|---|---|---|---|---|
| `anmeldung.attending_confirmed` | frei | unerreichbar | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.attending_on_date` | frei | unerreichbar | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.attending_plus` | frei | unerreichbar | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.body` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE, POST_EVENT) | 600 | yes | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.bucket_label.admin_added` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.bucket_label.external` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.bucket_label.from_invited_comvenio_clubs` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.bucket_label.from_organizer_members` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.bucket_label.private_individual` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.button_cancel` | frei | unerreichbar | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.button_create_account` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.button_login` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.button_rejoin` | frei | unerreichbar | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.child_day_button` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.child_select_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.cta_primary` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.cta_secondary` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.deadline_passed_notice` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `anmeldung.error_cancel` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.error_cancel_nicht_moeglich` | frei | unerreichbar | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.error_name_email_required` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.error_order` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.error_order_guest_data` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.error_register_retry` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.error_token` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.field_companions` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.field_companions_helper` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.field_email` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.field_name` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.guest_fallback` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.guest_login_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.headline` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `anmeldung.hinweis_order_mit_anmeldung` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.login_required_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.menu_empty_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.menu_guest_data_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.menu_heading` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.menu_options_count` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.menu_sold_out` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.modus_invited.body` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `anmeldung.modus_invited.cta` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.modus_invited.headline` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.modus_member.body` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `anmeldung.modus_member.cta` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.modus_member.headline` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.modus_private.body` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `anmeldung.modus_private.cta` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.modus_private.headline` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.parent_reg_button` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.parent_reg_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.phase_chip` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.rejected_hint` | frei | unerreichbar | – | 600 | yes | Copy-Slot im Gerüst |
| `anmeldung.speisen_hint.body` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `anmeldung.speisen_hint.cta` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `anmeldung.speisen_hint.title` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `anmeldung.stats_confirmed` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.stats_deadline` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.stats_deadline_only` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.stats_expected` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.stats_total` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.subheadline` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `anmeldung.success_cancel` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.success_order` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `anmeldung.success_register` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.success_token` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.token_greeting` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.token_greeting_club` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.token_invalid` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.token_verifying` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `banner.LIVE` | fest | standard | standardseite.hinweisband (LIVE) | 80 | no | nur Standardseite |
| `banner.POST_EVENT` | fest | standard | standardseite.hinweisband (POST_EVENT) | 80 | no | nur Standardseite |
| `banner.PRE_EVENT` | fest | standard | standardseite.hinweisband (PRE_EVENT) | 80 | no | nur Standardseite |
| `banner.dismiss_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `banner.read_more_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `bereiche.area_lead_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `bereiche.body` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.category_bar` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.category_food` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.category_info` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.category_service` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.category_stage` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.cta_details` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `bereiche.empty` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `bereiche.empty_eyebrow` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `bereiche.empty_outro` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `bereiche.empty_title` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `bereiche.headline` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `bereiche.opening_hours_title` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.preview_bar` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `bereiche.preview_food` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `bereiche.preview_info` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `bereiche.preview_stage` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `bereiche.subheadline` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `context.all_event_label` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `context.day_label` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `context.phase_label` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `cta.body` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `cta.headline` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `dj-mode.body` | frei | standard | unterseite.dj (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | – |
| `dj-mode.headline` | frei | standard | abschnitt.dj-mode, unterseite.dj (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `dj-mode.teaser` | frei | standard | abschnitt.dj-mode (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `feed.cta_share` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `feed.cta_upload_after` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `feed.empty_state` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `feed.headline` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `feed.live_badge` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `feed.subheadline` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `footer.body` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `footer.headline` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `gaeste-feed.body` | frei | standard | abschnitt.gaeste-feed, unterseite.momente (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `gaeste-feed.headline` | frei | standard | abschnitt.gaeste-feed, unterseite.momente (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `galerie.body` | frei | standard | abschnitt.galerie (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `galerie.cta_upload` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `galerie.cta_view_all` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `galerie.empty` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `galerie.empty_heading` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `galerie.empty_state` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `galerie.headline` | frei | standard | abschnitt.galerie (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `galerie.live_badge` | frei | standard | abschnitt.galerie (LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `galerie.load_more` | frei | standard | abschnitt.galerie (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `galerie.pre_empty` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `galerie.previous_year_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `galerie.subheadline` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `hero.badge_label` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.cta.LIVE` | fest | standard | standardseite.kopf (LIVE) | 80 | no | nur Standardseite |
| `hero.cta.POST_EVENT` | fest | standard | standardseite.kopf (POST_EVENT) | 80 | no | nur Standardseite |
| `hero.cta.PRE_EVENT` | fest | standard | standardseite.kopf (PRE_EVENT) | 80 | no | nur Standardseite |
| `hero.cta_primary` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `hero.cta_secondary` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `hero.day_all_label` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.day_all_sublabel` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.day_label` | frei | unerreichbar | – | 80 | yes | Copy-Slot im Gerüst |
| `hero.day_of` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.eyebrow` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `hero.location` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | yes | nur Standardseite; nur ohne Ort am Event |
| `hero.nav_anmeldung` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite; nur ab mittlerer Breite |
| `hero.nav_infos` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite; nur ab mittlerer Breite |
| `hero.nav_programm` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite; nur ab mittlerer Breite |
| `hero.phase_label` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.stat_attending` | frei | unerreichbar | – | 80 | yes | Copy-Slot im Gerüst |
| `hero.stat_event_days` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.stat_festival_days` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.stat_program` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.stat_registrations` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.status_live` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.status_past` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.status_upcoming` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `hero.subtitle` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 200 | no | nur Standardseite |
| `hero.tagline` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `kontakte.body` | frei | standard | abschnitt.kontakte (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `kontakte.emergency_badge` | frei | standard | abschnitt.kontakte (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `kontakte.emergency_helper` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `kontakte.emergency_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `kontakte.headline` | frei | standard | abschnitt.kontakte (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `kontakte.role_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `kontakte.subheadline` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `live-ticker.body` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `live-ticker.headline` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `live_now.elapsed_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `live_now.empty_state` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `live_now.eyebrow` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `live_now.headline` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `live_now.location_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `live_now.next_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `live_now.next_value` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `nav.title` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite; im geöffneten Menü |
| `news.author_prefix` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `news.body` | frei | standard | abschnitt.news (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `news.empty_state` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `news.headline` | frei | standard | abschnitt.news (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `news.pinned_badge` | frei | standard | abschnitt.news (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `news.read_more` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `news.subheadline` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `phase_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `phase_subtitle` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `programm.archive_note` | frei | standard | abschnitt.programm (POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.area_fallback` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.body` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.cta_full_program` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `programm.day_label` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.detail_cta` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.empty` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `programm.empty_eyebrow` | frei | unerreichbar | – | 600 | yes | Copy-Slot im Gerüst |
| `programm.empty_intro` | frei | unerreichbar | – | 600 | yes | Copy-Slot im Gerüst |
| `programm.empty_preview_1` | frei | unerreichbar | – | 600 | yes | Copy-Slot im Gerüst |
| `programm.empty_preview_2` | frei | unerreichbar | – | 600 | yes | Copy-Slot im Gerüst |
| `programm.empty_preview_3` | frei | unerreichbar | – | 600 | yes | Copy-Slot im Gerüst |
| `programm.empty_preview_detail` | frei | unerreichbar | – | 600 | yes | Copy-Slot im Gerüst |
| `programm.empty_state` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `programm.empty_title` | frei | unerreichbar | – | 600 | yes | Copy-Slot im Gerüst |
| `programm.eyebrow` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.filter_all` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.filter_empty` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.flyer_link` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.headline` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `programm.sponsor_label` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.status_badge` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `programm.status_live` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.status_next` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.status_past` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.subheadline` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `programm.tournament_label` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.tournament_link` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `save_the_date.body` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `save_the_date.cta` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `save_the_date.headline` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `save_the_date.subscribe_cta` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `section.anmeldung.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.bereiche.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.dj-mode.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.fest-anreise.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.fest-faq.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.fest-grussworte.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.fest-rollen.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.festzug.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.gaeste-feed.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.galerie.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.gastvereine.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.gelaendeplan.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.kontakte.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.news.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.programm.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.speisekarten.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.sponsoren.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.turniere.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.uebersicht.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `section.wetter.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `sidebar.back_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.back_label_with_parent` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.deadline_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.deadline_relative` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.deadline_value` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.section_index_header` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.section_label.anmeldung` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.section_label.bereiche` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.section_label.feed` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.section_label.galerie` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.section_label.kontakte` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.section_label.live_now` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.section_label.news` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.section_label.programm` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.section_label.save_the_date` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sidebar.section_label.sponsoren` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `speisekarte.meide_hinweis` | ohne | standard | speisekarte.ich_meide (PRE_EVENT, LIVE, POST_EVENT) | 600 | yes | Karte mit „Ich meide“ und mindestens einem zugeordneten Allergentyp |
| `speisekarte.meide_hinweis_kurz` | ohne | standard | speisekarte.ich_meide (PRE_EVENT, LIVE, POST_EVENT) | 600 | yes | verkürzte Auswahlliste |
| `speisekarte.meide_ohne_zuordnung` | ohne | standard | speisekarte.ich_meide (PRE_EVENT, LIVE, POST_EVENT) | 600 | yes | Karte ohne zugeordnete Allergene |
| `speisekarten.body` | frei | standard | abschnitt.speisekarten (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `speisekarten.headline` | frei | standard | abschnitt.speisekarten (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `sponsoren.body` | frei | standard | abschnitt.sponsoren (PRE_EVENT, LIVE, POST_EVENT) | 600 | yes | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `sponsoren.cta_become_sponsor` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sponsoren.headline` | frei | standard | abschnitt.sponsoren (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `sponsoren.subheadline` | frei | systemvorgabe | – | 600 | yes | Copy-Slot im Gerüst |
| `sponsoren.tier.bronze` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sponsoren.tier.gold` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sponsoren.tier.partner` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sponsoren.tier.silver` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sponsoren.tier.supporter` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `sponsoren.tier_bronze` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `sponsoren.tier_gold` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `sponsoren.tier_partner` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `sponsoren.tier_silver` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `sponsoren.tier_supporter` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `sponsoren.unterstuetzt` | ohne | standard | festseite.datenanker.unterstuetzt (PRE_EVENT, LIVE, POST_EVENT) | 80 | yes | Vorlage im Gerüst mit `data-field="unterstuetzt"`; Partner der Stufe `supporter` mit `is_sponsored = false` (homepage-datenanker v1.5.2 §1.2, §2.1) |
| `story.areas_body` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | nur Standardseite |
| `story.areas_eyebrow` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `story.areas_headline` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | nur Standardseite |
| `story.celebration_body` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | nur Standardseite |
| `story.celebration_eyebrow` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | nur Standardseite |
| `story.celebration_headline` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | nur Standardseite |
| `tag_switcher.label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `tag_switcher.previous_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `tag_switcher.upcoming_label` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `tag_switcher.you_are_here` | frei | systemvorgabe | – | 80 | yes | Copy-Slot im Gerüst |
| `teaser.eyebrow` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | nur Standardseite |
| `teaser.headline` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | nur Standardseite |
| `turnier.body` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.date_open` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.empty_body` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `turnier.empty_title` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `turnier.eyebrow` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.feed_fallback_body` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.feed_fallback_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.full_page_cta` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.headline` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `turnier.highlights_empty` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.match_ended_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.match_live` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.matches_empty` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_kickoff` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_live` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_matches` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_participants` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_standings` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_standings_active` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_standings_open` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.panel_highlights_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.panel_live_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.panel_next_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.panel_standings_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.panel_ticker_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.sport_fallback` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.sport_football` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.sport_tennis` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.sport_watten` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.standings_empty` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.status_active` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_archived` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_cancelled` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_completed` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_draft` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_draw` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_registration` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_registration_closed` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `turnier.status_registration_open` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |
| `turnier.status_scheduled` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.team_open` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.ticker_empty` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.body` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.festival_day_label` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.festival_state_live` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.festival_state_past` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.festival_state_upcoming` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.headline` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `uebersicht.live_next_eyebrow` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.live_now` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.live_remaining` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.live_since` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.live_spotlight_eyebrow` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.post.body` | frei | standard | abschnitt.uebersicht (POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.post.headline` | frei | standard | abschnitt.uebersicht (POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.preview_highlight` | frei | standard | abschnitt.uebersicht (PRE_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.stats_guests` | frei | standard | abschnitt.uebersicht (POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.stats_photos` | frei | standard | abschnitt.uebersicht (POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.stats_program` | frei | standard | abschnitt.uebersicht (POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.up_next.pre` | frei | standard | abschnitt.uebersicht (PRE_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.up_next_live` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `wetter.LIVE.subtitle` | fest | standard | abschnitt.wetter (LIVE) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `wetter.LIVE.title` | fest | standard | abschnitt.wetter (LIVE) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `wetter.POST_EVENT.subtitle` | fest | standard | abschnitt.wetter (POST_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `wetter.POST_EVENT.title` | fest | standard | abschnitt.wetter (POST_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `wetter.PRE_EVENT.subtitle` | fest | standard | abschnitt.wetter (PRE_EVENT) | 600 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `wetter.PRE_EVENT.title` | fest | standard | abschnitt.wetter (PRE_EVENT) | 80 | no | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `wetter.body` | frei | planer | – | 600 | yes | Copy-Slot im Gerüst |
| `wetter.headline` | frei | planer | – | 80 | yes | Copy-Slot im Gerüst |

<!-- /gen:docs textschluessel -->

### Site plan

Site plans are event functionality, but their own action domain because of their scope. Read and simple write operations (`list`, `show`, `create`, `update`, `link`, `duplicate`) run directly; critical operations (`delete`, `unlink`, `export`, `illustrate`, `compose`) return a preview first, then `comvenio action confirm --preview-id … --confirmation-token=… --idempotency-key …`.

Planning date of a plan (v1.5 § 7, DEV only): `public_stand_date` in the `changes` of `cai.plan.04.update` sets a date `YYYY-MM-DD` up to today, `null` clears it; a later date is refused (`plan_stand_in_future`). The table plan then shows „Planungsstand TT.MM.JJJJ, Änderungen vorbehalten.“ The planning date is public. Do not set it to document a single acceptance or refusal of a club. The answer carries the fixed sentence in `notice`; the date counts as saved only after the plan is read back.

Tables refused with a fixed reason (fest-planungswarnungen v1, DEV only): `cai.plan.07.table_create_duplicate_update_delete` refuses with `CONFLICT` and a fixed reason, and nothing is changed: `table_occupied` (the table is taken already; release or replace it first), `table_occupation_changed` (taken differently meanwhile; reload), `table_two_parties` (after the change more than one party at the table: registration, club, person, guest or own group; a free name or logo does not count) and `table_number_taken` (another table of the same festival day in the same plan has this number). The number is checked only when `create` sets a `number` or `update` changes `number` or `plan_id`; `duplicate` sets no number.

```bash
comvenio action call cai.plan.01.list --input '{"event_id":"<event-id>"}'
comvenio action call cai.plan.03.create --input '{"event_id":"<event-id>","plan":{"name":"Hauptgelände"}}'
comvenio action call cai.plan.04.update --input '{"plan_id":"<plan-id>","changes":{"name":"Hauptgelände Nord"}}'
comvenio action call cai.plan.04.update --input '{"plan_id":"<plan-id>","changes":{"public_stand_date":"2026-12-09"}}'   # planning date, null clears
comvenio action call cai.plan.05.delete --input '{"plan_id":"<plan-id>"}'   # critical

comvenio action call cai.plan.06.zone_list_create_update_delete_link_unlink \
  --input '{"operation":"create","plan_id":"<plan-id>","zone":{"name":"Festzelt","length_m":20,"width_m":10}}'

comvenio action call cai.plan.07.table_create_duplicate_update_delete \
  --input '{"operation":"create","table":{"event_id":"<event-id>","capacity":8,"length_m":2.2,"width_m":0.8}}'

comvenio action call cai.plan.08.marker_create_update_delete \
  --input '{"operation":"create","marker":{"event_id":"<event-id>","marker_type":"parking","label":"Parken"}}'

comvenio action call cai.plan.09.guest_list_add_update_delete \
  --input '{"operation":"add","event_id":"<event-id>","guest":{"name":"Gastverein"}}'

comvenio action call cai.plan.10.detail --input '{"zone_id":"<zone-id>","detail_plan":{"name":"Zeltplan Detail"}}'
```

**Internal markers** (contract `event-lageplan-marker-sichtbarkeit` v1, DEV only; rule of 2026-12-11: internal zones and markers do not appear at all for other clubs and guests, neither name nor coordinates): `"is_public":false` in `marker` (`create`) or `changes` (`update`) makes a marker internal, for example a cash desk: `--input '{"operation":"update","marker_id":"<marker-id>","changes":{"is_public":false}}'`. Accounts of other clubs (also the assigned guest club) and guests do not see it at all; in the own club planners and current members see it. Only `true` or `false`; left out keeps the value, new markers are public. Before writing, the CLI checks that the service knows the field (`create`: plan aggregate with `marker_visibility`, `update`: the marker itself); otherwise `marker_visibility_unsupported` and nothing is written. The image export of the plan in the web app always shows the public form, without internal markers; `cai.plan.11.export` draws the same form (see below).


### Site plan as a picture, also as an AI picture

The CLI draws the site plan on your computer: the same view as "Als Bild teilen" in the web app, without the buttons of the map. It needs Chrome, Edge or Chromium for that; it opens no window and does not use your own browser profile. If the browser is in an unusual place, the environment variable `COMVENIO_BROWSER` names its path. Only what guests see is shown: internal areas and markers are missing for every role, and a plan guests cannot open yet is not available as a picture (`plan_not_public`). The sign-in needs `files.export` and `event.read`.

1. **Site plan as PNG or PDF:** `comvenio action call cai.plan.11.export --input '{"event_id":"<event-id>","format":"both"}' --out ./lageplan`. `format` is `png` (default), `pdf` or `both`; without `plan_id` you get every site plan of the event that guests see, at most 20 per call. The others are listed under `skipped`, with `cause`: `not_public` (guests cannot see it) or `over_limit` (export this plan on its own with `plan_id`). You can leave out areas (`hide_zone_ids`, also older ones from `legacy_areas`), markers (`hide_marker_ids`), tables (`hide_tables`) and names (`hide_labels`). The background stays empty; `"aerial_image":true` loads the aerial image from Esri, which then learns the IP address of your computer and the map section.
2. **Template for an AI picture:** `comvenio action call cai.plan.12.illustrate --input '{"event_id":"<event-id>","plan_id":"<plan-id>","style":"Wasserfarben, herbstlich"}' --out ./ki-bild`. **The CLI paints no picture, and the club has no AI costs.** The folder holds `vorlage.png` (the plan without names), `plan.json` (areas, markers and the place of each label), `auftrag.md` (the finished prompt with your style, in German) and `beschriften.json` (the input for step 4).
3. **Create the picture:** give `vorlage.png` and the text of `auftrag.md` to your own image model, for example to your assistant, and save the picture. What the model costs and where the template goes is up to your provider. The picture should have the same section and the same aspect ratio as the template, otherwise the labels are off.
4. **Put the labels on it:** `comvenio action call cai.plan.13.compose --input @beschriften.json --image ./festplatz.png --out ./fertig`, with the path of `beschriften.json` from step 2 (the answer there names the whole command). The names come from the site plan, not from the image model. The picture (PNG, JPEG or WebP up to 25 MB) stays on your computer. `"draw_lines":false` leaves out the lines to the place, `format` as in step 1.
5. **Look at it, then use it:** check the result and upload it if needed, as title picture with `cai.event.22.design_theme_and_asset_workflows` (`asset_upload`) or into the club storage with `cai.data.06.upload`.

Every run writes into a new subfolder and never overwrites a file; the answer names them under `files`. Without `--out` you only get the data, no file. If the plan changes between step 2 and step 4, start again with step 2.

### 3D site plan

A main plan with an image (not a detail plan, background and coordinates `image`) can show a 3D model as well: the public event page loads it only after the visitor taps, and the image stays the plan for everyone else. The action is released on DEV only for now and needs `manage_events` for the event, also to read.

1. Only once the rights to the model, images and logos exist, upload the model and images, each **public** in the event's context (the upload makes them reachable at once, before the confirmation in step 2): `comvenio action call cai.data.06.upload --file ./lageplan.glb --input '{"context_type":"event","context_id":"<event-id>","visibility":"public"}' --json`. The model is binary glTF 2.0 (`.glb`, at most 6 MiB), without animations, skins, extensions or external references, textures only as PNG or JPEG inside the model, at most 4096 pixels per side and, together with the day and night image, at most 32 megapixels. The day image must be the plan's image; a night image (PNG, JPEG or WebP) is optional.
2. Set the model (critical, preview first, then `comvenio action confirm`), best as a file: `comvenio action call cai.plan.14.model --input @model.json` with
   ```json
   {"operation":"set","plan_id":"<plan-id>","model":{
     "file_id":"<glb-file-id>","night_image_file_id":"<night-image-file-id>",
     "image_alt":"Festival ground from above: tent, bar and parking",
     "credits":[{"text":"Model: FF Beispiel"},{"text":"Advertisement: Brauerei Muster","url":"https://example.org"}],
     "rights_confirmed":true,
     "groups":[{"id":"food","name":"Food & drinks","color":"#c0392b"}],
     "points":[{"area_id":"<area-id>","group":"food","symbol":"bar","position":[14.6,22,12.4],"image":[42,61]}]}}
   ```
   Each point belongs to exactly one area of the event (`area_id`, at most 40 points, one per area); `position` is the position in metres as `[east, north, height]` (in the model x = east, y = height, z = −north; a point 22 m north and 12.4 m high is `[14.6,22,12.4]`), `image` the position on the image in percent from the top left (fallback without 3D). Optional: `group`, `symbol` (`zelt`, `glas`, `bar`, `wurst`, `besteck`, `watte`, `dosen`, `wc`, `info`), `view` (camera with `target`, `distance`, `azimuth`, `elevation`), `provisional`; on the model also `note`, `start_night`, `view` (`wide`, `tall`), `lights` (at most 8 as `[east, north, height, intensity]` in metres) and up to 6 groups.
3. Read: `--input '{"operation":"show","plan_id":"<plan-id>"}'`. `stale: true` means the plan's image was swapped or removed: the page shows no 3D until the model is set again. Remove (critical): `"operation":"remove"`; the page shows only the image again.

**Rules.**
- **Public files:** anyone can fetch the model and the images. Only public areas may be labelled or clearly recognisable; no names, house numbers, licence plates or recognisable people. Only points of public areas appear publicly; an internal area stays invisible on the page even if it has a point.
- **Rights:** with `rights_confirmed: true` you confirm that the rights to the model, images and logos exist. Comvenio stores who confirmed when and does not check the rights. Paid logos are named "Anzeige" (advertisement) in `credits`. At least one credit is required.
- **Cancelled or refused:** if `set` is not confirmed or is refused, the uploaded files stay public; delete them or make them non-public (see the next point).
- **Disputed file:** `remove` only takes the model off the page; the files stay public in the club storage until you delete them with `cai.data.07.delete` or make them non-public with `cai.data.10.visibility`.
- **Refusals** name the part: `plan_3d_invalid: model` (the model breaks a rule), `image` (image or pixel sum), `file` (file missing, not the club's or not public), `points` (points, groups, views), `text` (texts, credits, rights confirmation), `plan` (detail plan or plan without image); `plan_3d_too_large` (over 6 MiB).

### Seating plan in the festival tent (DEV only)

Contracts `event-festival-guest-clubs` v4, `event-festival-catering` v4 and `event-lageplan-3d` v2. The new actions `cai.plan.15.layout` and `cai.menu.12.allergen_review` are released on DEV only; the new fields of existing actions take effect once the services on the environment know them.

1. **Locality and flag slot of a guest club** (planner, in `changes` of `cai.event.29… "operation":"update"`): `"locality":"Altenstetten"` (town or district only, no street, no names of persons; `""` clears) and `"flag_slot":4` (slot 1 to 40 at the flag wall, `0` clears; only with a flag delegation and an acceptance). The guest club changes its locality via `respond` (`response.locality`), not the flag slot. Neither field is public. `mine` also shows the guest club its tables (`my_tables`).
2. **Honour places in front:** `"seat_front":true` per group in `cai.event.33… "operation":"set"`.
3. **Suggestion with rules:** `--input '{"operation":"suggest","event_id":"<day-id>","plan_id":"<plan-id>","rules":["patron_front","honor_front","bands_stage","flags_front","same_locality"],"release_inactive":true}'`. Without `rules` the service computes as before; `[]` is the rule mode without rules. The answer names `tier` and `split` per party, `rules_ignored` (e.g. `no_stage_marker`, `no_scale`) and under `release` the tables of cancelled parties that would become free (never those of a club that has not answered).
4. **Confirm, move, free** (critical, all or nothing): `confirm` with the same `rules` and `release_inactive` as the suggestion, plus `"release_table_ids":[…]` (from `release`) and `"vacate_table_ids":[…]` (a party's previous tables on this plan when it gets new ones in the same confirmation). `assignments` may then be empty. Pinned tables are refused (409).
5. **Layout:** `comvenio action call cai.plan.15.layout --input '{"operation":"show","plan_id":"<plan-id>"}'` shows the lock, the keep-clear areas and the pinned tables. `"operation":"lock"` locks the layout (its acceptance); `"operation":"unlock"` (critical) needs a `"reason"` (at most 200 characters, no personal data). `"operation":"pin"` with `table_id` and `pinned` pins a table (also on a locked plan); `"operation":"keep_clear"` with `zone_id` and `keep_clear` marks aisles and emergency exits (409 on a locked plan). The lock does not replace the approved seating and escape route plan.
6. **Inner model of the tent:** `cai.plan.14.model` also takes detail plans (scale required, `points` optional, no tables in the model). `show` lists the recognised nodes under `special_names` (`eingang`, `buehne`, `fahnenwand_<n>`, `schaenke`, `ausgabe` …). `"operation":"public_map"` shows the plan as visitors see it: `tent_area_id` (the tent's public area) and the tables in the public form: a released table (for example an own group with `public_on_map: true` or a guest club with `table_public: true`) carries its name in `assignment_label`, plus `logo_file_id` and `logo_credit`, and `is_reserved: false`; a table without release appears as "reserved" (`is_reserved: true`, `assignment_label: null`). `label` is always empty in public.
7. **Menu in the tent:** "sold out today" per item of an event card (critical, public, DEV only in this form): `cai.event.28… --input '{"operation":"sold_out","event_id":"<event-id>","event_menu_id":"<card-id>","menu_item_id":"<item-id>","sold_out":true}'` switches exactly this item off, `"sold_out":false` on again; the other items of the card stay as they are, including what the counter staff just switched. The answer names `event_menu_id`, `menu_item_id`, `sold_out` and the card's new `version`. The CLI no longer sets a whole list. `pruefung_nicht_moeglich` means nothing was written, the permission check was not possible just now; send again later. If the answer after switching does not have this form, the CLI reports `SAVED_RESPONSE_UNREADABLE` with the card's id: it is switched, do not repeat. What visitors see: `cai.event.38… "operation":"menus"` with `age_group`, `deposit`, `allergens_confirmed` and `sold_out` per item. Deposit and allergen review: see [Menus](speisekarten.md).
   Once the festival is merged, "sold out today" is per festival day: `"day_event_id":"<day-id>"` in the same call (needed for a card of the festival, otherwise `area_day_tag_noetig`; for a day card it is its own day). The answer then also names `day_event_id`; if it is missing although a day was sent, the CLI reports `SAVED_RESPONSE_UNREADABLE`, because an older service might have switched the whole card. Which cards an area shows on a festival day is set by the card rule: `"operation":"day_rule","event_id":"<day-id>","event_area_id":"<area-id>","mode":"wie_fest|eigene|keine"` (critical, public, with confirmation) and `day_rule_reset` (back to `wie_fest`); the answer names `mode`, `gesetzt`, `aktiv` and the effective cards (`karten`). Read without writing: `day_rule_show` with `event_id` = festival, `event_area_id` and optional `day_event_id` shows the same form. `assign` on a festival day takes `event_id` = the day and the area of the festival. `area_day_karte_nicht_am_tag` means: the card does not apply on that day (rule `eigene` or `keine`, or the area is not active there).

### Surroundings, parade, festival rules and table cloths (DEV only)

Contracts `event-lageplan-3d` v3, `event-festival-public-sections` v3 and `event-festival-guest-clubs` v5. The new actions `cai.plan.16.surroundings` and `cai.event.40.festival_roles` are released on DEV only; the new fields of existing actions take effect once the services know them on the environment. On an older service the CLI never writes half of a change: it says so and leaves the fields out (see below).

1. **Surroundings of a main plan** (`cai.plan.16.surroundings`): places (parking, entrances, bus stops, street names, assembly point, waypoints), ways (`car`, `foot`, at most one `parade`, at most one `einzug`), a legend, one surroundings image as the map ground, and surface images for nodes `flaeche_<id>` of the model. Everything in metres in the frame of the model (`[east, north]`, on the festival ground `[east, north, height]`).
   ```bash
   comvenio action call cai.plan.16.surroundings --input '{"operation":"show","plan_id":"<plan-id>"}' --json
   comvenio action call cai.plan.16.surroundings --input @surroundings.json --json   # set, see below
   ```
   - Way kind `einzug` (event-lageplan-3d v4 § 4.2): the way from the assembly place on the festival ground to the tent entrance; only visible while a programme item of the kind "Einzug" is running. 2 to 100 points `[east, north]`, at most one way with `kind: einzug` per plan (else `plan_surroundings_invalid: ways`); it is never drawn in the surroundings, is not in their legend and alone does not create a stage "Anfahrt & Parken". Without this way the festival page only shows the text "Einzug läuft (laut Plan)".
   - `show` returns `surroundings`, the `etag`, the **review** (`durchsicht`: every public text and image) and **warnings**: `parade_plan_not_linked` (the plan has a parade way, but `parade_route.map_plan_id` points elsewhere), `polyline_hides_plan_route` (the sketch from `polyline` then does not show), `start_end_text_far_apart` (equal texts for start and end, but more than 5 m apart in the plan), `surface_node_missing` (a surface node is missing in the current model). While nothing is set, `surroundings: null` is returned.
   - `set` (critical, public) replaces the whole surroundings: `{"operation":"set","plan_id":"<plan-id>","create":true,"surroundings":{…}}` for the first set, otherwise `"expected_etag":"<etag from show>"`. The body has `rights_confirmed: true`, `credits` (1 to 5; official geodata with its licence, OpenStreetMap as "© OpenStreetMap contributors" with a link), optional `image` (`file_id`, `frame` `[west, south, east, north]`, `alt`), `places` (at most 60 in the surroundings and 20 on the festival ground), `ways` (at most 12), `legend` (at most 8) and `surfaces` (at most 12; a surface for a performer needs `credit`). The contract's confirmation sentence is shown word for word (in German) in the preview; you confirm it with `confirm`.
   - `remove` (critical) needs `expected_etag`. The image files stay in the club storage.
   - **No home addresses, no house numbers, no names or images of persons, no internal places, no advertising, no crests or names of guest clubs.** Parade, parking and entrances live in the data only, not in the image. Draw ways and places yourself; do not copy geometries from OpenStreetMap.
   - A service without this function answers `surroundings_unknown_service`; nothing is written.
2. **Replacing the model while surroundings are set:** `cai.plan.14.model set` asks for `"origin_unchanged":true` as the confirmation that the new model has the same origin and north (`surroundings_origin_unconfirmed` otherwise). `show` names `surface_nodes` and, when a name lost its consent, `persons_withheld` with the task to make the model file non-public. `model_persons` (up to 6 festival roles whose names are in the file) is refused for now: `plan_3d_invalid: persons_unavailable`, because the service cannot yet lock the model file itself when a consent is withdrawn. Set the model without names then.
3. **Parade with flag and persons** (`cai.event.30… set`): per group `"flag":true` and `"role_ids":["<festival-role-id>"]` (at most 4, roles of this festival). **Leaving out keeps:** whoever does not name the fields deletes nothing. The answer names in `carryover_lost` the positions whose stored flag or persons could not be carried over when replacing. **No person names in the group name:** names come only through festival roles with consent for the parade. If the service does not know flag and persons yet, the CLI does not send them and says so in `notice` ("Aufstellung gespeichert; Fahne und Personen nicht gespeichert (Dienst zu alt).": parade saved, flag and persons not saved, service too old).
4. **Festival roles with consent per purpose** (`cai.event.40.festival_roles`): `get` returns the roles with `consent_parade` (naming in the public parade) and `consent_plan` (naming in the 3D plan, a downloadable file; copies cannot be recalled after a withdrawal) and the `version`. `set` (critical) replaces the whole list, roles not named are removed; send the `member_id` from `get`, otherwise the link is dropped. A purpose is set only with its own time and text version (`consent_parade_at`, `consent_parade_text_version`, `consent_plan_at`, `consent_plan_text_version`) whose text names the purpose. A missing field keeps the value; `false` withdraws, time and version of the grant stay as proof. In the public parade only `public_basis: "consent"` counts.
5. **Start, end and festival rules in the festival profile** (`cai.event.31… profile_set`): in `parade_route` `start_text` and `end_text` (up to 120 characters each; streets and public places, no private addresses; `""` or `null` clears; they need `day_event_id`, `start_at`, `map_plan_id`, `polyline` or `assembly_text`), `map_plan_id` (a main plan of the festival itself) and `festordnung`: `{"status":"published","scope_text":"Festival grounds and tent","rules":[{"kind":"gebot","title":"Consideration","text":"…","sort_order":1}]}` (`gebot` is a rule to follow, `verbot` a prohibition; at most 40 entries; `draft` stays unpublished; `null` removes it). No persons and no phone numbers of individuals; the rules are no condition of admission. The CLI sends the new fields only when you name them and checks the echo (`field_not_saved` when a field does not arrive).
6. **Review before the first switch:** `cai.event.31… {"operation":"profile","event_id":"<festival-id>","durchsicht":true}` lists all public free texts of profile and parade (motto, greetings, travel, questions, chronicle, start and end, festival rules, group names). Existing group names and texts may contain names; the club checks them.
7. **Table cloth colour of the guest club** (`cai.event.29… respond`): `"response":{"accept":true,"cloth_color":"#a1b2c3"}`; `""` resets to the club colour. For invited clubs only the guest club sets it; for a club entered by hand the festival lead sets it with `"operation":"update"` and `"changes":{"cloth_color":"#a1b2c3"}`. The default is the club colour (`club_color` in `mine`); `list` shows the host `effective_cloth_color`. If the own invitation shows no `club_color` (older service), the CLI does not send the colour and says so (`cloth_notice`); accepting or declining goes through anyway.
8. **Refusals:** `plan_surroundings_invalid: <part>` with `places`, `ways`, `legend`, `text`, `credits`, `image`, `surfaces` or `plan` (detail plan); `surroundings_version_conflict` (read again), `parade_role_not_in_festival`, `parade_route_without_anchor`, `cloth_color_invalid`.

### Sponsor surfaces in the 3D plan (DEV only)

Contract `event-lageplan-3d` v3.2. The club assigns sponsors and partners of its festival (root and days) to the empty surfaces `flaeche_<id>` of the model. The logo appears in the public 3D plan with a marking below it: "Sponsor" for a link with `is_sponsored` (fixed), otherwise the festival's text `sponsoren.unterstuetzt` for the tier `supporter` or `lageplan.flaeche.<tier>` (default "Sponsor", set with `cai.event.23`).

```bash
comvenio action call cai.plan.17.surfaces --input '{"operation":"show","plan_id":"<plan-id>"}' --json
comvenio action call cai.plan.17.surfaces --input '{"operation":"set","plan_id":"<plan-id>","surfaces":[{"node":"flaeche_dach_1","sponsor_link_id":"<link-id>"}],"rights_confirmed":true,"expected_etag":"<etag from show>"}' --json
```

- `show` names the nodes of the model and, per assigned surface, link, tier, `is_sponsored` and the marking.
- `set` replaces the whole list, needs `rights_confirmed: true` (the confirmation is quoted in the preview) and the `etag` from `show`. An own image instead of the profile logo goes as `file_id` (public club file, at most 2048 × 2048).
- Only links of this festival and club; otherwise `plan_surfaces_invalid: sponsor`. A node the model lacks or the surroundings already use: `plan_surfaces_invalid: node`. Changed meanwhile: `surfaces_version_conflict`.

### Setting festival roles freely (DEV only)

Contract `festival-roles` v1. Festival roles can be set freely per festival: label, plural, order, short label, symbol and a line in the festival header. There are no fixed mandatory roles, and Comvenio interprets no label. **Festival roles grant no rights.** Whoever is to plan needs a role in the club.

1. **Types of the festival** (`cai.event.42.festival_role_types`):
   ```bash
   comvenio action call cai.event.42.festival_role_types --input '{"operation":"get","event_id":"<festival-id>"}' --json
   comvenio action call cai.event.42.festival_role_types --input '{"operation":"suggestions","event_id":"<festival-id>"}' --json
   comvenio action call cai.event.42.festival_role_types --input '{"operation":"set","event_id":"<festival-id>","version":"<version from get>","types":[{"label":"Festfrau","label_plural":"Festfrauen","icon":"ribbon","sort_order":0},{"label":"Schirmherr","head_text":"Schirmherrschaft","icon":"shield","sort_order":1}]}' --json
   ```
   - `get` returns the types with `person_count` and `consented_person_count` and the `version`. This version covers types **and** persons together: after a `set` of the types, read `cai.event.40 get` again first.
   - `set` (critical, public) replaces the whole list. Send an existing type with its `id` from `get`, otherwise it is removed; a type that still has persons is refused (`festival_role_type_has_persons`). Fields: `label` (1 to 60 characters, required), `label_plural`, `head_text` (up to 60 each), `short_label` (up to 4), `icon` (`crown`, `star`, `flag`, `shield`, `ribbon`, `heart`, `wreath`, `music`, `mug`, `target`, `person`), `sort_order`, `source_template_id`. At most 40 types, at most three with `head_text`; each label once per festival; no line breaks.
   - **Renaming and changing the type take effect at once**, also for persons with consent: no further question, the consents stay. The club is responsible for the new label; every change is logged with old and new value.
   - **Labels name a role, never a person** ("Festfrau", not "Festfrau Carolin"). `{"operation":"get","event_id":"<festival-id>","durchsicht":true}` lists label, plural, header line and short label of every type with consented persons for review; the same entries appear in `cai.event.31… "operation":"profile","durchsicht":true`.
   - `suggestions` returns the club's templates (`club`) and Comvenio's proposals (`platform`). Nothing is taken over by itself: send the chosen entries with `set`.
2. **Templates of the club:** `{"operation":"templates_get"}` and `{"operation":"templates_set","version":"<version>","templates":[{"label":"Festfrau","label_plural":"Festfrauen","sort_order":0}]}` (critical). They always apply to the signed-in club; there is no other `club_id`. Templates are proposals only: a change affects no existing festival. No persons and no names in templates. This needs the planning right club-wide, not only in one department.
3. **Persons** (`cai.event.40.festival_roles`): `get` also returns `role_type_id` and `role_label` (the label of the type) per person. `set` names the type with `role_type_id`; `role` (the old keys) remains for older callers only. An existing person without both fields keeps its type; a new one needs one. If `set` changes the name or the member of an existing row, it counts as a new person: the preview says "Neue Person: Einwilligungen bitte neu erfassen.", basis and consents are reset and recorded again in a separate, later `set`. This also applies to a mere spelling correction.
4. **Older state:** If Comvenio does not know the types here yet, the CLI says "Festrollen-Arten nicht verfügbar (Dienst zu alt)." and writes nothing (`festival_role_types_unavailable`). A `cai.event.40 set` with `role_type_id` ends the same way; only persons with an old `role` go through.
5. **Refusals:** `festival_role_type_has_persons`, `festival_role_types_unavailable`, "Jemand hat die Liste inzwischen geändert – bitte neu laden" (read again), "Diese Festrolle gibt es schon", "Höchstens drei Festrollen im Festkopf", "Festrolle gehört nicht zu diesem Fest", "Bitte eine Festrolle wählen" (see [error patterns](fehlerbilder.md)).

### Enter guest clubs by hand, invite by letter, keep seats free

Contract `event-festival-guest-clubs` v6.1. If the festival service does not know one of the fields yet, the CLI says "Dienst zu alt" (service too old, `guest_service_too_old`) before writing and writes nothing. If a sent field is missing from the answer of the service, it reports `FIELD_NOT_SAVED`.

1. **Enter a club by hand** (`enter`, critical): for a club that accepted by phone or in person. It is on the list as accepted afterwards. No e-mail, no notification and no code goes out, and the club is not named in public by this. Only `external_club_name` is required:

   ```bash
   comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"enter","event_id":"<festival-id>","guest_club":{"external_club_name":"Trachtenverein Musterdorf","locality":"Musterdorf","attendee_count":24,"reserved_seats":30,"flag_delegation":true}}' --json
   ```

   Further fields: `flag_slot`, `band_name`, `arrival_at`, `day_arrivals`, `arrival_mode`, `bus_count`, `contact_name`, `contact_phone`, `notes`, `cloth_color` and `role`. The fields of an invitation (mail address, deadline, source of the address) do not exist here.
2. **Invite by letter** (`invite` with `"delivery":"letter"`, critical): `external_club_name`, `response_deadline` and `address_source` are required. The club is on the list as invited afterwards. The festival lead creates the letter with its code in the planner of the website; the CLI gives out no code.

   ```bash
   comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"invite","event_id":"<festival-id>","guest_club":{"delivery":"letter","external_club_name":"Schützenverein Musterdorf","address_source":"club_website","response_deadline":"2027-05-01T12:00:00+02:00"}}' --json
   ```

3. **Keep seats free** (`reserved_seats`, 1 to 2000, in `enter`, `invite` and in `changes` of `update`): the table suggestion keeps this many seats free for the club. It counts the larger one of `attendee_count` and `reserved_seats`; `list` names it as `seats_needed`. `null` in `update` takes the number back. Fewer seats than reported persons are refused (`reserved_below_reported`). Only the festival lead sees the number, not the guest club.
4. **The same name:** if a club with this name and town is already on the list, Comvenio refuses and names the id of that row (`guest_club_exists (Gastverein: …)`). `locality` tells another club of the same name apart, or `"allow_same_name":true` creates it on purpose.
5. **Rename** (`"operation":"update"`, `"changes":{"club_name":"…"}`): for clubs without a Comvenio account. The table guest and the parade take over the name. The name of a Comvenio club comes from its account (`comvenio_club_name`).
6. **Name in public** (only for clubs entered by hand; with a confirmation): `"table_public":true` shows the name on the public seating plan, `"public_consent":true` on the public festival page, at most until 90 days after the festival. Both need `"club_agreed":true`: with it you confirm that the club agrees. Switching off with `false` is possible at any time and without a confirmation. An invited club decides for itself (`guest_decides`).

   ```bash
   comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"update","event_id":"<festival-id>","guest_club_id":"<guest-club-id>","changes":{"table_public":true,"club_agreed":true}}' --json
   ```

7. **What changed:** the answer of `update` names in `changed` the fields that differ after the write. If the list is empty, `change_hint` says that nothing changed.
8. **Who entered something:** `list` names in `entry_marks` the side for each field (`host` festival lead, `guest` guest club) and the time, no person.

### Guest clubs by QR: the planner side (DEV only)

Contracts `event-festival-guest-clubs` v6, `event-festival-public-sections` v4, `event-festival-catering` v4.2 and `event-lageplan-3d` v5. A guest club without a Comvenio account gets its own club page with a code from a letter or mail. **The CLI never handles codes:** no letter code, no route with the guest club's code, no code in any output. The letter is made only in the web planner.

1. **Capabilities first** (`cai.event.29… capabilities`): `{"operation":"capabilities","event_id":"<festival-id>"}` names `guest_clubs`, `public_sections`, `catering`, `lageplan` (each a version or `null`) and `view_codes_enabled`. Before writing any of the following the CLI reads them itself; if Comvenio does not report the version, it says "Dienst zu alt" (service too old) and writes nothing (`guest_service_too_old`).
2. **Lock a code without cancelling** (`lock_code`, critical): `{"operation":"lock_code","event_id":"<festival-id>","guest_club_id":"<id>","include_view_codes":true}`. Afterwards the code can only end consents; with `include_view_codes` (default `true`) the view codes end too. Invitation, answer, orders, tables and parade stay. A new code comes only by sending the mail again (`resend`) or a letter in the planner. Without `version` the CLI writes on the version of the row it has just read.
3. **View codes:** `view_codes_summary` returns only `active` and `revoked`; `revoke_view_codes` (critical) locks all view codes of the guest club, its own code stays.
4. **Linking to a Comvenio club:** `link_requests` lists the requests with target club and state; `link_request_decide` (critical) with `"decision":"approve"` or `"reject"`. Approving does not change the invitation yet: the guest club completes the link itself with its code (not in the CLI).
5. **Settings for guests** (`guest_settings_get`, `guest_settings_set`): the host's contact for guest clubs and a note on the other festival days, never public.
   ```bash
   comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"guest_settings_set","event_id":"<festival-id>","version":"<version from guest_settings_get>","settings":{"contact_kind":"function","contact_label":"Festbüro","contact_phone":"+49 …","contact_onsite_text":"Zelteingang links"}}' --json
   ```
   A missing key keeps the value; `""` clears it. Contact data needs `contact_kind`: `function` (the club's function contact) or `person_consented` (the named person has consented, also to being shown to guest clubs). The label carries no phone number. If the answer does not show a sent value, it counts as not saved (`FIELD_NOT_SAVED`).
6. **Programme for guest clubs** (`guest_program_get`, `guest_program_set`, critical, replaces everything with `version`): `notes` are notes at public programme items (`program_item_id`, `audience`, `note`), `items` own programme items (`day_event_id`, `start_time` with time zone, `title`, `audience`, …). `audience`: `all_guest_clubs`, `flag_delegations` or `guest_clubs` with `guest_club_ids`. Not public; no names of persons.
7. **Guest surroundings of a plan** (`guest_surroundings_get`, `guest_surroundings_set`, `guest_surroundings_delete`): guest places (`bus_stop`, `bus_parking`, `parking`, `assembly`, `entrance`, `footpath`, `info`; at most 10) and guest ways (`foot`, `car`; at most 4, only with at least one place) of a main plan of the festival or of a festival day. `set` (critical) needs `"rights_confirmed":true` with the sentence "Die Rechte an Karte und Angaben liegen vor. Die Nutzung der genannten Flächen und Wege durch Gastvereine ist mit den Berechtigten abgestimmt."; without `version` it creates (`If-None-Match: *`), otherwise it replaces the version read. No club or person names. The public surroundings (`cai.plan.16`) stay untouched.
8. **Parade** (`cai.event.30… set`): per group `assembly_at` (assembly time with time zone), `assembly_plan_id` and `assembly_place_id` (always together; a place of kind `assembly` in the parade's plan). Leaving out keeps, `null` clears. Not public: only the guest club itself sees them. If a stored group with an assembly time or place is missing, Comvenio refuses until `confirm_drop_assembly_group_ids` names exactly these groups (`parade_assembly_dropped (Positionen: …)`); likewise if the values belong to another group after a reorder (`parade_assembly_other_group (Positionen: …)`). If sent fields are missing in the answer, the CLI reports "not saved" with field and position (such as `assembly_at_position_3`).
9. **Meals** (`cai.event.32… set`): per meal `service_area_id` (an area of the same festival day), `service_until` and `guest_note` (pick-up and procedure only, no prices); plus `confirm_drop_meal_ids` for meals with these fields that may go (otherwise `meal_service_lost (Mahlzeiten: …)`). Leaving out keeps, `null` clears. Not public: only accepted guest clubs see them.
10. **Refusals:** `guest_service_too_old`, `guest_plan_not_in_festival`, `parade_assembly_other_group`, `parade_assembly_dropped`, `meal_service_lost`, `guest_surroundings_ids_taken`, `guest_surroundings_main_plan_only` (see [error patterns](fehlerbilder.md)).

## Examples

Event object on create (the `event` field of `cai.event.03.create`):

```json
{
  "department_id": "<department-id>",
  "title": "Sommerfest",
  "event_type": "party",
  "visibility_scope": "public",
  "organizer_type": "member",
  "start_time": "2026-08-15T16:00:00+02:00",
  "end_time": "2026-08-16T01:00:00+02:00",
  "description": "Sommerfest am Vereinsheim",
  "location": "Vereinsheim",
  "event_complexity": "simple"
}
```

Additional fields include `organizer_member_id`, `external_name`, `external_email`, `has_protocol_support`, `has_counter_support`, `has_purchase_support` and `feature_profile`. `status` can only be set on update.

Several areas in one call (`cai.event.09…`, `operation=bulk`, critical):

```json
{
  "operation": "bulk",
  "event_id": "<event-id>",
  "areas": [
    {"name": "Bühne", "is_public": true, "area_category": "stage"},
    {"name": "Bar", "is_public": true, "area_category": "bar"}
  ]
}
```

Area lead (`lead` field):

```json
{"member_id": "<member-id>", "title": "Bereichsleitung", "is_default": true}
```

Program item (`item` field of `cai.event.13…`, `operation=add`):

```json
{
  "area_id": "<area-id>",
  "title": "Live-Musik",
  "description": "Band auf der Hauptbühne",
  "start_time": "2026-08-15T18:00:00+02:00",
  "end_time": "2026-08-15T20:00:00+02:00",
  "time_label": "Sa ab 18 Uhr",
  "icon": "Music",
  "image_file_id": "<file-id>",
  "sort_order": 20
}
```

Changing the order (`item_ids` holds the new sort order):

```json
{"operation": "reorder", "event_id": "<event-id>", "item_ids": ["<program-item-1>", "<program-item-2>"]}
```

Contact (`contact` field):

```json
{
  "area_id": "<area-id>",
  "name": "Max Mustermann",
  "role": "Technik",
  "phone": "+49...",
  "email": "max@example.org",
  "visibility": "members"
}
```

Resource payload — `operation=add` adds, `operation=set` replaces the whole set:

```json
{
  "operation": "set",
  "event_id": "<event-id>",
  "resources": [
    {"target_type": "room", "target_id": "<room-id>"},
    {"target_type": "object", "target_id": "<object-id>"}
  ]
}
```

Inviting groups, departments or organizational groups:

```json
{"operation": "member_add_groups", "event_id": "<event-id>", "group_ids": ["<group-id>"]}
```

Inviting a Comvenio club:

```json
{
  "operation": "club_add",
  "event_id": "<event-id>",
  "invited_club_id": "<club-id>",
  "invitation_type": "public",
  "message": "Wir freuen uns auf euch."
}
```

Inviting an external club by e-mail (critical):

```json
{
  "operation": "club_external",
  "event_id": "<event-id>",
  "external_email": "kontakt@example.org",
  "external_club_name": "Dartfreunde Beispiel",
  "external_contact_name": "Erika Beispiel",
  "invitation_type": "public",
  "message": "Einladung zum Turnier"
}
```

Manual registration:

```json
{
  "operation": "add",
  "event_id": "<event-id>",
  "registration": {
    "participant_count": 3,
    "notes": "Kommt gegen 18 Uhr"
  }
}
```

Admin correction of a registration (critical):

```json
{"operation": "adjust", "registration_id": "<registration-id>", "participant_count": 10, "reason": "Helfer ohne Online-Anmeldung"}
```

Setting an event theme:

```json
{
  "operation": "theme_set",
  "event_id": "<event-id>",
  "theme": {
    "name": "Festdesign",
    "base_brief": "Festlich, Tracht, Abendstimmung",
    "css_vars": {"primary": "#123456", "accent": "#f59e0b", "font_heading": "Inter"},
    "mood_tags": ["festlich"]
  }
}
```

Public-hub copy is merged per key:

```json
{"operation": "set", "event_id": "<event-id>", "values": {"hero.subtitle": "Vereinsfest", "programm.headline.LIVE": "Unser Programm"}}
```

Creating an external team synchronization:

```json
{"operation": "add", "sync": {"provider_id": "nuliga_tennis", "external_club_id": "<provider-club-id>", "active": true}}
```

Site plan zone:

```json
{"operation": "create", "plan_id": "<plan-id>", "zone": {"name": "Festzelt", "length_m": 20, "width_m": 10}}
```

### Links to other areas

| Task | Where |
|---|---|
| Upload files/gallery | separate "Files" article |
| Link a file as flyer/cover image at the business level | `cai.event.16…`, `operation=add` |
| Sponsor master data and contracts | separate "Sponsoring" article |
| Assign a sponsor to an event | `cai.event.18…`, `operation=link_add` |
| Manage rooms, buildings and objects | separate "Bookings and objects" article |
| Confirm or reject bookings | separate "Bookings and objects" article |
| Link a resource to an event | `cai.event.15…` |
| Tasks and shifts | separate "Tasks" article, on the area's context |
| Menus | separate "Menus" article |
| Assign a menu to an event area | `cai.event.28.menu_list_assign_unassign` |
| Site plan | `cai.plan…` |

### Deliberately not mirrored

| Area | Reason |
|---|---|
| Changing system-wide copy defaults | Platform administration, not club management. |
| Purely public share, public-hub and form pages | They do not manage the club; admin functions have their own actions. |
| Calendar subscriptions | The sign-in contract is not yet built for this path. Do not bypass it with a direct call. |
| Legacy site-plan view | Replaced by the current `plan` domain. |

## Concepts and how they connect

- **Event** — A concrete date.
- **Template** — An event with `is_template=true` that does not count as a concrete date.
- **Recurring date** — `RECURRING` + `AUTO`, for example a weekly training session.
- **Yearly event** — `YEARLY_TEMPLATE` + `MANUAL`; the next concrete date is deliberately planned.
- **Standing event** — Umbrella term for recurring dates and yearly events.
- **Parent event** — A multi-day overall festival (`event_complexity=multi_day`); it must be public.
- **Child event** — One concrete festival day under a parent event.
- **Default area** — An automatically created general area of an event; must not be deleted.
- **EventArea** — A real work area such as stage, bar or kitchen.
- **Attachment** — The business-level link of an existing file, news or menu record to an event.
- **Series** — the rule by which recurring dates arise from a template (RRULE in `rrule`, such as
  `FREQ=WEEKLY;BYDAY=WE`). A series itself is not a date; only `materialize` creates the concrete
  events for a time range.
- **Area** — umbrella term for default area and EventArea: the place within an event where
  members are assigned, leads are named and notes are kept.

Key values: `event_type` (`party`, `meeting`, `excursion`, `training`, `competition`, `other`) ·
`visibility_scope` (`public`, `member`, `private`, `department`, `invite_only`) ·
`status` (`draft`, `planned`, `confirmed`, `archived`, `cancelled` — there is no `published` status) ·
`organizer_type` (`member`, `external`) · `event_complexity` (`simple`, `multi_day`) ·
`invitation_status` (`invited`, `accepted`, `rejected`, `waitlist`) ·
`club_invitation_status` (`pending`, `accepted`, `declined`, `cancelled`) ·
`resource_target` (`object`, `room`, `building`).

How they connect: template → series → materialized dates; a parent event bundles child events,
and every event carries its areas, programme, invitations and registrations.

Distinction: a **tournament** is not an event. It is created in the article "Tournaments" as an
execution of a tournament series and can optionally be linked to a date. A **meeting** with
minutes, agenda and resolutions does not belong here either but to the article "Meetings"; it
hangs on a concrete event date, but its content lives in the minutes.

## Frequently asked questions

**Is a template already a date?**
No. A template (`is_template=true`) describes what a date should look like. Dates only arise from a
series with `materialize` or as a single event with `cai.event.03.create`.

**Why is there no `published` status?**
There is none. Publishing (`cai.event.05.publish`) sets `status=confirmed`; with `make_public=true`
the event also becomes public (`visibility_scope=public`).

**Where do I add the programme of a multi-day festival?**
On the respective child event, i.e. the festival day. The festival page shows the programmes of all
published festival days in day order as the festival's programme; items on the parent event itself do
not appear there once the festival has days.

**Is a tournament an event with `event_type=competition`?**
No. Tournaments are managed through the `tournament` actions as an execution of a tournament
series. A date with `event_type=competition` is only a calendar entry; a tournament execution can
be linked to such a date.

**May I delete the default area?**
No. It is created automatically with every event and stays; your own areas such as stage or bar
are added as EventArea.

## How it works in the web app

<!-- gen:docs web-app -->

The descriptions below come from the German interface specifications and quote the labels as the web app shows them.

### Abschnitt „Dabei sein"

Purpose: Sich anmelden — offen für alle oder nur mit Einladung.

- Ändern der Zahl der Begleitpersonen → setzt, wie viele mitkommen
- Klick auf die Anmeldung → meldet an — mit Begleitpersonen und, falls vorhanden, dem Einladungsmerkmal

### Abschnitt „Auf dem Fest"

Purpose: Was gibt es auf dem Gelände — Bühnen, Stände, Treffpunkte?

- Klick auf eine Bereichskarte → öffnet die Bereichsseite (leads to: „Bereich (öffentlich)“)

### Abschnitt „Momente"

Purpose: Was Gäste vom Fest zeigen und erzählen.

- Klick auf den Beitragsknopf → öffnet die Eingabe für einen Gästebeitrag

### Abschnitt „Galerie"

Purpose: Die Bilder vom Fest.

- Klick auf ein Bild → öffnet die Grossansicht

### Abschnitt „Geländeplan"

Purpose: Wo ist was — und wo sitze ich?

- Wahl eines Plans → zeigt diesen Plan
- Klick auf eine Zone mit eigenem Detailplan → zeigt den Detailplan dieser Zone
- Wahl eines Gastes in der Suche → hebt dessen Zone hervor und markiert die zugehörigen Tische

### Abschnitt „Aktuelles"

Purpose: Was gibt es Neues zur Veranstaltung?

- Klick auf eine Beitragskarte → klappt den vollen Text auf

### Abschnitt „Programm"

Purpose: Was findet wann statt?

- Klick auf einen Programmpunkt → öffnet die Einzelheiten — Beschreibung und Partner
- Klick auf den Verweis eines Programmpunkts → führt zum hinterlegten Ziel (leads to: wechselnd)

### Abschnitt „Entdecken"

Purpose: Der Einstieg: Was läuft gerade, was kommt gleich, und — bei einem Fest — welche Tage gibt es?

- Klick auf einen Festtag → öffnet die öffentliche Seite dieses Tages (leads to: „Öffentlicher Event-Hub“)

### Planer — Arbeitsplatz eines Bereichs

Purpose: Kein eigener Abschnitt der Schiene, sondern eine Ebene tiefer: Wer in „Bereiche" einen Arbeitsort öffnet, landet hier. Einbettung an genau einer Stelle — PlannerBereichePage.tsx:423.

- der Knopf „Zurück zu Bereiche-Liste" → schliesst den Arbeitsplatz und zeigt wieder die Bereichsliste
- ein Eintrag der Schiene → wechselt den Inhalt rechts; die Wahl liegt beim Aufrufer
- „Speichern" → schreibt den Bereich; Zeiten nur, wenn er öffentlich ist, sonst werden beide auf leer gesetzt
- „Lösch-Job starten" im rot umrandeten Block → reicht den Bereich an den Aufrufer weiter, der den Auftrag stellt
- „Hinzufügen" nach Wahl eines Mitglieds → legt die Leitung an; die erste wird automatisch hauptverantwortlich
- „Als Haupt setzen" an einer Zeile → macht diese Leitung zur hauptverantwortlichen
- das Papierkorb-Zeichen → entfernt die Leitung ohne Rückfrage
- „Zuweisen" → weist das gewählte Mitglied dem Bereich zu
- das Papierkorb-Zeichen → hebt die Zuweisung auf, ohne Rückfrage
- „Neue Person" — oder der Eintrag im leeren Suchergebnis („Keine passende Person — lege unten eine neue an.") → öffnet einen Dialog „Neue Person anlegen"; nach dem Anlegen wird die Person sofort diesem Bereich zugewiesen

### Planer — Bereich: Live-Feed

Purpose: Kurze Meldungen während des Fests, die zu diesem einen Arbeitsort gehören — „Bier alle", „Auftritt verschiebt sich um zwanzig Minuten". Es ist kein Beitragswesen, sondern ein Funkkanal.

- eines der Merkzeichen über dem Feld → ordnet die Meldung einer Art zu (Voreinstellung „info")
- der Schalter neben den Kategorien → die Meldung wird beim Absenden gleich angepinnt
- „Senden" → schreibt die Meldung in den Kanal und leert das Feld
- das Pin-Zeichen an einer Meldung → pinnt sie an oder löst den Pin
- das Papierkorb-Zeichen → entfernt die Meldung ohne Rückfrage

### Planer — Bereich: Titelbild, Flyer und Galerie

Purpose: Alles Bildmaterial, das nur zu diesem Arbeitsort gehört: ein Titelbild, beliebig viele Flyer (auch PDF) und die Galerie. Je Datei wird hier entschieden, ob sie im öffentlichen Hub erscheint.

- „Alle teilen" → öffnet die Bereichsauswahl für Titelbild und alle Flyer zusammen
- der Knopf am Titelbild, oder eine Datei darauf ziehen → ersetzt das bisherige Titelbild
- der Teilen-Knopf am Titelbild → öffnet die Bereichsauswahl für dieses eine Bild
- das Augen-Symbol → schaltet zwischen öffentlich und privat
- das Papierkorb-Symbol → fragt nach und entfernt das Bild dann unwiderruflich
- „Von diesem Bereich lösen" → nimmt dieses Bild aus diesem Bereich heraus, ohne es zu löschen
- der Knopf oder Ziehen auf die Ablage → lädt eine oder mehrere Dateien; die Bereichsfrage kommt auch hier vorher
- das Teilen-Symbol an einer Kachel → öffnet die Auswahl der anderen Bereiche; nach dem Bestätigen gilt der Flyer auch dort
- „Alle teilen" im Kopf der Flyer-Ablage → wendet sämtliche Flyer auf die gewählten Bereiche an
- das Augen-Symbol an einer Kachel → schaltet diese Datei öffentlich oder privat
- das Papierkorb-Symbol → fragt nach („*Dateiname* wird unwiderruflich entfernt.") und löscht dann
- ein Klick auf ein Bild → zeigt es gross, mit einem Schliessen-Zeichen

### Bereich (öffentlich)

Purpose: Was gibt es an dieser Bühne, an diesem Stand, in diesem Zelt?

- Klick auf ein Bild oder einen Flyer → öffnet die Grossansicht

### Musikwünsche (Gästeseite)

Purpose: Einen Titel wünschen — oder dem Wunsch eines anderen zustimmen.

- Tippen im Suchfeld → sucht im Titelkatalog
- Klick auf das Abspielzeichen eines Treffers → spielt die Hörprobe
- Klick auf einen Katalogtreffer → legt den Wunsch an
- Klick auf das Herz bei einem Wunsch → gibt eine Stimme oder nimmt sie zurück

### DJ-Verwaltung

Purpose: Was die Gäste sich wünschen — und was davon gespielt wird.

- Umlegen eines der vier Schalter → speichert die Einstellung sofort
- Klick auf die Zusage bei einem Wunsch → markiert den Titel als gespielt
- Klick auf die Absage bei einem Wunsch → lehnt den Wunsch ab
- Klick auf das Zurücksetzen → leert die Wunschliste des Festtags
- Klick auf den Code-Knopf → zeigt den Code, über den Gäste zur Wunschseite kommen
- Klick auf „Gästeseite öffnen" → zeigt, was die Gäste sehen (leads to: „Musikwünsche (Gästeseite)“)
- Klick auf den Monitor-Weg → öffnet die Anzeige für den Bildschirm neben der DJ-Kabine (leads to: „Live-Monitor“)

### Event-Einstieg

Purpose: Entscheiden, welche der fünf Event-Oberflächen jemand zu sehen bekommt.

- Betreten des öffentlichen Eingangs bei zusammengesetzter Veranstaltung, ohne Anmeldung, oder über einen der vier Sonderwege → zeigt den immersiven öffentlichen Hub (leads to: „Öffentlicher Event-Hub“)
- Betreten des öffentlichen Eingangs bei einer einfachen Veranstaltung, angemeldet → zeigt die schlanke Detailansicht im Vereinsgewand (leads to: „Termin — die Ansicht im Vereinsgewand“)
- Betreten des Verwaltungseingangs mit Berechtigung, bei zusammengesetzter Veranstaltung → zeigt den Event-Planer (leads to: „Event-Planer“)
- Betreten des Verwaltungseingangs mit Berechtigung, bei einfacher Veranstaltung → zeigt die schlanke Verwaltungsansicht (leads to: „Termin verwalten“)
- Betreten des Verwaltungseingangs einer Kind-Veranstaltung → leitet zur Verwaltung des Elternteils um (leads to: „Event-Einstieg“)
- Betreten des Verwaltungseingangs ohne Verwaltungsrecht, aber mit Helfer-Zugang → leitet zum Helfer-Hub um (leads to: „Helfer-Hub“)
- Betreten eines geschützten Eingangs ohne Anmeldung, oder ohne Verwaltungsrecht und ohne Helfer-Zugang → leitet auf die öffentliche Seite um (leads to: „Öffentlicher Event-Hub“)
- Betreten des Helfer-Eingangs → zeigt den Helfer-Hub (leads to: „Helfer-Hub“)

### Helfer-Hub

Purpose: Was habe ich zu tun, wann, und wo?

- Klick auf einen der drei Abschnitte → zeigt dessen Inhalt
- Wahl einer Veranstaltung oder „alle" → schränkt Schichten und Aufgaben auf einen Festtag ein
- Wahl einer Phase im Aufgabenabschnitt → zeigt nur Aufgaben dieser Phase
- Klick auf den Weg zur öffentlichen Seite → verlässt den Helfer-Hub (leads to: „Öffentlicher Event-Hub“)
- Klick auf den Weg zur Planung → öffnet die Verwaltung der Veranstaltung (leads to: „Event-Einstieg“)

### Live-Monitor

Purpose: Eine Fläche, die niemand bedient: Sie läuft auf einem Beamer oder Fernseher und zeigt, was gerade passiert — Gästebeiträge, Live-Ticker und die Musikwarteschlange. Dunkler Grund, grosse Schrift, automatischer Wechsel.

- die Umschalter „Rotation" und „Grid" → wechselt zwischen einem grossen Beitrag und bis zu drei nebeneinander
- die Marken 1, 2, 3, 5, 10 hinter der Aufschrift „Letzte" → begrenzt, wie viele der neuesten Beiträge gezeigt werden
- das Vollbildsymbol rechts → schaltet den Browser in den Vollbildmodus und zurück

### Momente-Seite

Purpose: Ein Gast scannt einen Code am Tisch und will einen Moment teilen.

- Klick auf den Beitragsknopf — oben rechts oder schwebend → öffnet die Eingabe

### Öffentlicher Event-Hub

Purpose: Die Veranstaltung so zeigen, wie Gäste sie sehen sollen — im Gewand der Veranstaltung, nicht der Plattform.

- Klick auf einen Eintrag der Schiene → rollt zum Abschnitt
- Klick auf das Menüzeichen → öffnet die vollständige Abschnittsliste

### Offene Schichten

Purpose: Wo werden noch Leute gebraucht — und wie trage ich mich ein?

- Klick auf den Eintragen-Knopf einer Zeile → trägt die eigene Person für die Schicht ein

### Event-Planer

Purpose: Der Arbeitsplatz für ein Fest. Er legt sich als eigene Ebene über die Anwendung (position: fixed, ganzer Bildschirm) und hält drei Dinge zusammen: die Kopfleiste mit Zustand und Aussenwegen, die Hierarchiekarte für den Festtag, und darunter Schiene plus den gewählten Abschnitt.

- Knopf „Zurück zum Verein" → verlässt den Planer und kehrt in den Vereinsbereich zurück
- Knopf „Worker Hub" → verlässt den Planer und zeigt die Helferoberfläche (leads to: „Helfer-Hub“)
- Knopf „Public-Vorschau" → öffnet die öffentliche Seite in einem neuen Fenster (leads to: „Öffentlicher Event-Hub“)
- Knopf „Veröffentlichen" → setzt die Veranstaltung auf bestätigt — und bei einem mehrtägigen Elternteil zusätzlich alle Festtage, die noch Entwurf sind
- Knopf „Mit veröffentlichen" → setzt alle Entwurfs-Festtage auf bestätigt
- Lupensymbol rechts in der Kopfleiste → keine — der Knopf trägt keine Rückmeldung und tut nichts
- Glockensymbol rechts in der Kopfleiste → keine — wie die Lupe ohne Rückmeldung und ohne Beschriftung
- Kachel „Gesamtes Fest" in der Hierarchiekarte → hebt die Wahl des Festtags auf; die Abschnitte arbeiten danach auf dem Elternteil
- eine der Tageskacheln → setzt den Festtag; die Abschnitte arbeiten danach auf diesem Kind
- Knopf „Bereiche" über dem Inhalt → öffnet die Schiene als Schublade (leads to: „Planer-Schiene“)
- Knopf „Zurück zu {Bereich}" → stellt Abschnitt, Festtag, Bereich und Unterbereich des vorigen Eintrags wieder her

### Planer — Teilnahme & Einladungen

Purpose: Wer sich angemeldet hat, wer eingeladen ist, wer noch antworten muss. Anmeldungen entstehen woanders (öffentlicher Auftritt); hier werden sie gesichtet, ihr Zustand geändert, ausgegeben — und Einladungen an Mitglieder verschickt.

- eine der vier Marken „Alle Tage", „Tag 1", „Tag 2", „Tag 3" → keine. Der gewählte Wert wird ausschliesslich zur Einfärbung gelesen; die Anmeldungsliste kennt ihn nicht
- Auswahlfeld mit vier Werten — Alle, Bestätigt, Abgesagt, Nur Einladungen → filtert die Tabelle
- Knopf „CSV-Export" → erzeugt eine Datei mit sechs Spalten aus der gefilterten Ansicht und lädt sie herunter
- Knopf „Mitglieder einladen" → öffnet den Dialog
- Knopf im Dialog → legt je Mitglied eine Einladung an, dazu je Abteilung, Gruppe und Organ einen Sammelauftrag; leert danach die Auswahl und schliesst den Dialog
- Aktionsschaltfläche an einer Anmeldezeile, dann Bestätigen oder Absagen → setzt den Zustand der Anmeldung
- Knopf „Externe einladen" / „Einladen - mehrere Tage" → keine. Der Knopf ist gesperrt

### Planer — Aufgaben

Purpose: Aufgaben eines Festes planen und ihren Stand steuern — in drei Ansichten (Tafel, Zeitstrahl, Kalender), gefiltert nach Festphase, zugeordnet zu Arbeitsorten und Menschen.

- Knopf „Aufgabe hinzufügen" → öffnet den Dialog, mit der gewählten Phase vorbelegt (in „Alle" und „Ohne Phase" bleibt sie leer)
- die Leiste unter dem Kopf → schaltet den sichtbaren Datenbereich um; auch den Ladeweg — mit Auswahl drei Abrufe (Aufgaben, Zuweisungen, Kontext), ohne Auswahl zwei je Arbeitsort plus den Kontext
- fünf Reiter — Alle, Vorbereitung, Live, Nachbereitung, Ohne Phase → filtert Tafel, Zeitstrahl, Kalender und drei der vier Kacheln
- drei Knöpfe — Board, Zeithorizont, Kalender → wechselt zwischen tafel, zeitleiste und kalender
- Titel oder Knopf „Details" an einer Karte, ein Eintrag auf dem Zeitstrahl, in einer Tagesgruppe oder im Kalender → ersetzt die ganze Fläche durch die Detailansicht („Aufgabe — Detailansicht“, eigene Spezifikation)
- Stiftsymbol an einer Karte → öffnet den Dialog mit den Werten dieser Aufgabe
- Papierkorb an einer Karte → löscht die Aufgabe sofort
- einer der zwei Statusknöpfe an einer Karte → setzt den Status
- „Erstellen" beziehungsweise „Speichern" → legt die Aufgabe an oder aktualisiert sie
- zwei Wege — einen Menschen aus der Schiene auf eine Karte ziehen und ablegen, oder den Knopf „Zuweisen" an der Karte → weist zu — und fügt den Menschen zugleich dem Arbeitsort hinzu, wenn er noch nicht dort war

### Planer — Bereiche

Purpose: Arbeitsorte und Gewerke eines Fests anlegen — und als Rahmen für die Arbeit an einem einzelnen Ort dienen.

- Knopf im Kopf → öffnet den Anlege-Dialog
- der Knopf im Schrittvorschlag → öffnet den Arbeitsplatz dieses Bereichs
- ein Auswahlfeld an der Karte; ein Klick auf ein Namenskürzel entfernt die Zuweisung wieder → weist einen Menschen diesem Arbeitsort zu beziehungsweise nimmt ihn heraus
- Stiftsymbol an einer Karte → öffnet den Dialog mit den Werten dieses Bereichs
- der Bestätigungsknopf im Dialog → legt den Bereich an oder aktualisiert ihn
- Kopiersymbol an einer Karte → öffnet den Kopier-Dialog, in dem Ziel-Festtage und die mitzukopierenden Inhalte gewählt werden
- der Bestätigungsknopf im Kopier-Dialog → legt den Bereich in allen gewählten Festtagen an und überträgt, was angehakt ist; ein gleichnamiger Bereich wird wiederverwendet statt doppelt angelegt
- Papierkorb an einer Karte → nach dem Bestätigen startet das Löschen im Hintergrund; es entfernt die Aufgaben, Zuweisungen, Anhänge und Dateien des Bereichs und archiviert ihn
- Bestätigen im Löschdialog → stösst einen Auftrag an, der den Bereich samt verknüpfter Daten im Hintergrund entfernt; war er gerade geöffnet, kehrt die Fläche zur Übersicht zurück

### Planer — Dashboard

Purpose: Der Einstieg: Was steht an, wie weit ist das Fest, und wo geht es weiter.

- ein Knopf an einer Empfehlung → springt in den genannten Abschnitt
- ein Knopf im Leitstand → springt in den betroffenen Abschnitt
- Knopf im leeren „Festtage im Blick" → springt in den Abschnitt Festtage
- eine Festtagszeile → wechselt auf diesen Festtag
- Knopf an der Kontakttafel → springt in den Abschnitt Kontakte
- ein Eintrag der Werkzeugliste → springt in den Abschnitt

### Planer — Design-Studio

Purpose: Der Auftritt eines Festes: Farben, Schriften, Abstände, Titelbild, Flyer, die Reihenfolge der Blöcke im öffentlichen Hub und seine Texte. Alles wirkt auf denselben öffentlichen Auftritt.

- Knopf „Auftritt speichern" im Kopf → legt den Auftritt an oder aktualisiert ihn
- Knopf „Public Preview" im Kopf → öffnet den öffentlichen Auftritt in einem neuen Tab
- einer der sechs Reiter → tauscht den Inhaltsbereich aus
- Feld „Stichwort" plus Knopf zum Hinzufügen → hängt ein Stichwort an; jedes erscheint als Marke mit Löschkreuz
- Änderung in einem der Farbfelder → jede Änderung wirkt sofort auf die Vorschau
- Auswahl in einem der sechs Felder → jede Änderung wirkt sofort auf die Vorschau
- Knopf zum Dateiwählen; angenommen werden .jsx .tsx .js .ts .css .html .json und reiner Text → liest Quelltext und zieht daraus Gestaltungsmerkmale — bis zu acht Farben (Hexwerte), die Schriften aus den Schriftangaben, dazu bis zu zwölf Signale aus CSS-Klassennamen und Komponentennamen
- Knopf im Reiter „Auftritt" → schlägt aus Stimmung und Stichworten einen Satz Farben und Formwerte vor
- Knopf im Reiter „Auftritt", danach der Löschdialog → entfernt den Auftritt
- eine der Stilvorgaben → bestimmt die Anmutung der erzeugten Bilder
- Knopf „Hochladen" an einer der beiden Karten → ersetzt das Bild durch eine eigene Datei
- Knopf an einer der beiden Karten → erzeugt das Bild aus Stimmung, Stichworten, Stilvorgabe und Zusatzwunsch
- Papierkorb an einer der beiden Karten → löscht das Bild
- eine der Phasen (vor dem Fest, live, danach) → zeigt die Reihenfolge für genau diese Phase
- einen Block an seinem Griff ziehen → ändert die Reihenfolge im öffentlichen Hub
- Schalter an einem Block → blendet ihn im öffentlichen Hub aus; sein Name erscheint durchgestrichen
- Knopf → stellt die Voreinstellung dieser Phase wieder her
- einer der Abschnittsreiter → wählt den Hub-Abschnitt, dessen Texte bearbeitet werden
- eine der vier Phasen — vor dem Fest, live, danach, immer → wählt, für welche Phase der Text gilt
- Knopf im Reiter „Public-Texte" → verwirft den eigenen Text für dieses Feld
- Umschalter Desktop / Mobil → ändert die Breite der Live-Vorschau

### Planer — Festtage

Purpose: Die einzelnen Tage eines mehrtägigen Fests anlegen, ihre Bereitschaft ablesen und von dort in die Arbeit springen.

- zwei Schaltflächen — „Einmal fürs Fest" und „Pro Festtag" → schreibt sofort am Gesamtfest, ohne Rückfrage
- vier Knöpfe je Karte — der vorgeschlagene nächste Schritt und die drei festen „Bereiche", „Ablauf", „Aufgaben" → wechselt auf diesen Festtag und öffnet dort den genannten Abschnitt
- Knopf im Kopf oder im Leerzustand → öffnet den Dialog mit vorgeschlagenen Zeiten — eine Stunde nach dem Ende des letzten Tages, dann acht Stunden lang; ohne vorherigen Tag ab dem Beginn des Fests
- Stiftsymbol an einer Karte → öffnet denselben Dialog mit den Werten dieses Tages
- „Hinzufügen" beziehungsweise „Speichern" → legt den Tag an oder aktualisiert ihn
- Papierkorb an einer Karte → löscht den Tag samt seiner Planung

### Planer — Gäste-Beiträge

Purpose: Beiträge, die Gäste am Fest einstellen, prüfen: freigeben oder ausblenden.

- vier anklickbare Marken — Alle, Zur Prüfung, Veröffentlicht, Ausgeblendet → schränkt die Liste ein; die Voreinstellung ist „Alle"
- Knopf „Freigeben" → gibt den Beitrag frei und holt die Familie nach
- Knopf „Ausblenden" an einem veröffentlichten Beitrag, „Ablehnen" an einem noch nicht veröffentlichten → dieselbe Aktion in beiden Fällen — nur die Beschriftung wechselt

### Planer — Galerie

Purpose: Bilder des Fests sammeln und je Bild entscheiden, ob es öffentlich erscheint — neue Bilder sind es ab dem Hochladen.

- Klick auf „Bilder hochladen“ im Kopf oder im Schrittvorschlag, auf „Bilder auswählen“ im Leerzustand oder Ablegen von Dateien auf dem Raster → Das Event wird frisch gelesen, dann werden die Bilder nacheinander in die Galerie geladen; bei einem öffentlichen, bestätigten Event sofort öffentlich, sonst oder bei unbekanntem Stand privat.
- Klick auf das Informationssymbol einer Kachel → Ein Dialog zeigt Name, Typ, Größe und die vollständige Dateikennung samt Knopf zum Kopieren.
- Klick auf das Augensymbol einer Kachel (Hinweis „Öffentlich — klicken, um privat zu schalten“ bzw. „Privat — klicken, um öffentlich zu schalten“) → Das eine Bild wird öffentlich bzw. privat; öffentlich heißt Public Hub, Galerie der Mitglieder in der App und Homepage-Galerie.
- Klick auf den Papierkorb einer Kachel → Das Bild wird aus der Galerie entfernt.
- Klick auf eine Kachel, deren Vorschau geladen ist → Das Bild erscheint groß auf durchsichtigem Grund mit einem Schließkreuz an der Ecke.

### Planer — Konfiguration

Purpose: Modus, Sichtbarkeit, Anmeldung und aktive Werkzeuge des Fests — jede Sektion mit eigenem Speichern-Knopf.

- der Speichern-Knopf dieser Karte → schreibt Titel, Zeitraum, Ort und Beschreibung
- der Speichern-Knopf dieser Karte → schreibt die Sichtbarkeit — unter Umgehung der Typprüfung
- der Speichern-Knopf dieser Karte → sendet Frist, Höchstzahl und die Begleitpersonen-Regel — die der Dienst verwirft. Die Meldung sagt trotzdem „gespeichert"
- der Speichern-Knopf dieser Karte → schreibt das Merkmalsprofil

### Planer — Ansprechpartner

Purpose: Wer beim Fest ansprechbar ist — mit Rolle, Telefon, E-Mail, Zuordnung zu einem Arbeitsort, einer Dringlichkeitsstufe, Sichtbarkeit und freien Notizen. Ein Kontakt kann an ein Vereinsmitglied gebunden sein; dann kommen Name und Erreichbarkeit von dort.

- Knopf „Ansprechpartner hinzufügen" im Kopfbereich → öffnet den Dialog ohne Vorbelegung
- die Leiste unter dem Kopf → schaltet den sichtbaren Datenbereich um — Kennzahlen, Block und Kartenraster folgen der Wahl
- Knopf an einer Gesamtfest-Karte → legt eine eigene Kopie dieses Kontakts für den Festtag an — mit Name, Rolle, Erreichbarkeit, Arbeitsort, Dringlichkeitsstufe und Sichtbarkeit
- Stiftsymbol an einer Kontaktkarte → öffnet den Dialog mit den Werten dieses Kontakts
- Papierkorb an einer Kontaktkarte → löscht den Kontakt
- jeder Anschlag im Feld „Rolle / Funktion" — ein Auswahlfeld mit zwanzig Vorschlägen und freier Eingabe → setzt die Dringlichkeitsstufe neu — Notfall bei Ersthelfer, Sanitäter, Sicherheitsdienst, Feuerwehr oder Polizei; Wichtig bei Festleitung, Verantwortlichen, Bereichs- leitung, Festbüro, Ordner, Hausmeister, Technik, Schicht-, Einlass-, Catering- oder Barleitung
- Bestätigen im Dialog → legt den Kontakt an oder aktualisiert ihn, samt Notizen

### Planer — Live-Regie

Purpose: Kurze Hinweise an Gäste senden, wichtige davon oben halten und den Verlauf der Durchführung sichern. Die Fläche heisst in der Oberfläche „Live-Regie", nicht „Live-Ticker" — der Abschnittsname in der Schiene lautet „Live-Ticker".

- Knopf „Moments-QR" → öffnet den Dialog „Moment teilen — QR-Code & Link" mit dem QR-Code, über den Gäste eigene Momente beitragen
- Knopf „Live-Monitor" → öffnet /club/<verein>/event/<fest>/monitor in einem neuen Tab
- Knopf „Splitscreen (TV)" → öffnet denselben Monitor mit ?layout=split in einem neuen Tab — Momente links, Musikwünsche rechts
- Knopf „Erneut versuchen" im Kanalzustand → setzt den Merker zurück; der Anlegeversuch läuft erneut
- Knopf „Bild" → keine. Der Knopf ist dauerhaft gesperrt und ohne Klickverhalten — eine angekündigte, nicht gebaute Funktion. Er sieht aus wie die anderen Bedienelemente daneben
- Knopf „Pinnen" / „Wird gepinnt" → merkt vor, dass die nächste Meldung angepinnt wird
- eine der Kennzeichnungs-Marken → setzt die Art der Meldung; die gewählte wird farbig gefüllt
- Knopf „Senden" → legt die Nachricht mit Kennzeichnung, Art „manual" und der Kennung des Kontexts an; war der Pin vorgemerkt, wird sie danach angepinnt
- Pin-Knopf an einer Meldung → pinnt an oder löst den Pin
- Papierkorb an einer Meldung → löscht die Meldung — ohne Rückfrage

### Planer — Musikwünsche

Purpose: Gäste wünschen sich Titel und stimmen darüber ab; hier wird die Warteschlange abgearbeitet und die Regeln dafür gesetzt.

- Knopf „DJ-Panel öffnen" → verlässt die Anwendung und öffnet die öffentliche Verwaltungsseite in einem neuen Fenster
- Knopf „QR-Code & Link" → öffnet einen Dialog mit QR-Code und Adresse für die Gäste
- Knopf „Playlist-Monitor" → verlässt die Anwendung und öffnet die Warteschlangen-Anzeige für einen eigenen Bildschirm
- Schalter „Musikwünsche aktivieren" → schaltet das Merkmal des Fests — und beim Einschalten zugleich die Funktion selbst, falls die noch aus war
- Schalter „Public-Seite anzeigen" → blendet die Seite ein oder aus, ohne das Merkmal zu ändern
- Schalter „Wünsche offen" → Ist er zu, können Gäste nichts Neues einreihen
- Schalter „Voting offen" → Ist er zu, bleibt die Reihenfolge sichtbar, aber Stimmen ändern sich nicht mehr
- Schalter „Explicit erlauben" → erlaubt als anstössig gekennzeichnete Titel beim Vorschlagen
- Plus und Minus an „Wünsche pro Gast" → begrenzt, wie viele offene Wünsche ein Gast gleichzeitig haben darf
- Plus und Minus an „Cooldown (Minuten)" → legt fest, wie lange ein gespielter Titel gesperrt bleibt (0 schaltet die Sperre ab)
- Knopf „Gespielt" an einer Zeile → nimmt den Titel aus der Warteschlange und trägt ihn unter „Bereits gespielt" ein — damit beginnt seine Wartezeit
- Knopf „Ablehnen" an einer Zeile → nimmt den Wunsch aus der Warteschlange

### Planer — News

Purpose: Mitteilungen an die Teilnehmer schreiben, anpinnen und im Verlauf behalten.

- Nadelsymbol an einer Karte → hebt die Mitteilung nach oben und markiert sie
- das Sendesymbol an der Karte, links neben der Nadel → macht den Entwurf zur veröffentlichten Mitteilung und setzt, falls noch keiner da ist, den Zeitpunkt auf jetzt
- Papierkorb an einer Karte → löscht die Mitteilung
- Knopf im Kopf, im Schrittvorschlag oder im Leerzustand → öffnet den Verfassen-Dialog — immer leer
- Knopf „KI-Assistent" (leerer Entwurf) oder „KI optimieren" (vorhandenen Text überarbeiten) → öffnet den Schreibassistenten; sein Ergebnis fliesst in Titel, Inhalt und gegebenenfalls ein Titelbild zurück
- der Bestätigungsknopf im Dialog → legt die Mitteilung an — als Entwurf oder veröffentlicht, je nach Schalter

### Planer — Programm

Purpose: Was wann und wo passiert — Programmpunkte je Arbeitsort, mit Zeiten, Bildern, Turnierbezug und Sponsoren.

- „Im Festtag bearbeiten" an einer Karte oder „Festtag Öffnen" im Ablaufblock → wechselt auf diesen Festtag und bleibt im Abschnitt Programm
- Knopf „Programmpunkt" im Kopf, oder „Ersten Programmpunkt anlegen" im Leerzustand → öffnet den Dialog ohne Vorbelegung
- die Leiste unter dem Kopf → schränkt Kacheln, Konflikterkennung und Ablauf auf einen Ort ein
- zwei Knöpfe — „Line-up" und „Liste" → wechselt zwischen zeitleiste und liste
- „Bild hochladen" für das Header-Visual, ebenso für den Flyer → legt die Datei ab und merkt sich ihre Kennung am Programmpunkt
- das Feld „Turnier referenzieren" → bindet den Programmpunkt an ein Turnier — und schreibt beim Speichern dessen Zuordnung zum Fest, Beginn und Ende dorthin zurück
- das Mehrfachfeld „Sponsoren" → verknüpft; legt dabei bei Bedarf eine Bereichs-Zuordnung an
- Stiftsymbol an einer Karte → öffnet den Dialog mit den Werten dieses Punkts
- „Erstellen" beziehungsweise „Speichern" → legt an oder aktualisiert — und bis zu zwei weitere Schreibvorgänge: die Sponsoren-Zuordnung, danach das Turnier
- Papierkorb an einer Karte → löscht den Punkt sofort

### Planer — Ressourcen

Purpose: Räume und Gebäude aus dem Vereinsbestand für das Fest reservieren und Arbeitsorten zuordnen.

- Knopf „Ressource verknüpfen" im Kopf → öffnet den Dialog, mit dem gewählten Arbeitsort vorbelegt
- die Leiste unter dem Kopf → schränkt Kacheln, Schrittvorschlag und Liste auf einen Ort ein
- Knopf „Verknüpfen" → legt die Verknüpfung an — ohne den gewählten Bereich
- Papierkorb an einer Zeile → entfernt die Verknüpfung sofort

### Planer — Einsatzplanung

Purpose: Einsatzfenster je Arbeitsort planen und Menschen darauf verteilen. Die Fläche heisst in der Oberfläche „Wer arbeitet wann wo?"; der Abschnittsname in der Schiene lautet „Schichtplan".

- Knopf „Als PDF teilen", danach eine von zwei Formen — „Als Tabelle" oder „Als Zeitstrahl" → erzeugt das Dokument in der gewählten Form
- Knopf „Schicht hinzufügen" → öffnet den Dialog ohne Vorbelegung
- die Arbeitsort-Leiste unter dem Kopf → schränkt die Anzeige auf einen Arbeitsort ein
- Knopf in der Kopfzeile eines Arbeitsorts → öffnet den Dialog mit diesem Arbeitsort vorbelegt
- zwei Wege — einen Menschen aus der Liste auf die Schicht ziehen und ablegen, oder ihn im Auswahlfeld der Schichtzeile wählen → weist ihn dieser Schicht zu
- Löschkreuz an der Marke eines zugewiesenen Menschen → nimmt die Zuweisung zurück
- Bestätigen im Dialog → legt die Schicht an oder aktualisiert sie
- Stiftsymbol an einer Schichtzeile → öffnet den Dialog mit den Werten dieser Schicht
- Papierkorb an einer Schichtzeile → löscht die Schicht

### Planer-Schiene

Purpose: Die linke Leiste des Planers. Sie zeigt, wo man ist, in welcher Phase das Fest steckt, und führt zu den 21 Abschnitten.

- ein Eintrag der Liste → öffnet diesen Abschnitt; die Schiene bleibt stehen
- Symbolknopf oben in der Schiene → wechselt zwischen 280 und 64 Pixel Breite
- Fusszeile „Zurück zum Verein" (aufgeklappt) beziehungsweise ein Pfeilsymbol unten (eingeklappt) → verlässt den Planer und kehrt in den Vereinsbereich zurück
- Fusszeile „Hilfe & Tipps" → öffnet die Hilfe
- Fusszeile „Impressum", unter „Zurück zum Verein" und „Hilfe & Tipps", in derselben Form → verlässt den Planer und öffnet das Impressum
- Fusszeile „Feedback senden", unter „Impressum" → öffnet das Feedback-Fenster der Anwendung, vorbelegt mit der aktuellen Adresse; der Planer bleibt stehen

### Planer — Speisekarte

Purpose: Speisekarten des Vereins einem Fest zuordnen — und auf Arbeitsort-Ebene ihre Gerichte bearbeiten.

- der anklickbare Hinweisstreifen „Speisekarten pflegen" → verlässt die Anwendung und öffnet den Versorgungsbereich des Vereins in einem neuen Fenster
- Knopf „Speisekarte hinzufügen" im Kopf oder im Leerzustand → öffnet den Dialog
- der Bestätigungsknopf im Dialog → weist die gewählte Karte zu — oder legt eine neue an und weist sie zu
- Knopf „Vollständige Karte ansehen" über jeder Karte → öffnet die öffentliche Ansicht der Karte — mit Vereinslogo, ihrer Gestaltung und dem QR-Code
- Stiftsymbol an einem Gericht → öffnet den Dialog „Eintrag bearbeiten“ für das Gericht
- Papierkorb an einer Karte → nimmt die Zuweisung zurück

### Planer — Sponsoren

Purpose: Sponsoren aus dem Vereinsbestand dem Fest zuordnen, ihnen eine Stufe geben — und aus den Sponsoring-Angeboten des Vereins sammelweise übernehmen.

- Knopf „Sponsor hinzufügen" im Kopf oder im Schrittvorschlag → öffnet den Dialog mit der Stufe „Partner" vorbelegt
- die Leiste unter dem Kopf → schränkt Kacheln, Schrittvorschlag und Liste auf einen Ort ein
- Knopf „Übernehmen" im Panel → legt für jeden Sponsor mit aktivem Angebot eine Verknüpfung an, mit der Stufe des Angebots; vorhandene bleiben
- der Bestätigungsknopf im Dialog → legt die Verknüpfung an
- Löschsymbol an einer Sponsorenkarte → nimmt die Zuordnung zurück

### Planer — Stammdaten

Purpose: Titel, Zeitraum, Ort, Beschreibung, Status und Sichtbarkeit — und, ganz unten, das Löschen der Veranstaltung.

- jede Eingabe in einem Textfeld → merkt die Änderung vor, ohne zu speichern
- das Verlassen eines Textfelds → schreibt die vorgemerkten Änderungen
- das Feld „Status" → schreibt sofort, nicht erst beim Verlassen
- das Feld „Sichtbarkeit" → schreibt sofort
- Knopf „Veranstaltung löschen" beziehungsweise „Tag löschen" → stösst einen Auftrag an; das Löschen selbst passiert danach im Hintergrund

### Planer — Turniere

Purpose: Turnierserien und ihre Ausführungen mit einem Fest verknüpfen — und von dort aus in den Turnier-Hub wechseln, wo sie tatsächlich verwaltet werden.

- Knopf „Tournament Hub" im Kopf → verlässt den Planer und öffnet den Turnierbereich des Vereins
- Knopf „Serie erstellen" im Kopf → verlässt den Planer und öffnet das Anlegen einer Serie, mit diesem Fest vorbelegt
- das Feld „Turnierserie" → merkt die gewählte Serie zum Verknüpfen vor; der Knopf zum Verknüpfen wird aktiv
- Knopf „Aufnehmen" → verknüpft die Serie mit dem Fest — und alle ihre noch unverknüpften Ausführungen gleich mit — und schaltet den Turnier-Abschnitt des Fests ein
- das Feld „Festtag" → merkt den gewählten Festtag zum Öffnen vor
- Knopf „Festtag öffnen" → wechselt auf diesen Festtag, bleibt im Planer
- Knopf „Turnier in Festtag erstellen" → verlässt den Planer und öffnet das Anlegen einer Serie, mit dem gewählten Festtag vorbelegt
- Knopf „Programmpunkt" an einer Ausführung → legt einen Programmpunkt an — im Standard-Arbeitsort, und wenn es keinen gibt, im ersten beliebigen — und schreibt Zuordnung, Beginn und Ende ins Turnier zurück
- Knopf „Kopplung entfernen" → löst die Ausführung vom Fest
- Knopf „Planner" an einer Serienzeile → verlässt den Planer und öffnet die Serienplanung
- Knopf „Public" an einer Ausführung → verlässt den Planer und öffnet die öffentliche Ansicht dieser Ausführung
- Knopf „Verwalten" an einer Ausführung → verlässt den Planer und öffnet die Turnierverwaltung

### Schichtplan (Helferansicht)

Purpose: Wer arbeitet wann und wo — und wo ist noch Platz für mich?

- Tippen im Suchfeld → zeigt nur passende Schichten
- Umlegen des Schalters „nur meine" → zeigt nur die eigenen Schichten
- Klick auf den Eintragen-Knopf einer Schicht → trägt die eigene Person ein
- Klick auf den Austragen-Knopf einer eigenen Schicht → nimmt die eigene Zuweisung zurück
- Wahl einer Ausgabeform — Tabelle oder Zeitschiene → erzeugt ein Dokument des Plans

<!-- /gen:docs web-app -->

## Commands and actions

<!-- gen:docs befehle -->

**event**

- `cai.event.01.list` — list (read) · Scopes: `event.read`
- `cai.event.02.show` — show (read) · Scopes: `event.read`
- `cai.event.03.create` — create (change) · Scopes: `event.write`
- `cai.event.04.update` — update (change) · Scopes: `event.write`
- `cai.event.05.publish` — publish (change with confirmation) · Scopes: `event.write`
- `cai.event.06.delete` — delete (change with confirmation) · Scopes: `event.write`
- `cai.event.07.template_list_create_clone_instantiate` — list, create, clone, instantiate (read, change) · Scopes: `event.read`, `event.write`
- `cai.event.08.series_list_show_create_materialize_promote_recurring_promote_yearly_n` — list, show, create, update, delete, materialize, materialize_next, promote_recurring, promote_yearly, assign_series (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.09.area_list_add_show_update_delete_bulk_copy` — list, add, show, update, delete, bulk, copy, hours_show, hours_set, days_show, day_set, hours_day_set (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.10.assignment_list_add_remove_clear` — list, add, remove, clear (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.11.lead_list_add_update_delete` — list, add, update, delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.12.area_note_list_add_update_delete` — list, add, update, delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.13.program_list_add_update_delete_reorder` — list, add, update, delete, reorder (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.14.contact_list_add_update_delete` — list, add, update, delete, dienstnummer (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.15.resource_list_add_set_remove_link_show_link_update_link_delete_usage_u` — list, add, set, remove, link_show, link_update, link_delete, usage, usage_batch (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.16.attachment_list_show_add_update_delete` — list, show, add, update, delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.17.tag_category_and_assignment_workflows` — category_list, category_show, category_add, category_update, category_delete, tag_list, tag_show, tag_add, tag_update, tag_delete, assigned, assignment_list, assign, unassign, clear (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.18.sponsor_and_sponsor_program_workflows` — link_list, link_add, link_delete, link_update, tier_list, tier_add, tier_update, tier_delete, tier_sync, program_by_sponsor, program_by_item, program_add, program_delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.19.invitation_and_club_invitation_workflows` — member_mine, member_list, member_show, member_add, member_add_groups, member_add_departments, member_add_org_groups, member_update, member_status, member_delete, member_notified, club_list, club_attending, club_incoming, club_accepted, club_show, club_add, club_external, club_self_join, club_update, club_respond, club_delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.20.registration_list_add_stats_show_update_adjust_delete_aggregate` — list, add, stats, show, update, adjust, delete, aggregate (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.22.design_theme_and_asset_workflows` — theme_show, theme_set, theme_delete, asset_list, asset_upload, asset_delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`, `files.import`, `files.write`
- `cai.event.23.copy_set_reset` — keys, list, set, reset (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.24.dj_settings_and_request_workflows` — settings, requests, settings_set, request_status, reset (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.25.external_sync_workflows` — list, add, show, update, delete, matches, run, stats, provider_run (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.26.instance_previous_next_compare_clone_next` — previous, next, compare, clone_next (read, change) · Scopes: `event.read`, `event.write`
- `cai.event.27.child_list_create_invitation_summary` — list, create, invitation_summary (read, change) · Scopes: `event.read`, `event.write`
- `cai.event.28.menu_list_assign_unassign` — list, assign, unassign, sold_out, day_rule, day_rule_reset, day_rule_show (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.29.guest_club_list_invite_resend_update_cancel_respond` — list, invite, enter, resend, update, cancel, respond, mine, withdraw, capabilities, lock_code, view_codes_summary, revoke_view_codes, link_requests, link_request_decide, guest_settings_get, guest_settings_set, guest_program_get, guest_program_set, guest_surroundings_get, guest_surroundings_set, guest_surroundings_delete (read, change with confirmation, change) · Scopes: `event.read`, `event.write`
- `cai.event.30.parade_get_set_export` — get, set, export (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.31.festival_kinds_profile_template_apply` — kinds, profile, profile_set, template_apply (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.32.meal_get_set_orders_summary_export_order` — get, set, orders, summary, export, order, host_order, menu_search, allergen_release, shopping_preview, shopping_generate, shopping_get, shopping_check (read, change with confirmation, change) · Scopes: `event.read`, `event.write`
- `cai.event.33.own_group_get_set` — get, set (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.34.table_suggest_confirm` — suggest, confirm, release (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.35.page_scaffold` — show, set, mode, delete, preview, preview_revoke, menu_template_show, menu_template_set, menu_template_delete, theme_take_over (read, change with confirmation, change) · Scopes: `event.read`, `event.write`
- `cai.event.36.feed_list_post_moderation_approve_reject` — list, post, edit, moderation, approve, reject, leinwand, report_decide (read, change with confirmation, change) · Scopes: `event.read`, `event.write`
- `cai.event.37.feed_image_upload` — upload (change) · Scopes: `event.write`, `files.import`, `files.write`
- `cai.event.38.public_anchor_sources` — areas, area, area_hours, program, sponsor_links, festival_days, festival, news, news_article, moments, menus, live (read) · Scopes: `event.read`
- `cai.event.39.festival_requests` — list, status, take_over, delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.40.festival_roles` — get, set (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.41.festival_overview` — festival_overview, einsatz_kontakte (read) · Scopes: `event.read`
- `cai.event.42.festival_role_types` — get, set, suggestions, templates_get, templates_set (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.43.live_pause` — get, set (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.44.area_merge` — status, dry_run, run, rollback, compare (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.event.45.event_delete` — preview (change) · Scopes: `event.write`
- `cai.event.46.announce` — announce, list, mine (change with confirmation, read) · Scopes: `event.write`, `event.read`
- `cai.event.47.supply_requests` — list, mine, report, uebernehmen, gebracht, zurueckgeben (read, change) · Scopes: `event.read`, `event.write`
- `cai.event.48.festival_setup` — festival_setup (read) · Scopes: `event.read`
- `cai.event.49.festival_setup_set` — eingerichtet, uebersprungen (change with confirmation, change) · Scopes: `event.write`
- `cai.event.50.festival_lead` — get, set (read, change) · Scopes: `event.read`, `event.write`
- `cai.event.51.public_address` — show, check, set, delete, release_former_path, release_former_subpage (read, change with confirmation, change) · Scopes: `event.read`, `event.write`
- `cai.event.52.studio_publication_list` — list (read) · Scopes: `event.read`
- `cai.event.53.studio_publication_show` — show (read) · Scopes: `event.read`
- `cai.event.54.studio_publication_preview` — preview (change) · Scopes: `event.write`
- `cai.event.55.studio_publication_confirm` — confirm (change with confirmation) · Scopes: `event.write`
- `cai.event.56.studio_publication_reject` — reject (change with confirmation) · Scopes: `event.write`
- `cai.event.57.studio_publication_withdraw` — withdraw (change with confirmation) · Scopes: `event.write`
- Fields and values: `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"event"}'` (the sign-in sets `club_id` — never in `--input`)

**plan**

- `cai.plan.01.list` — list (read) · Scopes: `event.read`
- `cai.plan.02.show` — show (read) · Scopes: `event.read`
- `cai.plan.03.create` — create (change) · Scopes: `event.write`
- `cai.plan.04.update` — update (change) · Scopes: `event.write`
- `cai.plan.05.delete` — delete (change with confirmation) · Scopes: `event.write`
- `cai.plan.06.zone_list_create_update_delete_link_unlink` — list, create, update, delete, link, unlink (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.plan.07.table_create_duplicate_update_delete` — create, duplicate, update, delete (change, change with confirmation) · Scopes: `event.write`
- `cai.plan.08.marker_create_update_delete` — create, update, delete (change, change with confirmation) · Scopes: `event.write`
- `cai.plan.09.guest_list_add_update_delete` — list, add, update, delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.plan.10.detail` — create (change) · Scopes: `event.write`
- `cai.plan.11.export` — export (read) · Scopes: `files.export`, `event.read`
- `cai.plan.12.illustrate` — illustrate (read) · Scopes: `files.export`, `event.read`
- `cai.plan.13.compose` — compose (read) · Scopes: `files.export`, `event.read`
- `cai.plan.14.model` — show, set, remove, public_map (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.plan.15.layout` — show, lock, unlock, pin, keep_clear (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.plan.16.surroundings` — show, set, remove (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.plan.17.surfaces` — show, set (read, change with confirmation) · Scopes: `event.read`, `event.write`
<!-- /gen:docs -->

## Errors

- `AUTH_REQUIRED` — your sign-in has expired or is missing before an event or plan action runs. See `comvenio help fehler AUTH_REQUIRED`.
- `SCOPE_REQUIRED` — the sign-in does not carry the scope required for this action. See `comvenio help fehler SCOPE_REQUIRED`.
- `PERMISSION_DENIED` — your role in the club does not allow, for example, `create_events` or `manage_events`. See `comvenio help fehler PERMISSION_DENIED`.
- `NOT_FOUND` — the event, area, template, series or plan does not exist or is not visible to you. See `comvenio help fehler NOT_FOUND`.
- `VALIDATION_FAILED` — a required field is missing or has the wrong format in the input. See `comvenio help fehler VALIDATION_FAILED`.
- `CONFLICT` — an area, resource or date does not allow the action in its current state. See `comvenio help fehler CONFLICT`.
- `CONFIRMATION_REQUIRED` — a critical action such as deleting an area needs `comvenio action confirm` with the preview first. See `comvenio help fehler CONFIRMATION_REQUIRED`.
- `OUTCOME_UNKNOWN` — a writing action did not answer in time after confirmation; check the current state instead of repeating. See `comvenio help fehler OUTCOME_UNKNOWN`.
- `USAGE_ERROR` — also when a command is called that the CLI no longer has; `comvenio action list` shows the matching action. See `comvenio help fehler USAGE_ERROR`.
