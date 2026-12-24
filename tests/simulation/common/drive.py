"""One run of a scenario: starts everything, plays its scenes in their order and files the protocol away.

    python <scenario>/driver.py <empty run folder> [--scenes one,another] [--keep]

The environment file is named by SIM_<NAME> (README.md of the scenario)."""
from __future__ import annotations

import argparse
import datetime as dt
import time
from pathlib import Path

import cli
import ground
import scenes
import world
from protocol import Run

CLI = world.PLACE.CLI


def main() -> int:
    ask = argparse.ArgumentParser()
    ask.add_argument("folder", type=Path)
    ask.add_argument("--scenes", default=",".join(scenes.ORDER))
    ask.add_argument("--keep", action="store_true", help="leave the services running")
    a = ask.parse_args()
    if used := [f.name for f in a.folder.rglob("*") if f.is_file() and f.name != "bericht.md" and f.stat().st_size]:
        raise SystemExit(f"{a.folder} already holds a run: {used[:3]}")
    today = f"{dt.datetime.now(dt.timezone.utc):%Y-%m-%d}"
    if today not in {x["stichtag"] for x in ground.EXPECT["pruefungen"]}:
        print(f"note: erwartung.json names no check for {today} (UTC); simulation.py will call the coverage incomplete", flush=True)
    head = "" if ground.git(CLI, "status", "--porcelain") else ground.git(CLI, "rev-parse", "HEAD")  # empty: not committed
    run, t0 = Run(a.folder), time.monotonic()
    try:
        ground.start()
        ground.seed()
        print(f"started after {time.monotonic() - t0:.0f} s", flush=True)
        commands = cli.Cli(ground.bun)
        play = scenes.Scenes(run, commands)
        for name in a.scenes.split(","):
            try:
                getattr(play, name)()
            except Exception as error:  # noqa: BLE001 - the other scenes still run
                with run.step("Prüfung", "ALLE-1", f"Abschnitt {name} brach ab"):
                    raise error
        play.summary(ground.REFUSED.read_text("utf-8") if ground.REFUSED.exists() else "", (world.LOGS / "hosts.txt").read_text("utf-8"))
        run.keep("rohdaten", "zustand.json", cli.state())
        run.keep("rohdaten", "connector.jsonl", (world.LOGS / "connector.jsonl").read_text("utf-8"))
        run.keep("rohdaten", "befehle.jsonl", "".join(f"{person} {order}: {out!r}\n" for person, order, out in commands.seen))
    finally:
        if not a.keep:
            ground.stop()
    run.file_away()
    run.keep("rohdaten", "dienste.json", {"cli": head, "befehle": len(commands.seen), **ground.EXPECT["dienste"]})
    print(f"{run.count} Schritte, {run.values} Werte, {sum(len(x[3]) for x in run.bad)} Abweichungen, {len(commands.seen)} Befehle, {time.monotonic() - t0:.0f} s")
    return int(bool(run.bad))

