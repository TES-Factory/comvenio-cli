// Contract event-copy v1 (Entwurf 4, accepted by Tom 2026-12-11, DEV only), party comvenio-cli:
// the copy of the directory (§ 1.1, SHA-256), the check before sending (§ 2.1 Nr. 1-2, § 5.2), the
// public code COPY_KEY_NOT_SHOWN and the sentences of copy_event_not_carrier / copy_value_invalid.
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  EVENT_COPY_ENTRIES,
  EVENT_COPY_KEYS_SHA256,
  EVENT_COPY_VERSION,
  PUBLIC_ERROR_CATALOG,
  checkEventCopyValues,
  eventCopyForm,
  eventCopyVisibilityNotice,
  parseEventCopyServiceRefusal,
  publicReasonSentence,
  renderPublicError,
} from "@comvenio/connector-contracts";

const here = dirname(fileURLToPath(import.meta.url));
const COPY = resolve(here, "../src/event-copy-keys.json");

describe("§ 1.1: the copy of the directory", () => {
  test("SHA-256 equals the value the event-service names", () => {
    const sha = createHash("sha256").update(readFileSync(COPY)).digest("hex");
    expect(sha).toBe("247ae13cc421c5ea62a09098b745883baf964a9d01b9c2132f6ec6af606504bc");
    expect(EVENT_COPY_KEYS_SHA256).toBe(sha);
  });
  test("fassung event-copy/v1 with 344 entries, every field of § 1.2", () => {
    expect(EVENT_COPY_VERSION).toBe("event-copy/v1");
    expect(EVENT_COPY_ENTRIES).toHaveLength(344);
    const fields = ["schluessel", "phasen", "herkunft", "standard_leser", "standard_orte", "standard_phasen", "copy_slot", "ebenen", "laenge", "art", "leer_erlaubt", "ohne_text", "platzhalter", "bedingung", "vorgabe", "pruefart", "sprache"];
    for (const entry of EVENT_COPY_ENTRIES) for (const field of fields) expect(entry, `${entry.schluessel}.${field}`).toHaveProperty(field);
  });
  test("stored forms: frei K and all three phases, fest and ohne only K", () => {
    expect(eventCopyForm("hero.tagline")?.phase).toBeNull();
    expect(eventCopyForm("hero.tagline.PRE_EVENT")?.phase).toBe("PRE_EVENT");
    expect(eventCopyForm("banner.LIVE")?.entry.phasen).toBe("fest");
    expect(eventCopyForm("banner.LIVE.LIVE")).toBeNull();
    expect(eventCopyForm("sponsoren.unterstuetzt.LIVE")).toBeNull();
    expect(eventCopyForm("hero.cta")).toBeNull();
    expect(eventCopyForm("anmeldung.button_register")).toBeNull();
  });
});

