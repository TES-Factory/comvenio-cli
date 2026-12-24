import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";

import * as mg from "./management.ts";

// Clubs and teams in a tournament (contract turnier-vereine v1 with its v1.1 list): what the two actions send and
// what the tournament-service answers. Host and guest club share the fields of a team.

export const clubs = "cai.turnier.17.clubs";
export const guest = "cai.turnier.18.guest";
export const isClubAction = (id: string) => id === clubs || id === guest;

// ── The switch of the service ─────────────────────────────────────────

/** The invitations of the own club: the only route that answers 404 for nothing but a switched off area. */
export const areaPath = (context: RequestContext) => `/v2/clubs/${encodeURIComponent(context.club_id!)}/tournament-invitations`;

/**
 * Whether the service has the area switched on. Off, every route answers 404, also this one, whose club comes from the
 * sign-in and so always exists. A 403 is an answer of the area itself; null: the service did not tell.
 */
export async function clubAreaOn(client: ComvenioApiClient, context: RequestContext): Promise<boolean | null> {
  try {
    await client.request<JsonValue>({ method: "GET", service: "tournament", path: areaPath(context), context });
    return true;
  } catch (error) {
    if (!isConnectorError(error)) return null;
    return error.code === "NOT_FOUND" ? false : error.code === "PERMISSION_DENIED" ? true : null;
  }
}

/** A 404 of these actions with its reason: the area is off, or the object is unknown to this club. */
export async function clubsNotFound(client: ComvenioApiClient, context: RequestContext, detail?: string) {
  const on = detail === "TEAM_SEASON_NOT_FOUND" ? true : await clubAreaOn(client, context);
  return createConnectorError({
    code: "NOT_FOUND", request_id: context.request_id, retryable: false, message: "Das Turnierobjekt wurde nicht gefunden.",
    detail: detail === "TEAM_SEASON_NOT_FOUND" ? "team_season_not_found" : on === false ? "clubs_disabled" : on ? "clubs_not_found" : "clubs_not_found_or_disabled",
  });
}

// ── Orders ────────────────────────────────────────────────────────────

const chosen = (input: mg.Row, keys: readonly string[]): mg.Row => Object.fromEntries(keys.flatMap((key) => input[key] === undefined ? [] : [[key, input[key]!]]));
const newTeam = ["request_id", "team_season_id", "roster", "notice", "roster_public_ok"];
/** The preview sends the same order with `dry_run`; the input does not know that field. */
export const addTeamBody = (input: mg.Row) => chosen(input, [...newTeam, "club", "team_name", "age_key", "waitlist"]);
export const reportBody = (input: mg.Row) => chosen(input, ["club_id", ...newTeam]);

const uuid = z.string().uuid();
const flag = z.boolean().optional();

// ── Input ─────────────────────────────────────────────────────────────

export const access = z.enum(["off", "invited", "open", "both"]);
/** Register keys (sport-register v1): what a tournament calls its sport. */
export const sport = z.enum(["football", "tennis", "watten", "stocksport", "darts", "handball", "volleyball", "basketball", "table_tennis", "other"]);
/** ADULT, U5 to U23 or O30 to O80 (sport-register v1 § 4). */
export const ageKey = z.string().regex(/^(?:ADULT|U(?:[5-9]|1[0-9]|2[0-3])|O(?:[3-7][0-9]|80))$/u);
const clubName = mg.name(200).refine((value) => value.length >= 2);
const contactName = mg.name(120).refine((value) => value.length >= 2);
const email = z.string().trim().max(254).email();
const source = z.enum(["club_website", "known_contact", "previous_edition", "other"]);
const lines = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cs}\u0000-\u0009\u000b-\u001f\u007f-\u009f]*$/u);
const size = z.number().int().min(1).max(40);
export const NOTICE = 1;
/**
 * Version 1 of the text a person reads before passing on names (§ 4 no. 3): who gets them and why, what becomes
 * public, when they are deleted, and that the own club informs the people. The preview shows it.
 */
