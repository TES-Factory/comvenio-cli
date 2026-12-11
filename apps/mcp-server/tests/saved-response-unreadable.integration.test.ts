// A write the service saved (2xx) whose answer does not fit the action's output schema is no
// unknown outcome (decision 2026-12-11): the connector answers SAVED_RESPONSE_UNREADABLE with the
// id of the saved object where it is certain, and a repeat with the same key answers the same
// without writing again. OUTCOME_UNKNOWN stays where the outcome is really unknown: a timeout, a
// lost connection, a 5xx after sending — there the key stays held.
// Before: every tool set checked the answer after the write coordinator had stored it and threw
// UPSTREAM_UNAVAILABLE, which a write turns into OUTCOME_UNKNOWN; a repeat with the same key met
// the stored answer and failed the same way for 24 hours (simulation on DEV, cai.club.02.update).
import { afterEach, describe, expect, test } from "bun:test";

import type { CapabilitySnapshot } from "@comvenio/auth";
import { renderPublicError, type RequestContext } from "@comvenio/connector-contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { domainToolName } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { PUBLIC_TOOL_ERROR_OUTPUT_SCHEMA } from "../src/public-error-output.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";

// Test identifiers, not real ones.
const clubId = "51515151-5151-4515-8515-515151515151";
const subjectId = "52525252-5252-4525-8525-525252525252";
const familyId = "53535353-5353-4535-8535-535353535353";
const memberId = "54545454-5454-4545-8545-545454545454";
const familyAdd = domainToolName("cai.member.09.family_add");

const context: RequestContext = {
  request_id: "55555555-5555-4555-8555-555555555555",
  surface: "mcp",
  provider: "openai",
  subject_id: subjectId,
  oauth_grant_id: "56565656-5656-4565-8565-565656565656",
  club_id: clubId,
  department_id: null,
  scopes: ["club.read", "admin.write"],
  capability_version: "C".repeat(43),
  locale: "de-DE",
  timezone: "Europe/Berlin",
};

