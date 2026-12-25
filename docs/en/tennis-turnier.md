---
id: tennis-turnier
kategorie: thema
domaenen: [tournament]
stichwoerter: [tennis, knockout, seeding, bye, club championship, set, tiebreak, retirement, group, league, round robin, schleiferl, mixed, rotating partners]
---

# Tennis tournament (knockout, groups, league, schleiferl)

## Purpose

With the `cai.turnier.*` actions a club runs a knockout tennis tournament, such as a club
championship: singles or doubles, a seed list, byes, a match for third place and, if wanted,
placement matches for places 5 to 8. Instead of a plain knockout, a league (each against each),
groups followed by a knockout or a schleiferl with new pairs every round work too. Players report their own result, the other side confirms; the
management decides a dispute. The bracket with placeholders such as "Sieger Spiel 5" (winner of
match 5) is visible to everyone.

## Requirements and permissions

- Sign in with `comvenio login`. Reading needs `event.read`, creating and running needs
  `event.write`.
- A club role with the right to manage tournaments. Setting and confirming results is also open to
  whoever may manage tournament results.
- Players only need their own account: registering (`cai.turnier.11.registration`) and reporting at
  their own match (`cai.turnier.12.play`) work without a club right.

## Workflows

Results are open by default. Choose `results_hidden: true` before the first start for [hidden results and awards](turnier-ansicht.md). Straight knockout requires open results. The first knockout pairing determined by group results releases all results.

### Create a tournament

1. Look at the presets: `comvenio action call cai.turnier.01.presets`. For tennis there are
   `tennis_ko` (match tiebreak as third set), `tennis_ko_classic` (full third set),
   `tennis_kurz` (short sets to 4), `tennis_ko_trost` (knockout with a consolation for the first-round
   losers), `tennis_gruppen` (two groups, the best two of each into a
   knockout), `tennis_liga` (one group, each against each) and `tennis_schleiferl` (doubles, rotating
   partners, 4 rounds).
2. Create it: `cai.turnier.03.tournament` with `operation: create` and `preset`. `settings` changes
   single values; a group such as `scoring` is merged field by field, the preset's other values stay.
3. Add the players: `cai.turnier.04.entries` with `operation: add` and `kind: single`. To let a
   person report their result, give them `members[].user_id`. Or open registration
   (`cai.turnier.11.registration`, `operation: configure`); whoever registers with `as: single`
   is in at once.
4. Doubles and further classes are competitions of their own (`cai.turnier.13.competitions`, for
   example with `entry_kind: pair`). Each competition has its own bracket and its own settings.

### Fixed doubles

Choose the doubles `competition_id` from `pair_competition_ids`. For solo entries, partner links and pairing follow the [fixed pair workflow](watten-turnier.md). Pair members gain account rights only by registering or accepting personally. Singles and Schleiferl do not use this pair management workflow.

### Seeds and byes

- Seed list: `cai.turnier.14.tennis_draw` with `operation: seeds_set`. It is at most as long as the
  field has seeds (`draw.seeds`, default `auto`: 2 up to 8 players, 4 for 16, 8 for 32).
- `draw.seed_protection: top4_semis` places by the standard order: planned semifinals 1–4 and 2–3.
  `top2_final` only keeps 1 and 2 apart until the final.
- Byes (`draw.byes`): `top_seeds` gives them to seeds 1, 2, 3 …, `random` draws them, `manual` lets
  the management choose (`operation: byes_set`). Every first-round match has at most one bye.

### Run the tournament

1. Open registration and start: `cai.turnier.05.control` with `operation: open`, then `start`. The
   start draws the bracket; nobody joins after that.
2. See the matches: `cai.turnier.15.matches` with `operation: list` (filters `bracket`, `phase`,
   `group`, `round`) or the bracket with `cai.turnier.14.tennis_draw`, `operation: bracket`.
3. Results: one side reports with `cai.turnier.12.play`, `operation: match_set`; the other side
   confirms (`match_confirm`) or disputes (`match_dispute`, ideally with its own result). The
   management sets or confirms with `cai.turnier.15.matches` (`set` with `confirm: true`, `confirm`).
   With every confirmed result the winner moves on.
4. Read `reveal_run` with `cai.turnier.03.tournament` and `show`. Pass it to `cai.turnier.05.control` with `operation: finish` once every match is confirmed. The
   places are then in `cai.turnier.09.evaluate` (`standings`).

### Report a set in progress

Organisers read `cai.turnier.15.matches` with `list` (scope `event.read`), then send all sets
including the current one with `live` (scope `event.write`). This example reports 3–2 in the
first set after reading run 1 and version 2.

```json
{"operation":"live","match_id":"<match ID>","run":1,"version":2,"sets":[{"home":3,"away":2}]}
```

If the players may report as well (`live_scores` is `reporters`), they send the same with `cai.turnier.12.play`.
Rotating doubles have no live scores. See [court assignment, day plan and resets](turnier-ansicht.md).

Create the courts with `cai.turnier.12.places`; there you also block them or move matches. See
[Set up playing areas](turniere.md).

### Who enters results

`frame_settings.result_entry` decides who enters: `organizer` (the management only),
`report_confirm` (one side reports, the other side or the management confirms; default of the tennis
presets) or `report_final` (the report counts at once; the other side may dispute while the next
match is open). What the management confirms or sets is final.

### Groups and league

- Formats: `groups` (groups without knockout; one group is a league) and `groups_knockout` (groups,
  then a knockout). In every group each plays each once; all group matches are made at the start.
- Settings under `settings.groups`: `count` (number of groups, 1 to 16, at least two entries each),
  `advance` (how many per group move on), `crossover` (`true`: A1 against B2, B1 against A2;
  `false`: all group winners before the runners-up, within a place by record).
