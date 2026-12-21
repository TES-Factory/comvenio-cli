// finance-opening-correction v1 (Fassung 3) § 8: the correction of a fixed opening balance at
// cai.finance.24.money_account.
//
// - The preview reads the service's own preview route (GET …/opening-corrections/preview) and
//   shows what § 8 no. 2 names: recorded opening, its origin, the corrections so far, the
//   amount, the end balance before and after, the earliest booking day, the checks against
//   every closed following plan and the purpose note (§ 6 no. 6).
// - The confirmed call reads the preview again (REREAD_ON_CONFIRM in tool-set). The binding of
//   the confirmation is a digest of what the person saw; a change refuses before the POST with
//   the service's own code correction_stale. Otherwise the POST carries exactly the three
//   expected values of that preview (§ 2) — the service checks them again under its lock.
// - The Idempotency-Key of the service derives from the idempotency key of the CLI call, which
//   the CLI makes per preview and keeps for `action confirm` (§ 8 no. 3). A repetition after a
//   lost answer is the same call with the same key: the write coordinator answers the first
//   result or keeps an unknown outcome, and whatever reaches the service carries the same key
//   (Gegenlesen PR #475, finding 1). The identical confirmation is used up by the runtime; a new
//   preview with the same CLI key is the way back.
import { createHash } from "node:crypto";

import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import { request } from "./handlers.ts";
import type { K14PreviewContent } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };

export const OPENING_CORRECTION_ACTION = "cai.finance.24.money_account";
export const OPENING_CORRECTION_OPERATION = "opening_correction";
export const OPENING_CORRECTIONS = "/clubs/{club_id}/finance-plans/by-id/{plan_id}/money-accounts/{account_id}/opening-corrections";
export const OPENING_CORRECTION_PREVIEW = `${OPENING_CORRECTIONS}/preview`;
export const OPENING_CORRECTION_POSITION = "/clubs/{club_id}/finance-plans/by-id/{plan_id}/opening-corrections/position";
export const OPENING_CORRECTION_EVIDENCE = ["BANK_STATEMENT", "CASH_COUNT", "PRIOR_CLOSING", "OTHER"] as const;
const STALE = "correction_stale";
const KEY_PREFIX = "opening-correction-";
const NOT_FOUND = "not_found";
const SUMMARY_MAX = 1_000;

interface Expected { corrections: number; end: number; ledger: number }
/** The three expected values of the preview a confirmation showed, per input of the confirmed call. */
const expectations = new WeakMap<JsonObject, Expected>();
/** The idempotency key of the CLI call, per input of the confirmed call (set by the tool set). */
const cliKeys = new WeakMap<JsonObject, string | null>();

function record(value: JsonValue | undefined): JsonObject { return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function int(value: JsonValue | undefined): value is number { return typeof value === "number" && Number.isSafeInteger(value); }
function text(value: JsonValue | undefined, max: number): string | null { return typeof value === "string" ? value.slice(0, max) : null; }
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const CODE = /^[a-z][a-z0-9_]{0,79}$/u;

export function openingCorrectionPath(input: JsonObject): string {
  return `/clubs/${String(input.club_id)}/finance-plans/by-id/${String(input.plan_id)}/money-accounts/${String(input.account_id)}/opening-corrections`;
}

function sameId(left: JsonValue | undefined, right: JsonValue | undefined): boolean {
  return typeof left === "string" && typeof right === "string" && left.toLowerCase() === right.toLowerCase();
}

function unreadable(context: RequestContext): Error {
  return createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "Der Fachservice hat keine freigegebene Vorschau geliefert.", request_id: context.request_id, retryable: false });
}
function stale(context: RequestContext): Error {
  return createConnectorError({
    code: "CONFLICT",
    message: "Es wurde nichts geschrieben. Seit der Vorschau hat sich auf dem Konto eine Buchung, eine Korrektur oder ein Storno geändert; bitte eine neue Vorschau erstellen.",
    detail: STALE, request_id: context.request_id, retryable: false,
  });
}

function euro(cents: number | null): string {
  if (cents === null) return "unbekannt";
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/gu, ".");
  return `${sign}${whole},${String(abs % 100).padStart(2, "0")} €`;
}

