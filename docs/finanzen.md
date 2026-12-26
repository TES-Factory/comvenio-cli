---
id: finanzen
kategorie: thema
domaenen: [finance]
stichwoerter: [finanzen, buchhaltung, jahresplan, budgetposten, buchung, cent, steuerprofil, umsatzsteuer, steuerwerte, zahlungstag]
---

# Vereins-Buchhaltung

## Wozu

Die Finanzbefehle decken die Vereins-Buchhaltung ab: den Jahresplan, die Budgetposten darunter und
die Buchungen an den Posten — damit Ausgaben und Einnahmen eines Vereinsjahres geplant, gebucht
und ausgewertet werden können.

## Voraussetzungen und Rechte

Anmeldung mit `comvenio login`; welche Actions dein Verein freigibt und welche Scopes sie
brauchen, zeigt `comvenio action list --json`. Für Agenten ist `--json` die verbindliche
Ausgabeform.

- Der Verein kommt aus der Anmeldung; `--club <club-id>` dient nur der Kontrolle und bricht ab,
  wenn er nicht der Verein der Anmeldung ist.

> **Nicht verwechseln:** `cai.booking.*` ist die Raumbuchung, `cai.sponsor.*` der lokale
> Sponsor. Mit der Buchhaltung hat beides nichts zu tun.

## Abläufe

### Gerät für die Finanzdaten koppeln (Datenhoheit)

Die Finanzdaten eines Vereins mit eingerichteter Verschlüsselung öffnen sich nur mit dem
Geräteschlüssel eines gekoppelten Geräts. Das CLI entsperrt vor jedem `comvenio finance`-Befehl
selbst; einmal koppeln genügt. Das eigene Gerät an- und abmelden darf jede Person mit einem
Finanzrecht, auch wer nur lesen darf (`view_finances`). Beides braucht den Scope `finance.write`;
eine Anmeldung nur mit Lese-Scopes reicht dafür nicht.

1. Gerät anmelden: `comvenio finance pair` (wahlweise `--label "<Name>"`, Action:
   `cai.finance.40.crypto`, Operation `device_register`). Der private Schlüssel entsteht auf
   diesem Rechner und liegt nur im Schlüsselbund des Betriebssystems — nie in einer Datei.
2. Zugang geben: Das tut ein Kassier oder der Vereinsadmin mit `comvenio finance grant` (siehe
   unten); der Vereinsadmin auch in der Web-App → Admin-Bereich → Datenhoheit → Verschlüsselung
   („Zugang", beim eigenen Gerät „Koppeln"). Diesen Bereich sieht nur der Vereinsadmin.
3. Stand ansehen: `comvenio finance key-status` (gekoppelt, Zugang, entsperrt bis).
4. Gerät abmelden: `comvenio finance unpair` (Operation `device_revoke`, löscht den Schlüssel
   aus dem Schlüsselbund). Die Abmeldung ist ein Schritt mit Bestätigung: Die Vorschau nennt das
   Gerät, der Befehl bestätigt sie selbst. Der Zugang endet damit in allen Vereinen, in denen das
   Gerät ihn hatte. Mit `--no-confirm` hält er an der Vorschau an; das
   Gerät bleibt dann angemeldet und der Schlüssel im Schlüsselbund. Über
   `comvenio action call cai.finance.40.crypto` antwortet `device_revoke` zuerst mit der Vorschau,
   die `comvenio action confirm` ausführt.

Einem wartenden Gerät Zugang geben (Kassier oder Vereinsadmin, mit dem eigenen gekoppelten
Gerät):

1. Wartende Geräte ansehen: `comvenio finance grant` (Person, Bezeichnung, Art, Kennung; Action
   `cai.finance.40.crypto`, Operation `waiting_devices`). Ein Gerät wartet, sobald es für diesen
   Verein angemeldet ist — ein Browser in der Web-App, eine App oder ein anderes CLI mit
   `comvenio finance pair`.
2. Zugang geben: `comvenio finance grant --device <Kennung>`. Das CLI öffnet den Vereinsschlüssel
   mit dem eigenen Gerät wie beim Entsperren, verpackt ihn für das Zielgerät im Format der Web-App
   und legt den Zugang an (Operation `grant_add`). Das ist ein Schritt mit Bestätigung: Die
   Vorschau nennt Person und Gerät (Bezeichnung, Art, angemeldet am), der Befehl bestätigt sie
   selbst; mit `--no-confirm` hält er an der Vorschau an. Steht das Gerät nicht in der Warteliste,
   endet die Vorschau mit `device_not_waiting`, und es wird nichts gesendet.
3. Der Vereinsschlüssel steht dabei nur im Speicher und wird danach überschrieben; weder er noch
   der verpackte Zugang erscheint in einer Ausgabe (auch nicht mit `--json`) oder in einer Datei.

Ob gegeben werden darf, entscheidet der Finanzdienst: Geben darf, wer Finanzen oder den Verein
verwaltet und entsperrt ist; die Person des Zielgeräts braucht ein Finanzrecht oder eine wirksame
Prüferzuweisung (`audit-assignment`). Ein Kassenprüfer gibt keinen Zugang weiter. Ablehnungen
(`grant_manage_required`, `target_has_no_finance_right`, `finance_locked`,
`club_encryption_not_set_up`) beendet der Befehl ohne zweiten Versuch;
[fehlerbilder.md](fehlerbilder.md) nennt den nächsten Schritt. `finance grant` gilt für den ganzen
Verein (kein `--department`) und nimmt keinen `--idempotency-key`: Jeder Lauf erzeugt einen neuen
Zugang.

Das CLI sperrt nach einem Befehl nicht wieder: Das würde die Browser-Sitzung derselben Person
beenden. Der Finanzdienst vergisst den Schlüssel nach 30 Minuten ohne Aktivität.

### Jahresplan führen

1. Pläne ansehen: `comvenio finance plan-list` (Action: `cai.finance.01.plan_list`).
2. Einzelnen Plan ansehen: `comvenio finance plan-show --year <jahr>` (Action:
   `cai.finance.02.plan_show`).
3. Plan anlegen: `comvenio finance plan-create --year <jahr> --capital <cent> --notes "<Text>"`
   (Action: `cai.finance.03.plan_create`).
4. Plan ändern: `comvenio finance plan-update --year <jahr> --capital <cent>` (Action:
   `cai.finance.04.plan_update`).
5. Jahr abschließen: `comvenio finance plan-close --year <jahr>` (Action:
   `cai.finance.05.plan_close`); bei offenen Posten zusätzlich `--force`. Danach weist der Dienst
   Änderungen an Positionen und Buchungen ab — auch das Stornieren einer automatischen Buchung.
6. Abgeschlossenes Jahr wieder öffnen: nur über den Comvenio-Support. Das Wiederöffnen verlangt
   eine Plattformrolle; `comvenio finance plan-reopen` bricht deshalb mit `USAGE_ERROR` ab, und es
   gibt keine Action dafür. Im Verein ein Support-Ticket (**Mein Bereich** → **Support**) mit Jahr
   und Begründung öffnen.
7. Plan in ein neues Jahr kopieren: `comvenio finance plan-copy <quelljahr> --year <zieljahr>`
   (Action: `cai.finance.07.plan_copy`). Wiederkehrende Posten werden von selbst übernommen;
   einmalige nur mit `--include-non-recurring` oder über eine Auswahl in `--positions`. Posten,
   deren Veranstaltung es im Zieljahr nicht gibt, meldet die Antwort unter `unlinked_positions` —
   die bleiben zu verknüpfen.

`--year <jahr>` ist Pflicht bei `plan-show`, `plan-create`, `plan-update`, `plan-close` und
`plan-copy`, bei `position-list`/`position-create` und bei `summary` — es gibt keinen
Vorgabewert. `plan-list` zeigt alle Jahre und braucht keins. `[id]` bezeichnet je nach Aktion die Positions- oder
Buchungs-ID, bei `plan-copy` das Quelljahr.

### Budgetposten führen

1. Posten ansehen: `comvenio finance position-list --year <jahr>`, wahlweise gefiltert mit
   `--department <department-id>` (Action: `cai.finance.08.position_list`).
2. Posten anlegen: `comvenio finance position-create --year <jahr> --name <Name> --category
   <Kategorie> --expense <cent>` (Action: `cai.finance.09.position_create`).
3. Einzelnen Posten ansehen: `comvenio finance position-show <position-id>` (Action:
   `cai.finance.10.position_show`).
4. Posten ändern: `comvenio finance position-update <position-id> --expense <cent>` (Action:
   `cai.finance.11.position_update`).
5. Posten löschen: `comvenio finance position-delete <position-id>` (Action:
   `cai.finance.12.position_delete`).
6. Einkaufsschätzung als Planwert übernehmen: `comvenio finance position-import-shopping
   <position-id>` (Action: `cai.finance.13.position_import_shopping`); ohne `--overwrite` bleibt
   ein bereits gesetzter Planwert stehen, die Antwort sagt unter `applied` und `reason`, ob
   übernommen wurde.

Für seltenere Felder (`position_number`, `context_type`, `context_id`, `parent_position_id`,
`recurring`, Vorjahreswerte) eine JSON-Datei angeben: `--file <payload.json>`; einzelne Optionen
überschreiben dabei einzelne Felder aus der Datei.

### Zusammenfassung ansehen

1. Je Plan: `comvenio finance summary --year <jahr>` (Action: `cai.finance.14.summary`,
   Teilaktion `total`).
2. Je Abteilung (eigener Endpunkt, kein Filter): `comvenio finance summary --year <jahr>
   --department <department-id>` (Teilaktion `by_department`).

### Buchungen führen

1. Buchungen eines Postens ansehen: `comvenio finance entry-list <position-id>`, wahlweise
   gefiltert mit `--source-type <quelle>` (von Hand erfasst, aus dem Einkauf, aus dem Sponsoring)
   (Action: `cai.finance.15.entry_list`).
2. Buchung anlegen: `comvenio finance entry-create <position-id> --description "<Text>" --expense
   <cent> --date <datum>` oder mit `--revenue <cent>` statt `--expense` (Action:
   `cai.finance.16.entry_create`). Eine Buchung ist Einnahme oder Ausgabe — nie beides, nie
   keines, und der Betrag ist größer als null; das wird vor dem Netzaufruf geprüft.
3. Einzelne Buchung ansehen: `comvenio finance entry-show <entry-id>` (Action:
   `cai.finance.17.entry_show`).
4. Buchung ändern: `comvenio finance entry-update <entry-id> --expense <cent>` (Action:
   `cai.finance.18.entry_update`).
5. Buchung freigeben: `comvenio finance entry-approve <entry-id>`, wahlweise mit `--notes
   "<Text>"` (Action: `cai.finance.20.entry_approve`).
6. Buchung löschen: `comvenio finance entry-delete <entry-id>` (Action:
   `cai.finance.19.entry_delete`).
7. Beleg an eine Buchung hängen: `comvenio action call cai.finance.41.receipt_upload --file
   <beleg.pdf> --input '{"entry_id":"<entry-id>"}'` (Action: `cai.finance.41.receipt_upload`).
   Erlaubt sind PDF, JPEG, PNG und WebP bis 20 MB. Das CLI lädt die Datei hoch, ein
   Hintergrundauftrag legt sie als Beleg des Jahresplans der Buchung ab und hängt sie an; die
   Antwort nennt Buchung und Datei. Die Buchung selbst ändert sich nicht, und das geht auch bei
   einer freigegebenen oder gesperrten Buchung. Ein angehängter Beleg wird nie ersetzt: Hat die
   Buchung schon einen, oder ist sie eine Stornobuchung, lehnt das CLI vor dem Hochladen ab.
   Nötig sind das Recht „Finanzen verwalten“ und die Scopes `finance.write`, `files.write` und
   `files.import`.
8. Beleg schon beim Anlegen einer Buchung: erst den Beleg für die Position hochladen,
   `comvenio action call cai.finance.41.receipt_upload --file <beleg.pdf> --input
   '{"position_id":"<position-id>"}'`. Der Beleg wird als Beleg des Jahresplans der Position
   abgelegt und an nichts angehängt; die Antwort nennt die Datei-ID und den nächsten Schritt.
   Dann die Buchung mit `cai.finance.25.entry_correction` anlegen: `operation: "entry_create"`,
   dieselbe `position_id`, in `data` `receipt_file_id` = Datei-ID (ohne Eigenbeleg-Begründung)
   und `money_account_id`, wo der Verein ein Geldkonto verlangt. Genau eines von `entry_id` und
   `position_id` angeben. Der Weg braucht ein CLI, dessen Build den Commit `6942324` enthält
   (`comvenio --version` zeigt `0.1.0+<datum>.<commit>`); ältere Fassungen melden nach dem Upload
   keine Datei-ID.

**Beträge sind Cent, immer ganze Zahlen.** 45,50 € sind `4550`. Wer `45.50` schreibt, meint Euro —
die CLI lehnt das ab, statt klaglos eine Buchung über 45 Cent anzulegen.

### Auslagen von Mitgliedern anerkennen und erstatten

Reicht ein Mitglied eine Auslage ein, liegt sie als Beleg im Belegeingang. Alle drei Schritte
gehören zu `cai.finance.25.entry_correction`, brauchen das vereinsweite Recht „Finanzen verwalten“
und gelten für den ganzen Verein (kein `--department`).

1. Beleg und Auslage finden: `comvenio finance beleg-liste`, dann `comvenio finance beleg-show
   <beleg-id>`. Die Antwort nennt unter `claim` die Auslage mit ihrer Kennung und das Mitglied
   (`member_id`). `has_bank_details` sagt, ob eine Bankverbindung hinterlegt ist; die IBAN selbst zeigt
   nur die Comvenio-App. Ohne `--status` zeigt die Liste nur Belege, über die noch niemand entschieden hat;
   anerkannte Auslagen, die noch auf ihr Geld warten, zeigt `comvenio finance beleg-liste --status APPROVED`.
2. Beleg erneut auswerten, wenn die erste Auswertung nichts Brauchbares ergab: `comvenio finance
   run entry receipt_analyze --input '{"scan_id": "…"}'`. Die KI liest die Datei im Hintergrund neu;
   gebucht wird nichts. Der Beleg steht zuerst auf `PROCESSING`, danach auf `PENDING_REVIEW` oder
   `ANALYSIS_FAILED`; den Stand zeigt `beleg-show`. Je Beleg gehen höchstens drei Auswertungen, die
   erste beim Hochladen zählt mit.
3. Auslage anerkennen: `comvenio finance run entry receipt_approve_claim --input '{"scan_id": "…",
   "amount_cents": 4550, "position_id": "…"}'`. Statt `position_id` nimmt `"create_event_position":
   true` die Hauptposition der Veranstaltung des Belegs; fehlt sie, legt der Dienst sie an. Wer
   weniger anerkennt als eingereicht, begründet es in `note` (10 bis 500 Zeichen); das Mitglied
   liest die Begründung, und die Vorschau zeigt sie im Wortlaut. `description` ersetzt den Titel der
   Auslage. Im Journal entsteht noch nichts. Liegt die Belegdatei schon fest in einem Haushaltsplan, lässt
   sich eine eingereichte Auslage nicht mehr anerkennen; dann mit `receipt_attach` eine Ausgabe über genau
   ihren Betrag zuordnen.
   Derselbe Aufruf berichtigt eine anerkannte Auslage, solange sie nicht erstattet ist: Die Vorschau
   nennt den bisherigen und den neuen Betrag. Ändert sich der Betrag, erhält das Mitglied einen Hinweis
   mit beiden Beträgen; ohne neue `note` entfällt die bisherige Begründung. Weniger als schon gebucht
   ist, lässt sich nicht anerkennen; genau dieser Betrag erledigt die Auslage.
