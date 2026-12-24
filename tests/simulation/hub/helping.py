"""SPIEL, with the management mode on: a helper blocks, frees and moves without the view of the management, with open and
with hidden results; and players take over the table of their own game."""
from __future__ import annotations

import ought
import stage
from cli import rid
from stage import VERA, WANDA, WON, pair

DOUBLES, HIDDEN = "Schleiferlabend", "Verdecktes Helferwatten"
TYPED = ("Egon Abgedeckt / Fanny Abgedeckt", "Gustl Schleier / Hedi Schleier")
PLACE = "tournament.t2_place tournament.t2_tournament"


def helping(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    evening = None
    order = lambda operation, **more: {"operation": operation, "tournament_id": evening.t, **more}  # noqa: E731
    area = lambda name: next(p["id"] for p in evening.now["places"] if p["name"] == name)  # noqa: E731
    on = lambda table: {r["id"]: r["name"] for r in rows(f"select g.id, p.name from {table} g left join t2_place p on p.id = g.place_id where g.tournament_id = '{evening.t}' and g.deleted_at is null")}  # noqa: E731

    def as_helper(c, since: int) -> None:
        """The tournament itself is not asked for in the view of the management, which is not hers, and no question was turned down."""
        calls = [x for x in cli.asked(since) if x["method"] == "GET"]
        c.ok("es wurde gefragt", calls)
        c.eq("das Turnier ohne die Ansicht der Leitung", [x["path"] for x in calls if x["path"].endswith(evening.t) and "view=management" in x["query"]], [])
        c.eq("keine Frage abgelehnt", [(x["path"], x["status"]) for x in calls if x["status"] >= 400], [])

    with run.step("Rosa (Ergebnishelfer), Hanna", "SPIEL-12", "Verwaltungsmodus an, Ergebnisse offen: 12.places block, unblock und move beim Tennis; gezogene Partner stehen mit allen Startnummern da; wer keinen Platz hatte, bekommt ihn") as (c, out):
        can = cli.ask("Hanna", "/v2/presets", view=None)["capabilities"]["tournament_management"]
        c.eq("Verwaltungsmodus", can, {"supported": True, "enabled": True})
        evening = stage.Balls(sim, DOUBLES, ought.berlin(2027, 8, 21, 14), "tennis", (*VERA, *WANDA), tables=("Platz 1", "Platz 2"), preset="tennis_schleiferl")
        evening.control("start", seed=21)
        double = next(m for m in evening.matches() if m["status"] == "open")
        sides = [[evening.start_no(p) for p in double[s]["players"]] for s in ("home", "away")]
        c.eq("ein Doppel, jede Person einmal", sorted(sum(sides, [])), [1, 2, 3, 4])
        own, spoken = {"gegenstand": DOUBLES}, [f"Start {' und '.join(map(str, numbers))}" for numbers in sides]
        start = on("tn_match")[double["id"]]
        free = next(n for n in ("Platz 1", "Platz 2") if n != start)
        since = cli.place()
        cli.order(c, "Rosa", "areas", order("block", place_id=area(free), reason="Netz gerissen"), {**own, "fläche": free, "gesperrt": True, "grund": "Netz gerissen"}, touches=PLACE)
        cli.never(c, "auf einen gesperrten Platz", "Rosa", "areas", order("move", match_id=double["id"], to_place_id=area(free)), "CONFLICT", "gesperrt")
        cli.order(c, "Rosa", "areas", order("unblock", place_id=area(free)), {**own, "fläche": free, "gesperrt": False, "verteilt": True}, touches=PLACE)
        cli.order(c, "Rosa", "areas", order("move", match_id=double["id"], to_place_id=area(free)), {**own, "spiel": spoken, "von": start, "nach": free, "verteilt": True}, touches="tournament.tn_match")
        as_helper(c, since)
        c.eq("liegt dort", on("tn_match")[double["id"]], free)
        cli.order(c, "Hanna", "areas", order("move", match_id=double["id"], to_place_id=area(start)), {**own, "spiel": spoken, "von": free, "nach": start, "verteilt": True}, touches="tournament.tn_match")

        evening = stage.Balls(sim, "Regentennis", ought.berlin(2027, 8, 22, 9), "tennis", (*VERA, *WANDA), tables=("Platz 1",))
        evening.control("start", seed=22)
        cli.do("Hanna", "areas", order("block", place_id=area("Platz 1"), reason="Regen"))
        for semi in evening.open():
            cli.do("Hanna", "15", {"operation": "set", "match_id": semi["id"], "type": "walkover", "winner": "home", "confirm": True})
        final = next(m["id"] for m in evening.open() if m["round"] == 2 and m["bracket"] == "main")
        c.eq("das Finale hat keinen Platz", on("tn_match")[final], None)
        cli.order(c, "Rosa", "areas", order("unblock", place_id=area("Platz 1")), {"gegenstand": "Regentennis", "fläche": "Platz 1", "gesperrt": False, "verteilt": True}, touches=f"{PLACE} tournament.tn_match")
        c.eq("jetzt hat es einen", on("tn_match")[final], "Platz 1")

    with run.step("Rosa (Ergebnishelfer), Hanna", "SPIEL-13", "Verwaltungsmodus an, Ergebnisse verdeckt: Rosa sperrt, gibt frei und verlegt einen ganzen Tisch; welche Spiele das sind, sieht nur die Leitung") as (c, out):
        evening = stage.Watten(sim, HIDDEN, ought.berlin(2027, 9, 4), pairs=(VERA, WANDA, *TYPED), tables=("Tisch 1", "Tisch 2", "Tisch 3", "Tisch 4"), hidden=True)
        evening.control("start", seed=23)
        own, game = {"gegenstand": HIDDEN}, evening.game(TYPED[0])
        start = on("t2_game")[game["id"]]
        free = [n for n in ("Tisch 1", "Tisch 2", "Tisch 3", "Tisch 4") if n not in on("t2_game").values()]
        c.eq("zwei Tische frei", len(free), 2)
        since = cli.place()
        cli.order(c, "Rosa", "areas", order("block", place_id=area(free[1]), reason="Lampe aus"), {**own, "fläche": free[1], "gesperrt": True, "grund": "Lampe aus"}, touches=PLACE)
        cli.never(c, "auf einen gesperrten Tisch", "Rosa", "areas", order("move", from_place_id=area(start), to_place_id=area(free[1])), "CONFLICT", "gesperrt")
        cli.order(c, "Rosa", "areas", order("unblock", place_id=area(free[1])), {**own, "fläche": free[1], "gesperrt": False}, touches=PLACE)
        cli.order(c, "Rosa", "areas", order("move", from_place_id=area(start), to_place_id=area(free[0])), {**own, "spiele": "alle offenen", "von": start, "nach": free[0], "sieht": "nur die Leitung"}, touches="tournament.t2_game")
        as_helper(c, since)
        c.eq("das Spiel liegt dort", on("t2_game")[game["id"]], free[0])
        c.eq("kein fremder Name in dem, was der Dienst Rosa schickt", [w for w in ("Abgedeckt", "Schleier") for x in cli.asked(since) if w in x["answer"]], [])
        cli.never(c, "ein einzelnes Spiel, das Rosa nicht sehen darf", "Rosa", "areas", order("move", game_id=game["id"], to_place_id=area(start)), ("NOT_FOUND", "PERMISSION_DENIED", "CONFLICT"))
        cli.order(c, "Hanna", "areas", order("move", from_place_id=area(free[0]), to_place_id=area(start)), {**own, "spiele": 1, "von": free[0], "nach": start}, touches="tournament.t2_game")
        shut = evening

    game: dict = {}
    state = lambda: rows(f"select status, writer_gen, writer_user_id::text as writer from t2_game where id = '{game['id']}'")[0]  # noqa: E731
    mine = lambda operation, **more: {"operation": operation, "game_id": game["id"], **more}  # noqa: E731
    writer = lambda person: stage.PERSONS[person].id  # noqa: E731
    with run.step("Vera, Veit (dieselbe Seite), Wanda (Gegenseite), Helga", "SPIEL-15", "12.play claim mit takeover durch Spielende: beide Seiten, solange nichts gemeldet ist; die Einträge bleiben, das alte Gerät liest nur noch; bei verdeckten Ergebnissen nur die Leitung") as (c, out):
        evening = stage.Watten(sim, "Übergabewatten", ought.berlin(2027, 9, 11))
        evening.control("start", seed=24)
        game, result = evening.score(VERA, 1, WON, 0, 8)
        cli.do("Vera", "play", mine("claim", name="Handy von Vera"))
        sheet = cli.do("Vera", "play", mine("sheet_create", partie_no=1))["id"]
        book = lambda: rows(f"select seq, side, points from t2_score_entry where scoresheet_id = '{sheet}' order by seq")  # noqa: E731
        entry = lambda person, seq, **more: (person, "play", {"operation": "sheet_entry", "scoresheet_id": sheet, "side": "home", "points": 2, "kind": "game", "client_entry_id": rid(), "after_seq": seq, **more})  # noqa: E731
        cli.do(*entry("Vera", 0, writer_gen=1))
        for person in ("Veit", "Wanda"):
            cli.never(c, f"{person} ohne takeover", person, "play", mine("claim"), "CONFLICT", "Tisch")
        cli.now(c, "Veit", "play", mine("claim", name="Handy von Veit", takeover=True), touches="tournament.t2_game")
        c.eq("Veit schreibt", state(), {"status": "open", "writer_gen": 2, "writer": writer("Veit")})
        cli.never(c, "Vera schreibt mit altem Stand weiter", *entry("Vera", 1, writer_gen=1), "CONFLICT", "anderes Gerät")
        cli.never(c, "Vera meldet mit altem Stand", "Vera", "play", mine("set", **result, writer_gen=1), "CONFLICT", "anderes Gerät")
        cli.now(c, "Wanda", "play", mine("claim", takeover=True), touches="tournament.t2_game")
        c.eq("Wanda schreibt", state(), {"status": "open", "writer_gen": 3, "writer": writer("Wanda")})
        c.eq("der Eintrag blieb", book(), [{"seq": 1, "side": "home", "points": 2}])
        cli.do(*entry("Wanda", 1, writer_gen=3))
        c.eq("es geht darauf weiter", book(), [{"seq": 1, "side": "home", "points": 2}, {"seq": 2, "side": "home", "points": 2}])
        cli.never(c, "Helga spielt nicht mit", "Helga", "play", mine("claim", takeover=True), ("PERMISSION_DENIED", "NOT_FOUND"))
        cli.do("Wanda", "play", mine("set", **result, writer_gen=3))
        cli.never(c, "nach der Meldung", "Veit", "play", mine("claim", takeover=True), ("CONFLICT", "PERMISSION_DENIED"))
        # hidden results leave the player's role alone: no taking over (turnier-hub-oberflaeche v4, 3.3)
        evening = shut
        game = evening.game(VERA)
        cli.do("Vera", "play", mine("claim"))
        # the advice promises a taking over only where it is possible
        cli.never(c, "Veit ohne takeover, verdeckt", "Veit", "play", mine("claim"), "CONFLICT", "Der Tisch ist gesperrt", "Turnierleitung", "Bei offenen Ergebnissen kann, wer hier mitspielt")
        cli.never(c, "bei verdeckten Ergebnissen", "Veit", "play", mine("claim", takeover=True), "PERMISSION_DENIED")
        c.eq("Vera schreibt weiter", (state()["writer_gen"], state()["writer"]), (1, writer("Vera")))
        cli.now(c, "Hanna", "08", mine("claim", takeover=True), touches="tournament.t2_game")
        c.eq("die Leitung kann es", (state()["writer_gen"], state()["writer"]), (2, writer("Hanna")))
        cli.never(c, "Vera schreibt mit altem Stand weiter, verdeckt", "Vera", "play", mine("set", **evening.score(VERA, 1, WON, 0, 8)[1], writer_gen=1), "CONFLICT", "anderes Gerät", "die Turnierleitung, bei offenen Ergebnissen auch")
        out["verdeckt"] = pair(VERA)
