// Contract area-color-palette v1 (accepted by Tom 2026-12-11, DEV only), CLI part (§ 5, § 6 row
// comvenio-cli, ACP-A1, ACP-A6):
// - cai.event.09 add, update and bulk take as color only a value of the palette (§ 1, hex in upper or
//   lower case) or null; the refusal names the allowed values. update without color sends no color.
// - copy takes and sends source_area_ids (the service field), no longer source_event_id (§ 0, § 5).
// - The palette is a byte copy of the event-service fixture tests/fixtures/area_color_palette_v1.json,
//   held with its checksum (§ 3).
// - A 422 farbe_nicht_in_palette of the service reaches the caller with the allowed values; an answer
//   with null fields is a success, an unreadable one SAVED_RESPONSE_UNREADABLE with the area id,
//   never OUTCOME_UNKNOWN (ACP-A6).
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { CapabilitySnapshot } from "@comvenio/auth";
import { createComvenioApiClient, isConnectorError } from "@comvenio/comvenio-client";
import { AREA_COLOR_PALETTE, publicReasonSentence, type RequestContext } from "@comvenio/connector-contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { domainToolName } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const AREA = "cai.event.09.area_list_add_show_update_delete_bulk_copy" as const;
type Args = Parameters<typeof executeK8Operation>;

// Test identifiers, not real ones.
const club = "a1a1a1a1-1111-4111-8111-111111111111";
const otherClub = "a2a2a2a2-2222-4222-8222-222222222222";
const event = "b1b1b1b1-1111-4111-8111-111111111111";
const day = "b2b2b2b2-2222-4222-8222-222222222222";
const foreignEvent = "b3b3b3b3-3333-4333-8333-333333333333";
const area = "c1c1c1c1-1111-4111-8111-111111111111";
const area2 = "c2c2c2c2-2222-4222-8222-222222222222";
const foreignArea = "c3c3c3c3-3333-4333-8333-333333333333";
const subject = "d1d1d1d1-1111-4111-8111-111111111111";
const k8Context = { club_id: club, subject_id: subject, request_id: "synthetic" } as Args[3];

/** § 1 of the contract, typed off independently of the fixture. */
const TABLE: [string, string][] = [
  ["rot", "#d0312d"], ["orange", "#c4600a"], ["senf", "#9a7b00"], ["oliv", "#6b8e23"], ["gruen", "#2e8b47"],
  ["petrol", "#00807a"], ["tuerkis", "#1288a8"], ["blau", "#2f6fb3"], ["indigo", "#5b5bd6"], ["violett", "#9b4fc0"],
  ["magenta", "#c2387a"], ["braun", "#9c6b3c"], ["grau", "#6b7280"],
];
/** SHA-256 of the fixture: two-space JSON, LF, final newline, 885 bytes (same bytes as the event-service file). */
const FIXTURE_SHA256 = "f8cc7c112e080283034930c02dc023a843da9a5389e03ba4f10420e7ec176bbd";

describe("§ 1, § 3: the palette is the fixture of the event-service", () => {
  const raw = readFileSync(resolve(here, "fixtures/area_color_palette_v1.json"));

  test("the fixture copy keeps its checksum", () => {
    expect(createHash("sha256").update(raw).digest("hex")).toBe(FIXTURE_SHA256);
  });

  test("the fixture is § 1 in its order, and the CLI builds its list from exactly that", () => {
    const fixture = JSON.parse(raw.toString("utf8"));
    expect(fixture).toEqual({ fassung: 1, farben: TABLE.map(([schluessel, hex]) => ({ schluessel, hex })) });
    expect(AREA_COLOR_PALETTE).toEqual(fixture);
  });
});

function k8Client(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: club, title: "Gründungsfest" };
      if (r.method === "GET" && r.path === `/events/${day}`) return { id: day, club_id: club, title: "Samstag" };
      if (r.method === "GET" && r.path === `/events/${foreignEvent}`) return { id: foreignEvent, club_id: otherClub, title: "Fremdes Fest" };
      if (r.method === "GET" && r.path === `/events/areas/${area}`) return { id: area, event_id: event };
      if (r.method === "GET" && r.path === `/events/areas/${area2}`) return { id: area2, event_id: event };
      if (r.method === "GET" && r.path === `/events/areas/${foreignArea}`) return { id: foreignArea, event_id: foreignEvent };
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[AREA].input.safeParse({ club_id: club, ...raw });
async function run(raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[AREA].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = k8Client(answers);
  const result = await executeK8Operation(AREA, raw.operation as string, input, k8Context, client);
  expect(K8_ACTION_SCHEMAS[AREA].output.safeParse(result).success).toBe(true);
  return { result: result as any, requests };
}
const writes = (requests: any[]) => requests.filter((r) => r.method !== "GET");

