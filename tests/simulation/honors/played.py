"""The played side of the simulation: the gateway in front of the real member-service, and the neighbours the connector
and the member-service ask. Every answer has the form of the real service (commits in erwartung.json, "dienste").

    /api-sim/<service>/<path>   the gateway: `member` leads to the real service, everything else is played
    /svc/<service>/<path>       what the member-service asks its neighbours
    /store/<file>               the object store behind a presigned address
    /__sim/...                  the driver: what was sent, which files and jobs there are, faults

A fault meets one call of the connector: {"match": "<regex on 'METHOD service/path'>", "sql": ..., "how": ...}. `sql` runs
before the order reaches the service (somebody else was faster), `how` is "lost" (the answer does not arrive), "down" (the
order does not arrive) or "status:<n>"."""
from __future__ import annotations

import asyncio
import base64
import datetime as dt
import hashlib
import json
import re
import time
import uuid
from urllib.parse import parse_qs

import httpx
import psycopg2
import uvicorn
from jose import jwt
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

import identity
import world
from world import A, CLUBS, DEPARTMENT, EVENT, FILE, POSITION, USER

KEY, SECRET = identity.made_up("internal"), identity.made_up("jwt")
SEEN = open(world.LOGS / "connector.jsonl", "a", encoding="utf-8")
STATE: dict = {"fault": None, "sent": [], "jobs": [], "unknown": [], "store_down": False, "jobs_down": False}
OBJECTS: dict[str, bytes] = {}
CLUB = {club["id"]: club for club in CLUBS.values()}
real = httpx.AsyncClient(timeout=120)


def now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def user_token(user: str, seconds: int) -> str:
    return jwt.encode({"sub": user, "iat": int(time.time()), "exp": int(time.time()) + seconds}, SECRET, algorithm="HS256")


def caller(request: Request) -> str | None:
    try:
        return jwt.decode(request.headers.get("authorization", "").split(" ", 1)[1], SECRET, algorithms=["HS256"])["sub"]
    except Exception:  # noqa: BLE001 - no or no valid sign-in
        return None


def internal(request: Request) -> bool:
    return request.headers.get("x-internal-api-key") == KEY


def file_entry(file: str, club: str, department: str, context: str, about: str | None, filename: str, kind: str, label: str | None, size: int | None = None) -> dict:
    """FileEntryRead of the content-service."""
    return {"club_id": club, "club_department_id": department, "context_type": context, "context_id": about, "sub_context_id": None, "filename": filename,
            "content_type": kind, "visibility": "private", "id": file, "is_active": True, "size_bytes": size, "etag": None, "status": "PENDING" if size is None else "READY",
            "context_label": label, "created_by": None, "created_at": now(), "updated_by": None, "updated_at": now(), "uploaded_at": None, "deleted_at": None,
            "deleted_by": None, "has_preview": False, "claimed_at": None}


MAIN = {club["id"]: DEPARTMENT[next(iter(club["departments"]))] for club in CLUBS.values()}
FILES: dict[str, dict] = {FILE[key]: file_entry(FILE[key], club["id"], MAIN[club["id"]], "certificate_template", None, "vorlage.html", "text/html", None, len(world.TEMPLATE))
                          for key, club in (("vorlage", CLUBS["A"]), ("fremde_vorlage", CLUBS["B"]))}
OBJECTS.update({file: world.TEMPLATE.encode() for file in FILES})


# --------------------------------------------------------------------------- the neighbours


def department(club: dict, key: str) -> dict:
    return {"name": club["departments"][key], "description": None, "slug": key, "color_theme_1": None, "color_theme_2": None, "color_theme_3": None, "parent_department_id": None,
            "id": DEPARTMENT[key], "club_id": club["id"], "is_default": key == next(iter(club["departments"])), "created_at": now(), "updated_at": now(), "created_by": club["id"],
            "updated_by": None, "is_active": True, "responsible_member_id": None}