4. Auslage erstatten: `comvenio finance run entry expense_claim_settle --input '{"claim_id": "…",
   "settlement_method": "CASH"}'`. `settlement_method` ist `CASH` (Kasse), `TRANSFER` (Bankkonto, nur
   mit hinterlegter Bankverbindung) oder `OTHER` (mit `money_account_id`). Ohne `money_account_id`
   zählt nur ein eigenes Geldkonto der Abteilung, zu der die Position gehört: bei `TRANSFER` ihr
   Standardkonto, bei `CASH` ihre einzige Kasse. Gibt es das nicht eindeutig, verlangt der Connector
   `money_account_id`; das Konto einer anderen Abteilung setzt er nie von selbst ein. Ohne
   `settled_on` gilt der heutige Tag, ohne `budget_position_id` die Position aus Schritt 3. `note` wird
   die Notiz der Buchung; die Vorschau zeigt sie im Wortlaut.
   Erstattet wird der offene Betrag: der anerkannte abzüglich der Buchungen, die schon zu dieser
   Auslage gehören. Die Vorschau nennt sie. Ist der offene Betrag nicht zu lesen oder nichts mehr
   offen (`claim_nothing_open`), gibt es keine Bestätigung.
5. Schritt 3 und 4 sind kritisch: `finance run` endet mit der Vorschau. Sie nennt Auslage, Betrag,
   Position, beim Erstatten auch Geldkonto und Tag, und was im Journal geschieht. Erst `comvenio
   action confirm …` führt den Schritt aus. Vorher liest der Connector den Stand erneut; hat er sich
   geändert, endet die Bestätigung mit `CONFLICT` und es ist eine neue Vorschau nötig. Ist es die eigene
   Auslage der angemeldeten Person, sagt es die Vorschau; entscheiden darf sie trotzdem.

**Eine Erstattung ist stehen geblieben (`receipt_action_pending`).** `beleg-show` zeigt sie unter
`pending_action` mit ihren Angaben. Nach etwa fünf Minuten Schritt 4 mit genau diesen Angaben wiederholen,
auch an einem späteren Tag: denselben Tag (`settled_on`) und dasselbe Geldkonto (`money_account_id`)
ausdrücklich angeben, die übrigen unverändert lassen.

**Vielleicht schon bezahlt (`claim_maybe_paid`).** Wurde eine Auszahlung der Auslage storniert und steht
seither im Journal der Abteilung eine Ausgabe, die zu keiner Auslage gehört, bucht der Dienst nicht. Die
Meldung nennt jede dieser Buchungen mit Nummer, Tag, Betrag und `entry_id`, auch wenn Betrag oder Text
nicht passen. Ob das Geld schon geflossen ist, beantwortet ein Mensch, nie ein Assistent:

- **Ja, bezahlt:** den Beleg an diese Buchung hängen: `comvenio finance run entry receipt_attach
  --input '{"scan_id": "…", "data": {"entry_id": "…"}}'`. Die Buchung bezahlt damit die Auslage, ganz
  oder zum Teil: Die Vorschau nennt ihren Betrag und was danach offen bleibt. Für diesen Betrag folgt
  keine Erstattung mehr, deshalb endet der Befehl mit der Vorschau; erst `comvenio action confirm …`
  hängt den Beleg an. Trägt die Buchung schon einen eigenen Beleg oder liegt sie in einem anderen
  Haushaltsplan, wird ihr nur die Auslage zugeordnet; die Buchung bleibt, wie sie ist. Liegt der Beleg
  der Auslage noch im Belegeingang, zieht er fest in den Haushaltsplan der Buchung um. Ist die Buchung
  der Auslage schon zugeordnet, sagt es die Meldung (`entry_pays_claim_already`), zu tun ist dann nichts.
  Eine Umbuchung zwischen Konten oder Abteilungen und eine Bestandskorrektur bezahlen keine Auslage
  (`entry_no_payout`).
  Ein Beleg des Vereins, der keine Auslage ist, wird wie bisher gleich angehängt. „Nicht anhängbar“ in
  der Meldung heißt: Die Buchung ist höher als der offene Betrag oder steht nicht auf einer Kasse oder
  einem Bankkonto.
- **Nein, etwas anderes:** Schritt 4 mit `"not_paid_by": ["<entry-id>"]` wiederholen (höchstens 1000).
  Die Vorschau stellt die Frage noch einmal und nennt jede Buchung mit Nummer, Tag und Betrag; erst die
  Bestätigung bucht. Passen nicht alle in den Satz, nennt er im CLI Anzahl und Summe, und jede einzelne
  steht in der Ausgabe in `preview_effects` unter `not_paid_by`. Ein KI-Assistent zeigt nur den Satz: Dort
  gibt es dann keine Bestätigung, und die Frage wird in der Comvenio-App beantwortet (Finanzen, „Belege“,
  Bereich „Offene Erstattungen“). Passen nicht alle Buchungen in die Meldung, nennt der nächste Versuch
  die übrigen; dafür alle bisher genannten in `not_paid_by` angeben.

**Comvenio zahlt nichts aus.** Das Erstatten verbucht die Auszahlung nur: Das Geld übergibt oder
überweist der Verein selbst. Im Journal entsteht eine Ausgabe mit eigener Nummer, die auf ihre
Freigabe wartet (`comvenio finance entry-approve <entry-id>`). Der Beleg gehört danach zu dieser
Buchung, und die Auslage ist erledigt. Wird die Buchung storniert, ist die Auslage wieder offen: Sie
lässt sich neu erstatten, bei falschem Betrag vorher mit `receipt_approve_claim` berichtigen.

**Der Beleg einer Auslage an einer weiteren Buchung.** Jede Ausgabe mit dem Beleg einer Auslage zählt
als ihre Auszahlung und darf nicht höher sein als das, was noch offen ist. Das gilt beim Buchen von Hand
(`entry-create`, `entry_create`), beim ungeplanten Buchen (`entry_create_unplanned`), wenn eine
bestehende Buchung den Beleg bekommt (`entry-update`, `receipt`), und bei einer Kreditrate
(`instalment_book`, Zins und Tilgung zusammen). Sonst lehnt der Dienst mit `claim_receipt_overbooked` ab
und bucht nichts. Eine andere Ausgabe braucht ihren eigenen Beleg. Solange die Auslage offen ist, liegt
ihr Beleg im Belegeingang; diese Wege enden dann mit `receipt_scan_open`, und zugeordnet wird er mit
`expense_claim_settle` oder `receipt_attach`. Dasselbe meldet ein abgelehnter Beleg: Er lässt sich nicht
mehr zuordnen, die Datei neu hochladen. Nur nach dem Storno einer Buchung mit diesem Beleg lässt
sich die Auslage auch von Hand (`entry-create`, `entry_create`) neu buchen, höchstens über das, was offen
ist (`amount_mismatch`).

**Eine erstattete Auslage berichtigen.** Ihr anerkannter Betrag bleibt fest, solange die Auszahlung
gebucht ist, und die Buchung lässt sich nicht über den offenen Betrag erhöhen (`amount_mismatch`). Der
Weg: die Buchung mit `reverse` stornieren, den Betrag mit `receipt_approve_claim` berichtigen, mit
`expense_claim_settle` neu erstatten. Wird die Buchung verkleinert, ist der Rest wieder offen. Lehnt
der Dienst ab, nennt die Meldung den Grund und was zu tun ist.

### Steuerprofil führen

Das Steuerprofil sagt, wie der Verein steuerlich aufgestellt ist, je Kalenderjahr. Ein Jahr ohne
eigenes Profil übernimmt das letzte frühere.

1. Profile ansehen: `comvenio finance run tax-profile list` (Action: `cai.finance.42.tax_profile`,
   Operation `list`).
2. Profil eines Jahres ansehen: `comvenio finance run tax-profile show --input '{"year": 2026}'`
   (Operation `show`). `stored: false` heißt: übernommen aus dem Jahr `source_year`; `year` ist
   immer das gefragte Jahr. Gibt es weder ein eigenes noch ein früheres Profil, endet der Befehl
   mit `NOT_FOUND` und dem Grund `tax_profile_missing`.
3. Profil anlegen oder ändern: `comvenio finance run tax-profile set --input @steuerprofil.json`
   (Operation `set`). Die Datei nennt die Pflichtfelder und, was sich ändern soll:

   ```json
   { "year": 2026, "legal_form": "EV", "nonprofit": true, "vat_regime": "REGULAR",
     "input_tax": "PARTIAL", "input_tax_share_bp": 2500, "filing_period": "QUARTER",
     "profit_method": "EUER" }
   ```

   Pflicht sind `legal_form`, `nonprofit`, `vat_regime`, `input_tax`, `filing_period` und
   `profit_method` (heute nur `EUER`). Anteile stehen in Basispunkten, 2500 sind 25 %. Ein
   weggelassenes freiwilliges Feld (`tax_number`, `vat_id`, `input_tax_share_bp`,
   `small_business_opt_out_since`) behält den Wert, der für dieses Jahr gespeichert ist; die
   Antwort nennt sie unter `kept_from_stored`. Nur ein ausdrückliches `null` leert ein Feld, etwa
   `"tax_number": null`. Passt ein gespeicherter Wert nicht mehr zur Änderung, lehnt `set` ab,
   statt ihn still zu leeren: ein Vorsteueranteil beim Wechsel weg von `PARTIAL`
   (`tax_profile_share_invalid`), ein Verzichtsjahr beim Wechsel weg von `REGULAR`
   (`tax_profile_opt_out_invalid`). Dann das Feld ausdrücklich auf `null` setzen. Hat das Jahr
   noch kein eigenes Profil, bleiben weggelassene Felder leer, auch wenn ein früheres Jahr sie
   belegt: Die Antwort nennt sie dann unter `not_carried_over` mit dem Jahr, aus dem sie stammen.
   Wer sie übernehmen will, schreibt sie in die Datei, und zwar aus den Originalunterlagen
   (Bescheid des Finanzamts, Bestätigung des Bundeszentralamts für Steuern), nicht aus der
   Anzeige: Die Antwort zeigt nur gekürzte Werte. Einen Wert in dieser gekürzten Form
   (`...` am Anfang, auch nach Leerzeichen) und einen leeren Wert lehnt `set` ab (`tax_profile_tax_number_invalid`,
   `tax_profile_vat_id_invalid`). Ein Verzichtsjahr vor 1900 ebenso (`tax_profile_opt_out_invalid`).
   Lässt sich das gespeicherte Profil des Jahres vor dem Schreiben nicht lesen oder nicht übernehmen,
   schreibt `set` nichts und endet mit `CONFLICT` (`tax_profile_read_failed` bzw.
   `tax_profile_stored_invalid`); die Meldung sagt dazu „Es wurde nichts geschrieben.“ Hat der Dienst geschrieben, die Antwort aber nicht lesbar
   geliefert, meldet `set` ein unbekanntes Ergebnis; derselbe Aufruf schreibt dann nicht noch
   einmal. Erst `show` aufrufen, dann entscheiden. `set` schreibt nur auf den Stand, den es gelesen
   hat: Hat inzwischen jemand anderes das Profil oder eine Angabe mit Wirkung auf das Jahr
   geändert, endet es mit `CONFLICT` (`tax_profile_revision_mismatch`), und nichts wird
   geschrieben; dann `show` aufrufen und neu entscheiden. Liefert der Dienst zum Profil keine
   gültige Fassungsmarke, schreibt `set` ebenfalls nichts (`tax_profile_mark_missing`).
4. Umsatzsteuer nachrechnen: `comvenio finance run tax-profile recalculate --input '{"year": 2026}'`
   (Operation `recalculate`). `set` rechnet nicht von selbst nach; seine Antwort trägt dann die
   Warnung `recalculate_needed`. Das Nachrechnen ist ein kritischer Schritt mit Vorschau und
   Bestätigung. Die Vorschau nennt das Jahr, das geltende Profil und sein Ursprungsjahr, die
   Besteuerung und den Vorsteuerabzug samt Anteil. Sie sagt auch: Gesperrte Buchungen werden
   übersprungen, die Bruttobeträge ändern sich nie, und ein Storno folgt seiner Buchung, auch wenn
   es in einem anderen Jahr gebucht ist. Der Dienst zählt vorab genau, ohne etwas zu ändern: Die
   Vorschau nennt, wie viele Buchungen neu berechnet werden, wie viele unverändert bleiben, wie
   viele gesperrt sind und wie viele Stornos in anderen Jahren folgen. Anders als andere
   kritische Schritte bestätigt der Befehl diese Vorschau nicht selbst: Er endet mit der Vorschau
   und nennt unter `next_step` den Befehl `comvenio action confirm …`, mit dem du sie bestätigst.
   Ändern sich das Profil oder Buchungen des Jahres zwischen Vorschau und Bestätigung, endet die
   Bestätigung mit `CONFLICT` (beim Dienst `tax_profile_revision_mismatch` bzw.
   `tax_recalculate_preview_stale`), und nichts wird nachgerechnet; dann eine neue Vorschau
   erstellen. Die Antwort zählt `recalculated`, `unchanged` und `locked_skipped`.
5. Steuerwerte ansehen: `comvenio finance run tax-values list --input '{"on": "2026-07-01"}'`
   (Action: `cai.finance.43.tax_values`): Steuersätze, Grenzen und Pauschalen mit Gültigkeit und
   Rechtsquelle, die am Tag gelten; ohne `on` alle Zeilen. Die Werte sind Gesetz, keine Daten des
   Vereins: Du brauchst eine Anmeldung mit Verein (`comvenio login`), aber kein Finanzrecht, und
   die Finanzdaten werden dafür nicht entsperrt.
6. Umsatzsteuer einer Buchung setzen: `comvenio finance run entry entry_vat --input
   '{"entry_id": "…", "vat_treatment": "TAXABLE", "vat_rate_bp": 1900, "reason": "Nachtrag"}'`
   (Action: `cai.finance.25.entry_correction`, Operation `entry_vat`). `vat_treatment` ist
   `NOT_TAXABLE` (nicht steuerbar), `EXEMPT` (steuerfrei), `TAXABLE` (steuerpflichtig) oder `null`
   (keine Angabe). `vat_rate_bp` ist der Steuersatz in Basispunkten, 1900 sind 19 %. Beide Felder
   gehören immer in die Eingabe, auch als `null`: Der Befehl ersetzt die ganze Angabe. Das geht,
   solange die Buchung offen und der Haushalt aktiv ist (sonst `entry_locked` bzw.
   `plan_read_only`). Ein Storno folgt seiner Buchung (`entry_reversal_fixed`).
