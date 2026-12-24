---
id: auth-club
kategorie: thema
domaenen: [login, logout, whoami, action, club, feedback, chronicle, profile, persona, follow, notification]
stichwoerter: [login, anmeldung, verein, club, scopes, rechte, maschinen-grant, automation, ci, feedback, wunsch, chronik, profil, titelbild, persona, testkonto, folgen, folgeanfrage, benachrichtigung]
---

# Anmeldung und Vereinskontext

## Wozu

Vor jeder Arbeit mit dem CLI wird eine Anmeldung hergestellt und der
Vereinskontext geprüft. Dieser Artikel beschreibt Anmeldung, Abmeldung,
Identitätsprüfung, die freigegebenen Actions sowie das Lesen und Ändern von
Vereinsprofil, Einstellungen, Abteilungen und Design.

## Voraussetzungen und Rechte

Anmeldung mit `comvenio login`; welche Actions dein Verein freigibt und
welche Scopes sie brauchen, zeigt `comvenio action list --json`.

Eine gültige Anmeldung ist Voraussetzung für jeden weiteren Befehl. Die
Anmeldung entscheidet nur, *dass* jemand angemeldet ist; *was* erlaubt ist,
ergibt sich aus den angeforderten Scopes und zusätzlich aus der Rolle im
Verein. Schreibende Schritte am Vereinsprofil oder an den Einstellungen
brauchen das Recht, Vereinseinstellungen zu verwalten.

## Abläufe

### CLI installieren

