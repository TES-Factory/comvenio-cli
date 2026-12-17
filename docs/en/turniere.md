---
id: turniere
kategorie: thema
domaenen: [tournament]
stichwoerter: [tournaments, draw, schedule, results, standings, competition]
---

# Tournaments

## Purpose

The actions of the `tournament` domain manage tournaments through tournament series and their
concrete executions: register participants, run the draw, generate a schedule, record results and
view the standings. A match pairs participants — a team, an individual, or a doubles pair — not
necessarily a fixed Comvenio team.

## Requirements and permissions

Sign in with `comvenio login`; which actions your club enables and which scopes they need is shown by
`comvenio action list --json`.

- Creating, updating or deleting tournaments, and editing participants, the draw, the schedule or
  results, is a club administration task and requires a sign-in with the matching write scopes.
- Public registration and spectator viewing run through the web interface, not through this CLI.
- `--json` returns the machine-readable output for scripts and agents; instead of `--input '<json>'`,
  larger inputs can also be passed with `--file <path>`.

A critical (`critical_write`) action first returns a preview with a `preview_id` and
`confirmation_token`; only `comvenio action confirm --preview-id … --confirmation-token=…
--idempotency-key …` executes it.

## Workflows

### Creating a tournament series

1. Create a series with a title, sport, format family, template, participation mode, eligible scope
   and rules configuration — not critical.
2. List series, view a single one — not critical; update it — not critical; delete it — critical.

```bash
comvenio action call cai.tournament.03.series_create \
  --input '{"series":{"title":"Club darts championship","description":"Annual club tournament","sport_key":"darts","format_family":"group_knockout","template_key":"darts_group_knockout","participation_mode":"internal","eligible_scope":"club","eligible_department_ids":[],"rules_config":{},"default_phase_pipeline":[],"is_public":true}}' --json

comvenio action call cai.tournament.01.series_list --input '{"limit":20,"offset":0}' --json
comvenio action call cai.tournament.02.series_show --input '{"series_id":"<series-id>"}' --json
comvenio action call cai.tournament.04.series_update \
  --input '{"series_id":"<series-id>","changes":{"is_public":false}}' --json

comvenio action call cai.tournament.05.series_delete --input '{"series_id":"<series-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Creating an execution from a series

A tournament is always created as a concrete execution of a series — there is deliberately no second,
series-less way to create a tournament.

1. Create an execution from a series with a title, tournament mode, start and end time, registration
   deadline, and minimum and maximum number of participants — not critical.
2. Optionally link the execution to an event, or remove that link again (`event_id` set to `null`) —
   not critical.

```bash
comvenio action call cai.tournament.06.execution_create \
  --input '{"series_id":"<series-id>","execution":{"title":"Club darts championship 2026","tournament_mode":"group_knockout","start_date":"2026-09-05T10:00:00+02:00","end_date":"2026-09-05T20:00:00+02:00","registration_deadline":"2026-08-31T23:59:59+02:00","min_teams":4,"max_teams":32,"team_size":1}}' --json

comvenio action call cai.tournament.07.execution_link \
  --input '{"tournament_id":"<tournament-id>","event_id":"<event-id>"}' --json
```

### Controlling a tournament

1. List tournaments, view a single one — not critical.
2. Update it — not critical; delete it — critical.
3. Set the status (draft, registration, draw, scheduled, active, completed, cancelled, archived) —
   critical.
4. Start or reset a tournament — critical.

```bash
comvenio action call cai.tournament.08.list --input '{"limit":20,"offset":0}' --json
comvenio action call cai.tournament.09.show \
  --input '{"tournament_id":"<tournament-id>","timezone":"Europe/Berlin"}' --json
comvenio action call cai.tournament.10.update \
  --input '{"tournament_id":"<tournament-id>","changes":{"title":"Club darts championship 2026 — final day"}}' --json

comvenio action call cai.tournament.12.status \
  --input '{"tournament_id":"<tournament-id>","status":"registration"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json

comvenio action call cai.tournament.19.start --input '{"tournament_id":"<tournament-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Managing participants

1. List a tournament's participants — not critical.
2. Register a team (`cai.tournament.14.mannschaft`, participant kind fixed to `team`) or an
   individual/pair (`cai.tournament.15.participant`) — not critical; the registration status defaults
   to `confirmed` and can be overridden when registering.
