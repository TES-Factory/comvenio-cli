---
id: aufgaben
kategorie: thema
domaenen: [task]
stichwoerter: [aufgaben, checklisten, zuweisungen, erinnerung, notizen]
---

# Aufgaben

## Wozu

Mit Aufgaben lassen sich Arbeiten im Verein planen, Mitgliedern zuweisen, mit Checklisten und Notizen begleiten und abschließen — jede Aufgabe bezieht sich dabei auf einen fachlichen Kontext wie einen Verein, eine Veranstaltung, ein Objekt, eine Sitzung oder eine Versorgung.

## Voraussetzungen und Rechte

Anmeldung mit `comvenio login`; welche Actions dein Verein freigibt und welche Scopes sie brauchen, zeigt `comvenio action list --json`.

## Abläufe

### Enums

| Feld | Werte |
|---|---|
| `status` | `open`, `in_progress`, `completed`, `cancelled` |
| `priority` | `low`, `medium`, `high` |
| `context_type` | `club`, `event`, `object`, `meeting`, `supply` |

### Aufgabe anlegen (`cai.task.05.create`)

1. Zuerst einen Context finden (`cai.task.11.context_list_show_create_update_delete`, `operation: list`) oder anlegen (`operation: create`): Der Context beschreibt, worauf sich die Aufgabe bezieht.
2. Die `id` aus der Context-Antwort als `task_context_id` für die Aufgabe verwenden. Für eine Aufgabe ohne Bezug zu Veranstaltung, Objekt, Meeting oder Vorrat gilt `context_type: club` mit der Vereinskennung als `context_id` (zeigt `comvenio whoami --json`); ein vorhandener Vereins-Context aus der Liste wird wiederverwendet.
3. Aufgabe mit `title` und `task_context_id` anlegen; beides ist Pflicht. Ein Fälligkeitsdatum (`due_date`) wird als ISO-Zeitpunkt angegeben.
4. Optional ein Mitglied zuweisen (siehe unten).

Mehrere Aufgaben lassen sich inklusive Checklisten und Zuweisungen in einem Aufruf gemeinsam anlegen (`cai.task.06.bulk`); das ist `critical_write` und läuft über die Vorschau-/Bestätigungsfolge.

### Aufgabe ändern, abbrechen oder abschließen

`cai.task.07.update` ersetzt nur die tatsächlich gesetzten Felder in `changes`. `completed` und `cancelled` dürfen nicht wieder auf `open` zurückgesetzt werden. Zum Abschließen ist `cai.task.09.done` bequemer als ein Statuswechsel per Update: Er setzt den Status auf `completed`; der Abschlusszeitpunkt (`completed_at`) wird dabei ausdrücklich mitgegeben. `cai.task.10.delete` ist `critical_write`.

### Mitglied zuweisen (`cai.task.08.assign`)

Eine Zuweisung erwartet ausdrücklich eine Mitglieds-ID (`member_id`), keine Benutzer-ID, sowie optional `is_responsible`. Zuweisungen lassen sich über `cai.task.12.assignment_list_show_update_delete` vollständig lesen und aktualisieren (`reversible_write`); das Entfernen (`operation: delete`) ist `critical_write`.

### Schichten: Zusage, Freigabe und Anfrage

Nur DEV. Eine Schicht ist eine Aufgabe mit `system_task_type: assign_shift`. Jede Einteilung an einer Schicht hat einen Zustand `state`:

| `state` | Bedeutung | belegt einen Platz |
|---|---|---|
| `invited` | eingeladen: die Planung hat eingeteilt, die Zusage der Person fehlt | ja |
| `requested` | angefragt: die Person hat sich eingetragen, die Festleitung muss bestätigen | nein |
| `confirmed` | bestätigt | ja |

`bestaetigt_durch` sagt, wie eine Einteilung bestätigt wurde: `zusage` (die Person hat zugesagt), `uebernahme` (freigegebene Schicht übernommen), `planer_selbst` (die Planung hat sich selbst eingeteilt), `anfrage_bestaetigt` (Anfrage bestätigt) oder `bestand` (stand schon vor der Umstellung fest, ohne persönliche Zusage); an Aufgaben ohne Schicht ist es leer. `state_changed_at` ist der Zeitpunkt des letzten Wechsels. `cai.task.12` `list` und `show` sowie die Einteilungen in `cai.task.02.show` zeigen alle drei Felder.

