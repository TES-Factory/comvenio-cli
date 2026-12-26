import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";

import { record, string, type JsonObject } from "./adapter.ts";
import {
  amount,
  clubMember,
  confirmed,
  germanDay,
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

interface Row { sent: JsonObject; result: Result; answer: JsonObject; duplicates: JsonObject[]; changes: string[]; person: number }

const LABELS: Readonly<Record<string, string>> = Object.freeze({
  email: "E-Mail-Adresse", birthdate: "Geburtsdatum", address: "Anschrift", postal_code: "Postleitzahl",
  city: "Ort", state: "Bundesland", country: "Land", phone_number: "Telefonnummer",
});
const OWN_WORDS: ReadonlySet<string> = new Set(["first_name", "last_name", "membership_period"]);

const numberOf = (row: Row): number => Number(row.sent.row_index);
const NAME_CHARS = 28;
const short = (name: string): string => (name.length > NAME_CHARS ? `${name.slice(0, NAME_CHARS - 1).trim()}…` : name);
/** What a cell says; a blank one says nothing. */
const cellOf = (row: Row, field: string): string | null => text(row.sent[field])?.trim() || null;
const hasName = (row: Row): boolean => cellOf(row, "first_name") !== null && cellOf(row, "last_name") !== null;
const tagged = (name: string, ...tags: (string | false)[]): string => {
  const said = tags.filter((tag) => tag !== false);
  return said.length > 0 ? `${name} (${said.join(", ")})` : name;
};
/** „Zeile 4 (Nora Neu)“: the number is that of the caller's list. */
const placeOf = (row: Row): string => tagged(`Zeile ${numberOf(row)}`, hasName(row) && short(personName(row.sent)));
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
      person: typeof entry.person_row === "number" ? entry.person_row : Number(sent[number]!.row_index),
    };
  });
}

const reportOf = (row: Row): JsonObject => ({
  row_index: numberOf(row),
  person_row: row.person,
  member_id: text(row.answer.member_id),
  changes: row.changes,
  departments_added: typeof row.answer.departments_added === "number" ? row.answer.departments_added : 0,
  reason: text(row.answer.error_message),
  notice: text(row.answer.notice),
});

// decided: the preview refuses what the import would refuse, since these are the rows that are sent.
const bodyOf = (input: JsonValue, preview: boolean): JsonObject => ({ club_id: string(input, "club_id"), rows: record(input).rows!, preview, ...(preview ? { decided: true } : {}) });

async function checked(client: ComvenioApiClient, context: RequestContext, input: JsonValue): Promise<Row[]> {
  const rows = rowsOf(await client.request<JsonValue>({
    method: "POST", service: "member", path: "/members/import/bulk", context, body: bodyOf(input, true), timeout_ms: CHECK_TIMEOUT_MS, writes_nothing: true, redirect: "manual",
  }), input, context);
  // A service before contract v1.1 names no person and does not say what an assigned row overwrites: its preview would promise too little.
  if (rows.some((row) => typeof row.answer.person_row !== "number")) throw unreadable(context);
  return rows;
}

/** The names members have today, a few reads at a time; whoever may not be read is left out. */
async function namesToday(client: ComvenioApiClient, context: RequestContext, clubId: string, rows: Row[]): Promise<Map<string, JsonObject>> {
  const ids = [...new Set(rows.map((row) => String(row.answer.member_id)))];
  const names = new Map<string, JsonObject>();
  for (let start = 0; start < ids.length; start += 10) {
    await Promise.all(ids.slice(start, start + 10).map(async (id) => {
      const member = await clubMember(client, context, clubId, id);
      if (personName(member, "") !== "") names.set(id, { first_name: member!.first_name ?? null, last_name: member!.last_name ?? null });
    }));
  }
  return names;
}

// ── Whom the preview names ───────────────────────────────────────────────────
// Several rows can speak of one person, and two persons can have one name: the service says which rows belong together.

interface Person { rows: Row[]; name: string; tag: string | false }

const renames = (row: Row): boolean => row.changes.includes("first_name") || row.changes.includes("last_name");

function peopleOf(rows: Row[], today: Map<string, JsonObject>): Person[] {
  const groups = new Map<number, Row[]>();
  for (const row of rows) groups.set(row.person, [...(groups.get(row.person) ?? []), row]);
  return [...groups.values()].map((own) => {
    const known = today.get(String(own[0]!.answer.member_id));
    const row = own.find(hasName);
    return { rows: own, name: known ? short(personName(known)) : row && !own.some(renames) ? short(personName(row.sent)) : `Zeile ${numberOf(own[0]!)}`, tag: false };
  });
}

