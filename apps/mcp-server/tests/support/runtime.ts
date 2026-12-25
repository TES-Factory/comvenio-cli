import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { OAuthScope, RequestContext } from "@comvenio/connector-contracts";

import { domainToolName } from "../../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../../src/domain-state-store.ts";
import type { StatelessTransportContext } from "../../src/http/types.ts";
import { createRuntimeServer } from "../../src/runtime-tools.ts";

/** Who calls and what the server keeps between two calls of the same person, for a test that repeats one. */
export const samePerson = () => ({ subject_id: crypto.randomUUID() as string, oauth_grant_id: crypto.randomUUID() as string, store: new InMemoryDomainStateStore() });
export type ToolAnswer = { isError?: boolean; content: { text: string }[]; structuredContent: Record<string, any>; _meta?: Record<string, any> };

/**
 * One tool call through the whole runtime of the connector, with `fetch` in place of the network: what the person
 * reads, not what the tool set returns. A DEV-only action runs only against the fixed DEV addresses, so they stand here.
 */
export async function throughRuntime(club_id: string, action: string, input: Record<string, unknown>, fetch: typeof globalThis.fetch, more: { permissions?: Record<string, boolean>; scopes?: OAuthScope[]; person?: ReturnType<typeof samePerson>; idempotency_key?: string; confirm?: boolean } = {}): Promise<ToolAnswer> {
  const { subject_id, oauth_grant_id, store } = more.person ?? samePerson(), now = new Date();
  const request: RequestContext = {
    request_id: crypto.randomUUID(), subject_id, club_id, department_id: null, oauth_grant_id,
    scopes: more.scopes ?? ["club.read", "event.read", "event.write", "booking.read", "object.read", "object.write"], provider: null, surface: "cli",
    capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  };
  const context: StatelessTransportContext = {
    provider_request: { request_id: request.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: now.toISOString() },
    request, backend_actor_token: "backend-actor-token-0123456789", risk: "write",
    capability_snapshot: { subject_id, member_id: subject_id, club_id, department_ids: [], permissions: more.permissions ?? { manage_tournaments: true, manage_objects: true }, sources: [],
      capability_version: "C".repeat(43), generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString() },
  };
  // The API client keeps the fetch it finds while the server is built: the stand-in comes first, or the calls go out.
  const real = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    const server = createRuntimeServer({
      environment: "development", api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth", public_origin: "https://mcpdev.comvenio.app",
      context, domain_state_store: store, release_scope: "full_connector_v1",
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
    try {
      // `confirm`: `input` is the confirmation a preview handed out, and action_confirm carries it out.
      const call = more.confirm ? { name: "action_confirm", arguments: input }
        : { name: domainToolName(action), arguments: { input, idempotency_key: more.idempotency_key ?? crypto.randomUUID() } };
      return await client.callTool(call) as unknown as ToolAnswer;
    } finally {
      await client.close();
    }
  } finally {
    globalThis.fetch = real;
    if (!more.person) await store.close();
  }
}
