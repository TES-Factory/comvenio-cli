---
id: veranstaltungen
kategorie: thema
domaenen: [event, plan]
stichwoerter: [veranstaltung, event, termin, serie, vorlage, dauertermin, bereich, programm, einladung, anmeldung, sponsor, festtag, gastverein, festzug, gründungsfest, fahnenweihe, festbedarf, essen, tischplan]
---

# Veranstaltungen

## Wozu

Mit den `event`-Actions verwaltest du Veranstaltungen deines Vereins vollständig: von der Vorlage über wiederkehrende Termine und mehrtägige Feste bis zu Bereichen, Programm, Einladungen, Anmeldungen, Sponsoren und Design.

## Voraussetzungen und Rechte

Anmeldung mit `comvenio login`; welche Actions dein Verein freigibt und welche Scopes sie brauchen, zeigt `comvenio action list --json`. Die Felder eines Bereichs zeigt `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"event"}'`; offline, ohne Anmeldung, hilft `comvenio help veranstaltungen`. Was du tatsächlich darfst, bestimmt zusätzlich deine Rolle im Verein — das Recht wird ausschließlich serverseitig geprüft.

| Operation | Recht oder Regel |
|---|---|
| Sichtbare Events lesen | Sichtbarkeitsfilter; für Katalog- und Serienfunktionen teilweise zusätzlich `view_events` |
| Event, Vorlage oder Serie erstellen | `create_events` |
| Event und Unterressourcen (Bereiche, Programm, Kontakte, Ressourcen, Sponsoren, Design, DJ) verwalten | `manage_events` |
| Geländeplan verwalten (`plan`) | ebenfalls `manage_events` |
| Eigene Bereichsnotiz bearbeiten oder löschen | nur die Person, die sie angelegt hat |
| Eigene Einladung beantworten | Eigentümer- und Sichtbarkeitsregel |

Ein `403` bedeutet fehlendes Recht. Ein `404` kann bei nicht sichtbaren Daten absichtlich statt `403` erscheinen.

### Sicherheitsregeln für Agenten

- Rufe keine Comvenio-API direkt auf — nutze ausschließlich die freigegebenen `event`- und `plan`-Actions (`comvenio action call …`). Fehlt eine Action, muss das CLI erweitert werden.
- Frage vor `delete`, `remove`, `clear`, `unassign` und vergleichbar kritischen Vorgängen nach einer ausdrücklichen Bestätigung, wenn die Löschung nicht bereits klar beauftragt ist — das CLI selbst verlangt bei diesen Actions ohnehin erst eine Vorschau, danach `comvenio action confirm`.
- Gib `club_id` nie im `--input` an — der Verein kommt aus der Anmeldung, das CLI lehnt `club_id` in der Eingabe ab.
- Lege bei mehrtägigen Festen Programmpunkte am Child-Event an: Die Festseite zeigt im Programm des Fests die Programme der veröffentlichten Festtage in Tagesreihenfolge; Punkte am Parent selbst erscheinen dort nicht, sobald das Fest Festtage hat.
- Lösche nie die automatisch erzeugte Default-Area.
- Nutze `resource … --input '{"operation":"set", …}'` nur, wenn die vollständige Zielmenge bekannt ist; `operation=add` ist additiv.
- Zeige Namen statt Kennungen an, sobald Namen aus den Antworten verfügbar sind.

## Abläufe

### Vorlage, Serie und Termine materialisieren

1. Vorlage anlegen: `comvenio action call cai.event.07.template_list_create_clone_instantiate --input '{"operation":"create","template":{"department_id":"<department-id>","title":"Darttraining","event_type":"training","visibility_scope":"member","organizer_type":"member","description":"Wöchentliches Training"}}'`.
2. Serie aus der Vorlage definieren — `template_event_id` ist die Vorlage aus Schritt 1, die Wiederholung steht als RRULE in `rrule` (z. B. `FREQ=WEEKLY;BYDAY=WE`): `comvenio action call cai.event.08.series_list_show_create_materialize_promote_recurring_promote_yearly_n --input '{"operation":"create","series":{"title":"Darttraining Mittwoch","template_event_id":"<vorlagen-id>","department_id":"<department-id>","timezone":"Europe/Berlin","rrule":"FREQ=WEEKLY;BYDAY=WE","dtstart":"2026-01-07T19:00:00+01:00","duration_minutes":120}}'`.
   **Jährliche Veranstaltung auf einer vorhandenen Vorlage** (z. B. Königsschießen): `"series_type":"YEARLY_TEMPLATE","materialization_mode":"MANUAL"`, ohne `rrule`. Den nächsten Termin legst du dann einzeln an: `--input '{"operation":"materialize_next","series_id":"<series-id>","start_time":"2027-10-02T18:00:00+02:00"}'` — Vorschau, danach `comvenio action confirm`. Der Termin übernimmt Bereiche, Programm und Aufgaben der Vorlage; das Ende ergibt sich aus `duration_minutes` der Serie. Für ein **offenes Ende** (z. B. Feier ohne feste Schlusszeit) `"duration_minutes":null` setzen — beim Anlegen oder per `update` mit `"changes":{"duration_minutes":null}`; die Termine haben dann kein Ende. Ohne Angabe gelten 120 Minuten.
   **Vorhandene Termine einer Jahresserie zuordnen** (z. B. das Königsschießen der Vorjahre, das ohne Serie angelegt wurde): `--input '{"operation":"assign_series","event_id":"<event-id>","series_id":"<series-id>"}'` — Vorschau, danach `comvenio action confirm`. Nur Jahresserien desselben Vereins; ein zweiter Aufruf ändert nichts. Gehört der Termin schon zu einer anderen Serie oder ist der Startzeitpunkt in der Serie belegt, lehnt Comvenio ab (409), statt umzuhängen. `promote_yearly` dagegen legt eine neue Serie mit eigener Vorlage an.
3. Konkreten Zeitraum materialisieren: Aufruf ohne Bestätigung liefert eine Vorschau — `comvenio action call cai.event.08.series_list_show_create_materialize_promote_recurring_promote_yearly_n --input '{"operation":"materialize","series_id":"<series-id>","range":{"from":"2026-01-01","to":"2026-03-01","timezone":"Europe/Berlin","from_inclusive":true,"to_exclusive":true}}'`. Preview prüfen, danach `comvenio action confirm --preview-id <id> --confirmation-token=<token> --idempotency-key <key>`. `materialize` ist idempotent und überspringt vorhandene Termine.

### Einzelnes Event anlegen und veröffentlichen

