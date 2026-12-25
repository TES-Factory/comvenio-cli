---
id: turniere
kategorie: thema
domaenen: [tournament]
stichwoerter: [turniere, auslosung, spielplan, ergebnisse, tabelle, wettkampf, serie, linie, rhythmus, nachtrag, spielflächen, tische]
---

# Turniere

## Wozu

Die Actions der Domäne `tournament` verwalten Turniere über Turnierserien und ihre konkreten
Ausführungen: Teilnehmer anmelden, auslosen, Spielplan erzeugen, Ergebnisse erfassen und die Tabelle
einsehen. Ein Spiel paart Teilnehmer — Team, Einzelperson oder Doppel/Paar —, nicht zwingend ein festes
Comvenio-Team.

Für Watten, Tennis und Fußball erklärt die [Turnieransicht](turnier-ansicht.md), wie die Leitung Ergebnisse verdeckt, Plätze schrittweise aufdeckt und alle Ergebnisse freigibt.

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

### Ausgabe bearbeiten und Serie verwalten

Für [Watten](watten-turnier.md), [Tennis](tennis-turnier.md) und Fußball verwende die Aktionen
`cai.turnier`. Prüfe in `cai.turnier.01.presets`, ob bei `capabilities.tournament_management` sowohl
`supported` als auch `enabled` gelten. Die Leitung liest mit `cai.turnier.03.tournament` und `show`
die aktuelle `version`, die Anmeldeeinstellungen und `editable_fields`. Für Änderungen die Version als
`expected_version` übernehmen. Beispiel für einen gemeinsamen Auftrag mit kostenloser Teilnahme und neuem Termin

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<Turnier>","expected_version":12,"changes":{"starts_at":"2027-03-20T14:00:00+01:00","settings":{"entry_fee":0},"registration":{"closes_at":"2027-03-18T18:00:00+01:00","partner_mode":"organizer"}}}' --json
```

Prüfe Berliner Ortszeit, Gebühr und Reichweite. Erst `comvenio action confirm` mit den Angaben
der Vorschau speichert alle Änderungen gemeinsam. Informiere Angemeldete selbst. Bei einem Konflikt neu lesen und entscheiden.
Auch `title`, `venue` und `visibility` sind je nach Phase möglich. Weglassen erhält den Wert.
`null` leert Termin, Ort, Gebühr oder Meldeschluss. Der Schluss muss vor dem Beginn liegen.
Die Gebühr gilt je bestätigtem Hauptstart auch für bestehende Anmeldungen. Ganze Euro von 0 bis 100000 sind möglich.
Es wird kein Geld eingezogen. Bei Änderung der Hauptgebühr über `cai.turnier.13.competitions` und `update`
auch `tournament_id`, `competition_id` und die Ausgabeversion angeben.
Reine Anmeldeänderungen erfolgen separat über `cai.turnier.11.registration` und `configure`.

Mit `cai.turnier.02.series` und `list` wählst du über `state` aktive (`active`), archivierte (`archived`)
oder alle Serien (`all`). Lies vor jeder Änderung `show` mit `series_id`. Unter `lifecycle` siehst du die
Anzahlen und erlaubten Schritte. Nutze jeweils `series_id` und die **Serienversion** als `expected_version`.

- `delete` löscht nur eine leere Serie ohne Ausgaben, Linien oder Nachträge. Alte Links verfallen endgültig.
- `archive` archiviert eine nicht leere Serie ohne aktive Ausgabe. Auch Entwürfe zählen als aktiv. Direktlinks behalten ihre bisherige Sichtbarkeit.
- `restore` erlaubt wieder neue Ausgaben. Freigaben bleiben unverändert.

Prüfe jeden Schritt in der Vorschau. Die ältere Serienverwaltung im folgenden Abschnitt verwendet andere Kennungen.

### Wiederkehrendes Turnier mit Serie und Linie

Eine **Serie** fasst Turniere zusammen. Eine **Linie** ist darin ein Turnier mit eigenem Rhythmus, etwa das
Winterwatten jedes Jahr im Januar und das Sommerwatten alle vier Jahre im August. Eine **Ausgabe** ist das
einzelne Turnier eines Jahres. Anlegen und ändern darf, wer Turniere verwalten darf.

1. Serie anlegen mit `cai.turnier.02.series` und `create`: `title` und `sport` (`watten`, `tennis` oder `football`),
   wahlweise Kurzname (`slug`), Gestaltung (`appearance`) und Sichtbarkeit (`visibility`).
2. Linie anlegen mit `cai.turnier.11.tracks` und `create`. Der Rhythmus besteht aus `every_years` (1 bis 10) und
   `month` (1 bis 12) und steht immer zusammen. Ohne beides macht Comvenio keine Terminvorschläge.
3. Mit `list` (eine Serie) oder `list_club` (alle Serien des Vereins) lesen, was ansteht. `suggestion` nennt Datum und
   Uhrzeit des nächsten Turniers und mit `copy_from` die letzte Ausgabe als Vorlage. `suggest_until` zeigt nur Linien mit
   einem Vorschlag bis zu diesem Tag.
4. Ausgabe anlegen mit `cai.turnier.03.tournament` und `create`: `series_id` und dazu `track_id`, oder unter `track` eine
   neue Linie. `copy_from` übernimmt die Regeln eines früheren Turniers, aber keine Anmeldungen, Ergebnisse, Buchungen oder
   Namensfreigaben. Auch die Sichtbarkeit wird übernommen: Aus einem öffentlichen Turnier entsteht sofort ein öffentliches;
   die Antwort sagt in `visibility_note`, wer es sieht. Sonst wählst du ein `preset`. `places` und `registration` gibst du bei Bedarf gleich mit.
5. Ein bestehendes Turnier ordnest du mit `update` und `changes.track_id` einer Linie seiner Serie zu; `null` löst es wieder.

Je Linie gibt es höchstens eine Ausgabe, die noch nicht begonnen hat. Eine Linie lässt sich nur löschen, wenn keine Ausgabe
und kein Nachtrag mehr dazugehört.

```bash
comvenio action call cai.turnier.02.series --input '{"operation":"create","title":"Watten in Musterort","sport":"watten"}' --json
comvenio action call cai.turnier.11.tracks \
  --input '{"operation":"create","series_id":"<Serie>","title":"Winterwatten","every_years":1,"month":1}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
