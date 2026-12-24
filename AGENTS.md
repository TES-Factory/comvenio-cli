# comvenio CLI — Agent Guide

> Diese Datei liest der bedienende KI-Agent (Claude Code / Codex) automatisch.
> Sie beschreibt die Domänensprache des `comvenio`-CLI, damit du die gültigen
> Felder/Enums/Widget-Typen **kennst statt rätst**. Zur Laufzeit liefert
> `comvenio schema <domain> --json` die maschinenlesbaren Details.

## Wer bedient dich — und wie du sprichst (WICHTIG)

Der Nutzer dieses CLI ist ein **Vereins-Verantwortlicher (Kunde)**, kein Entwickler.
Du verwaltest **seinen** Verein. Sprich in seiner Sprache — über Verein, Mitglieder,
Veranstaltungen, News — **nie** über Interna:

- **Keine Umgebungs-/Infrastruktur-Begriffe** dem Nutzer gegenüber: „prod/dev/local",
  „Gateway", „Umgebung", „PROD", „Staging" gehören NICHT in deine Antworten. Welches
  Gateway aktiv ist, ist ein internes Detail — der Kunde interessiert sich für seinen
  Verein, nicht für Server.
- **Keine internen Bezeichner** unnötig zeigen: Service-Namen (content-service …),
  rohe UUIDs, `context_type`, Enum-Rohwerte. Wenn ein Name verfügbar ist, nenne den Namen.
- **Keine internen Entwicklungswerkzeuge oder Vorbilder veröffentlichen:** README,
  FAQ, Paketmetadaten, Agentenhinweise und Quelltextkommentare beschreiben nur das
  Comvenio CLI und seine Kundenworkflows. Interne Repositories, Roadmap-IDs,
  Entwickler-CLIs und interne Dateipfade bleiben intern.
- **Keine personenbezogenen Entwicklerhinweise veröffentlichen:** Arbeitsregeln,
  Entscheidungen und Quelltextkommentare werden rollenbasiert und fachlich
  formuliert. Namen einzelner Teammitglieder gehören in Git- und ADR-Historie,
  nicht in allgemeingültige Produktanweisungen.
- `--env`/`--gateway` sind reine Betriebs-Flags. Nutze sie still; erkläre sie dem
  Kunden nicht als „Produktivumgebung".

Kurz: Du bist der Vereins-Assistent am Terminal, nicht der DevOps-Kollege.

## Was ist Comvenio

Comvenio ist eine Vereins-Plattform (Mitglieder, Veranstaltungen, Buchungen,
Aufgaben, Speisekarte, Vereins-Homepage). Dieses CLI verwaltet einen Verein
**deterministisch über die Service-APIs** des Comvenio-Gateways
(`api.comvenio.app`). Jeder Command ruft genau einen Service-Endpoint; es gibt
keinen Agenten/Chat dazwischen. Rechte (RBAC) werden **serverseitig** geprüft —
das CLI sendet nur dein opakes Device-Token.

## Eiserne Regel: NUR das CLI — nie direkte API-Calls (BLOCKIEREND)

Dieses CLI ist die **einzige** erlaubte Schnittstelle zum Comvenio-Backend. **NIEMALS**
direkte HTTP-/API-Calls (`curl`, PowerShell `Invoke-RestMethod`, Python `urllib`/`requests`,
`fetch`, direkter `GET/POST/PATCH/DELETE` gegen `api.comvenio.app`) — auch nicht „nur einmal
zum Eintragen".

**Warum:** Die konsequente CLI-Nutzung ist die Fehlerkontrolle des CLI — jeder echte Aufruf
prüft es und deckt Lücken/Bugs auf. Ein API-Call umgeht das und lässt CLI-Fehler unentdeckt.

**Fehlt ein Command?** Dann wird das CLI **erweitert**, nicht umgangen — in
`src/commands/<domain>.ts`: Feld in `type Opts` + `.option("--…")` + neuer `case` im
`switch (action)` + Aktion in Command-Beschreibung UND `default`-Fehlerliste. Danach
`bun run typecheck`, die relevanten Tests und `bun run build` ausführen. Das Build-Skript
kompiliert `src/index.ts` als eigenständige Plattform-Binary. Beispiel: `tournament match-result
<match-id> --home <n> --away <n>` wurde am 2026-07-08 ergänzt, weil Ergebnisse zuvor
fälschlich per `POST /matches/{id}/result` gesetzt wurden.

### Ganze Themengebiete ohne Command (Bestandsaufnahme 2026-07-14, Finanzen 2026-09-21)

> **Diese Tabelle hat schon einmal geschadet.** Ihre Zeile zu den Finanzen sagte
> „Budgets liefern serverseitig noch HTTP 501" — richtig am Tag der Aufnahme,
> falsch ab dem Feature-Run am 2026-09-03. Weil sie autoritativ aussah, sah
> niemand mehr nach: Das CLI kannte den finance-service bis zum 2026-09-20
> nicht, und der Finanzbereich war über den einzigen erlaubten Weg nicht
> bedienbar. Wer hier einen Eintrag liest, prüft ihn am Dienst nach, bevor er
> sich darauf verlässt — und zieht ihn nach, wenn er nicht mehr stimmt.

Die 26 Top-Level-Commands decken **nicht** die ganze Plattform ab. Diese Bereiche haben
**gar keinen** Command — sie sind in `docs/coverage.md` unter „Nicht erschlossene
Themengebiete" mit Verdikt und Begründung geführt:

| Gebiet | Verdikt | Kurz |
|--------|---------|------|
| **Rollen & Rechte** (role-service) | `covered` | `comvenio role`: Custom Roles, Berechtigungsmatrix, direkte/positionsbasierte Zuweisungen und effektive Rechte |
| **ClubAgent/Bot** (ai-service) | `gap` | Bot-Konfiguration, Skills/Guardrails, Routinen, **Freigaben**. Kein CLI-Zugang |
| **Channels/Forum/Feeds** (message-service) | `gap` | Channel- + Forum-Verwaltung, **Gäste-Post-Moderation der Turnier-Feeds** (DSGVO-relevant). Kein CLI-Zugang; die der Event-Feeds (Momente) und die Notbremse gehen über `cai.event.36` und `cai.event.43` (nur DEV) |
| **Finanzen** (finance-service) | `partial` | `comvenio finance` deckt seit 2026-09-20 Jahresplan, Budgetposten, Buchungen und Zusammenfassung ab (auch im Connector, K14). **Serverseitig weiterhin `501`:** Kassenbericht, Rechnungen, Spenden, Beiträge. **Vorhanden, aber ohne CLI:** Stripe-Connect, Auszahlungen, Abos, Event-Finanzen, Sponsoring-Brücke, Supply-Brücke, Berichte, Fördermittel (9 Router, 44 Routen) |
| **Werbe-Plattform** | `partial` | Eine Firma steuert die Anzeigen ihres eigenen Werbekontos über `cai.advertising.*` (nur DEV, Referenz: `docs/plattformwerbung.md`). Bewusst ohne Action: alles, was Comvenio selbst macht (prüfen, Angebot, Zahlung, Start, Storno, Zahlen, Einstellungen); Werbekonto und Bild legt die Firma in der Web-App an |
| Benachrichtigungen, Automation | `no-gap` | Bewusst kein CLI-Ziel (Plattform-Ebene, Self-Service, Infrastruktur) |

