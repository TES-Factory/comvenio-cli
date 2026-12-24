---
id: turnier-ansicht
kategorie: thema
domaenen: [tournament]
stichwoerter: [turnier, ansicht, öffentlich, sichtbarkeit, kurzadresse, ticker, chronik, serie, namen, datenschutz, anonymisieren, video, verdeckte Ergebnisse, Siegerehrung, Aufdecken]
---

# Turnier-Ansicht (Sichtbarkeit, Namen, Kurzadresse, Ticker)

## Wozu

Ein Verein zeigt seine Turniere und Serien nach außen: im Verein, für alle oder nur für die
Leitung. Die Ansicht zeigt Tische, Rangliste, Ticker, die Chronik einer Serie mit Titeln und
Rekorden. Wer wie genannt wird, stellt der Verein ein: Standard ist die Startnummer („Paar 7“),
Namen erscheinen erst nach bewusstem Einschalten. Jede Person kann ihrem Namen jederzeit
widersprechen, auch rückwirkend.

## Voraussetzungen und Rechte

- Anmeldung mit `comvenio login`. Lesen der Ansicht mit `event.read`, Einstellen mit `event.write`.
- Einstellen dürfen Vereinsrollen mit dem Recht, Turniere zu verwalten.
- Die Ansicht selbst liest jede angemeldete Person; was sie sieht, hängt von ihrer Stufe ab:
  Leitung, Vereinsmitglied (Leserecht im Verein oder Spielende des Turniers) oder öffentlich.

## Abläufe

### Serie einstellen

1. Aktuelle Fassung lesen: `cai.turnier.02.series` mit `operation: show` (Feld `version`).
2. Ändern mit `operation: update`, `version` und `changes`:
   - `visibility`: `admins`, `members` oder `public`;
   - `names_retention`: wie lange Namen nach dem Turnierende erscheinen, getrennt für die Sieger
     (`winners`, Platz 1–3) und den Rest (`others`), in Jahren von 0 bis 20, `null` für unbegrenzt;
   - `appearance`: `club` (Vereinsfarben) oder `sport` (Atmosphäre der Sportart);
   - `slug`: Kurzname für die Kurzadresse, etwa `preiswatten`.

### Turnier zeigen und Namen einschalten

1. `cai.turnier.03.tournament`, `operation: update`, `expected_version` aus `show`, `changes.visibility` auf `members` oder
   `public`. Damit bekommt das Turnier in seiner Serie einen dauerhaften Pfad wie `2026`.
2. Namen zeigen: `changes.public_names: names` zusammen mit `names_informed: true`. Damit bestätigt
   die Leitung, dass alle Eingetragenen informiert sind. Bei Turnieren mit Minderjährigen bleiben
   die Startnummern.
3. Werden danach weitere Einträge angelegt oder umbenannt, gehören `informed: true` und `notice: 2` dazu
   (`cai.turnier.04.entries`).
4. Video: `changes.video` mit `provider` (`youtube` oder `vimeo`) und der Kennung des Videos.
   Die Seite lädt das Video erst nach einem Klick.

### Ergebnisse verdecken und Plätze aufdecken

Die Turnierleitung entscheidet für die gesamte Ausgabe einschließlich aller Nebenwettbewerbe.
Prüfe mit `cai.turnier.01.presets`, ob unter `capabilities.results_visibility` sowohl
`supported` als auch `enabled` auf `true` stehen. Dann startet neues Watten standardmäßig verdeckt,
Tennis und Fußball offen. Das gilt auch für eine Kopie mit `copy_from`. Bestehende Turniere
ohne diese Angaben bleiben offen. Verwende denselben `request_key` nur für einen unveränderten Auftrag.

