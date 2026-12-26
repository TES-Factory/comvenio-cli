---
id: mitglieder-teams
kategorie: thema
domaenen: [member, team]
stichwoerter: [members, teams, squads, roster, families, membership-status, honors, certificates, anniversaries, groups, distribution-lists, positions, departments, birthdays, statistics, duplicates, season, resource-priorities]
---

# Members and teams

## Purpose

Through the actions of the `member`, `team` and `teams` domains, a club manages its members, families,
membership statuses, membership periods and honors, groups and distribution lists, positions and
departments, as well as the permanent team master data including squads and resource priorities, plus
seasonal team management — seasons, season rosters, competitions, iCal synchronization and team
appointments.

## Requirements and permissions

Sign in with `comvenio login`; which actions your club enables and which scopes they need is shown by
`comvenio action list --json`.

- Reading members, teams, squads and resource priorities requires the member visibility permission in
  the club.
- Creating, updating or deleting members, families, membership statuses, membership periods and team
  master data requires the `manage_members` permission in the club.
- Reading, creating, updating or deleting honors and plannings requires the `manage_honors` permission,
  in the whole club or in the department of the honor. `view_honors` is enough for the awarded honors of
  a member, and the member visibility permission also shows chains and rules. Invitations carry postal
  addresses and additionally need `view_members_details`.
- Groups and distribution lists need no permission in the club: in a group its owner and admins decide,
  a distribution list is seen and changed only by the person who created it.
- Assigning, changing or removing positions and departments requires `manage_members`. If a position
  brings rights over the whole club, your own role must also apply to the whole club. Every member sees
  their own positions and departments, those of others only with the member visibility permission.
- Active members see birthdays; the statistics require `view_member_statistics`. Finding and merging
  duplicate members requires `manage_members`.
- `--json` returns the unchanged response for scripts and agents.
- Instead of `--input '<json>'`, larger inputs can also be passed with `--file <path>` (UTF-8 JSON).

## Workflows

### Managing members

1. List members or view a single one.
2. Create a new member with first name, last name and email address.
3. Update or remove a member (removing is critical: preview first, then confirm).

```bash
comvenio action call cai.member.01.list --input '{"limit":20,"offset":0}' --json
comvenio action call cai.member.02.show --input '{"member_id":"<member-id>"}' --json
comvenio action call cai.member.03.add \
  --input '{"member":{"first_name":"Max","last_name":"Muster","email":"max@example.org"}}' --json
comvenio action call cai.member.04.update \
  --input '{"member_id":"<member-id>","changes":{"phone_number":"+49 123 456789"}}' --json
comvenio action call cai.member.05.remove --input '{"member_id":"<member-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

`member.add` can additionally set `membership_status_id` and `family_id`. These two relationships
cannot be changed through a later update — the dedicated status and period workflows below exist for
that.

### Importing a member list

The list goes to the action as rows, not as a file. If you have an Excel or CSV file, read it first and pass the
rows as JSON, for example in a file with `--input @list.json`. Both actions require the `manage_members` permission.

```json
{
  "rows": [
    { "row_index": 2, "first_name": "Nora", "last_name": "Neu", "birthdate": "1990-05-17",
      "joined_at": "2026-01-01", "department_names": ["Tennis"] },
    { "row_index": 3, "first_name": "Max", "last_name": "Muster", "left_at": "2026-12-31" }
  ]
}
```

- Every row needs its own `row_index`, ideally the line number in the file: the answer names it again.
- Dates are written as `YYYY-MM-DD`, postal codes and phone numbers as text (`"84000"`). An empty field (`""` or
  `null`) says nothing and overwrites nothing. Leave out `department_names`, `force_new`, `merge_member_id` and `person`
  when they have nothing to say.
- One call takes at most 100 rows; send a longer list in parts. All rows of one person belong in the same call.
- Several periods of one person are several rows. `left_at` ends only the membership the row belongs to; one that
  began later goes on.
- Rows with the same name and date of birth count as one person. `person` makes it certain: rows with the same value
  are one person, rows with different values are different people. In families that share an email address, give each
  person a value of their own.
- `department_names` and `membership_status_name` are the names used in the club. A name the club does not have is
  left out, and `notice` says so. Departments are added, none is removed. The membership status applies to new
  members only.
- Whoever is not on the list stays a member, unchanged.

1. Check the list; nothing is stored. For each row, `result` says what the import would do with it: `new` (a new
   member), `assigned` (assigned to an existing one), `duplicate` (not yet clear who is meant) or `refused` (rejected,
   `reason` says why). `changes` names the details the import overwrites, `person_row` the first row of the same
   person, `notice` everything worth a look.
2. Settle the rows with `duplicate`, otherwise the import leaves them out. Whoever is a member already is always
   reported this way until the row says who is meant.
   - `possible_members` names who it could be. If it is the same person, put their identifier into the row as
     `merge_member_id`; the details of the row then overwrite theirs. If it is someone else, set `"force_new": true`.
   - If `possible_members` is empty, `notice` names who is already in the list. If it is the same person, give both rows
     the same value in `person`, otherwise two different ones.

   Then check the list again. Without the `view_members_details` permission the check compares names only: whoever is in
   the club under another name is not noticed, and `changes` names every contact detail of the row.
3. Import — critical. The preview says who is added, what changes for existing members, who is added without a
   comparison and which rows are left out. For long lists it does not name everybody; the check does. An import cannot
   be undone as a whole.
4. The answer says for each row what became of it and counts `imported`, `assigned`, `duplicates` and `refused`.
   `members_added` is the number of new members; several rows of one person are one.
5. If the import ends with `OUTCOME_UNKNOWN`, first check the list again without `force_new`: whoever has been added
   already appears as `duplicate`. With `force_new` they would be added a second time.

```bash
comvenio action call cai.member.77.import_check --input @list.json --json
comvenio action call cai.member.06.import --input @list.json --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Families

