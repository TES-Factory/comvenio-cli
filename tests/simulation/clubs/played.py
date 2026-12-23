"""The gateway of SIM1, and what only the connector asks for: the machine grants of the auth-service, the own rights from
the role-service, and errors on the way between connector and service.

POST /__sim/state {"connector": {"match": "<regex on 'METHOD service/path'>", "how": "<below>", "times": n}} meets calls of
the connector only, and never the tried-out order of a preview (dry_run):
    lost         the order goes through, the answer does not arrive
    down         the connection ends before the order arrives
    status:<n>   the order does not arrive, the service answers <n>; a body can be given as "body"
{"member_before": true} leads to the member-service that does not know the age class yet.
Every call of the connector is written to logs/connector.jsonl with the answer it got."""
from __future__ import annotations

import base64
import hashlib
import json
import re
import time
from urllib.parse import parse_qs

import ground  # noqa: F401  (finds SIM1)
import gateway as sim1
import identity
import world
from aiohttp import web

ROLE = "X-Comvenio-Sim-From"  # set by redirect.ts; SIM1 passes no header with this beginning on to a service
SEEN = open(world.LOGS / "connector.jsonl", "a", encoding="utf-8")
sim1.STATE["connector"] = None
for board in world.PERSONS.values():  # cai.team.01.list asks for it; SIM1 had no need of this right
    if "manage_members" in board.rights:
        board.rights = [*board.rights, "view_members"]


def person_with(token: str) -> world.Person | None:
    key = identity.person_of(token, world.PERSONS)
    return world.PERSONS[key] if key else None


def own_rights(request, _found, _body):
    """GET /permissions/effective/self as the role-service builds it (app/crud/club_permission.py)."""
    p = sim1.caller(request)
    if p is None or p.club is None or request.query.get("club_id") != p.club.id:
        return 403, {"detail": "Not a member of this club"}
    sources = [{"permission_key": r if isinstance(r, str) else r[0], "allowed": True, "scope": "club" if isinstance(r, str) else "department",
                "department_id": None if isinstance(r, str) else p.club.departments[r[1]], "assignment_type": "direct"} for r in p.rights]
    payload = {"club_id": p.club.id, "department_ids": sorted({s["department_id"] for s in sources if s["department_id"]}),
               "permissions": {s["permission_key"]: True for s in sources},
               "sources": sorted(sources, key=lambda s: (s["permission_key"], s["scope"], s["department_id"] or ""))}
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return {**payload, "member_id": p.member_id, "capability_version": base64.urlsafe_b64encode(hashlib.sha256(text.encode()).digest()).decode().rstrip("="),
            "generated_at": sim1.dt.datetime.now(sim1.dt.timezone.utc).isoformat()}


sim1.RULES[:0] = [(method, re.compile(path + r"/?\Z"), answer) for method, path, answer in [
    ("GET", "role/permissions/effective/self", own_rights),
    ("GET", f"club/internal/clubs/{sim1.C}/legal", lambda r, m, b: {**sim1.legal(world.CLUBS[m["c"]]), **sim1.STATE["clubs"].get(m["c"], {})} if m["c"] in world.CLUBS else None),
    ("POST", f"event/internal/teams/{sim1.C}/calendar-refresh", lambda r, m, b: {"status": "ok"}),
    ("GET", "role/health", lambda r, m, b: {"status": "ok"}),
    ("GET", "auth/.well-known/oauth-authorization-server", lambda r, m, b: {"issuer": f"https://{'api' if r.headers.get(ROLE) == 'production' else 'apidev'}.comvenio.app/auth"}),
    ("GET", f"ai/club-agents/{sim1.C}/(?:capabilities|functions)", lambda r, m, b: (404, {"detail": "not found"})),
]]


