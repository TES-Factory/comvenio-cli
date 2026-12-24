"""What this scenario plays beside the shared gateway (common/gateway.py): the bodies and positions of the club-service, a
role-service that keeps who holds which role, and the merge job of the automation-service. The role-service follows the code
of the service: idempotent assignments with a source, the derived role of a department admin (role-standard-department-admin
v1), the last admin with an account, and the answers a caller without `manage_roles` gets."""
from __future__ import annotations

import sys
import uuid
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "common"))

from starlette.responses import JSONResponse  # noqa: E402
from starlette.routing import Route  # noqa: E402

import gateway  # noqa: E402
import world  # noqa: E402
from gateway import C, CLUB, HOOKS, I, MAIN, STATE, caller, in_club, internal, is_member, job_start, noted, now, real, rules  # noqa: E402
from world import ADMIN, CLUBS, DEPARTMENT, DEPARTMENT_ADMIN, MEMBER, ORGAN, POSITION, ROLE, ROLES, USER  # noqa: E402

STATE["replaced"] = []  # which services the merge job asked, in this order
KEY_OF = {club["id"]: key for key, club in CLUBS.items()}
ACCOUNT = {MEMBER[key]: USER.get(row[6]) for key, row in world.MEMBERS.items()}

# --------------------------------------------------------------------------- club-service


def position(club: dict, key: str) -> dict:
    """ClubPositionRead."""
    label, organ, places, default = club["positions"][key]
    return {"name": label, "description": None, "group_id": ORGAN[organ] if organ else None, "department_id": MAIN[club["id"]], "max_count": places, "order_index": 0, "id": POSITION[key],
            "club_id": club["id"], "is_default": default, "is_active": True, "created_at": now(), "updated_at": now(), "created_by": club["id"], "updated_by": None, "deleted_at": None,
            "deleted_by": None, "version": 1}


def organ(club: dict, key: str) -> dict:
    """ClubGroupRead."""
    return {"name": club["organs"][key], "description": None, "parent_group_id": None, "department_id": MAIN[club["id"]], "order_index": 0, "id": ORGAN[key], "club_id": club["id"],
            "is_default": False, "is_active": True, "created_at": now(), "updated_at": now(), "created_by": club["id"], "updated_by": None, "deleted_at": None, "deleted_by": None, "version": 1}


def positions_of_club(request, found, body):
    if not is_member(caller(request), found["id"]):
        return 403, {"detail": "Not a member of this club"}
    return 200, [position(CLUB[found["id"]], key) for key in CLUB[found["id"]]["positions"]]


def positions_of_organ(request, found, body):
    club, key = next(((c, k) for c in CLUBS.values() for k in c["organs"] if ORGAN[k] == found["id"]), (None, None))
    if club is None:
        return 404, {"detail": "Gruppe nicht gefunden"}
    if not internal(request) and not is_member(caller(request), club["id"]):
        return 403, {"detail": "Not a member of this club"}
    return 200, [position(club, k) for k, row in club["positions"].items() if row[1] == key]


def positions_inside(request, found, body):
    if not internal(request):
        return 403, {"detail": "Invalid internal API key"}
    club = CLUB[found["id"]]
    return 200, [{**position(club, key), "group_name": club["organs"].get(row[1])} for key, row in club["positions"].items()]


# --------------------------------------------------------------------------- role-service

HELD: list[dict] = []  # MemberRoleAssignmentRead without the role


def role(club: str, name: str) -> dict:
    """ClubRoleRead."""
    made = {"created_by": CLUBS[club]["id"], "updated_by": None, "created_at": now(), "updated_at": now(), "deleted_at": None, "deleted_by": None, "is_active": True}
    return {"id": ROLE[club, name], "name": name, "club_id": CLUBS[club]["id"], "description": None, "is_protected": name in world.STANDARD, **made,
            "permissions": [{"id": world.uid(f"right-{club}-{name}-{key}"), "club_id": CLUBS[club]["id"], "role_id": ROLE[club, name], "permission_key": key, "allowed": key in ROLES[club][name], **made}
                            for key in world.RIGHTS]}


NAMES = {id_: key for key, id_ in ROLE.items()}


def shown(row: dict) -> dict:
    return {**row, "role": role(*NAMES[row["role_id"]])}


