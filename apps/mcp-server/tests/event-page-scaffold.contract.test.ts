// Contract event-seite-geruest v1 § 8 and v1.1 (party comvenio-cli): the action
// cai.event.35.page_scaffold reaches the event-service routes of § 2.2 with the risk of the
// § 8 table; set, mode and delete send only the caller's expected_etag (or If-None-Match: * on
// create); slots follow the one schema of § 5; the preview link leaves the connector once, as
// the url with the token in its fragment, never as a field of its own; the reviewed refusals
// reach the caller as "<form>: <reason>"; the 503 of the write lock and of the design check say
// that nothing was written; the action is released on DEV only (§ 9.5).
import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import { availableIn, storedWriteResult } from "../src/domain-runtime.ts";
import { HEADER_REASONS, MOTION_REASONS, publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { EVENT_SECTION_KINDS, K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const ID = "cai.event.35.page_scaffold" as const;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "44444444-4444-4444-8444-444444444444";
const event = "22222222-2222-4222-8222-222222222222";
const row = "33333333-3333-4333-8333-333333333333";
const previewId = "55555555-5555-4555-8555-555555555555";
const file = "66666666-6666-4666-8666-666666666666";
const TOKEN = "geheimes-vorschau-token-0123456789abcdefghijklmnop";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const EVENT = `/events/${event}`;
const SCAFFOLD = `${EVENT}/page-scaffold`;
const ownEvent = { [`GET ${EVENT}`]: { id: event, title: "Sommerfest", club_id: club } };

const HTML = '<main><h1 data-slot="titel"></h1><section aria-label="Programm" data-slot="programm"></section></main>';
const SLOTS = { titel: { kind: "heading", config: { text: "Sommerfest 2027" } }, programm: { kind: "event.programm", config: {} } };
const stored = {
  id: row, event_id: event, mode: "studio", html: HTML, css: ".x{color:red}", slots: SLOTS, rules_version: 3, version: 4,
  created_at: "2026-12-08T10:00:00Z", updated_at: "2026-12-08T10:00:00Z",
  warnings: [{ klasse: "unlabeled_region", regel: "R4", schwere: "warnung", zeile: 1, text: "<section>" }],
};

type Answer = unknown | ((request: any) => unknown);
function fakeClient(answers: Record<string, Answer>, etag: string | null = `"${row}:4"`) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      r.on_etag?.(etag);
      return typeof answer === "function" ? (answer as (request: any) => unknown)(r) : answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}

const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[ID].input.safeParse({ club_id: club, ...raw });

async function run(raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[ID].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(ID, raw.operation as string, input, context, client);
  const parsed = K8_ACTION_SCHEMAS[ID].output.safeParse(result);
  expect(parsed.success).toBe(true);
  return { result: result as any, requests };
}

async function refused(raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[ID].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const error = await executeK8Operation(ID, raw.operation as string, input, context, client).then(() => null, (e) => e);
  return { error, requests };
}

describe("routes, risk and scopes follow § 8", () => {
  const cases: Array<[string, string, string, string, string]> = [
    ["show", "GET", "/events/{event_id}/page-scaffold", "read", "event.read"],
    ["set", "PUT", "/events/{event_id}/page-scaffold", "critical_write", "event.write"],
    ["mode", "PATCH", "/events/{event_id}/page-scaffold/mode", "critical_write", "event.write"],
    ["delete", "DELETE", "/events/{event_id}/page-scaffold", "critical_write", "event.write"],
    // A write (§ 6): under the idempotency key; the kept result leaves out the link (codex finding 2).
    ["preview", "POST", "/events/{event_id}/page-scaffold/preview", "reversible_write", "event.write"],
    ["preview_revoke", "DELETE", "/events/{event_id}/page-scaffold/preview/{preview_id}", "reversible_write", "event.write"],
  ];
  for (const [operation, method, path, risk, scope] of cases) {
    test(`${operation}: ${method} ${path}`, () => {
      const definition = K8_ACTION_DEFINITIONS[ID].operations[operation]!;
      expect(definition.risk_class).toBe(risk as never);
      expect(definition.required_scopes).toEqual([scope] as never);
      expect(definition.permission_policy.all_of).toEqual(["manage_events"]);
      expect(definition.backend_routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/events/{event_id}", purpose: "preflight" });
      expect(definition.backend_routes.at(-1)).toMatchObject({ method, normalized_path_template: path });
    });
  }
  test("set and mode are public effects; every write on the page is confirmed", () => {
    const ops = K8_ACTION_DEFINITIONS[ID].operations;
    expect(ops.set!.external_effect).toBe("comvenio_public");
    expect(ops.mode!.external_effect).toBe("comvenio_public");
    for (const name of ["set", "mode", "delete"]) expect(ops[name]!.execution_gate).toBe("event_confirmation");
  });
  test("released on DEV only until the PROD release (§ 9.5)", () => {
    expect(availableIn(ID, "development")).toBe(true);
    expect(availableIn(ID, "production")).toBe(false);
  });
});

describe("input: the version of show, one slot schema (§ 5, § 8)", () => {
  const set = { operation: "set", event_id: event, mode: "studio", html: HTML, slots: SLOTS };
  test("set needs either expected_etag or create: true, never both or neither", () => {
    expect(parse({ ...set, expected_etag: `${row}:4` }).success).toBe(true);
    expect(parse({ ...set, create: true }).success).toBe(true);
    expect(parse(set).success).toBe(false);
    expect(parse({ ...set, create: true, expected_etag: `${row}:4` }).success).toBe(false);
  });
  test("a weak ETag is refused, not sent as a strong one (codex finding 4)", () => {
    expect(parse({ operation: "mode", event_id: event, mode: "scaffold", expected_etag: `W/"${row}:4"` }).success).toBe(false);
    expect(parse({ operation: "delete", event_id: event, expected_etag: `"${row}:4"` }).success).toBe(true);
  });
  test("links to this page, empty blocks and the club-service's character counts pass (codex finding 8)", () => {
    for (const href of ["#programm", "/anfahrt", "?tag=1", "", "https://example.org", "tel:+4912345"]) {
      expect(parse({ ...set, create: true, slots: { x: { kind: "link", config: { label: "x", href } } } }).success, href).toBe(true);
    }
    expect(parse({ ...set, create: true, slots: { x: { kind: "heading", config: {} } } }).success).toBe(true);
    expect(parse({ ...set, create: true, slots: { x: { kind: "heading" } } }).success).toBe(true);
    expect(parse({ ...set, create: true, slots: { x: { kind: "heading", config: null }, y: { kind: "event.programm", config: null } } }).success).toBe(true);
    expect(parse({ ...set, create: true, slots: { x: { kind: "link", config: { label: "x".repeat(121) } } } }).success).toBe(false);
    expect(parse({ ...set, create: true, slots: { x: { kind: "link", config: { label: "😀".repeat(120) } } } }).success).toBe(true);
    for (const href of ["//example.org", "ftp://x", "data:text/html,x"]) {
      expect(parse({ ...set, create: true, slots: { x: { kind: "link", config: { label: "x", href } } } }).success, href).toBe(false);
    }
  });
  test("mode and delete need expected_etag; set needs a mode", () => {
    expect(parse({ operation: "mode", event_id: event, mode: "scaffold" }).success).toBe(false);
    expect(parse({ operation: "delete", event_id: event }).success).toBe(false);
    expect(parse({ ...set, mode: undefined, create: true }).success).toBe(false);
  });
  test("every section kind of § 5.2 and the building blocks of § 5.1 pass", () => {
    expect(EVENT_SECTION_KINDS).toHaveLength(21);
    const slots = Object.fromEntries(EVENT_SECTION_KINDS.map((kind, index) => [`s${index}`, { kind, config: { title: "Titel" } }]));
    Object.assign(slots, {
      a: { kind: "heading", config: { text: "x" } }, b: { kind: "text", config: { content: "<p>x</p>" } },
      c: { kind: "link", config: { label: "Mail", href: "mailto:fest@example.org", new_tab: false } },
      d: { kind: "image", config: { file_id: file, alt: "Festzelt", credit: "Foto: Verein" } },
    });
    expect(parse({ ...set, create: true, slots }).success).toBe(true);
  });
  test("unknown kinds and keys are refused before the call", () => {
    const bad = [
      { x: { kind: "news", config: {} } }, // a homepage kind
      { x: { kind: "data", config: {} } }, // a data anchor needs its source
      { x: { kind: "data", config: { source: "gallery" } } }, // a homepage source (news is an event source since v1.3)
      { x: { kind: "data", config: { source: "program" }, style: "karte" } },
      { x: { kind: "data", config: { source: "program", limit: { max: 3 } } } }, // only plain values
      { x: { kind: "event.programm", config: { title: "x", limit: 3 } } },
      { x: { kind: "event.programm", style: "karte" } }, // an event has no style catalog
      { x: { kind: "heading", config: { text: "x", level: 2 } } },
      { x: { kind: "link", config: { label: "x", href: "javascript:alert(1)" } } },
      { x: { kind: "link", config: { label: "x", href: "http://example.org" } } },
      { x: { kind: "image", config: { file_id: "https://example.org/bild.png" } } },
      { X_gross: { kind: "heading", config: { text: "x" } } },
      { x: { kind: "event.programm", config: { title: "x".repeat(81) } } },
    ];
    for (const slots of bad) expect(parse({ ...set, create: true, slots }).success, JSON.stringify(slots)).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 61 }, (_, index) => [`s${index}`, { kind: "event.programm" }]));
    expect(parse({ ...set, create: true, slots: many }).success).toBe(false);
  });
  test("data anchors (homepage-datenanker v1 Teil C) pass with a source of the event register", () => {
    const slots = {
      programm: { kind: "data", config: { source: "program", limit: 20, area_id: file } },
      kopf: { kind: "data", config: { source: "festival_head" } },
      anreise: { kind: "data", config: { source: "travel" } },
      faq: { kind: "data", config: { source: "faq", limit: 10 } },
      sponsoren: { kind: "data", config: { source: "sponsors", tier: ["gold", "silver"] } },
    };
    expect(parse({ ...set, create: true, slots }).success).toBe(true);
    const list = Object.entries(slots).map(([name, slot]) => ({ name, ...slot }));
    expect(parse({ ...set, create: true, slots: list }).success).toBe(true);
  });
  test("show keeps a data anchor's source and filters, so set takes it back unchanged", async () => {
    const slots = { programm: { kind: "data", config: { source: "program", limit: 20 } } };
    const { client } = fakeClient({ ...ownEvent, [`GET ${SCAFFOLD}`]: { ...stored, slots } });
    const out = K8_ACTION_SCHEMAS[ID].output.parse(await executeK8Operation(ID, "show", { club_id: club, operation: "show", event_id: event }, context, client) as never) as { scaffold: { slots: unknown[] } };
    expect(out.scaffold.slots).toEqual([{ name: "programm", kind: "data", config: { source: "program", limit: 20 } }]);
  });
  test("the list of show goes back unchanged; a name twice is refused", () => {
    const list = [{ name: "titel", kind: "heading", config: { text: "x" } }, { name: "programm", kind: "event.programm", config: {} }];
    expect(parse({ ...set, create: true, slots: list }).success).toBe(true);
    expect(parse({ ...set, create: true, slots: [...list, list[0]] }).success).toBe(false);
  });
  test("HTML and CSS keep the service's limits (§ 2.2)", () => {
    expect(parse({ ...set, create: true, html: "x".repeat(64 * 1024 + 1) }).success).toBe(false);
    expect(parse({ ...set, create: true, css: "x".repeat(32 * 1024 + 1) }).success).toBe(false);
    expect(parse({ ...set, create: true, html: "   " }).success).toBe(false);
    expect(parse({ operation: "preview", event_id: event, html: HTML, ttl_hours: 25 }).success).toBe(false);
  });
});

