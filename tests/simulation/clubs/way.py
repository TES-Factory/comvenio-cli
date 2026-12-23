"""WEG: one youth tournament from the first command to its deletion, with two clubs on Comvenio and clubs without."""
from __future__ import annotations

import expected as exp
import world
from cli import rid
from expected import CHG, INV, TEAM
from sim import day
from world import A, B, HOST, MAIL_CLUB, TEAMS

TITLE = "Lindenauer Frühlingscup"
AUENTAL, BRUCKFELD = MAIL_CLUB["name"], "SC Bruckfeld"
MAIL, BRUCK = "sport@tv-auental.example", "post@sc-bruckfeld.example"
CHILDREN = [{"name": f"{first} Mailkindel{end}", "number": at + 1, "captain": at == 0} for at, (first, end) in enumerate(
    zip(("Anderl", "Bärbel", "Cilli", "Dori", "Emmeram", "Flori", "Gustl"), "abcdefg"))]
YOUTH = {"kader_öffentlich": None}


def berlin(iso: str) -> str:
    """The time as a person in Germany reads it."""
    import datetime as dt
    from zoneinfo import ZoneInfo
    return dt.datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(ZoneInfo("Europe/Berlin")).strftime("%d.%m.%Y, %H:%M")


def public(key: str, second: bool = False) -> str:
    return exp.public_name(False, TEAMS[key].club.name, TEAMS[key].name, TEAMS[key].age_key, "U11") + " II" * second