describe("§ 2.1 Nr. 1-2, § 5.2: the check before sending", () => {
  test("a showable form and a copy-slot-only form pass", () => {
    expect(checkEventCopyValues({ "hero.subtitle": "Wir feiern", "hero.tagline.PRE_EVENT": "Wir freuen uns auf dich." })).toBeNull();
  });
  test("unknown, protected and double names are refused with every key, in the order of the body", () => {
    expect(checkEventCopyValues({ "foo.bar": "x", "hero.subtitle": "", "hero.tagline.PRE_EVENT.extra": "y", "hero.cta": "z", "anmeldung.button_register": "w" }))
      .toEqual({ kind: "key", keys: ["foo.bar", "hero.tagline.PRE_EVENT.extra", "hero.cta", "anmeldung.button_register"], control: null });
  });
  test("control keys are not offered: page layout only in the planner", () => {
    expect(checkEventCopyValues({ _section_order_LIVE: "a,b" })).toEqual({ kind: "key", keys: ["_section_order_LIVE"], control: "alle" });
    expect(checkEventCopyValues({ _section_hidden_ALL: "x", "foo.bar": "y" })).toEqual({ kind: "key", keys: ["_section_hidden_ALL", "foo.bar"], control: "teils" });
  });
  test("at most 10 names, a name outside the pattern is ?", () => {
    const body = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`tot.${index}`, "x"]));
    const refusal = checkEventCopyValues({ "mit leer zeichen": "x", ...body });
    expect(refusal?.keys).toHaveLength(10);
    expect(refusal?.keys[0]).toBe("?");
  });
  test("leer before zu_lang; blank counts as empty; empty only at K of leer_erlaubt", () => {
    expect(checkEventCopyValues({ "anmeldung.headline": "" })).toEqual({ kind: "value", reason: "leer", keys: ["anmeldung.headline"] });
    expect(checkEventCopyValues({ "anmeldung.headline": "  \u3000 " })).toEqual({ kind: "value", reason: "leer", keys: ["anmeldung.headline"] });
    expect(checkEventCopyValues({ "anmeldung.body": "" })).toBeNull();
    expect(checkEventCopyValues({ "anmeldung.body.LIVE": "" })).toEqual({ kind: "value", reason: "leer", keys: ["anmeldung.body.LIVE"] });
    expect(checkEventCopyValues({ "hero.subtitle": "x".repeat(201), "anmeldung.headline": "" })).toEqual({ kind: "value", reason: "leer", keys: ["anmeldung.headline"] });
    expect(checkEventCopyValues({ "hero.subtitle": "x".repeat(201) })).toEqual({ kind: "value", reason: "zu_lang", keys: ["hero.subtitle"] });
  });
  test("length in code points, as the service counts", () => {
    expect(checkEventCopyValues({ "hero.subtitle": "😀".repeat(200) })).toBeNull();
    expect(checkEventCopyValues({ "hero.subtitle": "😀".repeat(201) })?.kind).toBe("value");
  });
  test("a key refusal wins over a value refusal", () => {
    expect(checkEventCopyValues({ "anmeldung.headline": "", "foo.bar": "x" })).toEqual({ kind: "key", keys: ["foo.bar"], control: null });
  });
});

describe("the 422 detail of the services", () => {
  test("copy_key_not_shown, copy_event_not_carrier, copy_value_invalid", () => {
    expect(parseEventCopyServiceRefusal("copy_key_not_shown: foo.bar, ?")).toEqual({ kind: "key", keys: ["foo.bar", "?"] });
    expect(parseEventCopyServiceRefusal("copy_event_not_carrier: b1b1b1b1-1111-4111-8111-111111111111")).toEqual({ kind: "carrier", event_id: "b1b1b1b1-1111-4111-8111-111111111111" });
    expect(parseEventCopyServiceRefusal("copy_value_invalid: zu_lang: hero.subtitle")).toEqual({ kind: "value", reason: "zu_lang", keys: ["hero.subtitle"] });
    expect(parseEventCopyServiceRefusal("copy_event_not_carrier: Verein B")).toBeNull();
    expect(parseEventCopyServiceRefusal("something else")).toBeNull();
  });
  test("a cut detail keeps only the names it shows whole", () => {
    expect(parseEventCopyServiceRefusal("copy_key_not_shown: foo.bar, foo.ba...")).toEqual({ kind: "key", keys: ["foo.bar"] });
  });
});

describe("COPY_KEY_NOT_SHOWN (§ 5.2)", () => {
  test("catalog entry de/en, cause and next command", () => {
    const entry = PUBLIC_ERROR_CATALOG.COPY_KEY_NOT_SHOWN!;
    expect(entry.de.cause).toBe("Diesen Schlüssel kann keine Seite der Veranstaltung zeigen, weder die Standardseite noch ein Copy-Slot. Die anzeigbaren Schlüssel nennt operation keys.");
    expect(entry.next_command).toBe(`comvenio action call cai.event.23.copy_set_reset --input '{"operation":"keys"}'`);
    expect(entry.help).toBe("fehler/copy-key-not-shown");
  });
  test("the message names the keys in both languages", () => {
    expect(renderPublicError({ code: "COPY_KEY_NOT_SHOWN", lang: "de", keys: ["foo.bar", "hero.cta"] }).message)
      .toBe("Text wird nicht angezeigt: foo.bar, hero.cta. Es wurde nichts geändert.");
    expect(renderPublicError({ code: "COPY_KEY_NOT_SHOWN", lang: "en", keys: ["foo.bar"] }).message)
      .toBe("Text is not shown: foo.bar. Nothing was changed.");
  });
  test("control keys: the cause says page layout only in the planner", () => {
    const de = renderPublicError({ code: "COPY_KEY_NOT_SHOWN", lang: "de", keys: ["_section_order_LIVE"], reason: "copy_key_steuerung" });
    expect(de.cause).toStartWith("Seitenaufbau nur im Planer");
    const mixed = renderPublicError({ code: "COPY_KEY_NOT_SHOWN", lang: "de", keys: ["_section_order_LIVE", "foo.bar"], reason: "copy_key_steuerung_teils" });
    expect(mixed.cause).toContain("Diesen Schlüssel kann keine Seite");
    expect(mixed.cause).toContain("Seitenaufbau nur im Planer");
  });
});

