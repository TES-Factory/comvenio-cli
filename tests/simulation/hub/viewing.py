"""SICHT: what the view shows to everybody, to a member, to a player and to another club: games and their course, the ticker
of three sports, rankings, chronicle, comparison; and what it must not show while results are hidden or for youth."""
from __future__ import annotations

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


def pokal(sim) -> list[ought.Edition]:
    """Three editions in one series, two lines. By titles and points the first pair leads, by won partien the second."""
    if not hasattr(sim, "pokal"):
        sid = stage.series(sim, SERIES)
        winter, summer = stage.line(sim, sid, "Winterpokal", 1, 1), stage.line(sim, sid, "Sommerpokal")
        in_line = lambda line: {"series_id": sid, "track_id": line}  # noqa: E731
        one = stage.played(sim, f"Winterpokal {THIS - 2}", ought.berlin(THIS - 2, 1, 20), 3, order=in_line(winter))
        two = stage.Watten(sim, f"Winterpokal {THIS - 1}", ought.berlin(THIS - 1, 1, 18), pairs=(VERA, WANDA, *TYPED), tables=("Tisch 1", "Tisch 2"),
                           settings={"round_count": 1, "games_per_match": 3}, order=in_line(winter))
        two.control("start", seed=11)
        no = {name: e["start_no"] for name, e in two.entries.items()}
        sim.cli.do("Hanna", "06", {"tournament_id": two.t, "round": 1, "pairings": [{"home_start_no": no[a], "away_start_no": no[b]} for a, b in ((FIRST, SECOND), TYPED)]})
        two.beat(WANDA, 3 * 14, wins=3)
        two.beat(TYPED[0], WON + 2 * 5, wins=2, their_wins=1, own=2 * WON + 7)
        two.finish()
        three = stage.played(sim, f"Sommerpokal {THIS - 1}", ought.berlin(THIS - 1, 8, 9), 14, order=in_line(summer))
        sim.pokal = sid, winter, summer, [one, two, three]
    return [e.edition() for e in sim.pokal[3]]


