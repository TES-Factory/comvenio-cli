import { describe, expect, test } from "bun:test";

import { createConnectorError, isConnectorError, type JsonValue } from "@comvenio/connector-contracts";

import { K7ConfirmationCoordinator } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import { redactClubSettings } from "../src/tools/identity-club-member-team-role/privacy.ts";

// Contract homepage-geruest-modus v2.3 § 4: remove a club font family over OAuth.
const clubId = "11111111-1111-4111-8111-111111111111";
const fontId = "22222222-2222-4222-8222-222222222222";
const cutId = "33333333-3333-4333-8333-333333333333";
const userId = "44444444-4444-4444-8444-444444444444";
const eventId = "55555555-5555-4555-8555-555555555555";
const otherFont = "66666666-6666-4666-8666-666666666666";
const etag = "\"f-7-abc\"";
const id = "cai.club.40.font_remove" as const;

type Call = { method: string; service: string; path: string; if_match?: string; on_error_detail?: (status: number, detail: JsonValue) => void };
const context = { club_id: clubId, subject_id: userId, request_id: "a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0" };

/** A refusal as the client throws it, after handing the coded detail to `on_error_detail`. */
function refuse(call: Call, status: number, detail: JsonValue | null, code: Parameters<typeof createConnectorError>[0]["code"], message = "abgelehnt"): never {
  if (detail !== null) call.on_error_detail?.(status, detail);
  throw createConnectorError({ code, message, request_id: context.request_id, retryable: false });
}

async function tools() {
  return import("../src/tools/identity-club-member-team-role/handlers.ts");
}

async function prepare(answer: (call: Call) => unknown) {
  const { K7_CONFIRMATION_PREPARERS } = await tools();
  const calls: Call[] = [];
  const client = { request: async (call: Call) => { calls.push(call); return answer(call); } };
  const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, font_id: fontId }) as JsonValue;
  const prepared = await K7_CONFIRMATION_PREPARERS[id]!(input, context as never, client as never);
  return { calls, prepared };
}

async function confirm(bound: Record<string, JsonValue> | undefined, answer: (call: Call) => unknown) {
  const { K7_ACTION_HANDLERS } = await tools();
  const calls: Call[] = [];
  const client = { request: async (call: Call) => { calls.push(call); return answer(call); } };
  const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, font_id: fontId }) as JsonValue;
  const raw = await K7_ACTION_HANDLERS[id]!(input, context as never, client as never, bound);
  return { calls, result: K7_ACTION_SCHEMAS[id].output.parse(raw) as Record<string, unknown> };
}

async function failure(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await promise;
  } catch (error) {
    return isConnectorError(error) ? { code: error.code, message: error.message } : { code: "other", message: String(error) };
  }
  return { code: "not refused", message: "" };
}

const usage = (over: Record<string, unknown> = {}) => ({
  font_id: fontId, family: "Jaga Serif", file_ids: [fontId, cutId], etag,
  rollen: [], geruest: [], themen: [], entfernbar: true, ...over,
});

