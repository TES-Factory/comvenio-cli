import type { ComvenioApiClient, ComvenioHttpMethod } from "@comvenio/comvenio-client";
import { createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import * as mg from "./management.ts";
import { K9_ACTION_DEFINITIONS } from "./definitions.ts";
import { addTeamBody, clubAreaOn, clubs, clubsNotFound, guest, reportBody } from "./clubs.ts";
import { places, tracks } from "./hub.ts";
import { CREATION } from "./hub-edition.ts";
import { BOOKING_GUARD, RESULT_GUARD, TABLE_GUARD, WRITER_GUARD } from "./hub-results.ts";
import { isNestedView } from "./hub-view.ts";
import { fieldNotSavedError } from "../../field-not-saved.ts";
import { ceremonyControl, ceremonyResult, ceremonyRoutes, validPublicStage } from "./ceremony.ts";
import {
  minimizeMeetingParticipants,
  minimizeTournamentParticipant,
  minimizeTournamentParticipants,
  redactMeetingTournamentValue,
  stableTournamentMatches,
  withLocalDaySegments,
} from "./privacy.ts";
import type { K9ActionId, K9Domain } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };
type Handler = (input: JsonObject, context: RequestContext, client: ComvenioApiClient) => Promise<JsonValue>;

function record(value: JsonValue): JsonObject {
  if (value === null || Array.isArray(value) || typeof value !== "object") throw new Error("Die validierte K9-Eingabe ist kein Objekt.");
  return value;
}

function object(input: JsonObject, key: string): JsonObject {
  const value = input[key];
  if (value === null || Array.isArray(value) || typeof value !== "object") throw new Error(`Die validierte K9-Eingabe enthält kein Objekt ${key}.`);
  return value;
}

function string(input: JsonObject, key: string): string {
  const value = input[key];
  if (typeof value !== "string") throw new Error(`Die validierte K9-Eingabe enthält kein ${key}.`);
  return value;
}

function without(input: JsonObject, keys: readonly string[]): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([key]) => !keys.includes(key)));
}

function query(input: JsonObject, keys: readonly string[]): Record<string, string> {
  return Object.fromEntries(keys.flatMap((key) => {
    const value = input[key];
    return value === undefined || value === null ? [] : [[key, String(value)]];
  }));
}

const key = (actionId: K9ActionId, operation: string) => `${actionId}:${operation}`;
const handlers = new Map<string, Handler>();
const add = (actionId: K9ActionId, operation: string, handler: Handler) => handlers.set(key(actionId, operation), handler);

interface SimpleOptions {
  body?: (input: JsonObject) => JsonValue | undefined;
  query?: (input: JsonObject) => Record<string, string> | undefined;
  timeout_ms?: number;
  deleted_id?: string;
  response?: (value: JsonValue, input: JsonObject, context: RequestContext) => JsonValue;
}

function simple(actionId: K9ActionId, operation: string, service: K9Domain, method: ComvenioHttpMethod, path: (input: JsonObject) => string, options: SimpleOptions = {}): void {
  add(actionId, operation, async (input, context, client) => {
    const params = options.query?.(input);
    const view = turnierView(actionId, operation);
    const body = options.body?.(input);
    const value = await client.request<JsonValue>({
      method, service, path: path(input), context,
      ...(view || params ? { query: { ...params, ...(view ? { view } : {}) } } : {}),
      ...(body === undefined ? {} : { body }),
      ...(options.timeout_ms === undefined ? {} : { timeout_ms: options.timeout_ms }),
    });
    if (actionId === "cai.turnier.16.view") {
      const result = record(redactMeetingTournamentValue(value));
      if (isNestedView(operation)) return { [operation]: result };
      if (operation !== "tournament") return without(result, ["ceremony", "ceremony_mode"]);
      if (result.ceremony && !validPublicStage(result)) return without(result, ["ceremony"]);
      return result;
    }
    if (actionId === mg.registration && operation === "status") {
      return pick(["tournament_id", "title", "status", "starts_at", "venue", "entry_fee", "open", "closes_at", "max_entries",
        "places_taken", "places_free", "teams_confirmed", "teams_waiting_partner", "solos_open", "waitlist", "partner_mode", "entry_mode"])(record(value));
    }
    if (actionId === mg.registration && operation === "list") {
      return without(record(redactMeetingTournamentValue(value)), ["items", "entry", "solo", "invitations"]);
    }
    if (actionId === mg.registration && mg.personal.includes(operation)) {
      return personalResponse(record(value), operation, context);
    }
    if (options.deleted_id) return { deleted: true, id: string(input, options.deleted_id) };
    return options.response ? options.response(value, input, context) : redactMeetingTournamentValue(value);
  });
}

const fixed = (path: string) => () => path;
const by = (prefix: string, field: string, suffix = "") => (input: JsonObject) => `${prefix}${encodeURIComponent(string(input, field))}${suffix}`;
const pick = (keys: readonly string[]) => (i: JsonObject) => Object.fromEntries(keys.flatMap((k) => (i[k] === undefined ? [] : [[k, i[k]!]])));
/** Fields a request may carry: without any of them it has no body, as before they existed. */
const given = (keys: readonly string[]) => (i: JsonObject) => keys.some((k) => i[k] !== undefined) ? pick(keys)(i) : undefined;
const booking = pick(["side", "points", "kind", "note", "rule", "value_before", ...BOOKING_GUARD]);
const nested = (field: string, merge: JsonObject = {}) => (input: JsonObject) => ({ ...object(input, field), ...merge });

const series = "cai.meeting.01.series_list_show_create_update_delete" as const;
simple(series, "list", "meeting", "GET", by("/meetings/by_club/", "club_id"));
simple(series, "show", "meeting", "GET", by("/meetings/", "series_id"));
simple(series, "create", "meeting", "POST", fixed("/meetings/"), { body: (i) => ({ ...object(i, "series"), club_id: i.club_id! }) });
simple(series, "update", "meeting", "PATCH", by("/meetings/", "series_id"), { body: nested("changes") });
simple(series, "delete", "meeting", "DELETE", by("/meetings/", "series_id"), { deleted_id: "series_id" });

const protocol = "cai.meeting.02.protocol_list_show_create_update_delete_advance_revert_updates_validat" as const;
simple(protocol, "list", "meeting", "GET", fixed("/protocols/"), { query: (i) => query(i, ["club_id", "department_id", "limit", "offset"]) });
simple(protocol, "show", "meeting", "GET", by("/protocols/", "protocol_id", "/view"));
simple(protocol, "create", "meeting", "POST", fixed("/protocols/"), { body: (i) => ({ ...object(i, "protocol"), club_id: i.club_id! }) });
simple(protocol, "update", "meeting", "PATCH", by("/protocols/", "protocol_id"), { body: nested("changes") });
simple(protocol, "delete", "meeting", "DELETE", by("/protocols/", "protocol_id"), { deleted_id: "protocol_id" });
// expected_status: the phase the caller saw; a phase advanced meanwhile is refused (409), not skipped twice.
simple(protocol, "advance", "meeting", "POST", by("/protocol-management/", "protocol_id", "/advance-phase"), { query: (i) => query(i, ["expected_status"]) });
simple(protocol, "revert", "meeting", "POST", by("/protocol-management/", "protocol_id", "/revert-phase"));
simple(protocol, "updates", "meeting", "GET", by("/protocol-management/", "protocol_id", "/updates"), { query: (i) => query(i, ["since"]) });
simple(protocol, "validation", "meeting", "GET", by("/protocol-validation/protocols/", "protocol_id", "/validation-status"));
simple(protocol, "publish", "meeting", "POST", by("/protocol-validation/protocols/", "protocol_id", "/publish"));

