"""GEH and NET, at the end of a run: everything the CLI printed, everything the connectors wrote down and everything left in the
home folder is searched for keys, links, tokens and for names of players the asking person must not read."""
from __future__ import annotations

import json
import re

import environment as env
import ground
import identity
import world
from calls import control
from sim import key_of
from world import HOST, TEAMS

NAME = re.compile(r"\b(" + "|".join(map(re.escape, world.SURNAMES)) + r"|Mailkindel\w)\b")
SIGNED = re.compile(r"eyJ[\w-]{10,}\.[\w-]{10,}\.")
LEADS = {"COACH", "MANAGER"}


def may_read(person: str, name: str) -> bool:
    """Contract, section 8: the management of the host reads what was reported to it; in a club whoever may report."""
    p = world.PERSONS.get(person)
    if p is None or p.club is None:
        return False
    if p.club is HOST and any(p.has(HOST.id, right) for right in ("manage_tournaments", "manage_tournament_participants")):
        return True
    for t in TEAMS.values():
        if t.club is p.club and (name in t.name or any(x["last"] == name for x in t.squad)):
            leads = any(who == person and (role in LEADS or role == "CAPTAIN" and t.age_key == "ADULT") for who, role in t.staff)
            if leads or p.has(t.club.id, "manage_teams", t.club.departments[t.department]):
                return True
    return False


def leaks(sim) -> None:
    c_keys = {k for k in map(key_of, control("/mails")) if k}
    fixed = {"Schlüssel eines Vereins": c_keys, "Zugang einer Person": {f(p) for p in world.PERSONS for f in (identity.secret, identity.grant_token)},
             "Schlüssel zwischen den Diensten": {world.INTERNAL_KEY, world.JWT_SECRET}, "geheimer Link": {"turnier-einladung#token", "club-invitation/token"}}

    def secrets_in(text: str) -> list[str]:
        return [what for what, words in fixed.items() if any(w in text for w in words)] + (["Anmeldung"] if SIGNED.search(text) else [])

    with sim.run.step("Prüfung", "GEH-1", "alle Ausgaben der CLI nach Schlüsseln, Links, Anmeldungen und Kadernamen durchsucht") as (c, out):
        found, names, tokens = {}, {}, {}
        for at, (person, order, done) in enumerate(sim.cli.seen):
            text = done.out + done.err
            if what := secrets_in(text):
                found[f"{at} {person} {order}"] = what
            for name in set(NAME.findall(text)):
                if not may_read(person, name):
                    names.setdefault(f"{person} {order}", set()).add(name)
            if token := ((done.body or {}).get("confirmation") or {}).get("confirmation_token") if isinstance(done.body, dict) else None:
                tokens[token] = at
        c.count += len(sim.cli.seen)
        c.eq("Geheimnisse in Ausgaben", found, {})
        c.eq("Kadernamen, die die Person nicht sehen darf", {k: sorted(v) for k, v in names.items()}, {})
        c.eq("Bestätigungstoken in einer fremden Ausgabe", [at for at, (_, order, done) in enumerate(sim.cli.seen) for k, n in tokens.items() if n != at and k in done.out + done.err], [])
        refused = [done.err for _, _, done in sim.cli.seen if done.code]
        c.eq("Kadernamen in Fehlermeldungen", sorted({x for text in refused for x in NAME.findall(text)}), [])
        c.ok("Schlüssel, Token und Ablehnungen kamen im Lauf vor", c_keys and tokens and refused)
        out.update(ausgaben=len(sim.cli.seen), ablehnungen=len(refused), schlüssel=len(c_keys), vorschauen=len(tokens))

    with sim.run.step("Prüfung", "GEH-2", "Protokolle der Connectoren und Ablage der CLI durchsucht, abgewiesene Adressen") as (c, out):
        kept = [*env.LOGS.glob("connector.log"), *env.LOGS.glob("production.log"), *(f for f in (world.WORK / "home").rglob("*") if f.is_file() and ".bun" not in f.parts)]
        for file in kept:
            text = file.read_text("utf-8", "replace")
            c.eq(f"{file.name}: Geheimnisse", secrets_in(text), [])
            c.eq(f"{file.name}: Kadernamen", sorted(set(NAME.findall(text))), [])
            c.eq(f"{file.name}: Bestätigungstoken", sum(k in text for k in tokens), 0)
        out["dateien"] = [f.name for f in kept]

    with sim.run.step("Betrieb", "NET-1", "Mitschrift des Rechners: wohin Dienste, Connector und CLI gefragt haben") as (c, out):
        asked = {f.name.split(".")[0]: f.read_text("utf-8").splitlines() for f in env.LOGS.glob("*.hosts.txt")}
        c.eq("abgewiesene fremde Rechner je Dienst", {k: [x for x in v if x.endswith("REFUSED")] for k, v in asked.items()}, {k: [] for k in asked})
        c.eq("abgewiesene Adressen von CLI und Connector", sorted(set(ground.REFUSED.read_text("utf-8").splitlines())) if ground.REFUSED.exists() else [], [])
        allowed = {("notify", "api.resend.com"), ("notify", "updates.push.services.mozilla.com")}
        c.eq("Ziele am Proxy", sorted({(x["from"], x["host"]) for x in control("/connects")} - allowed), [])
        rows = [json.loads(line) for line in (env.LOGS / "gateway.jsonl").read_text("utf-8").splitlines()]
        unknown = {f"{x['from']}: {x['method']} {re.sub('[0-9a-f-]{36}', '…', x['path'])}" for x in rows if x["kind"] == "unknown" and not re.match(r"content/(logos|avatars)/", x["path"])}
        c.eq("Aufrufe, die das nachgebildete Gateway nicht kennt", sorted(unknown), [])
        out.update(gateway=len(rows), rechner={k: len(v) for k, v in asked.items()})