**Freigabe zur Übernahme (`self_takeover`).** Wer die Schicht planen darf (`manage_tasks`), setzt in `cai.task.05.create`, `cai.task.06.bulk` (je Aufgabe) und `cai.task.07.update` das Feld `self_takeover` (`true`/`false`, Vorgabe `false`). Ohne Planungsrecht lehnt Comvenio das Feld ab. Ist die Schicht freigegeben, ist ein Selbsteintrag sofort `confirmed`. **Ohne Freigabe ist ein Selbsteintrag eine Anfrage** (`requested`), die die Festleitung bestätigt oder ablehnt.

**Einteilen (`cai.task.08.assign`).** Die CLI sendet dabei immer den Abfrageparameter `zustaende=1` (kein eigener Kopf). Teilt die Planung eine andere Person ein, ist das eine Einladung (`invited`); teilt sie sich selbst ein, ist es `confirmed`. Ein Mitglied ohne Planungsrecht kann nur sich selbst eintragen: an einer freigegebenen Schicht `confirmed`, sonst `requested`. Die Antwort nennt `state` und `bestaetigt_durch`. Einteilungen über `cai.task.06.bulk` sind an Schichten immer Einladungen und verlangen `manage_tasks` für die Schicht (sonst `einteilung_nur_planer`).

**Belegung (`besetzung`).** Jede Schicht in `cai.task.02.show`, `cai.task.01.list` und in den Antworten von Anlegen und Ändern trägt `besetzung`: `soll`, `obergrenze`, `bestaetigt`, `eingeladen`, `angefragt` (nur mit Planungsrecht, sonst `null`), `fehlt`, `frei` (`null` = unbegrenzt), `buchbar` und `self_takeover`. Die CLI rechnet nichts davon selbst nach; an Aufgaben ohne Schicht fehlt das Feld.

**Bestätigen, ablehnen, zusagen (`cai.task.12`).**

- `operation: confirm` (Planung, `manage_tasks`): bestätigt eine Anfrage; Antwort ist die Einteilung mit `state: confirmed`.
- `operation: reject` (Planung, `critical_write` mit Vorschau): lehnt eine Anfrage ab und löscht sie; Antwort `{"rejected": true, "id": …}`. Eine inzwischen bestätigte Einteilung bleibt (`zustand_passt_nicht`).
- `operation: respond` mit `zusage` (`true`/`false`, nur die eingeladene Person selbst): `true` sagt zu (Antwort: die Einteilung mit `state: confirmed`), `false` sagt ab und löscht die Einladung (Antwort `{"declined": true, "id": …}`, „abgesagt“).

Jede dieser Operationen schreibt genau einmal. Passt die Antwort nach dem Speichern nicht zu dieser Form, meldet die CLI `SAVED_RESPONSE_UNREADABLE` mit der Kennung der Einteilung: Die Änderung ist gespeichert, nicht wiederholen, sondern mit `show` ansehen.

**Ablehnungen mit Grund** (Fehler `CONFLICT`, der Grund steht in `detail`; es wurde nichts geändert):

| Grund | Bedeutung |
|---|---|
| `anfrage_noetig` | Die Schicht ist nicht freigegeben und der Aufruf kannte die Zustände nicht, oder es besteht schon eine Einladung oder Anfrage. CLI aktualisieren, mit `show` den Zustand ansehen. |
| `schicht_voll` | kein freier Platz mehr |
| `ueberschneidung` | Die Schicht überschneidet sich mit einer eigenen Einladung oder bestätigten Einteilung. |
| `zustand_passt_nicht` | Die Einteilung ist nicht im nötigen Zustand (zusagen nur aus `invited`, bestätigen und ablehnen nur aus `requested`). |
| `schicht_begonnen` | geht nur vor Beginn der Schicht (bestätigen, absagen) |
| `schicht_vorbei` | zusagen geht nur bis zum Ende der Schicht |
| `schicht_abgesagt`, `schicht_abgeschlossen` | Die Schicht ist abgesagt bzw. abgeschlossen. |
| `keine_schicht` | Zusagen, bestätigen und ablehnen gibt es nur an Schichten. |
| `typwechsel_mit_einteilungen` | Den Typ einer Aufgabe mit Einteilungen von oder zu Schicht erst nach dem Austragen ändern. |

