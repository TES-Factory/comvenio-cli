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
/**
 * Stage B § 12.3, § 13.4: the allergen states of the dishes the guest club orders, as its own row
 * shows them, and how many bound dishes still lack the confirmed state (allergen_versions_seen):
 * the service refuses those with 428, so the preview says it before the confirmation.
 */
function allergenStates(input: JsonObject, row: JsonObject): JsonObject | null {
  const options = new Map<string, JsonObject>();
  for (const meal of Array.isArray(row.meals) ? row.meals.map(record) : []) {
    for (const option of Array.isArray(meal.options) ? meal.options.map(record) : []) {
      if (typeof option.id === "string") options.set(option.id.toLowerCase(), option);
    }
  }
  const seen = record(input.allergen_versions_seen ?? null);
  const seenIds = new Set(Object.keys(seen).map((id) => id.toLowerCase()));
  const counts = { released: 0, not_released: 0, outdated: 0, not_linked: 0, missing_seen: 0 };
  let known = false;
  for (const meal of Array.isArray(input.meals) ? input.meals.map(record) : []) {
    if (meal.no_meal === true) continue;
    for (const item of Array.isArray(meal.items) ? meal.items.map(record) : []) {
      if (typeof item.option_id !== "string" || typeof item.quantity !== "number" || item.quantity <= 0) continue;
      const option = options.get(item.option_id.toLowerCase());
      const state = option?.allergen_state;
      if (typeof state !== "string" || !(state in counts)) continue;
      known = true;
      counts[state as keyof typeof counts] += 1;
      if (typeof option!.allergen_version === "string" && !seenIds.has(item.option_id.toLowerCase())) counts.missing_seen += 1;
    }
  }
  return known ? { type: "allergen_states", ...counts } : null;
}

function allergenSentence(states: JsonObject | null): string {
  if (!states) return "";
  const unchecked = Number(states.not_released) + Number(states.outdated) + Number(states.not_linked);
  const missing = Number(states.missing_seen);
  return ` Allergene: ${String(states.released)} bestellte Gerichte mit freigegebenen Angaben, ${unchecked} ohne geprüfte Angaben (bitte bei der Festleitung erfragen).`
    + (missing > 0 ? ` Für ${missing} gebundene Gerichte fehlt allergen_versions_seen: der Dienst lehnt die Meldung dann ab.` : "");
}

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
  const states = allergenStates(input, row);
  const base = `${MEAL_REPORT_INTRO} Hinweis zum Essen: ${shown}`;
  const allergens = allergenSentence(states);
  return {
    subject: title ? `Essensmeldung: ${title}` : "Essensmeldung zum Fest",
    effects: [{ type: "meal_note_notice", notice: notice.text, notice_version: notice.version }, ...(states ? [states] : [])],
    // What the person sees in the confirmation (codex CLI catering, findings 2 and 10); the
    // allergen sentence goes first when both do not fit into the dialog's 1,000 characters.
    safe_summary: base.length + allergens.length <= SUMMARY_MAX ? `${base}${allergens}`
      : allergens !== "" ? `${MEAL_REPORT_INTRO}${allergens} Hinweis zum Essen: ${MEAL_NOTE_NOTICE}`.slice(0, SUMMARY_MAX) : base,
  };
}

/** The sentence of the confirmation dialog holds at most 1,000 characters (domain-runtime). */
const SUMMARY_MAX = 1_000;

// The 14 types of the supply-service with the names the event-service shows (festival_allergens.py).
const ALLERGEN_NAMES: Readonly<Record<string, string>> = {
  gluten: "Gluten", crustaceans: "Krebstiere", eggs: "Eier", fish: "Fisch", peanuts: "Erdnüsse", soy: "Sojabohnen",
  lactose: "Milch/Laktose", nuts: "Schalenfrüchte/Nüsse", celery: "Sellerie", mustard: "Senf", sesame: "Sesamsamen",
  sulfites: "Schwefeldioxid/Sulfite", lupin: "Lupinen", molluscs: "Weichtiere",
};
/** The statement of the festival lead with the release (§ 13.9), as the service words it. */
export const RELEASE_CONFIRMATION = "Wir haben die Angaben mit den tatsächlich verwendeten Produkten und Rezepten geprüft, einschließlich zugekaufter Produkte und der Schwellen und Ausnahmen nach Anhang II LMIV (z. B. Schwefeldioxid und Sulfite über 10 mg/kg oder 10 mg/l).";

