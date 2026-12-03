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
Produktionskandidat `full_connector_v1` veröffentlicht 330 aus dem
ausführbaren Runtime-Katalog abgeleitete Tools: zwölf minimierte Public-Reads,
fünf geschützte Self-Service-Tools, den Club-Agent-Dialog, 307 freigegebene
K7–K13-Fachaktionen, den zentralen Bestätigungsaufruf und zwei explizite
Widget-Projektionen. Neben Verbindung, Rechten und sichtbaren Aktionen liefert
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

Community-/Channel-Moderation, ClubAgent-Administration und wesentliche
Finanzabläufe sind derzeit keine CLI-Workflows. Rollen und Berechtigungen sind
über `comvenio role` verfügbar. Eine eigene Domain wird in der Comvenio-Web-App
angebunden.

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

Ist die Domain in Comvenio **Aktiv**, kann der Agent die öffentliche Seite prüfen:

```bash
comvenio verify url https://www.mein-verein.de --json
```

Für eine kundeneigene Domain ist `verify url` mit der vollständigen Domain richtig. `verify homepage` prüft dagegen die verwaltete Comvenio-Standardadresse beziehungsweise einen Homepage-Entwurf.

Wenn Hilfe benötigt wird, fragt der Agent nur nach:

- der vollständigen Domain,
- dem in Comvenio angezeigten Status,
- bei Bedarf einem Screenshot der DNS-Einträge ohne Zugangsdaten.

Der Agent fragt niemals nach dem Passwort des Domain-Anbieters und fordert den Kunden nicht auf, selbst etwas in Cloudflare oder einer Comvenio-Infrastrukturverwaltung einzurichten.

---
## Veranstaltungen (`event`)

Veranstaltungen können direkt angelegt oder als wiederverwendbare Vorlage mit
einer Terminserie geplant werden. Jeder Befehl unterstützt `--json`.

```bash
# Eine Vorlage direkt erstellen
comvenio event template create --title "Darttraining" --event-type training \
  --visibility-scope member --organizer-type member --department-id <dept-id> --json

# Wöchentliche Terminserie aus der Vorlage anlegen
comvenio event series create <template-id> \
  --start-time 2026-07-15T19:00:00+02:00 --frequency weekly --weekdays WE \
  --duration-minutes 120 --json

# Konkrete Termine für ein Zeitfenster erzeugen (idempotent)
comvenio event series materialize <series-id> \
  --start 2026-07-15T00:00:00+02:00 --end 2027-01-15T00:00:00+01:00 --json

# Vorhandene Events weiterverwenden
comvenio event template clone <event-id> --json
comvenio event series promote-recurring <event-id> --frequency weekly --weekdays WE --json
comvenio event series promote-yearly <event-id> --json

# Einzeltermin aus einer Vorlage oder nächsten Jahrestermin erzeugen
comvenio event template instantiate <template-id> --start-time <iso> --end-time <iso> --json
comvenio event series next <series-id> --start-time <iso> --json
```

`event template list` zeigt Event-Vorlagen, `event series list|show` die vorhandenen
Terminserien. Für komplexe Regeln kann `--rrule` statt `--frequency`, `--weekdays`,
`--interval`, `--count` und `--until` verwendet werden.

Die CLI deckt außerdem Child-Events, Bereiche und Zuständigkeiten, Programm,
Kontakte, Ressourcen, Anhänge, Tags, Einladungen, Anmeldungen, Sponsoring,
Event-Design, DJ-Wünsche und externe Spielplan-Synchronisation ab. Die
vollständige, eigenständige Referenz mit Payloads und Zuständigkeitsgrenzen steht
in [`docs/veranstaltungen.md`](docs/veranstaltungen.md).

## Geländeplan (`plan`)

Geländeplan eines Events lesen + agent-tauglich planen (alle Bodies ohne `club_id` —
das Backend leitet es aus Event/Plan ab). Jeder Befehl kennt `--json`.

