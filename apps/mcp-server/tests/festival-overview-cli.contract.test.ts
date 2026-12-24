// Contract festival-overview v1 (accepted by Tom 2026-12-11, DEV only), CLI part (§ 8, § 10 row
// comvenio-cli, FO-A10): cai.event.41.festival_overview reads GET /events/{event_id}/festival-overview
// of the event-service and shows the answer of § 2.2 unchanged: null stays null (never 0),
// unvollstaendig and zustaende_bekannt are never left out, codes stay as the service sends them, and a
// failed read is an error, never an empty state. No calculation of its own. The event-service route is
// built in parallel: every answer here is a sample of the contract's form.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { CapabilitySnapshot } from "@comvenio/auth";
import { createConnectorError, isConnectorError, publicReasonSentence, type RequestContext } from "@comvenio/connector-contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { availableIn, domainToolName } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const OVERVIEW = "cai.event.41.festival_overview" as const;
type Args = Parameters<typeof executeK8Operation>;

// Test identifiers, not real ones.
const club = "a1a1a1a1-1111-4111-8111-111111111111";
const otherClub = "a2a2a2a2-2222-4222-8222-222222222222";
const fest = "b1b1b1b1-1111-4111-8111-111111111111";
const foreignFest = "b3b3b3b3-3333-4333-8333-333333333333";
const guestClub = "c1c1c1c1-1111-4111-8111-111111111111";
const area = "c2c2c2c2-2222-4222-8222-222222222222";
const task = "c3c3c3c3-3333-4333-8333-333333333333";
const subject = "d1d1d1d1-1111-4111-8111-111111111111";
const k8Context = { club_id: club, subject_id: subject, request_id: "synthetic" } as Args[3];
const overviewPath = `/events/${fest}/festival-overview`;

/** § 2.2, the example of the contract (a planner without manage_tasks). */
const FULL = {
  event_id: fest,
  stand: "2027-01-10T09:40:00+01:00",
  fenster_bis: "2027-01-17",
  unvollstaendig: [],
  zustaende_bekannt: true,
  kennzahlen: {
    gastvereine: { eingeladen: 23, zugesagt: 18, abgesagt: 1, antwort_fehlt: 4, mit_problem: 0 },
    schichten: { plaetze_soll: 120, plaetze_bestaetigt: 109, plaetze_offen: 11, eingeladen: 3, angefragt: null },
    karten: { bereiche_mit_karte: 8, bereiche_brauchen_karte: 8 },
  },
  punkte: [
    { regel: "gastverein_antwort_bald", anzahl: 4, faellig_am: "2027-01-15", bezug: { guest_club_ids: [guestClub] }, raum: "gaeste" },
    { regel: "schicht_luecke", anzahl: 11, faellig_am: null, bezug: { area_ids: [area] }, raum: "leute" },
  ],
  fristen: [{ art: "gastverein_antwort", datum: "2027-01-15", offen: 4 }],
  anmeldeschluss: null,
};
/** FO-A10: the task-service is missing; its numbers are null, zustaende_bekannt null. */
const INCOMPLETE = {
  ...FULL,
  unvollstaendig: ["task-service"],
  zustaende_bekannt: null,
  kennzahlen: { ...FULL.kennzahlen, schichten: null },
  punkte: [
    { regel: "checkliste_abgleich_offen", anzahl: 1, faellig_am: null, bezug: {}, raum: "gestalten" },
    // A code this CLI does not know yet passes unchanged (Codes unverändert, § 8).
    { regel: "neue_regel_spaeter", anzahl: 2, faellig_am: null, bezug: { task_ids: [task] }, raum: "unbekannter_raum" },
  ],
  fristen: [],
};

function k8Client(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path === `/events/${fest}`) return { id: fest, club_id: club, title: "Gründungsfest" };
      if (r.method === "GET" && r.path === `/events/${foreignFest}`) return { id: foreignFest, club_id: otherClub, title: "Fremdes Fest" };
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
async function read(eventId: string, answer: unknown) {
  const input = K8_ACTION_SCHEMAS[OVERVIEW].input.parse({ club_id: club, operation: "festival_overview", event_id: eventId }) as Args[2];
  const { client, requests } = k8Client({ [`GET /events/${eventId}/festival-overview`]: answer });
  const result: { value?: any; error?: any } = await executeK8Operation(OVERVIEW, "festival_overview", input, k8Context, client).then((value) => ({ value }), (error) => ({ error }));
  return { ...result, requests };
}

