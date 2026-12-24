"""The driver of ../clubs for the hub: another ground, another desk, other scenes and one service more. Whoever imports this
module may use `driver` and `faults` of ../clubs as they are."""
from __future__ import annotations

import base
import desk  # noqa: F401  (puts the desk of the hub in place of the one of ../clubs)
import driver
import ground

SCENES = ("lines", "venue", "areas", "entering", "playing", "viewing", "annals", "rosters", "rights", "promises", "closing")
_fresh, _git = driver.fresh, driver.git


def fresh(*args):
    """The object-service starts anew as well: names of plans and objects are given only once in a club."""
    base.start_objects()
    return _fresh(*args)


def git(folder, *args: str) -> str:
    """The driver is this folder and ../clubs together; a run names the commit of both."""
    return _git(base.HERE.parent if folder == ground.HERE else folder, *args)


driver.SCENES, driver.fresh, driver.git = SCENES, fresh, git
driver.ON.update(TOURNAMENT_RESULTS_VISIBILITY_ENABLED="true")
