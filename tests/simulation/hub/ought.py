"""What the run expects, worked out here from the contracts turnier-hub-oberflaeche, turnier-ansicht and objekt-anlage and
from what the invented persons played. No line comes from the code under test or from an earlier run."""
from __future__ import annotations

import calendar
import datetime as dt
from collections import Counter
from typing import NamedTuple, Optional
from zoneinfo import ZoneInfo

BERLIN = ZoneInfo("Europe/Berlin")


def today() -> dt.date:
    return dt.datetime.now(BERLIN).date()


def berlin(year: int, month: int, day: int, hour: int = 19, minute: int = 0) -> str:
    """A wall time in Germany as an order names it."""
    return dt.datetime(year, month, day, hour, minute, tzinfo=BERLIN).isoformat()


def at(iso: str) -> dt.datetime:
    return dt.datetime.fromisoformat(iso.replace("Z", "+00:00"))


def clock(iso: str) -> str:
    """The time as a person in Germany reads it."""
    return at(iso).astimezone(BERLIN).strftime("%d.%m.%Y, %H:%M")


def suggestion(last: str, years: int, month: int) -> dict:
    """Hub v2 § 3.4: so many years later the same weekday at its place in the month, else the last one; same wall time.
    It may be created from one year before."""
    start = at(last).astimezone(BERLIN)
    year, place = start.year + years, (start.day - 1) // 7
    same = [day for day in range(1, calendar.monthrange(year, month)[1] + 1) if dt.date(year, month, day).weekday() == start.weekday()]
    date = dt.date(year, month, same[min(place, len(same) - 1)])
    earliest = date.replace(year=year - 1) if (date.month, date.day) != (2, 29) else dt.date(year - 1, 2, 28)
    return {"date": date.isoformat(), "time": start.strftime("%H:%M"), "creatable_from": earliest.isoformat(), "creatable": today() >= earliest}


# ------------------------------------------------------------------------------------------------ Watten


class Game(NamedTuple):
    home: str
    away: str
    home_wins: int
    home_points: int
    away_wins: int
    away_points: int

    @property
    def winner(self) -> Optional[str]:
        return self.home if self.home_wins > self.away_wins else self.away if self.away_wins > self.home_wins else None


def standings(sides: list[str], games: list[Game]) -> list[dict]:
    """Won partien, then points, then the difference (preset `preiswatten`). The planned results leave no draw."""
    rows = {s: {"side": s, "wins": 0, "points": 0, "against": 0} for s in sides}
    for g in games:
        for me, wins, own, other in ((g.home, g.home_wins, g.home_points, g.away_points), (g.away, g.away_wins, g.away_points, g.home_points)):
            rows[me]["wins"] += wins
            rows[me]["points"] += own
            rows[me]["against"] += other
    def key(r: dict) -> tuple:
        return r["wins"], r["points"], r["points"] - r["against"]
    ordered = sorted(rows.values(), key=key, reverse=True)
    if len({key(r) for r in ordered}) != len(ordered):
        raise AssertionError(f"the planned results leave a draw: {ordered}")
    return [{"rank": n, **r} for n, r in enumerate(ordered, 1)]


class Edition(NamedTuple):
    label: str  # the year, `edition`
    tournament: str
    title: str
    starts: dict  # side -> start number
    games: list  # Game
    named: frozenset  # sides that count over several editions; the others show their number alone


def shown(edition: Edition, side: str, kind: str = "Paar") -> dict:
    """Ansicht v2 § 1: name and reference only for a side that counts."""
    if side in edition.named:
        return {"label": side, "ref": f"{edition.tournament}:{edition.starts[side]}"}
    return {"label": f"{kind} {edition.starts[side]}"}


def rankings(editions: list[Edition], order: str = "titles") -> dict:
    """Over all counted editions, oldest first; label and reference from the youngest one."""
    rows, left_out = {}, 0
    for e in editions:
        for row in standings(list(e.starts), e.games):
            side = row["side"]
            if side not in e.named:
                left_out += 1
                continue
            mine = rows.setdefault(side, {"titles": 0, "wins": 0, "points": 0, "starts": 0})
            mine.update(shown(e, side))
            mine["titles"] += row["rank"] == 1
            mine["wins"] += row["wins"]
            mine["points"] += row["points"]
            mine["starts"] += 1
    items = sorted(rows.values(), key=lambda r: (-r[order], r["label"], r["ref"]))
    values = Counter(r[order] for r in items)
    for r in items:
        r.update(rank=1 + sum(x[order] > r[order] for x in items), rank_shared=values[r[order]] > 1)
    return {"items": items, "explain": {"counted_editions": len(editions), "excluded_starts": left_out}}


def versus(editions: list[Edition], a: str, b: str) -> dict:
    """Every game of two sides against each other in the counted editions."""
    out = {"played": 0, "a_won": 0, "b_won": 0, "drawn": 0, "editions": []}
    for e in editions:
        met = [g for g in e.games if {g.home, g.away} == {a, b}]
        if met:
            out["editions"].append(e.label)
        for g in met:
            out["played"] += 1
            out["drawn" if g.winner is None else "a_won" if g.winner == a else "b_won"] += 1
    return out


def honor_roll(editions: list[Edition]) -> list[dict]:
    """Newest first."""
    return [{"edition": e.label, "tournament_id": e.tournament, "title": e.title,
             "winners": [shown(e, standings(list(e.starts), e.games)[0]["side"])], "starts": len(e.starts)} for e in reversed(editions)]


# ------------------------------------------------------------------------------------------------ objects of a club


def merged(spans: list[tuple[str, str]]) -> list[tuple[dt.datetime, dt.datetime]]:
    """Booked spans run together; whose they are, nobody hears."""
    out: list[list] = []
    for start, end in sorted((at(a), at(b)) for a, b in spans):
        if out and start <= out[-1][1]:
            out[-1][1] = max(out[-1][1], end)
        else:
            out.append([start, end])
    return [tuple(x) for x in out]


def overlap(a: dict, b: dict) -> bool:
    """objekt-anlage v1 § 2.3: touching is allowed."""
    return 2 * abs(a["x"] - b["x"]) < a["w"] + b["w"] and 2 * abs(a["y"] - b["y"]) < a["h"] + b["h"]