1. List families or view a single one.
2. Create a family with a name and a responsible member, or update it.
3. Delete a family — critical.

```bash
comvenio action call cai.member.07.family_list --input '{}' --json
comvenio action call cai.member.08.family_show --input '{"family_id":"<family-id>"}' --json
comvenio action call cai.member.09.family_add \
  --input '{"family":{"name":"Muster family","notes":"Family fee","responsible_member_id":"<member-id>"}}' --json
comvenio action call cai.member.10.family_update \
  --input '{"family_id":"<family-id>","changes":{"notes":"Updated note"}}' --json
comvenio action call cai.member.11.family_delete --input '{"family_id":"<family-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

Required fields when creating: name and responsible member.

### Membership statuses

1. List, view, create or update statuses.
2. Delete a status — critical.

```bash
comvenio action call cai.member.12.status_list --input '{}' --json
comvenio action call cai.member.13.status_show --input '{"status_id":"<status-id>"}' --json
comvenio action call cai.member.14.status_add \
  --input '{"status":{"name":"Active","description":"Active club member","is_discount_eligible":false,"priority":100}}' --json
comvenio action call cai.member.15.status_update \
  --input '{"status_id":"<status-id>","changes":{"priority":80}}' --json
comvenio action call cai.member.16.status_delete --input '{"status_id":"<status-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

Values such as "Active" are club-specific records with a name, description, discount eligibility and
priority — not a fixed set shared across clubs.

### Membership periods

1. List a member's periods or view a single one.
2. Create a period with a join date, optionally with a leave date, reason and note; update it.
3. Delete a period — critical.

```bash
comvenio action call cai.member.17.period_list --input '{"member_id":"<member-id>"}' --json
comvenio action call cai.member.18.period_show --input '{"period_id":"<period-id>"}' --json
comvenio action call cai.member.19.period_add \
  --input '{"period":{"member_id":"<member-id>","joined_at":"2020-01-01","note":"Rejoined"}}' --json
comvenio action call cai.member.20.period_update \
  --input '{"period_id":"<period-id>","changes":{"left_at":"2026-06-30","reason":"Resignation"}}' --json
comvenio action call cai.member.21.period_delete --input '{"period_id":"<period-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Honors

An honor chain (such as "Membership") has rules (such as "Silver" after 25 years). From them Comvenio
computes who should be honored by a given date. An honor is open at first and recorded once it has been
awarded. A planning bundles open honors for an event.

**Maintaining chains and rules**

1. View chains and rules, or show one chain with its rules.
2. Create a chain, then its rules. A rule by years needs `min_years`; an honor the club awards freely
   gets `"award_mode":"MANUAL"`.
3. Update or delete. Deleting is critical; honors that already exist stay.

```bash
comvenio action call cai.member.22.honor_chain_list --json
comvenio action call cai.member.23.honor_chain_show --input '{"chain_id":"<chain-id>"}' --json
comvenio action call cai.member.24.honor_chain_create \
  --input '{"chain":{"name":"Membership","honor_type":"MEMBERSHIP_ANNIVERSARY"}}' --json
comvenio action call cai.member.25.honor_chain_update \
  --input '{"chain_id":"<chain-id>","changes":{"description":"Loyalty to the club"}}' --json
comvenio action call cai.member.27.honor_rule_list --input '{"chain_id":"<chain-id>"}' --json
comvenio action call cai.member.28.honor_rule_create \
  --input '{"rule":{"honor_chain_id":"<chain-id>","name":"Silver","min_years":25}}' --json
comvenio action call cai.member.29.honor_rule_update \
  --input '{"rule_id":"<rule-id>","changes":{"name":"Silver badge of honor"}}' --json
comvenio action call cai.member.30.honor_rule_delete --input '{"rule_id":"<rule-id>"}' --json
comvenio action call cai.member.26.honor_chain_delete --input '{"chain_id":"<chain-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

**Finding and creating due honors**

1. Compute with a cutoff date who should receive an honor. This changes nothing.
2. Create open honors from it: the preview names the number, the persons and the titles. All missing
   levels of a member are created, with `highest_only` only the highest one reached per chain; the members
   get no message. If something else is due on confirmation than in the preview, nothing is created.

```bash
comvenio action call cai.member.38.honor_due --input '{"cutoff_date":"2026-12-31"}' --json
comvenio action call cai.member.39.honor_create_from_due \
  --input '{"cutoff_date":"2026-12-31","honor_chain_id":"<chain-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

**Reading, creating, updating and deleting honors**

1. Read the honors of the club or of one member, if wanted only open (`open`) or awarded (`awarded`)
   ones. `cai.member.32.honor_awarded` shows the awarded honors of a member to everyone who may see
   honors in the club.
2. Create a single honor, for example an earlier one with `honored_at`. The member only hears of it when
   the honor is already awarded and the call says `"notify_members":true`; with a Comvenio account the
   member then immediately gets the message "Du hast eine Ehrung erhalten". The preview says what applies.
   The same level of a chain exists once per member: if it is already created and open, the call answers
   with it. If it is awarded already, the call is refused, and so is a call with `honored_at` for an open
   one: record that as awarded with `cai.member.37.honor_mark`.
3. Change title, date or note; for an honor already awarded also correct the date of the award or take
   it back with `null`.
4. Delete one or several honors (up to 200).

```bash
comvenio action call cai.member.31.honor_list --input '{"status":"open","limit":50}' --json
comvenio action call cai.member.31.honor_list --input '{"member_id":"<member-id>"}' --json
comvenio action call cai.member.32.honor_awarded --input '{"member_id":"<member-id>"}' --json
comvenio action call cai.member.33.honor_show --input '{"honor_id":"<honor-id>"}' --json
comvenio action call cai.member.34.honor_create \
  --input '{"honor":{"member_id":"<member-id>","title":"Badge of merit","honor_type":"CUSTOM","due_date":"2026-05-01"}}' --json
