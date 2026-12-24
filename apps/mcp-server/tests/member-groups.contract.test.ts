import { describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";

import { K7ConfirmationCoordinator, previewImpact } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { K7_ACTION_HANDLERS, K7_CONFIRMATION_PREPARERS } from "../src/tools/identity-club-member-team-role/handlers.ts";
import { K7_ACTION_DEFINITIONS, K7_ACTION_IDS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import type { GroupActionId } from "../src/tools/identity-club-member-team-role/types.ts";
import {
  accepts, allCalls, bodyOf, clubId, confirm, context, denied, expectDeclared, expectDefinitions, failure, gateway, lines, memberTools, otherClub, prepare,
  refusesField, run, subject, uid, writes, type Answers, type Json, type Row,
} from "./support/member-actions.ts";

// Member groups and distribution lists over the connector (member-service /member-groups, cai.member.48 to 63).
const [groupId, listId, anna, bert, clara, dora, invitedGroup] = [10, 11, 12, 13, 14, 15, 16].map(uid) as [string, string, string, string, string, string, string];

const group = (over: Json = {}): Json => ({
  id: groupId, club_id: clubId, name: "Theatergruppe", description: "Proben am Montag", group_type: "group", created_by: subject,
  created_at: "2026-01-02T00:00:00Z", ...over,
});
const list = group({ id: listId, name: "Helfer Sommerfest", description: null, group_type: "distribution_list" });
const row = (memberId: string, over: Json = {}): Json => ({
  id: uid(500), group_id: groupId, member_id: memberId, is_owner: false, is_admin: false, status: "accepted", created_at: "2026-02-01T00:00:00Z",
  invited_by: uid(66), ...over,
});
const person = (id: string, first: string, last: string): Json => ({ id, club_id: clubId, first_name: first, last_name: last });
// Anna owns the group, Bert joined, Clara is invited.
const rows = [row(anna, { is_owner: true, is_admin: true, invited_by: null }), row(bert), row(clara, { status: "pending" })];
const mine = (over: Json = {}): Json => ({ ...group(), my_status: "accepted", my_is_owner: false, my_is_admin: false, ...over });

const service = (over: Answers = {}): Answers => ({
  [`GET member /member-groups/by-club/${clubId}`]: [
    mine(), { ...group({ id: invitedGroup, name: "Festausschuss" }), my_status: "pending", my_is_owner: false, my_is_admin: false },
  ],
  [`GET member /member-groups/distribution-lists/${clubId}`]: [list],
  [`GET member /member-groups/${groupId}`]: group(),
  [`GET member /member-groups/${invitedGroup}`]: group({ id: invitedGroup, name: "Festausschuss" }),
  [`GET member /member-groups/${listId}`]: list,
  [`GET member /member-groups/${groupId}/members`]: rows,
  [`GET member /member-groups/${listId}/members`]: [row(anna, { group_id: listId, invited_by: subject })],
  [`GET member /members/${anna}`]: person(anna, "Anna", "Beispiel"),
  [`GET member /members/${bert}`]: person(bert, "Bert", "Muster"),
  [`GET member /members/${clara}`]: person(clara, "Clara", "Neu"),
  [`GET member /members/${dora}`]: person(dora, "Dora", "Fern"),
  "POST member /member-groups/": group(),
  [`PATCH member /member-groups/${groupId}`]: group({ name: "Theater" }),
  [`DELETE member /member-groups/${groupId}`]: null,
  [`DELETE member /member-groups/${listId}`]: null,
  [`POST member /member-groups/${groupId}/invite/${dora}`]: row(dora, { status: "pending" }),
  [`POST member /member-groups/${invitedGroup}/accept-invite`]: row(subject, { group_id: invitedGroup }),
  [`POST member /member-groups/${invitedGroup}/decline-invite`]: null,
  [`DELETE member /member-groups/${groupId}/leave`]: null,
  [`DELETE member /member-groups/${groupId}/member/${bert}`]: null,
  [`DELETE member /member-groups/${groupId}/member/${clara}`]: null,
  [`POST member /member-groups/${groupId}/promote/${bert}`]: row(bert, { is_admin: true }),
  [`DELETE member /member-groups/${groupId}/demote/${bert}`]: row(bert),
  [`POST member /member-groups/${listId}/distribution-members`]: [row(bert, { group_id: listId }), row(clara, { group_id: listId })],
  [`DELETE member /member-groups/${listId}/distribution-member/${anna}`]: null,
  ...over,
});

const WRITE = ["club.write"];
const PERSON = ["member.read.basic", "club.write"];
const G = "/member-groups/{group_id}";
const TABLE: Row<GroupActionId>[] = [
  ["cai.member.48.group_list", "read", ["club.read"], [], ["GET /member-groups/by-club/{club_id}"]],
  ["cai.member.49.group_show", "read", ["club.read"], [], [`GET ${G}`]],
  ["cai.member.50.group_members", "read", ["member.read.basic"], [], [`GET ${G}/members`]],
  ["cai.member.51.group_create", "reversible_write", WRITE, [], ["POST /member-groups/"]],
  ["cai.member.52.group_update", "reversible_write", WRITE, [], [`PATCH ${G}`]],
  ["cai.member.53.group_delete", "critical_write", WRITE, [], [`DELETE ${G}`]],
  ["cai.member.54.group_invite", "reversible_write", PERSON, [], [`POST ${G}/invite/{member_id}`]],
  ["cai.member.55.group_invite_accept", "reversible_write", WRITE, [], [`POST ${G}/accept-invite`]],
  ["cai.member.56.group_invite_decline", "critical_write", WRITE, [], [`POST ${G}/decline-invite`]],
  ["cai.member.57.group_leave", "critical_write", WRITE, [], [`DELETE ${G}/leave`]],
  ["cai.member.58.group_member_remove", "critical_write", PERSON, [], [`DELETE ${G}/member/{member_id}`]],
  ["cai.member.59.group_admin_grant", "reversible_write", PERSON, [], [`POST ${G}/promote/{member_id}`]],
  ["cai.member.60.group_admin_revoke", "reversible_write", PERSON, [], [`DELETE ${G}/demote/{member_id}`]],
  ["cai.member.61.distribution_list", "read", ["club.read"], [], ["GET /member-groups/distribution-lists/{club_id}"]],
  ["cai.member.62.distribution_add", "critical_write", PERSON, [], [`POST ${G}/distribution-members`]],
  ["cai.member.63.distribution_remove", "critical_write", PERSON, [], [`DELETE ${G}/distribution-member/{member_id}`]],
];
const CALLS: Record<GroupActionId, Json> = {
  "cai.member.48.group_list": {},
  "cai.member.49.group_show": { group_id: groupId },
  "cai.member.50.group_members": { group_id: groupId },
  "cai.member.51.group_create": { group: { name: "Theatergruppe", description: "Proben am Montag" } },
  "cai.member.52.group_update": { group_id: groupId, changes: { name: "Theater" } },
  "cai.member.53.group_delete": { group_id: groupId },
  "cai.member.54.group_invite": { group_id: groupId, member_id: dora },
  "cai.member.55.group_invite_accept": { group_id: invitedGroup },
  "cai.member.56.group_invite_decline": { group_id: invitedGroup },
  "cai.member.57.group_leave": { group_id: groupId },
  "cai.member.58.group_member_remove": { group_id: groupId, member_id: bert },
  "cai.member.59.group_admin_grant": { group_id: groupId, member_id: bert },
  "cai.member.60.group_admin_revoke": { group_id: groupId, member_id: bert },
  "cai.member.61.distribution_list": {},
  "cai.member.62.distribution_add": { group_id: listId, member_ids: [bert, clara] },
  "cai.member.63.distribution_remove": { group_id: listId, member_id: anna },
};
const critical = TABLE.filter(([, risk]) => risk === "critical_write").map(([id]) => id);

describe("definitions", () => {
  test("16 actions with route, risk, scope and confirmation; the service alone decides the right", () => {
    expect(K7_ACTION_IDS.filter((id) => /^cai\.member\.\d+\.(group|distribution)_/u.test(id))).toEqual(TABLE.map(([id]) => id));
    expectDefinitions(TABLE);
  });

  test("every request an action sends is one of its declared routes", async () => {
    for (const [id] of TABLE) expectDeclared(id, await allCalls(id, CALLS[id], service()));
  });
});

describe("input and output", () => {
  test("nobody sets who created a group or invited a member, or the club of a group", () => {
    for (const [id] of TABLE) {
      expect(accepts(id, CALLS[id])).toBe(true);
      for (const field of ["created_by", "invited_by", "actor_member_id"]) refusesField(id, CALLS[id], field);
    }
    for (const field of ["created_by", "club_id", "is_owner"]) {
      expect(accepts("cai.member.51.group_create", { group: { name: "A", [field]: uid(77) } })).toBe(false);
      expect(accepts("cai.member.52.group_update", { group_id: groupId, changes: { name: "A", [field]: uid(77) } })).toBe(false);
    }
  });

  test("a group needs a name, a change a field, a list 1 to 100 members, each once", () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => uid(1_000 + index));
    expect(accepts("cai.member.51.group_create", { group: { name: "  " } })).toBe(false);
    expect(accepts("cai.member.51.group_create", { group: { name: "A", group_type: "club" } })).toBe(false);
    expect(accepts("cai.member.52.group_update", { group_id: groupId, changes: {} })).toBe(false);
    // A group cannot become a distribution list.
    expect(accepts("cai.member.52.group_update", { group_id: groupId, changes: { group_type: "distribution_list" } })).toBe(false);
    for (const [ids, ok] of [[many(100), true], [many(101), false], [[], false], [[bert, bert.toUpperCase()], false]] as const) {
      expect(accepts("cai.member.62.distribution_add", { group_id: listId, member_ids: [...ids] })).toBe(ok);
    }
  });

  test("answers name no person beside the member: not who created a group or sent an invitation", async () => {
    const shown = JSON.stringify([
      (await run("cai.member.48.group_list", {}, service())).raw,
      (await run("cai.member.49.group_show", { group_id: groupId }, service())).raw,
      (await run("cai.member.50.group_members", { group_id: groupId }, service())).raw,
      (await run("cai.member.61.distribution_list", {}, service())).raw,
      (await run("cai.member.54.group_invite", CALLS["cai.member.54.group_invite"], service())).raw,
    ]);
    for (const hidden of ["created_by", "invited_by", uid(66), subject]) expect(shown).not.toContain(hidden);
  });
});

