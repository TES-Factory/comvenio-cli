"""What this scenario plays beside the shared gateway (common/gateway.py): positions, events, rights, the files of the
content-service with their rights, and the two jobs of the automation-service.

    /store/<file>   the object store behind a presigned address"""
from __future__ import annotations

import base64
import hashlib
import sys
import uuid
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "common"))

import gateway  # noqa: E402
import world  # noqa: E402
from gateway import C, HOOKS, I, MAIN, STATE, caller, in_club, job_start, now, real, rules, user_token  # noqa: E402
from starlette.requests import Request  # noqa: E402
from starlette.responses import Response  # noqa: E402
from starlette.routing import Route  # noqa: E402
from world import CLUBS, DEPARTMENT, EVENT, FILE, POSITION  # noqa: E402

STATE["store_down"] = False
OBJECTS: dict[str, bytes] = {}
HOOKS["rights"] = lambda person: [(right, DEPARTMENT[where] if where else None) for right, where in world.PERSONS[person][2]]
HOOKS["held"] = lambda: sorted(FILES)
HOOKS["shown"] = lambda: {"files": {k: {**v, "head": OBJECTS.get(k, b"")[:5].decode("latin-1")} for k, v in FILES.items()}}


def file_entry(file: str, club: str, department: str, context: str, about: str | None, filename: str, kind: str, label: str | None, size: int | None = None) -> dict:
    """FileEntryRead of the content-service."""
    return {"club_id": club, "club_department_id": department, "context_type": context, "context_id": about, "sub_context_id": None, "filename": filename,
            "content_type": kind, "visibility": "private", "id": file, "is_active": True, "size_bytes": size, "etag": None, "status": "PENDING" if size is None else "READY",
            "context_label": label, "created_by": None, "created_at": now(), "updated_by": None, "updated_at": now(), "uploaded_at": None, "deleted_at": None,
            "deleted_by": None, "has_preview": False, "claimed_at": None}


FILES: dict[str, dict] = {FILE[key]: file_entry(FILE[key], club["id"], MAIN[club["id"]], "certificate_template", None, "vorlage.html", "text/html", None, len(world.TEMPLATE))
                          for key, club in (("vorlage", CLUBS["A"]), ("fremde_vorlage", CLUBS["B"]))}
OBJECTS.update({file: world.TEMPLATE.encode() for file in FILES})


# --------------------------------------------------------------------------- the neighbours


def position(club: dict, key: str) -> dict:
    return {"name": club["positions"][key], "description": None, "group_id": None, "department_id": MAIN[club["id"]], "max_count": 1, "order_index": 0, "id": POSITION[key],
            "club_id": club["id"], "is_default": False, "is_active": True, "created_at": now(), "updated_at": now(), "created_by": club["id"], "updated_by": None,
            "deleted_at": None, "deleted_by": None, "version": 1}


def event(club: dict, key: str) -> dict:
    title, start, end = club["events"][key]
    return {"title": title, "description": None, "location": "Vereinsheim", "start_time": start, "end_time": end, "event_type": "assembly", "visibility_scope": "club",
            "organizer_type": "club", "id": EVENT[key], "club_id": club["id"], "department_id": None, "status": "planned", "created_by": club["id"], "created_at": now()}


def has_access(request, found, body):
    return 200, world.allowed(found["user"], found["club"], found["right"], request.query_params.get("department_id"))


def may_file(request, entry: dict, right: str = "manage_honors", scope: str = "any") -> bool:
    """Certificates, their templates and letters: the content-service asks for manage_honors in the department of the file."""
    return world.allowed(caller(request) or "", entry["club_id"], right, entry["club_department_id"], scope)


FORBIDDEN = (403, {"detail": "Insufficient permissions"})
NO_FILE = (404, {"detail": "file not found"})


def file_show(request, found, body):
    entry = FILES.get(found["id"])
    if entry is None or entry["deleted_at"]:
        return NO_FILE
    return entry if may_file(request, entry) else FORBIDDEN


def file_delete(request, found, body):
    """For good only with the right to manage the files of this very department (content-service, require_file_rights_manage)."""
    entry = FILES.get(found["id"])
    if entry is None or entry["deleted_at"]:
        return NO_FILE
    if not may_file(request, entry, "set_rights_files", "department"):
        return FORBIDDEN
    if request.query_params.get("hard") == "true":
        FILES.pop(found["id"]), OBJECTS.pop(found["id"], None)
    else:
        entry["deleted_at"] = now()
    return 204, None


def new_file(request, body: dict, about: str | None, filename: str, label: str | None, size: int | None) -> dict | None:
    entry = file_entry(str(uuid.uuid4()), body["club_id"], body.get("club_department_id") or MAIN[body["club_id"]], body["context_type"], about, filename, body["content_type"], label, size)
    if STATE["store_down"] or not may_file(request, entry):
        return None
    FILES[entry["id"]] = entry
    return entry


