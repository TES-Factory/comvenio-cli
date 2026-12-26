# comvenio-cli

Das offizielle Comvenio Club-CLI. Nutzer authentifizieren sich ausschließlich
über den Comvenio-OAuth-Flow im Systembrowser. Das CLI erhält dafür einen
eigenen Public Client und die vom MCP getrennte Ressource
`https://mcp.comvenio.app/cli`. Skripte, CI und Server melden sich mit einem
Maschinen-Grant an (`COMVENIO_CLIENT_ID`, `COMVENIO_CLIENT_SECRET`), den ein
Vereinsadmin in den Vereinseinstellungen unter „Automation“ anlegt.

Befehle: `login`, `logout`, `whoami`, `action list|call|confirm`,
`agent chat`, `finance` und `help`. Gearbeitet wird über die Actions des
Connectors; `comvenio action list` zeigt, was die Anmeldung freigibt. Jeder
Command kennt `--json` und `--help`. Die klassischen Domänenbefehle
(`club`, `member`, `event`, … `schema`) gibt es nicht mehr; ein Aufruf endet
mit `USAGE_ERROR` und dem Verweis auf `comvenio action list`.

> Der Agent, der dieses CLI bedient, liest **`AGENTS.md`** — dort steht die
> Domänensprache (Enums, Felder, Workflows) inkl. dem News- und Galerie-Workflow.
> Die kompakte Gesamtübersicht steht in [`docs/cli-reference.md`](docs/cli-reference.md).

Stack: **Bun + cac + TypeScript**.

## Bereitstellung und Lizenz

Dieses Repository stellt den Quellcode öffentlich bereit. Das CLI wird nicht
als npm-Paket veröffentlicht und ist ausschließlich für die Verwendung mit
Comvenio-Diensten und einem gültigen Comvenio-Zugang bestimmt.

Die [Comvenio CLI Source-Available License](LICENSE) erlaubt Download,
Installation und Verwendung für Comvenio. Sie ist keine Open-Source-Lizenz und
erlaubt insbesondere keine eigenständige Weitervermarktung oder Verwendung mit
anderen Diensten.

## Installation

```bash
bun install
bun run build        # erzeugt die Binary "comvenio" (bzw. comvenio.exe auf Windows)
```

Die Binary ist eigenständig (`bun build --compile`) — keine Bun-Laufzeit nötig,
um sie auszuführen.

## Status des Remote-MCP-Servers

Die Root-Kommandos `bun run build` und `bun run start` gehören zum weiterhin
einsatzfähigen CLI. Sie bauen beziehungsweise starten **nicht** den
Remote-MCP-Server. Für Railway legt [`railway.json`](railway.json) deshalb
explizit diese getrennten Kommandos fest:

```bash
bun run build:mcp
bun run start:mcp
```

Der MCP-Prozess bindet an `0.0.0.0:$PORT`; ohne Railway-Portvorgabe gilt lokal
Port `8080`. `GET /health` dient als Railway-Healthcheck. Die von Railway
bereitgestellte Domain und der offizielle Healthcheck-Host
`healthcheck.railway.app` werden automatisch in die Host-Allowlist aufgenommen.

Der Remote-MCP unter `apps/mcp-server` enthält den
Streamable-HTTP-Kern und einen ausführbaren Produktions-Bootstrap. Der
Produktionskandidat `full_connector_v1` veröffentlicht seine Tools aus dem
ausführbaren Runtime-Katalog: minimierte Public-Reads, geschützte
Self-Service-Tools, den Club-Agent-Dialog, die freigegebenen Fachaktionen, den
zentralen Bestätigungsaufruf und zwei explizite Widget-Projektionen. Die
aktuelle Zahl steht im Bericht am Ende dieses Absatzes (`published_tool_count`). Neben Verbindung, Rechten und sichtbaren Aktionen liefert
`cv_my_tasks_read` die persönlichen
Aufgaben im gewünschten Zeitraum. `cv_my_task_reminder_write` zeigt, setzt oder löscht
eine frei gewählte Aufgaben-Erinnerung ausschließlich für den verbundenen
Nutzer. Verein, Mitglied und Empfänger werden serverseitig aus OAuth,
Backend-Actor und JWT-Subjekt abgeleitet; die Tools akzeptieren dafür keine
Club-, Mitglieds-, Benutzer- oder Empfänger-ID. Event/Kalender, News,
Mitgliederverwaltung, Buchung und die universelle Wirkungsvorschau sind die
fünf beworbenen Widget-Ressourcen. Mitglieder- und Buchungsansichten leiten den
Verein aus OAuth ab; kritische Schreibaktionen bleiben an den zentralen
Bestätigungs- und Idempotenzflow gebunden. Der kleinere
`personal_productivity_v1`-Umfang bleibt als expliziter Fallback erhalten, ist
aber nicht der Produktions-Submission-Scope. Der maschinenlesbare Stand steht in
[`integrations/release/release-gate-report.json`](integrations/release/release-gate-report.json).