describe("handlers", () => {
  test("show reads the event of the selected club first and answers the ETag without quotes", async () => {
    const { result, requests } = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: stored });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${EVENT}`, `GET ${SCAFFOLD}`]);
    expect(result.etag).toBe(`${row}:4`);
    expect(result.scaffold.slots).toEqual([{ name: "titel", kind: "heading", config: { text: "Sommerfest 2027" } }, { name: "programm", kind: "event.programm", config: {} }]);
    expect(result.warnings).toEqual([{ klasse: "unlabeled_region", regel: "R4", schwere: "warnung", zeile: 1, text: "<section>" }]);
    expect(result.scaffold).not.toHaveProperty("id");
    expect(result.warnings_total).toBe(1);
  });

  test("many warnings never fail a stored skeleton at the output (codex finding 10)", async () => {
    const warnings = Array.from({ length: 1_001 }, () => ({ klasse: "unlabeled_region", regel: "R4", schwere: "warnung" }));
    const { result } = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: { ...stored, warnings } });
    expect(result.warnings).toHaveLength(200);
    expect(result.warnings_total).toBe(1_001);
  });

  test("show of an event of another club is refused before the skeleton is read", async () => {
    const { error, requests } = await refused({ operation: "show", event_id: event }, { [`GET ${EVENT}`]: { id: event, club_id: otherClub } });
    expect(error?.detail).toBe("event_not_in_club");
    expect(requests).toHaveLength(1);
  });

  test("a guarded read refusal is not taken as permission on show", async () => {
    const { client } = fakeClient({});
    const failing = {
      request: async (r: any) => {
        r.on_club_guard?.(true);
        throw createConnectorError({ code: "NOT_FOUND", message: "x", request_id: "r", retryable: false });
      },
    } as unknown as Args[4];
    void client;
    const input = K8_ACTION_SCHEMAS[ID].input.parse({ club_id: club, operation: "show", event_id: event }) as Args[2];
    const error = await executeK8Operation(ID, "show", input, context, failing).then(() => null, (e) => e);
    expect(error?.code).toBe("NOT_FOUND");
  });

  test("set sends the caller's ETag as If-Match and the slots as the service stores them", async () => {
    const list = [{ name: "titel", kind: "heading", config: { text: "Sommerfest 2027" } }, { name: "programm", kind: "event.programm", config: {} }];
    const { result, requests } = await run(
      { operation: "set", event_id: event, mode: "scaffold", html: HTML, slots: list, expected_etag: `"${row}:4"` },
      { ...ownEvent, [`PUT ${SCAFFOLD}`]: { ...stored, mode: "scaffold", version: 5 } },
    );
    const put = requests.at(-1);
    expect(put.if_match).toBe(`"${row}:4"`);
    expect(put.create_only).toBeUndefined();
    expect(put.body).toEqual({ mode: "scaffold", html: HTML, css: "", slots: SLOTS, rules_version: 2 });
    expect(result.scaffold.mode).toBe("scaffold");
  });

  test("header, fonts and motion_css (v2 § 0): sent only when named, emptied with null or an empty text", async () => {
    // motion_css needs a header with the switch (H2 § 4.3 motion_header), so the success case has one.
    const header = { html: '<header><nav data-slot="nav"><a data-nav-link="verein"></a><span data-bewegung-schalter></span></nav></header>', slots: { nav: { kind: "nav", config: {} } } };
    const fonts = { heading: { family: "Young Serif", source: "plattform" }, body: { family: "Vereinsschrift", source: "verein", font_id: file } };
    const answer = { ...ownEvent, [`PUT ${SCAFFOLD}`]: { ...stored, header, fonts, motion_css: ".x{}" } };
    const base = { operation: "set", event_id: event, mode: "studio", html: HTML, slots: SLOTS, expected_etag: `${row}:4` };
    const full = await run({ ...base, header, fonts, motion_css: ".x{}" }, answer);
    expect(full.requests.at(-1).body).toMatchObject({ header, fonts, motion_css: ".x{}" });
    expect(full.result.scaffold).toMatchObject({ header: { html: header.html, slots: [{ name: "nav", kind: "nav", config: {} }] }, fonts, motion_css: ".x{}" });
    // The answer of show goes back unchanged.
    const again = await run({ ...base, header: full.result.scaffold.header }, answer);
    expect(again.requests.at(-1).body.header).toEqual(header);
    const emptied = await run({ ...base, header: null, fonts: null, motion_css: "" }, answer);
    expect(emptied.requests.at(-1).body).toMatchObject({ header: null, fonts: null, motion_css: "" });
    const without = await run(base, answer);
    for (const name of ["header", "fonts", "motion_css"]) expect(without.requests.at(-1).body).not.toHaveProperty(name);
  });

  test("a service without the v2 fields still reads", async () => {
    const { result } = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: stored });
    expect(result.scaffold).toMatchObject({ header: null, fonts: null, motion_css: "" });
  });

  test("the header takes only its own slot kinds and limits", () => {
    const base = { operation: "set", event_id: event, mode: "studio", html: HTML, slots: SLOTS, create: true };
    const header = (slots: unknown, html = "<header></header>") => parse({ ...base, header: { html, slots } }).success;
    expect(header({ nav: { kind: "nav" }, titel: { kind: "heading", config: { text: "x" } } })).toBe(true);
    expect(header({ p: { kind: "event.programm" } })).toBe(false);
    expect(header({ b: { kind: "image", config: { file_id: file } } })).toBe(false);
    expect(header({}, "x".repeat(16 * 1024 + 1))).toBe(false);
    expect(header(Object.fromEntries(Array.from({ length: 21 }, (_, n) => [`s${n}`, { kind: "text" }])))).toBe(false);
    expect(parse({ ...base, motion_css: "x".repeat(8 * 1024 + 1) }).success).toBe(false);
    expect(parse({ ...base, fonts: { heading: { family: "X", source: "verein" } } }).success).toBe(false);
    expect(parse({ ...base, fonts: { accent: { family: "Inter", source: "plattform" } } }).success).toBe(false);
  });

  test("the header has exactly one nav slot, in map and list form (§ 1)", () => {
    const base = { operation: "set", event_id: event, mode: "studio", html: HTML, slots: SLOTS, create: true };
    const ok = (slots: unknown) => parse({ ...base, header: { html: "<header></header>", slots } }).success;
    const titel = { kind: "heading", config: { text: "x" } };
    expect(ok({})).toBe(false);
    expect(ok({ titel })).toBe(false);
    expect(ok({ nav: { kind: "nav" }, titel })).toBe(true);
    expect(ok({ nav: { kind: "nav" }, zweit: { kind: "nav" } })).toBe(false);
    expect(ok([])).toBe(false);
    expect(ok([{ name: "nav", kind: "nav" }, { name: "titel", ...titel }])).toBe(true);
    expect(ok([{ name: "nav", kind: "nav" }, { name: "zweit", kind: "nav" }])).toBe(false);
  });

  test("fonts: a role or weight may be null; names count code points like the service", () => {
    const astral = (n: number) => String.fromCodePoint(0x1d49c).repeat(n); // 1 code point, 2 UTF-16 units each
    for (const operation of [{ operation: "set", mode: "studio", create: true }, { operation: "preview" }]) {
      const base = { ...operation, event_id: event, html: HTML, slots: SLOTS };
      expect(parse({ ...base, fonts: { heading: null, body: { family: "Figtree", source: "plattform", weight: null } } }).success).toBe(true);
      expect(parse({ ...base, fonts: { body: { family: astral(41), source: "verein", font_id: file } } }).success).toBe(true);
      expect(parse({ ...base, fonts: { body: { family: astral(65), source: "verein", font_id: file } } }).success).toBe(false);
    }
    const read = { scaffold: { event_id: event, mode: "studio", html: HTML, css: "", slots: [], fonts: { body: { family: astral(64), source: "verein", font_id: file } }, rules_version: 2, updated_at: null }, warnings: [], etag: `${row}:4` };
    expect(K8_ACTION_SCHEMAS[ID].output.safeParse(read).success).toBe(true);
  });

  test("set with create: true sends If-None-Match: * and no If-Match", async () => {
    const { requests } = await run({ operation: "set", event_id: event, mode: "studio", html: HTML, slots: SLOTS, create: true }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect(requests.at(-1).create_only).toBe(true);
    expect(requests.at(-1).if_match).toBeUndefined();
  });

  test("the CLI never reads the version itself before a write (§ 8)", async () => {
    for (const raw of [
      { operation: "mode", event_id: event, mode: "studio", expected_etag: `${row}:4` },
      { operation: "delete", event_id: event, expected_etag: `${row}:4` },
    ]) {
      const { requests } = await run(raw, { ...ownEvent, [`PATCH ${SCAFFOLD}/mode`]: stored, [`DELETE ${SCAFFOLD}`]: null });
      expect(requests.some((r) => r.method === "GET" && r.path === SCAFFOLD)).toBe(false);
      expect(requests.at(-1).if_match).toBe(`"${row}:4"`);
    }
  });

  test("a stale version reaches the caller as scaffold_version_conflict, not as the tournament series' code", async () => {
    const conflict = () => { throw createConnectorError({ code: "CONFLICT", message: "x", detail: "version_conflict", request_id: "r", retryable: false }); };
    const { error } = await refused({ operation: "mode", event_id: event, mode: "scaffold", expected_etag: `${row}:3` }, { ...ownEvent, [`PATCH ${SCAFFOLD}/mode`]: conflict });
    expect(error?.code).toBe("CONFLICT");
    expect(error?.detail).toBe("scaffold_version_conflict");
    const shown = publicToolError(context, "https://example.invalid", error, "write", ID);
    expect((shown.content[0] as { text: string }).text).toContain("expected_etag");
    expect(JSON.stringify(shown)).not.toContain("Serie");
  });

  test("preview: the token leaves once, inside the url fragment, never as its own field", async () => {
    const url = `/club/${club}/event/${event}/public/vorschau#t=${TOKEN}`;
    const { result, requests } = await run(
      { operation: "preview", event_id: event, html: HTML, slots: SLOTS, ttl_hours: 2 },
      { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: { preview_id: previewId, token: TOKEN, expires_at: "2026-12-08T12:00:00Z", url } },
    );
    expect(requests.at(-1).body).toEqual({ html: HTML, css: "", slots: SLOTS, ttl_hours: 2, rules_version: 2 });
    expect(result).not.toHaveProperty("token");
    // The three v2 fields go along when named.
    const header = { html: '<header><nav data-slot="nav"><a data-nav-link="verein"></a><span data-bewegung-schalter></span></nav></header>', slots: { nav: { kind: "nav", config: {} } } };
    const fonts = { heading: { family: "Young Serif", source: "plattform" } };
    const mit = await run(
      { operation: "preview", event_id: event, html: HTML, slots: SLOTS, header, fonts, motion_css: ".x{}" },
      { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: { preview_id: previewId, token: TOKEN, expires_at: "2026-12-08T12:00:00Z", url } },
    );
    expect(mit.requests.at(-1).body).toMatchObject({ header, fonts, motion_css: ".x{}" });
    expect(result.url).toBe(url);
    expect(JSON.stringify(result).split(TOKEN)).toHaveLength(2);
    expect(result.preview_id).toBe(previewId);
  });

  test("a repeat of the preview gets its id from the store, never the link (codex finding 2)", () => {
    const first = { preview_id: previewId, expires_at: "2026-12-08T12:00:00Z", url: `/club/${club}/event/${event}/public/vorschau#t=${TOKEN}`, hint: "x" };
    const kept = storedWriteResult(ID, "preview", first) as Record<string, unknown>;
    expect(JSON.stringify(kept)).not.toContain(TOKEN);
    expect(kept).toMatchObject({ preview_id: previewId, url: null });
    expect(K8_ACTION_SCHEMAS[ID].output.safeParse(kept).success).toBe(true);
    // A result kept before warnings_total existed still passes the output check (gezielter Nachweis, neu zu 10).
    const older = { scaffold: { event_id: event, mode: "studio", html: HTML, css: "", slots: [], rules_version: 3, updated_at: null }, warnings: [], etag: `${row}:4` };
    expect(K8_ACTION_SCHEMAS[ID].output.safeParse(older).success).toBe(true);
    // Other writes keep their result as it is.
    expect(storedWriteResult(ID, "set", first)).toEqual(first);
  });

  test("a locked event row during a revocation is named as such, not as a tournament series (codex finding 7)", async () => {
    const conflict = () => { throw createConnectorError({ code: "CONFLICT", message: "x", detail: "version_conflict", request_id: "r", retryable: false }); };
    const { error } = await refused({ operation: "preview_revoke", event_id: event, preview_id: previewId }, { ...ownEvent, [`DELETE ${SCAFFOLD}/preview/${previewId}`]: conflict });
    expect(error?.detail).toBe("scaffold_event_changed");
  });

  test("preview_revoke deletes the one preview", async () => {
    const { result, requests } = await run({ operation: "preview_revoke", event_id: event, preview_id: previewId }, { ...ownEvent, [`DELETE ${SCAFFOLD}/preview/${previewId}`]: null });
    expect(requests.at(-1).method).toBe("DELETE");
    expect(result).toEqual({ deleted: true, id: previewId });
  });

  test("preview_revoke without preview_id ends every preview of the event (v2 § 11.5)", async () => {
    const { result, requests } = await run({ operation: "preview_revoke", event_id: event }, { ...ownEvent, [`DELETE ${SCAFFOLD}/previews`]: null });
    expect(requests.at(-1).method).toBe("DELETE");
    expect(requests.filter((request) => request.method === "DELETE")).toHaveLength(1);
    expect(result).toEqual({ deleted: true, previews_revoked: true });
    expect(K8_ACTION_SCHEMAS[ID].output.safeParse(result).success).toBe(true);
    expect(K8_ACTION_DEFINITIONS[ID].operations.preview_revoke!.backend_routes).toContainEqual(expect.objectContaining({ method: "DELETE", normalized_path_template: "/events/{event_id}/page-scaffold/previews" }));
  });

  test("an empty or malformed preview_id never turns into revoking every preview", () => {
    for (const preview_id of ["", null, "alle"]) {
      expect(parse({ operation: "preview_revoke", event_id: event, preview_id }).success).toBe(false);
    }
  });

  test("delete answers the soft delete of v1.1 § 3.2", async () => {
    const { result } = await run({ operation: "delete", event_id: event, expected_etag: `${row}:4` }, { ...ownEvent, [`DELETE ${SCAFFOLD}`]: null });
    expect(result).toEqual({ deleted: true, mode: "studio", previews_revoked: true });
  });
});