describe("§ 5, ACP-A1: color is a palette value or null", () => {
  test("#5cc3ea (a colour of the test festival outside the palette) is refused, #D0312D and #d0312d pass", () => {
    expect(parse({ operation: "add", event_id: event, area: { name: "Bar", color: "#5cc3ea" } }).success).toBe(false);
    expect(parse({ operation: "add", event_id: event, area: { name: "Bar", color: "#D0312D" } }).success).toBe(true);
    expect(parse({ operation: "add", event_id: event, area: { name: "Bar", color: "#d0312d" } }).success).toBe(true);
    expect(parse({ operation: "add", event_id: event, area: { name: "Bar", color: "#D0312d" } }).success).toBe(true);
    expect(parse({ operation: "add", event_id: event, area: { name: "Bar", color: null } }).success).toBe(true);
    expect(parse({ operation: "add", event_id: event, area: { name: "Bar" } }).success).toBe(true);
  });

  test("every palette value passes in both cases; short hex, a key and free text do not", () => {
    for (const [, hex] of TABLE) {
      expect(parse({ operation: "update", area_id: area, changes: { color: hex } }).success).toBe(true);
      expect(parse({ operation: "update", area_id: area, changes: { color: hex.toUpperCase() } }).success).toBe(true);
    }
    for (const bad of ["#abc", "rot", "#8fd3ee", "#2a1c52", "", "d0312d", "#d0312d80"]) {
      expect(parse({ operation: "update", area_id: area, changes: { color: bad } }).success).toBe(false);
    }
    expect(parse({ operation: "update", area_id: area, changes: { color: null } }).success).toBe(true);
  });

  test("bulk: one entry outside the palette refuses the whole call", () => {
    const areas = [{ name: "Bühne", color: "#2f6fb3" }, { name: "Bar", color: "#5cc3ea" }];
    expect(parse({ operation: "bulk", event_id: event, areas }).success).toBe(false);
    expect(parse({ operation: "bulk", event_id: event, areas: [areas[0]] }).success).toBe(true);
  });

  test("the refusal names the allowed values (the message the input check shows)", () => {
    const result = parse({ operation: "add", event_id: event, area: { name: "Bar", color: "#5cc3ea" } });
    expect(result.success).toBe(false);
    const message = JSON.stringify(result.error?.issues);
    for (const [key, hex] of TABLE) {
      expect(message).toContain(hex);
      expect(message).toContain(key);
    }
    expect(message).toContain("null");
  });
});

describe("§ 5: update without color sends no color, with color the value as given", () => {
  test("a rename sends exactly the name", async () => {
    const { requests } = await run({ operation: "update", area_id: area, changes: { name: "Weißbierbar" } }, {
      [`PATCH /events/areas/${area}`]: { id: area, event_id: event, name: "Weißbierbar", color: "#5cc3ea" },
    });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0].body).toEqual({ name: "Weißbierbar" });
    expect("color" in writes(requests)[0].body).toBe(false);
  });

  test("a palette colour and null are sent unchanged", async () => {
    const upper = await run({ operation: "update", area_id: area, changes: { color: "#D0312D" } }, {
      [`PATCH /events/areas/${area}`]: { id: area, event_id: event, name: "Bar", color: "#d0312d" },
    });
    expect(writes(upper.requests)[0].body).toEqual({ color: "#D0312D" });
    const none = await run({ operation: "update", area_id: area, changes: { color: null } }, {
      [`PATCH /events/areas/${area}`]: { id: area, event_id: event, name: "Bar", color: null },
    });
    expect(writes(none.requests)[0].body).toEqual({ color: null });
  });
});