def sign_in(tail: str, form: dict[str, str], internal: bool) -> tuple[int, dict]:
    """The three routes of the auth-service behind a machine grant."""
    now = int(time.time())
    if tail == "token":
        person = next((p for p in world.PERSONS if identity.client(p) == form.get("client_id") and identity.secret(p) == form.get("client_secret")), None)
        if form.get("grant_type") != "client_credentials" or person is None:
            return 401, {"error": "invalid_client"}
        return 200, {"access_token": identity.grant_token(person), "token_type": "Bearer", "expires_in": 900, "scope": " ".join(identity.SCOPES)}
    if not internal:
        return 401, {"detail": "internal"}
    p = person_with(form.get("token", ""))
    if tail == "introspect":
        if p is None or p.club is None:
            return 200, {"active": False}
        return 200, {"active": True, "sub": p.id, "grant_id": world.uid(f"grant-{p.key}"), "client_id": identity.client(p.key), "client_kind": "machine",
                     "club_id": p.club.id, "scope": " ".join(identity.SCOPES), "aud": form.get("resource", ""), "iat": now - 5, "exp": now + 900,
                     "jti": world.uid(f"token-{p.key}")}
    if tail == "actor-token" and p is not None:
        return 200, {"access_token": world.token(p.key, 1 / 12), "expires_in": 300, "token_type": "Bearer"}
    return 404, {"detail": "not found"}


@web.middleware
async def front(request: web.Request, handler) -> web.StreamResponse:
    who, start = request.headers.get(ROLE), sim1.PREFIX + "/"
    if not who or not request.path.startswith(start):
        return await handler(request)
    path, raw = request.path[len(start):], await request.read()
    if path.startswith("auth/oauth/"):
        form = {k: v[0] for k, v in parse_qs(raw.decode("utf-8", "replace")).items()}
        if (basic := request.headers.get("Authorization", "")).startswith("Basic "):
            form["client_id"], form["client_secret"] = base64.b64decode(basic[6:]).decode().split(":", 1)
        status, body = sign_in(path[11:], form, request.headers.get("x-internal-api-key") == world.INTERNAL_KEY)
        return web.json_response(body, status=status)
    entry = {"from": who, "method": request.method, "path": path, "query": request.query_string, "bytes": len(raw)}
    try:
        entry["body"] = json.loads(raw) if raw else None
    except ValueError:
        entry["body"] = "?"
    sim1.REAL["member"] = world.PORT["member_before" if sim1.STATE.get("member_before") else "member"]
    fault, how = sim1.STATE.get("connector"), None
    tried_out = isinstance(entry["body"], dict) and entry["body"].get("dry_run") is True
    if fault and not tried_out and re.search(fault["match"], f"{request.method} {path}") and fault.get("times", 1) > 0:
        fault["times"], how = fault.get("times", 1) - 1, fault["how"]
    if how == "down":
        out = sim1.drop(request)
    elif how and how.startswith("status:"):
        out = web.json_response(fault.get("body", {"detail": "error"}), status=int(how[7:]))
    else:
        out = await handler(request)
    text = out.body.decode("utf-8", "replace") if isinstance(out, web.Response) and isinstance(out.body, bytes) else ""
    SEEN.write(json.dumps({**entry, "status": out.status, "fault": how, "answer": text}, ensure_ascii=False) + "\n")
    SEEN.flush()
    return sim1.drop(request) if how == "lost" else out


if __name__ == "__main__":
    if sim1.sys.platform == "win32":
        sim1.asyncio.set_event_loop_policy(sim1.asyncio.WindowsSelectorEventLoopPolicy())
    app = web.Application(client_max_size=16 * 1024 * 1024, middlewares=[sim1.no_trace, front])
    app.cleanup_ctx.append(sim1.client)
    app.router.add_route("*", "/__sim/state", sim1.state)
    app.router.add_route("*", "/@{caller}/{service}/{tail:.*}", sim1.call)
    app.router.add_route("*", sim1.PREFIX + "/{service}/{tail:.*}", sim1.call)
    app.router.add_get("/logos/{name}.svg", sim1.logo)
    web.run_app(app, host="127.0.0.1", port=world.PORT["gateway"], access_log=None, keepalive_timeout=600)
