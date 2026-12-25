// Contract event-seite-geruest v4 stage 2 (party comvenio-cli): § 7 count rule, § 12 step 4
// ("Alte CLI") and the refusals of § 1.2 and § 7.
// - set and preview send rules_version with the stage this CLI knows (6 since event-seite-geruest v5.1); the rules_version of
//   an answer (the club-service's rule number per stored row) never goes back.
// - The CLI's own check of the slot limits follows § 7 and passes the shared boundary cases
//   (tests/fixtures/zaehlregel_faelle.json, the same file as in the event-service). The CLI does
//   not know which stage the service runs, so it refuses only what the service refuses in every
//   stage; everything else is left to the service.
// - 409 scaffold_neuere_formen, the six 413 forms and the reasons vokabular_* and data_ohne_feld
//   reach the customer with their fixed words.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

// Loaded softly, so every test names its own failure while the module does not exist yet.
const count = await import("../src/tools/event-plan/scaffold-count.ts").catch(() => null) as any;

type Args = Parameters<typeof executeK8Operation>;
type Case = { name: string; stufe: number; html: string; slots: Record<string, any>; kopf?: { html: string; slots: Record<string, any> }; fehler: string | null; zaehlung?: unknown };
const SHARED = JSON.parse(readFileSync(new URL("./fixtures/zaehlregel_faelle.json", import.meta.url), "utf8")) as { grenzen: Record<string, number>; faelle: Case[] };
const CASES = SHARED.faelle;

const ID = "cai.event.35.page_scaffold" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const row = "33333333-3333-4333-8333-333333333333";
const previewId = "55555555-5555-4555-8555-555555555555";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const EVENT = `/events/${event}`;
const SCAFFOLD = `${EVENT}/page-scaffold`;
const ownEvent = { [`GET ${EVENT}`]: { id: event, title: "Sommerfest", club_id: club } };
const HTML = '<main><h1 data-slot="titel"></h1></main>';
const SLOTS = { titel: { kind: "heading", config: { text: "Sommerfest 2027" } } };
const stored = { id: row, event_id: event, mode: "scaffold", html: HTML, css: "", slots: SLOTS, rules_version: 3, version: 4, warnings: [] };

