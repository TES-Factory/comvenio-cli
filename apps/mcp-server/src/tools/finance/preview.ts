import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import { createConnectorError, isConnectorError } from "@comvenio/connector-contracts";
import { auditLinkCreatePreview, auditLinkStepPreview, fourEyesOffPreview, planInWords, type AuditPeriod } from "./audit-link.ts";
import { CLAIM_CRITICAL, claimPreview } from "./expense-claims.ts";
import { request } from "./handlers.ts";
import { OPENING_CORRECTION_ACTION, OPENING_CORRECTION_OPERATION, openingCorrectionPreview } from "./opening-correction.ts";
import { DATA_REVERSALS, DOCUMENT_GROUP_ACTION, PAYMENT_DATE_ACTION, paymentNotesPreview, reversalPreview } from "./payment-notes.ts";
import type { K14ActionDefinition, K14OperationDefinition, K14PreviewContent } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };
function record(value: JsonValue): JsonObject { return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function identifier(input: JsonObject): string {
  for (const key of ["group_id", "assignment_id", "clarification_id", "declaration_id", "key_id", "entry_id", "transfer_id", "claim_id", "position_id", "year", "club_id"]) if (input[key] !== undefined && input[key] !== null) return String(input[key]);
  return "Finanzen";
}

// budget-organigramm-04 DC-2: the sub positions a delete takes along, read
// BEFORE the confirmation. null when they cannot be read — the preview then
// says so instead of pretending there were none.
// A lead sees only her subtree; the service deletes every sub position. The
// list counts as complete only when it matches the service's child_count
// (review R2-02).
async function subPositions(client: ComvenioApiClient, context: RequestContext, positionId: string): Promise<{ rows: JsonObject[]; complete: boolean } | null> {
  try {
    const position = record(await request(client, context, "GET", `/positions/${positionId}`));
    const planId = position.finance_plan_id;
    if (typeof planId !== "string" || !context.club_id) return null;
    const rows = await request(client, context, "GET", `/clubs/${context.club_id}/finance-plans/by-id/${planId}/positions`);
    if (!Array.isArray(rows)) return null;
    const unter = rows.map(record).filter((row) => row.parent_position_id === positionId);
    const erwartet = typeof position.child_count === "number" ? position.child_count : unter.length;
    return { rows: unter, complete: unter.length === erwartet };
  } catch {
    return null;
  }
}

// DC-8: the frame before the change, from the tree the service filters anyway —
// the plan tree for a plan frame, the season tree for a season frame (budget-saison-03).
async function currentFrame(client: ComvenioApiClient, context: RequestContext, data: JsonObject): Promise<number | null | undefined> {
  try {
    if (!context.club_id) return undefined;
    // bereich-als-sicht-04: a window frame names its node in frame_kind/frame_id.
    const windowFrame = typeof data.window_start === "string";
    const path = windowFrame
      ? `/clubs/${context.club_id}/budget-periods/${String(data.node_kind)}/${String(data.node_id)}/${data.window_start}/tree`
      : typeof data.season_start === "string"
        ? `/clubs/${context.club_id}/budget-seasons/${data.season_start}/tree`
        : typeof data.plan_id === "string" ? `/clubs/${context.club_id}/finance-plans/by-id/${data.plan_id}/budget-tree` : null;
    if (path === null) return undefined;
    const tree = record(await request(client, context, "GET", path));
    const nodes = Array.isArray(tree.nodes) ? tree.nodes.map(record) : [];
    const kind = windowFrame ? data.frame_kind : data.node_kind;
    const id = windowFrame ? data.frame_id : data.node_id;
    const node = nodes.find((n) => n.node_kind === kind && String(n.node_id ?? "club") === String(id ?? "club"));
    if (!node) return undefined;
    return typeof node.frame_cents === "number" ? node.frame_cents : null;
  } catch {
    return undefined;
  }
}

async function transferShow(client: ComvenioApiClient, context: RequestContext, transferId: string): Promise<JsonObject | null> {
  try {
    if (!context.club_id) return null;
    const transfer = record(await request(client, context, "GET", `/clubs/${context.club_id}/department-transfers/${transferId}`));
    return transfer.id === transferId ? transfer : null;
  } catch {
    return null;
  }
}

// buchhaltung-10-01/-04: the position as it is, before its link changes.
async function entryShow(client: ComvenioApiClient, context: RequestContext, entryId: string): Promise<JsonObject | null> {
  try {
    const entry = record(await request(client, context, "GET", `/entries/${entryId}`));
    // Before the preflight: an entry of another club shows nothing.
    return entry.id === entryId && context.club_id && entry.club_id === context.club_id ? entry : null;
  } catch {
    return null;
  }
}

async function positionShow(client: ComvenioApiClient, context: RequestContext, positionId: string): Promise<JsonObject | null> {
  try {
    const position = record(await request(client, context, "GET", `/positions/${positionId}`));
    // The preview runs before the preflight: a position of another club shows nothing.
    return position.id === positionId && context.club_id && position.club_id === context.club_id ? position : null;
  } catch {
    return null;
  }
}

// steuerprofil v1 § 1: the profile of a year — its own or the latest earlier one (stored =
// false). null only when the club has none at all (404 with the code tax_profile_missing);
// any other failure and a profile of another club stop the caller (second reading c13a79a9
// finding 4): a preview or a merge must not stand on a profile it could not read.
export const TAX_PROFILE_MISSING = "tax_profile_missing";
export function detailCode(detail: string | undefined): string | null {
  return detail ? detail.split(/[\s:(]/u)[0] ?? null : null;
}
export async function readTaxProfile(client: ComvenioApiClient, context: RequestContext, year: number): Promise<JsonObject | null> {
  return (await readTaxProfileMarked(client, context, year)).profile;
}
/**
 * The mark of a year as the service sends it in `ETag` (steuerprofil v2 § 3.4), quoted. Only
 * this form is ever sent back as `If-Match`: never `*`, never a weak or foreign tag.
 */
export function taxProfileMark(etag: string | null, year: number): string | null {
  if (etag === null) return null;
  const match = /^"t(\d{4})-p(?:\d+|none)-s(?:\d{4}|none)-r\d+-f\d+"$/u.exec(etag);
  return match && Number(match[1]) === year ? etag : null;
}
/** The profile of a year and the mark of that very read (also of a 404 without profile). */
export async function readTaxProfileMarked(client: ComvenioApiClient, context: RequestContext, year: number): Promise<{ profile: JsonObject | null; mark: string | null }> {
  if (!context.club_id) throw createConnectorError({ code: "CLUB_SELECTION_REQUIRED", message: "Bitte wähle zuerst einen Verein aus.", request_id: context.request_id, retryable: false });
  let etag: string | null = null;
  const on_etag = (value: string | null) => { etag = value; };
  let profile: JsonObject;
  try {
    profile = record(await request(client, context, "GET", `/clubs/${context.club_id}/tax-profiles/${year}`, { on_etag }));
  } catch (cause) {
    if (isConnectorError(cause) && cause.code === "NOT_FOUND" && detailCode(cause.detail) === TAX_PROFILE_MISSING) return { profile: null, mark: taxProfileMark(etag, year) };
    throw cause;
  }
  if (profile.club_id !== context.club_id) {
    throw createConnectorError({ code: "TENANT_MISMATCH", message: "Das gelesene Steuerprofil gehört nicht zum ausgewählten Verein.", request_id: context.request_id, retryable: false });
  }
  return { profile, mark: taxProfileMark(etag, year) };
}

// steuerprofil v2 § 3.6/3.7: the free preview of the recalculation counts the walk exactly; its
// token binds the run to the mark and the data revision it counted at.
interface RecalculationPreview { preview_token: string; profile_etag: string; data_revision: number; would_recalculate: number; unchanged: number; locked_skipped: number; cross_year_reversals: number }
const COUNT = (value: JsonValue | undefined): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
/** The token of the preview a confirmation showed, per input of the confirmed call; read by the handler. */
export const recalculationTokens = new WeakMap<JsonObject, string>();
// The same reason the service gives when it notices the change itself, with its fixed sentence
// (public-errors), so an early refusal of the connector names it as well (review d3ed9f2a, 5).
const PROFILE_CHANGED = "tax_profile_revision_mismatch";
const ENTRIES_CHANGED = "tax_recalculate_preview_stale";
function stalePreview(context: RequestContext, reason: typeof PROFILE_CHANGED | typeof ENTRIES_CHANGED): Error {
  const message = reason === PROFILE_CHANGED
    ? "Es wurde nichts geschrieben. Das Steuerprofil wurde inzwischen geändert; bitte neu lesen."
    : "Es wurde nichts geschrieben. Buchungen des Jahres wurden seit der Vorschau geändert; bitte eine neue Vorschau erstellen.";
  return createConnectorError({ code: "CONFLICT", message, detail: reason, request_id: context.request_id, retryable: false });
}
/**
 * The binding of a confirmed recalculation: the service's token and the four counters the person
 * saw. A change of the counters refuses the run even where the token stays (review d3ed9f2a, 1).
 */
function recalculationBinding(counts: RecalculationPreview): string {
  return `tax_recalculate:${counts.preview_token}:${counts.would_recalculate}-${counts.unchanged}-${counts.locked_skipped}-${counts.cross_year_reversals}`;
}
/** Which part moved since the confirmed preview: the profile mark, else the entries of the year. */
export function recalculationStale(confirmed: string | null, current: RecalculationPreview, context: RequestContext): Error {
  // A binding of the earlier form (token only, `…-d<n>`) still names its mark (7b1dcac0, 3).
  const mark = /^tax_recalculate:(.+)-d\d+(?::|$)/u.exec(confirmed ?? "")?.[1];
  return stalePreview(context, mark !== current.profile_etag ? PROFILE_CHANGED : ENTRIES_CHANGED);
}
async function recalculationPreview(client: ComvenioApiClient, context: RequestContext, year: number, mark: string | null): Promise<RecalculationPreview> {
  // Without a usable mark of the read the preview could not be bound to the profile it names.
  if (mark === null) throw createConnectorError({ code: "CONFLICT", message: "Der Dienst hat zum Steuerprofil keine gültige Fassungsmarke geliefert; ohne sie gibt es keine Vorschau.", detail: "tax_profile_mark_missing", request_id: context.request_id, retryable: false });
  const answer = record(await request(client, context, "POST", `/clubs/${context.club_id}/tax-profiles/${year}/recalculate`, { body: { preview: true }, writes_nothing: true, redirect: "manual" }));
  const { preview_token, profile_etag, data_revision } = answer;
  if (typeof preview_token !== "string" || typeof profile_etag !== "string" || !COUNT(data_revision)
    || !COUNT(answer.would_recalculate) || !COUNT(answer.unchanged) || !COUNT(answer.locked_skipped) || !COUNT(answer.cross_year_reversals)
    || taxProfileMark(`"${profile_etag}"`, year) === null || preview_token !== `${profile_etag}-d${data_revision}`) {
    throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "Der Fachservice hat keine freigegebene Vorschau geliefert.", request_id: context.request_id, retryable: false });
  }
  // The profile the sentence names is the one the counters were made with: the same mark.
  if (mark === null || `"${profile_etag}"` !== mark) throw stalePreview(context, PROFILE_CHANGED);
  return {
    preview_token, profile_etag, data_revision, would_recalculate: answer.would_recalculate as number, unchanged: answer.unchanged as number,
    locked_skipped: answer.locked_skipped as number, cross_year_reversals: answer.cross_year_reversals as number,
  };
}