function snapshot(): CapabilitySnapshot {
  const now = new Date();
  return {
    subject_id: subjectId,
    member_id: memberId,
    club_id: clubId,
    department_ids: [],
    permissions: { manage_members: true, view_members: true },
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

async function connect(store: InMemoryDomainStateStore): Promise<Client> {
  const transportContext: StatelessTransportContext = {
    provider_request: {
      request_id: context.request_id,
      provider: "openai",
      client_kind: "chatgpt",
      authenticated: true,
      protocol_version: null,
      received_at: new Date().toISOString(),
    },
    request: context,
    capability_snapshot: snapshot(),
    backend_actor_token: "backend-actor-token-0123456789",
    risk: "write",
  };
  const server = createRuntimeServer({
    environment: "development",
    api_base_url: "https://api.example.test",
    public_origin: "https://mcpdev.comvenio.app",
    context: transportContext,
    domain_state_store: store,
    release_scope: "full_connector_v1",
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await client.connect(clientTransport);
  return client;
}

type Answer = { isError?: boolean; structuredContent: Record<string, unknown>; content: { type: string; text: string }[] };

const realFetch = globalThis.fetch;
const posts: string[] = [];

/** Every POST of the family answers as given; nothing else is expected. */
function serve(answer: () => Promise<Response> | Response): void {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = new URL(url instanceof Request ? url.url : String(url));
    if ((init?.method ?? "GET") === "POST" && target.pathname.endsWith("/families/")) {
      posts.push(target.pathname);
      return answer();
    }
    return Response.json({ detail: "unexpected" }, { status: 404 });
  }) as unknown as typeof fetch;
}

// The club comes from the sign-in (bindOAuthClub); the input names only the family.
const family = { family: { name: "Familie Huber", responsible_member_id: memberId } };

async function add(store: InMemoryDomainStateStore, key: string): Promise<Answer> {
  const client = await connect(store);
  try {
    return await client.callTool({ name: familyAdd, arguments: { input: family, idempotency_key: key } }) as unknown as Answer;
  } finally {
    await client.close();
  }
}

describe("saved, but the answer does not fit (decision 2026-12-11)", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
    posts.length = 0;
  });

  test("2xx with an unexpected form: SAVED_RESPONSE_UNREADABLE with the id, no OUTCOME_UNKNOWN", async () => {
    // The family was saved; responsible_member_id is missing in the answer, so the output check fails.
    serve(() => Response.json({ id: familyId, club_id: clubId, name: "Familie Huber" }, { status: 201 }));
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await add(store, "57575757-5757-4575-8575-575757575757");
      expect(answer.isError).toBe(true);
      expect(answer.structuredContent).toMatchObject({
        code: "SAVED_RESPONSE_UNREADABLE",
        message: "Gespeichert, die Antwort des Dienstes war aber nicht lesbar.",
        saved_id: familyId,
      });
      expect(JSON.stringify(answer)).not.toContain("OUTCOME_UNKNOWN");
      expect(JSON.stringify(answer)).not.toContain("24 Stunden");
      expect(answer.content[0]!.text).toContain(`Kennung: ${familyId}`);
      // The form is one of the published error forms (BUG 4fd71f53).
      expect(PUBLIC_TOOL_ERROR_OUTPUT_SCHEMA.safeParse(answer.structuredContent).success).toBe(true);
      expect(posts).toHaveLength(1);
    } finally {
      await store.close();
    }
  });

  test("a repeat with the same key is no lock: the same answer, no second POST", async () => {
    serve(() => Response.json({ id: familyId, club_id: clubId, name: "Familie Huber" }, { status: 201 }));
    const store = new InMemoryDomainStateStore();
    try {
      const key = "58585858-5858-4585-8585-585858585858";
      const first = await add(store, key);
      const again = await add(store, key);
      for (const answer of [first, again]) {
        expect(answer.structuredContent).toMatchObject({ code: "SAVED_RESPONSE_UNREADABLE", saved_id: familyId });
      }
      expect(posts).toHaveLength(1);
    } finally {
      await store.close();
    }
  });

  test("an answer without a certain id names none", async () => {
    serve(() => Response.json({ name: "Familie Huber", id: "keine-kennung" }, { status: 201 }));
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await add(store, "59595959-5959-4595-8595-595959595959");
      expect(answer.structuredContent.code).toBe("SAVED_RESPONSE_UNREADABLE");
      expect("saved_id" in answer.structuredContent).toBe(false);
      expect(answer.content[0]!.text).not.toContain("Kennung:");
    } finally {
      await store.close();
    }
  });

  test("a timeout stays OUTCOME_UNKNOWN and keeps the key: the repeat sends nothing", async () => {
    serve(() => {
      const error = new Error("The operation was aborted.");
      error.name = "AbortError";
      throw error;
    });
    const store = new InMemoryDomainStateStore();
    try {
      const key = "5a5a5a5a-5a5a-45a5-85a5-5a5a5a5a5a5a";
      const first = await add(store, key);
      expect(first.isError).toBe(true);
      expect(first.structuredContent.code).toBe("OUTCOME_UNKNOWN");
      expect("saved_id" in first.structuredContent).toBe(false);
      const again = await add(store, key);
      expect(again.isError).toBe(true);
      expect(again.structuredContent.code).not.toBe("SAVED_RESPONSE_UNREADABLE");
      expect(posts).toHaveLength(1);
    } finally {
      await store.close();
    }
  });

  test("a 5xx after sending stays OUTCOME_UNKNOWN", async () => {
    serve(() => Response.json({ detail: "down" }, { status: 503 }));
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await add(store, "5b5b5b5b-5b5b-45b5-85b5-5b5b5b5b5b5b");
      expect(answer.structuredContent.code).toBe("OUTCOME_UNKNOWN");
    } finally {
      await store.close();
    }
  });

  test("the public error list carries the code in both languages", () => {
    const de = renderPublicError({ code: "SAVED_RESPONSE_UNREADABLE", lang: "de" });
    const en = renderPublicError({ code: "SAVED_RESPONSE_UNREADABLE", lang: "en" });
    expect(de.message).toBe("Gespeichert, die Antwort des Dienstes war aber nicht lesbar.");
    expect(en.message).toBe("Saved, but the service's answer could not be read.");
    expect(de.help).toBe("fehler/saved-response-unreadable");
  });
});
