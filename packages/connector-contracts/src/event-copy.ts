// The directory of showable copy keys of an event page (contract event-copy v1 § 1, § 5). The file
// event-copy-keys.json is a byte-identical copy of the event-service's directory; a test checks its
// SHA-256. The connector checks a write against it before it sends anything (§ 5.2), the CLI and
// the connector render the refusals and the visibility notices from it in both languages.
import directory from "./event-copy-keys.json" with { type: "json" };

export type EventCopyPhase = "PRE_EVENT" | "LIVE" | "POST_EVENT";

/** One entry of the directory with the fields of § 1.2. */
export interface EventCopyEntry {
  schluessel: string;
  phasen: "frei" | "fest" | "ohne";
  herkunft: "standard" | "unerreichbar" | "systemvorgabe" | "planer";
  standard_leser: string[];
  standard_orte: string[];
  standard_phasen: string[];
  copy_slot: boolean;
  ebenen: string[];
  laenge: number;
  art: string;
  leer_erlaubt: boolean;
  ohne_text: string;
  platzhalter: string;
  bedingung: string;
  vorgabe: string[];
  pruefart: string;
  sprache: string;
}

const DIRECTORY = directory as unknown as { fassung: string; eintraege: EventCopyEntry[] };

/** The version of the directory (`event-copy/v1`). */
export const EVENT_COPY_VERSION: string = DIRECTORY.fassung;
/** The SHA-256 of the copy this CLI ships; the four parties of the contract name the same value. */
export const EVENT_COPY_KEYS_SHA256 = "247ae13cc421c5ea62a09098b745883baf964a9d01b9c2132f6ec6af606504bc";
export const EVENT_COPY_ENTRIES: readonly EventCopyEntry[] = Object.freeze(DIRECTORY.eintraege.map((entry) => Object.freeze(entry)));
export const EVENT_COPY_PHASES: readonly EventCopyPhase[] = Object.freeze(["PRE_EVENT", "LIVE", "POST_EVENT"] as const);

/** Stored form → its entry and the phase the form carries (null for `K`). */
type EventCopyForm = { entry: EventCopyEntry; phase: EventCopyPhase | null };
const FORMS: ReadonlyMap<string, EventCopyForm> = new Map<string, EventCopyForm>(
  EVENT_COPY_ENTRIES.flatMap((entry) => [
    [entry.schluessel, { entry, phase: null }] as [string, EventCopyForm],
    // `frei`: K and all three phase forms, because a copy slot reads in every phase (§ 1.2).
    ...(entry.phasen === "frei" ? EVENT_COPY_PHASES.map((phase): [string, EventCopyForm] => [`${entry.schluessel}.${phase}`, { entry, phase }]) : []),
  ]),
);

/** The entry and phase of a stored form, or null when the name is no form of the directory. */
export function eventCopyForm(key: string): { entry: EventCopyEntry; phase: EventCopyPhase | null } | null {
  return FORMS.get(key) ?? null;
}

const CONTROL_KEY = /^_section_order_(?:PRE_EVENT|LIVE|POST_EVENT)$|^_section_hidden_(?:PRE_EVENT|LIVE|POST_EVENT|ALL)$/u;
/** The control keys of § 1.3 (page layout of the planner); the CLI does not offer them. */
export function isEventCopyControlKey(key: string): boolean {
  return CONTROL_KEY.test(key);
}

/** § 2.1 Nr. 5: at most 10 names, in the order of the body; a name outside the pattern is `?`. */
export const EVENT_COPY_MAX_NAMED = 10;
const NAME = /^[A-Za-z0-9_.-]{1,100}$/u;
export function eventCopyNamedKeys(keys: readonly string[]): string[] {
  return keys.slice(0, EVENT_COPY_MAX_NAMED).map((key) => (NAME.test(key) ? key : "?"));
}
/** A name as a refusal may show it: a directory-like name or `?`. */
export function isEventCopyShownName(value: unknown): value is string {
  return typeof value === "string" && (value === "?" || NAME.test(value));
}

export const EVENT_COPY_VALUE_REASONS = Object.freeze(["leer", "zu_lang", "kein_text"] as const);
export type EventCopyValueReason = (typeof EVENT_COPY_VALUE_REASONS)[number];