comvenio action call cai.member.35.honor_update \
  --input '{"honor_id":"<honor-id>","changes":{"title":"Golden badge of merit"}}' --json
comvenio action call cai.member.36.honor_delete --input '{"honor_ids":["<honor-id>"]}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

**Planning an awards evening and awarding**

1. Create a planning with an event and open honors; title and time come from the event. Adapt the
   invitation letter with `invitation_template` (`body_template` with placeholders such as
   `{{MEMBER_NAME}}` and `{{HONOR_TITLE}}`).
2. Have the invitations generated. Nothing is sent: the letters are stored as PDFs in the club's files
   under `Mitglieder/Ehrungen`; the club prints and sends them itself.
3. Have the certificates generated, for a planning or for single honors. Without a template the AI
   designs the certificate. Existing certificates and invitations are replaced; the old file disappears
   only if you may permanently delete files of the club.
4. Both keep running in the background. A document is finished only when `cai.member.31.honor_list`
   shows a new `certificate_file_id` or `invitation_file_id` for the honor.
5. Record the honors after the event. With `planning_id` the time of the event counts and the planning
   is closed. Something appears in the club feed only with `"publish_feed":true`, and the honored members
   get a message only with `"notify_members":true`.
6. Delete faulty documents, or delete a planning; the honors stay. If you may not permanently delete files
   of the club, no document is deleted and the call says so. If only single ones stay, `missing_ids` names
   their honors and `remaining_file_ids` the files.

```bash
comvenio action call cai.member.42.honor_planning_create \
  --input '{"planning":{"event_id":"<event-id>","honor_ids":["<honor-id>"],"title":"Awards evening"}}' --json
comvenio action call cai.member.40.honor_planning_list --json
comvenio action call cai.member.41.honor_planning_show --input '{"planning_id":"<planning-id>"}' --json
comvenio action call cai.member.43.honor_planning_update \
  --input '{"planning_id":"<planning-id>","changes":{"invitation_template":{"sender_name":"The board"}}}' --json
comvenio action call cai.member.46.honor_invitation_start --input '{"planning_id":"<planning-id>"}' --json
comvenio action call cai.member.45.honor_certificate_start \
  --input '{"planning_id":"<planning-id>","date_format":"en_long"}' --json
comvenio action call cai.member.37.honor_mark --input '{"planning_id":"<planning-id>"}' --json
comvenio action call cai.member.37.honor_mark \
  --input '{"honor_ids":["<honor-id>"],"honored_at":"2026-05-01","publish_feed":true}' --json
comvenio action call cai.member.47.honor_document_delete \
  --input '{"kind":"certificate","honor_ids":["<honor-id>"]}' --json
comvenio action call cai.member.44.honor_planning_delete --input '{"planning_id":"<planning-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

For several honors, `complete` says whether all of them are done; `missing_ids` names the others. If an
id does not belong to the club, nothing is changed for any honor.

### Groups and distribution lists

A group (such as "Theatre group") has an owner, admins and members; people join by accepting an
invitation. A distribution list is a list of recipients that only the person who created it can see; the
people on it are neither asked nor notified.

**Running groups**

1. View the groups of the club. `my_status` shows whether you belong to one (`member`) or something is
   still open (`pending`): an invitation to you or your own request. In the members of a group, `status`
   is `invited` for an invitation and `requested` for a request.
2. Create a group, change its name or description. Admins may change the group, invite and remove as
   well; only the owner may appoint admins and delete the group.
3. Invite members. The invitation is then shown in Comvenio; no message is sent. Whoever asked to join is
   admitted by the invitation (`status` is `member` then). Only someone with a Comvenio account can accept;
   for everybody else a distribution list is the right choice.
4. Remove members, withdraw an open invitation, decline a request or delete the group. All of this is
   critical and shows beforehand whom it concerns.

```bash
comvenio action call cai.member.48.group_list --json
comvenio action call cai.member.49.group_show --input '{"group_id":"<group-id>"}' --json
comvenio action call cai.member.50.group_members --input '{"group_id":"<group-id>","limit":50}' --json
comvenio action call cai.member.51.group_create \
  --input '{"group":{"name":"Theatre group","description":"Rehearsals on Monday"}}' --json
comvenio action call cai.member.52.group_update \
  --input '{"group_id":"<group-id>","changes":{"description":"Rehearsals on Tuesday"}}' --json
comvenio action call cai.member.54.group_invite \
  --input '{"group_id":"<group-id>","member_id":"<member-id>"}' --json
comvenio action call cai.member.59.group_admin_grant \
  --input '{"group_id":"<group-id>","member_id":"<member-id>"}' --json
comvenio action call cai.member.60.group_admin_revoke \
  --input '{"group_id":"<group-id>","member_id":"<member-id>"}' --json
comvenio action call cai.member.58.group_member_remove \
  --input '{"group_id":"<group-id>","member_id":"<member-id>"}' --json
comvenio action call cai.member.53.group_delete --input '{"group_id":"<group-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

**Answering your own invitation, leaving a group**

```bash
comvenio action call cai.member.55.group_invite_accept --input '{"group_id":"<group-id>"}' --json
comvenio action call cai.member.56.group_invite_decline --input '{"group_id":"<group-id>"}' --json
comvenio action call cai.member.57.group_leave --input '{"group_id":"<group-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

You can only accept an invitation; the leadership of the group decides on your own request. Declining and
leaving show a preview first; declining also withdraws a request of your own. The owner of a group cannot
leave it, only delete it.

**Running distribution lists**

1. Create a distribution list: like a group, with `"group_type":"distribution_list"`.
2. Add up to 100 members at once. Whoever is on the list already is skipped and named under
   `already_listed_ids`; `complete` says whether all others were added.
3. Name, people and deleting: `cai.member.52.group_update`, `cai.member.50.group_members` and
   `cai.member.53.group_delete` also work for a distribution list.

```bash
comvenio action call cai.member.51.group_create \
  --input '{"group":{"name":"Summer party helpers","group_type":"distribution_list"}}' --json
