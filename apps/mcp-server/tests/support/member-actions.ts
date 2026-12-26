import { expect } from "bun:test";

import { createConnectorError, isConnectorError, type ConnectorErrorCode, type JsonValue } from "@comvenio/connector-contracts";

import { publicToolError } from "../../src/public-tool-error.ts";
import { K7_ACTION_HANDLERS, K7_CONFIRMATION_PREPARERS } from "../../src/tools/identity-club-member-team-role/handlers.ts";
import { createK7ToolSets, K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../../src/tools/identity-club-member-team-role/index.ts";
import type { K7ActionId } from "../../src/tools/identity-club-member-team-role/types.ts";
import { containsSensitiveRawValue } from "../../src/widgets/confirmation/projector.ts";

// Runs member actions against a map of answers: preview, confirmation, refusals and what was sent.

export const uid = (n: number) => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;
export const clubId = uid(1);
export const otherClub = uid(2);
export const subject = uid(3);
export const context = { club_id: clubId, subject_id: subject, request_id: uid(99), timezone: "Europe/Berlin" };

export type Call = { method: string; service: string; path: string; body?: JsonValue; query?: Record<string, string> };
export type Json = Record<string, JsonValue>;
export type Answers = Record<string, JsonValue | (() => JsonValue)>;
export type Row<Id extends K7ActionId> =
  [id: Id, risk: "read" | "reversible_write" | "critical_write", scopes: string[], all_of: string[], acting_routes: string[]];

export function gateway(answers: Answers) {
  const calls: Call[] = [];
  return {
    calls,
    client: {
      timeout_ms: 15_000,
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
export const lines = (calls: Call[]) => calls.map((call) => `${call.method} ${call.service} ${call.path}`);
/** Two routes only read although they are no GET: the search for duplicates and the preview of the import. */
const onlyReads = (call: Call): boolean => call.method === "GET" || call.path.endsWith("/match-candidates")
  || (call.path === "/members/import/bulk" && (call.body as Json).preview === true);
export const writes = (calls: Call[]) => lines(calls.filter((call) => !onlyReads(call)));
export const bodyOf = (calls: Call[]) => calls.filter((call) => call.method !== "GET").at(-1)?.body;

const inputOf = (id: K7ActionId, raw: Json) => K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, ...raw }) as JsonValue;
export const accepts = (id: K7ActionId, raw: Json) => K7_ACTION_SCHEMAS[id].input.safeParse({ club_id: clubId, ...raw }).success;

export async function prepare(id: K7ActionId, raw: Json, answers: Answers) {
  const { calls, client } = gateway(answers);
  const prepared = (await K7_CONFIRMATION_PREPARERS[id]!(inputOf(id, raw), context as never, client as never))!;
  expect(prepared.safe_summary.length).toBeLessThanOrEqual(1_000);
  expect(prepared.safe_summary).toMatch(/[.“)]$/u);
  expect(containsSensitiveRawValue(prepared.safe_summary)).toBe(false);
  expect(prepared.safe_summary).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/u);
  expect(writes(calls)).toEqual([]);
  return { calls, prepared };
}
export async function run(id: K7ActionId, raw: Json, answers: Answers, bound?: Json) {
  const { calls, client } = gateway(answers);
  const answer = await K7_ACTION_HANDLERS[id]!(inputOf(id, raw), context as never, client as never, bound);
  return { calls, result: K7_ACTION_SCHEMAS[id].output.parse(answer) as Json, raw: answer };
}
/** Preview and confirmation as the runtime runs them: the handler gets what the preview bound. */
export async function confirm(id: K7ActionId, raw: Json, answers: Answers, atConfirm: Answers = answers) {
  const { prepared } = await prepare(id, raw, answers);
  return { prepared, ...(await run(id, raw, atConfirm, prepared.bound)) };
}

