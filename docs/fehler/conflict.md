---
id: fehler/conflict
kategorie: fehler
stichwoerter: [konflikt, stand, version]
---

# CONFLICT — Die Aktion widerspricht dem aktuellen Stand.

## Bedeutung

Die Aktion widerspricht dem aktuellen Stand.

## Typische Ursachen

- Der Eintrag wurde inzwischen von anderer Stelle geändert.
- Der Eintrag existiert bereits.
- Der aktuelle Zustand des Eintrags lässt die Aktion nicht zu.

## Lösung

1. Aktuellen Stand des Eintrags abrufen.
2. Auf dieser Grundlage neu entscheiden und die Aktion bei Bedarf erneut versuchen.

Bei `live_version_conflict` in `cai.turnier.15.matches` zeigt `current` den aktuellen Lauf
und die Version samt Spielstand. Nach einem Zurücksetzen kommt nur das Wertepaar mit
Version 0. Den eigenen Entwurf getrennt prüfen und nur bewusst neu melden.
