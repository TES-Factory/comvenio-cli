"""The played side every scenario shares: the gateway in front of the real member-service (and what else world.REAL names), the sign-in, and what the
neighbours answer in every simulation. A scenario's played.py adds its own answers and starts it with `serve`. Every answer
has the form of the real service (commits in erwartung.json, "dienste").

    /api-sim/<service>/<path>   the gateway: a real service gets the call, everything else is played
    /svc/<service>/<path>       what a real service asks its neighbours
    /__sim/state                the driver: what was sent, which jobs there are, faults

A fault meets one call of the connector: {"match": "<regex on 'METHOD service/path'>", "body": "<regex on the body, optional>",
"sql": ..., "how": ...}. `sql` runs
before the order reaches the service (somebody else was faster), `how` is "lost" (the answer does not arrive), "down" (the
order does not arrive) or "status:<n>". `after` is {"match": ..., "sql": ...}: the sql runs once, right after a service has
answered that call of a neighbour. `off` lists faults that stay, on 'gateway METHOD service/path' or 'service METHOD
service/path'."""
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
from world import CLUBS, DEPARTMENT, USER

KEY, SECRET = identity.made_up("internal"), identity.made_up("jwt")
SEEN = open(world.LOGS / "connector.jsonl", "a", encoding="utf-8")
REAL = getattr(world, "REAL", ("member",))
STATE: dict = {"fault": None, "after": None, "off": [], "sent": [], "jobs": [], "unknown": [], "jobs_down": False}
CLUB = {club["id"]: club for club in CLUBS.values()}
MAIN = {club["id"]: DEPARTMENT[next(iter(club["departments"]))] for club in CLUBS.values()}
# What a scenario puts in: the rights of a person, and what the driver compares and sees beside the messages and jobs.
HOOKS: dict = {"rights": lambda person: [], "held": lambda: None, "shown": dict}
RULES: list = []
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


# --------------------------------------------------------------------------- the neighbours


def department(club: dict, key: str) -> dict:
    return {"name": club["departments"][key], "description": None, "slug": key, "color_theme_1": None, "color_theme_2": None, "color_theme_3": None, "parent_department_id": None,
            "id": DEPARTMENT[key], "club_id": club["id"], "is_default": key == next(iter(club["departments"])), "created_at": now(), "updated_at": now(), "created_by": club["id"],
            "updated_by": None, "is_active": True, "responsible_member_id": None}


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
    """GET /permissions/effective/self as the role-service builds it (app/crud/club_permission.py); HOOKS["rights"] names
    the rights of a person as (permission, department id or None for the whole club)."""
    user, club = caller(request), request.query_params.get("club_id")
    person = next((p for p in world.PERSONS if USER[p] == user), None)
    if person is None or world.club_of(person) != club:
        return 403, {"detail": "Not a member of this club"}
    sources = [{"permission_key": right, "allowed": True, "scope": "department" if where else "club", "department_id": where, "assignment_type": "direct"}
               for right, where in HOOKS["rights"](person)]
    payload = {"club_id": club, "department_ids": sorted({s["department_id"] for s in sources if s["department_id"]}), "permissions": {s["permission_key"]: True for s in sources},
               "sources": sorted(sources, key=lambda s: (s["permission_key"], s["scope"], s["department_id"] or ""))}
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return {**payload, "member_id": world.MEMBER[person], "capability_version": base64.urlsafe_b64encode(hashlib.sha256(text.encode()).digest()).decode().rstrip("="), "generated_at": now()}


def noted(kind: str, answer):
    """What goes out to persons or feeds: kept for the driver."""
    def note(request, found, body):
        if not internal(request):
            return 403, {"detail": "Invalid internal API key"}
        STATE["sent"].append({"kind": kind, **body})
        return answer() if callable(answer) else answer
    return note


def job_start(steps):
    """POST /jobs of the automation-service: 201 at once, the work goes on by itself. `steps(job, user, token)` does it and
    returns the result; an error in it is a failed job."""
    async def work(job: dict, user: str, token: str) -> None:
        job.update(status="running", started_at=now())
        try:
            job.update(status="completed", result=await steps(job, user, token))
        except Exception as error:  # noqa: BLE001 - a job that breaks is failed
            job.update(status="failed", error_message=f"{type(error).__name__}: {error}"[:500])
        job["finished_at"] = now()

    def start(request, found, body):
        if STATE["jobs_down"]:
            return 503, {"detail": "unavailable"}
        user, token = caller(request), request.headers["authorization"].split(" ", 1)[1]
        job = {"id": str(uuid.uuid4()), "job_type": body["job_type"], "payload": {**body["payload"], "user_id": user}, "current_step": None, "club_id": body.get("club_id"), "status": "pending",
               "definition_version": "1.0", "result": None, "error_message": None, "started_at": None, "finished_at": None, "created_at": now(), "updated_at": now(), "deleted_at": None}
        STATE["jobs"].append(job)
        asyncio.get_running_loop().create_task(work(job, user, token))
        return 201, dict(job)
    return start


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
            "active": True, "sub": USER[p], "grant_id": world.uid(f"grant-{p}"), "client_id": identity.CLIENT, "club_id": world.club_of(p), "scope": " ".join(sorted(world.SCOPES)),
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


