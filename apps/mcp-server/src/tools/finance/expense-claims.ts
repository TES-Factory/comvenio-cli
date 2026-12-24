// Expense claims and the repeated analysis of a receipt at cai.finance.25.entry_correction
// (finance-service routes/expense_claims.py, routes/receipt_scans.py, crud/receipt_assignment.py,
// crud/receipt_analysis.py; belegerfassung-02 § 4.3, -03 § 4.4, -05 § 4.3).
//
// - receipt_analyze starts the analysis and answers at once; it books nothing.
// - receipt_approve_claim approves a claim with position and amount; no journal entry yet.
// - expense_claim_settle records the payout: the expense in the journal, the claim PAID. The
//   service moves no money.
// - The two critical steps read the state for the preview and again for the confirmed call
//   (REREAD_ON_CONFIRM); a change refuses before the POST. What the service would choose by
//   itself (day, account, position) is resolved in the preview and sent explicitly, so the
//   booking is the one the person saw.
// - Every refusal code of the three routes has its German sentence here: most codes are shared
//   with other routes, where the same word needs another way forward.
import { createHash } from "node:crypto";

import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import { refusalNotes, withRefusalNotes } from "../../refusal-notes.ts";
import { containsSensitiveRawValue } from "../../widgets/confirmation/projector.ts";
import { assertHerkunft, request } from "./handlers.ts";
import type { K14PreviewContent } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };

const ACTION = "cai.finance.25.entry_correction";
export const RECEIPT_ANALYZE = `${ACTION}:receipt_analyze`;
export const CLAIM_APPROVE = `${ACTION}:receipt_approve_claim`;
export const CLAIM_SETTLE = `${ACTION}:expense_claim_settle`;
/** Preview with the state read, the confirmation bound to it (tool-set). */
export const CLAIM_CRITICAL: readonly string[] = [CLAIM_APPROVE, CLAIM_SETTLE];
export const SETTLEMENT_METHODS = ["CASH", "TRANSFER", "OTHER"] as const;
type Method = (typeof SETTLEMENT_METHODS)[number];

const ACCOUNT_KINDS: Record<Method, readonly string[]> = { CASH: ["CASH"], TRANSFER: ["BANK"], OTHER: ["CASH", "BANK"] };
const METHOD_WORDS: Record<Method, string> = { CASH: "bar", TRANSFER: "per Überweisung", OTHER: "auf anderem Weg" };
const OPEN_SCAN: readonly string[] = ["PENDING_REVIEW", "ANALYSIS_FAILED"];
const NOTE_MIN = 10;
const SUMMARY_MAX = 1_000;

function record(value: JsonValue | undefined): JsonObject { return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function text(value: JsonValue | undefined): string | null { return typeof value === "string" && value !== "" ? value : null; }
function cents(value: JsonValue | undefined): number | null { return typeof value === "number" && Number.isSafeInteger(value) ? value : null; }
const EURO = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
function euro(value: number): string { return EURO.format(value / 100).replace(/\s/gu, " "); }
function day(value: string): string { const [y, m, d] = value.slice(0, 10).split("-"); return `${d}.${m}.${y}`; }
function today(): string { return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date()); }

