---
id: watten-turnier
kategorie: thema
domaenen: [tournament]
stichwoerter: [watten, preiswatten, partnerwatten, kartenturnier, durchgang, punktezettel, rangliste, rundenzeiten, uhrzeit, mein turnier, preisplätze]
---

# Watten-Turnier (Preiswatten)

## Wozu

Mit den Actions `cai.turnier.*` führt ein Verein ein Preiswatten durch: feste Paare mit Startnummer,
mehrere Durchgänge mit neuer Auslosung, je Begegnung mehrere Partien. Es zählen Siege und Punkte, am
Ende stehen Rangliste und Preise. Wahlweise schreibt ein Tisch jede Partie digital mit (Punktezettel).
Das Ergebnis der Begegnung entsteht dann von selbst, die Turnierleitung bestätigt es nur noch.

## Voraussetzungen und Rechte

- Anmeldung mit `comvenio login`. Zum Lesen genügt `event.read`, zum Anlegen und Steuern braucht es
  `event.write`.
- Vereinsrolle mit dem Recht, Turniere zu verwalten. Ergebnisse und Punktezettel darf auch eintragen,
  wer Turnierergebnisse verwalten darf. Bei Verdeckung gilt dieses Ergebnisrecht nur für eigene Spiele.
- Für Spielerinnen und Spieler genügt das eigene Konto: anmelden (`cai.turnier.11.registration`) und
  am eigenen Tisch schreiben (`cai.turnier.12.play`) geht ohne Vereinsrecht. Bestätigen darf je nach
  `result_entry` auch die andere Seite; entscheiden tut die Turnierleitung.

## Abläufe

### Turnier anlegen

1. Voreinstellungen ansehen: `comvenio action call cai.turnier.01.presets`.
2. Turnier anlegen, etwa mit der Voreinstellung `preiswatten` (3 Durchgänge, 4 Partien je
   Begegnung, Partie bis 15, gespannt ab 13): `cai.turnier.03.tournament` mit `operation: create`.
   Bei aktivierter Funktion beginnt neues Watten verdeckt mit manueller Freigabe.
   Für offene Ergebnisse wähle `results_hidden: false`. Siehe [Siegerehrung](turnier-ansicht.md).
3. Teams eintragen, alle auf einmal: `cai.turnier.04.entries` mit `operation: add` und einer Liste
   `entries`. Ohne `start_no` vergibt die App die nächste freie Startnummer.

### Einzelne aufnehmen und Paare bilden

Lies zuerst mit `cai.turnier.11.registration` und `list` die Anmeldungen. Du brauchst die Turnierleitung.
Verwende die angezeigte `version` als `expected_version`. Alle Beispiele beziehen sich auf dieselbe
Ausgabe. Ersetze die Platzhalter und die Beispielversion. Jeder Schreibauftrag zeigt zuerst eine Vorschau.
Prüfe die Positionen und bestätige mit dem ausgegebenen `comvenio action confirm`. Lies danach neu.

```bash
comvenio action call cai.turnier.11.registration --input '{"operation":"list","tournament_id":"<Turnier>"}' --json
comvenio action call cai.turnier.11.registration --input '{"operation":"add_solo","tournament_id":"<Turnier>","expected_version":7,"request_id":"<neue UUID>","display_name":"Mia"}' --json
```