describe("the event tool set (codex finding 6)", () => {
  const snapshot = (): CapabilitySnapshot => ({
    subject_id: "44444444-4444-4444-8444-444444444444", member_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", club_id: club, department_ids: [],
    permissions: { manage_events: true, view_events: true },
    sources: [{ permission_key: "manage_events", allowed: true, scope: "club", department_id: null, assignment_type: "direct" }],
    capability_version: "A".repeat(43), generated_at: new Date().toISOString(), observed_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString(),
  });
  const toolContext = (): RequestContext => ({ ...rc(), capability_version: "A".repeat(43) });
  test("show of an event without a skeleton keeps scaffold_not_found; another 404 stays bare", async () => {
    for (const [detail, kept] of [["scaffold_not_found", "scaffold_not_found"], ["Event not found", undefined]] as const) {
      const sets = createK8ToolSets({
        client: {
          request: async (r: any) => {
            if (r.path === EVENT) return { id: event, club_id: club };
            throw createConnectorError({ code: "NOT_FOUND", message: "x", detail, request_id: "r", retryable: false });
          },
        } as never,
      });
      const error = await sets.event.execute({ action_id: ID, input: { club_id: club, operation: "show", event_id: event }, context: toolContext(), capability_snapshot: snapshot() }).then(() => null, (e) => e);
      expect(error?.code).toBe("NOT_FOUND");
      expect(error?.detail).toBe(kept);
    }
  });
});