def position(club: dict, key: str) -> dict:
    return {"name": club["positions"][key], "description": None, "group_id": None, "department_id": MAIN[club["id"]], "max_count": 1, "order_index": 0, "id": POSITION[key],
            "club_id": club["id"], "is_default": False, "is_active": True, "created_at": now(), "updated_at": now(), "created_by": club["id"], "updated_by": None,
            "deleted_at": None, "deleted_by": None, "version": 1}


def event(club: dict, key: str) -> dict:
    title, start, end = club["events"][key]
    return {"title": title, "description": None, "location": "Vereinsheim", "start_time": start, "end_time": end, "event_type": "assembly", "visibility_scope": "club",
            "organizer_type": "club", "id": EVENT[key], "club_id": club["id"], "department_id": None, "status": "planned", "created_by": club["id"], "created_at": now()}


def in_club(kind: str, build, ids: dict, missing: str):
    """One object by its id: 404 when there is none, 403 for somebody who is not in its club."""
    def answer(request, found, body):
        club, key = next(((c, k) for c in CLUBS.values() for k in c[kind] if ids[k] == found["id"]), (None, None))
        if club is None:
            return 404, {"detail": missing}
        if not is_member(caller(request), club["id"]):
            return 403, {"detail": "Not a member of this club"}
        return build(club, key)
    return answer


def is_member(user: str | None, club: str) -> bool:
    return any(world.MEMBERS[m][6] and USER[world.MEMBERS[m][6]] == user and CLUBS[world.MEMBERS[m][0]]["id"] == club for m in world.MEMBERS)


def own_rights(request, found, body):
    """GET /permissions/effective/self as the role-service builds it (app/crud/club_permission.py)."""
    user, club = caller(request), request.query_params.get("club_id")
    person = next((p for p in world.PERSONS if USER[p] == user), None)
    if person is None or world.club_of(person) != club:
        return 403, {"detail": "Not a member of this club"}
    sources = [{"permission_key": right, "allowed": True, "scope": "department" if where else "club", "department_id": DEPARTMENT[where] if where else None, "assignment_type": "direct"}
               for right, where in world.PERSONS[person][2]]
    payload = {"club_id": club, "department_ids": sorted({s["department_id"] for s in sources if s["department_id"]}), "permissions": {s["permission_key"]: True for s in sources},
               "sources": sorted(sources, key=lambda s: (s["permission_key"], s["scope"], s["department_id"] or ""))}
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return {**payload, "member_id": world.MEMBER[person], "capability_version": base64.urlsafe_b64encode(hashlib.sha256(text.encode()).digest()).decode().rstrip("="), "generated_at": now()}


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


def noted(kind: str, answer):
    """What goes out to persons or feeds: kept for the driver."""
    def note(request, found, body):
        if not internal(request):
            return 403, {"detail": "Invalid internal API key"}
        STATE["sent"].append({"kind": kind, **body})
        return answer() if callable(answer) else answer
    return note


def job_start(request, found, body):
    """POST /jobs of the automation-service: 201 at once, the work goes on by itself."""
    if STATE["jobs_down"]:
        return 503, {"detail": "unavailable"}
    user, token = caller(request), request.headers["authorization"].split(" ", 1)[1]
    job = {"id": str(uuid.uuid4()), "job_type": body["job_type"], "payload": {**body["payload"], "user_id": user}, "current_step": None, "club_id": body.get("club_id"), "status": "pending",
           "definition_version": "1.0", "result": None, "error_message": None, "started_at": None, "finished_at": None, "created_at": now(), "updated_at": now(), "deleted_at": None}
    STATE["jobs"].append(job)
    asyncio.get_running_loop().create_task(job_run(job, user, token))
    return 201, dict(job)


