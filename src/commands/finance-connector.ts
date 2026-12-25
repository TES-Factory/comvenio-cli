// `comvenio finance` über die OAuth-Anmeldung (2026-09-23).
//
// Die Browser-Anmeldung ist der einzige Anmeldeweg des CLI (geraetetoken-abbau-04).
// `comvenio finance` läuft über die typisierten Connector-Aktionen (K14 und der vollständige Finance Hub,
// cai.finance.01–35) — dieselben Prüfungen wie für einen KI-Agenten: Verein und
// Abteilung aus dem Grant, Vorprüfung fremder Kennungen, Bestätigung.
//
// BESTÄTIGUNG: Kritische Schritte (Abschluss, Übernahme, Storno, Freigabe eines
// Kassenberichts, Prüfexport, Löschen) antworten zuerst mit einer Vorschau. Das
// CLI bestätigt sie selbst — der Befehl, den ein Mensch eintippt, IST seine
// Bestätigung. Die Vorschau steht mit `--json` in der Ausgabe; `--no-confirm`
// hält vor der Bestätigung an und gibt sie aus. Ausnahmen: Das Nachrechnen der Umsatzsteuer
// eines Jahres (`run tax-profile recalculate`), die Klärung eines Fehlbetrags von Hand
// (`run money-account shortfall_resolve`) und jeder kritische Schritt an Zahlungstag und
// Beleggruppe (`run payment-date …`, `run document-group …`) enden immer mit der Vorschau und dem
// Befehl `comvenio action confirm …` — die Bestätigung gibt der Mensch ausdrücklich.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { CliConnectorClient } from "../mcp/client.ts";
import { readJsonFile } from "../util/file.ts";
import { readInputObject } from "../util/input.ts";
import type { FinanceCommandOpts } from "./finance.ts";
import { AUDIT_AREA, assertAuditOptions, auditInput, auditOperation } from "./finance-audit.ts";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

/** Die Hub-Bereiche, wie sie im CLI heißen, und ihre Aktion. */
export const FINANCE_AREAS: Record<string, string> = {
  "plan-period": "cai.finance.21.plan_period",
  "plan-lifecycle": "cai.finance.22.plan_lifecycle",
  settings: "cai.finance.23.settings",
  "money-account": "cai.finance.24.money_account",
  entry: "cai.finance.25.entry_correction",
  "cash-report": "cai.finance.26.cash_report",
  transfer: "cai.finance.27.department_transfer",
  result: "cai.finance.28.plan_result",
  "procedure-doc": "cai.finance.29.procedure_doc",
  "audit-export": "cai.finance.30.audit_export",
  views: "cai.finance.31.finance_views",
  "investment-plan": "cai.finance.32.investment_plan",
  "investment-item": "cai.finance.33.investment_item",
  "investment-funding": "cai.finance.34.investment_funding",
  "investment-scenario": "cai.finance.35.investment_scenario",
  // budget-organigramm-04: Baum, Rahmen, Abrechnung, Rubriken, Aufteilen.
  budget: "cai.finance.36.budget_organigram",
  // budget-saison-03: Saisons, Saisonbaum, Saisonrahmen, Vorschlag.
  season: "cai.finance.37.budget_season",
  // buchhaltung-13-04: Buchung im Detail und offene Punkte.
  detail: "cai.finance.38.entry_detail",
  // bereich-als-sicht-04: Zeitraum der Abteilung, Sicht, Rahmen, Abrechnung, Posten im Fenster.
  period: "cai.finance.39.budget_period",
  // steuerprofil v1 § 7: tax profile per year (set, recalculate) and the tax values.
  "tax-profile": "cai.finance.42.tax_profile",
  "tax-values": "cai.finance.43.tax_values",
  // steuerprofil v2.5 § H.2: the read-only D15 probe of the payment dates (operation report).
  "payment-date-probe": "cai.finance.45.payment_date_probe",
  // finance-payment-notes-cli v1 § 1: payment day and chain of notes of an entry, payment groups.
  "payment-date": "cai.finance.46.payment_date",
  "document-group": "cai.finance.47.document_group",
  // finance-audit-assignment v1 § 8, v1.3 § 5, v1.4 § 2: assign a member a budget year to audit
  // (list, candidates, create, end, notice); v2 § 12: also a person without an account (reissue,
  // extend, device-remove, access-summary, access-events; finance-audit.ts).
  "audit-assignment": "cai.finance.48.audit_assignment",
  // steuerprofil v2.4 § C, v2 § 5, v2.2 § A: clarification cases, declarations towards the tax office,
  // input tax allocation keys.
  "tax-clarification": "cai.finance.49.tax_clarification",
  "tax-declaration": "cai.finance.50.tax_declaration",
  "input-tax-key": "cai.finance.51.input_tax_key",
};

