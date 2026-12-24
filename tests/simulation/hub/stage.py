"""Editions as a scene needs them, set up by commands of the CLI alone and kept in a book of our own: who plays, who met
whom, and how it ended."""
from __future__ import annotations

import time
from typing import Any, Iterable, Optional

import base
import cli as commands
import ought
import world
from cli import rid
from world import PERSONS

VERA, WANDA = ("Vera", "Veit"), ("Wanda", "Wenzel")  # two pairs with accounts
ONE_GAME = {"round_count": 1, "games_per_match": 1}
WON, LOST = 15, 14  # a won partie of `preiswatten` ends at exactly 15, a lost one below


def pair(two: Iterable[str]) -> str:
    return " / ".join(PERSONS[p].name for p in two)


class Watten:
    """A Watten evening. Pairs of persons (keys of the world) register with their accounts and are put together by the
    management; pairs given as text are entered by the management, with two names and without an account."""

    def __init__(self, sim, title: str, starts: str, *, pairs: tuple = (VERA, WANDA), tables: tuple = ("Tisch 1",), settings: Optional[dict] = None,
                 adults: Optional[bool] = True, names: bool = True, visibility: str = "public", hidden: bool = False, order: Optional[dict] = None):
        self.sim, self.cli, self.title, self.starts, self.pairs = sim, sim.cli, title, starts, pairs
        self.games: list[ought.Game] = []
        made = self.cli.do("Hanna", "03", {
            "operation": "create", "title": title, "preset": "preiswatten", "starts_at": starts, "venue": "Vereinsheim", "settings": settings or ONE_GAME,
            "results_hidden": hidden, "places": [{"name": n} for n in tables], "registration": {"open": True, "partner_mode": "organizer"}, **(order or {})})
        self.t = made["id"]
        if adults is not None:
            self.change(**({"age_class": "adults", "confirm_adults": True} if adults else {"age_class": "youth"}))
        if names and adults:
            self.change(public_names="names", names_informed=True)
        self.head(visibility=visibility)
        self.cli.do("Hanna", "05", {"operation": "open", "tournament_id": self.t})
        self.entries: dict[str, dict] = {}
        self.enter(pairs)

    # ---- the management

    @property
    def now(self) -> dict:
        return self.cli.edition(self.t)

    def change(self, **changes: Any) -> None:
        self.cli.do("Hanna", "03", {"operation": "update", "tournament_id": self.t, "changes": changes})

    def head(self, **changes: Any) -> None:
        self.cli.do("Hanna", "03", {"operation": "update", "tournament_id": self.t, "expected_version": self.now["version"], "changes": changes})

    def control(self, operation: str, **more: Any) -> dict:
        return self.cli.do("Hanna", "05", {"operation": operation, "tournament_id": self.t, **more})

    def enter(self, pairs: tuple) -> None:
        accounts = [p for p in pairs if not isinstance(p, str)]
        for person in (x for p in accounts for x in p):
            self.cli.do(person, "11", {"operation": "register", "tournament_id": self.t, "as": "solo", "display_name": PERSONS[person].name, "hide_name": False, "notice": 2})
        if accounts:
            solos = {s["user_id"]: s["id"] for s in self.sim.rows(f"select id, user_id from t2_solo where tournament_id = '{self.t}' and status = 'open'")}
            self.cli.do("Hanna", "11", {"operation": "pair", "tournament_id": self.t, "expected_version": self.now["version"],
                                        "pairs": [[solos[PERSONS[x].id] for x in p] for p in accounts]})
        if typed := [p for p in pairs if isinstance(p, str)]:
            self.cli.do("Hanna", "04", {"operation": "add", "tournament_id": self.t, "expected_version": self.now["version"], "request_id": rid(), "informed": True, "notice": 2,
                                        "entries": [{"name": p, "members": [{"name": x} for x in p.split(" / ")]} for p in typed]})
        self.look()

    def look(self) -> None:
        self.entries = {e["name"]: e for e in self.sim.rows(f"select id, name, start_no, status from t2_entry where tournament_id = '{self.t}' and deleted_at is null")}

    def side(self, who) -> str:
        return who if isinstance(who, str) else pair(who)

    # ---- play

    def round(self) -> list[dict]:
        """The games of the current round as the service holds them."""
        found = self.cli.ask("Hanna", f"/v2/tournaments/{self.t}/games")
        return [g for g in found["games"] if g["round"] == found["current_round"]]

    def game(self, who) -> dict:
        """The game of this pair in the current round."""
        entry = self.entries[self.side(who)]["id"]
        return next(g for g in self.round() if entry in (g["home"]["entry_id"], (g["away"] or {}).get("entry_id")))

    def score(self, who, wins: int, points: int, their_wins: int, their_points: int) -> tuple[dict, dict]:
        """The game of `who` and its result the way an order names it: home and away."""
        game, mine, theirs = self.game(who), {"wins": wins, "points": points}, {"wins": their_wins, "points": their_points}
        at_home = game["home"]["entry_id"] == self.entries[self.side(who)]["id"]
        return game, {"home": mine if at_home else theirs, "away": theirs if at_home else mine}

    def write(self, game: dict, result: dict) -> None:
        """Into the book: what must stand in every table from now on."""
        name = {e["id"]: n for n, e in self.entries.items()}
        self.games.append(ought.Game(name[game["home"]["entry_id"]], name[game["away"]["entry_id"]],
                                     result["home"]["wins"], result["home"]["points"], result["away"]["wins"], result["away"]["points"]))

    def beat(self, who, points: int, wins: int = 1, their_wins: int = 0, own: Optional[int] = None) -> None:
        """`who` wins the game of this round; the management enters and confirms it."""
        game, result = self.score(who, wins, own or WON * wins, their_wins, points)
        self.cli.do("Hanna", "08", {"operation": "set", "game_id": game["id"], **result, "confirm": True})
        self.write(game, result)

    def finish(self) -> None:
        self.control("finish", reveal_run=self.now["reveal_run"])

    def edition(self) -> ought.Edition:
        label = self.sim.rows(f"select edition from t2_tournament where id = '{self.t}'")[0]["edition"]
        accounts = frozenset(pair(p) for p in self.pairs if not isinstance(p, str))
        return ought.Edition(label, self.t, self.title, {n: e["start_no"] for n, e in self.entries.items()}, self.games, accounts)


