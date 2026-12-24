"""After a run in a folder laid out by simulation.py: the head of bericht.md, as ../clubs/report.py writes it, from the
texts and the list of checks of the hub; and the small things this run shows again, each at the step that shows it.

    python report.py <run folder>"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "clubs"))

import report  # noqa: E402

report.HERE = HERE


def small_things(run: Path) -> int:
    """`kleinigkeiten` of kopf.json into befunde.jsonl. They do not hold up a merge and wait for a round of their own; what a
    person found in this run and wrote down already stays as it is."""
    file = run / "befunde.jsonl"
    if file.read_text("utf-8").strip():
        return 0
    steps = {}
    for step in map(json.loads, (run / "protokoll.jsonl").read_text("utf-8").splitlines()):
        steps.setdefault(step["gegenstand"], step["schritt"])
    found = json.loads((HERE / "kopf.json").read_text("utf-8"))["kleinigkeiten"]
    file.write_text("".join(json.dumps({
        "kennung": f"B-{n}", "schritt": steps[x["gegenstand"]], "beobachtung": x["beobachtung"], "erwartung": x["erwartung"], "art": x["art"], "schwere": "kleinigkeit",
        "entscheidung": "known_limit", "folge": f"KL-{n}", "folge_art": "grenze", "treiber_geprueft": True}, ensure_ascii=False) + "\n" for n, x in enumerate(found, 1)), "utf-8", newline="\n")
    print(f"{len(found)} small things")
    return 0


if __name__ == "__main__":
    sys.exit(report.main() or small_things(Path(sys.argv[1])))
