import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import type { K8ActionDefinition, K8OperationDefinition } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };

function record(value: JsonValue): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function label(value: JsonValue, fallback: string): string {
  const data = record(value);
  for (const key of ["title", "name", "label", "id"]) {
    if (typeof data[key] === "string" && data[key] !== "") return data[key];
  }
  return fallback;
}

async function eventSubject(
  input: JsonObject,
  context: RequestContext,
  client: ComvenioApiClient,
): Promise<{ subject: string; current_state: JsonValue | null }> {
  if (typeof input.event_id !== "string") return { subject: "Veranstaltungs-/Planungsobjekt", current_state: null };
  const current = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${input.event_id}`, context });
  return {
    subject: label(current, `Event ${input.event_id}`),
    current_state: {
      status: record(current).status ?? null,
      visibility_scope: record(current).visibility_scope ?? null,
      start_time: record(current).start_time ?? null,
      end_time: record(current).end_time ?? null,
    },
  };
}

function photoIds(greetings: JsonValue | undefined, keep: (greeting: JsonObject) => boolean = () => true): string[] {
  return Array.isArray(greetings)
    ? greetings.map(record).filter(keep).map((item) => item.photo_file_id).filter((id): id is string => typeof id === "string")
    : [];
}

/** A photo the service keeps: consent and confirmed photo rights (public-sections v2 § 6.2). */
const keptPhoto = (greeting: JsonObject) => greeting.photo_consent === true && greeting.photo_rights_confirmed === true;

/**
 * What replacing the festival profile drops (codex 2026-12-07, finding 8): the PUT replaces the
 * whole profile, and the service deletes the photo of a greeting that is no longer there.
 */
async function profileReplacement(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<JsonValue[]> {
  let current: JsonValue;
  try {
    current = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(String(input.event_id))}/festival-profile`, context });
  } catch (error) {
    if (isConnectorError(error) && error.code === "NOT_FOUND") return [];
    throw error;
  }
  const before = record(current).greetings;
  const after = record(input.profile ?? null).greetings;
  // The service deletes a photo that leaves the set of kept photos, also when the same file stays
  // but loses its rights (codex CLI catering, finding 6). Counted against every photo with consent
  // before, so a profile from before the rights fields warns rather than stays silent.
  const kept = new Set(photoIds(after, keptPhoto));
  const removedPhotos = photoIds(before, (greeting) => greeting.photo_consent === true).filter((id) => !kept.has(id)).length;
  const removedGreetings = Math.max(0, (Array.isArray(before) ? before.length : 0) - (Array.isArray(after) ? after.length : 0));
  const effects: JsonValue[] = [{ type: "profile_replacement", removed_greetings: removedGreetings, removed_photos: removedPhotos }];
  if (removedPhotos > 0) effects.push({ type: "destructive_change", recoverable: false });
  return effects;
}

/**
 * The statement at the meal note (contract event-festival-catering v2 § 1.2). The service sends
 * it with the guest club's own row (meal_note_notice); this text stands in while it does not.
 */
const MEAL_NOTICE_MAX = 620;
/** catering v1 § 10.18: a non-binding report, indicative prices; allergens at the host. */
export const MEAL_REPORT_INTRO = "Unverbindliche Bedarfsmeldung an den Gastgeber. Preise sind Richtpreise je Portion inkl. MwSt. in EUR (0 = kostenlos); Zutaten und Allergene beim Gastgeber bzw. an der Ausgabe.";
export const MEAL_NOTE_NOTICE = "Ihr Hinweis geht nur an die Festleitung des ausrichtenden Vereins und dient der Organisation des Fests. Er erscheint in keiner Küchen- oder Ausgabeliste und wird 30 Tage nach dem letzten Festtag gelöscht. Bitte schreiben Sie keine Angaben zu einzelnen Personen und keine Gesundheitsangaben (etwa Allergien einer bestimmten Person). Für Unverträglichkeiten gibt es die Auswahl beim Essen.";