def quiet(sim) -> None:
    """The clubs hear of an invitation or a decision in the background; a refusal or a preview is measured only when nothing is under way."""
    still, end = None, time.monotonic() + 90
    while time.monotonic() < end:
        now = (sim.rows("select count(*) as n from t2_club_message where state = 'open'")[0]["n"], commands.sent())
        if now[0] == 0 and now == still:
            return
        still = now
        time.sleep(2)


def played(sim, title: str, starts: str, points: int, winner=VERA, **more) -> Watten:
    """An edition from creating to finishing: one game, `winner` takes it, the others get `points`."""
    evening = Watten(sim, title, starts, **more)
    evening.control("start", seed=7)
    evening.beat(winner, points)
    evening.finish()
    return evening


def series(sim, title: str, sport: str = "watten", **more) -> str:
    return sim.cli.do("Hanna", "02", {"operation": "create", "title": title, "sport": sport, "visibility": "public", **more})["id"]


def line(sim, of: str, title: str, years: Optional[int] = None, month: Optional[int] = None) -> str:
    return sim.cli.do("Hanna", "lines", {"operation": "create", "series_id": of, "title": title, **({"every_years": years, "month": month} if years else {})})["id"]


def court(sim, name: str, department: str = "Tennis", person: str = "Hanna", **more) -> str:
    """An object of the club that can be booked."""
    return sim.cli.do(person, "object", {"department_id": world.HOST.departments[department], "object": {
        "name": name, "description": None, "type": "static", "booking_granularity": "hourly", "min_duration_minutes": 60, "max_duration_minutes": 240, **more}})["id"]


# ------------------------------------------------------------------------------------------------ tennis and football


