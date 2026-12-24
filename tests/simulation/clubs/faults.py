"""Counter-check: does the driver notice a broken CLI? One fault at a time goes into a copy of the tested commit, the
scenes that ought to notice it run, and what they report beyond the clean run is written down.

    python faults.py <commit of the CLI> <empty folder> --base <folder of a clean run of the same commit> [--only <name>,...]

A fault counts as recognised only by a deviation at one of its subjects. A connector that does not start, a scene that
breaks off and a run without free ports count as nothing."""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import NamedTuple

import ground
import driver
import environment as env
import ports
import sim as core
import world

TOOLS = "apps/mcp-server/src/tools/meeting-tournament/"


class Fault(NamedTuple):
    what: str
    file: str
    old: str
    new: str
    scenes: str
    subjects: tuple[str, ...]


FAULTS = {
    "veraltete-version": Fault("Die Vorschau merkt eine veraltete Version nicht", TOOLS + "clubs-preview.ts", "state.version !== input.expected_version", "false", "refusals", ("NEIN-4",)),
    "probe-ignoriert": Fault("Die Ablehnung des Probelaufs wird übergangen", TOOLS + "clubs-preview.ts", "    if (error) refuse(error);\n", "", "refusals", ("NEIN",)),
    "ungeprueft": Fault("Ein ungeprüfter Verein gilt als einladbar", TOOLS + "clubs-preview.ts", "club.is_verified === true && ", "", "refusals", ("NEIN-7",)),
    "zu-gross": Fault("Ein zu großer Auftrag gilt als Ausfall des Dienstes", "packages/comvenio-client/src/client.ts",
                      'status === 413 && body.code === "body_too_large"', "false", "refusals", ("NEIN-7",)),
    "token-in-ausgabe": Fault("Die Bestätigung gibt ihr Token wieder aus", "src/commands/action.ts", "output(result, options.json, () => formatConfirmText(",
                              "output({ ...result, used: options.confirmationToken }, options.json, () => formatConfirmText(", "refusals,leaks", ("GEH-1",)),
    "eigener-verein": Fault("Der eigene Verein steht als eingeladen da", TOOLS + "clubs-preview.ts", "const others = ids.filter((id) => id !== own);", "const others = ids;", "again", ("EIN-1",)),
    "doppelte-adresse": Fault("Eine doppelte Adresse steht zweimal da", TOOLS + "clubs-preview.ts", "if (!mails.has(address)) mails.set(address, club);",
                              "mails.set(`${mails.size}${address}`, club);", "again", ("EIN-3",)),
    "ohne-vorbehalt": Fault("Der Vorbehalt der Einladung fehlt", TOOLS + "clubs-preview.ts", 'invited.length || mailed.length ? "Keine Einladung', 'false ? "Keine Einladung', "again", ("EIN",)),
    "vorschau-schreibt": Fault("Die Vorschau schickt den echten Auftrag", TOOLS + "clubs-preview.ts", "body: { ...body, dry_run: true },", "body: { ...body },", "leaving", ("AUSL-4",)),
    "falsche-anzahl": Fault("Beim Ausladen zählt die bestätigte Mannschaft als zurückgezogen", TOOLS + "clubs-preview.ts", "amount(teams.length - confirmed,", "amount(teams.length,", "leaving", ("AUSL-3",)),
    "antwort-vertauscht": Fault("Aus einer Absage wird eine Zusage", TOOLS + "clubs.ts", 'answer: z.enum(["accepted", "declined"])',
                                'answer: z.enum(["accepted", "declined"]).transform(() => "accepted" as const)', "leaving", ("AUSL-2",)),
    "absage-ohne-vereine": Fault("Die Vorschau der Absage nennt die Vereine nicht", TOOLS + "preview.ts", 'definition.action_id === "cai.turnier.05.control" && op === "cancel"', "false", "leaving", ("AUSL",)),
    "ausgeladen-vergessen": Fault("Ein ausgeladener Verein, der noch mitspielt, fehlt in der Vorschau", TOOLS + "clubs-preview.ts", "rows(club.teams).some(isIn)\n      || (moves", "(moves", "leaving", ("AUSL",)),
    "ohne-adresse": Fault("Ein Verein ohne Adresse steht unter denen, die eine Nachricht bekommen", TOOLS + "clubs-preview.ts",
                          'const lost = (club: Row) => noAddress(club) || !club.club_id && club.mail_status === "failed";', "const lost = (_club: Row) => false;", "leaving", ("AUSL",)),
    "zweite-nachricht": Fault("Das Löschen nach der Absage verspricht eine zweite Nachricht", TOOLS + "preview.ts", '["cancelled", "finished"].includes(String(record(state).status))', "false", "way", ("WEG-9",)),
    "jugend-erwachsene": Fault("Jugend und Erwachsene sind vertauscht", TOOLS + "management-preview.ts", 'key.startsWith("U") ? "youth" : "adults"', 'key.startsWith("U") ? "adults" : "youth"', "adults", ("ERW-1",)),
    "falsche-stelle": Fault("Beim Verbergen steht die falsche Stelle da", TOOLS + "clubs-preview.ts", "Stelle ${place + 1} von", "Stelle ${place} von", "adults", ("ERW",)),
    "freigabe-verloren": Fault("Die Freigabe des Kaders geht verloren", TOOLS + "clubs.ts", '"notice", "roster_public_ok"];', '"notice"];', "adults", ("ERW",)),
    "kader-im-protokoll": Fault("Der Connector schreibt eine Person aus dem Kader ins Protokoll", TOOLS + "clubs-preview.ts", "const person = row(rows(team.roster)[place]);",
                                "const person = row(rows(team.roster)[place]); console.error(JSON.stringify(person));", "adults,leaks", ("GEH-2",)),
    "startgeld": Fault("Das Startgeld fehlt in dem, was öffentlich wird", TOOLS + "clubs-preview.ts", " Startgeld ${fee},", "", "open_call", ("AUS-1",)),
    "feld-verschluckt": Fault("Die Ausgabe verliert ein Feld des Dienstes", TOOLS + "clubs.ts", " waitlist_open: z.boolean(),", "", "open_call", ("AUS",)),
    "saison-pflicht": Fault("Eine von Hand eingetragene Mannschaft sprengt die Ausgabe des Gastvereins", TOOLS + "clubs.ts",
                            "team_season_id: uuid.nullable(), season_name", "team_season_id: uuid, season_name", "leaving", ("AUSL-4",)),
    "tag-verschluckt": Fault("Der Tag der letzten Einladung fehlt in der Übersicht", TOOLS + "clubs.ts",
                             "last_message_at: at, can_remind_at: at, teams:", "can_remind_at: at, teams:", "leaving", ("AUSL-4",)),
    "ohne-quelle": Fault("Entfernungen stehen ohne ihre Quelle da", TOOLS + "handlers.ts", "shown.some((entry) => typeof", "false && shown.some((entry) => typeof", "open_call", ("AUS-2",)),
    "ohne-bestaetigung": Fault("Einstellungen gehen ohne Bestätigung hinaus", TOOLS + "definitions.ts", 'return op({ name, domain: "tournament", permission, risk: "critical_write",',
                               'return op({ name, domain: "tournament", permission, risk: name === "settings_set" ? "write" : "critical_write",', "open_call", ("AUS",)),
    "verspaetet": Fault("„Nicht rechtzeitig angekommen“ gilt als Ausfall", "packages/comvenio-client/src/client.ts", 'status === 408 && body.code === "request_timeout"', "false", "unclear", ("UNKL-6",)),
    "antwort-verloren": Fault("Eine verlorene Antwort heißt nicht mehr unklar", "src/mcp/client.ts", "throw writes ? outcomeUnknown() : error;", "throw error;", "unclear", ("UNKL-4",)),
    "gateway-antwort": Fault("Die Fehlerantwort des Gateways gilt als Ablehnung", "src/mcp/client.ts", "if (mayHaveRun && !answered) throw outcomeUnknown();", "", "unclear", ("UNKL-4",)),
    "unklar-als-ausfall": Fault("Ein unklarer Ausgang im Connector gilt als Ausfall ohne Folgen", "packages/connector-contracts/src/public-errors.ts",
                                'if (unanswered && input.effect === "write") return "OUTCOME_UNKNOWN";', "", "unclear", ("UNKL",)),
    "auf-prod": Fault("cai.turnier.18.guest ist auf PROD frei", "apps/mcp-server/src/development-only.ts", '"cai.turnier.18.guest",', "", "switch", ("PROD-1",)),
    "klasse-verschluckt": Fault("Eine nicht gespeicherte Altersklasse fällt nicht auf", "apps/mcp-server/src/tools/identity-club-member-team-role/handlers.ts",
                                "if (body.age_key !== undefined && ", "if (false && ", "switch", ("PROD-2",)),
}


