// Finance Hub, vollständig (2026-09-23): cai.finance.21 bis .39 (.36 Budget
// im Organigramm, budget-organigramm-04; .37 Saison, budget-saison-03; .38
// Buchung im Detail, buchhaltung-13-04; .39 Zeitraum einer Abteilung,
// bereich-als-sicht-04).
//
// K14 bediente nur Jahresplan, Budgetposten und Buchung. Alles andere, was der
// finance-service kann — Pläne je Zeitraum und Abteilung, Geldkonten mit
// Anfangsbestand und Kassenbuch, Storno und Beleg, Kassenberichte,
// Überträge zwischen Abteilungen, Ergebnis und Beschlüsse, Verfahrens-
// dokumentation, Prüfexport, Event-Auswertung und Investitionsplaner — war
// über die OAuth-Anmeldung nicht erreichbar. Weil diese Anmeldung der
// Standardweg des CLI ist, fehlte damit der größte Teil des Bereichs.
//
// Bauform: je Fachbereich EINE Aktion mit Teiloperationen, wie die Event-
// Aktionen. Jede Operation ist ein Tabelleneintrag; die Sicherheitsbausteine
// sind dieselben wie in K14:
// - Vereins- und Abteilungsabgleich der Eingabe (ToolSet) und der Antwort
//   (assertTenant);
// - Vorprüfung der Herkunft, wo der Pfad nur eine nackte Kennung trägt
//   (assertHerkunft) — der Dienst prüft die Rechte des Menschen, nicht den
//   gewählten Verein;
// - Bestätigung für kritische Schreibvorgänge (Abschluss, Übernahme,
//   Storno, Freigabe eines Kassenberichts, Prüfexport, Löschen);
// - Datenschutzfilter der Antwort (redactFinanceValue).
//
// Rümpfe von Anlegen und Ändern laufen als `data` durch und werden vom
// Dienst geprüft (pydantic). Doppelt geprüft hätte hier nur zwei Stellen
// geschaffen, die auseinanderlaufen; die Felder, die über Verein und
// Abteilung entscheiden, sieht der Abgleich des ToolSets trotzdem.
import type { ComvenioApiClient, ComvenioHttpMethod } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type OAuthScope, type RequestContext } from "@comvenio/connector-contracts";
import type { ActionRisk, PermissionPolicy } from "@comvenio/tool-catalog";
import { createHash } from "node:crypto";
import { z } from "zod";

import { fieldNotSavedError } from "../../field-not-saved.ts";
import { ANSWER_WITHHELD, addK14Handler, assertHerkunft, assertTenant, request, sendKeepingKey } from "./handlers.ts";
import {
  bodyOf, DOCUMENT_GROUP_NOTE_FIELDS, DOCUMENT_GROUP_REVERSE_FIELDS, DOCUMENT_GROUP_SHAPES, reversalBody, reversalInputCheck, entryAnswer, groupAnswer, MAX_CLOSED_PERIODS, noteBody, noteRefusedAfterPreview, paymentNotesCheck, PAYMENT_DATE_NOTE_FIELDS,
  PAYMENT_DATE_SHAPES, PREFLIGHT, verifyGroupShow,
} from "./payment-notes.ts";
import {
  AUDIT_EVENTS_KEEPS, AUDIT_SETTINGS, AUDIT_SUMMARY_KEEPS, auditCodeCheck, auditCreateBody, auditCreateCheck, auditCreateRefused, auditEventsAnswer, auditLinkClosed,
  auditLinkIssued, auditLinkRow, auditSettingsCheck, DETAIL_HELD_BACK_NOTE, FOUR_EYES_NOTE, FOUR_EYES_OFF, LINK_CODE_GONE_NOTE, LINK_CODE_NOTE,
  LINK_MAIL_FAILED_NOTE, LINK_MAIL_NOT_CONFIGURED_NOTE,
} from "./audit-link.ts";
import { claimAnswer, claimApproveBody, claimApproveCheck, claimMaybePaid, claimScanAnswer, claimSettleBody, SETTLEMENT_METHODS, receiptAnswer, receiptRead } from "./expense-claims.ts";
import { accountTransferShow, periodDefaults, readTaxProfileMarked, recalculationTokens, transferAccounts, transferCheck, transferDateDefault, unplannedCheck } from "./preview.ts";
import {
  OPENING_CORRECTION_EVIDENCE, OPENING_CORRECTION_POSITION, OPENING_CORRECTION_PREVIEW, OPENING_CORRECTIONS,
  openingCorrectionBody, openingCorrectionKey, openingCorrectionPath,
} from "./opening-correction.ts";
import { redactFinanceValue } from "./privacy.ts";
import { conflictSaying } from "../../refusal-notes.ts";
import type { K14ActionDefinition, K14ActionId, K14ActionSchemaContract, K14BackendRoute, K14ExecutionGate, K14OperationDefinition } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };

// ── Bausteine der Definition (wie definitions.ts, ohne dessen Import: der
//    Kreis definitions → hub → definitions bliebe sonst stehen) ─────────────
const FINANCE_PERMISSIONS = ["manage_finances", "manage_club_settings"] as const;
// buchhaltung-16-01: view_finances reads (tax auditor, tax advisor) and never
// writes, except the registration of its own device (own_device) — the finance-service decides the same by the kind of request.
const READ_PERMISSIONS = [...FINANCE_PERMISSIONS, "view_finances"] as const;
function policy(op: Pick<Op, "risk" | "access" | "clubWide">): PermissionPolicy {
  // Law, not data of the club: the sign-in suffices (steuerprofil v1 § 2). A read that needs
  // „Finanzen verwalten“ (steuerprofil v2.5 § H.1) takes the rights of a write. The own device
  // is the one write of a reader: without it no finance command of an encrypted club opens.
  const any_of = op.access === "signed_in" ? [] : op.access === "manage" || (op.risk !== "read" && op.access !== "own_device") ? [...FINANCE_PERMISSIONS] : [...READ_PERMISSIONS];
  return { all_of: [], any_of, owner_or_self_allowed: false, department_scope: op.clubWide ? "forbidden" : "optional", backend_audit_refs: ["k14:finance-hub"] };
}
function route(method: ComvenioHttpMethod, path: string, purpose?: K14BackendRoute["purpose"]): K14BackendRoute {
  return { method, service: "finance", normalized_path_template: path, purpose: purpose ?? (method === "GET" ? "read" : "mutation") };
}

// ── Schema-Bausteine ─────────────────────────────────────────────────────
const uuid = z.string().uuid();
const confirmation = z.object({ preview_id: uuid, confirmation_token: z.string().min(32).max(512) }).strict();
const base = { club_id: uuid, department_id: uuid.nullable().optional(), confirmation: confirmation.optional() } as const;
const year = z.number().int().min(1900).max(2200);
const data = z.record(z.string(), z.json());
// steuerprofil v1 § 3, § 4. Every field is named, null included: both PUT routes replace the
// whole statement, so an omitted field would clear a stored value without a word.
const vatFields = {
  vat_treatment: z.enum(["NOT_TAXABLE", "EXEMPT", "TAXABLE"]).nullable(),
  vat_rate_bp: z.number().int().min(0).max(10_000).nullable(),
} as const;
// buchhaltung-10-01/-04: what a budget position can be linked to.
// EVENT_SERIES (buchhaltung-10 TD-10-28): a year without its own date hangs at the series.
const linkTarget = z.enum(["EVENT", "EVENT_SERIES", "BOOKING_OBJECT", "ROOM", "BUILDING"]);
// buchhaltung-10-05: the kinds of the analysis over the years.
const analysisKind = z.enum(["EVENT", "BOOKING_OBJECT", "ROOM", "BUILDING", "DEPARTMENT"]);

// Datenhoheit Stufe 2: a P-256 point (65 bytes) and the club secret as b64u.
const deviceLabel = z.string().trim().min(1).max(120);
const publicKey = z.string().regex(/^[A-Za-z0-9_-]{87}$/u, "Erwartet wird ein P-256-Schlüssel (65 Bytes, base64url).");
const clubSecret = z.string().regex(/^[A-Za-z0-9_-]{40,4096}$/u, "Erwartet wird das Vereinsgeheimnis als base64url.");
// finance-key-grant-cli v1 § 2: a device grant is the club secret sealed for the target device
// (0x02 ‖ eph_pk ‖ nonce ‖ ct‖tag) as b64u; the service takes at most 4096 bytes.
const wrappedGrant = z.string().regex(/^[A-Za-z0-9_-]{1,4096}$/u, "Erwartet wird der versiegelte Zugang als base64url (höchstens 4096 Zeichen).");
const deviceFields = ["id", "user_id", "kind", "label", "public_key", "created_at"] as const;
const grantFields = ["id", "kind", "user_id", "device_id", "created_at"] as const;
function pick(value: JsonValue, fields: readonly string[]): JsonValue {
  const row = value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.fromEntries(fields.filter((key) => row[key] !== undefined).map((key) => [key, row[key]!]));
}
// waiting_devices (§ 2): of the access list only the devices that wait for a grant — no grants,
// no recovery, no device that already has access.
function waitingDevicesAnswer(value: JsonValue): JsonValue {
  const row = value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
  return { waiting_devices: (Array.isArray(row.waiting_devices) ? row.waiting_devices : []).map((device) => pick(device, deviceFields)) };
}
// grant_add (§ 2): the answer of the service without `wrapped` — a positive list, so a service
// that echoed the sealed grant would not pass it on either.
function grantAnswer(value: JsonValue): JsonValue { return pick(value, grantFields); }
// The unlock answer passes only the time and the count of waiting jobs.
function unlockAnswer(value: JsonValue): JsonValue {
  const row = value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    unlocked_until: typeof row.unlocked_until === "string" ? row.unlocked_until : null,
    deferred_pending: typeof row.deferred_pending === "number" ? row.deferred_pending : 0,
  };
}

type Risk = "read" | "write" | "critical";
interface Op {
  /** Name der Teiloperation. */
  op: string;
  method: ComvenioHttpMethod;
  /** Pfadvorlage für den Routenvertrag. */
  template: string;
  path: (input: JsonObject) => string;
  risk: Risk;
  shape: z.ZodRawShape;
  body?: (input: JsonObject, context: RequestContext) => JsonValue;
  query?: (input: JsonObject, context?: RequestContext) => Record<string, string>;
  /**
   * Who may call it: a finance right (default: view_finances reads too), anyone signed in (no
   * club right, no finance scope), only „Finanzen verwalten“ (manage_finances,
   * manage_club_settings), also for a read, or for a write on the own device also view_finances
   * (decision 2026-12-26, B-2026-12-22-28-386).
   */
  access?: "signed_in" | "manage" | "own_device";
  /** Belongs to the club, never to a department: no department_id in the input, hidden in a department context. */
  clubWide?: true;
  /** Routes read before the call outside the handler (the preview), named in the route contract. */
  reads?: string | readonly string[];
  /** A POST of the service's own preview, which writes nothing (steuerprofil v2 § 3.6), named in the route contract. */
  previews?: string;
  /** Vorprüfung der Herkunft vor dem eigentlichen Aufruf. */
  preflight?: { template: string; check: (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => Promise<void> };
  /** Antwort ist eine Datei (Prüfexport). */
  binary?: boolean;
  /** Antworten, die von Natur aus mehrere Abteilungen tragen. */
  multiDepartment?: boolean;
  /** Prüfung der Eingabe vor jedem Aufruf — als Satz statt als 422 des Dienstes. */
  check?: (input: JsonObject, context: RequestContext) => void;
  /** Ergänzt Standardwerte der Eingabe vor Vorprüfung und Pfad (04 DC-5). */
  prepare?: (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => Promise<void>;
  /**
   * Once the request was sent and not refused with a 4xx, the idempotency key keeps the write:
   * every later failure (unreadable answer, another club, a refused shape) yields the
   * content-free marker instead of an error that would free the key for a second write.
   */
  keepsKeyAfterSend?: true;
  /** Follow no redirect: a 3xx after a sent write is an unknown outcome, never a second request. */
  noRedirect?: true;
  /** The mark of a conditional write, sent as If-Match (steuerprofil v2 § 3.4); throws before sending without one. */
  ifMatch?: (input: JsonObject, context: RequestContext) => string;
  /** The key of a write the service keeps by itself, sent as Idempotency-Key (finance-opening-correction v1 § 2). */
  idempotencyKey?: (input: JsonObject, context: RequestContext) => string;
  /** Single keys of the answer the privacy filter would drop for a word in their name. */
  keeps?: readonly string[];
  /** Formt die Antwort nach dem Vereinsabgleich (Positivliste statt Durchreichen). */
  map?: (value: JsonValue, input: JsonObject, context: RequestContext) => JsonValue;
  /** The raw answer checked before it leaves: against further reads (the account of a payment group, § 4.1) or against what was sent (settings). */
  verify?: (value: JsonValue, input: JsonObject, context: RequestContext, client: ComvenioApiClient) => Promise<void>;
  /** The answer must be the record itself: an empty answer of a DELETE is no success either. */
  answerRequired?: true;
  /** A read whose route an older service lacks: its 404 after the preflight is this answer (v1.3 § 3). */
  onNotFound?: (input: JsonObject) => JsonValue;
  /**
   * Sees a refusal of the sent write before it is thrown (finanz-fluss v1.5 § 6 no. 3: attaches the
   * sentence), with the coded object of the answer or null.
   */
  onRefusal?: (cause: unknown, coded: JsonValue | null) => void;
}

/** finanz-fluss v1.5 § 6 no. 4: explained_deviations[] without reason; every other field unchanged. */
function withoutDeviationReasons(value: JsonValue): JsonValue {
  if (value === null || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.explained_deviations)) return value;
  return {
    ...value,
    explained_deviations: value.explained_deviations.map((row) => {
      if (row === null || typeof row !== "object" || Array.isArray(row)) return row;
      const { reason: _reason, ...rest } = row;
      return rest;
    }),
  };
}
function str(input: JsonObject, key: string): string { const value = input[key]; if (typeof value !== "string") throw new Error(`${key} fehlt.`); return value; }
function int(input: JsonObject, key: string): number { const value = input[key]; if (typeof value !== "number" || !Number.isInteger(value)) throw new Error(`${key} fehlt.`); return value; }
function payload(input: JsonObject): JsonValue { return (input.data ?? {}) as JsonValue; }
/**
 * The settings answer names every field the service knows; a field it does not know is dropped
 * without a word (an older version behind a newer connector). A sent field missing in the answer
 * was not taken over: FIELD_NOT_SAVED instead of "completed". Only presence is checked.
 */
function settingsTaken(sent: (input: JsonObject) => JsonObject): NonNullable<Op["verify"]> {
  return async (value, input, context) => {
    const answer = value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
    const missing = Object.keys(sent(input)).filter((field) => !Object.hasOwn(answer, field));
    if (missing.length > 0) throw fieldNotSavedError(context, missing);
  };
}
function optional(input: JsonObject, keys: string[]): Record<string, string> {
  return Object.fromEntries(keys.flatMap((key) => (input[key] === undefined || input[key] === null ? [] : [[key, String(input[key])]])));
}

const club = (input: JsonObject) => `/clubs/${str(input, "club_id")}`;
const byId = (input: JsonObject) => `${club(input)}/finance-plans/by-id/${str(input, "plan_id")}`;
const BY_ID = "/clubs/{club_id}/finance-plans/by-id/{plan_id}";
const AUDIT_ASSIGNMENTS = "/clubs/{club_id}/finance/audit-assignments";
const auditAssignments = (input: JsonObject) => `${club(input)}/finance/audit-assignments`;
// finance-audit-assignment v1.3 § 1.6: the candidates of a plan (also read by the preview of create).
const AUDIT_PLAN = "/clubs/{club_id}/finance-plans/by-id/{finance_plan_id}";
const auditCandidates = (input: JsonObject) => `${club(input)}/finance-plans/by-id/${str(input, "finance_plan_id")}/audit-candidates`;
// finance-audit-assignment v1 § 3: has_finance_right true means the person holds a finance right
// besides (club-wide or at a department), so the assignment does not limit them. The answer says
// it in words, because the bare flag reads like "this person may see everything anyway".
const FINANCE_RIGHT_NOTE = "Die Person hat daneben ein Finanzrecht. Die Zuweisung begrenzt sie nicht: Sie sieht weiter, was dieses Recht ihr erlaubt.";
function auditAssignmentRow(value: JsonValue): JsonValue {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  return value.has_finance_right === true ? { ...value, finance_right_note: FINANCE_RIGHT_NOTE } : value;
}
// v1.3 § 1.6: only user_id, member_id, independent and the reason; the service names no roles.
function auditCandidatesAnswer(value: JsonValue): JsonValue {
  if (!Array.isArray(value)) return value;
  return value.map((row) => {
    if (row === null || typeof row !== "object" || Array.isArray(row)) return row;
    const reason = row.not_independent_reason ?? row.reason ?? null;
    return { user_id: row.user_id ?? null, member_id: row.member_id ?? null, independent: row.independent ?? null, not_independent_reason: reason };
  });
}
// finance-audit-assignment v2 § 8.2: which answer carries the code or the e-mail (audit-link.ts).
const auditAnswer = (shape: (value: JsonValue, context: RequestContext) => JsonValue) => (value: JsonValue, _input: JsonObject, context: RequestContext): JsonValue =>
  Array.isArray(value) ? value.map((row) => auditAssignmentRow(shape(row, context))) : auditAssignmentRow(shape(value, context));
const AUDIT_ASSIGNMENT_ID = `${AUDIT_ASSIGNMENTS}/{assignment_id}`;
const auditAssignmentPath = (input: JsonObject) => `${auditAssignments(input)}/${str(input, "assignment_id")}`;
/** A list of words as the service reads it: one parameter, separated by commas. */
const kindsQuery = (input: JsonObject): Record<string, string> => (Array.isArray(input.kinds) ? { kinds: input.kinds.join(",") } : {});
const SHORTFALLS = "/clubs/{club_id}/finance/cash-shortfalls";
const shortfalls = (input: JsonObject) => `${club(input)}/finance/cash-shortfalls`;
// A real calendar day: 2026-02-31 never reaches the service (Gegenlesen c2f5d308, 12).
function realDay(text: string): boolean {
  const [y, m, d] = text.slice(0, 10).split("-").map(Number);
  const day = new Date(Date.UTC(y!, m! - 1, d!));
  return day.getUTCFullYear() === y && day.getUTCMonth() === m! - 1 && day.getUTCDate() === d;
}
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "als YYYY-MM-DD").refine(realDay, "kein Kalendertag");
// A moment as the service reads it (ISO 8601 with time; declared here, ACTIONS is built on load).
const recordedAt = z.string().regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/u, "als ISO-Zeitpunkt, z. B. 2026-12-31T23:59:59Z").refine(realDay, "kein Kalendertag");
// ── steuerprofil v2: Klärfälle (v2.4 § C), Erklärungen (v2 § 5), Aufteilungsschlüssel (v2.2 § A) ──
// All three belong to the club as a whole, like the profile. The routes carry only the club in
// the path; a foreign id under the own club answers 404 in the service, so no ownership read
// is needed — except before a PUT, which replaces the whole record (the merge below).
const TAX_CLARIFICATIONS = "/clubs/{club_id}/tax/clarifications";
const TAX_CLARIFICATION = `${TAX_CLARIFICATIONS}/{clarification_id}`;
const taxClarifications = (input: JsonObject) => `${club(input)}/tax/clarifications`;
const taxClarification = (input: JsonObject) => `${taxClarifications(input)}/${str(input, "clarification_id")}`;
const TAX_DECLARATIONS = "/clubs/{club_id}/tax/declarations";
const TAX_DECLARATION = `${TAX_DECLARATIONS}/{declaration_id}`;
const taxDeclarations = (input: JsonObject) => `${club(input)}/tax/declarations`;
const taxDeclaration = (input: JsonObject) => `${taxDeclarations(input)}/${str(input, "declaration_id")}`;
const TAX_KEYS = "/clubs/{club_id}/tax/input-tax-keys";
const TAX_KEY = `${TAX_KEYS}/{key_id}`;
const taxKeys = (input: JsonObject) => `${club(input)}/tax/input-tax-keys`;
const taxKey = (input: JsonObject) => `${taxKeys(input)}/${str(input, "key_id")}`;
// The persons who resolved, changed or finalized stay in the service (like approved_by).
const TAX_PERSON_KEYS: ReadonlySet<string> = new Set(["by", "resolved_by", "finalized_by"]);
function withoutTaxPersons(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(withoutTaxPersons);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !TAX_PERSON_KEYS.has(key)).map(([key, entry]) => [key, withoutTaxPersons(entry)]));
}
// The file number of a declaration leaves the connector only shortened, like the tax number.
function taxDeclarationAnswer(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(taxDeclarationAnswer);
  if (value === null || typeof value !== "object") return value;
  const row = withoutTaxPersons(value) as JsonObject;
  return row.authority_reference === undefined ? row : { ...row, authority_reference: maskTaxId(row.authority_reference) };
}
// The enumerations stay open in the input: the service answers an unknown value with its own code
// (clarification_status_invalid, tax_declaration_kind_invalid, input_tax_key_method_invalid).
const enumWord = z.string().regex(/^[A-Z][A-Z0-9_]{0,59}$/u, "in Großbuchstaben, z. B. RESOLVED_EXTERNALLY");
const clarificationPeriod = z.string().regex(/^\d{4}(?:-\d{2})?$/u, "als YYYY oder YYYY-MM");
const noteText = z.string().max(2000);
const declarationFields = ["kind", "effective_from", "effective_until", "declared_on", "received_by_office_on", "revokes_id", "ordered_period", "ground", "activity_scope", "confirmed_effective", "document_file_id", "authority_reference", "note"] as const;
// The fields that only make sense for one kind: a changed kind does not carry them over (v2 § 5).
const declarationKindBound: readonly string[] = ["revokes_id", "ordered_period", "ground"];
const declarationShape: z.ZodRawShape = {
  kind: enumWord, effective_from: calendarDate, effective_until: calendarDate.nullable().optional(), declared_on: calendarDate.nullable().optional(),
  received_by_office_on: calendarDate.nullable().optional(), revokes_id: z.string().uuid().nullable().optional(), ordered_period: enumWord.nullable().optional(),
  ground: enumWord.nullable().optional(), activity_scope: z.string().max(500).nullable().optional(), confirmed_effective: z.boolean().optional(),
  document_file_id: z.string().uuid().nullable().optional(), authority_reference: z.string().max(200).nullable().optional(), note: z.string().max(500).nullable().optional(),
};
const declarationUpdateShape: z.ZodRawShape = { declaration_id: z.string().uuid(), ...Object.fromEntries(Object.entries(declarationShape).map(([name, schema]) => [name, (schema as z.ZodType).optional()])) };
function taxNotWritten(context: RequestContext, what: string): Error {
  return conflictSaying(context, `${what} ließ sich vor dem Schreiben nicht lesen; es wurde nichts geschrieben. Bitte erneut versuchen.`, true);
}
// PUT replaces the whole declaration: before it goes out, what the caller did not name is taken
// over from the stored one (null clears on purpose), so no value is lost without a word.
const declarationOwn = {
  template: TAX_DECLARATION,
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    const stored = assertHerkunft(await request(client, context, "GET", taxDeclaration(input)), context, "Erklärung");
    if (typeof stored.kind !== "string" || typeof stored.effective_from !== "string") throw taxNotWritten(context, "Die gespeicherte Erklärung");
    const kindChanged = typeof input.kind === "string" && input.kind !== stored.kind;
    for (const field of declarationFields) {
      if (input[field] !== undefined) continue;
      if (kindChanged && declarationKindBound.includes(field)) { input[field] = null; continue; }
      if (stored[field] !== undefined) input[field] = stored[field]!;
    }
  },
};
const keyFields = ["year", "name", "method", "share_bp", "provisional", "area_total_m2", "area_deductible_m2", "reason", "object_id"] as const;
const keyArea = z.union([z.number(), z.string().regex(/^-?\d{1,12}(?:\.\d{1,6})?$/u, "als Zahl mit höchstens zwei Nachkommastellen")]).nullable().optional();
const keyShape: z.ZodRawShape = {
  year: z.number().int(), name: z.string().min(1).max(200), method: enumWord, share_bp: z.number().int().nullable().optional(), provisional: z.boolean().optional(),
  area_total_m2: keyArea, area_deductible_m2: keyArea, reason: z.string().max(500).nullable().optional(), object_id: z.string().uuid().nullable().optional(),
};
const keyUpdateShape: z.ZodRawShape = { key_id: z.string().uuid(), ...Object.fromEntries(Object.entries(keyShape).map(([name, schema]) => [name, (schema as z.ZodType).optional()])) };
// The same for a key (v2.2 § A): the derived share of FLOOR_AREA is not sent (the service derives
// it from the areas), the areas only with FLOOR_AREA — a changed method must not drag the old ones along.
const keyOwn = {
  template: TAX_KEY,
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    const stored = await request(client, context, "GET", taxKey(input));
    if (stored === null || typeof stored !== "object" || Array.isArray(stored) || stored.id !== input.key_id || typeof stored.method !== "string") throw taxNotWritten(context, "Der gespeicherte Schlüssel");
    const method = typeof input.method === "string" ? input.method : stored.method;
    for (const field of keyFields) {
      if (input[field] !== undefined) continue;
      if (field === "share_bp" && method === "FLOOR_AREA") continue;
      if ((field === "area_total_m2" || field === "area_deductible_m2") && method !== "FLOOR_AREA") continue;
      if (stored[field] !== undefined) input[field] = stored[field]!;
    }
  },
};
// A cash shortfall case (and its versions with before/after) without the persons who resolved
// or changed it: like approved_by and closed_by, the figure does not need them. The responsible
// person stays — assigning it is what shortfall_assign does.
function shortfallView(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(shortfallView);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "resolved_by" && key !== "by").map(([key, entry]) => [key, shortfallView(entry)])) as JsonValue;
}
// The answer belongs to the case asked for: a case row carries its id, a version row its case_id.
// Versions carry no club_id, so this is the only check against the history of another case
// (Gegenlesen c2f5d308, 9).
function shortfallOf(key: "id" | "case_id") {
  return (value: JsonValue, input: JsonObject, context: RequestContext): JsonValue => {
    // One case answers as exactly that case; versions as a list of rows of that case (an empty
    // list is no history of another case). Gegenlesen c2f5d308 round 2, 6.
    if (key === "id" && (value === null || typeof value !== "object" || Array.isArray(value)))
      throw createConnectorError({ code: "TENANT_MISMATCH", message: "Fehlbetragsfall: Die Antwort gehört nicht zu diesem Fall.", request_id: context.request_id, retryable: false });
    const rows = Array.isArray(value) ? value : [value];
    const asked = str(input, "case_id");
    if (rows.some((row) => row === null || typeof row !== "object" || Array.isArray(row) || row[key] !== asked))
      throw createConnectorError({ code: "TENANT_MISMATCH", message: "Fehlbetragsfall: Die Antwort gehört nicht zu diesem Fall.", request_id: context.request_id, retryable: false });
    return shortfallView(value);
  };
}

