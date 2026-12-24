"""RECHT: every new reading and writing order as somebody who must not give it: a player, a plain member, a helper for
results, another club, a sign-in that may only read, a sign-in without the scopes for plans. Each is refused with a sentence
a person understands, nothing is stored, and a foreign thing sounds like one that never was."""
from __future__ import annotations

import environment as env
import ought
import stage
import venue
from cli import rid
from stage import VERA, WANDA
from world import HOST

RIGHT = ("ACTION_NOT_LISTED", "PERMISSION_DENIED")
YEAR = ought.today().year


def rights(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    one = lambda query: rows(query)[0]  # noqa: E731
    sid = stage.series(sim, "Reihe mit Schranken")
    track = stage.line(sim, sid, "Schrankenlinie", 1, 2)
    cli.do("Hanna", "02", {"operation": "history_add", "series_id": sid, "year": YEAR - 3, "title": "Vor den Schranken"})
    history = one(f"select id, version from t2_series_history where series_id = '{sid}'")
    evening = stage.Watten(sim, "Schrankenwatten", ought.berlin(2027, 2, 6), tables=("Tisch 1", "Tisch 2"), order={"series_id": sid, "track_id": track}, visibility="members",
                           settings={"round_count": 2, "games_per_match": 1})
    link = cli.do("Hanna", "11", {"operation": "invitations_create", "tournament_id": evening.t, "count": 1})["invitations"][0]
    sim.links = getattr(sim, "links", []) + [link["token"]]
    evening.control("start", seed=21)
    game, result = evening.score(VERA, 1, stage.WON, 0, 8)
    court = stage.Balls(sim, "Schrankentennis", ought.berlin(2027, 7, 24, 9), "tennis", (*VERA, *WANDA), tables=("Platz 1", "Platz 2"), visibility="members")
    court.control("start", seed=22)
    match = court.open()[0]
    hall = stage.court(sim, "Schrankenplatz", "Allgemein")
    plan = {"department_id": HOST.departments["Allgemein"], "name": "Schrankenplan", "sport": "watten", "items": [venue.place("x1", "Schrankentisch", 300, 200)]}
    layout = cli.do("Hanna", "plan", {"operation": "create", **plan})["id"]
    block = cli.do("Hanna", "block", {"operation": "create", "object_id": hall, "reason": "damage"})["id"]
    tables = {p["name"]: p["id"] for p in evening.now["places"]}
    ref = f"w-1-{game['table_no']}"

    def orders(of: dict) -> dict[str, tuple[str, dict]]:
        """Every order that writes and is new or changed with the hub; `of` names whose things it is about."""
        t, m = {"tournament_id": of["t"]}, {"match_id": of["match"]}
        series, line = {"series_id": of["series"]}, {"series_id": of["series"], "track_id": of["track"], "version": 1}
        return {
            "02 history_add": ("02", {"operation": "history_add", **series, "year": YEAR - 5, "title": "Fremder Eintrag"}),
            "02 history_update": ("02", {"operation": "history_update", **series, "history_id": of["history"], "version": history["version"], "changes": {"title": "Fremder Titel"}}),
            "02 history_delete": ("02", {"operation": "history_delete", **series, "history_id": of["history"]}),
            "lines create": ("lines", {"operation": "create", **series, "title": "Fremde Linie"}),
            "lines update": ("lines", {"operation": "update", **line, "changes": {"title": "Fremder Name"}}),
            "lines delete": ("lines", {"operation": "delete", **series, "track_id": of["track"]}),
            "areas create": ("areas", {"operation": "create", **t, "places": [{"name": "Fremder Tisch"}]}),
            "areas from_layout": ("areas", {"operation": "from_layout", **t, "layout_id": of["layout"], "layout_version": 1}),
            "areas unlink_layout": ("areas", {"operation": "unlink_layout", **t}),
            "areas update": ("areas", {"operation": "update", **t, "place_id": of["place"], "version": 1, "changes": {"name": "Fremdtisch"}}),
            "areas reorder": ("areas", {"operation": "reorder", **t, "place_ids": [of["place"], of["other"]]}),
            "areas delete": ("areas", {"operation": "delete", **t, "place_id": of["other"]}),
            "areas block": ("areas", {"operation": "block", **t, "place_id": of["other"]}),
            "areas unblock": ("areas", {"operation": "unblock", **t, "place_id": of["other"]}),
            "areas move": ("areas", {"operation": "move", **t, "game_id": of["game"], "to_place_id": of["other"]}),
            "03 update round_schedule": ("03", {"operation": "update", **t, "changes": {"round_schedule": []}}),
            "03 update live_scores": ("03", {"operation": "update", **t, "changes": {"live_scores": "off"}}),
            "03 delete": ("03", {"operation": "delete", **t, "confirm": True}),
            "05 next_round": ("05", {"operation": "next_round", **t}),
            "08 set": ("08", {"operation": "set", "game_id": of["game"], **result, "confirm": True, "client_op_id": rid()}),
            "11 invitations_create": ("11", {"operation": "invitations_create", **t, "count": 1}),
            "11 invitation_revoke": ("11", {"operation": "invitation_revoke", "invitation_id": of["invitation"]}),
            "15 live": ("15", {"operation": "live", **m, "run": 1, "version": 0, "sets": [{"home": 1, "away": 0}]}),
            "plan create": ("plan", {"operation": "create", **plan, "name": "Fremder Plan"}),
            "plan update": ("plan", {"operation": "update", "layout_id": of["layout"], "version": 1, **plan, "name": "Fremder Plan"}),
            "plan delete": ("plan", {"operation": "delete", "layout_id": of["layout"], "version": 1}),
            "block create": ("block", {"operation": "create", "object_id": of["object"], "reason": "rain"}),
            "block lift": ("block", {"operation": "lift", "block_id": of["block"]}),
        }

    def reads(of: dict) -> dict[str, tuple[str, dict]]:
        t = {"tournament_id": of["t"]}
        return {
            "02 history_list": ("02", {"operation": "history_list", "series_id": of["series"]}),
            "05 readiness": ("05", {"operation": "readiness", **t}), "05 draw_preview": ("05", {"operation": "draw_preview", **t}),
            "11 invitations_list": ("11", {"operation": "invitations_list", **t}), "15 live_read": ("15", {"operation": "live_read", "match_id": of["match"]}),
            "17 previous": ("17", {"operation": "previous", **t}),
        }

    def views(of: dict) -> dict[str, tuple[str, dict]]:
        """What members of the club may read, and nobody outside."""
        t, series = {"tournament_id": of["t"]}, {"series_id": of["series"]}
        return {
            "lines list": ("lines", {"operation": "list", **series}), "areas list": ("areas", {"operation": "list", **t}),
            "plan show": ("plan", {"operation": "show", "layout_id": of["layout"]}),
            "16 tournament": ("16", {"operation": "tournament", **t}), "16 games": ("16", {"operation": "games", **t, "round": 1}), "16 match": ("16", {"operation": "match", **t, "ref": ref}),
            "16 ticker": ("16", {"operation": "ticker", **t}),
        }

    here = {"t": evening.t, "series": sid, "track": track, "history": history["id"], "place": tables["Tisch 1"], "other": tables["Tisch 2"], "layout": layout, "object": hall,
            "block": block, "game": game["id"], "match": match["id"], "invitation": link["invitation_id"]}
    every = orders(here)
    helper = {"areas block", "areas unblock", "areas move", "08 set"}  # what somebody who enters results may do
    out_of = {"n": 0}

    def no(c, person: str, what: str, order: tuple[str, dict], code, *words: str, writes: bool = False):
        out_of["n"] += 1
        since = cli.place()
        got = cli.never(c, f"{person}: {what}", person, *order, code, *words)
        if code != "NOT_FOUND" and person != "Olaf" and not writes:  # whose right or scope is missing, that person's order never goes out; about departments and other clubs the service decides
            c.eq(f"{person}: {what} geht nicht hinaus", cli.writes(cli.asked(since)), [])
        return got

    with run.step("Vera (spielt mit), Helga (Mitglied)", "RECHT-1", "alle neuen Aufträge und die Lesewege der Leitung: ohne Recht abgelehnt, nichts gespeichert") as (c, out):
        for person in ("Vera", "Helga"):
            for what, order in {**every, **reads(here)}.items():
                no(c, person, what, order, RIGHT)
        for what, order in views(here).items():
            got = cli.call("Helga", *order)
            c.ok(f"Helga darf lesen: {what}", got.code == 0 and got.result is not None, got)
        out["abgelehnt"] = out_of["n"]

    with run.step("Rosa (trägt Ergebnisse ein), Olaf (verwaltet nur Tennisplätze)", "RECHT-2", "nur was zum Eintragen von Ergebnissen gehört; Pläne und Sperren nur in der eigenen Abteilung") as (c, out):
        for what, order in {**{k: v for k, v in every.items() if k not in helper}, **{k: v for k, v in reads(here).items() if k != "05 readiness"}}.items():
            no(c, "Rosa", what, order, RIGHT)
        for what in ("plan create", "plan update", "plan delete", "block create", "block lift"):
            no(c, "Olaf", what, every[what], RIGHT)
        c.eq("nichts davon ist da", rows(f"select (select count(*) from t2_track where series_id = '{sid}' and deleted_at is null) as linien, (select count(*) from t2_place where tournament_id = '{evening.t}' and deleted_at is null) as tische, "
                                         f"(select count(*) from t2_series_history where series_id = '{sid}' and deleted_at is null) as nachträge"), [{"linien": 1, "tische": 2, "nachträge": 1}])

    with run.step("Udo (leitet einen anderen Verein)", "RECHT-3", "alles eines anderen Vereins ist nicht da: schreiben, lesen und ansehen, mit demselben Satz wie bei einer Kennung, die es nie gab") as (c, out):
        nowhere = {k: rid() for k in here}
        ours = lambda: env.rows("object", f"select id::text as id, name, version from object_layouts where club_id = '{HOST.id}' and deleted_at is null order by id")  # noqa: E731
        plans = ours()
        for made in (orders, reads, views):
            theirs, never = made(here), made(nowhere)
            for what in theirs:
                if what == "plan create":  # with a department of the other club: it becomes a plan of the own club
                    cli.do("Udo", *theirs[what])
                    c.eq("Udo legt keinen Plan im anderen Verein an", ours(), plans)
                    continue
                if what in ("plan show", "plan update", "plan delete", "block create"):  # objekt-anlage v1, 8.3: a stranger gets 403
                    got = no(c, "Udo", what, theirs[what], "PERMISSION_DENIED", writes=what != "plan show")
                    if what == "plan show":
                        c.ok("Udo erfährt, dass Pläne nur Mitglieder sehen", "sehen nur Mitglieder seines Vereins" in got.said, got.said)
                    continue
                got = no(c, "Udo", what, theirs[what], "NOT_FOUND")
                unknown = cli.call("Udo", *never[what])
                c.eq(f"Udo: {what} klingt wie nie da gewesen", got.said, (cli.confirm("Udo", unknown) if unknown.preview else unknown).said)
        for what, order in (("rankings", {"operation": "rankings", "scope": "series", "series_id": sid}), ("chronicle", {"operation": "chronicle", "series_id": sid}),
                            ("head_to_head", {"operation": "head_to_head", "series_id": sid, "a": f"{evening.t}:1", "b": f"{evening.t}:2"}), ("cheer", {"operation": "cheer", "tournament_id": evening.t, "ref": ref, "side": "home"})):
            got = cli.call("Udo", "16", order)
            c.eq(f"Udo: {what} verrät nichts", [w for w in ("Stichbauer", "Kartenlechner", "Schrankenwatten") if w in got.out + got.err], [])

    own = {"16 cheer": ("16", {"operation": "cheer", "tournament_id": evening.t, "ref": ref, "side": "home"}), "16 rankings_objection": ("16", {"operation": "rankings_objection", "object": True}),
           "play table_dispute": ("play", {"operation": "table_dispute", "tournament_id": evening.t, "table_no": game["table_no"]})}
    with run.step("Lena (Anmeldung nur zum Lesen, sonst alle Rechte)", "RECHT-4", "kein Auftrag geht hinaus, lesen geht") as (c, out):
        for what, order in {**every, **own}.items():
            no(c, "Lena", what, order, "SCOPE_REQUIRED", "Scope")
        for what, order in {**views(here), "02 history_list": reads(here)["02 history_list"]}.items():
            got = cli.call("Lena", *order)
            c.ok(f"Lena darf lesen: {what}", got.code == 0 and got.result is not None, got)

    with run.step("Oskar (Anmeldung ohne Zugriff auf Objekte und Buchungen)", "RECHT-5", "Pläne, Sperren, freie Zeiten und Übernehmen aus dem Plan brauchen ihren eigenen Zugriff") as (c, out):
        times = {"start_time": ought.berlin(2027, 5, 10, 10), "end_time": ought.berlin(2027, 5, 10, 11)}
        for what, order in {**{k: v for k, v in every.items() if k.startswith(("plan", "block", "areas from_layout"))}, "plan list": ("plan", {"operation": "list"}), "plan show": views(here)["plan show"],
                            "block list": ("block", {"operation": "list"}), "free check": ("free", {"operation": "check", "object_ids": [hall], **times})}.items():
            no(c, "Oskar", what, order, "SCOPE_REQUIRED", "Scope")
        cli.do("Oskar", "areas", {"operation": "create", "tournament_id": evening.t, "places": [{"name": "Oskars Tisch"}]})
        c.eq("Spielflächen von Hand gehen", [p["name"] for p in evening.now["places"]], ["Tisch 1", "Tisch 2", "Oskars Tisch"])
        out["abgelehnt"] = out_of["n"]