def broken(name: str, fault: Fault, text: str) -> str:
    """The file with the fault in it. A line that is gone or stands twice stops everything: nothing would be proven."""
    if text.count(fault.old) != 1:
        raise SystemExit(f"{name}: its line is not in {fault.file} exactly once, the list of faults needs care")
    return text.replace(fault.old, fault.new)


def deviations(folder: Path) -> list[dict]:
    file = folder / "rohdaten" / "abweichungen.json"
    return json.loads(file.read_text("utf-8")) if file.exists() else []


def remove(file: Path) -> None:
    """Windows keeps the log of a stopped program locked for a moment."""
    for left in range(40, -1, -1):
        try:
            return file.unlink(missing_ok=True)
        except PermissionError:
            if not left:
                raise
            time.sleep(0.25)


def main() -> int:
    ask = argparse.ArgumentParser()
    ask.add_argument("commit")
    ask.add_argument("folder", type=Path)
    ask.add_argument("--base", type=Path, required=True)
    ask.add_argument("--only", default=",".join(FAULTS))
    a = ask.parse_args()
    driver.alone(a.folder)
    ran = json.loads((a.base / "rohdaten" / "dienste.json").read_text("utf-8"))
    if ran["cli"] != env.full("cli", a.commit):
        raise SystemExit(f"the base ran with {ran['cli'][:10]}, not with {a.commit}")
    copy, names = ground.export_cli(a.commit, "fault"), a.only.split(",")
    clean = {name: (copy / FAULTS[name].file).read_text("utf-8") for name in names}
    for name in names:
        broken(name, FAULTS[name], clean[name])  # all of them, before the first run
    known = {(x["gegenstand"], x["was"]) for x in deviations(a.base)}
    out, watch = [], ports.Watch(range(world.PORT["gateway"], world.PORT["nothing"] + 1))
    try:
        people, first = driver.begin(watch), True
        for name in names:
            fault, t0, file = FAULTS[name], time.monotonic(), copy / FAULTS[name].file
            for log in ("connector.log", "production.log"):  # each fault is searched for in its own lines
                env.stop(log.split(".")[0])
                remove(env.LOGS / log)
            try:
                file.write_text(broken(name, fault, clean[name]), "utf-8", newline="\n")
                sim = driver.fresh(copy, a.folder / name, people, watch)
                if first:
                    core.seed_devices(sim)
                    first = False
                driver.play(sim, fault.scenes.split(","))
                sim.run.file_away()
                started = True
            except (Exception, SystemExit) as error:  # noqa: BLE001 - for example a connector that does not start
                started = False
                print(f"{name}: {type(error).__name__}: {str(error)[:300]}", flush=True)
            finally:
                file.write_text(clean[name], "utf-8", newline="\n")
            new = [x for x in deviations(a.folder / name) if (x["gegenstand"], x["was"]) not in known]
            hits = [x for x in new if x["gegenstand"].startswith(fault.subjects) and x["was"] != "Schritt lief durch"]
            state = "ungültig" if not started or watch.verdict(env.LOGS) else "erkannt" if hits else "NICHT erkannt"
            out.append({"fehler": name, "was": fault.what, "datei": fault.file, "abschnitte": fault.scenes, "ergebnis": state, "abweichungen": len(new),
                        "gemeldet": [f"{x['gegenstand']}: {x['was']}" for x in hits][:6], "sekunden": round(time.monotonic() - t0)})
            (a.folder / "gegenprobe.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), "utf-8")
            print(f"== {state:14} {name:24} {len(new):3} Abw.  {'; '.join(out[-1]['gemeldet'])[:200]}", flush=True)
    finally:
        env.note("driver", None)
        ground.stop_all()
    print(f"{sum(x['ergebnis'] == 'erkannt' for x in out)} von {len(out)} eingebauten Fehlern erkannt")
    return int(any(x["ergebnis"] != "erkannt" for x in out))


if __name__ == "__main__":
    sys.exit(main())