// Liest eine Ressource und belegt ihre Vereinszugehörigkeit.
const own = (template: string, path: (input: JsonObject) => string, was: string) => ({
  template,
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    assertHerkunft(await request(client, context, "GET", path(input)), context, was);
  },
});
// Eine Kennung muss in einer vereinseigenen Liste stehen — für Ressourcen, die
// keine eigene Leseroute haben (Posten, Finanzierung, Cashflow, Geldkonto).
const listed = (template: string, list: (input: JsonObject) => string, idKey: string, was: string, owner?: (input: JsonObject) => string, query?: Record<string, string>) => ({
  template,
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    if (owner) assertHerkunft(investmentPlanRecord(await request(client, context, "GET", owner(input))), context, `${was} (Plan)`);
    const rows = await request(client, context, "GET", list(input), query ? { query } : {});
    const items = Array.isArray(rows) ? rows : [];
    const id = str(input, idKey);
    const row = items.find((entry) => entry !== null && typeof entry === "object" && !Array.isArray(entry) && entry.id === id);
    if (!row) throw createConnectorError({ code: "TENANT_MISMATCH", message: `${was}: Die Kennung gehört nicht zu diesem Verein.`, request_id: context.request_id, retryable: false });
    assertTenant(row as JsonValue, context);
  },
});

const entryOwn = own("/entries/{entry_id}", (i) => `/entries/${str(i, "entry_id")}`, "Buchung");
const claimOwn = own("/expense-claims/{claim_id}", (i) => `/expense-claims/${str(i, "claim_id")}`, "Auslage");
const positionOwn = own("/positions/{position_id}", (i) => `/positions/${str(i, "position_id")}`, "Position");
const reportOwn = own("/reports/cash/{report_id}", (i) => `/reports/cash/${str(i, "report_id")}`, "Kassenbericht");
// belegerfassung-01/-03: a receipt of the club's inbox.
const scanOwn = own("/receipt-scans/{scan_id}", (i) => `/receipt-scans/${str(i, "scan_id")}`, "Eingangsbeleg");
// The target too: the service moves the file into the target plan before it
// compares the clubs — a foreign target would leave the receipt bound there.
const scanAnd = (ziel: ReturnType<typeof own>, key: string) => ({
  template: "/receipt-scans/{scan_id}",
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    await scanOwn.check(input, context, client);
    const data = input.data;
    const id = data !== null && typeof data === "object" && !Array.isArray(data) ? (data as JsonObject)[key] : undefined;
    if (typeof id === "string") await ziel.check({ ...input, [key]: id }, context, client);
  },
});
// GET /investment-plans/{id} answers the dashboard view {plan, items, …};
// the club is on `plan`, not on the top level.
function investmentPlanRecord(value: JsonValue): JsonValue {
  return value !== null && typeof value === "object" && !Array.isArray(value) && value.plan !== undefined ? value.plan : value;
}
const investmentOwn = {
  template: "/investment-plans/{investment_plan_id}",
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    assertHerkunft(investmentPlanRecord(await request(client, context, "GET", `/investment-plans/${str(input, "investment_plan_id")}`)), context, "Investitionsplan");
  },
};
// finanz-fluss v1.2: a target of a project link must stand in the lists of a project of the
// club — item or funding source (Gegenlesen 1b519f34, 2). The service refuses foreign targets
// too; the connector checks before it writes.
// Type and id together: an item never passes as a funding source (Gegenlesen 81eea5c8, 5).
async function projectTargets(input: JsonObject, context: RequestContext, client: ComvenioApiClient, planId: string): Promise<Set<string>> {
  assertHerkunft(investmentPlanRecord(await request(client, context, "GET", `/investment-plans/${planId}`)), context, "Investitionsplan");
  const ids = new Set<string>();
  for (const [part, type] of [["items", "INVESTMENT_ITEM"], ["funding-sources", "FUNDING_SOURCE"]] as const) {
    const rows = await request(client, context, "GET", `/investment-plans/${planId}/${part}`);
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row !== null && typeof row === "object" && !Array.isArray(row) && typeof row.id === "string") ids.add(`${type}:${row.id}`);
    }
  }
  return ids;
}
function refuseForeignTarget(context: RequestContext): never {
  throw createConnectorError({ code: "TENANT_MISMATCH", message: "Das Ziel gehört zu keinem Vorhaben dieses Vereins.", request_id: context.request_id ?? "", retryable: false });
}
const flowLinkOwn = {
  template: "/positions/{position_id}",
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    await positionOwn.check(input, context, client);
    const ids = await projectTargets(input, context, client, str(input, "investment_plan_id"));
    if (!ids.has(`${str(input, "target_type")}:${str(input, "target_id")}`)) refuseForeignTarget(context);
  },
};
const takeOverOwn = {
  template: "/investment-plans/{investment_plan_id}",
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    const ids = await projectTargets(input, context, client, str(input, "investment_plan_id"));
    const body = input.data !== null && typeof input.data === "object" && !Array.isArray(input.data) ? input.data : {};
    const planId = typeof body.finance_plan_id === "string" ? body.finance_plan_id : "";
    const plan = assertHerkunft(await request(client, context, "GET", `${club(input)}/finance-plans/by-id/${planId}`), context, "Haushalt");
    // v1.2 A2: only into a club plan.
    if (plan.department_id !== null && plan.department_id !== undefined) {
      throw createConnectorError({ code: "VALIDATION_FAILED", message: "take_over_department_plan", request_id: context.request_id ?? "", retryable: false });
    }
    const lines = Array.isArray(body.lines) ? body.lines : [];
    for (const line of lines) {
      const row = line !== null && typeof line === "object" && !Array.isArray(line) ? line : {};
      if (typeof row.target_id !== "string" || !ids.has(`${String(row.target_type)}:${row.target_id}`)) refuseForeignTarget(context);
    }
  },
};
const reassignOwn = {
  template: "/entries/{entry_id}",
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    const entry = assertHerkunft(await request(client, context, "GET", `/entries/${str(input, "entry_id")}`), context, "Buchung");
    // In a department context the entry's own position must stand there too (Gegenlesen 81eea5c8, 2).
    if (context.department_id && typeof entry.budget_position_id === "string") {
      assertHerkunft(await request(client, context, "GET", `/positions/${entry.budget_position_id}`), context, "Position der Buchung");
    }
    await positionOwn.check(input, context, client);
  },
};
// finanz-fluss v1.2 A4 (N1): before the decisions of stage Z4.2 the planned funding is no
// coverage. The existing views keep their figures, but no traffic light leaves the connector.
// The labels come only from the funding summary (all sources, loans included); the feasibility
// counts grants and donations only and loses its status in every answer (Gegenlesen 81eea5c8, 7).
function withoutStatus(value: JsonValue): JsonValue {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  return { ...value, status: null, coverage_basis: "PLAN_ONLY" };
}
function fundingLabels(value: JsonValue): JsonValue {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  const out: JsonObject = { ...value, coverage_basis: "PLAN_ONLY" };
  if (typeof out.total_funding_cents === "number") out.planned_funding_cents = out.total_funding_cents;
  if (typeof out.own_share_cents === "number") out.rest_by_plan_cents = out.own_share_cents;
  return out;
}
function planOnly(view: string, value: JsonValue): JsonValue {
  if (view === "feasibility") return withoutStatus(value);
  if (view === "funding-summary") return fundingLabels(value);
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  return { ...value, ...(value.feasibility !== undefined ? { feasibility: withoutStatus(value.feasibility as JsonValue) } : {}),
    ...(value.funding !== undefined ? { funding: fundingLabels(value.funding as JsonValue) } : {}), coverage_basis: "PLAN_ONLY" };
}

// ── finanz-fluss v1.3 (Z4.2): funding case, decisions, coverage, loan schedule, instalments,
//    liquidity. Every operation is club-wide (B10: department roles see nothing new). ─────────
const asOfShape = { as_of: calendarDate.optional(), as_recorded: recordedAt.optional() } as const;
function objectOf(value: JsonValue | undefined): JsonObject {
  return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function refuseInput(context: RequestContext, message: string, detail?: string): never {
  throw createConnectorError({ code: "VALIDATION_FAILED", message, ...(detail ? { detail } : {}), request_id: context.request_id, retryable: false });
}
function foreignAnswer(context: RequestContext, was: string): never {
  throw createConnectorError({ code: "TENANT_MISMATCH", message: `${was}: Die Antwort gehört nicht zur angefragten Kennung.`, request_id: context.request_id, retryable: false });
}
// A person id is no figure: the checker of the conditions and the author of a version leave
// the connector like created_by does (privacy.ts).
function withoutPersons(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(withoutPersons);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "checked_by" && key !== "by").map(([key, entry]) => [key, withoutPersons(entry)])) as JsonValue;
}
// B10 with Art. 5 (1) c GDPR (Gegenlesen 704caf8d..51b24773, 11): a figure needs no title of a
// source or item (a title can name a donor or lender), no free text about the capital and no
// label built from a title. They leave only with include_texts: true; the ids stay.
const textsWanted = (input: JsonObject) => input.include_texts === true;
const includeTexts = { include_texts: z.boolean().optional() } as const;
function withoutTitle(row: JsonValue): JsonValue {
  const { title: _title, ...rest } = objectOf(row);
  return rest;
}
// B3 with § 367 (1) BGB (Gegenlesen 704caf8d..51b24773, 18): crediting a repayment first to the
// claim and then to its interest is how the service displays it, not what a payment discharges.
export const REPAYMENT_APPLICATION_NOTE = "Anzeigeregel: Zahlungen werden hier zuerst auf die Rückforderung und danach auf die Zinsen angerechnet. Das ist nicht verbindlich — welche Forderung eine Zahlung tilgt, richtet sich nach Bescheid oder Vereinbarung.";
function withApplicationNote(row: JsonValue): JsonValue {
  const value = objectOf(row);
  return typeof value.repayment_interest_cents === "number" && value.repayment_interest_cents > 0 ? { ...value, repayment_application_note: REPAYMENT_APPLICATION_NOTE } : row;
}
// The answer of a project read belongs to the project asked for (Gegenlesen 704caf8d..51b24773, 8).
function ofProject(value: JsonValue, input: JsonObject, context: RequestContext, was: string): JsonObject {
  const answer = objectOf(value);
  if (answer.investment_plan_id !== str(input, "investment_plan_id")) foreignAnswer(context, was);
  return answer;
}
// B2: a traffic light leaves the connector only from the new coverage, only from `secured`, and
// only together with status_caveats. computed_status never leaves; `expected` is a figure only.
// Without the confirmed capital (CAPITAL_UNCONFIRMED) there is no light at all (B9).
export function coverageView(value: JsonValue, input: JsonObject, context: RequestContext): JsonValue {
  const answer = ofProject(value, input, context, "Deckung");
  const caveats = Array.isArray(answer.status_caveats) ? answer.status_caveats : null;
  const unconfirmed = caveats === null || caveats.includes("CAPITAL_UNCONFIRMED");
  const side = (key: "expected" | "secured"): JsonValue | undefined => {
    if (answer[key] === undefined || answer[key] === null) return answer[key];
    const { computed_status: _computed, status, ...rest } = objectOf(answer[key]);
    return key === "expected" ? rest : { ...rest, status: unconfirmed || status === undefined ? null : status };
  };
  const texts = textsWanted(input);
  const rows = (key: "items" | "sources"): JsonValue | undefined => (Array.isArray(answer[key])
    ? (answer[key] as JsonValue[]).map((row) => withApplicationNote(texts ? row : withoutTitle(row)))
    : answer[key]);
  const capital = answer.equity_capital === undefined || answer.equity_capital === null || texts ? answer.equity_capital : (() => {
    const { origin: _origin, binding: _binding, ...rest } = objectOf(answer.equity_capital);
    return rest;
  })();
  return {
    ...answer, ...(answer.items !== undefined ? { items: rows("items")! } : {}), ...(answer.sources !== undefined ? { sources: rows("sources")! } : {}),
    ...(capital !== undefined ? { equity_capital: capital } : {}),
    expected: side("expected") ?? null, secured: side("secured") ?? null, status_caveats: caveats ?? [], coverage_basis: "DECISIONS",
    ...(texts ? {} : { texts_omitted: true }),
  };
}
// The labels of these kinds are fixed words of the service; every other label is the title of an
// item or a source.
const FIXED_LABEL_KINDS = new Set(["BOOKED_UNPAID", "LOAN_INSTALMENT", "LOAN_INSTALMENTS_DUE"]);
function flowsWithoutTitles(flows: JsonValue | undefined): JsonValue | undefined {
  if (!Array.isArray(flows)) return flows;
  return flows.map((flow) => {
    const row = objectOf(flow);
    if (typeof row.kind === "string" && FIXED_LABEL_KINDS.has(row.kind)) return row;
    const { label: _label, ...rest } = row;
    return rest;
  });
}
// Liquidity: `reach` is a light of its own — only with its caveats.
export function liquidityView(value: JsonValue, input: JsonObject, context: RequestContext): JsonValue {
  const answer = ofProject(value, input, context, "Liquidität");
  const texts = textsWanted(input);
  const shown: JsonObject = texts ? answer : {
    ...answer, ...(answer.open_flows !== undefined ? { open_flows: flowsWithoutTitles(answer.open_flows)! } : {}),
    ...(answer.undated !== undefined ? { undated: flowsWithoutTitles(answer.undated)! } : {}), texts_omitted: true,
  };
  if (Array.isArray(answer.status_caveats)) return shown;
  const side = (key: "expected" | "secured"): JsonValue => (answer[key] === undefined || answer[key] === null ? null : { ...objectOf(answer[key]), reach: null });
  return { ...shown, expected: side("expected"), secured: side("secured"), status_caveats: [] };
}
// An old service has none of the new routes (404 after the plan was found): the CLI shows the
// stand of Z4.1 instead of an error (v1.3 § 3, B2 Mischversionen).
const notYet = (what: string) => (input: JsonObject): JsonValue => ({
  available: false,
  ...(typeof input.investment_plan_id === "string" ? { investment_plan_id: input.investment_plan_id } : {}),
  message: `${what} noch nicht verfügbar: Der Finanzdienst kennt Stufe Z4.2 (finanz-fluss v1.3) noch nicht. Die bisherigen Ansichten bleiben PLAN_ONLY ohne Ampel.`,
});
const caseOwn = own("/funding-cases/{case_id}", (i) => `/funding-cases/${str(i, "case_id")}`, "Fördervorgang");
const sourceOfPlan = listed("/investment-plans/{investment_plan_id}/funding-sources", (i) => `/investment-plans/${str(i, "investment_plan_id")}/funding-sources`, "source_id", "Finanzierungsquelle", (i) => `/investment-plans/${str(i, "investment_plan_id")}`);
const itemOfPlan = listed("/investment-plans/{investment_plan_id}/items", (i) => `/investment-plans/${str(i, "investment_plan_id")}/items`, "item_id", "Investitionsposten", (i) => `/investment-plans/${str(i, "investment_plan_id")}`);
const loanOfPlan = listed("/investment-plans/{investment_plan_id}/loan-details", (i) => `/investment-plans/${str(i, "investment_plan_id")}/loan-details`, "detail_id", "Darlehen", (i) => `/investment-plans/${str(i, "investment_plan_id")}`);
// The answer of one case or of a schedule belongs to the id asked for.
const answerOf = (key: string, inputKey: string, was: string) => (value: JsonValue, input: JsonObject, context: RequestContext): JsonValue => {
  if (objectOf(value)[key] !== str(input, inputKey)) foreignAnswer(context, was);
  return withoutPersons(value);
};
// A booked instalment is the one asked for only with its loan and its number
// (Gegenlesen 704caf8d..51b24773, 8).
const instalmentOf = (value: JsonValue, input: JsonObject, context: RequestContext): JsonValue => {
  const answer = objectOf(value);
  if (answer.loan_detail_id !== str(input, "detail_id") || answer.no !== int(input, "no")) foreignAnswer(context, "Rate");
  return withoutPersons(value);
};
const decisionOf = (value: JsonValue, input: JsonObject, context: RequestContext): JsonValue => withApplicationNote(answerOf("funding_case_id", "case_id", "Bescheid")(value, input, context));
const decisionsOf = (value: JsonValue, input: JsonObject, context: RequestContext): JsonValue => {
  if (!Array.isArray(value) || value.some((row) => objectOf(row).funding_case_id !== str(input, "case_id"))) foreignAnswer(context, "Bescheide");
  return (withoutPersons(value) as JsonValue[]).map(withApplicationNote);
};
// v1.3 B9 with the service: a confirmation of the capital counts only with the confirmed amount;
// without it the service drops the answer silently. The connector says so before sending.
function capitalCheck(input: JsonObject, context: RequestContext): void {
  const body = objectOf(input.data);
  const answered = body.available_capital_contains_project_inflows !== undefined && body.available_capital_contains_project_inflows !== null;
  if (answered && typeof body.available_capital_confirmed_cents !== "number") {
    refuseInput(context, "update: Die Antwort auf available_capital_contains_project_inflows gilt nur zusammen mit available_capital_confirmed_cents (dem bestätigten Betrag in Cent).", "capital_confirmation_required");
  }
}
// B1, B10: complete with data.final_cost_cents sets the final costs, a club-wide figure, like
// final_cost — never from the context of a department (Gegenlesen 51b24773..1aba4c74, 11).
function completeCheck(input: JsonObject, context: RequestContext): void {
  const finalCost = objectOf(input.data).final_cost_cents;
  if (context.department_id && finalCost !== undefined && finalCost !== null) {
    throw createConnectorError({ code: "TENANT_MISMATCH", message: "complete: Schlusskosten (data.final_cost_cents) gelten für den ganzen Verein — im Abteilungskontext ohne sie fertigmelden oder vereinsweit arbeiten.", request_id: context.request_id, retryable: false });
  }
}
// The decision protects itself against a second recording only with its own key (B5).
function decisionCheck(input: JsonObject, context: RequestContext): void {
  const key = objectOf(input.data).idempotency_key;
  if (typeof key !== "string" || key.length < 1 || key.length > 100) {
    refuseInput(context, "decision_create: data.idempotency_key (1 bis 100 Zeichen) angeben — er schützt den Bescheid vor doppelter Erfassung.");
  }
}
// B7: book (amounts, booking_date, payment_date, exactly one of receipt or reason) or assign
// (existing_entry_ids with payment_date and confirm_payment_date only).
const BOOK_ONLY = ["interest_cents", "principal_cents", "booking_date", "money_account_id", "receipt_file_id", "receipt_exemption_reason"] as const;
function instalmentCheck(input: JsonObject, context: RequestContext): void {
  const body = objectOf(input.data);
  if (body.existing_entry_ids !== undefined && body.existing_entry_ids !== null) {
    const ids = body.existing_entry_ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 2 || ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length) {
      refuseInput(context, "instalment_book: existing_entry_ids nennt eine oder zwei verschiedene Buchungen.", "instalment_entries_invalid");
    }
    if (BOOK_ONLY.some((key) => body[key] !== undefined && body[key] !== null)) {
      refuseInput(context, "instalment_book: Zuordnen nimmt nur existing_entry_ids, payment_date und confirm_payment_date.", "instalment_entries_invalid");
    }
    return;
  }
  if (typeof body.booking_date !== "string") refuseInput(context, "instalment_book: booking_date angeben.", "booking_date_required");
  if (typeof body.payment_date !== "string") refuseInput(context, "instalment_book: payment_date angeben — den Tag, an dem die Bank die Rate abgebucht hat.", "payment_date_required");
  const receipt = body.receipt_file_id !== undefined && body.receipt_file_id !== null;
  const reason = typeof body.receipt_exemption_reason === "string" && body.receipt_exemption_reason.trim() !== "";
  if (receipt === reason) refuseInput(context, "instalment_book: Genau eines von receipt_file_id und receipt_exemption_reason angeben.", "instalment_receipt_ambiguous");
}
const instalmentOwn = {
  template: "/investment-plans/{investment_plan_id}/loan-details",
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    await loanOfPlan.check(input, context, client);
    const body = objectOf(input.data);
    if (typeof body.money_account_id === "string") await accountOwn.check({ ...input, account_id: body.money_account_id }, context, client);
    for (const id of Array.isArray(body.existing_entry_ids) ? body.existing_entry_ids : []) {
      if (typeof id === "string") await entryOwn.check({ ...input, entry_id: id }, context, client);
    }
  },
};
const fundingCaseCreateOwn = {
  template: "/investment-plans/{investment_plan_id}/funding-sources",
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => sourceOfPlan.check(input, context, client),
};
// Versions of the club-wide flow objects (B10, B11): the object must belong to the project.
const versionTypes = z.enum(["FUNDING_CASE", "LOAN_TERMS", "PLAN_CAPITAL", "FINAL_COST"]);
const projectVersionsOwn = {
  template: "/investment-plans/{investment_plan_id}",
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    await investmentOwn.check(input, context, client);
    const type = str(input, "object_type");
    const id = str(input, "object_id");
    const planId = str(input, "investment_plan_id");
    if (type === "PLAN_CAPITAL") { if (id !== planId) refuseForeignTarget(context); return; }
    if (type === "FUNDING_CASE") {
      const found = assertHerkunft(await request(client, context, "GET", `/funding-cases/${id}`), context, "Fördervorgang");
      if (found.investment_plan_id !== planId) refuseForeignTarget(context);
      return;
    }
    const rows = await request(client, context, "GET", `/investment-plans/${planId}/${type === "LOAN_TERMS" ? "loan-details" : "items"}`);
    if (!(Array.isArray(rows) ? rows : []).some((row) => objectOf(row).id === id)) refuseForeignTarget(context);
  },
};
// A version tells by default only what changed and when: the kind, the moment and the names of
// the changed fields. Earlier purposes, conditions, counterparties and reasons leave only with
// include_texts: true (B10, Gegenlesen 704caf8d..51b24773, 11).
function changedFields(before: JsonValue | undefined, after: JsonValue | undefined): string[] {
  const a = objectOf(before);
  const b = objectOf(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => JSON.stringify(a[key] ?? null) !== JSON.stringify(b[key] ?? null)).sort();
}
const versionsOf = (value: JsonValue, input: JsonObject, context: RequestContext): JsonValue => {
  if (!Array.isArray(value) || value.some((row) => objectOf(row).object_id !== str(input, "object_id"))) foreignAnswer(context, "Versionen");
  if (textsWanted(input)) return withoutPersons(value);
  return value.map((entry) => {
    const row = objectOf(entry);
    return {
      object_type: row.object_type ?? null, object_id: row.object_id ?? null, version_no: row.version_no ?? null, action: row.action ?? null, at: row.at ?? null,
      changed_fields: changedFields(row.before, row.after), reason_present: typeof row.reason === "string" && row.reason.trim() !== "",
    };
  });
};

const scenarioOwn = {
  template: "/scenarios/{scenario_id}",
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    // Ein Szenario trägt keinen Verein, wohl aber seinen Plan.
    // GET /scenarios/{id} answers the detail view {scenario, entries, liquidity}.
    const detail = await request(client, context, "GET", `/scenarios/${str(input, "scenario_id")}`);
    const scenario = detail !== null && typeof detail === "object" && !Array.isArray(detail) && detail.scenario !== undefined ? detail.scenario : detail;
    const planId = scenario !== null && typeof scenario === "object" && !Array.isArray(scenario) ? scenario.investment_plan_id : null;
    if (typeof planId !== "string") throw createConnectorError({ code: "TENANT_MISMATCH", message: "Szenario: Der Plan ist nicht feststellbar.", request_id: context.request_id, retryable: false });
    assertHerkunft(investmentPlanRecord(await request(client, context, "GET", `/investment-plans/${planId}`)), context, "Szenario (Plan)");
  },
};

// budget-organigramm-04: Knoten des Organigramms und Rubrikenkatalog.
const nodeKind = z.enum(["CLUB", "DEPARTMENT", "TEAM"]);
const nodeId = z.union([uuid, z.literal("club")]);
const rubricsPath = (input: JsonObject) => `${club(input)}/departments/${str(input, "department_id")}/budget-rubrics`;
// budget-saison-03: eine Saison heißt nach ihrem Beginn (YYYY-MM-DD).
const seasonStart = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "season_start als YYYY-MM-DD");
const seasonPath = (input: JsonObject) => `${club(input)}/budget-seasons/${str(input, "season_start")}`;
const rubricOwn = listed("/clubs/{club_id}/departments/{department_id}/budget-rubrics", rubricsPath, "rubric_id", "Rubrik");
// bereich-als-sicht-04: der Zeitraum eines Knotens und seine Fenster (YYYY-MM-DD).
const windowStart = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "window_start als YYYY-MM-DD");
const periodPath = (input: JsonObject) => `${club(input)}/budget-periods/${str(input, "node_kind")}/${str(input, "node_id")}`;
const windowPath = (input: JsonObject) => `${periodPath(input)}/${str(input, "window_start")}`;
const PERIOD = "/clubs/{club_id}/budget-periods/{node_kind}/{node_id}";
// Die Freigabe schreibt an einem Konto, das der Pfad nur mit seiner Kennung
// nennt: Herkunft vorher über die Kontenliste des Vereins belegen.
const accountOwn = listed("/clubs/{club_id}/money-accounts", (i) => `${club(i)}/money-accounts`, "account_id", "Geldkonto", undefined, { include_archived: "true" });
// buchhaltung-14-02: both accounts of a transfer, and a transfer by its
// accounts — the path names only the club, the body the accounts.
const transferAccountsOwn = {
  template: "/clubs/{club_id}/money-accounts",
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    const body = (input.data ?? {}) as JsonObject;
    await transferAccounts(client, context, String(body.from_account_id), String(body.to_account_id));
  },
};
const transferOwn = {
  template: "/clubs/{club_id}/account-transfers/{transfer_id}",
  check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
    await accountTransferShow(client, context, str(input, "transfer_id"));
  },
};
// The club's accounts: the hint of a protected reversal names each account by kind and IBAN end (v1.6 § 4 no. 2).
const ACCOUNTS_READ = "/clubs/{club_id}/money-accounts";
const PLANS_READ = "/clubs/{club_id}/finance-plans";
const grantPath = (input: JsonObject) => `/money-accounts/${str(input, "account_id")}/grants/${str(input, "node_kind")}/${str(input, "node_id")}`;
const grantKind = z.enum(["DEPARTMENT", "TEAM"]);
// buchhaltung-13-04 DC-3: Knotenart und Knoten gehören zusammen — der Fehler
// fällt vor dem Aufruf auf, als Satz statt als 422 des Dienstes.
function journalQuery(input: JsonObject, context?: RequestContext): Record<string, string> {
  const hasKind = input.node_kind !== undefined && input.node_kind !== null;
  const hasNode = input.node_id !== undefined && input.node_id !== null;
  if (hasKind !== hasNode) {
    throw createConnectorError({ code: "VALIDATION_FAILED", message: "journal: node_kind und node_id gehören zusammen — beide angeben oder keines.", request_id: context?.request_id ?? "", retryable: false });
  }
  return optional(input, ["after_journal_number", "limit", "node_kind", "node_id", "order", "before_journal_number", "filter"]);
}

