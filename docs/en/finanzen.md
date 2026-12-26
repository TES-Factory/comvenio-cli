---
id: finanzen
kategorie: thema
domaenen: [finance]
stichwoerter: [finance, accounting, annual plan, budget position, entry, cents, tax profile, vat, tax values, payment day]
---

# Club accounting

## Purpose

The finance commands cover the club's accounting: the annual plan, the budget positions under it
and the entries booked against those positions — so a club's income and expenses for a year can be
planned, recorded and reported on.

## Requirements and permissions

Sign in with `comvenio login`; which actions your club has enabled and which scopes they need is
shown by `comvenio action list --json`. For agents, `--json` is the binding output form.

- The club comes from the sign-in; `--club <club-id>` is only a check and stops when it is not
  the club of the sign-in.

> **Not to be confused with:** `cai.booking.*` is room booking, `cai.sponsor.*` is the local
> sponsor. Neither has anything to do with accounting.

## Workflows

### Managing the annual plan

1. List plans: `comvenio finance plan-list` (action: `cai.finance.01.plan_list`).
2. View a single plan: `comvenio finance plan-show --year <year>` (action:
   `cai.finance.02.plan_show`).
3. Create a plan: `comvenio finance plan-create --year <year> --capital <cents> --notes "<text>"`
   (action: `cai.finance.03.plan_create`).
4. Update a plan: `comvenio finance plan-update --year <year> --capital <cents>` (action:
   `cai.finance.04.plan_update`).
5. Close a year: `comvenio finance plan-close --year <year>` (action:
   `cai.finance.05.plan_close`); add `--force` for open positions. After that, the service rejects
   changes to positions and entries — including reversing an automatic entry.
6. Reopen a closed year: only through Comvenio support. Reopening requires a platform role;
   `comvenio finance plan-reopen` therefore stops with `USAGE_ERROR`, and there is no action for it.
   Open a support ticket in the club (**My area** → **Support**) with the year and a reason.
7. Copy a plan into a new year: `comvenio finance plan-copy <source-year> --year <target-year>`
   (action: `cai.finance.07.plan_copy`). Recurring positions are carried over automatically;
   one-off ones only with `--include-non-recurring` or via a selection in `--positions`. Positions
   whose event does not exist in the target year are reported under `unlinked_positions` — those
   still need linking.

`--year <year>` is required for `plan-show`, `plan-create`, `plan-update`, `plan-close` and
`plan-copy`, for `position-list`/`position-create` and for `summary` — there is no default.
`plan-list` shows all years and needs none. `[id]` means the position or entry ID depending on the
action, and for `plan-copy` it is the **source year**.

### Managing budget positions

1. List positions: `comvenio finance position-list --year <year>`, optionally filtered with
   `--department <department-id>` (action: `cai.finance.08.position_list`).
2. Create a position: `comvenio finance position-create --year <year> --name <name> --category
   <category> --expense <cents>` (action: `cai.finance.09.position_create`).
3. View a single position: `comvenio finance position-show <position-id>` (action:
   `cai.finance.10.position_show`).
4. Update a position: `comvenio finance position-update <position-id> --expense <cents>` (action:
   `cai.finance.11.position_update`).
5. Delete a position: `comvenio finance position-delete <position-id>` (action:
   `cai.finance.12.position_delete`).
6. Adopt the purchasing estimate as the planned value: `comvenio finance position-import-shopping
   <position-id>` (action: `cai.finance.13.position_import_shopping`); without `--overwrite` an
   already set planned value stays as is, and the response states under `applied` and `reason`
   whether it was adopted.

For the rarer fields (`position_number`, `context_type`, `context_id`, `parent_position_id`,
`recurring`, prior-year values), use a JSON file: `--file <payload.json>`; individual options
override individual fields from the file.

### Viewing the summary

1. Per plan: `comvenio finance summary --year <year>` (action: `cai.finance.14.summary`,
   sub-operation `total`).
2. Per department (a different endpoint, not a filter): `comvenio finance summary --year <year>
   --department <department-id>` (sub-operation `by_department`).

### Managing entries

1. List a position's entries: `comvenio finance entry-list <position-id>`, optionally filtered
   with `--source-type <source>` (entered by hand, from purchasing, from sponsoring) (action:
   `cai.finance.15.entry_list`).
2. Create an entry: `comvenio finance entry-create <position-id> --description "<text>" --expense
   <cents> --date <date>` or `--revenue <cents>` instead of `--expense` (action:
   `cai.finance.16.entry_create`). An entry is income or expense — never both, never neither, and
   the amount is greater than zero; this is checked before the network call.
3. View a single entry: `comvenio finance entry-show <entry-id>` (action:
   `cai.finance.17.entry_show`).
4. Update an entry: `comvenio finance entry-update <entry-id> --expense <cents>` (action:
   `cai.finance.18.entry_update`).
5. Approve an entry: `comvenio finance entry-approve <entry-id>`, optionally with `--notes
   "<text>"` (action: `cai.finance.20.entry_approve`).
6. Delete an entry: `comvenio finance entry-delete <entry-id>` (action:
   `cai.finance.19.entry_delete`).
7. Attach a receipt to an entry: `comvenio action call cai.finance.41.receipt_upload --file
   <receipt.pdf> --input '{"entry_id":"<entry-id>"}'` (action: `cai.finance.41.receipt_upload`).
   PDF, JPEG, PNG and WebP up to 20 MB are accepted. The CLI uploads the file, a background job
   stores it as a receipt of the entry's annual plan and attaches it; the answer names the entry
   and the file. The entry itself does not change, and this also works on an approved or locked
   entry. An attached receipt is never replaced: if the entry already has one, or it is a
   reversal, the CLI refuses before the upload. You need the right "manage finances" and the
   scopes `finance.write`, `files.write` and `files.import`.
8. Receipt already when creating an entry: first upload the receipt for the position,
   `comvenio action call cai.finance.41.receipt_upload --file <receipt.pdf> --input
   '{"position_id":"<position-id>"}'`. The receipt is stored as a receipt of the position's
   annual plan and attached to nothing; the answer names the file id and the next step. Then
   create the entry with `cai.finance.25.entry_correction`: `operation: "entry_create"`, the
   same `position_id`, in `data` `receipt_file_id` = file id (without own-receipt reason) and
   `money_account_id` where the club requires a money account. Give exactly one of `entry_id`
   and `position_id`. This way needs a CLI whose build contains commit `6942324`
   (`comvenio --version` shows `0.1.0+<date>.<commit>`); older versions report no file id after
   the upload.

**Amounts are cents, always whole numbers.** €45.50 is `4550`. Writing `45.50` means euros — the
CLI rejects that instead of silently creating a 45-cent entry.

### Approving and paying out members' expense claims

When a member submits an expense claim, it arrives as a receipt in the receipt inbox. All three
steps belong to `cai.finance.25.entry_correction`, need the club-wide right "manage finances" and
apply to the whole club (no `--department`).

1. Find the receipt and the claim: `comvenio finance beleg-liste`, then `comvenio finance beleg-show
   <receipt-id>`. The answer names the claim with its id and the member (`member_id`) under `claim`.
   `has_bank_details` says whether bank details are stored; only the Comvenio app shows the IBAN itself.
   Without `--status` the list shows only receipts nobody has decided on yet; approved claims that
   still wait for their money are shown by `comvenio finance beleg-liste --status APPROVED`.
2. Analyze a receipt again when the first analysis gave nothing useful: `comvenio finance run entry
   receipt_analyze --input '{"scan_id": "…"}'`. The AI reads the file again in the background;
   nothing is booked. The receipt is `PROCESSING` first, then `PENDING_REVIEW` or `ANALYSIS_FAILED`;
   `beleg-show` shows the state. A receipt can be analyzed three times at most, the first analysis
   at the upload included.
3. Approve the claim: `comvenio finance run entry receipt_approve_claim --input '{"scan_id": "…",
   "amount_cents": 4550, "position_id": "…"}'`. Instead of `position_id`,
   `"create_event_position": true` takes the main position of the receipt's event; if it is missing,
   the service creates it. Approving less than claimed needs a reason in `note` (10 to 500
   characters); the member reads it, and the preview shows it word for word. `description` replaces the
   title of the claim. The journal gets no entry yet. If the receipt file already lies in a budget plan
   for good, a submitted claim cannot be approved any more; then assign it with `receipt_attach` to an
   expense of exactly its amount. The same call corrects an approved claim as long as it is not paid out: the preview
   names the previous and the new amount. If the amount changes, the member gets a notice with both
   amounts; without a new `note` the previous reason is dropped. Less than what is booked already
   cannot be approved; exactly that amount settles the claim.
4. Pay out the claim: `comvenio finance run entry expense_claim_settle --input '{"claim_id": "…",
   "settlement_method": "CASH"}'`. `settlement_method` is `CASH` (cash box), `TRANSFER` (bank
   account, only with stored bank details) or `OTHER` (with `money_account_id`). Without
   `money_account_id` only an own money account of the department the position belongs to counts:
   for `TRANSFER` its default account, for `CASH` its only cash box. If that is not unambiguous, the
   connector asks for `money_account_id`; it never takes the account of another department by itself.
   Without `settled_on` today counts, without `budget_position_id` the position of step 3. `note`
   becomes the note of the entry; the preview shows it word for word.
   The open amount is paid out: the approved one less the entries that belong to this claim already.
   The preview names them. If the open amount cannot be read or nothing is open
   (`claim_nothing_open`), there is no confirmation.
5. Steps 3 and 4 are critical: `finance run` ends with the preview. It names the claim, the amount
   and the position, for the payout also the money account and the day, and what happens in the
   journal. Only `comvenio action confirm …` carries the step out. Before that the connector reads
   the state again; if it changed, the confirmation ends with `CONFLICT` and a new preview is needed.
   If it is the own claim of the signed-in person, the preview says so (in German); they may decide on it
   all the same.

**A payout got stuck (`receipt_action_pending`).** `beleg-show` shows it with its input under
`pending_action`. Repeat step 4 with exactly this input after about five minutes, on a later day too: give
the same day (`settled_on`) and the same money account (`money_account_id`) explicitly and leave the rest
unchanged.

**Maybe paid already (`claim_maybe_paid`).** If a payout of the claim was reversed and since then the
journal of the department holds an expense that belongs to no claim, the service does not book. The
message names every one of these entries with its number, day, amount and `entry_id`, even if its amount
or text does not fit. Whether the money has been paid is answered by a person, never by an assistant:

- **Yes, paid:** attach the receipt to that entry: `comvenio finance run entry receipt_attach --input
  '{"scan_id": "…", "data": {"entry_id": "…"}}'`. The entry then pays the claim, as a whole or in
  part: the preview names its amount and what stays open. No payout follows for this amount, so the
  command ends with the preview; only `comvenio action confirm …` attaches the receipt. If the entry
  has a receipt of its own or lies in another budget plan, only the claim is linked to it; the entry
  stays as it is. If the receipt of the claim is still in the receipt inbox, it moves into the budget
  plan of the entry and stays there. If the entry is assigned to the claim already, the message says so
  (`entry_pays_claim_already`) and there is nothing to do. A transfer between accounts or departments
  and a corrected opening balance pay no claim (`entry_no_payout`). A receipt of the club that is no
  expense claim is attached right away as before. "Nicht anhängbar" (not attachable) in the message means: the entry is higher
  than the open amount or is not booked on a cash box or a bank account.
- **No, something else:** repeat step 4 with `"not_paid_by": ["<entry-id>"]` (1000 at most). The
  preview asks the question once more and names every entry with its number, day and amount; only the
  confirmation books. If not all of them fit into the sentence, it gives their number and total in the
  CLI, and each single one stands in the output in `preview_effects` under `not_paid_by`. An AI assistant
  shows only the sentence: there is no confirmation there then, and the question is answered in the
  Comvenio app (Finanzen, "Belege", area "Offene Erstattungen"). If not every entry fits into the message,
  the next attempt names the rest; for that, give all entries named so far in `not_paid_by`.