Der Prozess startet bewusst **fail-closed**. `/health` ist nur die technische
Liveness. `/ready` bleibt HTTP 503, solange Auth-/Role-Upstreams oder die exakt
gepinnten OpenAI-/Anthropic-CIMD-Registrierungen fehlen. Geschützte Tools werden
erst nach OAuth-Introspection, kurzlebigem Actor-Token, expliziter Vereinsbindung
und aktuellem Self-Capability-Read sichtbar; das Fachbackend prüft RBAC weiterhin
autoritativ. Der Log-Service ist kein MCP-Upstream.

Persönliche Aufgaben und das Setzen oder Löschen der eigenen
Aufgaben-Erinnerung benötigen nur den minimalen OAuth-Scope `task.read`.
`task.write` bleibt fachlichen Änderungen am gemeinsamen Aufgabenobjekt
vorbehalten. Fehlt `task.read` bei einer bestehenden Verbindung, bleibt das
RBAC-freigegebene Tool auffindbar und löst beim ersten Aufruf eine
standardisierte `insufficient_scope`-Challenge für den OAuth-Step-up aus. Nach
der Zustimmung setzt ChatGPT denselben Vorgang ohne manuelle Scope-Pflege fort.
Ein Scope-Verlust während eines bereits begonnenen Aufrufs liefert dieselbe
Challenge erneut. Der kurzlebige
Backend-Actor-Token wird an den `task-service` weitergereicht; dessen
Mitgliedschafts- und RBAC-Prüfung bleibt verbindlich. Der Automation-Service
übernimmt Verein und Abteilung aus der autorisierten Aufgabe und der
Notify-Service adressiert nur den aktuellen JWT-`sub`. Vor dem Versand werden
aktuelle Reminder-Generation, Aufgabe und aktive Mitgliedschaft erneut geprüft;
ersetzte, gelöschte oder widerrufene Reminder werden fail-closed verworfen.

Der kanonische Produktions-Origin liegt hinter dem bestehenden Cloudflare-Worker
`comvenio-api-gateway`. Der gemeinsame Endpoint für ChatGPT und Claude lautet
`https://mcp.comvenio.app/mcp`. Die Railway-Domain
`https://comvenio-cli-production.up.railway.app` bleibt ausschließlich technischer
Origin. Eingereicht wird der Connector erst,
wenn der neue Commit dort ausgerollt wurde, `/health` HTTP 200 und `/ready`
HTTP 200 liefern sowie OAuth-Discovery, Widerruf und Provider-Handshakes
produktiv belegt sind.

Für den Railway-Produktionsdienst sind mindestens folgende Variablen nötig:

```text
COMVENIO_MCP_ENV=production
MCP_PUBLIC_ORIGIN=https://mcp.comvenio.app
MCP_EDGE_SHARED_SECRET=<identisch mit MCP_ORIGIN_SHARED_SECRET im Cloudflare-Worker>
COMVENIO_API_BASE_URL=https://api.comvenio.app
AUTH_SERVICE_BASE_URL=https://api.comvenio.app/auth
MCP_PROD_ALLOWED_HOSTS=mcp.comvenio.app
MCP_PROD_ALLOWED_ORIGINS=<exakte freigegebene Provider-Origins>
INTERNAL_API_KEY=<identischer interner Key wie im Auth-Service>
MCP_CIMD_CLIENT_PINS_JSON=<reviewte Client-IDs, Fingerprints und allowed_scopes>
MCP_SHARED_STATE_REDIS_URL=<Railway-Referenz auf Redis-Data.REDIS_URL>
MCP_SHARED_STATE_ENCRYPTION_KEY=<separater, ungepaddeter 32-Byte-Base64URL-Schlüssel>
MCP_RELEASE_SCOPE=full_connector_v1
```