comvenio action call cai.turnier.11.tracks --input '{"operation":"list_club","suggest_until":"2028-01-31"}' --json
comvenio action call cai.turnier.03.tournament \
  --input '{"operation":"create","title":"Winterwatten 2028","series_id":"<Serie>","track_id":"<Linie>","copy_from":"<letzte Ausgabe>","request_key":"<neue UUID>"}' --json
```

### Frühere Jahre nachtragen

Jahre von vor der Zeit mit Comvenio hält die Leitung als **Nachtrag** an der Serie fest. Nur die Leitung sieht ihn. In
Chronik und Ranglisten zählt er nicht.

- `cai.turnier.02.series` mit `history_list` zeigt die Nachträge einer Serie, `history_add` legt einen an: `year` von
  1900 bis zum Vorjahr, `title`, wahlweise `track_id`, die Sieger (`champion_label`) und eine kurze Erinnerung (`story`).
- Mit Siegern oder Erinnerung gehört `informed: true` dazu. Damit bestätigst du, dass die genannten Personen Bescheid wissen.
- Comvenio löscht Sieger und Erinnerung, sobald die Namensfrist der Serie für Sieger abgelaufen ist. Ohne Frist geschieht das
  nach zehn Jahren. Bei einem Jahr, das schon länger zurückliegt, bleiben also nur Titel und Jahr.
- `history_update` ändert mit `history_id`, `version` und `changes`; `null` leert einen Text. `history_delete` löscht endgültig.

```bash
comvenio action call cai.turnier.02.series \
  --input '{"operation":"history_add","series_id":"<Serie>","track_id":"<Linie>","year":2025,"title":"Winterwatten 2025","champion_label":"Team Birkenhof","informed":true}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

