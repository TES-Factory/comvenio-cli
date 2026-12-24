"""What the previews of the hub, of plans and blocks and of a person's own choices tell, read back into claims. Same way as
../clubs/told.py, whose sentences for tournaments and registration stay in use: every sentence has to be understood, a
rest that nobody knows is a deviation."""
from __future__ import annotations

import re

import told

N = "[^„“]*"  # a name between quotes
LIST = r"[^.;„“]+?"  # names in a row, without a full stop
MONTHS = ("Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember")
MONTH = "|".join(MONTHS)
RHYTHM = rf"ohne festen Rhythmus|(?:jedes Jahr|alle \d+ Jahre)(?: im (?:{MONTH}))?"
FINAL = r"Das lässt sich nicht rückgängig machen\."
NOTHING = r"Es ändert sich nichts\."
WHEN = r"\d\d\.\d\d\.\d{4}, \d\d:\d\d"
AREAS = r"Spielfläche(?:n)?"
SIDE = r"Start \d+(?: und \d+)*|noch offen"  # one start, or its players with one each
SIDES = rf"({SIDE}) gegen ({SIDE})"
THING = "Durchgänge|Spiele|Ergebnisse|Endplätze|Siegerehrung|Ticker|Live-Stände|Daumen|Tipps|Reaktionen|Anmeldungen|Spielflächen|Startnummern|Spielort|" \
        "Namen|Vereine der Teams|Spielende mit ihren Konten|Einladungslinks|Kontakte eingeladener Vereine|die Namen eingeladener Vereine|ihrer gemeldeten Mannschaften|interne Notizen"
THINGS = rf"((?:{THING})(?:(?:, | und )(?:{THING}))*)"
IDS = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b", re.I)


def rhythm(text: str) -> list | None:
    """[every so many years, month] or None for a line that has no fixed one."""
    if text.startswith("ohne"):
        return None
    years, month = re.search(r"\d+", text), re.search(MONTH, text)
    return [int(years[0]) if years else 1, MONTHS.index(month[0]) + 1 if month else None]


def names(text: str) -> list[str]:
    return [x.strip() for x in text.split(",")]


def ids(text: str) -> list[str]:
    """Whatever looks like the id of a thing. A preview names things by their names."""
    return IDS.findall(text)


def lost(text: str) -> list[str]:
    """Things in a row, the last one after an "und"."""
    return re.split(r", | und ", text)


def _score(text: str) -> list[int]:
    return [int(x) for x in re.findall(r"\d+", text)]


SCORE = r"\d+:\d+ \(\d+:\d+\)"