def give(member: str, role_id: str, club: str, department: str | None, source: str | None, source_id: str | None, by: str) -> dict:
    """assign_member_to_role with allow_existing: the same assignment is stored once."""
    key = {"member_id": member, "role_id": role_id, "scope": "department" if department else "club", "club_id": club, "department_id": department, "source_type": source, "source_id": source_id}
    there = next((row for row in HELD if all(row[k] == v for k, v in key.items())), None)
    if there is None:
        there = {**key, "id": str(uuid.uuid4()), "created_by": by, "updated_by": None, "created_at": now(), "updated_at": now(), "deleted_at": None, "deleted_by": None, "is_active": True}
        HELD.append(there)
        sync(club)
    return there


def sync(club: str) -> None:
    """app/services/department_admin.py, sync_club: every member who is club admin holds exactly one derived role of a
    department admin in the default department, none of which outlives the last admin role."""
    admin, derived = ROLE[KEY_OF[club], ADMIN], ROLE[KEY_OF[club], DEPARTMENT_ADMIN]
    admins = {row["member_id"]: row["id"] for row in reversed(HELD) if row["club_id"] == club and row["role_id"] == admin and row["scope"] == "club"}
    HELD[:] = [row for row in HELD if row["club_id"] != club or row["source_type"] != "club_admin_role" or row["member_id"] in admins]
    for member, source in admins.items():
        mine = [row for row in HELD if row["member_id"] == member and row["role_id"] == derived and row["department_id"] == MAIN[club]]
        for row in mine:
            if row["source_type"] == "club_admin_role":
                row["source_id"] = source
        if not mine:
            HELD.append({"member_id": member, "role_id": derived, "scope": "department", "club_id": club, "department_id": MAIN[club], "source_type": "club_admin_role", "source_id": source,
                         "id": str(uuid.uuid4()), "created_by": club, "updated_by": None, "created_at": now(), "updated_at": now(), "deleted_at": None, "deleted_by": None, "is_active": True})


def take(gone: list[dict], replaced_by: str | None = None):
    """Removes assignments; the club keeps an admin with an account (app/utils/letzter_admin.py)."""
    for club in {row["club_id"] for row in gone}:
        admin = ROLE[KEY_OF[club], ADMIN]
        left = {row["member_id"] for row in HELD if row["role_id"] == admin and row["club_id"] == club and row not in gone} | {replaced_by}
        lost = [row for row in gone if row["role_id"] == admin and row["club_id"] == club and ACCOUNT.get(row["member_id"])]
        if lost and not any(ACCOUNT.get(member) for member in left):
            return 409, {"detail": {"code": "LAST_CLUB_ADMIN", "message": "Das ist der letzte Vereinsadmin mit Konto."}}
    HELD[:] = [row for row in HELD if row not in gone]
    for club in {row["club_id"] for row in gone}:
        sync(club)
    return 204, None


def member_of(user: str | None, club: str) -> str | None:
    return next((MEMBER[key] for key, row in world.MEMBERS.items() if row[6] and USER[row[6]] == user and world.home(key) == club), None)


def may(user: str | None, club: str, right: str, department: str | None = None) -> bool:
    """has_access: without a department only a role of the whole club counts."""
    member = member_of(user, club)
    return any(row["member_id"] == member and row["club_id"] == club and right in ROLES[NAMES[row["role_id"]][0]][NAMES[row["role_id"]][1]]
               and (row["scope"] == "club" or department is not None and row["department_id"] == department) for row in HELD) if member else False


def needs_manage_roles(request, club: str):
    if internal(request) or may(caller(request), club, "manage_roles"):
        return None
    return 403, {"detail": {"code": "MISSING_MANAGE_ROLES", "message": "Missing permission: manage_roles", "club_id": club}}


def has_access(request, found, body):
    return 200, may(found["user"], found["club"], found["right"], request.query_params.get("department_id"))


def roles_of_club(request, found, body):
    if not internal(request) and not is_member(caller(request), found["club"]):
        return 403, {"detail": "Not a member of this club"}
    return 200, [role(KEY_OF[found["club"]], name) for name in ROLES[KEY_OF[found["club"]]]]


