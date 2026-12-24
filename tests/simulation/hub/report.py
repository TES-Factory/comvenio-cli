"""After a run in a folder laid out by simulation.py: the head of bericht.md, as ../clubs/report.py writes it, from the
texts and the list of checks of the hub.

    python report.py <run folder>"""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "clubs"))

import report  # noqa: E402

report.HERE = HERE

if __name__ == "__main__":
    sys.exit(report.main())
