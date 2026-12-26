---
id: mitglieder-teams
kategorie: thema
domaenen: [member, team]
stichwoerter: [mitglieder, teams, mannschaften, kader, familien, mitgliedsstatus, ehrungen, urkunden, jubiläen, gruppen, verteiler, positionen, ämter, abteilungen, geburtstage, statistik, dubletten, saison, ressourcen-prioritäten]
---

# Mitglieder und Teams

## Wozu

Über die Actions der Domänen `member`, `team` und `teams` verwaltet ein Verein seine Mitglieder, Familien,
Mitgliedsstatus, Mitgliedschaftszeiträume und Ehrungen, Gruppen und Verteiler, Positionen und Abteilungen
sowie die dauerhaften Team-Stammdaten samt Kader und Ressourcen-Prioritäten, dazu die saisonale
Mannschaftsverwaltung — Saisons, Saison-Kader, Wettbewerbe, iCal-Synchronisation und Mannschaftstermine.

## Voraussetzungen und Rechte

Anmeldung mit `comvenio login`; welche Actions dein Verein freigibt und welche Scopes sie brauchen,
zeigt `comvenio action list --json`.

- Mitglieder, Teams, Kader und Ressourcen-Prioritäten lesen erfordert die Mitglieder-Sichtberechtigung
  im Verein.
- Mitglieder, Familien, Mitgliedsstatus, Mitgliedschaftszeiträume und Team-Stammdaten anlegen, ändern
  oder löschen erfordert das Recht `manage_members` im Verein.
- Ehrungen und Planungen lesen, anlegen, ändern oder löschen erfordert das Recht `manage_honors`, im
  ganzen Verein oder in der Abteilung der Ehrung. Verliehene Ehrungen eines Mitglieds zeigt schon
  `view_honors`, Ketten und Regeln auch die Mitglieder-Sichtberechtigung. Einladungen tragen Anschriften
  und brauchen zusätzlich `view_members_details`.
- Gruppen und Verteiler brauchen kein Recht im Verein: In einer Gruppe entscheidet, wem sie gehört und
  wer sie verwaltet, einen Verteiler sieht und ändert nur, wer ihn angelegt hat.
- Positionen und Abteilungen zuweisen, ändern oder entfernen erfordert `manage_members`. Bringt eine
  Position Rechte über den ganzen Verein mit, muss die eigene Rolle ebenfalls für den ganzen Verein
  gelten. Die eigenen Positionen und Abteilungen sieht jedes Mitglied, die der anderen nur mit der
  Mitglieder-Sichtberechtigung.
- Geburtstage sehen aktive Mitglieder; die Statistik erfordert `view_member_statistics`. Doppelte
  Mitglieder suchen und zusammenführen erfordert `manage_members`.
- `--json` liefert die unveränderte Antwort für Skripte und Agenten.
- Umfangreiche Eingaben lassen sich statt `--input '<json>'` auch mit `--file <pfad>` (UTF-8-JSON)
  übergeben.

## Abläufe

### Mitglieder verwalten

1. Mitglieder auflisten oder ein einzelnes ansehen.
2. Neues Mitglied mit Vor- und Nachname sowie E-Mail-Adresse anlegen.
3. Mitglied ändern oder entfernen (Entfernen ist kritisch: erst Vorschau, dann Bestätigung).

```bash
comvenio action call cai.member.01.list --input '{"limit":20,"offset":0}' --json
comvenio action call cai.member.02.show --input '{"member_id":"<member-id>"}' --json
comvenio action call cai.member.03.add \
  --input '{"member":{"first_name":"Max","last_name":"Muster","email":"max@example.org"}}' --json
comvenio action call cai.member.04.update \
  --input '{"member_id":"<member-id>","changes":{"phone_number":"+49 123 456789"}}' --json
comvenio action call cai.member.05.remove --input '{"member_id":"<member-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

`member.add` kann zusätzlich `membership_status_id` und `family_id` setzen. Diese beiden Verknüpfungen
lassen sich über ein späteres Update nicht mehr ändern — dafür bestehen die eigenen Status- und
Zeitraum-Abläufe unten.

### Mitgliederliste importieren

Die Liste geht als Zeilen an die Action, nicht als Datei. Wer eine Excel- oder CSV-Datei hat, liest sie vorher
aus und übergibt die Zeilen als JSON, etwa in einer Datei mit `--input @liste.json`. Beide Actions brauchen das
Recht `manage_members`.

```json
{
  "rows": [
    { "row_index": 2, "first_name": "Nora", "last_name": "Neu", "birthdate": "1990-05-17",
      "joined_at": "2026-01-01", "department_names": ["Tennis"] },
    { "row_index": 3, "first_name": "Max", "last_name": "Muster", "left_at": "2026-12-31" }
  ]
}
```

- Jede Zeile braucht eine eigene `row_index`, am besten die Zeilennummer der Datei: Die Antwort nennt sie wieder.
- Tage stehen als `JJJJ-MM-TT`, Postleitzahlen und Telefonnummern als Text (`"84000"`). Ein leeres Feld (`""` oder
  `null`) sagt nichts und überschreibt nichts. `department_names`, `force_new`, `merge_member_id` und `person` lässt man
  dann ganz weg.
- Ein Aufruf nimmt höchstens 100 Zeilen; eine längere Liste in Teilen senden. Alle Zeilen einer Person gehören in
  denselben Aufruf.
- Mehrere Zeiträume einer Person stehen in mehreren Zeilen. `left_at` beendet nur die Mitgliedschaft, zu der die
  Zeile gehört; eine, die erst danach begonnen hat, läuft weiter.
- Zeilen mit gleichem Namen und Geburtsdatum gelten als eine Person. Eindeutig wird es mit `person`: Zeilen mit
  demselben Wert sind eine Person, Zeilen mit verschiedenen Werten verschiedene. In Familien, die eine
  E-Mail-Adresse teilen, gibt man deshalb jeder Person einen eigenen Wert.
- `department_names` und `membership_status_name` heißen wie im Verein. Was es dort nicht gibt, bleibt weg, und
  `notice` nennt es. Abteilungen kommen dazu, keine wird entfernt. Der Mitgliedsstatus gilt nur für neue Mitglieder.
- Wer nicht in der Liste steht, bleibt unverändert Mitglied.

1. Liste prüfen; gespeichert wird dabei nichts. `result` sagt je Zeile, was der Import damit täte: `new` (neues
   Mitglied), `assigned` (einem vorhandenen zugeordnet), `duplicate` (noch unklar, wer gemeint ist) oder `refused`
   (abgelehnt, der Grund steht in `reason`). `changes` nennt die Angaben, die der Import überschreibt, `person_row` die
   erste Zeile derselben Person, `notice` alles, was man sich ansehen sollte.
2. Zeilen mit `duplicate` klären, sonst bleiben sie beim Import weg. Wer schon Mitglied ist, wird immer so gemeldet,
   bis die Zeile sagt, wer gemeint ist.
   - `possible_members` nennt, wer es sein könnte. Ist es dieselbe Person, ihre Kennung als `merge_member_id` in die
     Zeile schreiben; die Angaben der Zeile überschreiben dann ihre. Ist es eine andere, `"force_new": true` setzen.
   - Ist `possible_members` leer, nennt `notice`, wen die Liste schon nennt. Ist es dieselbe Person, beiden
     Zeilen denselben Wert in `person` geben, sonst zwei verschiedene.

   Danach die Liste noch einmal prüfen. Ohne das Recht `view_members_details` vergleicht die Prüfung nur Namen: Wer im
   Verein unter einem anderen Namen steht, fällt dann nicht auf, und `changes` nennt jede Kontaktangabe der Zeile.
3. Importieren — kritisch. Die Vorschau sagt, wer dazukommt, was sich bei vorhandenen Mitgliedern ändert, wer ohne
   Abgleich neu angelegt wird und welche Zeilen wegbleiben. Bei langen Listen nennt sie nicht jeden Namen; die Prüfung
   nennt alle. Im Ganzen zurücknehmen lässt sich ein Import nicht.
4. Die Antwort nennt je Zeile, was daraus geworden ist, und zählt `imported`, `assigned`, `duplicates` und `refused`.
   `members_added` sagt, wie viele Mitglieder neu sind; mehrere Zeilen einer Person sind eines.
5. Endet der Import mit `OUTCOME_UNKNOWN`, die Liste zuerst ohne `force_new` noch einmal prüfen: Wer schon eingetragen
   ist, erscheint als `duplicate`. Mit `force_new` käme er ein zweites Mal in die Liste.

```bash
comvenio action call cai.member.77.import_check --input @liste.json --json
comvenio action call cai.member.06.import --input @liste.json --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

