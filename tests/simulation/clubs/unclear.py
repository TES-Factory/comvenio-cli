"""UNKL: the way breaks in the middle. An outcome nobody knows is called unknown, never a success and never "a part was
written"; the same order given again does nothing twice. Where the service said that nothing happened, so does the CLI."""
from __future__ import annotations

import expected as exp
from calls import gateway
from cli import rid
from expected import INV
from sim import day
from world import A, B, OTHER

TITLE = "Lindenauer Funklochcup"
MAIL, NAME = "info@sv-funkloch.example", "SV Funkloch"
UNKNOWN = "OUTCOME_UNKNOWN"


def unclear(sim) -> None:
    run, book, cli = sim.run, sim.ledger, sim.cli
    cli.addresses[MAIL] = NAME
    t = cli.do("Hanna", "03", {"operation": "create", "title": TITLE, "preset": "fussball_turnier", "starts_at": day(65), "venue": "Waldstadion"})["id"]
    cli.do("Hanna", "03", {"operation": "update", "tournament_id": t, "changes": {"age_key": "U11"}})
    cli.do("Hanna", "17", {"operation": "settings_set", "tournament_id": t, "expected_version": 1, "access": "invited"})
    count = lambda table: sim.rows(f"select count(*) as n from {table} where tournament_id = '{t}'")[0]["n"]  # noqa: E731
    report = lambda key: {"operation": "report", "tournament_id": t, "team_season_id": sim.stock[key]["season"], "request_id": rid(), "roster": sim.squad(key), "notice": 1}  # noqa: E731

    def breaks(match: str, how: str, **more) -> None:
        gateway(connector={"match": match, "how": how, "times": 1, **more})

    def unknown(c, what: str, got) -> None:
        c.eq(f"{what}: unklar gemeldet", (got.code != 0, got.refusal), (True, UNKNOWN)) or c.bad[-1].update(ausgabe=repr(got))
        c.ok(f"{what}: kein Erfolg, kein Teil", not any(x in got.said + got.out for x in ("completed", "Teil wurde", "früherer Schritt", "nichts geändert")), got.said)

    with run.step("Hanna (Turnierleitung)", "UNKL-1", "17 invite: die Antwort des Dienstes geht verloren; dieselbe Bestätigung und derselbe Auftrag noch einmal") as (c, out):
        order = {"operation": "invite", "tournament_id": t, "request_id": rid(), "clubs": [{"club_id": A.id}, {"club_id": B.id}, {"name": NAME, "email": MAIL, "address_source": "other"}]}
        shown = cli.preview(c, "Hanna", "17", order)
        breaks(r"^POST .*/clubs/invitations$", "lost")
        unknown(c, "Bestätigung", cli.confirm("Hanna", shown))
        for guest in (A, B):
            book.notice(INV, "invited", guest, TITLE, exp.team_managers(guest))
        book.mail(MAIL, "invitation", TITLE)
        out["einmal angekommen"] = book.settle(c)
        second = cli.confirm("Hanna", shown)
        out["dieselbe Bestätigung"] = second.said or second.body
        c.ok("dieselbe Bestätigung: kein neuer Erfolg behauptet", second.code != 0, second)
        third = cli.call("Hanna", "17", order)
        third = cli.confirm("Hanna", third) if third.preview else third
        c.eq("derselbe Auftrag", (third.code, (third.result or {}).get("replayed")), (0, True)) or c.bad[-1].update(ausgabe=repr(third))
        c.eq("Einladungen", count("t2_club_invitation"), 3)
        out["danach"] = book.settle(c)

    with run.step("Gero (TSV Wiesenegg)", "UNKL-2", "18 report: die Antwort des Dienstes geht verloren; derselbe Auftrag meldet nicht doppelt") as (c, out):
        order = report("loewen")
        shown = cli.preview(c, "Gero", "18", order)
        breaks(r"^POST .*/guest/teams$", "lost")
        unknown(c, "Bestätigung", cli.confirm("Gero", shown))
        book.answer("submitted", TITLE, A.name, f"{A.name} U11")
        book.settle(c)
        got = cli.call("Gero", "18", order)
        got = cli.confirm("Gero", got) if got.preview else got
        out["derselbe Auftrag"] = got.said or got.result
        c.ok("derselbe Auftrag: nachgespielt oder schon gemeldet", (got.result or {}).get("replayed") is True or "schon gemeldet" in got.said, got)
        c.eq("Mannschaften", count("t2_club_team"), 1)
        book.settle(c)

    with run.step("Bodo (FC Dachsbau)", "UNKL-3", "18 report: die Verbindung endet, bevor der Auftrag ankommt; danach geht er einmal") as (c, out):
        order = report("u11-b")
        shown = cli.preview(c, "Bodo", "18", order)
        breaks(r"^POST .*/guest/teams$", "down")
        unknown(c, "Bestätigung", cli.confirm("Bodo", shown))
        c.eq("nichts geschrieben", count("t2_club_team"), 1)
        cli.do("Bodo", "18", order)
        book.answer("submitted", TITLE, B.name, f"{B.name} U11")
        c.eq("jetzt gemeldet", count("t2_club_team"), 2)
        out["zustellung"] = book.settle(c)

    with run.step("Hanna, Greta", "UNKL-4", "die Antwort des Connectors kommt bei der CLI nicht an, auf fünf Arten; dieselbe Bestätigung und derselbe Auftrag noch einmal") as (c, out):
        entry = lambda how: {"operation": "add_team", "tournament_id": t, "request_id": rid(), "club": {"name": f"ESV Funkstille {how}"}, "team_name": "Erste", "age_key": "U11"}  # noqa: E731
        for how in ("closed", "timeout", "502", "gateway", "cut"):
            order, before = entry(how), count("t2_club_team")
            shown = cli.preview(c, "Hanna", "17", order)
            unknown(c, how, cli.confirm("Hanna", shown, lose="action_confirm", SIM_LOSE_HOW=how))
            c.eq(f"{how}: einmal eingetragen", count("t2_club_team"), before + 1)
            second = cli.confirm("Hanna", shown)
            c.eq(f"{how}: dieselbe Bestätigung", (second.code != 0, second.refusal), (True, "CONFIRMATION_MISMATCH")) or c.bad[-1].update(ausgabe=repr(second))
            third = cli.call("Hanna", "17", order)
            c.ok(f"{how}: derselbe Auftrag nennt den Eintrag", third.code != 0 and "schon eingetragen" in third.said, third)
            c.eq(f"{how}: nicht doppelt", count("t2_club_team"), before + 1)
        order = {"operation": "respond", "tournament_id": t, "invitation_id": sim.club(t, A.name)["invitation_id"], "expected_version": sim.club(t, A.name)["version"], "answer": "declined"}
        shown = cli.preview(c, "Greta", "18", order)
        unknown(c, "respond", cli.confirm("Greta", shown, lose="action_confirm"))
        cli.confirm("Greta", shown)
        book.answer("declined", TITLE, A.name)
        book.settle(c)
        c.eq("Einladung danach", sim.club(t, A.name)["status"], "declined")
        cli.refused(c, "derselbe Auftrag danach", "Greta", "18", order, "CONFLICT", "inzwischen geändert")

    with run.step("Hanna (Turnierleitung)", "UNKL-5", "die Bestätigung verlässt den Rechner nicht: abgelehnte Verbindung und 413; nichts lief, dieselbe Bestätigung gilt noch") as (c, out):
        for how, code in (("refused", "UPSTREAM_UNAVAILABLE"), ("413", None)):
            order, before = entry(how), count("t2_club_team")
            shown = cli.preview(c, "Hanna", "17", order)
            got = cli.confirm("Hanna", shown, lose="action_confirm", SIM_LOSE_HOW=how)
            c.eq(f"{how}: nicht unklar", (got.code != 0, got.refusal != UNKNOWN, code in (None, got.refusal)), (True, True, True)) or c.bad[-1].update(ausgabe=repr(got))
            out[how] = [got.refusal, got.said]
            c.eq(f"{how}: nichts eingetragen", count("t2_club_team"), before)
            c.eq(f"{how}: dieselbe Bestätigung gilt noch", (cli.confirm("Hanna", shown).code, count("t2_club_team")), (0, before + 1))
        book.settle(c)

    with run.step("Hanna (Turnierleitung)", "UNKL-6", "der Dienst sagt, dass nichts geschah: 408, 413, 429, 503; keine davon heißt unklar") as (c, out):
        before = count("t2_club_invitation")
        for status, body, code, words in ((408, "request_timeout", None, ("Es wurde nichts geändert", "noch einmal senden")), (413, "body_too_large", "VALIDATION_FAILED", ("Es wurde nichts geändert",)),
                                          (503, "service_unavailable", None, ("Es wurde nichts geändert",)), (429, "too_many_requests", "RATE_LIMITED", ("kurz warten",))):
            order = {"operation": "invite", "tournament_id": t, "request_id": rid(), "clubs": [{"club_id": OTHER.id}]}
            shown = cli.preview(c, "Hanna", "17", order)
            breaks(r"^POST .*/clubs/invitations$", f"status:{status}", body={"detail": body})
            got = cli.confirm("Hanna", shown)
            c.eq(f"{status}: abgelehnt", (got.code != 0, got.refusal != UNKNOWN, code in (None, got.refusal)), (True, True, True)) or c.bad[-1].update(ausgabe=repr(got))
            for word in words:
                c.ok(f"{status}: „{word}“", word in got.said, got.said)
            out[str(status)] = [got.refusal, got.said]
        c.eq("Einladungen", count("t2_club_invitation"), before)

    with run.step("Hanna, Gero", "UNKL-7", "ein Nachbar des Dienstes ist weg: Lesen und Vorschau sagen es, nichts wird geschrieben") as (c, out):
        gateway(faults={"member": "down"})
        got = cli.refused(c, "melden ohne member-service", "Gustav", "18", report("tiger"), "CONFLICT", "Ein beteiligter Dienst antwortet gerade nicht", "Es wurde nichts geändert")
        out["member-service weg"] = got.said
        gateway(faults={})
        gateway(connector={"match": r"^GET tournament/", "how": "status:500", "times": 5})
        got = cli.refused(c, "Übersicht mit Fehler 500", "Hanna", "17", {"operation": "overview", "tournament_id": t}, "UPSTREAM_UNAVAILABLE")
        out["Dienst antwortet 500"] = got.said
        gateway(connector=None)
        book.settle(c)
        c.eq("Mannschaften bei TSV Wiesenegg", len([1 for x in sim.club(t, A.name)["teams"] if x["status"] == "submitted"]), 0)
