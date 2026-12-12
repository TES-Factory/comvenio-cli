// The merge of the day areas of a festival (contract festival-areas v1 § 7.4, § 8; cai.event.44.area_merge).
// The event-service plans, runs, plays back and compares; the connector reads the festival of the selected
// club first, sends exactly what the person released, and shapes the answers into typed lists of ids, codes
// and counts. Nothing here decides a block: every refusal of the service reaches the caller as its reviewed
// reason area_merge_<code>, without a second try.
import type { ComvenioApiClient, ComvenioHttpMethod } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

type JsonObject = { [key: string]: JsonValue };

export const AREA_MERGE = "cai.event.44.area_merge";

/** The codes of the event-service's merge routes (festival-areas v1 § 7.4; detail.code of 404/409/422/423). */
export const AREA_MERGE_SERVICE_CODES: readonly string[] = [
  "fest_schon_umgestellt", "fest_wird_umgestellt", "keine_festwurzel", "kein_mehrtagesfest", "fest_ohne_tage", "lauf_unbekannt",
  "plan_hash_abweichend", "stand_abweichend", "gesperrt", "lauf_abgebrochen", "lauf_nicht_freigebbar",
  "lauf_nicht_zurueckspielbar", "lauf_nicht_vergleichbar",
];
const SERVICE_CODE_SET: ReadonlySet<string> = new Set(AREA_MERGE_SERVICE_CODES);
/**
 * The reviewed reasons the caller sees: the service code with the prefix area_merge_, so a bare word such as
 * "gesperrt" of another service never gets the sentence of the merge (public-errors.ts).
 */
export const AREA_MERGE_REASONS: readonly string[] = AREA_MERGE_SERVICE_CODES.map((code) => `area_merge_${code}`);

/** The confirmation sentence of a run (festival-areas v1 § 7.1, § 7.4). */
export const AREA_MERGE_RUN_SENTENCE = "Die Tagesbereiche dieses Fests werden nach genau diesem Trockenlauf (merge_run_id, plan_hash) in die Bereiche des Fests zusammengeführt. Während des Laufs ist das Fest gesperrt („wird umgestellt“); weicht der Stand vom Trockenlauf ab, bricht der Lauf ab und spielt alles zurück. Nichts wird gelöscht; zurückspielen geht mit rollback.";
/** The confirmation sentence of a roll back (festival-areas v1 § 7.4, FAR-A3). */
export const AREA_MERGE_ROLLBACK_SENTENCE = "Die Zusammenführung dieses Laufs wird zurückgespielt: nur die protokollierten Schlüsselfelder (Bereich, Tag, Modus) kehren zurück. Seitdem berichtigte Inhalte bleiben berichtigt, gelöschte Zeilen bleiben gelöscht; abweichende Zeilen nennt die Antwort.";

const UNKNOWN = "unbekannt";
const CODE = /^[A-Za-z0-9_.:-]{1,120}$/u;
const HASH = /^[0-9a-f]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** A word of the abort detail: a code or the name of an error class, nothing with a space or a sign. */
const ABORT_WORD = /^[A-Za-z][A-Za-z0-9_.]{0,63}$/u;

function object(value: JsonValue | undefined): JsonObject {
  return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function list(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}
/** The service name without its technical suffix ("task-service" → "task"). */
function serviceWord(value: string): string {
  return value.replace(/-service$/u, "");
}
function code(value: JsonValue | undefined): string {
  return typeof value === "string" && CODE.test(value) ? value : UNKNOWN;
}
function codeOrNull(value: JsonValue | undefined): string | null {
  return value === null || value === undefined ? null : code(value);
}
function id(value: JsonValue | undefined): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}
function hash(value: JsonValue | undefined): string | null {
  return typeof value === "string" && HASH.test(value) ? value : null;
}
function text(value: JsonValue | undefined, max: number): string | null {
  return typeof value === "string" ? value.slice(0, max) : null;
}
function bool(value: JsonValue | undefined): boolean | null {
  return typeof value === "boolean" ? value : null;
}
function count(value: JsonValue | undefined): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}
function scalar(value: JsonValue): string {
  return typeof value === "string" ? value.slice(0, 500) : JSON.stringify(value).slice(0, 500);
}
const byName = <T extends { [key: string]: unknown }>(field: keyof T) => (a: T, b: T) => String(a[field]).localeCompare(String(b[field]));

/**
 * The extras of a block or the set fields of a row as pairs: a plain value as text, a list of plain values
 * joined by commas, a flat object as "<key>.<sub>" pairs; deeper values are left out. A service name loses
 * its suffix. Sorted by field.
 */
