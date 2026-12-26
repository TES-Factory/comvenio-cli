// Expense claims and the repeated analysis of a receipt at cai.finance.25.entry_correction
// (finance-service routes/expense_claims.py, routes/receipt_scans.py, crud/receipt_assignment.py,
// crud/claim_payouts.py, crud/receipt_analysis.py; belegerfassung-02 § 4.3, -03 § 4.4, -05 § 4.3).
//
// - receipt_analyze starts the analysis and answers at once; it books nothing.
// - receipt_approve_claim approves a claim with position and amount; no journal entry yet. An approved
//   claim is corrected the same way, before its payout or after the payout was reversed, never below
//   what is booked for it already; exactly that amount settles it.
// - expense_claim_settle records the payout: the expense in the journal, the claim PAID. The
//   service moves no money. A reversal of the entry opens the claim again.
// - receipt_attach with the receipt of a claim pays the claim with an entry that is booked already,
//   as a whole or in part; for that amount no payout follows, so its preview says it. An entry with a
//   receipt of its own or in another plan stays as it is, only the claim is linked. An entry that pays
//   the claim already is no failure: the preview says that the step is done.
// - claim_maybe_paid: an entry may have paid the claim already. Only a person says it did not: the
//   refusal names the entries, and the preview with not_paid_by asks about each of them. It asks only
//   when every entry reaches the person with number, day and amount: in the sentence, or in
//   preview_effects, which only the CLI shows. Otherwise there is no confirmation.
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
export const SETTLEMENT_METHODS = ["CASH", "TRANSFER", "OTHER"] as const;
type Method = (typeof SETTLEMENT_METHODS)[number];

const ENTRY_CREATE = `${ACTION}:entry_create`;
const ENTRY_CREATE_PLAIN = "cai.finance.16.entry_create:create";
const RECEIPT_ATTACH = `${ACTION}:receipt_attach`;
/** receipt_attach only with the receipt of a claim; one of the club keeps the general preview. */
export const CLAIM_CRITICAL: readonly string[] = [CLAIM_APPROVE, CLAIM_SETTLE, RECEIPT_ATTACH];

const ACCOUNT_KINDS: Record<Method, readonly string[]> = { CASH: ["CASH"], TRANSFER: ["BANK"], OTHER: ["CASH", "BANK"] };
/** The reasons of the account rule that make an account the department's own (account_grants.classify). */
const OWN_ACCOUNT: readonly string[] = ["OWN_DEPARTMENT", "CLUB_ACCOUNT"];
const METHOD_WORDS: Record<Method, string> = { CASH: "bar", TRANSFER: "per Überweisung", OTHER: "auf anderem Weg" };
const OPEN_SCAN: readonly string[] = ["PENDING_REVIEW", "ANALYSIS_FAILED"];
const NOTE_MIN = 10;
const SUMMARY_MAX = 1_000;
/** Names in the preview: in full, and shortened when the summary would not fit otherwise. */
const NAME_FULL = 80;
const NAME_SHORT = 30;
/**
 * The forms of a preview, the first that fits: names get shorter, never a sentence. An entry is named with
 * number, day and amount (a journal number counts per plan) or not at all: then the sentence gives count and
 * total. `data`: where preview_effects reach the person, the sentence may leave the rest to them.
 */
interface Form { name: number; described: boolean; payouts: "each" | "sum"; suspects: "each" | "sum"; note: "whole" | "data"; data: boolean }
const PLAIN: Form = { name: NAME_SHORT, described: false, payouts: "each", suspects: "each", note: "whole", data: false };
const FORMS: readonly Form[] = [{ ...PLAIN, name: NAME_FULL, described: true }, PLAIN, { ...PLAIN, payouts: "sum" }];
const DATA_FORMS: readonly Form[] = ([["each", "data"], ["sum", "whole"], ["sum", "data"]] as const).map(([suspects, note]) => ({ ...PLAIN, payouts: "sum", suspects, note }));
/** Only the CLI prints preview_effects; over MCP the person sees the sentence and nothing else. */
const showsEffects = (context: RequestContext): boolean => context.surface === "cli";

function record(value: JsonValue | undefined): JsonObject { return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function text(value: JsonValue | undefined): string | null { return typeof value === "string" && value !== "" ? value : null; }
function cents(value: JsonValue | undefined): number | null { return typeof value === "number" && Number.isSafeInteger(value) ? value : null; }
const EURO = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
function euro(value: number): string { return EURO.format(value / 100).replace(/\s/gu, " "); }
function day(value: string): string { const [y, m, d] = value.slice(0, 10).split("-"); return `${d}.${m}.${y}`; }
function today(): string { return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date()); }