### Familien

1. Familien auflisten oder eine einzelne ansehen.
2. Familie mit Name und verantwortlichem Mitglied anlegen, ändern.
3. Familie löschen — kritisch.

```bash
comvenio action call cai.member.07.family_list --input '{}' --json
comvenio action call cai.member.08.family_show --input '{"family_id":"<family-id>"}' --json
comvenio action call cai.member.09.family_add \
  --input '{"family":{"name":"Familie Muster","notes":"Familienbeitrag","responsible_member_id":"<member-id>"}}' --json
comvenio action call cai.member.10.family_update \
  --input '{"family_id":"<family-id>","changes":{"notes":"Neue Notiz"}}' --json
comvenio action call cai.member.11.family_delete --input '{"family_id":"<family-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

Pflichtfelder beim Anlegen: Name und verantwortliches Mitglied.

### Mitgliedsstatus

1. Status auflisten, ansehen, anlegen oder ändern.
2. Status löschen — kritisch.

```bash
comvenio action call cai.member.12.status_list --input '{}' --json
comvenio action call cai.member.13.status_show --input '{"status_id":"<status-id>"}' --json
comvenio action call cai.member.14.status_add \
  --input '{"status":{"name":"Aktiv","description":"Aktives Vereinsmitglied","is_discount_eligible":false,"priority":100}}' --json
comvenio action call cai.member.15.status_update \
  --input '{"status_id":"<status-id>","changes":{"priority":80}}' --json
comvenio action call cai.member.16.status_delete --input '{"status_id":"<status-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

Statuswerte wie „Aktiv" sind vereinseigene Datensätze mit Name, Beschreibung, Rabattfähigkeit und
Priorität — kein festes, vereinsübergreifend vorgegebenes Set.

### Mitgliedschaftszeiträume

1. Zeiträume eines Mitglieds auflisten oder einen einzelnen ansehen.
2. Zeitraum mit Eintrittsdatum anlegen, bei Bedarf mit Austrittsdatum, Grund und Notiz; ändern.
3. Zeitraum löschen — kritisch.

```bash
comvenio action call cai.member.17.period_list --input '{"member_id":"<member-id>"}' --json
comvenio action call cai.member.18.period_show --input '{"period_id":"<period-id>"}' --json
comvenio action call cai.member.19.period_add \
  --input '{"period":{"member_id":"<member-id>","joined_at":"2020-01-01","note":"Wiedereintritt"}}' --json
comvenio action call cai.member.20.period_update \
  --input '{"period_id":"<period-id>","changes":{"left_at":"2026-06-30","reason":"Kündigung"}}' --json
comvenio action call cai.member.21.period_delete --input '{"period_id":"<period-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

### Ehrungen

Eine Ehrungskette (etwa „Mitgliedschaft“) hat Regeln (etwa „Silber“ nach 25 Jahren). Daraus berechnet
Comvenio, wer bis zu einem Stichtag geehrt werden soll. Eine Ehrung ist erst offen und nach der
Verleihung vermerkt. Eine Planung bündelt offene Ehrungen für eine Veranstaltung.

**Ketten und Regeln pflegen**

1. Ketten und Regeln ansehen, eine Kette mit ihren Regeln zeigen.
2. Kette anlegen, dann ihre Regeln. Eine Regel nach Jahren braucht `min_years`; eine Ehrung, die der
   Verein frei vergibt, bekommt `"award_mode":"MANUAL"`.
3. Ändern oder löschen. Löschen ist kritisch; Ehrungen, die es schon gibt, bleiben.

```bash
comvenio action call cai.member.22.honor_chain_list --json
comvenio action call cai.member.23.honor_chain_show --input '{"chain_id":"<ketten-id>"}' --json
comvenio action call cai.member.24.honor_chain_create \
  --input '{"chain":{"name":"Mitgliedschaft","honor_type":"MEMBERSHIP_ANNIVERSARY"}}' --json
comvenio action call cai.member.25.honor_chain_update \
  --input '{"chain_id":"<ketten-id>","changes":{"description":"Treue zum Verein"}}' --json
comvenio action call cai.member.27.honor_rule_list --input '{"chain_id":"<ketten-id>"}' --json
comvenio action call cai.member.28.honor_rule_create \
  --input '{"rule":{"honor_chain_id":"<ketten-id>","name":"Silber","min_years":25}}' --json
comvenio action call cai.member.29.honor_rule_update \
  --input '{"rule_id":"<regel-id>","changes":{"name":"Silberne Ehrennadel"}}' --json
comvenio action call cai.member.30.honor_rule_delete --input '{"rule_id":"<regel-id>"}' --json
comvenio action call cai.member.26.honor_chain_delete --input '{"chain_id":"<ketten-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

**Fällige Ehrungen finden und anlegen**

1. Mit einem Stichtag berechnen, wer eine Ehrung bekommen soll. Das ändert nichts.
2. Daraus offene Ehrungen anlegen: Die Vorschau nennt Zahl, Namen und Titel. Es entstehen alle noch
   fehlenden Stufen je Mitglied, mit `highest_only` nur die höchste erreichte je Kette; die Mitglieder
   bekommen dabei keine Nachricht. Ist bei der Bestätigung etwas anderes fällig als in der Vorschau, wird
   nichts angelegt.

