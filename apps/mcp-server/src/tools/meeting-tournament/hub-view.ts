import { z } from "zod";

import { namesGame, namesGameIssue, tableGuard } from "./hub-results.ts";

// What everybody, a player and the management read beyond the first view of a tournament (contract turnier-ansicht
// v2 § 3 to § 8, v3 § 1 to § 3): rankings and chronicle of a series, the games of a round, one game with its course,
// a thumb for a side. The service decides by the sign-in what a person sees; no input names a person.

export const view = "cai.turnier.16.view";
export const play = "cai.turnier.12.play";
const PERSONAL: Readonly<Record<string, readonly string[]>> = { [view]: ["cheer", "rankings_objection"], [play]: ["table_dispute"] };
/** What a person changes for themselves, with a preview of hub-preview.ts. */
export const isPersonalWrite = (action: string, operation: string) => PERSONAL[action]?.includes(operation) === true;

const NESTED = ["rankings", "chronicle", "head_to_head", "club_tournaments", "games", "match", "cheer", "rankings_objection"];
/** These answers stand under the name of their operation: `items`, `mine` or `home` mean something else in each. */
export const isNestedView = (operation: string) => NESTED.includes(operation);

const uuid = z.string().uuid();
const tournament = { tournament_id: uuid };
const page = { after: z.number().int().min(0).max(9_999_999_999).optional(), limit: z.number().int().min(1).max(100).optional() };
const scope = { series_id: uuid, track_id: uuid.optional() };
const competition = z.string().regex(/^[a-z0-9_]{1,32}$/u).optional();
const order = z.enum(["titles", "wins", "points"]);
/** A start of one edition: "<tournament id>:<start number>", as rankings and chronicle return it in `ref`. */
const start = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}:[1-9][0-9]{0,3}$/iu);
/** A game as the view names it: table 3 of round 2 is w-2-3, match 5 of a competition b-<key>-5. */
const game = z.string().regex(/^(?:w-[1-9][0-9]{0,8}-[1-9][0-9]{0,8}|b-[a-z0-9_]{1,32}-[1-9][0-9]{0,8})$/u);
const roundNo = z.number().int().min(1).max(64);
type Grouped = <N extends string, T extends z.ZodRawShape>(operation: N, shape: T) => z.ZodObject<any>;

export function viewInput(grouped: Grouped) {
  return [
    grouped("ticker", {
      ...tournament, ...page, kinds: z.array(z.string().regex(/^[a-z_]{1,40}$/u)).min(1).max(40).optional(),
      round: roundNo.optional(), start_no: z.number().int().min(1).max(9999).optional(), highlights: z.boolean().optional(),
    }),
    grouped("rankings", { ...scope, ...page, scope: z.enum(["series", "track"]), competition, order: order.optional() })
      .refine((v: { scope?: string; track_id?: string }) => (v.scope === "track") === (v.track_id !== undefined), { path: ["track_id"], message: "track_id gehört genau zu scope: track." }),
    grouped("chronicle", { ...scope, competition }),
    grouped("head_to_head", { ...scope, a: start, b: start }),
    grouped("club_tournaments", { ...page, status: z.enum(["draft", "open", "running", "finished", "cancelled"]).optional() }),
    grouped("games", { ...tournament, round: roundNo, competition }),
    grouped("match", { ...tournament, ref: game }),
    grouped("cheer", { ...tournament, ref: game, side: z.enum(["home", "away"]).nullable() }),
    grouped("rankings_objection", { object: z.boolean() }),
  ];
}

const side = z.object({ wins: z.number().int().min(0).max(9), points: z.number().int().min(0).max(300) }).strict();
const counter = { home: side.optional(), away: side.optional() };
export const bothSides = (v: { home?: unknown; away?: unknown }) => (v.home === undefined) === (v.away === undefined);
export const bothSidesIssue = { path: ["away"], message: "Ein Gegenergebnis nennt beide Seiten (home und away)." };
/** A result a person disputes, with or without the own one: both sides or none. */
export const tableDispute = (grouped: Grouped) => grouped("table_dispute", { ...tournament, table_no: z.number().int().min(1).max(500), round: z.number().int().min(1).max(20).optional(), ...tableGuard, ...counter })
  .refine(bothSides, bothSidesIssue).refine(namesGame, namesGameIssue);