comvenio action call cai.member.61.distribution_list --json
comvenio action call cai.member.62.distribution_add \
  --input '{"group_id":"<list-id>","member_ids":["<member-id>","<member-id-2>"]}' --json
comvenio action call cai.member.63.distribution_remove \
  --input '{"group_id":"<list-id>","member_id":"<member-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Assigning positions

A position (such as "Treasurer") usually belongs to a body of the club (such as "Board") and can bring
roles with it. You create positions with `cai.club.33.position_create` and bodies in
the web app; [Sign-in and club](auth-club.md) says how to delete both.

1. See who holds which position: in the whole club, for one member or for one position. `status` is
   `active`, `planned` or `ended`; ended and planned terms are included with `"include_inactive":true`.
2. Assign a position. The preview names the person, the position, the period and the roles that come with
   it. If the person is not in the body yet, they are also entered there as a member, for as long as they hold an office in it.
   With a Comvenio account the position appears in their own feed and in their chronicle. If assigning
   broke off, send the same assignment again: if the term is already stored, there is no second one; only
   missing roles are added.
3. Set an end from today on or a note without ending the term.
4. End a term: the roles from this position end at once, the term stays in the history. Without
   `end_date` it is today. It cannot be reopened, only assigned again. Belonging to the body
   ends with the last office in it; entered by hand it stays.
5. Delete only if the assignment was a mistake: it also disappears from the history.

```bash
comvenio action call cai.member.64.position_assignment_list --json
comvenio action call cai.member.64.position_assignment_list \
  --input '{"member_id":"<member-id>","include_inactive":true}' --json
comvenio action call cai.member.65.position_assign \
  --input '{"member_id":"<member-id>","position_id":"<position-id>","start_date":"2026-03-01","notes":"New election"}' --json
comvenio action call cai.member.66.position_assignment_update \
  --input '{"assignment_id":"<assignment-id>","changes":{"end_date":"2029-02-28"}}' --json
comvenio action call cai.member.67.position_assignment_end \
  --input '{"assignment_id":"<assignment-id>"}' --json
comvenio action call cai.member.68.position_assignment_delete \
  --input '{"assignment_id":"<assignment-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Assigning departments

1. See which departments a member belongs to or who is in a department. The list shows e-mail address and
   phone number in shortened form only.
2. Assign a member to a department; there they get the rights of a department member. With a Comvenio
   account the joining appears in their chronicle.
3. Remove the assignment. It is done only with `"complete":true`; with `false` the assignment is still in
   the list or could not be read again. The default department of the club always stays.

```bash
comvenio action call cai.member.69.department_assignment_list --input '{"member_id":"<member-id>"}' --json
comvenio action call cai.member.72.department_members \
  --input '{"department_id":"<department-id>","limit":50}' --json
comvenio action call cai.member.70.department_assign \
  --input '{"member_id":"<member-id>","department_id":"<department-id>"}' --json
comvenio action call cai.member.71.department_unassign \
  --input '{"assignment_id":"<assignment-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Birthdays and member statistics

1. Read the birthdays of a month (`month`) or of the next days (`days_ahead`): name, day and month, never
   the year, the earliest first. `"complete":false` means that later ones may be missing: exactly 50 is the
   limit of an older version of the service. Then choose fewer days. `days_ahead` shows the last days of a
   full month shortly before.
2. Read the statistics of the club or of one department: number of members, age, departments, growth and
   how many have a Comvenio account. `scope` is `active` (default), `history` or `all`.

```bash
comvenio action call cai.member.73.birthday_list --input '{"days_ahead":14}' --json
comvenio action call cai.member.73.birthday_list --input '{"month":5}' --json
comvenio action call cai.member.74.member_statistics --json
comvenio action call cai.member.74.member_statistics \
  --input '{"department_id":"<department-id>","scope":"all"}' --json
```

### Merging duplicate members

If someone signs up with an account of their own and the club already keeps them as a member, the person
exists twice: once without and once with a Comvenio account. Merging works in this direction only: the
entry without an account goes into the one with an account.

1. Search for entries without an account by name, e-mail address or birthdate. `confidence` says how
   certain the match is (`high`, `medium`, `low`), `matched_by` how it was recognized.
2. Merge. The preview names both entries with their joining dates and says what is taken over, what is
   lost and what does not come along. Groups, honors, tags, roles and places in teams move with it; contributions in the
   finance hub and the responsibility for sponsors stay with the deleted entry. If you want to keep them,
   enter them for the remaining entry beforehand.
3. The order keeps running in the background and cannot be undone. It is finished only when
   `cai.member.02.show` no longer finds the duplicate. Then check the remaining entry.
   If the duplicate is still there after ten minutes, the merge has failed. Then merge the same two
   entries once more; that moves what was missing.

```bash
comvenio action call cai.member.75.duplicate_candidates \
  --input '{"first_name":"Max","last_name":"Muster","email":"max@example.org"}' --json
comvenio action call cai.member.76.duplicate_merge \
  --input '{"duplicate_member_id":"<member-id-without-account>","keep_member_id":"<member-id-with-account>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
comvenio action call cai.member.02.show --input '{"member_id":"<member-id-without-account>"}' --json
```

### Managing teams (master data)

1. List the club's teams or view a team with its squad and resource priorities.
2. Create a team with a department, name and sport type; partially update it.
3. Delete a team — critical.

