import { describe, expect, test } from "bun:test";

import { createConnectorError, isConnectorError, type JsonValue } from "@comvenio/connector-contracts";

import { K7ConfirmationCoordinator, previewImpact, writesNothing } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K7_ACTION_HANDLERS, K7_CONFIRMATION_PREPARERS } from "../src/tools/identity-club-member-team-role/handlers.ts";
import { K7_ACTION_DEFINITIONS, K7_ACTION_IDS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import type { HonorActionId } from "../src/tools/identity-club-member-team-role/types.ts";
import { containsSensitiveRawValue } from "../src/widgets/confirmation/projector.ts";

// Honors of a club over the connector (member-service /honors, cai.member.22 to 47).
const uid = (n: number) => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;
const clubId = uid(1);
const otherClub = uid(2);
const subject = uid(3);
const [chainId, ruleId, memberId, member2, eventId, planningId, departmentId, positionId, fileId] =
  [10, 11, 12, 13, 14, 15, 16, 17, 18].map(uid) as [string, string, string, string, string, string, string, string, string];
const [openId, open2, awardedId, foreignId] = [30, 31, 32, 39].map(uid) as [string, string, string, string];
const context = { club_id: clubId, subject_id: subject, request_id: uid(99), timezone: "Europe/Berlin" };

type Call = { method: string; service: string; path: string; body?: JsonValue };
type Json = Record<string, JsonValue>;
type Answers = Record<string, JsonValue | (() => JsonValue)>;

const honor = (over: Json = {}): Json => ({
  id: openId, club_id: clubId, member_id: memberId, honor_type: "MEMBERSHIP_ANNIVERSARY", title: "25 Jahre", description: null,
  milestone_years: 25, due_date: "2026-05-01", honored_at: null, honored_by: null, notes: null, honor_chain_id: chainId,
  honor_rule_id: ruleId, department_id: null, certificate_file_id: null, certificate_job_id: "job-1", invitation_file_id: null,
  created_by: subject, created_at: "2026-01-01T00:00:00Z", is_active: true, ...over,
});
const openHonor = honor();
const openHonor2 = honor({ id: open2, member_id: member2, title: "40 Jahre", certificate_file_id: fileId });
const awardedHonor = honor({ id: awardedId, title: "10 Jahre", honored_at: "2020-05-01T12:00:00Z", honored_by: subject });
const rule: Json = {
  id: ruleId, club_id: clubId, honor_chain_id: chainId, name: "Silber", description: null, min_years: 25, sort_order: 0,
  award_mode: "AUTOMATIC", certificate_mode: "NONE", created_at: "2026-01-01T00:00:00Z", is_active: true,
};
const chain: Json = {
  id: chainId, club_id: clubId, name: "Mitgliedschaft", honor_type: "MEMBERSHIP_ANNIVERSARY", department_id: null, sort_order: 0,
  signature_slots: null, created_at: "2026-01-01T00:00:00Z", is_active: true, rules: [rule],
};
const planning: Json = {
  id: planningId, club_id: clubId, event_id: eventId, title: "Ehrungsabend", event_title: "Jahreshauptversammlung",
  event_start_time: "2026-03-13T18:00:00Z", event_end_time: "2026-03-13T21:00:00Z", status: "PLANNED", notes: null,
  invitation_overrides: { sender_name: "Vorstand", body_template: "Liebe/r {{MEMBER_NAME}}", internal: { a: 1 } }, invitation_department_id: null,
  items: [openId, open2, awardedId].map((id) => ({ member_honor_id: id, sort_order: 0, certificate_status: "OPEN", task_status: "OPEN" })),
  honor_count: 3, pending_count: 2, completed_count: 1, certificate_count: 1, created_by: subject,
};
const due = (over: Json = {}): Json => ({
  member_id: memberId, member_first_name: "Anna", member_last_name: "Beispiel", member_birthdate: "1970-01-01", member_joined_at: "2001-05-01",
  honor_chain_id: chainId, honor_chain_name: "Mitgliedschaft", honor_rule_id: ruleId, honor_rule_name: "Silber", honor_type: "MEMBERSHIP_ANNIVERSARY",
  milestone_years: 25, due_date: "2026-05-01", department_id: null, already_honored: false, existing_honor_id: null, ...over,
});

/** The service as the actions see it: the club's own objects, one of each. */
const service = (over: Answers = {}): Answers => ({
  [`GET member /honors/by-club/${clubId}`]: [openHonor, openHonor2, awardedHonor],
  [`GET member /honors/by-member/${memberId}`]: [openHonor, awardedHonor],
  [`GET member /honors/by-member/${memberId}/confirmed`]: [awardedHonor],
  [`GET member /honors/${openId}`]: openHonor,
  [`GET member /honors/chains/by-club/${clubId}`]: [chain],
  [`GET member /honors/chains/${chainId}`]: chain,
  [`GET member /honors/rules/by-club/${clubId}`]: [rule],
  [`GET member /honors/rules/by-chain/${chainId}`]: [rule],
  [`GET member /honors/plannings/by-club/${clubId}`]: [planning],
  [`GET member /honors/plannings/${planningId}`]: planning,
  [`GET member /members/${memberId}`]: { id: memberId, club_id: clubId, first_name: "Anna", last_name: "Beispiel" },
  [`GET member /members/${member2}`]: { id: member2, club_id: clubId, first_name: "Bert", last_name: "Muster" },
  [`GET event /events/${eventId}`]: { id: eventId, club_id: clubId, title: "Jahreshauptversammlung", start_time: "2026-03-13T18:00:00Z", end_time: null },
  [`GET club /departments/by_dep_id/${departmentId}`]: { id: departmentId, club_id: clubId },
  [`GET club /positions/${positionId}`]: { id: positionId, club_id: clubId },
  [`GET content /files/${fileId}`]: { id: fileId, club_id: clubId },
  "POST member /honors/chains": chain,
  [`PATCH member /honors/chains/${chainId}`]: chain,
  [`DELETE member /honors/chains/${chainId}`]: null,
  "POST member /honors/rules": rule,
  [`PATCH member /honors/rules/${ruleId}`]: rule,
  [`DELETE member /honors/rules/${ruleId}`]: null,
  "POST member /honors/": openHonor,
  [`PATCH member /honors/${openId}`]: openHonor,
  [`PATCH member /honors/${awardedId}`]: awardedHonor,
  "POST member /honors/bulk-delete": { deleted_count: 2, honor_ids: [openId, open2] },
  "POST member /honors/bulk-mark-honored": [openHonor, openHonor2].map((entry) => ({ ...entry, honored_at: "2026-03-13T21:00:00Z" })),
  "POST member /honors/compute-due": { cutoff_date: "2026-12-31", total_due: 1, results: [due()] },
  "POST member /honors/create-from-due": [openHonor],
  "POST member /honors/plannings": planning,
  [`PATCH member /honors/plannings/${planningId}`]: { ...planning, status: "COMPLETED" },
  [`DELETE member /honors/plannings/${planningId}`]: null,
  "POST member /honors/start-certificate-job": { job_id: "job-2", total_honors: 2, message: "ok" },
  "POST member /honors/start-invitation-job": { job_id: "job-3", total_honors: 2, message: "ok" },
  "POST member /honors/bulk-delete-certificates": { deleted_count: 1, honor_ids: [open2] },
  "POST member /honors/bulk-delete-invitations": { deleted_count: 1, honor_ids: [open2] },
  ...over,
});

/** The content-service after the deletion of the file. */
const fileGone = service({ [`GET content /files/${fileId}`]: () => { throw createConnectorError({ code: "NOT_FOUND", message: "x", request_id: uid(99), retryable: false }); } });

function gateway(answers: Answers) {
  const calls: Call[] = [];
  return {
    calls,
    client: {
      request: async (call: Call) => {
        calls.push(call);
        const key = `${call.method} ${call.service} ${call.path}`;
        if (!Object.hasOwn(answers, key)) throw new Error(`unexpected call ${key}`);
        const answer = answers[key]!;
        return structuredClone(typeof answer === "function" ? answer() : answer);
      },
    },
  };
}
const lines = (calls: Call[]) => calls.map((call) => `${call.method} ${call.service} ${call.path}`);
const writes = (calls: Call[]) => lines(calls.filter((call) => call.method !== "GET" && !call.path.endsWith("/compute-due")));

async function prepare(id: HonorActionId, raw: Json, answers: Answers = service()) {
  const { calls, client } = gateway(answers);
  const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...raw }) as JsonValue;
  const prepared = (await K7_CONFIRMATION_PREPARERS[id]!(input, context as never, client as never))!;
  expect(prepared.safe_summary.length).toBeLessThanOrEqual(1_000);
  expect(containsSensitiveRawValue(prepared.safe_summary)).toBe(false);
  expect(writes(calls)).toEqual([]);
  return { calls, prepared };
}
async function run(id: HonorActionId, raw: Json, answers: Answers = service(), bound?: Json) {
  const { calls, client } = gateway(answers);
  const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...raw }) as JsonValue;
  const answer = await K7_ACTION_HANDLERS[id]!(input, context as never, client as never, bound);
  return { calls, result: K7_ACTION_SCHEMAS[id].output.parse(answer) as Json, raw: answer };
}
/** Preview and confirmation as the runtime runs them: the handler gets what the preview bound. */
async function confirm(id: HonorActionId, raw: Json, answers: Answers = service(), atConfirm: Answers = answers) {
  const { prepared } = await prepare(id, raw, answers);
  return { prepared, ...(await run(id, raw, atConfirm, prepared.bound)) };
}
async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (!isConnectorError(error)) throw error;
    const answer = publicToolError({ ...context, scopes: WRITE } as never, "https://example.invalid", error, "write");
    return { code: error.code, detail: error.detail, shown: (answer.content[0] as { text: string }).text };
  }
  throw new Error("not refused");
}
const denied = (code: "PERMISSION_DENIED" | "NOT_FOUND" | "UPSTREAM_UNAVAILABLE") => () => {
  throw createConnectorError({ code, message: "abgelehnt", request_id: context.request_id, retryable: false });
};