def presign(request, found, body):
    entry = new_file(request, body, body.get("context_id"), body["filename"], body.get("context_label"), None)
    if entry is None:
        return FORBIDDEN if not STATE["store_down"] else (503, {"detail": "storage unavailable"})
    return {"file_id": entry["id"], "object_key": f"clubs/{entry['club_id']}/{entry['id']}", "upload_url": f"{world.PLAYED}/store/{entry['id']}", "headers": {}}


def finalize(request, found, body):
    entry, data = FILES.get(found["id"]), OBJECTS.get(found["id"])
    if entry is None or data is None:
        return NO_FILE
    entry.update(status="READY", size_bytes=len(data), etag=hashlib.md5(data).hexdigest(), uploaded_at=now())
    return {"ok": True, "etag": entry["etag"], "size_bytes": len(data)}


def bulk_store(request, found, body):
    stored, failed = [], []
    for item in body["items"]:
        data = base64.b64decode(item["content_b64"])
        entry = new_file(request, body, item["context_id"], item["filename"], item["context_label"], len(data))
        if entry is None:
            return FORBIDDEN
        OBJECTS[entry["id"]] = data
        stored.append({"context_id": item["context_id"], "file_id": entry["id"], "filename": item["filename"]})
    return {"stored": stored, "failed": failed}


def download(request, found, body):
    entry = FILES.get(body["file_id"])
    if entry is None or entry["deleted_at"]:
        return NO_FILE
    return {"url": f"{world.PLAYED}/store/{entry['id']}", "expires_in": 900} if may_file(request, entry) else FORBIDDEN


def of_context(request, found, body):
    return 200, [e for e in FILES.values() if not e["deleted_at"] and (e["club_id"], e["context_type"], e["context_id"]) == (found["club"], found["kind"], found["about"]) and may_file(request, e)]


async def job_steps(job: dict, user: str, token: str) -> list:
    """The steps of generate_honor_certificates and generate_honor_invitations: certificates in one order with the sign-in
    of the start, errors do not fail the job; letters in portions of 25 with a token of their own."""
    order, results = job["payload"], []
    ids, member = order["honor_ids"], f"http://127.0.0.1:{world.PORT['member']}/honors"
    if job["job_type"] == "generate_honor_certificates":
        parts = [("generate-certificates/bulk", {"honor_ids": ids, **{k: order[k] for k in ("certificate_date", "date_format") if order.get(k)}}, token)]
    else:
        more = {k: order[k] for k in ("planning_id", "letterhead_overrides", "department_id") if order.get(k)}
        parts = [("generate-invitations/bulk", {"honor_ids": ids[at:at + 25], **more}, user_token(user, 3600)) for at in range(0, len(ids), 25)]
    for path, body, key in parts:
        got = await real.post(f"{member}/{path}", json=body, headers={"Authorization": f"Bearer {key}"})
        got.raise_for_status()
        body = got.json()  # the certificates themselves are read from the files
        results.append({**{k: v for k, v in body.items() if k != "generated"}, "sources": sorted(x["template_source"] for x in body.get("generated") or [])})
    return results


def certificate(request, found, body):
    who = body["member_data"]
    return {"certificate_html": f"<!DOCTYPE html><html><body><h1>{who.get('honor_title')}</h1><p>{who.get('first_name')} {who.get('last_name')}</p><p>{who.get('due_date')}</p></body></html>"}


rules(
    ("GET", rf"role/roles/user/(?P<user>[0-9a-f-]{{36}})/has_access/club/{C}/permission/(?P<right>\w+)", has_access),
    ("POST", "ai/certificates/generate", certificate),
    ("GET", f"club/clubs/{I}/settings", {"letterhead_config": None}),
    ("GET", f"club/positions/{I}", in_club("positions", position, POSITION, "Position not found")),
    ("GET", f"event/events/{I}", in_club("events", event, EVENT, "Event not found")),
    ("GET", f"event/events/{I}/program-items", (200, [])),
    ("GET", f"event/events/areas/by-event/{I}", (200, [])),
    ("GET", f"content/files/{I}", file_show),
    ("DELETE", f"content/files/{I}", file_delete),
    ("POST", "content/files/presign-upload", presign),
    ("POST", f"content/files/{I}/finalize", finalize),
    ("POST", "content/files/bulk-store", bulk_store),
    ("POST", "content/files/download-url", download),
    ("GET", rf"content/files/by-context/{C}/(?P<kind>\w+)/(?P<about>[0-9a-f-]{{36}})", of_context),
    ("GET", f"content/logos/club/{I}/download-url", (404, {"detail": "Logo not found"})),
    ("POST", "automation/jobs", job_start(job_steps)),
)


async def store(request: Request) -> Response:
    file = request.path_params["file"]
    if request.method == "PUT":
        OBJECTS[file] = await request.body()
        return Response(status_code=200)
    return Response(OBJECTS[file], media_type=FILES[file]["content_type"]) if file in OBJECTS and file in FILES else Response(status_code=404)


if __name__ == "__main__":
    gateway.serve(Route("/store/{file}", store, methods=["GET", "PUT"]))