describe("§ 8: the read operation festival_overview", () => {
  test("route, read only, the festival of the selected club first, DEV only", () => {
    const definition = K8_ACTION_DEFINITIONS[OVERVIEW];
    expect(definition.domain).toBe("event");
    expect(Object.keys(definition.operations)).toEqual(["festival_overview", "einsatz_kontakte", "festival_hints"]);
    const op = definition.operations.festival_overview!;
    expect(op.risk_class).toBe("read");
    expect(op.required_scopes).toEqual(["event.read"]);
    // § 2.1: the service answers only with manage_events as club role.
    expect(op.permission_policy.all_of).toEqual(["manage_events"]);
    expect(op.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET event /events/{event_id} preflight",
      "GET event /events/{event_id}/festival-overview read",
    ]);
    expect(availableIn(OVERVIEW, "development")).toBe(true);
    expect(availableIn(OVERVIEW, "production")).toBe(false);
  });

  test("the input is the festival's event id and nothing else", () => {
    const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[OVERVIEW].input.safeParse({ club_id: club, ...raw });
    const op = { operation: "festival_overview" };
    expect(parse({ ...op, event_id: fest }).success).toBe(true);
    expect(parse({ ...op }).success).toBe(false);
    expect(parse({ ...op, event_id: "kein-uuid" }).success).toBe(false);
    expect(parse({ ...op, event_id: fest, jetzt: "2027-01-10T09:40:00+01:00" }).success).toBe(false);
  });

  test("§ 2.2 unchanged: one GET of the route, no query, the answer exactly as the service sent it", async () => {
    const { value, requests } = await read(fest, FULL);
    expect(value).toEqual(FULL);
    expect(K8_ACTION_SCHEMAS[OVERVIEW].output.parse(value)).toEqual(FULL);
    const overview = requests.filter((r) => r.path === overviewPath);
    expect(overview).toHaveLength(1);
    expect(overview[0]).toMatchObject({ method: "GET", service: "event" });
    expect(overview[0].query ?? {}).toEqual({});
  });

  test("FO-A10: unvollstaendig [task-service] and schichten null stay as they are, null never becomes 0", async () => {
    const { value } = await read(fest, INCOMPLETE);
    expect(value).toEqual(INCOMPLETE);
    const shown = K8_ACTION_SCHEMAS[OVERVIEW].output.parse(value) as any;
    expect(shown).toEqual(INCOMPLETE);
    expect(shown.unvollstaendig).toEqual(["task-service"]);
    expect(shown.zustaende_bekannt).toBeNull();
    expect(shown.kennzahlen.schichten).toBeNull();
    expect(shown.punkte[1].regel).toBe("neue_regel_spaeter");
  });

  test("FO-A10: zustaende_bekannt false and karten null pass unchanged", () => {
    const answer = { ...FULL, unvollstaendig: ["supply-service"], zustaende_bekannt: false, kennzahlen: { ...FULL.kennzahlen, karten: null } };
    expect(K8_ACTION_SCHEMAS[OVERVIEW].output.parse(answer)).toEqual(answer);
  });

  test("FO-A10: an answer without unvollstaendig, zustaende_bekannt or a figure is no state", () => {
    const output = K8_ACTION_SCHEMAS[OVERVIEW].output;
    const without = (key: string) => Object.fromEntries(Object.entries(FULL).filter(([name]) => name !== key));
    for (const key of ["unvollstaendig", "zustaende_bekannt", "kennzahlen", "punkte", "fristen", "stand", "fenster_bis", "anmeldeschluss"]) {
      expect(output.safeParse(without(key)).success).toBe(false);
    }
    expect(output.safeParse({ ...FULL, kennzahlen: { gastvereine: FULL.kennzahlen.gastvereine, karten: null } }).success).toBe(false);
    expect(output.safeParse({ ...FULL, kennzahlen: { ...FULL.kennzahlen, schichten: { ...FULL.kennzahlen.schichten, angefragt: undefined } } }).success).toBe(false);
    expect(output.safeParse({}).success).toBe(false);
    expect(output.safeParse(null).success).toBe(false);
  });

  test("a festival of another club is refused before the overview is read", async () => {
    const { error, requests } = await read(foreignFest, FULL);
    expect(isConnectorError(error)).toBe(true);
    expect((error as any).detail).toBe("event_not_in_club");
    expect(requests.some((r) => r.path.endsWith("/festival-overview"))).toBe(false);
  });

  test("§ 2.1: 409 keine_festwurzel and kein_fest reach the caller with their own sentences", async () => {
    const refused = (detail: string) => createConnectorError({ code: "CONFLICT", message: "refused", request_id: "synthetic", retryable: false, detail });
    const day = await read(fest, refused("keine_festwurzel"));
    expect(day.error).toMatchObject({ code: "CONFLICT", detail: "festival_overview_not_root" });
    const none = await read(fest, refused("kein_fest"));
    expect(none.error).toMatchObject({ code: "CONFLICT", detail: "festival_overview_not_festival" });
    expect(publicReasonSentence("CONFLICT", "festival_overview_not_root", "de")).toContain("Festtag");
    expect(publicReasonSentence("CONFLICT", "festival_overview_not_festival", "de")).toContain("Festprofil");
  });
});

