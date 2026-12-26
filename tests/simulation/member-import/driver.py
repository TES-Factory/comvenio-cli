"""Plays the check and the import of a member list with the real CLI, the real connector and a real member-service on an
empty database. Everything else is played (played.py).

    python driver.py <empty run folder> [--scenes one,another] [--keep]

SIM_MEMBER_IMPORT names the environment file (README.md)."""
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "common"))

import drive  # noqa: E402

if __name__ == "__main__":
    sys.exit(drive.main())
