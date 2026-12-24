"""SPIEL, with a way that breaks: the answer to a result does not come back, or the order never arrived. The CLI says it does
not know; the used key stays blocked; the same entry with a new key and its own id counts exactly once."""
from __future__ import annotations

import desk
import ought
import stage
from calls import gateway
from cli import rid
from stage import VERA, WANDA, WON

UNKNOWN = "OUTCOME_UNKNOWN"


def unsure(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows

    def give(person: str, action: str, order: dict, key: str):
        got = cli.call(person, action, order, key=key)
        return cli.confirm(person, got) if got.preview else got

    def broken(c, what: str, who: tuple, route: str, how: str, stored, one) -> None:
        """`stored` gives what stands in the database, `one` is what it must be once the entry counted."""
        person, action, order = who
        key, before, tables = rid(), stored(), desk.prints()
        # The runtime of the connector sends a PUT again by itself when the connection it reused is cut, so the way stays
        # broken until the command has given up; the service then sees a lost order more than once.
        gateway(connector={"match": route, "how": how, "times": 9})
        got = give(person, action, order, key)
        gateway(connector=None)
        c.eq(f"{what}: unklar gemeldet", (got.code != 0, got.refusal), (True, UNKNOWN)) or c.bad[-1].update(ausgabe=repr(got))
        c.ok(f"{what}: kein Erfolg behauptet", not any(x in got.said + got.out for x in ("completed", "nichts geändert")), got.said)
        c.eq(f"{what}: danach gespeichert", stored(), one if how == "lost" else before)
        if how == "down":
            c.eq(f"{what}: nichts geschrieben", desk.changed(tables, desk.prints()), [])
        since, tables = cli.place(), desk.prints()
        again = give(person, action, order, key)
        c.ok(f"{what}: derselbe Schlüssel behauptet keinen Erfolg", again.code != 0, again)
        c.eq(f"{what}: derselbe Schlüssel erreicht den Dienst nicht", (cli.writes(cli.asked(since)), desk.changed(tables, desk.prints())), ([], []))
        since = cli.place()
        third = give(person, action, order, rid())
        c.eq(f"{what}: neuer Schlüssel, gleiche Kennung", (third.code, bool((third.result or {}).get("replayed"))), (0, how == "lost")) or c.bad[-1].update(ausgabe=repr(third))
        c.eq(f"{what}: ein Schreibauftrag", len(cli.writes(cli.asked(since))), 1)
        c.eq(f"{what}: genau einmal gespeichert", stored(), one)
        if how == "lost":
            c.eq(f"{what}: beim zweiten Mal nichts geschrieben", desk.changed(tables, desk.prints()), [])

    try:
        with run.step("Rosa (Ergebnishelfer), Hanna, Vera", "SPIEL-14", "Ergebnis und Eintrag, deren Antwort verloren geht oder die nicht ankommen: unklar gemeldet; mit neuem Schlüssel und gleicher client_op_id oder client_entry_id zählt es genau einmal") as (c, out):
            evening = stage.Watten(sim, "Funklochwatten", ought.berlin(2027, 9, 18), settings={"round_count": 2, "games_per_match": 1})
            receipts = lambda of: rows(f"select count(*) as n from t2_result_op where target_id = '{of}'")[0]["n"]  # noqa: E731
            for how, seed in (("lost", 25), ("down", 26)):
                evening.control(*(("start",) if how == "lost" else ("next_round",)), seed=seed)
                game, result = evening.score(VERA, 1, WON, 0, 6)
                held = lambda at=game["id"]: (rows(f"select status, result, version from t2_game where id = '{at}'")[0], receipts(at))  # noqa: E731
                version = held()[0]["version"]
                send = {"operation": "table_set", "tournament_id": evening.t, "table_no": game["table_no"], "game_id": game["id"], **result, "confirm": True, "client_op_id": rid(), "expect_version": version}
                broken(c, f"08 table_set, {how}", ("Rosa", "08", send), r"^PUT .*/result$", how, held, ({"status": "confirmed", "result": result, "version": version + 1}, 1))
                evening.write(game, result)
            sheet = cli.do("Hanna", "10", {"operation": "create", "home_label": "Hier", "away_label": "Dort"})["id"]
            book = lambda: rows(f"select seq, side, points from t2_score_entry where scoresheet_id = '{sheet}' order by seq")  # noqa: E731
            for how in ("lost", "down"):
                now = book()
                send = {"operation": "entry", "scoresheet_id": sheet, "side": "home", "points": 3, "kind": "game", "client_entry_id": rid(), "after_seq": len(now)}
                broken(c, f"10 entry, {how}", ("Hanna", "10", send), r"^POST .*/entries$", how, book, [*now, {"seq": len(now) + 1, "side": "home", "points": 3}])
            cup = stage.Balls(sim, "Funklochtennis", ought.berlin(2027, 9, 19, 9), "tennis", (*VERA, *WANDA), tables=("Platz 1", "Platz 2"))
            cup.control("start", seed=27)
            for how, match in zip(("lost", "down"), cup.open()):
                held = lambda at=match["id"]: (rows(f"select status, result_source from tn_match where id = '{at}'")[0], receipts(at))  # noqa: E731
                send = {"operation": "set", "match_id": match["id"], "type": "played", "winner": "home", "sets": [{"home": 6, "away": 1}, {"home": 6, "away": 2}], "confirm": True, "client_op_id": rid()}
                broken(c, f"15 set, {how}", ("Hanna", "15", send), r"^PUT .*/result$", how, held, ({"status": "confirmed", "result_source": "manual"}, 1))
            game, result = None, None
            out["fälle"] = 6
    finally:
        gateway(connector=None)