```bash
comvenio action call cai.team.01.list --input '{}' --json
comvenio action call cai.team.02.show --input '{"team_id":"<team-id>"}' --json
comvenio action call cai.team.03.create \
  --input '{"team":{"department_id":"<department-id>","name":"Darts 1","sport_type":"OTHER","gender":"MIXED","season":"2026/27","required_resource_count":2,"buffer_before_minutes":30,"buffer_after_minutes":15}}' --json
comvenio action call cai.team.04.update \
  --input '{"team_id":"<team-id>","changes":{"name":"Darts First Team","home_location":"Clubhouse","required_resource_count":3}}' --json
comvenio action call cai.team.05.delete --input '{"team_id":"<team-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

Valid sport types: `FOOTBALL`, `HANDBALL`, `BASKETBALL`, `VOLLEYBALL`, `TENNIS`, `TABLE_TENNIS`,
`OTHER`. Gender: `MALE`, `FEMALE`, `MIXED`.

### A team's squad

This action is critical as a whole — even reading the squad first shows a preview and requires
confirmation.

```bash
comvenio action call cai.team.06.member_list_add_update_remove \
  --input '{"operation":"list","team_id":"<team-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json

comvenio action call cai.team.06.member_list_add_update_remove \
  --input '{"operation":"add","team_id":"<team-id>","member_id":"<member-id>","role":"PLAYER"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json

comvenio action call cai.team.06.member_list_add_update_remove \
  --input '{"operation":"update","team_id":"<team-id>","member_id":"<member-id>","changes":{"role":"CAPTAIN"}}' --json
comvenio action call cai.team.06.member_list_add_update_remove \
  --input '{"operation":"remove","team_id":"<team-id>","member_id":"<member-id>"}' --json
```

`member_id` is the member's ID within the club, not the user ID. Comvenio rejects a duplicate
assignment of the same member to the same team as a conflict. Roles: `PLAYER`, `CAPTAIN`, `COACH`,
`ASSISTANT_COACH`, `MANAGER`; optionally also a jersey number (`jersey_number`) and position.

### Resource priorities

Resource priorities assign bookable objects to a team, such as halls, courts or equipment. This
action is also critical as a whole — every sub-action requires a preview and confirmation.

```bash
comvenio action call cai.team.07.resource_list_add_update_remove \
  --input '{"operation":"list","team_id":"<team-id>"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json

comvenio action call cai.team.07.resource_list_add_update_remove \
  --input '{"operation":"add","team_id":"<team-id>","object_id":"<object-id>","priority":1,"booking_duration_minutes":120,"notes":"Tuesday training"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

### Seasonal teams

Seasonal team management adds seasons with a lifecycle of Draft → Active → Completed, season rosters,
competitions, iCal subscriptions, schedule synchronization and team appointments on top of the
permanent team master data — it does not replace it. Reading needs no confirmation; everything that
changes data is critical and goes through a preview and `comvenio action confirm`.

1. List teams (`cai.teams.01.list`, optionally with `department_id`), show one (`cai.teams.02.show`),
   create one (`cai.teams.03.create` with `department_id`, `name`, `sport_type`), change it
   (`cai.teams.04.update`, only the changed fields under `changes`) or archive it (`cai.teams.05.archive`).
2. List a team's seasons (`cai.teams.06.season_list`), create one (`cai.teams.07.season_create` with
   `name`, optionally `starts_on`, `ends_on`, `default_visibility` `PUBLIC` or `MEMBERS`), correct it
   (`cai.teams.08.season_correct`), activate it (`cai.teams.09.season_activate`) and complete it
   (`cai.teams.10.season_complete`).
3. Maintain the season roster: list it (`cai.teams.11.roster_list`), add a member
   (`cai.teams.12.roster_add` with `member_id`, optionally `role` `PLAYER`, `CAPTAIN`, `COACH`,
   `ASSISTANT_COACH`, `MANAGER`, `jersey_number`, `position`), change an entry (`cai.teams.13.roster_update`),
   remove one (`cai.teams.14.roster_remove`). To carry a roster over from a previous season, first look at
   `cai.teams.15.roster_carry_over_preview` with `source_season_id`, then run
   `cai.teams.16.roster_carry_over` with the chosen `member_ids`.
4. Season competitions: list them (`cai.teams.17.competition_list`), create one
   (`cai.teams.18.competition_create`, `type` `LEAGUE`, `CUP`, `FRIENDLY`, `TOURNAMENT`, `OTHER`),
   change one (`cai.teams.19.competition_update`), delete one (`cai.teams.20.competition_delete`).
5. Subscribe to a fixture list via iCal: list subscriptions (`cai.teams.21.ical_list`), create one with a
   `url` (`cai.teams.22.ical_create`), create a preview (`cai.teams.23.ical_preview`) and activate it with
   its `preview_token` (`cai.teams.24.ical_activate`); switch it off with `cai.teams.25.ical_deactivate`.
6. Start a synchronization right away (`cai.teams.26.sync_now`), look at runs (`cai.teams.27.sync_runs`
   with `limit`, `offset`), list open clarifications (`cai.teams.28.clarification_list`) and decide them
   (`cai.teams.29.clarification_resolve` with `resolution`, for example
   `{"type":"POSSIBLE_DUPLICATE","action":"KEEP_EXISTING"}`).
   Copies from before the UID move (a subscription created every match again on each run): preview
   them with `cai.teams.33.sync_duplicates` (per match the appointment delivered last stays; counts
   `remove_count`, `remove_cancelled_count`, `skipped_count`, `ambiguous_fixtures`, plus up to 20
   examples). Clean up with `cai.teams.34.sync_duplicates_cleanup` (only `subscription_id`, with
   confirmation): the action fetches the preview and removes exactly that set (soft delete). Copies the
   club edited and copies with invitations, registrations or other linked data stay (`skipped`). When
   nothing is left to remove it reports `already_clean: true`. If the set changed in the meantime you get
   `CONFLICT` with reason `DUPLICATES_CHANGED`; while a sync runs, `CALENDAR_SYNC_ALREADY_RUNNING`.
