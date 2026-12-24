"""The invented clubs, persons and members, and the places of this simulation. SIM_HONORS names the environment file
(README.md). Nothing here exists outside this machine."""
from __future__ import annotations

from place import Place

PLACE = Place(__file__, "honors", 47600)
HERE, WORK, LOGS, PORT, PLAYED, DATABASE, uid = PLACE.HERE, PLACE.WORK, PLACE.LOGS, PLACE.PORT, PLACE.PLAYED, PLACE.DATABASE, PLACE.uid
SCOPES = ("club.read", "member.read.basic", "member.read.details", "admin.write")


CLUBS = {
    "A": {"id": uid("club-a"), "name": "SV Musterbach", "address": "Am Anger 3", "postal_code": "84000", "city": "Musterbach",
          "departments": {"haupt": "Hauptverein", "fussball": "Fußball", "tennis": "Tennis"}, "positions": {"vorsitz": "1. Vorsitz", "kasse": "Kasse"},
          "events": {"versammlung": ("Jahreshauptversammlung", "2027-01-29T18:30:00Z", "2027-01-29T22:00:00Z"),
                     "sommerfest": ("Sommerfest", "2026-07-11T15:00:00Z", "2026-07-11T21:00:00Z")}},
    "B": {"id": uid("club-b"), "name": "TSV Fremdstadt", "address": "Ringstraße 9", "postal_code": "99000", "city": "Fremdstadt",
          "departments": {"fremd_haupt": "Hauptverein"}, "positions": {"fremd_vorsitz": "Leitung"},
          "events": {"fremdfest": ("Fremdes Fest", "2027-03-01T18:00:00Z", None)}},
}
A, B = CLUBS["A"]["id"], CLUBS["B"]["id"]
DEPARTMENT = {key: uid(f"department-{key}") for club in CLUBS.values() for key in club["departments"]}
POSITION = {key: uid(f"position-{key}") for club in CLUBS.values() for key in club["positions"]}
EVENT = {key: uid(f"event-{key}") for club in CLUBS.values() for key in club["events"]}
# Files the club put there itself: the template of a certificate; the foreign club has one too.
FILE = {"vorlage": uid("file-vorlage"), "fremde_vorlage": uid("file-fremd")}
TEMPLATE = ("<!DOCTYPE html><html><body><h1>{{HONOR_TITLE}}</h1><p>{{MEMBER_NAME}}</p><p>{{DUE_DATE}}</p>"
            "<p>{{CLUB_NAME}}, {{CLUB_FULL_ADDRESS}}</p><p>{{SIGNATURE_1_LABEL}}</p></body></html>")

HONOR_RIGHTS = ("manage_honors", "view_honors", "view_members", "view_members_details")
# Rights as the role-service holds them: (permission, department or None for the whole club). The administration also has
# the derived role in the main department, which the content-service asks for when a file is deleted for good.
PERSONS = {
    "vera": ("A", "Vera Vogl", [*((r, None) for r in (*HONOR_RIGHTS, "manage_members", "set_rights_files", "read_files")), ("set_rights_files", "haupt"), ("manage_honors", "haupt")]),
    "erik": ("A", "Erik Ehrl", [(r, None) for r in HONOR_RIGHTS]),
    "felix": ("A", "Felix Fuchs", [(r, "fussball") for r in HONOR_RIGHTS]),
    "lisa": ("A", "Lisa Lang", [("view_honors", None)]),
    "omar": ("A", "Omar Ott", []),
    "fritz": ("B", "Fritz Fremd", [*((r, None) for r in (*HONOR_RIGHTS, "set_rights_files")), ("set_rights_files", "fremd_haupt")]),
}
USER = {key: uid(f"user-{key}") for key in (*PERSONS, "anna", "clara", "paul")}


def club_of(person: str) -> str:
    return CLUBS[PERSONS[person][0]]["id"]


def allowed(user: str, club: str, permission: str, department: str | None = None, scope: str = "any") -> bool:
    """has_access of the role-service: a right of the whole club counts everywhere, a right of a department only for a
    question that names this department. `scope` department: only the second kind (content-service, rights of a file)."""
    person = next((p for p in PERSONS if USER[p] == user), None)
    if person is None or club_of(person) != club:
        return False
    return any(right == permission and (where is None and scope == "any" or where is not None and DEPARTMENT[where] == department)
               for right, where in PERSONS[person][2])


# key: (club, first name, last name, birth, joined, left, account)
MEMBERS = {
    **{key: (club, *name.split(" ", 1), None, "2020-01-01", None, key) for key, (club, name, _) in PERSONS.items()},
    "anna": ("A", "Anna", "Berger", "1980-02-03", "2001-05-01", None, "anna"),
    "bernd": ("A", "Bernd", "Huber", None, "1986-03-15", None, None),
    "clara": ("A", "Clara", "Moser", "1985-04-04", "2001-12-31", None, "clara"),
    "dieter": ("A", "Dieter", "Lang", "1979-09-09", "2002-01-01", None, None),
    "eva": ("A", "Eva", "Sommer", None, "1990-01-01", "2010-01-01", None),
    "franz": ("A", "Franz", "Winter", "1978-03-30", "1995-01-01", None, None),
    "ida": ("A", "Ida", "Kern", "1976-06-10", "2015-01-01", None, None),
    "jakob": ("A", "Jakob", "Reiter", "1966-11-11", "2015-01-01", None, None),
    "karl": ("A", "Karl", "Amann", None, "1980-07-01", None, None),
    "paul": ("A", "Paul", "Doppler", None, "2021-01-01", None, "paul"),
    "paul_b": ("B", "Paul", "Doppler", None, "2019-01-01", None, "paul"),
    "berta": ("B", "Berta", "Fremdling", "1970-01-01", "1990-01-01", None, None),
}
MEMBER = {key: uid(f"member-{key}") for key in MEMBERS}
# Franz was away for three years: the periods count, not the first day alone.
# A chain of a department is for its members: Franz has the years too, but not the department.
IN_DEPARTMENT = {"bernd": "fussball", "karl": "fussball"}
PERIODS = {"franz": [("1995-01-01", "2005-01-01"), ("2008-01-01", None)]}


def name(member: str) -> str:
    return " ".join(MEMBERS[member][1:3])


def seed() -> dict[str, list[dict]]:
    """The members, as the club already has them; everything about honors is made by the commands."""
    home = {"address": "Dorfstraße 1", "postal_code": "84000", "city": "Musterbach"}
    return {
        "members": [{"id": MEMBER[key], "club_id": CLUBS[club]["id"], "first_name": first, "last_name": last, "birthdate": birth, "joined_at": joined, "left_at": left,
                     "user_id": USER.get(account), **home} for key, (club, first, last, birth, joined, left, account) in MEMBERS.items()],
        "membership_periods": [{"id": uid(f"period-{key}-{at}"), "club_id": CLUBS[MEMBERS[key][0]]["id"], "member_id": MEMBER[key], "joined_at": joined, "left_at": left}
                               for key, periods in PERIODS.items() for at, (joined, left) in enumerate(periods)],
        "member_department_assignments": [{"id": uid(f"in-{key}-{where}"), "club_id": CLUBS[MEMBERS[key][0]]["id"], "member_id": MEMBER[key], "department_id": DEPARTMENT[where],
                                           "is_default": False} for key, where in IN_DEPARTMENT.items()],
    }