/** A free text of the club, one line; null when it is empty or holds something the dialog must not show. */
function plain(value: JsonValue | undefined, max = NAME_FULL): string | null {
  const line = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim() : "";
  if (line === "" || containsSensitiveRawValue(line)) return null;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
function quoted(value: JsonValue | undefined, max = NAME_FULL): string | null { const line = plain(value, max); return line === null ? null : `„${line}“`; }
const named = (word: string, name: JsonValue | undefined, id: JsonValue | undefined, max = NAME_FULL): string => `${word} ${quoted(name, max) ?? String(id ?? "").slice(0, 8)}`;

// ── refusals ──────────────────────────────────────────────────────────────

/** What did not happen, before the reason of the code. */
const NOTHING_DONE: Readonly<Record<string, string>> = {
  [RECEIPT_ANALYZE]: "Es wurde keine Auswertung gestartet.",
  [CLAIM_APPROVE]: "Die Auslage wurde nicht anerkannt.",
  [CLAIM_SETTLE]: "Es wurde nichts gebucht.",
  [ENTRY_CREATE]: "Es wurde nichts gebucht.",
  [ENTRY_CREATE_PLAIN]: "Es wurde nichts gebucht.",
  [RECEIPT_ATTACH]: "Der Beleg wurde nicht angehängt.",
};
const STARTED = "Den begonnenen Schritt mit seinen Angaben zeigt „comvenio finance beleg-show <beleg-id>“ unter pending_action.";
const ASSIGNING = "Der Beleg wird gerade einer Buchung zugeordnet, oder eine Zuordnung ist stehen geblieben. In etwa fünf Minuten";
/** A code whose way on depends on the step; each sentence is a note of its own (400 characters at most, public-errors.ts). */
const SENTENCES_OF_STEP: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  [RECEIPT_ANALYZE]: {
    receipt_action_pending: ["Der Beleg wird gerade einer Buchung zugeordnet oder liegt schon in einem Haushaltsplan. Ausgewertet wird er dann nicht mehr; die Zuordnung zu Ende führen."],
  },
  [CLAIM_APPROVE]: {
    // clear_stale_action discards a stuck action only while the file is in the inbox; after that no repetition of the approval helps.
    receipt_action_pending: [`${ASSIGNING} erneut versuchen.`, `Bleibt es dabei, zuerst den begonnenen Schritt zu Ende führen; vorher lässt sich die Auslage nicht anerkennen. ${STARTED}`],
    receipt_plan_fixed: ["Die Belegdatei liegt schon fest in einem Haushaltsplan. Eine anerkannte Auslage nimmt dann nur eine Position aus diesem Plan (position_id).", "Eine noch nicht anerkannte lässt sich nicht mehr anerkennen, sondern nur noch mit receipt_attach einer Ausgabe über genau ihren Betrag zuordnen."],
  },
  [CLAIM_SETTLE]: {
    // _hold resumes a stored payout only with the same inputs; without settled_on the next day would be another one.
    receipt_action_pending: [`${ASSIGNING} erneut versuchen.`, `Eine stehen gebliebene Erstattung setzt der Dienst nur mit den Angaben des ersten Versuchs fort, auch an einem späteren Tag: seinen Tag (settled_on) und sein Geldkonto (money_account_id) ausdrücklich angeben, die übrigen unverändert lassen. ${STARTED}`],
    receipt_plan_fixed: ["Die Belegdatei liegt schon fest in einem anderen Haushaltsplan. Mit budget_position_id eine Position aus diesem Plan wählen.", "Fällt der Auszahlungstag nicht in ihn, die Auszahlung mit entry_create im passenden Haushaltsplan buchen und die Auslage dieser Buchung mit receipt_attach zuordnen."],
  },
  [RECEIPT_ATTACH]: {
    receipt_action_pending: [`${ASSIGNING} mit derselben Buchung (entry_id) erneut versuchen.`, `Ist ein anderer Schritt stehen geblieben, zuerst ihn zu Ende führen. ${STARTED}`],
  },
};
/** Operations beside the three: a sentence only for the codes a claim brings there. */
const SENTENCES_OF: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  [ENTRY_CREATE]: {},
  [ENTRY_CREATE_PLAIN]: {},
  [RECEIPT_ATTACH]: {
    entry_already_reversed: "Die Buchung ist storniert, das Geld kam also zurück: Sie bezahlt keine Auslage. Eine andere Buchung wählen oder die Auslage mit expense_claim_settle erstatten.",
    entry_reversal_fixed: "Eine Stornobuchung bezahlt keine Auslage. Eine andere Buchung wählen oder die Auslage mit expense_claim_settle erstatten.",
  },
};
const SHOW_SCAN = "„comvenio finance beleg-show <beleg-id>“";
const ACCOUNT_LIST = "„comvenio finance run money-account list“";
const WAY_BACK = "Ist eine Buchung falsch, zuerst sie mit reverse stornieren, dann bei Bedarf den Betrag mit receipt_approve_claim berichtigen und neu erstatten.";
const REFUSAL_SENTENCES: Readonly<Record<string, string>> = {
  receipt_scan_not_found: "Diesen Beleg gibt es im Verein nicht, oder das vereinsweite Recht „Finanzen verwalten“ fehlt.",
  expense_claim_not_found: "Diese Auslage gibt es im Verein nicht, oder das vereinsweite Recht „Finanzen verwalten“ fehlt.",
  receipt_scan_processed: `Der Beleg ist für diesen Schritt nicht im passenden Stand: Er wird gerade ausgewertet oder ist schon bearbeitet. Eine erstattete Auslage lässt sich erst nach dem Storno ihrer Buchung berichtigen: reverse, dann receipt_approve_claim, dann expense_claim_settle. Den Stand zeigt ${SHOW_SCAN}.`,
  receipt_scan_kind: "Dieser Beleg ist keine Auslage eines Mitglieds. Einen Beleg des Vereins mit receipt_book buchen oder mit receipt_attach an eine Buchung hängen.",
  claim_missing: "Beleg und Auslage gehören nicht mehr zusammen. Bitte den Support von Comvenio informieren.",
  claim_not_submitted: `Über diese Auslage ist schon entschieden. Den Stand zeigt ${SHOW_SCAN}.`,
  claim_not_approved: `Erstattet wird nur eine anerkannte Auslage. Ist sie eingereicht, zuerst mit receipt_approve_claim anerkennen; abgelehnt oder zurückgezogen lässt sie sich nicht erstatten. Den Stand zeigt ${SHOW_SCAN}.`,
  claim_nothing_open: `Von der Auslage ist nichts mehr offen, der anerkannte Betrag ist schon gebucht. Nichts noch einmal buchen; die Buchungen zeigt ${SHOW_SCAN}. ${WAY_BACK}`,
  claim_maybe_paid: "Welche Ausgaben das sind, war nicht zu lesen; das Journal des Haushaltsplans zeigt sie: „comvenio finance run plan-period journal“ mit plan_id.",
  claim_amount_changed: "Die neue Vorschau erst prüfen und dann bestätigen.",
  bank_details_required: "Zur Auslage ist keine Bankverbindung hinterlegt, deshalb geht keine Überweisung (TRANSFER). Bar (CASH) oder auf anderem Weg (OTHER mit money_account_id) erstatten.",
  plan_closed: "Der Haushaltsplan der Position nimmt keine Buchungen an: Er ist ein Entwurf oder abgeschlossen. Eine Position aus einem laufenden Plan wählen.",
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
  money_account_required: `Ohne money_account_id nimmt der Dienst nur ein eigenes Geldkonto der Abteilung, zu der die Position gehört: bei TRANSFER ihr Standardkonto, bei CASH ihre einzige Kasse. Hier gibt es keines oder mehrere. Mit money_account_id eines angeben; ${ACCOUNT_LIST} zeigt alle.`,
  money_account_invalid: `Das Geldkonto gehört nicht zum Verein; ${ACCOUNT_LIST} zeigt alle.`,
  money_account_archived: "Das Geldkonto ist archiviert. Ein aktives Geldkonto angeben.",
  money_account_not_granted: "Das Geldkonto gehört einer anderen Abteilung und ist für die Position nicht freigegeben. Ein anderes Geldkonto angeben oder das Konto für die Abteilung freigeben lassen.",
  money_account_other_department: "Das Geldkonto gehört einer anderen Abteilung als der Haushaltsplan der Position. Ein Geldkonto dieser Abteilung angeben.",
  money_account_kept_elsewhere: "Das Geldkonto wird in diesem Zeitraum im Haushaltsplan einer Abteilung geführt. Ein anderes Geldkonto angeben.",
  default_department_missing: "Der Verein hat keine Standardabteilung, deshalb lässt sich kein Geldkonto zuordnen. Zuerst eine Abteilung als Standardabteilung festlegen.",
  default_department_plan: "Der Haushaltsplan der Position gehört der Standardabteilung; sie bucht im Haushaltsplan des Vereins. Mit budget_position_id eine Position daraus wählen.",
  booking_before_opening: "Der Auszahlungstag liegt vor dem Anfangsbestand des Geldkontos. Einen späteren Tag oder ein anderes Geldkonto angeben.",
  period_reported: "Für diesen Tag gibt es schon einen freigegebenen Kassenbericht des Geldkontos. Einen späteren Tag angeben.",
  payment_day_in_closed_period: "Der Auszahlungstag fällt für das Geldkonto in ein abgeschlossenes Jahr. Einen Tag im laufenden Jahr angeben.",
  cash_negative: "Die Kasse läge damit unter null. Zuerst fehlende Einnahmen oder Einlagen buchen oder ein anderes Geldkonto angeben.",
  amount_invalid: "Der anerkannte Betrag liegt zwischen 1 Cent und dem eingereichten Betrag, und nie unter dem, was für die Auslage schon gebucht ist. Mehr als eingereicht lässt sich nicht anerkennen.",
  note_required: "Wird weniger anerkannt als eingereicht, braucht es eine Begründung in note (10 bis 500 Zeichen). Das Mitglied liest sie.",
  event_required: "Der Beleg nennt keine Veranstaltung. Eine Position mit position_id angeben oder die Veranstaltung zuerst mit receipt_event_set setzen.",
  event_not_found: "Die Veranstaltung des Belegs gibt es im Verein nicht. Eine Position mit position_id angeben.",
  plan_not_found: "Für das Jahr der Veranstaltung gibt es keinen Haushaltsplan des Vereins, oder sie hat kein Datum. Eine Position mit position_id angeben.",
  event_in_other_plan: "Die Veranstaltung hat ihre Hauptposition schon in einem anderen Haushaltsplan. Diese Position mit position_id angeben.",
  presale_plan_mismatch: "Der Vorverkauf der Veranstaltung liegt nicht im Haushaltsplan direkt davor. Eine Position mit position_id angeben.",
};
const NOT_FOUND = "Den Beleg, die Auslage oder die Position gibt es im Verein nicht, oder das vereinsweite Recht „Finanzen verwalten“ fehlt.";
/** The codes with a sentence, for the contract test against the service. */
export const CLAIM_REFUSAL_CODES: readonly string[] = [...new Set([...Object.keys(REFUSAL_SENTENCES), ...Object.values(SENTENCES_OF_STEP).flatMap((codes) => Object.keys(codes))])];

