"""The end of a run of some scenes only: where the services, the connector and the CLI asked, and what the connector and the CLI
kept. Such a run has no invitation and no key of a club, so the search through all outputs (GEH-1, GEH-3) belongs to whole runs."""
from __future__ import annotations

from contextlib import contextmanager
from types import SimpleNamespace

import leaks
from protocol import Check

HERE = ("GEH-2", "NET-1")


def network(sim) -> None:
    @contextmanager
    def step(who: str, subject: str, what: str):
        if subject not in HERE:
            yield Check(), {}  # done all the same: the next step looks for the tokens this one collects
            return
        with sim.run.step(who, subject, what) as both:
            yield both

    leaks.leaks(SimpleNamespace(run=SimpleNamespace(step=step), cli=sim.cli))