async def job_run(job: dict, user: str, token: str) -> None:
    """The steps of generate_honor_certificates and generate_honor_invitations: certificates in one order with the sign-in
    of the start, errors do not fail the job; letters in portions of 25 with a token of their own."""
    job.update(status="running", started_at=now())
    order, results = job["payload"], []
    ids, member = order["honor_ids"], f"http://127.0.0.1:{world.PORT['member']}/honors"
    try:
        if job["job_type"] == "generate_honor_certificates":
            body = {"honor_ids": ids, **{k: order[k] for k in ("certificate_date", "date_format") if order.get(k)}}
            parts = [("generate-certificates/bulk", body, token)]
        else:
            more = {k: order[k] for k in ("planning_id", "letterhead_overrides", "department_id") if order.get(k)}
            parts = [("generate-invitations/bulk", {"honor_ids": ids[at:at + 25], **more}, user_token(user, 3600)) for at in range(0, len(ids), 25)]
        for path, body, key in parts:
            got = await real.post(f"{member}/{path}", json=body, headers={"Authorization": f"Bearer {key}"})
            got.raise_for_status()
            body = got.json()  # the certificates themselves are read from the files
            results.append({**{k: v for k, v in body.items() if k != "generated"}, "sources": sorted(x["template_source"] for x in body.get("generated") or [])})
        job.update(status="completed", result=results)
    except Exception as error:  # noqa: BLE001 - a job that breaks is failed
        job.update(status="failed", error_message=f"{type(error).__name__}: {error}"[:500])
    job["finished_at"] = now()


def certificate(request, found, body):
    who = body["member_data"]
    return {"certificate_html": f"<!DOCTYPE html><html><body><h1>{who.get('honor_title')}</h1><p>{who.get('first_name')} {who.get('last_name')}</p><p>{who.get('due_date')}</p></body></html>"}


I = r"(?P<id>[0-9a-f-]{36})"  # noqa: E741
C = r"(?P<club>[0-9a-f-]{36})"
RULES = [(method, re.compile(path + r"/?\Z"), answer) for method, path, answer in [
    ("GET", "role/health", {"status": "ok"}),
    ("GET", "role/permissions/effective/self", own_rights),
    ("GET", rf"role/roles/user/(?P<user>[0-9a-f-]{{36}})/has_access/club/{C}/permission/(?P<right>\w+)", has_access),
    ("GET", r"auth/\.well-known/oauth-authorization-server", {"issuer": "https://apidev.comvenio.app/auth"}),
    ("GET", rf"ai/club-agents/{C}/(?:capabilities|functions)", (404, {"detail": "not found"})),
    ("POST", "ai/certificates/generate", certificate),
    ("GET", f"club/clubs/{I}", lambda r, f, b: {k: v for k, v in CLUB[f["id"]].items() if not isinstance(v, dict)} | {"country": "Deutschland"}),
    ("GET", f"club/clubs/{I}/settings", {"letterhead_config": None}),
    ("GET", f"club/departments/by_dep_id/{I}", in_club("departments", department, DEPARTMENT, "Department not found")),
    ("GET", f"club/departments/by_club/{I}", lambda r, f, b: (200, [department(CLUB[f["id"]], k) for k in CLUB[f["id"]]["departments"]])),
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
    ("POST", "automation/jobs", job_start),
    ("POST", "automation/invalidate", {"ok": True}),
    ("POST", "notify/notify/internal/dispatch", noted("notify", {"ok": True})),
    ("POST", "message/feeds/internal/publish", noted("feed", lambda: {"id": str(uuid.uuid4())})),
    ("POST", "user/internal/chronicle", noted("chronicle", lambda: (201, {"id": str(uuid.uuid4())}))),
    ("POST", "log/logs", {"ok": True}),
]]


async def played(request: Request, path: str, body) -> Response:
    for method, form, answer in RULES:
        if method == request.method and (found := form.match(path)):
            out = answer(request, found.groupdict(), body) if callable(answer) else answer
            status, content = out if isinstance(out, tuple) else (200, out)
            return Response(status_code=204) if status == 204 else JSONResponse(content, status_code=status)
    STATE["unknown"].append(f"{request.method} {path}")
    return JSONResponse({"detail": "Not Found"}, status_code=404)


# --------------------------------------------------------------------------- the gateway


