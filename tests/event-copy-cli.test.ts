// Contract event-copy v1 § 5.2 in the CLI: COPY_KEY_NOT_SHOWN with the keys in German and English, in
// the terminal text and in --json (field keys); copy_event_not_carrier with event_id; copy_value_invalid
// with keys; the notices of sichtbarkeit after set in the CLI's language (Exit 0, never an error).
import { describe, expect, test } from "bun:test";

import { formatCallText } from "../src/commands/action-output.ts";
import { formatCliError, toPublicError } from "../src/errors.ts";
import { ConnectorClientError } from "../src/mcp/client.ts";

const root = "b4b4b4b4-4444-4444-8444-444444444444";
function answer(data: Record<string, unknown>): ConnectorClientError {
  return new ConnectorClientError("Fehler …", { request_id: "81818181-8181-4818-8818-818181818181", ...data });
}

describe("COPY_KEY_NOT_SHOWN in the CLI", () => {
  test("German and English name the keys; --json carries them; the next command lists the keys", () => {
    const de = toPublicError(answer({ error: "validation_failed", code: "COPY_KEY_NOT_SHOWN", keys: ["foo.bar", "hero.cta"] }), { lang: "de" });
    expect(de).toMatchObject({ code: "COPY_KEY_NOT_SHOWN", message: "Text wird nicht angezeigt: foo.bar, hero.cta. Es wurde nichts geändert.", keys: ["foo.bar", "hero.cta"] });
    expect(de.next_command).toBe(`comvenio action call cai.event.23.copy_set_reset --input '{"operation":"keys"}'`);
    expect(formatCliError(de)).toStartWith("Fehler COPY_KEY_NOT_SHOWN: Text wird nicht angezeigt: foo.bar, hero.cta.");
    const en = toPublicError(answer({ error: "validation_failed", code: "COPY_KEY_NOT_SHOWN", keys: ["foo.bar"] }), { lang: "en" });
    expect(en.message).toBe("Text is not shown: foo.bar. Nothing was changed.");
  });
  test("control keys: page layout only in the planner", () => {
    const de = toPublicError(answer({ error: "validation_failed", code: "COPY_KEY_NOT_SHOWN", keys: ["_section_order_LIVE"], detail: "copy_key_steuerung" }), { lang: "de" });
    expect(de.cause).toStartWith("Seitenaufbau nur im Planer");
  });
  test("free text never passes as a key", () => {
    const shown = toPublicError(answer({ error: "validation_failed", code: "COPY_KEY_NOT_SHOWN", keys: ["Verein B, Max Mustermann", "foo.bar"] }), { lang: "de" });
    expect(JSON.stringify(shown)).not.toContain("Max Mustermann");
    expect(shown.keys).toEqual(["foo.bar"]);
  });
});

describe("copy_event_not_carrier and copy_value_invalid in the CLI", () => {
  test("the festival root in the sentence and in --json", () => {
    const de = toPublicError(answer({ error: "validation_failed", code: "VALIDATION_FAILED", detail: "copy_event_not_carrier", event_id: root }), { lang: "de" });
    expect(de.message).toContain(`Texte gehören an die Festwurzel ${root}; dort setzen.`);
    expect(de.event_id).toBe(root);
    const en = toPublicError(answer({ error: "validation_failed", code: "VALIDATION_FAILED", detail: "copy_event_not_carrier", event_id: root }), { lang: "en" });
    expect(en.message).toContain(root);
  });
  test("zu_lang names the limit; the keys in --json and in the detail line", () => {
    const de = toPublicError(answer({ error: "validation_failed", code: "VALIDATION_FAILED", detail: "copy_value_invalid: zu_lang", keys: ["hero.subtitle"] }), { lang: "de" });
    expect(de.message).toContain("höchstens 200 Zeichen");
    expect(de.keys).toEqual(["hero.subtitle"]);
    expect(formatCliError(de)).toContain("hero.subtitle");
  });
});

describe("the notices after set (Exit 0)", () => {
  const result = {
    action_id: "cai.event.23.copy_set_reset", operation: "set", status: "completed",
    result: {
      ok: true,
      sichtbarkeit: [
        { schluessel: "hero.tagline.PRE_EVENT", sichtbar: false, wo: [], hinweis: "nur_copy_slot" },
        { schluessel: "hero.subtitle", sichtbar: true, wo: ["standardseite.kopf"] },
      ],
    },
  };
  test("German and English, after the JSON", () => {
    const de = formatCallText(result, undefined, "de");
    expect(de).toContain("Warnung: Gespeichert, aber auf dieser Seite derzeit nicht sichtbar: hero.tagline.PRE_EVENT (nur ein Copy-Slot im Gerüst kann ihn zeigen).");
    expect(de).toContain("Passende Stelle für hero.subtitle: standardseite.kopf");
    const en = formatCallText(result, undefined, "en");
    expect(en).toContain("Warning: Saved, but not visible on this page at the moment: hero.tagline.PRE_EVENT");
  });
  test("other actions are unchanged", () => {
    expect(formatCallText({ action_id: "cai.event.02.show", result: {} }, undefined, "de")).not.toContain("Warnung");
  });
});
