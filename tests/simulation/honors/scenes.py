"""The scenes. Every one compares what the command says with the database and with what the played side received; the
expected values stand in erwartung.json ("werte"), worked out before the run from the rules of the member-service."""
from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor

import world
from cli import ID, Cli, changed, one, outside, prints, rows, state
from ground import EXPECT
from protocol import Check, Run
from world import A, B, DEPARTMENT, EVENT, FILE, MEMBER, POSITION, USER

W = EXPECT["werte"]
DUE = W["FAELL-1"]["stichtag"]
NOTHING = "00000000-0000-4000-8000-000000000000"


def who(member_id: str) -> str:
    return next(k for k, v in MEMBER.items() if v == member_id)


def title(years: int, step: str) -> str:
    """As create-from-due names an honor."""
    return f"{years} Jahre – {step}"


def honor(member: str, name: str) -> dict:
    return one("select * from member_honors where member_id = %s and title = %s and deleted_at is null", MEMBER[member], name)


def honors(*picked: tuple[str, str]) -> list[str]:
    return [str(honor(*p)["id"]) for p in picked]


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


class Scenes:
    def __init__(self, run: Run, cli: Cli):
        self.run, self.cli = run, cli

    # ------------------------------------------------------------------- chains and rules

    def chains(self) -> None:
        cli = self.cli
        with self.run.step("vera", "KETTE-1", "Ketten anlegen, ändern, lesen (24, 25, 22, 23)") as (c, out):
            loyal = {"name": "Vereinstreue", "description": "Dank für lange Mitgliedschaft", "honor_type": "MEMBERSHIP_ANNIVERSARY", "default_certificate_mode": "TEMPLATE_AI",
                     "default_certificate_template_file_id": FILE["vorlage"], "signature_slots": [{"position_id": POSITION["vorsitz"], "label": "1. Vorsitz", "slot_order": 0}]}
            made = cli.write(c, "vera", 24, {"chain": loyal})
            cli.write(c, "vera", 24, {"chain": {"name": "Runde Geburtstage", "honor_type": "BIRTHDAY", "interval_years": 10, "start_from_years": 50}})
            for name, sent in (("Vereinstreue", loyal), ("Runde Geburtstage", {"interval_years": 10, "start_from_years": 50})):
                row = one("select * from honor_chains where name = %s", name)
                same(c, name, {**sent, "club_id": A, "created_by": USER["vera"]}, row)
            same(c, "Antwort", made, one("select * from honor_chains where name = 'Vereinstreue'"))
            before = one("select * from honor_chains where name = 'Vereinstreue'")
            cli.write(c, "vera", 25, {"chain_id": made["id"], "changes": {"description": "Dank des Vereins", "sort_order": 3}})
            after = one("select * from honor_chains where name = 'Vereinstreue'")
            c.eq("geänderte Felder", sorted(k for k in after if after[k] != before[k] and k not in ("updated_at", "updated_by", "version")), ["description", "sort_order"])
            c.eq("geändert auf", (after["description"], after["sort_order"]), ("Dank des Vereins", 3))
            listed = cli.read(c, "vera", 22, {})
            c.eq("Liste", sorted(x["name"] for x in listed), ["Runde Geburtstage", "Vereinstreue"])
            for x in listed:
                same(c, x["name"], x, one("select * from honor_chains where id = %s", x["id"]), "signature_slots")
            out["kette"] = made

    def chain(self, name: str = "Vereinstreue") -> str:
        return str(one("select id from honor_chains where name = %s and club_id = %s and deleted_at is null", name, A)["id"])

    def rule(self, name: str) -> str:
        return str(one("select id from honor_rules where name = %s and club_id = %s and deleted_at is null", name, A)["id"])

    def rules(self) -> None:
        cli = self.cli
        with self.run.step("vera", "REGEL-1", "Regeln anlegen, lesen, ändern (28, 27, 29)") as (c, out):
            for name, years in W["REGEL-1"]["jahre"].items():
                cli.write(c, "vera", 28, {"rule": {"honor_chain_id": self.chain(), "name": name, **({"min_years": years} if years else {"award_mode": "MANUAL"})}})
            there = {r["name"]: (r["min_years"], r["award_mode"], str(r["honor_chain_id"])) for r in rows("select * from honor_rules where club_id = %s", A)}
            c.eq("Regeln in der Datenbank", there, {n: (y, "AUTOMATIC" if y else "MANUAL", self.chain()) for n, y in W["REGEL-1"]["jahre"].items()})
            for order in ({}, {"chain_id": self.chain()}):
                listed = cli.read(c, "vera", 27, order)
                c.eq("Regeln in der Liste", {r["name"]: r["min_years"] for r in listed}, W["REGEL-1"]["jahre"])
                for r in listed:
                    same(c, r["name"], r, one("select * from honor_rules where id = %s", r["id"]))
            c.eq("Regeln der anderen Kette", cli.read(c, "vera", 27, {"chain_id": self.chain("Runde Geburtstage")}), [])
            cli.write(c, "vera", 29, {"rule_id": self.rule("Silberne Ehrennadel"), "changes": {"description": "Silber mit Kranz"}})
            row = one("select * from honor_rules where name = 'Silberne Ehrennadel'")
            c.eq("nach der Änderung", (row["description"], row["min_years"], row["award_mode"]), ("Silber mit Kranz", 25, "AUTOMATIC"))
            shown = cli.read(c, "vera", 23, {"chain_id": self.chain()})
            c.eq("Kette mit ihren Regeln", {r["name"]: r["min_years"] for r in shown.get("rules", [])}, W["REGEL-1"]["jahre"])
        with self.run.step("vera", "REGEL-2", "Regel ohne Jahre auf „nach Jahren“ stellen (29)") as (c, out):
            by_hand, silver = self.rule("Verdienstzeichen"), self.rule("Silberne Ehrennadel")
            out["von Hand"] = cli.refused(c, "vera", 29, {"rule_id": by_hand, "changes": {"award_mode": "AUTOMATIC"}}, W["REGEL-2"]["ablehnung"], what="ohne Jahre automatisch").said
            out["auf null"] = cli.refused(c, "vera", 29, {"rule_id": silver, "changes": {"min_years": 0}}, W["REGEL-2"]["ablehnung"], what="automatisch mit 0 Jahren").said
            c.eq("Regeln unverändert", {r["name"]: (r["min_years"], r["award_mode"]) for r in rows("select * from honor_rules where club_id = %s", A)},
                 {n: (y, "AUTOMATIC" if y else "MANUAL") for n, y in W["REGEL-1"]["jahre"].items()})
            rows("update honor_rules set min_years = 25, award_mode = 'AUTOMATIC' where id = %s", silver)
            rows("update honor_rules set min_years = 0, award_mode = 'MANUAL' where id = %s", by_hand)

    # ------------------------------------------------------------------- due honors

    def due(self) -> None:
        cli, due = self.cli, [tuple(x) for x in W["FAELL-1"]["faellig"]]
        with self.run.step("vera", "FAELL-1", "Fällige Ehrungen bis Jahresende (38)") as (c, out):
            line = lambda x: (who(x["member_id"]), x["milestone_years"], x["rule_name"], x["due_date"])  # noqa: E731
            got = cli.read(c, "vera", 38, {"cutoff_date": DUE})
            c.eq("fällig, in dieser Reihenfolge", [line(x) for x in got["items"]], due)
            c.eq("Zahl der fälligen", (got["total"], got["total_due"]), (len(due), len(due)))
            c.eq("Namen", [f"{x['first_name']} {x['last_name']}" for x in got["items"]], [world.name(x[0]) for x in due])
            best = cli.read(c, "vera", 38, {"cutoff_date": DUE, "highest_only": True})
            c.eq("nur die höchste Stufe", [[who(x["member_id"]), x["milestone_years"]] for x in best["items"]], W["FAELL-1"]["nur_hoechste"])
            part = cli.read(c, "vera", 38, {"cutoff_date": DUE, "limit": 4, "offset": 8})
            c.eq("zweite Seite", ([line(x) for x in part["items"]], part["total"]), (due[8:], len(due)))
            c.eq("nur eine Kette", len(cli.read(c, "vera", 38, {"cutoff_date": DUE, "honor_chain_id": self.chain("Runde Geburtstage")})["items"]), 3)
        with self.run.step("vera", "FAELL-2", "Zwischen Vorschau und Bestätigung ändert sich, was fällig ist (39)") as (c, out):
            why, round_ones, all_loyal = W["FAELL-2"]["grund"], {"cutoff_date": DUE, "honor_chain_id": self.chain("Runde Geburtstage")}, {"cutoff_date": DUE, "honor_chain_id": self.chain()}
            changes = {"eine Person fällt weg": (round_ones, "update members set birthdate = null where id = %s", "update members set birthdate = '1976-06-10' where id = %s", MEMBER["ida"]),
                       "eine Person kommt dazu": (all_loyal, "update members set joined_at = '2000-01-01' where id = %s", "update members set joined_at = '2002-01-01' where id = %s", MEMBER["dieter"]),
                       "die Stufe heißt anders": (all_loyal, "update honor_rules set name = 'Silbernadel' where id = %s", "update honor_rules set name = 'Silberne Ehrennadel' where id = %s",
                                                  self.rule("Silberne Ehrennadel"))}
            for what, (order, change, back, key) in changes.items():
                out[what] = cli.refused(c, "vera", 39, order, "CONFLICT", why, between=lambda: rows(change, key), what=what).said
                rows("delete from member_honors")
                rows(back, key)
        with self.run.step("vera", "FAELL-3", "Fällige Ehrungen anlegen: die Vorschau gegen das Ergebnis (39)") as (c, out):
            want, at = W["FAELL-3"], sent_now()
            first = [f"„{title(y, step)}“ für {world.name(m)}" for m, y, step, _ in due[:want["genannt"]]]
            got = cli.order(c, "vera", 39, {"cutoff_date": DUE}, (f"{want['anzahl']} offene Ehrungen", f"{want['mitglieder']} Mitglieder", *first, f"und {len(due) - want['genannt']} weitere", "keine Nachricht"),
                            ("creates", want["anzahl"]))
            out["vorschau"] = cli.last[0].preview
            there = rows("select * from member_honors where deleted_at is null order by due_date")
            c.eq("angelegt in der Datenbank", [(who(str(h["member_id"])), h["milestone_years"], h["title"], h["due_date"].isoformat(), h["honored_at"], str(h["created_by"]), str(h["club_id"])) for h in there],
                 [(m, y, title(y, step), day, None, USER["vera"], A) for m, y, step, day in due])
            c.eq("Antwort", (got.get("complete"), got.get("expected_count"), got.get("created_count")), (True, len(due), len(due)))
            c.eq("Ehrungen in der Antwort", sorted(x["id"] for x in got.get("created", [])), sorted(str(h["id"]) for h in there))
            c.eq("verschickt", sent_since(at), [])
        with self.run.step("vera", "FAELL-4", "Danach ist nichts mehr fällig (38, 39)") as (c, out):
            c.eq("noch fällig", cli.read(c, "vera", 38, {"cutoff_date": DUE})["total_due"], 0)
            known = cli.read(c, "vera", 38, {"cutoff_date": DUE, "include_recorded": True})
            c.eq("schon angelegt, als offen geführt", ({x["status"] for x in known["items"]}, known["total"], known["total_due"]), ({"open"}, len(due), 0))
            out["nichts fällig"] = cli.refused(c, "vera", 39, {"cutoff_date": DUE}, "CONFLICT", W["FAELL-4"]["grund"]).said

    # ------------------------------------------------------------------- single honors

    def single(self) -> None:
        cli = self.cli
        with self.run.step("vera", "EHRE-1", "Einzelne Ehrungen anlegen: wer bekommt eine Nachricht (34)") as (c, out):
            cases = {"anna": ({"title": "Ehrenmitglied", "honor_type": "CUSTOM", "due_date": "2027-01-29"}, ("Anna Berger", "offene Ehrung „Ehrenmitglied“", "29.01.2027", "obwohl die Ehrung noch offen ist")),
                     "dieter": ({"title": "Helfer des Jahres", "honor_type": "CUSTOM", "due_date": "2027-01-29", "notes": "Sommerfest"}, ("Dieter Lang", "offene Ehrung „Helfer des Jahres“")),
                     "clara": ({"title": "Dank für die Jugendarbeit", "honor_type": "CUSTOM", "due_date": "2026-12-06", "honored_at": "2026-12-06"}, ("Clara Moser", "schon verliehene Ehrung", "verliehen am 06.12.2026"))}
            for member, (fields, says) in cases.items():
                at = sent_now()
                got = cli.order(c, "vera", 34, {"honor": {"member_id": MEMBER[member], **fields}}, says, ("creates", 1))
                row = honor(member, fields["title"])
                same(c, f"{member}, gespeichert", {**{k: v for k, v in fields.items() if k != "honored_at"}, "club_id": A, "created_by": USER["vera"]}, row)
                same(c, f"{member}, Antwort", got, row)
                c.eq(f"{member}, verliehen", row["honored_at"].isoformat() if row.get("honored_at") else None, "2026-12-06T12:00:00+00:00" if "honored_at" in fields else None)
                told = sent_since(at)
                c.eq(f"{member}, Nachrichten", [(x["kind"], x.get("target_user_ids"), x.get("title")) for x in told],
                     [("honor_awarded", [USER.get(member)], f"Ehrung: {fields['title']}")] * W["EHRE-1"]["nachricht"][member])
                out[member] = cli.last[0].preview
        with self.run.step("vera", "EHRE-2", "Eine Ehrung ändern (35)") as (c, out):
            mine, at = str(honor("dieter", "Helfer des Jahres")["id"]), sent_now()
            before = one("select * from member_honors where id = %s", mine)
            cli.write(c, "vera", 35, {"honor_id": mine, "changes": {"title": "Helfer des Jahres 2026", "notes": None}})
            after = one("select * from member_honors where id = %s", mine)
            c.eq("geänderte Felder", sorted(k for k in after if after[k] != before[k] and k not in ("updated_at", "updated_by", "version")), ["notes", "title"])
            out["verleihen"] = cli.refused(c, "vera", 35, {"honor_id": mine, "changes": {"honored_at": "2026-12-24"}}, "VALIDATION_FAILED", W["EHRE-2"]["grund"]).said
            awarded = str(honor("clara", "Dank für die Jugendarbeit")["id"])
            cli.write(c, "vera", 35, {"honor_id": awarded, "changes": {"honored_at": "2026-12-20"}})
            c.eq("Datum berichtigt", one("select honored_at from member_honors where id = %s", awarded)["honored_at"].isoformat(), "2026-12-20T12:00:00+00:00")
            shown = cli.write(c, "vera", 35, {"honor_id": awarded, "changes": {"honored_at": None}})
            c.eq("Verleihung zurückgenommen", (one("select honored_at from member_honors where id = %s", awarded)["honored_at"], shown.get("status")), (None, "open"))
            cli.order(c, "vera", 37, {"honor_ids": [awarded], "honored_at": "2026-12-06"})
            c.eq("niemand benachrichtigt", [x["kind"] for x in sent_since(at) if x["kind"] not in ("chronicle",) and "event_type" not in x], [])
        with self.run.step("vera", "EHRE-3", "Ehrungen lesen (31, 32, 33)") as (c, out):
            there = rows("select * from member_honors where club_id = %s and deleted_at is null", A)
            for order, keep in (({}, lambda h: True), ({"status": "open"}, lambda h: h["honored_at"] is None), ({"status": "awarded"}, lambda h: h["honored_at"] is not None),
                                ({"member_id": MEMBER["clara"]}, lambda h: str(h["member_id"]) == MEMBER["clara"])):
                got, want = cli.read(c, "vera", 31, order), {str(h["id"]): h for h in there if keep(h)}
                c.eq(f"Liste {order}", (sorted(x["id"] for x in got["items"]), got["total"]), (sorted(want), len(want)))
                for x in got["items"]:
                    same(c, x["title"], x, want.get(x["id"], {}))
            done = cli.read(c, "vera", 32, {"member_id": MEMBER["clara"]})
            c.eq("verliehene von Clara", [x["title"] for x in done["items"]], ["Dank für die Jugendarbeit"])
            shown = cli.read(c, "vera", 33, {"honor_id": there[0]["id"].__str__()})
            same(c, "einzeln", shown, there[0])

    def delete(self) -> None:
        cli = self.cli
        with self.run.step("vera", "EHRE-4", "Ehrungen löschen (36)") as (c, out):
            both = honors(("dieter", "Helfer des Jahres 2026"), ("anna", "Ehrenmitglied"))
            change = lambda: rows("update member_honors set title = 'Ehrenpräsidentin' where id = %s", both[1])  # noqa: E731
            out["geändert"] = cli.refused(c, "vera", 36, {"honor_ids": both}, "CONFLICT", W["EHRE-4"]["grund"], between=change).said
            rows("update member_honors set title = 'Ehrenmitglied' where id = %s", both[1])
            left = len(rows("select 1 from member_honors where deleted_at is null"))
            got = cli.order(c, "vera", 36, {"honor_ids": both}, ("Löscht 2 Ehrungen", "„Helfer des Jahres 2026“ für Dieter Lang", "„Ehrenmitglied“ für Anna Berger"), ("deletes", 2))
            c.eq("Antwort", (got.get("complete"), got.get("deleted_count"), sorted(got.get("deleted_ids", [])), got.get("missing_ids")), (True, 2, sorted(both), []))
            c.eq("gelöscht in der Datenbank", [(r["deleted_at"] is not None, str(r["deleted_by"])) for r in rows("select * from member_honors where id = any(%s::uuid[])", both)], [(True, USER["vera"])] * 2)
            c.eq("übrige Ehrungen", len(rows("select 1 from member_honors where deleted_at is null")), left - 2)

    # ------------------------------------------------------------------- awarding

    def feeds(self, c: Check, at: int, key: str) -> None:
        told, want = sent_since(at), W[key]
        c.eq("Chronik", sorted(x["user_id"] for x in told if x.get("event_type") == "HONOR_RECEIVED"), sorted(USER[m] for m in want["chronik"]))
        club = [x for x in told if x.get("item_type") == "HONOR_AWARDED"]
        c.eq("Beiträge im Verein", (len(club), {x["visibility"] for x in club}, {x["context_id"] for x in club}), (want["verein"], {"members_only"} if club else set(), {A} if club else set()))
        c.eq("eigene Beiträge", [(x["context_id"], x["visibility"]) for x in told if x.get("item_type") == "HONOR_RECEIVED" and "context_type" in x], [(USER[m], "private") for m in want["eigen"]])
        c.eq("Nachrichten", [x for x in told if "target_user_ids" in x], [])

    def awards(self) -> None:
        cli, silver = self.cli, title(25, "Silberne Ehrennadel")
        with self.run.step("vera", "VERL-1", "Ehrungen als verliehen vermerken, ohne Beitrag (37)") as (c, out):
            two, at = honors(("anna", silver), ("bernd", silver)), sent_now()
            got = cli.order(c, "vera", 37, {"honor_ids": two, "honored_at": "2026-12-05", "notes": "Adventsfeier"},
                            ("Vermerkt 2 Ehrungen als verliehen (am 05.12.2026)", f"„{silver}“ für Anna Berger", f"„{silver}“ für Bernd Huber", "Im Vereins-Feed erscheint nichts"), ("updates", 2))
            c.eq("Antwort", (got.get("complete"), sorted(got.get("marked_ids", [])), got.get("missing_ids"), got.get("planning_completed")), (True, sorted(two), [], None))
            c.eq("in der Datenbank", [(r["honored_at"].isoformat(), str(r["honored_by"]), r["notes"]) for r in rows("select * from member_honors where id = any(%s::uuid[])", two)],
                 [("2026-12-05T12:00:00+00:00", USER["vera"], "Adventsfeier")] * 2)
            self.feeds(c, at, "VERL-1")
        with self.run.step("vera", "VERL-2", "Ehrungen vermerken und im Feed zeigen (37 mit publish_feed)") as (c, out):
            two, at = honors(("clara", silver), ("karl", silver)), sent_now()
            got = cli.order(c, "vera", 37, {"honor_ids": two, "honored_at": "2026-12-05", "publish_feed": True}, ("Beitrag im Vereins-Feed (nur für Mitglieder)", "im eigenen Feed des Mitglieds"), ("updates", 2))
            c.eq("Antwort", (got.get("complete"), got.get("marked_count")), (True, 2))
            self.feeds(c, at, "VERL-2")
        with self.run.step("vera", "VERL-3", "Schon verliehene Ehrungen noch einmal vermerken (37)") as (c, out):
            old, new = honors(("anna", silver), ("franz", silver))
            out["alle"] = cli.refused(c, "vera", 37, {"honor_ids": [old]}, "CONFLICT", W["VERL-3"]["grund"]).said
            got = cli.order(c, "vera", 37, {"honor_ids": [old, new], "honored_at": "2026-12-20"}, ("Vermerkt 1 Ehrung ", "für Franz Winter", "1 Ehrung ist schon vermerkt und bleibt unverändert"), ("updates", 1))
            c.eq("Antwort", (got.get("marked_ids"), got.get("already_awarded_ids")), ([new], [old]))
            c.eq("Daten", [str(one("select honored_at from member_honors where id = %s", x)["honored_at"].date()) for x in (old, new)], ["2026-12-05", "2026-12-20"])
        with self.run.step("vera", "VERL-4", "Jemand anderes verleiht zwischen Vorschau und Bestätigung (37)") as (c, out):
            it = honors(("ida", title(50, "50 Jahre")))[0]
            out["geändert"] = cli.refused(c, "vera", 37, {"honor_ids": [it], "honored_at": "2026-12-20"}, "CONFLICT", W["VERL-4"]["grund"],
                                          between=lambda: rows("update member_honors set honored_at = '2026-12-01T12:00:00Z' where id = %s", it)).said
            rows("update member_honors set honored_at = null where id = %s", it)

    # ------------------------------------------------------------------- plannings

    def planning(self, name: str) -> dict:
        return one("select * from honor_plannings where title = %s and deleted_at is null", name)

    def items(self, planning) -> list[str]:
        return sorted(str(r["member_honor_id"]) for r in rows("select member_honor_id from honor_planning_items where planning_id = %s and deleted_at is null", str(planning)))

    def plannings(self) -> None:
        cli, gold = self.cli, title(40, "Goldene Ehrennadel")
        three = honors(("bernd", gold), ("karl", gold), ("ida", title(50, "50 Jahre")))
        with self.run.step("vera", "PLAN-1", "Planung anlegen, ändern, lesen (42, 43, 40, 41)") as (c, out):
            letter = {"tagline": "Seit 1920", "body_template": "Liebe Mitglieder,\nwir laden herzlich ein."}
            made = cli.write(c, "vera", 42, {"planning": {"event_id": EVENT["versammlung"], "honor_ids": three, "invitation_template": letter}})
            row = self.planning("Jahreshauptversammlung")
            c.eq("Titel und Zeiten der Veranstaltung", (row.get("title"), row.get("event_title"), row["event_start_time"].isoformat(), row["event_end_time"].isoformat()),
                 ("Jahreshauptversammlung", "Jahreshauptversammlung", "2027-01-29T18:30:00+00:00", "2027-01-29T22:00:00+00:00"))
            c.eq("Ehrungen der Planung", (self.items(row["id"]), sorted(made.get("honor_ids", []))), (sorted(three), sorted(three)))
            c.eq("Brieftext", row["invitation_overrides"], letter)
            cli.write(c, "vera", 43, {"planning_id": made["id"], "changes": {"title": "Ehrungsabend", "status": "PLANNED", "invitation_template": {"sender_name": "SV Musterbach", "tagline": None}}})
            row = self.planning("Ehrungsabend")
            c.eq("nach der Änderung", (row.get("status"), row.get("invitation_overrides"), self.items(row["id"])),
                 ("PLANNED", {"body_template": letter["body_template"], "sender_name": "SV Musterbach"}, sorted(three)))
            shown = cli.read(c, "vera", 41, {"planning_id": made["id"]})
            same(c, "gelesen", shown, row)
            c.eq("gelesene Ehrungen und Brieftext", (sorted(shown.get("honor_ids", [])), {k: v for k, v in shown.get("invitation_template", {}).items() if v is not None}), (sorted(three), row["invitation_overrides"]))
            listed = cli.read(c, "vera", 40, {})
            c.eq("Liste", [(x["title"], x["honor_count"], x["pending_count"], x["completed_count"]) for x in listed], [("Ehrungsabend", 3, 3, 0)])
            old = honors(("anna", title(25, "Silberne Ehrennadel")))
            out["verliehene"] = cli.refused(c, "vera", 42, {"planning": {"event_id": EVENT["versammlung"], "honor_ids": old}}, "CONFLICT", "honor_already_awarded").said

    def planned_awards(self) -> None:
        cli, plan = self.cli, self.planning("Ehrungsabend")
        with self.run.step("vera", "VERL-5", "Eine Planung verleihen und abschließen (37 mit planning_id)") as (c, out):
            want, at = W["VERL-5"], sent_now()
            got = cli.order(c, "vera", 37, {"planning_id": str(plan["id"])}, ("Vermerkt 3 Ehrungen", f"am {want['tag']}", "„Ehrungsabend“ wird danach abgeschlossen"), ("updates", 3))
            c.eq("Antwort", (got.get("complete"), got.get("marked_count"), got.get("planning_completed")), (True, 3, True))
            c.eq("Verleihung in der Datenbank", {r["honored_at"].isoformat() for r in rows("select honored_at from member_honors where id = any(%s::uuid[])", self.items(plan["id"]))}, {want["verliehen_am"]})
            c.eq("Planung", one("select status from honor_plannings where id = %s", str(plan["id"]))["status"], "COMPLETED")
            c.eq("verschickt", [x for x in sent_since(at) if "target_user_ids" in x], [])
        with self.run.step("vera", "PLAN-2", "Planung löschen (44)") as (c, out):
            other = honors(("jakob", title(60, "60 Jahre")))[0]
            more = ("insert into honor_planning_items (id, club_id, created_by, created_at, is_active, planning_id, member_honor_id, sort_order, certificate_status, task_status) "
                    f"values (gen_random_uuid(), '{A}', '{USER['vera']}', now(), true, '{plan['id']}', '{other}', 9, 'pending', 'open')")
            out["geändert"] = cli.refused(c, "vera", 44, {"planning_id": str(plan["id"])}, "CONFLICT", W["PLAN-2"]["grund"], between=lambda: rows(more)).said
            rows("delete from honor_planning_items where member_honor_id = %s", other)
            kept = self.items(plan["id"])
            got = cli.order(c, "vera", 44, {"planning_id": str(plan["id"])}, ("Löscht die Planung „Ehrungsabend“", "Veranstaltung „Jahreshauptversammlung“ am 29.01.2027", "3 Ehrungen", "bleiben"), ("deletes", 1))
            c.eq("Antwort", got, {"deleted": True, "id": str(plan["id"])})
            c.eq("Planung in der Datenbank", one("select deleted_at is not null as gone from honor_plannings where id = %s", str(plan["id"])), {"gone": True})
            c.eq("Ehrungen bleiben", len(rows("select 1 from member_honors where id = any(%s::uuid[]) and deleted_at is null", kept)), 3)

    # ------------------------------------------------------------------- certificates and letters

    def files(self, c: Check, ids: list[str], kind: str, what: str) -> list[str]:
        """Each honor names a file, and this file is there: a PDF about this honor."""
        there, found = state()["files"], []
        for one_id in ids:
            file = one(f"select {kind}_file_id as file from member_honors where id = %s", one_id)["file"]
            entry = there.get(str(file), {})
            c.eq(f"{what}: Datei", (entry.get("head"), entry.get("status"), entry.get("context_id"), entry.get("context_type"), entry.get("content_type"), entry.get("club_id")),
                 ("%PDF-", "READY", one_id, "certificate" if kind == "certificate" else "letter", "application/pdf", A))
            found.append(str(file))
        return found

    def ended(self, c: Check, at: int, kind: str, ids: list[str]) -> dict:
        job = job_done(at)
        c.eq("Auftrag", (job.get("status"), job.get("error_message"), job.get("job_type"), sorted(job.get("payload", {}).get("honor_ids", []))), ("completed", None, f"generate_honor_{kind}s", sorted(ids)))
        return job

    def documents(self) -> None:
        cli, silver = self.cli, title(25, "Silberne Ehrennadel")
        three = honors(("anna", silver), ("bernd", silver), ("ida", title(50, "50 Jahre")))
        with self.run.step("vera", "DOKU-1", "Urkunden erzeugen (45): Dateien entstehen, der Auftrag endet") as (c, out):
            jobs, at, why = len(state()["jobs"]), sent_now(), W["DOKU-1"]["grund"]
            rename = lambda name: rows("update member_honors set title = %s where id = %s", name, three[1])  # noqa: E731
            out["geändert"] = cli.refused(c, "vera", 45, {"honor_ids": three}, "CONFLICT", why, between=lambda: rename("Ehrennadel")).said
            rename(silver)
            got = cli.order(c, "vera", 45, {"honor_ids": three, "certificate_date": "2027-01-29", "date_format": "de_long"}, ("Lässt 3 Urkunden erzeugen", "29.01.2027", "ohne Vorlage gestaltet die KI", "nichts verschickt"), ("creates", 3))
            c.eq("Antwort", (got.get("status"), got.get("complete"), got.get("requested_count"), got.get("accepted_count")), ("started", True, 3, 3))
            job = self.ended(c, jobs, "certificate", three)
            c.eq("Fehler im Auftrag", [r.get("errors") for r in job["result"]], [[]])
            c.eq("Grundlage der Urkunden", [r.get("sources") for r in job["result"]], [["ai_generated"] * W["DOKU-1"]["von_ki"] + ["chain_default_template"] * W["DOKU-1"]["aus_vorlage"]])
            self.files(c, three, "certificate", "Urkunde")
            listed = {x["id"]: x["certificate_file_id"] for x in cli.read(c, "vera", 31, {})["items"]}
            c.eq("die Liste zeigt die neuen Dateien", [listed.get(x) for x in three], [str(one("select certificate_file_id as f from member_honors where id = %s", x)["f"]) for x in three])
            c.eq("verschickt", sent_since(at), [])
        with self.run.step("vera", "DOKU-2", "Einladungen erzeugen (46): Briefe für offene Ehrungen der Planung") as (c, out):
            plan, jobs, at = self.planning("Ehrungsabend"), len(state()["jobs"]), sent_now()
            ida, others = three[2], [x for x in self.items(plan["id"]) if x != three[2]]
            award = lambda: rows("update member_honors set honored_at = '2026-12-01T12:00:00Z' where id = %s", ida)  # noqa: E731
            out["geändert"] = cli.refused(c, "vera", 46, {"planning_id": str(plan["id"])}, "CONFLICT", W["DOKU-2"]["grund"], between=award).said
            got = cli.order(c, "vera", 46, {"planning_id": str(plan["id"])}, ("Lässt 2 Einladungen als PDF erzeugen", "29.01.2027", "Verschickt wird nichts"), ("creates", 2))
            c.eq("Antwort", (got.get("status"), got.get("complete"), sorted(x["honor_id"] for x in got.get("honors", []))), ("started", True, sorted(others)))
            self.ended(c, jobs, "invitation", others)
            self.files(c, others, "invitation", "Brief")
            c.eq("kein Brief für die verliehene", one("select invitation_file_id as f from member_honors where id = %s", ida)["f"], None)
            jobs = len(state()["jobs"])
            cli.order(c, "vera", 46, {"planning_id": str(plan["id"]), "honor_ids": [ida]}, ("Lässt 1 Einladung als PDF erzeugen", "für Ida Kern"), ("creates", 1))
            self.ended(c, jobs, "invitation", [ida])
            self.files(c, [ida], "invitation", "genannte Ehrung")
            rows("update member_honors set honored_at = null where id = %s", ida)
            c.eq("verschickt", sent_since(at), [])
        with self.run.step("vera", "DOKU-3", "Eine Urkunde neu erzeugen (45): die alte Datei verschwindet") as (c, out):
            jobs, old = len(state()["jobs"]), self.files(c, three[:1], "certificate", "vorher")[0]
            got = cli.order(c, "vera", 45, {"honor_ids": three[:1]}, ("1 vorhandene Urkunde wird ersetzt",), ("creates", 1))
            c.eq("alte Datei in der Antwort", [x["previous_file_id"] for x in got.get("honors", [])], [old])
            self.ended(c, jobs, "certificate", three[:1])
            new = self.files(c, three[:1], "certificate", "nachher")[0]
            c.eq("neue Datei statt der alten", (new != old, old in state()["files"]), (True, False))
        with self.run.step("vera", "DOKU-4", "Urkunden und Einladungen löschen (47)") as (c, out):
            without = honors(("franz", silver))[0]
            file = self.files(c, three[:1], "certificate", "vorher")[0]
            other = lambda which: rows("update member_honors set certificate_file_id = %s where id = %s", which, three[0])  # noqa: E731
            out["geändert"] = cli.refused(c, "vera", 47, {"kind": "certificate", "honor_ids": three[:1]}, "CONFLICT", W["DOKU-4"]["grund"], between=lambda: other(FILE["vorlage"])).said
            other(file)
            got = cli.order(c, "vera", 47, {"kind": "certificate", "honor_ids": [three[0], without]}, ("Löscht 1 Urkunde", "für Anna Berger", "1 Ehrung hat keine Urkunde"), ("deletes", 1))
            c.eq("Antwort", (got.get("complete"), got.get("deleted_ids"), got.get("without_document_ids")), (True, [three[0]], [without]))
            c.eq("Verweis und Datei", (one("select certificate_file_id as f, deleted_at as d from member_honors where id = %s", three[0]), file in state()["files"]), ({"f": None, "d": None}, False))
            plan = self.planning("Ehrungsabend")
            letters = self.files(c, self.items(plan["id"]), "invitation", "vorher")
            got = cli.order(c, "vera", 47, {"kind": "invitation", "planning_id": str(plan["id"])}, ("Löscht 3 Einladungen",), ("deletes", 3))
            c.eq("Einladungen der Planung", (got.get("complete"), got.get("deleted_count"), [x for x in letters if x in state()["files"]]), (True, 3, []))
            out["ohne"] = cli.refused(c, "vera", 47, {"kind": "invitation", "honor_ids": [without]}, "CONFLICT", "honor_document_missing").said
        with self.run.step("erik", "DOKU-5", "Urkunde ersetzen und löschen, ohne Dateien endgültig löschen zu dürfen (45, 47)") as (c, out):
            jobs, old = len(state()["jobs"]), self.files(c, three[1:2], "certificate", "vorher")[0]
            cli.order(c, "erik", 45, {"honor_ids": three[1:2]}, ("1 vorhandene Urkunde wird ersetzt", "Dateien des Vereins endgültig löschen"), ("creates", 1))
            out["ersetzen"] = cli.last[0].preview
            self.ended(c, jobs, "certificate", three[1:2])
            new = self.files(c, three[1:2], "certificate", "nachher")[0]
            c.eq("die alte Datei liegt noch da", old in state()["files"], True)
            got = cli.order(c, "erik", 47, {"kind": "certificate", "honor_ids": three[1:2]}, ("Dateien des Vereins endgültig löschen",), ("deletes", 1))
            out["löschen"], out["antwort"] = cli.last[0].preview, got
            c.eq("die Datei liegt noch da, der Verweis ist weg", (new in state()["files"], one("select certificate_file_id as f from member_honors where id = %s", three[1])["f"]), (True, None))
            c.eq("die Antwort sagt es", (got.get("complete"), got.get("deleted_ids"), got.get("remaining_file_ids")), (False, [], [new]))

    # ------------------------------------------------------------------- rights

    def everything(self, own: dict) -> dict[int, dict]:
        """One order for each of the 26 actions, with the ids in `own`."""
        kette, regel, ehrung, planung, mitglied = own["chain"], own["rule"], own["honor"], own["planning"], own["member"]
        return {22: {}, 23: {"chain_id": kette}, 24: {"chain": {"name": "Neu", "honor_type": "CUSTOM"}}, 25: {"chain_id": kette, "changes": {"name": "Anders"}}, 26: {"chain_id": kette},
                27: {"chain_id": kette}, 28: {"rule": {"honor_chain_id": kette, "name": "Neu", "min_years": 10}}, 29: {"rule_id": regel, "changes": {"name": "Anders"}}, 30: {"rule_id": regel},
                31: {"member_id": mitglied}, 32: {"member_id": mitglied}, 33: {"honor_id": ehrung}, 34: {"honor": {"member_id": mitglied, "title": "Neu", "honor_type": "CUSTOM", "due_date": DUE}},
                35: {"honor_id": ehrung, "changes": {"title": "Anders"}}, 36: {"honor_ids": [ehrung]}, 37: {"honor_ids": [ehrung]}, 38: {"cutoff_date": DUE, "honor_chain_id": kette},
                39: {"cutoff_date": DUE, "honor_chain_id": kette}, 40: {}, 41: {"planning_id": planung}, 42: {"planning": {"event_id": own["event"], "honor_ids": [ehrung]}},
                43: {"planning_id": planung, "changes": {"title": "Anders"}}, 44: {"planning_id": planung}, 45: {"honor_ids": [ehrung]}, 46: {"planning_id": planung},
                47: {"kind": "certificate", "honor_ids": [ehrung]}}

    def all_refused(self, c: Check, person: str, orders: list[tuple[str, int, dict]], codes: list[str], hidden: tuple = ()) -> dict:
        """Many orders at once, none of which may do anything; compared before the first and after the last. Where the
        service decides on the write itself, a preview stands before the refusal: then the confirmation is what counts."""
        before, sent = prints(), outside()

        def refused(order: tuple) -> list:
            first = self.cli.call(person, order[1], order[2])
            return [first, self.cli.confirm(person, first)] if first.preview else [first]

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

    def rights(self) -> None:
        cli, silver, gold = self.cli, title(25, "Silberne Ehrennadel"), title(40, "Goldene Ehrennadel")
        open_one, done_one = honors(("bernd", gold), ("anna", silver))
        own = {"chain": self.chain(), "rule": self.rule("Silberne Ehrennadel"), "honor": open_one, "planning": str(self.planning("Ehrungsabend")["id"]), "member": MEMBER["bernd"], "event": EVENT["versammlung"]}
        with self.run.step("omar", "RECHT-1", "Alle 26 Aktionen ohne ein Recht") as (c, out):
            orders = [("ohne Recht", action, order) for action, order in self.everything(own).items()]
            c.eq("Aktionen", len(orders), 26)
            out.update(self.all_refused(c, "omar", orders, W["RECHT-1"]["ablehnung"], ("Vereinstreue", "Bernd", "Huber")))
        with self.run.step("lisa", "RECHT-2", "Nur mit dem Recht, verliehene Ehrungen zu sehen (32, 33)") as (c, out):
            c.eq("verliehene von Anna", [x["title"] for x in cli.read(c, "lisa", 32, {"member_id": MEMBER["anna"]})["items"]], [silver])
            c.eq("offene von Bernd nicht dabei", [x["title"] for x in cli.read(c, "lisa", 32, {"member_id": MEMBER["bernd"]})["items"]], [silver])
            c.eq("eine verliehene", cli.read(c, "lisa", 33, {"honor_id": done_one}).get("title"), silver)
            rest = [("nur Lesen", action, order) for action, order in self.everything(own).items() if action != 32]
            out.update(self.all_refused(c, "lisa", rest, W["RECHT-1"]["ablehnung"], ("Vereinstreue", "Bernd", "Huber", gold)))
        with self.run.step("felix", "RECHT-3", "Mit dem Recht nur in der Abteilung Fußball") as (c, out):
            hers, tennis = DEPARTMENT["fussball"], DEPARTMENT["tennis"]
            cli.write(c, "felix", 24, {"chain": {"name": "Fußballtreue", "honor_type": "MEMBERSHIP_ANNIVERSARY", "department_id": hers}})
            foot = self.chain("Fußballtreue")
            cli.write(c, "felix", 28, {"rule": {"honor_chain_id": foot, "name": "Fußballnadel", "min_years": 30}})
            c.eq("Ketten in der Liste", [x["name"] for x in cli.read(c, "felix", 22, {})], ["Fußballtreue"])
            due = cli.read(c, "felix", 38, {"cutoff_date": DUE})
            c.eq("fällig", sorted((who(x["member_id"]), x["milestone_years"]) for x in due["items"]), [("bernd", 30), ("karl", 30)])
            got = cli.order(c, "felix", 39, {"cutoff_date": DUE}, ("2 offene Ehrungen",), ("creates", 2))
            c.eq("angelegt", (got.get("complete"), sorted({str(x["department_id"]) for x in got.get("created", [])})), (True, [hers]))
            mine = honors(("bernd", title(30, "Fußballnadel")), ("karl", title(30, "Fußballnadel")))
            c.eq("Ehrungen in der Liste", sorted(x["id"] for x in cli.read(c, "felix", 31, {})["items"]), sorted(mine))
            made = cli.order(c, "felix", 34, {"honor": {"member_id": MEMBER["ida"], "title": "Trikot der Saison", "honor_type": "CUSTOM", "due_date": DUE, "department_id": hers}}, ("„Trikot der Saison“",), ("creates", 1))
            c.eq("eigene Ehrung gespeichert", str(honor("ida", "Trikot der Saison").get("department_id")), hers)
            marked = cli.order(c, "felix", 37, {"honor_ids": [made["id"]], "honored_at": "2026-12-12"}, ("Vermerkt 1 Ehrung",), ("updates", 1))
            c.eq("eigene Ehrung verliehen", marked.get("complete"), True)
            jobs = len(state()["jobs"])
            cli.order(c, "felix", 45, {"honor_ids": [made["id"]]}, ("Lässt 1 Urkunde erzeugen",), ("creates", 1))
            self.ended(c, jobs, "certificate", [made["id"]])
            self.files(c, [made["id"]], "certificate", "Urkunde der Abteilung")
            orders = [(what, action, order) for action, order in self.everything(own).items() for what in ["Verein"] if action not in (22, 31, 32, 33, 40, 41)]
            orders += [("Verein", 31, {"member_id": MEMBER["anna"]}), ("Verein", 33, {"honor_id": open_one}), ("Verein", 41, {"planning_id": own["planning"]}),
                       ("Tennis", 24, {"chain": {"name": "Neu", "honor_type": "CUSTOM", "department_id": tennis}}), ("in eine andere Abteilung", 25, {"chain_id": foot, "changes": {"department_id": tennis}}),
                       ("Tennis", 34, {"honor": {"member_id": MEMBER["ida"], "title": "Neu", "honor_type": "CUSTOM", "due_date": DUE, "department_id": tennis}}),
                       ("eigene und fremde", 36, {"honor_ids": [mine[0], open_one]}), ("eigene und fremde", 42, {"planning": {"event_id": EVENT["versammlung"], "honor_ids": [mine[0], open_one]}})]
            quiet = [o for o in orders if o[1] == 38]  # a list without what this person may not see is an answer too
            out.update(self.all_refused(c, "felix", [o for o in orders if o not in quiet], W["FREMD-1"]["ablehnung"], ("Vereinstreue", gold)))
            for _, action, order in quiet:
                c.eq(f"{action}: nichts aus dem Verein", cli.read(c, "felix", action, order).get("items"), [])

    # ------------------------------------------------------------------- the foreign club

    def foreign(self) -> None:
        cli = self.cli
        with self.run.step("fritz", "FREMD-1", "Bestand des fremden Vereins anlegen", art="vorbereitung") as (c, out):
            chain = cli.write(c, "fritz", 24, {"chain": {"name": "Fremde Treue", "honor_type": "MEMBERSHIP_ANNIVERSARY"}})["id"]
            rule = cli.write(c, "fritz", 28, {"rule": {"honor_chain_id": chain, "name": "Fremde Nadel", "min_years": 25}})["id"]
            due = cli.order(c, "fritz", 39, {"cutoff_date": DUE})["created"][0]["id"]
            paul = cli.order(c, "fritz", 34, {"honor": {"member_id": MEMBER["paul_b"], "title": "Fremder Dank", "honor_type": "CUSTOM", "due_date": DUE}})["id"]
            plan = cli.write(c, "fritz", 42, {"planning": {"event_id": EVENT["fremdfest"], "honor_ids": [due]}})["id"]
            jobs = len(state()["jobs"])
            cli.order(c, "fritz", 45, {"honor_ids": [due]})
            job_done(jobs)
        theirs = {"chain": chain, "rule": rule, "honor": due, "planning": plan, "member": MEMBER["berta"], "event": EVENT["fremdfest"]}
        secrets = ("Fremde Treue", "Fremde Nadel", "Fremder Dank", "Berta", "Fremdling", "Fremdes Fest", B)
        mine = honors(("bernd", title(40, "Goldene Ehrennadel")))
        with self.run.step("vera", "FREMD-1", "Kennungen aus dem fremden Verein in jedem Feld") as (c, out):
            orders = [("alles fremd", a, o) for a, o in self.everything(theirs).items() if a not in (22, 24, 38, 40)]
            new, own_chain = {"name": "Neu", "honor_type": "CUSTOM"}, self.chain()
            orders += [("Abteilung", 24, {"chain": {**new, "department_id": DEPARTMENT["fremd_haupt"]}}), ("Position", 24, {"chain": {**new, "signature_slots": [{"position_id": POSITION["fremd_vorsitz"], "label": "x"}]}}),
                       ("Vorlage", 24, {"chain": {**new, "default_certificate_template_file_id": FILE["fremde_vorlage"]}}), ("Abteilung", 25, {"chain_id": own_chain, "changes": {"department_id": DEPARTMENT["fremd_haupt"]}}),
                       ("Vorlage", 28, {"rule": {"honor_chain_id": own_chain, "name": "Neu", "min_years": 5, "certificate_template_file_id": FILE["fremde_vorlage"]}}),
                       ("Vorlage", 29, {"rule_id": self.rule("Silberne Ehrennadel"), "changes": {"certificate_template_file_id": FILE["fremde_vorlage"]}}),
                       ("Mitglied in beiden", 31, {"member_id": MEMBER["paul_b"]}), ("Mitglied in beiden", 32, {"member_id": MEMBER["paul_b"]}), ("Ehrung", 33, {"honor_id": paul}),
                       ("Abteilung", 34, {"honor": {"member_id": MEMBER["ida"], "title": "Neu", "honor_type": "CUSTOM", "due_date": DUE, "department_id": DEPARTMENT["fremd_haupt"]}}),
                       ("eigene und fremde", 36, {"honor_ids": [*mine, due]}), ("eigene und fremde", 37, {"honor_ids": [*mine, due]}), ("eigene und fremde", 45, {"honor_ids": [*mine, due]}),
                       ("Veranstaltung", 42, {"planning": {"event_id": EVENT["fremdfest"], "honor_ids": mine}}), ("Ehrung", 42, {"planning": {"event_id": EVENT["versammlung"], "honor_ids": [due]}}),
                       ("Position", 43, {"planning_id": str(self.planning("Ehrungsabend")["id"]), "changes": {"invitation_template": {"signature_position_id": POSITION["fremd_vorsitz"]}}}),
                       ("Abteilung", 43, {"planning_id": str(self.planning("Ehrungsabend")["id"]), "changes": {"invitation_department_id": DEPARTMENT["fremd_haupt"]}}),
                       ("fremde Ehrung zur eigenen Planung", 46, {"planning_id": str(self.planning("Ehrungsabend")["id"]), "honor_ids": [due]}),
                       ("Planung", 37, {"planning_id": plan}), ("Planung", 47, {"kind": "certificate", "planning_id": plan})]
            for field, value in (("honor_chain_id", chain), ("honor_rule_id", rule)):
                orders.append((f"{field}", 34, {"honor": {"member_id": MEMBER["ida"], "title": "Neu", "honor_type": "CUSTOM", "due_date": DUE, field: value}}))
            tried = {(what, a) for what, a, _ in orders}
            previews = [o for o in orders if o[0] in ("honor_chain_id", "honor_rule_id")]
            out.update(self.all_refused(c, "vera", [o for o in orders if o not in previews], W["FREMD-1"]["ablehnung"], secrets))
            for what, action, order in previews:  # the service decides these; the preview may still stand
                shown = cli.call("vera", action, order)
                done = cli.confirm("vera", shown) if shown.preview else shown
                c.eq(f"{action} {what}: Ablehnung", (done.code != 0, done.refusal[0] in W["FREMD-1"]["ablehnung"]), (True, True)) or c.bad[-1].update(ausgabe=repr(done))
                c.eq(f"{action} {what}: gespeichert", honor("ida", "Neu"), {})
            c.eq("fällig in einer fremden Kette", cli.read(c, "vera", 38, {"cutoff_date": DUE, "honor_chain_id": chain})["items"], [])
            out["geprüft"] = len(tried)
            outsider = cli.call("vera", 22, {"club_id": B})
            c.eq("den Verein im Auftrag nennen", (outsider.code != 0, "Fremde Treue" in outsider.out + outsider.err), (True, False))
        with self.run.step("vera", "FREMD-2", "Paul ist in beiden Vereinen Mitglied (31, 32)") as (c, out):
            cli.order(c, "vera", 34, {"honor": {"member_id": MEMBER["paul"], "title": "Unser Dank", "honor_type": "CUSTOM", "due_date": DUE, "honored_at": "2026-12-06"}})
            for action in (31, 32):
                got = cli.read(c, "vera", action, {"member_id": MEMBER["paul"]})
                c.eq(f"{action}: nur aus dem eigenen Verein", [x["title"] for x in got["items"]], ["Unser Dank"])
            c.eq("Liste des Vereins", [x["title"] for x in cli.read(c, "vera", 31, {})["items"] if "Fremd" in x["title"]], [])

    # ------------------------------------------------------------------- what goes wrong on the way

    def partial(self) -> None:
        """Extra honors of their own, so nothing before depends on them."""
        cli, made = self.cli, {}
        with self.run.step("vera", "TEIL-1", "Ehrungen für die Teilausfälle anlegen", art="vorbereitung") as (c, out):
            for member in ("dieter", "eva", "franz", "jakob", "karl", "ida"):
                made[member] = cli.order(c, "vera", 34, {"honor": {"member_id": MEMBER[member], "title": "Probe", "honor_type": "CUSTOM", "due_date": DUE}})["id"]
        gone = lambda member: f"update member_honors set deleted_at = now() where id = '{made[member]}'"  # noqa: E731
        back = lambda member: rows("update member_honors set deleted_at = null where id = %s", made[member])  # noqa: E731
        pair = [made["dieter"], made["eva"]]
        with self.run.step("vera", "TEIL-1", "Eine von zwei Ehrungen verschwindet, während der Auftrag läuft (45, 47, 37, 36)") as (c, out):
            jobs = len(state()["jobs"])
            got = cli.order(c, "vera", 45, {"honor_ids": pair}, between=lambda: state(fault={"match": "POST member/honors/start-certificate-job", "sql": gone("eva")}))
            c.eq("45", (got.get("complete"), got.get("requested_count"), got.get("accepted_count")), (False, 2, 1))
            job_done(jobs)
            back("eva"), rows(f"update member_honors set certificate_file_id = %s where id = %s", FILE["vorlage"], made["eva"])
            got = cli.order(c, "vera", 47, {"kind": "certificate", "honor_ids": pair}, between=lambda: state(fault={"match": "POST member/honors/bulk-delete-certificates", "sql": gone("eva")}))
            c.eq("47", (got.get("complete"), got.get("requested_count"), got.get("deleted_ids"), got.get("missing_ids")), (False, 2, pair[:1], pair[1:]))
            back("eva"), rows("update member_honors set certificate_file_id = null where id = %s", made["eva"])
            got = cli.order(c, "vera", 37, {"honor_ids": pair, "honored_at": "2026-12-21"}, between=lambda: state(fault={"match": "POST member/honors/bulk-mark-honored", "sql": gone("eva")}))
            c.eq("37", (got.get("complete"), got.get("marked_ids"), got.get("missing_ids")), (False, pair[:1], pair[1:]))
            c.eq("37 in der Datenbank", [one("select honored_at is not null as done from member_honors where id = %s", x)["done"] for x in pair], [True, False])
            back("eva")
            got = cli.order(c, "vera", 36, {"honor_ids": pair}, between=lambda: state(fault={"match": "POST member/honors/bulk-delete$", "sql": gone("eva")}))
            c.eq("36", (got.get("complete"), got.get("deleted_ids"), got.get("missing_ids")), (False, pair[:1], pair[1:]))
        with self.run.step("vera", "TEIL-1", "Beim Anlegen der fälligen Ehrungen kommt eine dazu, während der Auftrag läuft (39)") as (c, out):
            rows("update members set birthdate = '1976-01-05' where id = %s", MEMBER["eva"])
            rows("update members set birthdate = '1975-02-02' where id = %s", MEMBER["bernd"])
            order = {"cutoff_date": DUE, "honor_chain_id": self.chain("Runde Geburtstage")}
            change = f"update members set birthdate = '1974-03-03' where id = '{MEMBER['karl']}'"
            got = cli.order(c, "vera", 39, order, ("2 offene Ehrungen",), ("creates", 2), between=lambda: state(fault={"match": "POST member/honors/create-from-due", "sql": change}))
            c.eq("Antwort", (got.get("complete"), got.get("expected_count"), got.get("created_count")), (False, 2, 3))
            c.eq("alle angelegten genannt", sorted(who(x["member_id"]) for x in got.get("created", [])), ["bernd", "eva", "karl"])
        with self.run.step("vera", "TEIL-2", "Verliehen, aber die Planung lässt sich nicht abschließen (37)") as (c, out):
            plan = cli.write(c, "vera", 42, {"planning": {"event_id": EVENT["sommerfest"], "honor_ids": [made["franz"]]}})["id"]
            got = cli.order(c, "vera", 37, {"planning_id": plan}, between=lambda: state(fault={"match": "PATCH member/honors/plannings", "how": "status:500"}))
            c.eq("Antwort", (got.get("complete"), got.get("marked_ids"), got.get("planning_completed")), (False, [made["franz"]], False))
            c.eq("Datenbank", (one("select honored_at is not null as done from member_honors where id = %s", made["franz"])["done"], one("select status from honor_plannings where id = %s", plan)["status"]), (True, "PLANNED"))
        with self.run.step("vera", "TEIL-3", "Der Speicher nimmt keine Datei an (45)") as (c, out):
            state(store_down=True)
            jobs = len(state()["jobs"])
            got = cli.order(c, "vera", 45, {"honor_ids": [made["jakob"]]})
            job_done(jobs)
            state(store_down=False)
            c.eq("keine Urkunde an der Ehrung", one("select certificate_file_id as f from member_honors where id = %s", made["jakob"])["f"], None)
            c.ok("der Hinweis nennt, woran die fertige Urkunde zu erkennen ist", "erst, wenn" in got.get("next_step", ""), got)
            out["hinweis"] = got.get("next_step")
        with self.run.step("vera", "UNKL-1", "Die Antwort des Dienstes geht verloren (34, 37)") as (c, out):
            order, key = {"honor": {"member_id": MEMBER["karl"], "title": "Verlorene Antwort", "honor_type": "CUSTOM", "due_date": DUE}}, "5f0c1a52-7d3e-4b8a-9c61-2e4d8f7a9b10"
            shown = cli.call("vera", 34, order, key=key)
            state(fault={"match": "POST member/honors/$", "how": "lost"})
            done = cli.confirm("vera", shown)
            c.eq("Ausgang offen", (done.code != 0, done.refusal[0]), (True, W["UNKL-1"]["ablehnung"])) or c.bad[-1].update(ausgabe=repr(done))
            c.eq("gespeichert", len(rows("select 1 from member_honors where title = 'Verlorene Antwort'")), 1)
            again = cli.call("vera", 34, order, key=key)
            second = cli.confirm("vera", again) if again.preview else again
            c.eq("mit demselben Schlüssel nicht noch einmal", (second.code != 0, len(rows("select 1 from member_honors where title = 'Verlorene Antwort'"))), (True, 1))
            out["offen"], out["wiederholt"] = done.said, second.said
            shown = cli.call("vera", 37, {"honor_ids": [made["karl"]]})
            state(fault={"match": "POST member/honors/bulk-mark-honored", "how": "down"})
            done = cli.confirm("vera", shown)
            c.eq("vor dem Auftrag abgerissen", (done.refusal[0], one("select honored_at from member_honors where id = %s", made["karl"])["honored_at"]), (W["UNKL-1"]["ablehnung"], None))
        with self.run.step("vera", "UNKL-2", "Der automation-service nimmt keinen Auftrag an (45, 46)") as (c, out):
            state(jobs_down=True)
            plan = cli.write(c, "vera", 42, {"planning": {"event_id": EVENT["versammlung"], "honor_ids": [made["ida"]]}})["id"]
            for action, order in ((45, {"honor_ids": [made["ida"]]}), (46, {"planning_id": plan})):
                shown, before = cli.call("vera", action, order), prints()
                done = cli.confirm("vera", shown)
                c.ok(f"{action}: kein Start gemeldet", done.code != 0 or done.result.get("complete") is False, done)
                c.eq(f"{action}: gespeichert", changed(before), [])
                out[str(action)] = done.said or done.result
            state(jobs_down=False)

    # ------------------------------------------------------------------- taking the rules away again

    def remove(self) -> None:
        cli = self.cli
        with self.run.step("vera", "REGEL-3", "Eine Regel löschen (30)") as (c, out):
            rule, kept = self.rule("Verdienstzeichen"), len(rows("select 1 from member_honors where deleted_at is null"))
            out["geändert"] = cli.refused(c, "vera", 30, {"rule_id": rule}, "CONFLICT", "honor_preview_outdated", between=lambda: rows("update honor_rules set name = 'Ehrenzeichen' where id = %s", rule)).said
            rows("update honor_rules set name = 'Verdienstzeichen' where id = %s", rule)
            got = cli.order(c, "vera", 30, {"rule_id": rule}, ("Löscht die Regel „Verdienstzeichen“", "Ehrungen der Mitglieder bleiben"))
            c.eq("Antwort", got, {"deleted": True, "id": rule})
            c.eq("Regeln der Kette in cai.member.23", sorted(r["name"] for r in cli.read(c, "vera", 23, {"chain_id": self.chain()}).get("rules", [])), ["Goldene Ehrennadel", "Silberne Ehrennadel"])
            c.eq("Regeln der Kette danach", sorted(r["name"] for r in rows("select name from honor_rules where honor_chain_id = %s and deleted_at is null", self.chain())), ["Goldene Ehrennadel", "Silberne Ehrennadel"])
            c.eq("Ehrungen", len(rows("select 1 from member_honors where deleted_at is null")), kept)
        with self.run.step("vera", "KETTE-2", "Eine Kette mit ihren Regeln löschen (26)") as (c, out):
            chain, kept = self.chain(), len(rows("select 1 from member_honors where deleted_at is null"))
            add = lambda: cli.write(c, "vera", 28, {"rule": {"honor_chain_id": chain, "name": "Diamantnadel", "min_years": 60}})  # noqa: E731
            out["geändert"] = cli.refused(c, "vera", 26, {"chain_id": chain}, "CONFLICT", "honor_preview_outdated", between=add).said
            got = cli.order(c, "vera", 26, {"chain_id": chain}, ("Löscht die Ehrungskette „Vereinstreue“ mit 3 Regeln", "Silberne Ehrennadel", "Goldene Ehrennadel", "Diamantnadel", "bleiben"), ("deletes", 4))
            c.eq("Antwort", got, {"deleted": True, "id": chain})
            c.eq("Kette und Regeln", (one("select deleted_at is not null as gone from honor_chains where id = %s", chain)["gone"], len(rows("select 1 from honor_rules where honor_chain_id = %s and deleted_at is null", chain))), (True, 0))
            c.eq("Ehrungen bleiben", len(rows("select 1 from member_honors where deleted_at is null")), kept)
            c.eq("Ketten in der Liste", sorted(x["name"] for x in cli.read(c, "vera", 22, {})), ["Fußballtreue", "Runde Geburtstage"])

    # ------------------------------------------------------------------- over everything

    def summary(self, refused: str, hosts: str) -> None:
        import re

        with self.run.step("alle", "ALLE-1", "Jede Aktion mindestens einmal erfolgreich") as (c, out):
            want, done = W["ALLE-1"], {}
            for _, order, o in self.cli.seen:
                if o.code == 0 and isinstance(o.body, dict):
                    key = "vorschau" if o.preview else "ausgeführt"
                    action = int((o.body.get("action_id") or order.split(" ")[2]).split(".")[2])
                    done.setdefault(action, set()).add(key)
            c.eq("erfolgreich", sorted(a for a, how in done.items() if "ausgeführt" in how), sorted(want["mit_bestaetigung"] + want["ohne_bestaetigung"] + want["lesend"]))
            c.eq("mit Bestätigung", sorted(a for a, how in done.items() if "vorschau" in how), want["mit_bestaetigung"])
        with self.run.step("alle", "TEXT-1", "Alle Vorschauen, Ablehnungen und Hinweise als Text gelesen") as (c, out):
            words = re.compile(r"\b[a-z]+_[a-z_]+\b|\b(?:the|not found|missing|permission|honor|member|must|failed|invalid|error|undefined|null|none)\b", re.I)
            texts = {}
            for _, _, o in self.cli.seen:
                for kind, text in (("vorschau", o.preview), ("ablehnung", o.said), ("hinweis", (o.result or {}).get("next_step") if isinstance(o.result, dict) else None)):
                    if text:
                        texts.setdefault((kind, text), o)
            for kind, text in texts:
                plain = re.sub(r"cai\.member\.\d+\.\w+|\b(?:certificate|invitation)_file_id\b" if kind == "hinweis" else r"cai\.member\.\d+\.\w+", "", text)
                c.eq(f"{kind}: Kennung oder fremde Wörter in „{text[:160]}“", (bool(ID.search(plain)), words.findall(plain)), (False, []))
                c.ok(f"{kind}: ganzer Satz „{text[-60:]}“", text.rstrip()[-1:] in ".!?)“", text)
            out["texte"] = sorted(f"{k}: {t}" for k, t in texts)
        self.run.keep("rohdaten", "texte.txt", "\n".join(sorted(f"{k}: {t}" for k, t in texts)) + "\n")
        with self.run.step("alle", "NETZ-1", "Wohin CLI, Connector und Dienst gefragt haben") as (c, out):
            c.eq("Adressen außerhalb", sorted(set(refused.splitlines())), [])
            c.eq("Rechner außerhalb", [x for x in hosts.splitlines() if "REFUSED" in x], [])
            c.eq("Fragen, die es hier nicht gibt", sorted(set(state()["unknown"])), [])
            out["orte"] = sorted({x.split(" ")[1].split(":")[0] for x in hosts.splitlines()})


ORDER = ("chains", "rules", "due", "single", "delete", "awards", "plannings", "documents", "rights", "foreign", "partial", "planned_awards", "remove")
