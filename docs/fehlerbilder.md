---
id: fehlerbilder
kategorie: uebersicht
domaenen: []
stichwoerter: [fehler, fehlerbilder, fehlercodes, ursache]
---

# comvenio CLI — Fehlerbild → Ursache → richtiger Weg

> Dieselben Stolpersteine kosten sonst wiederholt Zeit. Hier stehen sie nach
> dem Meldungstext, den man tatsächlich sieht.

## Grundsatz: nur noch die Browser-Anmeldung

Der Weg ist `comvenio login` (Browser, OAuth) und danach
`comvenio action list|call|confirm`. Ältere, klassische Befehle laufen unter
dieser Anmeldung **nicht** — das ist Absicht, kein Fehler: Vorgesehen ist
ausschließlich die Browser-Anmeldung mit Actions. Fehlt eine Funktion als
Action, wird sie über das Issue-Formular gemeldet.

**Die Standard-Anmeldung fordert alle Scopes an.** Was tatsächlich erlaubt
ist, entscheiden weiterhin die Rollen im Verein. Wer den Zugriff bewusst
begrenzen will, schränkt ihn ein, zum Beispiel auf reines Lesen:

```bash
comvenio login --scopes club.read,role.read.self
```

Meldet eine Action `Fehler SCOPE_REQUIRED`, stammt die Anmeldung meist noch
aus der Zeit vor dieser Voreinstellung oder wurde bewusst eingeschränkt: den
angezeigten `comvenio login`-Befehl ausführen.

Welche Scopes eine Action braucht, zeigt `comvenio action list --json`
(Sicherheitsangaben je Aktion). Die aktuell erteilten Scopes der Verbindung
zeigt `~/.comvenio-cli-state.json` → Feld `connector.scopes` (nicht geheim).

## Aufbau einer Fehlermeldung

Jede Meldung beginnt mit einem stabilen Code, nennt die Ursache in einem Satz
und den nächsten Befehl:

```text
Fehler SCOPE_REQUIRED: Deiner Anmeldung fehlt eine Berechtigung für diese Aktion. …
→ comvenio login --scopes admin.write,club.read,club.write
Mehr: comvenio help fehler SCOPE_REQUIRED
Anfrage-ID: …
```

`--json` liefert dasselbe als Objekt mit Code, Meldung, Ursache, nächstem
Befehl, Hilfeverweis, Anfrage-ID und Sprache. Die Sprache wählt `--lang de|en`,
sonst die Spracheinstellung des Systems, sonst Deutsch. Alle Codes mit ihren
Texten stehen in [fehler/katalog.json](fehler/katalog.json); zu jedem Code
gehört außerdem ein eigener Artikel unter `fehler/` mit Bedeutung, typischen
Ursachen und Lösung.

## Fehlerbilder