**Comvenio pays nothing out.** The payout is only recorded: the club hands over or transfers the
money itself. The journal gets an expense with its own number that waits for its approval
(`comvenio finance entry-approve <entry-id>`). The receipt then belongs to this entry, and the claim
is settled. If the entry is reversed, the claim is open again: it can be paid out anew; if the amount
was wrong, correct it with `receipt_approve_claim` first.

**The receipt of a claim on another entry.** Every expense with the receipt of a claim counts as its
payout and cannot be higher than what is still open. This holds for booking by hand (`entry-create`,
`entry_create`), for unplanned booking (`entry_create_unplanned`), when an existing entry gets the
receipt (`entry-update`, `receipt`), and for a loan instalment (`instalment_book`, interest and principal
together). Otherwise the service refuses with `claim_receipt_overbooked` and books nothing. A different
expense needs its own receipt. As long as the claim is open its receipt lies in the receipt inbox; these
ways then end with `receipt_scan_open`, and `expense_claim_settle` or `receipt_attach` assigns it. A
rejected receipt gives the same answer: it cannot be assigned any more, upload the file again. Only
after the reversal of an entry with this receipt the claim can also be booked anew by hand
(`entry-create`, `entry_create`), at most with what is open (`amount_mismatch`).

**Correcting a claim that is paid out.** Its approved amount stays fixed while the payout is booked,
and the entry cannot be raised above the open amount (`amount_mismatch`). The way: reverse the entry
with `reverse`, correct the amount with `receipt_approve_claim`, pay it out again with
`expense_claim_settle`. If the entry is made smaller, the rest is open again. If the service
refuses, the message names the reason and what to do (in German).

### Managing the tax profile

The tax profile states how the club is set up for tax, per calendar year. A year without its own
profile takes over the latest earlier one.

1. View the profiles: `comvenio finance run tax-profile list` (action: `cai.finance.42.tax_profile`,
   operation `list`).
2. View the profile of a year: `comvenio finance run tax-profile show --input '{"year": 2026}'`
   (operation `show`). `stored: false` means: taken over from the year `source_year`; `year` is
   always the year asked for. If there is neither an own nor an earlier profile, the command ends
   with `NOT_FOUND` and the reason `tax_profile_missing`.
3. Create or change the profile: `comvenio finance run tax-profile set --input @tax-profile.json`
   (operation `set`). The file names the required fields and whatever should change:

   ```json
   { "year": 2026, "legal_form": "EV", "nonprofit": true, "vat_regime": "REGULAR",
     "input_tax": "PARTIAL", "input_tax_share_bp": 2500, "filing_period": "QUARTER",
     "profit_method": "EUER" }
   ```

   Required are `legal_form`, `nonprofit`, `vat_regime`, `input_tax`, `filing_period` and
   `profit_method` (only `EUER` today). Shares are basis points, 2500 is 25 %. An optional field
   left out (`tax_number`, `vat_id`, `input_tax_share_bp`, `small_business_opt_out_since`) keeps
   the value stored for this year; the answer names them under `kept_from_stored`. Only an
   explicit `null` clears a field, for example `"tax_number": null`. If a stored value no longer
   fits the change, `set` refuses instead of clearing it silently: a share when moving away from
   `PARTIAL` (`tax_profile_share_invalid`), a waiver year when moving away from `REGULAR`
   (`tax_profile_opt_out_invalid`). Then set the field to `null` explicitly. If the year has no
   profile of its own yet, fields left out stay empty, even when an earlier year holds them: the
   answer then names them under `not_carried_over` with the year they come from. To take them
   over, write them into the file from the original documents (the tax office's notice, the
   confirmation of the Federal Central Tax Office), not from the display: the answer shows only
   shortened values. `set` refuses a value in that shortened form (starting with `...`, also after
   blanks) and an empty one (`tax_profile_tax_number_invalid`, `tax_profile_vat_id_invalid`), and a waiver year
   before 1900 (`tax_profile_opt_out_invalid`). If the stored profile of the year cannot be read
   or taken over before writing, `set` writes nothing and ends with `CONFLICT`
   (`tax_profile_read_failed` or `tax_profile_stored_invalid`); the message adds “Nothing was
   written.” If the service wrote but its answer
   was unreadable, `set` reports an unknown outcome; the same call does not write again. Call
   `show` first, then decide. `set` writes only onto the state it read: if someone else changed
   the profile or a statement with effect on the year meanwhile, it ends with `CONFLICT`
   (`tax_profile_revision_mismatch`) and nothing is written; call `show` and decide again. If the
   service delivers no valid version mark for the profile, `set` writes nothing either
   (`tax_profile_mark_missing`).
4. Recalculate the VAT: `comvenio finance run tax-profile recalculate --input '{"year": 2026}'`
   (operation `recalculate`). `set` does not recalculate by itself; its answer then carries the
   warning `recalculate_needed`. Recalculating is a critical step with preview and confirmation.
   The preview names the year, the profile that applies and its year of origin, the taxation and
   the input tax deduction with its share. It also says: locked entries are skipped, the gross
   amounts never change, and a reversal follows its entry, even when it is booked in another
   year. The service counts beforehand and exactly, without changing anything: the preview names
   how many entries are recalculated, how many stay unchanged, how many are locked and how many
   reversals in other years follow. Unlike other critical
   steps, the command does not confirm this preview itself: it ends with the preview and names
   under `next_step` the command `comvenio action confirm …` that confirms it. If the profile or
   entries of the year change between preview and confirmation, the confirmation ends with
   `CONFLICT` (from the service `tax_profile_revision_mismatch` or
   `tax_recalculate_preview_stale`) and nothing is recalculated; create a new preview then. The
   answer counts `recalculated`, `unchanged` and `locked_skipped`.
5. View the tax values: `comvenio finance run tax-values list --input '{"on": "2026-07-01"}'`
   (action: `cai.finance.43.tax_values`): VAT rates, limits and allowances valid on that day, with
   validity and legal source; without `on` all rows. The values are law, not data of the club:
   you need a sign-in with a club (`comvenio login`), but no finance right, and the finance data
   are not unlocked for it.
6. Set the VAT of an entry: `comvenio finance run entry entry_vat --input
   '{"entry_id": "…", "vat_treatment": "TAXABLE", "vat_rate_bp": 1900, "reason": "Added later"}'`
   (action: `cai.finance.25.entry_correction`, operation `entry_vat`). `vat_treatment` is
   `NOT_TAXABLE`, `EXEMPT`, `TAXABLE` or `null` (no statement). `vat_rate_bp` is the rate in basis
   points, 1900 is 19 %. Both fields always belong in the input, `null` included: the command
   replaces the whole statement. It works while the entry is open and the budget is active
   (otherwise `entry_locked` or `plan_read_only`). A reversal follows its entry
   (`entry_reversal_fixed`).
7. Set the default of a budget position: `comvenio finance run entry vat_default --input
   '{"position_id": "…", "vat_treatment": "EXEMPT", "vat_rate_bp": null, "input_tax_share_bp": null}'`
   (operation `vat_default`). It applies to new entries without their own statement; existing ones
   do not change. `input_tax_share_bp: null` means the input tax share of the tax profile. After
   the budget is closed it is refused (`plan_closed`, `plan_audited`).

The values of the profile:

| Field | Values |
|---|---|
| `legal_form` | `EV`, `NEV`, `GMBH`, `GGMBH`, `UG`, `AG`, `EINZELUNTERNEHMEN`, `GBR`, `STIFTUNG`, `KDOER`, `SONSTIGE` |
| `vat_regime` | `REGULAR` (standard taxation), `SMALL_BUSINESS` (small business, § 19 UStG), `EXEMPT_ONLY` (only exempt or non-taxable sales) |
| `input_tax` | `FULL`, `NONE`, `PARTIAL` (then `input_tax_share_bp` 1–9999) |
| `filing_period` | `MONTH`, `QUARTER`, `YEAR` |
| `small_business_opt_out_since` | year of the waiver of § 19 UStG, only with `REGULAR` |
| `tax_number`, `vat_id` | tax number (up to 32 characters) and VAT id (two letters, then 2–12 letters or digits) |

`list`, `show` and `set` show the tax number and the VAT id only shortened: `...` and the last four
characters, with four characters or fewer only `...`. The service stores them in full.

Reading needs "view finances", writing and recalculating "manage finances". The profile belongs
to the whole club; it is not offered in a sign-in for a department, and the CLI refuses a
`department_id` in the input as well as the option `--department`. The warning `small_business_option_binding` means: the return to the
small business rule comes less than five years after the waiver; the profile is stored anyway.
Since 1 January 2025 the binding is in § 19 (3) sentence 3 UStG; for years up to 2024 it is in
§ 19 (2) UStG as in force until 31 December 2024.

### Checking the payment day of reversals (probe)

Besides its booking day an entry carries the day the money moved (payment day). A new reversal
takes over the payment day of its entry. Older reversals still carry their own booking day. The
probe shows what would change for them and changes nothing itself.

1. Read the probe: `comvenio finance run payment-date-probe report --input '{"only_changed": true, "limit": 200}'`
   (action: `cai.finance.45.payment_date_probe`, operation `report`). Every field is optional:
   `money_account_id` or `plan_id` narrow it to one money account or one plan; `only_changed`
   (default `true`) shows only pairs whose day would change, and always those whose entry is
   missing; `limit` (1–500, default 200) and `after_reversal_entry_id` page through.
2. For each pair of entry and reversal the answer names the old and the new day, the amount,
   whether one of them is locked, the days on which the account's end-of-day balance would change
   (`balance_days`), the cash reports touched with their effect (`TOTALS`, `OPENING`, `CLOSING`)
   and the plans whose carry-over would change (`carry_over_plan_ids`). If the reversal's entry is
   missing, `original_missing: true` stands with the reason (`NOT_FOUND` or `DELETED`); there is
   no new day then.
3. `sums` counts over all pairs of the selection, not only the page. If there are more pages,
   `next_after_reversal_entry_id` holds the value of `after_reversal_entry_id` for the next one.

The probe needs "manage finances"; "view finances" is not enough, because it reads every account
and plan of the club. It belongs to the whole club: it is not offered in a sign-in for a
department, and the CLI refuses `--department`. An unknown or foreign account or plan ends with
`VALIDATION_FAILED` and the reason `payment_date_probe_filter_unknown`. More than 50,000 pairs in
the selection end with `payment_date_probe_too_large`; then narrow it by account or plan.

### Payment day, payment-date notes and payment groups

The payment day of an entry is the day the money moved. Without one the service assumes the
booking day (origin `ASSUMED`). Both areas belong to the whole club: they are not offered in a
sign-in for a department, and the CLI refuses `--department`. Reading needs "view finances",
everything else "manage finances".

1. Read the payment day: `comvenio finance run payment-date show --input '{"entry_id": "…"}'`
   (action: `cai.finance.46.payment_date`). The answer names booking and payment day, the origin,
   whether the day is unconfirmed, the payment group (`document_group_id`), reversal links and the
   head of the chain of notes (`head`); no free text, no persons.
2. Set the payment day: `comvenio finance run payment-date set --input '{"entry_id": "…", "payment_date": "2027-01-05"}'`.
   The origin then becomes `ENTERED` — there is no way back. Across the turn of the year the
   service refuses with `payment_date_crosses_year`; then a note is the way.
3. Add a note: `comvenio finance run payment-date note --input '{"entry_id": "…", "kind": "DAY", "payment_date": "2027-01-05", "reason": "…"}'`.
   `kind` is `DAY` (with a day), `CLARIFICATION` (without a day) or `WITHDRAWAL` (without a day,
   with `supersedes_id`). A link is never deleted; it is corrected only by a follow-up link with
   `supersedes_id` = `head.id` from `show`. For a pair of reversal the service writes at both
   entries.
4. Read a payment group: `comvenio finance run document-group show --input '{"group_id": "…"}'`
   (action: `cai.finance.47.document_group`). There is no list of groups; `payment-date show`
   names the group of an entry.
