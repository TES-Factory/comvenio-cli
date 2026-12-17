---
id: turnier-ansicht
kategorie: thema
domaenen: [tournament]
stichwoerter: [turnier, ansicht, öffentlich, sichtbarkeit, kurzadresse, ticker, spielverlauf, tischsummen, rundenzeitplan, chronik, serie, namen, datenschutz, anonymisieren, video]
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

1. `cai.turnier.03.tournament`, `operation: update`, `changes.visibility` auf `members` oder
   `public`. Damit bekommt das Turnier in seiner Serie einen dauerhaften Pfad wie `2026`.
2. Namen zeigen: `changes.public_names: names` zusammen mit `names_informed: true`. Damit bestätigt
   die Leitung, dass alle Eingetragenen informiert sind. Bei Turnieren mit Minderjährigen bleiben
   die Startnummern.
3. Werden danach weitere Einträge angelegt oder umbenannt, gehört `informed: true` dazu
   (`cai.turnier.04.entries`).
4. Video: `changes.video` mit `provider` (`youtube` oder `vimeo`) und der Kennung des Videos.
   Die Seite lädt das Video erst nach einem Klick.

### Widerspruch und Anonymisieren

- Eigener Widerspruch: `cai.turnier.11.registration`, `operation: hide_name`, `hide: true`. Er gilt
  für alle eigenen Einträge im Turnier; der Partner kann ihn nicht aufheben.
- Für Personen ohne Konto: die Leitung mit `cai.turnier.04.entries`, `update`,
  `changes.hidden_by_manager: true`.
- Anonymisieren eines beendeten oder abgesagten Turniers: `cai.turnier.03.tournament`,
  `operation: anonymize`, `confirm_title` mit dem genauen Titel. Das lässt sich nicht rückgängig
  machen. Welche Turniere dafür fällig sind, zeigt `cai.turnier.02.series`, `show`, im Feld
  `anonymize_due`.

### Ansicht lesen

Mit `cai.turnier.16.view` findest du über `resolve` eine Ausgabe anhand von `slug` und optional
`edition`. Mit `series` liest du die Serie. Für die folgenden Abfragen brauchst du die `tournament_id`.
Ist die Ansicht verborgen, endet die Abfrage. Wechsle dann nicht zur Spieleransicht.

### Watten am Tisch verfolgen

`tournament` zeigt unter `core.round_schedule` schon vor der Auslosung die geplanten und verbindlichen
[Rundenzeiten](watten-turnier.md). Unter `core.tables[].live` steht der vorläufige Stand. Mit `games`
und `round` bekommst du die Tische einer Runde unter `items[]`.

- `total_points` summiert die Punkte für `home` und `away` über alle Zettel der Begegnung. Die angezeigte Partie ist schon enthalten. `partien` zählt die Siege.
- `last_play` nennt Seite und Wert des letzten gültigen gewöhnlichen Spiels über alle Zettel. Nach einer Rücknahme kann hier wieder das vorige Spiel stehen.
- Bei `null` ist die jeweilige Angabe offen. Ohne laufenden Zettel ist `live` selbst `null`. Fehlende Angaben in älteren Antworten bleiben offen.

### Einzelspiele im Ticker lesen

Lies zuerst `ticker` ohne Artenfilter. Nur wenn `filters` den Wert `kinds` enthält, kannst du dich auf
den Filter verlassen, auch bei einer leeren Seite. Für gewöhnliche Spiele samt Rücknahmen nimm
`kinds` mit dem Wert `play_booked,play_withdrawn`. Ohne `kinds` erhältst du alle Arten. Du kannst
zusätzlich nach `round`, `start_no` oder `highlights` filtern. Gewöhnliche Spiele sind keine Höhepunkte.

1. Beginne mit `after` gleich 0. `limit` gilt für Treffer und liegt zwischen 1 und 100, standardmäßig bei 50.
2. Lies bei `has_more` mit `last_seq` als nächstem `after` weiter. Merke dir diesen Stand je Filter getrennt, auch wenn du unbekannte Arten überspringst.
3. Eine Rücknahme verweist mit `ref_seq` auf die ursprüngliche `seq`, auch über Seitengrenzen. Am Original steht dann `withdrawn` auf `true`. Bei `play_withdrawn` bleiben Spielnummer und Buchungswert erhalten. `home_points` und `away_points` zeigen bereits den korrigierten Stand.
4. `reset_seq` bezeichnet den letzten Neustart, anfangs 0. Steigt die Zahl, verwirf alle alten Zeilen, Verknüpfungen und Lesestände und lies neu. Ignoriere verspätete Antworten älterer Läufe.

