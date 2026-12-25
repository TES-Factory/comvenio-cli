---
id: tennis-turnier
kategorie: thema
domaenen: [tournament]
stichwoerter: [tennis, k.-o., ko-turnier, setzliste, freilos, vereinsmeisterschaft, satz, tiebreak, aufgabe, gruppe, liga, jeder gegen jeden, schleiferl, mixed, partner wechseln]
---

# Tennis-Turnier (K.-o., Gruppen, Liga, Schleiferl)

## Wozu

Mit den Actions `cai.turnier.*` führt ein Verein ein Tennis-Turnier im K.-o.-System durch, etwa
eine Vereinsmeisterschaft: Einzel oder Doppel, Setzliste, Freilose, Spiel um Platz 3 und auf Wunsch
Platzierungsspiele um die Plätze 5 bis 8. Statt des reinen K.-o. geht auch eine Liga (jeder gegen
jeden), Gruppen mit anschließendem K.-o. oder ein Schleiferl mit je Runde neu gelosten Paaren. Die Spielerinnen und Spieler melden ihr Ergebnis selbst,
die Gegenseite bestätigt; die Turnierleitung entscheidet bei Streit. Der Baum mit Platzhaltern wie
„Sieger Spiel 5“ ist für alle sichtbar.

## Voraussetzungen und Rechte

- Anmeldung mit `comvenio login`. Zum Lesen genügt `event.read`, zum Anlegen und Steuern braucht es
  `event.write`.
- Vereinsrolle mit dem Recht, Turniere zu verwalten. Ergebnisse setzen und bestätigen darf auch,
  wer Turnierergebnisse verwalten darf.
- Spielerinnen und Spieler brauchen nur das eigene Konto: anmelden (`cai.turnier.11.registration`)
  und am eigenen Spiel melden (`cai.turnier.12.play`) geht ohne Vereinsrecht.

## Abläufe

Ergebnisse sind zunächst offen. Mit `results_hidden: true` kannst du sie vor dem ersten Start [verdecken und zur Siegerehrung aufdecken](turnier-ansicht.md). Reines K.-o. setzt offene Ergebnisse voraus. Die erste aus Gruppenergebnissen bestimmte K.-o.-Paarung gibt alles frei.

### Turnier anlegen

1. Vorlagen ansehen: `comvenio action call cai.turnier.01.presets`. Für Tennis gibt es
   `tennis_ko` (Match-Tiebreak im dritten Satz), `tennis_ko_classic` (voller dritter Satz),
   `tennis_kurz` (Kurzsätze bis 4), `tennis_ko_trost` (K.-o. mit Trostrunde für die Verlierer der ersten
   Runde), `tennis_gruppen` (zwei Gruppen, die besten zwei je Gruppe im
   K.-o.), `tennis_liga` (eine Gruppe, jeder gegen jeden) und `tennis_schleiferl` (Doppel, Partner wechseln,
   4 Runden).
2. Turnier anlegen: `cai.turnier.03.tournament` mit `operation: create` und `preset`. `settings`
   ändert einzelne Werte; eine Gruppe wie `scoring` wird feldweise ergänzt, die übrigen Werte der
   Vorlage bleiben.
3. Teilnehmende eintragen: `cai.turnier.04.entries` mit `operation: add` und `kind: single`. Soll
   eine Person ihr Ergebnis selbst melden, bekommt sie `members[].user_id`. Oder die Anmeldung öffnen
   (`cai.turnier.11.registration`, `operation: configure`); wer sich mit `as: single` anmeldet, ist
   sofort dabei.
4. Doppel und weitere Klassen sind eigene Wettbewerbe (`cai.turnier.13.competitions`, etwa mit
   `entry_kind: pair`). Jeder Wettbewerb hat seinen eigenen Baum und eigene Einstellungen.

### Festes Doppel

Wähle die `competition_id` des Doppels aus `pair_competition_ids`. Für Einzelanmeldungen, Partnerlinks und Paarbildung gilt der [Ablauf für feste Paare](watten-turnier.md). Bei Paaren entstehen Kontorechte nur durch persönliche Anmeldung oder Annahme. Im Einzel und beim Schleiferl gibt es diese Paarverwaltung nicht.

