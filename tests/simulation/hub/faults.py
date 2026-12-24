"""Counter-check: does the driver notice a broken CLI, and a service that shows too much? One fault at a time goes into a
copy, the scenes that ought to notice it run. The way of the check is the one of ../clubs/faults.py.

    python faults.py <commit of the CLI> <empty folder> --base <folder of a clean run of the same commit> [--only <name>,...]

Whose name stands in a view and who sees an edition is decided by the tournament-service alone, so those faults go into a
copy of the service."""
import sys

import setting  # noqa: F401  (first: it finds ../clubs)
import base
import environment as env
import faults
from faults import TOOLS, Fault

COPY = {name: f"fault-{name}-{base.EXPECT['dienste'][name][:10]}" for name in ("tournament", "object")}  # beside the copy of the CLI
SERVICE, OBJECTS = (f"../{COPY[name]}/app/" for name in ("tournament", "object"))
ACCESS, HIDDEN = SERVICE + "v2/access.py", 'or (t.results_hidden and body.get("takeover"))'
PREVIEW, VENUES = TOOLS + "hub-preview.ts", "apps/mcp-server/src/tools/booking-object-task/venue-preview.ts"

faults.FAULTS = {
    # lines and earlier years
    "rhythmus": Fault("Jeder Rhythmus steht als jährlich da", PREVIEW, 'line.every_years === 1 ? "jedes Jahr"', 'line.every_years ? "jedes Jahr"', "lines", ("LIN",)),
    "frist-verschwiegen": Fault("Die Vorschau verschweigt, dass die Namensfrist vorbei ist", PREVIEW, "end < thisYear()", "false", "lines", ("LIN",)),
    # plan and blocks
    "anderes-objekt": Fault("Dass ein Platz an einem anderen Objekt hängt, fehlt in der Vorschau", VENUES, "relinked.length ? `", "false ? `", "venue", ("PLAN-2",)),
    "andere-sperre": Fault("Die Vorschau verschweigt die zweite Sperre und verspricht freie Buchung", VENUES, "same(item.object_id, block.object_id)).length;", "same(item.object_id, block.object_id)).length * 0;",
                           "venue", ("PLAN-5",)),
    "sperre-ungebunden": Fault("Eine Sperre wird aufgehoben, obwohl die Vorschau nicht mehr stimmt", "apps/mcp-server/src/tools/booking-object-task/preview.ts", "return { subject, summary, bound: summary, effects: [",
                               "return { subject, summary, effects: [", "venue", ("PLAN-6",)),
    "dienst-ohne-neubuchung": Fault("Ist die alte Buchung gelöscht, lässt sich ein Spiel nicht neu buchen (B-2026-12-22-18-203)", SERVICE + "routes/matches.py",
                                    "deleted = _is_gone(exc)", "deleted = False", "venue", ("PLAN-7",)),
    "gebucht-verschiebbar": Fault("Die allgemeine Änderung eines Spiels nimmt Zeit, Ort, Buchung und Merker an (B-2026-12-22-18-205)", SERVICE + "routes/matches.py",
                                  "    _keep_the_booking(match, match_update)\n", "", "booked", ("PLAN-8",)),
    "alter-vorschlag": Fault("Ein Vorschlag von vor der Buchung lässt sich noch annehmen (B-2026-12-22-18-210)", SERVICE + "crud/match.py",
                             'raise ValueError("Only open matches can decide a schedule proposal")\n    if db_match.reservation_id is not None:', 'raise ValueError("Only open matches can decide a schedule proposal")\n    if False:',
                             "booked", ("PLAN-9",)),
    "abgeschaltet-fest": Fault("Eine Buchung auf einem abgeschalteten Objekt lässt sich nicht stornieren (B-2026-12-22-18-207)", OBJECTS + "crud/Object/ObjectReservation.py",
                               "if not db_object.is_active and not ends:", "if not db_object.is_active:", "booked", ("PLAN-10",)),
    "buchung-ueberholt": Fault("Die Buchung schreibt das Spiel, ohne es unter einer Sperre neu zu lesen (B-2026-12-22-18-214)", SERVICE + "crud/match.py",
                               "so that match and reservation agree.\n    db_match = await _get_match_by_id_for_update(db, match_id)", "so that match and reservation agree.\n    db_match = await get_match_by_id(db, match_id)", "booked", ("PLAN-11",)),
    # merged members
    "kapitaen-vergessen": Fault("Beim Zusammenführen behält der Kapitän das alte Mitglied (B-2026-12-22-27-105)", SERVICE + "routes/internal.py",
                                '    "participant_captains": TournamentParticipant.captain_member_id,\n', "", "merged", ("MIT-1",)),
    "start-vergessen": Fault("Beim Zusammenführen behalten die Starts des neuen Bereichs das alte Mitglied (B-2026-12-22-27-105)", SERVICE + "routes/internal.py",
                             "entry.members = [_renamed(member, str(old), str(new)) for member in entry.members]", "entry.members = list(entry.members)", "merged", ("MIT-2",)),
    "loeschfrist-neu": Fault("Das Zusammenführen gilt als Änderung am Start, die Löschfrist beginnt neu", SERVICE + "routes/internal.py",
                             'flag_modified(row, "updated_at")', "pass", "merged", ("MIT-2",)),
    "mitglieder-an-gaeste": Fault("Die Mitglieder einer Mannschaft gehen auch an Gäste (B-2026-12-22-18-212)", SERVICE + "routes/teams.py",
                                  "    if await has_tournament_rights(authorization, tournament):\n        return TeamReadWithDetails.model_validate(team)", "    if True:\n        return TeamReadWithDetails.model_validate(team)", "merged", ("TEAM-1",)),
    "spiel-ganz-an-gaeste": Fault("Ein einzelnes Spiel geht mit Schiedsrichter, Notizen und Konten auch an Gäste (B-2026-12-22-18-213)", SERVICE + "routes/matches.py",
                                  "    if await has_tournament_rights(authorization, tournament):\n        return MatchReadWithDetails.model_validate(match)", "    if True:\n        return MatchReadWithDetails.model_validate(match)", "merged", ("TEAM-1",)),
    "vorschlag-ganz-an-gaeste": Fault("Gäste sehen von einem Terminvorschlag mehr als Zeit, Ort und Seite", SERVICE + "utils/public_redaction.py",
                                      "            if key in self_scheduling\n        }", "        } | self_scheduling", "merged", ("TEAM-1",)),
    "geloeschte-mitspieler": Fault("Die Mannschaft nennt auch gelöschte Mitglieder (B-2026-12-22-18-212)", SERVICE + "crud/team.py",
                                   "selectinload(TournamentTeam.members.and_(TournamentTeamMember.deleted_at.is_(None)))", "selectinload(TournamentTeam.members)", "merged", ("TEAM-1",)),
    # playing areas
    "falsche-flaeche": Fault("Die Vorschau nennt eine andere Spielfläche", PREVIEW, "const place = pick(existing, input.place_id);", "const place = existing[0]!;", "areas", ("ORT",)),
    "schon-da": Fault("Was aus dem Plan schon da ist, fehlt in der Vorschau", PREVIEW, "const there = wanted.length - added.length;", "const there = 0;", "areas", ("ORT-4",)),
    # registration, draw, times
    "falsche-zeit": Fault("Die Rundenzeiten stehen in einer anderen Zeitzone da", TOOLS + "hub-edition.ts", 'timeZone: "Europe/Berlin"', 'timeZone: "UTC"', "entering", ("STA-1",)),
    "altes-los": Fault("Der Start prüft das gezeigte Los nicht", TOOLS + "handlers.ts", '"reveal_run", "expect_fingerprint"]', '"reveal_run"]', "entering", ("STA-5",)),
    "halb-geschrieben": Fault("Eine abgelehnte Anmeldung heißt halb geschrieben und sperrt ihren Schlüssel", "apps/mcp-server/src/domain-runtime.ts", "return triesTeam(request) || readsOptions(request);",
                              "return triesTeam(request);", "entering", ("STA-2",)),
    "links-angeboten": Fault("Einladungslinks werden ohne das Recht dazu angeboten (B-2026-12-22-18-175)", TOOLS + "definitions.ts",
                             '"/v2/tournaments/{tournament_id}/invitations", "tournament_manage")', '"/v2/tournaments/{tournament_id}/invitations", "tournament_review")', "entering", ("STA-3",)),
    "kopie-verschwiegen": Fault("Eine Kopie ist öffentlich, und die CLI sagt etwas anderes", TOOLS + "handlers.ts", 'public: "ist schon öffentlich zu sehen"', 'public: "sieht nur die Turnierleitung"', "copying", ("STA-8",)),
    "jugend-live": Fault("Dass Spielende ihre Live-Stände verlieren, fehlt in der Vorschau", TOOLS + "management-preview.ts", " Live-Stände trägt danach nur noch die Turnierleitung ein.", "", "copying", ("STA-9",)),
    # play
    "doppelt": Fault("Am Tisch geht der Schutz gegen doppelte und überholte Eingaben verloren", TOOLS + "handlers.ts",
                     'body: pick(["home", "away", "confirm", ...TABLE_GUARD])', 'body: pick(["home", "away", "confirm", "game_id"])', "playing", ("SPIEL-7",)),
    "ueberholter-zettel": Fault("Ein überholter Stand des Punktezettels gilt", TOOLS + "hub-results.ts", "export const BOOKING_GUARD = Object.keys(bookingGuard);",
                                'export const BOOKING_GUARD = Object.keys(bookingGuard).filter((key) => key !== "after_seq");', "playing", ("SPIEL-5",)),
    "altes-geraet": Fault("Ein abgelöstes Gerät schreibt weiter", TOOLS + "handlers.ts", 'body: pick(["home", "away", ...WRITER_GUARD]) });\nsimple(t12, "confirm"',
                          'body: pick(["home", "away"]) });\nsimple(t12, "confirm"', "playing", ("SPIEL-4",)),
    "falsche-herkunft": Fault("Beim Verlegen steht die falsche Fläche da", PREVIEW, "const from = existing.find((place) => same(place.id, game.place_id));", "const from = existing[0];",
                              "playing", ("SPIEL-8", "SPIEL-10")),
    "helfer-ansicht": Fault("Die Vorschau eines Ergebnishelfers fragt mit der Ansicht der Leitung", PREVIEW, '["block", "unblock", "move"].includes(op) ? {} : undefined', "undefined", "helping", ("SPIEL-12", "SPIEL-13")),
    "partner-fehlen": Fault("Von zwei gezogenen Partnern steht nur einer da", PREVIEW, 'numbers.join(" und ")', "numbers[0]", "helping", ("SPIEL-12",)),
    "verdeckt-verschwiegen": Fault("Bei verdeckten Ergebnissen behauptet die Vorschau, auf der Fläche liege kein Spiel", PREVIEW, "if (plan.my_points !== undefined) return", "if (false) return", "helping", ("SPIEL-13",)),
    "ohne-uebernahme": Fault("Spielende können den Tisch nicht übernehmen", TOOLS + "handlers.ts", '"/claim"), { body: pick(["name", "takeover", ...WRITER_GUARD])', '"/claim"), { body: pick(["name", ...WRITER_GUARD])', "helping", ("SPIEL-15",)),
    "dienst-ohne-uebernahme": Fault("Der Dienst lehnt die Übernahme durch Spielende auch bei offenen Ergebnissen ab", ACCESS, HIDDEN, 'or body.get("takeover")', "helping", ("SPIEL-15",)),
    "dienst-uebernahme-verdeckt": Fault("Der Dienst erlaubt die Übernahme durch Spielende auch bei verdeckten Ergebnissen", ACCESS, HIDDEN, "or False", "helping", ("SPIEL-15",)),
    "dienst-ohne-nummer": Fault("Der Dienst verschweigt Spielenden die Nummer des letzten Eintrags auch bei offenen Ergebnissen", ACCESS,
                                "request.state.restricted_result = t.results_hidden", "request.state.restricted_result = True", "playing", ("SPIEL-5",)),
    "fremde-seite": Fault("Der Dienst lässt jede angemeldete Person den Live-Stand eines Spiels melden und lesen", SERVICE + "ansicht/live.py",
                          "if not frame.may_report(t.frame_settings, sides, uid):", "if False:", "reporting", ("SPIEL-16",)),
    "stand-verschwiegen": Fault("Bei überholter Fassung fehlt Spielenden der aktuelle Live-Stand", "apps/mcp-server/src/public-tool-error.ts",
                                '(actionId === "cai.turnier.15.matches" || actionId === "cai.turnier.12.play")', '(actionId === "cai.turnier.15.matches")', "reporting", ("SPIEL-16",)),
    "trotzdem-verschwiegen": Fault("Die Vorschau verspricht Spielenden Live-Stände, die der Dienst nur der Leitung erlaubt (B-2026-12-22-18-194)", TOOLS + "hub-edition.ts",
                                   'change.live_scores === "reporters" && !mayReport(change, state)', "false", "reporting", ("SPIEL-17",)),
    "falscher-satz": Fault("Bei abgelehnten Live-Ständen fehlt, dass ein Match-Tiebreak statt des letzten Satzes gemeint ist", "packages/connector-contracts/src/public-errors.ts",
                           " Spielt das Turnier statt des letzten Satzes einen Match-Tiebreak, gehört match_tiebreak: true dazu.", "", "reporting", ("SPIEL-16",)),
    "ohne-grund": Fault("Ein abgelehnter Live-Stand nennt keinen Grund (B-2026-12-22-18-195)", "packages/connector-contracts/src/tournament-live.ts",
                        "refusal.t2_reason_detail ?? `live_${refusal.t2_reason}`", "refusal.t2_reason_detail ?? refusal.detail", "playing", ("SPIEL-9", "SPIEL-11")),
    "sperre-frei": Fault("Die Prüfung vor einer Buchung kennt Sperren nicht (B-2026-12-22-18-176)", "apps/mcp-server/src/tools/booking-object-task/availability.ts",
                         "mergeBusySlots([...busy, ...blocked])", "mergeBusySlots([...busy])", "venue", ("PLAN-4",)),
    "sperre-ausgenommen": Fault("Eine Buchung lässt sich in eine Sperre hinein verlängern", "apps/mcp-server/src/tools/booking-object-task/availability.ts",
                                '{ held: request.operation.operation === "approve" ? null : before }', "{ held: null }", "venue", ("PLAN-4",)),
    "verlegen-ungebunden": Fault("Beim Verlegen einer ganzen Fläche zählt nur, wie viele Spiele dort liegen, nicht welche", PREVIEW, "games: open.map((game) => String(game.id)).sort() }", "games: open.length }",
                                 "playing", ("SPIEL-8",)),
    "uebernahme-versprochen": Fault("Der Hinweis am gesperrten Tisch verspricht Spielenden die Übernahme auch bei verdeckten Ergebnissen", "apps/mcp-server/src/public-tool-error.ts",
                                    "Bei offenen Ergebnissen kann, wer hier mitspielt, vor", "Wer hier mitspielt, kann vor", "helping", ("SPIEL-15",)),
    "kennung-verloren": Fault("Die eigene Kennung einer Eingabe geht am Tisch verloren", TOOLS + "hub-results.ts", "export const TABLE_GUARD = Object.keys(tableGuard);",
                              'export const TABLE_GUARD = Object.keys(tableGuard).filter((key) => key !== "client_op_id");', "unsure", ("SPIEL-14",)),
    # the view
    "ticker-baelle": Fault("Der Ticker endet mit Fehler, sobald ein Tennis- oder Fußballspiel bestätigt ist (B-2026-12-22-18-173)", TOOLS + "schemas.ts",
                           "result: z.union([oResult, z.object(ballResult).partial().strip()]).nullable(),", "result: oResult.nullable(),", "viewing", ("SICHT-4",)),
    "jugendname": Fault("Der Dienst zeigt Namen auch bei Jugend", SERVICE + "ansicht/names.py",
                        'if t.age_class != "adults" or t.public_names != "names" or not t.names_informed_at or t.anonymized_at is not None:', "if t.anonymized_at is not None:", "viewing", ("SICHT-6",)),
    "grenze-u23": Fault("U23 gilt schon als erwachsen", SERVICE + "shared/sport_register.py", 'return "youth" if key.startswith("U") else "adults"', 'return "youth" if key.startswith("U") and key != "U23" else "adults"',
                        "viewing", ("SICHT-6",)),
    "ohne-leserecht": Fault("Der Dienst zeigt eine Ausgabe für Mitglieder auch ohne Leserecht im Verein", SERVICE + "ansicht/view.py",
                            'return level >= LEVELS.get(visibility or "admins", 2)', 'return visibility == "members" or level >= LEVELS.get(visibility or "admins", 2)', "viewing", ("SICHT-5",)),
    "reihenfolge": Fault("Die Ordnung der Rangliste geht verloren", TOOLS + "handlers.ts", '"track_id", "competition", "order", "after", "limit"]', '"track_id", "competition", "after", "limit"]', "annals", ("RANG-1",)),
    "verdeckt": Fault("Eine verdeckte Ausgabe zählt schon in der Rangliste", SERVICE + "ansicht/results.py", "base = [t for t in base if not t.results_hidden]", "base = list(base)", "annals", ("RANG-5",)),
    # clubs and rosters
    "verborgene": Fault("Wie viele Personen verborgen sind, fehlt", TOOLS + "clubs.ts", "  hidden: int,\n", "", "rosters", ("GAST-2",)),
    "kader-jugend": Fault("Der Dienst gibt einen Kader unter U20 heraus", SERVICE + "vereine/public.py", "and bool(team.roster) and sport_register.of_age(team.age_key))", "and bool(team.roster))", "rosters", ("GAST-4",)),
    "geloeschte-mannschaft": Fault("Ist der eingegebene Name einer Mannschaft gelöscht, sind die Listen der Vereine nicht mehr lesbar", TOOLS + "clubs.ts",
                                   "id: uuid, name: word.nullable(), age_key: word.nullable(), roster_count", "id: uuid, name: word, age_key: word.nullable(), roster_count", "endings", ("VOR-10",)),
    # rights
    "ohne-recht": Fault("Ein Mitglied darf Einladungslinks anlegen, soweit es an der CLI liegt", TOOLS + "definitions.ts",
                        'tournamentWrite("invitations_create", "POST", "/v2/tournaments/{tournament_id}/invitations")', 'playerWrite("invitations_create", "POST", "/v2/tournaments/{tournament_id}/invitations")', "rights", ("RECHT-1",)),
    "ohne-zugriff": Fault("Das Übernehmen aus dem Plan verlangt keinen Zugriff auf Objekte", TOOLS + "definitions.ts", '{ public: true, scopes: ["event.write", "object.read"] }', "{ public: true }", "rights", ("RECHT-5",)),
    # previews
    "ungebunden": Fault("Eine Bestätigung gilt auch, wenn die Vorschau nicht mehr stimmt", TOOLS + "policies.ts", "|| isHubWrite(request.definition.action_id, request.operation.operation))) {", ")) {", "promises", ("VOR-3",)),
    "laeuft-verschwiegen": Fault("Die Vorschau verschweigt, dass das Turnier läuft (B-2026-12-22-18-174)", TOOLS + "preview.ts", 'running: "Es läuft gerade."', 'running: ""', "promises", ("VOR-4",)),
    "ende-ungebunden": Fault("Das Löschen gilt auch, wenn das Turnier seit der Vorschau gestartet ist", TOOLS + "preview.ts", "const bound = loses ? {", "const bound = false ? {", "endings", ("VOR-6",)),
    "verlust-verschwiegen": Fault("Dass die Daumen verloren gehen, fehlt in der Vorschau der Absage", TOOLS + "preview.ts", '"Ticker, Live-Stände, Daumen, Tipps und Reaktionen werden gelöscht. Anmeldungen, Spiele',
                                  '"Ticker, Live-Stände, Tipps und Reaktionen werden gelöscht. Anmeldungen, Spiele', "endings", ("VOR-7",)),
    "ticker-verschwiegen": Fault("Dass bei einer Absage vor dem Start der Ticker verloren geht, fehlt in der Vorschau (B-2026-12-22-18-195)", TOOLS + "preview.ts",
                                 '"Ticker, Tipps und Reaktionen werden gelöscht. Anmeldungen bleiben."', '"Tipps und Reaktionen werden gelöscht. Anmeldungen bleiben."', "endings", ("VOR-7",)),
    "nachruecken-verschwiegen": Fault("Dass beim Zurücksetzen Wartende nachrücken, fehlt in der Vorschau", TOOLS + "preview.ts", " Wer auf der Warteliste steht, kann nachrücken.", "", "endings", ("VOR-8",)),
    "falscher-wettbewerb": Fault("Die Vorschau nennt einen anderen Wettbewerb als den, der gelöscht wird", TOOLS + "preview.ts",
                                 ".map((item) => record(item)).find((item) => String(item.id).toLowerCase() === id.toLowerCase());", ".map((item) => record(item))[0];", "endings", ("VOR-9",)),
    "mannschaft-verschwiegen": Fault("Dass beim Anonymisieren die Namen gemeldeter Mannschaften bleiben, fehlt in der Vorschau", TOOLS + "preview.ts", " und ihrer gemeldeten Mannschaften", "",
                                     "endings", ("VOR-10",)),
    "ort-verschwiegen": Fault("Dass beim Anonymisieren der Spielort verloren geht, fehlt in der Vorschau", TOOLS + "preview.ts", "Kontakte eingeladener Vereine, Spielort, Ticker", "Kontakte eingeladener Vereine, Ticker",
                              "endings", ("VOR-10",)),
    "dienst-behaelt-namen": Fault("Der Dienst behält beim Anonymisieren die Namen und Konten der Paare", SERVICE + "ansicht/settings.py", "e.members = []", "e.members = e.members", "endings", ("VOR-10",)),
    # secrets
    "link-im-protokoll": Fault("Der Connector schreibt Einladungslinks ins Protokoll", TOOLS + "handlers.ts", "  const rows = Array.isArray(value) ? value : [];\n  return { invitations: rows.map((row) => {",
                               "  const rows = Array.isArray(value) ? value : [];\n  console.error(JSON.stringify(rows));\n  return { invitations: rows.map((row) => {", "rosters,rights,closing", ("GEH-3",)),
}

_export = env.export
env.export = lambda service, commit, name=None: _export(service, commit, name or COPY.get(service))

if __name__ == "__main__":
    for service in COPY:  # before the first fault looks for its file
        env.export(service, base.EXPECT["dienste"][service])
    sys.exit(faults.main())
