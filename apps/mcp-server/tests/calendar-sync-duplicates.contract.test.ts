import { describe, expect, test } from "bun:test";

import { createConnectorError } from "@comvenio/connector-contracts";

import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import { K7_ACTION_HANDLERS } from "../src/tools/identity-club-member-team-role/handlers.ts";

// Contract calendar-sync-duplicates v1 §4: preview and confirmed cleanup of the
// copies an iCal subscription left behind before the UID move (event-service).

const clubId = "11111111-1111-4111-8111-111111111111";
const subscriptionId = "22222222-2222-4222-8222-222222222222";
const seasonId = "33333333-3333-4333-8333-333333333333";
const eventId = "44444444-4444-4444-8444-444444444444";
const keepId = "55555555-5555-4555-8555-555555555555";
const fingerprint = "a".repeat(64);
const otherFingerprint = "b".repeat(64);

const READ = "cai.teams.33.sync_duplicates" as const;
const CLEANUP = "cai.teams.34.sync_duplicates_cleanup" as const;

function plan(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    subscription_id: subscriptionId,
    team_season_id: seasonId,
    fixtures: 29,
    keep_count: 29,
    remove_count: 2117,
    remove_cancelled_count: 886,
    skipped_count: 1,
    ambiguous_fixtures: 0,
    fingerprint,
    sample: [{
      event_id: eventId, start_time: "2027-05-22T15:00:00Z", title: "1. Mannschaft: ⚽️ SV Konzell - SV Motzing",
      status: "cancelled", keep_event_id: keepId,
    }],
    skipped: [{ event_id: keepId, reason: "EDITED_BY_CLUB" }],
    ...overrides,
  };
}

type Handler = NonNullable<(typeof K7_ACTION_HANDLERS)[typeof CLEANUP]>;
type Args = Parameters<Handler>;

function fakeClient(answer: (request: Record<string, unknown>) => unknown) {
  const calls: Array<Record<string, unknown>> = [];
  const client = {
    request: async (request: Record<string, unknown>) => {
      calls.push(request);
      return answer(request);
    },
  } as unknown as Args[2];
  return { calls, client };
}

const context = { club_id: clubId, request_id: "req-1" } as unknown as Args[1];

function cleanupInput(): Args[0] {
  return K7_ACTION_SCHEMAS[CLEANUP].input.parse({ club_id: clubId, subscription_id: subscriptionId }) as Args[0];
}

describe("calendar-sync-duplicates v1 §4: catalog", () => {
  test("the preview reads the duplicates route with club.read like sync_runs", () => {
    const definition = K7_ACTION_DEFINITIONS[READ];
    const runs = K7_ACTION_DEFINITIONS["cai.teams.27.sync_runs"];
    expect(definition.domain).toBe("teams");
    expect(definition.backend_routes).toEqual([{
      route_id: null, method: "GET", service: "event",
      normalized_path_template: "/calendar-subscriptions/{subscription_id}/duplicates", purpose: "read",
    }]);
    expect(definition.risk_class).toBe("read");
    expect(definition.confirmation).toBe("none");
    expect(definition.required_scopes).toEqual(["club.read"]);
    expect(definition.required_scopes).toEqual(runs.required_scopes);
    expect(definition.permission_policy).toEqual(runs.permission_policy);
    expect(definition.publication_state).toBe("implemented");
  });

  test("the cleanup is a critical write with the preview as preflight, scopes like sync_now", () => {
    const definition = K7_ACTION_DEFINITIONS[CLEANUP];
    const syncNow = K7_ACTION_DEFINITIONS["cai.teams.26.sync_now"];
    expect(definition.domain).toBe("teams");
    expect(definition.backend_routes).toEqual([
      {
        route_id: null, method: "GET", service: "event",
        normalized_path_template: "/calendar-subscriptions/{subscription_id}/duplicates", purpose: "preflight",
      },
      {
        route_id: null, method: "POST", service: "event",
        normalized_path_template: "/calendar-subscriptions/{subscription_id}/duplicates/cleanup", purpose: "mutation",
      },
    ]);
    expect(definition.risk_class).toBe("critical_write");
    expect(definition.confirmation).toBe("required");
    expect(definition.required_scopes).toEqual(["admin.write"]);
    expect(definition.required_scopes).toEqual(syncNow.required_scopes);
    expect(definition.permission_policy).toEqual(syncNow.permission_policy);
    expect(definition.publication_state).toBe("implemented");
  });
});

describe("calendar-sync-duplicates v1 §4: input", () => {
  test("both actions take only the subscription (club bound by OAuth), strictly", () => {
    for (const actionId of [READ, CLEANUP]) {
      const schema = K7_ACTION_SCHEMAS[actionId].input;
      expect(schema.parse({ club_id: clubId, subscription_id: subscriptionId }))
        .toEqual({ club_id: clubId, subscription_id: subscriptionId });
      expect(() => schema.parse({ club_id: clubId, subscription_id: "abc" })).toThrow();
      expect(() => schema.parse({ club_id: clubId })).toThrow();
      // The fingerprint comes from the preflight, never from the caller.
      expect(() => schema.parse({ club_id: clubId, subscription_id: subscriptionId, fingerprint })).toThrow();
    }
  });
});