### Spielflächen einrichten und Spiele verlegen

Spielflächen sind die Tische, Plätze oder Felder eines Turniers. Es darf höchstens 60 haben. `cai.turnier.12.places`
mit `list` zeigt sie auch den Spielenden.

- **Anlegen:** `create` mit Namen unter `places`. Nenne darin keine Personen. Beim Fußball lässt sich ein Feld in
  Kleinfelder teilen: `parent_id` nennt das große Feld, beim Anlegen eines Turniers `parent_name`.
- **Aus einem Anlagenplan:** `from_layout` mit `layout_id` und `layout_version`, mit `item_ids` nur einzelne Flächen. Es entsteht
  keine Buchung, und spätere Änderungen am Plan kommen nicht von selbst an. `unlink_layout` löst die Verbindung; die
  Spielflächen bleiben. Pläne verwaltest du unter [Gebäude, Objekte und Buchungen](buchungen-objekte.md).
- **Ändern:** `update` mit `place_id`, `version` und `changes`, `reorder` mit allen `place_ids` in der neuen Reihenfolge,
  `delete` für eine Fläche ohne Spiele.
- **Am Turniertag** sperrt `block` eine Fläche nur für dieses Turnier, wahlweise mit `reason`; `unblock` gibt sie frei. `move`
  verlegt auf `to_place_id` entweder ein Spiel (`game_id` beim Watten, `match_id` bei Tennis und Fußball) oder mit
  `from_place_id` alle offenen Spiele einer Fläche. Dafür genügen die Rechte, Turniere anzusehen und Ergebnisse zu verwalten.
  Bei verdeckten Ergebnissen siehst du damit nur eigene Spiele; verlege dann mit `from_place_id`.

Dass eine Fläche gesperrt ist, sehen alle Spielenden; den Grund liest nur die Leitung.

```bash
comvenio action call cai.turnier.12.places \
  --input '{"operation":"create","tournament_id":"<Turnier>","places":[{"name":"Tisch 1"},{"name":"Tisch 2"}]}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
comvenio action call cai.turnier.12.places \
  --input '{"operation":"move","tournament_id":"<Turnier>","from_place_id":"<Tisch 2>","to_place_id":"<Tisch 1>"}' --json
```

### Mit mehreren Geräten eintragen

Am Turniertag tragen oft mehrere Geräte ein, und eine Antwort geht auch einmal verloren. Drei Angaben sichern das ab.
Alle sind wahlfrei.

| Angabe | Wozu |
|---|---|
| `client_op_id` | Eine neue UUID je Eingabe. Kommt keine Antwort (`OUTCOME_UNKNOWN`), sende dieselbe Eingabe mit derselben `client_op_id` und einem neuen Idempotenzschlüssel noch einmal: Sie zählt nur einmal, und die Antwort sagt `replayed: true`. |
| `expect_version` | Die `result_version`, die du gelesen hast. Hat inzwischen jemand anderes eingetragen, wird nichts überschrieben. |
| `writer_gen` | Der Stand des Schreibrechts am Tisch beim Watten. Hat ein anderes Gerät übernommen, wird die Eingabe abgelehnt. |

Sie gelten beim Eintragen, Bestätigen und Widersprechen in `cai.turnier.08.result`, `cai.turnier.12.play` und
`cai.turnier.15.matches`; `writer_gen` nur bei den Tischen im Watten. Wer einen Tisch über seine Nummer nennt (`table_…`), sendet
dazu auch `game_id`, damit die Eingabe nicht im falschen Durchgang landet.

