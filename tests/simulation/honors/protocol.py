"""Protocol of a run in the form of produkt-simulation (SIM-05, SIM-13, E445)."""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import re
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any

TOKEN = re.compile(r"((?:confirmation_token|access_token|token|secret)[\"']?\s*[=:]\s*[\"']?)([A-Za-z0-9_.-]{20,})")


def mask(text: str) -> str:
    """No key in a filed text, not even an invented one."""
    return TOKEN.sub(r"\1<Schlüssel>", text)


class Check:
    """Counts the compared values and keeps every deviation with what was expected."""

    def __init__(self):
        self.count, self.bad, self.t0 = 0, [], time.monotonic()

    def eq(self, what: str, got: Any, want: Any) -> bool:
        self.count += 1
        if got != want:
            self.bad.append({"was": what, "ist": got, "soll": want})
        return got == want

    def ok(self, what: str, good: Any, got: Any = "") -> bool:
        self.count += 1
        if not good:
            self.bad.append({"was": what, "ist": str(got)[:1200]})
        return bool(good)


class Run:
    def __init__(self, folder: Path):
        self.dir, self.file = folder, folder / "protokoll.jsonl"
        for name in ("sicht", "stand", "rohdaten"):
            (folder / name).mkdir(parents=True, exist_ok=True)
        self.count, self.values, self.bad = 0, 0, []

    @contextmanager
    def step(self, role: str, subject: str, order: str, art: str = "pruefung"):
        """One step. What is put into the dict becomes its output; an error is a deviation, the run goes on."""
        check, out = Check(), {}
        try:
            yield check, out
        except Exception as error:  # noqa: BLE001 - whatever breaks a step is its result
            check.ok("Schritt lief durch", False, f"{type(error).__name__}: {str(error)[:1500]}")
        self.write(role, subject, order, check, out, art)

    def write(self, role: str, subject: str, order: str, check: Check, out: Any, art: str) -> None:
        self.count += 1
        text = out if isinstance(out, str) else json.dumps(out, ensure_ascii=False, default=str)
        if check.bad:
            text = json.dumps({"abweichungen": check.bad}, ensure_ascii=False, default=str) + " | " + text
        text = mask(text)
        line = {"schritt": self.count, "rolle": role, "gegenstand": subject, "zugang": "cli", "art": art,
                "befehl": mask(order), "ende_code": int(bool(check.bad)), "ausgabe": text[:4000],
                "uhr": dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                "dauer_ms": int((time.monotonic() - check.t0) * 1000)}
        if len(text) > 4000:
            line.update(gekuerzt=True, ausgabe_sha256=hashlib.sha256(text.encode()).hexdigest())
        if art == "pruefung":
            line.update(werte_geprueft=check.count, abweichungen=len(check.bad))
            self.values += check.count
        with self.file.open("a", encoding="utf-8", newline="\n") as file:
            file.write(json.dumps(line, ensure_ascii=False) + "\n")
        if check.bad:
            self.bad.append((self.count, subject, order, check.bad))
        print(f"{self.count:3} {subject:8} {order[:92]:92} {check.count:4} Werte  {len(check.bad)} Abw.", flush=True)
        for bad in check.bad[:8]:
            print("      !", mask(json.dumps(bad, ensure_ascii=False, default=str))[:900], flush=True)

    def file_away(self) -> None:
        """At the end: every deviation in full, and per step that has one a finding that is still to be decided."""
        self.keep("rohdaten", "abweichungen.json", [{"schritt": n, "gegenstand": s, "befehl": o, **x} for n, s, o, bad in self.bad for x in bad])
        with (self.dir / "befunde.jsonl").open("a", encoding="utf-8", newline="\n") as file:
            for at, (n, _subject, _order, bad) in enumerate(self.bad, 1):
                said = lambda keys: mask(json.dumps([{k: x.get(k, "trifft zu") for k in keys} for x in bad], ensure_ascii=False, default=str))[:1500]  # noqa: E731
                file.write(json.dumps({"kennung": f"B-{at}", "schritt": n, "art": "data", "schwere": "datenfehler", "beobachtung": said(("was", "ist")),
                                       "erwartung": said(("was", "soll")), "treiber_geprueft": False}, ensure_ascii=False) + "\n")

    def keep(self, folder: str, name: str, data: Any) -> None:
        text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=1, default=str)
        (self.dir / folder / name).write_text(mask(text), "utf-8", newline="\n")
