// Contract event-seite-geruest v4 stage 3 (party comvenio-cli): § 5 files, assets and font cuts,
// § 6 E8 the menu card slot and its template, § 12 step 4 ("Alte CLI").
// - set and preview send the CLI's stage (3 or later: 6 since v5.1, event-page-scaffold-v5); assets go out only when the caller names them
//   (missing keeps the stored value, null empties), at most 16, names after the pattern of § 5.
// - The answers of set and preview name datei_verweise; show names the stored assets.
// - The slot kind event.speisekarte with { title?, bereich_id? } counts as one slot.
// - New operations of cai.event.35: the menu template (show, set, delete) and the design theme
//   of a file of the club storage (theme_take_over); routes exactly as in the services.
// - The refusals of stage 3 reach the customer with their fixed words and the place (`wo`).
import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import { storedWriteResult } from "../src/domain-runtime.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { countSlots, SCAFFOLD_WRITER_STAGE, slotPrecheck } from "../src/tools/event-plan/scaffold-count.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";

type Args = Parameters<typeof executeK8Operation>;
const ID = "cai.event.35.page_scaffold" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const row = "33333333-3333-4333-8333-333333333333";
const previewId = "55555555-5555-4555-8555-555555555555";
const file = "66666666-6666-4666-8666-666666666666";
const file2 = "77777777-7777-4777-8777-777777777777";
const area = "99999999-9999-4999-8999-999999999999";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const EVENT = `/events/${event}`;
const SCAFFOLD = `${EVENT}/page-scaffold`;
const TEMPLATE = `${EVENT}/menu-template`;
const THEME = `${EVENT}/design/thema`;
const ownEvent = { [`GET ${EVENT}`]: { id: event, title: "Sommerfest", club_id: club } };
const HTML = '<main><h1 data-slot="titel"></h1><img data-datei="wappen" alt="Wappen"></main>';
const SLOTS = { titel: { kind: "heading", config: { text: "Sommerfest 2027" } } };
const ASSETS = [{ name: "wappen", file_id: file }, { name: "textur", file_id: file2 }];
const VERWEISE = [
  { wo: "assets.wappen", file_id: file, typ: "bild" },
  { wo: "assets.textur", file_id: file2, typ: "bild" },
];
const stored = { id: row, event_id: event, mode: "scaffold", html: HTML, css: "", slots: SLOTS, assets: ASSETS, rules_version: 3, version: 4, warnings: [] };