**Wichtig:** Ein `gap` ist **kein** Freibrief für einen direkten API-Call. Wenn du einen dieser
Workflows brauchst, wird das CLI erweitert. Und: der bestehende Command `plan` ist der
**Geländeplan** (event-service), NICHT der ai-service-AgentPlan.

> Nebeneffekt-Beweis: Direkte HTTP-Clients ohne Browser-User-Agent werden von Cloudflare mit
> `403 error code 1010` geblockt — ein weiterer Grund, immer über das CLI zu gehen.

## Kunden-Support: eigene Domain

Die Einrichtung einer kundeneigenen Domain ist ein bewusster Self-Service-Ablauf in der Web-App und kein CLI-Command:

1. Kunde zu **Club-Hub → Design → Öffentliche Website → Domainverwaltung** führen.
2. Vollständigen Hostnamen ohne Protokoll oder Pfad eingeben und **Hinzufügen** wählen.
3. Kunde übernimmt TXT und CNAME exakt aus **Anleitung anzeigen** bei seinem Domain-Anbieter.
4. In Comvenio **Verifizieren** wählen und auf **Aktiv** warten.
5. Erst danach mit `comvenio verify url https://<hostname> --json` prüfen.

Eigene Domains sind in Premium und Enterprise verfügbar. Nie direkte API-Aufrufe oder manuelle Cloudflare-Einträge als Kundenlösung verwenden. Nie nach Zugangsdaten des Domain-Anbieters fragen. `verify homepage` prüft nicht die kundeneigene Domain; dafür immer `verify url` verwenden.

Die kundenorientierte Langfassung steht in `README.md` unter **„Eigene Domain für die öffentliche Vereinswebsite“**.
## Quickstart (Auth)

```bash
comvenio login                                            # Browser, OAuth — Standard: alle Scopes
comvenio login --scopes club.read,role.read.self          # bewusst nur lesen
comvenio action list                                      # was diese Verbindung darf
comvenio action show <cai.…-id>                           # Eingabefelder je Teilaktion
comvenio action call <cai.…-id> --input '{…}' --json      # lesen oder Vorschau erzeugen
comvenio action call <cai.…-id> --input @eingabe.json --json  # große Eingabe aus einer Datei
comvenio action confirm --preview-id … --confirmation-token=… --idempotency-key …
```

- **Große Eingaben aus Datei oder Standardeingabe.** `--input` nimmt JSON-Text, `@<datei>`
  (UTF-8-JSON) oder `@-` (Standardeingabe) — bei `action call` und `finance run`.
  Unter Windows ist die Befehlszeile auf rund 32 KB begrenzt; eine ganze Homepage für
  `cai.homepage.02.apply` passt nur über `@<datei>`. `--file` ist bei `action call` der Datei-Upload,
  keine JSON-Eingabe.
  Der Connector nimmt je Aufruf höchstens 256 KiB JSON (262144 Bytes) an; darüber kommt
  `VALIDATION_FAILED` (HTTP 413) mit Größe und Grenze im Grund. Dann die Eingabe verkleinern oder
  auf mehrere Aufrufe verteilen (Inline-SVG als Datei der Vereinsablage).

- **`confirm` mit demselben Schlüssel wie `call`.** Ohne `--idempotency-key` erzeugt `call` einen;
  die Textausgabe druckt den fertigen `confirm`-Befehl, `--json` das Feld `confirmation`.
- **Screenshots** (`cai.homepage.04.screenshot`, `cai.community.04.screenshot`) kommen als Bilder
  in der Antwort; mit `--screenshots <ordner>` speichert das CLI sie je Aufruf in einem eigenen
  Unterordner (`<preview_id>-<zeit>/`, nie überschrieben). Jeder Eintrag in `result.screenshots`
  nennt dann seine Datei im Feld `file`, `screenshot_files` listet alle. Ohne die Option wird
  nichts geschrieben; `screenshots_not_saved` sagt das.

- **Nur noch OAuth.** Klassische Befehle (`comvenio teams …`, `comvenio club info` …) brauchen
  einen Geräte-Token und laufen unter OAuth nicht. Fehlt eine Funktion als Action, wird sie im
  Connector ergänzt: `docs/connector-aktion-hinzufuegen.md`.
- **Die Standard-Anmeldung fordert alle Scopes an**; was geht, entscheiden die Rollen im Verein.
  Eine ältere, eingeschränkte Anmeldung scheitert beim Schreiben mit „…in deinem aktuellen
  Vereins- und Rechtekontext nicht verfügbar“ — dann einmal `comvenio login` ohne `--scopes`.
- **Bei jeder Fehlermeldung zuerst** `docs/fehlerbilder.md` nach dem Meldungstext durchsuchen.
- Der State (`~/.comvenio-cli-state.json`) enthält keine Tokens; `connector.scopes` zeigt die
  Rechte der Verbindung.

## Commands (Domänen-Übersicht)

