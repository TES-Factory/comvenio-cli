"""PLAN: the plan of a site, free times and blocks, with the real object-service (contract objekt-anlage v1)."""
from __future__ import annotations

import ought
import stage
import world
from world import HOST

TENNIS = HOST.departments["Tennis"]
PLAN = "Tennisanlage Lindenau"
DAY = (2027, 5, 3)  # a Monday far ahead: nothing of another scene lies there


def place(key: str, name: str, x: int, y: int, **more) -> dict:
    return {"id": key, "kind": "place", "name": name, "x": x, "y": y, "w": 200, "h": 120, "r": 0, **more}


def hour(h: int, minute: int = 0, day: int = 0) -> str:
    return ought.berlin(DAY[0], DAY[1], DAY[2] + day, h, minute)


def venue(sim) -> None:
    run, cli = sim.run, sim.cli
    db = lambda query, *rows: {("object", query): list(rows)}  # noqa: E731
    ask = lambda person, method, path, body=None, **query: cli.objects(person, method, path, body, **query).body  # noqa: E731
    one, two, three = "Sandplatz 1", "Sandplatz 2", "Hartplatz"
    ids: dict[str, str] = {}
    entrance = {"id": "e1", "kind": "landmark", "mark": "entrance", "name": "Eingang", "x": 500, "y": 560, "w": 100, "h": 40, "r": 0}
    plan = {"department_id": TENNIS, "name": PLAN, "sport": "tennis"}
    lid = ""
    now = lambda: ask("Hanna", "GET", f"/object-layouts/{lid}")  # noqa: E731
    stored = lambda: f"select name, sport, version, jsonb_array_length(items::jsonb) as items, deleted_at is not null as gone from object_layouts where id = '{lid}'"  # noqa: E731

    with run.step("Hanna, Olaf (Platzwart Tennis)", "PLAN-1", "object create und 10 create, list, show: drei Plätze, zwei davon buchbar, und ein Eingang") as (c, out):
        for name in (one, two, three):
            ids[name] = stage.court(sim, name, approval_required=name == three)
        items = [place("p1", "Platz 1", 200, 150, object_id=ids[one]), place("p2", "Platz 2", 500, 150, object_id=ids[two]), place("p3", "Ballwand", 800, 150), entrance]
        made = cli.order(c, "Olaf", "plan", {"operation": "create", **plan, "items": items},
                         {"plan": PLAN, "sport": "Tennis", "ort": None, "anzahl": 3, "legt_an": ["Platz 1", "Platz 2", "Ballwand"], "punkte": 1, "objekte": 2, "sieht": "members"},
                         touches="object.object_layouts")
        lid = made.result["id"]
        cli.stands(c, "create", db(stored(), {"name": PLAN, "sport": "tennis", "version": 1, "items": 4, "gone": False}))
        cli.shows(c, "show als Mitglied", "Helga", "plan", {"operation": "show", "layout_id": lid}, now())
        cli.shows(c, "list", "Hanna", "plan", {"operation": "list", "sport": "tennis"}, ask("Hanna", "GET", f"/object-layouts/club/{HOST.id}", sport="tennis"))
        c.eq("Sportart filtert", cli.call("Hanna", "plan", {"operation": "list", "sport": "football"}).result, ask("Hanna", "GET", f"/object-layouts/club/{HOST.id}", sport="football"))

    with run.step("Hanna (Turnierleitung)", "PLAN-2", "10 update: umbenennen, verschieben, anderes Objekt, neu und weg; alte Fassung, Überschneidung, doppelter Name, nichts") as (c, out):
        new = [place("p1", "Centercourt", 200, 180, object_id=ids[one]), place("p2", "Platz 2", 500, 150, object_id=ids[three]), place("p4", "Platz 4", 800, 400), entrance]
        update = lambda version=None, **more: {"operation": "update", "layout_id": lid, "version": version or now()["version"], **plan, "items": new, **more}  # noqa: E731
        cli.order(c, "Hanna", "plan", update(), {"plan": PLAN, "neu": ["Platz 4"], "entfernt": ["Ballwand"], "umbenannt": ["Platz 1 in Centercourt"], "verschoben": 1, "anderes_objekt": 1, "turniere_behalten": True},
                  touches="object.object_layouts", effect=db(stored(), {"name": PLAN, "sport": "tennis", "version": 2, "items": 4, "gone": False}))
        cli.never(c, "alte Fassung", "Hanna", "plan", update(1), "CONFLICT", "aktuell ist Fassung 2")
        # the same plan once more: a PUT replaces the whole plan and counts its version up, also when nothing in it is different (objekt-anlage v1, 2.5)
        cli.order(c, "Hanna", "plan", update(), {"plan": PLAN, "nichts": "nur die Fassung"}, touches="object.object_layouts", effect=db(stored(), {"name": PLAN, "sport": "tennis", "version": 3, "items": 4, "gone": False}))
        clash = [place("p1", "Centercourt", 200, 180), place("p2", "Platz 2", 300, 180), place("p4", "Centercourt", 800, 400)]
        c.ok("die Plätze überschneiden sich wirklich", ought.overlap(clash[0], clash[1]) and not ought.overlap(clash[0], clash[2]))
        for what, items, word in (("Überschneidung", clash[:2], "überschneidet sich"), ("doppelter Name", clash[::2], "je nur einmal"),
                                  ("neben der Fläche", [place("p1", "Weit draußen", 950, 180)], "nicht ganz auf der Fläche"), ("kein Platz", [entrance], "1 bis 60 Spielflächen"),
                                  ("ein Objekt zweimal", [place("p1", "A", 200, 180, object_id=ids[one]), place("p2", "B", 600, 180, object_id=ids[one])], "Buchungsobjekte je nur einmal")):
            cli.never(c, what, "Hanna", "plan", update(items=items), "VALIDATION_FAILED", word)
        cli.never(c, "vergebener Name", "Hanna", "plan", {"operation": "create", **plan, "name": PLAN.upper(), "items": [place("p1", "Platz 1", 200, 150)]}, "CONFLICT", "mit diesem Namen")

    seen = lambda *names, a=10, b=12, person="Helga": {x["object_id"]: x for x in cli.shows(  # noqa: E731
        c, "check", person, "free", {"operation": "check", "object_ids": [ids[n] for n in names], "start_time": hour(a), "end_time": hour(b)},
        {k: v for k, v in ask(person, "POST", "/object-availability", {"club_id": HOST.id, "object_ids": [ids[n] for n in names], "start_time": hour(a), "end_time": hour(b)}).items() if k != "checked_at"},
        at=lambda x: {k: v for k, v in x.items() if k != "checked_at"}).get("objects", [])}
    state = lambda got: {n: got.get(ids[n], {}).get("state") for n in (one, two, three) if ids[n] in got}  # noqa: E731
    with run.step("Helga (Mitglied), Vera", "PLAN-3", "13 check und search: frei, belegt ohne Namen, außerhalb des Rasters, erster ganz freier Tag") as (c, out):
        for person, start, end in (("Vera", 10, 11), ("Vera", 11, 13), ("Helga", 15, 16)):
            cli.do(person, "book", {"object_id": ids[one], "start_time": hour(start), "end_time": hour(end), "timezone": "Europe/Berlin", "title": f"Training {person}", "status": "approved"})
        got = seen(one, two, three)
        c.eq("Zustände", state(got), {one: "busy", two: "free", three: "free"})
        busy = [(ought.at(x["start_time"]), ought.at(x["end_time"])) for x in got[ids[one]]["busy"]]
        c.eq("zwei Buchungen laufen in eine zusammen", busy, ought.merged([(hour(10), hour(11)), (hour(11), hour(13))]))
        c.eq("Freigabe nötig", {n: got[ids[n]]["approval_required"] for n in (one, two, three)}, {one: False, two: False, three: True})
        c.eq("keine Person und kein Titel", [w for w in ("Training", world.PERSONS["Vera"].id, world.PERSONS["Vera"].member_id, "Stichbauer") if w in str(got)], [])
        late = seen(one, a=13, b=14)
        c.eq("danach frei, bis zur nächsten Buchung", (state(late), late[ids[one]]["next_busy_from"] and ought.at(late[ids[one]]["next_busy_from"])), ({one: "free"}, ought.at(hour(15))))
        find = lambda names, a="10:00", b="12:00", days=5: {"operation": "search", "object_ids": [ids[n] for n in names], "start_local": a, "end_local": b, "from_date": "%04d-%02d-%02d" % DAY, "days": days}  # noqa: E731
        for names, days, want in (((one, two), 5, {"date": "2027-05-04", "approval_required_any": False}), ((two, three), 5, {"date": "2027-05-03", "approval_required_any": True}), ((one,), 1, {"date": None})):
            c.eq(f"erster freier Tag für {', '.join(names)}, {days} Tage", cli.call("Helga", "free", find(names, days=days)).result, want)
        got = cli.call("Helga", "free", {"operation": "check", "object_ids": [ids[one]], "start_time": hour(17, 30), "end_time": hour(18, 30)}).result["objects"][0]
        c.eq("nicht zur vollen Stunde", (got["state"], got["rule"]["kind"]), ("outside_rules", "granularity"))
        cli.never(c, "länger als ein Tag", "Helga", "free", {"operation": "check", "object_ids": [ids[one]], "start_time": hour(10), "end_time": hour(11, day=1)}, ("INVALID_INPUT", "VALIDATION_FAILED"))

    blocks = lambda: ask("Hanna", "GET", f"/object-blocks/club/{HOST.id}")  # noqa: E731
    active = f"select b.reason, b.end_time is null as open from object_blocks b where b.object_id = '{ids[two]}' and lifted_at is null order by start_time"
    says = {"objekt": two, "gesperrt": True, "buchungen_bleiben": True, "sieht": "members"}
    with run.step("Hanna, Olaf, Helga", "PLAN-4", "11 create, list, lift: Sperre lehnt neue Buchungen ab, alte bleiben, zwei Sperren zugleich") as (c, out):
        rain = {"operation": "create", "object_id": ids[two], "reason": "rain", "start_time": hour(8)}
        cli.order(c, "Olaf", "block", rain, {**says, "ab": ought.clock(hour(8)), "bis": None, "grund": "Regen"}, touches="object.object_blocks", effect=db(active, {"reason": "rain", "open": True}))
        work = {**rain, "reason": "maintenance", "start_time": hour(9), "end_time": hour(18)}
        cli.order(c, "Hanna", "block", work, {**says, "ab": ought.clock(hour(9)), "bis": ought.clock(hour(18)), "grund": "Wartung"}, touches="object.object_blocks")
        cli.order(c, "Hanna", "block", {**rain, "object_id": ids[one], "end_time": hour(20)}, {**says, "objekt": one, "ab": ought.clock(hour(8)), "bis": ought.clock(hour(20)), "grund": "Regen"},
                  touches="object.object_blocks")
        cli.shows(c, "list als Mitglied", "Helga", "block", {"operation": "list"}, blocks())
        c.eq("drei Sperren, ohne die Person dahinter", (len(blocks()), [x for x in ("created_by", "lifted_by") if x in str(cli.call("Helga", "block", {"operation": "list"}).result)]), (3, []))
        c.eq("gesperrt geht vor belegt", state(seen(one, two, three)), {one: "blocked", two: "blocked", three: "free"})
        c.eq("Buchungen bleiben", len(cli.objects("Hanna", "GET", f"/object-reservations/object/{ids[one]}").body), 3)
        since = cli.place()
        cli.never(c, "neue Buchung in der Sperre", "Vera", "book", {"object_id": ids[two], "start_time": hour(10), "end_time": hour(11), "timezone": "Europe/Berlin", "title": "Trotzdem"},
                  ("CONFLICT", "VALIDATION_FAILED"))
        c.eq("die Buchung geht gar nicht erst hinaus (-176)", cli.writes(cli.asked(since)), [])
        cli.never(c, "Ende vor dem Beginn", "Hanna", "block", {**rain, "end_time": hour(7)}, ("INVALID_INPUT", "VALIDATION_FAILED"))

    with run.step("Hanna (Turnierleitung)", "PLAN-5", "11 lift: eine von zwei Sperren, dann die letzte; zweimal aufheben; danach wieder buchbar; Plan löschen") as (c, out):
        find = lambda name, reason: next(b["id"] for b in blocks() if b["object_id"] == ids[name] and b["reason"] == reason)  # noqa: E731
        rain, work = find(two, "rain"), find(two, "maintenance")
        free = {"objekt": two, "gesperrt": False}
        cli.order(c, "Hanna", "block", {"operation": "lift", "block_id": rain}, {**free, "grund": "Regen", "ab": ought.clock(hour(8)), "bis": None, "bleiben": 1}, touches="object.object_blocks",
                  effect=db(active, {"reason": "maintenance", "open": False}))
        c.eq("die Wartung sperrt weiter", state(seen(two)), {two: "blocked"})
        cli.order(c, "Hanna", "block", {"operation": "lift", "block_id": work}, {**free, "grund": "Wartung", "ab": ought.clock(hour(9)), "bis": ought.clock(hour(18)), "wieder_buchbar": True},
                  touches="object.object_blocks", effect=db(active))
        c.eq("wieder frei", state(seen(two)), {two: "free"})
        cli.never(c, "noch einmal aufheben", "Hanna", "block", {"operation": "lift", "block_id": work}, ("NOT_FOUND", "CONFLICT"), "Sperre")
        cli.do("Vera", "book", {"object_id": ids[two], "start_time": hour(10), "end_time": hour(11), "timezone": "Europe/Berlin", "title": "Jetzt aber"})
        cli.order(c, "Hanna", "plan", {"operation": "delete", "layout_id": lid, "version": now()["version"]}, {"löscht": PLAN, "anzahl": 3, "endgültig": True, "turniere_behalten": True},
                  touches="object.object_layouts")
        c.eq("Objekte, Buchungen und Sperren bleiben", [len(cli.objects("Hanna", "GET", p).body) for p in (f"/object-reservations/object/{ids[one]}", f"/object-reservations/object/{ids[two]}")] + [len(blocks())], [3, 1, 1])
        cli.never(c, "gelöschter Plan", "Hanna", "plan", {"operation": "show", "layout_id": lid}, "NOT_FOUND", "gibt es beim eigenen Verein nicht")

    changed = ("CONFIRMATION_MISMATCH", "CONFLICT")
    with run.step("Hanna, Olaf (Platzwart Tennis)", "PLAN-6", "11 create und lift: die Bestätigung gilt nur für das, was die Vorschau nannte; eine zweite Sperre fällt dazwischen weg, das Objekt heißt dazwischen anders") as (c, out):
        rain = next(b["id"] for b in blocks() if b["object_id"] == ids[one])
        work = cli.do("Hanna", "block", {"operation": "create", "object_id": ids[one], "reason": "maintenance", "start_time": hour(9), "end_time": hour(18)})["id"]
        lift = lambda block: {"operation": "lift", "block_id": block}  # noqa: E731
        cli.never(c, "die zweite Sperre dazwischen aufgehoben", "Hanna", "block", lift(rain), changed, between=lambda: cli.do("Olaf", "block", lift(work)))
        c.eq("die erste sperrt weiter", state(seen(one)), {one: "blocked"})
        close = {"operation": "create", "object_id": ids[two], "reason": "damage", "start_time": hour(8)}
        cli.never(c, "Objekt dazwischen umbenannt", "Hanna", "block", close, changed, between=lambda: cli.do("Hanna", "cai.object.04.update", {"object_id": ids[two], "changes": {"name": "Sandplatz Süd"}}))
        cli.order(c, "Hanna", "block", lift(rain), {"objekt": one, "gesperrt": False, "grund": "Regen", "ab": ought.clock(hour(8)), "bis": ought.clock(hour(20)), "wieder_buchbar": True}, touches="object.object_blocks")
        c.eq("keine Sperre mehr", len(blocks()), 0)
