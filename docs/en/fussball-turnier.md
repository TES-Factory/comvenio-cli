---
id: fussball-turnier
kategorie: thema
domaenen: [tournament]
stichwoerter: [football, soccer, tournament, league, group, knockout, penalties, extra time, goals, table]
---

# Football tournament (league, groups, knockout)

## Purpose

With the `cai.turnier.*` actions a club runs a football tournament, such as a sports day or a league:
teams play each other in groups, the best go on in a knockout, with extra time and penalties. The table
counts points and goals; the order of the criteria is set per tournament, also with head to head early.

## Requirements and permissions

- Sign in with `comvenio login`. Reading needs `event.read`, creating and running needs `event.write`.
- A club role that may manage tournaments. Whoever may manage tournament results may also set and
  confirm results.
- A team's captain registers it (`cai.turnier.11.registration`, `as: team`). Squad players report and
  confirm their own team's results with `cai.turnier.12.play`.

## Workflows

Results are open by default. Choose `results_hidden: true` before the first start for [hidden results and awards](turnier-ansicht.md). Straight knockout requires open results. The first knockout pairing determined by group results releases all results.

### Create a tournament

1. Presets: `fussball_turnier` (two groups, the best two into a knockout, penalties), `fussball_liga`
   (one group, each against each) and `fussball_ko` (knockout with a match for third place).
2. Create it: `cai.turnier.03.tournament` with `operation: create` and `preset`.
3. Enter teams: `cai.turnier.04.entries` with `kind: team`, or open registration.

### Set the rules

- `points`: points for a win, draw, loss (default 3, 1, 0).
- `ranking`: order of criteria from `points`, `goal_difference`, `goals_for`, `head_to_head`, `wins`
  (default points, goal difference, goals, head to head). Head to head counts the matches among the
  teams still level only. Then the lot from the start decides.
- `knockout_tiebreak`: what decides a level knockout match: `penalties`, `extra_time` or
  `extra_time_penalties`.
- `walkover_score`: the result of a walkover (default 3:0).
- Groups, seeds and placement as for tennis (`groups`, `draw`, `knockout`).

### Run the tournament

1. Open and start: `cai.turnier.05.control` with `open`, then `start`.
2. See the matches: `cai.turnier.15.matches` with `list` (filters `phase`, `group`, `round`), tables with
   `groups`.
3. Results: one side reports (`cai.turnier.12.play`, `match_set`), the other confirms (`match_confirm`)
   or disputes (`match_dispute`). The management sets them with `cai.turnier.15.matches`, `set`.
4. Read `reveal_run` with `cai.turnier.03.tournament` and `show`. Pass it to `cai.turnier.05.control` with `finish`; the places are in `cai.turnier.09.evaluate`.

### Report half-time

Organisers read `cai.turnier.15.matches` with `list` (scope `event.read`). If the score is
already 1–0 in run 1, version 3, switch to half-time with `live` (scope `event.write`).

```json
{"operation":"live","match_id":"<match ID>","run":1,"version":3,"regular":{"home":1,"away":0},"period":"half_time"}
```

Save a goal in the correct half first. Use the new version to switch to half-time without the
goal minute. Include `extra_time` and `penalties` in the full score when applicable.
If the players may report as well (`live_scores` is `reporters`), they send the same with `cai.turnier.12.play`.
See [pitch assignment, day plan and resets](turnier-ansicht.md).

Create the pitches with `cai.turnier.12.places`; there you also block them or move matches. See
[Set up playing areas](turniere.md).

## Examples

Report a 2:2 group match:

```bash
comvenio action call cai.turnier.12.play --input '{"operation":"match_set","match_id":"<match-id>","goals":{"home":2,"away":2}}'
```

Knockout match 1:1, penalties 5:4:

```bash
comvenio action call cai.turnier.15.matches --input '{"operation":"set","match_id":"<match-id>","goals":{"home":1,"away":1},"penalties":{"home":5,"away":4},"winner":"home","confirm":true}'
```

## Concepts and how they connect

- **Final score:** goals of regular time plus extra time; penalties do not count in the goal difference.
- **Draw:** in group matches only, `winner` stays empty.
- **Groups, knockout, placement:** the same workflows as the tennis tournament (`tennis-turnier`).

## Frequently asked questions

**Can head to head come before goal difference?**
Yes: `ranking` with `points`, `head_to_head`, `goal_difference`. In first place all teams are level, so
it equals the whole table.

**Are there home and away legs?**
Not yet; each pairing plays once.

**A result was wrong. Can the management correct it?**
Yes, with `cai.turnier.15.matches` and `operation: set`, while the next match has no result yet.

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
- `cai.tournament.23.redraw` — redraw (change with confirmation) · Scopes: `event.write` · not offered
- `cai.tournament.24.standings` — show (read) · Scopes: `event.read`
- `cai.tournament.25.preview` — export (change with confirmation) · Scopes: `event.read`, `files.export` · not offered
- `cai.tournament.26.draw` — create (change) · Scopes: `event.write`
- `cai.tournament.27.draw_confirm` — confirm (change with confirmation) · Scopes: `event.write`
- `cai.tournament.28.schedule_generate` — generate (change with confirmation) · Scopes: `event.write` · not offered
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

- `VALIDATION_FAILED`: a result does not fit, e.g. penalties missing in a level knockout match. See
  `comvenio help fehler VALIDATION_FAILED`.
- `CONFLICT`: the step does not fit the state, e.g. a next match with a result. See
  `comvenio help fehler CONFLICT`.
- `PERMISSION_DENIED`: the right is missing, or the tournament does not take reports from the teams.
