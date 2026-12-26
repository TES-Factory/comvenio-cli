// Contract finance-payment-notes-cli v1 (Fassung 3): the payment day of one entry with its chain
// of payment-date notes (cai.finance.46.payment_date) and the payment groups
// (cai.finance.47.document_group).
//
// What this module holds, so hub.ts (operations), preview.ts (confirmation) and tool-set.ts
// (re-read at the confirmation) share one rule each:
// - the strict input shapes and the checks between fields (§ 2);
// - the preflights with a positive club check of every entry and group and the account proof of
//   every group (§ 4.1);
// - the positive-list answers with their mandatory ids (§ 4.2);
// - the preview: the state read before the click, the sentence of the confirmation and the
//   fingerprint the confirmation is bound to (§ 4.3).
// No import of hub.ts or preview.ts: both import this module.
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type ConnectorErrorCode, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { createHash } from "node:crypto";
import { z } from "zod";

import { withRefusalNotes } from "../../refusal-notes.ts";
import { request } from "./handlers.ts";

type JsonObject = { [key: string]: JsonValue };

export const PAYMENT_DATE_ACTION = "cai.finance.46.payment_date";
export const DOCUMENT_GROUP_ACTION = "cai.finance.47.document_group";
/** The critical operations of both actions (§ 2): preview, explicit confirmation, re-read at the confirmation. */
export const PAYMENT_NOTES_CRITICAL: readonly string[] = [
  `${PAYMENT_DATE_ACTION}:set`, `${PAYMENT_DATE_ACTION}:note`,
  `${DOCUMENT_GROUP_ACTION}:create`, `${DOCUMENT_GROUP_ACTION}:add`, `${DOCUMENT_GROUP_ACTION}:replace`,
  `${DOCUMENT_GROUP_ACTION}:dissolve`, `${DOCUMENT_GROUP_ACTION}:approve`, `${DOCUMENT_GROUP_ACTION}:reverse`,
  `${DOCUMENT_GROUP_ACTION}:note`,
];
/** § 2.2: at most 25 entries per call (the service takes 100); more over `add` in steps. */
export const MAX_ENTRY_IDS = 25;
/** § 4.3: the runtime replaces a longer sentence by a generic one; such a preview is not confirmed. */
export const MAX_SUMMARY_CHARS = 1_000;

// ── Input (§ 2, strict) ───────────────────────────────────────────────────
// One spelling per id: an upper-case id names the same record (Gegenlesen bc4e4228, 12).
const uuid = z.string().uuid().toLowerCase();
// A real calendar day of the contract years 1900–2999 (ContractDay of the service): 2026-02-31
// or 3000-01-01 never reaches it. hub.ts has the same day check; this module cannot import it.
function realDay(text: string): boolean {
  const [y, m, d] = text.slice(0, 10).split("-").map(Number);
  const day = new Date(Date.UTC(y!, m! - 1, d!));
  return day.getUTCFullYear() === y && day.getUTCMonth() === m! - 1 && day.getUTCDate() === d;
}
const contractDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "als YYYY-MM-DD").refine(realDay, "kein Kalendertag")
  .refine((text) => Number(text.slice(0, 4)) >= 1900 && Number(text.slice(0, 4)) <= 2999, "Jahr 1900 bis 2999");
// § 5: the hint for every reason and for the approval note (v2.9 § 10, data minimisation).
const REASON_HINT = "Grund ohne Namen Dritter und ohne Gesundheits- oder Kontodaten.";
const NOTE_HINT = "Freigabenotiz ohne Namen Dritter und ohne Gesundheits- oder Kontodaten; sie steht in der Freigabeversion jeder offenen Buchung der Gruppe.";
const requiredReason = z.string().min(3).max(500).refine((text) => text.trim().length >= 3, "mindestens 3 Zeichen").describe(REASON_HINT);
const optionalReason = z.string().max(500).optional().describe(REASON_HINT);
const entryIds = z.array(uuid).min(1).max(MAX_ENTRY_IDS).refine((ids) => new Set(ids).size === ids.length, "ohne Doppel");
const noteKind = z.enum(["DAY", "CLARIFICATION", "WITHDRAWAL"]);

export const PAYMENT_DATE_SHAPES = {
  show: { entry_id: uuid },
  set: { entry_id: uuid, payment_date: contractDay, reason: optionalReason },
  note: {
    entry_id: uuid, kind: noteKind.optional(), payment_date: contractDay.optional(), reason: requiredReason,
    receipt_file_id: uuid.optional(), supersedes_id: uuid.optional(), partner_receipt_file_id: uuid.optional(),
  },
} as const satisfies Record<string, z.ZodRawShape>;

export const DOCUMENT_GROUP_SHAPES = {
  show: { group_id: uuid },
  create: { money_account_id: uuid, payment_date: contractDay, entry_ids: entryIds, group_total_cents: z.number().int().optional() },
  add: { group_id: uuid, entry_ids: entryIds, confirm_payment_date: z.boolean().optional() },
  replace: { group_id: uuid, entry_ids: entryIds, confirm_payment_date: z.boolean().optional(), reason: optionalReason },
  remove: { group_id: uuid, entry_id: uuid },
  dissolve: { group_id: uuid, reason: requiredReason },
  approve: { group_id: uuid, note: z.string().max(500).optional().describe(NOTE_HINT) },
  // finanz-fluss v1.6 § 4 no. 2: the receipt of a reversal into an audited year (sent as given).
  reverse: { group_id: uuid, reason: requiredReason, booking_date: contractDay.optional(), receipt_file_id: uuid.optional() },
  note: {
    group_id: uuid, kind: noteKind.optional(), payment_date: contractDay.optional(), reason: requiredReason,
    receipt_file_id: uuid.optional(), supersedes_group_correction_id: uuid.optional(),
  },
} as const satisfies Record<string, z.ZodRawShape>;

/** The body of a write: exactly the named fields the caller gave, nothing else. */
export function bodyOf(keys: readonly string[]) {
  return (input: JsonObject): JsonValue => Object.fromEntries(keys.flatMap((key) => (input[key] === undefined ? [] : [[key, input[key]!]])));
}
/** The fields of a note the caller gives (§ 2); the check route gets the same body (finanz-fluss v1.4 § 2 no. 3). */
export const PAYMENT_DATE_NOTE_FIELDS = ["kind", "payment_date", "reason", "receipt_file_id", "supersedes_id", "partner_receipt_file_id"] as const;
export const DOCUMENT_GROUP_NOTE_FIELDS = ["kind", "payment_date", "reason", "receipt_file_id", "supersedes_group_correction_id"] as const;
/** finanz-fluss v1.6 § 2.10 no. 3: the reversal of a group with the receipt of a protected reversal. */
export const DOCUMENT_GROUP_REVERSE_FIELDS = ["reason", "booking_date", "receipt_file_id"] as const;
/**
 * The closed plans the preview of this very call read from the check route, per input object of
 * the call (finanz-fluss v1.4 § 3 no. 2). The confirmed call reads the preview again (tool-set,
 * REREAD_ON_CONFIRM) and its binding holds the same ids, so what is sent is what the person saw.
 */
const CONFIRMED_CLOSED_PLANS = new WeakMap<JsonObject, string[]>();
/**
 * finanz-fluss v1.6 F-28: the calls of a reversal whose preview found no check route. A service
 * before v1.6 does not know receipt_file_id at a reversal: the entry and the transfers ignore it,
 * the group refuses it (extra fields forbidden). The reversal runs as before, so the field is not
 * sent; the preview says so before the confirmation (RECEIPT_NOT_STORED).
 */
const RECEIPT_NOT_SENT = new WeakSet<JsonObject>();
export const RECEIPT_NOT_STORED = "Der Beleg (receipt_file_id) wird bei dieser Fassung des Finanzdienstes nicht am Storno gespeichert; das Storno läuft ohne Beleg.";
/** v1.6 § 2.10 no. 3: only a reversal that changes the end balance of a closed year against its closing keeps the receipt of the call; the preview says so when none does. */
export const RECEIPT_NOT_KEPT = "Der Beleg (receipt_file_id) wird nicht am Storno gespeichert, weil es den Endbestand keines abgeschlossenen Jahres gegenüber dessen Abschluss ändert; das Storno läuft ohne Beleg.";
/** The receipt a reversal sends: the field of the call, or the one in its free `data` (the three DATA_REVERSALS). */
const hasReceipt = (input: JsonObject): boolean =>
  typeof input.receipt_file_id === "string" || (isRecord(input.data) && typeof input.data.receipt_file_id === "string");
const receiptNotKept = (input: JsonObject, check: ClosedCheck | null): boolean =>
  check !== null && check.periods.length === 0 && hasReceipt(input);
/** F-28: marks the call when it carries a receipt the service cannot store; true when it does. */
function receiptNotStored(input: JsonObject, checked: boolean): boolean {
  if (checked || !hasReceipt(input)) {
    RECEIPT_NOT_SENT.delete(input);
    return false;
  }
  RECEIPT_NOT_SENT.add(input);
  return true;
}
const withoutReceipt = (input: JsonObject, body: JsonObject): JsonObject => {
  if (!RECEIPT_NOT_SENT.has(input)) return body;
  const { receipt_file_id: _dropped, ...rest } = body;
  return rest;
};
/**
 * The body of a note: the fields of the caller and — only where the check named closed plans —
 * confirmed_closed_plan_ids of the preview. Never an input of the connector (v1.4 § 3 no. 3).
 */
export function noteBody(keys: readonly string[]) {
  const fields = bodyOf(keys);
  return (input: JsonObject): JsonValue => {
    const body = withoutReceipt(input, fields(input) as JsonObject);
    const confirmed = CONFIRMED_CLOSED_PLANS.get(input);
    return confirmed && confirmed.length > 0 ? { ...body, confirmed_closed_plan_ids: [...confirmed] } : body;
  };
}

/** The sentence goes along as a note: without it the public answer keeps only the general one of the code. A record of another club stays general. */
function fail(code: ConnectorErrorCode, message: string, context: RequestContext, retryable = false): never {
  const refusal = createConnectorError({ code, message, request_id: context.request_id, retryable });
  throw code === "TENANT_MISMATCH" ? refusal : withRefusalNotes(refusal, [message]);
}
function isRecord(value: JsonValue | undefined): value is JsonObject {
  return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value);
}
const idOf = (value: JsonValue | undefined): string | null => (typeof value === "string" ? value.toLowerCase() : null);
/** The same record: both sides name an id, in whatever spelling. */
function sameId(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
  const id = idOf(a);
  return id !== null && id === idOf(b);
}
/** A list of ids as a set, or null when it is no list of different ids. */
function idSet(value: JsonValue | undefined): Set<string> | null {
  if (!Array.isArray(value)) return null;
  const ids = value.map(idOf);
  if (ids.some((id) => id === null)) return null;
  const set = new Set(ids as string[]);
  return set.size === ids.length ? set : null;
}
function sameSet(a: Set<string>, b: Set<string>): boolean { return a.size === b.size && [...a].every((id) => b.has(id)); }
function str(input: JsonObject, key: string): string {
  const value = input[key];
  if (typeof value !== "string") throw new Error(`${key} fehlt.`);
  return value;
}

/**
 * The rules between fields of a note (SP:28-70), as a sentence before any call — in the preview
 * and in the handler: DAY needs a day, the other kinds refuse one, a withdrawal names its link.
 */
export function paymentNotesCheck(actionId: string, operation: string, input: JsonObject, context: RequestContext): void {
  if (operation !== "note" || (actionId !== PAYMENT_DATE_ACTION && actionId !== DOCUMENT_GROUP_ACTION)) return;
  const kind = typeof input.kind === "string" ? input.kind : "DAY";
  const supersedes = actionId === PAYMENT_DATE_ACTION ? "supersedes_id" : "supersedes_group_correction_id";
  if (kind === "DAY" && typeof input.payment_date !== "string") fail("VALIDATION_FAILED", "note: payment_date ist bei kind DAY Pflicht.", context);
  if (kind !== "DAY" && input.payment_date !== undefined) fail("VALIDATION_FAILED", `note: payment_date ist bei kind ${kind} nicht erlaubt.`, context);
  if (kind === "WITHDRAWAL" && typeof input[supersedes] !== "string") {
    fail("VALIDATION_FAILED", `note: ${supersedes} ist bei kind WITHDRAWAL Pflicht; den Kopf der Kette liest show.`, context);
  }
}