7. Vorgabe am Budgetposten setzen: `comvenio finance run entry vat_default --input
   '{"position_id": "…", "vat_treatment": "EXEMPT", "vat_rate_bp": null, "input_tax_share_bp": null}'`
   (Operation `vat_default`). Sie gilt für neue Buchungen ohne eigene Angabe, bestehende ändern
   sich nicht. `input_tax_share_bp: null` heißt: Vorsteueranteil aus dem Steuerprofil. Nach dem
   Abschluss des Haushalts geht es nicht mehr (`plan_closed`, `plan_audited`).

Die Werte des Profils:

| Feld | Werte |
|---|---|
| `legal_form` | `EV`, `NEV`, `GMBH`, `GGMBH`, `UG`, `AG`, `EINZELUNTERNEHMEN`, `GBR`, `STIFTUNG`, `KDOER`, `SONSTIGE` |
| `vat_regime` | `REGULAR` (Regelbesteuerung), `SMALL_BUSINESS` (Kleinunternehmer, § 19 UStG), `EXEMPT_ONLY` (nur steuerfreie oder nicht steuerbare Umsätze) |
| `input_tax` | `FULL`, `NONE`, `PARTIAL` (dann `input_tax_share_bp` 1–9999) |
| `filing_period` | `MONTH`, `QUARTER`, `YEAR` |
| `small_business_opt_out_since` | Jahr des Verzichts auf § 19 UStG, nur bei `REGULAR` |
| `tax_number`, `vat_id` | Steuernummer (bis 32 Zeichen) und USt-IdNr. (zwei Buchstaben, dann 2–12 Buchstaben oder Ziffern) |

Steuernummer und USt-IdNr. zeigen `list`, `show` und `set` nur gekürzt: `...` und die letzten vier
Zeichen, bei vier oder weniger Zeichen nur `...`. Der Dienst speichert sie vollständig.

Lesen erlaubt „Finanzen sehen“, Schreiben und Nachrechnen „Finanzen verwalten“. Das Profil gehört
dem ganzen Verein; in einer Anmeldung für eine Abteilung wird es nicht angeboten, und eine
`department_id` in der Eingabe wie die Option `--department` lehnt die CLI ab. Die Warnung `small_business_option_binding`
heißt: Der Wechsel zurück zur Kleinunternehmerregelung liegt weniger als fünf Jahre nach dem
Verzicht; gespeichert wird trotzdem. Die Bindung steht seit dem 1.1.2025 in § 19 Abs. 3 Satz 3
UStG, für Jahre bis 2024 in § 19 Abs. 2 UStG in der bis zum 31.12.2024 geltenden Fassung.

### Zahlungstag der Stornos prüfen (Probelauf)

Eine Buchung trägt neben dem Buchungstag den Tag, an dem das Geld floss (Zahlungstag). Ein neues
Storno übernimmt den Zahlungstag seiner Buchung. Ältere Stornos tragen noch ihren eigenen
Buchungstag. Der Probelauf zeigt, was sich bei ihnen ändern würde, und ändert selbst nichts.

1. Probelauf lesen: `comvenio finance run payment-date-probe report --input '{"only_changed": true, "limit": 200}'`
   (Action: `cai.finance.45.payment_date_probe`, Operation `report`). Alle Angaben sind freiwillig:
   `money_account_id` oder `plan_id` grenzen auf ein Geldkonto bzw. einen Plan ein; `only_changed`
   (Vorgabe `true`) zeigt nur Paare, deren Tag sich ändern würde, und immer die, deren Buchung
   fehlt; `limit` (1–500, Vorgabe 200) und `after_reversal_entry_id` blättern.
2. Je Paar aus Buchung und Storno nennt die Antwort den alten und den neuen Tag, den Betrag, ob eine
   der beiden gesperrt ist, die Tage, an denen sich der Tagesendbestand des Kontos ändern würde
   (`balance_days`), die berührten Kassenberichte mit ihrer Wirkung (`TOTALS`, `OPENING`,
   `CLOSING`) und die Pläne, deren Übertrag sich ändern würde (`carry_over_plan_ids`). Fehlt die
   Buchung zum Storno, steht `original_missing: true` mit dem Grund (`NOT_FOUND` oder `DELETED`);
   einen neuen Tag gibt es dann nicht.
3. `sums` zählt über alle Paare der Auswahl, nicht nur die Seite. Gibt es weitere Seiten, steht unter
   `next_after_reversal_entry_id` der Wert für `after_reversal_entry_id` der nächsten Seite.

Der Probelauf braucht „Finanzen verwalten“; „Finanzen sehen“ reicht nicht, weil er alle Konten
und Pläne des Vereins liest. Er gehört dem ganzen Verein: In einer Anmeldung für eine Abteilung wird
er nicht angeboten, und `--department` lehnt die CLI ab. Ein unbekanntes oder fremdes Konto oder
ein solcher Plan endet mit `VALIDATION_FAILED` und dem Grund `payment_date_probe_filter_unknown`.
Mehr als 50 000 Paare in der Auswahl enden mit `payment_date_probe_too_large`; dann nach Konto oder
Plan eingrenzen.

### Zahlungstag, Zahlungstagsvermerke und Beleggruppen

Der Zahlungstag einer Buchung ist der Tag, an dem das Geld floss. Ohne Angabe nimmt der Dienst den
Buchungstag an (Herkunft `ASSUMED`). Beide Bereiche gehören dem ganzen Verein: In einer Anmeldung
für eine Abteilung werden sie nicht angeboten, und `--department` lehnt die CLI ab. Lesen erlaubt
„Finanzen sehen“, alles andere „Finanzen verwalten“.

1. Zahlungstag lesen: `comvenio finance run payment-date show --input '{"entry_id": "…"}'`
   (Action: `cai.finance.46.payment_date`). Die Antwort nennt Buchungs- und Zahlungstag, die
   Herkunft, ob der Tag unbestätigt ist, die Beleggruppe (`document_group_id`), Storno-Verweise und
   den Kopf der Vermerkskette (`head`); keine Freitexte, keine Personen.
2. Zahlungstag setzen: `comvenio finance run payment-date set --input '{"entry_id": "…", "payment_date": "2027-01-05"}'`.
   Die Herkunft wird danach `ENTERED` — dafür gibt es keinen Rückweg. Über den Jahreswechsel lehnt
   der Dienst mit `payment_date_crosses_year` ab; dann ist der Vermerk der Weg.
3. Vermerk anfügen: `comvenio finance run payment-date note --input '{"entry_id": "…", "kind": "DAY", "payment_date": "2027-01-05", "reason": "…"}'`.
   `kind` ist `DAY` (mit Tag), `CLARIFICATION` (ohne Tag) oder `WITHDRAWAL` (ohne Tag, mit
   `supersedes_id`). Ein Glied wird nie gelöscht; berichtigt wird nur durch ein Folgeglied mit
   `supersedes_id` = `head.id` aus `show`. Bei einem Stornopaar schreibt der Dienst an beiden
   Buchungen.
4. Beleggruppe lesen: `comvenio finance run document-group show --input '{"group_id": "…"}'`
   (Action: `cai.finance.47.document_group`). Eine Liste der Gruppen gibt es nicht; die Gruppe
   einer Buchung nennt `payment-date show`.
5. Gruppe anlegen und ändern: `create` (`money_account_id`, `payment_date`, `entry_ids`), `add`
   und `replace` (`entry_ids`, `confirm_payment_date`), `remove` (`entry_id`), `dissolve`
   (`reason`), `approve` (`note`), `reverse` (`reason`, `booking_date`) und `note` (wie oben, mit
   `supersedes_group_correction_id` = `group_correction_id` aus `show`). Je Aufruf höchstens 25
   Buchungen; mehr in Schritten mit `add`.

Jeder Schritt außer `show` und `remove` ist kritisch: `finance run` endet mit der Vorschau und
nennt unter `next_step` den Befehl `comvenio action confirm …`; erst die Bestätigung schreibt. Die
Vorschau nennt Tag, Herkunft und Kopf der Kette bzw. Zustand, Konto, Tag, Mitglieder mit Betrag
und Zahlung, bei einem Stornopaar oder einer stornierten Gruppe beide Seiten. Ändert sich der Stand
zwischen Vorschau und Bestätigung, endet die Bestätigung mit `CONFLICT`, und nichts wird
geschrieben; dann neu lesen und eine neue Vorschau erstellen. Passt eine Gruppe nicht vollständig
in die Vorschau (über 1.000 Zeichen), gibt es keine Bestätigung. Gründe und Freigabenotizen
bleiben im Verein: keine Namen Dritter, keine Gesundheits- oder Kontodaten.

**Vermerk in ein abgeschlossenes Jahr** (Vertrag finanz-fluss v1.4). Verschiebt ein Vermerk
(`payment-date note`, `document-group note`) Geld in ein abgeschlossenes Jahr, aus ihm heraus
oder innerhalb davon, verlangt der Dienst eine ausdrückliche Bestätigung. Die Vorschau fragt dazu
die Prüfroute des Dienstes (sie schreibt nichts) und stellt je berührtem Jahr einen Hinweis voran,
etwa „Achtung: Der Vermerk verschiebt 10,00 € (Bankkonto IBAN-Ende 2051) in das geprüfte Jahr 2022
(abgeschlossen am 21.12.2026, 2 von 2 Prüfbestätigungen).“ Abschlussbeleg und gespeicherte Exporte
bleiben unverändert. Verschiebt der Vermerk Geld in das Jahr oder aus ihm, zeigen live gerechnete
Werte und neue Exporte ihn als erklärte Abweichung, das Folgejahr als Überleitung. Verschiebt er
nur den Tag innerhalb des Jahres, ändern sich Kassenbuch und Tagesbestände des Jahres, und neue
Exporte des Jahres führen den Vermerk in `zahlungsvermerke.csv`; Jahressummen, Endbestände und das Folgejahr bleiben gleich. Die berührten Jahre stehen auch in den Angaben der
Vorschau (`preview_effects`: `closed_periods`, `closed_plan_ids`). Erst `comvenio action confirm`
sendet die Bestätigung (`confirmed_closed_plan_ids` aus der Vorschau); als Eingabe gibt es dieses
Feld nicht. Kennt der Dienst die Prüfroute noch nicht, schreibt die CLI keinen Vermerk
(`CONFLICT` mit `closed_period_check_missing`). Ändern sich die berührten Jahre zwischen Vorschau
und Bestätigung, wird nichts geschrieben (`CONFLICT` oder `closed_period_confirmation_required`);
dann eine neue Vorschau anfordern.

**Beleg, Kasse und Steuerhinweis** (Vertrag finanz-fluss v1.5). Verschiebt ein Vermerk Geld in ein
**geprüftes** Jahr oder aus ihm, braucht er einen Beleg (`receipt_file_id`, etwa den Kontoauszug);
ein Vermerk innerhalb des Jahres braucht keinen. Ein Vermerk darf das Kassenbuch eines
abgeschlossenen Jahres an keinem Tag neu oder tiefer unter null bringen. Und er darf einem von Hand
eingetragenen Anfangsbestand des Folgejahres nicht widersprechen (finanz-fluss v1.7), etwa weil das Konto
im abgeschlossenen Jahr des Zahlungstags noch keinen eigenen Stand hat oder dieses Jahr erst nach dem
Folgejahr erfasst wurde. Der Weg führt über dieses Jahr und die abgeschlossenen Jahre danach
(wiedereröffnen lassen, Anfangsbestand prüfen, Zahlungstag erfassen, der Reihe nach wieder
abschließen). Wiedereröffnen kann nur Comvenio; bitte den Support darum. Verhindert ein genehmigter Kassenbericht
das Wiedereröffnen oder den neuen Abschluss, bleibt der Zahlungstag, wie er ist. Alle drei Gründe meldet schon die
Vorschau: Sie bietet dann keine Bestätigung an, sendet nichts und nennt den Code
(`payment_day_in_closed_period`, `payment_date_receipt_required` oder `cash_negative`) mit einem Satz, etwa „Ein Vermerk, der Geld
in das geprüfte Jahr 2022 oder aus ihm verschiebt, braucht einen Beleg (receipt_file_id), etwa den
Kontoauszug. Nichts wurde geschrieben.“ Berührt ein erlaubter Vermerk eine Kasse, sagt die
Vorschau, dass sich die Tagesbestände im Kassenbuch des Jahres ändern und kein Tag unter null
fällt. Verschiebt er Geld in ein abgeschlossenes Jahr oder aus ihm, steht in der Vorschau der
bedingte Hinweis auf § 153 Abs. 1 AO (ggf. § 63 Abs. 3 AO) in Kurzform; den vollen Satz des
Finanzdienstes zeigen die Angaben der Vorschau (`preview_effects`, `tax_note`). Lehnt der Dienst
erst beim Bestätigen mit einem der drei Codes ab, hat sich der Stand seit der Vorschau geändert;
nichts wurde geschrieben, bitte eine neue Vorschau anfordern. Kennt der Finanzdienst diese
Prüfung noch nicht, schreibt die CLI keinen Vermerk, der ein abgeschlossenes Jahr berührt
(`CONFLICT`).

**Kurzform und Folgejahr** (Vertrag finanz-fluss v1.6 § 3, § 2.11). Der Satz der Bestätigung hat
höchstens 1.000 Zeichen. Ist die volle Form länger (mehrere Jahre oder Konten, Stornopaar, Gruppe),
zeigt die Vorschau die Kurzform: dieselben Hinweise je Jahr mit allen Beträgen, Konten, Jahren und
Prüfständen, kurze Schlusssätze und einen Satz zum Vorgang, etwa „Vorgang: Vermerk Tag zum
30.12.2022 an Buchung Nr. 101 (Ausgabe 10,00 €); Einzelheiten in effects.“ Eine Gruppe steht dort
als Anzahl mit Summe („mit 30 Mitgliedern (Summe …)“); jedes Mitglied mit Nummer und Betrag zeigen
die Angaben der Vorschau (`preview_effects`, Vertrag finance-payment-notes-cli v1.1). Gekürzt wird
nie durch Abschneiden: Gezeigt wird immer eine der beiden vollständig gebauten Formen. Passt auch
die Kurzform nicht, gibt es keine Bestätigung (`CONFLICT`, `closed_period_hint_too_long`); dann den
Vorgang in kleinere Schritte teilen. Ändert ein Vermerk über die Eröffnung auch den Endbestand eines
abgeschlossenen Folgejahres, nennt die Vorschau es mit „Achtung: Damit ändert sich die Eröffnung des
geprüften Jahres 2023 um -10,00 € (…)“ oder hängt „, Eröffnung …“ an den Hinweis des Jahres an;
bestätigt werden alle genannten Jahre.