```bash
comvenio action call cai.member.38.honor_due --input '{"cutoff_date":"2026-12-31"}' --json
comvenio action call cai.member.39.honor_create_from_due \
  --input '{"cutoff_date":"2026-12-31","honor_chain_id":"<ketten-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

**Ehrungen lesen, anlegen, ändern und löschen**

1. Ehrungen des Vereins oder eines Mitglieds lesen, auf Wunsch nur offene (`open`) oder verliehene
   (`awarded`). `cai.member.32.honor_awarded` zeigt die verliehenen Ehrungen eines Mitglieds allen, die
   im Verein Ehrungen sehen dürfen.
2. Eine einzelne Ehrung anlegen, etwa eine frühere mit `honored_at`. Das Mitglied erfährt davon nur, wenn
   die Ehrung schon verliehen ist und der Aufruf `"notify_members":true` nennt; dann bekommt es mit einem
   Comvenio-Konto sofort die Nachricht „Du hast eine Ehrung erhalten“. Die Vorschau sagt, was gilt.
   Dieselbe Stufe einer Kette gibt es je Mitglied einmal: Ist sie schon offen angelegt, antwortet der
   Aufruf mit ihr. Ist sie schon verliehen, wird er abgelehnt, ebenso ein Aufruf mit `honored_at` für eine
   offene: Die wird mit `cai.member.37.honor_mark` als verliehen vermerkt.
3. Titel, Datum oder Notiz ändern; bei einer schon verliehenen Ehrung auch das Datum der Verleihung
   berichtigen oder mit `null` zurücknehmen.
4. Eine oder mehrere Ehrungen (bis 200) löschen.

```bash
comvenio action call cai.member.31.honor_list --input '{"status":"open","limit":50}' --json
comvenio action call cai.member.31.honor_list --input '{"member_id":"<member-id>"}' --json
comvenio action call cai.member.32.honor_awarded --input '{"member_id":"<member-id>"}' --json
comvenio action call cai.member.33.honor_show --input '{"honor_id":"<ehrungs-id>"}' --json
comvenio action call cai.member.34.honor_create \
  --input '{"honor":{"member_id":"<member-id>","title":"Verdienstnadel","honor_type":"CUSTOM","due_date":"2026-05-01"}}' --json
comvenio action call cai.member.35.honor_update \
  --input '{"honor_id":"<ehrungs-id>","changes":{"title":"Goldene Verdienstnadel"}}' --json
comvenio action call cai.member.36.honor_delete --input '{"honor_ids":["<ehrungs-id>"]}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

**Einen Ehrungsabend planen und verleihen**

1. Planung mit Veranstaltung und offenen Ehrungen anlegen; Titel und Zeit kommen aus der Veranstaltung.
   Mit `invitation_template` den Einladungsbrief anpassen (`body_template` mit Platzhaltern wie
   `{{MEMBER_NAME}}` und `{{HONOR_TITLE}}`).
2. Einladungen erzeugen lassen. Verschickt wird nichts: Die Briefe liegen danach als PDF in den Dateien
   des Vereins unter `Mitglieder/Ehrungen`; drucken und verschicken muss sie der Verein selbst.
3. Urkunden erzeugen lassen, für eine Planung oder für einzelne Ehrungen. Ohne Vorlage gestaltet die KI
   die Urkunde. Vorhandene Urkunden und Einladungen werden ersetzt; die alte Datei verschwindet nur, wenn
   du Dateien des Vereins endgültig löschen darfst.
4. Beides läuft im Hintergrund weiter. Fertig ist ein Dokument erst, wenn `cai.member.31.honor_list` bei
   der Ehrung eine neue `certificate_file_id` oder `invitation_file_id` zeigt.
5. Nach der Veranstaltung die Ehrungen vermerken. Mit `planning_id` gilt die Zeit der Veranstaltung, und
   die Planung wird abgeschlossen. In den Vereins-Feed kommt nur mit `"publish_feed":true` etwas, eine
   Nachricht bekommen die Geehrten nur mit `"notify_members":true`.
6. Fehlerhafte Dokumente löschen oder eine Planung löschen; die Ehrungen bleiben. Darfst du Dateien des
   Vereins nicht endgültig löschen, wird kein Dokument gelöscht, und der Aufruf sagt das. Bleiben nur
   einzelne liegen, stehen ihre Ehrungen in `missing_ids` und die Dateien in `remaining_file_ids`.

```bash
comvenio action call cai.member.42.honor_planning_create \
  --input '{"planning":{"event_id":"<event-id>","honor_ids":["<ehrungs-id>"],"title":"Ehrungsabend"}}' --json
comvenio action call cai.member.40.honor_planning_list --json
comvenio action call cai.member.41.honor_planning_show --input '{"planning_id":"<planungs-id>"}' --json
comvenio action call cai.member.43.honor_planning_update \
  --input '{"planning_id":"<planungs-id>","changes":{"invitation_template":{"sender_name":"Der Vorstand"}}}' --json
comvenio action call cai.member.46.honor_invitation_start --input '{"planning_id":"<planungs-id>"}' --json
comvenio action call cai.member.45.honor_certificate_start \
  --input '{"planning_id":"<planungs-id>","date_format":"de_long"}' --json
comvenio action call cai.member.37.honor_mark --input '{"planning_id":"<planungs-id>"}' --json
comvenio action call cai.member.37.honor_mark \
  --input '{"honor_ids":["<ehrungs-id>"],"honored_at":"2026-05-01","publish_feed":true}' --json
comvenio action call cai.member.47.honor_document_delete \
  --input '{"kind":"certificate","honor_ids":["<ehrungs-id>"]}' --json
comvenio action call cai.member.44.honor_planning_delete --input '{"planning_id":"<planungs-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

Bei mehreren Ehrungen sagt `complete`, ob alle erledigt sind; `missing_ids` nennt die übrigen. Gehört
eine Kennung nicht zum Verein, wird für keine Ehrung etwas geändert.

### Gruppen und Verteiler

Eine Gruppe (etwa „Theatergruppe“) hat jemanden, dem sie gehört, Verwaltende und Mitglieder; dazu kommt,
wer eine Einladung annimmt. Ein Verteiler ist eine Empfängerliste, die nur sieht, wer sie angelegt hat;
die Personen darauf werden nicht gefragt und nicht benachrichtigt.

**Gruppen führen**

1. Gruppen des Vereins ansehen. `my_status` zeigt, ob du dabei bist (`member`) oder etwas offen ist
   (`pending`): eine Einladung an dich oder deine eigene Anfrage. Bei den Mitgliedern einer Gruppe heißt
   `status` für eine Einladung `invited` und für eine Anfrage `requested`.
2. Gruppe anlegen, Name oder Beschreibung ändern. Ändern, einladen und entfernen dürfen auch die
   Verwaltenden; sie bestimmen und die Gruppe löschen darf nur, wem die Gruppe gehört.
3. Mitglieder einladen. Die Einladung steht danach in Comvenio; eine Nachricht geht dabei nicht hinaus.
   Wer selbst um Aufnahme gebeten hat, ist mit der Einladung aufgenommen (`status` ist dann `member`).
   Annehmen kann nur, wer ein Comvenio-Konto hat; für alle anderen eignet sich ein Verteiler.
4. Mitglieder entfernen, eine offene Einladung zurückziehen, eine Anfrage ablehnen oder die Gruppe löschen.
   Das ist kritisch und zeigt vorher, wen es betrifft.

```bash
comvenio action call cai.member.48.group_list --json
comvenio action call cai.member.49.group_show --input '{"group_id":"<gruppen-id>"}' --json
comvenio action call cai.member.50.group_members --input '{"group_id":"<gruppen-id>","limit":50}' --json
comvenio action call cai.member.51.group_create \
  --input '{"group":{"name":"Theatergruppe","description":"Proben am Montag"}}' --json