def sign_in(tail: str, form: dict[str, str], inside: bool) -> tuple[int, dict]:
    """The two routes of the auth-service the connector asks about a signed-in person."""
    p, at = identity.person_of(form.get("token", ""), world.PERSONS), int(time.time())
    if not inside:
        return 401, {"detail": "internal"}
    if tail == "introspect":
        return 200, {"active": False} if p is None else {
            "active": True, "sub": USER[p], "grant_id": world.uid(f"grant-{p}"), "client_id": identity.CLIENT, "club_id": world.club_of(p), "scope": " ".join(sorted(identity.SCOPES)),
            "aud": form.get("resource", ""), "iat": at - 5, "exp": at + 900, "jti": world.uid(f"token-{p}")}
    if tail == "actor-token" and p is not None:
        return 200, {"access_token": user_token(USER[p], 300), "expires_in": 300, "token_type": "Bearer"}
    return 404, {"detail": "not found"}


def readable(raw: bytes):
    try:
        return json.loads(raw) if raw else None
    except ValueError:
        return None


def run_sql(text: str) -> None:
    with psycopg2.connect(world.DATABASE) as db, db.cursor() as cursor:
        cursor.execute(text)


async def front(request: Request) -> Response:
    path, raw = request.path_params["path"], await request.body()
    if path.startswith("auth/oauth/"):
        form = {k: v[0] for k, v in parse_qs(raw.decode("utf-8", "replace")).items()}
        status, answer = sign_in(path[11:], form, internal(request))
        return JSONResponse(answer, status_code=status)
    fault, how = STATE["fault"], None
    if fault and re.search(fault["match"], f"{request.method} {path}"):
        STATE["fault"], how = None, fault.get("how")
        if fault.get("sql"):
            run_sql(fault["sql"])
    if how == "down":
        out = Response(status_code=599)
    elif how and how.startswith("status:"):
        out = JSONResponse({"detail": "error"}, status_code=int(how[7:]))
    elif path.startswith("member/"):
        headers = {k: v for k, v in request.headers.items() if k in ("authorization", "content-type", "accept", "x-internal-api-key", "idempotency-key")}
        got = await real.request(request.method, f"http://127.0.0.1:{world.PORT['member']}/{path[7:]}", params=request.query_params, content=raw, headers=headers)
        out = Response(got.content, got.status_code, media_type=got.headers.get("content-type"))
    else:
        out = await played(request, path, readable(raw))
    SEEN.write(json.dumps({"from": request.headers.get("x-comvenio-sim-from"), "method": request.method, "path": path, "query": str(request.url.query), "body": readable(raw),
                           "status": out.status_code, "fault": how or bool(fault and STATE["fault"] is None), "answer": readable(out.body)}, ensure_ascii=False) + "\n")
    SEEN.flush()
    if how in ("lost", "down"):
        request.scope["drop"] = True
        raise ConnectionResetError("the simulation cuts this connection")
    return out


async def neighbour(request: Request) -> Response:
    return await played(request, request.path_params["path"], readable(await request.body()))


async def store(request: Request) -> Response:
    file = request.path_params["file"]
    if request.method == "PUT":
        OBJECTS[file] = await request.body()
        return Response(status_code=200)
    return Response(OBJECTS[file], media_type=FILES[file]["content_type"]) if file in OBJECTS and file in FILES else Response(status_code=404)


async def state(request: Request) -> Response:
    """GET: what there is; POST: sets parts of it."""
    if request.method == "POST":
        STATE.update(await request.json())
    return JSONResponse({**STATE, "files": {k: {**v, "head": OBJECTS.get(k, b"")[:5].decode("latin-1")} for k, v in FILES.items()}})


class Cut:
    """A connection that ends without an answer: the server closes it before the first byte."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        try:
            await self.app(scope, receive, send)
        except ConnectionResetError:
            transport = getattr(getattr(send, "__self__", None), "transport", None)
            if transport is not None:
                transport.close()


EVERY = ["GET", "POST", "PUT", "PATCH", "DELETE"]
app = Cut(Starlette(routes=[Route("/api-sim/{path:path}", front, methods=EVERY), Route("/svc/{path:path}", neighbour, methods=EVERY),
                            Route("/store/{file}", store, methods=["GET", "PUT"]), Route("/__sim/state", state, methods=["GET", "POST"])]))

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=world.PORT["played"], log_level="warning", timeout_keep_alive=600)