/** The answer of the preview route, checked field by field; anything else is no preview. */
function readPreview(answer: JsonValue, input: JsonObject, amount: number, context: RequestContext) {
  const row = record(answer);
  // UUIDs compare without case (Gegenlesen PR #475, finding 6).
  if (!sameId(row.plan_id, input.plan_id) || !sameId(row.money_account_id, input.account_id) || row.amount_cents !== amount) throw unreadable(context);
  for (const key of ["corrections_cents", "end_balance_cents", "end_balance_after_cents", "ledger_version"]) if (!int(row[key])) throw unreadable(context);
  if (!Array.isArray(row.successor_checks) || !Array.isArray(row.refusals) || typeof row.recommended !== "boolean") throw unreadable(context);
  const checks = row.successor_checks.map((entry) => {
    const check = record(entry);
    if (typeof check.plan_id !== "string" || !int(check.gap_cents_before) || !int(check.gap_cents_after) || typeof check.opening_date_ok !== "boolean") throw unreadable(context);
    return { plan_id: check.plan_id, gap_cents_before: check.gap_cents_before, gap_cents_after: check.gap_cents_after, opening_date_ok: check.opening_date_ok };
  });
  // Only codes of the service pass, never a sentence (FINANCE_DETAIL_CODES speaks of the same codes).
  const refusals = row.refusals.filter((code): code is string => typeof code === "string" && CODE.test(code));
  const day = (value: JsonValue | undefined) => (typeof value === "string" && DAY.test(value) ? value : null);
  return {
    money_account_name: text(row.money_account_name, 200),
    opening_input_cents: int(row.opening_input_cents) ? row.opening_input_cents : null,
    opening_date: day(row.opening_date),
    derivation_state: typeof row.derivation_state === "string" && /^[A-Z_]{1,20}$/u.test(row.derivation_state) ? row.derivation_state : null,
    corrections_cents: row.corrections_cents as number,
    amount_cents: amount,
    end_balance_cents: row.end_balance_cents as number,
    end_balance_after_cents: row.end_balance_after_cents as number,
    ledger_version: row.ledger_version as number,
    earliest_booking_date: day(row.earliest_booking_date),
    successor_checks: checks,
    refusals,
    recommended: row.recommended,
    purpose_note: text(row.purpose_note, 600),
    tax_note: text(row.tax_note, 1_000),
    notes: Array.isArray(row.notes) ? row.notes.filter((note): note is string => typeof note === "string").slice(0, 10).map((note) => note.slice(0, 600)) : [],
  };
}

function summary(shown: ReturnType<typeof readPreview>, body: JsonObject): string {
  const origin = shown.derivation_state === "INPUT" ? "erfasst" : shown.derivation_state ?? "kein Anfang erfasst";
  const checks = shown.successor_checks.slice(0, 3).map((check) =>
    `Lücke ${euro(check.gap_cents_before)} → ${euro(check.gap_cents_after)}, Stichtag ${check.opening_date_ok ? "passt" : "passt nicht (keine Korrektur behebt ihn)"}`);
  const more = shown.successor_checks.length > 3 ? ` und ${shown.successor_checks.length - 3} weitere (alle in den Angaben der Vorschau)` : "";
  const receipt = typeof body.receipt_file_id === "string" ? "mit Datei" : "ohne Datei (Eigenbeleg)";
  const parts = [
    `Bestandskorrektur für ${shown.money_account_name ?? "das Geldkonto"}: Anfangsbestand ${euro(shown.opening_input_cents)} (${origin}${shown.opening_date ? ` zum ${shown.opening_date}` : ""}),`
      + ` bisherige Korrekturen ${euro(shown.corrections_cents)}, Betrag ${euro(shown.amount_cents)},`
      + ` Endbestand ${euro(shown.end_balance_cents)} → ${euro(shown.end_balance_after_cents)}.`,
    `Buchungstag ${String(body.booking_date)}, frühester zulässiger Tag ${shown.earliest_booking_date ?? "keiner"}; Nachweis ${String(body.evidence_kind)} ${receipt}.`,
    shown.successor_checks.length ? `Abgeschlossene Folgejahre: ${checks.join("; ")}${more}.` : "Kein abgeschlossenes Folgejahr.",
    shown.refusals.length ? `Der Dienst lehnt so ab: ${shown.refusals.join(", ")}.` : shown.recommended ? "Die Vorschau empfiehlt die Korrektur." : "Die Vorschau empfiehlt die Korrektur nicht.",
    // § 9: every day of the plan lies in approved cash reports of the account.
    shown.earliest_booking_date === null && shown.refusals.includes("period_reported")
      ? "Freigegebene Kassenberichte sperren jeden Tag des Plans für dieses Konto; dafür hat v1 keinen Weg." : "",
    "Nur für einen falsch erfassten Anfangsbestand: Eine fehlende Einnahme oder Ausgabe des Jahres wird auf ihrer Position nachgeholt. Der Hinweis zu § 153 AO steht in der Vorschau.",
  ];
  const sentence = parts.filter((part) => part !== "").join(" ");
  return sentence.length <= SUMMARY_MAX ? sentence : `${sentence.slice(0, SUMMARY_MAX - 1)}…`;
}

