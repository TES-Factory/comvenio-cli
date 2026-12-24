"""After a run in a folder laid out by simulation.py: fills the head of bericht.md from kopf.json and the protocol. The
derived part is written by `simulation.py bericht` afterwards.

    python report.py <run folder>

Reads the commits from rohdaten/dienste.json, so the head always names what really ran."""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def git(*args: str) -> str:
    return subprocess.run(["git", "-C", str(HERE), *args], capture_output=True, text=True, encoding="utf-8", check=True).stdout.strip()


def main() -> int:
    run = Path(sys.argv[1])
    texts, ran = json.loads((HERE / "kopf.json").read_text("utf-8")), json.loads((run / "rohdaten" / "dienste.json").read_text("utf-8"))
    ports = json.loads((run / "rohdaten" / "ports.json").read_text("utf-8"))
    if (run / "rohdaten" / "ungueltig.json").exists():
        raise SystemExit("this run is invalid (rohdaten/ungueltig.json), it gets no head")
    if not ran.get("driver"):
        raise SystemExit("the driver ran with changes that are not committed, the head cannot name it")
    sums: dict[str, list[int]] = {}
    for step in map(json.loads, (run / "protokoll.jsonl").read_text("utf-8").splitlines()):
        if step["art"] == "pruefung":
            row = sums.setdefault(step["gegenstand"], [0, 0, 0])
            row[0], row[1], row[2] = row[0] + step["werte_geprueft"], row[1] + 1, row[2] + step["abweichungen"]
    expected = json.loads(git("show", f"{ran['driver']}:./erwartung.json"))["pruefungen"]
    if sums.keys() != texts["ergebnisse"].keys():
        raise SystemExit(f"checks without a text or without a step: {sorted(sums.keys() ^ texts['ergebnisse'].keys())}")

    folder = git("rev-parse", "--show-prefix").rstrip("/")
    fields = {**texts["felder"], "Treiber": f"{folder}/driver.py @ {ran['driver']}", "Personas": f"tests/simulation/clubs/world.py @ {ran['sim1']}",  # of the tournament-service
              "Commit": f"comvenio-cli @ {ran['cli']}", "Erwartungsliste": f"{folder}/erwartung.json @ {ran['driver']}",
              "Gegenstände": ", ".join(x["gegenstand"] for x in expected), "Stichtage": ", ".join(sorted({x["stichtag"] for x in expected}))}
    report = run / "bericht.md"
    text = report.read_text("utf-8")
    for name, value in fields.items():
        text, count = re.subn(rf"(?m)^- {name}:.*$", lambda _, line=f"- {name}: {value}": line, text)
        if count != 1:
            raise SystemExit(f"bericht.md has {count} lines for {name}")
    known = {"befehle": ports["befehle"], **{k: v[:10] for k, v in ran.items()}}
    rows = [f"- Ergebnis {x['gegenstand']} {x['stichtag']}: {n[0]} Werte in {n[1]} Schritt{'en' * (n[1] > 1)}, {n[2]} Abweichung{'en' * (n[2] != 1)}; {texts['ergebnisse'][x['gegenstand']]}"
            for x in expected for n in [sums[x["gegenstand"]]]]
    block = "\n".join(["<!-- sim-ergebnis -->", *rows, "", "Zum Aufbau und zu den Grenzen dieses Laufs:", "",
                       *(f"- {note.format(**known)}" for note in texts["hinweise"]), "<!-- sim-ergebnis-ende -->"])
    if "<!-- sim-ergebnis -->" in text:
        text = re.sub(r"<!-- sim-ergebnis -->.*?<!-- sim-ergebnis-ende -->", lambda _: block, text, flags=re.S)
    else:
        text, count = re.subn(r"(?m)^<!-- Ergebnis:.*-->$", lambda m: f"{m[0]}\n\n{block}", text)
        if count != 1:
            raise SystemExit("bericht.md has no place for the results")
    report.write_text(text, "utf-8", newline="\n")
    print(f"{len(rows)} results, {sum(n[0] for n in sums.values())} values, {sum(n[2] for n in sums.values())} deviations")
    return 0


if __name__ == "__main__":
    sys.exit(main())
