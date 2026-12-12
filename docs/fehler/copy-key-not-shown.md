---
id: fehler/copy-key-not-shown
kategorie: fehler
stichwoerter: [text, textschlüssel, veranstaltungsseite, copy-slot, nicht angezeigt, verzeichnis]
---

# COPY_KEY_NOT_SHOWN — Text wird nicht angezeigt.

## Bedeutung

Text wird nicht angezeigt. Die Meldung nennt den Schlüssel, etwa „Text wird nicht angezeigt:
foo.bar. Es wurde nichts geändert.“ Diesen Schlüssel kann keine Seite der Veranstaltung zeigen,
weder die Standardseite noch ein Copy-Slot eines eigenen Gerüsts. Es wurde **nichts** gespeichert,
auch kein anderer Schlüssel desselben Aufrufs.

## Typische Ursachen

- Der Schlüssel ist vertippt oder frei erfunden, etwa `foo.bar` oder `hero.tagline.PRE_EVENT.extra`.
- Der Schlüssel gehört zu einer festen Beschriftung der Plattform (etwa die Schaltfläche, die eine
  Anmeldung mit Vorbestellung absendet) oder ist ein Doppelname wie `hero.cta` ohne Phase.
- Der Schlüssel ist ein Seitenaufbau-Schlüssel (`_section_order_…`, `_section_hidden_…`):
  Reihenfolge und Ausblenden der Abschnitte stellt der Planer ein, nicht die Action
  („Seitenaufbau nur im Planer“).
- In `--json` stehen die abgelehnten Schlüssel unter `keys` (höchstens 10, in der Reihenfolge der
  Eingabe; ein Name mit anderen Zeichen als Buchstaben, Ziffern, `_`, `.` und `-` steht als `?`).

## Lösung

1. Die anzeigbaren Schlüssel nennt `comvenio action call cai.event.23.copy_set_reset --input
   '{"operation":"keys"}'`; mit `"ort":"standardseite"` oder `"herkunft":"systemvorgabe"` lässt sich
   die Liste eingrenzen.
2. Den Aufruf mit gültigen Schlüsseln erneut senden; die übrigen Werte waren nicht gespeichert.
3. Ein Schlüssel ohne feste Stelle auf der Standardseite erscheint nur über einen Copy-Slot
   (`{"kind":"event.copy","config":{"key":"…"}}`) in einem eigenen Gerüst der Veranstaltungsseite.
4. Alte, nicht mehr anzeigbare Werte zeigt `"operation":"list"`; entfernen lassen sie sich mit
   `"operation":"reset"` und `keys`.