Dazu `einteilung_nur_planer` (`PERMISSION_DENIED`: Einteilungen an Schichten in einer Sammelanlage brauchen `manage_tasks`) `mitglied_unbekannt` (`NOT_FOUND`: das Mitglied gibt es im Verein der Schicht nicht oder es ist nicht aktiv) und `nicht_gefunden` (`NOT_FOUND` bei `confirm`, `reject`, `respond`: die Einteilung gibt es nicht mehr oder sie gehört nicht dir; eine neu gestellte Anfrage hat eine neue Kennung). `mitglied_nicht_pruefbar` und `mitglieder_nicht_verfuegbar` (`CONFLICT`) heißen: Die Mitgliedschaft ließ sich gerade nicht prüfen, es wurde nichts geschrieben; später mit demselben Aufruf erneut senden.

### Festtag einer Aufgabe oder Schicht (`day_event_id`)

Nur DEV (festival-areas v1 § 3 Nr. 5). Bei einem Fest, dessen Bereiche zusammengeführt sind (`cai.event.44.area_merge`), liegen Aufgaben und Schichten am Bereich des ganzen Fests; der Festtag steht an der Aufgabe. `cai.task.05.create`, `cai.task.06.bulk` (je Aufgabe) und `cai.task.07.update` nehmen dafür das Feld `day_event_id`: die Kennung des Festtags (UUID) oder `null` für das ganze Fest. Ohne das Feld gilt beim Anlegen das ganze Fest, beim Ändern bleibt der Tag unverändert; `null` beim Ändern stellt die Aufgabe wieder auf das ganze Fest.

Comvenio prüft, dass der Tag zum Fest des Bereichs gehört und der Bereich an diesem Tag aktiv ist; die Antwort nennt `day_event_id` nur, wenn ein Tag gesetzt ist. Kommt die Antwort ohne den gesendeten Tag zurück, meldet die CLI `SAVED_RESPONSE_UNREADABLE` mit der Kennung: Die Aufgabe ist gespeichert, aber ohne bestätigten Tag; mit `cai.task.02.show` ansehen, nicht wiederholen. Ablehnungen (es wurde nichts geschrieben): `task_day_tag_nicht_im_fest` (Tag gehört nicht zum Fest des Bereichs, oder die Aufgabe liegt an keinem Bereich), `task_day_fest_nicht_umgestellt` (Bereiche des Fests noch nicht zusammengeführt), `task_day_bereich_tag_inaktiv` (Bereich an diesem Tag nicht aktiv), `task_day_tag_passt_nicht` (die Aufgabe gehört zur Checkliste eines anderen Festtags), `task_day_pruefung_nicht_moeglich` (`CONFLICT`: der Tag ließ sich gerade nicht prüfen, später erneut senden).

### „Ich helfe gern“: Hilfsangebot für ein Fest (`cai.task.15.help_offer`)

Nur DEV (shift-confirmation v1.1). Ein Mitglied sagt damit: Ich will bei diesem Fest helfen, auch ohne eine bestimmte Schicht. Das Angebot ist keine Einteilung: Es belegt keinen Platz, gibt keine Rechte, erscheint nicht im Bereichs-Team und nicht öffentlich, und niemand wird benachrichtigt. Es enthält nur, dass die Person helfen will, und wann sie das gesagt hat — keinen Text, keine Tage, keine Kontaktdaten. Jede Operation handelt für die angemeldete Person; für eine andere Person gibt es kein Feld. `festival_event_id` ist immer die Kennung des Fests (Festwurzel), nie die eines Festtags.

