"""The invented clubs, their bodies and positions, the persons with their roles, and what the clubs have before the first
command. SIM_GROUPS names the environment file (README.md). Nothing here exists outside this machine."""
from __future__ import annotations

import datetime as dt

from place import Place

PLACE = Place(__file__, "groups", 47700)
HERE, WORK, LOGS, PORT, PLAYED, DATABASE, uid = PLACE.HERE, PLACE.WORK, PLACE.LOGS, PLACE.PORT, PLACE.PLAYED, PLACE.DATABASE, PLACE.uid
SCOPES = ("club.read", "club.write", "member.read.basic", "member.read.details", "admin.write")
TODAY = dt.date.today()
REAL = ("club", "member")  # these two run; everything else is played


def day(offset: int) -> str:
    return (TODAY + dt.timedelta(days=offset)).isoformat()


# positions: key: (name, organ or None, places or None, the organ's own „Mitglied“ position)
CLUBS = {
    "A": {"id": uid("club-a"), "name": "SV Musterbach", "address": "Am Anger 3", "postal_code": "84000", "city": "Musterbach",
          "departments": {"haupt": "Hauptverein", "fussball": "Fußball", "tennis": "Tennis"}, "organs": {"vorstand": "Vorstandschaft", "ausschuss": "Festausschuss", "zeltlager": "Zeltlager", "kueche": "Lagerküche"},
          "positions": {"vorsitz": ("1. Vorsitz", "vorstand", 1, False), "kasse": ("Kassier", "vorstand", 1, False), "beisitz": ("Beisitz", "vorstand", 2, False),
                        "vorstand_mitglied": ("Mitglied", "vorstand", None, True), "festleitung": ("Festleitung", "ausschuss", None, False),
                        "ausschuss_mitglied": ("Mitglied", "ausschuss", None, True), "platzwart": ("Platzwart", None, None, False),
                        # only deleted, at the end
                        "lagerleitung": ("Lagerleitung", "zeltlager", None, False), "zeltlager_mitglied": ("Mitglied", "zeltlager", None, True), "koch": ("Küchenchef", "kueche", None, False),
                        "kueche_mitglied": ("Mitglied", "kueche", None, True), "zeugwart": ("Zeugwart", None, None, False), "chronist": ("Chronist", None, None, False)}},
    "B": {"id": uid("club-b"), "name": "TSV Fremdstadt", "address": "Ringstraße 9", "postal_code": "99000", "city": "Fremdstadt",
          "departments": {"fremd_haupt": "Hauptverein", "fremd_judo": "Judo"}, "organs": {"fremd_vorstand": "Leitung des TSV"},
          "positions": {"fremd_leitung": ("Vorstand Fremdstadt", "fremd_vorstand", 1, False), "fremd_stell": ("Stellvertretung Fremdstadt", "fremd_vorstand", 1, False),
                        "fremd_mitglied": ("Mitglied", "fremd_vorstand", None, True)}},
}
ABOVE = {"kueche": "zeltlager"}
A, B = CLUBS["A"]["id"], CLUBS["B"]["id"]
DEPARTMENT = {key: uid(f"department-{key}") for club in CLUBS.values() for key in club["departments"]}
ORGAN = {key: uid(f"organ-{key}") for club in CLUBS.values() for key in club["organs"]}
POSITION = {key: uid(f"position-{key}") for club in CLUBS.values() for key in club["positions"]}

# Roles of the role-service. Of its 55 rights those that matter here; the three standard roles are protected, and the role
# of a department admin holds every right but manage_subscription, in its department only.
RIGHTS = ("manage_club_settings", "manage_club_areas", "manage_roles", "manage_members", "view_members", "view_members_details", "view_member_statistics", "manage_teams", "manage_honors", "view_honors",
          "manage_finances", "view_finances", "manage_objects", "manage_meetings", "view_events", "read_news", "read_files", "manage_subscription")