- **Ein Name** wie Mia ist eine Einzelanmeldung ohne Konto. Vorab auch Gäste über die Verwendung ihrer Daten informieren. Bei bestätigter Information zur Namensanzeige und Serie zusätzlich `informed:true` und `notice:2` senden. Ohne Konto entstehen keine Spielrechte.
- **Zwei Personen** über `cai.turnier.04.entries` mit `add`, `expected_version`, neuer `request_id` und `entries:[{"kind":"pair","name":"Mia / Eva","members":[{"name":"Mia"},{"name":"Eva"}]}]` eintragen. Nur für einen ausdrücklich gewählten Paarnamen `members:[]` setzen. So ein Start lässt sich später nicht teilen. Keine Konto-ID eintragen. Zur Berichtigung mit `update` beide `person_ref` beibehalten.
- **Antwort verloren?** Mit `11.registration`, `receipt`, `tournament_id` und derselben `request_id` innerhalb von 24 Stunden den Beleg prüfen. Die Kennungen stehen in Eingabereihenfolge. Fehlt der Beleg, bleibt der Ausgang offen. Keine Doppeleingabe auf Verdacht.
- **Halbes Paar** mit `can_complete` über `complete_pair` und `entry_id` ergänzen. Verwende entweder `partner:{"solo_id":"<Solo>"}` für eine offene Anmeldung mit oder ohne Konto oder `partner:{"display_name":"Eva","informed":true,"notice":2}` für einen informierten Gast. Startnummer und Platz bleiben, der Partnerlink verfällt.
- **Handwahl** über `pair` mit `pairs:[["<Solo A>","<Solo B>"]]`. Jede Kennung nur einmal im selben Wettbewerb verwenden. **Los** über `pair` ohne `pairs`, optional mit `seed`. Je Wettbewerb bleibt ein ungerader Rest offen. Beide Modi erlauben die Einzelanmeldung.
- **Paar lösen** mit `split_pair` und `entry_id`, wenn `can_split` gilt. Beide Personen stehen danach einzeln bereit. Tipps und Links verfallen. Mit `remove_solo` und `solo_id` eine offene oder wartende Person entfernen. Bei Absage eines ganzen Starts stattdessen `04.entries` mit `withdraw`, `entry_id`, `expected_version` und bisherigem `expected_status` verwenden.

Die Leitung kann Paare im Entwurf und bei geöffneter Ausgabe auch nach Meldeschluss bilden.
Vor dem Start mit `cai.turnier.05.control` und `readiness` offene Einzelne, fehlende Partner und fehlerhafte Paare prüfen.
Für eine automatische Auslosung `draw_preview` lesen und bei `start` den `seed` und `draw_fingerprint` als `expect_fingerprint` übernehmen. Nach Besetzungsänderungen die Vorschau erneuern.

### Turnier durchführen

1. Anmeldung öffnen und starten: `cai.turnier.05.control` mit `operation: open`, dann `start`. Beim
   Start wird Durchgang 1 ausgelost, die Tischnummern vergibt die App.
2. Begegnungen ansehen: `cai.turnier.07.games` (optional mit `round`).
   Bei verdeckten Ergebnissen zeigt jede eigene, echte Begegnung `rules` mit Partienzahl, Ziel, „gespannt ab“ und den Strafregeln (turnier-ansicht v7); Freilos, Preise und Rangfolge bleiben verdeckt.
3. Ergebnis eintragen, am einfachsten wie auf dem Zettel per Tisch: `cai.turnier.08.result` mit
   `operation: table_set`, `tournament_id`, `table_no` und Siegen und Punkten je Team. Es gilt der
   laufende Durchgang, ein anderer mit `round`. Mit `confirm: true` ist es sofort bestätigt, sonst
   später mit `operation: table_confirm`. Über die ID der Begegnung geht es mit `set` und `confirm`.

   **Ein Schreiber je Tisch:** Wer an einem Tisch schreibt, wählt sich mit `operation: table_claim` ein
   (`tournament_id`, `table_no`, optional `name`), oder er wird es mit seinem ersten Eintrag. Danach ist der
   Tisch für alle anderen gesperrt („Tisch 7 ist gesperrt …“), bis er ihn mit `table_release` freigibt. Die
   Turnierleitung schreibt an jedem Tisch, gibt frei und übernimmt mit `table_claim` und `takeover: true`.
   `07.games` zeigt je Begegnung `claimed` und `writer_name`.
4. Ist jede Begegnung bestätigt, kommt der nächste Durchgang: `cai.turnier.05.control` mit
   `operation: next_round`.
5. Lies `reveal_run` mit `cai.turnier.03.tournament` und `show`. Übergib den Wert an `finish` und bestätige.
   Starte die [Siegerehrung](turnier-ansicht.md) mit `ceremony_start`. Nur `reveal` gibt alle Ergebnisse frei.