### Datei-Uploads und Hintergrund-Jobs (optional, alles oder nichts)

Uploads vom eigenen Rechner (`comvenio action call cai.data.06.upload --file …`)
und die Job-Werkzeuge sind nur aktiv, wenn **alle** folgenden Variablen gesetzt
sind; fehlt eine, bleiben sie unsichtbar und der Start meldet nur die Namen der
fehlenden Variablen (D-CAI-023):

```text
MCP_UPLOAD_S3_ENDPOINT=<https-Endpunkt des S3-kompatiblen Speichers>
MCP_UPLOAD_S3_REGION=<Region>
MCP_UPLOAD_S3_BUCKET=<privater Quarantäne-Bucket>
MCP_UPLOAD_S3_ACCESS_KEY_ID=<Schlüssel mit Lese-/Schreibrecht nur auf diesen Bucket>
MCP_UPLOAD_S3_SECRET_ACCESS_KEY=<Secret>
MCP_CLAMD_HOST=<interner Hostname des clamd-Dienstes>
MCP_CLAMD_PORT=3310
JOB_BINDING_SECRET=<mindestens 32 Zeichen, identisch im auth-service>
```

Betrieb: clamd mit `StreamMaxLength` von mindestens 200 MiB; am Bucket eine
Lifecycle-Regel, die `mcp-quarantine/` nach einem Tag löscht; der Speicher muss
path-style-Adressen (`endpoint/bucket/key`) annehmen und **bedingtes PUT**
beherrschen: Jede Upload-URL ist mit `If-None-Match: *` signiert, damit sie das
Objekt höchstens einmal anlegt. Ein Speicher ohne bedingtes PUT ist nicht
zulässig. Abgelehnte oder abgelaufene Uploads löscht der Server nicht selbst —
solange die Upload-URL gilt, würde ein Löschen sie wieder beschreibbar machen;
die Lifecycle-Regel räumt sie auf.

`MCP_CIMD_CLIENT_PINS_JSON.allowed_scopes` ist die maximale serverseitige
Scope-Allowlist des gepinnten Clients, nicht die beim Login automatisch
erteilte Auswahl. Für ChatGPT bleiben Basis- und Standard-Scope
`club.read`; weitere Scopes werden aktionsbezogen aus den Tool-
`securitySchemes` per OAuth-Step-up angefordert. Derselbe vollständige Pin
muss im Railway-Service `auth-service` als `OAUTH_CIMD_CLIENT_PINS_JSON`
gesetzt sein.

Die letzten drei Variablen sind ein verpflichtendes Deployment-Gate des
produktiven Shared-State- und Release-Scope-Vertrags. Sie werden unter
**Railway → Projekt `comvenio` → Environment `production` → Service
`comvenio-cli` → Variables** gesetzt. Die Redis-URL muss über **Add Reference**
aus dem Service `Redis-Data` und dessen Variable `REDIS_URL` stammen; ein
unaufgelöster `${{...}}`-Text ist keine gültige URL. Fehlt eine dieser
Variablen, beendet sich der Prozess bewusst vor `/health` und schreibt einen
strukturierten `comvenio_mcp_start_failed`-Datensatz in das Deployment-Log.
Der kompatible PowerShell-Befehl zum Erzeugen des Schlüssels steht im
[Produktions-Cutover-Runbook](integrations/railway/mcp-production-cutover.md).

Die exakten Einstellungen für den Cloudflare-Worker `comvenio-api-gateway`, den
Railway-Service `comvenio-cli` und den Railway-Service `auth-service`
stehen im [Produktions-Cutover-Runbook](integrations/railway/mcp-production-cutover.md).

`OPENAI_APPS_CHALLENGE_TOKEN` wird ausschließlich mit dem exakten Wert aus dem
OpenAI-Submission-Portal gesetzt. Ohne diesen Wert liefert
`/.well-known/openai-apps-challenge` bewusst 404. Geheimnisse und CIMD-Werte
werden nicht geraten oder ins Repository committed.