// Contract steuerprofil v1 § 1: the tax profile of the club per calendar year. The fields are
// typed so `action show` names the allowed values; the rules between them (share, regime,
// waiver, VAT id pattern) stay with the service, which answers with their codes — so the
// schema leaves those values open instead of refusing them without a code (finding 7).
const taxYear = z.number().int().min(1900).max(2999);
const legalForm = z.enum(["EV", "NEV", "GMBH", "GGMBH", "UG", "AG", "EINZELUNTERNEHMEN", "GBR", "STIFTUNG", "KDOER", "SONSTIGE"]);
const vatRegime = z.enum(["REGULAR", "SMALL_BUSINESS", "EXEMPT_ONLY"]);
const inputTax = z.enum(["FULL", "NONE", "PARTIAL"]);
const filingPeriod = z.enum(["MONTH", "QUARTER", "YEAR"]);
const profitMethod = z.enum(["EUER"]);
const taxProfileFields = {
  legal_form: legalForm,
  nonprofit: z.boolean(),
  vat_regime: vatRegime,
  // REGULAR and not after the year: tax_profile_opt_out_invalid. The same range as the answer
  // (any year the service holds); a year before 1900 the check refuses with that code.
  small_business_opt_out_since: z.number().int().nullable().optional(),
  input_tax: inputTax,
  // 1–9999 with PARTIAL, else null: tax_profile_share_invalid.
  input_tax_share_bp: z.number().int().nullable().optional(),
  filing_period: filingPeriod,
  profit_method: profitMethod,
  // The service's own bound (pydantic max_length 32).
  tax_number: z.string().max(32).nullable().optional(),
  // The pattern alone decides, a too long value included: tax_profile_vat_id_invalid — locally
  // too, by the check, so the schema sets no bound that would refuse without the code.
  vat_id: z.string().nullable().optional(),
} as const;
const TAX_PROFILE_FIELDS = Object.keys(taxProfileFields);
// The optional fields of § 1. PUT replaces the whole profile, so `set` reads the stored profile
// of the year first and sends what the caller did not name (finding 1): only an explicit null
// clears a field.
const OPTIONAL_TAX_FIELDS = ["small_business_opt_out_since", "input_tax_share_bp", "tax_number", "vat_id"] as const;
const MASKED_TAX_FIELDS = new Set<string>(["tax_number", "vat_id"]);
// What the connector itself refuses before any call, each with the code of its rule (second
// reading 6086287a, findings 5, 8, 11): a value in the mask format of the answer (copied from
// `show`, it would replace the full number), an empty or blank one, a VAT id beyond any pattern,
// a waiver year before 1900. tax_profile_tax_number_invalid is the connector's own code.
const MASK_FORMAT = /^\.\.\./u;
// Exactly the characters Python's str.strip() removes (str.isspace()): the service strips the
// value with it before storing (fourth reading 1). JavaScript's trim() differs — it keeps
// U+0085 and U+001C–U+001F and removes U+FEFF.
// One pass from each end to the first other character: a regex anchored at the end would
// backtrack over every inner run of blanks and take quadratic time (fifth reading 1).
const PY_SPACE_SET = new Set([0x9, 0xa, 0xb, 0xc, 0xd, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000].map((point) => String.fromCharCode(point)));
function pyStrip(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && PY_SPACE_SET.has(value[start]!)) start++;
  while (end > start && PY_SPACE_SET.has(value[end - 1]!)) end--;
  return value.slice(start, end);
}
// A tax number or VAT id as the service would store it: blank or in the mask form of the answer.
function unusableTaxId(value: string): boolean {
  const stored = pyStrip(value);
  return stored === "" || MASK_FORMAT.test(stored);
}
function taxProfileCheck(input: JsonObject, context: RequestContext): void {
  const refuse = (detail: string, message: string): never => {
    throw createConnectorError({ code: "VALIDATION_FAILED", message, detail, request_id: context.request_id, retryable: false });
  };
  // The service strips the value before it stores it (crud/tax_profile.py validate): the check
  // looks at the value as stored, so a mask behind blanks is a mask too (third reading 1).
  const text = (key: string) => (typeof input[key] === "string" ? input[key] as string : null);
  const taxNumber = text("tax_number");
  if (taxNumber !== null && unusableTaxId(taxNumber)) {
    refuse("tax_profile_tax_number_invalid", "tax_number ist leer oder in der gekürzten Anzeigeform („...“). Die vollständige Nummer aus den Unterlagen eintragen oder null zum Leeren.");
  }
  const vatId = text("vat_id");
  // The length first, so a long value never reaches the stripping.
  if (vatId !== null && (vatId.length > 1000 || unusableTaxId(vatId))) {
    refuse("tax_profile_vat_id_invalid", "vat_id ist leer, in der gekürzten Anzeigeform („...“) oder passt nicht zum Muster. Die vollständige USt-IdNr. aus den Unterlagen eintragen oder null zum Leeren.");
  }
  const optOut = input.small_business_opt_out_since;
  if (typeof optOut === "number" && optOut < 1900) refuse("tax_profile_opt_out_invalid", "small_business_opt_out_since muss ein Jahr ab 1900 sein.");
}
interface TaxProfileMerge { mark: string; body: JsonObject; kept: string[]; inherited: { source_year: JsonValue; fields: string[]; values: JsonObject } | null }
const taxProfileMerges = new WeakMap<JsonObject, TaxProfileMerge>();
// Tax number and VAT id leave the connector only masked — the last four characters, as the
// service's change log writes them (app/crud/tax_profile.py mask(); finding 2).
function maskTaxId(value: JsonValue | undefined): JsonValue {
  if (typeof value !== "string" || value === "") return null;
  return value.length > 4 ? `...${value.slice(-4)}` : "...";
}
// Only the fields of TaxProfileRead v1 leave the handler, so nothing else reaches the replay
// store of `set` either (second reading 9: a v2 note or amount stays out).
const TAX_PROFILE_READ_FIELDS = [
  "club_id", "year", "legal_form", "nonprofit", "vat_regime", "small_business_opt_out_since", "input_tax", "input_tax_share_bp",
  "filing_period", "profit_method", "tax_number", "vat_id", "stored", "source_year", "warnings", "updated_at",
] as const;
function maskTaxProfile(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(maskTaxProfile);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(TAX_PROFILE_READ_FIELDS.filter((key) => value[key] !== undefined)
    .map((key) => [key, MASKED_TAX_FIELDS.has(key) ? maskTaxId(value[key]) : value[key]!]));
}
// What set takes over from the read must be there and typed: a missing `stored` would turn
// the own profile into an inherited one and clear its numbers (third reading 4). A read that
// does not fit writes nothing.
const TAX_PROFILE_MERGE_READ = z.object({
  year: z.number().int(), stored: z.boolean(), source_year: z.number().int(),
  small_business_opt_out_since: z.number().int().nullable(), input_tax_share_bp: z.number().int().nullable(),
  tax_number: z.string().nullable(), vat_id: z.string().nullable(),
}).passthrough();
// set stops before the PUT: nothing was written. The error says so with a code — a conflict
// with the state, never an unanswered write that would read as an unknown outcome (fifth
// reading 3): tax_profile_read_failed when the read did not answer, tax_profile_stored_invalid
// when its answer cannot be taken over.
function notWritten(context: RequestContext, detail: "tax_profile_read_failed" | "tax_profile_stored_invalid" | "tax_profile_mark_missing", retryable: boolean): Error {
  const message = detail === "tax_profile_read_failed"
    ? "Das Steuerprofil des Jahres ließ sich vor dem Schreiben nicht lesen; es wurde nichts geschrieben."
    : detail === "tax_profile_mark_missing"
      ? "Der Dienst hat zum Steuerprofil keine gültige Fassungsmarke geliefert; ohne sie wird nicht geschrieben."
      : "Das gespeicherte Steuerprofil des Jahres ist unvollständig oder trägt eine unbrauchbare Kennnummer; es wurde nichts geschrieben.";
  return createConnectorError({ code: "CONFLICT", message, detail, request_id: context.request_id, retryable });
}
async function mergeStoredTaxProfile(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<void> {
  const year = int(input, "year");
  let stored: JsonObject | null;
  let mark: string | null;
  try {
    ({ profile: stored, mark } = await readTaxProfileMarked(client, context, year));
  } catch (cause) {
    if (isConnectorError(cause) && (cause.code === "UPSTREAM_UNAVAILABLE" || cause.code === "UPSTREAM_TIMEOUT")) throw notWritten(context, "tax_profile_read_failed", true);
    throw cause;
  }
  const checked = stored === null ? null : TAX_PROFILE_MERGE_READ.safeParse(stored);
  if (checked && (!checked.success || checked.data.year !== year || (checked.data.stored ? checked.data.source_year !== year : checked.data.source_year >= year))) {
    throw notWritten(context, "tax_profile_stored_invalid", false);
  }
  // steuerprofil v2 § 3.7: the PUT is conditional on the mark of this very read; without a
  // usable mark nothing is written (a missing header must not make the write unprotected).
  if (mark === null) throw notWritten(context, "tax_profile_mark_missing", false);
  const body: JsonObject = Object.fromEntries(TAX_PROFILE_FIELDS.map((key) => [key, input[key] ?? null]));
  const kept: string[] = [];
  const hint: string[] = [];
  const values: JsonObject = {};
  for (const key of OPTIONAL_TAX_FIELDS) {
    if (input[key] !== undefined) continue;
    const value = stored?.[key];
    if (value === undefined || value === null) continue;
    // Only the profile stored for this very year counts; an inherited one of an earlier year
    // carries nothing over silently — every value it holds stands in the answer as a hint.
    if (stored?.stored !== true) { hint.push(key); values[key] = MASKED_TAX_FIELDS.has(key) ? maskTaxId(value) : value; continue; }
    // A stored share without PARTIAL or a stored waiver without REGULAR is not cleared silently
    // (second reading 4): the caller names it as null, or the change is refused with its code.
    if (key === "input_tax_share_bp" && input.input_tax !== "PARTIAL") {
      throw createConnectorError({ code: "VALIDATION_FAILED", message: "Der gespeicherte Vorsteueranteil gilt nur bei input_tax PARTIAL. Zum Wechsel input_tax_share_bp ausdrücklich auf null setzen.", detail: "tax_profile_share_invalid", request_id: context.request_id, retryable: false });
    }
    if (key === "small_business_opt_out_since" && input.vat_regime !== "REGULAR") {
      throw createConnectorError({ code: "VALIDATION_FAILED", message: "Das gespeicherte Verzichtsjahr gilt nur bei vat_regime REGULAR. Zum Wechsel small_business_opt_out_since ausdrücklich auf null setzen.", detail: "tax_profile_opt_out_invalid", request_id: context.request_id, retryable: false });
    }
    // A stored number that is blank or a mask would be written back as such (fourth reading 3).
    if (MASKED_TAX_FIELDS.has(key) && (typeof value !== "string" || value.length > 1000 || unusableTaxId(value))) {
      throw notWritten(context, "tax_profile_stored_invalid", false);
    }
    body[key] = value;
    kept.push(key);
  }
  taxProfileMerges.set(input, { mark, body, kept, inherited: hint.length ? { source_year: stored?.source_year ?? null, fields: hint, values } : null });
}
function taxProfileMarkOf(input: JsonObject): string {
  const merge = taxProfileMerges.get(input);
  if (!merge) throw new Error("Das gespeicherte Steuerprofil wurde nicht gelesen.");
  return merge.mark;
}
// The run sends the token of the preview the confirmation showed (steuerprofil v2 § 3.7); the
// service refuses it when profile or entries changed since. Without it nothing is sent.
function recalculationBody(input: JsonObject, context: RequestContext): JsonValue {
  const token = recalculationTokens.get(input);
  if (token === undefined) throw conflictSaying(context, "Zum Nachrechnen fehlt die bestätigte Vorschau. Bitte erstelle eine neue Vorschau.", false);
  return { preview_token: token };
}
function taxProfileBody(input: JsonObject): JsonValue {
  const merge = taxProfileMerges.get(input);
  if (!merge) throw new Error("Das gespeicherte Steuerprofil wurde nicht gelesen.");
  return merge.body;
}
// The answer of set is checked against the output schema here, before the replay store keeps
// it (third reading 5): free text in an allowed field never stays for 24 hours. The PUT has
// run by then, so the key must keep the write (fourth reading 2): instead of throwing — which
// would free the key for a second PUT — the answer becomes a marker without content. It fails
// the output schema like the answer would, so every call with this key reports the same
// unknown outcome, and none writes again (ANSWER_WITHHELD, handlers.ts).
function taxProfileAnswer(value: JsonValue, input: JsonObject): JsonValue {
  const masked = maskTaxProfile(value);
  const merge = taxProfileMerges.get(input);
  const answer = !merge || masked === null || typeof masked !== "object" || Array.isArray(masked) ? masked : {
    ...masked,
    ...(merge.kept.length ? { kept_from_stored: merge.kept } : {}),
    ...(merge.inherited ? { not_carried_over: merge.inherited } : {}),
  };
  return TAX_PROFILE_READ.safeParse(answer).success ? answer : { ...ANSWER_WITHHELD };
}
const taxProfilePath = (input: JsonObject) => `${club(input)}/tax-profiles/${int(input, "year")}`;
const TAX_PROFILE = "/clubs/{club_id}/tax-profiles/{year}";
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "on als YYYY-MM-DD");

// Contract steuerprofil v2.5 § H.1: the parameters of the D15 probe, all optional.
const PAYMENT_DATE_PROBE = "/clubs/{club_id}/finance/payment-dates/d15-probe";
const paymentDateProbeShape = {
  money_account_id: uuid.optional(),
  plan_id: uuid.optional(),
  only_changed: z.boolean().optional(),
  after_reversal_entry_id: uuid.optional(),
  limit: z.number().int().min(1).max(500).optional(),
} as const;

// Contract finance-payment-notes-cli v1: the routes of the payment day and the payment groups.
const ENTRY = "/entries/{entry_id}";
const entryPath = (input: JsonObject) => `/entries/${str(input, "entry_id")}`;
const GROUP = "/document-groups/{group_id}";
const groupPath = (input: JsonObject) => `/document-groups/${str(input, "group_id")}`;
const ACCOUNTS = "/clubs/{club_id}/money-accounts";
// A group operation reads the group, the club's accounts and the entries (preflight and preview).
const GROUP_READS = [ACCOUNTS, ENTRY] as const;
// § 4.4: every write of a group keeps its key once sent, follows no redirect and is no success
// without its record.
const groupWrite = { keepsKeyAfterSend: true, noRedirect: true, answerRequired: true } as const;

// finance-opening-correction v1 § 2: the fields of the caller (extra=forbid like the service). The
// rules of amount, reason, receipt and confirmation stay with the service and come back as its
// codes; the three expected values are never typed — the connector takes them from the preview.
const openingCorrectionData = z.object({
  amount_cents: z.number().int(), booking_date: calendarDate, evidence_kind: z.enum(OPENING_CORRECTION_EVIDENCE), reason: z.string(),
  receipt_file_id: uuid.nullable().optional(), found_on: calendarDate, confirm_opening_error: z.boolean(),
}).strict();

