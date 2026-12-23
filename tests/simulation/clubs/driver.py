"""The simulation of clubs and teams in a tournament, given only by commands of the comvenio CLI: the real CLI, the real
connector and three real services; sign-in, gateway, roles and the providers for mail and push are played.

    python driver.py <commit of the CLI> <empty run folder> [--scenes way,adults,...] [--code <folder>] [--keep]

SIM_CLUBS names the environment file (README.md)."""
from __future__ import annotations

import argparse
import datetime as dt
import importlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import ground
import cli
import environment as env
import ports
import sim as core
import stock
import world
from calls import Caller, gateway

SCENES = ("way", "leaving", "adults", "open_call", "again", "refusals", "unclear", "switch", "leaks")
ON = {"TOURNAMENT_CLUBS_ENABLED": "true", "TOURNAMENT_MANAGEMENT_SUPPORTED": "true", "TOURNAMENT_MANAGEMENT_ENABLED": "true"}


def begin(watch: ports.Watch) -> dict:
    """Everything except the tournament-service and the connector, which start anew for every changed copy (faults.py)."""
    ground.stop_all()
    if env.LOGS.exists():
        for file in env.LOGS.iterdir():
            file.unlink()
    ground.start_base()
    env.note("driver", os.getpid())
    ground.start_gateway()
    services = ground.EXPECT["dienste"]
    for name in ("member", "notify"):
        env.database(name)
        env.start(name, name, env.export(name, services[name]), name)
    watch.room()
    return stock.seed(Caller(world.PORT["member"]))


def fresh(code: Path, folder: Path, people: dict, watch: ports.Watch) -> core.Sim:
    """An empty tournament-service, the connector of this copy, and a ledger that starts with what arrived so far."""
    env.stop("connector")
    env.stop("tournament")
    env.database("tournament")
    sim = core.Sim(folder)
    sim.run.watch, sim.stock, sim.code, sim.cli = watch, people, code, cli.Cli(sim, code)
    sim.start(env.export("tournament", ground.EXPECT["dienste"]["tournament"]), **ON)
    gateway(connector=None, member_before=False)
    book = sim.ledger
    book.notices, book.mails, book.odd_pushes = book.got()
    book.odd_pushes = core.Counter(book.odd_pushes)
    book.odd_pushes.subtract(book.pushes())
    ground.start_connector(code)
    return sim


def play(sim: core.Sim, scenes: list[str]) -> None:
    for name in scenes:
        try:
            getattr(importlib.import_module(name), name)(sim)
        except Exception as error:  # noqa: BLE001 - the other scenes still run
            with sim.run.step("Prüfung", "GEH-1", f"Abschnitt {name} brach ab"):
                raise error


def git(folder: str | Path, *args: str) -> str:
    return subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True, check=True).stdout.strip()


def alone(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    if used := [f.name for f in folder.rglob("*") if f.is_file() and f.name != "bericht.md" and f.stat().st_size]:
        raise SystemExit(f"{folder} already holds a run: {used[:3]}")  # what simulation.py has just laid out is fine
    if (other := env.pids().get("driver")) and env.alive(other):
        raise SystemExit(f"another run is working in {world.WORK} (process {other})")


def main() -> int:
    ask = argparse.ArgumentParser()
    ask.add_argument("commit")
    ask.add_argument("folder", type=Path)
    ask.add_argument("--scenes", default=",".join(SCENES))
    ask.add_argument("--code", type=Path, help="a changed copy of the CLI with its packages")
    ask.add_argument("--keep", action="store_true", help="leave the services running")
    a = ask.parse_args()
    alone(a.folder)
    today = f"{dt.datetime.now(dt.timezone.utc):%Y-%m-%d}"
    if today not in {x["stichtag"] for x in ground.EXPECT["pruefungen"]}:
        print(f"note: erwartung.json names no check for {today} (UTC); simulation.py will call the coverage incomplete", flush=True)
    ran = {"driver": "" if git(ground.HERE, "status", "--porcelain", ".") else git(ground.HERE, "rev-parse", "HEAD"),  # empty: not committed
           "cli": env.full("cli", a.commit), **ground.EXPECT["dienste"]}
    t0, watch = time.monotonic(), ports.Watch(range(world.PORT["gateway"], world.PORT["nothing"] + 1))
    watch.room()
    try:
        people = begin(watch)
        sim = fresh(a.code or ground.export_cli(a.commit), a.folder, people, watch)
        core.seed_devices(sim)
        print(f"started after {time.monotonic() - t0:.0f} s", flush=True)
        play(sim, a.scenes.split(","))
    finally:
        void = watch.verdict(env.LOGS)
        if void:  # also said when the run broke off
            print("UNGÜLTIG, kein Ergebnis über die CLI: " + "; ".join(void), flush=True)
            (a.folder / "rohdaten").mkdir(exist_ok=True)
            (a.folder / "rohdaten" / "ungueltig.json").write_text(json.dumps(void, ensure_ascii=False, indent=1), "utf-8")
        env.note("driver", None)
        if not a.keep:
            ground.stop_all()
    sim.run.file_away()
    print(f"{sim.run.count} Schritte, {sim.run.values} Werte, {sum(len(x[3]) for x in sim.run.bad)} Abweichungen, {len(sim.cli.seen)} Befehle, {time.monotonic() - t0:.0f} s")
    sim.run.keep("rohdaten", "dienste.json", ran)
    count = {**watch.summary(), "befehle": len(sim.cli.seen)}
    sim.run.keep("rohdaten", "ports.json", count)
    print(f"Ports: {count}")
    return 2 if void else int(bool(sim.run.bad))


if __name__ == "__main__":
    sys.exit(main())
