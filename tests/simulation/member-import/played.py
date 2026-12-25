"""What this scenario plays beside the shared gateway (common/gateway.py): the rights of the role-service and the few
questions the member-service asks when somebody comes in."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "common"))

import gateway  # noqa: E402
import world  # noqa: E402
from gateway import C, CLUB, HOOKS, I, department, internal, rules  # noqa: E402
from world import RIGHTS, USER  # noqa: E402

PERSON = {user: key for key, user in USER.items()}


def has_access(request, found, body):
    person = PERSON.get(found["user"])
    return 200, person is not None and world.club_of(person) == found["club"] and found["right"] in RIGHTS[person]


def given(request, found, body):
    """POST /member-role-assignments/internal: a new member gets the standard role."""
    return (201, {"id": world.uid("assignment"), **body}) if internal(request) else (403, {"detail": "Invalid internal API key"})


def account_kind(request, found, body):
    return {"user_id": found["id"], "account_kind": "human", "persona_active": False, "persona_club_id": None} if internal(request) else (403, {"detail": "Invalid internal API key"})


HOOKS["rights"] = lambda person: [(right, None) for right in RIGHTS[person]]
rules(
    ("GET", rf"role/roles/user/(?P<user>[0-9a-f-]{{36}})/has_access/club/{C}/permission/(?P<right>\w+)", has_access),
    ("GET", f"club/internal/clubs/{C}/departments", lambda r, f, b: (200, [department(CLUB[f["club"]], key) for key in CLUB[f["club"]]["departments"]])),
    ("GET", f"role/roles/by-club/{C}", [{"id": world.uid("role-member"), "name": "Mitglied"}]),
    ("POST", "role/member-role-assignments/internal", given),
    ("GET", f"user/users/internal/{I}/account-kind", account_kind),
)

if __name__ == "__main__":
    gateway.serve()
