---
id: fehler/copy-key-not-shown
kategorie: fehler
stichwoerter: [text, copy key, event page, copy slot, not shown, directory]
---

# COPY_KEY_NOT_SHOWN — Text is not shown.

## Meaning

Text is not shown. The message names the key, for example "Text is not shown: foo.bar. Nothing was
changed." No page of the event can show this key, neither the standard page nor a copy slot of an
own skeleton. **Nothing** was saved, not even another key of the same call.

## Typical causes

- The key is mistyped or made up, for example `foo.bar` or `hero.tagline.PRE_EVENT.extra`.
- The key belongs to a fixed label of the platform (for example the button that sends a
  registration with a pre-order) or is a double name such as `hero.cta` without a phase.
- The key is a page layout key (`_section_order_…`, `_section_hidden_…`): the order and hiding of
  the sections is set in the planner, not with the action ("page layout only in the planner").
- In `--json` the refused keys are listed under `keys` (at most 10, in the order of the input; a
  name with characters other than letters, digits, `_`, `.` and `-` shows as `?`).

## Solution

1. `comvenio action call cai.event.23.copy_set_reset --input '{"operation":"keys"}'` lists the keys
   that can be shown; `"ort":"standardseite"` or `"herkunft":"systemvorgabe"` narrows the list.
2. Send the call again with valid keys; the other values were not saved.
3. A key without a fixed place on the standard page appears only through a copy slot
   (`{"kind":"event.copy","config":{"key":"…"}}`) in an own skeleton of the event page.
4. `"operation":"list"` shows old values that can no longer be shown; `"operation":"reset"` with
   `keys` removes them.