comvenio action call cai.member.52.group_update \
  --input '{"group_id":"<gruppen-id>","changes":{"description":"Proben am Dienstag"}}' --json
comvenio action call cai.member.54.group_invite \
  --input '{"group_id":"<gruppen-id>","member_id":"<member-id>"}' --json
comvenio action call cai.member.59.group_admin_grant \
  --input '{"group_id":"<gruppen-id>","member_id":"<member-id>"}' --json
comvenio action call cai.member.60.group_admin_revoke \
  --input '{"group_id":"<gruppen-id>","member_id":"<member-id>"}' --json
comvenio action call cai.member.58.group_member_remove \
  --input '{"group_id":"<gruppen-id>","member_id":"<member-id>"}' --json
comvenio action call cai.member.53.group_delete --input '{"group_id":"<gruppen-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

**Eine eigene Einladung beantworten, eine Gruppe verlassen**

```bash
comvenio action call cai.member.55.group_invite_accept --input '{"group_id":"<gruppen-id>"}' --json
comvenio action call cai.member.56.group_invite_decline --input '{"group_id":"<gruppen-id>"}' --json
comvenio action call cai.member.57.group_leave --input '{"group_id":"<gruppen-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

Annehmen kannst du nur eine Einladung; über deine eigene Anfrage entscheidet die Leitung der Gruppe.
Ablehnen und Verlassen zeigen vorher eine Vorschau; Ablehnen zieht auch eine eigene Anfrage zurück. Wem die
Gruppe gehört, der kann sie nicht verlassen, nur löschen.

**Verteiler führen**

1. Verteiler anlegen: wie eine Gruppe, mit `"group_type":"distribution_list"`.
2. Bis zu 100 Mitglieder auf einmal aufnehmen. Wer schon darin steht, wird übersprungen und unter
   `already_listed_ids` genannt; `complete` sagt, ob alle übrigen aufgenommen sind.
3. Name, Personen und Löschen: `cai.member.52.group_update`, `cai.member.50.group_members` und
   `cai.member.53.group_delete` gelten auch für einen Verteiler.

```bash
comvenio action call cai.member.51.group_create \
  --input '{"group":{"name":"Helfer Sommerfest","group_type":"distribution_list"}}' --json
comvenio action call cai.member.61.distribution_list --json
comvenio action call cai.member.62.distribution_add \
  --input '{"group_id":"<verteiler-id>","member_ids":["<member-id>","<member-id-2>"]}' --json
comvenio action call cai.member.63.distribution_remove \
  --input '{"group_id":"<verteiler-id>","member_id":"<member-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

### Positionen zuweisen

Eine Position (etwa „Kassier“) gehört meist zu einem Organ (etwa „Vorstand“) und kann Rollen mitbringen.
Positionen legst du mit `cai.club.33.position_create` an, Organe in der Web-App; wie du beides löschst, steht
in [Anmelden und Verein](auth-club.md).

1. Ansehen, wer welche Position hat: im ganzen Verein, für ein Mitglied oder für eine Position.
   `status` ist `active`, `planned` oder `ended`; beendete und geplante Amtszeiten kommen mit
   `"include_inactive":true` dazu.
2. Position zuweisen. Die Vorschau nennt Person, Position, Zeitraum und die Rollen, die daran hängen.
   Ist die Person noch nicht im Organ, wird sie dort zusätzlich als Mitglied eingetragen, solange
   sie darin ein Amt hat. Mit Comvenio-Konto steht die Position in ihrem eigenen Feed und in ihrer Chronik. Brach eine
   Zuweisung ab, dieselbe noch einmal senden: Steht die Amtszeit schon, kommt keine zweite dazu; es werden
   nur fehlende Rollen nachgetragen.
3. Ein Ende ab heute oder eine Notiz eintragen, ohne die Amtszeit zu beenden.
4. Amtszeit beenden: Die Rollen aus dieser Position enden sofort, die Amtszeit bleibt im Verlauf. Ohne
   `end_date` gilt heute. Wieder öffnen geht nicht, nur neu zuweisen. Die Zugehörigkeit zum Organ
   endet mit dem letzten Amt darin; von Hand eingetragen bleibt sie.
5. Löschen nur, wenn die Zuweisung ein Versehen war: Sie verschwindet auch aus dem Verlauf.

```bash
comvenio action call cai.member.64.position_assignment_list --json
comvenio action call cai.member.64.position_assignment_list \
  --input '{"member_id":"<member-id>","include_inactive":true}' --json
comvenio action call cai.member.65.position_assign \
  --input '{"member_id":"<member-id>","position_id":"<positions-id>","start_date":"2026-03-01","notes":"Neuwahl"}' --json
comvenio action call cai.member.66.position_assignment_update \
  --input '{"assignment_id":"<zuweisungs-id>","changes":{"end_date":"2029-02-28"}}' --json
comvenio action call cai.member.67.position_assignment_end \
  --input '{"assignment_id":"<zuweisungs-id>"}' --json
comvenio action call cai.member.68.position_assignment_delete \
  --input '{"assignment_id":"<zuweisungs-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

### Abteilungen zuordnen

1. Ansehen, zu welchen Abteilungen ein Mitglied gehört oder wer in einer Abteilung ist. E-Mail-Adresse
   und Telefonnummer erscheinen in der Liste nur gekürzt.
2. Mitglied einer Abteilung zuordnen; dort bekommt es die Rechte eines Abteilungsmitglieds. Mit
   Comvenio-Konto steht der Eintritt in seiner Chronik.
3. Zuordnung entfernen. Erledigt ist das erst mit `"complete":true`; bei `false` steht die Zuordnung noch
   in der Liste oder ließ sich nicht nachlesen. Die Standardabteilung des Vereins bleibt immer.

```bash
comvenio action call cai.member.69.department_assignment_list --input '{"member_id":"<member-id>"}' --json
comvenio action call cai.member.72.department_members \
  --input '{"department_id":"<department-id>","limit":50}' --json
