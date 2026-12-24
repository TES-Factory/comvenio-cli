"""SPIEL: the players report the live score of their own match (finding -177). Expected is what turnier-ansicht v2 §4 and
turnier-hub-oberflaeche v3 §3.3 say: who may, with which pair of values, and what a refusal leaves behind."""
from __future__ import annotations

import ought
import stage
from playing import wrong_sets
from stage import VERA, WANDA
from world import PERSONS

STEP = "tournament.t2_live_step tournament.t2_ticker tournament.t2_ticker_counter"
NO_INPUT = ("INVALID_INPUT", "VALIDATION_FAILED")


def reporting(sim) -> None:
    run, cli = sim.run, sim.cli
    evening, match = None, {}
    score = lambda *sets: [{"home": home, "away": away, "tiebreak": None, "match_tiebreak": False} for home, away in sets]  # noqa: E731
    own = lambda person, operation, **more: (person, "play", {"operation": operation, "match_id": match["id"], **more})  # noqa: E731
    stands = lambda got: (got.get("run"), got.get("version"), [(s["home"], s["away"]) for s in got.get("sets") or []])  # noqa: E731
    change = lambda **changes: {"operation": "update", "tournament_id": evening.t, "changes": changes}  # noqa: E731

    def seen(person: str) -> dict:
        return cli.shows(c, f"live_read als {person}", *own(person, "live_read"), cli.ask(person, f"/v2/matches/{match['id']}/live", view="player"))

    def refused(what: str, person: str, run_: int, version: int, side: bool = True) -> None:
        """Reading ends with 403, also for somebody of another club: the orders of a player name no club, and then the right
        at the tournament itself decides (hub v2 §3). For writing the contract allows 403 or 404 to a person who is no side
        of the match (hub v2 §11.1 no. 12); then the sentence must not say that there is no such match."""
        cli.never(c, f"{what}: {person} liest", *own(person, "live_read"), "PERMISSION_DENIED")
        got = cli.never(c, f"{what}: {person} meldet", *own(person, "live", run=run_, version=version, sets=score((1, 0))), "PERMISSION_DENIED" if side else ("PERMISSION_DENIED", "NOT_FOUND"))
        if got.refusal == "NOT_FOUND":
            c.ok(f"{what}: {person} erfährt, dass es am Mitspielen liegt", "spielst dort nicht" in got.said, got.said)

    def begin(title: str, day: int, before=lambda: None, **more) -> tuple[str, str]:
        """A tournament of four singles with accounts, started after `before`; Vera's rival and somebody of the other match."""
        nonlocal evening, match
        evening = stage.Balls(sim, title, ought.berlin(2027, 7, day, 15), "tennis", (*VERA, *WANDA), tables=("Platz 1", "Platz 2"), **more)
        before()
        evening.control("start", seed=8)
        who = {evening.entries[PERSONS[p].name]["id"]: p for p in (*VERA, *WANDA)}
        pairs = {m["id"]: {who[m[s]["entry_id"]] for s in ("home", "away")} for m in evening.open()}
        match = next(m for m in evening.open() if "Vera" in pairs[m["id"]])
        return next(iter(pairs[match["id"]] - {"Vera"})), sorted(set(who.values()) - pairs[match["id"]])[0]

    with run.step("Hanna (Turnierleitung), Vera und ihre Gegenseite, eine Person aus dem anderen Spiel, Olaf (Mitglied), Udo (anderer Verein)", "SPIEL-16",
                  "Tennis, 12.play live_read und live (-177): beide Seiten melden mit Lauf und Fassung; überholt, fremd, zurückgesetzt, wieder nur die Leitung; zurücksetzen geht hier nie") as (c, out):
        rival, stranger = begin("Selbst gemeldet", 24)
        refused("solange nur die Leitung einträgt", "Vera", 1, 0)
        cli.order(c, "Hanna", "03", change(live_scores="reporters"), {"live": "reporters"}, touches="tournament.t2_tournament",
                  effect={f"select live_scores from t2_tournament where id = '{evening.t}'": [{"live_scores": "reporters"}]})
        c.eq("vor dem ersten Stand nur Lauf und Fassung", seen("Vera"), {"run": 1, "version": 0})
        cli.now(c, *own("Vera", "live", run=1, version=0, sets=score((1, 0))), touches=STEP)
        c.eq("die Gegenseite liest denselben Stand", stands(seen(rival)), (1, 1, [(1, 0)]))
        cli.now(c, *own(rival, "live", run=1, version=1, sets=score((6, 3), (2, 2))), touches=STEP)
        now = (1, 2, [(6, 3), (2, 2)])
        for what, pair in (("überholte Fassung", {"run": 1, "version": 1}), ("anderer Lauf", {"run": 2, "version": 2})):
            got = cli.never(c, what, *own("Vera", "live", **pair, sets=score((6, 3), (3, 2))), "CONFLICT", "hat sich geändert")
            c.eq(f"{what}: der aktuelle Stand steht dabei", stands((got.error or {}).get("current") or {}), now)
        for what, wrong, reason in wrong_sets():
            cli.never(c, what, *own("Vera", "live", run=1, version=2, sets=wrong), "VALIDATION_FAILED", reason)
        for person in (stranger, "Olaf", "Udo"):
            refused("spielt hier nicht mit", person, 1, 2, side=False)
        for what, more in (("zurücksetzen", {}), ("zurücksetzen mit einem Stand", {"sets": score((1, 0))})):
            since = cli.place()
            cli.never(c, what, *own("Vera", "live", run=1, version=2, confirm=True, **more), NO_INPUT)
            c.eq(f"{what}: der Dienst wird nicht gefragt", [x["path"] for x in cli.asked(since) if x["path"].endswith("/live")], [])
        c.eq("nach allen Ablehnungen steht der Stand wie vorher", stands(seen("Vera")), now)
        told = str(cli.call(*own("Vera", "live_read")).result)
        c.eq("keine Person im Stand", [w for p in (*VERA, *WANDA) for w in (PERSONS[p].name.split(" ", 1)[1], PERSONS[p].id, PERSONS[p].member_id) if w in told], [])

        cli.now(c, "Hanna", "15", {"operation": "live", "match_id": match["id"], "run": 1, "version": 2, "confirm": True})
        c.eq("nach dem Zurücksetzen durch die Leitung", seen("Vera"), {"run": 2, "version": 0})
        got = cli.never(c, "Entwurf aus dem alten Lauf", *own("Vera", "live", run=1, version=2, sets=score((6, 3), (3, 2))), "CONFLICT", "hat sich geändert")
        c.eq("Entwurf aus dem alten Lauf: der aktuelle Stand steht dabei", stands((got.error or {}).get("current") or {}), (2, 0, []))
        cli.now(c, *own("Vera", "live", run=2, version=0, sets=score((0, 1))), touches=STEP)

        cli.order(c, "Hanna", "03", change(live_scores="management"), {"live": "management"}, touches="tournament.t2_tournament")
        for person in ("Vera", rival):
            refused("wieder nur die Leitung", person, 2, 1)
        c.eq("der gemeldete Stand bleibt", stands(cli.ask("Hanna", f"/v2/matches/{match['id']}/live")), (2, 1, [(0, 1)]))
        cli.do("Hanna", "03", change(live_scores="reporters"))
        cli.do("Hanna", "15", {"operation": "set", "match_id": match["id"], "type": "played", "winner": "home", "sets": [{"home": 6, "away": 3}, {"home": 6, "away": 4}], "confirm": True})
        cli.never(c, "nach dem Ergebnis", *own("Vera", "live", run=2, version=1, sets=score((1, 1))), "CONFLICT")

    with run.step("Hanna (Turnierleitung), Vera", "SPIEL-17", "Tennis, Ergebnisse trägt nur die Leitung ein: dann melden Spielende auch bei reporters keinen Live-Stand, und die Vorschau sagt es (-194); mit report_final in derselben Änderung melden sie ihn") as (c, out):
        organizer = {"frame_settings": {"result_entry": "organizer"}}
        begin("Nur die Leitung trägt ein", 25, order=organizer)
        cli.order(c, "Hanna", "03", change(live_scores="reporters"), {"live": "trotzdem management"}, touches="tournament.t2_tournament")
        refused("wer kein Ergebnis melden darf", "Vera", 1, 0)
        both = {"live_scores": "reporters", "frame_settings": {"result_entry": "report_final"}}
        cli.never(c, "nach dem Start steht fest, wer Ergebnisse meldet", "Hanna", "03", change(**both), "CONFLICT")
        begin("Doch die Spielenden", 31, order=organizer, before=lambda: cli.order(c, "Hanna", "03", change(**both), {"live": "reporters", "ändert": ["Einstellungen"]}, touches="tournament.t2_tournament"))
        c.eq("Vera darf jetzt lesen", seen("Vera"), {"run": 1, "version": 0})
        cli.now(c, *own("Vera", "live", run=1, version=0, sets=score((1, 0))), touches=STEP)