| Meldung (Auszug) | Ursache | Richtig |
|---|---|---|
| `Fehler USAGE_ERROR` mit „… gibt es im CLI nicht mehr." (früher: `Fehler OAUTH_ONLY`) | Ein klassischer Befehl, den das CLI nicht mehr hat. | `comvenio action list` → passende Action mit `comvenio action call <id> --input '{…}'`. Gibt es keine: als Wunsch über das Issue-Formular melden. |
| `Fehler SCOPE_REQUIRED` (früher: „… in deinem aktuellen Vereins- und Rechtekontext nicht verfügbar.") | Der Anmeldung fehlt der genannte Scope — etwa ein Schreib-Scope für eine bestätigungspflichtige Action. | Den angezeigten Befehl `comvenio login --scopes …` ausführen; er enthält die bisherigen und die fehlenden Scopes. |
| `Fehler PERMISSION_DENIED` | Die Scopes stimmen, aber die Rolle im Verein erlaubt die Aktion nicht. | Das Recht vergibt ein Administrator des Vereins. |
| `Fehler ACTION_NOT_LISTED` | Die Action steht nicht in der Tool-Liste dieser Verbindung. **Direkt nach einer neuen Version** auch vorübergehend. Bei einer vertippten Kennung wie `cai.member.list` nennt die Meldung „Ähnliche Actions“. | `comvenio action list` prüfen; nach einer neuen Version eine Minute warten und wiederholen. |
| `Fehler ACTION_NOT_FOUND` (bis 2026-12-07: `UNKNOWN_ERROR`) | Die Kennung ist keine Action-Kennung, etwa `member.list` oder der Tool-Name `cv_member_01_list`; Action-Kennungen beginnen mit `cai.`. Ausgeführt wurde nichts. | Eine der „Ähnlichen Actions“ aus der Meldung nehmen (die beste zuerst, hier `cai.member.01.list`), sonst `comvenio action list`. |
| „Der Fachservice hat keine freigegebene Antwortform geliefert." | Die Antwort passt nicht zum veröffentlichten Vertrag der Action — ein Fehler auf Comvenio-Seite, nicht bei dir. | Nicht umgehen; als Fehlerbericht melden (Issue-Formular) mit Action-Kennung und Uhrzeit. |
| `Fehler AUTH_REQUIRED` mit dem Zusatz, die Verbindung trage nicht mehr | Die Anmeldung ist abgelaufen oder wurde widerrufen. | `comvenio login` (mit denselben `--scopes`). |
| Beim Anmelden wird nach einem Token gefragt / der Wert fehlt | Nicht nötig. | `comvenio login` ohne Token ausführen. |
| `--club ist bei OAuth nicht zulässig` | `--club` wurde bei `comvenio login` angegeben — ein Bedienfehler, keine abgelaufene Anmeldung. | `comvenio login` ohne `--club` ausführen; der Verein wird im Comvenio-Consent ausgewählt und serverseitig gebunden. |
| `Fehler OUTCOME_UNKNOWN` | Eine schreibende Action (etwa `action confirm`) endete mit Zeitüberschreitung (Grenze 15 Sekunden) oder Serverfehler — womöglich nachdem Comvenio sie schon ausgeführt hatte. | **Nicht wiederholen**, sonst entsteht der Eintrag womöglich doppelt. Erst den Stand mit der passenden Lese-Action prüfen. |
| `Fehler UPLOAD_NOT_ENABLED` | `action call cai.data.06.upload --file …`: Das Hochladen vom eigenen Rechner ist für diesen Verein oder auf diesem Server noch nicht eingeschaltet. | Die Datei in der Web-App hochladen; später erneut versuchen. |
| `Fehler UPLOAD_REJECTED` | Die Prüfung (Größe, Prüfsumme, Dateityp, Virenscan) hat die Datei abgelehnt; der Zusatz nennt den Grund, etwa `MALWARE` oder `MIME_MISMATCH`. | Datei anhand des Grunds prüfen, dann neu hochladen. |
| `Fehler UPLOAD_TIMEOUT` | Der Upload wurde abgebrochen (Strg+C, Verbindung) oder nicht innerhalb von 15 Minuten übertragen und geprüft — er ist verfallen. | Denselben Befehl neu starten. |
| `Fehler TENANT_MISMATCH` bei `cai.community.06.club_page` | `publish` auf einen Reiter, der keine Seite des angemeldeten Vereins in dieser Community ist (allgemeine Seite oder Seite eines anderen Vereins), oder eine `club_id` eines anderen Vereins in der Eingabe. Es wurde nichts geschrieben. | Mit `cai.community.06.club_page show` die eigenen Seiten lesen und deren `tab_id` nehmen; für einen anderen Verein mit diesem anmelden (`comvenio login`). |
| `Fehler COMMUNITY_NOT_IN_CLUB` | Eine `cai.community.*`-Action für eine Community, deren Mitgliedsverein der Verein der Anmeldung nicht ist. Es wurde nichts weiter gelesen oder geschrieben. | Mit dem Verein anmelden, der Mitglied der Community ist (`comvenio login`, Verein im Consent wählen). |
| `Fehler CONFLICT` mit `tab_changed` bei `cai.community.06.club_page publish` | Abschnitte oder Widgets der Seite wurden nach dem `show` geändert, angelegt oder entfernt; die mitgesendete `base` ist veraltet. Es wurde nichts geschrieben. | Neu `cai.community.06.club_page show`, den Entwurf auf die neue `base` und `version` setzen und erneut `publish`; ändert sich die Seite immer wieder, in der Web-App bearbeiten. |
| `Fehler CONFLICT` mit `TAB_VERSION_CONFLICT: …` und „(Tabs: …)" | `cai.community.03.apply`: Eine der genannten Seiten wurde nach der Vorschau geändert oder entfernt, oder `expected_versions` fehlen. Von der Seite wurde nichts geschrieben. | Neu vorschauen (`cai.community.02.preview`), neu freigeben und mit den `expected_versions` dieser Antwort anwenden — nie frisch gelesene Versionen. |
| `Fehler CONFLICT` mit `tax_profile_revision_mismatch` bei `cai.finance.42.tax_profile` (`set` oder bestätigtes `recalculate`) | Das Steuerprofil des Jahres oder eine Angabe mit Wirkung auf das Jahr wurde nach dem Lesen bzw. nach der Vorschau geändert (Fassungsmarke veraltet, steuerprofil v2 § 3.4). Es wurde nichts geschrieben. | `show` aufrufen, neu entscheiden und `set` erneut aufrufen; beim Nachrechnen eine neue Vorschau erstellen und bestätigen. |
| `Fehler CONFLICT` mit `tax_recalculate_preview_stale` beim bestätigten `recalculate` | Buchungen des Jahres wurden seit der Vorschau angelegt oder geändert; die gezählten Zahlen stimmen nicht mehr. Es wurde nichts nachgerechnet. | Neue Vorschau mit `recalculate` erstellen und die neue Vorschau bestätigen. |
| `Fehler CONFLICT` mit `tax_profile_mark_missing` bei `cai.finance.42.tax_profile` | Der Finanzdienst hat zum Steuerprofil keine gültige Fassungsmarke (`ETag`) geliefert; ohne sie schreibt der Connector nicht und zeigt keine Vorschau zum Nachrechnen. | Später erneut versuchen; bleibt es dabei, den Fall mit `request_id` melden. |
| `Fehler CONFLICT` „Dieses Gerät ist für die Finanzdaten des Vereins nicht gekoppelt." bei `comvenio finance …` | Datenhoheit Stufe 2: Die Finanzdaten öffnen sich nur mit dem Geräteschlüssel dieses Rechners, und es gibt noch keinen. Er liegt ausschließlich im Schlüsselbund des Betriebssystems, nie in einer Datei. | `comvenio finance pair`, danach in der Web-App → Admin-Bereich → Datenhoheit → Verschlüsselung unter „Deine Geräte" auf „Koppeln" (oder ein Kassier gibt dem Gerät „Zugang"). `comvenio finance key-status` zeigt den Stand. |
| `Fehler CONFLICT` „Dieses Gerät hat noch keinen Zugang zu den Finanzdaten des Vereins." | Das Gerät ist angemeldet (`finance pair`), aber noch niemand hat ihm in der Web-App Zugang gegeben. Entsperrt wurde nichts. | In der Web-App → Admin-Bereich → Datenhoheit → Verschlüsselung „Koppeln" oder durch einen Kassier „Zugang" geben lassen; dann den Befehl wiederholen. |
| `Fehler CONFLICT` „Die Finanzdaten des Vereins sind für dich gesperrt." (`finance_locked`, HTTP 423) | Die Entsperrung ist abgelaufen (30 Minuten ohne Aktivität) oder der Finanzdienst wurde neu gestartet. Das CLI entsperrt vor jedem `finance`-Befehl selbst und sperrt danach nie (das würde die Browser-Sitzung derselben Person beenden). | Den Befehl wiederholen. Bleibt es dabei: `comvenio finance key-status`. |
| `Fehler CONFLICT` „Der Verein hat die Verschlüsselung der Finanzdaten noch nicht eingerichtet." (`club_encryption_not_set_up`, HTTP 409) | Der Verein hat noch keinen Vereinsschlüssel; ohne ihn gibt es keinen Zugang für ein Gerät. | Der Vereinsadmin richtet die Verschlüsselung einmal im Finance Hub der Web-App ein; danach `comvenio finance pair`. |
| `Fehler CONFLICT` „Der Zugang dieses Geräts passt nicht …" oder „… lässt sich mit seinem Schlüssel nicht öffnen." (`unlock_invalid`) | Der Zugang ist veraltet (Vereinsschlüssel gewechselt) oder der Schlüssel im Schlüsselbund gehört nicht zum Zugang. | `comvenio finance unpair`, `comvenio finance pair` und in der Web-App neu koppeln. |
| `Fehler CONFIG_INVALID` „Der Schlüsselbund des Betriebssystems ist nicht erreichbar." | Kein Schlüsselbund (etwa Linux ohne Secret Service/libsecret, Server ohne Sitzung). Das CLI weicht bewusst nicht auf eine Datei aus. | Schlüsselbund einrichten (unter Linux `gnome-keyring` oder KWallet mit Secret Service) oder `comvenio finance` auf einem Rechner mit Schlüsselbund nutzen. |
| `Fehler CONFLICT` mit `DESIGN_VERSION_CONFLICT: …` | `cai.community.05.design update` mit veralteter `expected_design_version`. | Design mit `cai.community.05.design show` neu lesen und mit der neuen `design_version` erneut setzen. |
| `Fehler VALIDATION_FAILED` mit einer Zeile wie `input.operation: …` | Die Eingabe passt nicht zum Schema der Action — die Zeile nennt das Feld. Häufig fehlt bei Actions mit Teilaktionen (`cai.community.01.show`, `05.design`) das Pflichtfeld `operation`. Die Anfrage hat Comvenio nicht erreicht. (Bis K16 erschien das als `UNKNOWN_ERROR`.) | `comvenio action show <action-id>` zeigt alle Felder je Teilaktion; Eingabe ergänzen und erneut aufrufen. |
| `Fehler CONFIRMATION_MISMATCH` nach `action confirm` | `confirm` wurde mit einem anderen `--idempotency-key` aufgerufen als der `action call`, der die Vorschau erzeugt hat — ohne Angabe erzeugt `call` selbst einen. | Den Befehl verwenden, den `action call` unter „Bestätigen“ ausgibt (mit `--json`: Feld `confirmation.idempotency_key`). Ist die Vorschau verfallen: neu aufrufen. |
| `Grund: Start im Status draft nicht möglich …` bei `cai.tournament.19.start` | Eine neue Ausführung steht auf `draft`; gestartet wird erst ab `registration`. | Erst `cai.tournament.12.status` mit `status: "registration"`, dann erneut starten. |
| `Grund: Zu wenige bestätigte Teilnehmer: …` | Weniger bestätigte Teilnehmer als `min_teams` (mindestens 2). | Teilnehmer mit `registration_status: "confirmed"` anlegen oder `min_teams` senken (`cai.tournament.10.update`). |
| `Grund: Statuswechsel … ist nicht erlaubt. Möglich: …` | Der Turnierstatus darf nur in die genannten Status wechseln. | Einen der genannten Status setzen. |
| `Fehler VALIDATION_FAILED` oder `CONFLICT` bei `comvenio finance …` mit `Grund: <code>` (z. B. `plan_not_closed`, `money_account_not_granted`, `audit_errors`, `report_stale`, `own_submission`) | Der Finanzdienst hat abgelehnt; der Grund ist sein Code. Der Text dahinter (Kontonamen, Personen) bleibt im Dienst. Häufig: `money_account_not_granted` — die Abteilung darf das Vereinskonto nicht bebuchen; `own_submission` — dieselbe Person darf nicht freigeben (Vier-Augen); `plan_not_closed` — den Steuerbericht gibt es erst für abgeschlossene Haushalte; `audit_errors` — die Prüfung vor dem Abschluss hat Fehler. | `money_account_not_granted`: `comvenio finance run money-account grant_set` für die Abteilung; `own_submission`: zweite Person freigeben lassen; `audit_errors`: `comvenio finance run plan-lifecycle audit_check` und die Fehler beheben. |
| `Fehler VALIDATION_FAILED` mit `input.draw_plan.strategy` bei `cai.tournament.26.draw` | Die Strategie heißt `bracket` (K.O.), `groups`, `round_robin` oder `manual`. `random`/`seeded` gibt es nicht mehr — gelost wird mit `random_seed`, gesetzt mit `seed` der Teilnehmer. | Strategie richtig angeben; bei `groups` auch `group_count`. `cai.tournament.27.draw_confirm` deckt eine offene Losziehung selbst auf und bestätigt sie. |
| `Fehler VALIDATION_FAILED` mit `payment_day_in_closed_period` bei `comvenio finance …` oder `cai.finance.*` | Die Änderung würde Geld in einem abgeschlossenen Zeitraum verschieben: Der Zahlungstag liegt in einem geschlossenen Plan, oder der Anfangsbestand eines Folgeplans steht schon fest (finanz-fluss v1.1a § 6.4). Es wurde nichts geschrieben. | Der Weg hängt von der Korrektur ab. **Nur der Tag ist falsch:** Zahlungstagsvermerk an der Buchung mit `comvenio finance run payment-date note` (`cai.finance.46.payment_date`, `kind` `DAY`), bei einer Beleggruppe an der Gruppe mit `comvenio finance run document-group note` (`cai.finance.47.document_group`). **Betrag oder Konto falsch:** die Buchung stornieren (bei einer Gruppe die Gruppe mit `document-group reverse`) — der Storno behält ihren Zahlungstag —, richtig mit einem Zahlungstag im offenen Zeitraum neu buchen und danach mit `payment-date note` den tatsächlichen Tag an der neuen Buchung vermerken. **Konto- oder Abteilungsumbuchung:** stornieren und im offenen Zeitraum neu buchen, ohne Vermerk; ein Zahlungstag im geschlossenen Zeitraum lässt sich für sie nicht vermerken. **Neu angelegt mit falschem Tag:** mit einem Zahlungstag im offenen Zeitraum buchen, dann `payment-date note` mit dem tatsächlichen Tag. Vermerk und Storno sind kritische Schritte: `finance run` zeigt die Vorschau, bestätigt wird mit `comvenio action confirm`. |
| `Fehler CONFLICT` mit `payment_date_crosses_year` bei `payment-date set` | Der neue Zahlungstag liegt in einem anderen Kalenderjahr als der bisherige; `set` verschiebt keinen Tag über den Jahreswechsel. Es wurde nichts geschrieben. | Den tatsächlichen Tag als Vermerk nachtragen: `comvenio finance run payment-date note --input '{"entry_id": "…", "kind": "DAY", "payment_date": "…", "reason": "…"}'` und die Vorschau mit `comvenio action confirm` bestätigen. |
| `Fehler CONFLICT` mit `payment_date_correction_exists` oder `payment_date_correction_not_current` bei `note` | Die Buchung (bzw. die Gruppe) trägt schon einen Zahlungstagsvermerk, oder der genannte ist nicht mehr der geltende Kopf der Kette. Ein Glied wird nie gelöscht, berichtigt wird nur durch ein Folgeglied. Es wurde nichts geschrieben. | Den Kopf lesen: `comvenio finance run payment-date show --input '{"entry_id": "…"}'` und `head.id` als `supersedes_id` mitgeben; bei einer Gruppe `comvenio finance run document-group show --input '{"group_id": "…"}'` und `group_correction_id` als `supersedes_group_correction_id`. Den Kopf nicht ungeprüft aus einer früheren Antwort übernehmen. |
| `Fehler VALIDATION_FAILED` mit `document_group_empty` bei `document-group remove` oder `note` | Die Buchung ist das letzte Mitglied der Beleggruppe; eine leere Gruppe gibt es nicht. Es wurde nichts geschrieben. | Die Gruppe auflösen: `comvenio finance run document-group dissolve --input '{"group_id": "…", "reason": "…"}'` und bestätigen. |
| `Fehler CONFLICT` bei `payment-date …` oder `document-group …` ohne Grund (Vorschau oder Bestätigung) | Die Vorschau ließ sich nicht vollständig erstellen: Der Stand war nicht lesbar, der Finanzdienst kennt den Zahlungstag noch nicht (älterer Stand), der Satz der Vorschau wäre länger als 1.000 Zeichen (zu viele Mitglieder), oder der Stand hat sich seit der Vorschau geändert (Mitglied, Betrag, Zustand, Kopf der Kette). Es wurde nichts geschrieben. | Mit `show` neu lesen und eine neue Vorschau erstellen. Passt eine große Gruppe nicht in die Vorschau, die Gruppe in der Web-App bearbeiten. |
| `Fehler OUTCOME_UNKNOWN` bei `payment-date set`, `payment-date note` oder `document-group …` | Der Schreibaufruf ging an den Finanzdienst, die Antwort kam nicht oder nicht lesbar an (Zeitüberschreitung, Weiterleitung, unlesbare Antwort); womöglich ist er ausgeführt. Mit demselben Idempotenzschlüssel erreicht ein zweites Senden den Dienst 24 Stunden lang nicht; danach gilt der Schlüssel als neu. | **Nicht** mit neuem Schlüssel wiederholen. Erst mit `payment-date show` bzw. `document-group show` lesen, ob der Vermerk oder die Gruppe schon da ist — vor jedem erneuten Senden. Ein Kopf aus einer Ablehnung belegt nicht, dass der eigene Vermerk ankam. |
| `Fehler VALIDATION_FAILED` mit `cash_shortfall_open` bei der Freigabe eines Kassenberichts | Eine Kasse des Berichts stand im Berichtszeitraum an mindestens einem Tag unter null, und der Fehlbetragsfall dazu ist noch offen (finanz-fluss v1.1a § 6.5). Es wurde nichts geschrieben. | Fälle lesen: `cai.finance.24.money_account` mit `shortfalls` (`status: "OPEN"`). Dann klären: die fehlende Einzahlung buchen (der Fall schließt sich selbst, sobald an keinem seiner Tage die Kasse mehr unter null steht; eine Teileinzahlung lässt ihn offen) oder nach dem Kassensturz von Hand klären mit `shortfall_resolve`. |
| `Fehler VALIDATION_FAILED` mit `cash_negative` beim Abschluss eines Plans | Eine Kasse, die der Plan führt, stand an mindestens einem Tag unter null, ohne dass der Fall von Hand geklärt ist (finanz-fluss v1.1a § 6.5). Es wurde nichts geschrieben. | Wie bei `cash_shortfall_open`: die fehlende Einzahlung buchen oder den Fall nach dem Kassensturz mit `shortfall_resolve` klären, dann erneut abschließen. |
| `Fehler VALIDATION_FAILED` mit `cash_shortfall_evidence_required` bei `shortfall_resolve` | Für die Klärung von Hand fehlt etwas: gezählter Bestand (`counted_balance_cents`), Zeitpunkt der Zählung (`counted_at`, nicht in der Zukunft), Grund (3–500 Zeichen) oder Nachweis. Als Nachweis gilt genau eines: `receipt_file_id` (eine fertige Datei des Vereins) oder `substitute_reference` mit `evidence_kind` (`COUNT_PROTOCOL`, `BANK_STATEMENT`, `OTHER`). Es wurde nichts geschrieben. | Die fehlenden Angaben in `data` ergänzen und erneut senden. |
| `Fehler VALIDATION_FAILED` mit `not_a_member` bei `shortfall_assign` | Die genannte Person ist kein aktives Mitglied des Vereins; ein Fehlbetragsfall nennt nie eine vereinsfremde Person. Es wurde nichts geschrieben. | Eine Person des eigenen Vereins angeben oder mit `responsible_user_id: null` die Zuständigkeit entfernen. |
| `Fehler CONFLICT` mit `cash_shortfall_transition_invalid` | Der Schritt passt nicht zum Stand des Falls: Klären geht nur bei einem offenen Fall, Wiederöffnen nur bei einem von Hand geklärten. Es wurde nichts geschrieben. | Den Stand mit `shortfall_show` lesen und den passenden Schritt wählen. |
| `Fehler VALIDATION_FAILED` mit `cash_shortfall_reason_required` bei `shortfall_reopen` | Die Wiederöffnung braucht einen Grund mit 3 bis 500 Zeichen. | `reason` angeben. |
| `Fehler CONFLICT` mit `switch_evidence_unavailable` bei Abschluss, Freigabe oder Übertrag | Der Nachweis der Umstellung auf den wirksamen Zahlungstag ist noch nicht vollständig, meist weil die Finanzdaten des Vereins gesperrt waren. Es wurde nichts geschrieben. | Die Finanzdaten entsperren (jeder `comvenio finance …`-Befehl entsperrt selbst, etwa `comvenio finance run money-account list`) und den Vorgang in einigen Minuten erneut starten. |
| `Fehler CONFLICT` mit `money_account_foreign` beim Storno | Die Buchung trägt das Konto eines anderen Vereins, ein Fehler im Altbestand. Es wurde nichts geschrieben. | Nicht umgehen; als Fehlerbericht melden (Issue-Formular) mit Buchungsnummer und Uhrzeit. |
| `Fehler VALIDATION_FAILED` mit `report_not_approved` bei `cai.finance.26.cash_report entries` | Nur ein freigegebener Kassenbericht hat festgehaltene Zeilen (`as: "approved"`). | Mit `as: "current"` lesen. |
| `Fehler VALIDATION_FAILED` mit `position_kind_reason_required` oder `position_kind_parent_mismatch` | Die Art eines Postens mit Buchungen ändert sich nur mit Grund (`kind_change_reason`); ein Unterposten hat immer die Art seines Oberpostens (finanz-fluss v1 § 1). Es wurde nichts geschrieben. | Grund angeben bzw. die Art am Oberposten ändern. |
| `Fehler VALIDATION_FAILED` mit `Einheit nicht speicherbar` bei Rezepten, Zutaten, Einkauf oder Beschaffung | `tsp`, `tbsp`, `cup` und `pinch` kann Comvenio noch nicht speichern (bis 2026-12-08 endete das als `OUTCOME_UNKNOWN`). Die Anfrage hat Comvenio nicht erreicht. | Menge in `gr`, `kg`, `ml`, `l`, `pc` oder `portion` angeben, etwa eine Prise Salz als `1 gr`. |
| `Fehler VALIDATION_FAILED` mit `Ein Gebäude braucht eine Adresse` bei `cai.object.06…` | Ein Gebäude wird ohne Adresse oder mit leerer Adresse angelegt (bis 2026-12-08 endete das als `OUTCOME_UNKNOWN`). | `address` angeben. |
| `Fehler TENANT_MISMATCH` bei `cai.club.34`/`35` (Position) oder `cai.club.38`/`39` (Messenger) | Die Position, das Organ, die Abteilung oder der Kanal gehört nicht zum Verein der Anmeldung. Es wurde nichts geschrieben. | Die Kennung mit `cai.club.32.position_list` bzw. `cai.club.36.channel_list` des eigenen Vereins nehmen. |
| `Fehler UNKNOWN_ERROR` | Ein Fall ohne Beschreibung. | Als Fehlerbericht melden (Issue-Formular) mit Anfrage-ID und Uhrzeit. |
