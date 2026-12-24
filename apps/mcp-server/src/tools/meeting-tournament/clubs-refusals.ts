// The refusals of clubs and teams in a tournament (contract turnier-vereine v1 with its v1.1 list) as German sentences.
// Only for cai.turnier.17 and 18: some codes mean something else for an own registration (tournament_full,
// registration_closed). A sentence is built from the code and checked extras alone, never from a text of the service.

type Extras = Readonly<Record<string, string>>;

const MISSING: Readonly<Record<string, string>> = {
  starts_at: "der Beginn", "registration.closes_at": "der Meldeschluss", age_class: "die Altersklasse",
  name: "der Name", address: "die Straße", postal_code: "die Postleitzahl", city: "der Ort", email: "die E-Mail-Adresse",
};
const STATUS: Readonly<Record<string, string>> = {
  invited: "eingeladen", accepted: "zugesagt", declined: "abgesagt", revoked: "ausgeladen",
  submitted: "gemeldet", confirmed: "bestätigt", waitlist: "Warteliste", rejected: "abgelehnt", withdrawn: "zurückgezogen",
};
const TOURNAMENT_STATUS: Readonly<Record<string, string>> = {
  draft: "Entwurf", open: "Anmeldung offen", running: "läuft", finished: "abgeschlossen", cancelled: "abgesagt",
};
/** The fields a refusal may name, as the caller of the action knows them. */
const FIELD: Readonly<Record<string, string>> = {
  q: "q: 2 bis 100 Zeichen", changes: "changes: mindestens eine Änderung", body: "die Angaben", query: "die Filter",
  roster: "roster: höchstens 99 Personen, jede einmal", clubs: "clubs: 1 bis 50 Vereine", club: "club", team_name: "team_name: 2 bis 200 Zeichen",
  message: "message: Text mit höchstens 500 Zeichen, bei einer Einladung 1000", person: "person: diese Stelle gibt es im Kader nicht",
  address_source: "address_source: woher die Adresse stammt", email: "email: keine gültige Adresse", name: "name: 2 bis 200 Zeichen",
  contact_name: "contact_name: 2 bis 120 Zeichen", notice: "notice: 1", team_season_id: "team_season_id", request_id: "request_id",
  club_id: "der Verein", radius_km: "radius_km: 1 bis 1000", postal_code: "postal_code: fünf Ziffern; Umkreis und Entfernung brauchen sie",
  cursor: "cursor: ist verfallen, bitte von vorn beginnen", sort: "sort: date oder distance", sport: "sport", age_key: "age_key: ADULT, U5 bis U23 oder O30 bis O80",
  expected_version: "expected_version", roster_max: "roster_max: mindestens so groß wie roster_min", roster_min: "roster_min",
  reply_by: "reply_by: nicht nach dem Meldeschluss", access: "access", answer: "answer", roster_public_ok: "roster_public_ok",
  "club.club_id": "club.club_id", "club.invitation_id": "club.invitation_id", "club.name": "club.name: 2 bis 200 Zeichen", "club.other_club": "club.other_club",
  teams_per_club: "teams_per_club", confirm: "confirm", roster_public: "roster_public", dry_run: "dry_run", waitlist: "waitlist",
};
const list = (value: string | undefined, words: Readonly<Record<string, string>>) => (value ?? "").split(",").flatMap((word) => words[word] ?? []).join(", ");
const berlin = new Intl.DateTimeFormat("de-DE", {
  timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const field = (x: Extras, what: string) => {
  const place = /^(clubs|roster)\.([0-9]+)(?:\.([a-z_]+))?$/u.exec(x.place ?? "");
  if (place) return `${what} Prüfe ${place[1] === "clubs" ? "Verein" : "Person"} Nr. ${Number(place[2]) + 1} in ${place[1]}${place[3] ? `, Feld ${place[3]}` : ""}.`;
  const named = FIELD[x.t2_reason ?? ""];
  return named ? `${what} Prüfe ${named}.` : what;
};
const noRight = (x: Extras) => x.reason === "age_key_missing"
  ? "Diese Person darf Mannschaften betreuen, aber bei der Mannschaft fehlt die Altersklasse. Trage sie zuerst im Team-Bereich ein (age_key), dann darf das Trainerteam melden."
  : "Diese Person darf für diesen Verein keine passende Mannschaft melden. Das dürfen das Trainerteam der laufenden Saison und wer Mannschaften verwalten darf.";

const SENTENCES: Readonly<Record<string, (x: Extras) => string>> = {
  roster_not_public: () => "Dieser Kader ist nicht öffentlich. Öffentlich wird er nur, wenn Turnierleitung und Verein ihn freigeben, und nie bei Mannschaften unter U20.",
  // settings and call
  clubs_not_supported: () => "In dieser Sportart melden Vereine keine Mannschaften. Eine öffentliche Ausschreibung (access: open) geht, dort melden sich Personen selbst an.",
  call_incomplete: (x) => `Für die Ausschreibung fehlt am Turnier noch: ${list(x.missing_fields, MISSING) || "eine Angabe"}. Ergänze es zuerst mit cai.turnier.03.tournament (update).`,
  call_needs_registration: () => "Für eine Ausschreibung in dieser Sportart muss die Anmeldung für alle offen sein (entry_mode: open).",
  club_not_verified: () => "Der eigene Verein ist bei Comvenio noch nicht geprüft. Bis dahin sind öffentliche Ausschreibungen nicht möglich, Einladungen schon.",
  roster_public_locked: () => "Kader dürfen nur öffentlich sein, wenn das Turnier für Erwachsene ist und Namen öffentlich zeigt.",
  // invitations
  invitations_closed: () => "Das geht für dieses Turnier gerade nicht: Der Zugang ist nicht auf Einladungen gestellt (access: invited oder both), der Meldeschluss ist vorbei oder der Link des Vereins ist nach dem Turnier abgelaufen.",
  mail_limit: (x) => `Für heute ist die Grenze${x.limit ? ` von ${x.limit}` : ""} E-Mails an Vereine ohne Comvenio erreicht. Morgen geht es weiter.`,
  remind_too_early: (x) => {
    const at = Date.parse(x.can_remind_at ?? "");
    return Number.isFinite(at) ? `Dieser Verein hat erst vor Kurzem eine Nachricht bekommen. Wieder möglich ab ${berlin.format(new Date(at))} Uhr.`
      : "Dieser Verein hat erst vor Kurzem eine Nachricht bekommen. Bitte später erneut.";
  },
  host_contact_incomplete: (x) => `Für E-Mails an Vereine ohne Comvenio fehlt beim eigenen Verein noch: ${list(x.missing_fields, MISSING) || "eine Kontaktangabe"}. Ergänze es zuerst mit cai.club.02.update.`,
  address_missing: () => "Für diesen Verein ist keine E-Mail-Adresse hinterlegt. Trage sie zuerst mit correct ein. Wurde sie nach dem Turnier gelöscht, lade den Verein aus (revoke) und neu ein (invite).",
  address_in_use: () => "Diese Adresse gehört in diesem Turnier schon zu einem anderen eingeladenen Verein.",
  club_has_account: () => "Dieser Verein ist bei Comvenio. Name und Kontakt pflegt er selbst.",
  no_more_invitations: () => "Dieser Verein möchte keine weiteren E-Mails des eigenen Vereins bekommen.",
  club_revoked: () => "Die Turnierleitung hat diesen Verein ausgeladen. Bitte direkt beim Gastgeber nachfragen.",
  club_unknown: () => "Einen der genannten Vereine gibt es bei Comvenio nicht oder nicht mehr, oder er ist noch nicht geprüft und kann deshalb nicht eingeladen werden. Es wurde nichts verschickt. Suche ihn mit search.",
  // teams
  club_name_in_use: (x) => `Ein Verein mit diesem Namen ist im Turnier schon eingetragen. Ist er gemeint, nenne ihn als club.invitation_id${
    x.invitations ? ` (${x.invitations.split(",").join(" oder ")})` : " aus overview"}; ist es ein anderer Verein, setze club.other_club auf true.`,
  club_status_invalid: (x) => `Im Stand „${STATUS[x.t2_status ?? ""] ?? "unbekannt"}“ geht das nicht${
    list(x.allowed, STATUS) ? `, nur bei: ${list(x.allowed, STATUS)}` : ""}. Lies den Stand neu.`,
  teams_confirmed: () => "Eine Mannschaft dieses Vereins ist schon bestätigt. Erst diese Mannschaft zurückziehen, dann absagen.",
  team_already_registered: () => "Diese Mannschaft ist für das Turnier schon gemeldet.",
  teams_per_club_reached: () => "Der Verein hat schon so viele Mannschaften gemeldet, wie die Turnierleitung je Verein zulässt.",
  team_too_old: () => "Die Mannschaft ist für die Altersklasse dieses Turniers zu alt.",
  registration_closed: () => "Der Meldeschluss ist vorbei oder die Turnierleitung nimmt keine Meldungen mehr an.",
  competition_not_supported: () => "Dieses Turnier hat Nebenwettbewerbe für Mannschaften. Dort sind Meldungen durch Vereine noch nicht möglich.",
  tournament_full: () => "Das Turnier ist voll. Setze die Mannschaft auf die Warteliste (waitlist) oder erhöhe die Zahl der Plätze.",
  places_free: () => "Es ist noch ein Platz frei. Bestätige die Mannschaft mit confirm, statt sie auf die Warteliste zu setzen.",
  roster_public_by_club: () => "Über einen öffentlichen Kader entscheidet der Verein selbst. Die Turnierleitung kann die Freigabe nur zurücknehmen.",
  roster_missing: () => "Ohne Kader lässt sich nichts öffentlich freigeben. Trage erst die Personen ein.",
  notice_missing: () => "Wer Namen weitergibt, muss den Hinweis dazu gesehen haben. Sende notice: 1 mit; die Vorschau zeigt den Text.",
  managed_by_club_team: () => "Dieser Eintrag gehört zur Mannschaft eines Vereins. Ändere ihn dort.",
  start_no_exhausted: () => "Alle Startnummern des Turniers sind vergeben.",
  age_key_in_use: () => "Zu dieser Altersklasse gibt es schon gemeldete Mannschaften. Ziehe sie erst zurück.",
  no_team_report_right: noRight,
  NO_TEAM_REPORT_RIGHT: noRight,
  team_season_not_found: () => "Diese Mannschaft gibt es in keiner laufenden Saison des eigenen Vereins. Lies die Auswahl mit teams.",
  sport_unknown: () => "Diese Sportart kennt Comvenio nicht.",
  // orders
  tournament_status_invalid: (x) => `Das Turnier hat den Stand „${TOURNAMENT_STATUS[x.t2_status ?? ""] ?? "unbekannt"}“. Darin ist das nicht möglich.`,
  version_conflict: (x) => `Der Stand hat sich inzwischen geändert${x.version ? ` (jetzt Version ${x.version})` : ""}. Lies ihn neu und entscheide erneut.`,
  request_key_reused: () => "Diese request_id gehört schon zu einem anderen Auftrag. Nimm für einen neuen Auftrag eine neue.",
  registration_invalid: (x) => field(x, "Eine Angabe passt nicht."),
  tournament_invalid: (x) => field(x, "Eine Einstellung passt nicht."),
  too_many_requests: () => "Zu viele Anfragen in kurzer Zeit. Bitte kurz warten.",
  request_timeout: () => "Die Angaben sind nicht rechtzeitig beim Turnierdienst angekommen. Es wurde nichts geändert. Bitte den Auftrag noch einmal senden.",
  body_too_large: () => "Die Angaben sind zu umfangreich. Es wurde nichts geändert. Teile sie auf mehrere Aufträge auf.",
  forbidden: () => "Diese Person darf das für diesen Verein nicht entscheiden.",
  service_unavailable: () => "Ein beteiligter Dienst antwortet gerade nicht. Es wurde nichts geändert. Bitte später erneut.",
  // of the preview
  clubs_preview_too_long: () => "Die Vorschau kann nicht alle Vereine nennen. Verteile sie auf mehrere Aufträge, etwa zu je zehn. Es wurde nichts verschickt.",
  clubs_preview_unknown: () => "Der Dienst hat nicht gesagt, was mit der Mannschaft geschieht. Es wurde nichts eingetragen.",
};
/** The codes with a sentence, for the test that compares them with the service. */
export const CLUB_REFUSAL_CODES: readonly string[] = Object.keys(SENTENCES);

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const NUMBER = /^[0-9]{1,15}$/u;
const EXTRA: Readonly<Record<string, RegExp>> = {
  version: NUMBER, limit: NUMBER, reason: /^age_key_missing$/u, t2_status: /^[a-z]{1,20}$/u, t2_reason: /^[a-z0-9_.]{1,60}$/u,
  missing_fields: /^[a-z_.]{1,40}(?:,[a-z_.]{1,40}){0,7}$/u, allowed: /^[a-z]{1,20}(?:,[a-z]{1,20}){0,7}$/u,
  can_remind_at: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{8,12}Z$/u, place: /^(?:clubs|roster)\.[0-9]{1,3}(?:\.[a-z_]{1,40})?$/u,
  invitations: new RegExp(`^${UUID}(?:,${UUID}){0,4}$`, "iu"),
};

/** The sentence of a refusal as packages/comvenio-client writes it ("code (field: value, …)"); null for any other code. */
export function clubRefusal(detail: string): string | null {
  const match = /^([A-Za-z][A-Za-z0-9_]{2,63})(?: \((.*)\))?$/u.exec(detail);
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