function pairs(value: JsonObject, skip: readonly string[] = []): { feld: string; wert: string }[] {
  const out: { feld: string; wert: string }[] = [];
  const push = (feld: string, raw: JsonValue) => {
    if (!CODE.test(feld)) return;
    const shown = typeof raw === "string" && /(^|\.)service$/u.test(feld) ? serviceWord(raw) : scalar(raw);
    out.push({ feld, wert: shown });
  };
  for (const [key, raw] of Object.entries(value)) {
    if (skip.includes(key)) continue;
    if (raw === null || typeof raw !== "object") push(key, raw);
    else if (Array.isArray(raw)) {
      if (raw.every((item) => item === null || typeof item !== "object")) push(key, raw.map((item) => scalar(item)).join(","));
    } else {
      for (const [sub, inner] of Object.entries(raw)) if (inner === null || typeof inner !== "object") push(`${key}.${sub}`, inner);
    }
  }
  return out.sort((a, b) => a.feld.localeCompare(b.feld)).slice(0, 50);
}

/** The services of an answer: an object of name → state (dry run) or name → status word (run, roll back). */
function services(value: JsonValue | undefined): { name: string; status: string; plan_hash: string | null; gruende: { reason: string; anzahl: number }[] }[] {
  return Object.entries(object(value)).map(([name, state]) => {
    const row = object(state);
    const status = typeof state === "string" ? code(state) : code(row.status);
    const reasons = Object.entries(object(row.gruende)).map(([reason, n]) => ({ reason: code(reason), anzahl: count(n) })).sort(byName("reason"));
    return { name: code(serviceWord(name)), status, plan_hash: hash(row.plan_hash), gruende: reasons };
  }).sort(byName("name"));
}

function countBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  return counts;
}

/** GET /events/{festival_id}/areas/merge. */
export function areaMergeStatusView(value: JsonValue): JsonValue {
  const answer = object(value);
  return {
    festival_id: id(answer.festival_id) ?? "",
    areas_merged_at: text(answer.areas_merged_at, 64),
    wird_umgestellt: answer.wird_umgestellt === true,
    laeufe: list(answer.laeufe).map(object).filter((run) => id(run.merge_run_id) !== null).slice(0, 100).map((run) => ({
      merge_run_id: id(run.merge_run_id)!, status: code(run.status), plan_hash: hash(run.plan_hash),
      created_at: text(run.created_at, 64), gesperrt: count(run.gesperrt),
    })),
  };
}

/**
 * The report of a dry run or of a run (the run answers the report of its event-service part): ids, codes,
 * counts, with the summary the terminal shows (§ 7.4: pairs per kind, promoted areas, blocks per reason, rows
 * per table and action, services with their state). The stored internals of the service never pass.
 */
