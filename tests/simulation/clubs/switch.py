"""PROD: the environment `production`. The two actions are neither listed nor described nor callable there, and
`cai.team.*` works with a member-service that does not know the age class yet."""
from __future__ import annotations

import base64
import os
import secrets

import environment as env
import ground
import stock
import world
from calls import gateway
from cli import ACTION
from world import A

NEW = {"cai.turnier.17.clubs", "cai.turnier.18.guest"}


def start_production(code) -> str:
    """The connector as on PROD: scope of the release, secret of the edge, shared state. Every value is new in each run."""
    edge = secrets.token_urlsafe(48)
    ground.start_connector(code, "production", COMVENIO_MCP_ENV="production", MCP_PUBLIC_ORIGIN="https://mcp.comvenio.app", MCP_EDGE_SHARED_SECRET=edge,
                           MCP_SHARED_STATE_REDIS_URL=f"redis://127.0.0.1:{(world.WORK / 'redis.txt').read_text('utf-8').split()[1]}/7",
                           MCP_SHARED_STATE_ENCRYPTION_KEY=base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip("="))
    return edge


def start_member_before() -> None:
    env.stop("member_before")
    env.database("member_before")
    env.start("member_before", "member", env.export("member", ground.EXPECT["dienste"]["member_before"]), "member_before")
    env.sql("member_before", "\n".join(stock._member(p.member_id, p.club.id, *p.name.split(" ", 1), p.id) for p in world.PERSONS.values() if p.club))


def switch(sim) -> None:
    run, cli = sim.run, sim.cli
    prod = {"environment": "prod", "SIM_EDGE": start_production(sim.code)}
    names = lambda listed: {x.get("action_id") for x in listed.body or []}  # noqa: E731

    with run.step("Hanna, Greta", "PROD-1", "action list, show und call auf dem Connector mit der Umgebung production: 17 und 18 gibt es nicht") as (c, out):
        for person in ("Hanna", "Greta"):
            here, there = cli(person, "action", "list", "--json"), cli(person, "action", "list", "--json", **prod)
            c.eq(f"{person}: gelistet auf DEV", sorted(NEW & names(here)), sorted(NEW))
            c.eq(f"{person}: gelistet auf PROD", sorted(NEW & names(there)), [])
            c.ok(f"{person}: PROD listet andere Actions", ACTION["11"] in names(there) or ACTION["03"] in names(there), there)
            c.ok(f"{person}: PROD nennt sie nirgends", not any(x in there.out for x in NEW))
            out[person] = {"dev": len(names(here)), "prod": len(names(there))}
        t = cli.do("Hanna", "03", {"operation": "create", "title": "Lindenauer Produktionscup", "preset": "fussball_turnier", "starts_at": "2027-05-01T10:00:00+02:00", "venue": "Waldstadion"})["id"]
        since = cli.place()
        for person, action, order in (("Hanna", "17", {"operation": "overview", "tournament_id": t}), ("Hanna", "17", {"operation": "settings_set", "tournament_id": t, "expected_version": 1, "access": "both"}),
                                      ("Greta", "18", {"operation": "invitations"}), ("Greta", "18", {"operation": "calls"})):
            cli.refused(c, f"PROD {action} {order['operation']}", person, action, order, "ACTION_NOT_LISTED", **prod)
            shown = cli(person, "action", "show", ACTION[action], "--json", **prod)
            c.eq(f"PROD zeigt {action}", (shown.code != 0, shown.refusal), (True, "ACTION_NOT_LISTED"))
        c.eq("kein Weg der Vereine gefragt", [x["path"] for x in cli.asked(since) if "/clubs" in x["path"] and x["path"].startswith("tournament/") or "/guest" in x["path"]], [])

    with run.step("Greta (TSV Wiesenegg)", "PROD-2", "cai.team.03/04/01 mit einem member-service ohne Altersklasse, dann mit dem heutigen") as (c, out):
        start_member_before()
        for before in (True, False):
            gateway(member_before=before)
            db, label = ("member_before", "member-service zuvor") if before else ("member", "member-service heute")
            rows = lambda name, db=db: env.rows(db, f"select * from teams where name = '{name}'")  # noqa: E731
            base = {"department_id": A.departments["Fußball"], "sport_type": "FOOTBALL"}
            for with_age in (False, True):
                name = f"Kleeblatt {'mit' if with_age else 'ohne'} Klasse"
                order = {"team": {**base, "name": name, **({"age_key": "U13"} if with_age else {})}}
                done = cli.call("Greta", "team create", order, **prod)
                done = cli.confirm("Greta", done, **prod) if done.preview else done
                made = rows(name)
                c.eq(f"{label}: {name} steht einmal da", len(made), 1)
                if with_age and before:
                    c.eq(f"{label}: Anlegen mit Klasse", (done.code != 0, done.refusal), (True, "FIELD_NOT_SAVED"))
                    c.ok(f"{label}: nennt Feld und Kennung", "age_key" in done.err and made and str(made[0]["id"]) in done.err, done)
                else:
                    c.ok(f"{label}: Anlegen {'mit' if with_age else 'ohne'} Klasse", done.code == 0 and "FIELD_NOT_SAVED" not in done.out, done)
                    c.eq(f"{label}: gespeicherte Klasse", made[0].get("age_key"), "U13" if with_age else None)
                team = str(made[0]["id"])
                for changes in ({"name": name + " neu"}, {"age_key": "U15"}):
                    done = cli.call("Greta", "team update", {"team_id": team, "changes": changes}, **prod)
                    done = cli.confirm("Greta", done, **prod) if done.preview else done
                    fails = before and "age_key" in changes
                    c.eq(f"{label}: Ändern {sorted(changes)}", (done.code != 0, done.refusal), (True, "FIELD_NOT_SAVED") if fails else (False, None)) or c.bad[-1].update(ausgabe=repr(done))
                now = env.rows(db, f"select * from teams where id = '{team}'")[0]
                c.eq(f"{label}: danach", (now["name"], now.get("age_key")), (name + " neu", None if before else "U15"))
            listed = cli.call("Greta", "teams", {}, **prod)
            shown = {x.get("name"): x.get("age_key") for x in listed.result or [] if "Kleeblatt" in str(x.get("name"))} if isinstance(listed.result, list) else listed.body
            c.eq(f"{label}: Liste", shown, {f"Kleeblatt {word} Klasse neu": None if before else "U15" for word in ("ohne", "mit")}) or c.bad[-1].update(ausgabe=repr(listed))
        gateway(member_before=False)
        env.stop("production")
        env.stop("member_before")
