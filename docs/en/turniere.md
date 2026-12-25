---
id: turniere
kategorie: thema
domaenen: [tournament]
stichwoerter: [tournaments, draw, schedule, results, standings, competition, series, track, rhythm, historical entry, playing areas, tables]
---

# Tournaments

## Purpose

The actions of the `tournament` domain manage tournaments through tournament series and their
concrete executions: register participants, run the draw, generate a schedule, record results and
view the standings. A match pairs participants — a team, an individual, or a doubles pair — not
necessarily a fixed Comvenio team.

For Watten, tennis and football, see [hidden results and awards](turnier-ansicht.md). The organiser can release all results at once or reveal places step by step.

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

### Edit an edition and manage a series

For [Watten](watten-turnier.md), [tennis](tennis-turnier.md) and football, use `cai.turnier`.
Check that `capabilities.tournament_management` in `cai.turnier.01.presets` reports both `supported`
and `enabled`. Organisers use `cai.turnier.03.tournament` with `show` to read the current `version`,
registration settings and `editable_fields`. Pass the displayed version as `expected_version`.
For example, reschedule the tournament and make registration free in one operation.

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament>","expected_version":12,"changes":{"starts_at":"2027-03-20T14:00:00+01:00","settings":{"entry_fee":0},"registration":{"closes_at":"2027-03-18T18:00:00+01:00","partner_mode":"organizer"}}}' --json
```

Check Berlin time, the fee and who can see the change. Use `comvenio action confirm` with the preview details
to save all changes together. Notify participants yourself. After a conflict refresh and review again.
Depending on the stage you can also change `title`, `venue` and `visibility`. Omit fields to keep them.
Use `null` to clear the start, venue, fee or deadline. Registration must close before the start.
The fee applies to each confirmed main entry, including existing entries. Use whole euros from 0 to 100000.
No payment is collected. To change the main fee through `cai.turnier.13.competitions` and `update`, include
`tournament_id`, `competition_id` and the edition version. Use `cai.turnier.11.registration` with `configure`
for separate registration changes.

Use `cai.turnier.02.series` with `list` and `state` set to `active`, `archived` or `all`.
Before each change read `show` with `series_id`. Check counts and available actions in `lifecycle`.
Supply `series_id` and the **series version** as `expected_version`.

- `delete` permanently removes only an empty series without editions, tracks or historical entries. Links expire.
- `archive` requires a nonempty series with no active edition. Drafts count as active. Direct links retain their visibility.
- `restore` allows new editions again. Existing access stays unchanged.

Review each preview. The older series actions below use different identifiers.

### Recurring tournament with series and track

A **series** groups tournaments. A **track** is one tournament in it with a rhythm of its own, such as the winter
Watten every year in January and the summer Watten every four years in August. An **edition** is the single tournament of
one year. Whoever may manage tournaments may create and change all of this.

1. Create the series with `cai.turnier.02.series` and `create`: `title` and `sport` (`watten`, `tennis` or `football`),
   optionally the short name (`slug`), the look (`appearance`) and the visibility (`visibility`).
2. Create the track with `cai.turnier.11.tracks` and `create`. The rhythm consists of `every_years` (1 to 10) and
   `month` (1 to 12), always both together. Without them Comvenio does not suggest dates.
3. Read what is coming up with `list` (one series) or `list_club` (every series of the club). `suggestion` gives date and
   time of the next tournament and, as `copy_from`, the last edition to copy. `suggest_until` shows only tracks with a
   suggestion up to that day.
4. Create the edition with `cai.turnier.03.tournament` and `create`: `series_id` together with `track_id`, or a new track in
   `track`. `copy_from` takes over the rules of an earlier tournament, but no registrations, results, bookings or
   consent to names. The visibility is taken over too: a public tournament makes a copy that is public at once; the
   answer says in `visibility_note` who sees it. Otherwise choose a `preset`. Send `places` and `registration` along if you need them.
5. Assign an existing tournament to a track of its series with `update` and `changes.track_id`; `null` detaches it.

Each track has at most one edition that has not started yet. A track can only be deleted once no edition and no historical
entry belongs to it.

```bash
comvenio action call cai.turnier.02.series --input '{"operation":"create","title":"Watten in Musterort","sport":"watten"}' --json
comvenio action call cai.turnier.11.tracks \
  --input '{"operation":"create","series_id":"<series>","title":"Winter Watten","every_years":1,"month":1}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
comvenio action call cai.turnier.11.tracks --input '{"operation":"list_club","suggest_until":"2028-01-31"}' --json
comvenio action call cai.turnier.03.tournament \
  --input '{"operation":"create","title":"Winter Watten 2028","series_id":"<series>","track_id":"<track>","copy_from":"<last edition>","request_key":"<new UUID>"}' --json