**Storno ins abgeschlossene Jahr** (Vertrag finanz-fluss v1.6 § 2.10, § 4 Nr. 2, v1.7). Ein Storno folgt
dem Zahlungstag der Buchung. Ändert es dadurch den Endbestand eines abgeschlossenen Jahres gegenüber
dessen Abschluss, gilt derselbe Schutz wie für einen Vermerk: Die Vorschau von `cai.finance.25.entry_correction`
(`reverse`), `cai.finance.24.money_account` (`transfer_reverse`), `cai.finance.27.department_transfer`
(`reverse`) und `cai.finance.47.document_group` (`reverse`) fragt die Prüfroute des Finanzdienstes,
nennt das Jahr des Zahlungstags mit „Achtung: Das Storno ändert den Endbestand des geprüften Jahres 2022
um -10,00 € (…)“ und ein Folgejahr über die Eröffnung mit „Achtung: Damit ändert sich die Eröffnung
…“; erst `comvenio action confirm` sendet die bestätigten Jahre. Das gilt auch, wenn nur ein Folgejahr
betroffen ist, das nach einem Vermerk abgeschlossen wurde; der Hinweis nennt dann nur die Eröffnung.
Bei einem geprüften Jahr braucht das Storno einen Beleg: das neue Eingabefeld `receipt_file_id` der
vier Operationen. Kennt der Finanzdienst die Prüfroute noch nicht, läuft das Storno wie bisher; einen
mitgegebenen Beleg speichert er dann nicht am Storno, und die Vorschau sagt das vor der Bestätigung.
Dasselbe gilt für einen Beleg an einem Storno, das den Endbestand keines abgeschlossenen Jahres gegenüber
dessen Abschluss ändert: Der Finanzdienst speichert ihn nicht. `comvenio finance run` hält in allen diesen Fällen nach der Vorschau an und nennt unter `next_step` den Befehl
zur Bestätigung; ein Storno ohne abgeschlossenes Jahr bucht es in einem Schritt. Ein älteres CLI, das hier
nicht anhält, bekommt keine Bestätigung (`CONFLICT`, `cli_update_required`): das CLI aktualisieren.

Im Abgleich der Geldkonten (`cai.finance.24.money_account`, `reconciliation`) und im Ergebnis des
Plans (`cai.finance.28.plan_result`) erscheinen dazu `post_close_notes_cents`,
`period_post_close_notes_cents`, `difference_open_cents`, `unexplained_difference_cents` und
`deviates_unexplained`; die Überleitung (`reconciliation`) nennt an `explained_deviations[]`
`direction`, `entry_plan_id`, `closed_period_confirmed`, `moving_correction_id` und, am Eintrag eines
Stornos, `reversal_of_entry_id`. Den Grund
(`reason`) einer erklärten Abweichung gibt die CLI nicht aus, bei keiner Art; auf ihn verweist
`correction_id`.

### Anfangsbestand berichtigen (Bestandskorrektur)

War der Anfangsbestand eines Geldkontos falsch erfasst und ist er schon festgeschrieben, gleicht
eine eigene Korrekturbuchung „Anfangsbestand berichtigt“ den Fehler aus. Der erfasste Anfang
bleibt unverändert; die Korrektur steht mit Nachweis und Begründung im Journal und im Prüfexport
und zählt nicht als Einnahme oder Ausgabe des Jahres. Nur die Vereinsebene korrigiert (Kassier,
Vorstand mit „Finanzen verwalten“), keine Abteilung.

1. Systemposition holen (für den Beleg): `comvenio finance run money-account opening_correction_position --input '{"plan_id": "…"}'`.
   Die Antwort nennt `position_id` (und `created`). Den Kontoauszug, das Zählprotokoll oder den
   Vorjahresabschluss mit `cai.finance.41.receipt_upload` an diese Position (`position_id`) hochladen.
2. Korrektur buchen: `comvenio finance run money-account opening_correction --input '{"plan_id": "…", "account_id": "…", "data": {"amount_cents": -100000, "booking_date": "2023-01-01", "evidence_kind": "BANK_STATEMENT", "reason": "…", "receipt_file_id": "…", "found_on": "2026-12-21", "confirm_opening_error": true}}'`.
   `amount_cents` positiv erhöht den Bestand, negativ senkt ihn. `evidence_kind` ist
   `BANK_STATEMENT`, `CASH_COUNT`, `PRIOR_CLOSING` (je mit Datei) oder `OTHER` (Eigenbeleg).
   `reason` braucht 30 bis 1.000 Zeichen und nennt den falschen und den richtigen Wert.
3. Der Schritt ist kritisch: `finance run` endet mit der Vorschau. Sie nennt erfassten Anfang und
   Herkunft, bisherige Korrekturen, Betrag, Endbestand vorher und nachher, den frühesten zulässigen
   Buchungstag, je abgeschlossenem Folgejahr die Lücke vorher und nachher und ob der Stichtag passt,
   die Ablehnungsgründe des Dienstes und den Hinweis zur Zweckbindung und zu § 153 AO. Erst
   `comvenio action confirm …` bucht. Die Bestätigung sendet die Werte der Vorschau
   (`expected_corrections_cents`, `expected_end_balance_cents`, `expected_ledger_version`) und einen
   `Idempotency-Key`, der aus dem Idempotenzschlüssel des Aufrufs folgt (`--idempotency-key`; ohne
   Angabe erzeugt die CLI ihn je Vorschau und nennt ihn im `confirm`-Befehl). Die vollständigen Angaben
   der Vorschau (alle Folgejahre, Hinweise) stehen in `preview_effects`.
4. Kam nach der Bestätigung keine Antwort an: dieselbe Bestätigung lehnt der Connector ab
   (`CONFIRMATION_MISMATCH`). Den Aufruf aus Schritt 2 **mit demselben `--idempotency-key`** wiederholen
   und die neue Vorschau bestätigen. War die erste Korrektur gebucht, kommt deren Antwort zurück; ist
   ihr Ausgang unbekannt, bucht der Connector nicht noch einmal (`OUTCOME_UNKNOWN`); beim Dienst trägt
   jede Wiederholung denselben Schlüssel. Ein neuer Schlüssel ist eine neue Korrektur.

Ändert sich auf dem Konto zwischen Vorschau und Bestätigung etwas, endet sie mit
`correction_stale`; dann eine neue Vorschau erstellen. Fehlt eine Einnahme oder Ausgabe des Jahres,
ist das keine Bestandskorrektur: Sie wird als Buchung auf ihre Position nachgeholt. Storniert wird
eine Korrektur nur als Ganzes (`cai.finance.25.entry_correction` mit `reverse`).

### Kassenprüfung zuweisen

Wer die Vereinsfinanzen verwaltet, weist einem Mitglied oder einer Person ohne Konto (siehe
„Prüfer ohne Konto“) ein Haushaltsjahr zur Kassenprüfung zu, sieht die Zuweisungen und beendet
sie. Alle Schritte setzen das Recht „Finanzen verwalten“ voraus (auch das Lesen der Liste) und
gelten für den ganzen Verein, nicht für eine Abteilung. Die Kennung der Zuweisung steht hinter der
Operation (`… end <zuweisungs-id>`) oder als `assignment_id` in `--input`.

1. Zuweisungen lesen: `comvenio finance run audit-assignment list` (mit
   `--input '{"include_ended": true}'` auch beendete und abgelaufene). Die Zeile nennt Jahr und
   Bezeichnung des Plans, die Person, den letzten Tag mit Zugang (`valid_until`) und `active`.
   Dazu kommen `independent` und `not_independent_reason` (`FINANCE_RIGHT`: verwaltet Finanzen,
   `BOOKED`: hat im Plan gebucht oder freigegeben, `CLOSED`: hat abgeschlossen oder
   wiedereröffnet) und `notice_created_state` (Stand des Hinweises an die Person: `PENDING`,
   `QUEUED`, `FAILED`, `NOT_CONFIGURED`; `QUEUED` heißt angenommen, nicht zugestellt). Eine
   Zeile mit `independent: false` ruht: Die Person kann nicht bestätigen.
2. Auswahl: `comvenio finance run audit-assignment candidates --plan <plan-id>` nennt je aktivem
   Mitglied mit Konto `user_id`, `member_id`, `independent` und den Grund, ohne Namen und Rollen.
   Befangene Personen lehnt das Zuweisen ab (`audit_assignee_not_independent`).
3. Zuweisen: `comvenio finance run audit-assignment create --input '{"finance_plan_id": "…",
   "user_id": "…", "valid_until": "2027-03-31"}'`. Die Person muss Mitglied des Vereins sein, der
   Plan darf kein Entwurf sein, und der letzte Tag liegt frühestens heute und höchstens 12 Monate
   in der Zukunft. Je Person und Plan gibt es nur eine wirksame Zuweisung; mehr Zeit gibt
   `comvenio finance run audit-assignment extend <zuweisungs-id> --until 2027-06-30` (die Zuweisung
   bekommt dabei eine neue Kennung). `create` und `extend` nehmen den letzten Tag mit `--until`,
   `create` den Plan mit `--plan`. Der Befehl endet mit der Vorschau und nennt unter `next_step` den
   Befehl `comvenio action confirm …`; erst die Bestätigung schreibt. Die Vorschau rechnet
   `may_confirm` aus: ob die Person als unabhängig gilt und ob `valid_until` nach dem Ende des
   Zeitraums (`period_end`) des Plans liegt; sonst steht in `confirm_hints` der Grund und der Text
   sagt „kann die Person lesen, aber nicht bestätigen“. Bestätigen darf die Person erst nach
   dem Ende des Zeitraums. Ist etwas nicht lesbar, steht `may_confirm: null`. Die Antwort trägt
   `notice` (`QUEUED`, `FAILED`, `NOT_CONFIGURED`): Die Person bekommt einen Hinweis in Comvenio
   und per E-Mail.
4. Beenden: `comvenio finance run audit-assignment end --input '{"assignment_id": "…"}'`. Der
   Zugang der Person zum Jahr endet sofort und lebt nicht wieder auf. Bleibt ihr weder ein
   Finanzrecht noch eine andere Zuweisung, werden auch ihre Zugänge zu den verschlüsselten
   Finanzdaten des Vereins widerrufen. Auch hier trägt die Antwort `notice`.
5. Hinweis erneut senden: `comvenio finance run audit-assignment notice --input
   '{"assignment_id": "…"}'`, höchstens dreimal je Zuweisung (danach `audit_notice_limit`); eine
   beendete Zuweisung ergibt `audit_assignment_ended`. Der Hinweis ist kein Zugang.

#### Prüfer ohne Konto

Eine Person ohne Konto bei Comvenio prüft über einen Prüflink mit Code. Der Link geht per E-Mail an
sie; den Code gibst du ihr selbst, persönlich oder am Telefon. An einen verbundenen KI-Assistenten
gibt Comvenio den Code nicht heraus: Das Zuweisen einer Person ohne Konto und `reissue` gehen nur im
CLI und in der Web-App (`audit_link_code_cli_only`), alle anderen Schritte auch über den Assistenten.
Das schützt nicht, wenn ein KI-Agent das CLI auf deinem Rechner selbst bedient: Er sieht die Ausgabe
und damit den Code. Führe `create` und `reissue` dann selbst in einem eigenen Terminal aus.

1. Zuweisen: `comvenio finance run audit-assignment create --plan <plan-id> --name "Erika Muster"
   --email erika@example.org --appointment-basis "Mitgliederversammlung 14.03.2026, TOP 5" --until
   2027-03-31`. `--appointment-basis` nennt den Beschluss, mit dem die Person bestellt wurde (3 bis
   300 Zeichen). Der Befehl endet mit der Vorschau; sie nennt Name, Beschluss und Enddatum, nie die
   E-Mail-Adresse. Ob die Person unabhängig ist, prüft Comvenio erst beim Anlegen: `may_confirm`
   ist deshalb `null`, oder `false`, wenn sie schon wegen des Enddatums nicht bestätigen kann.
2. **Der Code erscheint genau einmal:** in der Antwort auf `comvenio action confirm …`, unter
   `link.code`. Er wird nirgends gespeichert; auch eine Wiederholung mit demselben Schlüssel nennt
   ihn nicht mehr. Notiere ihn und gib ihn nicht per E-Mail weiter. Ging er verloren:
   `comvenio finance run audit-assignment reissue <zuweisungs-id>`. Blieb die Antwort aus
   (`OUTCOME_UNKNOWN`), leg die Person nicht noch einmal an: erst mit `… list --kinds LINK` nachsehen,
   ob sie schon zugewiesen ist, dann `reissue`.
   `notice` sagt, ob die E-Mail mit dem Link hinausging: `QUEUED` heißt übergeben. Bei `FAILED` oder
   `NOT_CONFIGURED` hat die Person vermutlich keinen Link; `reissue` sendet einen neuen mit neuem Code.
3. Neu senden: `reissue` erzeugt einen neuen Link und einen neuen Code; der bisherige Link gilt
   sofort nicht mehr und offene Sitzungen enden. Der Befehl bestätigt selbst und zeigt den Code
   einmal. Das geht höchstens fünfmal je Zuweisung (danach `audit_link_reissue_limit`). `notice` gilt
   nur für Mitglieder mit Konto (`audit_link_use_reissue`).
4. Liste: `comvenio finance run audit-assignment list --kinds ACCOUNT,LINK`. Ohne `--kinds` stehen
   nur Zuweisungen an Mitglieder mit Konto darin. Eine Person ohne Konto hat `user_id: null`, dazu
   `auditor_name`, `auditor_email`, `appointment_basis`, den Stand des Links (`link.link_state`:
   `ISSUED` ausgestellt, `REDEEMED` geöffnet, `LOCKED` gesperrt, `EXPIRED`, `REVOKED`), des Geräts
   (`device_state`) und eine Zusammenfassung der Zugriffe.
5. Vier Augen: Führt der Verein verschlüsselte Finanzdaten, gibt eine zweite Person das Gerät frei,
   nicht wer den Code kennt. `four_eyes_possible` sagt, ob es eine solche Person gibt. Vor dem
   Anlegen steht dort `null` (oder `true`, wenn der Verein die Regel abgeschaltet hat), die Antwort
   nennt den genauen Wert. Steht in `hints` `FOUR_EYES_NOT_POSSIBLE`, gibt es keine zweite Person, die
   freigeben darf: Berechtige eine („Finanzen verwalten“ und eigener Zugang zum Finanzschlüssel) oder
   schalte die Regel ab (siehe unten). Das Gerät einer Person ohne Konto gibst du in der Web-App frei, weil dazu
   eine Erklärung gehört; `comvenio finance grant` geht dafür nicht.
6. Ein Gerät entfernen: `comvenio finance run audit-assignment device-remove <zuweisungs-id>
   <geräte-id>`. Es lässt sich nicht wieder freigeben; die Person meldet ein neues an. Die Kennung
   eines wartenden Geräts nennt `comvenio finance grant`, die eines freigegebenen `access-events`
   (Art `DEVICE_APPROVED`, sobald einzelne Zugriffe sichtbar sind). Solange die Kennung eines
   freigegebenen Geräts nicht sichtbar ist, entfernst du es in der Web-App.
7. Zugriffe ansehen: `… access-summary <zuweisungs-id>` zeigt die Zusammenfassung, `…
   access-events <zuweisungs-id> --kinds READ,BUNDLE` einzelne Zugriffe (mit `--input
   '{"limit": 100, "before": "…"}'` weiter zurück). Solange die Prüfung läuft, hält Comvenio die
   einzelnen Zugriffe zurück (`detail_visible: false`), wenn der Verein das nicht anders einstellt.
   Beides gibt es auch für Mitglieder mit Konto. Nach der Aufbewahrungsfrist löscht Comvenio die
   einzelnen Zugriffe: Dann nennt `purged_at` den Tag, und `redeem_count` ist leer (`null`), nicht 0.

