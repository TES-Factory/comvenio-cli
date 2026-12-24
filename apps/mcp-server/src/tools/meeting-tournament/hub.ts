import { z } from "zod";

import { isPersonalWrite, play, view } from "./hub-view.ts";
import * as mg from "./management.ts";

// The tournament hub (contract turnier-hub-oberflaeche v2 § 3.2, § 3.5, § 3.14 and v6 § 4): the lines of a series,
// the years before Comvenio, and the playing areas of a tournament. No route reads a single one of them, so a change
// names its series or tournament as well: the preview finds the thing there and shows its name instead of an id.

export const tracks = "cai.turnier.11.tracks";
export const places = "cai.turnier.12.places";
const HISTORY_WRITES = ["history_add", "history_update", "history_delete"];
/** The operations with a preview of hub-preview.ts; the confirmation is bound to its sentence (policies.ts). */
export const isHubWrite = (action: string, operation: string) =>
  isPersonalWrite(action, operation) || action === tracks || action === places || action === mg.series && HISTORY_WRITES.includes(operation);

const EDITION = "tournament_not_found", SERIES = "series_not_found", PLACE = "place_not_found";
const NOT_FOUND: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  [tracks]: { list: SERIES, create: SERIES, update: "track_not_found", delete: "track_not_found" },
  [places]: {
    list: EDITION, create: EDITION, unlink_layout: EDITION, reorder: EDITION, from_layout: "layout_not_found",
    update: PLACE, block: PLACE, unblock: PLACE, delete: PLACE, move: "move_not_found",
  },
  [view]: {
    rankings: "view_series_not_found", chronicle: "view_series_not_found", head_to_head: "comparison_not_found",
    games: "view_tournament_not_found", match: "view_match_not_found", cheer: "view_match_not_found",
  },
  [play]: { table_dispute: "table_not_found", live_read: "own_match_not_found", live: "own_match_not_found" },
  "cai.turnier.15.matches": { live_read: "live_match_not_found" },
  [mg.registration]: { options: "registration_not_found", register: "registration_not_found" },
  "cai.turnier.18.guest": { public_roster: "roster_not_public" },
  [mg.edition]: { create: "edition_source_not_found", update: "edition_or_track_not_found" },
  [mg.series]: { history_list: SERIES, history_add: SERIES, history_update: "history_not_found", history_delete: "history_not_found" },
};
/**
 * The reason of a 404, fixed per operation: the service answers an unknown thing and one of another club with
 * different codes, and which of both it was is nobody's business. undefined: the general sentence.
 */
export const hubNotFound = (action: string, operation: string): string | undefined => NOT_FOUND[action]?.[operation];

// ── Input ─────────────────────────────────────────────────────────────

const uuid = z.string().uuid();
const tournament = { tournament_id: uuid };
const ofSeries = { series_id: uuid };
const filled = (value: object) => Object.keys(value).length > 0;
const unique = (values: string[]) => new Set(values.map((value) => value.toLowerCase())).size === values.length;

const years = z.number().int().min(1).max(10).nullable().optional();
const month = z.number().int().min(1).max(12).nullable().optional();
const rhythm = { title: mg.name(195), every_years: years, month };
const bothOrNone = (v: { every_years?: number | null; month?: number | null }) => (v.every_years == null) === (v.month == null);
const rhythmIssue = { path: ["month"], message: "every_years und month gehören zusammen." };
/** A new line inside the creation of a tournament. */
export const newTrack = z.object(rhythm).strict().refine(bothOrNone, rhythmIssue);
const position = z.number().int().min(0).max(999).optional();

export const thisYear = () => Number(new Intl.DateTimeFormat("en", { timeZone: "Europe/Berlin", year: "numeric" }).format(new Date()));
const past = {
  title: mg.name(195), year: z.number().int().min(1900).refine((year) => year < thisYear(), { message: "Nur vergangene Jahre." }),
  track_id: uuid.nullable().optional(), champion_label: z.string().trim().max(200).nullable().optional(),
  story: z.string().trim().max(500).nullable().optional(), informed: z.boolean().optional(),
};
const informed = (v: { champion_label?: string | null; story?: string | null; informed?: boolean }) => !v.champion_label && !v.story || v.informed === true;
const informedIssue = { path: ["informed"], message: "Zu Sieger und Erinnerung gehört informed: true." };

export const placeName = mg.name(40);
export const PLACE_LIMIT = 60;
const place = { ...tournament, place_id: uuid };

type Grouped = <N extends string, T extends z.ZodRawShape>(operation: N, shape: T) => z.ZodObject<any>;

