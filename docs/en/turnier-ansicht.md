---
id: turnier-ansicht
kategorie: thema
domaenen: [tournament]
stichwoerter: [tournament, view, public, visibility, short address, ticker, course of a match, ranking, history, head to head, live score, age class, series, names, privacy, anonymise, video, hidden results, awards]
---

# Tournament view (visibility, names, short address, ticker)

## Purpose

A club shows its tournaments and series: inside the club, to everybody or only to the management.
The view shows tables, ranking, ticker and the history of a series with titles and records. Who is
named how is the club's setting: by default the start number ("Paar 7"); names appear only once
switched on. Every person can object to their name at any time, also for the past.

## Requirements and permissions

- Sign in with `comvenio login`. Reading the view needs `event.read`, settings need `event.write`.
- Settings are changed by club roles that may manage tournaments.
- Every signed-in person can read the view; what they see depends on their level: management, club
  member (club read right or player of the tournament) or public.

## Workflows

### Set up a series

1. Read the current version: `cai.turnier.02.series` with `operation: show` (field `version`).
2. Change with `operation: update`, `version` and `changes`:
   - `visibility`: `admins`, `members` or `public`;
   - `names_retention`: how long names appear after the end, for the winners (`winners`, places
     1–3) and the rest (`others`), in years from 0 to 20, `null` for no limit;
   - `appearance`: `club` (club colours) or `sport` (atmosphere of the sport);
   - `slug`: short name for the short address, such as `preiswatten`.

### Show a tournament and switch names on

1. `cai.turnier.03.tournament`, `operation: update`, `expected_version` from `show`, `changes.visibility` to `members` or `public`.
   The tournament then gets a permanent path in its series, such as `2026`.
2. Show names: `changes.public_names: names` together with `names_informed: true`, confirming that
   everybody entered was informed. Tournaments with minors keep start numbers.
3. Entries added or renamed afterwards need `informed: true` and `notice: 2` (`cai.turnier.04.entries`).
4. Video: `changes.video` with `provider` (`youtube` or `vimeo`) and the id of the video. The page
   loads it only after a click.

### Youth or adults, taking part and live scores

The management changes these with `cai.turnier.03.tournament` and `update` in `changes`, without `expected_version`:

- `age_class` is `youth` or `adults`; `age_key` is more precise (see [Tournaments](turniere.md)). Names and rankings
  exist for adults only. If nothing was set before, `adults` also needs `confirm_adults: true`. With it you confirm that only
  adults take part. After the start a youth tournament cannot become one for adults.
- `engagement` switches reactions (`reactions`), tips (`tips`) and cheers (`cheers`) on or off one by one.
- `live_scores` decides in tennis and football who enters live scores: nobody (`off`), the management (`management`) or the
  players of the match as well (`reporters`). The players can do so only if they may report results too, so not with
  `frame_settings.result_entry: organizer`. It can only be changed for a tournament for adults. The management
  enters them with `cai.turnier.15.matches`, the players with `cai.turnier.12.play` (`live` in both).

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament-id>","changes":{"age_class":"adults","confirm_adults":true}}' --json
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament-id>","changes":{"engagement":{"tips":false}}}' --json
```

### Hide results and reveal places

The organiser chooses one setting for the entire edition, including side competitions.
Check `cai.turnier.01.presets` for `supported` and `enabled` under `capabilities.results_visibility`.
When both are `true`, new Watten tournaments default to hidden results. Tennis and football
default to open results. Copies made with `copy_from` follow the same defaults. Existing
tournaments without these fields stay open. Reuse a `request_key` only for an identical request.

In `cai.turnier.03.tournament`, supply `results_hidden` and `reveal_mode` alongside `preset`
when creating an edition or inside `changes` when preparing it. Before the first start,
choose `true` to hide results or `false` to show them. Updates preserve omitted fields.
In the default `manual` mode, finishing keeps hidden results private. With `on_finish`, a
successful finish releases them. Cancellation never releases results.

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"create","title":"Watten Cup","preset":"preiswatten","results_hidden":true,"reveal_mode":"manual"}' --json
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament>","changes":{"reveal_mode":"on_finish"}}' --json
```

**Knockout** competitions without a group stage require open results. In groups followed
by a knockout, the first result-dependent pairing releases the entire edition. This can
happen as soon as the last group match is confirmed.