comvenio action call cai.member.70.department_assign \
  --input '{"member_id":"<member-id>","department_id":"<department-id>"}' --json
comvenio action call cai.member.71.department_unassign \
  --input '{"assignment_id":"<zuordnungs-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

### Geburtstage und Mitgliederstatistik

1. Geburtstage eines Monats (`month`) oder der nächsten Tage (`days_ahead`) lesen: Name, Tag und Monat,
   nie das Jahr, die frühesten zuerst. `"complete":false` heißt, dass spätere fehlen können: Genau 50 ist
   die Grenze eines älteren Dienststands. Dann weniger Tage wählen. Die letzten Tage eines vollen Monats
   zeigt `days_ahead` kurz vorher.
2. Statistik des Vereins oder einer Abteilung lesen: Zahl der Mitglieder, Alter, Abteilungen, Zuwachs und
   wie viele ein Comvenio-Konto haben. `scope` ist `active` (Vorgabe), `history` oder `all`.

```bash
comvenio action call cai.member.73.birthday_list --input '{"days_ahead":14}' --json
comvenio action call cai.member.73.birthday_list --input '{"month":5}' --json
comvenio action call cai.member.74.member_statistics --json
comvenio action call cai.member.74.member_statistics \
  --input '{"department_id":"<department-id>","scope":"all"}' --json
```

### Doppelte Mitglieder zusammenführen

Meldet sich jemand mit einem eigenen Konto an, den der Verein schon als Mitglied führt, gibt es die Person
zweimal: einmal ohne und einmal mit Comvenio-Konto. Zusammenführen lässt sich nur in diese Richtung: Der
Eintrag ohne Konto geht in dem mit Konto auf.

1. Mit Name, E-Mail-Adresse oder Geburtsdatum nach Einträgen ohne Konto suchen. `confidence` sagt, wie
   sicher der Treffer ist (`high`, `medium`, `low`), `matched_by`, woran er erkannt wurde.
2. Zusammenführen. Die Vorschau nennt beide Einträge mit Eintrittsdatum und sagt, was übernommen wird,
   was verloren geht und was nicht mitkommt. Gruppen, Ehrungen, Tags, Rollen und Mannschaftsplätze ziehen
   mit um; Beiträge im Finanzhub und die Zuständigkeit für Sponsoren bleiben beim gelöschten Eintrag. Wer
   sie behalten will, trägt sie vorher beim verbleibenden Eintrag nach.
3. Der Auftrag läuft im Hintergrund weiter; rückgängig machen lässt er sich nicht. Fertig ist er erst, wenn
   `cai.member.02.show` den doppelten Eintrag nicht mehr findet. Danach den verbliebenen Eintrag prüfen.
   Steht der doppelte nach zehn Minuten noch da, ist das Zusammenführen gescheitert. Dann dieselben
   beiden Einträge noch einmal zusammenführen; das holt nach, was fehlte.

```bash
comvenio action call cai.member.75.duplicate_candidates \
  --input '{"first_name":"Max","last_name":"Muster","email":"max@example.org"}' --json
comvenio action call cai.member.76.duplicate_merge \
  --input '{"duplicate_member_id":"<member-id-ohne-konto>","keep_member_id":"<member-id-mit-konto>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
comvenio action call cai.member.02.show --input '{"member_id":"<member-id-ohne-konto>"}' --json
```

### Teams verwalten (Stammdaten)

1. Teams des Vereins auflisten oder ein Team mit Kader und Ressourcen-Prioritäten ansehen.
2. Team mit Abteilung, Name und Sportart anlegen; teilweise ändern.
3. Team löschen — kritisch.

```bash
comvenio action call cai.team.01.list --input '{}' --json
comvenio action call cai.team.02.show --input '{"team_id":"<team-id>"}' --json
comvenio action call cai.team.03.create \
  --input '{"team":{"department_id":"<department-id>","name":"Dart 1","sport_type":"OTHER","gender":"MIXED","season":"2026/27","required_resource_count":2,"buffer_before_minutes":30,"buffer_after_minutes":15}}' --json
comvenio action call cai.team.04.update \
  --input '{"team_id":"<team-id>","changes":{"name":"Dart Erste","home_location":"Vereinsheim","required_resource_count":3}}' --json
comvenio action call cai.team.05.delete --input '{"team_id":"<team-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

Gültige Sportarten: `FOOTBALL`, `HANDBALL`, `BASKETBALL`, `VOLLEYBALL`, `TENNIS`, `TABLE_TENNIS`,
`OTHER`. Geschlecht: `MALE`, `FEMALE`, `MIXED`.

### Kader eines Teams

Diese Action ist als Ganzes kritisch — auch das Lesen des Kaders zeigt zuerst eine Vorschau und
verlangt eine Bestätigung.

```bash
comvenio action call cai.team.06.member_list_add_update_remove \
  --input '{"operation":"list","team_id":"<team-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json

comvenio action call cai.team.06.member_list_add_update_remove \
  --input '{"operation":"add","team_id":"<team-id>","member_id":"<member-id>","role":"PLAYER"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json

comvenio action call cai.team.06.member_list_add_update_remove \
  --input '{"operation":"update","team_id":"<team-id>","member_id":"<member-id>","changes":{"role":"CAPTAIN"}}' --json
comvenio action call cai.team.06.member_list_add_update_remove \
  --input '{"operation":"remove","team_id":"<team-id>","member_id":"<member-id>"}' --json
```

`member_id` ist die Mitglieds-ID im Verein, nicht die Benutzer-ID. Eine doppelte Zuordnung desselben
Mitglieds zum selben Team weist Comvenio als Konflikt zurück. Rollen: `PLAYER`, `CAPTAIN`, `COACH`,
`ASSISTANT_COACH`, `MANAGER`; optional zusätzlich Rückennummer (`jersey_number`) und Position.

### Ressourcen-Prioritäten

Ressourcen-Prioritäten ordnen einem Team buchbare Objekte zu, etwa Hallen, Plätze oder Equipment. Auch
diese Action ist als Ganzes kritisch — jede Teilaktion verlangt Vorschau und Bestätigung.

```bash
comvenio action call cai.team.07.resource_list_add_update_remove \
  --input '{"operation":"list","team_id":"<team-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json

comvenio action call cai.team.07.resource_list_add_update_remove \
  --input '{"operation":"add","team_id":"<team-id>","object_id":"<object-id>","priority":1,"booking_duration_minutes":120,"notes":"Dienstagstraining"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

### Saisonale Mannschaften

Die saisonale Mannschaftsverwaltung ergänzt die dauerhaften Team-Stammdaten um Saisons mit Lebenszyklus
Entwurf → Aktiv → Abgeschlossen, Saison-Kader, Wettbewerbe, iCal-Abonnements,
Spielplan-Synchronisation und Mannschaftstermine — sie ersetzt die Stammdaten nicht. Lesen ist ohne
Bestätigung möglich; alles, was ändert, ist kritisch und läuft über Vorschau und
`comvenio action confirm`.