Bei `cai.turnier.03.tournament` stehen `results_hidden` und `reveal_mode` beim Anlegen neben
`preset`, beim Vorbereiten unter `changes`. Vor dem ersten Start kannst du die Verdeckung
mit `true` ein- und mit `false` ausschalten. Weggelassene Einstellungen bleiben beim Ändern erhalten.
Bei der Vorgabe `manual` bleibt die Wertung nach Abschluss verdeckt. Mit `on_finish` gibt der erfolgreiche
Abschluss alle Ergebnisse frei. Ein Abbruch gibt nichts frei.

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"create","title":"Preiswatten","preset":"preiswatten","results_hidden":true,"reveal_mode":"manual"}' --json
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<Turnier>","changes":{"reveal_mode":"on_finish"}}' --json
```

**K.-o.** Reines K.-o. erfordert eine offene Ausgabe. Bei Gruppen mit anschließender K.-o.-Runde
öffnet bereits die erste ergebnisabhängige Besetzung des Baums die ganze Wertung. Das kann
schon beim Bestätigen des letzten Gruppenspiels passieren.

### Siegerehrung Schritt für Schritt

1. Lies das Turnier mit `cai.turnier.03.tournament` und `show`. Für `finish` und `reset` brauchst du
   `reveal_run`. Nach Abschluss mit Endplätzen beginnt die Ehrung beim Wartebild, auch bei offener Wertung.
   Die Leitung sieht unter `ceremony.ceremony_steps` die ganze Bildfolge. Für den kurzen Steuerstand
   verwende `ceremony_control`. Ohne Steuerrecht erhältst du nur `can_control_ceremony: false`.
2. Prüfe `capabilities.ceremony` in `cai.turnier.01.presets` und `ceremony_mode` in
   `cai.turnier.16.view` mit `tournament`. Bildwechsel erfordern `supported` und `enabled` auf
   `true` und den Modus `active`. Die öffentliche Bildfolge endet beim aktuellen Bild.
3. Übernimm für jeden Auftrag mit `cai.turnier.05.control` aus `ceremony` die `run_id` und die
   angezeigte `display_version` als `expected_version`. Wähle je Absicht eine neue UUID als
   `request_id`. Die Versionen unten sind Beispiele. Prüfe die Wirkung, bestätige mit
   `comvenio action confirm` und den angezeigten Angaben und lies vor dem nächsten Schritt neu.

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"show","tournament_id":"<ID>"}' --json
comvenio action call cai.turnier.03.tournament --input '{"operation":"ceremony_control","tournament_id":"<ID>"}' --json
comvenio action call cai.turnier.16.view --input '{"operation":"tournament","tournament_id":"<ID>"}' --json
comvenio action call cai.turnier.05.control --input '{"operation":"ceremony_start","tournament_id":"<ID>","run_id":"<run>","expected_version":1,"request_id":"<UUID>"}' --json
comvenio action call cai.turnier.05.control --input '{"operation":"ceremony_display","direction":"next","tournament_id":"<ID>","run_id":"<run>","expected_version":2,"request_id":"<UUID>"}' --json
```

| Aktion | Wirkung |
|---|---|
| `ceremony_start` | Zeigt ab Bild 0 alle Plätze hinter den ersten drei gemeinsam. Bei Verdeckung sperrt schon eine leere Liste das Zurücksetzen. |
| `ceremony_display` | `next` zeigt zuerst die Fragezeichen und dann jeden belegten Podiumsplatz. Gleichstände erscheinen gemeinsam. `previous` geht ein Bild zurück. Veröffentlichte Plätze bleiben sichtbar. |
| `reveal_step` | Mit `direction: "next"` bei Bild 0 starten, sonst ein Bild weiter. |
| `ceremony_show_all` | **Podium zeigen** springt zum Schlussbild und deckt alle Plätze dauerhaft auf. Verdeckte Spielstände bleiben verdeckt. |
| `reveal` | **Alles freigeben** veröffentlicht alle Ergebnisse endgültig und lässt das Bild stehen. Das geht schon während des Turniers und ohne Endplätze. Nach einer Teilfreigabe wird das Zurücksetzen damit wieder möglich. |

Bei offener Wertung ändern Bildbefehle nur die Anzeige. In der Pause (`paused`) bleibt bei bestätigter
Unterstützung die versionierte Vollfreigabe möglich. Nur im bisherigen Modus `legacy` verwendest du
`reveal_run` mit `reveal` oder mit `reveal_step` und dem nächsten Zahlenziel `step`. Mische die Formen nie.
Fehlt die Antwort, lies zuerst neu und wiederhole höchstens den identischen Auftrag.
`changed: false` bedeutet, dass sich nichts geändert hat. Bei Konflikten neu lesen und erneut bestätigen.
Ein Reset wechselt den Lauf. Die abgeschlossene Ausgabe zählt für die Serie, sobald die Wertung offen ist.