### Setzliste und Freilose

- Setzliste: `cai.turnier.14.tennis_draw` mit `operation: seeds_set`. Sie ist höchstens so lang, wie
  das Feld Gesetzte hat (`draw.seeds`, Vorgabe `auto`: 2 bis zum 8er-Feld, 4 bei 16, 8 bei 32).
- `draw.seed_protection: top4_semis` setzt nach der Standardreihenfolge: geplante Halbfinals 1–4 und
  2–3. `top2_final` hält nur 1 und 2 bis zum Finale getrennt.
- Freilose (`draw.byes`): `top_seeds` gibt sie den Gesetzten 1, 2, 3 …, `random` lost sie,
  `manual` legt die Leitung fest (`operation: byes_set`). Jedes Erstrundenspiel hat höchstens ein
  Freilos.

### Turnier durchführen

1. Anmeldung öffnen und starten: `cai.turnier.05.control` mit `operation: open`, dann `start`. Beim
   Start entsteht der Baum; danach kommt niemand mehr hinzu.
2. Spiele ansehen: `cai.turnier.15.matches` mit `operation: list` (Filter `bracket`, `phase`,
   `group`, `round`) oder den Baum mit `cai.turnier.14.tennis_draw`, `operation: bracket`.
3. Ergebnisse: Eine Seite meldet mit `cai.turnier.12.play`, `operation: match_set`; die Gegenseite
   bestätigt (`match_confirm`) oder widerspricht (`match_dispute`, gern mit eigenem Ergebnis). Die
   Leitung setzt oder bestätigt mit `cai.turnier.15.matches` (`set` mit `confirm: true`, `confirm`).
   Mit jedem bestätigten Ergebnis rückt der Sieger auf.
4. Lies `reveal_run` mit `cai.turnier.03.tournament` und `show`. Übergib den Wert an `cai.turnier.05.control` mit `operation: finish`, wenn alle Spiele bestätigt sind.
   Die Plätze stehen dann in `cai.turnier.09.evaluate` (`standings`).

### Laufenden Satz melden

Die Leitung liest `cai.turnier.15.matches` mit `list` (Scope `event.read`) und sendet mit
`live` (Scope `event.write`) alle Sätze einschließlich des laufenden Satzes. Beispiel für 3 zu 2
im ersten Satz nach dem Lesen von Lauf 1 und Version 2

```json
{"operation":"live","match_id":"<Spiel-ID>","run":1,"version":2,"sets":[{"home":3,"away":2}]}
```

Dürfen auch die Spielenden melden (`live_scores` ist `reporters`), senden sie das Gleiche mit `cai.turnier.12.play`.
Beim Schleiferl gibt es keinen Live-Stand. [Platzvergabe, Tagesplan und Zurücksetzen](turnier-ansicht.md)
gelten für die gesamte Turnierausgabe.

Plätze legst du mit `cai.turnier.12.places` an; dort sperrst du sie auch oder verlegst Spiele. Siehe
[Spielflächen einrichten](turniere.md).

### Wer Ergebnisse einträgt

`frame_settings.result_entry` legt fest, wer einträgt: `organizer` (nur die Leitung),
`report_confirm` (eine Seite meldet, die andere oder die Leitung bestätigt; Vorgabe der
Tennis-Vorlagen) oder `report_final` (die Meldung gilt sofort; die Gegenseite kann widersprechen,
solange das Folgespiel offen ist). Was die Leitung bestätigt oder setzt, gilt endgültig.

### Gruppen und Liga

- Formate: `groups` (Gruppen ohne K.-o.; eine Gruppe ist eine Liga) und `groups_knockout` (Gruppen,
  danach K.-o.). In jeder Gruppe spielt jeder einmal gegen jeden; alle Gruppenspiele entstehen beim
  Start.
- Einstellungen unter `settings.groups`: `count` (Zahl der Gruppen, 1 bis 16, je mindestens zwei
  Teilnehmende), `advance` (wie viele je Gruppe weiterkommen), `crossover` (`true`: A1 gegen B2,
  B1 gegen A2; `false`: alle Gruppenersten vor den Zweiten, innerhalb eines Platzes nach Bilanz).