describe("FO-A10 through the connector: a failed read is an error, never an empty state", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const context: RequestContext = {
    request_id: "f1f1f1f1-1111-4111-8111-111111111111", surface: "mcp", provider: "openai", subject_id: subject,
    oauth_grant_id: "f2f2f2f2-2222-4222-8222-222222222222", club_id: club, department_id: null,
    scopes: ["club.read", "event.read"], capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  };
  function snapshot(): CapabilitySnapshot {
    const now = new Date();
    return {
      subject_id: subject, member_id: "f3f3f3f3-3333-4333-8333-333333333333", club_id: club, department_ids: [],
      permissions: { view_events: true, manage_events: true }, sources: [], capability_version: "C".repeat(43),
      generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
    };
  }
  async function call(overview: () => Response) {
    globalThis.fetch = (async (url: string | URL | Request) => {
      const target = new URL(url instanceof Request ? url.url : String(url));
      if (target.pathname.endsWith(overviewPath)) return overview();
      if (target.pathname.endsWith(`/events/${fest}`)) return Response.json({ id: fest, club_id: club, title: "Gründungsfest" });
      return Response.json({ detail: "unexpected" }, { status: 404 });
    }) as unknown as typeof fetch;
    const store = new InMemoryDomainStateStore();
    const transportContext: StatelessTransportContext = {
      provider_request: { request_id: context.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: new Date().toISOString() },
      request: context, capability_snapshot: snapshot(), backend_actor_token: "backend-actor-token-0123456789", risk: "read",
    };
    // A DEV-only action runs only against the fixed DEV upstreams (dev-personas-kennwort v1 § 2.3).
    const server = createRuntimeServer({
      environment: "development", api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth",
      public_origin: "https://mcpdev.comvenio.app", context: transportContext, domain_state_store: store, release_scope: "full_connector_v1",
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
    try {
      return await client.callTool({ name: domainToolName(OVERVIEW), arguments: { input: { operation: "festival_overview", event_id: fest } } }) as unknown as { isError?: boolean; structuredContent: Record<string, any> };
    } finally {
      await client.close();
      await store.close();
    }
  }

  test("the overview reaches the caller unchanged", async () => {
    const answer = await call(() => Response.json(INCOMPLETE));
    expect(answer.isError).not.toBe(true);
    expect(answer.structuredContent.result).toEqual(INCOMPLETE);
  });

  for (const [name, overview] of [
    ["503", () => Response.json({ detail: "down" }, { status: 503 })],
    ["an answer without unvollstaendig", () => Response.json(Object.fromEntries(Object.entries(FULL).filter(([key]) => key !== "unvollstaendig")))],
    ["an empty object", () => Response.json({})],
    ["no JSON", () => new Response("<html></html>", { status: 200 })],
  ] as const) {
    test(`${name}: an error, no kennzahlen, no punkte`, async () => {
      const answer = await call(overview);
      expect(answer.isError).toBe(true);
      const text = JSON.stringify(answer);
      expect(text).not.toContain("kennzahlen");
      expect(text).not.toContain("\"punkte\"");
    });
  }
});

describe("§ 8: the documentation names the codes of § 2.3 and DEV only", () => {
  const CODES = [
    "gastverein_antwort_ueberfaellig", "gastverein_antwort_bald", "gastverein_essen_fehlt", "schicht_luecke",
    "schicht_anfrage_offen", "karte_fehlt", "checkliste_faellig", "checkliste_abgleich_offen",
  ];
  for (const file of ["docs/veranstaltungen.md", "docs/en/veranstaltungen.md"]) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      const start = text.indexOf("cai.event.41.festival_overview");
      expect(start).toBeGreaterThan(-1);
      const section = text.slice(text.lastIndexOf("\n### ", start), text.indexOf("\n### ", start));
      expect(section).toMatch(/nur DEV|DEV only/u);
      for (const code of CODES) expect(section).toContain(`\`${code}\``);
      for (const field of ["unvollstaendig", "zustaende_bekannt", "null"]) expect(section).toContain(field);
    });
  }
});