// Critical steps the typed command does NOT confirm by itself: the person sees the preview and
// confirms it with `comvenio action confirm`, as after `action call` (steuerprofil, second
// reading 6086287a finding 3 — the recalculation rewrites the VAT of a whole year).
// finance-payment-notes-cli v1 § 4.3: every critical step of the payment day and the payment groups
// (a day ENTERED for good, a link never deleted, a group fixed, reversed or dissolved), and the
// manual resolution of a cash shortfall case, which then stops blocking the close of the year.
const EXPLICIT_CONFIRMATION = new Set<string>([
  "cai.finance.42.tax_profile:recalculate",
  "cai.finance.24.money_account:shortfall_resolve",
  // finance-opening-correction v1 § 8: a correction of a fixed opening balance is a booking that is
  // only reversed, never changed; it stops after the preview (figures, following years, purpose).
  "cai.finance.24.money_account:opening_correction",
  "cai.finance.46.payment_date:set", "cai.finance.46.payment_date:note",
  "cai.finance.47.document_group:create", "cai.finance.47.document_group:add", "cai.finance.47.document_group:replace",
  "cai.finance.47.document_group:dissolve", "cai.finance.47.document_group:approve", "cai.finance.47.document_group:reverse",
  "cai.finance.47.document_group:note",
  // finance-audit-assignment v1 § 3: a new assignment opens a whole year to a person; it stops after
  // the preview, a person confirms it. Ending is the command itself, like a revoked grant.
  "cai.finance.48.audit_assignment:create",
  // v2 § 2.2 no. 10: the same for more time.
  "cai.finance.48.audit_assignment:extend",
  // v2 § 12: one person could then hand out the code and approve the device; a person confirms it.
  "cai.finance.23.settings:four_eyes_off",
  // steuerprofil v2.4 § C.6, v2.2 § A.1: closing a case by hand and finalizing an input tax key
  // (the key is unchangeable afterwards) stop after the preview; a person confirms them.
  "cai.finance.49.tax_clarification:resolve", "cai.finance.51.input_tax_key:finalize",
  // finanz-fluss v1.2: moving a project link or an entry stops after the preview (Gegenlesen 1b519f34, 1).
  "cai.finance.25.entry_correction:flow_link_set", "cai.finance.25.entry_correction:flow_link_remove",
  "cai.finance.25.entry_correction:entry_reassign",
  // belegerfassung-03 § 4.4, -05 § 4.3: approving a claim and recording its payout; with not_paid_by the preview asks a person whether an entry paid it already.
  "cai.finance.25.entry_correction:receipt_approve_claim", "cai.finance.25.entry_correction:expense_claim_settle",
  // finanz-fluss v1.3: a funding case, a decision (it opens the repayment in the club plan) and an
  // instalment booking stop after the preview; a person confirms them.
  "cai.finance.34.investment_funding:funding_case_create", "cai.finance.34.investment_funding:funding_case_update",
  "cai.finance.34.investment_funding:decision_create", "cai.finance.34.investment_funding:instalment_book",
]);
// Areas that belong to the club as a whole: --department has no meaning there and is refused
// instead of ignored (second reading 6086287a finding 6; finance-payment-notes-cli v1 § 1).
const CLUB_WIDE_AREAS = new Set<string>(["tax-profile", "payment-date-probe", "payment-date", "document-group", "audit-assignment", "tax-clarification", "tax-declaration", "input-tax-key"]);

/**
 * --idempotency-key where nothing takes it: refused before the sign-in (Gegenlesen eb0c91a9, 2).
 * The device key steps (pair, unpair, grant) write in several steps with keys of their own, key-status
 * and belege only read, and finance pruefung writes only with --kennzeichnen.
 */
export function assertKeyOptionTaken(action: string, opts: Pick<FinanceCommandOpts, "idempotencyKey" | "kennzeichnen">): void {
  if (opts.idempotencyKey === undefined) return;
  // grant makes a new grant_id and a new sealed grant on every run: a fixed key would replay or
  // refuse instead of granting (finance-key-grant-cli v1 § 3).
  const takesNoKey = action === "pair" || action === "unpair" || action === "key-status" || action === "grant" || action === "belege"
    || (action === "pruefung" && !opts.kennzeichnen);
  if (takesNoKey) {
    throw new Error(`--idempotency-key gilt nicht für finance ${action}${action === "pruefung" ? " ohne --kennzeichnen" : ""} — nur finance run, die Kurzbefehle und finance pruefung --kennzeichnen nehmen einen festen Schlüssel.`);
  }
}

// Operations of mixed areas that belong to the club as a whole: finanz-fluss v1.3 B10 (every
// operation of stage Z4.2). The hub sends no department for them, so --department would silently
// read the whole club (Gegenlesen 704caf8d..51b24773, 10).
export const CLUB_WIDE_OPERATIONS = new Set<string>([
  "investment-plan:coverage", "investment-plan:liquidity", "investment-plan:loan_instalments", "investment-plan:project_versions",
  "investment-item:final_cost",
  "investment-funding:funding_case_create", "investment-funding:funding_case_show", "investment-funding:funding_case_update",
  "investment-funding:decisions", "investment-funding:decision_create", "investment-funding:loan_schedule", "investment-funding:instalment_book",
  // The receipt inbox and its claims take the club-wide right only.
  "entry:receipt_analyze", "entry:receipt_approve_claim", "entry:expense_claim_settle",
]);

/**
 * --department for a club-wide area or operation: refused, before the sign-in or the key store is
 * touched. With the input (runHub) also the second way to the final costs: `investment-item
 * complete` with data.final_cost_cents writes them like final_cost (Gegenlesen 51b24773..1aba4c74, 11).
 */
export function assertClubWideOptions(area: string | undefined, opts: Pick<FinanceCommandOpts, "department">, operation?: string, input?: JsonObject): void {
  if (opts.department === undefined || area === undefined) return;
  if (CLUB_WIDE_AREAS.has(area)) {
    throw new Error(`finance run ${area} gilt für den ganzen Verein — --department ist hier nicht zulässig.`);
  }
  if (operation !== undefined && CLUB_WIDE_OPERATIONS.has(`${area}:${operation}`)) {
    throw new Error(`finance run ${area} ${operation} gilt für den ganzen Verein — --department ist hier nicht zulässig.`);
  }
  if (area === "investment-item" && operation === "complete" && input !== undefined && hasFinalCost(input)) {
    throw new Error("finance run investment-item complete mit data.final_cost_cents setzt Schlusskosten für den ganzen Verein — --department ist hier nicht zulässig.");
  }
}
function hasFinalCost(input: JsonObject): boolean {
  const data = input.data;
  return data !== null && typeof data === "object" && !Array.isArray(data) && data.final_cost_cents !== undefined && data.final_cost_cents !== null;
}

// Actions that read no data of the club: the tax values are law (steuerprofil v1 § 2), so
// the sign-in suffices and the device key of the club stays out of it.
const UNLOCK_FREE_ACTIONS = new Set<string>(["cai.finance.43.tax_values"]);

