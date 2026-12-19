import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { FINANCE_DETAIL_CODES } from "../src/finance-detail-codes.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { ConnectorClientError } from "../../../src/mcp/client.ts";
import { formatCliError, toPublicError } from "../../../src/errors.ts";

// finanz-pruefsicherheit v1c § 9 (new codes) and finding FPS-1: a technical 422 of the
// finance-service with a reviewed code shows its own sentence and the code, not the general
// "Die Eingabe passt nicht zur Action." of a schema error.

const GENERAL = "Die Eingabe passt nicht zur Action.";
const GENERAL_CAUSE = "Ein Feld fehlt, ist zu viel oder hat das falsche Format.";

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

const V1C_CODES = [
  "receipt_checksum_mismatch", "receipt_file_other_plan", "receipt_too_large", "content_service_unavailable",
  "audit_export_without_receipt_list", "audit_export_package_busy", "audit_export_protocol_unavailable",
  "finance_locked", "finance_permission_required", "receipt_file_invalid",
];

const FACHLICH_422 = [
  "booking_date_in_future", "period_not_ended", "statement_missing", "statement_not_at_period_end",
  "statement_difference", "statement_incomplete", "statement_date_outside_period", "statement_negative",
  "receipt_file_invalid",
  // Datenprüfung 2026-12-19: a club without season start answered only "Die Eingabe passt nicht".
  "season_not_configured",
  // Prüferjahr 2026-12-19 (Befund B-2026-12-19-5-03): refusals of the year run on DEV.
  "plan_not_bookable", "receipt_required", "unapproved_entries_in_period", "procedure_doc_invalid",
];

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}

describe("finanz-pruefsicherheit v1c: Fehlercodes", () => {
  test("every new code is reviewed: in FINANCE_DETAIL_CODES, or a Datenhoheit code of PUBLIC_DETAIL_CODES", () => {
    // finance_locked is a Datenhoheit code (423, own list); the other nine are finance codes.
    for (const code of V1C_CODES.filter((c) => c !== "finance_locked")) expect(FINANCE_DETAIL_CODES.has(code), code).toBe(true);
    const locked = createConnectorError({ code: "CONFLICT", message: "x", detail: "finance_locked", request_id: context().request_id, retryable: false });
    expect(publicToolError(context(), "https://mcp.comvenio.app", locked, "read").structuredContent).toMatchObject({ detail: "finance_locked" });
  });
});

describe("FPS-1: 422 mit bekanntem Code zeigt die fachliche Meldung", () => {
  test("the client keeps the code of a coded 422 (object and string form)", async () => {
    for (const detail of [{ code: "booking_date_in_future" }, "booking_date_in_future: The booking day lies after today"]) {
      const client = createComvenioApiClient(
        { gatewayBaseUrl: "https://api.comvenio.app" },
        { fetch: async () => new Response(JSON.stringify({ detail }), { status: 422 }) },
      );
      const error = await failure(client.request({ method: "POST", service: "finance", path: "/x", context: context(), body: {} }));
      expect(error.code).toBe("VALIDATION_FAILED");
      expect(error.detail?.split(":")[0]).toBe("booking_date_in_future");
    }
  });

  test("the connector's answer says the reason in the message, not the schema sentence, and names the code", () => {
    for (const code of FACHLICH_422) {
      const error = createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail: `${code}: english text with 1 EUR`, request_id: context().request_id, retryable: false });
      const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", "cai.finance.24.money_account");
      const structured = shown.structuredContent as { message: string; cause: string; detail: string; code: string };
      expect(structured.code, code).toBe("VALIDATION_FAILED");
      expect(structured.detail, code).toBe(code);
      expect(structured.message, code).not.toContain(GENERAL);
      expect(structured.cause, code).not.toContain(GENERAL_CAUSE);
      expect(structured.message, code).toBe(publicReasonSentence("VALIDATION_FAILED", code, "de")!);
      expect(JSON.stringify(shown)).not.toContain("english text");
    }
  });

  test("the CLI shows the same sentence in both languages, with the code on its own line", () => {
    for (const code of FACHLICH_422) {
      const error = new ConnectorClientError("x", { error: "validation_failed", code: "VALIDATION_FAILED", detail: code, request_id: "ab-1" });
      const de = toPublicError(error, { lang: "de" });
      const en = toPublicError(error, { lang: "en" });
      expect(de.message, code).not.toContain(GENERAL);
      expect(en.message, code).not.toContain("The input does not match the action.");
      expect(de.detail, code).toBe(code);
      const text = formatCliError(de);
      expect(text, code).toContain(de.message);
      expect(text, code).toContain(`  ${code}`);
    }
  });

  test("a real schema error keeps the general sentence (FastAPI list, unknown code)", async () => {
    const client = createComvenioApiClient(
      { gatewayBaseUrl: "https://api.comvenio.app" },
      { fetch: async () => new Response(JSON.stringify({ detail: [{ loc: ["body", "export_id"], msg: "Field required", type: "missing" }] }), { status: 422 }) },
    );
    const error = await failure(client.request({ method: "POST", service: "finance", path: "/x", context: context(), body: {} }));
    const shown = publicToolError(context(), "https://mcp.comvenio.app", error, "write", "cai.finance.24.money_account");
    expect(shown.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", message: GENERAL });
    const cli = toPublicError(new ConnectorClientError("x", { error: "validation_failed", code: "VALIDATION_FAILED", detail: "an_unknown_code" }), { lang: "de" });
    expect(cli.message).toBe(GENERAL);
  });
});