// ── Reading with the positive club check (§ 4.1) ──────────────────────────
// The payment fields of BookingEntryRead since steuerprofil v2.5 § A.5. An answer without them
// comes from an older service (PROD on main 4d740f0): never a success (§ 4.2, Nachweis Nr. 5).
function hasPaymentFields(row: JsonObject): boolean {
  return typeof row.payment_date === "string" && typeof row.payment_date_origin === "string"
    && typeof row.payment_date_unconfirmed === "boolean" && "payment_date_correction" in row
    && (row.payment_date_correction === null || isRecord(row.payment_date_correction));
}
function oldService(context: RequestContext): never {
  return fail("CONFLICT", "Der Finanzdienst kennt den Zahlungstag noch nicht; es wurde nichts geschrieben.", context);
}

/** An entry as the service answered it: of the club of the sign-in, the asked one, with its payment fields. */
export function checkedEntry(value: JsonValue, entryId: string, context: RequestContext): JsonObject {
  if (!isRecord(value)) return fail("CONFLICT", "Die Buchung ließ sich nicht lesen; es wurde nichts geschrieben.", context);
  // Positive: a missing or null club_id is no proof (assertHerkunft).
  if (!sameId(value.club_id, context.club_id)) return fail("TENANT_MISMATCH", "Buchung: Der Datensatz gehört nicht zu diesem Verein.", context);
  if (!sameId(value.id, entryId)) return fail("TENANT_MISMATCH", "Buchung: Die Antwort gehört nicht zu dieser Buchung.", context);
  if (!hasPaymentFields(value)) return oldService(context);
  return value;
}
export async function readEntry(client: ComvenioApiClient, context: RequestContext, entryId: string): Promise<JsonObject> {
  return checkedEntry(await request(client, context, "GET", `/entries/${entryId}`), entryId, context);
}
/** The partner of a reversal pair: the service writes a note at both entries (RP:238). */
function partnerOf(entry: JsonObject): string | null {
  const id = entry.reversal_of_entry_id ?? entry.reversed_by_entry_id;
  return typeof id === "string" ? id : null;
}

/** A group as the service answered it: of the club of the sign-in, the asked one, readable. */
export function checkedGroup(value: JsonValue, groupId: string, context: RequestContext): JsonObject {
  if (!isRecord(value)) return fail("CONFLICT", "Die Beleggruppe ließ sich nicht lesen; es wurde nichts geschrieben.", context);
  if (!sameId(value.club_id, context.club_id)) return fail("TENANT_MISMATCH", "Beleggruppe: Der Datensatz gehört nicht zu diesem Verein.", context);
  if (!sameId(value.id, groupId)) return fail("TENANT_MISMATCH", "Beleggruppe: Die Antwort gehört nicht zu dieser Gruppe.", context);
  const ids = (list: JsonValue | undefined) => Array.isArray(list) && list.every((id) => typeof id === "string");
  if (typeof value.state !== "string" || !ids(value.entries) || !Array.isArray(value.parts) || typeof value.payment_cents !== "number") {
    return fail("CONFLICT", "Die Beleggruppe ließ sich nicht lesen; es wurde nichts geschrieben.", context);
  }
  return value;
}
/** The accounts of the club, archived ones included (`listed` with include_archived). */
async function accountsOf(client: ComvenioApiClient, context: RequestContext): Promise<JsonObject[]> {
  const rows = await request(client, context, "GET", `/clubs/${context.club_id}/money-accounts`, { query: { include_archived: "true" } });
  if (!Array.isArray(rows)) return fail("CONFLICT", "Die Geldkonten des Vereins ließen sich nicht lesen; es wurde nichts geschrieben.", context);
  return rows.filter(isRecord);
}
/**
 * § 4.1: the account must stand in the club's own list — also for a stock group with an old
 * account of another club (Nachweis Nr. 4) and for a create (RG:272 does not check it). The
 * sentence never names the account.
 */
function ownAccount(accounts: JsonObject[], accountId: JsonValue | undefined, context: RequestContext, was: string): JsonObject {
  const row = accounts.find((entry) => sameId(entry.id, accountId));
  if (!row || !sameId(row.club_id, context.club_id)) return fail("TENANT_MISMATCH", `${was}: Das Geldkonto gehört nicht zu diesem Verein.`, context);
  return row;
}
interface GroupRead { group: JsonObject; account: JsonObject }
export async function readGroup(client: ComvenioApiClient, context: RequestContext, groupId: string, accounts?: JsonObject[]): Promise<GroupRead> {
  const group = checkedGroup(await request(client, context, "GET", `/document-groups/${groupId}`), groupId, context);
  const account = ownAccount(accounts ?? await accountsOf(client, context), group.money_account_id, context, "Beleggruppe");
  return { group, account };
}
/**
 * The other group of a reversal: of a reversed group its group of reversals, of a group of
 * reversals the reversed one. The service writes a note of a reversed group at both (RG:768,
 * :834), so both carry the club and account proof (§ 1, Nachweis Nr. 3). A reversed group whose
 * other side cannot be found gets no confirmation.
 */
async function otherGroupOf(client: ComvenioApiClient, context: RequestContext, read: GroupRead, accounts: JsonObject[]): Promise<GroupRead | null> {
  const { group } = read;
  if (typeof group.reversal_group_of === "string") return readGroup(client, context, group.reversal_group_of, accounts);
  if (group.state !== "REVERSED") return null;
  const unclear = () => fail("CONFLICT", "Die Gegenbuchungsgruppe der stornierten Beleggruppe ließ sich nicht feststellen; es wurde nichts geschrieben.", context);
  const first = (group.entries as JsonValue[])[0];
  if (typeof first !== "string") return unclear();
  const reversalId = (await readEntry(client, context, first)).reversed_by_entry_id;
  if (typeof reversalId !== "string") return unclear();
  const otherId = (await readEntry(client, context, reversalId)).document_group_id;
  if (typeof otherId !== "string") return unclear();
  const other = await readGroup(client, context, otherId, accounts);
  if (!sameId(other.group.reversal_group_of, group.id)) return unclear();
  return other;
}

