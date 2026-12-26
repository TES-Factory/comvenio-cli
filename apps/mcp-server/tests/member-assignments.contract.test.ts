import { describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";

import { K7_ACTION_HANDLERS } from "../src/tools/identity-club-member-team-role/handlers.ts";
import { K7_ACTION_IDS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import type { AssignmentActionId } from "../src/tools/identity-club-member-team-role/types.ts";
import {
  accepts, allCalls, bodyOf, clubId, confirm, context, denied, expectDeclared, expectDefinitions, failure, gateway, lines, memberTools, otherClub, prepare,
  refusesField, run, subject, uid, writes, type Answers, type Json, type Row,
} from "./support/member-actions.ts";

// Positions held and departments over the connector (member-service, cai.member.64 to 72).
const [termId, positionId, organId, organMember, memberId, member2, departmentId, defaultDepartment, rowId, defaultRow, endedId, plannedId] =
  [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map(uid) as [string, string, string, string, string, string, string, string, string, string, string, string];

/** A calendar date in the club's time zone, some days from today. */
const day = (offset: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date(Date.now() + offset * 86_400_000));
const german = (value: string) => value.split("-").reverse().join(".");

const term = (over: Json = {}): Json => ({
  id: termId, member_id: memberId, position_id: positionId, club_id: clubId, start_date: "2020-01-01", end_date: null, notes: "gewählt", is_active: true,
  created_by: subject, created_at: "2020-01-01T00:00:00Z", ...over,
});
const position = (over: Json = {}): Json => ({ id: positionId, club_id: clubId, name: "Kassier", group_id: organId, is_default: false, max_count: 1, ...over });
const organPosition = position({ id: organMember, name: "Mitglied", is_default: true, max_count: null });
const person = (over: Json = {}): Json => ({ id: memberId, club_id: clubId, first_name: "Anna", last_name: "Beispiel", ...over });
const department = (over: Json = {}): Json => ({ id: departmentId, club_id: clubId, name: "Tennis", ...over });
const membership = (over: Json = {}): Json => ({
  id: rowId, member_id: memberId, department_id: departmentId, club_id: clubId, is_default: false, created_by: subject, created_at: "2026-01-01T00:00:00Z", ...over,
});
const base = membership({ id: defaultRow, department_id: defaultDepartment, is_default: true });
const role = (name: string, over: Json = {}): Json => ({ role_id: uid(700), department_id: null, is_active: true, role: { name }, ...over });

const termsOf = (id: string) => `GET member /member-position-assignments/by-member/${id}`;
const holders = `GET member /member-position-assignments/by-position/${positionId}`;
const service = (over: Answers = {}): Answers => ({
  [`GET member /member-position-assignments/by-club/${clubId}`]: [term(), term({ id: plannedId, member_id: member2, start_date: day(30) })],
  [termsOf(memberId)]: [],
  [holders]: [],
  [`GET member /member-position-assignments/${termId}`]: term(),
  "POST member /member-position-assignments/": term({ start_date: day(0) }),
  [`PATCH member /member-position-assignments/${termId}`]: term({ end_date: day(0), is_active: false }),
  [`DELETE member /member-position-assignments/${termId}`]: null,
  [`GET club /positions/${positionId}`]: position(),
  [`GET club /positions/by_club/${clubId}`]: [position(), organPosition],
  [`GET club /groups/${organId}`]: { id: organId, club_id: clubId, name: "Vorstand" },
  [`GET role /position-roles/by-position/${positionId}`]: [role("Finanzen"), role("Alt", { is_active: false })],
  [`GET role /position-roles/by-position/${organMember}`]: [role("Vorstandsmitglied")],
  [`GET member /members/${memberId}`]: person(),
  [`GET member /member-department-assignment/by-member/${memberId}`]: [base],
  [`GET member /member-department-assignment/${rowId}`]: membership(),
  [`GET member /member-department-assignment/${defaultRow}`]: base,
  "POST member /member-department-assignment/": membership(),
  [`DELETE member /member-department-assignment/${rowId}`]: null,
  [`GET club /departments/by_dep_id/${departmentId}`]: department(),
  [`GET club /departments/by_dep_id/${defaultDepartment}`]: department({ id: defaultDepartment, name: "Hauptverein" }),
  [`GET member /members/by_department/${departmentId}`]: [
    person({ email: "anna@example.org", phone_number: "0123456789", birthdate: "1970-01-01" }), person({ id: member2, first_name: "Bert", last_name: "Muster" }),
  ],
  [`GET member /members/by_club/${clubId}`]: [person(), person({ id: member2, first_name: "Bert", last_name: "Muster" })],
  ...over,
});

const BASIC = ["member.read.basic"];
const WRITE = ["member.read.basic", "admin.write"];
const MANAGE = ["manage_members"];
const A = "/member-position-assignments/";
const D = "/member-department-assignment/";
const TABLE: Row<AssignmentActionId>[] = [
  ["cai.member.64.position_assignment_list", "read", BASIC, [], [`GET ${A}by-club/{club_id}`, `GET ${A}by-member/{member_id}`, `GET ${A}by-position/{position_id}`]],
  ["cai.member.65.position_assign", "critical_write", WRITE, MANAGE, [`POST ${A}`]],
  ["cai.member.66.position_assignment_update", "reversible_write", WRITE, MANAGE, [`PATCH ${A}{assignment_id}`]],
  ["cai.member.67.position_assignment_end", "critical_write", WRITE, MANAGE, [`PATCH ${A}{assignment_id}`]],
  ["cai.member.68.position_assignment_delete", "critical_write", WRITE, MANAGE, [`DELETE ${A}{assignment_id}`]],
  ["cai.member.69.department_assignment_list", "read", BASIC, [], [`GET ${D}by-member/{member_id}`]],
  ["cai.member.70.department_assign", "critical_write", WRITE, MANAGE, [`POST ${D}`]],
  ["cai.member.71.department_unassign", "critical_write", WRITE, MANAGE, [`DELETE ${D}{assignment_id}`]],
  ["cai.member.72.department_members", "read", BASIC, ["view_members"], ["GET /members/by_department/{department_id}"]],
];
const assign = { member_id: memberId, position_id: positionId, start_date: day(0) };
const CALLS: Record<AssignmentActionId, Json> = {
  "cai.member.64.position_assignment_list": {},
  "cai.member.65.position_assign": assign,
  "cai.member.66.position_assignment_update": { assignment_id: termId, changes: { end_date: day(90) } },
  "cai.member.67.position_assignment_end": { assignment_id: termId },
  "cai.member.68.position_assignment_delete": { assignment_id: termId },
  "cai.member.69.department_assignment_list": { member_id: memberId },
  "cai.member.70.department_assign": { member_id: memberId, department_id: departmentId },
  "cai.member.71.department_unassign": { assignment_id: rowId },
  "cai.member.72.department_members": { department_id: departmentId },
};
const ASSIGN = "cai.member.65.position_assign";
const END = "cai.member.67.position_assignment_end";
const DELETE = "cai.member.68.position_assignment_delete";
const UNASSIGN = "cai.member.71.department_unassign";
const critical = TABLE.filter(([, risk]) => risk === "critical_write").map(([id]) => id);

describe("definitions", () => {
  test("9 actions with route, risk, scope, right and confirmation", () => {
    expect(K7_ACTION_IDS.filter((id) => /^cai\.member\.\d+\.(position|department)_/u.test(id))).toEqual(TABLE.map(([id]) => id));
    expectDefinitions(TABLE);
  });

  test("every request an action sends is one of its declared routes", async () => {
    for (const [id] of TABLE) expectDeclared(id, await allCalls(id, CALLS[id], service()));
    for (const filter of [{ member_id: memberId }, { position_id: positionId }] as Json[]) {
      const id = "cai.member.64.position_assignment_list";
      expectDeclared(id, (await run(id, filter, service())).calls);
    }
  });
});

describe("input and output", () => {
  test("nobody sets who assigned a position or whether a term is active", () => {
    for (const [id] of TABLE) {
      expect(accepts(id, CALLS[id])).toBe(true);
      for (const field of ["created_by", "is_active", "is_default"]) refusesField(id, CALLS[id], field);
    }
    for (const field of ["is_active", "start_date", "position_id", "member_id"]) {
      expect(accepts("cai.member.66.position_assignment_update", { assignment_id: termId, changes: { notes: "x", [field]: "2026-01-01" } })).toBe(false);
    }
  });

  test("real dates, an end not before the start, one filter at a time", () => {
    expect(accepts(ASSIGN, { ...assign, start_date: "2026-02-30" })).toBe(false);
    expect(accepts(ASSIGN, { ...assign, start_date: "2026-05-01", end_date: "2026-04-30" })).toBe(false);
    expect(accepts(ASSIGN, { member_id: memberId, position_id: positionId })).toBe(false);
    expect(accepts("cai.member.66.position_assignment_update", { assignment_id: termId, changes: {} })).toBe(false);
    expect(accepts("cai.member.66.position_assignment_update", { assignment_id: termId, changes: { end_date: null } })).toBe(true);
    expect(accepts("cai.member.64.position_assignment_list", { member_id: memberId, position_id: positionId })).toBe(false);
  });
});

describe("reads", () => {
  test("terms: running, planned and ended, in pages; ended ones only on request", async () => {
    const all = [term(), term({ id: plannedId, start_date: day(30) }), term({ id: endedId, end_date: day(-1) }), term({ id: uid(22), is_active: false }), term({ id: uid(23), start_date: null, end_date: day(0) })];
    const answers = service({ [termsOf(memberId)]: all });
    const { calls, result } = await run("cai.member.64.position_assignment_list", { member_id: memberId, include_inactive: true }, answers);
    expect(calls.at(-1)!.query).toEqual({ include_inactive: "true" });
    expect((result.items as Json[]).map((entry) => entry.status)).toEqual(["active", "planned", "ended", "ended", "active"]);
    expect(JSON.stringify(result)).not.toContain(subject);
    const paged = await run("cai.member.64.position_assignment_list", { member_id: memberId, limit: 1, offset: 1 }, answers);
    expect(paged.calls.at(-1)!.query).toEqual({ include_inactive: "false" });
    expect(paged.result).toMatchObject({ total: 5, items: [{ id: plannedId }] });
  });

  test("departments of a member, and the members of a department without birthday, mail or phone in full", async () => {
    expect((await run("cai.member.69.department_assignment_list", { member_id: memberId }, service())).result as unknown)
      .toEqual([{ id: defaultRow, member_id: memberId, department_id: defaultDepartment, is_default: true, created_at: "2026-01-01T00:00:00Z" }]);
    const { result } = await run("cai.member.72.department_members", { department_id: departmentId, limit: 1 }, service());
    expect(result).toMatchObject({ total: 2, limit: 1, items: [{ member_id: memberId, display_name: "Anna Beispiel" }] });
    for (const hidden of ["anna@example.org", "0123456789", "1970"]) expect(JSON.stringify(result)).not.toContain(hidden);
  });

  test("someone removed from the club or merged into another entry is no member of a department any more", async () => {
    // The service still lists the entry as long as its assignment is only marked as deleted.
    const { result } = await run("cai.member.72.department_members", { department_id: departmentId }, service({ [`GET member /members/by_club/${clubId}`]: [person()] }));
    expect(result).toMatchObject({ total: 1, items: [{ member_id: memberId }] });
  });
});

describe("another club", () => {
  test("a term, position, person or department of another club is refused before anything is written", async () => {
    const foreign = (key: string, value: Json): Answers => service({ [key]: { ...value, club_id: otherClub } });
    const previews: [AssignmentActionId, Answers][] = [
      [ASSIGN, foreign(`GET club /positions/${positionId}`, position())],
      [ASSIGN, foreign(`GET member /members/${memberId}`, person())],
      [ASSIGN, foreign(`GET club /groups/${organId}`, { id: organId, name: "Fremd" })],
      [END, foreign(`GET member /member-position-assignments/${termId}`, term())],
      [DELETE, foreign(`GET member /member-position-assignments/${termId}`, term())],
      ["cai.member.70.department_assign", foreign(`GET club /departments/by_dep_id/${departmentId}`, department())],
      ["cai.member.70.department_assign", foreign(`GET member /members/${memberId}`, person())],
      ["cai.member.70.department_assign", service({ [`GET member /member-department-assignment/by-member/${memberId}`]: [membership({ club_id: otherClub })] })],
      [UNASSIGN, foreign(`GET member /member-department-assignment/${rowId}`, membership())],
      [UNASSIGN, foreign(`GET club /departments/by_dep_id/${departmentId}`, department())],
    ];
    for (const [id, answers] of previews) expect({ id, code: (await failure(prepare(id, CALLS[id], answers))).code }).toEqual({ id, code: "TENANT_MISMATCH" });
    const calls: [AssignmentActionId, Json, Answers][] = [
      ["cai.member.64.position_assignment_list", { member_id: memberId }, service({ [termsOf(memberId)]: [term({ club_id: otherClub })] })],
      // Without any term, an empty list would read like "holds no position".
      ["cai.member.64.position_assignment_list", { member_id: memberId }, { ...foreign(`GET member /members/${memberId}`, person()), [termsOf(memberId)]: [] }],
      ["cai.member.66.position_assignment_update", CALLS["cai.member.66.position_assignment_update"], foreign(`GET member /member-position-assignments/${termId}`, term())],
      ["cai.member.69.department_assignment_list", { member_id: memberId }, service({ [`GET member /member-department-assignment/by-member/${memberId}`]: [membership({ club_id: otherClub })] })],
      ["cai.member.72.department_members", { department_id: departmentId }, foreign(`GET club /departments/by_dep_id/${departmentId}`, department())],
    ];
    for (const [id, raw, answers] of calls) {
      const { calls: sent, client } = gateway(answers);
      const refused = await failure(K7_ACTION_HANDLERS[id]!(K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...raw }) as JsonValue, context as never, client as never));
      expect({ id, code: refused.code, sent: writes(sent) }).toEqual({ id, code: "TENANT_MISMATCH", sent: [] });
    }
  });
});

describe("assign a position", () => {
  test("names person, position, organ, start and the roles that come along", async () => {
    const { prepared, calls, result } = await confirm(ASSIGN, { ...assign, notes: "gewählt" }, service());
    const text = prepared.safe_summary;
    expect(text).toContain(`Weist Anna Beispiel die Position „Kassier“ (Organ „Vorstand“) zu, ab ${german(day(0))} ohne Enddatum.`);
    // The organ's own entry is a second one, with its own role and without an end.
    expect(text).toContain("Dazu wird die Person als „Mitglied“ in das Organ eingetragen, solange sie darin ein Amt hat.");
    expect(text).toContain("die Rollen „Finanzen“, „Vorstandsmitglied“");
    expect(text).not.toContain("Alt");
    expect(text).toContain("Chat-Kanäle des Organs");
    expect(text).toContain("in ihrem eigenen Feed und in ihrer Chronik");
    expect(prepared.affected).toEqual({ kind: "creates", count: 2 });
    expect(bodyOf(calls)).toEqual({ club_id: clubId, member_id: memberId, position_id: positionId, start_date: day(0), notes: "gewählt" });
    expect(result).toMatchObject({ id: termId, status: "active" });
  });

  test("the club's administration brings the administration of the default department along, and takes it with it", async () => {
    const roles = `GET role /position-roles/by-position/${positionId}`;
    const admin = service({ [roles]: [role("Vereinsadmin")], [`GET club /positions/${positionId}`]: position({ group_id: null }) });
    expect((await prepare(ASSIGN, assign, admin)).prepared.safe_summary).toContain("die Rolle „Vereinsadmin“ (dazu „Abteilungsadmin“ in der Standardabteilung).");
    for (const id of [END, DELETE] as const) {
      expect((await prepare(id, { assignment_id: termId }, admin)).prepared.safe_summary).toContain("die Rolle „Vereinsadmin“ (dazu „Abteilungsadmin“ in der Standardabteilung), soweit");
    }
    // The role in a single department has no such companion.
    const inside = service({ [roles]: [role("Vereinsadmin", { department_id: departmentId })] });
    expect((await prepare(ASSIGN, assign, inside)).prepared.safe_summary).not.toContain("Abteilungsadmin");
  });

  test("the very same running term again adds no second one and catches up on missing roles", async () => {
    // A failing role-service leaves the stored term without its roles; the service adds them when the same term comes again.
    const stored = service({ [termsOf(memberId)]: [term({ start_date: day(0) }), term({ id: uid(30), position_id: organMember, start_date: day(0) })], [holders]: [term({ start_date: day(0) })] });
    const { prepared, calls } = await confirm(ASSIGN, assign, stored);
    expect(prepared.safe_summary).toContain("Anna Beispiel hat die Position „Kassier“ (Organ „Vorstand“) in genau diesem Zeitraum schon, ab");
    expect(prepared.safe_summary).toContain("Es kommt keine zweite Amtszeit dazu; nachgetragen werden nur fehlende Rollen: „Finanzen“.");
    expect(prepared.safe_summary).not.toContain("Weist");
    expect(prepared.affected).toEqual({ kind: "updates", count: 1 });
    expect(writes(calls)).toEqual(["POST member /member-position-assignments/"]);
    // Another period of the same position, or the same one that has not begun, stays an overlap.
    for (const [order, there] of [[{ ...assign, end_date: day(9) }, term({ start_date: day(0) })], [{ ...assign, start_date: day(3) }, term({ start_date: day(3) })]] as const) {
      expect((await failure(prepare(ASSIGN, order, service({ [termsOf(memberId)]: [there] })))).detail).toBe("position_term_overlap");
    }
  });

  test("someone in the organ already gets one entry; no organ, no word about it", async () => {
    const inOrgan = service({ [termsOf(memberId)]: [term({ id: uid(30), position_id: organMember })] });
    const { prepared } = await prepare(ASSIGN, assign, inOrgan);
    expect(prepared.safe_summary).not.toContain("in das Organ eingetragen");
    expect(prepared.affected).toEqual({ kind: "creates", count: 1 });
    const free = service({ [`GET club /positions/${positionId}`]: position({ group_id: null }) });
    expect((await prepare(ASSIGN, assign, free)).prepared.safe_summary).not.toContain("Organ");
  });

  test("a later start gives rights later, a term in the past none", async () => {
    expect((await prepare(ASSIGN, { ...assign, start_date: day(10) }, service())).prepared.safe_summary).toContain("Die Rechte gelten erst ab dem Beginn.");
    const past = (await prepare(ASSIGN, { ...assign, start_date: day(-400), end_date: day(-30) }, service())).prepared.safe_summary;
    expect(past).toContain("schon vorbei");
    // Neither the position's role nor a seat in the organ: the service gives a seat only for as long as an office runs.
    for (const word of ["Rolle", "eingetragen", "Chat-Kanäle"]) expect(past).not.toContain(word);
    expect(past).not.toContain("Finanzen");
  });

  test("the same position in the same time, or no place left, ends before the preview", async () => {
    const twice = service({ [termsOf(memberId)]: [term()] });
    expect(await failure(prepare(ASSIGN, assign, twice))).toMatchObject({ code: "CONFLICT", detail: "position_term_overlap", nothingWritten: true });
    // An ended term or one that ends before the new one starts is no obstacle.
    const before = service({ [termsOf(memberId)]: [term({ end_date: day(-1) }), term({ id: endedId, end_date: day(5) })] });
    await prepare(ASSIGN, { ...assign, start_date: day(6) }, before);
    const full = service({ [holders]: [term({ member_id: member2 })] });
    expect((await failure(prepare(ASSIGN, assign, full))).detail).toBe("position_full");
    await prepare(ASSIGN, { ...assign, start_date: day(6) }, service({ [holders]: [term({ member_id: member2, end_date: day(5) })] }));
  });

  test("two holders one after the other take one place, not two", async () => {
    const two = { [`GET club /positions/${positionId}`]: position({ max_count: 2 }) };
    const [first, next] = [term({ member_id: member2, end_date: day(30) }), term({ id: plannedId, member_id: uid(30), start_date: day(31) })];
    await prepare(ASSIGN, assign, service({ ...two, [holders]: [first, next] }));
    // On the day both hold it, no place is left.
    const both = service({ ...two, [holders]: [first, { ...next, start_date: day(30) }] });
    expect((await failure(prepare(ASSIGN, assign, both))).detail).toBe("position_full");
  });

  test("what this sign-in may not read is said in general, not left out", async () => {
    const blind = service({
      [`GET member /members/${memberId}`]: denied("PERMISSION_DENIED"), [termsOf(memberId)]: denied("PERMISSION_DENIED"), [holders]: denied("PERMISSION_DENIED"),
      [`GET role /position-roles/by-position/${positionId}`]: denied("PERMISSION_DENIED"), [`GET role /position-roles/by-position/${organMember}`]: denied("PERMISSION_DENIED"),
    });
    const { prepared } = await prepare(ASSIGN, assign, blind);
    expect(prepared.safe_summary).toContain("Weist ein Mitglied die Position");
    expect(prepared.safe_summary).toContain("Ist die Person noch nicht im Organ, wird sie dort als „Mitglied“ eingetragen, solange sie darin ein Amt hat.");
    expect(prepared.safe_summary).toContain("Die Rollen, die daran hängen, bekommt die Person mit.");
  });

  test("refusals of the service with a fixed code say that nothing was changed", async () => {
    for (const [code, sent, detail, shown] of [
      ["CONFLICT", "POSITION_ASSIGNMENT_PERIOD_OVERLAP: The requested period overlaps.", "position_term_overlap", "diese Position in dem Zeitraum schon"],
      ["UPSTREAM_UNAVAILABLE", "POSITIONSROLLEN_NICHT_LESBAR: x", "position_roles_unreadable", "in einigen Minuten neu versuchen"],
      ["PERMISSION_DENIED", "VEREINSHOHEIT_NUR_VEREINSROLLE: x", "position_needs_club_role", "wer in einer Rolle für den ganzen Verein selbst Rollen verwalten darf"],
    ] as const) {
      const refused = await failure(confirm(ASSIGN, assign, service({ "POST member /member-position-assignments/": denied(code, sent) })));
      expect(refused).toMatchObject({ detail, nothingWritten: true });
      expect(refused.shown).toContain("Es wurde nichts geändert.");
      expect(refused.shown).toContain(shown);
    }
    // Anything else stays what it was: the write may have happened.
    expect(await failure(confirm(ASSIGN, assign, service({ "POST member /member-position-assignments/": denied("UPSTREAM_UNAVAILABLE") }))))
      .toMatchObject({ code: "UPSTREAM_UNAVAILABLE", nothingWritten: false });
  });
});

describe("change, end and delete a term", () => {
  test("a change sends only what it names; an end before today needs the preview of the end", async () => {
    const id = "cai.member.66.position_assignment_update";
    expect(bodyOf((await run(id, { assignment_id: termId, changes: { notes: null } }, service())).calls)).toEqual({ notes: null });
    expect(bodyOf((await run(id, { assignment_id: termId, changes: { end_date: day(0) } }, service())).calls)).toEqual({ end_date: day(0) });
    expect((await failure(run(id, { assignment_id: termId, changes: { end_date: day(-1) } }, service()))).detail).toBe("position_end_in_past");
    const ended = service({ [`GET member /member-position-assignments/${termId}`]: term({ end_date: day(-3) }) });
    expect((await failure(run(id, { assignment_id: termId, changes: { end_date: null } }, ended))).detail).toBe("position_term_ended");
    // A note of an ended term can still be corrected.
    expect(bodyOf((await run(id, { assignment_id: termId, changes: { notes: "Neuwahl" } }, ended)).calls)).toEqual({ notes: "Neuwahl" });
    const planned = service({ [`GET member /member-position-assignments/${termId}`]: term({ start_date: day(30) }) });
    expect((await failure(run(id, { assignment_id: termId, changes: { end_date: day(10) } }, planned))).detail).toBe("position_end_before_start");
  });

  test("end: names the roles that go at once and that the organ entry stays", async () => {
    const { prepared, calls, result } = await confirm(END, { assignment_id: termId }, service());
    expect(prepared.safe_summary).toContain(`Beendet die Amtszeit von Anna Beispiel als „Kassier“ (Organ „Vorstand“) zum ${german(day(0))}.`);
    expect(prepared.safe_summary).toContain("sofort die Rolle „Finanzen“");
    expect(prepared.safe_summary).toContain("Die Zugehörigkeit zum Organ endet samt ihren Rollen mit, wenn sie mit diesem Amt kam");
    expect(prepared.safe_summary).toContain("Wieder öffnen lässt sie sich nicht");
    expect(prepared.affected).toEqual({ kind: "updates", count: 1 });
    expect(bodyOf(calls)).toEqual({ end_date: day(0), is_active: false });
    expect(result.status).toBe("ended");
  });

  test("end only a running term, and not in the future", async () => {
    const at = (over: Json) => service({ [`GET member /member-position-assignments/${termId}`]: term(over) });
    expect((await failure(prepare(END, { assignment_id: termId, end_date: day(1) }, service()))).detail).toBe("position_end_in_future");
    expect((await failure(prepare(END, { assignment_id: termId }, at({ is_active: false })))).detail).toBe("position_term_ended");
    expect((await failure(prepare(END, { assignment_id: termId }, at({ start_date: day(3) })))).detail).toBe("position_term_not_started");
    expect((await failure(prepare(END, { assignment_id: termId, end_date: day(-9) }, at({ start_date: day(-5) })))).detail).toBe("position_end_before_start");
  });

  test("delete: also from the history, and names the usual way for someone who leaves", async () => {
    const { prepared, result } = await confirm(DELETE, { assignment_id: termId }, service());
    expect(prepared.safe_summary).toContain("Löscht die Zuweisung von Anna Beispiel zur Position „Kassier“ (Organ „Vorstand“), ab 01.01.2020 ohne Enddatum, auch aus dem Verlauf.");
    expect(prepared.safe_summary).toContain("cai.member.67.position_assignment_end der richtige Weg");
    expect(prepared.safe_summary).toContain("nicht rückgängig");
    expect(result).toEqual({ deleted: true, id: termId });
    const planned = service({ [`GET member /member-position-assignments/${termId}`]: term({ start_date: day(30) }) });
    const text = (await prepare(DELETE, { assignment_id: termId }, planned)).prepared.safe_summary;
    expect(text).not.toContain("sofort");
    expect(text).not.toContain("cai.member.67");
  });

  test("a person or position that is gone since does not block closing the term", async () => {
    const gone = service({ [`GET member /members/${memberId}`]: denied("NOT_FOUND"), [`GET club /positions/${positionId}`]: denied("NOT_FOUND") });
    expect((await confirm(DELETE, { assignment_id: termId }, gone)).prepared.safe_summary).toContain("Löscht die Zuweisung von einem Mitglied zu einer gelöschten Position, ab 01.01.2020");
    expect((await confirm(END, { assignment_id: termId }, gone)).prepared.safe_summary).toContain("Beendet die Amtszeit von einem Mitglied in einer gelöschten Position zum");
    expect((await prepare(END, { assignment_id: termId }, gone)).prepared.safe_summary).toContain("Rollen, die nur aus dieser Position kommen, enden für die Person sofort.");
  });

  test("the last administration of the club stays; the person reads why", async () => {
    const last = denied("CONFLICT", "LAST_CLUB_ADMIN: x");
    for (const [id, key] of [[END, `PATCH member /member-position-assignments/${termId}`], [DELETE, `DELETE member /member-position-assignments/${termId}`]] as const) {
      const refused = await failure(confirm(id, { assignment_id: termId }, service({ [key]: last })));
      expect(refused).toMatchObject({ code: "CONFLICT", detail: "position_last_club_admin", nothingWritten: true });
      expect(refused.shown).toContain("niemand mit Comvenio-Konto mehr die Administration");
    }
  });
});

describe("departments", () => {
  test("assign: names person and department and what it brings; a member of it is refused", async () => {
    const id = "cai.member.70.department_assign";
    const { prepared, calls } = await confirm(id, CALLS[id], service());
    expect(prepared.safe_summary).toContain("Ordnet Anna Beispiel der Abteilung „Tennis“ zu.");
    expect(prepared.safe_summary).toContain("Rechte eines Abteilungsmitglieds");
    expect(prepared.safe_summary).toContain("Chronik");
    expect(bodyOf(calls)).toEqual({ club_id: clubId, member_id: memberId, department_id: departmentId, is_default: false });
    const already = service({ [`GET member /member-department-assignment/by-member/${memberId}`]: [base, membership()] });
    expect((await failure(prepare(id, CALLS[id], already))).detail).toBe("department_already_assigned");
  });

  test("unassign is done only when the entry is gone from the list", async () => {
    const list = `GET member /member-department-assignment/by-member/${memberId}`;
    const { prepared, calls, result } = await confirm(UNASSIGN, { assignment_id: rowId }, service());
    expect(prepared.safe_summary).toContain("Nimmt Anna Beispiel aus der Abteilung „Tennis“.");
    expect(lines(calls).slice(-2)).toEqual([`DELETE member /member-department-assignment/${rowId}`, list]);
    expect(result).toEqual({ complete: true, id: rowId, member_id: memberId, department_id: departmentId, still_assigned: false });
    // The service answered, but the entry is still there: that is no success.
    expect((await confirm(UNASSIGN, { assignment_id: rowId }, service({ [list]: [base, membership()] }))).result).toMatchObject({ complete: false, still_assigned: true });
    // The list cannot be read: unknown is not done.
    expect((await confirm(UNASSIGN, { assignment_id: rowId }, service({ [list]: denied("PERMISSION_DENIED") }))).result).toMatchObject({ complete: false, still_assigned: null });
  });

  test("the default department stays", async () => {
    expect(await failure(prepare(UNASSIGN, { assignment_id: defaultRow }, service()))).toMatchObject({ detail: "department_default_stays", nothingWritten: true });
  });
});

describe("confirmation", () => {
  const changed: Partial<Record<AssignmentActionId, Answers>> = {
    [ASSIGN]: { [`GET role /position-roles/by-position/${positionId}`]: [role("Finanzen"), role("Administration")] },
    [END]: { [`GET role /position-roles/by-position/${positionId}`]: [role("Administration")] },
    [DELETE]: { [`GET member /member-position-assignments/${termId}`]: term({ end_date: day(20) }) },
    "cai.member.70.department_assign": { [`GET club /departments/by_dep_id/${departmentId}`]: department({ name: "Fußball" }) },
    [UNASSIGN]: { [`GET member /member-department-assignment/${rowId}`]: membership({ member_id: member2 }), [`GET member /members/${member2}`]: person({ id: member2 }) },
  };
  test("a change since the preview or a missing preview sends nothing", async () => {
    expect(Object.keys(changed)).toEqual(critical);
    for (const id of critical) {
      const { prepared } = await prepare(id, CALLS[id], service());
      for (const [bound, answers, code] of [[prepared.bound, service(changed[id]), "CONFLICT"], [undefined, service(), "CONFIRMATION_MISMATCH"]] as const) {
        const { calls, client } = gateway(answers);
        const refused = await failure(K7_ACTION_HANDLERS[id]!(K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...CALLS[id] }) as JsonValue, context as never, client as never, bound));
        expect({ id, code: refused.code, sent: writes(calls) }).toEqual({ id, code, sent: [] });
      }
    }
  });

  test("the same roles in another order are no change", async () => {
    const roles = `GET role /position-roles/by-position/${positionId}`;
    const [one, other] = [[role("Finanzen"), role("Kasse")], [role("Kasse"), role("Finanzen")]];
    for (const id of [ASSIGN, END, DELETE] as const) {
      expect(writes((await confirm(id, CALLS[id], service({ [roles]: one }), service({ [roles]: other }))).calls)).toHaveLength(1);
    }
  });

  test("the longest names never cut the last sentence", async () => {
    const long = "Außerordentliche Beisitzende für Öffentlichkeitsarbeit und Ehrenamt im Gesamtverein";
    const answers = service({
      [`GET club /positions/${positionId}`]: position({ name: long }),
      [`GET club /positions/by_club/${clubId}`]: [position({ name: long }), { ...organPosition, name: long }],
      [`GET club /groups/${organId}`]: { id: organId, club_id: clubId, name: long },
      [`GET role /position-roles/by-position/${positionId}`]: Array.from({ length: 12 }, (_, index) => role(`${index} ${long}`, { department_id: departmentId })),
      [`GET member /members/${memberId}`]: person({ first_name: long, last_name: long }),
    });
    expect((await prepare(ASSIGN, { ...assign, start_date: day(5), end_date: day(500) }, answers)).prepared.safe_summary).toMatch(/in ihrer Chronik\.$/u);
    expect((await prepare(END, { assignment_id: termId }, answers)).prepared.safe_summary).toMatch(/neue Zuweisung\.$/u);
    expect((await prepare(DELETE, { assignment_id: termId }, answers)).prepared.safe_summary).toMatch(/rückgängig machen\.$/u);
  });
});

test("a missing right: general sentence, except where a role for the whole club is needed", async () => {
  const tools = (answer: () => JsonValue) => memberTools(service({ "POST member /member-position-assignments/": answer }), { manage_members: true });
  const refused = async (answer: () => JsonValue) => {
    const { preview, execute } = tools(answer);
    return failure(execute(ASSIGN, assign, (await preview(ASSIGN, assign))!.bound as Json));
  };
  expect(await refused(denied("PERMISSION_DENIED", "Keine Berechtigung"))).toMatchObject({ code: "PERMISSION_DENIED", detail: undefined });
  expect((await refused(denied("PERMISSION_DENIED", "VEREINSHOHEIT_NUR_VEREINSROLLE: x"))).shown).toContain("Rechte über den ganzen Verein");
  // Without manage_members nothing is asked at all.
  const none = memberTools(service(), {});
  expect((await failure(none.execute(ASSIGN, assign, { state: "x" }))).code).toBe("PERMISSION_DENIED");
  expect(none.calls).toEqual([]);
});