- Einteilung (`allocation`): `snake` und `rows` verteilen die Setzliste auf die Gruppen, `random`
  lost alle, `manual` teilt die Leitung vor dem Start ein (`cai.turnier.14.tennis_draw`,
  `operation: groups_set`); wer nicht eingeteilt ist, wird gelost. Die Gruppen weichen höchstens um
  eine Person ab.
- Tabelle: `cai.turnier.15.matches` mit `operation: groups` (Spielende: `cai.turnier.12.play`,
  `groups`). Die Reihenfolge bestimmt `ranking`, Vorgabe `tennis_standard`: Siege, Satzdifferenz,
  Spieldifferenz, direkter Vergleich, dann das Los vom Start.
- Der K.-o. steht mit Platzhaltern wie „1. Gruppe A“ fest und füllt sich, sobald alle Gruppenspiele
  bestätigt sind. Danach lässt sich ein Gruppenergebnis nur ändern, solange kein K.-o.-Spiel ein
  Ergebnis hat.
- Endplatzierung ohne K.-o. (`placement`): `shared` (die Gruppenersten teilen sich die ersten Plätze),
  `per_group` (jede Gruppe für sich) oder `overall` (eine Rangliste nach Gruppenplatz und Bilanz).
  Nach einem K.-o. folgen die in der Gruppe Ausgeschiedenen hinter allen K.-o.-Plätzen.

### Trostrunde

- `knockout.consolation`: `first_round_losers` (die Verlierer der ersten Runde) oder `first_match_losers`
  (dazu wer nach einem Freilos sein erstes Spiel verliert).
- Die Trostrunde wird mit `cai.turnier.05.control`, `operation: next_round`, ausgelost, sobald ihr Feld
  feststeht. Sie ist ein eigener Baum (`bracket: consolation`) mit eigener Platzierung, ohne Preise.
- Danach lässt sich ein Ergebnis der ersten Runde nur ändern, wenn das Feld der Trostrunde gleich bleibt.

### Schleiferl

- Alle melden sich einzeln an (`kind: single`). Je Runde werden Paare und Gegner neu gelost; gleiche
  Partner werden vermieden (`avoid_repeat: partner_and_opponent` vermeidet auch gleiche Gegner).
- Einstellungen unter `settings.schleiferl`: `rounds` (1 bis 12), `play` (`doubles` oder `singles`),
  `match` (`first_to` bis `games` Spiele oder `fixed_games` mit genau `games` Spielen, dann ist
  Unentschieden möglich), `courts` (wie viele Plätze; wer keinen bekommt, pausiert), `mixed`
  (`prefer` oder `required`, braucht `members[].gender` mit `f`, `m` oder `d`).
- Runde 1 entsteht beim Start, jede weitere mit `cai.turnier.05.control`, `operation: next_round`, sobald
  alle Spiele der Runde bestätigt sind. Pausen gehen reihum.
- Ergebnis: ein Satz, etwa `{"winner": "home", "sets": [{"home": 6, "away": 3}]}`. Melden darf jede
  Person einer Seite, bestätigen jede der anderen.
- Wertung je Person nach `ranking` (Vorgabe Siege, Spieldifferenz, gewonnene Spiele). Eine Pause zählt
  nach `sit_out_score` (Vorgabe `average`: mit dem eigenen Schnitt). Wer nach allem gleich steht, teilt
  sich den Platz.
- Wer zu spät kommt oder aufhört, wird ab der nächsten Runde berücksichtigt (`cai.turnier.04.entries`).

## Beispiele