Steht für denselben Plan schon eine Person mit ähnlichem Namen, lehnt Comvenio mit
`audit_auditor_name_similar` ab und nennt den ähnlichen Namen. Sieh erst mit `… list --kinds
ACCOUNT,LINK` nach: Ist es dieselbe Person, etwa aus einem Versuch, dessen Antwort ausblieb, leg sie
nicht noch einmal an, sondern nutze `extend` oder `reissue`. Nur für eine andere Person wiederholst du
den Befehl mit `--confirm-similar-name`.

Drei Einstellungen des Vereins gehören dazu (`comvenio finance run settings show`, ändern mit
`comvenio finance run settings update --input '{"data": {"audit_person_retention_years": 3}}'`):
`audit_link_four_eyes` (Vier-Augen-Freigabe des Geräts), `audit_access_detail_visibility`
(`AFTER_END` oder `ALWAYS`: ab wann einzelne Zugriffe sichtbar sind) und
`audit_person_retention_years` (1 bis 10 Jahre bis zum Löschen der Angaben zur Person). Das
Vier-Augen-Prinzip schaltet `update` nur ein. Abschalten ist ein eigener Schritt mit Bestätigung:
`comvenio action call cai.finance.23.settings --input '{"operation":"four_eyes_off"}'` zeigt die
Folgen und endet mit der Vorschau. Nimm dafür nicht `finance run`: Eine ältere Fassung des CLI
bestätigt den Schritt dort sofort selbst. Kennt
Comvenio ein gesendetes Feld noch nicht, meldet der Befehl „Feld nicht übernommen“
(`FIELD_NOT_SAVED`). Den Prüflink selbst öffnet die Person im Browser; im CLI gibt es dafür keinen
Zugang.

**`has_finance_right`:** `true` heißt, die Person hat daneben ein Finanzrecht (im ganzen Verein
oder an einer Abteilung). Die Zuweisung begrenzt sie dann nicht: Sie sieht weiter, was dieses
Recht erlaubt. Die Ausgabe sagt es zusätzlich in `finance_right_note`. Wer wirklich nur ein Jahr
sehen soll, braucht ein Konto ohne Finanzrolle. Die Prüferansicht selbst (`GET mine`) ist nicht
Teil des CLI.

Bleibt die Zuweisung aus, nennt der Befehl den Grund als Code: `audit_plan_is_draft` (Plan im
Entwurf), `audit_assignment_exists` (es gibt schon eine wirksame; `extend` gibt mehr Zeit, `reissue`
einen neuen Link mit Code), `audit_evidence_pending` (der
Nachweis der Umstellung auf den Zahlungstag fehlt noch; er entsteht, wenn eine Person mit
Schreibrecht die Finanzdaten entsperrt),
`audit_assignment_ended` (schon beendet oder abgelaufen), `audit_assignment_date_invalid` (letzter
Tag außerhalb der Grenzen), `audit_assignee_not_member` (die Person ist kein Mitglied) und
`audit_assignee_not_independent` (die Person hat Finanzrecht, gebucht oder abgeschlossen; der
Grund steht in der Meldung).

Das Kennzeichen „Haushaltsjahr geprüft“ setzt nur noch, wer eine wirksame, unabhängige
Zuweisung für den Plan hat (`audit_label_assignee_only`, 403, bei `plan-period audit_label_set`
und `finance pruefung --kennzeichnen`), und erst nach dem Ende des Zeitraums
(`plan_period_not_ended`, 409). Zum Bestätigen gehört die Erklärung der eigenen Unabhängigkeit, und
die gibt die Person nur in der Web-App ab: Im CLI endet der Schritt auch für sie mit
`audit_independence_declaration_required` (422). Jede Person bestätigt für sich; der Plan gilt als
geprüft, wenn die Zahl der Bestätigungen die Einstellung des Vereins erreicht.

### Umsatzsteuer: Klärfälle, Erklärungen und Aufteilungsschlüssel

Drei Bereiche gehören zum Steuerprofil des Vereins und gelten für den ganzen Verein, nicht für eine
Abteilung (`--department` ist hier nicht zulässig). Lesen setzt „Finanzen sehen“ voraus, Schreiben
„Finanzen verwalten“. Bei Änderungen am Steuerprofil gilt danach: Jahre, die diese Angaben nutzen,
ändern ihre Fassungsmarke; mit `comvenio finance run tax-profile show` neu lesen, bevor ein
bedingtes `set` folgt.

**Klärfälle** (`comvenio finance run tax-clarification …`, Action `cai.finance.49.tax_clarification`):
Den Fall legt der Dienst an, wenn das Steuerprofil etwas offen lässt (nicht bestätigtes Regime,
unklare Erklärung, Gründungsjahr ohne Bescheid, Berichtigung nach § 15a). Anlegen und Löschen gibt
es nicht.

1. Fälle lesen: `list`, mit `--input '{"period": "2026", "status": "OPEN"}'` gefiltert (`period` als
   `JJJJ` oder `JJJJ-MM`, `status` `OPEN`, `RESOLVED_IN_HUB`, `RESOLVED_EXTERNALLY` oder
   `NOT_APPLICABLE`). Einen Fall zeigt `show --input '{"clarification_id": "…"}'`, seine Fassungen
   `versions` (setzt entsperrte Finanzdaten voraus; das CLI entsperrt vorher selbst). Die Person,
   die erledigt hat, nennt die Ausgabe nicht.
2. Von Hand erledigen: nur `DECLARATION_UNRESOLVED` und `FOUNDER_FILING`; alle anderen Arten
   erledigt der Dienst, sobald die Daten stimmen (`clarification_resolved_by_source`).
   `resolve --input '{"clarification_id": "…", "seen_revision": 3, "status": "RESOLVED_EXTERNALLY",
   "resolution_reference": "Bescheid vom 12.12.", "reason": "…"}'` (`status` auch
   `NOT_APPLICABLE`; mit `RESOLVED_EXTERNALLY` ist die Referenz Pflicht; `evidence_file_id` ist
   optional). `seen_revision` ist die `revision` des Falls, die du gesehen hast; ein veralteter
   Stand endet mit `clarification_stale`, dann neu lesen. Der Befehl endet mit der Vorschau und
   nennt unter `next_step` den Befehl `comvenio action confirm …`. Die Ursache in den Daten besteht
   weiter, ebenso der Konflikt im Steuerprofil.
3. Wieder öffnen: `reopen --input '{"clarification_id": "…", "seen_revision": 4, "reason": "…"}'`,
   nur für von Hand erledigte Fälle, deren Ursache noch besteht.

**Erklärungen gegenüber dem Finanzamt** (`comvenio finance run tax-declaration …`, Action
`cai.finance.50.tax_declaration`): Verzicht auf die Kleinunternehmerregel, Gestattung der
Ist-Versteuerung, Bescheid zum Abgabezeitraum, § 23a-Wahl und weitere (Arten und Fristen: Vertrag
steuerprofil v2 § 5).

1. `list` und `show --input '{"declaration_id": "…"}'`: Die Ausgabe nennt den abgeleiteten Status
   (`status.value`, bei Konflikten mit den Gründen in `status.reasons`), den Stichtag `decisive_on`
   und die Bindung `binding_until`. Das Aktenzeichen steht nur gekürzt (`...0123`).
2. Anlegen: `create --input '{"kind": "SMALL_BUSINESS_WAIVER", "effective_from": "2027-01-01",
   "declared_on": "2026-12-10", "note": "…"}'`. Pflicht sind `kind` und `effective_from`; je nach Art
   `ordered_period` (`MONTH` oder `QUARTER`), `ground` oder `revokes_id`. Jede Änderung schreibt das
   Profilprotokoll und erhöht die Fassung der berührten Jahre. Eine verspätete oder überschneidende
   Erklärung wird gespeichert; ihr Status ist dann `UNCONFIRMED` bzw. `OVERLAP` und ergibt einen
   Klärfall.
3. Ändern: `update --input '{"declaration_id": "…", "note": "…"}'`. Der Dienst ersetzt die ganze
   Erklärung; das CLI liest die gespeicherte vorher und übernimmt, was du nicht nennst. `null` leert
   ein Feld ausdrücklich. Wechselt `kind`, werden `ordered_period`, `ground` und `revokes_id` der
   alten Art geleert.
4. Löschen: `delete --input '{"declaration_id": "…"}'`. Der Befehl bestätigt die Vorschau selbst. Die
   Wirkung der Erklärung entfällt für alle Jahre, auf die sie zielte; nennt sie ein Widerruf, lehnt
   der Dienst ab (`tax_declaration_referenced`).

**Aufteilungsschlüssel der Vorsteuer** (`comvenio finance run input-tax-key …`, Action
`cai.finance.51.input_tax_key`): der Anteil der Vorsteuer, der abgezogen werden darf, wenn eine
Ausgabe nicht ganz für steuerpflichtige Umsätze dient (§ 15 Abs. 4 UStG).

1. `list` (mit `--input '{"year": 2026}'` für ein Jahr), `show --input '{"key_id": "…"}'` und
   `turnover_suggestion --input '{"key_id": "…"}'` (liefert vorerst nur `value: null` mit der
   Basis `RULE_PENDING_ADVISOR`). `in_use` zeigt, ob ein Steuerprofil den Schlüssel nutzt.
2. Anlegen: `create --input '{"year": 2026, "name": "Vereinsheim", "method": "FLOOR_AREA",
   "area_total_m2": 100, "area_deductible_m2": 40, "reason": "Fläche nach Plan"}'`. Methoden:
   `TURNOVER_KEY` (Anteil `share_bp` in vollen Prozent, 0 bis 10000), `FLOOR_AREA` (beide Flächen
   Pflicht; der Dienst leitet den Anteil ab und sendet ihn nie mit; `reason` Pflicht) und
   `OTHER_ECONOMIC` (`share_bp` und `reason` Pflicht). Der Name ist je Verein und Jahr einmalig.
3. Ändern: `update --input '{"key_id": "…", "name": "…"}'`. Wie bei den Erklärungen übernimmt das CLI,
   was du nicht nennst; ein Wechsel der Methode lässt Anteil und Flächen der alten Methode weg.
4. Abstimmen: `finalize --input '{"key_id": "…", "share_bp": 4800}'` legt den Endanteil der
   Jahresabstimmung fest. Danach ist der Schlüssel unveränderlich (`input_tax_key_final`). Der Befehl
   endet mit der Vorschau und nennt `comvenio action confirm …`.
5. Löschen: `delete --input '{"key_id": "…"}'`; ein Schlüssel, den ein Steuerprofil als Standard
   nennt, bleibt (`input_tax_key_in_use`).

Die Gründe einer Ablehnung stehen als Code in der Fehlermeldung: bei den Klärfällen
`clarification_status_invalid`, `clarification_reason_required`, `clarification_resolution_incomplete`,
`clarification_evidence_invalid`, `clarification_transition_invalid`, `clarification_stale`; bei den
Erklärungen `tax_declaration_kind_invalid`, `tax_declaration_effective_invalid`,
`tax_declaration_field_required`, `tax_declaration_revokes_nothing`; bei den Schlüsseln
`input_tax_key_method_invalid`, `input_tax_key_share_invalid`, `input_tax_key_area_invalid`,
`input_tax_key_reason_required`, `input_tax_key_name_taken`, `input_tax_key_year_invalid`.

### Was hier (noch) nicht geht

| Bereich | Lage |
|---|---|
| Dashboard, Kassenbericht, Steuerbericht | vorhanden, folgt hier später |
| Event-Finanzen, Einkaufs-Brücke, Sponsoring-Deal | lesend vorhanden, folgt hier später |
| Investitionsplanung, Förderquellen, Szenarien | vorhanden, hier bewusst nicht vorgesehen |
| Stripe: Connect, Rechnungen, Auszahlungen, Abos | vorhanden, hier bewusst nicht vorgesehen |
| Beiträge, Spenden, Vereinsrechnungen, Kontenrahmen | noch nicht umgesetzt — es gibt dort nichts zu bedienen |

## Beispiele

```bash
comvenio finance plan-create --year 2026 --capital 500000 --notes "Haushalt 2026"
comvenio finance plan-close --year 2026 --force --notes "Jahresabschluss"
comvenio finance plan-copy 2025 --year 2026 --include-non-recurring
comvenio finance position-create --year 2026 --name Sommerfest --category Feste --expense 120000
comvenio finance entry-create <position-id> --description "Getränke" --expense 4550 --date 2026-07-01
comvenio finance entry-approve <entry-id> --notes "Beleg liegt vor"
comvenio finance summary --year 2026 --department <department-id>
comvenio finance pruefung --year 2025 --out pruefung-2025
```

`--idempotency-key <uuid>` hält einen Schreibschritt fest: Wer denselben Aufruf mit demselben
Schlüssel wiederholt, bekommt 24 Stunden lang das erste Ergebnis statt einer zweiten Wirkung.
Den Schlüssel nehmen `finance run` und die Kurzbefehle (etwa `entry-create`, `beleg-buchen`). `pair`,
`unpair`, `key-status`, `grant`, `belege` und `pruefung` lehnen ihn ab, bevor etwas gesendet wird.

## Begriffe und Zusammenhänge

- **Jahresplan** — der Haushalt eines Vereinsjahres, angesprochen über `--year <jahr>`. Er trägt
  das verfügbare Kapital (`--capital`) und alle Budgetposten des Jahres. Ein Plan ist offen oder
  abgeschlossen; abgeschlossen nimmt er keine Änderungen an Posten und Buchungen mehr an.
- **Budgetposten** (Position) — eine geplante Einnahme oder Ausgabe innerhalb eines Jahresplans,
  etwa „Sommerfest“ in der Kategorie „Feste“. Der Planwert steht am Posten; was tatsächlich
  geflossen ist, zeigen die Buchungen daran.
- **Buchung** (Eintrag) — ein tatsächlicher Geldfluss an genau einem Budgetposten: Einnahme oder
  Ausgabe, nie beides. Eine Buchung hängt immer an einem Posten, nie direkt am Jahresplan.
- **Freigabe** — die Bestätigung einer Buchung durch eine berechtigte Person
  (`entry-approve`). Freigegebene Buchungen gelten als geprüft; Korrekturen laufen danach über
  einen Storno statt über eine stille Änderung.
- **Abteilung** (`department_id`) — ordnet Posten und Zusammenfassungen einem Teil des Vereins
  zu, etwa der Fußballabteilung. Ohne Abteilung gilt der Posten für den Gesamtverein;
  `summary --department` wertet nur diese Abteilung aus.
- **Cent-Beträge** — jeder Betrag ist eine ganze Zahl in Cent: `4550` sind 45,50 €. Kapital,
  Planwerte und Buchungen verwenden dieselbe Einheit.
- **Wiederkehrender Posten** — ein Posten, den `plan-copy` in das nächste Jahr von selbst
  übernimmt; einmalige Posten nur auf Wunsch.

Zusammenhang: Jahresplan → Budgetposten → Buchungen. Die Zusammenfassung (`summary`) fasst die
Posten eines Jahres zusammen, für den ganzen Plan oder je Abteilung.

## Häufige Fragen