// ── Preflights of the handler (§ 4.1, before every write) ─────────────────
type Preflight = (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => Promise<void>;
async function eachEntry(client: ComvenioApiClient, context: RequestContext, ids: JsonValue | undefined): Promise<JsonObject[]> {
  const rows: JsonObject[] = [];
  // One after the other: the first entry of another club stops the reading.
  for (const id of Array.isArray(ids) ? ids : []) if (typeof id === "string") rows.push(await readEntry(client, context, id));
  return rows;
}
/**
 * What the preflight of a write proved, for the check of its answer (§ 4.2): the account of the
 * group, its members and note before the write, the head of the entry. Keyed by the input object
 * of this one call — the handler gives the same object to the preflight and to the answer. An
 * answer without a proof is no success.
 */
interface Proof { account?: string | null; members?: Set<string>; payment_cents?: number; correction?: string | null; head?: { id: string | null; chain_no: number } | null }
const PROOFS = new WeakMap<JsonObject, Proof>();
function proveEntry(input: JsonObject, row: JsonObject): void {
  const head = isRecord(row.payment_date_correction) ? row.payment_date_correction : null;
  PROOFS.set(input, { head: head ? { id: idOf(head.id), chain_no: typeof head.chain_no === "number" ? head.chain_no : 0 } : null });
}
async function proveGroup(input: JsonObject, context: RequestContext, client: ComvenioApiClient, accounts?: JsonObject[]): Promise<GroupRead> {
  const read = await readGroup(client, context, str(input, "group_id"), accounts);
  const members = idSet(read.group.entries);
  if (members === null) return fail("CONFLICT", "Die Beleggruppe ließ sich nicht lesen; es wurde nichts geschrieben.", context);
  PROOFS.set(input, { account: idOf(read.account.id), members, payment_cents: read.group.payment_cents as number, correction: idOf(read.group.group_correction_id) });
  return read;
}
export const PREFLIGHT = {
  entry: (async (input, context, client) => { proveEntry(input, await readEntry(client, context, str(input, "entry_id"))); }) as Preflight,
  // The partner of a reversal pair too (§ 4.1): the service writes the note at both.
  entryNote: (async (input, context, client) => {
    const row = await readEntry(client, context, str(input, "entry_id"));
    const partner = partnerOf(row);
    if (partner) await readEntry(client, context, partner);
    proveEntry(input, row);
  }) as Preflight,
  create: (async (input, context, client) => {
    await eachEntry(client, context, input.entry_ids);
    const account = ownAccount(await accountsOf(client, context), input.money_account_id, context, "Geldkonto");
    PROOFS.set(input, { account: idOf(account.id) });
  }) as Preflight,
  group: (async (input, context, client) => { await proveGroup(input, context, client); }) as Preflight,
  groupEntries: (async (input, context, client) => {
    await proveGroup(input, context, client);
    await eachEntry(client, context, input.entry_ids);
  }) as Preflight,
  groupEntry: (async (input, context, client) => {
    await proveGroup(input, context, client);
    await readEntry(client, context, str(input, "entry_id"));
  }) as Preflight,
  groupNote: (async (input, context, client) => {
    const accounts = await accountsOf(client, context);
    await otherGroupOf(client, context, await proveGroup(input, context, client, accounts), accounts);
  }) as Preflight,
};
/** show of a group: the answer is the group read; its account is proven before anything leaves. */
export async function verifyGroupShow(value: JsonValue, input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<void> {
  const group = checkedGroup(value, str(input, "group_id"), context);
  ownAccount(await accountsOf(client, context), group.money_account_id, context, "Beleggruppe");
}

// ── Answers (§ 4.2, positive list) ────────────────────────────────────────
const orNull = (value: JsonValue | undefined): JsonValue => (value === undefined ? null : value);
function headView(value: JsonValue | undefined): JsonValue {
  if (!isRecord(value)) return null;
  return {
    id: orNull(value.id), kind: orNull(value.kind), chain_no: orNull(value.chain_no), payment_date: orNull(value.payment_date),
    supersedes_id: orNull(value.supersedes_id), group_correction_id: orNull(value.group_correction_id), created_at: orNull(value.created_at),
  };
}
/** § 2.1 show: no free text (reason, description, notes), no person id (created_by, approved_by, locked_by). */
export function entryView(row: JsonObject): JsonObject {
  return {
    entry_id: orNull(row.id), booking_date: orNull(row.booking_date), payment_date: orNull(row.payment_date),
    payment_date_origin: orNull(row.payment_date_origin), payment_date_unconfirmed: orNull(row.payment_date_unconfirmed),
    document_group_id: orNull(row.document_group_id), head: headView(row.payment_date_correction),
    reversal_of_entry_id: orNull(row.reversal_of_entry_id), reversed_by_entry_id: orNull(row.reversed_by_entry_id),
  };
}
/**
 * The answer of show, set and note: the asked entry of the club, with its payment fields — and
 * after a write the result the call asked for (Gegenlesen bc4e4228, 3): set the asked day as
 * ENTERED, note a new head of the asked kind. Anything else is no success (withheld once sent).
 */
export function entryAnswer(kind: "show" | "set" | "note") {
  return (value: JsonValue, input: JsonObject, context: RequestContext): JsonValue => {
    const row = checkedEntry(value, str(input, "entry_id"), context);
    const wrong = () => fail("CONFLICT", "Buchung: Die Antwort zeigt das erwartete Ergebnis nicht.", context);
    if (kind === "set" && (row.payment_date !== input.payment_date || row.payment_date_origin !== "ENTERED" || row.payment_date_unconfirmed !== false)) return wrong();
    if (kind === "note") {
      const head = isRecord(row.payment_date_correction) ? row.payment_date_correction : null;
      const before = PROOFS.get(input)?.head;
      const asked = typeof input.kind === "string" ? input.kind : "DAY";
      if (head === null || before === undefined || head.kind !== asked || idOf(head.id) === null || idOf(head.id) === before?.id
        // The service numbers the links without a gap (RP:373-402): the next one after the head.
        || head.chain_no !== (before?.chain_no ?? 0) + 1
        || idOf(head.supersedes_id) !== idOf(input.supersedes_id)
        || (asked === "DAY" && head.payment_date !== input.payment_date)
        || (asked === "WITHDRAWAL" && orNull(head.payment_date) !== null)) return wrong();
    }
    return entryView(row);
  };
}
/** § 4.2 DocumentGroupRead without reason and parts. */
export function groupView(row: JsonObject): JsonObject {
  return {
    group_id: orNull(row.id), club_id: orNull(row.club_id), plan_id: orNull(row.plan_id), money_account_id: orNull(row.money_account_id),
    state: orNull(row.state), fixed: orNull(row.fixed), payment_date: orNull(row.payment_date), effective_payment_date: orNull(row.effective_payment_date),
    payment_cents: orNull(row.payment_cents), group_total_cents: orNull(row.group_total_cents), entries: orNull(row.entries),
    former_entries: orNull(row.former_entries), reversal_group_of: orNull(row.reversal_group_of), group_correction_id: orNull(row.group_correction_id),
  };
}
export type GroupOperation = "show" | "create" | "add" | "replace" | "remove" | "dissolve" | "approve" | "reverse" | "note";
/**
 * The answer of a group operation belongs to the request (§ 4.2, Nachweis Nr. 6) and shows its
 * result (Gegenlesen bc4e4228, 1–3): the asked group — after reverse the new group of reversals of
 * exactly that group — on the account the preflight proved, with the members and the state the
 * operation leaves. Anything else: TENANT_MISMATCH — after a sent write the handler turns it into
 * the withheld marker (sendKeepingKey), never a success.
 */
export function groupAnswer(kind: GroupOperation) {
  return (value: JsonValue, input: JsonObject, context: RequestContext): JsonValue => {
    const wrong = () => fail("TENANT_MISMATCH", "Beleggruppe: Die Antwort gehört nicht zu diesem Auftrag.", context);
    if (!isRecord(value) || !sameId(value.club_id, context.club_id) || typeof value.id !== "string") return wrong();
    const members = idSet(value.entries);
    if (members === null) return wrong();
    if (kind === "reverse") {
      if (!sameId(value.reversal_group_of, input.group_id) || sameId(value.id, input.group_id)) return wrong();
    } else if (kind !== "create" && !sameId(value.id, input.group_id)) return wrong();
    // show proves its account with verifyGroupShow before anything leaves.
    if (kind === "show") return groupView(value);
    const proof = PROOFS.get(input);
    if (!proof?.account || idOf(value.money_account_id) !== proof.account) return wrong();
    // The complete member set of the answer, from the set before and the request (Gegenlesen
    // ece91862, 1–3): a member that vanished or joined unread is no success either.
    const asked = idSet(input.entry_ids) ?? new Set<string>();
    const before = proof.members ?? new Set<string>();
    const removed = idOf(input.entry_id);
    const former = idSet(value.former_entries);
    const result: Record<Exclude<GroupOperation, "show">, () => boolean> = {
      create: () => value.state === "OPEN" && sameSet(members, asked) && value.payment_date === input.payment_date
        && (input.group_total_cents === undefined || value.group_total_cents === input.group_total_cents),
      add: () => value.state === "OPEN" && sameSet(members, new Set([...before, ...asked])),
      replace: () => value.state === "OPEN" && sameSet(members, asked),
      remove: () => value.state === "OPEN" && removed !== null && before.has(removed) && sameSet(members, new Set([...before].filter((id) => id !== removed))),
      dissolve: () => value.state === "DISSOLVED" && members.size === 0 && former !== null && sameSet(former, before),
      approve: () => value.state === "APPROVED" && sameSet(members, before),
      // A fixed group of as many new entries, against the sum of the reversed one.
      reverse: () => value.fixed === true && members.size === before.size && [...members].every((id) => !before.has(id))
        && typeof proof.payment_cents === "number" && value.payment_cents === 0 - proof.payment_cents,
      note: () => sameSet(members, before) && idOf(value.group_correction_id) !== null && idOf(value.group_correction_id) !== proof.correction
        && ((input.kind ?? "DAY") !== "DAY" || value.effective_payment_date === input.payment_date),
    };
    return result[kind]() ? groupView(value) : wrong();
  };
}

// ── Preview (§ 4.3) ───────────────────────────────────────────────────────
interface EntryFacts {
  entry_id: string; journal_number: number | null; amount_cents: number; booking_date: string | null;
  payment_date: string | null; payment_date_origin: string | null; payment_date_unconfirmed: boolean;
  head: { id: string; kind: string | null; chain_no: number; payment_date: string | null } | null;
  document_group_id: string | null; locked: boolean;
}
/** Revenue positive, expense negative; null when the service gave neither (never a silent 0). */
function signedAmount(row: JsonObject): number | null {
  const revenue = typeof row.revenue_cents === "number" ? row.revenue_cents : null;
  const expense = typeof row.expense_cents === "number" ? row.expense_cents : null;
  return revenue === null && expense === null ? null : (revenue ?? 0) - (expense ?? 0);
}
const text = (value: JsonValue | undefined): string | null => (typeof value === "string" ? value : null);
const code = (value: JsonValue | undefined): string | null => (typeof value === "string" && /^[A-Z][A-Z0-9_]{0,63}$/u.test(value) ? value : null);
/** What the person sees of an entry. Without its amount, or with a head that names no link, there is no confirmation (Gegenlesen bc4e4228, 6). */
function entryFacts(row: JsonObject, context: RequestContext): EntryFacts {
  const head = isRecord(row.payment_date_correction) ? row.payment_date_correction : null;
  const amount = signedAmount(row);
  if (amount === null) return fail("CONFLICT", "Der Betrag einer Buchung ließ sich nicht lesen; ohne ihn gibt es keine Bestätigung, es wurde nichts geschrieben.", context);
  if (head !== null && (typeof head.id !== "string" || typeof head.chain_no !== "number" || head.chain_no < 1)) {
    return fail("CONFLICT", "Der Kopf der Vermerkskette ließ sich nicht lesen; ohne ihn gibt es keine Bestätigung, es wurde nichts geschrieben.", context);
  }
  return {
    entry_id: String(row.id), journal_number: typeof row.journal_number === "number" ? row.journal_number : null,
    amount_cents: amount, booking_date: text(row.booking_date), payment_date: text(row.payment_date),
    payment_date_origin: code(row.payment_date_origin), payment_date_unconfirmed: row.payment_date_unconfirmed === true,
    head: head ? { id: head.id as string, kind: code(head.kind), chain_no: head.chain_no as number, payment_date: text(head.payment_date) } : null,
    document_group_id: text(row.document_group_id), locked: row.locked_at !== null && row.locked_at !== undefined,
  };
}
/** What the fingerprint binds of an entry: amount, days, origin, head, group, pair and state. */
function entryState(row: JsonObject): JsonValue {
  const head = isRecord(row.payment_date_correction) ? row.payment_date_correction : null;
  return {
    id: orNull(row.id), revenue_cents: orNull(row.revenue_cents), expense_cents: orNull(row.expense_cents), booking_date: orNull(row.booking_date),
    payment_date: orNull(row.payment_date), payment_date_origin: orNull(row.payment_date_origin), payment_date_unconfirmed: orNull(row.payment_date_unconfirmed),
    head: head ? { id: orNull(head.id), chain_no: orNull(head.chain_no), kind: orNull(head.kind), payment_date: orNull(head.payment_date), group_correction_id: orNull(head.group_correction_id) } : null,
    document_group_id: orNull(row.document_group_id), reversal_of_entry_id: orNull(row.reversal_of_entry_id), reversed_by_entry_id: orNull(row.reversed_by_entry_id),
    approved_at: orNull(row.approved_at), locked_at: orNull(row.locked_at), money_account_id: orNull(row.money_account_id),
  };
}
const sortedIds = (value: JsonValue | undefined): string[] => (Array.isArray(value) ? value.map(String).sort() : []);
function groupState(group: JsonObject): JsonValue {
  const parts = (group.parts as JsonValue[]).filter(isRecord).map((part) => [String(part.entry_id), orNull(part.amount_cents)] as JsonValue).sort((a, b) => String((a as JsonValue[])[0]).localeCompare(String((b as JsonValue[])[0])));
  return {
    id: orNull(group.id), state: orNull(group.state), fixed: orNull(group.fixed), money_account_id: orNull(group.money_account_id),
    payment_date: orNull(group.payment_date), effective_payment_date: orNull(group.effective_payment_date), payment_cents: orNull(group.payment_cents),
    group_total_cents: orNull(group.group_total_cents), group_correction_id: orNull(group.group_correction_id), reversal_group_of: orNull(group.reversal_group_of),
    entries: sortedIds(group.entries), former_entries: sortedIds(group.former_entries), parts,
  };
}
function canonical(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key]!)}`).join(",")}}`;
  return JSON.stringify(value);
}
/** The binding of a confirmation: a digest of the state the preview read (§ 4.3, Nachweis Nr. 2). */
export function paymentNotesBinding(state: JsonValue): string {
  return `payment_notes:${createHash("sha256").update(canonical(state)).digest("hex")}`;
}

// The words of the sentence. Amounts and days as the person reads them; codes with their word.
const euro = (cents: number): string => `${(cents / 100).toFixed(2).replace(".", ",")} €`;
function day(value: string | null): string {
  if (value === null) return "ohne Tag";
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : "ohne Tag";
}
const ORIGIN: Record<string, string> = { ASSUMED: "angenommen", ENTERED: "eingetragen", SUBSTITUTE: "Ersatztag", SOURCE_UNCONFIRMED: "aus der Quelle, unbestätigt" };
const origin = (value: string | null): string => (value === null ? "unbekannt" : `${ORIGIN[value] ?? value} (${value})`);
const KIND: Record<string, string> = { DAY: "Tag", CLARIFICATION: "Klarstellung", WITHDRAWAL: "Rücknahme" };
const kindText = (value: string | null): string => (value === null ? "unbekannt" : `${KIND[value] ?? value} (${value})`);
const STATE: Record<string, string> = { OPEN: "offen", APPROVED: "freigegeben", REVERSED: "storniert", DISSOLVED: "aufgelöst" };
const stateText = (value: string | null): string => (value === null ? "unbekannt" : `${STATE[value] ?? value} (${value})`);
const label = (entry: EntryFacts): string => (entry.journal_number === null ? "ohne Nr." : `Nr. ${entry.journal_number}`);
function amountText(entry: EntryFacts): string {
  return entry.amount_cents < 0 ? `Ausgabe ${euro(-entry.amount_cents)}` : `Einnahme ${euro(entry.amount_cents)}`;
}
function headText(head: EntryFacts["head"]): string {
  if (head === null) return "kein Vermerk";
  return `Glied ${head.chain_no} (${kindText(head.kind)}, ${head.payment_date === null ? "ohne Tag" : day(head.payment_date)})`;
}
const memberList = (members: EntryFacts[]): string => (members.length ? members.map((entry) => `${label(entry)} ${euro(entry.amount_cents)}`).join("; ") : "keine");
// The account by its kind, the last four digits of its IBAN and the start of its id: its name is
// free text of the club and can hold a person or an IBAN (Gegenlesen bc4e4228, 5).
const ACCOUNT_KIND: Record<string, string> = { BANK: "Bankkonto", CASH: "Kasse" };
function accountLabel(account: JsonObject): string {
  const word = (typeof account.kind === "string" ? ACCOUNT_KIND[account.kind] : undefined) ?? "Geldkonto";
  const last4 = typeof account.iban_last4 === "string" && /^\d{4}$/u.test(account.iban_last4) ? `IBAN-Ende ${account.iban_last4}, ` : "";
  return `${word} (${last4}Kennung ${String(idOf(account.id)).slice(0, 8)})`;
}