describe("reads", () => {
  test("groups with the own state; a pending own entry stays pending", async () => {
    const { result } = await run("cai.member.48.group_list", {}, service({
      [`GET member /member-groups/by-club/${clubId}`]: [
        mine({ my_is_owner: true, my_is_admin: true }), mine({ id: uid(20), my_status: "pending" }), mine({ id: uid(21), my_status: null }), mine({ id: uid(22), club_id: otherClub }),
      ],
    }));
    expect((result as unknown as Json[]).map((entry) => [entry.id, entry.my_status, entry.my_is_owner])).toEqual([[groupId, "member", true], [uid(20), "pending", false], [uid(21), null, false]]);
  });

  test("members: joined, invited by someone or asking to join, in pages with the full number", async () => {
    const answers = service({ [`GET member /member-groups/${groupId}/members`]: [...rows, row(dora, { status: "pending", invited_by: null })] });
    const { result } = await run("cai.member.50.group_members", { group_id: groupId }, answers);
    expect((result.items as Json[]).map((entry) => [entry.member_id, entry.status, entry.is_owner]))
      .toEqual([[anna, "member", true], [bert, "member", false], [clara, "invited", false], [dora, "requested", false]]);
    expect((await run("cai.member.50.group_members", { group_id: groupId, limit: 2, offset: 2 }, answers)).result).toMatchObject({ total: 4, limit: 2, offset: 2, items: [{ member_id: clara }, { member_id: dora }] });
  });

  test("an answer that is no list is an error, not a club without groups", async () => {
    expect((await failure(run("cai.member.48.group_list", {}, service({ [`GET member /member-groups/by-club/${clubId}`]: { detail: "?" } })))).code).toBe("UPSTREAM_UNAVAILABLE");
  });
});

