// finance-audit-assignment v2 § 12 (v2.1 § 5, § 8): the auditor without an account (kind LINK) at
// cai.finance.48.audit_assignment.
//
// - The code of the audit link leaves the connector once: in the answer of the confirmed create or
//   reissue. Every other answer drops it, and the result kept for a repeat with the same key is
//   built without it (STORED_RESULT in domain-runtime.ts).
// - It leaves only to the CLI, never to an AI assistant (/mcp): there both steps are refused before
//   the preview and again at the confirmation, so a preview made over the CLI gives no code either.
// - The e-mail of the person stands where § 8.2 names it (create, list, reissue, extend); never in
//   a preview, an error, the stored result or the answer of end and notice.
// - The input is checked before the preview with the codes of the service, so nobody confirms a
//   creation the service refuses for its form.
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import { containsSensitiveRawValue } from "../../widgets/confirmation/projector.ts";
import { request } from "./handlers.ts";

type JsonObject = { [key: string]: JsonValue };
function record(value: JsonValue | undefined): JsonObject {
  return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export const AUDIT_ASSIGNMENT_ACTION = "cai.finance.48.audit_assignment";
/** The three settings of § 12; the privacy filter would drop them for the word "audit" in their name. */
export const AUDIT_SETTINGS = ["audit_link_four_eyes", "audit_access_detail_visibility", "audit_person_retention_years"] as const;
/** § 7.4: whoever released the device belongs to the summary the management reads. */
export const AUDIT_SUMMARY_KEEPS = ["device_approved_by_name"] as const;
export const AUDIT_EVENTS_KEEPS = [...AUDIT_SUMMARY_KEEPS, "audit_assignment_id"] as const;

/** Beside the one answer that carries the code. */
export const LINK_CODE_NOTE = "Der Code steht nur in dieser einen Antwort und wird nirgends gespeichert. Gib ihn der Person persönlich oder am Telefon, nicht per E-Mail; der Link geht getrennt per E-Mail an sie.";
/** In the answer of a repeat with the same key: the code is gone, reissue makes a new one. */
export const LINK_CODE_GONE_NOTE = "Der Code wurde schon einmal ausgegeben und ist nicht gespeichert. Einen neuen Link mit neuem Code gibt reissue; der bisherige Link gilt dann nicht mehr.";
/** Beside access_events without single lines, so an empty list does not read like "no access". */
export const DETAIL_HELD_BACK_NOTE = "Die einzelnen Zugriffe sind erst nach Ende der Prüfung sichtbar; so regelt es die Zuweisung. Bis dahin zeigt summary die Zusammenfassung.";

// ── answers ──────────────────────────────────────────────────────────────

/** The link as § 8.2 names it; a field the contract does not know stays inside. */
function linkState(value: JsonValue | undefined): JsonObject {
  const link = record(value);
  return Object.fromEntries(["issued_at", "issued_by", "link_state", "reissue_count"].filter((key) => link[key] !== undefined).map((key) => [key, link[key]!]));
}
function withoutCode(row: JsonObject): JsonObject {
  return row.link === undefined || row.link === null ? row : { ...row, link: linkState(row.link) };
}
/** One assignment of list and extend: the e-mail stays, a code never. */
export function auditLinkRow(value: JsonValue): JsonValue {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? withoutCode(value) : value;
}
/** Only the CLI may show the code; a surface added later gets it only when it is named here. */
const mayShowCode = (context: RequestContext): boolean => context.surface === "cli";
/** The answer of create and reissue: the only place the code passes. */
export function auditLinkIssued(value: JsonValue, context: RequestContext): JsonValue {
  const row = record(value);
  const code = record(row.link).code;
  if (typeof code !== "string" || !mayShowCode(context)) return auditLinkRow(value);
  return { ...row, link: { ...linkState(row.link), code }, link_code_note: LINK_CODE_NOTE };
}
/** The answer of end and notice: neither code nor e-mail. */
export function auditLinkClosed(value: JsonValue): JsonValue {
  const { auditor_email: _email, ...row } = record(value);
  return withoutCode(row);
}
/** What the write coordinator keeps of create and reissue for a repeat with the same key. */
export function storedAuditLinkResult(value: JsonValue): JsonValue {
  const { auditor_email: _email, link_code_note: _note, ...row } = record(value);
  return row.link === undefined || row.link === null ? row : { ...withoutCode(row), link_code_note: LINK_CODE_GONE_NOTE };
}
export function auditEventsAnswer(value: JsonValue): JsonValue {
  const answer = record(value);
  return answer.detail_visible === false ? { ...answer, detail_note: DETAIL_HELD_BACK_NOTE } : value;
}

// ── create: input and body (§ 8.2) ────────────────────────────────────────

function refuse(context: RequestContext, detail: string, message: string): never {
  throw createConnectorError({ code: "VALIDATION_FAILED", message, detail, request_id: context.request_id, retryable: false });
}
const text = (value: JsonValue | undefined): string => (typeof value === "string" ? value.trim() : "");
/** Characters as the service counts them (code points). */
const characters = (value: string): number => [...value].length;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;

/** Before the preview and before the confirmed call: a step whose answer carries the code belongs to the CLI. */
export function auditCodeCheck(_input: JsonObject, context: RequestContext): void {
  if (mayShowCode(context)) return;
  throw createConnectorError({
    code: "CONFLICT", detail: "audit_link_code_cli_only", request_id: context.request_id, retryable: false,
    message: "Der Code des Prüflinks wird nicht über einen KI-Assistenten ausgegeben.",
  });
}

/** The rules of the service, before the preview; a message never repeats a value of the person. */
export function auditCreateCheck(input: JsonObject, context: RequestContext): void {
  const withAccount = typeof input.user_id === "string";
  const withoutAccount = input.auditor !== undefined;
  if (withAccount === withoutAccount) refuse(context, "audit_assignee_ambiguous", "Genau eines angeben: user_id (Mitglied mit Konto) oder auditor (Person ohne Konto).");
  if (withAccount) {
    if (input.appointment_basis !== undefined || input.confirm_similar_name !== undefined) {
      refuse(context, "audit_assignee_ambiguous", "appointment_basis und confirm_similar_name gehören nur zu einer Person ohne Konto.");
    }
    return;
  }
  auditCodeCheck(input, context);
  const auditor = record(input.auditor);
  const name = characters(text(auditor.name));
  const email = text(auditor.email);
  if (name < 2 || name > 120 || characters(email) > 254 || !EMAIL.test(email)) {
    refuse(context, "audit_auditor_invalid", "Die Person ohne Konto braucht einen Namen (2 bis 120 Zeichen) und eine gültige E-Mail-Adresse.");
  }
  const basis = characters(text(input.appointment_basis));
  if (basis < 3 || basis > 300) refuse(context, "audit_appointment_required", "Der Beschluss, mit dem die Person bestellt wurde, fehlt (3 bis 300 Zeichen).");
}

/** Exactly the fields of the kind: an older service still takes the body of an account. */
export function auditCreateBody(input: JsonObject): JsonValue {
  const { finance_plan_id = null, valid_until = null } = input;
  if (typeof input.user_id === "string") return { finance_plan_id, user_id: input.user_id, valid_until };
  const auditor = record(input.auditor);
  return {
    finance_plan_id, auditor: { name: text(auditor.name), email: text(auditor.email) }, appointment_basis: text(input.appointment_basis), valid_until,
    ...(input.confirm_similar_name === true ? { confirm_similar_name: true } : {}),
  };
}

// ── previews ──────────────────────────────────────────────────────────────

/**
 * § 12: four_eyes_possible in the preview. The service tells it only with the created assignment;
 * before that one case is certain: with the four-eyes rule off it answers true (§ 2.3 no. 6).
 */
async function fourEyesPossible(client: ComvenioApiClient | undefined, context: RequestContext): Promise<true | null> {
  if (!client || !context.club_id) return null;
  try {
    const settings = record(await request(client, context, "GET", `/clubs/${context.club_id}/finance-settings`));
    return settings.audit_link_four_eyes === false ? true : null;
  } catch {
    return null;
  }
}

/** The period of the plan as the preview of create reads it (preview.ts). */
export interface AuditPeriod { known: boolean; end: string | null }

/** The preview of create for a person without an account: name and appointment, never the e-mail. */
export async function auditLinkCreatePreview(data: JsonObject, period: AuditPeriod, context: RequestContext, client?: ComvenioApiClient): Promise<{ effect: JsonObject; safe_summary: string }> {
  const name = text(record(data.auditor).name);
  const shownName = name !== "" && !containsSensitiveRawValue(name) ? name : null;
  const basis = text(data.appointment_basis);
  const validUntil = String(data.valid_until);
  const fourEyes = await fourEyesPossible(client, context);
  const hints: string[] = ["independence_unknown"];
  const sentences: string[] = [];
  let never = false;
  if (!period.known) {
    hints.push("period_unknown");
    sentences.push("Das Ende des Zeitraums konnte nicht gelesen werden.");
  } else if (period.end === null) {
    never = true;
    hints.push("period_undefined");
    sentences.push("Der Zeitraum des Plans ist unvollständig: Bestätigen ist erst mit Anfang und Ende möglich.");
  } else if (validUntil <= period.end) {
    never = true;
    hints.push("valid_until_not_after_period_end");
    sentences.push(`Mit diesem Enddatum kann die Person lesen, aber nicht bestätigen: Der Zeitraum endet am ${period.end}.`);
  }
  if (fourEyes === null) hints.push("four_eyes_unknown");
  const confirmsSimilar = data.confirm_similar_name === true;
  return {
    effect: {
      type: "audit_assignment_create", auditor_kind: "LINK", finance_plan_id: data.finance_plan_id ?? null, valid_until: data.valid_until ?? null,
      ...(shownName === null ? {} : { auditor_name: shownName }), ...(containsSensitiveRawValue(basis) ? {} : { appointment_basis: basis }),
      ...(confirmsSimilar ? { confirm_similar_name: true } : {}),
      read_only: true, ends_access_for_good: false, may_confirm: never ? false : null, independent: null, not_independent_reason: null,
      period_end: period.end, confirm_hints: hints, four_eyes_possible: fourEyes,
    },
    safe_summary: `${shownName ?? "Die genannte Person"} (ohne Konto) darf den Plan ${String(data.finance_plan_id)} bis einschließlich ${validUntil} über einen Prüflink mit Code lesen, sonst nichts ändern.`
      + " Der Link geht per E-Mail an die angegebene Adresse; den Code zeigt die Antwort genau einmal, gib ihn persönlich oder am Telefon weiter."
      + " Ob die Person unabhängig ist, prüft der Dienst beim Anlegen."
      + (confirmsSimilar ? " Eine Zuweisung mit ähnlichem Namen gilt als geprüft: Es ist eine andere Person." : "")
      + sentences.map((sentence) => ` ${sentence}`).join("")
      + (fourEyes === null ? " Ob eine zweite Person das Gerät freigeben kann (Vier-Augen-Prinzip), nennt die Antwort." : ""),
  };
}

/** The previews of the steps at one assignment; nothing is read, the service refuses a foreign id. */
export function auditLinkStepPreview(operation: string, data: JsonObject): { effect: JsonObject; safe_summary: string } | null {
  const assignment_id = data.assignment_id ?? null;
  const id = String(data.assignment_id);
  if (operation === "reissue") {
    return {
      effect: { type: "audit_link_reissue", assignment_id, ends_running_sessions: true },
      safe_summary: `Zur Zuweisung ${id} entstehen ein neuer Prüflink und ein neuer Code. Der bisherige Link und sein Code gelten sofort nicht mehr, laufende Sitzungen der Person enden. `
        + "Der neue Link geht per E-Mail an die Person; den neuen Code zeigt die Antwort genau einmal. Je Zuweisung geht das höchstens 5-mal.",
    };
  }
  if (operation === "extend") {
    return {
      effect: { type: "audit_assignment_extend", assignment_id, valid_until: data.valid_until ?? null, read_only: true },
      safe_summary: `Der Zugang der Zuweisung ${id} gilt danach bis einschließlich ${String(data.valid_until)}. Der Dienst beendet dafür die bisherige Zuweisung und legt eine neue mit neuer Kennung an; `
        + "Bei einer Person ohne Konto gelten Link, Code, Sitzungen und Geräte weiter. Die Person erhält keine E-Mail.",
    };
  }
  if (operation === "device_remove") {
    return {
      effect: { type: "audit_device_remove", assignment_id, device_id: data.device_id ?? null, ends_access_for_good: true },
      safe_summary: `Das Gerät ${String(data.device_id)} der Zuweisung ${id} wird entfernt und verliert den Zugang zu den Finanzdaten; es lässt sich nicht wieder freigeben. `
        + "Die Zuweisung und der Prüflink bleiben; die Person kann ein neues Gerät anmelden, das wieder freigegeben werden muss.",
    };
  }
  return null;
}
