---
id: fehler/action-not-found
kategorie: fehler
stichwoerter: [action, kennung, tippfehler, action-id]
---

# ACTION_NOT_FOUND — Eine Action mit dieser Kennung gibt es nicht.

## Bedeutung

Eine Action mit dieser Kennung gibt es nicht. Die Anfrage hat nichts gelesen und nichts geschrieben.

## Typische Ursachen

- Die Kennung ist verkürzt oder vertippt, etwa `member.list` statt `cai.member.01.list`.
- Statt der Action-Kennung wurde der Tool-Name angegeben, etwa `cv_member_01_list`.

## Lösung

1. Die Meldung nennt unter „Ähnliche Actions“ passende Kennungen dieser Verbindung, die beste zuerst.
2. Sonst die gültigen Kennungen nachsehen: `comvenio action list`
3. Mit der richtigen Kennung erneut aufrufen: `comvenio action call cai.member.01.list --input '{}'`