### Awards ceremony step by step

1. Read `cai.turnier.03.tournament` with `show`. Use `reveal_run` for `finish` and `reset`.
   Once finished, tournaments with final places start on the waiting picture, even with open results.
   Organisers see the full sequence under `ceremony.ceremony_steps`. Use `ceremony_control`
   for the compact status. Without control rights it only returns `can_control_ceremony: false`.
2. Check `capabilities.ceremony` in `cai.turnier.01.presets` and `ceremony_mode` in
   `cai.turnier.16.view` with `tournament`. Pictures require both `supported` and `enabled`
   and mode `active`. The public sequence ends at the current picture.
3. For each `cai.turnier.05.control` command, copy `ceremony.run_id` and the displayed
   `display_version` as `expected_version`. Choose a fresh UUID for `request_id`. The versions
   below are examples. Review the effect, confirm with `comvenio action confirm` using the
   supplied values and reload the tournament before deciding again.

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"show","tournament_id":"<ID>"}' --json
comvenio action call cai.turnier.03.tournament --input '{"operation":"ceremony_control","tournament_id":"<ID>"}' --json
comvenio action call cai.turnier.16.view --input '{"operation":"tournament","tournament_id":"<ID>"}' --json
comvenio action call cai.turnier.05.control --input '{"operation":"ceremony_start","tournament_id":"<ID>","run_id":"<run>","expected_version":1,"request_id":"<UUID>"}' --json
comvenio action call cai.turnier.05.control --input '{"operation":"ceremony_display","direction":"next","tournament_id":"<ID>","run_id":"<run>","expected_version":2,"request_id":"<UUID>"}' --json
```

| Operation | Effect |
|---|---|
| `ceremony_start` | From picture 0 show all places below the top three together. Even an empty list locks reset for hidden results. |
| `ceremony_display` | Use `next` for the question marks and then each occupied podium rank. Ties appear together. Use `previous` to go back one picture. Published places stay visible. |
| `reveal_step` | With `direction: "next"`, start at picture 0 or advance one picture. |
| `ceremony_show_all` | Jump to the final picture and permanently reveal all places. Hidden scores stay hidden. |
| `reveal` | Permanently release all results without changing the picture, even during play or without final places. This also unlocks reset after a partial release. |

With open results, picture commands only affect the display. During `paused`, only versioned full release
is available if supported. Only in `legacy` use `reveal_run` with `reveal` or with `reveal_step` and the
next numeric `step`. Never mix forms. If a reply is lost, read first and repeat only the identical order.
`changed: false` means no change. After a conflict reload and confirm a new decision.
A reset changes the run. A finished edition counts towards the series once results are open.

**What you can see** depends on the state and your role.

- During `hidden` and `partial`, `cai.turnier.12.play` always shows the personal view, even
  for organisers. Your games include both scores. `my_points` gives points from played
  games per entry and competition, excluding byes and breaks. Zero points appear as `0`,
  no points scoring as `null`. Results permission alone gives no access to other games.
- `cai.turnier.16.view` with `tournament` lists all places revealed so far in `revealed_places`
  from `revealed_from_rank` during `partial`. Standings stay empty. The ticker, predictions,
  reactions and cheers pause. The display leaves missing values blank.
- Once `open`, the usual name, table and schedule settings apply. Read the ticker again from 0.

### Tennis and football on tournament day

Organisers read the edition settings with `cai.turnier.03.tournament` and `show` (scope
`event.read`). Supply these fields alongside `preset` on `create` or inside `changes` on
`update` (scope `event.write`). Omitted fields keep their values on update.

> Even without names, a start number, place and time may identify someone, especially in small youth groups. Choose separately which statistics and match times with locations to show and how long names stay visible.

- `public_table_stats` displays table statistics and `public_day_plan` displays places and times.
  Both default to `true` for new tournaments. Ranks and match stages remain visible when switched off.
- Set `names_retention` independently for the top three (`winners`) and everyone else (`others`).
  Each takes 0 to 20 years after completion or `null` for unlimited retention.
  `"names_retention":null` removes the edition override. Names stay hidden for youth and unknown age classes.
- New tournaments enable `auto_assign_places`. Switching it off keeps existing assignments.
  Set `match_duration_minutes` to 1–480 minutes or `null` for unknown duration and `break_minutes`
  to 0–180 minutes between matches. These three settings can change until completion or cancellation.

Read `cai.turnier.15.matches` with `list` and `tournament_id` (scope `event.read`).
`queue_pos` starts at 1 per court or pitch. `planned_at` and `expected_at` give the scheduled and
estimated start. A `delay_minutes` of 0 means less than one minute late, `null` means unknown.
Use `patch` with `match_id` and supply `place_id` or a fixed `starts_at` in `changes`.
Set `"starts_at":null` to remove that override.

Read again after reconnecting. Use `run` and `version` from `live`. Only when `live: null`
comes with `live_run` can you use that run and version 0. Without a reliable pair, stay in
read mode. `result_version` belongs to the result. Organisers need `event.write` for `live` and `patch`.

With `reporters`, a side of the match reports as well, with the same fields: `cai.turnier.12.play` reads with `live_read` and
writes with `live`. The `match_id` is in `matches`. Only the management can reset.

```bash
comvenio action call cai.turnier.12.play --input '{"operation":"live_read","match_id":"<match-id>"}' --json
comvenio action call cai.turnier.12.play --input '{"operation":"live","match_id":"<match-id>","run":1,"version":0,"sets":[{"home":1,"away":0}]}' --json
```

To reset, send only `operation: live`, `match_id`, `run`, `version` and `confirm: true`,
then confirm the preview with `comvenio action confirm`. The new run starts at version 0.
On `live_version_conflict`, compare your draft with `current` before deciding what to save.

### Objection and anonymising

- Own objection: `cai.turnier.11.registration`, `operation: hide_name`, `hide: true`. It applies to
  all own entries of the tournament; the partner cannot lift it.
- Organisers use `cai.turnier.11.registration` with `guest_cases`. Distinguish people with identical names by their individual cases. After verification send `guest_change` with `tournament_id`, `expected_version`, `guest_ref` and exactly one change. Use `display_name` to correct a name, `blocked` for a precautionary block or `objected` for an objection. Verify the guest's request before removing an objection. `withdraw:true` withdraws a guest before the start and may affect the whole pair. `erase:true` permanently removes personal data. Resolve open registrations first. Review the preview and use `comvenio action confirm`.
- The shared block `changes.hidden_by_manager` in `cai.turnier.04.entries` with `update` and the edition version applies independently. Any active block protects the whole pair.
- Anonymising a finished or cancelled tournament: `cai.turnier.03.tournament`,
  `operation: anonymize`, `confirm_title` with the exact title. This cannot be undone. Tournaments
  due for it are listed by `cai.turnier.02.series`, `show`, in `anonymize_due`.

### Read the view

`cai.turnier.16.view` reads what the tournament page shows. `resolve` finds an edition or a series by its short name (`slug`,
optional `edition`), `club_tournaments` lists the visible tournaments of the club, optionally by `status`. `series` and
`tournament` read one series and one tournament.

With results open in tennis and football, `tournament` shows each competition under `core.competitions`.
Read `matches` by `ref` with the match `stage`, group tables in `groups[].table`, `standings`
and the full `podium`. `rank` and `rank_to` describe ties, `reached` shows the stage reached
and `prev_rank` the comparable previous rank. `ranking` lists the criteria in order.
`points: null` means no points ranking. Use only the returned fields for public displays.

### Read matches and their course

`games` with `tournament_id` and `round` shows every match of a round, `match` a single one. Name the match by its `ref` from
`games`, such as `w-3-4` for round 3, table 4.

- **Watten:** `live` is the provisional score at the table. `total_points` counts the points of all games of the match, `partien`
  the games won, and `last_play` names the last hand. `match` adds every game step by step under `course`.
- **Tennis and football:** here you find sets, period and goals, as far as somebody enters live scores.
- `course.complete` set to `false` means the course is incomplete. With `truncated` it was shortened. Never derive missing hands
  from the score.
- Thirty days after the end only the scores remain of the course.

### Read the ticker

1. `ticker` with `after: 0` starts at the beginning; `limit` is 1 to 100. If `has_more` is `true`, continue with `last_seq` as the
   next `after`.
2. Filter by kind (`kinds`), round (`round`), start number (`start_no`) or highlights only (`highlights: true`). The single hands
   at a Watten table are `play_booked` and `play_withdrawn`.
3. A withdrawal points to the old item with `ref_seq`; that item then says `withdrawn: true`.
4. If `reset_seq` rises, the tournament was reset. Discard everything you read and start again at 0.

Rule breaks, penalties and their withdrawals name start numbers only. Do not add names there.

### Rankings, chronicle and head to head

- `rankings` with `scope: series` and `series_id` is the ranking across all editions of a series, with `scope: track` and
  `track_id` that of one track. `order` sorts by titles (`titles`), wins (`wins`) or points (`points`). The management stores the
  default on the series as `ranking_order`. Tennis needs the competition too (`competition`, such as `main`).
- `chronicle` shows the winners, the records and the top of the all-time ranking.
- `head_to_head` compares two entries of the same series. `a` and `b` are the `ref` from ranking or chronicle.

**Who counts:** only finished tournaments for adults with public names, as long as the period for names runs. In them an entry
counts if every person is entered with an account or as a member and was informed with `notice: 2`, and nobody objected.
`excluded_starts` says how many are missing. Football has no ranking across editions. Historical entries never count.

**Objecting yourself:** `rankings_objection` with `object: true` takes you out of rankings and comparisons in every series of the
club, also for the past. `false` takes the objection back. This works only for yourself. Your names in the single tournaments
stay as they are; use `hide_name` for those.

```bash
comvenio action call cai.turnier.16.view --input '{"operation":"rankings","scope":"series","series_id":"<series-id>","order":"wins"}' --json
comvenio action call cai.turnier.16.view --input '{"operation":"rankings_objection","object":true}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Taking part: player card, reaction, tip, cheer