const MANAGE = ["manage_honors"];
const READ_ANY = ["manage_honors", "view_members"];
const DETAILS = ["member.read.details"];
const WRITE = ["member.read.details", "admin.write"];
type Row = [HonorActionId, "read" | "reversible_write" | "critical_write", string[], string[], string[], string[]];
// id, risk, scopes, all_of, any_of, the routes that act (without preflights)
const TABLE: Row[] = [
  ["cai.member.22.honor_chain_list", "read", ["member.read.basic"], [], READ_ANY, ["GET /honors/chains/by-club/{club_id}"]],
  ["cai.member.23.honor_chain_show", "read", ["member.read.basic"], [], READ_ANY, ["GET /honors/chains/{chain_id}", "GET /honors/rules/by-chain/{chain_id}"]],
  ["cai.member.24.honor_chain_create", "reversible_write", ["admin.write"], MANAGE, [], ["POST /honors/chains"]],
  ["cai.member.25.honor_chain_update", "reversible_write", ["admin.write"], MANAGE, [], ["PATCH /honors/chains/{chain_id}"]],
  ["cai.member.26.honor_chain_delete", "critical_write", ["admin.write"], MANAGE, [], ["DELETE /honors/chains/{chain_id}"]],
  ["cai.member.27.honor_rule_list", "read", ["member.read.basic"], [], READ_ANY, ["GET /honors/rules/by-club/{club_id}", "GET /honors/rules/by-chain/{chain_id}"]],
  ["cai.member.28.honor_rule_create", "reversible_write", ["admin.write"], MANAGE, [], ["POST /honors/rules"]],
  ["cai.member.29.honor_rule_update", "reversible_write", ["admin.write"], MANAGE, [], ["PATCH /honors/rules/{rule_id}"]],
  ["cai.member.30.honor_rule_delete", "critical_write", ["admin.write"], MANAGE, [], ["DELETE /honors/rules/{rule_id}"]],
  ["cai.member.31.honor_list", "read", DETAILS, MANAGE, [], ["GET /honors/by-club/{club_id}", "GET /honors/by-member/{member_id}"]],
  ["cai.member.32.honor_awarded", "read", DETAILS, ["view_honors"], [], ["GET /honors/by-member/{member_id}/confirmed"]],
  ["cai.member.33.honor_show", "read", DETAILS, [], ["manage_honors", "view_honors"], ["GET /honors/{honor_id}"]],
  ["cai.member.34.honor_create", "critical_write", WRITE, MANAGE, [], ["POST /honors/"]],
  ["cai.member.35.honor_update", "reversible_write", WRITE, MANAGE, [], ["PATCH /honors/{honor_id}"]],
  ["cai.member.36.honor_delete", "critical_write", WRITE, MANAGE, [], ["POST /honors/bulk-delete"]],
  ["cai.member.37.honor_mark", "critical_write", WRITE, MANAGE, [], ["POST /honors/bulk-mark-honored", "PATCH /honors/plannings/{planning_id}"]],
  ["cai.member.38.honor_due", "read", DETAILS, MANAGE, [], ["POST /honors/compute-due"]],
  ["cai.member.39.honor_create_from_due", "critical_write", WRITE, MANAGE, [], ["POST /honors/create-from-due"]],
  ["cai.member.40.honor_planning_list", "read", DETAILS, MANAGE, [], ["GET /honors/plannings/by-club/{club_id}"]],
  ["cai.member.41.honor_planning_show", "read", DETAILS, MANAGE, [], ["GET /honors/plannings/{planning_id}"]],
  ["cai.member.42.honor_planning_create", "reversible_write", WRITE, MANAGE, [], ["POST /honors/plannings"]],
  ["cai.member.43.honor_planning_update", "reversible_write", WRITE, MANAGE, [], ["PATCH /honors/plannings/{planning_id}"]],
  ["cai.member.44.honor_planning_delete", "critical_write", WRITE, MANAGE, [], ["DELETE /honors/plannings/{planning_id}"]],
  ["cai.member.45.honor_certificate_start", "critical_write", WRITE, MANAGE, [], ["POST /honors/start-certificate-job"]],
  ["cai.member.46.honor_invitation_start", "critical_write", WRITE, ["manage_honors", "view_members_details"], [], ["POST /honors/start-invitation-job"]],
  ["cai.member.47.honor_document_delete", "critical_write", WRITE, MANAGE, [], ["POST /honors/bulk-delete-certificates", "POST /honors/bulk-delete-invitations", "GET /files/{file_id}"]],
];