```bash
# Pläne / Aggregat
comvenio plan list <event-id>                 # Pläne (scoped: Parent + Festtag)
comvenio plan show <plan-id>                  # Aggregat: zones, tables, markers (Preview)
comvenio plan create <event-id> --name "Hauptgelände" [--type gelaende|fluchtplan|festumzug|sonstiges]
comvenio plan create <event-id> --name "Allgemein" --inherit   # V7: gilt für ALLE Festtage (nur Parent-Plan)

# Zonen (Bereiche / Wege)
comvenio plan zone list <plan-id>
comvenio plan zone create <plan-id> --name "Bierzelt" --length 20 --width 10 [--rotation 90] [--color "#2e7d32"]
comvenio plan zone create <plan-id> --name "Festumzug" --shape polyline \
  --points "48.13,11.57;48.14,11.58;48.15,11.59" --arrow --line-weight 5   # V6.1
comvenio plan zone link   <zone-id> --area <area-id>     # V6.1: Zone ↔ Event-Area (Public-Klick → Area des Tages)
comvenio plan zone unlink <zone-id> --area <area-id>

# Garnituren / Tische (Innenplanung)
comvenio plan table create <plan-id> --length 2.2 --width 0.5 --furniture beer_set [--label "Verein X"] [--capacity 8]
comvenio plan table duplicate <table-id>

# Marker (POI)
comvenio plan marker create <plan-id> --marker-type parking --label "Parken 1" [--lat .. --lng ..]
comvenio plan marker create <plan-id> --marker-type stage --label "Festaufstellung" --club <club-id> --size 2  # V6.1+V7
#   --size = Skalierungsfaktor (1=Standard, 1.5/2/3), --club = assigned_club_id, --logo = content-service File-ID

# Detailplan eines Bereichs (Gebäude-Canvas, z. B. Bierzelt-Innenraum)
comvenio plan detail <zone-id> --name "Zelt-Innen" --length 20 --width 10
```

> Marker-/Tisch-Logos via content-service hochladen (File-ID an `--logo`). Diese Logos
> erscheinen NICHT in der öffentlichen Galerie und werden beim Löschen des Markers hart entfernt.

## Tournament (`tournament`)

V3-Turniere lesen + steuern (Gateway-Key `tournament`). Participant-Engine: ein Match
paart Teilnehmer (Einzelspieler / Doppel / **Mannschaft**) über `TournamentMatchSide`,
nie ein Team. Jeder Befehl kennt `--json`.

```bash
comvenio tournament series-list [--club <id>]     # Turnierserien des Clubs
comvenio tournament series-create --file series.json   # Serie anlegen (POST /tournament-series)
comvenio tournament series-update <series-id> --file series-update.json
comvenio tournament series-delete <series-id>
comvenio tournament execution-create <series-id> --file execution.json  # Ausführung aus Serie anlegen
comvenio tournament list [--club <id>]            # Turniere des Clubs
comvenio tournament show <id>                     # Turnier-Meta
comvenio tournament update <id> --file tournament-update.json
comvenio tournament delete <id>
comvenio tournament status <id> --status registration  # Status setzen
comvenio tournament participants <id>             # Teilnehmer (Art/Status)
comvenio tournament mannschaft <id> --name "SV Motzing AH" [--kind team|individual|pair] [--seed 1]
comvenio tournament start <id>                    # Spielplan generieren (Status → active)
comvenio tournament matches <id>                  # Spielplan (Namen aus den Match-Sides)
comvenio tournament standings <id>                # Tabelle (participant-basiert)
comvenio tournament preview <id> [--open]         # self-contained HTML in Temp-Datei; --open öffnet den Browser

# Auslosung + Spielplan
comvenio tournament draw <id> --file plan.json    # Draw-Session anlegen (strategy=manual + fixed_assignments
                                                  #   + knockout_config inkl. placement_mode direct|cross)
comvenio tournament draw-confirm <id>             # aktuelle Session bestätigen → materialisiert Gruppen-Matches + K.O.-Bracket
comvenio tournament schedule-generate <id> --match-minutes 15 --break-minutes 3 --field-count 2 \
  --first-kickoff 2026-07-04T14:00:00Z [--dry-run] [--no-auto-book]   # automatischer Generator
comvenio tournament match-schedule <match-id> --start 2026-07-04T14:00:00Z --end 2026-07-04T14:15:00Z \
  --location "Feld 1" [--status proposed|booked] [--match-number 1]  # EXAKTE Zeit/Feld/Spielnummer
comvenio tournament match-delete <match-id>       # Match löschen (Soft-Delete; z. B. vor Re-Draw)
comvenio tournament redraw <id> --file plan.json  # Reset + alte Matches löschen + neu auslosen + bestätigen
comvenio tournament match-result <match-id> --home 3 --away 1
comvenio tournament match-result <match-id> --result-no-show --winner away
comvenio tournament match-result <match-id> --result-no-contest
comvenio tournament deadline <id> --phase group --at 2026-07-04T18:00:00Z
```