5. Create and change a group: `create` (`money_account_id`, `payment_date`, `entry_ids`), `add`
   and `replace` (`entry_ids`, `confirm_payment_date`), `remove` (`entry_id`), `dissolve`
   (`reason`), `approve` (`note`), `reverse` (`reason`, `booking_date`) and `note` (as above, with
   `supersedes_group_correction_id` = `group_correction_id` from `show`). At most 25 entries per
   call; more in steps with `add`.

Every step except `show` and `remove` is critical: `finance run` ends with the preview and names
the command `comvenio action confirm …` under `next_step`; only the confirmation writes. The
preview names day, origin and head of the chain, or state, account, day, members with amount and
payment, and both sides for a pair of reversal or a reversed group. If the state changes between
preview and confirmation, the confirmation ends with `CONFLICT` and nothing is written; then read
again and create a new preview. A group that does not fit into the preview completely (over 1,000
characters) gets no confirmation. Reasons and approval notes stay in the club: no names of third
parties, no health or account data.

**A note into a closed year** (contract finanz-fluss v1.4). If a note (`payment-date note`,
`document-group note`) moves money into a closed year, out of it or within it, the service asks
for an explicit confirmation. The preview asks the service's check route (it writes nothing) and
puts one hint per touched year in front, e.g. "Achtung: Der Vermerk verschiebt 10,00 € (Bankkonto
IBAN-Ende 2051) in das geprüfte Jahr 2022 (abgeschlossen am 21.12.2026, 2 von 2
Prüfbestätigungen)." The closing record and stored exports stay unchanged. If the note moves money
into or out of the year, live figures and new exports show it as an explained deviation, the
following year as a reconciliation item. If it only moves the day within the year, only the cash
book and the daily balances of that year change; annual totals, end balances and the following
year stay the same. The
touched years are also in the details of the preview (`preview_effects`: `closed_periods`,
`closed_plan_ids`). Only `comvenio action confirm` sends the confirmation
(`confirmed_closed_plan_ids` of the preview); there is no such input field. If the service does
not know the check route yet, the CLI writes no note (`CONFLICT` with
`closed_period_check_missing`). If the touched years change between preview and confirmation,
nothing is written (`CONFLICT` or `closed_period_confirmation_required`); then request a new
preview.

**Receipt, cash box and tax note** (contract finanz-fluss v1.5). A note that moves money into or
out of an **audited** year needs a receipt (`receipt_file_id`, such as the bank statement); a note
within the year needs none. A note must not take the cash book of a closed year to a new or deeper
minus on any day. And it must not contradict an opening balance of the following year that was entered
by hand (finanz-fluss v1.7), for example because the account has no state of its own yet in the closed
year of the payment day, or because that year was entered after the following one. The way leads over that
year and the closed years after it (have them reopened, check the opening balance, record the payment day,
close them again in order). Only Comvenio can reopen a year; ask the support
for it. If an approved cash report prevents the reopening or the new
close, the payment day stays as it is. The preview already reports all three: it offers
no confirmation, sends nothing and names the code (`payment_day_in_closed_period`,
`payment_date_receipt_required` or `cash_negative`) with a sentence. If an allowed
note touches a cash box, the preview says that the daily balances in the cash book of the year
change and no day falls below zero. If it moves money into or out of a closed year, the preview
carries the conditional note on § 153 (1) AO (possibly § 63 (3) AO) in short form; the full
sentence of the finance service is in the details of the preview (`preview_effects`, `tax_note`).
If the service refuses only at the confirmation with one of the three codes, the state changed since
the preview; nothing was written, request a new preview. If the finance service does not know this
check yet, the CLI writes no note that touches a closed year (`CONFLICT`).

**Short form and following year** (contract finanz-fluss v1.6 § 3, § 2.11). The sentence of the
confirmation has at most 1,000 characters. Where the full form is longer (several years or
accounts, a reversal pair, a group), the preview shows the short form: the same hint per year with
every amount, account, year and audit state, short closing sentences and one sentence on the
operation, such as „Vorgang: Vermerk Tag zum 30.12.2022 an Buchung Nr. 101 (Ausgabe 10,00 €);
Einzelheiten in effects.“ A group stands there as a count with its sum; every member with its
number and amount is in the details of the preview (`preview_effects`, contract
finance-payment-notes-cli v1.1). Nothing is ever cut: the preview shows one of both fully built
forms. If the short form does not fit either, there is no confirmation (`CONFLICT`,
`closed_period_hint_too_long`); split the step into smaller ones. If a note also changes the end
balance of a closed following year over its opening, the preview names it („Achtung: Damit ändert
sich die Eröffnung des geprüften Jahres 2023 um -10,00 € (…)“, or „, Eröffnung …“ appended to the
hint of that year); every named year is confirmed.

**Reversal into a closed year** (contract finanz-fluss v1.6 § 2.10, § 4 no. 2, v1.7). A reversal follows
the payment day of the entry. If it thereby changes the end balance of a closed year compared with
its closing, it gets the protection of a note: the preview of `cai.finance.25.entry_correction` (`reverse`),
`cai.finance.24.money_account` (`transfer_reverse`), `cai.finance.27.department_transfer`
(`reverse`) and `cai.finance.47.document_group` (`reverse`) asks the check route of the finance
service, names the year of the payment day („Achtung: Das Storno ändert den Endbestand des geprüften
Jahres 2022 um -10,00 € (…)“) and a following year over its opening („Achtung: Damit ändert sich die
Eröffnung …“); only `comvenio action confirm` sends the confirmed years. This also holds when only a
following year is touched that was closed after a note; the hint then names only the opening. An audited year needs a receipt: the new input field `receipt_file_id` of the four
operations. If the finance service does not know the check route yet, the reversal runs as before; a
given receipt is then not stored at the reversal, and the preview says so before the confirmation.
The same holds for a receipt at a reversal that changes the end balance of no closed year compared with
its closing: the finance service does not store it. `comvenio finance run` stops after the preview in all these cases and names the command of the confirmation
under `next_step`; a reversal without a closed year it books in one step. An older CLI that does not stop
here gets no confirmation (`CONFLICT`, `cli_update_required`): update the CLI.

The reconciliation of the money accounts (`cai.finance.24.money_account`, `reconciliation`) and
the plan result (`cai.finance.28.plan_result`) carry `post_close_notes_cents`,
`period_post_close_notes_cents`, `difference_open_cents`, `unexplained_difference_cents` and
`deviates_unexplained`; the plan reconciliation (`reconciliation`) names `direction`,
`entry_plan_id`, `closed_period_confirmed`, `moving_correction_id` and, at the entry of a reversal,
`reversal_of_entry_id` at `explained_deviations[]`.
The CLI never shows the reason (`reason`) of an explained deviation, of any kind; `correction_id`
points to it.

### Correcting an opening balance (opening correction)

If the opening balance of a money account was recorded wrongly and is already fixed, a separate
correction booking ("opening balance corrected") offsets the error. The recorded opening stays
unchanged; the correction appears with evidence and reason in the journal and the audit export and
never counts as income or expense of the year. Only the club level corrects (treasurer, board with
"manage finances"), never a department.

1. Get the system position (for the receipt): `comvenio finance run money-account opening_correction_position --input '{"plan_id": "…"}'`.
   The answer names `position_id` (and `created`). Upload the bank statement, the cash count or the
   prior-year closing with `cai.finance.41.receipt_upload` to this position (`position_id`).
2. Book the correction: `comvenio finance run money-account opening_correction --input '{"plan_id": "…", "account_id": "…", "data": {"amount_cents": -100000, "booking_date": "2023-01-01", "evidence_kind": "BANK_STATEMENT", "reason": "…", "receipt_file_id": "…", "found_on": "2026-12-21", "confirm_opening_error": true}}'`.
   A positive `amount_cents` raises the balance, a negative one lowers it. `evidence_kind` is
   `BANK_STATEMENT`, `CASH_COUNT`, `PRIOR_CLOSING` (each with a file) or `OTHER` (self-issued).
   `reason` needs 30 to 1,000 characters and names the wrong and the right value.
3. The step is critical: `finance run` ends with the preview. It names the recorded opening and its
   origin, the corrections so far, the amount, the end balance before and after, the earliest
   allowed booking day, for each closed following year the gap before and after and whether the
   opening date fits, the refusals of the service and the note on purpose and § 153 AO. Only
   `comvenio action confirm …` books. The confirmation sends the values of the preview
   (`expected_corrections_cents`, `expected_end_balance_cents`, `expected_ledger_version`) and an
   `Idempotency-Key` that follows the idempotency key of the call (`--idempotency-key`; without it the
   CLI makes one per preview and names it in the `confirm` command). The full preview (every following
   year, the notes) is in `preview_effects`.
4. If no answer arrived after the confirmation: the same confirmation is refused
   (`CONFIRMATION_MISMATCH`). Repeat the call of step 2 **with the same `--idempotency-key`** and confirm
   the new preview. If the first correction was booked, its answer comes back; if its outcome is
   unknown, the connector does not book again (`OUTCOME_UNKNOWN`); at the service every repetition
   carries the same key. A new key is a new correction.

If anything on the account changes between preview and confirmation, it ends with
`correction_stale`; create a new preview. A missing income or expense of the year is no opening
correction: book it on its position. A correction is only reversed as a whole
(`cai.finance.25.entry_correction` with `reverse`).

### Assigning a cash audit

Whoever manages the club's finances assigns a member or a person without an account (see "Auditors
without an account") one budget year to audit, sees the assignments and ends them. All steps need
the right "manage finances" (the list too) and apply to the whole club, not to a department. The id
of the assignment stands behind the operation (`… end <assignment-id>`) or as `assignment_id` in
`--input`.

1. Read assignments: `comvenio finance run audit-assignment list` (with
   `--input '{"include_ended": true}'` also ended and expired ones). A row names the year and
   label of the plan, the person, the last day with access (`valid_until`) and `active`.
   It also carries `independent` and `not_independent_reason` (`FINANCE_RIGHT`: manages finances,
   `BOOKED`: booked or approved in the plan, `CLOSED`: closed or reopened it) and
   `notice_created_state` (state of the notice to the person: `PENDING`, `QUEUED`, `FAILED`,
   `NOT_CONFIGURED`; `QUEUED` means accepted, not delivered). A row with `independent: false` is
   dormant: the person cannot confirm.
2. Choice: `comvenio finance run audit-assignment candidates --plan <plan-id>` names for each
   active member with an account `user_id`, `member_id`, `independent` and the reason, without
   names or roles. Assigning refuses a biased person (`audit_assignee_not_independent`).
3. Assign: `comvenio finance run audit-assignment create --input '{"finance_plan_id": "…",
   "user_id": "…", "valid_until": "2027-03-31"}'`. The person must be a member of the club, the
   plan must not be a draft, and the last day lies today at the earliest and 12 months ahead at
   the latest. A person and plan have only one effective assignment; more time gives
   `comvenio finance run audit-assignment extend <assignment-id> --until 2027-06-30` (the assignment
   gets a new id). `create` and `extend` take the last day with `--until`, `create` the plan with
   `--plan`. The command stops after the preview and names the command `comvenio action confirm …`
   under `next_step`; only the confirmation writes. The preview computes `may_confirm`: whether
   the person counts as independent and whether `valid_until` lies after the end of the period
   (`period_end`) of the plan; otherwise `confirm_hints` names the reason and the text says "the
   person can read but not confirm". Confirming is possible only after the period has ended. If
   something cannot be read, `may_confirm` is `null`. The answer carries `notice` (`QUEUED`,
   `FAILED`, `NOT_CONFIGURED`): the person gets a notice in Comvenio and by e-mail.
4. End: `comvenio finance run audit-assignment end --input '{"assignment_id": "…"}'`. The person's
   access to the year ends at once and does not come back. If they keep neither a finance right
   nor another assignment, their access to the club's encrypted finance data is revoked too. The
   answer carries `notice` here as well.
5. Send the notice again: `comvenio finance run audit-assignment notice --input
   '{"assignment_id": "…"}'`, at most three times per assignment (then `audit_notice_limit`); an
   ended assignment gives `audit_assignment_ended`. The notice is not an access.