/** Stage B § 12.2: what guests will see, and the statement the festival lead makes with it. */
function allergenReleasePreview(input: JsonObject): { effects: JsonValue[]; safe_summary: string } {
  const types = Array.isArray(input.allergens) ? input.allergens.filter((item): item is string => typeof item === "string") : [];
  const details = typeof input.details === "string" ? input.details.trim() : "";
  const named = types.map((type) => {
    const name = ALLERGEN_NAMES[type] ?? type;
    return (type === "gluten" || type === "nuts") && details !== "" ? `${name} (${details})` : name;
  });
  const statement = ` Mit der Freigabe bestätigt die Festleitung: ${RELEASE_CONFIRMATION}`;
  const shown = (list: string) => `Freigabe der Allergenangaben dieser Auswahl. Gäste sehen ab jetzt: ${list}.`;
  const full = shown(named.length > 0 ? named.join(", ") : "Keine der 14 Hauptallergene laut Festleitung");
  // Long details make the list too long for the dialog: then the names without details, which stay in the release.
  const fallback = shown(types.map((type) => ALLERGEN_NAMES[type] ?? type).join(", ") + (details !== "" ? " (genaue Art wie angegeben)" : ""));
  const text = full.length + statement.length <= SUMMARY_MAX ? full : fallback;
  return {
    effects: [{ type: "allergen_release", allergens: types }],
    safe_summary: `${text}${statement}`.slice(0, SUMMARY_MAX),
  };
}

/** Stage B § 12.14: scope, buffer and what the generation replaces or drops. */
function shoppingPreview(input: JsonObject): { effects: JsonValue[]; safe_summary: string } {
  const meals = Array.isArray(input.meal_ids) ? input.meal_ids.length : null;
  const buffer = typeof input.buffer_percent === "number" ? input.buffer_percent : 0;
  const replace = input.replace_scope === true;
  const dropped = Array.isArray(input.drop_unresolved) ? input.drop_unresolved.length : 0;
  const effects: JsonValue[] = [{ type: "shopping_list", meals, buffer_percent: buffer, replace_scope: replace, dropped }];
  if (dropped > 0) effects.push({ type: "destructive_change", recoverable: false });
  const scope = meals === null ? "alle Mahlzeiten" : `${meals} Mahlzeiten`;
  return {
    effects,
    safe_summary: `Erzeugt oder aktualisiert die Einkaufsliste des Fests (${scope}, Zuschlag ${String(buffer).replace(".", ",")} %).`
      + " Gekaufte und von Hand geänderte Positionen bleiben erhalten; steigt der Bedarf einer gekauften Position, kommt eine Nachkaufposition dazu."
      + (replace ? " Der bisherige Umfang der Liste wird ersetzt." : "")
      + (dropped > 0 ? ` ${dropped} nicht mehr auflösbare Gerichte werden mit ihren Positionen herausgenommen.` : "")
      + " Die Änderungen zeigt vorher shopping_preview.",
  };
}

/**
 * Stage B § 12.9: replacing the meals changes bindings; a changed or removed binding resets the
 * option's allergen release. Counted against the meals as read now.
 */
async function bindingChanges(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<{ effects: JsonValue[]; sentence: string }> {
  const current = record(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(String(input.event_id))}/meals`, context }));
  const before = new Map<string, JsonObject>();
  for (const meal of Array.isArray(current.meals) ? current.meals.map(record) : []) {
    for (const option of Array.isArray(meal.options) ? meal.options.map(record) : []) {
      if (typeof option.id === "string") before.set(option.id.toLowerCase(), option);
    }
  }
  let bound = 0;
  let changed = 0;
  let reset = 0;
  for (const meal of Array.isArray(input.meals) ? input.meals.map(record) : []) {
    for (const option of Array.isArray(meal.options) ? meal.options.map(record) : []) {
      const old = typeof option.id === "string" ? before.get(option.id.toLowerCase()) : undefined;
      const oldItem = typeof old?.menu_item_id === "string" ? old.menu_item_id.toLowerCase() : null;
      // Left out on an existing option keeps the binding (§ 12.9).
      const next = option.menu_item_id === undefined ? (old ? oldItem : null) : typeof option.menu_item_id === "string" ? option.menu_item_id.toLowerCase() : null;
      if (next !== null) bound += 1;
      if (old && next !== oldItem) {
        changed += 1;
        if (old.allergen_state === "released" || old.allergen_state === "outdated") reset += 1;
      }
    }
  }
  return {
    effects: [{ type: "meal_bindings", bound, changed, releases_reset: reset }],
    sentence: `Die Mahlzeiten werden vollständig ersetzt. ${bound} Auswahlen sind an ein Gericht der Speisekarte gebunden; bei ${changed} ändert sich die Bindung, ${reset} Freigaben der Allergene werden zurückgesetzt (Gäste sehen dort „nicht freigegeben“, bis die Festleitung neu freigibt).`,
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
  const meals = definition.action_id === "cai.event.32.meal_get_set_orders_summary_export_order";
  if (meals && operation.operation === "set" && Array.isArray(input.meals)) {
    const bindings = await bindingChanges(input, context, client);
    effects.push(...bindings.effects);
    safeSummary = bindings.sentence;
  }
  if (meals && operation.operation === "allergen_release") {
    const release = allergenReleasePreview(input);
    effects.push(...release.effects);
    safeSummary = release.safe_summary;
  }
  if (meals && operation.operation === "shopping_generate") {
    const shopping = shoppingPreview(input);
    effects.push(...shopping.effects);
    safeSummary = shopping.safe_summary;
  }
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
