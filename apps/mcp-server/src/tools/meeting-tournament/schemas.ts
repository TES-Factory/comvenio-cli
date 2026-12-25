import * as mg from "./management.ts";
import { z } from "zod";
import { ageKey, clubsInput, clubsOutput, guestInput, guestOutput } from "./clubs.ts";
import { BOOKING_CHOICES } from "./booking.ts";
import * as adds from "./hub-edition.ts";
import { bookingGuard, namesGame, namesGameIssue, resultGuard, tableGuard, undoesByCorrection, undoesIssue, writerGuard } from "./hub-results.ts";
import { bothSides, bothSidesIssue, tableDispute, viewInput } from "./hub-view.ts";
import { historyInput, historyOutput, oPlace, oTrackRow, placesInput, placesOutput, tracksInput, tracksOutput } from "./hub.ts";
import { capability, ceremonyControl, ceremonyMode, ceremonyOrder, ceremonyPlan, place, publicCeremony, viewerPermissions } from "./ceremony.ts";
import { activeLiveScore, liveGoals, livePair, liveScoreFields, liveSet } from "@comvenio/connector-contracts";

import { isIanaTimeZone } from "../event-plan/calendar.ts";
import type { K9ActionId, K9ActionSchemaContract } from "./types.ts";

const uuid = z.string().uuid();
const short = z.string().trim().min(1).max(300);
const text = z.string().max(30_000);
const dateTime = z.string().datetime({ offset: true });
const timezone = z.string().min(3).max(100).refine(isIanaTimeZone, "IANA-Zeitzone erforderlich.");
const confirmation = z.object({ preview_id: uuid, confirmation_token: z.string().min(32).max(256) }).strict();
/** Whether the place bookings of the deleted matches are cancelled (the default of the service) or stay. */
const booking = z.enum(BOOKING_CHOICES).optional();
const pagination = { limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).default(0) } as const;

const forbiddenKey = /(?:token|secret|password|credential|authorization|local[_-]?path|file[_-]?path|frontend[_-]?base)/iu;
function containsForbidden(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsForbidden);
  if (value !== null && typeof value === "object") return Object.entries(value).some(([key, entry]) => forbiddenKey.test(key) || containsForbidden(entry));
  return false;
}
const safeObject = z.record(z.string().min(1).max(100), z.json()).refine((value) => !containsForbidden(value), "Secrets und lokale Pfade sind nicht zulässig.");
const club = { club_id: uuid } as const;
const grouped = <N extends string, T extends z.ZodRawShape>(operation: N, shape: T) => z.object({ ...club, operation: z.literal(operation), ...shape, confirmation: confirmation.optional() }).strict();
const single = <T extends z.ZodRawShape>(shape: T) => z.object({ ...club, ...shape, confirmation: confirmation.optional() }).strict();
const union = (items: [z.ZodObject<any>, z.ZodObject<any>, ...z.ZodObject<any>[]]) => z.discriminatedUnion("operation", items);
const contract = (input: z.ZodType): K9ActionSchemaContract => ({ input, output: z.json() });
const entityBody = (name: string) => ({ [name]: safeObject } as Record<string, typeof safeObject>);

const protocolPhase = z.enum(["preparation_open", "preparation_admin", "agenda_finished", "in_progress", "finalized", "protocol_generation", "pending_approval", "published"]);

const meetingSeries = union([
  grouped("list", { ...pagination }), grouped("show", { series_id: uuid }), grouped("create", entityBody("series")),
  grouped("update", { series_id: uuid, changes: safeObject }), grouped("delete", { series_id: uuid }),
]);
const meetingProtocol = union([
  grouped("list", { department_id: uuid.optional(), ...pagination }), grouped("show", { protocol_id: uuid }), grouped("create", entityBody("protocol")),
  grouped("update", { protocol_id: uuid, changes: safeObject }), grouped("delete", { protocol_id: uuid }), grouped("advance", { protocol_id: uuid, expected_status: protocolPhase.optional() }),
  grouped("revert", { protocol_id: uuid }), grouped("updates", { protocol_id: uuid, since: dateTime.optional() }), grouped("validation", { protocol_id: uuid }),
  grouped("publish", { protocol_id: uuid }),
]);
const meetingAgenda = union([
  grouped("list", { protocol_id: uuid }), grouped("show", { agenda_item_id: uuid }), grouped("create", { protocol_id: uuid, agenda_item: safeObject }),
  grouped("update", { agenda_item_id: uuid, changes: safeObject }), grouped("delete", { agenda_item_id: uuid }),
  grouped("reorder", { protocol_id: uuid, agenda_item_ids: z.array(uuid).min(1).max(300) }),
  grouped("start", { protocol_id: uuid, agenda_item_id: uuid }), grouped("complete", { protocol_id: uuid, agenda_item_id: uuid, result: safeObject.optional() }),
  grouped("skip", { protocol_id: uuid, agenda_item_id: uuid, reason: short.optional() }), grouped("approve", { agenda_item_id: uuid }),
  // "Weiter" in one call (meeting-flow v2 section 1): end the running item, start the next.
  grouped("next", {
    protocol_id: uuid, expected_current_item_id: uuid.nullable(),
    close_status: z.enum(["closed", "ongoing", "monitoring"]).optional(), next_item_id: uuid.nullable().optional(),
  }),
]);
const meetingNotes = union([
  grouped("list", { agenda_item_id: uuid }), grouped("list_protocol", { protocol_id: uuid }), grouped("create", { note: safeObject }),
  grouped("update", { note_id: uuid, changes: safeObject }), grouped("delete", { note_id: uuid }),
]);
const meetingParticipants = union([
  grouped("list", { protocol_id: uuid }), grouped("add", { protocol_id: uuid, participant: safeObject }), grouped("update", { participant_id: uuid, changes: safeObject }),
  grouped("remove", { participant_id: uuid }), grouped("validate", { participant_id: uuid }), grouped("unvalidate", { participant_id: uuid }),
]);
// Voting options and votes in the exact body of the meeting-service (schemas/meeting_voting_option.py,
// schemas/vote.py). Decision and club are set by the connector: the service validates them in the
// body before the route sets them, so an option without them was refused (demo-data gap 4).
const votingOption = z.object({ label: short }).strict();
const proxyNote = z.string().trim().min(1).max(500);
const proxyVote = z.object({ voting_option_id: uuid, voter_user_id: uuid.optional(), voter_participant_id: uuid.optional() }).strict();
// Exactly one of the two ids: the service replaces earlier proxy votes by both, so two ids could
// name two persons and overwrite the votes of the second one.
const namesVoter = (vote: { voter_user_id?: string; voter_participant_id?: string }) => (vote.voter_user_id !== undefined) !== (vote.voter_participant_id !== undefined);
const voterRequired = "Genau eines von voter_user_id oder voter_participant_id nennt, für wen abgestimmt wird.";
const voterName = z.string().trim().min(1).max(200);
// The service books one vote per list entry: a repeated option or person counted twice.
const distinct = <T>(items: readonly T[], key: (item: T) => string) => new Set(items.map(key)).size === items.length;
const meetingDecisions = union([
  grouped("create", { agenda_item_id: uuid, protocol_id: uuid, decision: safeObject }), grouped("agenda", { decision_id: uuid }), grouped("update", { decision_id: uuid, changes: safeObject }),
  grouped("cancel", { decision_id: uuid, cancel_reason: short }), grouped("option_add", { decision_id: uuid, option: votingOption }),
  grouped("options_add", { decision_id: uuid, options: z.array(votingOption).min(1).max(100) }), grouped("promote", { decision_id: uuid, resolution_number: short }),
]);
const meetingVoting = union([
  grouped("open", { decision_id: uuid }), grouped("close", { decision_id: uuid }), grouped("results", { decision_id: uuid }),
  grouped("eligible", { decision_id: uuid }), grouped("tally", { decision_id: uuid, option_id: uuid, count: z.number().int().min(0), increment: z.boolean().default(false) }),
]);
const meetingVote = union([
  grouped("cast", { decision_id: uuid, vote: z.object({ voting_option_id: uuid, voter_name: voterName.optional() }).strict() }),
  grouped("cast_bulk", { decision_id: uuid, voting_option_ids: z.array(uuid).min(1).max(100).refine((ids) => distinct(ids, (id) => id.toLowerCase()), "Jede Option nur einmal.") }),
  grouped("proxy", { decision_id: uuid, proxy_vote: proxyVote.extend({ voter_name: voterName.optional(), proxy_note: proxyNote.optional() }).strict().refine(namesVoter, voterRequired) }),
  grouped("proxy_bulk", {
    decision_id: uuid,
    proxy_votes: z.array(proxyVote.refine(namesVoter, voterRequired)).min(1).max(500)
      .refine((votes) => distinct(votes, (v) => `${(v.voter_user_id ?? v.voter_participant_id ?? "").toLowerCase()}:${v.voting_option_id.toLowerCase()}`), "Jede Person nur einmal je Option."),
    proxy_note: proxyNote.optional(),
  }),
  grouped("option_retract", { decision_id: uuid, option_id: uuid }), grouped("retract", { decision_id: uuid }),
]);
const meetingResolution = union([
  grouped("list", { department_id: uuid.optional(), category: short.optional(), valid_only: z.boolean().default(false), ...pagination }),
  grouped("list_protocol", { protocol_id: uuid }), grouped("show", { resolution_id: uuid }), grouped("history", { resolution_id: uuid }),
  grouped("create", { resolution: safeObject }), grouped("update", { resolution_id: uuid, changes: safeObject }), grouped("approve", { resolution_id: uuid }),
  grouped("decline", { resolution_id: uuid, reason: text.optional() }), grouped("delete", { resolution_id: uuid }),
]);
const meetingEntry = union([
  grouped("list", { protocol_id: uuid }), grouped("show", { entry_id: uuid }), grouped("show_agenda", { agenda_item_id: uuid }),
  grouped("create", { agenda_item_id: uuid, entry: safeObject }), grouped("update", { entry_id: uuid, changes: safeObject }), grouped("delete", { entry_id: uuid }),
]);
const meetingAttachment = union([
  grouped("list", { entry_id: uuid }), grouped("add", { entry_id: uuid, file_id: uuid, title: short.optional() }), grouped("remove", { attachment_id: uuid }),
]);

const tournamentSeriesCreate = single({ series: safeObject });
const tournamentParticipant = single({
  tournament_id: uuid, name: short, participant_kind: z.enum(["team", "individual", "pair"]).default("team"),
  registration_status: z.enum(["pending", "confirmed", "withdrawn", "rejected"]).default("confirmed"), seed: z.number().int().min(1).max(10_000).optional(), member_id: uuid.optional(),
});
const tournamentMatches = single({ tournament_id: uuid, timezone: timezone.default("Europe/Berlin"), limit: z.number().int().min(1).max(500).default(100) });
// tournament-service app/schemas/draw_session.py TournamentDrawSessionCreate (Turnier-Analyse D5):
// the strategies of TournamentDrawStrategyEnum; the presentation fields of the draw show stay out.
const drawFixedAssignment = z.object({
  participant_id: uuid, group_key: z.string().trim().min(1).max(10).optional(), bracket_slot: z.number().int().min(0).max(1_023).optional(),
}).strict().refine((value) => (value.group_key === undefined) !== (value.bracket_slot === undefined), "Genau eines von group_key oder bracket_slot angeben.");
const knockoutConfig = z.object({
  qualified_per_group: z.number().int().min(1).max(32).optional(), play_all_placements: z.boolean().optional(), third_place_match: z.boolean().optional(),
  ko_round_order: z.array(z.enum(["placement", "semifinal", "third_place", "final"])).max(4).optional(), placement_mode: z.enum(["cross", "direct"]).optional(),
}).strict();
const drawPlan = z.object({
  strategy: z.enum(["bracket", "groups", "round_robin", "manual"]), group_count: z.number().int().min(1).max(32).optional(),
  random_seed: z.string().trim().min(1).max(80).optional(), fixed_assignments: z.array(drawFixedAssignment).max(1_000).optional(),
  double_round: z.boolean().optional(), auto_separate_same_club: z.boolean().optional(), knockout_config: knockoutConfig.optional(),
}).strict();


