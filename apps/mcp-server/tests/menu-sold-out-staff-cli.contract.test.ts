// Contract menu-sold-out-staff v1 (accepted by Tom 2026-12-11, DEV only), CLI part (§ 5, § 7 row
// comvenio-cli, MSO-A9):
// - cai.event.28 operation sold_out switches one item per call over the switch route
//   PUT /menu/events/menus/{event_menu_id}/sold-out/{menu_item_id} with {"sold_out": bool} (§ 3.1),
//   never the whole list without a version (§ 3.3: the list route answers 428 without If-Match).
// - The answer names sold_out and version (§ 3.1), also when switching off with false.
// - Exactly one write request; reads only check the event's club and that the card is the event's.
// - A saved switch whose answer has another form is SAVED_RESPONSE_UNREADABLE with the card's id,
//   never OUTCOME_UNKNOWN, never a second write. A 503 pruefung_nicht_moeglich (§ 1: the staff check
//   could not run, nothing written) is no unknown outcome either.
// The supply-service is built in parallel: every answer here is a sample of the contract's forms.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { CapabilitySnapshot } from "@comvenio/auth";
import { createComvenioApiClient, isConnectorError } from "@comvenio/comvenio-client";
import { publicReasonSentence, type RequestContext } from "@comvenio/connector-contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { domainToolName } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const MN = "cai.event.28.menu_list_assign_unassign" as const;
type Args = Parameters<typeof executeK8Operation>;

// Test identifiers, not real ones.
const club = "a1a1a1a1-1111-4111-8111-111111111111";
const otherClub = "a2a2a2a2-2222-4222-8222-222222222222";
const fest = "b1b1b1b1-1111-4111-8111-111111111111";
const area = "c1c1c1c1-1111-4111-8111-111111111111";
const eventMenu = "d1d1d1d1-1111-4111-8111-111111111111";
const otherCard = "d2d2d2d2-2222-4222-8222-222222222222";
const menu = "e1e1e1e1-1111-4111-8111-111111111111";
const item = "f1f1f1f1-1111-4111-8111-111111111111";
const subject = "abababab-1111-4111-8111-111111111111";
const k8Context = { club_id: club, subject_id: subject, request_id: "synthetic" } as Args[3];

const cards = [{ id: eventMenu, event_id: fest, menu_id: menu, event_area_id: area, club_id: club, sold_out_item_ids: [] }];
const switched = (soldOut: boolean, version = 7) => ({ event_menu_id: eventMenu, menu_item_id: item, sold_out: soldOut, version });

function k8Client(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path === `/events/${fest}`) return { id: fest, club_id: club, title: "Gründungsfest" };
      if (r.method === "GET" && r.path === `/menu/events/${fest}/menus`) return cards;
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[MN].input.safeParse({ club_id: club, ...raw });
async function run(raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[MN].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = k8Client(answers);
  const result = await executeK8Operation(MN, "sold_out", input, k8Context, client);
  expect(K8_ACTION_SCHEMAS[MN].output.safeParse(result).success).toBe(true);
  return { result: result as any, requests };
}
const writes = (requests: any[]) => requests.filter((r) => r.method !== "GET");
const ROUTE = `/menu/events/menus/${eventMenu}/sold-out/${item}`;

