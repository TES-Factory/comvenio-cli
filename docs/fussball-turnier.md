---
id: fussball-turnier
kategorie: thema
domaenen: [tournament]
stichwoerter: [fußball, fussball, turnier, liga, gruppe, k.-o., elfmeterschießen, verlängerung, tore, tabelle, sportfest]
---

# Fußball-Turnier (Liga, Gruppen, K.-o.)

## Wozu

Mit den Actions `cai.turnier.*` führt ein Verein ein Fußball-Turnier durch, etwa ein Sportfest oder
eine Liga: Mannschaften spielen in Gruppen jeder gegen jeden, die Besten im K.-o. weiter, mit
Verlängerung und Elfmeterschießen. Die Tabelle zählt Punkte und Tore; die Reihenfolge der Kriterien
ist je Turnier einstellbar, auch mit dem direkten Vergleich weit vorne.

## Voraussetzungen und Rechte

- Anmeldung mit `comvenio login`. Zum Lesen genügt `event.read`, zum Anlegen und Steuern braucht es
  `event.write`.
- Vereinsrolle mit dem Recht, Turniere zu verwalten. Ergebnisse setzen und bestätigen darf auch, wer
  Turnierergebnisse verwalten darf.
- Eine Mannschaft meldet ihr Kapitän selbst an (`cai.turnier.11.registration`, `as: team`). Wer im
  Kader steht, meldet und bestätigt die Ergebnisse der eigenen Mannschaft mit `cai.turnier.12.play`.

## Abläufe

Ergebnisse sind zunächst offen. Mit `results_hidden: true` kannst du sie vor dem ersten Start [verdecken und zur Siegerehrung aufdecken](turnier-ansicht.md). Reines K.-o. setzt offene Ergebnisse voraus. Die erste aus Gruppenergebnissen bestimmte K.-o.-Paarung gibt alles frei.

### Turnier anlegen

1. Vorlagen: `fussball_turnier` (zwei Gruppen, die zwei Besten in den K.-o., Elfmeterschießen),
   `fussball_liga` (eine Gruppe, jeder gegen jeden) und `fussball_ko` (K.-o. mit Spiel um Platz 3).
2. Turnier anlegen: `cai.turnier.03.tournament` mit `operation: create` und `preset`.
3. Mannschaften eintragen: `cai.turnier.04.entries` mit `kind: team`, oder die Anmeldung öffnen.

### Regeln einstellen

- `points`: Punkte für Sieg, Unentschieden, Niederlage (Vorgabe 3, 1, 0).
- `ranking`: Reihenfolge der Kriterien aus `points`, `goal_difference`, `goals_for`, `head_to_head`,
  `wins` (Vorgabe Punkte, Tordifferenz, Tore, direkter Vergleich). Der direkte Vergleich zählt nur
  die Spiele der gerade Gleichstehenden. Danach entscheidet das Los vom Start.
- `knockout_tiebreak`: was im K.-o. bei Gleichstand entscheidet: `penalties` (Elfmeterschießen),
  `extra_time` (Verlängerung) oder `extra_time_penalties` (Verlängerung, dann Elfmeterschießen).
- `walkover_score`: Ergebnis eines kampflosen Spiels (Vorgabe 3:0).
- Gruppen, Setzliste und Platzierung wie beim Tennis (`groups`, `draw`, `knockout`).

### Turnier durchführen

1. Öffnen und starten: `cai.turnier.05.control` mit `open`, dann `start`.
2. Spiele ansehen: `cai.turnier.15.matches` mit `list` (Filter `phase`, `group`, `round`), Tabellen
   mit `groups`.
3. Ergebnisse: Eine Seite meldet (`cai.turnier.12.play`, `match_set`), die andere bestätigt
   (`match_confirm`) oder widerspricht (`match_dispute`). Die Leitung setzt mit
   `cai.turnier.15.matches`, `set`.
4. Lies `reveal_run` mit `cai.turnier.03.tournament` und `show`. Übergib den Wert an `cai.turnier.05.control` mit `finish`; die Plätze stehen in `cai.turnier.09.evaluate`.

### Halbzeit melden