#### Auditors without an account

A person without a Comvenio account audits over an audit link with a code. The link goes to them by
e-mail; you pass on the code yourself, in person or by phone. Comvenio does not hand the code to a
connected AI assistant: assigning a person without an account and `reissue` work only in the CLI and
in the web app (`audit_link_code_cli_only`), every other step over the assistant too. That does not
help when an AI agent operates the CLI on your computer itself: it sees the output and with it the
code. In that case run `create` and `reissue` yourself in a terminal of your own.

1. Assign: `comvenio finance run audit-assignment create --plan <plan-id> --name "Erika Muster"
   --email erika@example.org --appointment-basis "Mitgliederversammlung 14.03.2026, TOP 5" --until
   2027-03-31`. `--appointment-basis` names the resolution that appointed the person (3 to 300
   characters). The command stops after the preview; it names the person, the resolution and the last
   day, never the e-mail address. Comvenio checks the independence only when it creates the
   assignment: `may_confirm` is therefore `null`, or `false` when the last day alone rules it out.
2. **The code appears exactly once:** in the answer to `comvenio action confirm …`, under
   `link.code`. It is stored nowhere; a repeat with the same key does not name it again. Write it
   down and do not pass it on by e-mail. If it got lost: `comvenio finance run audit-assignment
   reissue <assignment-id>`. If the answer did not arrive (`OUTCOME_UNKNOWN`), do not create the
   assignment again: look first with `… list --kinds LINK` whether the person is assigned already, then
   use `reissue`. `notice` says whether the e-mail with the link went out: `QUEUED` means handed over.
   With `FAILED` or `NOT_CONFIGURED` the person probably has no link; `reissue` sends a new one with a
   new code.
3. Send again: `reissue` makes a new link and a new code; the previous link stops working at once and
   open sessions end. The command confirms by itself and shows the code once. This works at most five
   times per assignment (then `audit_link_reissue_limit`). `notice` is only for members with an
   account (`audit_link_use_reissue`).
4. List: `comvenio finance run audit-assignment list --kinds ACCOUNT,LINK`. Without `--kinds` it
   names only assignments to members with an account. A person without an account has `user_id: null`
   together with `auditor_name`, `auditor_email`, `appointment_basis`, the state of the link
   (`link.link_state`: `ISSUED`, `REDEEMED` opened, `LOCKED`, `EXPIRED`, `REVOKED`), of the device
   (`device_state`) and a summary of the accesses.
5. Four eyes: if the club keeps encrypted finance data, a second person approves the device, not the
   one who knows the code. `four_eyes_possible` says whether there is such a person. Before the
   creation it is `null` (or `true` when the club switched the rule off); the answer names the exact
   value. If `hints` contains `FOUR_EYES_NOT_POSSIBLE`, there is no second person who may approve: give
   one the right ("manage finances" and an own access to the finance key) or switch the rule off (see
   below). You approve the device of a person without an account in the web app, because a declaration
   belongs to it; `comvenio finance grant` does not work for it.
6. Remove a device: `comvenio finance run audit-assignment device-remove <assignment-id>
   <device-id>`. It cannot be approved again; the person registers a new one. `comvenio finance
   grant` names the id of a waiting device, `access-events` the id of an approved one (kind
   `DEVICE_APPROVED`, once single accesses are visible). As long as the id of an approved device is
   not visible, remove it in the web app.
7. See the accesses: `… access-summary <assignment-id>` shows the summary, `… access-events
   <assignment-id> --kinds READ,BUNDLE` single accesses (with `--input '{"limit": 100, "before":
   "…"}'` further back). While the audit runs, Comvenio holds the single accesses back
   (`detail_visible: false`) unless the club sets it otherwise. Both work for members with an account
   too.

If a person with a similar name is assigned to the same plan already, Comvenio refuses with
`audit_auditor_name_similar` and names the similar name. Look first with `… list --kinds
ACCOUNT,LINK`: if it is the same person, for example from an attempt whose answer did not arrive, do
not create the assignment again but use `extend` or `reissue`. Only for another person repeat the
command with `--confirm-similar-name`.

Three settings of the club belong to it (`comvenio finance run settings show`, change with
`comvenio finance run settings update --input '{"data": {"audit_person_retention_years": 3}}'`):
`audit_link_four_eyes` (four-eyes approval of the device), `audit_access_detail_visibility`
(`AFTER_END` or `ALWAYS`: from when single accesses are visible) and `audit_person_retention_years`
(1 to 10 years until the details of the person are deleted). `update` only switches the four-eyes rule
on. Switching it off is a step of its own with a confirmation: `comvenio action call cai.finance.23.settings --input '{"operation":"four_eyes_off"}'`
shows the consequences and stops after the preview. Do not use `finance run` for it: an older version
of the CLI confirms the step there by itself. If Comvenio does not know a sent
field yet, the command says "Field not taken over" (`FIELD_NOT_SAVED`). The person opens the audit link
in the browser; the CLI has no access over it.

**`has_finance_right`:** `true` means the person also holds a finance right (club-wide or at a
department). The assignment then does not limit them: they keep seeing what that right allows.
The output says so in `finance_right_note` as well. Whoever should see just one year needs an
account without a finance role. The auditor's own view (`GET mine`) is not part of the CLI.

When the assignment is refused, the command names the reason as a code: `audit_plan_is_draft`
(plan is a draft), `audit_assignment_exists` (an effective one exists; `extend` gives more time,
`reissue` a new link with a code), `audit_evidence_pending`
(the proof of the switch to the payment day is missing; it arises when a person with write right
unlocks the finance data), `audit_assignment_ended` (already ended or expired),
`audit_assignment_date_invalid` (last day outside the limits), `audit_assignee_not_member` (the
person is not a member) and `audit_assignee_not_independent` (the person has a finance right, booked
or closed; the reason is in the message).

The label "budget year audited" is set only by a person with an effective, independent assignment
for the plan (`audit_label_assignee_only`, 403, for `plan-period audit_label_set` and
`finance pruefung --kennzeichnen`), and only after the period has ended (`plan_period_not_ended`,
409). Confirming includes the person's own declaration of independence, and that is made only in the
web app: in the CLI the step ends with `audit_independence_declaration_required` (422) for that person
too. Each person confirms for themselves; the plan counts as audited once the number of confirmations
reaches the club's setting.

### VAT: clarification cases, declarations and input tax allocation keys

Three areas belong to the club's tax profile and apply to the whole club, not to a department
(`--department` is not allowed here). Reading needs "view finances", writing "manage finances".
Writing changes the version mark of the years that use these data: read again with `comvenio finance
run tax-profile show` before a conditional `set` follows.

**Clarification cases** (`comvenio finance run tax-clarification …`, action
`cai.finance.49.tax_clarification`): the service opens a case when the tax profile leaves something
open (unconfirmed regime, unclear declaration, founding year without a notice, adjustment under
§ 15a). There is no create and no delete.

1. Read cases: `list`, filtered with `--input '{"period": "2026", "status": "OPEN"}'` (`period` as
   `YYYY` or `YYYY-MM`, `status` `OPEN`, `RESOLVED_IN_HUB`, `RESOLVED_EXTERNALLY` or
   `NOT_APPLICABLE`). `show --input '{"clarification_id": "…"}'` shows one case, `versions` its
   versions (needs unlocked finance data; the CLI unlocks first). The output does not name the person
   who resolved.
2. Resolve by hand: only `DECLARATION_UNRESOLVED` and `FOUNDER_FILING`; the service closes every
   other kind itself once the data is right (`clarification_resolved_by_source`).
   `resolve --input '{"clarification_id": "…", "seen_revision": 3, "status": "RESOLVED_EXTERNALLY",
   "resolution_reference": "Notice of 12 Dec", "reason": "…"}'` (`status` may also be
   `NOT_APPLICABLE`; with `RESOLVED_EXTERNALLY` the reference is required; `evidence_file_id` is
   optional). `seen_revision` is the `revision` of the case you saw; a stale one ends with
   `clarification_stale`, then read again. The command ends with the preview and names the command
   `comvenio action confirm …` under `next_step`. The cause in the data remains, and so does the
   conflict in the tax profile.
3. Reopen: `reopen --input '{"clarification_id": "…", "seen_revision": 4, "reason": "…"}'`, only for
   cases resolved by hand whose cause still exists.

**Declarations towards the tax office** (`comvenio finance run tax-declaration …`, action
`cai.finance.50.tax_declaration`): waiver of the small business rule, permission for cash
accounting, filing order, § 23a election and more (kinds and deadlines: contract steuerprofil v2 § 5).

1. `list` and `show --input '{"declaration_id": "…"}'`: the output names the derived status
   (`status.value`, with the reasons in `status.reasons` on conflicts), the deciding date
   `decisive_on` and the binding `binding_until`. The file number appears only shortened (`...0123`).
2. Create: `create --input '{"kind": "SMALL_BUSINESS_WAIVER", "effective_from": "2027-01-01",
   "declared_on": "2026-12-10", "note": "…"}'`. `kind` and `effective_from` are required; by kind also
   `ordered_period` (`MONTH` or `QUARTER`), `ground` or `revokes_id`. Every change writes the profile
   log and raises the version of the touched years. A late or overlapping declaration is stored; its
   status is then `UNCONFIRMED` or `OVERLAP` and produces a clarification case.
3. Change: `update --input '{"declaration_id": "…", "note": "…"}'`. The service replaces the whole
   declaration; the CLI reads the stored one first and keeps what you do not name. `null` clears a
   field on purpose. If `kind` changes, `ordered_period`, `ground` and `revokes_id` of the old kind
   are cleared.
4. Delete: `delete --input '{"declaration_id": "…"}'`. The command confirms the preview itself. The
   declaration's effect ends for all years it targeted; if a revocation names it, the service refuses
   (`tax_declaration_referenced`).

**Input tax allocation keys** (`comvenio finance run input-tax-key …`, action
`cai.finance.51.input_tax_key`): the share of input tax that may be deducted when an expense does not
serve taxable turnover entirely (§ 15 (4) UStG).

1. `list` (with `--input '{"year": 2026}'` for one year), `show --input '{"key_id": "…"}'` and
   `turnover_suggestion --input '{"key_id": "…"}'` (for now only `value: null` with the basis
   `RULE_PENDING_ADVISOR`). `in_use` shows whether a tax profile uses the key.
2. Create: `create --input '{"year": 2026, "name": "Clubhouse", "method": "FLOOR_AREA",
   "area_total_m2": 100, "area_deductible_m2": 40, "reason": "Area per plan"}'`. Methods:
   `TURNOVER_KEY` (share `share_bp` in whole percent, 0 to 10000), `FLOOR_AREA` (both areas
   required; the service derives the share and never takes it; `reason` required) and
   `OTHER_ECONOMIC` (`share_bp` and `reason` required). The name is unique per club and year.
3. Change: `update --input '{"key_id": "…", "name": "…"}'`. As with declarations the CLI keeps what you
   do not name; a change of method leaves out share and areas of the old method.
4. Finalize: `finalize --input '{"key_id": "…", "share_bp": 4800}'` fixes the final share of the
   annual reconciliation. The key cannot be changed afterwards (`input_tax_key_final`). The command
   ends with the preview and names `comvenio action confirm …`.
5. Delete: `delete --input '{"key_id": "…"}'`; a key that a tax profile names as its default stays
   (`input_tax_key_in_use`).

The reason of a refusal appears as a code in the error: for clarification cases
`clarification_status_invalid`, `clarification_reason_required`, `clarification_resolution_incomplete`,
`clarification_evidence_invalid`, `clarification_transition_invalid`, `clarification_stale`; for
declarations `tax_declaration_kind_invalid`, `tax_declaration_effective_invalid`,
`tax_declaration_field_required`, `tax_declaration_revokes_nothing`; for keys
`input_tax_key_method_invalid`, `input_tax_key_share_invalid`, `input_tax_key_area_invalid`,
`input_tax_key_reason_required`, `input_tax_key_name_taken`, `input_tax_key_year_invalid`.

