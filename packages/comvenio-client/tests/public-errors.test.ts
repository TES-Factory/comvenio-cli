import { describe, expect, test } from "bun:test";

import {
  createComvenioApiClient,
  isConnectorError,
  type RequestContext,
} from "@comvenio/comvenio-client";
import { publicErrorCode } from "@comvenio/connector-contracts";

const context: RequestContext = {
  request_id: "11111111-1111-4111-8111-111111111111",
  surface: "mcp",
  provider: "anthropic",
  subject_id: "22222222-2222-4222-8222-222222222222",
  oauth_grant_id: "55555555-5555-4555-8555-555555555555",
  club_id: "33333333-3333-4333-8333-333333333333",
  department_id: null,
  scopes: ["club.read", "admin.write"],
  capability_version: null,
  locale: "de-DE",
  timezone: "Europe/Berlin",
};

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}

describe("ComvenioApiClient public error mapping", () => {
  test("a 403 for a missing scope becomes SCOPE_REQUIRED with that scope (incident 2026-09-28)", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(
        JSON.stringify({ detail: "insufficient_scope", required_scope: "club.write" }),
        { status: 403 },
      ) },
    );
    const error = await failure(client.request({
      method: "POST",
      service: "ai",
      path: "/function-runs",
      context,
      body: {},
    }));
    expect(error.code).toBe("SCOPE_REQUIRED");
    expect(error.required_scope).toBe("club.write");
  });

  test("a 410 (expired or revoked invitation) is a CONFLICT with its code, not an outage", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: "invitation_expired" }), { status: 410 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "tournament", path: "/v2/tournaments/x/register", context, body: {} }));
    expect(error.code).toBe("CONFLICT");
    expect(error.retryable).toBe(false);
    expect(error.message).toContain("invitation_expired");
  });

  // Simulation 2026-12-07 (festival parade): a stale If-Match (412) or a missing one (428) is
  // the caller's state, not an outage; as UPSTREAM_UNAVAILABLE it hid the conflict.
  test("a 412 (stale version) is a CONFLICT with the service reason", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: "Jemand hat die Liste inzwischen geändert – bitte neu laden" }), { status: 412 }) },
    );
    const error = await failure(client.request({ method: "PUT", service: "event", path: "/events/x/parade", context, body: {} }));
    expect(error.code).toBe("CONFLICT");
    expect(error.retryable).toBe(false);
    expect(error.detail).toBe("Jemand hat die Liste inzwischen geändert – bitte neu laden");
  });

  test("a 428 (version missing) is VALIDATION_FAILED, not an outage", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: "Bitte die gelesene Fassung mitschicken (If-Match)" }), { status: 428 }) },
    );
    const error = await failure(client.request({ method: "PUT", service: "event", path: "/events/x/parade", context, body: {} }));
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.retryable).toBe(false);
  });

  test("any other 403 stays PERMISSION_DENIED", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: "forbidden" }), { status: 403 }) },
    );
    const error = await failure(client.request({ method: "GET", service: "club", path: "/clubs/current", context }));
    expect(error.code).toBe("PERMISSION_DENIED");
    expect(error.required_scope).toBeUndefined();
  });

  test("a coded object detail shows code, message and the tab ids that are ids (community-hub 14 TC-05)", async () => {
    const tabId = "88888888-8888-4888-8888-888888888888";
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: { code: "TAB_VERSION_CONFLICT", message: "TAB_VERSION_CONFLICT: geändert", tabs: [{ tab_id: tabId }, { tab_id: "<script>" }] } }), { status: 409 }) },
    );
    const error = await failure(client.request({ method: "GET", service: "club", path: "/clubs/current", context }));
    expect(error.code).toBe("CONFLICT");
    expect(error.message).toContain(`TAB_VERSION_CONFLICT: geändert (Tabs: ${tabId})`);
    expect(error.message).not.toContain("<script>");
  });

  test("an object detail with a snake_case code shows the code, nothing nested (community-hub 15 DC-3, BUG 15339d90)", async () => {
    const widgetId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: { code: "tab_changed", changed: [{ art: "widget", id: widgetId, live_version: 6, live: { secret: "s3cr3t" } }], added: [], removed: [] } }), { status: 409 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "club", path: "/home-config/x/tabs/y/publish", context }));
    expect(error.code).toBe("CONFLICT");
    expect(error.detail).toBe("tab_changed");
    expect(error.message).toBe("Der Comvenio-Dienst hat die Anfrage abgelehnt: tab_changed");
    expect(error.message).not.toContain("s3cr3t");
  });

  test("an object detail with a snake_case code keeps its plain extras (widget_changed live_version)", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: { code: "widget_changed", live_version: 3, live: { config: { html: "<p>x</p>" } } } }), { status: 409 }) },
    );
    const error = await failure(client.request({ method: "PATCH", service: "club", path: "/home-config/x/widgets/y", context }));
    expect(error.detail).toBe("widget_changed (live_version: 3)");
    expect(error.message).not.toContain("<p>");
  });

  test("tab_changed survives a long body: the live rows of a real page exceed 4000 characters (review bde7ebdf P1)", async () => {
    const live = { config: { html: `<section>${"x".repeat(20_000)}</section>` } };
    const body = JSON.stringify({ detail: { code: "tab_changed", changed: [{ art: "widget", id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", live_version: 6, live }], added: [], removed: [] } });
    expect(body.length).toBeGreaterThan(20_000);
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(body, { status: 409 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "club", path: "/home-config/x/tabs/y/publish", context }));
    expect(error.detail).toBe("tab_changed");
    expect(error.message).not.toContain("xxxx");
  });

  test("a snake_case code with a message shows only the code, never the message (review bde7ebdf P2)", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: { code: "tab_changed", message: "tab_changed <p>private</p>", tabs: [{ tab_id: "88888888-8888-4888-8888-888888888888" }] } }), { status: 409 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "club", path: "/x", context }));
    expect(error.detail).toBe("tab_changed");
    expect(error.message).not.toContain("private");
  });

  test("an object detail with an upper-case code stays as before, without extras (regression, BUG 15339d90)", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: { code: "DESIGN_VERSION_CONFLICT", live_version: 2 } }), { status: 409 }) },
    );
    const error = await failure(client.request({ method: "PUT", service: "club", path: "/communities/x/design", context }));
    expect(error.detail).toBe("DESIGN_VERSION_CONFLICT");
  });

  test("an object detail whose code is no code keeps the generic message", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: { code: "Tab changed!", message: "frei formuliert" } }), { status: 409 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "club", path: "/x", context }));
    expect(error.detail).toBeUndefined();
    expect(error.message).toBe("Der Comvenio-Dienst hat die Anfrage abgelehnt.");
  });

  test("a coded string detail keeps its plain extras, nothing nested (automatisierungen-07 TC-07)", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: "automation_changed", live_version: 4, secret: "s3cr3t", rows: [{ id: 1 }], field: "a b [x](http://e)" }), { status: 409 }) },
    );
    const error = await failure(client.request({ method: "PATCH", service: "ai", path: "/automations/x/y", context }));
    expect(error.code).toBe("CONFLICT");
    expect(error.message).toBe("Der Comvenio-Dienst hat die Anfrage abgelehnt: automation_changed (live_version: 4)");
    expect(error.detail).toBe("automation_changed (live_version: 4)");
  });

  test("a list of start numbers passes only as digits and commas (Turnier-Kern v2)", async () => {
    const detail = async (missing_start_nos: string) => (await failure(createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: "pairings_invalid", t2_reason: "entries_mismatch", missing: 3, missing_start_nos }), { status: 422 }) },
    ).request({ method: "POST", service: "tournament", path: "/v2/x", context }))).detail;
    expect(await detail("3,4,5")).toBe("pairings_invalid (missing: 3, t2_reason: entries_mismatch, missing_start_nos: 3,4,5)");
    expect(await detail("3,Max")).toBe("pairings_invalid (missing: 3, t2_reason: entries_mismatch)");
  });

  test("control characters of a detail never reach the terminal", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: "Kasse\u001b[31m rot\u0007" }), { status: 422 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "finance", path: "/x", context }));
    expect(error.detail).toBe("Kasse [31m rot");
  });

  test("a sentence as detail stays as it is, without extras", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: "Kasse wäre negativ", live_version: 4 }), { status: 422 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "finance", path: "/x", context }));
    expect(error.message).toBe("Der Comvenio-Dienst hat die Anfrage abgelehnt: Kasse wäre negativ");
  });

  test("an object detail without an error code keeps the generic message", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: { message: "internal row 42 of tenant x" } }), { status: 409 }) },
    );
    const error = await failure(client.request({ method: "GET", service: "club", path: "/clubs/current", context }));
    expect(error.message).toBe("Der Comvenio-Dienst hat die Anfrage abgelehnt.");
  });

  test("an unknown scope name in the 403 body is not trusted", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(
        JSON.stringify({ detail: "insufficient_scope", required_scope: "root.everything" }),
        { status: 403 },
      ) },
    );
    const error = await failure(client.request({ method: "GET", service: "club", path: "/clubs/current", context }));
    expect(error.code).toBe("PERMISSION_DENIED");
  });

  test("a write that times out is reported as OUTCOME_UNKNOWN, a read as retryable timeout", async () => {
    const abortingFetch = async () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    };
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: abortingFetch, sleep: async () => undefined },
    );
    const write = await failure(client.request({
      method: "POST",
      service: "ai",
      path: "/function-runs",
      context,
      body: {},
    }));
    expect(write.code).toBe("UPSTREAM_TIMEOUT");
    expect(publicErrorCode(write)).toBe("OUTCOME_UNKNOWN");
    const read = await failure(client.request({ method: "GET", service: "club", path: "/clubs/current", context }));
    expect(publicErrorCode(read)).toBe("UPSTREAM_TIMEOUT");
  });
});