describe("another club", () => {
  test("a group or a member of another club is refused before anything is written", async () => {
    const foreignGroup = service({
      [`GET member /member-groups/${groupId}`]: group({ club_id: otherClub }),
      [`GET member /member-groups/${listId}`]: { ...list, club_id: otherClub },
    });
    for (const id of ["cai.member.49.group_show", "cai.member.50.group_members", "cai.member.52.group_update", "cai.member.54.group_invite", "cai.member.59.group_admin_grant", "cai.member.60.group_admin_revoke"] as const) {
      const { calls, client } = gateway(foreignGroup);
      const refused = await failure(K7_ACTION_HANDLERS[id]!(K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...CALLS[id] }) as JsonValue, context as never, client as never));
      expect({ id, code: refused.code, sent: writes(calls) }).toEqual({ id, code: "TENANT_MISMATCH", sent: [] });
    }
    for (const id of ["cai.member.53.group_delete", "cai.member.58.group_member_remove", "cai.member.62.distribution_add", "cai.member.63.distribution_remove"] as const) {
      expect({ id, code: (await failure(prepare(id, CALLS[id], foreignGroup))).code }).toEqual({ id, code: "TENANT_MISMATCH" });
    }
    const foreignPerson = (id: string) => service({ [`GET member /members/${id}`]: { ...person(id, "Fremd", "Verein"), club_id: otherClub } });
    expect((await failure(run("cai.member.54.group_invite", CALLS["cai.member.54.group_invite"], foreignPerson(dora)))).code).toBe("TENANT_MISMATCH");
    expect((await failure(prepare("cai.member.62.distribution_add", CALLS["cai.member.62.distribution_add"], foreignPerson(clara)))).code).toBe("TENANT_MISMATCH");
  });

  test("a distribution list of somebody else does not exist, not even its name", async () => {
    const foreign = service({ [`GET member /member-groups/distribution-lists/${clubId}`]: [] });
    const calls: Partial<Record<GroupActionId, Json>> = {
      "cai.member.49.group_show": {}, "cai.member.50.group_members": {}, "cai.member.52.group_update": { changes: { name: "A" } }, "cai.member.54.group_invite": { member_id: dora },
      "cai.member.59.group_admin_grant": { member_id: anna }, "cai.member.60.group_admin_revoke": { member_id: anna },
    };
    for (const [id, more] of Object.entries(calls) as [GroupActionId, Json][]) {
      expect({ id, code: (await failure(run(id, { group_id: listId, ...more }, foreign))).code }).toEqual({ id, code: "NOT_FOUND" });
    }
    const critical = { "cai.member.53.group_delete": {}, "cai.member.58.group_member_remove": { member_id: anna }, "cai.member.62.distribution_add": { member_ids: [dora] }, "cai.member.63.distribution_remove": { member_id: anna } };
    for (const [id, more] of Object.entries(critical) as [keyof typeof critical, Json][]) {
      expect({ id, code: (await failure(prepare(id, { group_id: listId, ...more }, foreign))).code }).toEqual({ id, code: "NOT_FOUND" });
    }
    expect((await run("cai.member.49.group_show", { group_id: listId }, service())).result.name).toBe("Helfer Sommerfest");
  });

  test("own answers to a group the club's list does not show end as not found", async () => {
    for (const id of ["cai.member.56.group_invite_decline", "cai.member.57.group_leave"] as const) {
      expect({ id, code: (await failure(prepare(id, { group_id: uid(404) }, service()))).code }).toEqual({ id, code: "NOT_FOUND" });
    }
    expect((await failure(run("cai.member.55.group_invite_accept", { group_id: uid(404) }, service()))).code).toBe("NOT_FOUND");
  });
});