/** Whether a call needs the club's finance data open (Datenhoheit Stufe 2, AK-08). */
export function needsFinanceUnlock(actionId: string | undefined): boolean {
  return actionId !== undefined && actionId.startsWith("cai.finance.") && !UNLOCK_FREE_ACTIONS.has(actionId);
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** preview_id und confirmation_token, wo immer die Antwort sie trägt (Widget). */
export function findConfirmation(value: unknown): { preview_id: string; confirmation_token: string } | null {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findConfirmation(entry);
      if (found) return found;
    }
    return null;
  }
  if (!isObject(value)) return null;
  if (typeof value.preview_id === "string" && typeof value.confirmation_token === "string") {
    return { preview_id: value.preview_id, confirmation_token: value.confirmation_token };
  }
  for (const entry of Object.values(value)) {
    const found = findConfirmation(entry);
    if (found) return found;
  }
  return null;
}

const confirmCommand = (challenge: { preview_id: string; confirmation_token: string }, key: string) =>
  `comvenio action confirm --preview-id ${challenge.preview_id} --confirmation-token=${challenge.confirmation_token} --idempotency-key ${key}`;

/**
 * finanz-fluss v1.6 § 2.10 no. 1, v1.7 § 5: a step that changes a closed year needs the same confirmation as a note.
 * The effects name its plans (closed_plan_ids), or say that the receipt of the call is not stored (F-28): then the
 * typed command stops after the preview, and a person confirms what it says.
 */
function needsPerson(effects: unknown): boolean {
  return Array.isArray(effects) && effects.some((effect) => isObject(effect)
    && (effect.receipt_stored === false || (Array.isArray(effect.closed_plan_ids) && effect.closed_plan_ids.length > 0)));
}

export async function callFinance(
  client: CliConnectorClient,
  actionId: string,
  input: JsonObject,
  options: { write: boolean; confirm?: boolean; key?: string },
): Promise<JsonObject> {
  // Lesen braucht keinen Schlüssel; Schreiben einen stabilen, damit die
  // Bestätigung dieselbe Anfrage meint. A caller's own key makes a retry
  // replay the first result instead of acting twice.
  const key = options.write ? options.key ?? randomUUID() : undefined;
  const first = await client.callAction({ action_id: actionId, input: input as never, ...(key ? { idempotency_key: key } : {}) }) as JsonObject;
  const challenge = findConfirmation(first);
  // A confirmation widget without a credential must never pass as done.
  if (!challenge && first.widget === "confirmation") {
    throw new Error("Der Schritt verlangt eine Bestätigung, die Antwort trägt aber kein Bestätigungs-Token — nichts wurde ausgeführt.");
  }
  if (!challenge || !key) return first;
  if (options.confirm === false) return { confirmation_required: true, idempotency_key: key, ...first };
  // receipt_attach with the receipt of a member's claim pays it, no payout follows: a person confirms. The effects say
  // which receipt it is; a server that does not send them leaves it open, and then a person confirms too.
  const attaches = actionId === "cai.finance.25.entry_correction" && input.operation === "receipt_attach";
  const paysClaim = Array.isArray(first.preview_effects) ? first.preview_effects.some((effect) => isObject(effect) && effect.type === "claim_payment") : attaches;
  if (paysClaim || needsPerson(first.preview_effects)) {
    return { confirmation_required: true, idempotency_key: key, ...first, next_step: confirmCommand(challenge, key) };
  }
  return await client.confirm({ ...challenge, idempotency_key: key }) as JsonObject;
}

function cents(value: string | undefined, field: string): number | undefined {
  if (value === undefined || value === "") return undefined;
  const zahl = Number(value);
  if (!Number.isInteger(zahl)) throw new Error(`${field} muss eine ganze Zahl in Cent sein (war: ${value}). 12,50 € sind 1250.`);
  return zahl;
}
function year(opts: FinanceCommandOpts, action: string): number {
  const jahr = Number(opts.year);
  if (!opts.year || !Number.isInteger(jahr)) throw new Error(`finance ${action} benötigt --year <jahr>.`);
  return jahr;
}
function need(id: string | undefined, action: string, kind: string): string {
  if (!id) throw new Error(`finance ${action} benötigt eine ${kind}.`);
  return id;
}
function compact(value: Record<string, Json | undefined>): JsonObject {
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, Json] => entry[1] !== undefined));
}
function fileInput(opts: FinanceCommandOpts): JsonObject {
  if (!opts.file) return {};
  const value = readJsonFile<unknown>(opts.file);
  if (!isObject(value)) throw new Error("--file muss ein JSON-Objekt enthalten.");
  return value;
}

/**
 * `--club` under the OAuth login: the grant decides the club, so a different
 * one must fail instead of being ignored. It was ignored silently — a read
 * "for club X" returned the grant's club and looked like X's data.
 */
export function checkClubChoice(requested: string | undefined, grantClub: string | undefined): void {
  if (requested === undefined || requested === grantClub) return;
  throw new Error(
    `--club ${requested} wirkt unter der OAuth-Anmeldung nicht: Der Verein kommt aus der Anmeldung`
    + ` (${grantClub ?? "unbekannt"}). Für einen anderen Verein mit "comvenio login" dort anmelden.`,
  );
}

/**
 * Die klassischen finance-Befehle auf die Connector-Aktionen. `club_id` fehlt
 * mit Absicht: Der Verein kommt aus dem OAuth-Grant, nie aus der Eingabe.
 */
