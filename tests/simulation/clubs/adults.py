"""ERW: a tournament for adults. What a preview says about names of persons, against what a visitor without a sign-in
finds afterwards on the public page and its rosters."""
from __future__ import annotations

import itertools

import expected as exp
import world
from cli import rid
from expected import INV, TEAM
from sim import day
from world import A, B, HOST, TEAMS

TITLE = "Lindenauer Altherrentag"
NOBODY = {"kader_öffentlich": None}
VISITS = itertools.count()


def label(key: str) -> str:
    return exp.public_name(True, TEAMS[key].club.name, TEAMS[key].name, TEAMS[key].age_key, "ADULT")


def visit(sim, path: str, **query):
    """A call without a sign-in, each from another address: the service counts them per address and hour."""
    n = next(VISITS)
    return sim.call(None, "GET", path, headers={"X-Sim-Address": f"198.51.{100 + n // 250}.{n % 250 + 1}"}, **query)


def visitor(sim, t: str, ids: dict[str, str]) -> dict[str, list]:
    """Every name of a person a visitor can read, per team."""
    out = {}
    for key, team in ids.items():
        got = visit(sim, f"/v2/public/tournaments/{t}/club-teams/{team}/roster")
        if got.status == 200:
            out[key] = [p["name"] for p in got.body["roster"]]
    for path in (f"/v2/view/tournaments/{t}", f"/v2/public/tournaments/{t}/call"):
        if named := [n for n in world.SURNAMES if n in visit(sim, path).text]:
            out[path] = named
    return out