/** Two people the reader could not tell apart get the number of their row. */
function toldApart(people: Person[]): void {
  const often = new Map<string, number>();
  for (const { name } of people) often.set(name, (often.get(name) ?? 0) + 1);
  for (const person of people) if (often.get(person.name)! > 1) person.tag = `Zeile ${numberOf(person.rows[0]!)}`;
}

/** „bis 30.11.2026“, „ab 01.01.2010“ or both, as the list says it. */
function timesOf(row: Row): string {
  const [from, to] = [cellOf(row, "joined_at"), cellOf(row, "left_at")];
  return from && to ? `${germanDay(from)} bis ${germanDay(to)}` : to ? `bis ${germanDay(to)}` : `ab ${germanDay(from)}`;
}

const MOST_NAMED = 3;
const severalOf = (values: string[]): string => values.slice(0, MOST_NAMED).join(" und ") + (values.length > MOST_NAMED ? " und weitere" : "");
/** The times of a person word for word. Which of them count is a rule of the service, so none is picked here. */
function timesInList(rows: Row[]): string {
  const dated = rows.filter((row) => cellOf(row, "joined_at") !== null || cellOf(row, "left_at") !== null);
  if (dated.length === 0) return "";
  const times = [...new Set(dated.map(timesOf))];
  const lastEnd = dated.map((row) => cellOf(row, "left_at")).filter((day) => day !== null).sort().at(-1);
  const said = severalOf(times) + (times.length > MOST_NAMED && lastEnd ? ` (spätester Austritt ${germanDay(lastEnd)})` : "");
  return dated.length === 1 ? said : `laut ${dated.length} Zeilen ${said}`;
}
function membershipOf(person: Person): string {
  const times = timesInList(person.rows);
  if (times === "") return "eine Mitgliedschaft beginnt (die Liste nennt keinen Tag)";
  return `Mitgliedschaft ${times.startsWith("laut") ? "" : "laut Liste "}${times}`;
}

/** What changes with a member beside the name; the membership is said first. */
function changesOf(person: Person): string[] {
  const fields = new Set(person.rows.flatMap((row) => row.changes.filter((field) => !OWN_WORDS.has(field))).map((field) => LABELS[field] ?? "weitere Angaben"));
  const said = [
    ...(person.rows.some((row) => row.changes.includes("membership_period")) ? [membershipOf(person)] : []),
    ...(person.rows.some((row) => Number(row.answer.departments_added ?? 0) > 0) ? ["weitere Abteilungen"] : []),
    ...fields,
  ];
  return said.length > 5 ? [...said.slice(0, 4), `${said.length - 4} weitere Angaben`] : said;
}

const END = "Im Ganzen zurücknehmen lässt sich ein Import nicht.";
/** As many names as fit into one preview: the lists get shorter until its last sentence is whole. */
function fitted(build: (names: (entries: readonly string[], by?: string) => string) => string): string {
  let summary = "";
  for (const chars of [700, 450, 300, 200, 140, 100, 70, 45, 0]) {
    summary = build((entries, by) => listing(entries, chars, { most: 40, by }));
    if (summary.endsWith(END)) break;
  }
  return summary;
}

interface ImportFacts extends Facts { stored: number }

