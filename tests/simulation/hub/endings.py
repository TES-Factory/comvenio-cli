"""VOR, second part: cancelling, resetting and deleting. The confirmation holds only for the tournament the preview named, as
it stood then; and what the preview says is lost or stays is counted in the database, before and after. Anonymising is
looked at from the other end as well: whoever took part is searched for in every row that hangs on the tournament."""
from __future__ import annotations

import json

import ought
import stage
from cli import rid
from stage import PERSONS, VERA, WANDA
from world import A, MAIL_CLUB, TEAMS

CHANGED = ("CONFIRMATION_MISMATCH", "CONFLICT")
TYPED = ("Ida Nachgemeldet / Jobst Nachgemeldet", "Karin Zugabe / Lorenz Zugabe")
CANCELS = {"ende": "absagen", "endgültig": True, "danach": "nur löschen"}
RUN = ["Ticker", "Live-Stände", "Daumen", "Tipps", "Reaktionen"]
RESETS = {"ende": "zurücksetzen", "danach": "vor dem Start", "verliert": ["Durchgänge", "Spiele", "Ergebnisse", "Endplätze", "Siegerehrung", *RUN], "bleibt": ["Anmeldungen", "Spielflächen"], "rückt_nach": True, "endgültig": True}
ANONYMIZES = {"ende": "anonymisieren", "zustand": "finished", "endgültig": True,
              "verliert": ["Namen", "Vereine der Teams", "Spielende mit ihren Konten", "Einladungslinks", "Kontakte eingeladener Vereine", "Spielort", *RUN],
              "bleibt": ["Startnummern", "Spiele", "Ergebnisse", "die Namen eingeladener Vereine", "ihrer gemeldeten Mannschaften", "interne Notizen"]}


def held(sim, t: str, again: bool = False) -> dict[str, int]:
    """How many of each thing a preview can name are there; `again`: without the news that registration is open (again),
    which a reset writes anew."""
    count = lambda *tables, more="": sum(sim.rows(f"select count(*) as n from {x} where tournament_id = '{t}'{more}")[0]["n"] for x in tables)  # noqa: E731
    live = " and deleted_at is null"
    all_of = lambda table, more, key="tournament_id": sim.rows(f"select count(*) as n from {table} where {key} = '{t}' and ({more})")[0]["n"]  # noqa: E731
    told = " and kind not in ('tournament_opened', 'tournament_reset')" if again else ""
    return {"Durchgänge": count("t2_round", more=live), "Spiele": count("t2_game", "tn_match", more=live), "Ergebnisse": count("t2_game", "tn_match", more=f"{live} and result is not null and result::text <> 'null'"),
            "Endplätze": count("t2_placement", "tn_placement", more=live), "Ticker": count("t2_ticker", more=told), "Live-Stände": count("t2_live_step", more=live), "Daumen": count("t2_cheer"),
            "Tipps": count("t2_tip"), "Reaktionen": count("t2_reaction"), "Anmeldungen": count("t2_entry", more=live), "Spielflächen": count("t2_place", more=live),
            "Namen": all_of("t2_entry", "name !~ '^(Paar|Start|Team) [0-9]+$'"), "Vereine der Teams": all_of("t2_entry", "coalesce(represented_club_id::text, club_name, club_logo_url, club_team_id::text) is not null"),
            "Spielende mit ihren Konten": all_of("t2_entry", "members::text <> '[]'") + all_of("t2_solo", "user_id is not null or display_name <> 'anonym'") + all_of("t2_club_team", "roster::text <> '[]' or reported_by is not null"),
            "Einladungslinks": all_of("t2_invitation", "deleted_at is null"), "Kontakte eingeladener Vereine": all_of("t2_club_invitation", "coalesce(email, contact_name) is not null"),
            "die Namen eingeladener Vereine": all_of("t2_club_invitation", "name <> ''"), "ihrer gemeldeten Mannschaften": all_of("t2_club_team", "public_name is not null"), "Startnummern": all_of("t2_entry", "start_no is not null and deleted_at is null"),
            "Spielort": all_of("t2_tournament", "venue is not null", "id"), "interne Notizen": all_of("t2_tournament", "notes is not null", "id")}


