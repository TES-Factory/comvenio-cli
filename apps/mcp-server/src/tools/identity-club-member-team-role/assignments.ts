import { isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";

import { nested, ownClubObject, record, request, scalarFields, string, type JsonObject } from "./adapter.ts";
import {
  clubMember,
  confirmed,
  germanDay,
  ifReadable,
  item,
  items,
  listing,
  named,
  ofPerson,
  page,
  personName,
  pick,
  prepared,
  quoted,
  refusal,
  sentences,
  stateOf,
  tenantMismatch,
  text,
  today,
  type Facts,
  type FactsReader,
  type ServiceReason,
} from "./member-common.ts";
import { redactMemberListItem } from "./privacy.ts";
import type { AssignmentActionId, K7ActionHandler, K7ConfirmationPreparer } from "./types.ts";

// Who holds which position and belongs to which department (member-service). The service decides every
// right, gives and takes the roles of a position and adds a new holder to the organ. The connector
// works in the club of the sign-in only, says in the preview what comes along, and names the reason
// where the service refuses with a fixed code.

const POSITIONS = "/member-position-assignments";
const DEPARTMENTS = "/member-department-assignment";
const GONE = ["NOT_FOUND"] as const;

// ── Refusals ─────────────────────────────────────────────────────────────────

const TERM_OVERLAP: ServiceReason = ["CONFLICT", "position_term_overlap", "Die Person hat diese Position in dem Zeitraum schon."];
const TERM_ENDED: ServiceReason = ["CONFLICT", "position_term_ended", "Diese Amtszeit ist schon beendet."];
const END_BEFORE_START: ServiceReason = ["VALIDATION_FAILED", "position_end_before_start", "Das Ende liegt vor dem Beginn der Amtszeit."];
/** Refusals the service sends before it writes anything. */
const SERVICE_REASONS: Readonly<Record<string, ServiceReason>> = Object.freeze({
  POSITION_ASSIGNMENT_PERIOD_OVERLAP: TERM_OVERLAP,
  POSITION_ASSIGNMENT_REACTIVATION_FORBIDDEN: TERM_ENDED,
  POSITION_ASSIGNMENT_INVALID_PERIOD: END_BEFORE_START,
  LAST_CLUB_ADMIN: ["CONFLICT", "position_last_club_admin", "Der Verein braucht mindestens eine Person mit Konto und Administrationsrolle."],
  CLUB_ADMINS_BUSY: ["CONFLICT", "position_admins_busy", "Die Administration des Vereins wird gerade an anderer Stelle geändert."],
  VEREINSHOHEIT_NUR_VEREINSROLLE: ["PERMISSION_DENIED", "position_needs_club_role", "Diese Position gibt Rechte über den ganzen Verein."],
  POSITIONSROLLEN_NICHT_LESBAR: ["CONFLICT", "position_roles_unreadable", "Die Rollen der Position waren nicht erreichbar."],
});

// ── Positions: reads and sentences ───────────────────────────────────────────

const TERM_FIELDS = ["id", "member_id", "position_id", "start_date", "end_date", "notes"] as const;

export function termStatus(term: JsonObject, day: string): "active" | "planned" | "ended" {
  const [start, end] = [text(term.start_date), text(term.end_date)];
  if (term.is_active === false || (end !== null && end < day)) return "ended";
  return start !== null && start > day ? "planned" : "active";
}
const publicTerm = (term: JsonObject, context: RequestContext): JsonObject => ({
  start_date: null, end_date: null, notes: null, ...pick(term, TERM_FIELDS), status: termStatus(term, today(context)),
});

/** Whether a stored term and the asked period share a day; no end means open. */
const overlaps = (term: JsonObject, start: string, end: string | null): boolean =>
  (text(term.start_date) ?? "") <= (end ?? "9999-12-31") && start <= (text(term.end_date) ?? "9999-12-31");

/**
 * Whether every place is taken on some day of the period. Terms one after the other share a place: it is enough to look
 * at the first day and at each day a term starts.
 */
const isFull = (holders: JsonObject[], places: number, start: string, end: string | null): boolean =>
  [start, ...holders.map((term) => text(term.start_date) ?? "").filter((day) => day > start && (end === null || day <= end))]
    .some((day) => holders.filter((term) => overlaps(term, day, day)).length >= places);

const termsAt = async (client: ComvenioApiClient, context: RequestContext, path: string, inactive: boolean): Promise<JsonObject[]> =>
  items(await request(client, context, "GET", "member", `${POSITIONS}/${path}`, { query: { include_inactive: String(inactive) } }), context);

/** „Kassier“ (Organ „Vorstand“) */
async function positionLabel(client: ComvenioApiClient, context: RequestContext, clubId: string, position: JsonObject): Promise<string> {
  const organ = typeof position.group_id === "string"
    ? await ifReadable(ownClubObject(client, context, "club", `/groups/${position.group_id}`, clubId), GONE)
    : null;
  return `${quoted(position.name)}${organ === null ? "" : ` (Organ ${quoted(organ.name)})`}`;
}

/** The names of the roles behind the positions; null when this sign-in may not read them. */
async function roleNames(client: ComvenioApiClient, context: RequestContext, positionIds: readonly string[]): Promise<string[] | null> {
  const linked = await Promise.all(positionIds.map((id) => ifReadable(request(client, context, "GET", "role", `/position-roles/by-position/${id}`))));
  if (linked.some((entry) => entry === null)) return null;
  const names = linked.flatMap((entry) => items(entry!, context)).filter((link) => link.is_active !== false).map((link) => {
    const role = link.role !== null && typeof link.role === "object" && !Array.isArray(link.role) ? link.role : {};
    if (text(link.department_id) !== null) return `${quoted(role.name)} (nur in einer Abteilung)`;
    // The role-service gives and takes the second role by itself (contract role-standard-department-admin v1).
    return `${quoted(role.name)}${role.name === "Vereinsadmin" ? " (dazu „Abteilungsadmin“ in der Standardabteilung)" : ""}`;
  });
  // Sorted: another order of the same roles is no change of the state.
  return [...new Set(names)].sort();
}

const period = (start: string | null, end: string | null): string =>
  `${start === null ? "ohne Anfangsdatum" : `ab ${germanDay(start)}`}${end === null ? " ohne Enddatum" : ` bis ${germanDay(end)}`}`;

/** The service ends the seat in the organ with the last office that brought it. */
const SEAT_ENDS =
  "Die Zugehörigkeit zum Organ endet samt ihren Rollen mit, wenn sie mit diesem Amt kam und kein anderes darin läuft; von Hand eingetragen bleibt sie.";

// ── Positions: what each critical action concerns ────────────────────────────

/** The organ's own „Mitglied“ position, which the service adds to a holder of any other position of the organ. */
async function organPosition(client: ComvenioApiClient, context: RequestContext, clubId: string, position: JsonObject): Promise<JsonObject | null> {
  if (typeof position.group_id !== "string" || position.is_default === true) return null;
  const all = items(await request(client, context, "GET", "club", `/positions/by_club/${clubId}`), context);
  return all.find((entry) => entry.group_id === position.group_id && entry.is_default === true && typeof entry.id === "string") ?? null;
}

interface AssignFacts extends Facts { joinsOrgan: boolean; stored: boolean }
const assignFacts: FactsReader<AssignFacts> = async (input, context, client) => {
  const clubId = string(input, "club_id");
  const memberId = string(input, "member_id");
  const positionId = string(input, "position_id").toLowerCase();
  const start = string(input, "start_date");
  const end = text(record(input).end_date);
  const day = today(context);
  const [position, member, terms] = await Promise.all([
    ownClubObject(client, context, "club", `/positions/${positionId}`, clubId),
    clubMember(client, context, clubId, memberId),
    ifReadable(termsAt(client, context, `by-member/${memberId}`, true)),
  ]);
  const live = terms?.filter((term) => termStatus(term, day) !== "ended") ?? null;
  const same = live?.filter((term) => term.position_id === positionId && overlaps(term, start, end)) ?? [];
  // The very same running term is stored once and stays one: the service then only adds roles that are missing, as after
  // an outage of the role-service. Any other overlap is refused.
  const stored = same.length === 1 && same[0]!.start_date === start && text(same[0]!.end_date) === end && termStatus(same[0]!, day) === "active";
  if (same.length > 0 && !stored) throw refusal(context, ...TERM_OVERLAP);
  const past = end !== null && end < day;
  if (typeof position.max_count === "number" && !past && !stored) {
    const holders = await ifReadable(termsAt(client, context, `by-position/${positionId}`, true));
    if (holders !== null && isFull(holders.filter((term) => termStatus(term, day) !== "ended"), position.max_count, start, end)) {
      throw refusal(context, "CONFLICT", "position_full", "Alle Plätze dieser Position sind in dem Zeitraum besetzt.");
    }
  }
  const organ = stored || past ? null : await organPosition(client, context, clubId, position);
  // A term that is over brings no seat. Any other seat lasts as long as an office in the organ; the service lengthens it with every further one.
  const inOrgan = organ === null ? true : live === null ? null : live.some((term) => term.position_id === organ.id && overlaps(term, start, null));
  const organId = organ === null || inOrgan === true ? [] : [organ.id as string];
  const roles = await roleNames(client, context, [...(past ? [] : [positionId]), ...organId]);
  const organName = organ === null ? "" : quoted(organ.name);
  return {
    stored,
    joinsOrgan: inOrgan === false,
    state: stateOf([
      position.name ?? null, position.group_id ?? null, organ?.id ?? null, inOrgan, roles, stored,
      live?.map((term) => [term.id ?? null, term.start_date ?? null, term.end_date ?? null].map(String).join("|")).sort() ?? null,
    ]),
    summary: stored ? sentences(
      `${personName(member, "Das Mitglied")} hat die Position ${await positionLabel(client, context, clubId, position)} in genau diesem Zeitraum schon, ${period(start, end)}.`,
      "Es kommt keine zweite Amtszeit dazu; nachgetragen werden nur",
      roles === null ? "die Rollen der Position, falls sie fehlen." : roles.length > 0 ? `fehlende Rollen: ${listing(roles, 200)}.` : "fehlende Rollen; an der Position hängen keine.",
    ) : sentences(
      `Weist ${personName(member)} die Position ${await positionLabel(client, context, clubId, position)} zu, ${period(start, end)}.`,
      past && "Diese Amtszeit ist schon vorbei; sie steht nur im Verlauf und gibt selbst keine Rechte.",
      start > day && "Die Rechte gelten erst ab dem Beginn.",
      inOrgan === false && `Dazu wird die Person als ${organName} in das Organ eingetragen, solange sie darin ein Amt hat.`,
      inOrgan === null && `Ist die Person noch nicht im Organ, wird sie dort als ${organName} eingetragen, solange sie darin ein Amt hat.`,
      roles === null
        ? "Die Rollen, die daran hängen, bekommt die Person mit."
        : roles.length > 0 ? `Damit bekommt die Person ${roles.length === 1 ? "die Rolle" : "die Rollen"} ${listing(roles, 200)}.` : !past && "Rollen hängen nicht daran.",
      !past && typeof position.group_id === "string" && "In die Chat-Kanäle des Organs wird sie von selbst aufgenommen.",
      "Hat sie ein Comvenio-Konto, steht die Position in ihrem eigenen Feed und in ihrer Chronik.",
    ),
  };
};

interface TermFacts extends Facts { term: JsonObject }
/** One term with the names behind it. Person or position may be gone since; the term can still be closed. */
async function termWithNames(client: ComvenioApiClient, context: RequestContext, input: JsonValue) {
  const clubId = string(input, "club_id");
  const term = await ownClubObject(client, context, "member", `${POSITIONS}/${string(input, "assignment_id")}`, clubId);
  const positionId = string(term, "position_id");
  const status = termStatus(term, today(context));
  const [position, member] = await Promise.all([
    ifReadable(ownClubObject(client, context, "club", `/positions/${positionId}`, clubId), GONE),
    clubMember(client, context, clubId, string(term, "member_id"), GONE),
  ]);
  // The roles of a deleted position cannot be read; the person may still hold them through this term.
  const roles = status !== "active" ? [] : position === null ? null : await roleNames(client, context, [positionId]);
  return {
    term, status, who: ofPerson(member), label: position === null ? null : await positionLabel(client, context, clubId, position),
    organ: typeof position?.group_id === "string" && position.is_default !== true,
    lost: roles === null
      ? "Rollen, die nur aus dieser Position kommen, enden für die Person sofort."
      : roles.length > 0 && (roles.length === 1
        ? `Damit endet für die Person sofort die Rolle ${roles[0]}, soweit sie nur aus dieser Position kommt.`
        : `Damit enden für die Person sofort die Rollen ${listing(roles, 200)}, soweit sie nur aus dieser Position kommen.`),
    state: stateOf([term.member_id ?? null, positionId, position?.name ?? null, term.start_date ?? null, term.end_date ?? null, term.is_active ?? null, roles]),
  };
}

interface EndFacts extends TermFacts { end: string }
const endFacts: FactsReader<EndFacts> = async (input, context, client) => {
  const day = today(context);
  const end = text(record(input).end_date) ?? day;
  if (end > day) throw refusal(context, "VALIDATION_FAILED", "position_end_in_future", "Ein Ende in der Zukunft wird als Enddatum eingetragen.");
  const found = await termWithNames(client, context, input);
  if (found.status === "ended") throw refusal(context, ...TERM_ENDED);
  if (found.status === "planned") throw refusal(context, "CONFLICT", "position_term_not_started", "Diese Amtszeit hat noch nicht begonnen.");
  if (end < (text(found.term.start_date) ?? "")) throw refusal(context, ...END_BEFORE_START);
  return {
    term: found.term,
    end,
    state: stateOf([found.state, end]),
    summary: sentences(
      `Beendet die Amtszeit ${found.who} ${found.label === null ? "in einer gelöschten Position" : `als ${found.label}`} zum ${germanDay(end)}.`,
      found.lost,
      found.organ && SEAT_ENDS,
      "Die Amtszeit bleibt im Verlauf. Wieder öffnen lässt sie sich nicht; dafür braucht es eine neue Zuweisung.",
    ),
  };
};

const deleteFacts: FactsReader<TermFacts> = async (input, context, client) => {
  const { term, status, who, label, organ, lost, state } = await termWithNames(client, context, input);
  return {
    term,
    state,
    summary: sentences(
      `Löscht die Zuweisung ${who} ${label === null ? "zu einer gelöschten Position" : `zur Position ${label}`}, ${period(text(term.start_date), text(term.end_date))}, auch aus dem Verlauf.`,
      lost,
      organ && SEAT_ENDS,
      status === "active" && "Hört die Person nur auf, ist cai.member.67.position_assignment_end der richtige Weg: Dann bleibt die Amtszeit im Verlauf.",
      "Das lässt sich hier nicht rückgängig machen.",
    ),
  };
};

// ── Departments: what each critical action concerns ──────────────────────────

const DEPARTMENT_FIELDS = ["id", "member_id", "department_id", "created_at"] as const;
const publicDepartment = (row: JsonObject): JsonObject => ({ created_at: null, ...pick(row, DEPARTMENT_FIELDS), is_default: row.is_default === true });

/** The departments of a member; a member of another club is refused, also for a person in both clubs. */
async function departmentsOf(client: ComvenioApiClient, context: RequestContext, clubId: string, memberId: string): Promise<JsonObject[]> {
  const rows = items(await request(client, context, "GET", "member", `${DEPARTMENTS}/by-member/${memberId}`), context);
  if (rows.some((row) => typeof row.club_id === "string" && row.club_id !== clubId)) throw tenantMismatch(context);
  return rows;
}
const ownDepartment = (client: ComvenioApiClient, context: RequestContext, clubId: string, departmentId: string): Promise<JsonObject> =>
  ownClubObject(client, context, "club", `/departments/by_dep_id/${departmentId}`, clubId);

const joinFacts: FactsReader = async (input, context, client) => {
  const clubId = string(input, "club_id");
  const memberId = string(input, "member_id");
  const departmentId = string(input, "department_id").toLowerCase();
  const [department, member, rows] = await Promise.all([
    ownDepartment(client, context, clubId, departmentId),
    clubMember(client, context, clubId, memberId),
    ifReadable(departmentsOf(client, context, clubId, memberId)),
  ]);
  if (rows?.some((row) => row.department_id === departmentId)) {
    throw refusal(context, "CONFLICT", "department_already_assigned", "Das Mitglied gehört schon zu dieser Abteilung.");
  }
  return {
    state: stateOf([department.name ?? null, memberId.toLowerCase(), departmentId]),
    summary: sentences(
      `Ordnet ${personName(member)} der Abteilung ${quoted(department.name)} zu.`,
      "Dort bekommt die Person die Rechte eines Abteilungsmitglieds.",
      "Hat sie ein Comvenio-Konto, steht der Eintritt in die Abteilung in ihrer Chronik.",
    ),
  };
};

interface UnassignFacts extends Facts { memberId: string; departmentId: string }
const unassignFacts: FactsReader<UnassignFacts> = async (input, context, client) => {
  const clubId = string(input, "club_id");
  const row = item(await request(client, context, "GET", "member", `${DEPARTMENTS}/${string(input, "assignment_id")}`), context);
  const [memberId, departmentId] = [string(row, "member_id"), string(row, "department_id")];
  // An older entry may carry no club of its own; the club of its department decides.
  if (typeof row.club_id === "string" && row.club_id !== clubId) throw tenantMismatch(context);
  const department = await ownDepartment(client, context, clubId, departmentId);
  if (row.is_default === true) {
    throw refusal(context, "CONFLICT", "department_default_stays", "Die Zuordnung zur Standardabteilung bleibt, solange die Person Mitglied ist.");
  }
  const member = await clubMember(client, context, clubId, memberId, GONE);
  return {
    memberId,
    departmentId,
    state: stateOf([memberId, departmentId, department.name ?? null]),
    summary: sentences(
      `Nimmt ${personName(member)} aus der Abteilung ${quoted(department.name)}.`,
      "Damit verliert die Person dort die Rechte eines Abteilungsmitglieds. Andere Rollen, Positionen und Mannschaften bleiben; sie bleibt Mitglied des Vereins.",
    ),
  };
};

export const ASSIGNMENT_CONFIRMATION_PREPARERS = Object.freeze({
  "cai.member.65.position_assign": prepared(assignFacts, (found) => (found.stored ? "updates" : "creates"), (found) => (found.joinsOrgan ? 2 : 1)),
  "cai.member.67.position_assignment_end": prepared(endFacts, "updates"),
  "cai.member.68.position_assignment_delete": prepared(deleteFacts, "deletes"),
  "cai.member.70.department_assign": prepared(joinFacts, "creates"),
  "cai.member.71.department_unassign": prepared(unassignFacts, "deletes"),
} satisfies Partial<Record<AssignmentActionId, K7ConfirmationPreparer>>);

// ── Handlers ─────────────────────────────────────────────────────────────────

/** Null when the list cannot be read after the removal: then the answer does not claim that it worked. */
async function stillAssigned(client: ComvenioApiClient, context: RequestContext, clubId: string, memberId: string, id: string): Promise<boolean | null> {
  try {
    return (await departmentsOf(client, context, clubId, memberId)).some((row) => row.id === id.toLowerCase());
  } catch (error) {
    if (!isConnectorError(error)) throw error;
    return null;
  }
}

const termPath = (input: JsonValue): string => `${POSITIONS}/${string(input, "assignment_id")}`;

export const ASSIGNMENT_ACTION_HANDLERS = Object.freeze({
  async "cai.member.64.position_assignment_list"(input, context, client) {
    const clubId = string(input, "club_id");
    const { member_id: memberId, position_id: positionId, include_inactive: inactive } = record(input);
    // The service answers for whoever this sign-in may read, also in another club of the same person.
    if (typeof memberId === "string") await ownClubObject(client, context, "member", `/members/${memberId}`, clubId);
    const path = typeof memberId === "string" ? `by-member/${memberId}` : typeof positionId === "string" ? `by-position/${positionId}` : `by-club/${clubId}`;
    const terms = await termsAt(client, context, path, inactive === true);
    if (terms.some((term) => term.club_id !== clubId)) throw tenantMismatch(context);
    return page(terms.map((term) => publicTerm(term, context)), input);
  },
  async "cai.member.65.position_assign"(input, context, client, bound) {
    await confirmed(assignFacts, input, context, client, bound);
    const body = scalarFields(record(input), ["club_id", "member_id", "position_id", "start_date", "end_date", "notes"]);
    return publicTerm(item(await named(context, SERVICE_REASONS, request(client, context, "POST", "member", `${POSITIONS}/`, { body })), context), context);
  },
  async "cai.member.66.position_assignment_update"(input, context, client) {
    const changes = nested(input, "changes");
    const term = await ownClubObject(client, context, "member", termPath(input), string(input, "club_id"));
    if ("end_date" in changes) {
      const end = text(changes.end_date);
      if (termStatus(term, today(context)) === "ended") throw refusal(context, ...TERM_ENDED);
      // A past end takes the roles at once: that is position_assignment_end with its preview.
      if (end !== null && end < today(context)) {
        throw refusal(context, "VALIDATION_FAILED", "position_end_in_past", "Eine laufende Amtszeit wird mit cai.member.67.position_assignment_end beendet.");
      }
      if (end !== null && end < (text(term.start_date) ?? "")) throw refusal(context, ...END_BEFORE_START);
    }
    return publicTerm(item(await named(context, SERVICE_REASONS, request(client, context, "PATCH", "member", termPath(input), { body: changes })), context), context);
  },
  async "cai.member.67.position_assignment_end"(input, context, client, bound) {
    const { end } = await confirmed(endFacts, input, context, client, bound);
    const body = { end_date: end, is_active: false };
    return publicTerm(item(await named(context, SERVICE_REASONS, request(client, context, "PATCH", "member", termPath(input), { body })), context), context);
  },
  async "cai.member.68.position_assignment_delete"(input, context, client, bound) {
    await confirmed(deleteFacts, input, context, client, bound);
    await named(context, SERVICE_REASONS, request(client, context, "DELETE", "member", termPath(input)));
    return { deleted: true, id: string(input, "assignment_id") };
  },

  async "cai.member.69.department_assignment_list"(input, context, client) {
    return (await departmentsOf(client, context, string(input, "club_id"), string(input, "member_id"))).map(publicDepartment);
  },
  async "cai.member.70.department_assign"(input, context, client, bound) {
    await confirmed(joinFacts, input, context, client, bound);
    const body = { ...scalarFields(record(input), ["club_id", "member_id", "department_id"]), is_default: false };
    return publicDepartment(item(await request(client, context, "POST", "member", `${DEPARTMENTS}/`, { body }), context));
  },
  async "cai.member.71.department_unassign"(input, context, client, bound) {
    const { memberId, departmentId } = await confirmed(unassignFacts, input, context, client, bound);
    const id = string(input, "assignment_id");
    await request(client, context, "DELETE", "member", `${DEPARTMENTS}/${id}`);
    // The service can answer without having removed the entry: only the list afterwards tells.
    const still = await stillAssigned(client, context, string(input, "club_id"), memberId, id);
    return { complete: still === false, id, member_id: memberId, department_id: departmentId, still_assigned: still };
  },
  async "cai.member.72.department_members"(input, context, client) {
    const clubId = string(input, "club_id");
    const departmentId = string(input, "department_id");
    await ownDepartment(client, context, clubId, departmentId);
    const [members, club] = await Promise.all([`by_department/${departmentId}`, `by_club/${clubId}`].map(async (path) =>
      items(await request(client, context, "GET", "member", `/members/${path}`), context))) as [JsonObject[], JsonObject[]];
    // The department's list still names an entry that was merged into another one; the club's list does not.
    const present = new Set(club.map((member) => member.id));
    return page(members.filter((member) => member.club_id === clubId && present.has(member.id)).map((member) => redactMemberListItem(member)), input);
  },
} satisfies Record<AssignmentActionId, K7ActionHandler>);
