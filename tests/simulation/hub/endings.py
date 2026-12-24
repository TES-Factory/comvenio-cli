"""VOR, second part: cancelling, resetting and deleting. The confirmation holds only for the tournament the preview named, as
it stood then; and what the preview says is lost or stays is counted in the database, before and after."""
from __future__ import annotations

import ought
import stage
from stage import VERA, WANDA

CHANGED = ("CONFIRMATION_MISMATCH", "CONFLICT", "VALIDATION_FAILED")
TYPED = ("Ida Nachgemeldet / Jobst Nachgemeldet", "Karin Zugabe / Lorenz Zugabe")
CANCELS = {"ende": "absagen", "endgültig": True, "danach": "nur löschen"}
RUN = ["Ticker", "Live-Stände", "Daumen", "Tipps", "Reaktionen"]
RESETS = {"ende": "zurücksetzen", "danach": "vor dem Start", "verliert": ["Durchgänge", "Spiele", "Ergebnisse", "Endplätze", "Siegerehrung", *RUN], "bleibt": ["Anmeldungen", "Spielflächen"], "endgültig": True}


def held(sim, t: str) -> dict[str, int]:
    """How many of each thing a preview can name are there."""
    count = lambda *tables, more="": sum(sim.rows(f"select count(*) as n from {x} where tournament_id = '{t}'{more}")[0]["n"] for x in tables)  # noqa: E731
    live = " and deleted_at is null"
    told = " and kind not in ('tournament_opened', 'tournament_reset')"  # news of the play, not that registration is open (again)
    return {"Durchgänge": count("t2_round", more=live), "Spiele": count("t2_game", "tn_match", more=live), "Ergebnisse": count("t2_game", "tn_match", more=f"{live} and result is not null and result::text <> 'null'"),
            "Endplätze": count("t2_placement", "tn_placement", more=live), "Ticker": count("t2_ticker", more=told), "Live-Stände": count("t2_live_step", more=live), "Daumen": count("t2_cheer"),
            "Tipps": count("t2_tip"), "Reaktionen": count("t2_reaction"), "Anmeldungen": count("t2_entry", more=live), "Spielflächen": count("t2_place", more=live)}


