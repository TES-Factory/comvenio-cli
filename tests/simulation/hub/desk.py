"""The CLI at the desk of an invented person, for the actions of the hub, of plans and of blocks. Commands, checksums and
refusals are the ones of ../clubs/cli.py; the previews are read by hear.py, and there are four databases."""
from __future__ import annotations

import json
import re
from typing import Any, Callable, Optional

import base  # noqa: F401  (finds the other modules)
import cli
import environment as env
import hear
import world
from calls import Caller
from protocol import Check
from world import HOST

cli.ACTION.update({
    "02": "cai.turnier.02.series", "04": "cai.turnier.04.entries", "06": "cai.turnier.06.pairings", "07": "cai.turnier.07.games", "08": "cai.turnier.08.result",
    "09": "cai.turnier.09.evaluate", "10": "cai.turnier.10.scoresheet", "13": "cai.turnier.13.competitions", "14": "cai.turnier.14.tennis_draw", "15": "cai.turnier.15.matches", "16": "cai.turnier.16.view",
    "lines": "cai.turnier.11.tracks", "areas": "cai.turnier.12.places", "play": "cai.turnier.12.play",
    "object": "cai.object.03.create", "plan": "cai.object.10.layout_list_show_create_update_delete", "block": "cai.object.11.block_list_create_lift",
    "book": "cai.booking.03.create", "free": "cai.booking.13.availability_check_search"})
NAMED = ("02", "lines", "areas", "16", "play", "plan", "block")  # their previews name things by their names, never by an id
DATABASES = ("tournament", "member", "notify", "object")
# What a service writes about its own work and nobody sees; everything else counts as an effect.
OWN_WORK = {"alembic_version"}
Rows = Optional[dict[Any, list[dict]]]
# An input the schema refuses never reaches the service; the MCP server puts an English frame around the reason. The reason
# is judged, the frame is a small thing of its own: `Desk.framed` counts it for the report.
# Codes a program decides by stand as they are behind the sentence: two of the live score (docs/turnier-ansicht.md,
# docs/fehler) and the one of the clubs. The sentence is judged without the code; `Desk.coded` keeps them for the report.
DOCUMENTED = ("live_version_conflict", "live_invalid", "clubs_not_found")
FRAME = re.compile(r" Invalid arguments for tool \S+: (.*)$", re.S)


# The service sends the notices of a draw after it has answered, and on a busy machine they arrive while the next command
# is checked already. No command causes one without games of its own, so the checksum of the notices leaves them out.
LATE = {"notify.notifications": " where x.kind <> 'tournament_round_drawn'"}


def prints() -> dict[str, str]:
    """A checksum per table of the four databases, by one question each."""
    out = {}
    for db in DATABASES:
        names = [r["name"] for r in env.rows(db, "select relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where relkind = 'r' and nspname = 'public'")]
        asked = ", ".join(f"(select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from \"{n}\" x{LATE.get(f'{db}.{n}', '')}) as \"{n}\"" for n in names)
        out.update({f"{db}.{k}": v for k, v in env.rows(db, f"select {asked}")[0].items()} if names else {})
    return out


def changed(before: dict[str, str], after: dict[str, str]) -> list[str]:
    return sorted(k for k in after if after[k] != before.get(k) and k.split(".", 1)[1] not in OWN_WORK)


def whole(x: Any) -> Any:
    """18.0 and 18 are the same number in JSON; the service writes the one, the CLI the other."""
    if isinstance(x, dict):
        return {k: whole(v) for k, v in x.items()}
    if isinstance(x, list):
        return [whole(v) for v in x]
    return int(x) if isinstance(x, float) and x.is_integer() else x


def nested(op: str) -> Callable:
    """Some answers of the view stand under the name of their operation."""
    return lambda x: x.get(op, x) if isinstance(x, dict) else x


Plain = cli.Cli  # the one of ../clubs; the name in that module leads to Desk from the end of this file on


