---
id: watten-turnier
kategorie: thema
domaenen: [tournament]
stichwoerter: [watten, card tournament, prize tournament, round, scoresheet, ranking, round times, my tournament, prize places]
---

# Watten tournament (Preiswatten)

## Purpose

The `cai.turnier.*` actions run a Preiswatten: fixed pairs with a start number, several rounds with a
new draw each, several games per match. Wins and points count; the end brings a ranking and prizes.
Optionally a table records every game digitally (scoresheet), and the match result follows from it.

## Requirements and permissions

- Sign in with `comvenio login`. Reading needs `event.read`; creating and running needs `event.write`.
- A club role that may manage tournaments. Results and scoresheets may also be entered by anyone who
  may manage tournament results. Hidden results restrict this permission to your own games.
- Players only need their own account: registering (`cai.turnier.11.registration`) and writing at
  their own table (`cai.turnier.12.play`) need no club permission. Depending on `result_entry` the other
  side may confirm too; the leaders decide.

## Workflows

### Create a tournament

1. Look at the presets: `cai.turnier.01.presets`.
2. Create the tournament, for example with the preset `preiswatten` (3 rounds, 4 games per match,
   games to 15, tense from 13): `cai.turnier.03.tournament` with `operation: create`.
   Once enabled, new Watten tournaments default to hidden results and manual release.
   Choose `results_hidden: false` for open play. See [hidden results and awards](turnier-ansicht.md).
3. Add all teams at once: `cai.turnier.04.entries` with `operation: add` and a list `entries`.
   Without `start_no` the next free start number is used.

### Add individuals and form pairs

As an organiser, read `cai.turnier.11.registration` with `list`. Use the returned `version` as
`expected_version`. Replace the placeholders and sample version below. Check the positions in the
preview, run the returned `comvenio action confirm` command and refresh the list after each change.

```bash
comvenio action call cai.turnier.11.registration --input '{"operation":"list","tournament_id":"<tournament>"}' --json
comvenio action call cai.turnier.11.registration --input '{"operation":"add_solo","tournament_id":"<tournament>","expected_version":7,"request_id":"<new UUID>","display_name":"Mia"}' --json
```

- **One name** such as Mia is a solo guest. Inform guests about data use in advance. Send `informed:true` and `notice:2` only after confirming delivery of the notice about names and series. Guests get no account rights.
- **Two people** use `cai.turnier.04.entries` with `add`, `expected_version`, a fresh `request_id` and `entries:[{"kind":"pair","name":"Mia / Eva","members":[{"name":"Mia"},{"name":"Eva"}]}]`. Use `members:[]` only for an explicitly chosen pair name. Such entries cannot be split. Never supply account IDs. Keep both `person_ref` values on a member correction with `update`.
- **Lost the response?** Check `11.registration` with `receipt`, `tournament_id` and the same `request_id` within 24 hours. IDs follow input order. A missing receipt leaves the outcome unclear. Avoid duplicate entries.
- **Complete a pair** when `can_complete` is true. Use `complete_pair`, `entry_id` and either `partner:{"solo_id":"<solo>"}` for an open registration with or without an account or `partner:{"display_name":"Eva","informed":true,"notice":2}` for an informed guest. The number and place remain, the partner link expires.
- **Manual pairing** uses `pair` with `pairs:[["<solo A>","<solo B>"]]`. Use each ID once within the same competition. **Random pairing** uses `pair` without `pairs`, optionally with `seed`. An odd person remains open in each competition. Both modes allow solo registration.
- **Split a pair** with `split_pair` and `entry_id` when `can_split` is true. Both people return as solos. Tips and links expire. Use `remove_solo` with `solo_id` for an open or waitlisted person. To withdraw a whole entry use `04.entries` with `withdraw`, `entry_id`, `expected_version` and the previous `expected_status`.

Organisers can form pairs in draft and open editions even after registration closes.
Before starting, check `cai.turnier.05.control` with `readiness` for unpaired people, missing partners and invalid pairs.
For automatic draws use `draw_preview`, then pass the returned `seed` and the `draw_fingerprint` as `expect_fingerprint` to `start`. Refresh the preview after roster changes.