export const NOTICE_TEXT = "Hinweis (Fassung 1): Die Turnierleitung bekommt Namen, Nummern und Kapitän für das Turnier. "
  + "Öffentlich werden sie nur mit Freigabe des Vereins und nie bei Mannschaften unter U20. "
  + "Gelöscht wird der Kader 30 Tage nach dem Turnier, bei Ablehnung oder Rückzug sofort. Der eigene Verein informiert die Beteiligten.";

const person = { captain: flag, hide: flag };
const distinct = (rows: { roster_id: string }[]) => new Set(rows.map((row) => row.roster_id.toLowerCase())).size === rows.length;
/** Persons of the team area by their roster entry; the service takes the names from there. */
export const chosenRoster = z.array(z.object({ roster_id: uuid, ...person }).strict()).max(99).refine(distinct, { message: "Jede Person nur einmal." });
/** Persons the host enters by hand. */
export const namedRoster = z.array(z.object({ name: clubName, number: z.number().int().min(0).max(999).nullable().optional(), ...person }).strict()).max(99);
const notice = z.literal(NOTICE).optional();
const noticed = (v: { roster?: unknown[]; notice?: number }) => !v.roster?.length || v.notice !== undefined;
const noticeIssue = { path: ["notice"], message: "Mit Namen gehört notice dazu." };

const tournament = { tournament_id: uuid };
const versioned = { expected_version: mg.version };
/** The team as the public view names it: `club_team_id` beside a club with `roster: true`. */
const team_of_everybody = { ...tournament, team_id: uuid };
const team = { team_id: uuid, ...versioned };
const invitation = { ...tournament, invitation_id: uuid, ...versioned };

const settings = {
  access: access.optional(), confirm: flag, teams_per_club: z.number().int().min(1).max(20).nullable().optional(),
  roster_min: size.optional(), roster_max: size.optional(), reply_by: mg.timestamp.nullable().optional(), roster_public: flag,
};
type Grouped = <N extends string, T extends z.ZodRawShape>(operation: N, shape: T) => z.ZodObject<any>;

export function clubsInput(grouped: Grouped) {
  return [
    grouped("settings_get", tournament),
    grouped("settings_set", { ...tournament, ...versioned, ...settings })
      .refine((v: object) => Object.keys(settings).some((key) => key in v), { message: "Mindestens eine Einstellung angeben." }),
    grouped("call_preview", tournament),
    grouped("search", { ...tournament, q: z.string().trim().min(2).max(100) }),
    grouped("previous", tournament),
    grouped("invite", { ...tournament, request_id: uuid, message: lines(1000).optional(), clubs: z.array(z.union([
      z.object({ club_id: uuid }).strict(),
      z.object({ name: clubName, email, contact_name: contactName.optional(), address_source: source }).strict(),
    ])).min(1).max(50) }),
    grouped("overview", tournament),
    grouped("team", { team_id: uuid }),
    grouped("correct", { ...invitation, changes: z.object({
      name: clubName.optional(), contact_name: contactName.nullable().optional(), email: email.optional(), address_source: source.optional(),
    }).strict().refine((v) => Object.keys(v).length > 0)
      .refine((v) => !v.email || v.address_source, { path: ["address_source"], message: "Zur neuen Adresse gehört ihre Herkunft." }) }),
    grouped("remind", invitation), grouped("revoke", invitation),
    grouped("confirm", team), grouped("waitlist", team), grouped("withdraw", team),
    grouped("reject", { ...team, message: lines(500) }),
    grouped("roster", { ...team, roster: namedRoster.optional(), notice, roster_public_ok: flag })
      .refine(noticed, noticeIssue).refine((v: { roster?: unknown; roster_public_ok?: boolean }) => v.roster !== undefined || v.roster_public_ok !== undefined),
    grouped("hide", { ...team, person: z.number().int().min(0).max(98) }),
    grouped("add_team", {
      ...tournament, request_id: uuid, team_season_id: uuid.optional(),
      club: z.union([
        z.object({ club_id: uuid }).strict(), z.object({ invitation_id: uuid }).strict(),
        z.object({ name: clubName, other_club: flag }).strict(),
      ]).optional(),
      team_name: clubName.optional(), age_key: ageKey.nullable().optional(),
      roster: z.union([chosenRoster, namedRoster]).optional(), notice, roster_public_ok: flag, waitlist: flag,
    }).refine(noticed, noticeIssue).refine((v: { team_season_id?: string; club?: object; team_name?: string; age_key?: unknown; roster?: object[] }) => {
      const own = v.team_season_id !== undefined;
      const rows = v.roster ?? [];
      return own ? !v.club && !v.team_name && v.age_key === undefined && rows.every((row) => "roster_id" in row)
        : !!v.club && !!v.team_name && rows.every((row) => "name" in row);
    }, { path: ["club"], message: "Entweder team_season_id einer eigenen Mannschaft oder club mit team_name." }),
  ];
}

