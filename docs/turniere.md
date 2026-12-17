---
id: turniere
kategorie: thema
domaenen: [tournament]
stichwoerter: [turniere, auslosung, spielplan, ergebnisse, tabelle, wettkampf]
---

# Turniere

## Wozu

Die Actions der Domäne `tournament` verwalten Turniere über Turnierserien und ihre konkreten
Ausführungen: Teilnehmer anmelden, auslosen, Spielplan erzeugen, Ergebnisse erfassen und die Tabelle
einsehen. Ein Spiel paart Teilnehmer — Team, Einzelperson oder Doppel/Paar —, nicht zwingend ein festes
Comvenio-Team.

## Voraussetzungen und Rechte

Anmeldung mit `comvenio login`; welche Actions dein Verein freigibt und welche Scopes sie brauchen,
zeigt `comvenio action list --json`.

- Turniere anzulegen, zu ändern oder zu löschen sowie Teilnehmer, Auslosung, Spielplan und Ergebnisse
  zu bearbeiten ist eine Vereinsverwaltungsaufgabe und erfordert eine Anmeldung mit den entsprechenden
  Schreibscopes.
- Öffentliche Anmeldung und Zuschauer-Einsicht laufen über die Web-Oberfläche, nicht über dieses CLI.
- `--json` liefert die maschinenlesbare Ausgabe für Skripte und Agenten; umfangreiche Eingaben lassen
  sich statt `--input '<json>'` auch mit `--file <pfad>` übergeben.

Eine kritische (`critical_write`) Action liefert zuerst eine Vorschau mit `preview_id` und
`confirmation_token`; erst `comvenio action confirm --preview-id … --confirmation-token=…
--idempotency-key …` führt sie aus.

## Abläufe

### Turnierserie anlegen

1. Serie mit Titel, Sportart, Format-Familie, Vorlage, Teilnahmeart, berechtigtem Bereich und
   Regelkonfiguration anlegen — unkritisch.
2. Serien auflisten, einzelne ansehen — unkritisch; ändern — unkritisch; löschen — kritisch.

```bash
comvenio action call cai.tournament.03.series_create \
  --input '{"series":{"title":"Vereins-Dartmeisterschaft","description":"Jährliches Vereinsturnier","sport_key":"darts","format_family":"group_knockout","template_key":"darts_group_knockout","participation_mode":"internal","eligible_scope":"club","eligible_department_ids":[],"rules_config":{},"default_phase_pipeline":[],"is_public":true}}' --json

comvenio action call cai.tournament.01.series_list --input '{"limit":20,"offset":0}' --json
comvenio action call cai.tournament.02.series_show --input '{"series_id":"<series-id>"}' --json
comvenio action call cai.tournament.04.series_update \
  --input '{"series_id":"<series-id>","changes":{"is_public":false}}' --json

comvenio action call cai.tournament.05.series_delete --input '{"series_id":"<series-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

### Ausführung aus einer Serie anlegen

Ein Turnier entsteht immer als konkrete Ausführung einer Serie — es gibt bewusst keinen zweiten,
serienlosen Weg, ein Turnier anzulegen.

1. Ausführung mit Titel, Turniermodus, Start- und Endzeitpunkt, Anmeldeschluss sowie Mindest- und
   Höchstteilnehmerzahl aus einer Serie erzeugen — unkritisch.
2. Ausführung optional mit einem Termin verknüpfen oder die Verknüpfung wieder entfernen (`event_id`
   auf `null`) — unkritisch.

```bash
comvenio action call cai.tournament.06.execution_create \
  --input '{"series_id":"<series-id>","execution":{"title":"Vereins-Dartmeisterschaft 2026","tournament_mode":"group_knockout","start_date":"2026-09-05T10:00:00+02:00","end_date":"2026-09-05T20:00:00+02:00","registration_deadline":"2026-08-31T23:59:59+02:00","min_teams":4,"max_teams":32,"team_size":1}}' --json

comvenio action call cai.tournament.07.execution_link \
  --input '{"tournament_id":"<tournament-id>","event_id":"<event-id>"}' --json
```

### Turnier steuern

1. Turniere auflisten, einzelnes ansehen — unkritisch.
2. Ändern — unkritisch; löschen — kritisch.
3. Status setzen (Entwurf, Anmeldung, Auslosung, geplant, aktiv, abgeschlossen, abgesagt, archiviert)
   — kritisch.
4. Turnier starten oder zurücksetzen — kritisch.

```bash
comvenio action call cai.tournament.08.list --input '{"limit":20,"offset":0}' --json
comvenio action call cai.tournament.09.show \
  --input '{"tournament_id":"<tournament-id>","timezone":"Europe/Berlin"}' --json