function fakeClient(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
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

describe("rules_version from stage 3 on (v4 § 12 step 4)", () => {
  test("the CLI knows the forms of stage 3", () => {
    expect(SCAFFOLD_WRITER_STAGE).toBeGreaterThanOrEqual(3);
  });
  // v5.4 § 4.1: without formen_stand the connector sends 6, the stage before 7.
  test("set and preview send the CLI's stage", async () => {
    const set = await run(setBase, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect(set.requests.at(-1).body.rules_version).toBe(6);
    const preview = await run({ operation: "preview", event_id: event, html: HTML, slots: SLOTS }, { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: { preview_id: previewId, expires_at: null, url: null } });
    expect(preview.requests.at(-1).body.rules_version).toBe(6);
  });
});

describe("assets (v4 § 5)", () => {
  test("left out, the field is not sent and the stored value stays", async () => {
    const { requests } = await run(setBase, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect("assets" in requests.at(-1).body).toBe(false);
  });
  test("null empties, a list is sent as it is", async () => {
    const empty = await run({ ...setBase, assets: null }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect(empty.requests.at(-1).body.assets).toBeNull();
    const named = await run({ ...setBase, assets: ASSETS }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect(named.requests.at(-1).body.assets).toEqual(ASSETS);
    const preview = await run({ operation: "preview", event_id: event, html: HTML, slots: SLOTS, assets: ASSETS }, { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: { preview_id: previewId, expires_at: null, url: null } });
    expect(preview.requests.at(-1).body.assets).toEqual(ASSETS);
  });
  test("at most 16, names after the pattern, each name once, file ids as UUID", () => {
    const sixteen = Array.from({ length: 16 }, (_, i) => ({ name: `bild-${i}`, file_id: file }));
    expect(parse({ ...setBase, assets: sixteen }).success).toBe(true);
    expect(parse({ ...setBase, assets: [...sixteen, { name: "bild-x", file_id: file }] }).success).toBe(false);
    for (const name of ["a", "1bild", "Bild", "bild_x", "b".repeat(32), "bild x"]) {
      expect(parse({ ...setBase, assets: [{ name, file_id: file }] }).success, name).toBe(false);
    }
    expect(parse({ ...setBase, assets: [{ name: "ab", file_id: file }, { name: `a${"b".repeat(30)}`, file_id: file }] }).success).toBe(true);
    expect(parse({ ...setBase, assets: [{ name: "wappen", file_id: file }, { name: "wappen", file_id: file2 }] }).success).toBe(false);
    expect(parse({ ...setBase, assets: [{ name: "wappen", file_id: "nicht-uuid" }] }).success).toBe(false);
    expect(parse({ ...setBase, assets: [{ name: "wappen", file_id: file, url: "https://x" }] }).success).toBe(false);
  });
  test("show names the stored assets; set names datei_verweise", async () => {
    const shown = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: stored });
    expect(shown.result.scaffold.assets).toEqual(ASSETS);
    const written = await run({ ...setBase, assets: ASSETS }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: { ...stored, datei_verweise: VERWEISE } });
    expect(written.result.datei_verweise).toEqual(VERWEISE);
  });
  test("an older service without the fields answers as before", async () => {
    const { assets: _assets, ...older } = stored;
    const shown = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: older });
    expect(shown.result.scaffold.assets ?? null).toBeNull();
    expect(shown.result.datei_verweise ?? []).toEqual([]);
  });
  test("preview names datei_verweise; the kept result of a repeat keeps them, never the link", async () => {
    const answer = { preview_id: previewId, expires_at: "2026-12-10T10:00:00Z", url: "/club/x/event/y/public#t=geheim", datei_verweise: VERWEISE };
    const { result } = await run({ operation: "preview", event_id: event, html: HTML, slots: SLOTS, assets: ASSETS }, { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: answer });
    expect(result.datei_verweise).toEqual(VERWEISE);
    const kept = storedWriteResult(ID, "preview", result) as any;
    expect(kept.url).toBeNull();
    expect(kept.datei_verweise).toEqual(VERWEISE);
  });
});

describe("slot event.speisekarte (v4 § 6 E8)", () => {
  const html = '<main><h1 data-slot="titel"></h1><section data-slot="karte"></section></main>';
  test("taken with bereich_id and title, refused with any other key or form", () => {
    const ok = (config: unknown) => parse({ ...setBase, html, slots: { ...SLOTS, karte: { kind: "event.speisekarte", config } } }).success;
    expect(ok({ bereich_id: area })).toBe(true);
    expect(ok({ bereich_id: area, title: "Getränkekarte der Bar" })).toBe(true);
    expect(ok({})).toBe(true);
    expect(ok(undefined)).toBe(true);
    expect(ok({ bereich_id: "zelt" })).toBe(false);
    expect(ok({ title: "x".repeat(81) })).toBe(false);
    expect(ok({ menu_id: area })).toBe(false);
    // In the list form of show, too.
    expect(parse({ ...setBase, html, slots: [{ name: "titel", ...SLOTS.titel }, { name: "karte", kind: "event.speisekarte", config: { bereich_id: area } }] }).success).toBe(true);
  });
  test("counts as one slot where its element stands", () => {
    const counted = countSlots(html, { ...SLOTS, karte: { kind: "event.speisekarte", config: { bereich_id: area } } });
    expect(counted.main).toEqual(["titel", "karte"]);
    expect(counted.total).toBe(2);
    const inView = '<main><h1 data-slot="titel"></h1></main><section data-cv-ansicht="karte"><div data-slot="karte"></div></section>';
    const parts = countSlots(inView, { ...SLOTS, karte: { kind: "event.speisekarte", config: {} } });
    expect(parts.parts).toEqual([{ kind: "ansicht", name: "karte", keys: ["karte"] }]);
    // 60 slots in the main skeleton including the card are not refused before the call.
    const many = Object.fromEntries(Array.from({ length: 59 }, (_, i) => [`s${i}`, { kind: "heading", config: {} }]));
    const body = `<main>${Object.keys(many).map((k) => `<p data-slot="${k}"></p>`).join("")}<div data-slot="karte"></div></main>`;
    expect(slotPrecheck({ html: body, slots: { ...many, karte: { kind: "event.speisekarte" } }, header: null })).toBeNull();
  });
  test("show reads the slot back with its config", async () => {
    const slots = { karte: { kind: "event.speisekarte", config: { bereich_id: area, title: "Karte" } } };
    const { result } = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: { ...stored, html, slots } });
    expect(result.scaffold.slots).toEqual([{ name: "karte", kind: "event.speisekarte", config: { bereich_id: area, title: "Karte" } }]);
  });
});