1. Mannschaften auflisten (`cai.teams.01.list`, optional mit `department_id`), eine ansehen
   (`cai.teams.02.show`), anlegen (`cai.teams.03.create` mit `department_id`, `name`, `sport_type`),
   ändern (`cai.teams.04.update`, nur geänderte Felder unter `changes`) oder archivieren
   (`cai.teams.05.archive`).
2. Saisons einer Mannschaft auflisten (`cai.teams.06.season_list`), anlegen (`cai.teams.07.season_create`
   mit `name`, optional `starts_on`, `ends_on`, `default_visibility` `PUBLIC` oder `MEMBERS`), korrigieren
   (`cai.teams.08.season_correct`), aktivieren (`cai.teams.09.season_activate`) und abschließen
   (`cai.teams.10.season_complete`).
3. Saison-Kader pflegen: auflisten (`cai.teams.11.roster_list`), Mitglied aufnehmen
   (`cai.teams.12.roster_add` mit `member_id`, optional `role` `PLAYER`, `CAPTAIN`, `COACH`,
   `ASSISTANT_COACH`, `MANAGER`, `jersey_number`, `position`), ändern (`cai.teams.13.roster_update`),
   entfernen (`cai.teams.14.roster_remove`). Kader aus einer Vorsaison übernehmen: erst
   `cai.teams.15.roster_carry_over_preview` mit `source_season_id` ansehen, dann
   `cai.teams.16.roster_carry_over` mit den gewählten `member_ids`.
4. Wettbewerbe der Saison: auflisten (`cai.teams.17.competition_list`), anlegen
   (`cai.teams.18.competition_create`, `type` `LEAGUE`, `CUP`, `FRIENDLY`, `TOURNAMENT`, `OTHER`),
   ändern (`cai.teams.19.competition_update`), löschen (`cai.teams.20.competition_delete`).
5. Spielplan per iCal abonnieren: Abonnements auflisten (`cai.teams.21.ical_list`), mit `url` anlegen
   (`cai.teams.22.ical_create`), Vorschau erzeugen (`cai.teams.23.ical_preview`) und mit deren
   `preview_token` aktivieren (`cai.teams.24.ical_activate`); abschalten mit `cai.teams.25.ical_deactivate`.
6. Synchronisation sofort anstoßen (`cai.teams.26.sync_now`), Läufe ansehen (`cai.teams.27.sync_runs`
   mit `limit`, `offset`), offene Klärungen auflisten (`cai.teams.28.clarification_list`) und entscheiden
   (`cai.teams.29.clarification_resolve` mit `resolution`, etwa
   `{"type":"POSSIBLE_DUPLICATE","action":"KEEP_EXISTING"}`).
   Kopien aus der Zeit vor dem UID-Umzug (ein Abo legte je Lauf jedes Spiel neu an): Vorschau mit
   `cai.teams.33.sync_duplicates` (je Spiel bleibt der zuletzt gelieferte Termin; Zahlen `remove_count`,
   `remove_cancelled_count`, `skipped_count`, `ambiguous_fixtures`, dazu bis zu 20 Beispiele). Bereinigen
   mit `cai.teams.34.sync_duplicates_cleanup` (nur `subscription_id`, mit Bestätigung): die Action holt
   die Vorschau und entfernt genau diese Menge (weich gelöscht). Vom Verein bearbeitete Kopien und
   Kopien mit Einladungen, Anmeldungen oder anderen verknüpften Daten bleiben (`skipped`). Ist nichts
   mehr zu entfernen, meldet sie `already_clean: true`. Hat sich die Menge inzwischen geändert, kommt
   `CONFLICT` mit Grund `DUPLICATES_CHANGED`; läuft gerade ein Abgleich, `CALENDAR_SYNC_ALREADY_RUNNING`.
7. Mannschaftstermine auflisten (`cai.teams.30.termin_list`) und anlegen (`cai.teams.31.termin_create`,
   `kind` `MATCH`, `TRAINING`, `EXCURSION`, `OTHER`, dazu `start_time`; ein Spiel braucht `opponent`;
   Wiederholung über `repeat` mit Wochentagen). Einen von Hand angelegten Termin ändern
   (`cai.teams.32.termin_update` mit `event_id`). Es ändern sich die gesendeten Felder; ein neuer
   Beginn ohne Ende verschiebt das Ende mit, die Dauer bleibt. `null` leert Gegner, Heimrecht,
   Wettbewerb, Ort und Notiz (ein Spiel braucht Gegner und Heimrecht). Den Titel baut der Dienst
   bei einem Spiel immer aus Gegner und Heimrecht neu, auch wenn `termin` leer ist;
   bei den anderen Arten nur, wenn `title` mitkommt. Er steht dann mit dem Mannschaftsnamen davor
   („F-Jugend: …“). Bei einem Serientermin gilt `scope`: `THIS` ändert dieses Vorkommen — Gegner,
   Heimrecht, Wettbewerb und Ankündigung gehören aber zur ganzen Serie: Ein geänderter Wert wird mit
   `THIS` abgelehnt (422 `TERMIN_SERIES_FIELD_NEEDS_FOLLOWING`), derselbe Wert geht durch;
   `FOLLOWING` beendet die Serie vor diesem Vorkommen und legt ab hier eine neue an, die Folgetermine
   bekommen dabei neue Kennungen. Zeitpunkte als ISO-Zeitpunkt mit Zeitzone, etwa
   `2026-09-12T15:00:00+02:00` für 15 Uhr deutscher Sommerzeit. Welche Saison gerade läuft, zeigt
   `cai.teams.06.season_list` (Status `AKTIV`); deren `id` ist die `team_season_id`.

```bash
comvenio action call cai.teams.06.season_list --input '{"team_id":"<team-id>"}' --json

comvenio action call cai.teams.12.roster_add \
  --input '{"team_season_id":"<saison-id>","member_id":"<member-id>","role":"CAPTAIN","jersey_number":7}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json

comvenio action call cai.teams.07.season_create \
  --input '{"team_id":"<team-id>","season":{"name":"Saison 2026/27","starts_on":"2026-08-01","ends_on":"2027-06-30"}}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json

comvenio action call cai.teams.31.termin_create \
  --input '{"team_season_id":"<saison-id>","termin":{"kind":"MATCH","opponent":"SV Beispiel","home_state":"HOME","start_time":"2026-09-12T15:00:00+02:00"}}' --json

comvenio action call cai.teams.32.termin_update \
  --input '{"team_season_id":"<saison-id>","event_id":"<termin-id>","termin":{"location":"Sportplatz Motzing"}}' --json
```

## Beispiele

Mitglied anlegen und ändern:

```bash
comvenio action call cai.member.01.list --input '{"limit":20,"offset":0}' --json
comvenio action call cai.member.03.add \
  --input '{"member":{"first_name":"Max","last_name":"Muster","email":"max@example.org"}}' --json
comvenio action call cai.member.04.update \
  --input '{"member_id":"<member-id>","changes":{"phone_number":"+49 123 456789"}}' --json
```

Familie anlegen:

```bash
comvenio action call cai.member.09.family_add \
  --input '{"family":{"name":"Familie Muster","notes":"Familienbeitrag","responsible_member_id":"<member-id>"}}' --json
```

Mitgliedsstatus anlegen:

```bash
comvenio action call cai.member.14.status_add \
  --input '{"status":{"name":"Aktiv","description":"Aktives Vereinsmitglied","is_discount_eligible":false,"priority":100}}' --json
```

Mitgliedschaftszeitraum anlegen:

```bash
comvenio action call cai.member.19.period_add \
  --input '{"period":{"member_id":"<member-id>","joined_at":"2020-01-01","note":"Wiedereintritt"}}' --json
```

Team anlegen, Kader und Ressourcen-Priorität pflegen:

```bash
comvenio action call cai.team.03.create \
  --input '{"team":{"department_id":"<department-id>","name":"Dart 1","sport_type":"OTHER","gender":"MIXED","season":"2026/27","required_resource_count":2,"buffer_before_minutes":30,"buffer_after_minutes":15}}' --json

comvenio action call cai.team.06.member_list_add_update_remove \
  --input '{"operation":"add","team_id":"<team-id>","member_id":"<member-id>","role":"PLAYER"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json

comvenio action call cai.team.07.resource_list_add_update_remove \
  --input '{"operation":"add","team_id":"<team-id>","object_id":"<object-id>","priority":1,"booking_duration_minutes":120,"notes":"Dienstagstraining"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <schlüssel> --json
```

## Befehle und Actions

<!-- gen:docs befehle -->

**member**

