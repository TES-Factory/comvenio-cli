"""MIT: two entries of one person in the member list are merged. The automation-service then asks every service to put the
entry that stays in place of the other one; here it is asked of the tournament-service the way its merge_client.py does it.
Every row of the service is compared, before and after."""
from __future__ import annotations

import json

import desk
import environment as env
import ought
import stage
import stock
import world
from calls import Caller
from cli import rid
from stage import VERA, pair
from world import HOST, PERSONS

OLD, STAYS = world.uid("member-Helga-doppelt"), PERSONS["Helga"].member_id  # typed in by hand once, and later signed up with an account
NAME = PERSONS["Helga"].name
VERAS = PERSONS["Vera"].member_id
WAY = "/internal/replace-member-id"
# Tables of the older area, the column that names a member there, and how the answer calls it.
NAMED = {("tournament_participants", "captain_member_id"): "participant_captains", ("tournament_participant_members", "member_id"): "participant_members",
         ("tournament_series_ranking_entries", "member_id"): "series_rankings", ("tournament_match_events", "player_id"): "match_players",
         ("tournament_match_events", "secondary_player_id"): "match_second_players", ("tournament_team_members", "member_id"): "team_members"}
LISTS = {("t2_entry", "members"): "entries", ("t2_solo", "person"): "solo_players"}


def everything() -> dict[str, dict[str, dict]]:
    """Every row of the tournament-service, by table and id."""
    names = [r["name"] for r in env.rows("tournament", "select relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where relkind = 'r' and nspname = 'public' and relname <> 'alembic_version'")]
    return {n: {r.get("id") or json.dumps(r, sort_keys=True): r for r in env.rows("tournament", f'select * from "{n}"')} for n in names}


def replaced(x):
    return json.loads(json.dumps(x).replace(OLD, STAYS))


def squad(team: dict) -> list:
    return sorted((m["jersey_number"], m["member_id"]) for m in team["members"])


def inside(x) -> list[str]:
    """The fields for the management, wherever they stand in an answer."""
    if isinstance(x, list):
        return sorted({k for e in x for k in inside(e)})
    if not isinstance(x, dict):
        return []
    return sorted({k for k in x if k in ("members", "notes", "referee", "created_by", "updated_by")} | {k for v in x.values() for k in inside(v)})


def old_member(sim, name: str, team: str, member: str, number: int, gone: bool = False) -> None:
    """No way of the service writes the members of a team, they are there from earlier."""
    deleted = "'2026-09-02T08:00:00Z'" if gone else "null"
    sim.sql(f"insert into tournament_team_members (id, club_id, created_by, created_at, team_id, member_id, role, jersey_number, is_active, is_default, version, deleted_at) values "
            f"('{world.uid(name)}', '{HOST.id}', '{PERSONS['Hanna'].id}', '2026-09-01T08:00:00Z', '{team}', '{member}', 'player', {number}, {str(not gone).lower()}, false, 1, {deleted})")