describe("requestBytes keeps the service's reason like request (BUG b8327c6d)", () => {
  const bodies: [number, unknown][] = [
    [409, { detail: "automation_changed", live_version: 4 }],
    [422, { detail: [{ loc: ["body", "export_id"], msg: "Field required" }] }],
    [409, { detail: { code: "TAB_VERSION_CONFLICT", message: "TAB_VERSION_CONFLICT: geändert" } }],
    [422, { detail: "receipt_invalid: file belongs to another club" }],
  ];
  for (const [status, body] of bodies) {
    test(`${status} ${JSON.stringify(body).slice(0, 60)}: same detail as the JSON path`, async () => {
      const client = createComvenioApiClient(
        { gatewayBaseUrl: "https://apidev.comvenio.app" },
        { fetch: async () => new Response(JSON.stringify(body), { status }) },
      );
      const json = await failure(client.request({ method: "GET", service: "finance", path: "/x", context }));
      const bytes = await failure(client.requestBytes!({ method: "GET", service: "finance", path: "/x", context }));
      expect(json.detail).toBeString();
      expect(bytes.detail).toBe(json.detail);
      expect(bytes.code).toBe(json.code);
    });
  }

  test("a download refusal without a reason carries no detail", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://apidev.comvenio.app" },
      { fetch: async () => new Response("not json", { status: 409 }) },
    );
    const error = await failure(client.requestBytes!({ method: "GET", service: "finance", path: "/x", context }));
    expect(error.detail).toBeUndefined();
  });
});

