// Contract event-seite-geruest v5.6 § 1.2, § 1.3 (party comvenio-cli): the platform block event.powered is
// writer stage 8. The schema takes it with the empty forms (config missing, null, {}), never with a key;
// show → set → preview runs with the service's answer {}; formen_stand and formen_stand_noetig reach 8;
// show names 7 for a video only and 8 for event.powered; without formen_stand the connector sends 6.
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

const POWERED_HTML = '<main><h1 data-slot="titel"></h1><footer><span data-slot="p"></span></footer></main>';
const POWERED_SLOTS = { titel: { kind: "heading", config: { text: "Gründungsfest" } }, p: { kind: "event.powered", config: {} } };
const poweredStored = { ...plainStored, html: POWERED_HTML, slots: POWERED_SLOTS, rules_version: 8 };

describe("event.powered (v5.6 § 1.2, § 1.3)", () => {
  test("the CLI knows the forms of writer stage 8 (and 9 since event-copy v1)", () => {
    expect(SCAFFOLD_WRITER_STAGE).toBeGreaterThanOrEqual(8);
  });
  test("the schema takes event.powered with config missing, null or {}, never with a key", () => {
    for (const p of [{ kind: "event.powered" }, { kind: "event.powered", config: null }, { kind: "event.powered", config: {} }]) {
      expect(parse({ ...setBase, html: POWERED_HTML, slots: { ...PLAIN_SLOTS, p } }).success, JSON.stringify(p)).toBe(true);
    }
    for (const config of [{ title: "x" }, { href: "https://x.example" }]) {
      expect(parse({ ...setBase, html: POWERED_HTML, slots: { ...PLAIN_SLOTS, p: { kind: "event.powered", config } } }).success).toBe(false);
    }
    expect(parse({ ...setBase, html: POWERED_HTML, slots: { ...PLAIN_SLOTS, p: { kind: "event.powered_x" } } }).success).toBe(false);
  });
  test("show → set → preview with the service's answer {} and formen_stand 8", async () => {
    const shown = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: poweredStored });
    expect(shown.result.formen_stand_noetig).toBe(8);
    const set = await run({ ...setBase, html: POWERED_HTML, slots: shown.result.scaffold.slots, formen_stand: 8 }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: poweredStored });
    expect(set.requests.at(-1).body.slots.p).toEqual({ kind: "event.powered", config: {} });
    expect(set.requests.at(-1).body.rules_version).toBe(8);
    const preview = await run({ ...previewBase, html: POWERED_HTML, slots: shown.result.scaffold.slots, formen_stand: 8 }, { ...ownEvent, [`POST ${SCAFFOLD}/preview`]: previewAnswer });
    expect(preview.requests.at(-1).body.rules_version).toBe(8);
  });
  test("formen_stand reaches 8 (9 since event-copy v1, 10 since publication v2, 11 is refused); without it 6 as before", async () => {
    expect(parse({ ...setBase, formen_stand: 8 }).success).toBe(true);
    expect(parse({ ...setBase, formen_stand: 11 }).success).toBe(false);
    const plain = await run({ ...setBase, html: PLAIN_HTML, slots: PLAIN_SLOTS }, { ...ownEvent, [`PUT ${SCAFFOLD}`]: plainStored });
    expect(plain.requests.at(-1).body.rules_version).toBe(6);
  });
  test("show names 7 for a video only, 8 for event.powered, 8 for both", async () => {
    const video = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: stored });
    expect(video.result.formen_stand_noetig).toBe(7);
    const beide = await run({ operation: "show", event_id: event }, { ...ownEvent, [`GET ${SCAFFOLD}`]: { ...stored, slots: { ...SLOTS, p: { kind: "event.powered", config: {} } } } });
    expect(beide.result.formen_stand_noetig).toBe(8);
  });
  test("event.powered stays out of the header (kopf_slot_kind)", () => {
    const header = { html: '<header><span data-slot="p"></span></header>', slots: { p: { kind: "event.powered" } } };
    expect(parse({ ...setBase, html: PLAIN_HTML, slots: PLAIN_SLOTS, header }).success).toBe(false);
  });
});

const rc = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
  subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});
const shownDetail = (detail: string) =>
  (publicToolError(rc(), "https://mcp.comvenio.app", createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail, request_id: "r", retryable: false }), "write", ID).structuredContent as { detail?: string }).detail;

describe("the refusal slot_platz reaches the customer (v5.6 § 1.1)", () => {
  test("422 scaffold_invalid: slot_platz names its reason, also behind a phase, with a sentence", () => {
    const detail = "scaffold_invalid: slot_platz";
    expect(shownDetail(detail)).toBe(detail);
    expect(shownDetail(`${detail}; phase: LIVE`)).toBe(`${detail}; phase: LIVE`);
    expect(publicReasonSentence("VALIDATION_FAILED", detail, "de")).toContain("event.powered");
    expect(publicReasonSentence("VALIDATION_FAILED", detail, "en")).toContain("event.powered");
  });
});