### What this does not (yet) cover

| Area | Status |
|---|---|
| Dashboard, cash report, tax report | exists, coming here later |
| Event finances, purchasing bridge, sponsoring deal | exists read-only, coming here later |
| Investment planning, funding sources, scenarios | exists, intentionally not planned here |
| Stripe: Connect, invoices, payouts, subscriptions | exists, intentionally not planned here |
| Membership fees, donations, club invoices, chart of accounts | not implemented yet — there is nothing to operate there |

## Examples

```bash
comvenio finance plan-create --year 2026 --capital 500000 --notes "2026 budget"
comvenio finance plan-close --year 2026 --force --notes "Year-end close"
comvenio finance plan-copy 2025 --year 2026 --include-non-recurring
comvenio finance position-create --year 2026 --name "Summer party" --category Events --expense 120000
comvenio finance entry-create <position-id> --description "Beverages" --expense 4550 --date 2026-07-01
comvenio finance entry-approve <entry-id> --notes "Receipt on file"
comvenio finance summary --year 2026 --department <department-id>
comvenio finance pruefung --year 2025 --out audit-2025
```

`--idempotency-key <uuid>` pins one write step: whoever repeats the same call with the same key
gets the first result for 24 hours instead of a second effect. `finance run` and the short commands
(such as `entry-create`, `beleg-buchen`) take the key. `pair`, `unpair`, `key-status`, `grant`,
`belege` and `pruefung` refuse it before anything is sent.

Whoever has a finance right may register and deregister their own device, also with the reading
right only (`view_finances`). Both need the scope `finance.write`; a sign-in with reading scopes
only is not enough.

`comvenio finance unpair` (operation `device_revoke` of `cai.finance.40.crypto`) is a step with
confirmation: the preview names the device, the command confirms it itself. With `--no-confirm` it
stops at the preview; the device then stays registered and its key stays in the key store. Through
`comvenio action call` the operation first answers with the preview, which `comvenio action confirm`
carries out.

`comvenio finance grant` lists the devices waiting for access to the club key (person, label, kind,
id; operation `waiting_devices`). `comvenio finance grant --device <id>` gives one of them access: the
CLI opens the club key with its own paired device as when unlocking, seals it for the target device
in the web app's format and creates the grant (operation `grant_add`, a step with confirmation whose
preview names person and device; the command confirms it itself, `--no-confirm` stops at the
preview). A device not in the waiting list ends the preview with `device_not_waiting`; nothing is
sent. The club key stays in memory only and is overwritten afterwards; neither it nor the sealed
grant appears in any output, also not with `--json`. The finance service decides who may give
access (managing finances or the club, unlocked) and who may receive it (a finance right or an
effective audit assignment); a refusal ends the command without a second try.

## Concepts and how they connect

- **Annual plan** — the budget of one club year, addressed with `--year <year>`. It carries the
  available capital (`--capital`) and all budget items of that year. A plan is open or closed;
  once closed it no longer accepts changes to items or entries.
- **Budget item** (position) — a planned income or expense within an annual plan, such as
  "Summer party" in the category "Festivities". The planned value sits on the item; what actually
  moved is shown by the entries on it.
- **Entry** (booking) — an actual money movement on exactly one budget item: income or expense,
  never both. An entry always hangs on an item, never directly on the annual plan.
- **Approval** — confirmation of an entry by an authorised person (`entry-approve`). Approved
  entries count as checked; corrections afterwards go through a reversal rather than a silent
  edit.
- **Department** (`department_id`) — assigns items and summaries to one part of the club, such as
  the football department. Without a department an item belongs to the whole club;
  `summary --department` evaluates only that department.
- **Amounts in cents** — every amount is a whole number of cents: `4550` is €45.50. Capital,
  planned values and entries all use the same unit.
- **Recurring item** — an item that `plan-copy` carries into the next year on its own; one-off
  items only on request.

How they connect: annual plan → budget items → entries. The summary (`summary`) totals the items
of one year, for the whole plan or per department.

## Frequently asked questions

**Does room booking (`cai.booking`) have anything to do with bookkeeping?**
No. `cai.booking.*` reserves rooms and objects; an entry in bookkeeping is a money movement on a
budget item and goes through `comvenio finance entry-*`.

**Is a sponsor (`cai.sponsor`) the same as an income entry?**
No. `cai.sponsor.*` maintains the club's sponsors. A sponsor's money only appears in bookkeeping as
an entry on an item — recognisable by the source sponsoring (`entry-list --source-type`).

**Why can a closed year no longer be changed?**
Closing (`plan-close`) freezes the items and entries of that year so the figures that were reported
do not shift afterwards. Every change ends with `CONFLICT`. Only Comvenio support can reopen the
year (platform role); `plan-reopen` stops with `USAGE_ERROR` in the CLI. For a late entry, open a
support ticket with the year and a reason.

**Why does the CLI reject `45.50`?**
Amounts are cents. `45.50` looks like euros; rather than silently booking 45 cents, the CLI stops
with `USAGE_ERROR`. The correct value is `4550`.

**Why do some plan and item commands require `--year`?**
A club keeps several annual plans side by side and there is no default — so an item never lands in
the wrong year by accident. `--year` is needed by the commands that address a year: `plan-show`,
`plan-create`, `plan-update`, `plan-close`, `plan-copy`, `position-list`, `position-create` and
`summary`. `plan-list` shows all years; entries (`entry-*`) and single items (`position-show`,
`position-update`, `position-delete`, `position-import-shopping`) are addressed by their id. None
of these needs a year. `plan-reopen` stops regardless (see above).

## How it works in the web app

<!-- gen:docs web-app -->

The descriptions below come from the German interface specifications and quote the labels as the web app shows them.

### Bereich als Sicht — Knoten im eigenen Zeitraum, Zeitraum der Abteilung, Buchen mit Budget, Kontofreigabe und Journal mit Budget

Purpose: Wie steht eine Abteilung in ihrem eigenen Zeitraum — und worauf lief jede Buchung?

- Klick auf „<Fenster des Zeitraums>“ oder „Haushaltsjahr <Jahr>“ im Kopf → Die Ansicht wechselt zwischen dem Fenster des Zeitraums und dem Haushaltsjahr; vorgewählt ist das laufende Fenster des Zeitraums.
- Auswahl eines anderen Fensters im Feld „Zeitraum“ neben dem Umschalter → Die Ansicht zeigt das gewählte Fenster (z. B. App-Jahr 2025/26).
- Klick auf „Posten“ im Kopf der Sicht → Der Dialog für einen Posten im Fenster öffnet sich.
- Klick auf „Posten speichern“ im Dialog → Je berührtem Haushalt entsteht ein Teil mit dem Monatsanteil; neu oder beim Bearbeiten werden alle Teile gemeinsam geändert.
- Klick auf „Rahmen setzen“ bzw. „Rahmen ändern“ im Kopf der Sicht → Der Rahmen-Dialog des Fensters öffnet sich (Anatomie wie der Saisonrahmen-Dialog). (leads to: Dialog Rahmen des Fensters)
- Klick auf „Rahmen speichern“ im Rahmen-Dialog des Fensters → Der Rahmen des Knotens im Fenster wird gesetzt, als neue Version.
- Klick auf „Abrechnung“ im Kopf der Sicht → Die Abrechnung des Knotens im Fenster öffnet sich (Anatomie C3 der Organigramm-Spezifikation, dazu Ergebnis und Rahmenvorschlag). (leads to: Abrechnung des Fensters)
- Klick auf „Weitere Aktionen“ › „Zeitraum der Abteilung“ → Der Zeitraum-Dialog öffnet sich.
- Klick auf „Zeitraum speichern“ im Zeitraum-Dialog → Der Zeitraum der Abteilung wird gesetzt und gilt für ihre Unterknoten.
- Klick auf „Haushalt <Jahr> als Entwurf anlegen“ am Hinweis auf den fehlenden Haushalt oder im Posten-Dialog → Der Folgehaushalt entsteht als Entwurf aus dem jüngsten Vereinsplan.
- Klick auf „Erneut laden“ im Zustand error → Der Sichtbaum wird erneut abgefragt.
- Klick auf „Organigramm“ in der Brotkrume → Das Organigramm erscheint wieder. (leads to: zurück (Organigramm))
- Klick auf „Buchen“ im Dialog → Die Buchung entsteht im Haushalt auf dem gewählten Posten; bei „ungeplant“ auf dem Posten „Ungeplant · <Rubrik>“, der bei Bedarf entsteht.
- Klick auf „Knoten freigeben“, Wahl des Knotens und „Freigeben“ → Der Knoten und sein Teilbaum dürfen ab jetzt auf dieses Konto buchen.
- Klick auf „Zurücknehmen“ an einer Freigabe und Bestätigen in der Zeile → Der Knoten darf ab jetzt nicht mehr auf dieses Konto buchen; bestehende Buchungen bleiben.
- Wahl von „ungeplant“ im Filter des Journals → Das Journal zeigt nur Buchungen auf Posten „Ungeplant“.
- Klick auf die Budget-Angabe einer Zeile → Die Section Budgetplanung öffnet den Knoten der Buchung in seiner Sicht (Zeitraum oder Haushalt).

### Bereichsbudget

Purpose: Wie steht der Bereich im Zeitraum, was bleibt am Ende, wer trägt was, und was wurde beschlossen?

- Auswahl von Tag und Monat „Finanzjahr beginnt am“ → setzt den Beginn des Finanzjahrs des Vereins
- Auswahl von Tag und Monat „Saisonjahr beginnt am“ → setzt den Beginn des Saisonjahrs des Vereins
- Klick auf „Speichern“ → speichert Beginn von Finanz- und Saisonjahr für den Verein
- Klick auf „Abbrechen“ oder Schließen → verwirft die Änderungen

### Buchhaltungs-Tab — Event-Verknüpfung

Purpose: Zu welchem Event gehört dieser Posten, stimmt das, und wie bringe ich es in Ordnung?

- Klick auf „Zur Position“ an einer Positionszeile des Streifens → öffnet genau diese Position im Jahr ihres Plans — eine Leaf-Position mit ihrer Leaf-Ansicht, einen Elternposten mit seiner Teilposten-Tabelle; gesammelte Planwert-Änderungen werden vorher gesendet
- Klick auf „Erneut prüfen“ → fragt die Konfliktliste noch einmal an
- Klick auf „Erneut laden“ neben „Event: Name nicht abrufbar“ → fragt die Eventauswahl des Vereins noch einmal an
- Klick auf „Aus Einkaufsliste übernehmen“ → öffnet den bestehenden Einkaufslisten-Dialog (Vereins-Buchhaltung 09 §4.5)
- Klick auf „Verknüpfen“ (seit 04 für alle vier Arten) → öffnet die Auswahl von Event und Rolle für eine EVENT-Position oder einen EVENT-Elternposten ohne Event
- Klick auf „Verknüpfung ändern“ → öffnet die Auswahl mit dem aktuellen Event und der aktuellen Rolle, um umzuhängen oder die Rolle zu wechseln
- Klick auf „Verknüpfung lösen“ → fragt vor dem Lösen der Verknüpfung nach; der Klick selbst ändert nichts
- Klick auf „Zur Hauptposition (Plan <Jahr>)“ → öffnet die Hauptposition desselben Events im Jahr ihres Plans; gesammelte Planwert-Änderungen werden vorher gesendet
- Klick auf „Erneut laden“ im Hinweis zum Vorverkauf → fragt die Verknüpfungen des Events noch einmal an
- Umschalter „Event · Objekt · Raum · Gebäude“ oben im Dialog → lädt die Auswahl der gewählten Art; Rolle und Plan-Markierung erscheinen nur bei Event
- Eingabe und Auswahl im Feld „Event“ (Suche über den Titel) → bestimmt das Event, mit dem die Position verknüpft werden soll
- Klick auf „Erneut laden“ in der Fehlermeldung der Eventliste im Dialog → fragt die Eventauswahl noch einmal an
- Klick auf „Erneut laden“ in der Fehlermeldung der Plan-Zuordnung → fragt die Verknüpfungsliste noch einmal an
- Auswahl „Hauptposition“ oder „Vorverkauf“ → legt fest, ob die Position der Posten des Eventjahrs ist oder der Vorverkauf im Plan davor
- Klick auf „Erneut versuchen“ in der Fehlermeldung zum Verknüpfen → sendet dieselbe Verknüpfung mit denselben Angaben noch einmal
- Klick auf „Verknüpfen“ bzw. „Speichern“, im abgeschlossenen Plan „Bestätigen und verknüpfen“ bzw. „Bestätigen und speichern“ → verknüpft die Position mit dem gewählten Event in der gewählten Rolle oder hängt sie um; im abgeschlossenen Plan mit ausdrücklicher Bestätigung
- Klick auf „Abbrechen“ oder Schließen des Dialogs → verwirft die Auswahl
- Klick auf „Verknüpfung lösen“, im abgeschlossenen Plan „Bestätigen und lösen“ → löst die Verknüpfung; die Position bleibt ein Event-Posten ohne Event mit Rolle Hauptposition, keine Zahl ändert sich
- Klick auf „Abbrechen“ oder Schließen des Dialogs → bricht das Lösen ab

