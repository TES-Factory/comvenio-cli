// homepage-datenanker v1.5 § 5.2 "Beim Schreiben": the club-service refuses a price of the menu
// head (karte_ab, karte_ab_angebot, karte_ab_pfand) outside one element with data-wenn="karte_ab"
// as "scaffold_invalid: data_preis_unvollstaendig" (geruest_datenanker.py). The class was missing
// from the reviewed data anchor words, so the reason was cut to the bare code and the CLI showed
// VALIDATION_FAILED without a reason (festival page on DEV, 2026-12-10).
import { describe, expect, test } from "bun:test";

import type { RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";

const ID = "cai.event.35.page_scaffold" as const;
const rc = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
  subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: "11111111-1111-4111-8111-111111111111", department_id: null, scopes: ["event.read", "event.write"],
  capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});
const shown = (detail: string) => {
  const result = publicToolError(rc(), "https://mcp.comvenio.app",
    createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail, request_id: "r", retryable: false }), "write", ID);
  return {
    detail: (result.structuredContent as { detail?: string }).detail,
    text: (result.content[0] as { text: string }).text,
  };
};

describe("data_preis_unvollstaendig reaches the customer", () => {
  test("in the body, behind a phase and in the own header", () => {
    for (const detail of [
      "scaffold_invalid: data_preis_unvollstaendig",
      "scaffold_invalid: data_preis_unvollstaendig; phase: LIVE",
      "scaffold_invalid: kopf_data_preis_unvollstaendig",
    ]) {
      expect(shown(detail).detail, detail).toBe(detail);
      expect(shown(detail).text, detail).toContain(`Grund: ${detail}`);
    }
  });

  test("a look-alike or a value behind it is cut to the code", () => {
    expect(shown("scaffold_invalid: data_preis_unvollstaendig_x").detail).toBe("scaffold_invalid");
    expect(shown("scaffold_invalid: data_preis_unvollstaendig: Bier 4,50").detail).toBe("scaffold_invalid");
  });

  test("it has a fixed sentence in both languages", () => {
    const de = publicReasonSentence("VALIDATION_FAILED", "scaffold_invalid: data_preis_unvollstaendig", "de");
    const en = publicReasonSentence("VALIDATION_FAILED", "scaffold_invalid: data_preis_unvollstaendig", "en");
    expect(de).toContain("data-wenn=\"karte_ab\"");
    expect(en).toContain("data-wenn=\"karte_ab\"");
  });
});