describe("calendar-sync-duplicates v1 §2: preview output", () => {
  test("keeps the counts, the fingerprint, the sample and the skipped copies", () => {
    expect(K7_ACTION_SCHEMAS[READ].output.parse(plan())).toEqual(plan());
  });

  test("status, reason and times leave only in their known form", () => {
    const shown = K7_ACTION_SCHEMAS[READ].output.parse(plan({
      sample: [{ event_id: eventId, start_time: "Verein B", title: "Spiel", status: "exploded: Verein B", keep_event_id: keepId }],
      skipped: [{ event_id: keepId, reason: "Max Mustermann" }, { event_id: eventId, reason: "LINKED_DATA" }],
    })) as { sample: Array<Record<string, unknown>>; skipped: Array<Record<string, unknown>> };
    expect(shown.sample[0]).toMatchObject({ start_time: null, status: "unknown" });
    expect(shown.skipped.map((entry) => entry.reason)).toEqual(["UNKNOWN", "LINKED_DATA"]);
  });

  test("a fingerprint that is not sha256 hex is refused", () => {
    expect(() => K7_ACTION_SCHEMAS[READ].output.parse(plan({ fingerprint: "token=abc" }))).toThrow();
  });

  test("the handler reads the duplicates route of the subscription", async () => {
    const handler = K7_ACTION_HANDLERS[READ]!;
    const { calls, client } = fakeClient(() => plan());
    const input = K7_ACTION_SCHEMAS[READ].input.parse({ club_id: clubId, subscription_id: subscriptionId });
    await handler(input as Args[0], context, client);
    expect(calls).toEqual([{ method: "GET", service: "event", path: `/calendar-subscriptions/${subscriptionId}/duplicates`, context }]);
  });
});

describe("calendar-sync-duplicates v1 §3/§4: cleanup handler", () => {
  test("reads the preflight and sends exactly its fingerprint", async () => {
    const handler = K7_ACTION_HANDLERS[CLEANUP]!;
    const { calls, client } = fakeClient((request) => request.method === "GET"
      ? plan()
      : { subscription_id: subscriptionId, removed_count: 2117, skipped_count: 1, dismissed_clarifications: 3 });
    const result = await handler(cleanupInput(), context, client);
    expect(calls).toEqual([
      { method: "GET", service: "event", path: `/calendar-subscriptions/${subscriptionId}/duplicates`, context },
      {
        method: "POST", service: "event", path: `/calendar-subscriptions/${subscriptionId}/duplicates/cleanup`,
        context, body: { fingerprint },
      },
    ]);
    const output = K7_ACTION_SCHEMAS[CLEANUP].output.parse(result);
    expect(output).toEqual({
      subscription_id: subscriptionId, removed_count: 2117, skipped_count: 1, dismissed_clarifications: 3,
      already_clean: false,
      preview: { fixtures: 29, keep_count: 29, remove_count: 2117, remove_cancelled_count: 886, skipped_count: 1, ambiguous_fixtures: 0 },
    });
  });

  test("nothing to remove: reports already cleaned without a POST", async () => {
    const handler = K7_ACTION_HANDLERS[CLEANUP]!;
    const { calls, client } = fakeClient(() => plan({ remove_count: 0, remove_cancelled_count: 0, sample: [] }));
    const result = await handler(cleanupInput(), context, client);
    expect(calls.map((call) => call.method)).toEqual(["GET"]);
    expect(K7_ACTION_SCHEMAS[CLEANUP].output.parse(result)).toMatchObject({
      removed_count: 0, dismissed_clarifications: 0, already_clean: true, preview: { remove_count: 0 },
    });
  });

  test("409 DUPLICATES_CHANGED and a fresh preview with nothing left: already cleaned", async () => {
    const handler = K7_ACTION_HANDLERS[CLEANUP]!;
    let reads = 0;
    const { calls, client } = fakeClient((request) => {
      if (request.method === "GET") {
        reads += 1;
        return reads === 1 ? plan() : plan({ remove_count: 0, remove_cancelled_count: 0, fingerprint: otherFingerprint, sample: [] });
      }
      throw createConnectorError({ code: "CONFLICT", message: "x", request_id: "req-1", retryable: false, detail: "DUPLICATES_CHANGED" });
    });
    const result = await handler(cleanupInput(), context, client);
    expect(calls.map((call) => call.method)).toEqual(["GET", "POST", "GET"]);
    expect(K7_ACTION_SCHEMAS[CLEANUP].output.parse(result)).toMatchObject({ removed_count: 0, already_clean: true });
  });

  test("409 DUPLICATES_CHANGED with copies still left, or a running sync, passes through", async () => {
    const handler = K7_ACTION_HANDLERS[CLEANUP]!;
    for (const detail of ["DUPLICATES_CHANGED", "CALENDAR_SYNC_ALREADY_RUNNING"]) {
      const { calls, client } = fakeClient((request) => {
        if (request.method === "GET") return plan({ fingerprint: otherFingerprint });
        throw createConnectorError({ code: "CONFLICT", message: "x", request_id: "req-1", retryable: false, detail });
      });
      await expect(handler(cleanupInput(), context, client)).rejects.toMatchObject({ code: "CONFLICT", detail });
      expect(calls.map((call) => call.method)).toEqual(detail === "DUPLICATES_CHANGED" ? ["GET", "POST", "GET"] : ["GET", "POST"]);
    }
  });

  test("a preview without a valid fingerprint never reaches the POST", async () => {
    const handler = K7_ACTION_HANDLERS[CLEANUP]!;
    const { calls, client } = fakeClient(() => plan({ fingerprint: "nope" }));
    await expect(handler(cleanupInput(), context, client)).rejects.toThrow();
    expect(calls.map((call) => call.method)).toEqual(["GET"]);
  });
});
