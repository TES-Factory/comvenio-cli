import { afterEach, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { RequestContext } from "@comvenio/connector-contracts";

import { domainToolName, writesNothing } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";

// Signing up through the whole runtime: before the write the connector asks which competitions are open. That is a POST,
// but it writes nothing, so a refused sign-up is a plain refusal. fetch is stubbed; nothing leaves this process.
const CLUB = "00000000-0000-4000-8000-00000000c001", CUP = "00000000-0000-4000-8000-000000000003", MAIN = "00000000-0000-4000-8000-000000000004";
const subject = "a5a5a5a5-1111-4111-8111-111111111111", registration = "cai.turnier.11.registration";
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Answer = { isError?: boolean; content: { text: string }[]; structuredContent: Record<string, any>; _meta?: Record<string, any> };
/** Orders the same sign-up twice with the same key; `refusal` is what the service says to the write. */
async function signUp(refusal: { status: number; body: unknown } | "drop", input: Record<string, unknown>) {
  const now = new Date(), writes: string[] = [], said: Record<string, any>[] = [];
  let asked = 0;
  const request: RequestContext = {
    request_id: "a5a5a5a5-4444-4444-8444-444444444444", subject_id: subject, club_id: CLUB, department_id: null, oauth_grant_id: "a5a5a5a5-5555-4555-8555-555555555555",
    scopes: ["club.read", "club.write", "event.read", "event.write"], provider: null, surface: "cli", capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  };
  const context: StatelessTransportContext = {
    provider_request: { request_id: request.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: now.toISOString() },
    request, backend_actor_token: "backend-actor-token-0123456789", risk: "write",
    capability_snapshot: { subject_id: subject, member_id: "a5a5a5a5-3333-4333-8333-333333333333", club_id: CLUB, department_ids: [], permissions: { view_tournaments: true }, sources: [], capability_version: "C".repeat(43),
      generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString() },
  };
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(url instanceof Request ? url.url : String(url)).pathname, method = init?.method ?? "GET";
    if (path.endsWith("/presets")) return Response.json({ presets: [], capabilities: { tournament_management: { supported: true, enabled: true } } });
    if (path.endsWith("/register/options")) {
      asked++;
      return Response.json({ competitions: [{ competition_id: MAIN, title: "Watten", entry_kind: "pair", as: input.token ? [] : ["team", "solo"] }] });
    }
    if (method === "GET") return Response.json({ id: CUP, title: "Preiswatten", competitions: [] });
    writes.push(`${method} ${path.replace(/^\/[a-z]+/u, "")}`);
    if (refusal === "drop") throw new TypeError("fetch failed");
    return Response.json(refusal.body, { status: refusal.status });
  }) as unknown as typeof fetch;
  const store = new InMemoryDomainStateStore();
  const server = createRuntimeServer({
    environment: "development", api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth", public_origin: "https://mcpdev.comvenio.app",
    context, domain_state_store: store, release_scope: "full_connector_v1",
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await client.connect(clientTransport);
  try {
    const tool = async (name: string, args: Record<string, unknown>) => await client.callTool({ name, arguments: args }) as unknown as Answer;
    const idempotency_key = crypto.randomUUID();
    for (let turn = 0; turn < 2; turn++) {
      const first = await tool(domainToolName(registration), { input: { tournament_id: CUP, ...input }, idempotency_key });
      const held = first._meta?.["comvenio/confirmation"];
      const out = first.isError || !held ? first
        : await tool("action_confirm", { preview_id: held.preview_id, confirmation_token: held.confirmation_token, idempotency_key: held.idempotency_key });
      said.push({ code: out.structuredContent.code, text: JSON.stringify(out.structuredContent) });
    }
  } finally {
    await client.close();
    await store.close();
  }
  expect(asked).toBeGreaterThan(0);
  return { said, writes };
}
const register = { operation: "register", as: "solo", display_name: "Vera", notice: 2, hide_name: false, competition_id: MAIN };
const accept = { operation: "accept", token: "t".repeat(43), display_name: "Vera", notice: 2, hide_name: false };

for (const [name, input] of [["register", register], ["accept", accept]] as const) {
  test(`${name}: a refused sign-up says why, claims no written part and frees its key`, async () => {
    const { said, writes } = await signUp({ status: 409, body: { detail: "already_registered" } }, input);
    expect(said.map((entry) => entry.code)).toEqual(["CONFLICT", "CONFLICT"]);
    expect(said[0]!.text).toContain("schon angemeldet");
    expect(said[0]!.text).not.toContain("bereits geschrieben");
    expect(writes).toHaveLength(2);
  });
  test(`${name}: a sign-up without an answer stays unclear and keeps its key`, async () => {
    const { said, writes } = await signUp("drop", input);
    expect(said.map((entry) => entry.code)).toEqual(["OUTCOME_UNKNOWN", "CONFLICT"]);
    expect(writes).toHaveLength(1);
  });
}

test("an unknown invitation says so, and not that something is missing", async () => {
  const { said, writes } = await signUp({ status: 404, body: { detail: "invitation_not_found" } }, { ...register, invitation_token: "i".repeat(43) });
  expect(said[0]!.code).toBe("NOT_FOUND");
  expect(said[0]!.text).toContain("diese Einladung gibt es nicht");
  expect(writes.length).toBeGreaterThan(0);
});

test("only the question for open competitions in the player's view of the bound club writes nothing", () => {
  const context = { club_id: CLUB } as RequestContext;
  const asked = { method: "POST" as const, service: "tournament", context, path: `/v2/tournaments/${CUP}/register/options`, query: { club_id: CLUB, view: "player" }, body: {},
    writes_nothing: true as const, redirect: "manual" as const };
  for (const body of [{}, { token: "x" }, { invitation_token: "x" }] as Record<string, string>[]) expect(writesNothing({ ...asked, body })).toBe(true);
  for (const other of [
    { ...asked, path: `/v2/tournaments/${CUP}/register` }, { ...asked, path: asked.path + "/x" }, { ...asked, method: "PUT" as const }, { ...asked, service: "finance" },
    { ...asked, body: { token: "x", as: "solo" } }, { ...asked, body: undefined }, { ...asked, query: undefined }, { ...asked, query: { club_id: CLUB, view: "management" } },
    { ...asked, query: { club_id: CUP, view: "player" } }, { ...asked, redirect: undefined }, { ...asked, writes_nothing: undefined },
  ]) expect(writesNothing(other)).toBe(false);
});
