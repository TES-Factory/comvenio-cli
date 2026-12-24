"""ORT: the playing areas of an edition, by hand and out of a plan of the club: order, names, blocks, parts of a field."""
from __future__ import annotations

import ought
import stage
import venue
from world import HOST

HALL = "Gaststube Lindenau"
TITLE = "Wirtshauswatten"
BOARD = "Rasenturnier"


def areas(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    own = {"gegenstand": TITLE}
    changed = "tournament.t2_place tournament.t2_tournament"
    evening = None
    lid = ""
    ids: dict[str, str] = {}
    listed = lambda person="Hanna", view="management": cli.ask(person, f"/v2/tournaments/{evening.t}/places", view=view)["places"]  # noqa: E731
    area = lambda name: next(p for p in listed() if p["name"] == name)  # noqa: E731
    stored = lambda what="name, is_blocked as blocked": f"select {what} from t2_place where tournament_id = '{evening.t}' and deleted_at is null order by sort_order"  # noqa: E731
    order = lambda operation, **more: {"operation": operation, "tournament_id": evening.t, **more}  # noqa: E731
    state = lambda *names, blocked=(): [{"name": n, "blocked": n in blocked} for n in names]  # noqa: E731

    with run.step("Hanna (Turnierleitung)", "ORT-1", "03 create mit zwei Tischen, 12.places create und list: Reihenfolge, Name öffentlich, vergebener Name") as (c, out):
        evening = stage.Watten(sim, TITLE, ought.berlin(2027, 2, 20), tables=("Tisch 1", "Tisch 2"))
        c.eq("Tische aus dem Anlegen", rows(stored()), state("Tisch 1", "Tisch 2"))
        cli.order(c, "Hanna", "areas", order("create", places=[{"name": "Tisch 3"}, {"name": "Tisch 4"}]), {**own, "anzahl": 2, "legt_an": ["Tisch 3", "Tisch 4"], "name_steht": "öffentlich"},
                  touches=changed, effect={stored(): state("Tisch 1", "Tisch 2", "Tisch 3", "Tisch 4")})
        cli.shows(c, "list", "Hanna", "areas", order("list"), {"places": listed()})
        cli.never(c, "vergebener Name, andere Schreibung", "Hanna", "areas", order("create", places=[{"name": "Tisch 5"}, {"name": "tisch 1"}]), "CONFLICT", "mit diesem Namen")
        cli.never(c, "ein Tisch als Teil eines anderen", "Hanna", "areas", order("create", places=[{"name": "Eck", "parent_id": area("Tisch 1")["id"]}]), "VALIDATION_FAILED", "Fußball")

    with run.step("Hanna (Turnierleitung)", "ORT-2", "12.places update und reorder: umbenennen, ordnen, alte Fassung, unvollständige Reihenfolge") as (c, out):
        cli.order(c, "Hanna", "areas", order("update", place_id=area("Tisch 4")["id"], version=1, changes={"name": "Ofentisch"}),
                  {**own, "fläche": "Tisch 4", "neuer_name": "Ofentisch", "name_steht": "öffentlich"}, touches=changed, effect={stored(): state("Tisch 1", "Tisch 2", "Tisch 3", "Ofentisch")})
        cli.never(c, "alte Fassung", "Hanna", "areas", order("update", place_id=area("Ofentisch")["id"], version=1, changes={"name": "Fenstertisch"}), "CONFLICT", "inzwischen geändert")
        cli.order(c, "Hanna", "areas", order("update", place_id=area("Tisch 1")["id"], version=1, changes={"name": "Tisch 1"}), {**own, "fläche": "Tisch 1", "nichts": True})
        wanted = ["Ofentisch", "Tisch 1", "Tisch 2", "Tisch 3"]
        cli.order(c, "Hanna", "areas", order("reorder", place_ids=[area(n)["id"] for n in wanted]), {**own, "anzahl": 4, "reihenfolge": wanted}, touches=changed, effect={stored(): state(*wanted)})
        cli.never(c, "einer fehlt in der Reihenfolge", "Hanna", "areas", order("reorder", place_ids=[area(n)["id"] for n in wanted[1:]]), "VALIDATION_FAILED", "genau einmal")

    with run.step("Rosa (Ergebnishelfer), Hanna, Helga", "ORT-3", "12.places block und unblock: Grund nur für die Leitung; zweimal sperren ändert nichts, auch der Grund bleibt (turnier-hub-oberflaeche v2, 3.14)") as (c, out):
        table = area("Tisch 2")["id"]
        cli.order(c, "Hanna", "areas", order("block", place_id=table, reason="Stuhlbein lose"), {**own, "fläche": "Tisch 2", "gesperrt": True, "grund": "Stuhlbein lose"}, touches=changed,
                  effect={stored("name, is_blocked as blocked, block_reason"): [{"name": n, "blocked": n == "Tisch 2", "block_reason": "Stuhlbein lose" if n == "Tisch 2" else None} for n in wanted]})
        reason = lambda: next(p["block_reason"] for p in listed() if p["id"] == table)  # noqa: E731
        cli.order(c, "Hanna", "areas", order("block", place_id=table, reason="Tischplatte lose"), {**own, "fläche": "Tisch 2", "nichts": True, "grund_bleibt": True}, touches="")
        cli.order(c, "Hanna", "areas", order("block", place_id=table), {**own, "fläche": "Tisch 2", "nichts": True, "grund_bleibt": False}, touches="")
        c.eq("der erste Grund steht noch da", (reason(), [p.get("block_reason") for p in cli.call("Hanna", "areas", order("list")).result["places"]]), ("Stuhlbein lose", [None, None, "Stuhlbein lose", None]))
        for person, view in (("Rosa", "management"), ("Helga", None), ("Vera", None)):
            got = cli.call(person, "areas", order("list"))
            c.ok(f"{person}: sieht die Sperre", got.result and [p["is_blocked"] for p in got.result["places"]] == [False, False, True, False], got)
            c.eq(f"{person}: sieht den Grund nicht", "Stuhlbein" in got.out, False)
        cli.order(c, "Rosa", "areas", order("unblock", place_id=table), {**own, "fläche": "Tisch 2", "gesperrt": False}, touches=changed, effect={stored(): state(*wanted)})
        cli.order(c, "Rosa", "areas", order("unblock", place_id=table), {**own, "fläche": "Tisch 2", "nichts": True})
        cli.order(c, "Rosa", "areas", order("block", place_id=table), {**own, "fläche": "Tisch 2", "gesperrt": True, "grund": None}, touches=changed, effect={stored(): state(*wanted, blocked=["Tisch 2"])})

    with run.step("Hanna (Turnierleitung)", "ORT-4", "12.places from_layout: Fassung des Plans, ausgewählte und alle Tische, schon da, vergebener Name, fremde Stelle") as (c, out):
        object_ = ids["Stammtisch"] = stage.court(sim, "Stammtisch Lindenau", "Allgemein")
        plan = [venue.place("s1", "Stammtisch", 200, 150, object_id=object_), venue.place("s2", "Nebenzimmer 1", 500, 150), venue.place("s3", "Nebenzimmer 2", 800, 150)]
        lid = cli.do("Hanna", "plan", {"operation": "create", "department_id": HOST.departments["Allgemein"], "name": HALL, "sport": "watten", "items": plan})["id"]
        take = lambda version=1, **more: order("from_layout", layout_id=lid, layout_version=version, **more)  # noqa: E731
        link = f"select venue_mode, layout_version from t2_tournament where id = '{evening.t}'"
        cli.never(c, "Fassung, die es noch nicht gibt", "Hanna", "areas", take(2), "CONFLICT", "aktuell ist Fassung 1")
        cli.never(c, "Stelle, die der Plan nicht hat", "Hanna", "areas", take(item_ids=["s9"]), "VALIDATION_FAILED", "nicht")
        cli.order(c, "Hanna", "areas", take(item_ids=["s1"]), {**own, "plan": HALL, "fassung": 1, "anzahl": 1, "übernimmt": ["Stammtisch"], "name_steht": "öffentlich", "verbunden": True}, touches=changed,
                  effect={link: [{"venue_mode": "layout", "layout_version": 1}], stored("name, layout_item_id as item, object_id is not null as object"):
                          [*({"name": n, "item": None, "object": False} for n in wanted), {"name": "Stammtisch", "item": "s1", "object": True}]})
        other = cli.do("Hanna", "plan", {"operation": "create", "department_id": HOST.departments["Allgemein"], "name": "Anderer Plan", "sport": "watten", "items": [venue.place("a1", "Anderer Tisch", 200, 150)]})["id"]
        cli.never(c, "ein anderer Plan, solange dieser verbunden ist", "Hanna", "areas", {**take(), "layout_id": other}, "CONFLICT", "anderen Anlagenplan", "unlink_layout")
        cli.order(c, "Hanna", "areas", take(), {**own, "plan": HALL, "fassung": 1, "anzahl": 2, "übernimmt": ["Nebenzimmer 1", "Nebenzimmer 2"], "schon_da": 1, "name_steht": "öffentlich", "verbunden": True}, touches=changed)
        cli.order(c, "Hanna", "areas", take(), {**own, "plan": HALL, "fassung": 1, "anzahl": 0, "übernimmt": [], "schon_da": 3, "verbunden": True}, touches="")
        c.eq("mit dem richtigen Objekt verbunden", rows(f"select object_id::text from t2_place where tournament_id = '{evening.t}' and layout_item_id = 's1'"), [{"object_id": object_}])

    with run.step("Hanna (Turnierleitung)", "ORT-5", "12.places unlink_layout und delete: Namen bleiben, Verbindung zu Plan und Objekt weg; Plan ändern lässt das Turnier, wie es ist") as (c, out):
        cli.do("Hanna", "plan", {"operation": "update", "layout_id": lid, "version": 1, "department_id": HOST.departments["Allgemein"], "name": HALL, "sport": "watten",
                                 "items": [{**plan[0], "name": "Honoratiorentisch"}, *plan[1:]]})
        now = [*wanted, "Stammtisch", "Nebenzimmer 1", "Nebenzimmer 2"]
        c.eq("umbenannt im Plan, nicht im Turnier", [p["name"] for p in listed()], now)
        cli.order(c, "Hanna", "areas", order("unlink_layout"), {**own, "verbunden": False, "bleiben": 7}, touches=changed,
                  effect={link: [{"venue_mode": "free", "layout_version": None}], stored("name, layout_item_id as item, object_id as object"): [{"name": n, "item": None, "object": None} for n in now]})
        cli.order(c, "Hanna", "areas", order("unlink_layout"), {**own, "verbunden": False, "nichts": True})
        for name in now[4:]:
            cli.order(c, "Hanna", "areas", order("delete", place_id=area(name)["id"]), {**own, "löscht": name, "endgültig": True}, touches=changed)
        c.eq("vier bleiben, in ihrer Reihenfolge", rows(stored()), state(*wanted, blocked=["Tisch 2"]))
        cli.never(c, "noch einmal löschen", "Hanna", "areas", order("delete", place_id=ids["Stammtisch"]), "NOT_FOUND", "gibt es")

    with run.step("Hanna (Turnierleitung)", "ORT-6", "Fußball: Teile eines Felds; ein Feld mit Teilen bleibt, ein Teil hat keine Teile") as (c, out):
        cup = stage.Balls(sim, BOARD, ought.berlin(2027, 5, 22, 10), "football", ("Rot-Weiß", "Blau-Gelb"), tables=("Hauptfeld", "Nebenfeld"), visibility="members")
        own = {"gegenstand": BOARD}
        evening = cup
        fields = "select p.name, q.name as part_of from t2_place p left join t2_place q on q.id = p.parent_id where p.tournament_id = '%s' and p.deleted_at is null order by p.sort_order" % cup.t
        main = area("Hauptfeld")
        cli.order(c, "Hanna", "areas", order("create", places=[{"name": "Feld A", "parent_id": main["id"]}, {"name": "Feld B", "parent_id": main["id"]}]),
                  {**own, "anzahl": 2, "legt_an": ["Feld A", "Feld B"], "teil_von": "Hauptfeld", "name_steht": "für Mitglieder"}, touches=changed,
                  effect={fields: [{"name": "Hauptfeld", "part_of": None}, {"name": "Nebenfeld", "part_of": None}, {"name": "Feld A", "part_of": "Hauptfeld"}, {"name": "Feld B", "part_of": "Hauptfeld"}]})
        cli.never(c, "Teil eines Teils", "Hanna", "areas", order("create", places=[{"name": "Eck", "parent_id": area("Feld A")["id"]}]), "VALIDATION_FAILED", "eine Ebene")
        cli.never(c, "Feld mit Teilen löschen", "Hanna", "areas", order("delete", place_id=main["id"]), "VALIDATION_FAILED", "Teilflächen")
        cli.order(c, "Hanna", "areas", order("update", place_id=area("Feld B")["id"], version=1, changes={"parent_id": None}), {**own, "fläche": "Feld B", "teil_von": None}, touches=changed)
        cli.order(c, "Hanna", "areas", order("delete", place_id=area("Feld B")["id"]), {**own, "löscht": "Feld B", "endgültig": True}, touches=changed)