**Was sichtbar ist** hängt vom Stand und der Rolle ab.

- Bei `hidden` und `partial` zeigt `cai.turnier.12.play` auch der Leitung nur die persönliche
  Ansicht. Eigene Spiele enthalten beide Seiten. `my_points` zeigt Punkte aus gespielten
  Begegnungen je Start und Wettbewerb, ohne Freilos oder Pause. Null Punkte sind `0`,
  ohne Punktewertung steht dort `null`. Das reine Ergebnisrecht öffnet keine fremden Spiele.
- `cai.turnier.16.view` mit `tournament` zeigt bei `partial` die bisher aufgedeckten Plätze
  in `revealed_places` ab `revealed_from_rank`. Die Tabelle bleibt leer. Ticker, Tipps,
  Reaktionen und Jubel pausieren. Die Anzeige lädt keine fehlenden Werte nach.
- Bei `open` gelten die üblichen Freigaben für Namen, Tabellen und Plan. Lies den Ticker ab 0 neu.

### Tennis und Fußball am Turniertag

Die Leitung liest mit `cai.turnier.03.tournament` und `show` die Einstellungen der Ausgabe
(Scope `event.read`). Beim Anlegen mit `create` stehen die Felder neben `preset`, beim Ändern
mit `update` in `changes` (Scope `event.write`). Weggelassene Felder bleiben beim Ändern erhalten.

> Auch ohne Namen können Startnummer, Platz und Uhrzeit Personen erkennbar machen, besonders in kleinen Jugendgruppen. Wählt für dieses Turnier getrennt, welche Tabellenzahlen und Spielzeiten mit Platz ihr zeigt und wie lange Namen sichtbar bleiben.

- `public_table_stats` gibt die Tabellenzahlen frei, `public_day_plan` zeigt Platz und Spielzeiten.
  Beide Schalter stehen bei neuen Turnieren auf `true`. Bei `false` bleiben Rang und Spielstufe sichtbar.
- `names_retention` regelt die Namensfrist für Platz 1 bis 3 (`winners`) und die übrigen Plätze
  (`others`) getrennt. Jeweils 0 bis 20 Jahre ab Abschluss oder `null` für unbefristet.
  `"names_retention":null` entfernt die Abweichung von der Serie. Bei Jugend und ungeklärter
  Altersklasse bleiben Namen verborgen.
- `auto_assign_places` ist bei neuen Turnieren aktiv. Abschalten erhält vergebene Plätze.
  `match_duration_minutes` schätzt ein Spiel auf 1 bis 480 Minuten oder lässt die Dauer mit
  `null` offen. `break_minutes` erlaubt 0 bis 180 Minuten Wechselpause. Diese drei Vorgaben
  sind bis zum Abschluss oder Abbruch änderbar.

Für den Tagesplan liest die Leitung `cai.turnier.15.matches` mit `list` und `tournament_id`
(Scope `event.read`). `queue_pos` zählt ab 1 je Platz. `planned_at` ist der Sollbeginn,
`expected_at` der erwartete Beginn. Bei `delay_minutes` bedeutet 0 weniger als eine Minute
Verzug, `null` bedeutet unbekannt. Mit `patch` und `match_id` setzt die Leitung in `changes`
einen anderen `place_id` oder einen festen Beginn `starts_at`. `"starts_at":null` hebt ihn auf.

Zum Fortschreiben nach jeder Verbindung neu lesen. Bei vorhandenem `live` dessen `run` und
`version` übernehmen. Nur bei `live: null` mit `live_run` beginnt dieser Lauf bei Version 0.
Ohne verlässliches Wertepaar nur lesen. `result_version` gehört zum Ergebnis.
Für `live` und `patch` braucht die Leitung `event.write`.

Zum Zurücksetzen nur `operation: live`, `match_id`, `run`, `version` und `confirm: true`
senden und die Vorschau mit `comvenio action confirm` bestätigen. Der neue Lauf beginnt bei
Version 0. Bei `live_version_conflict` den Entwurf mit `current` vergleichen und bewusst neu entscheiden.