def viewing(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    evening = None
    order = lambda operation, **more: {"operation": operation, "tournament_id": evening.t, **more}  # noqa: E731
    changes = lambda **more: order("update", changes=more)  # noqa: E731
    games = lambda person="Helga", number=1: cli.shows(c, f"games als {person}", person, "16", order("games", round=number), cli.seen(person, evening.t, "/games", round=number)).get("items", [])  # noqa: E731
    match = lambda ref, person="Helga": cli.shows(c, f"match als {person}", person, "16", order("match", ref=ref), cli.seen(person, evening.t, f"/matches/{ref}"))  # noqa: E731
    ticker = lambda person="Helga", **more: cli.shows(c, f"ticker {more or ''}", person, "16", order("ticker", **more), cli.seen(person, evening.t, "/ticker", **{**more, **({"kinds": ",".join(more["kinds"])} if "kinds" in more else {})})).get("items", [])  # noqa: E731
    kinds = lambda items: [x["kind"] for x in items]  # noqa: E731

    with run.step("Helga (Mitglied), Vera (spielt mit), Udo (anderer Verein)", "SICHT-1", "16 games und match, Watten: Spielbezug, Namen, Tisch, Verlauf der Partien, wer was sieht") as (c, out):
        evening = stage.Watten(sim, "Schauwatten", ought.berlin(2027, 4, 3), pairs=(VERA, WANDA, *TYPED), tables=("Tisch 1", "Tisch 2"), settings={"round_count": 1, "games_per_match": 1})
        evening.control("start", seed=12)
        game = evening.game(VERA)
        ref, rival = f"w-1-{game['table_no']}", next(n for n, e in evening.entries.items() if e["id"] in (game["home"]["entry_id"], game["away"]["entry_id"]) and n != FIRST)
        for person in ("Helga", "Vera", "Udo"):
            c.eq(f"{person}: zwei Spiele mit Namen", sorted((x["ref"], x["home"]["label"], x["away"]["label"]) for x in games(person)),
                 sorted((f"w-1-{g['table_no']}", *(next(n for n, e in evening.entries.items() if e["id"] == g[s]["entry_id"]) for s in ("home", "away"))) for g in evening.round()))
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
    votes = lambda: {k: v for k, v in cli.seen("Helga", evening.t, f"/matches/{ref}")["cheers"].items() if k != "mine"}  # noqa: E731
    cheered = "tournament.t2_cheer tournament.t2_cheer_window tournament.t2_tournament"
    with run.step("Helga, Olaf, Vera", "SICHT-2", "16 cheer: drücken, umentscheiden, zurücknehmen; nur die Anzahl ist zu sehen; nach der Bestätigung geschlossen; ausgeschaltet") as (c, out):
        label = {side: FIRST, other: rival}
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
        cli.do("Hanna", "15", {"operation": "set", "match_id": one["id"], "type": "played", "sets": [{"home": 6, "away": 4}, {"home": 7, "away": 6, "tiebreak": [7, 5]}], "confirm": True})
        cli.do("Hanna", "15", {"operation": "set", "match_id": two["id"], "type": "walkover", "winner": "away", "confirm": True})
        got = ticker(limit=100)
        ends = [x["data"] for x in got if x["kind"] == "match_confirmed"]
        played = next((x["result"] for x in ends if x["result"]["outcome"] == "played"), {})
        c.eq("Tennis: Sätze im Ticker", ([(s["home"], s["away"]) for s in played.get("sets", [])], played.get("winner")), ([(6, 4), (7, 6)], "home"))
        c.eq("kampflos nennt keine Namen", [(x["result"], [k for k in ("home", "away") if "label" in (x.get(k) or {})]) for x in ends if x["result"]["outcome"] != "played"], [({"outcome": "awarded", "winner": "away"}, [])])
        c.eq("erster Satz als Moment", [(x["data"]["set_no"], x["data"]["home_games"], x["data"]["away_games"]) for x in got if x["kind"] == "set_won"], [(1, 6, 4)])
        c.eq("Spiel mit Ergebnis", next(x for x in games() if x["ref"] == f"b-main-{one['match_no']}")["result"]["winner"], "home")
        match(f"b-main-{one['match_no']}")
        evening = stage.Balls(sim, "Schaufußball", ought.berlin(2027, 6, 26, 10), "football", ("Rot Lindenau", "Blau Lindenau"), tables=("Hauptfeld",))
        evening.control("start", seed=14)
        one = evening.open()[0]
        for at, (home, away, period, minute) in enumerate(((0, 0, "first_half", None), (1, 0, "first_half", 9), (1, 1, "second_half", 77))):
            cli.do("Hanna", "15", {"operation": "live", "match_id": one["id"], "run": 1, "version": at, "regular": {"home": home, "away": away}, "period": period, **({"minute": minute} if minute else {})})
        cli.do("Hanna", "15", {"operation": "set", "match_id": one["id"], "type": "played", "goals": {"home": 1, "away": 1}, "extra_time": {"home": 1, "away": 1}, "penalties": {"home": 3, "away": 5}, "confirm": True})
        got = ticker(limit=100)
        end = next((x["data"]["result"] for x in got if x["kind"] == "match_confirmed"), None)
        c.eq("Fußball: Ergebnis im Ticker", end, {"outcome": "played", "winner": "away", "goals": {"home": 1, "away": 1}, "extra_time": {"home": 1, "away": 1}, "penalties": {"home": 3, "away": 5}})
        c.eq("Tore mit Minute", sorted((x["data"]["minute"], x["data"]["side"]) for x in got if x["kind"] == "goal"), [(9, "home"), (77, "away")])
        shown = match(f"b-main-{one['match_no']}")
        c.eq("Verlauf mit Toren", [(g["side"], g["minute"], g["home"], g["away"]) for g in (shown.get("course") or {}).get("goals", [])], [("home", 9, 1, 0), ("away", 77, 1, 1)])

    editions = pokal(sim)
    sid, winter, summer, evenings = sim.pokal
    ranked = lambda person="Helga", **more: cli.shows(c, f"rankings {more}", person, "16", {"operation": "rankings", "scope": "series", "series_id": sid, **more}, cli.ask(person, "/v2/view/rankings", view=None, scope=more.get("scope", "series"), series_id=sid, **{k: v for k, v in more.items() if k != "scope"}))  # noqa: E731
    with run.step("Helga (Mitglied), Vera, Udo (anderer Verein)", "SICHT-5", "16 rankings über drei Ausgaben: nach Titeln, Siegen und Punkten, je Linie, eigene Zeile; Paare ohne Konto zählen nicht") as (c, out):
        for by in ("titles", "wins", "points"):
            want, got = ought.rankings(editions, by), ranked(order=by)
            c.eq(f"nach {by}: eigene Rechnung", got["items"], want["items"])
            c.eq(f"nach {by}: gezählt und ausgelassen", got["explain"], want["explain"])
        c.eq("nach Siegen führt ein anderer als nach Titeln", (ranked(order="wins")["items"][0]["label"], ranked()["items"][0]["label"]), (SECOND, FIRST))
        want = ought.rankings([editions[0], editions[1]])
        got = ranked(scope="track", track_id=winter)
        c.eq("nur die Winterlinie", (got["items"], got["explain"]), (want["items"], want["explain"]))
        got = ranked("Vera")
        c.eq("Vera findet die eigene Zeile", (got["mine"] or {}).get("label"), FIRST)
        c.eq("Helga hat keine", ranked()["mine"], None)
        c.eq("eine Zeile je Seite", [x["label"] for x in ranked(limit=1)["items"] + ranked(after=1, limit=1)["items"]], [x["label"] for x in ought.rankings(editions)["items"]])
        cli.never(c, "Linie ohne track_id", "Helga", "16", {"operation": "rankings", "scope": "track", "series_id": sid}, ("INVALID_INPUT", "VALIDATION_FAILED"), "track_id")
        c.eq("ein anderer Verein sieht die öffentliche Reihe genauso", ranked("Udo")["items"], ought.rankings(editions)["items"])

    with run.step("Helga (Mitglied)", "SICHT-6", "16 chronicle: Ehrentafel, ewige Tabelle, größtes Feld, wiederholter Titel; ein Nachtrag steht dort nie") as (c, out):
        cli.do("Hanna", "02", {"operation": "history_add", "series_id": sid, "year": THIS - 9, "title": "Pokal aus alter Zeit", "champion_label": "Zenzi Vorzeit / Lenz Vorzeit", "informed": True})
        got = cli.shows(c, "chronicle", "Helga", "16", {"operation": "chronicle", "series_id": sid}, cli.ask("Helga", f"/v2/view/series/{sid}/chronicle", view=None))
        c.eq("Ehrentafel, neueste zuerst", got["honor_roll"], ought.honor_roll(editions))
        c.eq("ewige Tabelle", got["eternal"]["items"], ought.rankings(editions)["items"])
        c.eq("größtes Feld", next(x for x in got["records"] if x["key"] == "largest_field"), {"key": "largest_field", "value": 4, "edition": editions[1].label})
        c.eq("zweiter Titel desselben Paars", got["lead"], {"kind": "repeat_title", "count": 2, "previous_edition": editions[0].label})
        c.eq("kein Nachtrag", [w for w in ("Vorzeit", "alter Zeit") if w in str(got)], [])
        only = cli.shows(c, "chronicle der Sommerlinie", "Helga", "16", {"operation": "chronicle", "series_id": sid, "track_id": summer}, cli.ask("Helga", f"/v2/view/series/{sid}/chronicle", view=None, track_id=summer))
        c.eq("nur der Sommer", only["honor_roll"], ought.honor_roll([editions[2]]))

    ref_of = lambda edition, side: f"{edition.tournament}:{edition.starts[side]}"  # noqa: E731
    with run.step("Helga (Mitglied)", "SICHT-7", "16 head_to_head: alle Spiele zweier Paare; mit sich selbst oder mit einem Paar ohne Konto nicht") as (c, out):
        a, b = ref_of(editions[0], FIRST), ref_of(editions[2], SECOND)
        got = cli.shows(c, "head_to_head", "Helga", "16", {"operation": "head_to_head", "series_id": sid, "a": a, "b": b}, cli.ask("Helga", f"/v2/view/series/{sid}/head-to-head", view=None, a=a, b=b))
        c.eq("eigene Rechnung", {k: v for k, v in got.items() if k not in ("a", "b")}, ought.versus(editions, FIRST, SECOND))
        for what, x, y in (("mit sich selbst", a, ref_of(editions[2], FIRST)), ("mit einem Paar, das nicht zählt", a, ref_of(editions[1], TYPED[0]))):
            cli.never(c, what, "Helga", "16", {"operation": "head_to_head", "series_id": sid, "a": x, "b": y}, "NOT_FOUND", "nicht vergleichen")

    listed = lambda person, **more: cli.shows(c, f"club_tournaments als {person}", person, "16", {"operation": "club_tournaments", **more}, cli.ask(person, f"/v2/view/clubs/{(PERSONS[person].club or HOST).id}/tournaments", view=None, club=PERSONS[person].club or HOST, **more))["items"]  # noqa: E731
    with run.step("Hanna, Helga, Vera, Udo (anderer Verein)", "SICHT-8", "16 club_tournaments: neueste zuerst; ein Entwurf nur für die Leitung, eine Ausgabe für Mitglieder nicht für andere Vereine") as (c, out):
        secret = cli.do("Hanna", "03", {"operation": "create", "title": "Nur für die Leitung", "preset": "preiswatten"})["id"]
        inside = stage.Watten(sim, "Nur für Mitglieder", ought.berlin(2027, 10, 2), pairs=(), visibility="members").t
        found = {person: {x["id"] for x in listed(person, limit=100)} for person in ("Hanna", "Helga", "Vera")}
        c.eq("wer den Entwurf und die Mitglieder-Ausgabe sieht", {p: (secret in f, inside in f) for p, f in found.items()}, {"Hanna": (True, True), "Helga": (False, True), "Vera": (False, True)})
        for person in ("Helga", "Udo"):
            for order_, what in (({"operation": "tournament", "tournament_id": secret if person == "Helga" else inside}, "tournament"), ({"operation": "games", "tournament_id": secret if person == "Helga" else inside, "round": 1}, "games")):
                cli.never(c, f"{person}: {what} einer Ausgabe, die nicht für diese Person ist", person, "16", order_, "NOT_FOUND", "nicht sichtbar")
        own = cli.call("Udo", "16", {"operation": "club_tournaments", "limit": 100})
        c.eq("Udo bekommt nur Turniere des eigenen Vereins", [x["title"] for x in (own.result or {}).get("club_tournaments", own.result or {}).get("items", [])], [])
        done = listed("Helga", status="finished", limit=100)
        c.eq("nur beendete, neueste zuerst", [x["title"] for x in done if x["series_id"] == sid], [e.title for e in reversed(editions)])

    objection = lambda on: {"operation": "rankings_objection", "object": on}  # noqa: E731
    with run.step("Veit (spielte mit Vera), Helga", "SICHT-9", "16 rankings_objection: der ganze Start fehlt in Rangliste, Chronik und Vergleich; im Turnier steht er weiter; zurücknehmen stellt es wieder her") as (c, out):
        own = {"gegenstand": "eigene Teilnahmen"}
        cli.order(c, "Veit", "16", objection(True), {**own, "widerspruch": True, "zählt": False, "fehlt": "der ganze Start", "endgültig": False}, touches="tournament.t2_rankings_objection")
        without = [e._replace(named=frozenset({SECOND})) for e in editions]
        got = ranked()
        c.eq("Rangliste ohne das Paar", (got["items"], got["explain"]), (ought.rankings(without)["items"], ought.rankings(without)["explain"]))
        chronicle = cli.call("Helga", "16", {"operation": "chronicle", "series_id": sid})
        c.eq("Chronik nennt das Paar nicht", [n for n in ALL_NAMES[:2] if n in chronicle.out], [])
        c.eq("dort stehen Startnummern", [x["winners"][0].get("label") for x in chronicle.result.get("chronicle", chronicle.result)["honor_roll"]], [x["winners"][0]["label"] for x in ought.honor_roll(without)])
        cli.never(c, "kein Vergleich mehr", "Helga", "16", {"operation": "head_to_head", "series_id": sid, "a": ref_of(editions[0], FIRST), "b": ref_of(editions[0], SECOND)}, "NOT_FOUND")
        evening = evenings[0]
        c.ok("im Turnier selbst steht das Paar weiter", FIRST in cli.call("Helga", "16", order("tournament")).out)
        c.eq("niemand erfährt, wer widersprochen hat", [w for w in ("widersproch", "objection", "Widerspruch") if w in cli.call("Hanna", "16", {"operation": "rankings", "scope": "series", "series_id": sid}).out], [])
        cli.order(c, "Veit", "16", objection(False), {**own, "widerspruch": False, "zählt": True}, touches="tournament.t2_rankings_objection")
        c.eq("wieder wie vorher", ranked()["items"], ought.rankings(editions)["items"])

    with run.step("Helga, Vera (spielt mit), Hanna", "SICHT-10", "verdeckte Ergebnisse: keine Ergebnisse, kein Verlauf, kein Ticker, keine Daumen; die Ausgabe zählt nirgends, bis alles freigegeben ist") as (c, out):
        evening = stage.Watten(sim, f"Winterpokal {THIS}", ought.berlin(THIS, 1, 17), hidden=True, order={"series_id": sid, "track_id": winter})
        evening.control("start", seed=15)
        game = evening.game(VERA)
        evening.beat(VERA, 6)
        ref = f"w-1-{game['table_no']}"
        for person in ("Helga", "Udo"):
            shown = match(ref, person)
            c.eq(f"{person}: Spiel ohne Ergebnis", {k: shown.get(k) for k in ("result", "course", "cheers", "head_to_head")}, {"result": None, "course": None, "cheers": None, "head_to_head": None})
            c.eq(f"{person}: Runde ohne Ergebnis", [(x["result"], x["live"]) for x in games(person)], [(None, None)])
            c.eq(f"{person}: Ticker leer", ticker(person), [])
        whole = cli.shows(c, "tournament", "Helga", "16", order("tournament"), cli.seen("Helga", evening.t), hidden=())
        c.eq("keine Tabelle, kein Podium", (whole["core"]["standings"], whole["core"]["podium"]), ([], []))
        cli.never(c, "Daumen drücken", "Helga", "16", cheer("home"), "CONFLICT")
        c.eq("die Leitung sieht das Ergebnis", cli.call("Hanna", "07", {"tournament_id": evening.t}).result["games"][0]["result"] is not None, True)
        cli.order(c, "Hanna", "05", order("finish", reveal_run=evening.now["reveal_run"]), {"ende": "abschließen", "freigabe": "wenn automatisch"})
        c.eq("beendet, aber noch nicht gezählt", (ranked()["items"], ranked()["explain"]), (ought.rankings(editions)["items"], ought.rankings(editions)["explain"]))
        chronicle = cli.call("Helga", "16", {"operation": "chronicle", "series_id": sid}).out
        c.eq("auch nicht in der Chronik", evening.t in chronicle, False)
        cli.do("Hanna", "05", order("reveal", reveal_run=evening.now["reveal_run"]))
        four = [*editions, evening.edition()]
        c.eq("nach der Freigabe zählt sie", (ranked()["items"], ranked()["explain"]), (ought.rankings(four)["items"], ought.rankings(four)["explain"]))

    with run.step("Helga (Mitglied), Udo, Hanna", "SICHT-11", "Jugend: Startnummern statt Namen in Spielen, Spiel, Ticker und Chronik; Namen freigeben und Live durch Spielende gehen nicht; die Leitung sieht die Namen") as (c, out):
        kids = ("Lisl Jungblut / Maxl Jungblut", "Nannerl Grünschnabel / Toni Grünschnabel")
        jid = stage.series(sim, "Lindenauer Jugendwatten")
        evening = stage.Watten(sim, "Jugendwatten", ought.berlin(2027, 4, 24, 14), pairs=kids, adults=False, order={"series_id": jid})
        evening.control("start", seed=16)
        ref = f"w-1-{evening.game(kids[0])['table_no']}"
        cli.never(c, "Namen öffentlich zeigen", "Hanna", "03", changes(public_names="names", names_informed=True), ("CONFLICT", "VALIDATION_FAILED"))
        cli.never(c, "Live-Stände durch Spielende", "Hanna", "03", changes(live_scores="reporters"), ("CONFLICT", "VALIDATION_FAILED"), "Erwachsene")
        c.eq("nur Nummern", [sorted((x["home"]["label"], x["away"]["label"])) for x in games()], [["Paar 1", "Paar 2"]])
        cli.order(c, "Helga", "16", order("cheer", ref=ref, side="home"), {"spiel": [f"Paar {x['start_no']}" for x in (cli.seen("Helga", evening.t, f"/matches/{ref}")[s] for s in ("home", "away"))],
                  "daumen": f"Paar {cli.seen('Helga', evening.t, f'/matches/{ref}')['home']['start_no']}", "bisher": None, "sieht": "nur Anzahl"}, touches=cheered)
        evening.beat(kids[0], 7)
        evening.finish()
        for person in ("Helga", "Udo", "Vera"):
            told = "".join(cli.call(person, "16", o).out for o in (order("tournament"), order("games", round=1), order("match", ref=ref), order("ticker", limit=100), {"operation": "chronicle", "series_id": jid},
                                                                  {"operation": "rankings", "scope": "series", "series_id": jid}, {"operation": "series", "series_id": jid}))
            c.eq(f"{person}: kein Name", [w for w in ("Jungblut", "Grünschnabel", "Lisl", "Nannerl") if w in told], [])
        c.eq("keine Sieger in der Chronik, keine Rangliste", (cli.ask("Helga", f"/v2/view/series/{jid}/chronicle", view=None)["honor_roll"][0]["winners"],
             cli.call("Helga", "16", {"operation": "rankings", "scope": "series", "series_id": jid}).result.get("rankings", {}).get("items")), ([], []))
        c.ok("die Leitung sieht die Namen", "Jungblut" in cli.call("Hanna", "07", {"tournament_id": evening.t}).out)

    with run.step("Hanna, Helga", "SICHT-12", "Tennis zählt je Wettbewerb: Rangliste und Chronik nach zwei Endspielen; ohne Wettbewerb eine Rückfrage") as (c, out):
        tid = stage.series(sim, "Lindenauer Tennispokal", "tennis")
        winners, finals = [], []
        for year in (THIS - 2, THIS - 1):
            evening = stage.Balls(sim, f"Tennispokal {year}", ought.berlin(year, 7, 5, 9), "tennis", ("Vera", "Wanda"), order={"series_id": tid})
            evening.control("start", seed=17)
            final = evening.open()[0]
            home = next(n for n, e in evening.entries.items() if e["id"] == final["home"]["entry_id"])
            cli.do("Hanna", "15", {"operation": "set", "match_id": final["id"], "type": "played", "sets": [{"home": 6, "away": 2}, {"home": 6, "away": 3}], "confirm": True})
            evening.finish()
            winners.append(home)
            finals.append(evening.t)
        got = cli.shows(c, "rankings Tennis", "Helga", "16", {"operation": "rankings", "scope": "series", "series_id": tid, "competition": "main"}, cli.ask("Helga", "/v2/view/rankings", view=None, scope="series", series_id=tid, competition="main"))
        c.eq("Titel und Siege je Person", {x["label"]: (x["titles"], x["wins"], x["starts"]) for x in got["items"]}, {PERSONS[p].name: (winners.count(PERSONS[p].name), winners.count(PERSONS[p].name), 2) for p in ("Vera", "Wanda")})
        cli.never(c, "ohne Wettbewerb", "Helga", "16", {"operation": "rankings", "scope": "series", "series_id": tid}, "VALIDATION_FAILED", "Wettbewerb")
        roll = cli.shows(c, "chronicle Tennis", "Helga", "16", {"operation": "chronicle", "series_id": tid, "competition": "main"}, cli.ask("Helga", f"/v2/view/series/{tid}/chronicle", view=None, competition="main"))["honor_roll"]
        c.eq("Ehrentafel", [(x["tournament_id"], [w["label"] for w in x["winners"]]) for x in roll], [(finals[1], [winners[1]]), (finals[0], [winners[0]])])