### Buchungen eines Kontos — prüfungssicher

Purpose: Was ist auf diesem Konto gebucht, ist es fertig und belegt — und wie korrigiere ich es richtig?

- Klick auf „Freigeben“ unter dem Stand einer offenen Buchung → Die Buchung wird von einer zweiten Person freigegeben und damit festgeschrieben.
- Klick auf „Stornieren“ im Zeilenmenü → Der Storno-Dialog öffnet sich; es wird nichts gesendet.
- Klick auf „Versionen“ im Zeilenmenü → Der Versionen-Dialog öffnet sich und lädt das Protokoll.
- Klick auf „Beleg nachreichen“ unter „fehlt“ oder im Zeilenmenü → Der Beleg-Dialog öffnet sich; es wird nichts gesendet.
- Klick auf „Neu laden“ in der Meldung des Zustands error → Die Buchungen der Position werden erneut abgerufen; geschrieben wird nichts.
- Klick auf „Zur Jahresübersicht“ im Kopf des Kontos oder im Satz des Zustands not_found → Die Jahresübersicht der Buchhaltung wird gezeigt; gesammelte Planwertänderungen werden vorher gesendet wie bei jedem Ebenenwechsel. (leads to: zurück (zur Jahresübersicht der Buchhaltung))
- Klick auf „Buchen“ → Der Beleg wird hochgeladen, dann entsteht eine manuelle Buchung mit Nummer, Geldkonto und Beleg oder Eigenbeleg.
- Klick auf „Sphäre ändern“ → Der Sphären-Dialog öffnet sich; es wird nichts gesendet.
- Klick auf „Stornieren“ im Dialog → Es entsteht eine Gegenbuchung mit umgekehrter Richtung auf demselben Konto und Geldkonto; die Buchung selbst bleibt unverändert.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (leads to: zurück (zum Konto))
- Klick auf „Neu laden“ im Dialog → Das Protokoll wird erneut abgerufen.
- Klick auf „Schließen“ oder Escape → Der Dialog schließt. (leads to: zurück (zum Konto))
- Klick auf „Beleg anhängen“ → Die Datei wird in den Kontext finance_receipt des Plans hochgeladen und abgeschlossen, dann an die Buchung gehängt; die Buchung selbst ändert sich nicht.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird angehängt. (leads to: zurück (zum Konto oder zum Prüferpaket))
- Klick auf „Sphäre ändern“ im Dialog → Die Position bekommt die gewählte Sphäre; keine Zahl ändert sich.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (leads to: zurück (zum Konto))

### Buchung im Detail

Purpose: Was ist mit dieser Buchung — und was ist jetzt zu tun?

- Klick auf die Journalnummer oder die Beschreibung einer Buchung in einer Liste der Buchhaltung (Kassenbericht, Kontenblatt, offene Punkte, Buchungen eines Knotens); nicht im Kontenblatt des Bereichsbudgets → Die Buchhaltung zeigt die Detailansicht dieser Buchung; die Liste bleibt als Rückweg gemerkt. (leads to: Detailansicht (diese Spezifikation))
- Klick auf „Zurück“ im Kopf der Detailansicht → Die Liste, aus der die Detailansicht geöffnet wurde, steht wieder da. (leads to: vorige Liste)
- Klick auf „Beleg ansehen“ → Der Browser öffnet die Belegdatei in einem neuen Tab.
- Klick auf „Korrigieren“ in der Detailansicht → Der Korrektur-Dialog öffnet mit den Werten der Buchung.
- Klick auf „Korrektur speichern“ → Die Buchung wird geändert (PATCH mit nur den geänderten Feldern und dem Grund); eine offene Beanstandung wird CORRECTED; der Verlauf zeigt die neue Version.
- Klick auf „Abbrechen“ oder Escape im Korrektur-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Stornieren“ bzw. „Stornieren und neu buchen“ → Die Buchung wird storniert (Gegenbuchung); eine offene Beanstandung wird REVERSED; auf Wunsch öffnet der Buchungsdialog mit vorbelegten Werten, der Posten ist wählbar.
- Klick auf „Übertrag stornieren“ → Der Dialog „Übertrag stornieren“ („Sektion Prüfung“) öffnet sich; stornieren nimmt beide Buchungen des Vorgangs zurück.
- Klick auf „Beleg nachreichen“ → Der Beleg hängt an der Buchung; eine offene Beanstandung wird CORRECTED.
- Klick auf „Beanstanden“ → Die Buchung trägt eine offene Beanstandung; Freigabe und Abschluss warten auf ihre Erledigung.
- Klick auf „Beanstandung zurückziehen“ → Die Beanstandung wird WITHDRAWN und bleibt im Verlauf.
- Klick auf „Freigeben“ → Die Buchung ist freigegeben (zweite Person).
- Klick auf „Zum Event“ → Der Event-Hub öffnet dieses Event (Shortcut-System zwischen Hubs). (leads to: Event-Hub (Bestand))
- Klick auf „Korrigieren“ in der Zeile einer eigenen beanstandeten Buchung im Kassenbericht → Die Detailansicht der Buchung öffnet. Erlaubt allowed_actions.correct, öffnet der Korrektur-Dialog gleich mit; sonst ist „Stornieren und neu buchen“ hervorgehoben. (leads to: Detailansicht (diese Spezifikation))

### Budget im Organigramm

Purpose: Wie steht jeder Knoten des Organigramms im Rahmen — und wo muss nachgesteuert werden?

- Auswahl im Feld „Plan“ → Das Organigramm zeigt den gewählten Vereinsplan; vorgewählt ist der Plan, dessen Zeitraum heute enthält.
- Klick auf den Pfeil vor einem Knoten mit Unterknoten → Die Unterknoten werden ein- oder ausgeblendet; Abteilungen mit Recht starten aufgeklappt.
- Klick auf den Namen eines Knotens → Die Knotenansicht mit Rahmen, Teilrahmen und Posten des Knotens öffnet sich.
- Klick auf „Abrechnung“ → Die Abrechnung des Knotens mit Rahmenverlauf, Soll und Ist je Rubrik und je Unterknoten öffnet sich.
- Klick auf „Erneut laden“ in der Störung des Organigramms → Das Organigramm wird erneut vom Finanzdienst abgerufen.
- Klick auf „Rahmen ändern“ bzw. „Rahmen setzen“ am Kopf → Der Dialog für den Rahmen des Knotens öffnet sich.
- Klick auf „Teilrahmen“ im Kopf → Der Dialog zum Verteilen der Teilrahmen auf alle Unterknoten öffnet sich.
- Klick auf „Rubriken“ → Der Rubrikenkatalog der Abteilung öffnet sich.
- Klick auf „Posten“ → Der Posten-Dialog öffnet sich leer mit dem Knoten vorbelegt.
- „Bearbeiten“ im Menü ⋮ eines Postens → Der Posten-Dialog öffnet sich vorbelegt.
- „Aufteilen“ im Menü ⋮ eines Postens → Der Aufteilen-Dialog öffnet sich mit den bestehenden Unterposten.
- „Löschen“ im Menü ⋮ eines Postens → Der Posten wird mit seinen Unterposten aus dem Plan entfernt (weich gelöscht, 01 §4.5).
- Klick auf „Organigramm“ in der Brotkrume → Das Organigramm des Plans erscheint wieder. (leads to: zurück (Organigramm))
- Klick auf „Erneut laden“ in der Störung der Knotenansicht → Die Knotenansicht wird erneut vom Finanzdienst abgerufen.
- Klick auf „Zurück“ in der Brotkrume der Abrechnung → Die Ansicht vor der Abrechnung erscheint wieder. (leads to: zurück)
- Klick auf „Erneut laden“ in der Störung der Abrechnung → Die Abrechnung wird erneut vom Finanzdienst abgerufen.
- Klick auf „Stand ablegen“ rechts in der Brotkrume der Abrechnung → Der Dialog „Stand ablegen“ öffnet sich mit vorbelegter Bezeichnung.
- Klick auf „Öffnen“ an einem Stand → Das abgelegte PDF öffnet sich in einem neuen Tab.
- Klick auf „Löschen“ an einem Stand oder in der Meldung zur fehlenden Datei → Der Stand wird gelöscht und seine Datei weich entfernt.
- Klick auf „Erneut laden“ in der Störung der Stände → Die Liste der Stände wird erneut abgerufen.
- Klick auf „Stand ablegen“ im Dialog → Das PDF der Abrechnung entsteht im Browser, wird hochgeladen und mit Knoten und Zeitraum am Vereinsplan abgelegt.
- Klick auf „Erneut ablegen“ → Legt die bereits hochgeladene Datei ab, ohne sie ein zweites Mal hochzuladen.
- Klick auf „Abbrechen“ oder Schließen des Dialogs → Schließt den Dialog; ist eine hochgeladene Datei nicht abgelegt, wird sie weich gelöscht.
- Klick auf „Nachtrag speichern“ (aktiver Plan) oder „Rahmen speichern“ (Entwurf) → Der Rahmen des Knotens wird gesetzt; im aktiven Plan als Nachtrag mit Grund festgehalten.
- Klick auf „Abbrechen“ oder Escape im Rahmen-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Teilrahmen speichern“ → Für jeden geänderten Unterknoten wird der Rahmen gesetzt; im aktiven Plan als Nachtrag mit demselben Grund.
- Klick auf „Abbrechen“ oder Escape im Teilrahmen-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Speichern“ im Posten-Dialog → Der Posten wird im Vereinsplan beim gewählten Knoten mit Rubrik angelegt oder geändert.
- Klick auf „Abbrechen“ oder Escape im Posten-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Aufteilen“ → Speichern setzt in einem Schritt die Unterposten der genannten Knoten und den Eigenanteil: Unterknoten mit Betrag bekommen oder ändern ihren Unterposten, ein Unterknoten mit bisherigem Unterposten und 0 € verliert ihn, der Posten selbst trägt danach „Bleibt bei“. Ungenannte Unterposten bleiben, das Gesamt bleibt. Scheitert das Speichern, ändert sich nichts.
- Klick auf „Abbrechen“ oder Escape im Aufteilen-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Rubrik“ mit Namenseingabe → Die Rubrik wird dem Katalog der Abteilung hinzugefügt.
- Klick auf eine eigene Rubrik, Namen ändern, Enter → Die Rubrik heißt neu; alle Posten mit dieser Rubrik tragen den neuen Namen.
- Klick auf das Löschsymbol einer eigenen Rubrik → Die Rubrik wird aus dem Katalog entfernt.
- Klick auf „Fertig“ oder Escape im Rubriken-Dialog → Der Dialog schließt.

### Saison in der Budgetplanung

Purpose: Wie steht jeder Knoten in seiner Saison — über die Haushaltsjahre hinweg, die sie berührt?