export function areaMergeReportView(value: JsonValue): JsonValue {
  const answer = object(value);
  const pairsOut = list(answer.pairs).map(object).flatMap((pair) => {
    const from = id(pair.from_area_id), to = id(pair.to_area_id), day = id(pair.day_event_id);
    return from && to && day ? [{ from_area_id: from, to_area_id: to, day_event_id: day, kind: code(pair.kind) }] : [];
  });
  const promoted = list(answer.promoted).map(object).flatMap((row) => {
    const area = id(row.area_id);
    return area ? [{ area_id: area, day_event_ids: list(row.day_event_ids).map((day) => id(day)).filter((day): day is string => day !== null) }] : [];
  });
  const blocked = list(answer.blocked).map(object).map((block) => ({ reason: code(block.reason), angaben: pairs(block, ["reason"]) }));
  const rows = list(answer.rows).map(object).map((row) => ({
    table: code(row.table), row_id: typeof row.row_id === "string" ? row.row_id.slice(0, 80) : null, action: code(row.action), reason: codeOrNull(row.reason),
    from_area_id: id(row.from_area_id), to_area_id: id(row.to_area_id), day_event_id: id(row.day_event_id), set: pairs(object(row.set)),
  }));
  const matrix = list(answer.matrix).map(object).flatMap((cell) => {
    const area = id(cell.area_id), day = id(cell.day_event_id);
    return area && day ? [{ area_id: area, day_event_id: day, is_active: cell.is_active === true, public_text: text(cell.public_text, 20_000) }] : [];
  });
  const slots = list(answer.slots).map(object).flatMap((slot) => {
    const scaffold = id(slot.scaffold_id);
    return scaffold ? [{ scaffold_id: scaffold, slot: text(slot.slot, 200) ?? "", area_id: text(slot.area_id, 80) ?? "" }] : [];
  });
  const servicesOut = services(answer.services);
  const balance = Object.entries(object(answer.balance)).flatMap(([table, actions]) =>
    Object.entries(object(actions)).map(([action, n]) => ({ table: code(table), action: code(action), anzahl: count(n) })))
    .sort((a, b) => a.table.localeCompare(b.table) || a.action.localeCompare(b.action));
  const freigebbar = typeof answer.freigebbar === "boolean" ? answer.freigebbar : undefined;
  const summary = {
    freigebbar: freigebbar ?? null,
    paare: [...countBy(pairsOut, (pair) => pair.kind)].map(([art, anzahl]) => ({ art, anzahl })).sort(byName("art")),
    hochstufungen: promoted.length,
    sperren: [...countBy(blocked, (block) => block.reason)].map(([reason, anzahl]) => ({ reason, anzahl })).sort(byName("reason")),
    zeilen: [...countBy(rows, (row) => `${row.table}\u0000${row.action}`)].map(([both, anzahl]) => {
      const [table, action] = both.split("\u0000") as [string, string];
      return { table, action, anzahl };
    }).sort((a, b) => a.table.localeCompare(b.table) || a.action.localeCompare(b.action)),
    dienste: servicesOut.map((service) => ({ name: service.name, status: service.status })),
  };
  return {
    merge_run_id: id(answer.merge_run_id) ?? "",
    status: code(answer.status),
    plan_hash: hash(answer.plan_hash),
    ...(freigebbar !== undefined ? { freigebbar } : {}),
    ...(typeof answer.wiederholt === "boolean" ? { wiederholt: answer.wiederholt } : {}),
    ...(answer.areas_merged_at !== undefined ? { areas_merged_at: text(answer.areas_merged_at, 64) } : {}),
    festival_id: id(answer.festival_id),
    days: list(answer.days).map((day) => id(day)).filter((day): day is string => day !== null),
    pairs: pairsOut,
    promoted,
    blocked,
    rows,
    matrix,
    slots,
    services: servicesOut,
    balance,
    rights_equal: bool(answer.rights_equal),
    gastausgabe_bereiche: list(answer.gastausgabe_bereiche).flatMap((key) => (typeof key === "string" ? [key.slice(0, 200)] : [])),
    zusammenfassung: summary,
  };
}

/** POST …/merge/rollback. */
export function areaMergeRollbackView(value: JsonValue): JsonValue {
  const answer = object(value);
  return {
    merge_run_id: id(answer.merge_run_id) ?? "",
    status: code(answer.status),
    wiederholt: answer.wiederholt === true,
    event_service: Object.entries(object(answer.event_service)).map(([ergebnis, n]) => ({ ergebnis: code(ergebnis), anzahl: count(n) })).sort(byName("ergebnis")),
    abweichend: list(answer.abweichend).map(object).map((row) => ({ table: code(row.table), row_id: text(row.row_id, 80) ?? "", result: code(row.result) })),
    services: services(answer.services).map((service) => ({ name: service.name, status: service.status })),
  };
}

/** POST …/merge/compare. */
export function areaMergeCompareView(value: JsonValue): JsonValue {
  const answer = object(value);
  return {
    merge_run_id: id(answer.merge_run_id) ?? "",
    status: code(answer.status),
    equal: bool(answer.equal),
    rights_equal: bool(answer.rights_equal),
    guest_equal: bool(answer.guest_equal),
    guest_abweichend: list(answer.guest_abweichend).flatMap((key) => (typeof key === "string" ? [key.slice(0, 200)] : [])),
    services: Object.entries(object(answer.services)).map(([name, state]) => {
      const row = object(state);
      return { name: code(serviceWord(name)), equal: bool(row.equal), rights_equal: bool(row.rights_equal), status: codeOrNull(row.status) };
    }).sort(byName("name")),
    rows: list(answer.rows).map(object).map((row) => ({
      table: code(row.table), row_id: text(row.row_id, 80) ?? "", field: code(row.field),
      expected: text(row.expected, 500), current: text(row.current, 500), equal: row.equal === true,
    })),
  };
}

/**
 * The 409 lauf_abgebrochen with what the person needs (§ 7.4): the step, the service, its reason and what was
 * played back. Only words pass; anything else is "?". The form is reviewed in public-tool-error.ts.
 */