**Hat die Raumbuchung (`cai.booking`) etwas mit der Buchhaltung zu tun?**
Nein. `cai.booking.*` reserviert Räume und Objekte; eine Buchung in der Buchhaltung ist ein
Geldfluss an einem Budgetposten und läuft über `comvenio finance entry-*`.

**Ist ein Sponsor (`cai.sponsor`) dasselbe wie eine Einnahme-Buchung?**
Nein. `cai.sponsor.*` pflegt die Sponsoren des Vereins. Geld eines Sponsors erscheint in der
Buchhaltung erst als Buchung an einem Posten — erkennbar an der Quelle Sponsoring
(`entry-list --source-type`).

**Warum lässt sich ein abgeschlossenes Jahr nicht mehr ändern?**
Der Abschluss (`plan-close`) friert Posten und Buchungen des Jahres ein, damit der Stand, über den
berichtet wurde, nicht nachträglich wandert. Jede Änderung endet mit `CONFLICT`. Wieder öffnen
kann das Jahr nur der Comvenio-Support (Plattformrolle); `plan-reopen` bricht im CLI mit
`USAGE_ERROR` ab. Für eine Nachtragsbuchung ein Support-Ticket mit Jahr und Begründung öffnen.

**Warum lehnt die CLI `45.50` ab?**
Beträge sind Cent. `45.50` sieht nach Euro aus; statt stillschweigend 45 Cent zu buchen, bricht die
CLI mit `USAGE_ERROR` ab. Richtig ist `4550`.

**Warum verlangen manche Plan- und Postenbefehle `--year`?**
Ein Verein führt mehrere Jahrespläne nebeneinander, und es gibt keinen Vorgabewert — so landet ein
Posten nie versehentlich im falschen Jahr. `--year` brauchen die Befehle, die ein Jahr ansprechen:
`plan-show`, `plan-create`, `plan-update`, `plan-close`, `plan-copy`, `position-list`,
`position-create` und `summary`. `plan-list` zeigt alle Jahre; Buchungen (`entry-*`) und einzelne
Posten (`position-show`, `position-update`, `position-delete`, `position-import-shopping`) hängen
an ihrer Kennung. Sie alle brauchen kein Jahr. `plan-reopen` bricht unabhängig davon ab (siehe oben).

## So geht's in der Web-App

<!-- gen:docs web-app -->

### Bereich als Sicht — Knoten im eigenen Zeitraum, Zeitraum der Abteilung, Buchen mit Budget, Kontofreigabe und Journal mit Budget

Zweck: Wie steht eine Abteilung in ihrem eigenen Zeitraum — und worauf lief jede Buchung?

- Klick auf „<Fenster des Zeitraums>“ oder „Haushaltsjahr <Jahr>“ im Kopf → Die Ansicht wechselt zwischen dem Fenster des Zeitraums und dem Haushaltsjahr; vorgewählt ist das laufende Fenster des Zeitraums.
- Auswahl eines anderen Fensters im Feld „Zeitraum“ neben dem Umschalter → Die Ansicht zeigt das gewählte Fenster (z. B. App-Jahr 2025/26).
- Klick auf „Posten“ im Kopf der Sicht → Der Dialog für einen Posten im Fenster öffnet sich.
- Klick auf „Posten speichern“ im Dialog → Je berührtem Haushalt entsteht ein Teil mit dem Monatsanteil; neu oder beim Bearbeiten werden alle Teile gemeinsam geändert.
- Klick auf „Rahmen setzen“ bzw. „Rahmen ändern“ im Kopf der Sicht → Der Rahmen-Dialog des Fensters öffnet sich (Anatomie wie der Saisonrahmen-Dialog). (führt zu: Dialog Rahmen des Fensters)
- Klick auf „Rahmen speichern“ im Rahmen-Dialog des Fensters → Der Rahmen des Knotens im Fenster wird gesetzt, als neue Version.
- Klick auf „Abrechnung“ im Kopf der Sicht → Die Abrechnung des Knotens im Fenster öffnet sich (Anatomie C3 der Organigramm-Spezifikation, dazu Ergebnis und Rahmenvorschlag). (führt zu: Abrechnung des Fensters)
- Klick auf „Weitere Aktionen“ › „Zeitraum der Abteilung“ → Der Zeitraum-Dialog öffnet sich.
- Klick auf „Zeitraum speichern“ im Zeitraum-Dialog → Der Zeitraum der Abteilung wird gesetzt und gilt für ihre Unterknoten.
- Klick auf „Haushalt <Jahr> als Entwurf anlegen“ am Hinweis auf den fehlenden Haushalt oder im Posten-Dialog → Der Folgehaushalt entsteht als Entwurf aus dem jüngsten Vereinsplan.
- Klick auf „Erneut laden“ im Zustand error → Der Sichtbaum wird erneut abgefragt.
- Klick auf „Organigramm“ in der Brotkrume → Das Organigramm erscheint wieder. (führt zu: zurück (Organigramm))
- Klick auf „Buchen“ im Dialog → Die Buchung entsteht im Haushalt auf dem gewählten Posten; bei „ungeplant“ auf dem Posten „Ungeplant · <Rubrik>“, der bei Bedarf entsteht.
- Klick auf „Knoten freigeben“, Wahl des Knotens und „Freigeben“ → Der Knoten und sein Teilbaum dürfen ab jetzt auf dieses Konto buchen.
- Klick auf „Zurücknehmen“ an einer Freigabe und Bestätigen in der Zeile → Der Knoten darf ab jetzt nicht mehr auf dieses Konto buchen; bestehende Buchungen bleiben.
- Wahl von „ungeplant“ im Filter des Journals → Das Journal zeigt nur Buchungen auf Posten „Ungeplant“.
- Klick auf die Budget-Angabe einer Zeile → Die Section Budgetplanung öffnet den Knoten der Buchung in seiner Sicht (Zeitraum oder Haushalt).

### Bereichsbudget

Zweck: Wie steht der Bereich im Zeitraum, was bleibt am Ende, wer trägt was, und was wurde beschlossen?

- Auswahl von Tag und Monat „Finanzjahr beginnt am“ → setzt den Beginn des Finanzjahrs des Vereins
- Auswahl von Tag und Monat „Saisonjahr beginnt am“ → setzt den Beginn des Saisonjahrs des Vereins
- Klick auf „Speichern“ → speichert Beginn von Finanz- und Saisonjahr für den Verein
- Klick auf „Abbrechen“ oder Schließen → verwirft die Änderungen

### Buchhaltungs-Tab — Event-Verknüpfung

Zweck: Zu welchem Event gehört dieser Posten, stimmt das, und wie bringe ich es in Ordnung?

- Klick auf „Zur Position“ an einer Positionszeile des Streifens → öffnet genau diese Position im Jahr ihres Plans — eine Leaf-Position mit ihrer Leaf-Ansicht, einen Elternposten mit seiner Teilposten-Tabelle; gesammelte Planwert-Änderungen werden vorher gesendet
- Klick auf „Erneut prüfen“ → fragt die Konfliktliste noch einmal an
- Klick auf „Erneut laden“ neben „Event: Name nicht abrufbar“ → fragt die Eventauswahl des Vereins noch einmal an
- Klick auf „Aus Einkaufsliste übernehmen“ → öffnet den bestehenden Einkaufslisten-Dialog (Vereins-Buchhaltung 09 §4.5)
- Klick auf „Verknüpfen“ (seit 04 für alle vier Arten) → öffnet die Auswahl von Event und Rolle für eine EVENT-Position oder einen EVENT-Elternposten ohne Event
- Klick auf „Verknüpfung ändern“ → öffnet die Auswahl mit dem aktuellen Event und der aktuellen Rolle, um umzuhängen oder die Rolle zu wechseln
- Klick auf „Verknüpfung lösen“ → fragt vor dem Lösen der Verknüpfung nach; der Klick selbst ändert nichts
- Klick auf „Zur Hauptposition (Plan <Jahr>)“ → öffnet die Hauptposition desselben Events im Jahr ihres Plans; gesammelte Planwert-Änderungen werden vorher gesendet
- Klick auf „Erneut laden“ im Hinweis zum Vorverkauf → fragt die Verknüpfungen des Events noch einmal an
- Umschalter „Event · Objekt · Raum · Gebäude“ oben im Dialog → lädt die Auswahl der gewählten Art; Rolle und Plan-Markierung erscheinen nur bei Event
- Eingabe und Auswahl im Feld „Event“ (Suche über den Titel) → bestimmt das Event, mit dem die Position verknüpft werden soll
- Klick auf „Erneut laden“ in der Fehlermeldung der Eventliste im Dialog → fragt die Eventauswahl noch einmal an
- Klick auf „Erneut laden“ in der Fehlermeldung der Plan-Zuordnung → fragt die Verknüpfungsliste noch einmal an
- Auswahl „Hauptposition“ oder „Vorverkauf“ → legt fest, ob die Position der Posten des Eventjahrs ist oder der Vorverkauf im Plan davor
- Klick auf „Erneut versuchen“ in der Fehlermeldung zum Verknüpfen → sendet dieselbe Verknüpfung mit denselben Angaben noch einmal
- Klick auf „Verknüpfen“ bzw. „Speichern“, im abgeschlossenen Plan „Bestätigen und verknüpfen“ bzw. „Bestätigen und speichern“ → verknüpft die Position mit dem gewählten Event in der gewählten Rolle oder hängt sie um; im abgeschlossenen Plan mit ausdrücklicher Bestätigung
- Klick auf „Abbrechen“ oder Schließen des Dialogs → verwirft die Auswahl
- Klick auf „Verknüpfung lösen“, im abgeschlossenen Plan „Bestätigen und lösen“ → löst die Verknüpfung; die Position bleibt ein Event-Posten ohne Event mit Rolle Hauptposition, keine Zahl ändert sich
- Klick auf „Abbrechen“ oder Schließen des Dialogs → bricht das Lösen ab

### Buchungen eines Kontos — prüfungssicher

Zweck: Was ist auf diesem Konto gebucht, ist es fertig und belegt — und wie korrigiere ich es richtig?

- Klick auf „Freigeben“ unter dem Stand einer offenen Buchung → Die Buchung wird von einer zweiten Person freigegeben und damit festgeschrieben.
- Klick auf „Stornieren“ im Zeilenmenü → Der Storno-Dialog öffnet sich; es wird nichts gesendet.
- Klick auf „Versionen“ im Zeilenmenü → Der Versionen-Dialog öffnet sich und lädt das Protokoll.
- Klick auf „Beleg nachreichen“ unter „fehlt“ oder im Zeilenmenü → Der Beleg-Dialog öffnet sich; es wird nichts gesendet.
- Klick auf „Neu laden“ in der Meldung des Zustands error → Die Buchungen der Position werden erneut abgerufen; geschrieben wird nichts.
- Klick auf „Zur Jahresübersicht“ im Kopf des Kontos oder im Satz des Zustands not_found → Die Jahresübersicht der Buchhaltung wird gezeigt; gesammelte Planwertänderungen werden vorher gesendet wie bei jedem Ebenenwechsel. (führt zu: zurück (zur Jahresübersicht der Buchhaltung))
- Klick auf „Buchen“ → Der Beleg wird hochgeladen, dann entsteht eine manuelle Buchung mit Nummer, Geldkonto und Beleg oder Eigenbeleg.
- Klick auf „Sphäre ändern“ → Der Sphären-Dialog öffnet sich; es wird nichts gesendet.
- Klick auf „Stornieren“ im Dialog → Es entsteht eine Gegenbuchung mit umgekehrter Richtung auf demselben Konto und Geldkonto; die Buchung selbst bleibt unverändert.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (führt zu: zurück (zum Konto))
- Klick auf „Neu laden“ im Dialog → Das Protokoll wird erneut abgerufen.
- Klick auf „Schließen“ oder Escape → Der Dialog schließt. (führt zu: zurück (zum Konto))
- Klick auf „Beleg anhängen“ → Die Datei wird in den Kontext finance_receipt des Plans hochgeladen und abgeschlossen, dann an die Buchung gehängt; die Buchung selbst ändert sich nicht.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird angehängt. (führt zu: zurück (zum Konto oder zum Prüferpaket))
- Klick auf „Sphäre ändern“ im Dialog → Die Position bekommt die gewählte Sphäre; keine Zahl ändert sich.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (führt zu: zurück (zum Konto))

### Buchung im Detail

Zweck: Was ist mit dieser Buchung — und was ist jetzt zu tun?

- Klick auf die Journalnummer oder die Beschreibung einer Buchung in einer Liste der Buchhaltung (Kassenbericht, Kontenblatt, offene Punkte, Buchungen eines Knotens); nicht im Kontenblatt des Bereichsbudgets → Die Buchhaltung zeigt die Detailansicht dieser Buchung; die Liste bleibt als Rückweg gemerkt. (führt zu: Detailansicht (diese Spezifikation))
- Klick auf „Zurück“ im Kopf der Detailansicht → Die Liste, aus der die Detailansicht geöffnet wurde, steht wieder da. (führt zu: vorige Liste)
- Klick auf „Beleg ansehen“ → Der Browser öffnet die Belegdatei in einem neuen Tab.
- Klick auf „Korrigieren“ in der Detailansicht → Der Korrektur-Dialog öffnet mit den Werten der Buchung.
- Klick auf „Korrektur speichern“ → Die Buchung wird geändert (PATCH mit nur den geänderten Feldern und dem Grund); eine offene Beanstandung wird CORRECTED; der Verlauf zeigt die neue Version.
- Klick auf „Abbrechen“ oder Escape im Korrektur-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Stornieren“ bzw. „Stornieren und neu buchen“ → Die Buchung wird storniert (Gegenbuchung); eine offene Beanstandung wird REVERSED; auf Wunsch öffnet der Buchungsdialog mit vorbelegten Werten, der Posten ist wählbar.
- Klick auf „Übertrag stornieren“ → Der Dialog „Übertrag stornieren“ („Sektion Prüfung“) öffnet sich; stornieren nimmt beide Buchungen des Vorgangs zurück.
- Klick auf „Beleg nachreichen“ → Der Beleg hängt an der Buchung; eine offene Beanstandung wird CORRECTED.
- Klick auf „Beanstanden“ → Die Buchung trägt eine offene Beanstandung; Freigabe und Abschluss warten auf ihre Erledigung.
- Klick auf „Beanstandung zurückziehen“ → Die Beanstandung wird WITHDRAWN und bleibt im Verlauf.
- Klick auf „Freigeben“ → Die Buchung ist freigegeben (zweite Person).
- Klick auf „Zum Event“ → Der Event-Hub öffnet dieses Event (Shortcut-System zwischen Hubs). (führt zu: Event-Hub (Bestand))
- Klick auf „Korrigieren“ in der Zeile einer eigenen beanstandeten Buchung im Kassenbericht → Die Detailansicht der Buchung öffnet. Erlaubt allowed_actions.correct, öffnet der Korrektur-Dialog gleich mit; sonst ist „Stornieren und neu buchen“ hervorgehoben. (führt zu: Detailansicht (diese Spezifikation))

### Budget im Organigramm

Zweck: Wie steht jeder Knoten des Organigramms im Rahmen — und wo muss nachgesteuert werden?