comvenio action call cai.tournament.10.update \
  --input '{"tournament_id":"<tournament-id>","changes":{"title":"Vereins-Dartmeisterschaft 2026 — Finaltag"}}' --json

comvenio action call cai.tournament.12.status \
  --input '{"tournament_id":"<tournament-id>","status":"registration"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json

comvenio action call cai.tournament.19.start --input '{"tournament_id":"<tournament-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

### Teilnehmer verwalten

1. Teilnehmer eines Turniers auflisten — unkritisch.
2. Mannschaft (`cai.tournament.14.mannschaft`, Teilnehmerart fest `team`) oder Einzelperson/Paar
   (`cai.tournament.15.participant`) anmelden — unkritisch; der Anmeldestatus ist standardmäßig
   `confirmed` und lässt sich beim Anmelden übersteuern.
3. Teilnehmer zurückziehen (`mode: cancel` — annullierend vor einer Neuauslosung — oder
   `mode: walkover` — als Wertung zugunsten des Gegners) — kritisch — oder wieder einsetzen —
   unkritisch.
4. Teilnehmer vollständig entfernen (stärkere, weiche Löschung) — kritisch.

```bash
comvenio action call cai.tournament.13.participants --input '{"tournament_id":"<tournament-id>","limit":100}' --json

comvenio action call cai.tournament.14.mannschaft \
  --input '{"tournament_id":"<tournament-id>","name":"SV Motzing AH","participant_kind":"team","registration_status":"confirmed","seed":1}' --json
comvenio action call cai.tournament.15.participant \
  --input '{"tournament_id":"<tournament-id>","name":"Max Muster","participant_kind":"individual","registration_status":"confirmed"}' --json

comvenio action call cai.tournament.16.participant_withdraw \
  --input '{"tournament_id":"<tournament-id>","participant_id":"<participant-id>","mode":"walkover"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json

comvenio action call cai.tournament.17.participant_reinstate \
  --input '{"tournament_id":"<tournament-id>","participant_id":"<participant-id>"}' --json
comvenio action call cai.tournament.18.participant_remove \
  --input '{"tournament_id":"<tournament-id>","participant_id":"<participant-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

Ohne ausdrückliche Angabe der Rückzugsart entscheidet der aktuelle Turnierzustand über das Vorgehen.

### Auslosen

1. Auslosung mit Strategie, feste Zuordnungen sowie K.-o.-Konfiguration anlegen — unkritisch; das
   erzeugt zunächst eine Auslosungs-Sitzung.
2. Auslosung bestätigen — kritisch, materialisiert die Spiele. Eine Bestätigung ist additiv.
3. Für eine vollständig neue Auslosung: `redraw` — kritisch, setzt zurück, löscht alle bisherigen
   Spiele, legt eine neue Auslosungs-Sitzung an und bestätigt sie in einem Schritt.

```bash
comvenio action call cai.tournament.26.draw \
  --input '{"tournament_id":"<tournament-id>","draw_plan":{"strategy":"manual","fixed_assignments":[{"participant_id":"<id-1>","group_key":"A"},{"participant_id":"<id-2>","group_key":"B"}],"knockout_config":{"qualified_per_group":2,"third_place_match":true,"play_all_placements":false,"placement_mode":"direct"}}}' --json

comvenio action call cai.tournament.27.draw_confirm --input '{"tournament_id":"<tournament-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json

comvenio action call cai.tournament.23.redraw \
  --input '{"tournament_id":"<tournament-id>","draw_plan":{"strategy":"manual"}}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

Zurückgezogene Teilnehmer werden bei keiner der drei Varianten erneut gezogen.

### Spielplan erzeugen und einzelne Spiele setzen

1. Spiele eines Turniers auflisten.
2. Spielplan automatisch erzeugen — mit Spiel- und Pausendauer, Anzahl der Felder/Bahnen und erstem
   Anstoß; erst mit `dry_run: true` als Probelauf, dann verbindlich — kritisch. Automatische
   Objektbuchungen lassen sich mit `auto_book: false` abschalten.
