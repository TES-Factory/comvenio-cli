import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";

import { ownClubObject, record, request, scalarFields, string, type JsonObject } from "./adapter.ts";
import {
  amount,
  confirmed,
  germanDay,
  ifReadable,
  item,
  items,
  listing,
  named,
  personName,
  prepared,
  quoted,
  refusal,
  sentences,
  stateOf,
  text,
  unreadable,
  type FactsReader,
  type ServiceReason,
} from "./member-common.ts";
import type { InsightActionId, K7ActionHandler, K7ConfirmationPreparer } from "./types.ts";

// Birthdays and statistics of the club, and the merge of a duplicate: one entry without an account
// goes into the entry of the same person with an account (member-service). The merge runs in the
// background and cannot be undone, so its preview says what moves, what is lost and what stays behind.

/** An older service stops at exactly this many birthdays and does not say when there are more. */
const BIRTHDAYS_CUT_AT = 50;

// ── Merge of a duplicate ─────────────────────────────────────────────────────

const SERVICE_REASONS: Readonly<Record<string, ServiceReason>> = Object.freeze({
  VEREINSHOHEIT_NUR_VEREINSROLLE: ["PERMISSION_DENIED", "duplicate_needs_club_role", "Der doppelte Eintrag hat Rechte über den ganzen Verein."],
  MITGLIEDSROLLEN_NICHT_LESBAR: ["CONFLICT", "duplicate_roles_unreadable", "Die Rollen des doppelten Eintrags waren nicht erreichbar."],
});

/** What the kept entry takes over where it has nothing yet; where both have a value, its own stays. */
const TAKEN_OVER: readonly (readonly [key: string, label: string])[] = [
  ["email", "E-Mail-Adresse"], ["birthdate", "Geburtsdatum"], ["address", "Anschrift"], ["postal_code", "Postleitzahl"], ["city", "Ort"],
  ["state", "Bundesland"], ["country", "Land"], ["phone_number", "Telefonnummer"], ["membership_status_id", "Mitgliedsstatus"], ["family_id", "Familie"],
];
const value = (member: JsonObject, key: string): string => (text(member[key]) ?? "").trim();
const rowsIn = (member: JsonObject, key: string, context: RequestContext): JsonObject[] => (member[key] === undefined ? [] : items(member[key], context));

function hasAccount(member: JsonObject, context: RequestContext): boolean {
  if (member.user_id === undefined) throw unreadable(context);
  return text(member.user_id) !== null;
}

/** Same name on both sides is the usual case: the joining date tells them apart. */
const entryName = (member: JsonObject, account: string): string =>
  `${personName(member)} (${account}${text(member.joined_at) === null ? "" : `, Eintritt ${germanDay(member.joined_at)}`})`;

const mergeFacts: FactsReader = async (input, context, client) => {
  const clubId = string(input, "club_id");
  const [duplicateId, keepId] = [string(input, "duplicate_member_id"), string(input, "keep_member_id")];
  const [duplicate, keep] = await Promise.all([duplicateId, keepId].map((id) =>
    ownClubObject(client, context, "member", `/members/${id}`, clubId))) as [JsonObject, JsonObject];
  if (hasAccount(duplicate, context)) {
    throw refusal(context, "CONFLICT", "duplicate_has_account", "Der Eintrag, der aufgelöst werden soll, hat ein Comvenio-Konto.");
  }
  if (!hasAccount(keep, context)) {
    throw refusal(context, "CONFLICT", "duplicate_target_without_account", "Der Eintrag, der bleiben soll, hat kein Comvenio-Konto.");
  }
  const [terms, positions, departments, honors] = await Promise.all([
    ifReadable(request(client, context, "GET", "member", `/member-position-assignments/by-member/${duplicateId}`, { query: { include_inactive: "true" } })),
    ifReadable(request(client, context, "GET", "club", `/positions/by_club/${clubId}`)),
    ifReadable(request(client, context, "GET", "club", `/departments/by_club/${clubId}`)),
    ifReadable(request(client, context, "GET", "member", `/honors/by-member/${duplicateId}`)),
  ]);
  /** „die Abteilung „Tennis““, or only the number where the names may not be read. */
  const labels = (list: JsonValue | null, ids: string[], one: string, many: string): string => {
    if (list === null) return amount(ids.length, one, many);
    const known = new Map(items(list, context).map((entry) => [entry.id, entry.name] as const));
    return `die ${ids.length === 1 ? one : many} ${listing(ids.map((id) => quoted(known.get(id))), 100)}`;
  };
  const departmentIds = (member: JsonObject): string[] => rowsIn(member, "assignments", context).flatMap((row) => text(row.department_id) ?? []);
  const kept = departmentIds(keep);
  const newDepartments = [...new Set(departmentIds(duplicate))].filter((id) => !kept.includes(id)).sort();
  const termRows = terms === null ? [] : items(terms, context);
  const positionIds = [...new Set(termRows.flatMap((term) => text(term.position_id) ?? []))].sort();
  const periods = rowsIn(duplicate, "membership_periods", context).length;
  const honorCount = honors === null ? null : items(honors, context).length;
  const taken = TAKEN_OVER.filter(([key]) => value(keep, key) === "" && value(duplicate, key) !== "").map(([, label]) => label);
  const lost = TAKEN_OVER.filter(([key]) => value(keep, key) !== "" && value(duplicate, key) !== "" && value(keep, key) !== value(duplicate, key)).map(([, label]) => label);
  const moved = [
    taken.length > 0 && `die dort fehlenden Angaben ${taken.join(", ")}`,
    periods > 0 && amount(periods, "Mitgliedszeitraum", "Mitgliedszeiträume"),
    newDepartments.length > 0 && labels(departments, newDepartments, "Abteilung", "Abteilungen"),
    terms === null ? "Positionen" : positionIds.length > 0 && labels(positions, positionIds, "Position", "Positionen"),
    honorCount === null ? "Ehrungen" : honorCount > 0 && amount(honorCount, "Ehrung", "Ehrungen"),
    "Gruppen, Mannschaftsplätze, Tags, Rollen, Zuständigkeiten im Verein und Einträge in Veranstaltungen, Aufgaben, Sitzungen, Buchungen und Turnieren",
  ].filter((part): part is string => part !== false);
  return {
    state: stateOf([
      personName(duplicate), personName(keep), text(keep.user_id), taken, lost, newDepartments, positionIds, termRows.length, periods, honorCount,
    ]),
    summary: sentences(
      `Führt zwei Einträge zusammen: ${entryName(duplicate, "ohne Konto")} geht in ${entryName(keep, "mit Konto")} auf.`,
      `Übernommen werden ${moved.join("; ")}.`,
      lost.length > 0 && `Wo beide etwas haben, gilt der Eintrag mit Konto; verloren gehen vom anderen: ${lost.join(", ")}.`,
      // No step of the merge asks the finance-service or the marketing-service; their rows keep the old entry.
      "Nicht übernommen werden Beiträge im Finanzhub und die Zuständigkeit für Sponsoren.",
      "Der Eintrag ohne Konto wird danach gelöscht. Das lässt sich nicht rückgängig machen.",
    ),
  };
};