function fakeClient(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      r.on_etag?.(`"${row}:4"`);
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[ID].input.safeParse({ club_id: club, ...raw });
async function run(raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[ID].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(ID, raw.operation as string, input, context, client);
  return { result: result as any, requests };
}
const many = (n: number, prefix = "s") => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${prefix}${i + 1}`, { kind: "heading", config: { text: "x" } }]));
const elements = (n: number, prefix = "s") => Array.from({ length: n }, (_, i) => `<p data-slot="${prefix}${i + 1}"></p>`).join("");

describe("rules_version (v4 § 12 \"Alte CLI\")", () => {
  test("set sends the stage this CLI knows", async () => {
    const { requests } = await run(
      { operation: "set", event_id: event, mode: "scaffold", html: HTML, slots: SLOTS, expected_etag: `${row}:4` },
      { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored },
    );
    expect(requests.at(-1).body).toEqual({ mode: "scaffold", html: HTML, css: "", slots: SLOTS, rules_version: 6 });
  });
  test("preview sends it too", async () => {
    const { requests } = await run(
      { operation: "preview", event_id: event, html: HTML, slots: SLOTS },
      { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: { preview_id: previewId, expires_at: null, url: null } },
    );
    expect(requests.at(-1).body).toMatchObject({ html: HTML, rules_version: 6 });
  });
  test("the constant is the writer stage, an integer the service takes (0 to 10 since publication v2)", () => {
    // Writer stage 7 since event-seite-geruest v5.4 (v4 stage 4), 8 since v5.6 (event.powered), 9 since
    // event-copy v1 § 1.4 (event.copy), 10 since publication v2 § 11.1 (rahmen); without formen_stand the body
    // carries 6 (v5.4 § 4.1).
    expect(count?.SCAFFOLD_WRITER_STAGE).toBe(10);
    expect(count?.DEFAULT_WRITER_STAGE).toBe(6);
  });
  test("the rules_version of an answer never goes back: the input refuses it, the body keeps the CLI's own stage", async () => {
    const shown = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: { ...stored, rules_version: 5 } });
    expect(shown.result.scaffold.rules_version).toBe(5);
    const base = { operation: "set", event_id: event, mode: "scaffold", html: HTML, slots: SLOTS, expected_etag: `${row}:4` };
    expect(parse({ ...base, rules_version: 5 }).success).toBe(false);
    expect(parse({ operation: "preview", event_id: event, html: HTML, rules_version: 0 }).success).toBe(false);
    // show's slots taken back unchanged still send the CLI's own stage.
    const again = await run({ ...base, slots: shown.result.scaffold.slots }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect(again.requests.at(-1).body.rules_version).toBe(6);
  });
  test("mode, delete and preview_revoke send no rules_version (their bodies do not take it)", async () => {
    const mode = await run({ operation: "mode", event_id: event, mode: "studio", expected_etag: `${row}:4` }, { ...ownEvent, [`PATCH ${SCAFFOLD}/mode`]: stored });
    expect(mode.requests.at(-1).body).toEqual({ mode: "studio" });
  });
});

describe("count rule (v4 § 7): the shared boundary cases", () => {
  test("the shared file covers every limit, at it and one above", () => {
    expect(SHARED.grenzen).toEqual({ kopf: 20, haupt: 60, ansicht: 20, dialog: 10, vorlage: 20, summe: 200, alt_gesamt: 60 });
    const names = CASES.map((c) => c.name);
    for (const part of ["haupt: 60", "haupt: 61", "ansicht: 20", "ansicht: 21", "dialog: 10", "dialog: 11",
      "vorlage bereich: 20", "vorlage bereich: 21", "summe: 200", "summe: 201", "kopf: 20", "kopf: 21"]) {
      expect(names.some((n) => n.startsWith(part)), part).toBe(true);
    }
  });
  for (const c of CASES.filter((item) => item.zaehlung !== undefined)) {
    test(`count: ${c.name}`, () => {
      const counted = count.countSlots(c.html, c.slots);
      expect({
        haupt: counted.main.length,
        teile: counted.parts.map((p: any) => ({ art: p.kind, name: p.name, slots: p.keys.length })),
        summe: counted.total,
      }).toEqual(c.zaehlung as never);
    });
  }
  for (const c of CASES) {
    test(`the service's answer at stage ${c.stufe}: ${c.name}`, () => {
      expect(count.serviceSlotAnswer({ html: c.html, slots: c.slots, header: c.kopf ?? null }, c.stufe)).toBe(c.fehler);
    });
  }
});

describe("the CLI's own check is never stricter than the service", () => {
  const check = (c: Pick<Case, "html" | "slots" | "kopf">) => count.slotPrecheck({ html: c.html, slots: c.slots, header: c.kopf ?? null });
  for (const c of CASES) {
    test(`refuses only what the service refuses in every stage: ${c.name}`, () => {
      const answers = [0, 1, 2, 3, 4, 5].map((stage) => count.serviceSlotAnswer({ html: c.html, slots: c.slots, header: c.kopf ?? null }, stage));
      const refused = check(c);
      expect(refused !== null).toBe(answers.every((answer: string | null) => answer !== null));
      // Never stricter than the shared file at its stage.
      if (refused !== null) expect(c.fehler).not.toBeNull();
    });
  }
  test("written out: 61 in the main skeleton is refused; a 21st slot in a view is left to the service", () => {
    const byName = (prefix: string) => CASES.find((c) => c.name.startsWith(prefix))!;
    expect(check(byName("haupt: 61"))?.word).toBe("slots_haupt");
    expect(check(byName("alt: 61 Slots"))?.word).toBe("slots_haupt");
    // 30 + 31 in a view: refused by the old rule (61 in all) and by § 7 (view 31).
    expect(check(byName("alt: Ansicht zählt ohne Schalter mit"))?.word).toBe("slots_ansicht");
    // 80 slots, 60 + a view of 20: valid with § 7, the CLI must not refuse it.
    expect(check(byName("haupt: vor und nach einer Ansicht, 30 + 30"))).toBeNull();
    expect(check(byName("summe: 200"))).toBeNull();
    // 31 slots, a view of 21: refused only from stage 2 on, the CLI leaves it to the service.
    expect(check(byName("ansicht: 21"))).toBeNull();
    expect(check(byName("dialog: 11"))).toBeNull();
    expect(check(byName("summe: 201"))?.word).toBe("slots_summe");
    expect(check(byName("kopf: 21, eins darüber"))?.word).toBe("slots_kopf");
  });
});