/** What the confirmation binds: every figure the person saw. */
function binding(shown: ReturnType<typeof readPreview>, input: JsonObject): string {
  const seen = JSON.stringify([
    input.plan_id, input.account_id, shown.amount_cents, shown.corrections_cents, shown.end_balance_cents, shown.ledger_version,
    shown.opening_input_cents, shown.derivation_state, shown.earliest_booking_date, shown.successor_checks, shown.refusals, shown.recommended,
  ]);
  return `opening_correction:${createHash("sha256").update(seen).digest("hex")}`;
}

/** § 8 no. 2: the preview of a correction; read for the shown and for the confirmed call. */
export async function openingCorrectionPreview(input: JsonObject, context: RequestContext, client?: ComvenioApiClient): Promise<{ effect: JsonValue; content: Pick<K14PreviewContent, "safe_summary" | "binding" | "binding_stale"> }> {
  // No confirmation without the preview read before it: the person must see what they confirm.
  if (!client) throw createConnectorError({ code: "CONFLICT", message: "Die Vorschau der Bestandskorrektur ließ sich nicht lesen; es wurde nichts geschrieben. Bitte erneut aufrufen.", request_id: context.request_id, retryable: true });
  const body = record(input.data);
  const amount = body.amount_cents;
  if (!int(amount)) throw createConnectorError({ code: "VALIDATION_FAILED", message: "opening_correction: data.amount_cents als ganze Zahl in Cent angeben.", request_id: context.request_id, retryable: false });
  // The day of the later booking goes along, so the refusals of the preview are those of that day
  // (Gegenlesen PR #475, finding 2).
  const query: Record<string, string> = { amount_cents: String(amount) };
  if (typeof body.booking_date === "string") query.booking_date = body.booking_date;
  const answer = await request(client, context, "GET", `${openingCorrectionPath(input)}/preview`, { query });
  const shown = readPreview(answer, input, amount, context);
  expectations.set(input, { corrections: shown.corrections_cents, end: shown.end_balance_cents, ledger: shown.ledger_version });
  return {
    effect: {
      type: "opening_correction", plan_id: input.plan_id ?? null, money_account_id: input.account_id ?? null, ...shown,
      booking_date: body.booking_date ?? null, evidence_kind: body.evidence_kind ?? null, found_on: body.found_on ?? null,
      receipt_attached: typeof body.receipt_file_id === "string", confirm_opening_error: body.confirm_opening_error === true,
      // The free reason stays out of the preview: the CLI shows these effects as they are.
      reason_given: typeof body.reason === "string" && body.reason.trim().length > 0,
    },
    content: { safe_summary: summary(shown, body), binding: binding(shown, input), binding_stale: () => stale(context) },
  };
}


/** § 2: the body of the POST — the input of the caller and the three expected values of the preview. */
export function openingCorrectionBody(input: JsonObject, context: RequestContext): JsonValue {
  const expected = expectations.get(input);
  if (expected === undefined) throw createConnectorError({ code: "CONFLICT", message: "Zur Bestandskorrektur fehlt die bestätigte Vorschau. Bitte erstelle eine neue Vorschau.", request_id: context.request_id, retryable: false });
  return { ...record(input.data), expected_corrections_cents: expected.corrections, expected_end_balance_cents: expected.end, expected_ledger_version: expected.ledger };
}

/** The tool set names the idempotency key of the running CLI call before the handler runs. */
export function rememberCliKey(input: JsonObject, key: string | null): void { cliKeys.set(input, key); }

/**
 * § 8 no. 3: the service key of the CLI call — the same CLI key gives the same service key for the
 * same club, plan and account; the CLI key itself does not leave the connector.
 */
export function openingCorrectionKey(input: JsonObject, context: RequestContext): string {
  const cliKey = cliKeys.get(input);
  if (typeof cliKey !== "string" || cliKey.length === 0) throw createConnectorError({ code: "VALIDATION_FAILED", message: "Für diese Schreibaktion fehlt ein gültiger Idempotenzschlüssel.", request_id: context.request_id, retryable: false });
  const seed = [context.club_id, input.plan_id, input.account_id].map((id) => String(id).toLowerCase()).join("|");
  return `${KEY_PREFIX}${createHash("sha256").update(`${seed}|${cliKey}`).digest("hex").slice(0, 48)}`;
}

/** finance-opening-correction v1 § 2, § 3: the service's 404 code passes, without its text (finding 5). */
export function openingCorrectionNotFound(operation: string, detail: string | undefined): boolean {
  return (operation === OPENING_CORRECTION_OPERATION || operation === "opening_correction_position")
    && typeof detail === "string" && detail.split(/[\s:(]/u)[0] === NOT_FOUND;
}