function sentences(key: string, code: string | null, fallback?: string): string[] {
  const steps = SENTENCES_OF_STEP[key] ?? {};
  if (code !== null && Object.hasOwn(steps, code)) return [NOTHING_DONE[key]!, ...steps[code]!];
  const known = Object.hasOwn(SENTENCES_OF, key) ? SENTENCES_OF[key]! : REFUSAL_SENTENCES;
  const reason = code !== null && Object.hasOwn(known, code) ? known[code] : Object.hasOwn(SENTENCES_OF, key) ? undefined : fallback;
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

// ── claim_maybe_paid ──────────────────────────────────────────────────────

const NOTE_MAX = 400;
/** Beside "nothing booked" and the hints (REFUSAL_NOTES_MAX of public-errors.ts). */
const ENTRY_NOTES_MAX = 18;
const DESCRIPTION_MAX = 40;
interface Suspect { id: string; number: number | null; day: string; cents: number; description: string | null }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** An entry that may have paid the claim, from the refusal (amount_cents) or read by itself (expense_cents); null when a field is missing. */
function suspectOf(value: JsonValue): Suspect | null {
  const row = record(value);
  const id = text(row.id);
  const booked = text(row.booking_date);
  const amount = cents(row.amount_cents ?? row.expense_cents);
  if (id === null || !UUID.test(id) || booked === null || !/^\d{4}-\d{2}-\d{2}/u.test(booked) || amount === null) return null;
  return { id, number: cents(row.journal_number), day: booked.slice(0, 10), cents: amount, description: plain(row.description, DESCRIPTION_MAX) };
}
function suspectWords(entry: Suspect, described = true): string {
  return `Nr. ${entry.number ?? entry.id.slice(0, 8)} vom ${day(entry.day)} über ${euro(entry.cents)}${described && entry.description !== null ? ` „${entry.description}“` : ""}`;
}

/** The entries behind the lead, as many to a note as fit. */
function entryNotes(lead: string, words: readonly string[]): string[] {
  const notes: string[] = [];
  for (const entry of words) {
    const last = notes.at(-1);
    if (last === undefined) notes.push(`${lead} ${entry}`);
    else if (last.length + entry.length + 3 <= NOTE_MAX) notes[notes.length - 1] = `${last}; ${entry}`;
    else notes.push(`Dazu ${entry}`);
  }
  return notes;
}

/** 409 claim_maybe_paid: the entries of the service's JSON, named with the id the answer needs. */
export function claimMaybePaid(cause: unknown, coded: JsonValue | null): void {
  const refusal = record(coded ?? undefined);
  if (!isConnectorError(cause) || cause.code !== "CONFLICT" || refusal.code !== "claim_maybe_paid" || !Array.isArray(refusal.entries)) return;
  const rows = refusal.entries.flatMap((value) => {
    const entry = suspectOf(value);
    if (entry === null) return [];
    // attachable false: receipt_attach refuses it.
    return [{ entry, closed: record(value).attachable === false }];
  });
  if (rows.length === 0) return;
  const open = cents(refusal.open_amount_cents);
  const lead = rows.length === 1 ? "Vielleicht hat diese Buchung die Auslage schon bezahlt:" : "Vielleicht hat eine dieser Buchungen die Auslage schon bezahlt:";
  const words = (described: boolean) => rows.map(({ entry, closed }) => `${suspectWords(entry, described)} (entry_id ${entry.id}${closed ? ", nicht anhängbar" : ""})`);
  // Every entry is named with its id, never cut within one; many of them without their text.
  const all = entryNotes(lead, words(true));
  const listed = all.length <= ENTRY_NOTES_MAX ? all : entryNotes(lead, words(false));
  const notes = listed.slice(0, ENTRY_NOTES_MAX);
  const left = rows.length - notes.reduce((sum, note) => sum + note.split("(entry_id ").length - 1, 0);
  const hints = [
    // The service leaves out what not_paid_by names, so the next refusal reaches the rest.
    left > 0 ? `${left} weitere Buchungen passen nicht in diese Meldung: Der nächste Versuch nennt sie, wenn alle bisher genannten in not_paid_by stehen.` : null,
    rows.some((row) => row.closed) ? "Nicht anhängbar heißt: mehr als offen ist, oder nicht auf einer Kasse oder einem Bankkonto gebucht. War sie doch die Auszahlung, zuerst den anerkannten Betrag mit receipt_approve_claim berichtigen oder die Buchung stornieren." : null,
  ].filter((hint): hint is string => hint !== null).join(" ");
  const nothing = `${NOTHING_DONE[CLAIM_SETTLE]!}${open === null || open < 0 ? "" : ` Offen sind von der Auslage noch ${euro(open)}.`}`;
  withRefusalNotes(cause, [nothing, ...notes.map((note) => `${note}.`), ...(hints === "" ? [] : [hints])]);
}

/** A refusal the read state already shows, with the code of the service: no confirmation for a step it would refuse. */
function refused(key: string, code: string, context: RequestContext, kind: "CONFLICT" | "VALIDATION_FAILED" = "CONFLICT", ...reason: readonly string[]): Error {
  const notes = reason.length === 0 ? sentences(key, code) : [NOTHING_DONE[key]!, ...reason];
  return withRefusalNotes(createConnectorError({ code: kind, message: notes.join(" "), detail: code, request_id: context.request_id, retryable: false }), notes);
}
/** receipt_attach once more: the entry pays the claim already. Said as done, never behind "nothing attached". */
function attachedAlready(reason: string, context: RequestContext): Error {
  return withRefusalNotes(createConnectorError({ code: "CONFLICT", message: reason, detail: "entry_pays_claim_already", request_id: context.request_id, retryable: false }), [reason]);
}
function noConfirmation(key: string, reason: string, context: RequestContext): Error {
  const notes = [NOTHING_DONE[key]!, reason];
  return withRefusalNotes(createConnectorError({ code: "CONFLICT", message: notes.join(" "), request_id: context.request_id, retryable: false }), notes);
}
const UNREADABLE = "Der Stand ließ sich für die Vorschau nicht vollständig lesen. Bitte erneut aufrufen.";
const OPEN_UNREADABLE = "Der offene Betrag der Auslage ist nicht zu lesen, deshalb gibt es keine Bestätigung. Bitte später erneut versuchen.";
const CHANGED = "Beleg, Auslage, Buchung, Position oder Geldkonto haben sich seit der Vorschau geändert. Bitte eine neue Vorschau erstellen und prüfen.";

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
  return { ...sent(input, ["settlement_method", "note", "not_paid_by"]), ...settlement };
}