interface GroupFacts {
  group_id: string; state: string | null; fixed: boolean; money_account_id: string | null; account_label: string;
  payment_date: string | null; effective_payment_date: string | null; payment_cents: number; group_total_cents: number | null;
  group_correction_id: string | null; reversal_group_of: string | null; members: EntryFacts[];
}
interface GroupSeen { facts: GroupFacts; rows: JsonObject[]; group: JsonObject }
/** A group with every member read (club and payment fields checked) and its amount from the group. */
async function seeGroup(client: ComvenioApiClient, context: RequestContext, read: GroupRead): Promise<GroupSeen> {
  const { group, account } = read;
  const amounts = new Map((group.parts as JsonValue[]).filter(isRecord).map((part) => [String(part.entry_id), typeof part.amount_cents === "number" ? part.amount_cents : null]));
  const rows = await eachEntry(client, context, group.entries);
  const members = rows.map((row) => {
    const facts = entryFacts(row, context);
    return amounts.has(facts.entry_id) ? { ...facts, amount_cents: amounts.get(facts.entry_id) ?? facts.amount_cents } : facts;
  });
  return {
    group, rows,
    facts: {
      group_id: String(group.id), state: code(group.state), fixed: group.fixed === true, money_account_id: text(group.money_account_id), account_label: accountLabel(account),
      payment_date: text(group.payment_date), effective_payment_date: text(group.effective_payment_date), payment_cents: group.payment_cents as number,
      group_total_cents: typeof group.group_total_cents === "number" ? group.group_total_cents : null,
      group_correction_id: text(group.group_correction_id), reversal_group_of: text(group.reversal_group_of), members,
    },
  };
}
function groupText(seen: GroupSeen): string {
  const facts = seen.facts;
  return `Zustand ${stateText(facts.state)}, ${facts.account_label}, Zahlungstag ${day(facts.effective_payment_date ?? facts.payment_date)}, `
    + `${facts.members.length} Mitglieder (${memberList(facts.members)}), Zahlung ${euro(facts.payment_cents)}`;
}

// ── Closed periods (finanz-fluss v1.4 § 2 no. 3, § 3) ─────────────────────
/** One entry of closed_periods as the preview shows it: without the free texts (label, account name). */
interface ClosedPeriod {
  plan_id: string; year: number; department_id: string | null; period_start: string; period_end: string; closed_at: string;
  audit_state: "NOT_AUDITED" | "IN_PROGRESS" | "AUDITED"; audit_confirmations: number; audit_required: number;
  money_account_id: string; direction: Direction; amount_cents: number; entry_ids: string[];
  // finanz-fluss v1.5 § 4 no. 2: only in the answer of a service after v1.5.
  money_account_kind?: AccountKind; receipt_required?: boolean;
}
type AccountKind = "BANK" | "CASH" | "PAYMENT_PROVIDER";
/** finanz-fluss v1.6 § 2.10 no. 2, § 2.11: OPENING names a closed following year whose opening changes. */
type Direction = "INTO" | "OUT_OF" | "WITHIN" | "OPENING";
/** Who changes the closed year: a payment-date note or a reversal (finanz-fluss v1.6 § 4 no. 2). */
type Subject = "note" | "reversal";
type Refusal = "payment_day_in_closed_period" | "payment_date_receipt_required" | "cash_negative";
/** v1.5 § 4 no. 3: the earliest day a cash box of a closed plan would fall to a new or deeper minus. */
interface CashShortfall { plan_id: string; year: number; money_account_id: string; day: string; balance_cents: number; balance_before_cents: number }
/**
 * The check as read. `checks_v15` is false for a service after v1.4 (no refusals): it knows neither
 * the receipt nor the cash rule of a closed year (v1.5 § 6 no. 5).
 */
interface ClosedCheck {
  plan_ids: string[]; periods: ClosedPeriod[]; checks_v15: boolean;
  refusals: Refusal[]; cash_shortfalls: CashShortfall[]; tax_note: string | null;
}
/** At most this many closed periods in the effects of the preview (§ 3 no. 1); the binding holds all. */
export const MAX_CLOSED_PERIODS = 20;
const AUDIT_STATES = new Set(["NOT_AUDITED", "IN_PROGRESS", "AUDITED"]);
const ACCOUNT_KINDS = new Set(["BANK", "CASH", "PAYMENT_PROVIDER"]);
/**
 * v1.5 § 1 no. 1.4: the order of the refusals the check route reports; finanz-fluss v1.7 § 2 no. 8,
 * § 5 no. 1: payment_day_in_closed_period (an opening entered by hand) first, also without any
 * closed period in the answer.
 */
const REFUSAL_ORDER: readonly Refusal[] = ["payment_day_in_closed_period", "payment_date_receipt_required", "cash_negative"];
/** The fixed tax note of the service is over 400 characters; a longer text is no answer. */
const MAX_TAX_NOTE_CHARS = 2_000;
const DIRECTIONS = new Set(["INTO", "OUT_OF", "WITHIN", "OPENING"]);
// v1.6 § 2.10 no. 2: a reversal changes the plan of its day (INTO) and the following years (OPENING), nothing else.
const REVERSAL_DIRECTIONS = new Set(["INTO", "OPENING"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/u;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})?$/u;
const uuidOf = (value: JsonValue | undefined): string | null => (typeof value === "string" && UUID.test(value.toLowerCase()) ? value.toLowerCase() : null);
const whole = (value: JsonValue | undefined): value is number => typeof value === "number" && Number.isSafeInteger(value);

/** The connector's own reason (v1.4 § 3 no. 4): the service has no check route yet; nothing was written. */
export const CLOSED_PERIOD_CHECK_MISSING = "closed_period_check_missing";
function oldCheckService(context: RequestContext): never {
  throw createConnectorError({
    code: "CONFLICT", message: "Der Finanzdienst kennt die Prüfung auf abgeschlossene Jahre noch nicht; es wurde nichts geschrieben.",
    detail: CLOSED_PERIOD_CHECK_MISSING, request_id: context.request_id, retryable: false,
  });
}
function unreadableCheck(context: RequestContext): never {
  return fail("CONFLICT", "Die Prüfung auf abgeschlossene Jahre ließ sich nicht lesen; ohne sie gibt es keine Bestätigung, es wurde nichts geschrieben.", context);
}

/**
 * The answer of the check route, field by field (§ 2 no. 3). Anything else is no answer: the
 * flag must match the list, the plan ids must be exactly those of the list, every moved entry must
 * be one this call writes at, and every account one of the club (§ 4.1 of payment-notes-cli).
 */
function readClosedCheck(answer: JsonValue, moved: Set<string> | null, accounts: JsonObject[] | null, context: RequestContext, subject: Subject = "note"): ClosedCheck {
  if (!isRecord(answer) || typeof answer.confirmation_required !== "boolean" || !Array.isArray(answer.closed_plan_ids) || !Array.isArray(answer.closed_periods)) {
    return unreadableCheck(context);
  }
  const planIds = answer.closed_plan_ids.map(uuidOf);
  if (planIds.some((id) => id === null) || new Set(planIds).size !== planIds.length) return unreadableCheck(context);
  // v1.5 § 4 no. 3, § 6 no. 5: refusals marks a service after v1.5; then every new field is due.
  const checksV15 = "refusals" in answer;
  const periods = answer.closed_periods.map((value): ClosedPeriod => {
    if (!isRecord(value)) return unreadableCheck(context);
    const planId = uuidOf(value.plan_id);
    const accountId = uuidOf(value.money_account_id);
    const department = value.department_id === null || value.department_id === undefined ? null : uuidOf(value.department_id);
    const entryIds = Array.isArray(value.entry_ids) ? value.entry_ids.map(uuidOf) : [null];
    if (planId === null || accountId === null || (value.department_id !== null && value.department_id !== undefined && department === null)
      || !whole(value.year) || value.year < 1900 || value.year > 2999
      || typeof value.period_start !== "string" || !DAY_TEXT.test(value.period_start) || typeof value.period_end !== "string" || !DAY_TEXT.test(value.period_end)
      || typeof value.closed_at !== "string" || !MOMENT.test(value.closed_at) || Number.isNaN(Date.parse(value.closed_at))
      || typeof value.audit_state !== "string" || !AUDIT_STATES.has(value.audit_state)
      || !whole(value.audit_confirmations) || value.audit_confirmations < 0 || !whole(value.audit_required) || value.audit_required < 0
      || typeof value.direction !== "string" || !(subject === "reversal" ? REVERSAL_DIRECTIONS : DIRECTIONS).has(value.direction) || !whole(value.amount_cents)
      || entryIds.length === 0 || entryIds.some((id) => id === null || (moved !== null && !moved.has(id)))) {
      return unreadableCheck(context);
    }
    if (accounts !== null) ownAccount(accounts, accountId, context, "Abgeschlossenes Jahr");
    const row: ClosedPeriod = {
      plan_id: planId, year: value.year, department_id: department, period_start: value.period_start, period_end: value.period_end, closed_at: value.closed_at,
      audit_state: value.audit_state as ClosedPeriod["audit_state"], audit_confirmations: value.audit_confirmations, audit_required: value.audit_required,
      money_account_id: accountId, direction: value.direction as ClosedPeriod["direction"], amount_cents: value.amount_cents, entry_ids: entryIds as string[],
    };
    if (!checksV15) return row;
    // v1.5 § 4 no. 2: receipt_required exactly for AUDITED with INTO or OUT_OF; another value is no answer.
    // v1.6 § 2.10 no. 2, § 2.11 no. 3: OPENING too (an audited following year needs the receipt).
    if (typeof value.money_account_kind !== "string" || !ACCOUNT_KINDS.has(value.money_account_kind) || typeof value.receipt_required !== "boolean"
      || value.receipt_required !== (row.audit_state === "AUDITED" && row.direction !== "WITHIN")) {
      return unreadableCheck(context);
    }
    return { ...row, money_account_kind: value.money_account_kind as AccountKind, receipt_required: value.receipt_required };
  });
  const listed = new Set(periods.map((row) => row.plan_id));
  if (answer.confirmation_required !== periods.length > 0 || !sameSet(listed, new Set(planIds as string[]))) return unreadableCheck(context);
  const base = { plan_ids: (planIds as string[]).sort(), periods };
  if (!checksV15) return { ...base, checks_v15: false, refusals: [], cash_shortfalls: [], tax_note: null };
  return { ...base, checks_v15: true, ...readRefusals(answer, periods, context) };
}

/**
 * v1.5 § 4 no. 3: refusals in the order of § 1 no. 1.4, each once; a shortfall per refused cash
 * box of a listed closed plan, below zero, on a day of that plan; cash_negative exactly with a
 * shortfall, a receipt refusal only with a period that requires one; tax_note text exactly when
 * an entry is INTO or OUT_OF, else null.
 */
function readRefusals(answer: JsonObject, periods: ClosedPeriod[], context: RequestContext): Pick<ClosedCheck, "refusals" | "cash_shortfalls" | "tax_note"> {
  const { refusals, cash_shortfalls: shortfalls, tax_note: taxNote } = answer;
  if (!Array.isArray(refusals) || !Array.isArray(shortfalls) || !("tax_note" in answer)) return unreadableCheck(context);
  const codes = refusals.map((code) => (typeof code === "string" ? REFUSAL_ORDER.indexOf(code as Refusal) : -1));
  if (codes.some((rank, index) => rank < 0 || (index > 0 && rank <= codes[index - 1]!))) return unreadableCheck(context);
  const read = shortfalls.map((value): CashShortfall => {
    if (!isRecord(value)) return unreadableCheck(context);
    const planId = uuidOf(value.plan_id);
    const accountId = uuidOf(value.money_account_id);
    const cash = periods.find((row) => row.plan_id === planId && row.money_account_id === accountId && row.money_account_kind === "CASH");
    if (!cash || value.year !== cash.year || typeof value.day !== "string" || !DAY_TEXT.test(value.day) || !realDay(value.day)
      || value.day < cash.period_start || value.day > cash.period_end
      || !whole(value.balance_cents) || value.balance_cents >= 0 || !whole(value.balance_before_cents)) {
      return unreadableCheck(context);
    }
    return { plan_id: cash.plan_id, year: cash.year, money_account_id: cash.money_account_id, day: value.day, balance_cents: value.balance_cents, balance_before_cents: value.balance_before_cents };
  });
  const named = refusals as Refusal[];
  if (named.includes("cash_negative") !== read.length > 0) return unreadableCheck(context);
  if (named.includes("payment_date_receipt_required") && !periods.some((row) => row.receipt_required === true)) return unreadableCheck(context);
  if (taxNote !== null && (typeof taxNote !== "string" || taxNote.trim().length === 0 || taxNote.length > MAX_TAX_NOTE_CHARS)) return unreadableCheck(context);
  // § 4 no. 3, § 5 no. 1: the tax note exactly when an entry moves money into or out of a closed year.
  if ((taxNote !== null) !== periods.some((row) => row.direction !== "WITHIN")) return unreadableCheck(context);
  return { refusals: [...named], cash_shortfalls: read, tax_note: taxNote };
}

