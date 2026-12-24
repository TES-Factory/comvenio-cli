import { tournamentRefusalLine, type ComvenioApiClient } from "@comvenio/comvenio-client";
import { isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import { containsSensitiveRawValue } from "../../widgets/confirmation/projector.ts";
import { addTeamBody, areaPath, clubs, NOTICE_TEXT, reportBody } from "./clubs.ts";
import { fail, type Row } from "./management.ts";

// What a person confirms before a write of cai.turnier.17 and 18 (contract turnier-vereine v1): the club it goes to,
// what becomes public, what cannot be undone. Read under the current rights right before both steps; the confirmation
// is bound to the sentence (policies.ts), so it only holds for what was shown.

/** A team that is reported, waiting or confirmed: only these count for its club. */
const isIn = (team: Row) => ["submitted", "waitlist", "confirmed"].includes(String(team.status));
const row = (value?: JsonValue): Row => value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
const rows = (value?: JsonValue): Row[] => Array.isArray(value) ? value.map((item) => row(item)) : [];
const words = (value?: JsonValue): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const MAX = 1000;

/** A name from outside as one short line, or the fallback where the confirmation must not show it. */
export function shown(value: JsonValue | undefined, fallback: string, max = 120): string {
  const text = typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}„“”"]/gu, " ").replace(/\s+/gu, " ").trim() : "";
  if (!text || containsSensitiveRawValue(text)) return fallback;
  const letters = [...text];
  return letters.length > max ? `${letters.slice(0, max - 1).join("")}…` : text;
}
const berlin = new Intl.DateTimeFormat("de-DE", {
  timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
export const time = (value: JsonValue | undefined) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? `${berlin.format(new Date(value))} Uhr` : "offen";
export const amount = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const people = (n: number) => amount(n, "Person", "Personen");

const SPORT: Record<string, string> = {
  football: "Fußball", tennis: "Tennis", watten: "Watten", stocksport: "Stocksport", darts: "Darts", handball: "Handball",
  volleyball: "Volleyball", basketball: "Basketball", table_tennis: "Tischtennis", other: "andere Sportart",
};
function age(tournament: Row): string {
  const key = tournament.age_key;
  if (typeof key === "string" && key !== "ADULT") return key.replace(/^O/u, "Ü");
  return key === "ADULT" || tournament.age_class === "adults" ? "Erwachsene" : tournament.age_class === "youth" ? "Jugend" : "offen";
}
const HINT: Record<string, string> = {
  roster_missing: "Kader fehlt", roster_too_small: "Kader zu klein", roster_too_large: "Kader zu groß",
  age_check: "Altersklasse prüfen", team_too_old: "Mannschaft ist zu alt",
};
function hints(value?: JsonValue): string {
  const named = words(value).flatMap((word) => HINT[word] ?? []);
  return named.length ? ` Hinweise: ${named.join(", ")}.` : "";
}

/** Of age are ADULT, O<n> and U20 to U23; under 20 or without an age class the service never shows a name. */
const OF_AGE = /^(?:ADULT|O\d+|U2\d)$/u;
/**
 * What becomes public of a released roster (contract turnier-vereine v1 § 8), "" where nothing can. The answer about a
 * team does not say whether its tournament shows rosters, so that stays a condition unless `shows` was read;
 * `age_key` undefined: not known here.
 */
function publicNames(age_key: JsonValue | undefined, status: JsonValue | undefined, shows = false): string {
  if (age_key !== undefined && !OF_AGE.test(String(age_key))) return "";
  const who = "Namen und Nummern der nicht verborgenen Personen";
  const when = status === "confirmed" ? "sofort" : status === "waitlist" ? "mit dem Nachrücken" : "ab der Bestätigung";
  return (shows ? ` Das Turnier zeigt Kader: ${who} sind ${when} öffentlich` : ` Zeigt das Turnier Kader, sind ${who} ${when} öffentlich`)
    + `${age_key === undefined ? ", nur nicht unter U20 oder ohne Altersklasse" : ""}.`;
}

/**
 * A club without an account that has no address. A wrong address is deleted and stays as "failed"; a new link that was
 * dropped leaves no status behind, but such a club can still be reminded.
 */
const noAddress = (club: Row) => !club.club_id && !club.can_remind_at && (!club.mail_status || club.mail_status === "failed");

/**
 * Cancelling, deleting or moving a tournament: the clubs that may hear of it, "" where the area is off or no club takes
 * part. Who really gets a message is the service's rule. Here stands everybody who neither declined nor was withdrawn,
 * and those who did but still have a team in; of a move only who takes part. A club that no message reaches stands
 * apart, for the person to tell.
 */
export async function clubsNotice(tournament_id: string, moves: boolean, room: number, context: RequestContext, client: ComvenioApiClient): Promise<string> {
  const text = "Eingeladene und gemeldete Vereine bekommen je nach Stand eine Nachricht";
  const self = "Wahrscheinlich nicht erreichbar (keine Adresse hinterlegt oder letzte E-Mail nicht zugestellt), bitte selbst informieren";
  try {
    const { clubs } = await client.request<Row>({
      method: "GET", service: "tournament", path: `/v2/tournaments/${tournament_id}/clubs`, query: { club_id: context.club_id!, view: "management" }, context,
    });
    const concerned = rows(clubs).filter((club) => rows(club.teams).some(isIn)
      || (moves ? club.status === "accepted" && !rows(club.teams).length : !["declined", "revoked"].includes(String(club.status))));
    const lost = (club: Row) => noAddress(club) || !club.club_id && club.mail_status === "failed"; // or its address does not work
    const named = (some: Row[]) => some.map((club) => shown(club.name, "ein Verein ohne lesbaren Namen"));
    const [reached, alone] = [named(concerned.filter((club) => !lost(club))), named(concerned.filter(lost))];
    const second = alone.length ? `${self}: ${list(alone, reached.length ? 200 : room - self.length - 60, "overview")}.` : "";
    const first = reached.length ? `${text}: ${list(reached, room - text.length - second.length - 60, "overview")}.` : "";
    return [first, second].filter(Boolean).join(" ");
  } catch (error) {
    if (isConnectorError(error) && error.code === "NOT_FOUND") return "";
    return `${text}. Welche das sind, lässt sich gerade nicht nachsehen.`;
  }
}

export interface ClubsPreview { subject: string; summary: string; recoverable: boolean }

export async function clubsPreview(action: string, input: Row, context: RequestContext, client: ComvenioApiClient): Promise<ClubsPreview> {
  const op = String(input.operation);
  const host = action === clubs;
  const query = { club_id: context.club_id!, ...(host ? { view: "management" } : {}) };
  const get = (path: string) => client.request<Row>({ method: "GET", service: "tournament", path, query, context });
  const refuse = (body: Row): never => fail(context, tournamentRefusalLine(body));
  const current = (state: Row): Row => {
    if (state.version !== input.expected_version) refuse({ detail: "version_conflict", version: state.version ?? null });
    return state;
  };
  const base = `/v2/tournaments/${input.tournament_id}`;
  const result = (subject: string, summary: string, recoverable = false): ClubsPreview => {
    const text = `${subject}: ${summary}`;
    if (text.length > MAX) fail(context, "clubs_preview_too_long");
    return { subject, summary: text, recoverable };
  };
  /** The title is an addition: without the right to read the tournament its number stands there. */
  const titled = async () => {
    try {
      return `Turnier „${shown((await get(base)).title, String(input.tournament_id).slice(0, 8))}“`;
    } catch {
      return `Turnier ${String(input.tournament_id).slice(0, 8)}…`;
    }
  };
  const answerText = (label: string) => {
    if (typeof input.message !== "string") return "";
    const text = shown(input.message, "", 500);
    return text ? ` ${label}: „${text}“` : ` ${label} mit ${[...input.message].length} Zeichen geht mit.`;
  };
  const notReleased = input.roster_public_ok === false ? " Der Kader bleibt nicht öffentlich." : "";
  const noticeText = () => Array.isArray(input.roster) && input.roster.length ? ` ${NOTICE_TEXT}` : "";

  // ── The settings: what the whole world can read afterwards ──
  if (op === "settings_set") {
    const settings = current(await get(`${base}/clubs/settings`));
    const next: Row = { ...settings, ...input };
    const view = await get(`${base}/clubs/call`);
    const call = row(view.call);
    const tournament = row(call.tournament);
    const subject = `Turnier „${shown(tournament.title, String(input.tournament_id).slice(0, 8))}“`;
    const calls = (value?: JsonValue) => value === "open" || value === "both";
    const parts: string[] = [];
    if (input.access !== undefined) {
      parts.push({ off: "Vereine sind nicht mehr zugelassen", invited: "Nur eingeladene Vereine dürfen melden",
        open: "Öffentliche Ausschreibung", both: "Einladungen und öffentliche Ausschreibung" }[String(input.access)] ?? "Zugang ändern");
    }
    if (input.confirm !== undefined) parts.push(input.confirm ? "Meldungen warten auf die Prüfung der Leitung" : `Meldungen gelten sofort ohne Prüfung, solange Plätze frei sind${next.roster_public === true ? "; freigegebene Kader sind damit sofort öffentlich" : ""}`);
    if (input.teams_per_club !== undefined) parts.push(input.teams_per_club === null ? "keine Grenze je Verein" : `höchstens ${amount(Number(input.teams_per_club), "Mannschaft", "Mannschaften")} je Verein`);
    if (input.roster_min !== undefined || input.roster_max !== undefined) parts.push(`Kadergröße ${next.roster_min ?? "offen"} bis ${next.roster_max ?? "offen"}`);
    if (input.reply_by !== undefined) parts.push(input.reply_by === null ? "keine Antwortfrist" : `Antwort bis ${time(input.reply_by)}`);
    if (input.roster_public !== undefined) {
      parts.push(input.roster_public ? "Namen und Nummern bestätigter Mannschaften mit freigegebenem Kader werden öffentlich, nie unter U20 oder ohne Altersklasse" : "Kader sind nicht öffentlich");
    }
    let text = `${parts.join("; ")}.`;
    // Only a newly opened call needs everything; what else changes while a call rests, the service takes.
    if (view.hint && calls(input.access) && input.access !== settings.access) refuse({ detail: view.hint, ...(words(view.missing).length ? { missing: view.missing! } : {}) });
    if (calls(next.access) && view.hint) {
      text += " Die öffentliche Ausschreibung ruht weiter; was fehlt, zeigt call_preview.";
    } else if (calls(next.access)) {
      const from = row(call.host);
      const places = row(call.places);
      const fee = typeof tournament.entry_fee === "number" ? `${tournament.entry_fee} €` : "ohne Angabe";
      const teams = call.action === "report_team";
      const named = Array.isArray(call.clubs) ? rows(call.clubs) : [];
      text += ` Öffentlich für alle, auch ohne Anmeldung: Titel, Beginn ${time(tournament.starts_at)}, Ort ${shown(tournament.venue, "offen")},`
        + ` ${SPORT[String(tournament.sport)] ?? "Sportart"}, ${age(tournament)}, Meldeschluss ${time(tournament.closes_at)}, Startgeld ${fee},`
        + (teams ? ` Kadergröße ${next.roster_min ?? "offen"} bis ${next.roster_max ?? "offen"},` : "")
        + ` Plätze ${places.max === null || places.max === undefined ? "ohne Grenze" : `${places.free} von ${places.max} frei`},`
        + `${call.waitlist_open ? " Warteliste offen," : ""} Gastgeber ${shown(from.name, "eigener Verein")} mit Logo und Ort ${shown(from.city, "offen")}`;
      text += Array.isArray(call.clubs) ? `; bestätigte Vereine mit Logo und Mannschaften, auch künftige${named.length ? `, jetzt: ${list(named.map((club) =>
        `${shown(club.name, "Verein")} (${words(club.teams).map((team) => shown(team, "Mannschaft")).join(", ")})`), MAX - subject.length - text.length - 180)}` : ""}.` : ".";
      text += " Nicht öffentlich: Einladungen, Antworten, Meldungen ohne Bestätigung, Kontakte.";
    } else if (calls(settings.access)) {
      text += " Die öffentliche Ausschreibung und ihr Link enden sofort.";
    }
    return result(subject, text, true);
  }

  // ── Clubs: invite, correct, remind, revoke ──
  const active = (club: Row) => club.is_active !== false && !club.deleted_at;
  // The service's own rule for a club that may be invited: checked, active, no demo.
  const invitable = (club: Row) => club.is_verified === true && club.is_active === true && club.is_demo === false && !club.deleted_at;
  const clubNames = async (ids: string[], may = active): Promise<Map<string, string>> => {
    if (!ids.length) return new Map();
    const found = await client.request<JsonValue>({ method: "GET", service: "club", path: "/clubs/batch", context, query: { ids } });
    return new Map(rows(found).filter(may).map((club) => {
      const city = shown(club.city, "", 60);
      return [String(club.id).toLowerCase(), `${shown(club.name, `Verein ${String(club.id).slice(0, 8)}…`)}${city ? ` (${city})` : ""}`];
    }));
  };
  const invitationOf = async (id: JsonValue | undefined) => {
    const found = rows((await get(`${base}/clubs`)).clubs).find((club) => club.invitation_id === id);
    return found ?? fail(context, "not_found");
  };
  if (op === "invite") {
    const asked = rows(input.clubs);
    const ids = [...new Set(asked.flatMap((club) => typeof club.club_id === "string" ? [club.club_id.toLowerCase()] : []))];
    const own = context.club_id!.toLowerCase();
    const others = ids.filter((id) => id !== own);
    const [subject, names, overview] = [await titled(), await clubNames(others, invitable), await get(`${base}/clubs`)];
    if (others.some((id) => !names.has(id))) fail(context, "club_unknown");
    const there = new Set(rows(overview.clubs).filter((club) => ["invited", "accepted"].includes(String(club.status))).map((club) => String(club.club_id).toLowerCase()));
    const invited = others.filter((id) => !there.has(id)).map((id) => names.get(id)!);
    // The same address twice in one order is one mail, to the name that comes first.
    const mails = new Map<string, Row>();
    for (const club of asked) if (club.club_id === undefined) {
      const address = String(club.email).trim().toLowerCase();
      if (!mails.has(address)) mails.set(address, club);
    }
    const mailed = [...mails.values()].map((club, at) => shown(club.name, `Verein Nr. ${at + 1} ohne Comvenio`));
    const known = others.filter((id) => there.has(id)).map((id) => names.get(id)!);
    const text = [
      invited.length ? `Einladung über Comvenio an ${invited.join(", ")}.` : "",
      mailed.length ? `Einladung per E-Mail an die angegebene Adresse von ${mailed.join(", ")}. Die Mail nennt den eigenen Verein mit Kontakt und enthält einen persönlichen Link.` : "",
      // Only the service knows these; its answer names them per club.
      invited.length || mailed.length ? "Keine Einladung bekommt, wer schon eine hat, in 72 Stunden zwei Nachrichten bekam, keine mehr möchte oder eine ungültige Adresse hat; das Ergebnis nennt es je Verein." : "",
      known.length ? `Schon dabei, bekommt nichts Neues: ${known.join(", ")}.` : "",
      ids.includes(own) ? "Der eigene Verein wird nicht eingeladen; seine Mannschaft trägt add_team ein." : "",
      typeof input.message === "string" && (invited.length || mailed.length) ? `Die Nachricht mit ${[...input.message].length} Zeichen geht mit.` : "",
    ].filter(Boolean).join(" ");
    return result(subject, text);
  }
  if (op === "correct" || op === "remind" || op === "revoke") {
    const club = current(await invitationOf(input.invitation_id));
    const name = shown(club.name, "Verein ohne Namen");
    const byMail = club.club_id === null || club.club_id === undefined;
    const subject = `Verein „${name}“`;
    if (op === "remind") {
      if (byMail && noAddress(club)) refuse({ detail: "address_missing" });
      // null: the service would send nothing now, whatever the time.
      if (club.can_remind_at === null) {
        const allowed = byMail ? ["invited", "accepted", "declined"] : ["invited"];
        refuse(allowed.includes(String(club.status)) ? { detail: "invitations_closed" } : { detail: "club_status_invalid", t2_status: club.status!, allowed });
      }
      if (typeof club.can_remind_at === "string" && Date.parse(club.can_remind_at) > Date.now()) refuse({ detail: "remind_too_early", can_remind_at: club.can_remind_at });
      return result(subject, !byMail ? "Erinnerung an die Einladung über Comvenio."
        : club.status === "invited" ? "Erinnerung per E-Mail an die hinterlegte Adresse, mit neuem Link."
          : "E-Mail mit neuem Link an die hinterlegte Adresse. Der Verein hat schon geantwortet und wird nicht noch einmal gefragt.");
    }
    if (op === "revoke") {
      const teams = rows(club.teams).filter(isIn);
      const confirmed = teams.filter((team) => team.status === "confirmed").length;
      // Without an account only an address reaches the club; one that never had a mail has none. "failed" also stands for
      // an address reported as wrong, which the service has deleted.
      return result(subject, (byMail && !club.mail_status ? "Ausladen, ohne Nachricht, weil keine E-Mail-Adresse hinterlegt ist"
        : byMail && club.mail_status === "failed" ? "Ausladen, der Link endet. Der Verein erfährt es wahrscheinlich nicht: Die letzte E-Mail kam nicht an, oder die Adresse wurde als falsch gemeldet"
        : `Ausladen. Der Verein bekommt Bescheid${byMail ? ", sein Link endet" : ""}`)
        + "."
        + (teams.length > confirmed ? ` ${amount(teams.length - confirmed, "Meldung ohne Bestätigung wird", "Meldungen ohne Bestätigung werden")} zurückgezogen, die Kader dazu gelöscht.` : "")
        + (confirmed ? ` ${amount(confirmed, "bestätigte Mannschaft bleibt", "bestätigte Mannschaften bleiben")}.` : ""));
    }
    const change = row(input.changes);
    return result(subject, [
      change.name !== undefined ? `Name ändern auf „${shown(change.name, "neuer Name")}“, auch an seinen öffentlichen Mannschaften.` : "",
      change.contact_name !== undefined ? change.contact_name === null ? "Kontaktperson entfernen." : "Kontaktperson ändern." : "",
      change.email !== undefined ? "Adresse ändern. Eine andere Adresse bekommt sofort eine E-Mail, der bisherige Link endet." : "",
      change.address_source !== undefined ? "Herkunft der Adresse festhalten." : "",
    ].filter(Boolean).join(" "), true);
  }

  // ── The own club answers ──
  if (op === "respond" || op === "report") {
    const page = await get(`${base}/guest`);
    const from = shown(row(page.host).name, "Gastgeber");
    const subject = `Turnier „${shown(row(page.tournament).title, String(input.tournament_id).slice(0, 8))}“ von ${from}`;
    if (op === "report") return result(subject, await entered(`${base}/guest/teams`, reportBody(input), `Meldung an ${from}`));
    const invitation = row(page.invitation);
    if (invitation.id !== input.invitation_id) fail(context, "not_found");
    current(invitation);
    if (invitation.status === input.answer) {
      return result(subject, `Die ${input.answer === "accepted" ? "Zusage" : "Absage"} an ${from} steht schon. Es ändert sich nichts${input.message === undefined ? "" : ", auch die Nachricht geht nicht hinaus"}.`, true);
    }
    const open = rows(page.teams).filter((team) => ["submitted", "waitlist"].includes(String(team.status))).length;
    return result(subject, (input.answer === "accepted" ? `Zusage an ${from}. Mannschaften meldet danach report.`
      : `Absage an ${from}.${open ? ` ${amount(open, "Meldung wird", "Meldungen werden")} zurückgezogen, die Kader dazu gelöscht.` : ""}`) + answerText("Nachricht"), true);
  }

  /** What the service would do with this new team, tried out by itself without a trace. */
  async function entered(path: string, body: Row, start: string, age_key?: JsonValue, shows = false): Promise<string> {
    const outcome = await client.request<Row>({
      method: "POST", service: "tournament", path, context, ...(host ? { query } : {}), body: { ...body, dry_run: true },
      writes_nothing: true, redirect: "manual",
    });
    const error = rows(outcome.errors)[0];
    if (error) refuse(error);
    const status = { submitted: "wartet auf die Prüfung der Leitung", confirmed: "ist damit bestätigt", waitlist: "kommt auf die Warteliste" }[String(outcome.status)];
    if (!status) fail(context, "clubs_preview_unknown");
    const count = Array.isArray(input.roster) ? input.roster.length : 0;
    const names = count && input.roster_public_ok === true ? publicNames(age_key, outcome.status, shows) : "";
    return `${start}. Die Mannschaft ${status}. Öffentlicher Name nach der Bestätigung: „${shown(outcome.public_name, "wird vergeben")}“${names ? "" : ", keine Personennamen"}.`
      + ` ${count ? `Kader mit ${people(count)}.` : "Ohne Kader."}${names}${notReleased}${hints(outcome.hints)}${noticeText()}`;
  }
  if (op === "add_team") {
    const club = row(input.club);
    const subject = await titled();
    let name = "des eigenen Vereins aus dem Team-Bereich";
    if (typeof club.club_id === "string") {
      const id = club.club_id.toLowerCase();
      name = `für ${(await clubNames([id])).get(id) ?? fail(context, "club_unknown")}`;
    } else if (club.invitation_id !== undefined) name = `für ${shown((await invitationOf(club.invitation_id)).name, "Verein ohne Namen")}`;
    else if (club.name !== undefined) name = `für ${shown(club.name, "Verein ohne Namen")}${club.other_club ? " (ein anderer Verein gleichen Namens)" : ""}`;
    // Definite only when read: the settings need a further right, and hidden results keep the rosters back too.
    const shows = input.roster_public_ok === true && await Promise.all([get(`${base}/clubs/settings`), get(base)])
      .then(([settings, head]) => settings.roster_public === true && head.results_hidden === false, () => false);
    return result(subject, await entered(`${base}/clubs/teams`, addTeamBody(input), `Mannschaft ${name} eintragen`, input.team_season_id ? undefined : input.age_key ?? null, shows));
  }

  // ── One reported team ──
  const team = current(await get(`/v2/club-teams/${input.team_id}`));
  const club = shown(row(team.club).name, "Verein");
  let to = `an ${club}`;
  if (!host) {
    const page = rows((await client.request<Row>({ method: "GET", service: "tournament", path: areaPath(context), context })).invitations)
      .find((item) => row(item.invitation).id === team.invitation_id);
    to = page ? `an ${shown(row(page.host).name, "den Gastgeber")}` : "an den Gastgeber";
  }
  const subject = `Mannschaft „${shown(team.name ?? team.public_name, "ohne Namen")}“ (${club})`;
  const count = typeof team.roster_count === "number" ? team.roster_count : 0;
  const namesFrom = (status: string) => count && team.roster_public_ok !== false ? publicNames(team.age_key ?? null, status) : "";
  if (op === "confirm") {
    const names = namesFrom("confirmed");
    return result(subject, `Bestätigen, Nachricht ${to}. Öffentlich steht sie als „${shown(team.public_name, "wird vergeben")}“ im Turnier${names ? "" : ", ohne Personennamen"}.${names}${hints(team.hints)}`);
  }
  if (op === "waitlist") return result(subject, `Auf die Warteliste setzen, Nachricht ${to}. Wird ein Platz frei, rückt sie nach.${namesFrom("waitlist")}`);
  // The service tells a club only of a team it reported itself. A waiting report always is one; later the club may have
  // taken over a team of the management, which the answer does not tell.
  const told = host && team.entered_by_host === true ? "ohne Nachricht, weil die Leitung sie eingetragen hat"
    : `Nachricht ${to}${host && team.status !== "submitted" ? ", wenn der Verein sie selbst gemeldet hat" : ""}`;
  if (op === "reject") return result(subject, `Ablehnen, ${told}. Der Kader (${people(count)}) wird sofort gelöscht.${answerText("Begründung")}`);
  if (op === "withdraw") {
    return result(subject, `Zurückziehen, ${told}. Der Kader (${people(count)}) wird sofort gelöscht; die nächste Mannschaft der Warteliste rückt nach${host ? ", ein freigegebener Kader kann damit öffentlich werden" : ""}.`);
  }
  if (op === "hide") {
    const place = Number(input.person);
    if (place >= count) refuse({ detail: "registration_invalid", t2_reason: "person" });
    const person = row(rows(team.roster)[place]);
    const number = typeof person.number === "number" ? ` (Nr. ${person.number})` : "";
    return result(subject, `Person an Stelle ${place + 1} von ${count}${number} verbergen. Ihr Name steht dann nicht mehr öffentlich`
      + `${person.hide === true ? "; sie ist schon verborgen" : ""}. Der Kader bleibt sonst, wie er ist.`, true);
  }
  // roster: replaces all of it
  const size = Array.isArray(input.roster) ? input.roster.length : null;
  let release = notReleased;
  if ((size ?? count) && (input.roster_public_ok ?? team.roster_public_ok) !== false) {
    // Without a word about it the stored release stays. The age class of a club's team follows its season with the change.
    if (input.roster_public_ok === undefined) {
      release = host && team.entered_by_host !== true ? " Die Freigabe des Vereins gilt weiter; neu eingetragene Personen bleiben verborgen, bis er sie freigibt."
        : " Die Freigabe des Kaders gilt weiter, auch für neue Personen.";
    }
    release += publicNames(host ? team.age_key ?? null : undefined, team.status) || " Personennamen stehen nicht öffentlich, solange die Mannschaft unter U20 oder ohne Altersklasse ist.";
  }
  return result(subject, (size === null ? "" : size ? `Kader durch ${people(size)} ersetzen, bisher ${people(count)}.` : `Kader leeren, bisher ${people(count)}.`)
    + `${release}${noticeText()}`);
}

/** As many names as fit, then how many are left. */
export function list(names: string[], room: number, all = "call_preview"): string {
  let out = "";
  for (const [at, name] of names.entries()) {
    const next = out ? `${out}, ${name}` : name;
    if (next.length > room) return `${out ? `${out} und ` : ""}${names.length - at} weitere (alle in ${all})`;
    out = next;
  }
  return out;
}
