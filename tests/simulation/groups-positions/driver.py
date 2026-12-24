"""Plays the actions for groups, positions, departments, evaluations and duplicates (cai.member.48 to cai.member.76) with
the real CLI, the real connector and a real member-service on an empty database; everything else is played (played.py).

    python driver.py <empty run folder> [--scenes evaluations,groups,...] [--keep]

SIM_GROUPS names the environment file (README.md)."""
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "common"))

import drive  # noqa: E402

if __name__ == "__main__":
    sys.exit(drive.main())
