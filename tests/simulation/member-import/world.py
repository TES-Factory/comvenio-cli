"""Two invented clubs and the list Vera imports. SIM_MEMBER_IMPORT names the environment file (README.md). Nothing here
exists outside this machine."""
from __future__ import annotations

from place import Place

PLACE = Place(__file__, "member_import", 47900)
HERE, WORK, LOGS, PORT, PLAYED, DATABASE, uid = PLACE.HERE, PLACE.WORK, PLACE.LOGS, PLACE.PORT, PLACE.PLAYED, PLACE.DATABASE, PLACE.uid
SCOPES = ("club.read", "member.read.basic", "member.read.details", "admin.write")

CLUBS = {
    "A": {"id": uid("club-a"), "name": "SV Musterbach", "address": "Am Anger 3", "postal_code": "84000", "city": "Musterbach", "departments": {"haupt": "Hauptverein", "tennis": "Tennis"}},
    "B": {"id": uid("club-b"), "name": "TSV Fremdstadt", "address": "Ringstraße 9", "postal_code": "99000", "city": "Fremdstadt", "departments": {"fremd_haupt": "Hauptverein"}},
}
A, B = CLUBS["A"]["id"], CLUBS["B"]["id"]
DEPARTMENT = {key: uid(f"department-{key}") for club in CLUBS.values() for key in club["departments"]}

# Vera administers club A, Tina only sees its members, Fritz administers club B.
ALL = ("view_members", "view_members_details", "manage_members")
RIGHTS = {"vera": ALL, "tina": ("view_members",), "fritz": ALL}
PERSONS = {"vera": ("A", "Vera Vogl"), "tina": ("A", "Tina Thoma"), "fritz": ("B", "Fritz Fremd")}
USER = {key: uid(f"user-{key}") for key in PERSONS}
# key: (club, first name, last name, birth, joined, left, account), as the shared gateway reads them.
MEMBERS = {**{key: (club, *name.split(" ", 1), None, "2020-01-01", None, key) for key, (club, name) in PERSONS.items()},
           "max": ("A", "Max", "Muster", "1980-02-03", "2018-01-01", None, None),
           "anna": ("A", "Anna", "Beispiel", "1985-06-07", "2019-01-01", None, None),
           "eva": ("A", "Eva", "Huber", "1970-01-05", "2010-01-01", None, None)}
MEMBER = {key: uid(f"member-{key}") for key in MEMBERS}
UNKNOWN = uid("there-is-no-such-entry")

LIST = [
    {"row_index": 2, "first_name": "Nora", "last_name": "Neu", "birthdate": "1990-05-17", "joined_at": "2026-01-01", "email": "nora@example.org", "membership_status_name": "Aktiv",
     "department_names": ["Tennis", "Kegeln"]},
    {"row_index": 3, "first_name": "Max", "last_name": "Muster", "phone_number": "0851 456", "left_at": "2026-11-30", "department_names": ["Tennis"], "merge_member_id": MEMBER["max"]},
    {"row_index": 4, "first_name": "Eva", "last_name": "Huber", "city": "Passau"},
    {"row_index": 5, "first_name": "Ohne"},
    {"row_index": 6, "first_name": "Anna", "last_name": "Maier", "merge_member_id": MEMBER["anna"]},
    {"row_index": 7, "first_name": "Fritz", "last_name": "Fremd", "city": "Passau", "merge_member_id": MEMBER["fritz"]},
]


def club_of(person: str) -> str:
    return CLUBS[PERSONS[person][0]]["id"]


def seed() -> dict[str, list[dict]]:
    return {
        "membership_statuses": [{"id": uid("status-aktiv"), "club_id": A, "name": "Aktiv", "is_discount_eligible": False, "priority": 1}],
        "members": [{"id": MEMBER[key], "club_id": CLUBS[club]["id"], "first_name": first, "last_name": last, "birthdate": born, "joined_at": joined, "user_id": USER.get(account),
                     "phone_number": "0851 123" if key == "max" else None} for key, (club, first, last, born, joined, _, account) in MEMBERS.items()],
        "membership_periods": [{"id": uid(f"period-{key}"), "club_id": CLUBS[club]["id"], "member_id": MEMBER[key], "joined_at": joined, "left_at": left}
                               for key, (club, _, _, _, joined, left, _) in MEMBERS.items()],
    }
