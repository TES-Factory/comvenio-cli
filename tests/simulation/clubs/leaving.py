"""AUSL: clubs that go while their teams are still in. Contract section 5: declining withdraws what waits, taking a club back
does the same and leaves confirmed teams in, and a club taken back cannot come in again by itself. Then the teams the
management enters for others."""
from __future__ import annotations

import expected as exp
from cli import rid
from expected import INV, TEAM
from sim import day
from world import A, B, HOST, OTHER, TEAMS

TITLE = "Lindenauer Abschiedscup"
YOUTH = {"kader_öffentlich": None}


def leaving(sim) -> None:
    run, book, cli = sim.run, sim.ledger, sim.cli
    ids: dict[str, str] = {}
    t = cli.do("Hanna", "03", {"operation": "create", "title": TITLE, "preset": "fussball_turnier", "starts_at": day(70), "venue": "Waldstadion"})["id"]
    status = lambda name: f"select status, jsonb_array_length(roster::jsonb) as there from t2_club_team where id = '{ids[name]}'"  # noqa: E731
    invitation = lambda club: f"select status from t2_club_invitation where tournament_id = '{t}' and guest_club_id = '{club.id}'"  # noqa: E731
    mine = lambda club, op, **more: {"operation": op, "tournament_id": t, "invitation_id": sim.club(t, club.name)["invitation_id"], "expected_version": sim.club(t, club.name)["version"], **more}  # noqa: E731
    report = lambda key: {"operation": "report", "tournament_id": t, "team_season_id": sim.stock[key]["season"], "request_id": rid(), "roster": sim.squad(key), "notice": 1}  # noqa: E731

    with run.step("Hanna, Gero, Gustav, Bodo", "AUSL-1", "Aufbau: zwei Vereine, drei Meldungen, eine davon bestätigt") as (c, out):
        cli.do("Hanna", "03", {"operation": "update", "tournament_id": t, "changes": {"age_key": "U11"}})
        cli.do("Hanna", "17", {"operation": "settings_set", "tournament_id": t, "expected_version": 1, "access": "invited"})
        cli.do("Hanna", "17", {"operation": "invite", "tournament_id": t, "request_id": rid(), "clubs": [{"club_id": A.id}, {"club_id": B.id}]})
        for guest in (A, B):
            book.notice(INV, "invited", guest, TITLE, exp.team_managers(guest))
        for person, key in (("Gero", "loewen"), ("Gustav", "tiger"), ("Bodo", "u11-b")):
            ids[key] = cli.do(person, "18", report(key))["ids"][0]
            book.answer("submitted", TITLE, TEAMS[key].club.name, f"{TEAMS[key].club.name} U11")
        cli.do("Hanna", "17", {"operation": "confirm", "team_id": ids["loewen"], "expected_version": sim.team(ids["loewen"])["version"]})
        book.notice(TEAM, "confirmed", A, TITLE, ["Gero"], team=f"{A.name} U11")
        book.settle(c)

    with run.step("Berta (FC Dachsbau)", "AUSL-2", "18 respond: absagen, solange eine Mannschaft auf die Prüfung wartet") as (c, out):
        cli.order(c, "Berta", "18", mine(B, "respond", answer="declined"), {"gegenstand": TITLE, "von": HOST.name, "einladung": "declined", "an": [(HOST.name, "comvenio")], "zurückgezogen": 1},
                  tells=lambda book: book.answer("declined", TITLE, B.name),
                  effect={status("u11-b"): [{"status": "withdrawn", "there": 0}], invitation(B): [{"status": "declined"}]})

    with run.step("Hanna (Turnierleitung), Gustav", "AUSL-3", "17 revoke: einen Verein mit bestätigter und wartender Mannschaft ausladen; er meldet sich nicht selbst wieder an") as (c, out):
        cli.order(c, "Hanna", "17", mine(A, "revoke"), {"gegenstand": A.name, "einladung": "revoked", "an": [("", "comvenio")], "zurückgezogen": 1, "bleiben": 1},
                  tells=lambda book: book.notice(INV, "revoked", A, TITLE, exp.team_managers(A)),
                  effect={status("tiger"): [{"status": "withdrawn", "there": 0}], status("loewen"): [{"status": "confirmed", "there": 12}], invitation(A): [{"status": "revoked"}]})
        cli.refused(c, "ausgeladen und trotzdem melden", "Gustav", "18", report("tiger"), "CONFLICT", "hat diesen Verein ausgeladen")

    with run.step("Hanna (Turnierleitung)", "AUSL-4", "17 add_team: für einen Verein mit Comvenio, für einen Verein gleichen Namens") as (c, out):
        entry = lambda club, name: {"operation": "add_team", "tournament_id": t, "request_id": rid(), "club": club, "team_name": name, "age_key": "U11"}  # noqa: E731
        says = lambda whose, **more: {"gegenstand": TITLE, "für": whose, "status": "confirmed", "personen": 0, "hinweise": ["Kader fehlt"], **YOUTH, **more}  # noqa: E731
        teams = lambda club: f"select x.team_name, x.status from t2_club_team x join t2_club_invitation i on i.id = x.invitation_id where i.tournament_id = '{t}' and i.name = '{club}' order by 1"  # noqa: E731
        cli.order(c, "Hanna", "17", entry({"club_id": OTHER.id}, "Talflitzer"), says(f"{OTHER.name} ({OTHER.city})", name_öffentlich=f"{OTHER.name} U11"),
                  effect={teams(OTHER.name): [{"team_name": "Talflitzer", "status": "confirmed"}], invitation(OTHER): [{"status": "accepted"}]})
        # A team typed by hand has no season of the team area; the guest club reads it all the same.
        page = sim.call("Udo", "GET", f"/v2/tournaments/{t}/guest", club_id=OTHER.id).body
        c.eq("von Hand eingetragen: ohne Saison", [(x["name"], x["team_season_id"]) for x in page["teams"]], [("Talflitzer", None)])
        cli.read(c, "show nach dem Eintrag", "Udo", "18", {"operation": "show", "tournament_id": t}, page)
        cli.read(c, "invitations nach dem Eintrag", "Udo", "18", {"operation": "invitations"}, sim.call("Udo", "GET", f"/v2/clubs/{OTHER.id}/tournament-invitations").body)
        cli.order(c, "Hanna", "17", entry({"name": "ESV Doppelbach"}, "Erste"), says("ESV Doppelbach", name_öffentlich="ESV Doppelbach U11"))
        cli.order(c, "Hanna", "17", entry({"name": "ESV Doppelbach", "other_club": True}, "Andere"), says("ESV Doppelbach", anderer=True, name_öffentlich="ESV Doppelbach U11 II"),
                  effect={teams("ESV Doppelbach"): [{"team_name": "Andere", "status": "confirmed"}, {"team_name": "Erste", "status": "confirmed"}]})
        cli.read(c, "overview", "Hanna", "17", {"operation": "overview", "tournament_id": t}, sim.overview(t))

    everybody = {"je_nach_stand": sorted([A.name, OTHER.name]), "selbst": ["ESV Doppelbach", "ESV Doppelbach"]}  # typed in, no address

    def told(kind: str):  # section 9: a running report counts, whatever became of the invitation
        def tells(book) -> None:
            book.notice(exp.CHG, kind, A, TITLE, [*exp.team_managers(A), "Gero"])
            book.notice(exp.CHG, kind, OTHER, TITLE, exp.team_managers(OTHER))
        return tells

    with run.step("Hanna (Turnierleitung)", "AUSL-5", "03 update: verlegen; ein ausgeladener Verein spielt noch mit, ein anderer hat abgesagt") as (c, out):
        now = sim.host("GET", f"/v2/tournaments/{t}").body["version"]
        cli.order(c, "Hanna", "03", {"operation": "update", "tournament_id": t, "expected_version": now, "changes": {"venue": "Ausweichplatz am Kanal"}},
                  {"stand": now, "ändert": ["Ort ändern"], **everybody}, tells=told("moved"))

    with run.step("Hanna (Turnierleitung)", "AUSL-6", "05 cancel: absagen mit denselben Vereinen") as (c, out):
        cli.order(c, "Hanna", "05", {"operation": "cancel", "tournament_id": t}, {"gegenstand": TITLE, "ende": "absagen", **everybody}, tells=told("cancelled"))

    second = "Lindenauer Kehrauscup"
    with run.step("Hanna (Turnierleitung), Gero, Berta", "AUSL-7", "03 delete ohne vorherige Absage: ein ausgeladener Verein spielt noch mit, ein anderer hat abgesagt") as (c, out):
        t = cli.do("Hanna", "03", {"operation": "create", "title": second, "preset": "fussball_turnier", "starts_at": day(75), "venue": "Waldstadion"})["id"]
        cli.do("Hanna", "03", {"operation": "update", "tournament_id": t, "changes": {"age_key": "U11"}})
        cli.do("Hanna", "17", {"operation": "settings_set", "tournament_id": t, "expected_version": 1, "access": "invited", "confirm": False})
        cli.do("Hanna", "17", {"operation": "invite", "tournament_id": t, "request_id": rid(), "clubs": [{"club_id": A.id}, {"club_id": B.id}]})
        for guest in (A, B):
            book.notice(INV, "invited", guest, second, exp.team_managers(guest))
        order = report("loewen")
        ids["loewen"] = cli.do("Gero", "18", order)["ids"][0]
        book.answer("submitted", second, A.name, f"{A.name} U11")
        book.notice(TEAM, "confirmed", A, second, ["Gero"], team=f"{A.name} U11")
        cli.do("Berta", "18", mine(B, "respond", answer="declined"))
        book.answer("declined", second, B.name)
        cli.do("Hanna", "17", mine(A, "revoke"))
        book.notice(INV, "revoked", A, second, exp.team_managers(A))
        book.settle(c)
        cli.order(c, "Hanna", "03", {"operation": "delete", "tournament_id": t}, {"gegenstand": second, "ende": "löschen", "je_nach_stand": [A.name]},
                  tells=lambda book: book.notice(exp.CHG, "cancelled", A, second, [*exp.team_managers(A), "Gero"]),
                  effect={f"select count(*) as n from t2_club_team where tournament_id = '{t}' and jsonb_array_length(roster::jsonb) > 0": [{"n": 0}]})