// Turnier-Kern v2 (/v2): typed inputs, no free objects.
const turnierStatus = z.enum(["draft", "open", "running", "finished", "cancelled"]);
const turnierSettings = z.object({
  round_count: z.number().int().min(1).max(20).optional(),
  games_per_match: z.number().int().min(1).max(9).optional(),
  target_points: z.number().int().min(5).max(30).optional(),
  tense_at: z.number().int().min(1).max(29).optional(),
  draw: z.enum(["random_avoid_repeat", "random", "manual"]).optional(),
  bye_result: z.object({ wins: z.number().int().min(0).max(9), points: z.number().int().min(0).max(270) }).strict().nullable().optional(),
  ranking: z.array(z.enum(["points", "wins", "diff", "matches_won"])).min(1).max(4).optional(),
  penalty_rule_break: z.number().int().min(1).max(10).optional(),
  penalty_tense: z.number().int().min(1).max(10).optional(),
  // Penalty rules per tournament (contract watten-penalty-rules v1); fixed once the tournament runs.
  tense_bid_rule: z.enum(["game_lost", "penalty"]).optional(),
  overbid_rule: z.enum(["reject", "game_lost", "penalty"]).optional(),
  tense_penalty_hand: z.enum(["played", "void"]).optional(),
  overbid_game_value: z.enum(["bid", "before_bid"]).optional(),
  prizes: z.array(z.number().int().min(0).max(1_000_000)).max(20).optional(),
  entry_fee: z.number().int().min(0).max(100_000).nullable().optional(),
}).strict();
// Tennis settings (contract tennis-core v1, section 4); the service names parts of later build steps.
const tennisSettings = z.object({
  scoring: z.object({
    best_of: z.union([z.literal(1), z.literal(3), z.literal(5)]).optional(), set_games: z.union([z.literal(4), z.literal(6)]).optional(),
    final_set: z.enum(["set", "match_tiebreak"]).optional(), match_tiebreak_to: z.union([z.literal(7), z.literal(10)]).optional(), no_ad: z.boolean().optional(),
  }).strict().optional(),
  draw: z.object({
    seeds: z.union([z.literal("auto"), z.number().int().min(0).max(32)]).optional(), seed_source: z.enum(["manual", "series_ranking"]).optional(),
    byes: z.enum(["top_seeds", "random", "manual"]).optional(), seed_protection: z.enum(["top2_final", "top4_semis"]).optional(),
  }).strict().optional(),
  knockout: z.object({
    third_place: z.boolean().optional(), consolation: z.enum(["none", "first_round_losers", "first_match_losers"]).optional(),
    placement: z.enum(["shared", "play_off", "top4"]).optional(),
  }).strict().optional(),
  // Groups (tennis-core v3): league = one group; advance and crossover only before a knockout.
  groups: z.object({
    count: z.number().int().min(1).max(16).optional(), advance: z.number().int().min(1).max(4).optional(), crossover: z.boolean().optional(),
    ranking: z.union([z.literal("tennis_standard"), z.array(z.enum(["wins", "sets_diff", "sets_ratio", "games_diff", "games_ratio", "head_to_head"])).min(1).max(6)]).optional(),
    allocation: z.enum(["snake", "rows", "random", "manual"]).optional(), placement: z.enum(["shared", "per_group", "overall"]).optional(),
  }).strict().optional(),
  // Schleiferl (tennis-core v5): single players, new pairs every round, ranking per person.
  schleiferl: z.object({
    rounds: z.number().int().min(1).max(12).optional(), play: z.enum(["doubles", "singles"]).optional(),
    match: z.object({ mode: z.enum(["first_to", "fixed_games"]).optional(), games: z.number().int().min(3).max(12).optional() }).strict().optional(),
    avoid_repeat: z.enum(["partner", "partner_and_opponent"]).optional(), mixed: z.enum(["off", "prefer", "required"]).optional(),
    sit_out_score: z.enum(["none", "average", "win"]).optional(),
    ranking: z.array(z.enum(["wins", "games_diff", "games_won", "points"])).min(1).max(4).optional(),
    courts: z.number().int().min(1).max(64).nullable().optional(),
  }).strict().optional(),
  walkover_score: z.array(z.tuple([z.number().int().min(0).max(7), z.number().int().min(0).max(7)])).min(1).max(3).nullable().optional(),
  prizes: z.array(z.number().int().min(0).max(1_000_000)).max(20).optional(),
  entry_fee: z.number().int().min(0).max(100_000).nullable().optional(),
}).strict();
// Football (fussball-core v1): points, ranking per tournament, knockout tiebreak; groups without own ranking.
const footballGoals = z.number().int().min(0).max(99);
const footballSettings = z.object({
  points: z.object({ win: z.number().int().min(0).max(5).optional(), draw: z.number().int().min(0).max(5).optional(), loss: z.number().int().min(0).max(5).optional() }).strict().optional(),
  ranking: z.array(z.enum(["points", "goal_difference", "goals_for", "head_to_head", "wins"])).min(1).max(5).optional(),
  knockout_tiebreak: z.enum(["penalties", "extra_time", "extra_time_penalties"]).optional(),
  walkover_score: z.tuple([footballGoals, footballGoals]).optional(),
  groups: z.object({
    count: z.number().int().min(1).max(16).optional(), advance: z.number().int().min(1).max(4).optional(), crossover: z.boolean().optional(),
    allocation: z.enum(["snake", "rows", "random", "manual"]).optional(), placement: z.enum(["shared", "per_group", "overall"]).optional(),
  }).strict().optional(),
  draw: z.object({
    seeds: z.union([z.literal("auto"), z.number().int().min(0).max(32)]).optional(),
    byes: z.enum(["top_seeds", "random", "manual"]).optional(), seed_protection: z.enum(["top2_final", "top4_semis"]).optional(),
  }).strict().optional(),
  knockout: z.object({ third_place: z.boolean().optional(), placement: z.enum(["shared", "play_off", "top4"]).optional() }).strict().optional(),
  prizes: z.array(z.number().int().min(0).max(1_000_000)).max(20).optional(),
  entry_fee: z.number().int().min(0).max(100_000).nullable().optional(),
}).strict();
const turnierAnySettings = z.union([turnierSettings, tennisSettings, footballSettings]);
// Group A..P (groups.count up to 16); group rounds count before the knockout rounds.
const groupName = z.string().regex(/^[A-P]$/u);
const matchPhase = z.enum(["knockout", "group", "schleiferl"]);
const matchRound = z.number().int().min(1).max(64);
// Games and points 0..250: a long match tiebreak (100:98) passes (tennis-core v2 Ä9).
const tennisPoints = z.number().int().min(0).max(250);
const tennisSet = z.object({
  home: tennisPoints, away: tennisPoints, tiebreak: z.tuple([tennisPoints, tennisPoints]).optional(), match_tiebreak: z.boolean().optional(),
}).strict();
const tennisResultInput = {
  type: z.enum(["played", "walkover", "retired", "no_show", "no_contest"]).optional(), winner: z.enum(["home", "away"]).optional(),
  sets: z.array(tennisSet).max(5).optional(),
  retired_at: z.object({ set_no: z.number().int().min(1).max(5).optional(), home: tennisPoints, away: tennisPoints }).strict().optional(),
  // Football (fussball-core v1): goals, extra time and penalties, each {home, away}.
  goals: z.object({ home: footballGoals, away: footballGoals }).strict().optional(),
  extra_time: z.object({ home: footballGoals, away: footballGoals }).strict().optional(),
  penalties: z.object({ home: footballGoals, away: footballGoals }).strict().optional(),
};
// user_id: the person's account; it then acts for this entry (report a result, tennis-core v2 Ä13).
// gender only for mixed pairs (turnier-rahmen v3): f, m or d, optional.
const turnierGender = z.enum(["f", "m", "d"]);
const turnierMember = z.object({ name: mg.displayName, member_id: uuid.nullable().optional(), user_id: uuid.nullable().optional(), gender: turnierGender.nullable().optional() }).strict();
const turnierEntry = z.object({
  name: mg.name(200), start_no: z.number().int().min(1).max(9999).optional(),
  // Without kind the service decides: Watten takes pair, tennis the kind of the competition (tennis-core v2).
  kind: z.enum(["pair", "team", "single"]).optional(), members: z.array(turnierMember).max(12).optional(),
  // Competition of the tournament (turnier-rahmen v1); without it the entry belongs to `main`.
  competition_id: uuid.nullable().optional(),
}).strict().refine(e => e.kind !== "pair" || validPair(e));
function validPair(e: { kind?: string; members?: { user_id?: string | null }[] }) {
  return (!e.kind || e.kind === "pair") && !!e.members && [0, 2].includes(e.members.length) && !e.members.some(m => m.user_id);
}
const statusTarget = {
  tournament_id: uuid, entry_id: uuid, expected_version: mg.version.optional(),
  expected_status: z.enum(["confirmed", "withdrawn", "waiting_partner", "waitlist"]).optional(),
};
const versionedStatus = (v: { expected_version?: number; expected_status?: string }) =>
  (v.expected_version === undefined) === (v.expected_status === undefined);
// Frame settings (turnier-rahmen v1): who enters results; locked once the tournament runs.
const turnierFrameSettings = z.object({ result_entry: z.enum(["organizer", "report_confirm", "report_final"]).nullable().optional() }).strict();
const turnierEntryKind = z.enum(["pair", "team", "single"]);
const turnierSide = z.object({ wins: z.number().int().min(0).max(9), points: z.number().int().min(0).max(300) }).strict();
const turnierTournament = { tournament_id: uuid } as const;
// View settings (turnier-ansicht v1): levels, short names, name periods in years.
const viewVisibility = z.enum(["admins", "members", "public"]);
const viewSlug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/);
const retentionYears = z.number().int().min(0).max(20).nullable();
const retention = z.object({ winners: retentionYears.optional(), others: retentionYears.optional() });
const revealMode = z.enum(["manual", "on_finish"]);
const resultOptions = { results_hidden: z.boolean().optional(), reveal_mode: revealMode.optional() };
const runTarget = { ...turnierTournament, reveal_run: uuid };
const dayOptions = {
  auto_assign_places: z.boolean().optional(), match_duration_minutes: z.int().min(1).max(480).nullish(),
  break_minutes: z.int().min(0).max(180).optional(), public_table_stats: z.boolean().optional(), public_day_plan: z.boolean().optional(),
  names_retention: retention.strict().nullish(),
};
const goalsInput = liveGoals.strict();
const liveScore = {
  match_id: uuid, ...livePair,
  sets: z.array(liveSet.strict()).min(1).max(5).optional(),
  regular: goalsInput.optional(), period: liveScoreFields.period.optional(), minute: liveScoreFields.minute,
  extra_time: goalsInput.nullish(), penalties: goalsInput.nullish(),
};
const isFootball = (value: Record<string, unknown>) =>
  ["regular", "period", "minute", "extra_time", "penalties"].some((key) => value[key] !== undefined);
