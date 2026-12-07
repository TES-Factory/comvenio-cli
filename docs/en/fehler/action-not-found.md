---
id: fehler/action-not-found
kategorie: fehler
stichwoerter: [action, id, typo, action id]
---

# ACTION_NOT_FOUND — There is no action with this id.

## Meaning

There is no action with this id. The request read nothing and wrote nothing.

## Typical causes

- The id is shortened or mistyped, such as `member.list` instead of `cai.member.01.list`.
- The tool name was given instead of the action id, such as `cv_member_01_list`.

## Solution

1. The message lists matching ids of this connection under "Similar actions", the closest first.
2. Otherwise look up the valid ids: `comvenio action list`
3. Call again with the right id: `comvenio action call cai.member.01.list --input '{}'`