function pick(value: JsonValue, fields: readonly string[]): JsonObject {
  const row = record(value);
  return Object.fromEntries(fields.filter((field) => row[field] !== undefined).map((field) => [field, row[field]!]));
}
/**
 * The receipt after the step. The values of an earlier analysis stay out: while the new one runs
 * they would read like its result. Of the claim in it only what is open now.
 */
export function claimScanAnswer(value: JsonValue): JsonValue {
  const row = record(value);
  const open = cents(record(row.claim).open_amount_cents);
  return { ...(open === null ? {} : { open_amount_cents: open }), scan_id: row.id ?? null, claim_id: row.expense_record_id ?? null, ...pick(value, ["club_id", "kind", "status", "analysis_attempts", "event_id", "event_title", "processed_at"]) };
}
/** The settled claim without bank account, account holder and the ids of the persons. */
export function claimAnswer(value: JsonValue): JsonValue {
  return {
    claim_id: record(value).id ?? null,
    ...pick(value, ["club_id", "status", "title", "amount_cents", "approved_amount_cents", "open_amount_cents", "payouts", "settlement_method", "money_account_id", "budget_position_id", "booking_entry_id", "settled_at", "receipt_scan_id", "notes"]),
  };
}

/** ReceiptScanRead without persons (submitted_by, processed_by, the actor of a pending action) and without the sealed copies for the devices of the member. */
const SCAN_FIELDS = [
  "id", "club_id", "file_id", "kind", "status", "file_sha256", "ocr_result", "suggestion", "analysis_attempts", "analyzed_at", "analysis_error", "processed_at", "booking_entry_id",
  "expense_record_id", "reject_reason", "assigned_plan_id", "file_pending_delete", "event_id", "event_title", "created_at", "updated_at", "locked",
] as const;
/** ExpenseClaimRead without iban, account_holder, member_id and submitted_by. */
const CLAIM_FIELDS = [
  "id", "club_id", "status", "title", "amount_cents", "approved_amount_cents", "open_amount_cents", "payouts", "expense_date", "payout_wish", "budget_position_id", "settlement_method",
  "money_account_id", "settled_at", "booking_entry_id", "reject_reason", "notes", "receipt_scan_id", "created_at", "approved_at",
] as const;
function receiptOf(value: JsonValue, claimOf: (claim: JsonValue) => JsonValue): JsonValue {
  const row = record(value);
  return {
    ...pick(value, SCAN_FIELDS),
    // What a stuck assignment needs to be resumed; no person in it.
    ...(row.pending_action === undefined ? {} : { pending_action: row.pending_action === null ? null : pick(row.pending_action, ["art", "ziel", "plan_id", "eingaben", "lease_until"]) }),
    ...(row.claim === undefined ? {} : { claim: row.claim === null ? null : claimOf(row.claim) }),
  };
}
/** A receipt after a step (create, attach, book, reject, event, withdraw): the service embeds the claim with its full bank account in some of them. */
export function receiptAnswer(value: JsonValue): JsonValue { return receiptOf(value, (claim) => pick(claim, CLAIM_FIELDS)); }
/** A receipt that is read: whose claim it is (member_id) and whether a transfer is possible, never the account itself. */
export function receiptRead(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(receiptRead);
  return receiptOf(value, (claim) => ({ ...pick(claim, [...CLAIM_FIELDS, "member_id"]), ...(record(claim).iban === undefined ? {} : { has_bank_details: text(record(claim).iban) !== null }) }));
}

// ── previews ──────────────────────────────────────────────────────────────

type Shown = { effect: JsonValue; content: Pick<K14PreviewContent, "safe_summary" | "binding" | "binding_stale" | "affected_count"> };

/** `kept`: the position an approved claim merely keeps; nothing is booked on it, so its plan may be closed. */
async function readPosition(key: string, positionId: string, context: RequestContext, client: ComvenioApiClient, kept = false) {
  const position = assertHerkunft(await request(client, context, "GET", `/positions/${positionId}`), context, "Position");
  const rows = await request(client, context, "GET", `/clubs/${context.club_id}/finance-plans`);
  const plan = (Array.isArray(rows) ? rows.map(record) : []).find((row) => row.id === position.finance_plan_id);
  // Only an active plan takes bookings (plan_allows_booking of the service).
  if (!kept && plan !== undefined && typeof plan.status === "string" && plan.status !== "ACTIVE") throw refused(key, "plan_closed", context);
  const start = text(plan?.period_start);
  const label = cents(plan?.year) ?? (start === null ? null : Number(start.slice(0, 4)));
  return {
    name: position.name ?? null, start, end: text(plan?.period_end), year: label,
    plan_id: text(position.finance_plan_id), department_id: text(position.department_id), team_id: text(position.team_id),
    words: (max: number) => `${named("Position", position.name, positionId, max)}${label === null ? "" : ` (Haushaltsplan ${label})`}`,
    state: [positionId, position.name ?? null, position.finance_plan_id ?? null, plan?.status ?? null, start, plan?.period_end ?? null] as JsonValue[],
  };
}

/** Why nothing fits: more entries than the sentence holds, a long note, or neither. */
function tooLong(fits: (form: Form) => boolean): string {
  if (fits(DATA_FORMS[1]!)) {
    return "So viele Buchungen passen nicht einzeln in die Bestätigung, und ohne Nummer, Tag und Betrag jeder Buchung kann niemand die Frage beantworten. "
      + "Bitte in der Comvenio-App beantworten und dort erstatten: Finanzen, „Belege“, Bereich „Offene Erstattungen“. Dort steht jede Buchung einzeln.";
  }
  if (fits(DATA_FORMS[0]!)) return "Die Begründung (note) passt nicht im Wortlaut in die Bestätigung. Bitte kürzer fassen.";
  return "Die Vorschau passt nicht vollständig in die Bestätigung. Bitte den Schritt in der Web-App ausführen.";
}
function finish(key: string, context: RequestContext, effect: JsonObject, parts: (form: Form) => readonly (string | null)[], state: JsonValue): Shown {
  const data = showsEffects(context);
  const words = (form: Form) => parts({ ...form, data }).filter((part): part is string => part !== null).join(" ");
  const fits = (form: Form) => words(form).length <= SUMMARY_MAX;
  const form = [...FORMS, ...(data ? DATA_FORMS : [])].find(fits);
  if (form === undefined) throw noConfirmation(key, tooLong(fits), context);
  const summary = words(form);
  return {
    effect,
    content: {
      safe_summary: summary, affected_count: 1,
      binding: `expense_claim:${createHash("sha256").update(JSON.stringify([key, state])).digest("hex")}`,
      binding_stale: () => noConfirmation(key, CHANGED, context),
    },
  };
}

