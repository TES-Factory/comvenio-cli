import { expect } from "bun:test";
import { createComvenioApiClient, isConnectorError } from "@comvenio/comvenio-client";
import type { JsonValue, OAuthScope, RequestContext } from "@comvenio/connector-contracts";

import { publicToolError } from "../../src/public-tool-error.ts";
import { K9_ACTION_DEFINITIONS as definitions } from "../../src/tools/meeting-tournament/definitions.ts";
import { createK9ToolSets } from "../../src/tools/meeting-tournament/tool-sets.ts";
import type { K9ActionId } from "../../src/tools/meeting-tournament/types.ts";

// A tool set over the real client, answered by recordings of the service (fixtures/tournament-hub.json and
// object-venues.json). Without a kit it is the tournament tool set.

export type Row = Record<string, JsonValue>;
export interface Answer { service?: string; method: string; path: string; query: Record<string, string | number>; request: Row | null; status: number; body: JsonValue }
export type Recordings = Record<string, Answer>;

/** The recorded answer to a write as a later read of the same thing. */
export const readOf = (entry: Answer, path: string, body: JsonValue = entry.body): Answer => ({ ...entry, method: "GET", path, request: null, status: 200, body });

type Sent = { method: string; service: string; path: string; query: Record<string, string>; body: Row | null };
/** A fetch that knows exactly the given recordings; everything asked for lands in `sent`. */
export function answering(answers: Recordings, service: (string | Answer)[], sent: Sent[] = []): typeof fetch {
  const stock = service.map((entry) => typeof entry === "string" ? answers[entry]! : entry);
  if (stock.some((entry) => !entry)) throw new Error(`unknown recording in ${JSON.stringify(service)}`);
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url instanceof Request ? url.url : String(url));
    const [, name, ...rest] = pathname.split("/");
    const call = { method: init?.method ?? "GET", service: name!, path: `/${rest.join("/")}`, query: Object.fromEntries(searchParams), body: init?.body ? JSON.parse(String(init.body)) as Row : null };
    sent.push(call);
    const found = stock.find((entry) => (entry.service ?? "tournament") === call.service && entry.method === call.method && entry.path === call.path
      && Object.keys(entry.query).length === Object.keys(call.query).length
      && Object.entries(entry.query).every(([key, value]) => call.query[key] === String(value)));
    if (!found) throw new Error(`no recording for ${call.method} ${pathname} ${JSON.stringify(call.query)}`);
    return new Response(JSON.stringify(found.body), { status: found.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
}

type Dependencies = Parameters<typeof createK9ToolSets>[0];
type ToolRequest<Id> = { action_id: Id; input: unknown; context: RequestContext; capability_snapshot: any };
export interface Kit<Id extends string> {
  definitions: Readonly<Record<Id, { operations: Readonly<Record<string, { operation: string; risk_class: string }>> }>>;
  scopes: OAuthScope[];
  tool(dependencies: Pick<Dependencies, "client"> & { write_safety: { execute(request: unknown, mutation: () => Promise<JsonValue>): Promise<JsonValue> } }): { execute(request: ToolRequest<Id>): Promise<{ status: string; result: JsonValue }> };
}
const tournaments: Kit<K9ActionId> = { definitions, scopes: ["event.read", "event.write", "object.read"], tool: (dependencies) => createK9ToolSets(dependencies).tournament };

export function recordedConnector<Id extends string = K9ActionId>(answers: Recordings, club_id: string, service: (string | Answer)[], permissions: Record<string, boolean> = { manage_tournaments: true }, kit = tournaments as unknown as Kit<Id>) {
  const sent: Sent[] = [];
  const subject_id = crypto.randomUUID();
  const context: RequestContext = {
    club_id, subject_id, request_id: crypto.randomUUID(), surface: "cli", provider: null, oauth_grant_id: subject_id, department_id: null,
    scopes: kit.scopes, capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  };
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test", accessToken: "x" }, { fetch: answering(answers, service, sent) });
  const tool = kit.tool({ client, write_safety: { async execute(_request, mutation) { return mutation(); } } });
  const call = (action_id: Id, input: Row) => tool.execute({
    action_id, input: { club_id, ...input }, context,
    capability_snapshot: { club_id, subject_id, member_id: subject_id, department_ids: [], sources: [], permissions, capability_version: context.capability_version!,
      generated_at: new Date().toISOString(), observed_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString() },
  });
  /** What the caller reads of a refusal: the real public form of the error. */
  const refusal = async (action_id: Id, input: Row) => {
    try {
      await call(action_id, input);
    } catch (error) {
      if (!isConnectorError(error)) throw error;
      const read = Object.values(kit.definitions[action_id].operations).find((operation) => operation.operation === input.operation)?.risk_class === "read";
      const content = publicToolError(context, "https://api.example.test", error, read ? "read" : "write", action_id).structuredContent as { code: string; message: string; detail?: string };
      return { code: content.code, message: content.message, detail: content.detail ?? "" };
    }
    throw new Error("not refused");
  };
  const writes = () => sent.filter((entry) => entry.method !== "GET");
  const preview = async (action_id: Id, input: Row) => {
    const result = await call(action_id, input);
    expect(result.status).toBe("confirmation_required");
    expect(writes()).toHaveLength(0);
    const { preview } = result.result as unknown as { preview: { preview_id: string; confirmation_token: string; summary: string; effects: Row[] } };
    expect(preview.summary.length).toBeLessThanOrEqual(1000);
    // No id in a sentence a person confirms.
    expect(preview.summary).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u);
    return { summary: preview.summary, effects: preview.effects, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } };
  };
  const confirmed = async (action_id: Id, input: Row) => {
    const { summary, effects, confirmation } = await preview(action_id, input);
    const result = await call(action_id, { ...input, confirmation });
    expect(writes()).toHaveLength(1);
    return { summary, effects, result: result.result as Row, write: writes()[0]! };
  };
  return { call, sent, writes, preview, confirmed, refusal };
}

/** Every path of `from` that `to` lacks or holds differently. */
export function lost(from: JsonValue, to: JsonValue | undefined, path = ""): string[] {
  if (from !== null && typeof from === "object") {
    if (to === null || typeof to !== "object") return [path];
    return Object.entries(from).flatMap(([key, value]) => lost(value as JsonValue, (to as Record<string, JsonValue>)[key], `${path}.${/^\d+$/u.test(key) ? "" : key}`));
  }
  return Object.is(from, to) ? [] : [path];
}