### Widerspruch und Anonymisieren

- Eigener Widerspruch: `cai.turnier.11.registration`, `operation: hide_name`, `hide: true`. Er gilt
  für alle eigenen Einträge im Turnier; der Partner kann ihn nicht aufheben.
- Für Gäste liest die Leitung `cai.turnier.11.registration` mit `guest_cases`. Ordne gleichnamige Personen über den jeweiligen Vorgang zu. Sende nach Prüfung `guest_change` mit `tournament_id`, `expected_version`, `guest_ref` und genau einer Änderung. `display_name` berichtigt den Namen, `blocked` setzt die vorsorgliche Sperre, `objected` hält einen Widerspruch fest. Eine Rücknahme erfordert eine geprüfte Erklärung. `withdraw:true` meldet vor dem Start ab und kann das ganze Paar betreffen. `erase:true` entfernt Personendaten endgültig. Vorher offene Anmeldungen klären. Prüfe die Vorschau und bestätige mit `comvenio action confirm`.
- Die gemeinsame Sperre `changes.hidden_by_manager` über `cai.turnier.04.entries` mit `update` und Ausgabeversion gilt unabhängig davon. Jede wirksame Sperre schützt das ganze Paar.
- Anonymisieren eines beendeten oder abgesagten Watten-Turniers: `cai.turnier.03.tournament`,
  `operation: anonymize`, `confirm_title` mit dem genauen Titel. Das lässt sich nicht rückgängig
  machen. Welche Turniere dafür fällig sind, zeigt `cai.turnier.02.series`, `show`, im Feld
  `anonymize_due`.

### Ansicht lesen

`cai.turnier.16.view` mit `tournament`, `ticker` (`after`, `limit`), `series` oder `resolve`
(`slug`, optional `edition`).

Bei offenen Ergebnissen zeigt `tournament` für Tennis und Fußball unter `core.competitions` je Wettbewerb die Spiele
(`matches`, mit `ref` und `stage`), Gruppentabellen (`groups[].table`), Rangliste (`standings`)
und das vollständige Podium (`podium`). `rank` und `rank_to` begrenzen geteilte Plätze.
`reached` nennt die erreichte Stufe, `prev_rank` den vergleichbaren früheren Rang.
`ranking` nennt die Kriterien in Reihenfolge. `points: null` bedeutet keine Punktewertung.
Für die öffentliche Anzeige nur die gelieferten Angaben verwenden.

### Mitmachen: Spielerkarte, Reaktion, Tipp

- `cai.turnier.16.view` mit `operation: player_card` zeigt die eigene Karte im Verein: Teilnahmen,
  Plätze, Titel (nur endgültiger Rang 1), Abzeichen und den direkten Vergleich. Es zählen nur
  Turniere, die du sehen darfst; Partner und andere Personen stehen nie darin.
- `operation: react` mit `tournament_id`, `seq` (Eintrag im Ticker) und `reaction` (`applaus`,
  `staunen`, `lachen` oder `null` zum Zurücknehmen). Auf Regelverstöße und Strafen gibt es keine
  Reaktion; höchstens 30 Änderungen je Minute.
- `operation: tip` mit `tournament_id` und `start_no`: dein Tipp auf den Turniersieger, bis der
  letzte Durchgang ausgelost ist. Ein Tipp kostet nichts und bringt keinen Gewinn; öffentlich sind
  nur Zahlen.
- Nach jeder Auslosung erinnert Comvenio die Spielenden an ihren Tisch (Thema „Turnier: dein Tisch
  im neuen Durchgang“). Die Turnierleitung schaltet das je Turnier mit
  `frame_settings.reminders: false` ab, auch im laufenden Turnier.

## Beispiele

```bash
comvenio action call cai.turnier.02.series --input '{"operation":"update","series_id":"<series-id>","version":3,"changes":{"visibility":"public","slug":"preiswatten","names_retention":{"winners":null,"others":2}}}'
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament-id>","expected_version":7,"changes":{"visibility":"public"}}' --json
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament-id>","changes":{"public_names":"names","names_informed":true}}'
comvenio action call cai.turnier.16.view --input '{"operation":"resolve","slug":"preiswatten","edition":"2026"}'
```