/** A complete, valid call of every action. */
const CALLS: Record<HonorActionId, Json> = {
  "cai.member.22.honor_chain_list": {},
  "cai.member.23.honor_chain_show": { chain_id: chainId },
  "cai.member.24.honor_chain_create": { chain: { name: "Mitgliedschaft", honor_type: "MEMBERSHIP_ANNIVERSARY", department_id: departmentId, signature_slots: [{ position_id: positionId, label: "Vorstand" }], watermark_mode: "custom", watermark_file_id: fileId } },
  "cai.member.25.honor_chain_update": { chain_id: chainId, changes: { description: null, department_id: departmentId } },
  "cai.member.26.honor_chain_delete": { chain_id: chainId },
  "cai.member.27.honor_rule_list": { chain_id: chainId },
  "cai.member.28.honor_rule_create": { rule: { honor_chain_id: chainId, name: "Silber", min_years: 25, certificate_template_file_id: fileId } },
  "cai.member.29.honor_rule_update": { rule_id: ruleId, changes: { min_years: 30 } },
  "cai.member.30.honor_rule_delete": { rule_id: ruleId },
  "cai.member.31.honor_list": {},
  "cai.member.32.honor_awarded": { member_id: memberId },
  "cai.member.33.honor_show": { honor_id: openId },
  "cai.member.34.honor_create": { honor: { member_id: memberId, title: "25 Jahre", honor_type: "MEMBERSHIP_ANNIVERSARY", due_date: "2026-05-01" } },
  "cai.member.35.honor_update": { honor_id: openId, changes: { title: "25 Jahre im Verein" } },
  "cai.member.36.honor_delete": { honor_ids: [openId, open2] },
  "cai.member.37.honor_mark": { honor_ids: [openId, open2] },
  "cai.member.38.honor_due": { cutoff_date: "2026-12-31" },
  "cai.member.39.honor_create_from_due": { cutoff_date: "2026-12-31" },
  "cai.member.40.honor_planning_list": {},
  "cai.member.41.honor_planning_show": { planning_id: planningId },
  "cai.member.42.honor_planning_create": { planning: { event_id: eventId, honor_ids: [openId, open2] } },
  "cai.member.43.honor_planning_update": { planning_id: planningId, changes: { status: "READY" } },
  "cai.member.44.honor_planning_delete": { planning_id: planningId },
  "cai.member.45.honor_certificate_start": { honor_ids: [openId, open2] },
  "cai.member.46.honor_invitation_start": { planning_id: planningId },
  "cai.member.47.honor_document_delete": { kind: "certificate", honor_ids: [open2] },
};

describe("definitions", () => {
  test("26 actions with route, risk, scope, right and confirmation", () => {
    expect(K7_ACTION_IDS.filter((id) => id.includes(".honor_"))).toEqual(TABLE.map(([id]) => id));
    for (const [id, risk, scopes, allOf, anyOf, routes] of TABLE) {
      const definition = K7_ACTION_DEFINITIONS[id];
      expect({ id, risk: definition.risk_class, scopes: [...definition.required_scopes] as string[], all: definition.permission_policy.all_of, any: definition.permission_policy.any_of })
        .toEqual({ id, risk, scopes, all: allOf, any: anyOf });
      expect(definition.domain).toBe("member");
      expect(definition.confirmation).toBe(risk === "critical_write" ? "required" : "none");
      expect(definition.backend_routes.filter((route) => route.purpose !== "preflight").map((route) => `${route.method} ${route.normalized_path_template}`)).toEqual(routes);
      expect(Object.hasOwn(K7_CONFIRMATION_PREPARERS, id)).toBe(risk === "critical_write");
    }
  });

  test("every request an action sends is one of its declared routes", async () => {
    for (const [id, risk] of TABLE) {
      const sent = risk === "critical_write"
        ? [...(await prepare(id, CALLS[id])).calls, ...(await confirm(id, CALLS[id])).calls]
        : (await run(id, CALLS[id])).calls;
      const patterns = K7_ACTION_DEFINITIONS[id].backend_routes.map((route) =>
        new RegExp(`^${route.method} ${route.service} ${route.normalized_path_template.replace(/\{[a-z_]+\}/gu, "[0-9a-f-]{36}")}$`, "u"));
      for (const line of lines(sent)) expect({ id, line, declared: patterns.some((pattern) => pattern.test(line)) }).toEqual({ id, line, declared: true });
    }
  });
});

describe("input and output", () => {
  test("nobody sets who created or awarded an honor, or a file of it", () => {
    for (const field of ["created_by", "honored_by", "certificate_file_id", "invitation_file_id", "club_id", "certificate_job_id"]) {
      const value = uid(77);
      for (const [id, key] of [
        ["cai.member.24.honor_chain_create", "chain"], ["cai.member.25.honor_chain_update", "changes"], ["cai.member.28.honor_rule_create", "rule"],
        ["cai.member.29.honor_rule_update", "changes"], ["cai.member.34.honor_create", "honor"], ["cai.member.35.honor_update", "changes"],
        ["cai.member.42.honor_planning_create", "planning"], ["cai.member.43.honor_planning_update", "changes"],
      ] as const) {
        const call = CALLS[id];
        expect(K7_ACTION_SCHEMAS[id].input.safeParse({ club_id: clubId, ...call }).success).toBe(true);
        expect(K7_ACTION_SCHEMAS[id].input.safeParse({ club_id: clubId, ...call, [key]: { ...(call[key] as Json), [field]: value } }).success).toBe(false);
      }
    }
    for (const id of TABLE.map(([id]) => id)) {
      expect(K7_ACTION_SCHEMAS[id].input.safeParse({ club_id: clubId, ...CALLS[id], honored_by: subject }).success).toBe(false);
    }
  });

  test("ids: 1 to 200, each once; either honors or a planning; real dates", () => {
    const parse = (id: HonorActionId, raw: Json) => K7_ACTION_SCHEMAS[id].input.safeParse({ club_id: clubId, ...raw }).success;
    const many = (count: number) => Array.from({ length: count }, (_, index) => uid(1_000 + index));
    expect(parse("cai.member.36.honor_delete", { honor_ids: many(200) })).toBe(true);
    expect(parse("cai.member.36.honor_delete", { honor_ids: many(201) })).toBe(false);
    expect(parse("cai.member.36.honor_delete", { honor_ids: [] })).toBe(false);
    expect(parse("cai.member.36.honor_delete", { honor_ids: [openId, openId] })).toBe(false);
    for (const id of ["cai.member.37.honor_mark", "cai.member.45.honor_certificate_start"] as const) {
      expect(parse(id, {})).toBe(false);
      expect(parse(id, { planning_id: planningId })).toBe(true);
      expect(parse(id, { planning_id: planningId, honor_ids: [openId] })).toBe(false);
    }
    expect(parse("cai.member.38.honor_due", { cutoff_date: "2026-02-30" })).toBe(false);
    expect(parse("cai.member.39.honor_create_from_due", { cutoff_date: "2026-12-31", highest_only: true })).toBe(true);
    expect(parse("cai.member.39.honor_create_from_due", { cutoff_date: "2026-12-31", include_recorded: true })).toBe(false);
    expect(parse("cai.member.28.honor_rule_create", { rule: { honor_chain_id: chainId, name: "Ohne Jahre" } })).toBe(false);
    expect(parse("cai.member.28.honor_rule_create", { rule: { honor_chain_id: chainId, name: "Verdienst", award_mode: "MANUAL" } })).toBe(true);
    expect(parse("cai.member.43.honor_planning_update", { planning_id: planningId, changes: { invitation_template: { accent_color: "red" } } })).toBe(false);
    expect(parse("cai.member.35.honor_update", { honor_id: openId, changes: {} })).toBe(false);
  });

  test("answers carry neither the persons behind an honor nor birthdays, and take unknown values", async () => {
    const shown = JSON.stringify([
      (await run("cai.member.31.honor_list", {})).raw,
      (await run("cai.member.33.honor_show", { honor_id: openId }, service({ [`GET member /honors/${openId}`]: { ...openHonor, honor_type: "NEW_KIND", future: { a: 1 } } }))).raw,
      (await run("cai.member.38.honor_due", { cutoff_date: "2026-12-31" })).raw,
      (await run("cai.member.41.honor_planning_show", { planning_id: planningId })).raw,
    ]);
    for (const hidden of ["honored_by", "created_by", "certificate_job_id", "birthdate", "joined_at", "future", "internal", "task_status"]) {
      expect(shown).not.toContain(hidden);
    }
    expect(shown).toContain("NEW_KIND");
  });
});

