"""The scenes: Vera checks a list, imports it, and what must not happen. Expected values stand in erwartung.json ("werte"),
written from the contract member-import v1.1."""
from __future__ import annotations

import closing
import ground
import world
from cli import ACTION, Cli, changed, one, prints, rows, state
from protocol import Run
from world import A, B, LIST, MEMBER, UNKNOWN

W = ground.EXPECT["werte"]
CHECK, IMPORT = 77, 6
HIDDEN = ("Fremdstadt", MEMBER["fritz"], B)
LISTED = {"rows": LIST}

people = """select first_name || ' ' || last_name as name, phone_number, birthdate::text as born, email, (select name from membership_statuses s where s.id = m.membership_status_id) as status,
  (select array_agg(joined_at::text || ' bis ' || coalesce(left_at::text, 'heute') order by joined_at) from membership_periods p where p.member_id = m.id and p.deleted_at is null) as times,
  (select count(*) from member_department_assignments d where d.member_id = m.id and d.deleted_at is null and d.department_id = %s) as tennis
  from members m where club_id = %s and deleted_at is null order by first_name"""


def stored(club: str = A) -> dict:
    """The members of a club as the tables hold them."""
    return {r.pop("name"): [r[k] for k in ("phone_number", "born", "email", "status", "times", "tennis")] for r in rows(people, world.DEPARTMENT["tennis"], club)}


def told(result: dict, key: str) -> list:
    """What an answer says about each row."""
    return [[r["row_index"], r["result"], r["changes"], r["departments_added"], r["notice"] or r["reason"], len(r[key])] for r in result.get("rows", [])]


def counts(result: dict) -> dict:
    return {k: v for k, v in result.items() if isinstance(v, int)}


def stores(call: dict) -> bool:
    """The one order that puts something into the list."""
    return call["method"] == "POST" and call["path"].endswith("/members/import/bulk") and call["body"].get("preview") is not True


