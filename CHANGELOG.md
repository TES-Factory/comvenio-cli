# Changelog

Alle wichtigen Änderungen am Comvenio CLI werden in dieser Datei dokumentiert.
Die Einträge folgen
[Keep a Changelog](https://keepachangelog.com/de/1.1.0/) und verwenden
[Semantic Versioning](https://semver.org/lang/de/).

## [Unreleased]

### Fixed

- Lehnt das CLI selbst etwas ab, stand in der Meldung nur ein allgemeiner Satz: bei einem Gerät, das für die Finanzdaten nicht
  gekoppelt ist, „Der Eintrag wurde inzwischen geändert …“, bei einer Datei mit falscher Endung „Ein Feld fehlt, ist zu viel
  oder hat das falsche Format.“ Jetzt nennt sie den wirklichen Grund. Befund B-2026-12-22-28-384.
- Ließ sich eine gespeicherte Steuererklärung oder ein Aufteilungsschlüssel vor dem Ändern nicht lesen, stand in der Meldung
  nur, die Aktion widerspreche dem aktuellen Stand. Jetzt sagt sie, dass nichts geschrieben wurde. Befund B-2026-12-22-28-385.
- Die Bestätigung einer Prüferzuweisung nannte den Plan nur mit seiner Kennung. Jetzt steht das Jahr dabei.
  Befund B-2026-12-22-28-382.
- Wer die Finanzen nur lesen darf, konnte sein Gerät im CLI nicht koppeln und damit in einem Verein mit Verschlüsselung keinen
  Finanzbefehl nutzen. Jetzt genügt das Leserecht (`view_finances`), um das eigene Gerät an- und abzumelden. Den ersten
  Zugang gibt weiterhin ein Kassier oder der Vereinsadmin. Befund B-2026-12-22-28-386.
- Nach dem Koppeln schickte das CLI jede Person in den Admin-Bereich der Web-App, den nur der Vereinsadmin sieht. Jetzt nennt es,
  wer den Zugang gibt und mit welchem Befehl. Befund B-2026-12-22-28-387.
- Die Bestätigung beim Abmelden eines Geräts sagt jetzt, dass der Zugang in allen Vereinen endet. Befund B-2026-12-22-28-388.
- `comvenio finance pair`, `unpair` und `key-status` ohne Finanzrecht meldeten „Ein unerwarteter Fehler“. Jetzt sagen sie, dass
  das Finanzrecht fehlt. Befund B-2026-12-22-28-389.
- Zahlungstagsvermerk und Beleggruppe: Lehnt das CLI einen Schritt selbst ab, etwa weil eine Gruppe zu viele Mitglieder für die
  Bestätigung hat, nennt die Meldung jetzt den Grund und den Weg weiter. Befund B-2026-12-22-28-381.
- Hat sich der Stand zwischen Vorschau und `action confirm` einer Finanzaktion geändert, stand in der Meldung nur, die
  Aktion widerspreche dem aktuellen Stand. Jetzt sagt sie, dass nichts geschrieben wurde und eine neue Vorschau nötig ist
  (`preview_outdated`). Befund B-2026-12-22-28-379.
- `comvenio finance run plan-period audit_check` nannte die Kennung der Person, die geprüft hat. Wer geprüft, bestätigt,
  eingereicht, geändert oder widerrufen hat, steht in den Finanzantworten nicht mehr als Kennung; Prüferzuweisungen,
  Geräte und Zuständigkeiten nennen sie weiter. `finance pruefung` nennt den Namen, wenn der Dienst ihn liefert.
  Befund B-2026-12-22-28-380.
- `comvenio finance run entry reverse`, `money-account transfer_reverse` und `transfer reverse` haben ein Storno, das ein
  abgeschlossenes Jahr ändert, gleich nach der Vorschau selbst bestätigt; der Hinweis zum Jahr war nicht zu sehen. Jetzt
  halten sie nach der Vorschau an und nennen den Befehl zur Bestätigung, ebenso, wenn der Finanzdienst einen mitgegebenen
  Beleg nicht speichert. Ein Storno ohne abgeschlossenes Jahr läuft weiter in einem Befehl. Befund B-2026-12-22-28-337.
- README und AGENTS.md erklärten Befehle, die es nicht mehr gibt (`comvenio tournament`, `plan`, `event`, `news` und
  andere). Beide beschreiben jetzt den Weg über die Actions und verweisen auf die Artikel; ein Test hält sie daran fest.
  Befund B-2026-12-22-18-243.
- 21 Actions standen in den Artikeln als benutzbar, obwohl der Connector sie noch nicht anbietet (etwa
  `cai.verify.*`, `cai.member.06.import`, `cai.data.35`); ein Aufruf endete mit `ACTION_NOT_LISTED`. Die Listen
  kennzeichnen sie jetzt mit „noch nicht angeboten“, die Texte nennen den Weg, den es gibt, und `check:docs` lehnt eine
  Anleitung mit einer solchen Action ab. Befunde B-2026-12-22-27-193, B-2026-12-17-11-09.
- Bricht die Verbindung ab, bevor die Antwort einer schreibenden Action ankommt, auch erst hinter dem Gateway, oder
  gehört die Antwort nicht zu dieser Anfrage oder ist nicht lesbar, melden `action confirm` und `action call` jetzt `OUTCOME_UNKNOWN` („Stand prüfen, nicht wiederholen“) statt
  `UNKNOWN_ERROR` oder `USAGE_ERROR`. Befund B-2026-12-22-18-143.
- Vorschau eines Zahlungstagsvermerks innerhalb eines abgeschlossenen Jahres (`WITHIN`): Der Schlusssatz sagte, es
  änderten sich „nur“ Kassenbuch und Tagesbestände; neue Exporte des Jahres führen den Vermerk aber in
  `zahlungsvermerke.csv`. Er lautet jetzt „Im Jahr 2022 ändern sich Kassenbuch und Tagesbestände, und neue Exporte von
  2022 führen den Vermerk in zahlungsvermerke.csv; Jahressummen, Endbestände und das Folgejahr bleiben gleich.“
  Befund B-2026-12-21-34-02.
- Vorschau eines Zahlungstagsvermerks innerhalb eines abgeschlossenen Jahres (Richtung `WITHIN`, Vertrag finanz-fluss
  v1.4 § 1 Nr. 3): Der Hinweis behauptete wie bei `INTO` und `OUT_OF`, das Jahr zeige den Vermerk als erklärte
  Abweichung und das Folgejahr als Überleitung; beides geschieht bei `WITHIN` nicht. Der Schlusssatz steht jetzt je
  Richtung: bei `INTO`/`OUT_OF` wie bisher, bei `WITHIN` „Im Jahr 2022 ändern sich nur Kassenbuch und Tagesbestände;
  Jahressummen, Endbestände und das Folgejahr bleiben gleich.“ Befund B-2026-12-21-32-01.

### Added

- Auslagen und Belege im Finanzhub: `cai.finance.25.entry_correction` hat drei weitere Operationen, auch als
  `comvenio finance run entry …`. `receipt_analyze` wertet einen Beleg erneut aus (höchstens drei Auswertungen je Beleg),
  `receipt_approve_claim` erkennt die Auslage eines Mitglieds an, `expense_claim_settle` verbucht ihre Erstattung. Die beiden
  letzten enden mit einer Vorschau und brauchen `action confirm`; jede Ablehnung des Dienstes nennt ihren Grund auf Deutsch.
  Eine anerkannte Auslage lässt sich berichtigen, die Vorschau zeigt alten und neuen Betrag; nach dem Storno der
  Auszahlung ist sie wieder offen. Ohne `money_account_id` nennt die Vorschau genau das Konto, das der Dienst nimmt,
  oder verlangt eines. Erstattet wird der offene Betrag; schon verknüpfte Buchungen nennt die Vorschau. Ist die
  Auslage vielleicht schon bezahlt (`claim_maybe_paid`), nennt die Meldung die Buchungen; erst nach der Antwort eines
  Menschen geht `not_paid_by` mit. Hängt `receipt_attach` den Beleg einer Auslage an eine Buchung, sagt die Vorschau,
  dass die Buchung die Auslage ganz oder zum Teil bezahlt und was offen bleibt; das CLI verlangt dafür `action confirm`.
  Bestätigt wird `not_paid_by` nur, wenn jede Buchung mit Nummer, Tag und Betrag zu sehen ist: im Satz oder im CLI in
  `preview_effects`; sonst führt die Meldung in die App. Die Vorschauen zeigen `note` im Wortlaut und sagen, wenn es die
  eigene Auslage ist.
  Nie wird mehr gebucht, als offen ist (Vertrag receipt-capture v1.1): `claim_nothing_open`, `entry_pays_other_claim`,
  `claim_busy` und `amount_mismatch` nennen den Weg weiter, `not_paid_by` nimmt bis zu 1000 Buchungen. Setzt eine Buchung,
  ihre Änderung oder eine Kreditrate den Beleg einer Auslage und ist sie höher als der offene Betrag, sagt es
  `claim_receipt_overbooked`. Ist die Buchung der Auslage schon zugeordnet, meldet `receipt_attach` das als erledigt
  (`entry_pays_claim_already`); eine Umbuchung oder Bestandskorrektur bezahlt keine Auslage (`entry_no_payout`).
- Die Antworten der Belege führen keine Bankverbindung und keine Bearbeiter mehr: `receipt_scan_create`,
  `receipt_attach`, `receipt_book`, `receipt_reject`, `receipt_event_set` und `receipt_withdraw`
  (`cai.finance.25.entry_correction`) sowie `receipt_inbox` und `receipt_scan` (`cai.finance.31.finance_views`,
  `comvenio finance beleg-liste` und `beleg-show`) geben `iban`, `account_holder`, `submitted_by`, `processed_by` und
  `member_copies` nicht mehr aus. Beim Lesen bleiben `claim.member_id` und neu `claim.has_bank_details`.
- Geschützte Storni und Kurzform des Hinweises (Verträge finanz-fluss v1.5 und v1.6, finance-payment-notes-cli
  v1.1): Ein Vermerk in ein oder aus einem geprüften Jahr braucht einen Beleg, ein abgeschlossenes Kassenbuch fällt nicht
  unter null, der Steuerhinweis steht in Kurzform im Satz und voll in `tax_note`. Die Stornowege
  `cai.finance.25.entry_correction` (`reverse`), `cai.finance.24.money_account` (`transfer_reverse`),
  `cai.finance.27.department_transfer` (`reverse`) und `cai.finance.47.document_group` (`reverse`) fragen in der Vorschau
  die Prüfroute `…/reverse/check`, nennen berührte abgeschlossene Jahre und Folgejahre (`OPENING`), senden erst beim
  Bestätigen `confirmed_closed_plan_ids` und nehmen `receipt_file_id` als neues Eingabefeld; ohne Prüfroute (älterer
  Dienst) wie bisher. Speichert der Dienst einen mitgegebenen Beleg nicht am Storno (ohne Prüfroute oder ohne berührtes
  abgeschlossenes Jahr), sagt es die Vorschau. Über 1.000 Zeichen zeigt die Vorschau die Kurzform (Gruppe als Anzahl mit Summe, Mitglieder in
  `preview_effects`); passt auch sie nicht, `CONFLICT` mit `closed_period_hint_too_long`. Ein älteres CLI, das ein Storno in
  ein abgeschlossenes Jahr, das Anerkennen oder Erstatten einer Auslage, mehr Zeit für eine Prüfung oder das Ende des
  Vier-Augen-Prinzips selbst bestätigen würde, bekommt keine Bestätigung (`cli_update_required`). `cai.finance.28`
  (`reconciliation`) gibt `explained_deviations[]` ohne `reason` aus.
- Zahlungstagsvermerk in ein abgeschlossenes Jahr (Vertrag finanz-fluss v1.4 § 3): Die Vorschau von
  `cai.finance.46.payment_date` und `cai.finance.47.document_group` (Operation `note`) fragt die neue Prüfroute des
  Finanzdienstes (`POST …/payment-date-correction/check`, schreibt nichts) mit dem Körper, den der Vermerk senden wird.
  Berührt der Vermerk ein abgeschlossenes Jahr, stellt sie je Jahr einen Hinweis voran („Achtung: Der Vermerk verschiebt
  10,00 € (Bankkonto IBAN-Ende 2051) in das geprüfte Jahr 2022 …“, Wortlaut je Prüfzustand und Richtung, aus den Feldern
  gebaut, ohne Konto- oder Plannamen) und gibt `closed_periods` (höchstens 20, ohne Freitext) und `closed_plan_ids` in
  den Angaben der Vorschau aus (`preview_effects`). Die Bestätigung bindet die berührten Jahre; erst
  `comvenio action confirm` sendet `confirmed_closed_plan_ids` aus der Vorschau. Das Feld ist keine Eingabe
  (`VALIDATION_FAILED`). Ohne Prüfroute (älterer Dienst, 404/405) schreibt die CLI nicht (`CONFLICT`,
  `closed_period_check_missing`). 422 `closed_period_confirmation_required` kommt als Code mit dem Satz „Der Stand hat sich
  seit der Vorschau geändert; bitte die Vorschau neu anfordern“ an; beide Einträge in `docs/fehlerbilder.md`. Die neuen
  Felder in `cai.finance.24` (`reconciliation`) und `cai.finance.28` (`post_close_notes_cents`,
  `period_post_close_notes_cents`, `difference_open_cents`, `unexplained_difference_cents`, `deviates_unexplained`,
  `direction`, `entry_plan_id`, `closed_period_confirmed`) kommen ungeschwärzt durch. Befund B-2026-12-21-24-01.
- Anfangsbestand berichtigen (Vertrag finance-opening-correction v1, Fassung 3, § 8): zwei neue Operationen an
  `cai.finance.24.money_account`, beide mit Scope `finance.write` und nur auf Vereinsebene.
  `opening_correction_position` holt die Systemposition „Bestandskorrektur“ des Plans (Ziel für den Belegupload).
  `opening_correction` bucht eine Bestandskorrektur mit Vorschau und Bestätigung: Die Vorschau liest die Vorschau des
  Finanzdienstes (erfasster Anfang, Herkunft, bisherige Korrekturen, Endbestand vorher und nachher, frühester
  Buchungstag, Folgejahre, Ablehnungsgründe, Hinweis zur Zweckbindung und zu § 153 AO); die Bestätigung sendet deren
  `expected_corrections_cents`, `expected_end_balance_cents` und `expected_ledger_version` und einen
  `Idempotency-Key`, der aus dem Idempotenzschlüssel des CLI-Aufrufs folgt (je Vorschau erzeugt, bei einer Wiederholung
  mit demselben `--idempotency-key` derselbe). Die Vorschau sendet auch den Buchungstag; ihre vollständigen Angaben
  (alle Folgejahre, Hinweise) kommen als `preview_effects` an. `not_found` kommt mit seinem Satz an. `finance run
  money-account opening_correction` endet mit der Vorschau. Die Codes des Dienstes kommen unverändert durch
  (`opening_not_fixed`, `correction_stale`, `successor_opening_fixed`, `opening_missing`, `opening_derivable`,
  `correction_kind_unsupported`, `correction_amount_invalid`, `opening_error_not_confirmed`,
  `booking_date_outside_plan`, `correction_position_fixed`, `opening_corrected`, `idempotency_conflict`); Einträge in
  `docs/fehlerbilder.md`. Der Dienst-Client sendet auf Wunsch den Kopf `Idempotency-Key`. Befund B-2026-12-21-1-01.
- Veröffentlichungen aus Comvenio Studio per CLI (Verträge publication v1 und v2; nur DEV): sechs neue Aktionen
  `cai.event.52.studio_publication_list`, `…53…_show`, `…54…_preview`, `…55…_confirm`, `…56…_reject` und `…57…_withdraw`.
  `show` nennt Zustand, Prüfstand und Größe eines Spiels, `confirmed_by` und den Ausgabestand mit Beleg (`placement`).
  `confirm`, `reject` und `withdraw` laufen nur mit `action confirm`; die Vorschau von `confirm` zeigt den Dialog aus
  v1 § 7.6 und v2 § 8.1, die Bestätigung sendet genau die gelesene Prüfsumme, den Termin und die Phasenstände. Neue
  öffentliche Fehlerpunkte `studio_publication_*`.
- Gerüst der Veranstaltungsseite: Slot `rahmen` für ein Spiel derselben Veranstaltung (publication v2 § 11.1),
  Schreibstand 10 (`formen_stand` bis 10, `formen_stand_noetig: 10`); Fehlerpunkte `scaffold_invalid: rahmen_config`
  und `slot_kind_not_allowed`.
- Test-Personas, nur DEV (Vertrag dev-personas-kennwort v2 § E): `comvenio persona birthdate --persona <id>
  (--date JJJJ-MM-TT | --clear)`, `persona join-club --persona <id> --club <club_id>` und `persona leave-club --persona
  <id> --club <club_id> [--yes]` (ohne `--yes` nur die Vorschau). Sie laufen mit dem Grant der Persona aus dem
  Schlüsselbund und prüfen, dass das Token genau diese Persona nennt. Dazu die Actions `cai.persona.07.birthdate`,
  `cai.persona.08.club_join` und `cai.persona.09.club_leave` (mit Bestätigung), alle nur auf DEV registriert; der
  Zielverein heißt `target_club_id`. Die zugesagten Fehlercodes des Dienstes (`PERSONA_SELF_ONLY`,
  `PERSONA_FAMILY_ONLY`, `PERSONA_MEMBERSHIP_CHANGED`, …) kommen als CLI-Fehlercode an; `persona delete` erklärt
  `PERSONA_FOREIGN_MEMBERSHIP` und `PERSONA_MEMBERSHIP_CHANGED` mit dem nächsten Schritt, ohne Vereinskennungen.
- Test-Personas, nur DEV (Vertrag dev-personas-kennwort v2.1 § 2.20): die Fehlercodes `PERSONA_SCOPE_REQUIRED`,
  `PERSONA_NOT_ACTIVE`, `PERSONA_DEPENDENTS_REMAIN`, `PERSONA_BINDING_AMBIGUOUS` und `PERSONA_JOIN_UNFINISHED`
  (member-service, beim Beitritt) kommen unter eigenem Namen mit dem nächsten Schritt an, ohne Vereinskennung;
  Fehlerbilder de/en, dazu der ungewisse Ausgang nach 502/503 (§ 2.13).

### Changed

- `comvenio persona birthdate` und `cai.persona.07.birthdate` geben nur noch `{user_id, birthdate_set}` aus, nicht
  mehr den Tag (dev-personas-kennwort v2.1 § 2.15).

### Fixed

- Beleg- und Datei-Upload per `--file` (`cai.finance.41.receipt_upload`, `cai.data.06.upload`) scheitern nicht mehr mit
  `NOT_FOUND`, wenn der Auftrag auf seine eine Abschluss-Anfrage (`finalize`) nur „bereits abgeschlossen“ (404) sah,
  obwohl die Datei gespeichert war (DEV 2026-12-20: zwei Abschluss-Anfragen im Inhaltsdienst; plausibel, nicht
  nachgewiesen, ist eine Wiederholung unterwegs). Nach diesem 404 liest der Auftrag die Datei nach und macht nur weiter,
  wenn sie abgeschlossen ist und genau sein eigener Upload ist (gleiche Datei, Verein, Kontext und Unterkontext,
  gesendete Abteilung, Person und genau die hochgeladene Größe); sonst bleibt `NOT_FOUND`. Der Abschluss folgt keiner
  Weiterleitung mehr (eine 307/308 hätte ihn beim Datei-Upload erneut senden können). Kein zweiter Upload, kein zweites Presign. Befund
  B-2026-12-20-8-01.
- `action show` für `cai.event.11` nennt beim Hinzufügen einer Leitung das Pflichtfeld `lead.member_id`.

### Added

- Beleg per CLI vor der Buchung (Vertrag finance-receipt-upload v1, angenommen 2026-12-20):
  `cai.finance.41.receipt_upload` nimmt statt `entry_id` auch `position_id` (genau eines von beiden). Der Beleg wird
  als privater Beleg des Plans der Position abgelegt und an nichts angehängt; das Jobergebnis hat die neue strikte Form
  `finance_receipt_file` (`position_id`, `file_id`, `size_bytes`), die Form `finance_receipt` bleibt unverändert. Das CLI
  gibt die Datei-ID aus und nennt den Folgeschritt `cai.finance.25.entry_correction` (`entry_create` mit
  `data.receipt_file_id`). Neues Fehlerbild „receipt_required beim Anlegen per CLI“. Das CLI prüft Form und Kennung
  des Ergebnisses gegen das verlangte Ziel; auf dem Weg über die Position endet ein fehlendes oder widersprüchliches
  Ergebnis mit `OUTCOME_UNKNOWN`. Mindestfassung: ein Build, der den Commit `6942324` enthält (`comvenio --version`).
  Antiziel A2 (Datei aus Plan A an einer Buchung in Plan B ergibt 422 `receipt_file_invalid`) ist eine Regel des
  Finanzdienstes; nachgewiesen wird es durch dessen eigenen Test und den Simulationslauf nach E445, nicht durch einen
  Test im CLI.
- Kurzadresse und Vorschau eines Events per CLI (Vertrag event-kurzadresse v1, angenommen 2026-12-19; nur DEV): neue
  Aktion `cai.event.51.public_address` mit `show`, `check` (schreibt nichts), `set`, `delete`, `release_former_path` und
  `release_former_subpage`. `set` zeigt vor der Bestätigung, was ein Messenger zeigen wird (Hauptseite und Unterseiten,
  Bild oder Ersatzkarte, Hinweis zur Öffentlichkeit) und sendet `preview_confirmed: true` erst nach `action confirm`; ein
  Problem der Prüfung kommt schon vor der Bestätigung. Neue öffentliche Fehlerpunkte `public_address_*`.
- Festleitung je Fest und vier Basis-Schritte (Vertrag festival-setup v2, angenommen 2026-12-15; nur DEV): neue Aktion
  `cai.event.50.festival_lead` mit `get` und `set` (ein oder zwei aktive Mitglieder, `[]` entfernt; Setzen braucht
  zusätzlich `view_members`, liest zurück und vergleicht mit der gesendeten Liste, sonst `SAVED_RESPONSE_UNREADABLE`).
  Der Einrichtungsstand kennt die vier Schritte `tage_ort`, `gelaende_bereiche`, `festleitung_team`, `gestalten` und die
  Zahlen `festleitung` und `festseite_angelegt`; die entfallenen Schritte nimmt `cai.event.49` nicht mehr an. Neue
  öffentliche Fehlerpunkte `festival_lead_*`; 503 `festleitung_nicht_pruefbar` gilt als „nichts geschrieben“.
- Einrichtungsstand eines Fests per CLI (Vertrag festival-setup v1 § 6, angenommen 2026-12-15; nur DEV): neue Aktion
  `cai.event.48.festival_setup` liest den Stand der Einrichte-Liste unverändert (`null` in `zustand`, `zahlen` und
  `eingerichtet_at` bleibt `null`). Neue Aktion `cai.event.49.festival_setup_set` mit `eingerichtet` (setzen; Zurücksetzen
  nur mit Vorschau und `action confirm`) und `uebersprungen` (Schritt „nicht nötig“ / „doch nötig“); nach jedem Schreiben
  liest das CLI den Stand zurück und vergleicht ihn mit dem Folgezustand, sonst `SAVED_RESPONSE_UNREADABLE`. Neue öffentliche
  Fehlerpunkte `festival_setup_nicht_gefunden`, `festival_setup_keine_festwurzel`, `festival_setup_kein_fest`,
  `festival_setup_schritt_unbekannt`.
- Zugang einer Test-Persona neu ausstellen (Vertrag persona-grant-reissue v1, angenommen für DEV; nur DEV): neue Aktion
  `cai.persona.06.reissue` (kritisch, Vorschau mit dem aktiven Zugang) und `comvenio persona reissue --persona <user_id> --yes`.
  Das Secret entsteht lokal, liegt zuerst als vorbereiteter Eintrag `dev|reissue|<user_id>` im Schlüsselbund und wird bei
  unklarem Ausgang mit demselben Secret wiederholt; gesendet wird nur sein SHA-256, keine Ausgabe zeigt es. Neue Fehlercodes
  `PERSONA_REISSUE_SELF`, `PERSONA_REISSUE_UNKNOWN`, `PERSONA_REISSUE_REJECTED`, `PERSONA_REISSUE_RATE`,
  `PERSONA_REISSUE_SUPERSEDED`.
- „Ich helfe gern“ und Festtag an Aufgaben (Verträge shift-confirmation v1.1 § 7 und festival-areas v1 § 3 Nr. 5, angenommen
  für DEV; nur DEV): neue Aktion `cai.task.15.help_offer` mit `help_offer_get`, `help_offer_set`, `help_offer_withdraw`
  (eigenes Angebot, ohne Körper, Verein als Abfrageparameter), `help_offers_list` mit `nur_ohne_einsatz` (nur Kennungen:
  `member_id`, `einsatz`, `anfrage_offen`), `help_offers_mine` und `help_offer_withdraw_mine`. Eine Antwort anderer Form nach
  dem Speichern ist `SAVED_RESPONSE_UNREADABLE` mit der Kennung. `cai.task.05.create`, `cai.task.06.bulk` (je Aufgabe) und
  `cai.task.07.update` nehmen `day_event_id` (UUID oder `null`); fehlt der gesendete Tag in der Antwort, ist das
  `SAVED_RESPONSE_UNREADABLE`. Neue öffentliche Fehlerpunkte `help_offer_<code>` und `task_day_<code>`; 503
  `pruefung_nicht_moeglich` des Aufgaben-Dienstes gilt als „nichts geschrieben“.

- Durchsage an Helfer und Nachschub per CLI (Vertrag festival-announcement v1.1 § 8, angenommen für DEV; nur DEV):
  neue Aktion `cai.event.46.announce`: `announce` fordert nur die Vorschau des Event-Dienstes an (Zahl, Kreis, Push) und
  verlangt die Bestätigung; erst `action confirm` sendet mit der gebundenen Vorschau und einem aus dem Idempotenzschlüssel
  gebildeten Schlüssel. 201 und 200 sind Erfolg; hat sich der Kreis geändert, nennt der Grund die neue Zahl und das CLI
  sendet nicht selbst nach. `list` (Lesestand nur als Zahl) und `mine`. Neue Aktion `cai.event.47.supply_requests` mit
  `list`, `mine`, `report`, `uebernehmen`, `gebracht`, `zurueckgeben` (je mit `version`). Neue öffentliche Fehlerpunkte
  `festival_announcement_<code>` und `festival_supply_<code>` für jeden Code aus § 10, dazu `empfaenger_nicht_ermittelbar`
  (503, nichts gesendet). Der Client liest Ablehnungen der Form `{"code": …}` ohne `detail` wie einen codierten `detail`.

- Lage und Einsatz je Festtag (Vertrag festival-overview v1.1 § 8, angenommen für DEV; nur DEV): `cai.event.41` nimmt
  `operation` `festival_overview` (neu mit optionalem `tag`; die Antwort trägt `tag`, `festweit`, `tage`, `orte`,
  `schichten_bezug`) und `einsatz_kontakte` (Ansprechpartner im Einsatz, lesend). `cai.event.42` setzt je Art und Vorlage
  `im_einsatz_nennen`; `cai.event.14` kennt `dienstnummer` nur mit ausdrücklicher Bestätigung (`dienstnummer_bestaetigt`,
  Vorschau und `action confirm`). Beide Schreibwege lesen nach dem Speichern zurück; `null` bleibt `null`.
- Tagesauswahl der Bereichsseite (Vertrag event-seite-geruest v5.8 § 3, § 7, angenommen für DEV; nur DEV): `cai.event.35`
  nimmt den Slot `{"kind":"event.tagwahl"}` (Form wie `event.hier`, nur `title`); er zählt als Slot. Die Tagesmarken
  `data-cv-tag="wort|titel"`, `data-cv-tag-link` und `data-cv-alle-tage` und ein Beispiel der Vorlage `bereich` stehen in
  der Doku. Ort, Werte und Anzahl prüft der club-service; `vokabular_kontext`, `vokabular_attribut` und `vokabular_anzahl`
  kommen unverändert beim Aufrufer an.
- Festtage eines zusammengeführten Fests per CLI (Vertrag festival-areas v1 § 2.3, § 2.4, § 3.6, § 4.2, § 8 und menu-sold-out-staff v1.1 § 5, angenommen für DEV; nur DEV):
  `cai.event.09` mit `days_show` (Tageszeilen mit Anzahlen), `day_set` (an die `version` gebunden, liest die gespeicherte Zeile zurück)
  und `hours_day_set` (nur die Fenster eines Tags); `cai.event.10 add|remove|clear` und `cai.event.11 add` mit `day_event_id`
  (`clear` mit `day_event_id` oder `alle_tage`); `cai.event.28` mit `day_rule`, `day_rule_reset` (Kartenregel je Festtag, mit
  Bestätigung), `day_rule_show` und `sold_out` mit `day_event_id` (die Antwort muss den Tag nennen). Die Codes der Dienste kommen als
  `area_day_<code>` mit festem Satz (`area_day_tag_hat_eintraege` mit den Anzahlen, `area_day_bereich_gehoert_zum_fest` mit der
  Kennung des Fests). Ein 503 `pruefung_nicht_moeglich` des Event-Dienstes gilt wie beim Speisekarten-Dienst als „nichts geschrieben“.

- Festtag oder Event löschen, Stufe 1: nur die Vorschau (Vertrag event-loeschen v1 § 2.1, § 7, § 11, angenommen für DEV;
  nur DEV): neue Aktion `cai.event.45.event_delete` mit `preview` (Trockenlauf des Löschens, speichert nur den Bericht,
  löscht nichts, ohne Bestätigung). Die Antwort reicht den Bericht unverändert in `bericht` durch (nur die Felder aus
  § 2.1 und die Zusätze der Stufe 1, nie Kennungen von Personen) und fasst ihn in `zusammenfassung` zusammen (Art, Zahl
  der Events, Sperrgründe, nötige Bestätigungen, Summen je Bereich, „nicht geprüft (Stufe 3)“, `gueltig_bis`); die
  Textausgabe zeigt die Zusammenfassung mit `deletion_run_id` und `plan_hash`. Neue öffentliche Fehlerpunkte
  `event_delete_<code>` für `event_nicht_gefunden`, `recht_wurzel_noetig`, `fest_wird_umgestellt`, `lauf_unterbrochen`
  und `loeschung_laeuft`. `run`, `status`, `deleted_list` und `restore` folgen in Stufe 2.

- Bereiche eines Fests zusammenführen per CLI (Vertrag festival-areas v1 § 7, § 8, angenommen für DEV; nur DEV):
  neue Aktion `cai.event.44.area_merge` mit `status` (Stand und letzte Läufe), `dry_run` (schreibt nur den Bericht,
  ohne Bestätigung; optional `entscheidungen` „festbereich_gewinnt“ je Tagesbereich und Festtag), `run` (mit
  Vorschau und Bestätigung, gebunden an `merge_run_id` und `plan_hash`; die Vorschau hält bei unbekanntem Lauf,
  anderem `plan_hash`, Sperren oder laufender Umstellung an), `rollback` (mit Bestätigung) und `compare`. Die
  Textausgabe zeigt beim Trockenlauf und Lauf die Zusammenfassung (Paare je Art, Hochstufungen, Sperren je Grund,
  Zeilen je Tabelle und Aktion, Dienste mit Status) mit `merge_run_id` und `plan_hash`; die volle Zeilenliste gibt es
  mit `--json`. Die Antworten sind getypt (nur Kennungen, Codes, Zahlen; Dienste mit Kurznamen). Neue öffentliche
  Fehlerpunkte `area_merge_<code>` für die dreizehn Codes des Dienstes (auch `kein_mehrtagesfest`), `area_merge_lauf_abgebrochen` mit Schritt,
  Dienst, Ursache und Zurückgespieltem.

- Notbremse und Moderation der Momente per CLI (Vertrag guest-feed v2.1, angenommen für DEV; nur DEV):
  `cai.event.36… moderation` liefert die Felder aus guest-feed v2 (`pruefung`, `vorlage_grund`, Ort, `leinwand_wunsch`,
  `leinwand`, `personen`, `meldung_offen`, `vorlaeufig_verborgen`, `freigabe_stand`, `meldungen`), ohne Name und
  Kontakt der Meldenden, ohne E-Mail des Gasts und bei `pruefung = auffaellig` ohne Bildadresse (`bild_hinweis`:
  „Bild auffällig, im Planer ansehen“). `approve` nimmt `leinwand`, zeigt in der Vorschau Wunsch, Ort, Personen,
  Prüfung und offene Meldungen und sendet in der Bestätigung genau den `freigabe_stand` der Vorschau; die 409 des
  Dienstes (`neu_pruefen`, `leinwand_nicht_erlaubt`, `meldung_offen`) werden ohne zweiten Versuch weitergegeben. Neu:
  `leinwand` (aus: sofort, an: mit Bestätigung) und `report_decide` (immer mit Bestätigung, `begruendung` Pflicht,
  `weitere_report_ids`). Jeder Schreibschritt prüft vorher, dass Beitrag oder Meldung in der Moderationsliste dieses
  Events steht (`feed_post_unknown`, `feed_report_unknown`; ersetzt `feed_post_not_in_event`). Neue Aktion
  `cai.event.43.live_pause` (`get`, `set`): die Notbremse an sofort, aus nur mit Bestätigung, nur über
  `PUT /events/{id}/live-pause`. Neue öffentliche Fehlerpunkte: `neu_pruefen`, `leinwand_nicht_erlaubt`,
  `meldung_offen`, `bereits_entschieden`, `nur_entfernen`, `live_pause_requires_festival`.

- Gastvereine per QR, Planer-Seite (Verträge event-festival-guest-clubs v6 § 11, event-festival-public-sections
  v4 § 4, event-festival-catering v4.2 § 4, event-lageplan-3d v5 § 5; nur DEV): neue Operationen in
  `cai.event.29…`: `capabilities`, `lock_code` (kritisch, `include_view_codes`), `view_codes_summary`,
  `revoke_view_codes` (kritisch), `link_requests`, `link_request_decide` (kritisch, `approve`/`reject`),
  `guest_settings_get`, `guest_settings_set` (Echo-Prüfung), `guest_program_get`, `guest_program_set` (kritisch),
  `guest_surroundings_get`, `guest_surroundings_set` (kritisch, `rights_confirmed`, erste Anlage mit
  `If-None-Match: *`) und `guest_surroundings_delete` (kritisch). Kein Brief-Code, keine Route mit dem Code des
  Gastvereins, kein Code in einer Ausgabe. `cai.event.30… set` nimmt `assembly_at`, `assembly_plan_id`,
  `assembly_place_id` und `confirm_drop_assembly_group_ids`, zeigt die Positionen eines 409 und meldet fehlende
  Felder im Echo als nicht gespeichert. `cai.event.32… set` nimmt `service_area_id`, `service_until`,
  `guest_note` und `confirm_drop_meal_ids`. Vor jedem Schreiben dieser Angaben liest das CLI die Fähigkeiten des
  Dienstes; ein älterer Dienst ergibt „Dienst zu alt“ (`guest_service_too_old`), nichts wird geschrieben. Neue
  öffentliche Fehlerpunkte: `guest_service_too_old`, `guest_plan_not_in_festival`, `parade_assembly_other_group`,
  `parade_assembly_dropped`, `meal_service_lost`, `guest_surroundings_ids_taken`, `guest_surroundings_main_plan_only`.

- Schichten mit Zusage, Freigabe und Anfrage (shift-confirmation v1 § 10, nur DEV): `cai.task.05/06/07`
  nehmen `self_takeover` (Freigabe zur Übernahme) und geben `self_takeover` und `besetzung` unverändert
  aus. `cai.task.08.assign` sendet den Abfrageparameter `zustaende=1` (kein eigener Kopf) und nennt
  `state` und `bestaetigt_durch`; ohne Freigabe ist ein Selbsteintrag eine Anfrage. `cai.task.12`
  bekommt `confirm` (Anfrage bestätigen), `reject` (Anfrage ablehnen, mit Bestätigung, Antwort
  `{rejected: true, id}`) und `respond` (Einladung zu- oder absagen, Absage `{declined: true, id}`);
  `list`, `show` und eingebettete Einteilungen behalten `state`, `bestaetigt_durch` und
  `state_changed_at`. Die Ablehnungen des Dienstes (`anfrage_noetig`, `schicht_voll`,
  `zustand_passt_nicht`, `schicht_begonnen`, `schicht_vorbei`, `schicht_abgesagt`,
  `schicht_abgeschlossen`, `keine_schicht`, `typwechsel_mit_einteilungen`, `einteilung_nur_planer`,
  `mitglied_unbekannt`, dazu `ueberschneidung`, `nicht_gefunden` sowie 503 `mitglied_nicht_pruefbar` und
  `mitglieder_nicht_verfuegbar` als „nichts geschrieben“) erreichen die Person mit Grund. Eine gespeicherte Antwort in anderer Form ist
  `SAVED_RESPONSE_UNREADABLE` mit der Kennung der Einteilung, nie `OUTCOME_UNKNOWN`.
- Texte der Veranstaltungsseite (event-copy v1, nur DEV): `cai.event.23.copy_set_reset` kennt
  `keys` (Verzeichnis der anzeigbaren Textschlüssel, ohne Anfrage; Filter `ort` und `herkunft`) und
  `list` (gesetzte Werte mit „anzeigbar“ und „sichtbar“, tragendes Event, Seite, Phase). `set` prüft
  Schlüssel und Werte vor dem Senden und sendet bei einem Fehler nichts; neuer Fehlercode
  `COPY_KEY_NOT_SHOWN` („Text wird nicht angezeigt: <Schlüssel>.“, `keys` in `--json`), dazu
  `copy_event_not_carrier` (`event_id`) und `copy_value_invalid: leer|zu_lang|kein_text` (`keys`).
  Nach `set` meldet die Antwort je Text, ob er auf dieser Seite derzeit sichtbar ist (Warnung, kein
  Fehler). `reset` nimmt `keys` (1 bis 100 beliebige gespeicherte Namen) oder wie bisher `key`.
- `cai.club.41.event_copy_defaults` (event-copy v1 § 5.4, nur DEV): `list`, `set`, `reset` der
  Vereinsstufe, der Vorgabe für alle Veranstaltungen des Vereins; ein Text am Fest geht vor.
- Gerüst der Eventseite: Copy-Slot `{"kind":"event.copy","config":{"key":"…"}}` (Stufe 9,
  `formen_stand` 9, `formen_stand_noetig` 9); neue Ablehnung `scaffold_invalid: copy_key`.
- Doku: Abschnitt „Texte der Veranstaltungsseite“ mit erzeugter Tabelle aller Textschlüssel.
- Sponsorflächen im 3D-Plan (Vertrag event-lageplan-3d v3.2, nur DEV): neue Action
  `cai.plan.17.surfaces` (`show`, `set`). Belegt die Flächen `flaeche_*` des Modells mit Sponsoren
  und Partnern des Fests; `set` mit Bestätigung und `expected_etag`, `show` nennt die Kennzeichnung.
- Festrollen frei einstellen (Vertrag festival-roles v1, nur DEV): neue Action
  `cai.event.42.festival_role_types` (`get` mit `durchsicht`, `set`, `suggestions`, `templates_get`,
  `templates_set`) für die Arten eines Fests und die Vorlagen des Vereins. `set` und `templates_set` sind
  bestätigungspflichtig und schreiben mit `If-Match`; Umbenennen gilt sofort, ohne Zusatzfrage und ohne
  `confirm_consent_scope`. `cai.event.40.festival_roles` reicht `role_type_id` und `role_label` durch, `set`
  nimmt `role_type_id` (`role` nur noch für ältere Aufrufer), die Vorschau sagt „Festrollen geben keine
  Rechte. Wer planen soll, braucht eine Rolle im Verein.“ und bei geändertem Namen oder Mitglied „Neue
  Person: Einwilligungen bitte neu erfassen.“. Ein älterer Stand wird erkannt
  (`festival_role_types_unavailable`), nichts wird geschrieben. Die Durchsicht des Festprofils listet die
  öffentlichen Bezeichnungen der Arten. Neue öffentliche Fehlerpunkte: `festival_role_types_unavailable`,
  `festival_role_type_has_persons`, `festival_role_templates_other_club` und die Sätze der Festrollen-Arten
  (siehe `docs/fehlerbilder.md`).

- `cai.event.41.festival_overview` (festival-overview v1 § 8, nur DEV): liest die Lage eines Fests
  (Kennzahlen, „Diese Woche“, Fristen) unverändert, wie der event-service sie rechnet. `null` bleibt
  `null`, `unvollstaendig` und `zustaende_bekannt` fehlen nie; eine Antwort ohne diese Felder oder
  ein gescheitertes Lesen ist ein Fehler, nie ein leerer Stand. Festtag und Veranstaltung ohne
  Festprofil antworten mit `festival_overview_not_root` bzw. `festival_overview_not_festival`.
- Umgebung des 3D-Lageplans (`cai.plan.16.surroundings`: `show`, `set`, `remove`, nur DEV; Vertrag
  event-lageplan-3d v3): Orte, Wege, Legende, Umgebungsbild und Flächenbilder in Metern des Modells.
  `set` schreibt mit `If-None-Match: *` (`create: true`) oder `If-Match` (`expected_etag`), zeigt in der
  Vorschau die Bestätigung des Vertrags wörtlich; `show` listet alle öffentlichen Texte und Bilder zur
  Durchsicht und warnt (Festzugweg ohne `map_plan_id`, `polyline` daneben, Start- und Zieltext bei mehr
  als 5 m Abstand, fehlender Flächenknoten). Ein älterer Dienst wird erkannt (`surroundings_unknown_service`),
  nichts wird geschrieben. `cai.plan.14.model`: `model_persons` (der Dienst lehnt Namen vorerst mit
  `plan_3d_invalid: persons_unavailable` ab, jetzt mit verständlichem Grund), `surface_nodes`,
  `persons_withheld`, und beim Modelltausch mit gesetzter Umgebung die Bestätigung `origin_unchanged`.
- Festzug (Vertrag event-festival-public-sections v3): `flag` und `role_ids` je Gruppe (Weglassen behält;
  `carryover_lost` aus dem Kopf `X-Parade-Carryover-Lost`; ein älterer Dienst bekommt Fahne und Personen
  nicht gesendet und die Antwort sagt das), `start_text` und `end_text` der Route, `festordnung` im
  Festprofil mit Echoprüfung, `durchsicht` am Profil (alle öffentlichen Freitexte). Neue Action
  `cai.event.40.festival_roles` (`get`, `set`, nur DEV): Festrollen mit Einwilligung je Zweck
  (`consent_parade`, `consent_plan`, je mit eigener Zeit und Textfassung).
- Tischdeckenfarbe des Gastvereins (Vertrag event-festival-guest-clubs v5): `cloth_color` in
  `cai.event.29… respond`; ohne `club_color` in der eigenen Einladung (älterer Dienst) sendet das CLI die
  Farbe nicht und sagt das, Zu- oder Absage gehen trotzdem. `effective_cloth_color` in `list`.
- Neue öffentliche Fehlerpunkte: `plan_surroundings_invalid: <Teil>`, `surroundings_version_conflict`,
  `surroundings_unknown_service`, `surroundings_origin_unconfirmed`, `plan_3d_invalid: persons_unavailable`,
  `plan_3d_invalid: persons`, `parade_role_not_in_festival`, `parade_route_without_anchor`,
  `cloth_color_invalid` (siehe `docs/fehlerbilder.md`).

### Changed

- `cai.event.28` `sold_out` (menu-sold-out-staff v1 § 5, nur DEV): schaltet je Artikel über
  `PUT /menu/events/menus/{event_menu_id}/sold-out/{menu_item_id}` mit `{"sold_out": bool}` statt die
  ganze Liste `sold_out_item_ids` zu ersetzen; Eingabe `menu_item_id` und `sold_out`, Ausgabe mit
  `sold_out` und `version`. Eine Antwort in anderer Form ist `SAVED_RESPONSE_UNREADABLE` mit der Kennung
  der Karte; 503 `pruefung_nicht_moeglich` heißt „nichts geschrieben“, nie ein unbekannter Ausgang.

- Kennfarbe eines Bereichs (area-color-palette v1, nur DEV): `cai.event.09` `add`, `update` und
  `bulk` nehmen als `color` nur einen Wert der festen Palette (13 Farben, groß oder klein) oder
  `null`; die Ablehnung nennt die erlaubten Werte, ebenso `farbe_nicht_in_palette` des Diensts.
  `update` ohne `color` sendet kein Farbfeld. Die Palette ist eine Kopie der Fixture des
  event-service mit Prüfsumme. Eine unlesbare Antwort auf `update` nennt die Kennung des Bereichs.
- `cai.event.09` `copy` nimmt und sendet `source_area_ids` statt `source_event_id` (das Feld, das
  der Dienst verlangt); Quellbereiche und Ziel-Festtage müssen zum gewählten Verein gehören.
- `cai.event.39.festival_requests` (event-anfrage v1.2, nur DEV): Lesen und Bearbeiten verlangen
  `manage_events`, die Übernahme zusätzlich `manage_sponsors` in der Zielabteilung. Eine
  Wiederholung von `status` mit demselben Idempotenzschlüssel liest die Anfrage vorher mit den
  heutigen Rechten nach; ohne Recht kommt ein Fehler statt des gespeicherten Ergebnisses.

- Neuer öffentlicher Fehlercode `SAVED_RESPONSE_UNREADABLE` („Gespeichert, die Antwort des Dienstes
  war aber nicht lesbar.“): Hat Comvenio eine schreibende Action gespeichert (Antwort 2xx), passt
  die Antwort aber nicht zur erwarteten Form, meldet der Connector diesen Code statt
  `OUTCOME_UNKNOWN`, für alle Bereiche an einer Stelle. Die Meldung nennt die Kennung des
  gespeicherten Eintrags (`saved_id`), wenn sie sicher feststeht. Derselbe Idempotenzschlüssel ist
  danach nicht gesperrt: ein erneuter Aufruf bekommt dieselbe Meldung und schreibt nichts doppelt.
  `OUTCOME_UNKNOWN` bleibt für Zeitüberschreitung, Verbindungsabbruch und Serverfehler nach dem
  Senden.
- Antwortet Comvenio auf einen Schreibaufruf mit 2xx, aber ohne JSON, heißt das ebenfalls
  `SAVED_RESPONSE_UNREADABLE` (ohne Kennung) statt `OUTCOME_UNKNOWN`.
- Neuer öffentlicher Fehlercode `FIELD_NOT_SAVED` („Feld nicht übernommen: <Feld>.“, homepage-datenanker
  v1.5.3, nur DEV): Fehlt nach einer angenommenen Änderung beim Zurücklesen ein gesendetes Feld
  (bisher `CONFLICT` `field_not_saved`, beim Kunden als `OUTCOME_UNKNOWN` mit 24 Stunden Sperre),
  nennt die Meldung das Feld; das Feld gilt weiter als nicht gespeichert, auch ein gelöschter Wert,
  den das Zurücklesen nicht zeigt. Der Aufruf ist nicht gesperrt: derselbe Schlüssel sendet die
  Änderung erneut; nach einem Anlegen nennt die Meldung die Kennung des angelegten Eintrags, und
  derselbe Schlüssel antwortet gleich, ohne doppelt anzulegen.

### Added

- Interne Marker im Geländeplan (Vertrag event-lageplan-marker-sichtbarkeit v1, nur DEV):
  `cai.plan.08` nimmt `is_public` (nur `true`/`false`) in `create` und `update`. Vor dem Schreiben
  prüft das CLI, ob der Dienst das Feld kennt; sonst `marker_visibility_unsupported` ohne
  Schreiben. Eine Antwort mit anderem Wert gilt nicht als gespeichert.

### Changed

- `cai.event.38.public_anchor_sources` `program` zeigt dieselbe Menge wie das Programm der Festseite:
  auf einem Fest mit veröffentlichten Festtagen deren Programme in Tagesreihenfolge (je Tag nach
  Beginn, dann Reihenfolge), ohne die Punkte am Fest selbst; Punkte ohne Uhrzeit und ohne
  `time_label` entfallen wie auf der Seite. Vorher las die Operation nur das Fest selbst und war auf
  einem Fest, dessen Programm an den Festtagen hängt, leer. Die Doku sagte „der Parent zeigt nur das
  Aggregat“; sie nennt jetzt, was die Seite zeigt, und dass `moments` ohne `day_event_id` nur die
  Momente des genannten Events liest.

- „Supported by“ ohne Bestätigung (homepage-datenanker v1.5.2, nur DEV): die Operation
  `link_support_confirm` an `cai.event.18` entfällt; `link_update` nimmt `unpaid_support_confirmed`
  nicht mehr an. Bei Gegenleistung setzt der Verein `is_sponsored`.

### Fixed

- `cai.event.23.copy_set_reset` `set` sendet die Werte unter `copy`, wie der event-service sie
  verlangt; vorher scheiterte jedes `set` mit 422. Die Doku nennt das Schlüsselformat und die Texte
  der Festseite (`speisekarte.meide_hinweis`, `speisekarte.meide_hinweis_kurz`,
  `speisekarte.meide_ohne_zuordnung`, `sponsoren.unterstuetzt`).

### Added

- Planungswarnungen und feste Ablehnungen (fest-planungswarnungen v1, nur DEV): `cai.event.13`
  (`list`, `add`, `update`), `cai.event.09` (`hours_show`, `hours_set`) und `cai.task.05` bis `09`
  zeigen das Feld `warnings` der Dienste als `{code, text, member_id?}` mit den festen Texten der CLI;
  ein unbekannter Code wird `unbekannt`, ohne Feld bleibt es weg. Neue Gründe
  `hours_invalid: <grund>` (`ende_vor_beginn`, `zu_lang`, `tag_passt_nicht`, `ueberschneidung`) und
  die Tisch-Codes `table_occupied`, `table_occupation_changed`, `table_two_parties`,
  `table_number_taken`, je mit „Es wurde nichts geändert.“. Die eigene Prüfung „Ende nicht nach dem
  Beginn“ von `hours_set` meldet jetzt `hours_invalid: ende_vor_beginn`.

- `cai.event.39.festival_requests` (event-anfrage v1 § 3.3, § 3.6, § 4.4, nur DEV): Festanfragen des
  Vereins lesen (`list`, Inhalt nur mit `inhalt: true`), als beantwortet markieren oder wieder öffnen
  (`status`), eine Sponsoranfrage in die Sponsorenverwaltung übernehmen (`take_over`, mit Vorschau
  und Bestätigung) und löschen (`delete`, weich oder `endgueltig`, mit Vorschau und Bestätigung).
  Antworten auf Schreibvorgänge und Vorschauen tragen keinen Inhalt der Anfrage. Neue Gründe
  `festival_request_not_found`, `festival_request_target_invalid`.
- `cai.event.38.public_anchor_sources` `live` (event-live-status v1 § 5): der Live-Status, den die
  Festseite zeigt, zur Uhr des Dienstes; ohne Zeitpunkt, weil die öffentliche Abfrage keinen annimmt.

- Slot `event.powered` der Eventseite (event-seite-geruest v5.6, nur DEV): das Zeichen „powered by
  Comvenio“ als Plattformbaustein, ohne Konfiguration (`config` fehlt, `null` oder `{}`). Schreibstand 8:
  `formen_stand` nimmt 0 bis 8, `show` nennt `formen_stand_noetig: 8` bei `event.powered` und weiter 7
  bei nur einem Video; ohne `formen_stand` sendet die CLI weiter 6. Neuer Grund `slot_platz`.

- Felder der Festseite nach Mockup F3.1 (homepage-datenanker v1.5, nur DEV): `cai.event.04.update`
  setzt die Festtagsfelder `day_title`, `day_color`, `day_image_file_id`, `day_image_alt`,
  `day_image_credit` und `day_image_kind`; `cai.event.09` (`update`) die Bildart `image_kind`, der
  Kategoriefilter von `cai.event.38` kennt `fun`; `cai.event.13` den Ortstext `place_text` mit
  festem Datenschutzsatz (`place_text_notice`); `cai.plan.04.update` den Planungsstand
  `public_stand_date` mit festem Hinweis (`notice`). Neue kritische Operation
  `link_support_confirm` an `cai.event.18` bestätigt „Supported by“ (unentgeltlich) mit Vorschau
  und festem Satz; `link_update` kann die Bestätigung nur entfernen. Jede dieser Änderungen gilt
  erst nach erfolgreichem Zurücklesen als gespeichert, sonst `field_not_saved`. Neue Gründe mit
  festem Satz: `program_place_with_area`, `day_image_invalid[: <grund>]`,
  `day_image_check_unavailable`, `support_and_sponsored`, `plan_stand_in_future`. Doku (de/en)
  nennt dazu die Themafarben `text-hell`/`text-dunkel` und `fuss`/`fuss-text` (event-seite-geruest v5.5).
- Momente der Eventseite bearbeiten (nur DEV): `cai.event.36…` nimmt die Operation `edit` mit
  `post_id` und `changes` (`body` höchstens 500 Zeichen, `title` höchstens 200 Zeichen). Kritisch
  mit Vorschau und `action confirm`, Recht `manage_events` im Verein des Events; der Beitrag muss
  zum genannten Event gehören. Comvenio lässt nur die Person bearbeiten, die den Beitrag
  geschrieben hat, und prüft den neuen Text erneut; die Antwort nennt den Stand danach
  (`moderation_status`). Eine Ablehnung erreicht die Kundschaft als `feed_post_not_editable`.
  Die Doku nennt zudem, dass `cai.event.04.update` Titel, Beschreibung und Zeiten eines
  Festtags ändert (de/en, Fehlerbilder).
- Live-Status der Festseite (event-live-status v1, nur DEV): `cai.event.35.page_scaffold` nimmt
  bei `preview` den optionalen `zeitpunkt` (Datum und Uhrzeit mit Versatz); die Vorschau rechnet
  Phase und Status für diesen Zeitpunkt, die Antwort nennt ihn. `cai.event.13…` gibt bei `add`
  und `update` zu `ende_fehlt: true` den Satz der Planung als `hint` aus („Ohne Ende zeigt die
  Festseite nicht, dass dieser Punkt gerade läuft.“). Die Doku nennt die neuen Felder der
  Datenanker (`status_text`, `offen_bis`, `oeffnet_um`, `jetzt_titel`, `ende`, `laeuft`,
  `heute`) und die Vorschau mit Zeitpunkt (de/en, Fehlerbilder).
- Doku zu event-seite-geruest v5.2 (nur DEV, keine neue Form): Kartenplatz in der Vorlage
  `bereich`, `--karte-akzent` als geerbter Eingang mit Ersatzkette, Akzent als Schrift erst ab
  4,5:1 (`--karte-akzent-schrift`), Schutz der Pflichtangaben mit Ersatzanzeige, der Kasten ohne
  Karte mit seinen festen Texten und die Schwellen von `bewegung_endzustand`.
- Eventseite mit den Formen von event-seite-geruest v5 (Stufe 6 nach v5.1):
  `cai.event.35.page_scaffold` nimmt die Slots `event.hier`, `event.tischplan` (mit `area_id`)
  und `event.karten_alle`, die Datenquellen `festtag` und `festtag_bereiche` für die Vorlage
  `festtag`; die CLI meldet Gestaltungsstufe 6. Die Gründe `data_source_context`,
  `data_filter_forbidden`, `tischplan_bereich` und `bewegung_endzustand` erreichen die Kundschaft
  mit ihrem festen Wort und einem Satz.
- Bild am Bereich (homepage-datenanker v1.4 § 1.2): `cai.event.09…` setzt mit `update` die Felder
  `image_file_id`, `image_alt` (höchstens 200 Zeichen) und `image_credit` (höchstens 120 Zeichen),
  `null` leert; `show` und `list` zeigen sie, die öffentliche Ankerquelle `area`/`areas` auch.
  Neue Gründe `area_image_invalid: <grund>`, `area_image_check_unavailable` und
  `area_hours_migrated` mit eigenem Satz (Fehlerbilder de/en).

### Changed

- `cai.event.09…` pflegt Öffnungszeiten nur noch über die Zeitfenster (`hours_set`, `hours_show`;
  homepage-datenanker v1.4.2 § 2): `add`, `update` und `bulk` nehmen `opens_at` und `closes_at`
  nicht mehr an und lehnen sie mit einem Hinweis auf `hours_set` ab. Die Doku zu
  `theme_take_over` nennt Rangfolge, `--cv-farbe-<name>`, die Rollennamen und genaue Namen
  (v1.4.1).

- Eventseite Stufe 3 (event-seite-geruest v4 § 5, § 6, § 12): `cai.event.35.page_scaffold`
  nimmt in `set` und `preview` `assets` (benannte Bilder der Vereinsablage, höchstens 16;
  fehlt das Feld, bleibt der Stand, `null` leert) und nennt `datei_verweise`; neuer Slot
  `event.speisekarte`; neue Operationen `menu_template_show`, `menu_template_set`,
  `menu_template_delete` (Kartenvorlage) und `theme_take_over` (Design-Thema), die
  schreibenden kritisch mit Bestätigung, Scope `event.write`. Die CLI meldet Gestaltungsstufe 3.
- `cai.club.15.font_upload` nimmt `weight` und `style` (nur zusammen): die Datei kommt als
  Schnitt zur Familie, die Font-ID der Familie bleibt.
- `cai.data.06.upload` nimmt `typ` (`thema`, `kartenvorlage`, `untertitel`); das CLI prüft
  Endung, Größe und Inhalt vor dem Hochladen, `.vtt` ist als Text erlaubt.

### Fixed

- Ein Aufruf über 100 KiB (Vorgabe des JSON-Parsers, den das MCP-SDK einhängt) endete als
  `VALIDATION_FAILED` „Die Anfrage ist ungültig.“ ohne Grund. Der Connector hängt jetzt einen
  eigenen Parser mit 256 KiB (262144 Bytes) je Aufruf ein und antwortet darüber mit HTTP 413 und
  einem Grund, der Größe und Grenze nennt; die Doku (de/en) nennt die Grenze je Aufruf.
- `scaffold_invalid: data_preis_unvollstaendig` (homepage-datenanker v1.5 § 5.2) erreicht die
  Kundschaft mit festem Satz, auch hinter einer Phase und im eigenen Kopf, statt als bloßer Code.

- Gastvereine eines Fests (`cai.event.29…`): Eine abgelehnte Einladung eines Comvenio-Vereins
  nennt jetzt den Grund („Vereine müssen in derselben Gemeinschaft oder befreundet sein“) statt
  einer allgemeinen Rechte-Meldung; die Vorschau von `invite` prüft das schon vor der
  Bestätigung. Die Meldung `festival_switch_on_needs_versions` und die Doku nennen die Fassung
  des Datenschutzhinweises aus `mine` (`privacy_notice.text_version`), die `respond` als
  `privacy_notice_version` nimmt.
- `RATE_LIMITED` nennt die tatsächliche Wartezeit der Antwort (`retry_after_seconds`, auch in
  `--json`) statt immer „nach einer Minute“; Uploads und Importe haben ein Stundenlimit.
- `cai.menu.12.allergen_review confirm` sagt bei veralteter Fassung (HTTP 412)
  jetzt klar, was zu tun ist: Grund `allergen_review_stale` mit dem Satz, dass
  sich seit der Prüfung eine Rezeptur oder Zutat geändert hat und der Artikel
  mit `review` neu geladen, erneut geprüft und mit der neuen `version` bestätigt
  werden muss. Fehlt die Fassung beim Dienst (HTTP 428), lautet der Grund
  `allergen_review_version_missing`. Bisher stand dort nur der allgemeine
  `CONFLICT`- bzw. `VALIDATION_FAILED`-Text ohne Grund.
- Öffentliche News (`cai.news.01.list`, `cai.news.02.show` im Modus
  `public`, öffentliche Abteilungsnews) geben keinen Autorennamen mehr aus.
  Bisher stand dort der volle Name der Person, die den Beitrag verfasst hat,
  sobald die Antwort ihn enthielt. Das Feld `author_display_name` entfällt in
  der Ausgabe; das Ausgabeschema lässt es nur noch übergangsweise zu.
- `cai.homepage.02.apply` nimmt das Feld `slots` am Baustein `custom_html`
  an — die benannten Slots des neuen Gerüstformats. Bisher lehnte das
  Eingabeschema jede Seite im neuen Format ab, weil das Feld in der
  Widget-Registry fehlte. Aktive Inhalte in Slots bleiben gesperrt.
- Scheitert die Anmeldung mit einem Maschinen-Grant (`AUTH_REQUIRED`), nennt
  das CLI nicht mehr `comvenio login`, sondern nur den Weg über die
  Vereinseinstellungen › Automation.
- `whoami` zeigt ohne übertragenen Namen nicht mehr „? <?>“, sondern wessen
  Anmeldung es ist (OAuth oder Maschinen-Grant), dazu die Scopes der Verbindung.
- Fehlt einem Grant `club.read`, endet `whoami` mit `SCOPE_REQUIRED` samt Hinweis
  statt mit `UNKNOWN_ERROR`.
- Ist der Connector nicht erreichbar (Name nicht auflösbar, Verbindung
  abgelehnt), lautet der Fehler `UPSTREAM_UNAVAILABLE` statt `UNKNOWN_ERROR`.

### Added

- Freie Eventseite (`cai.event.35.page_scaffold`): Ansichten mit eigener
  Adresse `#/name`, Anzeige-Dialoge, „Bild groß“, die Vorlage `bereich` und
  erweiterter Richtext. Die Grenzen zählen je Teil (Hauptgerüst 60, Ansicht
  20, Dialog 10, Vorlage 20, zusammen 200, Kopf 20); die CLI lehnt vorab nur
  ab, was in jedem Fall zu viel ist. `set` und `preview` senden mit, welche
  Gestaltungsformen die CLI kennt, damit eine ältere CLI neuere Formen nicht
  unbemerkt überschreibt (`scaffold_neuere_formen`). Neue Fehlergründe:
  `scaffold_too_large: slots_*`, `scaffold_invalid: vokabular_*` und
  `data_ohne_feld`.
- `cai.club.05.design` nimmt in `custom_template_config` den Gerüst-Modus
  `scaffold` und das Flex-Vokabular aus dem Design-Schema an (`look_recipe_id`,
  `hero`, `sections`, `decor`, `type`, `density`, `cornerStyle`, `accentUsage`,
  `bodySurface`, `media`); unbekannte Schlüssel bleiben abgelehnt. Die Antwort
  und `cai.club.03.settings` geben diese Schlüssel samt `landing` zurück,
  `cai.club.03.settings` zusätzlich den Stilkatalog `styles`. `custom_css` ist
  wie beim Dienst auf 32 KiB begrenzt. Das Design-Schema nennt `scaffold` und
  alle Verbote für `custom_css`; die Homepage-Doku erklärt den Gerüst-Modus.

- Zehn Actions für Automatisierungen `cai.club.16.automation_list` bis
  `cai.club.25.automation_delete` über die Routen des ai-service (automatisierungen-07, D16):
  Liste, Optionen, Anzeige, Verlauf mit `club.read`; Anlegen, Ändern, Jetzt ausführen, Löschen
  mit Vorschau und Bestätigung, Pausieren und Fortsetzen mit `club.write`. `comvenio automation`
  bleibt entfallen und nennt jetzt diese Actions.
- Bei `CONFLICT` und `VALIDATION_FAILED` trägt die Fehlerantwort jeder Action den Grund des
  Dienstes (`detail`, Zeile „Grund:“), etwa `automation_changed (live_version: 4)`. Bei
  fehlenden Rechten und unbekannten Objekten bleibt es beim Katalogsatz.
- Neue Action `cai.homepage.05.convert` (Scope `club.write`, lesend): wandelt
  die Homepage-Gerüste des angemeldeten Vereins vom alten Format
  (`data-widget-slot`) in benannte Slots um — der Algorithmus des
  entfallenen Befehls `homepage convert` unverändert, jetzt Teil desselben
  Werkzeugs wie `cai.homepage.01-04`. Antwort: `tabs` (direkt für
  `cai.homepage.02.apply` verwendbar), dazu ein Bericht (`umgewandelt`,
  `offene_stellen`, `katalogklassen_verschoben`, `befunde`, `hinweise`).
  Liest dazu den Stilkatalog (`design_settings.styles`) des Vereins, damit
  Katalogklassen in Slot-Stile wandern. Nichts wird angewendet — das bleibt
  `cai.homepage.02.apply` mit `clear_existing: true` nach ausdrücklicher
  Freigabe. Idempotent: ein zweiter Lauf auf bereits
  umgewandelten Gerüsten meldet einen leeren Bericht.
- `gen:schema` liest — sobald vorhanden — Widget- und Vorlagen-Erklärungen aus
  `widget-erklaerungen.json` (Frontend/web-page, neben `widget-felder.json`)
  und schreibt sie als `beschreibung` je Widget und `template_beschreibung`
  je Vorlage in `src/schema/homepage.json`. `gen:docs` erzeugt daraus in
  `docs/homepage.md`/`docs/en/homepage.md` die neuen Abschnitte „Widgets“ und
  „Vorlagen“; `check:docs` meldet jedes Widget ohne Erklärung einzeln. Die
  Quelldatei existiert im Frontend noch nicht — bis dahin zeigen beide
  Abschnitte ehrlich eine offene Stelle statt erfundenen Texts.
- Anmeldung ohne Browser mit einem Maschinen-Grant des Vereins: Sind
  `COMVENIO_CLIENT_ID` und `COMVENIO_CLIENT_SECRET` gesetzt, holen `whoami` und
  `action list|call|confirm` per Client-Credentials einen kurzlebigen Zugang und
  halten ihn nur im Speicher (keine Zustandsdatei, kein Zugangsdatenspeicher).
  `COMVENIO_ENV=dev` wählt die Testumgebung. Fehlt eine der Variablen, endet der
  Aufruf mit `AUTH_REQUIRED` und nennt sie. Der MCP-Gateway nimmt
  Maschinen-Tokens nur am CLI-Kanal an und nie mit einem gesperrten Scope.
- Warnzeile für Geräte-Token: Läuft ein Aufruf mit gespeichertem Geräte-Token,
  schreibt das CLI eine Zeile auf stderr mit dem Fristende („Dein Geräte-Token
  läuft am TT.MM.JJJJ aus — stell auf comvenio login um.“). Das Datum kommt aus
  dem Token-Status des Kontos und wird einen Tag in der Zustandsdatei gehalten;
  `--json`-Ausgaben bleiben unverändert. Nach dem Fristende lehnt der Server
  Geräte-Token ab.
- Geschütztes MCP-Tool `cv_my_tasks_read` für die eigenen, OAuth-gebundenen
  Aufgaben in einem expliziten Zeitfenster mit `task.read`, Backend-RBAC,
  Datenschutz-Minimierung und Scope-basiertem Verbergen bis zur erneuten
  OAuth-Autorisierung.
- Private, frei wählbare Aufgaben-Erinnerungen über Web, CLI und das
  providerneutrale MCP-Tool `cv_my_task_reminder_write`. Empfänger werden
  ausschließlich aus dem authentifizierten Subjekt abgeleitet; das Schema
  akzeptiert keine Benutzer- oder Empfänger-ID. Der Versand prüft unmittelbar
  zuvor die aktuelle Reminder-Generation, Aufgabenexistenz und aktive
  Mitgliedschaft erneut.
- CLI-Kommandos `task reminder set|list|delete` für die eigenen
  Aufgaben-Erinnerungen.
- GitHub-Actions-Qualitätsgate für Lockfile-Installation, TypeScript-Vertrag,
  vollständige Tests, repository-lokale Connector-Verträge sowie CLI- und
  MCP-Build.
- Ausführbarer, fail-closed Remote-MCP-Prozess für Railway mit Streamable HTTP,
  OAuth-Resource-Metadaten, Liveness- und Readiness-Trennung sowie Graceful Shutdown.
- Railway-Konfiguration für den getrennten MCP-Build und Start auf `0.0.0.0:$PORT`.
- Source-Available-Lizenz für die ausschließliche Verwendung mit Comvenio.
- Strukturierte Formulare für Fehler, Wünsche und Supportfragen.
- Privater Meldeweg und Sicherheitsrichtlinie für Schwachstellen.
- Beitragsrichtlinie für Issues und Pull Requests.

### Changed

- `cai.club.15.font_upload` und `cai.club.05.design`: Ein Verein darf beliebig viele
  Schriftfamilien haben; die Grenze von zwei Familien entfällt. Der Upload liest vorher
  keine Kapazität mehr; `CONFLICT` heißt nur noch, dass die Datei nicht mehr verfügbar war.
- `comvenio agent chat` spricht über den Connector (`cv_club_agent_converse` am
  CLI-Kanal) mit der Anmeldung aus `comvenio login`; `--club` entfällt, der
  Verein kommt aus der Anmeldung. Die Antwort nennt je Freigabe den Link und je
  Lauf den Stand, mit `--json` als `run_refs` und `approval_refs`.
- `cv_club_agent_converse` liefert zusätzlich `run_refs` und `approval_refs`,
  wenn ein Zug Läufe oder Freigaben berührt; `session_id` und `response`
  bleiben unverändert.
- Standard-MCP-Clients wie Claude und Codex können ohne den proprietären
  `X-Comvenio-Provider`-Header initialisieren. Authentifizierte Provider werden
  weiterhin aus dem geprüften OAuth-Principal abgeleitet; Client- und
  Provider-Metadaten beeinflussen keine Berechtigungen.
- `cv_whoami_read` benötigt keine Domain oder Club-ID mehr. ChatGPT, Claude und
  Codex können den im OAuth-Grant gebundenen Verein ohne Eingabe auflösen und
  damit öffentliche Termine des verbundenen Vereins abrufen; abweichende
  Vereins-IDs bleiben fail-closed.
- `cv_permissions_explain_read` und `cv_schema_read` leiten den Vereins- und
  Abteilungskontext nun ebenfalls ausschließlich aus OAuth ab und akzeptieren
  keine vom Modell gelieferte Club-ID mehr.
- Alle Runtime-Tools deklarieren ihre Authentifizierung pro Tool über
  `securitySchemes` einschließlich des `_meta`-Kompatibilitätsspiegels.
- MCP-Aufgabenergebnisse verwenden eine explizite Output-Allowlist und geben
  keine Zuweisungs-, Mitglieds-, Benutzer-, Audit- oder System-IDs an Provider
  weiter.
- Der Railway-Healthcheck nutzt `/health`; die Produktfreigabe bleibt unabhängig
  davon über `/ready` gesperrt, bis Katalog, OAuth und Capability-Gates erfüllt sind.
- Das Paket ist gegen eine versehentliche Veröffentlichung bei npm geschützt.

### Removed

- **Breaking:** Geräte-Token gibt es im CLI nicht mehr (ohne Frist, D-GTA-20).
  `login --device-token` und `--token` enden mit `USAGE_ERROR`; angemeldet wird
  nur noch mit `comvenio login` im Browser, Skripte und Server nutzen einen
  Maschinen-Grant (`COMVENIO_CLIENT_ID`/`COMVENIO_CLIENT_SECRET`). Ein
  gespeicherter Geräte-Block wird beim ersten Start entfernt und einmal
  gemeldet; eine OAuth-Verbindung bleibt.
- Die klassischen Domänenbefehle (`club`, `member`, `event`, `homepage` und
  weitere), der Legacy-Client, der Fehlercode `OAUTH_ONLY`, der Befehl
  `schema` und die Coverage-Registry. Ein Aufruf endet mit `USAGE_ERROR` und
  verweist auf `comvenio action list`. Das CLI kennt nur noch `login`,
  `logout`, `whoami`, `action`, `agent chat`, `finance` und `help`.
- Die Warnzeile zum Fristende; die Frist entfiel.
- `comvenio agent approval`, `comvenio function` und `comvenio automation`.
  Freigaben, Funktionen und Automationen bleiben in Web-App und App; ein Aufruf
  endet mit `USAGE_ERROR` und nennt den Ort in der Web-App.