- `cai.turnier.16.view` with `operation: player_card` shows your own card in the club: entries,
  places, titles (final rank 1 only), badges and head to head. Only tournaments you may see count;
  partners and other persons never appear.
- `operation: react` with `tournament_id`, `seq` (the ticker item) and `reaction` (`applaus`,
  `staunen`, `lachen`, or `null` to take it back). No reactions to rule breaks and penalties; at most
  30 changes per minute.
- `operation: tip` with `tournament_id` and `start_no`: your tip on the winner, until the last round
  is drawn. A tip costs nothing and wins nothing; only counts are public.
- `operation: cheer` with `tournament_id`, `ref` and `side` (`home` or `away`) cheers for one side while `cheers.open` of the
  match is `true`; `null` takes it back. Only the count is public.
- After every draw Comvenio reminds the players of their table (topic "Turnier: dein Tisch im neuen
  Durchgang"). The leaders switch this off per tournament with `frame_settings.reminders: false`,
  also while it runs.

## Examples

```bash
comvenio action call cai.turnier.02.series --input '{"operation":"update","series_id":"<series-id>","version":3,"changes":{"visibility":"public","slug":"preiswatten","names_retention":{"winners":null,"others":2}}}'
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament-id>","expected_version":7,"changes":{"visibility":"public"}}' --json
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament-id>","changes":{"public_names":"names","names_informed":true}}'
comvenio action call cai.turnier.16.view --input '{"operation":"resolve","slug":"preiswatten","edition":"2026"}'
```

## Concepts and how they connect

- **Level:** `admins` (management only), `members` (club and players), `public` (everybody).
- **Label:** in the view an entry is named by its name or "Paar 7"; members, contact data and table
  writers never appear.
- **Edition path:** `2026`, with two editions in a year `2026-2`; it never changes.
- **Ticker:** events such as round drawn, partie won, game confirmed; rule breaks with start numbers
  only. Thirty days after the end it is empty.

## Frequently asked questions

**Why does the view show "Paar 7" instead of names?**
Names are off until the management switches them on. They also stay hidden if the tournament is not marked as one for adults, if
a person of the pair has not been informed, if somebody objected or if the period for names is over.

**Can I give an old short name again?**
A changed short name stays reserved for two years as a pointer to the old target, so QR codes
already handed out keep working.

**What remains after anonymising?**
Results and ranks without names. The ticker is empty at once. Names, members and links to persons are removed; the
tournament can no longer be reset.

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

- `CONFLICT`: such as "short name taken" or "names appear only once everybody entered is informed".
  See `comvenio help fehler CONFLICT`.
- `VALIDATION_FAILED`: a setting does not fit, such as the visibility or the video. See
  `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND`: the view does not exist or is not visible for this sign-in.