def finder(sim, t: str):
    """Looks for a word in every row that hangs on the tournament, however far away: rows that carry its id, then those that
    carry an id of these, and so on. Gives the columns the word stands in."""
    tables = [r["name"] for r in sim.rows("select relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where relkind = 'r' and nspname = 'public'")]
    known, new, held_by = set(), {t}, {}
    while new - known:
        known |= new
        held_by = {n: [r["row"] for r in sim.rows(f"select to_jsonb(x) as row from \"{n}\" x where x::text ~ '{'|'.join(sorted(known))}'")] for n in tables}
        new = {r["id"] for found in held_by.values() for r in found if isinstance(r.get("id"), str)}
    return lambda word: sorted({f"{n}.{k}" for n, found in held_by.items() for r in found for k, v in r.items() if word in json.dumps(v, ensure_ascii=False)})


def endings(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    evening = None
    order = lambda operation, **more: {"operation": operation, "tournament_id": evening.t, **more}  # noqa: E731
    reset = lambda: order("reset", reveal_run=evening.now["reveal_run"])  # noqa: E731
    status = lambda: rows(f"select status from t2_tournament where id = '{evening.t}' and deleted_at is null")  # noqa: E731
    start = lambda: evening.control("start", seed=41)  # noqa: E731

    with run.step("Hanna (Turnierleitung)", "VOR-6", "03 delete, 05 cancel und reset: ist das Turnier seit der Vorschau gestartet, beendet oder umbenannt, gilt die Bestätigung nicht mehr; eine Anmeldung mehr ändert daran nichts") as (c, out):
        evening = stage.Watten(sim, "Zwischendurch gestartet", ought.berlin(2027, 10, 2), tables=("Tisch 1", "Tisch 2"))
        cli.never(c, "confirm, obwohl es nicht läuft", "Hanna", "03", order("delete", confirm=True), "CONFLICT", "läuft nicht")
        cli.never(c, "zurücksetzen vor dem Start", "Hanna", "05", reset(), "CONFLICT")
        cli.never(c, "löschen, dazwischen umbenannt", "Hanna", "03", order("delete"), CHANGED, between=lambda: evening.head(title="Neuer Name"))
        cli.never(c, "absagen, dazwischen gestartet", "Hanna", "05", order("cancel"), CHANGED, between=start)
        c.eq("es läuft", status(), [{"status": "running"}])
        cli.never(c, "zurücksetzen, dazwischen beendet", "Hanna", "05", reset(), CHANGED, between=lambda: (evening.beat(VERA, 5), evening.finish()))
        c.eq("es ist abgeschlossen", status(), [{"status": "finished"}])
        cli.never(c, "absagen nach dem Abschluss", "Hanna", "05", order("cancel"), "CONFLICT")

        evening = stage.Watten(sim, "Doch nicht gelöscht", ought.berlin(2027, 10, 3), tables=("Tisch 1", "Tisch 2"))
        cli.never(c, "löschen, dazwischen gestartet", "Hanna", "03", order("delete"), CHANGED, between=start)
        c.eq("es ist noch da und läuft", (status(), held(sim, evening.t)["Spiele"]), ([{"status": "running"}], 1))

        evening = stage.Watten(sim, "Eine Anmeldung mehr", ought.berlin(2027, 10, 9), tables=("Tisch 1", "Tisch 2"))
        shown = cli.preview(c, "Hanna", "03", order("delete"))
        evening.enter(TYPED[:1])
        done = cli.confirm("Hanna", shown)
        c.ok("eine Anmeldung mehr: die Bestätigung gilt noch", done.code == 0, done)
        c.eq("gelöscht", status(), [])

    def loses(c, what: str, action: str, order_: dict, says: dict, there: tuple, after: str) -> None:
        """What the preview names as lost is there before and gone afterwards; everything else is as it was."""
        again = says["ende"] == "zurücksetzen"
        before = held(sim, evening.t, again)
        c.eq(f"{what}: vorher vorhanden", [k for k in there if not before[k]], [])
        cli.order(c, "Hanna", action, order_, {"gegenstand": evening.title, **says})
        c.eq(f"{what}: danach", held(sim, evening.t, again), {k: 0 if k in says["verliert"] else n for k, n in before.items()})
        c.eq(f"{what}: Zustand", status(), [{"status": after}] if after else [])

    def takes_part(seq_of: str) -> None:
        """A tip before the start, a reaction and a thumb while it runs: only over the site, the CLI has no order for the first two."""
        item = next(x for x in cli.sees("Helga", evening.t, "/ticker", limit=100)["items"] if x["kind"] == seq_of)
        cli.ask("Helga", f"/v2/view/tournaments/{evening.t}/ticker/{item['seq']}/reaction", method="PUT", view=None, body={"reaction": "applaus"})

    tip = lambda: cli.ask("Helga", f"/v2/tournaments/{evening.t}/tip", method="PUT", view=None, body={"start_no": 1})  # noqa: E731
    with run.step("Hanna (Turnierleitung), Helga, Olaf", "VOR-7", "05 cancel und reset, 03 delete: was die Vorschau als verloren nennt, war da und ist weg, was bleibt, bleibt; Tipps, Reaktionen, Daumen, Ticker, Live-Stände, Ergebnisse gezählt") as (c, out):
        evening = stage.Watten(sim, "Abgesagt vor dem Start", ought.berlin(2027, 10, 16))
        tip()
        loses(c, "Absage vor dem Start", "05", order("cancel"), {**CANCELS, "zustand": "open", "verliert": ["Ticker", "Tipps", "Reaktionen"], "bleibt": ["Anmeldungen"]}, ("Ticker", "Tipps", "Anmeldungen"), "cancelled")
        cli.never(c, "nach der Absage wieder öffnen", "Hanna", "05", order("open"), "CONFLICT")

        def half_way(title: str, day: int) -> None:
            """A Watten evening after its first round, the second one drawn; everybody took part."""
            nonlocal evening
            evening = stage.Watten(sim, title, ought.berlin(2027, 10, day), settings={"round_count": 2, "games_per_match": 1})
            tip()
            evening.control("start", seed=42)
            evening.beat(VERA, 9)
            evening.control("next_round", seed=43)
            takes_part("game_confirmed")
            cli.do("Olaf", "16", order("cheer", ref=f"w-2-{evening.game(VERA)['table_no']}", side="home"))

        half_way("Abgesagt mittendrin", 17)
        loses(c, "Absage mittendrin", "05", order("cancel"), {**CANCELS, "zustand": "running", "verliert": RUN, "bleibt": ["Anmeldungen", "Spiele", "Ergebnisse"]},
              ("Ticker", "Daumen", "Tipps", "Reaktionen", "Anmeldungen", "Spiele", "Ergebnisse"), "cancelled")

        half_way("Zurück auf Anfang", 23)
        loses(c, "zurücksetzen mittendrin", "05", reset(), {**RESETS, "zustand": "running"}, ("Durchgänge", "Spiele", "Ergebnisse", "Ticker", "Daumen", "Tipps", "Reaktionen", "Anmeldungen", "Spielflächen"), "open")
        start()
        evening.beat(WANDA, 3)
        evening.control("next_round", seed=44)
        evening.beat(WANDA, 4)
        evening.finish()
        loses(c, "zurücksetzen nach dem Abschluss", "05", reset(), {**RESETS, "zustand": "finished"}, ("Durchgänge", "Spiele", "Ergebnisse", "Endplätze", "Ticker", "Anmeldungen", "Spielflächen"), "open")

        evening = stage.Balls(sim, "Zurück beim Tennis", ought.berlin(2027, 10, 24, 9), "tennis", (*VERA, *WANDA), tables=("Platz 1", "Platz 2"))
        start()
        one, two = evening.open()
        cli.do("Hanna", "15", {"operation": "live", "match_id": one["id"], "run": 1, "version": 0, "sets": [{"home": 2, "away": 1, "tiebreak": None, "match_tiebreak": False}]})
        cli.do("Hanna", "15", {"operation": "set", "match_id": two["id"], "type": "played", "winner": "home", "sets": [{"home": 6, "away": 1}, {"home": 6, "away": 2}], "confirm": True})
        takes_part("match_confirmed")
        cli.do("Olaf", "16", order("cheer", ref=f"b-main-{one['match_no']}", side="home"))
        loses(c, "Tennis zurücksetzen", "05", reset(), {**RESETS, "zustand": "running"}, ("Spiele", "Ergebnisse", "Ticker", "Live-Stände", "Daumen", "Reaktionen", "Anmeldungen", "Spielflächen"), "open")

        half_way("Gelöscht mittendrin", 30)
        cli.order(c, "Hanna", "03", order("delete", confirm=True), {"gegenstand": evening.title, "ende": "löschen", "zustand": "running", "verliert": ["Anmeldungen", "Spielflächen", "Spiele", "Ergebnisse", "Ticker", "Tipps", "Reaktionen"], "endgültig": True})
        c.eq("auch Tipps, Reaktionen und Daumen sind gelöscht", {k: held(sim, evening.t)[k] for k in ("Tipps", "Reaktionen", "Daumen", "Ticker")}, {"Tipps": 0, "Reaktionen": 0, "Daumen": 0, "Ticker": 0})
        evening = stage.Watten(sim, "Nur ein Entwurf", ought.berlin(2027, 10, 31), pairs=())
        evening.control("draft")
        cli.order(c, "Hanna", "03", order("delete"), {"gegenstand": evening.title, "ende": "löschen", "zustand": "draft", "verliert": ["Anmeldungen", "Spielflächen", "Ticker", "Tipps", "Reaktionen"], "endgültig": True})

    with run.step("Hanna (Turnierleitung)", "VOR-8", "05 reset mit Warteliste: wer nach dem Zurücksetzen nachrückt, steht in der Vorschau (turnier-rahmen v4, 2.5)") as (c, out):
        evening = stage.Balls(sim, "Tennis mit Warteliste", ought.berlin(2027, 11, 6, 9), "tennis", ("Vera", "Veit"), tables=("Platz 1",), order={"registration": {"open": True, "max_entries": 2}})
        cli.do("Wanda", "11", order("register", **{"as": "single", "display_name": stage.PERSONS["Wanda"].name, "hide_name": False, "notice": 2}))
        states = lambda: {e["name"]: e["status"] for e in rows(f"select name, status from t2_entry where tournament_id = '{evening.t}' and deleted_at is null")}  # noqa: E731
        vera, veit, wanda = (stage.PERSONS[p].name for p in ("Vera", "Veit", "Wanda"))
        c.eq("Wanda wartet", states(), {vera: "confirmed", veit: "confirmed", wanda: "waitlist"})
        start()
        stage.Watten.look(evening)
        cli.do("Hanna", "04", order("withdraw", entry_id=evening.entries[veit]["id"]))
        before = states()
        c.eq("während des Turniers rückt niemand nach", before, {vera: "confirmed", veit: "withdrawn", wanda: "waitlist"})
        cli.order(c, "Hanna", "05", reset(), {"gegenstand": evening.title, **RESETS, "zustand": "running"})
        c.eq("Wanda rückt nach, sonst niemand", states(), {**before, wanda: "confirmed"})

    with run.step("Hanna (Turnierleitung)", "VOR-9", "13.competitions delete: einen leeren Nebenwettbewerb mit seinem Namen löschen, ohne tournament_id mit dem Weg zu ihm; belegt, fremd, dazwischen umbenannt") as (c, out):
        other, evening = evening, stage.Balls(sim, "Tennis mit Nebenwettbewerb", ought.berlin(2027, 11, 7, 9), "tennis", ("Vera",), tables=("Platz 1",))
        side = lambda key, title: cli.do("Hanna", "13", order("create", key=key, title=title, entry_kind="single"))["id"]  # noqa: E731
        listed = lambda: rows(f"select title from t2_competition where tournament_id = '{evening.t}' and deleted_at is null and key <> 'main' order by title")  # noqa: E731
        away = lambda competition, **more: {"operation": "delete", "competition_id": competition, **more}  # noqa: E731
        here = {"tournament_id": evening.t}
        women, men = side("damen", "Damen am Abend"), side("herren", "Herren am Abend")
        main = rows(f"select id from t2_competition where tournament_id = '{evening.t}' and key = 'main'")[0]["id"]
        got = cli.never(c, "der Hauptwettbewerb", "Hanna", "13", away(main, **here), "CONFLICT", "Hauptwettbewerb")
        c.eq("schon vor der Bestätigung", got.preview, None)
        young = side("jugend", "Jugend am Abend")
        cli.do("Hanna", "04", order("add", informed=True, entries=[{"name": "Quirin Nebenbei", "kind": "single", "competition_id": young}]))
        cli.never(c, "ein Nebenwettbewerb mit einer Meldung", "Hanna", "13", away(young, **here), "CONFLICT", "Teilnehmende")
        cli.never(c, "Wettbewerb eines anderen Turniers", "Hanna", "13", away(women, tournament_id=other.t), "NOT_FOUND")
        cli.never(c, "dazwischen umbenannt", "Hanna", "13", away(women, **here), CHANGED,
                  between=lambda: cli.do("Hanna", "13", {"operation": "update", "competition_id": women, "changes": {"title": "Damen am Morgen"}}))
        only = {"ende": "löschen", "nur": "vor dem Start, ohne Meldung", "endgültig": True}
        cli.order(c, "Hanna", "13", away(women, **here), {"wettbewerb": "Damen am Morgen", "gegenstand": evening.title, **only}, touches="tournament.t2_competition tournament.t2_tournament")
        c.eq("nur dieser ist weg", listed(), [{"title": "Herren am Abend"}, {"title": "Jugend am Abend"}])
        cli.order(c, "Hanna", "13", away(men), {"wettbewerb": None, "name_mit": "tournament_id", **only}, touches="tournament.t2_competition tournament.t2_tournament")
        c.eq("auch der andere ist weg", listed(), [{"title": "Jugend am Abend"}])

    anonymize = lambda title=None: order("anonymize", confirm_title=title or evening.title)  # noqa: E731

    def anonymized(c, what: str, there: tuple, words: dict[str, str], stay: dict[str, list[str]]) -> None:
        """The words are found before and nowhere afterwards, but for what `stay` names; numbers, results and ranks are the same."""
        kept = lambda: [rows(f"select {what_} from {table} where tournament_id = '{evening.t}' order by id") for table, what_ in (  # noqa: E731
            ("t2_entry", "id, start_no, status"), ("t2_game", "id, home_entry_id, away_entry_id, result, status"), ("tn_match", "id, home_entry_id, away_entry_id, result, status"),
            ("t2_placement", "id, entry_id, rank"), ("tn_placement", "id, entry_id, rank"), ("t2_club_invitation", "id, name, guest_club_id, status"), ("t2_club_team", "id, public_name, age_key, roster_count, status"))]
        notes = lambda: rows(f"select title, notes from t2_tournament where id = '{evening.t}'")  # noqa: E731
        find, was = finder(sim, evening.t), (kept(), notes())
        c.eq(f"{what}: vorher zu finden", [k for k, word in words.items() if not find(word)], [])
        loses(c, what, "03", anonymize(), ANONYMIZES, there, "finished")
        find = finder(sim, evening.t)
        c.eq(f"{what}: danach noch zu finden", {k: at for k, word in words.items() if (at := find(word))}, stay)
        c.eq(f"{what}: Startnummern, Ergebnisse, Plätze, Vereine und Notizen", (kept(), notes()), was)
        said = cli.call("Helga", "16", order("tournament")).out + json.dumps(cli.sees("Helga", evening.t), ensure_ascii=False)
        c.eq(f"{what}: Mitglieder lesen keinen Namen mehr", [k for k, word in words.items() if word in said], [])
        cli.order(c, "Hanna", "03", anonymize(), {"gegenstand": evening.title, **ANONYMIZES}, touches="")

    with run.step("Hanna (Turnierleitung), Vera, Helga, Olaf, Karl", "VOR-10", "03 anonymize eines abgeschlossenen Turniers: Namen, Konten, Vereine, Kontakte, Links und Spielort sind in keiner Zeile des Dienstes mehr, Startnummern, Ergebnisse, Vereinsnamen der Einladungen und Notizen bleiben") as (c, out):
        evening = stage.Watten(sim, "Watten ohne Namen", ought.berlin(2027, 11, 13), pairs=(VERA, WANDA, *TYPED), tables=("Tisch 1", "Tisch 2"), order={"notes": "Schlüssel liegt beim Wirt"})
        cli.do("Hanna", "11", order("invitations_create", count=1, label="Stammtisch am Ofen"))
        tip()
        start()
        play = lambda operation, **more: cli.do("Vera", "play", {"operation": operation, "game_id": evening.game(VERA)["id"], **more})  # noqa: E731
        play("claim", name="Handy am Ofen")
        play("sheet_create", partie_no=1)
        cli.never(c, "solange es läuft", "Hanna", "03", anonymize(), "CONFLICT")
        play("release")
        for one in (VERA, next(p for p in evening.entries if evening.game(p)["id"] != evening.game(VERA)["id"])):
            evening.beat(one, 7)
        takes_part("game_confirmed")
        evening.finish()
        cli.never(c, "falscher Titel zur Bestätigung", "Hanna", "03", anonymize("Watten mit Namen"), ("VALIDATION_FAILED", "CONFLICT"))
        people = {f"Name {p}": PERSONS[p].name for p in (*VERA, *WANDA)} | {f"Konto {p}": PERSONS[p].id for p in (*VERA, *WANDA, "Hanna", "Helga")} | {n: n for two in TYPED for n in two.split(" / ")}
        anonymized(c, "Watten", ("Namen", "Spielende mit ihren Konten", "Einladungslinks", "Spielort", "Ticker", "Tipps", "Reaktionen", "Startnummern", "Spiele", "Ergebnisse", "Endplätze", "interne Notizen"),
                   {**people, "Spielort": "Vereinsheim", "Beschriftung des Links": "Stammtisch am Ofen"}, {})

        evening = stage.Balls(sim, "Fußball ohne Namen", ought.berlin(2027, 11, 14, 10), "football", ("Kickers Handgemacht",), tables=("Feld 1",))
        version = cli.ask("Hanna", f"/v2/tournaments/{evening.t}/clubs/settings")["version"]
        cli.do("Hanna", "17", order("settings_set", expected_version=version, access="invited", roster_public=False, teams_per_club=None))
        cli.do("Hanna", "17", order("invite", request_id=rid(), clubs=[{"club_id": A.id}, MAIL_CLUB]))
        team = cli.do("Karl", "18", order("report", team_season_id=sim.stock["herren-a"]["season"], request_id=rid(), roster=sim.squad("herren-a", None, "Karl"), notice=1))["ids"][0]
        cli.do("Hanna", "17", {"operation": "confirm", "team_id": team, "expected_version": sim.team(team)["version"]})
        start()
        match = evening.open()[0]
        cli.do("Hanna", "15", {"operation": "live", "match_id": match["id"], "run": 1, "version": 0, "regular": {"home": 1, "away": 0}, "period": "first_half"})
        cli.do("Hanna", "15", {"operation": "set", "match_id": match["id"], "type": "played", "winner": "home", "goals": {"home": 2, "away": 0}, "confirm": True})
        evening.finish()
        stage.quiet(sim)
        squad = {f"Kader {p['name']}": p["name"] for p in sim.squad_names("herren-a", None, "Karl")}
        anonymized(c, "Fußball", ("Namen", "Vereine der Teams", "Spielende mit ihren Konten", "Kontakte eingeladener Vereine", "Spielort", "Ticker", "Live-Stände", "Startnummern", "Spiele", "Ergebnisse", "Endplätze", "die Namen eingeladener Vereine", "ihrer gemeldeten Mannschaften"),
                   {**squad, "Konto Karl": PERSONS["Karl"].id, "Konto Hanna": PERSONS["Hanna"].id, "Handgemacht": "Kickers Handgemacht", "Adresse": MAIL_CLUB["email"], "Ansprechperson": MAIL_CLUB["contact_name"],
                    "Spielort": "Sportgelände", "Verein Karl": A.name, "Mannschaft Karl": TEAMS["herren-a"].name, "Verein ohne Comvenio": MAIL_CLUB["name"]},
                   {"Verein Karl": ["t2_club_invitation.name", "t2_club_team.public_name"], "Mannschaft Karl": ["t2_club_team.public_name"], "Verein ohne Comvenio": ["t2_club_invitation.name"]})
        # what is erased stands as empty in every list that carries it, for the host and for the club
        shown = [cli.shows(c, "Übersicht der Leitung", "Hanna", "17", order("overview"), cli.ask("Hanna", f"/v2/tournaments/{evening.t}/clubs")),
                 cli.shows(c, "Mannschaft bei der Leitung", "Hanna", "17", {"operation": "team", "team_id": team}, cli.ask("Hanna", f"/v2/club-teams/{team}")),
                 cli.shows(c, "Turnier beim Gastverein", "Karl", "18", order("show"), cli.ask("Karl", f"/v2/tournaments/{evening.t}/guest", view=None, club=A)),
                 cli.shows(c, "Mannschaft beim Gastverein", "Karl", "18", {"operation": "show", "team_id": team}, cli.ask("Karl", f"/v2/club-teams/{team}", view=None, club=A)),
                 cli.shows(c, "alle Einladungen des Gastvereins", "Karl", "18", {"operation": "invitations"}, cli.ask("Karl", f"/v2/clubs/{A.id}/tournament-invitations", view=None, club=A))]
        name = f"{A.name} {TEAMS['herren-a'].name}"
        c.eq("jede davon nennt die Mannschaft noch mit ihrem öffentlichen Namen", [name in json.dumps(got, ensure_ascii=False) for got in shown], [True] * 5)
        c.eq("aber keine Person und keine Adresse", [k for k, word in {**squad, "Adresse": MAIL_CLUB["email"], "Ansprechperson": MAIL_CLUB["contact_name"]}.items() if word in json.dumps(shown[:4], ensure_ascii=False)], [])