def way(sim) -> str:
    run, book, cli = sim.run, sim.ledger, sim.cli
    head = {"gegenstand": TITLE}
    cli.addresses.update({MAIL: AUENTAL, BRUCK: BRUCKFELD, "falsch@tv-auental.example": AUENTAL})
    ids: dict[str, str] = {}

    with run.step("Hanna (Turnierleitung)", "WEG-1", "cai.turnier.03 create, 11 configure, 03 update: anlegen, Plätze, Altersklasse") as (c, out):
        since = cli.place()
        made = cli.call("Hanna", "03", {"operation": "create", "title": TITLE, "preset": "fussball_turnier", "starts_at": day(60), "venue": "Waldstadion"})
        c.ok("angelegt", made.code == 0 and made.result, made)
        cli.same(c, "create: Ergebnis", made, cli.asked(since))
        t = made.result["id"]
        row = lambda what: f"select {what} from t2_tournament where id = '{t}'"  # noqa: E731
        version = lambda: sim.host("GET", f"/v2/tournaments/{t}").body["version"]  # noqa: E731
        now = version()
        cli.order(c, "Hanna", "11", {"operation": "configure", "tournament_id": t, "expected_version": now, "max_entries": 3, "closes_at": day(30, 18)},
                  {"stand": now, "plätze": 3, "meldeschluss": berlin(day(30, 18)), "rückt_nach": True},
                  effect={row("registration->>'max_entries' as places, title, status"): [{"places": "3", "title": TITLE, "status": "draft"}]})
        cli.order(c, "Hanna", "03", {"operation": "update", "tournament_id": t, "changes": {"age_key": "U11"}},
                  {"klasse": ["offen", "U11"], "für_wen": "Jugend", "namen_neu": True, **YOUTH},
                  effect={row("age_key, age_class"): [{"age_key": "U11", "age_class": "youth"}]})
        out["turnier"] = t

    path = f"/v2/tournaments/{t}/clubs"
    club = lambda name: sim.club(t, name)  # noqa: E731
    rows = lambda: f"select name, status, source, email is not null as mail from t2_club_invitation where tournament_id = '{t}' order by name"  # noqa: E731
    row_of = lambda name, status, source="invited", mail=False: {"name": name, "status": status, "source": source, "mail": mail}  # noqa: E731

    with run.step("Hanna (Turnierleitung)", "WEG-2", "17 settings_get und settings_set: Zugang, Prüfung, Grenzen, Antwortfrist") as (c, out):
        get = lambda: sim.host("GET", f"{path}/settings").body  # noqa: E731
        cli.read(c, "settings_get", "Hanna", "17", {"operation": "settings_get", "tournament_id": t}, get())
        reply = day(20, 18)
        cli.order(c, "Hanna", "17", {"operation": "settings_set", "tournament_id": t, "expected_version": get()["version"], "access": "invited", "confirm": True,
                                     "teams_per_club": 2, "roster_min": 6, "roster_max": 12, "reply_by": reply, "roster_public": False},
                  {**head, "zugang": "invited", "prüfung": True, "je_verein": 2, "kadergröße": ["6", "12"], "antwort_bis": berlin(reply), "kader_schalter": False},
                  effect={row("clubs_access, clubs_confirm, teams_per_club, roster_min, roster_max, roster_public"): [{
                      "clubs_access": "invited", "clubs_confirm": True, "teams_per_club": 2, "roster_min": 6, "roster_max": 12, "roster_public": False}]})
        cli.read(c, "settings_get danach", "Hanna", "17", {"operation": "settings_get", "tournament_id": t}, get())

    message = "Kommt gern mit zwei Mannschaften, für Essen ist gesorgt."
    with run.step("Hanna (Turnierleitung)", "WEG-3", "17 search und invite: zwei Vereine mit Comvenio, zwei ohne") as (c, out):
        found = cli.read(c, "search", "Hanna", "17", {"operation": "search", "tournament_id": t, "q": "wies"}, sim.host("GET", f"{path}/search", q="wies").body,
                         at=lambda x: {k: v for k, v in x.items() if k != "distance_source"})
        c.eq("Treffer", sorted(x["name"] for x in found.get("clubs", [])), ["SG Wiesental", "TSV Wiesenegg"])
        c.ok("nennt die Quelle der Entfernungen mit Link", all(x in str(found.get("distance_source")) for x in ("GeoNames, CC BY 4.0", "https://www.geonames.org")), found.get("distance_source"))
        order = {"operation": "invite", "tournament_id": t, "request_id": rid(), "message": message, "clubs": [
            {"club_id": A.id}, {"club_id": B.id}, {**MAIL_CLUB, "email": MAIL}, {"name": BRUCKFELD, "email": BRUCK, "address_source": "known_contact"}]}

        def tells(book) -> None:
            for guest in (A, B):
                book.notice(INV, "invited", guest, TITLE, exp.team_managers(guest))
            book.mail(MAIL, "invitation", TITLE)
            book.mail(BRUCK, "invitation", TITLE)
        done = cli.order(c, "Hanna", "17", order, {**head, "an": [(A.name, "comvenio"), (B.name, "comvenio"), (AUENTAL, "mail"), (BRUCKFELD, "mail")], "link": True, "vorbehalt": True,
                                                  "nachricht": len(message)}, tells=tells,
                         effect={rows(): [row_of(B.name, "invited"), row_of(BRUCKFELD, "invited", mail=True), row_of(A.name, "invited"), row_of(AUENTAL, "invited", mail=True)]})
        c.eq("Ergebnis je Verein", [x["result"] for x in (done.result or {}).get("results", [])], ["created"] * 4)
        out["übersicht"] = cli.read(c, "overview", "Hanna", "17", {"operation": "overview", "tournament_id": t}, sim.overview(t))

    remind = lambda name: {"operation": "remind", "tournament_id": t, "invitation_id": club(name)["invitation_id"], "expected_version": club(name)["version"]}  # noqa: E731
    with run.step("Hanna (Turnierleitung)", "WEG-4", "17 remind: zu früh, nach 73 Stunden über Comvenio und per E-Mail mit neuem Link") as (c, out):
        early = cli.refused(c, "sofort erinnern", "Hanna", "17", remind(B.name), "CONFLICT", "erst vor Kurzem eine Nachricht", "Wieder möglich ab")
        again = club(B.name)["can_remind_at"]
        c.ok("nennt den Zeitpunkt 72 Stunden nach der Einladung", berlin(again) in early.said, [berlin(again), early.said])
        old = sim.key(MAIL, TITLE)
        for name in (B.name, AUENTAL):
            sim.age_messages(club(name)["invitation_id"], 73)
        cli.order(c, "Hanna", "17", remind(B.name), {"gegenstand": B.name, "an": [("", "comvenio")]},
                  tells=lambda book: book.notice(INV, "reminded", B, TITLE, exp.team_managers(B)))
        cli.order(c, "Hanna", "17", remind(AUENTAL), {"gegenstand": AUENTAL, "an": [("", "mail")], "link": True}, tells=lambda book: book.mail(MAIL, "reminder", TITLE))
        c.answer("der alte Link endet", sim.link("open", old), 404, "not_found")
        c.answer("der neue Link gilt", sim.link("open", sim.key(MAIL, TITLE)), 200)

    correct = lambda whose, **changes: {**remind(whose), "operation": "correct", "changes": changes}  # noqa: E731
    later, bruck2 = "SC Bruckfeld 1909", "buero@sc-bruckfeld.example"
    cli.addresses[BRUCK] = cli.addresses[bruck2] = later
    with run.step("Hanna (Turnierleitung)", "WEG-4", "17 correct: Name, Ansprechperson und Adresse eines Vereins ohne Comvenio") as (c, out):
        stored = f"select name, contact_name, email from t2_club_invitation where tournament_id = '{t}' and source = 'invited' and guest_club_id is null and name like 'SC %'"
        cli.order(c, "Hanna", "17", correct(BRUCKFELD, name=later, contact_name="Bruno Kontaktov"), {"gegenstand": BRUCKFELD, "name": later, "kontakt": "neu"},
                  effect={stored: [{"name": later, "contact_name": "Bruno Kontaktov", "email": BRUCK}]})
        old = sim.key(BRUCK, TITLE)
        cli.order(c, "Hanna", "17", correct(later, contact_name=None, email=bruck2, address_source="club_website"),
                  {"gegenstand": later, "kontakt": None, "an": [("", "mail")], "link": True, "link_endet": True}, tells=lambda book: book.mail(bruck2, "invitation", TITLE),
                  effect={stored: [{"name": later, "contact_name": None, "email": bruck2}]})
        c.answer("der alte Link endet", sim.link("open", old), 404, "not_found")

    revoke = lambda name: {**remind(name), "operation": "revoke"}  # noqa: E731
    with run.step("Hanna (Turnierleitung)", "WEG-4", "17 revoke: ausladen, der Link endet; neu einladen öffnet dieselbe Einladung") as (c, out):
        key = sim.key(bruck2, TITLE)
        cli.order(c, "Hanna", "17", revoke(later), {"gegenstand": later, "einladung": "revoked", "an": [("", "mail")], "link_endet": True},
                  tells=lambda book: book.mail(bruck2, "revoked", TITLE),
                  effect={f"select status, token_hash from t2_club_invitation where tournament_id = '{t}' and name = '{later}'": [{"status": "revoked", "token_hash": None}]})
        c.answer("der Link endet", sim.link("open", key), 404, "not_found")
        sim.age_messages(club(later)["invitation_id"], 73)
        done = cli.order(c, "Hanna", "17", {"operation": "invite", "tournament_id": t, "request_id": rid(), "clubs": [
            {"name": later, "email": bruck2, "address_source": "club_website"}]}, {**head, "an": [(later, "mail")], "link": True, "vorbehalt": True},
            tells=lambda book: book.mail(bruck2, "invitation", TITLE))
        c.eq("Ergebnis", [x["result"] for x in (done.result or {}).get("results", [])], ["reopened"])

    from_host = {**head, "von": HOST.name}
    page = lambda person, guest: sim.call(person, "GET", f"/v2/tournaments/{t}/guest", club_id=guest.id).body  # noqa: E731
    respond = lambda person, guest, answer, **more: {"operation": "respond", "tournament_id": t, "invitation_id": page(person, guest)["invitation"]["id"],  # noqa: E731
                                                     "expected_version": page(person, guest)["invitation"]["version"], "answer": answer, **more}
    with run.step("Greta (TSV Wiesenegg), Berta (FC Dachsbau)", "WEG-5", "18 invitations, show, respond: zusagen, dieselbe Zusage noch einmal, absagen") as (c, out):
        cli.read(c, "invitations", "Greta", "18", {"operation": "invitations"}, sim.call("Greta", "GET", f"/v2/clubs/{A.id}/tournament-invitations").body)
        cli.read(c, "show", "Greta", "18", {"operation": "show", "tournament_id": t}, page("Greta", A))
        text = "Wir kommen gern, zwei Mannschaften sind geplant."
        reply = lambda guest: f"select status, reply_message from t2_club_invitation where tournament_id = '{t}' and guest_club_id = '{guest.id}'"  # noqa: E731
        cli.order(c, "Greta", "18", respond("Greta", A, "accepted", message=text), {**from_host, "einladung": "accepted", "an": [(HOST.name, "comvenio")], "text": text},
                  tells=lambda book: book.answer("accepted", TITLE, A.name), effect={reply(A): [{"status": "accepted", "reply_message": text}]})
        cli.order(c, "Greta", "18", respond("Greta", A, "accepted", message="Noch ein Gruß."), {**from_host, "nichts": True, "nachricht_bleibt": True},
                  effect={reply(A): [{"status": "accepted", "reply_message": text}]})
        cli.order(c, "Berta", "18", respond("Berta", B, "declined"), {**from_host, "einladung": "declined", "an": [(HOST.name, "comvenio")]},
                  tells=lambda book: book.answer("declined", TITLE, B.name), effect={reply(B): [{"status": "declined", "reply_message": None}]})
        c.answer("TV Auental sagt über den Link zu", sim.link("respond", sim.key(MAIL, TITLE), {"answer": "accepted", "expected_version": club(AUENTAL)["version"]}), 200)
        book.answer("accepted", TITLE, AUENTAL)
        book.settle(c)
        cli.read(c, "overview (Heiko)", "Heiko", "17", {"operation": "overview", "tournament_id": t}, sim.overview(t))

    def report(person: str, key: str, roster: list, **more) -> dict:
        return {"operation": "report", "tournament_id": t, "team_season_id": sim.stock[key]["season"], "request_id": rid(), "roster": roster, "notice": 1, **more}

    def reported(c, name: str, person: str, key: str, roster: list, says: dict, **more) -> None:  # a waiting report has no number behind its name yet
        team = TEAMS[key]
        done = cli.order(c, person, "18", report(person, key, roster, **more),
                         {**from_host, "an": [(HOST.name, "comvenio")], "status": "submitted", "name_öffentlich": public(key), "personen": len(roster), "hinweistext": 1, **YOUTH, **says},
                         tells=lambda book: book.answer("submitted", TITLE, team.club.name, public(key)))
        if done.result:
            ids[name] = done.result["ids"][0]
            c.eq(f"{name}: in der Datenbank", sim.rows(f"select team_name, status, roster_count, notice->>'version' as notice from t2_club_team where id = '{ids[name]}'"), [
                {"team_name": team.name, "status": "submitted", "roster_count": len(roster), "notice": "1"}])

    with run.step("Gero, Karl, Gustav, Bodo", "WEG-6", "18 teams und report: melden, was jemand melden darf") as (c, out):
        for person, guest, may in (("Gero", A, ["Herren I", "Löwen vom Kogelhuber"]), ("Karl", A, ["Herren I"]), ("Bodo", B, ["Dachse", "Erste"])):
            there = sim.member(person, "GET", f"/clubs/{guest.id}/tournament-teams", sport="football").body
            got = cli.read(c, f"teams ({person})", person, "18", {"operation": "teams", "sport": "football"}, there, at=lambda x: x["teams"])
            c.eq(f"{person} darf melden", sorted(x["name"] for x in got.get("teams", [])), may)
        season = sim.stock["loewen"]["season"]
        cli.read(c, "teams mit Kader", "Gero", "18", {"operation": "teams", "team_season_id": season}, sim.member("Gero", "GET", f"/team-seasons/{season}/tournament-roster").body, at=lambda x: x["team"])
        reported(c, "loewen", "Gero", "loewen", sim.squad("loewen", 8, 0, (1,)), {"freigabe": False}, roster_public_ok=False)
        reported(c, "tiger", "Gustav", "tiger", sim.squad("tiger", 5), {"hinweise": ["Kader zu klein"]})
        reported(c, "dachse", "Bodo", "u11-b", sim.squad("u11-b"), {})
        c.eq("FC Dachsbau hat damit zugesagt", club(B.name)["status"], "accepted")

    team_of = lambda name, person="Hanna": sim.team(ids[name], person)  # noqa: E731
    mine = lambda name, op, **more: {"operation": op, "team_id": ids[name], "expected_version": team_of(name)["version"], **more}  # noqa: E731
    subject = lambda key: {"gegenstand": TEAMS[key].name, "verein": TEAMS[key].club.name}  # noqa: E731
    roster_row = lambda name: f"select roster_count, jsonb_array_length(roster::jsonb) as there from t2_club_team where id = '{ids[name]}'"  # noqa: E731
    with run.step("Gustav, Gero, Bodo", "WEG-6", "18 roster, hide, show, withdraw: Kader ersetzen, eine Person verbergen, zurückziehen und neu melden") as (c, out):
        cli.order(c, "Gustav", "18", mine("tiger", "roster", roster=sim.squad("tiger"), notice=1), {**subject("tiger"), "personen": 9, "bisher": 5, "hinweistext": 1},
                  effect={roster_row("tiger"): [{"roster_count": 9, "there": 9}]})
        cli.order(c, "Gero", "18", mine("loewen", "hide", person=2), {**subject("loewen"), "verbirgt": 2, "personen": 8, "nummer": 3},
                  effect={f"select p.at - 1 as at from t2_club_team x, jsonb_array_elements(x.roster::jsonb) with ordinality as p(person, at) where x.id = '{ids['loewen']}' and (p.person->>'hide')::bool":
                          [{"at": 1}, {"at": 2}]})
        cli.read(c, "show (team_id)", "Gero", "18", {"operation": "show", "team_id": ids["loewen"]}, sim.call("Gero", "GET", f"/v2/club-teams/{ids['loewen']}", club_id=A.id).body)
        cli.order(c, "Bodo", "18", mine("dachse", "withdraw"), {**subject("u11-b"), "status": "withdrawn", "an": [(HOST.name, "")], "gelöscht": 10, "rückt_nach": True},
                  tells=lambda book: book.answer("withdrawn", TITLE, B.name, public("u11-b")), effect={roster_row("dachse"): [{"roster_count": 10, "there": 0}]})
        reported(c, "dachse", "Bodo", "u11-b", sim.squad("u11-b"), {})
        got = sim.link("teams", sim.key(MAIL, TITLE), {"team_name": "Mailkindela-Bande", "age_key": "U11", "roster": CHILDREN, "notice": 1, "request_id": rid()})
        c.answer("TV Auental meldet über den Link", got, 201)
        ids["auental"] = got.body["ids"][0]
        book.answer("submitted", TITLE, AUENTAL, f"{AUENTAL} U11")
        book.mail(MAIL, "received", TITLE)
        book.settle(c)

    def told_team(kind: str, person: str, key: str, second: bool = False):
        return lambda book: book.notice(TEAM, kind, TEAMS[key].club, TITLE, [person], team=public(key, second))

    status = lambda *names: f"select {', '.join(f'(select status from t2_club_team where id = {chr(39)}{ids[n]}{chr(39)}) as {n}' for n in names)}"  # noqa: E731
    with run.step("Heiko (Teilnehmende verwalten), Hanna", "WEG-7", "17 team, confirm, add_team, waitlist, reject: bis das Turnier voll ist") as (c, out):
        for name in ("loewen", "tiger", "auental"):
            cli.read(c, f"team ({name})", "Heiko", "17", {"operation": "team", "team_id": ids[name]}, team_of(name, "Heiko"))
        cli.order(c, "Heiko", "17", mine("loewen", "confirm"), {**subject("loewen"), "status": "confirmed", "an": [(A.name, "")], "name_öffentlich": public("loewen"), **YOUTH},
                  tells=told_team("confirmed", "Gero", "loewen"), effect={status("loewen", "tiger"): [{"loewen": "confirmed", "tiger": "submitted"}]})
        cli.order(c, "Hanna", "17", mine("auental", "confirm"), {"gegenstand": "Mailkindela-Bande", "verein": AUENTAL, "status": "confirmed", "an": [(AUENTAL, "")],
                                                                "name_öffentlich": f"{AUENTAL} U11", **YOUTH}, tells=lambda book: book.mail(MAIL, "confirmed", TITLE))
        cli.refused(c, "Warteliste bei freien Plätzen", "Hanna", "17", mine("tiger", "waitlist"), "CONFLICT", "noch ein Platz frei", at_confirm=True)
        done = cli.order(c, "Hanna", "17", {"operation": "add_team", "tournament_id": t, "request_id": rid(), "team_season_id": sim.stock["u11-host"]["season"],
                                            "roster": sim.squad("u11-host"), "notice": 1},
                         {**head, "für": None, "status": "confirmed", "name_öffentlich": public("u11-host"), "personen": 8, "hinweistext": 1, **YOUTH})
        ids["own"] = done.result["ids"][0]
        c.eq("voll", sim.overview(t)["places"], {"max": 3, "confirmed": 3, "free": 0})
        cli.order(c, "Heiko", "17", mine("tiger", "waitlist"), {**subject("tiger"), "status": "waitlist", "an": [(A.name, "")]}, tells=told_team("waitlisted", "Gustav", "tiger", True),
                  effect={status("tiger"): [{"tiger": "waitlist"}]})
        why = "Leider sind alle Plätze vergeben."
        cli.order(c, "Heiko", "17", mine("dachse", "reject", message=why), {**subject("u11-b"), "status": "rejected", "an": [(B.name, "")], "gelöscht": 10, "text": why},
                  tells=told_team("rejected", "Bodo", "u11-b"), effect={roster_row("dachse"): [{"roster_count": 10, "there": 0}], status("dachse"): [{"dachse": "rejected"}]})
        for name, chosen, called in (("bruckfeld", {"invitation_id": club(later)["invitation_id"]}, later), ("neuling", {"name": "ESV Neuling"}, "ESV Neuling")):
            done = cli.order(c, "Hanna", "17", {"operation": "add_team", "tournament_id": t, "request_id": rid(), "club": chosen, "team_name": "Bambini von Nebenan", "age_key": "U11", "waitlist": True},
                             {**head, "für": called, "status": "waitlist", "name_öffentlich": f"{called} U11", "personen": 0, **YOUTH, "hinweise": ["Kader fehlt"]})
            ids[name] = done.result["ids"][0]

    with run.step("Hanna (Turnierleitung)", "WEG-7", "17 withdraw: eine bestätigte Mannschaft herausnehmen, die Warteliste rückt nach") as (c, out):
        def tells(book) -> None:
            book.mail(MAIL, "withdrawn", TITLE)
            told_team("promoted", "Gustav", "tiger", True)(book)
        cli.order(c, "Hanna", "17", mine("auental", "withdraw"), {"gegenstand": "Mailkindela-Bande", "verein": AUENTAL, "status": "withdrawn", "an": [(AUENTAL, "")], "wenn_selbst": True,
                                                                 "gelöscht": len(CHILDREN), "rückt_nach": True}, tells=tells,
                  effect={status("auental", "tiger", "bruckfeld", "neuling"): [{"auental": "withdrawn", "tiger": "confirmed", "bruckfeld": "waitlist", "neuling": "waitlist"}],
                          roster_row("auental"): [{"roster_count": len(CHILDREN), "there": 0}]})
        cli.order(c, "Hanna", "17", mine("neuling", "withdraw"), {"gegenstand": "Bambini von Nebenan", "verein": "ESV Neuling", "status": "withdrawn", "gelöscht": 0, "rückt_nach": True},
                  effect={status("neuling", "bruckfeld"): [{"neuling": "withdrawn", "bruckfeld": "waitlist"}]})
        out["übersicht"] = cli.read(c, "overview", "Hanna", "17", {"operation": "overview", "tournament_id": t}, sim.overview(t))

    everybody = {"je_nach_stand": sorted([A.name, B.name, HOST.name, AUENTAL, later]), "selbst": ["ESV Neuling"]}  # nobody declined or was taken back
    with run.step("Hanna (Turnierleitung)", "WEG-8", "03 update: Beginn und Ort verlegen; die Vorschau nennt, wer davon hören kann") as (c, out):
        def tells(book) -> None:  # who has a running report, or accepted and reported nothing yet (v1.1, section 9)
            book.notice(CHG, "moved", A, TITLE, ["Greta", "Gustav", "Gero"])
            book.notice(CHG, "moved", HOST, TITLE, exp.team_managers(HOST))
            book.mail(bruck2, "moved", TITLE)
        now = version()
        cli.order(c, "Hanna", "03", {"operation": "update", "tournament_id": t, "expected_version": now, "changes": {"starts_at": day(61), "venue": "Ausweichplatz am Kanal"}},
                  {"stand": now, "ändert": ["Ort ändern"], "beginn": berlin(day(61)), "je_nach_stand": sorted([A.name, HOST.name, later])}, tells=tells,
                  effect={row("venue, starts_at at time zone 'UTC' as starts_at"): [{"venue": "Ausweichplatz am Kanal", "starts_at": day(61)[:-1]}]})
        now = version()
        cli.order(c, "Hanna", "03", {"operation": "update", "tournament_id": t, "expected_version": now, "changes": {"title": TITLE}}, {"stand": now, "ändert": ["Titel ändern"]})

    with run.step("Hanna (Turnierleitung)", "WEG-9", "05 cancel: absagen") as (c, out):
        def tells(book) -> None:  # everybody who accepted, reported or was invited (section 9); Bodo has no running report left
            book.notice(CHG, "cancelled", A, TITLE, ["Greta", "Gustav", "Gero"])
            book.notice(CHG, "cancelled", B, TITLE, ["Berta"])
            book.notice(CHG, "cancelled", HOST, TITLE, exp.team_managers(HOST))
            book.mail(MAIL, "cancelled", TITLE)
            book.mail(bruck2, "cancelled", TITLE)
        cli.order(c, "Hanna", "05", {"operation": "cancel", "tournament_id": t}, {**head, "ende": "absagen", **everybody}, tells=tells,
                  effect={row("status"): [{"status": "cancelled"}]})

    with run.step("Hanna (Turnierleitung)", "WEG-9", "03 delete: nach der Absage geht keine zweite Nachricht hinaus, alles Persönliche ist weg") as (c, out):
        cli.order(c, "Hanna", "03", {"operation": "delete", "tournament_id": t}, {**head, "ende": "löschen"})
        left = sim.rows(f"select (select count(*) from t2_club_team where tournament_id = '{t}' and jsonb_array_length(roster::jsonb) > 0) as kader, "
                        f"(select count(*) from t2_club_invitation where tournament_id = '{t}' and email is not null) as adressen, "
                        f"(select count(*) from t2_tournament where id = '{t}' and deleted_at is null) as turnier")
        c.eq("Kader, Adressen, Turnier danach", left, [{"kader": 0, "adressen": 0, "turnier": 0}])
    return t