Mit dem alten Idempotenzschlüssel kommt eine Wiederholung bis zu 24 Stunden lang nicht an. Ohne `--idempotency-key` nimmt
`action call` von selbst jedes Mal einen neuen.

Auf dem Punktezettel (`cai.turnier.10.scoresheet` mit `entry`, für Spielende `cai.turnier.12.play` mit `sheet_entry`) heißt
die Kennung `client_entry_id`. Auch hier gilt nach `OUTCOME_UNKNOWN`: neuer Idempotenzschlüssel, gleiche `client_entry_id`. `writer_gen` gilt auch dort, und `after_seq` nennt die Nummer des letzten Eintrags, den du kennst. Den letzten Eintrag nimmst
du mit `kind: correction` und seiner Nummer als `undoes_seq` zurück, ohne `points`.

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
3. Für eine vollständig neue Auslosung: `redraw` — kritisch, löscht zuerst alle bisherigen Spiele,
   setzt dann zurück, legt eine neue Auslosungs-Sitzung an und bestätigt sie in einem Schritt.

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

**Platzbuchungen beim Löschen** (`cai.tournament.11.delete`, `.21.matches_clear`, `.30.match_delete`):
Vom Turnier angelegte Buchungen, die noch nicht begonnen haben, werden samt Zusatzbuchungen storniert,
übrige bleiben im Kalender. Mit `"booking":"keep"` bleiben alle; ohne Angabe gilt `cancel`. Lässt sich eine
Buchung nicht stornieren (etwa weil dir das Recht fehlt), wird nichts gelöscht, und die Meldung nennt, wie
viele schon storniert sind. Ein beendetes oder archiviertes Turnier behält seinen Spielplan. Spiel- und
Turnierlöschung mit vielen Buchungen können bis zu zwei Minuten dauern.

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

### Vereine und Mannschaften einladen und melden

Nur DEV. Ein Verein lädt andere Vereine zu seinem Turnier ein oder schreibt es öffentlich aus; sie melden
Mannschaften mit Kader, und die Turnierleitung prüft. Der Gastgeber arbeitet mit `cai.turnier.17.clubs`,
der Gastverein mit `cai.turnier.18.guest`. Für welchen Verein du handelst, bestimmt immer deine Anmeldung.

Jede Änderung zeigt zuerst eine Vorschau: an welchen Verein etwas geht und was öffentlich wird. Erst
`comvenio action confirm` führt sie aus. Hat sich inzwischen etwas geändert, gilt die Vorschau nicht mehr.

**Als Gastgeber**

1. Das Turnier vorbereiten mit `cai.turnier.03.tournament`: anlegen (`create`), dann mit `update` die
   Altersklasse `age_key` eintragen und in einem zweiten Auftrag mit `expected_version` Ort, Beginn, Sichtbarkeit und
   Meldeschluss. Die Zahl der Plätze setzt `cai.turnier.11.registration` mit `configure` und `max_entries`.
2. Einstellungen lesen (`settings_get`) und ändern (`settings_set` mit `expected_version`). `access` bestimmt
   den Zugang: `off`, `invited` (nur eingeladene Vereine), `open` (öffentliche Ausschreibung) oder `both`.
3. Vor einer Ausschreibung mit `call_preview` ansehen, was alle im Internet lesen. Beginn, Meldeschluss und
   Altersklasse müssen am Turnier stehen; fehlt etwas, nennt es die Ablehnung. Andere Einstellungen änderst du auch,
   während eine Ausschreibung ruht. Fehlen Anschrift oder E-Mail-Adresse
   des eigenen Vereins, trägst du sie mit `cai.club.02.update` ein.
4. Vereine suchen (`search`) und einladen (`invite`). Gehört das Turnier zu einer Linie, zeigt `previous`, welche Vereine beim
   letzten Mal eingeladen waren und welche davon es schon wieder sind. Einem Verein ohne Comvenio schickst du eine E-Mail: mit
   `name`, `email` und `address_source`, also woher die Adresse stammt. In 72 Stunden gehen höchstens zwei Einladungen
   oder Erinnerungen an denselben Verein. Steht im Ergebnis `too_early`, nennt `can_remind_at`, ab wann es wieder geht.