describe("reads", () => {
  test("list: club or member, open or awarded, in pages with the full number", async () => {
    const all = (await run("cai.member.31.honor_list", { limit: 2 })).result;
    expect(all).toMatchObject({ total: 3, limit: 2, offset: 0 });
    expect((all.items as Json[]).map((entry) => [entry.id, entry.status])).toEqual([[openId, "open"], [open2, "open"]]);
    const awarded = await run("cai.member.31.honor_list", { member_id: memberId, status: "awarded" });
    expect(lines(awarded.calls)).toEqual([`GET member /honors/by-member/${memberId}`]);
    expect(awarded.result).toMatchObject({ total: 1, items: [{ id: awardedId, status: "awarded" }] });
  });

  test("due honors: person, level and whether it is already recorded", async () => {
    const answers = service({ "POST member /honors/compute-due": { cutoff_date: "2026-12-31", total_due: 2, results: [
      due(), due({ honor_rule_id: chainId, milestone_years: 40, existing_honor_id: openId }), due({ milestone_years: 10, existing_honor_id: awardedId, already_honored: true }),
    ] } });
    const { calls, result } = await run("cai.member.38.honor_due", { cutoff_date: "2026-12-31", include_recorded: true, highest_only: true }, answers);
    expect(calls[0]!.body).toEqual({ club_id: clubId, cutoff_date: "2026-12-31", include_already_honored: true, highest_only: true });
    expect(result).toMatchObject({ total: 3, total_due: 1 });
    expect((result.items as Json[]).map((entry) => [entry.first_name, entry.status, entry.honor_rule_id])).toEqual([["Anna", "due", ruleId], ["Anna", "open", null], ["Anna", "awarded", ruleId]]);
  });

  test("an answer that is no list is an error, not an empty club", async () => {
    expect((await failure(run("cai.member.31.honor_list", {}, service({ [`GET member /honors/by-club/${clubId}`]: { detail: "?" } })))).code).toBe("UPSTREAM_UNAVAILABLE");
  });
});

describe("another club", () => {
  const foreign = (path: string, value: Json): Answers => service({ [path]: { ...value, club_id: otherClub } });
  test("objects of another club are refused before anything is written", async () => {
    const cases: [HonorActionId, Json, Answers][] = [
      ["cai.member.23.honor_chain_show", CALLS["cai.member.23.honor_chain_show"], foreign(`GET member /honors/chains/${chainId}`, chain)],
      ["cai.member.24.honor_chain_create", CALLS["cai.member.24.honor_chain_create"], foreign(`GET club /departments/by_dep_id/${departmentId}`, {})],
      ["cai.member.24.honor_chain_create", CALLS["cai.member.24.honor_chain_create"], foreign(`GET club /positions/${positionId}`, {})],
      ["cai.member.24.honor_chain_create", CALLS["cai.member.24.honor_chain_create"], foreign(`GET content /files/${fileId}`, {})],
      ["cai.member.25.honor_chain_update", CALLS["cai.member.25.honor_chain_update"], foreign(`GET member /honors/chains/${chainId}`, chain)],
      ["cai.member.27.honor_rule_list", CALLS["cai.member.27.honor_rule_list"], foreign(`GET member /honors/chains/${chainId}`, chain)],
      ["cai.member.28.honor_rule_create", CALLS["cai.member.28.honor_rule_create"], foreign(`GET content /files/${fileId}`, {})],
      ["cai.member.31.honor_list", { member_id: memberId }, service({ [`GET member /honors/by-member/${memberId}`]: [honor({ club_id: otherClub })] })],
      ["cai.member.32.honor_awarded", { member_id: memberId }, service({ [`GET member /honors/by-member/${memberId}/confirmed`]: [honor({ club_id: otherClub })] })],
      ["cai.member.33.honor_show", { honor_id: openId }, foreign(`GET member /honors/${openId}`, openHonor)],
      ["cai.member.41.honor_planning_show", { planning_id: planningId }, foreign(`GET member /honors/plannings/${planningId}`, planning)],
      ["cai.member.42.honor_planning_create", CALLS["cai.member.42.honor_planning_create"], foreign(`GET event /events/${eventId}`, { title: "x" })],
      ["cai.member.43.honor_planning_update", { planning_id: planningId, changes: { invitation_template: { signature_position_id: positionId } } }, foreign(`GET club /positions/${positionId}`, {})],
      ["cai.member.43.honor_planning_update", CALLS["cai.member.43.honor_planning_update"], foreign(`GET member /honors/plannings/${planningId}`, planning)],
    ];
    for (const [id, raw, answers] of cases) {
      const { calls, client } = gateway(answers);
      const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...raw }) as JsonValue;
      expect({ id, ...(await failure(K7_ACTION_HANDLERS[id]!(input, context as never, client as never))) }).toMatchObject({ id, code: "TENANT_MISMATCH" });
      expect(writes(calls)).toEqual([]);
    }
    for (const [id, answers] of [
      ["cai.member.26.honor_chain_delete", foreign(`GET member /honors/chains/${chainId}`, chain)],
      ["cai.member.34.honor_create", foreign(`GET member /members/${memberId}`, {})],
      ["cai.member.44.honor_planning_delete", foreign(`GET member /honors/plannings/${planningId}`, planning)],
      ["cai.member.46.honor_invitation_start", foreign(`GET member /honors/plannings/${planningId}`, planning)],
    ] as [HonorActionId, Answers][]) {
      expect({ id, code: (await failure(prepare(id, CALLS[id], answers))).code }).toEqual({ id, code: "TENANT_MISMATCH" });
    }
  });

  test("one unknown honor refuses the whole call", async () => {
    const answers = service({ [`GET member /honors/by-club/${clubId}`]: [openHonor, honor({ id: foreignId, club_id: otherClub })] });
    for (const id of ["cai.member.36.honor_delete", "cai.member.37.honor_mark", "cai.member.45.honor_certificate_start", "cai.member.47.honor_document_delete"] as const) {
      const raw = { ...(id === "cai.member.47.honor_document_delete" ? { kind: "certificate" } : {}), honor_ids: [openId, foreignId] };
      const refused = await failure(prepare(id, raw, answers));
      expect({ id, code: refused.code, detail: refused.detail }).toEqual({ id, code: "VALIDATION_FAILED", detail: "honor_ids_unknown" });
      expect(refused.shown).not.toContain(foreignId);
    }
    expect((await failure(run("cai.member.42.honor_planning_create", { planning: { event_id: eventId, honor_ids: [openId, foreignId] } }, answers))).detail).toBe("honor_ids_unknown");
    expect((await failure(run("cai.member.35.honor_update", { honor_id: foreignId, changes: { title: "x" } }, answers))).code).toBe("NOT_FOUND");
    expect((await failure(run("cai.member.29.honor_rule_update", CALLS["cai.member.29.honor_rule_update"], service({ [`GET member /honors/rules/by-club/${clubId}`]: [{ ...rule, club_id: otherClub }] })))).code).toBe("NOT_FOUND");
  });
});

