"""GAST: the two reading commands of turnier-vereine v1.3: the clubs of the last edition, and a roster everybody may read.
What a person reads over the CLI is what a visitor without a sign-in finds on the public page, never more."""
from __future__ import annotations

import time

import cli as commands
import ought
import stage
from adults import visit
from cli import rid
from world import A, B, MAIL_CLUB

LAST, NEXT = "Lindenauer Herbstcup", "Lindenauer Herbstcup, die nächste"
CLOSED = "Dieser Kader ist nicht öffentlich"


def rosters(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    t = ""
    ids: dict[str, str] = {}
    sim.released = {n.split(" ", 1)[1] for key, hidden, captain in (("herren-a", (2,), "Karl"), ("ue40-b", (), 0))  # what closing.py may find with everybody
                    for at, n in enumerate(p["name"] for p in sim.squad_names(key, None, captain)) if at not in hidden}
    settings = lambda **more: {"operation": "settings_set", "tournament_id": t, "expected_version": cli.ask("Hanna", f"/v2/tournaments/{t}/clubs/settings")["version"], **more}  # noqa: E731
    mine = lambda key, operation, **more: {"operation": operation, "team_id": ids[key], "expected_version": sim.team(ids[key])["version"], **more}  # noqa: E731
    roster = lambda key: {"operation": "public_roster", "tournament_id": t, "team_id": ids.get(key, key)}  # noqa: E731
    names = lambda key, hidden=(), captain=0: [p["name"] for at, p in enumerate(sim.squad_names(key, None, captain)) if at not in hidden]  # noqa: E731

    def quiet() -> None:
        """The clubs hear of an invitation in the background; a refusal is measured only when nothing is under way."""
        still, end = None, time.monotonic() + 90
        while time.monotonic() < end:
            now = (rows("select count(*) as n from t2_club_message where state = 'open'")[0]["n"], commands.sent())
            if now[0] == 0 and now == still:
                return
            still = now
            time.sleep(2)

    def edition(title: str, starts: str, more: dict) -> str:
        made = cli.do("Hanna", "03", {"operation": "create", "title": title, "preset": "fussball_liga", "starts_at": starts, "venue": "Waldstadion", **more})["id"]
        change = lambda **changes: cli.do("Hanna", "03", {"operation": "update", "tournament_id": made, "changes": changes})  # noqa: E731
        change(age_key="ADULT", confirm_adults=True)
        change(public_names="names", names_informed=True)
        for operation, body in (("configure", {"max_entries": 8, "closes_at": ought.berlin(int(starts[:4]), 8, 20, 18)}), ("update", {"changes": {"visibility": "public"}})):
            cli.do("Hanna", "11" if operation == "configure" else "03", {"operation": operation, "tournament_id": made, "expected_version": cli.edition(made)["version"], **body})
        return made

    sid = stage.series(sim, "Lindenauer Herbstcups", "football")
    line = {"series_id": sid, "track_id": stage.line(sim, sid, "Herbstcup", 1, 10)}
    with run.step("Hanna (Turnierleitung), Heiko (prüft Meldungen), Karl, Gustav, Berta", "GAST-1", "17 previous: die Vereine der letzten Ausgabe derselben Linie mit der Zahl ihrer Mannschaften, ohne Adressen; wer schon wieder eingeladen ist") as (c, out):
        t = edition(LAST, ought.berlin(2027, 10, 2, 10), line)
        previous = lambda person="Hanna": cli.shows(c, f"previous als {person}", person, "17", {"operation": "previous", "tournament_id": t}, cli.ask(person, f"/v2/tournaments/{t}/clubs/previous"))  # noqa: E731
        c.eq("vor der ersten Ausgabe gibt es keine", previous(), {"tournament": None, "clubs": []})
        cli.do("Hanna", "17", settings(access="invited", roster_public=True, teams_per_club=None))
        cli.do("Hanna", "17", {"operation": "invite", "tournament_id": t, "request_id": rid(), "clubs": [{"club_id": A.id}, {"club_id": B.id}, MAIL_CLUB]})
        for person, key, squad, more in (("Karl", "herren-a", sim.squad("herren-a", None, "Karl", (2,)), {"roster_public_ok": True}),
                                         ("Gustav", "a-jugend", sim.squad("a-jugend"), {"roster_public_ok": True}), ("Berta", "ue40-b", sim.squad("ue40-b"), {})):
            ids[key] = cli.do(person, "18", {"operation": "report", "tournament_id": t, "team_season_id": sim.stock[key]["season"], "request_id": rid(), "roster": squad, "notice": 1, **more})["ids"][0]
            cli.do("Hanna", "17", mine(key, "confirm"))
        planned = {"operation": "create", "title": NEXT, "preset": "fussball_liga", "starts_at": ought.berlin(2028, 10, 7, 10), **line}
        quiet()  # the messages about the confirmed teams are still on their way
        cli.never(c, "eine zweite geplante Ausgabe derselben Linie", "Hanna", "03", planned, "CONFLICT", "schon eine geplante Ausgabe")
        for step in ({"operation": "open"}, {"operation": "start", "seed": 18}):
            cli.do("Hanna", "05", {**step, "tournament_id": t})
        first, t = t, edition(NEXT, ought.berlin(2028, 10, 7, 10), line)
        club = lambda name, cid, status, teams, invited=False: {"club_id": cid, "name": name, "status": status, "teams": teams, "invited": invited}  # noqa: E731
        listed = lambda got: sorted(({k: v for k, v in x.items() if k != "logo_url"} for x in got["clubs"]), key=lambda x: x["name"])  # noqa: E731
        want = sorted([club(A.name, A.id, "accepted", 2), club(B.name, B.id, "accepted", 1), club(MAIL_CLUB["name"], None, "invited", 0)], key=lambda x: x["name"])
        for person in ("Hanna", "Heiko"):
            got = previous(person)
            c.eq(f"{person}: Ausgabe und Vereine", (got["tournament"]["id"], got["tournament"]["title"], listed(got)), (first, LAST, want))
        cli.do("Hanna", "17", settings(access="invited", roster_public=True, teams_per_club=None))
        cli.do("Hanna", "17", {"operation": "invite", "tournament_id": t, "request_id": rid(), "clubs": [{"club_id": A.id}]})
        c.eq("schon wieder eingeladen", {x["name"]: x["invited"] for x in previous()["clubs"]}, {A.name: True, B.name: False, MAIL_CLUB["name"]: False})
        said = cli.call("Hanna", "17", {"operation": "previous", "tournament_id": t}).out
        c.eq("keine Adresse, kein Ansprechpartner, kein Kader", [w for w in ("@", MAIL_CLUB["contact_name"], *names("ue40-b")) if w in said], [])
        t = first
        quiet()

    public = lambda key: visit(sim, f"/v2/public/tournaments/{t}/club-teams/{ids[key]}/roster")  # noqa: E731
    seen = lambda key, person: cli.shows(c, f"{person}: Kader", person, "18", roster(key), public(key).body)  # noqa: E731
    with run.step("Helga (Mitglied), Udo (anderer Verein), Vera", "GAST-2", "18 public_roster: freigegebener Kader bei Erwachsenen, genau wie auf der öffentlichen Seite; die verborgene Person nur als Zahl") as (c, out):
        for person in ("Helga", "Udo", "Vera"):
            got = seen("herren-a", person)
            c.eq(f"{person}: Namen", ([p["name"] for p in got["roster"]], got["hidden"]), (names("herren-a", (2,), "Karl"), 1))
        hidden = names("herren-a", (), "Karl")[2]
        c.eq("die verborgene Person steht nirgends", hidden in cli.call("Helga", "18", roster("herren-a")).out, False)

    with run.step("Helga (Mitglied), Berta (FC Dachsbau)", "GAST-3", "18 public_roster: nicht freigegeben klingt wie nie da gewesen; mit der Freigabe des Vereins erscheint er") as (c, out):
        first = cli.never(c, "nicht freigegeben", "Helga", "18", roster("ue40-b"), "NOT_FOUND", CLOSED)
        again = cli.never(c, "eine Mannschaft, die es nicht gibt", "Helga", "18", roster(rid()), "NOT_FOUND", CLOSED)
        c.eq("beides klingt gleich", first.said, again.said)
        c.eq("auch die öffentliche Seite zeigt ihn nicht", public("ue40-b").status, 404)
        cli.do("Berta", "18", mine("ue40-b", "roster", roster_public_ok=True))
        c.eq("freigegeben", [p["name"] for p in seen("ue40-b", "Helga")["roster"]], names("ue40-b"))

    with run.step("Helga (Mitglied), Hanna", "GAST-4", "18 public_roster: eine Mannschaft unter U20 nie, auch nicht mit Freigabe des Vereins; für die Leitung auf diesem Weg genauso") as (c, out):
        c.ok("der Verein hat freigegeben und die Mannschaft ist bestätigt", (lambda x: x["roster_public_ok"] and x["status"] == "confirmed")(rows(f"select roster_public_ok, status from t2_club_team where id = '{ids['a-jugend']}'")[0]))
        for person in ("Helga", "Hanna"):
            got = cli.never(c, f"{person}: unter U20", person, "18", roster("a-jugend"), "NOT_FOUND", CLOSED)
            c.eq(f"{person}: kein Name", [n for n in names("a-jugend") if n in got.out + got.err], [])

    with run.step("Karl, Hanna, Helga", "GAST-5", "18 public_roster folgt jeder Änderung: verbergen, die Leitung nimmt alle Kader zurück und zeigt sie wieder") as (c, out):
        cli.do("Karl", "18", mine("herren-a", "hide", person=5))
        got = seen("herren-a", "Helga")
        c.eq("eine Person weniger", ([p["name"] for p in got["roster"]], got["hidden"]), (names("herren-a", (2, 5), "Karl"), 2))
        cli.do("Hanna", "17", settings(roster_public=False))
        quiet()
        cli.never(c, "Kader im Turnier ausgeschaltet", "Helga", "18", roster("herren-a"), "NOT_FOUND", CLOSED)
        cli.do("Hanna", "17", settings(roster_public=True))
        c.eq("wieder da", [p["name"] for p in seen("herren-a", "Helga")["roster"]], names("herren-a", (2, 5), "Karl"))
        quiet()