class Desk(Plain):
    def __init__(self, sim, code):
        super().__init__(sim, code)
        self.objects = Caller(world.PORT["gateway"], "/api-sim/object")
        self.framed: list[str] = []
        self.coded: list[str] = []

    @staticmethod
    def writes(calls: list[dict]) -> list[str]:
        """`register/options` only reads; it is a POST because an invitation token must not stand in a path."""
        return Plain.writes([x for x in calls if not x["path"].endswith("/register/options")])

    # ---- the same things asked without the CLI, as the same person

    def ask(self, person: Optional[str], path: str, *, method: str = "GET", body: Any = None, view: Optional[str] = "management", club: world.Club = HOST, **query) -> Any:
        """An answer of the tournament-service, over the gateway and past the CLI."""
        got = self.sim.call(person, method, path, body, club_id=club.id, view=view, **query)
        if got.status != 200:
            raise AssertionError(f"{person} {method} {path}: {got!r}")
        return got.body

    def sees(self, person: Optional[str], tournament: str, tail: str = "", **query) -> Any:
        return self.ask(person, f"/v2/view/tournaments/{tournament}{tail}", view=None, **query)

    def edition(self, tournament: str) -> dict:
        return self.ask("Hanna", f"/v2/tournaments/{tournament}")

    # ---- reading

    def shows(self, c: Check, what: str, person: str, action: str, order: dict, service: Any, hidden: tuple = (), at: Optional[Callable] = None) -> Any:
        """`read` of ../clubs for the answers that stand under the name of their operation; gives that part back."""
        inner = at or (nested(order["operation"]) if action == "16" else lambda x: x)
        return inner(self.read(c, what, person, action, order, whole(service), hidden, inner) or {})

    # ---- writing

    def order(self, c: Check, person: str, action: str, order: dict, says: dict, *, effect: Rows = None, touches: Optional[str] = None, writes: int = 1,
              key: Optional[str] = None) -> cli.Out:
        """Preview, its words, confirmation, effect. `says` is what contract and world ask the preview to say, `effect`
        the rows that must stand in the databases afterwards, `touches` every table that may be different then: what
        changes beside it, the preview kept to itself."""
        op = order.get("operation", action)
        shown = self.preview(c, person, action, order, **({"key": key} if key else {}))
        if not c.ok(f"{op}: Vorschau", shown.preview, shown):
            return shown
        claims = hear.read(shown.preview)
        c.eq(f"{op}: Vorschau sagt", claims, says) or c.bad[-1].update(vorschau=shown.preview)
        c.count += len(claims)
        if action in NAMED:
            c.eq(f"{op}: Kennungen in der Vorschau", hear.ids(shown.preview), [])
        before, since = prints(), self.place()
        done = self.confirm(person, shown)
        if not c.ok(f"{op}: ausgeführt", done.code == 0 and (done.body or {}).get("status") == "completed", done):
            return done
        calls = self.asked(since)
        c.eq(f"{op}: ein Schreibauftrag", len(self.writes(calls)), writes)
        if writes == 1:
            self.same(c, f"{op}: Ergebnis", done, calls)
        after = changed(before, prints())
        if touches is not None or says.get("nichts"):
            c.eq(f"{op}: geänderte Tabellen", after, sorted((touches or "").split()))
        self.stands(c, op, effect)
        return done

    def same(self, c: Check, what: str, done: cli.Out, calls: list[dict]) -> None:
        """What the command shows after a write is what the service answered to it."""
        answers = [x["answer"] for x in calls if self.writes([x]) and x["status"] < 300]
        if not c.ok(f"{what}: Antwort des Dienstes", len(answers) == 1, answers) or not answers[0]:
            return
        there, shown = whole(json.loads(answers[0])), done.result
        if isinstance(shown, dict) and len(shown) == 1 and not (isinstance(there, dict) and set(shown) & set(there)):  # under the name of its operation
            shown = next(iter(shown.values()))
        c.count += cli._leaves(shown)
        c.eq(f"{what}: anders als der Dienst", cli._other(shown, there), [])

    def stands(self, c: Check, what: str, effect: Rows) -> None:
        for query, rows in (effect or {}).items():
            db, text = query if isinstance(query, tuple) else ("tournament", query)
            c.eq(f"{what}: Datenbank", env.rows(db, text), rows)

    def now(self, c: Check, person: str, action: str, order: dict, *, effect: Rows = None, touches: Optional[str] = None, writes: int = 1, **more) -> cli.Out:
        """An order at play, or one that only asks whether it is meant: done exactly once, and what it shows is what the
        service said. If it asks first, nothing may have happened by then."""
        op, before, since = order.get("operation", action), prints(), self.place()
        out = self.call(person, action, order, **more)
        if out.preview:
            c.eq(f"{op}: vor der Bestätigung geschrieben", (changed(before, prints()), self.writes(self.asked(since))), ([], []))
            c.eq(f"{op}: Kennungen in der Vorschau", hear.ids(out.preview), [])
            out = self.confirm(person, out)
        if not c.ok(f"{op}: ausgeführt", out.code == 0 and (out.body or {}).get("status") == "completed", out):
            return out
        calls = self.asked(since)
        c.eq(f"{op}: Schreibaufträge", len(self.writes(calls)), writes)
        if writes == 1:
            self.same(c, f"{op}: Ergebnis", out, calls)
        if touches is not None:
            c.eq(f"{op}: geänderte Tabellen", changed(before, prints()), sorted(touches.split()))
        self.stands(c, op, effect)
        return out

    def never(self, c: Check, what: str, person: str, action: str, order: dict, code, *words: str, between: Optional[Callable] = None, **more) -> cli.Out:
        """The order ends with this refusal, at the preview or at its confirmation, and nothing is written or sent. Its
        sentence is one a person understands: whole, German, and without the code or the id the service named.
        `between` changes something after the preview, which then has to be there."""
        since, before, mails = self.place(), prints(), cli.sent()
        out = self.call(person, action, order, **more)
        if between is not None and c.ok(f"{what}: Vorschau", out.preview, out):
            between()
            before, mails = prints(), cli.sent()
        if out.preview:
            out = self.confirm(person, out)
        codes = (code,) if isinstance(code, str) else code
        c.eq(f"{what}: Ablehnung", (out.code != 0, out.refusal in codes, out.refusal), (True, True, out.refusal)) or c.bad[-1].update(erlaubt=codes, ausgabe=repr(out))
        said = out.said
        for word in words:
            c.ok(f"{what}: Meldung nennt „{word}“", word in said, said)
        inner = {code for x in self.asked(since) if x["status"] >= 400 for code in re.findall(r'"detail": ?"([a-z]+(?:_[a-z0-9]+)+)"', x["answer"] or "")}
        if FRAME.search(said):
            self.framed.append(said)
            said = FRAME.sub("", said)
        if told := next((x for x in DOCUMENTED if said.endswith(x)), None):
            self.coded.append(f"{told}: {said}")
            said = said.removesuffix(told).rstrip()
        said = re.sub(r" Ähnliche Actions: [a-z0-9_., ]+$", "", said)  # a list of what there is instead, behind the sentence
        c.ok(f"{what}: ein ganzer deutscher Satz", len(said) > 20 and said.rstrip()[-1:] in ".!?)" and not hear.ids(said) and not [x for x in inner if x in said], said)
        c.eq(f"{what}: geschrieben", changed(before, prints()), [])
        c.eq(f"{what}: verschickt", cli.sent(), mails)
        return out


cli.prints, cli.Cli = prints, Desk
