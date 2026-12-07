import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { ConnectorClientError } from "../../../src/mcp/client.ts";
import { formatCliError, toPublicError } from "../../../src/errors.ts";

// Contract steuerprofil v2.9 § 6 and § 13 (party comvenio-cli): the new codes of the chain of
// payment-date notes reach the customer as their bare code, never the sentence behind it, which
// can name an entry or a group. recording_clock_behind (§ 7) is a 503 of the finance-service
// that says nothing was written; it reaches the customer as such, not as an unknown outcome.

const ENTRY_CORRECTION = "cai.finance.25.entry_correction" as const;
const entryId = "66666666-6666-4666-8666-666666666661";
const headId = "99999999-9999-4999-8999-999999999991";

const context = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777",
  surface: "mcp",
  provider: "anthropic",
  subject_id: "44444444-4444-4444-8444-444444444444",
  oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: "0ec34e70-999a-47c4-a1b1-bdb293110fa5",
  department_id: null,
  scopes: ["club.read", "finance.read", "finance.write"],
  capability_version: null,
  locale: "de-DE",
  timezone: "Europe/Berlin",
});

const SECTION_6 = [
  "payment_date_correction_unknown", "payment_date_correction_not_current", "payment_date_correction_chain_unclear",
  "payment_date_correction_chain_not_enabled", "payment_date_correction_changed", "payment_date_receipt_required",
];

const CLOCK_SENTENCE = "recording_clock_behind: The clock of the service lies before a recording this write builds on — nothing was written, send the request again later";

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}

describe("steuerprofil v2.9 § 6: codes of the note chain", () => {
  test("every new code of § 6 is a reviewed finance code; recording_clock_behind passes only as its fixed sentence", () => {
    for (const code of SECTION_6) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
    // The finance list passes the first word of any conflict; the clock code carries "nothing was
    // written" and so passes only in the bare form the client gives the finance 503 (Gegenlesen 5c043fdd).
    expect(FINANCE_DETAIL_CODES.has("recording_clock_behind")).toBe(false);
    expect(publicReasonSentence("CONFLICT", "recording_clock_behind", "de")).toContain("Es wurde nichts geschrieben.");
  });

  test("a refusal of § 6 reaches the customer as the bare code, without the entry or head it names", () => {
    const cases = [
      ["VALIDATION_FAILED", `payment_date_correction_unknown: No note of entry ${entryId} has this id`],
      ["CONFLICT", `payment_date_correction_not_current: The note named is not the head of entry ${entryId}; the head is ${headId}`],
      ["CONFLICT", `payment_date_correction_chain_unclear: The chain of entry ${entryId} is unclear`],
      ["CONFLICT", "payment_date_correction_chain_not_enabled: Follow-up notes are not switched on yet"],
      ["CONFLICT", `payment_date_correction_changed: Entry ${entryId} changed since the check`],
      ["VALIDATION_FAILED", `payment_date_receipt_required: A clarification of the reversal pair ${entryId} needs a receipt`],
    ] as const;
    for (const [code, detail] of cases) {
      const error = createConnectorError({ code, message: "x", detail, request_id: context().request_id, retryable: false });
      const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", ENTRY_CORRECTION);
      expect(shown.structuredContent, detail).toMatchObject({ code, detail: detail.split(":")[0] });
      expect(JSON.stringify(shown)).not.toContain(entryId);
      expect(JSON.stringify(shown)).not.toContain(headId);
    }
  });

  test("409 payment_date_correction_exists names the head in sentence and header; only the code reaches the customer (Gegenlesen 96b423bf, 3)", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(
        JSON.stringify({ detail: `payment_date_correction_exists: Entry ${entryId} already carries a note; its head is ${headId} — send supersedes_id` }),
        { status: 409, headers: { "X-Payment-Note-Head": headId } },
      ) },
    );
    const error = await failure(client.request({ method: "POST", service: "finance", path: `/entries/${entryId}/payment-date-correction`, context: context(), body: {} }));
    expect(error.code).toBe("CONFLICT");
    const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", ENTRY_CORRECTION);
    expect(shown.structuredContent).toMatchObject({ code: "CONFLICT", detail: "payment_date_correction_exists" });
    expect(JSON.stringify(shown)).not.toContain(entryId);
    expect(JSON.stringify(shown)).not.toContain(headId);
  });
});

