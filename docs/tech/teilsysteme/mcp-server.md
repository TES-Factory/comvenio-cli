---
type: tech-teilsystem
kennung: mcp-server
titel: MCP-Server — Werkzeuge, Konnektoren, Auth
repository: comvenio-cli
stand: teilweise
entitaeten: []
routen: []
cli: []
dateien:
- apps/mcp-server/**
use_cases:
- UC-1
- UC-2
- UC-3
- UC-4
- UC-5
- UC-6
- UC-7
entscheidungen: []
faehigkeiten:
- mcp-server
- oeffentliche-werkzeuge
- lazy-auth
- rechte-filter
- mandantentrennung
- fachwerkzeuge
- vorschau-und-bestaetigung
- widgets
- jobs-und-dateien
- hilfe
- fehlerantworten
- betrieb
quellen: []
letzte_beschreibung:
  klammer: null
  commit: null
---

# MCP-Server — Werkzeuge, Konnektoren, Auth

## Zweck

Der MCP-Server ist der Comvenio AI Connector: Er macht die Vereinsfunktionen, die das comvenio-CLI nutzt, in ChatGPT und Claude als Remote-MCP-Werkzeuge verfügbar — für Mitglieder, Nutzer und Verwalter aller angeschlossenen Vereine. Ein kanonischer Werkzeugkatalog trägt Namen, Schemata, Sicherheitsklasse, OAuth-Scopes, Vereinsrechte und Widget-Bindungen; Rechte werden vor der Werkzeugauswahl ermittelt und bei jedem Backend-Aufruf erneut durchgesetzt. Dazu kommen MCP-Apps-Widgets, Vorschau und Bestätigung kritischer Schreibvorgänge, asynchrone Jobs mit Dateiprüfung, eine Hilfe und einheitliche Fehlerantworten. <!-- q: code:apps/mcp-server/src/runtime-tools.ts#createRuntimeServer; code:apps/mcp-server/src/runtime-tools.ts#createRuntimeToolCatalog; code:apps/mcp-server/src/domain-runtime.ts#registerFullDomainRuntime; code:apps/mcp-server/src/widget-runtime.ts#registerFullWidgetRuntime; comvenio-ai-connector; comvenio-ai-connector-02 -->

<!-- techdoc:luecke Begründung fehlt: Das Hilfe-Werkzeug hat kein Lastenheft mit Kennung, nur Code und Tests -->

## Use Cases

**UC-1 Öffentliches ohne Anmeldung lesen.** Akteur: anonyme Nutzer in ChatGPT oder Claude. Auslöser: öffentliche Lesewerkzeuge, etwa veröffentlichte Termine, News und Speisepläne. Ablauf: Öffentliche Werkzeuge laufen ohne Login mit dem Scope `public.read`; die Antworten werden vor der Rückgabe auf öffentliche Felder reduziert. Ergebnis: öffentliche Vereinsinhalte im Chat. <!-- q: code:apps/mcp-server/src/runtime-tools.ts#createRuntimeAccessPolicy; code:apps/mcp-server/src/public/redaction.ts#eventRecord; code:apps/mcp-server/src/public/redaction.ts#newsRecord; comvenio-ai-connector-06 -->

**UC-2 Anmelden, wenn es privat wird (Lazy Auth).** Akteur: Mitglieder und Verwalter. Auslöser: Aufruf eines privaten oder schreibenden Werkzeugs ohne passenden Scope. Ablauf: Der Server antwortet mit einer OAuth-Challenge samt aller nötigen Scopes; der Nutzer meldet sich im Comvenio-Browserflow an, wählt bei mehreren Vereinen einen und genehmigt die Scopes. Scopes geben nie mehr Rechte, als der Backend-RBAC zulässt. Ergebnis: verbundenes Konto mit Vereinsbindung. <!-- q: code:apps/mcp-server/src/oauth-tool-challenge.ts#insufficientScopeToolResult; code:apps/mcp-server/src/tool-security-schemes.ts#installToolSecuritySchemeProjection; code:apps/mcp-server/src/http/auth.ts#extractBearerToken; comvenio-ai-connector-03; comvenio-ai-connector-06 -->

**UC-3 Vereinsfunktionen als Werkzeuge nutzen.** Akteur: Mitglieder und Verwalter nach ihren Vereinsrechten. Auslöser: Fachwerkzeuge der Domänen Identität, Verein, Mitglieder, Teams und Rollen; Veranstaltungen und Planung; Sitzungen und Turniere; Buchungen, Objekte und Aufgaben; Rezepte, Speisepläne und Einkäufe; Homepage, News und Daten; Sponsoring und Marketing; Finanzen. Ablauf: Jedes Werkzeug entsteht aus einem geprüften Operationsvertrag und ruft die öffentliche Dienst-API mit expliziter `club_id`; der Dienst prüft Mandant, Rolle und Fachobjekt erneut. Ergebnis: Vereinsarbeit im Chat. <!-- q: code:apps/mcp-server/src/domain-runtime.ts#registerFullDomainRuntime; code:apps/mcp-server/src/domain-runtime.ts#fullDomainOperationContracts; code:apps/mcp-server/src/domain-runtime.ts#domainToolName; comvenio-ai-connector-07; comvenio-ai-connector-08; comvenio-ai-connector-09; comvenio-ai-connector-10; comvenio-ai-connector-11; comvenio-ai-connector-12; comvenio-ai-connector-13 -->

**UC-4 Kritisches mit Vorschau bestätigen.** Akteur: Verwalter. Auslöser: Veröffentlichen, Löschen, Massenänderung, Import, Export personenbezogener Daten. Ablauf: Der Server erstellt eine Vorschau mit Verein, Ziel, Wirkung je Operation (anlegen, ändern, löschen), betroffener Anzahl und maskierten Feldern und gibt ein kurzlebiges Bestätigungstoken aus, gebunden an Nutzer, Verein, Payload-Hash und Aktion; erst die zweite Bestätigung führt aus. Ergebnis: bewusst bestätigte, wiederholungssichere Änderung. <!-- q: code:apps/mcp-server/src/domain-runtime.ts#impactFor; code:apps/mcp-server/src/domain-state-store.ts#confirmationMatchHash; code:apps/mcp-server/src/domain-state-store.ts#sealJson; comvenio-ai-connector-14; comvenio-ai-connector-20 -->

**UC-5 Widgets im Chat bedienen.** Akteur: Mitglieder und Verwalter. Auslöser: Widget-Werkzeuge für Event und Kalender, Mitgliederverwaltung, Buchung und Objekt, News sowie das Vorschau- und Bestätigungs-Widget. Ablauf: Das Werkzeug liefert ein auf das Nötige reduziertes Modell, das Widget zeigt es mobil-first an; ohne Vereinsbindung hängt kein Widget-Modell an der Antwort. Ergebnis: bedienbare Oberflächen in ChatGPT und Claude. <!-- q: code:apps/mcp-server/src/widget-runtime.ts#registerFullWidgetRuntime; code:apps/mcp-server/src/runtime-tools.ts#projectPublicWidgetModel; comvenio-ai-connector-16; comvenio-ai-connector-17; comvenio-ai-connector-18; comvenio-ai-connector-19; comvenio-ai-connector-20 -->

**UC-6 Lange Läufe und Dateien.** Akteur: Verwalter. Auslöser: Werkzeuge für Uploads und Jobs, etwa Daten-Upload, Schrift-Upload des Vereins oder Beleg an eine Buchung. Ablauf: Nur wenn die Konfigurationsgruppe für Uploads und Jobs vollständig gesetzt ist, erscheinen die Plattformwerkzeuge. Eine hochgeladene Datei landet in Quarantäne, wird auf Typ (Magic Bytes), Größe, ZIP-Inhalt und Schadcode geprüft und genau einmal verbraucht; der Job speichert seine Eingabe verschlüsselt, ohne Token, und ist idempotent; das Ergebnis liest nur der Auftraggeber. Ergebnis: geprüfte Datei und Jobergebnis. <!-- q: code:apps/mcp-server/src/job-file-tools.ts#registerJobFileTools; code:apps/mcp-server/src/files/object-inspection.ts#inspectStoredObject; code:apps/mcp-server/src/files/validation.ts#validateStoredObject; code:apps/mcp-server/src/files/zip-inspection.ts#inspectZipDirectory; code:apps/mcp-server/src/files/clamd-scanner.ts#parseClamdResponse; code:apps/mcp-server/src/files/sigv4-presign.ts#presignSigV4; comvenio-ai-connector-15 -->

**UC-7 Hilfe nachschlagen.** Akteur: jeder, auch ohne Anmeldung. Auslöser: das Hilfe-Werkzeug mit Suchbegriff oder Artikelkennung. Ablauf: Es durchsucht die Hilfeartikel (deutsch und englisch, auch Fehlerartikel) unscharf, liefert bei unbekannter Kennung die nächsten Treffer und listet jeden Artikel als Ressource; die öffentliche Liste öffnet nie ein geschütztes Werkzeug. Ergebnis: Antwort aus der Hilfe. <!-- q: code:apps/mcp-server/src/help-tool.ts#registerHelpTool; code:apps/mcp-server/src/help-tool.ts#answerHelp -->

## Funktionsweise

**Katalog und Freigabe.** Der Werkzeugkatalog entsteht aus geprüften Operationsverträgen; veröffentlicht werden nur extern freigegebene Werkzeuge. Der kanonische Review-Katalog bleibt stabil, weil Clients Werkzeuglisten zwischenspeichern; Sichtbarkeit je Nutzer entsteht durch Filtern. <!-- q: code:apps/mcp-server/src/runtime-tools.ts#createRuntimeToolCatalog; code:apps/mcp-server/src/domain-runtime.ts#fullDomainOperationContracts; comvenio-ai-connector-02; comvenio-ai-connector-04 -->

**Rechte und Mandant.** Der Server ermittelt Vereine, Scopes und Rechte-Version; nach der Vereinswahl lädt er die wirksamen Rechte und filtert Werkzeuge und Widget-Aktionen. Ein Nutzer mit mehreren Vereinen muss vor der privaten Werkzeugsuche einen Verein nennen; fremde Mandanten und unbekannte Werkzeuge werden abgewiesen, bevor ein Handler aufgelöst wird; auch zwischengespeicherte Aufrufe werden erneut geprüft. Die native CLI-Route ist von der Anbieter-Identität getrennt. <!-- q: code:apps/mcp-server/src/runtime-tools.ts#createRuntimeAccessPolicy; code:apps/mcp-server/src/http/context.ts#requestRisk; comvenio-ai-connector-04 -->

**Schreibklassen.** Lesen läuft direkt, umkehrbares Schreiben auf ausdrücklichen Auftrag mit Ergebnisbeleg, kritisches Schreiben mit Vorschau und zweiter Bestätigung, lange Läufe als Job mit Statusabfrage. Bestätigungen und abgeschlossene Schreibvorgänge liegen verschlüsselt im Zustandsspeicher; eine Bestätigung wird genau einmal verbraucht, ein wiederholter Schreibvorgang liefert das frühere Ergebnis, eine geänderte Payload wird abgewiesen. Der Schreibkoordinator reserviert den Idempotenzschlüssel für 24 Stunden ab dem ersten Aufruf; wirft der Handler, gibt er ihn frei, kehrt der Handler zurück, behält er das Ergebnis. Scheitert danach das Speichern des Ergebnisses (`completeWrite`), bleibt die Reservierung bis zu ihrem Ablauf stehen: Die Antwort ist `OUTCOME_UNKNOWN` mit dem Grund `write_result_not_stored`, dessen Satz (Ergebnis nicht festgehalten, derselbe Schlüssel bis zu 24 Stunden ab dem ersten Aufruf gesperrt) das gemeinsame Fehlermodell in Meldung, Text und CLI (auch `--json`, deutsch und englisch) ergänzt; eine Wiederholung trifft bis zum Ablauf auf „wird bereits verarbeitet“ (`CONFLICT`), danach schreibt derselbe Schlüssel erneut. Fünf Schreibvorgänge, deren zweite Ausführung eine zweite Wirkung hätte, behalten den Schlüssel schon, sobald ihre Anfrage gesendet ist (`sendKeepingKey`): `set` und `recalculate` des Steuerprofils und das Anlegen einer Buchung über beide Wege (`cai.finance.16.entry_create` und `cai.finance.25.entry_correction` / `entry_create`, den Weg von `comvenio finance entry-create`) sowie das Anhängen eines Belegs über `cai.finance.25.entry_correction` / `receipt`. Freigegeben wird nur bei einer Ablehnung des Dienstes (4xx) oder einem Fehler des Clients vor dem Senden; jedes andere Scheitern (3xx, 5xx, Zeitüberschreitung, unlesbare oder fremde Antwort) wird eine Markierung ohne Inhalt, die der Koordinator als Ergebnis behält und das Finanz-ToolSet als unbekanntes Ergebnis meldet. Diese fünf folgen keiner Weiterleitung (Option `redirect: "manual"` des Clients, die `request` und `requestBytes` gleich weiterreichen). Der Client ordnet 405 und 415 als Ablehnung ein (`VALIDATION_FAILED`), nicht als Ausfall: Bei einem Schreibvorgang heißt das „nichts geschrieben“, der Schlüssel wird frei. Das gilt nur, solange in diesem Aufruf noch kein Schreibschritt gelungen ist: Die Laufzeit gibt den Tool-Sets einen Client, der jede erfolgreiche Anfrage außer GET am laufenden Aufruf vermerkt (`DomainWriteCoordinator.track`). Scheitert danach ein späterer Schritt derselben Aktion (etwa das Mitglied nach angelegter Mannschaft), bleibt der Schlüssel bis zu seinem Ablauf belegt, und die Antwort ist `OUTCOME_UNKNOWN` mit dem Grund `write_step_partial` (ein Teil der Aktion ist geschrieben, derselbe Schlüssel bis zu 24 Stunden gesperrt). Hält der Koordinator das Ergebnis (der Handler kehrte zurück, das Ergebnis liegt unter dem Schlüssel, oder eine Wiederholung traf auf dieses Ergebnis), vermerkt er den Aufruf als gespeichert, mit der Kennung des Objekts, wo sie sicher ist (`id` der Antwort, sonst `<domäne>_id` der Antwort oder der Eingabe, nur als UUID). Scheitert danach etwas, in allen Tool-Sets die Prüfung der Antwort gegen das Ausgabeschema, antwortet die Laufzeit an einer Stelle (`executionError`) mit `SAVED_RESPONSE_UNREADABLE` und `saved_id` statt `OUTCOME_UNKNOWN`; der Schlüssel ist nicht gesperrt, eine Wiederholung bekommt dieselbe Antwort und schreibt nichts erneut (Entscheidung 2026-12-11). Die Markierung ohne Inhalt aus `sendKeepingKey` bleibt ein unbekanntes Ergebnis. Kommt auf eine Schreibanfrage 2xx ohne lesbares JSON (der Client vermerkt das, `isUnreadableSuccess`), behält der Koordinator statt eines Ergebnisses einen Vermerk unter dem Schlüssel und antwortet `SAVED_RESPONSE_UNREADABLE` ohne Kennung, auch bei der Wiederholung. Fehlt nach einer mit 2xx beantworteten Schreibanfrage beim Zurücklesen ein gesendetes Feld (`fieldNotSavedError`, homepage-datenanker v1.5.3), antwortet die Laufzeit `FIELD_NOT_SAVED` mit den Feldnamen (`fields`); das Feld gilt als nicht gespeichert. Der Schlüssel wird frei, eine Wiederholung sendet erneut; hat der Aufruf mit POST angelegt, bleibt stattdessen ein Vermerk mit der Kennung des Angelegten (`saved_id`, aus der Antwort des POST), und derselbe Schlüssel antwortet gleich, ohne doppelt anzulegen. Ein Rücklesen ohne das Feld bestätigt nichts, auch keinen gelöschten Wert. <!-- q: code:apps/mcp-server/src/field-not-saved.ts#fieldNotSavedError; code:packages/comvenio-client/src/client.ts#isUnreadableSuccess; code:apps/mcp-server/src/domain-runtime.ts#readWriteRecord; code:apps/mcp-server/tests/field-not-saved-no-lock.integration.test.ts --> <!-- q: code:apps/mcp-server/src/domain-runtime.ts#markSaved; code:apps/mcp-server/src/domain-runtime.ts#savedObjectId; code:apps/mcp-server/src/public-tool-error.ts#savedResponseUnreadable; code:apps/mcp-server/tests/saved-response-unreadable.integration.test.ts --> <!-- q: code:apps/mcp-server/src/domain-state-store.ts#sealJson; code:apps/mcp-server/src/domain-state-store.ts#confirmationMatchHash; code:apps/mcp-server/src/domain-runtime.ts#impactFor; code:apps/mcp-server/src/domain-runtime.ts#DomainWriteCoordinator; code:apps/mcp-server/src/tools/finance/handlers.ts#sendKeepingKey; code:packages/connector-contracts/src/public-errors.ts#PUBLIC_REASON_SENTENCES; code:packages/comvenio-client/src/client.ts#errorForStatus; code:apps/mcp-server/tests/finance-write-keeps-key.integration.test.ts; code:apps/mcp-server/tests/write-step-keeps-key.integration.test.ts; comvenio-ai-connector-14; Gegenlesen 1edc32a6; Gegenlesen 455a784d -->

**Fehlerantworten.** Jede Werkzeugantwort im Fehlerfall hat eine öffentliche Form: fehlender Scope als `SCOPE_REQUIRED` mit allen Scopes, Login-Befehl und Step-up; fehlendes Vereinsrecht als `PERMISSION_DENIED` mit dem Recht als Kategorie; Konflikte und Validierungsfehler behalten den Grund des Dienstes, aber nur einen geprüften Code in seinem zugelassenen Aufbau (Code, Zusatzfelder des Clients, bei Versionskonflikten fester Text und Tab-Kennungen); freier Text dahinter wird auf den Code gekürzt; fremde Fehler werden `UNKNOWN_ERROR` mit Anfragekennung. Diese öffentliche Fehlerform ist einmal definiert, und das veröffentlichte `outputSchema` jedes Werkzeugs ist die Vereinigung aus seiner Erfolgsform und ihr (`type: "object"` mit `anyOf`, gemeinsame Definitionen an der Wurzel), weil der SDK-Client `structuredContent` auch bei `isError` gegen das Schema prüft; der Server selbst prüft weiter nur erfolgreiche Antworten gegen die Erfolgsform. Kein Werkzeug wirft einen Fehler an das SDK durch: Jede Registrierung am Server läuft über dieselbe Fehlergrenze, auch später hinzukommende Werkzeuge; der Rückfall des SDK nennt nur die eigene Eingabe oder den Werkzeugnamen, alles andere wird `UNKNOWN_ERROR`. Ein fehlgeschlagener Lauf einer Agent-Funktion trägt keinen Text des Dienstes, der Grund steht am Lauf in Web oder App. Ob ein unbeantworteter Aufruf eines Fachwerkzeugs als Lesefehler (`UPSTREAM_UNAVAILABLE`) oder als `OUTCOME_UNKNOWN` hinausgeht, entscheidet die erreichte Phase, nicht der Name des Gates: Erst der Schreibkoordinator, sobald er den Idempotenzschlüssel für den Schreibaufruf hält oder die Antwort eines früheren Schreibvorgangs wiederholt, und der Jobstart markieren den Aufruf als schreibend, ein Jobaufruf außerdem schon vor jedem Vorab-Lesen, wenn sein Idempotenzschlüssel bereits einen Job hält, vorher wurde nichts geschrieben. Als gehalten zählt nur ein Job derselben Anmeldung (Nutzer, Verein und Grant, wie bei der Statusabfrage) mit derselben Eingabe des Aufrufs, wie die Laufzeit sie geprüft hat (ohne Bestätigung, verglichen vor dem Vorab-Lesen); ein Job einer anderen Anmeldung oder für eine andere Eingabe unter demselben Schlüssel lässt den Aufruf ein Lesefehler bleiben, und der Jobstart gibt einer anderen Anmeldung keinen Handle, sondern `CONFLICT` (etwa bei einer gescheiterten Vorschau hinter jeder Bestätigung, auch `event_confirmation` beim Veröffentlichen einer Veranstaltung), und `action_confirm` gilt weiter stets als schreibend. <!-- q: code:apps/mcp-server/src/runtime-tools.ts#registerAgentFunctionTools; code:apps/mcp-server/src/domain-runtime.ts#registerFullDomainRuntime; code:apps/mcp-server/tests/event-preview-failure.integration.test.ts; code:apps/mcp-server/tests/receipt-job-retry-phase.integration.test.ts; code:apps/mcp-server/src/jobs/service.ts#holds; Gegenlesen 9b283a7e; Gegenlesen 65a93b90; Gegenlesen e2bbcc3c; code:apps/mcp-server/src/public-tool-error.ts#publicToolError; code:apps/mcp-server/src/public-tool-error.ts#publicDetail; code:apps/mcp-server/src/tool-error-boundary.ts#guardToolErrors; code:apps/mcp-server/src/oauth-tool-challenge.ts#insufficientScopeToolResult; code:apps/mcp-server/src/public-error-output.ts#withPublicErrorOutput; code:apps/mcp-server/src/tool-security-schemes.ts#installToolSecuritySchemeProjection; bug:8916dcef; bug:b1c53c74; bug:4fd71f53 -->

**Laufberichte.** Dasselbe gilt für Lauf- und Verlaufsdaten der Werkzeuge: Automatisierungsläufe samt auslösendem Ereignis, Kalender-Synchronisationen samt letztem Fehler eines Abos, Läufe der Wochenvorschau, externe Team-Synchronisationen und die Laufreferenzen des Club-Agenten. Nur ein erfolgreicher Automatisierungslauf behält seinen Ergebnistext. Zustand, Art, Auslöser, Grund, Pausegrund und Fehler gehen nur als eines der bekannten Wörter ihres Dienstes hinaus, sonst als fester Code (`run_failed`, `SYNC_FAILED`, `unknown`). Die Fehlerlisten einer Team-Synchronisation tragen Ausnahmetexte, deshalb geht von ihnen nur die Anzahl hinaus, auch wenn der Dienst einen einzelnen Text statt einer Liste schickt; ihr Laufergebnis geht als feste Projektion hinaus, unbekannte Felder bleiben drinnen, und die letzte Zusammenfassung nur mit den vier bekannten Zählern. Zeitpunkte und Kennungen eines Laufberichts gehen nur in ihrer Form hinaus (Datum oder ISO-Zeitpunkt, UUID, kurze Kennung), sonst leer. Warnungen der Kalendervorschau nennen eine Feed-Kennung und gehen nur als ihre Art hinaus; Art und Zustand einer Klärung nur als bekanntes Wort. Eine Agent-Funktion gibt die Lauf-Kennung nur als UUID und den Freigabelink nur als https-Link in Comvenio ohne Zugangsdaten weiter. Bei typisierten Antworten sitzt die Prüfung im Ausgabeschema, bei offenen in der Antwort des Handlers; sie läuft bei jeder Antwort (MCP-Text, `structuredContent`, CLI). Das veröffentlichte JSON-Schema bleibt unverändert. Ein Mustertest ordnet jedes Freitextfeld jedes Fachwerkzeugs und jede offene Ausgabe eines Lauf-, Sync-, Verlaufs-, Status-, Import- oder Exportwerkzeugs als geschützt oder als eigenen Vereinsinhalt ein; ob ein Werkzeug dazugehört, liest er an Aktion und Teilaktion. Geschützte Werkzeuge bekommen einen Kanarientext in jedes ungeprüfte Textfeld; ausgenommen sind nur Felder mit eigenem Vereinsinhalt wie Name, Titel und Ort, nicht Zeitpunkte und Kennungen. <!-- q: code:apps/mcp-server/src/run-reports.ts#publicAutomationRun; code:apps/mcp-server/src/run-reports.ts#publicSyncRun; code:apps/mcp-server/src/run-reports.ts#publicWeeklyPreviewRun; code:apps/mcp-server/src/run-reports.ts#publicExternalSyncResult; code:apps/mcp-server/src/run-reports.ts#publicAgentRunRef; code:apps/mcp-server/src/run-reports.ts#publicActivationPreview; code:apps/mcp-server/src/run-reports.ts#publicClarification; code:apps/mcp-server/src/run-reports.ts#publicApprovalUrl; code:apps/mcp-server/src/run-reports.ts#publicRunId; bug:7b331d46 -->

**Beleg an eine Buchung.** Die Aktion `cai.finance.41.receipt_upload` hängt einen Beleg aus einer lokalen Datei an eine Buchung. Die Datei kommt als Upload mit dem Zweck Beleg (PDF, JPEG, PNG oder WebP bis 20 MB); ein Hintergrundauftrag legt sie im content-service als privaten Beleg des Jahresplans der Buchung ab und hängt sie im finance-service an. Vor dem Start und noch einmal im Auftrag, bevor die Datei verbraucht wird, liest der Server die Buchung: Eine Stornobuchung und eine Buchung, die schon einen Beleg hat, werden abgelehnt, denn ein Beleg wird nie ersetzt. Die Buchung muss zum Verein der Anmeldung gehören und im Kontext einer Abteilung über ihre Position zu dieser Abteilung. Für Upload und Auftrag genügt das Finanzrecht des Vereins statt des allgemeinen Dateirechts, mit den Scopes `finance.write`, `files.import` und `files.write`. Eine Vorschau mit Bestätigung gibt es nicht, weil die Aktion nur den verlangten Beleg ergänzt und weder Betrag noch Datum noch Konto ändert. Vor jedem Schritt mit Wirkung holt der Auftrag die Anmeldung neu, ein widerrufener Grant stoppt ihn. Seine drei Schreibaufrufe (Upload anmelden, Upload bestätigen, Beleg anhängen) folgen keiner Weiterleitung (`redirect: "manual"`): Eine 307/308 würde den Aufruf sonst ein zweites Mal senden; sie lässt den Auftrag scheitern. Kommt sie nach dem Anhängen, ist offen, ob der Beleg schon an der Buchung hängt: Das zeigt die Beleganzeige der Buchung. Scheitert er nach dem Ablegen, bleibt eine private, nicht angehängte Belegdatei des Plans; die Buchung bleibt unverändert. Der Auftraggeber erfährt nur Buchung, Datei und Größe. Die Aktion erscheint nur, wo der Hintergrundauftrag eingerichtet ist. <!-- q: code:apps/mcp-server/src/jobs/finance-receipt-upload-executor.ts#FINANCE_RECEIPT_UPLOAD_EXECUTOR; code:apps/mcp-server/src/tools/finance/receipt-upload.ts#readReceiptTarget; code:apps/mcp-server/src/jobs/authorization.ts#requireFilePermission; code:apps/mcp-server/src/tools/finance/definitions.ts#k14FinanceWritePolicy; code:apps/mcp-server/src/tools/finance/schemas.ts#receiptUploadInput; code:apps/mcp-server/src/tools/finance/tool-set.ts#FinanceToolSet; commit:7fce586; commit:920e5fe; Gegenlesen 455a784d -->

**Beleg für eine Position vor der Buchung.** Seit finance-receipt-upload v1 nimmt `cai.finance.41.receipt_upload` genau eines von `entry_id` und `position_id`; fehlen beide oder stehen beide da, antwortet der Connector mit `VALIDATION_FAILED`. Mit `position_id` liest der Server vor dem Start und noch einmal im Auftrag vor dem Verbrauch der Datei die Position (`GET /positions/{position_id}`): Ein verweigerter Abruf (403/404) beendet die Aktion mit dem übersetzten Dienstfehler; die gelieferte Position muss genau die angefragte sein (Vergleich ohne Groß- und Kleinschreibung, sonst `UPSTREAM_UNAVAILABLE`), zum Verein der Anmeldung gehören (`TENANT_MISMATCH`) und im Kontext einer Abteilung `department_id` als Zeichenkette gleich dieser Abteilung tragen; eine vereinsweite Position, eine fremde Abteilung und eine Position ohne das Feld werden mit `TENANT_MISMATCH` abgelehnt. Ihr Plan (`finance_plan_id`) muss eine UUID sein, sonst `UPSTREAM_UNAVAILABLE`; ob er offen ist, prüft erst das Anlegen der Buchung. Der Auftrag prüft Quelldatei, Grant und Finanzrecht wie beim Weg über die Buchung, legt die Datei als privaten Beleg des Plans der Position ab und hängt nichts an. Sein Ergebnis ist eine eigene strikte Form `{kind: "finance_receipt_file", position_id, file_id, size_bytes}` (`FINANCE_RECEIPT_FILE_JOB_RESULT_SCHEMA`); die Form mit `entry_id` bleibt unverändert, Plan und Dateiname gehen in keine der beiden. Das CLI gibt die Datei-ID aus und nennt den Folgeschritt: `cai.finance.25.entry_correction` mit `operation: "entry_create"`, derselben Position und `data.receipt_file_id`, dazu `money_account_id`, wo der Verein ein Geldkonto verlangt. Die Bindung der Datei endet beim Plan; der finance-service prüft beim Anlegen nur Verein, Kontext und Plan. <!-- q: code:apps/mcp-server/src/tools/finance/receipt-upload.ts#readReceiptPositionTarget; code:apps/mcp-server/src/jobs/finance-receipt-upload-executor.ts#FINANCE_RECEIPT_UPLOAD_EXECUTOR; code:apps/mcp-server/src/tools/finance/schemas.ts#receiptUploadInput; code:packages/connector-contracts/src/jobs/schemas.ts#FINANCE_RECEIPT_FILE_JOB_RESULT_SCHEMA; code:src/commands/action-file-upload.ts#financeReceiptResult; code:apps/mcp-server/tests/finance-receipt-upload-position.contract.test.ts; finance-receipt-upload v1 §2 -->

**Steuerprofil und Steuerwerte.** Die Aktion `cai.finance.42.tax_profile` führt das Steuerprofil des Vereins je Kalenderjahr: `list` und `show` lesen (für ein Jahr ohne eigenes Profil antwortet der finance-service mit dem letzten früheren, `stored: false`, `year` bleibt das gefragte Jahr), `set` legt das Profil des Jahres an oder ändert es, `recalculate` rechnet die Umsatzsteuer der offenen Buchungen des Jahres mit Angabe zur USt-Art nach. Die Pflichtfelder des Profils sind mit ihren Werten typisiert, auch `profit_method`; Vorsteueranteil, Verzichtsjahr und USt-IdNr. lässt das Schema offen, damit der Dienst mit dem Code seiner Regel antwortet (`tax_profile_share_invalid`, `tax_profile_opt_out_invalid`, `tax_profile_vat_id_invalid`) statt der Connector mit einem Validierungsfehler ohne Grund. Weil der Dienst mit PUT das ganze Profil ersetzt, liest `set` vorher das Profil des Jahres (Vorprüfung) und sendet den ganzen Rumpf: Ein weggelassenes optionales Feld behält den für dieses Jahr gespeicherten Wert (Antwort `kept_from_stored`), nur ein ausdrückliches `null` leert es. Ein gespeicherter Anteil beim Wechsel weg von `PARTIAL` und ein gespeichertes Verzichtsjahr beim Wechsel weg von `REGULAR` werden nicht still geleert: `set` lehnt mit `tax_profile_share_invalid` bzw. `tax_profile_opt_out_invalid` ab, bis das Feld ausdrücklich `null` ist. Ein aus einem früheren Jahr übernommenes Profil zählt nicht: Seine Werte gehen nicht in den Rumpf, die Antwort nennt alle unter `not_carried_over` mit dem Ursprungsjahr. Vor jedem Aufruf lehnt `set` die gekürzte Anzeigeform (`...` am Anfang des um Leerraum gekürzten Werts, so wie der Dienst ihn speichert; gekürzt wird mit genau den Zeichen von Pythons `str.strip()`, nicht mit `trim()`) und leere oder nur aus Leerzeichen bestehende Werte von Steuernummer und USt-IdNr. ab, ebenso eine USt-IdNr. über 1000 Zeichen und ein Verzichtsjahr vor 1900, jeweils mit dem Code der Regel (`tax_profile_tax_number_invalid` ist ein eigener Code des Connectors); das Schema setzt dort keine Grenze, die ohne Code ablehnen würde. Das Verzichtsjahr hat in Eingabe und Ausgabe denselben Wertebereich (ganze Zahl), damit ein vom Dienst gespeicherter Wert lesbar bleibt. Der Handler gibt nur die Felder von TaxProfileRead v1 weiter und prüft die Antwort von `set` gegen das Ausgabeschema, bevor der Wiederholungsspeicher sie behält; was der Dienst darüber hinaus oder anders liefert (etwa Felder aus v2, Freitext in `warnings`), erreicht weder die Antwort noch den Speicher. Bevor `set` ersetzt, prüft es die Leseantwort (Jahr, `stored`, `source_year` und die vier übernehmbaren Felder, übernommene Kennnummern auch auf Leerwert und gekürzte Form); passt sie nicht, wird nichts geschrieben. Ist der PUT von `set` oder der POST von `recalculate` gesendet und nicht mit einem 4xx abgelehnt (Op-Feld `keepsKeyAfterSend`, Baustein `sendKeepingKey`), gibt der Handler den Schlüssel nie mehr frei: Jedes spätere Scheitern (Antwort kein JSON, anderer Verein, Antwort außerhalb des Schemas, 5xx oder Zeitüberschreitung) wird zu einer Markierung ohne Inhalt, die der Wiederholungsspeicher behält; jeder Aufruf mit demselben Schlüssel meldet dasselbe unbekannte Ergebnis (`OUTCOME_UNKNOWN`), keiner schreibt erneut; bei `recalculate` auch nicht nach einer neuen Vorschau und einer zweiten Bestätigung mit demselben Schlüssel. Freigegeben wird der Schlüssel nur, wenn sicher nichts geschrieben wurde: Vorprüfung, Fehler des Clients vor dem Senden, Ablehnung des Dienstes (4xx). Der PUT von `set` und der POST von `recalculate` folgen keiner Weiterleitung (Op-Feld `noRedirect`, Option `redirect: "manual"` des Clients nur für diese Anfragen): Eine 3xx-Antwort gilt als gesendet mit unbekanntem Ergebnis, statt als 303 zum GET oder als 307 zum zweiten PUT zu werden. Allgemein für jede Domänen-Schreibaktion gilt: Ist der Handler zurückgekehrt, gibt die Laufzeit den Schlüssel auch dann nicht frei, wenn das Speichern des Ergebnisses (`completeWrite`) scheitert; die Antwort ist dann `OUTCOME_UNKNOWN` mit der Sperrdauer von 24 Stunden ab dem ersten Aufruf, und eine Wiederholung trifft bis dahin auf „wird bereits verarbeitet“ (siehe Schreibklassen). `updated_at` muss ein Zeitstempel sein, mit oder ohne Zeitzone; das Schema drückt das als `pattern` aus, nicht als `format: date-time`, das im exportierten Schema eine Zeitzone verlangte. Das Muster begrenzt den Kalender selbst (Tage je Monat, 29. Februar nur im Schaltjahr, ein Jahrhundert nur, wenn es durch 400 teilbar ist) sowie Stunde, Minute und Sekunde; das exportierte Schema lehnt damit dieselben Werte ab wie die lokale Prüfung, die nur dieses Muster anwendet. Scheitert die Vorprüfung, endet `set` mit `CONFLICT` und einem eigenen Code des Connectors, nie mit `OUTCOME_UNKNOWN`: `tax_profile_read_failed` (Lesen nicht beantwortet, also nicht der 404 `tax_profile_missing`), `tax_profile_stored_invalid` (Leseantwort unvollständig oder übernommene Kennnummer leer oder gekürzt). Für beide Gründe ergänzt das gemeinsame Fehlermodell (`PUBLIC_REASON_SENTENCES`, nur zusammen mit `CONFLICT`) die Meldung um „Es wurde nichts geschrieben.“ bzw. „Nothing was written.“: Weil `renderPublicError` den Satz aus dem Grund (`detail`) bildet, steht er in Meldung und Text der Werkzeugantwort und ebenso im CLI, das Code und Grund übernimmt, im Terminaltext und bei `--json`. Die Kürzung um Leerraum läuft in einem Durchgang von jedem Ende, und die Längengrenze der USt-IdNr. greift vorher, damit ein langer Wert keine quadratische Laufzeit erzeugt. Steuernummer und USt-IdNr. verlassen den Connector nur maskiert (`...` und die letzten vier Zeichen, wie `mask()` des Dienstes), in der Antwort, ihrem Text und dem Wiederholungsspeicher von `set`; die Ausgabeschemas lassen nichts anderes durch. `set` ist umkehrbar und läuft ohne Vorschau wie die Finanz-Einstellungen; es rechnet nicht nach, die Antwort warnt dann mit `recalculate_needed`. `recalculate` ist kritisch (`critical_write` mit Vorschau und Bestätigung) und weicht damit bewusst von v1 § 7 („umkehrbar, mit Vorschau“) ab; die nächste Fassung des Vertrags nimmt das auf. Die Vorschau liest das geltende Profil (Vorprüfung im Routenvertrag) und nennt Jahr, Ursprungsjahr, Regime, Vorsteuer und Anteil, dass gesperrte Buchungen übersprungen werden und dass ein Storno seiner Buchung auch über die Jahresgrenze folgt; denselben Satz zeigt die Bestätigungsansicht (`safe_summary` der Vorschau, sonst der allgemeine Satz). Seit steuerprofil v2 § 3.7 holt die Vorschau zusätzlich die Vorschau des Dienstes (`POST …/recalculate` mit `{"preview": true}`, im Routenvertrag als Vorprüfung, schreibt nichts und zählt in der Laufzeit nicht als geschriebener Schritt: Option `writes_nothing` des Clients). Ihre Zähler (`would_recalculate`, `unchanged`, `locked_skipped`, `cross_year_reversals`) stehen genau in Satz und Wirkung, und die Ansicht zeigt unter „Betroffen“ die Zahl der neu berechneten Buchungen (Feld `affected_count` der Vorschau). Die Marke der Vorschau (`profile_etag`) muss die Marke des Lesens im `ETag` sein, sonst nennte der Satz ein anderes Profil als die Zähler; der Token muss `<profile_etag>-d<data_revision>` sein. Andernfalls gibt es keine bestätigbare Vorschau. Das Feld `affected_known: false` bleibt im Vertrag der Bestätigung für Vorschauen, die nicht zählen können. Bestätigungspflicht und Risikoklasse sind nicht getrennt: Laufzeit, Projektor und Widget verlangen für eine Vorschau `critical_write`. Scheitert die Vorschau (etwa das Lesen des Profils), meldet die Laufzeit einen Lesefehler, kein `OUTCOME_UNKNOWN`: Eine Operation hinter einer Bestätigung schreibt beim ersten Aufruf nie. Nur der 404 `tax_profile_missing` gilt als „kein Profil“; ein anderer Lesefehler oder ein Profil eines anderen Vereins ergibt keine bestätigbare Vorschau. Die Bestätigung ist an den Token der Vorschau gebunden: Die bestätigte Anfrage liest und zählt erneut, ein anderer Token endet mit `CONFLICT`, ohne nachzurechnen, und der POST sendet den Token (`{"preview_token": …}`). Der Dienst vergleicht Marke und Datenstand unter seinen Sperren und lehnt eine Änderung dazwischen mit 409 `tax_profile_revision_mismatch` bzw. `tax_recalculate_preview_stale` ab; das Fenster zwischen erneutem Lesen und POST ist damit geschlossen. Ohne Token einer bestätigten Vorschau sendet der Handler nichts. `set` sendet den PUT bedingt: `If-Match` mit genau dem `ETag` seines eigenen Lesens (Option `if_match` des Clients; das `ETag` liefert die Option `on_etag`, auch beim 404 eines Jahres ohne Profil). Gesendet wird nur eine Marke der Form `"t<Jahr>-p…-s…-r…-f…"` des gefragten Jahres, nie `*` oder eine schwache Marke; fehlt sie, schreibt `set` nichts (`CONFLICT`, eigener Code `tax_profile_mark_missing`), damit ein fehlender Header den Schreibvorgang nicht ungeschützt macht. Eine veraltete Marke lehnt der Dienst mit 409 `tax_profile_revision_mismatch` ab. Beide 409-Codes sind geprüfte Fachcodes mit festem Satz („Es wurde nichts geschrieben.“ und die Aufforderung, neu zu lesen bzw. neu vorzuschauen). Lesen erlauben die Finanzrechte einschließlich `view_finances`, Schreiben nur `manage_finances` oder `manage_club_settings`. Das Profil gehört dem Verein: Seine Operationen sind für den Kontext einer Abteilung gesperrt (`department_scope: forbidden`, also nicht angeboten und abgewiesen), und das Eingabeschema kennt kein `department_id`. `cai.finance.43.tax_values` liest die Steuerwerte mit Gültigkeit (Sätze, Grenzen, Pauschalen), wahlweise die an einem Tag (`on`); sie sind Recht, keine Vereinsdaten: Es genügt die Anmeldung mit Verein (`club.read`, kein Finanzrecht), auch im Abteilungskontext, und das CLI entsperrt dafür die Finanzdaten nicht. Einen Grant ganz ohne Verein erreichen die Domänen-Werkzeuge allerdings grundsätzlich nicht: `bindOAuthClub` bindet jede Domänen-Aktion an den Verein der Anmeldung, und Sichtbarkeit wie Berechtigungsauskunft setzen einen Verein voraus; ein vereinsfreier Lesezugriff bräuchte einen eigenen öffentlichen Werkzeugweg wie die Hilfe. Ausgaben sind typisiert; Warnungen und Schlüssel sind Codes, die Aufzählungen der Antwort sind offene Codes, damit die Werte der Fassung v2 die Antwort nicht brechen. Die Codes der Regeln (`tax_profile_*`, `vat_*`) erreichen den Kunden als bloßer Code; `tax_profile_missing` gibt die Fehlergrenze als einzigen Grund eines `NOT_FOUND` weiter, und nur für `cai.finance.42.tax_profile` (die Laufzeit reicht die Aktion an `publicToolError` durch), weil er nur den Verein der Anmeldung betrifft. USt je Buchung, die USt-Vorgabe am Posten und der Simulator folgen mit Fassung v2 des Vertrags. <!-- q: code:apps/mcp-server/src/tools/finance/hub.ts#mergeStoredTaxProfile; code:apps/mcp-server/src/tools/finance/hub.ts#maskTaxId; code:apps/mcp-server/src/tools/finance/hub.ts#taxProfileCheck; code:apps/mcp-server/src/tools/finance/preview.ts#readTaxProfile; code:apps/mcp-server/src/tools/finance/policies.ts#FinanceConfirmationPolicy; code:apps/mcp-server/src/tools/finance/tool-set.ts#FinanceToolSet; code:apps/mcp-server/src/public-tool-error.ts#publicToolError; code:packages/connector-contracts/src/public-errors.ts#PUBLIC_REASON_SENTENCES; code:src/errors.ts#toPublicError; code:apps/mcp-server/src/finance-detail-codes.ts#FINANCE_DETAIL_CODES; code:apps/mcp-server/src/tools/finance/preview.ts#readTaxProfileMarked; code:packages/comvenio-client/src/client.ts#ComvenioApiRequest; steuerprofil v1 §7; steuerprofil v2 §3.4; steuerprofil v2 §3.7; Gegenlesen c13a79a9; Gegenlesen 1edc32a6 -->

**Probelauf Zahlungstag der Stornos.** Die Aktion `cai.finance.45.payment_date_probe` liest mit der einzigen Operation `report` den Probelauf D15 des finance-service (`GET /clubs/{club_id}/finance/payment-dates/d15-probe`): je Paar aus Buchung und Gegenbuchung den alten und den neuen wirksamen Zahlungstag, den Betrag des Originals mit Vorzeichen, die Sperren, die Tage mit geändertem Tagesendbestand (`balance_days`), die berührten Kassenberichte mit ihren Wirkungen (`TOTALS`, `OPENING`, `CLOSING`) und die Pläne mit geändertem Übertrag, dazu Summen über alle Paare des Filters und die Fortsetzung `next_after_reversal_entry_id`. Die Abfrageparameter `money_account_id`, `plan_id`, `only_changed`, `after_reversal_entry_id` und `limit` (1–500) sind freiwillig und gehen nur als Abfrage hinaus, wenn sie genannt sind. Die Aktion ist eine reine Leseoperation (`read`, Gate `inline`, Scope `finance.read`, ohne Vorschau und Bestätigung). Anders als die übrigen Leseoperationen verlangt sie „Finanzen verwalten“ (`manage_finances` oder `manage_club_settings`, Op-Feld `access: "manage"`), weil der Bericht alle Konten und Pläne des Vereins liest und eine Datenumstellung vorbereitet; `view_finances` sieht die Aktion nicht, und der Dienst prüft dasselbe. Sie gehört dem Verein (`department_scope: forbidden`): Im Kontext einer Abteilung wird sie nicht angeboten und abgewiesen, das Eingabeschema kennt kein `department_id`. Die Ausgabe ist typisiert (Kennungen, Tage, Beträge, Zähler, feste Wörter; `missing_reason` nur `NOT_FOUND` oder `DELETED`); ein Paar ohne Original trägt `null`, wo kein neuer Tag bestimmbar ist. Personenfelder und Freitext gibt es nicht, deshalb maskiert die Aktion nichts. Die Codes des Probelaufs (`payment_date_probe_filter_unknown`, `payment_date_probe_too_large`) und die übrigen neuen Codes des Vertrags (`payment_date_*`, `document_group_*`) stehen in der Liste der geprüften Finanz-Codes und erreichen den Kunden als bloßer Code, auch an den bestehenden Wegen (Ändern einer Buchung, Einzelfreigabe und Storno eines Gruppenmitglieds). Das CLI ruft die Aktion mit `comvenio finance run payment-date-probe report`, ohne Schlüssel und ohne Bestätigung; `--department` lehnt es ab. Die Nummer 44 bleibt für `cai.finance.44.tax_profile_v2` frei. <!-- q: code:apps/mcp-server/src/tools/finance/hub.ts#PAYMENT_DATE_PROBE_OUTPUT; code:apps/mcp-server/src/tools/finance/hub.ts#paymentDateProbeShape; code:apps/mcp-server/src/tools/finance/hub.ts#policy; code:apps/mcp-server/src/finance-detail-codes.ts#FINANCE_DETAIL_CODES; code:apps/mcp-server/tests/finance-payment-date-probe.contract.test.ts; steuerprofil v2.5 §C; steuerprofil v2.5 §H.1; steuerprofil v2.5 §H.2 -->

**Kette der Zahlungstag-Vermerke.** Die neuen Codes aus steuerprofil v2.9 § 6 (`payment_date_correction_unknown`, `payment_date_correction_not_current`, `payment_date_correction_chain_unclear`, `payment_date_correction_chain_not_enabled`, `payment_date_correction_changed`, `payment_date_receipt_required`) stehen in der Liste der geprüften Finanz-Codes. Sie antworten auf `POST /entries/{entry_id}/payment-date-correction` und `POST /document-groups/{group_id}/payment-date-correction`. Keine Connector-Aktion ruft diese Routen bisher (Kandidat seit v2.5); die Codes sind für eine spätere Vermerkaktion hinterlegt und erreichen den Kunden dann als bloßer Code. Der Satz dahinter kann eine Buchung, eine Gruppe oder den Kopf der Kette nennen und bleibt beim Dienst, ebenso der Kopf im Antwortheader. Heute schon erreichbar ist die Stichtagsregel § 7 an den bestehenden Stornos (Einzel-, Gruppen-, Konto- und Abteilungsumbuchungsstorno): 503 `recording_clock_behind`. Der Dienst hat dann nichts geschrieben, weil seine Uhr nicht nach einer Erfassung liegt, auf der der Schritt aufbaut. Der Client liest genau diesen 503 (Dienst `finance`, der vom Dienst gesendete Code, nicht ein Wort einer Meldung) als `CONFLICT` statt als `UPSTREAM_UNAVAILABLE`, wie den 423 `finance_locked`: Ein Schreibaufruf endet damit nicht als `OUTCOME_UNKNOWN`, die Laufzeit gibt den Idempotenzschlüssel frei, und das gemeinsame Fehlermodell ergänzt „Es wurde nichts geschrieben. Bitte den Vorgang in einigen Minuten erneut starten.“ (`PUBLIC_REASON_SENTENCES`, nur zusammen mit `CONFLICT`), in der Werkzeugantwort wie im CLI. Jeder andere 503, auch derselbe Grund von einem anderen Dienst, bleibt ein Ausfall. Als Grund gibt der Client dann nur den bloßen Code weiter, nicht den Satz des Dienstes, und markiert den Fehler mit `nothing_written` (Feld des Connector-Fehlers, nur vom Client gesetzt). `recording_clock_behind` steht bewusst nicht in der Liste der geprüften Finanz-Codes, weil diese das erste Wort jedes Konflikts durchlässt. Code und Satz erreichen den Kunden nur mit dieser Markierung (`MARKED_REASONS` in `publicToolError`), dann auch als Zeile „Grund“ im Text; ein Konflikt eines anderen Dienstes mit diesem Code, ob bloß oder am Anfang einer Meldung, bekommt weder Code noch Satz. <!-- q: code:packages/comvenio-client/src/client.ts#upstreamError; code:apps/mcp-server/src/public-tool-error.ts#MARKED_REASONS; code:apps/mcp-server/src/finance-detail-codes.ts#FINANCE_DETAIL_CODES; code:packages/connector-contracts/src/public-errors.ts#PUBLIC_REASON_SENTENCES; code:apps/mcp-server/tests/finance-note-chain-codes.contract.test.ts; code:apps/mcp-server/tests/finance-write-keeps-key.integration.test.ts; steuerprofil v2.9 §6; steuerprofil v2.9 §7; steuerprofil v2.9 §13 -->

**Vermerk in ein abgeschlossenes Jahr.** Seit finanz-fluss v1.4 § 3 liest die Vorschau der Operation `note` von `cai.finance.46.payment_date` und `cai.finance.47.document_group` die Prüfroute `POST …/payment-date-correction/check` mit dem Körper des Vermerks (`writes_nothing`, ohne Weiterleitung; `writesNothing` der Laufzeit lässt genau diese beiden Pfade als nicht schreibend gelten, sonst wäre ein späterer Fehler des Vermerks `write_step_partial`). Die Antwort wird Feld für Feld geprüft (Flag passt zur Liste, Plankennungen genau die der Liste, jede bewegte Buchung eine dieses Aufrufs, jedes Konto eines des Vereins); der Hinweis je Plan wird aus den Feldern gebaut, ohne Plan- oder Kontonamen. `closed_periods` (höchstens 20) und `closed_plan_ids` stehen im Effekt und reisen als `comvenio/preview` in `_meta` zur CLI; die Bindung der Bestätigung enthält alle Einträge. Die Plankennungen der Vorschau liegen je Eingabeobjekt in einer `WeakMap`; `noteBody` hängt sie beim bestätigten Aufruf als `confirmed_closed_plan_ids` an, nie aus der Eingabe. 404 ohne Code oder 405 der Prüfroute ergibt `CONFLICT` mit dem eigenen Grund `closed_period_check_missing`; 422 `closed_period_confirmation_required` geht als Code mit festem Satz durch (`PUBLIC_REASON_SENTENCES`). <!-- q: code:apps/mcp-server/src/tools/finance/payment-notes.ts#closedCheck; code:apps/mcp-server/src/tools/finance/payment-notes.ts#noteBody; code:apps/mcp-server/src/domain-runtime.ts#writesNothing; code:apps/mcp-server/tests/finance-closed-period-notes.integration.test.ts; finanz-fluss v1.4 §3 -->

**Beleg, Kasse und Steuerhinweis (finanz-fluss v1.5 § 6).** Die Prüfroute eines Dienstes nach v1.5 trägt `refusals`, `cash_shortfalls`, `tax_note` und je Eintrag `money_account_kind` und `receipt_required`; `readClosedCheck` liest sie Feld für Feld (`readRefusals`): `receipt_required` genau bei `AUDITED` mit `INTO` oder `OUT_OF`, Codes nur `payment_day_in_closed_period`, `payment_date_receipt_required` und `cash_negative` in dieser Rangfolge (der erste seit finanz-fluss v1.7 § 2 Nr. 8, auch bei leeren `closed_periods`, für Vermerk und Storno; die Prüfroute liefert nur den Code, deshalb nennen seine zwei Sätze den Weg für alle Lagen und dass nur Comvenio ein Jahr wiedereröffnet), `cash_negative` genau mit einem Fehlbetrag an einer Kasse eines gelisteten Plans (unter null, Tag im Plan), `tax_note` Text genau bei `INTO` oder `OUT_OF`; sonst `CONFLICT` wie jede unlesbare Antwort. Fehlt `refusals` (Dienst nach v1.4) und ist ein abgeschlossenes Jahr berührt, sendet die Vorschau nichts (`CONFLICT`, eigener Satz). Ist `refusals` nicht leer, wirft die Vorschau `VALIDATION_FAILED` mit dem ersten Code als `detail` und je Code dem Satz aus den Feldern (Jahr, Tag, Betrag, „Kasse Kennung <8 Zeichen>“); die Sätze hängen über `withRefusalNotes` (`refusal-notes.ts`) am Fehler, `publicToolError` gibt sie als `notes` aus und setzt sie an die Stelle der Ursache des Katalogs, die CLI (`toPublicError`, geprüft mit `publicRefusalNotes`: eine Zeile, höchstens 400 Zeichen, höchstens vier, bei `claim_maybe_paid` zwanzig) ebenso. Im `safe_summary` folgen auf den Hinweis je Kasse ohne Fehlbetrag der Kassensatz und bei `tax_note` die Kurzform (`TAX_NOTE_SHORT`); der volle `tax_note` steht im Effekt. Die Bindung enthält `refusals`, `cash_shortfalls`, `tax_note` und je Eintrag `receipt_required`. Lehnt der Dienst den bestätigten Vermerk mit 422 und einem dieser drei Codes ab, hängt `onRefusal` der Operation (`noteRefusedAfterPreview`) den Satz „Der Stand hat sich seit der Vorschau geändert“ an; der Code geht durch, der Satz des Dienstes mit Konto und Zeiträumen nicht. Gemessen (Stand v1.5): ein Plan mit einer Kasse, `INTO` und allen Sätzen 984 Zeichen; ein Plan mit Bank und Kasse 1.037, zwei Pläne gemischt 1.197; seit v1.6 zeigen diese die Kurzform (nächster Absatz). `cai.finance.28.plan_result` `reconciliation` gibt `explained_deviations[]` ohne `reason` aus, bei jeder Art (`withoutDeviationReasons` als `map` der Operation, nicht über die Sperrliste). <!-- q: code:apps/mcp-server/src/tools/finance/payment-notes.ts#readRefusals; code:apps/mcp-server/src/tools/finance/payment-notes.ts#refusalError; code:apps/mcp-server/src/tools/finance/payment-notes.ts#noteRefusedAfterPreview; code:apps/mcp-server/src/refusal-notes.ts#withRefusalNotes; code:apps/mcp-server/src/tools/finance/hub.ts#withoutDeviationReasons; code:apps/mcp-server/tests/finance-closed-period-notes-v15.integration.test.ts; finanz-fluss v1.5 §6; finanz-fluss v1.7 §2 -->

**Kurzform, Folgejahr und geschützte Storni (finanz-fluss v1.6 § 3, § 2.11, § 4 Nr. 2; finance-payment-notes-cli v1.1).** `closedParts` baut den Hinweis in zwei Stufen aus denselben Feldern: die volle Form (Hinweis je Plan, Schlusssätze, Kassensatz, `TAX_NOTE_SHORT`, dann der bisherige Satz zum Vorgang) und die Kurzform (Hinweise wörtlich gleich, kurze Schlusssätze, „Kassenbuch <J> (<Konto>): kein Tag unter null.“, `TAX_NOTE_SHORTER`, ein Satz „Vorgang: …; Einzelheiten in effects.“). `chosenForm` zeigt die volle Form bis 1.000 Zeichen, sonst die Kurzform, sonst `CONFLICT` mit dem eigenen Grund `closed_period_hint_too_long` (Katalogsatz in `PUBLIC_REASON_SENTENCES`, Code in `FINANCE_DETAIL_CODES`); abgeschnitten wird nie. Einträge gleichen Plans, Kontos und gleicher Richtung fasst der Hinweis zu einer Summe zusammen. `OPENING` (Folgejahr über die Eröffnung) hängt als „, Eröffnung <Betrag>“ am Hinweis des Plans, wenn dieser für dasselbe Konto `INTO` oder `OUT_OF` trägt, sonst steht es als eigener Satz „Achtung: Damit ändert sich die Eröffnung …“; `receipt_required` gilt bei `AUDITED` auch für `OPENING`. Eine Gruppe steht in der Kurzform als Anzahl mit Summe, nur weil der Nachweis vorliegt, dass `effects` vor der Bestätigung sichtbar sind (Test „v1.1 § 2: the preview output of a group shows every member with its number and amount“, über `CliConnectorClient`, `formatCallText` und `runHub`); `SUMMARY_FORM_SEAM.group_members_in_effects` ist der Schalter des Testdoppels (ohne Nachweis die Mitgliederliste wie v1), `SUMMARY_FORM_SEAM.observe` sieht beide gebauten Formen für die Längenproben. Die vier Stornowege (`cai.finance.25` `reverse`, `cai.finance.24` `transfer_reverse`, `cai.finance.27` `reverse`, `cai.finance.47` `reverse`) fragen in der Vorschau `…/reverse/check` mit dem Körper des Aufrufs (`reversalPreview`, für die Gruppe in `documentGroupPreview`; `writesNothing` lässt die vier Pfade als nicht schreibend gelten, die Überträge nur im Verein des Aufrufs); die Antwort liest `readClosedCheck` mit Richtungen nur `INTO` und `OPENING`. Mit berührtem Jahr gibt es je Plan den Hinweis „Achtung: Das Storno ändert den Endbestand …“ (Plan des Tags, `INTO`) bzw. den Satz „Achtung: Damit ändert sich die Eröffnung …“ (Folgejahr, `OPENING`), mit Vorzeichen; meldet die Prüfroute nur `OPENING` (finanz-fluss v1.7 § 2 Nr. 4: Fall A im Plan des Tags, Folgejahr nach dem Vermerk abgeschlossen), besteht der Hinweis nur aus dem Eröffnungssatz, und Bestätigung und Beleg gelten genauso (keine Bedingung „nur mit `INTO`“, Tests „v1.7 § 5 no. 1 …“ je Weg); dazu `closed_periods` im Effekt (über `comvenio/preview` in `_meta`) und die Prüfung in der Bindung (`REVERSAL_CRITICAL` in `REREAD_ON_CONFIRM` und gebunden); `reversalBody` bzw. `noteBody` senden beim bestätigten Aufruf `confirmed_closed_plan_ids` der Vorschau und das neue Eingabefeld `receipt_file_id`. `confirmed_closed_plan_ids` in `data` ist keine Eingabe (`VALIDATION_FAILED`). 404 ohne Code oder 405 der Prüfroute: Storno wie bisher ohne Hinweis (F-28). Trägt der Aufruf dann `receipt_file_id`, sendet die CLI das Feld nicht (ein Dienst vor v1.6 kennt es nicht: Buchung und Überträge übergehen es, die Gruppe lehnt es als unbekanntes Feld ab), und die Vorschau sagt vor der Bestätigung „Der Beleg (receipt_file_id) wird bei dieser Fassung des Finanzdienstes nicht am Storno gespeichert; das Storno läuft ohne Beleg.“ (`RECEIPT_NOT_STORED`, im Effekt `receipt_stored: false`). Gibt es die Prüfroute und berührt das Storno kein abgeschlossenes Jahr, speichert der Dienst den Beleg ebenfalls nicht (§ 2.10 Nr. 3); gesendet wird er, und die Vorschau sagt „Der Beleg (receipt_file_id) wird nicht am Storno gespeichert, weil es den Endbestand keines abgeschlossenen Jahres gegenüber dessen Abschluss ändert; das Storno läuft ohne Beleg.“ (`RECEIPT_NOT_KEPT`, ebenfalls `receipt_stored: false`); beides gilt auch für einen Beleg in `data` (`hasReceipt`). Ob das CLI anhält, entscheidet auf beiden Seiten `leftToPerson` aus `connector-contracts`: bei berührtem abgeschlossenem Jahr, bei `receipt_stored: false` bei einem Beleg, der eine Auslage bezahlt (`claim_payment`), und, wenn die Vorschau eines der drei Storni oder von `receipt_attach` keine Wirkungen nennt. Das CLI sagt das in `params._meta` (`CLI_CALL_META`); fehlt die Angabe an der Route `/cli`, ist das CLI älter und bestätigte selbst, und der Connector lehnt diese Schritte mit `CONFLICT`, `cli_update_required` ab, statt eine Bestätigung auszustellen. Dasselbe gilt für vier Schritte, die immer anhalten und die ein älteres CLI nicht kennt (`PERSON_ALWAYS`: `receipt_approve_claim`, `expense_claim_settle`, `audit_assignment` `extend`, `settings` `four_eyes_off`). Der Satz dazu reist auch in `detail` (`cli_update_required: …`): Ein älteres CLI baut die Meldung aus seinem eigenen Katalog und zeigt vom Connector nur dieses Feld. Vor der Vorschau läuft die Vereinsprüfung von Buchung und Übertrag (`CHECK_BEFORE_PREVIEW`). Ohne Kontenliste (etwa in einer Abteilung) nennt der Hinweis jedes Konto mit Art und Kennungsbeginn. Gemessene Längen je Prüffall stehen in `finance-closed-period-notes-v16.integration.test.ts`. <!-- q: code:apps/mcp-server/src/tools/finance/payment-notes.ts#closedParts; code:apps/mcp-server/src/tools/finance/payment-notes.ts#chosenForm; code:apps/mcp-server/src/tools/finance/payment-notes.ts#reversalPreview; code:apps/mcp-server/src/tools/finance/payment-notes.ts#reversalBody; code:apps/mcp-server/src/domain-runtime.ts#writesNothing; code:packages/connector-contracts/src/person-confirmation.ts#leftToPerson; code:apps/mcp-server/tests/finance-closed-period-notes-v16.integration.test.ts; finanz-fluss v1.6 §3; finanz-fluss v1.6 §4; finanz-fluss v1.7 §5 -->

**Prüfer ohne Konto (finance-audit-assignment v2 § 12, v2.1, v2.2).** `cai.finance.48.audit_assignment` führt Zuweisungen an Personen ohne Konto (`tools/finance/audit-link.ts`). Der Code des Prüflinks verlässt den Connector genau einmal: in der Antwort des bestätigten `create` oder `reissue`, und nur auf `/cli` (`mayShowCode`); auf `/mcp` lehnt `auditCodeCheck` beide Schritte vor der Vorschau und beim Bestätigen ab (`audit_link_code_cli_only`). Was der Schreibkoordinator für eine Wiederholung aufhebt, formt `STORED_RESULT`: `create` und `reissue` ohne Code und E-Mail mit Hinweis auf `reissue`, `extend` ohne E-Mail. Bleibt der Ausgang von `create` (Person ohne Konto) oder `reissue` offen, wählt die Laufzeit aus Aktion, Operation und Eingabe einen eigenen Grund (`UNKNOWN_OUTCOME_REASON`: `audit_link_create_unknown`, `audit_link_reissue_unknown`); `publicToolError` setzt ihn nur bei `OUTCOME_UNKNOWN` und vor jeden anderen Grund, der Satz ersetzt die Ursache des Katalogs und reist als `detail` zum CLI. Sein eigener nächster Schritt (`next_command` des Grundes, hier `list --kinds LINK`) ersetzt den allgemeinen des Codes, der sonst zum erneuten Aufruf riete. `notice` bestimmt den Hinweis neben dem Code (`codeNote`): Bei `FAILED` und `NOT_CONFIGURED` nennt er `reissue`, statt den Link als unterwegs zu melden. Bei 409 `audit_auditor_name_similar` liest der Client die Liste `similar_to` neben dem Text (`CODED_LISTS`, über `on_error_detail`); `auditCreateRefused` macht daraus nach Prüfung (Steuerzeichen, Länge, keine E-Mail) einen Satz in `notes`. 503 `member_service_unavailable` liest der Client nur bei `POST` auf die drei Wege Anlegen, `link/reissue` und `extend` als „nichts geschrieben“ (`AUDIT_MEMBER_CHECK_FIRST`, eigener Grund `audit_member_check_unavailable` mit `nothing_written`): Der Dienst fragt dort Rechte und Mitgliedschaft vor Sperre und Speichern ab und antwortet nach dem Commit nie mit diesem Code; überall sonst bleibt es ein Ausfall. Für 503 `finance_right_unavailable` (v2.2 § 5 Nr. 7) gilt dasselbe nur beim Anlegen (`AUDIT_CREATE`). <!-- q: code:apps/mcp-server/src/tools/finance/audit-link.ts#auditCodeCheck; code:apps/mcp-server/src/tools/finance/audit-link.ts#auditCreateRefused; code:apps/mcp-server/src/domain-runtime.ts#STORED_RESULT; code:apps/mcp-server/src/domain-runtime.ts#UNKNOWN_OUTCOME_REASON; code:apps/mcp-server/src/public-tool-error.ts#publicToolError; code:packages/comvenio-client/src/client.ts#AUDIT_MEMBER_CHECK_FIRST; code:apps/mcp-server/tests/finance-audit-link.contract.test.ts; code:apps/mcp-server/tests/finance-audit-link-code.integration.test.ts; finance-audit-assignment v2 §12; finance-audit-assignment v2.2 §5 -->

**Auslagen und erneute Auswertung.** `cai.finance.25.entry_correction` führt `receipt_analyze` (`POST /receipt-scans/{id}/analyze`, ohne Bestätigung: bucht nichts), `receipt_approve_claim` (`…/approve-claim`) und `expense_claim_settle` (`POST /expense-claims/{id}/settle`), beide kritisch (`tools/finance/expense-claims.ts`). `claimPreview` liest Beleg oder Auslage, Position, Pläne und Geldkonten, lehnt mit den Codes des Dienstes ab, was er ablehnen würde, und liest beim Bestätigen erneut (`REREAD_ON_CONFIRM`). Geldkonto, Tag und Position, die die Vorschau nennt, sendet `claimSettleBody` ausdrücklich, damit der Dienst nichts anderes einsetzt. Ohne `money_account_id` fragt `payoutAccount` die Buchungskonten des Knotens der Position (`…/by-id/{plan_id}/booking-accounts`) und nimmt nur, was auch der Dienst nimmt: ein eigenes Konto der Abteilung (`OWN_DEPARTMENT`, `CLUB_ACCOUNT`), beim Überweisen das Standardkonto, bar die einzige Kasse; sonst `money_account_required`. Den offenen Betrag und die schon verknüpften Buchungen nimmt `openAmount` aus `open_amount_cents` und `payouts` der Auslage; fehlen sie (älterer Dienst), gibt es keine Bestätigung, gerechnet wird nicht. Auch `receipt_attach` ist an den gelesenen Stand gebunden, wenn der Beleg zu einer Auslage gehört: `attachPreview` nennt den Betrag der Buchung und den danach offenen Rest, für den Betrag folgt keine Erstattung mehr; trägt die Buchung einen eigenen Beleg oder liegt sie in einem anderen Plan als die Datei, sagt sie, dass nur die Auslage zugeordnet wird (`links_only`), und bei einer Datei im Belegeingang, dass sie in den Plan der Buchung umzieht. Steht die Buchung schon in `payouts`, endet die Vorschau mit `entry_pays_claim_already` als erledigt, ohne den Satz „nicht angehängt“ (`attachedAlready`); eine Umbuchung oder Bestandskorrektur (`source_type`, `NO_PAYOUT`) mit `entry_no_payout`. `claim_receipt_overbooked` und `receipt_scan_open` kommen von jeder Route, die `receipt_file_id` an eine Ausgabe setzt; ihre Sätze stehen einmal in `PUBLIC_REASON_SENTENCES`, der Vertragstest prüft sie je Operation und die Liste der Operationen gegen die Routen in `K14_ACTION_DEFINITIONS`. Die Wirkung `claim_payment` hält das CLI nach der Vorschau an (`callFinance`); sie erreicht es über `_meta` (`PREVIEW_EFFECTS_OF_OPERATION_IN_META`), und schickt ein Server für `receipt_attach` keine Wirkungen, hält das CLI ebenfalls an. Ein Beleg des Vereins behält die allgemeine Vorschau. `approvePreview` berichtigt auch eine anerkannte Auslage und zeigt alten und neuen Betrag, nie unter der gebuchten Summe; gleicht der neue Betrag ihr, ist die Auslage danach erledigt (`settles_claim`). Ist nichts offen, antwortet `settlePreview` wie der Dienst mit `claim_nothing_open`, auch bei einer erstatteten Auslage. `readSuspects` liest bis zu 1000 Buchungen aus `not_paid_by`, je zehn zugleich. Der Satz der Vorschau hat höchstens 1000 Zeichen; `finish` nimmt die erste Form, die passt. Jede verdächtige Buchung steht darin mit Nummer, Tag und Betrag, weil eine Journalnummer nur je Haushaltsplan zählt. Nur wo der Mensch die Wirkungen sieht (`context.surface === "cli"`, `DATA_FORMS`), darf der Satz auf `preview_effects` verweisen; über MCP gibt es dann keine Bestätigung, sondern den Weg in die App. `note` steht im Wortlaut in Satz und Wirkung und wird nie gekürzt (`noteOf` lehnt ab, was die Bestätigung nicht zeigen darf). `own_claim` sagt, dass `submitted_by` die angemeldete Person ist; die Kennung selbst geht nicht mit. Einen Hinweis ans Mitglied verspricht die Vorschau nur, wenn es noch eines gibt (`tellsMember`). `noteClaimRefusal` stellt vor jeden Grund, dass nichts geschehen ist; hängt der Weg weiter vom Schritt ab (`receipt_action_pending`, `receipt_plan_fixed`), steht er in `SENTENCES_OF_STEP`. Bei 409 `claim_maybe_paid` liest der Client das JSON hinter dem Code (`CODED_JSON_LISTS`: `entries` und `open_amount_cents`), `claimMaybePaid` nennt daraus den offenen Betrag und die geprüften Buchungen, auch bei `entry_create`; was nicht in die Meldung passt, nennt der nächste Versuch; `not_paid_by` schickt nur, wer die Frage der Vorschau bestätigt. Die Antworten führen weder Bankverbindung noch Personen (`claimAnswer`, `claimScanAnswer`, für alle übrigen Schreibwege der Belege `receiptAnswer`); Liste und Einzelansicht nennen zusätzlich `member_id` und `has_bank_details` (`receiptRead`). Felder und Codes: Vertrag receipt-capture v1.1 §§ 2 bis 4. <!-- q: code:apps/mcp-server/src/tools/finance/expense-claims.ts#claimPreview; code:apps/mcp-server/src/tools/finance/expense-claims.ts#claimSettleBody; code:apps/mcp-server/src/tools/finance/expense-claims.ts#noteClaimRefusal; code:apps/mcp-server/src/tools/finance/expense-claims.ts#claimMaybePaid; code:apps/mcp-server/src/tools/finance/expense-claims.ts#openAmount; code:apps/mcp-server/src/tools/finance/expense-claims.ts#attachPreview; code:apps/mcp-server/src/tools/finance/expense-claims.ts#receiptAnswer; code:apps/mcp-server/src/tools/finance/expense-claims.ts#receiptRead; code:apps/mcp-server/src/tools/finance/expense-claims.ts#finish; code:apps/mcp-server/src/domain-runtime.ts#PREVIEW_EFFECTS_OF_OPERATION_IN_META; code:src/commands/finance-connector.ts#callFinance; code:packages/comvenio-client/src/client.ts#CODED_JSON_LISTS; code:apps/mcp-server/tests/finance-expense-claims.contract.test.ts; code:apps/mcp-server/tests/finance-expense-claims.integration.test.ts -->

**Finanzeinstellungen.** `cai.finance.23.settings` `update` schreibt ohne Bestätigung. Fehlt ein gesendetes Feld in der Antwort (ein älterer Dienst lässt unbekannte Felder still weg), wirft `settingsTaken` `fieldNotSavedError`, und der Aufruf endet mit `FIELD_NOT_SAVED` statt `completed`; geprüft wird nur, ob das Feld da ist. `audit_link_four_eyes` nimmt `update` nur als `true` (`auditSettingsCheck`, Grund `audit_link_four_eyes_off_confirm`), auch keine Schreibweise, die der Dienst als falsch läse. Abgeschaltet wird das Vier-Augen-Prinzip nur mit der kritischen Operation `four_eyes_off`: Vorschau mit den Folgen, dann derselbe `PUT` mit genau diesem Feld; `finance run` hält nach der Vorschau an (`EXPLICIT_CONFIRMATION`). Das CLI vor dieser Änderung bestätigt den Schritt über `finance run` selbst; Meldungen und Artikel nennen deshalb `comvenio action call`, das in keiner Fassung selbst bestätigt. <!-- q: code:apps/mcp-server/src/tools/finance/hub.ts#settingsTaken; code:apps/mcp-server/src/tools/finance/audit-link.ts#auditSettingsCheck; code:apps/mcp-server/src/tools/finance/preview.ts#buildK14Preview; code:src/commands/finance-connector.ts#EXPLICIT_CONFIRMATION; code:apps/mcp-server/tests/finance-audit-link.contract.test.ts -->

**Einkauf mit Kaufdatum.** `cai.shopping.13.purchased` nimmt optional das Kaufdatum `purchased_on` (Tag als `JJJJ-MM-TT`) und reicht es an den supply-service weiter; Anlegen und Ändern einer Position (`cai.shopping.10.item_add`, `cai.shopping.11.item_update`) nehmen es im Rumpf. Ohne Angabe setzt der supply-service beim Kauf den heutigen Tag; einen Tag in der Zukunft oder ohne Kauf lehnt er ab. Die Buchhaltung bucht den Einkauf mit diesem Tag. <!-- q: code:apps/mcp-server/src/tools/supply-menu-shopping/schemas.ts#purchaseDay; code:apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts#simple; code:apps/mcp-server/tests/shopping-purchase-date.contract.test.ts; einkauf-kaufdatum v1 §4 -->

**Betrieb.** Der Server startet als Deployment-Kandidat mit geprüfter Prozesskonfiguration und schreibt beim Fehlstart einen Diagnose-Datensatz. <!-- q: code:apps/mcp-server/src/bootstrap.ts#startMcpDeploymentCandidate; code:apps/mcp-server/src/bootstrap.ts#readMcpProcessConfig; code:apps/mcp-server/src/startup-diagnostics.ts#mcpStartupFailureRecord; comvenio-ai-connector-05 -->

<!-- techdoc:erzeugt zustaende -->
_Keine Einträge._
<!-- /techdoc:erzeugt -->


## Datenmodell

<!-- techdoc:erzeugt datenmodell -->
_Keine Einträge._
<!-- /techdoc:erzeugt -->

<!-- techdoc:erzeugt uml-klassen -->
_Keine Einträge._
<!-- /techdoc:erzeugt -->


## Schnittstellen

<!-- techdoc:erzeugt schnittstellen -->
**Routen**

_Keine Einträge._

**CLI**

_Keine Einträge._

**Hooks**

_Keine Einträge._

**Ereignisse**

_Keine Einträge._
<!-- /techdoc:erzeugt -->


## Abhängigkeiten

Der MCP-Server ruft die öffentlichen APIs der Comvenio-Dienste über den gemeinsamen Comvenio-Client, den role-service für wirksame Rechte, den Comvenio-OAuth-Autorisierungsserver, Redis für Bestätigungen, Jobs und Dateizustände, einen S3-kompatiblen Speicher für die Quarantäne und einen ClamAV-Dienst für die Schadcodeprüfung. Aufgerufen wird er von ChatGPT und Claude als Remote-MCP sowie vom lokalen comvenio-CLI über die native Route. <!-- q: code:apps/mcp-server/src/domain-runtime.ts#registerFullDomainRuntime; code:apps/mcp-server/src/files/s3-quarantine.ts#createBunS3Backend; code:apps/mcp-server/src/files/clamd-scanner.ts#parseClamdResponse; code:apps/mcp-server/src/domain-state-store.ts#sealJson; comvenio-ai-connector-01; comvenio-ai-connector-05; comvenio-ai-connector-15 -->

<!-- techdoc:erzeugt abhaengigkeiten -->
Nutzt: cli, pakete-und-integrationen

Genutzt von: cli, pakete-und-integrationen
<!-- /techdoc:erzeugt -->


## Regeln

- Jeder private oder schreibende Werkzeugaufruf trägt `club_id` ausdrücklich; der Dienst prüft Mandant, Rolle, Fachobjekt und Recht bei jedem Aufruf erneut. <!-- q: code:apps/mcp-server/src/runtime-tools.ts#createRuntimeAccessPolicy; comvenio-ai-connector §1; comvenio-ai-connector §4 -->
- Scopes erteilen nie mehr Rechte als der Backend-RBAC; Schreibrechte brauchen einen schreibenden Scope. <!-- q: code:apps/mcp-server/src/oauth-tool-challenge.ts#insufficientScopeToolResult; comvenio-ai-connector §5 -->
- Bestätigungstokens sind kurzlebig und an Nutzer, Verein, Payload-Hash und Aktion gebunden; eine Bestätigung wird genau einmal verbraucht. <!-- q: code:apps/mcp-server/src/domain-state-store.ts#confirmationMatchHash; comvenio-ai-connector §6; comvenio-ai-connector-14 -->
- Die Vorschau zählt die Wirkung je Operation, nicht aus der ganzen Operationsliste der Aktion. <!-- q: code:apps/mcp-server/src/domain-runtime.ts#impactFor; commit:cd7a02b -->
- Plattformwerkzeuge für Uploads und Jobs erscheinen nur bei vollständiger Konfiguration; fehlende Werte werden benannt, fehlerhafte nicht ausgegeben. <!-- q: code:apps/mcp-server/src/job-file-tools.ts#registerJobFileTools; code:apps/mcp-server/src/bootstrap.ts#readMcpProcessConfig; comvenio-ai-connector-15 -->
- Ein Beleg wird nur an eine Buchung des eigenen Vereins gehängt, nie an eine Stornobuchung und nie über einen vorhandenen Beleg; ein Beleg für eine Position landet nur im Plan einer Position des eigenen Vereins und im Kontext einer Abteilung nur einer Position dieser Abteilung; der Upload mit dem Zweck Beleg verlangt das Finanzrecht, nicht das allgemeine Dateirecht. <!-- q: code:apps/mcp-server/src/tools/finance/receipt-upload.ts#readReceiptTarget; code:apps/mcp-server/src/tools/finance/receipt-upload.ts#readReceiptPositionTarget; code:apps/mcp-server/src/jobs/authorization.ts#requireFilePermission; code:apps/mcp-server/tests/finance-receipt-upload.contract.test.ts -->
- Das Steuerprofil wird nur vereinsweit gelesen und geschrieben, nie im Kontext einer Abteilung; Steuernummer und USt-IdNr. gehen nur maskiert hinaus; das Nachrechnen der Umsatzsteuer eines Jahres verlangt eine Vorschau mit dem geltenden Profil und eine Bestätigung, die an dieses Profil gebunden ist. <!-- q: code:apps/mcp-server/src/tools/finance/tool-set.ts#FinanceToolSet; code:apps/mcp-server/src/tools/finance/preview.ts#readTaxProfile; code:apps/mcp-server/src/tools/finance/hub.ts#maskTaxId; steuerprofil v1 §7 -->
- Der Probelauf des Zahlungstags liest nur und nur vereinsweit; er verlangt „Finanzen verwalten“, auch ohne Schreibvorgang. <!-- q: code:apps/mcp-server/src/tools/finance/hub.ts#policy; code:apps/mcp-server/tests/finance-payment-date-probe.contract.test.ts; steuerprofil v2.5 §H.2 -->
- Dateien über der harten Größengrenze werden weder gehasht noch geparst; erlaubt sind nur erkannte Typen, deren Bytes zur Angabe passen, und SVG oder HTML nur ohne aktive Inhalte. <!-- q: code:apps/mcp-server/src/files/object-inspection.ts#inspectStoredObject; code:apps/mcp-server/src/files/validation.ts#validateStoredObject -->
- Eine offene Ausgabe (etwa `z.json`), die die Antwort des Dienstes ungeprüft weitergibt, kommt nicht neu hinzu: Der heutige Bestand steht als eingefrorene Liste mit Zählerstand im Repository, ein neuer offener Knoten macht den Mustertest rot, und ein Eintrag, der nicht mehr offen ist, muss aus der Liste. Die Liste wird nur kürzer. <!-- q: code:apps/mcp-server/tests/open-output-ratchet.pattern.test.ts#ratchet; code:apps/mcp-server/tests/support/output-schema.ts#isOpen; bug:da6abb50 -->
- Der Connector erzeugt nur minimale technische Telemetrie ohne Inhalts- und Personendaten; Detailfelder zu Personen brauchen `view_members_details`, Vorschauen maskieren. <!-- q: comvenio-ai-connector §1 -->

## Fehlerbilder

- **Serien-Materialisierung zeigte in der Vorschau Löschungen statt Anlagen** → die Wirkung wurde aus der Aktion samt Liste aller Operationen gelesen, 177 von 801 Operationen waren falsch eingeordnet → Wirkung je Operation. <!-- q: commit:cd7a02b; bug:b956d7dd -->
- **Homepage-Umwandlung verlor Abschnitte und Widgets** → die Reiter-Route des club-service ist flach, die Umwandlung erwartete verschachtelte Reiter und gab leere Abschnitte zurück → Abschnitte und Widgets je Reiter lesen, fremde Vereinsabschnitte brechen ab. <!-- q: commit:58791ad; bug:ddc0a35a -->
- **Jede Terminserie scheiterte mit 422** → die Aktion schickte `name` statt `title` und keine Vorlage → Felder nach dem Vertrag des event-service, `materialize_next` sendet den nächsten Start. <!-- q: commit:089b8bf -->
- **Konflikte kamen ohne Grund beim Nutzer an** → die öffentliche Fehlerantwort verwarf den Grund des Dienstes → Konflikt und Validierungsfehler tragen den Grund (etwa die aktuelle Version). <!-- q: commit:89a3fe9 -->
- **Freier Text hinter einem geprüften Grund erreichte den Kunden** → die Fehlergrenze prüfte nur das erste Wort des Grunds und gab danach den ganzen Text weiter → nur der zugelassene Aufbau je Code geht durch, alles andere wird auf den Code gekürzt. <!-- q: commit:83717cb; code:apps/mcp-server/src/public-tool-error.ts#publicDetail; bug:8916dcef -->
- **Werkzeuge außerhalb der Fehlergrenze zeigten den ganzen Grund des Dienstes** → Aufgaben- und öffentliche Werkzeuge warfen den Fehler weiter, das SDK veröffentlichte seine Meldung samt freiem Dienst-Text → die Registrierung selbst führt jeden geworfenen Fehler über die Fehlergrenze. <!-- q: commit:a81c674; code:apps/mcp-server/src/tool-error-boundary.ts#guardToolErrors; bug:b1c53c74 -->
- **Fehlerantworten scheiterten im SDK-Client an der Schemaprüfung** → der Client (1.29) prüft `structuredContent` auch bei `isError` gegen das `outputSchema`; Werkzeuge mit Schema endeten nach geladener Werkzeugliste in „Structured content does not match“ → das veröffentlichte Schema ist Erfolgsform oder öffentliche Fehlerform. <!-- q: code:apps/mcp-server/src/public-error-output.ts#withPublicErrorOutput; code:apps/mcp-server/src/tool-security-schemes.ts#installToolSecuritySchemeProjection; bug:4fd71f53 -->
- **Laufberichte zeigten den Grund des Dienstes** → Automatisierungsläufe gaben `reason` und `result_text`, Kalender-Synchronisationen `error` und `last_error`, Wochenvorschau-Läufe `error` und externe Team-Synchronisationen ihre Ausnahmetexte ungeprüft weiter, auch bei fehlgeschlagenen Läufen → nur ein erfolgreicher Lauf behält Text, alles andere wird ein bekannter oder fester Code. <!-- q: code:apps/mcp-server/src/run-reports.ts#publicAutomationRun; bug:7b331d46 -->
- **Gleichzeitige Schrift-Uploads konnten sich überschreiben** → Lesen, Liste ersetzen und Nachlesen liefen getrennt → Registrierung in einem gesperrten Aufruf des club-service, ein unbestätigter Aufruf zählt nicht als Erfolg. <!-- q: commit:ab2d4a3 -->

## Code-Anker

<!-- techdoc:erzeugt code-anker -->
| Symbol | Datei |
|---|---|
| createMcpDeploymentCandidate | apps/mcp-server/src/bootstrap.ts |
| csv | apps/mcp-server/src/bootstrap.ts |
| edgeSharedSecret | apps/mcp-server/src/bootstrap.ts |
| environment | apps/mcp-server/src/bootstrap.ts |
| httpsUrl | apps/mcp-server/src/bootstrap.ts |
| jobsFilesConfig | apps/mcp-server/src/bootstrap.ts |
| openAiChallengeToken | apps/mcp-server/src/bootstrap.ts |
| parsePins | apps/mcp-server/src/bootstrap.ts |
| plainValue | apps/mcp-server/src/bootstrap.ts |
| port | apps/mcp-server/src/bootstrap.ts |
| readMcpProcessConfig | apps/mcp-server/src/bootstrap.ts |
| releaseScope | apps/mcp-server/src/bootstrap.ts |
| runtimeReadiness | apps/mcp-server/src/bootstrap.ts |
| runtimeServerFactory | apps/mcp-server/src/bootstrap.ts |
| sharedStateEncryptionKey | apps/mcp-server/src/bootstrap.ts |
| sharedStateRedisUrl | apps/mcp-server/src/bootstrap.ts |
| startMcpDeploymentCandidate | apps/mcp-server/src/bootstrap.ts |
| auditOperationMapping | apps/mcp-server/src/capability-operation-mapping.ts |
| identity | apps/mcp-server/src/capability-operation-mapping.ts |
| sameStrings | apps/mcp-server/src/capability-operation-mapping.ts |
| actionCopy | apps/mcp-server/src/domain-runtime.ts |
| actionOutputSchema | apps/mcp-server/src/domain-runtime.ts |
| actionToolName | apps/mcp-server/src/domain-runtime.ts |
| annotations | apps/mcp-server/src/domain-runtime.ts |
| asToolSet | apps/mcp-server/src/domain-runtime.ts |
| bilderHerausloesen | apps/mcp-server/src/domain-runtime.ts |
| bindOAuthClub | apps/mcp-server/src/domain-runtime.ts |
| callSchema | apps/mcp-server/src/domain-runtime.ts |
| canonical | apps/mcp-server/src/domain-runtime.ts |
| canonicalContractValue | apps/mcp-server/src/domain-runtime.ts |
| confirmationPreview | apps/mcp-server/src/domain-runtime.ts |
| confirmationWidgetResult | apps/mcp-server/src/domain-runtime.ts |
| contractHash | apps/mcp-server/src/domain-runtime.ts |
| definitionMap | apps/mcp-server/src/domain-runtime.ts |
| definitionOperations | apps/mcp-server/src/domain-runtime.ts |
| digest | apps/mcp-server/src/domain-runtime.ts |
| domainToolName | apps/mcp-server/src/domain-runtime.ts |
| executionError | apps/mcp-server/src/domain-runtime.ts |
| externalDomainInputSchema | apps/mcp-server/src/domain-runtime.ts |
| fullDomainCatalogSummary | apps/mcp-server/src/domain-runtime.ts |
| fullDomainOperationContracts | apps/mcp-server/src/domain-runtime.ts |
| fullDomainProtectedToolDescriptors | apps/mcp-server/src/domain-runtime.ts |
| fullDomainReviewToolSummaries | apps/mcp-server/src/domain-runtime.ts |
| highestRisk | apps/mcp-server/src/domain-runtime.ts |
| impactFor | apps/mcp-server/src/domain-runtime.ts |
| outputUnion | apps/mcp-server/src/domain-runtime.ts |
| registerFullDomainRuntime | apps/mcp-server/src/domain-runtime.ts |
| requiredScopes | apps/mcp-server/src/domain-runtime.ts |
| schemaMap | apps/mcp-server/src/domain-runtime.ts |
| selectedOperation | apps/mcp-server/src/domain-runtime.ts |
| toMcpResult | apps/mcp-server/src/domain-runtime.ts |
| withoutConfirmation | apps/mcp-server/src/domain-runtime.ts |
| confirmationMatchHash | apps/mcp-server/src/domain-state-store.ts |
| encryptionKey | apps/mcp-server/src/domain-state-store.ts |
| openJson | apps/mcp-server/src/domain-state-store.ts |
| parseRecord | apps/mcp-server/src/domain-state-store.ts |
| redisDomainStateStore | apps/mcp-server/src/domain-state-store.ts |
| redisKey | apps/mcp-server/src/domain-state-store.ts |
| safeClone | apps/mcp-server/src/domain-state-store.ts |
| sealJson | apps/mcp-server/src/domain-state-store.ts |
| ttlMilliseconds | apps/mcp-server/src/domain-state-store.ts |
| ttlSeconds | apps/mcp-server/src/domain-state-store.ts |
| lengthPrefix | apps/mcp-server/src/files/clamd-scanner.ts |
| parseClamdResponse | apps/mcp-server/src/files/clamd-scanner.ts |
| writeAll | apps/mcp-server/src/files/clamd-scanner.ts |
| holds | apps/mcp-server/src/files/memory-store.ts |
| ascii | apps/mcp-server/src/files/object-inspection.ts |
| classifyCompoundFile | apps/mcp-server/src/files/object-inspection.ts |
| classifyText | apps/mcp-server/src/files/object-inspection.ts |
| classifyZipContainer | apps/mcp-server/src/files/object-inspection.ts |
| dataView | apps/mcp-server/src/files/object-inspection.ts |
| decodeCharacterReferences | apps/mcp-server/src/files/object-inspection.ts |
| detectBinarySignature | apps/mcp-server/src/files/object-inspection.ts |
| ebmlDocType | apps/mcp-server/src/files/object-inspection.ts |
| extensionMatches | apps/mcp-server/src/files/object-inspection.ts |
| headCachedReader | apps/mcp-server/src/files/object-inspection.ts |
| includesSequence | apps/mcp-server/src/files/object-inspection.ts |
| inspectStoredObject | apps/mcp-server/src/files/object-inspection.ts |
| isActiveContentFree | apps/mcp-server/src/files/object-inspection.ts |
| isSfntFont | apps/mcp-server/src/files/object-inspection.ts |
| isWoff2Header | apps/mcp-server/src/files/object-inspection.ts |
| looksLikeHtml | apps/mcp-server/src/files/object-inspection.ts |
| looksLikeSvg | apps/mcp-server/src/files/object-inspection.ts |
| matches | apps/mcp-server/src/files/object-inspection.ts |
| mpegAudioFrame | apps/mcp-server/src/files/object-inspection.ts |
| skipXmlPreamble | apps/mcp-server/src/files/object-inspection.ts |
| streamObject | apps/mcp-server/src/files/object-inspection.ts |
| parseRecord | apps/mcp-server/src/files/redis-store.ts |
| secondsUntil | apps/mcp-server/src/files/redis-store.ts |
| assertConfig | apps/mcp-server/src/files/s3-quarantine.ts |
| assertHttps | apps/mcp-server/src/files/s3-quarantine.ts |
| createBunS3Backend | apps/mcp-server/src/files/s3-quarantine.ts |
| localFile | apps/mcp-server/src/files/s3-quarantine.ts |
| localRead | apps/mcp-server/src/files/s3-quarantine.ts |
| localStream | apps/mcp-server/src/files/s3-quarantine.ts |
| removeLocalCopy | apps/mcp-server/src/files/s3-quarantine.ts |
| after | apps/mcp-server/src/files/service.ts |
| assertActiveMetadata | apps/mcp-server/src/files/service.ts |
| bound | apps/mcp-server/src/files/service.ts |
| guardOf | apps/mcp-server/src/files/service.ts |
| safeObjectKey | apps/mcp-server/src/files/service.ts |
| amzDate | apps/mcp-server/src/files/sigv4-presign.ts |
| canonicalHeaderValue | apps/mcp-server/src/files/sigv4-presign.ts |
| encodeS3Path | apps/mcp-server/src/files/sigv4-presign.ts |
| hmac | apps/mcp-server/src/files/sigv4-presign.ts |
| presignSigV4 | apps/mcp-server/src/files/sigv4-presign.ts |
| sha256Hex | apps/mcp-server/src/files/sigv4-presign.ts |
| uriEncode | apps/mcp-server/src/files/sigv4-presign.ts |
| validateStoredObject | apps/mcp-server/src/files/validation.ts |
| zipRejection | apps/mcp-server/src/files/validation.ts |
| analyzePath | apps/mcp-server/src/files/zip-inspection.ts |
| dataView | apps/mcp-server/src/files/zip-inspection.ts |
| decodeName | apps/mcp-server/src/files/zip-inspection.ts |
| emptyInspection | apps/mcp-server/src/files/zip-inspection.ts |
| inspectZipDirectory | apps/mcp-server/src/files/zip-inspection.ts |
| limitBreached | apps/mcp-server/src/files/zip-inspection.ts |
| readExact | apps/mcp-server/src/files/zip-inspection.ts |
| readStoredEntry | apps/mcp-server/src/files/zip-inspection.ts |
| readZipDirectory | apps/mcp-server/src/files/zip-inspection.ts |
| safeUint64 | apps/mcp-server/src/files/zip-inspection.ts |
| answerHelp | apps/mcp-server/src/help-tool.ts |
| found | apps/mcp-server/src/help-tool.ts |
| helpResourceUri | apps/mcp-server/src/help-tool.ts |
| listing | apps/mcp-server/src/help-tool.ts |
| notFound | apps/mcp-server/src/help-tool.ts |
| registerHelpTool | apps/mcp-server/src/help-tool.ts |
| extractBearerToken | apps/mcp-server/src/http/auth.ts |
| splitMachineIntrospection | apps/mcp-server/src/http/auth.ts |
| assertStatelessContext | apps/mcp-server/src/http/context.ts |
| mcpClientKind | apps/mcp-server/src/http/context.ts |
| messages | apps/mcp-server/src/http/context.ts |
| object | apps/mcp-server/src/http/context.ts |
| protocolVersion | apps/mcp-server/src/http/context.ts |
| requestRisk | apps/mcp-server/src/http/context.ts |
| requestedTenant | apps/mcp-server/src/http/context.ts |
| singleRequestedValue | apps/mcp-server/src/http/context.ts |
| deployment | apps/mcp-server/src/http/deployment.ts |
| railwayDeploymentConfig | apps/mcp-server/src/http/deployment.ts |
| validateRailwayDeploymentConfig | apps/mcp-server/src/http/deployment.ts |
| jsonRpcErrorBody | apps/mcp-server/src/http/errors.ts |
| runtimeError | apps/mcp-server/src/http/errors.ts |
| toHttpError | apps/mcp-server/src/http/errors.ts |
| edgeSecretMatches | apps/mcp-server/src/http/server.ts |
| methodForTelemetry | apps/mcp-server/src/http/server.ts |
| normalizeOptionalToolArguments | apps/mcp-server/src/http/server.ts |
| validEdgeSecret | apps/mcp-server/src/http/server.ts |
| validateRuntimeOptions | apps/mcp-server/src/http/server.ts |
| createSafeTelemetryRecord | apps/mcp-server/src/http/telemetry.ts |
| capabilityKey | apps/mcp-server/src/http/upstreams.ts |
| createHttpReadinessCheck | apps/mcp-server/src/http/upstreams.ts |
| endpoint | apps/mcp-server/src/http/upstreams.ts |
| internalHeaders | apps/mcp-server/src/http/upstreams.ts |
| jsonResponse | apps/mcp-server/src/http/upstreams.ts |
| normalizeBaseUrl | apps/mcp-server/src/http/upstreams.ts |
| timedFetch | apps/mcp-server/src/http/upstreams.ts |
| startJobFilePlatform | apps/mcp-server/src/job-file-runtime.ts |
| registerJobFileTools | apps/mcp-server/src/job-file-tools.ts |
| result | apps/mcp-server/src/job-file-tools.ts |
| currentSnapshot | apps/mcp-server/src/jobs/authorization.ts |
| currentSnapshotVersion | apps/mcp-server/src/jobs/authorization.ts |
| denied | apps/mcp-server/src/jobs/authorization.ts |
| executorScopesByToolName | apps/mcp-server/src/jobs/authorization.ts |
| requireFilePermission | apps/mcp-server/src/jobs/authorization.ts |
| requireScopes | apps/mcp-server/src/jobs/authorization.ts |
| clone | apps/mcp-server/src/jobs/bullmq.ts |
| projectBullJob | apps/mcp-server/src/jobs/bullmq.ts |
| stateFromBull | apps/mcp-server/src/jobs/bullmq.ts |
| currentFonts | apps/mcp-server/src/jobs/club-font-upload-executor.ts |
| failure | apps/mcp-server/src/jobs/club-font-upload-executor.ts |
| record | apps/mcp-server/src/jobs/club-font-upload-executor.ts |
| timed | apps/mcp-server/src/jobs/club-font-upload-executor.ts |
| failure | apps/mcp-server/src/jobs/data-upload-executor.ts |
| stringHeaders | apps/mcp-server/src/jobs/data-upload-executor.ts |
| timed | apps/mcp-server/src/jobs/data-upload-executor.ts |
| requiresAsyncJob | apps/mcp-server/src/jobs/execution-policy.ts |
| key | apps/mcp-server/src/jobs/executors.ts |
| bundledRateLimitConfig | apps/mcp-server/src/jobs/fair-use.ts |
| fairUseConfigReadiness | apps/mcp-server/src/jobs/fair-use.ts |
| heavySlotKey | apps/mcp-server/src/jobs/fair-use.ts |
| opaqueKey | apps/mcp-server/src/jobs/fair-use.ts |
| parseRateLimitConfig | apps/mcp-server/src/jobs/fair-use.ts |
| policyKey | apps/mcp-server/src/jobs/fair-use.ts |
| envelopeFrom | apps/mcp-server/src/jobs/input-store.ts |
| ttl | apps/mcp-server/src/jobs/input-store.ts |
| jobBindingMessage | apps/mcp-server/src/jobs/job-actor.ts |
| normalizeBaseUrl | apps/mcp-server/src/jobs/job-actor.ts |
| signJobBinding | apps/mcp-server/src/jobs/job-actor.ts |
| nextJobPollDelayMs | apps/mcp-server/src/jobs/polling.ts |
| sameBinding | apps/mcp-server/src/jobs/processor.ts |
| validateRedisUrl | apps/mcp-server/src/jobs/redis.ts |
| bound | apps/mcp-server/src/jobs/service.ts |
| deterministicJobId | apps/mcp-server/src/jobs/service.ts |
| terminal | apps/mcp-server/src/jobs/service.ts |
| canonical | apps/mcp-server/src/jobs/starter.ts |
| configInvalid | apps/mcp-server/src/jobs/starter.ts |
| operationReference | apps/mcp-server/src/jobs/starter.ts |
| createComvenioJobWorker | apps/mcp-server/src/jobs/worker.ts |
| writeLifecycleRecord | apps/mcp-server/src/main.ts |
| insufficientScopeToolResult | apps/mcp-server/src/oauth-tool-challenge.ts |
| normalizedScopes | apps/mcp-server/src/oauth-tool-challenge.ts |
| withPublicErrorOutput | apps/mcp-server/src/public-error-output.ts |
| withoutDialect | apps/mcp-server/src/public-error-output.ts |
| publicDetail | apps/mcp-server/src/public-tool-error.ts |
| publicToolError | apps/mcp-server/src/public-tool-error.ts |
| reviewedExtras | apps/mcp-server/src/public-tool-error.ts |
| reviewedTabs | apps/mcp-server/src/public-tool-error.ts |
| createAuthChallenge | apps/mcp-server/src/public/auth-challenge.ts |
| permissionPolicyIsPublic | apps/mcp-server/src/public/policy.ts |
| array | apps/mcp-server/src/public/redaction.ts |
| eventRecord | apps/mcp-server/src/public/redaction.ts |
| homeRecord | apps/mcp-server/src/public/redaction.ts |
| menuItem | apps/mcp-server/src/public/redaction.ts |
| menuRecord | apps/mcp-server/src/public/redaction.ts |
| newsRecord | apps/mcp-server/src/public/redaction.ts |
| nullableString | apps/mcp-server/src/public/redaction.ts |
| number | apps/mcp-server/src/public/redaction.ts |
| object | apps/mcp-server/src/public/redaction.ts |
| string | apps/mcp-server/src/public/redaction.ts |
| uuid | apps/mcp-server/src/public/redaction.ts |
| object | apps/mcp-server/src/public/resolver.ts |
| calledToolNames | apps/mcp-server/src/public/subset.ts |
| rpcMessages | apps/mcp-server/src/public/subset.ts |
| assign | apps/mcp-server/src/run-reports.ts |
| assignShaped | apps/mcp-server/src/run-reports.ts |
| count | apps/mcp-server/src/run-reports.ts |
| errorCodes | apps/mcp-server/src/run-reports.ts |
| isRecord | apps/mcp-server/src/run-reports.ts |
| known | apps/mcp-server/src/run-reports.ts |
| publicActivationPreview | apps/mcp-server/src/run-reports.ts |
| publicAgentApprovalRef | apps/mcp-server/src/run-reports.ts |
| publicAgentRunRef | apps/mcp-server/src/run-reports.ts |
| publicApprovalUrl | apps/mcp-server/src/run-reports.ts |
| publicAutomation | apps/mcp-server/src/run-reports.ts |
| publicAutomationRun | apps/mcp-server/src/run-reports.ts |
| publicCalendarSubscription | apps/mcp-server/src/run-reports.ts |
| publicClarification | apps/mcp-server/src/run-reports.ts |
| publicExternalSyncConfig | apps/mcp-server/src/run-reports.ts |
| publicExternalSyncResult | apps/mcp-server/src/run-reports.ts |
| publicRunId | apps/mcp-server/src/run-reports.ts |
| publicSyncRun | apps/mcp-server/src/run-reports.ts |
| publicTriggerEvent | apps/mcp-server/src/run-reports.ts |
| publicWeeklyPreviewEntry | apps/mcp-server/src/run-reports.ts |
| publicWeeklyPreviewRun | apps/mcp-server/src/run-reports.ts |
| publicWeeklyPreviewSnapshot | apps/mcp-server/src/run-reports.ts |
| shaped | apps/mcp-server/src/run-reports.ts |
| syncSummary | apps/mcp-server/src/run-reports.ts |
| agentFunctionScope | apps/mcp-server/src/runtime-tools.ts |
| agentFunctionToolName | apps/mcp-server/src/runtime-tools.ts |
| anonymousContext | apps/mcp-server/src/runtime-tools.ts |
| clubAgentBridgeReleased | apps/mcp-server/src/runtime-tools.ts |
| clubAgentRefs | apps/mcp-server/src/runtime-tools.ts |
| createRuntimeAccessPolicy | apps/mcp-server/src/runtime-tools.ts |
| createRuntimeServer | apps/mcp-server/src/runtime-tools.ts |
| createRuntimeToolCatalog | apps/mcp-server/src/runtime-tools.ts |
| executePublic | apps/mcp-server/src/runtime-tools.ts |
| filterMyTasks | apps/mcp-server/src/runtime-tools.ts |
| includesClubAgent | apps/mcp-server/src/runtime-tools.ts |
| noAuthSecuritySchemes | apps/mcp-server/src/runtime-tools.ts |
| oauthSecuritySchemes | apps/mcp-server/src/runtime-tools.ts |
| pathFor | apps/mcp-server/src/runtime-tools.ts |
| projectMyTask | apps/mcp-server/src/runtime-tools.ts |
| projectPublicWidgetModel | apps/mcp-server/src/runtime-tools.ts |
| projectTaskReminder | apps/mcp-server/src/runtime-tools.ts |
| protectedToolError | apps/mcp-server/src/runtime-tools.ts |
| publicCandidates | apps/mcp-server/src/runtime-tools.ts |
| publishedRuntimeCatalog | apps/mcp-server/src/runtime-tools.ts |
| publishedRuntimeToolNames | apps/mcp-server/src/runtime-tools.ts |
| publishedWidgetResourceUris | apps/mcp-server/src/runtime-tools.ts |
| queryFor | apps/mcp-server/src/runtime-tools.ts |
| record | apps/mcp-server/src/runtime-tools.ts |
| registerAgentFunctionTools | apps/mcp-server/src/runtime-tools.ts |
| safeText | apps/mcp-server/src/runtime-tools.ts |
| taskTimestamp | apps/mcp-server/src/runtime-tools.ts |
| toMcpResult | apps/mcp-server/src/runtime-tools.ts |
| widgetMetadata | apps/mcp-server/src/runtime-tools.ts |
| withSecurityMetadata | apps/mcp-server/src/runtime-tools.ts |
| configurationField | apps/mcp-server/src/startup-diagnostics.ts |
| errorCode | apps/mcp-server/src/startup-diagnostics.ts |
| errorMessage | apps/mcp-server/src/startup-diagnostics.ts |
| mcpStartupFailureRecord | apps/mcp-server/src/startup-diagnostics.ts |
| serializeMcpStartupFailure | apps/mcp-server/src/startup-diagnostics.ts |
| guardSdkFallback | apps/mcp-server/src/tool-error-boundary.ts |
| guardToolErrors | apps/mcp-server/src/tool-error-boundary.ts |
| installToolSecuritySchemeProjection | apps/mcp-server/src/tool-security-schemes.ts |
| isToolListResult | apps/mcp-server/src/tool-security-schemes.ts |
| availabilityRequestsForMutation | apps/mcp-server/src/tools/booking-object-task/availability.ts |
| canonical | apps/mcp-server/src/tools/booking-object-task/availability.ts |
| durationReason | apps/mcp-server/src/tools/booking-object-task/availability.ts |
| items | apps/mcp-server/src/tools/booking-object-task/availability.ts |
| mergeBusySlots | apps/mcp-server/src/tools/booking-object-task/availability.ts |
| record | apps/mcp-server/src/tools/booking-object-task/availability.ts |
| requiredString | apps/mcp-server/src/tools/booking-object-task/availability.ts |
| canonical | apps/mcp-server/src/tools/booking-object-task/booking-conflict.ts |
| createBookingConflictPreviewStore | apps/mcp-server/src/tools/booking-object-task/booking-conflict.ts |
| inputDigest | apps/mcp-server/src/tools/booking-object-task/booking-conflict.ts |
| action | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| bookingRead | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| bookingWrite | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| canonicalTaskRead | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| objectRead | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| objectWrite | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| op | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| policy | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| read | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| route | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| taskRead | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| taskWrite | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| validateK10Definitions | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| write | apps/mcp-server/src/tools/booking-object-task/definitions.ts |
| add | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| assertClub | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| by | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| executeK10Operation | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| filterReservations | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| fixed | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| hasK10OperationHandler | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| key | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| nested | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| object | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| patchReservation | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| query | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| record | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| simple | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| string | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| taskListPage | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| withParticipantClub | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| without | apps/mcp-server/src/tools/booking-object-task/handlers.ts |
| buildK10Preview | apps/mcp-server/src/tools/booking-object-task/preview.ts |
| currentSubject | apps/mcp-server/src/tools/booking-object-task/preview.ts |
| label | apps/mcp-server/src/tools/booking-object-task/preview.ts |
| record | apps/mcp-server/src/tools/booking-object-task/preview.ts |
| minimizeGuestStatistics | apps/mcp-server/src/tools/booking-object-task/privacy.ts |
| minimizeReservation | apps/mcp-server/src/tools/booking-object-task/privacy.ts |
| minimizeReservationParticipants | apps/mcp-server/src/tools/booking-object-task/privacy.ts |
| minimizeReservations | apps/mcp-server/src/tools/booking-object-task/privacy.ts |
| minimizeTaskRelations | apps/mcp-server/src/tools/booking-object-task/privacy.ts |
| record | apps/mcp-server/src/tools/booking-object-task/privacy.ts |
| redactBookingObjectTaskValue | apps/mcp-server/src/tools/booking-object-task/privacy.ts |
| removeDirectContactData | apps/mcp-server/src/tools/booking-object-task/privacy.ts |
| contract | apps/mcp-server/src/tools/booking-object-task/schemas.ts |
| union | apps/mcp-server/src/tools/booking-object-task/schemas.ts |
| assertJson | apps/mcp-server/src/tools/booking-object-task/tool-sets.ts |
| confirmationFrom | apps/mcp-server/src/tools/booking-object-task/tool-sets.ts |
| connectorError | apps/mcp-server/src/tools/booking-object-task/tool-sets.ts |
| createK10ToolSets | apps/mcp-server/src/tools/booking-object-task/tool-sets.ts |
| decisionError | apps/mcp-server/src/tools/booking-object-task/tool-sets.ts |
| operationFor | apps/mcp-server/src/tools/booking-object-task/tool-sets.ts |
| targetClubIds | apps/mcp-server/src/tools/booking-object-task/tool-sets.ts |
| targetDepartmentIds | apps/mcp-server/src/tools/booking-object-task/tool-sets.ts |
| validateRuntimeCoverage | apps/mcp-server/src/tools/booking-object-task/tool-sets.ts |
| visibilityDecision | apps/mcp-server/src/tools/booking-object-task/tool-sets.ts |
| altformatBefund | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| angezeigteBefunde | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| auszug | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| befund | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| befundeDesReiters | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| breitenAusText | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| breitenFormOk | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| dekodiere | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| dokument | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| htmlVon | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| istNeuesFormat | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| katalogKlassen | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| parse | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| pruefeGeruest | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| pruefeReiter | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| slotsVon | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| vorfahren | apps/mcp-server/src/tools/content-homepage-news-data/convert-geruest.ts |
| auszug | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| bereichKuerzel | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| bildquelleZulaessig | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| convertLiveTabs | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| eigenerText | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| headingText | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| inLink | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| inTabelle | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| istAusgenommen | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| jsonArray | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| jsonObject | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| jsonString | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| katalogVorschlag | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| liveTabsAlsBulk | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| naechsterFreierName | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| passenderStil | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| slug | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| stilKatalog | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| verschachtelteLiveTabs | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| wandleGeruestUm | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| wandleUm | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| zahl | apps/mcp-server/src/tools/content-homepage-news-data/convert.ts |
| action | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| communityOperation | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| fileRead | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| fileWrite | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| job | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| k12FilePermissionPolicy | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| newsWrite | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| operation | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| policy | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| read | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| rightWrite | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| route | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| validateK12Definitions | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| write | apps/mcp-server/src/tools/content-homepage-news-data/definitions.ts |
| add | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| assertClub | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| assertCommunityInClub | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| assertOwnClubPage | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| clubIds | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| clubPage | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| communityPath | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| executeK12Operation | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| fullNewsBody | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| hasK12OperationHandler | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| key | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| newsBody | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| object | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| objects | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| ownClubPages | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| query | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| record | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| request | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| simple | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| string | apps/mcp-server/src/tools/content-homepage-news-data/handlers.ts |
| canonical | apps/mcp-server/src/tools/content-homepage-news-data/policies.ts |
| digest | apps/mcp-server/src/tools/content-homepage-news-data/policies.ts |
| buildK12Preview | apps/mcp-server/src/tools/content-homepage-news-data/preview.ts |
| identifier | apps/mcp-server/src/tools/content-homepage-news-data/preview.ts |
| record | apps/mcp-server/src/tools/content-homepage-news-data/preview.ts |
| boundedContentList | apps/mcp-server/src/tools/content-homepage-news-data/privacy.ts |
| minimizeFile | apps/mcp-server/src/tools/content-homepage-news-data/privacy.ts |
| minimizeNews | apps/mcp-server/src/tools/content-homepage-news-data/privacy.ts |
| minimizePaper | apps/mcp-server/src/tools/content-homepage-news-data/privacy.ts |
| record | apps/mcp-server/src/tools/content-homepage-news-data/privacy.ts |
| redactContentValue | apps/mcp-server/src/tools/content-homepage-news-data/privacy.ts |
| listK12Schemas | apps/mcp-server/src/tools/content-homepage-news-data/schema-registry.ts |
| showK12Schema | apps/mcp-server/src/tools/content-homepage-news-data/schema-registry.ts |
| checkFields | apps/mcp-server/src/tools/content-homepage-news-data/schemas.ts |
| checkSlots | apps/mcp-server/src/tools/content-homepage-news-data/schemas.ts |
| checkWidgetWith | apps/mcp-server/src/tools/content-homepage-news-data/schemas.ts |
| contract | apps/mcp-server/src/tools/content-homepage-news-data/schemas.ts |
| safeRichHtml | apps/mcp-server/src/tools/content-homepage-news-data/schemas.ts |
| assertJson | apps/mcp-server/src/tools/content-homepage-news-data/tool-sets.ts |
| confirmationFrom | apps/mcp-server/src/tools/content-homepage-news-data/tool-sets.ts |
| connectorError | apps/mcp-server/src/tools/content-homepage-news-data/tool-sets.ts |
| createK12ToolSets | apps/mcp-server/src/tools/content-homepage-news-data/tool-sets.ts |
| decisionError | apps/mcp-server/src/tools/content-homepage-news-data/tool-sets.ts |
| operationFor | apps/mcp-server/src/tools/content-homepage-news-data/tool-sets.ts |
| validateRuntimeCoverage | apps/mcp-server/src/tools/content-homepage-news-data/tool-sets.ts |
| valuesForKey | apps/mcp-server/src/tools/content-homepage-news-data/tool-sets.ts |
| visibilityDecision | apps/mcp-server/src/tools/content-homepage-news-data/tool-sets.ts |
| withoutConfirmation | apps/mcp-server/src/tools/content-homepage-news-data/tool-sets.ts |
| addLocalDays | apps/mcp-server/src/tools/event-plan/calendar.ts |
| dateParts | apps/mcp-server/src/tools/event-plan/calendar.ts |
| eventDaySegments | apps/mcp-server/src/tools/event-plan/calendar.ts |
| isIanaTimeZone | apps/mcp-server/src/tools/event-plan/calendar.ts |
| isoLocalDate | apps/mcp-server/src/tools/event-plan/calendar.ts |
| localDateBoundaryUtc | apps/mcp-server/src/tools/event-plan/calendar.ts |
| rangeQuery | apps/mcp-server/src/tools/event-plan/calendar.ts |
| validateLocalDateRange | apps/mcp-server/src/tools/event-plan/calendar.ts |
| action | apps/mcp-server/src/tools/event-plan/definitions.ts |
| op | apps/mcp-server/src/tools/event-plan/definitions.ts |
| policy | apps/mcp-server/src/tools/event-plan/definitions.ts |
| read | apps/mcp-server/src/tools/event-plan/definitions.ts |
| route | apps/mcp-server/src/tools/event-plan/definitions.ts |
| validateK8Definitions | apps/mcp-server/src/tools/event-plan/definitions.ts |
| write | apps/mcp-server/src/tools/event-plan/definitions.ts |
| add | apps/mcp-server/src/tools/event-plan/handlers.ts |
| by | apps/mcp-server/src/tools/event-plan/handlers.ts |
| crudGroup | apps/mcp-server/src/tools/event-plan/handlers.ts |
| direct | apps/mcp-server/src/tools/event-plan/handlers.ts |
| executeK8Operation | apps/mcp-server/src/tools/event-plan/handlers.ts |
| fixed | apps/mcp-server/src/tools/event-plan/handlers.ts |
| hasK8OperationHandler | apps/mcp-server/src/tools/event-plan/handlers.ts |
| key | apps/mcp-server/src/tools/event-plan/handlers.ts |
| nested | apps/mcp-server/src/tools/event-plan/handlers.ts |
| object | apps/mcp-server/src/tools/event-plan/handlers.ts |
| range | apps/mcp-server/src/tools/event-plan/handlers.ts |
| record | apps/mcp-server/src/tools/event-plan/handlers.ts |
| seriesBody | apps/mcp-server/src/tools/event-plan/handlers.ts |
| simple | apps/mcp-server/src/tools/event-plan/handlers.ts |
| string | apps/mcp-server/src/tools/event-plan/handlers.ts |
| without | apps/mcp-server/src/tools/event-plan/handlers.ts |
| canonical | apps/mcp-server/src/tools/event-plan/preview-confirmation.ts |
| digest | apps/mcp-server/src/tools/event-plan/preview-confirmation.ts |
| buildEventPreview | apps/mcp-server/src/tools/event-plan/preview.ts |
| eventSubject | apps/mcp-server/src/tools/event-plan/preview.ts |
| label | apps/mcp-server/src/tools/event-plan/preview.ts |
| record | apps/mcp-server/src/tools/event-plan/preview.ts |
| isSecretOrInternalKey | apps/mcp-server/src/tools/event-plan/privacy.ts |
| maskEmail | apps/mcp-server/src/tools/event-plan/privacy.ts |
| maskPhone | apps/mcp-server/src/tools/event-plan/privacy.ts |
| privateCalendarEvent | apps/mcp-server/src/tools/event-plan/privacy.ts |
| privateCalendarEvents | apps/mcp-server/src/tools/event-plan/privacy.ts |
| publicCalendarEvent | apps/mcp-server/src/tools/event-plan/privacy.ts |
| publicCalendarEvents | apps/mcp-server/src/tools/event-plan/privacy.ts |
| redactEventPlanValue | apps/mcp-server/src/tools/event-plan/privacy.ts |
| contract | apps/mcp-server/src/tools/event-plan/schemas.ts |
| union | apps/mcp-server/src/tools/event-plan/schemas.ts |
| assertJsonValue | apps/mcp-server/src/tools/event-plan/tool-sets.ts |
| confirmationFrom | apps/mcp-server/src/tools/event-plan/tool-sets.ts |
| connectorError | apps/mcp-server/src/tools/event-plan/tool-sets.ts |
| createK8ToolSets | apps/mcp-server/src/tools/event-plan/tool-sets.ts |
| decisionError | apps/mcp-server/src/tools/event-plan/tool-sets.ts |
| inputOperation | apps/mcp-server/src/tools/event-plan/tool-sets.ts |
| targetDepartmentIds | apps/mcp-server/src/tools/event-plan/tool-sets.ts |
| validateK8RuntimeCoverage | apps/mcp-server/src/tools/event-plan/tool-sets.ts |
| visibilityDecision | apps/mcp-server/src/tools/event-plan/tool-sets.ts |
| action | apps/mcp-server/src/tools/finance/definitions.ts |
| operation | apps/mcp-server/src/tools/finance/definitions.ts |
| policy | apps/mcp-server/src/tools/finance/definitions.ts |
| read | apps/mcp-server/src/tools/finance/definitions.ts |
| route | apps/mcp-server/src/tools/finance/definitions.ts |
| validateK14Definitions | apps/mcp-server/src/tools/finance/definitions.ts |
| write | apps/mcp-server/src/tools/finance/definitions.ts |
| addK14Handler | apps/mcp-server/src/tools/finance/handlers.ts |
| addMitElternpruefung | apps/mcp-server/src/tools/finance/handlers.ts |
| assertDepartmentOfEntry | apps/mcp-server/src/tools/finance/handlers.ts |
| assertHerkunft | apps/mcp-server/src/tools/finance/handlers.ts |
| assertParentPosition | apps/mcp-server/src/tools/finance/handlers.ts |
| assertTenant | apps/mcp-server/src/tools/finance/handlers.ts |
| compact | apps/mcp-server/src/tools/finance/handlers.ts |
| entry | apps/mcp-server/src/tools/finance/handlers.ts |
| executeK14Operation | apps/mcp-server/src/tools/finance/handlers.ts |
| hasK14OperationHandler | apps/mcp-server/src/tools/finance/handlers.ts |
| integer | apps/mcp-server/src/tools/finance/handlers.ts |
| mitVorpruefung | apps/mcp-server/src/tools/finance/handlers.ts |
| object | apps/mcp-server/src/tools/finance/handlers.ts |
| plan | apps/mcp-server/src/tools/finance/handlers.ts |
| plans | apps/mcp-server/src/tools/finance/handlers.ts |
| position | apps/mcp-server/src/tools/finance/handlers.ts |
| record | apps/mcp-server/src/tools/finance/handlers.ts |
| request | apps/mcp-server/src/tools/finance/handlers.ts |
| simple | apps/mcp-server/src/tools/finance/handlers.ts |
| string | apps/mcp-server/src/tools/finance/handlers.ts |
| valuesFor | apps/mcp-server/src/tools/finance/handlers.ts |
| actionRisk | apps/mcp-server/src/tools/finance/hub.ts |
| byId | apps/mcp-server/src/tools/finance/hub.ts |
| club | apps/mcp-server/src/tools/finance/hub.ts |
| gate | apps/mcp-server/src/tools/finance/hub.ts |
| grantPath | apps/mcp-server/src/tools/finance/hub.ts |
| hubOperationCount | apps/mcp-server/src/tools/finance/hub.ts |
| int | apps/mcp-server/src/tools/finance/hub.ts |
| investmentPlanRecord | apps/mcp-server/src/tools/finance/hub.ts |
| journalQuery | apps/mcp-server/src/tools/finance/hub.ts |
| listed | apps/mcp-server/src/tools/finance/hub.ts |
| operationDefinition | apps/mcp-server/src/tools/finance/hub.ts |
| optional | apps/mcp-server/src/tools/finance/hub.ts |
| own | apps/mcp-server/src/tools/finance/hub.ts |
| payload | apps/mcp-server/src/tools/finance/hub.ts |
| periodPath | apps/mcp-server/src/tools/finance/hub.ts |
| policy | apps/mcp-server/src/tools/finance/hub.ts |
| route | apps/mcp-server/src/tools/finance/hub.ts |
| rubricsPath | apps/mcp-server/src/tools/finance/hub.ts |
| scanAnd | apps/mcp-server/src/tools/finance/hub.ts |
| scopes | apps/mcp-server/src/tools/finance/hub.ts |
| seasonPath | apps/mcp-server/src/tools/finance/hub.ts |
| str | apps/mcp-server/src/tools/finance/hub.ts |
| windowPath | apps/mcp-server/src/tools/finance/hub.ts |
| canonical | apps/mcp-server/src/tools/finance/policies.ts |
| digest | apps/mcp-server/src/tools/finance/policies.ts |
| accountOf | apps/mcp-server/src/tools/finance/preview.ts |
| accountTransferShow | apps/mcp-server/src/tools/finance/preview.ts |
| add | apps/mcp-server/src/tools/finance/preview.ts |
| buildK14Preview | apps/mcp-server/src/tools/finance/preview.ts |
| cumulative | apps/mcp-server/src/tools/finance/preview.ts |
| currentFrame | apps/mcp-server/src/tools/finance/preview.ts |
| days | apps/mcp-server/src/tools/finance/preview.ts |
| entryShow | apps/mcp-server/src/tools/finance/preview.ts |
| frac | apps/mcp-server/src/tools/finance/preview.ts |
| gcd | apps/mcp-server/src/tools/finance/preview.ts |
| identifier | apps/mcp-server/src/tools/finance/preview.ts |
| monthShare | apps/mcp-server/src/tools/finance/preview.ts |
| parse | apps/mcp-server/src/tools/finance/preview.ts |
| periodDefaults | apps/mcp-server/src/tools/finance/preview.ts |
| positionShow | apps/mcp-server/src/tools/finance/preview.ts |
| record | apps/mcp-server/src/tools/finance/preview.ts |
| refuse | apps/mcp-server/src/tools/finance/preview.ts |
| roundHalfEven | apps/mcp-server/src/tools/finance/preview.ts |
| shiftDay | apps/mcp-server/src/tools/finance/preview.ts |
| subPositions | apps/mcp-server/src/tools/finance/preview.ts |
| transferAccounts | apps/mcp-server/src/tools/finance/preview.ts |
| transferCheck | apps/mcp-server/src/tools/finance/preview.ts |
| transferDateDefault | apps/mcp-server/src/tools/finance/preview.ts |
| transferShow | apps/mcp-server/src/tools/finance/preview.ts |
| uncoveredParts | apps/mcp-server/src/tools/finance/preview.ts |
| unplannedCheck | apps/mcp-server/src/tools/finance/preview.ts |
| unplannedPosition | apps/mcp-server/src/tools/finance/preview.ts |
| windowParts | apps/mcp-server/src/tools/finance/preview.ts |
| windowShare | apps/mcp-server/src/tools/finance/preview.ts |
| boundedFinanceList | apps/mcp-server/src/tools/finance/privacy.ts |
| minimizeCopyResult | apps/mcp-server/src/tools/finance/privacy.ts |
| minimizeEntry | apps/mcp-server/src/tools/finance/privacy.ts |
| minimizeImportResult | apps/mcp-server/src/tools/finance/privacy.ts |
| minimizePlan | apps/mcp-server/src/tools/finance/privacy.ts |
| minimizePosition | apps/mcp-server/src/tools/finance/privacy.ts |
| minimizeSummary | apps/mcp-server/src/tools/finance/privacy.ts |
| minimizeSummaryRow | apps/mcp-server/src/tools/finance/privacy.ts |
| record | apps/mcp-server/src/tools/finance/privacy.ts |
| redactFinanceValue | apps/mcp-server/src/tools/finance/privacy.ts |
| select | apps/mcp-server/src/tools/finance/privacy.ts |
| contract | apps/mcp-server/src/tools/finance/schemas.ts |
| assertJson | apps/mcp-server/src/tools/finance/tool-set.ts |
| confirmationFrom | apps/mcp-server/src/tools/finance/tool-set.ts |
| createK14ToolSet | apps/mcp-server/src/tools/finance/tool-set.ts |
| decisionError | apps/mcp-server/src/tools/finance/tool-set.ts |
| error | apps/mcp-server/src/tools/finance/tool-set.ts |
| operationFor | apps/mcp-server/src/tools/finance/tool-set.ts |
| setztAbteilungAufNull | apps/mcp-server/src/tools/finance/tool-set.ts |
| validateRuntime | apps/mcp-server/src/tools/finance/tool-set.ts |
| valuesFor | apps/mcp-server/src/tools/finance/tool-set.ts |
| visibilityDecision | apps/mcp-server/src/tools/finance/tool-set.ts |
| withoutConfirmation | apps/mcp-server/src/tools/finance/tool-set.ts |
| definition | apps/mcp-server/src/tools/identity-club-member-team-role/definitions.ts |
| policy | apps/mcp-server/src/tools/identity-club-member-team-role/definitions.ts |
| route | apps/mcp-server/src/tools/identity-club-member-team-role/definitions.ts |
| validateK7Definitions | apps/mcp-server/src/tools/identity-club-member-team-role/definitions.ts |
| automationPath | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| currentPermissionMatrix | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| feedbackContext | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| mutableRole | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| nested | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| permissionRecord | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| record | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| request | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| rows | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| string | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| valuesRecord | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| versionQuery | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| without | apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts |
| departmentLabels | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| fontRoles | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| hexRecord | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| maskEmail | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| maskPhone | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| missingClubFonts | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| nullableString | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| numberRecord | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| object | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| optionalBoolean | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| permissionEntries | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| pick | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| pickNested | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| redactAssignment | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| redactClubSettings | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| redactMemberDetail | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| redactMemberList | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| redactMemberListItem | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| redactPermissionMatrix | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| redactPositionRole | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| redactWhoami | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| requiredString | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| statusLabel | apps/mcp-server/src/tools/identity-club-member-team-role/privacy.ts |
| contract | apps/mcp-server/src/tools/identity-club-member-team-role/schemas.ts |
| entityContext | apps/mcp-server/src/tools/identity-club-member-team-role/schemas.ts |
| forumText | apps/mcp-server/src/tools/identity-club-member-team-role/schemas.ts |
| assertJsonValue | apps/mcp-server/src/tools/identity-club-member-team-role/tool-sets.ts |
| connectorError | apps/mcp-server/src/tools/identity-club-member-team-role/tool-sets.ts |
| createK7ToolSets | apps/mcp-server/src/tools/identity-club-member-team-role/tool-sets.ts |
| decisionError | apps/mcp-server/src/tools/identity-club-member-team-role/tool-sets.ts |
| targetDepartmentIds | apps/mcp-server/src/tools/identity-club-member-team-role/tool-sets.ts |
| validateK7RuntimeCoverage | apps/mcp-server/src/tools/identity-club-member-team-role/tool-sets.ts |
| action | apps/mcp-server/src/tools/meeting-tournament/definitions.ts |
| meetingRead | apps/mcp-server/src/tools/meeting-tournament/definitions.ts |
| meetingWrite | apps/mcp-server/src/tools/meeting-tournament/definitions.ts |
| op | apps/mcp-server/src/tools/meeting-tournament/definitions.ts |
| policy | apps/mcp-server/src/tools/meeting-tournament/definitions.ts |
| route | apps/mcp-server/src/tools/meeting-tournament/definitions.ts |
| tournamentRead | apps/mcp-server/src/tools/meeting-tournament/definitions.ts |
| tournamentWrite | apps/mcp-server/src/tools/meeting-tournament/definitions.ts |
| validateK9Definitions | apps/mcp-server/src/tools/meeting-tournament/definitions.ts |
| add | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| by | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| createTournamentParticipant | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| executeK9Operation | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| fixed | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| hasK9OperationHandler | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| key | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| nested | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| object | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| query | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| record | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| simple | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| string | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| tournament | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| without | apps/mcp-server/src/tools/meeting-tournament/handlers.ts |
| canonical | apps/mcp-server/src/tools/meeting-tournament/policies.ts |
| digest | apps/mcp-server/src/tools/meeting-tournament/policies.ts |
| buildK9Preview | apps/mcp-server/src/tools/meeting-tournament/preview.ts |
| label | apps/mcp-server/src/tools/meeting-tournament/preview.ts |
| record | apps/mcp-server/src/tools/meeting-tournament/preview.ts |
| subject | apps/mcp-server/src/tools/meeting-tournament/preview.ts |
| compareNullable | apps/mcp-server/src/tools/meeting-tournament/privacy.ts |
| minimizeMeetingParticipants | apps/mcp-server/src/tools/meeting-tournament/privacy.ts |
| minimizeTournamentParticipant | apps/mcp-server/src/tools/meeting-tournament/privacy.ts |
| minimizeTournamentParticipants | apps/mcp-server/src/tools/meeting-tournament/privacy.ts |
| record | apps/mcp-server/src/tools/meeting-tournament/privacy.ts |
| redactMeetingTournamentValue | apps/mcp-server/src/tools/meeting-tournament/privacy.ts |
| stableTournamentMatches | apps/mcp-server/src/tools/meeting-tournament/privacy.ts |
| time | apps/mcp-server/src/tools/meeting-tournament/privacy.ts |
| withLocalDaySegments | apps/mcp-server/src/tools/meeting-tournament/privacy.ts |
| containsForbidden | apps/mcp-server/src/tools/meeting-tournament/schemas.ts |
| contract | apps/mcp-server/src/tools/meeting-tournament/schemas.ts |
| entityBody | apps/mcp-server/src/tools/meeting-tournament/schemas.ts |
| union | apps/mcp-server/src/tools/meeting-tournament/schemas.ts |
| assertJson | apps/mcp-server/src/tools/meeting-tournament/tool-sets.ts |
| confirmationFrom | apps/mcp-server/src/tools/meeting-tournament/tool-sets.ts |
| connectorError | apps/mcp-server/src/tools/meeting-tournament/tool-sets.ts |
| createK9ToolSets | apps/mcp-server/src/tools/meeting-tournament/tool-sets.ts |
| decisionError | apps/mcp-server/src/tools/meeting-tournament/tool-sets.ts |
| operationFor | apps/mcp-server/src/tools/meeting-tournament/tool-sets.ts |
| targetDepartmentIds | apps/mcp-server/src/tools/meeting-tournament/tool-sets.ts |
| validateRuntimeCoverage | apps/mcp-server/src/tools/meeting-tournament/tool-sets.ts |
| visibilityDecision | apps/mcp-server/src/tools/meeting-tournament/tool-sets.ts |
| action | apps/mcp-server/src/tools/sponsor-marketing/definitions.ts |
| operation | apps/mcp-server/src/tools/sponsor-marketing/definitions.ts |
| policy | apps/mcp-server/src/tools/sponsor-marketing/definitions.ts |
| read | apps/mcp-server/src/tools/sponsor-marketing/definitions.ts |
| route | apps/mcp-server/src/tools/sponsor-marketing/definitions.ts |
| validateK13Definitions | apps/mcp-server/src/tools/sponsor-marketing/definitions.ts |
| write | apps/mcp-server/src/tools/sponsor-marketing/definitions.ts |
| assertTenant | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| compact | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| contractBody | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| executeK13Operation | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| hasK13OperationHandler | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| object | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| productBody | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| query | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| record | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| request | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| simple | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| sponsorBody | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| string | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| valuesFor | apps/mcp-server/src/tools/sponsor-marketing/handlers.ts |
| canonical | apps/mcp-server/src/tools/sponsor-marketing/policies.ts |
| digest | apps/mcp-server/src/tools/sponsor-marketing/policies.ts |
| buildK13Preview | apps/mcp-server/src/tools/sponsor-marketing/preview.ts |
| identifier | apps/mcp-server/src/tools/sponsor-marketing/preview.ts |
| record | apps/mcp-server/src/tools/sponsor-marketing/preview.ts |
| boundedSponsorList | apps/mcp-server/src/tools/sponsor-marketing/privacy.ts |
| minimizeAssignment | apps/mcp-server/src/tools/sponsor-marketing/privacy.ts |
| minimizeContract | apps/mcp-server/src/tools/sponsor-marketing/privacy.ts |
| minimizeDocument | apps/mcp-server/src/tools/sponsor-marketing/privacy.ts |
| minimizeProduct | apps/mcp-server/src/tools/sponsor-marketing/privacy.ts |
| minimizeResponsible | apps/mcp-server/src/tools/sponsor-marketing/privacy.ts |
| minimizeSponsor | apps/mcp-server/src/tools/sponsor-marketing/privacy.ts |
| record | apps/mcp-server/src/tools/sponsor-marketing/privacy.ts |
| redactSponsorValue | apps/mcp-server/src/tools/sponsor-marketing/privacy.ts |
| select | apps/mcp-server/src/tools/sponsor-marketing/privacy.ts |
| contract | apps/mcp-server/src/tools/sponsor-marketing/schemas.ts |
| assertJson | apps/mcp-server/src/tools/sponsor-marketing/tool-set.ts |
| confirmationFrom | apps/mcp-server/src/tools/sponsor-marketing/tool-set.ts |
| createK13ToolSet | apps/mcp-server/src/tools/sponsor-marketing/tool-set.ts |
| decisionError | apps/mcp-server/src/tools/sponsor-marketing/tool-set.ts |
| error | apps/mcp-server/src/tools/sponsor-marketing/tool-set.ts |
| operationFor | apps/mcp-server/src/tools/sponsor-marketing/tool-set.ts |
| validateRuntime | apps/mcp-server/src/tools/sponsor-marketing/tool-set.ts |
| valuesFor | apps/mcp-server/src/tools/sponsor-marketing/tool-set.ts |
| visibilityDecision | apps/mcp-server/src/tools/sponsor-marketing/tool-set.ts |
| withoutConfirmation | apps/mcp-server/src/tools/sponsor-marketing/tool-set.ts |
| number | apps/mcp-server/src/tools/supply-menu-shopping/calculation.ts |
| record | apps/mcp-server/src/tools/supply-menu-shopping/calculation.ts |
| scaleRecipeQuantities | apps/mcp-server/src/tools/supply-menu-shopping/calculation.ts |
| action | apps/mcp-server/src/tools/supply-menu-shopping/definitions.ts |
| job | apps/mcp-server/src/tools/supply-menu-shopping/definitions.ts |
| operation | apps/mcp-server/src/tools/supply-menu-shopping/definitions.ts |
| policy | apps/mcp-server/src/tools/supply-menu-shopping/definitions.ts |
| procurement | apps/mcp-server/src/tools/supply-menu-shopping/definitions.ts |
| read | apps/mcp-server/src/tools/supply-menu-shopping/definitions.ts |
| route | apps/mcp-server/src/tools/supply-menu-shopping/definitions.ts |
| validateK11Definitions | apps/mcp-server/src/tools/supply-menu-shopping/definitions.ts |
| write | apps/mcp-server/src/tools/supply-menu-shopping/definitions.ts |
| add | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| assertClub | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| by | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| executeK11Operation | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| fixed | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| hasK11OperationHandler | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| key | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| object | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| pick | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| query | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| record | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| simple | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| string | apps/mcp-server/src/tools/supply-menu-shopping/handlers.ts |
| canonical | apps/mcp-server/src/tools/supply-menu-shopping/policies.ts |
| digest | apps/mcp-server/src/tools/supply-menu-shopping/policies.ts |
| buildK11Preview | apps/mcp-server/src/tools/supply-menu-shopping/preview.ts |
| current | apps/mcp-server/src/tools/supply-menu-shopping/preview.ts |
| label | apps/mcp-server/src/tools/supply-menu-shopping/preview.ts |
| record | apps/mcp-server/src/tools/supply-menu-shopping/preview.ts |
| boundedList | apps/mcp-server/src/tools/supply-menu-shopping/privacy.ts |
| minimizeShoppingList | apps/mcp-server/src/tools/supply-menu-shopping/privacy.ts |
| minimizeTemplate | apps/mcp-server/src/tools/supply-menu-shopping/privacy.ts |
| record | apps/mcp-server/src/tools/supply-menu-shopping/privacy.ts |
| redactSupplyValue | apps/mcp-server/src/tools/supply-menu-shopping/privacy.ts |
| contract | apps/mcp-server/src/tools/supply-menu-shopping/schemas.ts |
| union | apps/mcp-server/src/tools/supply-menu-shopping/schemas.ts |
| assertJson | apps/mcp-server/src/tools/supply-menu-shopping/tool-sets.ts |
| confirmationFrom | apps/mcp-server/src/tools/supply-menu-shopping/tool-sets.ts |
| connectorError | apps/mcp-server/src/tools/supply-menu-shopping/tool-sets.ts |
| createK11ToolSets | apps/mcp-server/src/tools/supply-menu-shopping/tool-sets.ts |
| decisionError | apps/mcp-server/src/tools/supply-menu-shopping/tool-sets.ts |
| operationFor | apps/mcp-server/src/tools/supply-menu-shopping/tool-sets.ts |
| validateRuntimeCoverage | apps/mcp-server/src/tools/supply-menu-shopping/tool-sets.ts |
| valuesForKey | apps/mcp-server/src/tools/supply-menu-shopping/tool-sets.ts |
| visibilityDecision | apps/mcp-server/src/tools/supply-menu-shopping/tool-sets.ts |
| actionDescriptor | apps/mcp-server/src/widget-runtime.ts |
| bookingSlotActionId | apps/mcp-server/src/widget-runtime.ts |
| bookingSlotIdempotencyKey | apps/mcp-server/src/widget-runtime.ts |
| filterMembers | apps/mcp-server/src/widget-runtime.ts |
| fullWidgetProtectedToolDescriptors | apps/mcp-server/src/widget-runtime.ts |
| fullWidgetReviewToolSummaries | apps/mcp-server/src/widget-runtime.ts |
| metadata | apps/mcp-server/src/widget-runtime.ts |
| oauthClubId | apps/mcp-server/src/widget-runtime.ts |
| oauthSecuritySchemes | apps/mcp-server/src/widget-runtime.ts |
| objectId | apps/mcp-server/src/widget-runtime.ts |
| objectItems | apps/mcp-server/src/widget-runtime.ts |
| registerFullWidgetRuntime | apps/mcp-server/src/widget-runtime.ts |
| widgetError | apps/mcp-server/src/widget-runtime.ts |
| widgetResult | apps/mcp-server/src/widget-runtime.ts |
| mountBookingObjectWidgetAssets | apps/mcp-server/src/widgets/booking-object/assets.ts |
| actionMatchesSlot | apps/mcp-server/src/widgets/booking-object/client.ts |
| actionObjectId | apps/mcp-server/src/widgets/booking-object/client.ts |
| actionPayload | apps/mcp-server/src/widgets/booking-object/client.ts |
| badge | apps/mcp-server/src/widgets/booking-object/client.ts |
| call | apps/mcp-server/src/widgets/booking-object/client.ts |
| initialize | apps/mcp-server/src/widgets/booking-object/client.ts |
| object | apps/mcp-server/src/widgets/booking-object/client.ts |
| render | apps/mcp-server/src/widgets/booking-object/client.ts |
| resultModel | apps/mcp-server/src/widgets/booking-object/client.ts |
| status | apps/mcp-server/src/widgets/booking-object/client.ts |
| valid | apps/mcp-server/src/widgets/booking-object/client.ts |
| AvailabilityBadge | apps/mcp-server/src/widgets/booking-object/components.ts |
| BookingObjectWidget | apps/mcp-server/src/widgets/booking-object/components.ts |
| BookingSlotGrid | apps/mcp-server/src/widgets/booking-object/components.ts |
| ObjectSelector | apps/mcp-server/src/widgets/booking-object/components.ts |
| ReservationActionBar | apps/mcp-server/src/widgets/booking-object/components.ts |
| dateTime | apps/mcp-server/src/widgets/booking-object/components.ts |
| escapeHtml | apps/mcp-server/src/widgets/booking-object/components.ts |
| bound | apps/mcp-server/src/widgets/booking-object/projector.ts |
| filteredActions | apps/mcp-server/src/widgets/booking-object/projector.ts |
| safeBookingConflictWidget | apps/mcp-server/src/widgets/booking-object/projector.ts |
| safeBookingPermissionChangedWidget | apps/mcp-server/src/widgets/booking-object/projector.ts |
| safeSlots | apps/mcp-server/src/widgets/booking-object/projector.ts |
| slotLabel | apps/mcp-server/src/widgets/booking-object/projector.ts |
| slotState | apps/mcp-server/src/widgets/booking-object/projector.ts |
| bookingObjectToolMetadata | apps/mcp-server/src/widgets/booking-object/resource.ts |
| bookingObjectWidgetHtml | apps/mcp-server/src/widgets/booking-object/resource.ts |
| bookingObjectWidgetUiMetadata | apps/mcp-server/src/widgets/booking-object/resource.ts |
| registerBookingObjectWidgetResource | apps/mcp-server/src/widgets/booking-object/resource.ts |
| availabilityState | apps/mcp-server/src/widgets/booking-object/state.ts |
| bookingObjectState | apps/mcp-server/src/widgets/booking-object/state.ts |
| safeBookingWidgetTelemetry | apps/mcp-server/src/widgets/booking-object/state.ts |
| mountConfirmationWidgetAssets | apps/mcp-server/src/widgets/confirmation/assets.ts |
| call | apps/mcp-server/src/widgets/confirmation/client.ts |
| consume | apps/mcp-server/src/widgets/confirmation/client.ts |
| dismiss | apps/mcp-server/src/widgets/confirmation/client.ts |
| exactCredential | apps/mcp-server/src/widgets/confirmation/client.ts |
| exactWidgetInput | apps/mcp-server/src/widgets/confirmation/client.ts |
| hiddenCredential | apps/mcp-server/src/widgets/confirmation/client.ts |
| initialize | apps/mcp-server/src/widgets/confirmation/client.ts |
| node | apps/mcp-server/src/widgets/confirmation/client.ts |
| object | apps/mcp-server/src/widgets/confirmation/client.ts |
| render | apps/mcp-server/src/widgets/confirmation/client.ts |
| resultEnvelope | apps/mcp-server/src/widgets/confirmation/client.ts |
| resultModel | apps/mcp-server/src/widgets/confirmation/client.ts |
| status | apps/mcp-server/src/widgets/confirmation/client.ts |
| valid | apps/mcp-server/src/widgets/confirmation/client.ts |
| ConfirmationActionBar | apps/mcp-server/src/widgets/confirmation/components.ts |
| ConfirmationPanel | apps/mcp-server/src/widgets/confirmation/components.ts |
| ConfirmationWidget | apps/mcp-server/src/widgets/confirmation/components.ts |
| ImpactSummary | apps/mcp-server/src/widgets/confirmation/components.ts |
| MaskedFieldView | apps/mcp-server/src/widgets/confirmation/components.ts |
| escapeHtml | apps/mcp-server/src/widgets/confirmation/components.ts |
| fieldLabel | apps/mcp-server/src/widgets/confirmation/components.ts |
| hasWriteAuthority | apps/mcp-server/src/widgets/confirmation/policy.ts |
| bound | apps/mcp-server/src/widgets/confirmation/projector.ts |
| containsSensitiveRawValue | apps/mcp-server/src/widgets/confirmation/projector.ts |
| confirmationActionToolMetadata | apps/mcp-server/src/widgets/confirmation/resource.ts |
| confirmationToolMetadata | apps/mcp-server/src/widgets/confirmation/resource.ts |
| confirmationWidgetHtml | apps/mcp-server/src/widgets/confirmation/resource.ts |
| confirmationWidgetUiMetadata | apps/mcp-server/src/widgets/confirmation/resource.ts |
| registerConfirmationWidgetResource | apps/mcp-server/src/widgets/confirmation/resource.ts |
| confirmationWidgetState | apps/mcp-server/src/widgets/confirmation/state.ts |
| effectKind | apps/mcp-server/src/widgets/confirmation/state.ts |
| safeConfirmationWidgetTelemetry | apps/mcp-server/src/widgets/confirmation/state.ts |
| mountEventCalendarWidgetAssets | apps/mcp-server/src/widgets/event-calendar/assets.ts |
| callTool | apps/mcp-server/src/widgets/event-calendar/client.ts |
| format | apps/mcp-server/src/widgets/event-calendar/client.ts |
| initialize | apps/mcp-server/src/widgets/event-calendar/client.ts |
| render | apps/mcp-server/src/widgets/event-calendar/client.ts |
| resultModel | apps/mcp-server/src/widgets/event-calendar/client.ts |
| status | apps/mcp-server/src/widgets/event-calendar/client.ts |
| text | apps/mcp-server/src/widgets/event-calendar/client.ts |
| validModel | apps/mcp-server/src/widgets/event-calendar/client.ts |
| validObject | apps/mcp-server/src/widgets/event-calendar/client.ts |
| CalendarGrid | apps/mcp-server/src/widgets/event-calendar/components.ts |
| ClubContextChip | apps/mcp-server/src/widgets/event-calendar/components.ts |
| EventActionBar | apps/mcp-server/src/widgets/event-calendar/components.ts |
| EventCalendarStatus | apps/mcp-server/src/widgets/event-calendar/components.ts |
| EventCalendarWidget | apps/mcp-server/src/widgets/event-calendar/components.ts |
| EventFilterBar | apps/mcp-server/src/widgets/event-calendar/components.ts |
| EventSummaryCard | apps/mcp-server/src/widgets/event-calendar/components.ts |
| escapeHtml | apps/mcp-server/src/widgets/event-calendar/components.ts |
| eventTime | apps/mcp-server/src/widgets/event-calendar/components.ts |
| localDateParts | apps/mcp-server/src/widgets/event-calendar/components.ts |
| stateMessage | apps/mcp-server/src/widgets/event-calendar/components.ts |
| assertEventWidgetJson | apps/mcp-server/src/widgets/event-calendar/projector.ts |
| boundPrivate | apps/mcp-server/src/widgets/event-calendar/projector.ts |
| common | apps/mcp-server/src/widgets/event-calendar/projector.ts |
| eventStatus | apps/mcp-server/src/widgets/event-calendar/projector.ts |
| filteredActions | apps/mcp-server/src/widgets/event-calendar/projector.ts |
| httpsUrl | apps/mcp-server/src/widgets/event-calendar/projector.ts |
| safePermissionChangedWidget | apps/mcp-server/src/widgets/event-calendar/projector.ts |
| sortEvents | apps/mcp-server/src/widgets/event-calendar/projector.ts |
| eventCalendarToolMetadata | apps/mcp-server/src/widgets/event-calendar/resource.ts |
| eventCalendarWidgetHtml | apps/mcp-server/src/widgets/event-calendar/resource.ts |
| eventCalendarWidgetOrigin | apps/mcp-server/src/widgets/event-calendar/resource.ts |
| eventCalendarWidgetUiMetadata | apps/mcp-server/src/widgets/event-calendar/resource.ts |
| registerEventCalendarWidgetResource | apps/mcp-server/src/widgets/event-calendar/resource.ts |
| eventCalendarState | apps/mcp-server/src/widgets/event-calendar/state.ts |
| safeEventWidgetTelemetry | apps/mcp-server/src/widgets/event-calendar/state.ts |
| mountMemberManagementWidgetAssets | apps/mcp-server/src/widgets/member-management/assets.ts |
| call | apps/mcp-server/src/widgets/member-management/client.ts |
| detailPanel | apps/mcp-server/src/widgets/member-management/client.ts |
| initialize | apps/mcp-server/src/widgets/member-management/client.ts |
| memberId | apps/mcp-server/src/widgets/member-management/client.ts |
| object | apps/mcp-server/src/widgets/member-management/client.ts |
| render | apps/mcp-server/src/widgets/member-management/client.ts |
| resultModel | apps/mcp-server/src/widgets/member-management/client.ts |
| status | apps/mcp-server/src/widgets/member-management/client.ts |
| valid | apps/mcp-server/src/widgets/member-management/client.ts |
| MemberActionBar | apps/mcp-server/src/widgets/member-management/components.ts |
| MemberDetailPanel | apps/mcp-server/src/widgets/member-management/components.ts |
| MemberManagementWidget | apps/mcp-server/src/widgets/member-management/components.ts |
| MemberSummaryRow | apps/mcp-server/src/widgets/member-management/components.ts |
| PermissionExplanation | apps/mcp-server/src/widgets/member-management/components.ts |
| actionMemberId | apps/mcp-server/src/widgets/member-management/components.ts |
| escapeHtml | apps/mcp-server/src/widgets/member-management/components.ts |
| initials | apps/mcp-server/src/widgets/member-management/components.ts |
| bound | apps/mcp-server/src/widgets/member-management/projector.ts |
| filteredActions | apps/mcp-server/src/widgets/member-management/projector.ts |
| ownMemberPermissionExplanation | apps/mcp-server/src/widgets/member-management/projector.ts |
| safeMemberPermissionChangedWidget | apps/mcp-server/src/widgets/member-management/projector.ts |
| selectedDetail | apps/mcp-server/src/widgets/member-management/projector.ts |
| memberManagementToolMetadata | apps/mcp-server/src/widgets/member-management/resource.ts |
| memberManagementWidgetHtml | apps/mcp-server/src/widgets/member-management/resource.ts |
| memberManagementWidgetUiMetadata | apps/mcp-server/src/widgets/member-management/resource.ts |
| registerMemberManagementWidgetResource | apps/mcp-server/src/widgets/member-management/resource.ts |
| memberManagementState | apps/mcp-server/src/widgets/member-management/state.ts |
| safeMemberWidgetTelemetry | apps/mcp-server/src/widgets/member-management/state.ts |
| mountNewsWidgetAssets | apps/mcp-server/src/widgets/news/assets.ts |
| call | apps/mcp-server/src/widgets/news/client.ts |
| initialize | apps/mcp-server/src/widgets/news/client.ts |
| newsId | apps/mcp-server/src/widgets/news/client.ts |
| render | apps/mcp-server/src/widgets/news/client.ts |
| resultModel | apps/mcp-server/src/widgets/news/client.ts |
| safeRich | apps/mcp-server/src/widgets/news/client.ts |
| status | apps/mcp-server/src/widgets/news/client.ts |
| valid | apps/mcp-server/src/widgets/news/client.ts |
| NewsActionBar | apps/mcp-server/src/widgets/news/components.ts |
| NewsPreviewPanel | apps/mcp-server/src/widgets/news/components.ts |
| NewsStatusFilter | apps/mcp-server/src/widgets/news/components.ts |
| NewsSummaryCard | apps/mcp-server/src/widgets/news/components.ts |
| NewsWidget | apps/mcp-server/src/widgets/news/components.ts |
| escapeHtml | apps/mcp-server/src/widgets/news/components.ts |
| statusLabel | apps/mcp-server/src/widgets/news/components.ts |
| managementIntent | apps/mcp-server/src/widgets/news/policy.ts |
| articleFromPrivate | apps/mcp-server/src/widgets/news/projector.ts |
| bound | apps/mcp-server/src/widgets/news/projector.ts |
| filteredActions | apps/mcp-server/src/widgets/news/projector.ts |
| httpsUrl | apps/mcp-server/src/widgets/news/projector.ts |
| safeNewsPermissionChangedWidget | apps/mcp-server/src/widgets/news/projector.ts |
| safeNewsPreviewExpiredWidget | apps/mcp-server/src/widgets/news/projector.ts |
| status | apps/mcp-server/src/widgets/news/projector.ts |
| newsToolMetadata | apps/mcp-server/src/widgets/news/resource.ts |
| newsWidgetHtml | apps/mcp-server/src/widgets/news/resource.ts |
| newsWidgetUiMetadata | apps/mcp-server/src/widgets/news/resource.ts |
| registerNewsWidgetResource | apps/mcp-server/src/widgets/news/resource.ts |
| escapeText | apps/mcp-server/src/widgets/news/sanitizer.ts |
| safeHref | apps/mcp-server/src/widgets/news/sanitizer.ts |
| sanitizeNewsHtml | apps/mcp-server/src/widgets/news/sanitizer.ts |
| newsWidgetState | apps/mcp-server/src/widgets/news/state.ts |
| safeNewsWidgetTelemetry | apps/mcp-server/src/widgets/news/state.ts |
| sendPublicWidgetJavascript | apps/mcp-server/src/widgets/shared/assets.ts |
| callMcpAppsTool | apps/mcp-server/src/widgets/shared/client-bridge.ts |
| handleMcpAppsBridgeMessage | apps/mcp-server/src/widgets/shared/client-bridge.ts |
| initializeMcpAppsBridge | apps/mcp-server/src/widgets/shared/client-bridge.ts |
| mcpAppsBridgeClientSource | apps/mcp-server/src/widgets/shared/client-bridge.ts |
| mcpAppsRecord | apps/mcp-server/src/widgets/shared/client-bridge.ts |
| postMcpAppsMessage | apps/mcp-server/src/widgets/shared/client-bridge.ts |
| ergebnis | apps/mcp-server/tests/bild-rueckgabe.contract.test.ts |
| audit | apps/mcp-server/tests/capability-operation-mapping.test.ts |
| harness | apps/mcp-server/tests/club-font-upload.contract.test.ts |
| input | apps/mcp-server/tests/club-font-upload.contract.test.ts |
| mergeDesign | apps/mcp-server/tests/club-font-upload.contract.test.ts |
| readerOf | apps/mcp-server/tests/club-font-upload.contract.test.ts |
| failure | apps/mcp-server/tests/community-actions.contract.test.ts |
| route | apps/mcp-server/tests/community-actions.contract.test.ts |
| service | apps/mcp-server/tests/community-actions.contract.test.ts |
| errorObjects | apps/mcp-server/tests/connector-error-rewrap.pattern.test.ts |
| rewraps | apps/mcp-server/tests/connector-error-rewrap.pattern.test.ts |
| sourceFiles | apps/mcp-server/tests/connector-error-rewrap.pattern.test.ts |
| send | apps/mcp-server/tests/event-series-template-contract.test.ts |
| fakeClient | apps/mcp-server/tests/feedback.contract.test.ts |
| buildCompoundFile | apps/mcp-server/tests/files-adapters.test.ts |
| buildZip | apps/mcp-server/tests/files-adapters.test.ts |
| bytes | apps/mcp-server/tests/files-adapters.test.ts |
| drain | apps/mcp-server/tests/files-adapters.test.ts |
| fakeClamd | apps/mcp-server/tests/files-adapters.test.ts |
| inspect | apps/mcp-server/tests/files-adapters.test.ts |
| memoryObject | apps/mcp-server/tests/files-adapters.test.ts |
| store | apps/mcp-server/tests/files-adapters.test.ts |
| streamOf | apps/mcp-server/tests/files-adapters.test.ts |
| zipInspection | apps/mcp-server/tests/files-adapters.test.ts |
| client | apps/mcp-server/tests/finance-connector.contract.test.ts |
| reader | apps/mcp-server/tests/finance-connector.contract.test.ts |
| recording | apps/mcp-server/tests/finance-connector.contract.test.ts |
| recording | apps/mcp-server/tests/finance-hub.contract.test.ts |
| connected | apps/mcp-server/tests/help-tool.test.ts |
| tab | apps/mcp-server/tests/homepage-convert.contract.test.ts |
| fakeObjects | apps/mcp-server/tests/jobs-files-runtime.integration.test.ts |
| listedToolDescriptors | apps/mcp-server/tests/jobs-files-runtime.integration.test.ts |
| listedTools | apps/mcp-server/tests/jobs-files-runtime.integration.test.ts |
| runJob | apps/mcp-server/tests/jobs-files-runtime.integration.test.ts |
| seedCleanFile | apps/mcp-server/tests/jobs-files-runtime.integration.test.ts |
| setup | apps/mcp-server/tests/jobs-files-runtime.integration.test.ts |
| snapshotFor | apps/mcp-server/tests/jobs-files-runtime.integration.test.ts |
| startUploadJob | apps/mcp-server/tests/jobs-files-runtime.integration.test.ts |
| uploadInput | apps/mcp-server/tests/jobs-files-runtime.integration.test.ts |
| json | apps/mcp-server/tests/mobile-widgets.visual.test.ts |
| passedPilot | apps/mcp-server/tests/mobile-widgets.visual.test.ts |
| readyEvidence | apps/mcp-server/tests/mobile-widgets.visual.test.ts |
| release | apps/mcp-server/tests/mobile-widgets.visual.test.ts |
| signedRelease | apps/mcp-server/tests/mobile-widgets.visual.test.ts |
| testedConnectorEvalReport | apps/mcp-server/tests/mobile-widgets.visual.test.ts |
| testedResponseQualityReport | apps/mcp-server/tests/mobile-widgets.visual.test.ts |
| testedTenantIsolationReport | apps/mcp-server/tests/mobile-widgets.visual.test.ts |
| entries | apps/mcp-server/tests/open-output-ratchet.pattern.test.ts |
| openNodes | apps/mcp-server/tests/open-output-ratchet.pattern.test.ts |
| ratchet | apps/mcp-server/tests/open-output-ratchet.pattern.test.ts |
| evidence | apps/mcp-server/tests/provider-anthropic.e2e.test.ts |
| operation | apps/mcp-server/tests/provider-anthropic.e2e.test.ts |
| tool | apps/mcp-server/tests/provider-anthropic.e2e.test.ts |
| evidence | apps/mcp-server/tests/provider-openai.e2e.test.ts |
| operation | apps/mcp-server/tests/provider-openai.e2e.test.ts |
| pngDimensions | apps/mcp-server/tests/provider-openai.e2e.test.ts |
| tool | apps/mcp-server/tests/provider-openai.e2e.test.ts |
| collect | apps/mcp-server/tests/run-report-boundary.pattern.test.ts |
| expectNoLeak | apps/mcp-server/tests/run-report-boundary.pattern.test.ts |
| fieldsOf | apps/mcp-server/tests/run-report-boundary.pattern.test.ts |
| output | apps/mcp-server/tests/run-report-boundary.pattern.test.ts |
| setAt | apps/mcp-server/tests/run-report-boundary.pattern.test.ts |
| stale | apps/mcp-server/tests/run-report-boundary.pattern.test.ts |
| textFields | apps/mcp-server/tests/run-report-boundary.pattern.test.ts |
| unclassified | apps/mcp-server/tests/run-report-boundary.pattern.test.ts |
| collect | apps/mcp-server/tests/support/output-schema.ts |
| display | apps/mcp-server/tests/support/output-schema.ts |
| isOpen | apps/mcp-server/tests/support/output-schema.ts |
| isText | apps/mcp-server/tests/support/output-schema.ts |
| walk | apps/mcp-server/tests/support/output-schema.ts |
| expectOutputSchemasAdmitPublicErrors | apps/mcp-server/tests/support/public-error-schema.ts |
| publicErrorForms | apps/mcp-server/tests/support/public-error-schema.ts |
| postCli | apps/mcp-server/tests/tenant-isolation.integration.test.ts |
| postMcp | apps/mcp-server/tests/tenant-isolation.integration.test.ts |
| runtimeCapability | apps/mcp-server/tests/tenant-isolation.integration.test.ts |
| runtimeOptions | apps/mcp-server/tests/tenant-isolation.integration.test.ts |
| runtimePrincipal | apps/mcp-server/tests/tenant-isolation.integration.test.ts |
| visibilityContext | apps/mcp-server/tests/tenant-isolation.integration.test.ts |
| connect | apps/mcp-server/tests/tool-error-boundary.pattern.test.ts |
| expectNoForeignText | apps/mcp-server/tests/tool-error-boundary.pattern.test.ts |
| runtimeServer | apps/mcp-server/tests/tool-error-boundary.pattern.test.ts |
| snapshot | apps/mcp-server/tests/tool-error-boundary.pattern.test.ts |
<!-- /techdoc:erzeugt -->


## Gebaut und geplant

| Fähigkeit | stand | Quelle |
|---|---|---|
| Kanonischer Werkzeugkatalog aus Operationsverträgen | gebaut | <!-- q: code:apps/mcp-server/src/runtime-tools.ts#createRuntimeToolCatalog; comvenio-ai-connector-02 --> |
| Öffentliche Werkzeuge ohne Login, Redaktion | gebaut | <!-- q: code:apps/mcp-server/src/public/redaction.ts#eventRecord; code:apps/mcp-server/src/public/redaction.ts#newsRecord; comvenio-ai-connector-06 --> |
| OAuth-Challenge mit Scopes, Lazy Auth | gebaut | <!-- q: code:apps/mcp-server/src/oauth-tool-challenge.ts#insufficientScopeToolResult; comvenio-ai-connector-03 --> |
| Rechte-Filter und Mandantentrennung | gebaut | <!-- q: code:apps/mcp-server/src/runtime-tools.ts#createRuntimeAccessPolicy; comvenio-ai-connector-04 --> |
| Fachwerkzeuge der acht Domänengruppen | gebaut | <!-- q: code:apps/mcp-server/src/domain-runtime.ts#registerFullDomainRuntime; comvenio-ai-connector-07; comvenio-ai-connector-13 --> |
| Vorschau, Bestätigung, Idempotenz | gebaut | <!-- q: code:apps/mcp-server/src/domain-state-store.ts#confirmationMatchHash; comvenio-ai-connector-14 --> |
| Widgets Event und Kalender, Mitglieder, Buchung und Objekt, News, Bestätigung | gebaut | <!-- q: code:apps/mcp-server/src/widget-runtime.ts#registerFullWidgetRuntime; comvenio-ai-connector-16; comvenio-ai-connector-20 --> |
| Jobs, Dateiquarantäne und -prüfung | gebaut | <!-- q: code:apps/mcp-server/src/job-file-tools.ts#registerJobFileTools; comvenio-ai-connector-15 --> |
| Beleg an eine Buchung per Hintergrundauftrag | gebaut | <!-- q: code:apps/mcp-server/src/jobs/finance-receipt-upload-executor.ts#FINANCE_RECEIPT_UPLOAD_EXECUTOR --> |
| Steuerprofil je Jahr und Steuerwerte (Teil von steuerprofil v1 § 7) | gebaut | <!-- q: code:apps/mcp-server/src/tools/finance/hub.ts#taxProfileBody; steuerprofil v1 §7 --> |
| Probelauf Zahlungstag der Stornos (steuerprofil v2.5 § H.2) | gebaut | <!-- q: code:apps/mcp-server/src/tools/finance/hub.ts#PAYMENT_DATE_PROBE_OUTPUT; steuerprofil v2.5 §H.2 --> |
| Kaufdatum in den Einkaufsaktionen | gebaut | <!-- q: code:apps/mcp-server/src/tools/supply-menu-shopping/schemas.ts#purchaseDay; einkauf-kaufdatum v1 --> |
| Hilfe-Werkzeug | gebaut | <!-- q: code:apps/mcp-server/src/help-tool.ts#registerHelpTool --> |
| Einreichung bei ChatGPT und im Claude-Connector-Verzeichnis | geplant | <!-- q: comvenio-ai-connector-21; comvenio-ai-connector-22 --> |
| Qualität, Datenschutz, Pilot und Release-Gates | geplant | <!-- q: comvenio-ai-connector-23 --> |
| Drei Ebenen, Club-Agent-API und ausführbarer Capability-Vertrag | geplant | <!-- q: comvenio-ai-connector-24 --> |
