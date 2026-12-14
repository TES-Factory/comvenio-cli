---
id: aufgaben
kategorie: thema
domaenen: [task]
stichwoerter: [tasks, checklists, assignments, reminder, notes]
---

# Tasks

## Purpose

Tasks let a club plan work, assign it to members, accompany it with checklists and notes, and complete it — every task refers to a business context such as the club itself, an event, an object, a meeting or a supply.

## Requirements and permissions

Sign in with `comvenio login`; which actions your club enables and which scopes they need is shown by `comvenio action list --json`.

## Workflows

### Enums

| Field | Values |
|---|---|
| `status` | `open`, `in_progress`, `completed`, `cancelled` |
| `priority` | `low`, `medium`, `high` |
| `context_type` | `club`, `event`, `object`, `meeting`, `supply` |

### Creating a task (`cai.task.05.create`)

1. First find a context (`cai.task.11.context_list_show_create_update_delete`, `operation: list`) or create one (`operation: create`): the context describes what the task refers to.
2. Use the `id` from the context response as `task_context_id` for the task. For a task not tied to an event, object, meeting or supply, use `context_type: club` with the club ID as `context_id` (shown by `comvenio whoami --json`); reuse an existing club context from the list.
3. Create the task with `title` and `task_context_id`; both are required. A due date (`due_date`) is given as an ISO timestamp.
4. Optionally assign a member (see below).

Several tasks, including checklists and assignments, can be created together in one call (`cai.task.06.bulk`); that is `critical_write` and runs through the preview/confirm sequence.

### Changing, cancelling or completing a task

`cai.task.07.update` only replaces the fields actually set in `changes`. `completed` and `cancelled` may not be set back to `open`. To complete a task, `cai.task.09.done` is more convenient than a status change through update: it sets the status to `completed`; the completion timestamp (`completed_at`) is given explicitly. `cai.task.10.delete` is `critical_write`.

### Assigning a member (`cai.task.08.assign`)

An assignment explicitly expects a member ID (`member_id`), not a user ID, plus optionally `is_responsible`. Assignments can be fully read and updated through `cai.task.12.assignment_list_show_update_delete` (`reversible_write`); removing one (`operation: delete`) is `critical_write`.

### Shifts: response, release and request

DEV only. A shift is a task with `system_task_type: assign_shift`. Every assignment to a shift has a state `state`:

| `state` | Meaning | takes a place |
|---|---|---|
| `invited` | invited: the planners assigned the person, their response is missing | yes |
| `requested` | requested: the person signed up, the festival management has to confirm | no |
| `confirmed` | confirmed | yes |

`bestaetigt_durch` says how an assignment was confirmed: `zusage` (the person accepted), `uebernahme` (released shift taken over), `planer_selbst` (a planner assigned themselves), `anfrage_bestaetigt` (request confirmed) or `bestand` (already fixed before the switch, without a personal response); on tasks that are no shift it is empty. `state_changed_at` is the time of the last change. `cai.task.12` `list` and `show` as well as the assignments in `cai.task.02.show` show all three fields.

**Release for taking over (`self_takeover`).** Whoever may plan the shift (`manage_tasks`) sets the field `self_takeover` (`true`/`false`, default `false`) in `cai.task.05.create`, `cai.task.06.bulk` (per task) and `cai.task.07.update`. Without the planning right Comvenio refuses the field. If the shift is released, a self entry is `confirmed` at once. **Without release a self entry is a request** (`requested`), which the festival management confirms or rejects.

**Assigning (`cai.task.08.assign`).** The CLI always sends the query parameter `zustaende=1` (no header of its own). When planners assign another person, that is an invitation (`invited`); when they assign themselves, it is `confirmed`. A member without planning right can only enter themselves: `confirmed` on a released shift, otherwise `requested`. The answer names `state` and `bestaetigt_durch`. Assignments through `cai.task.06.bulk` are always invitations on shifts and need `manage_tasks` for the shift (otherwise `einteilung_nur_planer`).