export function mapClassic(action: string, id: string | undefined, opts: FinanceCommandOpts): { actionId: string; input: JsonObject; write: boolean } {
  switch (action) {
    case "plan":
    case "plan-list":
      return { actionId: "cai.finance.01.plan_list", input: { limit: 100 }, write: false };
    case "plan-show":
      return { actionId: "cai.finance.02.plan_show", input: { year: year(opts, action) }, write: false };
    case "plan-create":
      return { actionId: "cai.finance.03.plan_create", write: true, input: compact({ ...fileInput(opts), year: year(opts, action), available_capital_cents: cents(opts.capital, "--capital"), notes: opts.notes }) };
    case "plan-update":
      return { actionId: "cai.finance.04.plan_update", write: true, input: { year: year(opts, action), changes: compact({ ...fileInput(opts), available_capital_cents: cents(opts.capital, "--capital"), notes: opts.notes, status: opts.status }) } };
    case "plan-close":
      return { actionId: "cai.finance.05.plan_close", write: true, input: compact({ year: year(opts, action), force: opts.force === true, note: opts.notes }) };
    case "plan-reopen":
      throw new Error("plan-reopen verlangt eine Plattformrolle und läuft nicht über die OAuth-Anmeldung des CLI.");
    case "plan-copy":
      return { actionId: "cai.finance.07.plan_copy", write: true, input: compact({ year: year(opts, action), source_year: Number(need(id, action, "Quelljahr")), include_non_recurring: opts.includeNonRecurring === true, position_ids: opts.positions ? opts.positions.split(",").map((part) => part.trim()).filter(Boolean) : undefined }) };
    case "position-list":
      return { actionId: "cai.finance.08.position_list", input: compact({ year: year(opts, action), department_id: opts.department, limit: 200 }), write: false };
    case "position-create":
      return { actionId: "cai.finance.09.position_create", write: true, input: compact({ ...fileInput(opts), year: year(opts, action), name: opts.name, category: opts.category, department_id: opts.department, revenue_planned_cents: cents(opts.revenue, "--revenue"), expense_planned_cents: cents(opts.expense, "--expense"), comment: opts.notes }) };
    case "position-show":
      return { actionId: "cai.finance.10.position_show", input: { position_id: need(id, action, "Positions-ID") }, write: false };
    case "position-update":
      return { actionId: "cai.finance.11.position_update", write: true, input: { position_id: need(id, action, "Positions-ID"), changes: compact({ ...fileInput(opts), name: opts.name, category: opts.category, department_id: opts.department, revenue_planned_cents: cents(opts.revenue, "--revenue"), expense_planned_cents: cents(opts.expense, "--expense"), comment: opts.notes }) } };
    case "position-delete":
      return { actionId: "cai.finance.12.position_delete", input: { position_id: need(id, action, "Positions-ID") }, write: true };
    case "position-import-shopping":
      return { actionId: "cai.finance.13.position_import_shopping", input: { position_id: need(id, action, "Positions-ID"), overwrite: opts.overwrite === true }, write: true };
    case "summary":
      return opts.department
        ? { actionId: "cai.finance.14.summary", input: { operation: "by_department", year: year(opts, action), department_id: opts.department }, write: false }
        : { actionId: "cai.finance.14.summary", input: { operation: "total", year: year(opts, action) }, write: false };
    case "entry-list":
      return { actionId: "cai.finance.15.entry_list", input: compact({ position_id: need(id, action, "Positions-ID"), source_type: opts.sourceType, limit: 200 }), write: false };
    case "entry-create": {
      // Über den Hub, nicht über cai.finance.16: Nur dort gehen Geldkonto und
      // Eigenbeleg-Begründung mit, ohne die ein GoBD-Verein nicht bucht.
      const data = compact({
        ...fileInput(opts),
        description: opts.description,
        revenue_cents: cents(opts.revenue, "--revenue"),
        expense_cents: cents(opts.expense, "--expense"),
        booking_date: opts.date,
        notes: opts.notes,
        money_account_id: opts.account,
        receipt_exemption_reason: opts.receiptReason,
      });
      const einnahme = data.revenue_cents != null;
      if (einnahme === (data.expense_cents != null)) throw new Error("finance entry-create: Genau eines von --revenue und --expense angeben.");
      return { actionId: "cai.finance.25.entry_correction", input: { operation: "entry_create", position_id: need(id, action, "Positions-ID"), data }, write: true };
    }
    // belegerfassung-01/-03: the receipt inbox. Uploading a file went over the
    // device token to the content-service and left with it (geraetetoken-abbau-04).
    case "beleg-liste":
      return { actionId: "cai.finance.31.finance_views", input: compact({ operation: "receipt_inbox", status: opts.status }), write: false };
    case "beleg-show":
      return { actionId: "cai.finance.31.finance_views", input: { operation: "receipt_scan", scan_id: need(id, action, "Beleg-ID") }, write: false };
    case "beleg-kandidaten":
      return { actionId: "cai.finance.25.entry_correction", input: { operation: "receipt_candidates", scan_id: need(id, action, "Beleg-ID") }, write: false };
    case "beleg-anhaengen":
      if (!opts.entry) throw new Error("finance beleg-anhaengen: --entry <buchungs-id> angeben.");
      return { actionId: "cai.finance.25.entry_correction", input: { operation: "receipt_attach", scan_id: need(id, action, "Beleg-ID"), data: { entry_id: opts.entry } }, write: true };
    case "beleg-event": {
      // belegerfassung-10: --event <id> sets or changes, --none removes.
      if (Boolean(opts.event) === Boolean(opts.none)) throw new Error("finance beleg-event: Genau eines von --event <event-id> und --none angeben.");
      return { actionId: "cai.finance.25.entry_correction", input: { operation: "receipt_event_set", scan_id: need(id, action, "Beleg-ID"), data: { event_id: opts.none ? null : opts.event ?? null } }, write: true };
    }
    case "beleg-buchen": {
      const einnahme = cents(opts.revenue, "--revenue");
      const ausgabe = cents(opts.expense, "--expense");
      if ((einnahme == null) === (ausgabe == null)) throw new Error("finance beleg-buchen: Genau eines von --revenue und --expense angeben.");
      // belegerfassung-10 TD-15: --event-posten books on the event's main position, created when missing.
      if (Boolean(opts.position) === Boolean(opts.eventPosten)) throw new Error("finance beleg-buchen: Genau eines von --position <positions-id> und --event-posten angeben.");
      if (!opts.date) throw new Error("finance beleg-buchen: --date <YYYY-MM-DD> angeben.");
      const data = compact({
        ...fileInput(opts),
        position_id: opts.position,
        create_event_position: opts.eventPosten ? true : undefined,
        money_account_id: opts.account,
        booking_date: opts.date,
        amount_cents: einnahme ?? ausgabe,
        direction: einnahme != null ? "REVENUE" : "EXPENSE",
        description: opts.description,
      });
      return { actionId: "cai.finance.25.entry_correction", input: { operation: "receipt_book", scan_id: need(id, action, "Beleg-ID"), data }, write: true };
    }
    case "beleg-ablehnen":
      return { actionId: "cai.finance.25.entry_correction", input: { operation: "receipt_reject", scan_id: need(id, action, "Beleg-ID"), data: compact({ reason: opts.reason }) }, write: true };
    case "beleg-zurueckziehen":
      return { actionId: "cai.finance.25.entry_correction", input: { operation: "receipt_withdraw", scan_id: need(id, action, "Beleg-ID") }, write: true };
    case "entry-show":
      return { actionId: "cai.finance.17.entry_show", input: { entry_id: need(id, action, "Buchungs-ID") }, write: false };
    case "entry-update":
      return { actionId: "cai.finance.18.entry_update", write: true, input: { entry_id: need(id, action, "Buchungs-ID"), changes: compact({ ...fileInput(opts), description: opts.description, revenue_cents: cents(opts.revenue, "--revenue"), expense_cents: cents(opts.expense, "--expense"), booking_date: opts.date, notes: opts.notes }) } };
    case "entry-delete":
      return { actionId: "cai.finance.19.entry_delete", input: { entry_id: need(id, action, "Buchungs-ID") }, write: true };
    case "entry-approve":
      return { actionId: "cai.finance.20.entry_approve", input: compact({ entry_id: need(id, action, "Buchungs-ID"), note: opts.notes }), write: true };
    default:
      throw new Error(`Unbekannte finance-Aktion: ${action}. Den ganzen Finance Hub erreichst du mit: comvenio finance run <bereich> <operation> --input '{…}' (Bereiche: ${Object.keys(FINANCE_AREAS).join(", ")}).`);
  }
}