def holders(request, found, body):
    club = CLUBS[NAMES[found["id"]][0]]["id"]
    return needs_manage_roles(request, club) or (200, [shown(row) for row in HELD if row["role_id"] == found["id"]])


def roles_of_member(request, found, body):
    club = request.query_params.get("club_id")
    if not internal(request) and member_of(caller(request), club) != found["id"] and (no := needs_manage_roles(request, club)):
        return no
    return 200, [shown(row) for row in HELD if row["member_id"] == found["id"] and row["club_id"] == club]


def roles_of_position(request, found, body):
    """ClubPositionRoleRead."""
    club, key = next(((c, k) for c, club in CLUBS.items() for k in club["positions"] if POSITION[k] == found["id"]), (None, None))
    if club is None:
        return (200, []) if internal(request) else (404, {"detail": "Position not found"})
    if no := needs_manage_roles(request, CLUBS[club]["id"]):
        return no
    made = {"created_at": now(), "created_by": CLUBS[club]["id"], "updated_at": None, "updated_by": None, "deleted_at": None, "deleted_by": None, "is_active": True}
    return 200, [{"club_id": CLUBS[club]["id"], "position_id": found["id"], "role_id": ROLE[club, name], "department_id": DEPARTMENT[where] if where else None,
                  "id": world.uid(f"link-{key}-{name}"), **made, "role": role(club, name)} for name, where in STATE["position_roles"].get(key, [])]


def give_inside(request, found, body):
    if not internal(request):
        return 403, {"detail": "Invalid internal API key"}
    given = [give(x["member_id"], x["role_id"], x["club_id"], x.get("department_id"), x.get("source_type"), x.get("source_id"), caller(request)) for x in (body if isinstance(body, list) else [body])]
    return 201, [shown(row) for row in given] if isinstance(body, list) else shown(given[0])


def take_by_source(request, found, body):
    if not internal(request):
        return 403, {"detail": "Invalid internal API key"}
    return take([row for row in HELD if (row["source_type"], row["source_id"]) == (body["source_type"], body["source_id"])])


def take_one(request, found, body):
    row = next((row for row in HELD if row["id"] == found["id"]), None)
    if row is None:
        return 404, {"detail": {"code": "ROLE_ASSIGNMENT_NOT_FOUND", "assignment_id": found["id"]}}
    return needs_manage_roles(request, row["club_id"]) or take([row])


def replace_roles(old: str, new: str, club: str) -> dict:
    """POST /internal/replace-member-id of the role-service: a role both entries have stays once."""
    key = lambda row: (row["role_id"], row["scope"], row["department_id"])  # noqa: E731
    theirs, mine = [row for row in HELD if (row["member_id"], row["club_id"]) == (old, club)], {key(row) for row in HELD if (row["member_id"], row["club_id"]) == (new, club)}
    for row in theirs:
        if key(row) in mine:
            HELD.remove(row)
        else:
            row["member_id"] = new
            mine.add(key(row))
    sync(club)
    return {"updated_rows": len(theirs), "details": {"role_assignments": len(theirs)}}


STATE["position_roles"] = {key: [list(link) for link in links] for key, links in world.POSITION_ROLES.items()}
for key_, name_, where_, source_, source_id_ in world.first_roles():
    give(MEMBER[key_], ROLE[world.MEMBERS[key_][0], name_], world.home(key_), DEPARTMENT[where_] if where_ else None, source_, source_id_, world.home(key_))

HOOKS["rights"] = lambda person: sorted({(right, row["department_id"]) for row in HELD if row["member_id"] == MEMBER[person] for right in ROLES[NAMES[row["role_id"]][0]][NAMES[row["role_id"]][1]]},
                                        key=lambda x: (x[0], x[1] or ""))
HOOKS["held"] = lambda: sorted("|".join(str(row[k]) for k in ("id", "member_id", "role_id", "department_id", "source_id")) for row in HELD)
HOOKS["shown"] = lambda: {"roles": [{**row, "role": NAMES[row["role_id"]][1]} for row in HELD]}

# --------------------------------------------------------------------------- automation-service


