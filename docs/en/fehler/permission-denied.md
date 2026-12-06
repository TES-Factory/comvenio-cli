---
id: fehler/permission-denied
kategorie: fehler
stichwoerter: [permission, role, club, administrator, meeting, protocol]
---

# PERMISSION_DENIED — You lack the permission for this action.

## Meaning

You lack the permission for this action.

## Typical causes

- The sign-in carries the required scopes, but the role in the club does not allow the action.
- The permission belongs to the object itself, such as a meeting series, a protocol or a tournament, and has not been granted there.
- The sub-action is not open to your permissions, for example writing to a protocol you may only view.

## Solution

1. Whoever manages the club or the object grants the missing permission: an administrator of the club or the management of the meeting.
2. Then run the action again; the available actions are shown by `comvenio action list`.
