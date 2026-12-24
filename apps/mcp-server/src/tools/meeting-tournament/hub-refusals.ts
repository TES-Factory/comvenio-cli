// The refusals of the tournament hub (contract turnier-hub-oberflaeche v2 § 3.12, turnier-ansicht v2 to v7) as German
// sentences, only for cai.turnier. A sentence is built from the code and checked extras alone, never from a text of
// the service. What stands here goes before the sentences of the first core (public-tool-error.ts); null: that one.

type Extras = Readonly<Record<string, string>>;
type Sentence = (x: Extras) => string | null;

const amount = (n: string | undefined, one: string, many: string) => `${n ?? "?"} ${n === "1" ? one : many}`;
/** The sentence of the refused field, or the general one. */
const field = (fields: Readonly<Record<string, string>>, general: string | null): Sentence => (x) =>
  x.t2_reason !== undefined && Object.hasOwn(fields, x.t2_reason) ? fields[x.t2_reason]! : general;
const GAME: Readonly<Record<string, string>> = {
  open: "offen", entered: "eingetragen", reported: "gemeldet", confirmed: "bestätigt", disputed: "strittig",
};
const PRESETS = "Diese Vorlage gibt es nicht. Die Vorlagen je Sportart zeigt cai.turnier.01.presets.";