/** Lesende Teiloperationen des Hubs — alles andere schreibt und bekommt einen Idempotenz-Schlüssel. */
const READ_OPERATIONS = new Set([
  "list", "candidates", "access_summary", "access_events", "show", "positions", "summary", "journal", "entries_without_receipt", "sphere_report", "dashboard", "audit_check", "audit_labels", "receipt_file",
  "opening_versions", "cash_book", "reconciliation", "versions", "account_choices", "result",
  "open_items", "resolutions", "version", "download", "package", "packages", "event", "event_reconciliation", "series_comparison",
  "department_history", "object", "feasibility", "funding_summary", "loan_details", "loan_show", "cashflow_list",
  // bereich-als-sicht-04
  "tree", "frame_versions", "statement", "grants", "booking_accounts",
  // buchhaltung-14-02
  "transfers", "transfer_show",
  // buchhaltung-10-01/-04
  "link_options", "event_links", "event_link_view", "location_links",
  // buchhaltung-10-05
  "analysis_ranking", "analysis_target",
  // belegerfassung-01/-03
  "receipt_inbox", "receipt_scan", "receipt_candidates",
  // steuerprofil v2.5 § H.2: the D15 probe of the payment dates
  "report",
  // finanz-fluss v1.2: the flow of a project and the versions of link, take-over, classification
  "flow", "flow_versions",
  // finanz-fluss v1.3: coverage, liquidity, instalments, schedule, funding case, decisions, versions
  "coverage", "liquidity", "loan_instalments", "loan_schedule", "funding_case_show", "decisions", "project_versions",
]);

// ── buchhaltung-16-03: der Prüfdurchlauf als Bericht ────────────────────

type PruefRegel = { code: string; requirement: string; severity: string; fulfilled: boolean; count: number; detail?: string | null; findings: JsonObject[] };

const REGEL_TITEL: Record<string, string> = {
  JOURNAL_GAP: "Journalnummern lückenlos",
  PERIOD_NOT_CLOSED: "Abgelaufener Zeitraum festgeschrieben",
  ENTRY_NOT_APPROVED: "Freigabe je Buchung",
  RECEIPT_MISSING: "Beleg oder Begründung je Buchung",
  SELF_ISSUED: "Eigenbelege",
  // finanz-pruefsicherheit v1d § 4: the same receipt content at several entries of the plan.
  RECEIPT_DUPLICATE: "Gleicher Beleg an mehreren Buchungen",
  SPHERE_MISSING: "Steuerliche Sphäre je Posten",
  TAX_PROFILE_MISSING: "Steuerprofil für den Zeitraum",
  VAT_MISSING: "Umsatzsteuer-Angabe je Buchung",
  PROJECT_CLASSIFICATION_OPEN: "Einordnung der Vorhaben-Posten",
  // finanz-fluss v1.3 B13: notes on the projects booked in the plan.
  FUNDING_CASE_ASSESSMENT_OPEN: "Steuerliche Bewertung der Zuschüsse",
  FUNDING_CONDITIONS_OPEN: "Auflagen der Förderbescheide",
  LOAN_OWN_SHARE_CHECK: "Darlehen als Eigenanteil",
  LOAN_INSTALMENT_UNCLEAR: "Darlehensraten geklärt",
  CASH_NEGATIVE: "Kasse nie unter null",
  CASH_NEGATIVE_RESOLVED: "Geklärte Kassenfehlbeträge",
  RECONCILIATION_OPEN: "Abgleich mit dem Kontoauszug",
  ENTRY_WITHOUT_ACCOUNT: "Geldkonto je Buchung",
  OUT_OF_PERIOD: "Buchungsdatum im Zeitraum",
  LATE_ENTRY: "Zeitgerechte Erfassung",
  ENTRY_BEFORE_EVENT: "Erfasst vor dem Buchungstag",
  SOFT_DELETED_ENTRY: "Weich gelöschte Altbuchungen",
  PROCEDURE_DOC_MISSING: "Verfahrensdokumentation",
};

// Backslash, senkrechter Strich und Zeilenumbrüche würden eine Tabellenzeile brechen (review R1-11).
const zelle = (wert: unknown): string => (wert === null || wert === undefined ? "" : String(wert))
  .replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

/** Alle Fundstellen eines Befunds — Buchung, Posten, Konto (review R1-7). */
function fundstelle(f: JsonObject): string {
  return [["Buchung", f.entry_id], ["Posten", f.position_id], ["Konto", f.money_account_id]]
    .filter(([, wert]) => wert)
    .map(([name, wert]) => `${name} ${zelle(wert)}`)
    .join(", ");
}

