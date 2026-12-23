"""One command of the comvenio CLI per order: a real process, signed in as an invented person. `read` compares what it
shows with the service; `order` looks at a preview before anything happens, confirms it, and compares its words with
what then stands in the databases and at the providers."""
from __future__ import annotations

import json
import os
import subprocess
import time
import uuid
from collections import Counter
from pathlib import Path
from typing import Any, Callable, Optional

import ground
import environment as env
import identity
import told
import world
from calls import control
from protocol import Check

ACTION = {"03": "cai.turnier.03.tournament", "05": "cai.turnier.05.control", "11": "cai.turnier.11.registration", "17": "cai.turnier.17.clubs",
          "18": "cai.turnier.18.guest", "teams": "cai.team.01.list", "team create": "cai.team.03.create", "team update": "cai.team.04.update"}


class Out:
    """What one command left behind."""

    def __init__(self, done: subprocess.CompletedProcess, took: float):
        self.code, self.out, self.err, self.took = done.returncode, done.stdout, done.stderr, took
        self.body = self._json(done.stdout)
        self.error = self._json(done.stderr) if done.returncode else None

    @staticmethod
    def _json(text: str) -> Any:
        try:
            return json.loads(text)
        except ValueError:
            return None

    @property
    def preview(self) -> Optional[str]:
        return self.body["data"]["preview"]["safe_summary"] if isinstance(self.body, dict) and self.body.get("widget") == "confirmation" else None

    @property
    def result(self) -> Any:
        return self.body.get("result") if isinstance(self.body, dict) else None

    @property
    def said(self) -> str:
        """The refusal as a person reads it."""
        e = self.error or {}
        return " ".join(str(e[k]) for k in ("message", "cause", "detail", "hint") if e.get(k))

    @property
    def refusal(self) -> Optional[str]:
        return (self.error or {}).get("code")

    def __repr__(self) -> str:
        return f"exit {self.code}: {(self.err or self.out)[:600]}"


def prints() -> dict[str, str]:
    """A checksum per table of the three databases."""
    out = {}
    for db in ("tournament", "member", "notify"):
        names = [r["name"] for r in env.rows(db, "select relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where relkind = 'r' and nspname = 'public'")]
        asked = ", ".join(f"(select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from \"{n}\" x) as \"{n}\"" for n in names)
        out.update({f"{db}.{k}": v for k, v in env.rows(db, f"select {asked}")[0].items()})
    return out


def sent() -> tuple[int, int]:
    return len(control("/mails")), len(control("/pushes"))