def endings(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    evening = None
    order = lambda operation, **more: {"operation": operation, "tournament_id": evening.t, **more}  # noqa: E731
    reset = lambda: order("reset", reveal_run=evening.now["reveal_run"])  # noqa: E731
    status = lambda: rows(f"select status from t2_tournament where id = '{evening.t}' and deleted_at is null")  # noqa: E731
    start = lambda: evening.control("start", seed=41)  # noqa: E731

    with run.step("Hanna (Turnierleitung)", "VOR-6", "03 delete, 05 cancel und reset: ist das Turnier seit der Vorschau gestartet, beendet oder umbenannt, gilt die Bestätigung nicht mehr; eine Anmeldung mehr ändert daran nichts") as (c, out):
        evening = stage.Watten(sim, "Zwischendurch gestartet", ought.berlin(2027, 10, 2), tables=("Tisch 1", "Tisch 2"))
        cli.never(c, "confirm, obwohl es nicht läuft", "Hanna", "03", order("delete", confirm=True), ("CONFLICT", "VALIDATION_FAILED"), "läuft nicht")
        cli.never(c, "zurücksetzen vor dem Start", "Hanna", "05", reset(), ("CONFLICT", "VALIDATION_FAILED"))
        cli.never(c, "löschen, dazwischen umbenannt", "Hanna", "03", order("delete"), CHANGED, between=lambda: evening.head(title="Neuer Name"))
        cli.never(c, "absagen, dazwischen gestartet", "Hanna", "05", order("cancel"), CHANGED, between=start)
        c.eq("es läuft", status(), [{"status": "running"}])
        cli.never(c, "zurücksetzen, dazwischen beendet", "Hanna", "05", reset(), CHANGED, between=lambda: (evening.beat(VERA, 5), evening.finish()))
        c.eq("es ist abgeschlossen", status(), [{"status": "finished"}])
        cli.never(c, "absagen nach dem Abschluss", "Hanna", "05", order("cancel"), ("CONFLICT", "VALIDATION_FAILED"))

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
        before = held(sim, evening.t)
        c.eq(f"{what}: vorher vorhanden", [k for k in there if not before[k]], [])
        cli.order(c, "Hanna", action, order_, {"gegenstand": evening.title, **says})
        c.eq(f"{what}: danach", held(sim, evening.t), {k: 0 if k in says["verliert"] else n for k, n in before.items()})
        c.eq(f"{what}: Zustand", status(), [{"status": after}] if after else [])

    def takes_part(seq_of: str) -> None:
        """A tip before the start, a reaction and a thumb while it runs: only over the site, the CLI has no order for the first two."""
        item = next(x for x in cli.sees("Helga", evening.t, "/ticker", limit=100)["items"] if x["kind"] == seq_of)
        cli.ask("Helga", f"/v2/view/tournaments/{evening.t}/ticker/{item['seq']}/reaction", method="PUT", view=None, body={"reaction": "applaus"})

    tip = lambda: cli.ask("Helga", f"/v2/tournaments/{evening.t}/tip", method="PUT", view=None, body={"start_no": 1})  # noqa: E731
    with run.step("Hanna (Turnierleitung), Helga, Olaf", "VOR-7", "05 cancel und reset, 03 delete: was die Vorschau als verloren nennt, war da und ist weg, was bleibt, bleibt; Tipps, Reaktionen, Daumen, Ticker, Live-Stände, Ergebnisse gezählt") as (c, out):
        evening = stage.Watten(sim, "Abgesagt vor dem Start", ought.berlin(2027, 10, 16))
        tip()
        loses(c, "Absage vor dem Start", "05", order("cancel"), {**CANCELS, "zustand": "open", "verliert": ["Tipps", "Reaktionen"], "bleibt": ["Anmeldungen"]}, ("Tipps", "Anmeldungen"), "cancelled")
        cli.never(c, "nach der Absage wieder öffnen", "Hanna", "05", order("open"), ("CONFLICT", "VALIDATION_FAILED"))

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
        cli.order(c, "Hanna", "03", order("delete", confirm=True), {"gegenstand": evening.title, "ende": "löschen", "zustand": "running", "verliert": ["Anmeldungen", "Spielflächen", "Spiele", "Ergebnisse", "Tipps", "Reaktionen"], "endgültig": True})
        c.eq("auch Tipps, Reaktionen und Daumen sind gelöscht", {k: held(sim, evening.t)[k] for k in ("Tipps", "Reaktionen", "Daumen", "Ticker")}, {"Tipps": 0, "Reaktionen": 0, "Daumen": 0, "Ticker": 0})
        evening = stage.Watten(sim, "Nur ein Entwurf", ought.berlin(2027, 10, 31), pairs=())
        evening.control("draft")
        cli.order(c, "Hanna", "03", order("delete"), {"gegenstand": evening.title, "ende": "löschen", "zustand": "draft", "verliert": ["Anmeldungen", "Spielflächen", "Tipps", "Reaktionen"], "endgültig": True})

    with run.step("Hanna (Turnierleitung)", "VOR-8", "05 reset mit Warteliste: wer nach dem Zurücksetzen nachrückt, steht in der Vorschau (turnier-rahmen v4, 2.5)") as (c, out):
        evening = stage.Balls(sim, "Tennis mit Warteliste", ought.berlin(2027, 11, 6, 9), "tennis", ("Vera", "Veit"), tables=("Platz 1",), order={"registration": {"open": True, "max_entries": 2}})
        cli.do("Wanda", "11", order("register", **{"as": "single", "display_name": stage.PERSONS["Wanda"].name, "hide_name": False, "notice": 2}))
        states = lambda: {e["name"]: e["status"] for e in rows(f"select name, status from t2_entry where tournament_id = '{evening.t}' and deleted_at is null")}  # noqa: E731
        vera, veit, wanda = (stage.PERSONS[p].name for p in ("Vera", "Veit", "Wanda"))
        c.eq("Wanda wartet", states(), {vera: "confirmed", veit: "confirmed", wanda: "waitlist"})
        start()
        stage.Watten.look(evening)
        cli.do("Hanna", "04", order("withdraw", entry_id=evening.entries[veit]["id"], expected_version=evening.now["version"], expected_status="confirmed"))
        before = states()
        c.eq("während des Turniers rückt niemand nach", before, {vera: "confirmed", veit: "withdrawn", wanda: "waitlist"})
        shown = cli.preview(c, "Hanna", "05", reset())
        c.eq("zurückgesetzt", cli.confirm("Hanna", shown).code, 0)
        moved = sorted(n for n, s in states().items() if s != before[n])
        out["nachgerückt"], out["vorschau"] = moved, shown.preview
        c.eq("die Warteliste ist genannt, wenn jemand nachrückt", bool(moved) == any(w in (shown.preview or "") for w in ("Warteliste", "rück")), True) or c.bad[-1].update(vorschau=shown.preview, nachgerückt=moved)