### Run the tournament

1. Open and start: `cai.turnier.05.control` with `operation: open`, then `start`. Start draws round 1
   and numbers the tables.
2. See the matches: `cai.turnier.07.games` (optionally with `round`).
   With hidden results each own real match shows `rules` with the number of parties, target, tense threshold and the penalty rules (turnier-ansicht v7); byes, prizes and ranking stay hidden.
3. Enter a result, easiest by table as on the slip: `cai.turnier.08.result` with `operation: table_set`,
   `tournament_id`, `table_no`, wins and points per team (current round, another with `round`); with
   `confirm: true` it is confirmed at once, otherwise later with `operation: table_confirm`. By match id:
   `set` and `confirm`.

   **One writer per table:** whoever writes at a table checks in with `operation: table_claim`
   (`tournament_id`, `table_no`, optional `name`), or by their first entry. The table is then locked for
   everyone else until they release it with `table_release`. The tournament management writes at every
   table, releases, and takes over with `table_claim` and `takeover: true`. `07.games` shows `claimed` and
   `writer_name` per match.
4. When every match is confirmed: `cai.turnier.05.control` with `operation: next_round`.
5. Read `reveal_run` with `cai.turnier.03.tournament` and `show`. Pass it to `finish` and confirm.
   Start the [awards ceremony](turnier-ansicht.md) with `ceremony_start`. Only `reveal` releases all results.

### Set the round times