3. Einzelnes Spiel gezielt terminieren — mit Start- und Endzeit, Ort, Status und Spielnummer —
   unkritisch.
4. Bei Bedarf einzelne Spiele löschen (kritisch), alle Spiele einer Phase bereinigen (kritisch), oder
   das gesamte Turnier zurücksetzen (kritisch).

```bash
comvenio action call cai.tournament.20.matches \
  --input '{"tournament_id":"<tournament-id>","timezone":"Europe/Berlin","limit":100}' --json

comvenio action call cai.tournament.28.schedule_generate \
  --input '{"tournament_id":"<tournament-id>","match_minutes":15,"break_minutes":3,"field_count":2,"first_kickoff":"2026-09-05T10:00:00+02:00","dry_run":true}' --json

comvenio action call cai.tournament.28.schedule_generate \
  --input '{"tournament_id":"<tournament-id>","match_minutes":15,"break_minutes":3,"field_count":2,"first_kickoff":"2026-09-05T10:00:00+02:00","dry_run":false}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json

comvenio action call cai.tournament.29.match_schedule \
  --input '{"match_id":"<match-id>","starts_at":"2026-09-05T10:00:00+02:00","ends_at":"2026-09-05T10:15:00+02:00","location":"Board 1","match_number":1,"schedule_status":"proposed"}' --json

comvenio action call cai.tournament.30.match_delete --input '{"match_id":"<match-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
comvenio action call cai.tournament.21.matches_clear \
  --input '{"tournament_id":"<tournament-id>","phase":"group"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

### Ergebnisse erfassen

`match_result` ist unkritisch (Ergebnisse lassen sich vor der endgültigen Bestätigung des Spielplans
im Entwurf korrigieren).

1. Fußball- oder torbasiertes Ergebnis mit Heim- und Auswärtstoren erfassen.
2. Tennis- oder satzbasiertes Ergebnis über `score` mit Satzfolge erfassen, einschließlich Tiebreak-
   und Match-Tiebreak-Notation.
3. Sonderwertung erfassen — kampflos (`walkover`), Nichtantreten (`no_show`), Aufgabe (`retired`) mit
   Teil-Ergebnis, oder beiderseitige Nichtwertung (`no_contest`). Pro Spiel ist nur eine Sonderwertung
   zulässig; kampflos, Nichtantreten und Aufgabe verlangen zusätzlich `winner_side_id`.

```bash
comvenio action call cai.tournament.31.match_result \
  --input '{"match_id":"<match-id>","result_type":"played","score_home":3,"score_away":1}' --json

comvenio action call cai.tournament.31.match_result \
  --input '{"match_id":"<match-id>","result_type":"walkover","winner_side_id":"home"}' --json

comvenio action call cai.tournament.31.match_result \
  --input '{"match_id":"<match-id>","result_type":"retired","winner_side_id":"away","score":{"sets":"6:3,2:1"}}' --json
```

### Ergebnis-Deadline festlegen

1. Aktuelle Konfiguration einsehen (`show`, unkritisch).
2. Deadline für eine Phase mit einem Zeitpunkt setzen (`set_deadline`, unkritisch) oder die Richtlinie
   festlegen — manuell oder automatische Nichtwertung (`set_policy`, unkritisch).

```bash
comvenio action call cai.tournament.32.deadline \
  --input '{"operation":"show","tournament_id":"<tournament-id>","phase":"group"}' --json
comvenio action call cai.tournament.32.deadline \
  --input '{"operation":"set_deadline","tournament_id":"<tournament-id>","phase":"group","deadline_at":"2026-09-05T18:00:00+02:00"}' --json
comvenio action call cai.tournament.32.deadline \
  --input '{"operation":"set_policy","tournament_id":"<tournament-id>","policy":"auto_no_contest"}' --json
```

### Tabelle und Vorschau

1. Aktuelle Tabelle abrufen — unkritisch.
2. Lokale Vorschau als HTML erzeugen — kritisch; sie verändert das Turnier nicht, zählt aber als
   Export.

```bash
comvenio action call cai.tournament.24.standings --input '{"tournament_id":"<tournament-id>"}' --json

comvenio action call cai.tournament.25.preview \
  --input '{"tournament_id":"<tournament-id>","output_format":"html"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

### Noch nicht als Action verfügbar / Abgrenzung

Öffentliche Anmeldung und Zuschauer-Einsicht gehören zur Web-Oberfläche, nicht zu diesem
Actions-Bereich.

