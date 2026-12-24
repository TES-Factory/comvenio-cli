"""GEH and NET at the end of a run: the search of ../clubs/leaks.py, and what only the hub knows: links that are shown once,
reasons and memories meant for the management, names of players in the log of the connector."""
from __future__ import annotations

import environment as env
import leaks
from base import LAST
from lines import CHAMPION, STORY

PRIVATE = {"Sieger eines früheren Jahres": CHAMPION.split(" / ")[0], "Erinnerung an ein früheres Jahr": STORY[:30], "Grund einer Sperre": "Stuhlbein lose"}
MANAGES = {"Hanna", "Oskar", "Lena"}


def closing(sim) -> None:
    plain, links = leaks.may_read, getattr(sim, "links", [])
    # a roster both clubs released is there for everybody (turnier-vereine v1 § 8 no. 7)
    leaks.may_read = lambda person, name: plain(person, name) or name in getattr(sim, "released", ())
    try:
        leaks.leaks(sim)
    finally:
        leaks.may_read = plain

    with sim.run.step("Prüfung", "GEH-3", "Einladungslinks nur in der einen Ausgabe, die sie anlegt; Sieger, Erinnerungen und Gründe nur bei der Leitung; im Protokoll des Connectors nichts davon") as (c, out):
        texts = [(person, order, done.out + done.err) for person, order, done in sim.cli.seen]
        c.eq("je Link eine Ausgabe", sorted({sum(link in text for _, _, text in texts) for link in links}), [1])
        for what, word in PRIVATE.items():
            c.eq(f"{what}: wer sie zu sehen bekam", sorted({person for person, _, text in texts if word in text} - MANAGES), [])
        log = (env.LOGS / "connector.log").read_text("utf-8", "replace")
        words = {**PRIVATE, **{f"Name von {k}": n for k, n in LAST.items()}, **{f"Link {n}": link for n, link in enumerate(links, 1)}}
        c.eq("im Protokoll des Connectors", sorted(what for what, word in words.items() if word in log), [])
        c.ok("Links kamen im Lauf vor", links)
        out.update(ausgaben=len(texts), links=len(links))