The leaders set when each round begins, also before the draw. With `cai.turnier.03.tournament` and `update` always send the
whole plan as `round_schedule`:

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament-id>","changes":{"round_schedule":[{"round":1,"starts_at":"2027-07-10T10:30:00+02:00","status":"binding"},{"round":2,"starts_at":"2027-07-10T13:00:00+02:00","status":"planned"}]}}' --json
```

`binding` means fixed, `planned` means intended. Each round appears once at most, and `starts_at` needs a time zone. To move
round 2 only, send round 1 along unchanged. `[]` clears the plan. If a round is missing, its time is open. Everybody who can see
the tournament reads the plan in the [tournament view](turnier-ansicht.md) under `core.round_schedule`.

### Choose the draw

The setting `draw` decides how each round is drawn:

- `random_avoid_repeat` (default): random, two teams meet at most once where possible.
- `random`: each round is drawn on its own; repeats are allowed.
- `manual`: lots are drawn in the hall and entered with `cai.turnier.06.pairings`, per table by start
  number (`home_start_no`, `away_start_no`; no opponent = bye). Every team appears exactly once; with an
  odd number exactly one bye. While lots are missing, `start`, `next_round` and `cai.turnier.07.games`
  report `pairings_missing: true`. A wrong list names the start number drawn twice or missing.

### Record a game (scoresheet)

1. Create a sheet for a match: `cai.turnier.10.scoresheet` with `operation: create` and `game_id`.
2. Enter every hand: `operation: entry` with `side` (`home`/`away`) and `points`. Penalties use
   `kind: penalty`, mistakes `kind: correction` (for example `points: -2`).
3. From `tense_at` the sheet shows "tense". A hand counts at most what the bidding side still
   needs; a higher value is refused.
4. Report a rule break with `kind: violation`, `rule` and `side` = the side that broke the rule.
   What is booked follows the tournament settings (fixed once it runs):
   - `rule: tense_bid` (a tense side bid): `tense_bid_rule` `game_lost` (default; the opponent gets
     the hand, `points` = value played for) or `penalty` (the opponent gets `penalty_tense` points;
     `tense_penalty_hand` says whether the hand is still played: `played` or `void`).
   - `rule: overbid` (`points` = value bid): `overbid_rule` `reject` (default; no violation, the
     sheet only takes the need), `game_lost` (the opponent gets the value bid, or with
     `overbid_game_value: before_bid` the value before the bid, `value_before`) or `penalty`
     (the opponent gets `penalty_rule_break` points).

   The answer shows under `violation` what was booked.
5. When all games of the match are decided, the result is entered and the leaders confirm it.

A sheet without `game_id` is a free game, for example at the regulars' table.

### Registration by QR code

The leaders open registration; the QR code on the notice leads to the tournament's registration
page. Everyone registers with their own account.

1. Set it up: `cai.turnier.11.registration` with `operation: configure`, `expected_version` and only the changed fields, for example `open: true`,
   `max_entries: 40` (teams), `closes_at` and `partner_mode` (`draw` or `organizer`).
2. Use `options` for available competitions and registration types. Supply either `invitation_token` or the partner `token` if needed. This does not reserve a place. Send the selected `competition_id`, name preference `hide_name` and, after receiving the notice, `notice:2` with `register`. As a team: `operation: register` with `as: team`, `display_name` and `team_name`. The answer shows
   `invite_token` once; the partner accepts it with `operation: accept`, `tournament_id`, `display_name`, name preference, notice version and `token`. Only then is the
   team confirmed.
3. Alone: `operation: register` with `as: solo`. The leaders draw the open solos with
   `operation: pair` (`seed`) or pair them by hand (`pairs`); with an odd number one stays open.
4. Once the limit is reached, further registrations go on the waitlist. When a team withdraws
   (`operation: withdraw`), the oldest waitlist registration moves up.
5. `operation: status` shows the counts without names, `mine` one's own registration, `list`
   (leaders) all registrations.

### Registration by invitation only

With `entry_mode: invitation` (set with `operation: configure`; besides `open` and `closed`) only
someone holding an invitation of the leaders registers. This also lets guests without access to the
club take part.

1. Issue invitations: `cai.turnier.11.registration` with `operation: invitations_create`, `count`
   (1–200), optionally `label`, `competition_id`, `expires_at` and `max_uses` (default 1). The answer
   shows each code exactly once.
2. The invited person registers with `operation: register` and `invitation_token`.
3. `operation: invitations_list` shows all invitations with their uses, without codes;
   `operation: invitation_revoke` withdraws one.

### Competitions

A tournament can have several competitions, for example one for juniors. Every tournament has the
main competition `main`; entries without a choice belong to it.

- `cai.turnier.13.competitions` with `operation: list` shows the competitions with their counts.
- `operation: create` adds one before the start: `key` (a–z, 0–9, _), `title`, optionally
  `entry_kind` (`pair`, `team`, `single`) and its own `settings`.
- When adding entries (`cai.turnier.04.entries`) and when registering (`register`),
  `competition_id` picks the competition.
- `operation: update` changes title, order and settings (after the start only prizes, entry fee and
  ranking); `operation: delete` removes an empty competition, never `main`.

### Who enters results

`frame_settings.result_entry`, set when creating or before the start, says who enters results:
`organizer` (leaders only), `report_confirm` (one side reports, the other side or the leaders
confirm) or `report_final` (the report counts at once, the leaders can correct it). The Watten
presets suggest `report_confirm`. After the start the setting is fixed.

On the day, a player of the match checks in at their own table with `cai.turnier.12.play` and
`operation: claim`; from then on only they write: the result (`set`) or the sheets (`sheet_create`,
`sheet_entry`). If another device is to go on writing, a player of the match takes over with `claim` and
`takeover: true` until a result is reported; the entries so far stay. With hidden results only the leaders take over. Watching (`games`, `standings`) is free.

The report keeps its side (`reported_side`). With `report_confirm` the other side confirms with
`operation: confirm` and `game_id`. If the result is wrong it disputes with `operation: dispute`,
optionally with its own result (`home` and `away`, both or neither). With `report_final` that works
while the round is open. The game is then `disputed` and the next round waits. The leaders decide
with `cai.turnier.08.result`: `confirm` keeps the report, `set` enters another result. A result of
the leaders is not changed by a report; after confirmation only the leaders correct.

If you have the table in front of you but no `game_id`, dispute with `operation: table_dispute`, `tournament_id` and `table_no`.
The preview names the reported result in question.

### My tournament

With `cai.turnier.12.play` you see the tournament as a player, even if you hold further rights in the club:

```bash
comvenio action call cai.turnier.12.play --input '{"operation":"tournament","tournament_id":"<tournament-id>"}' --json
comvenio action call cai.turnier.12.play --input '{"operation":"games","tournament_id":"<tournament-id>"}' --json
```

- `tournament` shows your own entry in full and the others by their public label. `prize_places` is the number of prize places;
  the amounts are not included.
- `tense_turns` on your own entry counts games won in which only the other side had been tense before. Confirmed matches with a
  scoresheet count. `null` means not known yet.
- `games` says for your own matches under `confirmed_by_role` who confirmed: `both_sides` (the other side) or `management`
  (the leaders).

## Examples

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"create","title":"Preiswatten January","preset":"preiswatten","settings":{"prizes":[200,120,80]}}'
comvenio action call cai.turnier.08.result --input '{"operation":"set","game_id":"<game-id>","home":{"wins":3,"points":52},"away":{"wins":1,"points":34},"confirm":true}'
comvenio action call cai.turnier.06.pairings --input '{"tournament_id":"<tournament-id>","round":1,"pairings":[{"home_start_no":5,"away_start_no":1},{"home_start_no":2,"away_start_no":4},{"home_start_no":3}]}'
comvenio action call cai.turnier.08.result --input '{"operation":"table_set","tournament_id":"<tournament-id>","table_no":2,"home":{"wins":2,"points":51},"away":{"wins":2,"points":48},"confirm":true}'
comvenio action call cai.turnier.09.evaluate --input '{"operation":"standings","tournament_id":"<tournament-id>"}'
```

