"""AUS: a public call. What the preview calls public, against what a visitor without a sign-in reads afterwards."""
from __future__ import annotations

import expected as exp
from adults import visit
from cli import rid
from expected import CHG, TEAM
from sim import day
from way import berlin
from world import B, HOST, OTHER

TITLE = "Lindenauer Offener Cup"


def shown(page: dict) -> dict:
    """The public page in the words of the preview."""
    t, places = page["tournament"], page["places"]
    return {"beginn": berlin(t["starts_at"]), "ort": t["venue"], "sport": {"football": "Fußball"}[t["sport"]], "klasse": t["age_key"], "meldeschluss": berlin(t["closes_at"]),
            "startgeld": "ohne Angabe" if t["entry_fee"] is None else f"{t['entry_fee']} €", "kader": [str(t["roster_min"] or "offen"), str(t["roster_max"] or "offen")],
            "plätze": "ohne Grenze" if places["max"] is None else f"{places['free']} von {places['max']} frei", "warteliste": page["waitlist_open"],
            "gastgeber": page["host"]["name"], "stadt": page["host"]["city"]}


def open_call(sim) -> str:
    run, book, cli = sim.run, sim.ledger, sim.cli
    head = {"gegenstand": TITLE}
    t = cli.do("Hanna", "03", {"operation": "create", "title": TITLE, "preset": "fussball_turnier", "starts_at": day(50), "venue": "Waldstadion"})["id"]
    path = f"/v2/tournaments/{t}/clubs"
    link = lambda: visit(sim, f"/v2/public/tournaments/{t}/call")  # noqa: E731
    settings = lambda **more: {"operation": "settings_set", "tournament_id": t, "expected_version": sim.host("GET", f"{path}/settings").body["version"], **more}  # noqa: E731
    preview = {"operation": "call_preview", "tournament_id": t}
    public = {"beginn": berlin(day(50)), "ort": "Waldstadion", "sport": "Fußball", "klasse": "U11", "meldeschluss": berlin(day(25, 18)), "startgeld": "ohne Angabe", "kader": ["6", "15"],
              "plätze": "2 von 2 frei", "warteliste": False, "gastgeber": HOST.name, "stadt": HOST.city}

    with run.step("Hanna (Turnierleitung)", "AUS-1", "17 call_preview und settings_set: was fehlt, dann ausschreiben; die Vorschau zeigt Feld für Feld die öffentliche Seite") as (c, out):
        got = cli.read(c, "call_preview, unvollständig", "Hanna", "17", preview, sim.host("GET", f"{path}/call").body)
        c.eq("fehlt", sorted(got.get("missing", [])), ["age_class", "registration.closes_at"])
        cli.refused(c, "ausschreiben ohne Altersklasse", "Hanna", "17", settings(access="open"), "CONFLICT", "die Altersklasse", "cai.turnier.03.tournament")
        cli.do("Hanna", "03", {"operation": "update", "tournament_id": t, "changes": {"age_key": "U11"}})
        now = sim.host("GET", f"/v2/tournaments/{t}").body["version"]
        cli.do("Hanna", "11", {"operation": "configure", "tournament_id": t, "expected_version": now, "max_entries": 2, "closes_at": day(25, 18)})
        cli.read(c, "call_preview", "Hanna", "17", preview, sim.host("GET", f"{path}/call").body)
        c.answer("vor dem Ausschreiben ist nichts öffentlich", link(), 404, "not_found")
        cli.order(c, "Hanna", "17", settings(access="both", roster_min=6, roster_max=15),
                  {**head, "zugang": "both", "kadergröße": ["6", "15"], "ausschreibung": "offen", "zeigt": public, "vereine_öffentlich": []})
        page = link()
        c.answer("öffentliche Seite", page, 200)
        c.eq("Feld für Feld wie die Vorschau", shown(page.body), public)
        c.eq("Vereine", page.body["clubs"], [])

    lists = "/v2/public/tournament-calls"
    with run.step("Udo (SG Wiesental)", "AUS-2", "18 calls: Liste, Umkreis, einzelne Ausschreibung, Entfernung mit Quelle") as (c, out):
        for what, order, query in (("Liste", {"sport": "football"}, {"sport": "football"}),
                                   ("Umkreis 60 km", {"sport": "football", "postal_code": "93047", "radius_km": 60, "sort": "distance"},
                                    {"sport": "football", "postal_code": "93047", "radius_km": 60, "sort": "distance"}),
                                   ("ein Gastgeber", {"host_club_id": HOST.id}, {"club_id": HOST.id})):
            found = cli.read(c, what, "Udo", "18", {"operation": "calls", **order}, visit(sim, lists, **query).body, at=lambda x: {k: v for k, v in x.items() if k != "distance_source"})
            c.eq(f"{what}: das Turnier steht da", [x["tournament"]["title"] for x in found.get("calls", []) if x["tournament"]["id"] == t], [TITLE])
            c.eq(f"{what}: Quelle genannt", "GeoNames" in str(found.get("distance_source")), "postal_code" in order)
        far = exp.distance(HOST.postal_code, B.postal_code)
        one = cli.read(c, "eine Ausschreibung", "Udo", "18", {"operation": "calls", "tournament_id": t, "postal_code": "93047"},
                       visit(sim, f"/v2/public/tournaments/{t}/call", postal_code="93047").body, at=lambda x: {k: v for k, v in x.items() if k != "distance_source"})
        c.ok("Entfernung nachgerechnet", abs(one["distance_km"] - far) <= 5, [one["distance_km"], round(far, 1)])

    def report(person: str, key: str) -> dict:
        return {"operation": "report", "tournament_id": t, "team_season_id": sim.stock[key]["season"], "request_id": rid(), "roster": sim.squad(key), "notice": 1}

    with run.step("Udo, Hanna", "AUS-3", "18 report ohne Einladung; 17 confirm macht den Verein öffentlich, settings_set nennt ihn") as (c, out):
        name = f"{OTHER.name} U11"
        says = {**head, "von": HOST.name, "an": [(HOST.name, "comvenio")], "name_öffentlich": name, "personen": 7, "kader_öffentlich": None, "hinweistext": 1}
        done = cli.order(c, "Udo", "18", report("Udo", "u11-other"), {**says, "status": "submitted"}, tells=lambda book: book.answer("submitted", TITLE, OTHER.name, name),
                         effect={f"select source, status from t2_club_invitation where tournament_id = '{t}'": [{"source": "call", "status": "accepted"}]})
        team = done.result["ids"][0]
        c.eq("gemeldet, noch nicht öffentlich", link().body["clubs"], [])
        cli.order(c, "Hanna", "17", {"operation": "confirm", "team_id": team, "expected_version": sim.team(team)["version"]},
                  {"gegenstand": "Talflitzer", "verein": OTHER.name, "status": "confirmed", "an": [(OTHER.name, "")], "name_öffentlich": name, "kader_öffentlich": None},
                  tells=lambda book: book.notice(TEAM, "confirmed", OTHER, TITLE, ["Udo"], team=name))
        c.eq("bestätigt: Verein öffentlich", link().body["clubs"], [{"name": OTHER.name, "logo_url": OTHER.logo, "teams": [name]}])
        cli.order(c, "Hanna", "17", settings(teams_per_club=3), {**head, "je_verein": 3, "ausschreibung": "offen", "zeigt": {**public, "plätze": "1 von 2 frei"}, "vereine_öffentlich": [(OTHER.name, name)]})
        c.eq("Feld für Feld wie die Vorschau", shown(link().body), {**public, "plätze": "1 von 2 frei"})

    with run.step("Hanna, Finn, Ulla", "AUS-4", "Ausschreibung ruht und endet; ungeprüfter Verein; ohne Einladung und Ausschreibung kein Zugang") as (c, out):
        cli.do("Hanna", "03", {"operation": "update", "tournament_id": t, "expected_version": sim.host("GET", f"/v2/tournaments/{t}").body["version"], "changes": {"registration": {"closes_at": None}}})
        c.answer("ruht: Seite", link(), 404, "not_found")
        cli.order(c, "Hanna", "17", settings(teams_per_club=2), {**head, "je_verein": 2, "ausschreibung": "ruht"})
        cli.do("Hanna", "03", {"operation": "update", "tournament_id": t, "expected_version": sim.host("GET", f"/v2/tournaments/{t}").body["version"], "changes": {"registration": {"closes_at": day(25, 18)}}})
        c.answer("läuft wieder", link(), 200)
        cli.order(c, "Hanna", "17", settings(access="invited"), {**head, "zugang": "invited", "ausschreibung": "endet"})
        c.answer("Seite danach", link(), 404, "not_found")
        cli.refused(c, "Finn sieht das Turnier nicht mehr", "Finn", "18", {"operation": "show", "tournament_id": t}, "NOT_FOUND")
        own = cli.do("Ulla", "03", {"operation": "create", "title": "Wieselburger Cup", "preset": "fussball_turnier", "starts_at": day(50), "venue": "Dorfplatz"})["id"]
        cli.do("Ulla", "03", {"operation": "update", "tournament_id": own, "changes": {"age_key": "U11"}})
        cli.do("Ulla", "11", {"operation": "configure", "tournament_id": own, "expected_version": 2, "max_entries": 8, "closes_at": day(25, 18)})
        cli.refused(c, "ungeprüfter Verein schreibt aus", "Ulla", "17", {"operation": "settings_set", "tournament_id": own, "expected_version": 1, "access": "open"}, "CONFLICT", "noch nicht geprüft")
        now = sim.host("GET", f"/v2/tournaments/{t}").body["version"]
        cli.order(c, "Hanna", "03", {"operation": "delete", "tournament_id": t}, {**head, "ende": "löschen", "je_nach_stand": [OTHER.name]},
                  tells=lambda book: book.notice(CHG, "cancelled", OTHER, TITLE, exp.team_managers(OTHER)))
        out["version"] = now
    return t