- Allocation (`allocation`): `snake` and `rows` spread the seed list over the groups, `random` draws
  everyone, `manual` lets the management set the groups before the start (`cai.turnier.14.tennis_draw`,
  `operation: groups_set`); whoever is not placed is drawn. Groups differ by one entry at most.
- Table: `cai.turnier.15.matches` with `operation: groups` (players: `cai.turnier.12.play`, `groups`).
  The order follows `ranking`, default `tennis_standard`: wins, set difference, game difference, head
  to head, then the lot from the start.
- The knockout stands with placeholders such as „1. Gruppe A“ and fills once every group match is
  confirmed. After that a group result can change only while no knockout match has a result.
- Final placement without knockout (`placement`): `shared` (group winners share the first places),
  `per_group` (each group on its own) or `overall` (one ranking by group place and record). After a
  knockout, those out in the groups follow behind every knockout place.

### Consolation

- `knockout.consolation`: `first_round_losers` (the losers of the first round) or `first_match_losers`
  (also whoever loses the first match after a bye).
- The consolation is drawn with `cai.turnier.05.control`, `operation: next_round`, once its field is known.
  It is a bracket of its own (`bracket: consolation`) with its own placement and no prizes.
- After that a first-round result can change only while the consolation field stays the same.

### Schleiferl

- Everyone registers alone (`kind: single`). Each round draws new partners and opponents; repeated
  partners are avoided (`avoid_repeat: partner_and_opponent` also avoids repeated opponents).
- Settings under `settings.schleiferl`: `rounds` (1 to 12), `play` (`doubles` or `singles`), `match`
  (`first_to` `games` games or `fixed_games` with exactly `games` games, a draw is possible then),
  `courts` (how many courts; whoever gets none sits out), `mixed` (`prefer` or `required`, needs
  `members[].gender` with `f`, `m` or `d`).
- Round 1 is drawn at the start, every further round with `cai.turnier.05.control`, `operation:
  next_round`, once every match of the round is confirmed. Pauses go round in turn.
- Result: one set, e.g. `{"winner": "home", "sets": [{"home": 6, "away": 3}]}`. Any person of a side
  may report, any of the other side confirms.
- Ranking per person by `ranking` (default wins, game difference, games won). A pause counts by
  `sit_out_score` (default `average`: the own average). A full tie shares the place.
- Late arrivals and those who stop are taken into account from the next round (`cai.turnier.04.entries`).

## Examples

Create a club championship with short sets and placement matches:

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"create","title":"Club championship","preset":"tennis_kurz","settings":{"knockout":{"placement":"play_off"}}}'
```

Set the seed list:

```bash
comvenio action call cai.turnier.14.tennis_draw --input '{"operation":"seeds_set","tournament_id":"<tournament-id>","seeds":[{"entry_id":"<entry-1>","seed":1},{"entry_id":"<entry-2>","seed":2}]}'
```

Report your own result (6:4, 6:7 with tiebreak 5:7, match tiebreak 10:8):

```bash
comvenio action call cai.turnier.12.play --input '{"operation":"match_set","match_id":"<match-id>","winner":"home","sets":[{"home":6,"away":4},{"home":6,"away":7,"tiebreak":[5,7]},{"home":10,"away":8,"match_tiebreak":true}]}'
```

Enter a retirement at 3:2 in the second set:

```bash
comvenio action call cai.turnier.15.matches --input '{"operation":"set","match_id":"<match-id>","type":"retired","winner":"away","sets":[{"home":4,"away":6}],"retired_at":{"home":3,"away":2},"confirm":true}'
```

## Concepts and how they connect

- **Set:** won with 6 games and a lead of 2, with 7:5, or with 7:6 and a tiebreak to 7 (4 instead
  of 6 for short sets). The **match tiebreak** replaces the deciding set with
  `final_set: match_tiebreak` and goes to 10 with a lead of 2.
- **Retirement (`retired`):** played sets stay. The open set goes to the opponent, the retiring side
  keeps its games in it; missing sets count 6:0.
- **Walkover (`walkover`, `no_show`):** counts by `walkover_score`, default 6:0 in as many sets as a
  win needs.
- **No contest (`no_contest`):** only where nobody has to move on (final, third place, 5th or 7th
  place); both then share the two places.
- **Placement (`knockout.placement`):** `shared` shares the places from 5 per round (5–8, 9–16),
  `play_off` plays out places 5–8, `top4` only awards places 1–4.

## Frequently asked questions

**What happens with three players?**
One player has a bye in the semifinal. There is no match for third place then; the one semifinal
loser is third.

**A result was wrong. Can the management correct it?**
Yes, with `cai.turnier.15.matches` and `operation: set`, as long as the next match has no result.
After that the score cannot change, not even with the same winner.

**Can someone join after the start?**
No. In a knockout the bracket is fixed at the start; late entries only work before it.

**Can singles and doubles run in the same tournament?**
Yes, as separate competitions. Each has its own settings, for example short sets for doubles only.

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

- `VALIDATION_FAILED`: An input does not fit. The message names the reason, for example "Satz 1: Das
  ist kein gültiger Satzstand …" (set 1 is no valid score). See `comvenio help fehler VALIDATION_FAILED`.
- `CONFLICT`: The step does not fit the state, for example the next match already has a result, or
  the other side already reported. See `comvenio help fehler CONFLICT`.
- `NOT_FOUND`: The ID belongs to no tournament and no match of the club. See
  `comvenio help fehler NOT_FOUND`.
- `PERMISSION_DENIED`: The club role lacks the right, or the tournament does not let players report
  (`result_entry`). See `comvenio help fehler PERMISSION_DENIED`.