describe("chains, rules and single honors", () => {
  test("creates take the club from the sign-in; a rule without years is sent with 0", async () => {
    const created = await run("cai.member.24.honor_chain_create", CALLS["cai.member.24.honor_chain_create"]);
    expect(created.calls.at(-1)!.body).toMatchObject({ club_id: clubId, name: "Mitgliedschaft", watermark_file_id: fileId });
    const manual = await run("cai.member.28.honor_rule_create", { rule: { honor_chain_id: chainId, name: "Verdienst", award_mode: "MANUAL" } });
    expect(manual.calls.at(-1)!.body).toEqual({ club_id: clubId, honor_chain_id: chainId, name: "Verdienst", award_mode: "MANUAL", min_years: 0 });
  });

  test("a change sends only what it names, null clears", async () => {
    const { calls } = await run("cai.member.25.honor_chain_update", { chain_id: chainId, changes: { description: null } });
    expect(calls.at(-1)!.body).toEqual({ description: null });
  });

  test("a rule that counts years keeps at least one, as on create", async () => {
    const id = "cai.member.29.honor_rule_update" as const;
    const byHand = service({ [`GET member /honors/rules/by-club/${clubId}`]: [{ ...rule, min_years: 0, award_mode: "MANUAL" }] });
    for (const [changes, answers] of [[{ min_years: 0 }, service()], [{ award_mode: "AUTOMATIC" }, byHand], [{ min_years: 0, award_mode: "AUTOMATIC" }, byHand]] as [Json, Answers][]) {
      const stopped = await failure(run(id, { rule_id: ruleId, changes }, answers));
      expect(stopped).toMatchObject({ code: "VALIDATION_FAILED", detail: "honor_rule_years_missing" });
      expect(stopped.shown).toContain("mindestens 1 Jahr");
    }
    for (const [changes, answers] of [[{ name: "Gold" }, byHand], [{ min_years: 0, award_mode: "MANUAL" }, service()], [{ award_mode: "AUTOMATIC", min_years: 10 }, byHand], [{ min_years: 30 }, service()]] as [Json, Answers][]) {
      expect((await run(id, { rule_id: ruleId, changes }, answers)).calls.at(-1)).toMatchObject({ method: "PATCH", body: changes });
    }
  });

  test("deleting a chain names its rules; a chain changed since the preview stays", async () => {
    const { prepared, result, calls } = await confirm("cai.member.26.honor_chain_delete", { chain_id: chainId });
    expect(prepared.safe_summary).toContain("„Mitgliedschaft“ mit 1 Regel: „Silber“");
    expect(prepared.safe_summary).toContain("verliehene Ehrungen der Mitglieder bleiben");
    expect(prepared.affected).toEqual({ kind: "deletes", count: 2 });
    expect(result).toEqual({ deleted: true, id: chainId });
    expect(writes(calls)).toEqual([`DELETE member /honors/chains/${chainId}`]);
    const changed = service({ [`GET member /honors/rules/by-chain/${chainId}`]: [] });
    expect((await failure(confirm("cai.member.26.honor_chain_delete", { chain_id: chainId }, service(), changed))).detail).toBe("honor_preview_outdated");
  });

  test("a rule that was deleted is neither shown nor counted, although the chain still carries it", async () => {
    const answers = service({ [`GET member /honors/chains/${chainId}`]: { ...chain, rules: [rule, { ...rule, id: uid(19), name: "Bronze" }] } });
    const { result } = await run("cai.member.23.honor_chain_show", { chain_id: chainId }, answers);
    expect((result.rules as Json[]).map((entry) => entry.name)).toEqual(["Silber"]);
    const { prepared } = await prepare("cai.member.26.honor_chain_delete", { chain_id: chainId }, answers);
    expect(prepared.safe_summary).toContain("mit 1 Regel: „Silber“.");
    expect(prepared.affected).toEqual({ kind: "deletes", count: 2 });
  });

  test("a new honor tells the member only when it is awarded and the call says so", async () => {
    const { prepared, calls } = await confirm("cai.member.34.honor_create", CALLS["cai.member.34.honor_create"]);
    expect(prepared.safe_summary).toContain("für Anna Beispiel die offene Ehrung „25 Jahre“ an (fällig am 01.05.2026)");
    expect(prepared.safe_summary).toContain("Das Mitglied bekommt keine Nachricht, solange die Ehrung offen ist.");
    expect(calls.at(-1)!.body).toMatchObject({ club_id: clubId, member_id: memberId, notify_members: false });
    const awarded = await confirm("cai.member.34.honor_create", { honor: { ...(CALLS["cai.member.34.honor_create"].honor as Json), honored_at: "2020-05-01" } });
    expect(awarded.prepared.safe_summary).toContain("schon verliehene Ehrung");
    expect(awarded.prepared.safe_summary).toContain("bekommt keine Nachricht; auf Wunsch lässt sich eine mitschicken.");
    expect(awarded.calls.at(-1)!.body).toMatchObject({ honored_at: "2020-05-01T12:00:00Z", notify_members: false });
    const told = await confirm("cai.member.34.honor_create", { honor: { ...(CALLS["cai.member.34.honor_create"].honor as Json), honored_at: "2020-05-01" }, notify_members: true });
    expect(told.prepared.safe_summary).toContain("bekommt es sofort die Nachricht");
    expect((told.calls.at(-1)!.body as Json).notify_members).toBe(true);
    // Without the right to read members the preview has no name, and the service decides.
    const nameless = await prepare("cai.member.34.honor_create", CALLS["cai.member.34.honor_create"], service({ [`GET member /members/${memberId}`]: denied("PERMISSION_DENIED") }));
    expect(nameless.prepared.safe_summary).toContain("für ein Mitglied");
  });

  test("an open honor is not awarded by a change; an awarded one can be corrected or taken back", async () => {
    const refused = await failure(run("cai.member.35.honor_update", { honor_id: openId, changes: { honored_at: "2026-05-01" } }));
    expect(refused).toMatchObject({ code: "VALIDATION_FAILED", detail: "honor_mark_needed" });
    const corrected = await run("cai.member.35.honor_update", { honor_id: awardedId, changes: { honored_at: "2020-06-01" } });
    expect(corrected.calls.at(-1)!.body).toEqual({ honored_at: "2020-06-01T12:00:00Z" });
    expect((await run("cai.member.35.honor_update", { honor_id: awardedId, changes: { honored_at: null } })).calls.at(-1)!.body).toEqual({ honored_at: null });
  });
});

