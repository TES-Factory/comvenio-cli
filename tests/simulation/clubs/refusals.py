"""NEIN: what must not go. Every refusal names its reason in German, writes nothing, sends nothing and never speaks of a
part that was written."""
from __future__ import annotations

import datetime as dt
from zoneinfo import ZoneInfo

import expected as exp
import world
from calls import gateway
from cli import rid
from expected import INV, TEAM
from sim import day
from world import A, B, HOST, TEAMS

TITLE = "Lindenauer Schrankencup"
MAIL, NAME = "info@sv-steinbruch.example", "SV Steinbruch"
FIRST_MAIL, FIRST = "info@tsv-kieswerk.example", "TSV Kieswerk"


def refusals(sim) -> None:
    run, book, cli = sim.run, sim.ledger, sim.cli
    cli.addresses[MAIL] = NAME
    ids: dict[str, str] = {}
    t = cli.do("Hanna", "03", {"operation": "create", "title": TITLE, "preset": "fussball_turnier", "starts_at": day(55), "venue": "Waldstadion"})["id"]
    team = lambda name, op, **more: {"operation": op, "team_id": ids[name], "expected_version": sim.team(ids[name])["version"], **more}  # noqa: E731
    club = lambda name, op, **more: {"operation": op, "tournament_id": t, "invitation_id": sim.club(t, name)["invitation_id"], "expected_version": sim.club(t, name)["version"], **more}  # noqa: E731
    settings = lambda **more: {"operation": "settings_set", "tournament_id": t, "expected_version": sim.host("GET", f"/v2/tournaments/{t}/clubs/settings").body["version"], **more}  # noqa: E731
    report = lambda key, **more: {"operation": "report", "tournament_id": t, "team_season_id": sim.stock[key]["season"], "request_id": rid(), "roster": sim.squad(key), "notice": 1, **more}  # noqa: E731
    invite = lambda *clubs, **more: {"operation": "invite", "tournament_id": t, "request_id": rid(), "clubs": list(clubs), **more}  # noqa: E731
    add = lambda name, **more: {"operation": "add_team", "tournament_id": t, "request_id": rid(), "club": {"name": name}, "team_name": "Erste", "age_key": "U11", **more}  # noqa: E731

    def reported(person: str, key: str) -> None:
        ids[key] = cli.do(person, "18", report(key))["ids"][0]
        book.answer("submitted", TITLE, TEAMS[key].club.name, f"{TEAMS[key].club.name} U11")

    with run.step("Hanna, Gero, Bodo", "NEIN-1", "Aufbau: Turnier mit zwei Plätzen, zwei Vereine, drei Meldungen", art="vorbereitung") as (c, out):
        cli.do("Hanna", "03", {"operation": "update", "tournament_id": t, "changes": {"age_key": "U11"}})
        cli.do("Hanna", "11", {"operation": "configure", "tournament_id": t, "expected_version": sim.host("GET", f"/v2/tournaments/{t}").body["version"], "max_entries": 2, "closes_at": day(25, 18)})
        cli.do("Hanna", "17", settings(access="invited"))
        cli.do("Hanna", "17", invite({"club_id": A.id}, {"club_id": B.id}))
        for guest in (A, B):
            book.notice(INV, "invited", guest, TITLE, exp.team_managers(guest))
        reported("Gero", "loewen")
        reported("Gustav", "tiger")
        reported("Bodo", "u11-b")
        book.settle(c)

    no = lambda what, person, action, order, code, *words, **more: cli.refused(c, what, person, action, order, code, *words, **more)  # noqa: E731
    with run.step("Helga, Heiko, Gitta, Tilo, Kilian", "NEIN-2", "fehlendes Recht: Leitung, Einstellungen, Zusage, Meldung, Kader") as (c, out):
        no("einfaches Mitglied beim Gastgeber", "Helga", "17", {"operation": "overview", "tournament_id": t}, "ACTION_NOT_LISTED")
        no("Heiko stellt ein", "Heiko", "17", settings(access="both"), "PERMISSION_DENIED", "Dir fehlt das Recht")
        answer = {**club(A.name, "respond"), "answer": "declined"}
        for person in ("Gitta", "Tilo", "Gero"):
            no(f"{person} antwortet für den Verein", person, "18", answer, "PERMISSION_DENIED", "Diese Person darf", "für diesen Verein", at_confirm=person == "Gero")
        for person, key in (("Gitta", "loewen"), ("Kilian", "loewen"), ("Gero", "c-jugend")):
            no(f"{person} meldet {key}", person, "18", report(key), "PERMISSION_DENIED", "darf für diesen Verein keine passende Mannschaft melden")
        no("Gitta liest den Kader", "Gitta", "18", {"operation": "show", "team_id": ids["loewen"]}, "PERMISSION_DENIED")

    with run.step("Udo, Berta, Greta, Hanna", "NEIN-3", "fremder Verein: Turnier, Einladung, Mannschaft und Kader wie etwas, das es nicht gibt") as (c, out):
        no("Udo liest die Übersicht", "Udo", "17", {"operation": "overview", "tournament_id": t}, "NOT_FOUND")
        no("Udo liest eine Meldung als Leitung", "Udo", "17", {"operation": "team", "team_id": ids["loewen"]}, "NOT_FOUND")
        no("Udo bestätigt", "Udo", "17", team("loewen", "confirm"), "NOT_FOUND")
        no("Udo liest das Turnier als Gast", "Udo", "18", {"operation": "show", "tournament_id": t}, "NOT_FOUND")
        for op, more in (("withdraw", {}), ("hide", {"person": 1}), ("roster", {"roster": sim.squad("u11-b"), "notice": 1})):
            no(f"Berta: {op} bei einer fremden Mannschaft", "Berta", "18", team("loewen", op, **more), "NOT_FOUND")
        no("Berta liest eine fremde Mannschaft", "Berta", "18", {"operation": "show", "team_id": ids["loewen"]}, "NOT_FOUND")
        no("Greta antwortet mit fremder Einladung", "Greta", "18", {**club(B.name, "respond"), "answer": "declined"}, "NOT_FOUND")
        no("Berta meldet eine fremde Mannschaft", "Berta", "18", report("loewen"), "NOT_FOUND")
        never = {"operation": "show", "team_id": rid()}
        c.eq("fremd und nie da gewesen klingt gleich", cli.call("Berta", "18", never).said, cli.call("Berta", "18", {"operation": "show", "team_id": ids["loewen"]}).said)

    with run.step("Hanna, Gero, Greta", "NEIN-4", "falscher Stand und veraltete Version, vor der Vorschau und zwischen Vorschau und Bestätigung") as (c, out):
        no("veraltete Version", "Hanna", "17", {**team("loewen", "confirm"), "expected_version": 99}, "CONFLICT", "inzwischen geändert")
        no("in der Zwischenzeit geändert", "Hanna", "17", team("loewen", "confirm"), "CONFLICT", at_confirm=True,
           between=lambda: cli.do("Gero", "18", team("loewen", "hide", person=3)))
        no("in der Zwischenzeit eingestellt", "Hanna", "17", settings(teams_per_club=5), "CONFLICT", at_confirm=True, between=lambda: cli.do("Hanna", "17", settings(teams_per_club=3)))
        cli.do("Hanna", "17", team("loewen", "confirm"))
        book.notice(TEAM, "confirmed", A, TITLE, ["Gero"], team="TSV Wiesenegg U11")
        book.settle(c)
        no("noch einmal bestätigen", "Hanna", "17", team("loewen", "confirm"), "CONFLICT", "Im Stand „bestätigt“ geht das nicht", at_confirm=True)
        no("absagen mit bestätigter Mannschaft", "Greta", "18", {**club(A.name, "respond"), "answer": "declined"}, "CONFLICT", "schon bestätigt", at_confirm=True)
        no("an einen Verein erinnern, der zugesagt hat", "Hanna", "17", club(B.name, "remind"), "CONFLICT", "Im Stand „zugesagt“ geht das nicht", at_confirm=True)
        no("einen Verein mit Konto berichtigen", "Hanna", "17", club(A.name, "correct", changes={"name": "TSV Falschname"}), "CONFLICT", "pflegt er selbst", at_confirm=True)
        no("Stelle, die es nicht gibt", "Gero", "18", team("loewen", "hide", person=60), "VALIDATION_FAILED", "diese Stelle gibt es im Kader nicht")

    with run.step("Gero, Gustav, Hanna", "NEIN-5", "doppelt gemeldet, zu viele, zu alt, voll, gleicher Vereinsname") as (c, out):
        no("dieselbe Mannschaft noch einmal", "Gero", "18", report("loewen"), "CONFLICT", "schon gemeldet")
        no("zu alte Mannschaft", "Gustav", "18", report("c-jugend"), "CONFLICT", "zu alt")
        cli.do("Hanna", "17", settings(teams_per_club=1))
        no("mehr Mannschaften als erlaubt", "Greta", "18", report("tiger"), "CONFLICT")
        cli.do("Hanna", "17", add("ESV Vollhausen"))
        no("voll: bestätigen", "Hanna", "17", team("tiger", "confirm"), "CONFLICT", "Das Turnier ist voll", at_confirm=True)
        no("voll: eintragen", "Hanna", "17", add("ESV Zuspät"), "CONFLICT", "Das Turnier ist voll", "Warteliste")
        no("gleicher Vereinsname", "Hanna", "17", add("esv  vollhausen", waitlist=True), "CONFLICT", "Ein Verein mit diesem Namen", sim.club(t, "ESV Vollhausen")["invitation_id"])

    with run.step("Hanna, Gero", "NEIN-6", "doppelter Schlüssel: derselbe Auftrag schreibt nichts Neues, ein anderer mit derselben Kennung wird abgelehnt") as (c, out):
        count = lambda: sim.rows(f"select count(*) as n from t2_club_team where tournament_id = '{t}'")[0]["n"]  # noqa: E731
        order = add("ESV Doppelhofen", waitlist=True)
        first, before = cli.do("Hanna", "17", order), count()
        no("derselbe Auftrag noch einmal", "Hanna", "17", order, "CONFLICT", "schon eingetragen", sim.club(t, "ESV Doppelhofen")["invitation_id"])
        c.eq("nur eine Mannschaft", (count(), len(first["ids"])), (before, 1))
        order = {**order, "club": {"name": "ESV Doppelhofen", "other_club": True}}
        no("andere Mannschaft, gleiche request_id", "Hanna", "17", {**order, "team_name": "Zweite"}, "CONFLICT", "gehört schon zu einem anderen Auftrag", at_confirm=True)
        preview = cli.call("Hanna", "17", add("ESV Einmalingen", waitlist=True))
        c.eq("bestätigt", cli.confirm("Hanna", preview).code, 0)
        before = count()
        twice = cli.confirm("Hanna", preview)
        out["zweite Bestätigung"] = twice.said or twice.result
        c.eq("dieselbe Bestätigung noch einmal legt nichts an", count(), before)
        preview = cli.call("Hanna", "17", add("ESV Fremdling", waitlist=True))
        stolen = cli.confirm("Heiko", preview)
        c.eq("Heiko bestätigt Hannas Vorschau", (stolen.code != 0, count()), (True, before))
        book.settle(c)

    with run.step("Hanna", "NEIN-7", "Grenzen: Körper zu groß beim Dienst und beim Connector, Tagesgrenze der Mails, fehlender Kontakt, falsche Angaben") as (c, out):
        crowd = [{"name": "𝔛" * 199 + chr(0x1D504 + at), "number": at} for at in range(99)]
        no("über 64 KiB", "Hanna", "17", add("ESV Großkader", roster=crowd, notice=1, waitlist=True), "VALIDATION_FAILED", "zu umfangreich", "Es wurde nichts geändert")
        no("über 256 KiB", "Hanna", "17", add("ESV Riesenkader", roster=[{"name": "x" * 3000}] * 99, notice=1, waitlist=True), "VALIDATION_FAILED", "256 KiB", "Es wurde nichts ausgeführt")
        cli.do("Hanna", "17", invite({"name": FIRST, "email": FIRST_MAIL, "address_source": "other"}))
        book.mail(FIRST_MAIL, "invitation", TITLE)
        book.settle(c)
        today = dt.datetime.now(ZoneInfo("Europe/Berlin")).date()
        guest = {"name": NAME, "email": MAIL, "address_source": "other"}
        kept = sim.rows(f"select id, count from t2_club_mail_day where club_id = '{HOST.id}' and day = '{today}'")
        sim.sql(f"update t2_club_mail_day set count = 200 where id = '{kept[0]['id']}'")
        no("Tagesgrenze", "Hanna", "17", invite(guest), "CONFLICT", "Grenze von 200 E-Mails", "Morgen", at_confirm=True)
        sim.sql(f"update t2_club_mail_day set count = {kept[0]['count']} where id = '{kept[0]['id']}'")
        gateway(clubs={HOST.id: {"email": None}})
        no("Gastgeber ohne E-Mail-Adresse", "Hanna", "17", invite(guest), "CONFLICT", "die E-Mail-Adresse", "cai.club.02.update", at_confirm=True)
        gateway(clubs={})
        no("ohne Hinweis auf den Datenschutz", "Gero", "18", {k: v for k, v in report("loewen").items() if k != "notice"}, "VALIDATION_FAILED")
        no("ohne Herkunft der Adresse", "Hanna", "17", invite({"name": NAME, "email": MAIL}), "VALIDATION_FAILED")
        no("unbekannter Verein", "Hanna", "17", invite({"club_id": rid()}), "CONFLICT", "gibt es bei Comvenio nicht", "Es wurde nichts verschickt")
        for club_of in (world.UNCHECKED, world.DEMO):  # also next to one that could be invited
            no(f"{club_of.name}: nicht einzuladen", "Hanna", "17", invite({"club_id": world.OTHER.id}, {"club_id": club_of.id}), "CONFLICT", "noch nicht geprüft", "Es wurde nichts verschickt")

    with run.step("Bodo, Hanna", "NEIN-8", "Meldeschluss vorbei, Turnier abgesagt") as (c, out):
        cli.do("Bodo", "18", team("u11-b", "withdraw"))
        book.answer("withdrawn", TITLE, B.name, f"{B.name} U11")
        book.settle(c)
        sim.sql(f"update t2_tournament set registration = jsonb_set(registration::jsonb, '{{closes_at}}', to_jsonb('{day(-1)}'::text)) where id = '{t}'")
        no("nach dem Meldeschluss melden", "Bodo", "18", report("u11-b"), "CONFLICT", "Meldeschluss ist vorbei")
        no("nach dem Meldeschluss einladen", "Hanna", "17", invite({"club_id": world.OTHER.id}), "CONFLICT", "Meldeschluss ist vorbei", at_confirm=True)
        cli.do("Hanna", "05", {"operation": "cancel", "tournament_id": t})
        for guest, persons in ((A, ["Greta", "Gustav", "Gero"]), (B, ["Berta"])):
            book.notice(exp.CHG, "cancelled", guest, TITLE, persons)
        book.mail(FIRST_MAIL, "cancelled", TITLE)
        book.settle(c)
        no("nach der Absage bestätigen", "Hanna", "17", team("tiger", "confirm"), "CONFLICT", "Das Turnier hat den Stand „abgesagt“", at_confirm=True)
        no("nach der Absage eintragen", "Hanna", "17", add("ESV Nachzügler"), ("CONFLICT", "VALIDATION_FAILED"), "Das Turnier hat den Stand „abgesagt“")
