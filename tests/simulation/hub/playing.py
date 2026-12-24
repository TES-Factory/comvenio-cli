"""SPIEL: results of the management, of helpers and of the players themselves, a dispute at the table, moves, scoresheets and
live scores, and every order twice or too late: it must count exactly once."""
from __future__ import annotations

import ought
import stage
from cli import rid
from stage import LOST, VERA, WANDA, WON, pair

DUEL, MOVES = "Wattenduell", "Umzugswatten"
TYPED = ("Sepp Umzug / Traudl Umzug", "Hias Kegel / Resi Kegel")
PLAYED = "tournament.t2_game tournament.t2_ticker tournament.t2_ticker_counter"  # a confirmed game is news
CLOSED = f"tournament.t2_cheer_window {PLAYED}"
STATE = "CONFLICT"
# turnier-ansicht v2 §4.1 and §4.2: which reason belongs to which live score; the words are what its sentence has to say
SETS, STEP, MINUTE, PERIOD = "nicht mehr, als dieses Turnier spielt", "um höchstens ein Tor", "steht nur bei einem neuen Tor", "passen nicht zusammen"


def wrong_sets() -> tuple:
    """Sets the contract refuses in a match for two sets with a match tiebreak instead of the third, and the reason of each."""
    one = lambda home, away, tiebreak=None, last=False: {"home": home, "away": away, "tiebreak": tiebreak, "match_tiebreak": last}  # noqa: E731
    won, lost = one(6, 3), one(3, 6)
    return (("9:1 gibt es nicht", [one(9, 1)], "Satz 1 passt nicht"), ("7:3 gibt es nicht", [won, one(7, 3)], "Satz 2 passt nicht"),
            ("erster Satz offen, zweiter begonnen", [one(3, 2), one(1, 0)], "Satz 1 passt nicht"), ("Tiebreak bei 5:4", [one(5, 4, [3, 2])], "Satz 1 passt nicht"),
            ("ein gewöhnlicher dritter Satz", [won, lost, one(1, 0)], "gehört match_tiebreak: true dazu"), ("Match-Tiebreak im ersten Satz", [one(5, 3, None, True)], "Satz 1 passt nicht"),
            ("ein Satz nach der Entscheidung", [won, won, one(1, 0)], "Satz 3 passt nicht"), ("ein Satz zu viel", [won, lost, won, one(1, 0)], SETS))


