"""The places of one simulation: a scenario's world.py names itself, everything else follows from its environment file."""
from __future__ import annotations

import hashlib
import json
import os
import uuid
from pathlib import Path

SHARED = Path(__file__).resolve().parent
CLI = SHARED.parents[2]


class Place:
    """`SIM_<NAME>` names the environment file (README.md of the scenario). Nothing here exists outside this machine."""

    def __init__(self, here: str, name: str, port: int):
        self.HERE, self.CLI, self.NAME, self.VARIABLE = Path(here).resolve().parent, CLI, name, f"SIM_{name.upper()}"
        self.CFG = json.loads(Path(os.environ[self.VARIABLE]).read_text("utf-8"))
        self.WORK = Path(self.CFG["work"])
        self.LOGS = self.WORK / "logs"
        first = self.CFG.get("port", port)
        self.PORT = {what: first + at for at, what in enumerate(("played", "connector", "member", "nothing", "club"))}
        self.PLAYED = f"http://127.0.0.1:{self.PORT['played']}"
        self.BASE = f"{name}_sim"
        self.DATABASE = f"{self.CFG['database'].rstrip('/')}/{self.BASE}"

    def uid(self, name: str) -> str:
        """The same id in every run; version 4, as the content-service asks for."""
        return str(uuid.UUID(bytes=hashlib.sha256(f"{self.NAME}-{name}".encode()).digest()[:16], version=4))
