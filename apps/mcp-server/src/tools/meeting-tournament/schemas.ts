import { z } from "zod";

import { isIanaTimeZone } from "../event-plan/calendar.ts";
import type { K9ActionId, K9ActionSchemaContract } from "./types.ts";

const uuid = z.string().uuid();
const short = z.string().trim().min(1).max(300);
const text = z.string().max(30_000);
const dateTime = z.string().datetime({ offset: true });
const timezone = z.string().min(3).max(100).refine(isIanaTimeZone, "IANA-Zeitzone erforderlich.");
const confirmation = z.object({ preview_id: uuid, confirmation_token: z.string().min(32).max(256) }).strict();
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
const turnierMember = z.object({ name: z.string().trim().min(1).max(120), member_id: uuid.optional(), user_id: uuid.optional(), gender: turnierGender.optional() }).strict();
const turnierEntry = z.object({
  name: z.string().trim().min(1).max(200), start_no: z.number().int().min(1).max(9999).optional(),
  // Without kind the service decides: Watten takes pair, tennis the kind of the competition (tennis-core v2).
  kind: z.enum(["pair", "team", "single"]).optional(), members: z.array(turnierMember).max(12).default([]),
  // Competition of the tournament (turnier-rahmen v1); without it the entry belongs to `main`.
  competition_id: uuid.optional(),
}).strict();
// Frame settings (turnier-rahmen v1): who enters results; locked once the tournament runs.
const turnierFrameSettings = z.object({ result_entry: z.enum(["organizer", "report_confirm", "report_final"]).nullable().optional() }).strict();
const turnierEntryKind = z.enum(["pair", "team", "single"]);
const turnierSide = z.object({ wins: z.number().int().min(0).max(9), points: z.number().int().min(0).max(300) }).strict();
const turnierTournament = { tournament_id: uuid } as const;
const wattenRound = z.int().min(1).max(20);
const scheduleSlot = z.strictObject({ round: wattenRound, starts_at: dateTime, status: z.enum(["planned", "binding"]) });
const roundSchedule = z.array(scheduleSlot).max(20).refine(slots => new Set(slots.map(slot => slot.round)).size === slots.length);
// View settings (turnier-ansicht v1): levels, short names, name periods in years.
const viewVisibility = z.enum(["admins", "members", "public"]);
const viewSlug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/);
const retentionYears = z.number().int().min(0).max(20).nullable();
// One scoresheet entry. kind "violation" reports a rule break: side is the side that broke the
// rule, the service books the tournament's consequence for the opponent (watten-penalty-rules v1).
const sheetEntryInput = {
  client_entry_id: uuid.optional(), after_seq: z.int().nonnegative().optional(), writer_gen: z.int().nonnegative().optional(), undoes_seq: z.int().positive().optional(),
  scoresheet_id: uuid, side: z.enum(["home", "away"]), points: z.number().int().min(-30).max(30).optional(),
  kind: z.enum(["game", "penalty", "correction", "violation"]).default("game"), note: z.string().trim().max(200).optional(),
  rule: z.enum(["tense_bid", "overbid"]).optional(), value_before: z.number().int().min(2).max(30).optional(),
} as const;
// Outputs of the v2 core: typed and stripped (ratchet BUG da6abb50). A critical operation
// answers first with the confirmation preview of AgendaActionPolicy, so every output also
// carries its typed form.
const oStr = z.string().max(300);
const oText = z.string().max(4000);
const oInt = z.number().int();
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
const oMember = z.object({
  name: oStr, member_id: uuid.nullish(), role: oStr.optional(), confirmed_at: oStr.nullish(), gender: oStr.nullish(),
}).strip();
const oEntry = z.object({
  id: uuid, start_no: oInt, name: oStr, kind: oStr, status: oStr,
  members: z.array(oMember).max(12),
  competition_id: uuid.nullable(),
  // turnier-ansicht v1, 1.3: whether the name is hidden (never who objected); the hide_name answer names the entry by entry_id.
  hide_name: z.boolean(), hidden_by_manager: z.boolean(), entry_id: uuid,
}).partial().strip();
// The service includes evidence only for management. Keep it out of registration and public views.
const oManagedEntry = oEntry.extend({
  members: z.array(oMember.extend({
    informed: z.object({ at: dateTime, via: z.enum(["self", "management"]), notice: z.literal([1, 2]) }).strip().nullish(),
  })).max(12).optional(),
});
// Player entries and scoresheet bookings share the key "entries" on different reads.
const oPlayerEntry = oEntry.extend({
  start_no: oInt, label: oStr.nullish(), tense_turns: oInt.nonnegative().nullish(),
  members: z.array(oMember.omit({ gender: true })).max(12).optional(),
});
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
const oSolo = z.object({ id: uuid, display_name: oStr, status: oStr, entry_id: uuid.nullable(), created_at: oStr.nullable() }).partial().strip();
const oRegistration = {
  tournament_id: uuid, title: oStr, status: oStr, starts_at: oStr.nullable(), venue: oStr.nullable(), entry_fee: oInt.nullable(),
  open: z.boolean(), closes_at: oStr.nullable(), max_entries: oInt.nullable(), places_taken: oInt, places_free: oInt.nullable(),
  teams_confirmed: oInt, teams_waiting_partner: oInt, solos_open: oInt, waitlist: oInt, partner_mode: oStr, entry_mode: oStr,
} as const;
const oRound = z.object({
  id: uuid, number: oInt, label: oStr, status: oStr, draw_mode: oStr, random_seed: oInt.nullable(), repeat_count: oInt, games_total: oInt, games_confirmed: oInt,
}).partial().strip();
const oTeamRef = z.object({ label: oStr, entry_id: uuid, start_no: oInt.nullable(), name: oStr.nullable() }).partial().strip();
const oGameState = { place_id: uuid.nullable(), place_name: oStr.nullable(), result_version: oInt, replayed: z.boolean(), changed: z.boolean() };
const oGame = z.object({
  ...oGameState, writer_gen: oInt, writer: oStr.nullable(),
  id: uuid, round: oInt.nullable(), table_no: oInt, home: oTeamRef, away: oTeamRef.nullable(), is_bye: z.boolean(),
  result: oResult.nullable(), result_source: oStr.nullable(), status: oStr, label: oStr,
  claimed: z.boolean(), writer_name: oStr.nullable(), claimed_at: oStr.nullable(),
  // watten-result-entry v1: the reporting side and the other side's dispute (status may be "disputed").
  reported_side: oStr.nullable(),
  dispute: z.object({ by_side: oStr, result: oResult.nullable(), at: oStr }).partial().strip().nullable(),
}).partial().strip();
const oEdition = z.object({
  tournament_id: uuid, starts_at: oStr.nullable(), status: oStr, edition: oStr.nullable(), preset: oStr.nullable(),
}).partial().strip();
const oRoundSchedule = z.array(scheduleSlot.strip()).max(20);
const oTrack = z.object({
  id: uuid, series_id: uuid, title: oStr, every_years: oInt.nullable(), month: oInt.nullable(), position: oInt, version: oInt,
  last: oEdition.nullable(), running: oEdition.nullable(), planned: oEdition.nullable(), state: oStr, missing_date: z.boolean(),
  series: z.object({ id: uuid, title: oStr, sport: oStr }).partial().strip(),
  counts: z.object({ editions: oInt, history: oInt }).partial().strip(),
  suggestion: z.object({ date: oStr, time: oStr, creatable_from: oStr, creatable: z.boolean(), copy_from: uuid }).partial().strip().nullable(),
}).partial().strip();
const oHistory = z.object({
  id: uuid, series_id: uuid, track_id: uuid.nullable(), title: oStr, year: oInt, champion_label: oStr.nullable(),
  story: z.string().max(500).nullable(), version: oInt, anonymized_at: oStr.nullable(),
}).partial().strip();
const oPlace = z.object({
  id: uuid, name: oStr, kind: oStr, sort_order: oInt, parent_id: uuid.nullable(), is_blocked: z.boolean(), block_reason: oStr.nullable(),
  object_id: uuid.nullable(), layout_item_id: oStr.nullable(), version: oInt, busy_game: uuid.nullable(),
}).partial().strip();
const oTournament = {
  round_schedule: oRoundSchedule,
  track_id: uuid.nullable(), track: oTrack, preset: oStr.nullable(), copied_from: uuid.nullable(), venue_mode: oStr,
  layout_id: uuid.nullable(), layout_version: oInt.nullable(), places: z.array(oPlace).max(60),
  age_class: oStr.nullable(), live_scores: oStr, engagement: z.object({ reactions: z.boolean(), tips: z.boolean(), cheers: z.boolean() }).partial().strip(),
  id: uuid, club_id: uuid, title: oStr, sport: oStr, format: oStr, status: oStr, allowed_next: z.array(oStr).max(10), settings: oSettings,
  series_id: uuid.nullable(), starts_at: oStr.nullable(), venue: oStr.nullable(), notes: oText.nullable(), is_public: z.boolean(),
  current_round: oInt, version: oInt, created_at: oStr.nullable(), round: oInt, pairings_missing: z.boolean(),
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
  ...oGameState, writer_gen: oInt,
  id: uuid, game_id: uuid.nullable(), partie_no: oInt, home_label: oStr, away_label: oStr, target_points: oInt, tense_at: oInt, status: oStr,
  winner: oStr.nullable(), score: z.object({ home: oInt, away: oInt }).strip(), tense: z.object({ home: z.boolean(), away: z.boolean() }).strip(),
  needed: z.object({ home: oInt, away: oInt }).strip(), finished: z.boolean(),
  entries: z.array(z.object({ seq: oInt, client_entry_id: uuid.nullable(), undoes_seq: oInt.nullable(), side: oStr, points: oInt, kind: oStr, note: oStr.nullable(), rule: oStr.nullable() }).partial().strip()).max(500),
  game_result: oResult.nullable(), game_status: oStr,
  violation: z.object({ rule: oStr, booked_side: oStr, booked_kind: oStr, booked_points: oInt, hand: oStr.nullable() }).partial().strip().nullable(),
} as const;
const oSheetObject = z.object(oSheet).partial().strip();
const oPodium = z.object({ rank: oInt, name: oStr.nullable(), points: oInt, wins: oInt, prize: oInt.nullable() }).partial().strip();
const oSeries = {
  ranking_order: oStr, history_ids: z.array(uuid).max(500),
  id: uuid, title: oStr, sport: oStr, description: oText.nullable(),
  // View settings (turnier-ansicht v1, 1.1) and the editions due for anonymisation (7.3).
  visibility: oStr, names_retention: z.object({ winners: oInt.nullable(), others: oInt.nullable() }).partial().strip(),
  appearance: oStr, cover_file_id: uuid.nullable(), slug: oStr.nullable(), version: oInt, anonymize_due: z.array(uuid).max(500),
  honor_roll: z.array(z.object({
    tournament_id: uuid, title: oStr, status: oStr, starts_at: oStr.nullable(),
    podium: z.array(z.object({
      rank: oInt, name: oStr.nullable(), prize: oInt.nullable(),
      totals: z.object({ points: oInt, wins: oInt, diff: oInt, matches_won: oInt }).partial().strip(),
    }).partial().strip()).max(10),
  }).partial().strip()).max(500),
} as const;
const oRow = z.object({ label: oStr,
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
const oSet = z.object({ home: oInt, away: oInt, tiebreak: z.array(oInt).max(2), match_tiebreak: z.boolean(), completed: oStr }).partial().strip();
const oScore = z.object({ home: oInt, away: oInt }).partial().strip();
const oMatchResult = z.object({
  type: oStr, winner: oStr.nullable(), sets: z.array(oSet).max(5), retired_at: z.object({ set_no: oInt, home: oInt, away: oInt }).partial().strip(),
  goals: oScore.nullable(), extra_time: oScore.nullable(), penalties: oScore.nullable(),
}).partial().strip();
// A schleiferl side lists its persons; its name is "Anna / Ben" (tennis-core v5).
const oMatchRef = z.object({ label: oStr,
  entry_id: uuid.nullable(), name: oStr.nullable(), start_no: oInt.nullable(), placeholder: oStr,
  players: z.array(oTeamRef).max(2),
}).partial().strip();
const oMatchFields = {
  ...oGameState,
  id: uuid, competition_id: uuid, bracket: oStr, phase: oStr, group: oStr.nullable(), round: oInt, slot: oInt, match_no: oInt.nullable(), label: oStr.nullable(), is_bye: z.boolean(),
  home: oMatchRef.nullable(), away: oMatchRef.nullable(), result: oMatchResult.nullable(),
  totals: z.object({ home: z.object({ sets: oInt, games: oInt, goals: oInt }).partial().strip(), away: z.object({ sets: oInt, games: oInt, goals: oInt }).partial().strip() }).partial().strip().nullable(),
  status: oStr, result_source: oStr.nullable(), reported_side: oStr.nullable(),
  dispute: z.object({ by_side: oStr, result: oMatchResult.nullable(), at: oStr }).partial().strip().nullable(), court: oStr.nullable(), starts_at: oStr.nullable(),
};
const oMatch = z.object(oMatchFields).partial().strip();
const oBracketRound = z.object({ round: oInt, label: oStr.nullable(), matches: z.array(oMatch).max(64) }).partial().strip();
// A row of a group table: counts only, no free text (BUG 7b331d46).
const oGroupRow = z.object({
  rank: oInt, entry_id: uuid, name: oStr.nullable(), played: oInt, wins: oInt, losses: oInt, sets_won: oInt, sets_lost: oInt, games_won: oInt, games_lost: oInt,
  // Football (fussball-core v1 section 4): draws, goals and points of the table.
  draws: oInt, goals_for: oInt, goals_against: oInt, points: oInt,
}).partial().strip();
const oGroup = z.object({
  name: oStr, position: oInt, complete: z.boolean(), entry_ids: z.array(uuid).max(128),
  entries: z.array(z.object({ entry_id: uuid, name: oStr.nullable() }).partial().strip()).max(128), table: z.array(oGroupRow).max(128),
}).partial().strip();
const oGroups = { complete: z.boolean(), groups: z.array(oGroup).max(16) };
// The view (turnier-ansicht v1, sections 3-5): names only as the service's label, no person data.
const oViewSide = z.object({ start_no: oInt.nullable(), label: oStr.nullable() }).partial().strip();
const oViewRow = z.object({ rank: oInt, rank_shared: z.boolean(), start_no: oInt, label: oStr.nullable(), wins: oInt, matches_won: oInt, points: oInt, diff: oInt, note: oStr.nullable() }).partial().strip();
const oTenseScore = z.union([oInt, oScore]).nullish();
const oTenseFrom = z.object({ home: oTenseScore, away: oTenseScore }).strip().nullable();
const oViewTable = z.object({
  ref: oStr, round: oInt, place: oStr.nullable(),
  table_no: oInt, status: oStr, source: oStr.nullable(), home: oViewSide.nullable(), away: oViewSide.nullable(), result: oResult.nullable(),
  live: z.object({
    partie_no: oInt, home_points: oInt, away_points: oInt, home_tense: z.boolean(), away_tense: z.boolean(), partien: oScore,
    tense_from: oTenseFrom, total_points: oScore.nullable(), last_play: z.object({ side: oStr, points: oInt }).strip().nullable(),
  }).partial().strip().nullable(),
}).partial().strip();
// Without a valid ticker link a step contains only the two scores, even after expiry.
const oStep = z.object({
  home: oInt, away: oInt, step_no: oInt.optional(), play_no: oInt.nullish(), side: oStr.nullish(),
  points: oInt.nullish(), undoes_step_no: oInt.nullish(), protected: z.boolean().optional(),
}).strip();
const oCourse = z.object({
  complete: z.boolean(), truncated: z.boolean(), consistent: z.boolean(),
  partien: z.array(z.object({
    partie_no: oInt, winner: oStr.nullable(), tense_from: oTenseFrom, steps: z.array(oStep).max(60),
  }).partial().strip()).max(4),
}).partial().strip();
const oViewCore = z.object({
  kind: oStr, rounds_planned: oInt, round_schedule: oRoundSchedule, current_round: oInt, pairings_missing: z.boolean(),
  settings: z.object({ games_per_match: oInt, target_points: oInt, tense_at: oInt, ranking: z.array(oStr).max(10) }).partial().strip(),
  tables: z.array(oViewTable).max(300), standings: z.array(oViewRow).max(500),
  podium: z.array(z.object({ rank: oInt, label: oStr.nullable(), wins: oInt, points: oInt }).partial().strip()).max(10),
  stats: z.object({
    games_total: oInt, games_confirmed: oInt, avg_game_points: z.number().nullable(),
    best_side_points: z.object({ points: oInt, label: oStr.nullable() }).partial().strip().nullable(),
    biggest_margin: z.object({ margin: oInt, label: oStr.nullable() }).partial().strip().nullable(),
  }).partial().strip(),
}).partial().strip();
// turnier-mitmachen v1 §3: counts per reaction (a reaction without any is missing).
const oReactions = z.object({ applaus: oInt, staunen: oInt, lachen: oInt }).partial().strip();
const oTickerItem = z.object({
  seq: oInt, at: oStr.nullable(), kind: oStr, ref_seq: oInt.nullable(), withdrawn: z.boolean(), highlight: z.boolean(),
  data: z.object({
    ref: oStr, step_no: oInt, play_no: oInt.nullable(),
    round: oInt.nullable(), tables: oInt, table_no: oInt, partie_no: oInt, winner: oStr.nullable(), home_points: oInt, away_points: oInt,
    home: oViewSide.nullable(), away: oViewSide.nullable(), result: oResult.nullable(),
    rule: oStr, offender: oStr, beneficiary: oStr, booking: oStr, points: oInt, side: oStr,
  }).partial().strip(),
  // turnier-mitmachen v1 §3: counts only; mine only in the answer to the person itself.
  reactions: oReactions, mine: oStr.nullable(),
}).partial().strip();
// Protected bookings and their withdrawals never carry labels, even if names are public.
const oStartOnly = oViewSide.pick({ start_no: true }).nullable().optional();
const oNumberedEvent = oTickerItem.extend({
  kind: z.enum(["rule_break", "penalty_booked", "protected_withdrawn", "play_booked", "play_withdrawn"]),
  data: oTickerItem.shape.data.unwrap().extend({ home: oStartOnly, away: oStartOnly }).optional(),
});
const oLabel = z.object({ label: oStr, ref: oStr }).partial().strip();
const oRank = oLabel.extend({ rank: oInt, rank_shared: z.boolean(), titles: oInt, wins: oInt, points: oInt, starts: oInt }).partial();
const oExplain = z.object({ counted_editions: oInt, excluded_starts: oInt }).partial().strip();
const oChart = z.array(z.object({ edition: oStr.nullable(), value: z.number() }).strip()).max(500);
const oView = {
  ...oViewTable.shape, course: oCourse.nullable(), truncated: z.boolean(),
  next: z.array(z.object({ ref: oStr, round: oInt, place: oStr.nullable(), starts_at: oStr.nullable(), take: oStr }).partial().strip()).max(10),
  cheers: z.object({ home: oInt, away: oInt, mine: oStr.nullable(), open: z.boolean() }).partial().strip().nullable(),
  scope: oStr, order: oStr, order_source: oStr, explain: oExplain, last: oInt, object: z.boolean(), track_id: uuid.nullable(),
  a: oStr, b: oStr, played: oInt, a_won: oInt, b_won: oInt, drawn: oInt,
  honor_roll: z.array(z.object({
    tournament_id: uuid, edition: oStr.nullable(), title: oStr, winners: z.array(oLabel).max(500), starts: oInt,
  }).partial().strip()).max(500),
  eternal: z.object({ items: z.array(oRank).max(5), explain: oExplain }).partial().strip(),
  charts: z.object({ winner_wins: oChart, avg_points: oChart }).partial().strip(),
  lead: z.object({ kind: oStr, count: oInt, previous_edition: oStr.nullable() }).partial().strip(),
  // tournament (section 4)
  id: uuid, club_id: uuid, series_id: uuid.nullable(), edition: oStr.nullable(), title: oStr, sport: oStr, format: oStr, status: oStr, phase: oStr,
  starts_at: oStr.nullable(), venue: oStr.nullable(), appearance: oStr, video: z.object({ provider: oStr, id: oStr }).partial().strip().nullable(),
  registration: z.object({ open: z.boolean(), closes_at: oStr.nullable(), max_entries: oInt.nullable(), places_free: oInt.nullable(), entry_fee: oInt.nullable() }).partial().strip(),
  core: oViewCore.nullable(),
  reset_seq: oInt, filters: z.array(oStr).max(100),
  // Keep ticker rows separate from tables and rankings, which may contain public labels.
  items: z.array(z.union([
    oNumberedEvent, oTickerItem.required({ kind: true }),
    oRank.extend({
      ...oViewTable.shape,
      id: uuid.optional(), series_id: uuid.nullish(), title: oStr.optional(), edition: oStr.nullish(), sport: oStr.optional(),
      status: oStr.optional(), phase: oStr.optional(), starts_at: oStr.nullish(),
    }),
  ])).max(200), last_seq: oInt, has_more: z.boolean(),
  // series (section 3)
  description: oText.nullable(), cover_file_id: uuid.nullable(), slug: oStr.nullable(),
  editions: z.array(z.union([oStr.nullable(), z.object({
    tournament_id: uuid, edition: oStr.nullable(), title: oStr, starts_at: oStr.nullable(), status: oStr, venue: oStr.nullable(), entries: oInt,
    podium: z.array(z.object({ rank: oInt, label: oStr.nullable() }).partial().strip()).max(10),
    // player card (turnier-mitmachen v1 §1)
    series_id: uuid.nullable(), rank: oInt.nullable(), rank_shared: z.boolean(), final: z.boolean(), wins: oInt.nullable(),
    matches_won: oInt.nullable(), points: oInt.nullable(),
  }).partial().strip()])).max(500),
  current: z.object({ tournament_id: uuid, edition: oStr.nullable(), status: oStr }).partial().strip().nullable(),
  // series: the title holders; player card: the number of own titles
  titles: z.union([oInt, z.array(z.object({ label: oStr, count: oInt, editions: z.array(oStr.nullable()).max(200) }).partial().strip()).max(10)]),
  records: z.array(z.object({ key: oStr, value: z.number(), label: oStr.nullable(), edition: oStr.nullable(), holders: z.array(oLabel).max(3) }).partial().strip()).max(100),
  counts: z.object({ editions: oInt, entries: oInt }).partial().strip(),
  // resolve (section 2)
  kind: oStr,
  // turnier-mitmachen v1: player card (1), reactions (3), tips (4)
  entries: oInt,
  badges: z.array(z.object({ key: oStr, value: oInt, series_id: uuid, edition: oStr.nullable() }).partial().strip()).max(100),
  head_to_head: z.union([
    z.array(z.object({ opponent_label: oStr, played: oInt, won: oInt }).partial().strip()).max(10),
    z.object({ a: oStr, b: oStr, played: oInt, a_won: oInt, b_won: oInt, drawn: oInt, editions: z.array(oStr.nullable()).max(500) }).partial().strip(),
  ]).nullable(),
  reactions_version: oInt, seq: oInt, reactions: oReactions, mine: z.union([oStr, oRank]).nullable(),
  tips: z.object({ count: oInt, mine: oInt.nullable(), winner_start_nos: z.array(oInt).max(50), correct: oInt }).partial().strip(),
} as const;
const oPresetScalar = z.union([oStr, z.number(), z.boolean()]);
const oPresetField = z.object({
  key: oStr, type: oStr, min: z.number(), max: z.number(), advanced: z.boolean(), options: z.array(oPresetScalar).max(100),
  default: z.union([oPresetScalar, z.array(z.union([oPresetScalar, z.array(oInt).max(2)])).max(100)]).nullable(),
}).partial().strip();
const turnierOutputs = {
  "cai.turnier.11.tracks": { ...oTrack.shape, tracks: z.array(oTrack).max(500), deleted: z.boolean() },
  "cai.turnier.12.places": {
    ...oPlace.shape, places: z.array(oPlace).max(60), venue_mode: oStr, deleted: z.boolean(), free_until: oStr.nullable(),
    moved: z.array(z.object({ game_id: uuid, match_id: uuid, from_place_id: uuid.nullable(), to_place_id: uuid }).partial().strip()).max(3000),
  },
  "cai.turnier.01.presets": { sports_meta: z.array(z.object({ key: oStr, place_word: oStr, unit: oStr, self_registration: z.array(oStr).max(10), result_form: oStr }).partial().strip()).max(10),
    presets: z.array(z.object({ key: oStr, label: oStr, title: oStr, schema: z.array(oPresetField).max(200), sport: oStr, format: oStr, description: oText.nullable(), settings: oSettings, frame_settings: oFrameSettings }).partial().strip()).max(20), sports: z.array(oStr).max(10), formats: z.array(oStr).max(10) },
  "cai.turnier.02.series": { ...oSeries, ...oHistory.shape, history: z.array(oHistory).max(500), deleted: z.boolean(), series: z.array(z.object(oSeries).partial().strip()).max(500) },
  "cai.turnier.03.tournament": { ...oTournament, tournaments: z.array(oTournamentObject).max(500), entries: z.array(oManagedEntry).max(500), rounds: z.array(oRound).max(20), deleted: z.boolean() },
  "cai.turnier.04.entries": { id: uuid, start_no: oInt, name: oStr, kind: oStr, status: oStr, members: oManagedEntry.shape.members, entries: z.array(oManagedEntry).max(500) },
  "cai.turnier.05.control": {
    ...oTournament, ready: z.boolean(), seed: oInt, draw_fingerprint: oStr,
    checks: z.array(z.object({ key: oStr, ok: z.boolean(), have: oInt, need: oInt, count: oInt, free: oInt, blocking: z.boolean() }).partial().strip()).max(100),
    pairings: z.array(z.object({ table_no: oInt, place_id: uuid.nullable(), home: oTeamRef, away: oTeamRef.nullable() }).partial().strip()).max(500),
  },
  "cai.turnier.06.pairings": { round: oRound, games: z.array(oGame).max(300) },
  "cai.turnier.07.games": { tournament_id: uuid, current_round: oInt, pairings_missing: z.boolean(), games: z.array(oGame).max(3000) },
  "cai.turnier.08.result": oGame.shape,
  "cai.turnier.09.evaluate": {
    tournament_id: uuid, status: oStr, ranking: z.array(oStr).max(10), rows: z.array(oRow).max(500),
    tournament: oTournamentObject, entries: oInt, rounds_done: oInt, rounds_planned: oInt, games_total: oInt, games_confirmed: oInt, byes: oInt,
    repeat_pairings: oInt, best_match_points: z.object({ points: oInt, name: oStr.nullable() }).partial().strip().nullable(), podium: z.array(oPodium).max(50),
    shared_ranks: z.array(oInt).max(500), prize_pool: oInt.nullable(), prizes_paid: oInt.nullable(), entry_fee_total: oInt.nullable(),
    // Tennis summary (tennis-core v1).
    matches: oInt, matches_confirmed: oInt, matches_disputed: oInt, placements: oInt,
  },
  "cai.turnier.10.scoresheet": { ...oSheet, scoresheets: z.array(oSheetObject).max(20) },
  "cai.turnier.11.registration": {
    ...oRegistration, settings: z.object({ open: z.boolean(), entry_mode: oStr, max_entries: oInt.nullable(), closes_at: oStr.nullable(), partner_mode: oStr }).partial().strip(),
    ...oInvitationFields, invitations: z.array(oInvitation).max(500),
    entries: z.array(oEntry).max(500), solos: z.array(oSolo).max(1000), kind: oStr.nullable(), role: oStr, entry: oEntry, solo: oSolo,
    // Shown once to the captain to pass on to the partner; the service stores only its hash.
    invite_token: z.string().min(20).max(200).nullable(), left: oStr, teams: z.array(oEntry).max(250), left_over: z.array(oSolo).max(1000),
    // The naming mode for the privacy notice before signing up; mine: the own objection (turnier-ansicht v1, 1.3, 7.2).
    visibility: oStr, public_names: oStr, mine: z.boolean(), hide_name: z.boolean(),
  },
  "cai.turnier.12.play": {
    series_id: uuid.nullable(), title: oStr, sport: oStr, format: oStr, edition: oStr.nullable(), prize_places: oInt.min(0).max(20),
    ...oGame.shape, ...oMatchFields, home: z.union([oMatchRef, oTeamRef]).nullable(), away: z.union([oMatchRef, oTeamRef]).nullable(),
    result: z.union([oResult, oMatchResult]).nullable(), round: oInt.nullable(),
    matches: z.array(oMatch).max(500), rounds: z.array(oBracketRound).max(10), third_place: oMatch.nullable(), play_off: z.array(oMatch).max(4),
    tournament_id: uuid, current_round: oInt, pairings_missing: z.boolean(),
    games: z.array(oGame.extend({ confirmed_by_role: z.enum(["management", "both_sides"]).nullish() })).max(3000),
    ranking: z.array(oStr).max(10), rows: z.array(oRow).max(500), ...oSheet, scoresheets: z.array(oSheetObject).max(20), ...oGroups,
    entries: z.array(z.union([oPlayerEntry, oSheet.entries.element])).max(500),
  },
  "cai.turnier.13.competitions": { ...oCompetitionFields, competitions: z.array(oCompetition).max(50), deleted: z.boolean() },
  "cai.turnier.14.tennis_draw": {
    competition_id: uuid, seeds: z.array(z.object({ entry_id: uuid, seed: oInt }).strip()).max(128), byes: z.array(uuid).max(64),
    rounds: z.array(oBracketRound).max(10), third_place: oMatch.nullable(), play_off: z.array(oMatch).max(4), ...oGroups,
    // The consolation of a knockout (tennis-core v6): its own rounds.
    consolation: z.array(oBracketRound).max(10),
  },
  "cai.turnier.15.matches": { ...oMatchFields, tournament_id: uuid, matches: z.array(oMatch).max(500), ...oGroups },
  "cai.turnier.16.view": oView,
} as const;

const registrationSettings = { open: z.boolean().optional(), entry_mode: z.enum(["closed", "open", "invitation"]).optional(), max_entries: z.number().int().min(2).max(500).nullable().optional(), closes_at: dateTime.nullable().optional(), partner_mode: z.enum(["draw", "organizer"]).optional() };
const notice = z.literal([1, 2]).optional();
const rankingOrder = z.enum(["titles", "wins", "points"]);
const startRef = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}:[1-9][0-9]{0,3}$/iu);
const viewPage = { after: z.int().nonnegative().optional(), limit: z.int().min(1).max(100).optional() };
const seriesScope = { series_id: uuid, track_id: uuid.optional() };
const competitionKey = z.string().regex(/^[a-z0-9_]{1,32}$/u).optional();
const version = z.int().positive();
const trackTitle = z.string().trim().min(1).max(195);
const rhythm = { title: trackTitle, every_years: z.int().min(1).max(10).nullish(), month: z.int().min(1).max(12).nullish() };
const trackFields = { ...rhythm, position: z.int().min(0).max(999).optional() };
const completeRhythm = (i: { every_years?: number | null; month?: number | null }) => (i.every_years == null) === (i.month == null);
const historyFields = {
  title: trackTitle, year: z.int().min(1900).refine((year) => year < Number(new Intl.DateTimeFormat("en", { timeZone: "Europe/Berlin", year: "numeric" }).format(new Date()))),
  track_id: uuid.nullish(), champion_label: z.string().max(200).nullish(), story: z.string().max(500).nullish(), informed: z.boolean().optional(),
};
const informedHistory = (i: { champion_label?: string | null; story?: string | null; informed?: boolean }) =>
  !(i.champion_label || i.story) || i.informed === true;