/**
 * § 3 no. 1: the preview reads the check route with the body the note will send. An older
 * service without the route (404 without a code, 405) gets no note: without the check it could
 * write one into a closed year without a confirmation (§ 3 no. 4, § 7 no. 3). A refusal of the
 * way before the check point (chain, pair, unchanged, rights) keeps its code — the note would
 * end the same.
 */
async function closedCheck(client: ComvenioApiClient, context: RequestContext, path: string, body: JsonValue, moved: Set<string>, accounts: JsonObject[]): Promise<ClosedCheck> {
  const answer = await askCheck(client, context, path, body);
  if (answer === MISSING) return oldCheckService(context);
  const check = readClosedCheck(answer, moved, accounts, context);
  // v1.5 § 6 no. 5: a service after v1.4 would write a note into an audited year without a receipt.
  if (!check.checks_v15 && check.periods.length > 0) {
    throw withRefusalNotes(createConnectorError({ code: "CONFLICT", message: OLD_REFUSAL_SERVICE, request_id: context.request_id, retryable: false }), [OLD_REFUSAL_SERVICE]);
  }
  // v1.5 § 6 no. 3: no confirmation and nothing sent; the first code, one sentence per code.
  if (check.refusals.length > 0) throw refusalError(check, accounts, context, "note");
  return check;
}
const MISSING = Symbol("check route missing");
/** 422 receipt_file_invalid of a check route: the catalog's cause (a missing or wrong field) would point the wrong way. */
export const RECEIPT_FILE_UNUSABLE = "Die Belegdatei (receipt_file_id) gehört nicht zum Haushaltsplan dieses Vorgangs oder ist nicht abrufbar. Den Beleg mit cai.finance.41.receipt_upload für eine Position dieses Plans hochladen und erneut aufrufen. Nichts wurde geschrieben.";
/** The same at a note with two receipts (an entry and its reversal in two plans): the service does not say which one it refuses. */
export const RECEIPT_FILES_UNUSABLE = "Eine der beiden Belegdateien (receipt_file_id, partner_receipt_file_id) gehört nicht zum Haushaltsplan ihrer Buchung oder ist nicht abrufbar. Je Buchung den Beleg mit cai.finance.41.receipt_upload für eine Position ihres Plans hochladen und erneut aufrufen. Nichts wurde geschrieben.";
/** The two entries of a department transfer lie in two plans, a file belongs to one: the service refuses every file (B-2026-12-22-28-340). */
export const TRANSFER_TAKES_NO_RECEIPT = "Das Storno eines Übertrags zwischen zwei Haushaltsplänen nimmt keinen Beleg an, denn eine Belegdatei gehört nur zu einem Plan. Bitte ohne receipt_file_id erneut aufrufen. Nichts wurde geschrieben.";
/** The check route with the body of the write; MISSING for a service without it (404 without a code, 405). */
async function askCheck(client: ComvenioApiClient, context: RequestContext, path: string, body: JsonValue): Promise<JsonValue | typeof MISSING> {
  try {
    return await request(client, context, "POST", `${path}/check`, { body, writes_nothing: true, redirect: "manual" });
  } catch (cause) {
    if (isConnectorError(cause)) {
      const detail = typeof cause.detail === "string" ? cause.detail : "";
      if (cause.code === "NOT_FOUND" && !/^[a-z][a-z0-9_]{2,63}(?::|$)/u.test(detail)) return MISSING;
      if (cause.code === "VALIDATION_FAILED" && /^method not allowed$/iu.test(detail.trim())) return MISSING;
      if (cause.code === "VALIDATION_FAILED" && detail.split(":")[0]!.trim() === "receipt_file_invalid") {
        withRefusalNotes(cause as unknown as Error, [path.includes("/department-transfers/") ? TRANSFER_TAKES_NO_RECEIPT
          : isRecord(body) && body.partner_receipt_file_id !== undefined ? RECEIPT_FILES_UNUSABLE : RECEIPT_FILE_UNUSABLE]);
      }
    }
    throw cause;
  }
}
/**
 * finanz-fluss v1.6 § 4 no. 2: the preview of a reversal reads the check route of its way with the
 * body of the call. A service before v1.6 has none (404 without a code, 405): the reversal runs as
 * before, without a hint (F-28) — such a service protects no reversal. A code of the way (v1.6
 * § 2.10 no. 4.1) passes as it is. Refusals: no confirmation, nothing sent.
 */
async function reversalCheck(client: ComvenioApiClient, context: RequestContext, path: string, body: JsonValue, moved: Set<string> | null, accounts: JsonObject[] | null): Promise<ClosedCheck | null> {
  const answer = await askCheck(client, context, path, body);
  if (answer === MISSING) return null;
  const check = readClosedCheck(answer, moved, accounts, context, "reversal");
  // A route of v1.6 always answers with the fields of v1.5 § 4 no. 3.
  if (!check.checks_v15) return unreadableCheck(context);
  if (check.refusals.length > 0) throw refusalError(check, accounts ?? [], context, "reversal");
  return check;
}

const OLD_REFUSAL_SERVICE = "Der Finanzdienst kennt die Prüfung auf Beleg und Kassenbestand im abgeschlossenen Jahr noch nicht; es wurde nichts geschrieben.";
/** The refusal of the preview (v1.5 § 6 no. 3, v1.6 § 4 no. 2), as the service would refuse the write: VALIDATION_FAILED with the first code. */
function refusalError(check: ClosedCheck, accounts: JsonObject[], context: RequestContext, subject: Subject): Error {
  const sentences = check.refusals.flatMap((code) => {
    // finanz-fluss v1.7 § 2 no. 8 and 10: the answer names neither the account nor the years, so the way holds
    // in every case: no opening in the closed year, one derived from the year before, the closed year entered
    // later than the closed ones behind it, an approved cash report on the opening (B-2026-12-22-28-165).
    // Only the platform role reopens a year; the club asks for it. Two notes: a refusal
    // carries four of 400 characters at most.
    if (code === "payment_day_in_closed_period") {
      return [
        `Nichts wurde geschrieben. Auf einem betroffenen Konto beginnt ein späteres Jahr mit einem Anfangsbestand, der nicht aus dem Vorjahr übernommen wurde; das abgeschlossene Jahr davor muss auf ihm enden. Verhindert ein genehmigter Kassenbericht das Wiedereröffnen oder den neuen Abschluss, ${subject === "reversal" ? "berichtige den Betrag mit einer Buchung im laufenden Jahr" : "bleibt der Zahlungstag, wie er ist"}.`,
        `Der Weg: das abgeschlossene Jahr und alle abgeschlossenen Jahre danach wiedereröffnen lassen (das kann nur Comvenio, bitte dort darum). Im ersten den Anfangsbestand des Kontos prüfen: Fehlt er oder ist er falsch, eintragen; geht das nicht, die Differenz zum Kontoauszug buchen. Dann ${subject === "reversal" ? "das Storno ausführen" : "den Zahlungstag erfassen"} und die Jahre der Reihe nach wieder abschließen.`,
      ];
    }
    if (code === "payment_date_receipt_required") {
      const years = [...new Set(check.periods.filter((row) => row.receipt_required === true).map((row) => row.year))].sort((a, b) => a - b);
      const many = years.length > 1;
      if (subject === "reversal") {
        return `Ein Storno, das den Bestand ${many ? "der geprüften Jahre" : "des geprüften Jahres"} ${listOf(years.map(String))} ändert, braucht einen Beleg (receipt_file_id), etwa den Kontoauszug. Nichts wurde geschrieben.`;
      }
      return `Ein Vermerk, der Geld in ${many ? "die geprüften Jahre" : "das geprüfte Jahr"} ${listOf(years.map(String))} oder aus ${many ? "ihnen" : "ihm"} verschiebt, braucht einen Beleg (receipt_file_id), etwa den Kontoauszug. Nichts wurde geschrieben.`;
    }
    // The first shortfall in the order of the service (§ 4 no. 3: by day, then account).
    const first = [...check.cash_shortfalls].sort((a, b) => a.day.localeCompare(b.day) || a.money_account_id.localeCompare(b.money_account_id))[0]!;
    const account = accountWords(accounts.find((entry) => sameId(entry.id, first.money_account_id)), first.money_account_id, "CASH");
    return `${subject === "reversal" ? "Das Storno" : "Der Vermerk"} ließe die Kasse (${account}) am ${day(first.day)} im abgeschlossenen Jahr ${first.year} auf ${euro(first.balance_cents)} fallen. Das Kassenbuch eines abgeschlossenen Jahres darf nicht unter null fallen. Nichts wurde geschrieben.`;
  });
  return withRefusalNotes(createConnectorError({
    code: "VALIDATION_FAILED", message: sentences.join(" "), detail: check.refusals[0]!, request_id: context.request_id, retryable: false,
  }), sentences);
}

/**
 * v1.5 § 6 no. 3: the service refused the confirmed note with a code of the check after the
 * preview had none — the state changed. The code passes, with the sentence of v1.4 § 3 no. 4.
 */
export const STATE_CHANGED_NOTE = "Es wurde nichts geschrieben. Der Stand hat sich seit der Vorschau geändert; bitte die Vorschau neu anfordern.";
export function noteRefusedAfterPreview(cause: unknown): void {
  if (!isConnectorError(cause) || cause.code !== "VALIDATION_FAILED" || typeof cause.detail !== "string") return;
  const code = cause.detail.split(":")[0]!.trim();
  if ((REFUSAL_ORDER as readonly string[]).includes(code)) withRefusalNotes(cause as unknown as Error, [STATE_CHANGED_NOTE]);
}

// The words of the hint (§ 3 no. 1), built from the fields, never a sentence of the service.
const listOf = (years: string[]): string => (years.length > 1 ? `${years.slice(0, -1).join(", ")} und ${years.at(-1)}` : years[0] ?? "");
const BERLIN_DAY = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" });
/** The account by its kind and the last four digits of its IBAN (or the start of its id); never its name. */
function accountWords(account: JsonObject | undefined, accountId: string, kind?: AccountKind): string {
  // The kind of the check route (v1.5 § 4 no. 2) where it names one, else the kind of the account list.
  const word = (kind ? ACCOUNT_KIND[kind] : undefined) ?? (account && typeof account.kind === "string" ? ACCOUNT_KIND[account.kind] : undefined) ?? "Geldkonto";
  const last4 = account && typeof account.iban_last4 === "string" && /^\d{4}$/u.test(account.iban_last4) ? account.iban_last4 : null;
  return last4 ? `${word} IBAN-Ende ${last4}` : `${word} Kennung ${accountId.slice(0, 8)}`;
}
/** „in das geprüfte Jahr 2022“, „aus dem abgeschlossenen Jahr 2022“, „innerhalb des geprüften Jahres 2022“. */
function yearWords(direction: ClosedPeriod["direction"], period: ClosedPeriod): string {
  const audited = period.audit_state === "AUDITED";
  if (direction === "INTO") return `in das ${audited ? "geprüfte" : "abgeschlossene"} Jahr ${period.year}`;
  if (direction === "OUT_OF") return `aus dem ${audited ? "geprüften" : "abgeschlossenen"} Jahr ${period.year}`;
  return `innerhalb des ${audited ? "geprüften" : "abgeschlossenen"} Jahres ${period.year}`;
}
function stateWords(period: ClosedPeriod): string {
  const closed = `abgeschlossen am ${BERLIN_DAY.format(new Date(period.closed_at))}`;
  if (period.audit_state === "AUDITED") return `${closed}, ${period.audit_confirmations} von ${period.audit_required} Prüfbestätigungen`;
  if (period.audit_state === "IN_PROGRESS") return `Prüfung läuft, ${period.audit_confirmations} von ${period.audit_required}; ${closed}`;
  return closed;
}
const adjective = (period: ClosedPeriod): string => (period.audit_state === "AUDITED" ? "geprüften" : "abgeschlossenen");
/** Years in the order the check names them, each once. */
const yearsOf = (rows: ClosedPeriod[]): string[] => [...new Set(rows.map((row) => String(row.year)))];
/**
 * The parts of the hint (v1.4 § 3, v1.5 § 6, v1.6 § 3 no. 3 and § 4 no. 2): one hint per touched
 * closed plan, the closing sentences, one sentence per cash box without a shortfall and the tax
 * note. The short form (stage 2) keeps the hints word for word and replaces the other parts by
 * their short sentences; it is built as a whole, never cut. Empty without a touched plan.
 */