Die Leitung liest `cai.turnier.15.matches` mit `list` (Scope `event.read`). Steht es in Lauf 1,
Version 3 bereits 1 zu 0, beginnt die Pause mit folgendem Aufruf von `live` (Scope `event.write`).

```json
{"operation":"live","match_id":"<Spiel-ID>","run":1,"version":3,"regular":{"home":1,"away":0},"period":"half_time"}
```

Ein Tor zuerst in der passenden Halbzeit speichern. Dann die neue Version für den Pausenwechsel
ohne Torminute verwenden. Bei Verlängerung und Elfmeterschießen gehören `extra_time` und
`penalties` zum vollständigen Stand. Dürfen auch die Spielenden melden (`live_scores` ist `reporters`), senden sie das Gleiche mit `cai.turnier.12.play`.
Siehe [Platzvergabe, Tagesplan und Zurücksetzen](turnier-ansicht.md).

Plätze legst du mit `cai.turnier.12.places` an; dort sperrst du sie auch oder verlegst Spiele. Siehe
[Spielflächen einrichten](turniere.md).

## Beispiele

Gruppenspiel 2:2 melden:

```bash
comvenio action call cai.turnier.12.play --input '{"operation":"match_set","match_id":"<match-id>","goals":{"home":2,"away":2}}'
```

K.-o.-Spiel 1:1, Elfmeterschießen 5:4:

```bash
comvenio action call cai.turnier.15.matches --input '{"operation":"set","match_id":"<match-id>","goals":{"home":1,"away":1},"penalties":{"home":5,"away":4},"winner":"home","confirm":true}'
```

## Begriffe und Zusammenhänge

- **Endstand:** Tore der regulären Spielzeit plus Verlängerung; das Elfmeterschießen zählt nicht in
  die Tordifferenz.
- **Unentschieden:** nur in Gruppenspielen, `winner` bleibt leer.
- **Gruppe, K.-o., Platzierung:** dieselben Abläufe wie beim Tennis-Turnier (`tennis-turnier`).

## Häufige Fragen

**Kann der direkte Vergleich vor der Tordifferenz stehen?**
Ja: `ranking` mit `points`, `head_to_head`, `goal_difference`. Steht er an erster Stelle, sind alle
gleichauf und er entspricht der ganzen Tabelle.

**Gibt es Hin- und Rückspiel?**
Noch nicht; jede Paarung spielt einmal.

**Ein Ergebnis war falsch. Kann die Leitung es korrigieren?**
Ja, mit `cai.turnier.15.matches` und `operation: set`, solange das Folgespiel noch kein Ergebnis hat.

## So geht's in der Web-App

<!-- gen:docs web-app -->

Web-App-Führung folgt, sobald UI-Spezifikationen mit Code-Ankern vorliegen.

<!-- /gen:docs web-app -->

## Befehle und Actions

<!-- gen:docs befehle -->

**tournament**

