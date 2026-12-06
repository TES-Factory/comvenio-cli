import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";

import { executeK11Operation } from "../src/tools/supply-menu-shopping/handlers.ts";
import { K11_ACTION_SCHEMAS } from "../src/tools/supply-menu-shopping/schemas.ts";

// Contract einkauf-kaufdatum v1: a shopping item carries the day of its purchase.
const clubId = "11111111-1111-4111-8111-111111111111";
const itemId = "33333333-3333-4333-8333-333333333333";
const listId = "44444444-4444-4444-8444-444444444444";
const context = { request_id: "55555555-5555-4555-8555-555555555555", club_id: clubId } as unknown as RequestContext;

function recording(): { client: ComvenioApiClient; calls: ComvenioApiRequest[] } {
  const calls: ComvenioApiRequest[] = [];
  return {
    calls,
    client: {
      timeout_ms: 15_000,
      async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
        calls.push(request);
        return { id: itemId, club_id: clubId, is_purchased: true, purchased_on: "2026-12-30" } as unknown as T;
      },
    },
  };
}

describe("shopping purchase date (einkauf-kaufdatum v1)", () => {
  const purchased = K11_ACTION_SCHEMAS["cai.shopping.13.purchased"].input;

  test("marking purchased takes an optional day", () => {
    expect(purchased.parse({ club_id: clubId, item_id: itemId, purchased: true })).toBeDefined();
    expect(purchased.parse({ club_id: clubId, item_id: itemId, purchased: true, purchased_on: "2026-12-30" })).toBeDefined();
    expect(() => purchased.parse({ club_id: clubId, item_id: itemId, purchased: true, purchased_on: "30.12.2026" })).toThrow();
  });

  test("the day goes to the supply-service as a query parameter", async () => {
    const { client, calls } = recording();
    const answer = await executeK11Operation("cai.shopping.13.purchased", "set", { club_id: clubId, item_id: itemId, purchased: true, purchased_on: "2026-12-30" }, context, client);
    expect(calls[0]).toMatchObject({ method: "PATCH", service: "supply", path: `/shopping/club/${clubId}/items/${itemId}/purchased`, query: { purchased: "true", purchased_on: "2026-12-30" } });
    expect(answer).toMatchObject({ purchased_on: "2026-12-30" });
  });

  test("without a day only purchased is sent, as before", async () => {
    const { client, calls } = recording();
    await executeK11Operation("cai.shopping.13.purchased", "set", { club_id: clubId, item_id: itemId, purchased: false }, context, client);
    expect(calls[0]!.query).toEqual({ purchased: "false" });
  });

  test("adding and changing an item take the day in the body", () => {
    expect(K11_ACTION_SCHEMAS["cai.shopping.10.item_add"].input.parse({
      club_id: clubId, shopping_list_id: listId, item: { name: "Glühwein", quantity: 1, unit: "l", is_purchased: true, purchased_on: "2026-12-30" },
    })).toBeDefined();
    expect(K11_ACTION_SCHEMAS["cai.shopping.11.item_update"].input.parse({
      club_id: clubId, item_id: itemId, changes: { purchased_on: "2026-12-29" },
    })).toBeDefined();
  });
});