## Begriffe und Zusammenhänge

- **Stufe:** `admins` (nur Leitung), `members` (Verein und Spielende), `public` (alle).
- **Bezeichnung:** In der Ansicht heißt ein Eintrag nach seinem Namen oder „Paar 7“; Mitglieder,
  Kontaktdaten und Schreiber am Tisch erscheinen nie.
- **Ausgabenpfad:** `2026`, bei zwei Ausgaben im Jahr `2026-2`; er ändert sich nicht mehr.
- **Ticker:** Ereignisse wie „Runde ausgelost“, „Partie gewonnen“, „Spiel bestätigt“; Regelverstöße
  nur mit Startnummern. 30 Tage nach dem Turnierende ist er leer.

## Häufige Fragen

**Warum steht in der Ansicht „Paar 7“ statt der Namen?**
Namen sind aus, bis die Leitung sie einschaltet, oder ein Mitglied des Paars hat widersprochen,
oder die Frist für Namen ist abgelaufen.

**Kann ich einen alten Kurznamen wieder vergeben?**
Ein geänderter Kurzname bleibt zwei Jahre als Verweis auf das alte Ziel reserviert, damit verteilte
QR-Codes weiter funktionieren.

**Was bleibt nach dem Anonymisieren?**
Ergebnisse, Ränge und Ticker ohne Namen. Namen, Mitglieder und Verknüpfungen zu Personen sind
entfernt; das Turnier lässt sich danach nicht mehr zurücksetzen.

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
- `cai.turnier.02.series` — list, show, create, update, delete, archive, restore (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.03.tournament` — list, show, ceremony_control, create, update, delete, anonymize (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.04.entries` — add, update, withdraw, reinstate (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.turnier.05.control` — readiness, draw_preview, open, draft, start, next_round, finish, cancel, reset, ceremony_start, ceremony_display, ceremony_show_all, reveal_step, reveal (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.06.pairings` — set (ändern) · Scopes: `event.write`
- `cai.turnier.07.games` — list (lesen) · Scopes: `event.read`
- `cai.turnier.08.result` — set, confirm, table_set, table_confirm, claim, release, table_claim, table_release (ändern) · Scopes: `event.write`
- `cai.turnier.09.evaluate` — standings, summary (lesen) · Scopes: `event.read`
- `cai.turnier.10.scoresheet` — create, show, entry, list (ändern, lesen) · Scopes: `event.write`, `event.read`
- `cai.turnier.11.registration` — status, options, list, receipt, guest_cases, guest_change, configure, add_solo, complete_pair, split_pair, pair, remove_solo, register, mine, invite, accept, withdraw, hide_name, invitations_create, invitations_list, invitation_revoke (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.12.play` — games, standings, claim, release, set, confirm, dispute, sheet_create, sheet_entry, sheet_list, matches, bracket, groups, match_set, match_confirm, match_dispute (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.13.competitions` — list, create, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.14.tennis_draw` — seeds_list, seeds_set, byes_set, groups_set, bracket (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.15.matches` — list, groups, set, confirm, patch, live (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.16.view` — tournament, ticker, series, resolve, player_card, react, tip (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.17.clubs` — settings_get, settings_set, call_preview, search, invite, overview, team, correct, remind, revoke, confirm, waitlist, reject, withdraw, roster, hide, add_team (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.18.guest` — invitations, calls, show, teams, respond, report, roster, hide, withdraw (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `club.read`, `event.write`
<!-- /gen:docs -->

## Fehler

- `CONFLICT`: etwa „Dieser Kurzname ist schon vergeben …“ oder „Namen erscheinen erst, wenn alle
  Eingetragenen informiert sind …“. Siehe `comvenio help fehler CONFLICT`.
- `VALIDATION_FAILED`: eine Einstellung passt nicht, etwa die Sichtbarkeit oder das Video. Siehe
  `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND`: Die Ansicht gibt es nicht oder sie ist für diese Anmeldung nicht sichtbar.