/** Exactly one complete score: the sets, or the regular goals with their period. */
const oneScore = (value: Record<string, unknown>) => value.sets ? !isFootball(value) : !!value.regular && !!value.period;
const playerLiveInput = grouped("live", liveScore).refine(oneScore, "Sätze oder regulären Spielstand und Spielphase angeben.");
const liveInput = grouped("live", { ...liveScore, confirm: z.literal(true).optional() }).refine(
  (value) => value.confirm ? !isFootball(value) && !value.sets : oneScore(value),
  "Sätze oder regulären Spielstand und Spielphase angeben. Zum Zurücksetzen nur confirm: true mit Lauf und Version senden.",
);
// One scoresheet entry. kind "violation" reports a rule break: side is the side that broke the
// rule, the service books the tournament's consequence for the opponent (watten-penalty-rules v1).
const sheetEntryInput = {
  scoresheet_id: uuid, side: z.enum(["home", "away"]), points: z.number().int().min(-30).max(30).optional(),
  kind: z.enum(["game", "penalty", "correction", "violation"]).default("game"), note: z.string().trim().max(200).optional(),
  rule: z.enum(["tense_bid", "overbid"]).optional(), value_before: z.number().int().min(2).max(30).optional(), ...bookingGuard,
} as const;
const guardedGame = { game_id: uuid, ...writerGuard };
const guardedTable = { ...turnierTournament, table_no: z.number().int().min(1).max(500), round: z.number().int().min(1).max(20).optional(), ...tableGuard };
// Outputs of the v2 core: typed and stripped (ratchet BUG da6abb50). A critical operation
// answers first with the confirmation preview of AgendaActionPolicy, so every output also
// carries its typed form.
const oStr = z.string().max(300);
const oText = z.string().max(4000);
const oInt = z.number().int();
const results_state = z.enum(["hidden", "partial", "open"]);
const resultsVisibility = {
  results_state, results_hidden: z.boolean(), reveal_step: oInt.nonnegative(), revealed_at: oStr.nullable(), cache_generation: oInt.nonnegative(),
};
const my_points = z.array(z.object({ competition: oStr, start_no: oInt, points: oInt.nullable() }));
const personalResults = { ...resultsVisibility, my_points };
const engagement = z.object({ tips: z.boolean(), reactions: z.boolean(), cheers: z.boolean() }).partial();
const round_schedule = z.array(z.object({ round: oInt, starts_at: oStr, status: oStr }));
const oSide = z.object({ wins: oInt, points: oInt }).strip();
const oResult = z.object({ home: oSide, away: oSide.nullable() }).strip();
const oSettings = z.object({
  round_count: oInt, games_per_match: oInt, target_points: oInt, tense_at: oInt, bye_result: oSide.nullable(),
  draw: z.union([oStr, z.object({ seeds: z.union([oStr, oInt]), seed_source: oStr, byes: oStr, seed_protection: oStr }).partial().strip()]),
  scoring: z.object({ best_of: oInt, set_games: oInt, final_set: oStr, match_tiebreak_to: oInt, no_ad: z.boolean() }).partial().strip(),
  knockout: z.object({ third_place: z.boolean(), consolation: oStr, placement: oStr }).partial().strip(),
  groups: z.object({ count: oInt, advance: oInt, crossover: z.boolean(), ranking: z.union([oStr, z.array(oStr).max(6)]), allocation: oStr, placement: oStr }).partial().strip(),
  schleiferl: z.object({
    rounds: oInt, play: oStr, match: z.object({ mode: oStr, games: oInt }).partial().strip(), avoid_repeat: oStr, mixed: oStr,
    sit_out_score: oStr, ranking: z.array(oStr).max(4), courts: oInt.nullable(),
  }).partial().strip(),
  walkover_score: z.union([z.array(z.array(oInt).max(2)).max(5), z.array(oInt).max(2)]).nullable(),
  points: z.object({ win: oInt, draw: oInt, loss: oInt }).partial().strip(), knockout_tiebreak: oStr,
  ranking: z.array(oStr).max(10), penalty_rule_break: oInt, penalty_tense: oInt,
  tense_bid_rule: oStr, overbid_rule: oStr, tense_penalty_hand: oStr, overbid_game_value: oStr, prizes: z.array(oInt).max(20), entry_fee: oInt.nullable(),
}).partial().strip();
const oEntry = z.object({
  id: uuid, start_no: oInt.nullable(), label: oStr.nullable(), name: oStr, kind: oStr, status: oStr,
  can_complete: z.boolean(), can_split: z.boolean(),
  members: z.array(z.object({ name: oStr, person_ref: uuid.nullable().optional(), member_id: uuid.nullable().optional(), role: oStr.optional(), confirmed_at: oStr.nullable().optional(), gender: oStr.nullable().optional() }).strip()).max(12),
  competition_id: uuid.nullable(),
  // turnier-ansicht v1, 1.3: whether the name is hidden (never who objected); the hide_name answer names the entry by entry_id.
  hide_name: z.boolean(), hidden_by_manager: z.boolean(), entry_id: uuid,
  // Only for the management: another entry of the same competition has this name too.
  same_name: z.boolean(),
}).partial().strip();
const oCompetitionFields = {
  id: uuid.nullable(), key: oStr, title: oStr, format: oStr, entry_kind: oStr, settings: oSettings, position: oInt, entries_count: oInt,
} as const;
const oCompetition = z.object(oCompetitionFields).partial().strip();
const oFrameSettings = z.object({ result_entry: oStr.nullable() }).partial().strip();
const oInvitationFields = {
  invitation_id: uuid, label: oStr.nullable(), competition_id: uuid.nullable(), expires_at: oStr.nullable(), revoked_at: oStr.nullable(), uses: oInt, max_uses: oInt,
} as const;
// The token is shown once on creation, for the management to hand out; the service keeps its hash.
const oInvitation = z.object({ ...oInvitationFields, token: z.string().min(20).max(200) }).partial().strip();
const oRegSettings = z.object({ open: z.boolean(), entry_mode: oStr, max_entries: oInt.nullable(), closes_at: oStr.nullable(), partner_mode: oStr }).partial();
const oSolo = z.object({ id: uuid, competition_id: uuid.nullable(), person_kind: z.enum(["account", "guest", "unavailable"]), display_name: oStr, status: oStr, entry_id: uuid.nullable(), created_at: oStr.nullable() }).partial().strip();
const oRegistration = {
  tournament_id: uuid, title: oStr, status: oStr, starts_at: oStr.nullable(), venue: oStr.nullable(), entry_fee: oInt.nullable(),
  open: z.boolean(), closes_at: oStr.nullable(), max_entries: oInt.nullable(), places_taken: oInt, places_free: oInt.nullable(),
  teams_confirmed: oInt, teams_waiting_partner: oInt, solos_open: oInt, waitlist: oInt, partner_mode: oStr, entry_mode: oStr,
} as const;
const oRound = z.object({
  id: uuid, number: oInt, label: oStr, status: oStr, draw_mode: oStr, random_seed: oInt.nullable(), repeat_count: oInt, games_reported: oInt, games_total: oInt, games_confirmed: oInt,
}).partial().strip();
const oTeamRef = z.object({ label: oStr.nullable(), entry_id: uuid, start_no: oInt.nullable(), name: oStr.nullable() }).partial().strip();
// turnier-ansicht v7 §1.1 no. 1: rules of the own Watten game in hidden mode; anything else is dropped.
const oOwnRules = z.object({
  games_per_match: oInt, target_points: oInt, tense_at: oInt, penalty_rule_break: oInt, penalty_tense: oInt,
  tense_bid_rule: oStr, overbid_rule: oStr, tense_penalty_hand: oStr, overbid_game_value: oStr,
}).partial().strip();
const oGame = z.object({
  confirmed_by_role: oStr.nullable(), writer_gen: oInt, result_version: oInt, writer: oStr.nullable(), place_id: uuid.nullable(), place_name: oStr.nullable(),
  id: uuid, round: oInt.nullable(), table_no: oInt, home: oTeamRef, away: oTeamRef.nullable(), is_bye: z.boolean(),
  result: oResult.nullable(), result_source: oStr.nullable(), status: oStr, label: oStr,
  claimed: z.boolean(), writer_name: oStr.nullable(), claimed_at: oStr.nullable(), changed: z.boolean(), replayed: z.boolean(),
  // watten-result-entry v1: the reporting side and the other side's dispute (status may be "disputed").
  reported_side: oStr.nullable(),
  dispute: z.object({ by_side: oStr, result: oResult.nullable(), at: oStr }).partial().strip().nullable(),
  rules: oOwnRules,
}).partial().strip();
const oTournament = {
  age_class: oStr.nullable(), age_key: oStr.nullable(), live_scores: oStr, venue_mode: oStr, track_id: uuid.nullable(),
  places: z.array(oPlace).max(60), layout_id: uuid.nullable(), layout_version: oInt.nullable(), preset: oStr.nullable(), copied_from: uuid.nullable(),
  // The line made together with the tournament (create with `track`).
  track: oTrackRow.nullable(),
  ...resultsVisibility, reveal_mode: revealMode, reveal_run: uuid, reveal_steps: oInt.nonnegative(), engagement, round_schedule,
  ...dayOptions, names_retention: retention.nullable(),
  id: uuid, club_id: uuid, title: oStr, sport: oStr, format: oStr, status: oStr, allowed_next: z.array(oStr).max(10), settings: oSettings,
  series_id: uuid.nullable(), starts_at: oStr.nullable(), venue: oStr.nullable(), notes: oText.nullable(), is_public: z.boolean(),
  current_round: oInt, version: oInt, created_at: oStr.nullable(), round: oInt, pairings_missing: z.boolean(),
  editable_fields: z.array(oStr), pair_competition_ids: mg.pairIds, registration: oRegSettings,
  frame_settings: oFrameSettings, competitions: z.array(oCompetition).max(50),
  // View fields (turnier-ansicht v1, 1.2).
  visibility: oStr, public_names: oStr, names_informed_at: oStr.nullable(), slug: oStr.nullable(),
  video: z.object({ provider: oStr, id: oStr }).partial().strip().nullable(), edition: oStr.nullable(),
  finished_at: oStr.nullable(), anonymized_at: oStr.nullable(),
} as const;
const oTournamentObject = z.object(oTournament).partial().strip();
const oPreview = {
  confirmation_required: z.boolean(),
  preview: z.object({
    preview_id: uuid, confirmation_token: z.string().min(32).max(512), action_id: oStr, operation: oStr, subject: oStr, summary: oText, expires_at: oStr,
    effects: z.array(z.object({
      type: oStr, risk_class: oStr, enabled: z.boolean(), recoverable: z.boolean(), operation: oStr,
      value: z.object({ status: oStr.nullable() }).partial().strip(),
    }).partial().strip()).max(20),
  }).partial().strip(),
} as const;
const oSheet = {
  writer_gen: oInt, result_version: oInt,
  id: uuid, game_id: uuid.nullable(), partie_no: oInt, home_label: oStr, away_label: oStr, target_points: oInt, tense_at: oInt, status: oStr,
  winner: oStr.nullable(), score: z.object({ home: oInt, away: oInt }).strip(), tense: z.object({ home: z.boolean(), away: z.boolean() }).strip(),
  needed: z.object({ home: oInt, away: oInt }).strip(), finished: z.boolean(),
  entries: z.array(z.object({ seq: oInt, side: oStr, points: oInt, kind: oStr, note: oStr.nullable(), rule: oStr.nullable(),
    client_entry_id: uuid.nullable(), undoes_seq: oInt.nullable() }).partial().strip()).max(500),
  replayed: z.boolean(), result_source: oStr.nullable(), place_id: uuid.nullable(), place_name: oStr.nullable(),
  game_result: oResult.nullable(), game_status: oStr,
  violation: z.object({ rule: oStr, booked_side: oStr, booked_kind: oStr, booked_points: oInt, hand: oStr.nullable() }).partial().strip().nullable(),
} as const;
const oSheetObject = z.object(oSheet).partial().strip();
const oPodium = z.object({ label: oStr.nullable(), start_no: oInt, rank: oInt, name: oStr.nullable(), points: oInt, wins: oInt, prize: oInt.nullable() }).partial().strip();
const oSeries = {
  archived_at: oStr.nullable(), lifecycle: mg.lifecycle,
  id: uuid, title: oStr, sport: oStr, description: oText.nullable(),
  // View settings (turnier-ansicht v1, 1.1) and the editions due for anonymisation (7.3).
  visibility: oStr, names_retention: z.object({ winners: oInt.nullable(), others: oInt.nullable() }).partial().strip(),
  ranking_order: oStr, history_ids: z.array(uuid).max(1000),
  appearance: oStr, cover_file_id: uuid.nullable(), slug: oStr.nullable(), version: oInt, anonymize_due: z.array(uuid).max(500),
  honor_roll: z.array(z.object({
    results_state, tournament_id: uuid, title: oStr, status: oStr, starts_at: oStr.nullable(),
    podium: z.array(z.object({
      rank: oInt, group: oStr.nullable(), name: oStr.nullable(), prize: oInt.nullable(),
      totals: z.object({ points: oInt, wins: oInt, diff: oInt, matches_won: oInt }).partial().strip(),
    }).partial().strip()),
  }).partial().strip()).max(500),
} as const;
const oRow = z.object({
  label: oStr.nullable(),
  entry_id: uuid, name: oStr, start_no: oInt, status: oStr, points: oInt, wins: oInt, points_against: oInt, matches: oInt, matches_won: oInt,
  byes: oInt, diff: oInt, rank: oInt, rank_shared: z.boolean(), note: oStr,
  // Tennis (tennis-core v1): shared places run from rank to rank_to; before the end how far an entry came.
  rank_to: oInt, prize: oInt.nullable(), competition_id: uuid, reached_round: oInt, out: z.boolean(),
  // main or consolation (tennis-core v6): the consolation has its own placement.
  bracket: oStr,
  // Tennis groups (tennis-core v3): the table of a group before the end, the group with per_group.
  group: oStr, complete: z.boolean(), played: oInt, losses: oInt, sets_won: oInt, sets_lost: oInt, games_won: oInt, games_lost: oInt,
  // Schleiferl (tennis-core v5): pauses, draws and the values after pause scoring (two decimals).
  sat_out: oInt, draws: oInt, goals_for: oInt, goals_against: oInt,
  score: z.object({ wins: z.number(), games_won: z.number(), games_lost: z.number(), games_diff: z.number(), points: z.number() }).partial().strip(),
  per_round: z.array(z.object({ round: oInt.nullable(), points: oInt, wins: oInt }).strip()).max(20),
}).partial().strip();
const tcontract = (output: Record<string, z.ZodType>, input: z.ZodType): K9ActionSchemaContract => ({ input, output: z.object({ ...output, ...oPreview }).partial().strip() });
// Tennis match (tennis-core v1, sections 5 and 8).
const oSet = z.object({ home: oInt, away: oInt, tiebreak: z.array(oInt).max(2).nullable(), match_tiebreak: z.boolean(), completed: oStr }).partial().strip();
const oScore = z.object({ home: oInt, away: oInt }).partial().strip();
const oMatchResult = z.object({
  type: oStr, winner: oStr.nullable(), sets: z.array(oSet).max(5), retired_at: z.object({ set_no: oInt, home: oInt, away: oInt }).partial().strip(),
  goals: oScore.nullable(), extra_time: oScore.nullable(), penalties: oScore.nullable(),
}).partial().strip();
// A schleiferl side lists its persons; its name is "Anna / Ben" (tennis-core v5).
const oMatchRef = z.object({
  label: oStr.nullable(),
  entry_id: uuid.nullable(), name: oStr.nullable(), start_no: oInt.nullable(), placeholder: oStr,
  players: z.array(z.object({ label: oStr.nullable(), entry_id: uuid, name: oStr.nullable(), start_no: oInt.nullable() }).partial().strip()).max(2),
}).partial().strip();
const dayPlan = {
  stage: oStr.nullable(), queue_pos: oInt.positive().nullable(), planned_at: oStr.nullable(),
  expected_at: oStr.nullable(), delay_minutes: oInt.nonnegative().nullable(),
};
const oMatchFields = {
  ...dayPlan, place_id: uuid.nullable(), place_name: oStr.nullable(), result_version: oInt, changed: z.boolean(), replayed: z.boolean(),
  id: uuid, competition_id: uuid, bracket: oStr, phase: oStr, group: oStr.nullable(), round: oInt, slot: oInt, match_no: oInt.nullable(), label: oStr.nullable(), is_bye: z.boolean(),
  home: oMatchRef.nullable(), away: oMatchRef.nullable(), result: oMatchResult.nullable(),
  totals: z.object({ home: z.object({ sets: oInt, games: oInt, goals: oInt }).partial().strip(), away: z.object({ sets: oInt, games: oInt, goals: oInt }).partial().strip() }).partial().strip().nullable(),
  status: oStr, result_source: oStr.nullable(), reported_side: oStr.nullable(),
  dispute: z.object({ by_side: oStr, result: oMatchResult.nullable(), at: oStr }).partial().strip().nullable(), court: oStr.nullable(), starts_at: oStr.nullable(),
};
const oMatch = z.object(oMatchFields).partial().strip();
const managementMatch = oMatch.extend({ live_run: livePair.run.optional(), live: activeLiveScore.nullish() });
const oBracketRound = z.object({ round: oInt, label: oStr.nullable(), matches: z.array(oMatch).max(64) }).partial().strip();
// A row of a group table: counts only, no free text (BUG 7b331d46).
const oGroupRow = z.object({
  rank: oInt, entry_id: uuid, name: oStr.nullable(), played: oInt, wins: oInt, losses: oInt, sets_won: oInt, sets_lost: oInt, games_won: oInt, games_lost: oInt,
  // Football (fussball-core v1 section 4): draws, goals and points of the table.
  draws: oInt, goals_for: oInt, goals_against: oInt, points: oInt,
}).partial().strip();
const oGroup = z.object({
  name: oStr, position: oInt, complete: z.boolean(), entry_ids: z.array(uuid).max(128),
  entries: z.array(z.object({ entry_id: uuid, start_no: oInt.nullable(), label: oStr.nullable(), name: oStr.nullable() }).partial().strip()).max(128), table: z.array(oGroupRow).max(128),
}).partial().strip();
const oGroups = { complete: z.boolean(), groups: z.array(oGroup).max(16) };
// The view (turnier-ansicht v1, sections 3-5): names only as the service's label, no person data.
const oViewSide = z.object({
  start_no: oInt.nullable(), label: oStr.nullable(),
  // turnier-vereine v1 § 8: the club of a team; `roster` says that everybody may read its players (18.guest public_roster).
  club: z.object({ name: oStr.nullable(), logo_url: z.string().max(2048).nullable(), roster: z.boolean(), club_team_id: uuid }).partial().strip().nullable(),
}).partial().strip();
const oViewRow = z.object({ prev_rank: oInt.nullable(), rank: oInt, rank_shared: z.boolean(), start_no: oInt, label: oStr.nullable(), wins: oInt, matches_won: oInt, points: oInt, diff: oInt, note: oStr.nullable() }).partial().strip();
const oTenseFrom = z.object({ home: oScore.nullable(), away: oScore.nullable() }).partial().strip().nullable();
const tableLive = {
  partie_no: oInt, home_points: oInt, away_points: oInt, home_tense: z.boolean(), away_tense: z.boolean(), partien: oScore,
  total_points: oScore.nullable(), last_play: z.object({ side: oStr, points: oInt }).partial().strip().nullable(), tense_from: oTenseFrom,
};
const oViewTable = z.object({
  ref: oStr, round: oInt, place: oStr.nullable(), is_bye: z.boolean(),
  table_no: oInt, status: oStr, source: oStr.nullable(), home: oViewSide.nullable(), away: oViewSide.nullable(), result: oResult.nullable(),
  live: z.object(tableLive).partial().strip().nullable(),
}).partial().strip();
// The public view never inherits management identifiers or the live comparison pair.
const publicSide = z.union([oViewSide, z.array(oViewSide).max(2)]).nullable();
const ballResult = {
  outcome: oStr, winner: oStr.nullable(), sets: liveScoreFields.sets,
  goals: oScore.nullable(), extra_time: oScore.nullable(), penalties: oScore.nullable(),
};
const publicMatch = z.object({
  ...dayPlan, ref: oStr, round: oInt, bracket: oStr, phase: oStr, group: oStr.nullable(), status: oStr,
  place: oStr.nullable(), starts_at: oStr.nullable(), home: publicSide, away: publicSide,
  result: z.object(ballResult).partial().strip().nullable(),
  live: z.object({ ...liveScoreFields, at: oStr }).partial().strip().nullable(),
}).partial().strip();
const publicRank = oViewSide.extend({ rank: oInt.nullish(), rank_to: oInt.nullish(), reached: oStr.nullish() });
const publicStanding = publicRank.extend({
  prev_rank: oInt.nullable(), group: oStr.nullable(), state: oStr, reached_round: oInt.nullable(), out_round: oInt.nullable(),
  played: oInt, wins: oInt, draws: oInt, losses: oInt, points: oInt.nullable(), won: oInt, drawn: oInt, lost: oInt,
  sets_for: oInt, sets_against: oInt, games_for: oInt, games_against: oInt, games_won: oInt, games_lost: oInt,
  goals_for: oInt, goals_against: oInt, goal_difference: oInt,
}).partial().strip();
const publicCompetition = z.object({
  key: oStr, title: oStr, format: oStr, entry_kind: oStr, rounds_planned: oInt, current_round: oInt,
  ranking: z.array(oStr).max(20), placement_ranking: z.array(oStr).max(20), group_placement: oStr, sit_out_score: oStr,
  matches: z.array(publicMatch).max(3000), standings: z.array(publicStanding), podium: z.array(publicRank),
  groups: z.array(z.object({ name: oStr, table: z.array(publicStanding) }).partial().strip()).max(50),
}).partial().strip();
const matchCounts = z.object({ matches_total: oInt, matches_reported: oInt, matches_confirmed: oInt }).partial();
const competitionStats = z.object({ main: matchCounts.optional() }).catchall(matchCounts)
  .refine(stats => Object.keys(stats).every(key => /^[a-z0-9_]{1,32}$/u.test(key)));
