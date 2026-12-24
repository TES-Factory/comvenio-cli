---
id: fehler/field-not-saved
kategorie: fehler
stichwoerter: [read back, field, not taken over, repeat]
---

# FIELD_NOT_SAVED — Field not taken over.

## Meaning

Field not taken over. The message names the field, for example "Field not taken over:
public_stand_date."

## Typical causes

- Comvenio accepted the request, but reading it back did not show a sent field, or showed another
  value. The field counts as **not saved**. A deleted value (`null`) also counts as saved only when
  reading back shows the field empty.
- Comvenio does not know the field in this environment yet, for example a new field of the
  festival page or the age class of a team (`age_key`). Everything else is saved.
- Reading back itself failed; then the field is not confirmed either.
- The call is not blocked. In `--json` the fields are listed under `fields`.

## Solution

1. Check the saved state with the matching **reading** action (`show` or `list`):
   `comvenio action call <read-action> --input '<json>'`.
2. A **change** may be sent again.
3. If the call **created** something (for example a marker or a programme item), the message says
   "Created, ID: …" (`saved_id` in `--json`). Then do **not** create it again — a new call gets a
   new key and creates a second entry — but set the field on the created entry with a change. Only
   the same `--idempotency-key` answers with the same message without creating twice.
4. If the field is still missing, Comvenio does not know it here yet; give the request ID to
   Comvenio support.
