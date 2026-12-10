// Contract event-seite-geruest v5 and v5.1 (party comvenio-cli): the forms of v5 in
// cai.event.35.page_scaffold and writer stage 6.
// - v5.1 § 1-§ 3: set and preview send rules_version 6 (the CLI knows the forms of v5).
// - v5 § 3, § 5, § 5.5: the slot kinds event.hier, event.tischplan and event.karten_alle with
//   the config the club-service takes (internal_design V5_BAUSTEINE: { title? }, for the table
//   plan also area_id as a UUID; any other key, also bereich_id, is slot_config there).
// - v5 § 1: the template festtag with the sources festtag and festtag_bereiche (shared register,
//   club-service app/utils/datenanker_register.json behind GERUEST_V5); program in it.
// - The refusals of v5 reach the customer with their fixed words: data_source_context,
//   data_filter_forbidden (club-service geruest_datenanker), bewegung_endzustand (club-service
//   geruest_v5_endzustand), tischplan_bereich (event-service check_tischplan_bereiche).
import { describe, expect, test } from "bun:test";

import type { RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { countSlots, SCAFFOLD_WRITER_STAGE, slotPrecheck } from "../src/tools/event-plan/scaffold-count.ts";
import { EVENT_DATA_SOURCES, K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const ID = "cai.event.35.page_scaffold" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const row = "33333333-3333-4333-8333-333333333333";
const previewId = "55555555-5555-4555-8555-555555555555";
const area = "99999999-9999-4999-8999-999999999999";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const EVENT = `/events/${event}`;
const SCAFFOLD = `${EVENT}/page-scaffold`;
const ownEvent = { [`GET ${EVENT}`]: { id: event, title: "Gründungsfest", club_id: club } };

// A skeleton with every form of v5 (v5.1 § 1): the template festtag with its sources, the
// table plan on the main page with its stored area, "Hier bist du" in the template bereich and
// "Alle Karten" in a view with its way back.
const HTML = [
  '<main><h1 data-slot="titel"></h1><div data-slot="tischplan"></div><a data-cv-zeige="karten">Alle Karten</a></main>',
  '<section data-cv-ansicht="karten" aria-label="Alle Karten"><a data-cv-zurueck>Zurück</a><div data-slot="karten"></div></section>',
  '<section data-cv-vorlage="bereich" aria-label="Bereich"><div data-slot="hier"></div><div data-slot="tischplan-bereich"></div></section>',
  '<section data-cv-vorlage="festtag" aria-label="Festtag"><div data-slot="tag"><h2 data-field="titel"></h2><a data-link="nachher">Nächster Tag</a></div>',
  '<ul data-slot="offen"><li data-repeat><a data-link="link"><span data-field="name"></span></a></li></ul>',
  '<ol data-slot="tagesprogramm"><li data-repeat><span data-field="title"></span></li></ol></section>',
].join("");
const SLOTS = {
  titel: { kind: "heading", config: { text: "Gründungsfest" } },
  tischplan: { kind: "event.tischplan", config: { area_id: area, title: "Tischplan im Festzelt" } },
  karten: { kind: "event.karten_alle", config: { title: "Alle Karten" } },
  hier: { kind: "event.hier", config: {} },
  "tischplan-bereich": { kind: "event.tischplan", config: null },
  tag: { kind: "data", config: { source: "festtag" } },
  offen: { kind: "data", config: { source: "festtag_bereiche" } },
  tagesprogramm: { kind: "data", config: { source: "program" } },
};
// The service answers the cleaned config: an empty object where the caller sent none.
const STORED_SLOTS = Object.fromEntries(Object.entries(SLOTS).map(([name, slot]) => [name, { ...slot, config: slot.config ?? {} }]));
const stored = { id: row, event_id: event, mode: "scaffold", html: HTML, css: "", slots: STORED_SLOTS, rules_version: 2, version: 4, warnings: [] };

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
  const parsed = K8_ACTION_SCHEMAS[ID].output.safeParse(result);
  expect(parsed.success).toBe(true);
  return { result: (parsed.success ? parsed.data : result) as any, requests };
}
const setBase = { operation: "set", event_id: event, mode: "scaffold", html: HTML, slots: SLOTS, expected_etag: `${row}:4` };
const previewBase = { operation: "preview", event_id: event, html: HTML, slots: SLOTS };
const PREVIEW_ANSWER = { preview_id: previewId, expires_at: null, url: null };

describe("writer stage 6 (v5.1 § 1-§ 3)", () => {
  test("the CLI knows the forms of v5 (and since v5.4 those of writer stage 7)", () => {
    expect(SCAFFOLD_WRITER_STAGE).toBeGreaterThanOrEqual(6);
  });
  test("set and preview send 6, also for a phase row", async () => {
    const set = await run(setBase, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect(set.requests.at(-1).body.rules_version).toBe(6);
    const preview = await run(previewBase, { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: PREVIEW_ANSWER });
    expect(preview.requests.at(-1).body.rules_version).toBe(6);
    const phase = await run({ ...previewBase, phase: "LIVE" }, { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: PREVIEW_ANSWER });
    expect(phase.requests.at(-1).body.rules_version).toBe(6);
  });
  test("the input still takes no rules_version of its own", () => {
    expect(parse({ ...setBase, rules_version: 6 }).success).toBe(false);
  });
});

describe("the forms of v5 pass the input check (map and list form)", () => {
  test("a skeleton with event.hier, event.tischplan (area_id), event.karten_alle and the template festtag", () => {
    expect(parse(setBase).success).toBe(true);
    expect(parse(previewBase).success).toBe(true);
    const list = Object.entries(SLOTS).map(([name, slot]) => ({ name, ...slot }));
    expect(parse({ ...setBase, slots: list }).success).toBe(true);
    expect(parse({ ...previewBase, slots: list, phase: "LIVE" }).success).toBe(true);
  });
  test("the slots go out as the caller wrote them", async () => {
    const { requests } = await run(setBase, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect(requests.at(-1).body.slots).toEqual(SLOTS);
    expect(requests.at(-1).body.html).toBe(HTML);
  });
  test("show reads the blocks back with their config", async () => {
    const { result } = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: stored });
    const byName = Object.fromEntries(result.scaffold.slots.map((slot: any) => [slot.name, slot]));
    expect(byName.tischplan).toMatchObject({ kind: "event.tischplan", config: { area_id: area, title: "Tischplan im Festzelt" } });
    expect(byName.hier.kind).toBe("event.hier");
    expect(byName.karten.kind).toBe("event.karten_alle");
    expect(byName.tag.config.source).toBe("festtag");
  });
});

describe("config of the blocks as the club-service checks it (internal_design _check_v5_baustein)", () => {
  const html = '<main><h1 data-slot="titel"></h1><div data-slot="b"></div></main>';
  const ok = (kind: string, config: unknown) =>
    parse({ ...setBase, html, slots: { titel: SLOTS.titel, b: config === undefined ? { kind } : { kind, config } } }).success;
  test("event.hier and event.karten_alle take only title", () => {
    for (const kind of ["event.hier", "event.karten_alle"]) {
      expect(ok(kind, undefined), kind).toBe(true);
      expect(ok(kind, null), kind).toBe(true);
      expect(ok(kind, {}), kind).toBe(true);
      expect(ok(kind, { title: "Hier bist du" }), kind).toBe(true);
      expect(ok(kind, { title: "" }), kind).toBe(true);
      expect(ok(kind, { area_id: area }), kind).toBe(false);
      expect(ok(kind, { bereich_id: area }), kind).toBe(false);
      expect(ok(kind, { title: 5 }), kind).toBe(false);
    }
  });
  test("event.tischplan takes title and area_id as a UUID; bereich_id is no fallback", () => {
    expect(ok("event.tischplan", { area_id: area })).toBe(true);
    expect(ok("event.tischplan", { area_id: area, title: "Tischplan" })).toBe(true);
    // Inside the template bereich the area is bound; outside, the event-service refuses a
    // missing area with tischplan_bereich (v5 § 5.1). The form alone takes it without one.
    expect(ok("event.tischplan", {})).toBe(true);
    expect(ok("event.tischplan", { area_id: "nicht-uuid" })).toBe(false);
    expect(ok("event.tischplan", { area_id: 7 })).toBe(false);
    expect(ok("event.tischplan", { bereich_id: area })).toBe(false);
    expect(ok("event.tischplan", { area_id: area, extra: true })).toBe(false);
  });
  test("title: at most 80 characters, counted in code points like the service", () => {
    expect(ok("event.tischplan", { title: "x".repeat(80) })).toBe(true);
    expect(ok("event.tischplan", { title: "x".repeat(81) })).toBe(false);
    expect(ok("event.hier", { title: "😀".repeat(80) })).toBe(true);
    expect(ok("event.hier", { title: "😀".repeat(81) })).toBe(false);
  });
  test("look-alike kinds stay unknown", () => {
    for (const kind of ["event.hier_x", "event.tischplaene", "event.karten-alle", "event.karten", "hier"]) {
      expect(ok(kind, {}), kind).toBe(false);
    }
  });
  test("the blocks have no place in the header (club-service: nav, heading, text, link)", () => {
    const header = { html: '<nav data-slot="nav"><a data-nav-link="verein"></a></nav><div data-slot="tp"></div>', slots: { nav: { kind: "nav" }, tp: { kind: "event.tischplan", config: { area_id: area } } } };
    expect(parse({ ...setBase, header }).success).toBe(false);
  });
});

describe("sources of the template festtag (v5 § 1, shared register)", () => {
  test("festtag and festtag_bereiche are known sources", () => {
    expect(EVENT_DATA_SOURCES).toContain("festtag");
    expect(EVENT_DATA_SOURCES).toContain("festtag_bereiche");
  });
  test("they pass the input check; the context (only in the template festtag) is the club-service's", () => {
    const html = '<main><h1 data-slot="titel"></h1><div data-slot="d"><span data-field="titel"></span></div></main>';
    for (const source of ["festtag", "festtag_bereiche"]) {
      expect(parse({ ...setBase, html, slots: { titel: SLOTS.titel, d: { kind: "data", config: { source } } } }).success, source).toBe(true);
    }
    expect(parse({ ...setBase, html, slots: { titel: SLOTS.titel, d: { kind: "data", config: { source: "festtagx" } } } }).success).toBe(false);
  });
});

describe("count rule: the template festtag is a part like every template (v4 § 7)", () => {
  test("its slots count in the template, not in the main skeleton", () => {
    const counted = countSlots(HTML, SLOTS);
    expect(counted.main).toEqual(["titel", "tischplan"]);
    const festtag = counted.parts.find((part) => part.kind === "vorlage" && part.name === "festtag");
    expect(festtag?.keys).toEqual(["tag", "offen", "tagesprogramm"]);
    expect(counted.total).toBe(Object.keys(SLOTS).length);
  });
  test("21 slots in the template festtag are left to the service (refused only from stage 2)", () => {
    const keys = Array.from({ length: 21 }, (_, i) => `f${i + 1}`);
    const html = `<main><h1 data-slot="titel"></h1></main><section data-cv-vorlage="festtag">${keys.map((key) => `<p data-slot="${key}"></p>`).join("")}</section>`;
    const slots = Object.fromEntries([["titel", SLOTS.titel], ...keys.map((key) => [key, { kind: "heading", config: { text: "x" } }])]);
    expect(slotPrecheck({ html, slots, header: null })).toBeNull();
  });
});

const rc = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
  subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});
