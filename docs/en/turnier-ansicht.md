---
id: turnier-ansicht
kategorie: thema
domaenen: [tournament]
stichwoerter: [tournament, view, public, visibility, short address, ticker, history, series, names, privacy, anonymise, video, hidden results, awards]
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

1. `cai.turnier.03.tournament`, `operation: update`, `changes.visibility` to `members` or `public`.
   The tournament then gets a permanent path in its series, such as `2026`.
2. Show names: `changes.public_names: names` together with `names_informed: true`, confirming that
   everybody entered was informed. Tournaments with minors keep start numbers.
3. Entries added or renamed afterwards need `informed: true` (`cai.turnier.04.entries`).
4. Video: `changes.video` with `provider` (`youtube` or `vimeo`) and the id of the video. The page
   loads it only after a click.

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

**Awards ceremony** with `cai.turnier.05.control`

1. Read the tournament with `cai.turnier.03.tournament` and `show`. Pass the displayed
   `reveal_run` and `tournament_id` to `finish`, `reset`, `reveal_step` and `reveal`.
   Review the preview before confirming each action.
2. Use `finish`. For manual awards, send `reveal_step + 1` as the target `step` with
   `reveal_step`. With five places and two tied for third, the sequence is fifth, both
   thirds, second and first. Equal places across competitions and groups appear together.
3. **Release everything** with `reveal`, even after first place. You can also do this
   during play in either mode. Release is permanent. With no final places, only full release
   is available. The series counts the edition once it is both finished and released.

```bash
comvenio action call cai.turnier.05.control --input '{"operation":"reveal_step","tournament_id":"<tournament>","reveal_run":"<run>","step":1}' --json
comvenio action call cai.turnier.05.control --input '{"operation":"reveal","tournament_id":"<tournament>","reveal_run":"<run>"}' --json
```

Repeat with the same run and target. `changed: false` means that target was already reached.
After a conflict, read again and decide anew. A reset changes the run and is blocked from
the first step until full release. Settings stay locked after the first start. Create a new
edition to hide results again after release.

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

To reset, send only `operation: live`, `match_id`, `run`, `version` and `confirm: true`,
then confirm the preview with `comvenio action confirm`. The new run starts at version 0.
On `live_version_conflict`, compare your draft with `current` before deciding what to save.

### Objection and anonymising

- Own objection: `cai.turnier.11.registration`, `operation: hide_name`, `hide: true`. It applies to
  all own entries of the tournament; the partner cannot lift it.
- For persons without an account: the management with `cai.turnier.04.entries`, `update`,
  `changes.hidden_by_manager: true`.
- Anonymising a finished or cancelled Watten tournament: `cai.turnier.03.tournament`,
  `operation: anonymize`, `confirm_title` with the exact title. This cannot be undone. Tournaments
  due for it are listed by `cai.turnier.02.series`, `show`, in `anonymize_due`.

### Read the view

`cai.turnier.16.view` with `tournament`, `ticker` (`after`, `limit`), `series` or `resolve`
(`slug`, optional `edition`).

With results open in tennis and football, `tournament` shows each competition under `core.competitions`.
Read `matches` by `ref` with the match `stage`, group tables in `groups[].table`, `standings`
and the full `podium`. `rank` and `rank_to` describe ties, `reached` shows the stage reached
and `prev_rank` the comparable previous rank. `ranking` lists the criteria in order.
`points: null` means no points ranking. Use only the returned fields for public displays.

### Taking part: player card, reaction, tip

- `cai.turnier.16.view` with `operation: player_card` shows your own card in the club: entries,
  places, titles (final rank 1 only), badges and head to head. Only tournaments you may see count;
  partners and other persons never appear.
- `operation: react` with `tournament_id`, `seq` (the ticker item) and `reaction` (`applaus`,
  `staunen`, `lachen`, or `null` to take it back). No reactions to rule breaks and penalties; at most
  30 changes per minute.
- `operation: tip` with `tournament_id` and `start_no`: your tip on the winner, until the last round
  is drawn. A tip costs nothing and wins nothing; only counts are public.
- After every draw Comvenio reminds the players of their table (topic "Turnier: dein Tisch im neuen
  Durchgang"). The leaders switch this off per tournament with `frame_settings.reminders: false`,
  also while it runs.

## Examples

```bash
comvenio action call cai.turnier.02.series --input '{"operation":"update","series_id":"<series-id>","version":3,"changes":{"visibility":"public","slug":"preiswatten","names_retention":{"winners":null,"others":2}}}'
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament-id>","changes":{"visibility":"public","public_names":"names","names_informed":true}}'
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
Names are off until the management switches them on, or a member of the pair objected, or the
period for names is over.

**Can I give an old short name again?**
A changed short name stays reserved for two years as a pointer to the old target, so QR codes
already handed out keep working.

**What remains after anonymising?**
Results, ranks and ticker without names. Names, members and links to persons are removed; the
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
- `cai.turnier.02.series` — list, show, create, update (read, change) · Scopes: `event.read`, `event.write`
- `cai.turnier.03.tournament` — list, show, create, update, delete, anonymize (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.04.entries` — add, update, withdraw, reinstate (change, change with confirmation) · Scopes: `event.write`
- `cai.turnier.05.control` — open, draft, start, next_round, finish, cancel, reset, reveal, reveal_step (change, change with confirmation) · Scopes: `event.write`
- `cai.turnier.06.pairings` — set (change) · Scopes: `event.write`
- `cai.turnier.07.games` — list (read) · Scopes: `event.read`
- `cai.turnier.08.result` — set, confirm, table_set, table_confirm, claim, release, table_claim, table_release (change) · Scopes: `event.write`
- `cai.turnier.09.evaluate` — standings, summary (read) · Scopes: `event.read`
- `cai.turnier.10.scoresheet` — create, show, entry, list (change, read) · Scopes: `event.write`, `event.read`
- `cai.turnier.11.registration` — status, configure, list, pair, remove_solo, register, mine, invite, accept, withdraw, hide_name, invitations_create, invitations_list, invitation_revoke (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.12.play` — games, standings, claim, release, set, confirm, dispute, sheet_create, sheet_entry, sheet_list, matches, bracket, groups, match_set, match_confirm, match_dispute (read, change) · Scopes: `event.read`, `event.write`
- `cai.turnier.13.competitions` — list, create, update, delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.14.tennis_draw` — seeds_list, seeds_set, byes_set, groups_set, bracket (read, change) · Scopes: `event.read`, `event.write`
- `cai.turnier.15.matches` — list, groups, set, confirm, patch, live (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.16.view` — tournament, ticker, series, resolve, player_card, react, tip (read, change) · Scopes: `event.read`, `event.write`
<!-- /gen:docs -->

## Errors

- `CONFLICT`: such as "short name taken" or "names appear only once everybody entered is informed".
  See `comvenio help fehler CONFLICT`.
- `VALIDATION_FAILED`: a setting does not fit, such as the visibility or the video. See
  `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND`: the view does not exist or is not visible for this sign-in.
