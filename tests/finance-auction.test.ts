import { expect, test } from "bun:test";
import { runAuction } from "../src/commands/finance-connector.ts";
import type { CliConnectorClient } from "../src/mcp/client.ts";

test("advance donations preserve event, original date, cent amount and retry identity", async () => {
  const key = crypto.randomUUID(), event = crypto.randomUUID();
  const calls: unknown[] = [];
  const client = { async callAction(call: unknown) { calls.push(call); return {}; } } as CliConnectorClient;
  await runAuction(client, "geldspende", {event, stand:"0", idempotencyKey:key, date:"2026-11-15", revenue:"2050"});
  expect(calls).toEqual([{action_id:"cai.finance.25.entry_correction",idempotency_key:key,
    input:{event_id:event,operation:"auction_record",data:{kind:"donation",request_id:key,expected_version:0,date:"2026-11-15",amount_cents:2050}}}]);
  await expect(runAuction(client,"sachspende",{stand:"0"})).rejects.toThrow("--event");
  await expect(runAuction(client,"zuschlag",{event})).rejects.toThrow("--stand");
});

test("[christbaumversteigerung-01/TC-05] records an advance lot once when the CLI delivers the same input twice", async () => {
  const event = crypto.randomUUID();
  const key = crypto.randomUUID();
  const options = { event, stand: "0", idempotencyKey: key, date: "2026-11-12", name: "Christbaum" };
  const expected = {
    action_id: "cai.finance.25.entry_correction",
    idempotency_key: key,
    input: { event_id: event, operation: "auction_record", data: {
      kind: "lot", request_id: key, expected_version: 0, date: options.date, name: options.name,
    } },
  };
  const calls: Parameters<CliConnectorClient["callAction"]>[0][] = [];
  const lots = new Map<string, { id: string; name: string }>();
  const client = {
    async callAction(call: typeof expected) {
      calls.push(call);
      const { request_id, expected_version, name } = call.input.data;
      if (!lots.has(request_id)) {
        expect(expected_version).toBe(lots.size);
        lots.set(request_id, { id: request_id, name });
      }
      return { version: lots.size, lots: [...lots.values()] };
    },
  } as CliConnectorClient;

  const first = await runAuction(client, "sachspende", options);
  const replay = await runAuction(client, "sachspende", options);
  expect(calls).toEqual([expected, expected]);
  expect(first).toEqual({ version: 1, lots: [{ id: key, name: options.name }] });
  expect(replay).toEqual(first);
  expect(lots.size).toBe(1);
});

test("[christbaumversteigerung-01/TC-05] sends a cash donation with its earlier receipt date and the existing entry, identical on redelivery", async () => {
  const event = crypto.randomUUID();
  const key = crypto.randomUUID();
  const entry = crypto.randomUUID();
  const options = { event, stand: "1", idempotencyKey: key, date: "2026-11-12", revenue: "2000", entry };
  const expected = {
    action_id: "cai.finance.25.entry_correction",
    idempotency_key: key,
    input: { event_id: event, operation: "auction_record", data: {
      kind: "donation", request_id: key, expected_version: 1, date: "2026-11-12", amount_cents: 2000, existing_entry_id: entry,
    } },
  };
  const calls: unknown[] = [];
  const client = { async callAction(call: unknown) { calls.push(call); return {}; } } as CliConnectorClient;

  await runAuction(client, "geldspende", options);
  await runAuction(client, "geldspende", options);
  // The server decides about once-only booking (finance-service tests/test_auction.py); the CLI must
  // deliver the same identity and payload on every redelivery.
  expect(calls).toEqual([expected, expected]);
});

// Contract: the CLI and the finance-service route agree on one shared event protocol (AK-05).
// runAuction -> real finance tool set -> recorded HTTP request; the server side of the same
// route and body shape is exercised by finance-service tests/test_auction.py.
import type { JsonValue } from "@comvenio/connector-contracts";
import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createK14ToolSet } from "../apps/mcp-server/src/tools/finance/index.ts";

const club = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const actor = "44444444-4444-4444-8444-444444444444";
const gate = { async execute(_r: unknown, run: () => Promise<JsonValue>) { return run(); } };
const confirm = { async confirmOrPreview(_r: unknown, run: () => Promise<JsonValue>) { return run(); } };

test("[christbaumversteigerung-01/AK-05] CLI donation and state read hit the same server route with the server body shape", async () => {
  const http: ComvenioApiRequest[] = [];
  const api: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      http.push(request);
      return { version: 1, lots: {}, awards: {}, donations: [] } as unknown as T;
    },
  };
  const tools = createK14ToolSet({ client: api, write_safety: gate, confirmation: confirm });
  const context = {
    request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic", subject_id: actor,
    oauth_grant_id: "88888888-8888-4888-8888-888888888888", club_id: club, department_id: null,
    scopes: ["finance.read", "finance.write"], capability_version: "test-1", locale: "de-DE", timezone: "Europe/Berlin",
  } as never;
  const snapshot = {
    member_id: actor, subject_id: actor, club_id: club, department_ids: [], permissions: { manage_finances: true }, sources: [],
    capability_version: "test-1", generated_at: "2026-09-23T00:00:00Z", observed_at: "2026-09-23T00:00:00Z", expires_at: "2099-01-01T00:00:00Z",
  } as never;
  // The CLI client forwards the action; the connector adds the club from the grant.
  const client = {
    async callAction(call: { action_id: string; input: Record<string, unknown> }) {
      return tools.execute({ action_id: call.action_id, input: { club_id: club, ...call.input } as never, context, capability_snapshot: snapshot });
    },
  } as unknown as CliConnectorClient;

  const event = crypto.randomUUID(), key = crypto.randomUUID(), entry = crypto.randomUUID();
  await runAuction(client, "stand", { event });
  await runAuction(client, "geldspende", { event, stand: "1", idempotencyKey: key, date: "2026-11-12", revenue: "2000", entry });

  const route = `/clubs/${club}/events/${event}/auction`;
  expect(http.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${route}`, `POST ${route}`]);
  expect(http[1]!.body).toEqual({
    kind: "donation", request_id: key, expected_version: 1, date: "2026-11-12", amount_cents: 2000, existing_entry_id: entry,
  });
});