def merged(sim) -> None:
    run, cli = sim.run, sim.cli
    service = Caller(world.PORT["tournament"])  # past the gateway, as the services ask each other
    body = {"old_member_id": OLD, "new_member_id": STAYS, "club_id": HOST.id}
    # the counter-check plays this scene more than once with the same members
    env.sql("member", f"delete from members where id = '{OLD}'; " + stock._member(OLD, HOST.id, *NAME.split(" ", 1)))
    views: dict = {}
    seen = lambda: {k: view() for k, view in views.items()}  # noqa: E731
    holds = lambda rows, *more: sorted(k for k, x in rows.items() if OLD in json.dumps(x) and k not in more)  # noqa: E731

    with run.step("Hanna (Turnierleitung), Rosa (nur Ergebnisse), automation-service", "MIT-1", "POST /internal/replace-member-id, alter Turnierbereich: Kapitän, Mitglied eines Teilnehmers und eines Teams, Spieler in Spielereignissen und Rangliste nennen danach das bleibende Mitglied (B-2026-12-22-27-105)") as (c, out):
        cup = stage.Older(sim, "Alte Runde mit Helga")
        captain = cup.give("14.mannschaft", tournament_id=cup.t, name="Helgas Paar", participant_kind="pair", member_id=OLD)["participant_id"]
        other = cup.give("14.mannschaft", tournament_id=cup.t, name="Veras Paar", participant_kind="pair", member_id=VERAS)["participant_id"]
        cup.make("Hanna", f"/tournaments/{cup.t}/participants/{other}/members", {"member_id": OLD, "display_name": NAME, "role": "substitute"})
        teams = [cup.make("Hanna", "/teams/", {"name": n, "club_id": HOST.id, "tournament_id": cup.t})["id"] for n in ("Mannschaft Eins", "Mannschaft Zwei")]
        # in the second team the person stands twice
        for at, (team, member, number) in enumerate(((teams[0], OLD, 7), (teams[1], OLD, 8), (teams[1], STAYS, 9), (teams[1], VERAS, 10))):
            old_member(sim, f"old-team-member-{at}", team, member, number)
        cup.start()
        match = cup.matches()[0]["id"]
        for event in ({"event_type": "goal", "player_id": OLD}, {"event_type": "substitution", "player_id": VERAS, "secondary_player_id": OLD}, {"event_type": "goal", "player_id": VERAS}):
            cup.make("Rosa", "/match-events/", {"match_id": match, "minute": 5, **event})
        for rank, entry in enumerate(({"participant_name": NAME, "member_id": OLD}, {"participant_name": "Helgas Paar", "member_id": OLD, "participant_key": "von Hand"}, {"participant_name": PERSONS["Vera"].name, "member_id": VERAS}), 1):
            cup.make("Hanna", f"/tournament-series/{cup.series}/ranking-entries", {"rank": rank, "points": 100 - rank, **entry})

        # the newer area: a pair in a finished evening, a single in an open tournament, somebody looking for a partner
        evening = stage.Watten(sim, "Watten mit Helga", ought.berlin(2027, 12, 4), pairs=(VERA,))
        add = lambda t, entry, **more: cli.do("Hanna", "04", {"operation": "add", "tournament_id": t, "informed": True, "entries": [entry], **more})  # noqa: E731
        add(evening.t, {"name": f"{NAME} / Ida Mitspielerin", "members": [{"name": NAME, "member_id": OLD}, {"name": "Ida Mitspielerin"}]}, expected_version=evening.now["version"], request_id=rid(), notice=2)
        evening.look()
        evening.control("start", seed=7)
        evening.beat(VERA, 7)
        evening.finish()
        tennis = stage.Balls(sim, "Tennis mit Helga", ought.berlin(2027, 12, 5, 9), "tennis", ("Vera",), tables=("Platz 1",))
        add(tennis.t, {"name": NAME, "kind": "single", "members": [{"name": NAME, "member_id": OLD}]})
        looking = stage.Watten(sim, "Watten auf Partnersuche", ought.berlin(2027, 12, 6), pairs=())
        for name in (NAME, "Ida Mitspielerin"):
            cli.do("Hanna", "11", {"operation": "add_solo", "tournament_id": looking.t, "expected_version": looking.now["version"], "request_id": rid(), "display_name": name, "informed": True, "notice": 2})
        # today a single registration never gets a member id; a row of that kind is set here to see it moved as well
        sim.sql(f"update t2_solo set person = (person::jsonb || '{{\"member_id\": \"{OLD}\"}}')::json where tournament_id = '{looking.t}' and display_name = '{NAME}'")

        get = lambda path, view=None: lambda: cli.ask("Hanna", path, view=view)  # noqa: E731
        views.update({"Teilnehmer": get(f"/tournaments/{cup.t}/participants"), "Spielereignisse": get(f"/match-events/match/{match}"),
                      "Rangliste der Reihe": get(f"/tournament-series/{cup.series}/ranking-entries"), "Watten, Leitung": get(f"/v2/tournaments/{evening.t}", "management"), "Tennis, Leitung": get(f"/v2/tournaments/{tennis.t}", "management")})
        for name, team in zip(("erste Mannschaft", "zweite Mannschaft"), teams):
            got = cup.send("Hanna", "GET", f"/teams/{team}")
            if c.eq(f"{name}: Ansicht mit ihren Mitgliedern", got.status, 200):
                views[name] = get(f"/teams/{team}")
            else:
                c.bad[-1].update(antwort=repr(got))
        was, shown = everything(), seen()
        c.eq("vorher nennt jede Ansicht das alte Mitglied", holds(shown), sorted(views))
        full = {n: rows for n, rows in was.items() if OLD in json.dumps(rows)}
        c.eq("und diese Tabellen", sorted(full), sorted({t for t, _ in (*NAMED, *LISTS)}))
        amount = {**{key: sum(r[column] == OLD for r in was[table].values()) for (table, column), key in NAMED.items()},
                  **{key: sum(OLD in json.dumps(r[column]) for r in was[table].values()) for (table, column), key in LISTS.items()}}
        c.eq("eigene Zählung", amount, {"participant_captains": 1, "participant_members": 2, "series_rankings": 2, "match_players": 1, "match_second_players": 1, "team_members": 2, "entries": 2, "solo_players": 1})

        before = desk.prints()
        c.eq("ohne Schlüssel der Dienste und mit einem falschen", (service("Hanna", "POST", WAY, body).status, service(None, "POST", WAY, body, headers={"x-internal-api-key": "falsch"}).status), (422, 403))
        c.eq("dabei geschrieben", desk.changed(before, desk.prints()), [])
        got = service("internal", "POST", WAY, body)
        c.eq("Antwort", (got.status, got.body), (200, {"updated_rows": sum(amount.values()), "details": amount}))
        now, there = everything(), seen()

        def older(table: str, rows: dict) -> dict:
            """The older area dates a changed row anew; everything else in it has to stay."""
            return {k: {f: v for f, v in r.items() if f != "updated_at" or OLD not in json.dumps(was[table][k])} for k, r in rows.items()}

        twice, twin = world.uid("old-team-member-1"), world.uid("old-team-member-2")
        for table in sorted({t for t, _ in NAMED} - {"tournament_team_members"}):
            c.eq(f"{table}: nur das Mitglied ist ein anderes", older(table, now[table]), older(table, replaced(was[table])))
            c.count += len(now[table])
        rows = now["tournament_team_members"]
        c.eq("erste Mannschaft: das bleibende Mitglied mit derselben Nummer", [(r["member_id"], r["jersey_number"], r["is_active"], r["deleted_at"]) for r in rows.values() if r["team_id"] == teams[0]], [(STAYS, 7, True, None)])
        c.eq("zweite Mannschaft: die Person steht nur noch einmal da", sorted((r["member_id"], r["jersey_number"]) for r in rows.values() if r["team_id"] == teams[1] and not r["deleted_at"]), sorted([(STAYS, 9), (VERAS, 10)]))
        c.eq("der doppelte Eintrag ist stillgelegt, der andere unberührt", (rows[twice]["is_active"], bool(rows[twice]["deleted_at"]), rows[twin]), (False, True, was["tournament_team_members"][twin]))
        c.eq("Schlüssel der Rangliste", sorted(r["participant_key"] for r in now["tournament_series_ranking_entries"].values() if r["member_id"] == STAYS), sorted([f"member:{STAYS}", "von Hand"]))
        c.eq("das alte Mitglied steht noch in", {n: holds(rows, twice) for n, rows in now.items() if holds(rows, twice)}, {})
        dated = lambda x: json.loads(json.dumps(x), object_hook=lambda d: {k: v for k, v in d.items() if k != "updated_at"})  # noqa: E731
        if "zweite Mannschaft" in views:
            c.eq("zweite Mannschaft: die Ansicht nennt die Person einmal", squad(there["zweite Mannschaft"]), sorted([(9, STAYS), (10, VERAS)]))
        for name in (x for x in views if not x.endswith(", Leitung") and x != "zweite Mannschaft"):
            c.eq(f"{name}: dieselbe Ansicht mit dem bleibenden Mitglied", dated(there[name]), dated(replaced(shown[name])))
        c.eq("Kapitän", next(p["captain_member_id"] for p in there["Teilnehmer"] if p["id"] == captain), STAYS)

    with run.step("Hanna (Turnierleitung), automation-service", "MIT-2", "POST /internal/replace-member-id, neuer Turnierbereich: Starts und Einzelanmeldung nennen danach das bleibende Mitglied; Zahl der Starts und Plätze und die Änderungszeit der Turniere bleiben, ein zweiter Aufruf ändert nichts (B-2026-12-22-27-105)") as (c, out):
        for table in sorted({t for t, _ in LISTS}):  # with version and updated_at: the periods for erasing go on
            c.eq(f"{table}: nur das Mitglied ist ein anderes", now[table], replaced(was[table]))
            c.count += len(now[table])
        for name in ("Watten, Leitung", "Tennis, Leitung"):
            c.eq(f"{name}: dieselbe Ansicht mit dem bleibenden Mitglied", there[name], replaced(shown[name]))
        kept = {n for n in now if n not in {t for t, _ in (*NAMED, *LISTS)}}
        c.eq("jede andere Tabelle ist unverändert", sorted(n for n in kept if now[n] != was[n]), [])
        c.count += len(kept)
        c.eq("auch Version und Änderungszeit der Turniere", [now[n] == was[n] for n in ("tournaments", "t2_tournament")], [True, True])
        size = lambda rows: {n: len(rows[n]) for n in ("tournament_participants", "tournament_matches", "t2_entry", "t2_solo", "t2_placement", "t2_game")}  # noqa: E731
        c.eq("Starts, Spiele und Plätze", size(now), size(was))
        ranks = sorted((r["rank"], now["t2_entry"][r["entry_id"]]["name"]) for r in now["t2_placement"].values() if r["tournament_id"] == evening.t)
        c.eq("Endstand des Abends", ranks, [(1, pair(VERA)), (2, f"{NAME} / Ida Mitspielerin")])
        before = desk.prints()
        got = service("internal", "POST", WAY, body)
        c.eq("zweiter Aufruf", (got.status, got.body), (200, {"updated_rows": 0, "details": dict.fromkeys(amount, 0)}))
        c.eq("zweiter Aufruf: geschrieben", desk.changed(before, desk.prints()), [])

    with run.step("Hanna (Turnierleitung), Vera (Mitglied), Noemi (ohne Rechte), Nora (ohne Verein), Udo (anderer Verein), ein Gast ohne Anmeldung", "TEAM-1", "alter Turnierbereich, GET /teams/{id} und GET /matches/{id} eines öffentlichen Turniers: Bilanz, Spiele, Mannschaften und Sieger für alle; Mitglieder, Notizen, Schiedsrichter, Konten und Näheres zu Terminvorschlägen nur für Personen, die Turniere sehen oder verwalten dürfen; Gelöschtes für niemanden (B-2026-12-22-18-212, -213)") as (c, out):
        rules = {"default_scheduling": "self_scheduled_with_deadlines"}
        pokal = stage.Older(sim, "Offener Vereinspokal", is_public=True)
        red, blue = (pokal.make("Hanna", "/teams/", {"name": n, "club_id": HOST.id, "tournament_id": pokal.t, "notes": "Trikots liegen im Keller"})["id"] for n in ("Rot", "Blau"))
        for name, member, number, gone in (("red-7", STAYS, 7, False), ("red-10", VERAS, 10, False), ("red-11", PERSONS["Wanda"].member_id, 11, True)):
            old_member(sim, name, red, member, number, gone)
        record = {"wins": 2, "draws": 1, "losses": 1, "goals_for": 7, "goals_against": 4}
        c.eq("Bilanz eintragen", pokal.send("Hanna", "PATCH", f"/teams/{red}", record).status, 200)
        home, away, dropped = (pokal.make("Hanna", "/matches/", {"tournament_id": pokal.t, "club_id": HOST.id, "team_home_id": one, "team_away_id": two})["id"] for one, two in ((red, blue), (blue, red), (red, blue)))
        c.eq("ein Spiel löschen", pokal.send("Hanna", "DELETE", f"/matches/{dropped}").status, 204)
        played = {"status": "completed", "score_home": 3, "score_away": 1, "winner_id": red, "referee": "Schorsch Pfeifer", "notes": "Flutlicht defekt"}
        c.eq("ein Spiel eintragen", pokal.send("Hanna", "PATCH", f"/matches/{home}", played).status, 200)
        runde = stage.Older(sim, "Offene Platzrunde", is_public=True, rules_config=rules)
        runde.enter("Vera", "Wanda")
        runde.start()
        open_match = runde.match("Vera", "Wanda")
        offer = {"starts_at": ought.berlin(2027, 12, 7, 18), "ends_at": ought.berlin(2027, 12, 7, 19), "location": "Platz am Bach"}
        c.eq("Vera schlägt eine Zeit vor", runde.send("Vera", "POST", f"/matches/{open_match}/schedule/proposal", offer).status, 200)
        proposer = next(s["participant_id"] for m in runde.matches() for s in m["sides"] if s["participant_name"] == PERSONS["Vera"].name)

        ids = {OLD, *(i for p in PERSONS.values() for i in (p.id, p.member_id) if i)}
        known = lambda got: sorted(i for i in ids if i in got.text)  # noqa: E731
        for person, entitled in (("Hanna", True), ("Vera", True), ("Noemi", False), ("Nora", False), ("Udo", False), (None, False)):
            who, answers = person or "Gast", {}
            for what, path in (("Mannschaft", f"/teams/{red}"), ("Spiel", f"/matches/{home}"), ("offenes Spiel", f"/matches/{away}"), ("Spiel mit Vorschlag", f"/matches/{open_match}")):
                got = pokal.send(person, "GET", path)
                if c.eq(f"{who}, {what}: Antwort", got.status, 200):
                    answers[what] = got.body
                    if not entitled:
                        c.eq(f"{who}, {what}: Felder nur für die Leitung, auch in verschachtelten Spielen und Mannschaften", inside(got.body), [])
                        c.eq(f"{who}, {what}: Konten und Mitglieder", known(got), [])
                else:
                    c.bad[-1].update(antwort=repr(got))
            if len(answers) < 4:
                continue
            team, done, still, offered = answers.values()
            c.eq(f"{who}: Tordifferenz und Spielzahl", (team["goal_difference"], team["matches_played"]), (7 - 4, 2 + 1 + 1))
            c.eq(f"{who}: Spiele zu Hause und auswärts, ohne das gelöschte", ([m["id"] for m in team["home_matches"]], [m["id"] for m in team["away_matches"]]), ([home], [away]))
            c.eq(f"{who}: das Spiel mit Ergebnis", (done["is_completed"], done["has_score"], done["score_home"], done["score_away"], done["team_home"]["name"], done["team_away"]["name"], done["winner"]["name"]), (True, True, 3, 1, "Rot", "Blau", "Rot"))
            c.eq(f"{who}: das Spiel ohne Ergebnis", (still["is_completed"], still["has_score"], still["score_home"], still["score_away"], still["team_home"]["name"], still["team_away"]["name"], still["winner"]), (False, False, None, None, "Blau", "Rot", None))
            told = offered["schedule_metadata"]["self_scheduling"]
            c.eq(f"{who}: der Vorschlag", (told["state"], told["proposed_by_participant_id"], ought.at(told["starts_at"]), ought.at(told["ends_at"]), told["location"]), ("proposed", proposer, ought.at(offer["starts_at"]), ought.at(offer["ends_at"]), offer["location"]))
            c.eq(f"{who}: Näheres dazu", sorted(set(told) - {"state", "proposed_by_participant_id", "starts_at", "ends_at", "location"}), ["proposed_at"] if entitled else [])
            if entitled:
                c.eq(f"{who}: Mitglieder ohne das gelöschte", squad(team), [(7, STAYS), (10, VERAS)])
                c.eq(f"{who}: Notizen, Schiedsrichter und wer es anlegte", (team["notes"], done["notes"], done["referee"], team["created_by"], done["created_by"], done["team_home"]["notes"]),
                     ("Trikots liegen im Keller", "Flutlicht defekt", "Schorsch Pfeifer", PERSONS["Hanna"].id, PERSONS["Hanna"].id, "Trikots liegen im Keller"))
        hidden_match = cup.matches()[0]["id"]
        for person, status in (("Noemi", 403), ("Udo", 403), (None, 401)):
            for what, path in (("Mannschaft", f"/teams/{teams[0]}"), ("Spiel", f"/matches/{hidden_match}")):
                c.eq(f"{person or 'Gast'}: {what} eines nicht öffentlichen Turniers", cup.send(person, "GET", path).status, status)
        out.update(personen=6)