> `mannschaft` = Alias für `participant` mit Default `--kind team`; `individual` = Einzel, `pair` = Doppel.
> `preview` rendert lokal. `draw-confirm` materialisiert additiv; für eine vollständige
> Neuauslosung deshalb `redraw` verwenden. Serien-Create, Satzresultate,
> Sonderwertungen und Ergebnis-Deadlines sind enthalten. Vollständige Payloads und
> Workflows: [`docs/turniere.md`](docs/turniere.md).

## Vereinsnews (`news`) + Dateien/Galerie (`data`)

Vereinsnews als Rich-HTML verfassen, lokal ansehen und veröffentlichen — mit
Bildern aus der Event-Galerie. Der bedienende Agent komponiert das Rich-HTML
selbst (kein ai-service). Jeder Befehl kennt `--json`.

```bash
# Galerie eines Events + presigned Bild-URL (Header/Titelbild)
comvenio data list --context event --context-id <event-id> --json   # context_label: gallery|gelaendeplan|…
comvenio data url  <file_id> --json                                 # presigned URL (kein Download)
comvenio data download <file_id> --out bild.jpg --json              # Datei lokal speichern

# News schreiben: news.json komponieren, dann ansehen → veröffentlichen
comvenio news preview --file news.json --open       # Backend-Vorschau-URL (echtes Layout, 30 Min); --local = Offline-Fallback
comvenio news apply   --file news.json --draft      # Entwurf (nur Admins sichtbar)
comvenio news publish <news-id>                     # Entwurf → öffentlich
comvenio news apply   --file news.json --publish    # in einem Schritt live
comvenio news list --json                           # Status je News: Entwurf/Live
comvenio news video slideshow --params params.json --upload  # Video generieren (Remotion, lokal) + einbetten
```

> **Entwurf vs. veröffentlicht:** News sind per Default **Entwürfe** (`is_draft=true`,
> nur Admins). `--publish` bzw. `news publish <id>` schaltet sie öffentlich. `news.json`:
> `title`, `teaser`, `visibility_scope`, `content` (rich HTML), optional `cover_image_file_id`
> (Titelbild) und `cover_url` (presigned, nur für die Vorschau). Vollständige
> Referenzen: [`docs/vereinsnews.md`](docs/vereinsnews.md) und
> [`docs/dateien.md`](docs/dateien.md).

## Konzept

- **Token opak:** Das `cvn_`-Token wird vom CLI nie dekodiert. Gültigkeit prüft
  ausschließlich der Server.
- **State-File:** `~/.comvenio-cli-state.json` (Merge-Semantik — wird nie ganz
  überschrieben). Ein Profil hält genau eine Anmeldung; eine zweite daneben
  (etwa PROD und DEV) über `COMVENIO_CLI_PROFILE=<profil>`, mit eigener Datei
  `~/.comvenio-cli-state.<profil>.json` und eigenem Zugangsdaten-Eintrag
  ([`docs/auth-club.md`](docs/auth-club.md), „Zweite Anmeldung in einem eigenen Profil“).
- **Agent-freundlich:** Jeder Command kennt `--json` (maschinenlesbar auf
  stdout). Fehler gehen auf stderr mit Exit-Code != 0
  (`AuthError`→2, `HttpError`→3, sonst 1).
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
