---
id: fehler/rate-limited
kategorie: fehler
stichwoerter: [rate limit, anfragen, begrenzung]
---

# RATE_LIMITED — Zu viele Anfragen in kurzer Zeit.

## Bedeutung

Zu viele Anfragen in kurzer Zeit.

## Typische Ursachen

- Comvenio begrenzt, wie oft eine Verbindung in kurzer Folge anfragen darf.
- Die Grenzen hängen von der Art der Anfrage ab: Lesen und Schreiben je Minute, Datei-Uploads und Importe höchstens 3 je Stunde.
- Mehrere Befehle liefen kurz hintereinander, etwa aus einem Skript.

## Lösung

1. So lange warten, wie die Meldung nennt („Bitte etwa … Minuten warten“); in `--json` steht die Zeit als `retry_after_seconds`.
2. Denselben Befehl wiederholen.
