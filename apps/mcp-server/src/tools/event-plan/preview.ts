import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import { AREA_MERGE, areaMergePreview } from "./area-merge.ts";
import { feedReviewPreview } from "./feed-moderation.ts";
import { festivalRootId, GUEST_CLUBS_BY_HAND, namesAssembly, namesByHandFields, namesMealService, namesReservedSeats, requireGuestCapability, type GuestCapabilityKey } from "./guest-capabilities.ts";
import { GUEST_SURROUNDINGS_RIGHTS_SENTENCE } from "./schemas.ts";
import { LABEL_RULE_SENTENCE, NEW_PERSON_SENTENCE, NO_RIGHTS_SENTENCE, namesRoleType, newPersons, readRoleTypes } from "./festival-role-types.ts";
import type { K8ActionDefinition, K8OperationDefinition } from "./types.ts";
import { ANNOUNCE, announcePreview } from "./festival-durchsage.ts";
import { PUBLIC_ADDRESS, publicAddressPreview } from "./public-address.ts";
import { STUDIO_PUBLICATION_CONFIRMED, studioPublicationPreview } from "./studio-publication.ts";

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

/**
 * The festival planner's confirmed operations (catering v1-v3, stage B): the festival (day) must
 * belong to the selected club before the preview shows anything of it or reads further (codex
 * CLI stage B, finding 1: a read of the meals can mark releases outdated in the service).
 */
const FESTIVAL_PLANNER: ReadonlySet<string> = new Set([
  "cai.event.32.meal_get_set_orders_summary_export_order",
  "cai.event.33.own_group_get_set",
  "cai.event.34.table_suggest_confirm",
]);
/** The free event page (event-seite-geruest v1 § 8): any event, bound to the selected club alike. */
const OWN_CLUB_EVENT: ReadonlySet<string> = new Set(["cai.event.35.page_scaffold", "cai.event.36.feed_list_post_moderation_approve_reject"]);
/** The event's guest feed (moments): bound to the selected club like the free event page. */
const FEED = "cai.event.36.feed_list_post_moderation_approve_reject";
/** The emergency brake of a festival (guest-feed v2.1 § 2): any event of the selected club, the festival itself checked below. */
const LIVE_PAUSE = "cai.event.43.live_pause";
/** festival-setup v1 § 4, § 6: the reset of "eingerichtet" (the only confirmed write of cai.event.49). */
const FESTIVAL_SETUP_SET = "cai.event.49.festival_setup_set";
/** The sentence of the confirmation that resets "eingerichtet" (festival-setup v1 § 4, § 7). */
export const FESTIVAL_SETUP_RESET_SENTENCE = "Das Fest gilt danach nicht mehr als eingerichtet: Die Einrichte-Liste ist wieder die Startseite des Fests im Planer, für alle, die es planen. Übersprungene Schritte bleiben übersprungen; an den Daten des Fests ändert sich nichts.";
/** guest-feed v2.1 § 2 Nr. 2: the sentence of the confirmation that lets the brake go. */
export const LIVE_PAUSE_RELEASE_SENTENCE = "Teilen wird wieder möglich; die Leinwand zeigt wieder freigegebene Momente.";
/** The confirmation of the surroundings, word for word (event-lageplan-3d v3 § 9.1). */
/** The confirmation of the sponsor surfaces, word for word (event-lageplan-3d v3.2 § 1). */
export const SURFACES_RIGHTS_SENTENCE = "Ich darf diese Logos im 3D-Plan öffentlich zeigen. Bekommt ein Sponsor etwas für seine Unterstützung, ist an seiner Verknüpfung ‚gesponsert‘ gesetzt.";
export const SURROUNDINGS_RIGHTS_SENTENCE = "Ich habe die Rechte an Bild, Flächenbildern und Kartengrundlage und nenne ihre Quelle und Lizenz. Die Umgebung enthält nur öffentliche Angaben: keine Wohnadressen, keine Hausnummern, keine Namen oder Bilder von Personen, keine internen Orte, keine Werbung und keine Wappen oder Namen von Gastvereinen. Festzug, Parken und Zugänge stehen nicht im Bild, nur in den Daten.";

async function eventSubject(
  input: JsonObject,
  context: RequestContext,
  client: ComvenioApiClient,
  ownClubOnly: false | "festival" | "event" = false,
): Promise<{ subject: string; current_state: JsonValue | null }> {
  if (typeof input.event_id !== "string") return { subject: "Veranstaltungs-/Planungsobjekt", current_state: null };
  const current = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${input.event_id}`, context });
  const clubId = record(current).club_id;
  if (ownClubOnly && !(typeof clubId === "string" && typeof input.club_id === "string" && clubId.toLowerCase() === input.club_id.toLowerCase())) {
    throw ownClubOnly === "event"
      ? createConnectorError({ code: "VALIDATION_FAILED", message: "Das Event gehört nicht zum gewählten Verein.", request_id: context.request_id, retryable: false, detail: "event_not_in_club" })
      : createConnectorError({ code: "VALIDATION_FAILED", message: "Das Fest gehört nicht zum gewählten Verein.", request_id: context.request_id, retryable: false, detail: "festival_not_in_club" });
  }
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
  const seen = new Map(Object.entries(record(input.allergen_versions_seen ?? null)).map(([id, value]) => [id.toLowerCase(), value]));
  const counts = { released: 0, not_released: 0, outdated: 0, not_linked: 0, missing_seen: 0, changed_seen: 0 };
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
      const expected = option!.allergen_version;
      if (typeof expected !== "string") continue;
      const given = seen.get(item.option_id.toLowerCase());
      // Missing: 428 of the service; differing from what mine shows now: 409 (§ 13.4).
      if (given === undefined) counts.missing_seen += 1;
      else if (given !== expected) counts.changed_seen += 1;
    }
  }
  return known ? { type: "allergen_states", ...counts } : null;
}

function allergenSentence(states: JsonObject | null): string {
  if (!states) return "";
  const unchecked = Number(states.not_released) + Number(states.outdated) + Number(states.not_linked);
  const missing = Number(states.missing_seen);
  const changed = Number(states.changed_seen);
  return ` Allergene: ${String(states.released)} bestellte Gerichte mit freigegebenen Angaben, ${unchecked} ohne geprüfte Angaben (bitte bei der Festleitung erfragen).`
    + (missing > 0 ? ` Für ${missing} gebundene Gerichte fehlt allergen_versions_seen: der Dienst lehnt die Meldung dann ab.` : "")
    + (changed > 0 ? ` Für ${changed} Gerichte haben sich die Allergenangaben seit dem Lesen geändert: bitte mine neu lesen.` : "");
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

/** Cuts a text of the caller for the dialog; the whole text stays in the effects. */
const shorten = (value: string, max: number) => (value.length <= max ? value : `${value.slice(0, max - 1)}…`);

/**
 * Stage B § 12.2, § 13.9: the dish, what guests will see (types, the exact kind, the note on cross
 * contact), and the statement the festival lead makes with it. Each given text appears once; a
 * text too long for the dialog is shortened there and stands whole in the effects (codex CLI
 * stage B, finding 4).
 */
function allergenReleasePreview(input: JsonObject, optionName: string | null): { effects: JsonValue[]; safe_summary: string } {
  const types = Array.isArray(input.allergens) ? input.allergens.filter((item): item is string => typeof item === "string") : [];
  const details = typeof input.details === "string" ? input.details.trim() : "";
  const contact = typeof input.cross_contact_note === "string" ? input.cross_contact_note.trim() : "";
  const list = types.length > 0 ? types.map((type) => ALLERGEN_NAMES[type] ?? type).join(", ") : "Keine der 14 Hauptallergene laut Festleitung";
  const statement = ` Mit der Freigabe bestätigt die Festleitung: ${RELEASE_CONFIRMATION}`;
  const head = `Freigabe der Allergenangaben${optionName ? ` für „${shorten(optionName, 120)}“` : " dieser Auswahl"}. Gäste sehen ab jetzt: ${list}.`;
  const room = Math.max(0, SUMMARY_MAX - head.length - statement.length);
  const parts = [details !== "" ? ` Genaue Art: ${details}` : "", contact !== "" ? ` Hinweis zu Spuren: ${contact}` : ""];
  // Both texts share the room left; each keeps at least its label and the start.
  const share = parts.filter(Boolean).length > 0 ? Math.floor(room / parts.filter(Boolean).length) : 0;
  const shown = parts.map((part) => (part === "" ? "" : `${shorten(part, Math.max(20, share - 1))}.`)).join("");
  return {
    effects: [{
      type: "allergen_release", allergens: types,
      ...(details !== "" ? { allergen_details: details } : {}), ...(contact !== "" ? { cross_contact_note: contact } : {}),
      ...(optionName ? { option: optionName } : {}),
    }],
    safe_summary: `${head}${shown}${statement}`.slice(0, SUMMARY_MAX),
  };
}

/** The option's name as the planner reads it (after the club check); null when not found. */
async function optionName(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<string | null> {
  const current = record(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(String(input.event_id))}/meals`, context }));
  for (const meal of Array.isArray(current.meals) ? current.meals.map(record) : []) {
    for (const option of Array.isArray(meal.options) ? meal.options.map(record) : []) {
      if (typeof option.id === "string" && typeof input.option_id === "string" && option.id.toLowerCase() === input.option_id.toLowerCase()) {
        return typeof option.name === "string" ? `${option.name}${typeof option.menu_item_name === "string" ? ` (${option.menu_item_name})` : ""}` : null;
      }
    }
  }
  return null;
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
      // § 13.12: only the last share of a dish that is still unresolved goes; items shared with
      // other dishes stay (codex CLI stage B, finding 7).
      + (dropped > 0 ? ` Für ${dropped} Gerichte entfallen die bisher übernommenen Mengenanteile, sofern sie weiterhin nicht auflösbar sind; Positionen anderer Gerichte bleiben.` : "")
      + " Die Änderungen zeigt vorher shopping_preview.",
  };
}