export function guestInput(grouped: Grouped) {
  return [
    grouped("invitations", {}),
    grouped("calls", {
      tournament_id: uuid.optional(), sport: sport.optional(), postal_code: z.string().regex(/^[0-9]{5}$/u).optional(),
      radius_km: z.number().int().min(1).max(1000).optional(), host_club_id: uuid.optional(),
      sort: z.enum(["date", "distance"]).optional(), cursor: z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/u).optional(),
    }).refine((v: Record<string, unknown>) => v.postal_code !== undefined || v.radius_km === undefined && v.sort !== "distance",
      { path: ["postal_code"], message: "Umkreis und Entfernung brauchen eine Postleitzahl." })
      .refine((v: Record<string, unknown>) => v.tournament_id === undefined
        || ["sport", "radius_km", "host_club_id", "sort", "cursor"].every((key) => v[key] === undefined), { path: ["tournament_id"] }),
    grouped("show", { tournament_id: uuid.optional(), team_id: uuid.optional() })
      .refine((v: Record<string, unknown>) => (v.tournament_id === undefined) !== (v.team_id === undefined), { path: ["tournament_id"] }),
    grouped("public_roster", team_of_everybody),
    grouped("teams", { sport: sport.optional(), team_season_id: uuid.optional() })
      .refine((v: Record<string, unknown>) => (v.sport === undefined) !== (v.team_season_id === undefined), { path: ["sport"] }),
    grouped("respond", { ...invitation, answer: z.enum(["accepted", "declined"]), message: lines(500).optional() }),
    grouped("report", { ...tournament, team_season_id: uuid, request_id: uuid, roster: chosenRoster.optional(), notice, roster_public_ok: flag })
      .refine(noticed, noticeIssue),
    grouped("roster", { ...team, roster: chosenRoster.optional(), notice, roster_public_ok: flag })
      .refine(noticed, noticeIssue).refine((v: { roster?: unknown; roster_public_ok?: boolean }) => v.roster !== undefined || v.roster_public_ok !== undefined),
    grouped("hide", { ...team, person: z.number().int().min(0).max(98) }),
    grouped("withdraw", team),
  ];
}

// ── Output ────────────────────────────────────────────────────────────

const word = z.string().max(300);
const text = z.string().max(4000).nullable();
const link = z.string().max(2048).nullable();
const at = word.nullable();
const int = z.number().int();
const words = z.array(word).max(50);
const row = <T extends z.ZodRawShape>(shape: T) => z.object(shape).partial().strip();

