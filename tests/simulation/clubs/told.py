"""What a preview tells a person: its sentences read back into claims. The driver compares the claims with what the
contract asks for and with what is in the databases and at the providers after the confirmation. Every sentence must be
understood; what is left over is a deviation, so no new or changed promise passes unread."""
from __future__ import annotations

import re

N = "[^„“]*"  # a name between quotes
WHO = r"[^.;:„“]+?"  # a club
NOTICE = ("Hinweis (Fassung 1): Die Turnierleitung bekommt Namen, Nummern und Kapitän für das Turnier. Öffentlich werden sie nur mit Freigabe "
          "des Vereins und nie bei Mannschaften unter U20. Gelöscht wird der Kader 30 Tage nach dem Turnier, bei Ablehnung oder Rückzug sofort. "
          "Der eigene Verein informiert die Beteiligten.")  # contract v1.1, section 4
MANY = {"eine": 1}


def _int(text: str) -> int:
    return MANY.get(text) or int(text)


def _sentences() -> list[tuple[re.Pattern, object]]:
    """(pattern, claims): claims is a dict, or a function of the match that gives one."""
    released = r"(?:Namen und Nummern der nicht verborgenen Personen)"
    return [(re.compile(pattern), claims) for pattern, claims in [
        # whose
        (rf"Turnier „({N})“ von ({WHO}): ", lambda m: {"gegenstand": m[1], "von": m[2]}),
        (rf"Turnier „({N})“(?:: | (?=absagen|löschen))", lambda m: {"gegenstand": m[1]}),
        (rf"Verein „({N})“: ", lambda m: {"gegenstand": m[1]}),
        (rf"Mannschaft „({N})“ \(([^)]*)\): ", lambda m: {"gegenstand": m[1], "verein": m[2]}),
        (r"Ausgabe [0-9a-f]{8}…[0-9a-f]{8}(?: \(Stand (\d+)\))? – ", lambda m: {"stand": int(m[1])} if m[1] else {}),
        # settings
        (r"Vereine sind nicht mehr zugelassen", {"zugang": "off"}),
        (r"Nur eingeladene Vereine dürfen melden", {"zugang": "invited"}),
        (r"Öffentliche Ausschreibung(?=[;.])", {"zugang": "open"}),
        (r"Einladungen und öffentliche Ausschreibung", {"zugang": "both"}),
        (r"Meldungen warten auf die Prüfung der Leitung", {"prüfung": True}),
        (r"Meldungen gelten sofort ohne Prüfung, solange Plätze frei sind", {"prüfung": False}),
        (r"freigegebene Kader sind damit sofort öffentlich", {"kader_öffentlich": "sofort"}),
        (r"keine Grenze je Verein", {"je_verein": None}),
        (r"höchstens (\d+) Mannschaft(?:en)? je Verein", lambda m: {"je_verein": int(m[1])}),
        (r"Kadergröße (\d+|offen) bis (\d+|offen)(?=[;.])", lambda m: {"kadergröße": [m[1], m[2]]}),
        (r"keine Antwortfrist", {"antwort_bis": None}),
        (r"Antwort bis (\d\d\.\d\d\.\d{4}, \d\d:\d\d) Uhr", lambda m: {"antwort_bis": m[1]}),
        (r"Namen und Nummern bestätigter Mannschaften mit freigegebenem Kader werden öffentlich, nie unter U20 oder ohne Altersklasse", {"kader_schalter": True}),
        (r"Kader sind nicht öffentlich", {"kader_schalter": False}),
        (r"Die öffentliche Ausschreibung ruht weiter; was fehlt, zeigt call_preview\.", {"ausschreibung": "ruht"}),
        (r"Die öffentliche Ausschreibung und ihr Link enden sofort\.", {"ausschreibung": "endet"}),
        (r"Öffentlich für alle, auch ohne Anmeldung: Titel, Beginn (.+?) Uhr, Ort (.+?), (Fußball|Tennis|Watten), (Erwachsene|Jugend|[UÜ]\d+), "
         r"Meldeschluss (.+?) Uhr, Startgeld (.+?), (?:Kadergröße (\S+) bis (\S+), )?Plätze (ohne Grenze|\d+ von \d+ frei),( Warteliste offen,)? "
         r"Gastgeber (.+?) mit Logo und Ort ([^;.]+)",
         lambda m: {"ausschreibung": "offen", "zeigt": {"beginn": m[1], "ort": m[2], "sport": m[3], "klasse": m[4], "meldeschluss": m[5], "startgeld": m[6],
                                                      "kader": [m[7], m[8]] if m[7] else None, "plätze": m[9], "warteliste": bool(m[10]), "gastgeber": m[11], "stadt": m[12]}}),
        (r"bestätigte Vereine mit Logo und Mannschaften, auch künftige(?:, jetzt: (.+?))?(?=\. Nicht)",
         lambda m: {"vereine_öffentlich": re.findall(r"([^,()]+?) \(([^)]*)\)", m[1].strip()) if m[1] else []}),
        (r"Nicht öffentlich: Einladungen, Antworten, Meldungen ohne Bestätigung, Kontakte\.", {}),
        # clubs
        (r"Einladung über Comvenio an (.+?)\.(?= |$)", lambda m: {"an": [(x.strip(), "comvenio") for x in re.findall(r"([^,()]+?) \([^)]*\)", m[1])]}),
        (r"Einladung per E-Mail an die angegebene Adresse von (.+?)\. Die Mail nennt den eigenen Verein mit Kontakt und enthält einen persönlichen Link\.",
         lambda m: {"an": [(x, "mail") for x in m[1].split(", ")], "link": True}),
        (r"Keine Einladung bekommt, wer schon eine hat, in 72 Stunden zwei Nachrichten bekam, keine mehr möchte oder eine ungültige Adresse hat; das Ergebnis nennt es je Verein\.", {"vorbehalt": True}),
        (r"Schon dabei, bekommt nichts Neues: (.+?)\.(?= |$)", lambda m: {"schon_dabei": [x.strip() for x in re.findall(r"([^,()]+?) \([^)]*\)", m[1])]}),
        (r"Der eigene Verein wird nicht eingeladen; seine Mannschaft trägt add_team ein\.", {"eigener": "nicht"}),
        (r"Die Nachricht mit (\d+) Zeichen geht mit\.", lambda m: {"nachricht": int(m[1])}),
        (r"Erinnerung an die Einladung über Comvenio\.", {"an": [("", "comvenio")]}),
        (r"Erinnerung per E-Mail an die hinterlegte Adresse, mit neuem Link\.", {"an": [("", "mail")], "link": True}),
        (r"E-Mail mit neuem Link an die hinterlegte Adresse\. Der Verein hat schon geantwortet und wird nicht noch einmal gefragt\.",
         {"an": [("", "mail")], "link": True, "gefragt": False}),
        (r"Ausladen, ohne Nachricht, weil keine E-Mail-Adresse hinterlegt ist\.", {"einladung": "revoked"}),
        (r"Ausladen, der Link endet\. Der Verein erfährt es wahrscheinlich nicht: Die letzte E-Mail kam nicht an, oder die Adresse wurde als falsch gemeldet\.",
         {"einladung": "revoked", "link_endet": True}),
        (r"Ausladen\. Der Verein bekommt Bescheid, sein Link endet\.", {"einladung": "revoked", "an": [("", "mail")], "link_endet": True}),
        (r"Ausladen\. Der Verein bekommt Bescheid\.", {"einladung": "revoked", "an": [("", "comvenio")]}),
        (r"(\d+) Meldung(?:en)? ohne Bestätigung (?:wird|werden) zurückgezogen, die Kader dazu gelöscht\.", lambda m: {"zurückgezogen": int(m[1])}),
        (r"(\d+) bestätigte Mannschaft(?:en)? (?:bleibt|bleiben)\.", lambda m: {"bleiben": int(m[1])}),
        (rf"Name ändern auf „({N})“, auch an seinen öffentlichen Mannschaften\.", lambda m: {"name": m[1]}),
        (r"Kontaktperson entfernen\.", {"kontakt": None}),
        (r"Kontaktperson ändern\.", {"kontakt": "neu"}),
        (r"Adresse ändern\. Eine andere Adresse bekommt sofort eine E-Mail, der bisherige Link endet\.", {"an": [("", "mail")], "link": True, "link_endet": True}),
        (r"Herkunft der Adresse festhalten\.", {}),
        # answer of the club
        (rf"Zusage an ({WHO})\. Mannschaften meldet danach report\.", lambda m: {"einladung": "accepted", "an": [(m[1], "comvenio")]}),
        (rf"Absage an ({WHO})\.", lambda m: {"einladung": "declined", "an": [(m[1], "comvenio")]}),
        (r"(\d+) Meldung(?:en)? (?:wird|werden) zurückgezogen, die Kader dazu gelöscht\.", lambda m: {"zurückgezogen": int(m[1])}),
        (rf"Die (Zusage|Absage) an {WHO} steht schon\. Es ändert sich nichts(, auch die Nachricht geht nicht hinaus)?\.", lambda m: {"nichts": True, "nachricht_bleibt": bool(m[2])}),
        (rf"(?:Nachricht|Begründung): „({N})“", lambda m: {"text": m[1]}),
        # a new team
        (rf"Meldung an ({WHO})\. ", lambda m: {"an": [(m[1], "comvenio")]}),
        (r"Mannschaft des eigenen Vereins aus dem Team-Bereich eintragen\. ", {"für": None}),
        (r"Mannschaft für (.+?)( \(ein anderer Verein gleichen Namens\))? eintragen\. ", lambda m: {"für": m[1], **({"anderer": True} if m[2] else {})}),
        (r"Die Mannschaft wartet auf die Prüfung der Leitung\.", {"status": "submitted"}),
        (r"Die Mannschaft ist damit bestätigt\.", {"status": "confirmed"}),
        (r"Die Mannschaft kommt auf die Warteliste\.", {"status": "waitlist"}),
        (rf"Öffentlicher Name nach der Bestätigung: „({N})“(, keine Personennamen)?\.", lambda m: {"name_öffentlich": m[1], **({"kader_öffentlich": None} if m[2] else {})}),
        (r"Kader mit (\d+) Person(?:en)?\.", lambda m: {"personen": int(m[1])}),
        (r"Ohne Kader\.", {"personen": 0}),
        (rf"Das Turnier zeigt Kader: {released} sind (sofort|mit dem Nachrücken|ab der Bestätigung) öffentlich(, nur nicht unter U20 oder ohne Altersklasse)?\.",
         lambda m: {"kader_öffentlich": m[1]}),
        (rf"Zeigt das Turnier Kader, sind {released} (sofort|mit dem Nachrücken|ab der Bestätigung) öffentlich(, nur nicht unter U20 oder ohne Altersklasse)?\.",
         lambda m: {"kader_öffentlich": m[1], "wenn_kader": True}),
        (r"Der Kader bleibt nicht öffentlich\.", {"freigabe": False}),
        (r"Personennamen stehen nicht öffentlich, solange die Mannschaft unter U20 oder ohne Altersklasse ist\.", {"kader_öffentlich": None}),
        (r"Die Freigabe des Vereins gilt weiter; neu eingetragene Personen bleiben verborgen, bis er sie freigibt\.", {"freigabe": "bleibt", "neue": "verborgen"}),
        (r"Die Freigabe des Kaders gilt weiter, auch für neue Personen\.", {"freigabe": "bleibt", "neue": "öffentlich"}),
        (r"Hinweise: ([^.]+)\.", lambda m: {"hinweise": m[1].split(", ")}),
        (re.escape(NOTICE), {"hinweistext": 1}),
        # one reported team
        (rf"Bestätigen, Nachricht an ({WHO})\. Öffentlich steht sie als „({N})“ im Turnier(, ohne Personennamen)?\.",
         lambda m: {"status": "confirmed", "an": [(m[1], "")], "name_öffentlich": m[2], **({"kader_öffentlich": None} if m[3] else {})}),
        (rf"Auf die Warteliste setzen, Nachricht an ({WHO})\. Wird ein Platz frei, rückt sie nach\.", lambda m: {"status": "waitlist", "an": [(m[1], "")]}),
        (r"(Ablehnen|Zurückziehen), ohne Nachricht, weil die Leitung sie eingetragen hat\.", lambda m: {"status": {"A": "rejected", "Z": "withdrawn"}[m[1][0]]}),
        (rf"(Ablehnen|Zurückziehen), Nachricht an ({WHO})(, wenn der Verein sie selbst gemeldet hat)?\.",
         lambda m: {"status": {"A": "rejected", "Z": "withdrawn"}[m[1][0]], "an": [(m[2], "")], **({"wenn_selbst": True} if m[3] else {})}),
        (r"Der Kader \((\d+) Person(?:en)?\) wird sofort gelöscht(?:\.|(?=;))", lambda m: {"gelöscht": int(m[1])}),
        (r"die nächste Mannschaft der Warteliste rückt nach(, ein freigegebener Kader kann damit öffentlich werden)?\.", {"rückt_nach": True}),
        (r"Person an Stelle (\d+) von (\d+)(?: \(Nr\. (\d+)\))? verbergen\. Ihr Name steht dann nicht mehr öffentlich(; sie ist schon verborgen)?\. "
         r"Der Kader bleibt sonst, wie er ist\.",
         lambda m: {"verbirgt": int(m[1]) - 1, "personen": int(m[2]), "nummer": int(m[3]) if m[3] else None, **({"schon": True} if m[4] else {})}),
        (r"Kader durch (\d+) Person(?:en)? ersetzen, bisher (\d+) Person(?:en)?\.", lambda m: {"personen": int(m[1]), "bisher": int(m[2])}),
        (r"Kader leeren, bisher (\d+) Person(?:en)?\.", lambda m: {"personen": 0, "bisher": int(m[1])}),
        # the tournament
        (r"Altersklasse von (\S+) auf (\S+)\. Das Turnier ist damit für (Jugend|Erwachsene)\.", lambda m: {"klasse": [m[1], m[2]], "für_wen": m[3]}),
        (r"Altersklasse entfernen, bisher (\S+)\. Das Turnier bleibt eines für (Jugend|Erwachsene)\.", lambda m: {"klasse": [m[1], None], "für_wen": m[2]}),
        (r"Öffentlich stehen keine Namen von Personen und keine Kader\.", {"kader_öffentlich": None}),
        (r"Bestätigt wird, dass nur Erwachsene teilnehmen\.", {"nur_erwachsene": True}),
        (r"Öffentliche Namen von Mannschaften, die nicht mehr passen, bildet der Dienst neu; eine Ausschreibung zeigt die Änderung sofort\.", {"namen_neu": True}),
        (r"(Titel ändern|Ort ändern|Ort entfernen|Sichtbarkeit für \w+)(?:, |\. )", lambda m: {"ändert": [m[1]]}),
        (r"Beginn (\d\d\.\d\d\.\d{4}), (\d\d:\d\d):\d\d GMT[+-]\d\d:\d\d(?:, |\. )", lambda m: {"beginn": f"{m[1]}, {m[2]}"}),
        (r"Meldeschluss (\d\d\.\d\d\.\d{4}), (\d\d:\d\d):\d\d GMT[+-]\d\d:\d\d \(Partnerlinks können früher verfallen\)(?:, |\. )", lambda m: {"meldeschluss": f"{m[1]}, {m[2]}"}),
        (r"Sichtbar gemäß Freigabe und Anmeldung\. Bitte Angemeldete selbst informieren\.", {}),
        (r"Anmeldung ändern(?=[,.])", {}),
        (r", Platzgrenze (\d+)", lambda m: {"plätze": int(m[1])}),
        (r", Meldeschluss (\d\d\.\d\d\.\d{4}), (\d\d:\d\d):\d\d GMT[+-]\d\d:\d\d", lambda m: {"meldeschluss": f"{m[1]}, {m[2]}"}),
        (r"Wartende können nachrücken, Links früher verfallen\.", {"rückt_nach": True}),
        (r"Einstellungen ändern\. Sichtbarkeit gemäß Freigabe prüfen\.", {"ändert": ["Einstellungen"]}),
        (r"(absagen|löschen)\.", lambda m: {"ende": m[1]}),
        (r"Eingeladene und gemeldete Vereine bekommen je nach Stand eine Nachricht: (.+?)\.(?= Wahrscheinlich nicht erreichbar|$)", lambda m: {"je_nach_stand": sorted(m[1].split(", "))}),
        (r"Eingeladene und gemeldete Vereine bekommen je nach Stand eine Nachricht\. Welche das sind, lässt sich gerade nicht nachsehen\.", {"je_nach_stand": None}),
        (r"Wahrscheinlich nicht erreichbar \(keine Adresse hinterlegt oder letzte E-Mail nicht zugestellt\), bitte selbst informieren: (.+)\.$",
         lambda m: {"selbst": sorted(m[1].split(", "))}),
    ]]


SENTENCES = _sentences()
BETWEEN = re.compile(r"[;.]? *")


def read(text: str) -> dict:
    """The claims of a preview; `unverstanden` holds what no sentence above explains."""
    claims: dict = {}
    at, lost = 0, ""
    while at < len(text):
        for pattern, meaning in SENTENCES:
            if m := pattern.match(text, at):
                for key, value in (meaning(m) if callable(meaning) else meaning).items():
                    claims[key] = claims[key] + value if key in ("an", "ändert") and key in claims else value
                at = m.end()
                break
        else:
            lost += text[at]
            at += 1
        at = BETWEEN.match(text, at).end() if not lost or lost[-1] in ".;" else at
    if lost.strip():
        claims["unverstanden"] = lost.strip()
    return claims