1. Event anlegen: `comvenio action call cai.event.03.create --input '{"event":{"department_id":"<department-id>","title":"Sommerfest","event_type":"party","visibility_scope":"public","organizer_type":"member","start_time":"2026-08-15T16:00:00+02:00","end_time":"2026-08-16T01:00:00+02:00","description":"Sommerfest am Vereinsheim","location":"Vereinsheim","event_complexity":"simple"}}'`.
2. Event lesen: `comvenio action call cai.event.02.show --input '{"event_id":"<event-id>"}'`. Events auflisten (Zeitraum ist Pflicht): `comvenio action call cai.event.01.list --input '{"range":{"from":"2026-08-01","to":"2026-09-01","timezone":"Europe/Berlin","from_inclusive":true,"to_exclusive":true},"limit":50}'`.
3. Event aktualisieren: `comvenio action call cai.event.04.update --input '{"event_id":"<event-id>","changes":{"description":"Neuer Text"}}'`.
   **Veranstaltungsort** (für das Wetter): `--input '{"event_id":"<event-id>","changes":{"venue_street":"Hauptstraße 1","venue_postal_code":"83043","venue_city":"Bad Aibling","venue_geocode":true}}'`. Ein fehlendes Feld bleibt unverändert, `null` leert es; ohne Land gilt beim ersten Adressfeld `DE`. Die Koordinate setzt du selbst (`venue_lat` und `venue_lng` gemeinsam) oder Comvenio ermittelt sie mit `venue_geocode: true`: Dabei gehen nur PLZ, Ort und Land an Nominatim (OpenStreetMap Foundation, UK), die Straße nicht. Die Antwort und `cai.event.02.show` enthalten `venue` (nur mit Planungsrecht); eine ermittelte Koordinate trägt die Namensnennung „Koordinate ermittelt mit Nominatim · © OpenStreetMap-Mitwirkende (<https://www.openstreetmap.org/copyright>)“. Steht in der Antwort von `cai.event.04.update` `venue: null`, ist die Änderung gespeichert, nur das Lesen des Orts danach ist gescheitert (oder es war eine Wiederholung mit demselben Idempotenzschlüssel): den Ort liest `cai.event.02.show`, nicht noch einmal schreiben. Nur lesbare oder unbekannte Felder weist schon die CLI vor dem Senden ab. Antwortet der Dienst mit `422`, steht dort `venue_invalid: <grund>` (`coordinate_pair`, `geocode_with_coordinate`, `address_incomplete` oder der Feldname).
4. Event veröffentlichen (kritisch — erst Vorschau, dann Bestätigung): `comvenio action call cai.event.05.publish --input '{"event_id":"<event-id>","make_public":true}'`, danach `comvenio action confirm --preview-id <id> --confirmation-token=<token> --idempotency-key <key>`. `publish` setzt `status=confirmed`; `make_public=true` setzt zusätzlich `visibility_scope=public`.
5. Event löschen (kritisch): `comvenio action call cai.event.06.delete --input '{"event_id":"<event-id>"}'`, danach `comvenio action confirm …`.

### Mehrtägige Feste mit Festtagen

1. Parent-Event mit `event_complexity=multi_day` anlegen (siehe oben); es muss öffentlich sein.
2. Festtage verwalten: `comvenio action call cai.event.27.child_list_create_invitation_summary --input '{"operation":"list","event_id":"<parent-event-id>"}'`, zum Anlegen `--input '{"operation":"create","event_id":"<parent-event-id>","child":{"title":"Samstag","event_type":"party","visibility_scope":"public","organizer_type":"member","start_time":"2026-08-15T16:00:00+02:00","end_time":"2026-08-16T01:00:00+02:00"}}'`. Ohne `department_id` übernimmt der Festtag die Abteilung des Fests; eine andere Abteilung steht als `"department_id"` in `child`.
3. Programmpunkte am jeweiligen Child-Event anlegen — das Programm des Fests auf der Festseite besteht aus den Programmen der veröffentlichten Festtage; Punkte am Parent selbst zeigt es dann nicht.
   Titel, Beschreibung und Zeiten eines Festtags ändert `cai.event.04.update` mit der Kennung des Festtags: `comvenio action call cai.event.04.update --input '{"event_id":"<festtag-id>","changes":{"description":"Abends in der Festbar."}}'`. Die Beschreibung erscheint auf der Festtagsseite (Feld `beschreibung` der Quelle `festtag`).
   Festtagsseite nach Mockup (homepage-datenanker v1.5 § 4, nur DEV): `cai.event.04.update` mit der Kennung des Festtags setzt `day_title` (Titel ohne Datum, höchstens 60 Zeichen, z. B. „Auftakt“), `day_color` (`#rgb` oder `#rrggbb`, gespeichert in Kleinbuchstaben) und ein Bild mit `day_image_file_id`, `day_image_alt` (höchstens 200), `day_image_credit` (höchstens 120) und `day_image_kind` (`foto` oder `zeichnung`): `--input '{"event_id":"<festtag-id>","changes":{"day_title":"Auftakt","day_color":"#fdead2","day_image_file_id":"<file-id>","day_image_alt":"Trio Voigas im Festzelt","day_image_credit":"Foto: Musikverein","day_image_kind":"zeichnung"}}'`. Texte ohne Zeilenumbruch und Steuerzeichen; `null` entfernt ein Feld. Das Bild prüft Comvenio wie das Bild eines Bereichs (`day_image_invalid`). Öffentlich erscheinen die Felder nur in der Liste der Festtage des Fests und nur, solange der Abschnitt Programm für Gäste sichtbar ist; der Tischplan beschriftet seine Tagesreiter dann mit `day_title`. Als gespeichert meldet die Action die Felder erst, wenn sie beim Zurücklesen des Festtags so dastehen; sonst `field_not_saved`.
4. Bereiche zwischen Festtagen kopieren (kritisch): `comvenio action call cai.event.09.area_list_add_show_update_delete_bulk_copy --input '{"operation":"copy","source_area_ids":["<area-id>","<weitere-area-id>"],"target_event_ids":["<other-child-event-id>"]}'`, danach `comvenio action confirm …`. `source_area_ids` sind die zu kopierenden Bereiche, alle aus demselben Festtag (die Standardfläche nicht); Bereiche und Ziel-Festtage müssen zum gewählten Verein gehören. Die Kopie wählt keine Farbe: ein neu angelegter Zielbereich übernimmt die Kennfarbe der Quelle, ein vorhandener behält seine.

### Gründungsfest, Fahnenweihe und Festival: Festart, Gastvereine, Festzug

1. Festarten mit Festtagen, Bereichen, Programm und Fristen-Checkliste ansehen: `comvenio action call cai.event.31.festival_kinds_profile_template_apply --input '{"operation":"kinds"}'`.
2. Festart auf das Fest anwenden (kritisch, legt Festtage, Bereiche, Programmpunkte und Checklisten-Aufgaben an; ein zweiter Aufruf überspringt Vorhandenes): `comvenio action call cai.event.31.festival_kinds_profile_template_apply --input '{"operation":"template_apply","event_id":"<parent-event-id>","kind":"flag_consecration"}'`, danach `comvenio action confirm …`. Das Festprofil lesen: `--input '{"operation":"profile","event_id":"<parent-event-id>"}'` (ohne Profil `null`, sonst `{"profile":…,"version":…}`). Festprofil setzen (kritisch, wirkt auf der öffentlichen Festseite, ersetzt das ganze Profil): `--input '{"operation":"profile_set","event_id":"<parent-event-id>","version":"<version aus profile>","profile":{"festival_kind":"founding_anniversary","anniversary_years":100}}'`; ohne `version` legt die Action nur ein neues Profil an und lehnt ab, wenn es schon eines gibt. Die Vorschau nennt entfallende Grußworte und Fotos, die dabei gelöscht werden. Ein Grußwort-Foto braucht `"photo_consent":true`. Die Chronik des Vereins steht in `profile.chronik` (höchstens 30 Einträge `{"jahr":1977,"titel":"Gründung","text":"…"}`, Titel höchstens 80, Text höchstens 400 Zeichen); fehlt das Feld, bleibt die gespeicherte Chronik, `[]` leert sie. Sie erscheint öffentlich und ist für Ereignisse gedacht: keine Namen, Fotos oder sonstigen Angaben zu Personen ohne deren Einwilligung; die Vorschau nennt diese Regel.
3. Gastvereine einladen (kritisch, externe Vereine bekommen eine E-Mail mit Rückmeldelink): `comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"invite","event_id":"<parent-event-id>","guest_club":{"invited_club_id":"<club-id>","response_deadline":"2027-05-01T12:00:00+02:00"}}'`; extern mit `"external_email"` und `"external_club_name"`. Per Brief einladen oder einen Verein nach telefonischer Zusage von Hand eintragen: siehe „Gastvereine von Hand eintragen, per Brief einladen, Plätze freihalten“. Einen Comvenio-Verein lädt man nur ein, wenn beide Vereine befreundet oder in derselben Gemeinschaft sind; die Vorschau prüft das und lehnt sonst mit `PERMISSION_DENIED` und dem Grund ab (Stand: `cai.club.28.friendship_check`). Liste: `--input '{"operation":"list","event_id":"<parent-event-id>"}'` (Ansprechpartner und Telefon nur maskiert). Link erneut senden: `"operation":"resend"`. Absagen endgültig: `"operation":"cancel"`. Ändern (`"operation":"update"`) mit `"version"` aus der Liste schreibt nur auf diese Fassung; ohne `version` schreibt sie auf den eben gelesenen Stand (die Antwort sagt es in `write_basis`; `unprotected`, solange der Festdienst noch keine Fassungen prüft, dann wird eine mitgegebene `version` abgelehnt). Hat jemand inzwischen geändert, lehnt der Dienst ab: neu lesen.
4. Als eingeladener Verein zurückmelden: `comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"respond","event_id":"<fest-id>","guest_club_id":"<guest-club-id>","response":{"accept":true,"attendee_count":40,"flag_delegation":true}}'` (Recht `manage_events` im eigenen Verein, bis zur Rückmeldefrist). `respond`, `mine` und `withdraw` sind die Seite des **eingeladenen Comvenio-Vereins**, angemeldet in diesem Verein. Ein externer Gastverein (eingeladen per E-Mail, ohne Comvenio-Verein) meldet sich nur über den Link aus seiner Einladungsmail zurück; für ihn antworten diese Teilaktionen mit `NOT_FOUND`. Als Festleitung trägt man eine telefonische Zu- oder Absage mit `update` und `"changes":{"status":"accepted"}` bzw. `"declined"` ein; die öffentlichen Freigaben schaltet bei eingeladenen Vereinen nur der Gastverein selbst. Die eigene Einladung mit Datenschutzhinweis und Freigabetext vorher lesen: `--input '{"operation":"mine","event_id":"<fest-id>"}'`; `mine` zeigt auch das Programm für Gastvereine (`program`, `next`), den eigenen Platz im Festzug (`parades`), Anreise, Kontakt des Gastgebers (`host_contact`), Hinweise (`warnings`), Änderungen (`changes`) und Links; die Action schickt die gelesenen Fassungen mit, oder die mitgegebenen `privacy_notice_version` und `consent_text_version`. `mine` und eine öffentliche Freigabe (`public_consent: true`) gehen erst, wenn der Festdienst Einladungen dem Verein zuordnet und Fassungen prüft. Wer etwas öffentlich einschaltet (`public_consent: true` oder `table_public: true`), sendet die gezeigten Fassungen aus `mine` mit: `version`, die Fassung des Datenschutzhinweises (in `mine` das Feld `privacy_notice.text_version`) als `privacy_notice_version` und bei der Freigabe `consent_text_version`; sonst lehnt die Action ab. Ohne Einschalten nimmt die Action diese Werte selbst aus `mine`. `table_public` in `mine` ist erst `true`, wenn der Verein den Sitzplan-Hinweis mit einer Rückmeldung abgeschickt hat; vorher erscheint sein Name nirgends öffentlich. Wer einen Ansprechpartner oder eine Telefonnummer einträgt, bestätigt mit `"contact_informed":true` in `response`, dass die Person über die Angaben informiert ist; ohne das lehnt die Action ab.
5. Festzug: zuerst `comvenio action call cai.event.30.parade_get_set_export --input '{"operation":"get","event_id":"<parent-event-id>"}'` lesen; die Antwort trägt `version`. Neue Aufstellung (kritisch, ersetzt die ganze Liste): `--input '{"operation":"set","event_id":"<parent-event-id>","version":"<version aus get>","groups":[{"position":1,"kind":"band","name":"Musikkapelle"},{"position":2,"kind":"guest_club","guest_club_id":"<guest-club-id>"}]}'`. Hat jemand inzwischen geändert, lehnt der Dienst ab (412): neu lesen. Sprecherliste als CSV: `"operation":"export"` (die Liste der Festleitung mit Telefonnummern gibt es nur in der Web-App).
6. Gastvereine mit E-Mail-Adresse einladen: `"address_source"` ist Pflicht und nennt, woher die Adresse stammt (`comvenio_directory`, `club_website`, `personal_contact`, `previous_event` oder `other` mit `"address_source_note"`); Mail und Datenschutzhinweis nennen die Quelle. Ein Comvenio-Verein stammt aus dem Verzeichnis. Für ältere Einladungen die Herkunft mit `"operation":"update"` und `"changes":{"address_source":…}` nachtragen; ohne Herkunft kann der Dienst den Neuversand ablehnen. Eine Freigabe zurücknehmen geht jederzeit, ohne Fassung: `--input '{"operation":"withdraw","event_id":"<fest-id>","guest_club_id":"<guest-club-id>","table_public":false}'` (auch `"public_consent":false`; einschalten nur über `respond`). In `respond` schaltet `"table_public"` den Vereinsnamen auf dem öffentlichen Sitzplan.
7. Grußworte im Festprofil erscheinen öffentlich nur mit `"text_rights_confirmed":true`, ein Foto zusätzlich nur mit `"photo_rights_confirmed":true`; die Vorschau von `profile_set` nennt, was deshalb nicht erscheint.

### Festbedarf: Essen, eigene Gruppen, Tische

1. Mahlzeiten und Auswahl lesen: `comvenio action call cai.event.32.meal_get_set_orders_summary_export_order --input '{"operation":"get","event_id":"<parent-event-id>"}'`; die Antwort trägt `version` und `catalog_version`. Ersetzen (kritisch): `--input '{"operation":"set","event_id":"<parent-event-id>","version":"<version>","meals":[{"day_event_id":"<festtag-id>","name":"Mittagessen","order_deadline":"2027-06-01T12:00:00+02:00","options":[{"name":"Schweinebraten","kind":"regular","price_display":12.5},{"name":"Gemüsestrudel","kind":"vegetarian"}]}]}'`. `price_display` ist ein Richtpreis je Portion inkl. MwSt. in EUR; die Meldung ist unverbindlich. Ein bestelltes Gericht lässt sich nicht löschen oder umbenennen, nur deaktivieren.
2. Als Gastverein Essen melden (kritisch; die Vorschau zeigt die Erklärung zum Hinweisfeld): zuerst `cai.event.29… "operation":"mine"` lesen, dann `--input '{"operation":"order","event_id":"<fest-id>","guest_club_id":"<guest-club-id>","version":"<version aus mine>","catalog_version":"<catalog_version aus mine>","meals":[{"meal_id":"<meal-id>","items":[{"option_id":"<option-id>","quantity":40}]}],"meal_note":{"kinds":["late_arrival"],"text":"Bus kommt gegen 12 Uhr"}}'`. `"no_meal":true` heißt „wir essen nicht mit“. Der Hinweis geht nur an die Festleitung, erscheint in keiner Liste und wird 30 Tage nach dem Fest gelöscht; bitte keine Angaben zu einzelnen Personen und keine Gesundheitsangaben.
3. Telefonische Nachmeldung durch den Gastgeber (auch nach der Frist): `"operation":"host_order"` mit denselben Feldern; `version` ist die Fassung des Gastvereins aus `"operation":"orders"`. Fassungen bitte so senden, wie sie gelesen wurden; eine Fassung mit `W/` lehnt die Action ab.
4. Summen je Gericht: `"operation":"summary"`; Küchenliste oder Ausgabeliste als CSV: `--input '{"operation":"export","event_id":"<parent-event-id>","meal_id":"<meal-id>","audience":"kitchen"}'` (`serving` für die Ausgabe, ohne Hinweise).
5. Eigene Gruppen (Helfer, Ehrengäste): `comvenio action call cai.event.33.own_group_get_set --input '{"operation":"get","event_id":"<parent-event-id>"}'`, ersetzen (kritisch) mit `"operation":"set"`, `version` und `groups` (`label` ist ein Gruppenname, keine Personennamen; `public_on_map` zeigt den Namen auf dem öffentlichen Sitzplan, Vorgabe aus). `reserved_seats` (1 bis 2000) hält mehr Plätze frei, als die Gruppe Personen hat; weglassen lässt die Zahl unverändert, `null` nimmt sie zurück. `get` nennt den Bedarf als `seats_needed`.
6. Tischvorschlag je Festtag: `comvenio action call cai.event.34.table_suggest_confirm --input '{"operation":"suggest","event_id":"<festtag-id>","plan_id":"<plan-id>"}'`; bestätigen (kritisch, alles oder nichts): `--input '{"operation":"confirm","event_id":"<festtag-id>","plan_id":"<plan-id>","version":"<version aus suggest>","assignments":[{"party":{"guest_club_id":"<guest-club-id>"},"table_ids":["<tisch-id>"]}]}'`. Hat sich die Lage geändert, lehnt der Dienst ab (412): neu vorschlagen lassen. Der Vorschlag rechnet je Partei mit `seats_needed`, der größeren Zahl aus Personen und freigehaltenen Plätzen. Er nennt den Fehlbetrag auch in Tischen (`missing_tables` zu je `typical_capacity` Plätzen, je Partei `tables_needed`) und bei einem Plan ohne Tische an diesem Tag die Tage, an denen er Tische hat (`plan_tables_other_days`).
7. Tische von Parteien ohne Bedarf (Absage, Storno, gelöscht, ohne Tischbedarf) stehen im Vorschlag unter `held_by_inactive`; sie bleiben belegt, bis der Planer sie freigibt (kritisch, alles oder nichts): `--input '{"operation":"release","event_id":"<festtag-id>","plan_id":"<plan-id>","version":"<version aus suggest>","table_ids":["<tisch-id aus held_by_inactive>"]}'`. Bei 412 neu vorschlagen lassen. Wie viele solche Tische in anderen Plänen oder an anderen Tagen liegen, nennt `held_elsewhere`.
8. Ankunft je Festtag: In `respond` (Gastverein) und `update` (Planer, in `changes`) nimmt `"day_arrivals":[{"day_event_id":"<festtag-id>","arrival_at":"2027-06-13T09:00:00+02:00"}]` eine Ankunft je Festtag an, immer mit Zeitzone; `[]` leert die Liste, weglassen lässt sie unverändert. Die Summen (`summary`) nennen je Partei die Ankunft für den Tag der Mahlzeit (`arrival_for_day`, `arrival_state`) und warnen bei Ankunft nach Essensbeginn (`arrives_after_meal`, je Mahlzeit `arrives_after_meal_count`). Die Liste der Gastvereine zeigt dem Planer, ob Name und Logo jetzt im öffentlichen Sitzplan erschienen (`table_name_public`, `table_logo_public`) und wie viele Tische der Verein hat (`seated_tables`).
9. Gericht der Speisekarte binden (Stufe B): Gerichte des eigenen Vereins suchen mit `--input '{"operation":"menu_search","event_id":"<parent-event-id>","q":"braten"}'` (höchstens 50 Treffer). In `set` nimmt jede Auswahl `"menu_item_id":"<gericht-id>"` an; weglassen behält die Bindung, `null` löst sie. Wer das Essen anbietet, steht in `operator` (`host_club` oder `caterer`, dann mit `operator_name`) an der Mahlzeit oder an der Auswahl. Jede Änderung der Bindung setzt die Freigabe der Allergene dieser Auswahl zurück; die Vorschau nennt, wie viele es trifft. `get` zeigt je Auswahl den Vorschlag des Vorratsdiensts (`proposal`, `proposal_state`), die Freigabe (`release`, `allergen_state`), Hinweise zur Ausbeute (`yield_hint`) und den Stand der Einkaufsliste (`shopping`, `stale`). Die Ausbeute eines Rezepts (für wie viele Portionen die Zutatenmengen gelten) setzt `cai.recipe.05.update` mit `"changes":{"yield_portions":4}`; die Rezeptansicht `cai.recipe.04.show` rechnet damit je Portion.
10. Allergene freigeben (kritisch; nur gebundene Auswahlen): `--input '{"operation":"allergen_release","event_id":"<parent-event-id>","option_id":"<option-id>","version":"<version aus get>","allergens":["gluten","lactose"],"details":"Weizen","proposal_version":"<proposal.proposal_version aus get>"}'`. Typen sind die 14 des Vorratsdiensts (`gluten`, `crustaceans`, `eggs`, `fish`, `peanuts`, `soy`, `lactose`, `nuts`, `celery`, `mustard`, `sesame`, `sulfites`, `lupin`, `molluscs`); bei `gluten` oder `nuts` ist `details` mit der genauen Art Pflicht, `[]` heißt „keine der 14“. Gäste sehen nur Freigegebenes; die Vorschau nennt Gericht, Liste, genaue Art, Hinweis zu Spuren und die Erklärung der Festleitung. Hat sich der Vorschlag geändert (409), `get` neu lesen.
11. Einkaufsliste des Fests: Vorschau ohne Speichern `--input '{"operation":"shopping_preview","event_id":"<parent-event-id>","buffer_percent":10}'` (optional `meal_ids`, `replace_scope`, `drop_unresolved`); die Antwort nennt `portions`, `unlinked_options`, `unresolved` und `changes`. Erzeugen oder aktualisieren (kritisch) mit `"operation":"shopping_generate"` und denselben Feldern, optional `request_id` (UUID): Eine Wiederholung mit derselben `request_id` innerhalb von 24 Stunden liefert das erste Ergebnis. `scope_changed` heißt, die Liste wurde für einen anderen Umfang berechnet: Die Vorschau antwortet dann mit `scope_changed: true`, dem gespeicherten Umfang `stored_scope` und unter `preview` den Änderungen für den neuen Umfang; ersetzen mit `shopping_generate` und `"replace_scope":true` (ohne bricht das Erzeugen mit `scope_changed` ab, nichts wird geschrieben). Gekaufte und von Hand geänderte Positionen bleiben erhalten.
12. Liste lesen und abhaken: `--input '{"operation":"shopping_get","event_id":"<parent-event-id>"}'` (ohne Liste die Antwort `null`); eine Position ändern mit `--input '{"operation":"shopping_check","event_id":"<parent-event-id>","item_id":"<position-id>","changes":{"is_purchased":true,"actual_cost":280.5}}'` (außerdem `purchased_on`, `quantity`, `quantity_manual`, `purchased_quantity`).
13. Allergenkarte für die Ausgabe als CSV: `"operation":"export"` mit `"audience":"allergens"` (druckbar mit `"format":"html"`); nicht freigegebene oder veraltete Auswahlen stehen dort mit Hinweis. Die Gastansicht (`cai.event.29… "operation":"mine"`) zeigt je Auswahl `allergen_state`, `allergens`, `allergen_hint` und `allergen_version`. Bei der Essensmeldung (`order`) sendet der Gastverein für jede bestellte gebundene Auswahl den gesehenen Stand mit: `"allergen_versions_seen":{"<option-id>":"<allergen_version aus mine>"}`. Die Action füllt ihn nie selbst aus; fehlt ein Wert, lehnt der Dienst ab (428), hat er sich geändert, ebenfalls (409): `mine` neu lesen.

### Eventseite frei gestalten

Statt des Design-Studios kann die öffentliche Eventseite ein eigenes Gerüst zeigen: HTML und CSS des Vereins mit benannten Platzhaltern (`data-slot`), in die Comvenio Texte, Bilder und ganze Abschnitte des Events setzt. Die Action ist zurzeit nur auf DEV freigegeben. Jeder Schritt braucht `manage_events` für das Event.

1. Gerüst lesen: `comvenio action call cai.event.35.page_scaffold --input '{"operation":"show","event_id":"<event-id>"}'`. Die Antwort nennt `scaffold` (Modus, HTML, CSS, `slots` als Liste mit `name`), `warnings` der Prüfung und `etag`. Ohne Gerüst antwortet Comvenio mit `scaffold_not_found`.
2. Gerüst anlegen (kritisch, erst Vorschau, dann `comvenio action confirm`). Neben den Feldgrenzen (HTML 64 KiB, CSS 32 KiB, Kopf 16 KiB, Bewegungs-CSS 8 KiB) darf ein Aufruf als Ganzes höchstens 256 KiB (262144 Bytes JSON) groß sein; darüber antwortet Comvenio mit `VALIDATION_FAILED` und nennt Größe und Grenze. Das Gerüst selbst (HTML, CSS, Slots, Kopf, Schriften, Bewegungs-CSS, Assets zusammen) darf höchstens 160 KiB groß sein, sonst `scaffold_too_large`. Große Inline-SVG besser als Datei der Vereinsablage einbinden. Große Eingaben am besten als Datei: `comvenio action call cai.event.35.page_scaffold --input @festseite.json` mit
   ```json
   {"operation":"set","event_id":"<event-id>","create":true,"mode":"studio",
    "html":"<main class=\"fest\"><h1 data-slot=\"titel\"></h1><section aria-label=\"Programm\" data-slot=\"programm\"></section><a data-slot=\"kontakt\"></a></main>",
    "css":".fest{max-width:60rem;margin:0 auto;padding:1rem}.fest h1{font-size:2.5rem}",
    "slots":{"titel":{"kind":"heading","config":{"text":"100 Jahre FF Beispiel"}},
             "programm":{"kind":"event.programm","config":{"title":"Festprogramm"}},
             "kontakt":{"kind":"link","config":{"label":"Schreib uns","href":"mailto:fest@example.org"}}}}
   ```
   Ändern geht genauso mit `"expected_etag":"<etag aus show>"` statt `"create":true`. Die Action liest die Fassung nie selbst: Hat jemand anderes inzwischen geändert, lehnt Comvenio mit `scaffold_version_conflict` ab, und du liest neu. `slots` nimmt die Liste aus `show` unverändert zurück.
3. Vorschau ohne Anmeldung ansehen: `--input '{"operation":"preview","event_id":"<event-id>","html":"…","css":"…","slots":{…},"ttl_hours":2}'`. Die Antwort enthält `url` mit dem Vorschau-Token im Fragment (`#t=…`); der Pfad gehört an die Adresse der Web-App. Das Token erscheint nur in dieser einen Antwort: den Link nur an die Personen geben, die die Vorschau sehen sollen. Er gilt höchstens 24 Stunden (ohne `ttl_hours` 30 Minuten); `--input '{"operation":"preview_revoke","event_id":"<event-id>","preview_id":"<preview-id>"}'` widerruft ihn sofort, ohne `preview_id` alle Vorschaulinks des Events (das gespeicherte Gerüst bleibt). Eine Wiederholung mit demselben `--idempotency-key` legt keine zweite Vorschau an und nennt nur die `preview_id`, ohne Link. Mit `"zeitpunkt"` zeigt die Vorschau einen anderen Moment, zum Beispiel einen Festabend (siehe „Live-Status“ unten).
4. Umschalten (kritisch): `--input '{"operation":"mode","event_id":"<event-id>","mode":"scaffold","expected_etag":"<etag>"}'`. Ab dann zeigt die öffentliche Seite das Gerüst, sobald das Event öffentlich ist; Comvenio prüft es vorher noch einmal. `"mode":"studio"` schaltet zurück, das Gerüst bleibt gespeichert. Löschen (kritisch): `"operation":"delete"` mit `expected_etag`; die Seite zeigt wieder das Studio, alle Vorschaulinks enden sofort.
5. Gerüst je Phase: Vor dem Fest, an den Festtagen und danach kann die Seite je ein eigenes Gerüst zeigen. `"phase":"PRE_EVENT"` (vor dem Fest), `"LIVE"` (ab 00:00 Uhr des ersten bis 24:00 Uhr des letzten Festtags) oder `"POST_EVENT"` (danach) gibt es bei `show`, `set`, `delete` und `preview`; ohne `phase` gilt das allgemeine Gerüst. Ein Phasengerüst braucht ein allgemeines Gerüst und `"mode":"scaffold"`; ein- und ausgeschaltet wird die Seite nur über das allgemeine Gerüst. Es übernimmt nichts vom allgemeinen Gerüst, auch keinen Kopf: Was gelten soll, steht vollständig darin. Gleiche IDs in allen Phasen halten QR-Codes gültig. Was noch nicht öffentlich sein soll, gehört in ein Phasengerüst, nicht in die Texte des Studios. `show` ohne `phase` nennt `phases` (vorhandene Phasengerüste mit `etag`), `current_phase` und `phase_until` (nächster Wechsel). `delete` mit `phase` löscht nur diese Phase und ihre Vorschauen, die allgemeine Seite bleibt; das allgemeine Gerüst lässt sich erst löschen, wenn keine Phase mehr besteht (`phase_scaffolds_exist`). `preview` mit `phase` zeigt die Seite in dieser Phase.

**Slots.** Ein Eintrag hat nur `kind` und `config`. Grundbausteine: `heading` (`text`), `text` (`content`), `link` (`label`, `href` mit `https:`, `mailto:` oder `tel:`, optional `new_tab`) und `image` (`file_id` einer öffentlichen Datei des Vereins, `alt`, optional `credit`). Ganze Abschnitte: `event.anmeldung`, `event.uebersicht`, `event.programm`, `event.turniere`, `event.bereiche`, `event.gelaendeplan`, `event.wetter`, `event.sponsoren`, `event.news`, `event.gaeste-feed`, `event.galerie`, `event.dj-mode`, `event.kontakte`, `event.speisekarten`, `event.festkopf`, `event.fest-grussworte`, `event.fest-rollen`, `event.festzug`, `event.gastvereine`, `event.fest-anreise`, `event.fest-faq`; `config` ist leer oder `{"title":"…"}` (höchstens 80 Zeichen). Ein Abschnitt, den das Studio ausblendet oder der leer ist, bleibt im Slot leer. Höchstens 60 Slots, Namen aus `a-z`, `0-9` und Bindestrich; mit Ansichten und Dialogen zählt Comvenio je Teil (siehe „Ansichten, Dialoge und Bild groß“). Sichtbarer Text gehört in Slots, nicht fest ins HTML (`scaffold_invalid: R1`); jeder `data-slot` braucht seinen Eintrag und umgekehrt (`R3`), Links und Bilder stehen nur in Slots (`R2`).

**Kopf, Schriften, Dauerbewegung.** `set` und `preview` nehmen drei weitere Felder. Fehlt eines in `set`, bleibt der gespeicherte Wert; `null` (bei `motion_css` ein leerer Text) nimmt es weg. In `preview` heißt weglassen: leer.
- `header`: eigener Kopf statt der Plattformleiste, `{"html":"…","slots":{…}}` (höchstens 16 KiB und 20 Slots). Genau ein Slot der Art `nav`, dazu `heading`, `text` und `link`. Pflicht ist ein `<a data-nav-link="verein">` ohne `href`; möglich sind auch `teilen`, `impressum` und `datenschutz`, ein `<img data-nav-bild="logo">` und ein Mobilmenü `<details data-nav-menue="800">` im Nav-Slot. Ist der Kopf nicht bedienbar oder ragt er über das Fenster hinaus, zeigt die Seite die Plattformleiste. Die Rechtsfußzeile bleibt immer. Ohne eigenes CSS gibt die Plattform dem Kopf Vorgaben: Logo höchstens 56 px hoch (unter 600 px Breite 40 px), der Nav-Slot als umbrechende Zeile, ein schlichter Bewegungsknopf. Jede Eigenschaft, die das eigene CSS setzt, gewinnt.
- `fonts`: Schriften nur dieser Seite, zum Beispiel `{"heading":{"family":"Young Serif","source":"plattform"},"body":{"family":"Figtree","source":"plattform"}}`; hochgeladene Vereinsschriften mit `"source":"verein"` und `font_id`. Neu (sobald der Dienst Stufe 1 von event-seite-geruest v4 freigegeben hat, sonst `font`): `League Gothic` (400) und `Barlow Semi Condensed` (500, 700).
- `motion_css`: Bewegung ohne Ende (höchstens 8 KiB). Sie läuft nur mit eigenem Kopf, der ein leeres `<span data-bewegung-schalter></span>` enthält, und nie bei Besuchern, die weniger Bewegung eingestellt haben. Ab Stufe 1 dürfen Regeln zusätzlich in `@media (prefers-reduced-motion: no-preference)` oder `@supports (…)` stehen. Scrollgebundene Bewegung (`animation-timeline: scroll()`/`view()`) darf in `css` länger als 5 s sein, wenn die Regel in `@supports (animation-timeline: …)` steht; ohne Unterstützung bleibt der Inhalt ruhend sichtbar. Hält der Besucher die Bewegung an, erscheint alles sofort ganz.

**Ansichten, Dialoge und Bild groß.** Unterseiten und Fenster gehen ohne Skript: Du schreibst nur Attribute `data-cv-*`, Comvenio führt sie aus. Sie wirken, sobald Comvenio diese Formen freigegeben hat (Stufe 2 von event-seite-geruest v4); vorher entfernt die Prüfung sie beim Speichern, und sie bleiben ohne Wirkung.
- **Ansicht:** `<section data-cv-ansicht="programm">` auf oberster Ebene des HTML (nicht in `main` und nicht in einem Slot) ist eine eigene Seite mit der Adresse `…/public#/programm`. Geöffnet zeigt sie sich anstelle der übrigen Inhalte; Kopf, Vereinslink und Rechtsfußzeile bleiben. Ein Link `<a data-cv-zeige="programm">` ohne `href` öffnet sie, im Gerüst oder im Nav-Slot des Kopfs; `<a data-cv-zurueck>` innerhalb der Ansicht (oder in der Vorlage `artikel`, siehe unten) führt zurück. Direktaufruf, QR-Code, Neuladen und die Verlaufsknöpfe des Browsers zeigen dieselbe Ansicht, ein unbekannter Name die Startseite. Alte Sprünge auf `#id` bleiben, wie sie sind.
- **Anzeige-Dialog:** `<section data-cv-dialog="anfahrt">`, ebenfalls auf oberster Ebene, öffnet sich mit `<a data-cv-oeffne="anfahrt">` als Fenster mit Schließen-Knopf und Esc; seine erste Überschrift ist sein Name. Er zeigt nur: keine Formularelemente, keine Link- oder Datenanker-Slots, keine Abschnitte `event.*`, keine Links `data-cv-*` und keinen Dialog im Dialog.
- **Bild groß:** `data-cv-gross` am `<img>` eines Bild-Slots (nicht in einem Link, nicht in einem Dialog) zeigt das Bild auf Klick groß, mit Alternativtext und Bildnachweis.
- **Vorlagen für Unterseiten:** `<section data-cv-vorlage="bereich">` ist die Vorlage der Seite eines Bereichs, `<section data-cv-vorlage="artikel">` die eines Beitrags (`…/public/news/<id>`), `<section data-cv-vorlage="festtag">` die eines Festtags (siehe „Festtag, Tischplan, Hier bist du und Alle Karten“). Jede steht auf oberster Ebene, höchstens einmal je Gerüst bzw. Phasengerüst.
- **Regeln:** Namen beginnen mit einem Buchstaben, dann `a-z`, `0-9` und Bindestrich (höchstens 41 Zeichen), eindeutig über alle Ansichten und Dialoge; höchstens 40 Ansichten und 20 Dialoge. Ein Element trägt nur ein `data-cv-*`; die `section` einer Ansicht, eines Dialogs oder einer Vorlage hat weder `id` noch `data-slot`; in Datenankern steht nichts davon.
- **Richtext:** `text`-Slots (`content`) nehmen zusätzlich `h2`, `h3`, `h4`, `dl` mit `dt` und `dd`, `time` sowie `details` mit `summary`. Comvenio bereinigt den Text beim Speichern und beim Anzeigen. Ein ganzer Abschnitt mit Zwischenüberschriften oder eine Preisliste braucht damit einen Text-Slot statt vieler Slots.
- **Grenzen je Teil:** Hauptgerüst (alles außerhalb von Ansichten, Dialogen und Vorlagen) 60 Slots, je Ansicht 20, je Dialog 10, je Vorlage 20, zusammen ohne Kopf 200, Kopf weiter 20. Ein Slot zählt dort, wo sein Element steht; ein Slot ohne Element zählt im Hauptgerüst, ein Datenanker als ein Slot. Solange die Formen nicht freigegeben sind, gelten 60 Slots insgesamt. Die CLI lehnt vor dem Senden nur ab, was in jedem Fall zu viel ist; alles Weitere prüft Comvenio.
- **Datenanker ohne Feld:** Ein Anker der Quelle `event` braucht ein `data-field`. In einem Gerüst mit `data-cv-*` lehnt Comvenio ihn ab (`data_ohne_feld`), in einem älteren Gerüst steht eine Warnung in `warnings`, bis es neu geschrieben wird. Sichtbarer Text gehört in einen Text-Slot.
- **Ältere CLI:** `set` und `preview` senden mit, welche Gestaltungsformen diese CLI kennt. Enthält das gespeicherte oder das gesendete Gerüst Formen einer neueren Fassung, lehnt Comvenio ab (`scaffold_neuere_formen`), damit nichts unbemerkt verloren geht: CLI aktualisieren. Das Feld `rules_version` in der Antwort von `show` ist eine Angabe der Prüfung und wird nicht zurückgeschickt. Seit Stufe 3 zählen `data-datei` und der Slot `event.speisekarte` als Formen der Stufe 3, seit event-seite-geruest v5.1 die Vorlage `festtag` und die Slots `event.hier`, `event.tischplan` und `event.karten_alle` als Formen der Stufe 6: Eine CLI, die nur eine niedrigere Stufe kennt, kann ein solches Gerüst weder überschreiben noch die Formen unbemerkt entfernen. Diese CLI kennt Stufe 10 (siehe „Video, Leiste unten und Zielscheibe“, „powered by Comvenio“, „Copy-Slot“ und „Rahmen für ein Spiel“), sendet aber nur, was du mit `formen_stand` angibst: ohne das Feld 6, mit `"formen_stand":7` die 7, mit `"formen_stand":8` die 8, mit `"formen_stand":9` die 9, mit `"formen_stand":10` die 10. Gib 7 bis 10 nur an, wenn dein Skript die Formen dieser Stufe kennt; sonst würde es ein gespeichertes Video oder Zeichen unbemerkt ersetzen. `show` nennt bei einem Gerüst mit einer Form der Stufe 7 `formen_stand_noetig: 7`, mit `event.powered` `formen_stand_noetig: 8`, mit `event.copy` `formen_stand_noetig: 9`, mit `rahmen` `formen_stand_noetig: 10`. Eine Umgebung, deren Dienst eine Stufe noch nicht kennt, lehnt `set` und `preview` mit dieser Stufe ab.

**Video, Leiste unten und Zielscheibe.** Diese Formen (Stufe 7, event-seite-geruest v5.4 und v5.4.1) wirken erst, sobald Comvenio Stufe 4 von event-seite-geruest v4 freigegeben hat; vorher lehnt Comvenio sie ab (`scaffold_invalid: stufe`, beim Prüfer `slot_kind` oder `nav_leiste`). Sende sie mit `"formen_stand":7`.
- **Video:** `{"kind":"video","config":{"file_id":"<video-id>","poster_file_id":"<bild-id>","untertitel_file_id":"<vtt-id>","beschreibung":"…","selbststart":true}}`. `file_id` (MP4, H.264/AAC, höchstens 20 MiB und 60 s) und `poster_file_id` sind Pflicht, Untertitel (WebVTT) sind Pflicht, sobald gesprochen wird, die Beschreibung, sobald das Bild Wesentliches zeigt; sie ist nicht auf 80 Zeichen begrenzt. Alle Dateien liegen öffentlich in der Vereinsablage. Selbststart läuft stumm, nur solange das Video sichtbar ist, nie bei reduzierter Bewegung oder angehaltenem Bewegungsschalter; der Pause-Knopf der Plattform bleibt immer bedienbar. Im Kopf gibt es kein Video (`kopf_slot_kind`).
- **Leiste unten:** `data-nav-leiste="unten"` am Kopf-Element macht die Einträge des Nav-Slots unterhalb einer Breite zu einer festen Leiste unten; die Breite steht daneben in `data-nav-leiste-breite` (320 bis 1100 px, ohne Leerzeichen). Ist die Leiste aktiv, blendet die Seite die Kopf-Navigation aus; passt sie nicht in eine Zeile (1 bis 6 Einträge), bleibt alles oben. Gestalten lässt sie sich nur über `--leiste-grund`, `--leiste-text`, `--leiste-akzent` und `--leiste-schrift`.
- **Zielscheibe:** `data-nav-scheibe` ohne Wert an genau einem Eintrag des Nav-Slots macht ihn zur runden Scheibe der Leiste; ohne Markierung ist es der mittlere Eintrag (bei 6 Einträgen der dritte).
- Comvenio prüft das ursprüngliche HTML: ein anderer Wert, ein anderer Ort, `data-nav-scheibe` mehrfach oder ohne `data-nav-leiste` ergibt `scaffold_invalid: nav_leiste`, nichts wird still entfernt. Ähnliche Namen wie `data-nav-leisten` sind keine Formen.
- Schaltet eine Nachprüfung (`mode` nach `scaffold`) eine Seite um und würde dabei eine gespeicherte Form der Stufe 7 verloren gehen, schreibt Comvenio nichts (`scaffold_formen_verloren`).

**Dateien, Assets, Speisekarte und Design-Thema.** Diese Formen wirken, sobald Comvenio sie freigegeben hat (Stufe 3 von event-seite-geruest v4); vorher lehnt Comvenio sie ab (`scaffold_invalid: v4_stufe` bzw. `slot_kind`, bei der Kartenvorlage `stufe_aus`). Die Seite verweist nur auf Dateien der Vereinsablage: Datei des eigenen Vereins, öffentlich (`cai.data.10.visibility` mit `public`), fertig hochgeladen und in einem Ordner, den du lesen darfst.
- **Assets:** `set` und `preview` nehmen `assets`, eine Liste von Bildern mit Namen: `"assets":[{"name":"textur","file_id":"<file-id>"},{"name":"wappen","file_id":"<file-id>"}]` (höchstens 16, Namen mit `a-z` am Anfang, dann `a-z`, `0-9` und Bindestrich, 2 bis 31 Zeichen, jeder Name einmal). Fehlt `assets` in `set`, bleibt der gespeicherte Wert; `null` nimmt alle weg. Im HTML zeigt `<img data-datei="wappen" alt="Wappen">` das Bild, im SVG `<image data-datei="wappen" width="…" height="…">` ohne `href`; die Adresse setzt Comvenio. Im CSS steht das Bild als Variable: `background: var(--cv-bild-textur, none) repeat;` kachelt eine Textur. Ein Name, der nicht unter `assets` steht, wird abgelehnt (`asset_unbekannt`).
- **Feste Bildadressen:** Ein fester `<img src>` aus einem älteren Gerüst bleibt gültig, bis das Gerüst neu geschrieben wird. Danach lehnt Comvenio ihn ab (`scaffold_invalid: img_src`): Bilder als Asset oder als Bild-Slot einbinden.
- **Antwort:** `set` und `preview` nennen `datei_verweise`, alle Dateien des Gerüsts mit Ort (`wo`, zum Beispiel `assets.textur`, `slots.hero`, `fonts.heading`), `file_id` und Typ. `show` nennt `assets`.
- **Speisekarte:** Der Slot `{"kind":"event.speisekarte","config":{"bereich_id":"<bereich-id>","title":"Getränkekarte der Bar"}}` zeigt die Speise- und Getränkekarten eines öffentlichen Bereichs als Plattformbaustein; `title` (höchstens 80 Zeichen) ist optional, ohne `bereich_id` oder bei einem fremden oder nicht öffentlichen Bereich bleibt der Slot leer. Er zählt als ein Slot. Was das Gerüst in den Slot schreibt, zeigt die Seite nicht.
- **Kartenvorlage:** Die Gestaltung aller Speisekarten-Slots des Events kommt aus einer Datei der Vereinsablage (`{"format":"kartenvorlage/1","html":"…","css":"…","slots":{…}}`, höchstens 64 KiB). Hochladen mit `cai.data.06.upload` und `"typ":"kartenvorlage"` (siehe [Dateien](dateien.md)), dann übernehmen (kritisch): `--input '{"operation":"menu_template_set","event_id":"<event-id>","file_id":"<file-id>"}'` und `comvenio action confirm …`. Comvenio prüft die Vorlage wie ein Gerüst und speichert eine Kopie; ändert sich die Datei, gilt die Kopie, bis du neu übernimmst. Pflicht sind `data-pflicht="preis"`, `"allergene"` und `"zusatzstoffe"` je einmal im Muster einer Position (`data-karte-position` in `data-karte-liste`) und `data-pflicht="kartenhinweis"` einmal außerhalb der Liste; den Text setzt immer Comvenio aus den Daten der Karte. Ist eine Pflichtangabe auf der Seite verdeckt, abgeschnitten, zu klein (unter 12 px) oder zu kontrastarm (unter 4,5:1), zeigt die Seite die Karte im Plattform-Aussehen. Lesen mit `menu_template_show` (ohne Vorlage `null`), entfernen (kritisch) mit `menu_template_delete`; die Datei bleibt in der Vereinsablage.
- **Design-Thema:** Farben, Schriften und Event-CSS als Datei der Vereinsablage (`{"fassung":1,"farben":{"primary":"#b3122e"},"schriften":{…},"css":"…"}`; höchstens 32 Farben, `schriften` wie `fonts`). Hochladen mit `"typ":"thema"`, dann übernehmen (kritisch): `--input '{"operation":"theme_take_over","event_id":"<event-id>","file_id":"<file-id>"}'`. Comvenio prüft das Thema wie Event-CSS und speichert eine Kopie mit `sha256`; eine spätere Änderung der Datei wirkt erst nach erneuter Übernahme. Feste Farbnamen mit Wirkung auf Eventseiten (nur DEV): `text-hell` und `text-dunkel` ersetzen Weiß bzw. Schwarz als Schrift auf Bereichs- und Festtagsfarben, wenn sie dort mindestens 4,5:1 Kontrast erreichen (homepage-datenanker v1.5 § 3.5); `fuss` (Grund) und `fuss-text` (Schrift und Links) färben Rechtsfußzeile und Bildnachweise, nur als Hex-Werte ohne Alphakanal und mit mindestens 4,5:1 Kontrast zueinander, sonst bleiben sie weiß (event-seite-geruest v5.5).
  - **Rangfolge:** Was das Gerüst festlegt (Event-CSS, `fonts`), gilt vor dem Thema, das Thema vor den Farben des Design-Studios. Das Thema füllt nur, was das Gerüst offen lässt; eine Schrift des Themas gilt nur für eine Rolle (`heading`, `body`), die das Gerüst nicht setzt.
  - **Farben auf der Seite:** Jede gültige Farbe `farben.<name>` steht als CSS-Variable `--cv-farbe-<name>` bereit (etwa `var(--cv-farbe-primary)`). Eine Angabe im Gerüst-CSS für dieselbe Variable gewinnt immer. Variablen mit `--cv-farbe-` setzt nur Comvenio.
  - **Rollennamen:** `primary`, `accent`, `secondary`, `bg` und `text` ersetzen zusätzlich die gleichnamigen Farben des Design-Studios; so wirkt das Thema auch dort, wo die Seite die Studio-Farben nutzt.
  - **Genaue Namen:** Verglichen wird der Name genau, ohne Übersetzung. `akzent` ist nicht `accent`: Ein Thema mit `akzent` ergibt `--cv-farbe-akzent`, ersetzt aber nicht die Rolle `accent`. Wer die Rolle meint, schreibt `accent`.
  - **Gültig** ist ein Name aus Kleinbuchstaben, Ziffern und Bindestrich (mit einem Buchstaben am Anfang, höchstens 31 Zeichen), ein Wert als Hex-Farbe (3, 4, 6 oder 8 Stellen) oder Farbfunktion (`rgb`, `rgba`, `hsl`, `hsla`, `hwb`, `lab`, `lch`, `oklab`, `oklch`). Ungültige Einträge entfallen einzeln; hat ein Thema mehr als 32 Farben, gilt keine.
- **Schriftschnitte:** Eine Vereinsschrift kann bis zu vier Dateien haben, je mit Schnitt. `cai.club.15.font_upload` nimmt dazu `weight` (100 bis 900 in Hunderten) und `style` (`normal` oder `italic`), nur beide zusammen: `comvenio action call cai.club.15.font_upload --file JagaSerif-Bold.woff2 --input '{"family":"Jaga Serif","lizenz":"OFL 1.1","weight":700,"style":"normal"}'`. Die Datei kommt zur Familie dazu, ein gleicher Schnitt wird ersetzt, die Font-ID der Familie bleibt (das Ergebnis nennt sie als `font_id`, die Datei als `file_id`). Zusammen höchstens 2 MB je Familie. Ohne `weight` und `style` ersetzt der Upload die Familie wie bisher.

**Festtag, Tischplan, „Hier bist du“ und „Alle Karten“ (event-seite-geruest v5).** Diese Formen wirken, sobald Comvenio sie freigegeben hat; vorher lehnt Comvenio sie ab (`scaffold_invalid: slot_kind`, `vokabular_wert` bzw. `data_source_unknown`). Sie gelten in jeder Phase, deren Gerüst sie enthält.
- **Vorlage `festtag`:** `<section data-cv-vorlage="festtag" aria-label="Festtag">` zeigt die Seite jedes Festtags im Gerüst des Fests (Kopf, Schriften, Event-CSS und Rechtsfußzeile vom Fest); ein eigenes Gerüst je Festtag gibt es nicht. Ohne die Vorlage bleibt die bisherige Seite des Festtags. In der Vorlage gibt es zwei eigene Quellen, beide an den gezeigten Tag gebunden: `festtag` (eine Zeile: `titel`, `tag`, `start`, `ende`, `beschreibung`, Links `vorher` und `nachher` zu den Nachbartagen, am Rand leer) und `festtag_bereiche` (je Öffnungsfenster an diesem Tag eine Zeile: `name`, `kurztext`, `farbe`, `von`, `bis`, Link `link` zur Bereichsseite; leer, solange der Abschnitt Bereiche ausgeblendet ist). `program` zeigt dort nur das Programm dieses Tags. Einen Tagesfilter (`day_event_id`) setzt du in der Vorlage nicht (`data_filter_forbidden`); `festtag` und `festtag_bereiche` außerhalb der Vorlage lehnt Comvenio ab (`data_source_context`).
- **Vorlage `artikel`:** In der Vorlage eines Beitrags zeigt `news_artikel` den Beitrag; `<a data-cv-zurueck>` führt dorthin zurück, woher der Gast kam (Startseite, Festtag oder Bereich), nach einem Direktaufruf zur Startseite. Eine `news`-Liste darin lässt den gezeigten Beitrag weg. `news_artikel` außerhalb der Vorlage: `data_source_context`.
- **„Hier bist du“:** Der Slot `{"kind":"event.hier"}` in der Vorlage `bereich` zeigt einen Ausschnitt des Lageplans mit Nadel am Ort des Bereichs und „Zurück zum Plan“. Ohne veröffentlichten Punkt bleibt er leer (`data-leer` gilt); außerhalb der Vorlage `bereich` bleibt er ohne Wirkung.
- **Tischplan:** Der Slot `{"kind":"event.tischplan","config":{"area_id":"<bereich-id>"}}` zeigt den Tischplan eines Bereichs in 3D und 2D mit Tagesreitern, Vereinsliste, Suche und Weg vom Eingang. In der Vorlage `bereich` ist der Bereich gebunden (dort ohne `area_id`); auf der Hauptseite, in Ansichten und anderen Vorlagen braucht er `area_id` eines öffentlichen Bereichs des Fests oder eines seiner Festtage, sonst lehnt Comvenio ab (`scaffold_invalid: tischplan_bereich`). Der Schlüssel heißt `area_id`, nicht `bereich_id` wie bei der Speisekarte (`slot_config`). Ohne Plan an allen Tagen bleibt der Slot leer.
- **Alle Karten:** Der Slot `{"kind":"event.karten_alle"}` in einer Ansicht (`data-cv-ansicht`) zeigt die Speisekarten aller öffentlichen Bereiche nacheinander, je wie `event.speisekarte`; außerhalb einer Ansicht bleibt er ohne Wirkung. Der Einstieg ist ein `<a data-cv-zeige="…">` auf diese Ansicht, `data-cv-zurueck` führt zurück. Der Abschnitt `event.speisekarten` bleibt daneben, wie er ist.
- **Slots:** `event.hier`, `event.tischplan` und `event.karten_alle` nehmen nur `title` (höchstens 80 Zeichen), der Tischplan dazu `area_id`; jeder zählt als ein Slot, was das Gerüst in den Slot schreibt, zeigt die Seite nicht. Im Kopf stehen sie nicht.
- **powered by Comvenio (Stufe 8, event-seite-geruest v5.6):** Der Slot `{"kind":"event.powered"}` ohne Konfiguration (`config` fehlt, `null` oder `{}`) zeigt das Zeichen „powered by Comvenio“ der Plattform, etwa im dunklen Fuß; Text, Ziel und Bild sind fest. Der Platzhalter ist ein `<span>` oder `<div>` (kein Link oder Knopf, sonst `scaffold_invalid: slot_platz`), nicht im Kopf (`kopf_slot_kind`) und nicht in einem Dialog. Sende ihn mit `"formen_stand":8`; eine Umgebung ohne die Formen von v5 lehnt ihn ab (`slot_kind`).
- **Copy-Slot (Stufe 9, event-copy v1, nur DEV):** Der Slot `{"kind":"event.copy","config":{"key":"<Textschlüssel>"}}` zeigt den Text eines Schlüssels aus dem Verzeichnis (siehe „Texte der Veranstaltungsseite“) als reinen Text, nie als HTML; `config` hat genau `key`. Er liest den Text des tragenden Events in der Phase der Seite (`<Schlüssel>.<PHASE>` vor `<Schlüssel>`) und ersetzt nur die Variablen der Seite wie `{event.title}`; ohne Text bleibt das Element leer und verborgen. Element und Gestaltung bestimmt dein Gerüst; der Platzhalter muss Text tragen können (`<span>`, `<div>`, `<p>`, `<h2>` …, kein Link, Knopf, Bild oder Formularfeld, sonst `scaffold_invalid: slot_platz`), nur im Hauptgerüst, nicht im Kopf. Ein Schlüssel außerhalb des Verzeichnisses: `scaffold_invalid: copy_key`. Mehrere Slots dürfen denselben Schlüssel zeigen. Sende ihn mit `"formen_stand":9`.
- **Rahmen für ein Spiel (Stufe 10, publication v2, nur DEV):** Der Slot `{"kind":"rahmen","config":{"app_key":"faschingsspiel","titel":"Faschingsspiel","hoehe":600}}` zeigt ein Spiel dieser Veranstaltung mit Startknopf; `app_key` (a-z, 0-9, Bindestrich, höchstens 40 Zeichen), `titel` (1 bis 80 Zeichen) und `hoehe` (240 bis 900 Pixel) sind Pflicht, `seitenverhaeltnis` (`16:9`, `4:3`, `1:1`, `3:4`, `9:16`) ersetzt die Höhe, `poster_file_id` ist ein Bild der Vereinsablage vor dem Start. Gezeigt wird nur ein Spiel, das Comvenio geprüft und der Verein bestätigt hat (siehe „Veröffentlichungen aus Comvenio Studio“); sonst bleibt die Stelle leer mit „Zurzeit nicht verfügbar“. Höchstens zwei je Zeile, nie im Kopf (`slot_kind_not_allowed`); eine falsche Form ergibt `scaffold_invalid: rahmen_config`. Sende ihn mit `"formen_stand":10`. Eine CLI mit niedrigerer Stufe erhält bei einem Gerüst mit `rahmen` `scaffold_neuere_formen` und löscht ihn nie.
- **Reihenfolge am Handy:** In der Vorlage `bereich` bestimmt die Reihenfolge im HTML die Lese- und Fokusreihenfolge. Unter 600 px Breite darf das CSS sie nicht mit `order` oder Rasterplatzierung (`grid-template-areas`, `grid-row`, `grid-column`, `grid-auto-flow: dense`) ändern. Empfohlen: Name mit Status, Karte, Zeiten, Tischplan, „Hier bist du“, Programm, Partner.
- **Ruhender Zustand sichtbar:** Im Grundstil des CSS sind Text und Bilder sichtbar; eine Animation darf vom Grundstil weg und zu ihm zurück führen, ihn aber nicht ersetzen. Eine Regel ohne Bedingung, die an einem Element mit Text oder Bild oder an einem seiner Vorfahren `opacity` unter 1, `visibility: hidden`, ein alles abschneidendes `clip-path` oder eine Verschiebung aus dem Bild setzt, lehnt Comvenio ab (`scaffold_invalid: bewegung_endzustand`). Ein Einblenden schreibst du als `@keyframes` mit `from { opacity: 0 }`, nicht als `opacity: 0` im Grundstil.
- **Beispiel** (Hauptseite mit Tischplan, Ansicht „Alle Karten“, Bereichs- und Festtagsvorlage):
   ```json
   {"operation":"preview","event_id":"<event-id>","phase":"LIVE",
    "html":"<main><h1 data-slot=\"titel\"></h1><div data-slot=\"tischplan\"></div><a data-cv-zeige=\"karten\">Alle Karten</a></main><section data-cv-ansicht=\"karten\" aria-label=\"Alle Karten\"><a data-cv-zurueck>Zurück</a><div data-slot=\"karten\"></div></section><section data-cv-vorlage=\"bereich\" aria-label=\"Bereich\"><div data-slot=\"hier\"></div></section><section data-cv-vorlage=\"festtag\" aria-label=\"Festtag\"><div data-slot=\"tag\"><h2 data-field=\"titel\"></h2><a data-link=\"nachher\">Nächster Tag</a></div><ul data-slot=\"offen\"><li data-repeat><a data-link=\"link\"><span data-field=\"name\"></span></a></li></ul></section>",
    "slots":{"titel":{"kind":"heading","config":{"text":"Gründungsfest"}},
             "tischplan":{"kind":"event.tischplan","config":{"area_id":"<bereich-id>","title":"Tischplan im Festzelt"}},
             "karten":{"kind":"event.karten_alle","config":{"title":"Alle Karten"}},
             "hier":{"kind":"event.hier"},
             "tag":{"kind":"data","config":{"source":"festtag"}},
             "offen":{"kind":"data","config":{"source":"festtag_bereiche"}}}}
   ```

**Tagesauswahl und Tagesmarken (event-seite-geruest v5.8, nur DEV, nur in der Vorlage `bereich`).** Für ein Fest, dessen Bereiche zusammengeführt sind (siehe „Bereiche eines Fests zusammenführen“), zeigt die Seite eines Bereichs je Festtag eine eigene Adresse; die Vorlage `bereich` gilt für alle. Diese Formen wirken, sobald Comvenio sie freigegeben hat; vorher lehnt Comvenio sie ab.
- **Baustein `event.tagwahl`:** Der Slot `{"kind":"event.tagwahl"}` (Form wie `event.hier`, nur `title` mit höchstens 80 Zeichen; einen Slot-Typ `block` gibt es nicht) zeigt die Tagesauswahl der Plattform: „Alle“ (erster bis letzter Tag), dann jeden veröffentlichten Festtag; ein Tag, an dem der Bereich nicht da ist, steht durchgestrichen mit „nicht da“ und ohne Link. Die Links bildet Comvenio („Alle“ → Seite des Bereichs, ein Tag → Seite des Bereichs an diesem Tag), die gewählte Zeile trägt `aria-current="page"`. Er ist kein Datenanker und nimmt keinen Filter, zählt als ein Slot und steht höchstens einmal in der Vorlage `bereich`. Dein CSS darf ihn gestalten; verdeckt es einen Link oder die gewählte Zeile, ist er zu klein oder zu kontrastarm, zeigt die Seite die Grundgestaltung der Plattform. Fehlt er, gibt es keine Tagesauswahl.
- **Tagesmarken:** Comvenio füllt sie, du platzierst sie, überall in der Vorlage `bereich` (auch außerhalb von Wiederholungen und im Text eines Slots), Inhalt nur als Text:
  - `<span data-cv-tag="wort"></span>`: „am Freitag“; ohne gewählten Tag leer.
  - `<span data-cv-tag="titel"></span>` (auch `<p>`): „Freitag, 18. Juni“; ohne Tag leer.
  - `<a data-cv-tag-link></a>`: Link auf die Seite des gewählten Festtags, Text „Freitag“; ohne Tag ausgeblendet.
  - `<a data-cv-alle-tage></a>`: Link auf die Seite „Alle“, Text „Alle Tage ansehen“; ohne Tag ausgeblendet.
- **Beispiel** (Vorlage `bereich` mit Tagesauswahl über dem Kopf, Pfad „Freitag / Festzelt“, „Geöffnet am Freitag“ und „Programm am Freitag“):
   ```json
   {"operation":"preview","event_id":"<fest-id>","phase":"LIVE",
    "html":"<main><h1 data-slot=\"titel\"></h1></main><section data-cv-vorlage=\"bereich\" aria-label=\"Bereich\"><div data-slot=\"b-tage\"></div><header data-slot=\"b-kopf\"><a data-cv-tag-link></a> / <h2 data-field=\"name\"></h2><p data-cv-tag=\"titel\"></p></header><div data-slot=\"b-zeiten-t\"></div><h3>Programm <span data-cv-tag=\"wort\"></span></h3><ul data-slot=\"b-prog\"><li data-repeat><span data-field=\"title\"></span></li></ul></section>",
    "slots":{"titel":{"kind":"heading","config":{"text":"Gründungsfest"}},
             "b-tage":{"kind":"event.tagwahl"},
             "b-kopf":{"kind":"data","config":{"source":"area"}},
             "b-zeiten-t":{"kind":"text","config":{"content":"Geöffnet <span data-cv-tag=\"wort\"></span> <a data-cv-alle-tage></a>"}},
             "b-prog":{"kind":"data","config":{"source":"area_programm"}}}}
   ```
- **Fehler:** `event.tagwahl` außerhalb der Vorlage `bereich`: `scaffold_invalid: vokabular_kontext`; eine Tagesmarke außerhalb der Vorlage `bereich` oder `data-cv-tag` mit einem anderen Wert als `wort` oder `titel`: `scaffold_invalid: vokabular_attribut`; zwei `event.tagwahl` in einer Vorlage: `scaffold_invalid: vokabular_anzahl`. Die CLI prüft nur die Form des Slots und reicht diese Antworten von Comvenio unverändert weiter. Es wurde nichts geschrieben.

**Live-Status: offen, zu, läuft gerade, heute (event-live-status v1).** Nur auf DEV. Die Felder wirken, sobald Comvenio sie freigegeben hat; vorher lehnt Comvenio sie beim Speichern ab (`scaffold_invalid: data_field_unknown`), und eine ältere Web-App lässt sie leer. Comvenio rechnet den Status **nach Plan** mit der eigenen Uhr, nicht mit der Uhr des Geräts: aus den Öffnungszeiten der Bereiche (`hours_set`) und aus Beginn und Ende der Programmpunkte. Die Seite fragt ihn regelmäßig neu ab, ohne Neuladen. Einen Status gibt es vom Beginn der Festtage (Phase `LIVE`) bis 5:00 Uhr nach dem letzten Festtag; eine Nacht bis 4:59 Uhr zählt zum Vortag. Davor und danach sind alle neuen Felder leer, die Seite zeigt nur die Zeiten.
- `areas`, `area`, `festtag_bereiche`: `status_text` (fester Text der Plattform: „Jetzt offen bis 1 Uhr“, „Gerade zu, öffnet um 20 Uhr“, „Heute zu, öffnet Samstag um 18 Uhr“ oder „Für dieses Fest geschlossen“; volle Stunden ohne Minuten, sonst etwa „20:30 Uhr“), `offen_bis` (Zeit, nur solange offen), `oeffnet_um` (Zeit, nur wenn gerade oder heute zu), `jetzt_titel` (Titel des Programmpunkts, der in diesem Bereich gerade läuft).
- `program`, `area_programm`: `ende` (Zeit, aus `end_time`), `laeuft` („läuft gerade“ oder leer).
- `festtage`, `festtag`: `heute` („heute“ oder leer). Derselbe Tag ist die Vorgabe der Tagesreiter im Tischplan.

Alle neuen Felder sind leer, wenn es keinen Status gibt. Ein Bereich ohne Öffnungszeiten hat keinen Status; „keine Zeiten“ heißt nicht „zu“. Ein Programmpunkt ohne Ende gilt nie als „läuft gerade“ (siehe „Programm und Kontakte pflegen“). Den Bereichsstatus gibt es nur bei sichtbarem Abschnitt `bereiche`, `jetzt_titel` und `laeuft` nur bei sichtbarem Abschnitt `programm`. Mit `data-wenn="offen_bis"` zeigst du etwas nur, solange der Bereich offen ist; Zeiten formatierst du mit `data-format="uhrzeit"`. Die Texte setzt Comvenio, das Gerüst ändert sie nicht. Die Bausteine der Plattform schreiben klein „laut Plan“ unter den Status. Beispiel einer Bereichsliste:
   ```html
   <ul data-slot="offen"><li data-repeat><span data-field="name"></span> <b data-wenn="status_text" data-field="status_text"></b><small data-wenn="jetzt_titel"> Jetzt: <span data-field="jetzt_titel"></span></small></li></ul>
   ```
   **Vorschau mit Zeitpunkt:** `preview` nimmt `zeitpunkt`, Datum und Uhrzeit mit Versatz (etwa `2027-06-18T21:30:00+02:00` oder in UTC mit `Z`). Ohne Versatz lehnt die CLI ab. Die Vorschau rechnet Phase, Statuszeitraum und Status für diesen Zeitpunkt; er geht einer gesetzten `phase` vor. Comvenio bindet ihn an den Vorschaulink, und wer nur den Link hat, kann ihn nicht ändern. Die Seite zeigt ein Band „Vorschau für Fr 21:30“, die Antwort nennt `zeitpunkt`. Ohne `zeitpunkt` rechnet die Vorschau mit der Uhr von Comvenio.
   ```bash
   comvenio action call cai.event.35.page_scaffold --input '{"operation":"preview","event_id":"<event-id>","html":"<main><h1 data-slot=\"titel\"></h1></main>","slots":{"titel":{"kind":"heading","config":{"text":"Gründungsfest"}}},"ttl_hours":1,"zeitpunkt":"2027-06-18T21:30:00+02:00"}'
   ```

**Karte in der Bereichsfarbe, Kasten ohne Karte (event-seite-geruest v5.2).** Nur auf DEV. Es gibt keine neue Form: Comvenio prüft beim Speichern nichts Neues, die Gestaltungsstufe bleibt. Alles hier wirkt, sobald die Web-App diese Fassung zeigt. Vorher nimmt die Karte die Akzentfarbe des Events, und ein Bereich ohne Karte zeigt nichts.
- **Kartenplatz in der Vorlage `bereich`:** Ein Slot `event.speisekarte` ohne `bereich_id` in der Vorlage `bereich` zeigt die Karte des Bereichs, dessen Seite gerade offen ist. Mit `bereich_id` zeigt er die Karte dieses Bereichs. Auf der Hauptseite und in einer Ansicht bleibt ein Slot ohne Karte leer wie bisher.
- **Farbe `--karte-akzent`:** Die Variable ist ein geerbter Eingang. Setzt du sie am Slot-Element oder an einem Vorfahren, auch als `var(--cv-bereich-farbe)`, gilt dein Wert. Sonst gilt in dieser Reihenfolge: die Bereichsfarbe `--cv-bereich-farbe` des Bereichs der Karte, die Event-Farbe `--event-primary`, die Vereinsfarbe `--club-primary`, zuletzt `#7a0019`. In „Alle Karten“ trägt jede Karte die Farbe ihrer Gruppe, die Gruppe „Allgemein“ die Kette ohne Bereichsfarbe. Ist dein Wert keine gültige Farbe, gilt der Rest der Kette. Eine Farbe mit Transparenz legt Comvenio über das Papier (`--karte-papier`) und zeichnet den gewählten Reiter deckend in dieser Mischfarbe. Eine Kartenvorlage liest mit `var(--karte-akzent)` immer die wirksame Farbe, auch wenn nur der Bereich eine Farbe hat.
- **Wo der Akzent wirkt:** Rahmen, Linien und die Fläche des gewählten Reiters. Die Schrift auf dem Reiter wählt Comvenio in Schwarz oder Weiß, je nachdem, was mehr Kontrast hat (mindestens 4,5:1). Als Schriftfarbe, etwa für Kategorieüberschriften, gilt der Akzent erst ab einem Kontrast von 4,5:1 zum Papier, sonst `--karte-tinte`. Dafür setzt Comvenio `--karte-akzent-schrift`; einen Wert aus dem Gerüst überschreibt Comvenio.
- **Pflichtangaben** (Preis, Allergene, Zusatzstoffe, Kartenhinweis): Auf der Karte im Plattform-Aussehen stehen sie immer in `--karte-tinte` auf `--karte-papier`; Akzent, Bereichsfarbe und Gerüst-CSS ändern das nicht. Comvenio misst sie nach dem Anzeigen, nach dem Färben und bei jedem Bereichswechsel (Farbe, Verdeckung, Beschnitt). Eine Kartenvorlage darf sie mit `var(--karte-akzent)` gestalten. Besteht sie die Prüfung mit der wirksamen Farbe nicht, zeigt die Seite die Karte im Plattform-Aussehen. Besteht auch diese die Prüfung nicht, etwa weil Gerüst-CSS sie erreicht, steht statt der Karte „Die Karte kann gerade nicht angezeigt werden.“
- **Kasten ohne Karte:** In der Vorlage `bereich` (Slot ohne `bereich_id`) und auf der Bereichsseite ohne Vorlage zeigt Comvenio statt der fehlenden Karte einen Kasten mit dem Namen des Bereichs. Das geschieht nur, wenn der Bereich öffentlich ist, die Abschnitte `speisekarten` und `bereiche` für Gäste sichtbar sind und die Abfrage der Karten vollständig geantwortet hat; sonst erscheint nichts, auch kein Name. Überschrift und Satz sind fest, der Verein ändert sie nicht: bei der Kategorie `service` oder `info` „Ohne Karte“ und „Für diesen Ort ist derzeit keine Karte abrufbar. Wo er liegt und wann er offen hat, steht auf dieser Seite.“, bei `food`, `bar`, `stage` und ohne Kategorie „Noch keine Karte“ und „Für diesen Ort ist derzeit keine Karte abrufbar.“ Darunter steht „Schon da:“ mit bis zu 6 Bereichen mit Karte, aus demselben Event und bei einem Festtag auch aus dem Fest, dazu der Knopf „Alle Karten“ zur ersten Ansicht mit `event.karten_alle`. Im Plan, in „Alle Karten“ und an einem Slot mit `bereich_id` gibt es keinen Kasten.
- **Schwellen der Bewegung** (zu `bewegung_endzustand`): Abgelehnt wird jede Regel ohne Bedingung mit `opacity` unter 1 (auch 0,99), `visibility: hidden` oder `collapse`, einem `clip-path: inset(…)`, bei dem oben und unten oder links und rechts zusammen mindestens 100 % ergeben (etwa `inset(50%)`), `circle` oder `ellipse` mit Radius 0 und einer Verschiebung (`transform`, `translate`) um mindestens 100 % der eigenen Box, 100 `vw` oder `vh`, 1000 px oder 50 em bzw. rem. Ohne Bedingung heißt: auf oberster Ebene oder in `@layer`. Regeln in `@media`, `@supports` oder `@container` prüft die Seite beim Anzeigen mit denselben oder strengeren Schwellen. Die eigenen Bewegungen der Plattformbausteine (Karte, „Alle Karten“, „Hier bist du“, Tischplan) zählen nicht.

**Abschnitte gestalten.** Im CSS steuern `--cv-widget-bg`, `-fg`, `-muted`, `-border`, `-accent`, `-on-accent`, `-radius`, `-shadow`, `-pad`, `-font-heading` und `-font-body` am Slot oder darüber die Abschnitte `event.*`; `[data-cv-teil="…"]` trifft ihre Teile (`kopf`, `titel`, `inhalt`, `liste`, `eintrag`, `meta`, `bild`, `knopf`, `feld`, `leer`, `fehler`, `laden`). `"title":""` blendet die Überschrift nur für das Auge aus.

**Datenanker.** Statt eines ganzen Abschnitts kann ein Slot Daten des Events in deinem eigenen Markup zeigen: `{"kind":"data","config":{"source":"<quelle>", …Filter}}`. Quellen der Eventseite: `event`, `registration` (nur die Anmeldefrist), `program`, `areas`, `contacts`, `sponsors`, `festival_head`, `greetings`, `festival_roles`, `guest_clubs`, `parade`, `parade_groups`, `travel`, `faq`, dazu seit homepage-datenanker v1.3 `area`, `area_zeiten`, `area_programm`, `area_partner` (je mit `area_id`), `news`, `news_artikel`, `festtage`, `momente` und `chronik`, seit homepage-datenanker v1.4 `area_tischplan_tage` (mit `area_id`) und seit event-seite-geruest v5 `festtag` und `festtag_bereiche` (nur in der Vorlage `festtag`); `program` und `momente` nehmen den Tagesfilter `day_event_id`. An jeden Eintrag von `momente` und `news` hängt Comvenio einen geschützten Link „Melden“, an bezahlte Platzierungen in `sponsors` und `area_partner` den Hinweis „Sponsor“; Vereins-CSS darf beides nicht verdecken, sonst bleibt der Anker leer. Im Slot-Element steht eine Vorlage; Comvenio füllt sie nur als Text und mit einzeln erlaubten Attributen, nie als HTML. Markierungen: `data-repeat` (das eine Element, das sich je Eintrag einer Liste wiederholt), `data-leer` (erscheint bei leerer Liste), `data-field` (Feld als Text), `data-format` (`datum`, `datum-lang`, `tag-monat`, `tag`, `monat-kurz`, `wochentag-kurz`, `uhrzeit`, `relativ`, `zahl`, `text`; Zeiten in Europe/Berlin), `data-link` (Link-Feld; Comvenio prüft das Ziel vor dem Setzen), `data-bild` (nur öffentliche Dateien der Plattform, nie fremde Adressen), `data-wenn` (Element nur zeigen, wenn das Feld gefüllt ist). Beispiel mit Programm-Liste und Festkopf:
   ```json
   {"operation":"set","event_id":"<event-id>","expected_etag":"<etag>","mode":"studio",
    "html":"<main class=\"fest\"><header class=\"kopf\" data-slot=\"kopf\"><img data-bild=\"logo\"><p data-field=\"motto\"></p><p data-wenn=\"anniversary_years\"><span data-field=\"anniversary_years\"></span> Jahre</p></header><ol class=\"programm\" data-slot=\"programm\"><li data-repeat><time data-field=\"start\" data-format=\"uhrzeit\"></time> <strong data-field=\"title\"></strong> <span data-wenn=\"area\" data-field=\"area\"></span></li><li data-leer>Das Programm folgt.</li></ol></main>",
    "css":".fest{max-width:60rem;margin:0 auto}.kopf img{max-height:6rem}.programm li{padding:.5rem 0}",
    "slots":{"kopf":{"kind":"data","config":{"source":"festival_head"}},
             "programm":{"kind":"data","config":{"source":"program","limit":20}}}}
   ```
   Der Anker zeigt, was der zugehörige Abschnitt zeigt (gleiche Auswahl, gleiche Freigaben; ein im Studio ausgeblendeter Abschnitt ist auch als Datenanker leer). Fehlen Daten oder schlägt der Abruf fehl, erscheint nur `data-leer`, sonst nichts. Fester Text wie „Jahre“ oder der Leertext in `data-leer` ist in der Vorlage erlaubt. Ein Bild mit Urhebervermerk (`guest_clubs`, Feld `logo`) braucht in derselben Vorlage `data-field="logo_credit"`. Grenzen je Vorlage: höchstens 60 Elemente und 8192 Byte. Abgelehnt wird mit `scaffold_invalid: <klasse>`, zum Beispiel `data_source_unknown`, `data_filter_invalid`, `data_field_unknown`, `data_repeat_missing`, `data_credit_missing`, `data_template_size` oder `data_template_altered` (Vorlage enthielt etwas, das die Bereinigung entfernt).

   Fertig berechnete Felder für Feste: `event.zeitraum` („12. und 13. Juni 2027“; ein Ende um Mitternacht zählt zum Vortag), `event.tage_bis` (Kalendertage bis zum Beginn, berechnet beim Öffnen der Seite; ab dem Tag des Beginns leer), `program.tag` („Samstag, 12. Juni“, nur am ersten gezeigten Punkt jedes Tages) und `parade_groups.kind_label` (Art der Festzuggruppe als Text statt des Rohwerts `kind`). Mit `data-wenn` verschwindet der ganze Block, wenn das Feld leer ist:
   ```html
   <div data-slot="wann"><p data-field="zeitraum"></p><p data-wenn="tage_bis">Tage bis zum Fest: <b data-field="tage_bis"></b></p></div>
   <ol data-slot="programm"><li data-repeat><h3 data-wenn="tag" data-field="tag"></h3><span data-field="title"></span></li></ol>
   ```

**Regeln.**
- **Personendaten** (Namen, Kontakte, Grußworte, Rollen) gehören in die freigabegesteuerten Abschnitte (`event.kontakte`, `event.fest-grussworte`, `event.fest-rollen`, `event.gastvereine`), nicht als fester Text ins Gerüst. Nur dort wirkt ein Widerruf sofort. Wer sie trotzdem fest einträgt, ist dafür verantwortlich und entfernt sie mit `set` oder `delete`. Eine schon geteilte Vorschau behält ihre Kopie bis zum Ablauf: betroffene Links mit `preview_revoke` widerrufen, ohne `preview_id` alle auf einmal (auch `delete` widerruft alle).
- **Bilder** nur als `image`-Slot mit `file_id`: keine fremden Bildadressen, denn jede überträgt die IP-Adresse der Besucher an Dritte. `credit` erscheint sichtbar als Bildunterschrift; nenne Urheber und Lizenzangaben so, wie der Rechteinhaber es verlangt (§ 13 UrhG). Ob ein Nutzungsrecht besteht, prüft Comvenio nicht.
- **Drittanbieter:** `event.gelaendeplan` (Karte von Esri) lädt im Gerüst erst nach einem Klick des Besuchers; der Platzhalter nennt Anbieter, Zweck und übermittelte Daten. `event.wetter` (MET Norway) lädt Comvenio über den eigenen Server, ohne Klick und ohne Daten des Besuchers an Dritte.
- **Wetter:** Wetter braucht einen Veranstaltungsort mit Koordinate (`cai.event.04.update` mit `venue_*`, Koordinate selbst oder mit `venue_geocode: true`) oder einen Geländeplan mit Kartenmittelpunkt.
- **CSS** wird wie auf der Homepage geprüft: keine Abrufe bei Dritten (`url(…)` fremder Adressen → `custom_css_rejected: pattern`), kein `@import`. `@keyframes` sind erlaubt: auf oberster Ebene, Name aus `a-z`, `0-9` und Bindestrich (2 bis 41 Zeichen, sonst `keyframes_name`), jede Animation endet nach höchstens 5 Sekunden, kein `infinite` (sonst `motion_duration`). Die Bildunterschrift lässt sich gestalten, soll aber sichtbar bleiben: nicht durch Beschnitt eines übergeordneten Elements verdecken.

**Fehler.** `scaffold_invalid: <regel>` und `custom_css_rejected: <grund>` nennen die verletzte Regel (`html`, `format`, `slot_name`, `slot_kind`, `slot_config`, `slot_style`, `link_scheme`, `image_source`, `R1`, `R2`, `R3`, `R5`; `R4` und `R6` sind nur Warnungen in `warnings`; `syntax`, `at_rule`, `keyframes_name`, `pattern`, `z_index`, `motion_duration`, `motion_value`, `motion_important`). Dazu kommen `svg_href` und `svg_url` (ein SVG-Verweis, der kein `#id` ist oder von außen laden könnte), `font` (Schrift unbekannt), `kopf_<regel>` für den Kopf (zum Beispiel `kopf_verein_missing`, `kopf_nav_missing`, `kopf_format`, `kopf_r1`) und für `motion_css` `animation_name_unknown`, `keyframes_property`, `motion_count`, `motion_flash` (eine Animation mit mehr als drei Wiederholungen oder `infinite`, deren Schritte `opacity`, `color`, `background-color`, `fill` oder `filter` ändern, braucht mindestens 1 s je Durchlauf), `motion_css_declaration`, `motion_header` und `keyframes_duplicate`. `scaffold_too_large`: HTML über 64 KiB, CSS über 32 KiB, Slots über 64 KiB, Kopf über 16 KiB oder `motion_css` über 8 KiB. `scaffold_writes_disabled` und `design_check_unavailable`: Es wurde nichts geschrieben; das Gestalten ist gesperrt oder die Prüfung nicht erreichbar, später erneut senden. Je Phase: `scaffold_invalid: phase_mode` (Phasengerüst ohne `mode` scaffold), `scaffold_phases_disabled` (Phasengerüste sind noch nicht freigegeben, nichts geschrieben), `phase_scaffolds_exist` (erst die Phasen löschen), `scaffold_phases_unknown` (der Dienst kennt noch keine Phasen, nichts gelöscht). Schlägt beim Einschalten der Seite die Prüfung eines Phasengerüsts fehl, steht die Phase hinter dem Grund (`scaffold_invalid: font; phase: LIVE`), und die Seite bleibt beim Studio.

Fehler bei Ansichten, Dialogen und Grenzen je Teil:
- `scaffold_too_large: slots_haupt` (mehr als 60 Slots im Hauptgerüst), `slots_ansicht` (mehr als 20 in einer Ansicht), `slots_dialog` (mehr als 10 in einem Dialog), `slots_vorlage` (mehr als 20 in einer Vorlage), `slots_summe` (mehr als 200 ohne Kopf), `slots_kopf` (mehr als 20 im Kopf). Inhalte verlegen oder mehrere Slots in einem Text-Slot zusammenfassen.
- `scaffold_neuere_formen`: Das Gerüst enthält Formen einer neueren Fassung, als diese CLI kennt. Nichts wurde geändert; CLI aktualisieren und erneut senden.
- `scaffold_invalid: vokabular_<regel>`: `vokabular_attribut` (unbekanntes `data-cv-*`), `vokabular_element` (am falschen Element, etwa `data-cv-ansicht` nicht an `section` oder `data-cv-gross` nicht am Bild eines Bild-Slots), `vokabular_name` (Name ungültig), `vokabular_wert` (Wert ungültig, etwa eine unbekannte Vorlage oder ein Wert an `data-cv-zurueck`), `vokabular_datenanker` (in einem Datenanker), `vokabular_kombination` (zusammen mit `href`, `id`, `data-slot`, einem zweiten `data-cv-*` oder einem Link um ein großes Bild), `vokabular_kontext` (am falschen Ort: Ansicht oder Dialog nicht auf oberster Ebene, `data-cv-zurueck` außerhalb einer Ansicht, Link in einem Dialog oder Slot, im Kopf außerhalb des Nav-Slots), `vokabular_dialog_inhalt` (Dialog mit Formularelement, Link- oder Datenanker-Slot oder Abschnitt `event.*`), `vokabular_doppelt` (Name doppelt oder Vorlage mehrfach), `vokabular_anzahl` (mehr als 40 Ansichten oder 20 Dialoge), `vokabular_ziel` (Ansicht oder Dialog des Links fehlt), `vokabular_veraendert` (die Bereinigung hätte ein Attribut verändert, meist durch ungültige Verschachtelung wie `section` in `p`).
- `scaffold_invalid: data_ohne_feld`: Datenanker der Quelle `event` ohne `data-field` in einem Gerüst mit `data-cv-*`.

Fehler bei Festtag, Tischplan und Bewegung (event-seite-geruest v5):
- `scaffold_invalid: data_source_context`: `festtag` oder `festtag_bereiche` außerhalb der Vorlage `festtag`, `news_artikel` außerhalb der Vorlage `artikel`.
- `scaffold_invalid: data_filter_forbidden`: ein Filter, den die Vorlage selbst bindet (`area_id` in der Vorlage `bereich`, `day_event_id` in der Vorlage `festtag`).
- `scaffold_invalid: data_preis_unvollstaendig`: `karte_ab`, `karte_ab_angebot` und `karte_ab_pfand` stehen nicht gemeinsam in einem Element mit `data-wenn="karte_ab"` (homepage-datenanker v1.5 § 5.2).
- `scaffold_invalid: tischplan_bereich`: Ein Tischplan außerhalb der Vorlage `bereich` nennt keinen öffentlichen Bereich des Fests oder seiner Festtage in `area_id`.
- `scaffold_invalid: bewegung_endzustand`: Eine CSS-Regel verbirgt Text oder Bild im ruhenden Zustand.
- `scaffold_invalid: slot_kind` bei `event.hier`, `event.tischplan` oder `event.karten_alle`, `vokabular_wert` bei der Vorlage `festtag`, `data_source_unknown` bei `festtag` oder `festtag_bereiche`: Die Formen von v5 sind in dieser Umgebung noch nicht freigegeben. Es wurde nichts geschrieben.

Fehler bei Dateien, Assets, Speisekarte und Design-Thema:
- `scaffold_invalid: <grund>; wo: <ort>`: Eine Datei des Gerüsts wurde abgelehnt; `wo` nennt die Stelle (`assets.<name>`, `slots.<name>`, `html.img`, `fonts.heading`, mit `kopf.` im Kopf, `thema`). Gründe: `datei_fremd` (unbekannt, gelöscht oder nicht aus der Vereinsablage dieses Vereins), `datei_nicht_fertig` (Upload nicht abgeschlossen), `datei_privat` (nicht öffentlich), `datei_ordner` (kein Leserecht auf den Ordner), `datei_typ` (falscher Dateityp, etwa kein Bild), `datei_zu_gross`, `video_format`, `video_dauer`, `untertitel_format`, `inhalt_format` (Thema oder Vorlage ist kein JSON-Objekt).
- `scaffold_invalid: img_src` (feste Bildadresse in einem neu geschriebenen Gerüst), `asset_unbekannt` (Name in `data-datei` fehlt unter `assets`), `asset_form` (Assets ungültig), `v4_stufe` (Form noch nicht freigegeben).
- `scaffold_invalid: thema_form`, `thema_farbe`, `thema_schrift` und `custom_css_rejected: <grund>`: Das Design-Thema hat eine ungültige Form, Farbe, Schrift oder CSS.
- `scaffold_invalid: kartenvorlage_<grund>`: `format` (keine gültige Vorlage), `pflicht_fehlt`, `pflicht_doppelt`, `pflicht_ort` (Pflichtfeld am falschen Ort, mit Kindelementen oder in einem Slot), `pflicht_verborgen` (`hidden`, `aria-hidden` oder `inert`), `liste` (Liste oder Muster fehlt oder doppelt), `marker` (unbekannter Marker), `vokabular` (kein `data-cv-*` in der Karte), `datenanker`, `slot_art` (nur `heading`, `text`, `image`), `slots` (mehr als 20).
- `kartenvorlage_invalid: <grund>`: Die Datei der Kartenvorlage wurde abgelehnt, mit den Gründen der Vereinsablage oder `format` (kein JSON-Objekt) und `size` (über 64 KiB).
- `file_check_unavailable` bzw. `design_check_unavailable`: Die Prüfung der Dateien war nicht erreichbar; nichts wurde geschrieben, später erneut senden. `menu_template_version_conflict`: Die Vorlage wurde gleichzeitig übernommen; mit `menu_template_show` prüfen. `menu_template_not_found`: Das Event hat keine Kartenvorlage. `stufe_aus`: Die Kartenvorlage ist noch nicht freigegeben.

### Bereiche einrichten, besetzen und dokumentieren

1. Bereich anlegen: `comvenio action call cai.event.09.area_list_add_show_update_delete_bulk_copy --input '{"operation":"add","event_id":"<event-id>","area":{"name":"Bühne","description":"Programm und Technik","color":"#5b5bd6","is_public":true,"area_category":"stage"}}'`, oder mehrere in einem Aufruf (kritisch) mit `operation=bulk` und `areas`. Bereichsfelder sind `name`, `description`, `color`, `is_public`, `public_description` und `area_category`; ob ein Bereich die Default-Area ist, entsteht automatisch beim Event und lässt sich über die Action nicht setzen. Für die öffentliche Festseite kommen `kurztext` (höchstens 80 Zeichen), `symbol` (eines von `zelt`, `glas`, `bar`, `wurst`, `besteck`, `watte`, `dosen`, `wc`, `info`) und `sort_order` (0 bis 10000, Reihenfolge der öffentlichen Liste) dazu.
   **Kennfarbe** (`color`, area-color-palette v1, nur DEV): ein Wert der festen, kontrastgeprüften Palette – `#d0312d` rot, `#c4600a` orange, `#9a7b00` senf, `#6b8e23` oliv, `#2e8b47` gruen, `#00807a` petrol, `#1288a8` tuerkis, `#2f6fb3` blau, `#5b5bd6` indigo, `#9b4fc0` violett, `#c2387a` magenta, `#9c6b3c` braun, `#6b7280` grau – groß oder klein geschrieben (Comvenio speichert ihn klein), oder `null` für keine Kennfarbe. Das gilt für `add`, `update` und `bulk`; einen anderen Wert weist schon die Action vor dem Senden mit den erlaubten Werten ab, bei `bulk` den ganzen Aufruf. Lehnt Comvenio selbst ab, heißt der Grund `farbe_nicht_in_palette`, und es wurde nichts gespeichert. **Bestand:** Eine bisherige Farbe außerhalb der Palette bleibt unverändert, solange du sie nicht änderst – `update` ohne `color` sendet kein Farbfeld (etwa beim Umbenennen).
   Öffnungszeiten je Tag, nur über die Zeitfenster des Bereichs: `--input '{"operation":"hours_set","area_id":"<area-id>","hours":[{"opens_at":"2027-06-18T20:00:00+02:00","closes_at":"2027-06-19T01:00:00+02:00","note":"Letzte Runde 00:30"}]}'` ersetzt alle Zeitfenster des Bereichs (immer die ganze Liste, höchstens 21; eine leere Liste entfernt sie, öffentlich sichtbar). Der Tag ergibt sich aus dem Beginn (Europe/Berlin); ein Ende um genau 00:00 zählt zum Vortag. Lesen mit `operation=hours_show` und `area_id`. Der Bereich muss zu einem Event des gewählten Vereins gehören. So bleibt ein Festzelt ein Bereich mit mehreren Tagen, statt je Festtag einen gleichnamigen Bereich anzulegen. `opens_at` und `closes_at` direkt am Bereich nehmen `add`, `update` und `bulk` nicht mehr an; die Action lehnt sie mit einem Hinweis auf `hours_set` ab. `show` und `list` zeigen diese alten Felder noch an; maßgeblich sind die Zeitfenster aus `hours_show`.
   Lehnt Comvenio die Zeitfenster ab, nennt die Antwort einen festen Grund (fest-planungswarnungen v1, nur DEV): `hours_invalid: ende_vor_beginn` (Ende nicht nach dem Beginn; prüft schon die Action vor dem Senden), `hours_invalid: zu_lang` (mehr als 24 Stunden), `hours_invalid: tag_passt_nicht` (`day` ist nicht das Kalenderdatum des Beginns) oder `hours_invalid: ueberschneidung`; ein Grund, den diese CLI nicht kennt, erscheint als `hours_invalid`. Es wird dann nichts geändert. Liegt ein gespeichertes Fenster außerhalb des Fests, trägt es in `hours_set` und `hours_show` `warnings` mit `ausserhalb_fest` („Die Zeit liegt außerhalb des Fests.“); gespeichert ist es trotzdem (siehe „Planungswarnungen“ unten).
   **Festtage eines zusammengeführten Fests (festival-areas v1, nur DEV).** Hat ein Fest seine Bereiche zusammengeführt (`cai.event.44.area_merge`), gibt es jeden Bereich nur einmal am Fest; was je Festtag anders ist, steht in der Tageszeile des Bereichs. Lesen: `"operation":"days_show","area_id":"<bereich-id>"` zeigt je Festtag `is_active`, `public_text`, `version` und `counts` (Fenster, Programmpunkte, Aufgaben, Schichten, eigene Karten; `null` heißt: gerade nicht zählbar). Setzen: `"operation":"day_set","area_id":"…","day_event_id":"<festtag-id>","is_active":true,"public_text":null,"version":<stand>` (öffentlich sichtbar; alle vier Felder sind Pflicht: `public_text: null` heißt „der Text des Bereichs“, `version: null` ein Tag ohne Zeile, sonst den Stand aus `days_show` senden). Die Antwort ist die gespeicherte Zeile; stimmt sie nicht mit dem Gesendeten überein oder ist die `version` nicht gestiegen, meldet die CLI `SAVED_RESPONSE_UNREADABLE`. Einen Tag mit Einträgen auf inaktiv zu setzen lehnt Comvenio ab (`area_day_tag_hat_eintraege` mit den Anzahlen); erst die Einträge einzeln entfernen oder verschieben. Zeitfenster eines einzelnen Tags: `"operation":"hours_day_set","area_id":"…","day_event_id":"…","windows":[{"opens_at":"…","closes_at":"…"}],"version":<stand>` ersetzt nur die Fenster dieses Tags (höchstens 21 je Bereich über alle Tage); `hours_set` mit der ganzen Liste lehnt Comvenio bei einem zusammengeführten Fest mit `area_day_tagesroute_verwenden` ab. Ein neuer Bereich wird am Fest angelegt, nicht an einem Festtag (`add`, `bulk`, `copy` an einem Festtag: `area_day_bereich_gehoert_zum_fest` mit der Kennung des Fests). Leitung (`cai.event.11 add` mit `lead.day_event_id`) und Team (`cai.event.10 add` mit `day_event_id`) gelten an einem Tag oder, ohne Angabe oder mit `null`, an allen; `cai.event.10 remove` mit `day_event_id` beendet nur diesen Tag, `clear` verlangt bei einem zusammengeführten Fest `day_event_id` oder ausdrücklich `"alle_tage":true`.
   Bild des Bereichs (für die Bereichsseite der Festseite): erst als Bild (JPEG, PNG, WEBP oder AVIF) **öffentlich** in die Vereinsablage hochladen (`cai.data.06.upload`, siehe [Dateien](dateien.md)), dann am bestehenden Bereich setzen: `--input '{"operation":"update","area_id":"<area-id>","changes":{"image_file_id":"<file-id>","image_alt":"Das Festzelt am Abend","image_credit":"Foto: Musikverein"}}'`. `image_alt` ist der Alternativtext (höchstens 200 Zeichen), `image_credit` der Bildnachweis (höchstens 120 Zeichen); leer zählt wie nicht gesetzt. `null` entfernt Bild, Alternativtext oder Nachweis einzeln. Comvenio prüft das Bild beim Setzen: Datei des eigenen Vereins, öffentlich, fertig hochgeladen und in einem Ordner, den du lesen darfst; sonst wird nichts gespeichert (`area_image_invalid`). `add` und `bulk` nehmen das Bild nicht an. `show` und `list` zeigen `image_file_id`, `image_alt` und `image_credit`; öffentlich erscheinen sie nur, solange die Datei diese Bedingungen erfüllt. Bilder an Bereichen wirken erst, wenn Comvenio sie freigegeben hat (Stufe 3 von event-seite-geruest v4); vorher lehnt Comvenio sie mit `area_image_invalid: v4_stufe` ab.
   Bildart (v1.5 § 3.4, nur DEV): `"image_kind":"zeichnung"` oder `"foto"` in `changes` von `update` (ohne Wert gilt `foto`); ob ein Bild rund oder frei gestellt erscheint, regelt das Event-CSS. `image_kind` gehört zu den Bildfeldern: fehlt das Bild öffentlich, fehlt auch die Bildart. Die Kategorie `fun` („Spiel und Spaß“, etwa Schiffsschaukel oder Schießstand) ergänzt `stage`, `bar`, `food`, `info` und `service`; die Festseite zeigt zu jeder Kategorie einen festen Text. Als gespeichert gilt `image_kind` erst nach dem Zurücklesen des Bereichs.
2. Bereich ändern: `operation=update` mit `area_id` und `changes`. Bereich löschen (kritisch): `operation=delete` mit `area_id`, danach `comvenio action confirm …`.
3. Mitglieder zuweisen: `comvenio action call cai.event.10.assignment_list_add_remove_clear --input '{"operation":"add","area_id":"<area-id>","event_id":"<event-id>","member_id":"<member-id>"}'`; entfernen (kritisch) mit `operation=remove` und `member_id`, leeren (kritisch) mit `operation=clear`.
4. Bereichsleitung anlegen: `comvenio action call cai.event.11.lead_list_add_update_delete --input '{"operation":"add","area_id":"<area-id>","lead":{"member_id":"<member-id>","title":"Bereichsleitung","is_default":true}}'`. `title` ist die Bezeichnung der Leitung, `is_default` markiert die hauptverantwortliche Leitung; Verein und Bereich ergänzt die Action selbst. `role` ist der frühere Name von `title` und wird weiter angenommen, aber nicht zusammen mit `title`. Ändern mit `operation=update`, `lead_id` und `changes` (`title`, `is_default`); das Mitglied einer Leitung lässt sich nicht ändern, dafür die Leitung löschen (kritisch) und neu anlegen.
5. Notiz hinterlegen: `comvenio action call cai.event.12.area_note_list_add_update_delete --input '{"operation":"add","area_id":"<area-id>","note":{"content":"Stromanschluss geprüft"}}'`. Bereichsnotizen sind immer intern; `is_public` gibt es nicht. Ändern mit `operation=update`, `note_id` und `changes` mit dem ganzen neuen `content`. Notizen auflisten braucht `limit` und `offset`: `--input '{"operation":"list","area_id":"<area-id>","limit":20,"offset":0}'`.

### Programm und Kontakte pflegen

1. Programmpunkt anlegen: `comvenio action call cai.event.13.program_list_add_update_delete_reorder --input '{"operation":"add","event_id":"<event-id>","item":{"area_id":"<area-id>","title":"Eröffnung","description":"Begrüßung durch den Vorstand","start_time":"2026-08-15T18:00:00+02:00","end_time":"2026-08-15T18:15:00+02:00","time_label":"Sa 18:00","icon":"Music","image_file_id":"<file-id>","sort_order":10}}'`.
2. Reihenfolge ändern (kritisch): `--input '{"operation":"reorder","event_id":"<event-id>","item_ids":["<program-item-1>","<program-item-2>"]}'` — `item_ids` trägt die neue Reihenfolge, danach `comvenio action confirm …`.
3. Kontakt anlegen: `comvenio action call cai.event.14.contact_list_add_update_delete --input '{"operation":"add","event_id":"<event-id>","contact":{"area_id":"<area-id>","name":"Max Mustermann","role":"Technik","email":"max@example.org","phone":"+49...","visibility":"members"}}'`.

Programmfelder neben Titel, Beschreibung und Zeiten: `time_label` (angezeigte Zeit statt `start_time`, z. B. „Sa ab 18 Uhr“), `icon` (Lucide-Symbol wie `Music`), `image_file_id` (Kopfbild) und `flyer_file_id` (Flyer als Bild oder PDF), beide Dateien des Vereins, sowie der Verweis `reference_type` (die Web-App nutzt `tournament`), `reference_id`, `reference_label` und `reference_url`. Bei `update` lässt sich zusätzlich `area_id` ändern; der Bereich muss zum Event oder seinem Fest gehören.
Ortstext eines Programmpunkts ohne eigenen Bereich (v1.5 § 2.1, nur DEV): `"place_text":"Eingang Giselaweg"` (höchstens 80 Zeichen, ohne Zeilenumbruch) gilt nur an einem Punkt am Standardbereich des Events; mit einem anderen Bereich lehnt Comvenio ab (`program_place_with_area`). Wechselt ein `update` auf einen anderen Bereich ohne `place_text`, löscht Comvenio den Ortstext; `"area_id":null` ist nicht erlaubt. Dieser Text ist öffentlich sichtbar. Keine Privatadresse und keine Namen von Personen ohne deren Einwilligung. Die Antwort nennt diesen Satz in `place_text_notice`; als gespeichert gilt der Ortstext erst, wenn die Antwort ihn zeigt (sonst `field_not_saved`). Öffentlich erscheint er nur, solange der Abschnitt Programm sichtbar ist.

**Ende für den Live-Status (event-live-status v1).** Ein Punkt mit `start_time`, aber ohne `end_time` gilt auf der Festseite nie als „läuft gerade“; ein Punkt nur mit `time_label` hat nie einen Status. Die Antwort von `add`, `update` und `list` trägt bei einem solchen Punkt `ende_fehlt: true`. Bei `add` und `update` steht dazu `hint`: „Ohne Ende zeigt die Festseite nicht, dass dieser Punkt gerade läuft.“ Abhilfe: `update` mit `"changes":{"end_time":"…"}`. Antwortet der Dienst ohne `ende_fehlt` (Stand vor event-live-status v1), gibt die CLI keinen Hinweis.

**Art eines Programmpunkts (event-live-status v2).** `"art"` im Punkt (`add`, `update`) sagt, was gerade läuft, und zeigt es im 3D-Plan der Festseite: `musik` (Band, Kapelle, DJ: Noten und Lichtkegel am Ort des Punkts, im Tischplan die Band auf der Bühne), `festzug` (Figuren laufen den Festzugweg der Umgebung nach Fortschritt), `einzug` (Einzug ins Zelt: Figuren laufen den Einzugsweg auf dem Festplatz), `gottesdienst` (ruhendes Zeichen am Ort, keine Figuren; Text in der Legende), `verlosung` (keine Wirkung im Plan, nur Text). Ohne Angabe (`null`) hat der Punkt keine Wirkung im Plan; bei `update` löscht `"art":null` die Art. Die Art wird nie aus Titel oder Symbol geraten. Ein anderer Wert wird vor dem Aufruf abgelehnt (der Dienst antwortet sonst `program_art_unknown`). `list` zeigt die Art jedes Punkts, auch einen unbekannten gespeicherten Wert unverändert. **Die Art wirkt nur bei Punkten mit Beginn und Ende:** ein Punkt mit `start_time`, aber ohne `end_time` trägt `ende_fehlt` (siehe oben) und zählt nie als „läuft gerade“. Beispiel: `"item":{"area_id":"<area-id>","title":"Festzug","start_time":"2027-06-20T09:00:00+02:00","end_time":"2027-06-20T10:30:00+02:00","art":"festzug"}`. Ein älterer Dienst kennt `art` noch nicht und lehnt das Feld ab.

**Planungswarnungen (fest-planungswarnungen v1, nur DEV).** Programmpunkte, Öffnungszeiten und Schichten außerhalb des Fests werden gespeichert, tragen aber eine Warnung in der Antwort. Die Antwort von `cai.event.13` (`list`, `add`, `update`, je Punkt neben `hint`) und von `cai.event.09` (`hours_show`, `hours_set`, je Zeitfenster) hat dann ein Feld `warnings`: eine Liste aus `code` und `text`. Die Texte sind fest:

| `code` | `text` |
|---|---|
| `ausserhalb_fest` | Die Zeit liegt außerhalb des Fests. |
| `ausserhalb_festtag` | Der Programmpunkt liegt außerhalb seines Festtags. |
| `ausserhalb_oeffnungszeit` | Der Programmpunkt liegt außerhalb der Öffnungszeiten seines Bereichs. |
| `doppelt_eingeteilt` | Diese Person ist zur selben Zeit schon in einer anderen Schicht eingeteilt. |
| `pruefung_unvollstaendig` | Ob die Schicht im Zeitraum des Fests liegt, ließ sich gerade nicht prüfen. |
| `aufbau_nach_beginn` | Der Aufbau liegt nicht vor dem Beginn des Fests. |
| `abbau_vor_ende` | Der Abbau liegt nicht nach dem Ende des Fests. |
| `zu_weit_vom_fest` | Die Zeit liegt mehr als 14 Tage vom Fest entfernt. |
| `unbekannt` | Unbekannter Hinweis des Dienstes. |

Eine leere Liste heißt: geprüft, nichts gefunden. Fehlt das Feld, wurde nicht geprüft (ohne Planungsrecht oder vor diesem Stand von Comvenio). `unbekannt` steht für einen Hinweis, den diese CLI noch nicht kennt; die CLI aktualisieren. Die CLI rechnet keine Warnung selbst nach. Abhilfe: Zeiten oder Bereich mit `update` bzw. `hours_set` ändern oder die Warnung bewusst stehen lassen. Die Warnungen an Schichten stehen unter [Aufgaben](aufgaben.md).

### Momente (Gäste-Feed) der Eventseite

Die Momente sind der Gäste-Feed eines Events: Besucher und Verein posten Text und Bilder, die auf der öffentlichen Eventseite erscheinen. Alle Operationen von `cai.event.36.feed_list_post_moderation_approve_reject` nennen das Event; es muss zum gewählten Verein gehören.

1. Öffentliche Momente lesen (nur bei einem veröffentlichten öffentlichen Event): `comvenio action call cai.event.36.feed_list_post_moderation_approve_reject --input '{"operation":"list","event_id":"<event-id>","limit":50}'`.
2. Als Verein posten (kritisch, öffentlich): `--input '{"operation":"post","event_id":"<event-id>","post":{"body":"Der Festzug ist gestartet!"}}'`, danach `comvenio action confirm …`. Der Beitrag erscheint mit der Vereinszeile (`as_club`, Standard `true`); ohne Recht im Verein lässt der Dienst die Zeile still weg. Text höchstens 500 Zeichen. Der Dienst prüft Text und Bild, bevor der Beitrag öffentlich wird; verlangt der Verein Freigaben, wartet ein Beitrag ohne Veranstalterrecht (`awaiting_approval`).
3. Bild zum Beitrag: `image_file_id` nimmt nur ein Bild aus dem Gäste-Feed-Upload genau dieses Events, höchstens 60 Minuten vor dem Beitrag hochgeladen. Eine andere Datei des Vereins lehnt der Dienst ab („Das Bild gehört nicht zu diesem Feed“). Hochladen (nur auf DEV, JPEG, PNG, WebP oder GIF bis 10 MB): `comvenio action call cai.event.37.feed_image_upload --file ./festzelt.jpg --input '{"event_id":"<event-id>"}'`. Ein Hintergrundauftrag holt dafür als angemeldete Person ein Upload-Ticket (nur bei einem veröffentlichten öffentlichen Event) und meldet die Datei-ID, die dann in `post.image_file_id` gehört. Das Bild liegt danach öffentlich im Speicher des Gäste-Feeds; sichtbar wird es erst mit dem Beitrag. Keine Fotos, auf denen Personen ohne deren Einwilligung zu erkennen sind.
4. Moderationsliste (Recht `manage_events`): `--input '{"operation":"moderation","event_id":"<event-id>"}'` — mit `"include_published":false` nur die wartenden, abgelehnten, gemeldeten und ausgeblendeten Beiträge. Je Beitrag steht da: die Prüfung (`pruefung`: `unauffaellig`, `auffaellig` oder `nicht_geprueft`), warum er wartet (`vorlage_grund`), der Ort, den der Gast gewählt hat (`ort_area_id`; `ort_herkunft`: `qr`, `angabe` oder `standort`), ob er auf die Leinwand will (`leinwand_wunsch`) und ob er dort läuft (`leinwand`), die Angabe zu Personen (`personen`: `keine` oder `einverstanden`), ob eine Meldung offen ist (`meldung_offen`) oder der Beitrag vorläufig verborgen ist (`vorlaeufig_verborgen`), der Stand `freigabe_stand` und die Meldungen (`meldungen`: Kennung, Grund, Text der Meldung, ob eine abgebildete Person oder ein Elternteil meldet (`betroffen`), `sperrt`, Entscheidung und deren Begründung). Ein Wort, das diese CLI noch nicht kennt, steht unverändert da. **Nie** erscheinen die E-Mail-Adresse eines Gasts und Name oder Kontakt der meldenden Person. Eine Bildadresse (`image_url`, `thumb_url`) steht nur bei einem **freigegebenen** Beitrag: `pruefung` ist genau `"unauffaellig"`, `meldung_offen` und `vorlaeufig_verborgen` sind genau `false`, jede Meldung ist mit `bleibt` entschieden und `hidden_by_admin` ist `false`. Sonst sind beide `null`, und `bild_hinweis` sagt, warum (der erste passende Satz): „Bild gemeldet, im Planer ansehen“ (Meldung offen oder ohne Entscheidung), „Bild auffällig, im Planer ansehen“, „Bild nicht geprüft, im Planer ansehen“, „Bild ohne Prüfergebnis, im Planer ansehen“ (Prüfung läuft noch oder älterer Beitrag) bzw. „Bild zurückgehalten, im Planer ansehen“. So gehen nur ausdrücklich unauffällig geprüfte Bilder ohne offene Meldung an KI-Werkzeuge; der Planer zeigt auffällige Bilder unscharf bis zum Klick. Ein Bild erkennt die CLI am Feld `hat_bild` des Dienstes (auch ohne auflösbare Adresse). Antworten von `approve`, `reject` und `leinwand` tragen nie eine Bildadresse („Bild im Planer ansehen“), auch nicht bei einer Wiederholung desselben Aufrufs. `vorlage_grund` steht unverändert da, auch neue Werte wie `notbremse`, `notbremse_unbekannt` oder `wartet_auf_team`. Die öffentlichen Listen (`list`, `cai.event.38` `moments`) und die Antwort auf `post` bleiben, wie sie sind: Sie zeigen nur, was ohnehin öffentlich ist bzw. was der Dienst dem Absender zurückgibt.
5. Freigeben (kritisch, öffentlich): `--input '{"operation":"approve","event_id":"<event-id>","post_id":"<post-id>"}'`, danach `comvenio action confirm …`. Ohne `leinwand` gilt der Wunsch des Gasts, wenn Ort und Angabe zu Personen vorliegen; `"leinwand":false` heißt „Nur Seite“, `"leinwand":true` „Seite und Leinwand“. Die Vorschau nennt, was der Mensch vor der Freigabe wissen muss: Wunsch, Ort in Worten, Angabe zu Personen, Ergebnis der Prüfung, offene Meldungen und den Hinweis „Passt die Angabe zu Personen? Minderjährige mit Alkohol nicht freigeben.“; Text und Name des Moments stehen in den Wirkungen. Die Bestätigung sendet genau den Stand (`freigabe_stand`), den die Vorschau gelesen hat: Wurde der Beitrag dazwischen geändert, antwortet der Dienst `neu_pruefen`, die CLI gibt das weiter und versucht es nicht noch einmal; dann `moderation` neu lesen und neu freigeben. Weitere Ablehnungen des Dienstes: `leinwand_nicht_erlaubt` (es fehlen Wunsch, Ort oder Angabe zu Personen; mit `leinwand:false` nur auf die Seite) und `meldung_offen` (erst über die Meldung entscheiden, Schritt 7). Hat der Beitrag ein Bild, das nicht freigegeben ist (siehe Schritt 4), oder fehlt zum Bild die Angabe zu Personen (`keine` oder `einverstanden`), brechen `approve` und `leinwand` mit `true` vor Vorschau und Schreiben ab (`bild_im_planer_pruefen`): Solche Bilder gibt nur der Planer frei, nachdem ein Mensch sie angesehen hat; die Bestätigung liest den Beitrag erneut und bricht ebenso ab, wenn inzwischen eine Meldung eingegangen ist. Textmomente sind nicht betroffen. Ausblenden: `operation=reject` mit denselben Feldern, ohne Bestätigung; ein ausgeblendeter Textmoment lässt sich wieder freigeben, ein ausgeblendetes Bild nur im Planer. Gehört der Beitrag nicht zum genannten Event, ändert sich nichts (`feed_post_unknown`).
6. Beitrag bearbeiten (kritisch, öffentlich, Recht `manage_events`): `--input '{"operation":"edit","event_id":"<event-id>","post_id":"<post-id>","changes":{"body":"Treffpunkt an der Bar."}}'`, danach `comvenio action confirm …`. `changes` nimmt `body` (höchstens 500 Zeichen) und `title` (höchstens 200 Zeichen, `""` leert ihn; die Momente der Eventseite zeigen nur den Text); was fehlt, bleibt. Bearbeiten kann nur, wer den Beitrag geschrieben hat, und nur, solange er nicht ausgeblendet ist (`feed_post_not_editable`); einen fremden Beitrag ausblenden (`reject`) und neu schreiben (`post`). Der neue Text wird erneut geprüft: Schlägt die Prüfung an, wird der Beitrag ausgeblendet; ohne Veranstalterrecht oder bei nicht erreichbarer Prüfung wartet er wieder auf Freigabe. Die Antwort nennt den Stand danach (`moderation_status`; `null`, wenn er nicht gelesen werden konnte, dann mit `moderation` nachsehen). Gehört der Beitrag nicht zum genannten Event, ändert sich nichts (`feed_post_unknown`).
7. Meldung entscheiden (kritisch, öffentlich, Recht `manage_events`): Jede Meldung nimmt den Beitrag sofort von Seite und Leinwand. `--input '{"operation":"report_decide","event_id":"<event-id>","report_id":"<meldung-id>","entscheidung":"bleibt","begruendung":"Die Meldung trifft nicht zu."}'`, danach `comvenio action confirm …`; `entscheidung` ist `bleibt` (wieder sichtbar) oder `entfernt` (verborgen). Die `begruendung` (1 bis 1000 Zeichen) ist Pflicht und geht in der Mitteilung an die Meldenden mit; jede Entscheidung löst Mitteilungen an Meldende und Absender aus, darum gibt es sie nur mit Bestätigung. Mit `weitere_report_ids` (höchstens 50) entscheidest du über weitere Meldungen **desselben** Beitrags gleichzeitig. Meldet eine abgebildete Person oder ein Elternteil, ist nur `entfernt` möglich (`nur_entfernen`: „Eine betroffene Person hat gemeldet; nur ‚entfernt‘ ist möglich.“); ist über eine Meldung schon entschieden, antwortet der Dienst `bereits_entschieden`. `bleibt` zu einem Beitrag mit Bild gibt es nur im Planer (`bild_im_planer_pruefen`); `entfernt` geht auch hier. Steht die Meldung nicht in der Moderationsliste dieses Events, ändert sich nichts (`feed_report_unknown`).
8. Leinwand: `--input '{"operation":"leinwand","event_id":"<event-id>","post_id":"<post-id>","leinwand":false}'` nimmt einen Moment sofort von der Leinwand (die sichere Richtung, ohne Bestätigung); `"leinwand":true` bringt ihn nur nach einer Bestätigung dorthin, mit derselben Vorschau wie die Freigabe und dem Stand der Vorschau. Ohne Wunsch des Gasts, Ort oder Angabe zu Personen lehnt der Dienst ab (`leinwand_nicht_erlaubt`), bei einer offenen Meldung ebenso (`meldung_offen`).
9. Notbremse „Mitmachen pausieren“ (nur auf DEV, Recht `manage_events`): `comvenio action call cai.event.43.live_pause --input '{"operation":"get","event_id":"<fest-id>"}'` sagt, ob das Teilen pausiert ist (`pausiert`); bei einem Festtag gilt der Wert des Fests (`fest_id`). `--input '{"operation":"set","event_id":"<fest-id>","pausiert":true}'` zieht die Bremse sofort, ohne Bestätigung: Neue Beiträge und Upload-Tickets des ganzen Fests werden abgelehnt (`mitmachen_pausiert`), die Leinwand bleibt leer, freigegebene Momente bleiben auf der Seite, die Moderation geht weiter. `"pausiert":false` löst sie nur nach einer Bestätigung („Teilen wird wieder möglich; die Leinwand zeigt wieder freigegebene Momente.“). Die Notbremse gilt für das ganze Fest: Mit der Kennung eines Festtags antwortet der Dienst `live_pause_requires_festival`; dann die Kennung des Fests nehmen (`parent_event_id` des Festtags, `cai.event.02.show`).
10. Prüfen, was ein Gast sieht (nur auf DEV): `comvenio action call cai.event.38.public_anchor_sources --input '{"operation":"moments","event_id":"<event-id>","nur_bilder":true}'` liest die öffentliche Antwort der Momente. `unexpected_fields` nennt jedes Feld außer `id`, `body`, `image_path`, `published_at` und `club_name`; vor einer Freigabe muss die Liste leer sein (kein Name, kein Profilbild).

### Öffentliche Anker der Festseite prüfen (nur DEV)

`cai.event.38.public_anchor_sources` liest die öffentlichen Quellen, die die Festseite ohne Anmeldung liest, und zeigt damit genau, was ein Gast sieht. Jede Operation nennt ein Event des gewählten Vereins; die Antwort trägt `quelle` und `items` (Liste) oder `item` (Einzelnes).

| Operation | Quelle | Felder der Eingabe |
|---|---|---|
| `areas` | öffentliche Bereiche | `kategorie` (Liste aus `stage`, `bar`, `food`, `info`, `service`, `fun`); je Bereich auch `image_kind` |
| `area`, `area_hours` | ein Bereich, seine Öffnungszeiten | `area_id` |
| `program` | Programmpunkte (ohne verantwortliches Mitglied), mit `place_text` | `area_id`, `day_event_id` |
| `sponsor_links` | Sponsoren-Verknüpfungen mit `is_sponsored` und `unpaid_support_confirmed` | `area_id` |
| `festival_days` | Festtage mit `day_title`, `day_color` und Bild (nur bei sichtbarem Programm) | — |
| `festival` | Festprofil mit Chronik | — |
| `news`, `news_article` | Neuigkeiten des Events | `limit` (1–50), `angepinnt_nur`; `news_id` |
| `moments` | Momente | `limit` (1–24), `nur_bilder`, `day_event_id` |
| `menus` | öffentliche Speisekarten des Events | — |
| `live` | Live-Status jetzt (Bereiche, Programmpunkte, Festtage) | — |

- **`program` zeigt dieselbe Menge wie das Programm der Festseite:** Hat das Fest veröffentlichte Festtage, liest die Action deren Programme in Tagesreihenfolge, je Tag nach Beginn und dann nach Reihenfolge sortiert; Punkte am Fest selbst gehören dann nicht dazu. Ohne Festtage gilt das eigene Programm des Events. Punkte ohne Uhrzeit und ohne Zeitangabe (`time_label`) zeigt die Seite nicht, die Action auch nicht. `day_event_id` beschränkt auf einen veröffentlichten Festtag des Fests; eine andere Kennung ergibt eine leere Liste. Jeder Punkt nennt in `event_id` den Festtag, zu dem er gehört.
- **`moments` ohne `day_event_id`** zeigt wie die Festseite nur die Momente am genannten Event selbst; die Momente eines Festtags liest du mit dessen Kennung in `day_event_id`.
- **`live`** liest den Live-Status, den die Festseite zeigt, zur aktuellen Uhrzeit: `jetzt`, `phase`, `gueltig_bis`, `heute_day_event_id`, `festkalendertag`, je Bereich `status` (`offen`, `zu`, `heute_zu`, `vorbei`), `offen_bis`, `oeffnet_um`, `jetzt_titel` und die Fenster des Tages (`heute_fenster`, `heute_von`, `heute_bis`), je Programmpunkt `status` (`laeuft`, `kommt`, `vorbei`) und je Festtag `status` (`heute`, `kommt`, `vorbei`) mit `jetzt_titel` und `jetzt_ort`. Die Felder der Datenanker bildet die Seite daraus: `status_text` aus `status` mit `offen_bis` bzw. `oeffnet_um` („Jetzt offen bis …“, „Gerade zu, öffnet …“), `laeuft` aus dem Status `laeuft` eines Programmpunkts, `heute` aus dem Status `heute` eines Festtags. Einen anderen Zeitpunkt nimmt die öffentliche Abfrage nicht an; einen Zeitpunkt prüfst du nur über eine Vorschau der Eventseite mit `zeitpunkt` im Browser.

### Lage des Fests lesen (nur DEV)

`cai.event.41.festival_overview` liest die Lage eines Fests, wie sie der Festplatz im Planer zeigt (festival-overview v1, nur DEV): `comvenio action call cai.event.41.festival_overview --input '{"operation":"festival_overview","event_id":"<fest-id>"}'`. Die Kennung ist die des Fests (Festwurzel mit Festprofil), nicht die eines Festtags; das Fest muss zum gewählten Verein gehören, und du brauchst `manage_events` als Vereinsrolle (vereinsweit oder in der Abteilung des Fests). Ohne Recht, bei einem unbekannten Fest oder einem Fest eines anderen Vereins antwortet Comvenio gleich: nicht gefunden. Für einen Festtag kommt `festival_overview_not_root`, für eine Veranstaltung ohne Festprofil `festival_overview_not_festival`.

**Mit Tag (festival-overview v1.1, nur DEV).** `--input '{"operation":"festival_overview","event_id":"<fest-id>","tag":"<festtag-id>"}'` liest den Stand eines Festtags: Schichten, Karten und Orte nur dieses Tags; Gastvereine, Checkliste, Fristen und Anmeldeschluss gelten weiter fürs ganze Fest (`festweit`). Die Antwort trägt zusätzlich `tag`, `festweit`, `tage` (die Festtage des Fests), `schichten_bezug` und `orte` (je Ort `punkte`, `schichten`, `karte`, `leitung`); `null` bleibt `null` (nie 0), `unvollstaendig` kann auch die Mitgliederdaten oder `umstellung` nennen. Ohne `tag` ist die Antwort wie bisher das ganze Fest. Fehlt `operation`, lehnt die Action ab: Seit v1.1 hat die Action zwei Teiloperationen. Ein ungültiger oder fremder Tag gibt `festival_overview_tag_invalid` bzw. `festival_overview_tag_not_in_festival`.

**Ansprechpartner im Einsatz lesen.** `--input '{"operation":"einsatz_kontakte","event_id":"<fest-id>","tag":"<festtag-id>"}'` (`tag` optional, sonst der Tag von heute) liest, wen ein Helfer im Einsatz anrufen kann: `ansprechpartner` (Name, Funktionen, Quelle, `telefon`, `notfall`), `meine_schichten` mit Folgeschicht und `telefon_bis`. Dafür genügt ein aktives Mitglied des Vereins (`view_events`, kein Planerrecht). Eine Telefonnummer erscheint nur, wenn die Person sie für die Mitglieder ihres Vereins freigegeben hat und der Leser eine eigene bestätigte, noch nicht beendete Schicht dieses Fests hat, und nur bis `telefon_bis`; sonst steht `telefon: null`. Die Ausgabe wird nicht gespeichert und nicht weitergegeben: Nummern gehören in keine Datei und keinen Bericht.

**Im Einsatz nennen und Dienstnummer.** Pro Festrollen-Art (`cai.event.42.festival_role_types`, auch bei den Vorlagen) setzt `"im_einsatz_nennen":true` im `set`, dass Personen dieser Art als Ansprechpartner im Einsatz erscheinen (Name für Helfer und Mitglieder sichtbar; Telefonnummer nur mit Freigabe der Person); es gibt kein Recht, ändert die Festseite nicht und bleibt unverändert, wenn es fehlt. Ein Kontakt ohne Mitglied kann als Dienst- oder Organisationsnummer gekennzeichnet werden (etwa die Leitstelle eines Sanitätsdienstes): `comvenio action call cai.event.14.contact_list_add_update_delete --input '{"operation":"dienstnummer","contact_id":"<kontakt-id>","dienstnummer":true,"dienstnummer_bestaetigt":true}'`. Das Kennzeichen setzt nur, wer es ausdrücklich bestätigt (`dienstnummer_bestaetigt: true`, nur nach dem Satz „Das ist eine Dienst- oder Organisationsnummer, keine private Nummer“), über die Vorschau und `action confirm`; ohne Bestätigung `contact_dienstnummer_confirmation_missing`, an einem Kontakt mit Mitglied `contact_dienstnummer_member`. `dienstnummer:false` nimmt es zurück. Beide Schreibwege lesen nach dem Speichern zurück: zeigt die Antwort den gesendeten Wert nicht (etwa bei einem älteren Dienst), gilt er als nicht gespeichert und das CLI meldet das, nicht „gespeichert“.

Die Antwort kommt unverändert so, wie Comvenio sie rechnet; die Action rechnet nichts selbst:

- `stand` (Zeitpunkt der Rechnung), `fenster_bis` (letzter Tag von „Diese Woche“, heute + 7 Tage, Europe/Berlin), `anmeldeschluss` (Datum oder `null`).
- `unvollstaendig`: die Teildienste ohne vollständige Antwort, je mit seinem Namen (der Aufgabendienst für Schichten und Checkliste, der Speisekartendienst für Karten); leer heißt vollständig. Steht dort ein Dienst, fehlen seine Zahlen (`null`), Punkte und Fristen – das heißt „Stand nicht verfügbar“, nie „erledigt“ oder 0.
- `zustaende_bekannt`: `true`, `false` (der Aufgabendienst kennt noch keine Bestätigung; „bestätigt“ heißt dann nur „eingeteilt“) oder `null` (Aufgabendienst ohne Antwort).
- `kennzahlen`: `gastvereine` (`eingeladen`, `zugesagt`, `abgesagt`, `antwort_fehlt`, `mit_problem`), `schichten` (`plaetze_soll`, `plaetze_bestaetigt`, `plaetze_offen`, `eingeladen`, `angefragt` – `null` ohne `manage_tasks`) und `karten` (`bereiche_mit_karte`, `bereiche_brauchen_karte`); `schichten` oder `karten` sind `null`, wenn ihr Dienst fehlt. `null` bleibt `null`.
- `punkte` („Diese Woche“, in der Reihenfolge des Diensts): je Punkt `regel`, `anzahl`, `faellig_am` (Datum oder `null`), `bezug` (nur Kennungen: `guest_club_ids`, `area_ids`, `task_ids`) und `raum` (`gaeste`, `leute`, `gelaende`, `gestalten`). Die Regeln:
  - `gastverein_antwort_ueberfaellig`: Gastverein ohne Antwort, Rückmeldefrist abgelaufen (Problem).
  - `gastverein_antwort_bald`: Gastverein ohne Antwort, Frist in diesem Fenster.
  - `gastverein_essen_fehlt`: zugesagter Gastverein ohne Essensmeldung, Bestellfrist abgelaufen oder in diesem Fenster (abgelaufen: Problem).
  - `schicht_luecke`: künftige Schicht mit fehlenden Plätzen, ohne Fenster.
  - `schicht_anfrage_offen`: offene Anfrage an einer künftigen Schicht (nur mit `manage_tasks`).
  - `karte_fehlt`: Bereich der Art `bar` oder `food` ohne Karte mit aktivem Artikel.
  - `checkliste_faellig`: offene Checklistenaufgabe des Fests, fällig vor dem Ende des Fensters.
  - `checkliste_abgleich_offen`: der Abgleich der Checkliste steht noch aus.
  Eine Regel, die diese Beschreibung noch nicht kennt, kommt ebenfalls unverändert.
- `fristen`: höchstens fünf nächste Fristen mit offenen Einheiten (`art` `gastverein_antwort`, `essen` oder `checkliste`, `datum`, `offen`), auch nach dem Fenster.

Fehlt in der Antwort ein Feld (etwa `unvollstaendig` oder `zustaende_bekannt`) oder scheitert das Lesen, meldet die Action einen Fehler und nie einen leeren Stand.

### Einrichtungsstand eines Fests (nur DEV)

`cai.event.48.festival_setup` liest den Einrichtungsstand eines Fests, wie ihn die Einrichte-Liste im Planer zeigt (festival-setup v2, nur DEV): `comvenio action call cai.event.48.festival_setup --input '{"operation":"festival_setup","event_id":"<fest-id>"}'`. Die Kennung ist die des Fests (Festwurzel mit Festprofil); das Fest muss zum gewählten Verein gehören, und du brauchst `manage_events` als Vereinsrolle. Ohne Recht, bei einem unbekannten Fest oder einem Fest eines anderen Vereins antwortet Comvenio gleich: `festival_setup_nicht_gefunden`. Für einen Festtag kommt `festival_setup_keine_festwurzel`, für eine Veranstaltung ohne Festprofil `festival_setup_kein_fest`.

Die Antwort kommt unverändert so, wie Comvenio sie rechnet; die Action rechnet nichts selbst:

- `eingerichtet_at` (Zeitpunkt oder `null`) und `eingerichtet_quelle` (`planer`, `bestand` oder `null`): Solange `eingerichtet_at` `null` ist und `bestand` nicht in `unvollstaendig` steht, ist die Einrichte-Liste die Startseite des Fests im Planer.
- `unvollstaendig`: `umstellung` (Bereiche werden zusammengeführt) oder `bestand` (die Übernahme bestehender Feste läuft noch; dann ist nur `eingerichtet_at` unbekannt).
- `fertig`: Zahl der Schritte, die fertig oder übersprungen sind.
- `schritte`: die vier Basis-Schritte `tage_ort`, `gelaende_bereiche`, `festleitung_team` (Zahlen `festleitung`, `bereiche`, `mit_leitung`) und `gestalten` (Zahlen `festseite_angelegt`, `festseite_veroeffentlicht`, `oeffentliche_bereiche`), je mit `zustand` (`fertig`, `teilweise`, `offen` oder `null`), `uebersprungen`, `raum`, `section` und `zahlen`. Fehlt eine Quelle, sind `zustand` und `zahlen` des betroffenen Schritts `null`: das heißt „Stand nicht verfügbar“, nie „offen“ und nie 0. `null` bleibt `null`.

Fehlt in der Antwort ein Feld oder scheitert das Lesen, meldet die Action einen Fehler und nie einen leeren Stand.

**Schreiben.** `cai.event.49.festival_setup_set` hat zwei Teiloperationen:

```bash
# Fest ist eingerichtet: die Einrichte-Liste ist danach nicht mehr die Startseite
comvenio action call cai.event.49.festival_setup_set --input '{"operation":"eingerichtet","event_id":"<fest-id>","eingerichtet":true}'
# Zurücksetzen (nur hier möglich): erst Vorschau, dann action confirm
comvenio action call cai.event.49.festival_setup_set --input '{"operation":"eingerichtet","event_id":"<fest-id>","eingerichtet":false}'
# Einen Schritt als „nicht nötig“ markieren (false: „doch nötig“)
comvenio action call cai.event.49.festival_setup_set --input '{"operation":"uebersprungen","event_id":"<fest-id>","schritt":"festleitung_team","uebersprungen":true}'
```

Zurücksetzen bringt die Einrichte-Liste für alle zurück, die das Fest planen; übersprungene Schritte bleiben übersprungen. Darum geht es nur über die Vorschau und `action confirm`. Setzen und Überspringen brauchen keine Bestätigung; das Überspringen ändert den `zustand` des Schritts nicht. Nach jedem Schreiben liest das CLI den Einrichtungsstand zurück und vergleicht ihn mit dem erwarteten Folgezustand (gesetzt: `eingerichtet_at` nicht `null`; zurückgesetzt: `null`; Schritt mit dem gesendeten `uebersprungen`). Die Antwort ist der zurückgelesene Stand. Zeigt die Antwort des Dienstes oder das Zurückgelesene diesen Zustand nicht, meldet das CLI `SAVED_RESPONSE_UNREADABLE` und nie „gespeichert“: Den Stand dann mit `cai.event.48.festival_setup` lesen. Ein unbekannter Schritt gibt `festival_setup_schritt_unbekannt`; die früheren Schritte `schichten`, `leute_einladen` und `gaeste_partner` nimmt das CLI nicht mehr an (Schichten, Einladungen und Gäste zeigen sich als Fortschritt auf dem Festplatz).

**Festleitung.** `cai.event.50.festival_lead` liest und setzt die Festleitung eines Fests: ein oder zwei aktive Mitglieder des Vereins (festival-setup v2, nur DEV). Die Benennung gibt kein Recht; wer mitplanen soll, braucht die Rolle im Verein.

```bash
comvenio action call cai.event.50.festival_lead --input '{"operation":"get","event_id":"<fest-id>"}'
# Die ganze Festleitung in Reihenfolge; [] entfernt sie
comvenio action call cai.event.50.festival_lead --input '{"operation":"set","event_id":"<fest-id>","member_ids":["<mitglied-id>"]}'
```

Lesen braucht `manage_events`, Setzen zusätzlich `view_members` im ganzen Verein (sonst `festival_lead_auswahl_ohne_recht`). Die Antwort nennt je Person `member_id`, `name` und `aktiv`; wer nicht mehr Mitglied ist, steht mit `name` `null` und `aktiv` `false` da, bis die Festleitung neu gesetzt wird. Ist die Mitgliederauskunft nicht erreichbar, sind `name` und `aktiv` `null` und `unvollstaendig` nennt sie. Nach dem Setzen liest das CLI die Festleitung zurück und vergleicht sie mit der gesendeten Liste; sonst `SAVED_RESPONSE_UNREADABLE`. Fehler: `festival_lead_zu_viele` (mehr als zwei), `festival_lead_doppelt`, `festival_lead_kein_mitglied` (unbekannt, fremd oder ausgetreten), `festival_lead_nicht_pruefbar` (nichts geändert, später erneut).

### Kurzadresse und Vorschau eines Events (nur DEV)

`cai.event.51.public_address` liest, prüft, setzt und entfernt die eigene Adresse eines öffentlichen Events und gibt frühere Namen frei (event-kurzadresse v1, nur DEV). Der Verein gibt dem Event einen Pfad (etwa `gruendungsfest`) und eine Vorschau aus eigenem Titel, Text und Bild; wer den Link in einem Messenger teilt, sieht genau diese Vorschau. Gilt nur für ein Event ohne Eltern-Event, das keine Vorlage ist (nicht für einen Festtag). Du brauchst `manage_events`; das Event muss zum gewählten Verein gehören.

```bash
comvenio action call cai.event.51.public_address --input '{"operation":"show","event_id":"<event-id>"}'
# Prüfen, ohne zu schreiben: normalisierter Name und Probleme (Name vergeben, reserviert, ungültig)
comvenio action call cai.event.51.public_address --input '{"operation":"check","event_id":"<event-id>","path":"Gründungsfest","preview_title":"Gründungsfest","preview_description":"12.06.2027 · Festplatz"}'
# Setzen: erst die Vorschau, dann action confirm
comvenio action call cai.event.51.public_address --input '{"operation":"set","event_id":"<event-id>","path":"Gründungsfest","preview_title":"Gründungsfest","preview_description":"12.06.2027 · Festplatz","preview_image_file_id":"<datei-id>"}'
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> --idempotency-key <key>
# Adresse entfernen (Weiterleitungen der alten Namen bleiben belegt)
comvenio action call cai.event.51.public_address --input '{"operation":"delete","event_id":"<event-id>"}'
# Früheren Namen freigeben (Vorschau, dann action confirm; confirm_break, wenn er noch keine 12 Monate früher ist)
comvenio action call cai.event.51.public_address --input '{"operation":"release_former_path","event_id":"<event-id>","name":"sommerfest"}'
comvenio action call cai.event.51.public_address --input '{"operation":"release_former_subpage","event_id":"<event-id>","key":"map","name":"plan","confirm_break":true}'
```

**Vor dem Speichern zeigt die Vorschau**, was ein Messenger zeigen wird: die Hauptseite und jede Unterseite (Lageplan, Programm, Momente, DJ) mit Adresse, Titel und Text, das Bild (oder die erzeugte Karte aus Titel, Text und Logo, die erscheint, wenn das Bild ungültig wird) und den Hinweis, dass Adresse, Titel, Text, Ort und Bild öffentlich sind und keine Namen, Telefonnummern oder Anschriften von Personen enthalten sollen. Die Seiten eines öffentlichen Bereichs tragen später den Namen des Bereichs als Vorsatz des Titels; sie kommen vom Dienst und stehen nicht in der Vorschau. Gespeichert wird erst mit `action confirm`: Erst dann sendet das CLI `preview_confirmed: true`. Das Prüfen läuft schon bei der Vorschau; ein Problem (Name vergeben, reserviert, ungültig) kommt vor der Bestätigung.

Namen: Kleinbuchstaben, Ziffern und einzelne Bindestriche, 2 bis 63 Zeichen; Eingaben werden normalisiert (`Gründungsfest` wird `gruendungsfest`). Ein Pfad gilt je Verein einmal; ändert sich der Pfad, leitet der alte Name weiter und bleibt belegt, bis du ihn freigibst oder er 12 Monate keine Weiterleitung mehr geliefert hat. Ein früherer Pfad eines anderen eigenen Events geht nur mit `take_over: true` und dem Recht an beiden Events. Die Antwort zeigt `path`, `public_url`, `resolves_publicly` (ist die Adresse jetzt öffentlich auflösbar?), `former_names` und `variants_pending`. Fehler: `public_address_path_taken`, `public_address_path_former_reserved`, `public_address_name_reserved`, `public_address_name_invalid`, `public_address_former_name_recent`, `public_address_disabled` und weitere (siehe `fehlerbilder.md`).

### Veröffentlichungen aus Comvenio Studio (nur DEV)

Comvenio Studio reicht eine abgenommene Fassung zur Veröffentlichung ein: ein Gerüst der Veranstaltungsseite (`event_page`) oder ein Spiel (`event_app`). Der Verein sieht, prüft und bestätigt sie hier (publication v1 und v2, nur DEV). Du brauchst `manage_events` als Vereinsrolle im Verein oder in der Abteilung der Veranstaltung; die Veranstaltung muss zum gewählten Verein gehören. Lesen braucht den Scope `event.read`, alles andere `event.write`.

```bash
# Aufträge der Veranstaltung, neueste zuerst
comvenio action call cai.event.52.studio_publication_list --input '{"operation":"list","event_id":"<event-id>"}'
# Ein Auftrag: Zustand, Prüfstand, Größe, Verlauf und Ausgabestand mit Beleg
comvenio action call cai.event.53.studio_publication_show --input '{"operation":"show","event_id":"<event-id>","publication_id":"<auftrag-id>"}' --json
# Vorschau (24 Stunden, nur solange der Auftrag offen ist)
comvenio action call cai.event.54.studio_publication_preview --input '{"operation":"preview","event_id":"<event-id>","publication_id":"<auftrag-id>"}'
# Bestätigen, Ablehnen, Zurücknehmen: erst die Vorschau, dann action confirm
comvenio action call cai.event.55.studio_publication_confirm --input '{"operation":"confirm","event_id":"<event-id>","publication_id":"<auftrag-id>"}'
comvenio action call cai.event.56.studio_publication_reject --input '{"operation":"reject","event_id":"<event-id>","publication_id":"<auftrag-id>","reason_text":"Passt nicht zum Fest."}'
comvenio action call cai.event.57.studio_publication_withdraw --input '{"operation":"withdraw","event_id":"<event-id>","publication_id":"<auftrag-id>"}'
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> --idempotency-key <key>
```

- **`show`** nennt Zustand (`submitted`, `confirmed`, `active`, `rejected`, `withdrawn`, `expired`, `blocked`, `superseded`, `taken_down`, `revoked_after_activation`, bei Spielen auch `suspended`), Grund (`reason`) und Zuständigkeit, Prüfsumme, Termin, Frist (`confirm_by`), `confirmed_at` und `confirmed_by` (bis Comvenio die Person nennt, `null`) und den Verlauf. Bei einem Spiel zusätzlich den Prüfstand (`review`: `pending`, `approved`, `rejected`, `revoked`, Zahl der nötigen und abgegebenen Freigaben, Datum, Prüfliste ohne Namen) und die Größe (`app_bytes`). Bei einem allgemeinen Gerüst die Phasenzeilen (`phase_rows`) mit ihrem Stand. Unter `output` steht der **Ausgabestand** des Ziels, bei jedem Aufruf frisch ermittelt: `live`, `not_delivered`, `file_changed`, `overwritten`, `none` oder `unknown`, mit Beleg (`evidence`). Bei einem Spiel nennt `evidence.placement`, ob eine öffentliche Seite der Veranstaltung einen Slot `rahmen` mit diesem Spiel hat; `live` mit `placement: true` heißt: Comvenio liefert genau diese Fassung aus, und sie ist auf der Festseite platziert.
- **`confirm`** zeigt vor der Bestätigung: für wen du bestätigst und auf welchem Recht das beruht, welche Fassung (Prüfsumme gekürzt, Ziel, bei der allgemeinen Zeile die Phasenzeilen, die sichtbar werden können), wann (sofort oder Termin und spätester Zeitpunkt), was öffentlich wird und was ein Widerruf der Datenfreigabe bewirkt; bei einem Spiel auch Datum der Freigabe durch Comvenio, Größe, den Ursprung, auf dem es ohne Zugriff auf Konten und Daten läuft, und dass Comvenio es jederzeit abschalten kann. Die Bestätigung sendet genau die Prüfsumme, den Termin und die Phasenstände dieser Vorschau. Gibst du `sha256` an, muss sie zur Fassung passen. Ein Spiel lässt sich erst nach der Freigabe durch Comvenio bestätigen (`studio_publication_review_pending`); wer es geprüft hat, bestätigt es nicht (`studio_publication_reviewer_conflict`).
- **`reject`** beendet einen eingereichten Auftrag mit Begründung (1 bis 500 Zeichen); Studio sieht die Begründung ohne deinen Namen.
- **`withdraw`** zieht einen offenen Auftrag zurück oder nimmt einen veröffentlichten zurück (**Rücknahme**: die Seite oder das Spiel ist sofort aus der Auslieferung). Die Vorschau sagt, was davon passiert; hat sich der Zustand bis zur Bestätigung geändert, wird nichts gesendet (`studio_publication_state_changed`).
- Prüfentscheidungen über Spiele trifft Comvenio in der Prüfoberfläche; dafür gibt es keine Aktion.

Fehler: `studio_publication_not_confirmable`, `studio_publication_confirmation_mismatch`, `studio_publication_confirmation_blocked`, `studio_publication_activation_time_passed`, `studio_publication_review_pending`, `studio_publication_target_changed` und weitere (siehe `fehlerbilder.md`).

### Bereiche eines Fests zusammenführen (nur DEV)

Hat ein Fest Bereiche doppelt – einmal am Fest und je Festtag noch einmal als gleichnamigen Tagesbereich –, führt `cai.event.44.area_merge` die Tagesbereiche in die Bereiche des Fests zusammen (Vertrag festival-areas v1 § 7, nur DEV). Nichts wird gelöscht: Programm, Fenster, Leitung, Team, Notizen, Aufgaben, Schichten, Karten, Dateien und Feed hängen danach am Bereich des Fests mit ihrem Tag; die Tagesbereiche sind nur noch als zusammengeführt markiert. Die Kennung ist immer die des Fests (Festwurzel), nicht die eines Festtags; das Fest muss zum gewählten Verein gehören, und du brauchst `manage_events` als Vereinsrolle an der Festwurzel. Lesen (`status`, `compare`) braucht den Scope `event.read`, `dry_run`, `run` und `rollback` brauchen `event.write`.

1. Stand lesen: `comvenio action call cai.event.44.area_merge --input '{"operation":"status","event_id":"<fest-id>"}'` zeigt `areas_merged_at` (gesetzt = schon zusammengeführt), `wird_umgestellt` (gerade läuft ein Lauf; der Planer zeigt dann „wird umgestellt“) und die letzten Läufe (`laeufe`: `merge_run_id`, `status`, `plan_hash`, `created_at`, Zahl der Sperren `gesperrt`).
2. Trockenlauf (schreibt nur einen Bericht, ändert keine Daten, ohne Bestätigung): `--input '{"operation":"dry_run","event_id":"<fest-id>"}'`. Die Textausgabe zeigt die Zusammenfassung: `merge_run_id`, `plan_hash`, ob der Lauf freigebbar ist, Paare je Art (`paar`, `standard`, `hochgestuft`), Hochstufungen (Tagesbereiche ohne Partner am Fest), Sperren je Grund mit Anzahl, Zeilen je Tabelle und Aktion (`umhaengen`, `tag_setzen`, `gleich`, `gesperrt`, `neu`) und die beteiligten Dienste mit Status. Die volle Liste aller Zeilen, die Sperren mit ihren Angaben, die Tagesmatrix, die Gerüst-Slots und die Bilanz gibt es mit `--json` (`rows`, `blocked`, `matrix`, `slots`, `balance`, `services`, `gastausgabe_bereiche`). Jede Sperre hält das ganze Fest an; nur wenn `freigebbar` `true` ist, kann der Lauf laufen. Weichen die Stammdaten eines Paars ab (`stammdaten_abweichend`), entscheidest du je Fall mit `"entscheidungen":{"<tagesbereich-id>:<festtag-id>":"festbereich_gewinnt"}` in einem neuen Trockenlauf.
3. Lauf (kritisch): `--input '{"operation":"run","event_id":"<fest-id>","merge_run_id":"<merge_run_id>","plan_hash":"<plan_hash>"}'`, danach `comvenio action confirm …`. Die Vorschau liest die Läufe des Fests und hält an, wenn der Lauf unbekannt ist, der `plan_hash` nicht passt, der Trockenlauf Sperren hat oder das Fest gerade umgestellt wird; die Bestätigung gilt nur für genau diesen Trockenlauf. Weichen die Daten seit dem Trockenlauf ab, bricht der Lauf ab und spielt alles zurück (`area_merge_stand_abweichend`). Bricht ein Dienst ab, kommt `area_merge_lauf_abgebrochen` mit Schritt, Dienst, Ursache und dem, was zurückgespielt wurde. Ein schon gelaufener Lauf antwortet mit seinem gespeicherten Bericht (`wiederholt: true`).
4. Vergleichen: `--input '{"operation":"compare","event_id":"<fest-id>","merge_run_id":"<merge_run_id>"}'` vergleicht nach dem Lauf (oder nach dem Zurückspielen) Kennungen und Schlüsselfelder (`rows`, `equal`), Rechte (`rights_equal`), die Gastausgabe (`guest_equal`, `guest_abweichend`) und je Dienst (`services`).
5. Zurückspielen (kritisch): `--input '{"operation":"rollback","event_id":"<fest-id>","merge_run_id":"<merge_run_id>"}'`, danach `comvenio action confirm …`. Nur die protokollierten Schlüsselfelder (Bereich, Tag, Modus) kehren zurück; seitdem berichtigte Inhalte bleiben berichtigt, gelöschte Zeilen bleiben gelöscht. Die Antwort zählt je Ergebnis (`event_service`: `zurueck`, `abweichend`, `fehlt`), nennt die abweichenden Zeilen (`abweichend`) und den Stand je Dienst.

Die Antworten enthalten nur Kennungen, Codes und Zahlen. Ein Wort, das diese CLI nicht kennt, erscheint als `unbekannt`. Die Dienste heißen kurz (`content`, `message`, `task`, `supply`, `event`).

### Durchsage an Helfer und Nachschub (nur DEV)

`cai.event.46.announce` schickt eine Durchsage der Festleitung an eingeteilte Helfer (Vertrag festival-announcement v1.1, nur DEV). Der Aufruf fordert **nur die Vorschau** an: Comvenio ermittelt die Empfänger, nennt ihre Zahl, den Kreis und den Push, wie er auf dem Handy erscheint, und sendet nichts. Erst die Bestätigung sendet. Nötig sind `manage_events` für das Fest und der Scope `event.write`; das Fest muss zum gewählten Verein gehören.

```bash
comvenio action call cai.event.46.announce --input '{"operation":"announce","event_id":"<fest-id>","text":"Bitte alle um 18 Uhr zum Festzelt.","ziel":"im_dienst"}'
comvenio action confirm --preview-id <preview_id> --confirmation-token=<token> --idempotency-key <derselbe Schlüssel>
```

- `ziel`: `im_dienst` (Schicht jetzt und in der nächsten Stunde), `alle` (alle eingeteilten Helfer) oder `bereiche` mit `area_ids`.
- Der Text (1 bis 180 Zeichen) steht im Push und damit auf dem Sperrbildschirm: keine Namen, keine Gesundheitsangaben. Telefonnummern und E-Mail-Adressen lehnt Comvenio ab.
- Die Vorschau gilt 5 Minuten. Hat sich der Kreis bis zur Bestätigung geändert, wird nichts gesendet; der Grund nennt die neue Zahl (`adressiert`). Dann neu anfordern und erst nach Prüfung der Zahl bestätigen; das CLI sendet nie selbst nach.
- Eine Bestätigung mit demselben Idempotenzschlüssel sendet nicht doppelt.
- `operation: list` zeigt der Festleitung die Durchsagen mit Versandstand und Lesestand nur als Zahl (`gelesen` von `adressiert`), nie Namen. `operation: mine` zeigt die eigenen Durchsagen.

`cai.event.47.supply_requests` ist der Nachschub zwischen Schank und Festbüro. Rechte prüft Comvenio bei jedem Aufruf (Schicht im Bereich zum Melden, Schicht im Festbüro oder Festleitung zum Übernehmen):

```bash
comvenio action call cai.event.47.supply_requests --input '{"operation":"report","area_id":"<schank-id>","artikel_art":"betrieb","betrieb":"eis","menge":2,"einheit":"sack","dringlichkeit":"fehlt_jetzt"}'
comvenio action call cai.event.47.supply_requests --input '{"operation":"list","event_id":"<fest-id>","status":"offen"}'
comvenio action call cai.event.47.supply_requests --input '{"operation":"uebernehmen","event_id":"<fest-id>","request_id":"<meldung>","version":0}'
```

- `report`: `artikel_art` `karte` (mit `menu_item_id` und `day_event_id` des laufenden Festtags), `betrieb` (`eis`, `glaeser`, `becher`) oder `sonstiges` (`artikel_text`); `menge` 1 bis 99, `einheit` `stueck`, `flasche`, `kiste`, `fass`, `sack`, `pack`; `dringlichkeit` `bald` oder `fehlt_jetzt`; `hinweis` bis 80 Zeichen (nie im Push). Wer denselben Artikel binnen 10 Minuten noch einmal meldet, bekommt `festival_supply_schon_gemeldet`; mit `trotzdem: true` geht es trotzdem.
- `mine` (mit `area_id`): die eigenen Meldungen mit Stand und Vornamen der Person, die es bringt.
- `uebernehmen`, `gebracht`, `zurueckgeben` senden die `version` aus `list`. Ist sie veraltet oder hat jemand anderes übernommen, wird nichts geändert; `list` neu laden.
- Fehler stehen in [fehlerbilder.md](fehlerbilder.md) unter `festival_announcement_…` und `festival_supply_…`.

### Festtag oder Event löschen: Vorschau (nur DEV, Stufe 1)

`cai.event.45.event_delete` bereitet das Löschen eines Festtags oder eines Events mit allen Festtagen vor (Vertrag event-loeschen v1, nur DEV). In dieser Stufe gibt es nur die Vorschau (`preview`): Comvenio macht einen Trockenlauf, speichert dessen Bericht und **löscht nichts**. Die Vorschau braucht keine Bestätigung, aber den Scope `event.write` und `manage_events` (beim Festtag am Festtag, für Bereiche des ganzen Fests zusätzlich am Fest; beim Event am Event). Das Event muss zum gewählten Verein gehören. Gelöscht wird erst mit der nächsten Stufe (`run` mit Bestätigung); dann gibt es auch Status, die Liste gelöschter Events und das Wiederherstellen.

```bash
comvenio action call cai.event.45.event_delete --input '{"operation":"preview","event_id":"<festtag-id oder event-id>"}'
```

- Die Kennung eines Festtags (mit `parent_event_id`) löscht nur diesen Tag (`art: festtag`); die Kennung eines Events ohne Elternteil löscht es mit allen Festtagen (`art: event`).
- Die Textausgabe zeigt die Zusammenfassung: Art, Zahl der Events, Sperrgründe je Bereich, nötige Bestätigungen, betroffene Personen (nur Zahlen), die Summen je Bereich (löschen, nur verbergen, bleibt, sperrt, schon gelöscht, Teilwert, markiert) und `gueltig_bis`, dazu `deletion_run_id` und `plan_hash`. Bereiche, die diese Stufe noch nicht prüft, stehen als „nicht geprüft (Stufe 3)“ da und sperren zugleich (`dienst_nicht_pruefbar`); hat ein Bereich nicht geantwortet, steht „nicht prüfbar (…)“ da.
- Mit `--json` kommt der volle Bericht unverändert in `bericht` (`vertrag`, `stufe`, `deletion_run_id`, `art`, `event_id`, `event_ids`, `plan_hash`, `gueltig_bis`, `bestaetigungen_noetig`, `gesperrt`, `dienste` mit `arten` je Bereich, `personen_betroffen`, `im_betrieb`, `benachrichtigung_vorgabe`, `recht_wurzel_noetig`) und die Zusammenfassung in `zusammenfassung`. Kennungen von Personen enthält der Bericht nie.
- Der Bericht gilt bis `gueltig_bis` (15 Minuten); eine neue Vorschau für dasselbe Ziel macht frühere ungültig.
- Sperrgründe und Fehler stehen in [fehlerbilder.md](fehlerbilder.md) unter `event_delete_…` und den Sperrgründen von `cai.event.45.event_delete`.

### Festanfragen bearbeiten (nur DEV)

Sponsor- und Kontaktanfragen, die Gäste über „Sponsor werden“ und „Kontakt“ auf der Festseite senden, bearbeitest du mit `cai.event.39.festival_requests` – dieselbe Liste wie die Seite „Festanfragen“ im Vereinsbereich, auch wenn das Fest schon gelöscht ist. Lesen und bearbeiten darf, wer Veranstaltungen verwalten darf (`manage_events`) – vereinsweit oder in der Festabteilung, also der Abteilung, in der das Fest beim Eingang der Anfrage lag; das gilt für Sponsor- und Kontaktanfragen. Für die Übernahme als Sponsor brauchst du zusätzlich `manage_sponsors` in der Zielabteilung. Wer nur Sponsoren verwalten darf (`manage_sponsors`), sieht keine Festanfrage. Eine Anfrage, die du nicht lesen darfst, die zu einem anderen Verein gehört oder deren Frist abgelaufen ist, gibt es für dich nicht (`festival_request_not_found`).

1. Anfragen ansehen: `comvenio action call cai.event.39.festival_requests --input '{"operation":"list"}'` zeigt die offenen Anfragen mit Fest, Zweck (`sponsor`, `kontakt`), Status, Eingang (`abgesendet_at`), letzter Antwort und Löschfrist (`loeschen_faellig_at`), aber ohne Inhalt. Filter: `event_id`, `zweck`, `status` (`offen`, Standard; `beantwortet`; `alle`). Firma, Name, E-Mail, Telefon und Nachricht zeigt die Liste erst mit `"inhalt":true` – nur dann, wenn du die Anfrage beantworten willst, und gib die Angaben nicht weiter.
2. Als beantwortet markieren: `--input '{"operation":"status","anfrage_id":"<anfrage-id>","status":"beantwortet","antwort_am":"2026-12-11"}'` (Tag der Antwort, vom Eingangstag bis heute); wieder öffnen mit `"status":"offen"` ohne `antwort_am`. Die Antwort nennt Status und neue Löschfrist; ist die Anfrage danach fällig, steht dort nur `"faellig":true` und sie ist weg. Ein Aufruf mit demselben Idempotenzschlüssel ändert nichts ein zweites Mal: Die Action liest vorher die Anfrage mit deinen heutigen Rechten nach und gibt das gespeicherte Ergebnis nur zurück, wenn du sie noch lesen darfst; sonst kommt `festival_request_not_found`, ohne Kennung und Status. Eine inzwischen wieder geöffnete Anfrage bleibt dabei offen.
3. Sponsoranfrage in die Sponsorenverwaltung übernehmen (kritisch): `--input '{"operation":"take_over","anfrage_id":"<anfrage-id>","club_department_id":"<abteilungs-id>"}'`, danach `comvenio action confirm …`. Comvenio legt Firma, Ansprechperson, E-Mail und Telefon als Sponsor in der Abteilung an, in der du Sponsoren verwalten darfst; die Anfrage verliert danach ihren Inhalt und wird nach 7 Tagen gelöscht. Die Übernahme ist keine Werbeeinwilligung. Eine zweite Übernahme derselben Anfrage legt keinen zweiten Sponsor an; eine andere Abteilung lehnt Comvenio dann ab (`festival_request_target_invalid`).
4. Löschen (kritisch): `--input '{"operation":"delete","anfrage_id":"<anfrage-id>"}'` macht die Anfrage sofort unsichtbar und löscht sie spätestens nach 30 Tagen endgültig; mit `"endgueltig":true` sofort endgültig (etwa auf Wunsch der anfragenden Person). Danach `comvenio action confirm …`.

Die Fristen setzt Comvenio selbst: Sponsoranfragen sechs Monate nach dem Festende, Kontaktanfragen drei Monate nach der letzten Antwort, spätestens sechs Monate nach Eingang. Angaben berichtigen (Name, E-Mail, Telefon, Firma) geht nur auf der Seite „Festanfragen“, nicht über die Action.

### Dateien, Ressourcen und Tags verknüpfen

1. Eine Datei zunächst über die Datei-Actions hochladen (siehe eigener Artikel „Dateien"), danach fachlich verknüpfen: `comvenio action call cai.event.16.attachment_list_show_add_update_delete --input '{"operation":"add","event_id":"<event-id>","attachment":{"file_id":"<file-id>","attachment_type":"flyer","title":"Festflyer"}}'`. Anhangstypen: `content`, `counter`, `protocol`, `tournament`, `title_picture` (Titelbild), `flyer`, `news`, `menu`, `shoppinglist`, `canva_embed`; optional sind `title` (höchstens 255 Zeichen) und `description`. Gäste sehen Titelbild und Flyer nur, wenn die Datei selbst öffentlich ist; das legst du beim Hochladen fest. `operation=update` ändert nur `title` und `description`; für eine andere Datei oder einen anderen Typ löse die Verknüpfung mit `operation=delete` (`attachment_id` ist hier die `id` der Verknüpfung aus `operation=list`) und lege sie neu an.
2. Ressource verknüpfen: `operation=add` ergänzt (`resource*:object` mit `target_type` (`object`, `room`, `building`), `target_id`, optional `event_area_id`; nur eigene Orte des Vereins), `operation=set` (kritisch) ersetzt die gesamte Menge (`resources*:array`), auch die automatisch gebuchten; entfernen (kritisch) mit `operation=remove` und `target_type`/`target_id`. Auslastung prüfen: `operation=usage` mit `target_type`, `target_id`, `range`, optional `status`.
3. Tag-Kategorie und Tag anlegen, dann zuweisen: `comvenio action call cai.event.17.tag_category_and_assignment_workflows --input '{"operation":"category_add","category":{"name":"Sportart"}}'`, `--input '{"operation":"tag_add","tag":{"name":"Darts","category_id":"<category-id>"}}'`, `--input '{"operation":"assign","event_id":"<event-id>","tag_id":"<tag-id>"}'`; zugewiesene Tags ansehen mit `operation=assigned`. `category_update` und `tag_update` erwarten die vollständigen Teiländerungen in `changes`.

### Mitglieder und Vereine einladen, Anmeldungen erfassen

1. Mitglied einladen: `comvenio action call cai.event.19.invitation_and_club_invitation_workflows --input '{"operation":"member_add","invitation":{"event_id":"<event-id>","member_id":"<member-id>"}}'`; Status setzen: `--input '{"operation":"member_status","invitation_id":"<invitation-id>","status":"accepted"}'`.
2. Gruppenweise einladen: `--input '{"operation":"member_add_groups","event_id":"<event-id>","group_ids":["<group-id>"]}'` (für Abteilungen `member_add_departments`/`department_ids`, für Organisationsgruppen `member_add_org_groups`/`organization_group_ids`).
3. Comvenio-Club einladen: `--input '{"operation":"club_add","event_id":"<event-id>","invited_club_id":"<club-id>","invitation_type":"public","message":"Wir freuen uns auf euch."}'`; externen Club per E-Mail einladen (kritisch): `--input '{"operation":"club_external","event_id":"<event-id>","external_email":"kontakt@example.org","external_club_name":"Dartfreunde Beispiel","invitation_type":"public"}'`, danach `comvenio action confirm …`.
4. Manuelle Anmeldung erfassen: `--input '{"operation":"add","event_id":"<event-id>","registration":{"attendee_count":3,"contact_name":"Familie Beispiel","notes":"Kommt gegen 18 Uhr"}}'` über `cai.event.20.registration_list_add_stats_show_update_adjust_delete_aggregate`; Statistik mit `operation=stats`; Admin-Korrektur (kritisch) mit `operation=adjust`, `registration_id`, `participant_count`, `reason`.

### Sponsoren, Design, Texte, DJ und externen Spielplan pflegen

1. Sponsor-Stammdaten legst du über die Sponsoring-Actions an (siehe eigener Artikel); die Verknüpfung mit dem Event läuft über `comvenio action call cai.event.18.sponsor_and_sponsor_program_workflows --input '{"operation":"link_add","event_id":"<event-id>","link":{"advertiser_id":"<advertiser-id>","tier":"gold"}}'`. Eine bezahlte Platzierung trägt `"is_sponsored":true`; die Festseite kennzeichnet sie als Werbung. Stufe, Bereich, Reihenfolge oder Kennzeichnung ändern: `--input '{"operation":"link_update","event_id":"<event-id>","link_id":"<sponsor-link-id>","changes":{"tier":"partner","area_id":null,"is_sponsored":true}}'` (`tier` aus `gold`, `silver`, `bronze`, `partner`, `supporter`; `area_id` `null` macht die Verknüpfung eventweit). Die Verknüpfung muss zum genannten Event gehören (`sponsor_link_not_in_event`).
   „Supported by“ (homepage-datenanker v1.5.2, nur DEV): Ein Partner erscheint auf der Festseite als „Supported by“, wenn seine Stufe `supporter` ist und er nicht `is_sponsored` trägt; eine Bestätigung gibt es nicht mehr. Bekommt der Partner etwas für seine Unterstützung, etwa Werbung für Geld, Ware oder eine Leistung, setze `"is_sponsored":true`; dann zeigt die Seite den Werbehinweis. Das verantwortet der Verein. Den Text „Supported by“ setzt du mit dem Schlüssel `sponsoren.unterstuetzt` (Schritt 4).
2. Sponsor mit Programmpunkt verknüpfen: `--input '{"operation":"program_add","link_id":"<sponsor-link-id>","item_id":"<program-item-id>"}'`.
3. Event-Theme setzen: `comvenio action call cai.event.22.design_theme_and_asset_workflows --input '{"operation":"theme_set","event_id":"<event-id>","theme":{"name":"Festdesign","css_vars":{"primary":"#123456","accent":"#f59e0b","font_heading":"Inter"},"mood_tags":["festlich"]}}'`. Assets auflisten mit `operation=asset_list`, entfernen (kritisch) mit `operation=asset_delete`; hochladen mit `operation=asset_upload` (siehe unten). `theme_set` ersetzt das ganze Theme: `name` ist Pflicht, `css_vars` trägt die Farben und Schriften wie im Design-Studio (`primary`, `accent`, `secondary`, `bg`, `text`, `font_heading`, `font_body`, `spacing_mode`, `card_radius`, `shadow_intensity`, `header_style`), dazu `base_brief`, `mood_tags` und bis zu vier `reference_image_ids`; was fehlt, wird geleert.
   Titelbild oder Flyer hochladen: `comvenio action call cai.event.22.design_theme_and_asset_workflows --file ./titelbild.jpg --input '{"operation":"asset_upload","event_id":"<event-id>","asset_type":"TITLE_PICTURE"}'`. Erlaubt sind JPEG, PNG, WebP und GIF bis 10 MB, mit `"asset_type":"FLYER"` auch PDF. Der Befehl wirkt sofort, ohne eigene Bestätigung: Die Datei wird öffentlich und ersetzt im Design-Studio die bisherige dieser Art. Hingen vorher schon Titelbilder am Event, bleiben sie verknüpft und die Eventseite kann eines davon zeigen; die Antwort nennt ihre Zahl (`other_files`). Ansehen mit `cai.event.16.attachment_list_show_add_update_delete` (`operation=list`, `attachment_type=title_picture`), entfernen (kritisch) mit `operation=delete`. Endet der Befehl mit `OUTCOME_UNKNOWN`, war die Datei schon übergeben: nicht wiederholen, sondern erst mit `asset_list` nachsehen.
4. Public-Hub-Texte schlüsselweise mergen: `comvenio action call cai.event.23.copy_set_reset --input '{"operation":"set","event_id":"<event-id>","values":{"hero.tagline.PRE_EVENT":"Wir freuen uns auf dich.","programm.headline.LIVE":"Unser Programm"}}'`; einzelnen Schlüssel zurücksetzen (kritisch): `--input '{"operation":"reset","event_id":"<event-id>","key":"programm.headline.LIVE"}'`. Schlüssel haben die Form `{abschnitt}.{feld}[.{PHASE}]`; nur Schlüssel des Verzeichnisses (siehe „Texte der Veranstaltungsseite“). `hero.tagline.PRE_EVENT` wird gespeichert, die Standardseite zeigt ihn nicht, ein Copy-Slot schon.
   Texte der Festseite (homepage-datenanker v1.5.2 § 2, nur DEV): `speisekarte.meide_hinweis` (Hinweis unter „Ich meide“), `speisekarte.meide_hinweis_kurz` (Hinweis zur verkürzten Liste), `speisekarte.meide_ohne_zuordnung` (Satz, wenn keine Gruppe zugeordnet ist) und `sponsoren.unterstuetzt` (Text „Supported by“). Setze sie an der Festwurzel (bei einem Festtag mit nicht öffentlichem oder vereinsfremdem Elternfest am Festtag selbst), ohne Phase. `""` blendet den Text aus, `reset` stellt die Vorgabe wieder her. Die Seite setzt sie als Text, nie als HTML. Damit eine Vorlage den Text „Supported by“ zeigt, nutzt sie `data-field="unterstuetzt"`.
5. DJ-Einstellungen und -Wünsche: `comvenio action call cai.event.24.dj_settings_and_request_workflows --input '{"operation":"settings","event_id":"<event-id>"}'`, Wünsche mit `operation=requests`, Einstellungen ändern mit `operation=settings_set`, Wunsch-Status mit `operation=request_status` und `status` (`played`, `rejected`, `pending`), zurücksetzen (kritisch) mit `operation=reset`.
6. Externe Team-Synchronisation anlegen und ausführen: `comvenio action call cai.event.25.external_sync_workflows --input '{"operation":"add","sync":{"provider_id":"nuliga_tennis","external_club_id":"<provider-club-id>"}}'`, danach ausführen (kritisch) mit `operation=run`, danach `comvenio action confirm …`.

### Texte der Veranstaltungsseite

Die Texte der öffentlichen Veranstaltungsseite (Überschriften, Hinweise, Beschriftungen) setzt du schlüsselweise mit `cai.event.23.copy_set_reset`. Gesetzt werden nur Schlüssel, die eine Seite zeigen kann: entweder eine feste Stelle der Standardseite oder ein Copy-Slot in einem eigenen Gerüst (event-copy v1, nur DEV). Alle anzeigbaren Schlüssel stehen in der Tabelle am Ende dieses Abschnitts.

- **Welches Event trägt die Texte:** die Festwurzel. Ein Event ohne Elternfest trägt seine eigenen Texte; ein Festtag, dessen Elternfest nicht öffentlich ist oder zu einem anderen Verein gehört, trägt sie selbst. Setzt du Texte an einem Festtag, der sie nicht selbst trägt, lehnt Comvenio ab (`copy_event_not_carrier`) und nennt die Festwurzel; dort setzen. Die Seite liest die Texte immer am tragenden Event, auch auf den Tagesadressen und Unterseiten.
- **Rangfolge:** Text am Fest vor Text des Vereins (Vereinsstufe) vor Vorgabe von Comvenio. Setzt eine Stufe einen Schlüssel ohne Phase, gilt er in allen Phasen und verdrängt die Phasentexte der niedrigeren Stufen; innerhalb derselben Stufe geht `<Schlüssel>.<PHASE>` vor `<Schlüssel>`.
- **Platzhalter:** `{phase}`, `{event.title}`, `{event.location}`, `{event.start.weekday}`, `{event.start.date}`, `{event.start.time}`, `{event.duration}`, `{countdown.days}`, `{countdown.hours}` und `{countdown.minutes}` ersetzt die Seite, jedes Vorkommen; feste Stellen kennen dazu eigene Platzhalter (etwa `{n}`, `{title}`). Jeder andere Text in geschweiften Klammern erscheint wörtlich. Die vier Texte der Festseite (`speisekarte.meide_hinweis`, `speisekarte.meide_hinweis_kurz`, `speisekarte.meide_ohne_zuordnung`, `sponsoren.unterstuetzt`) ersetzen nichts.
- **Formen:** Bei Phasen `frei` speicherst du `<Schlüssel>` (alle Phasen) oder `<Schlüssel>.PRE_EVENT`, `.LIVE`, `.POST_EVENT`; bei `fest` steckt die Phase schon im Schlüssel (`banner.LIVE`, `hero.cta.PRE_EVENT`), bei `ohne` gibt es nur `<Schlüssel>`. Die Länge ist begrenzt (Spalte „Länge“, nie gekürzt). `""` blendet nur dort aus, wo die Tabelle `ja` zeigt, und nur ohne Phase.

1. **Anzeigbare Schlüssel nachsehen** (ohne Anfrage an Comvenio): `comvenio action call cai.event.23.copy_set_reset --input '{"operation":"keys"}'`, eingegrenzt mit `"ort":"standardseite"` (Anfang des Standard-Orts, etwa `abschnitt.anmeldung`) oder `"herkunft":"systemvorgabe"` (`standard`, `unerreichbar`, `systemvorgabe`, `planer`).
2. **Setzen:** `--input '{"operation":"set","event_id":"<festwurzel-id>","values":{"hero.subtitle":"Drei Tage Musik und Tradition","programm.headline.LIVE":"Jetzt auf der Bühne"}}'`. Die CLI prüft jeden Schlüssel und Wert vor dem Senden; scheitert einer, sendet sie nichts. Ein Beispiel für einen Text ohne feste Stelle: `"hero.tagline.PRE_EVENT":"Wir freuen uns auf dich."` wird gespeichert, aber die Standardseite zeigt ihn nicht, ein Copy-Slot schon.
3. **Warnung nach dem Setzen:** Die Antwort enthält `sichtbarkeit` je Schlüssel und dazu `hinweise`: „Gespeichert, aber auf dieser Seite derzeit nicht sichtbar: <Schlüssel> (<Grund>).“ mit den Gründen „die Festseite hat keinen Copy-Slot dafür“, „nur ein Copy-Slot im Gerüst kann ihn zeigen“ oder „erscheint erst in Phase <P>“; für sichtbare Texte „Passende Stelle für <Schlüssel>: <Ort>“. Ein `""` meldet „Ausgeblendet“. Das ist kein Fehler: gespeichert ist gespeichert (Exit 0). Geprüft werden Seite, Copy-Slots und Phase, nicht ob der Abschnitt selbst gerade sichtbar ist.
4. **Lesen:** `--input '{"operation":"list","event_id":"<event-id>"}'` zeigt die gesetzten Werte mit Typ, Wert, „anzeigbar“ oder „nicht anzeigbar“, „sichtbar: <Ort>“ oder „derzeit nicht sichtbar (<Grund>)“ und Hinweis, dazu das tragende Event (`traeger`), die Seite und die Phase. Alte Werte, die keine Seite mehr zeigen kann, bleiben gespeichert und stehen hier als „nicht anzeigbar“.
5. **Zurücksetzen** (kritisch, mit Bestätigung): `--input '{"operation":"reset","event_id":"<event-id>","keys":["programm.headline.LIVE","alter.schluessel"]}'` oder wie bisher mit `"key"`. `keys` nimmt 1 bis 100 gespeicherte Namen, auch nicht anzeigbare; die Antwort nennt `entfernt` und `fehlten`. Danach gilt wieder der Text der nächsten Stufe.
6. **Vereinsstufe** (Vorgabe für alle Veranstaltungen des Vereins; ein Text am Fest geht vor): `comvenio action call cai.club.41.event_copy_defaults --input '{"operation":"list"}'`, setzen mit `{"operation":"set","values":{"anmeldung.headline":"Kommt alle"}}`, zurücksetzen mit `{"operation":"reset","keys":["anmeldung.headline"]}`. Braucht das Recht, die Vereinseinstellungen zu verwalten; gleiche Prüfung vor dem Senden, keine Warnung zur Sichtbarkeit (die Stufe gilt für alle Feste).
7. **Copy-Slot im Gerüst:** Ein Slot `{"kind":"event.copy","config":{"key":"hero.tagline"}}` zeigt den Text dieses Schlüssels als reinen Text (siehe „Eventseite frei gestalten“). So erscheint jeder Schlüssel der Tabelle, auch einer ohne feste Stelle.

**Ablehnungen** (es wird nichts gespeichert, auch kein gültiger Nachbarschlüssel):
- `COPY_KEY_NOT_SHOWN` „Text wird nicht angezeigt: <Schlüssel>.“: keine Seite kann den Schlüssel zeigen (vertippt, erfunden, feste Beschriftung der Plattform, Doppelname wie `hero.cta`). Seitenaufbau-Schlüssel (`_section_…`) bietet die CLI nicht an: „Seitenaufbau nur im Planer“. In `--json` stehen die Schlüssel unter `keys`.
- `VALIDATION_FAILED` mit `copy_event_not_carrier`: Texte gehören an die Festwurzel (in `--json` unter `event_id`).
- `VALIDATION_FAILED` mit `copy_value_invalid: leer` (dieser Text lässt sich nicht ausblenden; `reset` stellt die Vorgabe wieder her), `zu_lang` (die Meldung nennt die Höchstzahl) oder `kein_text`; die Schlüssel stehen in `--json` unter `keys`.

**Anzeigbare Textschlüssel** (Verzeichnis event-copy/v1; „Standard-Ort“ leer heißt: nur über einen Copy-Slot; `""` = darf ausblenden):

<!-- gen:docs textschluessel -->

| Schlüssel | Phasen | Herkunft | Standard-Ort (Phasen) | Länge | `""` | Bedingung |
|---|---|---|---|---|---|---|
| `anmeldung.attending_confirmed` | frei | unerreichbar | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.attending_on_date` | frei | unerreichbar | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.attending_plus` | frei | unerreichbar | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.body` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE, POST_EVENT) | 600 | ja | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.bucket_label.admin_added` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.bucket_label.external` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.bucket_label.from_invited_comvenio_clubs` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.bucket_label.from_organizer_members` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.bucket_label.private_individual` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.button_cancel` | frei | unerreichbar | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.button_create_account` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.button_login` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.button_rejoin` | frei | unerreichbar | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.child_day_button` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.child_select_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.cta_primary` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.cta_secondary` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.deadline_passed_notice` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `anmeldung.error_cancel` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.error_cancel_nicht_moeglich` | frei | unerreichbar | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.error_name_email_required` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.error_order` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.error_order_guest_data` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.error_register_retry` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.error_token` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.field_companions` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.field_companions_helper` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.field_email` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.field_name` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.guest_fallback` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.guest_login_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.headline` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `anmeldung.hinweis_order_mit_anmeldung` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.login_required_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.menu_empty_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.menu_guest_data_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.menu_heading` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.menu_options_count` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.menu_sold_out` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.modus_invited.body` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `anmeldung.modus_invited.cta` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.modus_invited.headline` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.modus_member.body` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `anmeldung.modus_member.cta` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.modus_member.headline` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.modus_private.body` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `anmeldung.modus_private.cta` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.modus_private.headline` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.parent_reg_button` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.parent_reg_hint` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.phase_chip` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.rejected_hint` | frei | unerreichbar | – | 600 | ja | Copy-Slot im Gerüst |
| `anmeldung.speisen_hint.body` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `anmeldung.speisen_hint.cta` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `anmeldung.speisen_hint.title` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `anmeldung.stats_confirmed` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.stats_deadline` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.stats_deadline_only` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.stats_expected` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.stats_total` | frei | standard | abschnitt.anmeldung, festseite.vorschau (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.subheadline` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `anmeldung.success_cancel` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.success_order` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `anmeldung.success_register` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.success_token` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.token_greeting` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.token_greeting_club` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.token_invalid` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `anmeldung.token_verifying` | frei | standard | abschnitt.anmeldung (PRE_EVENT, LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `banner.LIVE` | fest | standard | standardseite.hinweisband (LIVE) | 80 | nein | nur Standardseite |
| `banner.POST_EVENT` | fest | standard | standardseite.hinweisband (POST_EVENT) | 80 | nein | nur Standardseite |
| `banner.PRE_EVENT` | fest | standard | standardseite.hinweisband (PRE_EVENT) | 80 | nein | nur Standardseite |
| `banner.dismiss_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `banner.read_more_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `bereiche.area_lead_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `bereiche.body` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.category_bar` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.category_food` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.category_info` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.category_service` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.category_stage` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.cta_details` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `bereiche.empty` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `bereiche.empty_eyebrow` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `bereiche.empty_outro` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `bereiche.empty_title` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `bereiche.headline` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `bereiche.opening_hours_title` | frei | standard | abschnitt.bereiche (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `bereiche.preview_bar` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `bereiche.preview_food` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `bereiche.preview_info` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `bereiche.preview_stage` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `bereiche.subheadline` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `context.all_event_label` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `context.day_label` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `context.phase_label` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `cta.body` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `cta.headline` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `dj-mode.body` | frei | standard | unterseite.dj (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | – |
| `dj-mode.headline` | frei | standard | abschnitt.dj-mode, unterseite.dj (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `dj-mode.teaser` | frei | standard | abschnitt.dj-mode (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `feed.cta_share` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `feed.cta_upload_after` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `feed.empty_state` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `feed.headline` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `feed.live_badge` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `feed.subheadline` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `footer.body` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `footer.headline` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `gaeste-feed.body` | frei | standard | abschnitt.gaeste-feed, unterseite.momente (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `gaeste-feed.headline` | frei | standard | abschnitt.gaeste-feed, unterseite.momente (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `galerie.body` | frei | standard | abschnitt.galerie (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `galerie.cta_upload` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `galerie.cta_view_all` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `galerie.empty` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `galerie.empty_heading` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `galerie.empty_state` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `galerie.headline` | frei | standard | abschnitt.galerie (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `galerie.live_badge` | frei | standard | abschnitt.galerie (LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `galerie.load_more` | frei | standard | abschnitt.galerie (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `galerie.pre_empty` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `galerie.previous_year_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `galerie.subheadline` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `hero.badge_label` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.cta.LIVE` | fest | standard | standardseite.kopf (LIVE) | 80 | nein | nur Standardseite |
| `hero.cta.POST_EVENT` | fest | standard | standardseite.kopf (POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.cta.PRE_EVENT` | fest | standard | standardseite.kopf (PRE_EVENT) | 80 | nein | nur Standardseite |
| `hero.cta_primary` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `hero.cta_secondary` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `hero.day_all_label` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.day_all_sublabel` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.day_label` | frei | unerreichbar | – | 80 | ja | Copy-Slot im Gerüst |
| `hero.day_of` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.eyebrow` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `hero.location` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | ja | nur Standardseite; nur ohne Ort am Event |
| `hero.nav_anmeldung` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite; nur ab mittlerer Breite |
| `hero.nav_infos` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite; nur ab mittlerer Breite |
| `hero.nav_programm` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite; nur ab mittlerer Breite |
| `hero.phase_label` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.stat_attending` | frei | unerreichbar | – | 80 | ja | Copy-Slot im Gerüst |
| `hero.stat_event_days` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.stat_festival_days` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.stat_program` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.stat_registrations` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.status_live` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.status_past` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.status_upcoming` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `hero.subtitle` | frei | standard | standardseite.kopf (PRE_EVENT, LIVE, POST_EVENT) | 200 | nein | nur Standardseite |
| `hero.tagline` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `kontakte.body` | frei | standard | abschnitt.kontakte (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `kontakte.emergency_badge` | frei | standard | abschnitt.kontakte (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `kontakte.emergency_helper` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `kontakte.emergency_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `kontakte.headline` | frei | standard | abschnitt.kontakte (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `kontakte.role_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `kontakte.subheadline` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `live-ticker.body` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `live-ticker.headline` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `live_now.elapsed_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `live_now.empty_state` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `live_now.eyebrow` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `live_now.headline` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `live_now.location_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `live_now.next_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `live_now.next_value` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `nav.title` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite; im geöffneten Menü |
| `news.author_prefix` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `news.body` | frei | standard | abschnitt.news (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `news.empty_state` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `news.headline` | frei | standard | abschnitt.news (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `news.pinned_badge` | frei | standard | abschnitt.news (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `news.read_more` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `news.subheadline` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `phase_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `phase_subtitle` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `programm.archive_note` | frei | standard | abschnitt.programm (POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.area_fallback` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.body` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.cta_full_program` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `programm.day_label` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.detail_cta` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.empty` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `programm.empty_eyebrow` | frei | unerreichbar | – | 600 | ja | Copy-Slot im Gerüst |
| `programm.empty_intro` | frei | unerreichbar | – | 600 | ja | Copy-Slot im Gerüst |
| `programm.empty_preview_1` | frei | unerreichbar | – | 600 | ja | Copy-Slot im Gerüst |
| `programm.empty_preview_2` | frei | unerreichbar | – | 600 | ja | Copy-Slot im Gerüst |
| `programm.empty_preview_3` | frei | unerreichbar | – | 600 | ja | Copy-Slot im Gerüst |
| `programm.empty_preview_detail` | frei | unerreichbar | – | 600 | ja | Copy-Slot im Gerüst |
| `programm.empty_state` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `programm.empty_title` | frei | unerreichbar | – | 600 | ja | Copy-Slot im Gerüst |
| `programm.eyebrow` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.filter_all` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.filter_empty` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.flyer_link` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.headline` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `programm.sponsor_label` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.status_badge` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `programm.status_live` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.status_next` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.status_past` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.subheadline` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `programm.tournament_label` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `programm.tournament_link` | frei | standard | abschnitt.programm (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `save_the_date.body` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `save_the_date.cta` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `save_the_date.headline` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `save_the_date.subscribe_cta` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `section.anmeldung.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.bereiche.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.dj-mode.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.fest-anreise.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.fest-faq.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.fest-grussworte.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.fest-rollen.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.festzug.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.gaeste-feed.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.galerie.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.gastvereine.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.gelaendeplan.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.kontakte.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.news.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.programm.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.speisekarten.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.sponsoren.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.turniere.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.uebersicht.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `section.wetter.nav` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `sidebar.back_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.back_label_with_parent` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.deadline_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.deadline_relative` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.deadline_value` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.section_index_header` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.section_label.anmeldung` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.section_label.bereiche` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.section_label.feed` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.section_label.galerie` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.section_label.kontakte` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.section_label.live_now` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.section_label.news` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.section_label.programm` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.section_label.save_the_date` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sidebar.section_label.sponsoren` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `speisekarte.meide_hinweis` | ohne | standard | speisekarte.ich_meide (PRE_EVENT, LIVE, POST_EVENT) | 600 | ja | Karte mit „Ich meide“ und mindestens einem zugeordneten Allergentyp |
| `speisekarte.meide_hinweis_kurz` | ohne | standard | speisekarte.ich_meide (PRE_EVENT, LIVE, POST_EVENT) | 600 | ja | verkürzte Auswahlliste |
| `speisekarte.meide_ohne_zuordnung` | ohne | standard | speisekarte.ich_meide (PRE_EVENT, LIVE, POST_EVENT) | 600 | ja | Karte ohne zugeordnete Allergene |
| `speisekarten.body` | frei | standard | abschnitt.speisekarten (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `speisekarten.headline` | frei | standard | abschnitt.speisekarten (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `sponsoren.body` | frei | standard | abschnitt.sponsoren (PRE_EVENT, LIVE, POST_EVENT) | 600 | ja | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `sponsoren.cta_become_sponsor` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sponsoren.headline` | frei | standard | abschnitt.sponsoren (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `sponsoren.subheadline` | frei | systemvorgabe | – | 600 | ja | Copy-Slot im Gerüst |
| `sponsoren.tier.bronze` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sponsoren.tier.gold` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sponsoren.tier.partner` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sponsoren.tier.silver` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sponsoren.tier.supporter` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `sponsoren.tier_bronze` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `sponsoren.tier_gold` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `sponsoren.tier_partner` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `sponsoren.tier_silver` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `sponsoren.tier_supporter` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `sponsoren.unterstuetzt` | ohne | standard | festseite.datenanker.unterstuetzt (PRE_EVENT, LIVE, POST_EVENT) | 80 | ja | Vorlage im Gerüst mit `data-field="unterstuetzt"`; Partner der Stufe `supporter` mit `is_sponsored = false` (homepage-datenanker v1.5.2 §1.2, §2.1) |
| `story.areas_body` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | nur Standardseite |
| `story.areas_eyebrow` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `story.areas_headline` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | nur Standardseite |
| `story.celebration_body` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | nur Standardseite |
| `story.celebration_eyebrow` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | nur Standardseite |
| `story.celebration_headline` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | nur Standardseite |
| `tag_switcher.label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `tag_switcher.previous_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `tag_switcher.upcoming_label` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `tag_switcher.you_are_here` | frei | systemvorgabe | – | 80 | ja | Copy-Slot im Gerüst |
| `teaser.eyebrow` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | nur Standardseite |
| `teaser.headline` | frei | standard | standardseite (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | nur Standardseite |
| `turnier.body` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.date_open` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.empty_body` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `turnier.empty_title` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `turnier.eyebrow` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.feed_fallback_body` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.feed_fallback_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.full_page_cta` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.headline` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `turnier.highlights_empty` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.match_ended_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.match_live` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.matches_empty` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_kickoff` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_live` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_matches` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_participants` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_standings` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_standings_active` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.metric_standings_open` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.panel_highlights_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.panel_live_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.panel_next_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.panel_standings_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.panel_ticker_title` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.sport_fallback` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.sport_football` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.sport_tennis` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.sport_watten` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.standings_empty` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.status_active` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_archived` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_cancelled` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_completed` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_draft` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_draw` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_registration` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.status_registration_closed` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `turnier.status_registration_open` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |
| `turnier.status_scheduled` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Turnier mit diesem Wert |
| `turnier.team_open` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `turnier.ticker_empty` | frei | standard | abschnitt.turniere (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.body` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.festival_day_label` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.festival_state_live` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.festival_state_past` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.festival_state_upcoming` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.headline` | frei | standard | abschnitt.uebersicht (PRE_EVENT, LIVE, POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `uebersicht.live_next_eyebrow` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.live_now` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.live_remaining` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.live_since` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.live_spotlight_eyebrow` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.post.body` | frei | standard | abschnitt.uebersicht (POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.post.headline` | frei | standard | abschnitt.uebersicht (POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.preview_highlight` | frei | standard | abschnitt.uebersicht (PRE_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.stats_guests` | frei | standard | abschnitt.uebersicht (POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.stats_photos` | frei | standard | abschnitt.uebersicht (POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.stats_program` | frei | standard | abschnitt.uebersicht (POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.up_next.pre` | frei | standard | abschnitt.uebersicht (PRE_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `uebersicht.up_next_live` | frei | standard | abschnitt.uebersicht (LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `wetter.LIVE.subtitle` | fest | standard | abschnitt.wetter (LIVE) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `wetter.LIVE.title` | fest | standard | abschnitt.wetter (LIVE) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `wetter.POST_EVENT.subtitle` | fest | standard | abschnitt.wetter (POST_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `wetter.POST_EVENT.title` | fest | standard | abschnitt.wetter (POST_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `wetter.PRE_EVENT.subtitle` | fest | standard | abschnitt.wetter (PRE_EVENT) | 600 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst) |
| `wetter.PRE_EVENT.title` | fest | standard | abschnitt.wetter (PRE_EVENT) | 80 | nein | Abschnitt sichtbar (Phase, `feature_profile`, ausgeblendet; Festseite: Slot im Gerüst); Festseite: ein Slot-Titel (`config.title`) ersetzt ihn |
| `wetter.body` | frei | planer | – | 600 | ja | Copy-Slot im Gerüst |
| `wetter.headline` | frei | planer | – | 80 | ja | Copy-Slot im Gerüst |

<!-- /gen:docs textschluessel -->

### Geländeplan

Geländepläne sind Event-Funktionalität, aber wegen ihres Umfangs eine eigene Action-Domäne. Lesende und einfach schreibende Vorgänge (`list`, `show`, `create`, `update`, `link`, `duplicate`) laufen direkt; kritische Vorgänge (`delete`, `unlink`, `export`, `illustrate`, `compose`) liefern erst eine Vorschau, dann `comvenio action confirm --preview-id … --confirmation-token=… --idempotency-key …`.

Planungsstand eines Plans (v1.5 § 7, nur DEV): `public_stand_date` in `changes` von `cai.plan.04.update` setzt ein Datum `JJJJ-MM-TT` bis heute, `null` löscht es; ein späteres Datum lehnt Comvenio ab (`plan_stand_in_future`). Der Tischplan zeigt dann „Planungsstand TT.MM.JJJJ, Änderungen vorbehalten.“ Der Planungsstand ist öffentlich. Setze ihn nicht, um eine einzelne Zusage oder Absage eines Vereins zu dokumentieren. Die Antwort nennt diesen Satz in `notice`; als gespeichert gilt das Datum erst nach dem Zurücklesen des Plans.

Tische mit fester Ablehnung (fest-planungswarnungen v1, nur DEV): `cai.plan.07.table_create_duplicate_update_delete` lehnt mit `CONFLICT` und einem festen Grund ab, und es wird nichts geändert: `table_occupied` (der Tisch ist schon belegt; zuerst freigeben oder ersetzen), `table_occupation_changed` (inzwischen anders belegt; neu laden), `table_two_parties` (nach der Änderung mehr als eine Partei am Tisch: Anmeldung, Verein, Person, Gast oder eigene Gruppe; ein freier Name oder Logo zählt nicht) und `table_number_taken` (die Nummer trägt schon ein anderer Tisch desselben Festtags im selben Plan). Die Nummer wird nur geprüft, wenn `create` eine `number` setzt oder `update` `number` oder `plan_id` ändert; `duplicate` setzt keine Nummer.

```bash
comvenio action call cai.plan.01.list --input '{"event_id":"<event-id>"}'
comvenio action call cai.plan.03.create --input '{"event_id":"<event-id>","plan":{"name":"Hauptgelände"}}'
comvenio action call cai.plan.04.update --input '{"plan_id":"<plan-id>","changes":{"name":"Hauptgelände Nord"}}'
comvenio action call cai.plan.04.update --input '{"plan_id":"<plan-id>","changes":{"public_stand_date":"2026-12-09"}}'   # Planungsstand, null löscht
comvenio action call cai.plan.05.delete --input '{"plan_id":"<plan-id>"}'   # kritisch

comvenio action call cai.plan.06.zone_list_create_update_delete_link_unlink \
  --input '{"operation":"create","plan_id":"<plan-id>","zone":{"name":"Festzelt","length_m":20,"width_m":10}}'

comvenio action call cai.plan.07.table_create_duplicate_update_delete \
  --input '{"operation":"create","table":{"event_id":"<event-id>","capacity":8,"length_m":2.2,"width_m":0.8}}'

comvenio action call cai.plan.08.marker_create_update_delete \
  --input '{"operation":"create","marker":{"event_id":"<event-id>","marker_type":"parking","label":"Parken"}}'

comvenio action call cai.plan.09.guest_list_add_update_delete \
  --input '{"operation":"add","event_id":"<event-id>","guest":{"name":"Gastverein"}}'

comvenio action call cai.plan.10.detail --input '{"zone_id":"<zone-id>","detail_plan":{"name":"Zeltplan Detail"}}'
```

**Interne Marker** (Vertrag `event-lageplan-marker-sichtbarkeit` v1, nur DEV; Regel vom 2026-12-11: interne Zonen und Marker erscheinen für Fremde und Gäste gar nicht, also weder Name noch Koordinaten): `"is_public":false` in `marker` (`create`) oder `changes` (`update`) macht einen Marker intern, etwa eine Kasse: `--input '{"operation":"update","marker_id":"<marker-id>","changes":{"is_public":false}}'`. Konten fremder Vereine (auch der zugeordnete Gastverein) und Gäste sehen ihn gar nicht; im eigenen Verein sehen ihn Planer und jetzige Mitglieder. Nur `true` oder `false`; weggelassen bleibt der Wert unverändert, neue Marker sind öffentlich. Vor dem Schreiben prüft das CLI, ob der Dienst das Feld kennt (`create`: Planaggregat mit `marker_visibility`, `update`: der Marker selbst); sonst `marker_visibility_unsupported` und es wird nichts geschrieben. Der Bildexport des Plans in der Web-App zeigt immer die öffentliche Form, interne Marker fehlen dort; `cai.plan.11.export` zeichnet dieselbe Form (siehe unten).


### Lageplan als Bild, auch als KI-Bild

Das CLI zeichnet den Lageplan auf deinem Rechner: dieselbe Ansicht wie „Als Bild teilen“ in der Web-App, ohne die Knöpfe der Karte. Dafür braucht es Chrome, Edge oder Chromium; es öffnet kein Fenster und benutzt nicht dein eigenes Browserprofil. Liegt der Browser an einem ungewöhnlichen Ort, nennt die Umgebungsvariable `COMVENIO_BROWSER` den Pfad. Gezeigt wird nur, was Gäste sehen: Interne Bereiche und Marker fehlen für jede Rolle, und einen Plan, den Gäste noch nicht öffnen können, gibt es nicht als Bild (`plan_not_public`). Die Anmeldung braucht `files.export` und `event.read`.

1. **Lageplan als PNG oder PDF:** `comvenio action call cai.plan.11.export --input '{"event_id":"<event-id>","format":"both"}' --out ./lageplan`. `format` ist `png` (Vorgabe), `pdf` oder `both`; ohne `plan_id` kommt jeder Lageplan des Events, den Gäste sehen, höchstens 20 je Aufruf. Die übrigen stehen unter `skipped`, mit `cause`: `not_public` (für Gäste nicht sichtbar) oder `over_limit` (diesen Plan mit `plan_id` einzeln ausgeben). Weglassen lassen sich Bereiche (`hide_zone_ids`, auch ältere aus `legacy_areas`), Marker (`hide_marker_ids`), Tische (`hide_tables`) und Namen (`hide_labels`). Der Hintergrund bleibt leer; `"aerial_image":true` lädt das Luftbild von Esri, dabei erfährt Esri die IP-Adresse deines Rechners und den Kartenausschnitt.
2. **Vorlage für ein KI-Bild:** `comvenio action call cai.plan.12.illustrate --input '{"event_id":"<event-id>","plan_id":"<plan-id>","style":"Wasserfarben, herbstlich"}' --out ./ki-bild`. **Das CLI malt kein Bild, und dem Verein entstehen keine KI-Kosten.** Im Ordner liegen `vorlage.png` (der Plan ohne Namen), `plan.json` (Bereiche, Marker und der Platz jeder Beschriftung), `auftrag.md` (der fertige Auftragstext mit deinem Stil) und `beschriften.json` (die Eingabe für Schritt 4).
3. **Bild erzeugen:** `vorlage.png` und den Text aus `auftrag.md` an dein eigenes Bildmodell geben, etwa an deinen Assistenten, und das Bild speichern. Was das Modell kostet und wohin die Vorlage geht, bestimmt dein Anbieter. Das Bild soll denselben Ausschnitt und dasselbe Seitenverhältnis haben wie die Vorlage, sonst sitzen die Beschriftungen daneben.
4. **Beschriftungen daraufsetzen:** `comvenio action call cai.plan.13.compose --input @beschriften.json --image ./festplatz.png --out ./fertig`, mit dem Pfad der `beschriften.json` aus Schritt 2 (die Antwort dort nennt den ganzen Befehl). Die Namen kommen aus dem Lageplan, nicht aus dem Bildmodell. Das Bild (PNG, JPEG oder WebP bis 25 MB) bleibt auf deinem Rechner. `"draw_lines":false` lässt die Linien zum Ort weg, `format` wie in Schritt 1.
5. **Ansehen, dann verwenden:** Das Ergebnis prüfen und bei Bedarf hochladen, als Titelbild mit `cai.event.22.design_theme_and_asset_workflows` (`asset_upload`) oder in die Vereinsablage mit `cai.data.06.upload`.

Jeder Lauf schreibt in einen neuen Unterordner und überschreibt nie eine Datei; die Antwort nennt sie unter `files`. Ohne `--out` kommen nur die Angaben, keine Datei. Ändert sich der Plan zwischen Schritt 2 und 4, mit Schritt 2 neu beginnen.

### 3D-Lageplan

Ein Hauptplan mit Bild (kein Detailplan, Hintergrund und Koordinaten `image`) kann zusätzlich ein 3D-Modell zeigen: Die öffentliche Eventseite lädt es erst nach einem Tippen des Besuchers, das Bild bleibt der Plan für alle anderen. Die Action ist zurzeit nur auf DEV freigegeben und braucht `manage_events` für das Event, auch zum Lesen.

1. Erst wenn die Rechte an Modell, Bildern und Logos vorliegen, Modell und Bilder hochladen, jeweils **öffentlich** in den Kontext des Events (der Upload macht sie sofort abrufbar, vor der Bestätigung in Schritt 2): `comvenio action call cai.data.06.upload --file ./lageplan.glb --input '{"context_type":"event","context_id":"<event-id>","visibility":"public"}' --json`. Das Modell ist binäres glTF 2.0 (`.glb`, höchstens 6 MiB), ohne Animationen, Skelette, Erweiterungen und externe Verweise, Texturen nur als PNG oder JPEG im Modell, höchstens 4096 Pixel je Seite und zusammen mit Tag- und Nachtbild höchstens 32 Megapixel. Das Tagbild muss das Bild des Plans sein; ein Nachtbild (PNG, JPEG oder WebP) ist freiwillig.
2. Modell setzen (kritisch, erst Vorschau, dann `comvenio action confirm`), am besten als Datei: `comvenio action call cai.plan.14.model --input @modell.json` mit
   ```json
   {"operation":"set","plan_id":"<plan-id>","model":{
     "file_id":"<glb-file-id>","night_image_file_id":"<nachtbild-file-id>",
     "image_alt":"Festplatz von oben: Festzelt, Bar und Parkplatz",
     "credits":[{"text":"Modell: FF Beispiel"},{"text":"Anzeige: Brauerei Muster","url":"https://example.org"}],
     "rights_confirmed":true,
     "groups":[{"id":"essen","name":"Essen & Trinken","color":"#c0392b"}],
     "points":[{"area_id":"<bereich-id>","group":"essen","symbol":"bar","position":[14.6,22,12.4],"image":[42,61]}]}}
   ```
   Jeder Punkt gehört zu genau einem Bereich des Events (`area_id`, höchstens 40 Punkte, je Bereich einer); `position` ist die Lage in Metern als `[Ost, Nord, Höhe]` (im Modell x = Ost, y = Höhe, z = −Nord; ein Punkt 22 m nördlich und 12,4 m hoch ist `[14.6,22,12.4]`), `image` die Lage auf dem Bild in Prozent von links oben (Ersatz ohne 3D). Freiwillig: `group`, `symbol` (`zelt`, `glas`, `bar`, `wurst`, `besteck`, `watte`, `dosen`, `wc`, `info`), `view` (Kamera mit `target`, `distance`, `azimuth`, `elevation`), `provisional`; im Modell außerdem `note`, `start_night`, `view` (`wide`, `tall`), `lights` (höchstens 8 als `[Ost, Nord, Höhe, Stärke]` in Metern) und bis zu 6 Gruppen. **Kein `image_file_id`:** Das Tagesbild übernimmt der Dienst beim Setzen vom Plan; `show` nennt es nur. Wer ein Modell aus `show` kopiert, nimmt `image_file_id` (und die Angaben des Dienstes wie `size_bytes`, `sha256`, `rights_confirmed_at`, `stale`) heraus, sonst lehnt die Action ab. Ein anderes Tagesbild: erst das Bild des Plans mit `cai.plan.04.update` ändern, dann das Modell neu setzen.
3. Lesen: `--input '{"operation":"show","plan_id":"<plan-id>"}'`. `stale: true` heißt, das Bild des Plans wurde getauscht oder entfernt: Die Seite zeigt kein 3D, bis das Modell neu gesetzt ist. Entfernen (kritisch): `"operation":"remove"`; die Seite zeigt wieder nur das Bild.

**Regeln.**
- **Öffentliche Dateien:** Modell und Bilder kann jeder abrufen. Beschriftet oder klar erkennbar sein dürfen nur öffentliche Bereiche; keine Namen, Hausnummern, Kennzeichen oder erkennbaren Personen. Öffentlich erscheinen nur Punkte öffentlicher Bereiche; ein interner Bereich bleibt auf der Seite unsichtbar, auch wenn er einen Punkt hat.
- **Rechte:** Mit `rights_confirmed: true` bestätigst du, dass die Rechte an Modell, Bildern und Logos vorliegen. Comvenio speichert, wer wann bestätigt hat, und prüft die Rechte nicht. Bezahlte Logos heißen in `credits` „Anzeige“. Mindestens eine Nennung ist Pflicht.
- **Abgebrochen oder abgelehnt:** Wird `set` nicht bestätigt oder abgelehnt, bleiben die hochgeladenen Dateien öffentlich; dann löschen oder auf nicht öffentlich stellen (siehe nächster Punkt).
- **Beanstandete Datei:** `remove` nimmt das Modell nur von der Seite; die Dateien bleiben öffentlich in der Vereinsablage, bis du sie mit `cai.data.07.delete` löschst oder mit `cai.data.10.visibility` auf nicht öffentlich stellst.
- **Ablehnungen** nennen den Teil: `plan_3d_invalid: model` (Modell verletzt eine Regel), `image` (Bild oder Pixelsumme), `file` (Datei fehlt, gehört nicht dem Verein oder ist nicht öffentlich), `points` (Punkte, Gruppen, Ansichten), `text` (Texte, Nennungen, Rechtebestätigung), `plan` (Detailplan oder Plan ohne Bild); `plan_3d_too_large` (über 6 MiB).

### Saalplanung im Festzelt (nur DEV)

Verträge `event-festival-guest-clubs` v4, `event-festival-catering` v4 und `event-lageplan-3d` v2. Die neuen Actions `cai.plan.15.layout` und `cai.menu.12.allergen_review` sind nur auf DEV freigegeben; die neuen Felder der bestehenden Actions wirken erst, wenn die Dienste sie auf der Umgebung kennen.

1. **Ort und Fahnenplatz am Gastverein** (Planer, in `changes` von `cai.event.29… "operation":"update"`): `"locality":"Altenstetten"` (nur Ort oder Ortsteil, keine Straße, keine Namen von Personen; `""` leert) und `"flag_slot":4` (Platz 1 bis 40 an der Fahnenwand, `0` leert; nur bei Fahnenabordnung und Zusage). Der Gastverein ändert seinen Ort über `respond` (`response.locality`), den Fahnenplatz nicht. Öffentlich erscheint keins der beiden Felder. `mine` zeigt dem Gastverein zusätzlich seine Tische (`my_tables`).
2. **Ehrenplätze vorn:** in `cai.event.33… "operation":"set"` je Gruppe `"seat_front":true`.
3. **Vorschlag mit Regeln:** `--input '{"operation":"suggest","event_id":"<festtag-id>","plan_id":"<plan-id>","rules":["patron_front","honor_front","bands_stage","flags_front","same_locality"],"release_inactive":true}'`. Ohne `rules` rechnet der Dienst wie bisher; `[]` ist der Regelmodus ohne Regeln. Die Antwort nennt je Partei `tier` und `split`, dazu `rules_ignored` (etwa `no_stage_marker`, `no_scale`) und unter `release` die Tische abgesagter Parteien, die frei würden (nie die eines Vereins ohne Rückmeldung).
4. **Bestätigen, umsetzen, freigeben** (kritisch, alles oder nichts): `confirm` mit denselben `rules` und `release_inactive` wie beim Vorschlag, dazu `"release_table_ids":[…]` (aus `release`) und `"vacate_table_ids":[…]` (bisherige Tische einer Partei auf diesem Plan, die in derselben Bestätigung neue Tische bekommt). `assignments` darf dann leer sein. Angeheftete Tische lehnt der Dienst ab (409).
5. **Aufstellung:** `comvenio action call cai.plan.15.layout --input '{"operation":"show","plan_id":"<plan-id>"}'` zeigt Sperre, freizuhaltende Flächen und angeheftete Tische. `"operation":"lock"` sperrt die Aufstellung (das ist ihre Abnahme); `"operation":"unlock"` (kritisch) braucht `"reason"` (höchstens 200 Zeichen, ohne Personendaten). `"operation":"pin"` mit `table_id` und `pinned` heftet einen Tisch an (auch auf einem gesperrten Plan); `"operation":"keep_clear"` mit `zone_id` und `keep_clear` markiert Gänge und Notausgänge (auf einem gesperrten Plan 409). Die Sperre ersetzt nicht den genehmigten Bestuhlungs- und Rettungswegeplan.
6. **Innenmodell des Zelts:** `cai.plan.14.model` nimmt auch Detailpläne an (Maßstab Pflicht, `points` freiwillig, keine Tische im Modell). `show` nennt unter `special_names` die erkannten Knoten (`eingang`, `buehne`, `fahnenwand_<n>`, `schaenke`, `ausgabe` …). `"operation":"public_map"` zeigt den Plan, wie ihn Besucher sehen: `tent_area_id` (der öffentliche Bereich des Zelts) und die Tische in der öffentlichen Form: Ein freigegebener Tisch (etwa eine eigene Gruppe mit `public_on_map: true` oder ein Gastverein mit `table_public: true`) trägt seinen Namen in `assignment_label`, dazu `logo_file_id` und `logo_credit`, und `is_reserved: false`; ein nicht freigegebener erscheint als „reserviert“ (`is_reserved: true`, `assignment_label: null`). `label` ist öffentlich immer leer.
7. **Speisekarte im Zelt:** „heute aus“ je Artikel einer Eventkarte (kritisch, öffentlich, nur DEV in dieser Form): `cai.event.28… --input '{"operation":"sold_out","event_id":"<event-id>","event_menu_id":"<karte-id>","menu_item_id":"<artikel-id>","sold_out":true}'` schaltet genau diesen Artikel aus, `"sold_out":false` wieder an; die übrigen Artikel der Karte bleiben, wie sie sind, auch was die Thekenkraft gerade geschaltet hat. Die Antwort nennt `event_menu_id`, `menu_item_id`, `sold_out` und die neue Fassung der Karte `version`. Eine ganze Liste setzt die CLI nicht mehr. `pruefung_nicht_moeglich` heißt: Es wurde nichts geschrieben, die Prüfung der Berechtigung ging gerade nicht; später erneut senden. Passt die Antwort nach dem Schalten nicht zu dieser Form, meldet die CLI `SAVED_RESPONSE_UNREADABLE` mit der Kennung der Karte: geschaltet ist es, nicht wiederholen. Was Besucher sehen: `cai.event.38… "operation":"menus"` mit `age_group`, `deposit`, `allergens_confirmed` und `sold_out` je Artikel. Pfand und Allergenprüfung: siehe [Speisekarten](speisekarten.md).
   Ist das Fest zusammengeführt, gilt „heute aus“ je Festtag: `"day_event_id":"<festtag-id>"` im selben Aufruf (bei einer Karte des Fests nötig, sonst `area_day_tag_noetig`; bei einer Tageskarte ist es ihr Tag). Die Antwort nennt dann auch `day_event_id`; fehlt es, obwohl ein Tag gesendet wurde, meldet die CLI `SAVED_RESPONSE_UNREADABLE`, weil ein älterer Dienst die ganze Karte geschaltet haben könnte. Welche Karten ein Bereich an einem Festtag zeigt, regelt die Kartenregel: `"operation":"day_rule","event_id":"<festtag-id>","event_area_id":"<bereich-id>","mode":"wie_fest|eigene|keine"` (kritisch, öffentlich, mit Bestätigung) und `day_rule_reset` (zurück auf `wie_fest`); die Antwort nennt `mode`, `gesetzt`, `aktiv` und die wirksamen Karten (`karten`). Lesen ohne Schreiben: `day_rule_show` mit `event_id` = Fest, `event_area_id` und optional `day_event_id` zeigt dieselbe Form. `assign` an einem Festtag geht mit `event_id` = Festtag und dem Bereich des Fests. `area_day_karte_nicht_am_tag` heißt: Die Karte gilt an diesem Tag nicht (Regel `eigene` oder `keine`, oder der Bereich ist dort nicht aktiv).

### Umgebung, Festzug, Festordnung und Tischdecken (nur DEV)

Verträge `event-lageplan-3d` v3, `event-festival-public-sections` v3 und `event-festival-guest-clubs` v5. Die neuen Actions `cai.plan.16.surroundings` und `cai.event.40.festival_roles` sind nur auf DEV freigegeben; die neuen Felder der bestehenden Actions wirken erst, wenn die Dienste sie auf der Umgebung kennen. Auf einem älteren Dienst schreibt das CLI nichts Halbes: Es sagt das und lässt die Felder weg (siehe unten).

1. **Umgebung eines Hauptplans** (`cai.plan.16.surroundings`): Orte (Parkplatz, Zugänge, Haltestellen, Straßennamen, Aufstellung, Durchgangspunkte), Wege (`car`, `foot`, höchstens einer mit `parade`, höchstens einer mit `einzug`), Legende, ein Umgebungsbild als Kartengrund und Flächenbilder für Knoten `flaeche_<id>` des Modells. Alles in Metern im Rahmen des Modells (`[Ost, Nord]`, auf dem Festplatz `[Ost, Nord, Höhe]`).
   ```bash
   comvenio action call cai.plan.16.surroundings --input '{"operation":"show","plan_id":"<plan-id>"}' --json
   comvenio action call cai.plan.16.surroundings --input @umgebung.json --json   # set, siehe unten
   ```
   - Wegart `einzug` (event-lageplan-3d v4 § 4.2): Weg vom Aufstellplatz auf dem Festplatz bis zum Zelteingang; nur sichtbar, solange ein Programmpunkt der Art ‚Einzug‘ läuft. 2 bis 100 Punkte `[Ost, Nord]`, höchstens ein Weg `kind: einzug` je Plan (sonst `plan_surroundings_invalid: ways`); er steht nie in der Umgebung, steht nicht in deren Legende und schafft allein keine Stufe „Anfahrt & Parken“. Ohne diesen Weg zeigt die Festseite nur den Text „Einzug läuft (laut Plan)“.
   - `show` liefert `surroundings`, den `etag`, die **Durchsicht** (jeder öffentliche Text und jedes Bild) und **Warnungen**: `parade_plan_not_linked` (der Plan hat einen Festzugweg, `parade_route.map_plan_id` zeigt aber woanders hin), `polyline_hides_plan_route` (die Skizze aus `polyline` erscheint dann nicht), `start_end_text_far_apart` (gleiche Texte für Start und Ziel, im Plan aber mehr als 5 m Abstand), `surface_node_missing` (ein Flächenknoten fehlt im aktuellen Modell). Ist noch nichts gesetzt, steht `surroundings: null` da.
   - `set` (kritisch, öffentlich) ersetzt die ganze Umgebung: `{"operation":"set","plan_id":"<plan-id>","create":true,"surroundings":{…}}` für die Erstanlage, sonst `"expected_etag":"<etag aus show>"`. Der Körper hat `rights_confirmed: true`, `credits` (1 bis 5, bei amtlichen Geodaten mit Lizenz, bei OpenStreetMap „© OpenStreetMap-Mitwirkende“ mit Link), optional `image` (`file_id`, `frame` `[West, Süd, Ost, Nord]`, `alt`), `places` (höchstens 60 in der Umgebung und 20 auf dem Festplatz), `ways` (höchstens 12), `legend` (höchstens 8) und `surfaces` (höchstens 12; eine Fläche für einen Auftretenden braucht `credit`). Die Bestätigung des Vertrags steht in der Vorschau wörtlich; mit `confirm` bestätigst du sie.
   - `remove` (kritisch) braucht `expected_etag`. Die Bilddateien bleiben in der Vereinsablage.
   - **Keine Wohnadressen, keine Hausnummern, keine Namen oder Bilder von Personen, keine internen Orte, keine Werbung, keine Wappen oder Namen von Gastvereinen.** Festzug, Parken und Zugänge stehen nur in den Daten, nicht im Bild. Wege und Orte zeichnest du selbst; übernimm keine Geometrien aus OpenStreetMap.
   - Ein Dienst ohne diese Funktion antwortet mit `surroundings_unknown_service`; es wird nichts geschrieben.
2. **Modell tauschen, solange eine Umgebung gesetzt ist:** `cai.plan.14.model set` verlangt `"origin_unchanged":true` als Bestätigung, dass das neue Modell denselben Ursprung und dieselbe Nordrichtung hat (`surroundings_origin_unconfirmed` sonst). `show` nennt `surface_nodes` und bei einem Namen ohne Einwilligung `persons_withheld` mit der Aufgabe, die Modelldatei auf nicht öffentlich zu stellen. `model_persons` (bis zu 6 Festrollen, deren Namen in der Datei stehen) lehnt der Dienst vorerst ab: `plan_3d_invalid: persons_unavailable`, weil er die Modelldatei beim Widerruf einer Einwilligung noch nicht selbst sperren kann. Das Modell dann ohne Namen setzen.
3. **Festzug mit Fahne und Personen** (`cai.event.30… set`): je Gruppe `"flag":true` und `"role_ids":["<festrolle-id>"]` (höchstens 4, Festrollen dieses Fests). **Weglassen behält:** Wer die Felder nicht nennt, löscht nichts. Die Antwort nennt in `carryover_lost` die Positionen, deren gespeicherte Fahne oder Personen beim Ersetzen nicht übernommen werden konnten. **Keine Personennamen im Gruppennamen:** Namen kommen nur über Festrollen mit Einwilligung für den Festzug. Kennt der Dienst Fahne und Personen noch nicht, sendet das CLI sie nicht und sagt „Aufstellung gespeichert; Fahne und Personen nicht gespeichert (Dienst zu alt).“.
4. **Festrollen mit Einwilligung je Zweck** (`cai.event.40.festival_roles`): `get` liefert die Rollen mit `consent_parade` (Nennung in der öffentlichen Aufstellung) und `consent_plan` (Nennung im 3D-Lageplan, einer herunterladbaren Datei; Kopien lassen sich nach einem Widerruf nicht zurückholen) und die `version`. `set` (kritisch) ersetzt die ganze Liste, nicht genannte Rollen entfallen; `member_id` aus `get` mitsenden, sonst wird die Verknüpfung gelöst. Ein Zweck wird nur mit eigener Zeit und Textfassung gesetzt (`consent_parade_at`, `consent_parade_text_version`, `consent_plan_at`, `consent_plan_text_version`), deren Text den Zweck nennt. Fehlt das Feld, bleibt der Wert; `false` widerruft, Zeit und Fassung der Erteilung bleiben als Nachweis. Öffentlich im Festzug zählt nur `public_basis: "consent"`.
5. **Start, Ziel und Festordnung im Festprofil** (`cai.event.31… profile_set`): in `parade_route` `start_text` und `end_text` (je bis 120 Zeichen; Straßen und öffentliche Orte, keine Privatadressen; `""` oder `null` löscht; sie brauchen `day_event_id`, `start_at`, `map_plan_id`, `polyline` oder `assembly_text`), `map_plan_id` (ein Hauptplan des Fests selbst) und `festordnung`: `{"status":"published","scope_text":"Festgelände und Festzelt","rules":[{"kind":"gebot","title":"Rücksicht","text":"…","sort_order":1}]}` (höchstens 40 Einträge; `draft` bleibt unveröffentlicht; `null` entfernt sie). Keine Personen und keine Telefonnummern von Einzelpersonen; die Festordnung ist keine Eintrittsbedingung. Das CLI sendet die neuen Felder nur, wenn du sie nennst, und prüft das Echo (`field_not_saved`, wenn ein Feld nicht ankommt).
6. **Durchsicht vor dem ersten Schalten:** `cai.event.31… {"operation":"profile","event_id":"<fest-id>","durchsicht":true}` listet alle öffentlichen Freitexte von Profil und Aufstellung (Motto, Grußworte, Anreise, Fragen, Chronik, Start und Ziel, Festordnung, Gruppennamen). Bestehende Gruppennamen und Texte können Namen enthalten; der Verein prüft sie.
7. **Tischdeckenfarbe des Gastvereins** (`cai.event.29… respond`): `"response":{"accept":true,"cloth_color":"#a1b2c3"}`; `""` setzt auf die Vereinsfarbe zurück. Bei eingeladenen Vereinen setzt sie nur der Gastverein; bei einem von Hand eingetragenen Verein setzt sie die Festleitung mit `"operation":"update"` und `"changes":{"cloth_color":"#a1b2c3"}`. Vorgabe ist die Vereinsfarbe (`club_color` in `mine`); `list` zeigt dem Gastgeber `effective_cloth_color`. Zeigt die eigene Einladung kein `club_color` (älterer Dienst), sendet das CLI die Farbe nicht und sagt das (`cloth_notice`); Zu- oder Absage gehen trotzdem.
8. **Ablehnungen:** `plan_surroundings_invalid: <Teil>` mit `places`, `ways`, `legend`, `text`, `credits`, `image`, `surfaces` oder `plan` (Detailplan); `surroundings_version_conflict` (neu lesen), `parade_role_not_in_festival`, `parade_route_without_anchor`, `cloth_color_invalid`.

### Sponsorflächen im 3D-Plan (nur DEV)

Vertrag `event-lageplan-3d` v3.2. Die leeren Flächen `flaeche_<id>` des Modells belegt der Verein mit Sponsoren und Partnern seines Fests (Festwurzel und Festtage). Das Logo erscheint im öffentlichen 3D-Plan mit einer Kennzeichnung darunter: „Sponsor“ bei einer Verknüpfung mit `is_sponsored` (fest), sonst der Text `sponsoren.unterstuetzt` bei der Stufe `supporter` bzw. `lageplan.flaeche.<stufe>` des Fests (Vorgabe „Sponsor“, setzen mit `cai.event.23`).

```bash
comvenio action call cai.plan.17.surfaces --input '{"operation":"show","plan_id":"<plan-id>"}' --json
comvenio action call cai.plan.17.surfaces --input '{"operation":"set","plan_id":"<plan-id>","surfaces":[{"node":"flaeche_dach_1","sponsor_link_id":"<verknuepfung-id>"}],"rights_confirmed":true,"expected_etag":"<etag aus show>"}' --json
```

- `show` nennt die Knoten des Modells und je belegter Fläche Verknüpfung, Stufe, `is_sponsored` und die Kennzeichnung.
- `set` ersetzt die ganze Liste, braucht `rights_confirmed: true` (die Bestätigung steht wörtlich in der Vorschau) und den `etag` aus `show`. Ein eigenes Bild statt des Logos aus dem Profil geht als `file_id` (öffentliche Datei des Vereins, höchstens 2048 × 2048).
- Nur Verknüpfungen dieses Fests und Vereins; sonst `plan_surfaces_invalid: sponsor`. Ein Knoten, den das Modell nicht hat oder den die Umgebung schon belegt: `plan_surfaces_invalid: node`. Inzwischen geändert: `surfaces_version_conflict`.

### Festrollen frei einstellen (nur DEV)

Vertrag `festival-roles` v1. Festrollen sind je Fest frei einstellbar: Bezeichnung, Mehrzahl, Reihenfolge, Kurzzeichen, Symbol und eine Zeile im Festkopf. Es gibt keine festen Pflichtrollen, und Comvenio deutet keine Bezeichnung. **Festrollen geben keine Rechte.** Wer planen soll, braucht eine Rolle im Verein.

1. **Arten des Fests** (`cai.event.42.festival_role_types`):
   ```bash
   comvenio action call cai.event.42.festival_role_types --input '{"operation":"get","event_id":"<fest-id>"}' --json
   comvenio action call cai.event.42.festival_role_types --input '{"operation":"suggestions","event_id":"<fest-id>"}' --json
   comvenio action call cai.event.42.festival_role_types --input '{"operation":"set","event_id":"<fest-id>","version":"<version aus get>","types":[{"label":"Festfrau","label_plural":"Festfrauen","icon":"ribbon","sort_order":0},{"label":"Schirmherr","head_text":"Schirmherrschaft","icon":"shield","sort_order":1}]}' --json
   ```
   - `get` liefert die Arten mit `person_count` und `consented_person_count` und die `version`. Diese Fassung gilt für Arten **und** Personen zusammen: Nach einem `set` der Arten erst `cai.event.40 get` neu lesen.
   - `set` (kritisch, öffentlich) ersetzt die ganze Liste. Eine bestehende Art mit ihrer `id` aus `get` mitsenden, sonst entfällt sie; eine Art mit Personen lehnt Comvenio ab (`festival_role_type_has_persons`). Felder: `label` (1 bis 60 Zeichen, Pflicht), `label_plural`, `head_text` (je bis 60), `short_label` (bis 4), `icon` (`crown`, `star`, `flag`, `shield`, `ribbon`, `heart`, `wreath`, `music`, `mug`, `target`, `person`), `sort_order`, `source_template_id`. Höchstens 40 Arten, höchstens drei mit `head_text`; jede Bezeichnung nur einmal je Fest; keine Zeilenumbrüche.
   - **Umbenennen und Wechsel der Art gelten sofort**, auch bei Personen mit Einwilligung: keine Zusatzfrage, die Einwilligungen bleiben. Der Verein trägt die Verantwortung für die neue Bezeichnung; jede Änderung wird mit altem und neuem Wert protokolliert.
   - **Bezeichnungen benennen eine Rolle, nie eine Person** („Festfrau“, nicht „Festfrau Carolin“). `{"operation":"get","event_id":"<fest-id>","durchsicht":true}` listet Bezeichnung, Mehrzahl, Kopfzeile und Kurzzeichen jeder Art mit eingewilligten Personen zur Durchsicht; dieselben Einträge stehen in `cai.event.31… "operation":"profile","durchsicht":true`.
   - `suggestions` liefert die Vorlagen des Vereins (`club`) und die Vorschläge von Comvenio (`platform`). Übernommen wird nichts von selbst: gewählte Einträge mit `set` senden.
2. **Vorlagen des Vereins:** `{"operation":"templates_get"}` und `{"operation":"templates_set","version":"<version>","templates":[{"label":"Festfrau","label_plural":"Festfrauen","sort_order":0}]}` (kritisch). Sie gelten immer für den angemeldeten Verein, eine andere `club_id` gibt es nicht. Vorlagen sind nur Vorschläge: Eine Änderung wirkt auf kein bestehendes Fest. Keine Personen und keine Namen in Vorlagen. Dafür braucht es das Planungsrecht vereinsweit, nicht nur in einer Abteilung.
3. **Personen** (`cai.event.40.festival_roles`): `get` liefert je Person zusätzlich `role_type_id` und `role_label` (die Bezeichnung der Art). `set` nennt die Art mit `role_type_id`; `role` (die alten Schlüssel) ist nur noch für ältere Aufrufer da. Eine bestehende Person ohne beide Felder behält ihre Art; eine neue braucht eine. Ändert `set` den Namen oder das Mitglied einer bestehenden Zeile, gilt sie als neue Person: Die Vorschau sagt „Neue Person: Einwilligungen bitte neu erfassen.“, Grundlage und Einwilligungen werden zurückgesetzt und in einem eigenen, späteren `set` neu erfasst. Das gilt auch für eine reine Korrektur der Schreibweise.
4. **Älterer Stand:** Kennt Comvenio die Arten an dieser Stelle noch nicht, sagt die CLI „Festrollen-Arten nicht verfügbar (Dienst zu alt).“ und schreibt nichts (`festival_role_types_unavailable`). Ein `cai.event.40 set` mit `role_type_id` endet dann ebenso; nur Personen mit einem alten `role` gehen durch.
5. **Ablehnungen:** `festival_role_type_has_persons`, `festival_role_types_unavailable`, „Jemand hat die Liste inzwischen geändert – bitte neu laden“ (neu lesen), „Diese Festrolle gibt es schon“, „Höchstens drei Festrollen im Festkopf“, „Festrolle gehört nicht zu diesem Fest“, „Bitte eine Festrolle wählen“ (siehe [Fehlerbilder](fehlerbilder.md)).

### Gastvereine von Hand eintragen, per Brief einladen, Plätze freihalten

Vertrag `event-festival-guest-clubs` v6.1. Kennt der Festdienst eine der Angaben noch nicht, sagt das CLI vor dem Schreiben „Dienst zu alt“ (`guest_service_too_old`) und schreibt nichts. Fehlt eine gesendete Angabe in der Antwort des Diensts, meldet es `FIELD_NOT_SAVED`.

1. **Verein von Hand eintragen** (`enter`, kritisch): für einen Verein, der telefonisch oder im Gespräch zugesagt hat. Er steht danach als zugesagt auf der Liste. Es geht keine E-Mail, keine Mitteilung und kein Code hinaus; öffentlich genannt wird er dadurch nicht. Pflicht ist nur `external_club_name`:

   ```bash
   comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"enter","event_id":"<fest-id>","guest_club":{"external_club_name":"Trachtenverein Musterdorf","locality":"Musterdorf","attendee_count":24,"reserved_seats":30,"flag_delegation":true}}' --json
   ```

   Weitere Angaben: `flag_slot`, `band_name`, `arrival_at`, `day_arrivals`, `arrival_mode`, `bus_count`, `contact_name`, `contact_phone`, `notes`, `cloth_color` und `role`. Angaben einer Einladung (Mailadresse, Frist, Herkunft der Adresse) gibt es hier nicht.
2. **Per Brief einladen** (`invite` mit `"delivery":"letter"`, kritisch): `external_club_name`, `response_deadline` und `address_source` sind Pflicht. Der Verein steht danach als eingeladen auf der Liste. Den Brief mit Code erstellt die Festleitung im Planer der Webseite; das CLI gibt keinen Code aus.

   ```bash
   comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"invite","event_id":"<fest-id>","guest_club":{"delivery":"letter","external_club_name":"Schützenverein Musterdorf","address_source":"club_website","response_deadline":"2027-05-01T12:00:00+02:00"}}' --json
   ```

3. **Plätze freihalten** (`reserved_seats`, 1 bis 2000, in `enter`, `invite` und in `changes` von `update`): so viele Plätze hält der Tischvorschlag für den Verein frei. Er rechnet mit der größeren Zahl aus `attendee_count` und `reserved_seats`; `list` nennt sie als `seats_needed`. `null` in `update` nimmt die Zahl zurück. Weniger Plätze als gemeldete Personen lehnt Comvenio ab (`reserved_below_reported`). Die Zahl sieht nur die Festleitung, der Gastverein nicht.
4. **Derselbe Name:** Steht ein Verein mit diesem Namen und Ort schon auf der Liste, lehnt Comvenio ab und nennt die Kennung der vorhandenen Zeile (`guest_club_exists (Gastverein: …)`). Einen anderen Verein mit gleichem Namen unterscheidet `locality`, oder `"allow_same_name":true` legt ihn bewusst an.
5. **Umbenennen** (`"operation":"update"`, `"changes":{"club_name":"…"}`): für Vereine ohne Comvenio-Konto. Tischgast und Festzug übernehmen den Namen. Bei einem Comvenio-Verein kommt der Name aus seinem Konto (`comvenio_club_name`).
6. **Öffentlich nennen** (nur bei von Hand eingetragenen Vereinen; mit Bestätigung): `"table_public":true` zeigt den Namen auf dem öffentlichen Sitzplan, `"public_consent":true` auf der öffentlichen Festseite, längstens bis 90 Tage nach dem Fest. Beides verlangt `"club_agreed":true`: Damit bestätigst du, dass der Verein einverstanden ist. Ausschalten mit `false` geht jederzeit und ohne Bestätigung. Ein eingeladener Verein entscheidet selbst (`guest_decides`).

   ```bash
   comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"update","event_id":"<fest-id>","guest_club_id":"<guest-club-id>","changes":{"table_public":true,"club_agreed":true}}' --json
   ```

7. **Was sich geändert hat:** Die Antwort von `update` nennt in `changed` die Felder, die nach dem Schreiben anders sind als vorher. Ist die Liste leer, sagt `change_hint`, dass sich nichts geändert hat.
8. **Wer hat etwas eingetragen:** `list` nennt in `entry_marks` je Angabe die Seite (`host` Festleitung, `guest` Gastverein) und den Zeitpunkt, keine Person.

### Gastvereine per QR: Planer-Seite (nur DEV)

Verträge `event-festival-guest-clubs` v6, `event-festival-public-sections` v4, `event-festival-catering` v4.2 und `event-lageplan-3d` v5. Ein Gastverein ohne Comvenio-Konto bekommt mit einem Code aus Brief oder Mail eine eigene Vereinsseite. **Codes gibt es im CLI nie:** keinen Brief-Code, keine Route mit dem Code des Gastvereins, keinen Code in einer Ausgabe. Der Brief entsteht nur im Planer der Webseite.

1. **Fähigkeiten zuerst** (`cai.event.29… capabilities`): `{"operation":"capabilities","event_id":"<fest-id>"}` nennt `guest_clubs`, `public_sections`, `catering`, `lageplan` (je Fassung oder `null`) und `view_codes_enabled`. Vor jedem Schreiben der folgenden Angaben liest das CLI sie selbst; meldet Comvenio die Fassung nicht, sagt es „Dienst zu alt“ und schreibt nichts (`guest_service_too_old`).
2. **Code sperren ohne Storno** (`lock_code`, kritisch): `{"operation":"lock_code","event_id":"<fest-id>","guest_club_id":"<id>","include_view_codes":true}`. Der Code kann danach nur noch Freigaben beenden; mit `include_view_codes` (Vorgabe `true`) enden auch die Ansehen-Codes. Einladung, Antwort, Bestellungen, Tische und Festzug bleiben. Einen neuen Code gibt es nur durch erneutes Senden der Mail (`resend`) oder einen Brief im Planer. Ohne `version` schreibt das CLI auf die gerade gelesene Fassung der Zeile.
3. **Ansehen-Codes:** `view_codes_summary` nennt nur `active` und `revoked`; `revoke_view_codes` (kritisch) sperrt alle Ansehen-Codes des Gastvereins, sein eigener Code bleibt.
4. **Verbinden mit einem Comvenio-Verein:** `link_requests` listet die Anfragen mit Zielverein und Zustand; `link_request_decide` (kritisch) mit `"decision":"approve"` oder `"reject"`. Bestätigen ändert die Einladung noch nicht: Abschließen tut der Gastverein selbst mit seinem Code (nicht im CLI).
5. **Einstellungen für Gäste** (`guest_settings_get`, `guest_settings_set`): Kontakt des Gastgebers für Gastvereine und ein Hinweis zu den anderen Festtagen, nie öffentlich.
   ```bash
   comvenio action call cai.event.29.guest_club_list_invite_resend_update_cancel_respond --input '{"operation":"guest_settings_set","event_id":"<fest-id>","version":"<version aus guest_settings_get>","settings":{"contact_kind":"function","contact_label":"Festbüro","contact_phone":"+49 …","contact_onsite_text":"Zelteingang links"}}' --json
   ```
   Fehlt ein Schlüssel, bleibt der Wert; `""` leert. Kontaktangaben brauchen `contact_kind`: `function` (Funktionskontakt des Vereins) oder `person_consented` (die genannte Person hat eingewilligt, auch in die Anzeige für Gastvereine). Die Bezeichnung trägt keine Telefonnummer. Zeigt die Antwort einen gesendeten Wert nicht, gilt er als nicht gespeichert (`FIELD_NOT_SAVED`).
6. **Programm für Gastvereine** (`guest_program_get`, `guest_program_set`, kritisch, ersetzt vollständig mit `version`): `notes` sind Hinweise an öffentlichen Programmpunkten (`program_item_id`, `audience`, `note`), `items` eigene Programmpunkte (`day_event_id`, `start_time` mit Zeitzone, `title`, `audience`, …). `audience`: `all_guest_clubs`, `flag_delegations` oder `guest_clubs` mit `guest_club_ids`. Nicht öffentlich; keine Namen von Personen.
7. **Gast-Umgebung des Plans** (`guest_surroundings_get`, `guest_surroundings_set`, `guest_surroundings_delete`): Gast-Orte (`bus_stop`, `bus_parking`, `parking`, `assembly`, `entrance`, `footpath`, `info`; höchstens 10) und Gast-Wege (`foot`, `car`; höchstens 4, nur mit mindestens einem Ort) eines Hauptplans des Fests oder eines Festtags. `set` (kritisch) verlangt `"rights_confirmed":true` mit dem Satz „Die Rechte an Karte und Angaben liegen vor. Die Nutzung der genannten Flächen und Wege durch Gastvereine ist mit den Berechtigten abgestimmt.“; ohne `version` legt es erstmals an (`If-None-Match: *`), sonst ersetzt es die gelesene Fassung. Keine Vereins- oder Personennamen. Die öffentliche Umgebung (`cai.plan.16`) bleibt davon unberührt.
8. **Festzug** (`cai.event.30… set`): je Gruppe `assembly_at` (Treffzeit mit Zeitzone), `assembly_plan_id` und `assembly_place_id` (immer zusammen; Ort der Art `assembly` im Plan des Festzugs). Weglassen behält, `null` leert. Nicht öffentlich: nur der eigene Gastverein sieht sie. Fehlt eine gespeicherte Gruppe mit Treffzeit oder Aufstellort, lehnt Comvenio ab, bis `confirm_drop_assembly_group_ids` genau diese Gruppen nennt (`parade_assembly_dropped (Positionen: …)`); gehören die Werte nach einer Umordnung zu einer anderen Gruppe, ebenso (`parade_assembly_other_group (Positionen: …)`). Fehlen gesendete Felder in der Antwort, meldet das CLI „nicht gespeichert“ mit Feld und Position (etwa `assembly_at_position_3`).
9. **Essen** (`cai.event.32… set`): je Mahlzeit `service_area_id` (Bereich desselben Festtags), `service_until` und `guest_note` (nur Abholung und Ablauf, keine Preise); dazu `confirm_drop_meal_ids` für Mahlzeiten mit diesen Angaben, die entfallen dürfen (sonst `meal_service_lost (Mahlzeiten: …)`). Weglassen behält, `null` leert. Nicht öffentlich: nur zugesagte Gastvereine sehen sie.
10. **Ablehnungen:** `guest_service_too_old`, `guest_plan_not_in_festival`, `parade_assembly_other_group`, `parade_assembly_dropped`, `meal_service_lost`, `guest_surroundings_ids_taken`, `guest_surroundings_main_plan_only` (siehe [Fehlerbilder](fehlerbilder.md)).

## Beispiele

Event-Objekt beim Anlegen (`event`-Feld von `cai.event.03.create`):

```json
{
  "department_id": "<department-id>",
  "title": "Sommerfest",
  "event_type": "party",
  "visibility_scope": "public",
  "organizer_type": "member",
  "start_time": "2026-08-15T16:00:00+02:00",
  "end_time": "2026-08-16T01:00:00+02:00",
  "description": "Sommerfest am Vereinsheim",
  "location": "Vereinsheim",
  "event_complexity": "simple"
}
```

Weitere Felder sind unter anderem `organizer_member_id`, `external_name`, `external_email`, `has_protocol_support`, `has_counter_support`, `has_purchase_support` und `feature_profile`. `status` lässt sich nur beim Aktualisieren setzen.

Mehrere Bereiche in einem Aufruf (`cai.event.09…`, `operation=bulk`, kritisch):

```json
{
  "operation": "bulk",
  "event_id": "<event-id>",
  "areas": [
    {"name": "Bühne", "is_public": true, "area_category": "stage"},
    {"name": "Bar", "is_public": true, "area_category": "bar"}
  ]
}
```

Bereichsleitung (`lead`-Feld):

```json
{"member_id": "<member-id>", "title": "Bereichsleitung", "is_default": true}
```

Programmpunkt (`item`-Feld von `cai.event.13…`, `operation=add`):

```json
{
  "area_id": "<area-id>",
  "title": "Live-Musik",
  "description": "Band auf der Hauptbühne",
  "start_time": "2026-08-15T18:00:00+02:00",
  "end_time": "2026-08-15T20:00:00+02:00",
  "time_label": "Sa ab 18 Uhr",
  "icon": "Music",
  "image_file_id": "<file-id>",
  "sort_order": 20
}
```

Reihenfolge ändern (`item_ids` trägt die neue Sortierung):

```json
{"operation": "reorder", "event_id": "<event-id>", "item_ids": ["<program-item-1>", "<program-item-2>"]}
```

Kontakt (`contact`-Feld):

```json
{
  "area_id": "<area-id>",
  "name": "Max Mustermann",
  "role": "Technik",
  "phone": "+49...",
  "email": "max@example.org",
  "visibility": "members"
}
```

Ressourcen-Payload — `operation=add` ergänzt, `operation=set` ersetzt die gesamte Menge:

```json
{
  "operation": "set",
  "event_id": "<event-id>",
  "resources": [
    {"target_type": "room", "target_id": "<room-id>"},
    {"target_type": "object", "target_id": "<object-id>"}
  ]
}
```

Einladung an Gruppen, Abteilungen oder Organisationsgruppen:

```json
{"operation": "member_add_groups", "event_id": "<event-id>", "group_ids": ["<group-id>"]}
```

Comvenio-Club einladen:

```json
{
  "operation": "club_add",
  "event_id": "<event-id>",
  "invited_club_id": "<club-id>",
  "invitation_type": "public",
  "message": "Wir freuen uns auf euch."
}
```

Externen Club per E-Mail einladen (kritisch):

```json
{
  "operation": "club_external",
  "event_id": "<event-id>",
  "external_email": "kontakt@example.org",
  "external_club_name": "Dartfreunde Beispiel",
  "external_contact_name": "Erika Beispiel",
  "invitation_type": "public",
  "message": "Einladung zum Turnier"
}
```

Manuelle Anmeldung:

```json
{
  "operation": "add",
  "event_id": "<event-id>",
  "registration": {
    "participant_count": 3,
    "notes": "Kommt gegen 18 Uhr"
  }
}
```

Admin-Korrektur einer Anmeldung (kritisch):

```json
{"operation": "adjust", "registration_id": "<registration-id>", "participant_count": 10, "reason": "Helfer ohne Online-Anmeldung"}
```

Event-Theme setzen:

```json
{
  "operation": "theme_set",
  "event_id": "<event-id>",
  "theme": {
    "name": "Festdesign",
    "base_brief": "Festlich, Tracht, Abendstimmung",
    "css_vars": {"primary": "#123456", "accent": "#f59e0b", "font_heading": "Inter"},
    "mood_tags": ["festlich"]
  }
}
```

Public-Hub-Texte werden schlüsselweise gemergt:

```json
{"operation": "set", "event_id": "<event-id>", "values": {"hero.subtitle": "Vereinsfest", "programm.headline.LIVE": "Unser Programm"}}
```

Externe Team-Synchronisation anlegen:

```json
{"operation": "add", "sync": {"provider_id": "nuliga_tennis", "external_club_id": "<provider-club-id>", "active": true}}
```

Geländeplan-Zone:

```json
{"operation": "create", "plan_id": "<plan-id>", "zone": {"name": "Festzelt", "length_m": 20, "width_m": 10}}
```

### Verbindungen zu anderen Bereichen

| Aufgabe | Wo |
|---|---|
| Dateien/Galerie hochladen | eigener Artikel „Dateien" |
| Datei fachlich als Flyer/Titelbild verknüpfen | `cai.event.16…`, `operation=add` |
| Sponsor-Stammdaten und Verträge | eigener Artikel „Sponsoring" |
| Sponsor einem Event zuweisen | `cai.event.18…`, `operation=link_add` |
| Räume, Gebäude und Objekte verwalten | eigener Artikel „Buchungen und Objekte" |
| Buchungen bestätigen oder ablehnen | eigener Artikel „Buchungen und Objekte" |
| Ressource mit Event verknüpfen | `cai.event.15…` |
| Aufgaben und Schichten | eigener Artikel „Aufgaben" auf dem Bereichs-Kontext |
| Speisekarten | eigener Artikel „Speisekarten" |
| Speisekarte einem Event-Bereich zuweisen | `cai.event.28.menu_list_assign_unassign` |
| Geländeplan | `cai.plan…` |

### Bewusst nicht abgebildet

| Bereich | Grund |
|---|---|
| Systemweite Copy-Defaults ändern | Plattformadministration, nicht Vereinsverwaltung. |
| Rein öffentliche Share-, Public-Hub- und Formularseiten | Sie verwalten den Club nicht; Admin-Funktionen haben eigene Actions. |
| Kalender-Abos | Für diesen Weg ist der Anmeldevertrag noch nicht ausgelegt. Nicht per direktem Aufruf umgehen. |
| Alte Geländeplan-Darstellung | Durch die aktuelle `plan`-Domäne ersetzt. |

## Begriffe und Zusammenhänge

- **Veranstaltung** — Ein konkreter Termin.
- **Vorlage** — Ein Event mit `is_template=true`, das nicht als konkreter Termin gilt.
- **Regeltermin** — `RECURRING` + `AUTO`, zum Beispiel ein wöchentliches Training.
- **Jährliches Event** — `YEARLY_TEMPLATE` + `MANUAL`; der nächste konkrete Termin wird bewusst geplant.
- **Dauertermin** — Sammelbegriff für Regeltermine und jährliche Events.
- **Parent-Event** — Mehrtägiges Gesamtfest (`event_complexity=multi_day`); es muss öffentlich sein.
- **Child-Event** — Ein konkreter Festtag unter einem Parent-Event.
- **Default-Area** — Automatisch erzeugter allgemeiner Bereich eines Events; darf nicht gelöscht werden.
- **EventArea** — Echter Arbeitsbereich wie Bühne, Bar oder Küche.
- **Attachment** — Fachliche Verknüpfung eines bestehenden Datei-, News- oder Menü-Datensatzes mit einem Event.
- **Serie** — die Regel, nach der aus einer Vorlage wiederkehrende Termine entstehen (RRULE in
  `rrule`, etwa `FREQ=WEEKLY;BYDAY=WE`). Eine Serie selbst ist kein Termin; erst `materialize`
  legt die konkreten Veranstaltungen für einen Zeitraum an.
- **Bereich** — Oberbegriff für Default-Area und EventArea: der Ort innerhalb einer
  Veranstaltung, an dem Mitglieder eingeteilt, Leitungen benannt und Notizen hinterlegt werden.

Wichtige Werte: `event_type` (`party`, `meeting`, `excursion`, `training`, `competition`, `other`) ·
`visibility_scope` (`public`, `member`, `private`, `department`, `invite_only`) ·
`status` (`draft`, `planned`, `confirmed`, `archived`, `cancelled` — es gibt keinen Status `published`) ·
`organizer_type` (`member`, `external`) · `event_complexity` (`simple`, `multi_day`) ·
`invitation_status` (`invited`, `accepted`, `rejected`, `waitlist`) ·
`club_invitation_status` (`pending`, `accepted`, `declined`, `cancelled`) ·
`resource_target` (`object`, `room`, `building`).

Zusammenhang: Vorlage → Serie → materialisierte Termine; ein Parent-Event bündelt Child-Events,
und jede Veranstaltung trägt ihre Bereiche, ihr Programm, Einladungen und Anmeldungen.

Abgrenzung: Ein **Turnier** ist keine Veranstaltung. Es wird im Artikel „Turniere“ als
Ausführung einer Turnierserie angelegt und kann optional mit einem Termin verknüpft werden. Auch
eine **Sitzung** mit Protokoll, Tagesordnung und Beschlüssen gehört nicht hierher, sondern zum
Artikel „Meetings“; sie hängt an einem konkreten Veranstaltungstermin, ihr Inhalt lebt aber im
Protokoll.

## Häufige Fragen

**Ist eine Vorlage schon ein Termin?**
Nein. Eine Vorlage (`is_template=true`) beschreibt, wie ein Termin aussehen soll. Termine entstehen
erst aus einer Serie mit `materialize` oder als einzelnes Event mit `cai.event.03.create`.

**Warum finde ich keinen Status `published`?**
Den gibt es nicht. Veröffentlichen (`cai.event.05.publish`) setzt `status=confirmed`; mit
`make_public=true` wird die Veranstaltung zusätzlich öffentlich (`visibility_scope=public`).

**Wo lege ich das Programm eines mehrtägigen Festes an?**
Am jeweiligen Child-Event, also am Festtag. Die Festseite zeigt im Programm des Fests die Programme
aller veröffentlichten Festtage in Tagesreihenfolge; Punkte am Parent-Event selbst erscheinen dort
nicht, sobald das Fest Festtage hat.

**Ist ein Turnier eine Veranstaltung mit `event_type=competition`?**
Nein. Turniere verwaltest du über die `tournament`-Actions als Ausführung einer Turnierserie.
Ein Termin mit `event_type=competition` ist nur ein Kalendereintrag; eine Turnier-Ausführung lässt
sich mit einem solchen Termin verknüpfen.

**Darf ich die Default-Area löschen?**
Nein. Sie entsteht automatisch mit jeder Veranstaltung und bleibt bestehen; eigene Bereiche wie
Bühne oder Bar legst du zusätzlich als EventArea an.

## So geht's in der Web-App

<!-- gen:docs web-app -->

### Abschnitt „Dabei sein"

Zweck: Sich anmelden — offen für alle oder nur mit Einladung.

- Ändern der Zahl der Begleitpersonen → setzt, wie viele mitkommen
- Klick auf die Anmeldung → meldet an — mit Begleitpersonen und, falls vorhanden, dem Einladungsmerkmal

### Abschnitt „Auf dem Fest"

Zweck: Was gibt es auf dem Gelände — Bühnen, Stände, Treffpunkte?

- Klick auf eine Bereichskarte → öffnet die Bereichsseite (führt zu: „Bereich (öffentlich)“)

### Abschnitt „Momente"

Zweck: Was Gäste vom Fest zeigen und erzählen.

- Klick auf den Beitragsknopf → öffnet die Eingabe für einen Gästebeitrag

### Abschnitt „Galerie"

Zweck: Die Bilder vom Fest.

- Klick auf ein Bild → öffnet die Grossansicht

### Abschnitt „Geländeplan"

Zweck: Wo ist was — und wo sitze ich?

- Wahl eines Plans → zeigt diesen Plan
- Klick auf eine Zone mit eigenem Detailplan → zeigt den Detailplan dieser Zone
- Wahl eines Gastes in der Suche → hebt dessen Zone hervor und markiert die zugehörigen Tische

### Abschnitt „Aktuelles"

Zweck: Was gibt es Neues zur Veranstaltung?

- Klick auf eine Beitragskarte → klappt den vollen Text auf

### Abschnitt „Programm"

Zweck: Was findet wann statt?

- Klick auf einen Programmpunkt → öffnet die Einzelheiten — Beschreibung und Partner
- Klick auf den Verweis eines Programmpunkts → führt zum hinterlegten Ziel (führt zu: wechselnd)

### Abschnitt „Entdecken"

Zweck: Der Einstieg: Was läuft gerade, was kommt gleich, und — bei einem Fest — welche Tage gibt es?

- Klick auf einen Festtag → öffnet die öffentliche Seite dieses Tages (führt zu: „Öffentlicher Event-Hub“)

### Planer — Arbeitsplatz eines Bereichs

Zweck: Kein eigener Abschnitt der Schiene, sondern eine Ebene tiefer: Wer in „Bereiche" einen Arbeitsort öffnet, landet hier. Einbettung an genau einer Stelle — PlannerBereichePage.tsx:423.

- der Knopf „Zurück zu Bereiche-Liste" → schliesst den Arbeitsplatz und zeigt wieder die Bereichsliste
- ein Eintrag der Schiene → wechselt den Inhalt rechts; die Wahl liegt beim Aufrufer
- „Speichern" → schreibt den Bereich; Zeiten nur, wenn er öffentlich ist, sonst werden beide auf leer gesetzt
- „Lösch-Job starten" im rot umrandeten Block → reicht den Bereich an den Aufrufer weiter, der den Auftrag stellt
- „Hinzufügen" nach Wahl eines Mitglieds → legt die Leitung an; die erste wird automatisch hauptverantwortlich
- „Als Haupt setzen" an einer Zeile → macht diese Leitung zur hauptverantwortlichen
- das Papierkorb-Zeichen → entfernt die Leitung ohne Rückfrage
- „Zuweisen" → weist das gewählte Mitglied dem Bereich zu
- das Papierkorb-Zeichen → hebt die Zuweisung auf, ohne Rückfrage
- „Neue Person" — oder der Eintrag im leeren Suchergebnis („Keine passende Person — lege unten eine neue an.") → öffnet einen Dialog „Neue Person anlegen"; nach dem Anlegen wird die Person sofort diesem Bereich zugewiesen

### Planer — Bereich: Live-Feed

Zweck: Kurze Meldungen während des Fests, die zu diesem einen Arbeitsort gehören — „Bier alle", „Auftritt verschiebt sich um zwanzig Minuten". Es ist kein Beitragswesen, sondern ein Funkkanal.

- eines der Merkzeichen über dem Feld → ordnet die Meldung einer Art zu (Voreinstellung „info")
- der Schalter neben den Kategorien → die Meldung wird beim Absenden gleich angepinnt
- „Senden" → schreibt die Meldung in den Kanal und leert das Feld
- das Pin-Zeichen an einer Meldung → pinnt sie an oder löst den Pin
- das Papierkorb-Zeichen → entfernt die Meldung ohne Rückfrage

### Planer — Bereich: Titelbild, Flyer und Galerie

Zweck: Alles Bildmaterial, das nur zu diesem Arbeitsort gehört: ein Titelbild, beliebig viele Flyer (auch PDF) und die Galerie. Je Datei wird hier entschieden, ob sie im öffentlichen Hub erscheint.

- „Alle teilen" → öffnet die Bereichsauswahl für Titelbild und alle Flyer zusammen
- der Knopf am Titelbild, oder eine Datei darauf ziehen → ersetzt das bisherige Titelbild
- der Teilen-Knopf am Titelbild → öffnet die Bereichsauswahl für dieses eine Bild
- das Augen-Symbol → schaltet zwischen öffentlich und privat
- das Papierkorb-Symbol → fragt nach und entfernt das Bild dann unwiderruflich
- „Von diesem Bereich lösen" → nimmt dieses Bild aus diesem Bereich heraus, ohne es zu löschen
- der Knopf oder Ziehen auf die Ablage → lädt eine oder mehrere Dateien; die Bereichsfrage kommt auch hier vorher
- das Teilen-Symbol an einer Kachel → öffnet die Auswahl der anderen Bereiche; nach dem Bestätigen gilt der Flyer auch dort
- „Alle teilen" im Kopf der Flyer-Ablage → wendet sämtliche Flyer auf die gewählten Bereiche an
- das Augen-Symbol an einer Kachel → schaltet diese Datei öffentlich oder privat
- das Papierkorb-Symbol → fragt nach („*Dateiname* wird unwiderruflich entfernt.") und löscht dann
- ein Klick auf ein Bild → zeigt es gross, mit einem Schliessen-Zeichen

### Bereich (öffentlich)

Zweck: Was gibt es an dieser Bühne, an diesem Stand, in diesem Zelt?

- Klick auf ein Bild oder einen Flyer → öffnet die Grossansicht

### Musikwünsche (Gästeseite)

Zweck: Einen Titel wünschen — oder dem Wunsch eines anderen zustimmen.

- Tippen im Suchfeld → sucht im Titelkatalog
- Klick auf das Abspielzeichen eines Treffers → spielt die Hörprobe
- Klick auf einen Katalogtreffer → legt den Wunsch an
- Klick auf das Herz bei einem Wunsch → gibt eine Stimme oder nimmt sie zurück

### DJ-Verwaltung

Zweck: Was die Gäste sich wünschen — und was davon gespielt wird.

- Umlegen eines der vier Schalter → speichert die Einstellung sofort
- Klick auf die Zusage bei einem Wunsch → markiert den Titel als gespielt
- Klick auf die Absage bei einem Wunsch → lehnt den Wunsch ab
- Klick auf das Zurücksetzen → leert die Wunschliste des Festtags
- Klick auf den Code-Knopf → zeigt den Code, über den Gäste zur Wunschseite kommen
- Klick auf „Gästeseite öffnen" → zeigt, was die Gäste sehen (führt zu: „Musikwünsche (Gästeseite)“)
- Klick auf den Monitor-Weg → öffnet die Anzeige für den Bildschirm neben der DJ-Kabine (führt zu: „Live-Monitor“)

### Event-Einstieg

Zweck: Entscheiden, welche der fünf Event-Oberflächen jemand zu sehen bekommt.

- Betreten des öffentlichen Eingangs bei zusammengesetzter Veranstaltung, ohne Anmeldung, oder über einen der vier Sonderwege → zeigt den immersiven öffentlichen Hub (führt zu: „Öffentlicher Event-Hub“)
- Betreten des öffentlichen Eingangs bei einer einfachen Veranstaltung, angemeldet → zeigt die schlanke Detailansicht im Vereinsgewand (führt zu: „Termin — die Ansicht im Vereinsgewand“)
- Betreten des Verwaltungseingangs mit Berechtigung, bei zusammengesetzter Veranstaltung → zeigt den Event-Planer (führt zu: „Event-Planer“)
- Betreten des Verwaltungseingangs mit Berechtigung, bei einfacher Veranstaltung → zeigt die schlanke Verwaltungsansicht (führt zu: „Termin verwalten“)
- Betreten des Verwaltungseingangs einer Kind-Veranstaltung → leitet zur Verwaltung des Elternteils um (führt zu: „Event-Einstieg“)
- Betreten des Verwaltungseingangs ohne Verwaltungsrecht, aber mit Helfer-Zugang → leitet zum Helfer-Hub um (führt zu: „Helfer-Hub“)
- Betreten eines geschützten Eingangs ohne Anmeldung, oder ohne Verwaltungsrecht und ohne Helfer-Zugang → leitet auf die öffentliche Seite um (führt zu: „Öffentlicher Event-Hub“)
- Betreten des Helfer-Eingangs → zeigt den Helfer-Hub (führt zu: „Helfer-Hub“)

### Helfer-Hub

Zweck: Was habe ich zu tun, wann, und wo?

- Klick auf einen der drei Abschnitte → zeigt dessen Inhalt
- Wahl einer Veranstaltung oder „alle" → schränkt Schichten und Aufgaben auf einen Festtag ein
- Wahl einer Phase im Aufgabenabschnitt → zeigt nur Aufgaben dieser Phase
- Klick auf den Weg zur öffentlichen Seite → verlässt den Helfer-Hub (führt zu: „Öffentlicher Event-Hub“)
- Klick auf den Weg zur Planung → öffnet die Verwaltung der Veranstaltung (führt zu: „Event-Einstieg“)

### Live-Monitor

Zweck: Eine Fläche, die niemand bedient: Sie läuft auf einem Beamer oder Fernseher und zeigt, was gerade passiert — Gästebeiträge, Live-Ticker und die Musikwarteschlange. Dunkler Grund, grosse Schrift, automatischer Wechsel.

- die Umschalter „Rotation" und „Grid" → wechselt zwischen einem grossen Beitrag und bis zu drei nebeneinander
- die Marken 1, 2, 3, 5, 10 hinter der Aufschrift „Letzte" → begrenzt, wie viele der neuesten Beiträge gezeigt werden
- das Vollbildsymbol rechts → schaltet den Browser in den Vollbildmodus und zurück

### Momente-Seite

Zweck: Ein Gast scannt einen Code am Tisch und will einen Moment teilen.

- Klick auf den Beitragsknopf — oben rechts oder schwebend → öffnet die Eingabe

### Öffentlicher Event-Hub

Zweck: Die Veranstaltung so zeigen, wie Gäste sie sehen sollen — im Gewand der Veranstaltung, nicht der Plattform.

- Klick auf einen Eintrag der Schiene → rollt zum Abschnitt
- Klick auf das Menüzeichen → öffnet die vollständige Abschnittsliste

### Offene Schichten

Zweck: Wo werden noch Leute gebraucht — und wie trage ich mich ein?

- Klick auf den Eintragen-Knopf einer Zeile → trägt die eigene Person für die Schicht ein

### Event-Planer

Zweck: Der Arbeitsplatz für ein Fest. Er legt sich als eigene Ebene über die Anwendung (position: fixed, ganzer Bildschirm) und hält drei Dinge zusammen: die Kopfleiste mit Zustand und Aussenwegen, die Hierarchiekarte für den Festtag, und darunter Schiene plus den gewählten Abschnitt.

- Knopf „Zurück zum Verein" → verlässt den Planer und kehrt in den Vereinsbereich zurück
- Knopf „Worker Hub" → verlässt den Planer und zeigt die Helferoberfläche (führt zu: „Helfer-Hub“)
- Knopf „Public-Vorschau" → öffnet die öffentliche Seite in einem neuen Fenster (führt zu: „Öffentlicher Event-Hub“)
- Knopf „Veröffentlichen" → setzt die Veranstaltung auf bestätigt — und bei einem mehrtägigen Elternteil zusätzlich alle Festtage, die noch Entwurf sind
- Knopf „Mit veröffentlichen" → setzt alle Entwurfs-Festtage auf bestätigt
- Lupensymbol rechts in der Kopfleiste → keine — der Knopf trägt keine Rückmeldung und tut nichts
- Glockensymbol rechts in der Kopfleiste → keine — wie die Lupe ohne Rückmeldung und ohne Beschriftung
- Kachel „Gesamtes Fest" in der Hierarchiekarte → hebt die Wahl des Festtags auf; die Abschnitte arbeiten danach auf dem Elternteil
- eine der Tageskacheln → setzt den Festtag; die Abschnitte arbeiten danach auf diesem Kind
- Knopf „Bereiche" über dem Inhalt → öffnet die Schiene als Schublade (führt zu: „Planer-Schiene“)
- Knopf „Zurück zu {Bereich}" → stellt Abschnitt, Festtag, Bereich und Unterbereich des vorigen Eintrags wieder her

### Planer — Teilnahme & Einladungen

Zweck: Wer sich angemeldet hat, wer eingeladen ist, wer noch antworten muss. Anmeldungen entstehen woanders (öffentlicher Auftritt); hier werden sie gesichtet, ihr Zustand geändert, ausgegeben — und Einladungen an Mitglieder verschickt.

- eine der vier Marken „Alle Tage", „Tag 1", „Tag 2", „Tag 3" → keine. Der gewählte Wert wird ausschliesslich zur Einfärbung gelesen; die Anmeldungsliste kennt ihn nicht
- Auswahlfeld mit vier Werten — Alle, Bestätigt, Abgesagt, Nur Einladungen → filtert die Tabelle
- Knopf „CSV-Export" → erzeugt eine Datei mit sechs Spalten aus der gefilterten Ansicht und lädt sie herunter
- Knopf „Mitglieder einladen" → öffnet den Dialog
- Knopf im Dialog → legt je Mitglied eine Einladung an, dazu je Abteilung, Gruppe und Organ einen Sammelauftrag; leert danach die Auswahl und schliesst den Dialog
- Aktionsschaltfläche an einer Anmeldezeile, dann Bestätigen oder Absagen → setzt den Zustand der Anmeldung
- Knopf „Externe einladen" / „Einladen - mehrere Tage" → keine. Der Knopf ist gesperrt

### Planer — Aufgaben

Zweck: Aufgaben eines Festes planen und ihren Stand steuern — in drei Ansichten (Tafel, Zeitstrahl, Kalender), gefiltert nach Festphase, zugeordnet zu Arbeitsorten und Menschen.

- Knopf „Aufgabe hinzufügen" → öffnet den Dialog, mit der gewählten Phase vorbelegt (in „Alle" und „Ohne Phase" bleibt sie leer)
- die Leiste unter dem Kopf → schaltet den sichtbaren Datenbereich um; auch den Ladeweg — mit Auswahl drei Abrufe (Aufgaben, Zuweisungen, Kontext), ohne Auswahl zwei je Arbeitsort plus den Kontext
- fünf Reiter — Alle, Vorbereitung, Live, Nachbereitung, Ohne Phase → filtert Tafel, Zeitstrahl, Kalender und drei der vier Kacheln
- drei Knöpfe — Board, Zeithorizont, Kalender → wechselt zwischen tafel, zeitleiste und kalender
- Titel oder Knopf „Details" an einer Karte, ein Eintrag auf dem Zeitstrahl, in einer Tagesgruppe oder im Kalender → ersetzt die ganze Fläche durch die Detailansicht („Aufgabe — Detailansicht“, eigene Spezifikation)
- Stiftsymbol an einer Karte → öffnet den Dialog mit den Werten dieser Aufgabe
- Papierkorb an einer Karte → löscht die Aufgabe sofort
- einer der zwei Statusknöpfe an einer Karte → setzt den Status
- „Erstellen" beziehungsweise „Speichern" → legt die Aufgabe an oder aktualisiert sie
- zwei Wege — einen Menschen aus der Schiene auf eine Karte ziehen und ablegen, oder den Knopf „Zuweisen" an der Karte → weist zu — und fügt den Menschen zugleich dem Arbeitsort hinzu, wenn er noch nicht dort war

### Planer — Bereiche

Zweck: Arbeitsorte und Gewerke eines Fests anlegen — und als Rahmen für die Arbeit an einem einzelnen Ort dienen.

- Knopf im Kopf → öffnet den Anlege-Dialog
- der Knopf im Schrittvorschlag → öffnet den Arbeitsplatz dieses Bereichs
- ein Auswahlfeld an der Karte; ein Klick auf ein Namenskürzel entfernt die Zuweisung wieder → weist einen Menschen diesem Arbeitsort zu beziehungsweise nimmt ihn heraus
- Stiftsymbol an einer Karte → öffnet den Dialog mit den Werten dieses Bereichs
- der Bestätigungsknopf im Dialog → legt den Bereich an oder aktualisiert ihn
- Kopiersymbol an einer Karte → öffnet den Kopier-Dialog, in dem Ziel-Festtage und die mitzukopierenden Inhalte gewählt werden
- der Bestätigungsknopf im Kopier-Dialog → legt den Bereich in allen gewählten Festtagen an und überträgt, was angehakt ist; ein gleichnamiger Bereich wird wiederverwendet statt doppelt angelegt
- Papierkorb an einer Karte → nach dem Bestätigen startet das Löschen im Hintergrund; es entfernt die Aufgaben, Zuweisungen, Anhänge und Dateien des Bereichs und archiviert ihn
- Bestätigen im Löschdialog → stösst einen Auftrag an, der den Bereich samt verknüpfter Daten im Hintergrund entfernt; war er gerade geöffnet, kehrt die Fläche zur Übersicht zurück

### Planer — Dashboard

Zweck: Der Einstieg: Was steht an, wie weit ist das Fest, und wo geht es weiter.

- ein Knopf an einer Empfehlung → springt in den genannten Abschnitt
- ein Knopf im Leitstand → springt in den betroffenen Abschnitt
- Knopf im leeren „Festtage im Blick" → springt in den Abschnitt Festtage
- eine Festtagszeile → wechselt auf diesen Festtag
- Knopf an der Kontakttafel → springt in den Abschnitt Kontakte
- ein Eintrag der Werkzeugliste → springt in den Abschnitt

### Planer — Design-Studio

Zweck: Der Auftritt eines Festes: Farben, Schriften, Abstände, Titelbild, Flyer, die Reihenfolge der Blöcke im öffentlichen Hub und seine Texte. Alles wirkt auf denselben öffentlichen Auftritt.

- Knopf „Auftritt speichern" im Kopf → legt den Auftritt an oder aktualisiert ihn
- Knopf „Public Preview" im Kopf → öffnet den öffentlichen Auftritt in einem neuen Tab
- einer der sechs Reiter → tauscht den Inhaltsbereich aus
- Feld „Stichwort" plus Knopf zum Hinzufügen → hängt ein Stichwort an; jedes erscheint als Marke mit Löschkreuz
- Änderung in einem der Farbfelder → jede Änderung wirkt sofort auf die Vorschau
- Auswahl in einem der sechs Felder → jede Änderung wirkt sofort auf die Vorschau
- Knopf zum Dateiwählen; angenommen werden .jsx .tsx .js .ts .css .html .json und reiner Text → liest Quelltext und zieht daraus Gestaltungsmerkmale — bis zu acht Farben (Hexwerte), die Schriften aus den Schriftangaben, dazu bis zu zwölf Signale aus CSS-Klassennamen und Komponentennamen
- Knopf im Reiter „Auftritt" → schlägt aus Stimmung und Stichworten einen Satz Farben und Formwerte vor
- Knopf im Reiter „Auftritt", danach der Löschdialog → entfernt den Auftritt
- eine der Stilvorgaben → bestimmt die Anmutung der erzeugten Bilder
- Knopf „Hochladen" an einer der beiden Karten → ersetzt das Bild durch eine eigene Datei
- Knopf an einer der beiden Karten → erzeugt das Bild aus Stimmung, Stichworten, Stilvorgabe und Zusatzwunsch
- Papierkorb an einer der beiden Karten → löscht das Bild
- eine der Phasen (vor dem Fest, live, danach) → zeigt die Reihenfolge für genau diese Phase
- einen Block an seinem Griff ziehen → ändert die Reihenfolge im öffentlichen Hub
- Schalter an einem Block → blendet ihn im öffentlichen Hub aus; sein Name erscheint durchgestrichen
- Knopf → stellt die Voreinstellung dieser Phase wieder her
- einer der Abschnittsreiter → wählt den Hub-Abschnitt, dessen Texte bearbeitet werden
- eine der vier Phasen — vor dem Fest, live, danach, immer → wählt, für welche Phase der Text gilt
- Knopf im Reiter „Public-Texte" → verwirft den eigenen Text für dieses Feld
- Umschalter Desktop / Mobil → ändert die Breite der Live-Vorschau

### Planer — Festtage

Zweck: Die einzelnen Tage eines mehrtägigen Fests anlegen, ihre Bereitschaft ablesen und von dort in die Arbeit springen.

- zwei Schaltflächen — „Einmal fürs Fest" und „Pro Festtag" → schreibt sofort am Gesamtfest, ohne Rückfrage
- vier Knöpfe je Karte — der vorgeschlagene nächste Schritt und die drei festen „Bereiche", „Ablauf", „Aufgaben" → wechselt auf diesen Festtag und öffnet dort den genannten Abschnitt
- Knopf im Kopf oder im Leerzustand → öffnet den Dialog mit vorgeschlagenen Zeiten — eine Stunde nach dem Ende des letzten Tages, dann acht Stunden lang; ohne vorherigen Tag ab dem Beginn des Fests
- Stiftsymbol an einer Karte → öffnet denselben Dialog mit den Werten dieses Tages
- „Hinzufügen" beziehungsweise „Speichern" → legt den Tag an oder aktualisiert ihn
- Papierkorb an einer Karte → löscht den Tag samt seiner Planung

### Planer — Gäste-Beiträge

Zweck: Beiträge, die Gäste am Fest einstellen, prüfen: freigeben oder ausblenden.

- vier anklickbare Marken — Alle, Zur Prüfung, Veröffentlicht, Ausgeblendet → schränkt die Liste ein; die Voreinstellung ist „Alle"
- Knopf „Freigeben" → gibt den Beitrag frei und holt die Familie nach
- Knopf „Ausblenden" an einem veröffentlichten Beitrag, „Ablehnen" an einem noch nicht veröffentlichten → dieselbe Aktion in beiden Fällen — nur die Beschriftung wechselt

### Planer — Galerie

Zweck: Bilder des Fests sammeln und je Bild entscheiden, ob es öffentlich erscheint — neue Bilder sind es ab dem Hochladen.

- Klick auf „Bilder hochladen“ im Kopf oder im Schrittvorschlag, auf „Bilder auswählen“ im Leerzustand oder Ablegen von Dateien auf dem Raster → Das Event wird frisch gelesen, dann werden die Bilder nacheinander in die Galerie geladen; bei einem öffentlichen, bestätigten Event sofort öffentlich, sonst oder bei unbekanntem Stand privat.
- Klick auf das Informationssymbol einer Kachel → Ein Dialog zeigt Name, Typ, Größe und die vollständige Dateikennung samt Knopf zum Kopieren.
- Klick auf das Augensymbol einer Kachel (Hinweis „Öffentlich — klicken, um privat zu schalten“ bzw. „Privat — klicken, um öffentlich zu schalten“) → Das eine Bild wird öffentlich bzw. privat; öffentlich heißt Public Hub, Galerie der Mitglieder in der App und Homepage-Galerie.
- Klick auf den Papierkorb einer Kachel → Das Bild wird aus der Galerie entfernt.
- Klick auf eine Kachel, deren Vorschau geladen ist → Das Bild erscheint groß auf durchsichtigem Grund mit einem Schließkreuz an der Ecke.

### Planer — Konfiguration

Zweck: Modus, Sichtbarkeit, Anmeldung und aktive Werkzeuge des Fests — jede Sektion mit eigenem Speichern-Knopf.

- der Speichern-Knopf dieser Karte → schreibt Titel, Zeitraum, Ort und Beschreibung
- der Speichern-Knopf dieser Karte → schreibt die Sichtbarkeit — unter Umgehung der Typprüfung
- der Speichern-Knopf dieser Karte → sendet Frist, Höchstzahl und die Begleitpersonen-Regel — die der Dienst verwirft. Die Meldung sagt trotzdem „gespeichert"
- der Speichern-Knopf dieser Karte → schreibt das Merkmalsprofil

### Planer — Ansprechpartner

Zweck: Wer beim Fest ansprechbar ist — mit Rolle, Telefon, E-Mail, Zuordnung zu einem Arbeitsort, einer Dringlichkeitsstufe, Sichtbarkeit und freien Notizen. Ein Kontakt kann an ein Vereinsmitglied gebunden sein; dann kommen Name und Erreichbarkeit von dort.

- Knopf „Ansprechpartner hinzufügen" im Kopfbereich → öffnet den Dialog ohne Vorbelegung
- die Leiste unter dem Kopf → schaltet den sichtbaren Datenbereich um — Kennzahlen, Block und Kartenraster folgen der Wahl
- Knopf an einer Gesamtfest-Karte → legt eine eigene Kopie dieses Kontakts für den Festtag an — mit Name, Rolle, Erreichbarkeit, Arbeitsort, Dringlichkeitsstufe und Sichtbarkeit
- Stiftsymbol an einer Kontaktkarte → öffnet den Dialog mit den Werten dieses Kontakts
- Papierkorb an einer Kontaktkarte → löscht den Kontakt
- jeder Anschlag im Feld „Rolle / Funktion" — ein Auswahlfeld mit zwanzig Vorschlägen und freier Eingabe → setzt die Dringlichkeitsstufe neu — Notfall bei Ersthelfer, Sanitäter, Sicherheitsdienst, Feuerwehr oder Polizei; Wichtig bei Festleitung, Verantwortlichen, Bereichs- leitung, Festbüro, Ordner, Hausmeister, Technik, Schicht-, Einlass-, Catering- oder Barleitung
- Bestätigen im Dialog → legt den Kontakt an oder aktualisiert ihn, samt Notizen

### Planer — Live-Regie

Zweck: Kurze Hinweise an Gäste senden, wichtige davon oben halten und den Verlauf der Durchführung sichern. Die Fläche heisst in der Oberfläche „Live-Regie", nicht „Live-Ticker" — der Abschnittsname in der Schiene lautet „Live-Ticker".

- Knopf „Moments-QR" → öffnet den Dialog „Moment teilen — QR-Code & Link" mit dem QR-Code, über den Gäste eigene Momente beitragen
- Knopf „Live-Monitor" → öffnet /club/<verein>/event/<fest>/monitor in einem neuen Tab
- Knopf „Splitscreen (TV)" → öffnet denselben Monitor mit ?layout=split in einem neuen Tab — Momente links, Musikwünsche rechts
- Knopf „Erneut versuchen" im Kanalzustand → setzt den Merker zurück; der Anlegeversuch läuft erneut
- Knopf „Bild" → keine. Der Knopf ist dauerhaft gesperrt und ohne Klickverhalten — eine angekündigte, nicht gebaute Funktion. Er sieht aus wie die anderen Bedienelemente daneben
- Knopf „Pinnen" / „Wird gepinnt" → merkt vor, dass die nächste Meldung angepinnt wird
- eine der Kennzeichnungs-Marken → setzt die Art der Meldung; die gewählte wird farbig gefüllt
- Knopf „Senden" → legt die Nachricht mit Kennzeichnung, Art „manual" und der Kennung des Kontexts an; war der Pin vorgemerkt, wird sie danach angepinnt
- Pin-Knopf an einer Meldung → pinnt an oder löst den Pin
- Papierkorb an einer Meldung → löscht die Meldung — ohne Rückfrage

### Planer — Musikwünsche

Zweck: Gäste wünschen sich Titel und stimmen darüber ab; hier wird die Warteschlange abgearbeitet und die Regeln dafür gesetzt.

- Knopf „DJ-Panel öffnen" → verlässt die Anwendung und öffnet die öffentliche Verwaltungsseite in einem neuen Fenster
- Knopf „QR-Code & Link" → öffnet einen Dialog mit QR-Code und Adresse für die Gäste
- Knopf „Playlist-Monitor" → verlässt die Anwendung und öffnet die Warteschlangen-Anzeige für einen eigenen Bildschirm
- Schalter „Musikwünsche aktivieren" → schaltet das Merkmal des Fests — und beim Einschalten zugleich die Funktion selbst, falls die noch aus war
- Schalter „Public-Seite anzeigen" → blendet die Seite ein oder aus, ohne das Merkmal zu ändern
- Schalter „Wünsche offen" → Ist er zu, können Gäste nichts Neues einreihen
- Schalter „Voting offen" → Ist er zu, bleibt die Reihenfolge sichtbar, aber Stimmen ändern sich nicht mehr
- Schalter „Explicit erlauben" → erlaubt als anstössig gekennzeichnete Titel beim Vorschlagen
- Plus und Minus an „Wünsche pro Gast" → begrenzt, wie viele offene Wünsche ein Gast gleichzeitig haben darf
- Plus und Minus an „Cooldown (Minuten)" → legt fest, wie lange ein gespielter Titel gesperrt bleibt (0 schaltet die Sperre ab)
- Knopf „Gespielt" an einer Zeile → nimmt den Titel aus der Warteschlange und trägt ihn unter „Bereits gespielt" ein — damit beginnt seine Wartezeit
- Knopf „Ablehnen" an einer Zeile → nimmt den Wunsch aus der Warteschlange

### Planer — News

Zweck: Mitteilungen an die Teilnehmer schreiben, anpinnen und im Verlauf behalten.

- Nadelsymbol an einer Karte → hebt die Mitteilung nach oben und markiert sie
- das Sendesymbol an der Karte, links neben der Nadel → macht den Entwurf zur veröffentlichten Mitteilung und setzt, falls noch keiner da ist, den Zeitpunkt auf jetzt
- Papierkorb an einer Karte → löscht die Mitteilung
- Knopf im Kopf, im Schrittvorschlag oder im Leerzustand → öffnet den Verfassen-Dialog — immer leer
- Knopf „KI-Assistent" (leerer Entwurf) oder „KI optimieren" (vorhandenen Text überarbeiten) → öffnet den Schreibassistenten; sein Ergebnis fliesst in Titel, Inhalt und gegebenenfalls ein Titelbild zurück
- der Bestätigungsknopf im Dialog → legt die Mitteilung an — als Entwurf oder veröffentlicht, je nach Schalter

### Planer — Programm

Zweck: Was wann und wo passiert — Programmpunkte je Arbeitsort, mit Zeiten, Bildern, Turnierbezug und Sponsoren.

- „Im Festtag bearbeiten" an einer Karte oder „Festtag Öffnen" im Ablaufblock → wechselt auf diesen Festtag und bleibt im Abschnitt Programm
- Knopf „Programmpunkt" im Kopf, oder „Ersten Programmpunkt anlegen" im Leerzustand → öffnet den Dialog ohne Vorbelegung
- die Leiste unter dem Kopf → schränkt Kacheln, Konflikterkennung und Ablauf auf einen Ort ein
- zwei Knöpfe — „Line-up" und „Liste" → wechselt zwischen zeitleiste und liste
- „Bild hochladen" für das Header-Visual, ebenso für den Flyer → legt die Datei ab und merkt sich ihre Kennung am Programmpunkt
- das Feld „Turnier referenzieren" → bindet den Programmpunkt an ein Turnier — und schreibt beim Speichern dessen Zuordnung zum Fest, Beginn und Ende dorthin zurück
- das Mehrfachfeld „Sponsoren" → verknüpft; legt dabei bei Bedarf eine Bereichs-Zuordnung an
- Stiftsymbol an einer Karte → öffnet den Dialog mit den Werten dieses Punkts
- „Erstellen" beziehungsweise „Speichern" → legt an oder aktualisiert — und bis zu zwei weitere Schreibvorgänge: die Sponsoren-Zuordnung, danach das Turnier
- Papierkorb an einer Karte → löscht den Punkt sofort

### Planer — Ressourcen

Zweck: Räume und Gebäude aus dem Vereinsbestand für das Fest reservieren und Arbeitsorten zuordnen.

- Knopf „Ressource verknüpfen" im Kopf → öffnet den Dialog, mit dem gewählten Arbeitsort vorbelegt
- die Leiste unter dem Kopf → schränkt Kacheln, Schrittvorschlag und Liste auf einen Ort ein
- Knopf „Verknüpfen" → legt die Verknüpfung an — ohne den gewählten Bereich
- Papierkorb an einer Zeile → entfernt die Verknüpfung sofort

### Planer — Einsatzplanung

Zweck: Einsatzfenster je Arbeitsort planen und Menschen darauf verteilen. Die Fläche heisst in der Oberfläche „Wer arbeitet wann wo?"; der Abschnittsname in der Schiene lautet „Schichtplan".

- Knopf „Als PDF teilen", danach eine von zwei Formen — „Als Tabelle" oder „Als Zeitstrahl" → erzeugt das Dokument in der gewählten Form
- Knopf „Schicht hinzufügen" → öffnet den Dialog ohne Vorbelegung
- die Arbeitsort-Leiste unter dem Kopf → schränkt die Anzeige auf einen Arbeitsort ein
- Knopf in der Kopfzeile eines Arbeitsorts → öffnet den Dialog mit diesem Arbeitsort vorbelegt
- zwei Wege — einen Menschen aus der Liste auf die Schicht ziehen und ablegen, oder ihn im Auswahlfeld der Schichtzeile wählen → weist ihn dieser Schicht zu
- Löschkreuz an der Marke eines zugewiesenen Menschen → nimmt die Zuweisung zurück
- Bestätigen im Dialog → legt die Schicht an oder aktualisiert sie
- Stiftsymbol an einer Schichtzeile → öffnet den Dialog mit den Werten dieser Schicht
- Papierkorb an einer Schichtzeile → löscht die Schicht

### Planer-Schiene

Zweck: Die linke Leiste des Planers. Sie zeigt, wo man ist, in welcher Phase das Fest steckt, und führt zu den 21 Abschnitten.

- ein Eintrag der Liste → öffnet diesen Abschnitt; die Schiene bleibt stehen
- Symbolknopf oben in der Schiene → wechselt zwischen 280 und 64 Pixel Breite
- Fusszeile „Zurück zum Verein" (aufgeklappt) beziehungsweise ein Pfeilsymbol unten (eingeklappt) → verlässt den Planer und kehrt in den Vereinsbereich zurück
- Fusszeile „Hilfe & Tipps" → öffnet die Hilfe
- Fusszeile „Impressum", unter „Zurück zum Verein" und „Hilfe & Tipps", in derselben Form → verlässt den Planer und öffnet das Impressum
- Fusszeile „Feedback senden", unter „Impressum" → öffnet das Feedback-Fenster der Anwendung, vorbelegt mit der aktuellen Adresse; der Planer bleibt stehen

### Planer — Speisekarte

Zweck: Speisekarten des Vereins einem Fest zuordnen — und auf Arbeitsort-Ebene ihre Gerichte bearbeiten.

- der anklickbare Hinweisstreifen „Speisekarten pflegen" → verlässt die Anwendung und öffnet den Versorgungsbereich des Vereins in einem neuen Fenster
- Knopf „Speisekarte hinzufügen" im Kopf oder im Leerzustand → öffnet den Dialog
- der Bestätigungsknopf im Dialog → weist die gewählte Karte zu — oder legt eine neue an und weist sie zu
- Knopf „Vollständige Karte ansehen" über jeder Karte → öffnet die öffentliche Ansicht der Karte — mit Vereinslogo, ihrer Gestaltung und dem QR-Code
- Stiftsymbol an einem Gericht → öffnet den Dialog „Eintrag bearbeiten“ für das Gericht
- Papierkorb an einer Karte → nimmt die Zuweisung zurück

### Planer — Sponsoren

Zweck: Sponsoren aus dem Vereinsbestand dem Fest zuordnen, ihnen eine Stufe geben — und aus den Sponsoring-Angeboten des Vereins sammelweise übernehmen.

- Knopf „Sponsor hinzufügen" im Kopf oder im Schrittvorschlag → öffnet den Dialog mit der Stufe „Partner" vorbelegt
- die Leiste unter dem Kopf → schränkt Kacheln, Schrittvorschlag und Liste auf einen Ort ein
- Knopf „Übernehmen" im Panel → legt für jeden Sponsor mit aktivem Angebot eine Verknüpfung an, mit der Stufe des Angebots; vorhandene bleiben
- der Bestätigungsknopf im Dialog → legt die Verknüpfung an
- Löschsymbol an einer Sponsorenkarte → nimmt die Zuordnung zurück

### Planer — Stammdaten

Zweck: Titel, Zeitraum, Ort, Beschreibung, Status und Sichtbarkeit — und, ganz unten, das Löschen der Veranstaltung.

- jede Eingabe in einem Textfeld → merkt die Änderung vor, ohne zu speichern
- das Verlassen eines Textfelds → schreibt die vorgemerkten Änderungen
- das Feld „Status" → schreibt sofort, nicht erst beim Verlassen
- das Feld „Sichtbarkeit" → schreibt sofort
- Knopf „Veranstaltung löschen" beziehungsweise „Tag löschen" → stösst einen Auftrag an; das Löschen selbst passiert danach im Hintergrund

### Planer — Turniere

Zweck: Turnierserien und ihre Ausführungen mit einem Fest verknüpfen — und von dort aus in den Turnier-Hub wechseln, wo sie tatsächlich verwaltet werden.

- Knopf „Tournament Hub" im Kopf → verlässt den Planer und öffnet den Turnierbereich des Vereins
- Knopf „Serie erstellen" im Kopf → verlässt den Planer und öffnet das Anlegen einer Serie, mit diesem Fest vorbelegt
- das Feld „Turnierserie" → merkt die gewählte Serie zum Verknüpfen vor; der Knopf zum Verknüpfen wird aktiv
- Knopf „Aufnehmen" → verknüpft die Serie mit dem Fest — und alle ihre noch unverknüpften Ausführungen gleich mit — und schaltet den Turnier-Abschnitt des Fests ein
- das Feld „Festtag" → merkt den gewählten Festtag zum Öffnen vor
- Knopf „Festtag öffnen" → wechselt auf diesen Festtag, bleibt im Planer
- Knopf „Turnier in Festtag erstellen" → verlässt den Planer und öffnet das Anlegen einer Serie, mit dem gewählten Festtag vorbelegt
- Knopf „Programmpunkt" an einer Ausführung → legt einen Programmpunkt an — im Standard-Arbeitsort, und wenn es keinen gibt, im ersten beliebigen — und schreibt Zuordnung, Beginn und Ende ins Turnier zurück
- Knopf „Kopplung entfernen" → löst die Ausführung vom Fest
- Knopf „Planner" an einer Serienzeile → verlässt den Planer und öffnet die Serienplanung
- Knopf „Public" an einer Ausführung → verlässt den Planer und öffnet die öffentliche Ansicht dieser Ausführung
- Knopf „Verwalten" an einer Ausführung → verlässt den Planer und öffnet die Turnierverwaltung

### Schichtplan (Helferansicht)

Zweck: Wer arbeitet wann und wo — und wo ist noch Platz für mich?

- Tippen im Suchfeld → zeigt nur passende Schichten
- Umlegen des Schalters „nur meine" → zeigt nur die eigenen Schichten
- Klick auf den Eintragen-Knopf einer Schicht → trägt die eigene Person ein
- Klick auf den Austragen-Knopf einer eigenen Schicht → nimmt die eigene Zuweisung zurück
- Wahl einer Ausgabeform — Tabelle oder Zeitschiene → erzeugt ein Dokument des Plans

<!-- /gen:docs web-app -->

## Befehle und Actions

<!-- gen:docs befehle -->

**event**

- `cai.event.01.list` — list (lesen) · Scopes: `event.read`
- `cai.event.02.show` — show (lesen) · Scopes: `event.read`
- `cai.event.03.create` — create (ändern) · Scopes: `event.write`
- `cai.event.04.update` — update (ändern) · Scopes: `event.write`
- `cai.event.05.publish` — publish (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.event.06.delete` — delete (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.event.07.template_list_create_clone_instantiate` — list, create, clone, instantiate (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.event.08.series_list_show_create_materialize_promote_recurring_promote_yearly_n` — list, show, create, update, delete, materialize, materialize_next, promote_recurring, promote_yearly, assign_series (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.09.area_list_add_show_update_delete_bulk_copy` — list, add, show, update, delete, bulk, copy, hours_show, hours_set, days_show, day_set, hours_day_set (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.10.assignment_list_add_remove_clear` — list, add, remove, clear (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.11.lead_list_add_update_delete` — list, add, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.12.area_note_list_add_update_delete` — list, add, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.13.program_list_add_update_delete_reorder` — list, add, update, delete, reorder (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.14.contact_list_add_update_delete` — list, add, update, delete, dienstnummer (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.15.resource_list_add_set_remove_link_show_link_update_link_delete_usage_u` — list, add, set, remove, link_show, link_update, link_delete, usage, usage_batch (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.16.attachment_list_show_add_update_delete` — list, show, add, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.17.tag_category_and_assignment_workflows` — category_list, category_show, category_add, category_update, category_delete, tag_list, tag_show, tag_add, tag_update, tag_delete, assigned, assignment_list, assign, unassign, clear (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.18.sponsor_and_sponsor_program_workflows` — link_list, link_add, link_delete, link_update, tier_list, tier_add, tier_update, tier_delete, tier_sync, program_by_sponsor, program_by_item, program_add, program_delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.19.invitation_and_club_invitation_workflows` — member_mine, member_list, member_show, member_add, member_add_groups, member_add_departments, member_add_org_groups, member_update, member_status, member_delete, member_notified, club_list, club_attending, club_incoming, club_accepted, club_show, club_add, club_external, club_self_join, club_update, club_respond, club_delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.20.registration_list_add_stats_show_update_adjust_delete_aggregate` — list, add, stats, show, update, adjust, delete, aggregate (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.22.design_theme_and_asset_workflows` — theme_show, theme_set, theme_delete, asset_list, asset_upload, asset_delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`, `files.import`, `files.write`
- `cai.event.23.copy_set_reset` — keys, list, set, reset (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.24.dj_settings_and_request_workflows` — settings, requests, settings_set, request_status, reset (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.25.external_sync_workflows` — list, add, show, update, delete, matches, run, stats, provider_run (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.26.instance_previous_next_compare_clone_next` — previous, next, compare, clone_next (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.event.27.child_list_create_invitation_summary` — list, create, invitation_summary (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.event.28.menu_list_assign_unassign` — list, assign, unassign, sold_out, day_rule, day_rule_reset, day_rule_show (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.29.guest_club_list_invite_resend_update_cancel_respond` — list, invite, enter, resend, update, cancel, respond, mine, withdraw, capabilities, lock_code, view_codes_summary, revoke_view_codes, link_requests, link_request_decide, guest_settings_get, guest_settings_set, guest_program_get, guest_program_set, guest_surroundings_get, guest_surroundings_set, guest_surroundings_delete (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
- `cai.event.30.parade_get_set_export` — get, set, export (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.31.festival_kinds_profile_template_apply` — kinds, profile, profile_set, template_apply (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.32.meal_get_set_orders_summary_export_order` — get, set, orders, summary, export, order, host_order, menu_search, allergen_release, shopping_preview, shopping_generate, shopping_get, shopping_check (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
- `cai.event.33.own_group_get_set` — get, set (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.34.table_suggest_confirm` — suggest, confirm, release (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.35.page_scaffold` — show, set, mode, delete, preview, preview_revoke, menu_template_show, menu_template_set, menu_template_delete, theme_take_over (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
- `cai.event.36.feed_list_post_moderation_approve_reject` — list, post, edit, moderation, approve, reject, leinwand, report_decide (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
- `cai.event.37.feed_image_upload` — upload (ändern) · Scopes: `event.write`, `files.import`, `files.write`
- `cai.event.38.public_anchor_sources` — areas, area, area_hours, program, sponsor_links, festival_days, festival, news, news_article, moments, menus, live (lesen) · Scopes: `event.read`
- `cai.event.39.festival_requests` — list, status, take_over, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.40.festival_roles` — get, set (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.41.festival_overview` — festival_overview, einsatz_kontakte (lesen) · Scopes: `event.read`
- `cai.event.42.festival_role_types` — get, set, suggestions, templates_get, templates_set (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.43.live_pause` — get, set (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.44.area_merge` — status, dry_run, run, rollback, compare (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.event.45.event_delete` — preview (ändern) · Scopes: `event.write`
- `cai.event.46.announce` — announce, list, mine (ändern mit Bestätigung, lesen) · Scopes: `event.write`, `event.read`
- `cai.event.47.supply_requests` — list, mine, report, uebernehmen, gebracht, zurueckgeben (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.event.48.festival_setup` — festival_setup (lesen) · Scopes: `event.read`
- `cai.event.49.festival_setup_set` — eingerichtet, uebersprungen (ändern mit Bestätigung, ändern) · Scopes: `event.write`
- `cai.event.50.festival_lead` — get, set (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.event.51.public_address` — show, check, set, delete, release_former_path, release_former_subpage (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
- `cai.event.52.studio_publication_list` — list (lesen) · Scopes: `event.read`
- `cai.event.53.studio_publication_show` — show (lesen) · Scopes: `event.read`
- `cai.event.54.studio_publication_preview` — preview (ändern) · Scopes: `event.write`
- `cai.event.55.studio_publication_confirm` — confirm (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.event.56.studio_publication_reject` — reject (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.event.57.studio_publication_withdraw` — withdraw (ändern mit Bestätigung) · Scopes: `event.write`
- Felder und Werte: `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"event"}'` (`club_id` setzt die Anmeldung — nie in `--input`)

**plan**

- `cai.plan.01.list` — list (lesen) · Scopes: `event.read`
- `cai.plan.02.show` — show (lesen) · Scopes: `event.read`
- `cai.plan.03.create` — create (ändern) · Scopes: `event.write`
- `cai.plan.04.update` — update (ändern) · Scopes: `event.write`
- `cai.plan.05.delete` — delete (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.plan.06.zone_list_create_update_delete_link_unlink` — list, create, update, delete, link, unlink (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.plan.07.table_create_duplicate_update_delete` — create, duplicate, update, delete (ändern, ändern mit Bestätigung) · Scopes: `event.write`
- `cai.plan.08.marker_create_update_delete` — create, update, delete (ändern, ändern mit Bestätigung) · Scopes: `event.write`
- `cai.plan.09.guest_list_add_update_delete` — list, add, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.plan.10.detail` — create (ändern) · Scopes: `event.write`
- `cai.plan.11.export` — export (lesen) · Scopes: `files.export`, `event.read`
- `cai.plan.12.illustrate` — illustrate (lesen) · Scopes: `files.export`, `event.read`
- `cai.plan.13.compose` — compose (lesen) · Scopes: `files.export`, `event.read`
- `cai.plan.14.model` — show, set, remove, public_map (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.plan.15.layout` — show, lock, unlock, pin, keep_clear (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.plan.16.surroundings` — show, set, remove (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.plan.17.surfaces` — show, set (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
<!-- /gen:docs -->

## Fehler

- `AUTH_REQUIRED` — deine Anmeldung ist abgelaufen oder fehlt, bevor eine Event- oder Plan-Action läuft. Siehe `comvenio help fehler AUTH_REQUIRED`.
- `SCOPE_REQUIRED` — die Anmeldung trägt nicht den nötigen Scope für diese Action. Siehe `comvenio help fehler SCOPE_REQUIRED`.
- `PERMISSION_DENIED` — deine Rolle im Verein erlaubt zum Beispiel `create_events` oder `manage_events` nicht. Siehe `comvenio help fehler PERMISSION_DENIED`.
- `NOT_FOUND` — Event, Bereich, Vorlage, Serie oder Plan existiert nicht oder ist für dich nicht sichtbar. Siehe `comvenio help fehler NOT_FOUND`.
- `VALIDATION_FAILED` — ein Pflichtfeld fehlt oder hat das falsche Format in der Eingabe. Siehe `comvenio help fehler VALIDATION_FAILED`.
- `CONFLICT` — ein Bereich, eine Ressource oder ein Termin lässt die Aktion im aktuellen Zustand nicht zu. Siehe `comvenio help fehler CONFLICT`.
- `CONFIRMATION_REQUIRED` — eine kritische Action wie das Löschen eines Bereichs braucht zuerst `comvenio action confirm` mit der Vorschau. Siehe `comvenio help fehler CONFIRMATION_REQUIRED`.
- `OUTCOME_UNKNOWN` — eine schreibende Action hat nach der Bestätigung nicht rechtzeitig geantwortet; Stand prüfen statt wiederholen. Siehe `comvenio help fehler OUTCOME_UNKNOWN`.
- `USAGE_ERROR` — auch, wenn ein Befehl aufgerufen wird, den es im CLI nicht mehr gibt; `comvenio action list` zeigt die passende Action. Siehe `comvenio help fehler USAGE_ERROR`.