describe("§ 5: sold_out switches one item over the switch route", () => {
  test("input: event_id, event_menu_id, menu_item_id and sold_out; the whole list is refused", () => {
    expect(parse({ operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: true }).success).toBe(true);
    expect(parse({ operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: false }).success).toBe(true);
    expect(parse({ operation: "sold_out", event_id: fest, event_menu_id: eventMenu, sold_out_item_ids: [item] }).success).toBe(false);
    expect(parse({ operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item }).success).toBe(false);
    expect(parse({ operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: "ja" }).success).toBe(false);
  });

  test("on: exactly one PUT to the switch route with {sold_out: true}; the answer names sold_out and version", async () => {
    const { result, requests } = await run({ operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: true }, { [`PUT ${ROUTE}`]: switched(true) });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0]).toMatchObject({ method: "PUT", service: "supply", path: ROUTE, body: { sold_out: true } });
    expect(writes(requests)[0].body).toEqual({ sold_out: true });
    expect(writes(requests)[0].if_match).toBeUndefined();
    expect(result).toEqual(switched(true));
  });

  test("off: {sold_out: false}, the answer says false and the new version", async () => {
    const { result, requests } = await run({ operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: false }, { [`PUT ${ROUTE}`]: switched(false, 8) });
    expect(writes(requests)[0].body).toEqual({ sold_out: false });
    expect(result).toEqual(switched(false, 8));
  });

  test("a card that is not the event's is refused before anything is written", async () => {
    const input = K8_ACTION_SCHEMAS[MN].input.parse({ club_id: club, operation: "sold_out", event_id: fest, event_menu_id: otherCard, menu_item_id: item, sold_out: true }) as Args[2];
    const { client, requests } = k8Client({});
    const error = await executeK8Operation(MN, "sold_out", input, k8Context, client).then(() => null, (e) => e);
    expect(error).toMatchObject({ code: "NOT_FOUND", detail: "event_menu_not_in_event" });
    expect(writes(requests)).toEqual([]);
  });

  test("an event of another club is refused before anything is written", async () => {
    const input = K8_ACTION_SCHEMAS[MN].input.parse({ club_id: club, operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: true }) as Args[2];
    const requests: any[] = [];
    const client = { request: async (r: any) => { requests.push(r); if (r.path === `/events/${fest}`) return { id: fest, club_id: otherClub }; return cards; } } as unknown as Args[4];
    const error = await executeK8Operation(MN, "sold_out", input, k8Context, client).then(() => null, (e) => e);
    expect(isConnectorError(error)).toBe(true);
    expect(writes(requests)).toEqual([]);
  });

  test("the definition: preflight reads, then the switch route; critical and public", () => {
    const op = K8_ACTION_DEFINITIONS[MN].operations.sold_out!;
    expect(op.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET event /events/{event_id} preflight",
      "GET supply /menu/events/{event_id}/menus preflight",
      "PUT supply /menu/events/menus/{event_menu_id}/sold-out/{menu_item_id} mutation",
    ]);
    expect(op.risk_class).toBe("critical_write");
    expect(op.external_effect).toBe("comvenio_public");
  });

  test("the preview names the one item and on or off", async () => {
    const definition = K8_ACTION_DEFINITIONS[MN];
    const preview = await buildEventPreview(definition, definition.operations.sold_out!, { club_id: club, operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: true }, k8Context, k8Client({}).client);
    expect(preview.safe_summary).toContain("ausverkauft");
    expect(preview.safe_summary).not.toContain("ersetzt");
    const off = await buildEventPreview(definition, definition.operations.sold_out!, { club_id: club, operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: false }, k8Context, k8Client({}).client);
    expect(off.safe_summary).not.toBe(preview.safe_summary);
  });
});