const placeName = z.string().trim().min(1).max(40);
const placeFields = { name: placeName, kind: z.enum(["table", "court", "field"]).optional() };
const placeKey = { place_id: uuid };
const resultGuard = { client_op_id: uuid.optional(), expect_version: z.int().nonnegative().optional() };
const writerGuard = { ...resultGuard, writer_gen: z.int().nonnegative().optional() };
const gameTarget = { game_id: uuid, ...writerGuard };
const tableTarget = {
  ...turnierTournament, table_no: z.int().min(1).max(500), round: z.int().min(1).max(20).optional(), game_id: uuid.optional(), ...writerGuard,
};
const validTable = (i: { game_id?: string; client_op_id?: string; expect_version?: number; writer_gen?: number }) =>
  !!i.game_id || (i.client_op_id === undefined && i.expect_version === undefined && i.writer_gen === undefined);
const claimFields = { name: z.string().trim().min(1).max(120).optional(), takeover: z.boolean().optional() };
const counterResult = { home: turnierSide.optional(), away: turnierSide.optional() };
const bothSides = (i: { home?: unknown; away?: unknown }) => !!i.home === !!i.away;
const validUndo = (i: { kind: string; undoes_seq?: number }) => i.undoes_seq === undefined || i.kind === "correction";

const turnierSchemas = {
  "cai.turnier.01.presets": tcontract(turnierOutputs["cai.turnier.01.presets"], single({})),
  "cai.turnier.02.series": tcontract(turnierOutputs["cai.turnier.02.series"], union([
    grouped("list", {}), grouped("show", { series_id: uuid }),
    grouped("create", { title: z.string().trim().min(1).max(200), sport: z.enum(["watten", "football", "tennis"]).default("watten"), description: z.string().max(2000).optional(),
      slug: viewSlug.nullish(), appearance: z.enum(["club", "sport"]).optional(), visibility: viewVisibility.optional() }),
    grouped("update", { series_id: uuid, version: z.number().int().min(1), changes: z.object({
      title: z.string().trim().min(1).max(200).optional(), description: z.string().max(2000).nullable().optional(),
      visibility: viewVisibility.optional(), appearance: z.enum(["club", "sport"]).optional(), cover_file_id: uuid.nullable().optional(),
      names_retention: z.object({ winners: retentionYears.optional(), others: retentionYears.optional() }).strict().optional(),
      slug: viewSlug.nullish(), ranking_order: rankingOrder.optional(),
    }).strict() }),
    grouped("history_list", { series_id: uuid }),
    grouped("history_add", { series_id: uuid, ...historyFields }).refine(informedHistory),
    grouped("history_update", { history_id: uuid, version, changes: z.strictObject(historyFields).partial().refine(informedHistory) }),
    grouped("history_delete", { history_id: uuid }),
  ])),
  "cai.turnier.11.tracks": tcontract(turnierOutputs["cai.turnier.11.tracks"], union([
    grouped("list", { series_id: uuid }), grouped("list_club", { suggest_until: z.iso.date().optional() }),
    grouped("create", { series_id: uuid, ...trackFields }).refine(completeRhythm),
    grouped("update", { track_id: uuid, version, changes: z.strictObject(trackFields).partial() }),
    grouped("delete", { track_id: uuid }),
  ])),
  "cai.turnier.12.places": tcontract(turnierOutputs["cai.turnier.12.places"], union([
    grouped("list", turnierTournament),
    grouped("create", { ...turnierTournament, places: z.array(z.strictObject({ ...placeFields, parent_id: uuid.nullish() })).min(1).max(60) }),
    grouped("from_layout", { ...turnierTournament, layout_id: uuid, layout_version: version,
      item_ids: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,16}$/u)).min(1).max(60).refine((items) => new Set(items).size === items.length).optional() }),
    grouped("unlink_layout", turnierTournament),
    grouped("update", { ...placeKey, version, changes: z.strictObject({ ...placeFields, parent_id: uuid.nullish() }).partial() }),
    grouped("reorder", { ...turnierTournament, place_ids: z.array(uuid).min(1).max(60).refine((ids) => distinct(ids, (id) => id.toLowerCase())) }),
    grouped("block", { ...placeKey, reason: z.string().max(200).optional() }), grouped("unblock", placeKey), grouped("delete", placeKey),
    grouped("move", { ...turnierTournament, to_place_id: uuid, game_id: uuid.optional(), match_id: uuid.optional(), from_place_id: uuid.optional() })
      .refine((i) => [i.game_id, i.match_id, i.from_place_id].filter(Boolean).length === 1),
  ])),
  "cai.turnier.03.tournament": tcontract(turnierOutputs["cai.turnier.03.tournament"], union([
    grouped("list", { status: turnierStatus.optional(), series_id: uuid.optional() }),
    grouped("show", turnierTournament),
    grouped("create", {
      track_id: uuid.optional(), track: z.strictObject(rhythm).refine(completeRhythm).optional(), copy_from: uuid.optional(), request_key: uuid.optional(),
      places: z.array(z.strictObject({ ...placeFields, parent_name: placeName.nullish() })).max(60).optional(),
      registration: z.strictObject(registrationSettings).optional(),
      title: z.string().trim().min(1).max(200),
      preset: z.enum(["preiswatten", "preiswatten_11", "watten_abend_6", "tennis_ko", "tennis_ko_classic", "tennis_kurz", "tennis_ko_trost", "tennis_gruppen", "tennis_liga", "tennis_schleiferl", "fussball_turnier", "fussball_liga", "fussball_ko"]).optional(),
      // Sport and format come from the preset; the service replaces what is sent here.
      sport: z.enum(["watten", "tennis", "football"]).optional(), format: z.enum(["rounds", "knockout", "groups", "groups_knockout", "schleiferl"]).optional(), settings: turnierAnySettings.default({}),
      frame_settings: turnierFrameSettings.optional(),
      series_id: uuid.optional(), starts_at: dateTime.optional(), venue: z.string().trim().max(200).optional(), notes: z.string().max(4000).optional(), is_public: z.boolean().default(false),
    }).refine((i) => !!(i.preset || i.copy_from) && !(i.track && i.track_id) && (!(i.track || i.track_id) || !!i.series_id)),
    grouped("update", { ...turnierTournament, changes: z.object({
      round_schedule: roundSchedule.optional(),
      track_id: uuid.nullish(), age_class: z.enum(["adults", "youth"]).nullish(), confirm_adults: z.boolean().optional(),
      engagement: z.strictObject({ reactions: z.boolean(), tips: z.boolean(), cheers: z.boolean() }).partial().optional(),
      live_scores: z.enum(["off", "management", "reporters"]).optional(),
      title: z.string().trim().min(1).max(200).optional(), settings: turnierAnySettings.optional(), frame_settings: turnierFrameSettings.optional(), starts_at: dateTime.optional(),
      venue: z.string().trim().max(200).optional(), notes: z.string().max(4000).optional(), is_public: z.boolean().optional(),
      // View fields (turnier-ansicht v1, 1.2); names need the confirmation that everybody entered was informed.
      visibility: viewVisibility.optional(), public_names: z.enum(["start_no", "names"]).optional(), names_informed: z.boolean().optional(),
      slug: viewSlug.nullable().optional(),
      video: z.object({ provider: z.enum(["youtube", "vimeo"]), id: z.string().regex(/^[A-Za-z0-9_-]{6,20}$/) }).strict().nullable().optional(),
    }).strict() }),
    grouped("delete", { ...turnierTournament, confirm: z.boolean().optional() }),
    grouped("anonymize", { ...turnierTournament, confirm_title: z.string().trim().min(1).max(200) }),
  ])),
  "cai.turnier.04.entries": tcontract(turnierOutputs["cai.turnier.04.entries"], union([
    grouped("add", { ...turnierTournament, entries: z.array(turnierEntry).min(1).max(200), informed: z.boolean().default(false), notice }),
    grouped("update", { ...turnierTournament, entry_id: uuid, changes: z.object({
      name: z.string().trim().min(1).max(200).optional(), start_no: z.number().int().min(1).max(9999).optional(), members: z.array(turnierMember).max(12).optional(),
      hidden_by_manager: z.boolean().optional(), informed: z.boolean().optional(), notice,
    }).strict() }),
    grouped("withdraw", { ...turnierTournament, entry_id: uuid }),
    grouped("reinstate", { ...turnierTournament, entry_id: uuid }),
  ])),
  "cai.turnier.05.control": tcontract(turnierOutputs["cai.turnier.05.control"], union([
    grouped("open", turnierTournament), grouped("draft", turnierTournament),
    grouped("readiness", turnierTournament),
    grouped("draw_preview", { ...turnierTournament, seed: z.int().min(0).max(2_147_483_647).optional() }),
    grouped("start", { ...turnierTournament, expect_fingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/u).optional(), seed: z.number().int().min(0).max(2_147_483_647).optional() }),
    grouped("next_round", { ...turnierTournament, seed: z.number().int().min(0).max(2_147_483_647).optional() }),
    grouped("finish", { ...turnierTournament, early: z.boolean().default(false) }),
    grouped("cancel", turnierTournament), grouped("reset", turnierTournament),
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
    grouped("set", { ...gameTarget, home: turnierSide, away: turnierSide, confirm: z.boolean().default(false) }),
    grouped("confirm", gameTarget), grouped("claim", { ...gameTarget, ...claimFields, takeover: z.boolean().default(false) }), grouped("release", gameTarget),
    grouped("table_set", { ...tableTarget, home: turnierSide, away: turnierSide, confirm: z.boolean().default(false) }).refine(validTable),
    grouped("table_confirm", tableTarget).refine(validTable),
    grouped("table_claim", { ...tableTarget, ...claimFields, takeover: z.boolean().default(false) }).refine(validTable),
    grouped("table_release", tableTarget).refine(validTable),
  ])),
  "cai.turnier.09.evaluate": tcontract(turnierOutputs["cai.turnier.09.evaluate"], union([grouped("standings", turnierTournament), grouped("summary", turnierTournament)])),
  "cai.turnier.11.registration": tcontract(turnierOutputs["cai.turnier.11.registration"], union([
    grouped("status", turnierTournament),
    grouped("configure", { ...turnierTournament, ...registrationSettings }),
    grouped("list", turnierTournament),
    // Without pairs the open solos are drawn (seed); with pairs the organiser sets them by solo id.
    grouped("pair", { ...turnierTournament, seed: z.number().int().min(0).max(2_147_483_647).optional(), pairs: z.array(z.tuple([uuid, uuid])).min(1).max(100).optional() }),
    grouped("remove_solo", { ...turnierTournament, solo_id: uuid }),
    grouped("register", {
      ...turnierTournament, hide_name: z.boolean().optional(), notice, as: z.enum(["team", "solo", "single"]), display_name: z.string().trim().min(1).max(120), team_name: z.string().trim().min(1).max(200).optional(),
      competition_id: uuid.optional(), invitation_token: z.string().trim().min(20).max(200).optional(), gender: turnierGender.optional(),
    }),
    grouped("mine", turnierTournament), grouped("invite", turnierTournament),
    grouped("accept", { tournament_id: uuid.optional(), hide_name: z.boolean().optional(), notice, token: z.string().trim().min(20).max(200), display_name: z.string().trim().min(1).max(120) }),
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
    grouped("update", { competition_id: uuid, changes: z.object({
      title: z.string().trim().min(1).max(120).optional(), settings: turnierAnySettings.optional(), position: z.number().int().min(0).max(100).optional(),
    }).strict() }),
    grouped("delete", { competition_id: uuid }),
  ])),
  "cai.turnier.14.tennis_draw": tcontract(turnierOutputs["cai.turnier.14.tennis_draw"], union([
    grouped("seeds_list", { ...turnierTournament, competition_id: uuid.optional() }),
    grouped("seeds_set", { ...turnierTournament, competition_id: uuid.optional(), seeds: z.array(z.object({ entry_id: uuid, seed: z.number().int().min(1).max(128) }).strict()).max(128) }),
    grouped("byes_set", { ...turnierTournament, competition_id: uuid.optional(), byes: z.array(uuid).max(64) }),
    // Groups set by hand before the start (groups.allocation = manual); whoever is not named is drawn.
    grouped("groups_set", { ...turnierTournament, competition_id: uuid.optional(), groups: z.array(z.object({ name: groupName, entry_ids: z.array(uuid).max(128) }).strict()).max(16) }),
    grouped("bracket", { ...turnierTournament, competition_id: uuid.optional(), bracket: z.enum(["main", "third_place", "play_off", "consolation"]).optional() }),
  ])),
  "cai.turnier.16.view": tcontract(turnierOutputs["cai.turnier.16.view"], union([
    grouped("rankings", { ...seriesScope, ...viewPage, scope: z.enum(["series", "track"]), order: rankingOrder.optional(), competition: competitionKey })
      .refine((i) => (i.scope === "track") === !!i.track_id),
    grouped("chronicle", { ...seriesScope, competition: competitionKey }),
    grouped("head_to_head", { ...seriesScope, a: startRef, b: startRef }),
    grouped("club_tournaments", { ...viewPage, status: turnierStatus.optional() }),
    grouped("rankings_objection", { object: z.boolean() }),
    grouped("tournament", turnierTournament),
    grouped("games", { ...turnierTournament, round: wattenRound }),
    grouped("match", { ...turnierTournament, ref: z.string().max(40).regex(/^w-[1-9]\d*-[1-9]\d*$/u) }),
    grouped("ticker", {
      ...turnierTournament, ...viewPage, kinds: z.string().max(2000).optional(),
      round: wattenRound.optional(), start_no: z.int().min(1).max(9999).optional(), highlights: z.boolean().optional(),
    }),
    grouped("series", { series_id: uuid }),
    grouped("resolve", { slug: viewSlug, edition: z.string().regex(/^\d{4}(-\d{1,2})?$/).optional() }),
    grouped("player_card", {}),
    grouped("react", { ...turnierTournament, seq: z.number().int().min(1).max(10_000_000), reaction: z.enum(["applaus", "staunen", "lachen"]).nullable() }),
    grouped("tip", { ...turnierTournament, start_no: z.number().int().min(1).max(9999) }),
  ])),
  "cai.turnier.15.matches": tcontract(turnierOutputs["cai.turnier.15.matches"], union([
    grouped("list", {
      ...turnierTournament, competition_id: uuid.optional(), bracket: z.enum(["main", "third_place", "play_off", "consolation"]).optional(),
      phase: matchPhase.optional(), group: groupName.optional(), round: matchRound.optional(),
    }),
    grouped("groups", { ...turnierTournament, competition_id: uuid.optional() }),
    grouped("set", { match_id: uuid, ...resultGuard, ...tennisResultInput, confirm: z.boolean().default(false) }),
    grouped("confirm", { match_id: uuid, ...resultGuard }),
    grouped("patch", { match_id: uuid, changes: z.object({ place_id: uuid.nullish(), court: z.string().trim().max(60).nullable().optional(), starts_at: dateTime.nullable().optional() }).strict() }),
  ])),
  "cai.turnier.12.play": tcontract(turnierOutputs["cai.turnier.12.play"], union([
    grouped("tournament", turnierTournament),
    grouped("games", { ...turnierTournament, round: z.number().int().min(1).max(20).optional() }),
    grouped("standings", turnierTournament),
    grouped("claim", { ...gameTarget, ...claimFields }), grouped("release", gameTarget),
    grouped("set", { ...gameTarget, home: turnierSide, away: turnierSide }), grouped("confirm", gameTarget),
    grouped("dispute", { ...gameTarget, ...counterResult }).refine(bothSides),
    grouped("table_set", { ...tableTarget, home: turnierSide, away: turnierSide }).refine(validTable),
    grouped("table_confirm", tableTarget).refine(validTable),
    grouped("table_dispute", { ...tableTarget, ...counterResult }).refine(validTable).refine(bothSides),
    grouped("table_claim", { ...tableTarget, ...claimFields }).refine(validTable), grouped("table_release", tableTarget).refine(validTable),
    grouped("sheet_create", { game_id: uuid, partie_no: z.number().int().min(1).max(9).optional() }),
    grouped("sheet_entry", sheetEntryInput).refine(validUndo),
    grouped("sheet_list", { game_id: uuid }),
    grouped("matches", { ...turnierTournament, competition_id: uuid.optional(), round: matchRound.optional(), phase: matchPhase.optional(), group: groupName.optional() }),
    grouped("groups", { ...turnierTournament, competition_id: uuid.optional() }),
    grouped("bracket", { ...turnierTournament, competition_id: uuid.optional() }),
    grouped("match_set", { match_id: uuid, ...resultGuard, ...tennisResultInput }),
    grouped("match_confirm", { match_id: uuid, ...resultGuard }),
    grouped("match_dispute", { match_id: uuid, ...resultGuard, ...tennisResultInput }),
  ])),
  "cai.turnier.10.scoresheet": tcontract(turnierOutputs["cai.turnier.10.scoresheet"], union([
    grouped("create", {
      game_id: uuid.optional(), partie_no: z.number().int().min(1).max(9).optional(), home_label: z.string().trim().max(200).optional(),
      away_label: z.string().trim().max(200).optional(), target_points: z.number().int().min(5).max(30).optional(), tense_at: z.number().int().min(1).max(29).optional(),
    }),
    grouped("show", { scoresheet_id: uuid }),
    grouped("entry", sheetEntryInput).refine(validUndo),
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
  "cai.tournament.11.delete": contract(single({ tournament_id: uuid })),
  "cai.tournament.12.status": contract(single({ tournament_id: uuid, status: z.enum(["draft", "registration", "draw", "scheduled", "active", "completed", "cancelled", "archived"]) })),
  "cai.tournament.13.participants": contract(single({ tournament_id: uuid, limit: z.number().int().min(1).max(500).default(100) })),
  "cai.tournament.14.mannschaft": contract(tournamentParticipant),
  "cai.tournament.15.participant": contract(tournamentParticipant),
  "cai.tournament.16.participant_withdraw": contract(single({ tournament_id: uuid, participant_id: uuid, mode: z.enum(["cancel", "walkover"]).optional() })),
  "cai.tournament.17.participant_reinstate": contract(single({ tournament_id: uuid, participant_id: uuid })),
  "cai.tournament.18.participant_remove": contract(single({ tournament_id: uuid, participant_id: uuid })),
  "cai.tournament.19.start": contract(single({ tournament_id: uuid })),
  "cai.tournament.20.matches": contract(tournamentMatches),
  "cai.tournament.21.matches_clear": contract(single({ tournament_id: uuid, phase: z.enum(["group", "finals", "all"]).default("all") })),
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
  "cai.tournament.30.match_delete": contract(single({ match_id: uuid })),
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