/** The claim of the person who confirms: allowed (receipt-capture v1 § 3), and said. */
const isOwn = (claim: JsonObject, context: RequestContext): boolean => context.subject_id !== null && text(claim.submitted_by)?.toLowerCase() === context.subject_id.toLowerCase();
const OWN_CLAIM = "Es ist deine eigene Auslage.";
/** Nobody is told of a claim whose member was anonymized (receipt_notify, expense_claims.ANONYMOUS_USER). */
const NOBODY = "00000000-0000-0000-0000-000000000000";
const tellsMember = (claim: JsonObject): boolean => text(claim.submitted_by) !== null && claim.submitted_by !== NOBODY && claim.member_id !== null;
/** The note of the caller as it is sent; one the dialog must not show is refused, never left out in silence. */
function noteOf(key: string, input: JsonObject, context: RequestContext): string | null {
  const note = text(input.note)?.trim() || null;
  if (note !== null && containsSensitiveRawValue(note)) {
    throw noConfirmation(key, "Die Begründung (note) enthält eine Angabe, die keine Bestätigung zeigt, etwa eine IBAN, eine E-Mail-Adresse oder ein Kennwort. Bitte ohne sie schreiben.", context);
  }
  return note;
}
const noteWords = (lead: string, note: string, form: Form): string => `${lead}: ${form.note === "data" ? "im Wortlaut in preview_effects unter note" : `„${note.replace(/[\s\u0000-\u001f\u007f-\u009f]+/gu, " ")}“`}.`;

/** A stored action whose lease still runs; an expired one the service may clear by itself. */
function actionRuns(pending: JsonValue | undefined): boolean {
  const until = Date.parse(text(record(pending).lease_until) ?? "");
  return Number.isFinite(until) && until > Date.now();
}