## Beispiele

Turnierserie anlegen und Ausführung erzeugen:

```bash
comvenio action call cai.tournament.03.series_create \
  --input '{"series":{"title":"Vereins-Dartmeisterschaft","description":"Jährliches Vereinsturnier","sport_key":"darts","format_family":"group_knockout","template_key":"darts_group_knockout","participation_mode":"internal","eligible_scope":"club","eligible_department_ids":[],"rules_config":{},"default_phase_pipeline":[],"is_public":true}}' --json

comvenio action call cai.tournament.06.execution_create \
  --input '{"series_id":"<series-id>","execution":{"title":"Vereins-Dartmeisterschaft 2026","tournament_mode":"group_knockout","start_date":"2026-09-05T10:00:00+02:00","end_date":"2026-09-05T20:00:00+02:00","registration_deadline":"2026-08-31T23:59:59+02:00","min_teams":4,"max_teams":32,"team_size":1}}' --json
```

Teilnehmer anmelden und zurückziehen:

```bash
comvenio action call cai.tournament.14.mannschaft \
  --input '{"tournament_id":"<tournament-id>","name":"SV Motzing AH","participant_kind":"team","registration_status":"confirmed","seed":1}' --json

comvenio action call cai.tournament.16.participant_withdraw \
  --input '{"tournament_id":"<tournament-id>","participant_id":"<participant-id>","mode":"walkover"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

Auslosen und bestätigen:

```bash
comvenio action call cai.tournament.26.draw \
  --input '{"tournament_id":"<tournament-id>","draw_plan":{"strategy":"manual","fixed_assignments":[{"participant_id":"<id-1>","group_key":"A"},{"participant_id":"<id-2>","group_key":"B"}],"knockout_config":{"qualified_per_group":2,"third_place_match":true,"play_all_placements":false,"placement_mode":"direct"}}}' --json
comvenio action call cai.tournament.27.draw_confirm --input '{"tournament_id":"<tournament-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

Spielplan erzeugen (Probelauf, dann verbindlich):

```bash
comvenio action call cai.tournament.28.schedule_generate \
  --input '{"tournament_id":"<tournament-id>","match_minutes":15,"break_minutes":3,"field_count":2,"first_kickoff":"2026-09-05T10:00:00+02:00","dry_run":true}' --json
comvenio action call cai.tournament.28.schedule_generate \
  --input '{"tournament_id":"<tournament-id>","match_minutes":15,"break_minutes":3,"field_count":2,"first_kickoff":"2026-09-05T10:00:00+02:00","dry_run":false}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

Ergebnisse erfassen:

```bash
comvenio action call cai.tournament.31.match_result \
  --input '{"match_id":"<match-id>","result_type":"played","score_home":3,"score_away":1}' --json
comvenio action call cai.tournament.31.match_result \
  --input '{"match_id":"<match-id>","result_type":"walkover","winner_side_id":"home"}' --json
```

Deadline festlegen und Tabelle abrufen:

```bash
comvenio action call cai.tournament.32.deadline \
  --input '{"operation":"set_deadline","tournament_id":"<tournament-id>","phase":"group","deadline_at":"2026-09-05T18:00:00+02:00"}' --json