export const INSIGHT_CONFIRMATION_PREPARERS = Object.freeze({
  "cai.member.76.duplicate_merge": prepared(mergeFacts, "deletes"),
} satisfies Partial<Record<InsightActionId, K7ConfirmationPreparer>>);

// ── Handlers ─────────────────────────────────────────────────────────────────

export const INSIGHT_ACTION_HANDLERS = Object.freeze({
  async "cai.member.73.birthday_list"(input, context, client) {
    const { month, days_ahead: days } = record(input);
    const query: Record<string, string> = typeof month === "number" ? { month: String(month) } : typeof days === "number" ? { days_ahead: String(days) } : {};
    const rows = items(await request(client, context, "GET", "member", `/members/by_club/${string(input, "club_id")}/birthdays`, { query }), context);
    return {
      items: rows.map((row) => ({ first_name: null, last_name: null, ...scalarFields(row, ["first_name", "last_name", "birth_day", "birth_month"]) })),
      complete: rows.length !== BIRTHDAYS_CUT_AT,
    };
  },
  async "cai.member.74.member_statistics"(input, context, client) {
    const clubId = string(input, "club_id");
    const { department_id: departmentId, scope } = record(input);
    if (typeof departmentId === "string") await ownClubObject(client, context, "club", `/departments/by_dep_id/${departmentId}`, clubId);
    const query = { scope: String(scope), ...(typeof departmentId === "string" ? { department_id: departmentId } : {}) };
    return item(await request(client, context, "GET", "member", `/members/by_club/${clubId}/statistics`, { query }), context);
  },
  async "cai.member.75.duplicate_candidates"(input, context, client) {
    const body = scalarFields(record(input), ["first_name", "last_name", "email", "birthdate"]);
    const answer = item(await request(client, context, "POST", "member", `/members/by_club/${string(input, "club_id")}/match-candidates`, { body }), context);
    return items(answer.candidates, context).map((entry) => ({
      member_id: entry.member_id ?? null,
      first_name: text(entry.first_name),
      last_name: text(entry.last_name),
      email: text(entry.email),
      birthdate: text(entry.birthdate),
      confidence: text(entry.match_confidence),
      matched_by: text(entry.match_reason),
    }));
  },
  async "cai.member.76.duplicate_merge"(input, context, client, bound) {
    await confirmed(mergeFacts, input, context, client, bound);
    const [duplicateId, keepId] = [string(input, "duplicate_member_id"), string(input, "keep_member_id")];
    const answer = item(await named(context, SERVICE_REASONS, request(client, context, "POST", "member", "/members/merge", {
      body: { source_member_id: duplicateId, target_member_id: keepId, reason: "manual-unregistered-registered-merge" },
    })), context);
    return {
      status: typeof answer.job_id === "string" && answer.job_id !== "" ? "started" : "unconfirmed",
      duplicate_member_id: duplicateId,
      keep_member_id: keepId,
      next_step: "Der Auftrag läuft im Hintergrund weiter. Fertig ist er erst, wenn cai.member.02.show den doppelten Eintrag nicht mehr findet; danach den verbliebenen Eintrag prüfen. Steht er nach zehn Minuten noch da, ist das Zusammenführen gescheitert: Dieselben beiden Einträge noch einmal zusammenführen, das holt den Rest nach.",
    };
  },
} satisfies Record<InsightActionId, K7ActionHandler>);