ADMIN, DEPARTMENT_ADMIN, MEMBER_ROLE = "Vereinsadmin", "Abteilungsadmin", "Mitglied"
STANDARD = {ADMIN: RIGHTS, DEPARTMENT_ADMIN: RIGHTS[:-1], MEMBER_ROLE: ("view_events", "view_members", "read_news", "read_files", "view_honors")}
ROLES = {"A": {**STANDARD, "Mitgliederverwaltung": ("manage_members", "view_members", "view_members_details", "view_member_statistics"),
               "Kassenverwaltung": ("manage_finances", "view_finances"), "Vorstandsarbeit": ("manage_meetings",), "Platzpflege": ("manage_objects",), "Organigrammpflege": ("manage_club_areas",)},
         "B": dict(STANDARD)}
ROLE = {(club, role): uid(f"role-{club}-{role}") for club in ROLES for role in ROLES[club]}
# The roles a position brings along: (role, department or None for the whole club).
POSITION_ROLES = {"vorsitz": [(ADMIN, None)], "kasse": [("Kassenverwaltung", None)], "vorstand_mitglied": [("Vorstandsarbeit", None)], "platzwart": [("Platzpflege", "tennis")], "zeugwart": [("Platzpflege", None)], "lagerleitung": [("Vorstandsarbeit", None)],
                  "fremd_leitung": [(ADMIN, None)], "fremd_stell": [(ADMIN, None)]}

# Persons with a sign-in: (club, name, roles given by hand as (role, department or None)).
PERSONS = {
    "vera": ("A", "Vera Vogl", [(ADMIN, None)]),
    "mona": ("A", "Mona Meier", [("Mitgliederverwaltung", None)]),
    "nora": ("A", "Nora Nagel", [("Mitgliederverwaltung", None), (DEPARTMENT_ADMIN, "fussball")]),
    "dora": ("A", "Dora Dorn", [(DEPARTMENT_ADMIN, "fussball")]),
    "gerd": ("A", "Gerd Gruber", []),
    "mia": ("A", "Mia Moser", []),
    "tim": ("A", "Tim Thaler", []),
    "omar": ("A", "Omar Ott", []),
    "max": ("A", "Max Muster", []),
    "paul": ("A", "Paul Doppler", [("Mitgliederverwaltung", None)]),  # also a member of the other club
    "fritz": ("B", "Fritz Fremd", []),
}
BY_HAND = {**{key: roles for key, (_, _, roles) in PERSONS.items()}, "rolf_ohne": [(ADMIN, None)]}
WITHOUT_ROLE = {"omar"}  # the club took even the role „Mitglied“ away
USER = {key: uid(f"user-{key}") for key in (*PERSONS, "lena", "rolf", "eva")}


def club_of(person: str) -> str:
    return CLUBS[PERSONS[person][0]]["id"]


