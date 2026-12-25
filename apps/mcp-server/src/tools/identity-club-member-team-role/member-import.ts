import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";

import { record, string, type JsonObject } from "./adapter.ts";
import {
  amount,
  clubMember,
  confirmed,
  item,
  items,
  listing,
  personName,
  prepared,
  refusal,
  sentences,
  stateOf,
  text,
  unreadable,
  type Facts,
  type FactsReader,
} from "./member-common.ts";
import type { K7ActionHandler, K7ConfirmationPreparer, MemberImportActionId } from "./types.ts";

// Import of a member list (member-service, contract member-import v1.1). Which rows are one person, what happens to a
// membership and what a row overwrites is decided by the service alone: its preview says it, and the confirmation
// repeats what the preview said. Marking everybody who is not in the list as left (reconcile_absent_members) stays out:
// the preview of the service names nobody, so there would be nothing to confirm.

/** A new member costs the service several calls to its neighbours; a hundred rows take well under two minutes. */
const IMPORT_TIMEOUT_MS = 120_000;
const CHECK_TIMEOUT_MS = 60_000;

type Result = "new" | "assigned" | "duplicate" | "refused";
const RESULTS: Readonly<Record<string, Result>> = Object.freeze({ imported: "new", merged: "assigned", duplicate_found: "duplicate", skipped: "refused", error: "refused" });

interface Row { sent: JsonObject; result: Result; answer: JsonObject; duplicates: JsonObject[]; changes: string[] }

const LABELS: Readonly<Record<string, string>> = Object.freeze({
  first_name: "Vorname", last_name: "Nachname", email: "E-Mail-Adresse", birthdate: "Geburtsdatum", address: "Anschrift", postal_code: "Postleitzahl",
  city: "Ort", state: "Bundesland", country: "Land", phone_number: "Telefonnummer", membership_period: "Mitgliedschaft",
});

const numberOf = (row: Row): number => Number(row.sent.row_index);
const NAME_CHARS = 32;
const short = (name: string): string => (name.length > NAME_CHARS ? `${name.slice(0, NAME_CHARS - 1).trim()}…` : name);
const hasName = (row: Row): boolean => [row.sent.first_name, row.sent.last_name].every((part) => typeof part === "string" && part !== "");
/** „Zeile 4 (Nora Neu)“: the number is that of the caller's list. */
const placeOf = (row: Row): string => `Zeile ${numberOf(row)}${hasName(row) ? ` (${short(personName(row.sent))})` : ""}`;
const only = (rows: Row[], result: Result): Row[] => rows.filter((row) => row.result === result);

/** The answer has to speak of exactly the rows that were sent, in their order; anything else is no answer to this list. */
function rowsOf(answer: JsonValue, input: JsonValue, context: RequestContext): Row[] {
  const sent = items(record(input).rows, context);
  const results = items(item(answer, context).results, context);
  if (results.length !== sent.length) throw unreadable(context);
  return results.map((entry, number) => {
    const result = RESULTS[text(entry.status) ?? ""];
    if (result === undefined || entry.row_index !== sent[number]!.row_index) throw unreadable(context);
    return {
      sent: sent[number]!, result, answer: entry,
      duplicates: entry.duplicates === undefined ? [] : items(entry.duplicates, context),
      changes: Array.isArray(entry.fields_updated) ? entry.fields_updated.filter((field): field is string => typeof field === "string") : [],
    };
  });
}

const reportOf = (row: Row): JsonObject => ({
  row_index: numberOf(row),
  member_id: text(row.answer.member_id),
  changes: row.changes,
  departments_added: typeof row.answer.departments_added === "number" ? row.answer.departments_added : 0,
  reason: text(row.answer.error_message),
  notice: text(row.answer.notice),
});

const bodyOf = (input: JsonValue, preview: boolean): JsonObject => ({ club_id: string(input, "club_id"), rows: record(input).rows!, preview });

async function checked(client: ComvenioApiClient, context: RequestContext, input: JsonValue): Promise<Row[]> {
  return rowsOf(await client.request<JsonValue>({
    method: "POST", service: "member", path: "/members/import/bulk", context, body: bodyOf(input, true), timeout_ms: CHECK_TIMEOUT_MS, writes_nothing: true, redirect: "manual",
  }), input, context);
}

/** The names members have today, a few reads at a time; whoever may not be read is left out. */
async function namesToday(client: ComvenioApiClient, context: RequestContext, clubId: string, rows: Row[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((row) => String(row.answer.member_id)))];
  const names = new Map<string, string>();
  for (let start = 0; start < ids.length; start += 10) {
    await Promise.all(ids.slice(start, start + 10).map(async (id) => {
      const name = personName(await clubMember(client, context, clubId, id), "");
      if (name !== "") names.set(id, short(name));
    }));
  }
  return names;
}

interface ImportFacts extends Facts { stored: number }

