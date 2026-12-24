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
    track_id: "Diese Linie gibt es in der Serie nicht. Die Linien zeigt cai.turnier.11.tracks (list).",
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
    block_reason: "Der Grund einer Sperre hat höchstens 200 Zeichen.", item_ids: "Mindestens eine der genannten Flächen gibt es im Anlagenplan nicht.",
    court: "Diesen Platz gibt es im Turnier nicht. Die Spielflächen zeigt cai.turnier.12.places (list).",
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
  not_enough_places: (x) => `Es fehlen freie Spielflächen: ${x.need ?? "?"} gebraucht${x.free ? `, ${x.free} frei` : ""}. Lege welche an oder gib gesperrte frei (cai.turnier.12.places).`,
  game_status_invalid: (x) => x.t2_status === "confirmed" ? "Das Spiel ist schon bestätigt und bleibt, wo es ist."
    : `Im Stand „${GAME[x.t2_status ?? ""] ?? "unbekannt"}“ geht das bei diesem Spiel nicht.`,
  layout_version_conflict: (x) => `Der Anlagenplan hat eine andere Fassung${x.current_version ? `, aktuell ist Fassung ${x.current_version}` : ""}. Lies ihn neu und übernimm diesen Stand.`,
  layout_conflict: () => "Das Turnier ist schon mit einem anderen Anlagenplan verbunden. Löse diesen zuerst (unlink_layout).",
  layout_unavailable: () => "Der Anlagenplan lässt sich gerade nicht übernehmen: Er ist nicht lesbar oder enthält Objekte eines anderen Vereins. Es wurde nichts geändert.",
  hub_preview_too_long: () => "Die Vorschau kann nicht alles nennen. Teile die Änderung auf mehrere Aufträge auf.",
  // ── A 404 with the one reason of its operation (hub.ts) ──
  series_not_found: () => "Diese Serie gibt es beim eigenen Verein nicht. Die Serien zeigt cai.turnier.02.series (list).",
  tournament_not_found: () => "Dieses Turnier gibt es beim eigenen Verein nicht. Die Turniere zeigt cai.turnier.03.tournament (list).",
  track_not_found: () => "Diese Linie gibt es in der Serie nicht. Die Linien zeigt list.",
  history_not_found: () => "Diesen Nachtrag gibt es in der Serie nicht. Die Nachträge zeigt history_list.",
  place_not_found: () => "Diese Spielfläche gibt es im Turnier nicht. Die Spielflächen zeigt list.",
  layout_not_found: () => "Das Turnier oder den Anlagenplan gibt es beim eigenen Verein nicht. Die Anlagenpläne zeigt cai.object.10 (list).",
  move_not_found: () => "Das Turnier, das Spiel oder eine der Spielflächen gibt es nicht. Die Spielflächen zeigt list.",
  view_series_not_found: () => "Diese Serie oder Linie gibt es nicht, oder sie ist für diese Anmeldung nicht sichtbar.",
  view_tournament_not_found: () => "Dieses Turnier gibt es nicht, oder es ist für diese Anmeldung nicht sichtbar.",
  view_match_not_found: () => "Dieses Spiel gibt es im Turnier nicht. Die Spiele eines Durchgangs mit ihrer ref zeigt games.",
  comparison_not_found: () => "Diese beiden Starts lassen sich nicht vergleichen: Mindestens einer zählt in keiner Rangliste dieser Serie, oder beide sind derselbe.",
  live_match_not_found: () => "Dieses Spiel gibt es beim eigenen Verein nicht. Die Spiele zeigt list.",
  registration_not_found: () => "Dieses Turnier oder diese Einladung gibt es nicht. Prüfe die Angaben oder frage die Turnierleitung nach einer neuen Einladung.",
  own_match_not_found: () => "Dieses Spiel gibt es im Turnier nicht, oder du spielst dort nicht mit. Die Spiele mit ihrer Kennung zeigt matches.",
  table_not_found: () => "Diesen Tisch gibt es im genannten Durchgang nicht, oder du spielst dort nicht. Die eigenen Spiele zeigt games.",
  // ── The view: rankings, games, taking part ──
  rankings_invalid: field({
    scope: "Die Rangliste gilt für eine Serie (scope: series) oder eine ihrer Linien (scope: track).",
    track_id: "Die Rangliste einer Linie (scope: track) braucht ihre track_id, die einer Serie keine.",
    order: "Sortiert wird nach Titeln (titles), Siegen (wins) oder Punkten (points).",
    competition: "Bei Tennis zählt jeder Wettbewerb für sich: Sende seinen Schlüssel als competition mit.",
  }, "Die Angaben zur Rangliste passen nicht."),
  round_invalid: () => "Diesen Durchgang gibt es im Turnier nicht.",
  kinds_invalid: () => "Mindestens eine Art (kinds) kennt der Ticker nicht.",
  engagement_off: () => "Diese Mitmachfunktion ist für das Turnier ausgeschaltet.",
  cheer_invalid: () => "Ein Daumen gilt der Heimseite (home) oder der Gastseite (away); null nimmt ihn zurück.",
  cheers_closed: () => "Für dieses Spiel lässt sich kein Daumen mehr drücken.",
  too_many_cheers: () => "Zu viele Daumen in kurzer Zeit. Versuche es in einer Minute wieder.",
  too_many_reactions: () => "Zu viele Reaktionen in kurzer Zeit. Versuche es in einer Minute wieder.",
  // ── Live scores of tennis and football ──
  live_scores_off: () => "Live-Stände sind für dieses Turnier ausgeschaltet.",
  match_not_live: () => "Einen Live-Stand gibt es nur bei einem offenen Spiel mit zwei Gegnern, während das Turnier läuft.",
  live_too_fast: () => "Zu viele Live-Stände in kurzer Zeit: höchstens 12 je Spiel und Minute.",
  live_version_conflict: () => "Der Live-Stand ist inzwischen ein anderer. Lies ihn neu (live_read) und sende dessen run und version.",
  live_scores_adults_only: () => "Live-Stände lassen sich nur bei einem Turnier für Erwachsene umstellen. Sonst trägt sie immer die Turnierleitung ein.",
  // ── Two devices at one game ──
  game_changed: (x) => x.result_version === undefined ? "An diesem Tisch liegt inzwischen ein anderes Spiel. Lies die Spiele neu, bevor du schreibst."
    : `Das Spiel hat sich geändert: Es ist jetzt ${GAME[x.t2_status ?? ""] ?? "anders"} (Fassung ${x.result_version}). Lies es neu, bevor du schreibst.`,
  writer_changed: () => "An diesem Tisch schreibt inzwischen ein anderes Gerät. Lies das Spiel neu. Übernehmen kann den Tisch die Turnierleitung, bei offenen Ergebnissen auch, wer dort mitspielt (claim mit takeover: true).",
  client_op_reused: () => "Diese Auftragskennung (client_op_id) gehört schon zu einer anderen Eingabe. Nimm für eine neue Eingabe eine neue.",
  client_entry_reused: () => "Diese Kennung (client_entry_id) gehört schon zu einem anderen Eintrag. Nimm für eine neue Eingabe eine neue.",
  sheet_moved: (x) => `Auf dem Punktezettel steht inzwischen mehr oder weniger als erwartet${x.seq ? `: Der letzte Eintrag hat die Nummer ${x.seq}` : ""}. Lies ihn neu.`,
  undo_not_last: (x) => `Zurücknehmen lässt sich nur der letzte gültige Eintrag${x.seq === "0" ? ", und auf diesem Zettel ist keiner mehr offen" : x.seq ? `; das ist die Nummer ${x.seq}` : ""}.`,
  entry_invalid: field({
    undoes_seq: "Zurücknehmen geht nur mit einer Korrektur (kind: correction) und der Nummer des Eintrags (undoes_seq).",
    game_id: "Zu client_op_id, expect_version und writer_gen gehört an einem Tisch auch das Spiel (game_id).",
  }, null),
  // ── The tournament itself ──
  capacity_exceeded: () => "Das Turnier ist voll: Mehr Starts lässt die Platzgrenze (max_entries) nicht zu.",
  youth_names_locked: () => "Namen lassen sich nur bei einem Turnier für Erwachsene öffentlich zeigen.",
  confirm_required: () => "Die ausdrückliche Bestätigung fehlt. Ein laufendes Turnier löschst du nur mit confirm: true.",
  confirm_only_running: () => "Das Turnier läuft nicht. Sende confirm: true nur bei einem laufenden Turnier; hier ist es nicht nötig.",
  track_without_series: () => "Eine Linie gehört zu einer Serie. Dieses Turnier gehört zu keiner.",
  tournament_invalid: field({
    round_schedule: "Rundenzeiten gibt es nur beim Watten: für jeden Durchgang des Turniers höchstens eine, mit Zeitzone und planned oder binding.",
    age_class: "Ein Turnier ist für Jugend (youth) oder für Erwachsene (adults).",
    engagement: "Mitmachen kennt Reaktionen (reactions), Tipps (tips) und Daumen (cheers), jeweils true oder false.",
    live_scores: "Live-Stände trägt niemand (off), die Turnierleitung (management) oder auch die Spielenden (reporters) ein.",
  }, null),
  series_invalid: field({ ranking_order: "Eine Serie sortiert nach Titeln (titles), Siegen (wins) oder Punkten (points)." }, null),
  edition_source_not_found: () => "Die Serie, die Linie oder die Kopiervorlage gibt es beim eigenen Verein nicht. Die Serien zeigt cai.turnier.02.series, die Linien cai.turnier.11.tracks (jeweils list).",
  edition_or_track_not_found: () => "Das Turnier oder die Linie gibt es beim eigenen Verein nicht. Die Turniere zeigt list, die Linien einer Serie cai.turnier.11.tracks (list).",
  // ── Presets of the three sports ──
  preset_unknown: () => PRESETS,
};
/** The codes with a sentence, for the test that reads every one of them. */
export const HUB_REFUSAL_CODES: readonly string[] = Object.keys(SENTENCES);

const NUMBER = /^[0-9]{1,9}$/u, WORD = /^[a-z_]{1,40}$/u;
const EXTRA: Readonly<Record<string, RegExp>> = {
  editions: NUMBER, history: NUMBER, year: NUMBER, limit: NUMBER, games: NUMBER, need: NUMBER, free: NUMBER, current_version: NUMBER,
  result_version: NUMBER, seq: NUMBER,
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