describe("several honors", () => {
  test("delete: names whom it concerns and carries out exactly the preview", async () => {
    const { prepared, calls, result } = await confirm("cai.member.36.honor_delete", { honor_ids: [openId, open2] });
    expect(prepared.safe_summary).toContain("Löscht 2 Ehrungen: „25 Jahre“ für Anna Beispiel, „40 Jahre“ für Bert Muster.");
    expect(prepared.affected).toEqual({ kind: "deletes", count: 2 });
    expect(calls.at(-1)!.body).toEqual({ honor_ids: [openId, open2] });
    expect(result).toEqual({ complete: true, requested_count: 2, deleted_count: 2, deleted_ids: [openId, open2], missing_ids: [] });
  });

  test("a partial result is named, never a success", async () => {
    const deleted = await confirm("cai.member.36.honor_delete", { honor_ids: [openId, open2] }, service({ "POST member /honors/bulk-delete": { deleted_count: 1, honor_ids: [openId] } }));
    expect(deleted.result).toMatchObject({ complete: false, deleted_count: 1, missing_ids: [open2] });
    const marked = await confirm("cai.member.37.honor_mark", { planning_id: planningId }, service({ "POST member /honors/bulk-mark-honored": [{ ...openHonor, honored_at: "2026-03-13T21:00:00Z" }] }));
    expect(marked.result).toMatchObject({ complete: false, marked_ids: [openId], missing_ids: [open2], planning_completed: false });
    expect(writes(marked.calls)).toEqual(["POST member /honors/bulk-mark-honored"]);
    const documents = await confirm("cai.member.47.honor_document_delete", { kind: "certificate", honor_ids: [openId, open2] }, service({ "POST member /honors/bulk-delete-certificates": { deleted_count: 0, honor_ids: [] } }));
    expect(documents.result).toMatchObject({ complete: false, deleted_count: 0, missing_ids: [open2], without_document_ids: [openId] });
    const started = await confirm("cai.member.45.honor_certificate_start", { honor_ids: [openId, open2] }, service({ "POST member /honors/start-certificate-job": { job_id: "job-2", total_honors: 1, message: "" } }));
    expect(started.result).toMatchObject({ status: "started", complete: false, requested_count: 2, accepted_count: 1 });
    const lost = await confirm("cai.member.45.honor_certificate_start", { honor_ids: [openId, open2] }, service({ "POST member /honors/start-certificate-job": { job_id: "", total_honors: 2, message: "" } }));
    expect(lost.result).toMatchObject({ status: "unconfirmed", complete: false });
    const due2 = await confirm("cai.member.39.honor_create_from_due", { cutoff_date: "2026-12-31" }, service({ "POST member /honors/create-from-due": [] }));
    expect(due2.result).toMatchObject({ complete: false, expected_count: 1, created_count: 0 });
  });

  test("mark: only open honors, no feed unless asked, awarded ones stay as they are", async () => {
    const { prepared, calls, result } = await confirm("cai.member.37.honor_mark", { honor_ids: [openId, open2, awardedId], honored_at: "2026-03-13" });
    expect(prepared.safe_summary).toContain("Vermerkt 2 Ehrungen als verliehen (am 13.03.2026)");
    expect(prepared.safe_summary).toContain("1 Ehrung ist schon vermerkt und bleibt unverändert.");
    expect(prepared.safe_summary).toContain("Im Vereins-Feed erscheint nichts.");
    expect(calls.at(-1)!.body).toEqual({ honor_ids: [openId, open2], publish_feed: false, notify_members: false, honored_at: "2026-03-13T12:00:00Z" });
    expect(prepared.safe_summary).toContain("Eine Nachricht bekommen die Geehrten nicht");
    const told = await confirm("cai.member.37.honor_mark", { honor_ids: [openId, open2], notify_members: true });
    expect(told.prepared.safe_summary).toContain("Geehrte mit Comvenio-Konto bekommen sofort die Nachricht");
    expect(told.calls.at(-1)!.body).toMatchObject({ publish_feed: false, notify_members: true });
    expect(result).toMatchObject({ complete: true, marked_count: 2, already_awarded_ids: [awardedId], planning_completed: null });
    expect((await prepare("cai.member.37.honor_mark", { honor_ids: [openId], publish_feed: true })).prepared.safe_summary).toContain("ein Beitrag im Vereins-Feed");
    expect((await failure(prepare("cai.member.37.honor_mark", { honor_ids: [awardedId] }))).detail).toBe("honor_already_awarded");
  });

  test("mark a planning: at the time of its event, and the planning is closed", async () => {
    const { prepared, calls, result } = await confirm("cai.member.37.honor_mark", { planning_id: planningId });
    expect(prepared.safe_summary).toContain("Die Planung „Ehrungsabend“ wird danach abgeschlossen.");
    expect(writes(calls)).toEqual(["POST member /honors/bulk-mark-honored", `PATCH member /honors/plannings/${planningId}`]);
    expect((calls.at(-2)!.body as Json).honored_at).toBe("2026-03-13T21:00:00Z");
    expect(calls.at(-1)!.body).toEqual({ status: "COMPLETED" });
    expect(result).toMatchObject({ complete: true, planning_completed: true });
    // The awards are saved; only the planning stayed open.
    const stuck = await confirm("cai.member.37.honor_mark", { planning_id: planningId }, service({ [`PATCH member /honors/plannings/${planningId}`]: denied("UPSTREAM_UNAVAILABLE") }));
    expect(stuck.result).toMatchObject({ complete: false, marked_count: 2, missing_ids: [], planning_completed: false });
  });

  test("a change since the preview stops the confirmation, and so does a missing preview", async () => {
    const changed = service({ [`GET member /honors/by-club/${clubId}`]: [{ ...openHonor, honored_at: "2026-01-01T00:00:00Z" }, openHonor2, awardedHonor] });
    for (const id of ["cai.member.36.honor_delete", "cai.member.37.honor_mark", "cai.member.45.honor_certificate_start"] as const) {
      const { prepared } = await prepare(id, CALLS[id]);
      const { calls, client } = gateway(changed);
      const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...CALLS[id] }) as JsonValue;
      expect((await failure(K7_ACTION_HANDLERS[id]!(input, context as never, client as never, prepared.bound))).detail).toBe("honor_preview_outdated");
      expect(writes(calls)).toEqual([]);
    }
    for (const [id, risk] of TABLE.filter(([, risk]) => risk === "critical_write")) {
      expect({ id, risk, code: (await failure(run(id, CALLS[id]))).code }).toEqual({ id, risk, code: "CONFIRMATION_MISMATCH" });
    }
  });

  test("a long list keeps the number, and a title cannot smuggle a secret into the preview", async () => {
    const many = Array.from({ length: 200 }, (_, index) => honor({ id: uid(2_000 + index), title: index === 0 ? "Bank DE89370400440532013000" : `Ehrung ${"x".repeat(150)} ${index}` }));
    const { prepared, calls } = await prepare("cai.member.36.honor_delete", { honor_ids: many.map((entry) => entry.id as string) }, service({ [`GET member /honors/by-club/${clubId}`]: many }));
    expect(prepared.safe_summary).toContain("Löscht 200 Ehrungen: ");
    expect(prepared.safe_summary).toMatch(/ und \d+ weitere/u);
    expect(prepared.safe_summary).not.toContain("DE89");
    expect(calls.filter((call) => call.path.startsWith("/members/")).length).toBeLessThanOrEqual(8);
  });
});

test("long titles and names never cut a sentence of a preview", async () => {
  const long = (index: number) => `${index} ${"Jubiläum ".repeat(20)}`;
  const honors = Array.from({ length: 12 }, (_, index) => honor({
    id: uid(3_000 + index), title: long(index), notes: "alt", certificate_file_id: fileId, invitation_file_id: fileId, honored_at: index > 7 ? "2020-01-01T00:00:00Z" : null,
  }));
  const ids = honors.map((entry) => entry.id as string);
  const answers = service({
    [`GET member /honors/by-club/${clubId}`]: honors,
    [`GET member /honors/plannings/${planningId}`]: { ...planning, title: long(1), event_title: long(2), items: ids.map((id) => ({ member_honor_id: id })) },
    [`GET member /members/${memberId}`]: { id: memberId, club_id: clubId, first_name: "Maximiliane-Friederike", last_name: "von und zu Musterhausen-Beispielberg" },
    [`GET member /honors/chains/${chainId}`]: { ...chain, name: long(3) },
    [`GET member /honors/rules/by-chain/${chainId}`]: honors.map((entry) => ({ ...rule, id: entry.id!, name: entry.title! })),
    "POST member /honors/compute-due": { cutoff_date: "2026-12-31", total_due: 12, results: honors.map((entry, index) => due({ honor_rule_name: entry.title!, milestone_years: index + 1 })) },
  });
  const calls: [HonorActionId, Json][] = [
    ["cai.member.26.honor_chain_delete", { chain_id: chainId }],
    ["cai.member.34.honor_create", { honor: { member_id: memberId, title: "x".repeat(160), honor_type: "CUSTOM", due_date: "2026-05-01", honored_at: "2026-05-01" } }],
    ["cai.member.36.honor_delete", { honor_ids: ids }],
    ["cai.member.37.honor_mark", { planning_id: planningId, notes: "neu", publish_feed: true }],
    ["cai.member.39.honor_create_from_due", { cutoff_date: "2026-12-31" }],
    ["cai.member.44.honor_planning_delete", { planning_id: planningId }],
    ["cai.member.45.honor_certificate_start", { planning_id: planningId }],
    ["cai.member.46.honor_invitation_start", { planning_id: planningId }],
    ["cai.member.47.honor_document_delete", { kind: "invitation", planning_id: planningId }],
  ];
  for (const [id, raw] of calls) {
    const { safe_summary: sentence } = (await prepare(id, raw, answers)).prepared;
    expect({ id, whole: sentence.length < 1_000 && sentence.endsWith(".") }).toEqual({ id, whole: true });
  }
});