function closedParts(check: ClosedCheck, accounts: JsonObject[], subject: Subject, short: boolean): string[] {
  if (check.periods.length === 0) return [];
  const words = (row: ClosedPeriod): string => accountWords(accounts.find((entry) => sameId(entry.id, row.money_account_id)), row.money_account_id, row.money_account_kind);
  const plans = [...new Set(check.periods.map((row) => row.plan_id))];
  // One move per plan, account and direction: a reversal of a group names an entry per member
  // (v1.6 § 2.10 no. 2); the hint names their sum, as one entry of v1.4 does.
  const merged = [...check.periods.reduce((rows, row) => {
    const key = `${row.plan_id}|${row.money_account_id}|${row.direction}`;
    const seen = rows.get(key);
    rows.set(key, seen ? { ...seen, amount_cents: seen.amount_cents + row.amount_cents } : row);
    return rows;
  }, new Map<string, ClosedPeriod>()).values()];
  const hints = plans.flatMap((planId) => {
    const rows = merged.filter((row) => row.plan_id === planId);
    const first = rows[0]!;
    const state = stateWords(first);
    // v1.6 § 3 no. 3 (F-38): an OPENING of a plan that has its own INTO or OUT_OF on the same
    // account is appended to that move before the state; otherwise it gets its own sentence.
    const openings = rows.filter((row) => row.direction === "OPENING");
    const used = new Set<ClosedPeriod>();
    const moves = rows.filter((row) => row.direction !== "OPENING").map((row) => {
      const opening = row.direction === "WITHIN" ? undefined : openings.find((open) => !used.has(open) && open.money_account_id === row.money_account_id);
      if (opening) used.add(opening);
      const tail = opening ? `, Eröffnung ${euro(opening.amount_cents)}` : "";
      // § 3 no. 3: the amount of a note without sign, of a reversal with sign (its effect on the end balance).
      if (subject === "reversal") return `${euro(row.amount_cents)} (${words(row)})${tail}`;
      const what = row.direction === "WITHIN" ? `den Zahlungstag (${words(row)})` : `${euro(Math.abs(row.amount_cents))} (${words(row)})`;
      return `${what} ${yearWords(row.direction, row)}${tail}`;
    });
    const sentences: string[] = [];
    if (moves.length > 0) {
      sentences.push(subject === "reversal"
        ? `Achtung: Das Storno ändert den Endbestand des ${adjective(first)} Jahres ${first.year} um ${moves.join(" und ")} (${state}).`
        : `Achtung: Der Vermerk verschiebt ${moves.join(" und ")} (${state}).`);
    }
    const alone = openings.filter((open) => !used.has(open));
    if (alone.length > 0) {
      sentences.push(`Achtung: Damit ändert sich die Eröffnung des ${adjective(first)} Jahres ${first.year} um ${alone.map((open) => `${euro(open.amount_cents)} (${words(open)})`).join(" und ")} (${state}).`);
    }
    return sentences;
  });
  // § 1 no. 3, § 4.1, § 6 no. 3: only INTO and OUT_OF change the year end, so only they give an explained deviation
  // and a reconciliation item in the following year. WITHIN moves the day inside the year: cash book and daily
  // balances change, totals, end balances and the following year stay. v1.6 § 2.11: OPENING changes the following year.
  const shifted = yearsOf(check.periods.filter((row) => row.direction === "INTO" || row.direction === "OUT_OF"));
  const changed = yearsOf(check.periods.filter((row) => row.direction !== "WITHIN"));
  const within = yearsOf(check.periods.filter((row) => row.direction === "WITHIN")).filter((year) => !changed.includes(year));
  const what = subject === "reversal" ? "das Storno" : "den Vermerk";
  const closing: string[] = [];
  if (short) {
    if (changed.length > 0) closing.push(`Abschlussbeleg und gespeicherte Exporte bleiben unverändert; neue Werte und Exporte von ${listOf(changed)} zeigen ${what} als erklärte Abweichung.`);
    if (within.length > 0) closing.push(`${within.length > 1 ? "In den Jahren" : "Im Jahr"} ${listOf(within)} ändern sich Kassenbuch, Tagesbestände und neue Exporte, nicht Endbestände und Folgejahr.`);
  } else if (subject === "reversal") {
    closing.push(`Das Storno folgt dem Zahlungstag der Buchung. Der Abschlussbeleg und gespeicherte Exporte bleiben unverändert; live gerechnete Werte und neue Exporte von ${listOf(changed)} zeigen das Storno als erklärte Abweichung.`);
  } else {
    closing.push("Der Abschlussbeleg und gespeicherte Exporte bleiben unverändert.");
    if (shifted.length > 0) {
      closing.push(`Live gerechnete Werte und neue Exporte von ${listOf(shifted)} zeigen den Vermerk als erklärte Abweichung; das Folgejahr zeigt ihn als Überleitung.`);
    }
    if (within.length > 0) {
      // B-2026-12-21-34-02: new exports of that year list the note (zahlungsvermerke.csv, nach_abschluss ja), so the
      // sentence names them instead of saying „nur“ cash book and daily balances change.
      closing.push(`${within.length > 1 ? "In den Jahren" : "Im Jahr"} ${listOf(within)} ändern sich Kassenbuch und Tagesbestände, und neue Exporte von ${listOf(within)} führen den Vermerk in zahlungsvermerke.csv; Jahressummen, Endbestände und das Folgejahr bleiben gleich.`);
    }
  }
  // v1.5 § 6 no. 2: per cash box without a shortfall (a shortfall never reaches a shown preview), the
  // following years over the opening too (v1.6 § 2.10 no. 2: every day of that year moves).
  const cash = [...new Map(check.periods.filter((row) => row.money_account_kind === "CASH")
    .map((row) => [`${row.plan_id}|${row.money_account_id}`, row] as const)).values()]
    .filter((row) => !check.cash_shortfalls.some((gap) => gap.plan_id === row.plan_id && gap.money_account_id === row.money_account_id))
    .map((row) => {
      const account = accountWords(accounts.find((entry) => sameId(entry.id, row.money_account_id)), row.money_account_id, "CASH");
      return short
        ? `Kassenbuch ${row.year} (${account}): kein Tag unter null.`
        : `${subject === "reversal" ? "Das Storno" : "Der Vermerk"} ändert die Tagesbestände der Kasse (${account}) im Kassenbuch von ${row.year}; kein Tag fällt dadurch unter null.`;
    });
  // v1.5 § 6 no. 2, § 5 no. 1: the short form as a whole, conditional sentence; the full one is in the effects.
  const tax = check.tax_note !== null ? [short ? TAX_NOTE_SHORTER : TAX_NOTE_SHORT] : [];
  return [...hints, ...closing, ...cash, ...tax];
}
/** The hint of the full form (stage 1). */
function closedHint(check: ClosedCheck, accounts: JsonObject[], subject: Subject = "note"): string {
  return closedParts(check, accounts, subject, false).join(" ");
}
/** The hint of the short form (stage 2, v1.6 § 3 no. 3). */
function closedShortHint(check: ClosedCheck, accounts: JsonObject[], subject: Subject = "note"): string {
  return closedParts(check, accounts, subject, true).join(" ");
}
/** v1.6 § 3 no. 3: the tax note of the short form (116 characters, still conditional). */
export const TAX_NOTE_SHORTER = "Bei schon abgegebener Erklärung ggf. Anzeige nach § 153 Abs. 1 AO (ggf. § 63 Abs. 3 AO); voller Hinweis in tax_note.";

// ── Length of the hint (finanz-fluss v1.6 § 3) ────────────────────────────
/** The connector's own reason (v1.6 § 3 no. 5): even the short form exceeds 1,000 characters; nothing was written. */
export const CLOSED_PERIOD_HINT_TOO_LONG = "closed_period_hint_too_long";
const HINT_TOO_LONG = "Der Hinweis zum abgeschlossenen Jahr passt auch gekürzt nicht in die Bestätigung (über 1.000 Zeichen). Es wurde nichts geschrieben. Den Vorgang bitte in kleinere Schritte teilen oder melden.";
/** Both forms as built and the one shown (null: none fits), for the length probes of the tests. */
export interface SummaryForms { full: string; short: string; shown: string | null }
/**
 * finance-payment-notes-cli v1.1 § 2: the members of a group stand as a count with their sum in the
 * short form only because a human sees the effects before the confirmation (proof: the CLI test
 * „v1.1 § 2: the preview output of a group shows every member …“). `group_members_in_effects`
 * false is the switch of the test double (v1.1 § 4 no. 3): the short form then lists the members.
 * `observe` sees both built forms; production leaves it null.
 */
export const SUMMARY_FORM_SEAM: { group_members_in_effects: boolean; observe: ((forms: SummaryForms) => void) | null } = {
  group_members_in_effects: true,
  observe: null,
};
/**
 * v1.6 § 3 no. 3 and 5: the full form when it fits, else the short form built as a whole; when that
 * does not fit either, no confirmation and nothing written (CONFLICT, closed_period_hint_too_long).
 * The shown form is always exactly one of both texts, never cut.
 */
function chosenForm(full: string, short: string, context: RequestContext): string {
  const forms: SummaryForms = { full: full.trim(), short: short.trim(), shown: null };
  forms.shown = forms.full.length <= MAX_SUMMARY_CHARS ? forms.full : forms.short.length <= MAX_SUMMARY_CHARS ? forms.short : null;
  SUMMARY_FORM_SEAM.observe?.(forms);
  if (forms.shown === null) {
    throw createConnectorError({ code: "CONFLICT", message: HINT_TOO_LONG, detail: CLOSED_PERIOD_HINT_TOO_LONG, request_id: context.request_id, retryable: false });
  }
  return forms.shown;
}
/** <Art> of the operation sentence (§ 3 no. 3): „Vermerk Tag zum 31.12.2025“, „Vermerk Klarstellung“ or „Storno“. */
function operationKind(kind: string | null, paymentDay: string | null): string {
  if (kind === null) return "Storno";
  return `Vermerk ${KIND[kind] ?? kind}${paymentDay !== null ? ` zum ${day(paymentDay)}` : ""}`;
}
/** „Nr. 101 (Ausgabe 10,00 €)“ of § 3 no. 3. */
const entryWords = (entry: EntryFacts): string => `${label(entry)} (${amountText(entry)})`;
const memberCount = (count: number): string => `${count} ${count === 1 ? "Mitglied" : "Mitgliedern"}`;
/**
 * A group in the operation sentence: the count with the sum when the members stand in the
 * effects (payment-notes-cli v1.1 § 1), else the members with their amount as in v1 (v1.1 § 2 no. 3).
 */
function groupWords(facts: GroupFacts): string {
  const members = SUMMARY_FORM_SEAM.group_members_in_effects
    ? `(Summe ${euro(facts.members.reduce((sum, entry) => sum + entry.amount_cents, 0))})`
    : `(${memberList(facts.members)})`;
  return `${facts.group_id.slice(0, 8)} mit ${memberCount(facts.members.length)} ${members}`;
}