- Klick auf „Haushalt“ oder „Saison“ im Umschalter → Die Section zeigt den Haushaltsplan (Bestand) oder die Saison; bei Saison ersetzt die Saisonwahl die Planwahl.
- Auswahl im Feld „Saison“ → Kopf und Organigramm zeigen die gewählte Saison; vorgewählt ist die Saison, die heute enthält, sonst die jüngste.
- Klick auf einen berührten Haushalt oder „Posten im Haushalt <Label>“ im Saisonkopf eines Knotens → Die Section wechselt in die Sicht Haushalt mit diesem Plan und, aus dem Saisonkopf, diesem Knoten.
- Klick auf „Haushalt <Label> als Entwurf anlegen“ → Der Folgehaushalt entsteht als Entwurf aus dem jüngsten Vereinsplan und übernimmt die wiederkehrenden Posten.
- Klick auf „Saisonrahmen setzen“ am Saisonkopf oder in einer Kindzeile → Der Saisonrahmen-Dialog öffnet für diesen Knoten.
- Klick auf „Saisonrahmen speichern“ → Der Saisonrahmen des Knotens wird gesetzt und als Version festgehalten.
- Klick auf „Abbrechen“ oder Escape im Saisonrahmen-Dialog → Der Dialog schließt, nichts wird gesendet.
- Klick auf „Vorschlag übernehmen“ im Rahmen-Dialog des Haushalts → Das Betragsfeld des Rahmen-Dialogs zeigt den Vorschlag; gespeichert wird erst mit „Rahmen speichern“ bzw. „Nachtrag speichern“.

### Offene Punkte und Struktur

Purpose: Was ist in der Buchhaltung offen, und wie verteilt sich das Geld über den Verein?

- Klick auf die Karte oder „Offene Punkte ansehen“ → Die Buchhaltung öffnet mit der Ansicht „Offene Punkte“. (leads to: Buchhaltung, Ansicht Offene Punkte)
- Klick auf „Übersicht“, „Struktur“ oder „Offene Punkte“ im Kopf der Buchhaltung → Die Buchhaltung zeigt die gewählte Ansicht; Übersicht ist der Bestand.
- Klick auf eine Zeile der offenen Punkte → Eine Buchung öffnet ihre Detailansicht, ein Kassenbericht seine Ansicht in der Buchhaltung. (leads to: Buchung im Detail („Buchung im Detail“) oder Kassenbericht (Bestand))
- Klick auf „Bestätigen“ an einem Punkt „Umbuchung zu bestätigen“ → Die Umbuchung ist bestätigt und gebucht; der Punkt verschwindet.
- Klick auf „Ablehnen“ an einem Punkt „Umbuchung zu bestätigen“ → Die Umbuchung ist abgelehnt; nichts wird gebucht; der Punkt verschwindet.
- Klick auf einen Knoten in der Struktur → Unter dem Organigramm stehen die Buchungen des Teilbaums dieses Knotens.

### Sektion Prüfung

Menu path: Finanzen → Prüfung

Purpose: Was sieht ein Prüfer in diesem Plan, und was fehlt noch?

- Auswahl eines Plans in der Planwahl rechts im Kopf → Die Sektion zeigt den gewählten Plan; jeder Reiter lädt seine Daten für ihn.
- Klick auf „Journal“, „Kasse & Konten“, „Sphären“ oder „Prüferpaket“ → Der gewählte Reiter wird gezeigt; der Hub merkt ihn sich für den nächsten Besuch.
- Klick auf „Neu laden“ in der Meldung des Rahmens → Die Pläne des Vereins werden erneut abgerufen.
- Klick auf „Zur Buchhaltung“ im Leersatz des Rahmens → Die Sektion Buchhaltung öffnet sich, dort beginnt der erste Plan. (leads to: wechselnd (Sektion Buchhaltung des Hubs))
- Klick auf „Alle“, „Ohne Beleg“ oder „Spät erfasst“, auf „Ohne Beleg zeigen“ oder „Spät erfasste zeigen“ im Streifen, oder Änderung von „Von“ und „Bis“ → Das Journal wird mit Zeitraum und Filter ab Nummer 1 neu abgerufen.
- Klick auf „Weitere 200 laden“ → Die nächsten 200 Buchungen werden abgerufen und unten angehängt.
- Klick auf eine Zeile des Journals → Die Buchhaltung öffnet das Konto der Buchung und hebt die Buchung hervor. (leads to: „Buchungen eines Kontos — prüfungssicher“)
- Klick auf „Neu laden“ in der Meldung des Journals → Die erste Seite des Journals wird erneut abgerufen.
- Klick auf „Geldkonto“ im Kopf des Abgleichs oder im Leersatz → Der Dialog „Neues Geldkonto“ öffnet sich.
- Klick auf „Auszug eintragen“ (Bank, Zahlungsanbieter) oder „Anfangsbestand“ (Kasse) in einer Zeile des Abgleichs → Der Dialog für Anfangsbestand und Auszug öffnet sich; bei einer Kasse ohne die Felder des Auszugs; bei einem abgeleiteten Anfangsbestand mit Stichtag und Anfangsbestand nur zum Lesen.
- Auswahl in „Konto“ über dem Kassenbuch oder Klick auf „Kassenbuch“ in einer Zeile des Abgleichs → Das Kontobuch des gewählten Kontos wird abgerufen.
- Auswahl in „Monat“ über dem Kassenbuch → Das geladene Kontobuch zeigt nur die Tage des gewählten Monats; die Anfangszeile nennt den Bestand davor.
- Klick auf „Neu laden“ in der Meldung des Reiters → Abgleich und Kontobuch werden erneut abgerufen.
- Klick auf „Anlegen“ im Dialog → Ein neues Geldkonto des Vereins entsteht; ab jetzt verlangt jede neue manuelle Buchung ein Geldkonto.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (leads to: zurück (zum Reiter Kasse & Konten))
- Klick auf „Geld umbuchen“ im Kopf der Karte „Abgleich der Geldkonten“ → Der Dialog „Geld umbuchen“ öffnet sich.
- Wahl in „Konto: Alle | <Konto>“ im Kopf der Karte → Die Liste zeigt nur Überträge von oder nach dem gewählten Konto.
- Klick auf „Stornieren“ in einer Zeile der Karte oder auf die Übertragszeile im Kassenbuch → Der Dialog „Übertrag stornieren“ öffnet sich.
- Klick auf „Erneut laden“ in der Störung der Karte → Die Überträge werden erneut abgerufen.
- Klick auf „Umbuchen“ im Dialog → Zwei Buchungen auf „Geldtransit“ — Ausgabe am Von-Konto, Einnahme am Nach-Konto — als ein Übertrag.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (leads to: zurück (zum Reiter Kasse & Konten))
- Klick auf „Stornieren“ im Dialog → Beide Buchungen des Übertrags werden gegengebucht; der Übertrag steht auf „Storniert“.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (leads to: zurück (zur Karte, zum Kassenbuch oder zum Detail))
- Klick auf „Speichern“ im Dialog → Anfangsbestand und Auszug des Kontos für diesen Plan werden gespeichert; Abgleich und Kassenbuch rechnen neu.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gesendet. (leads to: zurück (zum Reiter Kasse & Konten))
- Auswahl in „Sphäre wählen“ in einer Zeile der Tabelle → Die Position bekommt die gewählte Sphäre; die Zeile verschwindet aus der Tabelle, die Kacheln rechnen neu.
- Klick auf „Neu laden“ in der Meldung des Reiters → Der Bericht nach Sphären wird erneut abgerufen.
- Klick auf „Als geprüft kennzeichnen“ in der Karte „Haushaltsjahr prüfen“, dann „Kennzeichnen“ in der Bestätigung → Der Dienst rechnet den Durchlauf selbst und speichert das Label mit Person, Zeitpunkt und Zusammenfassung.
- Klick auf „Export erstellen“ im Kopf der Export-Karte → Der Dialog „Export für die Betriebsprüfung“ öffnet sich.
- Klick auf „Herunterladen“ in der Zeile eines Stands → Die gespeicherten Bytes des Stands werden abgerufen und als ZIP gespeichert; die Oberfläche vergleicht die Prüfsumme mit dem sha256 des Stands aus AuditExportRead (die Kopfzeile X-Content-SHA256 gibt der Dienst per CORS nicht frei).
- Klick auf „Beleg nachreichen“ in einer Zeile → Der Beleg-Dialog der Buchung öffnet sich über dem Prüferpaket; nach dem Anhängen verschwindet die Zeile aus der Liste.
- Klick auf „Alle zeigen“ unter der Liste → Alle Buchungen ohne Beleg und darunter die Eigenbelege mit Begründung werden gezeigt.
- Klick auf „Bearbeiten“ in der Karte Verfahrensdokumentation → Der Dialog „Vereinsteil — neue Fassung“ öffnet sich.
- Klick auf „Als PDF“ in der Karte Verfahrensdokumentation → Im Browser entsteht ein PDF aus Systemteil und aktueller Fassung des Vereinsteils; leere Abschnitte stehen als „noch nicht beschrieben“.
- Klick auf „Frühere Fassungen“ und dann auf eine Fassung → Die gewählte Fassung wird abgerufen und als PDF mit dem heutigen Systemteil erzeugt.
- Klick auf „Neu laden“ in einer Karte des Prüferpakets → Die Daten der Karte werden erneut abgerufen.
- Klick auf „Export erstellen“ im Dialog → Der Dienst baut den Export nach dem Beschreibungsstandard und speichert ihn als unveränderlichen Stand.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird erstellt. (leads to: zurück (zum Prüferpaket))
- Klick auf „Als Fassung <n> speichern“ → Eine neue Fassung des Vereinsteils wird gespeichert; frühere bleiben unverändert.
- Klick auf „Neu laden“ im Satz des Zustands conflict → Die neueste Fassung wird abgerufen; die eigenen Eingaben bleiben daneben sichtbar.
- Klick auf „Abbrechen“ oder Escape → Der Dialog schließt, nichts wird gespeichert. (leads to: zurück (zum Prüferpaket))

### Übersicht nach Organigramm

Purpose: Die Jahresübersicht zeigt die Konten des Haushalts gegliedert nach dem Organigramm, mit Einnahmen und Ausgaben als zwei Seiten und Veranstaltungen mit Ergebnis.

- Klick auf eine Knotenzeile oder ihren Pfeil → Unter der Zeile erscheinen die eigenen Konten des Knotens auf zwei Seiten und seine Veranstaltungen; ein zweiter Klick klappt zu. Unterknoten stehen darunter, wenn der Knoten aufgeklappt ist.
- Klick auf „Alle aufklappen“ im Kopf der Karte → Alle Knoten des Baums klappen auf.
- Klick auf „Zuklappen“ im Kopf der Karte → Alle Knoten klappen zu; die Knoten der obersten Ebene bleiben als Zeilen sichtbar.
- Umschalter „Plan / Ist | Nur Ist“ im Kopf der Karte → Nur Ist blendet die Planzahlen und Abweichungen aus: in Knotenzeilen „von <Plan>“, auf den Seiten die Spalte Plan.
- Klick auf eine Kontozeile einer Seite → Das Kontenblatt der Position öffnet sich wie bisher aus der Liste (Übersicht → Kontenblatt); ein Festival öffnet seine Festtage. (leads to: Kontenblatt der Position)
- Klick auf eine Zeile der Veranstaltungen → Die Karte zeigt die Veranstaltung mit ihren Konten auf zwei Seiten.
- Klick auf „Position für <Knoten>“ im Leersatz eines aufgeklappten Knotens → Der bestehende Dialog „Position“ öffnet sich mit der Abteilung des Knotens vorgewählt; bei einer Mannschaft mit ihrer Abteilung (der Dialog kennt keine Mannschaften), beim Verein „vereinsweit“.
- Klick auf „Erneut laden“ in der Störung der Karte → Baum und Positionen werden erneut abgerufen.
- Umschalter „Nach Rubrik | Nach Seite“ im Kopf der Karte → Die Karte zeigt die gewählte Sicht; die Wahl wird je Verein im Browser gemerkt.
- Klick auf eine Buchungszeile → Die Detailansicht der Buchung öffnet sich; „Zurück zur Übersicht“ führt an dieselbe Stelle. (leads to: Detailansicht der Buchung)
- Klick auf „Erneut laden“ in der Störung der Buchungen eines Kontos → Die Buchungen dieses Kontos werden erneut abgerufen.
- Klick auf „Weitere <n> Buchungen“ unter den ersten 20 → Alle Buchungen des Kontos stehen in der Liste.
- Klick auf „Konten nach Organigramm“ oder den Knotennamen in der Krume → Der Baum erscheint wieder mit demselben Klappzustand. (leads to: zurück)