// ── Die Aktionen ─────────────────────────────────────────────────────────
const ACTIONS: Record<string, { source: string; ops: Op[] }> = {
  "cai.finance.21.plan_period": { source: "plan-by-id", ops: [
    { op: "list", method: "GET", template: "/clubs/{club_id}/finance-plans", path: (i) => `${club(i)}/finance-plans`, risk: "read", shape: {}, query: (i) => optional(i, ["department_id"]), multiDepartment: true },
    { op: "create", method: "POST", template: "/clubs/{club_id}/finance-plans", path: (i) => `${club(i)}/finance-plans`, risk: "write", shape: { data }, body: payload },
    { op: "show", method: "GET", template: BY_ID, path: byId, risk: "read", shape: { plan_id: uuid } },
    { op: "update", method: "PATCH", template: BY_ID, path: byId, risk: "write", shape: { plan_id: uuid, data }, body: payload },
    { op: "positions", method: "GET", template: `${BY_ID}/positions`, path: (i) => `${byId(i)}/positions`, risk: "read", shape: { plan_id: uuid } },
    { op: "position_create", method: "POST", template: `${BY_ID}/positions`, path: (i) => `${byId(i)}/positions`, risk: "write", shape: { plan_id: uuid, data }, body: payload },
    { op: "summary", method: "GET", template: `${BY_ID}/summary`, path: (i) => `${byId(i)}/summary`, risk: "read", shape: { plan_id: uuid }, multiDepartment: true },
    // buchhaltung-13-04: node_kind/node_id begrenzen auf den Teilbaum eines
    // Knotens (beide oder keines), order=desc blättert von der jüngsten Buchung.
    { op: "journal", method: "GET", template: `${BY_ID}/journal`, path: (i) => `${byId(i)}/journal`, risk: "read",
      shape: { plan_id: uuid, after_journal_number: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(500).optional(),
        node_kind: nodeKind.optional(), node_id: nodeId.optional(), order: z.enum(["asc", "desc"]).optional(), before_journal_number: z.number().int().min(1).optional(),
        // bereich-als-sicht-01 §4.6: unplanned — the entries on „Ungeplant“ positions (ui-spec filter-ungeplant).
        filter: z.enum(["missing_receipt", "late_entry", "unplanned"]).optional() },
      query: (i, c) => journalQuery(i, c), multiDepartment: true },
    { op: "entries_without_receipt", method: "GET", template: `${BY_ID}/entries-without-receipt`, path: (i) => `${byId(i)}/entries-without-receipt`, risk: "read", shape: { plan_id: uuid }, multiDepartment: true },
    { op: "sphere_report", method: "GET", template: `${BY_ID}/sphere-report`, path: (i) => `${byId(i)}/sphere-report`, risk: "read", shape: { plan_id: uuid }, multiDepartment: true },
    // buchhaltung-16-03: the audit run of a plan — computed, never stored.
    { op: "audit_check", method: "GET", template: `${BY_ID}/audit-check`, path: (i) => `${byId(i)}/audit-check`, risk: "read", shape: { plan_id: uuid }, multiDepartment: true },
    // buchhaltung-16-04: „Haushaltsjahr geprüft“ — the valid label and its history;
    // setting it runs the audit in the service (closed year, no error).
    { op: "audit_labels", method: "GET", template: `${BY_ID}/audit-labels`, path: (i) => `${byId(i)}/audit-labels`, risk: "read", shape: { plan_id: uuid }, multiDepartment: true },
    { op: "audit_label_set", method: "POST", template: `${BY_ID}/audit-labels`, path: (i) => `${byId(i)}/audit-labels`, risk: "write", shape: { plan_id: uuid, note: z.string().max(500).optional() }, body: (i) => (typeof i.note === "string" ? { note: i.note } : {}) as JsonValue, multiDepartment: true },
    { op: "dashboard", method: "GET", template: "/clubs/{club_id}/finance-plans/{year}/dashboard", path: (i) => `${club(i)}/finance-plans/${int(i, "year")}/dashboard`, risk: "read", shape: { year }, multiDepartment: true },
  ] },
  "cai.finance.22.plan_lifecycle": { source: "plan-close|next-period", ops: [
    // Schließen fixiert Beleg, Endbestände und die Anfangsbestände der Folgepläne.
    { op: "close", method: "POST", template: `${BY_ID}/close`, path: (i) => `${byId(i)}/close`, risk: "critical", shape: { plan_id: uuid, force: z.boolean().default(false), note: z.string().max(500).optional() }, body: (i) => ({ force: i.force === true, ...(typeof i.note === "string" ? { note: i.note } : {}) }), multiDepartment: true },
    // Übernahme legt den Folgeplan an oder füllt ihn — viele Posten auf einmal, dazu Übertrag und Anfangsbestände.
    { op: "next_period", method: "POST", template: `${BY_ID}/next-period`, path: (i) => `${byId(i)}/next-period`, risk: "critical", shape: { plan_id: uuid, data: data.optional() }, body: (i) => (i.data ?? {}) as JsonValue, multiDepartment: true },
  ] },
  "cai.finance.23.settings": { source: "settings", ops: [
    { op: "show", method: "GET", template: "/clubs/{club_id}/finance-settings", path: (i) => `${club(i)}/finance-settings`, risk: "read", shape: {}, keeps: AUDIT_SETTINGS },
    { op: "update", method: "PUT", template: "/clubs/{club_id}/finance-settings", path: (i) => `${club(i)}/finance-settings`, risk: "write", shape: { data }, body: payload, keeps: AUDIT_SETTINGS,
      check: auditSettingsCheck, verify: settingsTaken((i) => objectOf(payload(i))) },
    // finance-audit-assignment v2 § 12: without the four-eyes rule one person hands out the code and
    // approves the device. update runs without a preview, so this one step has its own, confirmed.
    { op: "four_eyes_off", method: "PUT", template: "/clubs/{club_id}/finance-settings", path: (i) => `${club(i)}/finance-settings`, risk: "critical", shape: {}, body: () => FOUR_EYES_OFF, keeps: AUDIT_SETTINGS,
      verify: settingsTaken(() => FOUR_EYES_OFF) },
  ] },
  "cai.finance.24.money_account": { source: "money-account", ops: [
    { op: "list", method: "GET", template: "/clubs/{club_id}/money-accounts", path: (i) => `${club(i)}/money-accounts`, risk: "read", shape: { include_archived: z.boolean().optional() }, query: (i) => optional(i, ["include_archived"]), multiDepartment: true },
    { op: "create", method: "POST", template: "/clubs/{club_id}/money-accounts", path: (i) => `${club(i)}/money-accounts`, risk: "write", shape: { data }, body: payload },
    { op: "update", method: "PATCH", template: "/money-accounts/{account_id}", path: (i) => `/money-accounts/${str(i, "account_id")}`, risk: "write", shape: { account_id: uuid, data }, body: payload,
      preflight: listed("/clubs/{club_id}/money-accounts", (i) => `${club(i)}/money-accounts`, "account_id", "Geldkonto", undefined, { include_archived: "true" }) },
    { op: "opening", method: "PUT", template: `${BY_ID}/money-accounts/{account_id}/opening`, path: (i) => `${byId(i)}/money-accounts/${str(i, "account_id")}/opening`, risk: "write", shape: { plan_id: uuid, account_id: uuid, data }, body: payload },
    { op: "opening_versions", method: "GET", template: `${BY_ID}/money-accounts/{account_id}/opening/versions`, path: (i) => `${byId(i)}/money-accounts/${str(i, "account_id")}/opening/versions`, risk: "read", shape: { plan_id: uuid, account_id: uuid } },
    { op: "cash_book", method: "GET", template: `${BY_ID}/cash-book`, path: (i) => `${byId(i)}/cash-book`, risk: "read", shape: { plan_id: uuid, money_account_id: uuid }, query: (i) => optional(i, ["money_account_id"]) },
    { op: "reconciliation", method: "GET", template: `${BY_ID}/money-accounts/reconciliation`, path: (i) => `${byId(i)}/money-accounts/reconciliation`, risk: "read", shape: { plan_id: uuid }, multiDepartment: true },
    // bereich-als-sicht-04 §4.2: Freigaben eines Kontos für Knoten (D40, D41).
    // Lesen ohne Vorprüfung wie das Kassenbuch: Auch der freigegebene Knoten
    // liest, obwohl ihm die Kontenliste das Konto nicht zeigt.
    { op: "grants", method: "GET", template: "/money-accounts/{account_id}/grants", path: (i) => `/money-accounts/${str(i, "account_id")}/grants`, risk: "read", shape: { account_id: uuid }, multiDepartment: true },
    { op: "grant_set", method: "PUT", template: "/money-accounts/{account_id}/grants/{node_kind}/{node_id}", path: grantPath, risk: "critical", shape: { account_id: uuid, node_kind: grantKind, node_id: uuid, data: data.optional() }, body: payload, preflight: accountOwn, multiDepartment: true },
    { op: "grant_revoke", method: "POST", template: "/money-accounts/{account_id}/grants/{node_kind}/{node_id}/revoke", path: (i) => `${grantPath(i)}/revoke`, risk: "critical", shape: { account_id: uuid, node_kind: grantKind, node_id: uuid, data: data.optional() }, body: payload, preflight: accountOwn, multiDepartment: true },
    // buchhaltung-14-02: Übertrag zwischen zwei Konten des Vereins — zwei
    // Buchungen auf „Geldtransit“, nur gemeinsam storniert (14-01).
    { op: "transfers", method: "GET", template: "/clubs/{club_id}/account-transfers", path: (i) => `${club(i)}/account-transfers`, risk: "read", shape: { money_account_id: uuid.optional(), plan_id: uuid.optional() }, query: (i) => optional(i, ["money_account_id", "plan_id"]), multiDepartment: true },
    { op: "transfer_show", method: "GET", template: "/clubs/{club_id}/account-transfers/{transfer_id}", path: (i) => `${club(i)}/account-transfers/${str(i, "transfer_id")}`, risk: "read", shape: { transfer_id: uuid }, multiDepartment: true },
    { op: "transfer_create", method: "POST", template: "/clubs/{club_id}/account-transfers", path: (i) => `${club(i)}/account-transfers`, risk: "critical", shape: { data }, body: payload, check: transferCheck, prepare: async (i) => transferDateDefault(i), preflight: transferAccountsOwn, multiDepartment: true },
    // finanz-fluss v1.6 § 4 no. 2: a protected reversal — the preview reads the check route, the
    // confirmed call sends confirmed_closed_plan_ids of that preview and the receipt of the call.
    { op: "transfer_reverse", method: "POST", template: "/clubs/{club_id}/account-transfers/{transfer_id}/reverse", path: (i) => `${club(i)}/account-transfers/${str(i, "transfer_id")}/reverse`, risk: "critical", shape: { transfer_id: uuid, data, receipt_file_id: uuid.optional() }, body: reversalBody, check: reversalInputCheck, previews: "/clubs/{club_id}/account-transfers/{transfer_id}/reverse/check", reads: ACCOUNTS_READ, onRefusal: noteRefusedAfterPreview, preflight: transferOwn, multiDepartment: true },
    // finanz-fluss v1.1a § 6.5: the cash shortfall cases of the club. The service opens and closes
    // a case; a person assigns, resolves by hand (count, reason, evidence) or reopens it. Every
    // route needs „Finanzen verwalten“, the reading ones too: a case names the responsible person
    // and its reasons. Who resolved and who changed a version stays in the service (shortfallView).
    { op: "shortfalls", method: "GET", template: SHORTFALLS, path: shortfalls, risk: "read", access: "manage", clubWide: true,
      shape: { status: z.enum(["OPEN", "RESOLVED_BY_BOOKING", "RESOLVED_MANUALLY"]).optional() }, query: (i) => optional(i, ["status"]), map: shortfallView },
    { op: "shortfall_show", method: "GET", template: `${SHORTFALLS}/{case_id}`, path: (i) => `${shortfalls(i)}/${str(i, "case_id")}`, risk: "read", access: "manage", clubWide: true, shape: { case_id: uuid }, map: shortfallOf("id") },
    { op: "shortfall_versions", method: "GET", template: `${SHORTFALLS}/{case_id}/versions`, path: (i) => `${shortfalls(i)}/${str(i, "case_id")}/versions`, risk: "read", access: "manage", clubWide: true, shape: { case_id: uuid }, map: shortfallOf("case_id") },
    { op: "shortfall_assign", method: "POST", template: `${SHORTFALLS}/{case_id}/assign`, path: (i) => `${shortfalls(i)}/${str(i, "case_id")}/assign`, risk: "write", access: "manage", clubWide: true,
      shape: { case_id: uuid, responsible_user_id: uuid.nullable() }, body: (i) => ({ responsible_user_id: (i.responsible_user_id ?? null) as JsonValue }), map: shortfallOf("id") },
    // Critical: a case resolved by hand no longer blocks the close of the year (§ 6.5) — the
    // preview names the days and the amount of the case before the click.
    { op: "shortfall_resolve", method: "POST", template: `${SHORTFALLS}/{case_id}/resolve`, path: (i) => `${shortfalls(i)}/${str(i, "case_id")}/resolve`, risk: "critical", access: "manage", clubWide: true,
      shape: { case_id: uuid, data }, body: payload, reads: `${SHORTFALLS}/{case_id}`, map: shortfallOf("id") },
    { op: "shortfall_reopen", method: "POST", template: `${SHORTFALLS}/{case_id}/reopen`, path: (i) => `${shortfalls(i)}/${str(i, "case_id")}/reopen`, risk: "write", access: "manage", clubWide: true,
      shape: { case_id: uuid, reason: z.string().min(3).max(500) }, body: (i) => ({ reason: str(i, "reason") }), map: shortfallOf("id") },
    // finance-opening-correction v1 § 3: the system position „Bestandskorrektur“ of the plan, the
    // target of the receipt upload before the first correction. Idempotent; club level only (§ 9).
    { op: "opening_correction_position", method: "POST", template: OPENING_CORRECTION_POSITION, path: (i) => `${byId(i)}/opening-corrections/position`, risk: "write", clubWide: true,
      shape: { plan_id: uuid } },
    // finance-opening-correction v1 § 2, § 8: a correction booking for a wrong, fixed opening balance.
    // Critical: the preview reads the service's preview (opening-correction.ts); the confirmation
    // sends its three expected values and a key made per preview. Once sent, the key keeps the write.
    { op: "opening_correction", method: "POST", template: OPENING_CORRECTIONS, path: openingCorrectionPath, risk: "critical", clubWide: true,
      shape: { plan_id: uuid, account_id: uuid, data: openingCorrectionData }, reads: OPENING_CORRECTION_PREVIEW,
      body: openingCorrectionBody, idempotencyKey: openingCorrectionKey, keepsKeyAfterSend: true, noRedirect: true },
    { op: "booking_accounts", method: "GET", template: `${BY_ID}/booking-accounts`, path: (i) => `${byId(i)}/booking-accounts`, risk: "read", shape: { plan_id: uuid, node_kind: nodeKind.optional(), node_id: nodeId.optional() }, query: (i) => optional(i, ["node_kind", "node_id"]), multiDepartment: true, prepare: (i, c, cl) => periodDefaults(i, c, cl) },
  ] },
  "cai.finance.25.entry_correction": { source: "entry-create|reverse|receipt|tax-sphere|objections", ops: [
    // Die Buchung mit allem, was die GoBD-Klammer verlangt: Geldkonto
    // (money_account_required) und Beleg oder Eigenbeleg-Begründung
    // (receipt_required). cai.finance.16 kennt beides nicht — in einem Verein
    // mit Geldkonten nimmt der Dienst dort keine Buchung an.
    { op: "entry_create", method: "POST", template: "/positions/{position_id}/entries", path: (i) => `/positions/${str(i, "position_id")}/entries`, risk: "write", shape: { position_id: uuid, data }, body: payload, preflight: positionOwn,
      // A second POST is a second booking: once sent, the key keeps the write (review 455a784d, 1).
      // With the receipt of a reopened claim the entry pays it: claim_maybe_paid names the entries in question.
      keepsKeyAfterSend: true, noRedirect: true, onRefusal: claimMaybePaid },
    // bereich-als-sicht-04 §4.3: ungeplant buchen — der Dienst legt beim ersten
    // Mal den Posten „Ungeplant · <Rubrik>“ an (D46); die Vorschau sagt, ob.
    { op: "entry_create_unplanned", method: "POST", template: `${BY_ID}/entries/unplanned`, path: (i) => `${byId(i)}/entries/unplanned`, risk: "critical", shape: { plan_id: uuid, data }, body: payload, check: unplannedCheck, multiDepartment: true },
    // Ein Storno ist eine neue, festgeschriebene Gegenbuchung — nicht umkehrbar.
    // finanz-fluss v1.6 § 4 no. 2: a protected reversal (check route, confirmation, receipt). A booking
    // of a source is not refused here: the service takes it with an open objection of the system (§ 2.10 no. 7.5).
    { op: "reverse", method: "POST", template: "/entries/{entry_id}/reverse", path: (i) => `/entries/${str(i, "entry_id")}/reverse`, risk: "critical", shape: { entry_id: uuid, data, receipt_file_id: uuid.optional() }, body: reversalBody, check: reversalInputCheck, previews: "/entries/{entry_id}/reverse/check", reads: ACCOUNTS_READ, onRefusal: noteRefusedAfterPreview, preflight: entryOwn },
    { op: "receipt", method: "PUT", template: "/entries/{entry_id}/receipt", path: (i) => `/entries/${str(i, "entry_id")}/receipt`, risk: "write", shape: { entry_id: uuid, data }, body: payload, preflight: entryOwn,
      // A 307/308 would send the PUT a second time (Gegenlesen 649702f4, 3); once sent, the key
      // keeps the write, so a repeated call never sends it again (Gegenlesen e440dfc4, 3).
      keepsKeyAfterSend: true, noRedirect: true },
    { op: "versions", method: "GET", template: "/entries/{entry_id}/versions", path: (i) => `/entries/${str(i, "entry_id")}/versions`, risk: "read", shape: { entry_id: uuid }, preflight: entryOwn },
    // buchhaltung-16-02: the receipt of an entry as a file.
    // belegerfassung-01/-03: the receipt inbox of the club — create a receipt
    // from an uploaded file (context finance_receipt_inbox), attach it to an
    // entry, book it onto a position, reject or withdraw it.
    { op: "receipt_scan_create", method: "POST", template: "/clubs/{club_id}/receipt-scans", path: (i) => `${club(i)}/receipt-scans`, risk: "write", shape: { data }, body: payload, map: receiptAnswer },
    { op: "receipt_candidates", method: "GET", template: "/receipt-scans/{scan_id}/candidates", path: (i) => `/receipt-scans/${str(i, "scan_id")}/candidates`, risk: "read", shape: { scan_id: uuid }, preflight: scanOwn, multiDepartment: true },
    // Critical: a receipt once attached is never replaced — the preview names the entry.
    { op: "receipt_attach", method: "POST", template: "/receipt-scans/{scan_id}/attach", path: (i) => `/receipt-scans/${str(i, "scan_id")}/attach`, risk: "critical", shape: { scan_id: uuid, data }, body: payload, preflight: scanAnd(entryOwn, "entry_id"), map: receiptAnswer },
    { op: "receipt_book", method: "POST", template: "/receipt-scans/{scan_id}/book", path: (i) => `/receipt-scans/${str(i, "scan_id")}/book`, risk: "write", shape: { scan_id: uuid, data }, body: payload, preflight: scanAnd(positionOwn, "position_id"), map: receiptAnswer },
    { op: "receipt_reject", method: "POST", template: "/receipt-scans/{scan_id}/reject", path: (i) => `/receipt-scans/${str(i, "scan_id")}/reject`, risk: "write", shape: { scan_id: uuid, data: data.optional() }, body: (i) => (i.data ?? {}) as JsonValue, preflight: scanOwn, map: receiptAnswer },
    // belegerfassung-10 D-26: set, change or remove the event of an open receipt.
    { op: "receipt_event_set", method: "PUT", template: "/receipt-scans/{scan_id}/event", path: (i) => `/receipt-scans/${str(i, "scan_id")}/event`, risk: "write", shape: { scan_id: uuid, data }, body: payload, preflight: scanOwn, map: receiptAnswer },
    { op: "receipt_withdraw", method: "POST", template: "/receipt-scans/{scan_id}/withdraw", path: (i) => `/receipt-scans/${str(i, "scan_id")}/withdraw`, risk: "write", shape: { scan_id: uuid }, body: () => ({}), preflight: scanOwn, map: receiptAnswer },
    // belegerfassung-02 § 4.3: analyze again. Starts the run and answers at once; one of three per receipt.
    { op: "receipt_analyze", method: "POST", template: "/receipt-scans/{scan_id}/analyze", path: (i) => `/receipt-scans/${str(i, "scan_id")}/analyze`, risk: "write", clubWide: true, shape: { scan_id: uuid }, preflight: scanOwn,
      keepsKeyAfterSend: true, noRedirect: true, map: claimScanAnswer },
    // belegerfassung-03 § 4.4, -05 § 4.3: approve a claim or correct the approval, then record its payout
    // (expense-claims.ts). Named fields instead of an open data: a typo is refused before the preview.
    { op: "receipt_approve_claim", method: "POST", template: "/receipt-scans/{scan_id}/approve-claim", path: (i) => `/receipt-scans/${str(i, "scan_id")}/approve-claim`, risk: "critical", clubWide: true,
      shape: { scan_id: uuid, amount_cents: z.number().int().min(1).max(100_000_000), position_id: uuid.optional(), create_event_position: z.boolean().optional(), description: z.string().trim().min(1).max(300).optional(), note: z.string().trim().min(1).max(500).optional() },
      check: claimApproveCheck, preflight: scanOwn, reads: ["/positions/{position_id}", PLANS_READ], body: claimApproveBody, keepsKeyAfterSend: true, noRedirect: true, map: claimScanAnswer },
    { op: "expense_claim_settle", method: "POST", template: "/expense-claims/{claim_id}/settle", path: (i) => `/expense-claims/${str(i, "claim_id")}/settle`, risk: "critical", clubWide: true,
      shape: { claim_id: uuid, settlement_method: z.enum(SETTLEMENT_METHODS), money_account_id: uuid.optional(), settled_on: calendarDate.optional(), budget_position_id: uuid.optional(), note: z.string().trim().min(1).max(500).optional(),
        not_paid_by: z.array(uuid).min(1).max(1_000).optional().describe("Nur nach claim_maybe_paid: die Buchungen, von denen ein Mensch gesagt hat, dass sie diese Auslage nicht bezahlt haben. Nie selbst annehmen, immer erst fragen.") },
      preflight: claimOwn, reads: ["/positions/{position_id}", PLANS_READ, ACCOUNTS_READ, `${BY_ID}/booking-accounts`, "/entries/{entry_id}"], body: claimSettleBody, keepsKeyAfterSend: true, noRedirect: true,
      onRefusal: claimMaybePaid, map: claimAnswer },
    { op: "receipt_file", method: "GET", template: "/entries/{entry_id}/receipt/file", path: (i) => `/entries/${str(i, "entry_id")}/receipt/file`, risk: "read", shape: { entry_id: uuid }, binary: true, preflight: entryOwn },
    // buchhaltung-10-01/-04: link a position to an event (main or presale), an
    // object, a room or a building — also in a closed plan, with confirm_closed_plan.
    // Critical: the caller sets confirm_closed_plan itself, so a human confirms
    // every change of a link after a preview (old and new target).
    { op: "position_link_set", method: "PUT", template: "/positions/{position_id}/link", path: (i) => `/positions/${str(i, "position_id")}/link`, risk: "critical",
      shape: { position_id: uuid, target_type: linkTarget, target_id: uuid, role: z.enum(["MAIN", "PRESALE"]).optional(), confirm_closed_plan: z.boolean().optional() },
      body: (i) => ({ target_type: str(i, "target_type"), target_id: str(i, "target_id"), role: typeof i.role === "string" ? i.role : "MAIN", confirm_closed_plan: i.confirm_closed_plan === true }) as JsonValue,
      preflight: positionOwn },
    { op: "position_link_remove", method: "DELETE", template: "/positions/{position_id}/link", path: (i) => `/positions/${str(i, "position_id")}/link`, risk: "critical",
      shape: { position_id: uuid, confirm_closed_plan: z.boolean().optional() }, query: (i) => optional(i, ["confirm_closed_plan"]), preflight: positionOwn },
    // finanz-fluss v1 § 2, § 3.3 with v1.2: link a position to an item or a
    // funding source of a project, remove the link, classify a project cost,
    // read the versions of kind, link, take-over and classification.
    { op: "flow_link_set", method: "PUT", template: "/positions/{position_id}/flow-link", path: (i) => `/positions/${str(i, "position_id")}/flow-link`, risk: "critical",
      shape: { position_id: uuid, investment_plan_id: uuid, target_type: z.enum(["INVESTMENT_ITEM", "FUNDING_SOURCE"]), target_id: uuid, function: z.string().max(40), reason: z.string().max(500).optional() },
      body: (i) => ({ target_type: str(i, "target_type"), target_id: str(i, "target_id"), function: str(i, "function"), ...(typeof i.reason === "string" ? { reason: i.reason } : {}) }) as JsonValue,
      preflight: flowLinkOwn, reads: ["/investment-plans/{investment_plan_id}", "/investment-plans/{investment_plan_id}/items", "/investment-plans/{investment_plan_id}/funding-sources"] },
    { op: "flow_link_remove", method: "DELETE", template: "/positions/{position_id}/flow-link", path: (i) => `/positions/${str(i, "position_id")}/flow-link`, risk: "critical",
      shape: { position_id: uuid, reason: z.string().max(500).optional() }, query: (i) => optional(i, ["reason"]), preflight: positionOwn },
    { op: "classification", method: "PUT", template: "/positions/{position_id}/classification", path: (i) => `/positions/${str(i, "position_id")}/classification`, risk: "write",
      shape: { position_id: uuid, classification: z.string().max(40), note: z.string().max(500).optional() },
      body: (i) => ({ classification: str(i, "classification"), ...(typeof i.note === "string" ? { note: i.note } : {}) }) as JsonValue, preflight: positionOwn },
    { op: "flow_versions", method: "GET", template: "/flow-versions", path: () => "/flow-versions", risk: "read",
      shape: { position_id: uuid, object_type: z.enum(["POSITION_KIND", "FLOW_LINK", "TAKE_OVER", "CLASSIFICATION"]) },
      query: (i) => ({ object_type: str(i, "object_type"), object_id: str(i, "position_id") }), preflight: positionOwn },
    // finanz-fluss v1 § 4.3: move an entry onto a linked position of the same plan (version REASSIGN).
    { op: "entry_reassign", method: "POST", template: "/entries/{entry_id}/reassign", path: (i) => `/entries/${str(i, "entry_id")}/reassign`, risk: "critical",
      shape: { entry_id: uuid, position_id: uuid, reason: z.string().max(500) },
      body: (i) => ({ position_id: str(i, "position_id"), reason: str(i, "reason") }) as JsonValue, preflight: reassignOwn, reads: "/positions/{position_id}" },
    { op: "tax_sphere", method: "PUT", template: "/positions/{position_id}/tax-sphere", path: (i) => `/positions/${str(i, "position_id")}/tax-sphere`, risk: "write", shape: { position_id: uuid, data }, body: payload, preflight: positionOwn },
    // steuerprofil v1 § 3.2, § 7: the VAT of an open entry, and the default of a position for new entries.
    { op: "entry_vat", method: "PUT", template: "/entries/{entry_id}/vat", path: (i) => `/entries/${str(i, "entry_id")}/vat`, risk: "write",
      shape: { entry_id: uuid, ...vatFields, reason: z.string().max(500).optional() },
      body: (i) => ({ vat_treatment: i.vat_treatment, vat_rate_bp: i.vat_rate_bp, ...(typeof i.reason === "string" ? { reason: i.reason } : {}) }) as JsonValue,
      preflight: entryOwn },
    { op: "vat_default", method: "PUT", template: "/positions/{position_id}/vat-default", path: (i) => `/positions/${str(i, "position_id")}/vat-default`, risk: "write",
      shape: { position_id: uuid, ...vatFields, input_tax_share_bp: z.number().int().min(0).max(10_000).nullable() },
      body: (i) => ({ vat_treatment: i.vat_treatment, vat_rate_bp: i.vat_rate_bp, input_tax_share_bp: i.input_tax_share_bp }) as JsonValue,
      preflight: positionOwn },
    // Korrekturschleife (Tom 2026-09-23): Beanstandung einer Buchung mit Grund.
    // Erledigt wird sie durch Korrektur, Storno, Beleg oder Rückzug.
    { op: "objection_create", method: "POST", template: "/entries/{entry_id}/objections", path: (i) => `/entries/${str(i, "entry_id")}/objections`, risk: "write", shape: { entry_id: uuid, data }, body: payload, preflight: entryOwn },
    { op: "objections", method: "GET", template: "/entries/{entry_id}/objections", path: (i) => `/entries/${str(i, "entry_id")}/objections`, risk: "read", shape: { entry_id: uuid }, preflight: entryOwn },
    // Die Route kennt nur die Beanstandung; die Buchung gehört in die Eingabe,
    // damit die Vorprüfung die Beanstandung in der Liste dieser Buchung findet.
    { op: "objection_withdraw", method: "POST", template: "/objections/{objection_id}/withdraw", path: (i) => `/objections/${str(i, "objection_id")}/withdraw`, risk: "write", shape: { entry_id: uuid, objection_id: uuid, data: data.optional() }, body: (i) => (i.data ?? {}) as JsonValue,
      preflight: listed("/entries/{entry_id}/objections", (i) => `/entries/${str(i, "entry_id")}/objections`, "objection_id", "Beanstandung") },
  ] },
  "cai.finance.26.cash_report": { source: "cash-report", ops: [
    { op: "list", method: "GET", template: "/clubs/{club_id}/reports/cash", path: (i) => `${club(i)}/reports/cash`, risk: "read", shape: {} },
    { op: "create", method: "POST", template: "/clubs/{club_id}/reports/cash", path: (i) => `${club(i)}/reports/cash`, risk: "write", shape: { data }, body: payload },
    { op: "show", method: "GET", template: "/reports/cash/{report_id}", path: (i) => `/reports/cash/${str(i, "report_id")}`, risk: "read", shape: { report_id: uuid }, preflight: reportOwn },
    { op: "submit", method: "POST", template: "/reports/cash/{report_id}/submit", path: (i) => `/reports/cash/${str(i, "report_id")}/submit`, risk: "write", shape: { report_id: uuid, data: data.optional() }, body: (i) => (i.data ?? {}) as JsonValue, preflight: reportOwn },
    { op: "reject", method: "POST", template: "/reports/cash/{report_id}/reject", path: (i) => `/reports/cash/${str(i, "report_id")}/reject`, risk: "write", shape: { report_id: uuid, data: data.optional() }, body: (i) => (i.data ?? {}) as JsonValue, preflight: reportOwn },
    // Einsicht: die Buchungen des Zeitraums mit Freigabe- und Beanstandungsstand.
    // finanz-fluss v1.1a § 5.2: as=approved (default of an approved report) gives the held rows,
    // as=current the rows now; as=approved on a report not approved answers report_not_approved.
    { op: "entries", method: "GET", template: "/reports/cash/{report_id}/entries", path: (i) => `/reports/cash/${str(i, "report_id")}/entries`, risk: "read", shape: { report_id: uuid, as: z.enum(["approved", "current"]).optional() }, query: (i) => optional(i, ["as"]), preflight: reportOwn },
    // finanz-fluss v1.1a § 5.3: the effects of later changes on the approved report, one row per
    // effect (kind NOTE with effect NONE for a link without money effect).
    { op: "deviations", method: "GET", template: "/reports/cash/{report_id}/deviations", path: (i) => `/reports/cash/${str(i, "report_id")}/deviations`, risk: "read", shape: { report_id: uuid }, preflight: reportOwn },
    // Sammelfreigabe der offenen fremden Buchungen — schreibt sie fest.
    { op: "approve_entries", method: "POST", template: "/reports/cash/{report_id}/approve-entries", path: (i) => `/reports/cash/${str(i, "report_id")}/approve-entries`, risk: "critical", shape: { report_id: uuid, data: data.optional() }, body: (i) => (i.data ?? {}) as JsonValue, preflight: reportOwn },
    // Die Freigabe schreibt die Buchungen des Zeitraums fest.
    { op: "approve", method: "POST", template: "/reports/cash/{report_id}/approve", path: (i) => `/reports/cash/${str(i, "report_id")}/approve`, risk: "critical", shape: { report_id: uuid, data: data.optional() }, body: (i) => (i.data ?? {}) as JsonValue, preflight: reportOwn },
    // Stores a TaxReport on every call — a write, even though it is a GET (16-01 R1-4).
    { op: "tax_report", method: "GET", template: "/clubs/{club_id}/reports/tax", path: (i) => `${club(i)}/reports/tax`, risk: "write", shape: { year }, query: (i) => optional(i, ["year"]), multiDepartment: true },
  ] },
  "cai.finance.27.department_transfer": { source: "department-transfer", ops: [
    { op: "list", method: "GET", template: "/clubs/{club_id}/department-transfers", path: (i) => `${club(i)}/department-transfers`, risk: "read", shape: { status: z.string().max(20).optional() }, query: (i) => optional(i, ["status"]), multiDepartment: true },
    { op: "account_choices", method: "GET", template: "/clubs/{club_id}/department-transfers/account-choices", path: (i) => `${club(i)}/department-transfers/account-choices`, risk: "read", shape: { department_id: uuid }, query: (i) => optional(i, ["department_id"]), multiDepartment: true },
    { op: "show", method: "GET", template: "/clubs/{club_id}/department-transfers/{transfer_id}", path: (i) => `${club(i)}/department-transfers/${str(i, "transfer_id")}`, risk: "read", shape: { transfer_id: uuid }, multiDepartment: true },
    { op: "create", method: "POST", template: "/clubs/{club_id}/department-transfers", path: (i) => `${club(i)}/department-transfers`, risk: "write", shape: { data }, body: payload, multiDepartment: true },
    // buchhaltung-13-04 DC-4: Bestätigen, Ablehnen und Zurückziehen bucht oder
    // beendet eine Umbuchung — mit Vorschau (Betrag, Abteilungen, Zustand).
    ...(["confirm", "reject", "withdraw"] as const).map((step): Op => ({
      op: step, method: "POST", template: `/clubs/{club_id}/department-transfers/{transfer_id}/${step}`, path: (i) => `${club(i)}/department-transfers/${str(i, "transfer_id")}/${step}`,
      risk: "critical", shape: { transfer_id: uuid, data: data.optional() }, body: (i) => (i.data ?? {}) as JsonValue, multiDepartment: true,
    })),
    // finanz-fluss v1.6 § 4 no. 2: a protected reversal (check route, confirmation, receipt).
    { op: "reverse", method: "POST", template: "/clubs/{club_id}/department-transfers/{transfer_id}/reverse", path: (i) => `${club(i)}/department-transfers/${str(i, "transfer_id")}/reverse`, risk: "critical", shape: { transfer_id: uuid, data, receipt_file_id: uuid.optional() }, body: reversalBody, check: reversalInputCheck, previews: "/clubs/{club_id}/department-transfers/{transfer_id}/reverse/check", reads: ACCOUNTS_READ, onRefusal: noteRefusedAfterPreview, multiDepartment: true },
  ] },
  "cai.finance.28.plan_result": { source: "plan-result", ops: [
    { op: "result", method: "GET", template: `${BY_ID}/result`, path: (i) => `${byId(i)}/result`, risk: "read", shape: { plan_id: uuid }, multiDepartment: true },
    // finanz-fluss v1 § 8 with v1.1a: from the result of the year to the change of its money, at
    // as_of (default: end of the plan) and as recorded at as_recorded. Reads only.
    { op: "reconciliation", method: "GET", template: `${BY_ID}/reconciliation`, path: (i) => `${byId(i)}/reconciliation`, risk: "read",
      shape: { plan_id: uuid, as_of: calendarDate.optional(), as_recorded: recordedAt.optional() }, query: (i) => optional(i, ["as_of", "as_recorded"]), multiDepartment: true,
      // finanz-fluss v1.5 § 6 no. 4: no reason of an explained deviation leaves the connector, at
      // every kind; correction_id points to it. Not over the privacy list: reason is a code elsewhere.
      map: withoutDeviationReasons },
    { op: "open_items", method: "GET", template: `${BY_ID}/open-items`, path: (i) => `${byId(i)}/open-items`, risk: "read", shape: { plan_id: uuid } },
    { op: "open_item_create", method: "POST", template: `${BY_ID}/open-items`, path: (i) => `${byId(i)}/open-items`, risk: "write", shape: { plan_id: uuid, data }, body: payload },
    { op: "open_item_update", method: "PATCH", template: `${BY_ID}/open-items/{item_id}`, path: (i) => `${byId(i)}/open-items/${str(i, "item_id")}`, risk: "write", shape: { plan_id: uuid, item_id: uuid, data }, body: payload },
    { op: "open_item_delete", method: "DELETE", template: `${BY_ID}/open-items/{item_id}`, path: (i) => `${byId(i)}/open-items/${str(i, "item_id")}`, risk: "critical", shape: { plan_id: uuid, item_id: uuid } },
    { op: "resolutions", method: "GET", template: `${BY_ID}/resolutions`, path: (i) => `${byId(i)}/resolutions`, risk: "read", shape: { plan_id: uuid } },
    { op: "resolution_create", method: "POST", template: `${BY_ID}/resolutions`, path: (i) => `${byId(i)}/resolutions`, risk: "write", shape: { plan_id: uuid, data }, body: payload },
    { op: "resolution_update", method: "PATCH", template: `${BY_ID}/resolutions/{resolution_id}`, path: (i) => `${byId(i)}/resolutions/${str(i, "resolution_id")}`, risk: "write", shape: { plan_id: uuid, resolution_id: uuid, data }, body: payload },
    { op: "resolution_delete", method: "DELETE", template: `${BY_ID}/resolutions/{resolution_id}`, path: (i) => `${byId(i)}/resolutions/${str(i, "resolution_id")}`, risk: "critical", shape: { plan_id: uuid, resolution_id: uuid } },
  ] },
  "cai.finance.29.procedure_doc": { source: "procedure-doc", ops: [
    { op: "show", method: "GET", template: "/clubs/{club_id}/finance/procedure-documentation", path: (i) => `${club(i)}/finance/procedure-documentation`, risk: "read", shape: {} },
    { op: "version", method: "GET", template: "/clubs/{club_id}/finance/procedure-documentation/versions/{version_no}", path: (i) => `${club(i)}/finance/procedure-documentation/versions/${int(i, "version_no")}`, risk: "read", shape: { version_no: z.number().int().min(1) } },
    { op: "save", method: "POST", template: "/clubs/{club_id}/finance/procedure-documentation", path: (i) => `${club(i)}/finance/procedure-documentation`, risk: "write", shape: { data }, body: payload },
  ] },
  "cai.finance.30.audit_export": { source: "audit-export", ops: [
    { op: "list", method: "GET", template: `${BY_ID}/audit-exports`, path: (i) => `${byId(i)}/audit-exports`, risk: "read", shape: { plan_id: uuid }, multiDepartment: true },
    // Ein übergebener Stand für die Betriebsprüfung — gespeichert, nie gelöscht.
    { op: "create", method: "POST", template: `${BY_ID}/audit-exports`, path: (i) => `${byId(i)}/audit-exports`, risk: "critical", shape: { plan_id: uuid }, body: () => ({}), multiDepartment: true },
    { op: "download", method: "GET", template: `${BY_ID}/audit-exports/{export_id}/download`, path: (i) => `${byId(i)}/audit-exports/${str(i, "export_id")}/download`, risk: "read", shape: { plan_id: uuid, export_id: uuid }, binary: true },
    // finanz-pruefsicherheit v1c § 4-6: the package with receipts (binary, same buffered path and size limit as download) and its issued list.
    { op: "package", method: "GET", template: `${BY_ID}/audit-exports/{export_id}/package`, path: (i) => `${byId(i)}/audit-exports/${str(i, "export_id")}/package`, risk: "read", shape: { plan_id: uuid, export_id: uuid }, binary: true },
    { op: "packages", method: "GET", template: `${BY_ID}/audit-exports/{export_id}/packages`, path: (i) => `${byId(i)}/audit-exports/${str(i, "export_id")}/packages`, risk: "read", shape: { plan_id: uuid, export_id: uuid } },
  ] },
  "cai.finance.31.finance_views": { source: "event-finance|views", ops: [
    // belegerfassung-01/-03: the club's receipt inbox and one receipt (its
    // candidates need the club check first — cai.finance.25).
    { op: "receipt_inbox", method: "GET", template: "/clubs/{club_id}/receipt-scans", path: (i) => `${club(i)}/receipt-scans`, risk: "read", shape: { status: z.string().max(200).optional() }, query: (i) => optional(i, ["status"]), multiDepartment: true, map: receiptRead },
    { op: "receipt_scan", method: "GET", template: "/receipt-scans/{scan_id}", path: (i) => `/receipt-scans/${str(i, "scan_id")}`, risk: "read", shape: { scan_id: uuid }, multiDepartment: true, map: receiptRead },

    { op: "event", method: "GET", template: "/clubs/{club_id}/finance/event/{event_id}", path: (i) => `${club(i)}/finance/event/${str(i, "event_id")}`, risk: "read", shape: { event_id: uuid }, multiDepartment: true },
    { op: "event_reconciliation", method: "GET", template: "/events/{event_id}/finance/reconciliation", path: (i) => `/events/${str(i, "event_id")}/finance/reconciliation`, risk: "read", shape: { event_id: uuid }, multiDepartment: true },
    { op: "series_comparison", method: "GET", template: "/clubs/{club_id}/finance/series/{series_id}/comparison", path: (i) => `${club(i)}/finance/series/${str(i, "series_id")}/comparison`, risk: "read", shape: { series_id: uuid }, multiDepartment: true },
    { op: "department_history", method: "GET", template: "/clubs/{club_id}/finance/department/{target_department_id}/history", path: (i) => `${club(i)}/finance/department/${str(i, "target_department_id")}/history`, risk: "read", shape: { target_department_id: uuid } },
    // buchhaltung-10-01/-04: the choice of a link, the club's event links and the
    // links of one event or place (a place rolls up building ⊃ room ⊃ object).
    { op: "link_options", method: "GET", template: "/clubs/{club_id}/finance/link-options", path: (i) => `${club(i)}/finance/link-options`, risk: "read", shape: { kind: linkTarget.optional() }, query: (i) => optional(i, ["kind"]), multiDepartment: true },
    { op: "event_links", method: "GET", template: "/clubs/{club_id}/finance/event-links", path: (i) => `${club(i)}/finance/event-links`, risk: "read", shape: { conflicts_only: z.boolean().optional() }, query: (i) => optional(i, ["conflicts_only"]), multiDepartment: true },
    { op: "event_link_view", method: "GET", template: "/clubs/{club_id}/finance/event/{event_id}/links", path: (i) => `${club(i)}/finance/event/${str(i, "event_id")}/links`, risk: "read", shape: { event_id: uuid }, multiDepartment: true },
    { op: "location_links", method: "GET", template: "/clubs/{club_id}/finance/location/{kind}/{location_id}/links", path: (i) => `${club(i)}/finance/location/${str(i, "kind")}/${str(i, "location_id")}/links`, risk: "read", shape: { kind: z.enum(["BOOKING_OBJECT", "ROOM", "BUILDING"]), location_id: uuid }, multiDepartment: true },
    // buchhaltung-10-05: the analysis over the years — ranking of a kind and one target
    // (an event is analysed over its series).
    { op: "analysis_ranking", method: "GET", template: "/clubs/{club_id}/finance/analysis/ranking", path: (i) => `${club(i)}/finance/analysis/ranking`, risk: "read", shape: { kind: analysisKind.optional() }, query: (i) => optional(i, ["kind"]), multiDepartment: true },
    { op: "analysis_target", method: "GET", template: "/clubs/{club_id}/finance/analysis/{kind}/{target_id}", path: (i) => `${club(i)}/finance/analysis/${str(i, "kind")}/${str(i, "target_id")}`, risk: "read", shape: { kind: analysisKind, target_id: uuid }, multiDepartment: true },
    { op: "object", method: "GET", template: "/clubs/{club_id}/finance/object/{object_id}", path: (i) => `${club(i)}/finance/object/${str(i, "object_id")}`, risk: "read", shape: { object_id: uuid }, multiDepartment: true },
  ] },
  "cai.finance.32.investment_plan": { source: "investment-plan", ops: [
    { op: "list", method: "GET", template: "/clubs/{club_id}/investment-plans", path: (i) => `${club(i)}/investment-plans`, risk: "read", shape: {} },
    { op: "create", method: "POST", template: "/clubs/{club_id}/investment-plans", path: (i) => `${club(i)}/investment-plans`, risk: "write", shape: { data }, body: payload },
    { op: "show", method: "GET", template: "/investment-plans/{investment_plan_id}", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}`, risk: "read", shape: { investment_plan_id: uuid } },
    // v1.3 B9: the capital fields (available_capital_as_of, _origin, _binding,
    // _contains_project_inflows, _confirmed_cents) travel in data like every other field.
    { op: "update", method: "PATCH", template: "/investment-plans/{investment_plan_id}", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}`, risk: "write", shape: { investment_plan_id: uuid, data }, body: payload, preflight: investmentOwn, check: capitalCheck },
    { op: "delete", method: "DELETE", template: "/investment-plans/{investment_plan_id}", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}`, risk: "critical", shape: { investment_plan_id: uuid }, preflight: investmentOwn },
    ...(["dashboard", "feasibility", "funding-summary", "loan-details"] as const).map((view): Op => ({
      op: view.replace("-", "_"), method: "GET", template: `/investment-plans/{investment_plan_id}/${view}`, path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/${view}`,
      risk: "read", shape: { investment_plan_id: uuid }, preflight: investmentOwn,
      ...(view === "loan-details" ? {} : { map: (value: JsonValue) => planOnly(view, value) }),
    })),
    // finanz-fluss v1 § 2.1 with v1.2: the flow of a project — slices in the budgets, paid and
    // received from the entries; no coverage before the decisions (stage Z4.2).
    { op: "flow", method: "GET", template: "/investment-plans/{investment_plan_id}/flow", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/flow`, risk: "read",
      shape: { investment_plan_id: uuid, as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).optional(), as_recorded: z.string().max(40).optional() },
      query: (i) => optional(i, ["as_of", "as_recorded"]), preflight: investmentOwn,
      // B2 (Gegenlesen 704caf8d..51b24773, 12): the old flow view says it is a plan view.
      map: (value) => planOnly("flow", value) },
    // finanz-fluss v1 § 3 with v1.2 A1/A2: take items and sources over into a club budget —
    // data.preview true shows the positions without writing; once per target, function and plan.
    // Critical: a take-over creates positions and links them (Gegenlesen 1b519f34, 3).
    { op: "take_over", method: "POST", template: "/investment-plans/{investment_plan_id}/take-over", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/take-over`, risk: "critical",
      shape: { investment_plan_id: uuid, data }, body: payload, preflight: takeOverOwn,
      reads: ["/investment-plans/{investment_plan_id}/items", "/investment-plans/{investment_plan_id}/funding-sources", BY_ID] },
    // finanz-fluss v1.3 B2, B8: coverage (the only traffic light), liquidity of the project, the
    // due instalments of the club, the versions of the club-wide flow objects. Club-wide (B10).
    { op: "coverage", method: "GET", template: "/investment-plans/{investment_plan_id}/coverage", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/coverage`, risk: "read", clubWide: true,
      shape: { investment_plan_id: uuid, ...asOfShape, ...includeTexts }, query: (i) => optional(i, ["as_of", "as_recorded"]), preflight: investmentOwn,
      map: coverageView, onNotFound: notYet("Deckung") },
    { op: "liquidity", method: "GET", template: "/investment-plans/{investment_plan_id}/liquidity", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/liquidity`, risk: "read", clubWide: true,
      shape: { investment_plan_id: uuid, ...asOfShape, until: calendarDate.optional(), ...includeTexts }, query: (i) => optional(i, ["as_of", "as_recorded", "until"]), preflight: investmentOwn,
      map: liquidityView, onNotFound: notYet("Liquidität") },
    { op: "loan_instalments", method: "GET", template: "/clubs/{club_id}/finance/loan-instalments", path: (i) => `${club(i)}/finance/loan-instalments`, risk: "read", clubWide: true,
      shape: { ...asOfShape }, query: (i) => optional(i, ["as_of", "as_recorded"]), onNotFound: notYet("Ratenliste") },
    { op: "project_versions", method: "GET", template: "/flow-versions", path: () => "/flow-versions", risk: "read", clubWide: true,
      shape: { investment_plan_id: uuid, object_type: versionTypes, object_id: uuid, ...includeTexts }, query: (i) => ({ object_type: str(i, "object_type"), object_id: str(i, "object_id") }),
      preflight: projectVersionsOwn, reads: ["/funding-cases/{case_id}", "/investment-plans/{investment_plan_id}/loan-details", "/investment-plans/{investment_plan_id}/items"], map: versionsOf },
  ] },
  "cai.finance.33.investment_item": { source: "investment-item", ops: [
    { op: "list", method: "GET", template: "/investment-plans/{investment_plan_id}/items", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/items`, risk: "read", shape: { investment_plan_id: uuid }, preflight: investmentOwn },
    { op: "create", method: "POST", template: "/investment-plans/{investment_plan_id}/items", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/items`, risk: "write", shape: { investment_plan_id: uuid, data }, body: payload, preflight: investmentOwn },
    { op: "update", method: "PATCH", template: "/investment-items/{item_id}", path: (i) => `/investment-items/${str(i, "item_id")}`, risk: "write", shape: { investment_plan_id: uuid, item_id: uuid, data }, body: payload,
      preflight: listed("/investment-plans/{investment_plan_id}/items", (i) => `/investment-plans/${str(i, "investment_plan_id")}/items`, "item_id", "Investitionsposten", (i) => `/investment-plans/${str(i, "investment_plan_id")}`) },
    { op: "delete", method: "DELETE", template: "/investment-items/{item_id}", path: (i) => `/investment-items/${str(i, "item_id")}`, risk: "critical", shape: { investment_plan_id: uuid, item_id: uuid },
      preflight: listed("/investment-plans/{investment_plan_id}/items", (i) => `/investment-plans/${str(i, "investment_plan_id")}/items`, "item_id", "Investitionsposten", (i) => `/investment-plans/${str(i, "investment_plan_id")}`) },
    // finanz-fluss v1 § 4.1 with v1.2 A3: completion of an item (a linked item completes only here).
    ...(["complete", "reopen"] as const).map((step): Op => ({
      op: step, method: "POST", template: `/investment-items/{item_id}/${step}`, path: (i) => `/investment-items/${str(i, "item_id")}/${step}`, risk: "write",
      shape: { investment_plan_id: uuid, item_id: uuid, data }, body: payload, ...(step === "complete" ? { check: completeCheck } : {}),
      preflight: listed("/investment-plans/{investment_plan_id}/items", (i) => `/investment-plans/${str(i, "investment_plan_id")}/items`, "item_id", "Investitionsposten", (i) => `/investment-plans/${str(i, "investment_plan_id")}`),
    })),
    // finanz-fluss v1.3 B1: final costs of a completed item, later or corrected (complete takes
    // data.final_cost_cents too). Club-wide (B10).
    { op: "final_cost", method: "PATCH", template: "/investment-items/{item_id}/final-cost", path: (i) => `/investment-items/${str(i, "item_id")}/final-cost`, risk: "write", clubWide: true,
      shape: { investment_plan_id: uuid, item_id: uuid, final_cost_cents: z.number().int().min(0), reason: z.string().trim().min(1).max(500) },
      body: (i) => ({ final_cost_cents: int(i, "final_cost_cents"), reason: str(i, "reason") }) as JsonValue, preflight: itemOfPlan },
  ] },
  "cai.finance.34.investment_funding": { source: "investment-funding", ops: [
    { op: "list", method: "GET", template: "/investment-plans/{investment_plan_id}/funding-sources", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/funding-sources`, risk: "read", shape: { investment_plan_id: uuid }, preflight: investmentOwn },
    { op: "create", method: "POST", template: "/investment-plans/{investment_plan_id}/funding-sources", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/funding-sources`, risk: "write", shape: { investment_plan_id: uuid, data }, body: payload, preflight: investmentOwn },
    ...([["update", "PATCH", "write"], ["delete", "DELETE", "critical"]] as const).map(([step, method, risk]): Op => ({
      op: step, method, template: "/funding-sources/{source_id}", path: (i) => `/funding-sources/${str(i, "source_id")}`, risk,
      shape: { investment_plan_id: uuid, source_id: uuid, ...(step === "update" ? { data } : {}) }, ...(step === "update" ? { body: payload } : {}),
      preflight: listed("/investment-plans/{investment_plan_id}/funding-sources", (i) => `/investment-plans/${str(i, "investment_plan_id")}/funding-sources`, "source_id", "Finanzierungsquelle", (i) => `/investment-plans/${str(i, "investment_plan_id")}`),
    })),
    { op: "loan_show", method: "GET", template: "/funding-sources/{source_id}/loan-detail", path: (i) => `/funding-sources/${str(i, "source_id")}/loan-detail`, risk: "read", shape: { investment_plan_id: uuid, source_id: uuid },
      preflight: listed("/investment-plans/{investment_plan_id}/funding-sources", (i) => `/investment-plans/${str(i, "investment_plan_id")}/funding-sources`, "source_id", "Finanzierungsquelle", (i) => `/investment-plans/${str(i, "investment_plan_id")}`) },
    { op: "loan_create", method: "POST", template: "/funding-sources/{source_id}/loan-detail", path: (i) => `/funding-sources/${str(i, "source_id")}/loan-detail`, risk: "write", shape: { investment_plan_id: uuid, source_id: uuid, data }, body: payload,
      preflight: listed("/investment-plans/{investment_plan_id}/funding-sources", (i) => `/investment-plans/${str(i, "investment_plan_id")}/funding-sources`, "source_id", "Finanzierungsquelle", (i) => `/investment-plans/${str(i, "investment_plan_id")}`) },
    { op: "loan_update", method: "PATCH", template: "/loan-details/{detail_id}", path: (i) => `/loan-details/${str(i, "detail_id")}`, risk: "write", shape: { investment_plan_id: uuid, detail_id: uuid, data }, body: payload,
      preflight: listed("/investment-plans/{investment_plan_id}/loan-details", (i) => `/investment-plans/${str(i, "investment_plan_id")}/loan-details`, "detail_id", "Darlehen", (i) => `/investment-plans/${str(i, "investment_plan_id")}`) },
    // finanz-fluss v1.3 B4, B5: the funding case of a grant and its decisions. Decisions are never
    // changed or deleted; a correction is a decision of its own (corrects_decision_id). Writing
    // is critical: a decision opens the repayment as an open item of the club plan.
    { op: "funding_case_create", method: "POST", template: "/investment-plans/{investment_plan_id}/funding-sources/{source_id}/funding-case",
      path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/funding-sources/${str(i, "source_id")}/funding-case`, risk: "critical", clubWide: true,
      shape: { investment_plan_id: uuid, source_id: uuid, data }, body: payload, preflight: fundingCaseCreateOwn, map: (value) => withoutPersons(value) },
    { op: "funding_case_show", method: "GET", template: "/funding-cases/{case_id}", path: (i) => `/funding-cases/${str(i, "case_id")}`, risk: "read", clubWide: true,
      shape: { case_id: uuid, ...asOfShape }, query: (i) => optional(i, ["as_of", "as_recorded"]), preflight: caseOwn, map: answerOf("id", "case_id", "Fördervorgang") },
    { op: "funding_case_update", method: "PATCH", template: "/funding-cases/{case_id}", path: (i) => `/funding-cases/${str(i, "case_id")}`, risk: "critical", clubWide: true,
      shape: { case_id: uuid, data }, body: payload, preflight: caseOwn, map: answerOf("id", "case_id", "Fördervorgang") },
    { op: "decisions", method: "GET", template: "/funding-cases/{case_id}/decisions", path: (i) => `/funding-cases/${str(i, "case_id")}/decisions`, risk: "read", clubWide: true,
      shape: { case_id: uuid }, preflight: caseOwn, map: decisionsOf },
    // data.idempotency_key is the decision's own key (B5): a repeat answers the first decision.
    { op: "decision_create", method: "POST", template: "/funding-cases/{case_id}/decisions", path: (i) => `/funding-cases/${str(i, "case_id")}/decisions`, risk: "critical", clubWide: true,
      shape: { case_id: uuid, data }, body: payload, check: decisionCheck, preflight: caseOwn, keepsKeyAfterSend: true, noRedirect: true,
      reads: "/clubs/{club_id}/finance-plans", map: decisionOf },
    // finanz-fluss v1.3 B6, B7: schedule of a loan and booking or assigning one instalment.
    { op: "loan_schedule", method: "GET", template: "/loan-details/{detail_id}/schedule", path: (i) => `/loan-details/${str(i, "detail_id")}/schedule`, risk: "read", clubWide: true,
      shape: { investment_plan_id: uuid, detail_id: uuid, ...asOfShape }, query: (i) => optional(i, ["as_of", "as_recorded"]), preflight: loanOfPlan,
      map: answerOf("loan_detail_id", "detail_id", "Tilgungsplan"), onNotFound: notYet("Tilgungsplan") },
    { op: "instalment_book", method: "POST", template: "/loan-details/{detail_id}/instalments/{no}/book", path: (i) => `/loan-details/${str(i, "detail_id")}/instalments/${int(i, "no")}/book`, risk: "critical", clubWide: true,
      shape: { investment_plan_id: uuid, detail_id: uuid, no: z.number().int().min(1).max(1200), data }, body: payload, check: instalmentCheck, preflight: instalmentOwn,
      reads: [ACCOUNTS, ENTRY, "/loan-details/{detail_id}/schedule", "/clubs/{club_id}/finance-plans"], keepsKeyAfterSend: true, noRedirect: true, map: instalmentOf },
  ] },
  "cai.finance.35.investment_scenario": { source: "investment-scenario", ops: [
    { op: "list", method: "GET", template: "/investment-plans/{investment_plan_id}/scenarios", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/scenarios`, risk: "read", shape: { investment_plan_id: uuid }, preflight: investmentOwn },
    { op: "create", method: "POST", template: "/investment-plans/{investment_plan_id}/scenarios", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/scenarios`, risk: "write", shape: { investment_plan_id: uuid, data }, body: payload, preflight: investmentOwn },
    { op: "from_template", method: "POST", template: "/investment-plans/{investment_plan_id}/scenarios/from-template", path: (i) => `/investment-plans/${str(i, "investment_plan_id")}/scenarios/from-template`, risk: "write", shape: { investment_plan_id: uuid, data: data.optional() }, body: (i) => (i.data ?? {}) as JsonValue, preflight: investmentOwn },
    { op: "show", method: "GET", template: "/scenarios/{scenario_id}", path: (i) => `/scenarios/${str(i, "scenario_id")}`, risk: "read", shape: { scenario_id: uuid }, preflight: scenarioOwn },
    { op: "update", method: "PATCH", template: "/scenarios/{scenario_id}", path: (i) => `/scenarios/${str(i, "scenario_id")}`, risk: "write", shape: { scenario_id: uuid, data }, body: payload, preflight: scenarioOwn },
    { op: "delete", method: "DELETE", template: "/scenarios/{scenario_id}", path: (i) => `/scenarios/${str(i, "scenario_id")}`, risk: "critical", shape: { scenario_id: uuid }, preflight: scenarioOwn },
    { op: "auto_generate", method: "POST", template: "/scenarios/{scenario_id}/auto-generate", path: (i) => `/scenarios/${str(i, "scenario_id")}/auto-generate`, risk: "write", shape: { scenario_id: uuid, data: data.optional() }, body: (i) => (i.data ?? {}) as JsonValue, preflight: scenarioOwn },
    { op: "cashflow_list", method: "GET", template: "/scenarios/{scenario_id}/cashflow-entries", path: (i) => `/scenarios/${str(i, "scenario_id")}/cashflow-entries`, risk: "read", shape: { scenario_id: uuid }, preflight: scenarioOwn },
    { op: "cashflow_create", method: "POST", template: "/scenarios/{scenario_id}/cashflow-entries", path: (i) => `/scenarios/${str(i, "scenario_id")}/cashflow-entries`, risk: "write", shape: { scenario_id: uuid, data }, body: payload, preflight: scenarioOwn },
    ...([["cashflow_update", "PATCH", "write"], ["cashflow_delete", "DELETE", "critical"]] as const).map(([step, method, risk]): Op => ({
      op: step, method, template: "/cashflow-entries/{entry_id}", path: (i) => `/cashflow-entries/${str(i, "cashflow_entry_id")}`, risk,
      shape: { scenario_id: uuid, cashflow_entry_id: uuid, ...(step === "cashflow_update" ? { data } : {}) }, ...(step === "cashflow_update" ? { body: payload } : {}),
      preflight: {
        template: "/scenarios/{scenario_id}/cashflow-entries",
        check: async (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => {
          await scenarioOwn.check(input, context, client);
          const rows = await request(client, context, "GET", `/scenarios/${str(input, "scenario_id")}/cashflow-entries`);
          const id = str(input, "cashflow_entry_id");
          if (!(Array.isArray(rows) && rows.some((row) => row !== null && typeof row === "object" && !Array.isArray(row) && row.id === id))) {
            throw createConnectorError({ code: "TENANT_MISMATCH", message: "Cashflow-Eintrag: Die Kennung gehört nicht zu diesem Szenario.", request_id: context.request_id, retryable: false });
          }
        },
      },
    })),
  ] },
  // Budget im Organigramm (budget-organigramm-04): Baum, Rahmen, Abrechnung,
  // Rubrikenkatalog und Aufteilen eines Postens. Baum und Abrechnung tragen
  // von Natur aus mehrere Abteilungen; der Dienst filtert sie schon nach dem
  // Recht des Menschen.
  "cai.finance.36.budget_organigram": { source: "budget-organigram", ops: [
    { op: "tree", method: "GET", template: `${BY_ID}/budget-tree`, path: (i) => `${byId(i)}/budget-tree`, risk: "read", shape: { plan_id: uuid }, multiDepartment: true },
    // Ein Rahmen nach dem Aktivieren ist ein Nachtrag mit Grund — er bleibt im Verlauf.
    { op: "frame_set", method: "PUT", template: `${BY_ID}/frames/{node_kind}/{node_id}`, path: (i) => `${byId(i)}/frames/${str(i, "node_kind")}/${str(i, "node_id")}`, risk: "critical", shape: { plan_id: uuid, node_kind: nodeKind, node_id: nodeId, data }, body: payload, multiDepartment: true },
    { op: "frame_versions", method: "GET", template: `${BY_ID}/frames/{node_kind}/{node_id}/versions`, path: (i) => `${byId(i)}/frames/${str(i, "node_kind")}/${str(i, "node_id")}/versions`, risk: "read", shape: { plan_id: uuid, node_kind: nodeKind, node_id: nodeId }, multiDepartment: true },
    { op: "statement", method: "GET", template: `${BY_ID}/budget-statement/{node_kind}/{node_id}`, path: (i) => `${byId(i)}/budget-statement/${str(i, "node_kind")}/${str(i, "node_id")}`, risk: "read", shape: { plan_id: uuid, node_kind: nodeKind, node_id: nodeId }, multiDepartment: true },
    // Der Katalog einer Abteilung trägt die geerbten Rubriken ihrer Vorfahren
    // mit deren department_id — daher ohne Abteilungsabgleich der Antwort; die
    // Abteilung der Eingabe gleicht der ToolSet gegen den Grant ab.
    { op: "rubrics", method: "GET", template: "/clubs/{club_id}/departments/{department_id}/budget-rubrics", path: rubricsPath, risk: "read", shape: { department_id: uuid }, multiDepartment: true },
    { op: "rubric_create", method: "POST", template: "/clubs/{club_id}/departments/{department_id}/budget-rubrics", path: rubricsPath, risk: "write", shape: { department_id: uuid, data }, body: payload },
    // Ändern und Löschen: die Rubrik muss im Katalog der genannten Abteilung
    // stehen UND ihr gehören — eine geerbte fällt in der Vorprüfung durch.
    { op: "rubric_update", method: "PATCH", template: "/budget-rubrics/{rubric_id}", path: (i) => `/budget-rubrics/${str(i, "rubric_id")}`, risk: "write", shape: { department_id: uuid, rubric_id: uuid, data }, body: payload, preflight: rubricOwn },
    { op: "rubric_delete", method: "DELETE", template: "/budget-rubrics/{rubric_id}", path: (i) => `/budget-rubrics/${str(i, "rubric_id")}`, risk: "critical", shape: { department_id: uuid, rubric_id: uuid }, preflight: rubricOwn },
    // Aufteilen: Unterposten und Eigenanteil in einer Transaktion des Dienstes.
    { op: "position_split", method: "PUT", template: "/positions/{position_id}/split", path: (i) => `/positions/${str(i, "position_id")}/split`, risk: "write", shape: { position_id: uuid, data }, body: payload, preflight: positionOwn, multiDepartment: true },
  ] },
  // Saison und Haushaltsjahr (budget-saison-03): die Saison als Budgetsicht über
  // die Haushaltspläne. Sie hängt an keinem Plan, deshalb eine eigene Aktion;
  // der Saisonbaum ist wie der Haushaltsbaum schon nach dem Recht gefiltert.
  "cai.finance.37.budget_season": { source: "budget-season", ops: [
    { op: "seasons", method: "GET", template: "/clubs/{club_id}/budget-seasons", path: (i) => `${club(i)}/budget-seasons`, risk: "read", shape: {}, multiDepartment: true },
    { op: "season_tree", method: "GET", template: "/clubs/{club_id}/budget-seasons/{season_start}/tree", path: (i) => `${seasonPath(i)}/tree`, risk: "read", shape: { season_start: seasonStart }, multiDepartment: true },
    // Ein Saisonrahmen ist eine beschlossene Zahl — Vorschau mit alt, neu und Grund.
    { op: "season_frame_set", method: "PUT", template: "/clubs/{club_id}/budget-seasons/{season_start}/frames/{node_kind}/{node_id}", path: (i) => `${seasonPath(i)}/frames/${str(i, "node_kind")}/${str(i, "node_id")}`, risk: "critical", shape: { season_start: seasonStart, node_kind: nodeKind, node_id: nodeId, data }, body: payload, multiDepartment: true },
    { op: "season_frame_versions", method: "GET", template: "/clubs/{club_id}/budget-seasons/{season_start}/frames/{node_kind}/{node_id}/versions", path: (i) => `${seasonPath(i)}/frames/${str(i, "node_kind")}/${str(i, "node_id")}/versions`, risk: "read", shape: { season_start: seasonStart, node_kind: nodeKind, node_id: nodeId }, multiDepartment: true },
    // Der Vorschlag des Haushaltsrahmens schreibt nie (D31).
    { op: "frame_proposal", method: "GET", template: `${BY_ID}/frames/{node_kind}/{node_id}/proposal`, path: (i) => `${byId(i)}/frames/${str(i, "node_kind")}/${str(i, "node_id")}/proposal`, risk: "read", shape: { plan_id: uuid, node_kind: nodeKind, node_id: nodeId }, multiDepartment: true },
  ] },
  // Buchung im Detail (buchhaltung-13-04): eine Buchung mit Zeitleiste,
  // Kostenverlauf und den erlaubten Aktionen, dazu die offenen Punkte des
  // Menschen. Beides nur lesend; der Dienst filtert nach seinem Recht.
  // bereich-als-sicht-04: der Zeitraum einer Abteilung, ihre Sicht über ein
  // Fenster, Rahmen je Fenster, Abrechnung und Posten im Fenster (02). Eigene
  // Aktion, weil der Zeitraum an keinem Plan hängt.
  "cai.finance.39.budget_period": { source: "budget-period", ops: [
    { op: "show", method: "GET", template: PERIOD, path: periodPath, risk: "read", shape: { node_kind: nodeKind.optional(), node_id: nodeId }, multiDepartment: true, prepare: (i, c, cl) => periodDefaults(i, c, cl) },
    { op: "set", method: "PUT", template: PERIOD, path: periodPath, risk: "critical", shape: { node_kind: nodeKind.optional(), node_id: nodeId, data }, body: payload, multiDepartment: true, prepare: (i, c, cl) => periodDefaults(i, c, cl) },
    { op: "tree", method: "GET", template: `${PERIOD}/{window_start}/tree`, path: (i) => `${windowPath(i)}/tree`, risk: "read", shape: { node_kind: nodeKind.optional(), node_id: nodeId, window_start: windowStart.optional() }, multiDepartment: true, prepare: (i, c, cl) => periodDefaults(i, c, cl, true) },
    // Ein Rahmen je Fenster ist eine beschlossene Zahl — Vorschau mit alt, neu und Grund.
    { op: "frame_set", method: "PUT", template: `${PERIOD}/{window_start}/frames/{frame_kind}/{frame_id}`, path: (i) => `${windowPath(i)}/frames/${str(i, "frame_kind")}/${str(i, "frame_id")}`, risk: "critical", shape: { node_kind: nodeKind.optional(), node_id: nodeId, window_start: windowStart.optional(), frame_kind: nodeKind, frame_id: nodeId, data }, body: payload, multiDepartment: true, prepare: (i, c, cl) => periodDefaults(i, c, cl, true) },
    { op: "frame_versions", method: "GET", template: `${PERIOD}/{window_start}/frames/{frame_kind}/{frame_id}/versions`, path: (i) => `${windowPath(i)}/frames/${str(i, "frame_kind")}/${str(i, "frame_id")}/versions`, risk: "read", shape: { node_kind: nodeKind.optional(), node_id: nodeId, window_start: windowStart.optional(), frame_kind: nodeKind, frame_id: nodeId }, multiDepartment: true, prepare: (i, c, cl) => periodDefaults(i, c, cl, true) },
    { op: "statement", method: "GET", template: `${PERIOD}/{window_start}/statement`, path: (i) => `${windowPath(i)}/statement`, risk: "read", shape: { node_kind: nodeKind.optional(), node_id: nodeId, window_start: windowStart.optional() }, multiDepartment: true, prepare: (i, c, cl) => periodDefaults(i, c, cl, true) },
    // D49: ein Teil je berührtem Haushalt — die Vorschau nennt die Teile.
    { op: "window_position_create", method: "POST", template: `${PERIOD}/{window_start}/positions`, path: (i) => `${windowPath(i)}/positions`, risk: "critical", shape: { node_kind: nodeKind.optional(), node_id: nodeId, window_start: windowStart.optional(), data }, body: payload, multiDepartment: true, prepare: (i, c, cl) => periodDefaults(i, c, cl, true) },
    { op: "window_position_update", method: "PATCH", template: "/clubs/{club_id}/budget-positions/groups/{window_group_id}", path: (i) => `${club(i)}/budget-positions/groups/${str(i, "window_group_id")}`, risk: "critical", shape: { window_group_id: uuid, data }, body: payload, multiDepartment: true },
  ] },
  // Datenhoheit Stufe 2 (comvenio-tools …/datenhoheit/stufe-2-kryptovertrag.md §7):
  // the CLI's own device key and the unlock of the club (D-04, D-08). The club secret
  // travels only in `unlock`, as `secret`, straight to the finance-service: the
  // operation is inline (no write safety, so neither the input nor its hash is
  // stored), its answer carries only the time, and a refusal only a reviewed code.
  // `unlock` changes no record — it fills the service's process memory for this
  // user — and a reading member (view_finances) needs it as much as a treasurer,
  // so it is a read with finance.read.
  "cai.finance.40.crypto": { source: "crypto", ops: [
    { op: "status", method: "GET", template: "/finance-crypto/clubs/{club_id}/status", path: (i) => `/finance-crypto${club(i)}/status`, risk: "read", shape: {} },
    { op: "devices", method: "GET", template: "/finance-crypto/me/devices", path: () => "/finance-crypto/me/devices", risk: "read", shape: {} },
    { op: "device_register", method: "POST", template: "/finance-crypto/me/devices", path: () => "/finance-crypto/me/devices", risk: "write", access: "own_device", shape: { label: deviceLabel, public_key: publicKey }, body: (i) => ({ kind: "cli", label: str(i, "label"), public_key: str(i, "public_key"), club_id: str(i, "club_id") }) },
    // Decision 2026-12-07: revoking ends the finance access of a device — a critical write
    // with preview and confirmation; the preview reads the own devices to name it.
    { op: "device_revoke", method: "DELETE", template: "/finance-crypto/me/devices/{device_id}", path: (i) => `/finance-crypto/me/devices/${str(i, "device_id")}`, risk: "critical", access: "own_device", shape: { device_id: uuid }, reads: "/finance-crypto/me/devices" },
    { op: "grant_mine", method: "GET", template: "/finance-crypto/clubs/{club_id}/grants/mine", path: (i) => `/finance-crypto${club(i)}/grants/mine`, risk: "read", shape: { device_id: uuid }, query: (i) => ({ kind: "device", device_id: str(i, "device_id") }) },
    { op: "unlock", method: "POST", template: "/finance-crypto/clubs/{club_id}/unlock", path: (i) => `/finance-crypto${club(i)}/unlock`, risk: "read", shape: { secret: clubSecret }, body: (i) => ({ secret: str(i, "secret") }), map: unlockAnswer },
    // Contract finance-key-grant-cli v1 § 2: a treasurer gives a waiting device access to the club
    // key. Club context only. waiting_devices reads the access list and passes only the waiting
    // devices; grant_add is critical: its preview reads the same list and names person and device,
    // and the confirmation is bound to the whole input (grant_id, device_id, wrapped).
    { op: "waiting_devices", method: "GET", template: "/finance-crypto/clubs/{club_id}/members-with-access", path: (i) => `/finance-crypto${club(i)}/members-with-access`, risk: "read", shape: {}, clubWide: true, map: waitingDevicesAnswer },
    { op: "grant_add", method: "POST", template: "/finance-crypto/clubs/{club_id}/grants", path: (i) => `/finance-crypto${club(i)}/grants`, risk: "critical", clubWide: true,
      shape: { grant_id: uuid, user_id: uuid, device_id: uuid, wrapped: wrappedGrant }, reads: "/finance-crypto/clubs/{club_id}/members-with-access",
      body: (i) => ({ id: str(i, "grant_id"), kind: "device", user_id: str(i, "user_id"), device_id: str(i, "device_id"), wrapped: str(i, "wrapped") }),
      keepsKeyAfterSend: true, noRedirect: true, map: grantAnswer },
  ] },
  "cai.finance.38.entry_detail": { source: "entry-detail", ops: [
    { op: "entry", method: "GET", template: "/entries/{entry_id}/detail", path: (i) => `/entries/${str(i, "entry_id")}/detail`, risk: "read", shape: { entry_id: uuid }, preflight: entryOwn },
    { op: "open_items", method: "GET", template: "/clubs/{club_id}/finance/open-items", path: (i) => `${club(i)}/finance/open-items`, risk: "read", shape: { plan_id: uuid.optional() }, query: (i) => optional(i, ["plan_id"]), multiDepartment: true },
  ] },
  // Contract steuerprofil v1 §§ 1 and 3.3. The profile belongs to the club, not to a
  // department: no department_id in the input, hidden in a department context (finding 5).
  "cai.finance.42.tax_profile": { source: "tax-profile", ops: [
    { op: "list", method: "GET", template: "/clubs/{club_id}/tax-profiles", path: (i) => `${club(i)}/tax-profiles`, risk: "read", shape: {}, clubWide: true, map: maskTaxProfile },
    // A year without its own profile answers the latest earlier one (stored = false).
    { op: "show", method: "GET", template: TAX_PROFILE, path: taxProfilePath, risk: "read", shape: { year: taxYear }, clubWide: true, map: maskTaxProfile },
    // Replaceable by the next set and logged by the service — no preview, like the finance
    // settings and the tax sphere of a position. It does not recalculate: the answer warns
    // recalculate_needed while open entries of the year carry a VAT statement. It reads the
    // stored profile of the year first and keeps what the caller did not name.
    { op: "set", method: "PUT", template: TAX_PROFILE, path: taxProfilePath, risk: "write", shape: { year: taxYear, ...taxProfileFields }, clubWide: true, check: taxProfileCheck, keepsKeyAfterSend: true, noRedirect: true,
      preflight: { template: TAX_PROFILE, check: mergeStoredTaxProfile }, body: taxProfileBody, ifMatch: taxProfileMarkOf, map: taxProfileAnswer },
    // Rewrites vat_cents and input_tax_cents of every open entry of the year with a VAT
    // statement, one version per changed entry. A critical write with preview and confirmation —
    // a deliberate deviation from v1 § 7 („umkehrbar, mit Vorschau“): the preview reads the
    // profile and the exact counters of the service's preview and binds the confirmation to its
    // token; the run sends the token (steuerprofil v2 § 3.7).
    // Once sent, the key keeps the POST: a new preview and a second confirmation with the same
    // key replay the unknown outcome instead of recalculating again (review 1edc32a6, finding 1).
    { op: "recalculate", method: "POST", template: `${TAX_PROFILE}/recalculate`, path: (i) => `${taxProfilePath(i)}/recalculate`, risk: "critical", shape: { year: taxYear }, clubWide: true, reads: TAX_PROFILE, previews: `${TAX_PROFILE}/recalculate`, keepsKeyAfterSend: true, noRedirect: true, body: recalculationBody },
  ] },
  // Contract steuerprofil v1 § 2: rates, limits and allowances with their validity — law, not
  // data of a club: the sign-in suffices, no finance right, also in a department context.
  "cai.finance.43.tax_values": { source: "tax-values", ops: [
    { op: "list", method: "GET", template: "/tax-values", path: () => "/tax-values", risk: "read", access: "signed_in", shape: { on: day.optional() }, query: (i) => optional(i, ["on"]) },
  ] },
  // Contract steuerprofil v2.5 § H.1/§ H.2: what D15 would change on the reversals of the club —
  // per pair the old and the new effective day and the balance days, cash reports and plan ends
  // in between. Reads only, no preview. The service asks „Finanzen verwalten“ club-wide: the
  // report reads every account and plan of the club and prepares a change of data.
  "cai.finance.45.payment_date_probe": { source: "payment-date-probe", ops: [
    { op: "report", method: "GET", template: PAYMENT_DATE_PROBE, path: (i) => `${club(i)}/finance/payment-dates/d15-probe`, risk: "read", access: "manage", clubWide: true,
      shape: paymentDateProbeShape, query: (i) => optional(i, ["money_account_id", "plan_id", "only_changed", "after_reversal_entry_id", "limit"]) },
  ] },
  // Contract finance-payment-notes-cli v1 §§ 1–2: the payment day of one entry and its chain of
  // notes. Club context only (§ 1): the department of an entry follows today's department of a
  // team, so a department proof in the connector would be unsafe. show reads with view_finances;
  // set and note are critical — set makes the origin ENTERED for good, a link is never deleted.
  // Every write: preflight with the positive club check (§ 4.1), a positive-list answer with its
  // mandatory id and payment fields (§ 4.2), the key kept after sending (§ 4.4).
  "cai.finance.46.payment_date": { source: "payment-date", ops: [
    { op: "show", method: "GET", template: ENTRY, path: entryPath, risk: "read", clubWide: true, shape: PAYMENT_DATE_SHAPES.show, map: entryAnswer("show") },
    { op: "set", method: "PUT", template: `${ENTRY}/payment-date`, path: (i) => `${entryPath(i)}/payment-date`, risk: "critical", clubWide: true,
      shape: PAYMENT_DATE_SHAPES.set, body: bodyOf(["payment_date", "reason"]), preflight: { template: ENTRY, check: PREFLIGHT.entry },
      keepsKeyAfterSend: true, noRedirect: true, map: entryAnswer("set") },
    { op: "note", method: "POST", template: `${ENTRY}/payment-date-correction`, path: (i) => `${entryPath(i)}/payment-date-correction`, risk: "critical", clubWide: true,
      shape: PAYMENT_DATE_SHAPES.note, check: (i, c) => paymentNotesCheck("cai.finance.46.payment_date", "note", i, c),
      // finanz-fluss v1.4 § 3: the preview reads the check route (writes nothing); the confirmed
      // note carries confirmed_closed_plan_ids of that preview, never an input.
      body: noteBody(PAYMENT_DATE_NOTE_FIELDS), previews: `${ENTRY}/payment-date-correction/check`, reads: ACCOUNTS,
      // finanz-fluss v1.5 § 6 no. 3: a receipt or cash refusal after the preview means the state changed.
      preflight: { template: ENTRY, check: PREFLIGHT.entryNote }, keepsKeyAfterSend: true, noRedirect: true, onRefusal: noteRefusedAfterPreview, map: entryAnswer("note") },
  ] },
  // Contract finance-payment-notes-cli v1 § 2.2: the payment groups. Club context only (§ 1): a
  // note of a reversed group writes at its group of reversals too. Every group operation proves
  // the club of the group and that its account stands in the club's account list (§ 4.1). No
  // list: the group of an entry is named by cai.finance.46 show (document_group_id).
  "cai.finance.47.document_group": { source: "document-group", ops: [
    { op: "show", method: "GET", template: GROUP, path: groupPath, risk: "read", clubWide: true, shape: DOCUMENT_GROUP_SHAPES.show,
      reads: ACCOUNTS, verify: verifyGroupShow, map: groupAnswer("show") },
    { op: "create", method: "POST", template: "/clubs/{club_id}/document-groups", path: (i) => `${club(i)}/document-groups`, risk: "critical", clubWide: true,
      shape: DOCUMENT_GROUP_SHAPES.create, body: bodyOf(["money_account_id", "payment_date", "entry_ids", "group_total_cents"]),
      preflight: { template: ENTRY, check: PREFLIGHT.create }, reads: ACCOUNTS, ...groupWrite, map: groupAnswer("create") },
    { op: "add", method: "POST", template: `${GROUP}/entries`, path: (i) => `${groupPath(i)}/entries`, risk: "critical", clubWide: true,
      shape: DOCUMENT_GROUP_SHAPES.add, body: bodyOf(["entry_ids", "confirm_payment_date"]),
      preflight: { template: GROUP, check: PREFLIGHT.groupEntries }, reads: GROUP_READS, ...groupWrite, map: groupAnswer("add") },
    { op: "replace", method: "PUT", template: `${GROUP}/entries`, path: (i) => `${groupPath(i)}/entries`, risk: "critical", clubWide: true,
      shape: DOCUMENT_GROUP_SHAPES.replace, body: bodyOf(["entry_ids", "confirm_payment_date", "reason"]),
      preflight: { template: GROUP, check: PREFLIGHT.groupEntries }, reads: GROUP_READS, ...groupWrite, map: groupAnswer("replace") },
    // Write, not critical: the member keeps day and origin and can join again (§ 2.2).
    { op: "remove", method: "DELETE", template: `${GROUP}/entries/{entry_id}`, path: (i) => `${groupPath(i)}/entries/${str(i, "entry_id")}`, risk: "write", clubWide: true,
      shape: DOCUMENT_GROUP_SHAPES.remove, preflight: { template: GROUP, check: PREFLIGHT.groupEntry }, reads: GROUP_READS, ...groupWrite, map: groupAnswer("remove") },
    { op: "dissolve", method: "POST", template: `${GROUP}/dissolve`, path: (i) => `${groupPath(i)}/dissolve`, risk: "critical", clubWide: true,
      shape: DOCUMENT_GROUP_SHAPES.dissolve, body: bodyOf(["reason"]), preflight: { template: GROUP, check: PREFLIGHT.group }, reads: GROUP_READS, ...groupWrite, map: groupAnswer("dissolve") },
    { op: "approve", method: "POST", template: `${GROUP}/approve`, path: (i) => `${groupPath(i)}/approve`, risk: "critical", clubWide: true,
      shape: DOCUMENT_GROUP_SHAPES.approve, body: bodyOf(["note"]), preflight: { template: GROUP, check: PREFLIGHT.group }, reads: GROUP_READS, ...groupWrite, map: groupAnswer("approve") },
    // The answer is the new group of reversals of exactly this group (§ 4.2).
    { op: "reverse", method: "POST", template: `${GROUP}/reverse`, path: (i) => `${groupPath(i)}/reverse`, risk: "critical", clubWide: true,
      // finanz-fluss v1.6 § 2.9 no. 2, § 4 no. 2: one confirmation and one receipt for the whole group.
      shape: DOCUMENT_GROUP_SHAPES.reverse, body: noteBody(DOCUMENT_GROUP_REVERSE_FIELDS), previews: `${GROUP}/reverse/check`,
      preflight: { template: GROUP, check: PREFLIGHT.group }, reads: GROUP_READS, ...groupWrite, onRefusal: noteRefusedAfterPreview, map: groupAnswer("reverse") },
    { op: "note", method: "POST", template: `${GROUP}/payment-date-correction`, path: (i) => `${groupPath(i)}/payment-date-correction`, risk: "critical", clubWide: true,
      shape: DOCUMENT_GROUP_SHAPES.note, check: (i, c) => paymentNotesCheck("cai.finance.47.document_group", "note", i, c),
      body: noteBody(DOCUMENT_GROUP_NOTE_FIELDS), previews: `${GROUP}/payment-date-correction/check`,
      preflight: { template: GROUP, check: PREFLIGHT.groupNote }, reads: GROUP_READS, ...groupWrite, onRefusal: noteRefusedAfterPreview, map: groupAnswer("note") },
  ] },
  // Contract finance-audit-assignment v1 § 3, § 8: a member is assigned one budget year to audit.
  // Club context only; the service lets only the club-wide write right (manage_finances,
  // manage_club_settings) list, create and end, so a read needs the same right as a write.
  // GET /mine and the reading as an auditor are not part of the CLI (§ 8). v2 § 12: the same for a
  // person without an account (kind LINK); no session over the audit link in the CLI.
  "cai.finance.48.audit_assignment": { source: "audit-assignment", ops: [
    { op: "list", method: "GET", template: AUDIT_ASSIGNMENTS, path: auditAssignments, risk: "read", access: "manage", clubWide: true,
      // v2 § 14 no. 2: without kinds the service names only the assignments with an account.
      shape: { include_ended: z.boolean().optional(), kinds: z.array(z.enum(["ACCOUNT", "LINK"])).min(1).max(2).optional() },
      query: (i) => ({ ...optional(i, ["include_ended"]), ...kindsQuery(i) }), keeps: AUDIT_SUMMARY_KEEPS, map: auditAnswer(auditLinkRow) },
    // Critical: the person reads the whole year (figures, bookings, receipts) until valid_until.
    // v2 § 8.2: either user_id (a member) or auditor with appointment_basis (a person without an account).
    { op: "create", method: "POST", template: AUDIT_ASSIGNMENTS, path: auditAssignments, risk: "critical", clubWide: true,
      shape: {
        finance_plan_id: uuid, user_id: uuid.optional(), valid_until: calendarDate,
        auditor: z.object({ name: z.string().max(400), email: z.string().max(400) }).strict().optional(),
        appointment_basis: z.string().max(2_000).optional(), confirm_similar_name: z.boolean().optional(),
      },
      check: auditCreateCheck,
      // v1.3 § 5: the preview reads the candidates (independence) and the plan (period_end) for may_confirm.
      // v2 § 12: for a person without an account the plan and the four-eyes setting.
      reads: [`${AUDIT_PLAN}/audit-candidates`, AUDIT_PLAN, "/clubs/{club_id}/finance-settings"],
      body: auditCreateBody, keepsKeyAfterSend: true, noRedirect: true, onRefusal: auditCreateRefused, map: auditAnswer(auditLinkIssued) },
    // Critical like grant_revoke: it ends the person's access to the year for good (a new
    // assignment is needed, and key grants of the club are revoked with it, § 7).
    { op: "end", method: "POST", template: `${AUDIT_ASSIGNMENT_ID}/end`, path: (i) => `${auditAssignmentPath(i)}/end`, risk: "critical", clubWide: true,
      shape: { assignment_id: uuid }, body: () => ({}), keepsKeyAfterSend: true, noRedirect: true, map: auditAnswer(auditLinkClosed) },
    // v1.4 § 2.5: send the notice again (at most 3 times; 409 audit_assignment_ended, 429 audit_notice_limit).
    // Critical like end: it sends an e-mail to a person, and the confirmation names it.
    { op: "notice", method: "POST", template: `${AUDIT_ASSIGNMENT_ID}/notice`, path: (i) => `${auditAssignmentPath(i)}/notice`, risk: "critical", clubWide: true,
      shape: { assignment_id: uuid }, body: () => ({}), keepsKeyAfterSend: true, noRedirect: true, map: auditAnswer(auditLinkClosed) },
    // v2 § 2.2 no. 6: a new link and a new code; the old ones and every session end (at most 5 times).
    { op: "reissue", method: "POST", template: `${AUDIT_ASSIGNMENT_ID}/link/reissue`, path: (i) => `${auditAssignmentPath(i)}/link/reissue`, risk: "critical", clubWide: true,
      shape: { assignment_id: uuid }, check: auditCodeCheck, body: () => ({}), keepsKeyAfterSend: true, noRedirect: true, map: auditAnswer(auditLinkIssued) },
    // v2 § 2.2 no. 10, both kinds: the service ends the row and makes a new one; link and devices go over.
    { op: "extend", method: "POST", template: `${AUDIT_ASSIGNMENT_ID}/extend`, path: (i) => `${auditAssignmentPath(i)}/extend`, risk: "critical", clubWide: true,
      shape: { assignment_id: uuid, valid_until: calendarDate }, body: (i) => ({ valid_until: str(i, "valid_until") }), keepsKeyAfterSend: true, noRedirect: true, map: auditAnswer(auditLinkRow) },
    // v2 § 5 no. 5: ends the access of one device of a person without an account for good.
    { op: "device_remove", method: "DELETE", template: `${AUDIT_ASSIGNMENT_ID}/devices/{device_id}`, path: (i) => `${auditAssignmentPath(i)}/devices/${str(i, "device_id")}`, risk: "critical", clubWide: true,
      shape: { assignment_id: uuid, device_id: uuid }, keepsKeyAfterSend: true, noRedirect: true },
    // v2 § 7.4: the protocol of the access; single lines only when the assignment allows them.
    { op: "access_summary", method: "GET", template: `${AUDIT_ASSIGNMENT_ID}/access-summary`, path: (i) => `${auditAssignmentPath(i)}/access-summary`, risk: "read", access: "manage", clubWide: true,
      shape: { assignment_id: uuid }, keeps: AUDIT_SUMMARY_KEEPS },
    { op: "access_events", method: "GET", template: `${AUDIT_ASSIGNMENT_ID}/access-events`, path: (i) => `${auditAssignmentPath(i)}/access-events`, risk: "read", access: "manage", clubWide: true,
      shape: { assignment_id: uuid, before: recordedAt.optional(), limit: z.number().int().min(1).max(200).optional(), kinds: z.array(enumWord).min(1).max(30).optional() },
      query: (i) => ({ ...optional(i, ["before", "limit"]), ...kindsQuery(i) }), keeps: AUDIT_EVENTS_KEEPS, map: auditEventsAnswer },
    // v1.3 § 1.6: who can be chosen and whether they are independent; the same right as the list.
    { op: "candidates", method: "GET", template: `${AUDIT_PLAN}/audit-candidates`, path: auditCandidates, risk: "read", access: "manage", clubWide: true,
      shape: { finance_plan_id: uuid }, map: auditCandidatesAnswer },
  ] },
  // Contract steuerprofil v2.4 § C: the clarification cases are made by the service; there is no
  // POST to create and no DELETE. Reading needs the finance right (view_finances included); resolve
  // and reopen the right to manage. resolve ends a case by hand for good-faith evidence (the cause
  // in the data stays and the profile conflict with it): critical, with preview and confirmation.
  // The case is bound to the revision the person saw (seen_revision, § C.5): a stale one is 409.
  "cai.finance.49.tax_clarification": { source: "tax-clarification", ops: [
    { op: "list", method: "GET", template: TAX_CLARIFICATIONS, path: taxClarifications, risk: "read", clubWide: true,
      shape: { period: clarificationPeriod.optional(), status: enumWord.optional() }, query: (i) => optional(i, ["period", "status"]), map: withoutTaxPersons },
    { op: "show", method: "GET", template: TAX_CLARIFICATION, path: taxClarification, risk: "read", clubWide: true, shape: { clarification_id: uuid }, map: withoutTaxPersons },
    { op: "versions", method: "GET", template: `${TAX_CLARIFICATION}/versions`, path: (i) => `${taxClarification(i)}/versions`, risk: "read", clubWide: true, shape: { clarification_id: uuid }, map: withoutTaxPersons },
    { op: "resolve", method: "POST", template: `${TAX_CLARIFICATION}/resolve`, path: (i) => `${taxClarification(i)}/resolve`, risk: "critical", clubWide: true,
      shape: { clarification_id: uuid, seen_revision: z.number().int(), status: enumWord, resolution_reference: noteText.nullable().optional(), evidence_file_id: uuid.nullable().optional(), reason: noteText.nullable().optional() },
      body: bodyOf(["seen_revision", "status", "resolution_reference", "evidence_file_id", "reason"]), keepsKeyAfterSend: true, noRedirect: true, map: withoutTaxPersons },
    { op: "reopen", method: "POST", template: `${TAX_CLARIFICATION}/reopen`, path: (i) => `${taxClarification(i)}/reopen`, risk: "write", clubWide: true,
      shape: { clarification_id: uuid, seen_revision: z.number().int(), reason: noteText.nullable().optional() },
      body: bodyOf(["seen_revision", "reason"]), keepsKeyAfterSend: true, noRedirect: true, map: withoutTaxPersons },
  ] },
  // Contract steuerprofil v2 § 5: declarations towards the tax office (waiver, permission for cash
  // accounting, filing order, § 23a election, …). Writing changes the tax profile of every year the
  // declaration acts on, but is replaceable by the next write: a write without preview. DELETE
  // deletes softly and removes the effect of the declaration: critical, with confirmation. update
  // reads the stored declaration first (PUT replaces it); the file number leaves only shortened.
  "cai.finance.50.tax_declaration": { source: "tax-declaration", ops: [
    { op: "list", method: "GET", template: TAX_DECLARATIONS, path: taxDeclarations, risk: "read", clubWide: true, shape: {}, map: taxDeclarationAnswer },
    { op: "show", method: "GET", template: TAX_DECLARATION, path: taxDeclaration, risk: "read", clubWide: true, shape: { declaration_id: uuid }, map: taxDeclarationAnswer },
    { op: "create", method: "POST", template: TAX_DECLARATIONS, path: taxDeclarations, risk: "write", clubWide: true, shape: declarationShape,
      body: bodyOf(declarationFields), keepsKeyAfterSend: true, noRedirect: true, map: taxDeclarationAnswer },
    { op: "update", method: "PUT", template: TAX_DECLARATION, path: taxDeclaration, risk: "write", clubWide: true, shape: declarationUpdateShape, preflight: declarationOwn,
      body: bodyOf(declarationFields), keepsKeyAfterSend: true, noRedirect: true, map: taxDeclarationAnswer },
    { op: "delete", method: "DELETE", template: TAX_DECLARATION, path: taxDeclaration, risk: "critical", clubWide: true, shape: { declaration_id: uuid }, keepsKeyAfterSend: true, noRedirect: true },
  ] },
  // Contract steuerprofil v2.2 § A: the input tax allocation keys of a year (v2 § 7). The routes are
  // read with view_finances, written with the right to manage. finalize fixes the final share of
  // the annual reconciliation and the key can no longer be changed, deleted or finalized again:
  // critical, with confirmation, like delete (it ends the use of the key; a used key is refused).
  "cai.finance.51.input_tax_key": { source: "input-tax-key", ops: [
    { op: "list", method: "GET", template: TAX_KEYS, path: taxKeys, risk: "read", clubWide: true, shape: { year: z.number().int().optional() }, query: (i) => optional(i, ["year"]), map: withoutTaxPersons },
    { op: "show", method: "GET", template: TAX_KEY, path: taxKey, risk: "read", clubWide: true, shape: { key_id: uuid }, map: withoutTaxPersons },
    { op: "turnover_suggestion", method: "GET", template: `${TAX_KEY}/turnover-suggestion`, path: (i) => `${taxKey(i)}/turnover-suggestion`, risk: "read", clubWide: true, shape: { key_id: uuid }, map: withoutTaxPersons },
    { op: "create", method: "POST", template: TAX_KEYS, path: taxKeys, risk: "write", clubWide: true, shape: keyShape,
      body: bodyOf(keyFields), keepsKeyAfterSend: true, noRedirect: true, map: withoutTaxPersons },
    { op: "update", method: "PUT", template: TAX_KEY, path: taxKey, risk: "write", clubWide: true, shape: keyUpdateShape, preflight: keyOwn,
      body: bodyOf(keyFields), keepsKeyAfterSend: true, noRedirect: true, map: withoutTaxPersons },
    { op: "delete", method: "DELETE", template: TAX_KEY, path: taxKey, risk: "critical", clubWide: true, shape: { key_id: uuid }, keepsKeyAfterSend: true, noRedirect: true },
    { op: "finalize", method: "POST", template: `${TAX_KEY}/finalize`, path: (i) => `${taxKey(i)}/finalize`, risk: "critical", clubWide: true,
      shape: { key_id: uuid, share_bp: z.number().int() }, body: bodyOf(["share_bp"]), keepsKeyAfterSend: true, noRedirect: true, map: withoutTaxPersons },
  ] },
};

// ── Definitionen, Schemas, Handler ───────────────────────────────────────
function gate(risk: Risk): K14ExecutionGate { return risk === "read" ? "inline" : risk === "critical" ? "confirmation" : "write_safety"; }
function actionRisk(risk: Risk): ActionRisk { return risk === "read" ? "read" : risk === "critical" ? "critical_write" : "reversible_write"; }
function scopes(op: Pick<Op, "risk" | "access">): OAuthScope[] { return [op.access === "signed_in" ? "club.read" : op.risk === "read" ? "finance.read" : "finance.write"]; }

function operationDefinition(op: Op): K14OperationDefinition {
  return {
    operation: op.op,
    required_scopes: scopes(op),
    permission_policy: policy(op),
    risk_class: actionRisk(op.risk),
    execution_gate: gate(op.risk),
    // The purpose follows the risk, not the method: a GET that stores
    // something (tax_report) is a mutation (16-01 R2-2).
    backend_routes: [
      ...(op.preflight ? [route("GET", op.preflight.template, "preflight")] : []),
      ...(op.reads === undefined ? [] : (typeof op.reads === "string" ? [op.reads] : op.reads).map((path) => route("GET", path, "preflight"))),
      ...(op.previews ? [route("POST", op.previews, "preflight")] : []),
      route(op.method, op.template, op.risk === "read" ? "read" : "mutation"),
    ],
    external_effect: op.risk === "read" ? "none" : "comvenio_private",
  };
}

export const HUB_ACTION_DEFINITIONS: Readonly<Record<string, K14ActionDefinition>> = Object.freeze(Object.fromEntries(
  Object.entries(ACTIONS).map(([id, spec]) => [id, {
    action_id: id as K14ActionId,
    domain: "finance",
    source_action: spec.source,
    source_path: "src/commands/finance.ts",
    operations: Object.freeze(Object.fromEntries(spec.ops.map((op) => [op.op, operationDefinition(op)]))),
    publication_state: "implemented",
    blocker: null,
  } satisfies K14ActionDefinition]),
));

// Typed output of cai.finance.40.crypto: every answer of the key routes, nothing open
// (open-output ratchet, BUG da6abb50). Strict variants, so an answer that fits none of
// them is refused instead of passed through.
const isoTime = z.string().max(64);
const cryptoGrant = z.object({ id: uuid, kind: z.enum(["passkey", "device", "recovery"]), user_id: uuid.nullable(), device_id: uuid.nullable(), created_at: isoTime.nullable() }).strip();
const cryptoDevice = z.object({ id: uuid, user_id: uuid, kind: z.enum(["cli", "mobile", "browser"]), label: z.string().max(120), public_key: z.string().max(200), created_at: isoTime.nullable() }).strip();
// The confirmation of device_revoke (decision 2026-12-07): the device the preview read and
// what the revocation ends — no key material, the public key stays out.
const DEVICE_REVOCATION_EFFECT = z.object({
  type: z.enum(["backend_mutation", "device_revocation"]), action_id: z.literal("cai.finance.40.crypto"), operation: z.literal("device_revoke"),
  target: z.string().max(64), external_effect: z.enum(["none", "comvenio_private", "comvenio_public"]),
  device_id: uuid.nullable(), device_read: z.boolean(), label: z.string().max(120).nullable(), kind: z.enum(["cli", "mobile", "browser"]).nullable(),
  created_at: isoTime.nullable(), ends_finance_access: z.literal(true),
}).partial().strip();
// The confirmation of grant_add (finance-key-grant-cli v1 § 2): the person and the waiting device
// the preview read — never the sealed grant, never the public key.
const DEVICE_GRANT_EFFECT = z.object({
  type: z.enum(["backend_mutation", "device_grant"]), action_id: z.literal("cai.finance.40.crypto"), operation: z.literal("grant_add"),
  target: z.string().max(64), external_effect: z.enum(["none", "comvenio_private", "comvenio_public"]),
  grant_id: uuid, device_id: uuid, user_id: uuid, device_read: z.literal(true), label: z.string().max(120).nullable(), kind: z.enum(["cli", "mobile", "browser"]).nullable(),
  created_at: isoTime.nullable(), opens_finance_access: z.literal(true),
}).partial().strip();
const CRYPTO_OUTPUT = z.union([
  z.object({
    confirmation_required: z.literal(true),
    preview: z.object({
      preview_id: uuid, confirmation_token: z.string().min(32).max(512), action_id: z.literal("cai.finance.40.crypto"), operation: z.literal("device_revoke"),
      subject: z.string().max(64), summary: z.literal("crypto: device_revoke"), effects: z.array(DEVICE_REVOCATION_EFFECT).max(10),
      safe_summary: z.string().min(1).max(1000).optional(), expires_at: isoTime,
    }).strip(),
  }).strip(),
  z.object({
    confirmation_required: z.literal(true),
    preview: z.object({
      preview_id: uuid, confirmation_token: z.string().min(32).max(512), action_id: z.literal("cai.finance.40.crypto"), operation: z.literal("grant_add"),
      subject: z.string().max(64), summary: z.literal("crypto: grant_add"), effects: z.array(DEVICE_GRANT_EFFECT).max(10),
      safe_summary: z.string().min(1).max(1000).optional(), expires_at: isoTime,
    }).strip(),
  }).strip(),
  z.object({ club_id: uuid, set_up: z.boolean(), public_key: z.string().max(200).nullable(), unlocked: z.boolean(), unlocked_until: isoTime.nullable(), can_set_up: z.boolean(), deferred_pending: z.number().int().min(0), my_grants: z.array(cryptoGrant).max(100) }).strict(),
  z.object({ devices: z.array(cryptoDevice).max(100) }).strict(),
  z.object({ waiting_devices: z.array(cryptoDevice).max(100) }).strict(),
  z.object({ grants: z.array(cryptoGrant.extend({ salt: z.string().max(200).nullable(), wrapped: z.string().max(4096) }).strip()).max(20) }).strict(),
  z.object({ unlocked_until: isoTime.nullable(), deferred_pending: z.number().int().min(0) }).strict(),
  z.object({ deleted: z.literal(true) }).strict(),
  cryptoDevice,
  // grant_add: the new grant, without wrapped (strict: a grant answer with `wrapped` is refused).
  z.object({ id: uuid, kind: z.literal("device"), user_id: uuid, device_id: uuid, created_at: isoTime.nullable().optional() }).strict(),
]);
// Typed outputs of steuerprofil v1: TaxProfileRead (updated_by is dropped by the privacy
// filter), the recalculation counts, the confirmation preview of recalculate and the rows of
// the tax values. Warnings and keys are codes, never sentences.
const code = (max: number) => z.string().regex(new RegExp(`^[A-Za-z][A-Za-z0-9_]{0,${max - 1}}$`, "u"));
const count = z.number().int().min(0);
// The enums of an answer stay open for the values contract v2 brings (NOT_ENTREPRENEUR,
// EXEMPT, OUTSIDE_HUB, …): a code, never a sentence. Tax number and VAT id only masked.
const enumCode = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/u);
const masked = z.string().regex(/^\.\.\.[\s\S]{0,4}$/u);
// A timestamp, with or without offset, as the service writes it — never free text (fourth
// reading 4). A pattern, not `format: date-time`: the exported schema must take the form
// without offset too (fifth reading 4).
// The pattern bounds the calendar itself — the days of each month, 29 February only in a leap
// year (divisible by 4; a century only when divisible by 400) — and hour, minute and second, so
// the exported schema refuses the same values as the local check (review 1edc32a6, finding 5).
const CALENDAR_DAY = "(?:\\d{4}-(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])"
  + "|\\d{4}-(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)"
  + "|\\d{4}-02-(?:0[1-9]|1\\d|2[0-8])"
  + "|(?:\\d{2}(?:0[48]|[2468][048]|[13579][26])|(?:[02468][048]|[13579][26])00)-02-29)";
const TIMESTAMP_PATTERN = new RegExp(`^${CALENDAR_DAY}T(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d{1,9})?)?(?:Z|[+-](?:[01]\\d|2[0-3]):[0-5]\\d)?$`, "u");
const timestamp = z.string().regex(TIMESTAMP_PATTERN);
const share = z.number().int().min(0).max(10_000);
const TAX_PROFILE_READ = z.object({
  club_id: uuid, year: taxYear, legal_form: enumCode, nonprofit: z.boolean(), vat_regime: enumCode,
  small_business_opt_out_since: z.number().int().nullable().optional(), input_tax: enumCode.nullable().optional(),
  input_tax_share_bp: share.nullable().optional(), filing_period: enumCode, profit_method: enumCode,
  tax_number: masked.nullable().optional(), vat_id: masked.nullable().optional(),
  stored: z.boolean(), source_year: taxYear, warnings: z.array(code(64)).max(20), updated_at: timestamp.nullable().optional(),
  // set: what was kept from the stored profile of the year, and what an inherited one held.
  kept_from_stored: z.array(z.enum(OPTIONAL_TAX_FIELDS)).max(4).optional(),
  not_carried_over: z.object({
    source_year: taxYear.nullable(), fields: z.array(z.enum(OPTIONAL_TAX_FIELDS)).max(4),
    values: z.object({ small_business_opt_out_since: z.number().int().optional(), input_tax_share_bp: z.number().int().optional(), tax_number: masked.optional(), vat_id: masked.optional() }).strict(),
  }).strict().optional(),
}).strip();
const TAX_RECALCULATION_EFFECT = z.object({
  type: z.enum(["backend_mutation", "vat_recalculation"]), action_id: z.literal("cai.finance.42.tax_profile"), operation: z.literal("recalculate"),
  target: z.string().max(64), external_effect: z.enum(["none", "comvenio_private", "comvenio_public"]),
  year: taxYear, profile_read: z.boolean(), profile_found: z.boolean(), stored: z.boolean().nullable(), source_year: taxYear.nullable(),
  profile_updated_at: timestamp.nullable(), vat_regime: enumCode.nullable(), input_tax: enumCode.nullable(), input_tax_share_bp: share.nullable(),
  entries: z.literal("open_entries_with_vat_treatment"), locked_entries_skipped: z.boolean(), reversals_follow_across_years: z.boolean(),
  writes_vat_versions: z.boolean(), gross_amounts_unchanged: z.boolean(),
  // steuerprofil v2 § 3.6/3.7: the exact counters of the service's preview and what they bind to.
  would_recalculate: count, unchanged: count, locked_skipped: count, cross_year_reversals: count,
  profile_etag: z.string().regex(/^t\d{4}-p(?:\d+|none)-s(?:\d{4}|none)-r\d+-f\d+$/u).max(80), data_revision: count,
}).partial().strip();
const TAX_PROFILE_OUTPUT = z.union([
  z.object({
    confirmation_required: z.literal(true),
    preview: z.object({
      preview_id: uuid, confirmation_token: z.string().min(32).max(512), action_id: z.literal("cai.finance.42.tax_profile"), operation: z.literal("recalculate"),
      subject: z.string().max(64), summary: z.literal("tax-profile: recalculate"), effects: z.array(TAX_RECALCULATION_EFFECT).max(10),
      safe_summary: z.string().min(1).max(1000), affected_known: z.literal(false).optional(), affected_count: count.optional(), expires_at: isoTime,
    }).strip(),
  }).strip(),
  z.object({ recalculated: count, unchanged: count, locked_skipped: count }).strip(),
  TAX_PROFILE_READ,
  z.array(TAX_PROFILE_READ).max(1100),
]);
const TAX_VALUES_OUTPUT = z.array(z.object({
  key: code(64), value: z.number().int(), valid_from: day, valid_until: day.nullable(),
  source: z.string().max(300),
  // The explanation the value carries in the service's table of legal values.
  note: z.string().max(2000).nullable().optional(),
}).strip()).max(1000);
// Typed output of steuerprofil v2.5 § H.1 (PaymentDateProbe of the service): ids, days, amounts,
// counts and fixed words only — no person field, no free text, so nothing is masked. A pair
// without its original carries null where no new day can be found. Cash reports and carry-over
// plans of a pair are not bounded: § H.1 asks for all of them, and `limit` counts pairs, so a
// bound here would drop a whole valid answer (Gegenlesen a1da7de6, 2).
const calendarDay = z.string().regex(new RegExp(`^${CALENDAR_DAY}$`, "u"));
const PROBE_REPORT = z.object({ cash_report_id: uuid, report_status: enumCode, effects: z.array(z.enum(["TOTALS", "OPENING", "CLOSING"])).max(3) }).strip();
const PROBE_PAIR = z.object({
  original_entry_id: uuid, reversal_entry_id: uuid, money_account_id: uuid.nullable(),
  original_booking_date: calendarDay.nullable(), reversal_booking_date: calendarDay,
  old_effective_date: calendarDay, new_effective_date: calendarDay.nullable(), amount_cents: z.number().int(),
  changed: z.boolean().nullable(), original_locked: z.boolean().nullable(), reversal_locked: z.boolean(),
  original_missing: z.boolean(), missing_reason: z.enum(["NOT_FOUND", "DELETED"]).nullable(),
  balance_days: z.object({ from: calendarDay, to: calendarDay }).strip().nullable(),
  cash_reports: z.array(PROBE_REPORT).nullable(),
  carry_over_plan_ids: z.array(uuid).nullable(),
}).strip();
const PAYMENT_DATE_PROBE_OUTPUT = z.object({
  club_id: uuid,
  generated_at: timestamp,
  filter: z.object({ money_account_id: uuid.nullable(), plan_id: uuid.nullable(), only_changed: z.boolean() }).strip(),
  sums: z.object({
    pairs: count, pairs_changed: count, cents_changed: count, locked_pairs: count, missing_originals: count,
    accounts: count, cash_reports: count, approved_cash_reports: count, carry_over_plans: count,
  }).strip(),
  pairs: z.array(PROBE_PAIR).max(500),
  next_after_reversal_entry_id: uuid.nullable(),
}).strip();
// Typed outputs of finance-payment-notes-cli v1 § 4.2: exactly the positive list, strict — a key
// beyond it fails the schema, so no free text and no person id leaves the connector. The preview
// carries ids, days, amounts, codes and a label of the account, never its name, a reason or a note.
const PAYMENT_HEAD = z.object({
  id: uuid, kind: enumCode, chain_no: z.number().int().min(1), payment_date: calendarDay.nullable(),
  supersedes_id: uuid.nullable(), group_correction_id: uuid.nullable(), created_at: timestamp,
}).strict();
const PAYMENT_DATE_VIEW = z.object({
  entry_id: uuid, booking_date: calendarDay, payment_date: calendarDay, payment_date_origin: enumCode, payment_date_unconfirmed: z.boolean(),
  document_group_id: uuid.nullable(), head: PAYMENT_HEAD.nullable(), reversal_of_entry_id: uuid.nullable(), reversed_by_entry_id: uuid.nullable(),
}).strict();
const DOCUMENT_GROUP_VIEW = z.object({
  group_id: uuid, club_id: uuid, plan_id: uuid.nullable(), money_account_id: uuid.nullable(), state: enumCode, fixed: z.boolean(),
  payment_date: calendarDay.nullable(), effective_payment_date: calendarDay.nullable(), payment_cents: z.number().int(),
  group_total_cents: z.number().int().nullable(), entries: z.array(uuid).max(1000), former_entries: z.array(uuid).max(1000).nullable(),
  reversal_group_of: uuid.nullable(), group_correction_id: uuid.nullable(),
}).strict();
const ENTRY_FACTS = z.object({
  entry_id: uuid, journal_number: z.number().int().nullable(), amount_cents: z.number().int(), booking_date: calendarDay.nullable(),
  payment_date: calendarDay.nullable(), payment_date_origin: enumCode.nullable(), payment_date_unconfirmed: z.boolean(),
  head: z.object({ id: uuid, kind: enumCode.nullable(), chain_no: z.number().int(), payment_date: calendarDay.nullable() }).strict().nullable(),
  document_group_id: uuid.nullable(), locked: z.boolean(),
}).strict();
const GROUP_FACTS = z.object({
  group_id: uuid, state: enumCode.nullable(), fixed: z.boolean(), money_account_id: uuid.nullable(), account_label: z.string().max(80),
  payment_date: calendarDay.nullable(), effective_payment_date: calendarDay.nullable(), payment_cents: z.number().int(),
  group_total_cents: z.number().int().nullable(), group_correction_id: uuid.nullable(), reversal_group_of: uuid.nullable(), members: z.array(ENTRY_FACTS).max(1000),
}).strict();
const noteKindOut = z.enum(["DAY", "CLARIFICATION", "WITHDRAWAL"]);
// finanz-fluss v1.4 § 3 no. 1: the closed plans a note touches, from the check route, without free text.
const CLOSED_PERIOD = z.object({
  plan_id: uuid, year: z.number().int().min(1900).max(2999), department_id: uuid.nullable(), period_start: calendarDay, period_end: calendarDay,
  closed_at: isoTime, audit_state: z.enum(["NOT_AUDITED", "IN_PROGRESS", "AUDITED"]), audit_confirmations: count, audit_required: count,
  // finanz-fluss v1.6 § 2.10 no. 2, § 2.11: OPENING names a closed following year whose opening changes.
  money_account_id: uuid, direction: z.enum(["INTO", "OUT_OF", "WITHIN", "OPENING"]), amount_cents: z.number().int(), entry_ids: z.array(uuid).min(1).max(1000),
  // finanz-fluss v1.5 § 4 no. 2: only from a service after v1.5.
  money_account_kind: z.enum(["BANK", "CASH", "PAYMENT_PROVIDER"]).optional(), receipt_required: z.boolean().optional(),
}).strict();
const closedFields = {
  closed_periods: z.array(CLOSED_PERIOD).max(MAX_CLOSED_PERIODS).optional(), closed_plan_ids: z.array(uuid).max(1000).optional(),
  // v1.5 § 6 no. 2: the full tax note of the service, a fixed sentence (§ 4 no. 3).
  tax_note: z.string().max(2000).nullable().optional(),
};
function paymentNotesOutput(actionId: string, source: string, operations: readonly [string, ...string[]], read: z.ZodType): z.ZodType {
  const base = z.object({ type: z.literal("backend_mutation"), action_id: z.literal(actionId), operation: z.enum(operations), target: z.string().max(64), external_effect: z.enum(["none", "comvenio_private", "comvenio_public"]) }).strict();
  const change = actionId === "cai.finance.46.payment_date"
    ? z.object({
      type: z.literal("payment_date_change"), entry: ENTRY_FACTS, partner: ENTRY_FACTS.nullable(), new_payment_date: calendarDay.nullable(),
      kind: noteKindOut.nullable(), supersedes_id: uuid.nullable(), origin_becomes_entered: z.boolean(), never_deleted: z.boolean(), ...closedFields,
    }).strict()
    : z.object({
      type: z.literal("document_group_change"), group: GROUP_FACTS.nullable(), other_group: GROUP_FACTS.nullable(), account_label: z.string().max(80).nullable(),
      joining: z.array(ENTRY_FACTS).max(25), leaving: z.array(uuid).max(1000), new_payment_date: calendarDay.nullable(), kind: noteKindOut.nullable(),
      final: z.boolean(), fixes_open_members: z.boolean(), origin_becomes_entered: z.boolean(), never_deleted: z.boolean(), ...closedFields,
      // finanz-fluss v1.6 F-28: a receipt of a group reversal the service before v1.6 cannot store.
      receipt_stored: z.literal(false).optional(),
    }).strict();
  return z.union([
    z.object({
      confirmation_required: z.literal(true),
      preview: z.object({
        preview_id: uuid, confirmation_token: z.string().min(32).max(512), action_id: z.literal(actionId), operation: z.enum(operations),
        // The fixed "<area>: <operation>" of buildK14Preview, never a sentence of the service.
        subject: z.string().max(64), summary: z.enum(operations.map((operation) => `${source}: ${operation}`) as [string, ...string[]]), effects: z.array(z.union([base, change])).max(10),
        safe_summary: z.string().min(1).max(1000), affected_count: count.optional(), expires_at: isoTime,
      }).strip(),
    }).strip(),
    read,
  ]);
}
const PAYMENT_DATE_OUTPUT = paymentNotesOutput("cai.finance.46.payment_date", "payment-date", ["set", "note"], PAYMENT_DATE_VIEW);
const DOCUMENT_GROUP_OUTPUT = paymentNotesOutput("cai.finance.47.document_group", "document-group", ["create", "add", "replace", "dissolve", "approve", "reverse", "note"], DOCUMENT_GROUP_VIEW);
// Typed output of finance-audit-assignment v1 § 3: the answer of the service without the person
// who assigned (created_by falls to the privacy filter). plan_label is the name of the plan.
// has_finance_right keeps its name; finance_right_note says in words what true means.
// v2 § 7.4 no. 2, § 8.2: the summary of the access, the link (the code only beside link_code_note,
// after create or reissue) and the person without an account. created_by_name falls to the
// privacy filter like created_by.
const auditDeviceState = z.enum(["NONE", "PENDING", "APPROVED"]).nullable().optional();
const AUDIT_ACCESS_SUMMARY = z.object({
  // v2.2 § 5 no. 11: once the protocol is deleted after its period, purged_at names the day and the count is empty, never 0.
  purged_at: timestamp.nullable().optional(), redeem_count: count.nullable(), first_redeemed_at: timestamp.nullable().optional(), last_redeemed_at: timestamp.nullable().optional(), last_access_at: timestamp.nullable().optional(),
  device_state: auditDeviceState, device_waiting_since: timestamp.nullable().optional(), device_approved_at: timestamp.nullable().optional(),
  device_approved_by_name: z.string().max(400).nullable().optional(), labeled: z.boolean(), labeled_at: timestamp.nullable().optional(), remark_count: count,
}).strip();
const AUDIT_ACCESS_EVENTS = z.object({
  detail_visible: z.boolean(), detail_note: z.literal(DETAIL_HELD_BACK_NOTE).optional(), summary: AUDIT_ACCESS_SUMMARY,
  events: z.array(z.object({
    id: uuid, audit_assignment_id: uuid, at: timestamp, kind: enumCode, route: z.string().max(400).nullable().optional(), target_id: uuid.nullable().optional(),
    status: z.number().int().nullable().optional(), session_id: uuid.nullable().optional(),
    // The keys the protocol writes (§ 7.2); the figures of a year or a text are never among them.
    // reason is a word of the independence or the error code of a service that did not answer (v2.1 § 7 no. 2).
    details: z.object({
      matched: z.boolean().nullable(), independent: z.boolean().nullable(), reason: z.string().regex(/^[A-Za-z0-9_]{1,80}$/u).nullable(), attempts_left: count.nullable(), end_reason: enumCode.nullable(),
      bundle_sha256: z.string().max(64).nullable(), manifest_sha256: z.string().max(64).nullable(), with_receipts: z.boolean().nullable(), bytes: count.nullable(),
      device_id: uuid.nullable(), by: uuid.nullable(), remark_id: uuid.nullable(),
    }).partial().strip().nullable().optional(),
  }).strip()).max(200),
}).strip();
const AUDIT_ASSIGNMENT = z.object({
  id: uuid, club_id: uuid, finance_plan_id: uuid, plan_year: z.number().int().min(1900).max(2999), plan_label: z.string().max(200).nullable().optional(),
  // v2 § 14 no. 1: empty for a person without an account.
  user_id: uuid.nullable(), valid_until: calendarDay, active: z.boolean(), has_finance_right: z.boolean(), finance_right_note: z.literal(FINANCE_RIGHT_NOTE).optional(),
  created_at: timestamp, ended_by: uuid.nullable().optional(), ended_at: timestamp.nullable().optional(),
  // v1.3 § 1.5: independence as of the request; v1.4 § 2.6: the state of the notice (list) and
  // what the call itself did (create, end, notice). QUEUED means accepted, not delivered.
  // The v2 service answers create, end, notice and extend of an account with null.
  independent: z.boolean().nullable().optional(), not_independent_reason: z.enum(["FINANCE_RIGHT", "BOOKED", "CLOSED"]).nullable().optional(),
  notice_created_state: z.enum(["PENDING", "QUEUED", "FAILED", "NOT_CONFIGURED"]).nullable().optional(),
  notice: z.enum(["QUEUED", "FAILED", "NOT_CONFIGURED"]).nullable().optional(),
  // v2 § 8.2
  auditor_kind: z.enum(["ACCOUNT", "LINK"]).optional(), auditor_key: uuid.nullable().optional(), auditor_name: z.string().max(400).nullable().optional(),
  auditor_email: z.string().max(400).nullable().optional(), appointment_basis: z.string().max(2_000).nullable().optional(),
  access_detail_visibility: z.enum(["AFTER_END", "ALWAYS"]).optional(), extended_from_id: uuid.nullable().optional(),
  link: z.object({
    code: z.string().min(1).max(64).optional(), issued_at: timestamp, issued_by: uuid.nullable().optional(),
    link_state: z.enum(["ISSUED", "REDEEMED", "LOCKED", "EXPIRED", "REVOKED"]), reissue_count: count,
  }).strip().nullable().optional(),
  link_code_note: z.enum([LINK_CODE_NOTE, LINK_MAIL_FAILED_NOTE, LINK_MAIL_NOT_CONFIGURED_NOTE, LINK_CODE_GONE_NOTE]).optional(), four_eyes_note: z.literal(FOUR_EYES_NOTE).optional(),
  similar_check: z.enum(["FULL", "PARTIAL"]).nullable().optional(), four_eyes_possible: z.boolean().nullable().optional(), hints: z.array(enumCode).max(20).optional(),
  device_state: auditDeviceState, device_waiting_since: timestamp.nullable().optional(), summary: AUDIT_ACCESS_SUMMARY.nullable().optional(),
}).strip();
// v1.3 § 1.6: one candidate of the choice; no name, no role.
const AUDIT_CANDIDATE = z.object({
  user_id: uuid, member_id: uuid, independent: z.boolean(), not_independent_reason: z.enum(["FINANCE_RIGHT", "BOOKED", "CLOSED"]).nullable(),
}).strip();
const AUDIT_STEPS = ["create", "end", "notice", "reissue", "extend", "device_remove"] as const;
const AUDIT_ASSIGNMENT_EFFECT = z.object({
  type: z.enum(["backend_mutation", "audit_assignment_create", "audit_assignment_end", "audit_assignment_notice", "audit_link_reissue", "audit_assignment_extend", "audit_device_remove"]),
  action_id: z.literal("cai.finance.48.audit_assignment"), operation: z.enum(AUDIT_STEPS),
  target: z.string().max(64), external_effect: z.enum(["none", "comvenio_private", "comvenio_public"]),
  finance_plan_id: uuid, user_id: uuid, valid_until: calendarDay, assignment_id: uuid,
  read_only: z.boolean(), ends_access_for_good: z.boolean(),
  // v1.3 § 5: may_confirm is null when the independence or the period could not be read.
  may_confirm: z.boolean().nullable(), independent: z.boolean().nullable(), not_independent_reason: z.enum(["FINANCE_RIGHT", "BOOKED", "CLOSED"]).nullable(),
  period_end: calendarDay.nullable(), confirm_hints: z.array(z.enum(["not_independent", "independence_unknown", "period_undefined", "period_unknown", "valid_until_not_after_period_end", "four_eyes_unknown"])).max(5),
  // v2 § 12: a person without an account, never with the e-mail; four_eyes_possible is null until the service knows the assignment.
  auditor_kind: z.literal("LINK"), auditor_name: z.string().max(400), appointment_basis: z.string().max(2_000), confirm_similar_name: z.literal(true),
  four_eyes_possible: z.literal(true).nullable(), device_id: uuid, ends_running_sessions: z.literal(true),
}).partial().strip();
const AUDIT_ASSIGNMENT_OUTPUT = z.union([
  z.object({
    confirmation_required: z.literal(true),
    preview: z.object({
      preview_id: uuid, confirmation_token: z.string().min(32).max(512), action_id: z.literal("cai.finance.48.audit_assignment"), operation: z.enum(AUDIT_STEPS),
      subject: z.string().max(64), summary: z.enum(AUDIT_STEPS.map((step) => `audit-assignment: ${step}` as const)), effects: z.array(AUDIT_ASSIGNMENT_EFFECT).max(10),
      safe_summary: z.string().min(1).max(1000), affected_count: count.optional(), expires_at: isoTime,
    }).strip(),
  }).strip(),
  AUDIT_ASSIGNMENT,
  z.array(AUDIT_ASSIGNMENT).max(1000),
  z.array(AUDIT_CANDIDATE).max(5000),
  AUDIT_ACCESS_EVENTS,
  AUDIT_ACCESS_SUMMARY,
  z.object({ deleted: z.literal(true) }).strip(),
]);
// Typed outputs of steuerprofil v2 (clarification cases, declarations, input tax keys). Codes and
// enumerations are patterns, never sentences; the free texts are the club's own (reason,
// reference, note, name) and bounded. The persons who resolved or changed are not part of them.
const looseCode = z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/u);
const periodWord = z.string().regex(/^\d{4}(?:-\d{2})?$/u);
const nullable = <T extends z.ZodType>(schema: T) => schema.nullable().optional();
const TAX_DERIVED = z.object({ value: nullable(looseCode), basis: looseCode.optional(), reasons: z.array(looseCode).max(50).optional() }).strip();
const TAX_DECLARATION_VIEW = z.object({
  id: uuid, kind: enumCode, effective_from: calendarDay, own_end: nullable(calendarDay), status: nullable(enumCode), ordered_period: nullable(enumCode),
}).strip();
// source and cause of a case by kind (v2.4 § A.1): only the typed keys of the kinds pass.
const CLARIFICATION_SOURCE = z.object({
  document_id: uuid, line_id: uuid, entry_id: uuid, declaration_id: uuid, object_id: uuid, profile_id: uuid, unit_id: uuid, unit_entry_id: uuid,
  input_tax_key_id: uuid, kind: enumCode, year: z.number().int().min(1900).max(2999), value_key: looseCode,
}).partial().strip();
const CLARIFICATION_CAUSE = z.object({
  finding: looseCode, input_tax_key_id: uuid, needs_confirmation: z.array(looseCode).max(50), status: enumCode, reasons: z.array(looseCode).max(50),
  effective_from: calendarDay, own_end: calendarDay.nullable(), ordered_period: enumCode.nullable(), involved: z.array(TAX_DECLARATION_VIEW).max(200),
  relevant_on: calendarDay.nullable(), situation: looseCode.nullable(), uncovered: z.array(periodWord).max(500), filings: z.array(TAX_DECLARATION_VIEW).max(200),
  findings: z.array(looseCode).max(20), original_use_share_bp: z.number().int().nullable(), use_share_bp: z.number().int().nullable(), disposed_on: calendarDay.nullable(),
}).partial().strip();
const CLARIFICATION_STATE = z.object({
  id: uuid, kind: enumCode, revision: count, source: CLARIFICATION_SOURCE, periods: z.array(periodWord).max(1000), affects: z.array(enumCode).max(10),
  cause: nullable(CLARIFICATION_CAUSE), amount_known_cents: nullable(z.number().int()), status: enumCode,
  resolved_amount_cents: nullable(z.number().int()), resolved_tax_cents: nullable(z.number().int()),
  resolution_reference: nullable(z.string().max(2000)), evidence_file_id: nullable(uuid), resolved_at: nullable(timestamp), reason: nullable(z.string().max(2000)),
  created_at: nullable(timestamp), updated_at: nullable(timestamp),
}).strip();
const TAX_CLARIFICATION_ROW = CLARIFICATION_STATE.extend({ manual_resolution: z.boolean() }).strip();
const TAX_CLARIFICATION_VERSION = z.object({
  id: uuid, clarification_id: uuid, revision: count, action: enumCode, origin: enumCode, reason_code: looseCode, changed_fields: z.array(looseCode).max(30),
  before: nullable(CLARIFICATION_STATE.partial().strip()), after: CLARIFICATION_STATE.partial().strip(), at: timestamp,
}).strip();
const TAX_DECLARATION_ROW = z.object({
  id: uuid, club_id: uuid, kind: enumCode, effective_from: calendarDay, effective_until: nullable(calendarDay), declared_on: nullable(calendarDay),
  received_by_office_on: nullable(calendarDay), decisive_on: nullable(calendarDay), revokes_id: nullable(uuid), ordered_period: nullable(enumCode), ground: nullable(enumCode),
  activity_scope: nullable(z.string().max(500)), confirmed_effective: z.boolean(), document_file_id: nullable(uuid), authority_reference: nullable(masked),
  note: nullable(z.string().max(500)), binding_until: nullable(calendarDay), status: TAX_DERIVED, created_at: nullable(timestamp), updated_at: nullable(timestamp),
}).strip();
const keyDecimal = z.union([z.number(), z.string().regex(/^-?\d{1,12}(?:\.\d{1,6})?$/u)]);
const TAX_KEY_ROW = z.object({
  id: uuid, year: taxYear, name: z.string().max(200), method: enumCode, share_bp: z.number().int(), provisional: z.boolean(),
  area_total_m2: nullable(keyDecimal), area_deductible_m2: nullable(keyDecimal), reason: nullable(z.string().max(500)), object_id: nullable(uuid),
  final_share_bp: nullable(z.number().int()), finalized_at: nullable(timestamp), created_at: nullable(timestamp), updated_at: nullable(timestamp),
  in_use: z.boolean(), adjustment_cents: TAX_DERIVED,
}).strip();
const TAX_TURNOVER_SUGGESTION = z.object({
  key_id: uuid, year: taxYear, value: nullable(z.number().int()), basis: looseCode, reasons: z.array(looseCode).max(50),
  numerator_cents: nullable(z.number().int()), denominator_cents: nullable(z.number().int()), skipped_lines: z.array(z.object({}).strip()).max(1000),
}).strip();
// The confirmation preview of the critical steps (resolve, delete, finalize): the connector's own
// fixed sentence of summary, the subject and the effect named by its type.
function taxPreviewOutput(actionId: string, source: string, operations: readonly [string, ...string[]], effectTypes: readonly string[]) {
  const effect = z.object({
    type: z.enum(["backend_mutation", ...effectTypes] as [string, ...string[]]), action_id: z.literal(actionId), operation: z.enum(operations),
    target: z.string().max(64), external_effect: z.enum(["none", "comvenio_private", "comvenio_public"]),
    clarification_id: uuid, declaration_id: uuid, key_id: uuid, seen_revision: z.number().int(), status: enumCode, share_bp: z.number().int(),
    evidence_attached: z.boolean(), ends_manual_review_only: z.boolean(), changes_profile_years: z.boolean(), key_unchangeable_afterwards: z.boolean(),
  }).partial().strip();
  return z.object({
    confirmation_required: z.literal(true),
    preview: z.object({
      preview_id: uuid, confirmation_token: z.string().min(32).max(512), action_id: z.literal(actionId), operation: z.enum(operations),
      subject: z.string().max(64), summary: z.enum(operations.map((operation) => `${source}: ${operation}`) as [string, ...string[]]), effects: z.array(effect).max(10),
      safe_summary: z.string().min(1).max(1000), affected_count: count.optional(), expires_at: isoTime,
    }).strip(),
  }).strip();
}
const DELETED = z.object({ deleted: z.literal(true) }).strip();
const TAX_CLARIFICATION_OUTPUT = z.union([
  taxPreviewOutput("cai.finance.49.tax_clarification", "tax-clarification", ["resolve"], ["tax_clarification_resolve"]),
  TAX_CLARIFICATION_ROW, z.array(TAX_CLARIFICATION_ROW).max(2000), z.array(TAX_CLARIFICATION_VERSION).max(2000),
]);
const TAX_DECLARATION_OUTPUT = z.union([
  taxPreviewOutput("cai.finance.50.tax_declaration", "tax-declaration", ["delete"], ["tax_declaration_delete"]),
  TAX_DECLARATION_ROW, z.array(TAX_DECLARATION_ROW).max(1000), DELETED,
]);
const TAX_KEY_OUTPUT = z.union([
  taxPreviewOutput("cai.finance.51.input_tax_key", "input-tax-key", ["delete", "finalize"], ["input_tax_key_delete", "input_tax_key_finalize"]),
  TAX_KEY_ROW, z.array(TAX_KEY_ROW).max(1000), TAX_TURNOVER_SUGGESTION, DELETED,
]);
const TYPED_OUTPUTS: Readonly<Record<string, z.ZodType>> = {
  "cai.finance.49.tax_clarification": TAX_CLARIFICATION_OUTPUT,
  "cai.finance.50.tax_declaration": TAX_DECLARATION_OUTPUT,
  "cai.finance.51.input_tax_key": TAX_KEY_OUTPUT,
  "cai.finance.40.crypto": CRYPTO_OUTPUT,
  "cai.finance.42.tax_profile": TAX_PROFILE_OUTPUT,
  "cai.finance.43.tax_values": TAX_VALUES_OUTPUT,
  "cai.finance.45.payment_date_probe": PAYMENT_DATE_PROBE_OUTPUT,
  "cai.finance.46.payment_date": PAYMENT_DATE_OUTPUT,
  "cai.finance.47.document_group": DOCUMENT_GROUP_OUTPUT,
  "cai.finance.48.audit_assignment": AUDIT_ASSIGNMENT_OUTPUT,
};

export const HUB_ACTION_SCHEMAS: Readonly<Record<string, K14ActionSchemaContract>> = Object.freeze(Object.fromEntries(
  Object.entries(ACTIONS).map(([id, spec]) => {
    const variants = spec.ops.map((op) => {
      const { department_id: _department, ...clubBase } = base;
      return z.object({ ...(op.clubWide ? clubBase : base), operation: z.literal(op.op), ...op.shape }).strict();
    });
    const input = variants.length === 1 ? variants[0]! : z.discriminatedUnion("operation", variants as never);
    return [id, { input, output: TYPED_OUTPUTS[id] ?? z.json() }];
  }),
));

const MAX_EXPORT_BYTES = 20 * 1024 * 1024;

// An input the connector refuses gets no preview: the refusal comes before the reads of the
// preview and before any confirmation (finanz-fluss v1.3, Gegenlesen 704caf8d..51b24773, 9).
// Only checks that read nothing and change nothing.
// finanz-fluss v1.6 § 4 no. 2: the club check of the entry or transfer before the preview reads its check route.
const CHECK_BEFORE_PREVIEW = new Set(["cai.finance.34.investment_funding:decision_create", "cai.finance.34.investment_funding:instalment_book",
  "cai.finance.25.entry_correction:reverse", "cai.finance.24.money_account:transfer_reverse", "cai.finance.27.department_transfer:reverse",
  // finance-audit-assignment v2 § 8.2: exactly one of user_id and auditor, with a valid name, e-mail and appointment.
  // create without an account and reissue answer with the code: only over the CLI.
  "cai.finance.48.audit_assignment:create", "cai.finance.48.audit_assignment:reissue"]);
/**
 * Before the preview of a decision or an instalment: the input check, and — where the preview
 * reads (client given) — the ownership check of the execution: the case, or the loan of the
 * project with its account and entries, belongs to the club of the context. Only then does the
 * preview read a schedule or an entry by its id (Gegenlesen 51b24773..1aba4c74, 9).
 */
export async function checkBeforePreview(actionId: string, operation: string, input: JsonValue, context: RequestContext, client?: ComvenioApiClient): Promise<void> {
  if (!CHECK_BEFORE_PREVIEW.has(`${actionId}:${operation}`)) return;
  const op = ACTIONS[actionId]?.ops.find((entry) => entry.op === operation);
  op?.check?.(objectOf(input), context);
  if (client && op?.preflight) await op.preflight.check(objectOf(input), context, client);
}

// Fields the service reads as numbers or booleans and converts from text (pydantic, lax): the
// connector converts them the same way once, before the preview, so the preview shows what the
// service will store and the execution sends exactly that (Gegenlesen 51b24773..1aba4c74, 8).
// A value the service would read otherwise is refused here, before any preview.
const SERVICE_TYPES: Record<string, { ints: string[]; bools: string[] }> = {
  "cai.finance.34.investment_funding:decision_create": { ints: ["valid_claim_cents", "repayment_cents", "repayment_interest_cents"], bools: ["confirm_duplicate"] },
  "cai.finance.34.investment_funding:instalment_book": { ints: ["interest_cents", "principal_cents"], bools: ["confirm_payment_date"] },
};
const TRUE_TEXT = new Set(["true", "t", "yes", "y", "on", "1"]);
const FALSE_TEXT = new Set(["false", "f", "no", "n", "off", "0"]);
export function normalizeServiceInput(actionId: string, operation: string, input: JsonValue, context: RequestContext): JsonValue {
  const types = SERVICE_TYPES[`${actionId}:${operation}`];
  const outer = objectOf(input);
  if (!types || outer.data === null || typeof outer.data !== "object" || Array.isArray(outer.data)) return input;
  const data: JsonObject = { ...outer.data };
  for (const key of types.ints) {
    const value = data[key];
    if (value === undefined || value === null || (typeof value === "number" && Number.isSafeInteger(value))) continue;
    const text = typeof value === "string" ? value.trim() : null;
    if (text !== null && /^[+-]?\d+$/u.test(text) && Number.isSafeInteger(Number(text))) { data[key] = Number(text); continue; }
    refuseInput(context, `${operation}: data.${key} muss eine ganze Zahl in Cent sein.`, "service_type_invalid");
  }
  for (const key of types.bools) {
    const value = data[key];
    if (value === undefined || value === null || typeof value === "boolean") continue;
    const text = typeof value === "string" ? value.trim().toLowerCase() : typeof value === "number" ? String(value) : null;
    if (text !== null && TRUE_TEXT.has(text)) { data[key] = true; continue; }
    if (text !== null && FALSE_TEXT.has(text)) { data[key] = false; continue; }
    refuseInput(context, `${operation}: data.${key} muss true oder false sein.`, "service_type_invalid");
  }
  return { ...outer, data };
}

for (const [id, spec] of Object.entries(ACTIONS)) {
  for (const op of spec.ops) {
    addK14Handler(id as K14ActionId, op.op, async (input, context, client) => {
      op.check?.(input, context);
      if (op.prepare) await op.prepare(input, context, client);
      if (op.preflight) await op.preflight.check(input, context, client);
      const query = op.query?.(input, context);
      if (op.binary) {
        if (!client.requestBytes) throw createConnectorError({ code: "CONFIG_INVALID", message: "Der Dienst-Client kann keine Dateien laden.", request_id: context.request_id, retryable: false });
        const file = await client.requestBytes({ method: op.method, service: "finance", path: op.path(input), context, ...(query ? { query } : {}) });
        if (file.bytes.byteLength > MAX_EXPORT_BYTES) throw createConnectorError({ code: "VALIDATION_FAILED", message: "Der Export ist größer als 20 MB und wird nicht über den Connector übertragen.", request_id: context.request_id, retryable: false });
        return {
          content_type: file.content_type,
          size_bytes: file.bytes.byteLength,
          sha256: createHash("sha256").update(file.bytes).digest("hex"),
          content_base64: Buffer.from(file.bytes).toString("base64"),
        };
      }
      const body = op.body ? { body: op.body(input, context) } : {};
      const ifMatch = op.ifMatch?.(input, context);
      const idempotencyKey = op.idempotencyKey?.(input, context);
      let coded: JsonValue | null = null;
      const sendOnce = () => request(client, context, op.method, op.path(input), {
        ...body,
        ...(query && Object.keys(query).length ? { query } : {}),
        ...(op.noRedirect ? { redirect: "manual" as const } : {}),
        ...(ifMatch !== undefined ? { if_match: ifMatch } : {}),
        ...(idempotencyKey !== undefined ? { idempotency_key: idempotencyKey } : {}),
        ...(op.onRefusal ? { on_error_detail: (_status: number, detail: JsonValue) => { coded = detail; } } : {}),
      });
      const send = op.onRefusal
        ? async () => { try { return await sendOnce(); } catch (cause) { op.onRefusal!(cause, coded); throw cause; } }
        : sendOnce;
      const shape = (value: JsonValue): JsonValue => {
        if (op.method === "DELETE" && value === null && !op.answerRequired) return { deleted: true };
        const safe = redactFinanceValue(assertTenant(value, context, !op.multiDepartment), op.keeps);
        return op.map ? op.map(safe, input, context) : safe;
      };
      // Only a refusal of the service (4xx) or a client error before sending shows that
      // nothing was written; every other failure may follow a write (fifth reading 2).
      if (op.keepsKeyAfterSend) return sendKeepingKey(send, shape);
      let value: JsonValue;
      try {
        value = await send();
      } catch (cause) {
        if (op.onNotFound && isConnectorError(cause) && cause.code === "NOT_FOUND") return op.onNotFound(input);
        throw cause;
      }
      if (op.verify) await op.verify(value, input, context, client);
      return shape(value);
    });
  }
}

export function hubOperationCount(): number {
  return Object.values(ACTIONS).reduce((sum, spec) => sum + spec.ops.length, 0);
}