async function approvePreview(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<Shown> {
  claimApproveCheck(input, context);
  const scan = assertHerkunft(await request(client, context, "GET", `/receipt-scans/${String(input.scan_id)}`), context, "Eingangsbeleg");
  if (scan.kind !== "EXPENSE_CLAIM") throw refused(CLAIM_APPROVE, "receipt_scan_kind", context);
  // An approved claim is decided anew, before its payout or after the payout was reversed.
  const again = scan.status === "APPROVED";
  if (!again && !OPEN_SCAN.includes(String(scan.status))) throw refused(CLAIM_APPROVE, "receipt_scan_processed", context);
  if (actionRuns(scan.pending_action)) throw refused(CLAIM_APPROVE, "receipt_action_pending", context);
  const claim = record(scan.claim);
  if (text(claim.id) === null) throw refused(CLAIM_APPROVE, "claim_missing", context);
  if (claim.status !== (again ? "APPROVED" : "SUBMITTED")) throw refused(CLAIM_APPROVE, "claim_not_submitted", context);
  const claimed = cents(claim.amount_cents);
  const approved = cents(input.amount_cents);
  if (claimed === null || approved === null) throw noConfirmation(CLAIM_APPROVE, UNREADABLE, context);
  const previous = again ? cents(claim.approved_amount_cents) || claimed : null;
  if (approved > claimed) throw refused(CLAIM_APPROVE, "amount_invalid", context, "VALIDATION_FAILED");
  const { open, payouts } = previous === null ? { open: approved, payouts: [] } : openAmount(CLAIM_APPROVE, claim, context);
  // Who does not read the journal gets no payouts, but the open amount.
  const paid = previous === null ? 0 : Math.max(payouts.reduce((sum, entry) => sum + entry.cents, 0), previous - open);
  if (approved < paid) {
    const booked = payouts.length === 0 ? "" : ` (${bookedBrief(payouts)})`;
    throw refused(CLAIM_APPROVE, "amount_invalid", context, "VALIDATION_FAILED", `Für diese Auslage sind schon ${euro(paid)} gebucht${booked}, weniger lässt sich nicht anerkennen. Ist eine Buchung falsch, zuerst sie mit reverse stornieren.`);
  }
  const settles = paid > 0 && approved === paid;
  const less = approved < claimed;
  const note = noteOf(CLAIM_APPROVE, input, context);
  if (less && (note?.length ?? 0) < NOTE_MIN) throw refused(CLAIM_APPROVE, "note_required", context, "VALIDATION_FAILED");
  const event = input.create_event_position === true;
  if (event && text(scan.event_id) === null) throw refused(CLAIM_APPROVE, "event_required", context, "VALIDATION_FAILED");
  const kept = again && !event && String(input.position_id).toLowerCase() === text(claim.budget_position_id)?.toLowerCase();
  const reason = text(claim.notes);
  if (kept && previous === approved && (note === null || note === reason)) {
    throw refused(CLAIM_APPROVE, "receipt_scan_processed", context, "CONFLICT", "Die Auslage ist schon genau so anerkannt, es gibt nichts zu berichtigen.");
  }
  const position = event ? null : await readPosition(CLAIM_APPROVE, String(input.position_id), context, client, kept);
  // After a reversed payout the file stays in its plan. A claim that is not approved yet the service then refuses with every position (refuse_any_action).
  // With a stuck action both are open: the service may discard it, and the plan with it (clear_stale_action).
  const fixed = (scan.pending_action ?? null) === null ? text(scan.assigned_plan_id) : null;
  if (fixed !== null && !again) {
    throw refused(CLAIM_APPROVE, "receipt_plan_fixed", context, "CONFLICT", `Die Belegdatei liegt schon fest in einem Haushaltsplan, deshalb lässt sich die Auslage nicht mehr anerkennen, gleich auf welcher Position. Mit receipt_attach geht es weiter: mit einer Ausgabe über genau ${euro(claimed)}, die sie bezahlt hat.`);
  }
  if (fixed !== null && position !== null && position.plan_id !== null && position.plan_id !== fixed) throw refused(CLAIM_APPROVE, "receipt_plan_fixed", context);
  const where = (max: number) => position?.words(max) ?? named("der Hauptposition der Veranstaltung", scan.event_title, scan.event_id, max);
  const claimWords = (max: number) => `${named("Auslage", claim.title, claim.id, max)} über ${euro(claimed)}`;
  return finish(CLAIM_APPROVE, context, {
    type: "expense_claim_approve", scan_id: input.scan_id ?? null, claim_id: claim.id ?? null, title: plain(claim.title), claimed_cents: claimed, approved_cents: approved,
    corrects: again, previous_approved_cents: previous, open_after_cents: approved - paid, payouts: payoutRows(payouts), settles_claim: settles,
    position_id: input.position_id ?? null, position_name: plain(position?.name), plan_year: position?.year ?? null,
    event_id: event ? scan.event_id ?? null : null, may_create_position: event, note, own_claim: isOwn(claim, context), books_entry: false, reversible: false,
  }, (form) => { const max = form.name; return [
    previous === null ? `${claimWords(max)} mit ${euro(approved)} anerkennen, auf ${where(max)}.`
      : previous === approved ? `Anerkannte ${claimWords(max)} berichtigen: Es bleiben ${euro(approved)} anerkannt, künftig auf ${where(max)}.`
        : `Anerkannte ${claimWords(max)} berichtigen: bisher ${euro(previous)} anerkannt, künftig ${euro(approved)}, auf ${where(max)}.`,
    isOwn(claim, context) ? OWN_CLAIM : null,
    paid === 0 ? null : `Gebucht sind davon schon ${payouts.length === 0 ? euro(paid) : bookedWords(payouts, form)}; ${settles
      ? "damit ist nichts mehr offen, und die Auslage ist erledigt: Eine Erstattung mit expense_claim_settle folgt nicht mehr."
      : `offen sind danach noch ${euro(approved - paid)}.`}`,
    event ? "Fehlt diese Position, legt der Dienst sie im Haushaltsplan des Vereins an, mit 0 € Planung." : null,
    less ? "Es wird weniger anerkannt als eingereicht." : null,
    note === null ? null : noteWords(tellsMember(claim) ? "Das Mitglied liest die Begründung" : "Begründung", note, form),
    again && note === null && reason !== null ? "Die bisherige Begründung entfällt." : null,
    input.description === undefined ? null : `Der Titel der Auslage wird ersetzt${quoted(input.description, max) === null ? "" : ` durch ${quoted(input.description, max)}`}.`,
    settles ? "Im Journal entsteht nichts und es fließt kein Geld." : "Im Journal entsteht noch nichts und es fließt kein Geld: Gebucht wird erst beim Erstatten (expense_claim_settle).",
    again ? null : "Danach lässt sich die Auslage nicht mehr ablehnen oder zurückziehen.",
    !tellsMember(claim) ? null : !again ? "Das Mitglied erhält einen Hinweis."
      : previous === approved ? "Das Mitglied erhält keinen Hinweis." : "Das Mitglied erhält einen Hinweis mit beiden Beträgen.",
  ]; }, [
    claim.id ?? null, scan.status ?? null, claim.status ?? null, claimed, claim.title ?? null, event ? scan.event_id ?? null : null, position?.state ?? null,
    previous, reason, claim.budget_position_id ?? null, fixed, previous === null ? null : open, payoutRows(payouts),
  ]);
}

type Position = Awaited<ReturnType<typeof readPosition>>;
/** The accounts the node of the position may book on, by the account rule of the service. */
async function bookingAccounts(position: Position, context: RequestContext, client: ComvenioApiClient): Promise<JsonObject[]> {
  if (position.plan_id === null) throw noConfirmation(CLAIM_SETTLE, UNREADABLE, context);
  // The position's team, else its department, else the club; a team that is gone counts as its department (account_grants.node_of_position).
  const nodes: Record<string, string>[] = [
    ...(position.team_id === null ? [] : [{ node_kind: "TEAM", node_id: position.team_id }]),
    position.department_id === null ? { node_kind: "CLUB" } : { node_kind: "DEPARTMENT", node_id: position.department_id },
  ];
  for (const query of nodes) {
    try {
      const answer = record(await request(client, context, "GET", `/clubs/${context.club_id}/finance-plans/by-id/${position.plan_id}/booking-accounts`, { query }));
      if (!Array.isArray(answer.accounts)) throw noConfirmation(CLAIM_SETTLE, UNREADABLE, context);
      return answer.accounts.map(record);
    } catch (cause) {
      if (!isConnectorError(cause) || cause.code !== "NOT_FOUND") throw cause;
    }
  }
  return [];
}

/**
 * The account of the payout: the named one, else exactly the one the service would take
 * (receipt_assignment._payout_account): an own account of the position's department, its default bank
 * account or its one till. An account of another department counts only by name, granted or default.
 */
async function payoutAccount(input: JsonObject, method: Method, position: Position, context: RequestContext, client: ComvenioApiClient): Promise<JsonObject> {
  const fits = (row: JsonObject) => ACCOUNT_KINDS[method].includes(String(row.kind));
  const wanted = text(input.money_account_id)?.toLowerCase() ?? null;
  if (wanted === null) {
    if (method === "OTHER") throw refused(CLAIM_SETTLE, "account_method_mismatch", context, "VALIDATION_FAILED");
    const own = (await bookingAccounts(position, context, client))
      .filter((row) => fits(row) && OWN_ACCOUNT.includes(String(row.reason_code)) && (method === "CASH" || row.default === true));
    if (own.length !== 1) throw refused(CLAIM_SETTLE, "money_account_required", context, "VALIDATION_FAILED");
    return own[0]!;
  }
  const rows = await request(client, context, "GET", `/clubs/${context.club_id}/money-accounts`);
  if (!Array.isArray(rows)) throw noConfirmation(CLAIM_SETTLE, UNREADABLE, context);
  const found = rows.map(record).find((row) => String(row.id).toLowerCase() === wanted && fits(row) && (row.archived_at ?? null) === null
    && (row.club_id === undefined || row.club_id === null || row.club_id === context.club_id));
  if (found === undefined) throw refused(CLAIM_SETTLE, "account_method_mismatch", context, "VALIDATION_FAILED");
  return found;
}

const READS_AT_ONCE = 10;
/** The entries of not_paid_by, each read: the person is asked about what stands in the journal, not about an id. */
async function readSuspects(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<Suspect[]> {
  const ids = Array.isArray(input.not_paid_by) ? [...new Set(input.not_paid_by.map((id) => String(id).toLowerCase()))] : [];
  const found: Suspect[] = [];
  // Up to a thousand (receipt-capture v1.1 § 2): a few at a time, in the order given.
  for (let start = 0; start < ids.length; start += READS_AT_ONCE) {
    found.push(...await Promise.all(ids.slice(start, start + READS_AT_ONCE).map(async (id) => {
      const entry = suspectOf(assertHerkunft(await request(client, context, "GET", `/entries/${id}`), context, "Buchung"));
      if (entry === null) throw noConfirmation(CLAIM_SETTLE, UNREADABLE, context);
      return entry;
    })));
  }
  return found;
}
const totalOf = (entries: readonly Suspect[]): string => euro(entries.reduce((sum, entry) => sum + entry.cents, 0));
function suspectQuestion(entries: readonly Suspect[], form: Form): string | null {
  if (entries.length === 0) return null;
  const ask = "Frage an den Menschen, der bestätigt: Hat";
  const listed = entries.map((entry) => suspectWords(entry, form.described));
  if (entries.length === 1) return `${ask} Buchung ${listed[0]} diese Auslage schon bezahlt? Nur bestätigen, wenn nicht; sonst wird sie doppelt bezahlt.`;
  const which = form.suspects === "each" ? `eine dieser Buchungen diese Auslage schon bezahlt: ${listed.join("; ")}`
    : `eine dieser ${entries.length} Buchungen (zusammen ${totalOf(entries)}; jede einzeln mit Nummer, Tag und Betrag in preview_effects unter not_paid_by) diese Auslage schon bezahlt`;
  return `${ask} ${which}? Nur bestätigen, wenn keine davon; sonst wird sie doppelt bezahlt.`;
}

/** The entries the service counts for the claim (payouts), null for one that cannot be read; null without the list. */
function payoutsOf(claim: JsonObject): (Suspect | null)[] | null {
  return Array.isArray(claim.payouts) ? claim.payouts.map((value) => { const row = record(value); return suspectOf({ ...row, id: row.entry_id ?? null }); }) : null;
}
/**
 * What the claim still gets, as the service says it: open_amount_cents (approved less its standing
 * entries) and those entries. An older service names neither; the amount is never computed here.
 */
function openAmount(key: string, claim: JsonObject, context: RequestContext): { open: number; payouts: Suspect[] } {
  const open = cents(claim.open_amount_cents);
  const rows = payoutsOf(claim);
  if (open === null || open < 0 || rows === null || rows.includes(null)) throw noConfirmation(key, OPEN_UNREADABLE, context);
  return { open, payouts: rows.filter((row): row is Suspect => row !== null) };
}
function bookedWords(payouts: readonly Suspect[], form: Pick<Form, "payouts" | "data">): string {
  if (form.payouts === "each" || payouts.length === 1) return payouts.map((entry) => suspectWords(entry, false)).join("; ");
  return `${payouts.length} Buchungen, zusammen ${totalOf(payouts)}${form.data ? " (jede einzeln in preview_effects unter payouts)" : ""}`;
}
/** The same for a refusal, which shows no effect to read them in. */
function bookedBrief(payouts: readonly Suspect[]): string {
  return bookedWords(payouts, { payouts: payouts.length > 3 ? "sum" : "each", data: false });
}
function approvedWords(approved: number, payouts: readonly Suspect[], form: Form): string {
  return `Anerkannt sind ${euro(approved)}${payouts.length === 0 ? "" : `, gebucht sind davon schon ${bookedWords(payouts, form)}`}.`;
}
const payoutRows = (payouts: readonly Suspect[]) => payouts.map((entry) => ({ entry_id: entry.id, journal_number: entry.number, booking_date: entry.day, amount_cents: entry.cents }));

async function settlePreview(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<Shown> {
  const claim = assertHerkunft(await request(client, context, "GET", `/expense-claims/${String(input.claim_id)}`), context, "Auslage");
  // In the order of the service: a paid claim answers like one with nothing open.
  const stillOpen = claim.status === "APPROVED" || claim.status === "PAID" ? cents(claim.open_amount_cents) : null;
  if (stillOpen === 0) {
    const { payouts } = openAmount(CLAIM_SETTLE, claim, context);
    const booked = payouts.length === 0 ? "" : `, gebucht sind schon ${bookedBrief(payouts)}`;
    throw refused(CLAIM_SETTLE, "claim_nothing_open", context, "CONFLICT", `Von der Auslage ist nichts mehr offen${booked}. ${WAY_BACK}`);
  }
  if (claim.status === "PAID" && stillOpen !== null && stillOpen > 0) {
    // Reversed before the service opened a claim again (receipt-capture v1.1 § 5 no. 4).
    throw refused(CLAIM_SETTLE, "claim_not_approved", context, "CONFLICT", `Die Auslage gilt als erstattet, obwohl noch ${euro(stillOpen)} offen sind: Ihre Auszahlung wurde storniert, bevor der Dienst eine Auslage danach wieder öffnete.`,
      "Zuerst im Journal nachsehen, ob die Auszahlung seither schon neu gebucht wurde: „comvenio finance run plan-period journal“ mit plan_id. Steht sie dort, nichts mehr buchen. Nur wenn nicht, den Betrag mit ihrer Quittung von Hand buchen (entry_create mit receipt_file_id).");
  }
  if (claim.status !== "APPROVED") throw refused(CLAIM_SETTLE, "claim_not_approved", context);
  const method = input.settlement_method as Method;
  if (method === "TRANSFER" && text(claim.iban) === null) throw refused(CLAIM_SETTLE, "bank_details_required", context);
  const positionId = text(input.budget_position_id) ?? text(claim.budget_position_id);
  if (positionId === null) throw refused(CLAIM_SETTLE, "position_required", context, "VALIDATION_FAILED");
  const approved = cents(claim.approved_amount_cents) || cents(claim.amount_cents);
  if (!approved) throw noConfirmation(CLAIM_SETTLE, UNREADABLE, context);
  const { open: amount, payouts } = openAmount(CLAIM_SETTLE, claim, context);
  const note = noteOf(CLAIM_SETTLE, input, context);
  const settledOn = text(input.settled_on) ?? today();
  if (settledOn > today()) throw refused(CLAIM_SETTLE, "booking_date_in_future", context, "VALIDATION_FAILED");
  const position = await readPosition(CLAIM_SETTLE, positionId, context, client);
  if (position.start !== null && position.end !== null && (settledOn < position.start || settledOn > position.end)) throw refused(CLAIM_SETTLE, "position_not_in_period", context, "VALIDATION_FAILED");
  const account = await payoutAccount(input, method, position, context, client);
  const accountId = text(account.id);
  if (accountId === null) throw noConfirmation(CLAIM_SETTLE, UNREADABLE, context);
  settlements.set(input, { money_account_id: accountId, settled_on: settledOn, budget_position_id: positionId });
  const suspects = await readSuspects(input, context, client);
  const wish = claim.payout_wish === "CASH" || claim.payout_wish === "TRANSFER" ? claim.payout_wish : null;
  return finish(CLAIM_SETTLE, context, {
    type: "expense_claim_settle", claim_id: input.claim_id ?? null, title: plain(claim.title), amount_cents: amount, approved_cents: approved,
    payouts: payoutRows(payouts), settlement_method: method, settled_on: settledOn,
    money_account_id: accountId, money_account_name: plain(account.name), position_id: positionId, position_name: plain(position.name), plan_year: position.year,
    not_paid_by: suspects.map((entry) => ({ entry_id: entry.id, journal_number: entry.number, booking_date: entry.day, amount_cents: entry.cents, description: entry.description })),
    note, own_claim: isOwn(claim, context), books_entry: true, needs_approval: true, moves_money: false, reversal_reopens_claim: true,
  }, (form) => { const max = form.name; return [
    suspectQuestion(suspects, form),
    `${named("Auslage", claim.title, claim.id, max)} erstatten: ${euro(amount)} ${METHOD_WORDS[method]} am ${day(settledOn)}, ${named(account.kind === "CASH" ? "Kasse" : "Bankkonto", account.name, account.id, max)}.`,
    isOwn(claim, context) ? OWN_CLAIM : null,
    payouts.length === 0 && amount === approved ? null : `${approvedWords(approved, payouts, form)} Offen sind noch ${euro(amount)}.`,
    wish !== null && wish !== method ? `Gewünscht hat das Mitglied die Auszahlung ${METHOD_WORDS[wish]}.` : null,
    "Comvenio zahlt nichts aus, es verbucht die Auszahlung nur: Das Geld muss selbst übergeben oder überwiesen werden.",
    `Im Journal entsteht eine Ausgabe über ${euro(amount)} auf ${position.words(max)} mit eigener Journalnummer; sie wartet dort auf die Freigabe.`,
    note === null ? null : noteWords("Notiz an der Buchung", note, form),
    "Der Beleg gehört danach zu dieser Buchung, und die Auslage ist erledigt. Wird die Buchung storniert, ist die Auslage wieder offen: Sie lässt sich neu erstatten, bei falschem Betrag vorher mit receipt_approve_claim berichtigen.",
    tellsMember(claim) ? "Das Mitglied erhält einen Hinweis." : null,
  ]; }, [
    claim.id ?? null, claim.status ?? null, claim.title ?? null, amount, approved, payouts.map((entry) => ({ ...entry })), claim.payout_wish ?? null, text(claim.iban)?.slice(-4) ?? null,
    settledOn, position.state, accountId, account.name ?? null, account.kind ?? null, suspects.map((entry) => ({ ...entry })),
  ]);
}

/** Money that stays in the club pays no claim (claim_payouts.NO_EXPENSE). */
const NO_PAYOUT: Readonly<Record<string, string>> = {
  ACCOUNT_TRANSFER: "eine Umbuchung zwischen Geldkonten", DEPARTMENT_TRANSFER: "eine Umbuchung zwischen Abteilungen", OPENING_CORRECTION: "eine Bestandskorrektur",
};

/** receipt_attach: null for a receipt of the club; else what the entry pays and what stays open. */
async function attachPreview(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<Shown | null> {
  const scan = assertHerkunft(await request(client, context, "GET", `/receipt-scans/${String(input.scan_id)}`), context, "Eingangsbeleg");
  if (scan.kind !== "EXPENSE_CLAIM") return null;
  const no = (code: string, reason: string) => refused(RECEIPT_ATTACH, code, context, "CONFLICT", reason);
  const claim = record(scan.claim);
  if (text(claim.id) === null) throw no("claim_missing", REFUSAL_SENTENCES.claim_missing!);
  const entryId = text(record(input.data).entry_id);
  if (entryId === null) throw noConfirmation(RECEIPT_ATTACH, UNREADABLE, context);
  // Among the entries the service counts already. An approved claim with nothing open is the exception: there the service
  // takes the entry once more and settles the claim with it.
  const counted = (payoutsOf(claim) ?? []).find((payout) => payout?.id.toLowerCase() === entryId.toLowerCase()) ?? null;
  const left = cents(claim.open_amount_cents);
  if (counted !== null && left !== null && (left > 0 || claim.status === "PAID")) {
    throw attachedAlready(`Buchung ${suspectWords(counted, false)} zählt schon zur ${named("Auslage", claim.title, claim.id)}. ${left > 0 ? `Offen sind noch ${euro(left)}; den Rest mit expense_claim_settle erstatten.` : "Von ihr ist nichts mehr offen."}`, context);
  }
  // Not approved yet: the entry approves the claim with its full amount (receipt_assignment._refuse_claim_payout).
  const approves = OPEN_SCAN.includes(String(scan.status)) && claim.status === "SUBMITTED";
  if (!approves && (scan.status !== "APPROVED" || claim.status !== "APPROVED")) throw no("receipt_scan_processed", `Die Auslage ist schon bezahlt oder abgelehnt, oder ihr Beleg wird gerade ausgewertet. Den Stand zeigt ${SHOW_SCAN}.`);
  const approved = (approves ? null : cents(claim.approved_amount_cents)) || cents(claim.amount_cents);
  if (!approved) throw noConfirmation(RECEIPT_ATTACH, UNREADABLE, context);
  const { open, payouts } = approves ? { open: approved, payouts: [] } : openAmount(RECEIPT_ATTACH, claim, context);
  const row = assertHerkunft(await request(client, context, "GET", `/entries/${entryId}`), context, "Buchung");
  if (text(row.reversal_of_entry_id) !== null) throw refused(RECEIPT_ATTACH, "entry_reversal_fixed", context);
  const stays = Object.hasOwn(NO_PAYOUT, String(row.source_type)) ? NO_PAYOUT[String(row.source_type)]! : null;
  if (stays !== null) throw no("entry_no_payout", `Die Buchung ist ${stays}: Das Geld bleibt im Verein. Eine andere Buchung wählen oder die Auslage mit expense_claim_settle erstatten.`);
  if (text(row.reversed_by_entry_id) !== null) throw refused(RECEIPT_ATTACH, "entry_already_reversed", context);
  if (!cents(row.expense_cents)) throw no("amount_mismatch", "Eine Auslage bezahlt nur eine Ausgabe. Diese Buchung ist keine; bitte eine andere wählen.");
  const entry = suspectOf(row);
  if (entry === null) throw noConfirmation(RECEIPT_ATTACH, UNREADABLE, context);
  if (approves && entry.cents !== open) throw no("amount_mismatch", `Die Auslage ist noch nicht anerkannt; dafür braucht es eine Buchung über genau ${euro(open)}. Sonst zuerst mit receipt_approve_claim anerkennen.`);
  // Counted already (nothing is open, see above): it takes nothing off the open amount again.
  if (counted === null && entry.cents > open) throw no("amount_mismatch", `Die Buchung geht über ${euro(entry.cents)}, offen sind aber nur ${euro(open)}. Eine passende Buchung wählen oder zuerst den anerkannten Betrag mit receipt_approve_claim berichtigen.`);
  const rest = counted === null ? open - entry.cents : open;
  // receipt_assignment.attach: with a receipt of its own or in another plan than the file only the claim is linked.
  const ownReceipt = text(row.receipt_file_id);
  const fixed = text(scan.assigned_plan_id);
  const linksOnly = ownReceipt === null ? fixed !== null && fixed !== text(row.finance_plan_id) : ownReceipt !== text(scan.file_id);
  const done = "eine Erstattung mit expense_claim_settle folgt nicht mehr.";
  return finish(RECEIPT_ATTACH, context, {
    type: "claim_payment", scan_id: input.scan_id ?? null, claim_id: claim.id ?? null, title: plain(claim.title), entry_id: entry.id, journal_number: entry.number, booking_date: entry.day, amount_cents: entry.cents,
    open_cents: open, open_after_cents: rest, payouts: payoutRows(payouts), approves_claim: approves, links_only: linksOnly, own_claim: isOwn(claim, context), books_entry: false, reversal_reopens_claim: true,
  }, (form) => { const max = form.name; return [
    // From the inbox the file moves into the plan of the entry in any case and stays there (receipt_assignment._move).
    linksOnly ? `${named("Auslage", claim.title, claim.id, max)} der Buchung ${suspectWords(entry, form.described)} zuordnen. ${fixed === null
      ? "Die Buchung bleibt, wie sie ist; die Belegdatei der Auslage zieht aus dem Belegeingang fest in den Haushaltsplan der Buchung um." : "Buchung und Belegdatei bleiben, wie sie sind."}`
      : `Beleg der ${named("Auslage", claim.title, claim.id, max)} an Buchung ${suspectWords(entry, form.described)} hängen.`,
    isOwn(claim, context) ? OWN_CLAIM : null,
    payouts.length === 0 ? null : approvedWords(approved, payouts, form),
    approves ? `Die Auslage ist noch nicht anerkannt: Die Buchung erkennt sie mit ${euro(open)} an und bezahlt sie ganz, danach ist nichts mehr offen.`
      : counted !== null ? "Die Buchung zählt schon zu dieser Auslage, offen ist nichts mehr."
        : rest === 0 ? `Die Buchung bezahlt damit die Auslage: Offen sind jetzt ${euro(open)}, danach nichts mehr.`
          : `Die Buchung bezahlt damit einen Teil der Auslage: Offen sind jetzt ${euro(open)}, danach noch ${euro(rest)}.`,
    rest === 0 ? `Die Auslage ist dann erledigt, ${done}`
      : `Für die ${euro(entry.cents)} dieser Buchung folgt keine Erstattung mehr; mit expense_claim_settle lässt sich nur noch der Rest erstatten.`,
    "Nur bestätigen, wenn das Mitglied dieses Geld schon erhalten hat.",
    "Im Journal entsteht keine neue Buchung. Wird diese Buchung storniert, ist ihr Betrag wieder offen.",
    tellsMember(claim) ? "Das Mitglied erhält einen Hinweis." : null,
  ]; }, [
    claim.id ?? null, scan.status ?? null, claim.status ?? null, claim.title ?? null, approved, open, payoutRows(payouts), { ...entry }, ownReceipt, linksOnly, fixed,
  ]);
}

/** The preview of a critical step, read for the shown and again for the confirmed call; null: no claim. */
export async function claimPreview(key: string, input: JsonObject, context: RequestContext, client?: ComvenioApiClient): Promise<Shown | null> {
  if (!client || !context.club_id) throw noConfirmation(key, UNREADABLE, context);
  if (key === RECEIPT_ATTACH) return attachPreview(input, context, client);
  return key === CLAIM_SETTLE ? settlePreview(input, context, client) : approvePreview(input, context, client);
}