const oViewCore = z.object({
  round_schedule, stats_by_competition: competitionStats,
  competitions: z.array(publicCompetition).max(50),
  kind: oStr, rounds_planned: oInt, current_round: oInt, pairings_missing: z.boolean(),
  settings: z.object({ games_per_match: oInt, target_points: oInt, tense_at: oInt, ranking: z.array(oStr).max(10) }).partial().strip(),
  tables: z.array(oViewTable).max(300), standings: z.array(oViewRow),
  podium: z.array(z.object({ rank: oInt, label: oStr.nullable(), wins: oInt, points: oInt }).partial().strip()),
  stats: matchCounts.extend({
    games_reported: oInt, games_total: oInt, games_confirmed: oInt, avg_game_points: z.number().nullable(),
    best_side_points: z.object({ points: oInt, label: oStr.nullable() }).partial().strip().nullable(),
    biggest_margin: z.object({ margin: oInt, label: oStr.nullable() }).partial().strip().nullable(),
  }).partial().strip(),
}).partial().strip();
// turnier-mitmachen v1 §3: counts per reaction (a reaction without any is missing).
const oReactions = z.object({ applaus: oInt, staunen: oInt, lachen: oInt }).partial().strip();
const oTickerItem = z.object({
  seq: oInt, at: oStr.nullable(), kind: oStr, ref_seq: oInt.nullable(), highlight: z.boolean(), withdrawn: z.boolean(),
  data: z.object({
    round: oInt.nullable(), tables: oInt, table_no: oInt, partie_no: oInt, winner: oStr.nullable(), home_points: oInt, away_points: oInt,
    ref: oStr, step_no: oInt, play_no: oInt.nullable(), place: oStr.nullable(),
    // Tennis and football (turnier-ansicht v2 § 5): the match, a set, a goal; two people per side in a Schleiferl.
    competition: oStr, matches: oInt, match_no: oInt, run: oInt.nullable(), set_no: oInt, home_games: oInt, away_games: oInt,
    part: oStr, period: oStr, minute: oInt.nullable(), home_goals: oInt, away_goals: oInt,
    home: publicSide, away: publicSide, result: z.union([oResult, z.object(ballResult).partial().strip()]).nullable(),
    rule: oStr, offender: oStr, beneficiary: oStr, booking: oStr, points: oInt, side: oStr,
  }).partial().strip(),
  // turnier-mitmachen v1 §3: counts only; mine only in the answer to the person itself.
  reactions: oReactions, mine: oStr.nullable(),
}).partial().strip();
// turnier-ansicht v2 § 4 to § 8, v3 § 2: one game of any sport with its course, rankings and chronicle of a series.
const oGameView = {
  ...oViewTable.shape, ...publicMatch.shape,
  result: z.object({ home: oSide.nullable(), away: oSide.nullable(), ...ballResult }).partial().strip().nullable(),
  live: z.object({ ...tableLive, ...liveScoreFields, at: oStr }).partial().strip().nullable(),
};
const oComparison = z.object({ a: oStr, b: oStr, played: oInt, a_won: oInt, b_won: oInt, drawn: oInt, editions: z.array(oStr.nullable()) }).partial().strip();
const oCheers = z.object({ home: oInt, away: oInt, open: z.boolean(), mine: oStr.nullable() }).partial().strip();
const oStep = z.object({
  home: oInt, away: oInt, step_no: oInt, play_no: oInt.nullable(), side: oStr.nullable(), points: oInt.nullable(), undoes_step_no: oInt.nullable(), protected: z.boolean(),
  sets: liveScoreFields.sets, at: oStr,
}).partial().strip();
const oCourse = z.object({
  complete: z.boolean(), truncated: z.boolean(), consistent: z.boolean(),
  partien: z.array(z.object({ partie_no: oInt, winner: oStr.nullable(), tense_from: oTenseFrom, steps: z.array(oStep) }).partial().strip()),
  sets: liveScoreFields.sets, steps: z.array(oStep), period: oStr,
  goals: z.array(z.object({ side: oStr, part: oStr, minute: oInt.nullable(), at: oStr, home: oInt, away: oInt }).partial().strip()),
  score: z.object({ regular: oScore.nullable(), extra_time: oScore.nullable(), penalties: oScore.nullable() }).partial().strip(),
}).partial().strip();
const oNamed = { label: oStr.nullable(), ref: oStr };
const oRanked = z.object({ ...oNamed, rank: oInt, rank_shared: z.boolean(), titles: oInt, wins: oInt, points: oInt, starts: oInt }).partial().strip();
const oExplain = z.object({ counted_editions: oInt, excluded_starts: oInt }).partial().strip();
const oChart = z.array(z.object({ edition: oStr.nullable(), value: z.number() }).partial().strip());
const nestedViews = {
  rankings: z.object({
    items: z.array(oRanked), mine: oRanked.nullable(), explain: oExplain, scope: oStr, order: oStr, order_source: oStr, last: oInt, has_more: z.boolean(),
  }).partial().strip(),
  chronicle: z.object({
    series_id: uuid, track_id: uuid.nullable(), order: oStr, eternal: z.object({ items: z.array(oRanked), explain: oExplain }).partial().strip(),
    honor_roll: z.array(z.object({
      edition: oStr.nullable(), tournament_id: uuid, title: oStr, starts: oInt, winners: z.array(z.object(oNamed).partial().strip()),
    }).partial().strip()),
    records: z.array(z.object({ key: oStr, value: z.number(), label: oStr.nullable(), edition: oStr.nullable(), holders: z.array(z.object(oNamed).partial().strip()) }).partial().strip()),
    charts: z.object({ winner_wins: oChart, avg_points: oChart }).partial().strip(),
    lead: z.object({ kind: oStr, count: oInt, previous_edition: oStr.nullable() }).partial().strip(),
  }).partial().strip(),
  club_tournaments: z.object({ items: z.array(z.object({
    id: uuid, series_id: uuid.nullable(), title: oStr, edition: oStr.nullable(), sport: oStr, status: oStr, results_state, phase: oStr, starts_at: oStr.nullable(),
  }).partial().strip()) }).partial().strip(),
  games: z.object({ ...resultsVisibility, items: z.array(z.object(oGameView).partial().strip()) }).partial().strip(),
  match: z.object({
    ...resultsVisibility, ...oGameView, sport: oStr, reset_seq: oInt, course: oCourse.nullable(), cheers: oCheers.nullable(), head_to_head: oComparison.nullable(),
    next: z.array(z.object({ ref: oStr, round: oInt, place: oStr.nullable(), starts_at: oStr.nullable(), take: oStr }).partial().strip()),
  }).partial().strip(),
  cheer: oCheers,
  rankings_objection: z.object({ object: z.boolean() }).partial().strip(),
};
const seriesRecords = z.array(z.object({
  key: oStr, value: oInt, label: oStr.nullable(), edition: oStr.nullable(),
  holders: z.array(z.object({ label: oStr.nullable(), ref: oStr }).partial()),
}).partial());
const oView = {
  ...nestedViews, filters: z.array(oStr),
  spotlight: z.object({ ref: oStr }).nullable(),
  ...resultsVisibility, engagement, age_class: oStr.nullable(), reset_seq: oInt.nonnegative(),
  progress: z.object({
    round: oInt, rounds_planned: oInt, games_in_round: oInt, games_reported_in_round: oInt, games_confirmed_in_round: oInt,
  }).partial().nullable(),
  revealed_from_rank: oInt.positive().nullable(),
  revealed_places: z.array(place),
  ceremony_mode: ceremonyMode, ceremony: publicCeremony,
  // tournament (section 4)
  id: uuid, club_id: uuid, series_id: uuid.nullable(), edition: oStr.nullable(), title: oStr, sport: oStr, format: oStr, status: oStr, phase: oStr,
  starts_at: oStr.nullable(), venue: oStr.nullable(), appearance: oStr, video: z.object({ provider: oStr, id: oStr }).partial().strip().nullable(),
  registration: z.object({ open: z.boolean(), closes_at: oStr.nullable(), max_entries: oInt.nullable(), places_free: oInt.nullable(), entry_fee: oInt.nullable() }).partial().strip(),
  core: oViewCore.nullable(),
  // ticker (section 5)
  items: z.array(oTickerItem).max(100), last_seq: oInt, has_more: z.boolean(),
  archived: z.boolean(), archived_at: oStr.nullable(),
  // series (section 3)
  description: oText.nullable(), cover_file_id: uuid.nullable(), slug: oStr.nullable(),
  editions: z.array(z.object({
    results_state, my_points, tournament_id: uuid, edition: oStr.nullable(), title: oStr, starts_at: oStr.nullable(), status: oStr, venue: oStr.nullable(), entries: oInt,
    podium: z.array(z.object({ rank: oInt, label: oStr.nullable() }).partial().strip()),
    // player card (turnier-mitmachen v1 §1)
    series_id: uuid.nullable(), rank: oInt.nullable(), rank_shared: z.boolean(), final: z.boolean(), wins: oInt.nullable(),
    matches_won: oInt.nullable(), points: oInt.nullable(),
  }).partial().strip()).max(500),
  current: z.object({ results_state, tournament_id: uuid, edition: oStr.nullable(), status: oStr }).partial().strip().nullable(),
  // series: the title holders; player card: the number of own titles
  titles: z.union([oInt, z.array(z.object({ label: oStr, count: oInt, editions: z.array(oStr.nullable()).max(200) }).partial().strip()).max(10)]),
  records: seriesRecords, ranking_order: oStr.nullable(),
  records_by_competition: z.object({ main: seriesRecords.optional() }).catchall(seriesRecords),
  counts: z.object({ editions: oInt, entries: oInt }).partial().strip(),
  // resolve (section 2)
  kind: oStr,
  // turnier-mitmachen v1: player card (1), reactions (3), tips (4)
  entries: oInt,
  badges: z.array(z.object({ key: oStr, value: oInt, series_id: uuid, edition: oStr.nullable() }).partial().strip()).max(100),
  // player card: the opponents met most; otherwise the comparison of two starts
  head_to_head: z.union([z.array(z.object({ opponent_label: oStr, played: oInt, won: oInt }).partial().strip()).max(10), oComparison]),
  reactions_version: oInt, seq: oInt, reactions: oReactions, mine: oStr.nullable(),
  tips: z.object({ count: oInt, mine: oInt.nullable(), winner_start_nos: z.array(oInt), correct: oInt }).partial().strip(),
} as const;
const oValue = z.union([oStr, z.number(), z.boolean()]);
const oSettingField = z.object({
  key: oStr, type: oStr, default: z.union([oValue, z.array(oValue).max(40)]).nullable(), advanced: z.boolean(), options: z.array(oValue).max(60), min: z.number(), max: z.number(),
}).partial().strip();
// The tournament as the service shows it to a player: without what only the management reads or does.
const { club_id: _club, allowed_next: _next, notes: _notes, registration: _registration, editable_fields: _editable, pair_competition_ids: _pairs, ...oPlayerTournament } = oTournament;
// Entries and rounds share their key with the bookings of a sheet and the rounds of a bracket; the required field tells them apart.
const oPlayerEntry = oEntry.extend({ start_no: oInt.nullable(), tense_turns: oInt.nonnegative().nullable().optional() });
const oPlayerRound = oRound.extend({ number: oInt });
const turnierOutputs = {
  "cai.turnier.01.presets": { capabilities: z.object({ tournament_management: capability.optional(), results_visibility: capability.optional(), ceremony: capability.optional() }),
    // What a sport calls its places and sides, and the settings of a preset as the form of the web app shows them.
    sports_meta: z.array(z.object({ key: oStr, place_word: oStr, unit: oStr, self_registration: z.array(oStr).max(5), result_form: oStr }).partial().strip()).max(10),
    presets: z.array(z.object({ title: oStr, schema: z.array(oSettingField).max(100), key: oStr, label: oStr, sport: oStr, format: oStr, description: oText.nullable(), settings: oSettings, frame_settings: oFrameSettings }).partial().strip()).max(20), sports: z.array(oStr).max(10), formats: z.array(oStr).max(10) },
  "cai.turnier.02.series": { ...historyOutput, ...oSeries, deleted: z.boolean(), changed: z.boolean(), series: z.array(z.object(oSeries).partial().strip()).max(500) },
  // visibility_note: who sees a copy at once, in a sentence (handlers.ts).
  "cai.turnier.03.tournament": { ...oTournament, visibility_note: oStr, changed: z.boolean(), changed_fields: z.array(oStr), my_points, ceremony: ceremonyPlan.partial(), viewer_permissions: viewerPermissions,
    tournaments: z.array(oTournamentObject).max(500), entries: z.array(oEntry).max(500), rounds: z.array(oRound).max(20), deleted: z.boolean() },
  "cai.turnier.04.entries": { ...oEntry.shape, ...mg.receipt, version: mg.version, changed: z.boolean(), entry: oEntry, entries: z.array(oEntry).max(500) },
  "cai.turnier.05.control": { ...oTournament, ...ceremonyControl.shape, changed: z.boolean(),
    ready: z.boolean(), checks: z.array(z.object({ key: oStr, ok: z.boolean(), blocking: z.boolean(), count: oInt.optional(),
      year: oInt.optional(), need: oInt.optional(), free: oInt.optional(), have: oInt.optional(), competition_id: uuid.nullable().optional() })),
    seed: mg.seed, draw_fingerprint: oStr,
    pairings: z.array(z.object({ table_no: oInt, home: oTeamRef, away: oTeamRef.nullable(), place_id: uuid.nullable() })),
  },
  "cai.turnier.06.pairings": { round: oRound, games: z.array(oGame).max(300) },
  "cai.turnier.07.games": { ...personalResults, tournament_id: uuid, current_round: oInt, pairings_missing: z.boolean(), games: z.array(oGame).max(3000) },
  "cai.turnier.08.result": oGame.shape,
  "cai.turnier.09.evaluate": {
    ...personalResults,
    tournament_id: uuid, status: oStr, ranking: z.array(oStr).max(10), rows: z.array(oRow),
    tournament: oTournamentObject, entries: oInt, rounds_done: oInt, rounds_planned: oInt, games_reported: oInt, games_total: oInt, games_confirmed: oInt, byes: oInt,
    repeat_pairings: oInt, best_match_points: z.object({ points: oInt, name: oStr.nullable() }).partial().strip().nullable(), podium: z.array(oPodium),
    shared_ranks: z.array(oInt), prize_pool: oInt.nullable(), prizes_paid: oInt.nullable(), entry_fee_total: oInt.nullable(),
    // Tennis summary (tennis-core v1).
    matches: oInt, matches_reported: oInt, matches_confirmed: oInt, matches_disputed: oInt, placements: oInt,
  },
  "cai.turnier.10.scoresheet": { ...oSheet, scoresheets: z.array(oSheetObject).max(20) },
  "cai.turnier.11.registration": {
    ...oRegistration, ...oSolo.shape, ...mg.receipt, settings: oRegSettings, version: mg.version, changed: z.boolean(),
    competitions: mg.options, items: mg.cases, retired_entry_id: uuid, pair_competition_ids: mg.pairIds, hide_name: z.boolean(),
    ...oInvitationFields, invitations: z.array(oInvitation).max(500),
    entries: z.array(oEntry).max(500), solos: z.array(oSolo).max(1000), kind: oStr.nullable(), role: oStr.nullable(), hide_name_mine: z.boolean(), entry: oEntry, solo: oSolo,
    // Shown once to the captain to pass on to the partner; the service stores only its hash.
    invite_token: z.string().min(20).max(200).nullable(), left: oStr, teams: z.array(oEntry).max(250), left_over: z.array(oSolo).max(1000),
    // The naming mode for the privacy notice before signing up; mine: the own objection (turnier-ansicht v1, 1.3, 7.2).
    visibility: oStr, public_names: oStr, mine: z.boolean(),
  },
  "cai.turnier.12.play": {
    ...oPlayerTournament, prize_places: oInt.nonnegative(),
    ...personalResults,
    ...oGame.shape, ...oMatchFields, home: z.union([oMatchRef, oTeamRef]).nullable(), away: z.union([oMatchRef, oTeamRef]).nullable(),
    result: z.union([oResult, oMatchResult]).nullable(), round: oInt.nullable(),
    dispute: z.object({ by_side: oStr, result: z.union([oResult, oMatchResult]).nullable(), at: oStr }).partial().nullable(),
    consolation: z.array(oBracketRound).max(10),
    matches: z.array(oMatch).max(3000), rounds: z.array(z.union([oPlayerRound, oBracketRound])).max(20), third_place: oMatch.nullable(), play_off: z.array(oMatch).max(4),
    tournament_id: uuid, current_round: oInt, pairings_missing: z.boolean(), games: z.array(oGame).max(3000),
    ranking: z.array(oStr).max(10), rows: z.array(oRow), ...oSheet, scoresheets: z.array(oSheetObject).max(20), ...oGroups,
    entries: z.array(z.union([oPlayerEntry, oSheet.entries.element])).max(500),
    // The live score of the own match, with the pair of values the next one is compared with.
    ...livePair, ...liveScoreFields,
  },
  "cai.turnier.11.tracks": tracksOutput,
  "cai.turnier.12.places": placesOutput,
  "cai.turnier.13.competitions": { ...oCompetitionFields, version: mg.version, changed: z.boolean(), competitions: z.array(oCompetition).max(50), deleted: z.boolean() },
  "cai.turnier.14.tennis_draw": {
    competition_id: uuid, seeds: z.array(z.object({ entry_id: uuid, seed: oInt }).strip()).max(128), byes: z.array(uuid).max(64),
    rounds: z.array(oBracketRound).max(10), third_place: oMatch.nullable(), play_off: z.array(oMatch).max(4), ...oGroups,
    // The consolation of a knockout (tennis-core v6): its own rounds.
    consolation: z.array(oBracketRound).max(10),
  },
  "cai.turnier.15.matches": {
    ...personalResults,
    ...oMatchFields, tournament_id: uuid, matches: z.array(managementMatch).max(3000), ...oGroups,
    ...livePair, ...liveScoreFields,
  },
  "cai.turnier.16.view": oView,
  "cai.turnier.17.clubs": clubsOutput,
  "cai.turnier.18.guest": guestOutput,
} as const;