- Auswahl im Feld „Plan“ → Das Organigramm zeigt den gewählten Vereinsplan; vorgewählt ist der Plan, dessen Zeitraum heute enthält.
- Klick auf den Pfeil vor einem Knoten mit Unterknoten → Die Unterknoten werden ein- oder ausgeblendet; Abteilungen mit Recht starten aufgeklappt.
- Klick auf den Namen eines Knotens → Die Knotenansicht mit Rahmen, Teilrahmen und Posten des Knotens öffnet sich.
- Klick auf „Abrechnung“ → Die Abrechnung des Knotens mit Rahmenverlauf, Soll und Ist je Rubrik und je Unterknoten öffnet sich.
- Klick auf „Erneut laden“ in der Störung des Organigramms → Das Organigramm wird erneut vom Finanzdienst abgerufen.
- Klick auf „Rahmen ändern“ bzw. „Rahmen setzen“ am Kopf → Der Dialog für den Rahmen des Knotens öffnet sich.
- Klick auf „Teilrahmen“ im Kopf → Der Dialog zum Verteilen der Teilrahmen auf alle Unterknoten öffnet sich.
- Klick auf „Rubriken“ → Der Rubrikenkatalog der Abteilung öffnet sich.
- Klick auf „Posten“ → Der Posten-Dialog öffnet sich leer mit dem Knoten vorbelegt.
- „Bearbeiten“ im Menü ⋮ eines Postens → Der Posten-Dialog öffnet sich vorbelegt.
- „Aufteilen“ im Menü ⋮ eines Postens → Der Aufteilen-Dialog öffnet sich mit den bestehenden Unterposten.
- „Löschen“ im Menü ⋮ eines Postens → Der Posten wird mit seinen Unterposten aus dem Plan entfernt (weich gelöscht, 01 §4.5).
- Klick auf „Organigramm“ in der Brotkrume → Das Organigramm des Plans erscheint wieder. (führt zu: zurück (Organigramm))
- Klick auf „Erneut laden“ in der Störung der Knotenansicht → Die Knotenansicht wird erneut vom Finanzdienst abgerufen.
- Klick auf „Zurück“ in der Brotkrume der Abrechnung → Die Ansicht vor der Abrechnung erscheint wieder. (führt zu: zurück)
- Klick auf „Erneut laden“ in der Störung der Abrechnung → Die Abrechnung wird erneut vom Finanzdienst abgerufen.
- Klick auf „Stand ablegen“ rechts in der Brotkrume der Abrechnung → Der Dialog „Stand ablegen“ öffnet sich mit vorbelegter Bezeichnung.
- Klick auf „Öffnen“ an einem Stand → Das abgelegte PDF öffnet sich in einem neuen Tab.
- Klick auf „Löschen“ an einem Stand oder in der Meldung zur fehlenden Datei → Der Stand wird gelöscht und seine Datei weich entfernt.
- Klick auf „Erneut laden“ in der Störung der Stände → Die Liste der Stände wird erneut abgerufen.
- Klick auf „Stand ablegen“ im Dialog → Das PDF der Abrechnung entsteht im Browser, wird hochgeladen und mit Knoten und Zeitraum am Vereinsplan abgelegt.
- Klick auf „Erneut ablegen“ → Legt die bereits hochgeladene Datei ab, ohne sie ein zweites Mal hochzuladen.
- Klick auf „Abbrechen“ oder Schließen des Dialogs → Schließt den Dialog; ist eine hochgeladene Datei nicht abgelegt, wird sie weich gelöscht.
- Klick auf „Nachtrag speichern“ (aktiver Plan) oder „Rahmen speichern“ (Entwurf) → Der Rahmen des Knotens wird gesetzt; im aktiven Plan als Nachtrag mit Grund festgehalten.
- Klick auf „Abbrechen“ oder Escape im Rahmen-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Teilrahmen speichern“ → Für jeden geänderten Unterknoten wird der Rahmen gesetzt; im aktiven Plan als Nachtrag mit demselben Grund.
- Klick auf „Abbrechen“ oder Escape im Teilrahmen-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Speichern“ im Posten-Dialog → Der Posten wird im Vereinsplan beim gewählten Knoten mit Rubrik angelegt oder geändert.
- Klick auf „Abbrechen“ oder Escape im Posten-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Aufteilen“ → Speichern setzt in einem Schritt die Unterposten der genannten Knoten und den Eigenanteil: Unterknoten mit Betrag bekommen oder ändern ihren Unterposten, ein Unterknoten mit bisherigem Unterposten und 0 € verliert ihn, der Posten selbst trägt danach „Bleibt bei“. Ungenannte Unterposten bleiben, das Gesamt bleibt. Scheitert das Speichern, ändert sich nichts.
- Klick auf „Abbrechen“ oder Escape im Aufteilen-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Rubrik“ mit Namenseingabe → Die Rubrik wird dem Katalog der Abteilung hinzugefügt.
- Klick auf eine eigene Rubrik, Namen ändern, Enter → Die Rubrik heißt neu; alle Posten mit dieser Rubrik tragen den neuen Namen.
- Klick auf das Löschsymbol einer eigenen Rubrik → Die Rubrik wird aus dem Katalog entfernt.
- Klick auf „Fertig“ oder Escape im Rubriken-Dialog → Der Dialog schließt.

### Saison in der Budgetplanung

Zweck: Wie steht jeder Knoten in seiner Saison — über die Haushaltsjahre hinweg, die sie berührt?

- Klick auf „Haushalt“ oder „Saison“ im Umschalter → Die Section zeigt den Haushaltsplan (Bestand) oder die Saison; bei Saison ersetzt die Saisonwahl die Planwahl.
- Auswahl im Feld „Saison“ → Kopf und Organigramm zeigen die gewählte Saison; vorgewählt ist die Saison, die heute enthält, sonst die jüngste.
- Klick auf einen berührten Haushalt oder „Posten im Haushalt <Label>“ im Saisonkopf eines Knotens → Die Section wechselt in die Sicht Haushalt mit diesem Plan und, aus dem Saisonkopf, diesem Knoten.
- Klick auf „Haushalt <Label> als Entwurf anlegen“ → Der Folgehaushalt entsteht als Entwurf aus dem jüngsten Vereinsplan und übernimmt die wiederkehrenden Posten.
- Klick auf „Saisonrahmen setzen“ am Saisonkopf oder in einer Kindzeile → Der Saisonrahmen-Dialog öffnet für diesen Knoten.
- Klick auf „Saisonrahmen speichern“ → Der Saisonrahmen des Knotens wird gesetzt und als Version festgehalten.
- Klick auf „Abbrechen“ oder Escape im Saisonrahmen-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Vorschlag übernehmen“ im Rahmen-Dialog des Haushalts → Das Betragsfeld des Rahmen-Dialogs zeigt den Vorschlag; gespeichert wird erst mit „Rahmen speichern“ bzw. „Nachtrag speichern“.

### Offene Punkte und Struktur

Zweck: Was ist in der Buchhaltung offen, und wie verteilt sich das Geld über den Verein?

- Klick auf die Karte oder „Offene Punkte ansehen“ → Die Buchhaltung öffnet mit der Ansicht „Offene Punkte“. (führt zu: Buchhaltung, Ansicht Offene Punkte)
- Klick auf „Übersicht“, „Struktur“ oder „Offene Punkte“ im Kopf der Buchhaltung → Die Buchhaltung zeigt die gewählte Ansicht; Übersicht ist der Bestand.
- Klick auf eine Zeile der offenen Punkte → Eine Buchung öffnet ihre Detailansicht, ein Kassenbericht seine Ansicht in der Buchhaltung. (führt zu: Buchung im Detail („Buchung im Detail“) oder Kassenbericht (Bestand))
- Klick auf „Bestätigen“ an einem Punkt „Umbuchung zu bestätigen“ → Die Umbuchung ist bestätigt und gebucht; der Punkt verschwindet.
- Klick auf „Ablehnen“ an einem Punkt „Umbuchung zu bestätigen“ → Die Umbuchung ist abgelehnt; nichts wird gebucht; der Punkt verschwindet.
- Klick auf einen Knoten in der Struktur → Unter dem Organigramm stehen die Buchungen des Teilbaums dieses Knotens.

### Sektion Prüfung

Menüpfad: Finanzen → Prüfung

Zweck: Was sieht ein Prüfer in diesem Plan, und was fehlt noch?

- Auswahl eines Plans in der Planwahl rechts im Kopf → Die Sektion zeigt den gewählten Plan; jeder Reiter lädt seine Daten für ihn.
- Klick auf „Journal“, „Kasse & Konten“, „Sphären“ oder „Prüferpaket“ → Der gewählte Reiter wird gezeigt; der Hub merkt ihn sich für den nächsten Besuch.
- Klick auf „Neu laden“ in der Meldung des Rahmens → Die Pläne des Vereins werden erneut abgerufen.
- Klick auf „Zur Buchhaltung“ im Leersatz des Rahmens → Die Sektion Buchhaltung öffnet sich, dort beginnt der erste Plan. (führt zu: wechselnd (Sektion Buchhaltung des Hubs))
- Klick auf „Alle“, „Ohne Beleg“ oder „Spät erfasst“, auf „Ohne Beleg zeigen“ oder „Spät erfasste zeigen“ im Streifen, oder Änderung von „Von“ und „Bis“ → Das Journal wird mit Zeitraum und Filter ab Nummer 1 neu abgerufen.
- Klick auf „Weitere 200 laden“ → Die nächsten 200 Buchungen werden abgerufen und unten angehängt.
- Klick auf eine Zeile des Journals → Die Buchhaltung öffnet das Konto der Buchung und hebt die Buchung hervor. (führt zu: „Buchungen eines Kontos — prüfungssicher“)
- Klick auf „Neu laden“ in der Meldung des Journals → Die erste Seite des Journals wird erneut abgerufen.
- Klick auf „Geldkonto“ im Kopf des Abgleichs oder im Leersatz → Der Dialog „Neues Geldkonto“ öffnet sich.
- Klick auf „Auszug eintragen“ (Bank, Zahlungsanbieter) oder „Anfangsbestand“ (Kasse) in einer Zeile des Abgleichs → Der Dialog für Anfangsbestand und Auszug öffnet sich; bei einer Kasse ohne die Felder des Auszugs; bei einem abgeleiteten Anfangsbestand mit Stichtag und Anfangsbestand nur zum Lesen.
- Auswahl in „Konto“ über dem Kassenbuch oder Klick auf „Kassenbuch“ in einer Zeile des Abgleichs → Das Kontobuch des gewählten Kontos wird abgerufen.
- Auswahl in „Monat“ über dem Kassenbuch → Das geladene Kontobuch zeigt nur die Tage des gewählten Monats; die Anfangszeile nennt den Bestand davor.
- Klick auf „Neu laden“ in der Meldung des Reiters → Abgleich und Kontobuch werden erneut abgerufen.
- Klick auf „Anlegen“ im Dialog → Ein neues Geldkonto des Vereins entsteht; ab jetzt verlangt jede neue manuelle Buchung ein Geldkonto.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (führt zu: zurück (zum Reiter Kasse & Konten))
- Klick auf „Geld umbuchen“ im Kopf der Karte „Abgleich der Geldkonten“ → Der Dialog „Geld umbuchen“ öffnet sich.
- Wahl in „Konto: Alle | <Konto>“ im Kopf der Karte → Die Liste zeigt nur Überträge von oder nach dem gewählten Konto.
- Klick auf „Stornieren“ in einer Zeile der Karte oder auf die Übertragszeile im Kassenbuch → Der Dialog „Übertrag stornieren“ öffnet sich.
- Klick auf „Erneut laden“ in der Störung der Karte → Die Überträge werden erneut abgerufen.
- Klick auf „Umbuchen“ im Dialog → Zwei Buchungen auf „Geldtransit“ — Ausgabe am Von-Konto, Einnahme am Nach-Konto — als ein Übertrag.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (führt zu: zurück (zum Reiter Kasse & Konten))
- Klick auf „Stornieren“ im Dialog → Beide Buchungen des Übertrags werden gegengebucht; der Übertrag steht auf „Storniert“.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (führt zu: zurück (zur Karte, zum Kassenbuch oder zum Detail))
- Klick auf „Speichern“ im Dialog → Anfangsbestand und Auszug des Kontos für diesen Plan werden gespeichert; Abgleich und Kassenbuch rechnen neu.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (führt zu: zurück (zum Reiter Kasse & Konten))
- Auswahl in „Sphäre wählen“ in einer Zeile der Tabelle → Die Position bekommt die gewählte Sphäre; die Zeile verschwindet aus der Tabelle, die Kacheln rechnen neu.
- Klick auf „Neu laden“ in der Meldung des Reiters → Der Bericht nach Sphären wird erneut abgerufen.
- Klick auf „Als geprüft kennzeichnen“ in der Karte „Haushaltsjahr prüfen“, dann „Kennzeichnen“ in der Bestätigung → Der Dienst rechnet den Durchlauf selbst und speichert das Label mit Person, Zeitpunkt und Zusammenfassung.
- Klick auf „Export erstellen“ im Kopf der Export-Karte → Der Dialog „Export für die Betriebsprüfung“ öffnet sich.
- Klick auf „Herunterladen“ in der Zeile eines Stands → Die gespeicherten Bytes des Stands werden abgerufen und als ZIP gespeichert; die Oberfläche vergleicht die Prüfsumme mit dem sha256 des Stands aus AuditExportRead (die Kopfzeile X-Content-SHA256 gibt der Dienst per CORS nicht frei).
- Klick auf „Beleg nachreichen“ in einer Zeile → Der Beleg-Dialog der Buchung öffnet sich über dem Prüferpaket; nach dem Anhängen verschwindet die Zeile aus der Liste.
- Klick auf „Alle zeigen“ unter der Liste → Alle Buchungen ohne Beleg und darunter die Eigenbelege mit Begründung werden gezeigt.
- Klick auf „Bearbeiten“ in der Karte Verfahrensdokumentation → Der Dialog „Vereinsteil — neue Fassung“ öffnet sich.
- Klick auf „Als PDF“ in der Karte Verfahrensdokumentation → Im Browser entsteht ein PDF aus Systemteil und aktueller Fassung des Vereinsteils; leere Abschnitte stehen als „noch nicht beschrieben“.
- Klick auf „Frühere Fassungen“ und dann auf eine Fassung → Die gewählte Fassung wird abgerufen und als PDF mit dem heutigen Systemteil erzeugt.
- Klick auf „Neu laden“ in einer Karte des Prüferpakets → Die Daten der Karte werden erneut abgerufen.
- Klick auf „Export erstellen“ im Dialog → Der Dienst baut den Export nach dem Beschreibungsstandard und speichert ihn als unveränderlichen Stand.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird erstellt. (führt zu: zurück (zum Prüferpaket))
- Klick auf „Als Fassung <n> speichern“ → Eine neue Fassung des Vereinsteils wird gespeichert; frühere bleiben unverändert.
- Klick auf „Neu laden“ im Satz des Zustands conflict → Die neueste Fassung wird abgerufen; die eigenen Eingaben bleiben daneben sichtbar.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gespeichert. (führt zu: zurück (zum Prüferpaket))

### Übersicht nach Organigramm

