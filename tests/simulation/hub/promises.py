"""VOR: what a preview is worth. It holds once, for the person who asked, and for the state it was made of; and it does not
keep to itself that a running tournament goes with everything in it (finding -174)."""
from __future__ import annotations

import desk
import ought
import stage
import venue
from stage import VERA
from world import HOST

TITLE = "Vorschauwatten"
GONE = ("CONFIRMATION_MISMATCH", "PERMISSION_DENIED", "NOT_FOUND")  # for somebody else
CHANGED = ("CONFLICT", "CONFIRMATION_MISMATCH")  # the state the preview was made of is no longer there


def promises(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    evening = stage.Watten(sim, TITLE, ought.berlin(2027, 4, 17), tables=("Tisch 1", "Tisch 2", "Tisch 3"), settings={"round_count": 2, "games_per_match": 1})
    order = lambda operation, **more: {"operation": operation, "tournament_id": evening.t, **more}  # noqa: E731
    area = lambda name: next(p for p in evening.now["places"] if p["name"] == name)  # noqa: E731
    named = lambda: [p["name"] for p in evening.now["places"]]  # noqa: E731
    fourth = order("create", places=[{"name": "Tisch 4"}])

    def confirm(c, what: str, person: str, shown, code=GONE) -> None:
        """A confirmation that must not go through."""
        before = desk.prints()
        got = cli.confirm(person, shown)
        c.ok(f"{what}: abgelehnt", got.code != 0 and got.refusal in code, got)
        c.eq(f"{what}: geschrieben", desk.changed(before, desk.prints()), [])
        c.ok(f"{what}: ein deutscher Satz", len(got.said) > 20 and "Bestätigung" in got.said + str(got.error), got.said)

    with run.step("Hanna (Turnierleitung)", "VOR-1", "ohne Bestätigung geschieht nichts; eine Bestätigung gilt einmal") as (c, out):
        shown = cli.preview(c, "Hanna", "areas", fourth)
        c.eq("drei Tische", named(), ["Tisch 1", "Tisch 2", "Tisch 3"])
        c.eq("bestätigt", cli.confirm("Hanna", shown).code, 0)
        c.eq("ein vierter Tisch", named(), ["Tisch 1", "Tisch 2", "Tisch 3", "Tisch 4"])
        again = cli.confirm("Hanna", shown)
        c.eq("noch einmal bestätigt: kein fünfter", named(), ["Tisch 1", "Tisch 2", "Tisch 3", "Tisch 4"])
        c.ok("die zweite Bestätigung wird abgelehnt oder nennt das alte Ergebnis", again.code != 0 or (again.body or {}).get("status") == "completed", again)

    with run.step("Hanna, Rosa, Udo", "VOR-2", "die Bestätigung gehört der Person, die gefragt hat: weder eine andere Person des Vereins noch ein anderer Verein kann sie geben") as (c, out):
        shown = cli.preview(c, "Hanna", "areas", order("block", place_id=area("Tisch 4")["id"], reason="Wackelt"))
        for person in ("Rosa", "Udo", "Oskar"):
            confirm(c, f"{person} bestätigt für Hanna", person, shown)
        c.eq("nicht gesperrt", area("Tisch 4")["is_blocked"], False)
        c.eq("Hanna selbst", (cli.confirm("Hanna", shown).code, area("Tisch 4")["is_blocked"]), (0, True))

    with run.step("Hanna, Rosa, Oskar", "VOR-3", "ändert sich dazwischen, was die Vorschau nannte, gilt sie nicht mehr: Spielflächen, Verlegen, Linie, Nachtrag, Rundenzeiten, Plan") as (c, out):
        sid = stage.series(sim, "Vorschaureihe")
        tid = stage.line(sim, sid, "Vorschaulinie", 1, 4)
        now = lambda: rows(f"select version from t2_track where id = '{tid}'")[0]["version"]  # noqa: E731
        do = lambda *more: (lambda: cli.do(*more))  # noqa: E731
        rename = lambda name, to: order("update", place_id=area(name)["id"], version=area(name)["version"], changes={"name": to})  # noqa: E731
        cli.never(c, "Fläche dazwischen umbenannt", "Hanna", "areas", rename("Tisch 3", "Eckbank"), CHANGED, between=do("Oskar", "areas", rename("Tisch 3", "Fensterplatz")))
        c.eq("der Name des anderen bleibt", "Fensterplatz" in named(), True)
        last = area("Tisch 4")["id"]
        cli.never(c, "Fläche dazwischen freigegeben", "Hanna", "areas", order("unblock", place_id=last), CHANGED, between=do("Rosa", "areas", order("unblock", place_id=last)))
        cli.never(c, "Fläche dazwischen gelöscht", "Hanna", "areas", order("delete", place_id=last), (*CHANGED, "NOT_FOUND"), between=do("Oskar", "areas", order("delete", place_id=last)))
        line = lambda **changes: {"operation": "update", "series_id": sid, "track_id": tid, "version": now(), "changes": changes}  # noqa: E731
        cli.never(c, "Linie dazwischen geändert", "Hanna", "lines", line(every_years=2), CHANGED, between=do("Oskar", "lines", line(title="Andere Linie")))
        cli.do("Hanna", "02", {"operation": "history_add", "series_id": sid, "year": 2020, "title": "Erstes Jahr"})
        entry = rows(f"select id from t2_series_history where series_id = '{sid}'")[0]["id"]
        note = {"series_id": sid, "history_id": entry}
        cli.never(c, "Nachtrag dazwischen geändert", "Hanna", "02", {"operation": "history_delete", **note}, CHANGED,
                  between=do("Oskar", "02", {"operation": "history_update", **note, "version": 1, "changes": {"title": "Umbenanntes Jahr"}}))
        cli.never(c, "Turnier dazwischen verborgen", "Hanna", "03", order("update", changes={"round_schedule": [{"round": 1, "starts_at": ought.berlin(2027, 4, 17), "status": "planned"}]}), CHANGED,
                  between=lambda: evening.head(visibility="members"))
        plan = {"department_id": HOST.departments["Allgemein"], "name": "Vorschauplan", "sport": "watten"}
        lid = cli.do("Hanna", "plan", {"operation": "create", **plan, "items": [venue.place("v1", "Vorschautisch", 300, 200)]})["id"]
        update = {"operation": "update", "layout_id": lid, "version": 1, **plan}
        cli.never(c, "Plan dazwischen geändert", "Hanna", "plan", {**update, "items": [venue.place("v1", "Mein Tisch", 300, 200)]}, CHANGED,
                  between=do("Hanna", "plan", {**update, "items": [venue.place("v1", "Dein Tisch", 300, 200)]}))
        evening.control("start", seed=31)
        game = evening.game(VERA)
        free = [p["id"] for p in evening.now["places"] if p["id"] != game["place_id"]]
        move = lambda to: order("move", game_id=game["id"], to_place_id=to)  # noqa: E731
        cli.never(c, "Spiel dazwischen verlegt", "Hanna", "areas", move(free[0]), CHANGED, between=do("Rosa", "areas", move(free[1])))
        c.eq("es liegt, wo Rosa es hinlegte", evening.game(VERA)["place_id"], free[1])

    delete = lambda **more: order("delete", **more)  # noqa: E731
    with run.step("Hanna (Turnierleitung), Helga", "VOR-4", "03 delete eines laufenden Turniers (-174): nur mit confirm, die Vorschau sagt, was verloren geht; danach ist es weg und zählt nirgends") as (c, out):
        cli.never(c, "ohne confirm", "Hanna", "03", delete(), ("CONFLICT", "VALIDATION_FAILED"), "confirm")
        c.eq("läuft weiter", evening.now["status"], "running")
        head = {"gegenstand": TITLE}
        cli.order(c, "Hanna", "03", delete(confirm=True), {**head, "ende": "löschen", "zustand": "running", "verliert": ["Anmeldungen", "Spielflächen", "Spiele", "Ergebnisse", "Ticker", "Tipps", "Reaktionen"], "endgültig": True})
        c.eq("gelöscht", rows(f"select deleted_at is not null as gone from t2_tournament where id = '{evening.t}'"), [{"gone": True}])
        for person, action, what in (("Helga", "16", order("tournament")), ("Hanna", "03", order("show")), ("Hanna", "areas", order("list"))):
            cli.never(c, f"{person}: {what['operation']} danach", person, action, what, "NOT_FOUND")

    with run.step("Hanna (Turnierleitung)", "VOR-5", "eine Bestätigung führt genau das aus, was die Vorschau zeigte: mehrere Vorschauen zugleich, in anderer Reihenfolge bestätigt") as (c, out):
        evening = stage.Watten(sim, "Zwei Vorschauen", ought.berlin(2027, 4, 18), pairs=(), tables=("A", "B"))
        first = cli.preview(c, "Hanna", "areas", order("block", place_id=area("A")["id"], reason="erst A"))
        second = cli.preview(c, "Hanna", "areas", order("block", place_id=area("B")["id"], reason="dann B"))
        c.eq("die zweite zuerst", (cli.confirm("Hanna", second).code, {p["name"]: p["is_blocked"] for p in evening.now["places"]}), (0, {"A": False, "B": True}))
        c.eq("dann die erste", (cli.confirm("Hanna", first).code, {p["name"]: p["block_reason"] for p in evening.now["places"]}), (0, {"A": "erst A", "B": "dann B"}))