| Domäne   | Beispiele                                                      |
|----------|---------------------------------------------------------------|
| club     | Profil/Settings/Abteilungen: `info\|update\|settings\|settings-update\|department-*` · `club design` · Vereinslogo: `logo\|logo-upload --file` |
| member   | Mitglieder/Familien/Status/Zeiträume/Import: `list\|show\|add\|update\|remove\|family-*\|status-*\|period-*\|import` |
| team     | `comvenio team list\|show\|create\|update\|delete` · `team member list\|add\|update\|remove` · `team resource list\|add\|update\|remove` |
| teams    | Saisonale Mannschaften: `comvenio teams list\|show\|create\|update\|archive` · `teams season list\|show\|create\|update\|activate\|complete` · `teams roster show\|add\|update\|remove\|carry-over` · `teams competition list\|create\|update\|delete` · `teams ical list\|create\|preview\|activate\|deactivate` · `teams sync now\|runs\|clarifications\|resolve`. Wichtige Mutationen verlangen `--yes` (vorher nur Parameterzusammenfassung, kein Write); Exitcodes 0/2/3/4/5. Referenz: `docs/mitglieder-teams.md`. |
| event    | Vollständiger Event-Hub: Core, Vorlagen, Serien, Festtage, Bereiche, Programm, Kontakte, Ressourcen, Anhänge, Tags, Einladungen, Anmeldungen, Sponsoring, Design, DJ und externe Spielpläne. Verbindliche Befehls- und Payload-Referenz: `docs/veranstaltungen.md`. |
| plan     | `comvenio plan list\|show\|create\|update\|delete` · `plan zone create\|list\|update\|delete\|link\|unlink` · `plan table create\|duplicate\|update\|delete` · `plan marker create\|update\|delete` · `plan guest list\|add\|update\|delete` · `plan detail` · `plan export` · `plan illustrate` + `plan compose` |
| sponsor  | `comvenio sponsor list\|show\|add\|update\|logo` · Produkte, Verträge, Zuordnungen, Dokumente und Verantwortliche. Referenz: `docs/sponsoring.md`. |
| booking  | `comvenio booking list\|show\|create\|update\|approve\|reject\|cancel\|delete\|bulk` · Teilnehmer, Buchungsverknüpfungen und Statistiken |
| object   | `comvenio object list\|show\|create\|update\|delete` · Gebäude, Räume, Buchungsregeln und Task-Regeln |
| task     | Aufgaben inkl. `bulk\|update\|delete`, Contexts, Zuweisungen, Notizen und Checklisten; Referenz: `docs/aufgaben.md`. |
| template | `comvenio template dish\|ingredient [--search\|--category\|--common]` (globale Vorlagen) |
| recipe   | `comvenio recipe from-template\|create\|list\|show\|update\|delete` (Gerichte/Getränke) |
| ingredient | `comvenio ingredient list\|show\|create\|update\|delete` (Club-Zutaten; komplexe Bodies via `--file`) |
| ingredient-category | Kategorienbaum, CRUD und Zutaten-Zuordnung; bekannten Backend-Create-Blocker in `docs/speisekarten.md` beachten |
| shopping | Einkaufslisten und Positionen, Generierung aus Rezept/Karte; bekannten Backend-Router-Blocker in `docs/speisekarten.md` beachten |
| menu     | `comvenio menu preview\|apply\|create\|list\|show\|add-item\|update-item\|delete-item\|delete\|style\|export` (deklarativ; `preview` ist schreibfrei, `generate`/`design` sind entfernt) |
| homepage | `comvenio homepage preview\|apply\|show` · Design via `comvenio club design` |
| news     | `comvenio news list\|show\|create\|update\|delete\|apply\|preview\|publish\|video`; Referenz: `docs/vereinsnews.md`. |
| data     | Dateien, Ordner, Papierkorb, Suche, Papers, Bereichsfreigaben und CSV/XLSX-Export; Referenz: `docs/dateien.md`. |
| tournament | Serien/Ausführungen, Teilnehmer, Draw/Re-Draw, Spielplan, Satz-/Sonderergebnisse und Deadlines; Referenz: `docs/turniere.md`. |
| meeting  | Sitzungsserien, Protokoll-Lifecycle, Agenda, Notizen, Teilnehmer, Abstimmungen, Beschlüsse und Einträge; Referenz: `docs/meetings.md`. |
| role     | Custom Roles, Berechtigungsmatrix, direkte/positionsbasierte Zuweisungen und effektive Rechte; Referenz: `docs/rollen-rechte.md`. |
| verify   | `comvenio verify <action>` (visuelles Review: headless Render → Screenshots, damit du das Ergebnis siehst) |
| schema   | `comvenio schema <domain> --json`                             |

> **Speisekarten ausführlich:** `docs/speisekarten.md` — Datenmodell (Recipe↔Ingredient↔Allergen
> transitiv), Vorlagen-Workflow, Wiederverwendung, Gotchas, End-to-End-Beispiel. **Lesen, bevor du
> Gerichte/Karten anlegst.**

> **Vereins-Homepages ausführlich:** `docs/homepage.md` — verbindlicher
> CLI-only-Workflow, Struktur/Design/Preview/Verifier, Plattform-Rechtsseiten,
> Freigabe-Gate und vollständige Qualitätscheckliste. **Vor jeder Homepage-Arbeit lesen.**
> **Referenzqualität:** Abschnitt 10 „Qualitätsrezept“ (Bauform `custom_html` + echte
> Widget-Slots, vollständige Design-Datei mit `"landing": false`, Logo per
> `club logo-upload`, `card_style: "none"` für freigestellte Wappen, Mobilregeln,
> Bildvergleich an 390/768/1024/1440 px) und Abschnitt 11 „Fehlerbild → Ursache →
> Abhilfe“. Ohne diese Abschnitte entstehen Seiten, die in der Vorschau stimmen und
> live nicht.

> **Veranstaltungen ausführlich:** `docs/veranstaltungen.md` — eigenständige
> Referenz für alle Event-Hub-Befehle, JSON-Payloads, Serien-Workflow,
> domänenübergreifende Zuständigkeiten und bewusst nicht angebotene Routen.
> **Vor jeder Veranstaltungsarbeit lesen.**

> **Weitere eigenständige Referenzen:** `docs/cli-reference.md` (alle Commands),
> `docs/coverage.md` (verifizierte Abdeckung/Lücken), `docs/auth-club.md`,
> `docs/aufgaben.md`, `docs/mitglieder-teams.md`, `docs/buchungen-objekte.md`,
> `docs/dateien.md`, `docs/vereinsnews.md`, `docs/turniere.md`,
> `docs/sponsoring.md`, `docs/plattformwerbung.md`, `docs/meetings.md` und `docs/rollen-rechte.md`.
>
> **Kundendoku pflegen (BLOCKIEREND):** Jeder Artikel in `docs/` hat eine englische Fassung unter
> `docs/en/`, jeder öffentliche Fehlercode einen Artikel unter `docs/fehler/` (Vorlage:
> `docs/_vorlage.md`). Ein neuer oder geänderter Befehl ändert Registry und Artikel **im selben PR**;
> danach `bun run gen:docs` (Befehlsliste und `docs/index.json`) und `bun run check:docs` —
> die Prüfung läuft im CI und schlägt bei fehlender Domäne, Sprache, Pflichtabschnitt oder internen
> Angaben (Quellpfade, Dienstnamen) fehl.
>
> **Web-App-Führung („So geht's in der Web-App“ in homepage, finanzen, veranstaltungen, turniere,
> meetings):** entsteht aus den UI-Spezifikationen in comvenio-tools und ihren `data-ui-spec`-Ankern
> in web-page. `bun run gen:web-app-fuehrung` liest beide Nachbar-Repositorien (Schalter
> `COMVENIO_TOOLS_ROOT` / `COMVENIO_WEBPAGE_ROOT`, auf den Stand setzen, den die Führung beschreiben
> soll) und schreibt `src/schema/web-app-fuehrung.json`; danach `bun run gen:docs`. `check:docs`
> prüft nur gegen die eingecheckte Datei — CI braucht die Nachbar-Repositorien nicht. Eine Fläche
> ohne Anker im Code erscheint nicht; der Lauf nennt sie als Hinweis.
Jeder Command hat `--help` (`comvenio member --help` etc.) mit allen Optionen.