**Staffing (`besetzung`).** Every shift in `cai.task.02.show`, `cai.task.01.list` and in the answers of create and update carries `besetzung`: `soll`, `obergrenze`, `bestaetigt`, `eingeladen`, `angefragt` (only with planning right, otherwise `null`), `fehlt`, `frei` (`null` = unlimited), `buchbar` and `self_takeover`. The CLI computes none of it itself; tasks that are no shift do not have the field.

**Confirm, reject, respond (`cai.task.12`).**

- `operation: confirm` (planners, `manage_tasks`): confirms a request; the answer is the assignment with `state: confirmed`.
- `operation: reject` (planners, `critical_write` with preview): rejects a request and deletes it; answer `{"rejected": true, "id": …}`. An assignment confirmed in the meantime stays (`zustand_passt_nicht`).
- `operation: respond` with `zusage` (`true`/`false`, only the invited person): `true` accepts (answer: the assignment with `state: confirmed`), `false` declines and deletes the invitation (answer `{"declined": true, "id": …}`).

Each of these operations writes exactly once. If the answer after saving does not have this form, the CLI reports `SAVED_RESPONSE_UNREADABLE` with the assignment's id: the change is saved, do not repeat it, view it with `show`.

**Refusals with a reason** (error `CONFLICT`, the reason is in `detail`; nothing was changed):

| Reason | Meaning |
|---|---|
| `anfrage_noetig` | The shift is not released and the call did not know the states, or an invitation or request exists already. Update the CLI, view the state with `show`. |
| `schicht_voll` | no free place left |
| `ueberschneidung` | The shift overlaps with one of your own invitations or confirmed assignments. |
| `zustand_passt_nicht` | The assignment is not in the needed state (respond only from `invited`, confirm and reject only from `requested`). |
| `schicht_begonnen` | only possible before the shift starts (confirm, decline) |
| `schicht_vorbei` | a response is only possible until the shift ends |
| `schicht_abgesagt`, `schicht_abgeschlossen` | The shift is cancelled or completed. |
| `keine_schicht` | Respond, confirm and reject exist only for shifts. |
| `typwechsel_mit_einteilungen` | Change the type of a task with assignments from or to shift only after removing them. |