export function historyInput(grouped: Grouped) {
  const one = { ...ofSeries, history_id: uuid };
  return [
    grouped("history_list", ofSeries),
    grouped("history_add", { ...ofSeries, ...past }).refine(informed, informedIssue),
    grouped("history_update", { ...one, version: mg.version, changes: z.object(past).partial().strict()
      .refine(({ informed: _informed, ...changes }) => filled(changes)).refine(informed, informedIssue) }),
    grouped("history_delete", one),
  ];
}

export function tracksInput(grouped: Grouped) {
  const one = { ...ofSeries, track_id: uuid };
  return [
    grouped("list", ofSeries),
    grouped("list_club", { suggest_until: z.iso.date().optional() }),
    grouped("create", { ...ofSeries, ...rhythm, position }).refine(bothOrNone, rhythmIssue),
    grouped("update", { ...one, version: mg.version, changes: z.object({ ...rhythm, position }).partial().strict().refine(filled) }),
    grouped("delete", one),
  ];
}

export function placesInput(grouped: Grouped) {
  return [
    grouped("list", tournament),
    grouped("create", { ...tournament, places: z.array(z.object({ name: placeName, parent_id: uuid.nullable().optional() }).strict()).min(1).max(PLACE_LIMIT)
      .refine((rows) => unique(rows.map((row) => row.name)), { message: "Jeder Name nur einmal." }) }),
    grouped("from_layout", { ...tournament, layout_id: uuid, layout_version: mg.version,
      item_ids: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,16}$/u)).min(1).max(PLACE_LIMIT).refine((ids) => new Set(ids).size === ids.length).optional() }),
    grouped("unlink_layout", tournament),
    grouped("update", { ...place, version: mg.version, changes: z.object({ name: placeName, parent_id: uuid.nullable() }).partial().strict().refine(filled) }),
    grouped("reorder", { ...tournament, place_ids: z.array(uuid).min(1).max(PLACE_LIMIT).refine(unique) }),
    grouped("block", { ...place, reason: mg.name(200).optional() }),
    grouped("unblock", place), grouped("delete", place),
    grouped("move", { ...tournament, to_place_id: uuid, game_id: uuid.optional(), match_id: uuid.optional(), from_place_id: uuid.optional() })
      .refine((v: Record<string, unknown>) => ["game_id", "match_id", "from_place_id"].filter((key) => v[key] !== undefined).length === 1,
        { path: ["game_id"], message: "Genau eines angeben: game_id (Watten), match_id (Tennis, Fußball) oder from_place_id." }),
  ];
}

// ── Output ────────────────────────────────────────────────────────────

const word = z.string().max(300);
const at = word.nullable();
const int = z.number().int();
const row = <T extends z.ZodRawShape>(shape: T) => z.object(shape).partial().strip();

const oEdition = row({ tournament_id: uuid, status: word, edition: word.nullable(), starts_at: at, preset: word.nullable(), results_state: word }).nullable();
/** A line of a series: its last, running and planned edition, and what the service proposes next. */
const oTrack = {
  id: uuid, series_id: uuid, title: word, every_years: int.nullable(), month: int.nullable(), position: int, version: int,
  last: oEdition, running: oEdition, planned: oEdition, missing_date: z.boolean(), state: word,
  suggestion: row({ date: word, time: word, creatable_from: word, creatable: z.boolean(), copy_from: uuid }).nullable(),
  counts: row({ editions: int, history: int }), series: row({ id: uuid, title: word, sport: word }),
};
export const oTrackRow = row(oTrack);
export const tracksOutput = { ...oTrack, deleted: z.boolean(), tracks: z.array(oTrackRow).max(1000) };

/** A year before Comvenio, for the management alone. */
const oHistory = {
  id: uuid, series_id: uuid, track_id: uuid.nullable(), title: word, year: int, champion_label: word.nullable(),
  story: z.string().max(500).nullable(), version: int, anonymized_at: at,
};
export const historyOutput = { ...oHistory, history: z.array(row(oHistory)).max(1000) };

export const oPlace = row({
  id: uuid, name: word, kind: word, sort_order: int, parent_id: uuid.nullable(), is_blocked: z.boolean(), version: int,
  // Only for the management: the link to the hall plan and the reason of a block.
  object_id: uuid.nullable(), layout_item_id: word.nullable(), block_reason: word.nullable(), busy_game: uuid.nullable(),
});
export const placesOutput = {
  ...oPlace.shape, deleted: z.boolean(), venue_mode: word, places: z.array(oPlace).max(PLACE_LIMIT),
  moved: z.array(row({ game_id: uuid, match_id: uuid, from_place_id: uuid.nullable(), to_place_id: uuid })).max(1000), free_until: at,
};