describe("confirmation preview", () => {
  const definition = K8_ACTION_DEFINITIONS[ID];
  test("set in mode scaffold says the page becomes public and warns about personal data", async () => {
    const { client } = fakeClient(ownEvent);
    const preview = await buildEventPreview(definition, definition.operations.set!, { club_id: club, operation: "set", event_id: event, mode: "scaffold", html: HTML, slots: SLOTS, create: true }, context, client);
    expect(preview.safe_summary).toContain("öffentliche Seite");
    expect(preview.safe_summary).toContain("Personendaten");
    expect(preview.effects).toContainEqual({ type: "page_scaffold", mode: "scaffold", slots: 2, create: true });
  });
  test("set in mode studio says that the public page shows the studio, also after a skeleton (codex finding 11)", async () => {
    const { client } = fakeClient(ownEvent);
    const preview = await buildEventPreview(definition, definition.operations.set!, { club_id: club, operation: "set", event_id: event, mode: "studio", html: HTML, slots: SLOTS, expected_etag: "x" }, context, client);
    expect(preview.safe_summary).toContain("auch wenn sie bisher das Gerüst zeigte");
  });
  test("delete says that every preview link ends", async () => {
    const { client } = fakeClient(ownEvent);
    const preview = await buildEventPreview(definition, definition.operations.delete!, { club_id: club, operation: "delete", event_id: event, expected_etag: "x" }, context, client);
    expect(preview.safe_summary).toContain("Vorschaulinks");
  });
  test("an event of another club is refused before the preview shows anything", async () => {
    const { client } = fakeClient({ [`GET ${EVENT}`]: { id: event, title: "Fremd", club_id: otherClub } });
    const error = await buildEventPreview(definition, definition.operations.mode!, { club_id: club, operation: "mode", event_id: event, mode: "scaffold", expected_etag: "x" }, context, client).then(() => null, (e) => e);
    expect(error?.detail).toBe("event_not_in_club");
  });
});

