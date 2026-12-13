---
id: wochenvorschau
kategorie: thema
domaenen: [weekly-preview]
stichwoerter: [wochenvorschau, wochenendvorschau, wochenende, flyer, vorlage, template, telegram, plan, umstellung, entwurf]
---

# Wochenvorschau

## Wozu

Die Wochenvorschau erstellt automatisch einen Entwurf mit den anstehenden Terminen einer Abteilung
— zur Freigabe in Web oder App und danach zum Veröffentlichen. Vorlagen bestimmen dabei das
Design des Entwurfs.

Comvenio stellt die Wochenvorschau Verein für Verein auf einen neuen Ablauf um. Das CLI fragt vor
jedem Aufruf selbst nach, wie weit der eigene Verein ist, und nimmt den passenden Weg; der Aufruf
bleibt derselbe. Woran du den Stand erkennst:

| Stand des Vereins | `weekly_preview_create` antwortet | `weekly_preview_list` |
|---|---|---|
| noch nicht umgestellt | `run_id`, `plan_id`, `function_run_id`, `status` (etwa `awaiting_approval`); `weekly_preview_id` ist `null` | braucht `plan_id` |
| umgestellt | `weekly_preview_id` und `status` (`entwurf`, `freigegeben`, `veroeffentlicht`, `abgelehnt`, `ersetzt`, `gesperrt`); `run_id`, `plan_id`, `function_run_id` sind `null` | ohne Pflichtfeld; filtert auf Wunsch nach `department_id` und `plan_id` |
| wird gerade umgestellt | Fehler `weekly_preview_switch_in_progress`, es wird nichts angelegt | ebenso |

## Voraussetzungen und Rechte

Anmeldung mit `comvenio login`; welche Actions dein Verein freigibt und welche Scopes sie
brauchen, zeigt `comvenio action list --json`. Gleiche Rechte wie der Knopf in der Web-App: die
Vereinsrolle braucht das Recht, Vereinseinstellungen zu verwalten, oder das Recht, Veranstaltungen
der jeweiligen Abteilung zu verwalten. Freigeben, ablehnen, sperren und berichtigen geht nur in Web
oder App, nie über das CLI.

## Abläufe

### Wochenvorschau erstellen

1. `comvenio action call cai.club.11.weekly_preview_create --input '{"department_id":"<department-id>","range":"next_week","telegram":false}'`
   erstellt eine Vorschau für die kommende Woche.
2. Ohne `"team_ids"` fließen alle Mannschaften der Abteilung ein; mit
   `"team_ids":["<team-id-a>","<team-id-b>"]` nur die genannten. `"event_ids"` wählt einzelne
   Termine aus.
3. `"range"` ist `next_week`, `next_7_days` oder `weekend`; mit `"telegram": true` geht der
   Entwurf nach der Freigabe zusätzlich an die verknüpften Telegram-Chats.
4. Die Action ist `critical_write`: Der Aufruf liefert zunächst eine Vorschau mit `preview_id` und
   `confirmation_token`; der Entwurf selbst entsteht erst mit der Bestätigung und wartet danach in
   Web oder App auf die Freigabe.
5. Vorschau prüfen, dann bestätigen:
   `comvenio action confirm --preview-id <preview-id> --confirmation-token=<confirmation-token> --idempotency-key <schlüssel>`.
   Der Idempotenzschlüssel macht eine Wiederholung sicher: Bricht die Bestätigung durch
   Zeitüberschreitung ab, hat der Dienst eventuell trotzdem weitergearbeitet — derselbe Schlüssel
   liefert dann denselben Entwurf statt einen zweiten.
6. Optional `"idempotency_key"` (1 bis 120 Zeichen) in der Eingabe: Derselbe Schlüssel mit
   denselben Angaben liefert dieselbe Wochenvorschau; derselbe Schlüssel mit anderen Angaben wird
   abgelehnt (`idempotency_conflict`).

### Wochenendvorschau (Freitag bis Sonntag)