describe("new operations: routes, risk and scopes follow the services", () => {
  const cases: Array<[string, string, string, string, string]> = [
    ["menu_template_show", "GET", "/events/{event_id}/menu-template", "read", "event.read"],
    ["menu_template_set", "PUT", "/events/{event_id}/menu-template", "critical_write", "event.write"],
    ["menu_template_delete", "DELETE", "/events/{event_id}/menu-template", "critical_write", "event.write"],
    ["theme_take_over", "POST", "/events/{event_id}/design/thema", "critical_write", "event.write"],
  ];
  for (const [operation, method, path, risk, scope] of cases) {
    test(`${operation}: ${method} ${path}`, () => {
      const definition = K8_ACTION_DEFINITIONS[ID].operations[operation]!;
      expect(definition).toBeDefined();
      expect(definition.risk_class).toBe(risk as never);
      expect(definition.required_scopes).toEqual([scope] as never);
      expect(definition.permission_policy.all_of).toEqual(["manage_events"]);
      expect(definition.backend_routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/events/{event_id}", purpose: "preflight" });
      expect(definition.backend_routes.at(-1)).toMatchObject({ method, service: "event", normalized_path_template: path });
      if (risk === "critical_write") {
        expect(definition.external_effect).toBe("comvenio_public");
        expect(definition.execution_gate).toBe("event_confirmation");
      }
    });
  }
  test("the inputs take exactly the event and, to write, one file id", () => {
    expect(parse({ operation: "menu_template_set", event_id: event, file_id: file }).success).toBe(true);
    expect(parse({ operation: "menu_template_set", event_id: event }).success).toBe(false);
    expect(parse({ operation: "menu_template_set", event_id: event, file_id: file, html: "<p></p>" }).success).toBe(false);
    expect(parse({ operation: "menu_template_show", event_id: event }).success).toBe(true);
    expect(parse({ operation: "menu_template_delete", event_id: event }).success).toBe(true);
    expect(parse({ operation: "theme_take_over", event_id: event, file_id: file }).success).toBe(true);
    expect(parse({ operation: "theme_take_over", event_id: event, file_id: "x" }).success).toBe(false);
  });
});

const TEMPLATE_ROW = {
  file_id: file, sha256: "a".repeat(64), html: '<ul data-karte-liste=""><li data-karte-position=""></li></ul>', css: "",
  slots: {}, rules_version: 7, updated_at: "2026-12-09T10:00:00Z", warnings: [],
};

describe("menu template (event-service PUT/GET/DELETE /events/{id}/menu-template)", () => {
  test("set sends only the file id and answers the checked copy", async () => {
    const { result, requests } = await run({ operation: "menu_template_set", event_id: event, file_id: file }, { ...ownEvent, [`PUT ${TEMPLATE}`]: TEMPLATE_ROW });
    expect(requests[0]).toMatchObject({ method: "GET", path: EVENT });
    expect(requests.at(-1)).toMatchObject({ method: "PUT", service: "event", path: TEMPLATE, body: { file_id: file } });
    expect(result.menu_template).toMatchObject({ file_id: file, sha256: "a".repeat(64), rules_version: 7 });
  });
  test("show answers the copy, or null when there is none", async () => {
    const shown = await run({ operation: "menu_template_show", event_id: event }, { ...ownEvent, [`GET ${TEMPLATE}`]: TEMPLATE_ROW });
    expect(shown.result.menu_template.file_id).toBe(file);
    const none = createConnectorError({ code: "NOT_FOUND", message: "x", detail: "menu_template_not_found", request_id: "r", retryable: false });
    const empty = await run({ operation: "menu_template_show", event_id: event }, { ...ownEvent, [`GET ${TEMPLATE}`]: none });
    expect(empty.result).toBeNull();
  });
  test("delete answers that the copy is gone and the file stays", async () => {
    const { result, requests } = await run({ operation: "menu_template_delete", event_id: event }, { ...ownEvent, [`DELETE ${TEMPLATE}`]: null });
    expect(requests.at(-1)).toMatchObject({ method: "DELETE", path: TEMPLATE });
    expect(result).toMatchObject({ deleted: true });
    expect(String(result.hint)).toContain("Vereinsablage");
  });
  test("a 409 version_conflict of two first takeovers names its own reason", async () => {
    const conflict = createConnectorError({ code: "CONFLICT", message: "x", detail: "version_conflict", request_id: "r", retryable: false });
    const input = K8_ACTION_SCHEMAS[ID].input.parse({ club_id: club, operation: "menu_template_set", event_id: event, file_id: file }) as Args[2];
    const { client } = fakeClient({ ...ownEvent, [`PUT ${TEMPLATE}`]: conflict });
    const error = await executeK8Operation(ID, "menu_template_set", input, context, client).then(() => null, (e) => e);
    expect(error?.detail).toBe("menu_template_version_conflict");
  });
});

describe("design theme of the club storage (event-service POST /events/{id}/design/thema)", () => {
  const THEME_ROW = {
    id: row, event_id: event, club_id: club, name: "Design-Thema", css_vars: {},
    thema: { file_id: file, sha256: "b".repeat(64), uebernommen_at: "2026-12-09T10:00:00Z", farben: { primary: "#b3122e" }, schriften: null, css: ".x{color:red}" },
    created_by: row, created_at: "2026-12-09T10:00:00Z",
  };
  test("sends only the file id and answers the stored copy", async () => {
    const { result, requests } = await run({ operation: "theme_take_over", event_id: event, file_id: file }, { ...ownEvent, [`POST ${THEME}`]: THEME_ROW });
    expect(requests.at(-1)).toMatchObject({ method: "POST", service: "event", path: THEME, body: { file_id: file } });
    expect(result.thema).toMatchObject({ file_id: file, sha256: "b".repeat(64), farben: [{ name: "primary", wert: "#b3122e" }], schriften: null });
    expect(String(result.hint)).toContain("erneut");
  });
});

describe("confirmation preview of the new writes", () => {
  const definition = K8_ACTION_DEFINITIONS[ID];
  const preview = async (operation: string, extra: Record<string, unknown> = {}) => {
    const { client } = fakeClient(ownEvent);
    return buildEventPreview(definition, definition.operations[operation]!, { club_id: club, operation, event_id: event, ...extra }, context, client);
  };
  test("menu_template_set says the copy is taken over and the mandatory fields come from the data", async () => {
    const shown = await preview("menu_template_set", { file_id: file });
    expect(shown.safe_summary).toContain("Kartenvorlage");
    expect(shown.safe_summary).not.toContain("Gerüst wird gelöscht");
  });
  test("menu_template_delete says the file stays in the club storage", async () => {
    expect((await preview("menu_template_delete")).safe_summary).toContain("Vereinsablage");
  });
  test("theme_take_over says a later change of the file needs a new takeover", async () => {
    const shown = await preview("theme_take_over", { file_id: file });
    expect(shown.safe_summary).toContain("Design-Thema");
    expect(shown.safe_summary).not.toContain("Gerüst wird gelöscht");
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
    await client.request({ method: "PUT", service: "event", path: TEMPLATE, context: rc(), body: {} });
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}
type Code = "VALIDATION_FAILED" | "CONFLICT" | "NOT_FOUND";
const shownDetail = (code: Code, detail: string, actionId: string = ID) =>
  (publicToolError(rc(), "https://mcp.comvenio.app", createConnectorError({ code, message: "x", detail, request_id: "r", retryable: false }), "write", actionId).structuredContent as { detail?: string }).detail;

describe("refusals of stage 3 reach the customer", () => {
  // content-service vereinsablage (dateien-schnittstelle § 1), in the order of the check.
  const FILE_REASONS = ["datei_fremd", "datei_nicht_fertig", "datei_privat", "datei_ordner", "datei_typ", "datei_zu_gross",
    "video_format", "video_dauer", "untertitel_format", "inhalt_format"];
  test("scaffold_invalid: <grund>; wo: <ort> passes with the place of the skeleton, also behind a phase", () => {
    for (const reason of FILE_REASONS) {
      for (const place of ["assets.textur", "slots.hero", "slots.film.poster", "slots.film.untertitel", "html.img", "fonts.heading", "fonts.body", "kopf.slots.logo", "kopf.html.img", "thema"]) {
        const detail = `scaffold_invalid: ${reason}; wo: ${place}`;
        expect(shownDetail("VALIDATION_FAILED", detail), detail).toBe(detail);
      }
    }
    expect(shownDetail("VALIDATION_FAILED", "scaffold_invalid: datei_privat; wo: slots.hero; phase: LIVE")).toBe("scaffold_invalid: datei_privat; wo: slots.hero; phase: LIVE");
  });
  test("an unknown reason or a place of another form is cut to the code", () => {
    for (const detail of [
      "scaffold_invalid: datei_geheim; wo: assets.textur",
      "scaffold_invalid: datei_privat; wo: assets.Max Mustermann",
      "scaffold_invalid: datei_privat; wo: https://example.org/x",
      "scaffold_invalid: datei_privat; wo: slots.hero; phase: MORGEN",
      "scaffold_invalid: datei_privat; wo: fonts.titel",
      `scaffold_invalid: datei_privat; wo: assets.${"a".repeat(40)}`,
    ]) expect(shownDetail("VALIDATION_FAILED", detail), detail).toBe("scaffold_invalid");
  });
  test("the fixed reasons of stage 3 pass, the skeleton ones also behind a phase", () => {
    for (const reason of ["img_src", "v4_stufe", "asset_form", "asset_unbekannt"]) {
      expect(shownDetail("VALIDATION_FAILED", `scaffold_invalid: ${reason}`), reason).toBe(`scaffold_invalid: ${reason}`);
      expect(shownDetail("VALIDATION_FAILED", `scaffold_invalid: ${reason}; phase: PRE_EVENT`), reason).toBe(`scaffold_invalid: ${reason}; phase: PRE_EVENT`);
    }
    for (const reason of ["thema_form", "thema_farbe", "thema_schrift"]) {
      expect(shownDetail("VALIDATION_FAILED", `scaffold_invalid: ${reason}`), reason).toBe(`scaffold_invalid: ${reason}`);
    }
  });
  test("the menu template's refusals pass: club-service kartenvorlage_<grund>, event-service kartenvorlage_invalid", () => {
    for (const reason of ["format", "pflicht_fehlt", "pflicht_doppelt", "pflicht_ort", "pflicht_verborgen", "liste", "marker", "vokabular", "datenanker", "slot_art", "slots"]) {
      const detail = `scaffold_invalid: kartenvorlage_${reason}`;
      expect(shownDetail("VALIDATION_FAILED", detail), detail).toBe(detail);
    }
    for (const reason of ["datei_fremd", "datei_nicht_fertig", "datei_privat", "datei_ordner", "datei_typ", "datei_zu_gross", "inhalt_format", "format", "size"]) {
      const detail = `kartenvorlage_invalid: ${reason}`;
      expect(shownDetail("VALIDATION_FAILED", detail), detail).toBe(detail);
    }
    expect(shownDetail("VALIDATION_FAILED", "kartenvorlage_invalid: geheim")).toBe("kartenvorlage_invalid");
    expect(publicReasonSentence("VALIDATION_FAILED", "scaffold_invalid: kartenvorlage_pflicht_fehlt", "de")).toContain("Pflicht");
    expect(publicReasonSentence("VALIDATION_FAILED", "scaffold_invalid: kartenvorlage_pflicht_fehlt", "en")).toContain("mandatory");
    expect(publicReasonSentence("VALIDATION_FAILED", "scaffold_invalid: img_src", "de")).toContain("data-datei");
    expect(publicReasonSentence("VALIDATION_FAILED", "scaffold_invalid: v4_stufe", "de")).toBeTruthy();
  });
  test("503 file_check_unavailable of the menu template says nothing was written", async () => {
    const error = await upstream(503, "file_check_unavailable");
    expect(error.code).toBe("CONFLICT");
    expect(error.nothing_written).toBe(true);
    expect(shownDetail("CONFLICT", "menu_template_version_conflict")).toBe("menu_template_version_conflict");
    expect(publicReasonSentence("CONFLICT", "menu_template_version_conflict", "de")).toBeTruthy();
  });
  test("404 menu_template_not_found and stufe_aus pass only for cai.event.35", () => {
    expect(shownDetail("NOT_FOUND", "menu_template_not_found")).toBe("menu_template_not_found");
    expect(shownDetail("NOT_FOUND", "stufe_aus")).toBe("stufe_aus");
    // Like scaffold_not_found: no sentence of its own, so another action never shows the reason.
    expect(shownDetail("NOT_FOUND", "menu_template_not_found", "cai.event.02.show")).toBeUndefined();
    expect(shownDetail("NOT_FOUND", "stufe_aus", "cai.event.02.show")).toBeUndefined();
  });
});

describe("the event tool set keeps the reviewed 404 of the menu template", () => {
  const snapshot = (): CapabilitySnapshot => ({
    subject_id: "44444444-4444-4444-8444-444444444444", member_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", club_id: club, department_ids: [],
    permissions: { manage_events: true, view_events: true },
    sources: [{ permission_key: "manage_events", allowed: true, scope: "club", department_id: null, assignment_type: "direct" }],
    capability_version: "A".repeat(43), generated_at: new Date().toISOString(), observed_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString(),
  });
  test("delete without a template and a write before stage 3 keep their reason; another 404 stays bare", async () => {
    const cases: Array<[Record<string, unknown>, string, string | undefined]> = [
      [{ operation: "menu_template_delete" }, "menu_template_not_found", "menu_template_not_found"],
      [{ operation: "menu_template_set", file_id: file }, "stufe_aus", "stufe_aus"],
      [{ operation: "menu_template_delete" }, "Event not found", undefined],
    ];
    for (const [input, detail, kept] of cases) {
      const sets = createK8ToolSets({
        client: {
          request: async (r: any) => {
            if (r.path === EVENT) return { id: event, club_id: club };
            throw createConnectorError({ code: "NOT_FOUND", message: "x", detail, request_id: "r", retryable: false });
          },
        } as never,
        // The confirmed write runs at once here; the confirmation itself is tested elsewhere.
        write_safety: { execute: async (_request: unknown, mutation: () => Promise<unknown>) => mutation() } as never,
        event_confirmation: { confirmOrPreview: async (_request: unknown, confirmed: () => Promise<unknown>) => confirmed() } as never,
      });
      const error = await sets.event.execute({ action_id: ID, input: { club_id: club, event_id: event, ...input }, context: { ...rc(), capability_version: "A".repeat(43) }, capability_snapshot: snapshot() }).then(() => null, (e) => e);
      expect(error?.code, detail).toBe("NOT_FOUND");
      expect(error?.detail, detail).toBe(kept);
    }
  });
});