/** The label line of the report head (buchhaltung-16-04). */
function labelText(label: unknown): string {
  if (typeof label === "string") return zelle(label);
  if (!isObject(label)) return "nein";
  return `ja, am ${zelle(label.labeled_at)} von ${zelle(label.labeled_by)}${label.note ? ` (${zelle(label.note)})` : ""}`;
}

/** Der Bericht in Markdown — Kopf, eine Zeile je Regel, je Befund die Fundstellen. */
export function renderPruefbericht(ergebnis: JsonObject, jahr: number): string {
  const regeln = (ergebnis.rules ?? []) as unknown as PruefRegel[];
  const summe = (ergebnis.summary ?? {}) as JsonObject;
  const zeilen = [
    `# Prüfdurchlauf ${jahr}`,
    "",
    `- Plan: ${zelle(ergebnis.plan_id)} (${zelle(ergebnis.status)}), Zeitraum ${zelle(ergebnis.period_start)} bis ${zelle(ergebnis.period_end)}`,
    `- Buchungen im Journal: ${zelle(ergebnis.entry_count)}`,
    `- Geprüft am ${zelle(ergebnis.checked_at)} von ${zelle(ergebnis.checked_by)}`,
    `- Ergebnis: ${zelle(summe.errors)} Fehler, ${zelle(summe.notes)} Hinweise, ${zelle(summe.check_failed)} nicht prüfbar`,
    `- Haushaltsjahr geprüft: ${labelText(ergebnis.audit_label)}`,
    "",
    "| Regel | GoBD | Stufe | Ergebnis |",
    "|---|---|---|---|",
    ...regeln.map((r) => {
      const ergebnisText = r.severity === "CHECK_FAILED"
        ? `nicht prüfbar: ${zelle(r.detail)}`
        : r.fulfilled ? `erfüllt${r.detail ? ` (${zelle(r.detail)})` : ""}` : `${r.count} Befund(e)`;
      return `| ${REGEL_TITEL[r.code] ?? r.code} | ${r.requirement} | ${r.severity} | ${ergebnisText} |`;
    }),
  ];
  for (const r of regeln.filter((regel) => regel.findings.length > 0)) {
    zeilen.push("", `## ${REGEL_TITEL[r.code] ?? r.code} (${r.code})`, "", "| Journal | Datum | Detail | Fundstelle |", "|---|---|---|---|");
    for (const f of r.findings) zeilen.push(`| ${zelle(f.journal_number)} | ${zelle(f.date)} | ${zelle(f.detail)} | ${fundstelle(f)} |`);
  }
  return zeilen.join("\n") + "\n";
}

/**
 * `comvenio finance pruefung [plan-id] --year <jahr> [--out <basisname>] [--kennzeichnen]` —
 * prüft den Vereinsplan des Jahres, mit Plan-ID genau diesen Plan (auch einen
 * Abteilungsplan; buchhaltung-16-03). Mit --out entstehen <basisname>.md und
 * <basisname>.json; Exit 1 bei Fehlern oder nicht prüfbaren Regeln. Mit
 * --kennzeichnen setzt der Dienst nach fehlerfreiem Durchlauf eines
 * abgeschlossenen Jahres das Label „Haushaltsjahr geprüft“ (buchhaltung-16-04).
 */
/** The club plan of a year — never picked silently among several (16-03 R1-8). */
async function vereinsplanDesJahres(client: CliConnectorClient, befehl: string, opts: FinanceCommandOpts, planId?: string): Promise<string> {
  if (planId) return planId;
  const jahr = Number(opts.year);
  if (!opts.year || !Number.isInteger(jahr)) throw new Error(`finance ${befehl} benötigt --year <jahr> oder eine Plan-ID.`);
  const liste = await callFinance(client, FINANCE_AREAS["plan-period"]!, { operation: "list" }, { write: false });
  const plaene = (Array.isArray(liste.result) ? liste.result : []) as JsonObject[];
  const treffer = plaene.filter((p) => p.year === jahr && !p.department_id);
  if (treffer.length === 0) throw new Error(`Für ${jahr} gibt es keinen Vereinsplan.`);
  if (treffer.length > 1) {
    throw new Error(`Für ${jahr} gibt es ${treffer.length} Vereinspläne — Plan-ID angeben: ${treffer.map((p) => `${p.id} (${p.period_start} bis ${p.period_end})`).join(", ")}`);
  }
  return treffer[0]!.id as string;
}

/** The valid label of a plan, null without one. A failing read is named in
 *  the report instead of hiding it — the audit itself stays readable. */
async function gueltigesLabel(client: CliConnectorClient, planId: string): Promise<JsonObject | string | null> {
  try {
    const antwort = await callFinance(client, FINANCE_AREAS["plan-period"]!, { operation: "audit_labels", plan_id: planId }, { write: false });
    const liste = (isObject(antwort.result) ? antwort.result : antwort) as JsonObject;
    return isObject(liste.current) ? liste.current as JsonObject : null;
  } catch (err) {
    return `nicht lesbar (${err instanceof Error ? err.message : String(err)})`;
  }
}

