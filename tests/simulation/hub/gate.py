"""The gateway of ../clubs, and what only this simulation needs: the real object-service, the scopes of a single person,
and the neighbours the object-service asks. Everything else, the log and the faults are the ones of ../clubs/played.py."""
from __future__ import annotations

import re

import base
import gateway as sim1
import identity
import played
import world
from aiohttp import web

sim1.REAL["object"] = world.PORT["object"]
plain = played.sign_in


def departments_of(request, _found, _body):
    club = world.CLUBS.get(request.query.get("club_id", ""))
    return sim1.departments(club) if club else None


def general_department(request, _found, _body):
    return next((d for d in departments_of(request, None, None) or [] if d["is_default"]), None)


sim1.RULES[:0] = [(method, re.compile(path + r"/?\Z"), answer) for method, path, answer in [
    ("GET", "club/departments/by_club", departments_of),
    ("GET", "club/departments/by_club/default", general_department),
    ("POST", "message/system/auto-create-channel", lambda r, m, b: (201, {"id": world.uid("channel")})),
    ("POST", "message/feeds/internal/publish", lambda r, m, b: (201, {"id": world.uid("feed")})),
    ("POST", "task/task-contexts", lambda r, m, b: (201, {"id": world.uid("task-context")})),
    ("POST", "supply/procurement/internal/location-lifecycle", lambda r, m, b: {"ok": True}),
]]


def sign_in(tail: str, form: dict[str, str], internal: bool) -> tuple[int, dict]:
    status, body = plain(tail, form, internal)
    if "scope" in body:
        client = body.get("client_id") or form.get("client_id")
        body["scope"] = " ".join(base.scopes(next(p for p in world.PERSONS if identity.client(p) == client)))
    return status, body


played.sign_in = sign_in

if __name__ == "__main__":
    if sim1.sys.platform == "win32":
        sim1.asyncio.set_event_loop_policy(sim1.asyncio.WindowsSelectorEventLoopPolicy())
    app = web.Application(client_max_size=16 * 1024 * 1024, middlewares=[sim1.no_trace, played.front])
    app.cleanup_ctx.append(sim1.client)
    app.router.add_route("*", "/__sim/state", sim1.state)
    app.router.add_route("*", "/@{caller}/{service}/{tail:.*}", sim1.call)
    app.router.add_route("*", sim1.PREFIX + "/{service}/{tail:.*}", sim1.call)
    app.router.add_get("/logos/{name}.svg", sim1.logo)
    web.run_app(app, host="127.0.0.1", port=world.PORT["gateway"], access_log=None, keepalive_timeout=600)