const SENTENCES: Readonly<Record<string, Sentence>> = {
  // ── Lines of a series ──
  track_title_taken: () => "Eine Linie mit diesem Titel gibt es in der Serie schon.",
  track_invalid: field({
    title: "Der Titel einer Linie braucht 1 bis 195 Zeichen.",
    every_years: "Der Rhythmus (every_years) ist 1 bis 10 Jahre und steht immer zusammen mit dem Monat (month).",
    month: "Der Monat (month) ist 1 bis 12 und steht immer zusammen mit dem Rhythmus (every_years).",
    position: "Die Sortierung (position) ist eine ganze Zahl von 0 bis 999.",
    version: "Die aktuelle Fassung (version) der Linie fehlt; sie steht in list.",
  }, "Die Angaben zur Linie passen nicht."),
  track_in_use: (x) => `Zu dieser Linie gehören noch ${amount(x.editions, "Ausgabe", "Ausgaben")} und ${amount(x.history, "Nachtrag", "Nachträge")}. Löschen lässt sich nur eine Linie ohne beides.`,
  tracks_invalid: () => "Der Stichtag (suggest_until) ist ein Datum wie 2027-12-31.",
  track_conflict: () => "Nenne entweder eine bestehende Linie (track_id) oder eine neue (track), nicht beides.",
  track_edition_planned: () => "Zu dieser Linie gibt es schon eine geplante Ausgabe. Ändere diese, statt eine zweite anzulegen.",
  series_required: () => "Eine Linie gehört zu einer Serie. Sende series_id mit.",
  series_sport_mismatch: () => "Serie und Turnier müssen dieselbe Sportart haben.",
  copy_sport_mismatch: () => "Die Kopiervorlage gehört zu einer anderen Sportart als dieses Turnier.",
  // ── Earlier years ──
  history_invalid: field({
    year: "Das Jahr (year) liegt zwischen 1900 und dem Vorjahr.", title: "Der Titel eines Nachtrags braucht 1 bis 195 Zeichen.",
    track_id: "Diese Linie gibt es in der Serie nicht. Die Linien zeigt cai.turnier.19.tracks (list).",
    champion_label: "Die Siegerangabe (champion_label) hat höchstens 200 Zeichen.", story: "Die Erinnerung (story) hat höchstens 500 Zeichen.",
    informed: "Zu Sieger und Erinnerung gehört die Bestätigung, dass genannte Personen Bescheid wissen: informed: true.",
    version: "Die aktuelle Fassung (version) des Nachtrags fehlt; sie steht in history_list.",
  }, "Die Angaben zum Nachtrag passen nicht."),
  history_year_taken: (x) => `Für ${x.year ?? "dieses Jahr"} gibt es schon einen Nachtrag mit diesem Titel oder eine Ausgabe dieser Linie.`,
  // ── Playing areas ──
  place_invalid: field({
    count: "Nenne mindestens eine Spielfläche.", name: "Der Name einer Spielfläche braucht 1 bis 40 Zeichen.",
    kind: "Die Art der Spielfläche legt die Sportart fest: Tisch, Platz oder Feld.",
    parent_id: "Teilflächen gibt es nur bei Fußball und nur eine Ebene tief. Ein Feld mit Teilflächen lässt sich weder löschen noch selbst einem Feld zuordnen.",
    sort_order: "Die Reihenfolge muss alle Spielflächen des Turniers genau einmal nennen (place_ids).",
    block_reason: "Der Grund einer Sperre hat höchstens 200 Zeichen.", item_ids: "Mindestens eine der genannten Flächen gibt es im Hallenplan nicht.",
    court: "Diesen Platz gibt es im Turnier nicht. Die Spielflächen zeigt cai.turnier.20.places (list).",
    game_id: "Beim Watten verlegst du ein Spiel mit game_id oder alle offenen Spiele eines Tisches mit from_place_id.",
    match_id: "Bei Tennis und Fußball verlegst du ein Spiel mit match_id oder alle offenen Spiele eines Platzes mit from_place_id.",
    version: "Die aktuelle Fassung (version) der Spielfläche fehlt; sie steht in list.",
  }, "Die Angaben zur Spielfläche passen nicht."),
  place_limit: (x) => `Ein Turnier hat höchstens ${x.limit ?? "60"} Spielflächen.`,
  place_name_taken: () => "Eine Spielfläche mit diesem Namen gibt es im Turnier schon.",
  place_in_use: (x) => `Zu dieser Spielfläche ${x.games === "1" ? "gehört" : "gehören"} noch ${amount(x.games, "Spiel", "Spiele")}. Verlege offene Spiele mit move. Fand dort schon ein bestätigtes Spiel statt, bleibt sie; sperre sie dann mit block.`,
  place_blocked: () => "Diese Spielfläche ist gesperrt. Gib sie frei (unblock) oder nimm eine andere.",
  place_busy: (x) => ({
    started: "Auf dieser Spielfläche läuft schon ein Spiel.", round: "Auf dieser Spielfläche liegt in diesem Durchgang schon ein Spiel.",
    same_time: "Auf dieser Spielfläche liegt zur selben Zeit schon ein Spiel.",
  } as Record<string, string>)[x.reason ?? ""] ?? "Diese Spielfläche ist belegt.",
  not_enough_places: (x) => `Es fehlen freie Spielflächen: ${x.need ?? "?"} gebraucht${x.free ? `, ${x.free} frei` : ""}. Lege welche an oder gib gesperrte frei (cai.turnier.20.places).`,
  game_status_invalid: (x) => x.t2_status === "confirmed" ? "Das Spiel ist schon bestätigt und bleibt, wo es ist."
    : `Im Stand „${GAME[x.t2_status ?? ""] ?? "unbekannt"}“ geht das bei diesem Spiel nicht.`,
  layout_version_conflict: (x) => `Der Hallenplan hat eine andere Fassung${x.current_version ? `, aktuell ist Fassung ${x.current_version}` : ""}. Lies ihn neu und übernimm diesen Stand.`,
  layout_conflict: () => "Das Turnier ist schon mit einem anderen Hallenplan verbunden. Löse diesen zuerst (unlink_layout).",
  layout_unavailable: () => "Der Hallenplan lässt sich gerade nicht übernehmen: Er ist nicht lesbar oder enthält Objekte eines anderen Vereins. Es wurde nichts geändert.",
  hub_preview_too_long: () => "Die Vorschau kann nicht alles nennen. Teile die Änderung auf mehrere Aufträge auf.",
  // ── A 404 with the one reason of its operation (hub.ts) ──
  series_not_found: () => "Diese Serie gibt es beim eigenen Verein nicht. Die Serien zeigt cai.turnier.02.series (list).",
  tournament_not_found: () => "Dieses Turnier gibt es beim eigenen Verein nicht. Die Turniere zeigt cai.turnier.03.tournament (list).",
  track_not_found: () => "Diese Linie gibt es in der Serie nicht. Die Linien zeigt list.",
  history_not_found: () => "Diesen Nachtrag gibt es in der Serie nicht. Die Nachträge zeigt history_list.",
  place_not_found: () => "Diese Spielfläche gibt es im Turnier nicht. Die Spielflächen zeigt list.",
  layout_not_found: () => "Das Turnier oder den Hallenplan gibt es beim eigenen Verein nicht. Die Hallenpläne zeigt cai.object.10 (list).",
  move_not_found: () => "Das Turnier, das Spiel oder eine der Spielflächen gibt es nicht. Die Spielflächen zeigt list.",
  // ── Presets of the three sports ──
  preset_unknown: () => PRESETS,
};
/** The codes with a sentence, for the test that compares them with the service. */
export const HUB_REFUSAL_CODES: readonly string[] = Object.keys(SENTENCES);

const NUMBER = /^[0-9]{1,9}$/u, WORD = /^[a-z_]{1,40}$/u;
const EXTRA: Readonly<Record<string, RegExp>> = {
  editions: NUMBER, history: NUMBER, year: NUMBER, limit: NUMBER, games: NUMBER, need: NUMBER, free: NUMBER, current_version: NUMBER,
  t2_reason: WORD, t2_status: WORD, reason: WORD,
};

/** The sentence of a refusal as packages/comvenio-client writes it ("code (field: value, …)"); null for any other code. */
export function hubRefusal(detail: string): string | null {
  const match = /^([a-z][a-z0-9_]{2,63})(?: \((.*)\))?$/u.exec(detail);
  if (!match || !Object.hasOwn(SENTENCES, match[1]!)) return null;
  const extras: Record<string, string> = {};
  for (const part of match[2]?.split(", ") ?? []) {
    const at = part.indexOf(": ");
    const [key, value] = [part.slice(0, at), part.slice(at + 2)];
    // An extra this list does not know leaves the sentence as it is without it.
    if (at > 0 && Object.hasOwn(EXTRA, key) && EXTRA[key]!.test(value)) extras[key] = value;
  }
  return SENTENCES[match[1]!]!(extras);
}