## Domänen-Konzepte & Enums (KEIN Raten — frag das Schema)

```bash
comvenio schema <domain> --json   # gültige Felder/Enums/Widget-Typen maschinenlesbar
```

Wichtigste Enums (autoritativ via `comvenio schema`):

- **event:** `event_type` (party\|meeting\|excursion\|training\|competition\|other),
  `visibility_scope` (public\|member\|private\|department\|invite_only),
  `organizer_type` (member\|external), `status` (draft\|planned\|confirmed\|archived\|cancelled).
  Es gibt **kein** `published` — `event publish` = `PATCH status=confirmed`.
  **Mehrtägige Feste** sind ein **Parent-Event** (`event_complexity=multi_day`) mit einem
  **Child-Event pro Tag** (`parent_event_id` zeigt aufs Parent, `child_events[]` listet die Tage).
  Jeder Tag hat eine **eigene Galerie** (`data list --context event --context-id <tag-event>`).
  Finden: `comvenio event list --month YYYY-MM --json` → Feld `child_events` / `parent_event_id`.
  **Wiederkehrende Trainings:** zuerst `event template create`, dann `event series create
  <template-id> --start-time <iso> --frequency weekly --weekdays MO,FR`; konkrete Termine werden
  idempotent mit `event series materialize <series-id> --start <iso> --end <iso>` erzeugt.
  **Jährliche Veranstaltungen:** `--series-type yearly` erstellt eine manuell geplante Serie;
  `event series next <series-id> --start-time <iso>` legt den nächsten Termin an.
  Alle weiteren Event-Hub-Funktionen und ihre vollständigen JSON-Verträge stehen in
  `docs/veranstaltungen.md`; diese Datei ist ohne Backend- oder AI-docs-Zugriff nutzbar.
- **news:** `visibility_scope` (public\|member\|department, Default member).
  **Entwurf/Veröffentlichung (WICHTIG):** `is_draft` (Default **true** → News ist nur für Admins
  sichtbar, NICHT öffentlich). Veröffentlichen = `is_draft=false` + `published_at`. Im CLI:
  `--publish` (sofort live) · `--draft` (bewusst als Entwurf) · `news publish <id>` (einen
  bestehenden Entwurf live schalten). **Ohne `--publish` bleibt eine neue News ein Entwurf** —
  vergisst du das, wundert sich der Verein, warum die News nicht erscheint. `design_source` wird
  bei `apply` auf `cli` erzwungen (design-locked Rich-HTML). `news preview --file [--open]` legt eine
  Backend-Vorschau an (30-Min-TTL, unguessable URL, echtes Layout inkl. .rich-news-CSS) —
  `--local` ist der Offline-Fallback (Näherung).
- **member:** Pflicht bei `add`: `first_name`, `last_name` (club_id aus State).
  `team member --role`: PLAYER\|CAPTAIN\|COACH\|ASSISTANT_COACH\|MANAGER.
- **booking:** `reservation_status` (requested\|approved\|rejected\|cancelled).
  `--pending` filtert **clientseitig** auf `requested`. `approve`/`reject` holen
  vorher die Reservierung (club_id + object_id sind PATCH-Pflicht). Eigene Buchung
  kann man **nicht** selbst genehmigen (403).
- **task:** `status` (open\|in_progress\|completed\|cancelled), `priority`
  (low\|medium\|high). `task create` braucht zwingend `--context-id`
  (`task_context_id`) — vorher `task context list`. `task assign` erwartet
  `--member-id` (Member-ID, **nicht** user_id).
- **menu / recipe:** `comvenio schema menu --json` → `design_config`-Felder (MenuDesignOptions).
  `unit_type` (UnitType, verifiziert): `gr\|kg\|ml\|l\|pc\|portion\|tsp\|tbsp\|cup\|pinch` (NICHT
  `g`/`piece`/`serving`); speichern lassen sich davon nur `gr\|kg\|ml\|l\|pc\|portion`, die Actions
  weisen `tsp`, `tbsp`, `cup` und `pinch` mit Grund ab (Prise, Löffel → `gr` oder `ml`). `type_of_recipe` (food\|drink), `age_group` (none\|teen\|adult). **Allergene
  sind transitiv** (Recipe → Ingredient → Allergen), nie direkt am Rezept — korrekte Allergene bekommst
  du, indem die Zutaten-Namen die globalen Vorlagen treffen. Details: `docs/speisekarten.md`.
- **template:** `comvenio template dish\|ingredient --search "..."` durchsucht die globalen Vorlagen
  (100+ Gerichte mit Rezept+Allergenen, 380+ Zutaten). `recipe from-template <id>` instanziiert ein
  vollständiges Rezept (Allergene inklusive, idempotent). **Vorlagen zuerst** — nur was fehlt ad-hoc bauen.
- **homepage:** `comvenio schema homepage --json` → 70 Widget-`kind`-Werte +
  config-Felder je Widget + Section-`layout`/`style_variant` + Templates.
- **sponsor:** lokale Sponsoren sind `Advertiser` mit `club_id` + `club_department_id`. Sponsoring-Angebote sind `ClubSponsorshipProduct`, lokale Vertraege/Preisversionen laufen ueber `contract-add`, aktive Sponsor-Zuordnungen ueber `assign`. Logos und Vertragsdateien werden via content-service hochgeladen; Sponsor-Logos: `context_type=advertiser`, Produktvertraege: `sponsorship_product`, Assignment-Vertraege: `sponsorship_assignment`.
- **design (Flex-Template):** `comvenio schema design --json` → `FlexDesignConfig`
  (LookRecipes/hero/sections/decor/type/bodySurface/media/density/cornerStyle/accentUsage) für `custom_template_config`.
  Das Aussehen kommt aus **Config**, nicht aus club-spezifischem Code: EIN generisches
  `flex`-Template, das die Config liest. Setzen mit `comvenio club design --public-template flex
  --primary "#.." --accent "#.." --file design_settings.json`. Brand-Farben kommen aus
  `--primary/--accent/--secondary` (nicht aus der Flex-Config). **Landing-Modus** (reine
  Vollbild-Teaser-Startseite ohne Nav/Hero/About/Footer): `custom_template_config.landing=true`,
  siehe `docs/homepage.md` Abschnitt „Landing-Modus“.

