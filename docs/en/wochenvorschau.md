---
id: wochenvorschau
kategorie: thema
domaenen: [weekly-preview]
stichwoerter: [weekly preview, weekend preview, weekend, flyer, template, telegram, plan, switch, draft]
---

# Weekly preview

## Purpose

The weekly preview automatically creates a draft with a department's upcoming events — for
approval in the web or the app and publishing afterwards. Templates control the draft's design.

Comvenio is switching the weekly preview to a new flow, club by club. Before every call the CLI
checks how far your own club is and takes the matching path; the call stays the same. How to tell
the state:

| State of the club | `weekly_preview_create` answers | `weekly_preview_list` |
|---|---|---|
| not switched yet | `run_id`, `plan_id`, `function_run_id`, `status` (for example `awaiting_approval`); `weekly_preview_id` is `null` | needs `plan_id` |
| switched | `weekly_preview_id` and `status` (`entwurf`, `freigegeben`, `veroeffentlicht`, `abgelehnt`, `ersetzt`, `gesperrt` — draft, approved, published, rejected, replaced, blocked); `run_id`, `plan_id`, `function_run_id` are `null` | no required field; filters by `department_id` and `plan_id` on request |
| being switched right now | error `weekly_preview_switch_in_progress`, nothing is created | the same |

## Requirements and permissions

Sign in with `comvenio login`; which actions your club has enabled and which scopes they need is
shown by `comvenio action list --json`. Same rights as the button in the web app: the club role
needs the right to manage club settings, or the right to manage events of the relevant department.
Approving, rejecting, blocking and correcting work only in the web or the app, never through the
CLI.

## Workflows

### Creating a weekly preview

1. `comvenio action call cai.club.11.weekly_preview_create --input '{"department_id":"<department-id>","range":"next_week","telegram":false}'`
   creates a preview for the coming week.
2. Without `"team_ids"`, all teams of the department are included; with
   `"team_ids":["<team-id-a>","<team-id-b>"]` only the ones named. `"event_ids"` selects individual
   events.
3. `"range"` is `next_week`, `next_7_days` or `weekend`; with `"telegram": true` the draft also
   goes to the linked Telegram chats after approval.
4. The action is `critical_write`: the call first returns a preview with `preview_id` and
   `confirmation_token`; the draft itself is only created on confirmation and then waits for
   approval in the web or the app.
5. Check the preview, then confirm:
   `comvenio action confirm --preview-id <preview-id> --confirmation-token=<confirmation-token> --idempotency-key <key>`.
   The idempotency key makes a repeat safe: if the confirmation aborts on a timeout, the service may
   still have kept working — the same key then returns the same draft instead of a second one.
6. Optionally `"idempotency_key"` (1 to 120 characters) in the input: the same key with the same
   details returns the same weekly preview; the same key with other details is refused
   (`idempotency_conflict`).

### Weekend preview (Friday to Sunday)

1. `"range":"weekend"` creates a weekend preview for the coming weekend, Friday 00:00 to Sunday
   24:00 (German time). While a weekend is running, that whole weekend counts, including events
   already past. Card, approval and share page are the same as for the weekly preview; only the
   title reads "Wochenendvorschau" (weekend preview) and the strip shows Fri, Sat, Sun.
