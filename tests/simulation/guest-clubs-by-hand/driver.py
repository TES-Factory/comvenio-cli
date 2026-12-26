"""Simulation 2026-12-24-6/SIM6: guest clubs over the CLI (guest clubs v6.1 § 7).

The tool sets of the connector with the real API client (cli.ts) against a real event-service on PostgreSQL with a set
clock. A checkout before v6.1 (`alt`) makes the festival of the event-service's own simulation and shows that a new field
is refused, not dropped; the checkout to be tested (`neu`) then starts on the same database. What was stored is read past
the CLI, over the routes. The other services are a local stub; no call leaves this machine, no value belongs to a real
club or person. Expected values: erwartung.json, calculated by hand from the contract before the first run.

    python driver.py --run <run folder> --neu <checkout of the event-service> --alt <checkout before v6.1>
        --pg <url of a server database> --bun <bun> [--gegenprobe]
--gegenprobe drops the new fields on their way to the service, as an older service would: this run has to report deviations.
Writes protokoll.jsonl, befunde.jsonl and rohdaten/. Exit 0 without deviations and with every planned step.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import socketserver
import subprocess
import sys
import threading
from pathlib import Path

import psycopg2

HERE = Path(__file__).resolve().parent
E = json.loads((HERE / "erwartung.json").read_text(encoding="utf-8"))
GC = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond"
OG, TB = "cai.event.33.own_group_get_set", "cai.event.34.table_suggest_confirm"
DATABASE = "sim_guest_club_cli"
DEADLINE = "2027-08-01T12:00:00+02:00"
MARKS = {"side", "at"}


def load(checkout: str):
    """The festival, the stub and the protocol of the event-service's own simulation."""
    path = Path(checkout).resolve() / "tests" / "simulation" / "guest_club_by_hand" / "treiber.py"
    spec = importlib.util.spec_from_file_location("by_hand_driver", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def leaves(value, at=""):
    if isinstance(value, (dict, list)):
        for key, item in value.items() if isinstance(value, dict) else enumerate(value):
            yield from leaves(item, f"{at}.{key}")
    else:
        yield at, value


def told(text: str | None, parts: list) -> dict:
    return {part: part in (text or "") for part in parts}


class Cli:
    def __init__(self, args, base):
        self.base, self.args, self.sent = base, args, []
        self.process = subprocess.Popen([args.bun, str(HERE / "cli.ts"), f"http://127.0.0.1:{args.port}", f"http://127.0.0.1:{args.stub_port}"],
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=(Path(args.run) / "rohdaten" / "cli.txt").open("w", encoding="utf-8"),
                                        cwd=HERE.parents[2], encoding="utf-8")

    def __call__(self, action, operation, who="festbuero", confirm=True, **values) -> dict:
        seats = self.base.seats
        order = {"action": action, "input": {"operation": operation, **values}, "token": seats.token(who), "subject": seats.USER[who],
                 "club": seats.CLUB_OF[who], "confirm": confirm}
        self.process.stdin.write(json.dumps(order) + "\n")
        self.process.stdin.flush()
        line = self.process.stdout.readline()
        if not line:
            raise SystemExit("the CLI ended, see rohdaten/cli.txt")
        answer = json.loads(line)
        self.sent += [{"operation": f"{action.split('.', 3)[2]} {operation}", **w} for w in answer["writes"]]
        return answer

    def stop(self):
        self.process.stdin.close()
        self.process.wait(30)


class Scenes:
    def __init__(self, f, cli, base):
        self.f, self.cli, self.base, self.seats = f, cli, base, base.seats

    def check(self, *args):
        self.f.check(*args)

    def enter(self, name=None, **club):
        answer = self.cli(GC, "enter", event_id=self.f.fest, guest_club=club)
        if answer["result"] and name:
            self.f.id[name] = answer["result"]["id"]
        return answer

    def invite(self, name=None, **club):
        answer = self.cli(GC, "invite", event_id=self.f.fest, guest_club=club)
        if answer["result"] and name:
            self.f.id[name] = answer["result"]["id"]
        return answer

    def update(self, name, confirm=True, **changes):
        return self.cli(GC, "update", confirm=confirm, event_id=self.f.fest, guest_club_id=self.f.id[name], changes=changes)

    def groups(self, change=None, new=(), drop=()):
        """As a caller does it: read, change, write the whole list with the version."""
        read = self.cli(OG, "get", event_id=self.f.fest)["result"]
        keep = ("id", "label", "persons", "needs_tables", "public_on_map", "orders")
        rows = [{**{k: g[k] for k in keep}, **(change or {}).get(g["label"], {})} for g in read["groups"]]
        return self.cli(OG, "set", event_id=self.f.fest, version=read["version"], groups=[*rows, *new])

    # --- before v6.1 -------------------------------------------------------------------------------------------------
    def older_service(self):
        part, f = E["aelterer_dienst"], self.f
        f.clock("2027-06-02")
        before = {"zeilen": f.rows(), "gruppen": f.groups()}
        got = {"eintragen": self.enter(external_club_name="Alpenkranz", reserved_seats=30),
               "brief": self.invite(delivery="letter", external_club_name="Alpenkranz", address_source="club_website", response_deadline=DEADLINE),
               "mail mit Plätzen": self.invite(external_email="alpenkranz@example.org", external_club_name="Alpenkranz", address_source="club_website", reserved_seats=5),
               "ändern": self.update("Schützen", reserved_seats=20), "umbenennen": self.update("Schützen", club_name="Altschützen"),
               "Gruppe": self.groups({"Festdamen": {"reserved_seats": 16}})}
        self.check("CLI-8", "festbuero", "jede neue Angabe: „Dienst zu alt“, nichts gesendet", {k: [part["grund"], 0] for k in got},
                   {k: [(a["error"] or {}).get("detail"), len(a["writes"])] for k, a in got.items()})
        self.check("CLI-8", "festbuero", "Gästeliste und Gruppen unverändert", before, {"zeilen": f.rows(), "gruppen": f.groups()})
        known = self.update("Schützen", notes="Fahne kommt mit")
        self.check("CLI-8", "festbuero", "eine bekannte Angabe geht wie bisher", part["bekannt"],
                   {"geaendert": (known["result"] or {}).get("changed"), "gefragt": known["asked"], "gespeichert": f.rows()["Schützen"]["notes"]})

    # --- enter -------------------------------------------------------------------------------------------------------
    def entering(self):
        part, f = E["eintragen"], self.f
        f.clock("2027-06-10")
        mails, before = len(self.base.Neighbours.mails), len(f.rows())
        full = {**part["senden"], "day_arrivals": [{"day_event_id": f.day["Festsonntag"], "arrival_at": "2027-08-08T09:30:00+02:00"}]}
        shown = self.cli(GC, "enter", confirm=False, event_id=f.fest, guest_club=full)
        self.check("CLI-1", "festbuero", "Vorschau: sagt es in Worten und schreibt nichts", {"worte": {w: True for w in part["vorschau"]}, "gesendet": 0, "neue_zeilen": 0},
                   {"worte": told(shown["preview"], part["vorschau"]), "gesendet": len(shown["writes"]), "neue_zeilen": len(f.rows()) - before})
        done, small = self.enter("Bergwacht", **full), self.enter("Alpenkranz", external_club_name="  Alpenkranz ")
        self.check("CLI-1", "festbuero", "zwei Vereine eingetragen, je eine Anfrage", {"antworten": [[201], [201]], "gefragt": [True, True], "vor_der_Bestaetigung": [0, 0]},
                   {"antworten": [[w["status"] for w in a["writes"]] for a in (done, small)], "gefragt": [a["asked"] for a in (done, small)], "vor_der_Bestaetigung": [a["before"] for a in (done, small)]})
        for name in ("Bergwacht", "Alpenkranz"):
            self.check("CLI-1", "festbuero", f"{name}: am Dienst gelesen", part[name], f.row(name, part[name]) if name in f.rows() else "nicht eingetragen")
        self.check("CLI-1", "festbuero", "Herkunft am Dienst", {k: "host 2027-06-10 festbuero" for k in part["herkunft"]}, f.marks("Bergwacht"))
        self.check("CLI-1", "festbuero", "Antwort der CLI", part["antwort"], {k: done["result"].get(k) for k in part["antwort"]} if done["result"] else done["error"])
        arrival = f.rows()["Bergwacht"]["day_arrivals"]
        self.check("CLI-1", "festbuero", "Ankunft am Sonntag, Tischgäste, keine Mail", {"ankunft": [part["ankunft_sonntag"]], "tischgaeste": part["tischgaeste"], "mails": 0},
                   {"ankunft": [self.base.utc(a["arrival_at"]) for a in arrival], "tischgaeste": f.guests(), "mails": len(self.base.Neighbours.mails) - mails})

    def inviting(self):
        part, f = E["einladen"], self.f
        f.clock("2027-06-12")
        mails = len(self.base.Neighbours.mails)
        letter = self.invite("Trachtenbund", delivery="letter", external_club_name="Trachtenbund", address_source="personal_contact", response_deadline=DEADLINE, reserved_seats=25)
        after_letter = len(self.base.Neighbours.mails) - mails
        mail = self.invite("Musikverein", external_email="musikverein@example.org", external_club_name="Musikverein", address_source="club_website", response_deadline=DEADLINE, reserved_seats=12)
        partner = self.invite("Partner", invited_club_id=self.base.PARTNER_CLUB, response_deadline=DEADLINE, reserved_seats=8)
        got = {"Trachtenbund": letter, "Musikverein": mail, "Partner": partner}
        self.check("CLI-2", "festbuero", "Brief, Mail und Comvenio-Verein mit freigehaltenen Plätzen", part["gespeichert"],
                   {n: f.row(n, part["gespeichert"][n]) if a["result"] else a["error"] for n, a in got.items()})
        self.check("CLI-2", "festbuero", "Mails: keine beim Brief, eine bei der Mail", {"brief": 0, "gesamt": 1}, {"brief": after_letter, "gesamt": len(self.base.Neighbours.mails) - mails})
        for name, words in part["vorschau"].items():
            self.check("CLI-2", "festbuero", f"Vorschau {name}", {w: True for w in words}, told(got[name]["preview"], words))
        self.check("CLI-2", "festbuero", "kein Code in Antwort und Vorschau des Briefs", {"code": 0, "code_state": "none"},
                   {"code": json.dumps(letter).count("#token="), "code_state": (letter["result"] or {}).get("code_state")})

    # --- update ------------------------------------------------------------------------------------------------------
    def changing(self):
        part, f = E["aendern"], self.f
        f.clock("2027-06-15")
        for step in part["schritte"]:
            answer = self.update(step["verein"], **step["senden"])
            result = answer["result"] or {}
            self.check("CLI-3", "festbuero", step["was"], {"geaendert": step["geaendert"], "gefragt": step.get("gefragt", False), "gespeichert": step["danach"]},
                       {"geaendert": result.get("changed", answer["error"]), "gefragt": answer["asked"], "gespeichert": f.row(step["verein"], step["danach"])})
            if "vorschau" in step:
                self.check("CLI-3", "festbuero", f"Vorschau: {step['was']}", {w: True for w in step["vorschau"]}, told(answer["preview"], step["vorschau"]))
        self.check("CLI-3", "anonym", "öffentliche Festseite nennt nur den freigegebenen Verein", part["festseite"], f.public()["festseite"])

    def refusals(self):
        part, f = E["ablehnen"], self.f
        f.clock("2027-06-18")
        before = f.rows()
        letter = {"delivery": "letter", "address_source": "club_website", "response_deadline": DEADLINE}
        got = {
            "Name doppelt, von Hand": self.enter(external_club_name=" BERGWACHT  unterdorf"),
            "Name doppelt, Brief": self.invite(external_club_name="Bergwacht Unterdorf", **letter),
            "auf einen vorhandenen Namen umbenennen": self.update("Alpenkranz", club_name="schützen"),
            "weniger Plätze als Personen": self.update("Bergwacht", reserved_seats=10),
            "Eintrag mit weniger Plätzen als Personen": self.enter(external_club_name="Neu", attendee_count=20, reserved_seats=10),
            "Comvenio-Verein umbenennen": self.update(self.base.ACCOUNT, club_name="Anders"),
            "Tischdecke eines eingeladenen Vereins": self.update(self.base.MAIL, cloth_color="#112233"),
            "eingeladenen Verein öffentlich nennen": self.update(self.base.MAIL, table_public=True, club_agreed=True),
            "öffentlich nennen ohne Einverständnis": self.update("Alpenkranz", table_public=True),
            "Fahnenplatz ohne Fahne": self.update("Alpenkranz", flag_slot=3),
            "Fahnenplatz vergeben": self.update("Alpenkranz", flag_delegation=True, flag_slot=7),
            "erneut senden ohne Mailadresse": self.cli(GC, "resend", event_id=f.fest, guest_club_id=f.id["Alpenkranz"]),
        }
        name_of = {v: k for k, v in f.id.items()}

        def reason(answer):
            detail = (answer["error"] or {}).get("detail") or "kein Fehler"
            for i, name in name_of.items():
                detail = detail.replace(i, name)
            return detail
        self.check("CLI-4", "festbuero", "jede Ablehnung mit ihrem Grund", part["gruende"], {k: reason(a) for k, a in got.items()})
        self.check("CLI-4", "festbuero", "jeder Grund hat einen eigenen deutschen Satz ohne Namen", {k: [True, False] for k in got},
                   {k: ["Es wurde nichts" in (a["error"] or {}).get("text", ""), "Bergwacht" in (a["error"] or {}).get("text", "")] for k, a in got.items()})
        self.check("CLI-4", "festbuero", "nichts hat sich geändert", before, f.rows())
        twice = self.enter("Schützen 2", external_club_name="Schützen", allow_same_name=True)
        self.check("CLI-4", "festbuero", "bewusst ein zweiter Verein mit gleichem Namen", part["bewusst"],
                   {"antwort": [w["status"] for w in twice["writes"]], "schuetzen": sum(r["club_name"] == "Schützen" for r in f.rows().values())})

    # --- own groups, tables -------------------------------------------------------------------------------------------
    def tables(self):
        part, f = E["gruppen"], self.f
        f.clock("2027-06-20")
        for step in part["schritte"]:
            answer = self.groups(step["senden"])
            self.check("CLI-5", "festbuero", step["was"], {"gespeichert": step["danach"], "antwort": step["danach"]},
                       {"gespeichert": f.group_seats(), "antwort": {g["label"]: [g["persons"], g.get("reserved_seats"), g.get("seats_needed")] for g in answer["result"]["groups"]}
                        if answer["result"] else answer["error"]})
            if "vorschau" in step:
                self.check("CLI-5", "festbuero", f"Vorschau: {step['was']}", {w: True for w in step["vorschau"]}, told(answer["preview"], step["vorschau"]))
        low = self.groups({"Helfer": {"reserved_seats": 5}})
        self.check("CLI-5", "festbuero", "zu wenige Plätze: die Position der Gruppe statt ihres Namens", {"grund": part["grund"], "name": False},
                   {"grund": (low["error"] or {}).get("detail", ""), "name": "Helfer" in json.dumps(low["error"], ensure_ascii=False)})
        answer = self.cli(TB, "suggest", event_id=f.day["Festsonntag"], plan_id=f.plan)["result"]
        self.check("CLI-5", "festbuero", "Tischvorschlag: Personen, gebrauchte Plätze, Tische je Partei", part["vorschlag"],
                   {"parteien": {a["name"]: [a["persons"], a.get("seats_needed"), len(a["table_ids"])] for a in answer["assignments"]}, "gebraucht": answer["seats_needed"], "fehlt": answer["unassigned"]})
        chosen = [a for a in answer["assignments"] if a["name"] == self.base.ACCOUNT]
        confirmed = self.cli(TB, "confirm", event_id=f.day["Festsonntag"], plan_id=f.plan, version=answer["version"],
                             assignments=[{"party": {k: v for k, v in a["party"].items() if v}, "table_ids": a["table_ids"]} for a in chosen])
        self.check("CLI-5", "festbuero", "Tische des Nachbarvereins zuweisen", {"tische": part["tische"]}, {"tische": f.rows()[self.base.ACCOUNT]["seated_tables"] if confirmed["result"] else confirmed["error"]})

    # --- reading ------------------------------------------------------------------------------------------------------
    def reading(self):
        part, f = E["lesen"], self.f
        f.clock("2027-06-25")
        contact = {"contact_kind": "function", "contact_label": "Festbüro", "contact_phone": "000", "contact_onsite_text": "Zelteingang", "other_days_text": "Kommt gern"}
        f.put(f"/events/{f.fest}/guest-settings", contact, "festbuero").raise_for_status()
        item = {"day_event_id": f.day["Festsonntag"], "start_time": "2027-08-08T10:30:00+02:00", "title": "Weißwurstfrühstück", "audience": "all_guest_clubs", "note": "Marken an der Kasse"}
        f.put(f"/events/{f.fest}/guest-program", {"notes": [], "items": [item]}, "festbuero").raise_for_status()
        self.update(self.base.ACCOUNT, reserved_seats=1777, contact_name="Kontakt Probe", contact_phone="000111")
        served = f.rows()
        listed = self.cli(GC, "list", event_id=f.fest)["result"]
        name_of = {v: k for k, v in f.id.items()}
        self.check("CLI-6", "festbuero", "list: beide Zahlen je Verein wie am Dienst", {n: [r["attendee_count"], r["reserved_seats"], r["seats_needed"]] for n, r in served.items()},
                   {name_of.get(r["id"], r["club_name"]): [r.get("attendee_count"), r.get("reserved_seats"), r.get("seats_needed")] for r in listed})
        marks = {n: {k: m["side"] for k, m in (r["entry_marks"] or {}).items()} for n, r in served.items()}
        self.check("CLI-6", "festbuero", "list: Herkunft je Angabe wie am Dienst, ohne Benutzer", {"herkunft": marks, "felder": sorted(MARKS), "benutzer": []},
                   {"herkunft": {name_of.get(r["id"], r["club_name"]): {k: m["side"] for k, m in (r.get("entry_marks") or {}).items()} for r in listed},
                    "felder": sorted({k for r in listed for m in (r.get("entry_marks") or {}).values() for k in m}),
                    "benutzer": [w for w in (self.seats.USER["festbuero"], self.seats.USER["verwaltung"], "user_id") if w in json.dumps(listed)]})
        page = f.page(self.base.ACCOUNT)
        [own] = self.cli(GC, "mine", who="verein", event_id=f.fest)["result"]
        self.check("CLI-7", "gastverein", "mine: jeder Schlüssel des Dienstes kommt an, außer den maskierten Kontaktangaben", {"fehlt": part["maskiert"], "zusaetzlich": part["maskierte_form"]},
                   {"fehlt": sorted(set(page) - set(own)), "zusaetzlich": sorted(set(own) - set(page))})
        for key in part["neu"]:
            self.check("CLI-7", "gastverein", f"mine: {key} wie am Dienst", {key: page[key]}, {key: own.get(key, "fehlt")})
        self.check("CLI-7", "gastverein", "mine: gefüllte Stellen", part["gefuellt"],
                   {"kontakt": own["host_contact"], "programm": [[p["title"], p["for_us"], p["guest_note"]] for p in own["program"]], "festzug": [p["position"] for p in own["parades"]],
                    "aenderungen": sorted({c["group"] for c in own["changes"]}), "zugang": own["access"], "tische": len(own["my_tables"])})
        self.check("CLI-7", "gastverein", "mine: Volltextsuche nach der Zahl des Gastgebers und nach Benutzern", {"gefunden": []},
                   {"gefunden": [w for w in ("reserved_seats", "seats_needed", "entry_marks", self.seats.USER["festbuero"]) if w in json.dumps(own)] + [v for _k, v in leaves(own) if v == 1777]})

    # --- what went out ------------------------------------------------------------------------------------------------
    def bodies(self, env):
        """Each accepted write once more against the schema of the service, and each refused one that the schema takes."""
        sent = [w for w in self.cli.sent if w["body"] is not None]
        out = subprocess.run([sys.executable, str(HERE / "bodies.py")], input=json.dumps(sent), capture_output=True, text=True, encoding="utf-8", env=env, cwd=self.cli.args.neu)
        if out.returncode:
            raise SystemExit(f"bodies.py: {out.stderr[-600:]}")
        rows: dict = {}
        for write, verdict in zip(sent, json.loads(out.stdout), strict=True):
            row = rows.setdefault(write["operation"], {"schema": set(), "koerper": 0, "angenommen": 0, "schluessel": set(), "unbekannt": [], "abgelehnt": []})
            row["koerper"] += 1
            row["angenommen"] += write["status"] < 300
            row["schema"].add(verdict["schema"])
            row["schluessel"] |= set(write["body"]) | {f"groups[].{k}" for g in write["body"].get("groups") or [] for k in g}
            row["unbekannt"] += verdict["unknown"]
            row["abgelehnt"] += [verdict["refused"]] if verdict["refused"] else []
        rows = {k: {**v, "schema": sorted(v["schema"]), "schluessel": sorted(v["schluessel"])} for k, v in sorted(rows.items())}
        (Path(self.cli.args.run) / "rohdaten" / "koerper.json").write_text(json.dumps({"je_vorgang": rows, "gesendet": self.cli.sent}, ensure_ascii=False, indent=1), encoding="utf-8")
        self.check("CLI-9", "festbuero", "jeder gesendete Körper gegen das Schema des Dienstes: kein unbekannter Schlüssel, keiner abgelehnt", E["koerper"],
                   {k: {"schema": v["schema"], "unbekannt": v["unbekannt"], "abgelehnt": v["abgelehnt"], "angenommen": v["angenommen"] > 0} for k, v in rows.items()})


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    for name in ("run", "neu", "alt", "pg", "bun"):
        p.add_argument(f"--{name}", required=True)
    for name, port in (("port", 58430), ("stub-port", 58431), ("redis-port", 58432)):
        p.add_argument(f"--{name}", type=int, default=port)
    p.add_argument("--gegenprobe", action="store_true")
    args = p.parse_args()
    (Path(args.run) / "rohdaten").mkdir(parents=True, exist_ok=True)
    args.database = f"{args.pg.rsplit('/', 1)[0]}/{DATABASE}"
    os.environ.pop("SIM_ALLOW_DOUBLES", None)
    os.environ.pop("SIM_DROP_NEW_FIELDS", None)
    dropped, broken = args.gegenprobe, []
    if dropped:
        os.environ["SIM_DROP_NEW_FIELDS"] = "1"
    args.gegenprobe = False  # the switch of the event-service's simulation stays off
    base = load(args.neu)
    seats = base.seats

    class Neighbours(base.Neighbours):
        def answer(self, service, seg, body):
            if service == "club" and seg == ["friendships", "check"]:  # the preview of an invitation asks the same as the service
                return 200, {"can_interact": True}
            return super().answer(service, seg, body)

    server = psycopg2.connect(args.pg)
    server.autocommit = True

    def database(*statements):
        with server.cursor() as cur:
            for statement in statements:
                cur.execute({"DROP": f"DROP DATABASE IF EXISTS {DATABASE} WITH (FORCE)", "CREATE": f"CREATE DATABASE {DATABASE}"}[statement])

    socketserver.ThreadingTCPServer.daemon_threads = True
    for made in (seats.Stub(("127.0.0.1", args.stub_port), Neighbours), socketserver.ThreadingTCPServer(("127.0.0.1", args.redis_port), seats.Redis)):
        threading.Thread(target=made.serve_forever, daemon=True).start()
    run = seats.Run(Path(args.run))
    f = base.Festival(run)
    cli = Cli(args, base)
    s = Scenes(f, cli, base)
    env = {**os.environ, "DATABASE_URL": args.database, "INTERNAL_API_KEY": seats.KEY, "JWT_SECRET": seats.SECRET, "JWT_REFRESH_SECRET": seats.SECRET, "PYTHONUTF8": "1"}
    planned = (("alt", (lambda: seats.build(f), s.older_service)),
               ("neu", (s.entering, s.inviting, s.changing, s.refusals, s.tables, s.reading, lambda: s.bodies(env))))
    database("DROP", "CREATE")
    try:
        for n, (stand, scenes) in enumerate(planned, 1):
            f.s = seats.Service(args, stand, n)
            try:
                for scene in scenes:
                    try:
                        scene()
                    except (KeyError, IndexError, TypeError) as missing:
                        if not dropped:
                            raise
                        # the counter-check: without the new fields a club was never entered, the rest of this scene has nothing to read
                        broken.append(f"{scene.__name__}: {missing!r}")
            finally:
                f.s.stop()
    finally:
        cli.stop()
        database("DROP")
        (Path(args.run) / "rohdaten" / "unbekannte-aufrufe.json").write_text(json.dumps(base.Neighbours.unknown, indent=1), encoding="utf-8")
    for subject, (steps, values, wrong) in sorted(run.tally.items()):
        print(f"{subject}: {steps} checks, {values} values, {wrong} deviations")
    for scene in broken:
        print(f"cut short: {scene}")
    print(f"total: {run.steps} of {E['schritte']} planned steps, {sum(t[1] for t in run.tally.values())} values, {sum(t[2] for t in run.tally.values())} deviations")
    return 1 if run.findings or run.steps != E["schritte"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