### Rundenzeiten festlegen

Wann welcher Durchgang beginnt, legt die Leitung für das Turnier fest, auch schon vor der Auslosung. Sende mit
`cai.turnier.03.tournament` und `update` immer den ganzen Plan unter `round_schedule`:

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"update","tournament_id":"<tournament-id>","changes":{"round_schedule":[{"round":1,"starts_at":"2027-07-10T10:30:00+02:00","status":"binding"},{"round":2,"starts_at":"2027-07-10T13:00:00+02:00","status":"planned"}]}}' --json
```

`binding` heißt verbindlich, `planned` geplant. Jeder Durchgang kommt höchstens einmal vor, `starts_at` braucht eine Zeitzone.
Willst du nur Durchgang 2 verschieben, sende Durchgang 1 unverändert mit. `[]` leert den Plan. Fehlt ein Durchgang, ist seine
Uhrzeit offen. Alle, die das Turnier sehen, lesen den Plan in der [Turnieransicht](turnier-ansicht.md) unter `core.round_schedule`.

### Auslosung wählen

Die Einstellung `draw` legt fest, wie jeder Durchgang gelost wird:

- `random_avoid_repeat` (Vorgabe): zufällig, zwei Teams spielen möglichst nicht zweimal gegeneinander.
- `random`: jeder Durchgang wird unabhängig gelost, Wiederholungen sind erlaubt.
- `manual`: Die Lose werden im Saal gezogen und mit `cai.turnier.06.pairings` eingetragen, je Tisch
  mit den Startnummern (`home_start_no`, `away_start_no`; ohne Gegner ein Freilos). Jedes Team kommt
  genau einmal vor, bei ungerader Zahl gibt es genau ein Freilos. Solange die Lose fehlen, melden
  `start`, `next_round` und `cai.turnier.07.games` `pairings_missing: true`. Eine falsche Liste nennt
  die Startnummer, die doppelt steht oder fehlt.

### Partie mitschreiben (Punktezettel)

1. Zettel zu einer Begegnung anlegen: `cai.turnier.10.scoresheet` mit `operation: create` und
   `game_id`. Die Partienummer zählt die App hoch.
2. Jedes Spiel eintragen: `operation: entry` mit `side` (`home`/`away`) und `points`, zum Beispiel 2,
   oder 3 und 4 nach einer Erhöhung. Strafen trägt man mit `kind: penalty` ein, Fehler mit
   `kind: correction`, etwa `points: -2`.
3. Ab `tense_at` zeigt der Zettel „gespannt“. Ein Spiel zählt höchstens so viel, wie die bietende
   Seite noch braucht; ein höherer Wert wird abgelehnt.
4. Regelverstöße meldet man mit `kind: violation`, `rule` und `side` = die Seite, die verstoßen hat.
   Was gebucht wird, legt das Turnier fest (Einstellungen, nur vor dem Start änderbar):
   - `rule: tense_bid` (gespannt geboten): `tense_bid_rule` `game_lost` (Standard; der Gegner bekommt
     das Spiel, `points` = Wert, um den gespielt wurde) oder `penalty` (der Gegner bekommt
     `penalty_tense` Punkte; `tense_penalty_hand` sagt, ob die Hand noch gespielt wird: `played`
     oder `void`).
   - `rule: overbid` (Überreizen, `points` = gebotener Wert): `overbid_rule` `reject` (Standard; kein
     Verstoß, der Zettel nimmt nur den Bedarf an), `game_lost` (der Gegner bekommt den gebotenen Wert
     oder mit `overbid_game_value: before_bid` den Wert vor dem Bieten, `value_before`) oder
     `penalty` (der Gegner bekommt `penalty_rule_break` Punkte).

   Die Antwort nennt unter `violation`, was gebucht wurde.
5. Sind alle Partien der Begegnung entschieden, steht das Ergebnis als eingetragen bereit. Die
   Leitung bestätigt es mit `cai.turnier.08.result`.

Ein Zettel ohne `game_id` ist eine freie Partie, etwa am Stammtisch.

### Anmeldung per QR-Code

Die Leitung öffnet die Anmeldung, und der QR-Code am Aushang führt auf die Anmeldeseite des
Turniers. Jede Person meldet sich mit dem eigenen Konto an.

1. Anmeldung einstellen: `cai.turnier.11.registration` mit `operation: configure`, `expected_version` und nur geänderten Feldern, zum Beispiel
   `entry_mode: open`, `max_entries: 40` (Teams), `closes_at` und `partner_mode` (`draw` = zulosen,
   `organizer` = die Leitung paart). `entry_mode` ist `open` (jede Person mit Zugang zum Verein),
   `invitation` (nur mit Einladung der Leitung) oder `closed` (nur die Leitung trägt ein). Das
   frühere `open: true` bzw. `open: false` gilt weiter als `open` bzw. `closed`.
2. Mit `options` zuerst die erlaubten Wettbewerbe und Anmeldearten abrufen. Dafür gegebenenfalls `invitation_token` oder den Partnercode `token` verwenden. Das belegt keinen Platz. Bei `register` die gewählte `competition_id`, die Namenswahl `hide_name` und nach erfolgter Information `notice:2` mitsenden. Als Team: `operation: register` mit `as: team`, `display_name` und `team_name`. Die Antwort
   enthält einmalig `invite_token`. Diesen Link schickt man dem Partner, der ihn mit
   `operation: accept`, `tournament_id`, `display_name`, Namenswahl, Hinweisfassung und `token` annimmt. Erst dann ist das Team bestätigt.
3. Allein: `operation: register` mit `as: solo`. Die Leitung lost die offenen Einzelspieler mit
   `operation: pair` zu (`seed`) oder paart sie von Hand (`pairs`). Bei ungerader Zahl bleibt
   einer übrig.
4. Ist das Limit erreicht, kommt jede weitere Anmeldung auf die Warteliste. Zieht ein Team zurück
   (`operation: withdraw`), rückt die älteste Anmeldung der Warteliste nach.
5. `operation: status` zeigt die Zahlen ohne Namen, `mine` die eigene Anmeldung und `list` (Leitung)
   alle Anmeldungen.

### Anmeldung nur mit Einladung

Mit `entry_mode: invitation` meldet sich nur an, wer eine Einladung der Leitung hat. So kommen auch
Gäste ohne Zugang zum Verein ins Turnier.

1. Einladungen ausstellen: `cai.turnier.11.registration` mit `operation: invitations_create`,
   `count` (1–200), optional `label` (etwa der Name), `competition_id`, `expires_at` und
   `max_uses` (wie oft eine Einladung gilt, Standard 1). Die Antwort zeigt jeden Code genau einmal.
2. Die eingeladene Person meldet sich mit `operation: register` und `invitation_token` an.
3. `operation: invitations_list` zeigt alle Einladungen mit Nutzungen, ohne Codes.
   `operation: invitation_revoke` zieht eine Einladung zurück.

### Wettbewerbe

Ein Turnier kann mehrere Wettbewerbe haben, etwa einen eigenen für die Jugend. Jedes Turnier hat
den Hauptwettbewerb `main`; Teams ohne Angabe gehören zu ihm.

- `cai.turnier.13.competitions` mit `operation: list` zeigt die Wettbewerbe mit der Zahl der
  Teilnehmenden.
- `operation: create` legt einen an: `key` (a–z, 0–9, _), `title`, optional `entry_kind` (`pair`,
  `team`, `single`) und eigene `settings`. Das geht nur vor dem Start.
- Beim Eintragen (`cai.turnier.04.entries`) und bei der Anmeldung (`register`) wählt
  `competition_id` den Wettbewerb.
- `operation: update` ändert Titel, Reihenfolge und Einstellungen; nach dem Start nur noch Preise,
  Startgeld und Wertung. `operation: delete` löscht einen leeren Wettbewerb, `main` nie.

### Wer Ergebnisse einträgt

`frame_settings.result_entry` legt beim Anlegen oder vor dem Start fest, wer Ergebnisse einträgt:
`organizer` (nur die Leitung), `report_confirm` (eine Seite meldet, die Gegenseite oder die Leitung
bestätigt) oder `report_final` (die Meldung gilt sofort, die Leitung kann korrigieren). Die
Watten-Vorlagen schlagen `report_confirm` vor. Nach dem Start ist die Einstellung fest.

Am Turniertag wählt sich ein Spieler der Begegnung mit `cai.turnier.12.play` und
`operation: claim` am eigenen Tisch ein. Danach schreibt nur er. Er trägt das Ergebnis ein
(`set`) oder führt die Zettel (`sheet_create`, `sheet_entry`). Soll ein anderes Gerät weiterschreiben,
übernimmt es ein Spieler der Begegnung mit `claim` und `takeover: true`, solange noch kein Ergebnis
gemeldet ist; die bisherigen Einträge bleiben. Bei verdeckten Ergebnissen übernimmt nur die Turnierleitung. Zuschauen (`games`, `standings`)
ist frei.

Die Meldung merkt sich die Seite (`reported_side`). Bei `report_confirm` bestätigt die andere Seite
mit `operation: confirm` und `game_id`. Stimmt das Ergebnis nicht, widerspricht sie mit
`operation: dispute`, auf Wunsch mit eigenem Ergebnis (`home` und `away`, beide oder keins). Bei
`report_final` geht das, solange die Runde offen ist. Das Spiel steht dann auf `disputed`, und der
nächste Durchgang wartet. Die Leitung entscheidet mit `cai.turnier.08.result`: `confirm` lässt die
Meldung gelten, `set` trägt ein anderes Ergebnis ein. Ein Ergebnis der Leitung ändert keine Meldung
mehr; nach der Bestätigung korrigiert nur noch die Leitung.

Wer den Tisch vor sich hat, aber keine `game_id`, widerspricht mit `operation: table_dispute`, `tournament_id` und `table_no`. Die
Vorschau nennt das gemeldete Ergebnis, um das es geht.

### Mein Turnier

Mit `cai.turnier.12.play` siehst du das Turnier als Spielerin oder Spieler, auch wenn du im Verein weitere Rechte hast:

```bash
comvenio action call cai.turnier.12.play --input '{"operation":"tournament","tournament_id":"<tournament-id>"}' --json
comvenio action call cai.turnier.12.play --input '{"operation":"games","tournament_id":"<tournament-id>"}' --json
```

- `tournament` zeigt den eigenen Start vollständig und die anderen mit ihrer öffentlichen Bezeichnung. `prize_places` ist die
  Zahl der Preisplätze, die Beträge stehen nicht dabei.
- `tense_turns` am eigenen Start zählt gewonnene Partien, in denen vorher nur die Gegenseite gespannt war. Gezählt werden
  bestätigte Begegnungen mit Punktezettel. `null` heißt: noch nicht bekannt.
- `games` nennt bei eigenen Begegnungen unter `confirmed_by_role`, wer bestätigt hat: `both_sides` (die Gegenseite) oder
  `management` (die Leitung).

## Beispiele

Turnier mit Voreinstellung und eigenen Preisen anlegen:

```bash
comvenio action call cai.turnier.03.tournament --input '{"operation":"create","title":"Preiswatten Januar","preset":"preiswatten","settings":{"prizes":[200,120,80]}}'
```

Ergebnis einer Begegnung eintragen und gleich bestätigen:

```bash
comvenio action call cai.turnier.08.result --input '{"operation":"set","game_id":"<game-id>","home":{"wins":3,"points":52},"away":{"wins":1,"points":34},"confirm":true}'
```

Lose eines Durchgangs von Hand eintragen (Startnummern, Paar 3 hat ein Freilos):

```bash
comvenio action call cai.turnier.06.pairings --input '{"tournament_id":"<tournament-id>","round":1,"pairings":[{"home_start_no":5,"away_start_no":1},{"home_start_no":2,"away_start_no":4},{"home_start_no":3}]}'
```

Ergebnis vom Zettel an Tisch 2 eintragen:

```bash
comvenio action call cai.turnier.08.result --input '{"operation":"table_set","tournament_id":"<tournament-id>","table_no":2,"home":{"wins":2,"points":51},"away":{"wins":2,"points":48},"confirm":true}'
```

Rangliste lesen:

```bash
comvenio action call cai.turnier.09.evaluate --input '{"operation":"standings","tournament_id":"<tournament-id>"}'
```

## Begriffe und Zusammenhänge

- **Durchgang:** eine Runde des Turniers. Jedes Team spielt darin genau eine Begegnung oder hat ein
  Freilos.
- **Begegnung:** zwei Teams an einem Tisch, `games_per_match` Partien (Vorgabe 4).
- **Partie:** endet, sobald ein Team `target_points` erreicht (Vorgabe 15). Der Sieger bekommt genau
  `target_points`, der Verlierer behält seine Punkte.
- **Ergebnis:** je Team Siege und Punkte. Die Siege ergeben zusammen die Partienzahl. Wer alle
  Partien gewinnt, hat die Höchstpunktzahl, etwa 60 bei 4 × 15.
- **Rangliste:** nach `ranking`, Vorgabe erst Siege (gewonnene Spiele), dann Punkte (Augen), dann
  Punktedifferenz (`["wins","points","diff"]`). Erst bei Gleichstand in allen drei teilen sich Teams einen
  Rang. Jedes Turnier kann eine eigene Reihenfolge setzen, auch während es läuft; möglich sind
  `wins`, `points`, `diff` und `matches_won` (gewonnene Begegnungen).
- **Freilos:** zählt nach `bye_result`. Ohne Einstellung gilt die halbe Partienzahl als gewonnen,
  die verlorenen Partien zählen 0 Punkte.

## Häufige Fragen

**Kann man das Partieziel ändern, etwa auf 11?**
Ja, mit `target_points` und `tense_at` beim Anlegen, oder mit der Voreinstellung `preiswatten_11`.
Nach dem Start lassen sich nur noch Preise, Startgeld und Rangliste ändern.

**Was passiert, wenn ein Team während des Turniers ausfällt?**
`cai.turnier.04.entries` mit `operation: withdraw`. Bisherige Ergebnisse bleiben, ab dem nächsten
Durchgang wird das Team nicht mehr gelost.

**Ein Ergebnis war falsch eingetragen. Was nun?**
Solange das Turnier läuft, lässt sich jedes Ergebnis mit `operation: set` neu eintragen. Die
Rangliste rechnet sofort neu.

**Was passiert bei Gleichstand auf einem Preisrang?**
Teams mit gleichen Werten in allen Kriterien von `ranking` teilen sich den Rang und die Preise der Plätze,
die sie zusammen belegen: Zwei Teams auf Rang 1 bekommen je die Hälfte von 1. und 2. Preis, das nächste Team
ist Dritter. Abgerundet wird auf ganze Euro; `prizes_paid` in der Zusammenfassung zeigt die Summe. Soll ein
weiteres Kriterium entscheiden, kommt es in `ranking`, etwa `["wins","points","diff","matches_won"]`.

**Kann man ein Turnier zum Üben zurücksetzen?**
Ja, `cai.turnier.05.control` mit `operation: reset` und aktuellem `reveal_run` löscht Durchgänge und Ergebnisse. Die Teams
bleiben, das Turnier steht wieder auf „Anmeldung offen“.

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
- `cai.tournament.23.redraw` — redraw (ändern mit Bestätigung) · Scopes: `event.write` · wird nicht angeboten
- `cai.tournament.24.standings` — show (lesen) · Scopes: `event.read`
- `cai.tournament.25.preview` — export (ändern mit Bestätigung) · Scopes: `event.read`, `files.export` · wird nicht angeboten
- `cai.tournament.26.draw` — create (ändern) · Scopes: `event.write`
- `cai.tournament.27.draw_confirm` — confirm (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.28.schedule_generate` — generate (ändern mit Bestätigung) · Scopes: `event.write` · wird nicht angeboten
- `cai.tournament.29.match_schedule` — set (ändern) · Scopes: `event.write`
- `cai.tournament.30.match_delete` — delete (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.tournament.31.match_result` — set (ändern) · Scopes: `event.write`
- `cai.tournament.32.deadline` — show, set_deadline, set_policy (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.01.presets` — list (lesen) · Scopes: `event.read`
- `cai.turnier.02.series` — list, show, create, update, delete, archive, restore, history_list, history_add, history_update, history_delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.03.tournament` — list, show, ceremony_control, create, update, delete, anonymize (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.04.entries` — add, update, withdraw, reinstate (ändern mit Bestätigung) · Scopes: `event.write`
- `cai.turnier.05.control` — readiness, draw_preview, open, draft, start, next_round, finish, cancel, reset, ceremony_start, ceremony_display, ceremony_show_all, reveal_step, reveal (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.06.pairings` — set (ändern) · Scopes: `event.write`
- `cai.turnier.07.games` — list (lesen) · Scopes: `event.read`
- `cai.turnier.08.result` — set, confirm, table_set, table_confirm, claim, release, table_claim, table_release (ändern) · Scopes: `event.write`
- `cai.turnier.09.evaluate` — standings, summary (lesen) · Scopes: `event.read`
- `cai.turnier.10.scoresheet` — create, show, entry, list (ändern, lesen) · Scopes: `event.write`, `event.read`
- `cai.turnier.11.registration` — status, options, list, receipt, guest_cases, guest_change, configure, add_solo, complete_pair, split_pair, pair, remove_solo, register, mine, invite, accept, withdraw, hide_name, invitations_create, invitations_list, invitation_revoke (lesen, ändern mit Bestätigung, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.11.tracks` — list, list_club, create, update, delete (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.12.places` — list, create, from_layout, unlink_layout, update, reorder, block, unblock, delete, move (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`, `object.read`
- `cai.turnier.12.play` — tournament, games, standings, claim, release, set, confirm, dispute, table_dispute, sheet_create, sheet_entry, sheet_list, matches, bracket, groups, match_set, match_confirm, match_dispute, live_read, live (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.13.competitions` — list, create, update, delete (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.14.tennis_draw` — seeds_list, seeds_set, byes_set, groups_set, bracket (lesen, ändern) · Scopes: `event.read`, `event.write`
- `cai.turnier.15.matches` — list, groups, set, confirm, patch, live, live_read (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.16.view` — tournament, ticker, series, resolve, player_card, react, tip, games, match, rankings, chronicle, head_to_head, club_tournaments, cheer, rankings_objection (lesen, ändern, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.17.clubs` — settings_get, settings_set, call_preview, search, previous, invite, overview, team, correct, remind, revoke, confirm, waitlist, reject, withdraw, roster, hide, add_team (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `event.write`
- `cai.turnier.18.guest` — invitations, calls, show, teams, public_roster, respond, report, roster, hide, withdraw (lesen, ändern mit Bestätigung) · Scopes: `event.read`, `club.read`, `event.write`
<!-- /gen:docs -->

## Fehler

- `VALIDATION_FAILED`: Eine Eingabe passt nicht. Die Meldung nennt das Feld, etwa
  „Feld: entries.0.name“, oder den Grund, etwa „Die Siege beider Teams müssen zusammen 4 ergeben.“
  Siehe `comvenio help fehler VALIDATION_FAILED`.
- `CONFLICT`: Der Schritt passt nicht zum Turnierstand, etwa „Durchgang 2: noch 3 Begegnungen ohne
  bestätigtes Ergebnis.“ Siehe `comvenio help fehler CONFLICT`.
- `NOT_FOUND`: Die ID gehört zu keinem Turnier, keiner Begegnung und keinem Zettel des Vereins. Siehe
  `comvenio help fehler NOT_FOUND`.
- `PERMISSION_DENIED`: Der Vereinsrolle fehlt das Recht zum Verwalten von Turnieren oder Ergebnissen.
  Bei einer Anmeldung nennt die Meldung auch, wenn das Turnier nur mit Einladung offen ist.
  Siehe `comvenio help fehler PERMISSION_DENIED`.