### Spielverlauf lesen

Mit `match` und `ref` wie `w-3-4` für Runde 3, Tisch 4 liest du `course.partien[].steps[]`.
`home` und `away` sind die Stände nach jedem Schritt. `step_no` zählt alle Zettelzeilen,
`play_no` nur gewöhnliche Spiele. Nach Rücknahme von Spiel 10 folgt Spiel 11. `side` und `points`
nennen die Gutschrift. Bei Rücknahmen sind beide `null` und `undoes_step_no` nennt das Ziel.
Verbinde Ticker und Verlauf nur bei gleicher Ausgabe, `reset_seq`, `ref`, `partie_no` und `step_no`.
Fehlt eine Angabe, bleibt die Zuordnung offen.

Bei `protected` bleiben Regelverstöße, Strafen und ihre Rücknahmen (`protected_withdrawn`) auf
Startnummern beschränkt. Keine Namen ergänzen und keine Reaktionen senden. Informiere vor der
Teilnahme über sichtbare Spielzüge, Startnummern, Zuschauer und die Frist. Ohne sicheren Bezug
oder spätestens 30 Tage nach Ende bleiben nur die Stände. Bei `complete` gleich `false` ist der
Einzelspielverlauf unvollständig. `truncated` kennzeichnet eine Kürzung auf vier Partien mit je
höchstens 60 Schritten. Leite fehlende Spiele nie aus Punktdifferenzen ab.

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
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament-id>","changes":{"visibility":"public","public_names":"names","names_informed":true}}'
comvenio action call cai.turnier.16.view --input '{"operation":"resolve","slug":"preiswatten","edition":"2026"}'
comvenio action call cai.turnier.16.view --input '{"operation":"ticker","tournament_id":"<tournament-id>","kinds":"play_booked,play_withdrawn","after":117,"limit":1}' --json
comvenio action call cai.turnier.16.view --input '{"operation":"match","tournament_id":"<tournament-id>","ref":"w-3-4"}' --json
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
Prüfe Altersklasse, Namensfreigabe und den Nachweis für beide Personen. Auch ein Widerspruch oder eine abgelaufene Frist verbirgt die Namen.

**Kann ich einen alten Kurznamen wieder vergeben?**
Ein geänderter Kurzname bleibt zwei Jahre als Verweis auf das alte Ziel reserviert, damit verteilte
QR-Codes weiter funktionieren.

**Was bleibt nach dem Anonymisieren?**
Ergebnisse und Ränge ohne Namen. Der Ticker wird sofort geleert. Namen, Mitglieder und Verknüpfungen zu Personen sind
entfernt; das Turnier lässt sich danach nicht mehr zurücksetzen.

## So geht's in der Web-App

<!-- gen:docs web-app -->

Web-App-Führung folgt, sobald UI-Spezifikationen mit Code-Ankern vorliegen.

<!-- /gen:docs web-app -->

## Befehle und Actions

### Altersklasse und Information

Die Leitung setzt in `cai.turnier.03.tournament` mit `update` die `changes.age_class` auf `youth` oder `adults`. Bei ungeklärtem Alter (`null`) und Jugendturnieren bleiben Namen verborgen. Bestätige den Wechsel von ungeklärt zu Erwachsenen mit `confirm_adults` auf `true` nur, wenn alle volljährig sind. Nach dem Start lässt sich ein Jugendturnier nicht mehr auf Erwachsene umstellen. Unter `engagement` stellst du Reaktionen, Tipps und Anfeuern ein.

Bei `register` und `accept` in `cai.turnier.11.registration` bleibt der eigene Name standardmäßig verborgen. Mit `hide_name` auf `false` erlaubst du die Anzeige, sofern alle weiteren Bedingungen erfüllt sind. Sende `notice` nur für den tatsächlich gezeigten Hinweis. Fassung 1 betrifft das Turnier, Fassung 2 zusätzlich die Serienwertung, Chronik und das Widerspruchsrecht.