Zweck: Die Jahresübersicht zeigt die Konten des Haushalts gegliedert nach dem Organigramm, mit Einnahmen und Ausgaben als zwei Seiten und Veranstaltungen mit Ergebnis.

- Klick auf eine Knotenzeile oder ihren Pfeil → Unter der Zeile erscheinen die eigenen Konten des Knotens auf zwei Seiten und seine Veranstaltungen; ein zweiter Klick klappt zu. Unterknoten stehen darunter, wenn der Knoten aufgeklappt ist.
- Klick auf „Alle aufklappen“ im Kopf der Karte → Alle Knoten des Baums klappen auf.
- Klick auf „Zuklappen“ im Kopf der Karte → Alle Knoten klappen zu; die Knoten der obersten Ebene bleiben als Zeilen sichtbar.
- Umschalter „Plan / Ist | Nur Ist“ im Kopf der Karte → Nur Ist blendet die Planzahlen und Abweichungen aus: in Knotenzeilen „von <Plan>“, auf den Seiten die Spalte Plan.
- Klick auf eine Kontozeile einer Seite → Das Kontenblatt der Position öffnet sich wie bisher aus der Liste (Übersicht → Kontenblatt); ein Festival öffnet seine Festtage. (führt zu: Kontenblatt der Position)
- Klick auf eine Zeile der Veranstaltungen → Die Karte zeigt die Veranstaltung mit ihren Konten auf zwei Seiten.
- Klick auf „Position für <Knoten>“ im Leersatz eines aufgeklappten Knotens → Der bestehende Dialog „Position“ öffnet sich mit der Abteilung des Knotens vorgewählt; bei einer Mannschaft mit ihrer Abteilung (der Dialog kennt keine Mannschaften), beim Verein „vereinsweit“.
- Klick auf „Erneut laden“ in der Störung der Karte → Baum und Positionen werden erneut abgerufen.
- Umschalter „Nach Rubrik | Nach Seite“ im Kopf der Karte → Die Karte zeigt die gewählte Sicht; die Wahl wird je Verein im Browser gemerkt.
- Klick auf eine Buchungszeile → Die Detailansicht der Buchung öffnet sich; „Zurück zur Übersicht“ führt an dieselbe Stelle. (führt zu: Detailansicht der Buchung)
- Klick auf „Erneut laden“ in der Störung der Buchungen eines Kontos → Die Buchungen dieses Kontos werden erneut abgerufen.
- Klick auf „Weitere <n> Buchungen“ unter den ersten 20 → Alle Buchungen des Kontos stehen in der Liste.
- Klick auf „Konten nach Organigramm“ oder den Knotennamen in der Krume → Der Baum erscheint wieder mit demselben Klappzustand. (führt zu: zurück)

### Belegerfassung im Finance-Hub

Menüpfad: Finanzen → Belegerfassung

Zweck: Der Arbeitsplatz des Kassiers für alles, was als Beleg hereinkommt: zuordnen, buchen, Auslagen anerkennen und ausgleichen.

- Klick auf „Zur Buchhaltung“ → Wechsel in den Bereich Buchhaltung des Finance-Hubs. (führt zu: Finance-Hub, Bereich Buchhaltung)
- Klick auf „<N> Buchungen ohne Beleg ansehen“ → Wechsel in die Buchhaltung, Offene Punkte gefiltert auf fehlende Belege. (führt zu: Finance-Hub, Buchhaltung › Offene Punkte (fehlende Belege))
- Klick auf „Meine Auslagen“ → Wechsel in „Mein Bereich“ › Meine Auslagen des Vereins. (führt zu: „Meine Auslagen (Web)“)
- Klick auf „Belege hochladen“ oder mobil der Kamera-Knopf der Hub-Hülle → Jede Datei wird in den Beleg-Eingang geladen und als Eingangsbeleg RECEIPT angelegt; die Analyse startet im Hintergrund.
- Klick auf „Erneut laden“ im Störungskasten → Liste und Kennzahlen werden neu abgerufen.
- Klick auf „Hier anhängen“ an einem Kandidaten → Die Datei wird in den Plan der Buchung umgehängt und dort als Beleg angehängt; der Eingangsbeleg ist erledigt.
- Klick auf „Doch neu buchen“ → Das Detail zeigt statt der Kandidaten den Entwurf (K2).
- Klick auf „Buchung anlegen“ im Entwurf → Eine manuelle Buchung mit dem Beleg entsteht; sie wartet auf die Freigabe einer zweiten Person.
- Klick auf „Anerkennen“ → Der Anspruch ist anerkannt und steht in „Offene Erstattungen“; gebucht wird noch nichts.
- Klick auf „Ablehnen …“ → Der Eingangsbeleg ist abgelehnt; die Datei bleibt als Nachweis im Eingang, das Mitglied kann nicht mehr zurückziehen.
- Klick auf die Event-Marke oder „Event angeben“ im Detail → Das Event des Belegs wird gesetzt, geändert oder entfernt; Kandidaten und Postenwahl richten sich neu danach.
- Klick auf „Noch einmal lesen“ → Der Beleg geht zurück in „Wird gelesen …“; das Ergebnis ersetzt das vorige.
- Klick auf „Ausgleichen“ in einer Zeile der offenen Erstattungen → Der Ausgleichsdialog öffnet sich, vorbelegt nach Wunschweg.
- Klick auf „Kopieren“ neben der Bankverbindung → Die IBAN liegt in der Zwischenablage für das Banking des Kassiers.
- Klick auf „Ausgleich buchen“ → Die Quittung wird in den Plan des Tages umgehängt und eine Ausgabe mit ihr gebucht; der Anspruch ist ausgeglichen, das Mitglied wird benachrichtigt.

<!-- /gen:docs web-app -->

## Befehle und Actions

<!-- gen:docs befehle -->

**finance**

- `cai.finance.01.plan_list` — list (lesen) · Scopes: `finance.read`
- `cai.finance.02.plan_show` — show (lesen) · Scopes: `finance.read`
- `cai.finance.03.plan_create` — create (ändern) · Scopes: `finance.write`
- `cai.finance.04.plan_update` — update (ändern) · Scopes: `finance.write`
- `cai.finance.05.plan_close` — close (ändern mit Bestätigung) · Scopes: `finance.write`
- `cai.finance.07.plan_copy` — copy (ändern mit Bestätigung) · Scopes: `finance.write`
- `cai.finance.08.position_list` — list (lesen) · Scopes: `finance.read`
- `cai.finance.09.position_create` — create (ändern) · Scopes: `finance.write`
- `cai.finance.10.position_show` — show (lesen) · Scopes: `finance.read`
- `cai.finance.11.position_update` — update (ändern) · Scopes: `finance.write`
- `cai.finance.12.position_delete` — delete (ändern mit Bestätigung) · Scopes: `finance.write`
- `cai.finance.13.position_import_shopping` — import (ändern) · Scopes: `finance.write`
- `cai.finance.14.summary` — total, by_department (lesen) · Scopes: `finance.read`
- `cai.finance.15.entry_list` — list (lesen) · Scopes: `finance.read`
- `cai.finance.16.entry_create` — create (ändern) · Scopes: `finance.write`
- `cai.finance.17.entry_show` — show (lesen) · Scopes: `finance.read`
- `cai.finance.18.entry_update` — update (ändern mit Bestätigung) · Scopes: `finance.write`
- `cai.finance.19.entry_delete` — delete (ändern mit Bestätigung) · Scopes: `finance.write`
- `cai.finance.20.entry_approve` — approve (ändern mit Bestätigung) · Scopes: `finance.write`
- `cai.finance.21.plan_period` — list, create, show, update, positions, position_create, summary, journal, entries_without_receipt, sphere_report, audit_check, audit_labels, audit_label_set, dashboard (lesen, ändern) · Scopes: `finance.read`, `finance.write`
- `cai.finance.22.plan_lifecycle` — close, next_period (ändern mit Bestätigung) · Scopes: `finance.write`
- `cai.finance.23.settings` — show, update, four_eyes_off (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.24.money_account` — list, create, update, opening, opening_versions, cash_book, reconciliation, grants, grant_set, grant_revoke, transfers, transfer_show, transfer_create, transfer_reverse, shortfalls, shortfall_show, shortfall_versions, shortfall_assign, shortfall_resolve, shortfall_reopen, opening_correction_position, opening_correction, booking_accounts (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.25.entry_correction` — entry_create, entry_create_unplanned, reverse, receipt, versions, receipt_scan_create, receipt_candidates, receipt_attach, receipt_book, receipt_reject, receipt_event_set, receipt_withdraw, receipt_analyze, receipt_approve_claim, expense_claim_settle, receipt_file, position_link_set, position_link_remove, flow_link_set, flow_link_remove, classification, flow_versions, entry_reassign, tax_sphere, entry_vat, vat_default, objection_create, objections, objection_withdraw (ändern, ändern mit Bestätigung, lesen) · Scopes: `finance.write`, `finance.read`
- `cai.finance.26.cash_report` — list, create, show, submit, reject, entries, deviations, approve_entries, approve, tax_report (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.27.department_transfer` — list, account_choices, show, create, confirm, reject, withdraw, reverse (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.28.plan_result` — result, reconciliation, open_items, open_item_create, open_item_update, open_item_delete, resolutions, resolution_create, resolution_update, resolution_delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.29.procedure_doc` — show, version, save (lesen, ändern) · Scopes: `finance.read`, `finance.write`
- `cai.finance.30.audit_export` — list, create, download, package, packages (lesen, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.31.finance_views` — receipt_inbox, receipt_scan, event, event_reconciliation, series_comparison, department_history, link_options, event_links, event_link_view, location_links, analysis_ranking, analysis_target, object (lesen) · Scopes: `finance.read`
- `cai.finance.32.investment_plan` — list, create, show, update, delete, dashboard, feasibility, funding_summary, loan_details, flow, take_over, coverage, liquidity, loan_instalments, project_versions (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.33.investment_item` — list, create, update, delete, complete, reopen, final_cost (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.34.investment_funding` — list, create, update, delete, loan_show, loan_create, loan_update, funding_case_create, funding_case_show, funding_case_update, decisions, decision_create, loan_schedule, instalment_book (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.35.investment_scenario` — list, create, from_template, show, update, delete, auto_generate, cashflow_list, cashflow_create, cashflow_update, cashflow_delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.36.budget_organigram` — tree, frame_set, frame_versions, statement, rubrics, rubric_create, rubric_update, rubric_delete, position_split (lesen, ändern mit Bestätigung, ändern) · Scopes: `finance.read`, `finance.write`
- `cai.finance.37.budget_season` — seasons, season_tree, season_frame_set, season_frame_versions, frame_proposal (lesen, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.38.entry_detail` — entry, open_items (lesen) · Scopes: `finance.read`
- `cai.finance.39.budget_period` — show, set, tree, frame_set, frame_versions, statement, window_position_create, window_position_update (lesen, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.40.crypto` — status, devices, device_register, device_revoke, grant_mine, unlock, waiting_devices, grant_add (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.41.receipt_upload` — upload (ändern) · Scopes: `finance.write`, `files.import`, `files.write`
- `cai.finance.42.tax_profile` — list, show, set, recalculate (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.43.tax_values` — list (lesen) · Scopes: `club.read`
- `cai.finance.45.payment_date_probe` — report (lesen) · Scopes: `finance.read`
- `cai.finance.46.payment_date` — show, set, note (lesen, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.47.document_group` — show, create, add, replace, remove, dissolve, approve, reverse, note (lesen, ändern mit Bestätigung, ändern) · Scopes: `finance.read`, `finance.write`
- `cai.finance.48.audit_assignment` — list, create, end, notice, reissue, extend, device_remove, access_summary, access_events, candidates (lesen, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.49.tax_clarification` — list, show, versions, resolve, reopen (lesen, ändern mit Bestätigung, ändern) · Scopes: `finance.read`, `finance.write`
- `cai.finance.50.tax_declaration` — list, show, create, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
- `cai.finance.51.input_tax_key` — list, show, turnover_suggestion, create, update, delete, finalize (lesen, ändern, ändern mit Bestätigung) · Scopes: `finance.read`, `finance.write`
<!-- /gen:docs -->

## Fehler

- `CONFLICT` — das Jahr ist abgeschlossen; Änderungen an Positionen und Buchungen weist der Dienst
  ab, bis es wieder geöffnet ist. Beim Steuerprofil heißt der Grund `tax_profile_year_closed`: Das
  Jahr oder ein späteres abgeschlossenes Jahr, das dieses Profil übernimmt, ist abgeschlossen.
  Beim Nachrechnen heißt `CONFLICT` auch: Das Steuerprofil hat sich seit der Vorschau geändert;
  neu aufrufen, die neue Vorschau prüfen. Bei `set` heißt `tax_profile_read_failed` bzw.
  `tax_profile_stored_invalid`: Das gespeicherte Profil ließ sich vorher nicht lesen bzw. nicht
  übernehmen; es wurde nichts geschrieben. `tax_profile_needs_v2` heißt: Das Jahr enthält Angaben
  aus Steuerprofil v2, die die bisherige Form nicht darstellen kann (etwa ein Wechsel der
  Besteuerung im Jahr); die Vereinsdaten blieben unverändert. Mehr: `comvenio help fehler CONFLICT`.
- `USAGE_ERROR` — die CLI prüft vor dem Aufruf: ein Betrag ist keine ganze Zahl in Cent (`45.50`),
  eine Buchung ist weder Einnahme noch Ausgabe oder beides, `--year` oder eine Kennung fehlt.
  Nichts wurde gesendet. Mehr: `comvenio help fehler USAGE_ERROR`.
- `VALIDATION_FAILED` — der Dienst lehnt die Eingabe ab, etwa weil ein Pflichtfeld fehlt oder ein
  Wert nicht passt. Beim Steuerprofil nennt der Grund die Regel: `tax_profile_share_invalid`
  (Anteil nur bei `PARTIAL`, dann 1–9999), `tax_profile_regime_input_tax` (Kleinunternehmer oder
  nur steuerfreie Umsätze verlangen `input_tax` `NONE`), `tax_profile_opt_out_invalid` (Verzicht
  nur bei `REGULAR` und nicht nach dem Jahr), `tax_profile_vat_id_invalid` (USt-IdNr. passt nicht
  zum Muster). Beim Probelauf des Zahlungstags heißt der Grund `payment_date_probe_filter_unknown`
  (Konto oder Plan unbekannt oder nicht aus diesem Verein) bzw. `payment_date_probe_too_large`
  (mehr als 50 000 Paare; nach Konto oder Plan eingrenzen). Mehr: `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND` — Plan, Posten oder Buchung sind unter der angegebenen Kennung nicht bekannt, oder
  für das Jahr gibt es weder ein eigenes noch ein früheres Steuerprofil (Grund
  `tax_profile_missing`). Mehr: `comvenio help fehler NOT_FOUND`.
- `PERMISSION_DENIED` — die Vereinsrolle erlaubt die Buchhaltungsaktion nicht. Mehr:
  `comvenio help fehler PERMISSION_DENIED`.

Ein Backend-Fehler ist kein leeres Ergebnis: Die CLI gibt ihn mit Exit-Code ungleich null zurück.
