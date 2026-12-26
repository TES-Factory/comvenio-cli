import { describe, expect, test } from "bun:test";

import {
  createComvenioApiClient,
  isConnectorError,
  type ClientTelemetryEvent,
  type RequestContext,
} from "@comvenio/comvenio-client";

const cliContext: RequestContext = {
  request_id: "11111111-1111-4111-8111-111111111111",
  surface: "cli",
  provider: null,
  subject_id: "22222222-2222-4222-8222-222222222222",
  oauth_grant_id: null,
  club_id: "33333333-3333-4333-8333-333333333333",
  department_id: null,
  scopes: ["club.read"],
  capability_version: null,
  locale: "de-DE",
  timezone: "Europe/Berlin",
};

const mcpContext: RequestContext = {
  ...cliContext,
  request_id: "44444444-4444-4444-8444-444444444444",
  surface: "mcp",
  provider: "anthropic",
  oauth_grant_id: "55555555-5555-4555-8555-555555555555",
};

describe("ComvenioApiClient", () => {
  test("uses the normative 15-second timeout", () => {
    const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" });
    expect(client.timeout_ms).toBe(15000);
  });

  test("a request may extend its timeout for slow LLM turns; the budget stays capped", async () => {
    const seen: number[] = [];
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async (_url, init) => {
        const started = Date.now();
        await new Promise((resolve) => setTimeout(resolve, 40));
        seen.push(Date.now() - started);
        if ((init as RequestInit).signal?.aborted) throw new DOMException("aborted", "AbortError");
        return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
      } },
    );
    // 40 ms work fits a 1 s budget.
    expect(await client.request({ method: "POST", service: "ai", path: "/chat/", body: {}, context: cliContext, timeout_ms: 1_000 })).toEqual({ ok: true });
    // A 10 ms budget aborts the same work.
    await expect(client.request({ method: "POST", service: "ai", path: "/chat/", body: {}, context: cliContext, timeout_ms: 10 })).rejects.toBeDefined();
  });

  test("every request to the event-service names the club of its context (event-write-club-guard v1 § 3.1)", async () => {
    const sent: (string | null)[] = [];
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async (_url, init) => {
        sent.push(new Headers((init as RequestInit).headers).get("X-Expected-Club-Id"));
        return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
      } },
    );
    await client.request({ method: "PATCH", service: "event", path: "/events/x", body: {}, context: cliContext });
    await client.request({ method: "DELETE", service: "event", path: "/events/areas/y", context: cliContext });
    await client.request({ method: "GET", service: "event", path: "/events/x", context: cliContext });
    await client.request({ method: "POST", service: "supply", path: "/menu/events/menus", body: {}, context: cliContext });
    await client.request({ method: "POST", service: "event", path: "/events/", body: {}, context: { ...cliContext, club_id: null } });
    expect(sent).toEqual([cliContext.club_id, cliContext.club_id, cliContext.club_id, null, null]);
  });

  test("on_club_guard learns from an answer, also from a refusal, whether the service checks (§ 3.2)", async () => {
    let guard: string | null = "1";
    let status = 403;
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: "no" }), { status, headers: { "Content-Type": "application/json", ...(guard ? { "X-Expected-Club-Guard": guard } : {}) } }) },
    );
    const seen: boolean[] = [];
    const on_club_guard = (value: boolean) => { seen.push(value); };
    await expect(client.request({ method: "GET", service: "event", path: "/events/x", context: cliContext, on_club_guard })).rejects.toBeDefined();
    guard = null;
    await expect(client.request({ method: "GET", service: "event", path: "/events/x", context: cliContext, on_club_guard })).rejects.toBeDefined();
    status = 200;
    guard = "1";
    await client.request({ method: "GET", service: "event", path: "/events/x", context: cliContext, on_club_guard });
    expect(seen).toEqual([true, false, true]);
  });

  test("if_match is sent as If-Match; on_etag receives the ETag of a success and of a refusal (steuerprofil v2 § 3.4)", async () => {
    const sent: (string | null)[] = [];
    let status = 200;
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async (_url, init) => {
        sent.push(new Headers((init as RequestInit).headers).get("If-Match"));
        return status === 200
          ? new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json", ETag: '"t2026-p2-snone-r0-f0"' } })
          : new Response(JSON.stringify({ detail: "tax_profile_missing: none" }), { status, headers: { "Content-Type": "application/json", ETag: '"t2026-pnone-snone-r0-f0"' } });
      } },
    );
    const seen: (string | null)[] = [];
    const on_etag = (etag: string | null) => { seen.push(etag); };
    await client.request({ method: "PUT", service: "finance", path: "/clubs/x/tax-profiles/2026", body: {}, context: cliContext, if_match: '"t2026-p1-snone-r0-f0"', on_etag });
    await client.request({ method: "GET", service: "finance", path: "/clubs/x/tax-profiles/2026", context: cliContext, on_etag });
    status = 404;
    await expect(client.request({ method: "GET", service: "finance", path: "/clubs/x/tax-profiles/2026", context: cliContext, on_etag })).rejects.toBeDefined();
    expect(sent).toEqual(['"t2026-p1-snone-r0-f0"', null, null]);
    expect(seen).toEqual(['"t2026-p2-snone-r0-f0"', '"t2026-p2-snone-r0-f0"', '"t2026-pnone-snone-r0-f0"']);
  });

  test("idempotency_key is sent as Idempotency-Key, only when given (finance-opening-correction v1 § 2)", async () => {
    const sent: (string | null)[] = [];
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async (_url, init) => {
        sent.push(new Headers((init as RequestInit).headers).get("Idempotency-Key"));
        return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
      } },
    );
    await client.request({ method: "POST", service: "finance", path: "/clubs/x/finance-plans/by-id/p/money-accounts/a/opening-corrections", body: {}, context: cliContext, idempotency_key: "oc-0123456789" });
    await client.request({ method: "POST", service: "finance", path: "/clubs/x/finance-plans/by-id/p/opening-corrections/position", context: cliContext });
    expect(sent).toEqual(["oc-0123456789", null]);
  });

  test("on_error_detail receives the coded object of a refusal, not of a success (scope_changed, supply v1 § 12.14)", async () => {
    let status = 409;
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => status === 409
        ? new Response(JSON.stringify({ detail: { code: "scope_changed", message: "anderer Umfang", stored_scope: "all", preview: { changes: { added: 1 } } } }), { status, headers: { "Content-Type": "application/json" } })
        : status === 422
        ? new Response(JSON.stringify({ detail: "Die Einkaufsliste lässt sich so nicht berechnen" }), { status, headers: { "Content-Type": "application/json" } })
        : new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } }) },
    );
    const seen: unknown[] = [];
    const on_error_detail = (code: number, detail: unknown) => { seen.push([code, detail]); };
    const error = await client.request({ method: "POST", service: "event", path: "/events/x/meals/shopping-list", body: {}, context: cliContext, on_error_detail }).then(() => null, (e) => e);
    expect(error).toMatchObject({ code: "CONFLICT", detail: "scope_changed" });
    status = 422;
    await expect(client.request({ method: "POST", service: "event", path: "/events/x/meals/shopping-list", body: {}, context: cliContext, on_error_detail })).rejects.toBeDefined();
    status = 200;
    await client.request({ method: "POST", service: "event", path: "/events/x/meals/shopping-list", body: {}, context: cliContext, on_error_detail });
    expect(seen).toEqual([[409, { code: "scope_changed", message: "anderer Umfang", stored_scope: "all", preview: { changes: { added: 1 } } }]]);
  });

  test("on_error_detail reads the JSON behind claim_maybe_paid whole, of no other code (finance-service #212)", async () => {
    const entries = Array.from({ length: 5 }, (_, index) => ({ id: `ab000001-0000-4000-8000-00000000000${index}`, description: "Auslage: Getränke Maifest", amount_cents: 4500 }));
    let detail = `claim_maybe_paid: ${JSON.stringify({ open_amount_cents: 4500, entries, code: "other", note: "x" })}`;
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail }), { status: 409, headers: { "Content-Type": "application/json" } }) },
    );
    const seen: unknown[] = [];
    const send = () => client.request({ method: "POST", service: "finance", path: "/expense-claims/x/settle", body: {}, context: cliContext, on_error_detail: (_status, value) => { seen.push(value); } }).then(() => null, (e) => e);
    // Five entries are longer than the line of the error; the code of the text counts, none beside it.
    expect((await send()).detail).toHaveLength(300);
    expect(seen).toEqual([{ code: "claim_maybe_paid", open_amount_cents: 4500, entries }]);
    // No amount in cents: left out, the entries stay.
    for (const open_amount_cents of [null, "4500", 45.5]) {
      detail = `claim_maybe_paid: ${JSON.stringify({ open_amount_cents, entries })}`;
      await send();
      expect(seen.pop()).toEqual({ code: "claim_maybe_paid", entries });
    }
    for (const other of ["claim_maybe_paid", "claim_maybe_paid: {broken", "claim_maybe_paid: [1]", `receipt_action_pending: ${JSON.stringify({ entries, actor: "x" })}`]) {
      detail = other;
      expect((await send()).code, other).toBe("CONFLICT");
    }
    expect(seen).toHaveLength(1);
  });

  test("a top-level coded body is read like a coded detail (festival-announcement v1.1, event-service festival routes)", async () => {
    let answer: { status: number; body: unknown } = { status: 409, body: { code: "empfaenger_geaendert", adressiert: 32, vorschau_id: "66666666-6666-4666-8666-666666666666" } };
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "Content-Type": "application/json" } }) },
    );
    const seen: unknown[] = [];
    const on_error_detail = (code: number, detail: unknown) => { seen.push([code, detail]); };
    const conflict = await client.request({ method: "POST", service: "event", path: "/events/x/announcements", body: {}, context: cliContext, on_error_detail }).then(() => null, (e) => e);
    expect(conflict).toMatchObject({ code: "CONFLICT", detail: "empfaenger_geaendert" });
    expect(seen).toEqual([[409, answer.body]]);
    // 503 empfaenger_nicht_ermittelbar of the event-service refuses before anything is stored (v1.1 § 3.2).
    answer = { status: 503, body: { code: "empfaenger_nicht_ermittelbar" } };
    const unavailable = await client.request({ method: "POST", service: "event", path: "/events/x/announcements/vorschau", body: {}, context: cliContext }).then(() => null, (e) => e);
    expect(unavailable).toMatchObject({ code: "CONFLICT", detail: "empfaenger_nicht_ermittelbar", nothing_written: true });
    // A top-level text that is no code stays without a reason.
    answer = { status: 409, body: { code: "Nicht erlaubt!" } };
    const plain = await client.request({ method: "POST", service: "event", path: "/events/x/announcements", body: {}, context: cliContext }).then(() => null, (e) => e);
    expect(plain.detail).toBeUndefined();
  });

  test("create_only is sent as If-None-Match: * and only when asked (festival profile, public-sections v1 § 9.1)", async () => {
    const sent: (string | null)[] = [];
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async (_url, init) => {
        sent.push(new Headers((init as RequestInit).headers).get("If-None-Match"));
        return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
      } },
    );
    await client.request({ method: "PUT", service: "event", path: "/events/x/festival-profile", body: {}, context: cliContext, create_only: true });
    await client.request({ method: "PUT", service: "event", path: "/events/x/festival-profile", body: {}, context: cliContext, if_match: '"p1"' });
    expect(sent).toEqual(["*", null]);
  });

  test("a form body is sent as multipart without a JSON content type (club font upload)", async () => {
    let seen: RequestInit | null = null;
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async (_url, init) => {
        seen = init as RequestInit;
        return new Response(JSON.stringify({ font_id: "x" }), { headers: { "Content-Type": "application/json" } });
      } },
    );
    const form = new FormData();
    form.append("family", "Jaga Serif");
    expect(await client.request({ method: "POST", service: "content", path: "/fonts/club/c/upload", form, context: cliContext })).toEqual({ font_id: "x" });
    expect(seen!.body).toBe(form);
    expect((seen!.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
  });

  test("a form body is refused with a JSON body or on another method, before network access", async () => {
    let fetchCalls = 0;
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => { fetchCalls++; return new Response("{}"); } },
    );
    const form = new FormData();
    await expect(client.request({ method: "PUT", service: "content", path: "/x", form, context: cliContext })).rejects.toBeDefined();
    await expect(client.request({ method: "POST", service: "content", path: "/x", form, body: {}, context: cliContext })).rejects.toBeDefined();
    await expect(client.requestBytes!({ method: "POST", service: "content", path: "/x", form, context: cliContext })).rejects.toBeDefined();
    expect(fetchCalls).toBe(0);
  });

  test("rejects invalid configuration before network access", async () => {
    let fetchCalls = 0;
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "not-a-url" },
      { fetch: async () => {
        fetchCalls++;
        return new Response("{}");
      } },
    );

    try {
      await client.request({
        method: "GET",
        service: "club",
        path: "/clubs/current",
        context: cliContext,
      });
      throw new Error("Expected invalid configuration to fail");
    } catch (error) {
      expect(isConnectorError(error)).toBe(true);
      if (isConnectorError(error)) expect(error.code).toBe("CONFIG_INVALID");
    }
    expect(fetchCalls).toBe(0);
  });

  test("rejects invalid request bodies before network access", async () => {
    let fetchCalls = 0;
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => {
        fetchCalls++;
        return new Response("{}");
      } },
    );

    await expect(client.request({
      method: "POST",
      service: "club",
      path: "/clubs/current",
      context: cliContext,
      body: { invalid_number: Number.NaN },
    })).rejects.toMatchObject({ code: "CONFIG_INVALID" });

    const cyclicBody: Record<string, unknown> = {};
    cyclicBody.self = cyclicBody;
    await expect(client.request({
      method: "POST",
      service: "club",
      path: "/clubs/current",
      context: cliContext,
      body: cyclicBody as never,
    })).rejects.toMatchObject({ code: "CONFIG_INVALID" });

    await expect(client.request({
      method: "POST",
      service: "club",
      path: "/clubs/current",
      context: cliContext,
      body: new Date() as never,
    })).rejects.toMatchObject({ code: "CONFIG_INVALID" });
    expect(fetchCalls).toBe(0);
  });

  test("normalizes access-token provider failures without exposing details", async () => {
    const spoofedError = Object.assign(new Error("private identity provider detail"), {
      name: "ConnectorError",
      code: "PERMISSION_DENIED",
      request_id: cliContext.request_id,
      retryable: false,
    });
    const client = createComvenioApiClient({
      gatewayBaseUrl: "https://api.comvenio.app",
      accessToken: async () => {
        throw spoofedError;
      },
    });

    await expect(client.request({
      method: "GET",
      service: "club",
      path: "/clubs/current",
      context: cliContext,
    })).rejects.toMatchObject({
      code: "AUTH_TEMPORARILY_UNAVAILABLE",
      message: "Der Zugriffskontext konnte nicht geladen werden.",
      retryable: true,
    });
  });

  test("normalizes spoofed transport errors to a safe message", async () => {
    const spoofedError = Object.assign(new Error("private transport detail"), {
      name: "ConnectorError",
      code: "PERMISSION_DENIED",
      request_id: cliContext.request_id,
      retryable: false,
    });
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => { throw spoofedError; } },
    );

    await expect(client.request({
      method: "POST",
      service: "club",
      path: "/clubs/current",
      context: cliContext,
    })).rejects.toMatchObject({
      code: "UPSTREAM_UNAVAILABLE",
      message: "Der Comvenio-Dienst ist vorübergehend nicht erreichbar.",
    });
  });

  test("normalizes timeouts identically for CLI and MCP", async () => {
    const abortingFetch = async () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    };
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: abortingFetch, sleep: async () => undefined },
    );

    for (const context of [cliContext, mcpContext]) {
      try {
        await client.request({
          method: "POST",
          service: "club",
          path: "/clubs/read-model",
          context,
          body: { club_id: context.club_id },
        });
        throw new Error("Expected timeout");
      } catch (error) {
        expect(isConnectorError(error)).toBe(true);
        if (isConnectorError(error)) {
          expect(error.code).toBe("UPSTREAM_TIMEOUT");
          expect(error.request_id).toBe(context.request_id);
        }
      }
    }
  });

  test("retries only GET on transient statuses and at most three times", async () => {
    let getCalls = 0;
    const getClient = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      {
        fetch: async () => {
          getCalls++;
          if (getCalls < 3) return new Response(null, { status: 503 });
          return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
        },
        sleep: async () => undefined,
      },
    );
    await expect(getClient.request({
      method: "GET",
      service: "club",
      path: "/clubs/current",
      context: cliContext,
    })).resolves.toEqual({ status: "ok" });
    expect(getCalls).toBe(3);

    let mutationCalls = 0;
    const mutationClient = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      {
        fetch: async () => {
          mutationCalls++;
          return new Response(null, { status: 503 });
        },
        sleep: async () => undefined,
      },
    );
    await expect(mutationClient.request({
      method: "PATCH",
      service: "club",
      path: "/clubs/current",
      context: cliContext,
      body: { name: "Verein" },
    })).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(mutationCalls).toBe(1);
  });

  test("keeps tokens, payloads and response data out of telemetry", async () => {
    const events: ClientTelemetryEvent[] = [];
    const client = createComvenioApiClient(
      {
        gatewayBaseUrl: "https://api.comvenio.app",
        accessToken: "cvn_super_secret_token",
        telemetry: (event) => events.push(event),
      },
      {
        fetch: async (_url, init) => {
          expect(new Headers(init?.headers).get("authorization"))
            .toBe("Bearer cvn_super_secret_token");
          return new Response(JSON.stringify({ private_value: "response-secret" }));
        },
      },
    );

    await client.request({
      method: "POST",
      service: "club",
      path: "/clubs/current",
      context: cliContext,
      body: { private_value: "request-secret" },
    });

    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("cvn_super_secret_token");
    expect(serialized).not.toContain("request-secret");
    expect(serialized).not.toContain("response-secret");
    expect(events.at(-1)).toMatchObject({
      request_id: cliContext.request_id,
      outcome: "success",
      service: "club",
    });
  });
});