describe("copy_event_not_carrier and copy_value_invalid (§ 5.2)", () => {
  const root = "b1b1b1b1-1111-4111-8111-111111111111";
  test("the carrier names the festival root", () => {
    expect(renderPublicError({ code: "VALIDATION_FAILED", lang: "de", reason: "copy_event_not_carrier", event_id: root }).message)
      .toContain(`Es wurde nichts geändert. Texte gehören an die Festwurzel ${root}; dort setzen.`);
    expect(renderPublicError({ code: "VALIDATION_FAILED", lang: "en", reason: "copy_event_not_carrier", event_id: root }).message).toContain(root);
  });
  test("leer, zu_lang with the limit, kein_text", () => {
    expect(publicReasonSentence("VALIDATION_FAILED", "copy_value_invalid: leer", "de"))
      .toBe("Es wurde nichts geändert. Dieser Text lässt sich nicht ausblenden; mit operation reset kehrt die Vorgabe zurück.");
    expect(renderPublicError({ code: "VALIDATION_FAILED", lang: "de", reason: "copy_value_invalid: zu_lang", keys: ["hero.subtitle"] }).message)
      .toContain("Es wurde nichts geändert. Der Text ist länger als erlaubt (höchstens 200 Zeichen).");
    expect(publicReasonSentence("VALIDATION_FAILED", "copy_value_invalid: kein_text", "de")).toBe("Es wurde nichts geändert. Der Wert muss Text sein.");
    for (const reason of ["leer", "zu_lang", "kein_text"]) {
      expect(publicReasonSentence("VALIDATION_FAILED", `copy_value_invalid: ${reason}`, "en")).toStartWith("Nothing was changed.");
    }
  });
});

describe("the notice of sichtbarkeit (§ 5.2)", () => {
  test("warning, information and matching place", () => {
    expect(eventCopyVisibilityNotice({ schluessel: "hero.tagline.PRE_EVENT", sichtbar: false, wo: [], hinweis: "nur_copy_slot" }, "de"))
      .toEqual({ art: "warnung", schluessel: "hero.tagline.PRE_EVENT", text: "Gespeichert, aber auf dieser Seite derzeit nicht sichtbar: hero.tagline.PRE_EVENT (nur ein Copy-Slot im Gerüst kann ihn zeigen)." });
    expect(eventCopyVisibilityNotice({ schluessel: "hero.tagline", sichtbar: false, wo: [], hinweis: "kein_copy_slot" }, "de")!.text)
      .toContain("die Festseite hat keinen Copy-Slot dafür; im Gerüst einen Slot event.copy mit diesem Schlüssel anlegen");
    expect(eventCopyVisibilityNotice({ schluessel: "anmeldung.headline.LIVE", sichtbar: false, wo: ["abschnitt.anmeldung"], hinweis: "andere_phase" }, "de")!.text)
      .toContain("erscheint erst in Phase LIVE");
    expect(eventCopyVisibilityNotice({ schluessel: "anmeldung.body", sichtbar: false, wo: ["abschnitt.anmeldung"], hinweis: "ausgeblendet" }, "de")!.art).toBe("auskunft");
    expect(eventCopyVisibilityNotice({ schluessel: "hero.subtitle", sichtbar: true, wo: ["standardseite.kopf"] }, "de")!.text).toContain("standardseite.kopf");
    expect(eventCopyVisibilityNotice({ schluessel: "hero.tagline", sichtbar: false, wo: [], hinweis: "nur_copy_slot" }, "en")!.text)
      .toBe("Saved, but not visible on this page at the moment: hero.tagline (only a copy slot in the skeleton can show it).");
  });
});