// Review 1edc32a6, findings 4 and 6: a 405, 413 or 415 is a refusal of the request, not an outage —
// for a write it shows that nothing was written; and the download path keeps `redirect`.
describe("unambiguous refusals and the redirect option", () => {
  for (const status of [405, 413, 415]) {
    test(`${status} is a refusal (VALIDATION_FAILED), on the JSON and the download path`, async () => {
      const client = createComvenioApiClient(
        { gatewayBaseUrl: "https://apidev.comvenio.app" },
        { fetch: async () => new Response(JSON.stringify({ detail: "Method Not Allowed" }), { status }) },
      );
      const write = await failure(client.request({ method: "PUT", service: "finance", path: "/x", context, body: {} }));
      expect(write.code).toBe("VALIDATION_FAILED");
      expect(write.retryable).toBe(false);
      expect(publicErrorCode({ ...write, effect: "write" })).toBe("VALIDATION_FAILED");
      const bytes = await failure(client.requestBytes!({ method: "GET", service: "finance", path: "/x", context }));
      expect(bytes.code).toBe("VALIDATION_FAILED");
    });
  }

  test("requestBytes hands redirect: manual to fetch, and only when asked", async () => {
    const seen: (RequestInit["redirect"] | undefined)[] = [];
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://apidev.comvenio.app" },
      { fetch: async (_url, init) => { seen.push(init?.redirect); return new Response(new Uint8Array([1]), { status: 200 }); } },
    );
    await client.requestBytes!({ method: "GET", service: "finance", path: "/x", context, redirect: "manual" });
    await client.requestBytes!({ method: "GET", service: "finance", path: "/x", context });
    expect(seen).toEqual(["manual", undefined]);
  });

  test("a 3xx on the download path with redirect: manual is no file", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://apidev.comvenio.app" },
      { fetch: async () => new Response(null, { status: 307, headers: { location: "https://elsewhere.example/x" } }) },
    );
    const error = await failure(client.requestBytes!({ method: "GET", service: "finance", path: "/x", context, redirect: "manual" }));
    expect(error.code).toBe("UPSTREAM_UNAVAILABLE");
  });
});