class Cli:
    def __init__(self, sim, code: Path):
        self.sim, self.code = sim, code
        self.seen: list[tuple[str, str, Out]] = []  # (person, order, output) for the search at the end
        self.log = env.LOGS / "connector.jsonl"

    # ---- one command

    def __call__(self, person: Optional[str], *args: str, lose: str = "", environment: str = "dev", **extra: str) -> Out:
        signed = {"COMVENIO_CLIENT_ID": identity.client(person), "COMVENIO_CLIENT_SECRET": identity.secret(person), "COMVENIO_ENV": environment} if person else {}
        t0 = time.monotonic()
        done = subprocess.run(ground.bun(self.code, "src/index.ts", *args), env=ground.bun_env("cli", **signed, **({"SIM_LOSE": lose} if lose else {}), **extra),
                              cwd=str(world.WORK), stdin=subprocess.DEVNULL, capture_output=True, timeout=180, **{k: v for k, v in env.FLAGS.items()},
                              encoding="utf-8", errors="replace")
        out = Out(done, time.monotonic() - t0)
        self.seen.append((person or "", " ".join(args[:3]), out))
        return out

    def call(self, person: str, action: str, order: dict, **more) -> Out:
        """`action call`; what does not fit into a command line goes through a file."""
        text = json.dumps(order, ensure_ascii=False)
        if len(text) > 8000:
            (world.TMP / "order.json").write_text(text, "utf-8")
            text = f"@{world.TMP / 'order.json'}"
        key = ("--idempotency-key", more.pop("key")) if "key" in more else ()
        return self(person, "action", "call", ACTION.get(action, action), "--input", text, *key, "--json", **more)

    def confirm(self, person: str, preview: Out, **more) -> Out:
        c = preview.body["confirmation"]
        return self(person, "action", "confirm", "--preview-id", c["preview_id"], f"--confirmation-token={c['confirmation_token']}",
                    "--idempotency-key", c["idempotency_key"], "--json", **more)

    # ---- what the connector asked the services

    def place(self) -> int:
        return self.log.stat().st_size if self.log.exists() else 0

    def asked(self, since: int) -> list[dict]:
        with self.log.open("rb") as file:
            file.seek(since)
            return [json.loads(line) for line in file.read().decode("utf-8").splitlines()]

    @staticmethod
    def writes(calls: list[dict]) -> list[str]:
        """Every call that is more than reading; the order a preview tries out carries dry_run."""
        return [f"{x['method']} {x['path']}" for x in calls if x["method"] != "GET" and not (isinstance(x["body"], dict) and x["body"].get("dry_run") is True)]

    # ---- reading

    def read(self, c: Check, what: str, person: str, action: str, order: dict, service: Any, hidden: tuple = (), at: Callable = lambda x: x) -> Any:
        """The command shows what the service answers, nothing else and nothing less; `hidden` names what it leaves out."""
        out = self.call(person, action, order)
        if not c.ok(f"{what}: gelesen", out.code == 0 and out.result is not None, out):
            return {}
        shown = at(out.result)
        c.count += _leaves(shown)
        c.eq(f"{what}: anders als der Dienst", _other(shown, service), [])
        c.eq(f"{what}: fehlt in der Ausgabe", sorted(_missing(shown, service)), sorted(hidden))
        return out.result

    # ---- writing

    def preview(self, c: Check, person: str, action: str, order: dict, **more) -> Out:
        """A preview, and that it changed and sent nothing."""
        before, mails, since = prints(), sent(), self.place()
        out = self.call(person, action, order, **more)
        after = prints()
        c.eq("vor der Bestätigung geschrieben", [k for k in after if after[k] != before.get(k)], [])
        c.eq("vor der Bestätigung verschickt (Mails, Push)", sent(), mails)
        c.eq("vor der Bestätigung schreibend gefragt", self.writes(self.asked(since)), [])
        return out

    def order(self, c: Check, person: str, action: str, order: dict, says: dict, *, tells: Callable = lambda book: None, effect: Optional[dict] = None,
              key: Optional[str] = None) -> Out:
        """Preview, its words, confirmation, effect. `says` is what the contract and the world ask the preview to say;
        `tells` enters the messages that must arrive; `effect` names (query, expected rows) for the databases."""
        book, op = self.sim.ledger, order.get("operation", "")
        got = book.got()
        shown = self.preview(c, person, action, order, **({"key": key} if key else {}))
        if not c.ok(f"{op}: Vorschau", shown.preview, shown):
            return shown
        claims = told.read(shown.preview)
        c.eq(f"{op}: Vorschau sagt", claims, says) or c.bad[-1].update(vorschau=shown.preview)
        c.count += len(claims)
        since = self.place()
        done = self.confirm(person, shown)
        if not c.ok(f"{op}: ausgeführt", done.code == 0 and (done.body or {}).get("status") == "completed", done):
            return done
        calls = self.asked(since)
        c.eq(f"{op}: ein Schreibauftrag", len(self.writes(calls)), 1)
        self.same(c, f"{op}: Ergebnis", done, calls)
        tells(book)
        book.settle(c)
        self.reached(c, person, claims, got, book.got(), done.result)
        for query, rows in (effect or {}).items():
            c.eq(f"{op}: Datenbank", self.sim.rows(query), rows)
        return done

    def same(self, c: Check, what: str, done: Out, calls: list[dict]) -> None:
        """What the command shows after a write is what the service answered to it."""
        answers = [x["answer"] for x in calls if f"{x['method']} {x['path']}" in self.writes([x]) and x["status"] < 300]
        if c.ok(f"{what}: Antwort des Dienstes", len(answers) == 1, answers) and answers[0]:
            c.count += _leaves(done.result)
            c.eq(f"{what}: anders als der Dienst", _other(done.result, json.loads(answers[0])), [])

    def do(self, person: str, action: str, order: dict) -> Any:
        """An order that only prepares something: preview and confirmation without comparisons."""
        out = self.call(person, action, order)
        if out.preview:
            out = self.confirm(person, out)
        if out.code or (out.body or {}).get("status") != "completed":
            raise AssertionError(f"{person} {action} {order.get('operation')}: {out!r}")
        return out.result

    def reached(self, c: Check, person: str, claims: dict, before: tuple, after: tuple, result: Any = None) -> None:
        """Whom the preview named, against whom a notice or a mail really reached. What goes to nobody but the person who
        gave the order is no news to anybody else; the ledger still counts it."""
        notices, mails = after[0] - before[0], after[1] - before[1]
        inboxes = {k[1] for k in notices}
        notices = Counter({k: n for k, n in notices.items() if k[0] != person or any(x[1] == k[1] and x[0] != person for x in notices)})
        clubs = {(inbox, "comvenio") for _, inbox, *_ in notices} | {(self.club_of(to), "mail") for to, *_ in mails}
        named = {(club or claims["gegenstand"], way) for club, way in claims.get("an", [])}
        if "je_nach_stand" in claims or "selbst" in claims:  # the preview may name a wider circle; in these scenes it does not have to
            # the own club too, also where only the person who gave the order hears of it
            c.eq("Vereine mit Nachricht und in der Vorschau genannte", sorted(inboxes | {x for x, way in clubs if way == "mail"}), sorted(set(claims.get("je_nach_stand", []))))
            return
        if claims.get("rückt_nach"):  # the club that moves up is not named
            clubs = {x for x in clubs if (x[0], "") in named or x in named or not self.moved_up(x[0], notices, mails)}
        if claims.get("wenn_selbst") and not clubs:
            named = set()
        if claims.get("vorbehalt"):  # an invitation: exactly those the result calls invited got something, and it says who did not and why
            told_by = lambda *kinds: {x["name"] for x in (result or {}).get("results", []) if x["result"] in kinds}  # noqa: E731
            c.eq("eingeladen laut Ergebnis und wirklich benachrichtigt", sorted(told_by("created", "reopened")), sorted(x for x, _ in clubs))
            named = {x for x in named if x[0] not in told_by("exists", "too_early", "no_more_invitations") - told_by("created", "reopened")}
        same = lambda x: any(x[0] == n and way in ("", x[1]) for n, way in named)  # noqa: E731
        c.eq("Nachricht, die die Vorschau nicht nannte", sorted(map(list, (x for x in clubs if not same(x)))), [])
        c.eq("in der Vorschau genannt, aber ohne Nachricht", sorted(n for n, way in named if not any(n == x[0] and way in ("", x[1]) for x in clubs)), [])

    @staticmethod
    def moved_up(club: str, notices: Counter, mails: Counter) -> bool:
        return any(inbox == club and what == "promoted" for _, inbox, _, what, *_ in notices) or any(what == "promoted" for _, what, _ in mails)

    addresses: dict[str, str] = {}

    def club_of(self, address: str) -> str:
        return self.addresses.get(address, address)

    # ---- refusals

    def refused(self, c: Check, what: str, person: str, action: str, order: dict, code: str | tuple[str, ...], *words: str, at_confirm: bool = False,
                between: Callable = lambda: None, **more) -> Out:
        """The order ends with this refusal in German, nothing is written, nothing is sent, and nobody hears of a part."""
        before, mails = prints(), sent()
        out = self.call(person, action, order, **more)
        if at_confirm and c.ok(f"{what}: Vorschau", out.preview, out):
            between()
            before, mails = prints(), sent()
            out = self.confirm(person, out)
        codes = (code,) if isinstance(code, str) else code
        c.eq(f"{what}: Ablehnung", (out.code != 0, out.refusal in codes, out.refusal), (True, True, out.refusal)) or c.bad[-1].update(erlaubt=codes, ausgabe=repr(out))
        for word in words:
            c.ok(f"{what}: Meldung nennt „{word}“", word in out.said, out.said)
        c.ok(f"{what}: spricht von einem Teil", not any(x in out.said + out.out for x in ("Teil wurde", "teilweise", "früherer Schritt")), out.said)
        after = prints()
        c.eq(f"{what}: geschrieben", [k for k in after if after[k] != before.get(k)], [])
        c.eq(f"{what}: verschickt", sent(), mails)
        return out