1. `"range":"weekend"` erstellt eine Wochenendvorschau für das kommende Wochenende, Freitag 00:00
   bis Sonntag 24:00 (deutsche Zeit). Läuft gerade ein Wochenende, gilt dieses ganze Wochenende,
   auch mit den schon vergangenen Terminen. Karte, Freigabe und Teilen-Seite sind dieselben wie bei
   der Wochenvorschau; nur der Titel heißt „Wochenendvorschau“ und die Leiste zeigt Fr, Sa, So.
2. **Nur für umgestellte Vereine.** Ist der Verein noch nicht umgestellt, sagt das CLI vor jedem
   Schreiben ab: `weekly_preview_weekend_unavailable` („Die Wochenendvorschau gibt es für diesen
   Verein noch nicht.“). Es entsteht keine Wochenvorschau an ihrer Stelle; wer eine Woche will,
   ruft ausdrücklich mit `next_week` oder `next_7_days` auf.
3. Wird der Verein gerade umgestellt, kommt wie bei jedem Zeitraum zuerst
   `weekly_preview_switch_in_progress`.
4. Kennt der Dienst das Wochenende noch nicht, kommt `weekly_preview_invalid`; auch dann wird nichts
   mit einer Woche nachgeholt.

### Automatisierungen mit Zeitraum ändern

`cai.club.21.automation_update` mit `"args"` sendet die Zeiträume mit, die dieses CLI kennt. Nutzt
die gespeicherte Automatisierung einen Zeitraum, den diese Fassung noch nicht kennt, ändert der
Dienst nichts und antwortet mit `automation_client_outdated`: Automatisierung mit
`cai.club.18.automation_show` neu lesen und das CLI aktualisieren. Änderungen ohne `"args"` (Name,
Zeitplan, Pause) gehen immer.

Eine Automatisierung mit `"range":"weekend"` speichert der Dienst (`cai.club.20.automation_create`,
`cai.club.21.automation_update`) nur als Vereinsautomatisierung und nur für einen umgestellten
Verein. Sonst ändert er nichts und antwortet mit `weekend_club_only` („Das Wochenende gibt es
bisher nur für Vereinsautomatisierungen.“) bzw. `weekend_not_switched` („Die Wochenendvorschau gibt
es für diesen Verein noch nicht.“).

### Wochenvorschauen ansehen

1. Umgestellter Verein:
   `comvenio action call cai.club.12.weekly_preview_list --input '{"limit":20}'` listet die neuesten
   Wochenvorschauen, die du lesen darfst; `"department_id"` grenzt auf eine Abteilung ein,
   `"plan_id"` auf die übernommenen Vorschauen einer früheren Routine.
2. Noch nicht umgestellter Verein:
   `comvenio action call cai.club.12.weekly_preview_list --input '{"plan_id":"<plan-id>","limit":20}'`
   (die Plan-ID stammt aus der Antwort von `weekly_preview_create`). Ohne `plan_id` kommt
   `weekly_preview_plan_id_required`.
3. Je Eintrag stehen Zeitraum, Termine und Stand. Die Antwort enthält nie den Teilen-Link oder
   seinen Schlüssel; den Link zeigt die Web-App nach der Freigabe.

### Vorlagen

Noch nicht als Action verfügbar — in der Web-App erledigen.

## Beispiele

```bash
comvenio action call cai.club.11.weekly_preview_create --input '{"department_id":"<department-id>","range":"next_week","telegram":false}'
comvenio action confirm --preview-id <preview-id> --confirmation-token=<confirmation-token> --idempotency-key <schlüssel>
comvenio action call cai.club.11.weekly_preview_create --input '{"department_id":"<department-id>","team_ids":["<team-id-a>","<team-id-b>"],"range":"next_7_days","telegram":true}'
comvenio action call cai.club.11.weekly_preview_create --input '{"department_id":"<department-id>","range":"weekend","telegram":false}'
comvenio action call cai.club.12.weekly_preview_list --input '{"department_id":"<department-id>","limit":20}'
comvenio action call cai.club.12.weekly_preview_list --input '{"plan_id":"<plan-id>","limit":20}'
```