const REGIME_TEXT: Record<string, string> = { REGULAR: "Regelbesteuerung", SMALL_BUSINESS: "Kleinunternehmerregelung (§ 19 UStG)", EXEMPT_ONLY: "nur steuerfreie Umsätze" };
function inputTaxText(profile: JsonObject): string {
  if (profile.input_tax === "FULL") return "Vorsteuerabzug voll";
  if (profile.input_tax === "NONE") return "kein Vorsteuerabzug";
  if (profile.input_tax === "PARTIAL" && typeof profile.input_tax_share_bp === "number") {
    return `Vorsteuerabzug anteilig ${(profile.input_tax_share_bp / 100).toFixed(2).replace(".", ",")} %`;
  }
  return `Vorsteuer ${String(profile.input_tax ?? "unbekannt")}`;
}
// The sentence of the confirmation view: what the person confirms, in their words (finding 3).
function recalculationText(year: number, profile: JsonObject | null, counts: RecalculationPreview): string {
  const source = profile === null
    ? `Für ${year} gibt es kein Steuerprofil, auch keines aus einem Vorjahr: Die Buchungen erhalten offene USt-Beträge.`
    : `Grundlage ist das Steuerprofil ${profile.stored === true ? `von ${year}` : `von ${String(profile.source_year)} (für ${year} übernommen)`}: `
      + `${REGIME_TEXT[String(profile.vat_regime)] ?? String(profile.vat_regime)}, ${inputTaxText(profile)}.`;
  return `USt neu berechnen für ${year}. ${source} Betroffen sind alle offenen Buchungen des Jahres mit USt-Angabe; `
    + "jede geänderte Buchung erhält eine Version, Bruttobeträge bleiben. Gesperrte Buchungen werden übersprungen. "
    + "Ein Storno folgt seiner Buchung, auch wenn es in einem anderen Jahr gebucht ist. "
    + `Neu berechnet werden ${counts.would_recalculate} Buchungen, unverändert bleiben ${counts.unchanged}, `
    + `gesperrt und übersprungen ${counts.locked_skipped}, Stornos in anderen Jahren ${counts.cross_year_reversals}.`;
}

// ── buchhaltung-14-02: Übertrag zwischen zwei Konten des Vereins ──────

function refuse(context: RequestContext, message: string): never {
  throw createConnectorError({ code: "VALIDATION_FAILED", message, request_id: context.request_id, retryable: false });
}

// TC-02: two different accounts and an amount above zero — before any call,
// in the preview and in the handler.
export function transferCheck(input: JsonObject, context: RequestContext): void {
  const body = record(input.data ?? null);
  if (typeof body.from_account_id !== "string" || typeof body.to_account_id !== "string") {
    refuse(context, "transfer_create: from_account_id und to_account_id angeben.");
  }
  if (body.from_account_id === body.to_account_id) {
    refuse(context, "transfer_create: Beide Seiten sind dasselbe Konto — ein Übertrag braucht zwei verschiedene Konten.");
  }
  if (typeof body.amount_cents !== "number" || !Number.isInteger(body.amount_cents) || body.amount_cents <= 0) {
    refuse(context, "transfer_create: amount_cents als ganze Zahl größer 0 angeben.");
  }
}

// TC-03: both accounts must stand in the club's own list — otherwise
// TENANT_MISMATCH and no write. Archived ones count, the service refuses them
// with its own code.
export async function transferAccounts(client: ComvenioApiClient, context: RequestContext, fromId: string, toId: string): Promise<[JsonObject, JsonObject]> {
  const rows = await request(client, context, "GET", `/clubs/${context.club_id}/money-accounts`, { query: { include_archived: "true" } });
  const items = Array.isArray(rows) ? rows.map(record) : [];
  const find = (id: string): JsonObject => {
    const row = items.find((entry) => entry.id === id);
    if (!row || row.club_id !== context.club_id) {
      throw createConnectorError({ code: "TENANT_MISMATCH", message: "Geldkonto: Die Kennung gehört nicht zu diesem Verein.", request_id: context.request_id, retryable: false });
    }
    // In a department context both accounts belong to that department — the
    // service would decide by all the person's rights (review K14 R2-B3).
    if (context.department_id && row.department_id !== context.department_id) {
      throw createConnectorError({ code: "TENANT_MISMATCH", message: "Geldkonto: Das Konto gehört nicht zur gewählten Abteilung — für Konten mehrerer Abteilungen den vereinsweiten Kontext wählen.", request_id: context.request_id, retryable: false });
    }
    return row;
  };
  return [find(fromId), find(toId)];
}

export async function accountTransferShow(client: ComvenioApiClient, context: RequestContext, transferId: string): Promise<JsonObject> {
  const transfer = record(await request(client, context, "GET", `/clubs/${context.club_id}/account-transfers/${transferId}`));
  if (transfer.id !== transferId || typeof transfer.from_account_id !== "string" || typeof transfer.to_account_id !== "string") {
    throw createConnectorError({ code: "TENANT_MISMATCH", message: "Übertrag: Der Finance-Service lieferte keinen prüfbaren Übertrag.", request_id: context.request_id, retryable: false });
  }
  await transferAccounts(client, context, transfer.from_account_id, transfer.to_account_id);
  return transfer;
}

// The service books without a date on today (Europe/Berlin). The date goes
// into the input before the preview and the confirmation digest, so the preview
// shows the day that is booked (review K14 R2-B2).
export function transferDateDefault(input: JsonObject): void {
  const body = input.data;
  if (body === null || typeof body !== "object" || Array.isArray(body)) return;
  if (typeof body.transfer_date === "string" && body.transfer_date.length > 0) return;
  body.transfer_date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
}

// 04 DC-8: ungeplant ohne Rubrik und ohne Kategorie fällt vor jedem Aufruf auf —
// in der Vorschau (vor ihren Lesezugriffen) und im Handler (hub.ts).
export function unplannedCheck(input: JsonObject, context: RequestContext): void {
  const body = input.data !== null && typeof input.data === "object" && !Array.isArray(input.data) ? input.data : {};
  const rubric = typeof body.rubric_id === "string" && body.rubric_id.length > 0;
  const category = typeof body.category === "string" && body.category.trim().length > 0;
  if (!rubric && !category) {
    throw createConnectorError({ code: "VALIDATION_FAILED", message: "entry_create_unplanned: rubric_id oder category angeben — der Posten „Ungeplant · <Rubrik>“ braucht eines davon.", request_id: context.request_id, retryable: false });
  }
}

// ── bereich-als-sicht-04 ──────────────────────────────────────────────

// TD-S2 (budget-saison §5.3), exactly as the service computes it (Fraction
// and Decimal ROUND_HALF_EVEN): per calendar month the share of its days as a
// fraction, amounts rounded cumulatively half to even — so the parts add up
// to the cent and match the service to the cent (review K9 R2-6).
type Frac = { n: bigint; d: bigint };
function gcd(a: bigint, b: bigint): bigint { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a || 1n; }
function frac(n: bigint, d: bigint): Frac { const g = gcd(n, d); return { n: n / g, d: d / g }; }
function add(a: Frac, b: Frac): Frac { return frac(a.n * b.d + b.n * a.d, a.d * b.d); }
function days(year: number, month: number): number { return new Date(Date.UTC(year, month, 0)).getUTCDate(); }
function parse(value: string): Date { return new Date(`${value}T00:00:00Z`); }
function monthShare(start: Date, end: Date): Frac {
  let total: Frac = { n: 0n, d: 1n };
  if (end < start) return total;
  for (let y = start.getUTCFullYear(), m = start.getUTCMonth() + 1; y < end.getUTCFullYear() || (y === end.getUTCFullYear() && m <= end.getUTCMonth() + 1); m === 12 ? (m = 1, y += 1) : (m += 1)) {
    const n = days(y, m);
    const first = Math.max(start.getTime(), Date.UTC(y, m - 1, 1));
    const last = Math.min(end.getTime(), Date.UTC(y, m - 1, n));
    total = add(total, frac(BigInt(Math.round((last - first) / 86_400_000) + 1), BigInt(n)));
  }
  return total;
}
function roundHalfEven(value: Frac): bigint {
  const negative = value.n < 0n;
  const n = negative ? -value.n : value.n;
  const q = n / value.d;
  const r = n % value.d;
  const twice = 2n * r;
  const up = twice > value.d || (twice === value.d && q % 2n === 1n);
  const rounded = up ? q + 1n : q;
  return negative ? -rounded : rounded;
}
function cumulative(amount: bigint, span: [Date, Date], until: Date, total: Frac): bigint {
  if (until < span[0]) return 0n;
  const part = monthShare(span[0], until < span[1] ? until : span[1]);
  return roundHalfEven(frac(amount * part.n * total.d, part.d * total.n));
}
export function windowShare(amount: number, span: [string, string], part: [string, string]): number {
  const s: [Date, Date] = [parse(span[0]), parse(span[1])];
  const p: [Date, Date] = [parse(part[0]), parse(part[1])];
  const total = monthShare(s[0], s[1]);
  if (!amount || total.n === 0n) return 0;
  const from = p[0] > s[0] ? p[0] : s[0];
  const until = p[1] < s[1] ? p[1] : s[1];
  if (from > until) return 0;
  const before = new Date(from.getTime() - 86_400_000);
  const value = BigInt(amount);
  return Number(cumulative(value, s, until, total) - cumulative(value, s, before, total));
}