export async function runPruefung(client: CliConnectorClient, opts: FinanceCommandOpts, planId?: string): Promise<JsonObject> {
  const jahr = Number(opts.year);
  const id = await vereinsplanDesJahres(client, "pruefung", opts, planId);
  const antwort = await callFinance(client, FINANCE_AREAS["plan-period"]!, { operation: "audit_check", plan_id: id }, { write: false });
  const ergebnis = (isObject(antwort.result) ? antwort.result : antwort) as JsonObject;
  const summe = (ergebnis.summary ?? {}) as JsonObject;
  const fehlerfrei = Number(summe.errors ?? 0) === 0 && Number(summe.check_failed ?? 0) === 0;
  if (!fehlerfrei) process.exitCode = 1;
  if (opts.kennzeichnen) {
    // The service runs the audit again and decides; the CLI only refuses what
    // it already knows cannot pass.
    if (ergebnis.status !== "CLOSED") throw new Error("Nur ein abgeschlossenes Jahr kann als geprüft gekennzeichnet werden — erst finance plan-close.");
    if (!fehlerfrei) throw new Error("Der Prüfdurchlauf meldet Fehler — erst beheben, dann kennzeichnen.");
    assertIdempotencyKey(opts);
    // A caller's key holds the label write, so a repeated run sets it once (Gegenlesen eb0c91a9, 2).
    const gesetzt = await callFinance(client, FINANCE_AREAS["plan-period"]!,
      { operation: "audit_label_set", plan_id: id, ...(opts.notes ? { note: opts.notes } : {}) },
      { write: true, confirm: opts.confirm !== false, key: opts.idempotencyKey });
    ergebnis.audit_label = (isObject(gesetzt.result) ? gesetzt.result : gesetzt) as JsonObject;
  } else {
    ergebnis.audit_label = await gueltigesLabel(client, id);
  }
  if (!opts.out) return ergebnis;
  writeFileSync(`${opts.out}.json`, JSON.stringify(ergebnis, null, 2));
  writeFileSync(`${opts.out}.md`, renderPruefbericht(ergebnis, Number(ergebnis.year ?? jahr)));
  return { written: [`${opts.out}.md`, `${opts.out}.json`], summary: summe };
}

// ── buchhaltung-16-02: Belege je Buchung ─────────────────────────────────

const ENDUNG: Record<string, string> = {
  "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic", "image/webp": "webp",
};

type BelegDatei = { bytes: Buffer; sha256: string; content_type: string };

/** One receipt through the connector, its checksum verified before anything is written. */
async function belegLaden(client: CliConnectorClient, entryId: string): Promise<BelegDatei> {
  const antwort = await callFinance(client, FINANCE_AREAS["entry"]!, { operation: "receipt_file", entry_id: entryId }, { write: false });
  const datei = (isObject(antwort.result) ? antwort.result : antwort) as JsonObject;
  if (typeof datei.content_base64 !== "string") throw new Error("Die Antwort trägt keine Datei.");
  const bytes = Buffer.from(datei.content_base64, "base64");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (typeof datei.sha256 === "string" && datei.sha256 !== sha256) throw new Error("Die Prüfsumme des Belegs stimmt nicht.");
  return { bytes, sha256, content_type: String(datei.content_type ?? "application/octet-stream") };
}

/** Why an entry yields no file. The connector answers 403 and 404 alike
 *  ("nicht verfügbar"), which hides receipt_not_attached and its reason
 *  (contract 16-02 DC-3); the entry itself says it. Any other case keeps the
 *  original error. */
async function ohneDatei(client: CliConnectorClient, entryId: string, err: unknown): Promise<Error> {
  const original = err instanceof Error ? err : new Error(String(err));
  try {
    const antwort = await callFinance(client, FINANCE_AREAS["detail"]!, { operation: "entry", entry_id: entryId }, { write: false });
    const detail = (isObject(antwort.result) ? antwort.result : antwort) as JsonObject;
    const entry = (isObject(detail.entry) ? detail.entry : {}) as JsonObject;
    if (entry.receipt_file_id) return original;
    if (entry.receipt_exemption_reason) return new Error(`Buchung ${entryId} hat keine Belegdatei — Eigenbeleg: ${String(entry.receipt_exemption_reason)}`);
    if (entry.reversal_of_entry_id) return new Error(`Buchung ${entryId} ist ein Storno und trägt keinen eigenen Beleg (Original ${String(entry.reversal_of_entry_id)}).`);
    return new Error(`Buchung ${entryId} hat keine Belegdatei.`);
  } catch {
    return original;
  }
}