## Befehle und Actions

<!-- gen:docs befehle -->

**weekly-preview**

- `cai.club.11.weekly_preview_create` — weekly-preview-create (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.club.12.weekly_preview_list` — weekly-preview-list (lesen) · Scopes: `club.read`
<!-- /gen:docs -->

## Fehler

- `CONFIRMATION_REQUIRED` — `weekly_preview_create` ist `critical_write` und legt ohne
  Bestätigung nur eine Vorschau an; erst `comvenio action confirm` löst sie aus. Mehr:
  `comvenio help fehler CONFIRMATION_REQUIRED`.
- `CONFIRMATION_EXPIRED` — die Vorschau ist abgelaufen, bevor sie bestätigt wurde; `create` erneut
  aufrufen. Mehr: `comvenio help fehler CONFIRMATION_EXPIRED`.
- `OUTCOME_UNKNOWN` — `action confirm` hat die Zeitgrenze überschritten oder endete mit einem
  Serverfehler; die Wochenvorschau kann trotzdem entstanden sein — nicht einfach wiederholen, erst
  mit `weekly_preview_list` prüfen. Mehr: `comvenio help fehler OUTCOME_UNKNOWN`.
- `CONFLICT` mit `weekly_preview_switch_in_progress` — „Die Wochenvorschau wird gerade umgestellt.
  Bitte versuche es in ein paar Minuten erneut.“ Es wurde nichts angelegt. Mehr:
  `comvenio help fehler CONFLICT`.
- `CONFLICT` mit `weekly_preview_moved` — „Die Wochenvorschau ist umgezogen. Bitte lade die Seite
  neu oder aktualisiere die Kommandozeile.“ Eine ältere CLI-Fassung hat den alten Weg genommen:
  CLI aktualisieren und erneut aufrufen.
- `CONFLICT` mit `weekly_preview_weekend_unavailable` — „Die Wochenendvorschau gibt es für diesen
  Verein noch nicht.“ Der Verein ist noch nicht umgestellt; es wurde nichts angelegt.
- `CONFLICT` mit `automation_client_outdated` — bei `cai.club.21.automation_update` mit `"args"`:
  die Automatisierung nutzt einen Zeitraum, den diese CLI-Fassung nicht kennt. Neu lesen, CLI
  aktualisieren.
- `CONFLICT` mit `idempotency_conflict` — „Diese Anfrage wurde schon mit anderen Angaben
  gestellt.“ Für neue Angaben einen neuen `idempotency_key` nehmen.
- `CONFLICT` mit `weekly_preview_source_unavailable` — „Die Termine konnten gerade nicht geladen
  werden. Bitte versuche es gleich noch einmal.“ Es wurde nichts angelegt.
- `VALIDATION_FAILED` — `department_id` fehlt, `range` ist ungültig, ein Feld passt nicht zum
  Eingabeschema, oder mit `weekly_preview_invalid` („Die Angaben für die Wochenvorschau passen
  nicht.“) bzw. `weekly_preview_plan_id_required` (Liste ohne `plan_id` bei einem noch nicht
  umgestellten Verein). Mehr: `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND` — der Plan ist unter der angegebenen Kennung nicht bekannt, oder mit
  `weekly_preview_not_found` („Wochenvorschau nicht gefunden“): die Anmeldung gehört nicht zu
  diesem Verein. Mehr: `comvenio help fehler NOT_FOUND`.
- `SCOPE_REQUIRED` — der Anmeldung fehlt `club.write` (zum Erstellen) oder `club.read` (zum
  Ansehen). Mehr: `comvenio help fehler SCOPE_REQUIRED`.
- `PERMISSION_DENIED` — die Vereinsrolle erlaubt das Erstellen oder Ansehen nicht; mit
  `weekly_preview_rights`: „Dafür brauchst du Veranstaltungsrechte in dieser Abteilung.“ Mehr:
  `comvenio help fehler PERMISSION_DENIED`.

Alle Meldungstexte mit Ursache und richtigem Weg: [Fehlerbilder](fehlerbilder.md).