def _sentences() -> list[tuple[re.Pattern, object]]:
    return [(re.compile(pattern), claims) for pattern, claims in [
        # whose
        (rf"Turnier „({N})“ (?=zurücksetzen\.|anonymisieren\.)", lambda m: {"gegenstand": m[1]}),
        (rf"Serie „({N})“: ", lambda m: {"gegenstand": m[1]}),
        # lines of a series
        (rf"Linie „({N})“ anlegen, ({RHYTHM})\.", lambda m: {"legt_an": m[1], "rhythmus": rhythm(m[2])}),
        (rf"Linie „({N})“ ändern: ", lambda m: {"linie": m[1]}),
        (rf"Linie „({N})“: {NOTHING}", lambda m: {"linie": m[1], "nichts": True}),
        (rf"Linie „({N})“ endgültig löschen\. Sie hat weder Ausgaben noch Nachträge\. {FINAL}", lambda m: {"löscht": m[1], "endgültig": True}),
        (rf"umbenennen in „({N})“, die Ausgaben behalten ihren Titel", lambda m: {"neuer_name": m[1]}),
        (rf"({RHYTHM}) statt ({RHYTHM})(, es gibt keinen Terminvorschlag mehr)?", lambda m: {"rhythmus": rhythm(m[1]), "bisher": rhythm(m[2]), **({"vorschlag": False} if m[3] else {})}),
        (r"Sortierung (\d+) statt (\d+)", lambda m: {"stelle": [int(m[1]), int(m[2])]}),
        (r"Zu sehen nur für die Turnierleitung\.", {"sieht": "admins"}),
        (r"Zu sehen für alle mit Leserecht im Turnierbereich, nicht öffentlich\.", {"sieht": "members"}),
        # earlier years
        (rf"Nachtrag „({N})“ für (\d{{4}}) anlegen", lambda m: {"nachtrag": m[1], "jahr": int(m[2])}),
        (rf"Nachtrag „({N})“ \((\d{{4}})\) ändern: ", lambda m: {"nachtrag": m[1], "jahr": int(m[2])}),
        (rf"Nachtrag „({N})“ \((\d{{4}})\): {NOTHING}", lambda m: {"nachtrag": m[1], "jahr": int(m[2]), "nichts": True}),
        (rf"Nachtrag „({N})“ \((\d{{4}})\) endgültig löschen(?:, mit ([^.]+))?\. {FINAL}", lambda m: {"löscht": m[1], "jahr": int(m[2]), "verliert": m[3], "endgültig": True}),
        (rf"(?:, )?Linie „({N})“(?=[,;.])", lambda m: {"linie": m[1]}),
        (r"ohne Linie(?=[;.])", {"linie": None}),
        (r", mit Siegerangabe \((\d+) Zeichen\)", lambda m: {"sieger": int(m[1])}),
        (r", mit Erinnerung \((\d+) Zeichen\)", lambda m: {"erinnerung": int(m[1])}),
        (rf"Titel „({N})“", lambda m: {"neuer_name": m[1]}),
        (r"Jahr (\d{4})(?=[;.])", lambda m: {"neues_jahr": int(m[1])}),
        (r"neue Siegerangabe \((\d+) Zeichen\)", lambda m: {"sieger": int(m[1])}),
        (r"neue Erinnerung \((\d+) Zeichen\)", lambda m: {"erinnerung": int(m[1])}),
        (r"(Siegerangabe|Erinnerung) entfernen", lambda m: {"sieger" if m[1][0] == "S" else "erinnerung": None}),
        (r"(Siegerangabe und Erinnerung|Die Siegerangabe|Die Erinnerung) (?:bleiben|bleibt) bis Ende (\d{4})\.", lambda m: {"aufbewahrt": m[1].replace("Die ", ""), "bis": int(m[2])}),
        (r"(Siegerangabe und Erinnerung|Die Siegerangabe|Die Erinnerung) (?:werden|wird) für \d{4} nicht mehr aufbewahrt: Die Namensfrist der Serie \((\d+) Jahre?\) ist vorbei\.",
         lambda m: {"aufbewahrt": None, "frist": int(m[2])}),
        (r"Nur die Turnierleitung sieht Nachträge, sie zählen in keiner Rangliste\.", {"sieht": "admins", "zählt": False}),
        # playing areas
        (rf"(\d+) {AREAS} anlegen: ({LIST})(?=, als Teil von|\.)", lambda m: {"anzahl": int(m[1]), "legt_an": names(m[2])}),
        (rf", als Teil von „({N})“", lambda m: {"teil_von": m[1]}),
        (r"(?:Der Name steht|Die Namen stehen) (öffentlich|für Mitglieder) bei den Spielen\.", lambda m: {"name_steht": m[1]}),
        (r"Spiele ohne Platz werden sofort verteilt\.", {"verteilt": True}),
        (r"Ist die automatische Platzvergabe an, werden Spiele ohne Platz sofort verteilt\.", {"verteilt": "falls eingeschaltet"}),
        (rf"Aus dem Anlagenplan „({N})“ \(Fassung (\d+)\) ", lambda m: {"plan": m[1], "fassung": int(m[2])}),
        (rf"(\d+) {AREAS} übernehmen: ({LIST})(?=[;.])", lambda m: {"anzahl": int(m[1]), "übernimmt": names(m[2])}),
        (r"keine neue Spielfläche übernehmen", {"anzahl": 0, "übernimmt": []}),
        (r"(\d+) (?:ist|sind) schon da", lambda m: {"schon_da": int(m[1])}),
        (r"Das Turnier ist danach mit diesem Plan verbunden\.", {"verbunden": True}),
        (rf"Verbindung zum Anlagenplan lösen\. (?:Die Spielfläche bleibt|Alle (\d+) {AREAS} bleiben), ohne Verbindung zu den Objekten des Vereins\.",
         lambda m: {"verbunden": False, "bleiben": int(m[1] or 1)}),
        (rf"Kein Anlagenplan verbunden\. {NOTHING}", {"verbunden": False, "nichts": True}),
        (rf"(\d+) {AREAS} in neue Reihenfolge: ({LIST})\.", lambda m: {"anzahl": int(m[1]), "reihenfolge": names(m[2])}),
        (rf"Spiel {SIDES} (?:von „({N})“ )?nach „({N})“ verlegen\.", lambda m: {"spiel": [m[1], m[2]], "von": m[3], "nach": m[4]}),
        (rf"(\d+) offenes? Spiele? von „({N})“ nach „({N})“ verlegen\.", lambda m: {"spiele": int(m[1]), "von": m[2], "nach": m[3]}),
        (rf"Alle offenen Spiele von „({N})“ nach „({N})“ verlegen\. Welche das sind, zeigt Comvenio bei verdeckten Ergebnissen nur der Turnierleitung\.",
         lambda m: {"spiele": "alle offenen", "von": m[1], "nach": m[2], "sieht": "nur die Leitung"}),
        (rf"Auf „({N})“ liegt kein offenes Spiel\. {NOTHING}", lambda m: {"spiele": 0, "von": m[1], "nichts": True}),
        (rf"Spielfläche „({N})“ sperren(?:, Grund: „({N})“, den nur die Leitung sieht)?\. Spiele dort bleiben liegen; verlege sie mit move\. Neue Spiele kommen nicht mehr dorthin\.",
         lambda m: {"fläche": m[1], "gesperrt": True, "grund": m[2]}),
        (rf"Spielfläche „({N})“ ist schon gesperrt\. {NOTHING}( Auch der bisherige Grund bleibt\.)?", lambda m: {"fläche": m[1], "nichts": True, "grund_bleibt": bool(m[2])}),
        (rf"Spielfläche „({N})“ wieder freigeben\.", lambda m: {"fläche": m[1], "gesperrt": False}),
        (rf"Spielfläche „({N})“ ist nicht gesperrt\. {NOTHING}", lambda m: {"fläche": m[1], "nichts": True}),
        (rf"Spielfläche „({N})“ endgültig löschen\. {FINAL}", lambda m: {"löscht": m[1], "endgültig": True}),
        (rf"Spielfläche „({N})“: {NOTHING}", lambda m: {"fläche": m[1], "nichts": True}),
        (rf"Spielfläche „({N})“ (?=umbenennen|als Teil|nicht mehr)", lambda m: {"fläche": m[1]}),
        (rf"umbenennen in „({N})“(?:, der Name steht (öffentlich|für Mitglieder) bei den Spielen)?", lambda m: {"neuer_name": m[1], **({"name_steht": m[2]} if m[2] else {})}),
        (rf"als Teil von „({N})“ führen", lambda m: {"teil_von": m[1]}),
        (r"nicht mehr als Teil eines anderen Felds führen", {"teil_von": None}),
        # an edition: round times, line, taking part, live scores
        (rf"Rundenzeiten: Durchgang ((?:\d+ am {WHEN} Uhr, (?:verbindlich|geplant)(?:; )?)+)\. Das ersetzt alle bisherigen Zeiten\.",
         lambda m: {"zeiten": [[int(a), b, c] for a, b, c in re.findall(rf"(\d+) am ({WHEN}) Uhr, (verbindlich|geplant)", m[1])], "ersetzt_alle": True}),
        (r"Alle Rundenzeiten entfernen\.", {"zeiten": []}),
        (r"Sie stehen öffentlich auf der Turnierseite\.", {"zeiten_sieht": "public"}),
        (r"Die Mitglieder sehen sie\.", {"zeiten_sieht": "members"}),
        (rf"Das Turnier der Linie „({N})“ zuordnen(?:, bisher „({N})“)?\.", lambda m: {"linie": m[1], **({"bisher": m[2]} if m[2] else {})}),
        (rf"Das Turnier gehört danach zu keiner Linie(?:, bisher zu „({N})“)?\.", lambda m: {"linie": None, **({"bisher": m[1]} if m[1] else {})}),
        (r"Mitmachen: ((?:(?:Reaktionen|Tipps|Daumen) (?:an|aus)(?:, )?)+)\.", lambda m: {"mitmachen": dict(x.split(" ") for x in m[1].split(", "))}),
        (r"Live-Stände ausschalten, es gibt dann keine mehr\.", {"live": "off"}),
        (r"Live-Stände trägt nur die Turnierleitung ein\.", {"live": "management"}),
        (r"Live-Stände dürfen auch die Spielenden des jeweiligen Spiels eintragen\.", {"live": "reporters"}),
        (r"Live-Stände trägt trotzdem nur die Turnierleitung ein, weil auch die Ergebnisse nur sie einträgt\.", {"live": "trotzdem management"}),
        (r"Live-Stände trägt danach nur noch die Turnierleitung ein\.", {"live": "nur noch management"}),
        (r"Live-Stände sind danach wieder möglich, eintragen kann sie nur die Turnierleitung\.", {"live": "wieder management"}),
        (r"Das Turnier ist damit für (Jugend|Erwachsene)\.", lambda m: {"für_wen": m[1]}),
        (r"Dazu weitere Einstellungen ändern\.", {"ändert": ["Einstellungen"]}),
        (r", nur mit Einladung", {"anmeldung": "nur mit Einladung"}),
        (r", (öffnen|schließen)(?=[,.])", lambda m: {"anmeldung": m[1]}),
        (r", Paarbildung per (Los|Handwahl)", lambda m: {"paare_per": m[1]}),
        (r"(\d+) Paare von Hand bilden aus den Einzelpositionen ([\d+, ]+)\. Neue Starts gemäß Freigabe sichtbar\.", lambda m: {"paare": int(m[1]), "positionen": names(m[2])}),
        (r"(Solo|Einzel|Als Team) anmelden im Wettbewerb (\d+) mit dem eigenen Konto\. (Name bleibt geschützt|Namensanzeige gemäß Freigabe möglich)\.",
         lambda m: {"meldet": m[1], "wettbewerb": int(m[2]), "name_frei": m[3].startswith("Namens")}),
        (r"Hauptwettbewerb – (\d+) (Paare|Starts) mit (\d+) Personen eintragen\.(?: (\d+) reine Startnamen ohne aufteilbare Personen\.)? Anzeige gemäß Freigabe\.",
         lambda m: {"starts": int(m[1]), "art": m[2], "personen": int(m[3]), "nur_namen": int(m[4] or 0)}),
        # what a person changes for themselves
        (rf"Spiel ({N}?) gegen ({N}?): (?=Daumen|Der Daumen|Es gibt)", lambda m: {"spiel": [m[1], m[2]]}),
        (rf"Daumen für ({N}?) drücken(?: statt für ({N}?))?\. Zu sehen ist nur die Anzahl, nie wer gedrückt hat\.", lambda m: {"daumen": m[1], "bisher": m[2], "sieht": "nur Anzahl"}),
        (rf"Daumen für ({N}?) zurücknehmen\.", lambda m: {"daumen": None, "bisher": m[1]}),
        (rf"Der Daumen gilt schon ({N}?)\. {NOTHING}", lambda m: {"daumen": m[1], "nichts": True}),
        (rf"Es gibt keinen eigenen Daumen\. {NOTHING}", {"daumen": None, "nichts": True}),
        (r"Eigene Teilnahmen: ", {"gegenstand": "eigene Teilnahmen"}),
        (r"Widerspruch einlegen\. Dann zählen alle Teilnahmen beim eigenen Verein, auch frühere, nicht mehr für Ranglisten, Chronik und Vergleiche; "
         r"bei Paaren und Mannschaften fehlt dort der ganze Start\. In den Turnieren selbst ändert sich nichts\. Der Widerspruch lässt sich zurücknehmen\.",
         {"widerspruch": True, "zählt": False, "fehlt": "der ganze Start", "endgültig": False}),
        (r"Widerspruch zurücknehmen\. Dann können alle Teilnahmen beim eigenen Verein, auch frühere, wieder für öffentliche Ranglisten, Chronik und Vergleiche zählen\.",
         {"widerspruch": False, "zählt": True}),
        (rf"Durchgang (\d+), Tisch (\d+): ({N}?) gegen ({N}?)\. Das gemeldete Ergebnis ({SCORE}) bestreiten(?: und ({SCORE}) dagegenhalten)?\. Die Turnierleitung entscheidet\.",
         lambda m: {"runde": int(m[1]), "tisch": int(m[2]), "spiel": [m[3], m[4]], "gemeldet": _score(m[5]), "dagegen": _score(m[6]) if m[6] else None, "entscheidet": "Leitung"}),
        # the end of an edition
        (r"(zurücksetzen|anonymisieren)\.", lambda m: {"ende": m[1]}),
        (rf"Wettbewerb „({N})“ im Turnier „({N})“ (?=löschen\.)", lambda m: {"wettbewerb": m[1], "gegenstand": m[2]}),
        (r"Wettbewerb [0-9a-f]{8}…[0-9a-f]{8} (?=löschen\.)", {"wettbewerb": None}),
        (r"Das geht nur vor dem Start und solange niemand für ihn gemeldet ist\.", {"nur": "vor dem Start, ohne Meldung"}),
        (r"Seinen Namen zeigt die Vorschau, wenn du tournament_id mitgibst\.", {"name_mit": "tournament_id"}),
        (r"Es ist ein Entwurf\.", {"zustand": "draft"}),
        (r"Es hat noch nicht begonnen\.", {"zustand": "open"}),
        (r"Es läuft gerade\.", {"zustand": "running"}),
        (r"Es ist abgeschlossen\.", {"zustand": "finished"}),
        (r"Es ist abgesagt\.", {"zustand": "cancelled"}),
        (r"Die Absage ist endgültig, es lässt sich danach nur noch löschen\.", {"endgültig": True, "danach": "nur löschen"}),
        (r"Danach steht es wieder vor dem Start: ", {"danach": "vor dem Start"}),
        (rf"{THINGS} werden gelöscht\.", lambda m: {"verliert": lost(m[1])}),
        (rf"{THINGS} gehen mit verloren\.", lambda m: {"verliert": lost(m[1])}),
        (rf"{THINGS} bleiben\.", lambda m: {"bleibt": lost(m[1])}),
        (r"Wer auf der Warteliste steht, kann nachrücken\.", {"rückt_nach": True}),
        (FINAL, {"endgültig": True}),
        (r"Turnier abschließen\? Bei automatischer Freigabe werden alle Ergebnisse sichtbar\.", {"ende": "abschließen", "freigabe": "wenn automatisch"}),
        # plans of a site
        (rf"Anlagenplan „({N})“ \((Tennis|Fußball|Watten|andere Sportart)\) anlegen(?:, einem (Raum|Gebäude) zugeordnet,)? mit (\d+) {AREAS}: ({LIST})(?=[;.])",
         lambda m: {"plan": m[1], "sport": m[2], "ort": m[3], "anzahl": int(m[4]), "legt_an": names(m[5])}),
        (r"dazu (\d+) Orientierungspunkte?", lambda m: {"punkte": int(m[1])}),
        (rf"(\d+) {AREAS} (?:ist mit einem Buchungsobjekt|sind mit Buchungsobjekten) verbunden\.", lambda m: {"objekte": int(m[1])}),
        (r"Alle Mitglieder des Vereins können den Plan sehen\.", {"sieht": "members"}),
        (rf"Anlagenplan „({N})“ ändern: ", lambda m: {"plan": m[1]}),
        (rf"Anlagenplan „({N})“: Es ändert sich nichts, nur die Nummer der Fassung\.", lambda m: {"plan": m[1], "nichts": "nur die Fassung"}),
        (rf"Anlagenplan „({N})“ mit (\d+) {AREAS} löschen\. Buchungsobjekte, Buchungen und Sperren bleiben\. Turniere behalten die Spielflächen, die sie schon übernommen haben\. {FINAL}",
         lambda m: {"löscht": m[1], "anzahl": int(m[2]), "endgültig": True, "turniere_behalten": True}),
        (rf"neuer Name „({N})“", lambda m: {"neuer_name": m[1]}),
        (r"Sportart (Tennis|Fußball|Watten|andere Sportart) statt (Tennis|Fußball|Watten|andere Sportart)", lambda m: {"sport": [m[1], m[2]]}),
        (r"andere Abteilung", {"abteilung": "andere"}),
        (r"einem (Raum|Gebäude) zugeordnet(?=[;.])", lambda m: {"ort": m[1]}),
        (r"keinem Gebäude oder Raum mehr zugeordnet", {"ort": None}),
        (rf"neu: ({LIST})(?=[;.])", lambda m: {"neu": names(m[1])}),
        (rf"entfernt: ({LIST})(?=[;.])", lambda m: {"entfernt": names(m[1])}),
        (rf"umbenannt: ({LIST})(?=[;.])", lambda m: {"umbenannt": names(m[1])}),
        (r"(\d+) Elemente? verschoben oder in der Größe geändert", lambda m: {"verschoben": int(m[1])}),
        (rf"(\d+) {AREAS} mit anderem oder ohne Buchungsobjekt", lambda m: {"anderes_objekt": int(m[1])}),
        (r"(\d+) Elemente? mit anderem Belag, anderer Art oder anderer Zuordnung", lambda m: {"andere_art": int(m[1])}),
        (r"(\d+) Orientierungspunkte? neu", lambda m: {"punkte_neu": int(m[1])}),
        (r"(\d+) Orientierungspunkte? entfernt", lambda m: {"punkte_weg": int(m[1])}),
        (r"andere Reihenfolge", {"reihenfolge": "andere"}),
        (r"Turniere behalten die Spielflächen, die sie schon übernommen haben\.", {"turniere_behalten": True}),
        # blocks
        (rf"„({N})“ sperren, (?:ab sofort|(?:ab|von) ({WHEN}) Uhr), (?:bis ({WHEN}) Uhr|bis die Sperre aufgehoben wird)\. Grund: (Regen|Schaden|Wartung|Sonstiges)\. "
         r"Neue Buchungen in dieser Zeit werden abgelehnt\. Bestehende Buchungen und angesetzte Spiele bleiben und müssen einzeln verlegt werden\. Mitglieder sehen Sperre und Grund\.",
         lambda m: {"objekt": m[1], "gesperrt": True, "ab": m[2], "bis": m[3], "grund": m[4], "buchungen_bleiben": True, "sieht": "members"}),
        (rf"Sperre von „({N})“ aufheben \(Grund: (Regen|Schaden|Wartung|Sonstiges), (?:ab sofort|(?:ab|von) ({WHEN}) Uhr), (?:bis ({WHEN}) Uhr|bis die Sperre aufgehoben wird)\)\.",
         lambda m: {"objekt": m[1], "gesperrt": False, "grund": m[2], "ab": m[3], "bis": m[4]}),
        (r"Für dieses Objekt (?:bleibt noch 1 andere Sperre|bleiben noch (\d+) andere Sperren)\.", lambda m: {"bleiben": int(m[1] or 1)}),
        (r"Danach lässt sich das Objekt in dieser Zeit wieder buchen\.", {"wieder_buchbar": True}),
    ]]


MINE = _sentences()
told.SENTENCES[:0] = MINE
read = told.read
