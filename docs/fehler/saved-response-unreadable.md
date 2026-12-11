---
id: fehler/saved-response-unreadable
kategorie: fehler
stichwoerter: [schreibende aktion, gespeichert, antwort, kennung]
---

# SAVED_RESPONSE_UNREADABLE — Gespeichert, die Antwort des Dienstes war aber nicht lesbar.

## Bedeutung

Gespeichert, die Antwort des Dienstes war aber nicht lesbar.

## Typische Ursachen

- Comvenio hat die schreibende Aktion angenommen und gespeichert, die Antwort hatte aber eine
  andere Form als erwartet, etwa ein Feld ohne Wert, das die Aktion als Pflichtfeld kennt, oder
  sie war gar kein JSON (dann nennt die Meldung keine Kennung).
- Die Änderung ist sicher gespeichert. Lässt sich die Kennung des Eintrags sicher bestimmen, steht
  sie in der Meldung (`Kennung: …`) und in `--json` im Feld `saved_id`.
- Ein Aufruf mit demselben `--idempotency-key` ist nicht gesperrt: Er bekommt dieselbe Meldung und
  schreibt nichts ein zweites Mal.
- Anders als `OUTCOME_UNKNOWN`: Dort ist der Ausgang wirklich offen (Zeitüberschreitung,
  abgebrochene Verbindung, Serverfehler nach dem Senden).

## Lösung

1. Die Aktion **nicht** wiederholen — sie ist gespeichert.
2. Den gespeicherten Stand bei Bedarf mit der passenden **lesenden** Action ansehen, mit der Kennung
   aus der Meldung: `comvenio action call <lese-action> --input '<json>'`. Welche Action liest,
   zeigt `comvenio action list`.
3. Weiterarbeiten wie nach einer erfolgreichen Aktion. Tritt die Meldung bei derselben Action
   immer wieder auf, die Anfrage-ID an den Comvenio-Support geben.
