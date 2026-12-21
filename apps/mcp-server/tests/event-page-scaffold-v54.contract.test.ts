// Contract event-seite-geruest v5.4 (§ 1, § 2, § 4.1, § 5 Nr. 4, § 6 comvenio-cli) and v5.4.1 § 3
// (party comvenio-cli): the writer stage 7 and who sends it.
// - The input of set and preview takes formen_stand (0 to 7); the connector sends
//   rules_version = min(formen_stand, SCAFFOLD_WRITER_STAGE), without formen_stand 6 as before.
//   SCAFFOLD_WRITER_STAGE is 7. The rules_version of an answer never goes back.
// - The slot kind video (v4 § 4) with poster, subtitles, a description longer than 80 characters
//   and autostart; video_x is refused; video stays out of the header.
// - show names the writer stage a stored skeleton needs when it holds a form of stage 7.
// - The refusals of v5.4 § 4 and v5.4.1 § 3 reach the customer with their fixed words.
import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { SCAFFOLD_WRITER_STAGE } from "../src/tools/event-plan/scaffold-count.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const ID = "cai.event.35.page_scaffold" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const row = "33333333-3333-4333-8333-333333333333";
const previewId = "55555555-5555-4555-8555-555555555555";
const film = "66666666-6666-4666-8666-666666666666";
const poster = "77777777-7777-4777-8777-777777777777";
const vtt = "88888888-8888-4888-8888-888888888888";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const EVENT = `/events/${event}`;
const SCAFFOLD = `${EVENT}/page-scaffold`;
const ownEvent = { [`GET ${EVENT}`]: { id: event, title: "Gründungsfest", club_id: club } };
const LONG = "Der Festzug zieht mit Musikkapelle und Fahnenabordnungen vom Dorfplatz durch die Hauptstraße bis ins Festzelt.";
const VIDEO = { kind: "video", config: { file_id: film, poster_file_id: poster, untertitel_file_id: vtt, beschreibung: LONG, selbststart: true } };
const HTML = '<main><h1 data-slot="titel"></h1><div data-slot="film"></div></main>';
const SLOTS = { titel: { kind: "heading", config: { text: "Gründungsfest" } }, film: VIDEO };
const PLAIN_HTML = '<main><h1 data-slot="titel"></h1></main>';
const PLAIN_SLOTS = { titel: { kind: "heading", config: { text: "Gründungsfest" } } };
const HEADER = {
  html: '<header data-nav-leiste="unten" data-nav-leiste-breite="800"><nav data-slot="nav"><a data-nav-link="verein">Verein</a><a href="#plan" data-nav-scheibe>Lageplan</a></nav></header>',
  slots: { nav: { kind: "nav" } },
};
const stored = { id: row, event_id: event, mode: "scaffold", html: HTML, css: "", slots: SLOTS, rules_version: 7, version: 4, warnings: [] };
const plainStored = { id: row, event_id: event, mode: "scaffold", html: PLAIN_HTML, css: "", slots: PLAIN_SLOTS, rules_version: 6, version: 4, warnings: [] };
const previewAnswer = { preview_id: previewId, expires_at: null, url: null };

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
const previewBase = { operation: "preview", event_id: event, html: HTML, slots: SLOTS };