Also `einteilung_nur_planer` (`PERMISSION_DENIED`: assignments to shifts in a bulk creation need `manage_tasks`) `mitglied_unbekannt` (`NOT_FOUND`: the member does not exist in the shift's club or is not active) and `nicht_gefunden` (`NOT_FOUND` for `confirm`, `reject`, `respond`: the assignment no longer exists or is not yours; a request made again has a new id). `mitglied_nicht_pruefbar` and `mitglieder_nicht_verfuegbar` (`CONFLICT`) mean the membership could not be checked just now and nothing was written; send the same call again later.

### Festival day of a task or shift (`day_event_id`)

DEV only (festival-areas v1 § 3 Nr. 5). At a festival whose areas are merged (`cai.event.44.area_merge`), tasks and shifts sit at the area of the whole festival; the festival day is set on the task. `cai.task.05.create`, `cai.task.06.bulk` (per task) and `cai.task.07.update` take the field `day_event_id`: the id of the festival day (UUID) or `null` for the whole festival. Without the field a new task applies to the whole festival and an update leaves the day unchanged; `null` in an update sets the task back to the whole festival.

Comvenio checks that the day belongs to the festival of the area and that the area is active on that day; the answer names `day_event_id` only when a day is set. If the answer comes back without the day sent, the CLI reports `SAVED_RESPONSE_UNREADABLE` with the id: the task is saved, but without a confirmed day; look at it with `cai.task.02.show`, do not repeat. Refusals (nothing was written): `task_day_tag_nicht_im_fest` (the day does not belong to the festival of the area, or the task is not at an area), `task_day_fest_nicht_umgestellt` (the festival's areas are not merged yet), `task_day_bereich_tag_inaktiv` (the area is not active on that day), `task_day_tag_passt_nicht` (the task belongs to the checklist of another festival day), `task_day_pruefung_nicht_moeglich` (`CONFLICT`: the day could not be checked just now, send again later).

### "Ich helfe gern": help offer for a festival (`cai.task.15.help_offer`)

DEV only (shift-confirmation v1.1). A member says: I want to help at this festival, even without a particular shift. The offer is no assignment: it takes no place, gives no rights, does not appear in the area team or in public, and nobody is notified. It only holds that the person wants to help and when they said so — no text, no days, no contact data. Every operation acts for the signed-in person; there is no field for another person. `festival_event_id` is always the id of the festival (festival root), never that of a festival day.

| `operation` | Input | Effect and answer |
|---|---|---|
| `help_offer_get` | `festival_event_id` | own state: `{festival_event_id, angeboten, angeboten_at}` |
| `help_offer_set` | `festival_event_id` | set the offer; sending it again changes nothing (`angeboten_at` stays). Answer like `help_offer_get` with `angeboten: true` |
| `help_offer_withdraw` | `festival_event_id` | withdraw the offer; it is deleted. Answer with `angeboten: false`. Also works after the festival and during a merge |
| `help_offers_list` | `festival_event_id`, `nur_ohne_einsatz` (`true`/`false`, default `false`) | list for planning, only with "manage tasks" (`manage_tasks`) as a club role at the festival and sight of the festival: `{festival_event_id, stand, gesamt, ohne_einsatz, angebote: [{member_id, angeboten_at, einsatz, anfrage_offen}]}` |
| `help_offers_mine` | – | all own offers: `{angebote: [{offer_id, angeboten_at, fest}]}`; `fest` is `{festival_event_id, titel, beginn}` or `null` when you may no longer see the festival |
| `help_offer_withdraw_mine` | `offer_id` | withdraw an own offer by its id, also without sight of the festival: `{offer_id, angeboten: false}` |

- **List:** ids only, no names and no contact data; names come from the member list. `einsatz: true` means the person is invited or confirmed at a shift of the festival. `anfrage_offen` counts their open requests only at shifts you may plan. `gesamt` counts all offers of active members, `ohne_einsatz` those without an assignment. With `nur_ohne_einsatz: true` only offers without an assignment are in `angebote`. Assigning works as before with `cai.task.08.assign` (invitation).
- **Visibility:** only people with `manage_tasks` at the festival see who wants to help; without this right Comvenio answers as for an unknown festival.
- **Deletion:** an offer is deleted when withdrawn, when the member leaves the club, after the end of the festival and when the festival is deleted. After the end or a cancellation the list shows no offers any more.
- **Saved but unreadable:** if the answer of `help_offer_set`, `help_offer_withdraw` or `help_offer_withdraw_mine` does not have this form after saving, the CLI reports `SAVED_RESPONSE_UNREADABLE` with the id of the festival or offer; do not repeat, check with `help_offer_get` or `help_offers_mine`.

**Refusals with a reason** (in `detail`; nothing was changed):

| Reason | Meaning |
|---|---|
| `help_offer_nicht_gefunden` (`NOT_FOUND`) | festival unknown, of another club or not visible, no active membership; for the list also: `manage_tasks` at the festival is missing; for `help_offer_withdraw_mine`: the offer is not yours or already deleted |
| `help_offer_keine_festwurzel` | this is a festival day; give the festival's id (`parent_event_id` of the day) |
| `help_offer_kein_fest` | the event is not a festival |
| `help_offer_fest_vorbei` | the festival is over or cancelled; no new offer, no list any more. Withdrawing still works |
| `help_offer_fest_wird_umgestellt` | the festival's areas are being merged right now; send again later |
| `help_offer_zu_viele_angebote` | the festival already has 2000 offers |
| `help_offer_pruefung_nicht_moeglich` | sight or membership could not be checked just now; nothing stored, never an empty list. Send again later |

### Warnings at shifts (planning warnings)

DEV only (fest-planungswarnungen v1). A shift is a task with `system_task_type: assign_shift`. Whoever may plan the shift gets a field `warnings` in the answer of `cai.task.05.create`, `cai.task.06.bulk` (per task), `cai.task.07.update`, `cai.task.08.assign` and `cai.task.09.done`; the write is stored anyway. Each entry has `code` and a fixed German `text`:

- `ausserhalb_fest`: „Die Zeit liegt außerhalb des Fests.“ (context of an event, the shift lies outside its festival)
- `doppelt_eingeteilt` with `member_id`: „Diese Person ist zur selben Zeit schon in einer anderen Schicht eingeteilt.“ (this person is already assigned to another shift at the same time). The other shift is not named; the member list gives the name for the `member_id`.
- `pruefung_unvollstaendig`: „Ob die Schicht im Zeitraum des Fests liegt, ließ sich gerade nicht prüfen.“ (could not be checked just now). Read again later.
- `aufbau_nach_beginn`: „Der Aufbau liegt nicht vor dem Beginn des Fests.“ (setup does not lie before the start of the festival; only with `task_phase: preparation`)
- `abbau_vor_ende`: „Der Abbau liegt nicht nach dem Ende des Fests.“ (teardown does not lie after the end of the festival; only with `task_phase: followup`)
- `zu_weit_vom_fest`: „Die Zeit liegt mehr als 14 Tage vom Fest entfernt.“ (more than 14 days away from the festival; only setup or teardown)
- `unbekannt`: „Unbekannter Hinweis des Dienstes.“ A warning this CLI does not know yet; update the CLI.

**Setup and teardown (`task_phase`).** On a shift (`system_task_type: assign_shift`), `task_phase: preparation` means setup ("Aufbau") and `followup` means teardown ("Abbau"); `execution` or no value is a shift during the festival. Setup must lie before the start of the festival (else `aufbau_nach_beginn`), teardown after its end (else `abbau_vor_ende`); both at most 14 days (336 hours) away from the festival (else `zu_weit_vom_fest`). Setup and teardown never get `ausserhalb_fest`; `doppelt_eingeteilt` still applies. The write is stored anyway.

An empty list means: checked, nothing found. A missing field means: not checked (no shift, no planning right or an older state of Comvenio). The CLI computes no warning itself. A member who signs up for an overlapping shift themselves is still refused by Comvenio.

### Maintaining contexts, notes and checklists

- `cai.task.11.context_list_show_create_update_delete` manages contexts; deleting is `critical_write`.
- `cai.task.13.note_list_add_update_delete` manages notes (`content`); deleting is `critical_write`.
- `cai.task.14.checklist_list_add_update_toggle_delete_reorder` manages checklist items, including toggling (`toggle`, done/open); deleting and reordering (`reorder`) are `critical_write`.

### Setting a personal task reminder

Not yet available as an action — do this in the web app.

### Scope boundary

Internal automation routes, specialized polling and scheduling-matrix models, and cross-cutting cleanup endpoints are not general club actions. The usual task, context, assignment, note and checklist workflow is fully reachable through the actions described here.

## Examples

```bash
comvenio action call cai.task.11.context_list_show_create_update_delete \
  --input '{"operation":"list","limit":50,"offset":0}'

comvenio action call cai.task.11.context_list_show_create_update_delete \
  --input '{"operation":"create","context":{"context_type":"event","context_id":"<event-id>","is_default":false}}'
```

```bash
comvenio action call cai.task.01.list --input '{"operation":"list","limit":50,"offset":0}'
comvenio action call cai.task.01.list --input '{"operation":"mine","limit":50,"offset":0}'
comvenio action call cai.task.02.show --input '{"task_id":"<task-id>"}'
comvenio action call cai.task.03.show_subtasks --input '{"task_id":"<task-id>"}'
comvenio action call cai.task.04.show_chain --input '{"task_id":"<task-id>"}'
```

`operation: mine` returns the tasks assigned to the current user.

```bash
comvenio action call cai.task.05.create --input '{
  "task": {
    "title": "Getränkestand besetzen",
    "task_context_id": "<task-context-id>",
    "description": "Zwei Schichten einteilen",
    "priority": "high",
    "status": "open",
    "department_id": "<department-id>",
    "due_date": "2026-07-20T18:00:00+02:00"
  }
}'
```

```bash
comvenio action call cai.task.06.bulk --input '{
  "items": [
    {
      "task": { "title": "Dartboards aufbauen", "task_context_id": "<task-context-id>", "priority": "high" },
      "checklist_items": [{ "title": "Werkzeug prüfen", "order_index": 0 }],
      "assignments": [{ "member_id": "<member-id>", "is_responsible": true }]
    }
  ]
}'
# response returns preview_id, confirmation_token, target, current state, diff and risk
comvenio action confirm \
  --preview-id <preview-id> \
  --confirmation-token=<confirmation-token> \
  --idempotency-key <idempotency-key>
```

```bash
comvenio action call cai.task.07.update --input '{"task_id":"<task-id>","changes":{"title":"Neuer Titel","priority":"medium"}}'
comvenio action call cai.task.07.update --input '{"task_id":"<task-id>","changes":{"status":"in_progress"}}'
comvenio action call cai.task.07.update --input '{"task_id":"<task-id>","changes":{"status":"cancelled"}}'
comvenio action call cai.task.09.done --input '{"task_id":"<task-id>","completed_at":"2026-07-20T19:00:00+02:00"}'

comvenio action call cai.task.10.delete --input '{"task_id":"<task-id>"}'
# response returns preview_id, confirmation_token, target, current state, diff and risk
comvenio action confirm \
  --preview-id <preview-id> \
  --confirmation-token=<confirmation-token> \
  --idempotency-key <idempotency-key>
```

```bash
comvenio action call cai.task.08.assign --input '{"task_id":"<task-id>","assignment":{"member_id":"<member-id>","is_responsible":true}}'

comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"list","task_id":"<task-id>"}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"show","assignment_id":"<assignment-id>"}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"update","assignment_id":"<assignment-id>","is_responsible":false}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"delete","assignment_id":"<assignment-id>"}'

# Shifts (DEV only): confirm or reject a request, accept or decline an invitation
comvenio action call cai.task.07.update --input '{"task_id":"<shift-id>","changes":{"self_takeover":true}}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"confirm","assignment_id":"<assignment-id>"}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"reject","assignment_id":"<assignment-id>"}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"respond","assignment_id":"<assignment-id>","zusage":true}'
```

```bash
comvenio action call cai.task.11.context_list_show_create_update_delete --input '{"operation":"show","context_id":"<context-id>"}'
comvenio action call cai.task.11.context_list_show_create_update_delete --input '{"operation":"update","context_id":"<context-id>","is_default":true}'
comvenio action call cai.task.11.context_list_show_create_update_delete --input '{"operation":"delete","context_id":"<context-id>"}'

comvenio action call cai.task.13.note_list_add_update_delete --input '{"operation":"list","task_id":"<task-id>"}'
comvenio action call cai.task.13.note_list_add_update_delete --input '{"operation":"add","task_id":"<task-id>","content":"Getränkebestellung geprüft"}'
comvenio action call cai.task.13.note_list_add_update_delete --input '{"operation":"update","note_id":"<note-id>","content":"Aktualisierter Text"}'
comvenio action call cai.task.13.note_list_add_update_delete --input '{"operation":"delete","note_id":"<note-id>"}'

comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"list","task_id":"<task-id>"}'
comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"add","task_id":"<task-id>","item":{"title":"Getränke bestellen","order_index":0}}'
comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"update","item_id":"<item-id>","changes":{"title":"Getränke bestellen (60 Kästen)"}}'
comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"toggle","item_id":"<item-id>"}'
comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"delete","item_id":"<item-id>"}'
comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"reorder","task_id":"<task-id>","ordered_ids":["<item-id-1>","<item-id-2>"]}'
```

Deleting or reordering checklist calls, deleting a context, note or assignment, and `bulk` are `critical_write` and run through the same preview/confirm sequence shown above for `cai.task.10.delete`. The verified fields per action are also shown by `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"task"}'`.

```bash
# Festival day of a shift (DEV only): set the day or go back to the whole festival
comvenio action call cai.task.07.update --input '{"task_id":"<shift-id>","changes":{"day_event_id":"<festival-day-id>"}}'
comvenio action call cai.task.07.update --input '{"task_id":"<shift-id>","changes":{"day_event_id":null}}'

# "Ich helfe gern" (DEV only)
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offer_set","festival_event_id":"<festival-id>"}'
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offer_get","festival_event_id":"<festival-id>"}'
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offer_withdraw","festival_event_id":"<festival-id>"}'
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offers_list","festival_event_id":"<festival-id>","nur_ohne_einsatz":true}'
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offers_mine"}'
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offer_withdraw_mine","offer_id":"<offer-id>"}'
```

## Commands and actions

<!-- gen:docs befehle -->

**task**

- `cai.task.01.list` — list, mine (read) · Scopes: `task.read`, `club.read`
- `cai.task.02.show` — show (read) · Scopes: `task.read`
- `cai.task.03.show_subtasks` — show (read) · Scopes: `task.read`
- `cai.task.04.show_chain` — show (read) · Scopes: `task.read`
- `cai.task.05.create` — create (change) · Scopes: `task.write`
- `cai.task.06.bulk` — create (change with confirmation) · Scopes: `task.write`
- `cai.task.07.update` — update (change) · Scopes: `task.write`
- `cai.task.08.assign` — assign (change) · Scopes: `task.write`
- `cai.task.09.done` — complete (change) · Scopes: `task.write`
- `cai.task.10.delete` — delete (change with confirmation) · Scopes: `task.write`
- `cai.task.11.context_list_show_create_update_delete` — list, show, create, update, delete (read, change, change with confirmation) · Scopes: `task.read`, `task.write`
- `cai.task.12.assignment_list_show_update_delete` — list, show, update, delete, confirm, reject, respond (read, change, change with confirmation) · Scopes: `task.read`, `task.write`
- `cai.task.13.note_list_add_update_delete` — list, add, update, delete (read, change, change with confirmation) · Scopes: `task.read`, `task.write`
- `cai.task.14.checklist_list_add_update_toggle_delete_reorder` — list, add, update, toggle, delete, reorder (read, change, change with confirmation) · Scopes: `club.read`, `task.write`
- `cai.task.15.help_offer` — help_offer_get, help_offer_set, help_offer_withdraw, help_offers_list, help_offers_mine, help_offer_withdraw_mine (read, change) · Scopes: `task.read`, `task.write`
- Fields and values: `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"task"}'` (the sign-in sets `club_id` — never in `--input`)
<!-- /gen:docs -->

## Errors

- `VALIDATION_FAILED` — a required field such as title or context ID is missing, or a status change is not allowed (for example, back to `open`). More: `comvenio help fehler VALIDATION_FAILED`
- `NOT_FOUND` — the task, context, assignment, note or checklist item does not exist or is not visible. More: `comvenio help fehler NOT_FOUND`
- `PERMISSION_DENIED` — the scopes are correct, but the club role does not allow this task action. More: `comvenio help fehler PERMISSION_DENIED`
- `SCOPE_REQUIRED` — the sign-in is missing the required task scope, for example for writing. More: `comvenio help fehler SCOPE_REQUIRED`
- `CONFLICT` — the task was changed in the meantime, or does not allow the requested status change in its current state. More: `comvenio help fehler CONFLICT`
- `OUTCOME_UNKNOWN` — for a write action, the server response was missing; before retrying, use a read action to check whether the change already landed. More: `comvenio help fehler OUTCOME_UNKNOWN`
