"""Starts and ends what the simulation needs: an empty database, the played side, one copy of each real service and the
connector of this work tree. Only processes written down in pids.json are ended again."""
from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
from pathlib import Path

import psycopg2

import identity
import world
from place import SHARED
from world import LOGS, PORT, WORK

CFG, CLI, HERE = world.PLACE.CFG, world.PLACE.CLI, world.HERE

PIDS, REFUSED = WORK / "pids.json", LOGS / "refused.txt"
QUIET = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)}
EXPECT = json.loads((HERE / "erwartung.json").read_text("utf-8"))


def git(folder: Path | str, *args: str) -> str:
    return subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True, encoding="utf-8", check=True).stdout.strip()


def clean_env(**extra: str) -> dict[str, str]:
    """Nothing of the user's shell but what a program on this system needs to run."""
    keep = ("SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "PATH", "TEMP", "TMP", "NUMBER_OF_PROCESSORS", "PROGRAMFILES", "PROGRAMFILES(X86)", "LANG")
    return {**{k: v for k, v in os.environ.items() if k.upper() in keep}, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUTF8": "1", **extra}


def pids() -> dict[str, int]:
    return json.loads(PIDS.read_text("utf-8")) if PIDS.exists() else {}


def run(name: str, command: list[str], env: dict[str, str]) -> None:
    log = (LOGS / f"{name}.log").open("w", encoding="utf-8")
    process = subprocess.Popen(command, env=env, cwd=str(WORK), stdin=subprocess.DEVNULL, stdout=log, stderr=log, **QUIET)
    PIDS.write_text(json.dumps({**pids(), name: process.pid}), "utf-8")


def stop(*names: str) -> None:
    there = pids()
    for name in names or list(there):
        if pid := there.pop(name, None):
            command = ["taskkill", "/F", "/T", "/PID", str(pid)] if sys.platform == "win32" else ["kill", str(pid)]
            subprocess.run(command, capture_output=True, **QUIET)
    PIDS.write_text(json.dumps(there), "utf-8")


def wait(url: str, seconds: int = 90) -> None:
    end = time.monotonic() + seconds
    while True:
        try:
            urllib.request.urlopen(url, timeout=3).read()
            return
        except urllib.error.HTTPError:
            return  # it answers, whatever it says
        except OSError as error:
            if time.monotonic() > end:
                raise SystemExit(f"{url} does not answer: {error}") from None
            time.sleep(0.5)


def database() -> None:
    """An empty one under the name of the scenario; nothing else on the server is touched."""
    admin = psycopg2.connect(CFG["database"].rstrip("/") + "/postgres")
    admin.autocommit = True
    with admin.cursor() as cursor:
        cursor.execute(f"drop database if exists {world.PLACE.BASE} with (force)")
        cursor.execute(f"create database {world.PLACE.BASE}")
        cursor.execute(f"alter database {world.PLACE.BASE} set timezone to 'UTC'")  # as the services run; not the zone of this machine
    admin.close()


def code(service: str) -> Path:
    """A service at the commit of erwartung.json, by `git archive`."""
    commit = EXPECT["dienste"][f"{service}-service"]
    target = WORK / "code" / f"{service}-{commit[:10]}"
    if not (target / "app" / "main.py").exists():
        target.mkdir(parents=True, exist_ok=True)
        packed = subprocess.run(["git", "-C", CFG[service], "archive", "--format=tar", commit], check=True, capture_output=True).stdout
        with tarfile.open(fileobj=io.BytesIO(packed)) as tar:
            tar.extractall(target, filter="data")
    return target


def bun(who: str, script: str, *args: str, **extra: str) -> tuple[list[str], dict[str, str]]:
    """The CLI or the connector from this work tree. What redirect.ts does not lead ends at a port nobody listens on."""
    home, nowhere = WORK / "home" / who, f"http://127.0.0.1:{PORT['nothing']}"
    home.mkdir(parents=True, exist_ok=True)
    env = clean_env(HOME=str(home), USERPROFILE=str(home), APPDATA=str(home), LOCALAPPDATA=str(home), SIM_ROLE=who, SIM_GATEWAY=f"{world.PLAYED}/api-sim",
                    SIM_CONNECTOR=f"http://127.0.0.1:{PORT['connector']}", SIM_REFUSED=str(REFUSED), HTTP_PROXY=nowhere, HTTPS_PROXY=nowhere, NO_PROXY="127.0.0.1,localhost",
                    NO_COLOR="1", **extra)
    return [CFG["bun"], "--preload", str(SHARED / "redirect.ts"), str(CLI / script), *args], env


def start() -> None:
    stop()
    LOGS.mkdir(parents=True, exist_ok=True)
    for file in LOGS.iterdir():
        file.unlink()
    database()
    python, variable = CFG["python"], world.PLACE.VARIABLE
    run("played", [python, str(HERE / "played.py")], clean_env(**{variable: os.environ[variable]}))
    wait(f"{world.PLAYED}/__sim/state")
    urls = {f"{name.upper()}_SERVICE_URL": f"{world.PLAYED}/svc/{name}"
            for name in ("auth", "user", "log", "club", "member", "event", "object", "task", "role", "content", "automation", "message", "notify", "ai")}
    for service in getattr(world, "REAL", ("member",)):  # one database: their tables have different names
        run(service, [CFG.get(f"{service}_python", python), str(SHARED / "serve.py"), str(code(service)), str(PORT[service]), str(LOGS / "hosts.txt")],
            clean_env(**urls, DATABASE_URL=world.DATABASE.replace("postgresql://", "postgresql+psycopg2://"), JWT_SECRET=identity.made_up("jwt"), JWT_REFRESH_SECRET=identity.made_up("refresh"),
                      INTERNAL_API_KEY=identity.made_up("internal"), ENVIRONMENT="development", PLAYWRIGHT_BROWSERS_PATH=CFG["browsers"], USERPROFILE=str(WORK / "home"), LOCALAPPDATA=str(WORK / "home"),
                      REDIS_URL=f"redis://127.0.0.1:{PORT['nothing']}/0"))
        wait(f"http://127.0.0.1:{PORT[service]}/health", 180)
    command, env = bun("connector", "apps/mcp-server/src/main.ts", COMVENIO_MCP_ENV="development", MCP_RELEASE_SCOPE="full_connector_v1", INTERNAL_API_KEY=identity.made_up("internal"),
                       PORT=str(PORT["connector"]))
    run("connector", command, env)
    wait(f"http://127.0.0.1:{PORT['connector']}/health", 180)
    for person in world.PERSONS:
        command, env = bun("cli", "tests/simulation/common/sign-in.ts", COMVENIO_CLI_PROFILE=person, SIM_TOKEN=identity.access_token(person), SIM_REFRESH=identity.made_up("refresh", person),
                           SIM_SCOPES=" ".join(world.SCOPES), SIM_CLUB=world.club_of(person))
        subprocess.run(command, env=env, cwd=str(WORK), check=True, **QUIET)


def seed() -> None:
    """What the clubs already have before the first command: the rows of world.seed()."""
    with psycopg2.connect(world.DATABASE) as db, db.cursor() as cursor:
        for table, rows in world.seed().items():
            for row in rows:
                row = {"created_by": row.get("club_id", row["id"]), "is_active": True, **row}
                cursor.execute(f"insert into {table} ({', '.join(row)}, created_at) values ({', '.join(['%s'] * len(row))}, now())", list(row.values()))
