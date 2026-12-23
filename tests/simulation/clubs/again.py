"""EIN: invitations that reach nobody. Contract section 3: a club that is there already, the own club, an address twice,
two messages within 72 hours or a club that wants no more mails gets nothing. The preview must not promise otherwise:
what only the service knows it names under a condition, and the result says per club what became of it."""
from __future__ import annotations

import datetime as dt

import expected as exp
from cli import rid
from expected import INV
from sim import day
from world import A, B, HOST, OTHER

TITLE, SECOND = "Lindenauer Einladungscup", "Lindenauer Zweitcup"
ADLER, ZEISIG, LERCHE = "SV Adlerhorst", "TSV Zeisigbach", "DJK Lerchenau"
MAILS = {ADLER: "info@sv-adlerhorst.example", ZEISIG: "info@tsv-zeisigbach.example", LERCHE: "info@djk-lerchenau.example"}
MAYBE = lambda name: {"an": [(name, "mail")], "link": True, "vorbehalt": True}  # noqa: E731


def again(sim) -> None:
    run, book, cli = sim.run, sim.ledger, sim.cli
    cli.addresses.update({v: k for k, v in MAILS.items()})
    made = {}
    for title in (TITLE, SECOND):
        t = made[title] = cli.do("Hanna", "03", {"operation": "create", "title": title, "preset": "fussball_turnier", "starts_at": day(80), "venue": "Waldstadion"})["id"]
        cli.do("Hanna", "03", {"operation": "update", "tournament_id": t, "changes": {"age_key": "U11"}})
        cli.do("Hanna", "17", {"operation": "settings_set", "tournament_id": t, "expected_version": 1, "access": "invited"})
    t = made[TITLE]
    mail = lambda name: {"name": name, "email": MAILS[name], "address_source": "club_website"}  # noqa: E731
    order = lambda clubs, t=t: {"operation": "invite", "tournament_id": t, "request_id": rid(), "clubs": clubs}  # noqa: E731
    head = {"gegenstand": TITLE}
    results = lambda done: [x["result"] for x in (done.result or {}).get("results", [])]  # noqa: E731
    in_db = f"select count(*) as n from t2_club_invitation where tournament_id = '{t}'"

    with run.step("Hanna (Turnierleitung)", "EIN-1", "17 invite: zwei Vereine einladen, danach mit dem eigenen Verein und zwei schon Eingeladenen noch einmal") as (c, out):
        done = cli.order(c, "Hanna", "17", order([{"club_id": A.id}, mail(ADLER)]), {**head, "an": [(A.name, "comvenio"), (ADLER, "mail")], "link": True, "vorbehalt": True},
                         tells=lambda book: (book.notice(INV, "invited", A, TITLE, exp.team_managers(A)), book.mail(MAILS[ADLER], "invitation", TITLE)))
        c.eq("Ergebnis", results(done), ["created", "created"])
        done = cli.order(c, "Hanna", "17", order([{"club_id": A.id}, {"club_id": HOST.id}, {"club_id": B.id}]), {**head, "an": [(B.name, "comvenio")], "vorbehalt": True, "schon_dabei": [A.name], "eigener": "nicht"},
                         tells=lambda book: book.notice(INV, "invited", B, TITLE, exp.team_managers(B)), effect={in_db: [{"n": 3}]})
        c.eq("Ergebnis", results(done), ["exists", "own_club", "created"])

    with run.step("Hanna (Turnierleitung)", "EIN-2", "17 invite: ein Verein ohne Comvenio, der schon eingeladen ist") as (c, out):
        done = cli.order(c, "Hanna", "17", order([mail(ADLER)]), {**head, **MAYBE(ADLER)}, effect={in_db: [{"n": 3}]})
        c.eq("Ergebnis", results(done), ["exists"])

    with run.step("Hanna (Turnierleitung)", "EIN-3", "17 invite: derselbe Verein und dieselbe Adresse zweimal in einem Auftrag") as (c, out):
        twice = {"name": "Zeisig II", "email": MAILS[ZEISIG].upper(), "address_source": "club_website"}  # the same address in other letters
        done = cli.order(c, "Hanna", "17", order([{"club_id": OTHER.id}, {"club_id": OTHER.id.upper()}, mail(ZEISIG), twice]), {**head, "an": [(OTHER.name, "comvenio"), (ZEISIG, "mail")], "link": True, "vorbehalt": True},
                         tells=lambda book: (book.notice(INV, "invited", OTHER, TITLE, exp.team_managers(OTHER)), book.mail(MAILS[ZEISIG], "invitation", TITLE)))
        c.eq("Ergebnis", results(done), ["created", "exists", "created", "exists"])

    with run.step("Hanna (Turnierleitung)", "EIN-4", "17 invite, revoke: nach zwei Nachrichten in 72 Stunden kommt die dritte Einladung nicht an") as (c, out):
        revoke = lambda name: {"operation": "revoke", "tournament_id": t, "invitation_id": sim.club(t, name)["invitation_id"], "expected_version": sim.club(t, name)["version"]}  # noqa: E731
        for at in (1, 2):
            cli.do("Hanna", "17", revoke(ADLER))
            book.mail(MAILS[ADLER], "revoked", TITLE)
            book.settle(c)
            if at == 1:
                cli.do("Hanna", "17", order([mail(ADLER)]))
                book.mail(MAILS[ADLER], "invitation", TITLE)
                book.settle(c)
        done = cli.order(c, "Hanna", "17", order([mail(ADLER)]), {**head, **MAYBE(ADLER)})
        c.eq("Ergebnis", results(done), ["too_early"])
        until = [x.get("can_remind_at") for x in (done.result or {}).get("results", [])]
        c.ok("nennt, ab wann es wieder geht", until and until[0] and 0 < (dt.datetime.fromisoformat(until[0]) - dt.datetime.now(dt.timezone.utc)).total_seconds() <= 72 * 3600, until)

    with run.step("DJK Lerchenau (Link), Hanna", "EIN-5", "17 invite: ein Verein, der keine weiteren E-Mails möchte") as (c, out):
        cli.do("Hanna", "17", order([mail(LERCHE)]))
        book.mail(MAILS[LERCHE], "invitation", TITLE)
        book.settle(c)
        no = sim.link("respond", sim.key(MAILS[LERCHE], TITLE), {"answer": "declined", "no_more_invitations": True, "expected_version": sim.club(t, LERCHE)["version"]})
        c.answer("lehnt über den Link ab", no, 200)
        book.answer("declined", TITLE, LERCHE)
        book.settle(c)
        done = cli.order(c, "Hanna", "17", order([mail(LERCHE)], made[SECOND]), {"gegenstand": SECOND, **MAYBE(LERCHE)})
        c.eq("Ergebnis", results(done), ["no_more_invitations"])