Die lokalen Contract-Tests initialisieren Claude-, Codex- und unbekannte
Standard-MCP-Clients ohne proprietären Provider-Header. Ein optionaler
`X-Comvenio-Provider`-Hinweis bleibt ausschließlich für Diagnose und
Konsistenzprüfung verfügbar; OAuth, Scopes, Capability-Snapshot und
Backend-RBAC bestimmen weiterhin Identität und Rechte. Der reale Handshake der
Provider gegen die öffentliche Domain bleibt ein eigenes Release-Gate.

Die OpenAI-Einreichung erfolgt über das offizielle Plugin-Submission-Portal,
die Claude-Einreichung über das Connector Directory. Dafür ist kein lokaler
`.codex`-Ordner im Repository erforderlich.

Vor jedem Railway-Build muss der Workspace-Lockfile aktuell sein:

```bash
bun install --frozen-lockfile
```

Schlägt dieser Befehl mit `lockfile had changes` fehl, muss zuerst die in
[`.bun-version`](.bun-version) festgelegte Bun-Version verwendet werden. Danach
wird `bun install` einmal lokal ausgeführt und der aktualisierte `bun.lock`
committed. Ein erfolgreicher Frozen-Install bestätigt nur die reproduzierbare
Dependency-Installation; er ersetzt keines der MCP-Release-Gates.

## KI-Assistent mit Comvenio Skills verbinden

Für Claude, Codex und andere kompatible KI-Assistenten gibt es offizielle
Comvenio Skills. Der Katalog enthält 18 Skills: einen sicheren Einstieg,
Fachhilfe für Verein, Mitglieder, Buchungen, Veranstaltungen, Homepage,
Sitzungen, Bewirtung, Aufgaben, Turniere, News, Dateien, Geländepläne und
Sponsoring sowie übergreifende Workflows für Veranstaltungstag,
Helferkoordination, Saisonplanung und Vereins-Onboarding.

Alle Skills installieren:

```bash
npx skills add TES-Factory/comvenio-skills --all
```

Verfügbare Skills zuerst anzeigen:

```bash
npx skills add TES-Factory/comvenio-skills --list
```

