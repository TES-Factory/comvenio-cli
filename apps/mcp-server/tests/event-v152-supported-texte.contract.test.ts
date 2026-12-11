// homepage-datenanker v1.5.2 (accepted 2026-12-11, DEV only), comvenio-cli:
// - § 1.3: "Supported by" needs no confirmation any more; link_support_confirm is gone, and link_update
//   does not take unpaid_support_confirmed (the strict schema refuses the unknown key);
// - § 2.3: cai.event.23 set sends its values under `copy`, as the event-service requires
//   (PATCH /events/{id}/public-hub-copy, PublicHubCopyPatch.copy).
import { describe, expect, test } from "bun:test";

import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import * as schemas from "../src/tools/event-plan/schemas.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const SPONSOR = "cai.event.18.sponsor_and_sponsor_program_workflows" as const;
const COPY = "cai.event.23.copy_set_reset" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const link = "99999999-9999-4999-8999-999999999999";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];

const parse = (action: keyof typeof K8_ACTION_SCHEMAS, raw: Record<string, unknown>) =>
  K8_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw });

describe("cai.event.18 without the confirmation (v1.5.2 § 1.3)", () => {
  test("link_support_confirm is no operation any more", () => {
    expect(K8_ACTION_DEFINITIONS[SPONSOR].operations.link_support_confirm).toBeUndefined();
    expect(parse(SPONSOR, { operation: "link_support_confirm", event_id: event, link_id: link }).success).toBe(false);
  });

  test("link_update refuses unpaid_support_confirmed, true and false alike", () => {
    for (const value of [true, false]) {
      expect(parse(SPONSOR, { operation: "link_update", event_id: event, link_id: link, changes: { unpaid_support_confirmed: value } }).success).toBe(false);
    }
    expect(parse(SPONSOR, { operation: "link_update", event_id: event, link_id: link, changes: { tier: "supporter", is_sponsored: false } }).success).toBe(true);
  });

  test("the notices of the confirmation are gone", () => {
    expect((schemas as Record<string, unknown>).SUPPORT_NOTICE).toBeUndefined();
    expect((schemas as Record<string, unknown>).SUPPORT_SET_REFUSAL).toBeUndefined();
  });
});

describe("cai.event.23 set sends `copy` (v1.5.2 § 2.3)", () => {
  test("the values go under copy", async () => {
    const requests: any[] = [];
    const client = {
      request: async (r: any) => {
        requests.push(r);
        if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: club, title: "Gründungsfest" };
        return { ok: true, public_hub_copy_overrides: { "sponsoren.unterstuetzt": "Mit Dank an" } };
      },
    } as unknown as Args[4];
    const raw = { operation: "set", event_id: event, values: { "sponsoren.unterstuetzt": "Mit Dank an", "speisekarte.meide_hinweis": "" } };
    const input = K8_ACTION_SCHEMAS[COPY].input.parse({ club_id: club, ...raw }) as Args[2];
    await executeK8Operation(COPY, "set", input, context, client);
    const patch = requests.find((r) => r.method === "PATCH");
    expect(patch.path).toBe(`/events/${event}/public-hub-copy`);
    expect(patch.body).toEqual({ copy: { "sponsoren.unterstuetzt": "Mit Dank an", "speisekarte.meide_hinweis": "" } });
  });
});
