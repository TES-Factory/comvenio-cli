"""PLAN, second part: a match of the older tournament area and its booking in the real object-service. One order decides both;
whoever changes the match alone, accepts an older proposal or switches the object off must not pull them apart."""
from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor

import desk
import environment as env
import ought
import stage
from calls import Caller, gateway
from venue import UPDATE, hour
from world import HOST

DAYS = 7  # behind the days of venue.py, on objects of its own
MARKER = "_resource_booking"  # what tells the service that a booking belongs to the tournament


def booked(sim) -> None:
    run, cli = sim.run, sim.cli
    east, west, middle = "Rasenplatz Ost", "Rasenplatz West", "Rasenplatz Mitte"
    ids: dict[str, str] = {}
    at = lambda h: hour(h, day=DAYS)  # noqa: E731
    window = lambda h: (ought.at(at(h)), ought.at(at(h + 1)))  # noqa: E731
    cup = None

    def reservation(b: str) -> dict:
        found = env.rows("object", f"select object_id, start_time, end_time, status, title, deleted_at is not null as gone from object_reservations where id = '{b}'")[0]
        return {**found, "start_time": ought.at(found["start_time"]), "end_time": ought.at(found["end_time"])}

    def book(match: str, name: str, h: int):
        return cup.send("Hanna", "POST", f"/matches/{match}/resource-booking", {"object_id": ids[name], "starts_at": at(h), "ends_at": at(h + 1), "create_reservation": True})

    def lies(c, what: str, match: str, name: str, h: int, status: tuple = ("requested", "approved")) -> str:
        """The match and its booking say the same place and time."""
        row = cup.row(match)
        there = reservation(row["reservation_id"])
        c.eq(f"{what}: Ort und Zeit im Spiel", (row["resource_target_id"], ought.at(row["scheduled_time"]), ought.at(row["scheduled_end_time"])), (ids[name], *window(h)))
        c.eq(f"{what}: Ort und Zeit in der Buchung", (there["object_id"], there["start_time"], there["end_time"], there["gone"]), (ids[name], *window(h), False))
        c.ok(f"{what}: die Buchung gilt", there["status"] in status, there)
        return row["reservation_id"]

    def refused(c, what: str, act, status: int, *words: str) -> None:
        """The service says no with this status, and no table of the four databases is different afterwards."""
        before = desk.prints()
        got = act()
        c.eq(f"{what}: Ablehnung", got.status, status) or c.bad[-1].update(antwort=repr(got))
        for word in words:
            c.ok(f"{what}: Antwort nennt „{word}“", word in str(got.code), got.code)
        c.eq(f"{what}: geschrieben", desk.changed(before, desk.prints()), [])

    with run.step("Hanna (Turnierleitung), Rosa (nur Ergebnisse), Vera", "PLAN-8", "alter Turnierbereich, PATCH /matches/{id} an einem gebuchten Spiel: andere Zeit, anderer Ort, auch nur in Worten, anderer Stand, fremde Buchung und eigener Buchungsmerker werden abgelehnt, ein Ergebnis geht weiter (B-2026-12-22-18-205)") as (c, out):
        for name in (east, west, middle):
            ids[name] = stage.court(sim, name, approval_required=name == middle)
        cup = stage.Older(sim, "Alte Platzrunde", rules_config={"default_scheduling": "self_scheduled_with_deadlines"})
        cup.enter("Vera", "Veit", "Wanda")
        cup.start()
        mine = cup.match("Vera", "Veit")
        c.eq("buchen", book(mine, east, 10).status, 200)
        first = lies(c, "gebucht", mine, east, 10)
        marker = cup.row(mine)["schedule_metadata"][MARKER]
        c.eq("der Merker nennt Spiel, Buchung und wer sie anlegte", (marker["match_id"], marker["reservation_id"], marker["ownership"]), (mine, first, "tournament_created"))
        foreign = cli.do("Vera", "book", {"object_id": ids[east], "start_time": at(15), "end_time": at(16), "timezone": "Europe/Berlin", "title": "Training Vera"})["reservation_id"]
        theirs = reservation(foreign)
        change = lambda person, **changes: lambda: cup.send(person, "PATCH", f"/matches/{mine}", {"notes": "nebenbei geändert", **changes})  # noqa: E731
        for person in ("Rosa", "Hanna"):
            for what, status, changes in (
                    ("andere Zeit", 409, {"scheduled_time": at(12), "scheduled_end_time": at(13)}), ("nur ein späteres Ende", 409, {"scheduled_end_time": at(12)}),
                    ("anderer Ort", 409, {"resource_target_type": "object", "resource_target_id": ids[west]}), ("fremde Buchung", 409, {"reservation_id": foreign}),
                    ("anderer Ortstext", 409, {"location": "Nebenplatz"}), ("anderer Stand der Planung", 409, {"schedule_status": "unscheduled"}),
                    ("Buchung herausnehmen", 409, {"reservation_id": None}), ("Merker auf die fremde Buchung", 400, {"schedule_metadata": {MARKER: {**marker, "reservation_id": foreign}}})):
                refused(c, f"{what} als {person}", change(person, **changes), status)
        c.eq("dieselbe Zeit und Buchung noch einmal, dazu eine Notiz", change("Rosa", scheduled_time=at(10), scheduled_end_time=at(11), reservation_id=first, schedule_metadata={"Hinweis": "Bälle mitbringen"})().status, 200)
        row = cup.row(mine)
        c.eq("Notiz und Hinweis stehen da, der Merker bleibt", (row["notes"], row["schedule_metadata"].get("Hinweis"), row["schedule_metadata"].get(MARKER)), ("nebenbei geändert", "Bälle mitbringen", marker))
        c.eq("unverändert gebucht", lies(c, "danach", mine, east, 10), first)
        c.eq("umbuchen", book(mine, west, 12).status, 200)
        second = lies(c, "umgebucht", mine, west, 12)
        c.eq("abgesagt ist die eigene Buchung, nicht die fremde", (reservation(first)["status"], reservation(foreign)), ("cancelled", theirs))
        got = cup.send("Rosa", "POST", f"/matches/{mine}/result", {"score": {"sets": [{"home": 6, "away": 2}, {"home": 6, "away": 3}]}, "score_home": 2, "score_away": 0, "winner_side_id": "home"})
        c.eq("Rosa trägt das Ergebnis ein", got.status, 200) or c.bad[-1].update(antwort=repr(got))
        row = cup.row(mine)
        c.eq("das Ergebnis steht da", (row["score_home"], row["score_away"], row["status"]), (2, 0, "completed"))
        c.eq("die Buchung ist dieselbe", lies(c, "nach dem Ergebnis", mine, west, 12), second)

    with run.step("Vera, Wanda, Hanna (Turnierleitung), Veit", "PLAN-9", "alter Turnierbereich, Terminvorschlag und Buchung: ein Vorschlag von vor der Buchung lässt sich nicht mehr annehmen, ein neuer nicht anlegen; ohne Buchung geht beides (B-2026-12-22-18-210)") as (c, out):
        propose = lambda person, match, h: lambda: cup.send(person, "POST", f"/matches/{match}/schedule/proposal", {"starts_at": at(h), "ends_at": at(h + 1), "location": "Platz am Bach"})  # noqa: E731
        accept = lambda person, match: lambda: cup.send(person, "POST", f"/matches/{match}/schedule/proposal/decision", {"decision": "accept"})  # noqa: E731
        mine, other = cup.match("Vera", "Wanda"), cup.match("Veit", "Wanda")
        for match, who in ((mine, "Vera"), (other, "Veit")):
            c.eq(f"{who} schlägt 9 Uhr vor", propose(who, match, 9)().status, 200)
        c.eq("Hanna bucht einen Platz, der eine Freigabe braucht", book(mine, middle, 14).status, 200)
        lies(c, "gebucht", mine, middle, 14, ("requested",))
        row = cup.row(mine)
        c.eq("der Vorschlag steht noch offen da", (row["schedule_status"], row["schedule_metadata"]["self_scheduling"]["state"]), ("proposed", "proposed"))
        refused(c, "Wanda nimmt den alten Vorschlag an", accept("Wanda", mine), 409)
        refused(c, "Vera schlägt neu vor", propose("Vera", mine, 17), 409)
        refused(c, "Wanda schlägt vor", propose("Wanda", mine, 17), 409)
        lies(c, "danach", mine, middle, 14, ("requested",))
        c.eq("ohne Buchung nimmt Wanda an", accept("Wanda", other)().status, 200)
        row = cup.row(other)
        c.eq("vereinbart ist, was Veit vorschlug", (row["schedule_status"], ought.at(row["scheduled_time"]), ought.at(row["scheduled_end_time"]), row["location"], row["reservation_id"]), ("agreed", *window(9), "Platz am Bach", None))

    with run.step("Hanna (Turnierleitung), Helga (Mitglied)", "PLAN-10", "abgeschaltetes Objekt: ein dort gebuchtes Spiel lässt sich umbuchen, die alte Buchung ist danach storniert; Titel und Zeit einer Buchung dort bleiben, wie sie sind (B-2026-12-22-18-207)") as (c, out):
        match = cup.match("Veit", "Wanda")
        c.eq("buchen", book(match, east, 18).status, 200)
        first = lies(c, "gebucht", match, east, 18)
        training = cli.do("Helga", "book", {"object_id": ids[east], "start_time": at(12), "end_time": at(13), "timezone": "Europe/Berlin", "title": "Training Helga"})["reservation_id"]
        was = reservation(training)
        cli.do("Hanna", "cai.object.04.update", {"object_id": ids[east], "changes": {"is_active": False}})
        c.eq("abgeschaltet", env.rows("object", f"select is_active from club_objects where id = '{ids[east]}'"), [{"is_active": False}])
        got = book(match, west, 18)
        c.eq("umbuchen auf einen anderen Platz", got.status, 200) or c.bad[-1].update(antwort=repr(got))
        second = lies(c, "umgebucht", match, west, 18)
        c.eq("eine neue Buchung, die alte ist storniert und nicht gelöscht", (second != first, reservation(first)["status"], reservation(first)["gone"]), (True, "cancelled", False))
        moved = lambda **changes: lambda: cli.objects("Helga", "PATCH", f"/object-reservations/{training}", {"club_id": HOST.id, "object_id": ids[east], **changes})  # noqa: E731
        refused(c, "neuer Titel dort", moved(title="Training mit Udo"), 400, "not active")
        refused(c, "neue Zeit dort", moved(start_time=at(13), end_time=at(14)), 400, "not active")
        for what, changes in (("neuer Titel", {"title": "Training mit Udo"}), ("neue Zeit", {"start_time": at(13), "end_time": at(14)})):
            cli.never(c, f"{what} über die CLI", "Helga", UPDATE, {"reservation_id": training, "object_id": ids[east], "timezone": "Europe/Berlin", "changes": changes}, ("CONFLICT", "VALIDATION_FAILED"))
        c.eq("Helgas Buchung ist, wie sie war", reservation(training), was)
        c.eq("absagen kann Helga sie", moved(status="cancelled")().status, 200)
        c.eq("abgesagt", reservation(training), {**was, "status": "cancelled"})

    with run.step("Hanna (Turnierleitung), zweimal zugleich", "PLAN-11", "alter Turnierbereich: während die Buchung beim object-service läuft, verschiebt jemand das Spiel; danach stehen Spiel und Buchung auf derselben Zeit (B-2026-12-22-18-214)") as (c, out):
        duel = stage.Older(sim, "Alte Platzrunde zu zweit")
        duel.enter("Vera", "Veit")
        duel.start()
        match = duel.match("Vera", "Veit")
        plan = lambda h: duel.send("Hanna", "PATCH", f"/matches/{match}", {"scheduled_time": at(h), "scheduled_end_time": at(h + 1)})  # noqa: E731
        c.eq("schon auf 14 Uhr gelegt, ohne Buchung", (plan(14).status, duel.row(match)["reservation_id"]), (200, None))
        log = env.LOGS / "gateway.jsonl"
        since = log.stat().st_size

        def under_way() -> bool:
            with log.open("rb") as file:
                file.seek(since)
                lines = file.read().decode("utf-8").split("\n")[:-1]
            return any(x["kind"] == "fault" and x["method"] == "POST" and x["path"].startswith("object/object-reservations") for x in map(json.loads, lines))

        second = Caller(sim.call.port, sim.call.prefix, sim.call.timeout)  # a connection of its own
        gateway(faults={"object": "slow:8"})  # held on its way, the order itself is not changed
        try:
            with ThreadPoolExecutor(1) as other:
                waiting = other.submit(second, "Hanna", "POST", f"/matches/{match}/resource-booking", {"object_id": ids[west], "starts_at": at(14), "ends_at": at(15), "create_reservation": True}, club_id=HOST.id)
                for _ in range(600):
                    if under_way() or waiting.done():
                        break
                    time.sleep(0.1)
                c.ok("die Buchung ist unterwegs", under_way() and not waiting.done())
                c.eq("inzwischen auf 16 Uhr verschoben", (plan(16).status, waiting.done(), ought.at(duel.row(match)["scheduled_time"])), (200, False, window(16)[0]))
                got = waiting.result()
        finally:
            gateway(faults={})
        c.eq("die Buchung kommt an", got.status, 200) or c.bad[-1].update(antwort=repr(got))
        row = duel.row(match)
        there = reservation(row["reservation_id"])
        c.eq("es gilt die Zeit der Buchung: im Spiel", (row["resource_target_id"], ought.at(row["scheduled_time"]), ought.at(row["scheduled_end_time"])), (ids[west], *window(14)))
        c.eq("und in der Buchung", (there["object_id"], there["start_time"], there["end_time"], there["status"], there["gone"]), (ids[west], *window(14), "approved", False))
        c.eq("danach ist das Spiel fest", plan(16).status, 409)