```

### Add historical entries

The organisers record years from before Comvenio as a **historical entry** of the series. Only the organisers see it. It does
not count in the chronicle or the rankings.

- `cai.turnier.02.series` with `history_list` shows the historical entries of a series, `history_add` adds one: `year` from
  1900 to last year, `title`, optionally `track_id`, the winners (`champion_label`) and a short memory (`story`).
- Winners or a memory need `informed: true`. With it you confirm that the people named know about it.
- Comvenio deletes winners and memory once the name period of the series for winners has passed. Without a period this happens
  after ten years. For a year further back only title and year remain.
- `history_update` changes with `history_id`, `version` and `changes`; `null` clears a text. `history_delete` deletes for good.

```bash
comvenio action call cai.turnier.02.series \
  --input '{"operation":"history_add","series_id":"<series>","track_id":"<track>","year":2025,"title":"Winter Watten 2025","champion_label":"Team Birkenhof","informed":true}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Set up playing areas and move games

Playing areas are the tables, courts or pitches of a tournament. It can have up to 60. `cai.turnier.12.places` with
`list` shows them to players as well.

- **Create:** `create` with names in `places`. Do not name any people in them. In football a pitch can be divided into
  smaller ones: `parent_id` names the large pitch, or `parent_name` while creating a tournament.
- **From a site plan:** `from_layout` with `layout_id` and `layout_version`, with `item_ids` only some of the areas. This makes no
  booking, and later changes to the plan do not arrive by themselves. `unlink_layout` removes the link; the playing
  areas stay. Plans are managed under [Buildings, objects and bookings](buchungen-objekte.md).
- **Change:** `update` with `place_id`, `version` and `changes`, `reorder` with every one of the `place_ids` in the new order,
  `delete` for an area without games.
- **On the day** `block` closes an area for this tournament only, optionally with a `reason`; `unblock` opens it again. `move`
  takes to `to_place_id` either one game (`game_id` in Watten, `match_id` in tennis and football) or, with `from_place_id`,
  every open game of an area. The rights to view tournaments and to manage results are enough for this. While results are
  hidden, they show you your own games only; then move with `from_place_id`.

Players see that an area is blocked; only the organisers read the reason.

```bash
comvenio action call cai.turnier.12.places \
  --input '{"operation":"create","tournament_id":"<tournament>","places":[{"name":"Table 1"},{"name":"Table 2"}]}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
comvenio action call cai.turnier.12.places \
  --input '{"operation":"move","tournament_id":"<tournament>","from_place_id":"<table 2>","to_place_id":"<table 1>"}' --json
```

### Enter results from several devices

On the day several devices often enter results, and an answer can get lost. Three fields guard against that. All of them are
optional.

| Field | Purpose |
|---|---|
| `client_op_id` | A new UUID per entry. If no answer arrives (`OUTCOME_UNKNOWN`), send the same entry again with the same `client_op_id` and a new idempotency key: it counts once, and the answer says `replayed: true`. |
| `expect_version` | The `result_version` you read. If somebody else has entered something since, nothing is overwritten. |
| `writer_gen` | The state of the right to write at a Watten table. If another device has taken over, the entry is refused. |

They apply to entering, confirming and disputing in `cai.turnier.08.result`, `cai.turnier.12.play` and
`cai.turnier.15.matches`; `writer_gen` only at the tables of Watten. If you name a table by its number (`table_…`), send
`game_id` as well, so the entry cannot end up in the wrong round.

With the old idempotency key a repeat does not arrive for up to 24 hours. Without `--idempotency-key`, `action call` takes a
new one every time.

On the scoresheet (`cai.turnier.10.scoresheet` with `entry`, for players `cai.turnier.12.play` with `sheet_entry`) the id is
called `client_entry_id`. Here too, after `OUTCOME_UNKNOWN`: a new idempotency key, the same `client_entry_id`. `writer_gen` applies there too, and `after_seq` is the number of the last entry you know. Take the last entry back with
`kind: correction` and its number as `undoes_seq`, without `points`.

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
3. For a completely new draw: `redraw` — critical, deletes all existing matches first, then resets, creates a new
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

**Place bookings on deletion** (`cai.tournament.11.delete`, `.21.matches_clear`, `.30.match_delete`):
bookings the tournament created that have not started yet are cancelled together with their additional
bookings, all others stay in the calendar. With `"booking":"keep"` all of them stay; without it `cancel`
applies. If a booking cannot be cancelled (for example because you lack the right), nothing is deleted, and
the message says how many are cancelled already. A finished or archived tournament keeps its schedule.
Deleting a schedule or tournament with many bookings can take up to two minutes.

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

### Inviting clubs and reporting teams