/** v1.5 § 6 no. 2: the short form of the tax note (F-6); the service's full sentence goes into the effects as tax_note. */
export const TAX_NOTE_SHORT = "Wurde für ein betroffenes Jahr schon eine Steuererklärung oder ein Mittelverwendungsnachweis abgegeben, kann eine Anzeige und Berichtigung nach § 153 Abs. 1 AO nötig sein (ggf. § 63 Abs. 3 AO); voller Hinweis in tax_note.";
/** What the effects of the preview carry of the check (§ 3 no. 1): no free text, at most 20 periods. */
function closedEffect(check: ClosedCheck): { closed_periods: JsonValue; closed_plan_ids: JsonValue; tax_note: JsonValue } {
  // v1.5 § 6 no. 2: the full tax note of the service (a fixed sentence, § 4 no. 3) beside the short form.
  return { closed_periods: check.periods.slice(0, MAX_CLOSED_PERIODS) as unknown as JsonValue, closed_plan_ids: check.plan_ids, tax_note: check.tax_note };
}
/** What the binding holds of the check: every period, so a change after the preview refuses the confirmation. */
function closedState(check: ClosedCheck): JsonValue {
  // v1.5 § 6 no. 3: refusals, cash_shortfalls and receipt_required (in each period) are bound too.
  return {
    plan_ids: check.plan_ids, periods: check.periods as unknown as JsonValue,
    refusals: check.refusals, cash_shortfalls: check.cash_shortfalls as unknown as JsonValue, tax_note: check.tax_note,
  };
}

/** affected: the number of entries the run changes or reverses, for the count of the confirmation view. */
interface PaymentNotesPreview { effect: JsonValue; safe_summary: string; binding: string; affected: number }

function noConfirmation(context: RequestContext, message: string): never {
  return fail("CONFLICT", message, context);
}