const importFacts: FactsReader<ImportFacts> = async (input, context, client) => {
  const rows = await checked(client, context, input);
  const [fresh, assigned, duplicates, refused] = (["new", "assigned", "duplicate", "refused"] as const).map((result) => only(rows, result)) as [Row[], Row[], Row[], Row[]];
  const stored = fresh.length + assigned.length;
  if (stored === 0) throw refusal(context, "CONFLICT", "import_nothing_to_store", "Keine Zeile der Liste lässt sich importieren.");

  // The wrong member behind a row is the costly mistake: whoever the row renames, or does not name, is read and named as today.
  const renamed = assigned.filter((row) => row.changes.some((field) => field === "first_name" || field === "last_name"));
  const today = await namesToday(client, context, string(input, "club_id"), assigned.filter((row) => renamed.includes(row) || !hasName(row)));
  const nameOf = (row: Row): string => (hasName(row) ? short(personName(row.sent)) : today.get(String(row.answer.member_id)) ?? `Zeile ${numberOf(row)}`);
  const renames = [...new Set(renamed.map((row) => `${today.get(String(row.answer.member_id)) ?? `Zeile ${numberOf(row)}`} (neu: ${short(personName(row.sent))})`))];
  const overwritten = assigned.flatMap((row) => {
    const labels = [...new Set(row.changes.filter((field) => field !== "first_name" && field !== "last_name").map((field) => LABELS[field] ?? "weitere Angaben"))];
    if (labels.length === 0) return [];
    return [`${nameOf(row)}: ${labels.slice(0, 4).join(", ")}${labels.length > 4 ? ` und ${labels.length - 4} weitere` : ""}`];
  });
  // A member whose membership does not change has left already, or stays.
  const leaving = [...fresh, ...assigned.filter((row) => row.changes.includes("membership_period"))].filter((row) => text(row.sent.left_at) !== null);
  const hints = [...fresh, ...assigned].filter((row) => text(row.answer.notice) !== null);
  const people = (list: Row[]): string => listing([...new Set(list.map(nameOf))], 70);
  return {
    stored,
    state: stateOf(rows.map((row) => [
      row.result, ...["member_id", "error_message", "notice", "departments_added"].map((key) => row.answer[key] ?? null), row.changes,
      row.duplicates.map((one) => String(one.existing_member_id)).sort(), today.get(String(row.answer.member_id)) ?? null,
    ])),
    summary: sentences(
      `Importiert ${amount(stored, "Zeile", "Zeilen")} in die Mitgliederliste.`,
      fresh.length > 0 && `Neu dazu: ${people(fresh)}.`,
      assigned.length > 0 && `Zu vorhandenen Mitgliedern: ${people(assigned)}.`,
      renames.length > 0 && `Der Name ändert sich bei ${listing(renames, 72)}.`,
      overwritten.length > 0 && `Überschrieben wird bei ${listing(overwritten, 120)}.`,
      leaving.length > 0 && `Einen Austritt nennt die Liste bei ${people(leaving)}.`,
      duplicates.length > 0 && `Weg bleibt, wer schon Mitglied sein könnte: ${listing(duplicates.map(placeOf), 55)}.`,
      refused.length > 0 && `Abgelehnt ${refused.length === 1 ? "wird" : "werden"} ${listing(refused.map(placeOf), 55)}.`,
      hints.length > 0 && `Hinweise zu ${amount(hints.length, "Zeile", "Zeilen")} zeigt cai.member.77.import_check.`,
      "Im Ganzen zurücknehmen lässt sich ein Import nicht.",
    ),
  };
};

export const MEMBER_IMPORT_CONFIRMATION_PREPARERS = Object.freeze({
  "cai.member.06.import": prepared(importFacts, "imports", (found) => found.stored),
} satisfies Partial<Record<MemberImportActionId, K7ConfirmationPreparer>>);

const NEXT_STEP = "Gespeichert ist noch nichts. Zeilen mit „duplicate“ mit der Person klären, die importiert: Ist es ein vorhandenes Mitglied, dessen Kennung als merge_member_id setzen (die Angaben der Zeile überschreiben dann seine), ist es jemand anderes, force_new setzen. Zeilen mit „refused“ berichtigen. Dann noch einmal prüfen und dieselben Zeilen an cai.member.06.import geben.";

export const MEMBER_IMPORT_ACTION_HANDLERS = Object.freeze({
  async "cai.member.06.import"(input, context, client, bound) {
    await confirmed(importFacts, input, context, client, bound);
    const rows = rowsOf(await client.request<JsonValue>({
      method: "POST", service: "member", path: "/members/import/bulk", context, body: bodyOf(input, false), timeout_ms: IMPORT_TIMEOUT_MS,
    }), input, context);
    // A second row about somebody this list has just added is part of a new member, as the check said; nothing of anybody is overwritten.
    const added = new Set(only(rows, "new").map((row) => text(row.answer.member_id)));
    for (const row of only(rows, "assigned")) {
      if (added.has(text(row.answer.member_id))) Object.assign(row, { result: "new", changes: [], answer: { ...row.answer, departments_added: 0 } });
    }
    return {
      total_rows: rows.length,
      members_added: added.size,
      imported: only(rows, "new").length,
      assigned: only(rows, "assigned").length,
      duplicates: only(rows, "duplicate").length,
      refused: only(rows, "refused").length,
      rows: rows.map((row) => ({
        ...reportOf(row), result: row.result === "new" ? "imported" : row.result,
        possible_member_ids: row.duplicates.flatMap((one) => text(one.existing_member_id) ?? []),
      })),
    };
  },
  async "cai.member.77.import_check"(input, context, client) {
    const rows = await checked(client, context, input);
    return {
      total_rows: rows.length,
      new: only(rows, "new").length,
      assigned: only(rows, "assigned").length,
      duplicates: only(rows, "duplicate").length,
      refused: only(rows, "refused").length,
      rows: rows.map((row) => ({
        ...reportOf(row), result: row.result,
        possible_members: row.duplicates.map((one) => ({
          member_id: text(one.existing_member_id),
          first_name: text(one.existing_first_name),
          last_name: text(one.existing_last_name),
          birthdate: text(one.existing_birthdate),
          email: text(one.existing_email),
          matched_by: text(one.match_type),
        })),
      })),
      next_step: NEXT_STEP,
    };
  },
} satisfies Record<MemberImportActionId, K7ActionHandler>);
