// The CLI shows SAVED_RESPONSE_UNREADABLE in its language with the id of the saved object, in
// the terminal text and in --json (decision 2026-12-11). A value that is no UUID is not shown.
import { describe, expect, test } from "bun:test";

import { formatCliError, toPublicError } from "../src/errors.ts";
import { ConnectorClientError } from "../src/mcp/client.ts";

const requestId = "61616161-6161-4616-8616-616161616161";
const savedId = "62626262-6262-4626-8626-626262626262";

function answer(extra: Record<string, unknown> = {}): ConnectorClientError {
  return new ConnectorClientError("Fehler SAVED_RESPONSE_UNREADABLE: …", {
    error: "upstream_unavailable",
    code: "SAVED_RESPONSE_UNREADABLE",
    message: "Gespeichert, die Antwort des Dienstes war aber nicht lesbar.",
    request_id: requestId,
    ...extra,
  });
}

describe("SAVED_RESPONSE_UNREADABLE in the CLI", () => {
  test("German: the sentence, the id as its own line and in --json", () => {
    const rendered = toPublicError(answer({ saved_id: savedId }), { lang: "de" });
    expect(rendered).toMatchObject({
      code: "SAVED_RESPONSE_UNREADABLE",
      message: "Gespeichert, die Antwort des Dienstes war aber nicht lesbar.",
      saved_id: savedId,
      help: "fehler/saved-response-unreadable",
    });
    const text = formatCliError(rendered);
    expect(text).toStartWith("Fehler SAVED_RESPONSE_UNREADABLE: Gespeichert, die Antwort des Dienstes war aber nicht lesbar.");
    expect(text).toContain(`  Kennung: ${savedId}`);
    expect(text).not.toContain("OUTCOME_UNKNOWN");
  });

  test("English: the same in English", () => {
    const rendered = toPublicError(answer({ saved_id: savedId }), { lang: "en" });
    expect(rendered.message).toBe("Saved, but the service's answer could not be read.");
    expect(formatCliError(rendered)).toContain(`  ID: ${savedId}`);
  });

  test("without a certain id no id line; a value that is no UUID never reaches the output", () => {
    const without = toPublicError(answer(), { lang: "de" });
    expect("saved_id" in without).toBe(false);
    expect(formatCliError(without)).not.toContain("Kennung");
    const foreign = toPublicError(answer({ saved_id: "Verein B, Max Mustermann" }), { lang: "de" });
    expect("saved_id" in foreign).toBe(false);
    expect(formatCliError(foreign)).not.toContain("Max Mustermann");
  });
});
