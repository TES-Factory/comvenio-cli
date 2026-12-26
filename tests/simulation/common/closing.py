"""What every simulation asks at the end, over all commands: each action once, every text read, no address outside."""
from __future__ import annotations

import re

from cli import ID, Cli, state
from protocol import Run


def everything(run: Run, cli: Cli, want: dict, refused: str, hosts: str, *, words: str, keys: tuple[str, ...] = ()) -> None:
    """`words`: more English words no sentence may carry; `keys`: field names a hint may name."""
    with run.step("alle", "ALLE-1", "Jede Aktion mindestens einmal erfolgreich") as (c, out):
        all_, done = want["ALLE-1"], {}
        for _, order, o in cli.seen:
            if o.code == 0 and isinstance(o.body, dict):
                key = "vorschau" if o.preview else "ausgeführt"
                action = o.body.get("action_id") or order.split(" ")[2]
                action = int(action.split(".")[2]) if action.startswith("cai.member.") else action
                done.setdefault(action, set()).add(key)
        c.eq("erfolgreich", sorted((a for a, how in done.items() if "ausgeführt" in how), key=str), sorted(all_["mit_bestaetigung"] + all_["ohne_bestaetigung"] + all_["lesend"], key=str))
        c.eq("mit Bestätigung", sorted((a for a, how in done.items() if "vorschau" in how), key=str), sorted(all_["mit_bestaetigung"], key=str))
    with run.step("alle", "TEXT-1", "Alle Vorschauen, Ablehnungen und Hinweise als Text gelesen") as (c, out):
        foreign = re.compile(rf"\b[a-z]+_[a-z_]+\b|\b(?:the|not found|missing|permission|member|must|failed|invalid|error|undefined|null|none|{words})\b", re.I)
        texts = {}
        for _, _, o in cli.seen:
            for kind, text in (("vorschau", o.preview), ("ablehnung", o.said), ("hinweis", (o.result or {}).get("next_step") if isinstance(o.result, dict) else None)):
                if text:
                    texts.setdefault((kind, text), o)
        named = "|".join([r"cai\.member\.\d+\.\w+", *(rf"\b{key}\b" for key in keys)])
        for kind, text in texts:
            plain = re.sub(named if kind == "hinweis" else r"cai\.member\.\d+\.\w+", "", text)
            c.eq(f"{kind}: Kennung oder fremde Wörter in „{text[:160]}“", (bool(ID.search(plain)), foreign.findall(plain)), (False, []))
            c.ok(f"{kind}: ganzer Satz „{text[-60:]}“", text.rstrip()[-1:] in ".!?)“", text)
        out["texte"] = sorted(f"{k}: {t}" for k, t in texts)
    run.keep("rohdaten", "texte.txt", "\n".join(sorted(f"{k}: {t}" for k, t in texts)) + "\n")
    with run.step("alle", "NETZ-1", "Wohin CLI, Connector und Dienst gefragt haben") as (c, out):
        c.eq("Adressen außerhalb", sorted(set(refused.splitlines())), [])
        c.eq("Rechner außerhalb", [x for x in hosts.splitlines() if "REFUSED" in x], [])
        c.eq("Fragen, die es hier nicht gibt", sorted(set(state()["unknown"])), [])
        out["orte"] = sorted({x.split(" ")[1].split(":")[0] for x in hosts.splitlines()})