7. List team appointments (`cai.teams.30.termin_list`) and create one (`cai.teams.31.termin_create`,
   `kind` `MATCH`, `TRAINING`, `EXCURSION`, `OTHER`, plus `start_time`; a match needs `opponent`;
   repeat with weekdays via `repeat`). Change a hand-made appointment (`cai.teams.32.termin_update` with
   `event_id`). The fields sent change; a new start without an end moves the end along and keeps the
   duration. `null` clears opponent, home/away, competition, location and note (a match needs opponent
   and home/away). For a match the service always rebuilds the title from opponent and home/away, even
   when `termin` is empty; for the other kinds only when `title` is sent. The team name then stands in
   front ("F-Jugend: …"). For a series appointment `scope` applies: `THIS` changes this occurrence —
   opponent, home/away, competition and announcement belong to the whole series, though: a changed
   value is rejected with `THIS` (422 `TERMIN_SERIES_FIELD_NEEDS_FOLLOWING`), the same value passes; `FOLLOWING` ends the series before this occurrence and starts a new one from here, the
   following appointments get new ids. Times are ISO timestamps with a time zone, for example
   `2026-09-12T15:00:00+02:00` for 3 pm Central European Summer Time. The running season is shown by
   `cai.teams.06.season_list` (status `AKTIV`); its `id` is the `team_season_id`.

```bash
comvenio action call cai.teams.06.season_list --input '{"team_id":"<team-id>"}' --json

comvenio action call cai.teams.12.roster_add \
  --input '{"team_season_id":"<season-id>","member_id":"<member-id>","role":"CAPTAIN","jersey_number":7}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json

comvenio action call cai.teams.07.season_create \
  --input '{"team_id":"<team-id>","season":{"name":"Season 2026/27","starts_on":"2026-08-01","ends_on":"2027-06-30"}}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json

comvenio action call cai.teams.31.termin_create \
  --input '{"team_season_id":"<season-id>","termin":{"kind":"MATCH","opponent":"SV Example","home_state":"HOME","start_time":"2026-09-12T15:00:00+02:00"}}' --json

comvenio action call cai.teams.32.termin_update \
  --input '{"team_season_id":"<season-id>","event_id":"<termin-id>","termin":{"location":"Sportplatz Motzing"}}' --json
```

## Examples

Create and update a member:

```bash
comvenio action call cai.member.01.list --input '{"limit":20,"offset":0}' --json
comvenio action call cai.member.03.add \
  --input '{"member":{"first_name":"Max","last_name":"Muster","email":"max@example.org"}}' --json
comvenio action call cai.member.04.update \
  --input '{"member_id":"<member-id>","changes":{"phone_number":"+49 123 456789"}}' --json
```

Create a family:

```bash
comvenio action call cai.member.09.family_add \
  --input '{"family":{"name":"Muster family","notes":"Family fee","responsible_member_id":"<member-id>"}}' --json
```

Create a membership status:

```bash
comvenio action call cai.member.14.status_add \
  --input '{"status":{"name":"Active","description":"Active club member","is_discount_eligible":false,"priority":100}}' --json
```

Create a membership period:

```bash
comvenio action call cai.member.19.period_add \
  --input '{"period":{"member_id":"<member-id>","joined_at":"2020-01-01","note":"Rejoined"}}' --json
```

Create a team and maintain its squad and a resource priority:

```bash
comvenio action call cai.team.03.create \
  --input '{"team":{"department_id":"<department-id>","name":"Darts 1","sport_type":"OTHER","gender":"MIXED","season":"2026/27","required_resource_count":2,"buffer_before_minutes":30,"buffer_after_minutes":15}}' --json

comvenio action call cai.team.06.member_list_add_update_remove \
  --input '{"operation":"add","team_id":"<team-id>","member_id":"<member-id>","role":"PLAYER"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json

comvenio action call cai.team.07.resource_list_add_update_remove \
  --input '{"operation":"add","team_id":"<team-id>","object_id":"<object-id>","priority":1,"booking_duration_minutes":120,"notes":"Tuesday training"}' --json
comvenio action confirm --preview-id <preview-id> --confirmation-token=<token> \
  --idempotency-key <key> --json
```

## Commands and actions

<!-- gen:docs befehle -->

**member**