describe("§ 1, § 3.1: refusals of the switch route", () => {
  const rc = (): RequestContext => ({
    request_id: "f9f9f9f9-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic",
    subject_id: subject, oauth_grant_id: "f8f8f8f8-2222-4222-8222-222222222222",
    club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
  });
  async function refusedWith(status: number, body: unknown) {
    const fetchImpl = (async () => Response.json(body, { status })) as unknown as typeof fetch;
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test" }, { fetch: fetchImpl });
    return client.request({ method: "PUT", service: "supply", path: ROUTE, context: rc(), body: { sold_out: true } }).then(() => null, (e) => e);
  }

  test("503 pruefung_nicht_moeglich: nothing written, no unknown outcome, the reason named", async () => {
    for (const body of [{ detail: "pruefung_nicht_moeglich" }, { detail: { code: "pruefung_nicht_moeglich" } }]) {
      const error = await refusedWith(503, body);
      expect(error).toMatchObject({ code: "CONFLICT", detail: "pruefung_nicht_moeglich", nothing_written: true });
      const shown = publicToolError(rc(), "https://mcpdev.comvenio.app", error, "write", MN);
      expect(shown.structuredContent).toMatchObject({ code: "CONFLICT", detail: "pruefung_nicht_moeglich" });
      expect(JSON.stringify(shown)).not.toContain("OUTCOME_UNKNOWN");
      expect(publicReasonSentence("CONFLICT", "pruefung_nicht_moeglich", "de")).toContain("nichts");
    }
  });

  test("a 503 of the same code from another service stays an outage", async () => {
    const fetchImpl = (async () => Response.json({ detail: "pruefung_nicht_moeglich" }, { status: 503 })) as unknown as typeof fetch;
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test" }, { fetch: fetchImpl });
    // The event-service's day route says it too (festival-areas v1 § 2.4, festival-areas-days-cli.contract.test.ts); a club-service does not.
    const error = await client.request({ method: "PUT", service: "club", path: "/x", context: rc(), body: {} }).then(() => null, (e) => e);
    expect(error.code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("422 (item not in the card's menu) is a refused input", async () => {
    const error = await refusedWith(422, { detail: "Artikel gehört nicht zur Karte." });
    expect(error.code).toBe("VALIDATION_FAILED");
  });
});

describe("MSO-A9 through the connector: saved is success or SAVED_RESPONSE_UNREADABLE, never OUTCOME_UNKNOWN", () => {
  const realFetch = globalThis.fetch;
  const puts: string[] = [];
  afterEach(() => {
    globalThis.fetch = realFetch;
    puts.length = 0;
  });

  const requestContext: RequestContext = {
    request_id: "a7a7a7a7-1111-4111-8111-111111111111", surface: "mcp", provider: "openai", subject_id: subject,
    oauth_grant_id: "a6a6a6a6-2222-4222-8222-222222222222", club_id: club, department_id: null,
    scopes: ["club.read", "event.read", "event.write"], capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  };
  function snapshot(): CapabilitySnapshot {
    const now = new Date();
    return {
      subject_id: subject, member_id: "a5a5a5a5-3333-4333-8333-333333333333", club_id: club, department_ids: [],
      permissions: { view_events: true, manage_events: true, manage_menus: true }, sources: [], capability_version: "C".repeat(43),
      generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
    };
  }
  async function connect(store: InMemoryDomainStateStore): Promise<Client> {
    const transportContext: StatelessTransportContext = {
      provider_request: { request_id: requestContext.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: new Date().toISOString() },
      request: requestContext, capability_snapshot: snapshot(), backend_actor_token: "backend-actor-token-0123456789", risk: "write",
    };
    const server = createRuntimeServer({
      environment: "development", api_base_url: "https://api.example.test", public_origin: "https://mcpdev.comvenio.app",
      context: transportContext, domain_state_store: store, release_scope: "full_connector_v1",
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
    return client;
  }
  function serve(put: () => Response) {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = new URL(url instanceof Request ? url.url : String(url));
      const method = init?.method ?? "GET";
      if (method === "GET" && target.pathname.endsWith(`/events/${fest}`)) return Response.json({ id: fest, club_id: club, title: "Gründungsfest" });
      if (method === "GET" && target.pathname.endsWith(`/menu/events/${fest}/menus`)) return Response.json(cards);
      if (method === "PUT") {
        puts.push(target.pathname);
        if (target.pathname.endsWith(ROUTE)) return put();
      }
      return Response.json({ detail: "unexpected" }, { status: 404 });
    }) as unknown as typeof fetch;
  }
  type Answer = { isError?: boolean; structuredContent: Record<string, any>; content: { type: string; text: string }[]; _meta?: Record<string, any> };
  async function switchOn(store: InMemoryDomainStateStore, key: string): Promise<Answer> {
    const client = await connect(store);
    let preview: Answer;
    try {
      preview = await client.callTool({ name: domainToolName(MN), arguments: { input: { operation: "sold_out", event_id: fest, event_menu_id: eventMenu, menu_item_id: item, sold_out: true }, idempotency_key: key } }) as unknown as Answer;
    } finally {
      await client.close();
    }
    expect(preview.isError).not.toBe(true);
    const confirmation = preview._meta?.["comvenio/confirmation"] as Record<string, string>;
    const second = await connect(store);
    try {
      return await second.callTool({ name: "action_confirm", arguments: confirmation }) as unknown as Answer;
    } finally {
      await second.close();
    }
  }

  test("the contract's answer is a success with sold_out and version; one PUT", async () => {
    serve(() => Response.json(switched(true, 9)));
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await switchOn(store, "a4a4a4a4-0001-4001-8001-000000000001");
      expect(answer.isError).not.toBe(true);
      expect(answer.structuredContent.result).toEqual(switched(true, 9));
      expect(puts).toHaveLength(1);
      expect(puts[0]!.endsWith(ROUTE)).toBe(true);
    } finally {
      await store.close();
    }
  });

  for (const [name, body] of [
    ["the old card answer (whole list)", { ...cards[0], sold_out_item_ids: [item] }],
    ["without version", { event_menu_id: eventMenu, menu_item_id: item, sold_out: true }],
    ["another item", { ...switched(true), menu_item_id: otherCard }],
    ["the other value", switched(false)],
  ] as const) {
    test(`${name}: SAVED_RESPONSE_UNREADABLE with the card's id, one PUT`, async () => {
      serve(() => Response.json(body));
      const store = new InMemoryDomainStateStore();
      try {
        const answer = await switchOn(store, "a4a4a4a4-0002-4002-8002-000000000002");
        expect(answer.isError).toBe(true);
        expect(answer.structuredContent).toMatchObject({ code: "SAVED_RESPONSE_UNREADABLE", saved_id: eventMenu });
        expect(JSON.stringify(answer)).not.toContain("OUTCOME_UNKNOWN");
        expect(puts).toHaveLength(1);
      } finally {
        await store.close();
      }
    });
  }

  test("an answer without JSON: SAVED_RESPONSE_UNREADABLE with the card's id, one PUT", async () => {
    serve(() => new Response("<html>ok</html>", { status: 200, headers: { "Content-Type": "text/html" } }));
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await switchOn(store, "a4a4a4a4-0003-4003-8003-000000000003");
      expect(answer.structuredContent).toMatchObject({ code: "SAVED_RESPONSE_UNREADABLE", saved_id: eventMenu });
      expect(puts).toHaveLength(1);
    } finally {
      await store.close();
    }
  });
});

describe("§ 5: documentation", () => {
  for (const file of ["docs/veranstaltungen.md", "docs/en/veranstaltungen.md"]) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      expect(text).not.toContain("sold_out_item_ids");
      expect(text).toContain("\"operation\":\"sold_out\",\"event_id\":\"<event-id>\",\"event_menu_id\":");
      expect(text).toContain("\"menu_item_id\":");
      expect(text).toContain("`version`");
    });
  }
});