- `cai.tournament.01.series_list` — list (lesen) · Scopes: `event.read`
- `cai.tournament.02.series_show` — show (lesen) · Scopes: `event.read`
- `cai.tournament.03.series_create` — create (ändern) · Scopes: `event.write`
- `cai.tournament.04.series_update` — update (ändern) · Scopes: `event.write`
- `cai.tournament.05.series_delete` — delete (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.06.execution_create` — create (ändern) · Scopes: `event.write`
- `cai.tournament.07.execution_link` — link (ändern) · Scopes: `event.write`
- `cai.tournament.08.list` — list (lesen) · Scopes: `event.read`
- `cai.tournament.09.show` — show (lesen) · Scopes: `event.read`
- `cai.tournament.10.update` — update (ändern) · Scopes: `event.write`
- `cai.tournament.11.delete` — delete (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.12.status` — set (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.13.participants` — list (lesen) · Scopes: `event.read`
- `cai.tournament.14.mannschaft` — create (ändern) · Scopes: `event.write`
- `cai.tournament.15.participant` — create (ändern) · Scopes: `event.write`
- `cai.tournament.16.participant_withdraw` — withdraw (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.17.participant_reinstate` — reinstate (ändern) · Scopes: `event.write`
- `cai.tournament.18.participant_remove` — remove (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.19.start` — start (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.20.matches` — list (lesen) · Scopes: `event.read`
- `cai.tournament.21.matches_clear` — clear (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.22.reset` — reset (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.23.redraw` — redraw (ändern mit Bestätigung) · Scopes: `event.write` · wird nicht angeboten
- `cai.tournament.24.standings` — show (lesen) · Scopes: `event.read`
- `cai.tournament.25.preview` — export (ändern mit Bestätigung) · Scopes: `event.read`, `files.export` · wird nicht angeboten
- `cai.tournament.26.draw` — create (ändern) · Scopes: `event.write`
- `cai.tournament.27.draw_confirm` — confirm (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.28.schedule_generate` — generate (ändern mit Bestätigung) · Scopes: `event.write` · wird nicht angeboten
- `cai.tournament.29.match_schedule` — set (ändern) · Scopes: `event.write`
- `cai.tournament.30.match_delete` — delete (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.31.match_result` — set (ändern) · Scopes: `event.write`
- `cai.tournament.32.deadline` — show, set_deadline, set_policy (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.01.presets` — list (lesen) · Scopes: `event.read`
- `cai.turnier.02.series` — list, show, create, update, delete, archive, restore, history_list, history_add, history_update, history_delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.03.tournament` — list, show, ceremony_control, create, update, delete, anonymize (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.04.entries` — add, update, withdraw, reinstate (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.turnier.05.control` — readiness, draw_preview, open, draft, start, next_round, finish, cancel, reset, ceremony_start, ceremony_display, ceremony_show_all, reveal_step, reveal (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.06.pairings` — set (ändern) · Scopes: `event.write`
- `cai.turnier.07.games` — list (lesen) · Scopes: `event.read`
- `cai.turnier.08.result` — set, confirm, table_set, table_confirm, claim, release, table_claim, table_release (ändern) · Scopes: `event.write`
- `cai.turnier.09.evaluate` — standings, summary (lesen) · Scopes: `event.read`
- `cai.turnier.10.scoresheet` — create, show, entry, list (ändern, lesen) · Scopes: `event.write`, `event.read`
- `cai.turnier.11.registration` — status, options, list, receipt, guest_cases, guest_change, configure, add_solo, complete_pair, split_pair, pair, remove_solo, register, mine, invite, accept, withdraw, hide_name, invitations_create, invitations_list, invitation_revoke (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.11.tracks` — list, list_club, create, update, delete (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.12.places` — list, create, from_layout, unlink_layout, update, reorder, block, unblock, delete, move (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`, `object.read`
- `cai.turnier.12.play` — tournament, games, standings, claim, release, set, confirm, dispute, table_dispute, sheet_create, sheet_entry, sheet_list, matches, bracket, groups, match_set, match_confirm, match_dispute, live_read, live (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.13.competitions` — list, create, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.14.tennis_draw` — seeds_list, seeds_set, byes_set, groups_set, bracket (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.15.matches` — list, groups, set, confirm, patch, live, live_read (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.16.view` — tournament, ticker, series, resolve, player_card, react, tip, games, match, rankings, chronicle, head_to_head, club_tournaments, cheer, rankings_objection (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.17.clubs` — settings_get, settings_set, call_preview, search, previous, invite, overview, team, correct, remind, revoke, confirm, waitlist, reject, withdraw, roster, hide, add_team (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.18.guest` — invitations, calls, show, teams, public_roster, respond, report, roster, hide, withdraw (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `club.read`, `event.write`
<!-- /gen:docs -->

## Fehler

- `VALIDATION_FAILED`: Ein Ergebnis passt nicht, etwa „Bei Gleichstand im K.-o. braucht es das
  Elfmeterschießen (penalties).“ Siehe `comvenio help fehler VALIDATION_FAILED`.
- `CONFLICT`: Der Schritt passt nicht zum Stand, etwa ein Folgespiel mit Ergebnis. Siehe
  `comvenio help fehler CONFLICT`.
- `PERMISSION_DENIED`: Das Recht fehlt, oder das Turnier lässt Meldungen der Mannschaften nicht zu.
