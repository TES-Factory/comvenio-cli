"""STA: registration and invitation links, the check before the start, the draw, the times of the rounds, for one Watten, one
tennis and one football tournament."""
from __future__ import annotations

import ought
import stage
from stage import VERA, WANDA, pair
from world import HOST, PERSONS

TITLE = "Dreikönigswatten"
TYPED = ("Alois Tischner / Berta Tischner", "Ferdl Hinterholz / Gitti Hinterholz")


def entering(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    evening = None
    order = lambda operation, **more: {"operation": operation, "tournament_id": evening.t, **more}  # noqa: E731
    versioned = lambda operation, **more: order(operation, expected_version=evening.now["version"], **more)  # noqa: E731
    head = "tournament.t2_tournament"

    with run.step("Hanna (Turnierleitung)", "STA-1", "03 create in Reihe und Linie, 11 configure, 03 update: Plätze, Meldeschluss, Handwahl; Rundenzeiten; Meldeschluss nach dem Beginn") as (c, out):
        evening = stage.Watten(sim, TITLE, ought.berlin(2028, 1, 6), pairs=(), tables=("Tisch 1", "Tisch 2"), settings={"round_count": 2, "games_per_match": 1})
        closes = ought.berlin(2028, 1, 5, 18)
        version = evening.now["version"]
        cli.order(c, "Hanna", "11", versioned("configure", max_entries=8, closes_at=closes), {"stand": version, "plätze": 8, "meldeschluss": ought.clock(closes), "rückt_nach": True}, touches=head)
        now = evening.now["registration"]
        c.eq("Anmeldung gespeichert", (now["max_entries"], ought.at(now["closes_at"]), now["partner_mode"], now["entry_mode"]), (8, ought.at(closes), "organizer", "open"))
        cli.never(c, "Meldeschluss nach dem Beginn", "Hanna", "11", versioned("configure", closes_at=ought.berlin(2028, 1, 7)), "VALIDATION_FAILED", "Beginn")
        cli.never(c, "ohne Stand", "Hanna", "11", order("configure", max_entries=4), "CONFLICT", "Stand")
        times = [{"round": 1, "starts_at": ought.berlin(2028, 1, 6, 19), "status": "binding"}, {"round": 2, "starts_at": ought.berlin(2028, 1, 6, 20, 30), "status": "planned"}]
        schedule = lambda plan: order("update", changes={"round_schedule": plan})  # noqa: E731
        cli.order(c, "Hanna", "03", schedule(times), {"zeiten": [[1, ought.clock(times[0]["starts_at"]), "verbindlich"], [2, ought.clock(times[1]["starts_at"]), "geplant"]], "ersetzt_alle": True, "zeiten_sieht": "public"},
                  touches=head, effect={f"select round_schedule from t2_tournament where id = '{evening.t}'": [{"round_schedule": times}]})
        cli.never(c, "eine Runde, die es nicht gibt", "Hanna", "03", schedule([{**times[0], "round": 3}]), "VALIDATION_FAILED", "Rundenzeiten")
        cli.order(c, "Hanna", "03", schedule([]), {"zeiten": []}, touches=head)
        c.eq("keine Zeiten mehr", evening.now["round_schedule"] or [], [])

    solos = "select display_name as name, hide_name as hidden, status from t2_solo where tournament_id = '%s' order by created_at"
    with run.step("Vera, Veit, Wanda, Wenzel, Hanna", "STA-2", "11 register (Solo), list, mine, pair nach Wahl der Leitung: genau diese Paare, zweimal anmelden geht nicht") as (c, out):
        four = [*VERA, *WANDA]
        for person in four:
            cli.order(c, person, "11", order("register", **{"as": "solo", "display_name": PERSONS[person].name, "hide_name": False, "notice": 2}), {"meldet": "Solo", "wettbewerb": 1, "name_frei": True},
                      touches=f"{head} tournament.t2_solo tournament.t2_club_link_use")  # the last one counts how often an account registers in 24 hours
        c.eq("vier Einzelanmeldungen", rows(solos % evening.t), [{"name": PERSONS[p].name, "hidden": False, "status": "open"} for p in four])
        cli.never(c, "zweimal anmelden", "Vera", "11", order("register", **{"as": "solo", "display_name": "Vera S.", "notice": 2}), "CONFLICT", "angemeldet")
        cli.shows(c, "mine", "Vera", "11", order("mine"), sim.call("Vera", "GET", f"/v2/tournaments/{evening.t}/register", club_id=HOST.id).body)
        listed = cli.call("Hanna", "11", order("list")).result
        found = {s["display_name"]: s["id"] for s in listed["solos"]}
        c.eq("Liste der Leitung", sorted(found), sorted(PERSONS[p].name for p in four))
        ids = lambda two: [found[PERSONS[p].name] for p in two]  # noqa: E731
        where = {s["id"]: n for n, s in enumerate(listed["solos"], 1)}
        version = evening.now["version"]
        cli.order(c, "Hanna", "11", versioned("pair", pairs=[ids(VERA), ids(WANDA)]), {"stand": version, "paare": 2, "positionen": ["+".join(str(where[i]) for i in ids(two)) for two in (VERA, WANDA)]},
                  touches=f"{head} tournament.t2_entry tournament.t2_solo")
        c.eq("genau diese Paare", rows(f"select name, start_no, status from t2_entry where tournament_id = '{evening.t}' order by start_no"),
             [{"name": pair(two), "start_no": n, "status": "confirmed"} for n, two in enumerate((VERA, WANDA), 1)])
        cli.never(c, "noch einmal paaren", "Hanna", "11", {**versioned("pair", pairs=[ids(VERA)])}, "CONFLICT")

    with run.step("Hanna (Turnierleitung), Helga, Olaf, Heiko (prüft Meldungen), Rosa (Ergebnishelfer)", "STA-3", "11 invitations_*: Link nur einmal gezeigt, eine Nutzung, widerrufen; Einladungslinks nur mit dem Recht, Turniere zu verwalten (-175)") as (c, out):
        version = evening.now["version"]
        cli.order(c, "Hanna", "11", versioned("configure", entry_mode="invitation"), {"stand": version, "anmeldung": "nur mit Einladung", "rückt_nach": True}, touches=head)
        made = cli.now(c, "Hanna", "11", order("invitations_create", count=2, label="Stammtisch", max_uses=1), touches=f"{head} tournament.t2_invitation").result["invitations"]
        tokens = [x["token"] for x in made]
        out["links"] = len(tokens)
        sim.links = getattr(sim, "links", []) + tokens  # after.py looks for them in every other output
        listed = cli.shows(c, "invitations_list", "Hanna", "11", order("invitations_list"), {"invitations": cli.ask("Hanna", f"/v2/tournaments/{evening.t}/invitations")})
        c.eq("die Liste zeigt keinen Link mehr", (len(listed["invitations"]), [t for t in tokens if t in str(listed)], [x for x in listed["invitations"] if "token" in x]), (2, [], []))
        c.eq("gespeichert ist nur ein Abdruck", [t for t in tokens if t in str(rows(f"select * from t2_invitation where tournament_id = '{evening.t}'"))], [])
        solo = lambda **more: order("register", **{"as": "solo", "display_name": "Helga Mitläufer", "notice": 2, **more})  # noqa: E731
        cli.never(c, "ohne Link", "Helga", "11", solo(), ("PERMISSION_DENIED", "CONFLICT", "VALIDATION_FAILED"), "Einladung")
        for what, wrong in (("falscher Link", solo(invitation_token="x" * 32)), ("falscher Link, nur nachgesehen", order("options", invitation_token="x" * 32))):
            cli.never(c, what, "Helga", "11", wrong, "NOT_FOUND", "diese Einladung gibt es nicht")
        cli.do("Helga", "11", solo(invitation_token=tokens[0]))
        used = "select uses, revoked_at is not null as revoked from t2_invitation where tournament_id = '%s' order by created_at, id" % evening.t
        c.eq("ein Link ist verbraucht", sorted(x["uses"] for x in rows(used)), [0, 1])
        cli.never(c, "derselbe Link für eine andere Person", "Olaf", "11", solo(invitation_token=tokens[0], display_name="Olaf Rasenwart"), "CONFLICT", "Einladung")
        cli.now(c, "Hanna", "11", {"operation": "invitation_revoke", "invitation_id": made[1]["invitation_id"]}, touches=f"{head} tournament.t2_invitation")
        cli.never(c, "widerrufener Link", "Olaf", "11", solo(invitation_token=tokens[1], display_name="Olaf Rasenwart"), ("CONFLICT", "NOT_FOUND", "PERMISSION_DENIED"), "Einladung")
        for person in ("Heiko", "Rosa"):  # Heiko reviews registrations and may not manage tournaments
            for refused in (order("invitations_list"), order("invitations_create", count=1), {"operation": "invitation_revoke", "invitation_id": made[0]["invitation_id"]}):
                since = cli.place()
                cli.never(c, f"{person}: {refused['operation']}", person, "11", refused, ("PERMISSION_DENIED", "ACTION_NOT_LISTED"))
                c.eq(f"{person}: {refused['operation']} fragt den Dienst nicht erst", [x["path"] for x in cli.asked(since) if "invitation" in x["path"]], [])

    ready = lambda: cli.shows(c, "readiness", "Hanna", "05", order("readiness"), cli.ask("Hanna", f"/v2/tournaments/{evening.t}/readiness"))  # noqa: E731
    with run.step("Hanna (Turnierleitung)", "STA-4", "05 readiness und start: ein Einzelner ohne Partner und zu wenig freie Tische sperren den Start, die Meldung nennt den Grund") as (c, out):
        got = {x["key"]: x for x in ready()["checks"]}
        c.eq("Einzelner offen", (got["solos_unpaired"]["ok"], got["solos_unpaired"]["count"]), (False, 1))
        cli.never(c, "Start mit einem Einzelnen", "Hanna", "05", order("start"), "CONFLICT")
        solo = next(s["id"] for s in cli.call("Hanna", "11", order("list")).result["solos"] if s["status"] == "open")
        cli.do("Hanna", "11", versioned("remove_solo", solo_id=solo))
        evening.enter(TYPED)
        for table in ("Tisch 1", "Tisch 2"):
            area = next(p for p in evening.now["places"] if p["name"] == table)
            cli.do("Hanna", "areas", order("block", place_id=area["id"]))
        got = {x["key"]: x for x in ready()["checks"]}
        c.eq("zwei Tische gebraucht, keiner frei", {k: got["places"][k] for k in ("count", "free", "need", "ok", "blocking")}, {"count": 2, "free": 0, "need": 2, "ok": False, "blocking": True})
        cli.never(c, "Start ohne freie Tische", "Hanna", "05", order("start"), "CONFLICT")
        for area in evening.now["places"]:
            cli.do("Hanna", "areas", order("unblock", place_id=area["id"]))
        c.eq("bereit", ready()["ready"], True)

    with run.step("Hanna (Turnierleitung)", "STA-5", "05 draw_preview und start: gleiche Zahl, gleiches Los; danach geänderte Starts machen die Vorschau ungültig; ausgelost wird, was sie zeigte") as (c, out):
        look = lambda seed: cli.call("Hanna", "05", order("draw_preview", seed=seed)).result  # noqa: E731
        first = cli.shows(c, "draw_preview", "Hanna", "05", order("draw_preview", seed=42), cli.ask("Hanna", f"/v2/tournaments/{evening.t}/draw-preview", seed=42))
        c.eq("zweimal dieselbe Zahl", look(42), first)
        c.ok("eine Vorschau lost nicht aus", evening.now["status"] == "open" and not rows(f"select id from t2_game where tournament_id = '{evening.t}'"))
        evening.enter(("Hilde Nachzügler / Igor Nachzügler", "Jutta Spätkommer / Kuno Spätkommer"))
        cli.do("Hanna", "areas", order("create", places=[{"name": "Tisch 3"}]))
        cli.never(c, "Start mit dem alten Los", "Hanna", "05", order("start", seed=42, expect_fingerprint=first["draw_fingerprint"]), "CONFLICT", "Auslosung")
        shown = look(42)
        cli.now(c, "Hanna", "05", order("start", seed=42, expect_fingerprint=shown["draw_fingerprint"]),
                touches=f"{head} tournament.t2_game tournament.t2_round tournament.t2_ticker tournament.t2_ticker_counter")
        table = lambda x: (x["table_no"], x["home"]["start_no"], x["away"]["start_no"], x["place_id"])  # noqa: E731
        c.eq("gespielt wird, was die Vorschau zeigte", sorted(map(table, evening.round())), sorted(map(table, shown["pairings"])))
        met = sorted(n for x in shown["pairings"] for n in (x["home"]["start_no"], x["away"]["start_no"]))
        c.eq("jedes Paar genau einmal, jeder Tisch einmal", (met, len({x["place_id"] for x in shown["pairings"]})), ([e["start_no"] for e in sorted(evening.entries.values(), key=lambda e: e["start_no"])], 3))

    with run.step("Hanna (Turnierleitung), Vera, Wanda, Wenzel, Veit", "STA-6", "Tennis: Einzel anmelden, Bereitschaft, Start, Baum; 03 update Mitmachen, Live-Stände") as (c, out):
        four = (*VERA, *WANDA)
        evening = stage.Balls(sim, "Vereinsmeisterschaft Tennis", ought.berlin(2027, 7, 10, 9), "tennis", four, tables=("Platz 1", "Platz 2"))
        c.eq("vier Starts mit Konto", [e["status"] for e in evening.entries.values()], ["confirmed"] * 4)
        cli.order(c, "Hanna", "03", order("update", changes={"engagement": {"tips": False}}), {"mitmachen": {"Tipps": "aus"}}, touches=head)
        cli.order(c, "Hanna", "03", order("update", changes={"live_scores": "off"}), {"live": "off"}, touches=head, effect={f"select live_scores from t2_tournament where id = '{evening.t}'": [{"live_scores": "off"}]})
        cli.order(c, "Hanna", "03", order("update", changes={"live_scores": "management"}), {"live": "management"}, touches=head, effect={f"select live_scores from t2_tournament where id = '{evening.t}'": [{"live_scores": "management"}]})
        cli.never(c, "Rundenzeiten gibt es nur beim Watten", "Hanna", "03", order("update", changes={"round_schedule": [{"round": 1, "starts_at": ought.berlin(2027, 7, 10), "status": "planned"}]}), "VALIDATION_FAILED", "Watten")
        c.eq("bereit", ready()["ready"], True)
        evening.control("start", seed=3)
        matches = evening.matches()
        first = [m for m in matches if m["round"] == 1]
        c.eq("Halbfinale aus vier Starts, jeder einmal", (len(first), sorted(evening.start_no(m[s]) for m in first for s in ("home", "away"))), (2, [1, 2, 3, 4]))
        c.eq("jedes Spiel auf einem eigenen Platz", len({m["place_id"] for m in first}), 2)
        cli.shows(c, "bracket", "Hanna", "14", order("bracket"), cli.ask("Hanna", f"/v2/tournaments/{evening.t}/bracket"))
        sim.tennis = evening

    with run.step("Hanna (Turnierleitung)", "STA-7", "Fußball: Mannschaften eintragen, Start mit einem Feld, Spiele verteilt") as (c, out):
        clubs = ("Rot-Weiß Lindenau", "Blau-Gelb Lindenau", "Grün Lindenau", "Weiß Lindenau")
        evening = stage.Balls(sim, "Lindenauer Feldturnier", ought.berlin(2027, 6, 19, 10), "football", clubs, tables=("Hauptfeld",))
        c.eq("Mannschaften in der Reihenfolge der Eingabe", rows(f"select name, start_no, kind from t2_entry where tournament_id = '{evening.t}' order by start_no"), [{"name": n, "start_no": i, "kind": "team"} for i, n in enumerate(clubs, 1)])
        cli.never(c, "Paare gibt es beim Fußball nicht", "Hanna", "04", order("add", entries=[{"name": "Paar", "kind": "pair"}]), ("VALIDATION_FAILED", "CONFLICT", "INVALID_INPUT"))
        evening.control("start", seed=5)
        first = [m for m in evening.matches() if m["round"] == 1]
        c.eq("zwei Halbfinale auf dem einen Feld", (len(first), {m["place_id"] for m in first} == {p["id"] for p in evening.now["places"]}), (2, True))
        sim.football = evening

