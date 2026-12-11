// Decision 2026-12-11 ("eigene klare Meldungen, ohne Sperre"), homepage-datenanker v1.5.3:
// 1. The service answered the write with 2xx, but the read-back does not show a sent field
//    (field_not_saved): FIELD_NOT_SAVED "Feld nicht übernommen: <Feld>", no 24-hour lock. The
//    change still counts as not saved (v1.5 § 9 Nr. 4). A repeat with the same key sends again;
//    after a create (POST) it answers the same without creating a second object.
// 2. The service answered the write with 2xx but no JSON: SAVED_RESPONSE_UNREADABLE without
//    saved_id; a repeat with the same key answers the same and writes nothing again.
// Before: both ended as OUTCOME_UNKNOWN (write_step_partial or unanswered) and kept the key held
// for 24 hours.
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
const clubId = "71717171-7171-4717-8717-717171717171";
const subjectId = "72727272-7272-4727-8727-727272727272";
const planId = "73737373-7373-4737-8737-737373737373";
const eventId = "74747474-7474-4747-8747-747474747474";
const markerId = "75757575-7575-4757-8757-757575757575";
const memberId = "77777777-7777-4777-8777-777777777777";

const context: RequestContext = {
  request_id: "78787878-7878-4787-8787-787878787878",
  surface: "mcp",
  provider: "openai",
  subject_id: subjectId,
  oauth_grant_id: "79797979-7979-4797-8797-797979797979",
  club_id: clubId,
  department_id: null,
  scopes: ["club.read", "admin.write", "event.read", "event.write"],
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
    permissions: { manage_members: true, view_members: true, manage_events: true, view_events: true },
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

async function call(store: InMemoryDomainStateStore, action: string, input: Record<string, unknown>, key: string): Promise<Answer> {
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
  try {
    return await client.callTool({ name: domainToolName(action), arguments: key ? { input, idempotency_key: key } : { input } }) as unknown as Answer;
  } finally {
    await client.close();
  }
}

type Answer = { isError?: boolean; structuredContent: Record<string, unknown>; content: { type: string; text: string }[] };

const realFetch = globalThis.fetch;
const requests: string[] = [];

/** Answers by "METHOD path"; anything else is 404. */
function serve(routes: Record<string, () => Response>): void {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = new URL(url instanceof Request ? url.url : String(url));
    const route = `${init?.method ?? "GET"} ${target.pathname}`;
    requests.push(route);
    const answer = routes[route];
    return answer ? answer() : Response.json({ detail: "unexpected" }, { status: 404 });
  }) as unknown as typeof fetch;
}
const count = (route: string) => requests.filter((entry) => entry === route).length;

const PATCH_PLAN = `PATCH /event/events/map-plans/${planId}`;
const READ_PLAN = `GET /event/events/map-plans/${planId}/map`;
const POST_MARKER = "POST /event/events/map-markers";
const POST_FAMILY = "POST /member/families/";