const importFacts: FactsReader<ImportFacts> = async (input, context, client) => {
  const rows = await checked(client, context, input);
  const [duplicates, refused] = [only(rows, "duplicate"), only(rows, "refused")];
  const stored = rows.length - duplicates.length - refused.length;
  if (stored === 0) throw refusal(context, "CONFLICT", "import_nothing_to_store", "Keine Zeile der Liste lässt sich importieren.");

  // The wrong member behind a row is the costly mistake: whoever the row renames, or does not name, is read and named as today.
  const today = await namesToday(client, context, string(input, "club_id"), only(rows, "assigned").filter((row) => renames(row) || !hasName(row)));
  const [fresh, assigned] = [peopleOf(only(rows, "new"), today), peopleOf(only(rows, "assigned"), today)];
  toldApart([...fresh, ...assigned]);
  const label = (person: Person, ...tags: (string | false)[]): string => tagged(person.name, person.tag, ...tags);
  const [renamed, unclear]: [string[], string[]] = [[], []];
  for (const person of assigned.filter((one) => one.rows.some(renames))) {
    const known = today.get(String(person.rows[0]!.answer.member_id));
    const names = [...new Set(person.rows.filter((row) => cellOf(row, "first_name") !== null || cellOf(row, "last_name") !== null)
      .map((row) => short(personName({ first_name: cellOf(row, "first_name") ?? known?.first_name ?? null, last_name: cellOf(row, "last_name") ?? known?.last_name ?? null }))))];
    // Which of several names stays is a rule of the service; if today's is one of them, there may be no new one at all.
    if (names.length === 1) renamed.push(label(person, `neu: ${names[0]!}`));
    else if (known && names.includes(short(personName(known)))) unclear.push(label(person, severalOf(names)));
    else renamed.push(label(person, `die Liste nennt ${severalOf(names)}`));
  }
  const changed = assigned.filter((person) => changesOf(person).length > 0);
  const untouched = assigned.filter((person) => changesOf(person).length === 0 && !person.rows.some(renames));
  const forced = fresh.filter((person) => person.rows.some((row) => row.sent.force_new === true));
  /** Somebody new of whom the list names an end and no membership that still runs. */
  const over = (person: Person): string | false => {
    const ended = person.rows.filter((row) => cellOf(row, "left_at") !== null);
    if (ended.length === 0 || person.rows.some((row) => cellOf(row, "joined_at") !== null && cellOf(row, "left_at") === null)) return false;
    return ended.length === 1 ? `bis ${germanDay(cellOf(ended[0]!, "left_at")!)}` : timesInList(person.rows);
  };
  const hints = rows.filter((row) => (row.result === "new" || row.result === "assigned") && text(row.answer.notice) !== null);
  const persons = fresh.length + assigned.length;
  return {
    stored,
    state: stateOf(rows.map((row) => [
      row.result, row.person, ...["member_id", "error_message", "notice", "departments_added"].map((key) => row.answer[key] ?? null), row.changes,
      row.duplicates.map((one) => String(one.existing_member_id)).sort(), today.get(String(row.answer.member_id)) ?? null,
    ])),
    summary: fitted((names) => sentences(
      `Importiert ${amount(stored, "Zeile", "Zeilen")}${persons === stored ? "" : ` zu ${amount(persons, "Person", "Personen")}`} in die Mitgliederliste.`,
      fresh.length > 0 && `Neu dazu: ${names(fresh.map((person) => label(person, over(person))))}.`,
      forced.length > 0 && `Davon ohne Abgleich mit vorhandenen Mitgliedern: ${names(forced.map((person) => label(person)))}.`,
      renamed.length > 0 && `Der Name ändert sich bei ${names(renamed)}.`,
      unclear.length > 0 && `Verschiedene Namen nennt die Liste für ${names(unclear)}.`,
      changed.length > 0 && `Bei vorhandenen Mitgliedern ändert sich: ${names(changed.map((person) => `${label(person)}: ${changesOf(person).join(", ")}`), "; ")}.`,
      untouched.length > 0 && `Nichts ändert sich bei ${names(untouched.map((person) => label(person)))}.`,
      duplicates.length > 0 && `Weg bleibt, bis geklärt ist, wer gemeint ist: ${names(duplicates.map(placeOf))}.`,
      refused.length > 0 && `Abgelehnt ${refused.length === 1 ? "wird" : "werden"} ${names(refused.map(placeOf))}.`,
      hints.length > 0 && `Hinweise zu ${amount(hints.length, "Zeile", "Zeilen")} zeigt cai.member.77.import_check.`,
      END,
    )),
  };
};

export const MEMBER_IMPORT_CONFIRMATION_PREPARERS = Object.freeze({
  "cai.member.06.import": prepared(importFacts, "imports", (found) => found.stored),
} satisfies Partial<Record<MemberImportActionId, K7ConfirmationPreparer>>);

const NEXT_STEP = [
  "Gespeichert ist noch nichts.",
  "Zeilen mit „duplicate“ mit der Person klären, die importiert: Ist es ein vorhandenes Mitglied, dessen Kennung als merge_member_id setzen (die Angaben der Zeile überschreiben dann seine); ist es jemand anderes, force_new setzen.",
  "Ist possible_members leer, nennt notice, wen die Liste schon nennt: Ist es dieselbe Person, beiden Zeilen denselben Wert in person geben, sonst zwei verschiedene.",
  "Zeilen mit „refused“ berichtigen. Dann noch einmal prüfen und dieselben Zeilen an cai.member.06.import geben.",
  "Kommt dessen Antwort nicht an, die Liste erst ohne force_new noch einmal prüfen: Wer schon eingetragen ist, käme mit force_new doppelt in die Liste.",
].join(" ");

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
      new_members: new Set(only(rows, "new").map((row) => row.person)).size,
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