Die CLI ist Source-Available und wird aus dem öffentlichen Repository gebaut;
es gibt kein npm-Paket. Voraussetzung sind `git` und [Bun](https://bun.sh).

```bash
git clone https://github.com/TES-Factory/comvenio-cli.git
cd comvenio-cli
bun install
bun run build
mkdir -p ~/.local/bin && mv comvenio ~/.local/bin/
comvenio help
```

`bun run build` erzeugt eine eigenständige Datei `comvenio` (unter Windows
`comvenio.exe`), die ohne Bun läuft; der Ordner muss im Suchpfad (`PATH`)
liegen. Aktualisieren: im Ordner `git pull`, dann `bun install` und
`bun run build` wiederholen und die Datei ersetzen. `comvenio --version`
nennt Datum und Commit des Baus (etwa `0.1.0+2026-09-29.abc1234`); zeigt
`comvenio help` keine Themenliste, ist eine veraltete Fassung installiert.

### Anmelden

```bash
comvenio login
comvenio login --scopes club.read,event.read --json
comvenio login --scopes club.read,role.read.self,member.read.basic,team.read,event.read,task.read --json
```

`login` öffnet den Systembrowser und meldet über eine offene,
PKCE-gesicherte OAuth-Anmeldung an. Ohne `--scopes` fordert `login` alle
Scopes an; was tatsächlich erlaubt ist, entscheiden weiterhin die Rollen im
Verein. `--scopes` schränkt die Anmeldung bewusst ein, etwa auf reines Lesen:
Nur-Lese-Scopes enden auf `.read` (das dritte Beispiel oben). Welche Scopes
eine Action braucht, steht im Abschnitt „Befehle und Actions“ jedes Themas.

Alle Scopes: `public.read`, `club.read`, `club.write`, `member.read.basic`, `member.read.details`, `member.write`, `team.read`, `team.write`, `role.read.self`, `role.write`, `event.read`, `event.write`, `booking.read`, `booking.write`, `object.read`, `object.write`, `content.read`, `content.write`, `task.read`, `task.write`, `supply.read`, `supply.write`, `meeting.read`, `meeting.write`, `sponsor.read`, `sponsor.write`, `finance.read`, `finance.write`, `files.read`, `files.write`, `files.export`, `files.import`, `admin.write`, `connector.grants`.

Zugangsdaten werden nicht offen im CLI-Zustand gespeichert: Unter Windows
schützt der Betriebssystem-Zugangsdatenspeicher den Eintrag für den aktuellen
Benutzer, unter macOS die Schlüsselbundverwaltung, unter Linux der jeweilige
Secret-Dienst. Die Datei `~/.comvenio-cli-state.json` enthält ausschließlich
nicht geheime Angaben wie Umgebung, Verein, Client-Kennung und Scopes. Vor dem
Speichern wird der im Anmelde-Vorgang tatsächlich zugeordnete Verein geprüft.

Optionen:

| Flag | Bedeutung |
|---|---|
| `--scopes <csv>` | Anmeldung auf diese Scopes einschränken (ohne Angabe: alle) |
| `--json` | maschinenlesbare Ausgabe |

Die Datei `~/.comvenio-cli-state.json` darf grundsätzlich nie eingecheckt,
protokolliert oder in einer Antwort ausgegeben werden.

### Zweite Anmeldung in einem eigenen Profil

Ein Profil hält genau eine Anmeldung. Ein erneutes `comvenio login` im
selben Profil ersetzt sie, auch beim Wechsel der Umgebung (`--env prod` →
`--env dev`) oder des Vereins. Wer zwei Anmeldungen nebeneinander braucht,
etwa Prüferin und Kassier (Vier-Augen-Freigabe) oder PROD und DEV, wählt
über die Umgebungsvariable `COMVENIO_CLI_PROFILE` ein zweites Profil:

```powershell
# PowerShell: nur in diesem Fenster
$env:COMVENIO_CLI_PROFILE = "dev"
comvenio login --env dev
comvenio whoami
```

```bash
# Bash: für einen einzelnen Befehl oder die ganze Shell
COMVENIO_CLI_PROFILE=dev comvenio login --env dev
export COMVENIO_CLI_PROFILE=dev
comvenio whoami
```

Jedes Profil hat eine eigene Statusdatei `~/.comvenio-cli-state.<profil>.json`
und einen eigenen Eintrag im Zugangsdatenspeicher: unter Windows die Datei
`%APPDATA%\Comvenio\cli-oauth.<profil>.dpapi`, unter macOS und Linux einen
Eintrag des Dienstes `comvenio-cli-oauth` mit dem Profilnamen als Konto. Ohne
die Variable (oder leer) gilt das Profil `default` mit den bisherigen Orten
`~/.comvenio-cli-state.json` und `cli-oauth.dpapi`. Eine Anmeldung in einem
anderen Profil lässt sie unberührt.

Erlaubt sind Kleinbuchstaben, Ziffern und Bindestrich, höchstens 32 Zeichen,
beginnend mit Buchstabe oder Ziffer. Jeder andere Wert bricht mit
„COMVENIO_CLI_PROFILE ist ungültig: …“ ab.

Ein Skript, das schreibt, kann jeden Aufruf an eine Gegenstelle binden:
`COMVENIO_EXPECT_CONNECTOR` nennt die Connector-Adresse, wie sie
`comvenio whoami --json` unter `connectorUrl` zeigt (etwa
`https://mcpdev.comvenio.app/cli`), `COMVENIO_EXPECT_CLUB` den Verein. Der
Aufruf prüft beides gegen die Anmeldung, die er selbst geladen hat, und bricht
ohne Aufruf ab, wenn sie eine andere Adresse (auch einen anderen Port oder ein
anderes Schema) oder einen anderen Verein nennt — etwa nach einem neuen
`comvenio login` mitten im Lauf.

### Ohne Browser anmelden (Maschinen-Grant)

Skripte, CI-Läufe und Server melden sich nicht über den Browser an, sondern
mit einem Maschinen-Grant des Vereins. Ein Vereinsadmin mit dem Recht,
Vereinseinstellungen zu verwalten, legt ihn in der Web-App unter
Vereinseinstellungen → „Automation“ an: Name, wenige Scopes und ein Ablauf
von 30, 90 oder 365 Tagen. Client-ID (`cvg_client_…`) und Secret (`cvgs_…`)
werden genau einmal angezeigt.

```bash
export COMVENIO_CLIENT_ID=cvg_client_…
export COMVENIO_CLIENT_SECRET=cvgs_…
comvenio whoami --json
comvenio action list --json
```

Sind beide Variablen gesetzt, holen `whoami` und `action list|call|confirm`
damit einen kurzlebigen Zugang und halten ihn nur im Speicher; es wird nichts
in die Datei `~/.comvenio-cli-state.json` oder den Zugangsdatenspeicher
geschrieben, und die Variablen haben Vorrang vor einer gespeicherten
Anmeldung. Das Secret wird nie als Argument angenommen, weil es sonst in der
Shell-Historie stünde; im CI gehört es in die geschützten Geheimnisse des
Laufs. Ein Grant für die Testumgebung braucht zusätzlich
`COMVENIO_ENV=dev` (ohne Angabe gilt `prod`).

Der Grant handelt mit den Rechten der Person, die ihn angelegt hat, und nie
mit mehr als seinen Scopes; verliert sie Rechte, verliert der Grant sie mit.
`admin.write`, `role.write`, `connector.grants` und `member.read.details`
sind für Maschinen-Grants gesperrt. Kritische Actions verlangen auch hier den
zweiten Schritt `action confirm`. Die übrigen Befehle ohne Action laufen mit
einem Maschinen-Grant nicht.

Ist ein Grant widerrufen oder abgelaufen oder wurde sein Secret erneuert,
meldet die CLI `AUTH_REQUIRED`; fehlt eine der beiden Variablen, nennt die
Meldung sie.

### Mit Actions arbeiten

```bash
comvenio action list --json
comvenio action call cai.event.01.list \
  --input '{"range":{"from":"2026-07-24","to":"2026-08-01","timezone":"Europe/Berlin","from_inclusive":true,"to_exclusive":true}}' \
  --json
```

`action list` liefert nur Actions, die für die aktuelle Anmeldung, den Verein,
die Scopes und die aktuellen Rechte tatsächlich sichtbar sind. Action-Kennung
und Eingabeschema stammen aus dem serverseitigen Vertrag der jeweiligen
Action. Schreibende Actions erhalten einen Wiederholungsschutz; kritische
Änderungen brauchen zusätzlich `action confirm` mit einer kurzlebigen
Vorschau. Verein, Nutzeridentität und Scopes lassen sich dabei nicht über die
Eingabe überschreiben — `club_id` gehört deshalb nie in `--input`.

### KI-Assistenten verbinden (Connector)

Claude, ChatGPT und andere Assistenten mit MCP-Unterstützung arbeiten ohne
CLI direkt mit Comvenio. Im Assistenten einen eigenen Connector
(„Custom Connector“ bzw. „Connector hinzufügen“) mit der Adresse
`https://mcp.comvenio.app/mcp` anlegen; der Assistent öffnet danach die
Comvenio-Anmeldung im Browser, dort Verein wählen und die angefragten Scopes
bestätigen. Der Connector nutzt dieselben Actions, Scopes und Bestätigungen
wie die CLI; Verein und Rechte kommen aus dieser Anmeldung und der Rolle im
Verein. Die Kundenhilfe (`comvenio_hilfe`) steht dort auch ohne Anmeldung
bereit. Trennen: den Connector im Assistenten entfernen.

### Identität prüfen

```bash
comvenio whoami --json
```

Die Ausgabe enthält unter anderem Nutzerkennung, E-Mail, Name, Vereinskennung
und Umgebung. Bei einem kurzzeitigen Ausfall der Identitätsprüfung darf
`whoami` zwischengespeicherte Angaben zeigen; ein abgelaufener oder
fehlender Zugang wird davon unabhängig weiterhin korrekt gemeldet.

### Abmelden

```bash
comvenio logout --json
```

`logout` widerruft die Anmeldung serverseitig und entfernt anschließend den
lokalen Zugangsdatensatz. Schlägt der serverseitige Widerruf vorübergehend
fehl, erscheint eine Warnung; die lokale Anmeldung wird trotzdem entfernt.

### Vereinsinformationen lesen

Noch nicht als Action verfügbar — in der Web-App erledigen. Dort stehen Name,
Kurzname, Adresse, E-Mail, Telefon, Website und Gründungsdatum des Vereins.

### Öffentliche Vereinsorgane und Impressum prüfen

Noch nicht als Action verfügbar — in der Web-App erledigen. Dort lassen sich
freigegebene Vereinsorgane mit ihren Positionen und die öffentlichen
Impressumsangaben des Vereins einsehen.

### Vereinsprofil und Einstellungen ändern

```bash
comvenio action call cai.club.03.settings --input '{}' --json
comvenio action call cai.club.02.update \
  --input '{"changes":{"name":"Neuer Vereinsname"}}' \
  --json
comvenio action call cai.club.04.settings_update \
  --input '{"settings":{"notification_settings":{"notification_frequency":"weekly"}}}' \
  --json
```

`cai.club.02.update` übergibt in `changes` einen teilweisen Profil-Datensatz.
Gültige Felder sind unter anderem Name, Beschreibung, Adresse, Ort,
Postleitzahl, Land, Region, Telefonnummer, E-Mail, Website, Gründungsdatum,
Adressen zu sozialen Netzwerken, Standardsprache, Standard-Zeitzone und die
verantwortliche Person. `cai.club.04.settings_update` führt mit `settings`
eine Feld-für-Feld-Zusammenführung durch für diese Bereiche:
`organization_type`, `design_settings`, `features`, `homepage_config`,
`privacy_settings`, `contact_info`, `seo_settings`, `notification_settings`
und `locale_settings`.

### Abteilungen verwalten

```bash
comvenio action call cai.club.06.department_list --input '{}' --json
comvenio action call cai.club.06.department_list --input '{"tree":true}' --json
comvenio action call cai.club.07.department_show \
  --input '{"department_id":"<department-id>"}' \
  --json
comvenio action call cai.club.08.department_add \
  --input '{"department":{"name":"Dart","description":"Dart-Abteilung","slug":"dart","color_theme_1":"#123456","parent_department_id":null,"is_default":false}}' \
  --json
comvenio action call cai.club.09.department_update \
  --input '{"department_id":"<department-id>","changes":{"name":"Dart"}}' \
  --json
```

Beim Ändern sind zusätzlich die verantwortliche Person und eine neue
übergeordnete Abteilung erlaubt. Der Verein wird beim Anlegen aus dem
aktiven Anmeldekontext übernommen.

Löschen ist kritisch und läuft über Vorschau und Bestätigung:

```bash
comvenio action call cai.club.10.department_delete \
  --input '{"department_id":"<department-id>"}' \
  --json
# Antwort enthält preview_id und confirmation_token
comvenio action confirm \
  --preview-id <preview-id> \
  --confirmation-token=<token> \
  --idempotency-key <key>
```

### Organigramm: Positionen pflegen

Die Positionen des Vereins (etwa Obmann, Kassier, Schriftführer) sind die
Grundlage des Organigramms auf der Vereinshomepage. Lesen dürfen alle
Mitglieder; anlegen, ändern und löschen braucht das Recht, die Bereiche des
Vereins zu verwalten.

```bash
comvenio action call cai.club.32.position_list --input '{}' --json
comvenio action call cai.club.33.position_create   --input '{"position":{"name":"Kassier","description":"Führt die Vereinskasse","max_count":1,"order_index":2}}'   --json
comvenio action call cai.club.34.position_update   --input '{"position_id":"<position-id>","changes":{"order_index":1}}'   --json
```

Eine Position kann einem Organ (`group_id`) und einer Abteilung
(`department_id`) zugeordnet sein; beide müssen zum eigenen Verein gehören.
`max_count` begrenzt, wie viele Personen die Position innehaben. Die
Standard-Position des Vereins lässt sich weder ändern noch löschen. Löschen ist
kritisch und läuft über Vorschau und Bestätigung:

```bash
comvenio action call cai.club.35.position_delete   --input '{"position_id":"<position-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token>   --idempotency-key <schlüssel> --json
```

### Messenger: Kanäle und Nachrichten

Die Kanäle des Vereins im Messenger lesen, einen neuen Kanal anlegen, die
Nachrichten eines Kanals lesen und eine Nachricht schreiben. Direktnachrichten
zwischen zwei Personen erscheinen hier nicht. Welche Kanäle du siehst und wo du
schreiben darfst, entscheiden wie in der App deine Rechte im Verein und im
Kanal.

```bash
comvenio action call cai.club.36.channel_list --input '{}' --json
comvenio action call cai.club.38.message_list   --input '{"channel_id":"<kanal-id>","limit":20}' --json
```

Eine Seite enthält höchstens 100 Nachrichten, die neuesten zuerst; mit
`cursor` aus der Antwort und `direction` (`before` oder `after`) blätterst du
weiter. Jede Nachricht sagt mit `own`, ob du sie geschrieben hast; wer die
übrigen geschrieben hat, zeigt die App. Erwähnungen von Personen erscheinen als
`@Erwähnung`. Direktnachrichten und persönliche Chats lassen sich hier weder
lesen noch beschreiben; in Kanälen, in denen du nur lesen darfst, wird nichts
gesendet.

Einen Kanal anlegen und eine Nachricht senden ist kritisch, weil andere
Mitglieder es sehen und benachrichtigt werden können:

```bash
comvenio action call cai.club.37.channel_create   --input '{"channel":{"name":"Festausschuss","description":"Planung Sommerfest","channel_type":"group","visibility":"member"}}'   --json
comvenio action call cai.club.39.message_post   --input '{"channel_id":"<kanal-id>","content":"Servus beinand, Treffen am Freitag um 19 Uhr."}'   --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token>   --idempotency-key <schlüssel> --json
```

`channel_type` ist `group` (alle schreiben) oder `announcement`
(Ankündigungen); `visibility` ist `public`, `member` (Vorgabe), `department`
(dann mit `department_id`) oder `private`.

### Vereinsdesign setzen

`cai.club.05.design` führt die Design-Einstellungen in `design_settings`
zusammen: nicht angegebene Felder bleiben erhalten. Die vollständigen Felder
— Farben, Schrift, Abstand, eigenes CSS, Kopfzeile — stehen im Schema:
`comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"design"}'`.

```bash
comvenio action call cai.club.05.design \
  --input '{"design_settings":{"homepage_theme":"modern","homepage_template":"flex","primary_color":"#123456","accent_color":"#e7b23c"}}' \
  --json
```

Schriften für Web und App legen die Schriftrollen in `tokens.type` fest:
`source: plattform` für die Familien der Schriftpaare (Merriweather, Lato,
Oswald, Open Sans, Nunito, Montserrat, Source Sans 3), `source: system` für
`serif`, `sans-serif` oder `system-ui`, `source: verein` für eine hochgeladene
Vereinsschrift mit `font_id` aus `design_settings.fonts`. Die App lädt
Vereinsschriften nur als TTF.

```bash
comvenio action call cai.club.05.design \
  --input '{"design_settings":{"tokens":{"type":{"heading":{"family":"Merriweather","source":"plattform","weight":700},"body":{"family":"Lato","source":"plattform"}}}}}' \
  --json
```

### Vereinsschrift hochladen

`cai.club.15.font_upload` lädt eine eigene Schrift (TTF oder WOFF2, höchstens
2 MB, mit Lizenzangabe) hoch und trägt sie in `design_settings.fonts` ein. Die
Antwort nennt die `font_id`; sie gehört danach in `tokens.type` mit
`source: verein`. Eine Schrift derselben Familie wird ersetzt, Rollen, die
sie nutzten, zeigen danach auf die neue Datei; eine neue Familie kommt hinzu, die
Zahl der Familien ist nicht begrenzt. Die App lädt nur TTF. `cai.club.03.settings` nennt in
`design_settings.font_hinweise` Rollen, deren Schrift nicht im Register steht.

```bash
comvenio action call cai.club.15.font_upload \
  --file ./JagaSerif.ttf \
  --input '{"club_id":"<club-id>","family":"Jaga Serif","lizenz":"SIL OFL 1.1"}' \
  --json
```

Vor dem Hochladen ohne Schnitt prüft der Auftrag, ob eine Veranstaltungsseite
oder ein Design-Thema die bisherige Schrift derselben Familie nutzt. Dann bricht
er mit `CONFLICT` ab, bevor die Datei verbraucht ist: Die Seite verlöre sonst ihre
Schrift, weil die Familie eine neue Kennung bekäme. Stattdessen als Schnitt
hochladen (`weight` und `style`); dann behält die Familie ihre Kennung.

### Vereinsdaten für Comvenio Studio freigeben

Ein Verein kann Comvenio Studio (Produkt von TES) erlauben, ausgewählte Quellen
seiner öffentlichen Daten für einen Studio-Bereich zu lesen (Vertrag
`club-data-read` v1 § 4). Alle drei Actions brauchen das vereinsweite Recht
`manage_club_settings` als echte Vereinsrolle; ein Recht nur in einer Abteilung
oder ein Betreiberzugang genügt nicht.

- `cai.club.42.studio_share_get` zeigt die aktive Freigabe, die letzten
  beendeten und die Snapshot-Nachweise.
- `cai.club.43.studio_share_set` erteilt oder ändert die Freigabe: Bereichskennung
  `studio_space_id` (steht in Comvenio Studio im Bereich des Vereins), Quellen
  `sources` aus `club_profile`, `events`, `event`, `program`, `areas`,
  `festival_head`, `travel`, `faq`, `sponsors`, `menu`, `news` und optional ein
  Zweck `note` (höchstens 200 Zeichen, keine Personendaten). Andere Quellen für
  denselben Bereich ersetzen die Freigabe; ein anderer Bereich widerruft die
  bisherige und beginnt eine neue.
- `cai.club.44.studio_share_revoke` widerruft die aktive Freigabe.

Erteilen, Ändern und Widerrufen liefern zuerst eine Vorschau; sie nennt
Empfänger, Quellen, Umfang, Kopien und Widerruf. Wirksam wird erst
`comvenio action confirm`. Hat sich die Freigabe seit der Vorschau geändert,
sendet die Bestätigung nichts (`CONFLICT` `share_changed`).

```bash
comvenio action call cai.club.42.studio_share_get --json
comvenio action call cai.club.43.studio_share_set   --input '{"studio_space_id":"<bereich>","sources":["events","program"]}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token>   --idempotency-key <schlüssel> --json
comvenio action call cai.club.44.studio_share_revoke --json
```

### Anmeldung mit Comvenio für Comvenio Studio erlauben

Mitglieder ab 18 Jahren können sich in Comvenio Studio mit ihrem Comvenio-Konto
anmelden und dabei selbst entscheiden, ob Comvenio ihre Mitgliedschaft (Name und
Kennung des Vereins) an Comvenio Studio gibt. Dafür muss die Vereinsleitung es
einmal erlauben; ohne Erlaubnis bleibt der Verein dort unsichtbar (Vertrag
`comvenio-sign-in` v3 § 4.9, Altersgrenze v4 § 1). Alle drei Actions brauchen
das vereinsweite Recht `manage_club_settings` als echte Vereinsrolle, auch das
Lesen.
Die drei Actions sind nur auf DEV freigeschaltet, bis die Anmeldung mit Comvenio
(v3) auf PROD geht; auf PROD kennt der Connector sie noch nicht.

- `cai.club.45.studio_sign_in_permission_get` zeigt die aktive Erlaubnis, die
  letzten 20 zurückgenommenen und den aktuellen Text für die Vereinsleitung
  (`notice`, Fassung `verein-2`, mit Prüfsumme).
- `cai.club.46.studio_sign_in_permission_set` erlaubt die Anmeldung. Eine Eingabe
  außer `club_id` gibt es nicht: die Bestätigung bindet sich an die Prüfsumme des
  Textes, den die Vorschau genannt hat. Ist die Erlaubnis schon aktiv, ändert sich
  nichts.
- `cai.club.47.studio_sign_in_permission_revoke` nimmt die Erlaubnis zurück; bei
  keiner neuen Anmeldung gibt Comvenio den Verein dann noch weiter.

Erlauben und Zurücknehmen liefern zuerst eine Vorschau. Die Vorschau der
Erlaubnis zeigt den Text `verein-2` Absatz für Absatz wörtlich, so weit er in die
Vorschau passt; den vollständigen Text liest man vorher mit
`cai.club.45.studio_sign_in_permission_get` (`notice.paragraphs`). Hat sich der
Text oder der Stand seit der Vorschau geändert, sendet die Bestätigung nichts
(`CONFLICT` `notice_outdated` oder `permission_conflict`). Ob der Verein das
erlauben darf und wie er seine Mitglieder informiert, verantwortet der Verein.

```bash
comvenio action call cai.club.45.studio_sign_in_permission_get --json
comvenio action call cai.club.46.studio_sign_in_permission_set --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token>   --idempotency-key <schlüssel> --json
comvenio action call cai.club.47.studio_sign_in_permission_revoke --json
```

### Instagram-Verbindungen ansehen, prüfen und trennen (nur DEV)

`cai.club.48.social_connections` zeigt die Instagram-Konten, über die der Verein
Beiträge zu seinen Veranstaltungen veröffentlichen kann. Nötig ist das Recht
`manage_club_settings`. Verbinden geht nicht im CLI: Dafür meldet sich ein Mensch
im Browser bei Instagram an.

- `list` nennt alle Verbindungen des Vereins, auch beendete: `id`,
  `instagram_username`, `status` (`active` oder `inactive`), `lock_reason` (warum
  sie beendet ist), `created_at` und `access_expires_at` (bis wann der Zugang
  gilt). `available: false` heißt, das Verbinden ist auf dieser Umgebung nicht
  eingeschaltet.
- `check` fragt Instagram, ob das Konto noch für Comvenio freigegeben ist.
  `connection_ok: false` nennt den Grund in `lock_reason`; ist der Zugang
  ungültig, beendet Comvenio die Verbindung dabei. Ist Instagram nicht
  erreichbar, ändert sich nichts (`social_instagram_unavailable`).
- `disconnect` (mit Bestätigung) trennt die Verbindung. Geplante Beiträge werden
  gesperrt (`locked_publications` nennt die Zahl); schon veröffentlichte bleiben
  bei Instagram stehen.

```bash
comvenio action call cai.club.48.social_connections --input '{"operation":"list"}' --json
comvenio action call cai.club.48.social_connections --input '{"operation":"check","connection_id":"<verbindungs-id>"}' --json
comvenio action call cai.club.48.social_connections --input '{"operation":"disconnect","connection_id":"<verbindungs-id>"}' --json
```

### Vereinsschrift entfernen

`cai.club.40.font_remove` nimmt eine Familie aus `design_settings.fonts`. Der
Aufruf liefert zuerst eine Vorschau; entfernt wird erst mit `comvenio action
confirm`. Abgelehnt wird mit `CONFLICT`, solange eine Schriftrolle in
`tokens.type`, eine Veranstaltungsseite oder ein Design-Thema die Familie nutzt;
die Meldung nennt die Stellen. Erst dort auf eine andere Schrift umstellen (die
Rolle mit `cai.club.05.design`), dann entfernen. Die Schriftdateien bleiben
gespeichert und öffentlich abrufbar und stehen weiter in der Dateiliste des
Vereins. Die Familie lässt sich mit ihnen wieder eintragen oder neu hochladen.
Einzelne Schnitte lassen sich noch nicht entfernen.

```bash
comvenio action call cai.club.40.font_remove   --input '{"font_id":"<font-id>"}'   --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token>   --idempotency-key <schlüssel> --json
```

Eine Schriftliste ohne eine eingetragene Familie über `cai.club.04` oder
`cai.club.05` lehnt Comvenio ab (`CONFLICT`): Zum Ändern immer die vollständige
Liste aus `cai.club.03.settings` senden, zum Entfernen diese Action nehmen.

Vor jeder Design-Änderung anschließend die Homepage-Vorschau und -Prüfung
verwenden. Der vollständige Ablauf für die öffentliche Seite steht im Artikel
zur Vereins-Homepage.

### Vereinslogo pflegen

Noch nicht als Action verfügbar — in der Web-App erledigen. Das zuletzt dort
hochgeladene Logo gilt sofort überall, wo die Plattform das Vereinslogo
zeigt: Kopfzeile der Homepage, Bild-Widget mit Vereinslogo als Quelle,
Vereinsauswahl.

### Feedback an Comvenio senden

Fehler, Verbesserungen und Wünsche gehen direkt an das Comvenio-Team — wie
„Feedback geben“ in Web und App. Art ist `ERROR`, `IMPROVEMENT`, `WISHLIST`
oder `FEEDBACK`; der Betreff ist freiwillig (höchstens 200 Zeichen). Der
Aufruf liefert eine Vorschau, gesendet wird erst mit `comvenio action
confirm`. Das CLI vermerkt, über welchen KI-Assistenten und welche
CLI-Version das Feedback kam; Verein und Personen werden nicht mitgeschickt.
Eigene Feedbacks mit Stand und Antwort des Teams liest `cai.feedback.02.list`.

### Chronik-Abgleich (nur Plattform-Admins)

`cai.chronicle.01.backfill` trägt in der Chronik der Personen nach, was die
Vereine im Mitgliederbestand führen: Mitgliedschaften, Ehrungen und Ämter. Der
Abgleich läuft über alle Vereine und ist deshalb nur für die Rolle
`MasterAdmin` frei; alle anderen bekommen `FORBIDDEN`. Er legt nur fehlende
Einträge an, ein zweiter Lauf ändert nichts. Der Aufruf liefert eine Vorschau,
gestartet wird erst mit `comvenio action confirm`. Die Antwort nennt nur Zahlen
(`members`, `created`, `updated`, `failed`, `users`). Ein zweiter Lauf
korrigiert Titel und Datum der Einträge, die der Abgleich selbst angelegt hat.

### Test-Personas (nur Entwicklungsumgebung)

Auf der Entwicklungsumgebung legt ein Vereinsadmin Test-Personas an: ein Konto,
eine Mitgliedschaft mit der Rolle Mitglied und einen Maschinen-Grant, der als
diese Person handelt. Die Persona-Befehle arbeiten immer gegen die feste
Entwicklungsumgebung, auch wenn die Anmeldung, ein Profil oder eine Variable
etwas anderes nennt; die Anmeldung des Admins muss mit `comvenio login --env dev`
entstanden sein, sonst wird nichts gesendet. Sind `COMVENIO_CLIENT_ID` oder
`COMVENIO_CLIENT_SECRET` gesetzt, verweigern `create`, `found-club`, `delete` und
`forget` (`PERSONA_MACHINE_GRANT_SET`); `COMVENIO_EXPECT_CLUB` bindet sie an den
erwarteten Verein.

```bash
comvenio persona create --first-name Gast --json        # Persona im angemeldeten Verein
comvenio persona found-club --first-name Gast --club-name "FEST-SIM Verein" --yes --json
comvenio persona reissue --persona <user_id> --yes --json  # Zugang neu ausstellen (anderer Rechner)
comvenio persona password --persona <user_id> --json   # Kennwort für das Anmeldeformular
comvenio persona birthdate --persona <user_id> --date 2010-06-15 --json   # oder --clear
comvenio persona join-club --persona <user_id> --club <club_id> --json
comvenio persona leave-club --persona <user_id> --club <club_id> --yes --json
comvenio persona web-login --persona <user_id> --app <arbeitsbaum> --session <name>
comvenio persona web-logout --session <name>
comvenio persona delete --persona <user_id> --yes --json
comvenio persona forget --json                          # Einträge ohne Persona entfernen
```

- **Geheimnisse bleiben lokal.** Das CLI erzeugt das Grant-Secret und das
  Kennwort selbst und legt beide nur im Schlüsselbund des Betriebssystems ab
  (Dienst `comvenio-cli-persona`, Name `dev|<user_id>`). Gesendet wird beim
  Anlegen nur der SHA-256 des Secrets, beim Setzen des Kennworts nur sein
  bcrypt-Hash. Keine Ausgabe zeigt ein Secret oder Kennwort. Ohne Schlüsselbund
  speichert das CLI nichts, auch nicht in einer Datei.
- **Zugang neu ausstellen.** `persona reissue` widerruft den Zugang der Persona
  und stellt einen neuen für dieselbe Persona aus, etwa für einen zweiten Rechner
  oder nach Verlust des Schlüsselbunds (nur mit `--yes`, mit Vorschau). Das neue
  Secret liegt zuerst als vorbereiteter Eintrag (`dev|reissue|<user_id>`) im
  Schlüsselbund; ist der Ausgang unklar (`PERSONA_REISSUE_UNKNOWN`,
  `PERSONA_REISSUE_RATE`), denselben Befehl später wiederholen, er nimmt dasselbe
  Secret. Danach ist das Kennwort auf diesem Rechner unbekannt: `persona password`
  ausführen. Der Zugang anderer Rechner endet; dort räumt `persona forget` auf.
- **Kennwort.** `persona password` meldet sich mit dem Grant der Persona an und
  setzt ein neues Zufallskennwort. Ist der Ausgang unbekannt (`OUTCOME_UNKNOWN`),
  den Befehl wiederholen; bis dahin verweigert `web-login`.
- **Geburtsdatum und Testfamilie** (Vertrag dev-personas-kennwort v2 § E, nur DEV).
  `persona birthdate`, `persona join-club` und `persona leave-club` laufen wie
  `persona password` mit dem Grant der Persona aus dem Schlüsselbund und prüfen,
  dass das Token genau diese Persona nennt. Mit `COMVENIO_AS_PERSONA` einer anderen
  Persona brechen sie mit `PERSONA_ACT_AS_MISMATCH` ab, bevor etwas gelesen wird.
  - `birthdate --date JJJJ-MM-TT` setzt das Geburtsdatum (1900-01-01 bis heute),
    `--clear` entfernt es. Eine andere Form ergibt `PERSONA_BIRTHDATE_INVALID`.
    Die Ausgabe ist nur `{user_id, birthdate_set}` (v2.1 § 2.15): Der Tag erscheint
    in keiner Ausgabe, keiner Fehlermeldung und keinem Action-Ergebnis; er steht
    nur im Shell-Verlauf des aufrufenden Rechners.
  - `join-club --club <club_id>` tritt einem Verein derselben Testfamilie bei
    (gleiche Gründungsherkunft, in der Freigabeliste des Durchlaufs, nicht der
    eigene Verein); die Persona wird dort Mitglied, ohne Grant. Sonst
    `PERSONA_FAMILY_ONLY`; ein schon vorhandener Eintrag ergibt `PERSONA_MEMBER_CONFLICT`.
  - `leave-club --club <club_id>` zeigt ohne `--yes` nur die Vorschau und ändert
    nichts; mit `--yes` tritt die Persona aus. Aus dem eigenen Verein:
    `PERSONA_HOME_CLUB`; ohne Mitgliedschaft `PERSONA_NOT_MEMBER`; hat der Verein
    die Mitgliedschaft verändert (weitere Rolle, Abteilung, Position, Foto):
    `PERSONA_MEMBERSHIP_CHANGED`, dann bereinigt der Verwalter des Vereins von Hand.
  - Die Fehlercodes des Dienstes kommen unverändert als CLI-Fehlercode an
    (`PERSONA_SELF_ONLY`, `PERSONA_CLUB_NOT_ALLOWED`, `PERSONA_NOT_FOUND`, …),
    seit v2.1 auch `PERSONA_SCOPE_REQUIRED` (Zugang ohne `club.write`; Persona
    durch einen Verwalter löschen lassen), `PERSONA_NOT_ACTIVE` (kein aktiver
    Zugang; `persona reissue` oder `persona delete`) und `PERSONA_JOIN_UNFINISHED`
    (Beitritt angelegt, aber verborgen; mit `leave-club --yes` beenden, dann erneut
    beitreten). Jede Meldung nennt den nächsten Schritt und keinen Verein
    (`docs/fehlerbilder.md`).
  - **Ungewisser Ausgang** (`OUTCOME_UNKNOWN` nach 502/503, v2.1 § 2.13):
    `birthdate` ist wiederholbar (derselbe Wert ist unschädlich). Vor einem
    erneuten `join-club` zuerst die Mitgliederliste des Zielvereins lesen; ein
    Eintrag je Verein und Konto ist gesichert, eine Wiederholung bei schon
    bestehendem Eintrag ergibt `PERSONA_MEMBER_CONFLICT`. Ein wiederholtes
    `leave-club` nach Erfolg ergibt `PERSONA_NOT_MEMBER`, das heißt „schon beendet“.
- **Löschen mit Familienvereinen.** `persona delete` beendet zuerst die
  Mitgliedschaften in Vereinen der Testfamilie. `PERSONA_FOREIGN_MEMBERSHIP`: Die
  Persona ist auch Mitglied außerhalb der Familie; nichts wurde gelöscht, der
  Verwalter dieses Vereins beendet die Mitgliedschaft von Hand, danach
  `persona delete` erneut. `PERSONA_MEMBERSHIP_CHANGED`: Eine Familienmitgliedschaft
  wurde verändert; Zugang und Konto bleiben, nach der Bereinigung setzt derselbe
  Befehl fort. Beide Meldungen nennen keinen Verein. Seit v2.1:
  `PERSONA_DEPENDENTS_REMAIN` (eine Gründungs-Persona geht erst nach den
  Personas, die sie in ihrem Testverein angelegt hat; diese zuerst löschen) und
  `PERSONA_BINDING_AMBIGUOUS` (Zugänge in mehr als einem Verein; nichts geändert,
  Bereinigung von Hand durch den Betrieb der Plattform).
- **Anmelden im Browser.** `web-login` startet die Web-App aus dem Arbeitsbaum
  und einen Browser, der nur die eigene Maschine und die Entwicklungsumgebung
  erreicht, und meldet die Persona über das normale Formular an („Angemeldet
  bleiben“ aus). Die Ausgabe nennt die CDP-Adresse auf der eigenen Maschine zur Übernahme
  durch ein Browser-Werkzeug. Der Befehl bleibt stehen; endet er (Strg+C oder
  `web-logout`), endet der Browser. Setzt eine `.env*`-Datei des Arbeitsbaums
  den Dev-Proxy auf ein fremdes Ziel, bricht er mit `PERSONA_APP_NOT_DEV` ab.
  Das Kennwort geht nur an die Anmeldung der Entwicklungsumgebung; will die
  Web-App es woandershin schicken, wird der Versand gesperrt
  (`PERSONA_LOGIN_TARGET_NOT_DEV`). `web-login` braucht Node und Chromium und
  läuft aus dem Quellstand des CLI (`bun link`); die eigenständige Programmdatei
  meldet `PERSONA_BROWSER_UNAVAILABLE`. Ist das Ende einer Sitzung nicht
  bestätigt, bleibt ihr Eintrag, und `web-logout` kann wiederholt werden.
- **Fehler** nennen einen festen Code (`PERSONA_…`) in der Detailzeile, nie den
  Text des Browsers oder eines Servers.
- `found-club` und `delete` brauchen `--yes`; ohne wird nichts gesendet.
  `delete` entfernt den Schlüsselbund-Eintrag erst, wenn das Löschen bestätigt
  ist. `forget` entfernt einen Eintrag nur, wenn die Persona nicht mehr gelistet
  ist und ihr Grant abgelehnt wird; alles andere bleibt als ungeprüft stehen.
- Als Actions: `cai.persona.01.create` und `cai.persona.04.found_club` verlangen
  `client_secret_hash`, `cai.persona.02.list` zeigt die Personas des Vereins,
  `cai.persona.03.delete` widerruft den Grant, beendet die Mitgliedschaft und
  entfernt das Konto, `cai.persona.05.password` setzt nur die Persona selbst,
  `cai.persona.06.reissue` stellt den Zugang einer Persona neu aus (mit Bestätigung),
  `cai.persona.07.birthdate`, `cai.persona.08.club_join` und
  `cai.persona.09.club_leave` (mit Bestätigung) handeln nur für die Persona selbst;
  der Zielverein heißt dort `target_club_id`, weil `club_id` immer der Verein der
  Anmeldung ist.

Mehr Rechte als Mitglied bekommt eine Persona mit `cai.role.09.assign`; die Zuweisung
antwortet zuerst mit einer Vorschau, die `comvenio action confirm` ausführt. Für die
Vereinsfinanzen (zum Beispiel die Freigabe eines Kassenberichts als zweite
Person) muss die Rolle für den ganzen Verein gelten (`scope` `club`). Mit einer
Rolle nur für eine Abteilung antwortet der Finanz-Hub mit `PERMISSION_DENIED`.
Zum Lesen verschlüsselter Finanzdaten koppelt die Persona zusätzlich ihr Gerät
(`comvenio finance pair`), und eine Person mit Zugang gibt ihm in der Web-App
unter Datenhoheit → Verschlüsselung „Zugang“.

**Als Persona handeln.** Mit `COMVENIO_AS_PERSONA=<user_id>` handelt jeder Befehl
als diese Persona, etwa `finance pair`, `finance key-status`, jeder Finanzbefehl
(er entsperrt vorher selbst) oder `action call`. Das
CLI liest Grant und Secret der Persona im Prozess aus dem Schlüsselbund und meldet
sich damit an der festen Entwicklungsumgebung an; das Secret erscheint weder in
einer Variablen noch in Argumenten oder Ausgaben, und kein Kindprozess erbt es.
Weiterleitungen werden nicht verfolgt. Gehört das Token nicht zum Verein der
Persona im Schlüsselbund, wird es nicht übernommen (`PERSONA_CLUB_MISMATCH`). Die
Persona hat ihren eigenen Geräteschlüssel, getrennt von dem des Admins und
unabhängig vom Profil; `persona delete` (nach bestätigter Löschung) und
`persona forget` entfernen ihn mit. Schreibende Actions laufen wie sonst über
Vorschau und `comvenio action confirm`.

```bash
COMVENIO_AS_PERSONA=<user_id> comvenio finance pair --label "Persona Gast"
COMVENIO_AS_PERSONA=<user_id> comvenio action call cai.finance.01.plan_list --json
```

Der Befehl bricht mit festem Code ab, ohne etwas zu senden: ohne
Schlüsselbund-Eintrag `PERSONA_NOT_IN_KEYCHAIN`, bei `COMVENIO_ENV=prod`, einer
Anmeldung des Profils auf der Produktivumgebung oder einem anderen
`COMVENIO_EXPECT_CONNECTOR` `PERSONA_TARGET_NOT_DEV`, neben `COMVENIO_CLIENT_ID`
oder `COMVENIO_CLIENT_SECRET` `PERSONA_ACT_AS_CONFLICT`; ist die Variable gesetzt,
aber leer, `PERSONA_ACT_AS_EMPTY` (kein Rückfall auf die Anmeldung des Admins).
`login`, `logout`, `found-club` und `forget` verweigern bei gesetztem
`COMVENIO_AS_PERSONA` mit `PERSONA_ACT_AS_CONFLICT`, bevor sie die gespeicherte
Anmeldung berühren. `password` und `web-login` verweigern ein abweichendes
`--persona` mit `PERSONA_ACT_AS_MISMATCH`, bevor sie den Schlüsselbund lesen.
`create` und `delete` laufen bei gesetzter Variable als Gründungs-Persona (unten).

**Gründungs-Persona im eigenen Testverein.** Eine Persona, die ihren Verein mit
`persona found-club` gegründet hat, ist dort Gründerin: Ihr Grant trägt zusätzlich
`admin.write` und `role.write` (`whoami` zeigt sie), und der Testverein ist sofort
aktiv. Mit `COMVENIO_AS_PERSONA=<gründer>` legt sie weitere Personas als Mitglieder
ihres Vereins an, löscht sie wieder und vergibt Rollen. Das gilt nur auf der
Entwicklungsumgebung und nur in dem Verein, den sie selbst gegründet hat; der
Server prüft beides bei jedem Aufruf. Angelegte Personas sind gewöhnliche
Mitglieder ohne Gründerrechte; ihr Kennwort setzt jede selbst.

```bash
COMVENIO_AS_PERSONA=<gründer> comvenio persona create --first-name Kassier --json
comvenio persona password --persona <neue_user_id> --json
COMVENIO_AS_PERSONA=<gründer> comvenio action call cai.role.09.assign --input '{"member_id":"<member-id>","role_id":"<role-id>","scope":"club"}' --json
COMVENIO_AS_PERSONA=<gründer> comvenio persona delete --persona <neue_user_id> --yes --json
```

- Fehlt dem Token der Persona `admin.write` (keine Gründungs-Persona oder vor
  dieser Änderung gegründet), bricht `create`/`delete` mit
  `PERSONA_ACT_AS_NOT_FOUNDER` ab; gesendet wurde nur die Anmeldung, keine Action.
- `delete` für die Gründungs-Persona selbst oder mit `--founded-club` verweigert
  mit `PERSONA_ACT_AS_CONFLICT`. `found-club` bleibt Menschen vorbehalten.
- In einem anderen Verein antwortet der Server mit `PERMISSION_DENIED`
  (`PERSONA_FOUNDER_ONLY`).

Personas gibt es nur in freigegebenen Vereinen. Auf der Produktivumgebung
fehlen die Actions ganz.

### Kopf des eigenen Profils gestalten

Der Kopf des öffentlichen Profils zeigt ein Titelbild oder, ohne Bild, eine
Farbe mit Muster. Die `cai.profile.*`-Actions gelten immer für die angemeldete
Person, nie für andere — ein Vereinsrecht ist nicht nötig.

- `cai.profile.01.show` zeigt Gestaltung und Titelbild (`design`,
  `header_image`; beides `null`, solange nichts gesetzt ist).
- `cai.profile.02.design_update` setzt `farbe` (`#rrggbb`, `null` = Farbe des
  Vereins) und `muster` (`streifen`, `punkte` oder `keins`).
- `cai.profile.03.header_upload` lädt mit `--file` ein JPEG, PNG oder WebP bis
  10 MB als Titelbild hoch; es ersetzt das vorige. Dafür braucht die Anmeldung
  zusätzlich `files.import` und `files.write`.
- `cai.profile.04.header_remove` entfernt das Titelbild (Vorschau, dann
  `comvenio action confirm`); danach zeigt der Kopf wieder Farbe und Muster.

### Folgen und Folgeanfragen

Wer einer Person folgen will, stellt eine Folgeanfrage; erst wenn die Person
sie annimmt, gilt der Follow. Die `cai.follow.*`-Actions gelten immer für die
angemeldete Person — ein Vereinsrecht ist nicht nötig. Personen werden mit
ihrer Kennung (`user_id` bzw. `follower_id`) angegeben.

- `cai.follow.01.request` stellt eine Folgeanfrage (`status` `pending`).
- `cai.follow.02.unfollow` zieht eine offene Anfrage zurück oder entfolgt
  (Vorschau, dann `comvenio action confirm`).
- `cai.follow.03.status` zeigt den eigenen Stand zu einer Person
  (`follow_status` `none`, `pending` oder `accepted`) und ihre Zähler.
- `cai.follow.04.requests` listet offene Anfragen an dich,
  `cai.follow.05.requests_sent` deine gesendeten; `user` nennt Kennung, Vor-
  und Nachname der anderen Person.
- `cai.follow.06.accept` nimmt die Anfrage einer Person an;
  `cai.follow.07.reject` lehnt sie ab und `cai.follow.08.follower_remove`
  entfernt einen Follower (beide mit Vorschau und Bestätigung).
- `cai.follow.09.followers` und `cai.follow.10.following` listen die
  bestätigten Follower bzw. Gefolgten einer Person.

Listen nehmen `limit` (1–200) und `offset`. Der Dienst antwortet mit klaren
Gründen, zum Beispiel „Follow request already pending“, wenn schon eine
Anfrage offen ist.

### Eigene Benachrichtigungen lesen

`cai.notification.01.inbox` zeigt deine Benachrichtigungen, neueste zuerst —
auch solche ohne Verein wie Folgeanfragen (`club_id` ist dann `null`). Jeder
Eintrag nennt Thema (`kind`), `title`, `body`, `is_unread` und `created_at`;
`data` trägt bei Folgeanfragen die Kennung und den Namen der anderen Person. Mit `unread_only: true` kommen nur ungelesene, `limit` (1–200)
begrenzt die Anzahl.

## Beispiele

Anmeldung mit eingeschränkten Scopes, danach Identität prüfen:

```bash
comvenio login --scopes club.read,event.read --json
comvenio whoami --json
```

Bestehende Action mit Eingabe aufrufen:

```bash
comvenio action list --json
comvenio action call cai.event.01.list \
  --input '{"range":{"from":"2026-07-24","to":"2026-08-01","timezone":"Europe/Berlin","from_inclusive":true,"to_exclusive":true}}' \
  --json
```

Neue Abteilung anlegen:

```bash
comvenio action call cai.club.08.department_add \
  --input '{"department":{"name":"Dart","description":"Dart-Abteilung","slug":"dart","color_theme_1":"#123456","parent_department_id":null,"is_default":false}}' \
  --json
```

Wunsch an Comvenio senden (Vorschau, dann bestätigen) und Antworten lesen:

```bash
comvenio action call cai.feedback.01.create \
  --input '{"feedback":{"kind":"WISHLIST","subject":"Jahresserien","message":"Bitte Serien auf vorhandenen Vorlagen anlegen können."}}' \
  --json
comvenio action call cai.feedback.02.list --json
```

Kopf des eigenen Profils: Gestaltung setzen, Titelbild hochladen, ansehen:

```bash
comvenio action call cai.profile.02.design_update --input '{"design":{"farbe":"#1f5f3a","muster":"punkte"}}' --json
comvenio action call cai.profile.03.header_upload --file ./titelbild.jpg --json
comvenio action call cai.profile.01.show --json
```

## Befehle und Actions

<!-- gen:docs befehle -->

**login**

- Noch keine Action — dieser Bereich läuft über die Web-App.

**logout**

- Noch keine Action — dieser Bereich läuft über die Web-App.

**whoami**

- `cai.whoami.01.whoami` — whoami (lesen) · Scopes: `club.read`

**action**

- Noch keine Action — dieser Bereich läuft über die Web-App.

**club**

- `cai.club.02.update` — update (ändern) · Scopes: `admin.write`
- `cai.club.03.settings` — settings (lesen) · Scopes: `club.read`
- `cai.club.04.settings_update` — settings-update (ändern) · Scopes: `admin.write`
- `cai.club.05.design` — design (ändern) · Scopes: `admin.write`
- `cai.club.06.department_list` — department-list (lesen) · Scopes: `club.read`
- `cai.club.07.department_show` — department-show (lesen) · Scopes: `club.read`
- `cai.club.08.department_add` — department-add (ändern) · Scopes: `admin.write`
- `cai.club.09.department_update` — department-update (ändern) · Scopes: `admin.write`
- `cai.club.10.department_delete` — department-delete (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.club.13.forum_board_list` — forum-board-list (lesen) · Scopes: `club.read`
- `cai.club.14.forum_thread_list` — forum-thread-list (lesen) · Scopes: `club.read`
- `cai.club.15.font_upload` — font-upload (ändern) · Scopes: `club.read`, `admin.write`, `files.import`, `files.write`
- `cai.club.16.automation_list` — automation-list (lesen) · Scopes: `club.read`
- `cai.club.17.automation_options` — automation-options (lesen) · Scopes: `club.read`
- `cai.club.18.automation_show` — automation-show (lesen) · Scopes: `club.read`
- `cai.club.19.automation_runs` — automation-runs (lesen) · Scopes: `club.read`
- `cai.club.20.automation_create` — automation-create (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.club.21.automation_update` — automation-update (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.club.22.automation_pause` — automation-pause (ändern) · Scopes: `club.write`
- `cai.club.23.automation_resume` — automation-resume (ändern) · Scopes: `club.write`
- `cai.club.24.automation_run` — automation-run (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.club.25.automation_delete` — automation-delete (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.club.26.friendship_list` — friendship-list (lesen) · Scopes: `club.read`
- `cai.club.27.friendship_requests` — friendship-requests (lesen) · Scopes: `club.read`
- `cai.club.28.friendship_check` — friendship-check (lesen) · Scopes: `club.read`
- `cai.club.29.friendship_request` — friendship-request (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.club.30.friendship_respond` — friendship-respond (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.club.31.friendship_end` — friendship-end (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.club.32.position_list` — position-list (lesen) · Scopes: `club.read`
- `cai.club.33.position_create` — position-create (ändern) · Scopes: `admin.write`
- `cai.club.34.position_update` — position-update (ändern) · Scopes: `admin.write`
- `cai.club.35.position_delete` — position-delete (ändern mit Bestätigung) · Scopes: `admin.write`
- `cai.club.36.channel_list` — channel-list (lesen) · Scopes: `club.read`
- `cai.club.37.channel_create` — channel-create (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.club.38.message_list` — message-list (lesen) · Scopes: `club.read`
- `cai.club.39.message_post` — message-post (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.club.40.font_remove` — font-remove (ändern mit Bestätigung) · Scopes: `club.read`, `admin.write`
- `cai.club.41.event_copy_defaults` — list, set, reset (lesen, ändern, ändern mit Bestätigung) · Scopes: `club.read`, `admin.write`
- `cai.club.42.studio_share_get` — studio-share-get (lesen) · Scopes: `club.read`
- `cai.club.43.studio_share_set` — studio-share-set (ändern mit Bestätigung) · Scopes: `club.read`, `admin.write`
- `cai.club.44.studio_share_revoke` — studio-share-revoke (ändern mit Bestätigung) · Scopes: `club.read`, `admin.write`
- `cai.club.45.studio_sign_in_permission_get` — studio-sign-in-permission-get (lesen) · Scopes: `club.read`
- `cai.club.46.studio_sign_in_permission_set` — studio-sign-in-permission-set (ändern mit Bestätigung) · Scopes: `club.read`, `admin.write`
- `cai.club.47.studio_sign_in_permission_revoke` — studio-sign-in-permission-revoke (ändern mit Bestätigung) · Scopes: `club.read`, `admin.write`
- `cai.club.48.social_connections` — list, check, disconnect (lesen, ändern, ändern mit Bestätigung) · Scopes: `club.read`, `admin.write`

**feedback**

- `cai.feedback.01.create` — feedback create (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.feedback.02.list` — feedback list (lesen) · Scopes: `club.read`

**chronicle**

- `cai.chronicle.01.backfill` — chronicle backfill (ändern mit Bestätigung) · Scopes: `admin.write`

**profile**

- `cai.profile.01.show` — profile show (lesen) · Scopes: `club.read`
- `cai.profile.02.design_update` — profile design (ändern) · Scopes: `club.write`
- `cai.profile.03.header_upload` — profile header-upload (ändern) · Scopes: `club.write`, `files.import`, `files.write`
- `cai.profile.04.header_remove` — profile header-remove (ändern mit Bestätigung) · Scopes: `club.write`

**persona**

- `cai.persona.01.create` — persona create (ändern) · Scopes: `club.write`
- `cai.persona.02.list` — persona list (lesen) · Scopes: `club.read`
- `cai.persona.03.delete` — persona delete (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.persona.04.found_club` — persona found-club (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.persona.05.password` — persona password (ändern) · Scopes: `club.write`
- `cai.persona.06.reissue` — persona reissue (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.persona.07.birthdate` — persona birthdate (ändern) · Scopes: `club.write`
- `cai.persona.08.club_join` — persona join-club (ändern) · Scopes: `club.write`
- `cai.persona.09.club_leave` — persona leave-club (ändern mit Bestätigung) · Scopes: `club.write`

**follow**

- `cai.follow.01.request` — follow request (ändern) · Scopes: `club.write`
- `cai.follow.02.unfollow` — follow unfollow (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.follow.03.status` — follow status (lesen) · Scopes: `club.read`
- `cai.follow.04.requests` — follow requests (lesen) · Scopes: `club.read`
- `cai.follow.05.requests_sent` — follow requests-sent (lesen) · Scopes: `club.read`
- `cai.follow.06.accept` — follow accept (ändern) · Scopes: `club.write`
- `cai.follow.07.reject` — follow reject (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.follow.08.follower_remove` — follow follower-remove (ändern mit Bestätigung) · Scopes: `club.write`
- `cai.follow.09.followers` — follow followers (lesen) · Scopes: `club.read`
- `cai.follow.10.following` — follow following (lesen) · Scopes: `club.read`

**notification**

- `cai.notification.01.inbox` — notification inbox (lesen) · Scopes: `club.read`
<!-- /gen:docs -->

## Fehler

- `AUTH_REQUIRED` — die Anmeldung ist abgelaufen, wurde widerrufen oder fehlt.
  Beim Maschinen-Grant: eine der Variablen `COMVENIO_CLIENT_ID` oder
  `COMVENIO_CLIENT_SECRET` fehlt (die Meldung nennt sie), oder der Grant ist
  widerrufen, abgelaufen oder hat ein neues Secret.
  `comvenio help fehler AUTH_REQUIRED`.
- `SCOPE_REQUIRED` — der angeforderten Anmeldung fehlt der Scope für diese
  Aktion; der nächste Befehl zeigt die passende erneute Anmeldung.
  `comvenio help fehler SCOPE_REQUIRED`.
- `PERMISSION_DENIED` — die Scopes stimmen, aber die Vereinsrolle erlaubt die
  Aktion nicht; das Recht vergibt ein Administrator des Vereins.
  `comvenio help fehler PERMISSION_DENIED`.
- `VALIDATION_FAILED` — die Eingabe passt nicht zum Schema der Action, etwa
  ein fehlendes Pflichtfeld in `changes`, `settings` oder `department`.
  `comvenio help fehler VALIDATION_FAILED`.
- `OUTCOME_UNKNOWN` — `action confirm` (etwa bei `department_delete`) endete
  mit Zeitüberschreitung oder Serverfehler; nicht wiederholen, erst den Stand
  prüfen. `comvenio help fehler OUTCOME_UNKNOWN`.
- `USAGE_ERROR` — auch ein Befehl, den es im CLI nicht mehr gibt; die
  passende Action verwenden. `comvenio help fehler USAGE_ERROR`.
- `CLUB_SELECTION_REQUIRED` — der aktuellen Verbindung ist kein Verein
  zugeordnet. `comvenio help fehler CLUB_SELECTION_REQUIRED`.
- `ACTION_NOT_LISTED` — die Action steht gerade nicht in der freigegebenen
  Liste; kurz nach einer neuen Version kann das vorübergehend so sein.
  `comvenio help fehler ACTION_NOT_LISTED`.
