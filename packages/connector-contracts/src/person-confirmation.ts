/**
 * Critical steps a typed CLI command confirms by itself, unless their effects leave that to a person
 * (finanz-fluss v1.6 § 2.10 no. 1, v1.7 § 5). The CLI stops there after the preview. A CLI from before that rule
 * would confirm all the same, so the connector offers it no confirmation: every write of a CLI that stops says so in
 * `params._meta`, and a call without it is refused with CLI_UPDATE_REQUIRED. Both sides read the rule here.
 */
export const PERSON_BY_EFFECTS: ReadonlySet<string> = new Set([
  "cai.finance.25.entry_correction:reverse",
  "cai.finance.24.money_account:transfer_reverse",
  "cai.finance.27.department_transfer:reverse",
  // The receipt of a member's claim pays it with an entry that is booked already; no payout follows.
  "cai.finance.25.entry_correction:receipt_attach",
]);
/** Critical steps that stop for a person whatever their effects say. The last CLI without the rule does not know them and confirms them by itself. */
export const PERSON_ALWAYS: ReadonlySet<string> = new Set([
  "cai.finance.25.entry_correction:receipt_approve_claim", "cai.finance.25.entry_correction:expense_claim_settle",
  "cai.finance.48.audit_assignment:extend", "cai.finance.23.settings:four_eyes_off",
]);
/** Reason of the connector's refusal, with a fixed sentence in PUBLIC_REASON_SENTENCES. */
export const CLI_UPDATE_REQUIRED = "cli_update_required";

const CLI_META = "comvenio/cli";
/** What a CLI with this rule sends in `params._meta` of a tools/call. */
export const CLI_CALL_META = { [CLI_META]: { stops_for_person: true } } as const;

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

/** Whether the `_meta` of a call says that its CLI stops for a person. */
export function cliStopsForPerson(meta: unknown): boolean {
  return record(record(meta)?.[CLI_META])?.stops_for_person === true;
}

/**
 * Whether a person confirms this step (`<action_id>:<operation>`): its effects name closed plans, say that the
 * receipt of the call is not stored (F-28), or that an entry pays a member's claim. A connector that sends no effects
 * for a step decided by them leaves it open, and then a person confirms too.
 */
export function leftToPerson(step: string, effects: unknown): boolean {
  if (!Array.isArray(effects)) return PERSON_BY_EFFECTS.has(step);
  return effects.map(record).some((effect) => effect !== null
    && (effect.type === "claim_payment" || effect.receipt_stored === false || (Array.isArray(effect.closed_plan_ids) && effect.closed_plan_ids.length > 0)));
}

/** Whether the CLI behind this `_meta` would confirm a step by itself that is left to a person: it gets no confirmation. */
export function needsNewerCli(step: string, effects: unknown, meta: unknown): boolean {
  return !cliStopsForPerson(meta) && (PERSON_ALWAYS.has(step) || (PERSON_BY_EFFECTS.has(step) && leftToPerson(step, effects)));
}