| `operation` | Eingabe | Wirkung und Antwort |
|---|---|---|
| `help_offer_get` | `festival_event_id` | eigener Stand: `{festival_event_id, angeboten, angeboten_at}` |
| `help_offer_set` | `festival_event_id` | Angebot setzen; mehrfach senden ändert nichts (`angeboten_at` bleibt). Antwort wie `help_offer_get` mit `angeboten: true` |
| `help_offer_withdraw` | `festival_event_id` | Angebot zurückziehen; es wird gelöscht. Antwort mit `angeboten: false`. Geht auch nach dem Fest und während einer Umstellung |
| `help_offers_list` | `festival_event_id`, `nur_ohne_einsatz` (`true`/`false`, Vorgabe `false`) | Liste für die Planung, nur mit „Aufgaben verwalten“ (`manage_tasks`) als Vereinsrolle am Fest und Sicht auf das Fest: `{festival_event_id, stand, gesamt, ohne_einsatz, angebote: [{member_id, angeboten_at, einsatz, anfrage_offen}]}` |
| `help_offers_mine` | – | alle eigenen Angebote: `{angebote: [{offer_id, angeboten_at, fest}]}`; `fest` ist `{festival_event_id, titel, beginn}` oder `null`, wenn du das Fest nicht mehr sehen darfst |
| `help_offer_withdraw_mine` | `offer_id` | eigenes Angebot über seine Kennung zurückziehen, auch ohne Sicht auf das Fest: `{offer_id, angeboten: false}` |

- **Liste:** nur Kennungen, keine Namen und keine Kontaktdaten; Namen liefert die Mitgliederliste. `einsatz: true` heißt: Die Person ist an einer Schicht des Fests eingeladen oder bestätigt. `anfrage_offen` zählt ihre offenen Anfragen nur an Schichten, die du planen darfst. `gesamt` zählt alle Angebote aktiver Mitglieder, `ohne_einsatz` die ohne Einsatz. Mit `nur_ohne_einsatz: true` stehen nur Angebote ohne Einsatz in `angebote`. Eingeteilt wird wie bisher mit `cai.task.08.assign` (Einladung).
- **Sichtbarkeit:** Wer helfen will, sehen nur Personen mit `manage_tasks` am Fest; ohne dieses Recht antwortet Comvenio wie bei einem unbekannten Fest.
- **Löschung:** Ein Angebot wird beim Zurückziehen gelöscht, beim Austritt aus dem Verein, nach dem Ende des Fests und beim Löschen des Fests. Nach dem Ende oder einer Absage zeigt die Liste keine Angebote mehr.
- **Gespeichert, aber unlesbar:** Passt die Antwort von `help_offer_set`, `help_offer_withdraw` oder `help_offer_withdraw_mine` nach dem Speichern nicht zu dieser Form, meldet die CLI `SAVED_RESPONSE_UNREADABLE` mit der Kennung des Fests bzw. Angebots; nicht wiederholen, mit `help_offer_get` oder `help_offers_mine` nachsehen.

**Ablehnungen mit Grund** (in `detail`; es wurde nichts geändert):

| Grund | Bedeutung |
|---|---|
| `help_offer_nicht_gefunden` (`NOT_FOUND`) | Fest unbekannt, aus einem anderen Verein oder nicht sichtbar, keine aktive Mitgliedschaft; bei der Liste auch: `manage_tasks` am Fest fehlt; bei `help_offer_withdraw_mine`: das Angebot gehört nicht dir oder ist schon gelöscht |
| `help_offer_keine_festwurzel` | Das ist ein Festtag; die Kennung des Fests angeben (`parent_event_id` des Festtags) |
| `help_offer_kein_fest` | Die Veranstaltung ist kein Fest |
| `help_offer_fest_vorbei` | Das Fest ist vorbei oder abgesagt; kein neues Angebot, keine Liste mehr. Zurückziehen geht weiter |
| `help_offer_fest_wird_umgestellt` | Die Bereiche des Fests werden gerade zusammengeführt; später erneut senden |
| `help_offer_zu_viele_angebote` | Das Fest hat schon 2000 Angebote |
| `help_offer_pruefung_nicht_moeglich` | Sicht oder Mitgliedschaft ließen sich gerade nicht prüfen; nichts gespeichert, nie eine leere Liste. Später erneut senden |

### Hinweise an Schichten (Planungswarnungen)

Nur DEV (fest-planungswarnungen v1). Eine Schicht ist eine Aufgabe mit `system_task_type: assign_shift`. Wer die Schicht planen darf, bekommt in der Antwort von `cai.task.05.create`, `cai.task.06.bulk` (je Aufgabe), `cai.task.07.update`, `cai.task.08.assign` und `cai.task.09.done` ein Feld `warnings`; gespeichert wird trotzdem. Jeder Eintrag hat `code` und einen festen `text`:

