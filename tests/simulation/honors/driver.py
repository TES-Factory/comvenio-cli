"""Plays the actions for honors (cai.member.22 to cai.member.47) with the real CLI, the real connector and a real
member-service on an empty database; everything else is played (played.py).

    python driver.py <empty run folder> [--scenes chains,rules,...] [--keep]

SIM_HONORS names the environment file (README.md)."""
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "common"))

import drive  # noqa: E402

if __name__ == "__main__":
    sys.exit(drive.main())