describe("input schema of set and preview follows the check", () => {
  for (const c of CASES.filter((item) => item.kopf === undefined)) {
    test(`set and preview: ${c.name}`, () => {
      // One shared case names a slot "ohne_element": the service counts it, the design check
      // refuses the name afterwards (slot_name), and so does the CLI's name rule before the call.
      const names = Object.keys(c.slots).every((name) => /^[a-z0-9][a-z0-9-]{0,62}$/u.test(name));
      const allowed = names && count.slotPrecheck({ html: c.html, slots: c.slots, header: null }) === null;
      expect(parse({ operation: "set", event_id: event, mode: "scaffold", create: true, html: c.html, slots: c.slots }).success).toBe(allowed);
      const list = Object.entries(c.slots).map(([name, slot]) => ({ name, ...slot }));
      expect(parse({ operation: "preview", event_id: event, html: c.html, slots: list }).success).toBe(allowed);
    });
  }
  test("a view of 20 next to 60 in the main skeleton passes (80 slots)", () => {
    const html = `<main>${elements(60)}</main><section data-cv-ansicht="programm"><h2 data-slot="v1"></h2>${elements(19, "w")}</section>`;
    const slots = { ...many(60), v1: { kind: "heading", config: { text: "Programm" } }, ...many(19, "w") };
    expect(parse({ operation: "preview", event_id: event, html, slots }).success).toBe(true);
  });
  test("61 in the main skeleton is refused before the call, naming the part", () => {
    const result = parse({ operation: "preview", event_id: event, html: `<main>${elements(61)}</main>`, slots: many(61) });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain("Hauptgerüst");
  });
  test("more than 200 slots are refused in every stage", () => {
    const html = `<main>${elements(60)}</main>` + Array.from({ length: 8 }, (_, v) => `<section data-cv-ansicht="v${v}">${elements(20, `v${v}-`)}</section>`).join("");
    const slots = { ...many(60), ...Object.assign({}, ...Array.from({ length: 8 }, (_, v) => many(20, `v${v}-`))) };
    expect(Object.keys(slots)).toHaveLength(220);
    expect(parse({ operation: "preview", event_id: event, html, slots }).success).toBe(false);
  });
});

const rc = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
  subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});
async function upstream(status: number, detail: string) {
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, { fetch: async () => new Response(JSON.stringify({ detail }), { status }) });
  try {
    await client.request({ method: "PUT", service: "event", path: SCAFFOLD, context: rc(), body: {} });
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}
const shown = (code: "VALIDATION_FAILED" | "CONFLICT", detail: string) =>
  publicToolError(rc(), "https://mcp.comvenio.app", createConnectorError({ code, message: "x", detail, request_id: "r", retryable: false }), "write", ID);
const shownDetail = (code: "VALIDATION_FAILED" | "CONFLICT", detail: string) => (shown(code, detail).structuredContent as { detail?: string }).detail;
const shownText = (code: "VALIDATION_FAILED" | "CONFLICT", detail: string) => (shown(code, detail).content[0] as { text: string }).text;