async function paymentDatePreview(operation: string, input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<PaymentNotesPreview> {
  const row = await readEntry(client, context, str(input, "entry_id"));
  const entry = entryFacts(row, context);
  const partnerId = operation === "note" ? partnerOf(row) : null;
  const partnerRow = partnerId ? await readEntry(client, context, partnerId) : null;
  const partner = partnerRow ? entryFacts(partnerRow, context) : null;
  const newDay = text(input.payment_date);
  const kind = operation === "note" ? (text(input.kind) ?? "DAY") : null;
  const supersedes = text(input.supersedes_id);
  const own = `Buchung ${label(entry)} (${amountText(entry)}; Zahlungstag ${day(entry.payment_date)}, Herkunft ${origin(entry.payment_date_origin)}; Kopf der Kette: ${headText(entry.head)})`;
  let summary: string;
  if (operation === "set") {
    summary = `Zahlungstag der ${own} setzen: neu ${day(newDay)}. Die Herkunft wird ENTERED; dafür gibt es keinen Rückweg.`;
    if (entry.document_group_id !== null) summary += " Die Buchung gehört zu einer Beleggruppe; der Dienst lehnt den Einzelweg ab — die Gruppe mit cai.finance.47 bearbeiten.";
    else if (entry.head !== null) summary += " Die Buchung trägt schon einen Zahlungstagsvermerk; der Dienst lehnt ab — dann mit note ein Folgeglied anfügen.";
    else if (entry.payment_date !== null && newDay !== null && entry.payment_date.slice(0, 4) !== newDay.slice(0, 4)) {
      summary += " Der neue Tag liegt in einem anderen Jahr; der Dienst lehnt ab (payment_date_crosses_year) — dann note mit kind DAY.";
    }
  } else {
    summary = `Zahlungstagsvermerk an der ${own}: neues Glied der Art ${kindText(kind)}${kind === "DAY" ? ` mit dem Tag ${day(newDay)}` : ""}`;
    if (supersedes !== null) summary += supersedes === entry.head?.id ? `, Folgeglied von Glied ${entry.head.chain_no}` : ", supersedes_id ist nicht der Kopf der Kette — der Dienst lehnt ab";
    else if (entry.head !== null) summary += "; die Kette hat schon einen Kopf, ohne supersedes_id lehnt der Dienst ab";
    summary += ". Ein Glied wird nie gelöscht; berichtigt wird nur durch ein Folgeglied.";
    if (partner) {
      summary += ` Die Buchung bildet ein Stornopaar mit Buchung ${label(partner)} (${amountText(partner)}; Zahlungstag ${day(partner.payment_date)}, `
        + `Herkunft ${origin(partner.payment_date_origin)}; Kopf der Kette: ${headText(partner.head)}): Der Dienst schreibt das Glied an beiden Buchungen.`;
    }
  }
  // finanz-fluss v1.4 § 3: a note asks the check route which closed plans it touches.
  let closed: ClosedCheck | null = null;
  if (operation === "note") {
    const accounts = await accountsOf(client, context);
    const moved = new Set([entry.entry_id.toLowerCase(), ...(partner ? [partner.entry_id.toLowerCase()] : [])]);
    closed = await closedCheck(client, context, `/entries/${str(input, "entry_id")}/payment-date-correction`, bodyOf(PAYMENT_DATE_NOTE_FIELDS)(input), moved, accounts);
    if (closed.periods.length > 0) {
      // v1.6 § 3 no. 3: over 1,000 characters the short form with one operation sentence.
      const operationSentence = `Vorgang: ${operationKind(kind, newDay)} an Buchung ${entryWords(entry)}`
        + `${partner ? ` und ihrem Stornopaar ${entryWords(partner)}` : ""}; Einzelheiten in effects.`;
      summary = chosenForm(`${closedHint(closed, accounts)} ${summary}`, `${closedShortHint(closed, accounts)} ${operationSentence}`, context);
    }
    CONFIRMED_CLOSED_PLANS.set(input, closed.plan_ids);
  }
  return {
    effect: {
      type: "payment_date_change", entry: entry as unknown as JsonValue, partner: partner as unknown as JsonValue,
      new_payment_date: newDay, kind, supersedes_id: supersedes, origin_becomes_entered: operation === "set", never_deleted: operation === "note",
      ...(closed ? closedEffect(closed) : {}),
    },
    safe_summary: summary,
    binding: paymentNotesBinding({
      action: PAYMENT_DATE_ACTION, operation, entry: entryState(row), partner: partnerRow ? entryState(partnerRow) : null,
      ...(closed ? { closed: closedState(closed) } : {}),
    }),
    affected: partner ? 2 : 1,
  };
}

/**
 * What joining does to the payment day (rules 10 and 11 of the service, CG check_rules): only an
 * unconfirmed day takes over the day of the group and becomes ENTERED — at add and replace only
 * with confirm_payment_date, and never over the turn of the year; a stated day stays, and must be
 * the day of the group.
 */
function joiningText(joining: EntryFacts[], confirmed: boolean, groupDay: string | null): string {
  const unconfirmed = joining.filter((entry) => entry.payment_date_unconfirmed);
  const names = unconfirmed.map(label).join(", ");
  const crossing = unconfirmed.filter((entry) => groupDay !== null && entry.payment_date !== null && entry.payment_date.slice(0, 4) !== groupDay.slice(0, 4));
  const parts: string[] = [];
  if (confirmed && crossing.length) parts.push(`Der Tag der Gruppe liegt für ${crossing.map(label).join(", ")} in einem anderen Jahr; der Dienst lehnt ab (payment_date_crosses_year).`);
  else if (unconfirmed.length && confirmed) parts.push(`Mit unbestätigtem Zahlungstag (${names}): Der Tag der Gruppe wird übernommen, die Herkunft wird ENTERED und bleibt es auch nach Austritt oder Auflösung (kein Rückweg).`);
  if (unconfirmed.length && !confirmed) parts.push(`Mit unbestätigtem Zahlungstag (${names}): Ohne confirm_payment_date lehnt der Dienst ab.`);
  if (unconfirmed.length < joining.length) parts.push("Ein bestätigter Tag bleibt mit seiner Herkunft; weicht er vom Tag der Gruppe ab, lehnt der Dienst ab.");
  return parts.join(" ");
}

async function documentGroupPreview(operation: string, input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<PaymentNotesPreview> {
  const accounts = await accountsOf(client, context);
  // The group first: a group of another club stops the preview before any entry is read.
  const read = operation === "create" ? null : await readGroup(client, context, str(input, "group_id"), accounts);
  const asked = await eachEntry(client, context, input.entry_ids);
  const joiningAll = asked.map((row) => entryFacts(row, context));
  if (read === null) {
    const account = ownAccount(accounts, input.money_account_id, context, "Geldkonto");
    const total = joiningAll.reduce((sum, entry) => sum + entry.amount_cents, 0);
    const named = typeof input.group_total_cents === "number" ? `, Gruppensumme ${euro(input.group_total_cents)}` : "";
    return {
      effect: groupEffect(operation, null, null, joiningAll, [], input, accountLabel(account)),
      safe_summary: `Neue Beleggruppe, Zustand offen (OPEN), ${accountLabel(account)}, Zahlungstag ${day(text(input.payment_date))}: `
        + `${joiningAll.length} Buchungen (${memberList(joiningAll)}), Zahlung ${euro(total)}${named}. ${joiningText(joiningAll, true, text(input.payment_date))}`,
      binding: paymentNotesBinding({ action: DOCUMENT_GROUP_ACTION, operation, account: str(input, "money_account_id"), entries: asked.map(entryState) }),
      affected: joiningAll.length,
    };
  }
  const seen = await seeGroup(client, context, read);
  const otherRead = await otherGroupOf(client, context, read, accounts);
  const other = otherRead ? await seeGroup(client, context, otherRead) : null;
  const current = new Set(seen.facts.members.map((entry) => entry.entry_id));
  const wanted = new Set(joiningAll.map((entry) => entry.entry_id));
  const joining = joiningAll.filter((entry) => !current.has(entry.entry_id));
  const leaving = operation === "replace" ? seen.facts.members.filter((entry) => !wanted.has(entry.entry_id)) : [];
  const groupSentence = groupText(seen);
  const takesOver = joiningText(joining, input.confirm_payment_date === true, seen.facts.payment_date);
  let summary: string;
  let affected = seen.facts.members.length;
  let closed: ClosedCheck | null = null;
  let receiptDropped: string | null = null;
  if (operation === "add") {
    summary = `Beleggruppe (${groupSentence}): hinzu kommen ${joining.length} Buchungen (${memberList(joining)}). ${takesOver}`;
    affected = joining.length;
  } else if (operation === "replace") {
    summary = `Beleggruppe (${groupSentence}) neu zusammensetzen: neu ${memberList(joining)}; es treten aus ${memberList(leaving)}; `
      + `danach ${wanted.size} Mitglieder. ${takesOver}${leaving.length ? " Austretende behalten Tag und Herkunft." : ""}`;
    affected = joining.length + leaving.length;
  } else if (operation === "dissolve") {
    summary = `Beleggruppe (${groupSentence}) wird endgültig aufgelöst. Die Mitglieder werden frei und behalten Tag, Herkunft und Vermerke.`;
  } else if (operation === "approve") {
    const open = seen.facts.members.filter((entry) => !entry.locked);
    summary = `Freigabe der Beleggruppe (${groupSentence}): schreibt die offenen Mitglieder fest (${open.length} von ${seen.facts.members.length}: ${memberList(open)}). `
      + "Das ist endgültig; schon festgeschriebene Mitglieder überspringt der Dienst.";
    affected = open.length;
  } else if (operation === "reverse") {
    const booking = text(input.booking_date);
    // finanz-fluss v1.6 § 2.9 no. 2, § 4 no. 2: one set of touched plans over all members, one confirmation, one receipt.
    const moved = new Set(seen.facts.members.map((member) => member.entry_id.toLowerCase()));
    closed = await reversalCheck(client, context, `/document-groups/${str(input, "group_id")}/reverse`, bodyOf(DOCUMENT_GROUP_REVERSE_FIELDS)(input), moved, accounts);
    if (closed) CONFIRMED_CLOSED_PLANS.set(input, closed.plan_ids);
    receiptDropped = receiptNotStored(input, closed !== null) ? RECEIPT_NOT_STORED : receiptNotKept(input, closed) ? RECEIPT_NOT_KEPT : null;
    summary = `Storno der Beleggruppe (${groupSentence}): Jedes Mitglied erhält einen Storno ${booking === null ? "am ersten offenen Tag" : `mit dem Buchungstag ${day(booking)}`}; `
      + `die Storni bilden eine neue, feste Gegenbuchungsgruppe. Das ist endgültig.${receiptDropped ? ` ${receiptDropped}` : ""}`;
  } else {
    const kind = text(input.kind) ?? "DAY";
    summary = `Zahlungstagsvermerk an der Beleggruppe (${groupSentence}; Gruppenvermerk: ${seen.facts.group_correction_id === null ? "keiner" : "vorhanden"}): `
      + `je Mitglied ein neues Glied der Art ${kindText(kind)}${kind === "DAY" ? ` mit dem Tag ${day(text(input.payment_date))}` : ""}. Ein Glied wird nie gelöscht; berichtigt wird nur durch ein Folgeglied.`;
  }
  // finanz-fluss v1.4 § 3: a note asks the check route which closed plans it touches — for every
  // member of the group and of its group of reversals.
  if (operation === "note") {
    const moved = new Set([...seen.facts.members, ...(other?.facts.members ?? [])].map((member) => member.entry_id.toLowerCase()));
    closed = await closedCheck(client, context, `/document-groups/${str(input, "group_id")}/payment-date-correction`, bodyOf(DOCUMENT_GROUP_NOTE_FIELDS)(input), moved, accounts);
    CONFIRMED_CLOSED_PLANS.set(input, closed.plan_ids);
  }
  if (other) {
    const otherSentence = groupText(other);
    if (operation === "note") affected += other.facts.members.length;
    summary += seen.facts.reversal_group_of !== null
      ? ` Diese Gruppe ist die Gegenbuchungsgruppe der stornierten Beleggruppe (${otherSentence}).`
      : operation === "note"
        ? ` Die Gruppe ist storniert: Der Dienst schreibt das Glied auch an jedes Mitglied ihrer Gegenbuchungsgruppe (${otherSentence}).`
        : ` Zur stornierten Gruppe gehört die Gegenbuchungsgruppe (${otherSentence}).`;
  }
  if (closed && closed.periods.length > 0) {
    // v1.6 § 3 no. 3, payment-notes-cli v1.1 § 1: the short form names the group by its count and sum.
    const subject: Subject = operation === "reverse" ? "reversal" : "note";
    const kind = operation === "reverse" ? null : (text(input.kind) ?? "DAY");
    const otherWords = other
      ? ` und ${seen.facts.reversal_group_of !== null ? "der stornierten Beleggruppe" : "ihrer Gegenbuchungsgruppe"} ${groupWords(other.facts)}`
      : "";
    const operationSentence = `Vorgang: ${operationKind(kind, operation === "reverse" ? null : text(input.payment_date))} an Beleggruppe ${groupWords(seen.facts)}${otherWords}; Einzelheiten in effects.`;
    summary = chosenForm(`${closedHint(closed, accounts, subject)} ${summary}`, `${closedShortHint(closed, accounts, subject)} ${operationSentence}`, context);
  }
  return {
    effect: {
      ...(groupEffect(operation, seen.facts, other?.facts ?? null, joining, leaving.map((entry) => entry.entry_id), input, null) as JsonObject),
      ...(closed ? closedEffect(closed) : {}), ...(receiptDropped ? { receipt_stored: false } : {}),
    },
    safe_summary: summary,
    affected,
    binding: paymentNotesBinding({
      action: DOCUMENT_GROUP_ACTION, operation, group: groupState(seen.group), members: seen.rows.map(entryState),
      other: other ? { group: groupState(other.group), members: other.rows.map(entryState) } : null, entries: asked.map(entryState),
      ...(closed ? { closed: closedState(closed) } : {}),
    }),
  };
}

function groupEffect(operation: string, group: GroupFacts | null, other: GroupFacts | null, joining: EntryFacts[], leaving: string[], input: JsonObject, account: string | null): JsonValue {
  return {
    type: "document_group_change", group: group as unknown as JsonValue, other_group: other as unknown as JsonValue,
    account_label: account, joining: joining as unknown as JsonValue, leaving,
    new_payment_date: operation === "create" || operation === "note" ? text(input.payment_date) : null,
    kind: operation === "note" ? (text(input.kind) ?? "DAY") : null,
    final: operation === "dissolve" || operation === "approve" || operation === "reverse",
    fixes_open_members: operation === "approve",
    origin_becomes_entered: (operation === "create" || input.confirm_payment_date === true) && joining.some((entry) => entry.payment_date_unconfirmed),
    never_deleted: operation === "note",
  };
}

/**
 * The preview of a critical operation of cai.finance.46/47 (§ 4.3): the input check, the
 * preflight of § 4.1 with every read the sentence needs, the sentence and the fingerprint. No
 * read state, no confirmation (CONFLICT); a sentence over 1,000 characters, no confirmation
 * either — it is never cut (Nachweis Nr. 7).
 */
export async function paymentNotesPreview(actionId: string, operation: string, input: JsonObject, context: RequestContext, client?: ComvenioApiClient): Promise<PaymentNotesPreview> {
  paymentNotesCheck(actionId, operation, input, context);
  if (!client || !context.club_id) return noConfirmation(context, "Ohne gelesenen Stand gibt es keine Bestätigung; es wurde nichts geschrieben. Bitte erneut aufrufen.");
  const preview = actionId === PAYMENT_DATE_ACTION
    ? await paymentDatePreview(operation, input, context, client)
    : await documentGroupPreview(operation, input, context, client);
  const summary = preview.safe_summary.trim();
  if (summary.length > MAX_SUMMARY_CHARS) {
    return noConfirmation(context, "Die Vorschau passt nicht vollständig in die Bestätigung (über 1.000 Zeichen, meist zu viele Mitglieder); es wurde nichts geschrieben. Die Gruppe bitte in der Web-App bearbeiten.");
  }
  return { ...preview, safe_summary: summary };
}

// ── Protected reversals (finanz-fluss v1.6 § 2.10, § 4 no. 2) ─────────────
export const ENTRY_REVERSAL = "cai.finance.25.entry_correction:reverse";
export const ACCOUNT_TRANSFER_REVERSAL = "cai.finance.24.money_account:transfer_reverse";
export const DEPARTMENT_TRANSFER_REVERSAL = "cai.finance.27.department_transfer:reverse";
/** The three ways whose body is the free `data` of the caller; the group way is cai.finance.47 reverse. */
export const DATA_REVERSALS: readonly string[] = [ENTRY_REVERSAL, ACCOUNT_TRANSFER_REVERSAL, DEPARTMENT_TRANSFER_REVERSAL];
/** All four ways: preview with the check route, the confirmation re-reads it (tool-set). */
export const REVERSAL_CRITICAL: readonly string[] = [...DATA_REVERSALS, `${DOCUMENT_GROUP_ACTION}:reverse`];

/** v1.4 § 3 no. 3, v1.6 § 4 no. 2: confirmed_closed_plan_ids comes from the preview, never from the call. */
export function reversalInputCheck(input: JsonObject, context: RequestContext): void {
  if (isRecord(input.data) && "confirmed_closed_plan_ids" in input.data) {
    fail("VALIDATION_FAILED", "confirmed_closed_plan_ids ist keine Eingabe: Die Vorschau nennt die berührten abgeschlossenen Jahre, die Bestätigung sendet sie.", context);
  }
}
/** The body of the check route: the data of the call and the receipt of the new input field. */
function reversalCheckBody(input: JsonObject): JsonObject {
  const body: JsonObject = isRecord(input.data) ? { ...input.data } : {};
  if (typeof input.receipt_file_id === "string") body.receipt_file_id = input.receipt_file_id;
  return body;
}
/** The body of the reversal: that of the check and — only where the check named closed plans — confirmed_closed_plan_ids of the preview. */
export function reversalBody(input: JsonObject): JsonValue {
  const body = withoutReceipt(input, reversalCheckBody(input));
  const confirmed = CONFIRMED_CLOSED_PLANS.get(input);
  return confirmed && confirmed.length > 0 ? { ...body, confirmed_closed_plan_ids: [...confirmed] } : body;
}
function reversalPath(key: string, input: JsonObject, context: RequestContext): string {
  if (key === ENTRY_REVERSAL) return `/entries/${str(input, "entry_id")}/reverse`;
  const kind = key === ACCOUNT_TRANSFER_REVERSAL ? "account-transfers" : "department-transfers";
  return `/clubs/${context.club_id}/${kind}/${str(input, "transfer_id")}/reverse`;
}

/**
 * The preview of a reversal of an entry or a transfer (v1.6 § 4 no. 2): the check route with the
 * body of the call; with a touched closed plan the hint (full or short form, § 3) before a sentence
 * on what is reversed, closed_periods in the effects, the check in the binding. Without the route
 * (service before v1.6) nothing changes (F-28): no hint, the binding names the missing route.
 */
export async function reversalPreview(actionId: string, operation: string, input: JsonObject, context: RequestContext, client?: ComvenioApiClient): Promise<{ effect: JsonValue; safe_summary?: string; binding: string }> {
  const key = `${actionId}:${operation}`;
  reversalInputCheck(input, context);
  if (!client || !context.club_id) return noConfirmation(context, "Ohne gelesenen Stand gibt es keine Bestätigung; es wurde nichts geschrieben. Bitte erneut aufrufen.");
  // A reversal may run in a department (multiDepartment): without the club's account list the hint
  // names each account by its kind and the start of its id, and the club check of the accounts is left to the service.
  const read = await accountsOf(client, context).catch(() => null);
  const accounts = read ?? [];
  const entryId = key === ENTRY_REVERSAL ? str(input, "entry_id").toLowerCase() : null;
  // The bookings of a transfer are not named by the call; their ids are not checked here.
  const check = await reversalCheck(client, context, reversalPath(key, input, context), reversalCheckBody(input), entryId ? new Set([entryId]) : null, read);
  const binding = paymentNotesBinding({ action: key, input: canonicalInput(input), closed: check ? closedState(check) : "check_route_missing" });
  const effect: JsonObject = { type: "reversal_closed_periods", check_route: check !== null, ...(check ? closedEffect(check) : {}) };
  // F-28: no check route — the reversal as before; a receipt of the call is named as not stored.
  if (receiptNotStored(input, check !== null)) return { effect: { ...effect, receipt_stored: false }, safe_summary: RECEIPT_NOT_STORED, binding };
  if (check === null) return { effect, binding };
  CONFIRMED_CLOSED_PLANS.set(input, check.plan_ids);
  if (receiptNotKept(input, check)) return { effect: { ...effect, receipt_stored: false }, safe_summary: RECEIPT_NOT_KEPT, binding };
  if (check.periods.length === 0) return { effect, binding };
  let what: string;
  let operationSentence: string;
  if (entryId !== null) {
    const entry = entryFacts(await readEntry(client, context, entryId), context);
    effect.entry = entry as unknown as JsonValue;
    what = `Storno der Buchung ${entryWords(entry)}.`;
    operationSentence = `Vorgang: Storno an Buchung ${entryWords(entry)}; Einzelheiten in effects.`;
  } else {
    const transfer = str(input, "transfer_id").slice(0, 8);
    const noun = key === ACCOUNT_TRANSFER_REVERSAL ? "Kontoübertrag" : "Abteilungsübertrag";
    what = `Storno des ${noun}s ${transfer} mit beiden Buchungen.`;
    operationSentence = `Vorgang: Storno an ${noun} ${transfer} mit beiden Buchungen; Einzelheiten in effects.`;
  }
  const safe_summary = chosenForm(`${closedHint(check, accounts, "reversal")} ${what}`, `${closedShortHint(check, accounts, "reversal")} ${operationSentence}`, context);
  return { effect, safe_summary, binding };
}
/** The fields of the call the binding holds (data and receipt), in a fixed order. */
function canonicalInput(input: JsonObject): JsonValue {
  return { entry_id: orNull(input.entry_id), transfer_id: orNull(input.transfer_id), body: reversalCheckBody(input) };
}