const csvZelle = (wert: unknown): string => {
  const text = wert === null || wert === undefined ? "" : String(wert);
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Creates a file only if it does not exist yet — atomic, so two runs never
 *  overwrite each other (review K16-02 R2-3). False when it was already there. */
function exklusivSchreiben(pfad: string, daten: Buffer | string): boolean {
  try {
    writeFileSync(pfad, daten, { flag: "wx" });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  }
}

/**
 * `comvenio finance belege <buchungs-id> --out <datei>` — ein Beleg;
 * `comvenio finance belege --year <jahr> [plan-id] --out <verzeichnis>` — alle
 * Belege des Vereinsplans in Journalreihenfolge, dazu belege.csv mit dem
 * Zustand jeder Buchung (buchhaltung-16-02). Vorhandene Dateien bleiben
 * unberührt; Exit 1, wenn ein Beleg nicht geladen werden konnte.
 */
export async function runBelege(client: CliConnectorClient, opts: FinanceCommandOpts, id?: string): Promise<JsonObject> {
  if (!opts.out) throw new Error("finance belege benötigt --out (eine Datei für einen Beleg, ein Verzeichnis für ein Jahr).");
  if (id && !opts.year) {
    const datei = await belegLaden(client, id).catch(async (err: unknown) => { throw await ohneDatei(client, id, err); });
    if (!exklusivSchreiben(opts.out, datei.bytes)) throw new Error(`${opts.out} gibt es schon — nichts überschrieben.`);
    return { written: opts.out, size_bytes: datei.bytes.byteLength, sha256: datei.sha256, content_type: datei.content_type };
  }
  const planId = await vereinsplanDesJahres(client, "belege", opts, id);
  const verzeichnis = join(opts.out, "belege.csv");
  // An earlier index is evidence too — never overwritten (review K16-02 R1-5).
  if (existsSync(verzeichnis)) throw new Error(`${verzeichnis} gibt es schon — ein neues Verzeichnis wählen; nichts überschrieben.`);
  mkdirSync(opts.out, { recursive: true });
  const zeilen: string[][] = [["journal", "datum", "buchung", "datei", "sha256", "zustand"]];
  let nach: number | undefined;
  let geladen = 0;
  let fehler = 0;
  do {
    const seite = await callFinance(client, FINANCE_AREAS["plan-period"]!, {
      operation: "journal", plan_id: planId, limit: 500, ...(nach !== undefined ? { after_journal_number: nach } : {}),
    }, { write: false });
    const inhalt = (isObject(seite.result) ? seite.result : seite) as JsonObject;
    for (const row of (Array.isArray(inhalt.rows) ? inhalt.rows : []) as JsonObject[]) {
      const basis = [String(row.journal_number ?? ""), String(row.booking_date ?? ""), String(row.entry_id ?? "")];
      if (row.deleted_before_protocol) { zeilen.push([...basis, "", "", "weich gelöscht"]); continue; }
      if (row.reversal_of_journal_number) { zeilen.push([...basis, "", "", `Storno von ${row.reversal_of_journal_number}`]); continue; }
      if (!row.has_receipt) {
        zeilen.push([...basis, "", "", row.receipt_exemption_reason ? `Eigenbeleg: ${row.receipt_exemption_reason}` : `kein Beleg (${row.receipt_state ?? "fehlt"})`]);
        continue;
      }
      try {
        const datei = await belegLaden(client, row.entry_id as string);
        const name = `${row.journal_number}_${row.booking_date}.${ENDUNG[datei.content_type] ?? "bin"}`;
        const pfad = join(opts.out, name);
        if (!exklusivSchreiben(pfad, datei.bytes)) {
          // The index names the checksum of the file that is there, and says when it differs.
          const lokal = createHash("sha256").update(readFileSync(pfad)).digest("hex");
          zeilen.push([...basis, name, lokal, lokal === datei.sha256 ? "vorhanden, gleich" : `vorhanden, abweichend von der Quelle (${datei.sha256})`]);
          continue;
        }
        geladen += 1;
        zeilen.push([...basis, name, datei.sha256, "geladen"]);
      } catch (err) {
        fehler += 1;
        zeilen.push([...basis, "", "", `Fehler: ${(err as Error).message}`]);
      }
    }
    nach = typeof inhalt.next_after === "number" ? inhalt.next_after : undefined;
  } while (nach !== undefined);
  if (!exklusivSchreiben(verzeichnis, zeilen.map((z) => z.map(csvZelle).join(";")).join("\n") + "\n")) {
    throw new Error(`${verzeichnis} ist während des Laufs entstanden — ein zweiter Lauf? Nichts überschrieben.`);
  }
  if (fehler > 0) process.exitCode = 1;
  return { plan_id: planId, written: verzeichnis, entries: zeilen.length - 1, downloaded: geladen, failed: fehler };
}

function assertIdempotencyKey(opts: FinanceCommandOpts): void {
  if (opts.idempotencyKey !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(opts.idempotencyKey)) {
    throw new Error("--idempotency-key muss eine UUID sein.");
  }
}

/**
 * A short command (`finance entry-create`, `plan-close`, …). A caller's --idempotency-key goes
 * with the write, so a manual retry replays the first result instead of booking twice
 * (Gegenlesen 40b835dd, finding 1); without one every call gets its own key.
 */
export async function runClassic(client: CliConnectorClient, action: string, id: string | undefined, opts: FinanceCommandOpts): Promise<JsonObject> {
  const call = mapClassic(action, id, opts);
  if (call.write) assertIdempotencyKey(opts);
  return await callFinance(client, call.actionId, call.input, { write: call.write, confirm: opts.confirm !== false, key: opts.idempotencyKey });
}

/**
 * `comvenio finance run <bereich> <operation>` — jede Teiloperation des Hubs.
 * Die Eingabe kommt aus --input/--file; `operation` setzt der Befehl.
 */
export async function runHub(client: CliConnectorClient, area: string | undefined, named: string | undefined, opts: FinanceCommandOpts, ids: readonly string[] = []): Promise<JsonObject> {
  const actionId = area ? FINANCE_AREAS[area] : undefined;
  if (!actionId || !named) {
    throw new Error(`finance run <bereich> <operation> — Bereiche: ${Object.keys(FINANCE_AREAS).join(", ")}.`);
  }
  assertAuditOptions("run", area, opts, ids);
  const operation = area === AUDIT_AREA ? auditOperation(named) : named;
  let input: JsonObject = fileInput(opts);
  // JSON text, @<file> or - (stdin), as in `action call`.
  const parsed = readInputObject(opts.input);
  if (parsed) input = { ...input, ...(parsed as JsonObject) };
  if ("club_id" in input) throw new Error("Der Verein kommt aus der OAuth-Anmeldung; club_id gehört nicht in die Eingabe.");
  assertClubWideOptions(area, opts, operation, input);
  // finance-audit-assignment v1.3 § 5, v2 § 12: --plan, --name, --until, the ids behind the operation, …
  if (area === AUDIT_AREA) input = auditInput(operation, input, opts, ids);
  const write = !READ_OPERATIONS.has(operation);
  if (write && EXPLICIT_CONFIRMATION.has(`${actionId}:${operation}`)) {
    const result = await callFinance(client, actionId, { ...input, operation }, { write, confirm: false, key: opts.idempotencyKey });
    const challenge = findConfirmation(result);
    if (!challenge || typeof result.idempotency_key !== "string") return result;
    return {
      ...result,
      next_step: confirmCommand(challenge, result.idempotency_key),
    };
  }
  assertIdempotencyKey(opts);
  const result = await callFinance(client, actionId, { ...input, operation }, { write, confirm: opts.confirm !== false, key: opts.idempotencyKey });
  // Der Prüfexport kommt als base64 mit Prüfsumme — mit --out landet er als Datei.
  const inner = isObject(result.result) ? result.result : result;
  if (opts.out && typeof inner.content_base64 === "string") {
    const bytes = Buffer.from(inner.content_base64, "base64");
    const sha = createHash("sha256").update(bytes).digest("hex");
    if (typeof inner.sha256 === "string" && inner.sha256 !== sha) throw new Error("Die Prüfsumme der geladenen Datei stimmt nicht — die Datei wurde nicht geschrieben.");
    writeFileSync(opts.out, bytes);
    return { written: opts.out, size_bytes: bytes.byteLength, sha256: sha };
  }
  return result;
}