# key: (club, first name, last name, birth, joined, left, account). Nobody but the 52 of May has a birthday in May.
MEMBERS = {
    **{key: (club, *name.split(" ", 1), None, "2020-01-01", None, key) for key, (club, name, _) in PERSONS.items()},
    "mia": ("A", "Mia", "Moser", "1980-03-01", "2020-01-01", None, "mia"),
    "tim": ("A", "Tim", "Thaler", "1990-03-01", "2021-01-01", None, "tim"),
    "hans": ("A", "Hans", "Huber", "1970-03-01", "1999-04-01", None, None),
    "lena": ("A", "Lena", "Lang", None, "2015-01-01", None, "lena"),
    "ida": ("A", "Ida", "Kern", "1986-08-10", "2015-01-01", None, None),
    "karl": ("A", "Karl", "Amann", None, "1995-07-01", None, None),
    # Birthdays around the day of the run; the years do not matter.
    "bert": ("A", "Bert", "Heute", f"1960-{day(0)[5:]}", "2010-01-01", None, None),
    "olga": ("A", "Olga", "Zweiwochen", f"1970-{day(14)[5:]}", "2010-01-01", None, None),
    "rita": ("A", "Rita", "Danach", f"1980-{day(15)[5:]}", "2010-01-01", None, None),
    "alma": ("A", "Alma", "Ausgetreten", f"1950-{day(0)[5:]}", "1990-01-01", "2020-12-31", None),
    # The same person twice: without and with an account.
    "max_ohne": ("A", "Max", "Muster", "1988-08-08", "2010-01-01", None, None),
    "max": ("A", "Max", "Muster", None, "2026-11-01", None, "max"),
    "rolf_ohne": ("A", "Rolf", "Ritter", None, "2000-01-01", None, None),
    "rolf": ("A", "Rolf", "Ritter", None, "2026-11-01", None, "rolf"),
    "eva_ohne": ("A", "Eva", "Ecker", None, "2012-01-01", None, None),
    "eva": ("A", "Eva", "Ecker-Neu", None, "2026-11-01", None, "eva"),
    "paul": ("A", "Paul", "Doppler", None, "2021-01-01", None, "paul"),
    "paul_b": ("B", "Paul", "Doppler", None, "2019-01-01", None, "paul"),
    "berta": ("B", "Berta", "Fremdling", "1970-09-09", "1990-01-01", None, None),
    "bodo": ("B", "Bodo", "Fremdling", None, "1991-01-01", None, None),
    **{f"mai{n:02}": ("A", f"Mai{n:02}", "Berger", f"19{50 + n % 40}-05-{1 + n % 31:02}", "2018-01-01", None, None) for n in range(1, 53)},
}
MEMBER = {key: uid(f"member-{key}") for key in MEMBERS}
MORE = {
    "max_ohne": {"email": "max@example.org", "phone_number": "0871 1234", "address": "Lindenweg 4", "postal_code": "84001", "city": "Altbach"},
    "max": {"email": "max.muster@example.org"},
    "tim": {"email": "tim.thaler@example.org", "phone_number": "0871 998877"},
}
# Departments beside the default one every member belongs to.
IN_DEPARTMENT = {"mia": ["fussball"], "tim": ["fussball"], "hans": ["fussball"], "dora": ["fussball"], "nora": ["fussball"], "max_ohne": ["tennis"], "ida": ["tennis"], "berta": ["fremd_judo"]}
# Terms before the first command: member: (position, start, end).
TERMS = {"hans": [("kasse", "2024-01-01", None), ("vorstand_mitglied", "2024-01-01", None)], "max_ohne": [("platzwart", "2020-01-01", None)],
         "fritz": [("fremd_leitung", "2023-01-01", None), ("fremd_mitglied", "2023-01-01", None)]}


def name(member: str) -> str:
    return " ".join(MEMBERS[member][1:3])


def home(member: str) -> str:
    return CLUBS[MEMBERS[member][0]]["id"]


def main_department(member: str) -> str:
    return next(iter(CLUBS[MEMBERS[member][0]]["departments"]))


def first_roles() -> list[tuple]:
    """Role assignments before the first command: (member, role, department or None, source type, source id)."""
    rows = []
    for key, (club, *_) in MEMBERS.items():
        if key in WITHOUT_ROLE:
            continue
        rows += [(key, MEMBER_ROLE, None, None, None), (key, MEMBER_ROLE, main_department(key), None, None)]
        rows += [(key, MEMBER_ROLE, where, None, None) for where in IN_DEPARTMENT.get(key, [])]
        rows += [(key, role, where, None, None) for role, where in BY_HAND.get(key, [])]
        rows += [(key, role, where, "position_assignment", uid(f"term-{key}-{position}")) for position, _, _ in TERMS.get(key, []) for role, where in POSITION_ROLES.get(position, [])]
    return rows


