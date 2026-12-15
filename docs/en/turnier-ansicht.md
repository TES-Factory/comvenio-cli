---
id: turnier-ansicht
kategorie: thema
domaenen: [tournament]
stichwoerter: [tournament, view, public, visibility, short address, ticker, history, series, names, privacy, anonymise, video]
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

### Objection and anonymising

- Own objection: `cai.turnier.11.registration`, `operation: hide_name`, `hide: true`. It applies to
  all own entries of the tournament; the partner cannot lift it.
- For persons without an account: the management with `cai.turnier.04.entries`, `update`,
  `changes.hidden_by_manager: true`.
- Anonymising a finished or cancelled tournament: `cai.turnier.03.tournament`,
  `operation: anonymize`, `confirm_title` with the exact title. This cannot be undone. Tournaments
  due for it are listed by `cai.turnier.02.series`, `show`, in `anonymize_due`.

### Read the view

`cai.turnier.16.view` with `tournament`, `ticker` (`after`, `limit`), `series` or `resolve`
(`slug`, optional `edition`).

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
Check age class, name settings and notice evidence for both people. An objection or expired retention period also hides names.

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

### Age class and notice

Managers set `changes.age_class` to `youth` or `adults` with `update` in `cai.turnier.03.tournament`. Youth and unknown age (`null`) keep names hidden. Set `confirm_adults` to `true` when changing from unknown to adults only if everyone is an adult. A youth tournament cannot switch to adults after the start. Use `engagement` for reactions, tips and cheers.

For `register` and `accept` in `cai.turnier.11.registration`, your name is hidden by default. Set `hide_name` to `false` to allow display if all other conditions are met. Send `notice` only for the notice actually shown. Version 1 covers the tournament. Version 2 also covers series rankings, the chronicle and the right to object.

Managers can record evidence at creation (`add`) or per entry (`update`) in `cai.turnier.04.entries`. Set `informed` to `true` and supply `notice` only after informing everyone. The `names_informed` switch alone is insufficient.

### Rankings and chronicle

- Use `club_tournaments` in `cai.turnier.16.view` to see tournaments visible to you. Use `rankings` with `series_id` and `scope` set to `series`, or use `track` and include `track_id`. Tennis requires `competition`. Page with `after` and `limit`.
- Use `order` to choose `titles`, `wins` or `points` for one request. Managers save the default with `cai.turnier.02.series`, `update`, `version` and `changes.ranking_order`.
- `chronicle` with `series_id` and optional `track_id` and `competition` returns the honour roll, records and all-time leaders. `head_to_head` compares counted starts in the same series. Supply their `ref` values as `a` and `b`. Private historical entries stay excluded.
- Only finished adult editions with version 2 evidence count across editions. Use `rankings_objection` with `object` set to `true` to opt out across all series in the club or `false` to withdraw your objection. Your tournament name setting stays unchanged.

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
- `cai.turnier.12.play` — table_set, table_confirm, table_dispute, table_claim, table_release, games, standings, claim, release, set, confirm, dispute, sheet_create, sheet_entry, sheet_list, matches, bracket, groups, match_set, match_confirm, match_dispute (change with confirmation, read, change) · Scopes: `event.write`, `event.read`
- `cai.turnier.13.competitions` — list, create, update, delete (read, change, change with confirmation) · Scopes: `event.read`, `event.write`
- `cai.turnier.14.tennis_draw` — seeds_list, seeds_set, byes_set, groups_set, bracket (read, change) · Scopes: `event.read`, `event.write`
- `cai.turnier.15.matches` — list, groups, set, confirm, patch (read, change) · Scopes: `event.read`, `event.write`
- `cai.turnier.16.view` — rankings, chronicle, head_to_head, club_tournaments, rankings_objection, tournament, ticker, series, resolve, player_card, react, tip (read, change with confirmation, change) · Scopes: `event.read`, `event.write`
<!-- /gen:docs -->

## Errors

- `CONFLICT`: such as "short name taken" or "names appear only once everybody entered is informed".
  See `comvenio help fehler CONFLICT`.
- `VALIDATION_FAILED`: a setting does not fit, such as the visibility or the video. See
  `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND`: the view does not exist or is not visible for this sign-in.