Die Leitung kann den Nachweis beim Hinzufügen (`add`) oder für einen Eintrag (`update`) in `cai.turnier.04.entries` hinterlegen. Erst wenn alle Personen informiert wurden, gib `informed` auf `true` und die Fassung `notice` an. Der Schalter `names_informed` allein reicht nicht aus.

### Ranglisten und Chronik lesen

- `cai.turnier.16.view` mit `club_tournaments` zeigt die für dich sichtbaren Turniere. Mit `rankings` und `series_id` liest du die Wertung einer Serie (`scope` gleich `series`) oder eines Turniers darin (`scope` gleich `track` und zusätzlich `track_id`). Beim Tennis ist `competition` Pflicht. Mit `after` und `limit` blätterst du durch die Liste.
- `order` wählt Titel, Siege oder Punkte (`titles`, `wins`, `points`) für diese Abfrage. Die Leitung speichert den Standard mit `cai.turnier.02.series`, `update`, `version` und `changes.ranking_order`.
- `chronicle` liefert mit `series_id`, optional `track_id` und `competition`, das Siegerbuch, Rekorde und die ewige Rangliste. `head_to_head` vergleicht zwei gewertete Starts derselben Serie. Verwende deren `ref` als `a` und `b`. Private Nachträge bleiben außen vor.
- Für die Serienwertung zählen nur abgeschlossene Erwachsenenausgaben mit Nachweis der Fassung 2. Mit `rankings_objection` und `object` auf `true` widersprichst du der eigenen Wertung in allen Serien des Vereins. Mit `false` nimmst du den Widerspruch zurück. Deine Namenseinstellung im einzelnen Turnier bleibt erhalten.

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
- `cai.turnier.02.series` — history_list, history_add, history_update, history_delete, list, show, create, update (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.03.tournament` — list, show, create, update, delete, anonymize (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.04.entries` — add, update, withdraw, reinstate (ändern, ändern mit Bestätigung) · Scopes: `event.write`
- `cai.turnier.05.control` — readiness, draw_preview, open, draft, start, next_round, finish, cancel, reset (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.06.pairings` — set (ändern) · Scopes: `event.write`
- `cai.turnier.07.games` — list (lesen) · Scopes: `event.read`
- `cai.turnier.08.result` — set, confirm, table_set, table_confirm, claim, release, table_claim, table_release (ändern) · Scopes: `event.write`
- `cai.turnier.09.evaluate` — standings, summary (lesen) · Scopes: `event.read`
- `cai.turnier.10.scoresheet` — create, show, entry, list (ändern, lesen) · Scopes: `event.write`, `event.read`
- `cai.turnier.11.registration` — status, configure, list, pair, remove_solo, register, mine, invite, accept, withdraw, hide_name, invitations_create, invitations_list, invitation_revoke (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.11.tracks` — list, list_club, create, update, delete (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.12.places` — list, create, from_layout, unlink_layout, update, reorder, block, unblock, delete, move (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.12.play` — table_set, table_confirm, table_dispute, table_claim, table_release, tournament, games, standings, claim, release, set, confirm, dispute, sheet_create, sheet_entry, sheet_list, matches, bracket, groups, match_set, match_confirm, match_dispute (ändern mit Bestätigung, lesen, ändern) · Scopes: `event.write`, `event.read`
- `cai.turnier.13.competitions` — list, create, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.14.tennis_draw` — seeds_list, seeds_set, byes_set, groups_set, bracket (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.15.matches` — list, groups, set, confirm, patch (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.16.view` — rankings, chronicle, head_to_head, club_tournaments, rankings_objection, tournament, games, match, ticker, series, resolve, player_card, react, tip (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
<!-- /gen:docs -->

## Fehler

- `CONFLICT`: etwa „Dieser Kurzname ist schon vergeben …“ oder „Namen erscheinen erst, wenn alle
  Eingetragenen informiert sind …“. Siehe `comvenio help fehler CONFLICT`.
- `VALIDATION_FAILED`: eine Einstellung passt nicht, etwa die Sichtbarkeit oder das Video. Siehe
  `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND`: Die Ansicht gibt es nicht oder sie ist für diese Anmeldung nicht sichtbar.