const rc = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
  subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});

async function upstream(status: number, detail: string, service: "event" | "finance" = "event", method: "PUT" | "GET" = "PUT") {
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, { fetch: async () => new Response(JSON.stringify({ detail }), { status }) });
  try {
    await client.request({ method, service, path: SCAFFOLD, context: rc(), body: method === "GET" ? undefined : {} });
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}

describe("errors of the service (§ 8, § 9.5)", () => {
  for (const code of ["scaffold_writes_disabled", "design_check_unavailable"]) {
    test(`503 ${code}: nothing was written, not an unknown outcome`, async () => {
      const error = await upstream(503, code);
      expect(error.code).toBe("CONFLICT");
      expect(error.nothing_written).toBe(true);
      const shown = publicToolError(rc(), "https://mcp.comvenio.app", error, "write", ID);
      expect(shown.structuredContent).toMatchObject({ code: "CONFLICT", detail: code });
      expect((shown.content[0] as { text: string }).text).toContain("Es wurde nichts geschrieben.");
      expect(publicReasonSentence("CONFLICT", code, "de")).toContain("Es wurde nichts geschrieben.");
    });
  }
  test("the same code without the client's mark does not claim that nothing was written", () => {
    const error = createConnectorError({ code: "CONFLICT", message: "x", detail: "scaffold_writes_disabled", request_id: "r", retryable: false });
    const shown = publicToolError(rc(), "https://mcp.comvenio.app", error, "write", ID);
    expect((shown.content[0] as { text: string }).text).not.toContain("Es wurde nichts geschrieben.");
  });
  test("another 503 of the event-service stays an outage", async () => {
    const error = await upstream(503, "Service Unavailable");
    expect(error.code).not.toBe("CONFLICT");
    expect(error.nothing_written).toBeUndefined();
  });
  test("413 scaffold_too_large is a refused input", async () => {
    const error = await upstream(413, "scaffold_too_large");
    expect(error.code).toBe("VALIDATION_FAILED");
    const shown = publicToolError(rc(), "https://mcp.comvenio.app", error, "write", ID);
    expect(shown.structuredContent).toMatchObject({ detail: "scaffold_too_large" });
  });

  const shownDetail = (code: "VALIDATION_FAILED" | "CONFLICT" | "NOT_FOUND", detail: string, actionId: string = ID) =>
    (publicToolError(rc(), "https://mcp.comvenio.app", createConnectorError({ code, message: "x", detail, request_id: "r", retryable: false }), "write", actionId).structuredContent as { detail?: string }).detail;

  test("the reviewed forms pass as '<form>: <reason>'", () => {
    for (const detail of ["scaffold_invalid: R1", "scaffold_invalid: slot_kind", "scaffold_invalid: image_source", "custom_css_rejected: pattern", "custom_css_rejected: at_rule",
      "scaffold_invalid: data_repeat_missing", "scaffold_invalid: data_source_unknown", "scaffold_invalid: data_credit_missing", "scaffold_invalid: data_template_altered"]) {
      expect(shownDetail("VALIDATION_FAILED", detail), detail).toBe(detail);
    }
    expect(shownDetail("VALIDATION_FAILED", "if_match_required")).toBe("if_match_required");
  });
  test("the reasons of header, SVG, fonts and motion_css (v2) pass as '<form>: <reason>'", () => {
    const reasons = [
      ...["svg_href", "svg_url", "font"].map((r) => `scaffold_invalid: ${r}`),
      ...HEADER_REASONS.map((r) => `scaffold_invalid: ${r}`),
      ...MOTION_REASONS.map((r) => `custom_css_rejected: ${r}`),
    ];
    for (const detail of ["scaffold_invalid: kopf_verein_missing", "scaffold_invalid: kopf_r2", "scaffold_invalid: kopf_data_outside_anchor",
      "custom_css_rejected: motion_flash", "custom_css_rejected: motion_header"]) expect(reasons).toContain(detail);
    for (const detail of reasons) expect(shownDetail("VALIDATION_FAILED", detail), detail).toBe(detail);
    // Upper case, an unknown word or a value behind the prefix stays out.
    for (const detail of ["scaffold_invalid: kopf_R1", "scaffold_invalid: kopf_", "scaffold_invalid: kopf_Max", "custom_css_rejected: motion_flash 0.2s"]) {
      expect(shownDetail("VALIDATION_FAILED", detail), detail).toBe(detail.split(":")[0]);
    }
  });
  test("motion_css without the switch: the refusal of the service reaches the customer", async () => {
    const error = await upstream(422, "custom_css_rejected: motion_header");
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(shownDetail("VALIDATION_FAILED", "custom_css_rejected: motion_header")).toBe("custom_css_rejected: motion_header");
  });
  test("the reason words of club-service #144, written out (not taken from the lists under test)", () => {
    const words = [
      "scaffold_invalid: svg_href", "scaffold_invalid: svg_url", "scaffold_invalid: font",
      "scaffold_invalid: kopf_format", "scaffold_invalid: kopf_slot_name", "scaffold_invalid: kopf_slot_kind", "scaffold_invalid: kopf_slot_config",
      "scaffold_invalid: kopf_slot_style", "scaffold_invalid: kopf_nav_missing", "scaffold_invalid: kopf_nav_extra", "scaffold_invalid: kopf_link",
      "scaffold_invalid: kopf_link_scheme", "scaffold_invalid: kopf_verein_missing", "scaffold_invalid: kopf_id_duplicate", "scaffold_invalid: kopf_html",
      "scaffold_invalid: kopf_image_source", "scaffold_invalid: kopf_svg_href", "scaffold_invalid: kopf_svg_url", "scaffold_invalid: kopf_r1",
      "scaffold_invalid: kopf_r2", "scaffold_invalid: kopf_r3", "scaffold_invalid: kopf_r5", "scaffold_invalid: kopf_data_outside_anchor",
      "scaffold_invalid: kopf_data_source_unknown",
      "custom_css_rejected: animation_name_unknown", "custom_css_rejected: keyframes_property", "custom_css_rejected: motion_count",
      "custom_css_rejected: motion_flash", "custom_css_rejected: motion_css_declaration", "custom_css_rejected: motion_header",
      "custom_css_rejected: keyframes_duplicate",
    ];
    for (const detail of words) expect(shownDetail("VALIDATION_FAILED", detail), detail).toBe(detail);
  });
  test("an unknown reason or free text behind the form is cut to the form", () => {
    expect(shownDetail("VALIDATION_FAILED", "scaffold_invalid: Max Mustermann")).toBe("scaffold_invalid");
    expect(shownDetail("VALIDATION_FAILED", "custom_css_rejected: pattern url(https://x)")).toBe("custom_css_rejected");
  });
  test("scaffold_not_found is named only for this action", () => {
    expect(shownDetail("NOT_FOUND", "scaffold_not_found")).toBe("scaffold_not_found");
    expect(shownDetail("NOT_FOUND", "scaffold_not_found", "cai.event.02.show")).toBeUndefined();
  });
});

