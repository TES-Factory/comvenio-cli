// The CLI shows FIELD_NOT_SAVED with the fields in its language, in the terminal text and in
// --json (decision 2026-12-11, homepage-datenanker v1.5.3). Only field names pass, never free text.
import { describe, expect, test } from "bun:test";

import { formatCliError, toPublicError } from "../src/errors.ts";
import { ConnectorClientError } from "../src/mcp/client.ts";

function answer(fields: unknown, savedId?: string): ConnectorClientError {
  return new ConnectorClientError("Fehler FIELD_NOT_SAVED: …", {
    error: "conflict",
    code: "FIELD_NOT_SAVED",
    request_id: "81818181-8181-4818-8818-818181818181",
    fields,
    ...(savedId ? { saved_id: savedId } : {}),
  } as Record<string, unknown>);
}

describe("FIELD_NOT_SAVED in the CLI", () => {
  test("German and English name the fields; --json carries them", () => {
    const de = toPublicError(answer(["public_stand_date", "place_text"]), { lang: "de" });
    expect(de).toMatchObject({ code: "FIELD_NOT_SAVED", message: "Feld nicht übernommen: public_stand_date, place_text.", fields: ["public_stand_date", "place_text"] });
    expect(formatCliError(de)).toStartWith("Fehler FIELD_NOT_SAVED: Feld nicht übernommen: public_stand_date, place_text.");
    const en = toPublicError(answer(["is_public"]), { lang: "en" });
    expect(en.message).toBe("Field not taken over: is_public.");
  });

  test("after a create the id of the entry is shown, in German and English", () => {
    const id = "82828282-8282-4828-8828-828282828282";
    const de = toPublicError(answer(["is_public"], id), { lang: "de" });
    expect(de).toMatchObject({ saved_id: id, fields: ["is_public"] });
    expect(formatCliError(de)).toContain(`  Angelegt, Kennung: ${id}`);
    expect(formatCliError(toPublicError(answer(["is_public"], id), { lang: "en" }))).toContain(`  Created, ID: ${id}`);
  });

  test("free text never reaches the output; without fields the catalog sentence stays", () => {
    const foreign = toPublicError(answer(["Verein B, Max Mustermann"]), { lang: "de" });
    expect(JSON.stringify(foreign)).not.toContain("Max Mustermann");
    expect(foreign.message).toBe("Feld nicht übernommen.");
    expect("fields" in foreign).toBe(false);
  });
});