export function abortDetail(coded: JsonValue | undefined): string {
  const detail = object(coded);
  const word = (value: JsonValue | undefined, service = false) => {
    if (typeof value !== "string") return "?";
    const shown = service ? serviceWord(value) : value;
    return ABORT_WORD.test(shown) ? shown : "?";
  };
  const played = Object.entries(object(detail.zurueckgespielt)).slice(0, 6)
    .map(([name, state]) => `${word(name, true)}=${word(state)}`);
  return `area_merge_lauf_abgebrochen (schritt: ${word(detail.schritt)}, dienst: ${word(detail.service, true)}, grund: ${word(detail.grund)}, zurueckgespielt: ${played.length > 0 ? played.join("; ") : "keine"})`;
}

/** A refusal of the merge routes as its reviewed reason; anything else unchanged. */
function mapRefusal(error: unknown, coded: JsonValue | undefined, context: RequestContext): unknown {
  if (!isConnectorError(error) || typeof error.detail !== "string") return error;
  const word = error.detail.split(/[\s(:]/u)[0] ?? "";
  if (!SERVICE_CODE_SET.has(word)) return error;
  const detail = word === "lauf_abgebrochen" ? abortDetail(coded) : `area_merge_${word}`;
  return createConnectorError({ code: error.code, message: error.message, request_id: context.request_id, retryable: false, detail });
}

/** One request to a merge route; a refusal becomes its reviewed reason (the coded 409 object is kept for the abort). */
export async function areaMergeRequest(
  client: ComvenioApiClient,
  context: RequestContext,
  method: ComvenioHttpMethod,
  path: string,
  body?: JsonValue,
): Promise<JsonValue> {
  let coded: JsonValue | undefined;
  try {
    return await client.request<JsonValue>({
      method, service: "event", path, context,
      ...(body !== undefined ? { body } : {}),
      on_error_detail: (_status: number, detail: JsonValue) => { coded = detail; },
    });
  } catch (error) {
    throw mapRefusal(error, coded, context);
  }
}

export function areaMergePath(input: JsonObject, suffix = ""): string {
  return `/events/${encodeURIComponent(String(input.event_id))}/areas/merge${suffix}`;
}

function stop(context: RequestContext, kind: "CONFLICT" | "NOT_FOUND", reason: string, message: string) {
  return createConnectorError({ code: kind, message, request_id: context.request_id, retryable: false, detail: `area_merge_${reason}` });
}

/**
 * The preview of run and rollback (§ 7.1: the yes belongs to exactly this dry run): the runs of the festival are
 * read and the named one must stand there in a state the operation can take. It stops what the service would
 * refuse anyway, before a confirmation is asked for; the service checks again.
 */
export async function areaMergePreview(operation: "run" | "rollback", input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<{ effects: JsonValue[]; safe_summary: string }> {
  const state = object(await areaMergeRequest(client, context, "GET", areaMergePath(input)));
  const run = list(state.laeufe).map(object).find((row) => typeof row.merge_run_id === "string" && typeof input.merge_run_id === "string"
    && row.merge_run_id.toLowerCase() === input.merge_run_id.toLowerCase());
  if (!run) throw stop(context, "NOT_FOUND", "lauf_unbekannt", "Diesen Lauf gibt es für dieses Fest nicht.");
  const status = code(run.status);
  if (operation === "run") {
    if (state.wird_umgestellt === true && status !== "gelaufen") throw stop(context, "CONFLICT", "fest_wird_umgestellt", "Das Fest wird gerade umgestellt.");
    if (status !== "trockenlauf" && status !== "gelaufen") throw stop(context, "CONFLICT", "lauf_nicht_freigebbar", "Dieser Lauf lässt sich nicht mehr freigeben.");
    if (hash(run.plan_hash) !== input.plan_hash) throw stop(context, "CONFLICT", "plan_hash_abweichend", "Der plan_hash gehört nicht zu diesem Trockenlauf.");
    if (count(run.gesperrt) > 0) throw stop(context, "CONFLICT", "gesperrt", "Der Trockenlauf hat Sperren.");
    return {
      effects: [{ type: "area_merge_run", merge_run_id: String(input.merge_run_id), plan_hash: String(input.plan_hash), lauf_status: status }],
      safe_summary: AREA_MERGE_RUN_SENTENCE,
    };
  }
  if (status !== "gelaufen" && status !== "laeuft" && status !== "zurueckgespielt") {
    throw stop(context, "CONFLICT", "lauf_nicht_zurueckspielbar", "Dieser Lauf lässt sich nicht zurückspielen.");
  }
  return {
    effects: [{ type: "area_merge_rollback", merge_run_id: String(input.merge_run_id), plan_hash: hash(run.plan_hash), lauf_status: status }],
    safe_summary: AREA_MERGE_ROLLBACK_SENTENCE,
  };
}