// Contract event-seite-geruest v3 § 5 (party comvenio-cli): phase at show, set, delete and preview;
// show without a phase names phases, current_phase and phase_until; delete with a phase reads that
// phase itself first and stops without deleting when the field phase is missing or the ETag read
// is not expected_etag; confirmation and result name the phase and say the general page stays.
describe("skeleton per phase (v3 § 5)", () => {
  const LIVE_ROW = "99999999-9999-4999-8999-999999999999";
  const general = { ...stored, mode: "scaffold", phase: null, current_phase: "PRE_EVENT", phase_until: "2027-06-11T22:00:00Z",
    phases: [{ phase: "LIVE", etag: `"${LIVE_ROW}:2"`, rules_version: 3, updated_at: "2026-12-09T10:00:00Z" }] };
  const liveRow = { ...stored, id: LIVE_ROW, mode: "scaffold", phase: "LIVE", version: 2 };

  test("the input takes the three phases at show, set, delete and preview, mode needs none", () => {
    for (const phase of ["PRE_EVENT", "LIVE", "POST_EVENT"]) {
      expect(parse({ operation: "show", event_id: event, phase }).success).toBe(true);
      expect(parse({ operation: "set", event_id: event, mode: "scaffold", html: HTML, create: true, phase }).success).toBe(true);
      expect(parse({ operation: "delete", event_id: event, expected_etag: "x", phase }).success).toBe(true);
      expect(parse({ operation: "preview", event_id: event, html: HTML, phase }).success).toBe(true);
    }
    expect(parse({ operation: "show", event_id: event, phase: "FESTTAG" }).success).toBe(false);
    expect(parse({ operation: "mode", event_id: event, mode: "scaffold", expected_etag: "x", phase: "LIVE" }).success).toBe(false);
  });
  test("a phase skeleton needs mode scaffold (§ 2)", () => {
    expect(parse({ operation: "set", event_id: event, mode: "studio", html: HTML, create: true, phase: "LIVE" }).success).toBe(false);
  });
  test("show without a phase names the phase rows, the current phase and the boundary", async () => {
    const { result, requests } = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: general });
    expect(requests.at(-1).query).toBeUndefined();
    expect(result.scaffold.phase).toBeNull();
    expect(result.phases).toEqual([{ phase: "LIVE", etag: `${LIVE_ROW}:2`, rules_version: 3, updated_at: "2026-12-09T10:00:00Z" }]);
    expect(result.current_phase).toBe("PRE_EVENT");
    expect(result.phase_until).toBe("2027-06-11T22:00:00Z");
  });
  test("show with a phase asks ?phase= and answers that row", async () => {
    const { result, requests } = await run({ operation: "show", event_id: event, phase: "LIVE" }, { ...ownEvent, [`GET ${SCAFFOLD}`]: liveRow });
    expect(requests.at(-1)).toMatchObject({ method: "GET", path: SCAFFOLD, query: { phase: "LIVE" } });
    expect(result.scaffold.phase).toBe("LIVE");
    expect(result.phases).toBeUndefined();
  });
  test("a service before v3 still reads: no phase fields in the answer", async () => {
    const { result } = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: stored });
    expect(result.scaffold.phase).toBeUndefined();
    expect(result.phases).toBeUndefined();
  });
  test("set and preview send the phase in the body", async () => {
    const set = await run({ operation: "set", event_id: event, mode: "scaffold", html: HTML, slots: SLOTS, create: true, phase: "POST_EVENT" },
      { ...ownEvent, [`PUT ${SCAFFOLD}`]: { ...liveRow, phase: "POST_EVENT" } });
    expect(set.requests.at(-1).body).toMatchObject({ mode: "scaffold", phase: "POST_EVENT" });
    expect(set.result.scaffold.phase).toBe("POST_EVENT");
    const preview = await run({ operation: "preview", event_id: event, html: HTML, phase: "LIVE" },
      { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: { preview_id: previewId, token: TOKEN, expires_at: "2026-12-09T12:00:00Z", url: `/x#t=${TOKEN}`, phase: "LIVE" } });
    expect(preview.requests.at(-1).body).toMatchObject({ phase: "LIVE" });
    expect(preview.result.phase).toBe("LIVE");
  });
  test("set without a phase sends none (an older service answers 422 to an unknown field)", async () => {
    const { requests } = await run({ operation: "set", event_id: event, mode: "scaffold", html: HTML, create: true }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect(requests.at(-1).body).not.toHaveProperty("phase");
  });
  test("delete with a phase reads that phase first, then deletes it bound to ?phase= and If-Match", async () => {
    const { result, requests } = await run({ operation: "delete", event_id: event, expected_etag: `${row}:4`, phase: "LIVE" },
      { ...ownEvent, [`GET ${SCAFFOLD}`]: liveRow, [`DELETE ${SCAFFOLD}`]: null });
    const [read, del] = requests.slice(-2);
    expect(read).toMatchObject({ method: "GET", path: SCAFFOLD, query: { phase: "LIVE" } });
    expect(del).toMatchObject({ method: "DELETE", path: SCAFFOLD, query: { phase: "LIVE" }, if_match: `"${row}:4"` });
    expect(result.phase).toBe("LIVE");
    expect(result.hint).toContain("Die allgemeine Seite und die übrigen Vorschauen bleiben.");
  });
  test("delete with a phase stops without deleting when the service knows no phases", async () => {
    const { error, requests } = await refused({ operation: "delete", event_id: event, expected_etag: `${row}:4`, phase: "LIVE" },
      { ...ownEvent, [`GET ${SCAFFOLD}`]: stored, [`DELETE ${SCAFFOLD}`]: null });
    expect(error?.detail).toBe("scaffold_phases_unknown");
    expect(error?.message).toBe("Der Dienst kennt noch keine Phasengerüste.");
    expect(requests.some((r: any) => r.method === "DELETE")).toBe(false);
  });
  test("delete with a phase stops without deleting when the ETag read is not expected_etag", async () => {
    const { error, requests } = await refused({ operation: "delete", event_id: event, expected_etag: `${row}:3`, phase: "LIVE" },
      { ...ownEvent, [`GET ${SCAFFOLD}`]: liveRow, [`DELETE ${SCAFFOLD}`]: null });
    expect(error?.detail).toBe("scaffold_version_conflict");
    expect(requests.some((r: any) => r.method === "DELETE")).toBe(false);
  });
  test("delete without a phase reads nothing itself and answers as before", async () => {
    const { requests } = await run({ operation: "delete", event_id: event, expected_etag: `${row}:4` }, { ...ownEvent, [`DELETE ${SCAFFOLD}`]: null });
    expect(requests.filter((r: any) => r.path === SCAFFOLD).map((r: any) => r.method)).toEqual(["DELETE"]);
    expect(requests.at(-1).query).toBeUndefined();
  });
  test("the confirmation names the phase and says the general page stays", async () => {
    const definition = K8_ACTION_DEFINITIONS[ID];
    const { client } = fakeClient(ownEvent);
    const del = await buildEventPreview(definition, definition.operations.delete!, { club_id: club, operation: "delete", event_id: event, expected_etag: "x", phase: "POST_EVENT" }, context, client);
    expect(del.safe_summary).toContain("Phase POST_EVENT");
    expect(del.safe_summary).toContain("die allgemeine Seite und die übrigen Vorschauen bleiben");
    const set = await buildEventPreview(definition, definition.operations.set!, { club_id: club, operation: "set", event_id: event, mode: "scaffold", html: HTML, create: true, phase: "LIVE" }, context, client);
    expect(set.safe_summary).toContain("Phase LIVE");
  });
  test("the refusals of v3 reach the customer", async () => {
    const shown = (code: "VALIDATION_FAILED" | "CONFLICT", detail: string) =>
      (publicToolError(rc(), "https://mcp.comvenio.app", createConnectorError({ code, message: "x", detail, request_id: "r", retryable: false }), "write", ID).structuredContent as { detail?: string }).detail;
    for (const detail of ["scaffold_invalid: phase_mode", "scaffold_invalid: font; phase: POST_EVENT", "scaffold_invalid: kopf_r1; phase: LIVE",
      "custom_css_rejected: pattern; phase: PRE_EVENT", "custom_css_rejected: motion_flash; phase: LIVE"]) {
      expect(shown("VALIDATION_FAILED", detail), detail).toBe(detail);
    }
    expect(shown("VALIDATION_FAILED", "scaffold_invalid: font; phase: FESTTAG")).toBe("scaffold_invalid");
    for (const code of ["phase_scaffolds_exist", "scaffold_phases_unknown"]) expect(shown("CONFLICT", code)).toBe(code);
    const disabled = await upstream(503, "scaffold_phases_disabled");
    expect(disabled.code).toBe("CONFLICT");
    expect(disabled.nothing_written).toBe(true);
    const text = (publicToolError(rc(), "https://mcp.comvenio.app", disabled, "write", ID).content[0] as { text: string }).text;
    expect(text).toContain("Es wurde nichts geschrieben.");
    expect(publicReasonSentence("CONFLICT", "phase_scaffolds_exist", "de")).toContain("jede Phase einzeln");
  });
});
