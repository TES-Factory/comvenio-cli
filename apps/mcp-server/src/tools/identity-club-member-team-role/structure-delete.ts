import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";

import { ownClubObject, record, request, string, type JsonObject } from "./adapter.ts";
import { termStatus } from "./assignments.ts";
import {
  amount, confirmed, germanDay, ifReadable, items, listing, named, personName, prepared, quoted, refusal, sentences, shown, stateOf, text, today,
  type Facts, type FactsReader, type ServiceReason,
} from "./member-common.ts";
import type { K7ActionHandler, K7ConfirmationPreparer, StructureDeleteActionId } from "./types.ts";

// Deleting a position or an organ (contract club-position-delete v1.1): the club-service has the
// member-service end the terms first. The preview names whom that concerns; the confirmation
// deletes only what the preview named.

const LAST_ADMIN: ServiceReason = ["CONFLICT", "position_last_club_admin", "Der Verein braucht mindestens eine Person mit Konto und Administrationsrolle."];
/** Refusals the club-service sends before a term has ended or anything is deleted. */
const SERVICE_REASONS: Readonly<Record<string, ServiceReason>> = Object.freeze({
  LAST_CLUB_ADMIN: LAST_ADMIN,
  CLUB_ADMINS_BUSY: ["CONFLICT", "position_admins_busy", "Die Administration des Vereins wird gerade an anderer Stelle geändert."],
  CONTENT_RESPONSIBLE: ["CONFLICT", "structure_in_imprint", "Das Impressum nennt das als inhaltlich verantwortlich."],
});
/** Terms can have ended when the club-service answers this, so it is never told as „nothing was changed“. */
const CHANGED_MEANWHILE = "STRUCTURE_CHANGED";

interface DeleteFacts extends Facts { terms: number | null }

/** Who holds an office at these positions, the seat („Mitglied“) only where it is all somebody has; null when it may not be read. */
async function holders(client: ComvenioApiClient, context: RequestContext, clubId: string, positions: JsonObject[]) {
  const day = today(context);
  const byId = new Map(positions.map((position) => [position.id, position]));
  const all = await ifReadable(request(client, context, "GET", "member", `/member-position-assignments/by-club/${clubId}`, { query: { include_inactive: "true" } }));
  if (all === null) return null;
  const terms = items(all, context).filter((term) => byId.has(term.position_id) && termStatus(term, day) !== "ended");
  const known = terms.length === 0 ? null : await ifReadable(request(client, context, "GET", "member", `/members/by_club/${clubId}`));
  const members = new Map((known === null ? [] : items(known, context)).map((member) => [member.id, member]));
  const people = [...new Set(terms.map((term) => term.member_id))].map((id) => {
    const own = terms.filter((term) => term.member_id === id);
    const offices = own.filter((term) => byId.get(term.position_id)?.is_default !== true);
    const labels = (offices.length > 0 ? offices : own).map((term) =>
      `${shown(byId.get(term.position_id)?.name, "ohne Namen")}${termStatus(term, day) === "planned" ? `, ab ${germanDay(term.start_date)}` : ""}`);
    return `${personName(members.get(id) ?? null)} (${labels.join("; ")})`;
  }).sort((a, b) => a.localeCompare(b, "de"));
  return { terms, people };
}

const ending = (found: Awaited<ReturnType<typeof holders>>, one: boolean): string | false =>
  found === null ? (one ? "Hat jemand dieses Amt, endet es damit." : "Hat jemand ein Amt darin, endet es damit.")
    : found.people.length === 0 ? (one ? "Niemand hat diese Position." : "Niemand hat darin ein Amt.")
      : `Damit ${found.people.length === 1 ? "endet das Amt von" : `enden die Ämter von ${found.people.length} Personen:`} ${listing(found.people, 450)}. Rechte, die nur daraus kommen, enden sofort.`;

const termState = (found: Awaited<ReturnType<typeof holders>>): JsonValue =>
  found?.terms.map((term) => [term.id ?? null, term.start_date ?? null, term.end_date ?? null].map(String).join("|")).sort() ?? null;

const defaultStays = (context: RequestContext): Error =>
  refusal(context, "VALIDATION_FAILED", "structure_default_stays", "Was von selbst angelegt wurde, lässt sich nicht löschen.");