- `ausserhalb_fest`: „Die Zeit liegt außerhalb des Fests.“ (Kontext einer Veranstaltung, die Schicht liegt außerhalb ihres Fests)
- `doppelt_eingeteilt` mit `member_id`: „Diese Person ist zur selben Zeit schon in einer anderen Schicht eingeteilt.“ Die andere Schicht wird nicht genannt; den Namen zur `member_id` liefert die Mitgliederliste.
- `pruefung_unvollstaendig`: „Ob die Schicht im Zeitraum des Fests liegt, ließ sich gerade nicht prüfen.“ Später erneut lesen.
- `aufbau_nach_beginn`: „Der Aufbau liegt nicht vor dem Beginn des Fests.“ (nur bei `task_phase: preparation`)
- `abbau_vor_ende`: „Der Abbau liegt nicht nach dem Ende des Fests.“ (nur bei `task_phase: followup`)
- `zu_weit_vom_fest`: „Die Zeit liegt mehr als 14 Tage vom Fest entfernt.“ (nur bei Aufbau oder Abbau)
- `unbekannt`: „Unbekannter Hinweis des Dienstes.“ Ein Hinweis, den diese CLI noch nicht kennt; die CLI aktualisieren.

**Aufbau und Abbau (`task_phase`).** An einer Schicht (`system_task_type: assign_shift`) bedeutet `task_phase: preparation` Aufbau und `followup` Abbau (`execution` oder kein Wert: Schicht während des Fests). Aufbau muss vor dem Beginn des Fests liegen (sonst `aufbau_nach_beginn`), Abbau nach dem Ende (sonst `abbau_vor_ende`); beide höchstens 14 Tage vom Fest entfernt (sonst `zu_weit_vom_fest`; 14 Tage sind 336 Stunden). Aufbau und Abbau bekommen kein `ausserhalb_fest`; `doppelt_eingeteilt` gilt weiter. Gespeichert wird trotzdem.

Eine leere Liste heißt: geprüft, nichts gefunden. Fehlt das Feld, wurde nicht geprüft (keine Schicht, kein Planungsrecht oder ein älterer Stand von Comvenio). Die CLI rechnet keine Warnung selbst nach. Trägt sich ein Mitglied selbst in eine überschneidende Schicht ein, lehnt Comvenio weiterhin ab.

### Contexts, Notizen und Checklisten pflegen

- `cai.task.11.context_list_show_create_update_delete` verwaltet Contexts; Löschen ist `critical_write`.
- `cai.task.13.note_list_add_update_delete` verwaltet Notizen (`content`); Löschen ist `critical_write`.
- `cai.task.14.checklist_list_add_update_toggle_delete_reorder` verwaltet Checklisten-Einträge, inklusive Umschalten (`toggle`, erledigt/offen); Löschen und Neusortieren (`reorder`) sind `critical_write`.

### Eigene Aufgaben-Erinnerung setzen

Noch nicht als Action verfügbar — in der Web-App erledigen.

### Abgrenzung

Interne Automatisierungsrouten, spezielle Abstimmungs- und Planungsmatrix-Modelle sowie übergreifende Aufräum-Endpunkte sind keine allgemeinen Vereins-Actions. Der übliche Aufgaben-, Context-, Zuweisungs-, Notiz- und Checklisten-Workflow ist vollständig über die hier beschriebenen Actions erreichbar.

## Beispiele

```bash
comvenio action call cai.task.11.context_list_show_create_update_delete \
  --input '{"operation":"list","limit":50,"offset":0}'

comvenio action call cai.task.11.context_list_show_create_update_delete \
  --input '{"operation":"create","context":{"context_type":"event","context_id":"<event-id>","is_default":false}}'
```

```bash
comvenio action call cai.task.01.list --input '{"operation":"list","limit":50,"offset":0}'
comvenio action call cai.task.01.list --input '{"operation":"mine","limit":50,"offset":0}'
comvenio action call cai.task.02.show --input '{"task_id":"<task-id>"}'
comvenio action call cai.task.03.show_subtasks --input '{"task_id":"<task-id>"}'
comvenio action call cai.task.04.show_chain --input '{"task_id":"<task-id>"}'
```

`operation: mine` liefert die dem aktuellen Benutzer zugewiesenen Aufgaben.

```bash
comvenio action call cai.task.05.create --input '{
  "task": {
    "title": "Getränkestand besetzen",
    "task_context_id": "<task-context-id>",
    "description": "Zwei Schichten einteilen",
    "priority": "high",
    "status": "open",
    "department_id": "<department-id>",
    "due_date": "2026-07-20T18:00:00+02:00"
  }
}'
```