// 04 DC-5: node_kind DEPARTMENT when only node_id is named (the club as
// "club"), and window_start the running window from `show` — before the
// preview and before the call (review K9 R2-5).
export async function periodDefaults(input: JsonObject, context: RequestContext, client?: ComvenioApiClient, window = false): Promise<void> {
  if ((input.node_kind === undefined || input.node_kind === null) && input.node_id !== undefined && input.node_id !== null) {
    input.node_kind = input.node_id === "club" ? "CLUB" : "DEPARTMENT";
  }
  if (!window || typeof input.window_start === "string") return;
  if (!client || !context.club_id || typeof input.node_kind !== "string" || input.node_id === undefined || input.node_id === null) {
    throw createConnectorError({ code: "VALIDATION_FAILED", message: "window_start fehlt und das laufende Fenster ist nicht bestimmbar — window_start angeben.", request_id: context.request_id, retryable: false });
  }
  const period = record(await request(client, context, "GET", `/clubs/${context.club_id}/budget-periods/${input.node_kind}/${String(input.node_id)}`));
  const current = (Array.isArray(period.windows) ? period.windows.map(record) : []).find((w) => w.current === true);
  if (!current || typeof current.start !== "string") {
    throw createConnectorError({ code: "VALIDATION_FAILED", message: "Der Zeitraum hat kein laufendes Fenster — window_start angeben.", request_id: context.request_id, retryable: false });
  }
  input.window_start = current.start;
}