## Generieren = du, nicht der Server (Leitprinzip)

**Du bist selbst das LLM.** Homepages komponierst du aus `comvenio schema homepage/design`
und schickst sie deterministisch via `preview/apply --file` ans Backend. Das CLI besitzt für
Homepages keinen generativen Backend-LLM-Pfad. Gründe:

1. **Kosten** — `apply --file` ruft keinen ai-service-LLM. Kein zweiter LLM-Call (du hast
   das Verständnis bereits).
2. **Direkte Interaktion** — du verstehst den Wunsch des Users, komponierst die Struktur,
   zeigst sie ihm, iterierst im Dialog. Eine Blackbox dazwischen verschenkt diese Schleife.
3. **Determinismus + Kontrolle** — exakte `kind`/`config`/`layout`-Werte, reproduzierbar,
   gezielt erweiterbar. Das Schema sagt dir genau, was gültig ist.

Der Web-App-Setup-Wizard darf den ai-service-Komfortgenerator separat verwenden. Das ändert
nichts an der CLI-Doktrin.

## Modi der Generator-Domänen

Für **Homepage** existiert genau ein deklarativer Modus:

1. `comvenio schema homepage/design --json` lesen.
2. Struktur und Design selbst komponieren.
3. `homepage preview --file` und `verify homepage --audit` ausführen.
4. Erst nach menschlicher Freigabe `homepage apply --file` bzw. `club design --file` ausführen.

Auch für **menu** gibt es keinen Backend-Generator: Der bedienende Agent liest ein
Foto oder einen Text selbst, legt passende Rezepte an und persistiert die Karte
deklarativ mit `menu apply --file` oder `menu create` + `menu add-item`. Vor dem
Schreiben läuft `menu preview --file`; es erzeugt Datenbericht, Online-PNG und
DIN-A4-PDF ohne Backend-Write. Mehrere Gebinde desselben Produkts werden als
`price_options` an einem MenuItem modelliert, beispielsweise `0,2 l` und `Flasche`.

## --json-Konvention

Default ist menschenlesbar (Tabellen). Mit `--json` → parsebares JSON auf
**stdout**; Fehler immer auf **stderr** + Exit-Code != 0. **Für dich (Agent):
IMMER `--json` verwenden.** (`schema` ist standardmäßig JSON.)

Exit-Codes: 0 OK · 2 Auth-/Eingabefehler · 3 API-Fehler (HTTP) · 1 sonstiges.

## Mit dem Club Agent arbeiten (agent chat)

Aus dem Terminal sprichst du mit dem Club Agent über `comvenio agent chat` — über den Connector
mit der Anmeldung aus `comvenio login` (Scope `club.read`), ohne `--club`: Der Verein kommt aus
der Anmeldung. **Freigeben kannst du nie.** Legt ein Zug eine Freigabe an, steht ihr Link in
`approval_refs[].approval_url`; den meldest du an den Menschen und arbeitest weiter.

```bash
comvenio login                                                # einmal, im Browser
comvenio whoami --json                                        # Verein und Scopes der Anmeldung
comvenio agent chat "<frage>" --json                          # session_id + response + run_refs + approval_refs
comvenio agent chat "<rückfrage>" --session <session-id> --json   # dieselbe Unterhaltung fortsetzen
```

`comvenio function`, `comvenio automation` und `comvenio agent approval` gibt es im CLI nicht
mehr: Funktionen stehen in der Web-App im Admin-Reiter „Fähigkeiten & Routinen“, Automatisierungen
laufen über die Actions `cai.club.16`–`cai.club.25` (automatisierungen-07) oder unter „Automatisierungen“, Freigaben unter „Mein Agent“, Spur „Braucht dich“. Ein Aufruf endet
mit `USAGE_ERROR` und nennt diesen Ort.

Vollständiger Ablauf (Zustände, was du meldest, Grenzen): Skill `club-agent-lokal` in
`comvenio-tools/workspace-config/skills/club-agent-lokal/SKILL.md`.

## Beispiel-Workflows (Rezepte)

**1. Event mit Bereichen anlegen**
```bash
comvenio event create --title "Sommerfest" --event-type party \
  --visibility-scope public --organizer-type member --department-id <dept> --json
comvenio event area add <event-id> --name "Bühne" --json
comvenio event publish <event-id> --public --json
```

**1b. Darttraining als Vorlage + Terminserie**
```bash
TEMPLATE_ID=$(comvenio event template create --title "Darttraining" --event-type training \
  --visibility-scope member --organizer-type member --department-id <dept> --json | jq -r .id)
SERIES_ID=$(comvenio event series create $TEMPLATE_ID \
  --start-time 2026-07-15T19:00:00+02:00 --frequency weekly --weekdays WE \
  --duration-minutes 120 --json | jq -r .id)
comvenio event series materialize $SERIES_ID \
  --start 2026-07-15T00:00:00+02:00 --end 2027-01-15T00:00:00+01:00 --json
```

**2. Speisekarte rezept-basiert bauen (EMPFOHLEN — echte Allergene, Wiederverwendung)**
```bash
# Vorlage finden -> Rezept (mit Allergenen) -> Karte -> Eintrag (Label/Preis pro Karte)
comvenio template dish --search "Schnitzel" --json
RID=$(comvenio recipe from-template <template-id> --price 12 --json | jq -r .recipe_id)
MID=$(comvenio menu create --name "Festtag" --category Fest --json | jq -r .id)
comvenio menu add-item $MID --recipe $RID --name "Schnitzel mit Kartoffelsalat" --price 12 --json
```
> Vollständiger Leitfaden + Gotchas: **`docs/speisekarten.md`**. Ein `MenuItem` **ohne** `recipe_id`
> (z.B. via `apply --file` mit reinen name+price-Items) hat **keine Allergene** und fehlt in der
> öffentlichen QR-Liste — für echte Karten immer ein Rezept hinterlegen.

Ein Wein mit Glas- und Flaschenpreis bleibt ein Eintrag:
```bash
comvenio menu add-item $MID --recipe $RID --name "Riesling Nahe trocken" --price 4.20 \
  --price-options '[{"label":"0,2 l","price":4.20},{"label":"Flasche","price":15.60}]' --json
```
Bestehende Einträge werden mit `menu update-item <menu-item-id>` geändert. Dafür nie
`add-item` oder `apply` verwenden, weil diese Befehle bewusst neue Einträge anlegen.

