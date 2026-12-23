---
id: fehler/field-not-saved
kategorie: fehler
stichwoerter: [zurücklesen, feld, nicht übernommen, wiederholen]
---

# FIELD_NOT_SAVED — Feld nicht übernommen.

## Bedeutung

Feld nicht übernommen. Die Meldung nennt das Feld, etwa „Feld nicht übernommen: public_stand_date.“

## Typische Ursachen

- Comvenio hat die Anfrage angenommen, beim Zurücklesen fehlte aber ein gesendetes Feld oder es
  hatte einen anderen Wert. Das Feld gilt als **nicht gespeichert**. Auch ein gelöschter Wert
  (`null`) gilt nur als gespeichert, wenn das Zurücklesen das Feld leer zeigt.
- Comvenio kennt das Feld auf dieser Umgebung noch nicht, etwa ein neues Feld der Festseite oder die
  Altersklasse einer Mannschaft (`age_key`). Die übrigen Angaben sind gespeichert.
- Das Zurücklesen selbst gelang nicht; dann ist das Feld ebenfalls nicht bestätigt.
- Der Aufruf ist nicht gesperrt. In `--json` stehen die Felder unter `fields`.

## Lösung

1. Mit der passenden **lesenden** Action nachsehen (`show` oder `list`), welcher Stand gespeichert
   ist: `comvenio action call <lese-action> --input '<json>'`.
2. Eine **Änderung** darf erneut gesendet werden.
3. Hat der Aufruf etwas **angelegt** (etwa einen Marker oder Programmpunkt), nennt die Meldung
   „Angelegt, Kennung: …“ (`saved_id` in `--json`). Dann **nicht** erneut anlegen — ein neuer Aufruf
   bekommt einen neuen Schlüssel und legt einen zweiten Eintrag an —, sondern das Feld am
   angelegten Eintrag mit einer Änderung setzen. Nur derselbe `--idempotency-key` antwortet mit
   derselben Meldung, ohne doppelt anzulegen.
4. Fehlt das Feld weiter, kennt Comvenio es hier noch nicht; die Anfrage-ID an den Comvenio-Support
   geben.