- `cai.member.01.list` — list (read) · Scopes: `member.read.basic`
- `cai.member.02.show` — show (read) · Scopes: `member.read.details`
- `cai.member.03.add` — add (change) · Scopes: `admin.write`
- `cai.member.04.update` — update (change) · Scopes: `admin.write`
- `cai.member.05.remove` — remove (change with confirmation) · Scopes: `admin.write`
- `cai.member.06.import` — import (change with confirmation) · Scopes: `member.read.details`, `admin.write`
- `cai.member.07.family_list` — family-list (read) · Scopes: `member.read.details`
- `cai.member.08.family_show` — family-show (read) · Scopes: `member.read.details`
- `cai.member.09.family_add` — family-add (change) · Scopes: `admin.write`
- `cai.member.10.family_update` — family-update (change) · Scopes: `admin.write`
- `cai.member.11.family_delete` — family-delete (change with confirmation) · Scopes: `admin.write`
- `cai.member.12.status_list` — status-list (read) · Scopes: `member.read.basic`
- `cai.member.13.status_show` — status-show (read) · Scopes: `member.read.details`
- `cai.member.14.status_add` — status-add (change) · Scopes: `admin.write`
- `cai.member.15.status_update` — status-update (change) · Scopes: `admin.write`
- `cai.member.16.status_delete` — status-delete (change with confirmation) · Scopes: `admin.write`
- `cai.member.17.period_list` — period-list (read) · Scopes: `member.read.basic`
- `cai.member.18.period_show` — period-show (read) · Scopes: `member.read.details`
- `cai.member.19.period_add` — period-add (change) · Scopes: `admin.write`
- `cai.member.20.period_update` — period-update (change) · Scopes: `admin.write`
- `cai.member.21.period_delete` — period-delete (change with confirmation) · Scopes: `admin.write`
- `cai.member.22.honor_chain_list` — honor-chain-list (read) · Scopes: `member.read.basic`
- `cai.member.23.honor_chain_show` — honor-chain-show (read) · Scopes: `member.read.basic`
- `cai.member.24.honor_chain_create` — honor-chain-create (change) · Scopes: `admin.write`
- `cai.member.25.honor_chain_update` — honor-chain-update (change) · Scopes: `admin.write`
- `cai.member.26.honor_chain_delete` — honor-chain-delete (change with confirmation) · Scopes: `admin.write`
- `cai.member.27.honor_rule_list` — honor-rule-list (read) · Scopes: `member.read.basic`
- `cai.member.28.honor_rule_create` — honor-rule-create (change) · Scopes: `admin.write`
- `cai.member.29.honor_rule_update` — honor-rule-update (change) · Scopes: `admin.write`
- `cai.member.30.honor_rule_delete` — honor-rule-delete (change with confirmation) · Scopes: `admin.write`
- `cai.member.31.honor_list` — honor-list (read) · Scopes: `member.read.details`
- `cai.member.32.honor_awarded` — honor-awarded (read) · Scopes: `member.read.details`
- `cai.member.33.honor_show` — honor-show (read) · Scopes: `member.read.details`
- `cai.member.34.honor_create` — honor-create (change with confirmation) · Scopes: `member.read.details`, `admin.write`
- `cai.member.35.honor_update` — honor-update (change) · Scopes: `member.read.details`, `admin.write`
- `cai.member.36.honor_delete` — honor-delete (change with confirmation) · Scopes: `member.read.details`, `admin.write`
- `cai.member.37.honor_mark` — honor-mark (change with confirmation) · Scopes: `member.read.details`, `admin.write`
- `cai.member.38.honor_due` — honor-due (read) · Scopes: `member.read.details`
- `cai.member.39.honor_create_from_due` — honor-create-from-due (change with confirmation) · Scopes: `member.read.details`, `admin.write`
- `cai.member.40.honor_planning_list` — honor-planning-list (read) · Scopes: `member.read.details`
- `cai.member.41.honor_planning_show` — honor-planning-show (read) · Scopes: `member.read.details`
- `cai.member.42.honor_planning_create` — honor-planning-create (change) · Scopes: `member.read.details`, `admin.write`
- `cai.member.43.honor_planning_update` — honor-planning-update (change) · Scopes: `member.read.details`, `admin.write`
- `cai.member.44.honor_planning_delete` — honor-planning-delete (change with confirmation) · Scopes: `member.read.details`, `admin.write`
- `cai.member.45.honor_certificate_start` — honor-certificate-start (change with confirmation) · Scopes: `member.read.details`, `admin.write`
- `cai.member.46.honor_invitation_start` — honor-invitation-start (change with confirmation) · Scopes: `member.read.details`, `admin.write`
- `cai.member.47.honor_document_delete` — honor-document-delete (change with confirmation) · Scopes: `member.read.details`, `admin.write`
- `cai.member.48.group_list` — group-list (read) · Scopes: `club.read`
- `cai.member.49.group_show` — group-show (read) · Scopes: `club.read`
- `cai.member.50.group_members` — group-members (read) · Scopes: `member.read.basic`
- `cai.member.51.group_create` — group-create (change) · Scopes: `club.write`
- `cai.member.52.group_update` — group-update (change) · Scopes: `club.write`
- `cai.member.53.group_delete` — group-delete (change with confirmation) · Scopes: `club.write`
- `cai.member.54.group_invite` — group-invite (change) · Scopes: `member.read.basic`, `club.write`
- `cai.member.55.group_invite_accept` — group-invite-accept (change) · Scopes: `club.write`
- `cai.member.56.group_invite_decline` — group-invite-decline (change with confirmation) · Scopes: `club.write`
- `cai.member.57.group_leave` — group-leave (change with confirmation) · Scopes: `club.write`
- `cai.member.58.group_member_remove` — group-member-remove (change with confirmation) · Scopes: `member.read.basic`, `club.write`
- `cai.member.59.group_admin_grant` — group-admin-grant (change) · Scopes: `member.read.basic`, `club.write`
- `cai.member.60.group_admin_revoke` — group-admin-revoke (change) · Scopes: `member.read.basic`, `club.write`
- `cai.member.61.distribution_list` — distribution-list (read) · Scopes: `club.read`
- `cai.member.62.distribution_add` — distribution-add (change with confirmation) · Scopes: `member.read.basic`, `club.write`
- `cai.member.63.distribution_remove` — distribution-remove (change with confirmation) · Scopes: `member.read.basic`, `club.write`
- `cai.member.64.position_assignment_list` — position-assignment-list (read) · Scopes: `member.read.basic`
- `cai.member.65.position_assign` — position-assign (change with confirmation) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.66.position_assignment_update` — position-assignment-update (change) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.67.position_assignment_end` — position-assignment-end (change with confirmation) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.68.position_assignment_delete` — position-assignment-delete (change with confirmation) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.69.department_assignment_list` — department-assignment-list (read) · Scopes: `member.read.basic`
- `cai.member.70.department_assign` — department-assign (change with confirmation) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.71.department_unassign` — department-unassign (change with confirmation) · Scopes: `member.read.basic`, `admin.write`
- `cai.member.72.department_members` — department-members (read) · Scopes: `member.read.basic`
- `cai.member.73.birthday_list` — birthday-list (read) · Scopes: `member.read.basic`
- `cai.member.74.member_statistics` — member-statistics (read) · Scopes: `member.read.basic`
- `cai.member.75.duplicate_candidates` — duplicate-candidates (read) · Scopes: `member.read.details`
- `cai.member.76.duplicate_merge` — duplicate-merge (change with confirmation) · Scopes: `member.read.details`, `admin.write`
- `cai.member.77.import_check` — import-check (read) · Scopes: `member.read.details`
- Fields and values: `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"member"}'` (the sign-in sets `club_id` — never in `--input`)

