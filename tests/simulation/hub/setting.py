"""The driver of ../clubs for the hub: another ground, another desk, other scenes and one service more. Whoever imports this
module may use `driver` and `faults` of ../clubs as they are."""
from __future__ import annotations

import subprocess
from types import SimpleNamespace

import base
import calls
import cli
import desk  # noqa: F401  (puts the desk of the hub in place of the one of ../clubs)
import driver
import environment as env
import ground

SCENES = ("lines", "venue", "booked", "areas", "entering", "copying", "playing", "reporting", "helping", "unsure", "viewing", "annals", "merged", "rosters", "rights", "promises", "endings", "closing")
PATIENCE = 900  # seconds; other runs may share this machine, so nothing the driver waits for ends sooner
_fresh, _git, _wait = driver.fresh, driver.git, env.wait


def fresh(*args):
    """The object-service starts anew as well: names of plans and objects are given only once in a club."""
    base.start_objects()
    return _fresh(*args)


def git(folder, *args: str) -> str:
    """The driver is this folder and ../clubs together; a run names the commit of both."""
    return _git(base.HERE.parent if folder == ground.HERE else folder, *args)


driver.SCENES, driver.fresh, driver.git = SCENES, fresh, git
env.wait = lambda url, seconds=PATIENCE: _wait(url, seconds)
calls.Caller.__init__.__defaults__ = ("", PATIENCE)
cli.subprocess = SimpleNamespace(**{**vars(subprocess), "run": lambda *args, **more: subprocess.run(*args, **{**more, "timeout": PATIENCE})})
driver.ON.update(TOURNAMENT_RESULTS_VISIBILITY_ENABLED="true")
