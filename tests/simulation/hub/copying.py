"""STA, second part: an edition made after another one. Who sees it comes along and is said at once; names, entries and
blocks do not (turnier-hub-oberflaeche v2, 3.3.1). And what a change of the age class does to live scores."""
from __future__ import annotations

import ought
import stage
from stage import VERA, WANDA
from world import HOST


def copying(sim) -> None:
    run, cli, rows = sim.run, sim.cli, sim.rows
    with run.step("Hanna (Turnierleitung), Helga (Mitglied), Udo (anderer Verein)", "STA-8", "03 create mit copy_from: Regeln, Ort, Tische und Sichtbarkeit kommen mit, Namen, Anmeldungen und Sperren nicht; wer die Kopie sofort sieht, steht dabei und stimmt") as (c, out):
        rules = {"round_count": 3, "games_per_match": 3}
        for visibility, words, seen_by in (("public", "ist schon öffentlich zu sehen", ["Helga", "Udo"]), ("members", "ist schon für Mitglieder zu sehen", ["Helga"]), ("admins", "sieht nur die Turnierleitung", [])):
            source = stage.Watten(sim, f"Vorlage {visibility}", ought.berlin(2027, 11, 13), pairs=(VERA, WANDA) if visibility == "public" else (), tables=("Stammtisch", "Ofentisch"), settings=rules, visibility=visibility)
            cli.do("Hanna", "areas", {"operation": "block", "tournament_id": source.t, "place_id": source.now["places"][1]["id"], "reason": "Ofen raucht"})
            made = cli.do("Hanna", "03", {"operation": "create", "title": f"Kopie {visibility}", "copy_from": source.t, "starts_at": ought.berlin(2028, 11, 11)})
            c.ok(f"{visibility}: sagt, wer sie sieht", words in made.get("visibility_note", ""), made.get("visibility_note"))
            c.eq(f"{visibility}: wer sie sieht", [p for p in ("Helga", "Udo") if sim.call(p, "GET", f"/v2/view/tournaments/{made['id']}", club_id=HOST.id).status == 200], seen_by)
            got = rows(f"select visibility, age_class, public_names, names_informed_at, venue, status, sport, copied_from::text as source, settings from t2_tournament where id = '{made['id']}'")[0]
            c.eq(f"{visibility}: Regeln", {k: got["settings"].get(k) for k in rules}, rules)
            c.eq(f"{visibility}: übernommen und nicht übernommen", {k: v for k, v in got.items() if k != "settings"},
                 {"visibility": visibility, "age_class": "adults", "public_names": "start_no", "names_informed_at": None, "venue": "Vereinsheim", "status": "draft", "sport": "watten", "source": source.t})
            c.eq(f"{visibility}: Tische ohne Sperre", rows(f"select name, is_blocked as blocked, block_reason from t2_place where tournament_id = '{made['id']}' and deleted_at is null order by sort_order"),
                 [{"name": n, "blocked": False, "block_reason": None} for n in ("Stammtisch", "Ofentisch")])
            c.eq(f"{visibility}: niemand ist angemeldet", rows(f"select name from t2_entry where tournament_id = '{made['id']}'"), [])
        plain = cli.do("Hanna", "03", {"operation": "create", "title": "Ohne Vorlage", "preset": "preiswatten"})
        c.eq("ohne Vorlage kein Hinweis", plain.get("visibility_note"), None)

    with run.step("Hanna (Turnierleitung)", "STA-9", "03 update auf Jugend: die Vorschau nennt, was mit den Live-Ständen geschieht, und genau das ist danach gespeichert (B-2026-12-22-18-172)") as (c, out):
        for live, says in (("reporters", {"live": "nur noch management"}), ("off", {"live": "wieder management"}), ("management", {})):
            made = cli.do("Hanna", "03", {"operation": "create", "title": f"Altersklasse {live}", "preset": "tennis_ko"})["id"]
            change = lambda **changes: {"operation": "update", "tournament_id": made, "changes": changes}  # noqa: B023, E731
            cli.do("Hanna", "03", change(age_class="adults", confirm_adults=True))
            if live != "management":
                cli.do("Hanna", "03", change(live_scores=live))
            cli.order(c, "Hanna", "03", change(age_class="youth"), {"für_wen": "Jugend", "kader_öffentlich": None, "namen_neu": True, **says}, touches="tournament.t2_tournament",
                      effect={f"select age_class, live_scores from t2_tournament where id = '{made}'": [{"age_class": "youth", "live_scores": "management"}]})