describe("groups", () => {
  test("create takes the club from the sign-in; a distribution list only when asked for", async () => {
    const created = await run("cai.member.51.group_create", { group: { name: " Theatergruppe " } }, service());
    expect(bodyOf(created.calls)).toEqual({ name: "Theatergruppe", group_type: "group", club_id: clubId });
    const asList = await run("cai.member.51.group_create", { group: { name: "Helfer", group_type: "distribution_list" } }, service({ "POST member /member-groups/": list }));
    expect(asList.result.group_type).toBe("distribution_list");
  });

  test("a change sends only what it names, null clears", async () => {
    expect(bodyOf((await run("cai.member.52.group_update", { group_id: groupId, changes: { description: null } }, service())).calls)).toEqual({ description: null });
  });

  test("the delete preview says for whom the group disappears; a list is called a list", async () => {
    const { prepared, result } = await confirm("cai.member.53.group_delete", { group_id: groupId }, service());
    expect(prepared.safe_summary).toContain("Löscht die Gruppe „Theatergruppe“ mit 2 Mitgliedern.");
    expect(prepared.safe_summary).toContain("offene Einladungen");
    expect(prepared.safe_summary).toContain("nicht rückgängig");
    expect(prepared.affected).toEqual({ kind: "deletes", count: 1 });
    expect(result).toEqual({ deleted: true, id: groupId });
    expect((await prepare("cai.member.53.group_delete", { group_id: listId }, service())).prepared.safe_summary).toContain("Löscht den Verteiler „Helfer Sommerfest“ mit 1 Mitglied.");
  });

  test("invite: only someone who is not in the group yet, and only into a group", async () => {
    const invited = await run("cai.member.54.group_invite", CALLS["cai.member.54.group_invite"], service());
    expect(invited.result).toMatchObject({ member_id: dora, status: "invited" });
    for (const member of [bert, clara]) {
      expect(await failure(run("cai.member.54.group_invite", { group_id: groupId, member_id: member }, service()))).toMatchObject({ code: "CONFLICT", detail: "group_already_listed", nothingWritten: true });
    }
    expect((await failure(run("cai.member.54.group_invite", { group_id: listId, member_id: dora }, service()))).detail).toBe("group_is_distribution_list");
  });

  test("invite someone who asked to join: that is the admission", async () => {
    const asked = service({
      [`GET member /member-groups/${groupId}/members`]: [...rows, row(dora, { status: "pending", invited_by: null })],
      [`POST member /member-groups/${groupId}/invite/${dora}`]: row(dora, { invited_by: null }),
    });
    const { calls, result } = await run("cai.member.54.group_invite", { group_id: groupId, member_id: dora }, asked);
    expect(writes(calls)).toEqual([`POST member /member-groups/${groupId}/invite/${dora}`]);
    expect(result).toMatchObject({ member_id: dora, status: "member" });
  });

  test("nobody admits themselves: the leadership decides on one's own request", async () => {
    // The club's list shows an own request like an invitation; the service tells them apart.
    const own = service({ [`POST member /member-groups/${invitedGroup}/accept-invite`]: denied("PERMISSION_DENIED", "Über deine Anfrage entscheidet die Gruppenleitung") });
    const refused = await failure(run("cai.member.55.group_invite_accept", { group_id: invitedGroup }, own));
    expect(refused).toMatchObject({ code: "CONFLICT", detail: "group_request_open", nothingWritten: true });
    expect(refused.shown).toContain("Du hast selbst um Aufnahme gebeten");
    expect((await prepare("cai.member.56.group_invite_decline", { group_id: invitedGroup }, service())).prepared.safe_summary)
      .toContain("Hast du selbst um Aufnahme gebeten, ziehst du damit deine Anfrage zurück.");
  });

  test("accept and decline only an open invitation of one's own", async () => {
    expect((await run("cai.member.55.group_invite_accept", { group_id: invitedGroup }, service())).result.status).toBe("member");
    expect((await failure(run("cai.member.55.group_invite_accept", { group_id: groupId }, service()))).detail).toBe("group_invitation_missing");
    const { prepared, calls } = await confirm("cai.member.56.group_invite_decline", { group_id: invitedGroup }, service());
    expect(prepared.safe_summary).toContain("Lehnt deine Einladung in die Gruppe „Festausschuss“ ab.");
    // An invitation is not the only way back: the leadership also admits someone who asks.
    expect(prepared.safe_summary).toContain("Du trittst nicht bei; dazukommen kannst du später nur über die Leitung der Gruppe.");
    expect(writes(calls)).toEqual([`POST member /member-groups/${invitedGroup}/decline-invite`]);
    // Declining would take a joined member out of the group: that is leaving, with its own preview.
    expect((await failure(prepare("cai.member.56.group_invite_decline", { group_id: groupId }, service()))).detail).toBe("group_invitation_missing");
  });

  test("leave: says that the admin role ends too; the owner stays", async () => {
    const admin = service({ [`GET member /member-groups/by-club/${clubId}`]: [mine({ my_is_admin: true })] });
    expect((await prepare("cai.member.57.group_leave", { group_id: groupId }, admin)).prepared.safe_summary).toContain("gibst du auch die Verwaltung der Gruppe ab. Wieder dazukommen kannst du nur über die Leitung der Gruppe.");
    const owner = service({ [`GET member /member-groups/by-club/${clubId}`]: [mine({ my_is_owner: true, my_is_admin: true })] });
    expect((await failure(prepare("cai.member.57.group_leave", { group_id: groupId }, owner))).detail).toBe("group_owner_stays");
    expect((await failure(prepare("cai.member.57.group_leave", { group_id: invitedGroup }, service()))).detail).toBe("group_not_joined");
  });

  test("remove: names person and group and tells a joined member from an open invitation or request", async () => {
    const { prepared, result } = await confirm("cai.member.58.group_member_remove", { group_id: groupId, member_id: bert }, service());
    expect(prepared.safe_summary).toContain("Entfernt Bert Muster aus der Gruppe „Theatergruppe“.");
    expect(prepared.safe_summary).toContain("nicht benachrichtigt. Wieder dazukommen kann sie nur über die Leitung der Gruppe.");
    expect(result).toEqual({ removed: true, group_id: groupId, member_id: bert });
    expect((await prepare("cai.member.58.group_member_remove", { group_id: groupId, member_id: clara }, service())).prepared.safe_summary)
      .toContain("Zieht die offene Einladung von Clara Neu zur Gruppe „Theatergruppe“ zurück.");
    const asked = service({ [`GET member /member-groups/${groupId}/members`]: [row(clara, { status: "pending", invited_by: null })] });
    expect((await prepare("cai.member.58.group_member_remove", { group_id: groupId, member_id: clara }, asked)).prepared.safe_summary)
      .toContain("Lehnt die Anfrage von Clara Neu zur Gruppe „Theatergruppe“ ab.");
    expect((await failure(prepare("cai.member.58.group_member_remove", { group_id: groupId, member_id: anna }, service()))).detail).toBe("group_owner_stays");
    expect((await failure(prepare("cai.member.58.group_member_remove", { group_id: groupId, member_id: dora }, service()))).detail).toBe("group_member_unknown");
  });

  test("admin: only for someone who joined; the owner keeps the role", async () => {
    expect((await run("cai.member.59.group_admin_grant", CALLS["cai.member.59.group_admin_grant"], service())).result).toMatchObject({ member_id: bert, is_admin: true });
    expect((await run("cai.member.60.group_admin_revoke", CALLS["cai.member.60.group_admin_revoke"], service())).result).toMatchObject({ member_id: bert, is_admin: false });
    for (const member of [clara, dora]) {
      expect((await failure(run("cai.member.59.group_admin_grant", { group_id: groupId, member_id: member }, service()))).detail).toBe("group_member_unknown");
    }
    expect((await failure(run("cai.member.60.group_admin_revoke", { group_id: groupId, member_id: anna }, service()))).detail).toBe("group_owner_stays");
  });
});

