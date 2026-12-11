// Planning warnings of festival plans (contract fest-planungswarnungen v1 § 2, § 8, v1.2 § 1): the services
// compute them and send a code; the CLI and the connector show only their own fixed text per code.
// The CLI never computes a warning itself and never passes the service's text (§ 1.1, § 8.1).
import type { JsonValue } from "./index.ts";

/** § 2.1: the codes and their fixed texts, in the order of the contract's table. */
export const PLANNING_WARNING_TEXTS = Object.freeze({
  ausserhalb_fest: "Die Zeit liegt außerhalb des Fests.",
  ausserhalb_festtag: "Der Programmpunkt liegt außerhalb seines Festtags.",
  ausserhalb_oeffnungszeit: "Der Programmpunkt liegt außerhalb der Öffnungszeiten seines Bereichs.",
  doppelt_eingeteilt: "Diese Person ist zur selben Zeit schon in einer anderen Schicht eingeteilt.",
  pruefung_unvollstaendig: "Ob die Schicht im Zeitraum des Fests liegt, ließ sich gerade nicht prüfen.",
  // v1.2 § 1: setup and teardown shifts (`task_phase` preparation / followup).
  aufbau_nach_beginn: "Der Aufbau liegt nicht vor dem Beginn des Fests.",
  abbau_vor_ende: "Der Abbau liegt nicht nach dem Ende des Fests.",
  zu_weit_vom_fest: "Die Zeit liegt mehr als 14 Tage vom Fest entfernt.",
} as const);

export type PlanningWarningCode = keyof typeof PLANNING_WARNING_TEXTS;

/** § 8.1: what replaces a code this CLI does not know, whole (the code itself never passes). */
export const UNKNOWN_PLANNING_WARNING = Object.freeze({ code: "unbekannt", text: "Unbekannter Hinweis des Dienstes." } as const);

export type PlanningWarning = { code: string; text: string; member_id?: string };

/** § 7: the reasons of "hours_invalid: <grund>" (PUT /events/areas/{area_id}/hours, 422), in the order of the check. */
export const HOURS_INVALID_REASONS = Object.freeze(["ende_vor_beginn", "zu_lang", "tag_passt_nicht", "ueberschneidung"] as const);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function isKnownCode(code: unknown): code is PlanningWarningCode {
  return typeof code === "string" && Object.hasOwn(PLANNING_WARNING_TEXTS, code);
}

function shownWarning(entry: JsonValue): PlanningWarning {
  const row = entry !== null && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
  if (!isKnownCode(row.code)) return { ...UNKNOWN_PLANNING_WARNING };
  const warning: PlanningWarning = { code: row.code, text: PLANNING_WARNING_TEXTS[row.code] };
  // § 2: a member id only at doppelt_eingeteilt, and only when it is a UUID.
  if (row.code === "doppelt_eingeteilt" && typeof row.member_id === "string" && UUID.test(row.member_id)) {
    warning.member_id = row.member_id;
  }
  return warning;
}

/**
 * The warnings as the CLI shows them: undefined when the service sent none (not checked, § 1.7)
 * or no list (a form the contract does not know), otherwise each entry with the CLI's own text.
 * The order of the service is kept; nothing is added, sorted or merged.
 */
export function planningWarnings(value: JsonValue | undefined): PlanningWarning[] | undefined {
  return Array.isArray(value) ? value.map(shownWarning) : undefined;
}

/**
 * One object of an answer (programme item, opening window, task, assignment) with its warnings
 * replaced by planningWarnings; a list is mapped entry by entry. Without the field the object stays
 * as it is; a field that is no list is dropped.
 */
export function withPlanningWarnings(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(withPlanningWarnings);
  if (value === null || typeof value !== "object" || !("warnings" in value)) return value;
  const { warnings, ...rest } = value;
  const shown = planningWarnings(warnings);
  return shown === undefined ? rest : { ...rest, warnings: shown };
}