const agenda = "cai.meeting.03.agenda_list_show_create_update_delete_reorder_start_complete_skip_appr" as const;
simple(agenda, "list", "meeting", "GET", by("/agenda-items/protocol/", "protocol_id"));
simple(agenda, "show", "meeting", "GET", by("/agenda-items/", "agenda_item_id"));
simple(agenda, "create", "meeting", "POST", by("/agenda-items/protocol/", "protocol_id"), { body: nested("agenda_item") });
simple(agenda, "update", "meeting", "PATCH", by("/agenda-items/", "agenda_item_id"), { body: nested("changes") });
simple(agenda, "delete", "meeting", "DELETE", by("/agenda-items/", "agenda_item_id"), { deleted_id: "agenda_item_id" });
simple(agenda, "reorder", "meeting", "POST", by("/agenda-management/protocol/", "protocol_id", "/reorder"), { body: (i) => ({ agenda_item_ids: i.agenda_item_ids! }) });
for (const operation of ["start", "complete", "skip"] as const) {
  simple(agenda, operation, "meeting", "POST", (i) => `/agenda-management/${string(i, "agenda_item_id")}/${operation}`, {
    query: (i) => ({ protocol_id: string(i, "protocol_id") }),
    body: operation === "complete" ? (i) => i.result : operation === "skip" ? (i) => typeof i.reason === "string" ? { reason: i.reason } : undefined : undefined,
  });
}
simple(agenda, "approve", "meeting", "POST", by("/agenda-management/", "agenda_item_id", "/approve"));
// expected_current_item_id is required and may be null (no item running yet): always sent.
simple(agenda, "next", "meeting", "POST", by("/agenda-management/protocol/", "protocol_id", "/next"), {
  body: (i) => ({
    expected_current_item_id: i.expected_current_item_id ?? null,
    ...(typeof i.close_status === "string" ? { close_status: i.close_status } : {}),
    ...(i.next_item_id !== undefined ? { next_item_id: i.next_item_id } : {}),
  }),
});

const notes = "cai.meeting.04.note_list_list_protocol_create_update_delete" as const;
simple(notes, "list", "meeting", "GET", by("/agenda-notes/agenda-item/", "agenda_item_id"));
simple(notes, "list_protocol", "meeting", "GET", by("/agenda-notes/protocol/", "protocol_id"));
simple(notes, "create", "meeting", "POST", fixed("/agenda-notes/"), { body: nested("note") });
simple(notes, "update", "meeting", "PATCH", by("/agenda-notes/", "note_id"), { body: nested("changes") });
simple(notes, "delete", "meeting", "DELETE", by("/agenda-notes/", "note_id"), { deleted_id: "note_id" });

const meetingParticipants = "cai.meeting.05.participant_list_add_update_remove_validate_unvalidate" as const;
simple(meetingParticipants, "list", "meeting", "GET", by("/participants/", "protocol_id"), { response: minimizeMeetingParticipants });
simple(meetingParticipants, "add", "meeting", "POST", by("/participants/", "protocol_id"), { body: nested("participant"), response: minimizeMeetingParticipants });
simple(meetingParticipants, "update", "meeting", "PATCH", by("/participants/", "participant_id"), { body: nested("changes"), response: minimizeMeetingParticipants });
simple(meetingParticipants, "remove", "meeting", "DELETE", by("/participants/", "participant_id"), { deleted_id: "participant_id" });
simple(meetingParticipants, "validate", "meeting", "POST", by("/protocol-validation/participants/", "participant_id", "/validate"), { response: minimizeMeetingParticipants });
simple(meetingParticipants, "unvalidate", "meeting", "DELETE", by("/protocol-validation/participants/", "participant_id", "/validate"), { deleted_id: "participant_id" });