```bash
comvenio action call cai.task.06.bulk --input '{
  "items": [
    {
      "task": { "title": "Dartboards aufbauen", "task_context_id": "<task-context-id>", "priority": "high" },
      "checklist_items": [{ "title": "Werkzeug prüfen", "order_index": 0 }],
      "assignments": [{ "member_id": "<member-id>", "is_responsible": true }]
    }
  ]
}'
# Antwort liefert preview_id, confirmation_token, Ziel, Ist-Stand, Unterschied und Risiko
comvenio action confirm \
  --preview-id <preview-id> \
  --confirmation-token=<confirmation-token> \
  --idempotency-key <idempotency-key>
```

```bash
comvenio action call cai.task.07.update --input '{"task_id":"<task-id>","changes":{"title":"Neuer Titel","priority":"medium"}}'
comvenio action call cai.task.07.update --input '{"task_id":"<task-id>","changes":{"status":"in_progress"}}'
comvenio action call cai.task.07.update --input '{"task_id":"<task-id>","changes":{"status":"cancelled"}}'
comvenio action call cai.task.09.done --input '{"task_id":"<task-id>","completed_at":"2026-07-20T19:00:00+02:00"}'

comvenio action call cai.task.10.delete --input '{"task_id":"<task-id>"}'
# Antwort liefert preview_id, confirmation_token, Ziel, Ist-Stand, Unterschied und Risiko
comvenio action confirm \
  --preview-id <preview-id> \
  --confirmation-token=<confirmation-token> \
  --idempotency-key <idempotency-key>
```

```bash
comvenio action call cai.task.08.assign --input '{"task_id":"<task-id>","assignment":{"member_id":"<member-id>","is_responsible":true}}'

comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"list","task_id":"<task-id>"}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"show","assignment_id":"<assignment-id>"}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"update","assignment_id":"<assignment-id>","is_responsible":false}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"delete","assignment_id":"<assignment-id>"}'

# Schichten (nur DEV): Anfrage bestätigen oder ablehnen, Einladung zusagen oder absagen
comvenio action call cai.task.07.update --input '{"task_id":"<shift-id>","changes":{"self_takeover":true}}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"confirm","assignment_id":"<assignment-id>"}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"reject","assignment_id":"<assignment-id>"}'
comvenio action call cai.task.12.assignment_list_show_update_delete --input '{"operation":"respond","assignment_id":"<assignment-id>","zusage":true}'
```

```bash
comvenio action call cai.task.11.context_list_show_create_update_delete --input '{"operation":"show","context_id":"<context-id>"}'
comvenio action call cai.task.11.context_list_show_create_update_delete --input '{"operation":"update","context_id":"<context-id>","is_default":true}'
comvenio action call cai.task.11.context_list_show_create_update_delete --input '{"operation":"delete","context_id":"<context-id>"}'

comvenio action call cai.task.13.note_list_add_update_delete --input '{"operation":"list","task_id":"<task-id>"}'
comvenio action call cai.task.13.note_list_add_update_delete --input '{"operation":"add","task_id":"<task-id>","content":"Getränkebestellung geprüft"}'
comvenio action call cai.task.13.note_list_add_update_delete --input '{"operation":"update","note_id":"<note-id>","content":"Aktualisierter Text"}'
comvenio action call cai.task.13.note_list_add_update_delete --input '{"operation":"delete","note_id":"<note-id>"}'

comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"list","task_id":"<task-id>"}'
comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"add","task_id":"<task-id>","item":{"title":"Getränke bestellen","order_index":0}}'
comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"update","item_id":"<item-id>","changes":{"title":"Getränke bestellen (60 Kästen)"}}'
comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"toggle","item_id":"<item-id>"}'
comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"delete","item_id":"<item-id>"}'
comvenio action call cai.task.14.checklist_list_add_update_toggle_delete_reorder --input '{"operation":"reorder","task_id":"<task-id>","ordered_ids":["<item-id-1>","<item-id-2>"]}'
```

Löschende und neusortierende Checklisten-Aufrufe, das Löschen von Context, Notiz oder Zuweisung und `bulk` sind `critical_write` und laufen über dieselbe Vorschau-/Bestätigungsfolge wie oben bei `cai.task.10.delete` gezeigt. Die geprüften Felder je Action zeigt zusätzlich `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"task"}'`.