3. Withdraw a participant (`mode: cancel` — annulling, ahead of a redraw — or `mode: walkover` —
   scored in the opponent's favor) — critical — or reinstate one — not critical.
4. Fully remove a participant (a stronger, soft deletion) — critical.

```bash
comvenio action call cai.tournament.13.participants --input '{"tournament_id":"<tournament-id>","limit":100}' --json

comvenio action call cai.tournament.14.mannschaft \
  --input '{"tournament_id":"<tournament-id>","name":"SV Motzing AH","participant_kind":"team","registration_status":"confirmed","seed":1}' --json
comvenio action call cai.tournament.15.participant \
  --input '{"tournament_id":"<tournament-id>","name":"Max Muster","participant_kind":"individual","registration_status":"confirmed"}' --json

comvenio action call cai.tournament.16.participant_withdraw \
  --input '{"tournament_id":"<tournament-id>","participant_id":"<participant-id>","mode":"walkover"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json

comvenio action call cai.tournament.17.participant_reinstate \
  --input '{"tournament_id":"<tournament-id>","participant_id":"<participant-id>"}' --json
comvenio action call cai.tournament.18.participant_remove \
  --input '{"tournament_id":"<tournament-id>","participant_id":"<participant-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

Without an explicit withdrawal mode, the current tournament state decides the approach.

### Running the draw

1. Create a draw with a strategy, fixed assignments and knockout configuration — not critical; this
   first creates a draw session.
2. Confirm the draw — critical, materializes the matches. A confirmation is additive.
3. For a completely new draw: `redraw` — critical, resets, deletes all existing matches, creates a new
   draw session and confirms it in one step.

```bash
comvenio action call cai.tournament.26.draw \
  --input '{"tournament_id":"<tournament-id>","draw_plan":{"strategy":"manual","fixed_assignments":[{"participant_id":"<id-1>","group_key":"A"},{"participant_id":"<id-2>","group_key":"B"}],"knockout_config":{"qualified_per_group":2,"third_place_match":true,"play_all_placements":false,"placement_mode":"direct"}}}' --json

comvenio action call cai.tournament.27.draw_confirm --input '{"tournament_id":"<tournament-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json

comvenio action call cai.tournament.23.redraw \
  --input '{"tournament_id":"<tournament-id>","draw_plan":{"strategy":"manual"}}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

Withdrawn participants are not drawn again in any of the three variants.

### Generating a schedule and scheduling individual matches

1. List a tournament's matches.
2. Generate a schedule automatically — with match and break duration, number of fields/lanes and the
   first kickoff time; first with `dry_run: true`, then committed — critical. Automatic object
   bookings can be turned off with `auto_book: false`.
3. Schedule an individual match specifically — with start and end time, location, status and match
   number — not critical.
4. As needed, delete individual matches (critical), clear all matches for a phase (critical), or reset
   the whole tournament (critical).

```bash
comvenio action call cai.tournament.20.matches \
  --input '{"tournament_id":"<tournament-id>","timezone":"Europe/Berlin","limit":100}' --json

comvenio action call cai.tournament.28.schedule_generate \
  --input '{"tournament_id":"<tournament-id>","match_minutes":15,"break_minutes":3,"field_count":2,"first_kickoff":"2026-09-05T10:00:00+02:00","dry_run":true}' --json

comvenio action call cai.tournament.28.schedule_generate \
  --input '{"tournament_id":"<tournament-id>","match_minutes":15,"break_minutes":3,"field_count":2,"first_kickoff":"2026-09-05T10:00:00+02:00","dry_run":false}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json

comvenio action call cai.tournament.29.match_schedule \
  --input '{"match_id":"<match-id>","starts_at":"2026-09-05T10:00:00+02:00","ends_at":"2026-09-05T10:15:00+02:00","location":"Board 1","match_number":1,"schedule_status":"proposed"}' --json

comvenio action call cai.tournament.30.match_delete --input '{"match_id":"<match-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
comvenio action call cai.tournament.21.matches_clear \
  --input '{"tournament_id":"<tournament-id>","phase":"group"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Recording results

`match_result` is not critical (results can be corrected in draft before the schedule is finally
confirmed).

1. Record a football-style or goal-based result with home and away goals.
2. Record a tennis-style or set-based result through `score` with a set sequence, including tiebreak
   and match-tiebreak notation.
3. Record a special outcome — walkover (`walkover`), no-show (`no_show`), retirement (`retired`) with
   a partial score, or a no-contest for both sides (`no_contest`). Only one special outcome is allowed
   per call; walkover, no-show and retirement additionally require `winner_side_id`.

```bash
comvenio action call cai.tournament.31.match_result \
  --input '{"match_id":"<match-id>","result_type":"played","score_home":3,"score_away":1}' --json

comvenio action call cai.tournament.31.match_result \
  --input '{"match_id":"<match-id>","result_type":"walkover","winner_side_id":"home"}' --json

comvenio action call cai.tournament.31.match_result \
  --input '{"match_id":"<match-id>","result_type":"retired","winner_side_id":"away","score":{"sets":"6:3,2:1"}}' --json
```

### Setting a result deadline

1. View the current configuration (`show`, not critical).
2. Set a deadline for a phase with a specific time (`set_deadline`, not critical), or set the policy —
   manual or automatic no-contest (`set_policy`, not critical).

```bash
comvenio action call cai.tournament.32.deadline \
  --input '{"operation":"show","tournament_id":"<tournament-id>","phase":"group"}' --json
comvenio action call cai.tournament.32.deadline \
  --input '{"operation":"set_deadline","tournament_id":"<tournament-id>","phase":"group","deadline_at":"2026-09-05T18:00:00+02:00"}' --json
comvenio action call cai.tournament.32.deadline \
  --input '{"operation":"set_policy","tournament_id":"<tournament-id>","policy":"auto_no_contest"}' --json
```

### Standings and preview

1. Retrieve the current standings — not critical.
2. Generate a local preview as HTML — critical; it does not change the tournament but counts as an
   export.

```bash
comvenio action call cai.tournament.24.standings --input '{"tournament_id":"<tournament-id>"}' --json

comvenio action call cai.tournament.25.preview \
  --input '{"tournament_id":"<tournament-id>","output_format":"html"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Not yet available as an action / scope

Public registration and spectator viewing belong to the web interface, not to this actions area.

## Examples

Create a tournament series and an execution:

```bash
comvenio action call cai.tournament.03.series_create \
  --input '{"series":{"title":"Club darts championship","description":"Annual club tournament","sport_key":"darts","format_family":"group_knockout","template_key":"darts_group_knockout","participation_mode":"internal","eligible_scope":"club","eligible_department_ids":[],"rules_config":{},"default_phase_pipeline":[],"is_public":true}}' --json

comvenio action call cai.tournament.06.execution_create \
  --input '{"series_id":"<series-id>","execution":{"title":"Club darts championship 2026","tournament_mode":"group_knockout","start_date":"2026-09-05T10:00:00+02:00","end_date":"2026-09-05T20:00:00+02:00","registration_deadline":"2026-08-31T23:59:59+02:00","min_teams":4,"max_teams":32,"team_size":1}}' --json
```

Register and withdraw a participant:

```bash
comvenio action call cai.tournament.14.mannschaft \
  --input '{"tournament_id":"<tournament-id>","name":"SV Motzing AH","participant_kind":"team","registration_status":"confirmed","seed":1}' --json

comvenio action call cai.tournament.16.participant_withdraw \
  --input '{"tournament_id":"<tournament-id>","participant_id":"<participant-id>","mode":"walkover"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

Run and confirm the draw:

```bash
comvenio action call cai.tournament.26.draw \
  --input '{"tournament_id":"<tournament-id>","draw_plan":{"strategy":"manual","fixed_assignments":[{"participant_id":"<id-1>","group_key":"A"},{"participant_id":"<id-2>","group_key":"B"}],"knockout_config":{"qualified_per_group":2,"third_place_match":true,"play_all_placements":false,"placement_mode":"direct"}}}' --json
comvenio action call cai.tournament.27.draw_confirm --input '{"tournament_id":"<tournament-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

Generate a schedule (dry run, then committed):

```bash
comvenio action call cai.tournament.28.schedule_generate \
  --input '{"tournament_id":"<tournament-id>","match_minutes":15,"break_minutes":3,"field_count":2,"first_kickoff":"2026-09-05T10:00:00+02:00","dry_run":true}' --json
comvenio action call cai.tournament.28.schedule_generate \
  --input '{"tournament_id":"<tournament-id>","match_minutes":15,"break_minutes":3,"field_count":2,"first_kickoff":"2026-09-05T10:00:00+02:00","dry_run":false}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

Record results:

```bash
comvenio action call cai.tournament.31.match_result \
  --input '{"match_id":"<match-id>","result_type":"played","score_home":3,"score_away":1}' --json
comvenio action call cai.tournament.31.match_result \
  --input '{"match_id":"<match-id>","result_type":"walkover","winner_side_id":"home"}' --json
```

Set a deadline and retrieve the standings:

```bash
comvenio action call cai.tournament.32.deadline \
  --input '{"operation":"set_deadline","tournament_id":"<tournament-id>","phase":"group","deadline_at":"2026-09-05T18:00:00+02:00"}' --json
comvenio action call cai.tournament.24.standings --input '{"tournament_id":"<tournament-id>"}' --json
```

## Concepts and how they connect

- **Tournament series** — the recurring frame of a tournament: title, sport, format family,
  template, participation mode, eligible scope and rules. A series is never played.
- **Execution** (tournament) — one concrete edition of a series, with tournament mode, period,
  registration deadline and number of participants. Participants, draw, matches and table always
  belong to an execution.
- **Participant** — whoever plays in a match: a team, an individual or a doubles pair, not
  necessarily a fixed Comvenio team.
- **Draw** — assigns participants to groups or pairings. It first arises as a draw session; only
  the confirmation creates the matches.
- **Schedule** — the matches of an execution with time, place and field/lane; generated
  automatically or set match by match.
- **Table** — the current standings, calculated from the recorded results.
- **Result deadline** — the point in time by which the results of a phase should be recorded, and
  the policy afterwards: manual or automatic no-contest.
- **Special result** — a result without a regular match: walkover, no-show, retirement or mutual
  no-contest; at most one per match.

How they connect: tournament series → execution → participants → draw → schedule → results →
table. An execution can be linked to a date from "Events", but is not an event itself.

## Frequently asked questions

**What is the difference between a series and an execution?**
The series is the frame that stays the same every year, such as the "Club darts championship". The
execution is the concrete edition, such as "Club darts championship 2026". Matches, draws and
standings only exist in the execution.

**Can I create a tournament without a series?**
No. A tournament always arises as an execution of a series; there is deliberately no second path
without a series. For a one-off tournament, create a series and an execution from it.

**What happens to the matches when I draw again?**
`redraw` resets, deletes all previous matches and confirms a new draw in one step. A regular
confirmation (`draw_confirm`) only adds. Withdrawn participants are never drawn again.

**What is the difference between `cancel` and `walkover` when withdrawing?**
`cancel` takes the participant out by annulment, meant for before a new draw. `walkover`
scores their matches in favour of the opponent. Without an explicit mode, the tournament state
decides.

**Is a tournament an event?**
No. It can be linked to a date so it appears in the calendar, but it is managed exclusively
through the `tournament` actions.

## How it works in the web app

<!-- gen:docs web-app -->

The web app guide follows as soon as interface specifications with code anchors are available.

<!-- /gen:docs web-app -->

## Commands and actions

### Plan a recurring tournament

1. Use `cai.turnier.02.series` with `create` to set the sport, `slug`, `appearance` and `visibility`. Only tournament managers may change the series.
2. In `cai.turnier.11.tracks`, use `list` with `series_id` or `list_club` across series. Limit suggestions with `suggest_until`, for example `2028-01-31`. Use `create` with `series_id` and `title`. For recurring events supply both `every_years` (1–10) and `month` (1–12). Use `update` with `track_id`, `version` and `changes`. Set `every_years` to `null` to stop suggestions. Confirm `delete` only for tracks without editions or historical entries.
3. In `cai.turnier.03.tournament`, use `create` with `series_id` and either `track_id` or a new `track` with title and recurrence. Use `update` with `changes.track_id` to assign an edition or `null` to detach it. Only one draft or open edition is allowed per track.
4. Use `copy_from` for the previous rules or pick a preset from `cai.turnier.01.presets`. See `schema` for settings and `sports_meta` for sports. Include `places` and `registration` if needed. Reuse the same `request_key` for an identical retry. Copies omit registrations, results, consent to show names and bookings.

Example input for `cai.turnier.11.tracks`

```json
{"operation":"create","series_id":"<series>","title":"Winterwatten","every_years":1,"month":1}
```

### Add a past year

Only tournament managers can read and write historical entries in `cai.turnier.02.series`. `history_list` takes `series_id`. `history_add` takes `series_id`, `year` from 1900 through last year, `title` and optional `track_id`. For `champion_label` or `story` set `informed` to `true` only if those named were informed or only clubs or teams are mentioned. For youth tournaments use team or club names only.

Use `history_update` with `history_id`, `version` and `changes`. Clear a text with `null`. Confirm `history_delete` to delete permanently. Entries stay out of public chronicles and rankings. Text follows the winners’ retention period from year end, capped at ten years when the period is unlimited.

### Places and start

- In `cai.turnier.12.places`, players and managers use `list` to see places. Managers use `create` with `places` for up to 60 named places. Avoid personal names. Use `parent_id` for a small pitch, or `parent_name` when creating the edition.
- `from_layout` takes `layout_id`, `layout_version` and optional `item_ids`. `unlink_layout` removes the link. **No booking is made.** Later changes require manual updates.
- `update` takes `place_id`, `version` and `changes`. `reorder` takes all `place_ids`. Confirm `delete` to remove an unused place.
- With results permissions, `block` and `unblock` affect the tournament only. `move` takes `tournament_id` and `to_place_id` with exactly one of `game_id` for Watten, `match_id` for tennis or football, or `from_place_id` for all open games at a place.
- Managers use `readiness` in `cai.turnier.05.control` to check what is missing. Pair single sign-ups using `pair` first. For the first Watten round, `draw_preview` returns `seed` and `draw_fingerprint`. Pass them to `start` as `seed` and `expect_fingerprint`. Deleting a running edition also requires `confirm` set to `true`.

### Scoresheets and retries

Use `entry` in `cai.turnier.10.scoresheet` or `sheet_entry` in `cai.turnier.12.play` with a stable `client_entry_id`, previous count `after_seq` and `writer_gen`. To undo the latest entry set `kind` to `correction` and specify `undoes_seq`. Use `claim` with `takeover` set to `true` to take over writing, then reload the sheet.

Use `client_op_id` and `expect_version` from `result_version` for `set`, `confirm` and the opposing side’s `dispute`. This also applies to `match_set`, `match_confirm`, `match_dispute` and management via `cai.turnier.08.result` and `cai.turnier.15.matches`. For `table_set`, `table_confirm`, `table_dispute`, `table_claim` and `table_release` supply `tournament_id` and `table_no`. Include `game_id` whenever checking versions or retrying. Reuse an identifier only for an identical retry.

<!-- gen:docs befehle -->

**tournament**

- `cai.tournament.01.series_list` — list (read) · Scopes: `event.read`
- `cai.tournament.02.series_show` — show (read) · Scopes: `event.read`
- `cai.tournament.03.series_create` — create (change) · Scopes: `event.write`
- `cai.tournament.04.series_update` — update (change) · Scopes: `event.write`
- `cai.tournament.05.series_delete` — delete (change with confirmation) · Scopes: `event.write`
- `cai.tournament.06.execution_create` — create (change) · Scopes: `event.write`
- `cai.tournament.07.execution_link` — link (change) · Scopes: `event.write`
- `cai.tournament.08.list` — list (read) · Scopes: `event.read`
- `cai.tournament.09.show` — show (read) · Scopes: `event.read`
- `cai.tournament.10.update` — update (change) · Scopes: `event.write`
- `cai.tournament.11.delete` — delete (change with confirmation) · Scopes: `event.write`
- `cai.tournament.12.status` — set (change with confirmation) · Scopes: `event.write`
- `cai.tournament.13.participants` — list (read) · Scopes: `event.read`
- `cai.tournament.14.mannschaft` — create (change) · Scopes: `event.write`
- `cai.tournament.15.participant` — create (change) · Scopes: `event.write`
- `cai.tournament.16.participant_withdraw` — withdraw (change with confirmation) · Scopes: `event.write`
- `cai.tournament.17.participant_reinstate` — reinstate (change) · Scopes: `event.write`
- `cai.tournament.18.participant_remove` — remove (change with confirmation) · Scopes: `event.write`
- `cai.tournament.19.start` — start (change with confirmation) · Scopes: `event.write`
- `cai.tournament.20.matches` — list (read) · Scopes: `event.read`
- `cai.tournament.21.matches_clear` — clear (change with confirmation) · Scopes: `event.write`
- `cai.tournament.22.reset` — reset (change with confirmation) · Scopes: `event.write`
- `cai.tournament.23.redraw` — redraw (change with confirmation) · Scopes: `event.write`
- `cai.tournament.24.standings` — show (read) · Scopes: `event.read`
- `cai.tournament.25.preview` — export (change with confirmation) · Scopes: `event.read`, `files.export`
- `cai.tournament.26.draw` — create (change) · Scopes: `event.write`
- `cai.tournament.27.draw_confirm` — confirm (change with confirmation) · Scopes: `event.write`
- `cai.tournament.28.schedule_generate` — generate (change with confirmation) · Scopes: `event.write`
- `cai.tournament.29.match_schedule` — set (change) · Scopes: `event.write`
- `cai.tournament.30.match_delete` — delete (change with confirmation) · Scopes: `event.write`
- `cai.tournament.31.match_result` — set (change) · Scopes: `event.write`
- `cai.tournament.32.deadline` — show, set_deadline, set_policy (read, change) · Scopes: `event.read`, `event.write`
- `cai.turnier.01.presets` — list (read) · Scopes: `event.read`
- `cai.turnier.02.series` — history_list, history_add, history_update, history_delete, list, show, create, update (read, change with confirmation, change) · Scopes: `event.read`, `event.write`
- `cai.turnier.03.tournament` — list, show, create, update, delete, anonymize (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.04.entries` — add, update, withdraw, reinstate (change, change with confirmation) · Scopes: `event.write`
- `cai.turnier.05.control` — readiness, draw_preview, open, draft, start, next_round, finish, cancel, reset (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.06.pairings` — set (change) · Scopes: `event.write`
- `cai.turnier.07.games` — list (read) · Scopes: `event.read`
- `cai.turnier.08.result` — set, confirm, table_set, table_confirm, claim, release, table_claim, table_release (change) · Scopes: `event.write`
- `cai.turnier.09.evaluate` — standings, summary (read) · Scopes: `event.read`
- `cai.turnier.10.scoresheet` — create, show, entry, list (change, read) · Scopes: `event.write`, `event.read`
- `cai.turnier.11.registration` — status, configure, list, pair, remove_solo, register, mine, invite, accept, withdraw, hide_name, invitations_create, invitations_list, invitation_revoke (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.11.tracks` — list, list_club, create, update, delete (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.12.places` — list, create, from_layout, unlink_layout, update, reorder, block, unblock, delete, move (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.12.play` — table_set, table_confirm, table_dispute, table_claim, table_release, tournament, games, standings, claim, release, set, confirm, dispute, sheet_create, sheet_entry, sheet_list, matches, bracket, groups, match_set, match_confirm, match_dispute (change with confirmation, read, change) · Scopes: `event.write`, `event.read`
- `cai.turnier.13.competitions` — list, create, update, delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.14.tennis_draw` — seeds_list, seeds_set, byes_set, groups_set, bracket (read, change) · Scopes: `event.read`, `event.write`
- `cai.turnier.15.matches` — list, groups, set, confirm, patch (read, change) · Scopes: `event.read`, `event.write`
- `cai.turnier.16.view` — rankings, chronicle, head_to_head, club_tournaments, rankings_objection, tournament, games, match, ticker, series, resolve, player_card, react, tip (read, change with confirmation, change) · Scopes: `event.read`, `event.write`
<!-- /gen:docs -->

## Errors

- `PERMISSION_DENIED` — the sign-in does not carry the write permissions needed to edit a tournament,
  its participants, draw, schedule or results. See `comvenio help fehler PERMISSION_DENIED`.
- `VALIDATION_FAILED` — a field is missing or does not fit, for example an incomplete series, a
  result submitted without the required winner, or more than one special outcome in a single call.
  See `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND` — the given series, tournament, participant or match ID does not belong to a visible
  entry. See `comvenio help fehler NOT_FOUND`.
- `CONFLICT` — an action contradicts the current tournament state, for example a result for a match
  that is already completed, or a draw without a prior reset while a schedule already exists. See
  `comvenio help fehler CONFLICT`.
- `SCOPE_REQUIRED` — the sign-in was granted without the scope required for a tournament write action.
  See `comvenio help fehler SCOPE_REQUIRED`.
- `OUTCOME_UNKNOWN` — a critical action (set status, start, reset, delete, confirm draw, commit
  schedule) was not clearly confirmed after `action confirm`; check the current state with a read
  before retrying. See `comvenio help fehler OUTCOME_UNKNOWN`.
- `USAGE_ERROR` — a command the CLI no longer has; find the matching action with
  `comvenio action list`. See `comvenio help fehler USAGE_ERROR`.