DEV only. A club invites other clubs to its tournament or publishes a call; they report teams with a squad, and the
organisers review them. The host works with `cai.turnier.17.clubs`, the guest club with `cai.turnier.18.guest`. Your
sign-in always decides which club you act for.

Every change first shows a preview: which club it goes to and what becomes public. Only `comvenio action confirm`
carries it out. If something changed in the meantime, the preview is no longer valid.

**As the host**

1. Prepare the tournament with `cai.turnier.03.tournament`: create it (`create`), then use `update` to enter the
   age class `age_key` and, in a second order with `expected_version`, venue, start, visibility and registration
   deadline. Set the number of places with `cai.turnier.11.registration`, `configure` and `max_entries`.
2. Read the settings (`settings_get`) and change them (`settings_set` with `expected_version`). `access` decides who
   may take part: `off`, `invited` (invited clubs only), `open` (public call) or `both`.
3. Before publishing a call, use `call_preview` to see what everybody on the internet will read. The tournament needs a
   start, a registration deadline and an age class; the refusal names what is missing. You can still change
   other settings while a call is on hold. If the postal
   address or email address of your own club is missing, enter it with `cai.club.02.update`.
4. Find clubs (`search`) and invite them (`invite`). If the tournament belongs to a track, `previous` shows which clubs were
   invited last time and which of them already are again. A club without Comvenio gets an email: give `name`, `email` and
   `address_source`, which says where the address comes from. A club gets at most two invitations or
   reminders in 72 hours. If the result says `too_early`, `can_remind_at` gives the time from which it works again.
5. Read the state (`overview`): clubs, teams, free places and, under `todo`, what is open. Correct an invitation
   (`correct`), send a reminder (`remind`) or withdraw the invitation (`revoke`). `last_message_at` says when a club
   was last invited or reminded.
6. View a team (`team`), confirm it (`confirm`), put it on the waiting list (`waitlist`), reject it (`reject` with
   `message`) or withdraw it (`withdraw`). The club only gets a message about teams it reported itself.
7. Enter a team yourself (`add_team`): one of your own with `team_season_id`, or another club's with `club` and
   `team_name`.
8. Cancel the tournament (`cai.turnier.05.control` with `cancel`), delete it or change its start and venue
   (`cai.turnier.03.tournament` with `delete` or `update`). Depending on their state, invited and reported clubs get a
   message. The preview names all clubs that have neither declined nor been withdrawn.

```bash
comvenio action call cai.turnier.03.tournament \
  --input '{"operation":"update","tournament_id":"<tournament>","changes":{"age_key":"U11"}}' --json
comvenio action call cai.turnier.17.clubs --input '{"operation":"settings_get","tournament_id":"<tournament>"}' --json
comvenio action call cai.turnier.17.clubs \
  --input '{"operation":"settings_set","tournament_id":"<tournament>","expected_version":1,"access":"invited","teams_per_club":2,"roster_min":7,"roster_max":18}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json

comvenio action call cai.turnier.17.clubs --input '{"operation":"search","tournament_id":"<tournament>","q":"Sampletown"}' --json
comvenio action call cai.turnier.17.clubs \
  --input '{"operation":"invite","tournament_id":"<tournament>","request_id":"<new UUID>","clubs":[{"club_id":"<club>"},{"name":"Sampletown FC","email":"info@example.org","address_source":"club_website"}],"message":"We look forward to seeing you."}' --json
```

**Age class of the tournament**

- `age_key` is `ADULT` for adults, `U5` to `U23` for youth or `O30` to `O80` for seniors. It cannot be given when
  creating the tournament, only with `update` and without `expected_version`.
- If the tournament has no age class yet, one for adults also needs `confirm_adults: true`. With it you confirm that
  only adults take part.
- For youth, neither names of people nor squads are public. After the start, a youth tournament can no longer become
  one for adults.
- If a reported team does not fit the new age class, the change is refused. Otherwise it applies at once, also in a
  running call.
- `"age_key":null` removes the age class. Whether the tournament is for youth or adults stays as it is.

**As the guest club**

1. Read your own invitations (`invitations`) or public calls (`calls`), optionally by sport and, with `postal_code` and
   `radius_km`, within a radius. If a distance is shown, `distance_source` names its source.
2. View a tournament (`show` with `tournament_id`) or your own report (`show` with `team_id`).
3. Accept or decline (`respond`).
4. Use `teams` with `sport` to see which teams you may report, and `teams` with `team_season_id` for their squad.
   The coaching staff of the current season and anyone who may manage teams can report.
5. Report a team (`report`), replace the squad (`roster`) or withdraw the team (`withdraw`).