const oClub = row({ club_id: uuid.nullable(), name: word.nullable(), logo_url: link, city: word.nullable() });
const oPerson = row({ roster_id: uuid.nullable(), name: word, number: int.nullable(), captain: z.boolean(), hide: z.boolean() });
/** One reported team, for the host with its review, for the club with its own state. */
const oTeam = {
  // The entered name is gone once the details of a team are erased (30 days after the end); the public one stays.
  id: uuid, name: word.nullable(), age_key: word.nullable(), roster_count: int, status: word, hints: words, reported_by: word.nullable(), reported_at: at,
  public_name: word.nullable(), version: int, roster_changed_at: at, invitation_id: uuid, message: text, club: oClub,
  entered_by_host: z.boolean(), roster_public_ok: z.boolean(), roster: z.array(oPerson).max(99),
};
const oPlaces = row({ max: int.nullable(), confirmed: int, free: int.nullable() });
const oTournament = row({
  id: uuid, title: word, sport: word, status: word, age_key: word.nullable(), age_class: word.nullable(), starts_at: at, venue: word.nullable(),
  closes_at: at, reply_by: at, entry_fee: int.nullable(), roster_min: int.nullable(), roster_max: int.nullable(),
});
/** What everybody reads of a call; `clubs` is null while results are hidden. */
const oCall = {
  tournament: oTournament, host: oClub, places: oPlaces, waitlist_open: z.boolean(), distance_km: z.number().nullable(), action: word,
  clubs: z.array(row({ name: word, logo_url: link, teams: z.array(word).max(100) })).max(500).nullable(),
};
const oInvitation = row({ id: uuid, status: word, source: word, version: int, message: text, reply_message: text, responded_at: at });
const oReceipt = { replayed: z.boolean(), applied_version: int, ids: z.array(uuid).max(200) };

export const clubsOutput = {
  ...oTeam, ...oReceipt,
  // settings
  access: word, confirm: z.boolean(), teams_per_club: int.nullable(), roster_min: int.nullable(), roster_max: int.nullable(), reply_by: at,
  roster_public: z.boolean(), club_teams: z.boolean(), closes_at: at, missing: words,
  // the call as it is or would be shown
  state: word.nullable(), hint: word.nullable(), call: row(oCall).nullable(),
  // one invitation (correct, remind, revoke)
  club_id: uuid.nullable(), logo_url: link, source: word, reply_message: text, responded_at: at, mail_status: word.nullable(), last_message_at: at, can_remind_at: at,
  // overview and search
  places: oPlaces, more: z.boolean(),
  todo: z.array(row({ kind: word, count: int, club: word, missing: z.union([int, words]), hint: word })).max(500),
  clubs: z.array(row({
    invitation_id: uuid, club_id: uuid.nullable(), name: word, logo_url: link, status: word, source: word, version: int, reply_message: text,
    responded_at: at, mail_status: word.nullable(), last_message_at: at, can_remind_at: at,
    // of the last edition on the same line (previous) only their number
    teams: z.union([int, z.array(row(oTeam)).max(200)]),
    place: word.nullable(), distance_km: z.number().nullable(), invited: z.boolean(),
  })).max(1000),
  tournament: oTournament.nullable(), distance_source: word,
  results: z.array(row({ club_id: uuid.nullable(), name: word.nullable(), result: word, invitation_id: uuid.nullable(), can_remind_at: at })).max(50),
  team: row(oTeam),
};

const oGuestTeam = row({
  ...oTeam,
  // the team area (member-service): what this person may report; a reported team typed by hand has no season
  team_id: uuid, team_season_id: uuid.nullable(), season_name: word.nullable(), sport: word, logo_url: link, can_manage: z.boolean(),
  roster: z.array(oPerson.extend({ jersey_number: int.nullable().optional(), position: word.nullable().optional() })).max(200),
});
const oPage = { tournament: oTournament, invitation: oInvitation.nullable(), teams: z.array(oGuestTeam).max(500), host: oClub, places: oPlaces };
export const guestOutput = {
  ...oTeam, ...oReceipt, ...oCall, ...oPage, team: oGuestTeam,
  invitations: z.array(row(oPage)).max(500),
  /** public_roster: who is not hidden, and how many are. */
  hidden: int,
  state: word, calls: z.array(row(oCall)).max(100), cursor: word.nullable(), without_distance: int, distance_source: word,
};
