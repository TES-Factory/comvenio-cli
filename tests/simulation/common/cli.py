"""One command of the comvenio CLI per order: a real process, signed in as an invented person. `preview` and `refused` also
compare a checksum of every table and what was sent, before and after."""
from __future__ import annotations

import json
import re
import subprocess
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable, Optional

import psycopg2
import psycopg2.extras

import world
from protocol import Check

ACTION = {int(a.split(".")[2]): a for a in json.loads((world.HERE / "erwartung.json").read_text("utf-8"))["aktionen"]}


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
    def shown(self) -> dict:
        """The preview as the confirmation shows it."""
        return self.body["data"]["preview"] if isinstance(self.body, dict) and self.body.get("widget") == "confirmation" else {}

    @property
    def preview(self) -> Optional[str]:
        return self.shown.get("safe_summary")

    @property
    def result(self) -> Any:
        return self.body.get("result") if isinstance(self.body, dict) else None

    @property
    def said(self) -> str:
        """The refusal as a person reads it."""
        e = self.error or {}
        return " ".join(str(e[k]) for k in ("message", "cause", "hint") if e.get(k))

    @property
    def refusal(self) -> tuple:
        return (self.error or {}).get("code"), (self.error or {}).get("detail")

    def __repr__(self) -> str:
        return f"exit {self.code}: {(self.err or self.out)[:900]}"


def rows(query: str, *values) -> list[dict]:
    with psycopg2.connect(world.DATABASE) as db, db.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cursor:
        cursor.execute(query, values)
        return [dict(r) for r in cursor.fetchall()] if cursor.description else []


def one(query: str, *values) -> dict:
    return (rows(query, *values) or [{}])[0]


def prints() -> dict[str, str]:
    """A checksum per table."""
    names = [r["name"] for r in rows("select relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where relkind = 'r' and nspname = 'public'")]
    asked = ", ".join(f"(select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from \"{n}\" x) as \"{n}\"" for n in names)
    return one(f"select {asked}")


def state(**sets) -> dict:
    """The played side: what was sent, files, jobs; with arguments it sets a part first."""
    body = json.dumps(sets).encode() if sets else None
    with urllib.request.urlopen(urllib.request.Request(f"{world.PLAYED}/__sim/state", body, {"Content-Type": "application/json"}), timeout=30) as got:
        return json.load(got)


def outside() -> tuple:
    """What a refused or only previewed order must leave as it is, beside the database."""
    now = state()
    return len(now["sent"]), len(now["jobs"]), now["held"]