5. Stand lesen (`overview`): Vereine, Mannschaften, freie Plätze und unter `todo`, was offen ist. Eine Einladung
   berichtigen (`correct`), daran erinnern (`remind`) oder den Verein ausladen (`revoke`). `last_message_at` nennt,
   wann ein Verein zuletzt eingeladen oder erinnert wurde.
6. Eine Mannschaft ansehen (`team`), bestätigen (`confirm`), auf die Warteliste setzen (`waitlist`), ablehnen
   (`reject` mit `message`) oder zurückziehen (`withdraw`). Eine Nachricht bekommt der Verein nur zu Mannschaften, die
   er selbst gemeldet hat.
7. Eine Mannschaft selbst eintragen (`add_team`): eine eigene mit `team_season_id` oder die eines anderen
   Vereins mit `club` und `team_name`.
8. Das Turnier absagen (`cai.turnier.05.control` mit `cancel`), löschen oder Beginn und Ort ändern
   (`cai.turnier.03.tournament` mit `delete` oder `update`). Je nach Stand bekommen eingeladene und gemeldete Vereine
   eine Nachricht. Die Vorschau nennt alle, die weder abgesagt haben noch ausgeladen sind.

```bash
comvenio action call cai.turnier.03.tournament \
  --input '{"operation":"update","tournament_id":"<Turnier>","changes":{"age_key":"U11"}}' --json
comvenio action call cai.turnier.17.clubs --input '{"operation":"settings_get","tournament_id":"<Turnier>"}' --json
comvenio action call cai.turnier.17.clubs \
  --input '{"operation":"settings_set","tournament_id":"<Turnier>","expected_version":1,"access":"invited","teams_per_club":2,"roster_min":7,"roster_max":18}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json

comvenio action call cai.turnier.17.clubs --input '{"operation":"search","tournament_id":"<Turnier>","q":"Musterort"}' --json
comvenio action call cai.turnier.17.clubs \
  --input '{"operation":"invite","tournament_id":"<Turnier>","request_id":"<neue UUID>","clubs":[{"club_id":"<Verein>"},{"name":"SV Musterort","email":"info@example.org","address_source":"club_website"}],"message":"Wir freuen uns auf euch."}' --json
```

**Altersklasse des Turniers**

- `age_key` ist `ADULT` für Erwachsene, `U5` bis `U23` für die Jugend oder `O30` bis `O80` für Ältere. Beim Anlegen
  geht das noch nicht, nur mit `update` und ohne `expected_version`.
- Hat das Turnier noch keine Altersklasse, verlangt eine für Erwachsene zusätzlich `confirm_adults: true`. Damit
  bestätigst du, dass nur Erwachsene teilnehmen.
- Bei der Jugend stehen weder Namen von Personen noch Kader öffentlich. Aus einem Jugendturnier wird nach dem Start
  keines für Erwachsene mehr.
- Passt eine gemeldete Mannschaft nicht zur neuen Altersklasse, wird die Änderung abgelehnt. Sonst gilt sie sofort,
  auch in einer laufenden Ausschreibung.
- `"age_key":null` entfernt die Altersklasse. Ob das Turnier für Jugend oder Erwachsene ist, bleibt dabei stehen.

**Als Gastverein**

1. Eigene Einladungen (`invitations`) oder öffentliche Ausschreibungen (`calls`) lesen, auf Wunsch nach Sportart
   und mit `postal_code` und `radius_km` im Umkreis. Steht eine Entfernung dabei, nennt
   `distance_source` die Quelle.
