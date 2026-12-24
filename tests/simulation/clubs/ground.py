"""The ground this simulation stands on: SIM1 of the tournament-service (tests/simulation/clubs there), taken from one
commit by `git archive`, not copied into this repository. It brings the invented world, PostgreSQL, the three real
services, the played gateway and the played providers. Here only what the CLI needs on top is added.

SIM_CLUBS names the environment file (README.md). Import this module before any module of SIM1."""
from __future__ import annotations

import io
import json
import os
import re
import subprocess
import sys
import tarfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPOSITORY = HERE.parents[2]
EXPECT = json.loads((HERE / "erwartung.json").read_text("utf-8"))


def _sim1() -> Path:
    named = os.environ.get("SIM_CLUBS", "")
    if not Path(named).is_file():
        raise SystemExit("SIM_CLUBS must name the environment file, see README.md")
    file = Path(named).resolve()
    cfg, commit = json.loads(file.read_text("utf-8")), EXPECT["dienste"]["sim1"]
    root = (file.parent / cfg.get("work", "work")).resolve() / "code" / f"sim1-{commit[:10]}"
    folder = root / "tests" / "simulation" / "clubs"
    if not (folder / "world.py").exists():
        root.mkdir(parents=True, exist_ok=True)
        packed = subprocess.run(["git", "archive", "--format=tar", commit, "tests/simulation/clubs"], cwd=cfg["tournament"]["repository"],
                                check=True, capture_output=True).stdout
        with tarfile.open(fileobj=io.BytesIO(packed)) as tar:
            tar.extractall(root, filter="data")
    return folder


SIM1 = _sim1()
sys.path[:] = [str(HERE), *(p for p in sys.path if p not in (str(HERE), str(SIM1))), str(SIM1)]

import environment as env  # noqa: E402
import world  # noqa: E402
from world import CFG, LOGS, PORT, WORK  # noqa: E402

PORT.update({name: PORT["gateway"] + at for name, at in {"connector": 11, "production": 12, "member_before": 13}.items()})
CONNECTOR = f"http://127.0.0.1:{PORT['connector']}"
PRODUCTION = f"http://127.0.0.1:{PORT['production']}"
BUN = CFG["bun"]
REFUSED = LOGS / "refused.txt"  # addresses the CLI or the connector asked for that are no part of the simulation


def redis() -> None:
    """Redis by produkt-container: it ends by itself. Docker chooses the port."""
    done = subprocess.run([*CFG["container"], "start", "redis:7-alpine", "--zweck", "SIM4 Turnier Vereine CLI", "--dauer", "2h", "--port", "6379"],
                          capture_output=True, text=True, encoding="utf-8", errors="replace")
    name, port = re.search(r"gestartet: (\S+)", done.stdout), re.search(r"127\.0\.0\.1:(\d+)", done.stdout)
    if done.returncode or not name or not port:
        raise SystemExit(f"redis: {done.stdout[-400:]}{done.stderr[-400:]}")
    (WORK / "redis.txt").write_text(f"{name[1]} {port[1]}", "utf-8")
    env.REDIS, PORT["redis"] = name[1], int(port[1])


def start_base() -> None:
    """As SIM1 does it, but with the container of produkt-container."""
    for folder in (WORK, LOGS, env.CODE):
        folder.mkdir(parents=True, exist_ok=True)
    clean = world.clean_env()
    if not (env.CLUSTER / "PG_VERSION").exists():
        subprocess.run([env.pg_tool("initdb"), "-D", str(env.CLUSTER), "-U", "sim", "--auth=trust", "-E", "UTF8", "--locale=C", "--no-sync"],
                       check=True, env=clean, **env.QUIET)
    subprocess.run([env.pg_tool("pg_ctl"), "-D", str(env.CLUSTER), "-l", str(LOGS / "postgres.log"), "-w", "-o",
                    f"-h 127.0.0.1 -p {PORT['postgres']} -c fsync=off -c max_connections=200", "start"], check=True, env=clean, **env.QUIET)
    redis()
    env._run("provider", [world.PYTHON, "provider.py"], clean)
    env.wait(world.CONTROL + "/")


def start_gateway() -> None:
    env._run("gateway", [world.PYTHON, str(HERE / "played.py")], world.clean_env())
    env.wait(world.GATEWAY + "/__sim/state")


def stop_all() -> None:
    """Ends what pids.json and redis.txt name, nothing else. `docker stop` also takes the volume with it."""
    if (WORK / "redis.txt").exists():
        env.REDIS = (WORK / "redis.txt").read_text("utf-8").split()[0]
    env.stop_all()
    (WORK / "redis.txt").unlink(missing_ok=True)


# --------------------------------------------------------------------------- CLI and connector


def export_cli(commit: str, name: str = "cli") -> Path:
    """One commit of the CLI with its own packages: the links between them stay inside the copy."""
    commit = env.full("cli", commit)
    target = env.CODE / f"{name}-{commit[:10]}"
    if not (target / "node_modules" / "zod").exists():
        target.mkdir(parents=True, exist_ok=True)
        packed = subprocess.run(["git", "archive", "--format=tar", commit], cwd=CFG["cli"]["repository"], check=True, capture_output=True).stdout
        with tarfile.open(fileobj=io.BytesIO(packed)) as tar:
            tar.extractall(target, filter="data")
        subprocess.run([BUN, "install", "--frozen-lockfile"], cwd=target, check=True, **env.QUIET)
    return target


def bun_env(who: str, **extra: str) -> dict[str, str]:
    """Nothing of the user's shell or sign-in. What the preload does not redirect ends at a port nobody listens on."""
    home = WORK / "home" / who
    home.mkdir(parents=True, exist_ok=True)
    nowhere = f"http://127.0.0.1:{PORT['nothing']}"
    out = world.clean_env(HOME=str(home), USERPROFILE=str(home), APPDATA=str(home), LOCALAPPDATA=str(home), SIM_ROLE=who,
                          SIM_GATEWAY=f"{world.GATEWAY}/api-sim", SIM_CONNECTOR=CONNECTOR, SIM_PRODUCTION=PRODUCTION, SIM_REFUSED=str(REFUSED),
                          HTTP_PROXY=nowhere, HTTPS_PROXY=nowhere, NO_PROXY="127.0.0.1,localhost", NO_COLOR="1")
    return {**out, **extra}


def bun(code: Path, script: str, *args: str) -> list[str]:
    return [BUN, "--preload", str(HERE / "redirect.ts"), str(code / script), *args]


def start_connector(code: Path, name: str = "connector", **extra: str) -> None:
    """The connector as its container runs it, from the source of this commit."""
    env.stop(name)
    values = {"COMVENIO_MCP_ENV": "development", "MCP_RELEASE_SCOPE": "full_connector_v1", "INTERNAL_API_KEY": world.INTERNAL_KEY, "PORT": str(PORT[name]), **extra}
    env._run(name, bun(code, "apps/mcp-server/src/main.ts"), bun_env(name, **values))
    env.wait(f"http://127.0.0.1:{PORT[name]}/health")
