"""Two invented clubs with departments, places, families and a status each. SIM_REFUSALS names the environment file
(README.md). Nothing here exists outside this machine."""
from __future__ import annotations

from place import Place

PLACE = Place(__file__, "refusals", 47900)
HERE, WORK, LOGS, PORT, PLAYED, DATABASE, uid = PLACE.HERE, PLACE.WORK, PLACE.LOGS, PLACE.PORT, PLACE.PLAYED, PLACE.DATABASE, PLACE.uid
SCOPES = ("club.read", "club.write", "member.read.basic", "admin.write")

CLUBS = {
    "A": {"id": uid("club-a"), "name": "SV Musterbach", "address": "Am Anger 3", "postal_code": "84000", "city": "Musterbach",
          "departments": {"haupt": "Hauptverein", "tennis": "Tennis"}, "places": {"platz_1": "Platz 1"}},
    "B": {"id": uid("club-b"), "name": "TSV Fremdstadt", "address": "Ringstraße 9", "postal_code": "99000", "city": "Fremdstadt",
          "departments": {"fremd_haupt": "Hauptverein", "fremd_tennis": "Fremde Tennisabteilung"}, "places": {"fremd_platz": "Fremder Platz"}},
}
A, B = CLUBS["A"]["id"], CLUBS["B"]["id"]
DEPARTMENT = {key: uid(f"department-{key}") for club in CLUBS.values() for key in club["departments"]}
OBJECT = {key: uid(f"place-{key}") for club in CLUBS.values() for key in club["places"]}

# Vera administers club A, Fritz club B.
RIGHTS = ("view_members", "view_members_details", "manage_members", "manage_teams")
PERSONS = {"vera": ("A", "Vera Vogl"), "fritz": ("B", "Fritz Fremd")}
USER = {key: uid(f"user-{key}") for key in PERSONS}
# key: (club, first name, last name, birth, joined, left, account), as the shared gateway reads them.
MEMBERS = {**{key: (club, *name.split(" ", 1), None, "2020-01-01", None, key) for key, (club, name) in PERSONS.items()},
           "mia": ("A", "Mia", "Moser", None, "2021-01-01", None, None)}
MEMBER = {key: uid(f"member-{key}") for key in MEMBERS}
FAMILY = {key: uid(f"family-{key}") for key in ("moser", "fremd")}
STATUS = {key: uid(f"status-{key}") for key in ("aktiv", "fremd")}
PROVIDER, TEAM = uid("provider-fremd"), uid("team-damen")
UNKNOWN = uid("there-is-no-such-entry")


def club_of(person: str) -> str:
    return CLUBS[PERSONS[person][0]]["id"]


def seed() -> dict[str, list[dict]]:
    return {
        "members": [{"id": MEMBER[key], "club_id": CLUBS[club]["id"], "first_name": first, "last_name": last, "joined_at": joined, "user_id": USER.get(account)}
                    for key, (club, first, last, _, joined, _, account) in MEMBERS.items()],
        "families": [{"id": FAMILY["moser"], "club_id": A, "name": "Moser", "responsible_member_id": MEMBER["mia"]},
                     {"id": FAMILY["fremd"], "club_id": B, "name": "Fremde Familie", "responsible_member_id": MEMBER["fritz"]}],
        "membership_statuses": [{"id": STATUS["aktiv"], "club_id": A, "name": "Aktiv", "is_discount_eligible": False, "priority": 1},
                                {"id": STATUS["fremd"], "club_id": B, "name": "Fremder Status", "is_discount_eligible": False, "priority": 1}],
        "external_providers": [{"id": PROVIDER, "club_id": B, "provider_type": "OTHER", "external_club_id": "1", "name": "Fremder Anbieter", "sync_interval_hours": 24, "sync_enabled": False}],
        "teams": [{"id": TEAM, "club_id": A, "department_id": DEPARTMENT["tennis"], "name": "Damen", "sport_type": "TENNIS", "gender": "FEMALE", "required_resource_count": 1,
                   "buffer_before_minutes": 30, "buffer_after_minutes": 15}],
    }
