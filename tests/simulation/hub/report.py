"""After a run in a folder laid out by simulation.py: the head of bericht.md, as ../clubs/report.py writes it, from the
texts and the list of checks of the hub; and the small things this run shows again, each at the step that shows it.

    python report.py <run folder> [cli|tournament|object] [<folder of a part>]

The second word says whose commit the run checks, `geprueft` in kopf.json has the lines for it. A part (buchungen) is a run of
some scenes with a list of checks and texts of its own."""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "clubs"))

import report  # noqa: E402


def small_things(run: Path, texts: dict) -> None:
    """`kleinigkeiten` of kopf.json into befunde.jsonl. They do not hold up a merge and wait for a round of their own; what a
    person found in this run and wrote down already stays as it is."""
    file = run / "befunde.jsonl"
    if file.read_text("utf-8").strip():
        return
    steps = {}
    for step in map(json.loads, (run / "protokoll.jsonl").read_text("utf-8").splitlines()):
        steps.setdefault(step["gegenstand"], step["schritt"])
    found = texts["kleinigkeiten"]
    file.write_text("".join(json.dumps({
        "kennung": f"B-{n}", "schritt": steps[x["gegenstand"]], "beobachtung": x["beobachtung"], "erwartung": x["erwartung"], "art": x["art"], "schwere": "kleinigkeit",
        "entscheidung": "known_limit", "folge": f"KL-{n}", "folge_art": "grenze", "treiber_geprueft": True}, ensure_ascii=False) + "\n" for n, x in enumerate(found, 1)), "utf-8", newline="\n")
    print(f"{len(found)} small things")


def checked(run: Path, texts: dict, service: str) -> None:
    """The lines that say which commit this run is about."""
    ran, words = json.loads((run / "rohdaten" / "dienste.json").read_text("utf-8")), texts["geprueft"][service]
    name = "comvenio-cli" if service == "cli" else f"{service}-service"
    lines = {"- Commit: .*": f"- Commit: {name} @ {ran[service]}", "- Geprüfter Commit": "- " + words["hinweis"].format(**ran),
             "- Treiber: .*": f"- Treiber: tests/simulation/hub/driver.py @ {ran['driver']}", **({"- Feature: .*": f"- Feature: {words['feature']}"} if "feature" in words else {})}
    file = run / "bericht.md"
    text = file.read_text("utf-8")
    for pattern, line in lines.items():
        text, count = re.subn(f"(?m)^{pattern}$", lambda _, line=line: line, text)
        if count != 1:
            raise SystemExit(f"bericht.md has {count} lines for {pattern}")
    file.write_text(text, "utf-8", newline="\n")


if __name__ == "__main__":
    folder, service, part = (*sys.argv[1:], *("cli", "")[len(sys.argv) - 2:])
    report.HERE = HERE / part
    words = json.loads((report.HERE / "kopf.json").read_text("utf-8"))
    if report.main():
        sys.exit(1)
    checked(Path(folder), words, service)
    small_things(Path(folder), words)