/** A free text of the club, one line; null when it is empty or holds something the dialog must not show. */
function plain(value: JsonValue | undefined, max = 80): string | null {
  const line = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim() : "";
  if (line === "" || containsSensitiveRawValue(line)) return null;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
function quoted(value: JsonValue | undefined): string | null { const line = plain(value); return line === null ? null : `„${line}“`; }
const named = (word: string, name: JsonValue | undefined, id: JsonValue | undefined): string => `${word} ${quoted(name) ?? String(id ?? "").slice(0, 8)}`;

// ── refusals ──────────────────────────────────────────────────────────────

/** What did not happen, before the reason of the code. */
const NOTHING_DONE: Readonly<Record<string, string>> = {
  [RECEIPT_ANALYZE]: "Es wurde keine Auswertung gestartet.",
  [CLAIM_APPROVE]: "Die Auslage wurde nicht anerkannt.",
  [CLAIM_SETTLE]: "Es wurde nichts gebucht.",
};
const SHOW_SCAN = "„comvenio finance beleg-show <beleg-id>“";
const ACCOUNT_LIST = "„comvenio finance run money-account list“";
const REFUSAL_SENTENCES: Readonly<Record<string, string>> = {
  receipt_scan_not_found: "Diesen Beleg gibt es im Verein nicht, oder das vereinsweite Recht „Finanzen verwalten“ fehlt.",
  expense_claim_not_found: "Diese Auslage gibt es im Verein nicht, oder das vereinsweite Recht „Finanzen verwalten“ fehlt.",
  receipt_scan_processed: `Der Beleg ist für diesen Schritt nicht im passenden Stand: Er wird gerade ausgewertet oder ist schon bearbeitet. Den Stand zeigt ${SHOW_SCAN}.`,
  receipt_action_pending: "Der Beleg wird gerade zugeordnet, oder eine Zuordnung ist stehen geblieben. Nach etwa fünf Minuten mit denselben Angaben erneut versuchen.",
  receipt_scan_kind: "Dieser Beleg ist keine Auslage eines Mitglieds. Einen Beleg des Vereins mit receipt_book buchen oder mit receipt_attach an eine Buchung hängen.",
  own_submission: "Über die eigene Auslage entscheidet eine zweite Person.",
  claim_missing: "Beleg und Auslage gehören nicht mehr zusammen. Bitte den Support von Comvenio informieren.",
  claim_not_submitted: `Über diese Auslage ist schon entschieden. Den Stand zeigt ${SHOW_SCAN}.`,
  claim_not_approved: "Erstattet wird nur eine anerkannte Auslage, die noch nicht erstattet ist. Ist sie noch offen, zuerst mit receipt_approve_claim anerkennen; ist sie schon erstattet, ist nichts mehr zu tun.",
  bank_details_required: "Zur Auslage ist keine Bankverbindung hinterlegt, deshalb geht keine Überweisung (TRANSFER). Bar (CASH) oder auf anderem Weg (OTHER mit money_account_id) erstatten.",
  plan_closed: "Der Haushaltsplan der Position nimmt keine Buchungen an: Er ist ein Entwurf oder abgeschlossen. Eine Position aus einem laufenden Plan wählen.",
  receipt_plan_fixed: "Die Belegdatei liegt schon fest in einem anderen Haushaltsplan. Eine Position aus diesem Plan wählen.",
  receipt_move_refused: "Der Belegdienst hat die Belegdatei nicht in den Haushaltsplan übernommen. Bitte später erneut versuchen; bleibt es dabei, den Support von Comvenio informieren.",
  receipt_checksum_mismatch: "Die Belegdatei weicht von der eingereichten Datei ab. Bitte den Support von Comvenio informieren.",
  receipt_file_invalid: "Die Belegdatei ist im Haushaltsplan nicht als Beleg abrufbar. Bitte später erneut versuchen; bleibt es dabei, den Support von Comvenio informieren.",
  receipt_too_large: "Der Beleg ist größer als 20 MB.",
  flow_node_changed: "Die Position wurde gerade einer anderen Abteilung zugeordnet. Bitte eine neue Vorschau erstellen.",
  journal_number_conflict: "Im selben Moment wurde eine andere Buchung gespeichert. Bitte erneut versuchen.",
  position_conflict: "Entweder position_id oder create_event_position angeben, nicht beides.",
  position_required: "Es fehlt die Position, auf der die Auslage gebucht wird. Beim Anerkennen position_id oder create_event_position angeben, beim Erstatten budget_position_id.",
  position_other_club: "Die Position gehört zu einem anderen Verein als der Beleg.",
  position_not_in_period: "Der Auszahlungstag liegt außerhalb des Haushaltsplans der Position. Mit budget_position_id eine Position aus dem Plan wählen, in den der Tag fällt.",
  transit_position_fixed: "Auf „Geldtransit“ stehen nur Überträge zwischen Geldkonten. Eine andere Position wählen.",
  correction_position_fixed: "Auf „Bestandskorrektur“ stehen nur Korrekturen eines Anfangsbestands. Eine andere Position wählen.",
  booking_date_in_future: "Der Auszahlungstag (settled_on) liegt nach heute. Erst am Tag der Auszahlung oder danach erstatten.",
  booking_date_outside_period: "Der Auszahlungstag (settled_on) liegt außerhalb des Haushaltsplans der Position.",
  account_method_mismatch: `Das Geldkonto passt nicht zur Auszahlungsart: CASH braucht eine Kasse, TRANSFER ein Bankkonto, OTHER ein ausdrücklich genanntes Geldkonto (money_account_id). Es muss ein aktives Konto des Vereins sein; ${ACCOUNT_LIST} zeigt alle.`,
  money_account_required: `Für die Auszahlung kommen mehrere Geldkonten infrage. Mit money_account_id eines angeben; ${ACCOUNT_LIST} zeigt alle.`,
  money_account_invalid: `Das Geldkonto gehört nicht zum Verein; ${ACCOUNT_LIST} zeigt alle.`,
  money_account_archived: "Das Geldkonto ist archiviert. Ein aktives Geldkonto angeben.",
  money_account_not_granted: "Das Geldkonto gehört einer anderen Abteilung und ist für die Position nicht freigegeben. Ein anderes Geldkonto angeben oder das Konto für die Abteilung freigeben lassen.",
  money_account_other_department: "Das Geldkonto gehört einer anderen Abteilung als der Haushaltsplan der Position. Ein Geldkonto dieser Abteilung angeben.",
  money_account_kept_elsewhere: "Das Geldkonto wird in diesem Zeitraum im Haushaltsplan einer Abteilung geführt. Ein anderes Geldkonto angeben.",
  booking_before_opening: "Der Auszahlungstag liegt vor dem Anfangsbestand des Geldkontos. Einen späteren Tag oder ein anderes Geldkonto angeben.",
  period_reported: "Für diesen Tag gibt es schon einen freigegebenen Kassenbericht des Geldkontos. Einen späteren Tag angeben.",
  payment_day_in_closed_period: "Der Auszahlungstag fällt für das Geldkonto in ein abgeschlossenes Jahr. Einen Tag im laufenden Jahr angeben.",
  cash_negative: "Die Kasse läge damit unter null. Zuerst fehlende Einnahmen oder Einlagen buchen oder ein anderes Geldkonto angeben.",
  amount_invalid: "Der anerkannte Betrag liegt zwischen 1 Cent und dem eingereichten Betrag. Mehr als eingereicht lässt sich nicht anerkennen.",
  note_required: "Wird weniger anerkannt als eingereicht, braucht es eine Begründung in note (10 bis 500 Zeichen). Das Mitglied liest sie.",
  event_required: "Der Beleg nennt keine Veranstaltung. Eine Position mit position_id angeben oder die Veranstaltung zuerst mit receipt_event_set setzen.",
  event_not_found: "Die Veranstaltung des Belegs gibt es im Verein nicht. Eine Position mit position_id angeben.",
  plan_not_found: "Für das Jahr der Veranstaltung gibt es keinen Haushaltsplan des Vereins, oder sie hat kein Datum. Eine Position mit position_id angeben.",
  event_in_other_plan: "Die Veranstaltung hat ihre Hauptposition schon in einem anderen Haushaltsplan. Diese Position mit position_id angeben.",
  presale_plan_mismatch: "Der Vorverkauf der Veranstaltung liegt nicht im Haushaltsplan direkt davor. Eine Position mit position_id angeben.",
};
const NOT_FOUND = "Den Beleg, die Auslage oder die Position gibt es im Verein nicht, oder das vereinsweite Recht „Finanzen verwalten“ fehlt.";
/** The codes with a sentence, for the contract test against the service. */
export const CLAIM_REFUSAL_CODES: readonly string[] = Object.keys(REFUSAL_SENTENCES);

function sentences(key: string, code: string | null, fallback?: string): string[] {
  const reason = code !== null && Object.hasOwn(REFUSAL_SENTENCES, code) ? REFUSAL_SENTENCES[code] : fallback;
  return reason === undefined ? [] : [NOTHING_DONE[key]!, reason];
}

/** A refusal of the service gets its sentence; every other error and every other operation passes as it is. */
export function noteClaimRefusal(key: string, cause: unknown): void {
  if (!Object.hasOwn(NOTHING_DONE, key) || !isConnectorError(cause) || refusalNotes(cause).length > 0) return;
  if (!["CONFLICT", "VALIDATION_FAILED", "NOT_FOUND", "PERMISSION_DENIED"].includes(cause.code)) return;
  // The service writes "<code>: <text>"; the text can name an account or a person and stays behind.
  const code = typeof cause.detail === "string" ? cause.detail.split(/[\s:(]/u)[0]! : null;
  withRefusalNotes(cause as unknown as Error, sentences(key, code, cause.code === "NOT_FOUND" ? NOT_FOUND : undefined));
}

/** A refusal the read state already shows, with the code of the service: no confirmation for a step it would refuse. */
function refused(key: string, code: string, context: RequestContext, kind: "CONFLICT" | "VALIDATION_FAILED" = "CONFLICT"): Error {
  const notes = sentences(key, code);
  return withRefusalNotes(createConnectorError({ code: kind, message: notes.join(" "), detail: code, request_id: context.request_id, retryable: false }), notes);
}
function noConfirmation(key: string, reason: string, context: RequestContext): Error {
  const notes = [NOTHING_DONE[key]!, reason];
  return withRefusalNotes(createConnectorError({ code: "CONFLICT", message: notes.join(" "), request_id: context.request_id, retryable: false }), notes);
}
const UNREADABLE = "Der Stand ließ sich für die Vorschau nicht vollständig lesen. Bitte erneut aufrufen.";
const CHANGED = "Beleg, Auslage, Position oder Geldkonto haben sich seit der Vorschau geändert. Bitte eine neue Vorschau erstellen und prüfen.";

/** receipt_approve_claim: exactly one way to a position, before anything is read. */
export function claimApproveCheck(input: JsonObject, context: RequestContext): void {
  const event = input.create_event_position === true;
  if (event && input.position_id !== undefined) throw refused(CLAIM_APPROVE, "position_conflict", context, "VALIDATION_FAILED");
  if (!event && input.position_id === undefined) throw refused(CLAIM_APPROVE, "position_required", context, "VALIDATION_FAILED");
}

// ── bodies and answers ────────────────────────────────────────────────────

interface Settlement { money_account_id: string; settled_on: string; budget_position_id: string }
/** What the preview resolved for the confirmed call, per input. */
const settlements = new WeakMap<JsonObject, Settlement>();

function sent(input: JsonObject, fields: readonly string[]): JsonObject {
  return Object.fromEntries(fields.flatMap((field) => (input[field] === undefined ? [] : [[field, input[field]!]])));
}
export function claimApproveBody(input: JsonObject): JsonValue {
  return sent(input, ["position_id", "amount_cents", "description", "note", "create_event_position"]);
}
export function claimSettleBody(input: JsonObject, context: RequestContext): JsonValue {
  const settlement = settlements.get(input);
  if (settlement === undefined) throw noConfirmation(CLAIM_SETTLE, "Zur Erstattung fehlt die bestätigte Vorschau. Bitte eine neue Vorschau erstellen.", context);
  return { ...sent(input, ["settlement_method", "note"]), ...settlement };
}

function pick(value: JsonValue, fields: readonly string[]): JsonObject {
  const row = record(value);
  return Object.fromEntries(fields.filter((field) => row[field] !== undefined).map((field) => [field, row[field]!]));
}
/**
 * The receipt after the step. The values of an earlier analysis stay out: while the new one runs
 * they would read like its result.
 */
export function claimScanAnswer(value: JsonValue): JsonValue {
  const row = record(value);
  return { scan_id: row.id ?? null, claim_id: row.expense_record_id ?? null, ...pick(value, ["club_id", "kind", "status", "analysis_attempts", "event_id", "event_title", "processed_at"]) };
}
/** The settled claim without bank account, account holder and the ids of the persons. */
export function claimAnswer(value: JsonValue): JsonValue {
  return {
    claim_id: record(value).id ?? null,
    ...pick(value, ["club_id", "status", "title", "amount_cents", "approved_amount_cents", "settlement_method", "money_account_id", "budget_position_id", "booking_entry_id", "settled_at", "receipt_scan_id", "notes"]),
  };
}

// ── previews ──────────────────────────────────────────────────────────────

type Shown = { effect: JsonValue; content: Pick<K14PreviewContent, "safe_summary" | "binding" | "binding_stale" | "affected_count"> };

async function readPosition(key: string, positionId: string, context: RequestContext, client: ComvenioApiClient) {
  const position = assertHerkunft(await request(client, context, "GET", `/positions/${positionId}`), context, "Position");
  const rows = await request(client, context, "GET", `/clubs/${context.club_id}/finance-plans`);
  const plan = (Array.isArray(rows) ? rows.map(record) : []).find((row) => row.id === position.finance_plan_id);
  // Only an active plan takes bookings (plan_allows_booking of the service).
  if (plan !== undefined && typeof plan.status === "string" && plan.status !== "ACTIVE") throw refused(key, "plan_closed", context);
  const start = text(plan?.period_start);
  const label = cents(plan?.year) ?? (start === null ? null : Number(start.slice(0, 4)));
  return {
    name: position.name ?? null, start, end: text(plan?.period_end), year: label,
    words: `${named("Position", position.name, positionId)}${label === null ? "" : ` (Haushaltsplan ${label})`}`,
    state: [positionId, position.name ?? null, position.finance_plan_id ?? null, plan?.status ?? null, start, plan?.period_end ?? null] as JsonValue[],
  };
}

function finish(key: string, context: RequestContext, effect: JsonObject, parts: readonly (string | null)[], state: JsonValue): Shown {
  const summary = parts.filter((part): part is string => part !== null).join(" ");
  // Never cut: a sentence that does not fit would hide what is confirmed.
  if (summary.length > SUMMARY_MAX) throw noConfirmation(key, "Die Vorschau passt nicht vollständig in die Bestätigung. Bitte den Schritt in der Web-App ausführen.", context);
  return {
    effect,
    content: {
      safe_summary: summary, affected_count: 1,
      binding: `expense_claim:${createHash("sha256").update(JSON.stringify([key, state])).digest("hex")}`,
      binding_stale: () => noConfirmation(key, CHANGED, context),
    },
  };
}

async function approvePreview(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<Shown> {
  claimApproveCheck(input, context);
  const scan = assertHerkunft(await request(client, context, "GET", `/receipt-scans/${String(input.scan_id)}`), context, "Eingangsbeleg");
  if (scan.kind !== "EXPENSE_CLAIM") throw refused(CLAIM_APPROVE, "receipt_scan_kind", context);
  if (!OPEN_SCAN.includes(String(scan.status))) throw refused(CLAIM_APPROVE, "receipt_scan_processed", context);
  const claim = record(scan.claim);
  if (text(claim.id) === null) throw refused(CLAIM_APPROVE, "claim_missing", context);
  if (claim.status !== "SUBMITTED") throw refused(CLAIM_APPROVE, "claim_not_submitted", context);
  const claimed = cents(claim.amount_cents);
  const approved = cents(input.amount_cents);
  if (claimed === null || approved === null) throw noConfirmation(CLAIM_APPROVE, UNREADABLE, context);
  if (approved > claimed) throw refused(CLAIM_APPROVE, "amount_invalid", context, "VALIDATION_FAILED");
  const less = approved < claimed;
  if (less && (text(input.note)?.trim().length ?? 0) < NOTE_MIN) throw refused(CLAIM_APPROVE, "note_required", context, "VALIDATION_FAILED");
  const event = input.create_event_position === true;
  if (event && text(scan.event_id) === null) throw refused(CLAIM_APPROVE, "event_required", context, "VALIDATION_FAILED");
  const position = event ? null : await readPosition(CLAIM_APPROVE, String(input.position_id), context, client);
  const where = position?.words ?? `der Hauptposition der Veranstaltung ${quoted(scan.event_title) ?? String(scan.event_id).slice(0, 8)}`;
  return finish(CLAIM_APPROVE, context, {
    type: "expense_claim_approve", scan_id: input.scan_id ?? null, claim_id: claim.id ?? null, title: plain(claim.title), claimed_cents: claimed, approved_cents: approved,
    position_id: input.position_id ?? null, position_name: plain(position?.name), plan_year: position?.year ?? null,
    event_id: event ? scan.event_id ?? null : null, may_create_position: event, books_entry: false, reversible: false,
  }, [
    `${named("Auslage", claim.title, claim.id)} über ${euro(claimed)} mit ${euro(approved)} anerkennen, auf ${where}.`,
    event ? "Fehlt diese Position, legt der Dienst sie im Haushaltsplan des Vereins an, mit 0 € Planung." : null,
    less ? "Es wird weniger anerkannt als eingereicht; das Mitglied liest die Begründung." : null,
    input.description === undefined ? null : `Der Titel der Auslage wird ersetzt${quoted(input.description) === null ? "" : ` durch ${quoted(input.description)}`}.`,
    "Im Journal entsteht noch nichts und es fließt kein Geld: Gebucht wird erst beim Erstatten (expense_claim_settle).",
    "Danach lässt sich die Auslage nicht mehr ablehnen oder zurückziehen. Das Mitglied erhält einen Hinweis.",
  ], [claim.id ?? null, scan.status ?? null, claim.status ?? null, claimed, claim.title ?? null, event ? scan.event_id ?? null : null, position?.state ?? null]);
}

/** The account of the payout: the named one, else the only fitting one or the only default among them. */
async function payoutAccount(input: JsonObject, method: Method, context: RequestContext, client: ComvenioApiClient): Promise<JsonObject> {
  const rows = await request(client, context, "GET", `/clubs/${context.club_id}/money-accounts`);
  if (!Array.isArray(rows)) throw noConfirmation(CLAIM_SETTLE, UNREADABLE, context);
  const fitting = rows.map(record).filter((row) => ACCOUNT_KINDS[method].includes(String(row.kind)) && (row.archived_at ?? null) === null
    && (row.club_id === undefined || row.club_id === null || row.club_id === context.club_id));
  const wanted = text(input.money_account_id)?.toLowerCase() ?? null;
  const found = wanted !== null ? fitting.filter((row) => String(row.id).toLowerCase() === wanted) : method === "OTHER" ? [] : fitting;
  if (found.length === 0) throw refused(CLAIM_SETTLE, "account_method_mismatch", context, "VALIDATION_FAILED");
  if (found.length === 1) return found[0]!;
  // A default stands per department: with several of them the service would take any of these.
  const defaults = found.filter((row) => row.is_default === true);
  if (defaults.length !== 1) throw refused(CLAIM_SETTLE, "money_account_required", context, "VALIDATION_FAILED");
  return defaults[0]!;
}

async function settlePreview(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<Shown> {
  const claim = assertHerkunft(await request(client, context, "GET", `/expense-claims/${String(input.claim_id)}`), context, "Auslage");
  if (claim.status !== "APPROVED") throw refused(CLAIM_SETTLE, "claim_not_approved", context);
  const method = input.settlement_method as Method;
  if (method === "TRANSFER" && text(claim.iban) === null) throw refused(CLAIM_SETTLE, "bank_details_required", context);
  const positionId = text(input.budget_position_id) ?? text(claim.budget_position_id);
  if (positionId === null) throw refused(CLAIM_SETTLE, "position_required", context, "VALIDATION_FAILED");
  const amount = cents(claim.approved_amount_cents) || cents(claim.amount_cents);
  if (!amount) throw noConfirmation(CLAIM_SETTLE, UNREADABLE, context);
  const settledOn = text(input.settled_on) ?? today();
  if (settledOn > today()) throw refused(CLAIM_SETTLE, "booking_date_in_future", context, "VALIDATION_FAILED");
  const position = await readPosition(CLAIM_SETTLE, positionId, context, client);
  if (position.start !== null && position.end !== null && (settledOn < position.start || settledOn > position.end)) throw refused(CLAIM_SETTLE, "position_not_in_period", context, "VALIDATION_FAILED");
  const account = await payoutAccount(input, method, context, client);
  const accountId = text(account.id);
  if (accountId === null) throw noConfirmation(CLAIM_SETTLE, UNREADABLE, context);
  settlements.set(input, { money_account_id: accountId, settled_on: settledOn, budget_position_id: positionId });
  const wish = claim.payout_wish === "CASH" || claim.payout_wish === "TRANSFER" ? claim.payout_wish : null;
  return finish(CLAIM_SETTLE, context, {
    type: "expense_claim_settle", claim_id: input.claim_id ?? null, title: plain(claim.title), amount_cents: amount, settlement_method: method, settled_on: settledOn,
    money_account_id: accountId, money_account_name: plain(account.name), position_id: positionId, position_name: plain(position.name), plan_year: position.year,
    books_entry: true, needs_approval: true, moves_money: false, reversible: false,
  }, [
    `${named("Auslage", claim.title, claim.id)} erstatten: ${euro(amount)} ${METHOD_WORDS[method]} am ${day(settledOn)}, ${named(account.kind === "CASH" ? "Kasse" : "Bankkonto", account.name, account.id)}.`,
    wish !== null && wish !== method ? `Gewünscht hat das Mitglied die Auszahlung ${METHOD_WORDS[wish]}.` : null,
    "Comvenio zahlt nichts aus, es verbucht die Auszahlung nur: Das Geld muss selbst übergeben oder überwiesen werden.",
    `Im Journal entsteht eine Ausgabe über ${euro(amount)} auf ${position.words} mit eigener Journalnummer; sie wartet dort auf die Freigabe.`,
    "Der Beleg gehört danach fest zu dieser Buchung und die Auslage ist erledigt. Das lässt sich nicht zurücknehmen; ein Storno der Buchung öffnet die Auslage nicht wieder.",
    text(claim.submitted_by) === null ? null : "Das Mitglied erhält einen Hinweis.",
  ], [
    claim.id ?? null, claim.status ?? null, claim.title ?? null, amount, claim.payout_wish ?? null, text(claim.iban)?.slice(-4) ?? null,
    settledOn, position.state, accountId, account.name ?? null, account.kind ?? null,
  ]);
}

/** The preview of a critical step, read for the shown and again for the confirmed call. */
export async function claimPreview(key: string, input: JsonObject, context: RequestContext, client?: ComvenioApiClient): Promise<Shown> {
  if (!client || !context.club_id) throw noConfirmation(key, UNREADABLE, context);
  return key === CLAIM_SETTLE ? settlePreview(input, context, client) : approvePreview(input, context, client);
}
