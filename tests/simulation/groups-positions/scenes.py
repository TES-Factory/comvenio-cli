"""The scenes. Every one compares what the command says with the database, with the roles the played role-service holds and
with what the neighbours received; the expected values stand in erwartung.json ("werte"), worked out before the run from
the rules of the member-service and the club-service."""
from __future__ import annotations

import datetime as dt
import json
import time
import urllib.error
import urllib.request

from jose import jwt

import closing
import identity
import world
from cli import Cli, changed, job_done, one, outside, prints, rows, same, sent_now, sent_since, state
from ground import EXPECT
from protocol import Check, Run
from world import A, B, DEPARTMENT, MEMBER, ORGAN, POSITION, ROLE, USER, day, name

W = EXPECT["werte"]
TODAY = day(0)
HIKERS, STAGE, OLD, HELPERS, MAY = "Wanderfreunde Musterbach", "Theatergruppe", "Alte Runde", "Helfer Sommerfest", "Geburtstagspost Mai"
THEIRS, THEIR_LIST = "Fremde Judorunde", "Fremder Verteiler"


def who(member_id) -> str | None:
    return next((k for k, v in MEMBER.items() if v == str(member_id)), None)


def german(iso: str) -> str:
    return f"{iso[8:10]}.{iso[5:7]}.{iso[:4]}"


def group(label: str) -> str:
    return str(one("select id from member_groups where name = %s and deleted_at is null", label)["id"])


def people(group_id: str) -> dict[str, tuple]:
    """Everybody in a group or list: (status, owner, admin, invited by)."""
    return {who(r["member_id"]): (str(r["status"]).lower(), r["is_owner"], r["is_admin"], who(r["invited_by"])) for r in rows("select * from member_group_memberships where group_id = %s", group_id)}


INVITED, INSIDE, OWNER = ("pending", False, False, "gerd"), ("accepted", False, False, "gerd"), ("accepted", True, True, None)


def terms(member: str) -> set[tuple]:
    """The terms that are not deleted: (position, start, end, active)."""
    return {(next(k for k, v in POSITION.items() if v == str(r["position_id"])), str(r["start_date"]), str(r["end_date"]) if r["end_date"] else None, r["is_active"])
            for r in rows("select * from member_position_assignments where member_id = %s and deleted_at is null", MEMBER[member])}


def everyone() -> set[tuple]:
    """Every term of the club that is not deleted: (member, position, start, end, active)."""
    names = {v: k for k, v in POSITION.items()}
    return {(who(r["member_id"]), names[str(r["position_id"])], str(r["start_date"]), str(r["end_date"]) if r["end_date"] else None, r["is_active"])
            for r in rows("select * from member_position_assignments where club_id = %s and deleted_at is null", A)}


def term(member: str, position: str, start: str = "") -> str:
    """The id of the newest term that is not deleted."""
    query = "select id from member_position_assignments where member_id = %s and position_id = %s and deleted_at is null and (%s = '' or start_date::text = %s) order by created_at desc"
    return str(one(query, MEMBER[member], POSITION[position], start, start)["id"])


def departments(member: str) -> set[str]:
    return {next(k for k, v in DEPARTMENT.items() if v == str(r["department_id"])) for r in rows("select * from member_department_assignments where member_id = %s and deleted_at is null", MEMBER[member])}


def in_department(member: str, department: str) -> str:
    return str(one("select id from member_department_assignments where member_id = %s and department_id = %s and deleted_at is null", MEMBER[member], DEPARTMENT[department])["id"])


def roles(member: str) -> set[tuple]:
    """What the role-service holds: (role, department or None, where it comes from)."""
    return {(r["role"], next((k for k, v in DEPARTMENT.items() if v == r["department_id"]), None), r["source_type"]) for r in state()["roles"] if r["member_id"] == MEMBER[member]}


POSITION_DELETE, GROUP_DELETE = "cai.club.35.position_delete", "cai.club.48.group_delete"
BY_POSITION, DERIVED = "position_assignment", "club_admin_role"


def app(person: str, method: str, path: str, body=None):
    """What somebody does in the app at the same time: straight to the member-service, as this person."""
    token = jwt.encode({"sub": USER[person], "iat": int(time.time()), "exp": int(time.time()) + 300}, identity.made_up("jwt"), algorithm="HS256")
    order = urllib.request.Request(f"http://127.0.0.1:{world.PORT['member']}/{path}", None if body is None else json.dumps(body).encode(),
                                   {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}, method=method)
    try:
        with urllib.request.urlopen(order, timeout=60) as got:
            text = got.read()
            return got.status, json.loads(text) if text else None
    except urllib.error.HTTPError as error:
        return error.code, None


def inside(path: str, body: dict) -> None:
    """A call between two services, with their key."""
    head = {"Content-Type": "application/json", "x-internal-api-key": identity.made_up("internal")}
    urllib.request.urlopen(urllib.request.Request(f"{world.PLAYED}/svc/{path}", json.dumps(body).encode(), head), timeout=30).read()


def rename(key: str, label: str) -> None:
    rows("update club_departments set name = %s where id = %s", label, DEPARTMENT[key])


def events(at: int) -> list[tuple]:
    """What went out since: (kind, what it says, to whom)."""
    who_is = {v: k for k, v in USER.items()}
    return sorted((x["kind"], x.get("item_type") or x.get("event_type") or "", x.get("title") or "", who_is.get(x.get("context_id") or x.get("user_id"), "")) for x in sent_since(at) if x["kind"] != "position-sync")


def synced(at: int) -> set[str]:
    """Positions whose organ was asked to bring its chat channels up to date."""
    return {next(k for k, v in POSITION.items() if v == p) for x in sent_since(at) if x["kind"] == "position-sync" for p in x["position_ids"]}