const decision = "cai.meeting.06.decision_create_agenda_update_cancel_option_add_options_add_promote" as const;
// The service needs the club, the protocol (an agenda item can belong to several) and the
// department of the decision. The club comes from the sign-in, the protocol from the caller; the
// department, if not given, is the one of that protocol (B6 retest).
add(decision, "create", async (input, context, client) => {
  const given = object(input, "decision");
  const protocolId = string(input, "protocol_id");
  let department = typeof given.department_id === "string" ? given.department_id : null;
  if (department === null) {
    const protocolView = record(await client.request<JsonValue>({ method: "GET", service: "meeting", path: `/protocols/${encodeURIComponent(protocolId)}/view`, context }));
    department = typeof protocolView.department_id === "string" ? protocolView.department_id : null;
  }
  const body: JsonObject = { ...given, agenda_item_id: string(input, "agenda_item_id"), protocol_id: protocolId, club_id: string(input, "club_id"), ...(department ? { department_id: department } : {}) };
  return redactMeetingTournamentValue(await client.request<JsonValue>({ method: "POST", service: "meeting", path: `/decisions/agenda-item/${encodeURIComponent(string(input, "agenda_item_id"))}`, context, body }));
});
simple(decision, "agenda", "meeting", "GET", by("/decisions/", "decision_id", "/agenda-item"));
simple(decision, "update", "meeting", "PATCH", by("/decisions/", "decision_id"), { body: nested("changes") });
simple(decision, "cancel", "meeting", "POST", by("/decisions/", "decision_id", "/cancel"), { query: (i) => ({ cancel_reason: string(i, "cancel_reason") }) });
// The meeting-service checks the right on a decision, not its club, and stores the club sent
// with an option: a person with rights in two clubs could mix them. Every option and vote write
// reads the decision first (GET /decisions/{id}/agenda-item, AgendaItemReadWithDetails).
async function requireOwnDecision(i: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<void> {
  const decisionId = string(i, "decision_id");
  const item = record(await client.request<JsonValue>({ method: "GET", service: "meeting", path: `/decisions/${encodeURIComponent(decisionId)}/agenda-item`, context }));
  const decisions = Array.isArray(item.decisions) ? item.decisions : [];
  const found = decisions.find((entry) => entry !== null && typeof entry === "object" && !Array.isArray(entry) && String(entry.id).toLowerCase() === decisionId.toLowerCase());
  const club = found !== undefined && found !== null && typeof found === "object" && !Array.isArray(found) ? found.club_id : undefined;
  if (club !== string(i, "club_id") || item.club_id !== string(i, "club_id")) {
    throw createConnectorError({ code: "TENANT_MISMATCH", message: "Die Entscheidung gehört nicht zum Verein der Anmeldung.", request_id: context.request_id, retryable: false });
  }
}
function decisionWrite(actionId: K9ActionId, operation: string, path: (input: JsonObject) => string, body: (input: JsonObject) => JsonValue): void {
  add(actionId, operation, async (input, context, client) => {
    await requireOwnDecision(input, context, client);
    return redactMeetingTournamentValue(await client.request<JsonValue>({ method: "POST", service: "meeting", path: path(input), context, body: body(input) }));
  });
}
// VotingOptionCreate requires decision_id and club_id in the body (meeting-service
// schemas/meeting_voting_option.py); the route overwrites decision_id, the club is the sign-in's.
const votingOption = (i: JsonObject, option: JsonValue): JsonObject => ({ label: string(record(option), "label"), decision_id: string(i, "decision_id"), club_id: string(i, "club_id") });
decisionWrite(decision, "option_add", by("/decisions/", "decision_id", "/options"), (i) => votingOption(i, i.option!));
decisionWrite(decision, "options_add", by("/decisions/", "decision_id", "/options/batch"), (i) => (i.options as JsonValue[]).map((option) => votingOption(i, option)));
simple(decision, "promote", "meeting", "POST", by("/decisions/", "decision_id", "/promote-to-resolution"), { query: (i) => ({ resolution_number: string(i, "resolution_number") }) });

const voting = "cai.meeting.07.voting_open_close_results_eligible_tally" as const;
for (const operation of ["open", "close"] as const) simple(voting, operation, "meeting", "POST", (i) => `/votes/${string(i, "decision_id")}/${operation}`);
simple(voting, "results", "meeting", "GET", by("/votes/", "decision_id", "/results"));
simple(voting, "eligible", "meeting", "GET", by("/votes/", "decision_id", "/eligible-voters"), { response: minimizeMeetingParticipants });
simple(voting, "tally", "meeting", "POST", (i) => `/votes/${string(i, "decision_id")}/offline-tally/${string(i, "option_id")}`, { query: (i) => query(i, ["count", "increment"]) });

const vote = "cai.meeting.08.vote_cast_cast_bulk_proxy_proxy_bulk_option_retract_retract" as const;
decisionWrite(vote, "cast", by("/votes/", "decision_id", "/cast"), nested("vote"));
// Bodies of BulkVoteCast and BulkProxyVoteCast (meeting-service schemas/vote.py): objects, not lists.
decisionWrite(vote, "cast_bulk", by("/votes/", "decision_id", "/cast/bulk"), (i) => ({ voting_option_ids: i.voting_option_ids! }));
decisionWrite(vote, "proxy", by("/votes/", "decision_id", "/proxy"), nested("proxy_vote"));
decisionWrite(vote, "proxy_bulk", by("/votes/", "decision_id", "/proxy/bulk"),
  (i) => ({ votes: i.proxy_votes!, ...(typeof i.proxy_note === "string" ? { proxy_note: i.proxy_note } : {}) }));
simple(vote, "option_retract", "meeting", "DELETE", (i) => `/votes/${string(i, "decision_id")}/option/${string(i, "option_id")}`, { deleted_id: "option_id" });
simple(vote, "retract", "meeting", "DELETE", by("/votes/", "decision_id"), { deleted_id: "decision_id" });

const resolution = "cai.meeting.09.resolution_list_list_protocol_show_history_create_update_approve_decli" as const;
simple(resolution, "list", "meeting", "GET", fixed("/resolutions/"), { query: (i) => query(i, ["club_id", "department_id", "category", "valid_only", "limit", "offset"]) });
simple(resolution, "list_protocol", "meeting", "GET", by("/resolutions/protocol/", "protocol_id"));
simple(resolution, "show", "meeting", "GET", by("/resolutions/", "resolution_id"));
simple(resolution, "history", "meeting", "GET", by("/resolutions/", "resolution_id", "/history"));
simple(resolution, "create", "meeting", "POST", fixed("/resolutions/"), { body: nested("resolution") });
simple(resolution, "update", "meeting", "PATCH", by("/resolutions/", "resolution_id"), { body: nested("changes") });
for (const operation of ["approve", "decline"] as const) simple(resolution, operation, "meeting", "POST", (i) => `/resolutions/${string(i, "resolution_id")}/${operation}`, { body: operation === "decline" ? (i) => typeof i.reason === "string" ? { reason: i.reason } : undefined : undefined });
simple(resolution, "delete", "meeting", "DELETE", by("/resolutions/", "resolution_id"), { deleted_id: "resolution_id" });

const entry = "cai.meeting.10.entry_list_show_show_agenda_create_update_delete" as const;
simple(entry, "list", "meeting", "GET", by("/protocol-entries/protocol/", "protocol_id"));
simple(entry, "show", "meeting", "GET", by("/protocol-entries/", "entry_id"));
simple(entry, "show_agenda", "meeting", "GET", by("/protocol-entries/agenda-item/", "agenda_item_id"));
simple(entry, "create", "meeting", "POST", by("/protocol-entries/", "agenda_item_id"), { body: nested("entry") });
simple(entry, "update", "meeting", "PUT", by("/protocol-entries/", "entry_id"), { body: nested("changes") });
simple(entry, "delete", "meeting", "DELETE", by("/protocol-entries/", "entry_id"), { deleted_id: "entry_id" });

const attachment = "cai.meeting.11.attachment_list_add_remove" as const;
simple(attachment, "list", "meeting", "GET", by("/protocol-entries/", "entry_id", "/attachments"));
simple(attachment, "remove", "meeting", "DELETE", by("/protocol-entries/attachments/", "attachment_id"), { deleted_id: "attachment_id" });

// Cancelling many bookings takes the service a while (contract turnier-platzbuchung v1.1, § 6).
const BOOKING_WAIT_MS = 120_000;
/** `booking` travels as a query parameter and only when the caller said it. */
const bookingChoice = (i: JsonObject): Record<string, string> | undefined => typeof i.booking === "string" ? { booking: i.booking } : undefined;
const tournament = (number: number, suffix: string) => `cai.tournament.${String(number).padStart(2, "0")}.${suffix}` as K9ActionId;
simple(tournament(1, "series_list"), "list", "tournament", "GET", fixed("/tournament-series/"), { query: (i) => query(i, ["club_id", "limit", "offset"]) });
simple(tournament(2, "series_show"), "show", "tournament", "GET", by("/tournament-series/", "series_id"));
simple(tournament(3, "series_create"), "create", "tournament", "POST", fixed("/tournament-series/"), { body: (i) => ({ ...object(i, "series"), club_id: i.club_id! }) });
simple(tournament(4, "series_update"), "update", "tournament", "PATCH", by("/tournament-series/", "series_id"), { body: nested("changes") });
simple(tournament(5, "series_delete"), "delete", "tournament", "DELETE", by("/tournament-series/", "series_id"), { deleted_id: "series_id" });
simple(tournament(6, "execution_create"), "create", "tournament", "POST", by("/tournament-series/", "series_id", "/executions"), { body: nested("execution") });
simple(tournament(7, "execution_link"), "link", "tournament", "PATCH", by("/tournaments/", "tournament_id"), { body: (i) => ({ event_id: i.event_id! }) });
simple(tournament(8, "list"), "list", "tournament", "GET", fixed("/tournaments/"), { query: (i) => query(i, ["club_id", "department_id", "status", "limit", "offset"]) });
simple(tournament(9, "show"), "show", "tournament", "GET", by("/tournaments/", "tournament_id"), { response: (value, input) => withLocalDaySegments(value, string(input, "timezone")) });
simple(tournament(10, "update"), "update", "tournament", "PATCH", by("/tournaments/", "tournament_id"), { body: nested("changes") });
simple(tournament(11, "delete"), "delete", "tournament", "DELETE", by("/tournaments/", "tournament_id"), { query: bookingChoice, timeout_ms: BOOKING_WAIT_MS, deleted_id: "tournament_id" });
simple(tournament(12, "status"), "set", "tournament", "PATCH", by("/tournaments/", "tournament_id"), { body: (i) => ({ status: i.status! }) });
simple(tournament(13, "participants"), "list", "tournament", "GET", by("/tournaments/", "tournament_id", "/participants"), { response: (value, input) => minimizeTournamentParticipants(value, Number(input.limit)) });

async function createTournamentParticipant(input: JsonObject, context: RequestContext, client: ComvenioApiClient, withMember: boolean): Promise<JsonValue> {
  const created = await client.request<JsonValue>({ method: "POST", service: "tournament", path: `/tournaments/${string(input, "tournament_id")}/participants`, context, body: {
    name: input.name!, participant_kind: input.participant_kind!, origin: "host_club", registration_status: input.registration_status!, ...(input.seed !== undefined ? { seed: input.seed } : {}), ...(input.member_id ? { captain_member_id: input.member_id } : {}),
  } });
  const participantId = record(created).id;
  if (withMember && typeof input.member_id === "string" && typeof participantId === "string") {
    await client.request({ method: "POST", service: "tournament", path: `/tournaments/${string(input, "tournament_id")}/participants/${participantId}/members`, context, body: { member_id: input.member_id, display_name: input.name!, role: "player" } });
  }
  return minimizeTournamentParticipant(created);
}
add(tournament(14, "mannschaft"), "create", (i, c, client) => createTournamentParticipant(i, c, client, true));
add(tournament(15, "participant"), "create", (i, c, client) => createTournamentParticipant(i, c, client, false));
simple(tournament(16, "participant_withdraw"), "withdraw", "tournament", "PATCH", (i) => `/tournaments/${string(i, "tournament_id")}/participants/${string(i, "participant_id")}`, { body: (i) => ({ registration_status: "withdrawn", ...(i.mode ? { withdrawal_mode: i.mode } : {}) }), response: minimizeTournamentParticipant });
simple(tournament(17, "participant_reinstate"), "reinstate", "tournament", "PATCH", (i) => `/tournaments/${string(i, "tournament_id")}/participants/${string(i, "participant_id")}`, { body: () => ({ registration_status: "confirmed" }), response: minimizeTournamentParticipant });
simple(tournament(18, "participant_remove"), "remove", "tournament", "DELETE", (i) => `/tournaments/${string(i, "tournament_id")}/participants/${string(i, "participant_id")}`, { deleted_id: "participant_id" });
simple(tournament(19, "start"), "start", "tournament", "POST", by("/tournaments/", "tournament_id", "/start"));
add(tournament(20, "matches"), "list", async (input, context, client) => {
  const [matches, participants] = await Promise.all([
    client.request<JsonValue>({ method: "GET", service: "tournament", path: `/tournaments/${string(input, "tournament_id")}/matches`, context }),
    client.request<JsonValue>({ method: "GET", service: "tournament", path: `/tournaments/${string(input, "tournament_id")}/participants`, context }),
  ]);
  return { ...record(stableTournamentMatches(matches, string(input, "timezone"), Number(input.limit))), participants: record(minimizeTournamentParticipants(participants, Number(input.limit))).items ?? [] };
});
simple(tournament(21, "matches_clear"), "clear", "tournament", "POST", by("/tournaments/", "tournament_id", "/matches/clear"), { query: (i) => ({ phase: string(i, "phase"), ...bookingChoice(i) }), timeout_ms: BOOKING_WAIT_MS });
simple(tournament(22, "reset"), "reset", "tournament", "POST", by("/tournaments/", "tournament_id", "/reset"));
simple(tournament(24, "standings"), "show", "tournament", "GET", by("/tournaments/", "tournament_id", "/standings"));
simple(tournament(26, "draw"), "create", "tournament", "POST", by("/tournaments/", "tournament_id", "/draw-sessions"), { body: nested("draw_plan") });
add(tournament(27, "draw_confirm"), "confirm", async (input, context, client) => {
  const current = await client.request<JsonValue>({ method: "GET", service: "tournament", path: `/tournaments/${string(input, "tournament_id")}/draw-sessions/current`, context });
  const drawSessionId = record(current).id;
  if (typeof drawSessionId !== "string") throw new Error("Keine aktuelle Auslosung zum Bestätigen gefunden.");
  // A draw with reveal steps stays open until the show ends; confirm would answer 409
  // (crud/draw_session.py). Over the CLI there is no show: reveal all steps, then confirm.
  if (record(current).status !== "completed") {
    await client.request({ method: "POST", service: "tournament", path: `/draw-sessions/${drawSessionId}/steps`, body: { action: "complete" }, context });
  }
  return redactMeetingTournamentValue(await client.request({ method: "POST", service: "tournament", path: `/draw-sessions/${drawSessionId}/confirm`, context }));
});
add(tournament(29, "match_schedule"), "set", async (input, context, client) => {
  if (typeof input.match_number === "number") await client.request({ method: "PATCH", service: "tournament", path: `/matches/${string(input, "match_id")}`, context, body: { match_number: input.match_number } });
  return redactMeetingTournamentValue(await client.request({ method: "PATCH", service: "tournament", path: `/matches/${string(input, "match_id")}/schedule`, context, body: without(input, ["club_id", "match_id", "confirmation"]) }));
});
simple(tournament(30, "match_delete"), "delete", "tournament", "DELETE", by("/matches/", "match_id"), { query: bookingChoice, deleted_id: "match_id" });
simple(tournament(31, "match_result"), "set", "tournament", "POST", by("/matches/", "match_id", "/result"), { body: (i) => without(i, ["club_id", "match_id", "confirmation"]) });
add(tournament(32, "deadline"), "show", async (input, context, client) => {
  const [tournamentValue, matchesValue] = await Promise.all([
    client.request<JsonValue>({ method: "GET", service: "tournament", path: `/tournaments/${string(input, "tournament_id")}`, context }),
    client.request<JsonValue>({ method: "GET", service: "tournament", path: `/tournaments/${string(input, "tournament_id")}/matches`, context }),
  ]);
  const rules = record(record(tournamentValue).rules_config ?? {});
  const deadline = record(rules.result_deadline ?? {});
  const overdue = (Array.isArray(matchesValue) ? matchesValue : []).filter((item) => {
    const match = record(item);
    return ["scheduled", "postponed"].includes(String(match.status)) && typeof match.deadline_at === "string" && Date.parse(match.deadline_at) < Date.now();
  }).map((item) => record(item).id).filter((id): id is string => typeof id === "string");
  return { policy: deadline.policy ?? null, overdue_match_ids: overdue };
});
simple(tournament(32, "deadline"), "set_deadline", "tournament", "PATCH", by("/tournaments/", "tournament_id", "/matches/deadline"), { query: (i) => ({ phase: string(i, "phase") }), body: (i) => ({ deadline_at: i.deadline_at! }) });
add(tournament(32, "deadline"), "set_policy", async (input, context, client) => {
  const current = await client.request<JsonValue>({ method: "GET", service: "tournament", path: `/tournaments/${string(input, "tournament_id")}`, context });
  const rules = { ...record(record(current).rules_config ?? {}) };
  rules.result_deadline = { ...record(rules.result_deadline ?? {}), policy: input.policy! };
  return redactMeetingTournamentValue(await client.request({ method: "PATCH", service: "tournament", path: `/tournaments/${string(input, "tournament_id")}`, context, body: { rules_config: rules } }));
});

// The choice of view belongs to the operation, never to user-provided fields.
export function turnierView(actionId: K9ActionId, operation: string) {
  // The invited club names itself by club_id alone; `view` would ask for the rights of the host.
  if (!actionId.startsWith("cai.turnier.") || actionId === "cai.turnier.16.view" || actionId === guest) return;
  if (actionId === "cai.turnier.12.play") return "player";
  if (actionId === "cai.turnier.11.registration") {
    if (operation === "status") return;
    if (mg.personal.includes(operation)) return "player";
  }
  return "management";
}
const turnier = (number: number, suffix: string) => `cai.turnier.${String(number).padStart(2, "0")}.${suffix}` as K9ActionId;
const clubQuery = (i: JsonObject) => ({ club_id: string(i, "club_id") });
const v2 = (prefix: string, field: string, suffix = "") => by(`/v2${prefix}`, field, suffix);
simple(turnier(1, "presets"), "list", "tournament", "GET", fixed("/v2/presets"), { query: clubQuery });
simple(turnier(2, "series"), "list", "tournament", "GET", fixed("/v2/series"), { query: i => query(i, ["club_id", "state"]) });
simple(turnier(2, "series"), "show", "tournament", "GET", v2("/series/", "series_id"), { query: clubQuery });
simple(turnier(2, "series"), "create", "tournament", "POST", fixed("/v2/series"), { body: pick(["club_id", "title", "sport", "description", "slug", "appearance", "visibility"]) });
simple(turnier(2, "series"), "update", "tournament", "PATCH", v2("/series/", "series_id"), {
  query: clubQuery, body: (i) => ({ ...record(i.changes ?? {}), version: i.version! }),
});
simple(turnier(3, "tournament"), "list", "tournament", "GET", fixed("/v2/tournaments"), { query: (i) => query(i, ["club_id", "status", "series_id"]) });
simple(turnier(3, "tournament"), "show", "tournament", "GET", v2("/tournaments/", "tournament_id"), { query: clubQuery });
simple(turnier(3, "tournament"), "ceremony_control", "tournament", "GET", v2("/tournaments/", "tournament_id", "/ceremony/control"), {
  query: clubQuery, response: value => {
    const control = ceremonyControl.parse(value);
    return control.viewer_permissions?.can_control_ceremony ? control : { viewer_permissions: { can_control_ceremony: false } };
  },
});
const createEdition = pick(["club_id", "title", "preset", "copy_from", "request_key", "sport", "format", "settings",
  "frame_settings", "series_id", "starts_at", "venue", "notes", "is_public", "auto_assign_places", "match_duration_minutes",
  "break_minutes", "public_table_stats", "public_day_plan", "names_retention", "results_hidden", "reveal_mode", ...CREATION]);
const COPY_SEEN: Record<string, string> = { public: "ist schon öffentlich zu sehen", members: "ist schon für Mitglieder zu sehen", admins: "sieht nur die Turnierleitung" };
for (const operation of ["create", "update"] as const) {
  add(turnier(3, "tournament"), operation, async (input, context, client) => {
    const creating = operation === "create";
    const body = creating ? createEdition(input) : object(input, "changes");
    const options = ["results_hidden", "reveal_mode"].filter(field => body[field] !== undefined);
    const query = { ...clubQuery(input), view: "management" };
    if (creating || options.length) {
      const catalog = await client.request<{ capabilities?: { results_visibility?: { supported?: boolean; enabled?: boolean } } }>({
        method: "GET", service: "tournament", path: "/v2/presets", query, context,
      });
      const signal = catalog.capabilities?.results_visibility;
      // After deactivation only the service can distinguish an identical replay from a new keyed request.
      const keyedReplay = creating && body.request_key !== undefined && signal?.enabled === false;
      if (options.length && (signal?.supported !== true || (signal.enabled !== true && !keyedReplay))) {
        throw createConnectorError({ code: "CONFLICT", detail: "results_visibility_disabled", visibility_refusal: { detail: "results_visibility_disabled" }, retryable: false,
          request_id: context.request_id, message: "Die Auswahl für verdeckte Ergebnisse ist noch nicht verfügbar." });
      }
    }
    const answer = await client.request<JsonObject>({
      method: creating ? "POST" : "PATCH", service: "tournament", query, body, context,
      path: creating ? "/v2/tournaments" : v2("/tournaments/", "tournament_id")(input),
    });
    const missing = options.filter(field => answer[field] !== body[field]);
    if (missing.length) throw fieldNotSavedError(context, missing);
    // A copy is seen by whoever saw its source, at once and without a preview: the answer says so.
    const seen = creating && body.copy_from !== undefined ? COPY_SEEN[String(answer.visibility)] : undefined;
    return redactMeetingTournamentValue(seen ? { ...answer, visibility_note: `Das neue Turnier ${seen}: Die Sichtbarkeit kommt aus der Vorlage. Ändern lässt sie sich mit update und changes.visibility.` } : answer);
  });
}
simple(turnier(3, "tournament"), "delete", "tournament", "DELETE", v2("/tournaments/", "tournament_id"), { query: clubQuery, body: given(["confirm"]) });
simple(turnier(3, "tournament"), "anonymize", "tournament", "POST", v2("/tournaments/", "tournament_id", "/anonymize"), { query: clubQuery, body: pick(["confirm_title"]) });
// Non-pair entries and deployments before the management cutover retain the original shape.
simple(turnier(4, "entries"), "add", "tournament", "POST", v2("/tournaments/", "tournament_id", "/entries"), { query: clubQuery, body: pick(["entries", "informed", "notice"]) });
const entryPath = (i: JsonObject) => `/v2/tournaments/${encodeURIComponent(string(i, "tournament_id"))}/entries/${encodeURIComponent(string(i, "entry_id"))}`;
simple(turnier(4, "entries"), "update", "tournament", "PATCH", entryPath, { query: clubQuery, body: nested("changes") });
simple(turnier(4, "entries"), "withdraw", "tournament", "PATCH", entryPath, { query: clubQuery, body: () => ({ status: "withdrawn" }) });
simple(turnier(4, "entries"), "reinstate", "tournament", "PATCH", entryPath, { query: clubQuery, body: () => ({ status: "confirmed" }) });
for (const [operation, segment] of [["open", "open"], ["draft", "draft"], ["start", "start"], ["next_round", "next-round"], ["finish", "finish"], ["cancel", "cancel"], ["reset", "reset"]] as const) {
  simple(turnier(5, "control"), operation, "tournament", "POST", v2("/tournaments/", "tournament_id", `/${segment}`), { query: clubQuery, body: pick(["seed", "early", "reveal_run", "expect_fingerprint"]) });
}
simple(turnier(5, "control"), "readiness", "tournament", "GET", v2("/tournaments/", "tournament_id", "/readiness"), { query: clubQuery });
simple(turnier(5, "control"), "draw_preview", "tournament", "GET", v2("/tournaments/", "tournament_id", "/draw-preview"), { query: i => query(i, ["club_id", "seed"]) });
for (const [operation, segment] of Object.entries(ceremonyRoutes)) {
  simple(turnier(5, "control"), operation, "tournament", "POST", v2("/tournaments/", "tournament_id", `/${segment}`), {
    query: clubQuery,
    body: pick(["run_id", "expected_version", "request_id", "direction", "reveal_run", "step"]),
    response: (value, input) => input.run_id ? ceremonyResult.parse(value) : redactMeetingTournamentValue(value),
  });
}
simple(turnier(6, "pairings"), "set", "tournament", "POST", (i) => `/v2/tournaments/${encodeURIComponent(string(i, "tournament_id"))}/rounds/${Number(i.round)}/pairings`, {
  query: clubQuery, body: pick(["pairings"]),
});
simple(turnier(7, "games"), "list", "tournament", "GET", v2("/tournaments/", "tournament_id", "/games"), { query: (i) => query(i, ["club_id", "round"]) });
simple(turnier(8, "result"), "set", "tournament", "PUT", v2("/games/", "game_id", "/result"), { query: clubQuery, body: pick(["home", "away", "confirm", ...WRITER_GUARD]) });
simple(turnier(8, "result"), "confirm", "tournament", "POST", v2("/games/", "game_id", "/confirm"), { query: clubQuery, body: given(WRITER_GUARD) });
// The result slip of the hall: tournament and table number (default: the current round).
const table = (suffix: string) => (i: JsonObject) => `/v2/tournaments/${encodeURIComponent(string(i, "tournament_id"))}/tables/${Number(i.table_no)}/${suffix}`;
simple(turnier(8, "result"), "table_set", "tournament", "PUT", table("result"), { query: (i) => query(i, ["club_id", "round"]), body: pick(["home", "away", "confirm", ...TABLE_GUARD]) });
simple(turnier(8, "result"), "table_confirm", "tournament", "POST", table("confirm"), { query: (i) => query(i, ["club_id", "round"]), body: given(TABLE_GUARD) });
// One writer per table (Tom 2026-12-05): check in, release; the management may take over.
simple(turnier(8, "result"), "claim", "tournament", "POST", v2("/games/", "game_id", "/claim"), { query: clubQuery, body: pick(["name", "takeover", ...WRITER_GUARD]) });
simple(turnier(8, "result"), "release", "tournament", "POST", v2("/games/", "game_id", "/release"), { query: clubQuery, body: given(WRITER_GUARD) });
simple(turnier(8, "result"), "table_claim", "tournament", "POST", table("claim"), { query: (i) => query(i, ["club_id", "round"]), body: pick(["name", "takeover", ...TABLE_GUARD]) });
simple(turnier(8, "result"), "table_release", "tournament", "POST", table("release"), { query: (i) => query(i, ["club_id", "round"]), body: given(TABLE_GUARD) });
simple(turnier(9, "evaluate"), "standings", "tournament", "GET", v2("/tournaments/", "tournament_id", "/standings"), { query: clubQuery });
simple(turnier(9, "evaluate"), "summary", "tournament", "GET", v2("/tournaments/", "tournament_id", "/summary"), { query: clubQuery });
simple(turnier(10, "scoresheet"), "create", "tournament", "POST", fixed("/v2/scoresheets"), {
  query: clubQuery, body: pick(["club_id", "game_id", "partie_no", "home_label", "away_label", "target_points", "tense_at"]),
});
simple(turnier(10, "scoresheet"), "show", "tournament", "GET", v2("/scoresheets/", "scoresheet_id"), { query: clubQuery });
simple(turnier(10, "scoresheet"), "entry", "tournament", "POST", v2("/scoresheets/", "scoresheet_id", "/entries"), { query: clubQuery, body: booking });
simple(turnier(10, "scoresheet"), "list", "tournament", "GET", v2("/games/", "game_id", "/scoresheets"), { query: clubQuery });
// Personal operations always use the selected club, including invitation acceptance.
const t11 = turnier(11, "registration");
simple(t11, "status", "tournament", "GET", v2("/public/tournaments/", "tournament_id", "/registration"));
simple(t11, "options", "tournament", "POST", v2("/tournaments/", "tournament_id", "/register/options"), {
  query: clubQuery, body: pick(["token", "invitation_token"]),
});
simple(t11, "receipt", "tournament", "GET", i => `/v2/tournaments/${i.tournament_id}/registration-receipts/${i.request_id}`, { query: clubQuery });
simple(t11, "guest_cases", "tournament", "GET", v2("/tournaments/", "tournament_id", "/guest-cases"), { query: clubQuery });
simple(t11, "configure", "tournament", "PUT", v2("/tournaments/", "tournament_id", "/registration"), { query: clubQuery, body: pick(["open", "entry_mode", "max_entries", "closes_at", "partner_mode"]) });
simple(t11, "list", "tournament", "GET", v2("/tournaments/", "tournament_id", "/registrations"), { query: clubQuery });
simple(t11, "pair", "tournament", "POST", v2("/tournaments/", "tournament_id", "/solos/pair"), { query: clubQuery, body: pick(["seed", "pairs"]) });
simple(t11, "remove_solo", "tournament", "DELETE", (i) => `/v2/tournaments/${encodeURIComponent(string(i, "tournament_id"))}/solos/${encodeURIComponent(string(i, "solo_id"))}`, { query: clubQuery });
function personalResponse(value: JsonObject, operation: string, context: RequestContext): JsonValue {
  if (operation === "options") return pick(["competitions"])(value);
  if (operation === "hide_name") return {
    ...pick(["mine", "hide_name"])(value),
    entries: Array.isArray(value.entries) ? value.entries.map(record).map(pick(["entry_id", "hide_name"])) : [],
  };
  const out = pick(["role", "kind", "hide_name", "hide_name_mine", "visibility", "public_names", "left", "solo"])(value);
  if (value.entry) {
    const row = record(value.entry);
    const members = Array.isArray(row.members) ? row.members.map(record) : [];
    const own = members.filter(m => context.subject_id && m.user_id === context.subject_id);
    // Old responses include the partner and an unfiltered team name.
    out.entry = {
      ...pick(["id", "status", "kind", "start_no", "competition_id"])(row),
      ...(typeof row.name === "string" && (/^(Paar|Start|Team) [0-9]{1,4}$/.test(row.name)
        || members.length === 1 && own.length === 1 && !("hidden_by_manager" in row || "hide_name" in row)) ? { name: row.name } : {}),
      ...(row.members ? { members: own.map(pick(["name", "gender", "role", "confirmed_at"])) } : {}),
    };
  }
  if (["register", "invite"].includes(operation) && typeof value.invite_token === "string") out.invite_token = value.invite_token;
  return out;
}
simple(t11, "register", "tournament", "POST", v2("/tournaments/", "tournament_id", "/register"), {
  query: clubQuery, body: pick(["as", "display_name", "team_name", "competition_id", "invitation_token", "gender", "hide_name", "notice"]),
});
simple(t11, "mine", "tournament", "GET", v2("/tournaments/", "tournament_id", "/register"), { query: clubQuery });
simple(t11, "invite", "tournament", "POST", v2("/tournaments/", "tournament_id", "/register/invite"), { query: clubQuery });
simple(t11, "accept", "tournament", "POST", fixed("/v2/invites/accept"), { query: clubQuery, body: pick(["token", "display_name", "tournament_id", "notice", "hide_name"]) });
simple(t11, "withdraw", "tournament", "POST", v2("/tournaments/", "tournament_id", "/register/withdraw"), { query: clubQuery });
simple(t11, "hide_name", "tournament", "POST", v2("/tournaments/", "tournament_id", "/register/hide-name"), { query: clubQuery, body: pick(["hide"]) });
// Invitations of the management: the tokens are meant for the caller to hand out and are shown
// only here (the service keeps their hashes); everything else stays redacted.
const withInvitationTokens = (value: JsonValue): JsonValue => {
  const rows = Array.isArray(value) ? value : [];
  return { invitations: rows.map((row) => {
    const data = row !== null && typeof row === "object" && !Array.isArray(row) ? row : {};
    const rest = redactMeetingTournamentValue(data);
    return typeof data.token === "string" && rest !== null && typeof rest === "object" && !Array.isArray(rest) ? { ...rest, token: data.token } : rest;
  }) };
};
simple(t11, "invitations_create", "tournament", "POST", v2("/tournaments/", "tournament_id", "/invitations"), {
  query: clubQuery, body: pick(["count", "label", "competition_id", "expires_at", "max_uses"]), response: withInvitationTokens,
});
simple(t11, "invitations_list", "tournament", "GET", v2("/tournaments/", "tournament_id", "/invitations"), {
  query: clubQuery, response: (value) => ({ invitations: redactMeetingTournamentValue(Array.isArray(value) ? value : []) }),
});
simple(t11, "invitation_revoke", "tournament", "POST", v2("/invitations/", "invitation_id", "/revoke"), { query: clubQuery });
// Play at one's own table: no club query, the service checks the player of this game.
const t12 = turnier(12, "play");
simple(t12, "tournament", "tournament", "GET", v2("/tournaments/", "tournament_id"));
simple(t12, "games", "tournament", "GET", v2("/tournaments/", "tournament_id", "/games"), { query: (i) => query(i, ["round"]) });
simple(t12, "standings", "tournament", "GET", v2("/tournaments/", "tournament_id", "/standings"));
simple(t12, "claim", "tournament", "POST", v2("/games/", "game_id", "/claim"), { body: pick(["name", "takeover", ...WRITER_GUARD]) });
simple(t12, "release", "tournament", "POST", v2("/games/", "game_id", "/release"), { body: given(WRITER_GUARD) });
simple(t12, "set", "tournament", "PUT", v2("/games/", "game_id", "/result"), { body: pick(["home", "away", ...WRITER_GUARD]) });
simple(t12, "confirm", "tournament", "POST", v2("/games/", "game_id", "/confirm"), { body: given(WRITER_GUARD) });
// The counter result is optional: both sides or none (watten-result-entry v1, section 4).
simple(t12, "dispute", "tournament", "POST", v2("/games/", "game_id", "/dispute"), { body: pick(["home", "away", ...WRITER_GUARD]) });
simple(t12, "sheet_create", "tournament", "POST", fixed("/v2/scoresheets"), { body: pick(["game_id", "partie_no"]) });
simple(t12, "sheet_entry", "tournament", "POST", v2("/scoresheets/", "scoresheet_id", "/entries"), { body: booking });
simple(t12, "sheet_list", "tournament", "GET", v2("/games/", "game_id", "/scoresheets"));
// Competitions of a tournament (turnier-rahmen v1).
const t13 = turnier(13, "competitions");
simple(t13, "list", "tournament", "GET", v2("/tournaments/", "tournament_id", "/competitions"), { query: clubQuery });
simple(t13, "create", "tournament", "POST", v2("/tournaments/", "tournament_id", "/competitions"), {
  query: clubQuery, body: pick(["key", "title", "format", "entry_kind", "settings"]),
});
simple(t13, "update", "tournament", "PATCH", v2("/competitions/", "competition_id"), { query: clubQuery, body: nested("changes") });
simple(t13, "delete", "tournament", "DELETE", v2("/competitions/", "competition_id"), { query: clubQuery, deleted_id: "competition_id" });
// Tennis core (tennis-core v1).
const matchFields = ["type", "winner", "sets", "retired_at", "goals", "extra_time", "penalties", ...RESULT_GUARD];
const matchBody = pick(matchFields);
const compQuery = (i: JsonObject) => query(i, ["club_id", "competition_id"]);
const t14 = turnier(14, "tennis_draw");
simple(t14, "seeds_list", "tournament", "GET", v2("/tournaments/", "tournament_id", "/seeds"), { query: compQuery });
simple(t14, "seeds_set", "tournament", "PUT", v2("/tournaments/", "tournament_id", "/seeds"), { query: clubQuery, body: pick(["competition_id", "seeds"]) });
simple(t14, "byes_set", "tournament", "PUT", v2("/tournaments/", "tournament_id", "/draw"), { query: clubQuery, body: pick(["competition_id", "byes"]) });
simple(t14, "groups_set", "tournament", "PUT", v2("/tournaments/", "tournament_id", "/groups"), { query: clubQuery, body: pick(["competition_id", "groups"]) });
simple(t14, "bracket", "tournament", "GET", v2("/tournaments/", "tournament_id", "/bracket"), { query: (i) => query(i, ["club_id", "competition_id", "bracket"]) });
const LIVE_SCORE = ["run", "version", "sets", "regular", "period", "minute", "extra_time", "penalties"];
const t15 = turnier(15, "matches");
add(t15, "live", async (input, context, client) => {
  const reset = input.confirm === true;
  const body = pick(reset ? ["run", "version", "confirm"] : LIVE_SCORE)(input);
  return redactMeetingTournamentValue(await client.request<JsonValue>({
    method: reset ? "DELETE" : "PUT", service: "tournament", path: v2("/matches/", "match_id", "/live")(input),
    context, query: { ...clubQuery(input), view: "management" }, body,
  }));
});
simple(t15, "list", "tournament", "GET", v2("/tournaments/", "tournament_id", "/matches"), { query: (i) => query(i, ["club_id", "competition_id", "bracket", "phase", "group", "round"]) });
simple(t15, "live_read", "tournament", "GET", v2("/matches/", "match_id", "/live"), { query: clubQuery });
simple(t15, "groups", "tournament", "GET", v2("/tournaments/", "tournament_id", "/groups"), { query: compQuery });
simple(t15, "set", "tournament", "PUT", v2("/matches/", "match_id", "/result"), { query: clubQuery, body: pick([...matchFields, "confirm"]) });
simple(t15, "confirm", "tournament", "POST", v2("/matches/", "match_id", "/confirm"), { query: clubQuery, body: given(RESULT_GUARD) });
simple(t15, "patch", "tournament", "PATCH", v2("/matches/", "match_id"), { query: clubQuery, body: nested("changes") });
// Players: no club query, the service checks the side of this match.
simple(t12, "table_dispute", "tournament", "POST", table("dispute"), { query: (i) => query(i, ["round"]), body: pick(["home", "away", ...TABLE_GUARD]) });
simple(t12, "matches", "tournament", "GET", v2("/tournaments/", "tournament_id", "/matches"), { query: (i) => query(i, ["competition_id", "round", "phase", "group"]) });
simple(t12, "groups", "tournament", "GET", v2("/tournaments/", "tournament_id", "/groups"), { query: (i) => query(i, ["competition_id"]) });
simple(t12, "bracket", "tournament", "GET", v2("/tournaments/", "tournament_id", "/bracket"), { query: (i) => query(i, ["competition_id"]) });
simple(t12, "match_set", "tournament", "PUT", v2("/matches/", "match_id", "/result"), { body: matchBody });
simple(t12, "match_confirm", "tournament", "POST", v2("/matches/", "match_id", "/confirm"), { body: given(RESULT_GUARD) });
simple(t12, "match_dispute", "tournament", "POST", v2("/matches/", "match_id", "/dispute"), { body: matchBody });
simple(t12, "live_read", "tournament", "GET", v2("/matches/", "match_id", "/live"));
simple(t12, "live", "tournament", "PUT", v2("/matches/", "match_id", "/live"), { body: pick(LIVE_SCORE) });

// Only a confirmed mutation reaches the versioned path. A failed write never tries the old path.
for (const action of [mg.series, mg.edition, mg.entries, mg.registration, mg.competitions] as const) {
  for (const { operation, backend_routes } of Object.values(K9_ACTION_DEFINITIONS[action].operations)) {
    const route = backend_routes.find(r => r.normalized_path_template.startsWith("/v2/management/"));
    if (!route) continue;
    const legacy = handlers.get(key(action, operation));
    add(action, operation, async (input, context, client) => {
      if (legacy && input.expected_version === undefined) return legacy(input, context, client);
      const path = route.normalized_path_template.replace(/\{(\w+)\}/g, (_, field) => encodeURIComponent(string(input, field)));
      const query = { ...clubQuery(input), view: "management" };
      const confirm = action === mg.series || operation === "split_pair" || input.erase || input.withdraw;
      const body: JsonObject = input.changes ? { ...object(input, "changes"), expected_version: input.expected_version! }
        : without(input, ["club_id", "operation", "confirmation", "tournament_id", "series_id", "entry_id", "solo_id"]);
      if (operation === "withdraw" || operation === "reinstate") body.status = operation === "withdraw" ? "withdrawn" : "confirmed";
      if (confirm) body.confirm = true;
      const result = await client.request<JsonValue>({
        method: route.method, service: "tournament", context, path,
        ...(route.method === "DELETE" ? { query: { ...query, expected_version: String(input.expected_version), ...(confirm ? { confirm: "true" } : {}) } }
          : { query, body }),
      });
      const response = record(redactMeetingTournamentValue(result));
      if (operation === "guest_change") return pick(["version", "changed"])(response);
      return without(response, ["items", "invitations"]);
    });
  }
}

export function hasK9OperationHandler(actionId: K9ActionId, operation: string): boolean {
  return handlers.has(key(actionId, operation));
}

export async function executeK9Operation(actionId: K9ActionId, operation: string, inputValue: JsonValue, context: RequestContext, client: ComvenioApiClient): Promise<JsonValue> {
  const handler = handlers.get(key(actionId, operation));
  if (!handler) throw new Error(`${actionId}:${operation}: Der typisierte Handler fehlt.`);
  const input = record(inputValue);
  if ((actionId === mg.registration && ["options", "receipt", "guest_cases"].includes(operation)
      || actionId === mg.series && input.state !== undefined
      || actionId === "cai.turnier.05.control" && ["readiness", "draw_preview"].includes(operation)) && !await mg.enabled(client, context, turnierView(actionId, operation))) {
    mg.fail(context, "management_disabled");
  }
  return handler(input, context, client);
}

// The view (turnier-ansicht v1): read with the caller's token; the service gives what that level may see.
const t16 = turnier(16, "view");
simple(t16, "tournament", "tournament", "GET", v2("/view/tournaments/", "tournament_id"), { query: clubQuery });
simple(t16, "ticker", "tournament", "GET", v2("/view/tournaments/", "tournament_id", "/ticker"), {
  query: (i) => query({ ...i, ...(Array.isArray(i.kinds) ? { kinds: i.kinds.join(",") } : {}) }, ["club_id", "after", "limit", "kinds", "round", "start_no", "highlights"]),
});
simple(t16, "games", "tournament", "GET", v2("/view/tournaments/", "tournament_id", "/games"), { query: (i) => query(i, ["club_id", "round", "competition"]) });
const viewedGame = (suffix = "") => (i: JsonObject) => `${v2("/view/tournaments/", "tournament_id", "/matches/")(i)}${encodeURIComponent(string(i, "ref"))}${suffix}`;
simple(t16, "match", "tournament", "GET", viewedGame(), { query: clubQuery });
simple(t16, "cheer", "tournament", "PUT", viewedGame("/cheer"), { query: clubQuery, body: pick(["side"]) });
simple(t16, "rankings", "tournament", "GET", fixed("/v2/view/rankings"), { query: (i) => query(i, ["club_id", "scope", "series_id", "track_id", "competition", "order", "after", "limit"]) });
simple(t16, "chronicle", "tournament", "GET", v2("/view/series/", "series_id", "/chronicle"), { query: (i) => query(i, ["club_id", "track_id", "competition"]) });
simple(t16, "head_to_head", "tournament", "GET", v2("/view/series/", "series_id", "/head-to-head"), { query: (i) => query(i, ["club_id", "a", "b", "track_id"]) });
simple(t16, "club_tournaments", "tournament", "GET", v2("/view/clubs/", "club_id", "/tournaments"), { query: (i) => query(i, ["club_id", "status", "after", "limit"]) });
simple(t16, "rankings_objection", "tournament", "PUT", fixed("/v2/view/players/me/rankings-objection"), { query: clubQuery, body: pick(["object"]) });
simple(t16, "series", "tournament", "GET", v2("/view/series/", "series_id"), { query: clubQuery });
simple(t16, "resolve", "tournament", "GET", (i) => `/v2/view/resolve/${encodeURIComponent(string(i, "slug"))}${typeof i.edition === "string" ? `/${encodeURIComponent(i.edition)}` : ""}`, { query: clubQuery });
// turnier-mitmachen v1: the person comes from the sign-in, never from the input.
simple(t16, "player_card", "tournament", "GET", fixed("/v2/view/players/me"), { query: clubQuery });
simple(t16, "react", "tournament", "PUT", (i) => `/v2/view/tournaments/${encodeURIComponent(string(i, "tournament_id"))}/ticker/${Number(i.seq)}/reaction`,
  { body: (i) => ({ reaction: i.reaction ?? null }) });
simple(t16, "tip", "tournament", "PUT", v2("/tournaments/", "tournament_id", "/tip"), { body: pick(["start_no"]) });

// Clubs and teams in a tournament (turnier-vereine v1), the host. Every write names its version or, for something new,
// its request_id; club_id and view travel in the query, nothing else may.
const clubBase = (suffix = "") => v2("/tournaments/", "tournament_id", `/clubs${suffix}`);
const list = (value?: JsonValue) => Array.isArray(value) ? value : [];
/** Distances come from GeoNames; its licence wants to be named beside them. */
const withDistanceSource = (value: JsonObject, shown: JsonValue[]): JsonObject =>
  shown.some((entry) => typeof (entry as JsonObject | null)?.distance_km === "number")
    ? { ...value, distance_source: "Entfernungen: GeoNames, CC BY 4.0 (https://www.geonames.org)" } : value;
const clubTeam = (suffix = "") => v2("/club-teams/", "team_id", suffix);
const teamBody = ["expected_version", "roster", "notice", "roster_public_ok"];
simple(clubs, "settings_get", "tournament", "GET", clubBase("/settings"), { query: clubQuery });
simple(clubs, "settings_set", "tournament", "PUT", clubBase("/settings"), {
  query: clubQuery, body: pick(["expected_version", "access", "confirm", "teams_per_club", "roster_min", "roster_max", "reply_by", "roster_public"]),
});
simple(clubs, "call_preview", "tournament", "GET", clubBase("/call"), { query: clubQuery });
simple(clubs, "search", "tournament", "GET", clubBase("/search"), { query: (i) => query(i, ["club_id", "q"]), response: (value) => withDistanceSource(record(value), list(record(value).clubs)) });
simple(clubs, "invite", "tournament", "POST", clubBase("/invitations"), { query: clubQuery, body: pick(["request_id", "clubs", "message"]) });
simple(clubs, "previous", "tournament", "GET", clubBase("/previous"), { query: clubQuery });
simple(clubs, "overview", "tournament", "GET", clubBase(), { query: clubQuery });
simple(clubs, "team", "tournament", "GET", clubTeam(), { query: clubQuery });
simple(clubs, "correct", "tournament", "PATCH", v2("/club-invitations/", "invitation_id"), {
  query: clubQuery, body: (i) => ({ expected_version: i.expected_version!, ...object(i, "changes") }),
});
for (const operation of ["remind", "revoke"] as const) {
  simple(clubs, operation, "tournament", "POST", v2("/club-invitations/", "invitation_id", `/${operation}`), { query: clubQuery, body: pick(["expected_version"]) });
}
for (const operation of ["confirm", "waitlist", "reject", "withdraw"] as const) {
  simple(clubs, operation, "tournament", "POST", clubTeam(`/${operation}`), { query: clubQuery, body: pick(["expected_version", "message"]) });
}
simple(clubs, "add_team", "tournament", "POST", clubBase("/teams"), { query: clubQuery, body: addTeamBody });
// The invited club. club_id is the club of the sign-in, never one from the input.
simple(guest, "invitations", "tournament", "GET", v2("/clubs/", "club_id", "/tournament-invitations"));
add(guest, "calls", async (input, context, client) => {
  // On these public routes club_id filters by the host; the own club is not sent.
  const one = typeof input.tournament_id === "string";
  const value = record(redactMeetingTournamentValue(await client.request<JsonValue>({
    method: "GET", service: "tournament", context,
    path: one ? v2("/public/tournaments/", "tournament_id", "/call")(input) : "/v2/public/tournament-calls",
    query: one ? query(input, ["postal_code"]) : {
      ...query(input, ["sport", "postal_code", "radius_km", "sort", "cursor"]),
      ...(typeof input.host_club_id === "string" ? { club_id: input.host_club_id } : {}),
    },
  })));
  // Switched off the public list is empty, not 404: an empty first page is no answer to "are there calls?".
  if (!one && !input.cursor && Array.isArray(value.calls) && !value.calls.length && await clubAreaOn(client, context) === false) throw await clubsNotFound(client, context);
  return withDistanceSource(value, one ? [value] : list(value.calls));
});
add(guest, "show", async (input, context, client) => redactMeetingTournamentValue(await client.request<JsonValue>({
  method: "GET", service: "tournament", context, query: clubQuery(input),
  path: typeof input.team_id === "string" ? clubTeam()(input) : v2("/tournaments/", "tournament_id", "/guest")(input),
})));
add(guest, "teams", async (input, context, client) => {
  const one = typeof input.team_season_id === "string";
  const value = redactMeetingTournamentValue(await client.request<JsonValue>({
    method: "GET", service: "member", context,
    ...(one ? { path: by("/team-seasons/", "team_season_id", "/tournament-roster")(input) }
      : { path: by("/clubs/", "club_id", "/tournament-teams")(input), query: query(input, ["sport"]) }),
  }));
  return { [one ? "team" : "teams"]: value };
});
simple(guest, "public_roster", "tournament", "GET", (i) => `/v2/public/tournaments/${encodeURIComponent(string(i, "tournament_id"))}/club-teams/${encodeURIComponent(string(i, "team_id"))}/roster`);
simple(guest, "respond", "tournament", "POST", v2("/club-invitations/", "invitation_id", "/respond"), {
  query: clubQuery, body: pick(["expected_version", "answer", "message"]),
});
simple(guest, "report", "tournament", "POST", v2("/tournaments/", "tournament_id", "/guest/teams"), { body: reportBody });
simple(guest, "withdraw", "tournament", "POST", clubTeam("/withdraw"), { query: clubQuery, body: pick(["expected_version"]) });
for (const action of [clubs, guest] as const) {
  simple(action, "roster", "tournament", "PUT", clubTeam("/roster"), { query: clubQuery, body: pick(teamBody) });
  simple(action, "hide", "tournament", "POST", clubTeam("/hide"), { query: clubQuery, body: pick(["expected_version", "person"]) });
}

// The tournament hub (turnier-hub-oberflaeche v2 § 3.2, § 3.5, § 3.14). The series or tournament in the input is for
// the preview; the routes of a single line, year or area name only that.
const versionedChange = (i: JsonObject) => ({ ...object(i, "changes"), version: i.version! });
simple(tracks, "list", "tournament", "GET", v2("/series/", "series_id", "/tracks"), { query: clubQuery });
simple(tracks, "list_club", "tournament", "GET", fixed("/v2/tracks"), { query: (i) => query(i, ["club_id", "suggest_until"]) });
simple(tracks, "create", "tournament", "POST", v2("/series/", "series_id", "/tracks"), { query: clubQuery, body: pick(["title", "every_years", "month", "position"]) });
simple(tracks, "update", "tournament", "PATCH", v2("/tracks/", "track_id"), { query: clubQuery, body: versionedChange });
simple(tracks, "delete", "tournament", "DELETE", v2("/tracks/", "track_id"), { query: clubQuery });
simple(mg.series, "history_list", "tournament", "GET", v2("/series/", "series_id", "/history"), { query: clubQuery });
simple(mg.series, "history_add", "tournament", "POST", v2("/series/", "series_id", "/history"), {
  query: clubQuery, body: pick(["title", "year", "track_id", "champion_label", "story", "informed"]),
});
simple(mg.series, "history_update", "tournament", "PATCH", v2("/history/", "history_id"), { query: clubQuery, body: versionedChange });
simple(mg.series, "history_delete", "tournament", "DELETE", v2("/history/", "history_id"), { query: clubQuery });
simple(places, "list", "tournament", "GET", v2("/tournaments/", "tournament_id", "/places"), { query: clubQuery });
simple(places, "create", "tournament", "POST", v2("/tournaments/", "tournament_id", "/places"), { query: clubQuery, body: pick(["places"]) });
simple(places, "from_layout", "tournament", "POST", v2("/tournaments/", "tournament_id", "/places/from-layout"), {
  query: clubQuery, body: pick(["layout_id", "layout_version", "item_ids"]),
});
simple(places, "unlink_layout", "tournament", "DELETE", v2("/tournaments/", "tournament_id", "/layout"), { query: clubQuery });
simple(places, "reorder", "tournament", "PUT", v2("/tournaments/", "tournament_id", "/places/order"), { query: clubQuery, body: pick(["place_ids"]) });
simple(places, "move", "tournament", "POST", v2("/tournaments/", "tournament_id", "/moves"), {
  query: clubQuery, body: pick(["to_place_id", "game_id", "match_id", "from_place_id"]),
});
simple(places, "update", "tournament", "PATCH", v2("/places/", "place_id"), { query: clubQuery, body: versionedChange });
simple(places, "block", "tournament", "POST", v2("/places/", "place_id", "/block"), { query: clubQuery, body: pick(["reason"]) });
simple(places, "unblock", "tournament", "POST", v2("/places/", "place_id", "/unblock"), { query: clubQuery });
simple(places, "delete", "tournament", "DELETE", v2("/places/", "place_id"), { query: clubQuery });
