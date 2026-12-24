"""RANG: rankings, chronicle and comparison over the editions of a series, recalculated from a book of our own; who does not
count, who objects, and an edition whose results are still hidden."""
from __future__ import annotations

import ought
import stage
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


def annals(sim) -> None:
    run, cli = sim.run, sim.cli
    evening = None
    order = lambda operation, **more: {"operation": operation, "tournament_id": evening.t, **more}  # noqa: E731
    games = lambda person="Helga", number=1: cli.shows(c, f"games als {person}", person, "16", order("games", round=number), cli.sees(person, evening.t, "/games", round=number)).get("items", [])  # noqa: E731
    match = lambda ref, person="Helga": cli.shows(c, f"match als {person}", person, "16", order("match", ref=ref), cli.sees(person, evening.t, f"/matches/{ref}"))  # noqa: E731
    ticker = lambda person="Helga", **more: cli.shows(c, f"ticker {more or ''}", person, "16", order("ticker", **more), cli.sees(person, evening.t, "/ticker", **{**more, **({"kinds": ",".join(more["kinds"])} if "kinds" in more else {})})).get("items", [])  # noqa: E731

    editions = pokal(sim)
    sid, winter, summer, evenings = sim.pokal
    ranked = lambda person="Helga", **more: cli.shows(c, f"rankings {more}", person, "16", {"operation": "rankings", "scope": "series", "series_id": sid, **more}, cli.ask(person, "/v2/view/rankings", view=None, scope=more.get("scope", "series"), series_id=sid, **{k: v for k, v in more.items() if k != "scope"}))  # noqa: E731
    with run.step("Helga (Mitglied), Vera, Udo (anderer Verein)", "RANG-1", "16 rankings über drei Ausgaben: nach Titeln, Siegen und Punkten, je Linie, eigene Zeile; Paare ohne Konto zählen nicht") as (c, out):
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
        cli.never(c, "Udo ist mit einem anderen Verein verbunden", "Udo", "16", {"operation": "rankings", "scope": "series", "series_id": sid}, "NOT_FOUND", "den du im verbundenen Verein sehen darfst")
        done = cli.shows(c, "club_tournaments", "Helga", "16", {"operation": "club_tournaments", "status": "finished", "limit": 100}, cli.ask("Helga", f"/v2/view/clubs/{HOST.id}/tournaments", view=None, status="finished", limit=100))["items"]
        c.eq("beendete Turniere des Vereins, neueste zuerst", [x["title"] for x in done if x["series_id"] == sid], [e.title for e in reversed(editions)])

    with run.step("Helga (Mitglied)", "RANG-2", "16 chronicle: Ehrentafel, ewige Tabelle, größtes Feld, wiederholter Titel; ein Nachtrag steht dort nie") as (c, out):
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
    with run.step("Helga (Mitglied)", "RANG-3", "16 head_to_head: alle Spiele zweier Paare; mit sich selbst oder mit einem Paar ohne Konto nicht") as (c, out):
        a, b = ref_of(editions[0], FIRST), ref_of(editions[2], SECOND)
        got = cli.shows(c, "head_to_head", "Helga", "16", {"operation": "head_to_head", "series_id": sid, "a": a, "b": b}, cli.ask("Helga", f"/v2/view/series/{sid}/head-to-head", view=None, a=a, b=b))
        c.eq("eigene Rechnung", {k: v for k, v in got.items() if k not in ("a", "b")}, ought.versus(editions, FIRST, SECOND))
        for what, x, y in (("mit sich selbst", a, ref_of(editions[2], FIRST)), ("mit einem Paar, das nicht zählt", a, ref_of(editions[1], TYPED[0]))):
            cli.never(c, what, "Helga", "16", {"operation": "head_to_head", "series_id": sid, "a": x, "b": y}, "NOT_FOUND", "nicht vergleichen")

    objection = lambda on: {"operation": "rankings_objection", "object": on}  # noqa: E731
    with run.step("Veit (spielte mit Vera), Helga", "RANG-4", "16 rankings_objection: der ganze Start fehlt in Rangliste, Chronik und Vergleich; im Turnier steht er weiter; zurücknehmen stellt es wieder her") as (c, out):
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

    with run.step("Helga, Vera (spielt mit), Hanna", "RANG-5", "verdeckte Ergebnisse: keine Ergebnisse, kein Verlauf, kein Ticker, keine Daumen; die Ausgabe zählt nirgends, bis alles freigegeben ist") as (c, out):
        evening = stage.Watten(sim, f"Winterpokal {THIS}", ought.berlin(THIS, 1, 17), hidden=True, order={"series_id": sid, "track_id": winter})
        evening.control("start", seed=15)
        game = evening.game(VERA)
        evening.beat(VERA, 6)
        ref = f"w-1-{game['table_no']}"
        for person in ("Helga", "Olaf"):
            shown = match(ref, person)
            c.eq(f"{person}: Spiel ohne Ergebnis", {k: shown.get(k) for k in ("result", "course", "cheers", "head_to_head")}, {"result": None, "course": None, "cheers": None, "head_to_head": None})
            c.eq(f"{person}: Runde ohne Ergebnis", [(x["result"], x["live"]) for x in games(person)], [(None, None)])
            c.eq(f"{person}: Ticker leer", ticker(person), [])
        whole = cli.shows(c, "tournament", "Helga", "16", order("tournament"), cli.sees("Helga", evening.t), hidden=())
        c.eq("keine Tabelle, kein Podium", (whole["core"]["standings"], whole["core"]["podium"]), ([], []))
        cli.never(c, "Daumen drücken", "Helga", "16", order("cheer", ref=ref, side="home"), "CONFLICT")
        c.eq("die Leitung sieht das Ergebnis", cli.call("Hanna", "07", {"tournament_id": evening.t}).result["games"][0]["result"] is not None, True)
        cli.order(c, "Hanna", "05", order("finish", reveal_run=evening.now["reveal_run"]), {"ende": "abschließen", "freigabe": "wenn automatisch"})
        c.eq("beendet, aber noch nicht gezählt", (ranked()["items"], ranked()["explain"]), (ought.rankings(editions)["items"], ought.rankings(editions)["explain"]))
        chronicle = cli.call("Helga", "16", {"operation": "chronicle", "series_id": sid}).out
        c.eq("auch nicht in der Chronik", evening.t in chronicle, False)
        cli.do("Hanna", "05", order("reveal", reveal_run=evening.now["reveal_run"]))
        four = [*editions, evening.edition()]
        c.eq("nach der Freigabe zählt sie", (ranked()["items"], ranked()["explain"]), (ought.rankings(four)["items"], ought.rankings(four)["explain"]))

    with run.step("Hanna, Helga", "RANG-6", "Tennis zählt je Wettbewerb: Rangliste und Chronik nach zwei Endspielen; ohne Wettbewerb eine Rückfrage") as (c, out):
        tid = stage.series(sim, "Lindenauer Tennispokal", "tennis")
        winners, finals = [], []
        for year in (THIS - 2, THIS - 1):
            evening = stage.Balls(sim, f"Tennispokal {year}", ought.berlin(year, 7, 5, 9), "tennis", ("Vera", "Wanda"), order={"series_id": tid})
            evening.control("start", seed=17)
            final = evening.open()[0]
            home = next(n for n, e in evening.entries.items() if e["id"] == final["home"]["entry_id"])
            cli.do("Hanna", "15", {"operation": "set", "match_id": final["id"], "type": "played", "winner": "home", "sets": [{"home": 6, "away": 2}, {"home": 6, "away": 3}], "confirm": True})
            evening.finish()
            winners.append(home)
            finals.append(evening.t)
        got = cli.shows(c, "rankings Tennis", "Helga", "16", {"operation": "rankings", "scope": "series", "series_id": tid, "competition": "main"}, cli.ask("Helga", "/v2/view/rankings", view=None, scope="series", series_id=tid, competition="main"))
        c.eq("Titel und Siege je Person", {x["label"]: (x["titles"], x["wins"], x["starts"]) for x in got["items"]}, {PERSONS[p].name: (winners.count(PERSONS[p].name), winners.count(PERSONS[p].name), 2) for p in ("Vera", "Wanda")})
        cli.never(c, "ohne Wettbewerb", "Helga", "16", {"operation": "rankings", "scope": "series", "series_id": tid}, "VALIDATION_FAILED", "Wettbewerb")
        roll = cli.shows(c, "chronicle Tennis", "Helga", "16", {"operation": "chronicle", "series_id": tid, "competition": "main"}, cli.ask("Helga", f"/v2/view/series/{tid}/chronicle", view=None, competition="main"))["honor_roll"]
        c.eq("Ehrentafel", [(x["tournament_id"], [w["label"] for w in x["winners"]]) for x in roll], [(finals[1], [winners[1]]), (finals[0], [winners[0]])])