2. Ein Turnier (`show` mit `tournament_id`) oder die eigene Meldung (`show` mit `team_id`) ansehen.
3. Zusagen oder absagen (`respond`).
4. Mit `teams` und `sport` lesen, welche Mannschaften du melden darfst, mit `teams` und `team_season_id` deren Kader.
   Melden dürfen das Trainerteam der laufenden Saison und wer Mannschaften verwalten darf.
5. Melden (`report`), den Kader ersetzen (`roster`) oder die Mannschaft zurückziehen (`withdraw`).

```bash
comvenio action call cai.turnier.18.guest --input '{"operation":"calls","sport":"football","postal_code":"12345","radius_km":50}' --json
comvenio action call cai.turnier.18.guest --input '{"operation":"teams","sport":"football"}' --json
comvenio action call cai.turnier.18.guest \
  --input '{"operation":"report","tournament_id":"<Turnier>","team_season_id":"<Saison der Mannschaft>","request_id":"<neue UUID>","notice":1,"roster":[{"roster_id":"<Kadereintrag>","captain":true}]}' --json
```

Entfernungen: [GeoNames](https://www.geonames.org), CC BY 4.0. Das gilt für `calls` und für `search` beim Gastgeber.

**Kader und Datenschutz**

- Wer Namen weitergibt, sendet `notice: 1` mit. Die Vorschau zeigt den Hinweis dazu: Die Turnierleitung bekommt
  die Namen, und 30 Tage nach dem Turnier werden sie gelöscht. Informiere die Beteiligten selbst.
- Öffentlich steht ein Kader nur, wenn beide Seiten es erlauben: der Gastgeber mit `roster_public`, der Gastverein mit
  `roster_public_ok` (bei selbst eingetragenen Mannschaften die Leitung). Bei Mannschaften unter U20 oder ohne
  Altersklasse steht er nie öffentlich. Einen öffentlichen Kader liest jede angemeldete Person mit `cai.turnier.18.guest` und
  `public_roster`; die `team_id` steht als `club_team_id` in der [Turnieransicht](turnier-ansicht.md).
- Ist ein Kader freigegeben, werden Namen und Nummern mit der Bestätigung der Mannschaft öffentlich; die Vorschau sagt
  das. Ersetzt du den Kader ohne `roster_public_ok`, bleibt die Freigabe bestehen und gilt auch für neue Personen.
  Trägt der Gastgeber beim Kader eines Gastvereins jemanden nach, bleibt diese Person verborgen.
- Eine einzelne Person verbirgst du beim Eintragen mit `hide` im Kader oder später mit der Operation `hide`. `person`
  ist die Stelle im Kader aus `team` oder `show`, beginnend bei 0.
- E-Mail-Adressen und persönliche Links der Einladungen gibt das CLI nicht aus. Wer eine E-Mail bekommen hat,
  antwortet über deren Link.

`request_id` ist deine Kennung für den Auftrag. Weißt du nach einer Unterbrechung nicht, ob er ankam, lies zuerst
den Stand mit `overview` oder `show`. Mit derselben Kennung wiederholt, wird er nicht doppelt ausgeführt.

### Noch nicht als Action verfügbar / Abgrenzung

Öffentliche Anmeldung und Zuschauer-Einsicht gehören zur Web-Oberfläche, nicht zu diesem
Actions-Bereich.

Ein Verein ohne Comvenio antwortet auf eine Einladung im Browser, über den Link aus seiner E-Mail. Dafür gibt es keine
Action. Ein Verein mit Comvenio verwendet `cai.turnier.18.guest`.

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
Das gilt für die Actions `cai.tournament`. Mit `cai.turnier.03.tournament` ist die Serie wahlfrei.

**Was passiert mit den Spielen, wenn ich neu auslose?**
`redraw` löscht zuerst alle bisherigen Spiele, setzt dann zurück und bestätigt eine neue Auslosung in
einem Schritt. Eine gewöhnliche Bestätigung (`draw_confirm`) ergänzt dagegen nur. Zurückgezogene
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
