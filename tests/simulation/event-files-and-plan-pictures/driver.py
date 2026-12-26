"""Simulation 2026-12-24-7: files of an event, pictures of the site plan and the places of an event over the CLI.

The CLI and the connector (cli.ts) against a real event-service on PostgreSQL with a set clock: title picture and flyer
(cai.event.22 asset_upload), the site plan as picture (cai.plan.11 export, .12 illustrate, .13 compose), drawn by the
browser of this computer from a built web app, and the places of an event (cai.event.15). What was stored is read past
the CLI, over the routes; the pictures are measured point by point. The other services are a local stub, no call leaves
this machine, no value belongs to a real club or person. Expected values: erwartung.json, calculated by hand from
contract and code before the first run; nothing here calculates one.

    python driver.py --run <run folder> --service <checkout of the event-service> --web <built web app>
        --pg <url of a server database> --bun <bun> [--cli <comvenio-cli before the change>]
--cli runs the same scenes with another state of the CLI: the counter-check, whose run has to report deviations.
Writes protokoll.jsonl, befunde.jsonl, sicht/ and rohdaten/. Exit 0 without deviations and with every planned step.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import re
import shutil
import socketserver
import subprocess
import threading
from collections import Counter
from pathlib import Path
from urllib.parse import urlparse

import psycopg2
from jose import jwt
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
E = json.loads((HERE / "erwartung.json").read_text(encoding="utf-8"))
ASSET = "cai.event.22.design_theme_and_asset_workflows"
PLACES = "cai.event.15.resource_list_add_set_remove_link_show_link_update_link_delete_usage_u"
EXPORT, ILLUSTRATE, COMPOSE = "cai.plan.11.export", "cai.plan.12.illustrate", "cai.plan.13.compose"
DATABASE = "sim_event_files_cli"
MAGENTA, RED, YELLOW, NIGHT = (255, 0, 255), (198, 40, 40), (255, 214, 10), (18, 32, 74)


def load(checkout: str):
    """The stub, the protocol and the start of the service of the event-service's own simulation."""
    path = Path(checkout).resolve() / "tests" / "simulation" / "guest_club_seats" / "treiber.py"
    spec = importlib.util.spec_from_file_location("seats_driver", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def told(text: str | None, parts: list) -> dict:
    return {part: part in (text or "") for part in parts}


def rect(x: float, y: float, w: float, h: float) -> str:
    right, top = round(x + w, 6), round(y + h, 6)
    return json.dumps({"type": "Polygon", "coordinates": [[[x, y], [right, y], [right, top], [x, top], [x, y]]]})


def near(colour, wanted, distance=40) -> bool:
    return all(abs(a - b) <= distance for a, b in zip(colour[:3], wanted, strict=True))


class Files:
    """The picture files a person would choose, made here: each with its own content."""

    def __init__(self, folder: Path):
        folder.mkdir(parents=True, exist_ok=True)
        self.folder, self.names = folder, {}
        for n, name in enumerate(("titel-1.png", "titel-2.jpg", "titel-3.webp", "titel-4.png")):
            image = Image.new("RGB", (1200, 630), (40 + 50 * n, 90, 140))
            ImageDraw.Draw(image).ellipse((400, 115, 800, 515), fill=(240, 200, 60 + 40 * n))
            image.save(folder / name)
        Image.new("RGB", (595, 842), (200, 60, 60)).save(folder / "flyer.pdf")
        # What a person's own image model would give back: one wide, one high picture, both without any text.
        Image.new("RGB", (1200, 900), NIGHT).save(folder / "bild-breit.png")
        Image.new("RGB", (600, 900), NIGHT).save(folder / "bild-hoch.jpg", quality=95)
        for path in folder.iterdir():
            self.names[hashlib.sha256(path.read_bytes()).hexdigest()] = path.name

    def size(self, name: str) -> int:
        return (self.folder / name).stat().st_size


def neighbours(seats, places: dict):
    class Neighbours(seats.Neighbours):
        """The other services, with the file storage of the content-service and the places of the object-service."""
        files: dict[str, dict] = {}
        full = False
        issued = 0

        def answer(self, service, seg, body):
            if service == "object" and seg[:2] == ["internal", "clubs"] and seg[-1] == "locations":
                own = places if seg[2] == seats.CLUB else {}
                return 200, {kind: [{"id": i} for i in own.get(kind, [])] for kind in ("buildings", "rooms", "objects")}
            if service == "club" and seg[:2] == ["public", "clubs"] and seg[-1] == "profile":
                return 200, {"id": seg[2], "name": "Probeverein", "logo_url": None}
            if service == "member" and seg == ["members", "me", "clubs"]:
                who = seats.NAME.get(jwt.get_unverified_claims(self.headers["Authorization"].split(" ")[1])["sub"])
                return 200, [{"club_id": seats.CLUB_OF[who]}]
            if service == "content" and seg == ["files", "presign-upload"]:
                if Neighbours.full:
                    return 413, {"detail": "Quota exceeded"}
                Neighbours.issued += 1
                i = seats.ident(f"file {Neighbours.issued}")
                self.files[i] = {"wish": body, "finalized": False}
                host = self.headers["Host"]
                return 200, {"file_id": i, "object_key": f"sim/{i}", "upload_url": f"http://{host}/storage/{i}"}
            if service == "content" and seg[:1] == ["files"] and seg[-1] == "finalize":
                self.files[seg[1]]["finalized"] = True
                return 200, {"id": seg[1]}
            return super().answer(service, seg, body)

        def do_PUT(self):
            _, service, *seg = urlparse(self.path).path.split("/")
            if service != "storage":
                return self._handle()
            data = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            self.files[seg[0]].update(sha256=hashlib.sha256(data).hexdigest(), content_type=self.headers.get("Content-Type"), size=len(data))
            self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()
    return Neighbours


class Cli:
    def __init__(self, args, seats):
        self.seats, self.log = seats, (Path(args.run) / "rohdaten" / "cli.jsonl").open("w", encoding="utf-8")
        self.process = subprocess.Popen(
            [args.bun, str(HERE / "cli.ts"), args.cli or str(HERE.parents[2]), f"http://127.0.0.1:{args.port}", f"http://127.0.0.1:{args.stub_port}", args.web],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=(Path(args.run) / "rohdaten" / "cli.txt").open("w", encoding="utf-8"), cwd=HERE.parents[2], encoding="utf-8")

    def order(self, action, who, **line) -> dict:
        line = {"kind": "tool", "confirm": True, "action": action, "token": self.seats.token(who), "subject": self.seats.USER[who], "club": self.seats.CLUB_OF[who], **line}
        self.process.stdin.write(json.dumps(line) + "\n")
        self.process.stdin.flush()
        text = self.process.stdout.readline()
        if not text:
            raise SystemExit("the CLI ended, see rohdaten/cli.txt")
        answer = json.loads(text)
        self.log.write(json.dumps({"order": {k: v for k, v in line.items() if k != "token"}, "answer": answer}, ensure_ascii=False) + "\n")
        self.log.flush()
        return answer

    def __call__(self, action, who="festbuero", confirm=True, out=None, image=None, **values) -> dict:
        return self.order(action, who, input=values, confirm=confirm, **({"out": str(out)} if out else {}), **({"image": str(image)} if image else {}))

    def upload(self, path, who="festbuero", lose=False, **values) -> dict:
        return self.order(ASSET, who, kind="upload", path=str(path), lose=lose, input={"operation": "asset_upload", **values})

    def stop(self):
        self.process.stdin.close()
        self.process.wait(60)
        self.log.close()


class Scenes:
    def __init__(self, run_folder: Path, f, cli, seats, stub, files: Files):
        self.folder, self.f, self.cli, self.seats, self.stub, self.files = run_folder, f, cli, seats, stub, files
        self.event, self.plan, self.zone, self.area, self.marker, self.place = {}, {}, {}, {}, {}, {}

    def check(self, subject, what, expected, measured, role="festbuero", **fields):
        self.f.run.check(subject, self.f.now, role, what, expected, measured, **fields)

    def noon(self, day):
        self.f.clock(day)

    # --- the festival, as its planner makes it ---------------------------------------------------------------------------
    def build(self):
        f, club, department = self.f, self.seats.CLUB, self.seats.DEPARTMENT
        self.noon("2027-05-01")

        def event(title, start, end, scope="public", status="confirmed", parent=None, who="verwaltung", days=False):
            self.event[title] = f.made("POST", "/events/", {
                "title": title, "club_id": self.seats.CLUB_OF[who], "department_id": department, "visibility_scope": scope, "status": status, "start_time": start, "end_time": end,
                "event_type": "party", "event_complexity": "multi_day" if days else "simple", "organizer_type": "member", "location": "Festplatz",
                "parent_event_id": self.event.get(parent)}, who=who)["id"]

        event("Frühlingsfest", "2027-06-18T14:00:00+02:00", "2027-06-20T22:00:00+02:00", days=True)
        event("Aufbau", "2027-06-18T14:00:00+02:00", "2027-06-18T20:00:00+02:00", scope="member", parent="Frühlingsfest")
        event("Samstag", "2027-06-19T10:00:00+02:00", "2027-06-19T23:00:00+02:00", parent="Frühlingsfest")
        event("Chorprobe", "2027-06-19T10:00:00+02:00", "2027-06-19T12:00:00+02:00", scope="member", status="planned")
        event("Vereinsabend", "2027-06-19T18:00:00+02:00", "2027-06-19T22:00:00+02:00", scope="member", status="draft")
        event("Herbstfest", "2027-10-02T14:00:00+02:00", "2027-10-02T22:00:00+02:00", status="draft")
        event("Nachbarfest", "2027-06-26T14:00:00+02:00", "2027-06-26T22:00:00+02:00", who="verein")
        fest, day = self.event["Frühlingsfest"], self.event["Samstag"]

        for name, public, geometry in (("Festzelt", True, None), ("Sanitätszelt", True, None), ("Kasse innen", False, None),
                                       ("Biergarten", True, rect(11.502, 48.100, 0.002, 0.001)), ("Lager alt", False, rect(11.514, 48.107, 0.002, 0.001))):
            self.area[name] = f.made("POST", "/events/areas/", {"event_id": fest, "club_id": club, "name": name, "is_public": public,
                                                                **({"geometry": geometry, "crs_mode": "geo"} if geometry else {})})["id"]
        geo = {"crs_mode": "geo", "center_lat": 48.1025, "center_lng": 11.505, "zoom": 17}
        for owner, name, order, more in (
                ("Frühlingsfest", "Festplatz Süd", 10, geo),
                ("Frühlingsfest", "Halle", 20, {"crs_mode": "image", "background_type": "image", "image_width": 1200, "image_height": 900, "real_width_m": 24, "real_height_m": 18}),
                ("Aufbau", "Aufbauplan", 30, geo), ("Herbstfest", "Entwurfsplan", 10, geo)):
            self.plan[name] = f.made("POST", f"/events/{self.event[owner]}/map-plans", {"name": name, "sort_order": order, **more})["id"]

        def zone(plan, name, geometry, **more):
            self.zone[name] = f.made("POST", "/events/map-zones", {"plan_id": self.plan[plan], "name": name, "geometry": geometry, **more})["id"]

        south = "Festplatz Süd"
        zone(south, "Festzelt", rect(11.502, 48.102, 0.004, 0.002), color="#2e7d32", area_id=self.area["Festzelt"], length_m=40, width_m=20)
        zone(south, "Bühne", rect(11.506, 48.104, 0.002, 0.001), color="#c62828", label_x=11.507, label_y=48.1042)
        zone(south, "Parkplatz", rect(11.500, 48.100, 0.002, 0.001), color="#1565c0")
        zone(south, "Festzug", json.dumps({"type": "LineString", "coordinates": [[11.500, 48.1012], [11.506, 48.1016], [11.510, 48.1014]]}), color="#ef6c00", shape_type="polyline")
        # A public area with a further link to an internal one: guests see the place, but not the name.
        zone(south, "Sanitätszelt an der Kasse", rect(11.508, 48.100, 0.002, 0.001), color="#6a1b9a", area_id=self.area["Sanitätszelt"])
        f.made("POST", f"/events/map-zones/{self.zone['Sanitätszelt an der Kasse']}/areas", {"area_id": self.area["Kasse innen"]})
        # Internal: outside of everything public, in a colour nothing else has. If it leaked, the frame would grow as well.
        zone(south, "Kassenlager", rect(11.512, 48.106, 0.002, 0.001), color="#ff00ff", area_id=self.area["Kasse innen"])
        zone("Halle", "Theke", rect(120, 90, 360, 180), color="#2e7d32", crs_mode="image")
        zone("Halle", "Tanzfläche", rect(600, 450, 480, 360), color="#c62828", crs_mode="image")
        for name in ("Aufbauplan", "Entwurfsplan"):
            zone(name, f"Zone {name}", rect(11.500, 48.100, 0.002, 0.001), color="#2e7d32")

        def marker(plan, name, kind, **more):
            self.marker[name or kind] = f.made("POST", "/events/map-markers", {"event_id": fest, "plan_id": self.plan[plan], "marker_type": kind, "label": name, **more})["id"]

        marker(south, "Toiletten", "toilet", lat=48.103, lng=11.509)
        marker(south, None, "parking", lat=48.103, lng=11.501)
        marker(south, "Tresor", "info", lat=48.1065, lng=11.513, is_public=False)
        marker("Halle", "Eingang", "entrance", pos_x=600, pos_y=45)
        for owner, number, lng in ((fest, 1, 11.503), (fest, 2, 11.504), (day, 3, 11.505)):
            f.made("POST", "/events/tables", {"event_id": owner, "plan_id": self.plan[south], "number": number, "capacity": 8, "lat": 48.1025, "lng": lng})

    # --- cai.event.22 asset_upload -----------------------------------------------------------------------------------------
    def stored_files(self, title="Frühlingsfest", who="verwaltung") -> dict:
        """What the event page would show: the asset per kind and the linked files, by the name of the file on this computer."""
        name = lambda i: self.files.names.get(self.stub.files.get(i, {}).get("sha256"), "unbekannt")  # noqa: E731
        path = f"/events/{self.event[title]}"
        linked = self.f.made("GET", f"{path}/attachments", who=who)
        return {"am_event": {a["asset_type"]: name(a["file_id"]) for a in self.f.made("GET", f"{path}/design/assets", who=who)},
                "verknuepft": {kind: sorted(name(a["attachment_id"]) for a in linked if a["attachment_type"] == kind) for kind in ("title_picture", "flyer")}}

    def posts(self, answer) -> list:
        return [w["status"] for w in answer["writes"]]

    def upload(self, name, kind, **more):
        return self.cli.upload(self.files.folder / name, event_id=more.pop("event_id", self.event["Frühlingsfest"]), asset_type=kind, **more)

    def one_upload(self, subject, name, kind):
        part, issued = E["hochladen"][name], self.stub.issued
        answer = self.upload(name, kind)
        result = answer["result"] or {}
        wish = [{**v["wish"], "finalized": v["finalized"], "content_type_stored": v.get("content_type"), "size_stored": v.get("size")} for v in list(self.stub.files.values())[issued:]]
        self.check(subject, f"{name} hochladen: eine Anfrage, Antwort der CLI",
                   {"anfragen": [[201, kind, name, part["typ"], self.files.size(name)]], "antwort": {**part["antwort"], "size_bytes": self.files.size(name)}, "datei": name, "fehler": None},
                   {"anfragen": [[w["status"], w["body"]["asset_type"], w["body"]["file"]["name"], w["body"]["file"]["type"], w["body"]["file"]["size"]] for w in answer["writes"]],
                    "antwort": {k: result.get(k) for k in (*part["antwort"], "size_bytes")},
                    "datei": self.files.names.get(self.stub.files.get(result.get("file_id"), {}).get("sha256")), "fehler": (answer["error"] or {}).get("text")})
        self.check(subject, f"{name}: Inhalt unverändert in der Dateiablage, am Verein und am Event",
                   [{"club_id": self.seats.CLUB, "filename": name, "content_type": part["typ"], "expected_size": self.files.size(name), "visibility": "public", "context_type": "event",
                     "context_id": self.event["Frühlingsfest"], "club_department_id": self.seats.DEPARTMENT, "finalized": True, "content_type_stored": part["typ"], "size_stored": self.files.size(name)}], wish)
        self.check(subject, f"{name}: am Dienst gelesen", part["danach"], self.stored_files())
        self.check(subject, f"{name}: was die CLI sagt", {"sagt": {w: True for w in part["sagt"]}, "sagt_nicht": {w: False for w in part["sagt_nicht"]}},
                   {"sagt": told(answer.get("text"), part["sagt"]), "sagt_nicht": told(answer.get("text"), part["sagt_nicht"])})

    def uploads(self):
        self.noon("2027-05-03")
        self.one_upload("UPL-1", "titel-1.png", "TITLE_PICTURE")
        self.one_upload("UPL-2", "flyer.pdf", "FLYER")
        self.one_upload("UPL-3", "titel-2.jpg", "TITLE_PICTURE")

    def lost_answer(self):
        self.noon("2027-05-03")
        part = E["verlorene_antwort"]
        answer = self.upload("titel-3.webp", "TITLE_PICTURE", lose=True)
        error = answer["error"] or {}
        self.check("UPL-4", "Antwort geht nach dem Speichern verloren: Ausgang unbekannt, einmal gesendet", {"code": part["code"], "anfragen": [201], "sagt": {w: True for w in part["sagt"]}},
                   {"code": error.get("code"), "anfragen": self.posts(answer), "sagt": told(error.get("text"), part["sagt"])})
        self.check("UPL-4", "die Datei steht am Event, obwohl die CLI es nicht bestätigen konnte", part["danach"], self.stored_files())
        listed = self.cli(ASSET, operation="asset_list", event_id=self.event["Frühlingsfest"])["result"] or []
        rows = listed if isinstance(listed, list) else listed.get("items", [])
        self.check("UPL-4", "der genannte Weg (asset_list) zeigt sie", part["asset_list"],
                   {r["asset_type"]: self.files.names.get(self.stub.files.get(r["file_id"], {}).get("sha256")) for r in rows})

    def refused_uploads(self):
        self.noon("2027-05-03")
        before, issued = self.stored_files(), len(self.stub.files)
        self.stub.full = True
        got = {"Speicher voll": self.upload("titel-4.png", "TITLE_PICTURE")}
        self.stub.full = False
        got["PDF als Titelbild"] = self.upload("flyer.pdf", "TITLE_PICTURE")
        got["ohne Recht"] = self.upload("titel-4.png", "TITLE_PICTURE", who="mitglied")
        got["Event eines anderen Vereins"] = self.upload("titel-4.png", "TITLE_PICTURE", event_id=self.event["Nachbarfest"])
        self.check("UPL-5", "jede Ablehnung mit ihrem Grund, keine als unbekannter Ausgang", E["abgelehnte_dateien"],
                   {k: {"code": (a["error"] or {}).get("code"), "anfragen": self.posts(a), "nicht_wiederholen": "Nicht wiederholen" in (a["error"] or {}).get("text", "")} for k, a in got.items()})
        self.check("UPL-5", "nichts gespeichert, nichts verknüpft", {"am_dienst": before, "neue_dateien": 0, "nachbar": {"am_event": {}, "verknuepft": {"title_picture": [], "flyer": []}}},
                   {"am_dienst": self.stored_files(), "neue_dateien": len(self.stub.files) - issued, "nachbar": self.stored_files("Nachbarfest", "verein")})

    # --- pictures of the site plan --------------------------------------------------------------------------------------------
    def out(self, name) -> Path:
        path = self.folder / "rohdaten" / "bilder" / name
        path.mkdir(parents=True, exist_ok=True)
        return path

    def names_in(self, value) -> list:
        text = json.dumps(value, ensure_ascii=False)
        return [word for word in E["intern"] if word in text]

    def picture(self, out: Path, answer, ending) -> Path | None:
        return next((out / name for name in answer["files"] if name.replace("\\", "/").endswith(ending)), None)

    def asked(self, answer) -> list:
        """The page's requests to the event-service, the plan by its name."""
        name_of = {i: name for name, i in self.plan.items()}
        return sorted({re.sub(r"[0-9a-f-]{36}", lambda m: name_of.get(m[0], m[0]), a) for a in answer["asked_by_page"] if "/auth/" not in a})

    def short(self, answer) -> list:
        """The files without the folder of the run, whose name is the time."""
        return [re.sub(r"^([a-z-]+?)-\d{4}-[^\\/]*[\\/]", r"\1/", name) for name in answer["files"]]

    def seen(self, subject, view, width, path: Path | None, what, expected, measure):
        """One picture: measured, and kept for the eye in sicht/."""
        measured, fields = None, {}
        if path is not None:
            with Image.open(path) as image:
                measured = measure(image.convert("RGB"))
            (self.folder / "sicht").mkdir(exist_ok=True)
            shutil.copyfile(path, self.folder / "sicht" / f"{view}.png")
            fields = {"zugang": "oberflaeche", "ansicht": E["sichten"][view], "breite": width, "sicht": f"{view}.png", "ende_code": None}
        self.check(subject, what, expected, measured, **fields)

    def frames(self, answer) -> dict:
        return {p["name"]: p["frame"] for p in (answer["result"] or {}).get("plans", [])}

    def export_all(self):
        self.noon("2027-05-10")
        part, fest = E["export"], self.event["Frühlingsfest"]
        planner = {name: self.f.made("GET", f"/events/map-plans/{self.plan[name]}/map") for name in ("Festplatz Süd", "Halle")}
        self.check("PIC-1", "Gegenstück: die Festleitung sieht die internen Teile im Planer", E["intern"], self.names_in(planner))
        out = self.out("export")
        answer = self.cli(EXPORT, event_id=fest, format="both", out=out)
        result = answer["result"] or {}
        self.check("PIC-1", "Antwort: Kopf, Pläne mit Ausschnitt, nichts übersprungen, nur gelesen", {"kopf": part["kopf"], "ausschnitte": part["ausschnitte"], "uebersprungen": [], "schreiben": 0, "fehler": None},
                   {"kopf": result.get("head"), "ausschnitte": self.frames(answer), "uebersprungen": result.get("skipped"), "schreiben": len(answer["writes"]), "fehler": (answer["error"] or {}).get("text")})
        self.check("PIC-1", "Dateien, kein fehlendes Bild, je PDF eine Seite A4 quer mit dem ganzen Bild", {"dateien": part["dateien"], "warnung": None, "pdf": part["pdf"]},
                   {"dateien": self.short(answer), "warnung": answer["warning"], "pdf": {Path(k.replace("\\", "/")).name: v for k, v in answer["pdfs"].items()}})
        self.check("PIC-1", "Beschriftungen auf den Bildern", part["texte"], dict(zip(part["texte"], [t["page"] for t in answer["page_texts"]], strict=False)))
        self.check("PIC-1", "die Seite liest nur den öffentlichen Plan; nichts Internes in Antwort, Plan und Bildtext", {"gelesen": part["gelesen"], "intern": []},
                   {"gelesen": self.asked(answer), "intern": self.names_in([answer["result"], answer["plan_answers"], answer["page_texts"]]) if answer["files"] else None})
        for view, width, ending in (("export-gelaende", 1440, "1-Festplatz-Süd.png"), ("export-halle", 1524, "2-Halle.png")):
            self.seen("PIC-1", view, width, self.picture(out, answer, ending), f"Bild {ending}: Maße, Bühne oder Tanzfläche gezeichnet, keine interne Fläche", part["bilder"][view], self.export_facts)

    @staticmethod
    def export_facts(image) -> dict:
        colours = Counter({c: n for n, c in image.getcolors(image.width * image.height)})
        return {"masse": list(image.size), "rote_flaeche": sum(n for c, n in colours.items() if near(c, RED, 12)) > 100, "interne_farbe": sum(n for c, n in colours.items() if near(c, MAGENTA, 90))}

    def not_public(self):
        self.noon("2027-05-10")
        part, out = E["nicht_oeffentlich"], self.out("uebersprungen")
        answer = self.cli(EXPORT, event_id=self.event["Aufbau"], format="png", out=out)
        result = answer["result"] or {}
        self.check("PIC-2", "interner Festtag, alle Pläne: der interne mit Grund übersprungen, die beiden anderen gezeichnet", part["alle"],
                   {"plaene": [p["name"] for p in result.get("plans", [])], "uebersprungen": [[s["name"], s["cause"]] for s in result.get("skipped", [])], "dateien": self.short(answer), "gelesen": self.asked(answer)})
        got, build, draft = {}, {"event_id": self.event["Aufbau"], "plan_id": self.plan["Aufbauplan"]}, {"event_id": self.event["Herbstfest"], "plan_id": self.plan["Entwurfsplan"]}
        image = self.files.folder / "bild-breit.png"
        for name, where in (("interner Tag", build), ("Entwurf", draft)):
            for action, label, more in ((EXPORT, "export", {"format": "both"}), (ILLUSTRATE, "illustrate", {}), (COMPOSE, "compose", {"image": image})):
                got[f"{name}, {label}"] = self.cli(action, out=self.out("keine"), **where, **more)
        got["Entwurf, alle Pläne"] = self.cli(EXPORT, event_id=self.event["Herbstfest"], format="png", out=self.out("keine"))
        got["Event ohne Plan"] = self.cli(EXPORT, event_id=self.event["Vereinsabend"], format="png", out=self.out("keine"))
        got["Plan eines anderen Events"] = self.cli(EXPORT, event_id=self.event["Vereinsabend"], plan_id=self.plan["Halle"], format="png", out=self.out("keine"))
        self.check("PIC-2", "kein Bild: jeder Fall mit seinem Grund", part["gruende"], {k: (a["error"] or {}).get("detail") for k, a in got.items()})
        self.check("PIC-2", "kein Bild: keine Datei, keine Seite geöffnet, nichts geschrieben", {"dateien": 0, "ordner": [], "seiten": 0, "schreiben": 0},
                   {"dateien": sum(len(a["files"]) for a in got.values()), "ordner": [p.name for p in self.out("keine").iterdir()], "seiten": sum(len(a["asked_by_page"]) for a in got.values()),
                    "schreiben": sum(len(a["writes"]) for a in got.values())})

    def illustrate(self):
        self.noon("2027-05-10")
        fest = self.event["Frühlingsfest"]
        for name, view, width in (("Festplatz Süd", "vorlage-gelaende", 1440), ("Halle", "vorlage-halle", 1524)):
            part, out = E["ki_vorlage"][name], self.out(view)
            answer = self.cli(ILLUSTRATE, event_id=fest, plan_id=self.plan[name], style="Wasserfarben", out=out)
            result = answer["result"] or {}
            prompt = result.get("prompt", "")
            head, _, parts = prompt.partition("Diese Teile gehören ins Bild:\n")
            self.check("PIC-3", f"{name}: Auftrag nennt jeden öffentlichen Teil mit Ort, nichts Internes", {"teile": sorted(part["teile"]), "intern": []},
                       {"teile": sorted(parts.split("\n")), "intern": self.names_in(result) if result else None})
            self.check("PIC-3", f"{name}: Vorgaben, Stil und Hinweis auf die Kosten; kein KI-Dienst gerufen", {"vorgaben": {w: True for w in E["ki_vorlage"]["vorgaben"]}, "hinweis": {w: True for w in E["ki_vorlage"]["hinweis"]}, "schreiben": 0, "dienste": ["event"]},
                       {"vorgaben": told(head, E["ki_vorlage"]["vorgaben"]), "hinweis": told(result.get("notice"), E["ki_vorlage"]["hinweis"]), "schreiben": len(answer["writes"]),
                        "dienste": sorted({r.split(" ")[0] for r in answer["reads"]})})
            read = lambda ending: self.picture(out, answer, ending).read_text(encoding="utf-8") if self.picture(out, answer, ending) else "null"  # noqa: B023, E731
            self.check("PIC-3", f"{name}: vier Dateien, ihr Inhalt wie die Antwort", {"dateien": E["ki_vorlage"]["dateien"], "auftrag": True, "beschriften": {"event_id": fest, "plan_id": self.plan[name]}, "tische": part["tische"], "orte": part["orte"], "warnung": None},
                       {"dateien": self.short(answer), "auftrag": read("auftrag.md") == prompt + "\n", "beschriften": json.loads(read("beschriften.json")), "tische": (json.loads(read("plan.json")) or {}).get("table_count"),
                        "orte": self.places_of(json.loads(read("plan.json"))), "warnung": answer["warning"]})
            self.check("PIC-3", f"{name}: auf der Vorlage steht kein Wort, nur die öffentlichen Zeichen", {"worte": [], "zeichen": part["zeichen"]}, answer["page_texts"][0]["plan"] if answer["page_texts"] else None)
            wide, high = part["masse"]
            self.seen("PIC-3", view, width, self.picture(out, answer, "vorlage.png"), f"{name}: Vorlage ist genau der Ausschnitt, höchstens 2 Bildpunkte daneben", {"passt": True, "rote_flaeche": True, "interne_farbe": 0},
                      lambda image: {**{k: v for k, v in self.export_facts(image).items() if k != "masse"}, "passt": abs(image.width - wide) <= 2 and abs(image.height - high) <= 2})  # noqa: B023
        saturday = self.cli(ILLUSTRATE, event_id=self.event["Samstag"], plan_id=self.plan["Festplatz Süd"])
        self.check("PIC-3", "für den Samstag kommt dessen Tisch dazu", {"tische": 3}, {"tische": (saturday["result"] or {}).get("table_count")})

    @staticmethod
    def places_of(result) -> dict | None:
        return {label["text"]: [label["kind"], label["x"], label["y"]] for label in result["labels"]} if result else None

    def compose(self):
        self.noon("2027-05-10")
        fest = self.event["Frühlingsfest"]
        for name, view, image, lines in (("Festplatz Süd", "beschriftet-gelaende", "bild-breit.png", True), ("Halle", "beschriftet-halle", "bild-hoch.jpg", False)):
            part, out = E["beschriften"][name], self.out(view)
            answer = self.cli(COMPOSE, event_id=fest, plan_id=self.plan[name], format="both", draw_lines=lines, out=out, image=self.files.folder / image)
            self.check("PIC-4", f"{name}: jede öffentliche Beschriftung an ihrem Ort, nichts Internes", {"orte": part["orte"], "intern": [], "fehler": None},
                       {"orte": self.places_of(answer["result"]), "intern": self.names_in(answer["result"]) if answer["result"] else None, "fehler": (answer["error"] or {}).get("text")})
            self.check("PIC-4", f"{name}: Dateien, das Bild bleibt auf diesem Rechner", {"dateien": part["dateien"], "pdf": part["pdf"], "seiten": 0, "schreiben": 0},
                       {"dateien": self.short(answer), "pdf": {Path(k.replace("\\", "/")).name: v for k, v in answer["pdfs"].items()}, "seiten": len(answer["asked_by_page"]), "schreiben": len(answer["writes"])})

            def facts(image, lines=lines, part=part) -> dict:
                at = lambda x, y, dy: image.getpixel((round(x * image.width), round(y * image.height) + dy))  # noqa: E731
                # With lines a yellow point marks the place and the flag stands above it; without them the flag lies on the place.
                hit = {text: near(at(x, y, 0 if lines else 12), YELLOW) and near(at(x, y, 12 if lines else 40), NIGHT) for text, (_kind, x, y) in part["orte"].items()}
                return {"masse": list(image.size), "am_ort": hit}
            self.seen("PIC-4", view, 1600, self.picture(out, answer, ".png"), f"{name}: Maße, Fahnen {'über dem Punkt' if lines else 'auf dem Ort'}", {"masse": part["masse"], "am_ort": {k: True for k in part["orte"]}}, facts)

    def hidden(self):
        self.noon("2027-05-10")
        part, out = E["ausgeblendet"], self.out("ausgeblendet")
        where = {"event_id": self.event["Frühlingsfest"], "plan_id": self.plan["Festplatz Süd"], "hide_tables": True, "hide_marker_ids": [self.marker["Toiletten"]],
                 "hide_zone_ids": [self.zone["Bühne"], self.area["Biergarten"]]}
        answer = self.cli(EXPORT, format="png", out=out, **where)
        self.check("PIC-5", "ausgeblendete Teile fehlen auf dem Bild, der Ausschnitt wird enger", {"texte": part["texte"], "ausschnitt": part["ausschnitt"], "dateien": part["dateien"]},
                   {"texte": answer["page_texts"][0]["page"] if answer["page_texts"] else None, "ausschnitt": self.frames(answer).get("Festplatz Süd"), "dateien": self.short(answer)})
        self.seen("PIC-5", "export-ausgeblendet", 1440, self.picture(out, answer, ".png"), "Bild: gleiche Maße, die rote Bühne fehlt", part["bild"], self.export_facts)
        labels = self.cli(COMPOSE, **where)
        self.check("PIC-5", "dieselben Teile fehlen beim Beschriften", part["orte"], self.places_of(labels["result"]))
        nothing = self.cli(COMPOSE, **{**where, "hide_zone_ids": [*where["hide_zone_ids"], self.zone["Festzelt"], self.zone["Parkplatz"]]})
        self.check("PIC-5", "alles Benannte ausgeblendet: benannter Grund statt eines leeren Bildes", {"grund": part["leer"]}, {"grund": (nothing["error"] or {}).get("detail")})

    # --- cai.event.15: the places of an event ------------------------------------------------------------------------------------
    def booked(self, title="Frühlingsfest") -> list:
        name_of = {i: name for name, i in {**self.place, **self.area}.items()}
        return sorted([r["target_type"], name_of.get(r["target_id"], "unbekannt"), name_of.get(r["event_area_id"])] for r in self.f.made("GET", f"/events/{self.event[title]}/resources"))

    def sent(self, answer) -> list:
        """The writes in the words of the contract, the ids by their names."""
        name_of = {i: name for names in (self.place, self.area, self.event) for name, i in names.items()}
        text = re.sub(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", lambda m: name_of.get(m[0], m[0]), json.dumps(answer["writes"], ensure_ascii=False))
        return [[w["method"], w["path"], w["query"], w["body"], w["status"]] for w in json.loads(text)]

    def places(self, operation, title="Frühlingsfest", **values):
        return self.cli(PLACES, operation=operation, **({"event_id": self.event[title]} if title else {}), **values)

    def add_places(self):
        self.noon("2027-05-17")
        part, hall = E["orte"]["add"], {"target_type": "room", "target_id": self.place["Saal"]}
        first = self.places("add", resource={**hall, "event_area_id": self.area["Festzelt"]})
        self.check("ORT-1", "Saal für das Festzelt buchen: Anfrageform, keine Rückfrage, gebucht", {"gesendet": part["gesendet"], "gefragt": False, "gebucht": part["gebucht"]},
                   {"gesendet": self.sent(first), "gefragt": first["asked"], "gebucht": self.booked()})
        again = self.places("add", resource={**hall, "event_area_id": self.area["Festzelt"]})
        self.check("ORT-1", "noch einmal dieselbe Buchung: keine doppelte Zeile", {"antwort": [201], "gebucht": part["gebucht"]}, {"antwort": self.posts(again), "gebucht": self.booked()})
        for title in ("Chorprobe", "Vereinsabend"):
            self.places("add", title, resource=hall)
        self.check("ORT-1", "zwei weitere Events buchen den Saal ohne Bereich", {t: [["room", "Saal", None]] for t in ("Chorprobe", "Vereinsabend")}, {t: self.booked(t) for t in ("Chorprobe", "Vereinsabend")})

    def use_of_places(self):
        self.noon("2027-05-17")
        for step in E["orte"]["usage"]:
            answer = self.places("usage", None, target_type="room", target_id=self.place["Saal"], range=step["zeitraum"], **({"status": step["status"]} if "status" in step else {}))
            rows = answer["result"]
            self.check("ORT-2", f"Belegung des Saals: {step['was']}", {"events": step["events"], "gefragt": False},
                       {"events": sorted(r["event_title"] for r in rows) if isinstance(rows, list) else answer["error"], "gefragt": answer["asked"]})

    def set_places(self):
        self.noon("2027-05-17")
        part = E["orte"]["set"]
        wanted = [{"target_type": "building", "target_id": self.place["Vereinsheim"]}, {"target_type": "object", "target_id": self.place["Bierwagen"]}]
        shown = self.places("set", resources=wanted, confirm=False)
        self.check("ORT-3", "ersetzen fragt nach und schreibt vorher nichts", {"gefragt": True, "gesendet": [], "gebucht": part["vorher"]}, {"gefragt": shown["asked"], "gesendet": self.sent(shown), "gebucht": self.booked()})
        done = self.places("set", resources=wanted)
        self.check("ORT-3", "nach der Bestätigung: genau die gewünschten Orte", {"gefragt": True, "vor_der_Bestaetigung": 0, "gesendet": part["gesendet"], "gebucht": part["danach"]},
                   {"gefragt": done["asked"], "vor_der_Bestaetigung": done["before"], "gesendet": self.sent(done), "gebucht": self.booked()})
        none = self.places("set", "Chorprobe", resources=[])
        self.check("ORT-3", "leere Liste: fragt nach, dann keine Buchung mehr; andere Events bleiben", {"gefragt": True, "gesendet": part["leer"], "gebucht": [], "vereinsabend": [["room", "Saal", None]]},
                   {"gefragt": none["asked"], "gesendet": self.sent(none), "gebucht": self.booked("Chorprobe"), "vereinsabend": self.booked("Vereinsabend")})

    def remove_places(self):
        self.noon("2027-05-17")
        part, van = E["orte"]["remove"], {"target_type": "object", "target_id": self.place["Bierwagen"]}
        shown = self.places("remove", confirm=False, **van)
        self.check("ORT-4", "entfernen fragt nach und schreibt vorher nichts", {"gefragt": True, "gesendet": [], "gebucht": E["orte"]["set"]["danach"]}, {"gefragt": shown["asked"], "gesendet": self.sent(shown), "gebucht": self.booked()})
        done = self.places("remove", **van)
        self.check("ORT-4", "nach der Bestätigung fehlt nur dieser Ort", {"gefragt": True, "vor_der_Bestaetigung": 0, "gesendet": part["gesendet"], "gebucht": part["danach"]},
                   {"gefragt": done["asked"], "vor_der_Bestaetigung": done["before"], "gesendet": self.sent(done), "gebucht": self.booked()})

    def refused_places(self):
        self.noon("2027-05-17")
        before = self.booked()
        hall, foreign = {"target_type": "room", "target_id": self.place["Saal"]}, {"target_type": "room", "target_id": self.seats.ident("foreign room")}
        got = {"Ort eines anderen Vereins": self.places("add", resource=foreign), "Ort eines anderen Vereins beim Ersetzen": self.places("set", resources=[hall, foreign]),
               "Menge": self.places("add", resource={**hall, "quantity": 2}), "unbekannte Art": self.places("add", resource={**hall, "target_type": "hall"}),
               "ohne Recht": self.places("add", resource=hall, who="mitglied")}
        self.check("ORT-5", "jede Ablehnung mit ihrem Grund", E["orte"]["abgelehnt"], {k: {"code": (a["error"] or {}).get("code"), "anfragen": self.posts(a)} for k, a in got.items()})
        self.check("ORT-5", "keine Buchung hat sich geändert", before, self.booked())


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    for name in ("run", "service", "web", "pg", "bun"):
        p.add_argument(f"--{name}", required=True)
    p.add_argument("--cli")
    for name, port in (("port", 58470), ("stub-port", 58471), ("redis-port", 58472)):
        p.add_argument(f"--{name}", type=int, default=port)
    args = p.parse_args()
    args.run, counter = str(Path(args.run).resolve()), args.cli is not None
    (Path(args.run) / "rohdaten").mkdir(parents=True, exist_ok=True)
    args.database, args.alt, args.gegenprobe = f"{args.pg.rsplit('/', 1)[0]}/{DATABASE}", None, False
    seats = load(args.service)
    place = {name: seats.ident(f"place {name}") for name in ("Vereinsheim", "Saal", "Bierwagen")}
    stub = neighbours(seats, {"buildings": [place["Vereinsheim"]], "rooms": [place["Saal"]], "objects": [place["Bierwagen"]]})
    server = psycopg2.connect(args.pg)
    server.autocommit = True

    def database(*statements):
        with server.cursor() as cur:
            for statement in statements:
                cur.execute({"DROP": f"DROP DATABASE IF EXISTS {DATABASE} WITH (FORCE)", "CREATE": f"CREATE DATABASE {DATABASE}"}[statement])

    socketserver.ThreadingTCPServer.daemon_threads = True
    for made in (seats.Stub(("127.0.0.1", args.stub_port), stub), socketserver.ThreadingTCPServer(("127.0.0.1", args.redis_port), seats.Redis)):
        threading.Thread(target=made.serve_forever, daemon=True).start()
    run = seats.Run(Path(args.run))
    f, cli, broken = seats.Festival(run), Cli(args, seats), []
    s = Scenes(Path(args.run), f, cli, seats, stub, Files(Path(args.run) / "rohdaten" / "dateien"))
    s.place = place
    database("DROP", "CREATE")
    try:
        f.s = seats.Service(args, "neu", 1)
        try:
            s.build()
            for scene in (s.uploads, s.lost_answer, s.refused_uploads, s.export_all, s.not_public, s.illustrate, s.compose, s.hidden,
                          s.add_places, s.use_of_places, s.set_places, s.remove_places, s.refused_places):
                try:
                    scene()
                except (KeyError, IndexError, TypeError, AttributeError) as missing:
                    if not counter:
                        raise
                    # the counter-check: what an older CLI cannot do leaves the rest of this scene nothing to read
                    broken.append(f"{scene.__name__}: {missing!r}")
        finally:
            f.s.stop()
    finally:
        cli.stop()
        database("DROP")
        (Path(args.run) / "rohdaten" / "unbekannte-aufrufe.json").write_text(json.dumps(stub.unknown, indent=1), encoding="utf-8")
    for subject, (steps, values, wrong) in sorted(run.tally.items()):
        print(f"{subject}: {steps} checks, {values} values, {wrong} deviations")
    for scene in broken:
        print(f"cut short: {scene}")
    print(f"total: {run.steps} of {E['schritte']} planned steps, {sum(t[1] for t in run.tally.values())} values, {sum(t[2] for t in run.tally.values())} deviations")
    return 1 if run.findings or run.steps != E["schritte"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