comvenio action call cai.tournament.24.standings --input '{"tournament_id":"<tournament-id>"}' --json
```

## Begriffe und Zusammenhänge

- **Turnierserie** — der wiederkehrende Rahmen eines Turniers: Titel, Sportart, Format-Familie,
  Vorlage, Teilnahmeart, berechtigter Bereich und Regeln. Eine Serie wird nicht gespielt.
- **Ausführung** (Turnier) — eine konkrete Austragung aus einer Serie, mit Turniermodus, Zeitraum,
  Anmeldeschluss und Teilnehmerzahl. Teilnehmer, Auslosung, Spiele und Tabelle gehören immer zu
  einer Ausführung.
- **Teilnehmer** — wer in einem Spiel antritt: eine Mannschaft, eine Einzelperson oder ein
  Doppel/Paar, nicht zwingend ein festes Comvenio-Team.
- **Auslosung** — teilt die Teilnehmer Gruppen oder Paarungen zu. Sie entsteht zuerst als
  Auslosungs-Sitzung; erst die Bestätigung legt die Spiele an.
- **Spielplan** — die Spiele einer Ausführung mit Zeit, Ort und Feld/Bahn; automatisch erzeugt
  oder Spiel für Spiel gesetzt.
- **Tabelle** — der aktuelle Stand, berechnet aus den erfassten Ergebnissen.
- **Ergebnis-Deadline** — der Zeitpunkt, bis zu dem die Ergebnisse einer Phase erfasst sein
  sollen, und die Richtlinie danach: manuell oder automatische Nichtwertung.
- **Sonderwertung** — ein Ergebnis ohne reguläres Spiel: kampflos, Nichtantreten, Aufgabe oder
  beiderseitige Nichtwertung; höchstens eine je Spiel.

Zusammenhang: Turnierserie → Ausführung → Teilnehmer → Auslosung → Spielplan → Ergebnisse →
Tabelle. Eine Ausführung kann mit einem Termin aus „Veranstaltungen“ verknüpft werden, ist aber
selbst keine Veranstaltung.

## Häufige Fragen

**Was unterscheidet eine Serie von einer Ausführung?**
Die Serie ist der Rahmen, der jedes Jahr gleich bleibt, etwa die „Vereins-Dartmeisterschaft“. Die
Ausführung ist die konkrete Austragung, etwa „Vereins-Dartmeisterschaft 2026“. Gespielt, gelost und
gewertet wird nur in der Ausführung.

**Kann ich ein Turnier ohne Serie anlegen?**
Nein. Ein Turnier entsteht immer als Ausführung einer Serie; einen zweiten, serienlosen Weg gibt es
bewusst nicht. Für ein einmaliges Turnier legst du eine Serie an und daraus eine Ausführung.

**Was passiert mit den Spielen, wenn ich neu auslose?**
`redraw` setzt zurück, löscht alle bisherigen Spiele und bestätigt eine neue Auslosung in einem
Schritt. Eine gewöhnliche Bestätigung (`draw_confirm`) ergänzt dagegen nur. Zurückgezogene
Teilnehmer werden in keinem Fall erneut gezogen.

**Was ist der Unterschied zwischen `cancel` und `walkover` beim Rückzug?**
`cancel` nimmt den Teilnehmer annullierend heraus, gedacht vor einer Neuauslosung. `walkover`
wertet seine Spiele zugunsten des Gegners. Ohne Angabe entscheidet der Turnierzustand.

**Ist ein Turnier eine Veranstaltung?**
Nein. Es kann mit einem Termin verknüpft werden, damit es im Kalender erscheint, wird aber
ausschließlich über die `tournament`-Actions verwaltet.

## So geht's in der Web-App

<!-- gen:docs web-app -->

Web-App-Führung folgt, sobald UI-Spezifikationen mit Code-Ankern vorliegen.

<!-- /gen:docs web-app -->

## Befehle und Actions

### Ein wiederkehrendes Turnier planen

1. Mit `cai.turnier.02.series` und `create` legst du die Serie an. Wähle Sportart, Kurzname (`slug`), Gestaltung (`appearance`) und Sichtbarkeit (`visibility`). Nur die Leitung darf die Serie ändern.
2. `cai.turnier.11.tracks` verwaltet die Turniere einer Serie. `list` zeigt sie mit `series_id`, `list_club` durchsucht alle Serien. Mit `suggest_until` im Format `2028-01-31` begrenzt du die Vorschläge. `create` braucht `series_id` und `title`. Für einen Rhythmus gib `every_years` von 1 bis 10 und `month` von 1 bis 12 zusammen an. `update` nimmt `track_id`, `version` und `changes`. Mit `every_years` auf `null` enden die Vorschläge. `delete` braucht eine Bestätigung und geht nur ohne Ausgaben und Nachträge.
3. `cai.turnier.03.tournament` mit `create` legt eine Ausgabe an. Verbinde sie über `series_id` und entweder `track_id` oder ein neues `track` mit Titel und Rhythmus. `update` mit `changes.track_id` ordnet bestehende Ausgaben zu oder löst die Zuordnung mit `null`. Pro Turnier kann nur eine Ausgabe im Entwurf oder zur Anmeldung offen sein.
4. Übernimm mit `copy_from` die Regeln der letzten Ausgabe oder wähle eine Vorlage aus `cai.turnier.01.presets`. `schema` beschreibt die Einstellungen, `sports_meta` die Sportarten. Gib bei Bedarf `places` und `registration` direkt mit. Bei einer Wiederholung derselben Anfrage verwendest du denselben `request_key`. Eine Kopie enthält keine Anmeldungen, Spielstände, Namensfreigaben oder Buchungen.

Beispiel für die Eingabe bei `cai.turnier.11.tracks`

```json
{"operation":"create","series_id":"<Serie>","title":"Winterwatten","every_years":1,"month":1}
```

### Ein Jahr nachtragen

Nur die Turnierleitung sieht und verwaltet Nachträge mit `cai.turnier.02.series`. `history_list` zeigt die Jahre der `series_id`. `history_add` braucht `series_id`, `year` ab 1900 bis zum Vorjahr und `title`. `track_id` ist optional. Bei `champion_label` oder `story` bestätigst du mit `informed` auf `true`, dass die genannten Personen informiert sind oder nur Mannschaften oder Vereine vorkommen. Nenne bei Jugendturnieren nur Mannschaft oder Verein.

Mit `history_update` sendest du `history_id`, `version` und `changes`. Setze einen Text auf `null`, um ihn zu entfernen. `history_delete` löscht den Nachtrag nach Bestätigung endgültig. Nachträge bleiben aus Chronik und Ranglisten ausgeschlossen. Für die Texte gilt die Frist der Sieger ab Jahresende, bei unbegrenzter Frist zehn Jahre.

### Spielflächen und Start

- `cai.turnier.12.places` mit `list` zeigt den Spielenden und der Leitung die Flächen einer Ausgabe. Die Leitung fügt mit `create` bis zu 60 Flächen unter `places` hinzu. Jede braucht einen Namen ohne Personenangaben. Für Kleinfelder gibt es `parent_id`, beim Anlegen der Ausgabe `parent_name`.
- `from_layout` übernimmt die Anlage mit `layout_id` und `layout_version`. Mit `item_ids` wählst du einzelne Flächen. `unlink_layout` entfernt die Verknüpfung. **Dabei entsteht keine Buchung.** Änderungen an der Anlage musst du gesondert übernehmen.
- `update` braucht `place_id`, `version` und `changes`. `reorder` ordnet alle `place_ids` der Ausgabe neu. `delete` entfernt eine ungenutzte Fläche nach Bestätigung.
- Mit Ergebnisrechten kannst du per `block` und `unblock` eine Fläche nur im Turnier sperren oder freigeben. `move` braucht `tournament_id`, `to_place_id` und genau eine Quelle. Wähle `game_id` für Watten, `match_id` für Tennis oder Fußball oder `from_place_id` für die offenen Spiele einer Fläche.
- Die Leitung prüft mit `cai.turnier.05.control` und `readiness`, was zum Start fehlt. Verbinde Einzelne zuerst mit `pair` in der Anmeldung. Für die erste Wattenrunde liefert `draw_preview` einen `seed` und einen `draw_fingerprint`. Gib beide bei `start` als `seed` und `expect_fingerprint` mit. Zum Löschen einer laufenden Ausgabe braucht `delete` zusätzlich `confirm` auf `true`.

### Spielzettel und sichere Wiederholung

`cai.turnier.10.scoresheet` mit `entry` und `cai.turnier.12.play` mit `sheet_entry` nehmen je Buchung eine feste `client_entry_id`, die bisherige Eintragszahl `after_seq` und die Schreibgeneration `writer_gen` an. Für die Rücknahme des letzten Eintrags wähle `kind` gleich `correction` und dessen `undoes_seq`. Bei `claim` mit `takeover` auf `true` wechselt das Schreibrecht. Lies danach den Zettel neu.

Für `set`, `confirm` und den Widerspruch der Gegenseite (`dispute`) gelten `client_op_id` und `expect_version` aus `result_version`. Das gilt auch für `match_set`, `match_confirm` und `match_dispute` sowie für die Leitung über `cai.turnier.08.result` und `cai.turnier.15.matches`. Am Tisch heißen die Vorgänge `table_set`, `table_confirm`, `table_dispute`, `table_claim` und `table_release`. Gib zu `tournament_id` und `table_no` bei jeder Versions- oder Wiederholungsprüfung die `game_id` mit. Verwende dieselbe Kennung nur für eine unveränderte Wiederholung.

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
- `cai.tournament.23.redraw` — redraw (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.24.standings` — show (lesen) · Scopes: `event.read`
- `cai.tournament.25.preview` — export (ändern mit Bestätigung) · Scopes: `event.read`, `files.export`
- `cai.tournament.26.draw` — create (ändern) · Scopes: `event.write`
- `cai.tournament.27.draw_confirm` — confirm (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.28.schedule_generate` — generate (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.29.match_schedule` — set (ändern) · Scopes: `event.write`
- `cai.tournament.30.match_delete` — delete (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.31.match_result` — set (ändern) · Scopes: `event.write`
- `cai.tournament.32.deadline` — show, set_deadline, set_policy (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.01.presets` — list (lesen) · Scopes: `event.read`
- `cai.turnier.02.series` — history_list, history_add, history_update, history_delete, list, show, create, update (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.03.tournament` — list, show, create, update, delete, anonymize (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.04.entries` — add, update, withdraw, reinstate (ändern, ändern mit Bestätigung) · Scopes: `event.write`
- `cai.turnier.05.control` — readiness, draw_preview, open, draft, start, next_round, finish, cancel, reset (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.06.pairings` — set (ändern) · Scopes: `event.write`
- `cai.turnier.07.games` — list (lesen) · Scopes: `event.read`
- `cai.turnier.08.result` — set, confirm, table_set, table_confirm, claim, release, table_claim, table_release (ändern) · Scopes: `event.write`
- `cai.turnier.09.evaluate` — standings, summary (lesen) · Scopes: `event.read`
- `cai.turnier.10.scoresheet` — create, show, entry, list (ändern, lesen) · Scopes: `event.write`, `event.read`
- `cai.turnier.11.registration` — status, configure, list, pair, remove_solo, register, mine, invite, accept, withdraw, hide_name, invitations_create, invitations_list, invitation_revoke (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.11.tracks` — list, list_club, create, update, delete (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.12.places` — list, create, from_layout, unlink_layout, update, reorder, block, unblock, delete, move (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.12.play` — table_set, table_confirm, table_dispute, table_claim, table_release, tournament, games, standings, claim, release, set, confirm, dispute, sheet_create, sheet_entry, sheet_list, matches, bracket, groups, match_set, match_confirm, match_dispute (ändern mit Bestätigung, lesen, ändern) · Scopes: `event.write`, `event.read`
- `cai.turnier.13.competitions` — list, create, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.14.tennis_draw` — seeds_list, seeds_set, byes_set, groups_set, bracket (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.15.matches` — list, groups, set, confirm, patch (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.16.view` — rankings, chronicle, head_to_head, club_tournaments, rankings_objection, tournament, games, match, ticker, series, resolve, player_card, react, tip (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
<!-- /gen:docs -->

## Fehler

- `PERMISSION_DENIED` — die Anmeldung trägt nicht die nötigen Schreibrechte, um Turnier, Teilnehmer,
  Auslosung, Spielplan oder Ergebnisse zu bearbeiten. Siehe `comvenio help fehler PERMISSION_DENIED`.
- `VALIDATION_FAILED` — ein Feld fehlt oder passt nicht, etwa eine unvollständige Serie, eine
  Ergebnisangabe ohne den nötigen Sieger, oder mehr als eine Sonderwertung in einem Aufruf. Siehe
  `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND` — die angegebene Serien-, Turnier-, Teilnehmer- oder Spiel-ID gehört zu keinem
  sichtbaren Eintrag. Siehe `comvenio help fehler NOT_FOUND`.
- `CONFLICT` — eine Action widerspricht dem aktuellen Turnierzustand, etwa ein Ergebnis für ein
  bereits abgeschlossenes Spiel oder eine Auslosung ohne vorherigen Reset bei bestehendem Spielplan.
  Siehe `comvenio help fehler CONFLICT`.
- `SCOPE_REQUIRED` — die Anmeldung wurde ohne den für eine Turnier-Schreibaction nötigen Scope
  erteilt. Siehe `comvenio help fehler SCOPE_REQUIRED`.
- `OUTCOME_UNKNOWN` — eine kritische Action (Status setzen, Starten, Zurücksetzen, Löschen, Auslosung
  bestätigen, Spielplan verbindlich erzeugen) wurde nach `action confirm` nicht eindeutig bestätigt;
  vor einer Wiederholung erst mit einem Lesebefehl den Stand prüfen. Siehe
  `comvenio help fehler OUTCOME_UNKNOWN`.
- `USAGE_ERROR` — ein Befehl, den es im CLI nicht mehr gibt; mit `comvenio action list` die
  passende Action suchen. Siehe `comvenio help fehler USAGE_ERROR`.