def rid() -> str:
    return str(uuid.uuid4())


def _leaves(x: Any) -> int:
    return sum(map(_leaves, x.values() if isinstance(x, dict) else x)) if isinstance(x, (dict, list)) and x else 1


def _other(shown: Any, there: Any, path: str = "") -> list[str]:
    """Every value the command shows that is not the service's value at this place."""
    if isinstance(shown, dict) and isinstance(there, dict):
        return [x for k in shown for x in (_other(shown[k], there[k], f"{path}.{k}") if k in there else [f"{path}.{k}: nicht vom Dienst"])]
    if isinstance(shown, list) and isinstance(there, list) and len(shown) == len(there):
        return [x for at, (a, b) in enumerate(zip(shown, there)) for x in _other(a, b, f"{path}[{at}]")]
    return [] if shown == there and type(shown) is type(there) else [f"{path}: {str(shown)[:80]} statt {str(there)[:80]}"]


def _missing(shown: Any, there: Any, path: str = "") -> set[str]:
    if isinstance(shown, dict) and isinstance(there, dict):
        return {f"{path}.{k}".lstrip(".") for k in there if k not in shown} | {x for k in there if k in shown for x in _missing(shown[k], there[k], f"{path}.{k}")}
    if isinstance(shown, list) and isinstance(there, list):
        return {x for a, b in zip(shown, there) for x in _missing(a, b, path + "[]")}
    return set()