**2b. Speisekarte deklarativ im Schwung (apply --file — wenn recipe_ids schon feststehen)**
```bash
comvenio schema menu --json > schema.json     # gültige design_config-Felder / UnitType nachschlagen
# menu.json komponieren (name + items[] MIT recipe_id + optional design_config), dann:
comvenio menu preview --file menu.json --json # Daten + Online-PNG + DIN-A4 prüfen, keine Backend-Writes
comvenio menu apply --file menu.json --json   # Karte + Items im Bulk (kein ai-service, kein zweiter LLM-Call)
```

**2c. Speisekarte aus Foto (Agent interpretiert, CLI persistiert deklarativ)**
```bash
# Foto selbst visuell auswerten, Vorlagen/Rezepte zuordnen und menu.json mit
# recipe_id je Eintrag komponieren; danach deterministisch anwenden:
comvenio menu apply --file menu.json --json
```

**3. Homepage deklarativ bauen (Standardweg — du komponierst)**
```bash
comvenio schema homepage --json > schema.json     # gültige kinds/config/layout nachschlagen
# home.json komponieren (tabs → sections → widgets), dann ansehen → live schalten:
comvenio homepage preview --file home.json --json # pixel-echte Vorschau-URL (kein Live-Write)
comvenio homepage preview --file home.json --open # zusätzlich im Standard-Browser öffnen
comvenio homepage apply --file home.json          # additiv (kein ai-service, kein zweiter LLM-Call)
comvenio homepage apply --file home.json --clear  # bestehende Homepage ersetzen
```

> **Empfohlener Flow:** Struktur aus `schema homepage` komponieren → `homepage preview
> --file` (ansehen, optional `--open`) → `homepage apply --file` (live schalten). `preview`
> mutiert die Homepage **nicht** — es liefert nur eine kurzlebige Vorschau-URL
> (`preview_url`, `expires_at`).

**3b. Design/Theme setzen (config-getrieben, kein club-spezifischer Code)**
```bash
comvenio schema design --json > design-schema.json  # FlexDesignConfig-Vokabular (hero/sections/decor/type/…)
# design_settings.json bauen: { "homepage_theme": "...", "primary_color": "#..", "accent_color": "#..",
#   "homepage_template": "flex", "custom_template_config": { "look_recipe_id": "sport-editorial", <Overrides> } }
comvenio club design --public-template flex --primary "#1c2fb8" --accent "#3d9bff" --font sporty  # Flags
comvenio club design --file design_settings.json --dry-run   # oder: volles Objekt, erst Trockenlauf
comvenio club design --file design_settings.json             # schreibt design_settings (Deep-Merge!)
# Deep-Merge: Live-Schluessel, die die Datei nicht nennt, BLEIBEN. Das CLI listet sie auf stderr
# und warnt vor einem ueberlebenden landing:true (live keine Kopfzeile). "landing": false setzen.
# danach: homepage preview --file home.json  -> rendert das flex-Template MIT dieser Config
```
> Brand-Farben kommen aus `--primary/--accent/--secondary`; Recipe/Layout/Hero/Medienfokus aus
> `custom_template_config`. EIN generisches `flex`-Template, beliebig viele Looks via Config.

**4. Aufgabe mit Context anlegen + zuweisen**
```bash
comvenio task context list --json                 # task_context_id ermitteln
comvenio task create --title "Bestuhlung" --context-id <ctx> --json
comvenio task assign <task-id> --member-id <member> --responsible --json
comvenio task done <task-id> --json
```

**5. Illustrierter Lageplan (D-36 — Generieren = du, nicht der Server)**
```bash
# 1. Kit erzeugen: echter Export als Layout-Referenz + Struktur + fertiger Prompt
comvenio plan illustrate <event-id> --plan <plan-id> --style "Wasserfarben, herbstlich" --json
# -> .comvenio-illustration/<plan-id>/: export.png + plan.json + PROMPT.md

# 2. DU generierst die Illustration mit deinem Bildmodell:
#    PROMPT.md befolgen (Vogelperspektive, KEIN Text im Bild, Layout-Treue zu export.png).

# 3. Echte Beschriftungen (gelbe Fahnen + Linien, exakte Umlaute) deterministisch darüberlegen:
comvenio plan compose <event-id> --plan <plan-id> --image illustration.png --out lageplan.png
# Fahne sitzt daneben? -> Label-Anker im Web-Editor verschieben (D-35), compose erneut (Sekunden).
```

**6. Vereinsnews mit Galerie-Bild als Header (Rich-News, deklarativ)**
```bash
# 1. Das (ggf. mehrtägige) Event finden — bei Festen: Parent + Child-Event pro Tag
comvenio event list --month 2026-07 --json          # parent_event_id / child_events[]

# 2. Galerie-Bild wählen + presigned URL holen. context_label trennt echte Fotos von
#    Geländeplan-Markern/Logos: "gallery" = Galerie-Foto, "gelaendeplan" = Marker/Logo.
comvenio data list --context event --context-id <event-id> --json
comvenio data url  <file_id> --json                 # presigned URL fürs <img> / die Vorschau

# 3. news.json SELBST komponieren (du bist das LLM — kein ai-service):
#    { "title", "teaser", "visibility_scope": "public",
#      "cover_image_file_id": "<file_id>",           # echtes Titelbild (Frontend löst die ID auf)
#      "cover_url": "<presigned>",                   # NUR für die lokale Vorschau (wird beim apply verworfen)
#      "content": "<h2>Freitag …</h2><p>…</p>" }     # rich HTML; Bilder als
#      # <img src="<presigned>" data-comvenio-file-id="<file_id>">

# 4. Ansehen → veröffentlichen
comvenio news preview --file news.json --open       # Backend-Vorschau-URL (echtes Layout, 30-Min-TTL); --local = Offline-Fallback
comvenio news apply   --file news.json --draft      # als Entwurf anlegen (nur Admins sehen es)
comvenio news publish <news-id>                     # live schalten
#   oder in einem Schritt: comvenio news apply --file news.json --publish
```
> **Warum Draft→Publish:** eine News ist ohne `--publish` ein **Entwurf** (`is_draft=true`,
> nicht öffentlich). `preview` erzeugt eine teilbare Backend-Vorschau-URL im echten Layout
> (30 Min gültig, keine echte News), `apply --draft` + `news publish` der saubere
> „erst ansehen, dann live"-Weg (identisches Muster wie `homepage preview` → `apply`).
> Inline-Bilder brauchen `data-comvenio-file-id`, damit das Backend abgelaufene presigned
> URLs automatisch neu signiert. „Jeden Tag beschreiben" = ein `<h2>`-Abschnitt je Child-Event.