def replaced(request, found, body):
    """POST /internal/replace-member-id of a service whose rows are not part of this simulation, and of the role-service."""
    if not internal(request):
        return 403, {"detail": "Invalid internal API key"}
    STATE["replaced"].append(found["service"])
    if found["service"] == "role":
        return replace_roles(body["old_member_id"], body["new_member_id"], body["club_id"])
    return {"updated_rows": 0, "details": {}}


async def merge(job: dict, user: str, token: str) -> dict:
    """The steps of merge_member (app/services/automation_jobs/merge_member_steps.py), in their order. A step that must
    succeed ends the job when it fails; the others are passed over."""
    order, member, inside = job["payload"], f"http://127.0.0.1:{world.PORT['member']}", {"x-internal-api-key": gateway.KEY}
    old, new, club = order["source_member_id"], order["target_member_id"], order["club_id"]
    source, target = [(await real.get(f"{member}/members/{x}", headers={"Authorization": f"Bearer {token}"})) for x in (old, new)]
    source.raise_for_status(), target.raise_for_status()
    if source.json()["user_id"] is not None or target.json()["user_id"] is None:
        raise RuntimeError("source member must be unregistered, target member registered")
    results = {}
    for service, must in (("member", True), ("event", False), ("task", False), ("meeting", False), ("content", False), ("object", False), ("role", True), ("club", False), ("tournament", False)):
        place = member if service == "member" else f"{world.PLAYED}/svc/{service}"
        try:
            got = await real.post(f"{place}/internal/replace-member-id", json={"old_member_id": old, "new_member_id": new, "club_id": club}, headers=inside)
            got.raise_for_status()
            results[f"{service}_service"] = got.json()
        except Exception:  # noqa: BLE001 - as the worker of the automation-service
            if must:
                raise
    for path, body in (("record-merge", {"source_member_id": old, "target_member_id": new, "club_id": club, "merged_by": user, "automation_job_id": job["id"], "service_results": results,
                                         "reason": order["reason"]}), ("soft-delete-member", {"member_id": old, "deleted_by": user})):
        (await real.post(f"{member}/internal/{path}", json=body, headers=inside)).raise_for_status()
    return results


def account_kind(request, found, body):
    return {"user_id": found["id"], "account_kind": "human", "persona_active": False, "persona_club_id": None} if internal(request) else (403, {"detail": "Invalid internal API key"})


rules(
    ("GET", f"club/positions/{I}", in_club("positions", position, POSITION, "Position nicht gefunden")),
    ("GET", f"club/positions/by_club/{I}", positions_of_club),
    ("GET", f"club/positions/by_group/{I}", positions_of_organ),
    ("GET", f"club/groups/{I}", in_club("organs", organ, ORGAN, "Gruppe nicht gefunden")),
    ("GET", f"club/internal/clubs/{I}/positions", positions_inside),
    ("GET", rf"role/roles/user/(?P<user>[0-9a-f-]{{36}})/has_access/club/{C}/permission/(?P<right>\w+)", has_access),
    ("GET", f"role/roles/by-club/{C}", roles_of_club),
    ("GET", f"role/position-roles/by-position/{I}", roles_of_position),
    ("GET", f"role/member-role-assignments/by-role/{I}", holders),
    ("GET", f"role/member-role-assignments/by-member/{I}", roles_of_member),
    ("POST", "role/member-role-assignments/internal(?:/bulk)?", give_inside),
    ("POST", "role/member-role-assignments/by-source/delete", take_by_source),
    ("DELETE", f"role/member-role-assignments/{I}", take_one),
    ("POST", "(?P<service>event|task|meeting|content|object|role|club|tournament)/internal/replace-member-id", replaced),
    ("GET", f"user/users/internal/{I}/account-kind", account_kind),
    ("POST", "content/internal/member-photos/delete", {"deleted": 0}),
    ("POST", "automation/internal/trigger-position-sync", noted("position-sync", {"ok": True})),
    ("POST", "automation/jobs", job_start(merge)),
)


async def rename(request):
    """POST /__sim/rename {"kind", "key", "name"}: somebody gives a department another name while an order is open."""
    order = await request.json()
    club = next(c for c in CLUBS.values() if order["key"] in c[order["kind"]])
    club[order["kind"]][order["key"]] = order["name"]
    return JSONResponse({"ok": True})


if __name__ == "__main__":
    gateway.serve(Route("/__sim/rename", rename, methods=["POST"]))