- `cai.member.01.list` — list (lesen) · Scopes: `member.read.basic`
- `cai.member.02.show` — show (lesen) · Scopes: `member.read.details`
- `cai.member.03.add` — add (ändern) · Scopes: `admin.write`
- `cai.member.04.update` — update (ändern) · Scopes: `admin.write`
- `cai.member.05.remove` — remove (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.member.06.import` — import (ändern mit Bestätigung) · Scopes: `member.read.details`, `admin.write`
- `cai.member.07.family_list` — family-list (lesen) · Scopes: `member.read.details`
- `cai.member.08.family_show` — family-show (lesen) · Scopes: `member.read.details`
- `cai.member.09.family_add` — family-add (ändern) · Scopes: `admin.write`
- `cai.member.10.family_update` — family-update (ändern) · Scopes: `admin.write`
- `cai.member.11.family_delete` — family-delete (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.member.12.status_list` — status-list (lesen) · Scopes: `member.read.basic`
- `cai.member.13.status_show` — status-show (lesen) · Scopes: `member.read.details`
- `cai.member.14.status_add` — status-add (ändern) · Scopes: `admin.write`
- `cai.member.15.status_update` — status-update (ändern) · Scopes: `admin.write`
- `cai.member.16.status_delete` — status-delete (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.member.17.period_list` — period-list (lesen) · Scopes: `member.read.basic`
- `cai.member.18.period_show` — period-show (lesen) · Scopes: `member.read.details`
- `cai.member.19.period_add` — period-add (ändern) · Scopes: `admin.write`
- `cai.member.20.period_update` — period-update (ändern) · Scopes: `admin.write`
- `cai.member.21.period_delete` — period-delete (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.member.22.honor_chain_list` — honor-chain-list (lesen) · Scopes: `member.read.basic`
- `cai.member.23.honor_chain_show` — honor-chain-show (lesen) · Scopes: `member.read.basic`
- `cai.member.24.honor_chain_create` — honor-chain-create (ändern) · Scopes: `admin.write`
- `cai.member.25.honor_chain_update` — honor-chain-update (ändern) · Scopes: `admin.write`
- `cai.member.26.honor_chain_delete` — honor-chain-delete (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.member.27.honor_rule_list` — honor-rule-list (lesen) · Scopes: `member.read.basic`
- `cai.member.28.honor_rule_create` — honor-rule-create (ändern) · Scopes: `admin.write`
- `cai.member.29.honor_rule_update` — honor-rule-update (ändern) · Scopes: `admin.write`
- `cai.member.30.honor_rule_delete` — honor-rule-delete (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.member.31.honor_list` — honor-list (lesen) · Scopes: `member.read.details`
- `cai.member.32.honor_awarded` — honor-awarded (lesen) · Scopes: `member.read.details`
- `cai.member.33.honor_show` — honor-show (lesen) · Scopes: `member.read.details`
- `cai.member.34.honor_create` — honor-create (ändern mit Bestätigung) · Scopes: `member.read.details`, `admin.write`
- `cai.member.35.honor_update` — honor-update (ändern) · Scopes: `member.read.details`, `admin.write`
- `cai.member.36.honor_delete` — honor-delete (ändern mit Bestätigung) · Scopes: `member.read.details`, `admin.write`
- `cai.member.37.honor_mark` — honor-mark (ändern mit Bestätigung) · Scopes: `member.read.details`, `admin.write`
- `cai.member.38.honor_due` — honor-due (lesen) · Scopes: `member.read.details`
- `cai.member.39.honor_create_from_due` — honor-create-from-due (ändern mit Bestätigung) · Scopes: `member.read.details`, `admin.write`
- `cai.member.40.honor_planning_list` — honor-planning-list (lesen) · Scopes: `member.read.details`
- `cai.member.41.honor_planning_show` — honor-planning-show (lesen) · Scopes: `member.read.details`
- `cai.member.42.honor_planning_create` — honor-planning-create (ändern) · Scopes: `member.read.details`, `admin.write`
- `cai.member.43.honor_planning_update` — honor-planning-update (ändern) · Scopes: `member.read.details`, `admin.write`
- `cai.member.44.honor_planning_delete` — honor-planning-delete (ändern mit Bestätigung) · Scopes: `member.read.details`, `admin.write`
- `cai.member.45.honor_certificate_start` — honor-certificate-start (ändern mit Bestätigung) · Scopes: `member.read.details`, `admin.write`
- `cai.member.46.honor_invitation_start` — honor-invitation-start (ändern mit Bestätigung) · Scopes: `member.read.details`, `admin.write`
- `cai.member.47.honor_document_delete` — honor-document-delete (ändern mit Bestätigung) · Scopes: `member.read.details`, `admin.write`
- `cai.member.48.group_list` — group-list (lesen) · Scopes: `club.read`
- `cai.member.49.group_show` — group-show (lesen) · Scopes: `club.read`
- `cai.member.50.group_members` — group-members (lesen) · Scopes: `member.read.basic`
- `cai.member.51.group_create` — group-create (ändern) · Scopes: `club.write`
- `cai.member.52.group_update` — group-update (ändern) · Scopes: `club.write`
- `cai.member.53.group_delete` — group-delete (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.member.54.group_invite` — group-invite (ändern) · Scopes: `member.read.basic`, `club.write`
- `cai.member.55.group_invite_accept` — group-invite-accept (ändern) · Scopes: `club.write`
- `cai.member.56.group_invite_decline` — group-invite-decline (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.member.57.group_leave` — group-leave (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.member.58.group_member_remove` — group-member-remove (ändern mit Bestätigung) · Scopes: `member.read.basic`, `club.write`
- `cai.member.59.group_admin_grant` — group-admin-grant (ändern) · Scopes: `member.read.basic`, `club.write`
- `cai.member.60.group_admin_revoke` — group-admin-revoke (ändern) · Scopes: `member.read.basic`, `club.write`
- `cai.member.61.distribution_list` — distribution-list (lesen) · Scopes: `club.read`
- `cai.member.62.distribution_add` — distribution-add (ändern mit Bestätigung) · Scopes: `member.read.basic`, `club.write`
- `cai.member.63.distribution_remove` — distribution-remove (ändern mit Bestätigung) · Scopes: `member.read.basic`, `club.write`
- `cai.member.64.position_assignment_list` — position-assignment-list (lesen) · Scopes: `member.read.basic`
- `cai.member.65.position_assign` — position-assign (ändern mit Bestätigung) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.66.position_assignment_update` — position-assignment-update (ändern) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.67.position_assignment_end` — position-assignment-end (ändern mit Bestätigung) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.68.position_assignment_delete` — position-assignment-delete (ändern mit Bestätigung) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.69.department_assignment_list` — department-assignment-list (lesen) · Scopes: `member.read.basic`
- `cai.member.70.department_assign` — department-assign (ändern mit Bestätigung) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.71.department_unassign` — department-unassign (ändern mit Bestätigung) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.72.department_members` — department-members (lesen) · Scopes: `member.read.basic`
- `cai.member.73.birthday_list` — birthday-list (lesen) · Scopes: `member.read.basic`
- `cai.member.74.member_statistics` — member-statistics (lesen) · Scopes: `member.read.basic`
- `cai.member.75.duplicate_candidates` — duplicate-candidates (lesen) · Scopes: `member.read.details`
- `cai.member.76.duplicate_merge` — duplicate-merge (ändern mit Bestätigung) · Scopes: `member.read.details`, `admin.write`
- `cai.member.77.import_check` — import-check (lesen) · Scopes: `member.read.details`
- Felder und Werte: `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"member"}'` (`club_id` setzt die Anmeldung — nie in `--input`)

**team**

- `cai.team.01.list` — list (lesen) · Scopes: `club.read`
- `cai.team.02.show` — show (lesen) · Scopes: `club.read`
- `cai.team.03.create` — create (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.team.04.update` — update (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.team.05.delete` — delete (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.team.06.member_list_add_update_remove` — member list|add|update|remove (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.team.07.resource_list_add_update_remove` — resource list|add|update|remove (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.teams.01.list` — list (lesen) · Scopes: `club.read`
- `cai.teams.02.show` — show (lesen) · Scopes: `club.read`
- `cai.teams.03.create` — create (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.04.update` — update (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.05.archive` — archive (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.06.season_list` — season list (lesen) · Scopes: `club.read`
- `cai.teams.07.season_create` — season create (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.08.season_correct` — season update (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.09.season_activate` — season activate (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.10.season_complete` — season complete (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.11.roster_list` — roster show (lesen) · Scopes: `club.read`
- `cai.teams.12.roster_add` — roster add (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.13.roster_update` — roster update (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.14.roster_remove` — roster remove (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.15.roster_carry_over_preview` — roster carry-over --preview (lesen) · Scopes: `club.read`
- `cai.teams.16.roster_carry_over` — roster carry-over (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.17.competition_list` — competition list (lesen) · Scopes: `club.read`
- `cai.teams.18.competition_create` — competition create (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.teams.19.competition_update` — competition update (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.teams.20.competition_delete` — competition delete (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.teams.21.ical_list` — ical list (lesen) · Scopes: `club.read`
- `cai.teams.22.ical_create` — ical create (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.teams.23.ical_preview` — ical preview (ändern) · Scopes: `admin.write`
- `cai.teams.24.ical_activate` — ical activate (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.teams.25.ical_deactivate` — ical deactivate (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.teams.26.sync_now` — sync now (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.teams.27.sync_runs` — sync runs (lesen) · Scopes: `club.read`
- `cai.teams.28.clarification_list` — sync clarifications (lesen) · Scopes: `club.read`
- `cai.teams.29.clarification_resolve` — sync resolve (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.teams.30.termin_list` — termin list (lesen) · Scopes: `club.read`
- `cai.teams.31.termin_create` — termin create (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.32.termin_update` — termin update (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.teams.33.sync_duplicates` — sync duplicates (lesen) · Scopes: `club.read`
- `cai.teams.34.sync_duplicates_cleanup` — sync duplicates remove (ändern mit Bestätigung) · Scopes: `admin.write`
- Felder und Werte: `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"team"}'` (`club_id` setzt die Anmeldung — nie in `--input`)
<!-- /gen:docs -->

## Fehler

- `PERMISSION_DENIED` — die Vereinsrolle erlaubt das Anlegen, Ändern oder Löschen von Mitgliedern,
  Familien, Teams oder Kadereinträgen nicht, obwohl die Anmeldung die nötigen Scopes trägt. Siehe
  `comvenio help fehler PERMISSION_DENIED`.
- `VALIDATION_FAILED` — ein Feld in der Eingabe fehlt, ist nicht erlaubt oder hat das falsche Format,
  etwa beim Anlegen eines Mitglieds, einer Familie oder eines Teams. Siehe
  `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND` — die angegebene Mitglieds-, Familien-, Team- oder Kader-ID gehört zu keinem sichtbaren
  Eintrag im verbundenen Verein. Siehe `comvenio help fehler NOT_FOUND`.
- `CONFLICT` — ein Mitglied ist bereits demselben Team zugeordnet, oder eine Änderung widerspricht dem
  aktuellen Zustand. Siehe `comvenio help fehler CONFLICT`.
- `SCOPE_REQUIRED` — die Anmeldung wurde ohne den für eine Schreibaktion nötigen Scope erteilt. Siehe
  `comvenio help fehler SCOPE_REQUIRED`.
- `OUTCOME_UNKNOWN` — eine kritische Action (Löschen, Kader- oder Ressourcen-Prioritäts-Änderungen)
  wurde nach `action confirm` nicht eindeutig bestätigt; vor einer Wiederholung erst mit einem
  Lesebefehl den Stand prüfen. Siehe `comvenio help fehler OUTCOME_UNKNOWN`.
- `USAGE_ERROR` — ein Befehl, den es im CLI nicht mehr gibt; mit `comvenio action list` die
  passende Action suchen. Siehe `comvenio help fehler USAGE_ERROR`.
