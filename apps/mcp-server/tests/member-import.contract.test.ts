import { describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";

import { previewImpact, writesNothing } from "../src/domain-runtime.ts";
import { K7_ACTION_HANDLERS } from "../src/tools/identity-club-member-team-role/handlers.ts";
import { K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import { IMPORT_ROWS_MAX } from "../src/tools/identity-club-member-team-role/member-import-schemas.ts";
import type { MemberImportActionId } from "../src/tools/identity-club-member-team-role/types.ts";
import {
  accepts, allCalls, bodyOf, clubId, confirm, context, denied, expectDeclared, expectDefinitions, failure, gateway, memberTools, otherClub, prepare,
  refusesField, run, uid, writes, type Answers, type Call, type Json, type Row,
} from "./support/member-actions.ts";

// The member list as rows over the connector (contract member-import v1.1, cai.member.06 and cai.member.77).
const IMPORT = "cai.member.06.import";
const CHECK = "cai.member.77.import_check";
const TABLE: Row<MemberImportActionId>[] = [
  [IMPORT, "critical_write", ["member.read.details", "admin.write"], ["manage_members"], ["POST /members/import/bulk"]],
  [CHECK, "read", ["member.read.details"], ["manage_members"], ["POST /members/import/bulk"]],
];
const [anna, max, nora] = [10, 11, 12].map(uid) as [string, string, string];
const line = (row_index: number, over: Json = {}): Json => ({ row_index, first_name: "Nora", last_name: "Neu", joined_at: "2026-01-01", ...over });
const answered = (row_index: number, status: string, over: Json = {}): Json =>
  ({ row_index, person_row: row_index, status, member_id: null, duplicates: [], departments_added: 0, fields_updated: [], error_message: null, notice: null, ...over });
const found = (id: string, over: Json = {}): Json =>
  ({ existing_member_id: id, existing_first_name: "Eva", existing_last_name: "Huber", existing_birthdate: "1970-01-05", existing_email: "eva@example.org", match_type: "name_only", ...over });
const whole = (...results: Json[]): Json => ({ total_rows: results.length, imported: 0, merged: 0, duplicates_found: 0, errors: 0, skipped: 0, marked_left: 0, results });

const ROWS = [
  line(2),
  line(3, { first_name: "Max", last_name: "Muster", phone_number: "0456", left_at: "2026-12-31", merge_member_id: max }),
  line(4, { first_name: "Eva", last_name: "Huber" }),
  line(5, { first_name: null }),
  line(6, { first_name: "Anna", last_name: "Maier", merge_member_id: anna }),
];
const PREVIEW = [
  answered(2, "imported"),
  answered(3, "merged", { member_id: max, fields_updated: ["phone_number", "membership_period"], departments_added: 1, notice: "Die Mitgliedschaft endet damit am 31.12.2026." }),
  answered(4, "duplicate_found", { duplicates: [found(uid(20)), found(uid(21), { existing_email: null, match_type: "email" })] }),
  answered(5, "error", { error_message: "Vor- und Nachname sind Pflichtfelder" }),
  answered(6, "merged", { member_id: anna, fields_updated: ["last_name"] }),
];
/** The route answers one after the other (preview shown, preview confirmed, import) and keeps the last answer. */
function service(answers: Json | Json[], over: Answers = {}): Answers {
  const list = Array.isArray(answers) ? answers : [answers];
  let turn = 0;
  return {
    "POST member /members/import/bulk": () => list[Math.min(turn++, list.length - 1)]!,
    [`GET member /members/${anna}`]: { id: anna, club_id: clubId, first_name: "Anna", last_name: "Beispiel" },
    [`GET member /members/${max}`]: { id: max, club_id: clubId, first_name: "Max", last_name: "Muster" },
    ...over,
  };
}
const checked = whole(...PREVIEW);
const imported = whole(answered(2, "imported", { member_id: nora, notice: "Die Abteilung „Kegeln“ gibt es im Verein nicht, sie bleibt weg." }), ...PREVIEW.slice(1));
const posts = (calls: Call[]) => calls.filter((call) => call.method === "POST");

describe("definitions and input", () => {
  test("a check without and an import with confirmation; every request is declared", async () => {
    expectDefinitions(TABLE);
    for (const [id] of TABLE) expectDeclared(id, await allCalls(id, { rows: ROWS }, service(checked)));
  });

  test("rows as they are read from a file: strict fields, real days, one number for each row", () => {
    const ok = (row: Json) => accepts(CHECK, { rows: [row] });
    expect(ok({ row_index: 0 })).toBe(true); // the service says what is missing, for this row only
    expect(ok(line(1, { birthdate: "2026-02-30" }))).toBe(false);
    expect(ok(line(1, { joined_at: "01.02.2026" }))).toBe(false);
    expect(ok(line(1, { email: "k. A.", phone_number: null, department_names: ["Tennis"], person: "7" }))).toBe(true);
    // An empty cell says nothing, in whatever way the caller writes it; a postal code is text.
    expect(ok(line(1, { birthdate: "", joined_at: null, left_at: "", email: "", merge_member_id: null, person: null }))).toBe(true);
    expect(ok(line(1, { birthdate: "0000-01-01" }))).toBe(false);
    expect(ok(line(1, { postal_code: 84000 }))).toBe(false);
    expect(ok(line(1, { force_new: true, merge_member_id: null }))).toBe(true);
    expect(ok(line(1, { force_new: true, merge_member_id: anna }))).toBe(false);
    expect(ok(line(1, { iban: "x" }))).toBe(false);
    expect(accepts(CHECK, { rows: [] })).toBe(false);
    expect(accepts(CHECK, { rows: [line(1), line(1)] })).toBe(false);
    const many = (count: number) => Array.from({ length: count }, (_, index) => line(index));
    expect(accepts(IMPORT, { rows: many(IMPORT_ROWS_MAX) })).toBe(true);
    expect(accepts(IMPORT, { rows: many(IMPORT_ROWS_MAX + 1) })).toBe(false);
    // Nobody is marked as left by a list that does not name them, and no file goes to the connector.
    for (const field of ["reconcile_absent_members", "present_member_ids", "preview", "import_date", "file_id"]) refusesField(IMPORT, { rows: ROWS }, field);
  });
});

describe("check", () => {
  test("each row: new, assigned, possibly there already or refused, with what it changes", async () => {
    const { calls, raw } = await run(CHECK, { rows: ROWS }, service(checked));
    expect(posts(calls).map((call) => call.body)).toEqual([{ club_id: clubId, rows: ROWS, preview: true, decided: true }]);
    const { rows, next_step: next, ...counts } = raw as Json & { rows: Json[] };
    expect(counts).toEqual({ total_rows: 5, new_members: 1, new: 1, assigned: 2, duplicates: 1, refused: 1 });
    expect(rows.map((row) => [row.row_index, row.result])).toEqual([[2, "new"], [3, "assigned"], [4, "duplicate"], [5, "refused"], [6, "assigned"]]);
    expect(rows[1]).toMatchObject({ member_id: max, changes: ["phone_number", "membership_period"], departments_added: 1, notice: "Die Mitgliedschaft endet damit am 31.12.2026." });
    expect(rows[2]!.possible_members).toEqual([
      { member_id: uid(20), first_name: "Eva", last_name: "Huber", birthdate: "1970-01-05", email: "eva@example.org", matched_by: "name_only" },
      { member_id: uid(21), first_name: "Eva", last_name: "Huber", birthdate: "1970-01-05", email: null, matched_by: "email" },
    ]);
    expect(rows[3]!.reason).toBe("Vor- und Nachname sind Pflichtfelder");
    expect(next).toContain("Gespeichert ist noch nichts.");
    expect(next).toContain("käme mit force_new doppelt in die Liste");
  });

  test("rows of one person are told apart from two people with one name", async () => {
    const rows = [line(1), line(2, { joined_at: "2026-06-01" }), line(3, { force_new: true })];
    const results = [answered(1, "imported", { person_row: 1 }), answered(2, "imported", { person_row: 1 }), answered(3, "imported", { person_row: 3 })];
    const { raw } = await run(CHECK, { rows }, service(whole(...results)));
    expect(raw).toMatchObject({ new: 3, new_members: 2, rows: [{ person_row: 1 }, { person_row: 1 }, { person_row: 3 }] });
  });

  test("an answer that speaks of other rows, or in another form, is no result", async () => {
    for (const results of [[], PREVIEW.slice(0, 4), [...PREVIEW].reverse(), [answered(2, "somehow"), ...PREVIEW.slice(1)]]) {
      expect((await failure(run(CHECK, { rows: ROWS }, service(whole(...results))))).code).toBe("UPSTREAM_UNAVAILABLE");
    }
  });
});

describe("import", () => {
  test("the preview names who comes in, what is overwritten, who leaves and what stays out", async () => {
    const { calls, prepared } = await prepare(IMPORT, { rows: ROWS }, service(checked));
    expect(prepared.safe_summary).toBe([
      "Importiert 3 Zeilen in die Mitgliederliste.", "Neu dazu: Nora Neu.", "Der Name ändert sich bei Anna Beispiel (neu: Anna Maier).",
      "Bei vorhandenen Mitgliedern ändert sich: Max Muster: Mitgliedschaft laut Liste 01.01.2026 bis 31.12.2026, weitere Abteilungen, Telefonnummer.",
      "Weg bleibt, bis geklärt ist, wer gemeint ist: Zeile 4 (Eva Huber).",
      "Abgelehnt wird Zeile 5.", "Hinweise zu 1 Zeile zeigt cai.member.77.import_check.", "Im Ganzen zurücknehmen lässt sich ein Import nicht.",
    ].join(" "));
    expect(prepared.affected).toEqual({ kind: "imports", count: 3 });
    expect(previewImpact({ source_action: "import" }, { operation: "execute" }, { affected_count: 3, affected_kind: "imports" }))
      .toMatchObject({ imports: 3, updates: 0, affected_total: 3, summary: "Eine kritische Comvenio-Wirkung wird ausgeführt: 3 Datensätze werden importiert." });
    for (const call of posts(calls)) expect(call.body).toMatchObject({ preview: true });
  });

  test("the same rows are sent, and the answer says for each what became of it", async () => {
    const { calls, result } = await confirm(IMPORT, { rows: ROWS }, service(checked), service([checked, imported]));
    expect(posts(calls).map((call) => (call.body as Json).preview)).toEqual([true, false]);
    expect(bodyOf(calls)).toEqual({ club_id: clubId, rows: ROWS, preview: false });
    const { rows, ...counts } = result as Json & { rows: Json[] };
    expect(counts).toEqual({ total_rows: 5, members_added: 1, imported: 1, assigned: 2, duplicates: 1, refused: 1 });
    expect(rows[0]).toMatchObject({ row_index: 2, result: "imported", member_id: nora, notice: "Die Abteilung „Kegeln“ gibt es im Verein nicht, sie bleibt weg." });
    expect(rows[2]).toMatchObject({ result: "duplicate", possible_member_ids: [uid(20), uid(21)] });
    expect(JSON.stringify(result)).not.toContain("example.org");
  });

  test("several rows of one new person are one new member, row by row as the check said", async () => {
    const rows = [line(1, { left_at: "2026-03-31" }), line(2, { joined_at: "2026-06-01", phone_number: "0456" })];
    const own = { person_row: 1 };
    const answers = [whole(answered(1, "imported", own), answered(2, "imported", own)), whole(answered(1, "imported", { ...own, member_id: nora }), answered(2, "merged", { ...own, member_id: nora, fields_updated: ["phone_number"], departments_added: 1 }))];
    const { prepared, result } = await confirm(IMPORT, { rows }, service(answers[0]!), service(answers));
    expect(prepared.safe_summary).toBe("Importiert 2 Zeilen zu 1 Person in die Mitgliederliste. Neu dazu: Nora Neu. Im Ganzen zurücknehmen lässt sich ein Import nicht.");
    expect(result).toMatchObject({ members_added: 1, imported: 2, assigned: 0, rows: [{ result: "imported", member_id: nora }, { result: "imported", member_id: nora, changes: [], departments_added: 0 }] });
  });

  test("a member the row does not name is named as today; one that may not be read stays unnamed", async () => {
    const rows = [{ row_index: 1, merge_member_id: anna, city: "Passau" }];
    const answer = whole(answered(1, "merged", { member_id: anna, fields_updated: ["city"] }));
    expect((await prepare(IMPORT, { rows }, service(answer))).prepared.safe_summary).toContain("Bei vorhandenen Mitgliedern ändert sich: Anna Beispiel: Ort.");
    const blind = service(answer, { [`GET member /members/${anna}`]: denied("PERMISSION_DENIED") });
    expect((await prepare(IMPORT, { rows }, blind)).prepared.safe_summary).toContain("Bei vorhandenen Mitgliedern ändert sich: Zeile 1: Ort.");
    const foreign = service(answer, { [`GET member /members/${anna}`]: { id: anna, club_id: otherClub } });
    expect((await failure(prepare(IMPORT, { rows }, foreign))).code).toBe("TENANT_MISMATCH");
  });

  test("a membership is named only where the import changes it, with the days of the list", async () => {
    const said = async (over: Json, ...fields: string[]) => (await prepare(IMPORT, { rows: [line(1, { first_name: "Max", last_name: "Muster", merge_member_id: max, ...over })] },
      service(whole(answered(1, "merged", { member_id: max, fields_updated: fields }))))).prepared.safe_summary;
    expect(await said({ left_at: "2015-06-30" })).toContain("Nichts ändert sich bei Max Muster.");
    expect(await said({ joined_at: null, left_at: "2015-06-30" }, "membership_period")).toContain("Max Muster: Mitgliedschaft laut Liste bis 30.06.2015.");
    expect(await said({ joined_at: "2010-01-01", left_at: "" }, "membership_period")).toContain("Max Muster: Mitgliedschaft laut Liste ab 01.01.2010.");
  });

  test("several rows about one membership name every time of the list, so an end is never hidden", async () => {
    const max2 = { first_name: "Max", last_name: "Muster", merge_member_id: max };
    const said = async (rows: Json[], fields: string[] = ["membership_period"]) => (await prepare(IMPORT, { rows },
      service(whole(...rows.map((row) => answered(row.row_index as number, "merged", { person_row: 1, member_id: max, fields_updated: fields })))))).prepared.safe_summary;
    expect(await said([line(1, { ...max2, joined_at: "2010-01-01", left_at: "2026-12-31" }), line(2, { ...max2, joined_at: "2015-01-01", left_at: "2026-12-31" })]))
      .toContain("Max Muster: Mitgliedschaft laut 2 Zeilen 01.01.2010 bis 31.12.2026 und 01.01.2015 bis 31.12.2026.");
    expect(await said([line(1, { ...max2, joined_at: null, left_at: "2026-12-31" }), line(2, { ...max2, joined_at: null, city: "Passau" })])).toContain("Max Muster: Mitgliedschaft laut Liste bis 31.12.2026.");
    expect(await said([2010, 2012, 2014, 2016].map((year, index) => line(index + 1, { ...max2, joined_at: `${year}-01-01`, left_at: `${year}-12-31` }))))
      .toContain("laut 4 Zeilen 01.01.2010 bis 31.12.2010 und 01.01.2012 bis 31.12.2012 und 01.01.2014 bis 31.12.2014 und weitere (spätester Austritt 31.12.2016).");
    expect(await said([line(1, { ...max2, joined_at: null })])).toContain("Max Muster: eine Mitgliedschaft beginnt (die Liste nennt keinen Tag).");
  });

  test("two rows with different names for one member do not promise a new name", async () => {
    const rows = [line(1, { first_name: "Anna", last_name: "Alt", merge_member_id: anna }), line(2, { first_name: "Anna", last_name: "Beispiel", merge_member_id: anna })];
    const { prepared } = await prepare(IMPORT, { rows }, service(whole(answered(1, "merged", { member_id: anna, fields_updated: ["last_name"] }), answered(2, "merged", { person_row: 1, member_id: anna }))));
    expect(prepared.safe_summary).toContain("Verschiedene Namen nennt die Liste für Anna Beispiel (Anna Alt und Anna Beispiel).");
    expect(prepared.safe_summary).not.toContain("Der Name ändert sich");
    // A row without a name names nobody; and if today's name is not in the list, it is replaced for sure.
    const said = async (...names: (string | null)[]) => (await prepare(IMPORT, { rows: names.map((last_name, index) => line(index + 1, { first_name: last_name && "Anna", last_name, city: "Passau", merge_member_id: anna })) },
      service(whole(...names.map((name, index) => answered(index + 1, "merged", { person_row: 1, member_id: anna, fields_updated: name ? ["last_name"] : ["city"] })))))).prepared.safe_summary;
    expect(await said("Maier", null)).toContain("Der Name ändert sich bei Anna Beispiel (neu: Anna Maier).");
    expect(await said("Alt", "Maier")).toContain("Der Name ändert sich bei Anna Beispiel (die Liste nennt Anna Alt und Anna Maier).");
    const many = await said(...Array.from({ length: 45 }, (_, index) => `Name${index}`));
    expect(many).toContain("(die Liste nennt Anna Name0 und Anna Name1 und Anna Name2 und weitere).");
    expect(many.endsWith("Im Ganzen zurücknehmen lässt sich ein Import nicht.")).toBe(true);
  });

  test("somebody new with several ends gets no end picked for them", async () => {
    const said = async (...rows: Json[]) => (await prepare(IMPORT, { rows }, service(whole(...rows.map((row) => answered(row.row_index as number, "imported", { person_row: 1 })))))).prepared.safe_summary;
    expect(await said(line(1, { joined_at: "2020-01-01", left_at: "2024-12-31" }), line(2, { joined_at: null, left_at: "2025-12-31" })))
      .toContain("Neu dazu: Nora Neu (laut 2 Zeilen 01.01.2020 bis 31.12.2024 und bis 31.12.2025).");
    expect(await said(line(1, { joined_at: "2020-01-01", left_at: "2024-12-31" }), line(2, { joined_at: null }))).toContain("Neu dazu: Nora Neu (bis 31.12.2024).");
  });

  test("a service that does not name the person of a row is not taken at its word", async () => {
    const old = service(whole(...PREVIEW.map(({ person_row: _, ...row }) => row as Json)));
    for (const asked of [run(CHECK, { rows: ROWS }, old), prepare(IMPORT, { rows: ROWS }, old)]) expect((await failure(asked)).code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("somebody new who has left, and somebody new without a look at the members, are named as such", async () => {
    const rows = [line(1, { left_at: "2026-12-31" }), line(2, { first_name: "Max", last_name: "Muster", force_new: true }), line(3, { first_name: "Jan", last_name: "Neu" })];
    const { prepared } = await prepare(IMPORT, { rows }, service(whole(...rows.map((row) => answered(row.row_index as number, "imported", { person_row: row.row_index! })))));
    expect(prepared.safe_summary).toContain("Neu dazu: Nora Neu (bis 31.12.2026), Max Muster, Jan Neu. Davon ohne Abgleich mit vorhandenen Mitgliedern: Max Muster. ");
  });

  test("two people with one name are two, also when only their beginning is shown", async () => {
    const long = "Kunigunde Hintermayr-Vordermayr";
    const rows = [line(4), line(9, { person: "b" }), line(10, { first_name: long, last_name: "Eins" }), line(11, { first_name: long, last_name: "Zwei" })];
    const { prepared } = await prepare(IMPORT, { rows }, service(whole(...rows.map((row) => answered(row.row_index as number, "imported", { person_row: row.row_index! })))));
    expect(prepared.safe_summary).toContain("Neu dazu: Nora Neu (Zeile 4), Nora Neu (Zeile 9), Kunigunde Hintermayr-Vorder… (Zeile 10), Kunigunde Hintermayr-Vorder… (Zeile 11).");
  });

  test("a new last name keeps the first name of the member, and no name turns the sentence around", async () => {
    const answer = service(whole(answered(1, "merged", { member_id: anna, fields_updated: ["last_name"] })));
    expect((await prepare(IMPORT, { rows: [{ row_index: 1, last_name: "Maier", merge_member_id: anna }] }, answer)).prepared.safe_summary).toContain("Der Name ändert sich bei Anna Beispiel (neu: Anna Maier).");
    const turned = [line(1, { first_name: "No\u202Era\u0000", last_name: "Neu\u2066" })];
    expect((await prepare(IMPORT, { rows: turned }, service(whole(answered(1, "imported"))))).prepared.safe_summary).toContain("Neu dazu: Nora Neu.");
  });

  test("a list of which nothing can be stored ends before the confirmation", async () => {
    const refused = await failure(prepare(IMPORT, { rows: ROWS.slice(2, 4) }, service(whole(...PREVIEW.slice(2, 4)))));
    expect(refused).toMatchObject({ code: "CONFLICT", detail: "import_nothing_to_store", nothingWritten: true });
    expect(refused.shown).toContain("Es wurde nichts importiert.");
  });

  test("a change since the preview or a missing preview sends nothing", async () => {
    const { prepared } = await prepare(IMPORT, { rows: ROWS }, service(checked));
    const other = (index: number, over: Json) => whole(...PREVIEW.map((row, at) => (at === index ? { ...row, ...over } : row)));
    const input = K7_ACTION_SCHEMAS[IMPORT].input.parse({ club_id: clubId, rows: ROWS }) as JsonValue;
    for (const [bound, answers, code] of [
      [prepared.bound, service(other(0, { status: "duplicate_found", duplicates: [found(nora)] })), "CONFLICT"],
      [prepared.bound, service(other(1, { fields_updated: ["membership_period"] })), "CONFLICT"],
      [prepared.bound, service(other(1, { notice: null })), "CONFLICT"],
      [prepared.bound, service(other(1, { person_row: 2 })), "CONFLICT"],
      [prepared.bound, service(checked, { [`GET member /members/${anna}`]: { id: anna, club_id: clubId, first_name: "Anne", last_name: "Beispiel" } }), "CONFLICT"],
      [undefined, service(checked), "CONFIRMATION_MISMATCH"],
    ] as const) {
      const { calls, client } = gateway(answers);
      const refused = await failure(K7_ACTION_HANDLERS[IMPORT]!(input, context as never, client as never, bound as Json | undefined));
      expect({ code: refused.code, stored: posts(calls).filter((call) => (call.body as Json).preview !== true) }).toEqual({ code, stored: [] });
    }
  });

  test("only the preview for the own club counts as a request that writes nothing", () => {
    const free = { method: "POST", service: "member", path: "/members/import/bulk", context, writes_nothing: true, redirect: "manual", body: { club_id: clubId, rows: [], preview: true } };
    expect(writesNothing(free as never)).toBe(true);
    for (const other of [{ body: { ...free.body, preview: false } }, { body: { ...free.body, club_id: otherClub } }, { body: undefined }, { redirect: undefined }, { writes_nothing: undefined }, { service: "event" }, { path: "/members/merge" }, { query: { a: "1" } }]) {
      expect(writesNothing({ ...free, ...other } as never)).toBe(false);
    }
  });

  test("without the right nothing is asked", async () => {
    const tools = memberTools(service(checked), { view_members: true });
    for (const id of [IMPORT, CHECK] as const) {
      expect((await failure(id === IMPORT ? tools.preview(id, { rows: ROWS }) : tools.execute(id, { rows: ROWS }))).code).toBe("PERMISSION_DENIED");
    }
    expect(writes(tools.calls)).toEqual([]);
  });

  test("a full list with long names still ends with the last sentence", async () => {
    const long = "Außerordentlich-langer-Name-mit-Bindestrichen";
    const all = ["email", "birthdate", "address", "postal_code", "city", "state", "country", "phone_number", "membership_period", "last_name"];
    const rows = Array.from({ length: 100 }, (_, index) => line(900_000 + index, { first_name: long, last_name: `${long}${index}`, left_at: "2026-12-31", ...(index % 4 === 1 ? { merge_member_id: uid(500 + index) } : {}) }));
    const kinds = ["imported", "merged", "duplicate_found", "error"];
    const results = rows.map((row, index) => answered(row.row_index as number, kinds[index % 4]!, index % 4 === 1 ? { member_id: uid(500 + index), fields_updated: all, notice: "x" } : { notice: "x" }));
    const people = Object.fromEntries(rows.map((_, index) => [`GET member /members/${uid(500 + index)}`, { id: uid(500 + index), club_id: clubId, first_name: long, last_name: `alt${index}` }]));
    const summary = (await prepare(IMPORT, { rows }, service(whole(...results), people))).prepared.safe_summary;
    expect(summary).toMatch(/Im Ganzen zurücknehmen lässt sich ein Import nicht\.$/u);
    expect(summary).toContain("und 24 weitere");
  });
});