describe("steuerprofil v2.9 § 7: recording_clock_behind (503, nothing written)", () => {
  test("the client reads the 503 as a definite CONFLICT with the code, not as an outage", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: CLOCK_SENTENCE }), { status: 503 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "finance", path: `/entries/${entryId}/reverse`, context: context(), body: {} }));
    expect(error.code).toBe("CONFLICT");
    expect(error.retryable).toBe(false);
    // Only the bare code goes on: the service's sentence stays behind.
    expect(error.detail).toBe("recording_clock_behind");
    expect(error.message).not.toContain("send the request again later");
  });

  test("the same 503 of another service stays an outage: only the finance contract promises nothing was written (Gegenlesen 96b423bf, 1)", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: CLOCK_SENTENCE }), { status: 503 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "event", path: "/events/x/clone-next", context: context(), body: {} }));
    expect(error.code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("a finance 503 whose own code is another one stays an outage, even if its message names the clock code (Gegenlesen 5c0dea61)", async () => {
    for (const detail of [
      { code: "UPSTREAM_UNAVAILABLE", message: "recording_clock_behind: upstream status unknown (UPSTREAM_UNAVAILABLE)" },
      { code: "content_service_unavailable", message: "recording_clock_behind" },
      "The service is down - recording_clock_behind may follow",
      "recording_clock_behind_soon: not the clock rule",
    ]) {
      const client = createComvenioApiClient(
        { gatewayBaseUrl: "https://api.comvenio.app" },
        { fetch: async () => new Response(JSON.stringify({ detail }), { status: 503 }) },
      );
      const error = await failure(client.request({ method: "POST", service: "finance", path: `/entries/${entryId}/reverse`, context: context(), body: {} }));
      expect(error.code, JSON.stringify(detail)).toBe("UPSTREAM_UNAVAILABLE");
    }
  });

  test("the service's object form {code: recording_clock_behind} and the bare code are the clock rule too", async () => {
    for (const detail of [{ code: "recording_clock_behind" }, "recording_clock_behind"]) {
      const client = createComvenioApiClient(
        { gatewayBaseUrl: "https://api.comvenio.app" },
        { fetch: async () => new Response(JSON.stringify({ detail }), { status: 503 }) },
      );
      const error = await failure(client.request({ method: "POST", service: "finance", path: `/entries/${entryId}/reverse`, context: context(), body: {} }));
      expect(error.code, JSON.stringify(detail)).toBe("CONFLICT");
    }
  });

  test("any other 503 stays an outage", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: "content_service_unavailable: The content service did not answer" }), { status: 503 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "finance", path: `/entries/${entryId}/reverse`, context: context(), body: {} }));
    expect(error.code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("the connector names the code and says nothing was written; a write is not OUTCOME_UNKNOWN", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: CLOCK_SENTENCE }), { status: 503 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "finance", path: `/entries/${entryId}/reverse`, context: context(), body: {} }));
    const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", ENTRY_CORRECTION);
    expect(shown.structuredContent).toMatchObject({ code: "CONFLICT", detail: "recording_clock_behind" });
    expect(String(shown.structuredContent?.message)).toContain("Es wurde nichts geschrieben.");
    // The text of the tool answer names the code as its reason too (Gegenlesen c61ed429).
    expect(shown.content[0]?.type === "text" ? shown.content[0].text : "").toContain("Grund: recording_clock_behind");
    expect(JSON.stringify(shown)).not.toContain("OUTCOME_UNKNOWN");
    expect(JSON.stringify(shown)).not.toContain("send the request again later");
  });

  test("a conflict of another service whose message begins with the clock code gets neither the code nor the sentence (Gegenlesen 5c043fdd)", async () => {
    for (const [service, status, detail] of [
      ["club", 409, { code: "TAB_VERSION_CONFLICT", message: "recording_clock_behind: TAB_VERSION_CONFLICT" }],
      ["club", 409, "recording_clock_behind: something else"],
      ["finance", 409, "recording_clock_behind: not a 503"],
      // The bare code from another service: only the client's mark carries the sentence (Gegenlesen c61ed429).
      ["club", 409, "recording_clock_behind"],
      ["club", 409, { code: "recording_clock_behind" }],
      ["finance", 409, "recording_clock_behind"],
    ] as const) {
      const client = createComvenioApiClient(
        { gatewayBaseUrl: "https://api.comvenio.app" },
        { fetch: async () => new Response(JSON.stringify({ detail }), { status }) },
      );
      const error = await failure(client.request({ method: "POST", service, path: "/x", context: context(), body: {} }));
      expect(error.code).toBe("CONFLICT");
      const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", ENTRY_CORRECTION);
      const text = JSON.stringify(shown);
      expect(text, JSON.stringify(detail)).not.toContain("Es wurde nichts geschrieben.");
      expect((shown.structuredContent as { detail?: unknown }).detail, JSON.stringify(detail)).toBeUndefined();
      const cli = toPublicError(new ConnectorClientError("x", shown.structuredContent), { lang: "de" });
      expect(formatCliError(cli)).not.toContain("Es wurde nichts geschrieben.");
    }
  });

  test("the CLI shows the code and the sentence in its language", () => {
    const answer = { error: "conflict", code: "CONFLICT", detail: "recording_clock_behind", request_id: context().request_id };
    for (const [lang, sentence] of [["de", "Es wurde nichts geschrieben."], ["en", "Nothing was written."]] as const) {
      const rendered = toPublicError(new ConnectorClientError("x", answer), { lang });
      expect(rendered.code).toBe("CONFLICT");
      expect(formatCliError(rendered)).toContain(sentence);
      expect(formatCliError(rendered)).toContain("recording_clock_behind");
    }
  });
});