## Concepts and how they connect

- **Round:** every team plays exactly one match or has a bye.
- **Match:** two teams at a table, `games_per_match` games (default 4).
- **Game:** ends as soon as a team reaches `target_points` (default 15). The winner counts exactly
  `target_points`; the loser keeps the points reached.
- **Result:** wins and points per team. Wins add up to the number of games.
- **Ranking:** by `ranking`, default games won, then points, then point difference (`["wins","points","diff"]`);
  equal in all three shares a rank. Each tournament may set its own order, also while it runs, from `wins`,
  `points`, `diff` and `matches_won` (matches won).
- **Bye:** counts as `bye_result`; without a setting half the games are won and the lost ones count 0.

## Frequently asked questions

**Can the target be 11?**
Yes, with `target_points` and `tense_at`, or the preset `preiswatten_11`. After the start only
prizes, entry fee and ranking can still change.

**A team drops out during the tournament.**
`cai.turnier.04.entries` with `operation: withdraw`. Its results stay; it is not drawn any more.

**A result was wrong.**
While the tournament runs, enter it again with `operation: set`; the ranking follows at once.

**What happens on a tie for a prize?**
Teams equal in every criterion of `ranking` share the rank and the prizes of the places they occupy
together: two teams on rank 1 get half of 1st plus 2nd prize each; the next team is third. Rounded down to
whole euros; `prizes_paid` in the summary shows the total. Another criterion goes into `ranking`, for
example `["wins","points","diff","matches_won"]`.

**Can a practice tournament be reset?**
Yes, `cai.turnier.05.control` with `operation: reset` and the current `reveal_run` removes rounds and results; teams stay.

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

- `VALIDATION_FAILED` — an input does not fit; the message names the field or the reason. See
  `comvenio help fehler VALIDATION_FAILED`.
- `CONFLICT` — the step does not fit the state of the tournament, for example open matches in the
  round. See `comvenio help fehler CONFLICT`.
- `NOT_FOUND` — the id belongs to no tournament, match or sheet of the club. See
  `comvenio help fehler NOT_FOUND`.
- `PERMISSION_DENIED` — the club role lacks the right to manage tournaments or results; when
  registering, the message also says if the tournament is open by invitation only. See
  `comvenio help fehler PERMISSION_DENIED`.
