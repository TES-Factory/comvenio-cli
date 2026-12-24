"""SICHT: what the view shows to everybody, to a member, to a player and to another club: games and their course, thumbs, the
ticker of three sports, the tournaments of a club; and that nobody under age is named."""
from __future__ import annotations

import json

import ought
import stage
from cli import rid
from stage import VERA, WANDA, WON, pair
from world import HOST, PERSONS

THIS = ought.today().year
SERIES = "Lindenauer Watt-Pokal"
TYPED = ("Emil Wirtshaus / Frieda Wirtshaus", "Otto Stammgast / Paula Stammgast")
FIRST, SECOND = pair(VERA), pair(WANDA)
ALL_NAMES = [x.split(" ", 1)[1] for x in (PERSONS[p].name for p in (*VERA, *WANDA))]


def viewing(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    evening = None
    order = lambda operation, **more: {"operation": operation, "tournament_id": evening.t, **more}  # noqa: E731
    changes = lambda **more: order("update", changes=more)  # noqa: E731
    games = lambda person="Helga", number=1: cli.shows(c, f"games als {person}", person, "16", order("games", round=number), cli.sees(person, evening.t, "/games", round=number)).get("items", [])  # noqa: E731
    match = lambda ref, person="Helga": cli.shows(c, f"match als {person}", person, "16", order("match", ref=ref), cli.sees(person, evening.t, f"/matches/{ref}"))  # noqa: E731
    ticker = lambda person="Helga", **more: cli.shows(c, f"ticker {more or ''}", person, "16", order("ticker", **more), cli.sees(person, evening.t, "/ticker", **{**more, **({"kinds": ",".join(more["kinds"])} if "kinds" in more else {})})).get("items", [])  # noqa: E731
    kinds = lambda items: [x["kind"] for x in items]  # noqa: E731

    with run.step("Helga und Olaf (Mitglieder), Vera (spielt mit), Udo (anderer Verein)", "SICHT-1", "16 games und match, Watten: Spielbezug, Namen, Tisch, Verlauf der Partien, wer was sieht") as (c, out):
        evening = stage.Watten(sim, "Schauwatten", ought.berlin(2027, 4, 3), pairs=(VERA, WANDA, *TYPED), tables=("Tisch 1", "Tisch 2"), settings={"round_count": 1, "games_per_match": 1})
        evening.control("start", seed=12)
        game = evening.game(VERA)
        ref, rival = f"w-1-{game['table_no']}", next(n for n, e in evening.entries.items() if e["id"] in (game["home"]["entry_id"], game["away"]["entry_id"]) and n != FIRST)
        cli.never(c, "Udo ist mit einem anderen Verein verbunden", "Udo", "16", order("games", round=1), "NOT_FOUND", "den du im verbundenen Verein sehen darfst")
        # turnier-rahmen v4 §2.4: whoever the management typed in, without an account, stays a number until the club lifts that
        spoken = {e["id"]: f"Paar {e['start_no']}" if n in TYPED else n for n, e in evening.entries.items()}
        for person in ("Helga", "Vera", "Olaf"):
            c.eq(f"{person}: zwei Spiele, Namen nur mit Konto", sorted((x["ref"], x["home"]["label"], x["away"]["label"]) for x in games(person)),
                 sorted((f"w-1-{g['table_no']}", *(spoken[g[s]["entry_id"]] for s in ("home", "away"))) for g in evening.round()))
        side = "home" if game["home"]["entry_id"] == evening.entries[FIRST]["id"] else "away"
        other = "away" if side == "home" else "home"
        sheet = cli.do("Vera", "play", {"operation": "sheet_create", "game_id": game["id"], "partie_no": 1})
        hands = [(side, 5), (other, 4), (side, 5), (side, 3), (side, 2)]
        for at, (who, points) in enumerate(hands):
            cli.do("Vera", "play", {"operation": "sheet_entry", "scoresheet_id": sheet["id"], "side": who, "points": points, "kind": "game", "client_entry_id": rid(), "after_seq": at})
        score, steps = {"home": 0, "away": 0}, []
        for who, points in hands:
            score = {**score, who: score[who] + points}
            steps.append((score["home"], score["away"]))
        seen = match(ref)
        c.eq("Verlauf der Partie", [(s.get("home"), s.get("away")) for s in seen["course"]["partien"][0]["steps"]] if "partien" in (seen.get("course") or {}) else seen.get("course"), steps)
        cli.never(c, "ein Spiel, das es nicht gibt", "Helga", "16", order("match", ref="w-1-9"), "NOT_FOUND", "Dieses Spiel")
        cli.never(c, "eine Runde, die es nicht gibt", "Helga", "16", order("games", round=7), "VALIDATION_FAILED", "Durchgang")

    cheer = lambda side: order("cheer", ref=ref, side=side)  # noqa: E731
    votes = lambda: {k: v for k, v in cli.sees("Helga", evening.t, f"/matches/{ref}")["cheers"].items() if k != "mine"}  # noqa: E731
    cheered = "tournament.t2_cheer tournament.t2_cheer_window tournament.t2_tournament"
    with run.step("Helga, Olaf, Vera", "SICHT-2", "16 cheer: drücken, umentscheiden, zurücknehmen; nur die Anzahl ist zu sehen; nach der Bestätigung geschlossen; ausgeschaltet") as (c, out):
        label = {side: FIRST, other: spoken[evening.entries[rival]["id"]]}
        sides = {"spiel": [label["home"], label["away"]]}
        cli.order(c, "Helga", "16", cheer("home"), {**sides, "daumen": label["home"], "bisher": None, "sieht": "nur Anzahl"}, touches=cheered)
        cli.order(c, "Olaf", "16", cheer("home"), {**sides, "daumen": label["home"], "bisher": None, "sieht": "nur Anzahl"}, touches=cheered)
        cli.order(c, "Helga", "16", cheer("away"), {**sides, "daumen": label["away"], "bisher": label["home"], "sieht": "nur Anzahl"}, touches=cheered)
        cli.order(c, "Helga", "16", cheer("away"), {**sides, "daumen": label["away"], "nichts": True})
        c.eq("je einer", votes(), {"home": 1, "away": 1, "open": True})
        c.eq("niemand sieht, wer gedrückt hat", [w for w in (PERSONS["Olaf"].id, "Olaf") if w in cli.call("Vera", "16", order("match", ref=ref)).out], [])
        cli.order(c, "Olaf", "16", cheer(None), {**sides, "daumen": None, "bisher": label["home"]}, touches=cheered)
        c.eq("zurückgenommen", votes(), {"home": 0, "away": 1, "open": True})
        cli.do("Hanna", "03", changes(engagement={"cheers": False}))
        cli.never(c, "ausgeschaltet", "Olaf", "16", cheer("home"), "CONFLICT", "ausgeschaltet")
        cli.do("Hanna", "03", changes(engagement={"cheers": True}))
        cli.do("Hanna", "08", {"operation": "confirm", "game_id": game["id"]})
        cli.never(c, "nach dem Ergebnis", "Olaf", "16", cheer("home"), "CONFLICT", "kein Daumen mehr")
        c.eq("die einzelnen Daumen sind gelöscht", rows(f"select user_id from t2_cheer where tournament_id = '{evening.t}'"), [])

    with run.step("Helga (Mitglied)", "SICHT-3", "16 ticker, Watten: gespannt, Partie gewonnen, bestätigt; nach Art, Runde und Start gefiltert; seitenweise; unbekannte Art") as (c, out):
        items = ticker(limit=100)
        c.eq("lückenlos und in Reihenfolge", [x["seq"] for x in items], sorted({x["seq"] for x in items}, reverse=items[0]["seq"] > items[-1]["seq"]))
        c.eq("je Schritt eine Meldung", {k: kinds(items).count(k) for k in ("play_booked", "tense_reached", "partie_won", "game_confirmed")}, {"play_booked": 5, "tense_reached": 1, "partie_won": 1, "game_confirmed": 1})
        end = next(x for x in items if x["kind"] == "game_confirmed")["data"]
        c.eq("Ergebnis wie gespielt", end["result"], {side: {"wins": 1, "points": WON}, other: {"wins": 0, "points": 4}})
        c.eq("nur eine Art", kinds(ticker(kinds=["partie_won"])), ["partie_won"])
        c.eq("nur eine Runde", len(ticker(round=1, kinds=["game_confirmed"])), 1)
        c.eq("nur ein Start, der nicht spielte", ticker(start_no=next(e["start_no"] for n, e in evening.entries.items() if n not in (FIRST, rival)), kinds=["game_confirmed", "partie_won"]), [])
        page = ticker(limit=3)
        c.eq("weiter ab der letzten Meldung", [x["seq"] for x in ticker(after=max(x["seq"] for x in page), limit=100) + page if x["kind"]], [x["seq"] for x in items if x not in page] + [x["seq"] for x in page])
        cli.never(c, "eine Art, die es nicht gibt", "Helga", "16", order("ticker", kinds=["erfunden"]), "VALIDATION_FAILED", "kennt der Ticker nicht")

    with run.step("Helga (Mitglied), Hanna", "SICHT-4", "16 ticker, games und match für Tennis und Fußball mit bestätigten Ergebnissen (-173): Sätze, Tore, Verlängerung, Elfmeter") as (c, out):
        evening = stage.Balls(sim, "Schautennis", ought.berlin(2027, 8, 7, 9), "tennis", (*VERA, *WANDA), tables=("Platz 1", "Platz 2"))
        evening.control("start", seed=13)
        one, two = evening.open()
        sets = [{"home": 6, "away": 4, "tiebreak": None, "match_tiebreak": False}, {"home": 7, "away": 6, "tiebreak": [7, 5], "match_tiebreak": False}]
        cli.do("Hanna", "15", {"operation": "live", "match_id": one["id"], "run": 1, "version": 0, "sets": sets[:1]})
        cli.do("Hanna", "15", {"operation": "set", "match_id": one["id"], "type": "played", "winner": "home", "sets": [{"home": 6, "away": 4}, {"home": 7, "away": 6, "tiebreak": [7, 5]}], "confirm": True})
        cli.do("Hanna", "15", {"operation": "set", "match_id": two["id"], "type": "walkover", "winner": "away", "confirm": True})
        got = ticker(limit=100)
        ends = [x["data"] for x in got if x["kind"] == "match_confirmed"]
        played = next((x["result"] for x in ends if x["result"]["outcome"] == "played"), {})
        c.eq("Tennis: Sätze im Ticker", ([(s["home"], s["away"]) for s in played.get("sets", [])], played.get("winner")), ([(6, 4), (7, 6)], "home"))
        c.eq("kampflos nennt keine Namen", [(x["result"], [k for k in ("home", "away") if "label" in (x.get(k) or {})]) for x in ends if x["result"]["outcome"] != "played"], [({"outcome": "awarded", "winner": "away"}, [])])
        c.eq("erster Satz als Moment", [(x["data"]["set_no"], x["data"]["home_games"], x["data"]["away_games"]) for x in got if x["kind"] == "set_won"], [(1, 6, 4)])
        c.eq("Spiel mit Ergebnis", next(x for x in games() if x["ref"] == f"b-main-{one['match_no']}")["result"]["winner"], "home")
        match(f"b-main-{one['match_no']}")
        evening = stage.Balls(sim, "Schaufußball", ought.berlin(2027, 6, 26, 10), "football", ("Rot Lindenau", "Blau Lindenau"), tables=("Hauptfeld",),
                              order={"settings": {"knockout_tiebreak": "extra_time_penalties"}})
        evening.control("start", seed=14)
        one = evening.open()[0]
        for at, (home, away, period, minute) in enumerate(((0, 0, "first_half", None), (1, 0, "first_half", 9), (1, 1, "second_half", 77))):
            cli.do("Hanna", "15", {"operation": "live", "match_id": one["id"], "run": 1, "version": at, "regular": {"home": home, "away": away}, "period": period, **({"minute": minute} if minute else {})})
        cli.do("Hanna", "15", {"operation": "set", "match_id": one["id"], "type": "played", "winner": "away", "goals": {"home": 1, "away": 1}, "extra_time": {"home": 1, "away": 1}, "penalties": {"home": 3, "away": 5}, "confirm": True})
        got = ticker(limit=100)
        end = next((x["data"]["result"] for x in got if x["kind"] == "match_confirmed"), None)
        c.eq("Fußball: Ergebnis im Ticker", end, {"outcome": "played", "winner": "away", "goals": {"home": 1, "away": 1}, "extra_time": {"home": 1, "away": 1}, "penalties": {"home": 3, "away": 5}})
        c.eq("Tore mit Minute", sorted((x["data"]["minute"], x["data"]["side"]) for x in got if x["kind"] == "goal"), [(9, "home"), (77, "away")])
        shown = match(f"b-main-{one['match_no']}")
        c.eq("Verlauf mit Toren", [(g["side"], g["minute"], g["home"], g["away"]) for g in (shown.get("course") or {}).get("goals", [])], [("home", 9, 1, 0), ("away", 77, 1, 1)])

    listed = lambda person, **more: cli.shows(c, f"club_tournaments als {person}", person, "16", {"operation": "club_tournaments", **more}, cli.ask(person, f"/v2/view/clubs/{(PERSONS[person].club or HOST).id}/tournaments", view=None, club=PERSONS[person].club or HOST, **more))["items"]  # noqa: E731
    with run.step("Hanna, Helga, Vera, Noemi (ohne Leserecht), Udo (anderer Verein), Gast", "SICHT-5", "16 club_tournaments: ein Entwurf nur für die Leitung, eine Ausgabe für Mitglieder nicht für andere Vereine") as (c, out):
        secret = cli.do("Hanna", "03", {"operation": "create", "title": "Nur für die Leitung", "preset": "preiswatten"})["id"]
        inside = stage.Watten(sim, "Nur für Mitglieder", ought.berlin(2027, 10, 2), pairs=(), visibility="members").t
        found = {person: {x["id"] for x in listed(person, limit=100)} for person in ("Hanna", "Helga", "Vera")}
        c.eq("wer den Entwurf und die Mitglieder-Ausgabe sieht", {p: (secret in f, inside in f) for p, f in found.items()}, {"Hanna": (True, True), "Helga": (False, True), "Vera": (False, True)})
        for person in ("Helga", "Udo"):
            for order_, what in (({"operation": "tournament", "tournament_id": secret if person == "Helga" else inside}, "tournament"), ({"operation": "games", "tournament_id": secret if person == "Helga" else inside, "round": 1}, "games")):
                cli.never(c, f"{person}: {what} einer Ausgabe, die nicht für diese Person ist", person, "16", order_, "NOT_FOUND", "den du im verbundenen Verein sehen darfst")
        # turnier-ansicht v1 §2a: "members" needs the right to read in the club or an entry of one's own. Udo already ends at the border
        # between the clubs; Noemi is connected with this club and has neither, so here the rule itself decides.
        listing = {x["id"] for x in listed("Noemi", limit=100)}
        c.eq("Noemi sieht Öffentliches, aber weder den Entwurf noch die Mitglieder-Ausgabe", (evening.t in listing, secret in listing, inside in listing), (True, False, False))
        for order_, what in (({"operation": "tournament", "tournament_id": inside}, "tournament"), ({"operation": "games", "tournament_id": inside, "round": 1}, "games"), ({"operation": "ticker", "tournament_id": inside}, "ticker")):
            cli.never(c, f"Noemi: {what} der Mitglieder-Ausgabe", "Noemi", "16", order_, "NOT_FOUND", "den du im verbundenen Verein sehen darfst")
        c.eq("Mitglieder-Ausgabe beim Dienst selbst: Mitglied, ohne Leserecht, Gast", [sim.call(p, "GET", f"/v2/view/tournaments/{inside}", None, club_id=HOST.id, view=None).status for p in ("Helga", "Noemi", None)], [200, 404, 404])
        own = cli.call("Udo", "16", {"operation": "club_tournaments", "limit": 100})
        c.eq("Udo bekommt nur Turniere des eigenen Vereins", [x["title"] for x in (own.result or {}).get("club_tournaments", own.result or {}).get("items", [])], [])

    with run.step("Helga (Mitglied), Vera (spielt mit), Udo, Gast, Hanna", "SICHT-6", "Jugend, auch mit Konto: Startnummern statt Namen in Spielen, Spiel, Ticker und Chronik; Grenze der Altersklassen; Namen freigeben und Live durch Spielende gehen nicht; die Leitung sieht die Namen") as (c, out):
        # Guests without an account are numbers among adults too, so only players with an account show what the age does.
        # turnier-ansicht v2 §11: U23 is the last class of youth, unclear counts as youth, ADULT and O30 are adults.
        for key, named in (("U23", False), (None, False), ("ADULT", True), ("O30", True)):
            evening = stage.Watten(sim, f"Altersgrenze {key or 'ungeklärt'}", ought.berlin(2027, 4, 17), adults=True)
            c.eq(f"{key}: vor der Änderung mit Namen", evening.now["public_names"], "names")
            if key != "ADULT":
                evening.change(**({"age_key": key, **({"confirm_adults": True} if key == "O30" else {})} if key else {"age_class": None}))
            evening.control("start", seed=3)
            numbers = {e["id"]: f"Paar {e['start_no']}" for e in evening.entries.values()}
            game = evening.game(VERA)
            want = [n if named else numbers[e["id"]] for s in ("home", "away") for n, e in evening.entries.items() if e["id"] == game[s]["entry_id"]]
            for person in ("Helga", "Vera", None):
                seen = games(person) if person else cli.sees(None, evening.t, "/games", round=1)["items"]
                c.eq(f"{key or 'ungeklärt'}: {person or 'Gast'} liest {'Namen' if named else 'Nummern'}", [seen[0][s]["label"] for s in ("home", "away")], want)

        kids = (VERA, "Lisl Jungblut / Maxl Jungblut")
        jid = stage.series(sim, "Lindenauer Jugendwatten")
        evening = stage.Watten(sim, "Jugendwatten", ought.berlin(2027, 4, 24, 14), pairs=kids, adults=False, order={"series_id": jid})
        evening.control("start", seed=16)
        ref = f"w-1-{evening.game(VERA)['table_no']}"
        cli.never(c, "Namen öffentlich zeigen", "Hanna", "03", changes(public_names="names", names_informed=True), ("CONFLICT", "VALIDATION_FAILED"))
        cli.never(c, "Live-Stände durch Spielende", "Hanna", "03", changes(live_scores="reporters"), ("CONFLICT", "VALIDATION_FAILED"), "Erwachsene")
        c.eq("nur Nummern", [sorted((x["home"]["label"], x["away"]["label"])) for x in games()], [["Paar 1", "Paar 2"]])
        cli.order(c, "Helga", "16", order("cheer", ref=ref, side="home"), {"spiel": [f"Paar {x['start_no']}" for x in (cli.sees("Helga", evening.t, f"/matches/{ref}")[s] for s in ("home", "away"))],
                  "daumen": f"Paar {cli.sees('Helga', evening.t, f'/matches/{ref}')['home']['start_no']}", "bisher": None, "sieht": "nur Anzahl"}, touches=cheered)
        evening.beat(VERA, 7)
        evening.finish()
        personal = ("Jungblut", "Lisl", "Maxl", *(PERSONS[p].name.split(" ", 1)[1] for p in VERA), *(PERSONS[p].id for p in VERA), *(PERSONS[p].member_id for p in VERA))
        for person in ("Helga", "Olaf", "Vera", "Udo"):
            told = "".join(cli.call(person, "16", o).out for o in (order("tournament"), order("games", round=1), order("match", ref=ref), order("ticker", limit=100), {"operation": "chronicle", "series_id": jid},
                                                                  {"operation": "rankings", "scope": "series", "series_id": jid}, {"operation": "series", "series_id": jid}))
            c.eq(f"{person}: weder Name noch Kennung einer Person", [w for w in personal if w in told], [])
        public = "".join(json.dumps(cli.sees(None, evening.t, tail, **more), ensure_ascii=False) for tail, more in (("", {}), ("/games", {"round": 1}), (f"/matches/{ref}", {}), ("/ticker", {})))
        c.eq("Gast: weder Name noch Kennung einer Person", [w for w in personal if w in public], [])
        c.eq("keine Sieger in der Chronik, keine Rangliste", (cli.ask("Helga", f"/v2/view/series/{jid}/chronicle", view=None)["honor_roll"][0]["winners"],
             cli.call("Helga", "16", {"operation": "rankings", "scope": "series", "series_id": jid}).result.get("rankings", {}).get("items")), ([], []))
        c.eq("die Leitung sieht die Namen bei den Einträgen, nicht bei den Spielen",
             ["Jungblut" in cli.call("Hanna", action, {**({"operation": "show"} if action == "03" else {}), "tournament_id": evening.t}).out for action in ("03", "07")], [True, False])
