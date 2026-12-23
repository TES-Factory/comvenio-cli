// `comvenio finance run audit-assignment …` (finance-audit-assignment v2 § 12): the options and the
// ids behind the operation become the input of cai.finance.48.audit_assignment. --input and --file
// keep working; an option overwrites the single field of the input it names.
import type { FinanceCommandOpts } from "./finance.ts";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

export const AUDIT_AREA = "audit-assignment";
type AuditOption = "plan" | "name" | "email" | "appointmentBasis" | "until" | "confirmSimilarName" | "kinds";
const FLAGS: Readonly<Record<AuditOption, string>> = {
  plan: "--plan", name: "--name", email: "--email", appointmentBasis: "--appointment-basis", until: "--until",
  confirmSimilarName: "--confirm-similar-name", kinds: "--kinds",
};
const OPTIONS_OF: Readonly<Record<string, readonly AuditOption[]>> = {
  create: ["plan", "name", "email", "appointmentBasis", "until", "confirmSimilarName"], candidates: ["plan"], extend: ["until"], list: ["kinds"], access_events: ["kinds"],
};
/** The ids an operation takes behind its name, in this order. */
const IDS_OF: Readonly<Record<string, readonly string[]>> = {
  end: ["assignment_id"], notice: ["assignment_id"], reissue: ["assignment_id"], extend: ["assignment_id"],
  access_summary: ["assignment_id"], access_events: ["assignment_id"], device_remove: ["assignment_id", "device_id"],
};
const ID_NAMES: Readonly<Record<string, string>> = { assignment_id: "<id>", device_id: "<device_id>" };

/** `access-summary` as the contract writes it; the action spells it access_summary. */
export function auditOperation(operation: string): string { return operation.replaceAll("-", "_"); }

/**
 * The options of this file and ids behind the operation, given to another command: refused before
 * the sign-in instead of ignored. --name belongs to position-create as well and is checked in auditInput.
 */
export function assertAuditOptions(action: string, area: string | undefined, opts: FinanceCommandOpts, ids: readonly string[] = []): void {
  if (action === "run" && area === AUDIT_AREA) return;
  for (const option of ["email", "appointmentBasis", "until", "confirmSimilarName", "kinds", "plan"] as const) {
    if (opts[option] !== undefined) throw new Error(`${FLAGS[option]} gilt nur für finance run ${AUDIT_AREA}.`);
  }
  if (action === "run" && ids.length > 0) {
    throw new Error(`Unerwartete Angabe hinter der Operation: ${ids.join(" ")}. Kennungen nimmt hier nur finance run ${AUDIT_AREA}; sonst gehören sie in --input.`);
  }
}

/**
 * Name, e-mail and appointment as they were typed: the command line parser turns a bare number into
 * a Number ("0815" becomes 815), but each of them is text for the service.
 */
export function auditTextOptions(opts: FinanceCommandOpts, rawArgs: readonly string[]): FinanceCommandOpts {
  const typed = { ...opts };
  for (const option of ["name", "email", "appointmentBasis"] as const) {
    const value: unknown = opts[option];
    if (typeof value !== "number") continue;
    const flag = FLAGS[option];
    let text = String(value);
    for (const [index, arg] of rawArgs.entries()) {
      if (arg === flag) text = rawArgs[index + 1] ?? text;
      else if (arg.startsWith(`${flag}=`)) text = arg.slice(flag.length + 1);
    }
    typed[option] = text;
  }
  return typed;
}

/** The input of one operation; everything that is missing or out of place ends here, before any call. */
export function auditInput(operation: string, given: JsonObject, opts: FinanceCommandOpts, ids: readonly string[]): JsonObject {
  const command = `finance run ${AUDIT_AREA} ${operation.replaceAll("_", "-")}`;
  const allowed = OPTIONS_OF[operation] ?? [];
  for (const option of Object.keys(FLAGS) as AuditOption[]) {
    if (opts[option] !== undefined && !allowed.includes(option)) throw new Error(`${FLAGS[option]} gilt nicht für ${command}.`);
  }
  const fields = IDS_OF[operation] ?? [];
  if (ids.length > fields.length) throw new Error(`Unerwartete Angabe hinter ${command}: ${ids.slice(fields.length).join(" ")}.`);
  const input: JsonObject = { ...given };
  for (const [index, field] of fields.entries()) {
    if (ids[index] !== undefined) input[field] = ids[index]!;
    if (typeof input[field] !== "string") throw new Error(`${command} braucht ${fields.map((name) => ID_NAMES[name]).join(" ")}; es fehlt ${ID_NAMES[field]}.`);
  }
  if (opts.plan !== undefined) input.finance_plan_id = opts.plan;
  if (opts.until !== undefined) input.valid_until = opts.until;
  if (opts.kinds !== undefined) input.kinds = String(opts.kinds).split(",").map((kind) => kind.trim().toUpperCase()).filter((kind) => kind !== "");
  if (opts.name !== undefined || opts.email !== undefined) {
    const auditor = input.auditor !== null && typeof input.auditor === "object" && !Array.isArray(input.auditor) ? input.auditor : {};
    input.auditor = { ...auditor, ...(opts.name === undefined ? {} : { name: opts.name }), ...(opts.email === undefined ? {} : { email: opts.email }) };
  }
  if (opts.appointmentBasis !== undefined) input.appointment_basis = opts.appointmentBasis;
  if (opts.confirmSimilarName) input.confirm_similar_name = true;
  if ((operation === "candidates" || operation === "create") && typeof input.finance_plan_id !== "string") throw new Error(`${command} braucht den Plan: --plan <id>.`);
  if ((operation === "create" || operation === "extend") && typeof input.valid_until !== "string") throw new Error(`${command} braucht den letzten Tag mit Zugang: --until <JJJJ-MM-TT>.`);
  return input;
}