2. **Only for switched clubs.** If the club is not switched yet, the CLI refuses before any write:
   `weekly_preview_weekend_unavailable` ("The weekend preview is not available for this club
   yet."). No weekly preview is created in its place; for a week, call explicitly with
   `next_week` or `next_7_days`.
3. While the club is being switched, `weekly_preview_switch_in_progress` comes first, as for every
   range.
4. If the service does not know the weekend yet, the answer is `weekly_preview_invalid`; nothing is
   retried with a week either.

### Changing automations with a range

`cai.club.21.automation_update` with `"args"` sends the ranges this CLI knows. If the stored
automation uses a range this version does not know yet, the service changes nothing and answers
`automation_client_outdated`: read the automation again with `cai.club.18.automation_show` and
update the CLI. Changes without `"args"` (name, schedule, pause) always work.

The service saves an automation with `"range":"weekend"` (`cai.club.20.automation_create`,
`cai.club.21.automation_update`) only as a club automation and only for a switched club. Otherwise
it changes nothing and answers `weekend_club_only` ("The weekend is available only for club
automations so far.") or `weekend_not_switched` ("The weekend preview is not available for this
club yet.").

### Viewing weekly previews

1. Switched club:
   `comvenio action call cai.club.12.weekly_preview_list --input '{"limit":20}'` lists the newest
   weekly previews you may read; `"department_id"` narrows to one department, `"plan_id"` to the
   taken-over previews of an earlier routine.
2. Club not switched yet:
   `comvenio action call cai.club.12.weekly_preview_list --input '{"plan_id":"<plan-id>","limit":20}'`
   (the plan ID comes from the response of `weekly_preview_create`). Without `plan_id` the answer
   is `weekly_preview_plan_id_required`.
3. Each entry shows the time range, the events and the state. The answer never contains the share
   link or its key; the web app shows the link after approval.

### Templates

Not yet available as an action — do this in the web app.

## Examples

```bash
comvenio action call cai.club.11.weekly_preview_create --input '{"department_id":"<department-id>","range":"next_week","telegram":false}'
comvenio action confirm --preview-id <preview-id> --confirmation-token=<confirmation-token> --idempotency-key <key>
comvenio action call cai.club.11.weekly_preview_create --input '{"department_id":"<department-id>","team_ids":["<team-id-a>","<team-id-b>"],"range":"next_7_days","telegram":true}'
comvenio action call cai.club.12.weekly_preview_list --input '{"department_id":"<department-id>","limit":20}'
comvenio action call cai.club.12.weekly_preview_list --input '{"plan_id":"<plan-id>","limit":20}'
```

## Commands and actions

<!-- gen:docs befehle -->

**weekly-preview**

- `cai.club.11.weekly_preview_create` — weekly-preview-create (change with confirmation) · Scopes: `club.write`
- `cai.club.12.weekly_preview_list` — weekly-preview-list (read) · Scopes: `club.read`
<!-- /gen:docs -->

## Errors

- `CONFIRMATION_REQUIRED` — `weekly_preview_create` is `critical_write` and without confirmation
  only creates a preview; only `comvenio action confirm` triggers it. More:
  `comvenio help fehler CONFIRMATION_REQUIRED`.
- `CONFIRMATION_EXPIRED` — the preview expired before it was confirmed; call `create` again. More:
  `comvenio help fehler CONFIRMATION_EXPIRED`.
- `OUTCOME_UNKNOWN` — `action confirm` exceeded the time limit or ended with a server error; the
  weekly preview may still have been created — do not simply retry, check with
  `weekly_preview_list` first. More: `comvenio help fehler OUTCOME_UNKNOWN`.
- `CONFLICT` with `weekly_preview_switch_in_progress` — "The weekly preview is being switched over
  right now. Please try again in a few minutes." Nothing was created. More:
  `comvenio help fehler CONFLICT`.
- `CONFLICT` with `weekly_preview_moved` — "The weekly preview has moved. Please reload the page or
  update the command line." An older CLI version took the old path: update the CLI and call again.
- `CONFLICT` with `weekly_preview_weekend_unavailable` — "The weekend preview is not available for
  this club yet." The club is not switched yet; nothing was created.
- `CONFLICT` with `automation_client_outdated` — for `cai.club.21.automation_update` with `"args"`:
  the automation uses a range this CLI version does not know. Read it again, update the CLI.
- `CONFLICT` with `idempotency_conflict` — "This request was already made with other details." Use
  a new `idempotency_key` for new details.
- `CONFLICT` with `weekly_preview_source_unavailable` — "The events could not be loaded right now.
  Please try again shortly." Nothing was created.
- `VALIDATION_FAILED` — `department_id` is missing, `range` is invalid, a field does not match the
  input schema, or with `weekly_preview_invalid` ("The details for the weekly preview do not fit.")
  or `weekly_preview_plan_id_required` (list without `plan_id` for a club not switched yet). More:
  `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND` — the plan is not known under the given identifier, or with
  `weekly_preview_not_found` ("Weekly preview not found"): the sign-in does not belong to this
  club. More: `comvenio help fehler NOT_FOUND`.
- `SCOPE_REQUIRED` — the sign-in is missing `club.write` (to create) or `club.read` (to view).
  More: `comvenio help fehler SCOPE_REQUIRED`.
- `PERMISSION_DENIED` — the club role does not allow creating or viewing; with
  `weekly_preview_rights`: "You need event rights in this department for that." More:
  `comvenio help fehler PERMISSION_DENIED`.

All message texts with cause and correct path: [Symptoms](fehlerbilder.md).