Vereinsmeisterschaft mit Kurzsätzen und Platzierungsspielen anlegen:

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"create","title":"Vereinsmeisterschaft","preset":"tennis_kurz","settings":{"knockout":{"placement":"play_off"}}}'
```

Setzliste festlegen:

```bash
comvenio action call cai.turnier.14.tennis_draw --input '{"operation":"seeds_set","tournament_id":"<tournament-id>","seeds":[{"entry_id":"<entry-1>","seed":1},{"entry_id":"<entry-2>","seed":2}]}'
```

Eigenes Ergebnis melden (6:4, 6:7 im Tiebreak 5:7, Match-Tiebreak 10:8):

```bash
comvenio action call cai.turnier.12.play --input '{"operation":"match_set","match_id":"<match-id>","winner":"home","sets":[{"home":6,"away":4},{"home":6,"away":7,"tiebreak":[5,7]},{"home":10,"away":8,"match_tiebreak":true}]}'
```

Aufgabe beim Stand 3:2 im zweiten Satz eintragen:

```bash
comvenio action call cai.turnier.15.matches --input '{"operation":"set","match_id":"<match-id>","type":"retired","winner":"away","sets":[{"home":4,"away":6}],"retired_at":{"home":3,"away":2},"confirm":true}'
```

## Begriffe und Zusammenhänge

- **Satz:** gewonnen mit 6 Spielen und 2 Vorsprung, mit 7:5 oder mit 7:6 und Tiebreak bis 7 (bei
  Kurzsätzen 4 statt 6). Der **Match-Tiebreak** ersetzt bei `final_set: match_tiebreak` den
  entscheidenden Satz und geht bis 10 mit 2 Punkten Vorsprung.
- **Aufgabe (`retired`):** Gespielte Sätze bleiben. Der offene Satz geht an den Gegner, die
  aufgebende Seite behält ihre Spiele darin; fehlende Sätze zählen 6:0.
- **Kampflos (`walkover`, `no_show`):** zählt nach `walkover_score`, Vorgabe 6:0 in so vielen Sätzen,
  wie zum Sieg nötig.
- **Ohne Wertung (`no_contest`):** nur, wenn aus dem Spiel niemand weiterkommen muss (Finale, Platz 3,
  Platz 5 oder 7); die beiden teilen sich dann die zwei Plätze.
- **Platzierung (`knockout.placement`):** `shared` teilt ab Platz 5 je Runde (5–8, 9–16), `play_off`
  spielt die Plätze 5–8 aus, `top4` vergibt nur die Plätze 1–4.

## Häufige Fragen

**Was passiert bei drei Teilnehmenden?**
Eine Person hat im Halbfinale ein Freilos. Ein Spiel um Platz 3 gibt es dann nicht; der eine
Halbfinalverlierer ist Dritter.

**Ein Ergebnis war falsch. Kann die Leitung es korrigieren?**
Ja, mit `cai.turnier.15.matches` und `operation: set`, solange das Folgespiel noch kein Ergebnis hat.
Danach lässt sich der Stand nicht mehr ändern, auch nicht bei gleichem Sieger.

**Kann jemand nach dem Start noch mitspielen?**
Nein. Im K.-o. ist der Baum beim Start fest; Nachmeldungen gehen nur vor dem Start.

**Können Einzel und Doppel im selben Turnier laufen?**
Ja, als eigene Wettbewerbe. Jeder hat eigene Einstellungen, etwa Kurzsätze nur im Doppel.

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

- `VALIDATION_FAILED`: Eine Eingabe passt nicht. Die Meldung nennt den Grund, etwa „Satz 1: Das ist
  kein gültiger Satzstand (zum Beispiel 6:4, 7:5 oder 7:6 mit Tiebreak).“ Siehe
  `comvenio help fehler VALIDATION_FAILED`.
- `CONFLICT`: Der Schritt passt nicht zum Stand, etwa „Das Folgespiel 9 hat schon ein Ergebnis“ oder
  „Die andere Seite hat schon gemeldet“. Siehe `comvenio help fehler CONFLICT`.
- `NOT_FOUND`: Die ID gehört zu keinem Turnier und keinem Spiel des Vereins. Siehe
  `comvenio help fehler NOT_FOUND`.
- `PERMISSION_DENIED`: Der Vereinsrolle fehlt das Recht, oder das Turnier lässt Meldungen der
  Spielenden nicht zu (`result_entry`). Siehe `comvenio help fehler PERMISSION_DENIED`.
