import type { JsonValue } from "@comvenio/connector-contracts";

type JsonObject = { [key: string]: JsonValue };
function record(value: JsonValue): JsonObject { return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {}; }
// `closed_by` und `approved_by` stehen hier zusätzlich zur Sponsor-Liste: Es sind
// Personenkennungen, und wer eine Zahl prüft, braucht nicht zu wissen, wer sie
// freigegeben hat. Der Zeitpunkt (`closed_at`, `approved_at`) bleibt sichtbar,
// weil er den Zustand des Satzes beschreibt und keine Person benennt.
const forbidden = /(?:^|_)(?:authorization|token|secret|password|credential|hash|created_by|updated_by|deleted_by|closed_by|approved_by|audit|internal|log)(?:$|_)/iu;
// The other persons of the finance-service, as whole keys: `reversed_by_entry_id` names an entry and stays.
const person = /^(?:checked|labeled|revoked|granted|requested|decided|changed|resolved|finalized|confirmed|written|locked|reversed|rejected|processed|submitted|objection)_by$/iu;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
/** `by` alone is a person only when it holds an id. */
const namesPerson = (key: string, value: JsonValue): boolean => person.test(key) || (key === "by" && typeof value === "string" && uuid.test(value));
/** `keep` names single keys an operation needs although their name matches (audit-link.ts). */
export function redactFinanceValue(value: JsonValue, keep: readonly string[] = []): JsonValue {
  if (Array.isArray(value)) return value.map((entry) => redactFinanceValue(entry, keep));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key, entry]) => keep.includes(key) || (!forbidden.test(key) && !namesPerson(key, entry))).map(([key, entry]) => [key, redactFinanceValue(entry, keep)]));
}
function select(value: JsonValue, fields: readonly [string, string][]): JsonValue {
  const source = record(redactFinanceValue(value));
  return Object.fromEntries(fields.map(([target, origin]) => [target, source[origin]]).filter((entry): entry is [string, JsonValue] => entry[1] !== undefined));
}
export function boundedFinanceList(value: JsonValue, limit: number, mapper: (entry: JsonValue) => JsonValue): JsonValue {
  const rows = Array.isArray(value) ? value : [];
  return { items: rows.slice(0, limit).map(mapper), returned: Math.min(rows.length, limit), truncated: rows.length > limit };
}

export function minimizePlan(value: JsonValue): JsonValue {
  return select(value, [["plan_id", "id"], ["year", "year"], ["status", "status"], ["available_capital_cents", "available_capital_cents"], ["notes", "notes"], ["closed_at", "closed_at"], ["created_at", "created_at"]]);
}
export function minimizePosition(value: JsonValue): JsonValue {
  const out = select(value, [
    ["position_id", "id"], ["plan_id", "finance_plan_id"], ["department_id", "department_id"], ["category", "category"], ["name", "name"], ["position_number", "position_number"],
    ["context_type", "context_type"], ["context_id", "context_id"], ["parent_position_id", "parent_position_id"],
    ["revenue_planned_cents", "revenue_planned_cents"], ["expense_planned_cents", "expense_planned_cents"],
    ["revenue_actual_cents", "revenue_actual_cents"], ["expense_actual_cents", "expense_actual_cents"],
    ["revenue_previous_year_cents", "revenue_previous_year_cents"], ["expense_previous_year_cents", "expense_previous_year_cents"],
    ["children_revenue_planned_cents", "children_revenue_planned_cents"], ["children_expense_planned_cents", "children_expense_planned_cents"], ["child_count", "child_count"],
    ["comment", "comment"], ["recurring", "recurring"], ["plan_source", "plan_source"], ["plan_imported_at", "plan_imported_at"],
    // finanz-fluss v1 § 1, v1.2 A5/A6: kind, review state, classification and the project link
    // (the service already reduces the link for a caller without the club-wide right).
    ["position_kind", "position_kind"], ["review_state", "review_state"], ["classification", "classification"],
    ["slice_group_id", "slice_group_id"],
  ]);
  // The link only as type, function and year: its target (title, id) belongs to the project
  // view of the club-wide right, never to a position read in a department (Gegenlesen 81eea5c8, 4).
  const link = record(record(value).flow_link ?? null);
  return Object.keys(link).length === 0 ? out : { ...record(out), flow_link: Object.fromEntries(
    (["target_type", "function", "slice_year"] as const).filter((k) => link[k] !== undefined).map((k) => [k, link[k]!]),
  ) } as JsonValue;
}
export function minimizeEntry(value: JsonValue): JsonValue {
  return select(value, [
    ["entry_id", "id"], ["position_id", "budget_position_id"], ["entry_number", "entry_number"], ["description", "description"],
    ["revenue_cents", "revenue_cents"], ["expense_cents", "expense_cents"], ["booking_date", "booking_date"], ["receipt_file_id", "receipt_file_id"],
    ["source_type", "source_type"], ["source_id", "source_id"], ["source_reference", "source_reference"], ["notes", "notes"], ["approved_at", "approved_at"], ["created_at", "created_at"],
    // finanz-fluss v1 § 4.3: possible_duplicate, filtered by the service to what the caller may see.
    ["warnings", "warnings"],
  ]);
}
function minimizeSummaryRow(value: JsonValue): JsonValue {
  return select(value, [
    ["department_id", "department_id"], ["category", "category"], ["position_count", "position_count"],
    ["revenue_planned_cents", "revenue_planned_cents"], ["expense_planned_cents", "expense_planned_cents"],
    ["revenue_actual_cents", "revenue_actual_cents"], ["expense_actual_cents", "expense_actual_cents"],
    ["revenue_previous_year_cents", "revenue_previous_year_cents"], ["expense_previous_year_cents", "expense_previous_year_cents"],
  ]);
}
export function minimizeSummary(value: JsonValue): JsonValue {
  const source = record(redactFinanceValue(value));
  const head = select(value, [["year", "year"], ["status", "status"], ["available_capital_cents", "available_capital_cents"], ["revenue_planned_cents", "revenue_planned_cents"], ["expense_planned_cents", "expense_planned_cents"], ["revenue_actual_cents", "revenue_actual_cents"], ["expense_actual_cents", "expense_actual_cents"]]);
  return { ...record(head), rows: (Array.isArray(source.rows) ? source.rows : []).map(minimizeSummaryRow) };
}
export function minimizeCopyResult(value: JsonValue): JsonValue {
  const source = record(redactFinanceValue(value));
  return {
    plan: minimizePlan(source.plan ?? null),
    source_year: source.source_year ?? null,
    positions_copied: source.positions_copied ?? 0,
    positions_skipped: source.positions_skipped ?? 0,
    // Die Liste bleibt vollständig: Jede Zeile darin ist eine Aufgabe für den
    // Menschen — eine übernommene Position, deren Veranstaltung im Zieljahr
    // fehlt. Gekürzt wäre sie eine stille Lücke in der Buchführung.
    unlinked_positions: (Array.isArray(source.unlinked_positions) ? source.unlinked_positions : []).map((entry) => select(entry, [["position_id", "position_id"], ["name", "name"], ["event_id", "event_id"], ["reason", "reason"], ["years", "years"]])),
  };
}
export function minimizeImportResult(value: JsonValue): JsonValue {
  const source = record(redactFinanceValue(value));
  return {
    position: minimizePosition(source.position ?? null),
    estimated_cost_cents: source.estimated_cost_cents ?? null,
    items_considered: source.items_considered ?? 0,
    applied: source.applied ?? false,
    reason: source.reason ?? null,
  };
}