class Balls:
    """A tournament with matches: tennis singles with accounts, or football teams entered by their names."""

    def __init__(self, sim, title: str, starts: str, sport: str, sides: tuple, *, tables: tuple = (), adults: Optional[bool] = True, visibility: str = "public",
                 preset: Optional[str] = None, order: Optional[dict] = None):
        self.sim, self.cli, self.title, self.sport, self.sides = sim, sim.cli, title, sport, sides
        self.t = self.cli.do("Hanna", "03", {
            "operation": "create", "title": title, "preset": preset or {"tennis": "tennis_ko", "football": "fussball_ko"}[sport], "starts_at": starts, "venue": "Sportgelände",
            "places": [{"name": n} for n in tables], "registration": {"open": sport == "tennis"}, "results_hidden": False, **(order or {})})["id"]
        if adults is not None:
            self.change(**({"age_class": "adults", "confirm_adults": True} if adults else {"age_class": "youth"}))
        if adults:
            self.change(public_names="names", names_informed=True)
        Watten.head(self, visibility=visibility)
        self.control("open")
        if sport == "tennis":
            for person in sides:
                self.cli.do(person, "11", {"operation": "register", "tournament_id": self.t, "as": "single", "display_name": PERSONS[person].name, "hide_name": False, "notice": 2})
        else:
            self.cli.do("Hanna", "04", {"operation": "add", "tournament_id": self.t, "informed": True, "entries": [{"name": s, "kind": "team"} for s in sides]})
        Watten.look(self)

    now, change, control, finish = Watten.now, Watten.change, Watten.control, Watten.finish

    def matches(self, person: str = "Hanna") -> list[dict]:
        found = self.cli.ask(person, f"/v2/tournaments/{self.t}/matches")
        return found if isinstance(found, list) else found["matches"]

    def open(self) -> list[dict]:
        """Matches both sides of which are known and that are not over, in their order."""
        return [m for m in self.matches() if m["status"] == "open" and (m["home"] or {}).get("entry_id") and (m["away"] or {}).get("entry_id")]

    def start_no(self, side: dict) -> int:
        return next(e["start_no"] for e in self.entries.values() if e["id"] == side["entry_id"])


# ------------------------------------------------------------------------------------------------ the older area


class Older:
    """A tournament of the older area, whose tables do not begin with t2_. Commands of the CLI do what they can; what has none
    goes to the service over the gateway, the way the web app sends it."""

    def __init__(self, sim, title: str, **series: Any):
        self.sim, self.title = sim, title
        self.series = self.give("03.series_create", series={"title": title, "sport_key": "tennis", **series})["id"]
        self.t = self.give("06.execution_create", series_id=self.series, execution={"title": f"{title}, dieses Jahr"})["id"]

    def give(self, action: str, **order: Any) -> Any:
        return self.sim.cli.do("Hanna", f"cai.tournament.{action}", order)

    def send(self, person: str, method: str, path: str, body: Any = None) -> Any:
        """The answer as it comes, a refusal too."""
        return self.sim.call(person, method, path, body, club_id=world.HOST.id)

    def make(self, person: str, path: str, body: dict) -> dict:
        got = self.send(person, "POST", path, body)
        if got.status not in (200, 201):
            raise AssertionError(f"{person} POST {path}: {got!r}")
        return got.body

    def enter(self, *persons: str) -> None:
        """Members enter themselves with their accounts, the management confirms them."""
        self.give("12.status", tournament_id=self.t, status="registration")
        for key in persons:
            who = PERSONS[key]
            made = self.make(key, f"/tournaments/{self.t}/participants", {
                "name": who.name, "participant_kind": "individual", "origin": "host_club", "captain_user_id": who.id, "captain_member_id": who.member_id,
                "members": [{"user_id": who.id, "member_id": who.member_id, "display_name": who.name, "role": "captain", "position": 0}]})
            self.give("17.participant_reinstate", tournament_id=self.t, participant_id=made["id"])

    def start(self) -> None:
        if self.sim.rows(f"select status from tournaments where id = '{self.t}'")[0]["status"] != "registration":
            self.give("12.status", tournament_id=self.t, status="registration")
        self.give("19.start", tournament_id=self.t)

    def matches(self) -> list[dict]:
        return self.sim.cli.ask("Hanna", f"/tournaments/{self.t}/matches", view=None)

    def match(self, *persons: str) -> str:
        """The match of these two."""
        names = {PERSONS[p].name for p in persons}
        return next(m["id"] for m in self.matches() if {s["participant_name"] for s in m["sides"]} == names)

    def row(self, match: str) -> dict:
        return self.sim.rows(f"select * from tournament_matches where id = '{match}'")[0]


assert set(base.PLAYERS) == {*VERA, *WANDA}
