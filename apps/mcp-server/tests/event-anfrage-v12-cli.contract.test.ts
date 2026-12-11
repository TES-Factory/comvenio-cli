// Contract event-anfrage v1.2 (accepted by Tom 2026-12-11, DEV only), CLI part (§ 4, § 6 row
// comvenio-cli, EA-A1, EA-A7):
// - cai.event.39.festival_requests: reading and handling need manage_events (festival department or
//   club-wide); take_over needs manage_sponsors in the target department in addition. manage_sponsors
//   alone no longer reads a request.
// - A repeat with the same idempotency key does not change again, but first reads exactly this row
//   under the person's current rights; without the right (404, not in the list) it answers an error
//   instead of the stored result, without id and status. A request opened again meanwhile is not
//   closed again by the repeat.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { CapabilitySnapshot } from "@comvenio/auth";
import type { RequestContext } from "@comvenio/connector-contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { domainToolName } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const REQUESTS = "cai.event.39.festival_requests" as const;

// Test identifiers, not real ones.
const club = "a1a1a1a1-1111-4111-8111-111111111111";
const fest = "b1b1b1b1-1111-4111-8111-111111111111";
const row = "c1c1c1c1-1111-4111-8111-111111111111";
const subject = "d1d1d1d1-1111-4111-8111-111111111111";
const listPath = `/clubs/${club}/event-anfragen`;

describe("§ 4, EA-A1: the rights hint names manage_events, take_over manage_sponsors in addition", () => {
  test("list, status and delete: manage_events only; take_over: manage_events and manage_sponsors", () => {
    const ops = K8_ACTION_DEFINITIONS[REQUESTS].operations;
    for (const name of ["list", "status", "delete"]) {
      expect(ops[name]!.permission_policy.all_of).toEqual(["manage_events"]);
      expect(ops[name]!.permission_policy.any_of).toEqual([]);
    }
    expect([...ops.take_over!.permission_policy.all_of].sort()).toEqual(["manage_events", "manage_sponsors"]);
    expect(ops.take_over!.permission_policy.any_of).toEqual([]);
  });

  test("the documentation says who reads and who takes over (DE and EN)", () => {
    const de = readFileSync(resolve(repo, "docs/veranstaltungen.md"), "utf8");
    const deSection = de.slice(de.indexOf("### Festanfragen bearbeiten"), de.indexOf("\n### ", de.indexOf("### Festanfragen bearbeiten") + 5));
    expect(deSection).toContain("`manage_events`");
    expect(deSection).toContain("`manage_sponsors`");
    expect(deSection).toContain("Zielabteilung");
    expect(deSection).not.toContain("Sponsoranfragen sieht, wer Sponsoren oder Veranstaltungen verwalten darf");
    const en = readFileSync(resolve(repo, "docs/en/veranstaltungen.md"), "utf8");
    const enStart = en.indexOf("cai.event.39.festival_requests");
    const enSection = en.slice(en.lastIndexOf("\n### ", enStart), en.indexOf("\n### ", enStart));
    expect(enSection).toContain("`manage_events`");
    expect(enSection).toContain("`manage_sponsors`");
    expect(enSection).toContain("target department");
    expect(enSection).not.toContain("Sponsor requests are visible to whoever may manage sponsors or events");
  });
});

describe("§ 4, EA-A1, EA-A7: a repeat with the same key checks the right at exactly this row", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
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
    // cai.event.39 is DEV only: it runs only against the fixed DEV upstreams (dev-personas-kennwort v1 § 2.3).
    const server = createRuntimeServer({
      environment: "development", api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth",
      public_origin: "https://mcpdev.comvenio.app", context: transportContext, domain_state_store: store, release_scope: "full_connector_v1",
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
    return client;
  }

  const answered = {
    id: row, event_id: fest, fest_titel: "Gründungsfest 2027", zweck: "sponsor", status: "beantwortet",
    abgesendet_at: "2026-12-10T10:00:00+01:00", letzte_antwort_at: "2026-12-11T00:00:00+01:00", loeschen_faellig_at: "2028-01-20T00:00:00+01:00",
  };
  /** The service as the club-service answers: the list holds what the person may read now. */
  const service = { rows: [] as unknown[], patches: 0, lists: [] as string[] };
  function serve(): void {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = new URL(url instanceof Request ? url.url : String(url));
      const method = init?.method ?? "GET";
      if (method === "PATCH" && target.pathname.endsWith(`${listPath}/${row}`)) {
        service.patches += 1;
        return Response.json(answered);
      }
      if (method === "GET" && target.pathname.endsWith(listPath)) {
        service.lists.push(target.search);
        return Response.json(service.rows);
      }
      return Response.json({ detail: "unexpected" }, { status: 404 });
    }) as unknown as typeof fetch;
  }
  type Answer = { isError?: boolean; structuredContent: Record<string, any>; content: { type: string; text: string }[] };
  async function answer(store: InMemoryDomainStateStore, key: string): Promise<Answer> {
    const client = await connect(store);
    try {
      return await client.callTool({
        name: domainToolName(REQUESTS),
        arguments: { input: { operation: "status", anfrage_id: row, status: "beantwortet", antwort_am: "2026-12-11" }, idempotency_key: key },
      }) as unknown as Answer;
    } finally {
      await client.close();
    }
  }

  test("after the right was taken away: an error instead of the stored result, without id and status, no second PATCH", async () => {
    service.rows = [answered];
    service.patches = 0;
    service.lists = [];
    serve();
    const store = new InMemoryDomainStateStore();
    try {
      const key = "f4f4f4f4-4444-4444-8444-444444444444";
      const first = await answer(store, key);
      expect(first.isError).not.toBe(true);
      expect(first.structuredContent.result).toMatchObject({ id: row, status: "beantwortet" });
      expect(service.patches).toBe(1);
      // The right is gone: the row is no longer in the person's list (the service answers 404 for it).
      service.rows = [];
      const again = await answer(store, key);
      expect(again.isError).toBe(true);
      const text = JSON.stringify(again);
      expect(text).not.toContain(row);
      expect(text).not.toContain("beantwortet");
      expect(text).not.toContain("OUTCOME_UNKNOWN");
      expect(service.patches).toBe(1);
      // The check read exactly this row's list under the current rights (all states).
      expect(service.lists.length).toBeGreaterThan(0);
      expect(service.lists.at(-1)).toContain("status=alle");
    } finally {
      await store.close();
    }
  });

  test("a request opened again meanwhile: the repeat answers the stored result and changes nothing", async () => {
    service.rows = [answered];
    service.patches = 0;
    service.lists = [];
    serve();
    const store = new InMemoryDomainStateStore();
    try {
      const key = "f5f5f5f5-5555-4555-8555-555555555555";
      await answer(store, key);
      expect(service.patches).toBe(1);
      service.rows = [{ ...answered, status: "offen", letzte_antwort_at: null }];
      const again = await answer(store, key);
      expect(again.isError).not.toBe(true);
      expect(again.structuredContent.result).toMatchObject({ id: row });
      expect(service.patches).toBe(1);
    } finally {
      await store.close();
    }
  });

  test("the first call does not read the list before its write (the service checks the row itself)", async () => {
    service.rows = [answered];
    service.patches = 0;
    service.lists = [];
    serve();
    const store = new InMemoryDomainStateStore();
    try {
      await answer(store, "f6f6f6f6-6666-4666-8666-666666666666");
      expect(service.patches).toBe(1);
      expect(service.lists).toEqual([]);
    } finally {
      await store.close();
    }
  });
});