class Scenes:
    def __init__(self, run: Run, cli: Cli):
        self.run, self.cli = run, cli

    def asks(self, c: Check, since: int, *want: str) -> None:
        """Which writing orders the connector sent, slash at the end included; each once."""
        c.eq("schreibend gefragt", self.cli.writes(self.cli.asked(since)), list(want))

    # ------------------------------------------------------------------- evaluations, on the state before any change

    def evaluations(self) -> None:
        cli, spring, year, stat = self.cli, W["GEB-1"], W["GEB-2"], W["STAT-1"]
        with self.run.step("mia", "GEB-1", "Geburtstage eines Monats mit mehr als 50 Personen (73)") as (c, out):
            got = cli.read(c, "mia", 73, {"month": 5})
            c.eq("gezeigt und vollständig", (len(got["items"]), got["complete"]), (spring["gezeigt"], spring["vollstaendig"]))
            c.eq("nach Tagen sortiert", [x["birth_day"] for x in got["items"]], spring["tage"])
            names = {f"{x['first_name']} {x['last_name']}" for x in got["items"]}
            c.eq("nicht gezeigt", sorted({name(k) for k in MEMBER if k.startswith("mai")} - names), spring["fehlen"])
            c.eq("Felder", sorted({k for x in got["items"] for k in x}), ["birth_day", "birth_month", "first_name", "last_name"])
            want = {(name(k), int(world.MEMBERS[k][3][8:]), 5) for k in MEMBER if k.startswith("mai")}
            c.eq("Tag und Monat je Person", {(f"{x['first_name']} {x['last_name']}", x["birth_day"], x["birth_month"]) for x in got["items"]} - want, set())
        with self.run.step("mia", "GEB-2", "Geburtstage der nächsten Tage und eines anderen Monats (73)") as (c, out):
            listed = lambda order, person="mia": (lambda got: ([f"{x['first_name']} {x['last_name']}" for x in got["items"]], got["complete"]))(cli.read(c, person, 73, order))  # noqa: E731
            c.eq("14 Tage", listed({"days_ahead": 14}), (year["14 Tage"], True))
            c.eq("ohne Angabe 30 Tage", listed({}), (year["30 Tage"], True))
            c.eq("März", sorted(listed({"month": 3})[0]), sorted(year["März"]))
            c.eq("ein Monat ohne Geburtstag", listed({"month": 11}), ([], True))
            c.eq("der andere Verein sieht nur seine", listed({"month": 9}, "fritz"), (year["anderer Verein im September"], True))
            c.eq("Musterbach im September", listed({"month": 9}), ([], True))
        with self.run.step("mona", "STAT-1", "Statistik des Vereins und einer Abteilung (74)") as (c, out):
            for key, order in (("aktive", {}), ("alle", {"scope": "all"}), ("fussball", {"department_id": DEPARTMENT["fussball"]})):
                got = cli.read(c, "mona", 74, order)
                for field, value in stat[key].items():
                    there = got.get(field)
                    there = {x["label" if "label" in x else "name"]: x["count"] for x in there if x["count"]} if isinstance(there, list) else there
                    c.eq(f"{key}: {field}", there, value)
                c.eq(f"{key}: kein Name darin", [k for k in MEMBER if name(k) in json.dumps(got, ensure_ascii=False)], [])
            c.eq("mit dem Recht nur in der Abteilung", cli.read(c, "dora", 74, {"department_id": DEPARTMENT["fussball"]}).get("total_members"), stat["fussball"]["total_members"])
            out["ohne Recht"] = cli.refused(c, "mia", 74, {}, "ACTION_NOT_LISTED", what="74 als Mitglied").said
            out["andere Abteilung"] = cli.refused(c, "dora", 74, {"department_id": DEPARTMENT["tennis"]}, "PERMISSION_DENIED", what="74 für die andere Abteilung").said

    # ------------------------------------------------------------------- groups

    def groups(self) -> None:
        cli = self.cli
        with self.run.step("gerd", "GRUPP-1", "Gruppe anlegen, ansehen, umbenennen (51, 48, 49, 50, 52)") as (c, out):
            sent, since = sent_now(), cli.place()
            made = cli.write(c, "gerd", 51, {"group": {"name": "Wanderfreunde", "description": "Jeden ersten Sonntag"}})
            self.asks(c, since, "POST member/member-groups/")
            row = one("select * from member_groups where name = 'Wanderfreunde'")
            same(c, "gespeichert", {"name": "Wanderfreunde", "description": "Jeden ersten Sonntag", "club_id": A, "created_by": MEMBER["gerd"]}, row)
            c.eq("Antwort", (made.get("id"), made.get("name"), made.get("group_type")), (str(row["id"]), "Wanderfreunde", "group"))
            c.eq("wem sie gehört", people(made["id"]), {"gerd": OWNER})
            for person, mine in (("gerd", ("member", True, True)), ("mia", (None, False, False)), ("omar", (None, False, False))):
                c.eq(f"Liste für {person}", [(x["name"], x["my_status"], x["my_is_owner"], x["my_is_admin"]) for x in cli.read(c, person, 48, {})], [("Wanderfreunde", *mine)])
            changed_ = cli.write(c, "gerd", 52, {"group_id": made["id"], "changes": {"name": HIKERS}})
            c.eq("umbenannt, der Rest bleibt", (changed_.get("name"), one("select name, description from member_groups where id = %s", made["id"])), (HIKERS, {"name": HIKERS, "description": "Jeden ersten Sonntag"}))
            cli.write(c, "gerd", 52, {"group_id": made["id"], "changes": {"description": None}})
            shown = cli.read(c, "mia", 49, {"group_id": made["id"]})
            c.eq("einzeln", (shown.get("name"), shown.get("description"), shown.get("group_type")), (HIKERS, None, "group"))
            listed = cli.read(c, "gerd", 50, {"group_id": made["id"]})
            c.eq("Personen", [(who(x["member_id"]), x["status"], x["is_owner"], x["is_admin"]) for x in listed["items"]], [("gerd", "member", True, True)])
            c.eq("niemand benachrichtigt", sent_since(sent), [])
            cli.write(c, "gerd", 51, {"group": {"name": STAGE}})
        with self.run.step("gerd", "GRUPP-2", "Einladen, annehmen, ablehnen (54, 55, 56)") as (c, out):
            sent, hikers = sent_now(), group(HIKERS)
            for member in ("mia", "tim", "lena", "max_ohne"):
                got = cli.write(c, "gerd", 54, {"group_id": hikers, "member_id": MEMBER[member]})
                c.eq(f"{member} eingeladen", (who(got["member_id"]), got["status"], got["is_admin"]), (member, "invited", False))
            c.eq("gespeichert", people(hikers), {"gerd": OWNER, "mia": INVITED, "tim": INVITED, "lena": INVITED, "max_ohne": INVITED})
            c.eq("Einladen benachrichtigt niemanden", sent_since(sent), [])
            c.eq("Liste für mia", [(x["name"], x["my_status"]) for x in cli.read(c, "mia", 48, {}) if x["my_status"]], [(HIKERS, "pending")])
            c.eq("wer eingeladen ist, sieht die Personen noch nicht", cli.refused(c, "mia", 50, {"group_id": hikers}, "PERMISSION_DENIED").code != 0, True)
            got = cli.write(c, "mia", 55, {"group_id": hikers})
            c.eq("angenommen", (who(got["member_id"]), got["status"]), ("mia", "member"))
            c.eq("Mitteilung an mia selbst", events(sent), [("feed", "GROUP_JOINED", f"Gruppe beigetreten: {HIKERS}", "mia")])
            c.eq("mia sieht die Personen", {who(x["member_id"]): x["status"] for x in cli.read(c, "mia", 50, {"group_id": hikers})["items"]}, {"gerd": "member", "mia": "member", "tim": "invited", "lena": "invited", "max_ohne": "invited"})
            gone = cli.order(c, "tim", 56, {"group_id": hikers}, (f"Lehnt deine Einladung in die Gruppe „{HIKERS}“ ab.", "nur über die Leitung der Gruppe"), ("deletes", 1))
            c.eq("Antwort", (gone.get("removed"), gone.get("group_id")), (True, hikers))
            c.eq("danach", people(hikers), {"gerd": OWNER, "mia": INSIDE, "lena": INVITED, "max_ohne": INVITED})
            out["zweimal"] = cli.refused(c, "tim", 56, {"group_id": hikers}, "CONFLICT", "group_invitation_missing").said
            out["ohne Einladung"] = cli.refused(c, "tim", 55, {"group_id": hikers}, "CONFLICT", "group_invitation_missing").said
            out["schon dabei"] = cli.refused(c, "gerd", 54, {"group_id": hikers, "member_id": MEMBER["mia"]}, "CONFLICT", "group_already_listed").said
            out["schon eingeladen"] = cli.refused(c, "gerd", 54, {"group_id": hikers, "member_id": MEMBER["lena"]}, "CONFLICT", "group_already_listed").said
        with self.run.step("nora", "GRUPP-3", "Um Aufnahme bitten: nur die Leitung nimmt auf (55, 54, 56, 58)") as (c, out):
            hikers = group(HIKERS)
            for person in ("nora", "dora", "tim"):
                c.eq(f"{person} bittet in der App", app(person, "POST", f"member-groups/{hikers}/request")[0], 201)
            c.eq("Anfragen in der Liste", {who(x["member_id"]) for x in cli.read(c, "gerd", 50, {"group_id": hikers})["items"] if x["status"] == "requested"}, {"nora", "dora", "tim"})
            out["eigene Bitte"] = cli.refused(c, "nora", 55, {"group_id": hikers}, "CONFLICT", "group_request_open").said
            c.eq("mia leitet nicht", cli.refused(c, "mia", 54, {"group_id": hikers, "member_id": MEMBER["dora"]}, "PERMISSION_DENIED").code != 0, True)
            sent = sent_now()
            got = cli.write(c, "gerd", 54, {"group_id": hikers, "member_id": MEMBER["dora"]})
            c.eq("die Leitung nimmt auf", (who(got["member_id"]), got["status"], people(hikers)["dora"]), ("dora", "member", ("accepted", False, False, None)))
            c.eq("aufgenommen ohne Mitteilung", sent_since(sent), [])
            cli.order(c, "nora", 56, {"group_id": hikers}, ("Hast du selbst um Aufnahme gebeten, ziehst du damit deine Anfrage zurück.",), ("deletes", 1))
            got = cli.order(c, "gerd", 58, {"group_id": hikers, "member_id": MEMBER["tim"]}, (f"Lehnt die Anfrage von Tim Thaler zur Gruppe „{HIKERS}“ ab.", "nicht benachrichtigt"), ("deletes", 1))
            c.eq("Antwort", (got.get("removed"), who(got.get("member_id"))), (True, "tim"))
            c.eq("danach", set(people(hikers)), {"gerd", "mia", "lena", "max_ohne", "dora"})
        with self.run.step("gerd", "GRUPP-4", "Verwaltung geben und nehmen (59, 60)") as (c, out):
            hikers = group(HIKERS)
            got = cli.write(c, "gerd", 59, {"group_id": hikers, "member_id": MEMBER["mia"]})
            c.eq("mia verwaltet", (got["is_admin"], got["is_owner"], people(hikers)["mia"]), (True, False, ("accepted", False, True, "gerd")))
            cli.write(c, "mia", 52, {"group_id": hikers, "changes": {"description": "Treffpunkt Vereinsheim"}})
            cli.write(c, "mia", 54, {"group_id": hikers, "member_id": MEMBER["karl"]})
            c.eq("mia lädt ein", people(hikers)["karl"], ("pending", False, False, "mia"))
            for action, order in ((59, {"member_id": MEMBER["dora"]}), (60, {"member_id": MEMBER["mia"]}), (53, {})):
                cli.all_refused(c, "mia", [("Verwaltung reicht nicht", action, {"group_id": hikers, **order})], ["PERMISSION_DENIED"])
            out["eingeladen"] = cli.refused(c, "gerd", 59, {"group_id": hikers, "member_id": MEMBER["lena"]}, "VALIDATION_FAILED", "group_member_unknown").said
            out["wem sie gehört"] = cli.refused(c, "gerd", 60, {"group_id": hikers, "member_id": MEMBER["gerd"]}, "CONFLICT", "group_owner_stays").said
            cli.write(c, "gerd", 59, {"group_id": hikers, "member_id": MEMBER["dora"]})
            got = cli.write(c, "gerd", 60, {"group_id": hikers, "member_id": MEMBER["dora"]})
            c.eq("dora wieder ohne Verwaltung", (got["is_admin"], people(hikers)["dora"]), (False, ("accepted", False, False, None)))
            cli.refused(c, "dora", 52, {"group_id": hikers, "changes": {"name": "Anders"}}, "PERMISSION_DENIED")
        with self.run.step("mia", "GRUPP-5", "Austreten und herausnehmen (57, 58)") as (c, out):
            hikers, sent = group(HIKERS), sent_now()
            out["wem sie gehört"] = cli.refused(c, "gerd", 57, {"group_id": hikers}, "CONFLICT", "group_owner_stays").said
            cli.refused(c, "mia", 58, {"group_id": hikers, "member_id": MEMBER["gerd"]}, "CONFLICT", "group_owner_stays")
            out["nicht dabei"] = cli.refused(c, "tim", 57, {"group_id": hikers}, "CONFLICT", "group_not_joined").said
            cli.order(c, "mia", 57, {"group_id": hikers}, (f"Du verlässt die Gruppe „{HIKERS}“.", "gibst du auch die Verwaltung der Gruppe ab"), ("deletes", 1))
            cli.order(c, "gerd", 58, {"group_id": hikers, "member_id": MEMBER["dora"]}, (f"Entfernt Dora Dorn aus der Gruppe „{HIKERS}“.", "bleibt Mitglied des Vereins"), ("deletes", 1))
            cli.order(c, "gerd", 58, {"group_id": hikers, "member_id": MEMBER["lena"]}, (f"Zieht die offene Einladung von Lena Lang zur Gruppe „{HIKERS}“ zurück.",), ("deletes", 1))
            out["nicht in der Gruppe"] = cli.refused(c, "gerd", 58, {"group_id": hikers, "member_id": MEMBER["ida"]}, "VALIDATION_FAILED", "group_member_unknown").said
            c.eq("danach", set(people(hikers)), {"gerd", "max_ohne", "karl"})
            c.eq("alle noch im Verein", len(rows("select 1 from members where id = any(%s::uuid[]) and deleted_at is null", [MEMBER[k] for k in ("mia", "dora", "lena")])), 3)
            c.eq("niemand benachrichtigt", sent_since(sent), [])
        with self.run.step("gerd", "GRUPP-6", "Eine Gruppe löschen (53)") as (c, out):
            old = cli.write(c, "gerd", 51, {"group": {"name": OLD}})["id"]
            for member in ("tim", "mia"):
                cli.write(c, "gerd", 54, {"group_id": old, "member_id": MEMBER[member]})
            cli.write(c, "tim", 55, {"group_id": old})
            got = cli.order(c, "gerd", 53, {"group_id": old}, (f"Löscht die Gruppe „{OLD}“ mit 2 Mitgliedern.", "auch offene Einladungen"), ("deletes", 1))
            c.eq("Antwort", got, {"deleted": True, "id": old})
            c.eq("Datenbank", one("select deleted_at is not null as gone, is_active from member_groups where id = %s", old), {"gone": True, "is_active": False})
            for person in ("gerd", "tim", "mia"):
                c.eq(f"nicht mehr in der Liste von {person}", [x["name"] for x in cli.read(c, person, 48, {}) if x["name"] == OLD], [])
            cli.refused(c, "gerd", 49, {"group_id": old}, "NOT_FOUND")
        with self.run.step("gerd", "GRUPP-7", "Zwischen Vorschau und Bestätigung ändert sich die Gruppe (53, 56, 57, 58)") as (c, out):
            stage = group(STAGE)
            for member in ("max", "tim", "max_ohne"):
                cli.write(c, "gerd", 54, {"group_id": stage, "member_id": MEMBER[member]})
            why = ("CONFLICT", "member_preview_outdated")
            named_ = lambda label: lambda: app("gerd", "PATCH", f"member-groups/{stage}", {"name": label})  # noqa: E731
            out["53"] = cli.refused(c, "gerd", 53, {"group_id": stage}, *why, between=named_("Theaterfreunde")).said
            cli.refused(c, "tim", 56, {"group_id": stage}, *why, between=named_(STAGE))
            cli.refused(c, "gerd", 58, {"group_id": stage, "member_id": MEMBER["tim"]}, *why, between=lambda: app("tim", "POST", f"member-groups/{stage}/accept-invite"))
            cli.refused(c, "tim", 57, {"group_id": stage}, *why, between=lambda: app("gerd", "POST", f"member-groups/{stage}/promote/{MEMBER['tim']}"))
            cli.refused(c, "gerd", 53, {"group_id": stage}, *why, between=lambda: app("gerd", "POST", f"member-groups/{stage}/invite/{MEMBER['mia']}"))
            cli.write(c, "max", 55, {"group_id": stage})
            c.eq("Stand der Theatergruppe", people(stage), {"gerd": OWNER, "max": INSIDE, "tim": ("accepted", False, True, "gerd"), "max_ohne": INVITED, "mia": INVITED})

    # ------------------------------------------------------------------- distribution lists

    def lists(self) -> None:
        cli = self.cli
        with self.run.step("gerd", "VERT-1", "Verteiler anlegen, füllen, eine Person herausnehmen (51, 61, 62, 63)") as (c, out):
            sent = sent_now()
            made = cli.write(c, "gerd", 51, {"group": {"name": HELPERS, "group_type": "distribution_list"}})
            c.eq("Antwort", (made.get("name"), made.get("group_type")), (HELPERS, "distribution_list"))
            c.eq("niemand steht darin", people(made["id"]), {})
            c.eq("eigene Verteiler", [x["name"] for x in cli.read(c, "gerd", 61, {})], [HELPERS])
            c.eq("nicht bei den Gruppen", [x["name"] for x in cli.read(c, "gerd", 48, {}) if x["name"] == HELPERS], [])
            first = cli.order(c, "gerd", 62, {"group_id": made["id"], "member_ids": [MEMBER["ida"], MEMBER["max_ohne"]]}, (f"Nimmt 2 Mitglieder in den Verteiler „{HELPERS}“ auf: Ida Kern, Max Muster.", "den Verteiler siehst nur du"), ("creates", 2))
            c.eq("aufgenommen", (first.get("complete"), first.get("added_count"), {who(x) for x in first.get("added_ids", [])}), (True, 2, {"ida", "max_ohne"}))
            more = cli.order(c, "gerd", 62, {"group_id": made["id"], "member_ids": [MEMBER["ida"], MEMBER["tim"]]}, ("Nimmt 1 Mitglied in den Verteiler", "Tim Thaler", "1 Mitglied steht schon darin."), ("creates", 1))
            c.eq("nur die neue Person", ([who(x) for x in more.get("added_ids", [])], [who(x) for x in more.get("already_listed_ids", [])]), (["tim"], ["ida"]))
            out["alle schon da"] = cli.refused(c, "gerd", 62, {"group_id": made["id"], "member_ids": [MEMBER["tim"], MEMBER["ida"]]}, "CONFLICT", "distribution_already_listed").said
            c.eq("Personen", {who(x["member_id"]) for x in cli.read(c, "gerd", 50, {"group_id": made["id"]})["items"]}, {"ida", "max_ohne", "tim"})
            cli.order(c, "gerd", 63, {"group_id": made["id"], "member_id": MEMBER["tim"]}, (f"Nimmt Tim Thaler aus dem Verteiler „{HELPERS}“.", "nicht benachrichtigt"), ("deletes", 1))
            c.eq("danach", set(people(made["id"])), {"ida", "max_ohne"})
            out["nicht darin"] = cli.refused(c, "gerd", 63, {"group_id": made["id"], "member_id": MEMBER["tim"]}, "VALIDATION_FAILED", "group_member_unknown").said
            c.eq("niemand benachrichtigt", sent_since(sent), [])
        with self.run.step("gerd", "VERT-2", "52 Personen auf einmal in einen Verteiler, dann löschen (62, 53)") as (c, out):
            made = cli.write(c, "gerd", 51, {"group": {"name": MAY, "group_type": "distribution_list"}})["id"]
            all_ = [MEMBER[k] for k in MEMBER if k.startswith("mai")]
            got = cli.order(c, "gerd", 62, {"group_id": made, "member_ids": all_}, ("Nimmt 52 Mitglieder in den Verteiler", "Mai01 Berger", "und 44 weitere"), ("creates", 52))
            c.eq("alle darin", (got.get("complete"), got.get("added_count"), len(people(made))), (True, 52, 52))
            c.eq("mit 101 Personen abgelehnt", cli.call("gerd", 62, {"group_id": made, "member_ids": [world.uid(f"x{n}") for n in range(101)]}).refusal[0], "VALIDATION_FAILED")
            page = cli.read(c, "gerd", 50, {"group_id": made, "limit": 10, "offset": 50})
            c.eq("Seite", (len(page["items"]), page["total"]), (2, 52))
            cli.order(c, "gerd", 53, {"group_id": made}, (f"Löscht den Verteiler „{MAY}“ mit 52 Mitgliedern.", "Personen bleiben Mitglieder des Vereins"), ("deletes", 1))
            c.eq("danach", [x["name"] for x in cli.read(c, "gerd", 61, {})], [HELPERS])
        with self.run.step("vera", "VERT-3", "Den Verteiler einer anderen Person gibt es für niemanden sonst (49, 50, 52, 53, 54, 58 bis 63)") as (c, out):
            helpers, ida = group(HELPERS), {"member_id": MEMBER["ida"]}
            for person in ("vera", "mia"):
                c.eq(f"Verteiler von {person}", cli.read(c, person, 61, {}), [])
                c.eq(f"Gruppen für {person}", HELPERS in json.dumps(cli.read(c, person, 48, {}), ensure_ascii=False), False)
                orders = [(49, {}), (50, {}), (52, {"changes": {"name": "Meiner"}}), (53, {}), (54, ida), (58, ida), (59, ida), (60, ida), (62, {"member_ids": [MEMBER["hans"]]}), (63, ida)]
                out.update(cli.all_refused(c, person, [("fremder Verteiler", a, {"group_id": helpers, **o}) for a, o in orders], ["NOT_FOUND"], (HELPERS, "Ida")))
                c.eq("wie eine Kennung, die es nicht gibt", cli.call(person, 49, {"group_id": world.uid("nothing")}).refusal, cli.call(person, 49, {"group_id": helpers}).refusal)
            c.eq("um Aufnahme bitten geht auch in der App nicht", app("mia", "POST", f"member-groups/{helpers}/request")[0], 404)
        with self.run.step("gerd", "VERT-4", "Gruppe und Verteiler verwechselt (54, 58, 59, 60, 62, 63)") as (c, out):
            helpers, hikers, ida = group(HELPERS), group(HIKERS), {"member_id": MEMBER["ida"]}
            for action in (54, 58, 59, 60):
                out[str(action)] = cli.refused(c, "gerd", action, {"group_id": helpers, **ida}, "VALIDATION_FAILED", "group_is_distribution_list").said
            out["62"] = cli.refused(c, "gerd", 62, {"group_id": hikers, "member_ids": [MEMBER["ida"]]}, "VALIDATION_FAILED", "group_not_distribution_list").said
            out["63"] = cli.refused(c, "gerd", 63, {"group_id": hikers, **ida}, "VALIDATION_FAILED", "group_not_distribution_list").said
        with self.run.step("gerd", "VERT-5", "Zwischen Vorschau und Bestätigung ändert sich der Verteiler (62, 63)") as (c, out):
            helpers, why = group(HELPERS), ("CONFLICT", "member_preview_outdated")
            add = lambda member: lambda: app("gerd", "POST", f"member-groups/{helpers}/distribution-members", {"member_ids": [MEMBER[member]]})  # noqa: E731
            out["62"] = cli.refused(c, "gerd", 62, {"group_id": helpers, "member_ids": [MEMBER["hans"], MEMBER["karl"]]}, *why, between=add("hans")).said
            cli.refused(c, "gerd", 63, {"group_id": helpers, "member_id": MEMBER["hans"]}, *why, between=lambda: app("gerd", "PATCH", f"member-groups/{helpers}", {"name": "Helfer"}))
            app("gerd", "PATCH", f"member-groups/{helpers}", {"name": HELPERS})
            c.eq("danach", set(people(helpers)), {"ida", "max_ohne", "hans"})

    # ------------------------------------------------------------------- positions

    def assign(self, c: Check, person: str, member: str, position: str, start: str, says: tuple, count: tuple, end: str | None = None, **more) -> dict:
        order = {"member_id": MEMBER[member], "position_id": POSITION[position], "start_date": start, **({"end_date": end} if end else {})}
        return self.cli.order(c, person, 65, order, says, count, **more)

    def positions(self) -> None:
        cli, board, desk = self.cli, ("Dazu wird die Person als „Mitglied“ in das Organ eingetragen, solange sie darin ein Amt hat.",), ("Vorstandsarbeit", None, BY_POSITION)
        start = "2026-01-01"
        with self.run.step("vera", "AMT-1", "Eine Position im Organ: der Eintrag ins Organ und die Rollen (65)") as (c, out):
            before, sent, since = roles("ida"), sent_now(), cli.place()
            got = self.assign(c, "vera", "ida", "beisitz", start, ("Weist Ida Kern die Position „Beisitz“ (Organ „Vorstandschaft“) zu, ab 01.01.2026 ohne Enddatum.", *board, "Damit bekommt die Person die Rolle „Vorstandsarbeit“."), ("creates", 2))
            self.asks(c, since, "POST member/member-position-assignments/")
            c.eq("Antwort", (who(got.get("member_id")), got.get("start_date"), got.get("end_date"), got.get("status")), ("ida", start, None, "active"))
            c.eq("Amtszeiten", terms("ida"), {("beisitz", start, None, True), ("vorstand_mitglied", start, None, True)})
            c.eq("Rollen dazu", roles("ida") - before, {desk})
            c.eq("Rollen weg", before - roles("ida"), set())
            c.eq("Quelle der Rolle", [r["source_id"] for r in state()["roles"] if r["member_id"] == MEMBER["ida"] and r["role"] == desk[0]], [term("ida", "vorstand_mitglied")])
            c.eq("ohne Konto keine Mitteilung", events(sent), [])
            c.eq("Chat-Kanäle", synced(sent), {"beisitz", "vorstand_mitglied"})
        with self.run.step("vera", "AMT-2", "Mit Konto und Enddatum: Feed, Chronik, der Sitz endet mit dem Amt (65)") as (c, out):
            before, sent = roles("lena"), sent_now()
            self.assign(c, "vera", "lena", "festleitung", day(-10), (f"ab {german(day(-10))} bis {german(day(200))}", *board, "Rollen hängen nicht daran.", "in ihrem eigenen Feed und in ihrer Chronik"), ("creates", 2), day(200))
            c.eq("Amtszeiten", terms("lena"), {("festleitung", day(-10), day(200), True), ("ausschuss_mitglied", day(-10), day(200), True)})
            c.eq("Rollen", roles("lena"), before)
            c.eq("Feed und Chronik", events(sent), [("chronicle", "POSITION_ASSIGNED", "Festleitung", "lena"), ("feed", "POSITION_ASSIGNED", "Neue Position: Festleitung", "lena")])
        with self.run.step("mona", "AMT-3", "Rolle nur in einer Abteilung, zugewiesen ohne Einblick in Rollen (65)") as (c, out):
            before = roles("hans")
            self.assign(c, "mona", "hans", "platzwart", start, ("Weist Hans Huber die Position „Platzwart“ zu", "Die Rollen, die daran hängen, bekommt die Person mit."), ("creates", 1), day(10))
            c.eq("Rollen dazu", roles("hans") - before, {("Platzpflege", "tennis", BY_POSITION)})
            c.eq("Amtszeiten", terms("hans"), {("kasse", "2024-01-01", None, True), ("vorstand_mitglied", "2024-01-01", None, True), ("platzwart", start, day(10), True)})
        with self.run.step("mona", "AMT-4", "Eine Position mit Rechten über den ganzen Verein (65)") as (c, out):
            order = {"member_id": MEMBER["karl"], "position_id": POSITION["vorsitz"], "start_date": start}
            for person in ("mona", "nora"):
                out[person] = cli.refused(c, person, 65, order, "PERMISSION_DENIED", "position_needs_club_role", between=lambda: None, what=f"65 als {person}").said
            c.eq("Amtszeiten von Karl", terms("karl"), set())
            before = roles("karl")
            self.assign(c, "vera", "karl", "vorsitz", start, ("„1. Vorsitz“ (Organ „Vorstandschaft“)", *board, "die Rollen", "„Vereinsadmin“ (dazu „Abteilungsadmin“ in der Standardabteilung)", "„Vorstandsarbeit“"), ("creates", 2))
            c.eq("Rollen dazu", roles("karl") - before, {("Vereinsadmin", None, BY_POSITION), ("Abteilungsadmin", "haupt", DERIVED), desk})
        with self.run.step("vera", "AMT-5", "Volle Position, belegter Zeitraum und was davor und danach geht (65)") as (c, out):
            self.assign(c, "vera", "tim", "beisitz", start, ("Tim Thaler",), ("creates", 2), day(30))
            order = lambda member, position, begin=start, **more: {"member_id": MEMBER[member], "position_id": POSITION[position], "start_date": begin, **more}  # noqa: E731
            out["voll, 1 Platz"] = cli.refused(c, "vera", 65, order("ida", "vorsitz"), "CONFLICT", "position_full").said
            cli.refused(c, "vera", 65, order("mia", "beisitz"), "CONFLICT", "position_full")
            cli.refused(c, "vera", 65, order("mia", "kasse"), "CONFLICT", "position_full")
            out["überschneidet"] = cli.refused(c, "vera", 65, order("ida", "beisitz", TODAY), "CONFLICT", "position_term_overlap").said
            before = roles("mia")
            planned = self.assign(c, "vera", "mia", "beisitz", day(31), ("Die Rechte gelten erst ab dem Beginn.", *board, "„Vorstandsarbeit“"), ("creates", 2))
            c.eq("geplant", (planned.get("status"), terms("mia")), ("planned", {("beisitz", day(31), None, True), ("vorstand_mitglied", day(31), None, True)}))
            c.eq("vor dem Beginn keine Rolle", roles("mia"), before)
            before = roles("gerd")
            past = self.assign(c, "vera", "gerd", "kasse", "2020-01-01", ("Diese Amtszeit ist schon vorbei; sie steht nur im Verlauf und gibt selbst keine Rechte.",), ("creates", 1), "2021-12-31")
            c.eq("kein Sitz versprochen", [x for x in ("in das Organ eingetragen", "Vorstandsarbeit") if x in cli.last[0].preview], [])
            c.eq("vergangen", (past.get("status"), terms("gerd")), ("ended", {("kasse", "2020-01-01", "2021-12-31", False)}))
            c.eq("keine Rolle", roles("gerd"), before)
            out["Ende vor Beginn"] = cli.refused(c, "vera", 65, order("mia", "platzwart", start, end_date="2025-12-31"), "VALIDATION_FAILED").said
        with self.run.step("vera", "AMT-6", "Der role-service fällt nach dem Speichern aus; noch einmal zuweisen trägt die Rolle nach (65)") as (c, out):
            before, order = roles("tim"), {"member_id": MEMBER["tim"], "position_id": POSITION["platzwart"], "start_date": start}
            shown = cli.preview(c, "vera", 65, order, ("Tim Thaler",), ("creates", 1))
            state(off=[{"match": "service POST role/member-role-assignments", "how": "status:503"}])
            done = cli.confirm("vera", shown)
            state(off=[])
            c.eq("kein Erfolg gemeldet", (done.code != 0, done.refusal[0]), (True, W["AMT-6"]["ablehnung"])) or c.bad[-1].update(ausgabe=repr(done))
            c.eq("Amtszeit da, Rolle nicht", (("platzwart", start, None, True) in terms("tim"), roles("tim") - before), (True, set()))
            out["gemeldet"] = done.said
            again = cli.order(c, "vera", 65, order, ("Tim Thaler hat die Position „Platzwart“ in genau diesem Zeitraum schon, ab 01.01.2026 ohne Enddatum.", "keine zweite Amtszeit", "„Platzpflege“ (nur in einer Abteilung)"), ("updates", 1))
            c.eq("dieselbe Amtszeit", again.get("id"), term("tim", "platzwart"))
            c.eq("genau eine", len(rows("select 1 from member_position_assignments where member_id = %s and position_id = %s", MEMBER["tim"], POSITION["platzwart"])), 1)
            c.eq("Rolle nachgetragen", roles("tim") - before, {("Platzpflege", "tennis", BY_POSITION)})

    def terms_of_office(self) -> None:
        cli = self.cli
        with self.run.step("vera", "AMT-7", "Amtszeiten lesen (64)") as (c, out):
            listed = lambda person, order: {(who(x["member_id"]), next(k for k, v in POSITION.items() if v == x["position_id"]), x["status"]) for x in cli.read(c, person, 64, order)["items"]}  # noqa: E731
            club, all_ = listed("vera", {}), listed("vera", {"include_inactive": True})
            c.eq("nur laufende", {s for _, _, s in club}, {"active"})
            c.eq("mit Verlauf auch geplante und beendete", (all_ - club), {("mia", "beisitz", "planned"), ("mia", "vorstand_mitglied", "planned"), ("gerd", "kasse", "ended")})
            c.eq("Verein gesamt", len(all_), len(rows("select 1 from member_position_assignments where club_id = %s and deleted_at is null", A)))
            c.eq("wer ist Kassier", listed("mia", {"position_id": POSITION["kasse"]}), {("hans", "kasse", "active")})
            c.eq("die eigenen ohne jedes Recht", listed("omar", {"member_id": MEMBER["omar"]}), set())
            c.eq("eigene geplante", listed("mia", {"member_id": MEMBER["mia"], "include_inactive": True}), {("mia", "beisitz", "planned"), ("mia", "vorstand_mitglied", "planned")})
            cli.all_refused(c, "omar", [("anderer", 64, {"member_id": MEMBER["hans"]}), ("Verein", 64, {}), ("Position", 64, {"position_id": POSITION["kasse"]})], ["PERMISSION_DENIED"])
        with self.run.step("mona", "AMT-8", "Ende und Notiz einer Amtszeit ändern (66)") as (c, out):
            lena, sent, since = term("lena", "festleitung"), sent_now(), cli.place()
            got = cli.write(c, "mona", 66, {"assignment_id": lena, "changes": {"end_date": day(300), "notes": "Verlängert in der Versammlung"}})
            self.asks(c, since, f"PATCH member/member-position-assignments/{lena}")
            c.eq("Antwort", (got.get("end_date"), got.get("notes"), got.get("status")), (day(300), "Verlängert in der Versammlung", "active"))
            c.eq("gespeichert", one("select end_date::text as e, notes as n, is_active as a from member_position_assignments where id = %s", lena), {"e": day(300), "n": "Verlängert in der Versammlung", "a": True})
            cli.write(c, "mona", 66, {"assignment_id": lena, "changes": {"end_date": None}})
            c.eq("der Sitz geht mit", terms("lena"), {("festleitung", day(-10), None, True), ("ausschuss_mitglied", day(-10), None, True)})
            c.eq("ohne Ende, Notiz bleibt", one("select end_date as e, notes as n from member_position_assignments where id = %s", lena), {"e": None, "n": "Verlängert in der Versammlung"})
            c.eq("niemand benachrichtigt", events(sent), [])
            why = {"gestern": (lena, day(-1), "VALIDATION_FAILED", "position_end_in_past"), "vor dem Beginn": (term("mia", "beisitz"), day(1), "VALIDATION_FAILED", "position_end_before_start"),
                   "wieder öffnen": (term("gerd", "kasse"), None, "CONFLICT", "position_term_ended"), "beendete verlängern": (term("gerd", "kasse"), day(5), "CONFLICT", "position_term_ended")}
            for what, (id_, end, code, reason) in why.items():
                out[what] = cli.refused(c, "mona", 66, {"assignment_id": id_, "changes": {"end_date": end}}, code, reason, what=f"66 {what}").said
            self.assign(c, "vera", "hans", "platzwart", day(11), ("Hans Huber",), ("creates", 1))
            first = term("hans", "platzwart", "2026-01-01")
            out["überschneidet die nächste"] = cli.refused(c, "mona", 66, {"assignment_id": first, "changes": {"end_date": None}}, "CONFLICT", "position_term_overlap").said
        with self.run.step("dora", "AMT-9", "Mit dem Recht nur in der Abteilung Fußball (65 bis 68)") as (c, out):
            tim = term("tim", "platzwart")
            orders = [("Verein", 65, {"member_id": MEMBER["tim"], "position_id": POSITION["festleitung"], "start_date": TODAY}), ("Verein", 66, {"assignment_id": tim, "changes": {"notes": "x"}}),
                      ("Verein", 67, {"assignment_id": tim}), ("Verein", 68, {"assignment_id": tim})]
            out.update(cli.all_refused(c, "dora", orders, ["PERMISSION_DENIED"]))
        with self.run.step("vera", "AMT-10", "Eine Amtszeit beenden: welche Rollen gehen, was bleibt (67)") as (c, out):
            before, tim, sent = roles("tim"), term("tim", "platzwart"), sent_now()
            got = cli.order(c, "vera", 67, {"assignment_id": tim}, (f"Beendet die Amtszeit von Tim Thaler als „Platzwart“ zum {german(TODAY)}.", "Damit endet für die Person sofort die Rolle „Platzpflege“ (nur in einer Abteilung)"), ("updates", 1))
            c.eq("Antwort", (got.get("end_date"), got.get("status")), (TODAY, "ended"))
            c.eq("Rollen weg", (before - roles("tim"), roles("tim") - before), ({("Platzpflege", "tennis", BY_POSITION)}, set()))
            c.eq("im Verlauf", ("platzwart", "2026-01-01", TODAY, False) in terms("tim"), True)
            c.eq("niemand benachrichtigt", events(sent), [])
            before = roles("karl")
            cli.order(c, "vera", 67, {"assignment_id": term("karl", "vorsitz"), "end_date": day(-30)}, ("„Vereinsadmin“ (dazu „Abteilungsadmin“ in der Standardabteilung)", "Die Zugehörigkeit zum Organ endet samt ihren Rollen mit, wenn sie mit diesem Amt kam"), ("updates", 1))
            c.eq("Administration und Sitz weg", (before - roles("karl"), terms("karl")), ({("Vereinsadmin", None, BY_POSITION), ("Abteilungsadmin", "haupt", DERIVED), ("Vorstandsarbeit", None, BY_POSITION)}, {("vorsitz", "2026-01-01", day(-30), False), ("vorstand_mitglied", "2026-01-01", day(-30), False)}))
            before = roles("hans")
            cli.order(c, "mona", 67, {"assignment_id": term("hans", "kasse")}, ("Rollen, die nur aus dieser Position kommen, enden für die Person sofort.",), ("updates", 1))
            c.eq("ohne Einblick in Rollen beendet", before - roles("hans"), {("Kassenverwaltung", None, BY_POSITION)})
            c.eq("der Sitz von Hand bleibt", ("vorstand_mitglied", "2024-01-01", None, True) in terms("hans"), True)
            out["noch einmal"] = cli.refused(c, "vera", 67, {"assignment_id": tim}, "CONFLICT", "position_term_ended").said
            out["wieder öffnen"] = cli.refused(c, "vera", 66, {"assignment_id": tim, "changes": {"end_date": None}}, "CONFLICT", "position_term_ended").said
            out["noch nicht begonnen"] = cli.refused(c, "vera", 67, {"assignment_id": term("mia", "beisitz")}, "CONFLICT", "position_term_not_started").said
            out["in der Zukunft"] = cli.refused(c, "vera", 67, {"assignment_id": term("lena", "festleitung"), "end_date": day(3)}, "VALIDATION_FAILED", "position_end_in_future").said
            out["vor dem Beginn"] = cli.refused(c, "vera", 67, {"assignment_id": term("lena", "festleitung"), "end_date": day(-20)}, "VALIDATION_FAILED", "position_end_before_start").said
            again = self.assign(c, "vera", "tim", "platzwart", day(1), ("Die Rechte gelten erst ab dem Beginn.",), ("creates", 1))
            c.eq("eine neue Amtszeit", (again.get("status"), again.get("id") != tim), ("planned", True))
        with self.run.step("vera", "AMT-11", "Eine Zuweisung löschen (68)") as (c, out):
            ida, before = term("ida", "beisitz"), roles("ida")
            got = cli.order(c, "vera", 68, {"assignment_id": ida}, ("Löscht die Zuweisung von Ida Kern zur Position „Beisitz“ (Organ „Vorstandschaft“), ab 01.01.2026 ohne Enddatum, auch aus dem Verlauf.", "von Hand eingetragen bleibt sie"), ("deletes", 1))
            c.eq("Antwort", got, {"deleted": True, "id": ida})
            c.eq("aus dem Verlauf, der Sitz mit seiner Rolle auch", (terms("ida"), before - roles("ida")), (set(), {("Vorstandsarbeit", None, BY_POSITION)}))
            c.eq("nicht mehr zu lesen", cli.read(c, "vera", 64, {"member_id": MEMBER["ida"], "include_inactive": True})["items"], [])
            cli.refused(c, "vera", 68, {"assignment_id": ida}, "NOT_FOUND")
        with self.run.step("vera", "AMT-12", "Zwischen Vorschau und Bestätigung ändert sich die Amtszeit (65, 67, 68)") as (c, out):
            why, begin = ("CONFLICT", "member_preview_outdated"), {"club_id": A, "start_date": "2026-01-01"}
            post = lambda member, position: lambda: app("vera", "POST", "member-position-assignments/", {**begin, "member_id": MEMBER[member], "position_id": POSITION[position]})  # noqa: E731
            order = {"member_id": MEMBER["ida"], "position_id": POSITION["kasse"], "start_date": "2026-01-01"}
            out["65"] = cli.refused(c, "vera", 65, {**order, "position_id": POSITION["beisitz"]}, *why, between=post("ida", "vorstand_mitglied")).said
            cli.refused(c, "vera", 65, order, *why, between=lambda: state(position_roles={**state()["position_roles"], "kasse": [["Kassenverwaltung", None], ["Platzpflege", None]]}))
            state(position_roles={k: [list(x) for x in v] for k, v in world.POSITION_ROLES.items()})
            out["jemand anderes war schneller"] = cli.refused(c, "vera", 65, order, "CONFLICT", "position_full", between=post("bert", "kasse")).said
            for action in (67, 68):
                bert = term("bert", "kasse")
                cli.refused(c, "vera", action, {"assignment_id": bert}, *why, between=lambda end=day(40 + action): app("mona", "PATCH", f"member-position-assignments/{bert}", {"end_date": end}))
            cli.refused(c, "vera", 67, {"assignment_id": term("bert", "kasse")}, "CONFLICT", "position_term_ended", between=lambda: app("mona", "PATCH", f"member-position-assignments/{term('bert', 'kasse')}", {"end_date": TODAY, "is_active": False}))

    # ------------------------------------------------------------------- departments

    def departments(self) -> None:
        cli, foot = self.cli, DEPARTMENT["fussball"]
        plain = ("Mitglied", "fussball", None)
        with self.run.step("mona", "ABT-1", "In eine Abteilung aufnehmen (70, 69)") as (c, out):
            before, sent, since = roles("lena"), sent_now(), cli.place()
            got = cli.order(c, "mona", 70, {"member_id": MEMBER["lena"], "department_id": foot}, ("Ordnet Lena Lang der Abteilung „Fußball“ zu.", "Rechte eines Abteilungsmitglieds", "Eintritt in die Abteilung in ihrer Chronik"), ("creates", 1))
            self.asks(c, since, "POST member/member-department-assignment/")
            c.eq("Antwort", (who(got.get("member_id")), got.get("department_id"), got.get("is_default")), ("lena", foot, False))
            c.eq("gespeichert", (departments("lena"), roles("lena") - before), ({"haupt", "fussball"}, {plain}))
            c.eq("nur die Chronik", events(sent), [("chronicle", "DEPARTMENT_JOINED", "Abteilung beigetreten", "lena")])
            sent = sent_now()
            cli.order(c, "vera", 70, {"member_id": MEMBER["ida"], "department_id": foot}, ("Ida Kern",), ("creates", 1))
            c.eq("ohne Konto nichts", events(sent), [])
            out["zweimal"] = cli.refused(c, "vera", 70, {"member_id": MEMBER["ida"], "department_id": foot}, "CONFLICT", "department_already_assigned").said
            c.eq("Abteilungen von Ida", {(x["department_id"], x["is_default"]) for x in cli.read(c, "mia", 69, {"member_id": MEMBER["ida"]})}, {(DEPARTMENT["haupt"], True), (DEPARTMENT["tennis"], False), (foot, False)})
            c.eq("die eigenen ohne jedes Recht", [x["department_id"] for x in cli.read(c, "omar", 69, {"member_id": MEMBER["omar"]})], [DEPARTMENT["haupt"]])
            cli.refused(c, "omar", 69, {"member_id": MEMBER["ida"]}, "PERMISSION_DENIED")
            cli.all_refused(c, "dora", [("nur Abteilung", 70, {"member_id": MEMBER["karl"], "department_id": foot}), ("nur Abteilung", 71, {"assignment_id": in_department("ida", "fussball")})], ["PERMISSION_DENIED"])
        with self.run.step("mia", "ABT-2", "Wer zu einer Abteilung gehört (72)") as (c, out):
            for person in ("vera", "mia"):
                got = cli.read(c, person, 72, {"department_id": foot})
                c.eq(f"Namen für {person}", sorted(x["display_name"] for x in got["items"]), W["ABT-2"]["fussball"])
                text = json.dumps(got, ensure_ascii=False)
                c.eq(f"keine ganze Adresse oder Nummer für {person}", [x for x in ("tim.thaler@example.org", "0871 998877") if x in text], [])
                tim = next(x for x in got["items"] if x["display_name"] == "Tim Thaler")
                c.eq(f"verdeckte E-Mail-Adresse für {person}", tim["email_masked"] is not None, person == "vera")
            page = cli.read(c, "vera", 72, {"department_id": DEPARTMENT["haupt"], "limit": 3, "offset": 1})
            c.eq("Seite", (len(page["items"]), page["total"]), (3, W["ABT-2"]["haupt"]))
            cli.refused(c, "omar", 72, {"department_id": foot}, "ACTION_NOT_LISTED")
        with self.run.step("mona", "ABT-3", "Aus einer Abteilung nehmen: andere Rollen bleiben (71)") as (c, out):
            before, row = roles("nora"), in_department("nora", "fussball")
            got = cli.order(c, "mona", 71, {"assignment_id": row}, ("Nimmt Nora Nagel aus der Abteilung „Fußball“.", "Andere Rollen, Positionen und Mannschaften bleiben"), ("deletes", 1))
            c.eq("Antwort", (got.get("complete"), got.get("still_assigned"), who(got.get("member_id"))), (True, False, "nora"))
            c.eq("danach", (departments("nora"), before - roles("nora"), roles("nora") - before), ({"haupt"}, {plain}, set()))
            out["Standardabteilung"] = cli.refused(c, "vera", 71, {"assignment_id": in_department("nora", "haupt")}, "CONFLICT", "department_default_stays").said
            cli.refused(c, "vera", 71, {"assignment_id": row}, "NOT_FOUND")
        with self.run.step("vera", "ABT-4", "Zwischen Vorschau und Bestätigung ändert sich die Abteilung (70, 71)") as (c, out):
            why = ("CONFLICT", "member_preview_outdated")
            out["70"] = cli.refused(c, "vera", 70, {"member_id": MEMBER["karl"], "department_id": foot}, *why, between=lambda: rename("fussball", "Fußball und Futsal")).said
            cli.refused(c, "vera", 71, {"assignment_id": in_department("ida", "fussball")}, *why, between=lambda: rename("fussball", "Fußball"))
            join = lambda: app("mona", "POST", "member-department-assignment/", {"club_id": A, "member_id": MEMBER["karl"], "department_id": foot})  # noqa: E731
            cli.refused(c, "vera", 70, {"member_id": MEMBER["karl"], "department_id": foot}, "CONFLICT", "department_already_assigned", between=join)

    # ------------------------------------------------------------------- a neighbour is down

    def outages(self) -> None:
        cli, foot = self.cli, DEPARTMENT["fussball"]

        def meets(c: Check, off: list[dict], action: int, order: dict, code: str, reason: str | None = None) -> str:
            """The preview stands, then a neighbour fails; the confirmation must not say that it worked."""
            shown = cli.preview(c, "vera", action, order)
            before, held = prints(), state()["held"]
            state(off=off)
            done = cli.confirm("vera", shown)
            state(off=[])
            c.eq(f"{action}: Ablehnung", (done.code != 0, done.refusal[0]), (True, code)) or c.bad[-1].update(ausgabe=repr(done))
            if reason:
                c.eq(f"{action}: Grund", done.refusal[1], reason)
            c.eq(f"{action}: geändert", (changed(before), state()["held"] == held), ([], True))
            return done.said

        with self.run.step("vera", "AUS-1", "Der role-service fällt aus (65, 67, 70, 71)") as (c, out):
            want = W["AUS-1"]
            chair, home = {"member_id": MEMBER["ida"], "position_id": POSITION["vorsitz"], "start_date": TODAY}, in_department("ida", "fussball")
            out["65"] = meets(c, [{"match": "service GET role/position-roles", "how": "status:503"}], 65, chair, "CONFLICT", "position_roles_unreadable")
            out["67"] = meets(c, [{"match": "service POST role/member-role-assignments/by-source", "how": "status:503"}], 67, {"assignment_id": term("hans", "platzwart", "2026-01-01")}, want["67"])
            out["70"] = meets(c, [{"match": "service POST role/", "how": "status:503"}], 70, {"member_id": MEMBER["hans"], "department_id": DEPARTMENT["tennis"]}, want["70"])
            out["71"] = meets(c, [{"match": "service DELETE role/", "how": "status:503"}], 71, {"assignment_id": home}, want["71"])
            again = cli.order(c, "vera", 71, {"assignment_id": home}, ("Ida Kern",), ("deletes", 1))
            c.eq("71: danach klappt es", (again.get("complete"), departments("ida")), (True, {"haupt", "tennis"}))
        with self.run.step("vera", "AUS-2", "Der role-service antwortet niemandem, dann nur dem member-service nicht (65, 70, 72, 74, 75, 76)") as (c, out):
            before, held = prints(), state()["held"]
            orders = {65: {"member_id": MEMBER["ida"], "position_id": POSITION["festleitung"], "start_date": TODAY}, 70: {"member_id": MEMBER["ida"], "department_id": foot}, 72: {"department_id": foot}, 74: {},
                      75: {"first_name": "Max", "last_name": "Muster"}, 76: {"duplicate_member_id": MEMBER["max_ohne"], "keep_member_id": MEMBER["max"]}}
            for who, bad in W["AUS-2"]["ablehnung"].items():
                state(off=[{"match": f"({who}) [A-Z]+ role/", "how": "status:503"}])
                for action, order in orders.items():
                    done = cli.call("vera", action, order)
                    done = cli.confirm("vera", done) if done.preview else done
                    c.eq(f"{action}: abgebrochen ({who})", (done.code != 0, done.refusal[0]), (True, bad)) or c.bad[-1].update(ausgabe=repr(done))
                    out[f"{action} {who}"] = done.said
            state(off=[])
            c.eq("geändert", (changed(before), state()["held"] == held), ([], True))
        with self.run.step("vera", "AUS-3", "Der automation-service nimmt den Auftrag nicht an (76)") as (c, out):
            shown = cli.preview(c, "vera", 76, {"duplicate_member_id": MEMBER["max_ohne"], "keep_member_id": MEMBER["max"]})
            before = prints()
            state(jobs_down=True)
            done = cli.confirm("vera", shown)
            state(jobs_down=False)
            c.eq("kein Start gemeldet", (done.code != 0, done.refusal[0]), (True, W["AUS-3"]["ablehnung"])) or c.bad[-1].update(ausgabe=repr(done))
            c.eq("geändert", (changed(before), state()["jobs"]), ([], []))
            out["gemeldet"] = done.said
        with self.run.step("gerd", "AUS-4", "Die Antwort des Dienstes geht verloren (62)") as (c, out):
            helpers = group(HELPERS)
            shown = cli.preview(c, "gerd", 62, {"group_id": helpers, "member_ids": [MEMBER["tim"]]})
            state(fault={"match": "POST member/member-groups/.*/distribution-members", "how": "lost"})
            done = cli.confirm("gerd", shown)
            c.eq("Ausgang offen", (done.code != 0, done.refusal[0]), (True, W["AUS-3"]["ablehnung"])) or c.bad[-1].update(ausgabe=repr(done))
            c.eq("doch gespeichert", "tim" in people(helpers), True)
            out["gemeldet"] = done.said
            cli.refused(c, "gerd", 62, {"group_id": helpers, "member_ids": [MEMBER["tim"]]}, "CONFLICT", "distribution_already_listed")
            cli.order(c, "gerd", 63, {"group_id": helpers, "member_id": MEMBER["tim"]})

    # ------------------------------------------------------------------- duplicates

    def pair(self, first: str, second: str) -> dict:
        return {"duplicate_member_id": MEMBER[first], "keep_member_id": MEMBER[second]}

    def duplicates(self) -> None:
        cli, want = self.cli, W["DOPP-3"]
        with self.run.step("mona", "DOPP-1", "Doppelte Mitglieder suchen (75)") as (c, out):
            for asked, there in W["DOPP-1"]["treffer"]:
                got = cli.read(c, "mona", 75, asked)
                c.eq(json.dumps(asked, ensure_ascii=False), [[who(x["member_id"]), x["confidence"], x["matched_by"]] for x in got], there)
            cli.all_refused(c, "mia", [("ohne Recht", 75, {"first_name": "Max", "last_name": "Muster"}), ("ohne Recht", 76, self.pair("max_ohne", "max"))], ["ACTION_NOT_LISTED"], ("max@example.org",))
        with self.run.step("vera", "DOPP-2", "Zusammenführen, das nicht geht (76)") as (c, out):
            out["Doppel mit Konto"] = cli.refused(c, "vera", 76, self.pair("lena", "max"), "CONFLICT", "duplicate_has_account").said
            out["Ziel ohne Konto"] = cli.refused(c, "vera", 76, self.pair("eva_ohne", "ida"), "CONFLICT", "duplicate_target_without_account").said
            cli.refused(c, "vera", 76, self.pair("eva_ohne", "eva_ohne"), "VALIDATION_FAILED")
            for person in ("mona", "nora"):
                out[f"Rechte über den Verein, {person}"] = cli.refused(c, person, 76, self.pair("rolf_ohne", "rolf"), "PERMISSION_DENIED", "duplicate_needs_club_role", between=lambda: None).said
            shown, before = cli.preview(c, "vera", 76, self.pair("rolf_ohne", "rolf")), prints()
            state(off=[{"match": "service GET role/member-role-assignments/by-member", "how": "status:503"}])
            done = cli.confirm("vera", shown)
            state(off=[])
            c.eq("Rollen nicht lesbar", (done.refusal, changed(before), state()["jobs"]), (("CONFLICT", "duplicate_roles_unreadable"), [], []))
            out["Rollen nicht lesbar"] = done.said
            add = lambda: app("vera", "POST", "member-position-assignments/", {"club_id": A, "member_id": MEMBER["eva_ohne"], "position_id": POSITION["festleitung"], "start_date": TODAY})  # noqa: E731
            out["geändert"] = cli.refused(c, "vera", 76, self.pair("eva_ohne", "eva"), "CONFLICT", "member_preview_outdated", between=add).said
        with self.run.step("vera", "DOPP-3", "Einen doppelten Eintrag auflösen: was umzieht und was nicht (76)") as (c, out):
            hikers, stage, helpers, before = group(HIKERS), group(STAGE), group(HELPERS), roles("max")
            got = cli.order(c, "vera", 76, self.pair("max_ohne", "max"), tuple(want["vorschau"]), ("deletes", 1))
            c.eq("Antwort", (got.get("status"), who(got.get("duplicate_member_id")), who(got.get("keep_member_id"))), ("started", "max_ohne", "max"))
            c.ok("der Hinweis nennt, woran das Ende zu erkennen ist", "erst, wenn cai.member.02.show den doppelten Eintrag nicht mehr findet" in got.get("next_step", ""), got)
            job = job_done(0)
            c.eq("Auftrag", (job.get("status"), job.get("error_message")), ("completed", None))
            out["dauer_s"] = (dt.datetime.fromisoformat(job["finished_at"]) - dt.datetime.fromisoformat(job["created_at"])).total_seconds()
            kept = one("select * from members where id = %s", MEMBER["max"])
            same(c, "verbliebener Eintrag", want["angaben"], kept)
            c.eq("Konto bleibt", str(kept["user_id"]), USER["max"])
            c.eq("doppelter Eintrag", one("select deleted_at is not null as gone, user_id from members where id = %s", MEMBER["max_ohne"]), {"gone": True, "user_id": None})
            c.eq("Zeiträume", {(str(r["joined_at"]), r["left_at"]) for r in rows("select joined_at, left_at from membership_periods where member_id = %s and deleted_at is null", MEMBER["max"])}, {("2010-01-01", None)})
            c.eq("Abteilungen", (departments("max"), departments("max_ohne")), ({"haupt", "tennis"}, set()))
            c.eq("Positionen", (terms("max"), terms("max_ohne")), ({("platzwart", "2020-01-01", None, True)}, set()))
            c.eq("Rollen dazu", roles("max") - before, {("Mitglied", "tennis", None), ("Platzpflege", "tennis", BY_POSITION)})
            c.eq("Rollen am alten Eintrag", roles("max_ohne"), set())
            c.eq("Einladung zieht um", (people(hikers).get("max"), people(hikers).get("max_ohne")), (INVITED, None))
            c.eq("in der gemeinsamen Gruppe einmal", (people(stage).get("max"), people(stage).get("max_ohne")), (INSIDE, None))
            c.eq("Verteiler", set(people(helpers)), {"ida", "hans", "max"})
            c.eq("Ehrungen", {(r["title"], r["honored_at"] is not None) for r in rows("select * from member_honors where member_id = %s and deleted_at is null", MEMBER["max"])}, {("Dank für den Platzbau", True), ("15 Jahre dabei", False)})
            places = rows("select t.name, m.left_at is null as now from team_members m join teams t on t.id = m.team_id where m.member_id = %s and m.deleted_at is null", MEMBER["max"])
            c.eq("Mannschaften", {(r["name"], r["now"]) for r in places}, {("Herren", True), ("Alte Herren", False)})
            c.eq("je Mannschaft ein Platz", len(places), 2)
            c.eq("Kurzwege", [(r["config_key"], r["position"]) for r in rows("select * from member_shortcuts where member_id = %s order by position", MEMBER["max"])], [("zwei", 0), ("eins", 1)])
            c.eq("Tags", sorted((who(str(r["member_id"])), r["name"]) for r in rows("select a.member_id, t.name from member_tag_assignments a join member_tags t on t.id = a.tag_id where a.deleted_at is null")), [("max", "Fahrdienst"), ("max", "Kuchen")])
            c.eq("Familie", str(one("select responsible_member_id from families")["responsible_member_id"]), MEMBER["max"])
            merge = one("select * from member_merges where source_member_id = %s", MEMBER["max_ohne"])
            c.eq("Nachweis", (str(merge["target_member_id"]), str(merge["merged_by"]), str(merge["automation_job_id"])), (MEMBER["max"], USER["vera"], job["id"]))
            c.eq("gefragte Dienste", state()["replaced"], want["dienste"])
            c.ok("auch der echte club-service hat geantwortet", "club_service" in (job["result"] or {}), job["result"])
            c.eq("niemand benachrichtigt", [e for e in events(0) if e[3] == "max" and e[1] != "GROUP_JOINED"], [])
        with self.run.step("vera", "DOPP-4", "Nach dem Zusammenführen: der alte Eintrag ist nirgends mehr zu sehen (72, 73, 74, 75, 69, 64)") as (c, out):
            gone = cli("vera", "action", "call", "cai.member.02.show", "--input", json.dumps({"member_id": MEMBER["max_ohne"]}), "--json")
            c.eq("woran das Ende zu erkennen ist", (gone.code != 0, gone.refusal[0]), (True, "NOT_FOUND"))
            cli.refused(c, "vera", 69, {"member_id": MEMBER["max_ohne"]}, "NOT_FOUND")
            c.eq("Tennis", sorted(x["display_name"] for x in cli.read(c, "vera", 72, {"department_id": DEPARTMENT["tennis"]})["items"]), ["Ida Kern", "Max Muster"])
            all_ = cli.read(c, "vera", 72, {"department_id": DEPARTMENT["haupt"], "limit": 500})
            c.eq("Hauptverein", (sum(x["display_name"] == "Max Muster" for x in all_["items"]), all_["total"]), (1, W["ABT-2"]["haupt"] - 1))
            c.eq("Geburtstage im August", [f"{x['birth_day']}. {x['first_name']}" for x in cli.read(c, "mia", 73, {"month": 8})["items"]], ["8. Max", "10. Ida"])
            c.eq("Statistik", cli.read(c, "vera", 74, {}).get("total_members"), W["STAT-1"]["aktive"]["total_members"] - 1)
            c.eq("Suche", cli.read(c, "vera", 75, {"first_name": "Max", "last_name": "Muster"}), [])
            c.eq("Max sieht sein Amt", [x["status"] for x in cli.read(c, "max", 64, {"member_id": MEMBER["max"]})["items"]], ["active"])
            got = cli.write(c, "max", 55, {"group_id": group(HIKERS)})
            c.eq("Max nimmt die Einladung von damals an", (got.get("status"), people(group(HIKERS))["max"]), ("member", INSIDE))
            out["noch einmal"] = cli.refused(c, "vera", 76, self.pair("max_ohne", "max"), "NOT_FOUND").said
        with self.run.step("vera", "DOPP-5", "Der doppelte Eintrag trägt die Administration (76)") as (c, out):
            before, jobs = roles("rolf"), len(state()["jobs"])
            cli.order(c, "vera", 76, self.pair("rolf_ohne", "rolf"), ("Rolf Ritter", "Rollen"), ("deletes", 1))
            c.eq("Auftrag", job_done(jobs).get("status"), "completed")
            c.eq("Rollen dazu", roles("rolf") - before, {("Vereinsadmin", None, None), ("Abteilungsadmin", "haupt", DERIVED)})
            c.eq("am alten Eintrag", roles("rolf_ohne"), set())
        with self.run.step("vera", "DOPP-6", "Der Auftrag bricht mittendrin ab; noch einmal zusammenführen bringt ihn zu Ende (76)") as (c, out):
            jobs = len(state()["jobs"])
            state(off=[{"match": "service POST role/internal/replace-member-id", "how": "status:503"}])
            got = cli.order(c, "vera", 76, self.pair("eva_ohne", "eva"), ("Eva Ecker",), ("deletes", 1))
            c.eq("Auftrag", job_done(jobs).get("status"), "failed")
            state(off=[])
            c.eq("die Antwort sagt nur „gestartet“", got.get("status"), "started")
            c.eq("der doppelte Eintrag ist noch da", one("select deleted_at from members where id = %s", MEMBER["eva_ohne"])["deleted_at"], None)
            c.eq("und noch zu finden", len(cli.read(c, "vera", 75, {"first_name": "Eva", "last_name": "Ecker"})), 1)
            jobs = len(state()["jobs"])
            cli.order(c, "vera", 76, self.pair("eva_ohne", "eva"), ("Eva Ecker",), ("deletes", 1))
            c.eq("zweiter Auftrag", job_done(jobs).get("status"), "completed")
            c.eq("danach", (one("select deleted_at is not null as gone from members where id = %s", MEMBER["eva_ohne"])["gone"], terms("eva"), roles("eva_ohne")), (True, {("festleitung", TODAY, None, True), ("ausschuss_mitglied", TODAY, None, True)}, set()))

    # ------------------------------------------------------------------- the last administration

    def last_admin(self) -> None:
        cli = self.cli
        with self.run.step("fritz", "ADMIN-1", "Die letzte Administration des Vereins bleibt (67, 68, cai.club.35, cai.club.48)") as (c, out):
            mine = term("fritz", "fremd_leitung")
            for action in (67, 68):
                out[str(action)] = cli.refused(c, "fritz", action, {"assignment_id": mine}, "CONFLICT", "position_last_club_admin", between=lambda: None).said
            for action, order in ((POSITION_DELETE, {"position_id": POSITION["fremd_leitung"]}), (GROUP_DELETE, {"group_id": ORGAN["fremd_vorstand"]})):
                out[action] = cli.refused(c, "fritz", action, order, "CONFLICT", "position_last_club_admin", between=lambda: None).said
            self.assign(c, "fritz", "bodo", "fremd_stell", "2026-01-01", ("Bodo Fremdling",), ("creates", 2))
            cli.refused(c, "fritz", 67, {"assignment_id": mine}, "CONFLICT", "position_last_club_admin", between=lambda: None, what="67, die andere Administration hat kein Konto")
            cli.order(c, "fritz", 68, {"assignment_id": term("bodo", "fremd_stell")}, ("Bodo Fremdling",), ("deletes", 1))
            self.assign(c, "fritz", "paul_b", "fremd_stell", "2026-01-01", ("Paul Doppler", "„Vereinsadmin“"), ("creates", 2))
            before = roles("fritz")
            cli.order(c, "fritz", 67, {"assignment_id": mine}, ("„Vereinsadmin“ (dazu „Abteilungsadmin“ in der Standardabteilung)",), ("updates", 1))
            c.eq("mit einer zweiten Administration geht es", (before - roles("fritz"), ("Vereinsadmin", None, BY_POSITION) in roles("paul_b")), ({("Vereinsadmin", None, BY_POSITION), ("Abteilungsadmin", "fremd_haupt", DERIVED)}, True))
            cli.refused(c, "fritz", 65, {"member_id": MEMBER["bodo"], "position_id": POSITION["fremd_mitglied"], "start_date": TODAY}, "ACTION_NOT_LISTED", what="65 nach dem Ende der eigenen Administration")

    # ------------------------------------------------------------------- rights

    def everything(self, own: dict) -> dict[int, dict]:
        """One order for each of the 29 actions, with the ids in `own`."""
        in_group, person = {"group_id": own["group"]}, {"member_id": own["member"]}
        return {48: {}, 49: in_group, 50: in_group, 51: {"group": {"name": "Neu"}}, 52: {**in_group, "changes": {"name": "Neu"}}, 53: in_group, 54: {**in_group, **person}, 55: in_group, 56: in_group, 57: in_group,
                58: {**in_group, **person}, 59: {**in_group, **person}, 60: {**in_group, **person}, 61: {}, 62: {"group_id": own["list"], "member_ids": [own["member"]]}, 63: {"group_id": own["list"], **person}, 64: {},
                65: {**person, "position_id": own["position"], "start_date": TODAY}, 66: {"assignment_id": own["term"], "changes": {"notes": "x"}}, 67: {"assignment_id": own["term"]}, 68: {"assignment_id": own["term"]},
                69: person, 70: {**person, "department_id": own["department"]}, 71: {"assignment_id": own["place"]}, 72: {"department_id": own["department"]}, 73: {}, 74: {}, 75: {"first_name": "Hans", "last_name": "Huber"},
                76: {"duplicate_member_id": own["double"], "keep_member_id": own["account"]}}

    def rights(self) -> None:
        cli = self.cli
        own = {"group": group(HIKERS), "list": group(HELPERS), "member": MEMBER["hans"], "position": POSITION["festleitung"], "term": term("lena", "festleitung"), "department": DEPARTMENT["fussball"],
               "place": in_department("tim", "fussball"), "double": MEMBER["hans"], "account": MEMBER["lena"]}
        for person, title, key in (("omar", "Ohne eine Rolle im Verein", "RECHT-1"), ("mia", "Als Mitglied ohne besondere Rechte", "RECHT-2")):
            with self.run.step(person, key, f"{title}: alle 29 Aktionen") as (c, out):
                orders, want = self.everything(own), W[key]
                c.eq("Aktionen", len(orders), 29)
                out.update(cli.all_refused(c, person, [(person, a, o) for a, o in orders.items() if a not in want["erlaubt"]], want["ablehnung"], (HELPERS, "example.org")))
                c.eq("48: nur Namen und der eigene Stand", {(x["name"], x["my_status"]) for x in cli.read(c, person, 48, {})}, {tuple(x) for x in want["gruppen"]})
                c.eq("61: keine fremden Verteiler", cli.read(c, person, 61, {}), [])
                c.eq("49: von einer fremden Gruppe Name und Beschreibung", sorted(cli.read(c, person, 49, {"group_id": own["group"]})), ["club_id", "created_at", "description", "group_type", "id", "name"])
        with self.run.step("nora", "RECHT-3", "Gruppen gehören ihrer Leitung, auch gegenüber der Administration (50, 52 bis 54, 58 bis 60)") as (c, out):
            hikers, karl = {"group_id": group(HIKERS)}, {"member_id": MEMBER["karl"]}
            orders = [(50, hikers), (52, {**hikers, "changes": {"name": "Neu"}}), (53, hikers), (54, {**hikers, "member_id": MEMBER["ida"]}), (58, {**hikers, **karl}), (59, {**hikers, **karl}), (60, {**hikers, **karl})]
            for person in ("vera", "nora"):
                out.update(cli.all_refused(c, person, [(person, a, o) for a, o in orders], ["PERMISSION_DENIED"], ("Karl", "Amann", MEMBER["karl"])))

    # ------------------------------------------------------------------- the foreign club

    def foreign(self) -> None:
        cli = self.cli
        with self.run.step("fritz", "FREMD-1", "Der andere Verein legt Gruppe und Verteiler an", art="vorbereitung") as (c, out):
            judo = cli.write(c, "fritz", 51, {"group": {"name": THEIRS}})["id"]
            theirs = cli.write(c, "fritz", 51, {"group": {"name": THEIR_LIST, "group_type": "distribution_list"}})["id"]
            app("fritz", "POST", f"member-groups/{judo}/invite/{MEMBER['paul_b']}")
        other = {"group": judo, "list": theirs, "member": MEMBER["berta"], "position": POSITION["fremd_stell"], "term": term("paul_b", "fremd_stell"), "department": DEPARTMENT["fremd_judo"],
                 "place": in_department("berta", "fremd_judo"), "double": MEMBER["berta"], "account": MEMBER["paul_b"]}
        secrets = (THEIRS, THEIR_LIST, "Berta", "Bodo", "Judo", "Fremdstadt")
        free = (48, 51, 61, 64, 73, 74, 75)  # these name nothing of a club
        for person, key, title in (("vera", "FREMD-1", "Administration mit Kennungen des anderen Vereins"), ("paul", "FREMD-2", "Paul verwaltet den anderen Verein, ist aber hier angemeldet")):
            with self.run.step(person, key, f"{title}: jede Kennung") as (c, out):
                orders = [("fremd", a, o) for a, o in self.everything(other).items() if a not in free]
                orders += [("fremde Person", 64, {"member_id": MEMBER["berta"]}), ("fremde Position", 64, {"position_id": POSITION["fremd_stell"]}), ("fremde Abteilung", 74, {"department_id": DEPARTMENT["fremd_judo"]}),
                           ("eigenes Doppel, fremdes Ziel", 76, {"duplicate_member_id": MEMBER["karl"], "keep_member_id": MEMBER["paul_b"]}), ("fremdes Doppel, eigenes Ziel", 76, {"duplicate_member_id": MEMBER["berta"], "keep_member_id": MEMBER["lena"]}),
                           ("eigene Person, fremde Position", 65, {"member_id": MEMBER["ida"], "position_id": POSITION["fremd_stell"], "start_date": TODAY}), ("fremde Person, eigene Position", 65, {"member_id": MEMBER["berta"], "position_id": POSITION["platzwart"], "start_date": TODAY}),
                           ("eigene Person, fremde Abteilung", 70, {"member_id": MEMBER["ida"], "department_id": DEPARTMENT["fremd_judo"]}), ("fremde Person, eigene Abteilung", 70, {"member_id": MEMBER["berta"], "department_id": DEPARTMENT["fussball"]})]
                quiet = [o for o in orders if o[1] == 64 and "position_id" in o[2]]  # nobody of this club holds it: an empty list is an answer too
                out.update(cli.all_refused(c, person, [o for o in orders if o not in quiet], W["FREMD-1"]["ablehnung"], secrets))
                for _, action, order in quiet:
                    got = cli.call(person, action, order)
                    c.eq("fremde Position: nichts zu lesen", (got.result or {}).get("items", []), []) or c.bad[-1].update(ausgabe=repr(got))
                for action, order in ((48, {}), (61, {}), (73, {"days_ahead": 366})):
                    text = json.dumps(cli.read(c, person, action, order), ensure_ascii=False)
                    c.eq(f"{action}: nur der eigene Verein", [x for x in secrets if x in text], [])
                asked = cli.call(person, 48, {"club_id": B})
                c.eq("den Verein im Auftrag nennen", (asked.code != 0, THEIRS in asked.out + asked.err), (True, False))
        with self.run.step("gerd", "FREMD-1", "Eine Person des anderen Vereins in die eigene Gruppe oder den eigenen Verteiler (54, 62)") as (c, out):
            orders = [("fremde Person", 54, {"group_id": group(HIKERS), "member_id": MEMBER["berta"]}), ("fremde Person", 62, {"group_id": group(HELPERS), "member_ids": [MEMBER["karl"], MEMBER["berta"]]})]
            out.update(cli.all_refused(c, "gerd", orders, W["FREMD-1"]["ablehnung"], secrets))

    # ------------------------------------------------------------------- deleting a position or an organ

    def deletion(self) -> None:
        cli, zeug, outdated = self.cli, POSITION["zeugwart"], ("CONFLICT", "member_preview_outdated")
        there = lambda table, ids: {who_ for who_, id_ in ids.items() if one(f"select deleted_at from {table} where id = %s", id_)["deleted_at"] is None}  # noqa: E731
        positions, organs = lambda: there("club_positions", POSITION), lambda: there("club_groups", ORGAN)
        start = "2026-01-01"

        def ended(before: set) -> set:
            """The terms that have changed, all of them over now: (member, position, start, end)."""
            now = everyone() - before
            return {x[:4] for x in now if not x[4]} | {("läuft noch", *x) for x in now if x[4]}

        with self.run.step("vera", "LOE-1", "Eine Position löschen: laufende und geplante Ämter enden mit ihren Rechten (cai.club.35)") as (c, out):
            self.assign(c, "vera", "bert", "zeugwart", start, ("„Platzpflege“",), ("creates", 1))
            self.assign(c, "vera", "rita", "zeugwart", day(20), ("Rita Danach",), ("creates", 1))
            before, held, all_, since = everyone(), roles("bert"), positions(), cli.place()
            got = cli.order(c, "vera", POSITION_DELETE, {"position_id": zeug}, ("Löscht die Position „Zeugwart“ aus dem Organigramm des Vereins",
                            f"Damit enden die Ämter von 2 Personen: Bert Heute (Zeugwart), Rita Danach (Zeugwart, ab {german(day(20))}).", "Rechte, die nur daraus kommen, enden sofort.", "Die Amtszeiten bleiben im Verlauf."), ("deletes", 1))
            self.asks(c, since, f"DELETE club/positions/{zeug}")
            c.eq("Antwort", got, {"deleted": True, "id": zeug})
            c.eq("nur sie ist weg", (all_ - positions(), organs()), ({"zeugwart"}, set(ORGAN)))
            c.eq("beendet, im Verlauf", ended(before), {("bert", "zeugwart", start, day(-1)), ("rita", "zeugwart", day(20), day(20))})
            c.eq("Rolle weg", (held - roles("bert"), roles("bert") - held), ({("Platzpflege", None, BY_POSITION)}, set()))
            out["Vorschau"] = cli.last[0].preview
            cli.refused(c, "vera", POSITION_DELETE, {"position_id": zeug}, "NOT_FOUND")
        with self.run.step("vera", "LOE-2", "Zwischen Vorschau und Bestätigung ändert sich das Organ, dann mitten im Löschen (cai.club.48)") as (c, out):
            camp = {"group_id": ORGAN["zeltlager"]}
            self.assign(c, "vera", "olga", "lagerleitung", start, ("Olga Zweiwochen",), ("creates", 2))
            give = lambda: app("vera", "POST", "member-position-assignments/", {"club_id": A, "member_id": MEMBER["rita"], "position_id": POSITION["koch"], "start_date": start})  # noqa: E731
            out["jemand bekommt ein Amt"] = cli.refused(c, "vera", GROUP_DELETE, camp, *outdated, between=give).said
            before = everyone()
            shown = cli.preview(c, "vera", GROUP_DELETE, camp, ("Olga Zweiwochen (Lagerleitung), Rita Danach (Küchenchef)",))
            state(after={"match": "POST member/internal/positions/end-terms", "sql": f"update club_groups set parent_group_id = null where id = '{ORGAN['kueche']}'"})
            done = cli.confirm("vera", shown)
            c.eq("Ablehnung", (done.code != 0, done.refusal), (True, ("CONFLICT", "structure_changed"))) or c.bad[-1].update(ausgabe=repr(done))
            c.ok("sagt, dass die Ämter beendet sind", "Ämter darin sind schon beendet" in done.said, done.said)
            c.eq("nichts gelöscht", (organs(), positions()), (set(ORGAN), set(POSITION) - {"zeugwart"}))
            c.eq("und die Ämter sind beendet", ended(before), {(m, p, start, day(-1)) for m, p in (("olga", "lagerleitung"), ("olga", "zeltlager_mitglied"), ("rita", "koch"), ("rita", "kueche_mitglied"))})
            out["mitten im Löschen"] = done.said
            rows("update club_groups set parent_group_id = %s where id = %s", ORGAN["zeltlager"], ORGAN["kueche"])
        with self.run.step("vera", "LOE-3", "Ein Organ mit Untergruppe löschen (cai.club.48)") as (c, out):
            self.assign(c, "vera", "olga", "lagerleitung", TODAY, ("Olga Zweiwochen",), ("creates", 2))
            self.assign(c, "vera", "ida", "koch", TODAY, ("Ida Kern",), ("creates", 2))
            self.assign(c, "vera", "karl", "zeltlager_mitglied", TODAY, ("Karl Amann",), ("creates", 1))
            before, held, all_, since = everyone(), roles("olga"), positions(), cli.place()
            got = cli.order(c, "vera", GROUP_DELETE, camp, ("Löscht das Organ „Zeltlager“ mit 4 Positionen und 1 Untergruppe (Lagerküche) aus dem Organigramm des Vereins.",
                            "Damit enden die Ämter von 3 Personen: Ida Kern (Küchenchef), Karl Amann (Mitglied), Olga Zweiwochen (Lagerleitung)."), ("deletes", 1))
            self.asks(c, since, f"DELETE club/groups/{ORGAN['zeltlager']}")
            c.eq("Antwort", got, {"deleted": True, "id": ORGAN["zeltlager"]})
            c.eq("weg", (all_ - positions(), set(ORGAN) - organs()), ({"lagerleitung", "zeltlager_mitglied", "koch", "kueche_mitglied"}, {"zeltlager", "kueche"}))
            c.eq("beendet, auch der Sitz von Hand", ended(before), {(m, p, TODAY, TODAY) for m, p in (("olga", "lagerleitung"), ("olga", "zeltlager_mitglied"), ("ida", "koch"), ("ida", "kueche_mitglied"), ("karl", "zeltlager_mitglied"))})
            c.eq("Rolle weg", (held - roles("olga"), roles("olga") - held), ({("Vorstandsarbeit", None, BY_POSITION)}, set()))
            out["Vorschau"] = cli.last[0].preview
            cli.refused(c, "vera", GROUP_DELETE, camp, "NOT_FOUND")
        with self.run.step("vera", "LOE-4", "Was sich nicht löschen lässt (cai.club.35, cai.club.48)") as (c, out):
            chronicler = {"position_id": POSITION["chronist"]}
            rows("update clubs set content_responsible_position_id = %s where id = %s", POSITION["chronist"], A)
            out["im Impressum"] = cli.refused(c, "vera", POSITION_DELETE, chronicler, "CONFLICT", "structure_in_imprint", between=lambda: None).said
            rows("update clubs set content_responsible_position_id = null, content_responsible_group_id = %s where id = %s", ORGAN["ausschuss"], A)
            cli.refused(c, "vera", GROUP_DELETE, {"group_id": ORGAN["ausschuss"]}, "CONFLICT", "structure_in_imprint", between=lambda: None)
            rows("update clubs set content_responsible_group_id = null where id = %s", A)
            out["Mitglied"] = cli.refused(c, "vera", POSITION_DELETE, {"position_id": POSITION["ausschuss_mitglied"]}, "VALIDATION_FAILED", "structure_default_stays").said
            state(off=[{"match": "service POST member/internal/positions/end-terms", "how": "status:503"}])
            shown, before = cli.preview(c, "vera", POSITION_DELETE, chronicler, ("Niemand hat diese Position.",)), prints()
            done = cli.confirm("vera", shown)
            state(off=[])
            c.eq("der member-service schweigt: kein Erfolg, nichts gelöscht", (done.code != 0, done.refusal[0], changed(before)), (True, W["LOE-4"]["schweigt"], [])) or c.bad[-1].update(ausgabe=repr(done))
            out["schweigt"] = done.said
            secrets = ("Fremdstadt", "Bodo", "Fritz")
            foreign = [("fremde Position", POSITION_DELETE, {"position_id": POSITION["fremd_stell"]}), ("fremdes Organ", GROUP_DELETE, {"group_id": ORGAN["fremd_vorstand"]})]
            for person, codes in (("vera", W["FREMD-1"]["ablehnung"]), ("paul", ["ACTION_NOT_LISTED"])):  # Paul administers the other club, here he has no such right
                out.update({f"{person} {k}": v for k, v in cli.all_refused(c, person, foreign, codes, secrets).items()})
            own = [("ohne Recht", POSITION_DELETE, chronicler), ("ohne Recht", GROUP_DELETE, {"group_id": ORGAN["ausschuss"]})]
            for person in ("mia", "mona"):
                out.update({f"{person} {k}": v for k, v in cli.all_refused(c, person, own, W["RECHT-2"]["ablehnung"], ("Lena",)).items()})
        with self.run.step("omar", "LOE-5", "Wer Mitglieder nicht sehen darf, liest es allgemein (cai.club.35)") as (c, out):
            inside("role/member-role-assignments/internal", {"member_id": MEMBER["omar"], "role_id": ROLE["A", "Organigrammpflege"], "club_id": A})
            self.assign(c, "vera", "bert", "chronist", start, ("Bert Heute",), ("creates", 1))
            before = everyone()
            cli.order(c, "omar", POSITION_DELETE, chronicler, ("Löscht die Position „Chronist“", "Hat jemand dieses Amt, endet es damit."), ("deletes", 1))
            c.eq("kein Name", "Bert" in cli.last[0].out + cli.last[1].out, False)
            c.eq("beendet", ended(before), {("bert", "chronist", start, day(-1))})
            out["Vorschau"] = cli.last[0].preview

    # ------------------------------------------------------------------- over everything

    def summary(self, refused: str, hosts: str) -> None:
        closing.everything(self.run, self.cli, W, refused, hosts, words="group|positions|assignment|department|duplicate", keys=())


ORDER = ("evaluations", "groups", "lists", "positions", "terms_of_office", "departments", "outages", "duplicates", "last_admin", "rights", "foreign", "deletion")