describe("§ 0, § 5: copy takes and sends source_area_ids", () => {
  test("the public input is source_area_ids; source_event_id is refused", () => {
    expect(parse({ operation: "copy", source_area_ids: [area], target_event_ids: [day] }).success).toBe(true);
    expect(parse({ operation: "copy", source_event_id: event, target_event_ids: [day] }).success).toBe(false);
    expect(parse({ operation: "copy", source_area_ids: [], target_event_ids: [day] }).success).toBe(false);
  });

  test("the CLI sends source_area_ids and target_event_ids unchanged, and no colour", async () => {
    const answer = { created_area_ids: [], reused_area_ids: [] };
    const { requests } = await run({ operation: "copy", source_area_ids: [area, area2], target_event_ids: [day] }, {
      "POST /events/areas/copy-to-events": answer,
    });
    expect(writes(requests)).toHaveLength(1);
    expect(writes(requests)[0]).toMatchObject({ method: "POST", service: "event", path: "/events/areas/copy-to-events" });
    expect(writes(requests)[0].body).toEqual({ source_area_ids: [area, area2], target_event_ids: [day] });
  });

  test("a source area or a target event of another club is refused before anything is sent", async () => {
    for (const raw of [
      { operation: "copy", source_area_ids: [area, foreignArea], target_event_ids: [day] },
      { operation: "copy", source_area_ids: [area], target_event_ids: [foreignEvent] },
    ]) {
      const input = K8_ACTION_SCHEMAS[AREA].input.parse({ club_id: club, ...raw }) as Args[2];
      const { client, requests } = k8Client({ "POST /events/areas/copy-to-events": { created_area_ids: [] } });
      const error = await executeK8Operation(AREA, "copy", input, k8Context, client).then(() => null, (e) => e);
      expect(isConnectorError(error)).toBe(true);
      expect(error.detail).toBe("event_not_in_club");
      expect(writes(requests)).toEqual([]);
    }
  });

  test("the definition declares the club reads of copy", () => {
    const op = K8_ACTION_DEFINITIONS[AREA].operations.copy!;
    expect(op.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET event /events/areas/{area_id} preflight",
      "GET event /events/{event_id} preflight",
      "POST event /events/areas/copy-to-events mutation",
    ]);
    expect(op.risk_class).toBe("critical_write");
  });

  test("the documented copy example uses source_area_ids (docs DE and EN)", () => {
    for (const file of ["docs/veranstaltungen.md", "docs/en/veranstaltungen.md"]) {
      const text = readFileSync(resolve(repo, file), "utf8");
      expect(text).not.toContain("\"source_event_id\"");
      expect(text).toContain("\"operation\":\"copy\",\"source_area_ids\":[");
    }
  });
});

describe("ACP-A6: the service's 422 farbe_nicht_in_palette names the allowed values", () => {
  const rc = (): RequestContext => ({
    request_id: "e1e1e1e1-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic",
    subject_id: subject, oauth_grant_id: "e2e2e2e2-2222-4222-8222-222222222222",
    club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
  });
  const body = (loc: (string | number)[]) => ({ detail: [{ loc, type: "farbe_nicht_in_palette", msg: "Die Farbe #5cc3ea ist nicht in der Palette." }] });

  async function refusedBy(loc: (string | number)[]) {
    const fetchImpl = (async () => Response.json(body(loc), { status: 422 })) as unknown as typeof fetch;
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test" }, { fetch: fetchImpl });
    return client.request({ method: "PATCH", service: "event", path: `/events/areas/${area}`, context: rc(), body: { color: "#5cc3ea" } }).then(() => null, (e) => e);
  }

  test("the client keeps the code of the validation entry, also for the index of a bulk entry", async () => {
    for (const loc of [["body", "color"], ["body", "areas", 1, "color"]]) {
      const error = await refusedBy(loc);
      expect(isConnectorError(error)).toBe(true);
      expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "farbe_nicht_in_palette" });
      expect(error.detail).not.toContain("5cc3ea");
    }
  });

  test("the public error is no bare VALIDATION_FAILED: its sentence lists every palette value", async () => {
    const error = await refusedBy(["body", "color"]);
    const shown = publicToolError(rc(), "https://mcpdev.comvenio.app", error, "write", AREA);
    const text = (shown.content[0] as { text: string }).text;
    expect(shown.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "farbe_nicht_in_palette" });
    const sentence = publicReasonSentence("VALIDATION_FAILED", "farbe_nicht_in_palette", "de")!;
    expect(sentence).toContain("nichts");
    for (const [key, hex] of TABLE) {
      expect(text).toContain(hex);
      expect(sentence).toContain(key);
    }
    expect(publicReasonSentence("VALIDATION_FAILED", "farbe_nicht_in_palette", "en")).toContain("#d0312d");
  });
});