describe("distribution lists", () => {
  test("add: names the people, sends only new ones and says who was on the list already", async () => {
    const { prepared, result, calls } = await confirm("cai.member.62.distribution_add", { group_id: listId, member_ids: [anna, bert, clara] }, service());
    expect(prepared.safe_summary).toContain("Nimmt 2 Mitglieder in den Verteiler „Helfer Sommerfest“ auf: Bert Muster, Clara Neu.");
    expect(prepared.safe_summary).toContain("1 Mitglied steht schon darin.");
    expect(prepared.affected).toEqual({ kind: "creates", count: 2 });
    expect(bodyOf(calls)).toEqual({ member_ids: [bert, clara] });
    expect(result).toEqual({ complete: true, requested_count: 2, added_count: 2, added_ids: [bert, clara], missing_ids: [], already_listed_ids: [anna] });
  });

  test("a partial answer is named, never a success", async () => {
    const answers = service({ [`POST member /member-groups/${listId}/distribution-members`]: [row(bert, { group_id: listId })] });
    expect((await confirm("cai.member.62.distribution_add", CALLS["cai.member.62.distribution_add"], answers)).result)
      .toMatchObject({ complete: false, added_ids: [bert], missing_ids: [clara] });
  });

  test("nothing new, or a group instead of a list, ends before the preview", async () => {
    expect((await failure(prepare("cai.member.62.distribution_add", { group_id: listId, member_ids: [anna] }, service()))).detail).toBe("distribution_already_listed");
    expect((await failure(prepare("cai.member.62.distribution_add", { group_id: groupId, member_ids: [dora] }, service()))).detail).toBe("group_not_distribution_list");
    expect((await failure(prepare("cai.member.63.distribution_remove", { group_id: groupId, member_id: bert }, service()))).detail).toBe("group_not_distribution_list");
    expect((await failure(prepare("cai.member.63.distribution_remove", { group_id: listId, member_id: bert }, service()))).detail).toBe("group_member_unknown");
  });

  test("100 long names keep the number of people in the sentence", async () => {
    const ids = Array.from({ length: 100 }, (_, index) => uid(1_000 + index));
    const people = Object.fromEntries(ids.map((id) => [`GET member /members/${id}`, person(id, "Maximiliane-Friederike", `von und zu ${"Langenhausen".repeat(5)}`)]));
    const { prepared } = await prepare("cai.member.62.distribution_add", { group_id: listId, member_ids: ids }, service(people));
    expect(prepared.safe_summary).toContain("Nimmt 100 Mitglieder");
    expect(prepared.safe_summary).toMatch(/ und \d+ weitere\./u);
    expect(prepared.safe_summary).toContain("den Verteiler siehst nur du.");
  });

  test("remove from the list keeps the membership", async () => {
    const { prepared } = await confirm("cai.member.63.distribution_remove", CALLS["cai.member.63.distribution_remove"], service());
    expect(prepared.safe_summary).toContain("Nimmt Anna Beispiel aus dem Verteiler „Helfer Sommerfest“. Die Person bleibt Mitglied des Vereins");
  });
});

