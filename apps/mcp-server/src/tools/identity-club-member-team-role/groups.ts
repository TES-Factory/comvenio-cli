import { isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";

import { nested, ownClubObject, record, request, string, type JsonObject } from "./adapter.ts";
import {
  amount,
  clubMember,
  confirmed,
  ifReadable,
  item,
  items,
  listing,
  notFound,
  ofPerson,
  page,
  personName,
  pick,
  prepared,
  quoted,
  refusal,
  sentences,
  stateOf,
  text,
  type Facts,
  type FactsReader,
} from "./member-common.ts";
import type { GroupActionId, K7ActionHandler, K7ConfirmationPreparer } from "./types.ts";

// Member groups and distribution lists (member-service /member-groups). A group has an owner, admins
// and members who accept an invitation; a distribution list belongs to the person who made it, and
// only that person sees it. The service decides by the role in the group. The connector works in the
// club of the sign-in only and stops early with a reason where the service would answer without one.

const GROUPS = "/member-groups";
const GROUP_FIELDS = ["id", "club_id", "name", "description", "group_type", "created_at"] as const;

const publicGroup = (group: JsonObject): JsonObject => pick(group, GROUP_FIELDS);
const isList = (group: JsonObject): boolean => group.group_type === "distribution_list";
const isAccepted = (row: JsonObject): boolean => row.status === "accepted";

/** A pending row with an inviter is an invitation, without one a request to join. */
const publicMembership = (row: JsonObject): JsonObject => ({
  member_id: row.member_id ?? null,
  status: isAccepted(row) ? "member" : text(row.invited_by) === null ? "requested" : "invited",
  is_owner: row.is_owner === true,
  is_admin: row.is_admin === true,
  since: text(row.created_at),
});

// ── Reads before a write ─────────────────────────────────────────────────────

const groupPath = (input: JsonValue): string => `${GROUPS}/${string(input, "group_id")}`;
/** The distribution lists of the sign-in; the service names nobody else's here. */
const ownLists = async (client: ComvenioApiClient, context: RequestContext, clubId: string): Promise<JsonObject[]> =>
  items(await request(client, context, "GET", "member", `${GROUPS}/distribution-lists/${clubId}`), context).filter((list) => list.club_id === clubId);

/**
 * A group of the club. By its id the service also shows a distribution list of somebody else, with its name: for the
 * caller that list does not exist.
 */
async function ownGroup(client: ComvenioApiClient, context: RequestContext, input: JsonValue): Promise<JsonObject> {
  const clubId = string(input, "club_id");
  const group = await ownClubObject(client, context, "member", groupPath(input), clubId);
  if (isList(group) && !(await ownLists(client, context, clubId)).some((list) => list.id === group.id)) throw notFound(context);
  return group;
}

const membersOf = async (client: ComvenioApiClient, context: RequestContext, input: JsonValue): Promise<JsonObject[]> =>
  items(await request(client, context, "GET", "member", `${groupPath(input)}/members`), context);

const clubGroups = async (client: ComvenioApiClient, context: RequestContext, clubId: string): Promise<JsonObject[]> =>
  items(await request(client, context, "GET", "member", `${GROUPS}/by-club/${clubId}`), context).filter((group) => group.club_id === clubId);

/** The group with the own role in it, as the club's list shows it. */
async function groupWithOwnRole(client: ComvenioApiClient, context: RequestContext, input: JsonValue): Promise<JsonObject> {
  const id = string(input, "group_id").toLowerCase();
  const group = (await clubGroups(client, context, string(input, "club_id"))).find((entry) => entry.id === id);
  if (!group) throw notFound(context);
  return group;
}

const rowOf = (rows: JsonObject[], memberId: string): JsonObject | undefined => rows.find((row) => row.member_id === memberId.toLowerCase());

function assertGroup(context: RequestContext, group: JsonObject): void {
  if (isList(group)) throw refusal(context, "VALIDATION_FAILED", "group_is_distribution_list", "Das ist ein Verteiler, keine Gruppe.");
}
function assertList(context: RequestContext, group: JsonObject): void {
  if (!isList(group)) throw refusal(context, "VALIDATION_FAILED", "group_not_distribution_list", "Das ist eine Gruppe, kein Verteiler.");
}
const memberUnknown = (context: RequestContext) =>
  refusal(context, "VALIDATION_FAILED", "group_member_unknown", "Das Mitglied steht nicht in dieser Gruppe oder diesem Verteiler.");
const ownerStays = (context: RequestContext) =>
  refusal(context, "CONFLICT", "group_owner_stays", "Wem die Gruppe gehört, der kann nicht austreten oder entfernt werden.");

// ── What each critical action concerns ───────────────────────────────────────

const deleteFacts: FactsReader = async (input, context, client) => {
  const group = await ownGroup(client, context, input);
  const rows = await ifReadable(membersOf(client, context, input));
  const size = rows === null ? null : rows.filter(isAccepted).length;
  const counted = size === null ? "" : ` mit ${amount(size, "Mitglied", "Mitgliedern")}`;
  return {
    state: stateOf([group.name ?? null, group.group_type ?? null, rows === null ? null : rows.map((row) => row.member_id ?? null).sort()]),
    summary: sentences(
      `Löscht ${isList(group) ? "den Verteiler" : "die Gruppe"} ${quoted(group.name)}${counted}.`,
      isList(group)
        ? "Er steht danach nicht mehr zur Auswahl. Die Personen bleiben Mitglieder des Vereins."
        : "Sie verschwindet für alle, auch offene Einladungen in die Gruppe. Die Personen bleiben Mitglieder des Vereins.",
      "Das lässt sich hier nicht rückgängig machen.",
    ),
  };
};

const declineFacts: FactsReader = async (input, context, client) => {
  const group = await groupWithOwnRole(client, context, input);
  if (group.my_status !== "pending") throw noInvitation(context);
  return {
    state: stateOf([group.name ?? null, "pending"]),
    // The club's list shows an own request like an invitation: the sentence has to hold for both.
    summary: sentences(
      `Lehnt deine Einladung in die Gruppe ${quoted(group.name)} ab. Hast du selbst um Aufnahme gebeten, ziehst du damit deine Anfrage zurück.`,
      "Du trittst nicht bei; dazukommen kannst du später nur über die Leitung der Gruppe.",
    ),
  };
};
const noInvitation = (context: RequestContext) =>
  refusal(context, "CONFLICT", "group_invitation_missing", "Für diese Gruppe liegt keine offene Einladung vor.");

const leaveFacts: FactsReader = async (input, context, client) => {
  const group = await groupWithOwnRole(client, context, input);
  if (group.my_is_owner === true) throw ownerStays(context);
  if (group.my_status !== "accepted") throw refusal(context, "CONFLICT", "group_not_joined", "Du bist in dieser Gruppe kein Mitglied.");
  return {
    state: stateOf([group.name ?? null, "accepted", group.my_is_admin === true]),
    summary: sentences(
      `Du verlässt die Gruppe ${quoted(group.name)}.`,
      group.my_is_admin === true && "Damit gibst du auch die Verwaltung der Gruppe ab.",
      "Wieder dazukommen kannst du nur über die Leitung der Gruppe.",
    ),
  };
};

const removeFacts: FactsReader = async (input, context, client) => {
  const group = await ownGroup(client, context, input);
  assertGroup(context, group);
  const memberId = string(input, "member_id");
  const [rows, member] = await Promise.all([membersOf(client, context, input), clubMember(client, context, string(input, "club_id"), memberId)]);
  const row = rowOf(rows, memberId);
  if (!row) throw memberUnknown(context);
  if (row.is_owner === true) throw ownerStays(context);
  return {
    state: stateOf([group.name ?? null, row.status ?? null, row.is_admin === true]),
    summary: isAccepted(row)
      ? sentences(
        `Entfernt ${personName(member)} aus der Gruppe ${quoted(group.name)}${row.is_admin === true ? "; damit endet auch die Verwaltung der Gruppe durch diese Person" : ""}.`,
        "Die Person bleibt Mitglied des Vereins und wird nicht benachrichtigt. Wieder dazukommen kann sie nur über die Leitung der Gruppe.",
      )
      : `${text(row.invited_by) === null ? "Lehnt die Anfrage" : "Zieht die offene Einladung"} ${ofPerson(member)} zur Gruppe ${quoted(group.name)} ${text(row.invited_by) === null ? "ab" : "zurück"}. Die Person wird nicht benachrichtigt.`,
  };
};

interface AddFacts extends Facts { newIds: string[]; listedIds: string[] }
const addFacts: FactsReader<AddFacts> = async (input, context, client) => {
  const clubId = string(input, "club_id");
  const list = await ownGroup(client, context, input);
  assertList(context, list);
  const rows = await membersOf(client, context, input);
  const asked = (record(input).member_ids as string[]).map((id) => id.toLowerCase());
  const listedIds = asked.filter((id) => rowOf(rows, id) !== undefined);
  const newIds = asked.filter((id) => !listedIds.includes(id));
  if (newIds.length === 0) throw refusal(context, "CONFLICT", "distribution_already_listed", "Alle genannten Mitglieder stehen schon im Verteiler.");
  // Every person is read in the club before anything is sent, a few at a time.
  const names: string[] = [];
  for (let index = 0; index < newIds.length; index += 8) {
    names.push(...(await Promise.all(newIds.slice(index, index + 8).map((id) => clubMember(client, context, clubId, id)))).map((member) => personName(member)));
  }
  return {
    newIds,
    listedIds,
    state: stateOf([list.name ?? null, newIds]),
    summary: sentences(
      `Nimmt ${amount(newIds.length, "Mitglied", "Mitglieder")} in den Verteiler ${quoted(list.name)} auf: ${listing(names)}.`,
      listedIds.length > 0 && `${amount(listedIds.length, "Mitglied steht", "Mitglieder stehen")} schon darin.`,
      "Die Personen werden nicht benachrichtigt; den Verteiler siehst nur du.",
    ),
  };
};

const unlistFacts: FactsReader = async (input, context, client) => {
  const list = await ownGroup(client, context, input);
  assertList(context, list);
  const memberId = string(input, "member_id");
  const [rows, member] = await Promise.all([membersOf(client, context, input), clubMember(client, context, string(input, "club_id"), memberId)]);
  if (!rowOf(rows, memberId)) throw memberUnknown(context);
  return {
    state: stateOf([list.name ?? null, memberId.toLowerCase()]),
    summary: `Nimmt ${personName(member)} aus dem Verteiler ${quoted(list.name)}. Die Person bleibt Mitglied des Vereins und wird nicht benachrichtigt.`,
  };
};

export const GROUP_CONFIRMATION_PREPARERS = Object.freeze({
  "cai.member.53.group_delete": prepared(deleteFacts, "deletes"),
  "cai.member.56.group_invite_decline": prepared(declineFacts, "deletes"),
  "cai.member.57.group_leave": prepared(leaveFacts, "deletes"),
  "cai.member.58.group_member_remove": prepared(removeFacts, "deletes"),
  "cai.member.62.distribution_add": prepared(addFacts, "creates", (found) => found.newIds.length),
  "cai.member.63.distribution_remove": prepared(unlistFacts, "deletes"),
} satisfies Partial<Record<GroupActionId, K7ConfirmationPreparer>>);

// ── Handlers ─────────────────────────────────────────────────────────────────

const gone = (input: JsonValue, memberId: string | null): JsonObject => ({ removed: true, group_id: string(input, "group_id"), member_id: memberId });

/** Admin of a group: only someone who joined it; the service lets only the owner change it. */
async function setAdmin(input: JsonValue, context: RequestContext, client: ComvenioApiClient, admin: boolean): Promise<JsonObject> {
  const group = await ownGroup(client, context, input);
  assertGroup(context, group);
  const memberId = string(input, "member_id");
  const row = rowOf(await membersOf(client, context, input), memberId);
  if (!row || !isAccepted(row)) throw memberUnknown(context);
  if (!admin && row.is_owner === true) throw ownerStays(context);
  const path = `${groupPath(input)}/${admin ? "promote" : "demote"}/${memberId}`;
  return publicMembership(item(await request(client, context, admin ? "POST" : "DELETE", "member", path), context));
}

export const GROUP_ACTION_HANDLERS = Object.freeze({
  async "cai.member.48.group_list"(input, context, client) {
    return (await clubGroups(client, context, string(input, "club_id"))).map((group) => ({
      ...publicGroup(group),
      my_status: group.my_status === "accepted" ? "member" : group.my_status === "pending" ? "pending" : null,
      my_is_owner: group.my_is_owner === true,
      my_is_admin: group.my_is_admin === true,
    }));
  },
  async "cai.member.49.group_show"(input, context, client) {
    return publicGroup(await ownGroup(client, context, input));
  },
  async "cai.member.50.group_members"(input, context, client) {
    await ownGroup(client, context, input);
    return page((await membersOf(client, context, input)).map(publicMembership), input);
  },
  async "cai.member.51.group_create"(input, context, client) {
    return publicGroup(item(await request(client, context, "POST", "member", `${GROUPS}/`, {
      body: { ...nested(input, "group"), club_id: string(input, "club_id") },
    }), context));
  },
  async "cai.member.52.group_update"(input, context, client) {
    await ownGroup(client, context, input);
    return publicGroup(item(await request(client, context, "PATCH", "member", groupPath(input), { body: nested(input, "changes") }), context));
  },
  async "cai.member.53.group_delete"(input, context, client, bound) {
    await confirmed(deleteFacts, input, context, client, bound);
    await request(client, context, "DELETE", "member", groupPath(input));
    return { deleted: true, id: string(input, "group_id") };
  },
  async "cai.member.54.group_invite"(input, context, client) {
    const group = await ownGroup(client, context, input);
    assertGroup(context, group);
    const memberId = string(input, "member_id");
    const [rows] = await Promise.all([membersOf(client, context, input), clubMember(client, context, string(input, "club_id"), memberId)]);
    // Someone who asked to join is admitted by the invitation. Every other entry the service answers unchanged, which
    // would read like a new invitation.
    const row = rowOf(rows, memberId);
    if (row && publicMembership(row).status !== "requested") {
      throw refusal(context, "CONFLICT", "group_already_listed", "Das Mitglied gehört schon zur Gruppe oder ist schon eingeladen.");
    }
    return publicMembership(item(await request(client, context, "POST", "member", `${groupPath(input)}/invite/${memberId}`), context));
  },
  async "cai.member.55.group_invite_accept"(input, context, client) {
    const group = await groupWithOwnRole(client, context, input);
    if (group.my_status !== "pending") throw noInvitation(context);
    try {
      return publicMembership(item(await request(client, context, "POST", "member", `${groupPath(input)}/accept-invite`), context));
    } catch (error) {
      // The entry is open and the club could be read: the service refuses only an own request, which the leadership decides.
      if (!isConnectorError(error) || error.code !== "PERMISSION_DENIED") throw error;
      throw refusal(context, "CONFLICT", "group_request_open", "Über die eigene Anfrage entscheidet die Leitung der Gruppe.");
    }
  },
  async "cai.member.56.group_invite_decline"(input, context, client, bound) {
    await confirmed(declineFacts, input, context, client, bound);
    await request(client, context, "POST", "member", `${groupPath(input)}/decline-invite`);
    return gone(input, null);
  },
  async "cai.member.57.group_leave"(input, context, client, bound) {
    await confirmed(leaveFacts, input, context, client, bound);
    await request(client, context, "DELETE", "member", `${groupPath(input)}/leave`);
    return gone(input, null);
  },
  async "cai.member.58.group_member_remove"(input, context, client, bound) {
    await confirmed(removeFacts, input, context, client, bound);
    const memberId = string(input, "member_id");
    await request(client, context, "DELETE", "member", `${groupPath(input)}/member/${memberId}`);
    return gone(input, memberId);
  },
  async "cai.member.59.group_admin_grant"(input, context, client) {
    return setAdmin(input, context, client, true);
  },
  async "cai.member.60.group_admin_revoke"(input, context, client) {
    return setAdmin(input, context, client, false);
  },

  async "cai.member.61.distribution_list"(input, context, client) {
    return (await ownLists(client, context, string(input, "club_id"))).map(publicGroup);
  },
  async "cai.member.62.distribution_add"(input, context, client, bound) {
    const { newIds, listedIds } = await confirmed(addFacts, input, context, client, bound);
    const rows = items(await request(client, context, "POST", "member", `${groupPath(input)}/distribution-members`, { body: { member_ids: newIds } }), context);
    const added = newIds.filter((id) => rowOf(rows, id) !== undefined);
    const missing = newIds.filter((id) => !added.includes(id));
    return {
      complete: missing.length === 0, requested_count: newIds.length, added_count: added.length, added_ids: added, missing_ids: missing,
      already_listed_ids: listedIds,
    };
  },
  async "cai.member.63.distribution_remove"(input, context, client, bound) {
    await confirmed(unlistFacts, input, context, client, bound);
    const memberId = string(input, "member_id");
    await request(client, context, "DELETE", "member", `${groupPath(input)}/distribution-member/${memberId}`);
    return gone(input, memberId);
  },
} satisfies Record<GroupActionId, K7ActionHandler>);