describe("create from due", () => {
  test("the preview counts honors and members and says that nobody is told", async () => {
    const answers = service({
      "POST member /honors/compute-due": { cutoff_date: "2026-12-31", total_due: 2, results: [due(), due({ milestone_years: 40, honor_rule_name: "Gold" })] },
      "POST member /honors/create-from-due": [honor({ title: "25 Jahre – Silber" }), honor({ id: open2, milestone_years: 40, title: "40 Jahre – Gold" })],
    });
    const { prepared, calls, result } = await confirm("cai.member.39.honor_create_from_due", { cutoff_date: "2026-12-31", honor_chain_id: chainId }, answers);
    expect(prepared.safe_summary).toContain("Legt 2 offene Ehrungen für 1 Mitglied an, fällig bis 31.12.2026: „25 Jahre – Silber“ für Anna Beispiel, „40 Jahre – Gold“ für Anna Beispiel.");
    expect(prepared.safe_summary).toContain("nicht nur die höchste");
    expect(prepared.safe_summary).toContain("keine Nachricht");
    const body = { club_id: clubId, cutoff_date: "2026-12-31", honor_chain_id: chainId };
    expect(lines(calls)).toEqual(["POST member /honors/compute-due", "POST member /honors/create-from-due"]);
    expect(calls.map((call) => call.body)).toEqual([{ ...body, include_already_honored: false, highest_only: false }, { ...body, highest_only: false }]);
    expect(result).toMatchObject({ complete: true, expected_count: 2, created_count: 2 });
  });

  test("a level named after its years stands alone, and only the highest is created when asked", async () => {
    const answers = service({
      "POST member /honors/compute-due": { cutoff_date: "2026-12-31", total_due: 1, results: [due({ milestone_years: 50, honor_rule_name: "50 Jahre Mitgliedschaft" })] },
      "POST member /honors/create-from-due": [honor({ milestone_years: 50, title: "50 Jahre Mitgliedschaft" })],
    });
    const { prepared, calls, result } = await confirm("cai.member.39.honor_create_from_due", { cutoff_date: "2026-12-31", highest_only: true }, answers);
    expect(prepared.safe_summary).toContain("„50 Jahre Mitgliedschaft“ für Anna Beispiel");
    expect(prepared.safe_summary).toContain("nur die höchste erreichte Stufe");
    expect(calls.map((call) => (call.body as Json).highest_only)).toEqual([true, true]);
    expect(result).toMatchObject({ complete: true, created_count: 1 });
  });

  test("whatever the preview named has changed: nothing is created", async () => {
    const id = "cai.member.39.honor_create_from_due" as const;
    const raw = { cutoff_date: "2026-12-31" };
    const { prepared } = await prepare(id, raw);
    const changes: JsonValue[][] = [[], [due(), due({ member_id: member2 })], [due({ member_id: member2 })], [due({ honor_rule_name: "Silbernadel" })], [due({ due_date: "2026-06-01" })]];
    for (const results of changes) {
      const { calls, client } = gateway(service({ "POST member /honors/compute-due": { cutoff_date: "2026-12-31", total_due: results.length, results } }));
      const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...raw }) as JsonValue;
      expect((await failure(K7_ACTION_HANDLERS[id]!(input, context as never, client as never, prepared.bound))).detail).toBe("honor_preview_outdated");
      expect(writes(calls)).toEqual([]);
    }
  });

  test("a change while the service writes is named, never a success", async () => {
    for (const created of [[], [honor({ title: "25 Jahre – Silbernadel" })], [honor({ title: "25 Jahre – Silber" }), honor({ id: open2, member_id: member2, title: "25 Jahre – Silber" })]]) {
      const { result } = await confirm("cai.member.39.honor_create_from_due", { cutoff_date: "2026-12-31" }, service({ "POST member /honors/create-from-due": created }));
      expect(result).toMatchObject({ complete: false, expected_count: 1, created_count: created.length });
    }
  });

  test("computing the due honors is no write of the running call, creating them is", async () => {
    const sent: Json[] = [];
    const { client } = gateway(service());
    const recording = { request: async (call: Call) => { sent.push(call as never); return client.request(call); } };
    const id = "cai.member.39.honor_create_from_due" as const;
    const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, cutoff_date: "2026-12-31" }) as JsonValue;
    const { bound } = (await K7_CONFIRMATION_PREPARERS[id]!(input, context as never, recording as never))!;
    await K7_ACTION_HANDLERS[id]!(input, context as never, recording as never, bound);
    expect(sent.map((call) => [call.path!, writesNothing(call as never)])).toEqual([["/honors/compute-due", true], ["/honors/compute-due", true], ["/honors/create-from-due", false]]);
    const free = sent[0]!;
    for (const other of [{ path: "/honors/create-from-due" }, { service: "event" }, { method: "PATCH" }, { redirect: undefined }, { writes_nothing: undefined }, { query: { a: "1" } }]) {
      expect(writesNothing({ ...free, ...other } as never)).toBe(false);
    }
  });

  test("nothing due is said in the preview", async () => {
    const none = service({ "POST member /honors/compute-due": { cutoff_date: "2026-12-31", total_due: 0, results: [] } });
    expect(await failure(prepare("cai.member.39.honor_create_from_due", { cutoff_date: "2026-12-31" }, none))).toMatchObject({ code: "CONFLICT", detail: "honor_nothing_due" });
  });
});