class Cli:
    def __init__(self, bun: Callable):
        self.bun = bun
        self.seen: list[tuple[str, str, Out]] = []  # (person, order, output) for the search at the end
        self.log = world.LOGS / "connector.jsonl"

    def __call__(self, person: str, *args: str) -> Out:
        t0 = time.monotonic()
        command, env = self.bun("cli", "src/index.ts", *args, COMVENIO_CLI_PROFILE=person)
        done = subprocess.run(command, env=env, cwd=str(world.WORK), stdin=subprocess.DEVNULL, capture_output=True, timeout=240, encoding="utf-8", errors="replace",
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        out = Out(done, time.monotonic() - t0)
        self.seen.append((person, " ".join(args[:3]), out))
        return out

    def call(self, person: str, action: int, order: dict, *, key: str = "") -> Out:
        """`action call`; an order too long for a command line goes through a file."""
        text = json.dumps(order, ensure_ascii=False)  # the club comes from the sign-in, never from the order
        if len(text) > 8000:
            (world.WORK / "order.json").write_text(text, "utf-8")
            text = f"@{world.WORK / 'order.json'}"
        return self(person, "action", "call", ACTION.get(action, action), "--input", text, *(("--idempotency-key", key) if key else ()), "--json")

    def confirm(self, person: str, preview: Out) -> Out:
        c = preview.body["confirmation"]
        return self(person, "action", "confirm", "--preview-id", c["preview_id"], f"--confirmation-token={c['confirmation_token']}", "--idempotency-key", c["idempotency_key"], "--json")

    # ---- what the connector asked the services

    def place(self) -> int:
        return self.log.stat().st_size if self.log.exists() else 0

    def asked(self, since: int) -> list[dict]:
        with self.log.open("rb") as file:
            file.seek(since)
            return [json.loads(line) for line in file.read().decode("utf-8").splitlines()]

    @staticmethod
    def writes(calls: list[dict]) -> list[str]:
        """Every order that is more than reading; computing the due honors, searching a duplicate and the preview of an import store nothing."""
        return [f"{x['method']} {x['path']}" for x in calls if x["method"] != "GET" and not x["path"].endswith(("/honors/compute-due", "/match-candidates"))
                and not (x["path"].endswith("/members/import/bulk") and x["body"].get("preview") is True)]

    # ---- the three ways an order goes

    def read(self, c: Check, person: str, action: int, order: dict, **more) -> Any:
        out = self.call(person, action, order, **more)
        return out.result if c.ok(f"cai.member.{action} gelesen", out.code == 0 and out.result is not None, out) else {}

    def preview(self, c: Check, person: str, action: int, order: dict, says: tuple = (), count: Optional[tuple] = None, **more) -> Out:
        """A preview: its words and its number, and that it stored and sent nothing."""
        before, sent, since = prints(), outside(), self.place()
        out = self.call(person, action, order, **more)
        if not c.ok(f"cai.member.{action}: Vorschau", out.preview, out):
            return out
        c.eq("vor der Bestätigung geändert", changed(before), [])
        c.eq("vor der Bestätigung verschickt, erzeugt oder gestartet", outside(), sent)
        c.eq("vor der Bestätigung schreibend gefragt", self.writes(self.asked(since)), [])
        for word in says:
            c.ok(f"Vorschau nennt „{word}“", word in out.preview, out.preview)
        if count:
            impact = out.shown.get("impact") or {}
            c.eq("Zahl und Art in der Vorschau", {k: v for k, v in impact.items() if v and k not in ("affected_total", "summary")}, {count[0]: count[1]})
        return out

    def order(self, c: Check, person: str, action: int, order: dict, says: tuple = (), count: Optional[tuple] = None, *, between: Callable = lambda: None, **more) -> Any:
        """Preview and confirmation; the answer of the confirmed order."""
        shown = self.preview(c, person, action, order, says, count, **more)
        if not shown.preview:
            return {}
        between()
        done = self.confirm(person, shown)
        self.last = shown, done
        return done.result if c.ok(f"cai.member.{action} ausgeführt", done.code == 0 and done.result is not None, done) else {}

    def write(self, c: Check, person: str, action: int, order: dict, **more) -> Any:
        """A change that can be taken back runs without a confirmation, as every such action of the CLI."""
        out = self.call(person, action, order, **more)
        return out.result if c.ok(f"cai.member.{action} ausgeführt", out.code == 0 and out.result is not None, out) else {}

    def refused(self, c: Check, person: str, action: int, order: dict, code: str, reason: Optional[str] = None, *, between: Optional[Callable] = None, what: str = "", **more) -> Out:
        """The order ends with this refusal; nothing is stored or sent. With `between` the preview still works, then
        something changes, and the confirmation is refused."""
        what = what or f"cai.member.{action}"
        before, sent = prints(), outside()
        out = self.call(person, action, order, **more)
        if between and c.ok(f"{what}: Vorschau", out.preview, out):
            between()
            before, sent = prints(), outside()
            out = self.confirm(person, out)
        c.eq(f"{what}: Ablehnung", (out.code != 0, out.refusal[0]), (True, code)) or c.bad[-1].update(ausgabe=repr(out))
        if reason:
            c.eq(f"{what}: Grund", out.refusal[1], reason)
        c.eq(f"{what}: geändert", changed(before), [])
        c.eq(f"{what}: verschickt, erzeugt oder gestartet", outside(), sent)
        return out

    def all_refused(self, c: Check, person: str, orders: list[tuple[str, int, dict]], codes: list[str], hidden: tuple = ()) -> dict:
        """Many orders at once, none of which may do anything; compared before the first and after the last. Where the
        service decides on the write itself, a preview stands before the refusal: then the confirmation is what counts."""
        before, sent = prints(), outside()

        def refused(order: tuple) -> list:
            first = self.call(person, order[1], order[2])
            return [first, self.confirm(person, first)] if first.preview else [first]

        with ThreadPoolExecutor(4) as pool:
            tries = list(pool.map(refused, orders))
        said = {}
        for (what, action, _), tried in zip(orders, tries):
            out = tried[-1]
            c.eq(f"{action} {what}: Ablehnung", (out.code != 0, out.refusal[0] in codes), (True, True)) or c.bad[-1].update(ausgabe=repr(out))
            c.eq(f"{action} {what}: verrät", [x for x in hidden if any(x in o.out + o.err for o in tried)], [])
            said[f"{action} {what}"] = " ".join(str(x) for x in out.refusal if x)
        c.eq("Datenbank geändert", changed(before), [])
        c.eq("verschickt, erzeugt oder gestartet", outside(), sent)
        return said


def sent_since(at: int) -> list[dict]:
    return state()["sent"][at:]


def sent_now() -> int:
    return len(state()["sent"])


def job_done(at: int, seconds: int = 120) -> dict:
    """The job started last, once it has ended."""
    end = time.monotonic() + seconds
    while True:
        jobs = state()["jobs"][at:]
        if jobs and jobs[-1]["status"] in ("completed", "failed") or time.monotonic() > end:
            return jobs[-1] if jobs else {}
        time.sleep(0.5)


def same(c: Check, what: str, shown: dict, row: dict, *leave: str) -> None:
    """Every field the command shows, against the row."""
    for key, value in shown.items():
        if key in leave or key not in row:
            continue
        there = row[key]
        there = there.isoformat() if hasattr(there, "isoformat") else getattr(there, "value", there)
        there = str(there) if there is not None and not isinstance(there, (bool, int, float, str, list, dict)) else there
        if isinstance(value, str) and value.endswith("Z") and isinstance(there, str):
            value = value[:-1] + "+00:00"
        c.eq(f"{what}: {key}", value, there)


def changed(before: dict) -> list[str]:
    after = prints()
    return [k for k in after if after[k] != before.get(k)]


ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-", re.I)