describe("formen_stand and the writer stage (v5.4 § 4.1)", () => {
  test("the CLI knows the forms of writer stage 7 (and since v5.6 of 8)", () => {
    expect(SCAFFOLD_WRITER_STAGE).toBeGreaterThanOrEqual(7);
  });
  test("without formen_stand set and preview send 6, as before", async () => {
    const set = await run({ ...setBase, html: PLAIN_HTML, slots: PLAIN_SLOTS }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: plainStored });
    expect(set.requests.at(-1).body.rules_version).toBe(6);
    expect("formen_stand" in set.requests.at(-1).body).toBe(false);
    const preview = await run({ ...previewBase, html: PLAIN_HTML, slots: PLAIN_SLOTS }, { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: previewAnswer });
    expect(preview.requests.at(-1).body.rules_version).toBe(6);
  });
  test("with formen_stand 7 they send 7; a lower formen_stand is sent as it is", async () => {
    const set = await run({ ...setBase, formen_stand: 7 }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect(set.requests.at(-1).body.rules_version).toBe(7);
    expect("formen_stand" in set.requests.at(-1).body).toBe(false);
    const preview = await run({ ...previewBase, formen_stand: 7 }, { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: previewAnswer });
    expect(preview.requests.at(-1).body.rules_version).toBe(7);
    for (const stage of [0, 3, 4, 6]) {
      const lower = await run({ ...setBase, html: PLAIN_HTML, slots: PLAIN_SLOTS, formen_stand: stage }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: plainStored });
      expect(lower.requests.at(-1).body.rules_version, String(stage)).toBe(stage);
    }
  });
  test("the schema refuses formen_stand outside 0 to 10 (publication v2) and a rules_version of its own", () => {
    for (const value of [11, -1, 6.5, "7", null]) {
      expect(parse({ ...setBase, formen_stand: value }).success, String(value)).toBe(false);
      expect(parse({ ...previewBase, formen_stand: value }).success, String(value)).toBe(false);
    }
    expect(parse({ ...setBase, formen_stand: 0 }).success).toBe(true);
    expect(parse({ ...setBase, rules_version: 7 }).success).toBe(false);
    expect(parse({ operation: "mode", event_id: event, mode: "studio", expected_etag: `${row}:4`, formen_stand: 7 }).success).toBe(false);
  });
  test("the rules_version of an answer never becomes formen_stand", async () => {
    const shown = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: stored });
    expect(shown.result.scaffold.rules_version).toBe(7);
    const again = await run({ ...setBase, slots: shown.result.scaffold.slots }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect(again.requests.at(-1).body.rules_version).toBe(6);
  });
  test("old caller, new connector, stored video: set without video and without formen_stand gets 409, nothing else is sent", async () => {
    const conflict = createConnectorError({ code: "CONFLICT", message: "x", detail: "scaffold_neuere_formen", request_id: "r", retryable: false });
    const input = K8_ACTION_SCHEMAS[ID].input.parse({ club_id: club, ...setBase, html: PLAIN_HTML, slots: PLAIN_SLOTS }) as Args[2];
    const { client, requests } = fakeClient({ ...ownEvent, [`PUT ${SCAFFOLD}`]: conflict });
    let caught: unknown;
    try {
      await executeK8Operation(ID, "set", input, context, client);
    } catch (error) {
      caught = error;
    }
    expect(isConnectorError(caught) && (caught as { detail?: string }).detail).toBe("scaffold_neuere_formen");
    const puts = requests.filter((r) => r.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(puts[0].body.rules_version).toBe(6);
  });
});

describe("slot kind video (v4 § 4, v5.4 § 5 Nr. 4)", () => {
  test("show → set → preview with formen_stand 7, poster, subtitles, a long description and autostart", async () => {
    expect(LONG.length).toBeGreaterThan(80);
    const shown = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: stored });
    const film = shown.result.scaffold.slots.find((slot: any) => slot.name === "film");
    expect(film).toEqual({ name: "film", ...VIDEO });
    const set = await run({ ...setBase, slots: shown.result.scaffold.slots, formen_stand: 7 }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: stored });
    expect(set.requests.at(-1).body.slots.film).toEqual(VIDEO);
    expect(set.requests.at(-1).body.rules_version).toBe(7);
    const preview = await run({ ...previewBase, slots: shown.result.scaffold.slots, formen_stand: 7 }, { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: previewAnswer });
    expect(preview.requests.at(-1).body.slots.film).toEqual(VIDEO);
    expect(preview.requests.at(-1).body.rules_version).toBe(7);
  });
  test("the schema takes video with file_id and poster_file_id, the rest optional", () => {
    expect(parse({ ...setBase, slots: { film: { kind: "video", config: { file_id: film, poster_file_id: poster } } } }).success).toBe(true);
    expect(parse({ ...setBase, slots: { film: { kind: "video", config: { file_id: film } } } }).success).toBe(false);
    expect(parse({ ...setBase, slots: { film: { kind: "video", config: { poster_file_id: poster } } } }).success).toBe(false);
    expect(parse({ ...setBase, slots: { film: { kind: "video", config: { file_id: "nicht-uuid", poster_file_id: poster } } } }).success).toBe(false);
    expect(parse({ ...setBase, slots: { film: { kind: "video", config: { file_id: film, poster_file_id: poster, untertitel_file_id: "x" } } } }).success).toBe(false);
    expect(parse({ ...setBase, slots: { film: { kind: "video", config: { file_id: film, poster_file_id: poster, selbststart: "ja" } } } }).success).toBe(false);
    expect(parse({ ...setBase, slots: { film: { kind: "video", config: { file_id: film, poster_file_id: poster, url: "https://x" } } } }).success).toBe(false);
    expect(parse({ ...setBase, slots: [{ name: "film", ...VIDEO }] }).success).toBe(true);
  });
  test("video_x and event.video are no slot kinds", () => {
    for (const kind of ["video_x", "event.video"]) {
      expect(parse({ ...setBase, slots: { film: { kind, config: VIDEO.config } } }).success, kind).toBe(false);
    }
  });
  test("video stays out of the header (v5.4 § 2: kopf_slot_kind)", () => {
    expect(parse({ ...setBase, header: { html: HEADER.html, slots: { nav: { kind: "nav" }, film: VIDEO } } }).success).toBe(false);
  });
  test("the header takes data-nav-leiste, data-nav-leiste-breite and data-nav-scheibe as markup", async () => {
    const { requests } = await run({ ...setBase, header: HEADER, formen_stand: 7 }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: { ...stored, header: HEADER } });
    expect(requests.at(-1).body.header.html).toBe(HEADER.html);
    expect(requests.at(-1).body.rules_version).toBe(7);
  });
});