describe("plannings, certificates and invitations", () => {
  test("a planning takes title and time from the event and refuses awarded honors", async () => {
    const { calls } = await run("cai.member.42.honor_planning_create", { planning: { event_id: eventId, honor_ids: [openId], invitation_template: { sender_name: "Vorstand", tagline: null } } });
    expect(calls.at(-1)!.body).toEqual({
      club_id: clubId, honor_ids: [openId], event_id: eventId, event_title: "Jahreshauptversammlung",
      event_start_time: "2026-03-13T18:00:00Z", event_end_time: null, invitation_overrides: { sender_name: "Vorstand" },
    });
    expect((await failure(run("cai.member.42.honor_planning_create", { planning: { event_id: eventId, honor_ids: [awardedId] } }))).detail).toBe("honor_already_awarded");
  });

  test("a change of the letter keeps the rest of it", async () => {
    const { calls } = await run("cai.member.43.honor_planning_update", { planning_id: planningId, changes: { invitation_template: { sender_name: null, tagline: "Seit 1920" } } });
    expect(calls.at(-1)!.body).toEqual({ invitation_overrides: { body_template: "Liebe/r {{MEMBER_NAME}}", internal: { a: 1 }, tagline: "Seit 1920" } });
  });

  test("certificates: replaced files are named, nothing is sent to members", async () => {
    const { prepared, calls, result } = await confirm("cai.member.45.honor_certificate_start", { planning_id: planningId, date_format: "de_long" });
    expect(prepared.safe_summary).toContain("Lässt 3 Urkunden erzeugen");
    expect(prepared.safe_summary).toContain("Datum der Verleihung: 13.03.2026.");
    expect(prepared.safe_summary).toContain("1 vorhandene Urkunde wird ersetzt. Die Datei verschwindet dabei nur, wenn du Dateien des Vereins endgültig löschen darfst; sonst bleibt sie dort liegen.");
    expect(prepared.safe_summary).toContain("an die Mitglieder wird nichts verschickt");
    expect(calls.at(-1)!.body).toEqual({ club_id: clubId, honor_ids: [openId, open2, awardedId], certificate_date: "2026-03-13", date_format: "de_long" });
    expect(result).toMatchObject({ kind: "certificate", status: "started", requested_count: 3, accepted_count: 2, complete: false });
    expect(JSON.stringify(result)).not.toContain("job-2");
  });

  test("invitations: only the open honors of the planning, as files, never as a message", async () => {
    const { prepared, calls, result } = await confirm("cai.member.46.honor_invitation_start", { planning_id: planningId });
    expect(prepared.safe_summary).toContain("Lässt 2 Einladungen als PDF erzeugen (Veranstaltung „Jahreshauptversammlung“ am 13.03.2026)");
    expect(prepared.safe_summary).toContain("Verschickt wird nichts");
    expect(calls.at(-1)!.body).toEqual({ club_id: clubId, honor_ids: [openId, open2], planning_id: planningId });
    expect(result).toMatchObject({ kind: "invitation", status: "started", complete: true });
    const notPlanned = service({ [`GET member /honors/plannings/${planningId}`]: { ...planning, items: [] } });
    expect((await failure(prepare("cai.member.46.honor_invitation_start", { planning_id: planningId, honor_ids: [openId] }, notPlanned))).detail).toBe("honor_not_in_planning");
    expect((await failure(prepare("cai.member.46.honor_invitation_start", { planning_id: planningId }, notPlanned))).detail).toBe("honor_none_selected");
  });

  test("documents: only honors that have one; nothing to delete is said", async () => {
    const { prepared, calls, result } = await confirm("cai.member.47.honor_document_delete", { kind: "certificate", planning_id: planningId }, fileGone);
    expect(prepared.safe_summary).toContain("Löscht 1 Urkunde: „40 Jahre“ für Bert Muster. Darfst du Dateien des Vereins nicht endgültig löschen, wird nichts gelöscht.");
    expect(calls.at(-2)).toMatchObject({ path: "/honors/bulk-delete-certificates", body: { honor_ids: [open2] } });
    expect(result).toMatchObject({ complete: true, deleted_count: 1, deleted_ids: [open2], remaining_file_ids: [] });
    expect(result.next_step).toBeUndefined();
    expect((await failure(prepare("cai.member.47.honor_document_delete", { kind: "invitation", honor_ids: [openId] }))).detail).toBe("honor_document_missing");
  });

  test("documents: a file that stays in the files of the club is named, never a success", async () => {
    const refused = (code: "PERMISSION_DENIED" | "UPSTREAM_TIMEOUT") => service({ [`GET content /files/${fileId}`]: () => { throw createConnectorError({ code, message: "x", request_id: uid(99), retryable: false }); } });
    // Still readable, there but not for this person, or nobody knows: only the 404 says that it is gone.
    for (const answers of [service(), refused("PERMISSION_DENIED"), refused("UPSTREAM_TIMEOUT")]) {
      const { result } = await confirm("cai.member.47.honor_document_delete", { kind: "certificate", honor_ids: [open2] }, answers);
      expect(result).toMatchObject({ complete: false, requested_count: 1, deleted_count: 0, deleted_ids: [], missing_ids: [], remaining_file_ids: [fileId] });
      expect(result.next_step).toContain("Bei 1 Ehrung ist der Verweis entfernt, die Datei aber nicht gelöscht oder ihre Löschung nicht bestätigt.");
    }
  });

  test("documents: what the storage kept is named with its file, the rest counts as deleted", async () => {
    const both = service({
      [`GET member /honors/by-club/${clubId}`]: [honor({ certificate_file_id: uid(77) }), honor({ id: open2, member_id: member2, title: "40 Jahre", certificate_file_id: fileId })],
      "POST member /honors/bulk-delete-certificates": { deleted_count: 1, honor_ids: [openId], failed_count: 1, failed_sample: [{ id: open2, title: "40 Jahre" }] },
      [`GET content /files/${uid(77)}`]: () => { throw createConnectorError({ code: "NOT_FOUND", message: "x", request_id: uid(99), retryable: false }); },
    });
    const { result } = await confirm("cai.member.47.honor_document_delete", { kind: "certificate", honor_ids: [openId, open2] }, both);
    expect(result).toMatchObject({ complete: false, deleted_count: 1, deleted_ids: [openId], missing_ids: [open2], remaining_file_ids: [fileId] });
    expect(result.next_step).toContain("Bei 1 Ehrung hat der Dateispeicher das Löschen abgelehnt; Datei und Verweis bleiben.");
    expect(result.next_step).not.toContain("Verweis entfernt");
  });

  test("documents: when the storage keeps every file, the refusal says so instead of pointing at the current state", async () => {
    const kept = service({ "POST member /honors/bulk-delete-certificates": () => { throw createConnectorError({ code: "CONFLICT", message: "x", request_id: uid(99), retryable: false }); } });
    const error = await failure(confirm("cai.member.47.honor_document_delete", { kind: "certificate", honor_ids: [open2] }, kept));
    expect([error.code, error.detail]).toEqual(["CONFLICT", "honor_documents_kept"]);
  });

  test("deleting a planning keeps honors and event", async () => {
    const { prepared, result } = await confirm("cai.member.44.honor_planning_delete", { planning_id: planningId });
    expect(prepared.safe_summary).toContain("mit 3 Ehrungen");
    expect(prepared.safe_summary).toContain("die Veranstaltung bleiben");
    expect(result).toEqual({ deleted: true, id: planningId });
  });
});

test("the person reads why it stopped and that nothing was changed", async () => {
  const cases: [Promise<unknown>, string][] = [
    [prepare("cai.member.37.honor_mark", { honor_ids: [awardedId] }), "schon als verliehen vermerkt"],
    [prepare("cai.member.36.honor_delete", { honor_ids: [foreignId] }), "gibt es in eurem Verein nicht"],
    [prepare("cai.member.47.honor_document_delete", { kind: "invitation", honor_ids: [openId] }), "kein erzeugtes Dokument"],
    [run("cai.member.35.honor_update", { honor_id: openId, changes: { honored_at: "2026-05-01" } }), "cai.member.37.honor_mark"],
  ];
  for (const [call, sentence] of cases) {
    const { shown } = await failure(call);
    expect(shown).toContain(sentence);
    expect(shown).toMatch(/Es wurde nichts (?:geändert|gelöscht)/u);
  }
});

test("the numbers beside the sentence say what happens to how many", () => {
  const impact = (preview: Json) => previewImpact({ source_action: "honor-delete" } as never, { operation: "execute" } as never, preview);
  expect(impact({ affected_count: 3, affected_kind: "deletes" })).toMatchObject({ deletes: 3, updates: 0, affected_total: 3, summary: expect.stringContaining("3 Datensätze werden gelöscht") });
  expect(impact({ affected_count: 1, affected_kind: "creates" })).toMatchObject({ creates: 1, affected_total: 1, summary: expect.stringContaining("1 Datensatz wird angelegt") });
  // Without a kind the sentence of the other domains stays as it was.
  expect(impact({ affected_count: 2 })).toMatchObject({ updates: 2, affected_total: 2 });
});

test("the runtime shows sentence and number, keeps the ids of the preview and hands them to the write", async () => {
  const id = "cai.member.36.honor_delete" as const;
  const coordinator = new K7ConfirmationCoordinator(new InMemoryDomainStateStore());
  const { calls, client } = gateway(service());
  const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...CALLS[id] }) as JsonValue;
  const base = {
    action_id: id, operation: "honor-delete", payload: input, context: context as never,
    prepare: async () => await K7_CONFIRMATION_PREPARERS[id]!(input, context as never, client as never),
    execute: async (bound?: Json) => ({ result: await K7_ACTION_HANDLERS[id]!(input, context as never, client as never, bound) }),
  };
  const preview = (await coordinator.confirmOrPreview({ ...base, confirmation: null }) as Record<string, any>).result.preview;
  expect(preview.safe_summary).toContain("Löscht 2 Ehrungen");
  expect(previewImpact(K7_ACTION_DEFINITIONS[id], { operation: "honor-delete" } as never, preview)).toMatchObject({ deletes: 2, affected_total: 2 });
  expect(JSON.stringify(preview)).not.toContain(openId);
  expect(writes(calls)).toEqual([]);
  const confirmation = { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } as never;
  expect(await coordinator.confirmOrPreview({ ...base, confirmation })).toMatchObject({ result: { complete: true, deleted_count: 2 } });
  expect(writes(calls)).toEqual(["POST member /honors/bulk-delete"]);
  // A confirmation counts once.
  await expect(coordinator.confirmOrPreview({ ...base, confirmation })).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
});
