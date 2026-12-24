"""LIN: a series with its lines, what the service proposes next, and the years before Comvenio. The dates are the examples of
the contract turnier-hub-oberflaeche v2 § 3.4."""
from __future__ import annotations

import ought
import stage

SERIES = "Lindenauer Kartentage"
WINTER, SUMMER, EASTER = "Winterwatten", "Sommerwatten", "Osterwatten"
YEAR = ought.today().year
CHAMPION, STORY = "Alois Altmeister / Zenta Altmeister", "Der Strom fiel aus, gespielt wurde bei Kerzenlicht."


def lines(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    head = {"gegenstand": SERIES}
    sid = ""
    listed = lambda person="Hanna", view="management": cli.ask(person, f"/v2/series/{sid}/tracks", view=view)  # noqa: E731
    line = lambda title: next(x for x in listed()["tracks"] if x["title"] == title)  # noqa: E731
    stored = lambda what="title, every_years, month, position": f"select {what} from t2_track where series_id = '{sid}' and deleted_at is null order by position, created_at"  # noqa: E731

    with run.step("Hanna (Turnierleitung)", "LIN-1", "02 create, 11.tracks create und list: Reihe mit drei Linien, zwei mit festem Rhythmus") as (c, out):
        sid = cli.now(c, "Hanna", "02", {"operation": "create", "title": SERIES, "sport": "watten", "visibility": "public"}).result["id"]
        c.eq("Reihe gespeichert", rows(f"select title, sport, visibility from t2_series where id = '{sid}'"), [{"title": SERIES, "sport": "watten", "visibility": "public"}])
        for at, (title, years, month) in enumerate(((WINTER, 1, 1), (SUMMER, 4, 8), (EASTER, None, None))):
            rhythm = {"every_years": years, "month": month} if years else {}
            made = cli.order(c, "Hanna", "lines", {"operation": "create", "series_id": sid, "title": title, "position": at, **rhythm},
                             {**head, "legt_an": title, "rhythmus": [years, month] if years else None, "sieht": "members"}, touches="tournament.t2_series tournament.t2_track")
            c.eq(f"{title}: noch nichts gespielt, nichts vorgeschlagen", [made.result.get(k) for k in ("state", "suggestion", "last", "planned")], ["new", None, None, None])
        c.eq("Linien gespeichert", rows(stored()), [{"title": WINTER, "every_years": 1, "month": 1, "position": 0}, {"title": SUMMER, "every_years": 4, "month": 8, "position": 1},
                                                    {"title": EASTER, "every_years": None, "month": None, "position": 2}])
        cli.shows(c, "list", "Hanna", "lines", {"operation": "list", "series_id": sid}, listed())
        cli.shows(c, "02 show", "Hanna", "02", {"operation": "show", "series_id": sid}, cli.ask("Hanna", f"/v2/series/{sid}"))

    with run.step("Hanna (Turnierleitung)", "LIN-2", "nach je einer Ausgabe: Zustand und nächster Termin wie in den Beispielen des Vertrags") as (c, out):
        winter, summer = ought.berlin(2027, 1, 16), ought.berlin(2027, 8, 14, 14)
        first = stage.played(sim, f"{WINTER} 2027", winter, 9, order={"series_id": sid, "track_id": line(WINTER)["id"]})
        second = stage.played(sim, f"{SUMMER} 2027", summer, 11, order={"series_id": sid, "track_id": line(SUMMER)["id"]})
        want = {WINTER: ("2028-01-15", ought.suggestion(winter, 1, 1), first), SUMMER: ("2031-08-09", ought.suggestion(summer, 4, 8), second)}
        for (title, (date, proposed, edition)), label in zip(want.items(), ("2027", "2027-2")):  # the second of a year in the series (turnier-ansicht v1)
            c.eq(f"{title}: eigene Rechnung trifft das Beispiel des Vertrags", proposed["date"], date)
            got = line(title)
            c.eq(f"{title}: Vorschlag", got["suggestion"], {**proposed, "copy_from": edition.t})
            c.eq(f"{title}: Zustand", got["state"], "due" if proposed["creatable"] else "waiting")
            c.eq(f"{title}: letzte Ausgabe", (got["last"]["tournament_id"], got["last"]["edition"], got["counts"]["editions"]), (edition.t, label, 1))
        cli.shows(c, "list", "Hanna", "lines", {"operation": "list", "series_id": sid}, listed())
        for until, titles in (("2028-12-31", [WINTER]), ("2031-12-31", [WINTER, SUMMER]), ("2028-01-14", [])):
            got = cli.shows(c, f"list_club bis {until}", "Hanna", "lines", {"operation": "list_club", "suggest_until": until}, cli.ask("Hanna", "/v2/tracks", suggest_until=until))
            c.eq(f"Vorschläge bis {until}", [x["title"] for x in got.get("tracks", []) if x["series"]["id"] == sid], titles)
        got = cli.shows(c, "list als Mitglied", "Helga", "lines", {"operation": "list", "series_id": sid}, listed("Helga", None))
        c.eq("Mitglied liest Linien, aber keine Zahl der Nachträge", ([x["title"] for x in got.get("tracks", [])], [x for x in got.get("tracks", []) if "history" in x["counts"]]),
             ([WINTER, SUMMER, EASTER], []))

    change = lambda of, **changes: {"operation": "update", "series_id": sid, "track_id": line(of)["id"], "version": line(of)["version"], "changes": changes}  # noqa: E731
    with run.step("Hanna (Turnierleitung)", "LIN-3", "11.tracks update: umbenennen, Rhythmus ändern und nehmen, ordnen, nichts ändern") as (c, out):
        named = {**head, "sieht": "members"}
        cli.order(c, "Hanna", "lines", change(EASTER, title="Kirtawatten", every_years=2, month=10, position=5),
                  {**named, "linie": EASTER, "neuer_name": "Kirtawatten", "rhythmus": [2, 10], "bisher": None, "stelle": [5, 2]}, touches="tournament.t2_series tournament.t2_track",
                  effect={stored("title, every_years, month, position") : [{"title": WINTER, "every_years": 1, "month": 1, "position": 0}, {"title": SUMMER, "every_years": 4, "month": 8, "position": 1},
                                                                            {"title": "Kirtawatten", "every_years": 2, "month": 10, "position": 5}]})
        cli.order(c, "Hanna", "lines", change("Kirtawatten", every_years=None, month=None), {**named, "linie": "Kirtawatten", "rhythmus": None, "bisher": [2, 10], "vorschlag": False},
                  touches="tournament.t2_series tournament.t2_track", effect={f"select every_years, month from t2_track where series_id = '{sid}' and title = 'Kirtawatten'": [{"every_years": None, "month": None}]})
        cli.order(c, "Hanna", "lines", change(WINTER, title=WINTER), {**head, "linie": WINTER, "nichts": True})
        c.eq("die Ausgabe behält ihren Titel", first.now["title"], f"{WINTER} 2027")

    with run.step("Hanna (Turnierleitung)", "LIN-4", "Linien, die es so nicht geben darf: gleicher Titel, alte Fassung, zweite geplante Ausgabe, belegte Linie löschen") as (c, out):
        cli.never(c, "gleicher Titel, andere Schreibung", "Hanna", "lines", {"operation": "create", "series_id": sid, "title": WINTER.upper()}, "CONFLICT", "mit diesem Titel")
        cli.never(c, "alte Fassung", "Hanna", "lines", {**change("Kirtawatten", position=7), "version": 1}, "CONFLICT", "inzwischen geändert")
        cli.never(c, "Rhythmus ohne Monat", "Hanna", "lines", {"operation": "create", "series_id": sid, "title": "Halb", "every_years": 2}, ("INVALID_INPUT", "VALIDATION_FAILED"))
        cli.never(c, "belegte Linie löschen", "Hanna", "lines", {"operation": "delete", "series_id": sid, "track_id": line(WINTER)["id"]}, "CONFLICT", "1")
        plan = {"operation": "create", "preset": "preiswatten", "series_id": sid, "track_id": line(WINTER)["id"], "starts_at": ought.berlin(2028, 1, 15)}
        planned = cli.do("Hanna", "03", {**plan, "title": f"{WINTER} 2028"})["id"]
        got = line(WINTER)
        c.eq("geplant statt vorgeschlagen", (got["state"], got["planned"]["tournament_id"], got["suggestion"]), ("planned", planned, None))
        cli.never(c, "zweite geplante Ausgabe der Linie", "Hanna", "03", {**plan, "title": "Noch eins"}, "CONFLICT", "geplant")
        cli.order(c, "Hanna", "lines", {"operation": "delete", "series_id": sid, "track_id": line("Kirtawatten")["id"]}, {**head, "löscht": "Kirtawatten", "endgültig": True},
                  touches="tournament.t2_series tournament.t2_track", effect={stored("title"): [{"title": WINTER}, {"title": SUMMER}]})

    path = f"/v2/series/{sid}/history"
    past = lambda: cli.ask("Hanna", path)  # noqa: E731
    entry = lambda year: next(x for x in past()["history"] if x["year"] == year)  # noqa: E731
    add = lambda year, title, **more: {"operation": "history_add", "series_id": sid, "year": year, "title": title, **more}  # noqa: E731
    told = {**head, "sieht": "admins", "zählt": False}
    texts = "select title, year, champion_label, story, track_id is not null as line from t2_series_history where series_id = '%s' and year = %d and deleted_at is null"
    with run.step("Hanna (Turnierleitung)", "LIN-5", "02 history_add, history_list: mit und ohne Sieger, Zusage der Information, vergebenes Jahr, Frist abgelaufen") as (c, out):
        cli.order(c, "Hanna", "02", add(2019, "Watten 2019"), {**told, "nachtrag": "Watten 2019", "jahr": 2019}, touches="tournament.t2_series tournament.t2_series_history",
                  effect={texts % (sid, 2019): [{"title": "Watten 2019", "year": 2019, "champion_label": None, "story": None, "line": False}]})
        full = dict(track_id=line(WINTER)["id"], champion_label=CHAMPION, story=STORY)
        cli.order(c, "Hanna", "02", add(YEAR - 3, "Watten im Schnee", informed=True, **full),
                  {**told, "nachtrag": "Watten im Schnee", "jahr": YEAR - 3, "linie": WINTER, "sieger": len(CHAMPION), "erinnerung": len(STORY), "aufbewahrt": "Siegerangabe und Erinnerung", "bis": YEAR + 7},
                  touches="tournament.t2_series tournament.t2_series_history", effect={texts % (sid, YEAR - 3): [{"title": "Watten im Schnee", "year": YEAR - 3, "champion_label": CHAMPION, "story": STORY, "line": True}]})
        cli.never(c, "Sieger ohne die Zusage, dass die Personen es wissen", "Hanna", "02", add(YEAR - 4, "Ohne Zusage", **full), ("INVALID_INPUT", "VALIDATION_FAILED"), "informed")
        cli.never(c, "dasselbe Jahr noch einmal", "Hanna", "02", add(2019, "watten 2019"), "CONFLICT", "2019")
        cli.never(c, "ein Jahr, das noch läuft", "Hanna", "02", add(YEAR, "Heuer"), ("INVALID_INPUT", "VALIDATION_FAILED"))
        old = stage.played(sim, f"{SUMMER} im alten Jahr", ought.berlin(YEAR - 2, 8, 9), 8, order={"series_id": sid, "track_id": line(SUMMER)["id"]})
        cli.never(c, "in dem Jahr hat die Linie schon eine Ausgabe", "Hanna", "02", add(YEAR - 2, "Nachgetragen", track_id=line(SUMMER)["id"]), "CONFLICT", str(YEAR - 2))
        out["alt"] = old.title
        cli.do("Hanna", "02", {"operation": "update", "series_id": sid, "version": cli.ask("Hanna", f"/v2/series/{sid}")["version"], "changes": {"names_retention": {"winners": 5}}})
        cli.order(c, "Hanna", "02", add(YEAR - 7, "Längst vorbei", champion_label=CHAMPION, informed=True),
                  {**told, "nachtrag": "Längst vorbei", "jahr": YEAR - 7, "sieger": len(CHAMPION), "aufbewahrt": None, "frist": 5}, touches="tournament.t2_series tournament.t2_series_history")
        c.eq("nach der Frist nicht mehr zu lesen", entry(YEAR - 7)["champion_label"], None)
        got = cli.shows(c, "history_list", "Hanna", "02", {"operation": "history_list", "series_id": sid}, past())
        c.eq("Jahre", sorted(x["year"] for x in got.get("history", [])), sorted([2019, YEAR - 3, YEAR - 7]))

    edit = lambda year, **changes: {"operation": "history_update", "series_id": sid, "history_id": entry(year)["id"], "version": entry(year)["version"], "changes": changes}  # noqa: E731
    with run.step("Hanna (Turnierleitung)", "LIN-6", "02 history_update, history_delete; Nachträge stehen in keiner Ansicht und zählen nicht") as (c, out):
        snow = {**told, "nachtrag": "Watten im Schnee", "jahr": YEAR - 3}
        cli.order(c, "Hanna", "02", edit(YEAR - 3, title="Schneewatten", story=None, track_id=line(SUMMER)["id"]),
                  {**snow, "neuer_name": "Schneewatten", "linie": SUMMER, "erinnerung": None, "aufbewahrt": "Siegerangabe", "bis": YEAR + 2}, touches="tournament.t2_series tournament.t2_series_history",
                  effect={texts % (sid, YEAR - 3): [{"title": "Schneewatten", "year": YEAR - 3, "champion_label": CHAMPION, "story": None, "line": True}]})
        cli.order(c, "Hanna", "02", edit(YEAR - 3, title="Schneewatten"), {**head, "nachtrag": "Schneewatten", "jahr": YEAR - 3, "nichts": True})
        cli.order(c, "Hanna", "02", edit(YEAR - 3, story=" "), {**head, "nachtrag": "Schneewatten", "jahr": YEAR - 3, "nichts": True})
        cli.never(c, "alte Fassung", "Hanna", "02", {**edit(YEAR - 3, title="Anders"), "version": 1}, "CONFLICT", "inzwischen geändert")
        for action, order, view in (("16", {"operation": "series", "series_id": sid}, f"/v2/view/series/{sid}"), ("16", {"operation": "chronicle", "series_id": sid}, f"/v2/view/series/{sid}/chronicle")):
            shown = cli.call("Hanna", action, order)
            c.eq(f"{order['operation']}: kein Wort aus einem Nachtrag", [w for w in ("Altmeister", "Schneewatten", "Watten 2019") if w in shown.out + sim.call(None, "GET", view).text], [])
        cli.order(c, "Hanna", "02", {"operation": "history_delete", "series_id": sid, "history_id": entry(YEAR - 3)["id"]},
                  {**head, "löscht": "Schneewatten", "jahr": YEAR - 3, "verliert": "Siegerangabe", "endgültig": True}, touches="tournament.t2_series tournament.t2_series_history", effect={texts % (sid, YEAR - 3): []})
        c.eq("auch der Text ist weg", [r for r in rows(f"select * from t2_series_history where series_id = '{sid}' and year = {YEAR - 3}") if CHAMPION in str(r)], [])