### Belegerfassung im Finance-Hub

Menu path: Finanzen → Belegerfassung

Purpose: Der Arbeitsplatz des Kassiers für alles, was als Beleg hereinkommt: zuordnen, buchen, Auslagen anerkennen und ausgleichen.

- Klick auf „Zur Buchhaltung“ → Wechsel in den Bereich Buchhaltung des Finance-Hubs. (leads to: Finance-Hub, Bereich Buchhaltung)
- Klick auf „<N> Buchungen ohne Beleg ansehen“ → Wechsel in die Buchhaltung, Offene Punkte gefiltert auf fehlende Belege. (leads to: Finance-Hub, Buchhaltung › Offene Punkte (fehlende Belege))
- Klick auf „Meine Auslagen“ → Wechsel in „Mein Bereich“ › Meine Auslagen des Vereins. (leads to: „Meine Auslagen (Web)“)
- Klick auf „Belege hochladen“ oder mobil der Kamera-Knopf der Hub-Hülle → Jede Datei wird in den Beleg-Eingang geladen und als Eingangsbeleg RECEIPT angelegt; die Analyse startet im Hintergrund.
- Klick auf „Erneut laden“ im Störungskasten → Liste und Kennzahlen werden neu abgerufen.
- Klick auf „Hier anhängen“ an einem Kandidaten → Die Datei wird in den Plan der Buchung umgehängt und dort als Beleg angehängt; der Eingangsbeleg ist erledigt.
- Klick auf „Doch neu buchen“ → Das Detail zeigt statt der Kandidaten den Entwurf (K2).
- Klick auf „Buchung anlegen“ im Entwurf → Eine manuelle Buchung mit dem Beleg entsteht; sie wartet auf die Freigabe einer zweiten Person.
- Klick auf „Anerkennen“ → Der Anspruch ist anerkannt und steht in „Offene Erstattungen“; gebucht wird noch nichts.
- Klick auf „Ablehnen …“ → Der Eingangsbeleg ist abgelehnt; die Datei bleibt als Nachweis im Eingang, das Mitglied kann nicht mehr zurückziehen.
- Klick auf die Event-Marke oder „Event angeben“ im Detail → Das Event des Belegs wird gesetzt, geändert oder entfernt; Kandidaten und Postenwahl richten sich neu danach.
- Klick auf „Noch einmal lesen“ → Der Beleg geht zurück in „Wird gelesen …“; das Ergebnis ersetzt das vorige.
- Klick auf „Ausgleichen“ in einer Zeile der offenen Erstattungen → Der Ausgleichsdialog öffnet sich, vorbelegt nach Wunschweg.
- Klick auf „Kopieren“ neben der Bankverbindung → Die IBAN liegt in der Zwischenablage für das Banking des Kassiers.
- Klick auf „Ausgleich buchen“ → Die Quittung wird in den Plan des Tages umgehängt und eine Ausgabe mit ihr gebucht; der Anspruch ist ausgeglichen, das Mitglied wird benachrichtigt.

<!-- /gen:docs web-app -->

## Commands and actions

<!-- gen:docs befehle -->

**finance**

- `cai.finance.01.plan_list` — list (read) · Scopes: `finance.read`
- `cai.finance.02.plan_show` — show (read) · Scopes: `finance.read`
- `cai.finance.03.plan_create` — create (change) · Scopes: `finance.write`
- `cai.finance.04.plan_update` — update (change) · Scopes: `finance.write`
- `cai.finance.05.plan_close` — close (change with confirmation) · Scopes: `finance.write`
- `cai.finance.07.plan_copy` — copy (change with confirmation) · Scopes: `finance.write`
- `cai.finance.08.position_list` — list (read) · Scopes: `finance.read`
- `cai.finance.09.position_create` — create (change) · Scopes: `finance.write`
- `cai.finance.10.position_show` — show (read) · Scopes: `finance.read`
- `cai.finance.11.position_update` — update (change) · Scopes: `finance.write`
- `cai.finance.12.position_delete` — delete (change with confirmation) · Scopes: `finance.write`
- `cai.finance.13.position_import_shopping` — import (change) · Scopes: `finance.write`
- `cai.finance.14.summary` — total, by_department (read) · Scopes: `finance.read`
- `cai.finance.15.entry_list` — list (read) · Scopes: `finance.read`
- `cai.finance.16.entry_create` — create (change) · Scopes: `finance.write`
- `cai.finance.17.entry_show` — show (read) · Scopes: `finance.read`
- `cai.finance.18.entry_update` — update (change with confirmation) · Scopes: `finance.write`
- `cai.finance.19.entry_delete` — delete (change with confirmation) · Scopes: `finance.write`
- `cai.finance.20.entry_approve` — approve (change with confirmation) · Scopes: `finance.write`
- `cai.finance.21.plan_period` — list, create, show, update, positions, position_create, summary, journal, entries_without_receipt, sphere_report, audit_check, audit_labels, audit_label_set, dashboard (read, change) · Scopes: `finance.read`, `finance.write`
- `cai.finance.22.plan_lifecycle` — close, next_period (change with confirmation) · Scopes: `finance.write`
- `cai.finance.23.settings` — show, update, four_eyes_off (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.24.money_account` — list, create, update, opening, opening_versions, cash_book, reconciliation, grants, grant_set, grant_revoke, transfers, transfer_show, transfer_create, transfer_reverse, shortfalls, shortfall_show, shortfall_versions, shortfall_assign, shortfall_resolve, shortfall_reopen, opening_correction_position, opening_correction, booking_accounts (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.25.entry_correction` — entry_create, entry_create_unplanned, reverse, receipt, versions, receipt_scan_create, receipt_candidates, receipt_attach, receipt_book, receipt_reject, receipt_event_set, receipt_withdraw, receipt_analyze, receipt_approve_claim, expense_claim_settle, receipt_file, position_link_set, position_link_remove, flow_link_set, flow_link_remove, classification, flow_versions, entry_reassign, tax_sphere, entry_vat, vat_default, objection_create, objections, objection_withdraw (change, change with confirmation, read) · Scopes: `finance.write`, `finance.read`
- `cai.finance.26.cash_report` — list, create, show, submit, reject, entries, deviations, approve_entries, approve, tax_report (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.27.department_transfer` — list, account_choices, show, create, confirm, reject, withdraw, reverse (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.28.plan_result` — result, reconciliation, open_items, open_item_create, open_item_update, open_item_delete, resolutions, resolution_create, resolution_update, resolution_delete (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.29.procedure_doc` — show, version, save (read, change) · Scopes: `finance.read`, `finance.write`
- `cai.finance.30.audit_export` — list, create, download, package, packages (read, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.31.finance_views` — receipt_inbox, receipt_scan, event, event_reconciliation, series_comparison, department_history, link_options, event_links, event_link_view, location_links, analysis_ranking, analysis_target, object (read) · Scopes: `finance.read`
- `cai.finance.32.investment_plan` — list, create, show, update, delete, dashboard, feasibility, funding_summary, loan_details, flow, take_over, coverage, liquidity, loan_instalments, project_versions (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.33.investment_item` — list, create, update, delete, complete, reopen, final_cost (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.34.investment_funding` — list, create, update, delete, loan_show, loan_create, loan_update, funding_case_create, funding_case_show, funding_case_update, decisions, decision_create, loan_schedule, instalment_book (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.35.investment_scenario` — list, create, from_template, show, update, delete, auto_generate, cashflow_list, cashflow_create, cashflow_update, cashflow_delete (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.36.budget_organigram` — tree, frame_set, frame_versions, statement, rubrics, rubric_create, rubric_update, rubric_delete, position_split (read, change with confirmation, change) · Scopes: `finance.read`, `finance.write`
- `cai.finance.37.budget_season` — seasons, season_tree, season_frame_set, season_frame_versions, frame_proposal (read, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.38.entry_detail` — entry, open_items (read) · Scopes: `finance.read`
- `cai.finance.39.budget_period` — show, set, tree, frame_set, frame_versions, statement, window_position_create, window_position_update (read, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.40.crypto` — status, devices, device_register, device_revoke, grant_mine, unlock, waiting_devices, grant_add (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.41.receipt_upload` — upload (change) · Scopes: `finance.write`, `files.import`, `files.write`
- `cai.finance.42.tax_profile` — list, show, set, recalculate (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.43.tax_values` — list (read) · Scopes: `club.read`
- `cai.finance.45.payment_date_probe` — report (read) · Scopes: `finance.read`
- `cai.finance.46.payment_date` — show, set, note (read, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.47.document_group` — show, create, add, replace, remove, dissolve, approve, reverse, note (read, change with confirmation, change) · Scopes: `finance.read`, `finance.write`
- `cai.finance.48.audit_assignment` — list, create, end, notice, reissue, extend, device_remove, access_summary, access_events, candidates (read, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.49.tax_clarification` — list, show, versions, resolve, reopen (read, change with confirmation, change) · Scopes: `finance.read`, `finance.write`
- `cai.finance.50.tax_declaration` — list, show, create, update, delete (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
- `cai.finance.51.input_tax_key` — list, show, turnover_suggestion, create, update, delete, finalize (read, change, change with confirmation) · Scopes: `finance.read`, `finance.write`
<!-- /gen:docs -->

## Errors

- `CONFLICT` — the year is closed; the service rejects changes to positions and entries until it
  is reopened. For the tax profile the reason is `tax_profile_year_closed`: the year, or a later
  closed year that takes over this profile, is closed. When recalculating, `CONFLICT` also means:
  the tax profile changed since the preview; call again and check the new preview. For `set`,
  `tax_profile_read_failed` or `tax_profile_stored_invalid` means the stored profile could not be
  read or taken over beforehand; nothing was written. `tax_profile_needs_v2` means the year holds
  tax profile v2 facts the current form cannot show (such as a change of taxation within the
  year); the club's data stayed unchanged. More: `comvenio help fehler CONFLICT`.
- `USAGE_ERROR` — the CLI checks before calling: an amount is not a whole number of cents (`45.50`),
  an entry is neither income nor expense or both, `--year` or an id is missing. Nothing was sent.
  More: `comvenio help fehler USAGE_ERROR`.
- `VALIDATION_FAILED` — the service rejects the input, for example because a required field is
  missing or a value does not fit. For the tax profile the reason names the rule:
  `tax_profile_share_invalid` (a share only with `PARTIAL`, then 1–9999),
  `tax_profile_regime_input_tax` (small business or only exempt sales require `input_tax` `NONE`),
  `tax_profile_opt_out_invalid` (a waiver only with `REGULAR` and not after the year),
  `tax_profile_vat_id_invalid` (the VAT id does not fit the pattern). For the payment day probe
  the reason is `payment_date_probe_filter_unknown` (account or plan unknown or not of this club)
  or `payment_date_probe_too_large` (more than 50,000 pairs; narrow it by account or plan). More:
  `comvenio help fehler VALIDATION_FAILED`.
- `NOT_FOUND` — plan, position or entry are not known under the given identifier, or there is
  neither an own nor an earlier tax profile for the year (reason `tax_profile_missing`). More:
  `comvenio help fehler NOT_FOUND`.
- `PERMISSION_DENIED` — the club role does not allow the accounting action. More:
  `comvenio help fehler PERMISSION_DENIED`.

A backend error is not an empty result: the CLI returns it with a non-zero exit code.