class Scenes:
    def __init__(self, run: Run, cli: Cli):
        self.run, self.cli = run, cli

    def check(self) -> None:
        want = W["PRUEF-1"]
        with self.run.step("vera", "PRUEF-1", "die Liste prüfen: je Zeile, was der Import damit täte") as (c, out):
            before, since = prints(), self.cli.place()
            got = self.cli.read(c, "vera", CHECK, LISTED)
            c.eq("Zahlen", counts(got), want["zahlen"])
            for said, expected in zip(told(got, "possible_members"), want["zeilen"], strict=True):
                c.eq(f"Zeile {expected[0]}", said, expected)
            eva = got["rows"][2]["possible_members"][0]
            c.eq("wer es sein könnte", eva, {"member_id": MEMBER["eva"], "first_name": "Eva", "last_name": "Huber", "birthdate": "1970-01-05", "email": None, "matched_by": "name_only"})
            c.eq("gespeichert", changed(before), [])
            c.eq("schreibend gefragt", self.cli.writes(self.cli.asked(since)), [])
            c.eq("verrät den anderen Verein", [x for x in ("Fremdstadt", B) if x in str(got)], [])
            out["antwort"] = got

    def limits(self) -> None:
        many = [{"row_index": n, "first_name": "P", "last_name": f"Q{n}"} for n in range(101)]
        with self.run.step("vera", "GRENZ-1", "Listen, die nicht gehen") as (c, out):
            said = {}
            for what, order, code, reason in (
                ("101 Zeilen", {"rows": many}, "VALIDATION_FAILED", None),
                ("dieselbe Zeilennummer zweimal", {"rows": [many[0], many[0]]}, "VALIDATION_FAILED", None),
                ("ein Tag, den es nicht gibt", {"rows": [{**many[0], "joined_at": "2026-02-30"}]}, "VALIDATION_FAILED", None),
                ("alle anderen als ausgetreten vermerken", {**LISTED, "reconcile_absent_members": True}, "VALIDATION_FAILED", None),
                ("keine Zeile lässt sich speichern", {"rows": [LIST[2], LIST[3], LIST[5]]}, "CONFLICT", "import_nothing_to_store"),
                ("ein unbekanntes Mitglied", {"rows": [{**LIST[4], "merge_member_id": UNKNOWN}]}, "CONFLICT", "import_nothing_to_store"),
            ):
                got = self.cli.refused(c, "vera", IMPORT, order, code, reason, what=what)
                c.eq(f"{what}: verrät den anderen Verein", [x for x in HIDDEN if x in got.out + got.err], [])
                said[what] = got.said
            out.update(said)
        with self.run.step("tina", "RECHT-1", "ohne das Recht, Mitglieder zu verwalten") as (c, out):
            for action in (CHECK, IMPORT):
                got = self.cli.refused(c, "tina", action, LISTED, "ACTION_NOT_LISTED", what=ACTION[action])
                c.eq("verrät Mitglieder", [x for x in ("Huber", "1970") if x in got.out + got.err], [])
                out[ACTION[action]] = got.said

    def outdated(self) -> None:
        with self.run.step("vera", "STAND-1", "zwischen Vorschau und Bestätigung ändert jemand anderes etwas") as (c, out):
            for what, sql in (("Eva kommt ihr zuvor und trägt Nora ein", f"insert into members (id, club_id, first_name, last_name, birthdate, created_by, is_active, created_at) values ('{world.uid('early')}', '{A}', 'Nora', 'Neu', '1990-05-17', '{A}', true, now())"),
                              ("Anna heißt inzwischen anders", f"update members set last_name = 'Berger' where id = '{MEMBER['anna']}'"),
                              ("Max ist gelöscht", f"update members set deleted_at = now() where id = '{MEMBER['max']}'")):
                got = self.cli.refused(c, "vera", IMPORT, LISTED, "CONFLICT", "member_preview_outdated", between=lambda sql=sql: rows(sql), what=what)
                out[what] = got.said
                rows(f"delete from members where id = '{world.uid('early')}'")
                rows(f"update members set last_name = 'Beispiel' where id = '{MEMBER['anna']}'")
                rows(f"update members set deleted_at = null where id = '{MEMBER['max']}'")

    def imports(self) -> None:
        want = W["LISTE-1"]
        with self.run.step("vera", "LISTE-1", "importieren: Vorschau, Bestätigung, Tabellen") as (c, out):
            c.eq("vorher", stored(), want["vorher"])
            foreign = stored(B)
            since = self.cli.place()
            got = self.cli.order(c, "vera", IMPORT, LISTED, count=("imports", 3))
            shown, done = self.cli.last
            c.eq("Vorschau", shown.preview, want["vorschau"])
            c.eq("Zahlen", counts(got), want["zahlen"])
            c.eq("je Zeile dasselbe, was die Prüfung sagte", told(got, "possible_member_ids"), [[n, "imported" if r == "new" else r, *more] for n, r, *more in W["PRUEF-1"]["zeilen"]])
            c.eq("danach", stored(), want["danach"])
            c.eq("der andere Verein", stored(B), foreign)
            c.eq("Aufträge zum Speichern", len([x for x in self.cli.asked(since) if stores(x)]), 1)
            c.eq("Kontaktdaten in der Antwort", [x for x in ("example.org", "0851") if x in done.out], [])
            out.update(vorschau=shown.preview, antwort=got)
        with self.run.step("vera", "LISTE-2", "dieselbe Bestätigung und dieselbe Liste noch einmal") as (c, out):
            before, since = prints(), self.cli.place()
            again = self.cli.confirm("vera", shown)
            c.eq("Aufträge zum Speichern", len([x for x in self.cli.asked(since) if stores(x)]), 0)
            c.eq("geändert", changed(before), [])
            got = self.cli.read(c, "vera", CHECK, LISTED)
            c.eq("je Zeile", [row[:4] for row in told(got, "possible_members")], W["LISTE-2"]["zeilen"])
            c.eq("Vorschau", self.cli.preview(c, "vera", IMPORT, LISTED).preview, W["LISTE-2"]["vorschau"])
            out.update(bestaetigung=repr(again)[:400], antwort=got)

    def lost(self) -> None:
        with self.run.step("vera", "LEER-1", "die Antwort auf den Import geht verloren") as (c, out):
            order = {"rows": [{"row_index": 1, "first_name": "Lena", "last_name": "Leitung", "birthdate": "1999-09-09", "joined_at": "2026-05-01"}]}
            shown = self.cli.preview(c, "vera", IMPORT, order)
            state(fault={"match": "POST member/members/import/bulk", "body": '"preview": ?false', "how": "lost"})
            got = self.cli.confirm("vera", shown)
            c.eq("Ausgang unbekannt", (got.code != 0, got.refusal[0]), (True, "OUTCOME_UNKNOWN"))
            c.eq("Lena steht einmal in der Liste", one("select count(*) n from members where first_name = 'Lena'")["n"], 1)
            found = self.cli.read(c, "vera", CHECK, order)
            c.eq("die Prüfung zeigt, dass sie schon da ist", [found["rows"][0]["result"], len(found["rows"][0]["possible_members"])], ["duplicate", 1])
            self.cli.refused(c, "vera", IMPORT, order, "CONFLICT", "import_nothing_to_store", what="dieselbe Liste noch einmal")
            out["gelesen"] = got.said

    def full(self) -> None:
        with self.run.step("vera", "MENGE-1", "100 Zeilen auf einmal, je zwei Zeiträume für 50 Personen") as (c, out):
            who = [{"first_name": "Person", "last_name": f"Nr{n:03}", "birthdate": f"19{40 + n % 50}-03-04", "department_names": ["Tennis"]} for n in range(50)]
            order = {"rows": [{**person, "row_index": 2 * n + at, **times} for n, person in enumerate(who)
                              for at, times in enumerate(({"joined_at": "2001-01-01", "left_at": "2005-12-31"}, {"joined_at": "2010-01-01"}))]}
            got = self.cli.order(c, "vera", IMPORT, order, count=("imports", 100))
            shown, done = self.cli.last
            c.eq("Zahlen", counts(got), W["MENGE-1"]["zahlen"])
            there = [person for name, person in stored().items() if name.startswith("Person ")]
            c.eq("Personen", len(there), 50)
            c.eq("Zeiträume und Abteilung", [p for p in there if p[4:] != [["2001-01-01 bis 2005-12-31", "2010-01-01 bis heute"], 1]], [])
            c.ok("Vorschau unter 1.000 Zeichen", len(shown.preview) <= 1000, len(shown.preview))
            c.ok("unter 60 Sekunden", done.took < 60, done.took)
            out.update(vorschau=shown.preview, sekunden=[round(shown.took, 1), round(done.took, 1)])

    def summary(self, refused: str, hosts: str) -> None:
        closing.everything(self.run, self.cli, W, refused, hosts, words="row|rows|import_check|list", keys=("merge_member_id", "force_new"))


ORDER = ("check", "limits", "outdated", "imports", "lost", "full")
