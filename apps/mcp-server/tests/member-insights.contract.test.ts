import { describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";

import { K7_ACTION_HANDLERS } from "../src/tools/identity-club-member-team-role/handlers.ts";
import { K7_ACTION_IDS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import type { InsightActionId } from "../src/tools/identity-club-member-team-role/types.ts";
import {
  accepts, allCalls, bodyOf, clubId, confirm, context, denied, expectDeclared, expectDefinitions, failure, gateway, lines, memberTools, otherClub, prepare,
  refusesField, run, uid, writes, type Answers, type Json, type Row,
} from "./support/member-actions.ts";

// Birthdays, statistics and the merge of a duplicate over the connector (member-service, cai.member.73 to 76).
const [duplicateId, keepId, departmentId, sharedDepartment, positionId, userId] = [10, 11, 12, 13, 14, 15].map(uid) as [string, string, string, string, string, string];

const member = (over: Json = {}): Json => ({
  id: duplicateId, club_id: clubId, user_id: null, first_name: "Anna", last_name: "Beispiel", email: null, birthdate: null, address: null, postal_code: null,
  city: null, state: null, country: null, phone_number: null, joined_at: "2010-05-01", membership_status_id: null, family_id: null, assignments: [], membership_periods: [], ...over,
});
const duplicate = member({
  address: "Dorfstraße 1", city: "Musterort", phone_number: "0123", birthdate: "1970-01-01",
  assignments: [{ member_id: duplicateId, department_id: departmentId, club_id: clubId, is_default: false }, { member_id: duplicateId, department_id: sharedDepartment, club_id: clubId, is_default: true }],
  membership_periods: [{ id: uid(40) }, { id: uid(41) }],
});
const keep = member({
  id: keepId, user_id: userId, joined_at: "2024-02-03", phone_number: "0999", birthdate: "1970-01-01",
  assignments: [{ member_id: keepId, department_id: sharedDepartment, club_id: clubId, is_default: true }],
});
const statistics: Json = {
  total_members: 120, average_age: 41.5, linked_count: 60, unlinked_count: 60, linked_percent: 50, created_growth_monthly: [{ label: "2026-01", count: 3 }],
  age_distribution: [{ label: "0-17", min: 0, max: 17, count: 30 }], department_distribution: [{ department_id: departmentId, name: "Tennis", count: 40 }],
  birthday_counts_by_month: [{ label: "1", count: 9 }], members_without_birthdate: 4, future: { a: 1 },
};

const service = (over: Answers = {}): Answers => ({
  [`GET member /members/by_club/${clubId}/birthdays`]: [{ first_name: "Anna", last_name: "Beispiel", birth_day: 5, birth_month: 1, birthdate: "1970-01-05" }],
  [`GET member /members/by_club/${clubId}/statistics`]: statistics,
  [`GET club /departments/by_dep_id/${departmentId}`]: { id: departmentId, club_id: clubId, name: "Tennis" },
  [`POST member /members/by_club/${clubId}/match-candidates`]: { candidates: [
    { member_id: duplicateId, first_name: "Anna", last_name: "Beispiel", email: null, birthdate: "1970-01-01", match_confidence: "high", match_reason: "name_birthdate", score: 1 },
  ] },
  [`GET member /members/${duplicateId}`]: duplicate,
  [`GET member /members/${keepId}`]: keep,
  [`GET member /member-position-assignments/by-member/${duplicateId}`]: [{ id: uid(50), position_id: positionId }, { id: uid(51), position_id: positionId }],
  [`GET club /positions/by_club/${clubId}`]: [{ id: positionId, club_id: clubId, name: "Kassier" }],
  [`GET club /departments/by_club/${clubId}`]: [{ id: departmentId, club_id: clubId, name: "Tennis" }, { id: sharedDepartment, club_id: clubId, name: "Hauptverein" }],
  [`GET member /honors/by-member/${duplicateId}`]: [{ id: uid(60) }, { id: uid(61) }],
  "POST member /members/merge": { ok: true, job_id: uid(70), message: "gestartet" },
  ...over,
});

const BASIC = ["member.read.basic"];
const MANAGE = ["manage_members"];
const BIRTHDAYS = "cai.member.73.birthday_list";
const STATISTICS = "cai.member.74.member_statistics";
const CANDIDATES = "cai.member.75.duplicate_candidates";
const MERGE = "cai.member.76.duplicate_merge";
const TABLE: Row<InsightActionId>[] = [
  [BIRTHDAYS, "read", BASIC, [], ["GET /members/by_club/{club_id}/birthdays"]],
  [STATISTICS, "read", BASIC, ["view_member_statistics"], ["GET /members/by_club/{club_id}/statistics"]],
  [CANDIDATES, "read", ["member.read.details"], MANAGE, ["POST /members/by_club/{club_id}/match-candidates"]],
  [MERGE, "critical_write", ["member.read.details", "admin.write"], MANAGE, ["POST /members/merge"]],
];
const pair = { duplicate_member_id: duplicateId, keep_member_id: keepId };
const CALLS: Record<InsightActionId, Json> = {
  [BIRTHDAYS]: { month: 1 },
  [STATISTICS]: { department_id: departmentId },
  [CANDIDATES]: { first_name: "Anna", last_name: "Beispiel", birthdate: "1970-01-01" },
  [MERGE]: pair,
};

describe("definitions and input", () => {
  test("4 actions with route, risk, scope, right and confirmation; every request is declared", async () => {
    const known = new Set<string>(TABLE.map(([id]) => id));
    expect(K7_ACTION_IDS.filter((id) => /^cai\.member\.7[3-6]\./u.test(id))).toEqual(TABLE.map(([id]) => id));
    expect(known.size).toBe(4);
    expectDefinitions(TABLE);
    for (const [id] of TABLE) expectDeclared(id, await allCalls(id, CALLS[id], service()));
  });

  test("one filter for birthdays, a known range for the statistics, two different entries for the merge", () => {
    for (const [raw, ok] of [[{}, true], [{ month: 12 }, true], [{ month: 13 }, false], [{ days_ahead: 30 }, true], [{ days_ahead: 367 }, false], [{ month: 1, days_ahead: 30 }, false]] as const) {
      expect(accepts(BIRTHDAYS, raw)).toBe(ok);
    }
    expect(accepts(STATISTICS, { scope: "history" })).toBe(true);
    expect(accepts(STATISTICS, { scope: "future" })).toBe(false);
    expect(accepts(CANDIDATES, { first_name: "Anna", last_name: "B", birthdate: "1970-13-01" })).toBe(false);
    expect(accepts(MERGE, { duplicate_member_id: keepId, keep_member_id: keepId.toUpperCase() })).toBe(false);
    for (const field of ["source_member_id", "reason", "job_id", "user_id"]) refusesField(MERGE, pair, field);
  });
});

describe("evaluations", () => {
  test("birthdays: day and month, never the year; an answer that may be cut off says so", async () => {
    const { calls, raw } = await run(BIRTHDAYS, { month: 1 }, service());
    expect(calls[0]!.query).toEqual({ month: "1" });
    expect(raw).toEqual({ items: [{ first_name: "Anna", last_name: "Beispiel", birth_day: 5, birth_month: 1 }], complete: true });
    for (const [count, complete] of [[49, true], [50, false], [51, true]] as const) {
      const listed = Array.from({ length: count }, () => ({ first_name: "A", last_name: "B", birth_day: 1, birth_month: 1 }));
      const next = await run(BIRTHDAYS, { days_ahead: 30 }, service({ [`GET member /members/by_club/${clubId}/birthdays`]: listed }));
      expect(next.calls[0]!.query).toEqual({ days_ahead: "30" });
      expect(next.result).toMatchObject({ items: listed, complete });
    }
  });

  test("statistics: whole club or one department of it, only known figures", async () => {
    const all = await run(STATISTICS, {}, service());
    expect(all.calls.map((call) => call.query)).toEqual([{ scope: "active" }]);
    expect(all.result).toMatchObject({ total_members: 120, members_without_birthdate: 4, department_distribution: [{ name: "Tennis", count: 40 }] });
    expect(all.result).not.toHaveProperty("future");
    const one = await run(STATISTICS, { department_id: departmentId, scope: "all" }, service());
    expect(one.calls.at(-1)!.query).toEqual({ scope: "all", department_id: departmentId });
    const foreign = service({ [`GET club /departments/by_dep_id/${departmentId}`]: { id: departmentId, club_id: otherClub } });
    expect((await failure(run(STATISTICS, { department_id: departmentId }, foreign))).code).toBe("TENANT_MISMATCH");
  });

  test("candidates: how sure and by what; an answer without the list is an error, not „no duplicate“", async () => {
    const { calls, raw } = await run(CANDIDATES, CALLS[CANDIDATES], service());
    expect(calls[0]!.body).toEqual({ first_name: "Anna", last_name: "Beispiel", birthdate: "1970-01-01" });
    expect(raw).toEqual([{ member_id: duplicateId, first_name: "Anna", last_name: "Beispiel", email: null, birthdate: "1970-01-01", confidence: "high", matched_by: "name_birthdate" }]);
    expect((await failure(run(CANDIDATES, CALLS[CANDIDATES], service({ [`POST member /members/by_club/${clubId}/match-candidates`]: {} })))).code).toBe("UPSTREAM_UNAVAILABLE");
  });
});

describe("merge a duplicate", () => {
  test("the preview names both entries, what moves, what is lost and what stays behind", async () => {
    const { prepared, calls, result } = await confirm(MERGE, pair, service());
    const text = prepared.safe_summary;
    expect(text).toContain("Anna Beispiel (ohne Konto, Eintritt 01.05.2010) geht in Anna Beispiel (mit Konto, Eintritt 03.02.2024) auf.");
    // Only what the kept entry lacks; the shared department is no news.
    expect(text).toContain("die dort fehlenden Angaben Anschrift, Ort; 2 Mitgliedszeiträume; die Abteilung „Tennis“; die Position „Kassier“;");
    expect(text).not.toContain("Hauptverein");
    // The same birth date on both sides is no loss, the other phone number is.
    expect(text).toContain("verloren gehen vom anderen: Telefonnummer.");
    // The member-service moves honors, groups and squad places since 0628bc25; no step of the merge asks the finance-service or the marketing-service.
    expect(text).toContain("; 2 Ehrungen; Gruppen, Mannschaftsplätze, Tags, Rollen, Zuständigkeiten im Verein und Einträge in Veranstaltungen, Aufgaben, Sitzungen, Buchungen und Turnieren.");
    expect(text).toContain("Nicht übernommen werden Beiträge im Finanzhub und die Zuständigkeit für Sponsoren.");
    expect(text).toContain("Der Eintrag ohne Konto wird danach gelöscht. Das lässt sich nicht rückgängig machen.");
    // Values stay out of the preview, only their names are in it.
    for (const hidden of ["Dorfstraße", "0123", "0999", "1970"]) expect(text).not.toContain(hidden);
    expect(prepared.affected).toEqual({ kind: "deletes", count: 1 });
    expect(bodyOf(calls)).toEqual({ source_member_id: duplicateId, target_member_id: keepId, reason: "manual-unregistered-registered-merge" });
    expect(result).toMatchObject({ status: "started", ...pair });
    expect(result.next_step).toContain("cai.member.02.show");
  });

  test("started is not finished, and an answer without an order is not started", async () => {
    expect((await confirm(MERGE, pair, service({ "POST member /members/merge": { ok: true } }))).result.status).toBe("unconfirmed");
  });

  test("the direction counts: without an account goes into with an account", async () => {
    const swapped = { duplicate_member_id: keepId, keep_member_id: duplicateId };
    const both = service({ [`GET member /members/${duplicateId}`]: member({ user_id: uid(16) }) });
    const none = service({ [`GET member /members/${keepId}`]: member({ id: keepId }) });
    expect((await failure(prepare(MERGE, swapped, service()))).detail).toBe("duplicate_has_account");
    expect((await failure(prepare(MERGE, pair, both))).detail).toBe("duplicate_has_account");
    expect((await failure(prepare(MERGE, pair, none))).detail).toBe("duplicate_target_without_account");
    // Without the field nobody can tell: that is no „ohne Konto“.
    const { user_id: _left, ...unknown } = duplicate;
    expect((await failure(prepare(MERGE, pair, service({ [`GET member /members/${duplicateId}`]: unknown })))).code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("an entry of another club or one that is gone or may not be read ends before the preview", async () => {
    for (const [answer, code] of [[{ ...duplicate, club_id: otherClub }, "TENANT_MISMATCH"], [denied("NOT_FOUND"), "NOT_FOUND"], [denied("PERMISSION_DENIED"), "PERMISSION_DENIED"]] as const) {
      for (const id of [duplicateId, keepId]) expect((await failure(prepare(MERGE, pair, service({ [`GET member /members/${id}`]: answer })))).code).toBe(code);
    }
  });

  test("positions, departments and honors that may not be read are not counted as none", async () => {
    const blind = service({
      [`GET member /member-position-assignments/by-member/${duplicateId}`]: denied("PERMISSION_DENIED"), [`GET club /departments/by_club/${clubId}`]: denied("PERMISSION_DENIED"),
      [`GET club /positions/by_club/${clubId}`]: denied("PERMISSION_DENIED"), [`GET member /honors/by-member/${duplicateId}`]: denied("PERMISSION_DENIED"),
    });
    const text = (await prepare(MERGE, pair, blind)).prepared.safe_summary;
    expect(text).toContain("; 1 Abteilung; Positionen; Ehrungen; Gruppen");
  });

  test("a change since the preview or a missing preview sends nothing", async () => {
    const { prepared } = await prepare(MERGE, pair, service());
    for (const [bound, answers, code] of [
      [prepared.bound, service({ [`GET member /members/${keepId}`]: { ...keep, address: "Neue Straße 2" } }), "CONFLICT"],
      [prepared.bound, service({ [`GET member /honors/by-member/${duplicateId}`]: [] }), "CONFLICT"],
      [undefined, service(), "CONFIRMATION_MISMATCH"],
    ] as const) {
      const { calls, client } = gateway(answers);
      const refused = await failure(K7_ACTION_HANDLERS[MERGE]!(K7_ACTION_SCHEMAS[MERGE].input.parse({ club_id: clubId, ...pair }) as JsonValue, context as never, client as never, bound as Json | undefined));
      expect({ code: refused.code, sent: writes(calls) }).toEqual({ code, sent: [] });
    }
  });

  test("the same departments and positions in another order are no change", async () => {
    const terms = `GET member /member-position-assignments/by-member/${duplicateId}`;
    const rows = [{ id: uid(50), position_id: positionId }, { id: uid(51), position_id: uid(17) }];
    const departments = [{ department_id: departmentId }, { department_id: uid(18) }];
    const at = (turn: boolean) => service({
      [terms]: turn ? [...rows].reverse() : rows,
      [`GET member /members/${duplicateId}`]: { ...duplicate, assignments: turn ? [...departments].reverse() : departments },
    });
    expect((await confirm(MERGE, pair, at(false), at(true))).result.status).toBe("started");
  });

  test("refusals of the service before the order say that nothing was changed", async () => {
    const roles = await failure(confirm(MERGE, pair, service({ "POST member /members/merge": denied("UPSTREAM_UNAVAILABLE", "MITGLIEDSROLLEN_NICHT_LESBAR: x") })));
    expect(roles).toMatchObject({ code: "CONFLICT", detail: "duplicate_roles_unreadable", nothingWritten: true });
    const tools = memberTools(service({ "POST member /members/merge": denied("PERMISSION_DENIED", "VEREINSHOHEIT_NUR_VEREINSROLLE: x") }), { manage_members: true });
    const refused = await failure(tools.execute(MERGE, pair, (await tools.preview(MERGE, pair))!.bound as Json));
    expect(refused).toMatchObject({ code: "PERMISSION_DENIED", detail: "duplicate_needs_club_role" });
    expect(refused.shown).toContain("wer in einer Rolle für den ganzen Verein selbst Rollen verwalten darf");
    expect(lines(tools.calls).at(-1)).toBe("POST member /members/merge");
  });

  test("everything filled on both sides still ends with the last sentence", async () => {
    const long = "Außerordentliche-Abteilung-mit-einem-besonders-langen-Namen-";
    const many = Array.from({ length: 30 }, (_, index) => uid(800 + index));
    const text = { email: "a", address: "a", postal_code: "a", city: "a", state: "a", country: "a", phone_number: "a", membership_status_id: "a", family_id: "a" };
    const answers = service({
      [`GET member /members/${duplicateId}`]: { ...duplicate, ...text, first_name: long, last_name: long, assignments: many.map((id) => ({ department_id: id })) },
      [`GET member /members/${keepId}`]: { ...keep, first_name: long, last_name: long, address: "b", postal_code: "b", city: "b", state: "b", country: "b" },
      [`GET club /departments/by_club/${clubId}`]: many.map((id) => ({ id, name: `${long}${id.slice(0, 8)}` })),
      [`GET club /positions/by_club/${clubId}`]: many.map((id) => ({ id, name: `${long}${id.slice(0, 8)}` })),
      [`GET member /member-position-assignments/by-member/${duplicateId}`]: many.map((id) => ({ id, position_id: id })),
    });
    expect((await prepare(MERGE, pair, answers)).prepared.safe_summary).toMatch(/Das lässt sich nicht rückgängig machen\.$/u);
  });
});