def adults(sim) -> str:
    run, book, cli = sim.run, sim.ledger, sim.cli
    head, ids = {"gegenstand": TITLE}, {}
    t = cli.do("Hanna", "03", {"operation": "create", "title": TITLE, "preset": "fussball_turnier", "starts_at": day(70), "venue": "Waldstadion"})["id"]
    row = lambda what: f"select {what} from t2_tournament where id = '{t}'"  # noqa: E731
    settings = lambda **more: {"operation": "settings_set", "tournament_id": t, "expected_version": sim.host("GET", f"/v2/tournaments/{t}/clubs/settings").body["version"], **more}  # noqa: E731
    subject = lambda key: {"gegenstand": TEAMS[key].name, "verein": TEAMS[key].club.name}  # noqa: E731
    mine = lambda key, op, **more: {"operation": op, "team_id": ids[key], "expected_version": sim.team(ids[key])["version"], **more}  # noqa: E731
    names = lambda key, hidden=(), captain=0: [p["name"] for at, p in enumerate(sim.squad_names(key, None, captain)) if at not in hidden]  # noqa: E731
    seen = lambda c, what, want: c.eq(f"{what}: Namen auf der öffentlichen Seite", visitor(sim, t, ids), want)  # noqa: E731

    with run.step("Hanna (Turnierleitung)", "ERW-1", "03 update: Erwachsene nur mit Bestätigung, Namen freigeben; 17 settings_set: Kader zeigen, ohne Prüfung") as (c, out):
        adult = lambda **more: {"operation": "update", "tournament_id": t, "changes": {"age_key": "ADULT", **more}}  # noqa: E731
        cli.refused(c, "ohne confirm_adults", "Hanna", "03", adult(), "CONFLICT", "confirm_adults")
        cli.order(c, "Hanna", "03", adult(confirm_adults=True), {"klasse": ["offen", "Erwachsene"], "für_wen": "Erwachsene", "nur_erwachsene": True, "namen_neu": True},
                  effect={row("age_key, age_class"): [{"age_key": "ADULT", "age_class": "adults"}]})
        cli.refused(c, "Kader zeigen ohne Namen", "Hanna", "17", settings(roster_public=True), "CONFLICT", "Kader dürfen nur öffentlich sein", at_confirm=True)
        cli.do("Hanna", "03", {"operation": "update", "tournament_id": t, "changes": {"public_names": "names", "names_informed": True}})
        now = sim.host("GET", f"/v2/tournaments/{t}").body["version"]
        cli.do("Hanna", "11", {"operation": "configure", "tournament_id": t, "expected_version": now, "max_entries": 4, "closes_at": day(40, 18)})
        cli.do("Hanna", "03", {"operation": "update", "tournament_id": t, "expected_version": now + 1, "changes": {"visibility": "public"}})
        cli.order(c, "Hanna", "17", settings(access="invited", roster_public=True, teams_per_club=None), {**head, "zugang": "invited", "je_verein": None, "kader_schalter": True},
                  effect={row("roster_public, teams_per_club"): [{"roster_public": True, "teams_per_club": None}]})
        cli.do("Hanna", "17", {"operation": "invite", "tournament_id": t, "request_id": rid(), "clubs": [{"club_id": A.id}, {"club_id": B.id}]})
        for guest in (A, B):
            book.notice(INV, "invited", guest, TITLE, exp.team_managers(guest))
        book.settle(c)

    from_host = {**head, "von": HOST.name, "an": [(HOST.name, "comvenio")], "hinweistext": 1}
    report = lambda key, roster, **more: {"operation": "report", "tournament_id": t, "team_season_id": sim.stock[key]["season"], "request_id": rid(), "roster": roster, "notice": 1, **more}  # noqa: E731
    with run.step("Karl (Kapitän), Gustav, Berta, Hanna", "ERW-2", "18 report und 17 confirm: freigegebener Kader erst mit der Bestätigung öffentlich, unter U20 nie") as (c, out):
        for person, key, roster, says, more in (
                ("Karl", "herren-a", sim.squad("herren-a", None, "Karl", (2,)), {"kader_öffentlich": "ab der Bestätigung", "wenn_kader": True}, {"roster_public_ok": True}),
                ("Gustav", "a-jugend", sim.squad("a-jugend"), {"kader_öffentlich": "ab der Bestätigung", "wenn_kader": True}, {"roster_public_ok": True}),
                ("Berta", "ue40-b", sim.squad("ue40-b"), NOBODY, {})):
            done = cli.order(c, person, "18", report(key, roster, **more), {**from_host, "status": "submitted", "name_öffentlich": label(key), "personen": len(roster), **says},
                             tells=lambda book: book.answer("submitted", TITLE, TEAMS[key].club.name, label(key)))  # noqa: B023
            ids[key] = done.result["ids"][0]
        seen(c, "gemeldet", {})
        for key, person, says, public in (("herren-a", "Karl", {"kader_öffentlich": "sofort", "wenn_kader": True}, {"herren-a": names("herren-a", (2,), "Karl")}),
                                          ("a-jugend", "Gustav", NOBODY, {}), ("ue40-b", "Berta", NOBODY, {})):
            cli.order(c, "Hanna", "17", mine(key, "confirm"), {**subject(key), "status": "confirmed", "an": [(TEAMS[key].club.name, "")], "name_öffentlich": label(key), **says},
                      tells=lambda book: book.notice(TEAM, "confirmed", TEAMS[key].club, TITLE, [person], team=label(key)))  # noqa: B023
            seen(c, f"{key} bestätigt", {"herren-a": names("herren-a", (2,), "Karl"), **public})

    with run.step("Karl, Hanna, Berta", "ERW-3", "17 und 18 hide, 18 roster: verbergen, zurücknehmen, freigeben; die Seite folgt der Vorschau") as (c, out):
        cli.order(c, "Karl", "18", mine("herren-a", "hide", person=5), {**subject("herren-a"), "verbirgt": 5, "personen": 15, "nummer": 6})
        seen(c, "Karl verbirgt", {"herren-a": names("herren-a", (2, 5), "Karl")})
        cli.order(c, "Hanna", "17", mine("herren-a", "hide", person=6), {**subject("herren-a"), "verbirgt": 6, "personen": 15, "nummer": 7})
        seen(c, "die Leitung verbirgt", {"herren-a": names("herren-a", (2, 5, 6), "Karl")})
        cli.order(c, "Karl", "18", mine("herren-a", "hide", person=6), {**subject("herren-a"), "verbirgt": 6, "personen": 15, "nummer": 7, "schon": True})
        cli.order(c, "Karl", "18", mine("herren-a", "roster", roster_public_ok=False), {**subject("herren-a"), "freigabe": False})
        seen(c, "der Verein nimmt die Freigabe zurück", {})
        cli.refused(c, "die Leitung gibt für den Verein frei", "Hanna", "17", mine("herren-a", "roster", roster_public_ok=True), "CONFLICT", "entscheidet der Verein selbst", at_confirm=True)
        cli.order(c, "Berta", "18", mine("ue40-b", "roster", roster_public_ok=True), {**subject("ue40-b"), "kader_öffentlich": "sofort", "wenn_kader": True})
        seen(c, "FC Dachsbau gibt frei", {"ue40-b": names("ue40-b")})
        smaller = sim.squad("ue40-b", 7)
        cli.order(c, "Berta", "18", mine("ue40-b", "roster", roster=smaller, notice=1),
                  {**subject("ue40-b"), "personen": 7, "bisher": 8, "freigabe": "bleibt", "neue": "öffentlich", "kader_öffentlich": "sofort", "wenn_kader": True, "hinweistext": 1})
        seen(c, "kleinerer Kader, Freigabe bleibt", {"ue40-b": names("ue40-b")[:7]})

    typed = [{"name": p["name"], "number": p["number"], "captain": p["captain"]} for p in sim.squad_names("ue40-b", 7)] + [{"name": "Theo Mailkindelt", "number": 77}]
    with run.step("Hanna (Turnierleitung)", "ERW-4", "17 roster, add_team: wen die Leitung nachträgt, bleibt verborgen; eigene Mannschaft mit und ohne Kader") as (c, out):
        cli.order(c, "Hanna", "17", mine("ue40-b", "roster", roster=typed, notice=1),
                  {**subject("ue40-b"), "personen": 8, "bisher": 7, "freigabe": "bleibt", "neue": "verborgen", "kader_öffentlich": "sofort", "wenn_kader": True, "hinweistext": 1})
        seen(c, "von der Leitung nachgetragen", {"ue40-b": names("ue40-b")[:7]})
        add = lambda **more: {"operation": "add_team", "tournament_id": t, "request_id": rid(), "notice": 1, **more}  # noqa: E731
        done = cli.order(c, "Hanna", "17", add(team_season_id=sim.stock["herren-host"]["season"], roster=sim.squad("herren-host", None, 0, (3,)), roster_public_ok=True),
                         {**head, "für": None, "status": "confirmed", "name_öffentlich": label("herren-host"), "personen": 11, "kader_öffentlich": "sofort", "hinweistext": 1})
        ids["herren-host"] = done.result["ids"][0]
        seen(c, "eigene Mannschaft", {"ue40-b": names("ue40-b")[:7], "herren-host": names("herren-host", (3,))})
        cli.order(c, "Hanna", "17", mine("herren-host", "roster", roster=[], notice=1), {**subject("herren-host"), "personen": 0, "bisher": 11})
        seen(c, "Kader geleert", {"ue40-b": names("ue40-b")[:7]})
        done = cli.order(c, "Hanna", "17", add(club={"name": "ESV Kegelbach"}, team_name="Reserve", age_key="U17", waitlist=True, roster_public_ok=True,
                                               roster=[{"name": "Jona Mailkindelj", "number": 1, "captain": True}]),
                         {**head, "für": "ESV Kegelbach", "status": "waitlist", "name_öffentlich": "ESV Kegelbach U17", "personen": 1, "hinweise": ["Kader zu klein"], "hinweistext": 1, **NOBODY})
        ids["kegelbach"] = done.result["ids"][0]

    with run.step("Hanna (Turnierleitung)", "ERW-5", "17 settings_set, 18 report, 03 update: Kader für alle zurücknehmen und wieder zeigen, ohne Prüfung melden, Altersklasse ändern") as (c, out):
        cli.order(c, "Hanna", "17", settings(roster_public=False), {**head, "kader_schalter": False})
        seen(c, "Kader nicht öffentlich", {})
        cli.order(c, "Hanna", "17", settings(roster_public=True, confirm=False), {**head, "prüfung": False, "kader_öffentlich": "sofort", "kader_schalter": True})
        seen(c, "wieder öffentlich", {"ue40-b": names("ue40-b")[:7]})
        cli.order(c, "Hanna", "17", mine("kegelbach", "withdraw"), {"gegenstand": "Reserve", "verein": "ESV Kegelbach", "status": "withdrawn", "gelöscht": 1, "rückt_nach": True})
        cli.order(c, "Hanna", "17", mine("a-jugend", "withdraw"), {**subject("a-jugend"), "status": "withdrawn", "an": [(A.name, "")], "wenn_selbst": True, "gelöscht": 11, "rückt_nach": True},
                  tells=lambda book: book.notice(TEAM, "withdrawn", A, TITLE, ["Gustav"], team=label("a-jugend")))
        done = cli.order(c, "Bodo", "18", report("herren-b", sim.squad("herren-b"), roster_public_ok=True),
                         {**from_host, "status": "confirmed", "name_öffentlich": label("herren-b"), "personen": 13, "kader_öffentlich": "sofort", "wenn_kader": True},
                         tells=lambda book: (book.answer("submitted", TITLE, B.name, label("herren-b")), book.notice(TEAM, "confirmed", B, TITLE, ["Bodo"], team=label("herren-b"))))
        ids["herren-b"] = done.result["ids"][0]
        seen(c, "ohne Prüfung sofort bestätigt und öffentlich", {"ue40-b": names("ue40-b")[:7], "herren-b": names("herren-b")})
        cli.refused(c, "Jugend, obwohl Erwachsene gemeldet sind", "Hanna", "03", {"operation": "update", "tournament_id": t, "changes": {"age_key": "U23"}}, "CONFLICT",
                    "passt mindestens eine gemeldete Mannschaft nicht", at_confirm=True)
        for key in ("ue40-b", "herren-b", "herren-host"):
            cli.do("Hanna", "17", mine(key, "withdraw"))
        for person, key in (("Berta", "ue40-b"), ("Bodo", "herren-b")):
            book.notice(TEAM, "withdrawn", B, TITLE, [person], team=label(key))
        cli.do("Karl", "18", mine("herren-a", "withdraw"))
        book.answer("withdrawn", TITLE, A.name, label("herren-a"))
        book.settle(c)
        cli.order(c, "Hanna", "03", {"operation": "update", "tournament_id": t, "changes": {"age_key": "U23"}},
                  {"klasse": ["Erwachsene", "U23"], "für_wen": "Jugend", "namen_neu": True, **NOBODY}, effect={row("age_class, roster_public"): [{"age_class": "youth", "roster_public": False}]})
        cli.order(c, "Hanna", "03", {"operation": "update", "tournament_id": t, "changes": {"age_key": None}}, {"klasse": ["U23", None], "für_wen": "Jugend"},
                  effect={row("age_key, age_class"): [{"age_key": None, "age_class": "youth"}]})
    return t
