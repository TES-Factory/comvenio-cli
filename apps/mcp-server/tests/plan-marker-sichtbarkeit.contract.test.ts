// Contract event-lageplan-marker-sichtbarkeit v1 (accepted by Tom 2026-12-11, DEV only), § 4:
// - cai.plan.08 create/update take is_public (JSON boolean only, no default in the CLI);
// - before a write that names it, the CLI checks that the event-service knows it (create: the planner
//   aggregate carries marker_visibility; update: GET of the marker carries is_public, an older service
//   answers 405) and refuses without any write otherwise (marker_visibility_unsupported);
// - after the write the answer must carry the wanted value.
import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { publicReasonSentence } from "@comvenio/connector-contracts";

import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const MARKER = "cai.plan.08.marker_create_update_delete" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const plan = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const marker = "33333333-3333-4333-8333-333333333333";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const rc = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
  subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});
const stored = (isPublic: boolean | undefined) => ({
  id: marker, event_id: event, plan_id: plan, marker_type: "info", label: "Kasse", pos_x: 1, pos_y: 2, size: 1,
  ...(isPublic === undefined ? {} : { is_public: isPublic }),
});

function fakeClient(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}

async function call(operation: string, raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[MARKER].input.parse({ club_id: club, operation, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  try {
    return { result: await executeK8Operation(MARKER, operation, input, context, client) as any, requests, error: null };
  } catch (error) {
    if (!isConnectorError(error)) throw error;
    return { result: null, requests, error };
  }
}
const writes = (requests: any[]) => requests.filter((r) => r.method !== "GET");

describe("schema", () => {
  const parses = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[MARKER].input.safeParse({ club_id: club, ...raw }).success;

  test("create and update take is_public as a boolean only", () => {
    expect(parses({ operation: "create", marker: { event_id: event, marker_type: "info", is_public: false } })).toBe(true);
    expect(parses({ operation: "update", marker_id: marker, changes: { is_public: true } })).toBe(true);
    for (const bad of [0, 1, "false", "ja", null]) {
      expect(parses({ operation: "create", marker: { event_id: event, marker_type: "info", is_public: bad } })).toBe(false);
      expect(parses({ operation: "update", marker_id: marker, changes: { is_public: bad } })).toBe(false);
    }
  });

  test("no default: a change without is_public does not send it", async () => {
    const { requests, error } = await call("update", { marker_id: marker, changes: { label: "Kasse 2" } }, {
      [`PATCH /events/map-markers/${marker}`]: stored(false),
    });
    expect(error).toBeNull();
    expect(requests).toHaveLength(1);
    expect(requests[0].body).toEqual({ label: "Kasse 2" });
  });
});

describe("create", () => {
  const raw = { marker: { event_id: event, plan_id: plan, marker_type: "info", label: "Tresor", pos_x: 1, pos_y: 2, is_public: false } };

  test("checks the capability on the plan, then writes once", async () => {
    const { result, requests, error } = await call("create", raw, {
      [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan }, markers: [], marker_visibility: true },
      ["POST /events/map-markers"]: stored(false),
    });
    expect(error).toBeNull();
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /events/map-plans/${plan}/map`, "POST /events/map-markers"]);
    expect(writes(requests)[0].body.is_public).toBe(false);
    expect(result.is_public).toBe(false);
  });

  test("without plan_id the event aggregate is read", async () => {
    const { requests, error } = await call("create", { marker: { event_id: event, marker_type: "info", is_public: false } }, {
      [`GET /events/${event}/map`]: { plan: null, markers: [], marker_visibility: true },
      ["POST /events/map-markers"]: stored(false),
    });
    expect(error).toBeNull();
    expect(requests[0].path).toBe(`/events/${event}/map`);
  });

  test("an older service: refused before any write", async () => {
    const { requests, error } = await call("create", raw, {
      [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan }, markers: [] },
    });
    expect(error?.code).toBe("VALIDATION_FAILED");
    expect(error?.detail).toBe("marker_visibility_unsupported");
    expect(writes(requests)).toHaveLength(0);
    expect(publicReasonSentence("VALIDATION_FAILED", "marker_visibility_unsupported", "de")).toContain("Es wurde nichts geschrieben");
  });

  test("a create without is_public reads nothing first", async () => {
    const { requests, error } = await call("create", { marker: { event_id: event, marker_type: "parking" } }, {
      ["POST /events/map-markers"]: stored(true),
    });
    expect(error).toBeNull();
    expect(requests.map((r) => r.method)).toEqual(["POST"]);
  });

  test("an answer with another value is no confirmation", async () => {
    const { error } = await call("create", raw, {
      [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan }, markers: [], marker_visibility: true },
      ["POST /events/map-markers"]: stored(true),
    });
    expect(error?.code).toBe("CONFLICT");
    expect(error?.detail).toBe("field_not_saved");
  });
});

describe("update", () => {
  const raw = { marker_id: marker, changes: { is_public: false, label: "Tresor" } };

  test("reads the marker, then writes once", async () => {
    const { requests, error } = await call("update", raw, {
      [`GET /events/map-markers/${marker}`]: stored(true),
      [`PATCH /events/map-markers/${marker}`]: stored(false),
    });
    expect(error).toBeNull();
    expect(requests.map((r) => r.method)).toEqual(["GET", "PATCH"]);
  });

  test("a marker answer without is_public: refused before any write", async () => {
    const { requests, error } = await call("update", raw, { [`GET /events/map-markers/${marker}`]: stored(undefined) });
    expect(error?.detail).toBe("marker_visibility_unsupported");
    expect(writes(requests)).toHaveLength(0);
  });

  test("an answer without is_public after the write is no confirmation", async () => {
    const { error } = await call("update", raw, {
      [`GET /events/map-markers/${marker}`]: stored(true),
      [`PATCH /events/map-markers/${marker}`]: stored(undefined),
    });
    expect(error?.detail).toBe("field_not_saved");
  });

  test("an older service answers 405 on the marker read: refused, nothing written", async () => {
    const sent: string[] = [];
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, {
      fetch: async (request: Request | string | URL, init?: RequestInit) => {
        const method = (init?.method ?? (request instanceof Request ? request.method : "GET")).toUpperCase();
        sent.push(method);
        return new Response(JSON.stringify({ detail: "Method Not Allowed" }), { status: 405, headers: { "content-type": "application/json" } });
      },
    });
    const input = K8_ACTION_SCHEMAS[MARKER].input.parse({ club_id: club, operation: "update", ...raw }) as Args[2];
    let error: any = null;
    try {
      await executeK8Operation(MARKER, "update", input, rc(), client);
    } catch (e) {
      error = e;
    }
    expect(isConnectorError(error)).toBe(true);
    expect(error.detail).toBe("marker_visibility_unsupported");
    expect(sent).toEqual(["GET"]);
  });
});