const variants = (items: z.ZodObject<any>[]) => union(items as Parameters<typeof union>[0]);
const turnierSchemas = {
  "cai.turnier.01.presets": tcontract(turnierOutputs["cai.turnier.01.presets"], single({})),
  "cai.turnier.02.series": tcontract(turnierOutputs["cai.turnier.02.series"], variants([
    ...historyInput(grouped),
    grouped("list", { state: z.enum(["active", "archived", "all"]).optional() }), grouped("show", { series_id: uuid }),
    grouped("delete", { series_id: uuid, expected_version: mg.version }),
    grouped("archive", { series_id: uuid, expected_version: mg.version }),
    grouped("restore", { series_id: uuid, expected_version: mg.version }),
    grouped("create", { title: z.string().trim().min(1).max(200), sport: z.enum(["watten", "tennis", "football"]).default("watten"), description: z.string().max(2000).optional(),
      slug: viewSlug.optional(), appearance: z.enum(["club", "sport"]).optional(), visibility: viewVisibility.optional() }),
    grouped("update", { series_id: uuid, version: z.number().int().min(1), changes: z.object({
      title: z.string().trim().min(1).max(200).optional(), description: z.string().max(2000).nullable().optional(),
      visibility: viewVisibility.optional(), appearance: z.enum(["club", "sport"]).optional(), cover_file_id: uuid.nullable().optional(),
      names_retention: retention.strict().optional(),
      slug: viewSlug.nullable().optional(), ranking_order: z.enum(["titles", "wins", "points"]).optional(),
    }).strict() }),
  ])),
  "cai.turnier.03.tournament": tcontract(turnierOutputs["cai.turnier.03.tournament"], union([
    grouped("list", { status: turnierStatus.optional(), series_id: uuid.optional() }),
    grouped("show", turnierTournament), grouped("ceremony_control", turnierTournament),
    grouped("create", {
      ...dayOptions, ...resultOptions, ...adds.creation, copy_from: uuid.optional(), request_key: uuid.optional(),
      title: z.string().trim().min(1).max(200),
      preset: z.enum(["preiswatten", "preiswatten_11", "watten_abend_6", "tennis_ko", "tennis_ko_classic", "tennis_kurz", "tennis_ko_trost", "tennis_gruppen", "tennis_liga", "tennis_schleiferl", "fussball_turnier", "fussball_liga", "fussball_ko"]).optional(),
      // Sport and format come from the preset; the service replaces what is sent here.
      sport: z.enum(["watten", "tennis", "football"]).optional(), format: z.enum(["rounds", "knockout", "groups", "groups_knockout", "schleiferl"]).optional(), settings: turnierAnySettings.default({}),
      frame_settings: turnierFrameSettings.optional(),
      series_id: uuid.optional(), starts_at: mg.timestamp.optional(), venue: z.string().trim().max(200).optional(), notes: z.string().max(4000).optional(), is_public: z.boolean().default(false),
    }).refine(i => i.preset || i.copy_from, { path: ["preset"], message: "Vorlage oder Kopiervorlage angeben." }).refine(adds.oneLine, adds.oneLineIssue),
    grouped("update", { ...turnierTournament, expected_version: mg.version.optional(), changes: z.object({
      ...dayOptions, ...resultOptions, ...adds.changes,
      title: mg.name(200).optional(), settings: turnierAnySettings.optional(), frame_settings: turnierFrameSettings.optional(), starts_at: mg.timestamp.nullable().optional(),
      registration: mg.header.shape.registration, venue: mg.header.shape.venue, notes: z.string().max(4000).optional(), is_public: z.boolean().optional(),
      // View fields (turnier-ansicht v1, 1.2); names need the confirmation that everybody entered was informed.
      visibility: viewVisibility.optional(), public_names: z.enum(["start_no", "names"]).optional(), names_informed: z.boolean().optional(),
      slug: viewSlug.nullable().optional(),
      video: z.object({ provider: z.enum(["youtube", "vimeo"]), id: z.string().regex(/^[A-Za-z0-9_-]{6,20}$/) }).strict().nullable().optional(),
      // The age class (sport-register v1 § 4). The service derives from it whether the tournament is for adults or youth.
      age_key: ageKey.nullable().optional(), confirm_adults: z.literal(true).optional(),
      // Only youth or adults, without an exact class.
      age_class: z.enum(["youth", "adults"]).nullable().optional(),
    }).strict().refine(v => v.confirm_adults === undefined || !!v.age_key || v.age_class === "adults", { path: ["confirm_adults"], message: "confirm_adults gehört zu einer Altersklasse (age_key) oder zu age_class: adults." })
      .refine(v => v.age_key === undefined || v.age_class === undefined, { path: ["age_class"], message: "Entweder age_key oder age_class angeben." }) })
      // The versioned way knows only the head of the tournament.
      .refine(v => !v.expected_version || !("age_key" in v.changes), { path: ["changes", "age_key"],
        message: "Die Altersklasse in einem eigenen Auftrag ohne expected_version senden." })
      .refine(v => !v.expected_version || ![...adds.CHANGES, "age_class"].some(key => key in v.changes), { path: ["changes"],
        message: "Altersgruppe, Linie, Rundenzeiten, Mitmachen und Live-Stände in einem eigenen Auftrag ohne expected_version senden." })
      .refine(v => v.expected_version ? mg.header.safeParse(v.changes).success
      : !v.changes.registration && v.changes.starts_at !== null && v.changes.venue !== null),
    // A running tournament goes only with this word of its own.
    grouped("delete", { ...turnierTournament, confirm: z.literal(true).optional() }),
    grouped("anonymize", { ...turnierTournament, confirm_title: z.string().trim().min(1).max(200) }),
  ])),
  "cai.turnier.04.entries": tcontract(turnierOutputs["cai.turnier.04.entries"], union([
    grouped("add", { ...turnierTournament, entries: z.array(turnierEntry).min(1).max(200),
      expected_version: mg.version.optional(), request_id: uuid.optional(), ...mg.proof,
    }).refine(v => v.expected_version ? !!v.request_id && v.entries.every(validPair) && mg.validProof(v)
      : !v.request_id && !v.notice),
    grouped("update", { ...turnierTournament, entry_id: uuid, expected_version: mg.version.optional(), changes: z.object({
      name: mg.name(200).optional(), start_no: z.number().int().min(1).max(9999).optional(),
      members: z.array(turnierMember.extend({ person_ref: uuid.optional() })).max(12).optional(),
      hidden_by_manager: z.boolean().optional(), ...mg.proof,
    }).strict() }).refine(({ changes: c, expected_version }) => {
      if (!expected_version) return !c.notice && !c.members?.some(m => m.person_ref);
      return mg.validProof(c) && [c.name, c.start_no, c.members, c.hidden_by_manager].some(v => v !== undefined)
        && (!c.members || ([0, 2].includes(c.members.length) && c.members.every(m => m.person_ref && !m.user_id)
          && new Set(c.members.map(m => m.person_ref!.toLowerCase())).size === c.members.length));
    }),
    grouped("withdraw", statusTarget).refine(versionedStatus),
    grouped("reinstate", statusTarget).refine(versionedStatus),
  ])),
  "cai.turnier.05.control": tcontract(turnierOutputs["cai.turnier.05.control"], z.union([
    grouped("open", turnierTournament), grouped("draft", turnierTournament),
    grouped("readiness", turnierTournament),
    grouped("draw_preview", { ...turnierTournament, seed: mg.seed.optional() }),
    grouped("start", { ...turnierTournament, seed: mg.seed.optional(), expect_fingerprint: z.string().min(1).max(200).optional() }),
    grouped("next_round", { ...turnierTournament, seed: z.number().int().min(0).max(2_147_483_647).optional() }),
    grouped("finish", { ...runTarget, early: z.boolean().default(false) }),
    grouped("cancel", turnierTournament), grouped("reset", runTarget),
    grouped("reveal", runTarget), grouped("reveal_step", { ...runTarget, step: z.int().positive() }),
    grouped("ceremony_start", { ...turnierTournament, ...ceremonyOrder }),
    grouped("ceremony_show_all", { ...turnierTournament, ...ceremonyOrder }),
    grouped("ceremony_display", { ...turnierTournament, ...ceremonyOrder, direction: z.enum(["next", "previous"]) }),
    grouped("reveal", { ...turnierTournament, ...ceremonyOrder }),
    grouped("reveal_step", { ...turnierTournament, ...ceremonyOrder, direction: z.literal("next") }),
  ])),
  "cai.turnier.06.pairings": tcontract(turnierOutputs["cai.turnier.06.pairings"], single({
    ...turnierTournament, round: z.number().int().min(1).max(20),
    // Each table by entry ids or by start numbers (the lots drawn in the hall); no away side = bye.
    pairings: z.array(z.union([
      z.object({ home_entry_id: uuid, away_entry_id: uuid.nullable().optional() }).strict(),
      z.object({ home_start_no: z.number().int().min(1).max(9999), away_start_no: z.number().int().min(1).max(9999).nullable().optional() }).strict(),
    ])).min(1).max(200),
  })),
  "cai.turnier.07.games": tcontract(turnierOutputs["cai.turnier.07.games"], single({ ...turnierTournament, round: z.number().int().min(1).max(20).optional() })),
  "cai.turnier.08.result": tcontract(turnierOutputs["cai.turnier.08.result"], union([
    grouped("set", { ...guardedGame, home: turnierSide, away: turnierSide, confirm: z.boolean().default(false) }),
    grouped("confirm", guardedGame),
    grouped("table_set", { ...guardedTable, home: turnierSide, away: turnierSide, confirm: z.boolean().default(false) }).refine(namesGame, namesGameIssue),
    grouped("table_confirm", guardedTable).refine(namesGame, namesGameIssue),
    grouped("claim", { ...guardedGame, name: z.string().trim().min(1).max(120).optional(), takeover: z.boolean().default(false) }),
    grouped("release", guardedGame),
    grouped("table_claim", { ...guardedTable, name: z.string().trim().min(1).max(120).optional(), takeover: z.boolean().default(false) }).refine(namesGame, namesGameIssue),
    grouped("table_release", guardedTable).refine(namesGame, namesGameIssue),
  ])),
  "cai.turnier.09.evaluate": tcontract(turnierOutputs["cai.turnier.09.evaluate"], union([grouped("standings", turnierTournament), grouped("summary", turnierTournament)])),
  "cai.turnier.11.registration": tcontract(turnierOutputs["cai.turnier.11.registration"], union([
    grouped("status", turnierTournament),
    grouped("configure", { ...turnierTournament, expected_version: mg.version.optional(), ...mg.configuration })
      .refine(v => !(v.open !== undefined && v.entry_mode) && Object.keys(mg.configuration).some(k => k in v)),
    grouped("list", turnierTournament),
    grouped("receipt", { ...turnierTournament, request_id: uuid }),
    grouped("guest_cases", turnierTournament),
    grouped("guest_change", { ...turnierTournament, expected_version: mg.version, guest_ref: uuid, ...mg.guestFields })
      .refine(v => Object.keys(mg.guestFields).filter(k => k in v).length === 1),
    grouped("add_solo", { ...turnierTournament, expected_version: mg.version, request_id: uuid, display_name: mg.displayName,
      competition_id: uuid.nullable().optional(), ...mg.proof }).refine(mg.validProof),
    grouped("complete_pair", { ...turnierTournament, expected_version: mg.version, entry_id: uuid, partner: mg.partner }),
    grouped("split_pair", { ...turnierTournament, expected_version: mg.version, entry_id: uuid }),
    grouped("pair", { ...turnierTournament, expected_version: mg.version.optional(), seed: mg.seed.optional(),
      pairs: z.array(z.tuple([uuid, uuid])).min(1).max(100).optional() })
      .refine(v => !v.pairs || (v.seed === undefined && new Set(v.pairs.flat().map(id => id.toLowerCase())).size === v.pairs.length * 2)),
    grouped("remove_solo", { ...turnierTournament, expected_version: mg.version.optional(), solo_id: uuid }),
    grouped("options", { ...turnierTournament, token: z.string().min(1).max(200).optional(), invitation_token: z.string().min(1).max(200).optional() })
      .refine(v => !v.token || !v.invitation_token),
    grouped("register", {
      ...turnierTournament, as: z.enum(["team", "solo", "single"]), display_name: z.string().trim().min(1).max(120), team_name: z.string().trim().min(1).max(200).optional(),
      hide_name: z.boolean().optional(), notice: z.literal(2).optional(),
      competition_id: uuid.nullable().optional(), invitation_token: z.string().trim().min(20).max(200).optional(), gender: turnierGender.optional(),
    }),
    grouped("mine", turnierTournament), grouped("invite", turnierTournament),
    grouped("accept", { ...turnierTournament, hide_name: z.boolean().optional(), notice: z.literal(2).optional(), token: z.string().trim().min(20).max(200), display_name: z.string().trim().min(1).max(120) }),
    grouped("withdraw", turnierTournament),
    grouped("invitations_create", {
      ...turnierTournament, count: z.number().int().min(1).max(200).optional(), label: z.string().trim().max(120).optional(),
      competition_id: uuid.optional(), expires_at: dateTime.optional(), max_uses: z.number().int().min(1).max(500).optional(),
    }),
    grouped("invitations_list", turnierTournament),
    grouped("invitation_revoke", { invitation_id: uuid }),
    grouped("hide_name", { ...turnierTournament, hide: z.boolean() }),
  ])),
  "cai.turnier.13.competitions": tcontract(turnierOutputs["cai.turnier.13.competitions"], union([
    grouped("list", turnierTournament),
    grouped("create", {
      ...turnierTournament, key: z.string().trim().regex(/^[a-z0-9_]{1,32}$/u), title: z.string().trim().min(1).max(120),
      format: z.string().trim().min(1).max(32).optional(), entry_kind: turnierEntryKind.optional(), settings: turnierAnySettings.optional(),
    }),
    grouped("update", { competition_id: uuid, tournament_id: uuid.optional(), expected_version: mg.version.optional(), changes: z.object({
      title: z.string().trim().min(1).max(120).optional(), settings: turnierAnySettings.optional(), position: z.number().int().min(0).max(100).optional(),
    }).strict() }).refine(v => v.expected_version ? !!v.tournament_id && v.changes.settings?.entry_fee !== undefined : !v.tournament_id || v.changes.settings?.entry_fee !== undefined),
    // With its tournament the preview names the competition; the service finds it by its own id either way.
    grouped("delete", { competition_id: uuid, tournament_id: uuid.optional() }),
  ])),
  "cai.turnier.14.tennis_draw": tcontract(turnierOutputs["cai.turnier.14.tennis_draw"], union([
    grouped("seeds_list", { ...turnierTournament, competition_id: uuid.optional() }),
    grouped("seeds_set", { ...turnierTournament, competition_id: uuid.optional(), seeds: z.array(z.object({ entry_id: uuid, seed: z.number().int().min(1).max(128) }).strict()).max(128) }),
    grouped("byes_set", { ...turnierTournament, competition_id: uuid.optional(), byes: z.array(uuid).max(64) }),
    // Groups set by hand before the start (groups.allocation = manual); whoever is not named is drawn.
    grouped("groups_set", { ...turnierTournament, competition_id: uuid.optional(), groups: z.array(z.object({ name: groupName, entry_ids: z.array(uuid).max(128) }).strict()).max(16) }),
    grouped("bracket", { ...turnierTournament, competition_id: uuid.optional(), bracket: z.enum(["main", "third_place", "play_off", "consolation"]).optional() }),
  ])),
  "cai.turnier.16.view": tcontract(turnierOutputs["cai.turnier.16.view"], variants([
    ...viewInput(grouped),
    grouped("tournament", turnierTournament),
    grouped("series", { series_id: uuid }),
    grouped("resolve", { slug: viewSlug, edition: z.string().regex(/^\d{4}(-\d{1,2})?$/).optional() }),
    grouped("player_card", {}),
    grouped("react", { ...turnierTournament, seq: z.number().int().min(1).max(10_000_000), reaction: z.enum(["applaus", "staunen", "lachen"]).nullable() }),
    grouped("tip", { ...turnierTournament, start_no: z.number().int().min(1).max(9999) }),
  ])),
  "cai.turnier.17.clubs": tcontract(turnierOutputs["cai.turnier.17.clubs"], variants(clubsInput(grouped))),
  "cai.turnier.18.guest": tcontract(turnierOutputs["cai.turnier.18.guest"], variants(guestInput(grouped))),
  "cai.turnier.11.tracks": tcontract(turnierOutputs["cai.turnier.11.tracks"], variants(tracksInput(grouped))),
  "cai.turnier.12.places": tcontract(turnierOutputs["cai.turnier.12.places"], variants(placesInput(grouped))),
  "cai.turnier.15.matches": tcontract(turnierOutputs["cai.turnier.15.matches"], union([
    grouped("list", {
      ...turnierTournament, competition_id: uuid.optional(), bracket: z.enum(["main", "third_place", "play_off", "consolation"]).optional(),
      phase: matchPhase.optional(), group: groupName.optional(), round: matchRound.optional(),
    }),
    grouped("groups", { ...turnierTournament, competition_id: uuid.optional() }),
    grouped("live_read", { match_id: uuid }),
    grouped("set", { match_id: uuid, ...resultGuard, ...tennisResultInput, confirm: z.boolean().default(false) }),
    grouped("confirm", { match_id: uuid, ...resultGuard }),
    grouped("patch", { match_id: uuid, changes: z.object({ court: z.string().trim().max(60).nullable().optional(), place_id: uuid.nullable().optional(), starts_at: dateTime.nullable().optional() }).strict() }),
    liveInput,
  ])),
  "cai.turnier.12.play": tcontract(turnierOutputs["cai.turnier.12.play"], variants([
    tableDispute(grouped),
    grouped("tournament", turnierTournament),
    grouped("games", { ...turnierTournament, round: z.number().int().min(1).max(20).optional() }),
    grouped("standings", turnierTournament),
    // A player of either side may take the table over before the report (turnier-hub-oberflaeche v2 § 3.9).
    grouped("claim", { ...guardedGame, name: z.string().trim().min(1).max(120).optional(), takeover: z.boolean().optional() }),
    grouped("release", guardedGame),
    grouped("set", { ...guardedGame, home: turnierSide, away: turnierSide }),
    grouped("confirm", guardedGame),
    grouped("dispute", { ...guardedGame, home: turnierSide.optional(), away: turnierSide.optional() }).refine(bothSides, bothSidesIssue),
    grouped("sheet_create", { game_id: uuid, partie_no: z.number().int().min(1).max(9).optional() }),
    grouped("sheet_entry", { ...sheetEntryInput }).refine(undoesByCorrection, undoesIssue),
    grouped("sheet_list", { game_id: uuid }),
    grouped("matches", { ...turnierTournament, competition_id: uuid.optional(), round: matchRound.optional(), phase: matchPhase.optional(), group: groupName.optional() }),
    grouped("groups", { ...turnierTournament, competition_id: uuid.optional() }),
    grouped("bracket", { ...turnierTournament, competition_id: uuid.optional() }),
    grouped("match_set", { match_id: uuid, ...resultGuard, ...tennisResultInput }),
    grouped("match_confirm", { match_id: uuid, ...resultGuard }),
    grouped("match_dispute", { match_id: uuid, ...resultGuard, ...tennisResultInput }),
    grouped("live_read", { match_id: uuid }),
    playerLiveInput,
  ])),
  "cai.turnier.10.scoresheet": tcontract(turnierOutputs["cai.turnier.10.scoresheet"], union([
    grouped("create", {
      game_id: uuid.optional(), partie_no: z.number().int().min(1).max(9).optional(), home_label: z.string().trim().max(200).optional(),
      away_label: z.string().trim().max(200).optional(), target_points: z.number().int().min(5).max(30).optional(), tense_at: z.number().int().min(1).max(29).optional(),
    }),
    grouped("show", { scoresheet_id: uuid }),
    grouped("entry", { ...sheetEntryInput }).refine(undoesByCorrection, undoesIssue),
    grouped("list", { game_id: uuid }),
  ])),
} as const;