Der vollständige Katalog und weitere Installationsmöglichkeiten stehen im
Repository [TES-Factory/comvenio-skills](https://github.com/TES-Factory/comvenio-skills).
Die Skills verwenden ausschließlich dieses CLI. Zugangsdaten gehören niemals
in den Chat; `comvenio login` öffnet den sicheren Comvenio-OAuth-Flow.

Auch Rollen, Berechtigungen und Finanzen gehen über Actions. Was es als Action nicht gibt, erledigt
die Comvenio-Web-App, zum Beispiel die Anbindung einer eigenen Domain.

## Verwendung

```bash
# Einloggen — öffnet den Browser und verwendet OAuth 2.1 mit PKCE
comvenio login                                  # PROD (Default)
comvenio login --env dev                        # DEV-Gateway (apidev.comvenio.app)
comvenio login --scopes club.read,event.read    # nur benötigte Scopes anfordern

# OAuth: freigegebene kanonische Actions anzeigen und ausführen
comvenio action list --json
comvenio action call cai.event.01.list --input '{"range":{"from":"2026-07-24","to":"2026-08-01","timezone":"Europe/Berlin","from_inclusive":true,"to_exclusive":true}}' --json

# Große Eingaben (z. B. eine ganze Homepage) aus einer Datei oder der Standardeingabe
comvenio action call cai.homepage.01.preview --input @homepage.json --json
cat homepage.json | comvenio action call cai.homepage.01.preview --input @- --json

# Aktuellen Login prüfen
comvenio whoami
comvenio whoami --json

# Vereinseinstellungen lesen
comvenio action call cai.club.03.settings --input '{}' --json

# Abmelden (Grant widerrufen und lokalen Zustand entfernen)
comvenio logout
```

OAuth-Aktionen laufen ausschließlich über den typisierten `/cli`-Connector.
Verein, Benutzer, effektive Rechte und Backend-Actor werden serverseitig
gebunden; der Actor-Token erreicht das CLI nie.

### `--env`-Mapping

| `--env`          | Gateway                       |
|------------------|-------------------------------|
| `prod` (Default) | `https://api.comvenio.app`    |
| `dev`            | `https://apidev.comvenio.app` |

`--gateway <url>` überschreibt die Basis direkt.

## Eigene Domain für die öffentliche Vereinswebsite

Vereine mit **Premium** oder **Enterprise** können eine bereits vorhandene Domain mit ihrer öffentlichen Comvenio-Website verbinden. Die Einrichtung erfolgt im **Club-Hub** unter **Design → Öffentliche Website → Domainverwaltung**.

Die CLI legt keine Domains und keine DNS-Einträge an. Ein Agent begleitet den Kunden durch die Oberfläche und verwendet weder direkte API-Aufrufe noch manuelle Cloudflare-Einträge.

### Kundenablauf

1. Unter **Kundeneigene Domain** den vollständigen Hostnamen eingeben, zum Beispiel `www.mein-verein.de`, und **Hinzufügen** wählen.
2. Bei der neuen Domain **Anleitung anzeigen** öffnen.
3. Beim eigenen Domain-Anbieter beide von Comvenio angezeigten DNS-Einträge exakt übernehmen:
   - TXT zur Bestätigung der Domain
   - CNAME mit dem Ziel `edge.comvenio.app`
4. Zu Comvenio zurückkehren und **Verifizieren** wählen.
5. Warten, bis der Status **Aktiv** erscheint. Comvenio richtet die Verbindung und HTTPS automatisch ein.

Der Kunde gibt nur den Hostnamen ein — ohne `https://` und ohne Seitenpfad. DNS-Änderungen können je nach Anbieter bis zu 48 Stunden benötigen. Bei **Verifizierung fehlgeschlagen** werden beide Einträge erneut mit den Kopierwerten aus Comvenio verglichen und danach nochmals verifiziert.

### Prüfung durch den Support-Agenten

Ist die Domain in Comvenio **Aktiv**, öffnet der Agent die Seite unter der vollständigen Domain im
Browser und sieht nach, ob sie über HTTPS lädt und den Verein zeigt. Vorher sagt ein Fehler noch
nichts aus.

Wenn Hilfe benötigt wird, fragt der Agent nur nach:

- der vollständigen Domain,
- dem in Comvenio angezeigten Status,
- bei Bedarf einem Screenshot der DNS-Einträge ohne Zugangsdaten.

Der Agent fragt niemals nach dem Passwort des Domain-Anbieters und fordert den Kunden nicht auf, selbst etwas in Cloudflare oder einer Comvenio-Infrastrukturverwaltung einzurichten.

## Bereiche und ihre Artikel

Alles Fachliche läuft über Actions, immer in denselben Schritten:

```bash
comvenio action list                              # was diese Anmeldung darf
comvenio action show cai.event.03.create          # Eingabefelder einer Action
comvenio action call cai.event.01.list --json \
  --input '{"range":{"from":"2026-08-01","to":"2026-09-01","timezone":"Europe/Berlin","from_inclusive":true,"to_exclusive":true}}'
```

Eine Action, die löscht, schwer umkehrbar ändert oder ein Event oder eine News veröffentlicht,
liefert zuerst eine Vorschau mit Ziel, Unterschied und Risiko. Ausgeführt wird sie erst mit
`comvenio action confirm --preview-id <id> --confirmation-token=<token> --idempotency-key <key>`.
Alle anderen Änderungen wirken sofort, auch an Seiten, die schon öffentlich sind: Ein neues Titelbild
(`asset_upload`) sehen Gäste gleich.

Beispiele, Eingaben und Regeln je Bereich stehen in eigenen Artikeln, auch offline mit
`comvenio help <thema>`:

| Bereich | Artikel |
|---|---|
| Anmeldung, Vereinsprofil, Einstellungen, Design | [`docs/auth-club.md`](docs/auth-club.md) |
| Vereins-Homepage | [`docs/homepage.md`](docs/homepage.md) |
| Mitglieder, Familien, Mannschaften | [`docs/mitglieder-teams.md`](docs/mitglieder-teams.md) |
| Rollen und Rechte | [`docs/rollen-rechte.md`](docs/rollen-rechte.md) |
| Veranstaltungen, Vorlagen, Terminserien, Geländepläne | [`docs/veranstaltungen.md`](docs/veranstaltungen.md) |
| Turniere | [`docs/turniere.md`](docs/turniere.md) |
| Buchungen, Objekte, Gebäude, Räume | [`docs/buchungen-objekte.md`](docs/buchungen-objekte.md) |
| Aufgaben | [`docs/aufgaben.md`](docs/aufgaben.md) |
| Speisekarten, Zutaten, Einkaufslisten | [`docs/speisekarten.md`](docs/speisekarten.md) |
| Sitzungen, Protokolle, Beschlüsse | [`docs/meetings.md`](docs/meetings.md) |
| Vereinsnews | [`docs/vereinsnews.md`](docs/vereinsnews.md) |
| Dateien und Galerien | [`docs/dateien.md`](docs/dateien.md) |
| Sponsoring | [`docs/sponsoring.md`](docs/sponsoring.md) |
| Finanzen | [`docs/finanzen.md`](docs/finanzen.md) |
| Vereinsgebiet und Zonen | [`docs/zonen.md`](docs/zonen.md) |
| Wochenvorschau | [`docs/wochenvorschau.md`](docs/wochenvorschau.md) |
| Club-Agent | [`docs/club-agent.md`](docs/club-agent.md) |

## Konzept

- **Anmeldung:** Tokens liegen im Zugangsdatenspeicher des Betriebssystems, nie in der State-Datei.
  Gültigkeit und Rechte prüft ausschließlich der Server.
- **State-File:** `~/.comvenio-cli-state.json` (Merge-Semantik — wird nie ganz
  überschrieben). Ein Profil hält genau eine Anmeldung; eine zweite daneben
  (etwa PROD und DEV) über `COMVENIO_CLI_PROFILE=<profil>`, mit eigener Datei
  `~/.comvenio-cli-state.<profil>.json` und eigenem Zugangsdaten-Eintrag
  ([`docs/auth-club.md`](docs/auth-club.md), „Zweite Anmeldung in einem eigenen Profil“).
- **Agent-freundlich:** Jeder Command kennt `--json` (maschinenlesbar auf
  stdout). Fehler gehen auf stderr mit Exit-Code != 0
  (2 bei der Anmeldung, sonst 1).
- **Retry:** Nur GETs werden bei transienten Gateway-Fehlern (502/503/504/429)
  und Timeout (15s) bis zu 3× wiederholt. Mutationen nie.

## Architektur

Das Repository ist als Bun-Workspace aufgebaut. `@comvenio/cli` stellt das
bestehende `comvenio`-Binary und seine Commands bereit. Der gemeinsame,
providerneutrale HTTP-Client liegt in `@comvenio/comvenio-client`; stabile
Request-, Ergebnis- und Fehlerverträge gehören zu
`@comvenio/connector-contracts`. Die Paketgrenzen für OAuth, den auditierten
Tool-Katalog und den Remote-MCP-Server sind getrennt, damit Provider-Adapter
keine Fachlogik oder Berechtigungsentscheidungen übernehmen.

Bei einer OAuth-Verbindung ist der ausgewählte Verein bereits serverseitig im
Grant gebunden. Der Remote-MCP löst diesen Kontext über `cv_whoami_read` ohne
Domain oder Club-ID auf. Nachfolgende öffentliche Tools wie `public_events`
verwenden genau diese ID; ein abweichender Mandant wird vor dem Fachaufruf
abgewiesen.

Bestehende CLI-Imports bleiben während der schrittweisen Umstellung über eine
Kompatibilitätsfassade nutzbar. Fachliche Rechte werden weiterhin ausschließlich
im Comvenio-Backend geprüft.

## Support und Mitwirkung

Nutzen Sie für Fehler, Wünsche und allgemeine Hilfe die
[Issue-Formulare](https://github.com/TES-Factory/comvenio-cli/issues/new/choose).
Veröffentlichen Sie dort keine Zugriffstoken, Passwörter oder
personenbezogenen Vereinsdaten.

Sicherheitsprobleme werden gemäß [SECURITY.md](SECURITY.md) ausschließlich
privat gemeldet. Hinweise für Beiträge stehen in
[CONTRIBUTING.md](CONTRIBUTING.md); wichtige Änderungen werden im
[CHANGELOG.md](CHANGELOG.md) dokumentiert.