describe("cai.club.40.font_remove (homepage-geruest-modus v2.3 § 4.1)", () => {
  test("critical write on the usage and remove routes with manage_club_settings", () => {
    const definition = K7_ACTION_DEFINITIONS[id];
    expect(definition.domain).toBe("club");
    expect(definition.risk_class).toBe("critical_write");
    expect(definition.confirmation).toBe("required");
    expect(definition.required_scopes).toEqual(["club.read", "admin.write"]);
    expect(definition.permission_policy.all_of).toEqual(["manage_club_settings"]);
    expect(definition.backend_routes.map((r) => [r.method, r.service, r.normalized_path_template])).toEqual([
      ["GET", "club", "/clubs/{club_id}/settings/fonts/{font_id}/usage"],
      ["DELETE", "club", "/clubs/{club_id}/settings/fonts/{font_id}"],
      ["GET", "club", "/clubs/{club_id}/settings"],
      ["GET", "event", "/events/{event_id}"],
    ]);
  });

  test("input is strict: club and font id only, no ETag from the caller", () => {
    const input = K7_ACTION_SCHEMAS[id].input;
    expect(() => input.parse({ club_id: clubId, font_id: fontId, if_match: etag })).toThrow();
    expect(() => input.parse({ club_id: clubId, font_id: "Jaga Serif" })).toThrow();
    expect(() => input.parse({ club_id: clubId })).toThrow();
  });

  test("preview of an unused family: the sentence of § 4.1 and the ETag bound", async () => {
    const { calls, prepared } = await prepare(() => usage());
    expect(calls.map((c) => [c.method, c.service, c.path])).toEqual([["GET", "club", `/clubs/${clubId}/settings/fonts/${fontId}/usage`]]);
    expect(prepared.bound).toEqual({ etag, family: "Jaga Serif", file_ids: [fontId, cutId] });
    expect(prepared.safe_summary).toBe(
      "Die Vereinsschrift „Jaga Serif“ (2 Dateien) wird aus den Vereinsschriften entfernt. "
      + "Keine Schriftrolle, keine Veranstaltungsseite und kein Thema nutzt sie. "
      + "Die Schriftdateien bleiben gespeichert, bleiben öffentlich abrufbar und stehen mit ihren Kennungen in der Dateiliste des Vereins, "
      + "die jeder ohne Anmeldung einsehen kann. Die Familie kann mit den vorhandenen Datei-IDs wieder eingetragen oder neu hochgeladen werden.",
    );
  });

  test("a used family gets no preview: CONFLICT naming role, event page with title and phase, theme", async () => {
    const out = await failure(prepare((call) => {
      if (call.service === "event") return { id: eventId, title: "Gründungsfest" };
      return usage({
        entfernbar: false, rollen: ["heading"],
        geruest: [{ event_id: eventId, phase: "LIVE", wo: "fonts.heading" }],
        themen: [{ event_id: eventId, wo: "thema.schriften.body" }],
      });
    }));
    expect(out.code).toBe("CONFLICT");
    expect(out.message).toContain("„Überschrift“");
    expect(out.message).toContain("Veranstaltungsseite von „Gründungsfest“ (während der Veranstaltung)");
    expect(out.message).toContain("Design-Thema von „Gründungsfest“");
    expect(out.message).toContain("cai.club.05.design");
    expect(out.message).not.toContain("event-service");
  });

  test("an event the sign-in cannot read is named neutrally", async () => {
    const out = await failure(prepare((call) => {
      if (call.service === "event") refuse(call, 403, null, "PERMISSION_DENIED");
      return usage({ entfernbar: false, geruest: [{ event_id: eventId, phase: null, wo: "fonts.body" }] });
    }));
    expect(out.message).toContain("Veranstaltungsseite von eine Veranstaltung des Vereins");
  });

  test("preview refusals by code (§ 4.1 table)", async () => {
    const cases: Array<[number, JsonValue | null, Parameters<typeof createConnectorError>[0]["code"], string, string]> = [
      [404, { code: "font_not_found" }, "NOT_FOUND", "NOT_FOUND", "gibt es nicht"],
      [404, null, "NOT_FOUND", "UPSTREAM_UNAVAILABLE", "noch nicht verfügbar"],
      [405, null, "VALIDATION_FAILED", "UPSTREAM_UNAVAILABLE", "noch nicht verfügbar"],
      [422, { code: "font_cut_not_removable" }, "VALIDATION_FAILED", "VALIDATION_FAILED", "Einzelne Schnitte"],
      [409, { code: "font_id_ambiguous" }, "CONFLICT", "CONFLICT", "Support"],
      [503, { code: "font_usage_unavailable" }, "UPSTREAM_UNAVAILABLE", "UPSTREAM_UNAVAILABLE", "nichts wurde entfernt"],
    ];
    for (const [status, detail, clientCode, code, text] of cases) {
      const message = status === 405 ? "Der Comvenio-Dienst hat die Anfrage abgelehnt: Method Not Allowed" : "abgelehnt";
      const out = await failure(prepare((call) => refuse(call, status, detail, clientCode, message)));
      expect([status, out.code]).toEqual([status, code]);
      expect(out.message).toContain(text);
    }
  });

  test("confirmation sends the stored ETag as If-Match and keeps the file", async () => {
    const { calls, result } = await confirm({ etag, family: "Jaga Serif", file_ids: [fontId, cutId] }, () => ({
      fonts: [{ id: otherFont, family: "Jaga Sans", format: "ttf", lizenz: "OFL 1.1" }],
      removed: { font_id: fontId, family: "Jaga Serif", file_ids: [fontId, cutId] },
      file_kept: true,
    }));
    expect(calls.map((c) => [c.method, c.path, c.if_match])).toEqual([["DELETE", `/clubs/${clubId}/settings/fonts/${fontId}`, etag]]);
    expect(result.file_kept).toBe(true);
    expect((result.removed as Record<string, unknown>).file_ids).toEqual([fontId, cutId]);
  });

  test("no confirmation record, no DELETE", async () => {
    let sent = 0;
    const out = await failure(confirm(undefined, () => { sent++; return {}; }));
    expect(out.code).toBe("CONFIRMATION_MISMATCH");
    expect(sent).toBe(0);
  });

  test("confirmation refusals: changed font, used meanwhile and restored, unavailable", async () => {
    const bound = { etag, family: "Jaga Serif", file_ids: [fontId] };
    let out = await failure(confirm(bound, (call) => refuse(call, 412, { code: "font_changed" }, "CONFLICT")));
    expect(out).toEqual({ code: "CONFLICT", message: "Die Schrift wurde inzwischen geändert; Vorschau neu erzeugen." });
    out = await failure(confirm(bound, (call) => (call.service === "event" ? { title: "Maibaum" }
      : refuse(call, 409, { code: "font_in_use", zurueckgesetzt: true, rollen: [], geruest: [{ event_id: eventId, phase: "PRE_EVENT" }], themen: [] }, "CONFLICT"))));
    expect(out.code).toBe("CONFLICT");
    expect(out.message).toStartWith("Die Schrift wurde gerade verwendet und bleibt eingetragen.");
    expect(out.message).toContain("„Maibaum“ (vor der Veranstaltung)");
    out = await failure(confirm(bound, (call) => refuse(call, 503, { code: "font_usage_unavailable", zurueckgesetzt: true }, "UPSTREAM_UNAVAILABLE")));
    expect(out.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(out.message).toContain("bleibt eingetragen");
  });

  test("answer lost after the DELETE: the register decides what is reported", async () => {
    const bound = { etag, family: "Jaga Serif", file_ids: [fontId] };
    const lost = (fonts: unknown[]) => (call: Call) => {
      if (call.method === "DELETE") refuse(call, 0, null, "UPSTREAM_TIMEOUT");
      return { club_id: clubId, design_settings: { fonts } };
    };
    const gone = await confirm(bound, lost([{ id: otherFont, family: "Jaga Sans", format: "ttf", lizenz: "OFL 1.1" }]));
    expect(gone.calls.map((c) => c.method)).toEqual(["DELETE", "GET"]);
    expect(gone.result.removed).toEqual({ font_id: fontId, family: "Jaga Serif", file_ids: [fontId] });
    const still = await failure(confirm(bound, lost([{ id: fontId.toUpperCase(), family: "Jaga Serif", format: "ttf", lizenz: "OFL 1.1" }])));
    expect(still.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(still.message).toContain("weiterhin eingetragen");
  });

  test("the confirmation record carries the ETag; the caller never sees or sends it", async () => {
    const coordinator = new K7ConfirmationCoordinator(new InMemoryDomainStateStore());
    const payload = { club_id: clubId, font_id: fontId };
    const seen: Array<Record<string, JsonValue> | undefined> = [];
    const base = {
      action_id: id, operation: "font-remove", payload, context: context as never,
      execute: async (bound?: Record<string, JsonValue>) => { seen.push(bound); return { done: true }; },
      prepare: async () => ({ safe_summary: "Satz", bound: { etag } }),
    };
    const preview = await coordinator.confirmOrPreview({ ...base, confirmation: null }) as Record<string, any>;
    expect(preview.status).toBe("confirmation_required");
    expect(preview.result.preview.safe_summary).toBe("Satz");
    expect(JSON.stringify(preview)).not.toContain("f-7-abc");
    const { preview_id, confirmation_token } = preview.result.preview;
    await coordinator.confirmOrPreview({ ...base, confirmation: { preview_id, confirmation_token } as never });
    expect(seen).toEqual([{ etag }]);
  });
});

describe("lossless register (homepage-geruest-modus v2.3 § 4.2)", () => {
  test("every family with its cuts reaches the caller and round-trips through 05", () => {
    const fonts = [1, 2, 3].map((n) => ({
      id: `0000000${n}-0000-4000-8000-000000000000`, family: `Familie ${n}`, format: "woff2", lizenz: "OFL 1.1",
    }));
    const withCuts = {
      ...fonts[0]!, dateien: [
        { id: fonts[0]!.id, format: "woff2", weight: 400, style: "normal", size_bytes: 10 },
        { id: cutId, format: "woff2", weight: 700, weight_max: 900, style: "italic", size_bytes: 12, secret: "x" },
      ],
    };
    const read = redactClubSettings({ club_id: clubId, design_settings: { fonts: [withCuts, fonts[1], fonts[2]] } }) as Record<string, any>;
    const out = read.design_settings.fonts as Array<Record<string, unknown>>;
    expect(out).toHaveLength(3);
    expect((out[0]!.dateien as unknown[])[1]).toEqual({ id: cutId, format: "woff2", weight: 700, weight_max: 900, style: "italic", size_bytes: 12 });
    expect(K7_ACTION_SCHEMAS["cai.club.03.settings"].output.parse(read)).toBeTruthy();
    expect(() => K7_ACTION_SCHEMAS["cai.club.05.design"].input.parse({ club_id: clubId, design_settings: { fonts: out } })).not.toThrow();
  });
});

describe("no hidden removal through 04/05 (homepage-geruest-modus v2.3 § 4.4)", () => {
  test("409 font_remove_required becomes CONFLICT with the way to remove a font", async () => {
    const { K7_ACTION_HANDLERS } = await tools();
    const client = { request: async (call: Call) => refuse(call, 409, { code: "font_remove_required", missing: [fontId], text: "x" }, "CONFLICT") };
    for (const [action, raw] of [
      ["cai.club.05.design", { club_id: clubId, design_settings: { fonts: [] } }],
      ["cai.club.04.settings_update", { club_id: clubId, settings: { design_settings: { fonts: [] } } }],
    ] as const) {
      const input = K7_ACTION_SCHEMAS[action].input.parse(raw) as JsonValue;
      const out = await failure(K7_ACTION_HANDLERS[action]!(input, context as never, client as never));
      expect(out.code).toBe("CONFLICT");
      expect(out.message).toContain("cai.club.40.font_remove");
      expect(out.message).toContain(fontId);
    }
  });
});

describe("the reason reaches the customer in reviewed forms (homepage-geruest-modus v2.3 § 4.1)", () => {
  async function published(error: unknown, actionId: string) {
    const { publicToolError } = await import("../src/public-tool-error.ts");
    const answer = publicToolError({ request_id: "req", scopes: ["admin.write"] } as never, "https://example.invalid", error, "write", actionId);
    return {
      text: (answer.content[0] as { text: string }).text,
      detail: (answer.structuredContent as Record<string, unknown>).detail,
    };
  }
  async function refusal(promise: Promise<unknown>): Promise<unknown> {
    try {
      await promise;
    } catch (error) {
      return error;
    }
    throw new Error("not refused");
  }
  const inUse = (over: Record<string, unknown>) => usage({ entfernbar: false, ...over });

  test("a used font names role, page with title and phase, theme and the way forward", async () => {
    const error = await refusal(prepare((call) => (call.service === "event" ? { title: "Gründungsfest" }
      : inUse({ rollen: ["heading", "body"], geruest: [{ event_id: eventId, phase: "LIVE" }], themen: [{ event_id: eventId }] }))));
    const out = await published(error, id);
    const sentence = "Die Schrift wird noch verwendet: die Schriftrolle „Überschrift“, die Schriftrolle „Fließtext“, "
      + "die Veranstaltungsseite von „Gründungsfest“ (während der Veranstaltung), das Design-Thema von „Gründungsfest“. "
      + "Erst die Schriftrolle im Vereinsdesign (cai.club.05.design) bzw. die Veranstaltungsseite oder das Thema auf eine andere Schrift umstellen, dann entfernen.";
    expect(out.detail).toBe(sentence);
    expect(out.text).toContain(`Grund: ${sentence}`);
  });

  test("an unreadable event, more than ten places and the restored removal keep their form", async () => {
    const pages = Array.from({ length: 12 }, () => ({ event_id: eventId, phase: null }));
    const error = await refusal(confirm({ etag, family: "Jaga Serif", file_ids: [fontId] }, (call) => {
      if (call.service === "event") refuse(call, 403, null, "PERMISSION_DENIED");
      return refuse(call, 409, { code: "font_in_use", zurueckgesetzt: true, rollen: [], geruest: pages, themen: [] }, "CONFLICT");
    }));
    const out = await published(error, id);
    expect(out.detail).toStartWith("Die Schrift wurde gerade verwendet und bleibt eingetragen. Die Schrift wird noch verwendet: die Veranstaltungsseite von eine Veranstaltung des Vereins, ");
    expect(out.detail).toContain(", 2 weitere Stellen. Erst die Schriftrolle");
  });

  test("a title with quotes or a line break is cleaned so the form holds", async () => {
    const error = await refusal(prepare((call) => (call.service === "event" ? { title: "Fest „2026“\nund mehr" }
      : inUse({ geruest: [{ event_id: eventId, phase: "PRE_EVENT" }] }))));
    expect((await published(error, id)).detail).toContain("die Veranstaltungsseite von „Fest 2026 und mehr“ (vor der Veranstaltung)");
  });

  test("the fixed refusals of the removal pass, also from the 04/05 settings write", async () => {
    for (const [status, code, detail, text] of [
      [412, "CONFLICT", { code: "font_changed" }, "Die Schrift wurde inzwischen geändert; Vorschau neu erzeugen."],
      [422, "VALIDATION_FAILED", { code: "font_cut_not_removable" }, "Einzelne Schnitte lassen sich noch nicht entfernen."],
      [409, "CONFLICT", { code: "font_id_ambiguous" }, "Die Kennung ist im Schriftregister des Vereins nicht eindeutig; bitte den Support kontaktieren."],
    ] as const) {
      const error = await refusal(confirm({ etag, family: "x", file_ids: [fontId] }, (call) => refuse(call, status, detail, code)));
      expect((await published(error, id)).detail).toBe(text);
    }
    const { K7_ACTION_HANDLERS } = await tools();
    const client = { request: async (call: Call) => refuse(call, 409, { code: "font_remove_required", missing: [fontId] }, "CONFLICT") };
    const input = K7_ACTION_SCHEMAS["cai.club.05.design"].input.parse({ club_id: clubId, design_settings: { fonts: [] } }) as JsonValue;
    const error = await refusal(K7_ACTION_HANDLERS["cai.club.05.design"]!(input, context as never, client as never));
    expect((await published(error, "cai.club.05.design")).detail).toContain(`(${fontId})`);
  });

  test("the forms pass only for their own actions and only as written by the connector", async () => {
    const sentence = "Die Schrift wird noch verwendet: die Schriftrolle „Überschrift“. "
      + "Erst die Schriftrolle im Vereinsdesign (cai.club.05.design) bzw. die Veranstaltungsseite oder das Thema auf eine andere Schrift umstellen, dann entfernen.";
    const coded = (detail: string) => createConnectorError({ code: "CONFLICT", message: "intern", detail, request_id: "req", retryable: false });
    expect((await published(coded(sentence), id)).detail).toBe(sentence);
    expect((await published(coded(sentence), "cai.event.35.page_scaffold")).detail).toBeUndefined();
    for (const forged of [
      sentence.replace("„Überschrift“", "„Max Mustermann“"),
      sentence.replace("die Schriftrolle „Überschrift“", "die Veranstaltungsseite von „x“ mit Gästen von Verein B"),
      `${sentence} Zusatz`,
    ]) {
      expect((await published(coded(forged), id)).detail).toBeUndefined();
    }
  });
});