function shiftDay(value: string, days: number): string {
  return new Date(parse(value).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

// Months of the span no club plan covers — the service then refuses the
// position as a whole (409 window_plan_missing), so the preview must not show
// the covered parts as if they would be created (review K9 R3-8).
function uncoveredParts(span: [string, string], plans: [string, string][]): { from: string; until: string }[] {
  const gaps: { from: string; until: string }[] = [];
  let cursor = span[0];
  for (const [start, end] of [...plans].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (cursor > span[1]) break;
    if (end < cursor) continue;
    if (start > cursor) gaps.push({ from: cursor, until: shiftDay(start, -1) < span[1] ? shiftDay(start, -1) : span[1] });
    const next = shiftDay(end, 1);
    if (next > cursor) cursor = next;
  }
  if (cursor <= span[1]) gaps.push({ from: cursor, until: span[1] });
  return gaps;
}

// The parts a window position would get: one per club plan the span touches.
async function windowParts(
  client: ComvenioApiClient,
  context: RequestContext,
  data: JsonObject,
): Promise<{ parts: JsonValue[]; uncovered: { from: string; until: string }[] } | null> {
  try {
    if (!context.club_id || typeof data.window_start !== "string") return null;
    const body = record(data.data ?? null);
    const period = record(await request(client, context, "GET", `/clubs/${context.club_id}/budget-periods/${String(data.node_kind)}/${String(data.node_id)}`));
    const windows = Array.isArray(period.windows) ? period.windows.map(record) : [];
    const window = windows.find((w) => w.start === data.window_start);
    if (!window || typeof window.end !== "string") return null;
    const span: [string, string] = [typeof body.planned_from === "string" ? body.planned_from : data.window_start, typeof body.planned_until === "string" ? body.planned_until : window.end];
    const plans = await request(client, context, "GET", `/clubs/${context.club_id}/finance-plans`);
    const club = (Array.isArray(plans) ? plans.map(record) : []).filter((p) => (p.department_id ?? null) === null && typeof p.period_start === "string" && typeof p.period_end === "string");
    const uncovered = uncoveredParts(span, club.map((p) => [String(p.period_start), String(p.period_end)] as [string, string]));
    const parts: JsonValue[] = [];
    for (const plan of club.sort((a, b) => String(a.period_start).localeCompare(String(b.period_start)))) {
      const from = String(plan.period_start) > span[0] ? String(plan.period_start) : span[0];
      const until = String(plan.period_end) < span[1] ? String(plan.period_end) : span[1];
      if (from > until) continue;
      parts.push({
        plan_id: plan.id ?? null, label: plan.label ?? null, planned_from: from, planned_until: until,
        expense_planned_cents: windowShare(Number(body.expense_planned_cents ?? 0), span, [from, until]),
        revenue_planned_cents: windowShare(Number(body.revenue_planned_cents ?? 0), span, [from, until]),
      });
    }
    return { parts, uncovered };
  } catch {
    return null;
  }
}

async function accountOf(client: ComvenioApiClient, context: RequestContext, accountId: string): Promise<JsonObject | null> {
  try {
    if (!context.club_id) return null;
    const rows = await request(client, context, "GET", `/clubs/${context.club_id}/money-accounts`, { query: { include_archived: "true" } });
    return (Array.isArray(rows) ? rows.map(record) : []).find((row) => row.id === accountId) ?? null;
  } catch {
    return null;
  }
}

// Decision 2026-12-07: the own device a revocation ends, read from the own device list. null
// when it cannot be read — the preview then says so instead of naming nothing.
async function ownDevice(client: ComvenioApiClient, context: RequestContext, deviceId: string): Promise<JsonObject | null> {
  try {
    const answer = record(await request(client, context, "GET", "/finance-crypto/me/devices"));
    return (Array.isArray(answer.devices) ? answer.devices.map(record) : []).find((row) => row.id === deviceId) ?? null;
  } catch {
    return null;
  }
}

// finance-key-grant-cli v1 § 2: the waiting device a grant opens the club key for, read from the
// club's access list before the confirmation. A refusal of the read (403, 423, …) stays what it
// is; only a device that is not waiting — or waits for another person — is device_not_waiting.
export const DEVICE_NOT_WAITING = "device_not_waiting";
async function waitingDevice(client: ComvenioApiClient, context: RequestContext, deviceId: string, userId: string | null): Promise<JsonObject> {
  if (!context.club_id) throw createConnectorError({ code: "CLUB_SELECTION_REQUIRED", message: "Bitte wähle zuerst einen Verein aus.", request_id: context.request_id, retryable: false });
  const answer = record(await request(client, context, "GET", `/finance-crypto/clubs/${context.club_id}/members-with-access`));
  const device = (Array.isArray(answer.waiting_devices) ? answer.waiting_devices.map(record) : []).find((row) => row.id === deviceId);
  if (!device || device.user_id !== userId) {
    throw createConnectorError({
      code: "NOT_FOUND", detail: DEVICE_NOT_WAITING, retryable: false, request_id: context.request_id,
      message: "Das Gerät wartet in diesem Verein nicht auf einen Zugang; es wurde nichts gesendet. „comvenio finance grant“ ohne Angabe listet die wartenden Geräte.",
    });
  }
  return device;
}

// finanz-fluss v1.1a § 6.5: the case a manual resolution closes, read before the confirmation.
// null when it cannot be read or belongs to another club — the preview then says so.
async function shortfallCase(client: ComvenioApiClient, context: RequestContext, caseId: string): Promise<JsonObject | null> {
  try {
    if (!context.club_id) return null;
    const found = record(await request(client, context, "GET", `/clubs/${context.club_id}/finance/cash-shortfalls/${caseId}`));
    return found.id === caseId && found.club_id === context.club_id ? found : null;
  } catch {
    return null;
  }
}

// Whether the entry creates „Ungeplant · <Rubrik>“ — read from the positions of the plan.
async function unplannedPosition(client: ComvenioApiClient, context: RequestContext, data: JsonObject): Promise<boolean | null> {
  try {
    if (!context.club_id || typeof data.plan_id !== "string") return null;
    const body = record(data.data ?? null);
    const rows = await request(client, context, "GET", `/clubs/${context.club_id}/finance-plans/by-id/${data.plan_id}/positions`);
    const kind = body.node_kind ?? (body.node_id ? "DEPARTMENT" : "CLUB");
    const exists = (Array.isArray(rows) ? rows.map(record) : []).some((row) => {
      if (row.plan_source !== "UNPLANNED" || row.parent_position_id) return false;
      const team = kind === "TEAM" ? body.node_id : null;
      if ((row.team_id ?? null) !== (team ?? null)) return false;
      if (kind === "DEPARTMENT" && row.department_id !== body.node_id) return false;
      if (kind === "CLUB" && row.department_id) return false;
      if (typeof body.rubric_id === "string") return row.rubric_id === body.rubric_id;
      return !row.rubric_id && String(row.category ?? "").toLowerCase() === String(body.category ?? "Sonstiges").trim().toLowerCase();
    });
    return !exists;
  } catch {
    return null;
  }
}

export const PERIOD_WINDOW_OPS = new Set(["tree", "frame_set", "frame_versions", "statement", "window_position_create"]);

// finanz-fluss v1.3 (Gegenlesen 704caf8d..51b24773, 9): what a person confirms for a funding case,
// a decision or an instalment — read before the click where it can be read. No free text of the
// input reaches the dialog; only whether one is there, with the request of B10.
const FUNDING_ACTION = "cai.finance.34.investment_funding";
export const PRIVATE_NAMES_HINT = "Bitte keine Namen privater Personen in Zweck, Auflagen, Gegenpartei oder Begründung eintragen.";
const APPLICATION_NOTE = "Anrechnung zuerst auf die Rückforderung, dann auf die Zinsen ist nur eine Anzeigeregel; maßgeblich sind Bescheid oder Vereinbarung.";
const day = (value: JsonValue | undefined): string | null => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : null);
const cents = (value: JsonValue | undefined): number | null => (typeof value === "number" && Number.isInteger(value) ? value : null);
const euroText = (value: number | null) => (value === null ? "—" : `${(value / 100).toFixed(2).replace(".", ",")} €`);
/**
 * The club plan of a day as the service finds it (club_plan_on: no department, period holds the
 * day, earliest start first) and what it means for a write there: OPEN takes it, CLOSED and
 * MISSING do not, UNREAD could not be read (Gegenlesen 51b24773..1aba4c74, 10).
 */
type PlanOfDay = { state: "OPEN" | "CLOSED" | "MISSING" | "UNREAD"; plan: JsonObject | null };
async function clubPlanOn(client: ComvenioApiClient, context: RequestContext, onDay: string | null): Promise<PlanOfDay> {
  try {
    if (!context.club_id || onDay === null) return { state: "UNREAD", plan: null };
    const rows = await request(client, context, "GET", `/clubs/${context.club_id}/finance-plans`);
    if (!Array.isArray(rows)) return { state: "UNREAD", plan: null };
    const plan = rows.map(record).filter((p) => !p.department_id && typeof p.period_start === "string" && typeof p.period_end === "string"
      && p.period_start <= onDay && p.period_end >= onDay).sort((a, b) => String(a.period_start).localeCompare(String(b.period_start)))[0] ?? null;
    return { state: plan === null ? "MISSING" : plan.status === "CLOSED" ? "CLOSED" : "OPEN", plan };
  } catch {
    return { state: "UNREAD", plan: null };
  }
}
/** The club plans, for the years of the plans an assignment touches. */
async function clubPlans(client: ComvenioApiClient, context: RequestContext): Promise<JsonObject[] | null> {
  try {
    if (!context.club_id) return null;
    const rows = await request(client, context, "GET", `/clubs/${context.club_id}/finance-plans`);
    return Array.isArray(rows) ? rows.map(record) : null;
  } catch {
    return null;
  }
}
/** The year of a plan for the dialog: its own field, else the year of its start. */
const planYear = (plan: JsonObject | null | undefined): number | null => cents(plan?.year) ?? (typeof plan?.period_start === "string" ? Number(plan.period_start.slice(0, 4)) : null);
// steuerprofil v2.5 § A.5 with the service's assign path (loan_instalments._assign): a day stated
// by a person or a source counts; an assumed one does not.
const STATED_ORIGINS = new Set(["ENTERED", "SOURCE"]);
/**
 * The entries an assignment names, as they stand (B7): amounts, plan and payment day — read only
 * after the loan and every entry were found in the club (checkBeforePreview).
 */
async function assignedEntries(client: ComvenioApiClient, context: RequestContext, ids: JsonValue[]): Promise<JsonObject[] | null> {
  const rows: JsonObject[] = [];
  for (const id of ids) {
    if (typeof id !== "string") return null;
    const entry = await entryShow(client, context, id);
    if (entry === null) return null;
    rows.push(entry);
  }
  return rows;
}
/**
 * The payment day the service will give the instalment: in an existing group the day of the group
 * (the entries carry it), else the day sent, else the one day the entries state — none means the
 * service asks for payment_date.
 */
function effectivePaymentDay(rows: JsonObject[], sent: string | null): { day: string | null; basis: "GROUP" | "SENT" | "STATED" | "NONE" } {
  if (rows.some((row) => typeof row.document_group_id === "string")) {
    const days = new Set(rows.map((row) => day(row.payment_date) ?? day(row.booking_date)));
    return { day: days.size === 1 ? [...days][0] ?? null : null, basis: "GROUP" };
  }
  if (sent !== null) return { day: sent, basis: "SENT" };
  const stated = new Set(rows.filter((row) => typeof row.payment_date_origin === "string" && STATED_ORIGINS.has(row.payment_date_origin)).map((row) => day(row.payment_date)));
  return stated.size === 1 && [...stated][0] ? { day: [...stated][0]!, basis: "STATED" } : { day: null, basis: "NONE" };
}
async function scheduleRow(client: ComvenioApiClient, context: RequestContext, detailId: string, no: number): Promise<JsonObject | null> {
  try {
    const schedule = record(await request(client, context, "GET", `/loan-details/${detailId}/schedule`));
    if (schedule.loan_detail_id !== detailId) return null;
    return (Array.isArray(schedule.rows) ? schedule.rows.map(record) : []).find((row) => row.no === no) ?? null;
  } catch {
    return null;
  }
}
function textsPresent(body: JsonObject, keys: string[]): string[] {
  return keys.filter((key) => typeof body[key] === "string" && (body[key] as string).trim() !== "");
}
async function fundingPreview(operation: string, data: JsonObject, context: RequestContext, client?: ComvenioApiClient): Promise<{ effect: JsonValue; safe_summary: string } | null> {
  const body = record(data.data ?? null);
  if (operation === "instalment_book") {
    const detailId = typeof data.detail_id === "string" ? data.detail_id : null;
    const no = cents(data.no);
    const assign = body.existing_entry_ids !== undefined && body.existing_entry_ids !== null;
    const row = client && detailId && no !== null ? await scheduleRow(client, context, detailId, no) : null;
    const bookingDay = day(body.booking_date);
    const sentPayment = day(body.payment_date);
    const target = client && !assign ? await clubPlanOn(client, context, bookingDay) : null;
    const interest = cents(body.interest_cents) ?? (assign ? null : 0);
    const principal = cents(body.principal_cents) ?? (assign ? null : 0);
    const differs = row === null || assign ? null : interest !== cents(row.interest_cents) || principal !== cents(row.principal_cents);
    // Assigning: the entries as they stand — their amounts, plan and payment day (finding 10).
    const entries = client && assign && Array.isArray(body.existing_entry_ids) ? await assignedEntries(client, context, body.existing_entry_ids) : null;
    const plans = client && entries ? await clubPlans(client, context) : null;
    const payment = entries ? effectivePaymentDay(entries, sentPayment) : null;
    const assigned = (entries ?? []).map((entry) => {
      const plan = plans?.find((p) => p.id === entry.finance_plan_id) ?? null;
      return {
        entry_id: typeof entry.id === "string" ? entry.id : null, expense_cents: cents(entry.expense_cents), revenue_cents: cents(entry.revenue_cents),
        booking_date: day(entry.booking_date), payment_date: day(entry.payment_date), payment_date_origin: typeof entry.payment_date_origin === "string" ? entry.payment_date_origin : null,
        finance_plan_id: typeof entry.finance_plan_id === "string" ? entry.finance_plan_id : null, finance_plan_year: planYear(plan), in_payment_group: typeof entry.document_group_id === "string",
      };
    });
    const effect = {
      type: "loan_instalment_booking", mode: assign ? "ASSIGN" : "BOOK", detail_id: detailId, no, schedule_read: row !== null,
      due_date: day(row?.due_date), schedule_interest_cents: cents(row?.interest_cents), schedule_principal_cents: cents(row?.principal_cents),
      interest_cents: interest, principal_cents: principal, differs_from_schedule: differs,
      booking_date: bookingDay, payment_date: sentPayment, confirm_payment_date: body.confirm_payment_date === true,
      finance_plan_id: typeof target?.plan?.id === "string" ? target.plan.id : null, finance_plan_year: planYear(target?.plan), finance_plan_state: target?.state ?? null,
      existing_entries: assign && Array.isArray(body.existing_entry_ids) ? body.existing_entry_ids.length : 0,
      ...(assign ? { entries_read: entries !== null, entries: assigned, effective_payment_date: payment?.day ?? null, effective_payment_date_basis: payment?.basis ?? null } : {}),
    };
    const planText = target === null ? "" : target.state === "OPEN" ? `, Haushalt ${String(planYear(target.plan) ?? target.plan?.id)}`
      : target.state === "CLOSED" ? `, Haushalt ${String(planYear(target.plan) ?? target.plan?.id)} ist geschlossen — der Dienst lehnt ab` : target.state === "MISSING" ? ", kein Vereinshaushalt umfasst den Buchungstag — der Dienst lehnt ab" : ", Haushalt nicht gelesen";
    const entryText = entries === null ? " (Buchungen nicht gelesen)"
      : `: ${assigned.map((e) => `${euroText(e.expense_cents)} am ${e.booking_date ?? "—"} im Haushalt ${e.finance_plan_year ?? "—"}${e.in_payment_group ? " (Zahlungsgruppe)" : ""}`).join("; ")}`;
    const paymentText = payment === null ? `Zahlungstag ${sentPayment ?? "—"}`
      : payment.basis === "GROUP" ? `Zahlungstag der Zahlungsgruppe ${payment.day ?? "—"} (ein gesendeter Tag ändert ihn nicht)`
      : payment.basis === "NONE" ? "kein gemeinsamer angegebener Zahlungstag — der Dienst verlangt payment_date mit confirm_payment_date"
      : `wirksamer Zahlungstag ${payment.day}${payment.basis === "STATED" ? " (aus den Buchungen)" : ""}`;
    const safe_summary = assign
      ? `Rate ${no ?? "—"} des Darlehens${row ? ` (fällig ${String(row.due_date)}, Plan: Zins ${euroText(cents(row.interest_cents))}, Tilgung ${euroText(cents(row.principal_cents))})` : " (Tilgungsplan nicht gelesen)"} wird ${effect.existing_entries} vorhandenen Buchung(en) zugeordnet${entryText}; ${paymentText}.`
      : `Rate ${no ?? "—"} des Darlehens${row ? ` (fällig ${String(row.due_date)})` : " (Tilgungsplan nicht gelesen)"} buchen: Zins ${euroText(interest)}, Tilgung ${euroText(principal)}, Buchungstag ${bookingDay ?? "—"}, Zahlungstag ${sentPayment ?? "—"}${planText}.`
        + (differs ? ` Weicht vom Tilgungsplan ab (Plan: Zins ${euroText(cents(row!.interest_cents))}, Tilgung ${euroText(cents(row!.principal_cents))}).` : "");
    return { effect, safe_summary };
  }
  if (operation === "decision_create") {
    const repayment = cents(body.repayment_cents) ?? 0;
    const interest = cents(body.repayment_interest_cents) ?? 0;
    const correction = typeof body.corrects_decision_id === "string";
    const dueItem = repayment > 0 && !correction;
    const effectiveDay = day(body.effective_from) ?? day(body.decided_on);
    const target = client && dueItem ? await clubPlanOn(client, context, effectiveDay) : null;
    const expected = typeof body.expected_open_item_plan_id === "string" ? body.expected_open_item_plan_id : null;
    // The service's order (funding_cases.create_decision): a named plan other than the plan of the
    // day refuses everything; a missing or closed plan keeps the decision without its item.
    const mismatch = dueItem && expected !== null && target !== null && target.state !== "UNREAD" && expected !== (target.plan?.id ?? null);
    const outcome = !dueItem ? "NO_ITEM" : target === null || target.state === "UNREAD" ? "UNREAD" : mismatch ? "REFUSED_PLAN_MISMATCH"
      : target.state === "OPEN" ? "ITEM_CREATED" : "DECISION_WITHOUT_ITEM";
    const duplicate = body.confirm_duplicate === true;
    const reasons = textsPresent(body, ["reason"]);
    const effect = {
      type: "funding_decision", case_id: typeof data.case_id === "string" ? data.case_id : null, kind: typeof body.kind === "string" ? body.kind : null,
      decided_on: day(body.decided_on), notified_on: day(body.notified_on), effective_from: day(body.effective_from),
      valid_claim_cents: cents(body.valid_claim_cents), repayment_cents: cents(body.repayment_cents), repayment_due: day(body.repayment_due),
      repayment_interest_cents: cents(body.repayment_interest_cents), corrects_decision_id: correction ? body.corrects_decision_id as string : null,
      opens_open_item: outcome === "ITEM_CREATED", open_item_outcome: outcome, open_item_plan_state: target?.state ?? null,
      open_item_plan_id: typeof target?.plan?.id === "string" ? target.plan.id : null, open_item_plan_year: planYear(target?.plan),
      expected_open_item_plan_id: expected,
      confirm_duplicate: duplicate, interest_open_item_manual: interest > 0, reason_present: reasons.length > 0,
      ...(interest > 0 ? { repayment_application_note: APPLICATION_NOTE } : {}),
    };
    const year = String(planYear(target?.plan) ?? target?.plan?.id ?? "—");
    const itemText = outcome === "ITEM_CREATED" ? ` Er legt die Rückforderung ${euroText(repayment)} als offenen Posten im Haushalt ${year} an.`
      : outcome === "DECISION_WITHOUT_ITEM" ? (target?.state === "CLOSED"
        ? ` Der Haushalt ${year}, der den ${effectiveDay} umfasst, ist geschlossen: Der Bescheid wird gespeichert, ein offener Posten entsteht nicht (Warnung repayment_open_item_not_created).`
        : ` Kein Vereinshaushalt umfasst den ${effectiveDay ?? "—"}: Der Bescheid wird gespeichert, ein offener Posten entsteht nicht (Warnung repayment_open_item_not_created).`)
      : outcome === "REFUSED_PLAN_MISMATCH" ? ` Der erwartete Haushalt ist nicht der Haushalt des ${effectiveDay ?? "—"}${target?.state === "MISSING" ? " (keiner umfasst den Tag)" : ` (${year})`}: Der Dienst lehnt ab (open_item_plan_mismatch), nichts wird gespeichert.`
      : outcome === "UNREAD" ? ` Ob die Rückforderung ${euroText(repayment)} als offener Posten entsteht, ist nicht gelesen (Vereinshaushalt des ${effectiveDay ?? "—"}).`
      : correction && repayment > 0 ? " Eine Berichtigung ändert keinen offenen Posten." : "";
    const safe_summary = `Bescheid ${effect.kind ?? "—"} vom ${effect.decided_on ?? "—"} erfassen: Anspruch ${euroText(effect.valid_claim_cents)}, Rückforderung ${euroText(repayment)}${interest > 0 ? `, Zinsen ${euroText(interest)} (ohne offenen Posten)` : ""}.${itemText}`
      + (duplicate ? " Doppelerfassung bewusst bestätigt (confirm_duplicate): Der Bescheid wird auch neben einem gleichen Eintrag angelegt." : " Ohne confirm_duplicate: Ein gleicher Bescheid (Art, Datum, Anspruch) wird abgelehnt.")
      + (interest > 0 ? ` ${APPLICATION_NOTE}` : "") + (reasons.length ? ` ${PRIVATE_NAMES_HINT}` : "");
    return { effect, safe_summary };
  }
  if (operation === "funding_case_create" || operation === "funding_case_update") {
    const instalments = Array.isArray(body.instalments) ? body.instalments.map(record) : null;
    const texts = textsPresent(body, ["purpose", "conditions", "counterparty"]);
    const conditions = record(body.conditions_check ?? null).state;
    const effect = {
      type: "funding_case_change", creates: operation === "funding_case_create",
      case_id: typeof data.case_id === "string" ? data.case_id : null, source_id: typeof data.source_id === "string" ? data.source_id : null,
      basis: typeof body.basis === "string" ? body.basis : null, conditions_state: typeof conditions === "string" ? conditions : null,
      instalments: instalments === null ? null : instalments.length, instalments_cents: instalments === null ? null : instalments.reduce((total, row) => total + (cents(row.amount_cents) ?? 0), 0),
      fields: Object.keys(body).sort(), texts_present: texts,
    };
    const safe_summary = `${effect.creates ? "Fördervorgang anlegen" : "Fördervorgang ändern"}: ${effect.fields.length ? `Felder ${effect.fields.join(", ")}` : "keine Felder"}`
      + (effect.basis ? `, Grundlage ${effect.basis}` : "") + (effect.conditions_state ? `, Bedingungen ${effect.conditions_state}` : "")
      + (instalments ? `, ${instalments.length} Raten über ${euroText(effect.instalments_cents)}` : "") + `. ${PRIVATE_NAMES_HINT}`;
    return { effect, safe_summary };
  }
  return null;
}

// finance-audit-assignment v1.3 § 5: what the web app warns about when it assigns, computed the same
// way before the click. The reads (candidates of the plan, the plan) are the ones of the preview only.
type AuditReason = "FINANCE_RIGHT" | "BOOKED" | "CLOSED";
const AUDIT_REASON_WORDS: Readonly<Record<AuditReason, string>> = { FINANCE_RIGHT: "verwaltet Finanzen", BOOKED: "hat im Jahr gebucht", CLOSED: "hat abgeschlossen" };
function dayOf(value: JsonValue | undefined): string | null { return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/u.test(value) ? value.slice(0, 10) : null; }
async function auditPeriod(client: ComvenioApiClient | undefined, context: RequestContext, planId: string | null): Promise<AuditPeriod> {
  const unknown: AuditPeriod = { known: false, end: null, year: null };
  if (!client || !context.club_id || !planId) return unknown;
  try {
    const plan = record(await request(client, context, "GET", `/clubs/${context.club_id}/finance-plans/by-id/${planId}`));
    // A plan of another club shows nothing: the preview runs before the service's own checks.
    return plan.id === planId && plan.club_id === context.club_id ? { known: true, end: dayOf(plan.period_end), year: Number.isInteger(plan.year) ? plan.year as number : null } : unknown;
  } catch {
    return unknown;
  }
}
async function auditConfirmCheck(client: ComvenioApiClient | undefined, context: RequestContext, data: JsonObject): Promise<{ effect: { may_confirm: boolean | null; independent: boolean | null; not_independent_reason: JsonValue; period_end: string | null; confirm_hints: string[] }; sentences: string[]; plan: string }> {
  const planId = typeof data.finance_plan_id === "string" ? data.finance_plan_id : null;
  const userId = typeof data.user_id === "string" ? data.user_id : null;
  let independent: boolean | null = null;
  let reason: AuditReason | null = null;
  let period: AuditPeriod = { known: false, end: null, year: null };
  if (client && context.club_id && planId && userId) {
    try {
      const rows = await request(client, context, "GET", `/clubs/${context.club_id}/finance-plans/by-id/${planId}/audit-candidates`);
      const found = Array.isArray(rows) ? rows.map(record).find((row) => row.user_id === userId) : undefined;
      if (found && typeof found.independent === "boolean") {
        independent = found.independent;
        const word = found.not_independent_reason ?? found.reason;
        if (word === "FINANCE_RIGHT" || word === "BOOKED" || word === "CLOSED") reason = word;
      }
    } catch { /* unknown stays null */ }
    period = await auditPeriod(client, context, planId);
  }
  const { known: periodKnown, end: periodEnd } = period;
  const validUntil = dayOf(data.valid_until as JsonValue);
  const hints: string[] = [];
  const sentences: string[] = [];
  if (independent === false) {
    hints.push("not_independent");
    sentences.push(`Die Person ist für diesen Plan nicht unabhängig${reason ? ` (${AUDIT_REASON_WORDS[reason]})` : ""}: Die Zuweisung ruht, der Dienst lehnt sie ab oder sie kann nicht bestätigen.`);
  } else if (independent === null) {
    hints.push("independence_unknown");
    sentences.push("Ob die Person unabhängig ist, konnte nicht gelesen werden.");
  }
  if (!periodKnown) {
    hints.push("period_unknown");
    sentences.push("Das Ende des Zeitraums konnte nicht gelesen werden.");
  } else if (periodEnd === null) {
    hints.push("period_undefined");
    sentences.push("Der Zeitraum des Plans ist unvollständig: Bestätigen ist erst mit Anfang und Ende möglich.");
  } else if (validUntil !== null && validUntil <= periodEnd) {
    hints.push("valid_until_not_after_period_end");
    sentences.push(`Mit diesem Enddatum kann die Person lesen, aber nicht bestätigen: Der Zeitraum endet am ${periodEnd}.`);
  }
  const mayConfirm = independent === null || !periodKnown ? null : hints.length === 0;
  return { effect: { may_confirm: mayConfirm, independent, not_independent_reason: reason, period_end: periodEnd, confirm_hints: hints }, sentences, plan: planInWords(period, data.finance_plan_id) };
}

export async function buildK14Preview(definition: K14ActionDefinition, operation: K14OperationDefinition, input: JsonValue, context: RequestContext, client?: ComvenioApiClient): Promise<K14PreviewContent> {
  const data = record(input);
  if (definition.action_id === "cai.finance.39.budget_period") await periodDefaults(data, context, client, PERIOD_WINDOW_OPS.has(operation.operation));
  const effects: JsonValue[] = [{ type: "backend_mutation", action_id: definition.action_id, operation: operation.operation, target: identifier(data), external_effect: operation.external_effect }];
  // Was der Mensch vor dem Klick wissen muss, ist nicht die Route, sondern die
  // Reichweite: Ein geschlossenes Jahr nimmt keine Buchung mehr an, ein
  // übernommener Plan legt auf einen Schlag viele Posten an, und eine Freigabe
  // macht aus einem Entwurf einen verbuchten Beleg.
  if (definition.action_id === "cai.finance.05.plan_close") effects.push({ type: "plan_lock", year: data.year ?? null, blocks_further_bookings: true, forced: data.force === true });
  if (definition.action_id === "cai.finance.07.plan_copy") {
    effects.push({ type: "bulk_position_creation", source_year: data.source_year ?? null, target_year: data.year ?? null, selected_positions: Array.isArray(data.position_ids) ? data.position_ids.length : null, includes_non_recurring: data.include_non_recurring === true });
  }
  // budget-organigramm-01 section 4.5: the sub positions go along; the answer
  // names them in deleted_ids. The preview names each one before the click.
  if (definition.action_id === "cai.finance.12.position_delete") {
    const positionId = typeof data.position_id === "string" ? data.position_id : null;
    const unter = client && positionId ? await subPositions(client, context, positionId) : null;
    effects.push({ type: "position_removal", position_id: positionId, affects_attached_bookings: true, includes_sub_positions: true, sub_positions_read: unter?.complete === true });
    for (const kind of unter?.rows ?? [])
      effects.push({ type: "position_removal", position_id: kind.id ?? null, name: kind.name ?? null, parent_position_id: positionId, expense_planned_cents: kind.expense_planned_cents ?? null });
  }
  // belegerfassung-03: the receipt goes to this entry for good — never replaced.
  if (definition.action_id === "cai.finance.25.entry_correction" && operation.operation === "receipt_attach") {
    const eingabe = record(data.data as JsonValue);
    const entryId = typeof eingabe.entry_id === "string" ? eingabe.entry_id : null;
    const buchung = client && entryId ? await entryShow(client, context, entryId) : null;
    effects.push({
      type: "receipt_attach", scan_id: data.scan_id ?? null, entry_id: entryId, entry_read: buchung !== null,
      entry_number: buchung?.entry_number ?? null, description: buchung?.description ?? null, booking_date: buchung?.booking_date ?? null,
      revenue_cents: buchung?.revenue_cents ?? null, expense_cents: buchung?.expense_cents ?? null, permanent: true,
    });
  }
  // buchhaltung-10-01/-04: a link change names the position, where it points
  // now and where it will point, and whether a closed plan is touched.
  if (definition.action_id === "cai.finance.25.entry_correction" && ["position_link_set", "position_link_remove"].includes(operation.operation)) {
    const positionId = typeof data.position_id === "string" ? data.position_id : null;
    const position = client && positionId ? await positionShow(client, context, positionId) : null;
    const setting = operation.operation === "position_link_set";
    effects.push({
      type: "position_link_change", position_id: positionId, position_read: position !== null, name: position?.name ?? null,
      from: position ? { type: position.context_type ?? null, id: position.context_id ?? null, role: position.event_role ?? null } : null,
      to: setting ? { type: data.target_type ?? null, id: data.target_id ?? null, role: data.role ?? "MAIN" } : null,
      closed_plan_confirmed: data.confirm_closed_plan === true,
    });
  }
  // DC-8: a frame change shows the old and the new amount and the reason.
  const rahmen = (definition.action_id === "cai.finance.36.budget_organigram" && operation.operation === "frame_set")
    || (definition.action_id === "cai.finance.37.budget_season" && operation.operation === "season_frame_set")
    || (definition.action_id === "cai.finance.39.budget_period" && operation.operation === "frame_set");
  if (rahmen) {
    const payload = record(data.data ?? null);
    const before = client ? await currentFrame(client, context, data) : undefined;
    const windowFrame = typeof data.window_start === "string";
    effects.push({ type: "frame_change", node_kind: (windowFrame ? data.frame_kind : data.node_kind) ?? null, node_id: (windowFrame ? data.frame_id : data.node_id) ?? null, ...(data.season_start ? { season_start: data.season_start } : {}), ...(windowFrame ? { window_start: data.window_start } : {}), old_amount_cents: before ?? null, old_amount_read: before !== undefined, new_amount_cents: payload.amount_cents ?? null, reason: payload.reason ?? null });
  }
  // buchhaltung-13-04 DC-5: eine Umbuchung zeigt vor der Entscheidung Betrag,
  // Abteilungen und Zustand — aus show, gelesen vor der Bestätigung.
  if (definition.action_id === "cai.finance.27.department_transfer" && ["confirm", "reject", "withdraw"].includes(operation.operation)) {
    const transferId = typeof data.transfer_id === "string" ? data.transfer_id : null;
    const transfer = client && transferId ? await transferShow(client, context, transferId) : null;
    effects.push({
      type: "department_transfer_decision", step: operation.operation, transfer_id: transferId, transfer_read: transfer !== null,
      amount_cents: transfer?.amount_cents ?? null, from_department_id: transfer?.from_department_id ?? null,
      to_department_id: transfer?.to_department_id ?? null, status: transfer?.status ?? null, reason: transfer?.reason ?? null,
      decision_note: record(data.data ?? null).decision_note ?? null,
    });
  }
  // bereich-als-sicht-04 DC-5: what the step reaches, read before the click.
  if (definition.action_id === "cai.finance.39.budget_period" && operation.operation === "set") {
    effects.push({ type: "budget_period_change", node_kind: data.node_kind ?? null, node_id: data.node_id ?? null, period: record(data.data ?? null) });
  }
  if (definition.action_id === "cai.finance.39.budget_period" && operation.operation === "window_position_create") {
    const read = client ? await windowParts(client, context, data) : null;
    const uncovered = read?.uncovered ?? [];
    effects.push({
      type: "window_position", node_kind: data.node_kind ?? null, node_id: data.node_id ?? null, window_start: data.window_start ?? null,
      name: record(data.data ?? null).name ?? null, parts_read: read !== null,
      // With a gap nothing is created: no parts, and the gap named (02 §4.8, D35).
      executable: read === null ? null : uncovered.length === 0,
      uncovered,
      parts: read && uncovered.length === 0 ? read.parts : [],
      ...(uncovered.length ? { refusal: "window_plan_missing", next_step: "plan-lifecycle next_period des jüngsten Vereinsplans" } : {}),
    });
  }
  if (definition.action_id === "cai.finance.39.budget_period" && operation.operation === "window_position_update") {
    effects.push({ type: "window_group_change", window_group_id: data.window_group_id ?? null, fields: Object.keys(record(data.data ?? null)).sort() });
  }
  if (definition.action_id === "cai.finance.24.money_account" && ["grant_set", "grant_revoke"].includes(operation.operation)) {
    const account = client && typeof data.account_id === "string" ? await accountOf(client, context, data.account_id) : null;
    effects.push({ type: operation.operation === "grant_set" ? "account_grant" : "account_grant_revocation", account_id: data.account_id ?? null, account_name: account?.name ?? null, owner_department_id: account?.department_id ?? null, node_kind: data.node_kind ?? null, node_id: data.node_id ?? null, reason: record(data.data ?? null).reason ?? null });
  }
  // buchhaltung-14-02 TC-01: Konten, Betrag, Datum und Grund vor dem Klick.
  if (definition.action_id === "cai.finance.24.money_account" && operation.operation === "transfer_create") {
    transferCheck(data, context);
    transferDateDefault(data);
    const body = record(data.data ?? null);
    // Only the first call reads (the confirmed one has no client); a failed
    // read refuses the preview instead of showing an empty one (review K14 R2-B2).
    const accounts = client ? await transferAccounts(client, context, String(body.from_account_id), String(body.to_account_id)) : null;
    effects.push({
      type: "account_transfer", accounts_read: accounts !== null,
      from_account_id: body.from_account_id ?? null, from_account_name: accounts?.[0].name ?? null, from_account_kind: accounts?.[0].kind ?? null,
      to_account_id: body.to_account_id ?? null, to_account_name: accounts?.[1].name ?? null, to_account_kind: accounts?.[1].kind ?? null,
      amount_cents: body.amount_cents ?? null, transfer_date: body.transfer_date ?? null, reason: body.reason ?? null,
      entries: 2, position: "Geldtransit",
    });
  }
  // TC-04: the reversal names both entries by their journal numbers.
  if (definition.action_id === "cai.finance.24.money_account" && operation.operation === "transfer_reverse") {
    const transferId = typeof data.transfer_id === "string" ? data.transfer_id : null;
    const transfer = client && transferId ? await accountTransferShow(client, context, transferId) : null;
    effects.push({
      type: "account_transfer_reversal", transfer_id: transferId, transfer_read: transfer !== null,
      status: transfer?.status ?? null, amount_cents: transfer?.amount_cents ?? null, transfer_date: transfer?.transfer_date ?? null,
      from_account_name: transfer?.from_account_name ?? null, to_account_name: transfer?.to_account_name ?? null,
      from_journal_number: transfer?.from_journal_number ?? null, to_journal_number: transfer?.to_journal_number ?? null,
      reason: record(data.data ?? null).reason ?? null,
    });
  }
  if (definition.action_id === "cai.finance.25.entry_correction" && operation.operation === "entry_create_unplanned") {
    unplannedCheck(data, context);
    const body = record(data.data ?? null);
    const creates = client ? await unplannedPosition(client, context, data) : null;
    effects.push({ type: "unplanned_entry", plan_id: data.plan_id ?? null, node_kind: body.node_kind ?? null, node_id: body.node_id ?? null, rubric_id: body.rubric_id ?? null, category: body.category ?? null, money_account_id: body.money_account_id ?? null, creates_position: creates, expense_cents: body.expense_cents ?? null, revenue_cents: body.revenue_cents ?? null });
  }
  // steuerprofil v1 § 3.3: the recalculation rewrites the VAT amounts of every open entry of
  // the year with a VAT statement — the preview names the profile that will apply and binds
  // the confirmation to it (findings 3, 4). The confirmed call reads it again (tool-set).
  // steuerprofil v2 § 3.7: the preview of the service counts exactly; the confirmation binds its
  // token, and the run sends it, so a later change of profile or entries refuses the run.
  let taxRecalculation: Pick<K14PreviewContent, "safe_summary" | "binding" | "binding_stale" | "affected_count"> = {};
  if (definition.action_id === "cai.finance.42.tax_profile" && operation.operation === "recalculate") {
    const year = typeof data.year === "number" ? data.year : null;
    if (client && year !== null) {
      const { profile, mark } = await readTaxProfileMarked(client, context, year);
      const counts = await recalculationPreview(client, context, year, mark);
      effects.push({
        type: "vat_recalculation", year, profile_read: true, profile_found: profile !== null,
        stored: profile?.stored ?? null, source_year: profile?.source_year ?? null, profile_updated_at: profile?.updated_at ?? null,
        vat_regime: profile?.vat_regime ?? null, input_tax: profile?.input_tax ?? null, input_tax_share_bp: profile?.input_tax_share_bp ?? null,
        entries: "open_entries_with_vat_treatment", locked_entries_skipped: true, reversals_follow_across_years: true,
        writes_vat_versions: true, gross_amounts_unchanged: true,
        would_recalculate: counts.would_recalculate, unchanged: counts.unchanged, locked_skipped: counts.locked_skipped,
        cross_year_reversals: counts.cross_year_reversals, profile_etag: counts.profile_etag, data_revision: counts.data_revision,
      });
      recalculationTokens.set(data, counts.preview_token);
      taxRecalculation = {
        safe_summary: recalculationText(year, profile, counts), binding: recalculationBinding(counts), affected_count: counts.would_recalculate,
        binding_stale: (confirmed) => recalculationStale(confirmed, counts, context),
      };
    }
  }
  let shortfallResolution: Pick<K14PreviewContent, "safe_summary"> = {};
  // Decision 2026-12-07: revoking a device names it and that it ends its finance access.
  let deviceRevocation: Pick<K14PreviewContent, "safe_summary"> = {};
  if (definition.action_id === "cai.finance.40.crypto" && operation.operation === "device_revoke") {
    const deviceId = typeof data.device_id === "string" ? data.device_id : null;
    const device = client && deviceId ? await ownDevice(client, context, deviceId) : null;
    const label = typeof device?.label === "string" ? device.label.slice(0, 120) : null;
    effects.push({
      type: "device_revocation", action_id: definition.action_id, operation: operation.operation, device_id: deviceId, device_read: device !== null,
      label, kind: typeof device?.kind === "string" ? device.kind : null, created_at: typeof device?.created_at === "string" ? device.created_at : null,
      ends_finance_access: true,
    });
    deviceRevocation = {
      safe_summary: `${label ? `Das Gerät „${label}“` : "Das Gerät"} wird für die Finanzdaten abgemeldet. Danach öffnet es die Finanzdaten nicht mehr, auch nicht in anderen Vereinen, in denen es Zugang hatte; für einen neuen Zugang wird es neu gekoppelt.`,
    };
  }
  // finance-key-grant-cli v1 § 2: the grant names the person and the waiting device (label, kind,
  // registered at). Without the device in the waiting list the preview ends with 404
  // device_not_waiting and nothing is sent. The confirmed call reads nothing again: the
  // confirmation is bound to the digest of the whole input (grant_id, device_id, wrapped).
  // Neither `wrapped` nor the public key of the device appears in the preview.
  let deviceGrant: Pick<K14PreviewContent, "safe_summary"> = {};
  if (definition.action_id === "cai.finance.40.crypto" && operation.operation === "grant_add") {
    const deviceId = typeof data.device_id === "string" ? data.device_id : null;
    const userId = typeof data.user_id === "string" ? data.user_id : null;
    if (client && deviceId) {
      const device = await waitingDevice(client, context, deviceId, userId);
      const label = typeof device.label === "string" ? device.label.slice(0, 120) : null;
      const kind = typeof device.kind === "string" && ["cli", "mobile", "browser"].includes(device.kind) ? device.kind : null;
      const createdAt = typeof device.created_at === "string" ? device.created_at.slice(0, 64) : null;
      effects.push({
        type: "device_grant", action_id: definition.action_id, operation: operation.operation, grant_id: data.grant_id ?? null, device_id: deviceId, user_id: userId,
        device_read: true, label, kind, created_at: createdAt, opens_finance_access: true,
      });
      const art = kind === "cli" ? "CLI" : kind === "mobile" ? "App" : kind === "browser" ? "Browser" : "Gerät";
      deviceGrant = {
        safe_summary: `Die Person ${String(userId)} bekommt mit dem Gerät „${label ?? deviceId}“ (${art}, angemeldet am ${createdAt?.slice(0, 10) ?? "—"}) Zugang zum Finanzschlüssel des Vereins. `
          + "Das Gerät öffnet danach die Finanzdaten so weit, wie die Rechte oder die Prüferzuweisung der Person reichen.",
      };
    }
  }
  // finanz-fluss v1.1a § 6.5: a case resolved by hand no longer blocks the close of the year. The
  // preview names the case (days, amount, state) and the count the caller gives as evidence.
  if (definition.action_id === "cai.finance.24.money_account" && operation.operation === "shortfall_resolve") {
    const caseId = typeof data.case_id === "string" ? data.case_id : null;
    const fall = client && caseId ? await shortfallCase(client, context, caseId) : null;
    // No confirmation without the case read before it: the person must see what they confirm
    // (Gegenlesen c2f5d308 round 2, 2). Nothing was sent; the same call can be repeated.
    if (fall === null)
      throw createConnectorError({ code: "CONFLICT", message: "Der Fehlbetragsfall ließ sich vor der Bestätigung nicht lesen oder gehört nicht zu diesem Verein; es wurde nichts geklärt. Bitte erneut aufrufen.", request_id: context.request_id, retryable: true });
    const eingabe = record(data.data as JsonValue);
    // Only the evidence kinds of the service are shown — free text typed there never reaches the
    // dialog (Gegenlesen c2f5d308 round 2, 5).
    const nachweis = typeof eingabe.evidence_kind === "string" && ["COUNT_PROTOCOL", "BANK_STATEMENT", "OTHER"].includes(eingabe.evidence_kind) ? eingabe.evidence_kind : null;
    const gezaehltAm = typeof eingabe.counted_at === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})?$/u.test(eingabe.counted_at) ? eingabe.counted_at : null;
    effects.push({
      type: "cash_shortfall_resolution", case_id: caseId, case_read: fall !== null,
      money_account_id: fall?.money_account_id ?? null, first_day: fall?.first_day ?? null, last_day: fall?.last_day ?? null,
      lowest_balance_cents: fall?.lowest_balance_cents ?? null, shortfall_cents: fall?.shortfall_cents ?? null, status: fall?.status ?? null,
      counted_balance_cents: typeof eingabe.counted_balance_cents === "number" ? eingabe.counted_balance_cents : null, counted_at: gezaehltAm,
      evidence_kind: nachweis,
      // Only an open case of the club, read before the click, stops blocking; other open cases
      // of the cash box still block (Gegenlesen c2f5d308, 2).
      case_stops_blocking: fall.status === "OPEN",
    });
    // What the person confirms, in the visible sentence — `finance run` confirms by itself
    // (Gegenlesen c2f5d308, 1).
    const euro = (cents: JsonValue | undefined) => typeof cents === "number" ? `${(cents / 100).toFixed(2).replace(".", ",")} €` : "unbekannt";
    shortfallResolution = {
      safe_summary: fall.status !== "OPEN"
        ? `Der Fehlbetragsfall vom ${String(fall.first_day)} bis ${String(fall.last_day)} ist nicht offen (Stand ${String(fall.status)}); der Dienst lehnt eine Klärung von Hand ab.`
        : `Der Fehlbetragsfall vom ${String(fall.first_day)} bis ${String(fall.last_day)} (Fehlbetrag ${euro(fall.shortfall_cents)}) soll von Hand geklärt werden: gezählt ${euro(eingabe.counted_balance_cents)} am ${gezaehltAm ?? "—"}, Nachweis ${nachweis ?? (typeof eingabe.receipt_file_id === "string" ? "Beleg" : "—")}. Fehlt eine Pflichtangabe, lehnt der Dienst ab. Danach sperrt dieser Fall den Abschluss nicht mehr; andere offene Fälle der Kasse sperren weiter.`,
    };
  }
  // finance-opening-correction v1 § 8 no. 2: the figures of the service's preview, bound to the
  // confirmation; the confirmed call reads them again (tool-set) and sends them (§ 2).
  let openingCorrection: Pick<K14PreviewContent, "safe_summary" | "binding" | "binding_stale"> = {};
  if (definition.action_id === OPENING_CORRECTION_ACTION && operation.operation === OPENING_CORRECTION_OPERATION) {
    const shown = await openingCorrectionPreview(data, context, client);
    effects.push(shown.effect);
    openingCorrection = shown.content;
  }
  // finance-payment-notes-cli v1 § 4.3: the state read before the click (entry with its head and
  // partner, group with its members and amounts, both groups of a reversal), the effect in words
  // and the fingerprint the confirmation is bound to. The confirmed call reads again (tool-set).
  let paymentNotes: Pick<K14PreviewContent, "safe_summary" | "binding" | "affected_count"> = {};
  if (definition.action_id === PAYMENT_DATE_ACTION || definition.action_id === DOCUMENT_GROUP_ACTION) {
    const notes = await paymentNotesPreview(definition.action_id, operation.operation, data, context, client);
    effects.push(notes.effect);
    paymentNotes = { safe_summary: notes.safe_summary, binding: notes.binding, affected_count: notes.affected };
  }
  // finanz-fluss v1.6 § 4 no. 2: a reversal of an entry or a transfer asks the check route of its
  // way; a touched closed year gives the hint, closed_periods in the effects and the binding.
  let reversal: Pick<K14PreviewContent, "safe_summary" | "binding"> = {};
  if (DATA_REVERSALS.includes(`${definition.action_id}:${operation.operation}`)) {
    const shown = await reversalPreview(definition.action_id, operation.operation, data, context, client);
    effects.push(shown.effect);
    reversal = { binding: shown.binding, ...(shown.safe_summary === undefined ? {} : { safe_summary: shown.safe_summary }) };
  }
  // belegerfassung-03 § 4.4, -05 § 4.3: approving a claim, recording its payout, paying it with an entry
  // that is booked already (receipt_attach), bound to the state read. A receipt of the club gives null.
  let expenseClaim: Pick<K14PreviewContent, "safe_summary" | "binding" | "binding_stale" | "affected_count"> = {};
  if (CLAIM_CRITICAL.includes(`${definition.action_id}:${operation.operation}`)) {
    const shown = await claimPreview(`${definition.action_id}:${operation.operation}`, data, context, client);
    if (shown !== null) {
      effects.push(shown.effect);
      expenseClaim = shown.content;
    }
  }
  // Eine Korrektur nennt die geänderten Felder und ihren Grund.
  if (definition.action_id === "cai.finance.18.entry_update") {
    const changes = record(data.changes ?? null);
    effects.push({ type: "booking_correction", entry_id: data.entry_id ?? null, fields: Object.keys(changes).filter((key) => key !== "reason").sort(), reason: changes.reason ?? null });
  }
  // finance-audit-assignment v1 § 2, § 7: what the person confirms, before the click. Nothing is
  // read: the ids are checked by the service (404 for a plan of another club), and the answer
  // names the plan year and its label.
  let auditAssignment: Pick<K14PreviewContent, "safe_summary"> = {};
  if (definition.action_id === "cai.finance.48.audit_assignment" && operation.operation === "create" && data.auditor !== undefined) {
    // finance-audit-assignment v2 § 12: a person without an account, never with the e-mail.
    const shown = await auditLinkCreatePreview(data, await auditPeriod(client, context, typeof data.finance_plan_id === "string" ? data.finance_plan_id : null), context, client);
    effects.push(shown.effect);
    auditAssignment = { safe_summary: shown.safe_summary };
  } else if (definition.action_id === "cai.finance.48.audit_assignment" && operation.operation === "create") {
    // finance-audit-assignment v1.3 § 5: may_confirm from the independence (candidates) and from
    // valid_until against period_end of the plan. null (never a guess) when a read fails.
    const check = await auditConfirmCheck(client, context, data);
    effects.push({
      type: "audit_assignment_create", finance_plan_id: data.finance_plan_id ?? null, user_id: data.user_id ?? null, valid_until: data.valid_until ?? null,
      read_only: true, ends_access_for_good: false, ...check.effect,
    });
    auditAssignment = {
      safe_summary: `Die Person ${String(data.user_id)} darf ${check.plan} bis einschließlich ${String(data.valid_until)} lesen`
        + (check.effect.may_confirm === true ? " und nach dem Ende des Zeitraums bestätigen, sonst nichts ändern. " : ", sonst nichts ändern. ")
        + "Sie muss Mitglied des Vereins sein; der Plan darf kein Entwurf sein. Hat die Person daneben ein Finanzrecht, begrenzt die Zuweisung sie nicht."
        + check.sentences.map((sentence) => ` ${sentence}`).join("")
        + " Die Person erhält einen Hinweis in Comvenio und per E-Mail.",
    };
  }
  if (definition.action_id === "cai.finance.48.audit_assignment" && operation.operation === "end") {
    effects.push({ type: "audit_assignment_end", assignment_id: data.assignment_id ?? null, ends_access_for_good: true });
    auditAssignment = {
      safe_summary: `Die Zuweisung ${String(data.assignment_id)} wird beendet. Der Zugang der Person zum Haushaltsjahr endet sofort und lebt nicht wieder auf; `
        + "wer es weiter prüfen soll, braucht eine neue Zuweisung. Die Person erhält einen Hinweis.",
    };
  }
  // finance-audit-assignment v1.4 § 2.5: the notice goes out again; at most 3 times per assignment.
  if (definition.action_id === "cai.finance.48.audit_assignment" && operation.operation === "notice") {
    effects.push({ type: "audit_assignment_notice", assignment_id: data.assignment_id ?? null, read_only: true });
    auditAssignment = {
      safe_summary: `Der Hinweis zur Zuweisung ${String(data.assignment_id)} wird erneut per Comvenio und E-Mail an die Person gesendet (höchstens 3 Wiederholungen). `
        + "Der Zugang ändert sich nicht; der Hinweis ist kein Zugang.",
    };
  }
  // finance-audit-assignment v2 § 2.2, § 5: a new link, a longer access, a device taken away.
  const auditStep = definition.action_id === "cai.finance.48.audit_assignment" ? auditLinkStepPreview(operation.operation, data) : null;
  if (auditStep) {
    effects.push(auditStep.effect);
    auditAssignment = { safe_summary: auditStep.safe_summary };
  }
  // finance-audit-assignment v2 § 12: the four-eyes rule of the club is switched off only by a confirmation.
  if (definition.action_id === "cai.finance.23.settings" && operation.operation === "four_eyes_off") {
    const shown = fourEyesOffPreview();
    effects.push(shown.effect);
    auditAssignment = { safe_summary: shown.safe_summary };
  }
  // steuerprofil v2: what the person confirms before a case is closed by hand, a declaration is
  // deleted or an input tax key is deleted or finalized. Nothing is read: the service refuses
  // a foreign id (404) and a used or final key (409) when the confirmed call arrives.
  let taxV2: Pick<K14PreviewContent, "safe_summary"> = {};
  if (definition.action_id === "cai.finance.49.tax_clarification" && operation.operation === "resolve") {
    effects.push({
      type: "tax_clarification_resolve", clarification_id: data.clarification_id ?? null, seen_revision: data.seen_revision ?? null, status: data.status ?? null,
      evidence_attached: typeof data.evidence_file_id === "string", ends_manual_review_only: true,
    });
    taxV2 = {
      safe_summary: `Der Klärfall ${String(data.clarification_id)} (gesehener Stand ${String(data.seen_revision)}) wird von Hand mit dem Status ${String(data.status)} erledigt. `
        + "Die Ursache in den Daten besteht weiter, ebenso der Konflikt im Steuerprofil; ändert sich die Ursache, öffnet der Dienst den Fall wieder. Wiedereröffnen ist möglich.",
    };
  }
  if (definition.action_id === "cai.finance.50.tax_declaration" && operation.operation === "delete") {
    effects.push({ type: "tax_declaration_delete", declaration_id: data.declaration_id ?? null, changes_profile_years: true });
    taxV2 = {
      safe_summary: `Die Erklärung ${String(data.declaration_id)} wird gelöscht. Ihre Wirkung entfällt für alle Jahre, auf die sie zielte, und das Steuerprofil dieser Jahre ändert sich. `
        + "Wird sie von einem Widerruf genannt, lehnt der Dienst das Löschen ab.",
    };
  }
  if (definition.action_id === "cai.finance.51.input_tax_key" && operation.operation === "delete") {
    effects.push({ type: "input_tax_key_delete", key_id: data.key_id ?? null, changes_profile_years: true });
    taxV2 = {
      safe_summary: `Der Aufteilungsschlüssel ${String(data.key_id)} wird gelöscht. Nennt ihn ein Steuerprofil als Standard, lehnt der Dienst das Löschen ab; ein abgestimmter Schlüssel lässt sich nicht löschen.`,
    };
  }
  if (definition.action_id === "cai.finance.51.input_tax_key" && operation.operation === "finalize") {
    effects.push({ type: "input_tax_key_finalize", key_id: data.key_id ?? null, share_bp: data.share_bp ?? null, key_unchangeable_afterwards: true });
    taxV2 = {
      safe_summary: `Der Aufteilungsschlüssel ${String(data.key_id)} wird mit dem Endanteil ${String(data.share_bp)} Basispunkten abgestimmt. `
        + "Danach ist er unveränderlich: kein Ändern, kein Löschen, keine zweite Abstimmung.",
    };
  }
  let funding: Pick<K14PreviewContent, "safe_summary"> = {};
  if (definition.action_id === FUNDING_ACTION) {
    const shown = await fundingPreview(operation.operation, data, context, client);
    if (shown) { effects.push(shown.effect); funding = { safe_summary: shown.safe_summary }; }
  }
  if (definition.action_id === "cai.finance.19.entry_delete") effects.push({ type: "booking_removal", entry_id: data.entry_id ?? null, changes_actual_totals: true });
  if (definition.action_id === "cai.finance.20.entry_approve") effects.push({ type: "booking_approval", entry_id: data.entry_id ?? null, marks_entry_as_verified: true });
  return { subject: identifier(data), summary: `${definition.source_action}: ${operation.operation}`, effects, ...taxRecalculation, ...deviceRevocation, ...deviceGrant, ...shortfallResolution, ...paymentNotes, ...reversal, ...auditAssignment, ...taxV2, ...funding, ...openingCorrection, ...expenseClaim };
}