describe("field not taken over, no lock (homepage-datenanker v1.5.3)", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
    requests.length = 0;
  });

  test("PATCH 200, read-back without the field: FIELD_NOT_SAVED names the field; the repeat sends again", async () => {
    serve({
      [PATCH_PLAN]: () => Response.json({ id: planId, event_id: eventId, name: "Festplatz" }),
      [READ_PLAN]: () => Response.json({ plan: { id: planId, event_id: eventId, name: "Festplatz" }, zones: [], tables: [] }),
    });
    const store = new InMemoryDomainStateStore();
    try {
      const key = "7a7a7a7a-7a7a-47a7-87a7-7a7a7a7a7a7a";
      const input = { plan_id: planId, changes: { public_stand_date: "2026-12-09" } };
      const first = await call(store, "cai.plan.04.update", input, key);
      expect(first.isError).toBe(true);
      expect(first.structuredContent).toMatchObject({
        code: "FIELD_NOT_SAVED",
        message: "Feld nicht übernommen: public_stand_date.",
        fields: ["public_stand_date"],
      });
      expect(JSON.stringify(first)).not.toContain("OUTCOME_UNKNOWN");
      expect(JSON.stringify(first)).not.toContain("24 Stunden");
      expect(first.content[0]!.text).toContain("Feld nicht übernommen: public_stand_date.");
      expect(PUBLIC_TOOL_ERROR_OUTPUT_SCHEMA.safeParse(first.structuredContent).success).toBe(true);
      // No lock: the same key sends the change again instead of meeting "running".
      const again = await call(store, "cai.plan.04.update", input, key);
      expect(again.structuredContent.code).toBe("FIELD_NOT_SAVED");
      expect(count(PATCH_PLAN)).toBe(2);
    } finally {
      await store.close();
    }
  });

  test("a create (POST) whose field was not taken over: the repeat answers the same, no second object", async () => {
    serve({
      [`GET /event/events/${eventId}/map`]: () => Response.json({ marker_visibility: true, plans: [] }),
      [POST_MARKER]: () => Response.json({ id: markerId, event_id: eventId, marker_type: "info" }, { status: 201 }),
    });
    const store = new InMemoryDomainStateStore();
    try {
      const key = "7b7b7b7b-7b7b-47b7-87b7-7b7b7b7b7b7b";
      const input = { operation: "create", marker: { event_id: eventId, marker_type: "info", is_public: false } };
      for (let round = 0; round < 2; round++) {
        const answer = await call(store, "cai.plan.08.marker_create_update_delete", input, key);
        // The entry exists: its id, so the field is set by a change instead of a second create.
        expect(answer.structuredContent).toMatchObject({ code: "FIELD_NOT_SAVED", fields: ["is_public"], saved_id: markerId });
        expect(answer.content[0]!.text).toContain(`Angelegt, Kennung: ${markerId}`);
      }
      expect(count(POST_MARKER)).toBe(1);
    } finally {
      await store.close();
    }
  });

  test("deleting a value is not confirmed by a read without the field (codex v1.5.3, 5)", async () => {
    serve({
      [PATCH_PLAN]: () => Response.json({ id: planId, event_id: eventId, name: "Festplatz" }),
      [READ_PLAN]: () => Response.json({ plan: { id: planId, event_id: eventId, name: "Festplatz" }, zones: [], tables: [] }),
    });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, "cai.plan.04.update", { plan_id: planId, changes: { public_stand_date: null } }, "7f7f7f7f-7f7f-47f7-87f7-7f7f7f7f7f7f");
      expect(answer.structuredContent).toMatchObject({ code: "FIELD_NOT_SAVED", fields: ["public_stand_date"] });
      expect("saved_id" in answer.structuredContent).toBe(false);
    } finally {
      await store.close();
    }
  });

  test("an explicit null after deleting is confirmed", async () => {
    serve({
      [PATCH_PLAN]: () => Response.json({ id: planId, event_id: eventId, name: "Festplatz", public_stand_date: null }),
      [READ_PLAN]: () => Response.json({ plan: { id: planId, event_id: eventId, name: "Festplatz", public_stand_date: null }, zones: [], tables: [] }),
    });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, "cai.plan.04.update", { plan_id: planId, changes: { public_stand_date: null } }, "80808080-8080-4808-8808-808080808080");
      expect(answer.isError).not.toBe(true);
    } finally {
      await store.close();
    }
  });

  test("the public error list carries FIELD_NOT_SAVED in both languages", () => {
    expect(renderPublicError({ code: "FIELD_NOT_SAVED", lang: "de" }).message).toBe("Feld nicht übernommen.");
    expect(renderPublicError({ code: "FIELD_NOT_SAVED", lang: "en" }).message).toBe("Field not taken over.");
    expect(renderPublicError({ code: "FIELD_NOT_SAVED", lang: "de" }).help).toBe("fehler/field-not-saved");
  });
});

describe("2xx without JSON (decision 2026-12-11)", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
    requests.length = 0;
  });

  test("SAVED_RESPONSE_UNREADABLE without saved_id; the repeat writes nothing again", async () => {
    serve({ [POST_FAMILY]: () => new Response("<html>ok</html>", { status: 201, headers: { "content-type": "text/html" } }) });
    const store = new InMemoryDomainStateStore();
    try {
      const key = "7c7c7c7c-7c7c-47c7-87c7-7c7c7c7c7c7c";
      const input = { family: { name: "Familie Huber", responsible_member_id: memberId } };
      for (let round = 0; round < 2; round++) {
        const answer = await call(store, "cai.member.09.family_add", input, key);
        expect(answer.isError).toBe(true);
        expect(answer.structuredContent.code).toBe("SAVED_RESPONSE_UNREADABLE");
        expect("saved_id" in answer.structuredContent).toBe(false);
        expect(answer.content[0]!.text).not.toContain("Kennung:");
      }
      expect(count(POST_FAMILY)).toBe(1);
    } finally {
      await store.close();
    }
  });

  test("a 5xx without JSON stays OUTCOME_UNKNOWN", async () => {
    serve({ [POST_FAMILY]: () => new Response("<html>down</html>", { status: 503 }) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, "cai.member.09.family_add", { family: { name: "Familie Huber", responsible_member_id: memberId } }, "7d7d7d7d-7d7d-47d7-87d7-7d7d7d7d7d7d");
      expect(answer.structuredContent.code).toBe("OUTCOME_UNKNOWN");
    } finally {
      await store.close();
    }
  });

  test("a read with 2xx without JSON is no saved write", async () => {
    serve({ [READ_PLAN]: () => new Response("<html>ok</html>", { status: 200 }) });
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await call(store, "cai.plan.02.show", { plan_id: planId }, "");
      expect(answer.isError).toBe(true);
      expect(answer.structuredContent.code).not.toBe("SAVED_RESPONSE_UNREADABLE");
    } finally {
      await store.close();
    }
  });
});
