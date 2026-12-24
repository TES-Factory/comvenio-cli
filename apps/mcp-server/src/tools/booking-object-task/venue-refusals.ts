import { availability, blocks, isVenueAction, layouts } from "./venues.ts";

// The refusals of the object-service for plans, blocks and free times (contract objekt-anlage v1 § 2.3, § 2.5, § 3.1,
// § 4.2) as German sentences, each only for its action. Built from the code and checked extras alone, never from a
// text of the service.

/** What a plan breaks, and at which element (its id in the caller's own input). */
const RULES: Readonly<Record<string, (at: string) => string>> = {
  no_place: () => "es fehlt eine Spielfläche",
  limit: () => "erlaubt sind höchstens 60 Spielflächen, 60 Orientierungspunkte und 64 KiB",
  location: () => "das Gebäude oder der Raum gehört nicht zum eigenen Verein, oder beide sind genannt",
  duplicate_id: (at) => `die Kennung von ${at} kommt mehrfach vor`,
  outside_canvas: (at) => `${at} liegt nicht ganz auf der Fläche von 1000 × 600`,
  duplicate_name: (at) => `der Name von ${at} kommt mehrfach vor`,
  object_twice: (at) => `das Buchungsobjekt von ${at} ist schon mit einer anderen Spielfläche verbunden`,
  outside_parent: (at) => `${at} liegt nicht ganz in seiner übergeordneten Spielfläche, oder diese liegt selbst in einer`,
  overlap: (at) => `${at} überschneidet sich mit einem anderen`,
  object_unknown: (at) => `das Buchungsobjekt von ${at} gibt es beim eigenen Verein nicht`,
};
type Extras = readonly (readonly [key: string, value: string])[];

function planRules(extras: Extras): string {
  const more = extras.find(([key]) => key === "more")?.[1];
  const broken = extras.filter(([key]) => key !== "more").map(([rule, id]) => Object.hasOwn(RULES, rule) ? RULES[rule]!(id ? `Element ${id}` : "einem Element")
    : `die Angabe ${rule}${id ? ` bei Element ${id}` : ""} passt nicht`);
  if (broken.length === 0) return "Der Anlagenplan wurde nicht gespeichert: Seine Angaben passen nicht.";
  return `Der Anlagenplan wurde nicht gespeichert: ${broken.join("; ")}${more ? `; dazu ${more} weitere Fehler` : ""}.`;
}

const LAYOUT: Readonly<Record<string, (extras: Extras) => string>> = {
  LAYOUT_INVALID: planRules,
  LAYOUT_NAME_TAKEN: () => "Einen Anlagenplan mit diesem Namen gibt es im Verein schon. Nimm einen anderen, etwa mit dem Ort.",
  LAYOUT_LIMIT: () => "Ein Verein hat höchstens 50 Anlagenpläne. Lösche einen, den du nicht mehr brauchst.",
  LAYOUT_VERSION_CONFLICT: (extras) => {
    const current = extras.find(([key]) => key === "current_version")?.[1];
    return `Der Anlagenplan hat inzwischen eine andere Fassung${current ? `, aktuell ist Fassung ${current}` : ""}. Lies ihn neu (show) und trage die Änderung dort ein.`;
  },
  LAYOUT_NOT_FOUND: () => "Diesen Anlagenplan gibt es beim eigenen Verein nicht. Die Anlagenpläne zeigt cai.object.10 (list).",
  FORBIDDEN: () => "Einen Anlagenplan sehen nur Mitglieder seines Vereins. Ändern darf ihn, wer in der Abteilung des Plans Objekte verwalten darf (manage_objects).",
};
const BLOCK: Readonly<Record<string, (extras: Extras) => string>> = {
  BLOCK_INVALID: () => "Das Ende der Sperre liegt nach ihrem Beginn; ohne Beginn (start_time) gilt sie ab sofort.",
  BLOCK_LIMIT: () => "Für dieses Buchungsobjekt gelten in dieser Zeit schon 10 Sperren. Hebe erst eine auf (lift).",
  BLOCK_LIFTED: () => "Diese Sperre ist schon aufgehoben.",
  BLOCK_NOT_FOUND: () => "Diese Sperre gibt es beim eigenen Verein nicht, oder sie ist schon aufgehoben oder vorbei. Die laufenden und kommenden Sperren zeigt cai.object.11 (list).",
  OBJECT_NOT_FOUND: () => "Dieses Buchungsobjekt gibt es beim eigenen Verein nicht. Die Objekte zeigt cai.object.01.list.",
  FORBIDDEN: () => "Sperren setzt und hebt auf, wer im Verein Buchungen bestätigen (confirm_object_bookings) oder in der Abteilung des Objekts Objekte verwalten darf (manage_objects).",
};
const AVAILABILITY: Readonly<Record<string, (extras: Extras) => string>> = {
  AVAILABILITY_INVALID: () => "Frage 1 bis 60 verschiedene Buchungsobjekte ab, dazu einen Zeitraum von höchstens 24 Stunden mit Zeitzone oder zur Suche zwei Uhrzeiten desselben Tages und 1 bis 28 Tage.",
};
const SENTENCES: Readonly<Record<string, Readonly<Record<string, (extras: Extras) => string>>>> = { [layouts]: LAYOUT, [blocks]: BLOCK, [availability]: AVAILABILITY };

/** "CODE", "CODE: text of the service" or "CODE (key: value, …)" as packages/comvenio-client writes it; null for anything else. */
export function venueRefusal(action: string | undefined, detail: string | undefined): string | null {
  if (action === undefined || detail === undefined || !isVenueAction(action)) return null;
  const match = /^([A-Z][A-Z0-9_]{2,63})(?:: .*| \(([a-z0-9_]{1,24}(?:: [A-Za-z0-9_-]{1,16})?(?:, [a-z0-9_]{1,24}(?:: [A-Za-z0-9_-]{1,16})?)*)\))?$/u.exec(detail);
  const sentences = SENTENCES[action]!;
  if (!match || !Object.hasOwn(sentences, match[1]!)) return null;
  return sentences[match[1]!]!((match[2]?.split(", ") ?? []).map((part) => part.split(": ") as unknown as [string, string]));
}