```bash
comvenio action call cai.turnier.18.guest --input '{"operation":"calls","sport":"football","postal_code":"12345","radius_km":50}' --json
comvenio action call cai.turnier.18.guest --input '{"operation":"teams","sport":"football"}' --json
comvenio action call cai.turnier.18.guest \
  --input '{"operation":"report","tournament_id":"<tournament>","team_season_id":"<season of the team>","request_id":"<new UUID>","notice":1,"roster":[{"roster_id":"<squad entry>","captain":true}]}' --json
```

Distances: [GeoNames](https://www.geonames.org), CC BY 4.0. This applies to `calls` and to the host's `search`.

**Squads and privacy**

- Whoever passes on names sends `notice: 1`. The preview shows the notice (in German): the organisers get the names,
  and they are deleted 30 days after the tournament. Inform the people concerned yourself.
- A squad is public only if both sides allow it: the host with `roster_public`, the guest club with
  `roster_public_ok` (the organisers for teams they entered themselves). Squads of teams below U20 or without an age
  class are never public. Any signed-in person reads a public squad with `cai.turnier.18.guest` and `public_roster`; the
  `team_id` is the `club_team_id` in the [tournament view](turnier-ansicht.md).
- If a squad is released, names and numbers become public when the team is confirmed; the preview says so. If you
  replace the squad without `roster_public_ok`, the release stays and also applies to new people.
  A person the host adds to the squad of a guest club stays hidden.
- Hide a single person with `hide` in the squad when you enter it, or later with the `hide` operation. `person` is
  the position in the squad from `team` or `show`, starting at 0.
- The CLI never shows email addresses or personal links of invitations. Whoever received an email answers through its
  link.

`request_id` is your own ID for the request. If you do not know after an interruption whether it arrived, first read
the state with `overview` or `show`. Repeated with the same ID, it is not carried out twice.

### Not yet available as an action / scope

Public registration and spectator viewing belong to the web interface, not to this actions area.

A club without Comvenio answers an invitation in the browser, using the link in its email. There is no action for this. A
club with Comvenio uses `cai.turnier.18.guest`.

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
This applies to the `cai.tournament` actions. With `cai.turnier.03.tournament` the series is optional.

**What happens to the matches when I draw again?**
`redraw` deletes all previous matches first, then resets and confirms a new draw in one step. A regular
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
- `cai.turnier.02.series` — list, show, create, update, delete, archive, restore, history_list, history_add, history_update, history_delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.03.tournament` — list, show, ceremony_control, create, update, delete, anonymize (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.04.entries` — add, update, withdraw, reinstate (change with confirmation) · Scopes: `event.write`
- `cai.turnier.05.control` — readiness, draw_preview, open, draft, start, next_round, finish, cancel, reset, ceremony_start, ceremony_display, ceremony_show_all, reveal_step, reveal (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.06.pairings` — set (change) · Scopes: `event.write`
- `cai.turnier.07.games` — list (read) · Scopes: `event.read`
- `cai.turnier.08.result` — set, confirm, table_set, table_confirm, claim, release, table_claim, table_release (change) · Scopes: `event.write`
- `cai.turnier.09.evaluate` — standings, summary (read) · Scopes: `event.read`
- `cai.turnier.10.scoresheet` — create, show, entry, list (change, read) · Scopes: `event.write`, `event.read`
- `cai.turnier.11.registration` — status, options, list, receipt, guest_cases, guest_change, configure, add_solo, complete_pair, split_pair, pair, remove_solo, register, mine, invite, accept, withdraw, hide_name, invitations_create, invitations_list, invitation_revoke (read, change with confirmation, change) · Scopes: `event.read`, `event.write`
- `cai.turnier.11.tracks` — list, list_club, create, update, delete (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.12.places` — list, create, from_layout, unlink_layout, update, reorder, block, unblock, delete, move (read, change with confirmation) · Scopes: `event.read`, `event.write`, `object.read`
- `cai.turnier.12.play` — tournament, games, standings, claim, release, set, confirm, dispute, table_dispute, sheet_create, sheet_entry, sheet_list, matches, bracket, groups, match_set, match_confirm, match_dispute, live_read, live (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.13.competitions` — list, create, update, delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.14.tennis_draw` — seeds_list, seeds_set, byes_set, groups_set, bracket (read, change) · Scopes: `event.read`, `event.write`
- `cai.turnier.15.matches` — list, groups, set, confirm, patch, live, live_read (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.16.view` — tournament, ticker, series, resolve, player_card, react, tip, games, match, rankings, chronicle, head_to_head, club_tournaments, cheer, rankings_objection (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.17.clubs` — settings_get, settings_set, call_preview, search, previous, invite, overview, team, correct, remind, revoke, confirm, waitlist, reject, withdraw, roster, hide, add_team (read, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.18.guest` — invitations, calls, show, teams, public_roster, respond, report, roster, hide, withdraw (read, change with confirmation) · Scopes: `event.read`, `club.read`, `event.write`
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