function noticeOf(row: JsonObject): { text: string; version: string | null } | null {
  const direct = record(row.meal_note_notice ?? null);
  if (typeof direct.text === "string" && direct.text !== "") {
    return { text: direct.text, version: typeof direct.text_version === "string" ? direct.text_version : null };
  }
  const notice = record(row.privacy_notice ?? null);
  const paragraph = notice.meal_note;
  if (typeof paragraph === "string" && paragraph !== "") return { text: paragraph, version: typeof notice.text_version === "string" ? notice.text_version : null };
  const nested = record(paragraph ?? null);
  if (typeof nested.text === "string" && nested.text !== "") {
    return { text: nested.text, version: typeof nested.text_version === "string" ? nested.text_version : typeof notice.text_version === "string" ? notice.text_version : null };
  }
  return null;
}

/**
 * A guest club reports its meals to another club's festival: the festival itself may not be
 * readable for it, so the subject comes from its own row (mine) and the preview carries the
 * statement at the meal note before anything is sent (catering v2 § 1.2, § 4).
 */
async function mealReportPreview(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<{ subject: string; effects: JsonValue[]; safe_summary: string }> {
  let row: JsonObject = {};
  try {
    const rows = await client.request<JsonValue>({
      method: "GET", service: "event", context,
      path: `/events/${encodeURIComponent(String(input.event_id))}/guest-clubs/mine`,
      query: { club_id: String(input.club_id) },
    });
    const found = Array.isArray(rows) ? rows.map(record).find((item) => typeof item.id === "string" && typeof input.guest_club_id === "string" && item.id.toLowerCase() === input.guest_club_id.toLowerCase()) : undefined;
    row = found ?? {};
  } catch (error) {
    if (!isConnectorError(error) || error.code !== "NOT_FOUND") throw error;
  }
  const served = noticeOf(row);
  // The sentence of the dialog holds at most 1,000 characters: a longer text of the service is
  // kept in the effects, the dialog then shows the text of catering v2 § 1.2.
  const notice = served ?? { text: MEAL_NOTE_NOTICE, version: null };
  const shown = notice.text.length <= MEAL_NOTICE_MAX ? notice.text : MEAL_NOTE_NOTICE;
  const title = typeof row.festival_title === "string" && row.festival_title !== "" ? row.festival_title : null;
  return {
    subject: title ? `Essensmeldung: ${title}` : "Essensmeldung zum Fest",
    effects: [{ type: "meal_note_notice", notice: notice.text, notice_version: notice.version }],
    // What the person sees in the confirmation (codex CLI catering, findings 2 and 10).
    safe_summary: `${MEAL_REPORT_INTRO} Hinweis zum Essen: ${shown}`,
  };
}

/** Greetings that stay off the public page for missing rights (public-sections v2 § 6.2). */
function greetingRights(input: JsonObject): JsonValue[] {
  const greetings = record(input.profile ?? null).greetings;
  if (!Array.isArray(greetings)) return [];
  const items = greetings.map(record);
  // As the service shows them: a basis and confirmed text rights; a photo also with consent and rights.
  const shown = (item: JsonObject) => typeof item.public_basis === "string" && item.text_rights_confirmed === true;
  const withoutText = items.filter((item) => !shown(item)).length;
  const photos = items.filter((item) => typeof item.photo_file_id === "string" && !(shown(item) && keptPhoto(item))).length;
  return withoutText > 0 || photos > 0
    ? [{ type: "greetings_not_public", greetings_without_text_rights: withoutText, photos_without_rights: photos }]
    : [];
}

export async function buildEventPreview(
  definition: K8ActionDefinition,
  operation: K8OperationDefinition,
  inputValue: JsonValue,
  context: RequestContext,
  client: ComvenioApiClient,
): Promise<{ subject: string; summary: string; effects: JsonValue[]; safe_summary?: string; affected_count?: number }> {
  const input = record(inputValue);
  const mealReport = definition.action_id === "cai.event.32.meal_get_set_orders_summary_export_order" && operation.operation === "order";
  const report = mealReport ? await mealReportPreview(input, context, client) : null;
  const current = report ? { subject: report.subject, current_state: null } : await eventSubject(input, context, client);
  const effects: JsonValue[] = [
    { type: "risk", risk_class: operation.risk_class },
    { type: "external_effect", external_effect: operation.external_effect },
    { type: "backend_recheck", enabled: true },
  ];
  if (current.current_state) effects.push({ type: "current_state", value: current.current_state });
  if (operation.operation === "publish") {
    effects.push({ type: "state_transition", from: record(current.current_state ?? {}).status ?? null, to: "confirmed" });
    if (input.make_public === true) effects.push({ type: "visibility_transition", to: "public" });
  }
  if (/delete|remove|clear|reset|unassign|unlink/u.test(operation.operation)) {
    effects.push({ type: "destructive_change", recoverable: false });
  }
  if (/bulk|copy|materialize|sync|run|reorder|promote|adjust/u.test(operation.operation)) {
    effects.push({ type: "mass_or_derived_effect", operation: operation.operation });
  }
  if (operation.operation === "profile_set" && typeof input.version === "string") {
    effects.push(...await profileReplacement(input, context, client));
  }
  if (operation.operation === "profile_set") effects.push(...greetingRights(input));
  if (report) effects.push(...report.effects);
  let safeSummary: string | undefined = report?.safe_summary;
  let affectedCount: number | undefined;
  // catering v3 § 2.2: how many tables become free; names of the parties leave the public plan.
  if (definition.action_id === "cai.event.34.table_suggest_confirm" && operation.operation === "release" && Array.isArray(input.table_ids)) {
    const count = input.table_ids.length;
    effects.push({ type: "tables_released", tables: count });
    affectedCount = count;
    // Neutral on purpose: what the public plan showed before depends on the party's switches
    // (codex CLI catering v3, finding 6).
    safeSummary = `${count} Tische werden frei, alle oder keine: Die Belegung durch Parteien ohne Tischbedarf (Absage, Storno, gelöscht oder kein Bedarf) wird aufgehoben. Hat sich der Vorschlag inzwischen geändert, lehnt der Dienst ab: neu vorschlagen lassen.`;
  }
  if (definition.action_id === "cai.event.34.table_suggest_confirm" && Array.isArray(input.assignments)) {
    const assignments = input.assignments.map(record);
    const tableCount = assignments.reduce((sum, item) => sum + (Array.isArray(item.table_ids) ? item.table_ids.length : 0), 0);
    effects.push({ type: "tables_assigned", tables: tableCount, parties: assignments.length });
    affectedCount = tableCount;
    safeSummary = `${tableCount} Tische werden ${assignments.length} Parteien zugewiesen, alle oder keine. Auf dem öffentlichen Sitzplan erscheinen Gastvereine nur mit ihrer Freigabe, eigene Gruppen nur mit public_on_map, sonst „reserviert“.`;
  }
  if (definition.action_id === "cai.event.33.own_group_get_set" && Array.isArray(input.groups)) {
    const publicGroups = input.groups.map(record).filter((item) => item.public_on_map === true).length;
    effects.push({ type: "own_groups_public", public_groups: publicGroups });
    safeSummary = `Die eigenen Gruppen werden vollständig ersetzt. ${publicGroups} Gruppen zeigen ihren Namen auf dem öffentlichen Sitzplan; Gruppennamen bitte ohne Personennamen.`;
  }
  const rights = effects.map(record).find((item) => item.type === "greetings_not_public");
  if (rights) {
    safeSummary = `Das Festprofil wird ersetzt. Öffentlich nicht gezeigt werden ${String(rights.greetings_without_text_rights)} Grußworte (ohne Grundlage oder bestätigte Textrechte) und ${String(rights.photos_without_rights)} Fotos (ohne Einwilligung oder bestätigte Fotorechte).`;
  }
  if (operation.external_effect === "third_party") effects.push({ type: "third_party_effect", operation: operation.operation });
  return {
    subject: current.subject,
    summary: `${definition.source_action}: ${operation.operation} erfordert eine zweite, unveränderte Bestätigung.`,
    effects,
    ...(safeSummary ? { safe_summary: safeSummary } : {}),
    // The exact number of tables for the confirmation widget (domain-runtime affectedCount).
    ...(affectedCount !== undefined ? { affected_count: affectedCount } : {}),
  };
}