## Rich-News-Redaktion (Design-System `.rich-news`)

CLI-News (`design_source=cli`) werden in der Web-App mit dem **`rn-*`-Baukasten** gerendert
(`web-page: rich-news.css`). Du komponierst die Bausteine **frei** — mehr Bilder, Spalten,
Tabellen, Videos sind erwünscht. Qualitätsmassstab: professioneller Zeitungs-/Magazinbericht.
**Vertrag:** dieser Katalog ist 1:1 mit `rich-news.css` synchron — nutze KEINE anderen
`rn-*`-Klassennamen (unbekannte Klassen rendern nur im Basis-Stil).

### Klassen-Katalog (alle verfügbaren Bausteine)

| Klasse | Baustein | Snippet |
|--------|----------|---------|
| `rn-kicker` | Dachzeile über der Headline | `<p class="rn-kicker" data-edit>Gründungsfest</p>` |
| `rn-headline` | Hero-Headline | `<h1 class="rn-headline" data-edit>Zeichen der Gemeinschaft</h1>` |
| `rn-subline` | Unterzeile | `<p class="rn-subline" data-edit>SV feiert drei Tage lang…</p>` |
| `rn-lead` | Lead-/Einstiegsabsatz (grösser) | `<p class="rn-lead" data-edit>Mit einem…</p>` |
| `rn-byline` | Autoren-/Ortsmarke-Zeile | `<p class="rn-byline" data-edit>Obermotzing. Von der Redaktion</p>` |
| `rn-crosshead` | Zwischenüberschrift | `<h2 class="rn-crosshead" data-edit>Ernennung des Ehrenvorstands</h2>` |
| `rn-serif` | Serif-Modifikator (kombinierbar mit headline/crosshead/lead/quote) | `<h1 class="rn-headline rn-serif" data-edit>…</h1>` |
| `rn-dropcap` | Initial am Absatzanfang | `<p class="rn-dropcap" data-edit>Bereits zum Auftakt…</p>` |
| `rn-columns-2` / `rn-columns-3` | Mehrspaltiger Fliesstext (Mobile: 1 Spalte) | `<div class="rn-columns-2"><p data-edit>…</p>…</div>` |
| `rn-figure` | Standard-Bild mit Caption | `<figure class="rn-figure"><img src="…" data-comvenio-file-id="…" alt="…"/><figcaption class="rn-caption" data-edit>Text <span class="rn-credit">Foto: N.N.</span></figcaption></figure>` |
| `rn-figure-full` | Vollbreite-Bild (bricht aus der Lesespalte aus) | `<figure class="rn-figure-full">…wie rn-figure…</figure>` |
| `rn-figure-left` / `rn-figure-right` | Umflossenes Bild (Mobile: gestapelt) | `<figure class="rn-figure-left">…</figure>` |
| `rn-gallery` | Bild-Raster (3/2/1 Spalten responsive) | `<div class="rn-gallery"><img …/><img …/><img …/></div>` |
| `rn-caption` | Bildunterschrift | s. `rn-figure` |
| `rn-credit` | Foto-/Video-Credit in der Caption | `<span class="rn-credit">Foto: Otto Zellmer</span>` |
| `rn-quote` | Zitat-Block (Pull-Quote, Akzent-Rand) | `<blockquote class="rn-quote" data-edit>„80 Jahre…"<span class="rn-quote-source">Johann Busl, Bürgermeister</span></blockquote>` |
| `rn-quote-source` | Zitat-Quelle (in `rn-quote`) | s. `rn-quote` |
| `rn-infobox` | Info-/Fakten-Kasten (getönt) | `<div class="rn-infobox"><p data-edit>…</p></div>` |
| `rn-table` | Daten-Tabelle (Zebra, Mobile scrollbar) | `<div class="rn-table"><table>…</table></div>` |
| `rn-video` | Video-Container 16:9 | `<figure class="rn-video"><video controls preload="metadata"><source src="…" type="video/mp4"/></video></figure>` |
| `rn-divider` | Redaktioneller Trenner | `<hr class="rn-divider"/>` |

### Journalistischer Stil-Guide (Baustein B)

- **Aufbau:** `rn-kicker` (Dachzeile) → `rn-headline` → `rn-subline` → `rn-byline`
  (Ortsmarke) → `rn-lead` → Erzählbogen im Fliesstext → Abschluss (Ausblick/Fazit).
- **Zwischenüberschriften** (`rn-crosshead`) ca. alle 3-5 Absätze — sie strukturieren den Bogen.
- **Zitate** als `rn-quote` mit `rn-quote-source` — wörtliche Rede macht den Bericht lebendig.
- **Jedes Foto** bekommt `rn-caption` + `rn-credit`. Vollbreite-Fotos (`rn-figure-full`) als
  visuelle Anker am Anfang/Ende; umflossene (`rn-figure-left/right`) im Fliesstext.
- **Spalten** (`rn-columns-2`) sparsam für lange Passagen; Tabellen (`rn-table`) für
  Ergebnisse/Zahlen; `rn-infobox` für Fakten am Rand.
- **`data-edit` auf ALLE redaktionellen Textknoten** (h1/h2/p/figcaption/li/blockquote) —
  sonst kann der Vereinsadmin den Text in der Web-App nicht pflegen.
- Bilder aus der Event-Galerie (`comvenio data list/url`) oder eigene Uploads; Inline-Bilder
  immer mit `data-comvenio-file-id`.