def seed() -> dict[str, list[dict]]:
    """What the clubs already have: members, departments, terms, and all that hangs on the double entry of Max. Groups and
    distribution lists are made by the commands."""
    double, team, old_team, tags = MEMBER["max_ohne"], uid("team-herren"), uid("team-alte-herren"), uid("tag-category")
    ours = {"club_id": A}
    clubs = [(club, i) for club in CLUBS.values() for i in [club["id"]]]
    return {
        "clubs": [{"id": i, "name": club["name"], "slug": f"verein-{n}", "address": club["address"], "postal_code": club["postal_code"], "city": club["city"], "country": "Deutschland", "is_demo": False,
                   "is_verified": True, "has_paid_plan": False, "is_default": False, "version": 1} for n, (club, i) in enumerate(clubs)],
        "club_departments": [{"id": DEPARTMENT[key], "club_id": i, "name": label, "slug": key, "is_default": key == next(iter(club["departments"])), "version": 1}
                             for club, i in clubs for key, label in club["departments"].items()],
        "club_groups": [{"id": ORGAN[key], "club_id": i, "name": label, "parent_group_id": ORGAN[ABOVE[key]] if key in ABOVE else None, "department_id": DEPARTMENT[next(iter(club["departments"]))], "order_index": 0,
                         "is_default": False, "version": 1} for club, i in clubs for key, label in club["organs"].items()],
        "club_positions": [{"id": POSITION[key], "club_id": i, "name": label, "group_id": ORGAN[organ] if organ else None, "department_id": DEPARTMENT[next(iter(club["departments"]))], "max_count": places,
                            "order_index": 0, "is_default": default, "version": 1} for club, i in clubs for key, (label, organ, places, default) in club["positions"].items()],
        "members": [{"id": MEMBER[key], "club_id": home(key), "first_name": first, "last_name": last, "birthdate": birth, "joined_at": joined, "left_at": left, "user_id": USER.get(account), **MORE.get(key, {})}
                    for key, (_, first, last, birth, joined, left, account) in MEMBERS.items()],
        "membership_periods": [{"id": uid(f"period-{key}"), "club_id": home(key), "member_id": MEMBER[key], "joined_at": MEMBERS[key][4], "left_at": MEMBERS[key][5]} for key in MEMBERS],
        "member_department_assignments": [{"id": uid(f"in-{key}-{where}"), "club_id": home(key), "member_id": MEMBER[key], "department_id": DEPARTMENT[where], "is_default": where == main_department(key)}
                                          for key in MEMBERS for where in [main_department(key), *IN_DEPARTMENT.get(key, [])]],
        "member_position_assignments": [{"id": uid(f"term-{key}-{position}"), "club_id": home(key), "member_id": MEMBER[key], "position_id": POSITION[position], "start_date": start, "end_date": end}
                                        for key, terms in TERMS.items() for position, start, end in terms],
        "member_honors": [{"id": uid(f"honor-{title}"), **ours, "member_id": double, "honor_type": "CUSTOM", "title": title, "due_date": due, "honored_at": at, "auto_cascaded": False}
                          for title, due, at in (("Dank für den Platzbau", "2015-06-01", "2015-06-01T18:00:00Z"), ("15 Jahre dabei", "2025-01-01", None))],
        "teams": [{"id": key, **ours, "department_id": DEPARTMENT["tennis"], "name": label, "sport_type": "TENNIS", "gender": "MALE", "required_resource_count": 1, "buffer_before_minutes": 30, "buffer_after_minutes": 15}
                  for key, label in ((team, "Herren"), (old_team, "Alte Herren"))],
        "team_members": [{"id": uid(f"place-{key}-{at}"), **ours, "team_id": where, "member_id": MEMBER[key], "role": "PLAYER", "joined_at": "2022-01-01T00:00:00Z", "left_at": left}
                         for at, (key, where, left) in enumerate((("max_ohne", team, None), ("max", team, None), ("max_ohne", old_team, "2023-01-01T00:00:00Z")))],
        "member_shortcuts": [{"id": uid(f"shortcut-{key}"), **ours, "member_id": MEMBER[key], "label": "Neuigkeiten", "kind": "news", "config": "{}", "config_key": label, "position": 0}
                             for key, label in (("max_ohne", "eins"), ("max", "zwei"))],
        "tag_categories": [{"id": tags, **ours, "system_category": "NORMAL_TAG_CAT", "name": "Hilfe"}],
        "member_tags": [{"id": uid(f"tag-{label}"), **ours, "category_id": tags, "system_category": "NORMAL_TAG_CAT", "name": label} for label in ("Kuchen", "Fahrdienst")],
        "member_tag_assignments": [{"id": uid(f"tag-{label}-{key}"), **ours, "member_id": MEMBER[key], "tag_id": uid(f"tag-{label}"), "assigned_by": "MANUAL"}
                                   for key, label in (("max_ohne", "Kuchen"), ("max_ohne", "Fahrdienst"), ("max", "Kuchen"))],
        "families": [{"id": uid("family-muster"), **ours, "name": "Muster", "responsible_member_id": double}],
    }