describe("refusals of stage 2 reach the customer", () => {
  test("409 scaffold_neuere_formen: a conflict with its fixed sentence in both languages", async () => {
    const error = await upstream(409, "scaffold_neuere_formen");
    expect(error.code).toBe("CONFLICT");
    expect(shownDetail("CONFLICT", "scaffold_neuere_formen")).toBe("scaffold_neuere_formen");
    expect(publicReasonSentence("CONFLICT", "scaffold_neuere_formen", "de")).toContain("neueren");
    expect(publicReasonSentence("CONFLICT", "scaffold_neuere_formen", "en")).toContain("newer");
    expect(shownText("CONFLICT", "scaffold_neuere_formen")).toContain("neueren");
  });
  test("409 scaffold_neuere_formen: the sentence names formen_stand before an update of the CLI", () => {
    // The usual cause is a call without formen_stand, not an old CLI (finding B-2026-12-22-17-22).
    for (const language of ["de", "en"] as const) {
      const sentence = publicReasonSentence("CONFLICT", "scaffold_neuere_formen", language) ?? "";
      const update = sentence.search(/aktualisiere|update/i);
      expect(sentence).toContain("formen_stand");
      expect(sentence).toContain("formen_stand_noetig");
      expect(update).toBeGreaterThan(sentence.indexOf("formen_stand"));
    }
  });
  const PARTS = ["slots_haupt", "slots_ansicht", "slots_dialog", "slots_vorlage", "slots_summe", "slots_kopf"];
  for (const part of PARTS) {
    test(`413 scaffold_too_large: ${part} names the part`, async () => {
      const detail = `scaffold_too_large: ${part}`;
      const error = await upstream(413, detail);
      expect(error.code).toBe("VALIDATION_FAILED");
      expect(shownDetail("VALIDATION_FAILED", detail)).toBe(detail);
      expect(publicReasonSentence("VALIDATION_FAILED", detail, "de")).toBeTruthy();
      expect(publicReasonSentence("VALIDATION_FAILED", detail, "en")).toBeTruthy();
    });
  }
  test("the bare 413 stays as before; an unknown part is cut to the code", () => {
    expect(shownDetail("VALIDATION_FAILED", "scaffold_too_large")).toBe("scaffold_too_large");
    expect(shownDetail("VALIDATION_FAILED", "scaffold_too_large: slots_Max")).toBe("scaffold_too_large");
    expect(shownDetail("VALIDATION_FAILED", "scaffold_too_large: 61 slots")).toBe("scaffold_too_large");
  });
  // club-service geruest_v4_vokabular._RANG plus vokabular_veraendert, written out.
  const VOCABULARY = ["vokabular_attribut", "vokabular_element", "vokabular_name", "vokabular_wert", "vokabular_datenanker",
    "vokabular_kombination", "vokabular_kontext", "vokabular_dialog_inhalt", "vokabular_doppelt", "vokabular_anzahl",
    "vokabular_ziel", "vokabular_veraendert"];
  test("scaffold_invalid: vokabular_<regel> and data_ohne_feld pass, also behind a phase", () => {
    for (const reason of [...VOCABULARY, "data_ohne_feld"]) {
      expect(shownDetail("VALIDATION_FAILED", `scaffold_invalid: ${reason}`), reason).toBe(`scaffold_invalid: ${reason}`);
      expect(shownDetail("VALIDATION_FAILED", `scaffold_invalid: ${reason}; phase: LIVE`), reason).toBe(`scaffold_invalid: ${reason}; phase: LIVE`);
    }
    expect(shownDetail("VALIDATION_FAILED", "scaffold_invalid: vokabular_programm")).toBe("scaffold_invalid");
    expect(shownDetail("VALIDATION_FAILED", "scaffold_invalid: vokabular_ziel programm")).toBe("scaffold_invalid");
  });
});