describe("ACP-A6 through the connector: saved is success or SAVED_RESPONSE_UNREADABLE, never OUTCOME_UNKNOWN", () => {
  const realFetch = globalThis.fetch;
  const patches: string[] = [];
  afterEach(() => {
    globalThis.fetch = realFetch;
    patches.length = 0;
  });

  const context: RequestContext = {
    request_id: "f1f1f1f1-1111-4111-8111-111111111111", surface: "mcp", provider: "openai", subject_id: subject,
    oauth_grant_id: "f2f2f2f2-2222-4222-8222-222222222222", club_id: club, department_id: null,
    scopes: ["club.read", "event.read", "event.write"], capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  };
  function snapshot(): CapabilitySnapshot {
    const now = new Date();
    return {
      subject_id: subject, member_id: "f3f3f3f3-3333-4333-8333-333333333333", club_id: club, department_ids: [],
      permissions: { view_events: true, manage_events: true }, sources: [], capability_version: "C".repeat(43),
      generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
    };
  }
  async function connect(store: InMemoryDomainStateStore): Promise<Client> {
    const transportContext: StatelessTransportContext = {
      provider_request: { request_id: context.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: new Date().toISOString() },
      request: context, capability_snapshot: snapshot(), backend_actor_token: "backend-actor-token-0123456789", risk: "write",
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
  function serve(patch: () => Response) {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = new URL(url instanceof Request ? url.url : String(url));
      if ((init?.method ?? "GET") === "PATCH" && target.pathname.endsWith(`/events/areas/${area}`)) {
        patches.push(target.pathname);
        return patch();
      }
      return Response.json({ detail: "unexpected" }, { status: 404 });
    }) as unknown as typeof fetch;
  }
  type Answer = { isError?: boolean; structuredContent: Record<string, any>; content: { type: string; text: string }[] };
  async function update(store: InMemoryDomainStateStore, changes: Record<string, unknown>, key: string): Promise<Answer> {
    const client = await connect(store);
    try {
      return await client.callTool({ name: domainToolName(AREA), arguments: { input: { operation: "update", area_id: area, changes }, idempotency_key: key } }) as unknown as Answer;
    } finally {
      await client.close();
    }
  }

  test("an answer with null fields is a success", async () => {
    serve(() => Response.json({
      id: area, event_id: event, club_id: club, name: "Bar", description: null, color: null, is_public: false,
      public_description: null, area_category: null, kurztext: null, symbol: null, sort_order: null,
      image_file_id: null, image_alt: null, image_credit: null, image_kind: null, updated_by: null, updated_at: null,
    }));
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await update(store, { color: null }, "f4f4f4f4-4444-4444-8444-444444444444");
      expect(answer.isError).not.toBe(true);
      expect(answer.structuredContent.status).toBe("completed");
      expect(answer.structuredContent.result.color).toBeNull();
      expect(JSON.stringify(answer)).not.toContain("OUTCOME_UNKNOWN");
      expect(patches).toHaveLength(1);
    } finally {
      await store.close();
    }
  });

  test("an unreadable answer is SAVED_RESPONSE_UNREADABLE with the area id, also on repeat, one PATCH", async () => {
    serve(() => new Response("<html>ok</html>", { status: 200, headers: { "Content-Type": "text/html" } }));
    const store = new InMemoryDomainStateStore();
    try {
      const key = "f5f5f5f5-5555-4555-8555-555555555555";
      for (const answer of [await update(store, { color: "#2f6fb3" }, key), await update(store, { color: "#2f6fb3" }, key)]) {
        expect(answer.isError).toBe(true);
        expect(answer.structuredContent).toMatchObject({ code: "SAVED_RESPONSE_UNREADABLE", saved_id: area });
        expect(JSON.stringify(answer)).not.toContain("OUTCOME_UNKNOWN");
      }
      expect(patches).toHaveLength(1);
    } finally {
      await store.close();
    }
  });

  test("the connector's input check names the allowed values for #5cc3ea and sends nothing", async () => {
    serve(() => Response.json({ id: area }));
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await update(store, { color: "#5cc3ea" }, "f6f6f6f6-6666-4666-8666-666666666666");
      expect(answer.isError).toBe(true);
      const text = answer.content.map((part) => part.text).join("\n");
      for (const [, hex] of TABLE) expect(text).toContain(hex);
      expect(patches).toHaveLength(0);
    } finally {
      await store.close();
    }
  });
});