describe("show names the writer stage a stored skeleton needs (v5.4 § 4.1)", () => {
  test("a stored video names 7", async () => {
    const shown = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: stored });
    expect(shown.result.formen_stand_noetig).toBe(7);
  });
  test("a stored bottom bar or target disc in the header names 7", async () => {
    for (const html of [
      '<header data-nav-leiste="unten"><nav data-slot="nav"></nav></header>',
      '<header><nav data-slot="nav"><a data-nav-scheibe>Plan</a></nav></header>',
      '<header data-nav-leiste-breite="900"><nav data-slot="nav"></nav></header>',
    ]) {
      const shown = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: { ...plainStored, header: { html, slots: { nav: { kind: "nav" } } } } });
      expect(shown.result.formen_stand_noetig, html).toBe(7);
    }
  });
  test("a bar in the rich text of a text slot names 7", async () => {
    const slots = { ...PLAIN_SLOTS, info: { kind: "text", config: { content: '<p data-nav-leiste="unten">x</p>' } } };
    const shown = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: { ...plainStored, slots } });
    expect(shown.result.formen_stand_noetig).toBe(7);
  });
  test("without a form of stage 7 the field is not there; look-alikes do not count", async () => {
    const plain = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: plainStored });
    expect("formen_stand_noetig" in plain.result).toBe(false);
    const alike = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: { ...plainStored, html: '<main data-nav-leisten="x"><a data-nav-link="verein"></a></main>' } });
    expect("formen_stand_noetig" in alike.result).toBe(false);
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

describe("refusals of v5.4 § 4 and v5.4.1 § 3 reach the customer", () => {
  test("409 scaffold_formen_verloren: a conflict with its sentence in both languages", async () => {
    const error = await upstream(409, "scaffold_formen_verloren");
    expect(error.code).toBe("CONFLICT");
    expect(shownDetail("CONFLICT", "scaffold_formen_verloren")).toBe("scaffold_formen_verloren");
    expect(publicReasonSentence("CONFLICT", "scaffold_formen_verloren", "de")).toContain("nichts geschrieben");
    expect(publicReasonSentence("CONFLICT", "scaffold_formen_verloren", "en")).toContain("Nothing was written");
  });
  for (const reason of ["stufe", "nav_leiste"]) {
    test(`422 scaffold_invalid: ${reason} names its reason, also behind a phase`, async () => {
      const detail = `scaffold_invalid: ${reason}`;
      const error = await upstream(422, detail);
      expect(error.code).toBe("VALIDATION_FAILED");
      expect(shownDetail("VALIDATION_FAILED", detail)).toBe(detail);
      expect(shownDetail("VALIDATION_FAILED", `${detail}; phase: LIVE`)).toBe(`${detail}; phase: LIVE`);
      expect(publicReasonSentence("VALIDATION_FAILED", detail, "de")).toBeTruthy();
      expect(publicReasonSentence("VALIDATION_FAILED", detail, "en")).toBeTruthy();
    });
  }
});