```bash
# Festtag einer Schicht (nur DEV): Tag setzen oder wieder auf das ganze Fest stellen
comvenio action call cai.task.07.update --input '{"task_id":"<shift-id>","changes":{"day_event_id":"<festtag-id>"}}'
comvenio action call cai.task.07.update --input '{"task_id":"<shift-id>","changes":{"day_event_id":null}}'

# „Ich helfe gern“ (nur DEV)
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offer_set","festival_event_id":"<fest-id>"}'
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offer_get","festival_event_id":"<fest-id>"}'
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offer_withdraw","festival_event_id":"<fest-id>"}'
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offers_list","festival_event_id":"<fest-id>","nur_ohne_einsatz":true}'
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offers_mine"}'
comvenio action call cai.task.15.help_offer --input '{"operation":"help_offer_withdraw_mine","offer_id":"<offer-id>"}'
```

## Befehle und Actions

<!-- gen:docs befehle -->

**task**

- `cai.task.01.list` — list, mine (lesen) · Scopes: `task.read`, `club.read`
- `cai.task.02.show` — show (lesen) · Scopes: `task.read`
- `cai.task.03.show_subtasks` — show (lesen) · Scopes: `task.read`
- `cai.task.04.show_chain` — show (lesen) · Scopes: `task.read`
- `cai.task.05.create` — create (ändern) · Scopes: `task.write`
- `cai.task.06.bulk` — create (ändern mit Bestätigung) · Scopes: `task.write`
- `cai.task.07.update` — update (ändern) · Scopes: `task.write`
- `cai.task.08.assign` — assign (ändern) · Scopes: `task.write`
- `cai.task.09.done` — complete (ändern) · Scopes: `task.write`
- `cai.task.10.delete` — delete (ändern mit Bestätigung) · Scopes: `task.write`
- `cai.task.11.context_list_show_create_update_delete` — list, show, create, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `task.read`, `task.write`
- `cai.task.12.assignment_list_show_update_delete` — list, show, update, delete, confirm, reject, respond (lesen, ändern, ändern mit Bestätigung) · Scopes: `task.read`, `task.write`
- `cai.task.13.note_list_add_update_delete` — list, add, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `task.read`, `task.write`
- `cai.task.14.checklist_list_add_update_toggle_delete_reorder` — list, add, update, toggle, delete, reorder (lesen, ändern, ändern mit Bestätigung) · Scopes: `club.read`, `task.write`
- `cai.task.15.help_offer` — help_offer_get, help_offer_set, help_offer_withdraw, help_offers_list, help_offers_mine, help_offer_withdraw_mine (lesen, ändern) · Scopes: `task.read`, `task.write`
- Felder und Werte: `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"task"}'` (`club_id` setzt die Anmeldung — nie in `--input`)
<!-- /gen:docs -->

## Fehler

- `VALIDATION_FAILED` — ein Pflichtfeld wie Titel oder Kontext-ID fehlt, oder ein Statuswechsel ist unzulässig (etwa zurück auf `open`). Mehr: `comvenio help fehler VALIDATION_FAILED`
- `NOT_FOUND` — Aufgabe, Context, Zuweisung, Notiz oder Checklisten-Eintrag existiert nicht oder ist nicht sichtbar. Mehr: `comvenio help fehler NOT_FOUND`
- `PERMISSION_DENIED` — die Scopes stimmen, aber die Vereinsrolle erlaubt diese Aufgaben-Aktion nicht. Mehr: `comvenio help fehler PERMISSION_DENIED`
- `SCOPE_REQUIRED` — der Anmeldung fehlt der nötige Aufgaben-Scope, etwa zum Schreiben. Mehr: `comvenio help fehler SCOPE_REQUIRED`
- `CONFLICT` — die Aufgabe wurde inzwischen geändert oder erlaubt den gewünschten Statuswechsel in ihrem aktuellen Zustand nicht. Mehr: `comvenio help fehler CONFLICT`
- `OUTCOME_UNKNOWN` — bei einer ändernden Action blieb die Serverantwort aus; vor einer Wiederholung mit einer lesenden Action prüfen, ob die Änderung schon angekommen ist. Mehr: `comvenio help fehler OUTCOME_UNKNOWN`