// Python's str.strip() whitespace (the service decides "only blanks" with it, § 2.1 Nr. 2).
const BLANK = /^[\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/u;
const codePoints = (value: string) => [...value].length;

function valueReason(key: string, value: unknown): EventCopyValueReason | null {
  const form = FORMS.get(key)!;
  if (typeof value !== "string") return "kein_text";
  if (BLANK.test(value)) return form.entry.leer_erlaubt && form.phase === null ? null : "leer";
  return codePoints(value) > form.entry.laenge ? "zu_lang" : null;
}

/**
 * The refusal of a write before anything is sent (§ 5.2): keys first (every key that is no form of
 * the directory; control keys are not offered), then the first value reason in the order leer,
 * zu_lang, kein_text with all keys of that reason. Null when the body passes. `control` says whether
 * all (`alle`) or some (`teils`) of the refused keys are control keys of the planner.
 */
export type EventCopyRefusal =
  | { kind: "key"; keys: string[]; control: "alle" | "teils" | null }
  | { kind: "value"; reason: EventCopyValueReason; keys: string[] };

export function checkEventCopyValues(values: Readonly<Record<string, unknown>>): EventCopyRefusal | null {
  const names = Object.keys(values);
  const bad = names.filter((key) => !FORMS.has(key));
  if (bad.length > 0) {
    const control = bad.filter(isEventCopyControlKey).length;
    return { kind: "key", keys: eventCopyNamedKeys(bad), control: control === 0 ? null : control === bad.length ? "alle" : "teils" };
  }
  const reasons = names.map((key) => [key, valueReason(key, values[key])] as const);
  for (const reason of EVENT_COPY_VALUE_REASONS) {
    const keys = reasons.filter(([, found]) => found === reason).map(([key]) => key);
    if (keys.length > 0) return { kind: "value", reason, keys: eventCopyNamedKeys(keys) };
  }
  return null;
}

/**
 * The refusal in a 422 `detail` of the event-service or the club-service (§ 2.1 Nr. 5, § 3):
 * `copy_key_not_shown: k1, k2`, `copy_event_not_carrier: <id>`, `copy_value_invalid: <grund>: k1`.
 * A detail the client cut ("…" at its end) keeps only the names it shows whole. Null for any other text.
 */
export type EventCopyServiceRefusal =
  | { kind: "key"; keys: string[] }
  | { kind: "carrier"; event_id: string }
  | { kind: "value"; reason: EventCopyValueReason; keys: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
function namesOf(list: string): string[] {
  const cut = list.endsWith("...");
  const parts = (cut ? list.slice(0, -3) : list).split(", ");
  if (cut) parts.pop();
  return parts.filter(isEventCopyShownName).slice(0, EVENT_COPY_MAX_NAMED);
}
export function parseEventCopyServiceRefusal(detail: string): EventCopyServiceRefusal | null {
  if (detail.startsWith("copy_key_not_shown: ")) return { kind: "key", keys: namesOf(detail.slice("copy_key_not_shown: ".length)) };
  if (detail === "copy_key_not_shown") return { kind: "key", keys: [] };
  const carrier = /^copy_event_not_carrier: (\S+)$/u.exec(detail);
  if (carrier && UUID.test(carrier[1]!)) return { kind: "carrier", event_id: carrier[1]! };
  const value = /^copy_value_invalid: (leer|zu_lang|kein_text)(?:: (.*))?$/u.exec(detail);
  if (value) return { kind: "value", reason: value[1] as EventCopyValueReason, keys: value[2] === undefined ? [] : namesOf(value[2]) };
  return null;
}

/** The limits of the named keys (zu_lang), distinct and ascending; empty when none is known. */
export function eventCopyLimits(keys: readonly string[]): number[] {
  return [...new Set(keys.flatMap((key) => (FORMS.has(key) ? [FORMS.get(key)!.entry.laenge] : [])))].sort((a, b) => a - b);
}

/** One entry of `sichtbarkeit` (§ 2.1 Nr. 6, § 2.7) as the services send it. */
export interface EventCopyVisibility {
  schluessel?: unknown;
  sichtbar?: unknown;
  wo?: unknown;
  hinweis?: unknown;
}

const PHASE_WORDS: Readonly<Record<"de" | "en", Readonly<Record<string, string>>>> = {
  de: { PRE_EVENT: "PRE_EVENT (vor der Veranstaltung)", LIVE: "LIVE (während der Veranstaltung)", POST_EVENT: "POST_EVENT (nach der Veranstaltung)" },
  en: { PRE_EVENT: "PRE_EVENT (before the event)", LIVE: "LIVE (during the event)", POST_EVENT: "POST_EVENT (after the event)" },
};

/** The phase a form appears in (`andere_phase`): the phase of `K.<P>`, else the phases of its fixed reader. */
function phasesOf(key: string): string[] {
  const form = FORMS.get(key);
  if (!form) return [];
  return form.phase !== null ? [form.phase] : form.entry.standard_phasen.filter((phase) => (EVENT_COPY_PHASES as readonly string[]).includes(phase));
}

const PLACE = /^[a-z][a-z0-9_.-]{0,120}$/u;

/**
 * Why a stored form shows nowhere now, as a sentence part (§ 2.5, § 2.7, § 3): the hints of the
 * services; an unknown hint is "no matching place", never the service's word.
 */
export function eventCopyHiddenReason(hinweis: unknown, key: string, lang: "de" | "en"): string {
  const phases = phasesOf(key).map((phase) => PHASE_WORDS[lang][phase] ?? phase);
  const reasons: Readonly<Record<string, string>> = lang === "en"
    ? {
      kein_copy_slot: "the festival page has no copy slot for it; add a slot event.copy with this key to the skeleton",
      nur_copy_slot: "only a copy slot in the skeleton can show it",
      andere_phase: phases.length > 0 ? `appears only in phase ${phases.join(" or ")}` : "appears only in another phase",
      ausgeblendet: "hidden by an empty text",
      nicht_traeger: "the page reads the texts at the festival root",
      nicht_im_verzeichnis: "the key is not in the directory",
      kein_text: "the value is no text",
      leer: "an empty text is not allowed here",
      nur_festanfrage: "page layout of the club stage works only in the festival request",
    }
    : {
      kein_copy_slot: "die Festseite hat keinen Copy-Slot dafür; im Gerüst einen Slot event.copy mit diesem Schlüssel anlegen",
      nur_copy_slot: "nur ein Copy-Slot im Gerüst kann ihn zeigen",
      andere_phase: phases.length > 0 ? `erscheint erst in Phase ${phases.join(" oder ")}` : "erscheint erst in einer anderen Phase",
      ausgeblendet: "durch leeren Text ausgeblendet",
      nicht_traeger: "die Seite liest die Texte an der Festwurzel",
      nicht_im_verzeichnis: "der Schlüssel steht nicht im Verzeichnis",
      kein_text: "der Wert ist kein Text",
      leer: "ein leerer Text ist hier nicht erlaubt",
      nur_festanfrage: "Seitenaufbau der Vereinsstufe wirkt nur in der Festanfrage",
    };
  return typeof hinweis === "string" && Object.hasOwn(reasons, hinweis)
    ? reasons[hinweis]!
    : lang === "en" ? "no matching place" : "keine passende Stelle";
}

/**
 * The notice of one entry of `sichtbarkeit` (§ 5.2): a warning for a form that is saved but not
 * visible now (never an error), the information "hidden" for `""`, else the matching place.
 * Only keys of the body and place words pass; anything else is left out.
 */
export function eventCopyVisibilityNotice(row: EventCopyVisibility, lang: "de" | "en"): { art: "warnung" | "auskunft" | "stelle"; schluessel: string; text: string } | null {
  if (!isEventCopyShownName(row.schluessel) || row.schluessel === "?") return null;
  const key = row.schluessel;
  const wo = Array.isArray(row.wo) ? row.wo.filter((place): place is string => typeof place === "string" && PLACE.test(place)) : [];
  if (row.hinweis === "ausgeblendet") {
    return { art: "auskunft", schluessel: key, text: lang === "en" ? `Hidden: ${key} (empty text, the place shows nothing).` : `Ausgeblendet: ${key} (leerer Text, die Stelle zeigt nichts).` };
  }
  if (row.sichtbar === true) {
    const places = wo.length > 0 ? wo.join(", ") : lang === "en" ? "none named" : "keine genannt";
    return {
      art: "stelle",
      schluessel: key,
      text: lang === "en"
        ? `Matching place for ${key}: ${places} (whether the section itself shows is not checked).`
        : `Passende Stelle für ${key}: ${places} (ob der Abschnitt selbst sichtbar ist, wird nicht geprüft).`,
    };
  }
  const reason = eventCopyHiddenReason(row.hinweis, key, lang);
  return {
    art: "warnung",
    schluessel: key,
    text: lang === "en"
      ? `Saved, but not visible on this page at the moment: ${key} (${reason}).`
      : `Gespeichert, aber auf dieser Seite derzeit nicht sichtbar: ${key} (${reason}).`,
  };
}