const shownDetail = (detail: string) =>
  (publicToolError(rc(), "https://mcp.comvenio.app", createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail, request_id: "r", retryable: false }), "write", ID).structuredContent as { detail?: string }).detail;

describe("refusals of v5 reach the customer", () => {
  const REASONS = ["data_source_context", "data_filter_forbidden", "bewegung_endzustand", "tischplan_bereich"];
  test("the fixed words pass, also behind a phase", () => {
    for (const reason of REASONS) {
      expect(shownDetail(`scaffold_invalid: ${reason}`), reason).toBe(`scaffold_invalid: ${reason}`);
      expect(shownDetail(`scaffold_invalid: ${reason}; phase: LIVE`), reason).toBe(`scaffold_invalid: ${reason}; phase: LIVE`);
    }
  });
  test("a look-alike word is cut to the code", () => {
    expect(shownDetail("scaffold_invalid: tischplan_bereich_x")).toBe("scaffold_invalid");
    expect(shownDetail("scaffold_invalid: bewegung_endzustand; area: Festzelt")).toBe("scaffold_invalid");
  });
  test("each has a sentence in both languages", () => {
    for (const reason of REASONS) {
      expect(publicReasonSentence("VALIDATION_FAILED", `scaffold_invalid: ${reason}`, "de"), reason).toBeTruthy();
      expect(publicReasonSentence("VALIDATION_FAILED", `scaffold_invalid: ${reason}`, "en"), reason).toBeTruthy();
    }
    expect(publicReasonSentence("VALIDATION_FAILED", "scaffold_invalid: tischplan_bereich", "de")).toContain("area_id");
    expect(publicReasonSentence("VALIDATION_FAILED", "scaffold_invalid: data_source_context", "de")).toContain("festtag");
  });
});
