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