export const K9_ACTION_SCHEMAS: Readonly<Record<K9ActionId, K9ActionSchemaContract>> = Object.freeze({
  "cai.meeting.01.series_list_show_create_update_delete": contract(meetingSeries),
  "cai.meeting.02.protocol_list_show_create_update_delete_advance_revert_updates_validat": contract(meetingProtocol),
  "cai.meeting.03.agenda_list_show_create_update_delete_reorder_start_complete_skip_appr": contract(meetingAgenda),
  "cai.meeting.04.note_list_list_protocol_create_update_delete": contract(meetingNotes),
  "cai.meeting.05.participant_list_add_update_remove_validate_unvalidate": contract(meetingParticipants),
  "cai.meeting.06.decision_create_agenda_update_cancel_option_add_options_add_promote": contract(meetingDecisions),
  "cai.meeting.07.voting_open_close_results_eligible_tally": contract(meetingVoting),
  "cai.meeting.08.vote_cast_cast_bulk_proxy_proxy_bulk_option_retract_retract": contract(meetingVote),
  "cai.meeting.09.resolution_list_list_protocol_show_history_create_update_approve_decli": contract(meetingResolution),
  "cai.meeting.10.entry_list_show_show_agenda_create_update_delete": contract(meetingEntry),
  "cai.meeting.11.attachment_list_add_remove": contract(meetingAttachment),

  "cai.tournament.01.series_list": contract(single({ ...pagination })),
  "cai.tournament.02.series_show": contract(single({ series_id: uuid })),
  "cai.tournament.03.series_create": contract(tournamentSeriesCreate),
  "cai.tournament.04.series_update": contract(single({ series_id: uuid, changes: safeObject })),
  "cai.tournament.05.series_delete": contract(single({ series_id: uuid })),
  "cai.tournament.06.execution_create": contract(single({ series_id: uuid, execution: safeObject })),
  "cai.tournament.07.execution_link": contract(single({ tournament_id: uuid, event_id: uuid.nullable() })),
  "cai.tournament.08.list": contract(single({ department_id: uuid.optional(), status: short.optional(), ...pagination })),
  "cai.tournament.09.show": contract(single({ tournament_id: uuid, timezone: timezone.default("Europe/Berlin") })),
  "cai.tournament.10.update": contract(single({ tournament_id: uuid, changes: safeObject })),
  "cai.tournament.11.delete": contract(single({ tournament_id: uuid, booking })),
  "cai.tournament.12.status": contract(single({ tournament_id: uuid, status: z.enum(["draft", "registration", "draw", "scheduled", "active", "completed", "cancelled", "archived"]) })),
  "cai.tournament.13.participants": contract(single({ tournament_id: uuid, limit: z.number().int().min(1).max(500).default(100) })),
  "cai.tournament.14.mannschaft": contract(tournamentParticipant),
  "cai.tournament.15.participant": contract(tournamentParticipant),
  "cai.tournament.16.participant_withdraw": contract(single({ tournament_id: uuid, participant_id: uuid, mode: z.enum(["cancel", "walkover"]).optional() })),
  "cai.tournament.17.participant_reinstate": contract(single({ tournament_id: uuid, participant_id: uuid })),
  "cai.tournament.18.participant_remove": contract(single({ tournament_id: uuid, participant_id: uuid })),
  "cai.tournament.19.start": contract(single({ tournament_id: uuid })),
  "cai.tournament.20.matches": contract(tournamentMatches),
  "cai.tournament.21.matches_clear": contract(single({ tournament_id: uuid, phase: z.enum(["group", "finals", "all"]).default("all"), booking })),
  "cai.tournament.22.reset": contract(single({ tournament_id: uuid })),
  "cai.tournament.23.redraw": contract(single({ tournament_id: uuid, draw_plan: drawPlan })),
  "cai.tournament.24.standings": contract(single({ tournament_id: uuid })),
  "cai.tournament.25.preview": contract(single({ tournament_id: uuid, output_format: z.literal("html").default("html") })),
  "cai.tournament.26.draw": contract(single({ tournament_id: uuid, draw_plan: drawPlan })),
  "cai.tournament.27.draw_confirm": contract(single({ tournament_id: uuid })),
  "cai.tournament.28.schedule_generate": contract(single({
    tournament_id: uuid, match_minutes: z.number().int().min(1).max(1_440).optional(), break_minutes: z.number().int().min(0).max(1_440).optional(),
    field_count: z.number().int().min(1).max(500).optional(), first_kickoff: dateTime.optional(), auto_book: z.boolean().default(true), dry_run: z.boolean().default(false),
  })),
  "cai.tournament.29.match_schedule": contract(single({
    match_id: uuid, starts_at: dateTime.optional(), ends_at: dateTime.optional(), location: short.optional(), match_number: z.number().int().min(1).optional(),
    schedule_status: z.enum(["proposed", "confirmed", "postponed"]).default("proposed"),
  }).refine((value) => value.starts_at || value.ends_at || value.location || value.match_number, "Mindestens eine Spielplanänderung ist erforderlich.")),
  "cai.tournament.30.match_delete": contract(single({ match_id: uuid, booking })),
  "cai.tournament.31.match_result": contract(single({
    match_id: uuid, result_status: z.enum(["draft", "confirmed"]).default("confirmed"), result_type: z.enum(["played", "walkover", "retired", "no_show", "no_contest"]).default("played"),
    winner_side_id: z.enum(["home", "away"]).optional(), score_home: z.number().int().min(0).max(999).optional(), score_away: z.number().int().min(0).max(999).optional(), score: safeObject.optional(),
  }).superRefine((value, ctx) => {
    if (value.result_type === "played" && value.score === undefined && (value.score_home === undefined || value.score_away === undefined)) ctx.addIssue({ code: "custom", message: "Ein gespieltes Ergebnis benötigt Tore oder Satzdaten." });
    if (!["played", "no_contest"].includes(value.result_type) && !value.winner_side_id) ctx.addIssue({ code: "custom", message: "Die Sonderwertung benötigt eine Gewinnerseite." });
  })),
  "cai.tournament.32.deadline": contract(union([
    grouped("show", { tournament_id: uuid, phase: z.enum(["group", "finals", "all"]).default("group") }),
    grouped("set_deadline", { tournament_id: uuid, phase: z.enum(["group", "finals", "all"]).default("group"), deadline_at: dateTime }),
    grouped("set_policy", { tournament_id: uuid, policy: z.enum(["manual", "auto_no_contest"]) }),
  ])),
  ...turnierSchemas,
});