const positionFacts: FactsReader<DeleteFacts> = async (input, context, client) => {
  const clubId = string(input, "club_id");
  const position = await ownClubObject(client, context, "club", `/positions/${string(input, "position_id")}`, clubId);
  if (position.is_default === true) throw defaultStays(context);
  const found = await holders(client, context, clubId, [position]);
  return {
    terms: found?.terms.length ?? null,
    state: stateOf([position.name ?? null, position.group_id ?? null, termState(found)]),
    summary: sentences(
      `Löscht die Position ${quoted(position.name)} aus dem Organigramm des Vereins; sie erscheint dort nicht mehr.`,
      ending(found, true),
      "Die Amtszeiten bleiben im Verlauf. Das lässt sich hier nicht rückgängig machen.",
    ),
  };
};

const groupFacts: FactsReader<DeleteFacts> = async (input, context, client) => {
  const clubId = string(input, "club_id");
  const group = await ownClubObject(client, context, "club", `/groups/${string(input, "group_id")}`, clubId);
  if (group.is_default === true) throw defaultStays(context);
  const [groups, all] = await Promise.all([`/groups/by_club/${clubId}`, `/positions/by_club/${clubId}`].map(async (path) =>
    items(await request(client, context, "GET", "club", path), context))) as [JsonObject[], JsonObject[]];
  const inside = new Set<JsonValue | undefined>([group.id]);
  for (let before = 0; before !== inside.size;) {
    before = inside.size;
    for (const entry of groups) if (inside.has(entry.parent_group_id)) inside.add(entry.id);
  }
  const below = groups.filter((entry) => entry.id !== group.id && inside.has(entry.id));
  const positions = all.filter((position) => inside.has(position.group_id));
  const found = await holders(client, context, clubId, positions);
  return {
    terms: found?.terms.length ?? null,
    state: stateOf([group.name ?? null, below.map((entry) => String(entry.id)).sort(), positions.map((entry) => String(entry.id)).sort(), termState(found)]),
    summary: sentences(
      `Löscht das Organ ${quoted(group.name)} mit ${amount(positions.length, "Position", "Positionen")}${below.length === 0 ? "" : ` und ${amount(below.length, "Untergruppe", "Untergruppen")} (${listing(below.map((entry) => shown(entry.name, "ohne Namen")), 150)})`} aus dem Organigramm des Vereins.`,
      ending(found, false),
      "Die Amtszeiten bleiben im Verlauf. Das lässt sich hier nicht rückgängig machen.",
    ),
  };
};

export const STRUCTURE_DELETE_PREPARERS = Object.freeze({
  "cai.club.35.position_delete": prepared(positionFacts, "deletes"),
  "cai.club.48.group_delete": prepared(groupFacts, "deletes"),
} satisfies Record<StructureDeleteActionId, K7ConfirmationPreparer>);

async function remove(client: ComvenioApiClient, context: RequestContext, path: string, id: string): Promise<JsonValue> {
  try {
    await named(context, SERVICE_REASONS, request(client, context, "DELETE", "club", path));
  } catch (error) {
    if (!isConnectorError(error) || !(error.detail ?? "").startsWith(CHANGED_MEANWHILE)) throw error;
    throw createConnectorError({
      code: "CONFLICT", message: "Während des Löschens ist etwas dazugekommen oder verschoben worden; gelöscht wurde nichts.", detail: "structure_changed",
      request_id: context.request_id, retryable: false,
    });
  }
  return { deleted: true, id };
}

export const STRUCTURE_DELETE_HANDLERS = Object.freeze({
  async "cai.club.35.position_delete"(input, context, client, bound) {
    await confirmed(positionFacts, input, context, client, bound);
    const id = string(record(input), "position_id");
    return remove(client, context, `/positions/${id}`, id);
  },
  async "cai.club.48.group_delete"(input, context, client, bound) {
    await confirmed(groupFacts, input, context, client, bound);
    const id = string(record(input), "group_id");
    return remove(client, context, `/groups/${id}`, id);
  },
} satisfies Record<StructureDeleteActionId, K7ActionHandler>);
