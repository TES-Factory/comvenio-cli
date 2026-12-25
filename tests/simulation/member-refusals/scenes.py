"""The scenes: Vera of club A names entries of club B and entries that do not exist. Expected values stand in erwartung.json
("werte"), taken from the rules of the member-service."""
from __future__ import annotations

import re

import cli as commands
import ground
import world
from cli import ID, Cli, one, state
from protocol import Run
from world import DEPARTMENT, FAMILY, MEMBER, OBJECT, PROVIDER, STATUS, TEAM, UNKNOWN

W = ground.EXPECT["werte"]
commands.ACTION.update({name: name for name in ground.EXPECT["namen"]})  # the numbers of cai.team and cai.member overlap here
CREATE, PATCH, PLAYER, PLACE = "cai.team.03.create", "cai.team.04.update", "cai.team.06.member_list_add_update_remove", "cai.team.07.resource_list_add_update_remove"
MEMBER_ADD, FAMILY_ADD = "cai.member.03.add", "cai.member.09.family_add"
HIDDEN = ("Fremd", "fremd", world.B)

team = lambda department, **more: {"team": {"name": "Neue", "sport_type": "TENNIS", "department_id": department, **more}}  # noqa: E731
place = lambda which: {"operation": "add", "team_id": TEAM, "object_id": which}  # noqa: E731
person = lambda **more: {"member": {"first_name": "Nora", "last_name": "Neu", **more}}  # noqa: E731

ORDERS = {
    "GRUND-1": [
        ("Mannschaft in fremder Abteilung", CREATE, team(DEPARTMENT["fremd_tennis"])),
        ("Mannschaft in unbekannter Abteilung", CREATE, team(UNKNOWN)),
        ("Mannschaft in fremde Abteilung schieben", PATCH, {"team_id": TEAM, "changes": {"department_id": DEPARTMENT["fremd_tennis"]}}),
        ("Mannschaft mit fremdem Anbieter", CREATE, team(DEPARTMENT["tennis"], external_provider_id=PROVIDER)),
        ("fremder Platz", PLACE, place(OBJECT["fremd_platz"])),
        ("unbekannter Platz", PLACE, place(UNKNOWN)),
        ("fremde Person in der Mannschaft", PLAYER, {"operation": "add", "team_id": TEAM, "member_id": MEMBER["fritz"], "role": "PLAYER"}),
    ],
    "GRUND-2": [
        ("Mitglied in fremder Familie", MEMBER_ADD, person(family_id=FAMILY["fremd"])),
        ("Mitglied in unbekannter Familie", MEMBER_ADD, person(family_id=UNKNOWN)),
        ("Mitglied mit fremdem Status", MEMBER_ADD, person(membership_status_id=STATUS["fremd"])),
        ("Familie mit fremder verantwortlicher Person", FAMILY_ADD, {"family": {"name": "Neu", "responsible_member_id": MEMBER["fritz"]}}),
    ],
}


def read(out: commands.Out) -> str:
    """The refusal with its reason."""
    return " ".join(x for x in (out.said, out.refusal[1] and f"Grund: {out.refusal[1]}") if x)


class Scenes:
    def __init__(self, run: Run, cli: Cli):
        self.run, self.cli = run, cli

    def reasons(self) -> None:
        for subject, orders in ORDERS.items():
            for what, action, order in orders:
                with self.run.step("vera", subject, what) as (c, out):
                    # What asks for a confirmation first is refused when it is confirmed.
                    confirmed = action.startswith("cai.team.")
                    code, reason = W[subject]["gruende"][what]
                    got = self.cli.refused(c, "vera", action, order, code, reason, between=(lambda: None) if confirmed else None, what=what)
                    c.eq("verrät den anderen Verein", [x for x in HIDDEN if x in got.out + got.err], [])
                    out["gelesen"] = read(got)
        with self.run.step("vera", "GRUND-1", "fremder Platz, Ausgabe für Menschen ohne --json") as (c, out):
            shown = self.cli.call("vera", PLACE, place(OBJECT["fremd_platz"]))
            asked = shown.body["confirmation"]
            got = self.cli("vera", "action", "confirm", "--preview-id", asked["preview_id"], f"--confirmation-token={asked['confirmation_token']}", "--idempotency-key", asked["idempotency_key"])
            c.ok("nennt den Grund", got.code != 0 and W["GRUND-1"]["gruende"]["fremder Platz"][1] in got.err, got)
            out["gelesen"] = got.err

    def own(self) -> None:
        with self.run.step("vera", "EIGEN-1", "dieselben Aufträge mit Einträgen des eigenen Vereins") as (c, out):
            for action, order in ((CREATE, team(DEPARTMENT["tennis"])), (PLACE, place(OBJECT["platz_1"])),
                                  (PLAYER, {"operation": "add", "team_id": TEAM, "member_id": MEMBER["mia"], "role": "PLAYER"})):
                self.cli.order(c, "vera", action, order)
            self.cli.write(c, "vera", MEMBER_ADD, person(family_id=FAMILY["moser"], membership_status_id=STATUS["aktiv"]))
            there = {"Mannschaften": one("select count(*) n from teams where club_id = %s", world.A)["n"],
                     "Plätze der Mannschaft": one("select count(*) n from team_resource_priorities where team_id = %s and object_id = %s", TEAM, OBJECT["platz_1"])["n"],
                     "Spielerinnen": one("select count(*) n from team_members where team_id = %s", TEAM)["n"],
                     "Nora in Familie Moser": one("select count(*) n from members where first_name = 'Nora' and family_id = %s", FAMILY["moser"])["n"]}
            c.eq("gespeichert", there, W["EIGEN-1"]["gespeichert"])
            out.update(there)

    def summary(self, refused: str, hosts: str) -> None:
        with self.run.step("alle", "TEXT-1", "Alle Ablehnungen als Text gelesen") as (c, out):
            texts = sorted({read(o) for _, _, o in self.cli.seen if o.said})
            for text in texts:
                c.eq(f"Kennung oder englische Wörter in „{text[:120]}“", (bool(ID.search(text)), re.findall(r"\b[A-Za-z]+_[A-Za-z_]+\b|\b(?:not|the|must|invalid|failed|undefined|null)\b", text)), (False, []))
            out["texte"] = texts
        with self.run.step("alle", "NETZ-1", "Wohin CLI, Connector und Dienst gefragt haben") as (c, out):
            c.eq("Adressen außerhalb", sorted(set(refused.splitlines())), [])
            c.eq("Rechner außerhalb", [x for x in hosts.splitlines() if "REFUSED" in x], [])
            c.eq("Fragen, die es hier nicht gibt", sorted(set(state()["unknown"])), [])


ORDER = ("reasons", "own")