def playing(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    evening = None
    game: dict = {}
    order = lambda operation, **more: {"operation": operation, "tournament_id": evening.t, **more}  # noqa: E731
    state = lambda: rows(f"select status, result, reported_side, version, writer_gen, dispute from t2_game where id = '{game['id']}'")[0]  # noqa: E731
    mine = lambda operation, **more: {"operation": operation, "game_id": game["id"], **more}  # noqa: E731
    number = lambda who: evening.entries[pair(who)]["start_no"]  # noqa: E731
    names = lambda g: [f"Start {g[s]['start_no']}" for s in ("home", "away")]  # noqa: E731

    with run.step("Hanna (Turnierleitung), Vera, Helga (Mitglied)", "SPIEL-1", "Watten mit zwei Paaren, vier Runden: 07 list, 12.play games, 08 set durch die Leitung, 09 standings; Ergebnis, das die Regeln nicht zulassen") as (c, out):
        evening = stage.Watten(sim, DUEL, ought.berlin(2027, 3, 6), tables=("Tisch 1", "Tisch 2"), settings={"round_count": 4, "games_per_match": 3})
        evening.control("start", seed=1)
        game, result = evening.score(VERA, 2, 2 * WON + 9, 1, WON + 2 * 7)
        cli.shows(c, "07 list", "Hanna", "07", {"tournament_id": evening.t}, cli.ask("Hanna", f"/v2/tournaments/{evening.t}/games"))
        for person in ("Vera", "Helga"):
            cli.shows(c, f"12 games als {person}", person, "play", order("games"), cli.ask(person, f"/v2/tournaments/{evening.t}/games", view="player"))
        cli.never(c, "zu wenig Punkte für zwei gewonnene Partien", "Hanna", "08", mine("set", **{**result, "home": {"wins": 2, "points": 20}, "away": {"wins": 1, "points": 29}}, confirm=True), "VALIDATION_FAILED")
        cli.never(c, "vier Partien statt drei", "Hanna", "08", mine("set", home={"wins": 3, "points": 45}, away={"wins": 1, "points": 15}, confirm=True), "VALIDATION_FAILED")
        cli.now(c, "Hanna", "08", mine("set", **result, confirm=True), touches=CLOSED)
        evening.write(game, result)
        c.eq("gespeichert und bestätigt", {k: state()[k] for k in ("status", "result")}, {"status": "confirmed", "result": result})
        cli.shows(c, "09 standings", "Hanna", "09", order("standings"), cli.ask("Hanna", f"/v2/tournaments/{evening.t}/standings"))
        table = [{"side": r["name"], "rank": r["rank"], "wins": r["wins"], "points": r["points"], "against": r["points_against"]} for r in cli.call("Hanna", "09", order("standings")).result["rows"]]
        c.eq("Tabelle nach eigener Rechnung", table, [{k: r[k] for k in ("side", "rank", "wins", "points", "against")} for r in ought.standings([pair(VERA), pair(WANDA)], evening.games)])

    with run.step("Vera, Veit (dieselbe Seite), Wanda (Gegenseite)", "SPIEL-2", "12.play set und confirm: eine Seite meldet, die eigene Seite kann nicht bestätigen, die andere bestätigt") as (c, out):
        evening.control("next_round", seed=2)
        game, result = evening.score(VERA, 1, WON + 2 * 10, 2, 2 * WON + 4)
        side = "home" if game["home"]["start_no"] == number(VERA) else "away"
        cli.now(c, "Vera", "play", mine("set", **result))
        c.eq("gemeldet, noch nicht bestätigt", {k: state()[k] for k in ("status", "reported_side", "result")}, {"status": "entered", "reported_side": side, "result": result})
        for person in ("Vera", "Veit"):
            cli.never(c, f"{person} bestätigt die eigene Meldung", person, "play", mine("confirm"), ("PERMISSION_DENIED", "CONFLICT"))
        cli.never(c, "Helga spielt nicht mit", "Helga", "play", mine("set", **result), ("PERMISSION_DENIED", "NOT_FOUND"))
        cli.never(c, "nächste Runde vor dem letzten Ergebnis", "Hanna", "05", order("next_round"), "CONFLICT")
        cli.now(c, "Wanda", "play", mine("confirm"), touches=CLOSED)
        evening.write(game, result)
        c.eq("bestätigt", (state()["status"], state()["result"]), ("confirmed", result))
        cli.never(c, "nach der Bestätigung meldet keine Seite mehr", "Vera", "play", mine("set", **result), ("CONFLICT", "PERMISSION_DENIED"))

    with run.step("Vera, Wanda, Hanna", "SPIEL-3", "12.play table_dispute: Gegenergebnis am Tisch, gesperrt bis die Leitung entscheidet; nur die andere Seite kann bestreiten") as (c, out):
        evening.control("next_round", seed=3)
        game, claimed = evening.score(VERA, 3, 3 * WON, 0, 3 * 5)
        counter = {s: evening.score(VERA, 2, 2 * WON + 8, 1, WON + 2 * 6)[1][s] for s in ("home", "away")}
        cli.never(c, "bestreiten, bevor etwas gemeldet ist", "Wanda", "play", order("table_dispute", table_no=game["table_no"]), "CONFLICT")
        cli.do("Vera", "play", mine("set", **claimed))
        score = lambda x: [x["home"]["wins"], x["away"]["wins"], x["home"]["points"], x["away"]["points"]]  # noqa: E731
        shown = [pair(VERA), pair(WANDA)] if game["home"]["start_no"] == number(VERA) else [pair(WANDA), pair(VERA)]
        says = {"runde": 3, "tisch": game["table_no"], "spiel": shown, "gemeldet": score(claimed), "dagegen": score(counter), "entscheidet": "Leitung"}
        cli.never(c, "die eigene Meldung bestreiten", "Veit", "play", order("table_dispute", table_no=game["table_no"]), ("CONFLICT", "PERMISSION_DENIED"))
        cli.order(c, "Wanda", "play", order("table_dispute", table_no=game["table_no"], **counter), says, touches="tournament.t2_game")
        now = state()
        c.eq("strittig, mit beiden Ergebnissen", (now["status"], now["result"], now["dispute"]["result"], now["dispute"]["by_side"]), ("disputed", claimed, counter, "home" if game["home"]["start_no"] == number(WANDA) else "away"))
        cli.never(c, "nächste Runde trotz Streit", "Hanna", "05", order("next_round"), "CONFLICT")
        cli.never(c, "eine Seite entscheidet selbst", "Vera", "play", mine("confirm"), ("CONFLICT", "PERMISSION_DENIED"))
        cli.now(c, "Hanna", "08", mine("set", **counter, confirm=True), touches=CLOSED)
        evening.write(game, counter)
        c.eq("die Leitung entscheidet", {k: state()[k] for k in ("status", "result", "dispute", "reported_side")}, {"status": "confirmed", "result": counter, "dispute": None, "reported_side": None})

    with run.step("Hanna, Vera, Wanda, Rosa (Ergebnishelfer)", "SPIEL-4", "08 und 12.play claim und release: ein Schreiber je Tisch, Übernahme, ein überholtes Gerät kommt nicht mehr durch (writer_gen)") as (c, out):
        evening.control("next_round", seed=4)
        game, result = evening.score(VERA, 2, 2 * WON + 3, 1, WON + 2 * 9)
        c.eq("frei", state()["writer_gen"], 0)
        cli.now(c, "Vera", "play", mine("claim", name="Handy von Vera"), touches="tournament.t2_game")
        cli.never(c, "Rosa schreibt am Tisch einer anderen", "Rosa", "08", mine("set", **result), "CONFLICT", "Tisch")
        cli.now(c, "Hanna", "08", mine("claim", name="Leitung", takeover=True), touches="tournament.t2_game")
        c.eq("zweimal gewechselt", state()["writer_gen"], 2)
        cli.never(c, "das alte Gerät", "Vera", "play", mine("set", **result, writer_gen=1), "CONFLICT", "anderes Gerät")
        cli.now(c, "Hanna", "08", mine("release"), touches="tournament.t2_game")
        cli.now(c, "Vera", "play", mine("claim", writer_gen=3), touches="tournament.t2_game")
        c.eq("wieder Vera", state()["writer_gen"], 4)
        cli.never(c, "alte Fassung des Spiels", "Vera", "play", mine("set", **result, expect_version=state()["version"] - 1 or 99), "CONFLICT", "geändert")
        c.eq("noch kein Ergebnis", state()["result"], None)

    sheet: dict = {}
    entry = lambda person="Vera", **more: (person, "play" if person == "Vera" else "10", {"operation": "sheet_entry" if person == "Vera" else "entry", "scoresheet_id": sheet["id"], **more})  # noqa: E731
    book = lambda: rows(f"select seq, side, points, kind, undoes_seq from t2_score_entry where scoresheet_id = '{sheet['id']}' order by seq")  # noqa: E731
    line = lambda seq, side, points, kind="game", undoes=None: {"seq": seq, "side": side, "points": points, "kind": kind, "undoes_seq": undoes}  # noqa: E731
    with run.step("Vera, Hanna (Turnierleitung)", "SPIEL-5", "10 und 12.play Punktezettel: doppelt gesendet zählt einmal (client_entry_id), überholt gar nicht (after_seq), Rücknahme nur des letzten Eintrags (undoes_seq)") as (c, out):
        sheet = cli.now(c, "Vera", "play", mine("sheet_create", partie_no=1), touches="tournament.t2_scoresheet").result
        gen, first = state()["writer_gen"], rid()
        booked = "tournament.t2_score_entry tournament.t2_ticker tournament.t2_ticker_counter"
        cli.now(c, *entry(side="home", points=3, kind="game", client_entry_id=first, after_seq=0, writer_gen=gen), touches=booked)
        again = cli.now(c, *entry(side="home", points=3, kind="game", client_entry_id=first, after_seq=0, writer_gen=gen), touches="")
        c.eq("als schon gebucht gemeldet", again.result.get("replayed"), True)
        cli.never(c, "dieselbe Kennung, andere Punkte", *entry(side="home", points=2, kind="game", client_entry_id=first, after_seq=0, writer_gen=gen), "CONFLICT", "client_entry_id")
        cli.never(c, "überholter Stand des Zettels", *entry(side="away", points=2, kind="game", client_entry_id=rid(), after_seq=0, writer_gen=gen), "CONFLICT", "inzwischen mehr oder weniger als erwartet", "Nummer 1", "Lies ihn neu")
        cli.never(c, "überholter Stand des Zettels, Leitung", *entry("Hanna", side="away", points=2, kind="game", client_entry_id=rid(), after_seq=0), "CONFLICT", "Nummer 1")
        cli.never(c, "überholtes Gerät", *entry(side="away", points=2, kind="game", client_entry_id=rid(), after_seq=1, writer_gen=gen - 1), "CONFLICT", "anderes Gerät")
        cli.now(c, *entry(side="away", points=2, kind="game", client_entry_id=rid(), after_seq=1, writer_gen=gen), touches=booked)
        c.eq("zwei Einträge", book(), [line(1, "home", 3), line(2, "away", 2)])
        cli.never(c, "zurücknehmen, was nicht zuletzt kam", *entry(side="home", kind="correction", undoes_seq=1, client_entry_id=rid(), after_seq=2), "CONFLICT", "nur der letzte gültige Eintrag", "Nummer 2")
        cli.never(c, "zurücknehmen, was nicht zuletzt kam, Leitung", *entry("Hanna", side="home", kind="correction", undoes_seq=1, client_entry_id=rid(), after_seq=2), "CONFLICT", "Nummer 2")
        before = state()["version"]
        cli.now(c, *entry(side="away", kind="correction", undoes_seq=2, client_entry_id=rid(), after_seq=2), touches=f"{booked} tournament.t2_game")
        c.eq("eine Rücknahme ist eine neue Fassung des Spiels", state()["version"], before + 1)
        c.eq("zurückgenommen, nicht gelöscht", book(), [line(1, "home", 3), line(2, "away", 2), line(3, "away", -2, "correction", 2)])
        shown = cli.shows(c, "10 show", "Hanna", "10", {"operation": "show", "scoresheet_id": sheet["id"]}, cli.ask("Hanna", f"/v2/scoresheets/{sheet['id']}"))
        c.eq("Stand des Zettels", shown["state"]["score"] if "state" in shown else shown.get("score"), {"home": 3, "away": 0})

    with run.step("Vera, Wanda, Hanna", "SPIEL-6", "Punktezettel bis zum Ergebnis: drei Partien, das Ergebnis entsteht daraus und wird bestätigt; danach stehen genau diese Punkte in der Tabelle") as (c, out):
        gen, parts = state()["writer_gen"], [("home", [3, 3, 4, 5], 2), ("home", [5, 5, 5], 0), ("away", [5, 5, 5], 3)]  # winner, hands, points of the other side
        totals = {"home": {"wins": 0, "points": 0}, "away": {"wins": 0, "points": 0}}
        for n, (winner, hands, loser) in enumerate(parts, 1):
            if n > 1:
                sheet = cli.do("Vera", "play", mine("sheet_create", partie_no=n))
            other = "away" if winner == "home" else "home"
            seq = len(book())
            if loser:
                cli.do(*entry(side=other, points=loser, kind="game", client_entry_id=rid(), after_seq=seq, writer_gen=gen))
                seq += 1
            for at, points in enumerate(hands[1:] if n == 1 else hands, seq):  # the first hand of the first partie is booked already
                cli.do(*entry(side=winner, points=points, kind="game", client_entry_id=rid(), after_seq=at, writer_gen=gen))
            totals[winner]["wins"] += 1
            totals[winner]["points"] += WON
            totals[other]["points"] += loser
        now = state()
        side = "home" if game["home"]["start_no"] == number(VERA) else "away"
        c.eq("Ergebnis aus den Zetteln, gemeldet von der Seite, die schrieb", (now["status"], now["result"], now["reported_side"]), ("entered", totals, side))
        c.eq("keine Punkte über dem Ziel", [r for r in rows(f"select sum(points) as n from t2_score_entry e join t2_scoresheet s on s.id = e.scoresheet_id where s.game_id = '{game['id']}' group by s.id, e.side") if r["n"] > WON], [])
        cli.do("Wanda", "play", mine("confirm"))
        evening.write(game, totals)
        table = [{"side": r["name"], "wins": r["wins"], "points": r["points"], "against": r["points_against"]} for r in cli.call("Hanna", "09", order("standings")).result["rows"]]
        c.eq("Tabelle nach vier Runden", table, [{k: r[k] for k in ("side", "wins", "points", "against")} for r in ought.standings([pair(VERA), pair(WANDA)], evening.games)])
        evening.finish()
        sim.duel = evening

    receipts = lambda: rows(f"select count(*) as n from t2_result_op where target_id = '{game['id']}'")[0]["n"]  # noqa: E731
    with run.step("Rosa (Ergebnishelfer), Hanna", "SPIEL-7", "08 table_set, set und confirm doppelt gesendet: client_op_id zählt einmal, expect_version hält überholte Eingaben ab, game_id schützt vor der nächsten Runde") as (c, out):
        evening = stage.Watten(sim, MOVES, ought.berlin(2027, 3, 13), pairs=(VERA, WANDA, *TYPED), tables=("Tisch 1", "Tisch 2", "Tisch 3", "Tisch 4"), settings={"round_count": 2, "games_per_match": 1})
        evening.control("start", seed=8)
        old, first = evening.score(VERA, 1, WON, 0, 4)
        game = old
        op, version = rid(), state()["version"]
        send = {**order("table_set", table_no=game["table_no"], round=1), "game_id": game["id"], **first, "confirm": True, "client_op_id": op, "expect_version": version}
        cli.now(c, "Rosa", "08", send, touches=f"{CLOSED} tournament.t2_result_op")
        again = cli.now(c, "Rosa", "08", send, touches="")
        c.eq("zweimal gesendet, einmal gezählt", (again.result.get("replayed"), again.result.get("changed"), state()["version"], receipts()), (True, False, version + 1, 1))
        other = {**first, "away": {**first["away"], "points": LOST - 2} if first["away"]["wins"] == 0 else first["away"], "home": {**first["home"], "points": LOST - 2} if first["home"]["wins"] == 0 else first["home"]}
        cli.never(c, "dieselbe Kennung, anderes Ergebnis", "Rosa", "08", {**send, **other}, "CONFLICT", "client_op_id")
        cli.never(c, "überholte Fassung", "Hanna", "08", mine("set", **other, confirm=True, expect_version=version), "CONFLICT", f"Fassung {version + 1}")
        cli.never(c, "Schutz ohne Spiel", "Rosa", "08", {k: v for k, v in send.items() if k != "game_id"}, ("INVALID_INPUT", "VALIDATION_FAILED"), "game_id")
        evening.write(old, first)
        c.eq("ein Ergebnis", (state()["result"], state()["status"]), (first, "confirmed"))

    where = lambda: {r["id"]: r["name"] for r in rows(f"select g.id, p.name from t2_game g left join t2_place p on p.id = g.place_id where g.tournament_id = '{evening.t}' and g.deleted_at is null")}  # noqa: E731
    area = lambda name: next(p["id"] for p in evening.now["places"] if p["name"] == name)  # noqa: E731
    own = {"gegenstand": MOVES}
    with run.step("Rosa (Ergebnishelfer), Hanna", "SPIEL-8", "12.places move: ein Spiel, ein ganzer Tisch; belegt, gesperrt, bestätigt; löschen und ordnen, während gespielt wird; liegt nach der Vorschau ein anderes Spiel dort, gilt sie nicht mehr") as (c, out):
        busy = next(g for g in evening.round() if g["id"] != old["id"])  # the draw may put the first pair against any other
        start, target = where()[busy["id"]], "Tisch 4"
        cli.order(c, "Rosa", "areas", order("move", game_id=busy["id"], to_place_id=area(target)), {**own, "spiel": names(busy), "von": start, "nach": target}, touches="tournament.t2_game")
        c.eq("liegt dort", where()[busy["id"]], target)
        cli.never(c, "bestätigtes Spiel verlegen", "Rosa", "areas", order("move", game_id=old["id"], to_place_id=area("Tisch 3")), STATE, "bestätigt")
        cli.order(c, "Rosa", "areas", order("move", from_place_id=area(target), to_place_id=area("Tisch 3")), {**own, "spiele": 1, "von": target, "nach": "Tisch 3"}, touches="tournament.t2_game")
        cli.order(c, "Rosa", "areas", order("move", from_place_id=area(target), to_place_id=area("Tisch 3")), {**own, "spiele": 0, "von": target, "nichts": True})
        cli.do("Hanna", "areas", order("block", place_id=area(target), reason="Fass läuft aus"))
        cli.never(c, "auf einen gesperrten Tisch", "Rosa", "areas", order("move", game_id=busy["id"], to_place_id=area(target)), "CONFLICT", "gesperrt")
        cli.never(c, "Tisch mit Spiel löschen", "Hanna", "areas", order("delete", place_id=area("Tisch 3")), "CONFLICT", "1 Spiel")
        cli.never(c, "ordnen, während gespielt wird", "Hanna", "areas", order("reorder", place_ids=[p["id"] for p in reversed(evening.now["places"])]), STATE, "läuft")
        evening.beat(next(name for name, e in evening.entries.items() if e["id"] == busy["home"]["entry_id"]), 6)
        evening.control("next_round", seed=9)
        both = evening.round()
        c.ok("die gesperrte Fläche bekommt kein Spiel", target not in [where()[g["id"]] for g in both], where())
        cli.never(c, "auf einen Tisch, an dem in dieser Runde gespielt wird", "Rosa", "areas", order("move", game_id=both[0]["id"], to_place_id=both[1]["place_id"]), "CONFLICT", "Durchgang")
        cli.never(c, "Ergebnis für die vergangene Runde am selben Tisch", "Rosa", "08", {**order("table_set", table_no=game["table_no"]), "game_id": old["id"], **first, "client_op_id": rid()}, "CONFLICT", "anderes Spiel")
        cli.do("Hanna", "areas", order("unblock", place_id=area(target)))
        here = where()[both[0]["id"]]
        free = [name for name in ("Tisch 1", "Tisch 2", "Tisch 3", "Tisch 4") if name not in [where()[g["id"]] for g in both]]
        put = lambda moved, to: cli.do("Hanna", "areas", order("move", game_id=moved["id"], to_place_id=area(to)))  # noqa: E731
        cli.never(c, "dazwischen liegt ein anderes Spiel am Tisch, gleich viele wie vorher", "Rosa", "areas", order("move", from_place_id=area(here), to_place_id=area(free[0])), "CONFIRMATION_MISMATCH",
                  between=lambda: (put(both[0], free[1]), put(both[1], here)))
        c.eq("beide liegen, wo Hanna sie hinlegte", [where()[g["id"]] for g in both], [free[1], here])

    live = lambda match, person="Hanna", **more: (person, "15", {"operation": "live", "match_id": match["id"], **more})  # noqa: E731
    read = lambda match: cli.shows(c, "live_read", "Hanna", "15", {"operation": "live_read", "match_id": match["id"]}, cli.ask("Hanna", f"/v2/matches/{match['id']}/live"))  # noqa: E731
    one = {"home": 1, "away": 0, "tiebreak": None, "match_tiebreak": False}
    match: dict = {}
    counted = "tournament.t2_live_step tournament.t2_ticker tournament.t2_ticker_counter"
    with run.step("Hanna (Turnierleitung), Vera", "SPIEL-9", "Tennis, 15 live und live_read: Stand mit Fassung, überholter Stand, zurücksetzen beginnt neu; ausgeschaltet geht nichts") as (c, out):
        evening = stage.Balls(sim, "Tennisabend", ought.berlin(2027, 7, 17, 15), "tennis", (*VERA, *WANDA), tables=("Platz 1", "Platz 2", "Platz 3"))
        evening.control("start", seed=4)
        match = evening.open()[0]
        now = read(match)
        c.eq("noch kein Stand", (now["run"], now["version"]), (1, 0))
        cli.now(c, *live(match, run=1, version=0, sets=[one]), touches=counted)
        sets = [{**one, "home": 6, "away": 3}, {**one, "home": 2, "away": 2}]
        cli.now(c, *live(match, run=1, version=1, sets=sets), touches=counted)
        now = read(match)
        c.eq("Stand und Fassung", (now["version"], [(s["home"], s["away"]) for s in now["sets"]]), (2, [(6, 3), (2, 2)]))
        cli.never(c, "überholter Stand", *live(match, run=1, version=1, sets=[one]), "CONFLICT", "hat sich geändert")
        for what, wrong, reason in wrong_sets():
            cli.never(c, what, *live(match, run=1, version=2, sets=wrong), "VALIDATION_FAILED", reason)
        cli.never(c, "Tore statt Sätzen", *live(match, run=1, version=2, regular={"home": 1, "away": 0}, period="first_half"), "VALIDATION_FAILED", SETS)
        c.eq("nach allen Ablehnungen steht der Stand wie vorher", read(match)["version"], 2)
        cli.never(c, "Vera ist nicht die Leitung", *live(match, "Vera", run=1, version=2, sets=[one]), ("PERMISSION_DENIED", "ACTION_NOT_LISTED"))
        cli.now(c, *live(match, run=1, version=2, confirm=True))
        now = read(match)
        c.eq("neu begonnen", (now["run"], now["version"], now.get("sets")), (2, 0, None))
        cli.do(*live(match, run=2, version=0, sets=[one]))
        cli.do("Hanna", "03", order("update", changes={"live_scores": "off"}))
        cli.never(c, "ausgeschaltet", *live(match, run=2, version=1, sets=sets), "CONFLICT", "ausgeschaltet")
        cli.do("Hanna", "03", order("update", changes={"live_scores": "management"}))

    with run.step("Hanna (Turnierleitung), Rosa", "SPIEL-10", "Tennis, 15 set und confirm, 12.places move: belegt, gesperrt, Ergebnis nach Sätzen, doppelt gesendet; Sieger im Finale") as (c, out):
        second = evening.open()[1]
        cli.never(c, "auf den Platz, auf dem gespielt wird", "Hanna", "areas", order("move", match_id=second["id"], to_place_id=match["place_id"]), "CONFLICT", "läuft schon ein Spiel")
        cli.order(c, "Rosa", "areas", order("move", match_id=second["id"], to_place_id=area("Platz 3")),
                  {"gegenstand": "Tennisabend", "spiel": [f"Start {evening.start_no(second[s])}" for s in ("home", "away")], "von": second["place_name"] if "place_name" in second else second["court"], "nach": "Platz 3", "verteilt": True}, touches="tournament.tn_match")
        won = {"type": "played", "winner": "home", "sets": [{"home": 6, "away": 3}, {"home": 6, "away": 4}]}
        cli.never(c, "ohne Sieger", "Hanna", "15", {"operation": "set", "match_id": match["id"], "type": "played", "sets": won["sets"], "confirm": True}, "VALIDATION_FAILED", "fehlt der Sieger")
        cli.never(c, "ein Satz fehlt", "Hanna", "15", {"operation": "set", "match_id": match["id"], **won, "sets": won["sets"][:1], "confirm": True}, "VALIDATION_FAILED")
        send = {"operation": "set", "match_id": match["id"], **won, "confirm": True, "client_op_id": rid()}
        cli.now(c, "Hanna", "15", send)
        again = cli.now(c, "Hanna", "15", send, touches="")
        c.eq("doppelt gesendet zählt einmal", again.result.get("replayed"), True)
        cli.do("Hanna", "15", {"operation": "set", "match_id": second["id"], "type": "played", "winner": "away", "sets": [{"home": 4, "away": 6}, {"home": 7, "away": 5}, {"home": 7, "away": 10, "match_tiebreak": True}], "confirm": True})
        no = lambda *sides: sorted(evening.start_no(s) for s in sides)  # noqa: E731
        c.eq("Finale: Heimsieger gegen Gastsieger, die Verlierer um Platz 3", {m["bracket"]: no(m["home"], m["away"]) for m in evening.open()},
             {"main": no(match["home"], second["away"]), "third_place": no(match["away"], second["home"])})
        sim.court = evening

    goals = lambda home, away, period, **more: {"regular": {"home": home, "away": away}, "period": period, **more}  # noqa: E731
    with run.step("Hanna (Turnierleitung)", "SPIEL-11", "Fußball, 15 live und set: Tor für Tor, höchstens eines je Meldung, Verlängerung und Elfmeterschießen im Ergebnis; erstes Spiel auf einem belegten Feld") as (c, out):
        evening = stage.Balls(sim, "Hallencup", ought.berlin(2027, 1, 30, 10), "football", ("Rot", "Blau", "Grün", "Gelb"), tables=("Halle",))
        evening.control("start", seed=6)
        match, waiting = evening.open()[:2]
        cli.now(c, *live(match, run=1, version=0, **goals(0, 0, "first_half")), touches=counted)
        cli.now(c, *live(match, run=1, version=1, **goals(1, 0, "first_half", minute=12)), touches=counted)
        none = {"home": 0, "away": 0}
        for what, wrong, reason in (("zwei Tore auf einmal", goals(1, 2, "first_half", minute=20), STEP), ("ein Tor hin, eins zurück", goals(0, 1, "first_half"), STEP),
                                    ("Minute ohne neues Tor", goals(1, 0, "first_half", minute=20), MINUTE), ("Minute beim Zurücknehmen", goals(0, 0, "first_half", minute=20), MINUTE),
                                    ("Tor nach dem Ende", goals(2, 0, "full_time"), PERIOD), ("Elfmeterschießen ohne Gleichstand", goals(1, 0, "penalties", penalties=none), PERIOD),
                                    ("Verlängerung, die es hier nicht gibt", goals(1, 0, "extra_time", extra_time=none), PERIOD), ("Tor in der Pause", goals(2, 0, "half_time"), "In der Pause")):
            cli.never(c, what, *live(match, run=1, version=2, **wrong), "VALIDATION_FAILED", reason)
        cli.now(c, *live(match, run=1, version=2, **goals(1, 1, "second_half", minute=50)), touches=counted)
        c.eq("Stand", {k: read(match)[k] for k in ("regular", "period", "minute", "version")}, {"regular": {"home": 1, "away": 1}, "period": "second_half", "minute": 50, "version": 3})
        for what, wrong, reason in (("Verlängerung bei Gleichstand, die dieses Turnier nicht kennt", goals(1, 1, "extra_time", extra_time=none), PERIOD),
                                    ("Elfmeterschießen ohne eigenen Stand", goals(1, 1, "penalties"), PERIOD)):
            cli.never(c, what, *live(match, run=1, version=3, **wrong), "VALIDATION_FAILED", reason)
        cli.now(c, *live(match, run=1, version=3, **goals(1, 1, "penalties", penalties=none)), touches=counted)
        cli.never(c, "Minute im Elfmeterschießen", *live(match, run=1, version=4, **goals(1, 1, "penalties", minute=95, penalties={"home": 1, "away": 0})), "VALIDATION_FAILED", MINUTE)
        cli.never(c, "zweites Spiel auf demselben Feld", *live(waiting, run=1, version=0, **goals(0, 0, "first_half")), "CONFLICT", "läuft schon")
        draw = {"type": "played", "goals": {"home": 1, "away": 1}}
        cli.never(c, "unentschieden im K.-o.", "Hanna", "15", {"operation": "set", "match_id": match["id"], **draw, "confirm": True}, "VALIDATION_FAILED")
        shots = {**draw, "winner": "home", "penalties": {"home": 4, "away": 3}, "confirm": True}
        cli.never(c, "Verlängerung, die dieses Turnier nicht kennt", "Hanna", "15", {"operation": "set", "match_id": match["id"], **shots, "extra_time": {"home": 0, "away": 0}}, "VALIDATION_FAILED", "Verlängerung")
        cli.now(c, "Hanna", "15", {"operation": "set", "match_id": match["id"], **shots})
        cli.do("Hanna", "15", {"operation": "set", "match_id": waiting["id"], "type": "played", "winner": "away", "goals": {"home": 0, "away": 2}, "confirm": True})
        final = [m for m in evening.open() if m["bracket"] == "main"]
        c.ok("der Sieger im Elfmeterschießen steht im Finale", any(match["home"]["entry_id"] in (m["home"]["entry_id"], m["away"]["entry_id"]) for m in final), final)
        sim.cup = evening