export async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (!isConnectorError(error)) throw error;
    const answer = publicToolError({ ...context, scopes: ["member.read.details", "admin.write", "club.write"] } as never, "https://example.invalid", error, "write");
    return { code: error.code, detail: error.detail, nothingWritten: error.nothing_written === true, shown: (answer.content[0] as { text: string }).text };
  }
  throw new Error("not refused");
}
/** A refusal of the service as the client hands it on; `detail` is "<CODE>: <sentence>". */
export const denied = (code: ConnectorErrorCode, detail?: string) => () => {
  throw createConnectorError({ code, message: "abgelehnt", request_id: context.request_id, retryable: false, ...(detail ? { detail } : {}) });
};

/** Every row of a table matches its definition; a critical action has a preview. */
export function expectDefinitions<Id extends K7ActionId>(table: Row<Id>[]) {
  for (const [id, risk, scopes, allOf, routes] of table) {
    const definition = K7_ACTION_DEFINITIONS[id];
    expect({ id, risk: definition.risk_class, scopes: [...definition.required_scopes] as string[], all: definition.permission_policy.all_of, any: definition.permission_policy.any_of })
      .toEqual({ id, risk, scopes, all: allOf, any: [] });
    expect(definition.domain).toBe("member");
    expect(definition.confirmation).toBe(risk === "critical_write" ? "required" : "none");
    expect(definition.backend_routes.filter((route) => route.purpose !== "preflight").map((route) => `${route.method} ${route.normalized_path_template}`)).toEqual(routes);
    expect(Object.hasOwn(K7_CONFIRMATION_PREPARERS, id)).toBe(risk === "critical_write");
  }
}
export function expectDeclared(id: K7ActionId, calls: Call[]) {
  const patterns = K7_ACTION_DEFINITIONS[id].backend_routes.map((route) =>
    new RegExp(`^${route.method} ${route.service} ${route.normalized_path_template.replace(/\{[a-z_]+\}/gu, "[0-9a-f-]{36}")}$`, "u"));
  for (const line of lines(calls)) expect({ id, line, declared: patterns.some((pattern) => pattern.test(line)) }).toEqual({ id, line, declared: true });
}
/** What an action sends over preview, confirmation and call. */
export async function allCalls(id: K7ActionId, raw: Json, answers: Answers): Promise<Call[]> {
  return K7_ACTION_DEFINITIONS[id].risk_class === "critical_write"
    ? [...(await prepare(id, raw, answers)).calls, ...(await confirm(id, raw, answers)).calls]
    : (await run(id, raw, answers)).calls;
}
/** The fields an action sends or answers never contain what the caller may not set or see. */
export const refusesField = (id: K7ActionId, raw: Json, field: string) =>
  expect({ id, field, accepted: accepts(id, { ...raw, [field]: uid(77) }) }).toEqual({ id, field, accepted: false });

/** The member tools as the runtime builds them, with every permission or only the given ones. */
export function memberTools(answers: Answers, permissions: Record<string, unknown>) {
  const { calls, client } = gateway(answers);
  const tools = createK7ToolSets({
    client: client as never,
    write_safety: { async execute(_request: unknown, mutation: () => Promise<unknown>) { return mutation(); } } as never,
  }).member;
  const request = (id: K7ActionId, raw: Json, bound?: Json) => ({
    action_id: id,
    input: { club_id: clubId, ...raw },
    ...(bound ? { bound } : {}),
    context: {
      ...context, surface: "mcp", provider: "openai", oauth_grant_id: uid(98), department_id: null, locale: "de-DE", capability_version: "C".repeat(43),
      scopes: ["club.read", "club.write", "member.read.basic", "member.read.details", "admin.write"],
    } as never,
    capability_snapshot: {
      subject_id: subject, member_id: uid(97), club_id: clubId, department_ids: [], permissions, sources: [], capability_version: "C".repeat(43),
      generated_at: new Date().toISOString(), observed_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString(),
    } as never,
  });
  return {
    calls,
    execute: (id: K7ActionId, raw: Json, bound?: Json) => tools.execute(request(id, raw, bound) as never),
    preview: (id: K7ActionId, raw: Json) => tools.prepareConfirmation(request(id, raw) as never),
  };
}