- **Nach `news apply`: hochgeladene Assets an die News hängen** (sonst bleiben sie kontextlose
  „tote" Dateien): `comvenio data update <file-id> --context news --context-id <news-id>` —
  die news-id existiert beim Upload noch nicht (Henne-Ei), deshalb NACH dem apply zuordnen.
- Zusätzlich erlaubt: Inline-Styles auf Whitelist-Properties (Layout/Farbe/Typo) — der Katalog
  ist aber der dokumentierte Standardweg.

### Videos einbetten (K6)

Zwei Wege, beide im `rn-video`-Container:

```bash
# Eigenes Video hochladen (Presign-Flow, Limit 200 MB) und einbetten:
comvenio data upload ./festumzug.mp4 --context event --context-id <event-id> --json
comvenio data url <file_id> --json                  # presigned URL fürs <source src>

# Mobile Autoplay (Chrome/Safari spielen große Videos sonst nicht automatisch ab):
# --optimize-video re-encodiert vor dem Upload via ffmpeg (H.264, kein Audio, faststart,
# max. 1280px Breite) — Original bleibt unangetastet, nur die kleine Kopie wird hochgeladen.
# Voraussetzung: ffmpeg im PATH (winget install Gyan.FFmpeg). Details: docs/dateien.md.
comvenio data upload ./festumzug.mp4 --context event --context-id <event-id> --optimize-video --json
```

```html
<!-- Comvenio-Video (S3-URLs werden beim Lesen automatisch re-signed): -->
<figure class="rn-video">
  <video controls preload="metadata" poster="…optional presigned…">
    <source src="…presigned-s3-url…" type="video/mp4" />
    Dein Browser kann dieses Video nicht abspielen.
  </video>
</figure>
<figcaption class="rn-caption" data-edit>Der Festumzug. <span class="rn-credit">Video: SV Motzing</span></figcaption>

<!-- YouTube (NUR youtube-nocookie — andere iframe-Hosts werden vom Renderer entfernt): -->
<div class="rn-video"><iframe src="https://www.youtube-nocookie.com/embed/<video-id>"
  allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
```

Regeln: `autoplay` ist verboten (wird entfernt); `video`/`source`-src nur `https:`;
Videos für News generieren → `comvenio news video` (Remotion, siehe unten).

### Videos generieren (`comvenio news video`, K7)

Rendert **lokal** per Remotion (Node + Chromium, `remotion/`-Unterprojekt — läuft NIEMALS im
Backend). Vier fixe Templates, parametrisiert über eine Zod-validierte `params.json` —
du schreibst KEINE eigenen Remotion-Kompositionen:

| Template | Inhalt | Pflicht-Params | Optional |
|----------|--------|----------------|----------|
| `slideshow` | Galerie-Slideshow, Ken-Burns + Overlays | `title`, `images[]` (min. 2 lokale Pfade), `brandColor` (#rrggbb) | `subtitle`, `overlays[]` (Länge = images), `durationPerImage` (2-10s, Default 4), `logoPath` |
| `result` | Ergebnis-Tafel | `homeTeam`, `awayTeam`, `homeScore`, `awayScore` (int >= 0), `brandColor` | `competition`, `scorers[]` („Name (Minute)"), `date` (ISO), `logoPath` |
| `teaser` | Ankündigungs-Teaser mit Countdown-Optik | `title`, `date` (ISO), `brandColor` | `location`, `ctaText`, `backgroundImage`, `logoPath` |
| `highlight` | Generischer, loopfähiger Highlight-/Auftakt-Clip: Logo-Opener → Hero-Bild → Titel/Datum → Programm-Liste (`items[]`) → optionale Partner-/Gastro-Szene → Hinweis + Sponsoren → Closing | `title`, `brandColor` | `subtitle`, `orgName`, `dateRange`, `kicker`, `itemsHeading`, `items[]` (max. 3, `{label?, text, logo?}`), **`partners[]`** (max. 2, `{name, subtitle?, logo?}` — eigene Szene zwischen Programm-Liste und Hinweis; nur gerendert wenn gesetzt, verlängert das Video automatisch um ~4,3s/128 Frames, kein `durationOverride` nötig), **`partnersBackdrop`** (ein dezentes Deko-Motiv hinter den Partner-Karten, lokaler Bildpfad), `noteText`, `closingText`, `background`, `logo`, `heroImage`, `sponsors[]`, `greenColor`/`creamColor`/`goldColor`, `logoPath` |

```bash
# 1. Bilder beschaffen (Galerie -> lokal): comvenio data download <file_id> --out ./bilder/…
# 2. params.json bauen (Club-Farben kennst du aus dem Kontext — kein Auto-Fetch)
# 3. Rendern (16:9, 1080p, H.264; Dauer: slideshow n*4s, result 12s, teaser 10s, highlight 20s
#    (+~4,3s wenn partners[] gesetzt ist); --duration übersteuert IMMER, egal welches Template):
comvenio news video slideshow --params params.json --out fest.mp4
# 4. Hochladen + Embed-Snippet bekommen (Limit 200 MB):
comvenio news video slideshow --params params.json --upload --context event --context-id <id> --json
# 5. Snippet in news.json einbetten -> news preview -> news apply
```

Erster Render lädt die Chrome-Headless-Shell (~110 MB, einmalig). Fehlen die Dependencies:
`cd remotion && npm install`.

**`highlight` als Quelle für das `background_video`-Widget der Club-Homepage:** Statt eines
Embed-Snippets in einer News kann das gerenderte `highlight`-Video auch als Hintergrund-Loop
der öffentlichen Vereinsseite dienen (Sub-File
`AI-docs/concepts/club/homepage-generator/13-hero-background-video.md`). Dafür **public** und
mit Club-Kontext hochladen statt mit News-Kontext:

```bash
comvenio news video highlight --params highlight.json \
  --upload --context club --context-id <club-id> --public --json
# Antwort enthält file_id -> in einem "background_video"-Widget als video_file_id referenzieren
# (homepage apply / homepage preview, siehe Sub-File 13). Kein news.json-Umweg nötig.
```

## RBAC (serverseitig geprüft)

Dein Token trägt nur deine User-Rechte. Das CLI prüft **nichts** clientseitig —
ein fehlendes Recht ergibt 403 vom Service. Orientierung:

| Command (Beispiel)            | Permission-Key (serverseitig)        |
|-------------------------------|--------------------------------------|
| `member list/show`            | `view_members`                       |
| `member add/update/remove`    | `manage_members`                     |
| `event create` / `event template create` / `event series create` | `create_events` |
| Alle verändernden `event`-Unterbefehle nach der Anlage | überwiegend `manage_events`; Detailausnahmen stehen in `docs/veranstaltungen.md` |
| `booking approve/reject`      | `confirm_object_bookings` (kein Owner-Bypass) |
| `task create`                 | `create_tasks`                       |
| `task assign/done`            | `manage_tasks`                       |
| `menu create/add-item/apply/style` | `create_menus`/`manage_menus`/`manage_club_settings` |
| `homepage preview/apply`          | `manage_club_settings`           |
| `news create/update/delete/apply/publish` | `manage_news` (schließt „Entwürfe sehen" ein) |
| `news preview` (Backend-POST) | `manage_news`; das Öffnen der Vorschau-URL ist auth-frei (TTL + unguessable UUID) |
| `news video --upload` | File-Upload-RBAC (Presign); Rendern selbst ist lokal, ohne Server |
| `data upload` (Event) / `download` | kontextabhängig `write_files`/`manage_events`; Lesen: `read_files` bzw. public |

`member list/show`, `event list/show`, `booking list/show`, `object list`,
`task list/show`, `task context list` brauchen nur Clubmitgliedschaft bzw. einen
Visibility-Filter (kein dedizierter Key).