**team**

- `cai.team.01.list` — list (read) · Scopes: `club.read`
- `cai.team.02.show` — show (read) · Scopes: `club.read`
- `cai.team.03.create` — create (change with confirmation) · Scopes: `club.write`
- `cai.team.04.update` — update (change with confirmation) · Scopes: `club.write`
- `cai.team.05.delete` — delete (change with confirmation) · Scopes: `admin.write`
- `cai.team.06.member_list_add_update_remove` — member list|add|update|remove (change with confirmation) · Scopes: `admin.write`
- `cai.team.07.resource_list_add_update_remove` — resource list|add|update|remove (change with confirmation) · Scopes: `admin.write`
- `cai.teams.01.list` — list (read) · Scopes: `club.read`
- `cai.teams.02.show` — show (read) · Scopes: `club.read`
- `cai.teams.03.create` — create (change with confirmation) · Scopes: `club.write`
- `cai.teams.04.update` — update (change with confirmation) · Scopes: `club.write`
- `cai.teams.05.archive` — archive (change with confirmation) · Scopes: `club.write`
- `cai.teams.06.season_list` — season list (read) · Scopes: `club.read`
- `cai.teams.07.season_create` — season create (change with confirmation) · Scopes: `club.write`
- `cai.teams.08.season_correct` — season update (change with confirmation) · Scopes: `club.write`
- `cai.teams.09.season_activate` — season activate (change with confirmation) · Scopes: `club.write`
- `cai.teams.10.season_complete` — season complete (change with confirmation) · Scopes: `club.write`
- `cai.teams.11.roster_list` — roster show (read) · Scopes: `club.read`
- `cai.teams.12.roster_add` — roster add (change with confirmation) · Scopes: `club.write`
- `cai.teams.13.roster_update` — roster update (change with confirmation) · Scopes: `club.write`
- `cai.teams.14.roster_remove` — roster remove (change with confirmation) · Scopes: `club.write`
- `cai.teams.15.roster_carry_over_preview` — roster carry-over --preview (read) · Scopes: `club.read`
- `cai.teams.16.roster_carry_over` — roster carry-over (change with confirmation) · Scopes: `club.write`
- `cai.teams.17.competition_list` — competition list (read) · Scopes: `club.read`
- `cai.teams.18.competition_create` — competition create (change with confirmation) · Scopes: `admin.write`
- `cai.teams.19.competition_update` — competition update (change with confirmation) · Scopes: `admin.write`
- `cai.teams.20.competition_delete` — competition delete (change with confirmation) · Scopes: `admin.write`
- `cai.teams.21.ical_list` — ical list (read) · Scopes: `club.read`
- `cai.teams.22.ical_create` — ical create (change with confirmation) · Scopes: `admin.write`
- `cai.teams.23.ical_preview` — ical preview (change) · Scopes: `admin.write`
- `cai.teams.24.ical_activate` — ical activate (change with confirmation) · Scopes: `admin.write`
- `cai.teams.25.ical_deactivate` — ical deactivate (change with confirmation) · Scopes: `admin.write`
- `cai.teams.26.sync_now` — sync now (change with confirmation) · Scopes: `admin.write`
- `cai.teams.27.sync_runs` — sync runs (read) · Scopes: `club.read`
- `cai.teams.28.clarification_list` — sync clarifications (read) · Scopes: `club.read`
- `cai.teams.29.clarification_resolve` — sync resolve (change with confirmation) · Scopes: `admin.write`
- `cai.teams.30.termin_list` — termin list (read) · Scopes: `club.read`
- `cai.teams.31.termin_create` — termin create (change with confirmation) · Scopes: `club.write`
- `cai.teams.32.termin_update` — termin update (change with confirmation) · Scopes: `club.write`
- `cai.teams.33.sync_duplicates` — sync duplicates (read) · Scopes: `club.read`
- `cai.teams.34.sync_duplicates_cleanup` — sync duplicates remove (change with confirmation) · Scopes: `admin.write`
- Fields and values: `comvenio action call cai.schema.02.show_domain_schema --input '{"domain":"team"}'` (the sign-in sets `club_id` — never in `--input`)
<!-- /gen:docs -->

## Errors

- `PERMISSION_DENIED` — the club role does not allow creating, updating or deleting members, families,
  teams or squad entries, even though the sign-in carries the required scopes. See
  `comvenio help fehler PERMISSION_DENIED`.
- `VALIDATION_FAILED` — a field in the input is missing, not allowed or has the wrong format, for
  example when creating a member, family or team. See `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND` — the given member, family, team or squad ID does not belong to a visible entry in the
  connected club. See `comvenio help fehler NOT_FOUND`.
- `CONFLICT` — a member is already assigned to the same team, or a change contradicts the current
  state. See `comvenio help fehler CONFLICT`.
- `SCOPE_REQUIRED` — the sign-in was granted without the scope required for a write action. See
  `comvenio help fehler SCOPE_REQUIRED`.
- `OUTCOME_UNKNOWN` — a critical action (delete, squad or resource-priority changes) was not clearly
  confirmed after `action confirm`; check the current state with a read before retrying. See
  `comvenio help fehler OUTCOME_UNKNOWN`.
- `USAGE_ERROR` — a command the CLI no longer has; find the matching action with
  `comvenio action list`. See `comvenio help fehler USAGE_ERROR`.
