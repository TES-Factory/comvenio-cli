---
id: fehler/permission-denied
kategorie: fehler
stichwoerter: [recht, rolle, verein, administrator, sitzung, protokoll]
---

# PERMISSION_DENIED — Dir fehlt das Recht für diese Aktion.

## Bedeutung

Dir fehlt das Recht für diese Aktion.

## Typische Ursachen

- Die Anmeldung trägt die nötigen Scopes, aber die Rolle im Verein erlaubt die Aktion nicht.
- Das Recht hängt am Objekt selbst, etwa an einer Sitzungsreihe, einem Protokoll oder einem Turnier, und ist dort nicht vergeben.
- Die Teilaktion ist mit deinen Rechten nicht freigegeben, etwa Schreiben an einem Protokoll, das du nur einsehen darfst.

## Lösung

1. Wer den Verein oder das Objekt verwaltet, vergibt das fehlende Recht: ein Administrator des Vereins oder die Leitung der Sitzung.
2. Danach die Aktion erneut ausführen; verfügbare Actions zeigt `comvenio action list`.
