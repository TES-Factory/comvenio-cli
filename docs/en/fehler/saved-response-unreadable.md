---
id: fehler/saved-response-unreadable
kategorie: fehler
stichwoerter: [writing action, saved, answer, id]
---

# SAVED_RESPONSE_UNREADABLE — Saved, but the service's answer could not be read.

## Meaning

Saved, but the service's answer could not be read.

## Typical causes

- Comvenio accepted and saved the writing action, but its answer had another form than expected,
  for example a field without a value that the action knows as required, or it was no JSON at
  all (then the message names no id).
- The change is definitely saved. Where the id of the entry can be determined for certain, the
  message names it (`ID: …`), and `--json` carries it in the field `saved_id`.
- A call with the same `--idempotency-key` is not blocked: it gets the same message and writes
  nothing a second time.
- Unlike `OUTCOME_UNKNOWN`: there the outcome is really open (timeout, lost connection, server
  error after sending).

## Solution

1. Do **not** repeat the action — it is saved.
2. If needed, view the saved state with the matching **reading** action, using the id from the
   message: `comvenio action call <read-action> --input '<json>'`. `comvenio action list` shows
   which actions read.
3. Carry on as after a successful action. If the message keeps appearing for the same action, give
   the request ID to Comvenio support.