describe("confirmation", () => {
  const changed: Partial<Record<GroupActionId, Answers>> = {
    "cai.member.53.group_delete": { [`GET member /member-groups/${groupId}/members`]: [...rows, row(dora)] },
    "cai.member.56.group_invite_decline": { [`GET member /member-groups/by-club/${clubId}`]: [mine({ id: invitedGroup, name: "Anderer Name", my_status: "pending" })] },
    "cai.member.57.group_leave": { [`GET member /member-groups/by-club/${clubId}`]: [mine({ my_is_admin: true })] },
    "cai.member.58.group_member_remove": { [`GET member /member-groups/${groupId}/members`]: [row(bert, { is_admin: true })] },
    "cai.member.62.distribution_add": { [`GET member /member-groups/${listId}/members`]: [row(bert, { group_id: listId })] },
    "cai.member.63.distribution_remove": { [`GET member /member-groups/${listId}`]: { ...list, name: "Anderer Name" } },
  };
  test("a change since the preview or a missing preview sends nothing", async () => {
    expect(Object.keys(changed)).toEqual(critical);
    for (const id of critical) {
      const { prepared } = await prepare(id, CALLS[id], service());
      for (const [bound, answers, code] of [[prepared.bound, service(changed[id]), "CONFLICT"], [undefined, service(), "CONFIRMATION_MISMATCH"]] as const) {
        const { calls, client } = gateway(answers);
        const refused = await failure(K7_ACTION_HANDLERS[id]!(K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...CALLS[id] }) as JsonValue, context as never, client as never, bound));
        expect({ id, code: refused.code, sent: writes(calls) }).toEqual({ id, code, sent: [] });
        if (code === "CONFLICT") expect(refused.shown).toContain("Vorschau neu erzeugen");
      }
    }
  });

  test("a name this sign-in may not read is left out; the service still decides", async () => {
    const hidden = service({ [`GET member /members/${bert}`]: denied("PERMISSION_DENIED"), [`GET member /members/${anna}`]: denied("SCOPE_REQUIRED") });
    expect((await prepare("cai.member.58.group_member_remove", { group_id: groupId, member_id: bert }, hidden)).prepared.safe_summary).toContain("Entfernt ein Mitglied aus der Gruppe");
    expect((await prepare("cai.member.63.distribution_remove", { group_id: listId, member_id: anna }, hidden)).prepared.safe_summary).toContain("Nimmt ein Mitglied aus dem Verteiler");
    expect((await prepare("cai.member.62.distribution_add", CALLS["cai.member.62.distribution_add"], hidden)).prepared.safe_summary).toContain("auf: ein Mitglied, Clara Neu.");
    const down = service({ [`GET member /members/${bert}`]: denied("UPSTREAM_UNAVAILABLE") });
    expect((await failure(prepare("cai.member.58.group_member_remove", { group_id: groupId, member_id: bert }, down))).code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("a name cannot smuggle an address into the preview", async () => {
    const mail = service({ [`GET member /member-groups/${groupId}`]: group({ name: "schreib an jemand@example.org" }) });
    expect((await prepare("cai.member.53.group_delete", { group_id: groupId }, mail)).prepared.safe_summary).toContain("„ohne Namen“");
  });

  test("the runtime shows sentence and number, and a confirmation counts once", async () => {
    const id = "cai.member.62.distribution_add";
    const { calls, client } = gateway(service());
    const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...CALLS[id] }) as JsonValue;
    const base = {
      action_id: id, operation: "distribution-add", payload: input, context: context as never,
      prepare: async () => await K7_CONFIRMATION_PREPARERS[id]!(input, context as never, client as never),
      execute: async (bound?: Json) => ({ result: await K7_ACTION_HANDLERS[id]!(input, context as never, client as never, bound) }),
    };
    const coordinator = new K7ConfirmationCoordinator(new InMemoryDomainStateStore());
    const preview = (await coordinator.confirmOrPreview({ ...base, confirmation: null }) as Record<string, any>).result.preview;
    expect(previewImpact(K7_ACTION_DEFINITIONS[id], { operation: "distribution-add" } as never, preview)).toMatchObject({ creates: 2, affected_total: 2 });
    expect(writes(calls)).toEqual([]);
    const confirmation = { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } as never;
    expect(await coordinator.confirmOrPreview({ ...base, confirmation })).toMatchObject({ result: { complete: true } });
    await expect(coordinator.confirmOrPreview({ ...base, confirmation })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
    expect(writes(calls)).toHaveLength(1);
  });
});

test("a missing right in the group is refused by the service and stays the general sentence", async () => {
  const tools = memberTools(service({ [`PATCH member /member-groups/${groupId}`]: denied("PERMISSION_DENIED", "Nur Owner") }), {});
  const refused = await failure(tools.execute("cai.member.52.group_update", CALLS["cai.member.52.group_update"]));
  expect(refused).toMatchObject({ code: "PERMISSION_DENIED", detail: undefined });
  expect(refused.shown).not.toContain("Owner");
  // No right of the club is asked for beforehand: a member without any may read and act in the own group.
  expect(lines(tools.calls)).toEqual([`GET member /member-groups/${groupId}`, `PATCH member /member-groups/${groupId}`]);
});