type Operator = [string, string | null];
/** The effective operator as the service computes it (festival_allergens.operator_of, § 13.15). */
function effectiveOperator(own: Operator | null, meal: Operator | null): Operator {
  if (own && own[0]) return own;
  if (meal && meal[0]) return meal;
  return ["host_club", null];
}
/** An operator as the PUT stores it: the name only with an operator. */
function operatorIn(value: JsonObject): Operator | null {
  const op = typeof value.operator === "string" ? value.operator : null;
  return op ? [op, typeof value.operator_name === "string" ? value.operator_name.trim() || null : null] : null;
}
const sameOperator = (left: Operator, right: Operator) => left[0] === right[0] && (left[1] ?? null) === (right[1] ?? null);
const STATE_AFTER: Readonly<Record<string, string>> = { not_released: "„nicht freigegeben“", not_linked: "„keine Angaben hinterlegt“" };

/**
 * Stage B § 12.9, § 13.15: replacing the meals changes bindings and operators; a changed or removed
 * binding, or another effective operator, resets the option's allergen release (event_festival_catering
 * put_meals). Counted per option against the meals as read now, with the dish and the release lost
 * (codex CLI stage B, finding 3). Read only after the club check.
 */
async function bindingChanges(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<{ effects: JsonValue[]; sentence: string }> {
  const current = record(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(String(input.event_id))}/meals`, context }));
  const before = new Map<string, { option: JsonObject; meal: JsonObject }>();
  const mealsBefore = new Map<string, JsonObject>();
  for (const meal of Array.isArray(current.meals) ? current.meals.map(record) : []) {
    if (typeof meal.id === "string") mealsBefore.set(meal.id.toLowerCase(), meal);
    for (const option of Array.isArray(meal.options) ? meal.options.map(record) : []) {
      if (typeof option.id === "string") before.set(option.id.toLowerCase(), { option, meal });
    }
  }
  let bound = 0;
  let changed = 0;
  const reset: JsonValue[] = [];
  for (const meal of Array.isArray(input.meals) ? input.meals.map(record) : []) {
    const oldMeal = typeof meal.id === "string" ? mealsBefore.get(meal.id.toLowerCase()) : undefined;
    const mealOperator = "operator" in meal || !oldMeal ? operatorIn(meal) : operatorIn(oldMeal);
    for (const option of Array.isArray(meal.options) ? meal.options.map(record) : []) {
      const old = typeof option.id === "string" ? before.get(option.id.toLowerCase()) : undefined;
      const oldItem = typeof old?.option.menu_item_id === "string" ? old.option.menu_item_id.toLowerCase() : null;
      // Left out on an existing option keeps the binding (§ 12.9).
      const next = option.menu_item_id === undefined ? (old ? oldItem : null) : typeof option.menu_item_id === "string" ? option.menu_item_id.toLowerCase() : null;
      if (next !== null) bound += 1;
      if (!old) continue;
      const bindingChanged = next !== oldItem;
      if (bindingChanged) changed += 1;
      const ownBefore = operatorIn(old.option);
      const ownAfter = "operator" in option ? operatorIn(option) : ownBefore;
      const operatorChanged = !sameOperator(effectiveOperator(ownBefore, operatorIn(old.meal)), effectiveOperator(ownAfter, mealOperator));
      const released = old.option.allergen_state === "released" || old.option.allergen_state === "outdated";
      if (released && (bindingChanged || operatorChanged)) {
        const release = record(old.option.release ?? null);
        reset.push({
          name: typeof old.option.name === "string" ? old.option.name : "",
          menu_item: typeof old.option.menu_item_name === "string" ? old.option.menu_item_name : null,
          allergens: Array.isArray(release.allergens) ? release.allergens.map(record).map((item) => String(item.type ?? "")).filter(Boolean) : [],
          state_after: next === null ? "not_linked" : "not_released",
          cause: bindingChanged ? "binding" : "operator",
        });
      }
    }
  }
  const named = reset.map(record).map((item) => `${shorten(String(item.name), 60)}${item.menu_item ? ` (${shorten(String(item.menu_item), 60)})` : ""} → ${STATE_AFTER[String(item.state_after)]}`);
  const head = `Die Mahlzeiten werden vollständig ersetzt. ${bound} Auswahlen sind an ein Gericht der Speisekarte gebunden; bei ${changed} ändert sich die Bindung. ${reset.length} Freigaben der Allergene werden zurückgesetzt`;
  const tail = " (neue Bindung oder anderer Anbieter; Gäste sehen dort keine Allergene, bis die Festleitung neu freigibt).";
  let list = named.length > 0 ? `: ${named.join("; ")}` : "";
  if (head.length + list.length + tail.length > SUMMARY_MAX) list = `: ${shorten(named.join("; "), Math.max(20, SUMMARY_MAX - head.length - tail.length - 2))}`;
  return {
    effects: [{ type: "meal_bindings", bound, changed, releases_reset: reset.length, ...(reset.length > 0 ? { options: reset } : {}) }],
    sentence: `${head}${list}${tail}`.slice(0, SUMMARY_MAX),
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

/**
 * What a write on the free event page does in public (event-seite-geruest v1 § 2.2, § 4, v1.1
 * § 3.2): mode scaffold shows the skeleton instead of the studio as soon as the event is public.
 */
const PHASE_WORDS: Readonly<Record<string, string>> = { PRE_EVENT: "vor dem Fest", LIVE: "an den Festtagen", POST_EVENT: "nach dem Fest" };

function scaffoldPreview(operation: string, input: JsonObject): { effects: JsonValue[]; safe_summary: string } {
  // v4 § 6 E8, § 5 (stage 3): the menu template and the design theme of the club storage.
  if (operation === "menu_template_set") {
    return {
      effects: [{ type: "menu_template", file_id: typeof input.file_id === "string" ? input.file_id : null }],
      safe_summary: "Die Kartenvorlage aus der Vereinsablage wird geprüft und als Kopie für alle Speisekarten-Slots dieses Events übernommen; eine bisherige Kopie wird ersetzt. Preise, Allergene, Zusatzstoffe und Kartenhinweis setzt Comvenio aus den Daten der Karten ein. Ändert sich die Datei später, gilt die Kopie weiter, bis du sie erneut übernimmst.",
    };
  }
  if (operation === "menu_template_delete") {
    return {
      effects: [{ type: "menu_template", removed: true }],
      safe_summary: "Die Kartenvorlage des Events wird entfernt: Die Speisekarten-Slots zeigen wieder das Plattform-Aussehen. Die Datei bleibt in der Vereinsablage.",
    };
  }
  if (operation === "theme_take_over") {
    return {
      effects: [{ type: "design_theme", file_id: typeof input.file_id === "string" ? input.file_id : null }],
      safe_summary: "Das Design-Thema aus der Vereinsablage (Farben, Schriften, Event-CSS) wird geprüft und als Kopie für die öffentliche Eventseite übernommen; eine bisherige Kopie wird ersetzt. Ändert sich die Datei später, gilt die Kopie weiter, bis du das Thema erneut übernimmst.",
    };
  }
  const slots = Array.isArray(input.slots) ? input.slots.length : Object.keys(record(input.slots ?? null)).length;
  // event-seite-geruest v3 § 5: a write on one phase names it; the general page stays.
  const phase = typeof input.phase === "string" && PHASE_WORDS[input.phase] ? input.phase : null;
  if (phase && operation === "set") {
    return {
      effects: [{ type: "page_scaffold", phase, slots, create: input.create === true }],
      safe_summary: `Das Gerüst der Phase ${phase} (${PHASE_WORDS[phase]}) wird ${input.create === true ? "angelegt" : "ersetzt"} (${slots} Slots). Es ist die öffentliche Seite in dieser Phase, solange die Seite auf scaffold steht und das Event öffentlich ist; es übernimmt nichts vom allgemeinen Gerüst. Personendaten gehören in die freigabegesteuerten Abschnitte, nicht als fester Text ins Gerüst.`,
    };
  }
  if (phase && operation === "delete") {
    return {
      effects: [{ type: "page_scaffold", phase, previews_revoked: "phase" }],
      safe_summary: `Das Gerüst der Phase ${phase} (${PHASE_WORDS[phase]}) wird gelöscht, ebenso die Vorschauen dieser Phase. In dieser Phase zeigt die Seite dann das allgemeine Gerüst; die allgemeine Seite und die übrigen Vorschauen bleiben.`,
    };
  }
  if (operation === "set") {
    const toScaffold = input.mode === "scaffold";
    return {
      effects: [{ type: "page_scaffold", mode: toScaffold ? "scaffold" : "studio", slots, create: input.create === true }],
      safe_summary: toScaffold
        ? `Das Gerüst der Eventseite wird ${input.create === true ? "angelegt" : "ersetzt"} (${slots} Slots) und ist sofort die öffentliche Seite, sobald das Event öffentlich ist. Personendaten gehören in die freigabegesteuerten Abschnitte, nicht als fester Text ins Gerüst.`
        : `Das Gerüst der Eventseite wird ${input.create === true ? "angelegt" : "ersetzt"} (${slots} Slots) im Modus studio: Die öffentliche Seite zeigt danach das Design-Studio, auch wenn sie bisher das Gerüst zeigte. Das Gerüst erscheint erst mit mode scaffold.`,
    };
  }
  if (operation === "mode") {
    return input.mode === "scaffold"
      ? { effects: [{ type: "page_scaffold", mode: "scaffold" }], safe_summary: "Die Eventseite zeigt das gespeicherte Gerüst statt des Design-Studios, sobald das Event öffentlich ist. Der Dienst prüft es vorher erneut gegen die aktuellen Regeln." }
      : { effects: [{ type: "page_scaffold", mode: "studio" }], safe_summary: "Die Eventseite zeigt wieder das Design-Studio. Das Gerüst bleibt gespeichert." };
  }
  return {
    effects: [{ type: "page_scaffold", mode: "studio", previews_revoked: true }],
    safe_summary: "Das Gerüst wird gelöscht: Die Eventseite zeigt wieder das Design-Studio, alle Vorschaulinks werden sofort ungültig.",
  };
}

const FESTIVAL_TEMPLATE = "cai.event.31.festival_kinds_profile_template_apply";
const TEMPLATE_PARTS = [
  ["create_days", "days", "Festtage"],
  ["create_areas", "areas", "Bereiche"],
  ["create_program", "program", "Programmpunkte"],
  ["create_checklist", "checklist", "Aufgaben"],
] as const;

/** "A", "A und B", "A, B und C". */
function germanList(words: readonly string[]): string {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} und ${words.at(-1)}`;
}

/**
 * template_apply creates festival days, areas, program items and tasks (checklist), each only if
 * its switch is on (default on) and the row does not exist yet. How many is known only after the
 * service ran, so the preview names what it creates and leaves the count open (affected_known
 * false), instead of the generic "creates 0, updates 1" (event-service #247, simulation
 * fest-planer-worker 2026-12-11). With every switch off nothing is created: the exact count 0.
 */
function templateApplyPreview(input: JsonObject): { effects: JsonValue[]; safe_summary: string; impact_summary?: string; affected_known?: false; affected_count?: number } {
  const on = TEMPLATE_PARTS.filter(([flag]) => input[flag] !== false);
  const kind = typeof input.kind === "string" && input.kind !== "" ? ` (${input.kind})` : "";
  const effects: JsonValue[] = [{ type: "template_apply", parts: on.map(([, part]) => part) }];
  if (on.length === 0) {
    return { effects, affected_count: 0, safe_summary: `Die Festvorlage${kind} wird angewendet und legt nichts an: alle Schalter (create_days, create_areas, create_program, create_checklist) sind aus.` };
  }
  const list = germanList(on.map(([, , word]) => word));
  return {
    effects,
    affected_known: false,
    impact_summary: `Legt ${list} an, soweit sie noch fehlen. Anzahl erst nach Ausführung bekannt.`,
    safe_summary: `Die Festvorlage${kind} wird auf das Fest angewendet und legt ${list} an, soweit sie noch fehlen; Vorhandenes wird übersprungen. Wie viele es werden, steht erst nach der Ausführung fest: Die Antwort nennt die angelegten Kennungen und je übersprungenem Eintrag den Grund (etwa EXISTS oder OUTSIDE_FESTIVAL für einen Tag außerhalb des Fests).`,
  };
}

const GUEST_CLUBS = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond";
/** The event-service's sentence for clubs that are neither friends nor in one community. */
export const CLUBS_NOT_CONNECTED = "Vereine müssen in derselben Gemeinschaft oder befreundet sein";

/**
 * A Comvenio club is invited only as a friend or in the same community (event-service
 * create_guest_club, 403). The preview asks the club-service the same question before anything
 * is confirmed, instead of the confirmation failing with a bare refusal (test festival 2026-12-10).
 * The service checks again on the write.
 */
async function invitableClub(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<void> {
  const invited = record(input.guest_club ?? null).invited_club_id;
  if (typeof invited !== "string" || typeof input.club_id !== "string") return;
  const check = record(await client.request<JsonValue>({
    method: "GET", service: "club", path: "/friendships/check", context,
    query: { club_id_a: input.club_id, club_id_b: invited },
  }));
  if (check.can_interact !== true) {
    throw createConnectorError({
      code: "PERMISSION_DENIED", message: "Der eingeladene Verein ist weder befreundet noch in derselben Gemeinschaft.",
      request_id: context.request_id, retryable: false, detail: CLUBS_NOT_CONNECTED,
    });
  }
}

/** guest-clubs v6 § 6.7: the version each confirmed operation of § 11 needs before it writes. */
const GUEST_V6_CAPABILITY: Readonly<Record<string, readonly [GuestCapabilityKey, string]>> = {
  lock_code: ["guest_clubs", "v6"],
  revoke_view_codes: ["guest_clubs", "v6"],
  link_request_decide: ["guest_clubs", "v6"],
  guest_program_set: ["public_sections", "v4"],
  guest_surroundings_set: ["lageplan", "v5"],
  guest_surroundings_delete: ["lageplan", "v5"],
};

/** The sentence of the confirmation for the operations of guest-clubs v6 § 11, public-sections v4 § 4, lageplan-3d v5 § 5. */
function guestV6Preview(operation: string, input: JsonObject): { effect: JsonValue; safe_summary: string } | null {
  const count = (value: JsonValue | undefined) => (Array.isArray(value) ? value.length : 0);
  switch (operation) {
    case "lock_code": {
      const views = input.include_view_codes !== false;
      return {
        effect: { type: "guest_club_code_locked", operation },
        safe_summary: `Der Code des Gastvereins wird gesperrt: Er kann danach nur noch Freigaben beenden; ein wartender Code verfällt, offene Verbindungsanfragen enden. ${views ? "Ansehen-Codes werden ebenfalls gesperrt." : "Ansehen-Codes bleiben bestehen."} Einladung, Antwort, Bestellungen, Tische und Festzug bleiben. Einen neuen Code gibt es nur durch erneutes Senden der Mail oder einen Brief im Planer.`,
      };
    }
    case "revoke_view_codes":
      return { effect: { type: "guest_club_view_codes_revoked", operation }, safe_summary: "Alle Ansehen-Codes dieses Gastvereins werden gesperrt. Der Code des Vereins selbst bleibt gültig." };
    case "link_request_decide":
      return input.decision === "approve"
        ? { effect: { type: "guest_club_link_approved", operation }, safe_summary: "Die Verbindungsanfrage wird bestätigt. Die Einladung ändert sich erst, wenn der Gastverein die Verbindung mit seinem Code abschließt: Dann gehört sie zu seinem Comvenio-Verein, sein Code kann nur noch Freigaben beenden und seine Ansehen-Codes enden." }
        : { effect: { type: "guest_club_link_rejected", operation }, safe_summary: "Die Verbindungsanfrage wird abgelehnt. Die Einladung bleibt, wie sie ist." };
    case "guest_program_set":
      return {
        effect: { type: "guest_program", operation },
        safe_summary: `Das Programm für Gastvereine wird vollständig ersetzt (${count(input.notes)} Hinweise, ${count(input.items)} Programmpunkte; nicht genannte Einträge entfallen). Nicht öffentlich: Es sehen nur die gewählten Gastvereine auf ihrer Vereinsseite und wer einen Ansehen-Code des Vereins hat. Keine Namen von Personen.`,
      };
    case "guest_surroundings_set":
      return {
        effect: { type: "plan_guest_surroundings", operation, public: false },
        safe_summary: `Die Gast-Umgebung des Plans wird vollständig ersetzt (${count(input.places)} Orte, ${count(input.ways)} Wege). Nicht öffentlich: Sie erscheint nur auf den Vereinsseiten zugesagter Gastvereine, nie auf der Festseite. Keine Vereins- oder Personennamen. Mit dem Senden bestätigst du: ${GUEST_SURROUNDINGS_RIGHTS_SENTENCE}`,
      };
    case "guest_surroundings_delete":
      return { effect: { type: "plan_guest_surroundings", operation, removed: true }, safe_summary: "Die Gast-Umgebung des Plans wird entfernt: Gast-Orte und Gast-Wege verschwinden von den Vereinsseiten der Gastvereine. Die öffentliche Umgebung bleibt unverändert." };
    default:
      return null;
  }
}

const seatsText = (count: number) => count === 1 ? "1 Platz" : `${count} Plätze`;
/** The numbers of a guest club in words: what the host keeps free and what it enters as persons (guest-clubs v6.1 § 1). */
function guestNumbers(values: JsonObject): string {
  const seats = values.reserved_seats;
  const persons = values.attendee_count;
  return [
    typeof seats === "number" ? ` Für den Verein ${seats === 1 ? "wird" : "werden"} ${seatsText(seats)} freigehalten; das sieht nur die Festleitung.` : "",
    seats === null ? " Für den Verein werden keine eigenen Plätze mehr freigehalten; es zählt die Personenzahl." : "",
    typeof persons === "number" ? ` Als Personenzahl ${persons === 1 ? "wird 1 Person" : `werden ${persons} Personen`} eingetragen.` : "",
  ].join("");
}
const SAME_NAME_SENTENCE = " Gibt es schon einen Verein mit dem gleichen Namen auf der Liste, gilt er als ein anderer Verein.";
/**
 * The confirmation of enter, of an invitation with a new field and of a public naming (guest-clubs v6.1 § 4, § 7).
 * No name and no contact is repeated; an invitation without a new field keeps its sentence.
 */
function guestByHandPreview(operation: string, input: JsonObject): { effect: JsonValue; safe_summary: string } | null {
  if (!namesByHandFields(operation, input)) return null;
  const values = record((operation === "update" ? input.changes : input.guest_club) ?? null);
  const sameName = values.allow_same_name === true ? SAME_NAME_SENTENCE : "";
  const reserved: JsonObject = values.reserved_seats === undefined ? {} : { reserved_seats: values.reserved_seats };
  if (operation === "enter") {
    const slot = typeof values.flag_slot === "number" && values.flag_slot > 0 ? ` Er bekommt den Fahnenplatz ${values.flag_slot}.` : "";
    return {
      effect: { type: "guest_club_entered", mail: false, ...reserved, ...(typeof values.attendee_count === "number" ? { attendee_count: values.attendee_count } : {}) },
      safe_summary: `Der Verein wird von Hand eingetragen und steht danach als zugesagt auf der Gästeliste. Es wird nichts verschickt: keine E-Mail, keine Mitteilung, kein Code.${guestNumbers(values)}${slot} Öffentlich genannt wird der Verein dadurch nicht.${sameName}`,
    };
  }
  if (operation === "invite") {
    const way = values.delivery === "letter" ? "letter" : values.external_email !== undefined ? "mail" : values.invited_club_id !== undefined ? "comvenio" : "invitation";
    const sentence = {
      letter: "Der Verein wird für eine Einladung per Brief angelegt. Es geht keine E-Mail hinaus, und hier wird kein Code ausgegeben: Den Brief mit Code erstellst du danach im Planer.",
      mail: "Der Verein wird eingeladen und bekommt eine E-Mail mit Rückmeldelink.",
      comvenio: "Der Comvenio-Verein wird eingeladen und sieht die Einladung in Comvenio.",
      invitation: "Eine bestehende Einladung dieses Fests wird als Gastverein übernommen.",
    }[way];
    return { effect: { type: "guest_club_invited", way, ...reserved }, safe_summary: `${sentence}${guestNumbers(values)}${sameName}` };
  }
  const places = [values.table_public === true ? "auf dem öffentlichen Sitzplan" : "", values.public_consent === true ? "auf der öffentlichen Festseite" : ""].filter(Boolean).join(" und ");
  if (places === "") return null;
  return {
    effect: { type: "guest_club_named", table_public: values.table_public === true, public_consent: values.public_consent === true, ...reserved },
    safe_summary: `Der Name des Vereins erscheint danach ${places}, längstens bis 90 Tage nach dem Fest. Mit dem Senden bestätigst du: Der Verein ist damit einverstanden. Du kannst die Nennung jederzeit wieder ausschalten.${guestNumbers(values)}${sameName}`,
  };
}

/** The club's festival requests (event-anfrage v1 § 3.3): confirmed are take_over and delete. */
const FESTIVAL_REQUESTS = "cai.event.39.festival_requests";

/**
 * The request named by take_over or delete, read from the list of the page "Festanfragen" (§ 3.3)
 * under the person's rights: the preview names fest and purpose, never who wrote or what (§ 6).
 * take_over looks only among sponsor requests (§ 4.4). Not readable, foreign, due or gone: refused
 * before anything is written.
 */
async function festivalRequestPreview(
  operation: K8OperationDefinition,
  input: JsonObject,
  context: RequestContext,
  client: ComvenioApiClient,
): Promise<{ subject: string; summary: string; effects: JsonValue[]; safe_summary: string }> {
  const takeOver = operation.operation === "take_over";
  const rows = await client.request<JsonValue>({
    method: "GET", service: "club", context,
    path: `/clubs/${encodeURIComponent(String(input.club_id))}/event-anfragen`,
    query: { status: "alle", ...(takeOver ? { zweck: "sponsor" } : {}) },
  });
  const wanted = typeof input.anfrage_id === "string" ? input.anfrage_id.toLowerCase() : "";
  const row = (Array.isArray(rows) ? rows.map(record) : [])
    .find((item) => typeof item.id === "string" && item.id.toLowerCase() === wanted && (!takeOver || item.zweck === "sponsor"));
  if (!row) {
    throw createConnectorError({
      code: "NOT_FOUND", message: "Diese Festanfrage gibt es nicht oder du darfst sie nicht bearbeiten.",
      request_id: context.request_id, retryable: false, detail: "festival_request_not_found",
    });
  }
  const kind = row.zweck === "sponsor" ? "Sponsoranfrage" : "Kontaktanfrage";
  const fest = typeof row.fest_titel === "string" && row.fest_titel !== "" ? ` zu „${row.fest_titel}“` : "";
  const finalDelete = input.endgueltig === true;
  const safeSummary = takeOver
    ? "Die Sponsoranfrage wird in die Sponsorenverwaltung übernommen: Firma, Ansprechperson, E-Mail und Telefon werden als Sponsor in der gewählten Abteilung angelegt. Die Anfrage verliert danach ihren Inhalt, auch die Nachricht, und wird nach 7 Tagen gelöscht. Die Übernahme ist keine Werbeeinwilligung und löst keine Werbung aus."
    : finalDelete
      ? "Die Festanfrage wird sofort endgültig gelöscht, mit allen Angaben der anfragenden Person."
      : "Die Festanfrage wird gelöscht: Sie ist sofort für niemanden im Verein mehr sichtbar und wird spätestens nach 30 Tagen endgültig gelöscht.";
  return {
    subject: `${kind}${fest}`.slice(0, 500),
    summary: `festival-requests: ${operation.operation} erfordert eine zweite, unveränderte Bestätigung.`,
    effects: [
      { type: "risk", risk_class: operation.risk_class },
      { type: "external_effect", external_effect: operation.external_effect },
      { type: "backend_recheck", enabled: true },
      { type: "current_state", value: { zweck: row.zweck ?? null, status: row.status ?? null, loeschen_faellig_at: row.loeschen_faellig_at ?? null } },
      { type: "destructive_change", recoverable: false },
      ...(takeOver ? [{ type: "festival_request_taken_over", advertising_consent: false }] : [{ type: "festival_request_deleted", final: finalDelete }]),
    ],
    safe_summary: safeSummary,
  };
}

export async function buildEventPreview(
  definition: K8ActionDefinition,
  operation: K8OperationDefinition,
  inputValue: JsonValue,
  context: RequestContext,
  client: ComvenioApiClient,
  idempotencyKey?: string | null,
): Promise<{ subject: string; summary: string; effects: JsonValue[]; safe_summary?: string; affected_count?: number; affected_known?: false; impact_summary?: string; bound?: JsonObject }> {
  const input = record(inputValue);
  // festival-announcement v1.1 § 2.6, § 8: the event-service's own preview, bound to the confirmation.
  if (definition.action_id === ANNOUNCE) return announcePreview(operation, input, context, client, idempotencyKey);
  // event-kurzadresse v1 § 4.3 Nr. 4: set shows what a messenger will show; the release of a name uses the default.
  if (definition.action_id === PUBLIC_ADDRESS && operation.operation === "set") return publicAddressPreview(operation, input, context, client);
  // publication v1 § 7.6, v2 § 8.1: the dialog before confirming; confirm binds the read version, withdraw the read state.
  if (STUDIO_PUBLICATION_CONFIRMED.has(definition.action_id)) return studioPublicationPreview(definition.action_id, operation, input, context, client);
  if (definition.action_id === FESTIVAL_REQUESTS) return festivalRequestPreview(operation, input, context, client);
  const mealReport = definition.action_id === "cai.event.32.meal_get_set_orders_summary_export_order" && operation.operation === "order";
  const report = mealReport ? await mealReportPreview(input, context, client) : null;
  const current = report ? { subject: report.subject, current_state: null } : await eventSubject(input, context, client, FESTIVAL_PLANNER.has(definition.action_id) || definition.action_id === AREA_MERGE ? "festival" : OWN_CLUB_EVENT.has(definition.action_id) || definition.action_id === LIVE_PAUSE || definition.action_id === FESTIVAL_SETUP_SET ? "event" : false);
  const effects: JsonValue[] = [
    { type: "risk", risk_class: operation.risk_class },
    { type: "external_effect", external_effect: operation.external_effect },
    { type: "backend_recheck", enabled: true },
  ];
  if (current.current_state) effects.push({ type: "current_state", value: current.current_state });
  if (definition.action_id === GUEST_CLUBS && operation.operation === "invite") await invitableClub(input, context, client);
  // guest-clubs v6 § 6.7: a write stops at an older service before it is confirmed (the handler checks again).
  const needed = definition.action_id !== GUEST_CLUBS ? undefined
    : namesByHandFields(operation.operation, input) ? ["guest_clubs", GUEST_CLUBS_BY_HAND] as const : GUEST_V6_CAPABILITY[operation.operation];
  if (needed) await requireGuestCapability(String(input.event_id), needed[0], needed[1], client, context);
  if (definition.action_id === "cai.event.30.parade_get_set_export" && operation.operation === "set" && namesAssembly(input)) {
    await requireGuestCapability(await festivalRootId(String(input.event_id), client, context), "public_sections", "v4", client, context);
  }
  if (definition.action_id === "cai.event.32.meal_get_set_orders_summary_export_order" && operation.operation === "set" && namesMealService(input)) {
    await requireGuestCapability(String(input.event_id), "catering", "v4.2", client, context);
  }
  // guest-clubs v6.1 § 4.4: without the club's agreement the service refuses; said before anything is confirmed, with its reason.
  if (definition.action_id === GUEST_CLUBS && operation.operation === "update") {
    const changes = record(input.changes ?? null);
    if ((changes.table_public === true || changes.public_consent === true) && changes.club_agreed !== true) {
      throw createConnectorError({ code: "VALIDATION_FAILED", message: "Bitte bestätigen, dass der Verein einverstanden ist.", request_id: context.request_id, retryable: false, detail: "club_agreement_missing" });
    }
  }
  if (definition.action_id === "cai.event.33.own_group_get_set" && operation.operation === "set" && namesReservedSeats(input)) {
    await requireGuestCapability(String(input.event_id), "guest_clubs", GUEST_CLUBS_BY_HAND, client, context);
  }
  if (operation.operation === "publish") {
    effects.push({ type: "state_transition", from: record(current.current_state ?? {}).status ?? null, to: "confirmed" });
    if (input.make_public === true) effects.push({ type: "visibility_transition", to: "public" });
  }
  if (/delete|remove|clear|reset|unassign|unlink|release_former/u.test(operation.operation)) {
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
  let affectedKnown: false | undefined;
  let impactSummary: string | undefined;
  let bound: JsonObject | undefined;
  if (definition.action_id === AREA_MERGE && (operation.operation === "run" || operation.operation === "rollback")) {
    // festival-areas v1 § 7.1: the confirmation belongs to exactly this run (and for run its plan_hash).
    const merge = await areaMergePreview(operation.operation, input, client, context);
    effects.push(...merge.effects);
    safeSummary = merge.safe_summary;
  }
  if (definition.action_id === LIVE_PAUSE) {
    // A festival day follows its festival: the service refuses the brake there, so it is said before the confirmation.
    const own = record(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(String(input.event_id))}`, context }));
    if (typeof own.parent_event_id === "string" && own.parent_event_id !== "") {
      throw createConnectorError({ code: "VALIDATION_FAILED", message: "Die Notbremse gilt für das ganze Fest, nicht für einen Festtag.", request_id: context.request_id, retryable: false, detail: "live_pause_requires_festival" });
    }
    effects.push({ type: "live_pause", pausiert: input.pausiert === true });
    safeSummary = LIVE_PAUSE_RELEASE_SENTENCE;
  }
  if (definition.action_id === FESTIVAL_SETUP_SET && operation.operation === "eingerichtet") {
    effects.push({ type: "festival_setup", eingerichtet: input.eingerichtet === true });
    safeSummary = FESTIVAL_SETUP_RESET_SENTENCE;
  }
  if (definition.action_id === FESTIVAL_TEMPLATE && operation.operation === "template_apply") {
    const template = templateApplyPreview(input);
    effects.push(...template.effects);
    safeSummary = template.safe_summary;
    affectedCount = template.affected_count;
    affectedKnown = template.affected_known;
    impactSummary = template.impact_summary;
  }
  const meals = definition.action_id === "cai.event.32.meal_get_set_orders_summary_export_order";
  if (meals && operation.operation === "set" && Array.isArray(input.meals)) {
    const bindings = await bindingChanges(input, context, client);
    effects.push(...bindings.effects);
    safeSummary = bindings.sentence;
  }
  if (meals && operation.operation === "allergen_release") {
    const release = allergenReleasePreview(input, await optionName(input, context, client));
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
  if (definition.action_id === "cai.event.34.table_suggest_confirm" && operation.operation === "confirm") {
    const assignments = (Array.isArray(input.assignments) ? input.assignments : []).map(record);
    const tableCount = assignments.reduce((sum, item) => sum + (Array.isArray(item.table_ids) ? item.table_ids.length : 0), 0);
    // catering v4 § 3: tables vacated (moving a party) and freed (parties that need none) in the same confirmation.
    const vacated = Array.isArray(input.vacate_table_ids) ? input.vacate_table_ids.length : 0;
    const released = Array.isArray(input.release_table_ids) ? input.release_table_ids.length : 0;
    effects.push({ type: "tables_assigned", tables: tableCount, parties: assignments.length });
    if (vacated > 0) effects.push({ type: "tables_vacated", tables: vacated });
    if (released > 0) effects.push({ type: "tables_released", tables: released });
    affectedCount = tableCount + vacated + released;
    const extra = [
      vacated > 0 ? `${vacated} bisherige Tische werden geräumt (Umsetzen derselben Partei)` : "",
      released > 0 ? `${released} Tische abgesagter Parteien werden frei` : "",
    ].filter(Boolean).join("; ");
    safeSummary = `${tableCount} Tische werden ${assignments.length} Parteien zugewiesen${extra ? `; ${extra}` : ""}, alles oder nichts. Angeheftete Tische lehnt der Dienst ab. Auf dem öffentlichen Sitzplan erscheinen Gastvereine nur mit ihrer Freigabe, eigene Gruppen nur mit public_on_map, sonst „reserviert“.`;
  }
  // event-copy v1 § 2.1 Nr. 7, § 5.2: reset removes stored texts; the text of the next stage applies again.
  if ((definition.action_id === "cai.event.23.copy_set_reset" || definition.action_id === "cai.club.41.event_copy_defaults") && operation.operation === "reset") {
    const names = Array.isArray(input.keys) ? input.keys.length : 1;
    const club = definition.action_id === "cai.club.41.event_copy_defaults";
    effects.push({ type: "copy_reset", names, stage: club ? "verein" : "event" });
    affectedCount = names;
    safeSummary = club
      ? `${names} Texte der Vereinsstufe werden entfernt, für alle Veranstaltungen des Vereins; danach gilt der Text am Fest oder die Vorgabe von Comvenio.`
      : `${names} Texte werden an diesem Event entfernt; danach gilt der Text der Vereinsstufe oder die Vorgabe von Comvenio.`;
  }
  // catering v4 § 4.1: unlocking opens the accepted layout for changes again.
  if (definition.action_id === "cai.plan.15.layout" && operation.operation === "unlock") {
    effects.push({ type: "layout_unlocked", reason: typeof input.reason === "string" ? input.reason : "" });
    safeSummary = "Die Aufstellung wird entsperrt: Lage, Maße, Maßstab und freizuhaltende Flächen lassen sich wieder ändern. Das Sperren war ihre Abnahme; nach den Änderungen bitte erneut sperren. Der Grund wird mit Zeit und Person protokolliert. Maßgeblich bleibt der genehmigte Bestuhlungs- und Rettungswegeplan.";
  }
  // lageplan-3d v2 § 4.4, menu-sold-out-staff v1 § 5: "heute aus" shows on the festival page and in
  // the tent; one item per call, the other items of the card stay as they are.
  if (definition.action_id === "cai.event.28.menu_list_assign_unassign" && operation.operation === "sold_out") {
    const on = input.sold_out === true;
    const day = typeof input.day_event_id === "string";
    effects.push({ type: "sold_out_item", sold_out: on, ...(day ? { day: true } : {}) });
    safeSummary = on
      ? "Ein Artikel dieser Karte steht danach öffentlich als ausverkauft („heute aus“, durchgestrichen); die übrigen Artikel bleiben, wie sie sind."
      : "Ein Artikel dieser Karte ist danach wieder verfügbar (nicht mehr ausverkauft); die übrigen Artikel bleiben, wie sie sind.";
    // menu-sold-out-staff v1.1 § 3: a card of the festival is switched for the named day only.
    if (day) safeSummary += " Das gilt nur an diesem Festtag; die anderen Tage bleiben, wie sie sind.";
  }
  // festival-areas v1 § 4.2: the card rule of one area on one festival day; what a guest sees that day changes.
  if (definition.action_id === "cai.event.28.menu_list_assign_unassign" && operation.operation === "day_rule") {
    const mode = typeof input.mode === "string" ? input.mode : "";
    effects.push({ type: "day_menu_rule", mode });
    safeSummary = mode === "keine"
      ? "An diesem Festtag zeigt der Bereich danach keine Karte, öffentlich und im Planer; die Karten des Fests und der anderen Tage bleiben, wie sie sind."
      : mode === "eigene"
        ? "An diesem Festtag zeigt der Bereich danach nur die Karten, die diesem Festtag zugewiesen sind; die Karten des Fests und der anderen Tage bleiben, wie sie sind."
        : "An diesem Festtag zeigt der Bereich danach wieder die Karten des Fests; die anderen Tage bleiben, wie sie sind.";
  }
  if (definition.action_id === "cai.event.28.menu_list_assign_unassign" && operation.operation === "day_rule_reset") {
    effects.push({ type: "day_menu_rule", mode: "wie_fest" });
    safeSummary = "Die Kartenregel dieses Festtags wird zurückgesetzt: der Bereich zeigt an diesem Tag danach wieder die Karten des Fests; die anderen Tage bleiben, wie sie sind.";
  }
  if (definition.action_id === "cai.event.33.own_group_get_set" && Array.isArray(input.groups)) {
    const publicGroups = input.groups.map(record).filter((item) => item.public_on_map === true).length;
    effects.push({ type: "own_groups_public", public_groups: publicGroups });
    safeSummary = `Die eigenen Gruppen werden vollständig ersetzt. ${publicGroups} Gruppen zeigen ihren Namen auf dem öffentlichen Sitzplan; Gruppennamen bitte ohne Personennamen.`;
    // guest-clubs v6.1 § 1, § 2: the seats kept free, in words.
    const kept = input.groups.map(record).map((item) => item.reserved_seats).filter((seats): seats is number => typeof seats === "number");
    const cleared = input.groups.map(record).filter((item) => item.reserved_seats === null).length;
    if (kept.length > 0 || cleared > 0) {
      const sum = kept.reduce((total, seats) => total + seats, 0);
      effects.push({ type: "own_groups_reserved", groups: kept.length, reserved_seats: sum, cleared });
      if (kept.length > 0) safeSummary += ` Für ${kept.length === 1 ? "eine Gruppe" : `${kept.length} Gruppen`} werden ${seatsText(sum)} freigehalten; der Tischvorschlag rechnet damit.`;
      if (cleared > 0) safeSummary += ` Bei ${cleared === 1 ? "einer Gruppe" : `${cleared} Gruppen`} entfallen die freigehaltenen Plätze; es zählt wieder die Personenzahl.`;
    }
  }
  if (definition.action_id === "cai.plan.16.surroundings") {
    if (operation.operation === "set") {
      const body = record(input.surroundings ?? null);
      const places = Array.isArray(body.places) ? body.places.length : 0;
      const ways = Array.isArray(body.ways) ? body.ways.length : 0;
      effects.push({ type: "plan_surroundings", places, ways, public: true });
      safeSummary = `Die Umgebung des Plans wird vollständig ersetzt (${places} Orte, ${ways} Wege). Sie erscheint öffentlich auf der Festseite, sobald das Modell nutzbar ist. Mit dem Senden bestätigst du: ${SURROUNDINGS_RIGHTS_SENTENCE}`;
    } else {
      effects.push({ type: "plan_surroundings", removed: true });
      safeSummary = "Die Umgebung des Plans wird entfernt: Orte, Wege, Legende, Umgebungsbild und Flächen verschwinden beim nächsten Abruf der Festseite, auch der Festzugweg im Plan. Die Bilddateien bleiben in der Vereinsablage und sind weiter öffentlich, bis du sie löschst oder auf nicht öffentlich stellst.";
    }
  }
  if (definition.action_id === "cai.plan.17.surfaces" && operation.operation === "set") {
    const surfaces = Array.isArray(input.surfaces) ? input.surfaces.length : 0;
    effects.push({ type: "plan_sponsor_surfaces", surfaces, public: true });
    safeSummary = `Die Sponsorflächen des Plans werden vollständig ersetzt (${surfaces} belegt). Die Logos erscheinen mit ihrer Kennzeichnung im öffentlichen 3D-Plan der Festseite. Mit dem Senden bestätigst du: ${SURFACES_RIGHTS_SENTENCE}`;
  }
  if (definition.action_id === "cai.event.40.festival_roles" && operation.operation === "set") {
    const roles = Array.isArray(input.roles) ? input.roles.map(record) : [];
    const parade = roles.filter((role) => role.consent_parade === true).length;
    const plan = roles.filter((role) => role.consent_plan === true).length;
    effects.push({ type: "festival_roles", roles: roles.length, consent_parade: parade, consent_plan: plan });
    // festival-roles v1 § 6: a set that names a type stops at an older service before it is confirmed;
    // § 2.2: a changed name or member on a known row is a new person (the stored roles are read for it).
    if (namesRoleType(input.roles)) await readRoleTypes(String(input.event_id), client, context);
    const stored = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(String(input.event_id))}/festival-roles`, context });
    const changed = newPersons(input.roles, stored);
    if (changed > 0) effects.push({ type: "festival_roles_new_person", rows: changed });
    safeSummary = `Die Festrollen werden vollständig ersetzt (${roles.length} Rollen; nicht genannte Rollen entfallen). ${parade} Rollen sind für die öffentliche Aufstellung des Festzugs eingewilligt, ${plan} für den 3D-Lageplan. Die 3D-Datei kann heruntergeladen werden; Kopien können nach einem Widerruf nicht zurückgeholt werden. Jeder Zweck braucht seine eigene Zeit und Textfassung; ein Widerruf (Häkchen aus) wirkt beim nächsten Abruf. ${NO_RIGHTS_SENTENCE}${changed > 0 ? ` ${NEW_PERSON_SENTENCE}` : ""}`;
  }
  // festival-roles v1 § 3.1, § 10.2: the types show publicly; renaming takes effect at once, also for
  // consented persons (question 2): one confirmation, no further question.
  if (definition.action_id === "cai.event.42.festival_role_types" && operation.operation === "set") {
    await readRoleTypes(String(input.event_id), client, context);
    const types = Array.isArray(input.types) ? input.types.length : 0;
    effects.push({ type: "festival_role_types", types });
    safeSummary = `Die Festrollen-Arten des Fests werden vollständig ersetzt (${types} Arten). Nicht genannte Arten entfallen; hat eine davon noch Personen, lehnt Comvenio ab. Bezeichnung, Mehrzahl, Kurzzeichen und Kopfzeile erscheinen öffentlich, sobald eine Person der Art öffentlich ist, und gelten sofort, auch für Personen mit Einwilligung. ${LABEL_RULE_SENTENCE} ${NO_RIGHTS_SENTENCE}`;
  }
  if (definition.action_id === "cai.event.42.festival_role_types" && operation.operation === "templates_set") {
    const templates = Array.isArray(input.templates) ? input.templates.length : 0;
    effects.push({ type: "festival_role_templates", templates });
    safeSummary = `Die Festrollen-Vorlagen des Vereins werden vollständig ersetzt (${templates} Vorlagen). Vorlagen sind nur Vorschläge beim Anlegen: Eine Änderung wirkt auf kein bestehendes Fest. Vorlagen enthalten keine Personen und keine Namen.`;
  }
  if (definition.action_id === "cai.event.30.parade_get_set_export" && operation.operation === "set") {
    safeSummary = "Die Aufstellung des Festzugs wird vollständig ersetzt. Namen von Personen nur über Festrollen mit Einwilligung für den Festzug, nicht im Gruppennamen. Kennt der Festdienst Fahne und Personen noch nicht, werden sie nicht gesendet und die Antwort sagt das.";
    // public-sections v4 § 1.3, § 1.7: assembly time and place are never public; dropped ones only when confirmed.
    if (namesAssembly(input)) {
      const dropped = Array.isArray(input.confirm_drop_assembly_group_ids) ? input.confirm_drop_assembly_group_ids.length : 0;
      effects.push({ type: "parade_assembly", dropped_groups: dropped });
      safeSummary += ` Treffzeit und Aufstellort sind nicht öffentlich: Nur der eigene Gastverein sieht sie auf seiner Vereinsseite.${dropped > 0 ? ` Treffzeit und Aufstellort von ${dropped} weggelassenen Gruppen entfallen.` : ""}`;
    }
  }
  if (meals && operation.operation === "set" && namesMealService(input)) {
    const dropped = Array.isArray(input.confirm_drop_meal_ids) ? input.confirm_drop_meal_ids.length : 0;
    effects.push({ type: "meal_service", dropped_meals: dropped });
    const sentence = `Ausgabe, Ausgabeende und Hinweis sehen nur zugesagte Gastvereine auf ihrer Vereinsseite; der Hinweis nennt keine Preise.${dropped > 0 ? ` Ausgabe und Hinweis von ${dropped} weggelassenen Mahlzeiten entfallen.` : ""}`;
    safeSummary = `${sentence}${safeSummary ? ` ${safeSummary}` : ""}`.slice(0, SUMMARY_MAX);
  }
  if (definition.action_id === GUEST_CLUBS) {
    const own = guestByHandPreview(operation.operation, input) ?? guestV6Preview(operation.operation, input);
    if (own) {
      effects.push(own.effect);
      safeSummary = own.safe_summary;
    }
  }
  if (definition.action_id === "cai.plan.14.model") {
    if (operation.operation === "set") {
      const model = record(input.model ?? null);
      const points = Array.isArray(model.points) ? model.points.length : 0;
      effects.push({ type: "plan_model", points, public_files: true });
      safeSummary = `Der Lageplan bekommt ein 3D-Modell mit ${points} Punkten. Modell und Bilder sind öffentliche Dateien: Darin dürfen nur öffentliche Bereiche beschriftet oder klar erkennbar sein, keine Namen, Hausnummern oder erkennbaren Personen. Mit dem Senden bestätigst du, dass die Rechte an Modell, Bildern und Logos vorliegen; bezahlte Logos heißen in den Nennungen „Anzeige“. Öffentlich erscheinen nur Punkte öffentlicher Bereiche.`;
      if (Array.isArray(model.model_persons) && model.model_persons.length > 0) {
        safeSummary += " Namen von Festrollen im Modell lehnt der Dienst vorerst ab (persons_unavailable).";
      }
    } else {
      effects.push({ type: "plan_model", removed: true });
      safeSummary = "Das 3D-Modell wird vom Lageplan entfernt; die Seite zeigt wieder das Bild. Die Dateien bleiben in der Vereinsablage und sind weiter öffentlich, bis du sie löschst oder auf nicht öffentlich stellst.";
    }
  }
  if (definition.action_id === FEED) {
    if (operation.operation === "post") {
      const post = record(input.post ?? null);
      const image = typeof post.image_file_id === "string";
      effects.push({ type: "feed_post", image, as_club: post.as_club !== false });
      safeSummary = `Ein Beitrag${image ? " mit Bild" : ""} erscheint in den Momenten der öffentlichen Eventseite${post.as_club !== false ? " mit der Vereinszeile" : ""}, sobald der Dienst Text und Bild geprüft hat. Keine Namen oder erkennbaren Personen ohne deren Einverständnis.`;
    } else if (operation.operation === "edit") {
      // A fixed sentence: the new text is not repeated in the summary (run-report boundary).
      const changes = record(input.changes ?? null);
      const fields = ["title", "body"].filter((name) => typeof changes[name] === "string");
      effects.push({ type: "feed_post_edited", fields });
      safeSummary = "Der Beitrag in den Momenten der öffentlichen Eventseite wird geändert. Der neue Text wird erneut geprüft: Schlägt die Prüfung an, wird der Beitrag ausgeblendet; ist die Prüfung nicht erreichbar, wartet er auf Freigabe. Bearbeiten kann nur, wer den Beitrag geschrieben hat. Keine Namen oder erkennbaren Personen ohne deren Einverständnis.";
    } else {
      // approve, leinwand and report_decide (guest-feed v2.1 § 1): the moment, its facts in words, the stand it binds.
      const review = await feedReviewPreview(operation.operation, input, context, client);
      effects.push(...review.effects);
      safeSummary = review.safe_summary;
      bound = review.bound;
    }
  } else if (OWN_CLUB_EVENT.has(definition.action_id)) {
    const scaffold = scaffoldPreview(operation.operation, input);
    effects.push(...scaffold.effects);
    safeSummary = scaffold.safe_summary;
  }
  const rights = effects.map(record).find((item) => item.type === "greetings_not_public");
  if (rights) {
    safeSummary = `Das Festprofil wird ersetzt. Öffentlich nicht gezeigt werden ${String(rights.greetings_without_text_rights)} Grußworte (ohne Grundlage oder bestätigte Textrechte) und ${String(rights.photos_without_rights)} Fotos (ohne Einwilligung oder bestätigte Fotorechte).`;
  }
  // public-sections v3 § 2.6, § 3: start and end texts and the festival rules show publicly.
  if (operation.operation === "profile_set") {
    const profile = record(input.profile ?? null);
    const route = profile.parade_route !== null && typeof profile.parade_route === "object" && !Array.isArray(profile.parade_route) ? profile.parade_route : null;
    const rules = profile.festordnung !== null && typeof profile.festordnung === "object" && !Array.isArray(profile.festordnung) ? profile.festordnung : null;
    const sentences: string[] = [];
    if (route && (route.start_text !== undefined || route.end_text !== undefined)) {
      effects.push({ type: "parade_route_texts" });
      sentences.push("Start und Ziel des Festzugs stehen öffentlich: Straßen und öffentliche Orte, keine Privatadressen („bei Familie …“, Hausnummern).");
    }
    if (rules) {
      const count = Array.isArray(rules.rules) ? rules.rules.length : 0;
      effects.push({ type: "festordnung", status: String(rules.status ?? ""), rules: count });
      sentences.push(rules.status === "published"
        ? `Die Festordnung (${count} Gebote und Verbote) erscheint öffentlich im Abschnitt Fragen mit dem Geltungsbereich; keine Personen, keine Telefonnummern von Einzelpersonen. Sie ist keine Eintrittsbedingung.`
        : "Die Festordnung bleibt Entwurf und ist nicht öffentlich.");
    }
    if (sentences.length > 0) safeSummary = `${safeSummary ? `${safeSummary} ` : "Das Festprofil wird ersetzt. "}${sentences.join(" ")}`;
  }
  // The chronicle shows publicly on the festival page (homepage-datenanker v1.3 § 1.10): the rule on
  // persons is part of what the planner confirms.
  const chronik = operation.operation === "profile_set" ? record(input.profile ?? null).chronik : undefined;
  if (Array.isArray(chronik)) {
    effects.push({ type: "chronicle", entries: chronik.length });
    const sentence = chronik.length === 0
      ? "Die Chronik wird geleert."
      : `Die Chronik (${chronik.length} Einträge) erscheint öffentlich auf der Festseite. Sie ist für Ereignisse gedacht: keine Namen, Fotos oder sonstigen Angaben zu Personen ohne deren Einwilligung.`;
    safeSummary = safeSummary ? `${safeSummary} ${sentence}` : `Das Festprofil wird ersetzt. ${sentence}`;
  }
  if (operation.external_effect === "third_party") effects.push({ type: "third_party_effect", operation: operation.operation });
  return {
    subject: current.subject,
    summary: `${definition.source_action}: ${operation.operation} erfordert eine zweite, unveränderte Bestätigung.`,
    effects,
    ...(safeSummary ? { safe_summary: safeSummary } : {}),
    // The exact number of tables for the confirmation widget (domain-runtime affectedCount).
    ...(affectedCount !== undefined ? { affected_count: affectedCount } : {}),
    // template_apply: the count is known only after the write; the impact line says what is created.
    ...(affectedKnown === false ? { affected_known: false as const } : {}),
    ...(impactSummary ? { impact_summary: impactSummary } : {}),
    // What the confirmation must send as the person saw it (feed releases); the caller never sees it.
    ...(bound ? { bound } : {}),
  };
}
