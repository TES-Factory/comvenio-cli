"""The ground of SIM8. It takes SIM4 (../clubs) as it is, which in turn stands on SIM1 of the tournament-service, and adds
what the hub needs: the real object-service, more invented persons with rights and scopes of their own.

SIM_CLUBS names the environment file (README.md). Import this module before any other of the simulation."""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CLUBS = HERE.parent / "clubs"
EXPECT = json.loads((HERE / "erwartung.json").read_text("utf-8"))
sys.path.insert(0, str(CLUBS))

import ground  # noqa: E402  (finds SIM1 and puts ../clubs before this folder)
import environment as env  # noqa: E402
import identity  # noqa: E402
import world  # noqa: E402
from world import BY_ID, HOST, PERSONS, PORT, Person  # noqa: E402

if ground.EXPECT["dienste"]["sim1"] != EXPECT["dienste"]["sim1"]:
    raise SystemExit("erwartung.json names another SIM1 than the one ../clubs stands on")
ground.EXPECT = EXPECT
PORT["object"] = PORT["gateway"] + 14

# ------------------------------------------------------------------------------------------------ persons
# Every surname stands nowhere else, so a search finds each name that shows up where it must not.
ALL = (*identity.SCOPES, "object.read", "object.write", "booking.read", "booking.write")
READING = tuple(s for s in ALL if ".write" not in s)
SCOPES = {"Lena": READING, "Oskar": tuple(s for s in ALL if not s.startswith(("object.", "booking.")))}

PERSONS["Hanna"].rights = [*world.BOARD, "manage_objects", "confirm_object_bookings"]
PERSONS["Udo"].rights = [*world.BOARD, "manage_objects", "confirm_object_bookings"]  # all of it, but in another club
PLAYERS = ("Vera", "Veit", "Wanda", "Wenzel")
for more in (
    Person("Rosa", "Rosa Zettelmeier", HOST, ["manage_tournament_results", *world.MEMBER]),
    Person("Olaf", "Olaf Rasenwart", HOST, [("manage_objects", "Tennis"), *world.MEMBER]),
    Person("Lena", "Lena Leserin", HOST, [*world.BOARD, "manage_objects", "confirm_object_bookings"]),
    Person("Oskar", "Oskar Ohneplan", HOST, [*world.BOARD, "manage_objects"]),
    Person("Vera", "Vera Stichbauer", HOST, world.MEMBER),
    Person("Veit", "Veit Trumpfner", HOST, world.MEMBER),
    Person("Wanda", "Wanda Kartenlechner", HOST, world.MEMBER),
    Person("Wenzel", "Wenzel Obermayrl", HOST, world.MEMBER),
    Person("Noemi", "Noemi Randstein", HOST, []),  # connected with the club, without the right to read there
):
    PERSONS[more.key], BY_ID[more.id] = more, more
LAST = {key: PERSONS[key].name.split(" ", 1)[1] for key in PLAYERS}


def scopes(person: str) -> tuple[str, ...]:
    return SCOPES.get(person, ALL)


# ------------------------------------------------------------------------------------------------ the machine


def redis() -> None:
    """As ../clubs does it, under the name of this simulation. The counter-check needs longer than a run."""
    done = subprocess.run([*world.CFG["container"], "start", "redis:7-alpine", "--zweck", "SIM8 Turnier Hub CLI", "--dauer", "4h", "--port", "6379"],
                          capture_output=True, text=True, encoding="utf-8", errors="replace")
    name, port = re.search(r"gestartet: (\S+)", done.stdout), re.search(r"127\.0\.0\.1:(\d+)", done.stdout)
    if done.returncode or not name or not port:
        raise SystemExit(f"redis: {done.stdout[-400:]}{done.stderr[-400:]}")
    (world.WORK / "redis.txt").write_text(f"{name[1]} {port[1]}", "utf-8")
    env.REDIS, PORT["redis"] = name[1], int(port[1])


def start_gateway() -> None:
    env._run("gateway", [world.PYTHON, str(HERE / "gate.py")], world.clean_env())
    env.wait(world.GATEWAY + "/__sim/state")


def start_objects() -> None:
    """The real object-service with an empty database; it speaks another dialect with PostgreSQL than its neighbours."""
    env.stop("object")
    env.database("object")
    env.start("object", "object", env.export("object", EXPECT["dienste"]["object"]), "object", REDIS_URL=f"redis://127.0.0.1:{PORT['redis']}/3",
              DATABASE_URL=f"postgresql+psycopg2://sim@127.0.0.1:{PORT['postgres']}/object")


ground.redis, ground.start_gateway = redis, start_gateway