def broken(side: str, request: Request, path: str) -> str | None:
    """A fault that stays until the driver takes it back."""
    return next((off["how"] for off in STATE["off"] if re.search(off["match"], f"{side} {request.method} {path}")), None)


def failed(how: str) -> Response:
    return Response(status_code=599) if how == "down" else JSONResponse({"detail": "error"}, status_code=int(how[7:]))


async def answered(request: Request, path: str, raw: bytes) -> Response:
    """By the real service, or played."""
    service, _, rest = path.partition("/")
    if service not in REAL:
        return await played(request, path, readable(raw))
    headers = {k: v for k, v in request.headers.items() if k in ("authorization", "content-type", "accept", "x-internal-api-key", "idempotency-key")}
    got = await real.request(request.method, f"http://127.0.0.1:{world.PORT[service]}/{rest}", params=request.query_params, content=raw, headers=headers)
    return Response(got.content, got.status_code, media_type=got.headers.get("content-type"))


async def front(request: Request) -> Response:
    path, raw = request.path_params["path"], await request.body()
    if path.startswith("auth/oauth/"):
        form = {k: v[0] for k, v in parse_qs(raw.decode("utf-8", "replace")).items()}
        status, answer = sign_in(path[11:], form, internal(request))
        return JSONResponse(answer, status_code=status)
    fault, how = STATE["fault"], broken("gateway", request, path)
    if fault and re.search(fault["match"], f"{request.method} {path}") and re.search(fault.get("body", ""), raw.decode("utf-8", "replace")):
        STATE["fault"], how = None, fault.get("how")
        if fault.get("sql"):
            run_sql(fault["sql"])
    if how and how != "lost":
        out = failed(how)
    else:
        out = await answered(request, path, raw)
    SEEN.write(json.dumps({"from": request.headers.get("x-comvenio-sim-from"), "method": request.method, "path": path, "query": str(request.url.query), "body": readable(raw),
                           "status": out.status_code, "fault": how or bool(fault and STATE["fault"] is None), "answer": readable(out.body)}, ensure_ascii=False) + "\n")
    SEEN.flush()
    if how in ("lost", "down"):
        request.scope["drop"] = True
        raise ConnectionResetError("the simulation cuts this connection")
    return out


async def neighbour(request: Request) -> Response:
    path, raw = request.path_params["path"], await request.body()
    if how := broken("service", request, path):
        if how == "down":
            raise ConnectionResetError("the simulation cuts this connection")
        return failed(how)
    out, after = await answered(request, path, raw), STATE["after"]
    if after and re.search(after["match"], f"{request.method} {path}"):
        STATE["after"] = None
        run_sql(after["sql"])
    return out


async def state(request: Request) -> Response:
    """GET: what there is; POST: sets parts of it."""
    if request.method == "POST":
        STATE.update(await request.json())
    return JSONResponse({**STATE, "held": HOOKS["held"](), **HOOKS["shown"]()})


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


I = r"(?P<id>[0-9a-f-]{36})"  # noqa: E741
C = r"(?P<club>[0-9a-f-]{36})"


def rules(*more: tuple) -> None:
    """The answers of the played services: (method, path, answer); an answer is a value, (status, value) or a function."""
    RULES.extend((method, re.compile(path + r"/?\Z"), answer) for method, path, answer in more)


rules(
    ("GET", "role/health", {"status": "ok"}),
    ("GET", "role/permissions/effective/self", own_rights),
    ("GET", r"auth/\.well-known/oauth-authorization-server", {"issuer": "https://apidev.comvenio.app/auth"}),
    ("GET", rf"ai/club-agents/{C}/(?:capabilities|functions)", (404, {"detail": "not found"})),
    ("GET", f"club/clubs/{I}", lambda r, f, b: {k: v for k, v in CLUB[f["id"]].items() if not isinstance(v, dict)} | {"country": "Deutschland"}),
    ("GET", f"club/departments/by_dep_id/{I}", in_club("departments", department, DEPARTMENT, "Department not found")),
    ("GET", f"club/departments/by_club/{I}", lambda r, f, b: (200, [department(CLUB[f["id"]], k) for k in CLUB[f["id"]]["departments"]])),
    ("POST", "automation/invalidate", {"ok": True}),
    ("POST", "notify/notify/internal/dispatch", noted("notify", {"ok": True})),
    ("POST", "message/feeds/internal/publish", noted("feed", lambda: {"id": str(uuid.uuid4())})),
    ("POST", "user/internal/chronicle", noted("chronicle", lambda: (201, {"id": str(uuid.uuid4())}))),
    ("POST", "log/logs", {"ok": True}),
)

EVERY = ["GET", "POST", "PUT", "PATCH", "DELETE"]


def serve(*more: Route) -> None:
    app = Cut(Starlette(routes=[Route("/api-sim/{path:path}", front, methods=EVERY), Route("/svc/{path:path}", neighbour, methods=EVERY),
                                Route("/__sim/state", state, methods=["GET", "POST"]), *more]))
    uvicorn.run(app, host="127.0.0.1", port=world.PORT["played"], log_level="warning", timeout_keep_alive=600)
