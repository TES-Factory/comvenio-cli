// Contract event-copy v1 (Entwurf 4, accepted by Tom 2026-12-11, DEV only), party comvenio-cli (§ 5, § 1.4, § 8):
// cai.event.23.copy_set_reset keys / list / set with the check before sending and the visibility notice /
// reset over …/zuruecksetzen; the refusals of the services; cai.club.41.event_copy_defaults (club stage);
// the copy slot event.copy in the page skeleton with writer stage 9; the documentation of § 5.5.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { CapabilitySnapshot } from "@comvenio/auth";
import { createConnectorError, EVENT_COPY_ENTRIES, isConnectorError, publicReasonSentence, type RequestContext } from "@comvenio/connector-contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { availableIn, domainToolName } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { PUBLIC_TOOL_ERROR_OUTPUT_SCHEMA } from "../src/public-error-output.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { neededWriterStage, SCAFFOLD_WRITER_STAGE } from "../src/tools/event-plan/scaffold-count.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
type Args = Parameters<typeof executeK8Operation>;
const COPY = "cai.event.23.copy_set_reset" as const;
const CLUB = "cai.club.41.event_copy_defaults" as const;
const SCAFFOLD_ID = "cai.event.35.page_scaffold" as const;

// Test identifiers, not real ones.
const club = "a1a1a1a1-1111-4111-8111-111111111111";
const otherClub = "a2a2a2a2-2222-4222-8222-222222222222";
const event = "b1b1b1b1-1111-4111-8111-111111111111";
const foreign = "b3b3b3b3-3333-4333-8333-333333333333";
const root = "b4b4b4b4-4444-4444-8444-444444444444";
const subject = "d1d1d1d1-1111-4111-8111-111111111111";
const k8Context = { club_id: club, subject_id: subject, request_id: "synthetic" } as Args[3];
const EVENT = `/events/${event}`;
const HUB_COPY = `${EVENT}/public-hub-copy`;

function fakeClient(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path === EVENT) return { id: event, club_id: club, title: "Gründungsfest" };
      if (r.method === "GET" && r.path === `/events/${foreign}`) return { id: foreign, club_id: otherClub, title: "Fremdes Fest" };
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      if (typeof answer === "function") return (answer as (request: any) => unknown)(r);
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (id: typeof COPY | typeof CLUB | typeof SCAFFOLD_ID, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[id].input.safeParse({ club_id: club, ...raw });
async function run(id: typeof COPY | typeof CLUB | typeof SCAFFOLD_ID, raw: Record<string, unknown>, answers: Record<string, unknown> = {}) {
  const input = K8_ACTION_SCHEMAS[id].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const outcome: { value?: any; error?: any } = await executeK8Operation(id, raw.operation as string, input, k8Context, client).then((value) => ({ value }), (error) => ({ error }));
  if (outcome.value !== undefined) expect(K8_ACTION_SCHEMAS[id].output.safeParse(outcome.value).success).toBe(true);
  return { ...outcome, requests };
}
const rc = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
  subject_id: subject, oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});
const shown = (error: unknown, actionId: string = COPY) => publicToolError(rc(), "https://mcp.comvenio.app", error, "write", actionId);
const refused = (detail: string) => createConnectorError({ code: "VALIDATION_FAILED", message: "refused", request_id: "synthetic", retryable: false, detail });

describe("§ 5.1-5.3: the operations of cai.event.23", () => {
  test("keys (local), list, set, reset over zuruecksetzen; every write reads the event of the club first", () => {
    const ops = K8_ACTION_DEFINITIONS[COPY].operations;
    expect(Object.keys(ops)).toEqual(["keys", "list", "set", "reset"]);
    const routes = (name: string) => ops[name]!.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template} ${r.purpose}`);
    expect(ops.keys!.risk_class).toBe("read");
    expect(routes("keys").every((line) => line.includes(" connector "))).toBe(true);
    expect(ops.list!.risk_class).toBe("read");
    expect(ops.list!.permission_policy.all_of).toEqual(["manage_events"]);
    expect(routes("list")).toEqual(["GET event /events/{event_id} preflight", "GET event /events/{event_id}/public-hub-copy read"]);
    expect(routes("set")).toEqual(["GET event /events/{event_id} preflight", "PATCH event /events/{event_id}/public-hub-copy mutation"]);
    expect(ops.reset!.risk_class).toBe("critical_write");
    expect(routes("reset")).toContain("POST event /events/{event_id}/public-hub-copy/zuruecksetzen mutation");
  });

  test("keys: every entry with all fields, without a request; filter ort (prefix) and herkunft", async () => {
    const all = await run(COPY, { operation: "keys" });
    expect(all.requests).toHaveLength(0);
    expect(all.value.fassung).toBe("event-copy/v1");
    expect(all.value.eintraege).toHaveLength(344);
    const { standard_leser: _leser, ...erster } = EVENT_COPY_ENTRIES[0]!;
    expect(all.value.eintraege[0]).toMatchObject({ ...erster, bedingung: expect.any(String), ohne_text: expect.any(String) });
    // customer language (AGENTS.md): no file references of the web app, no standard_leser
    const text = JSON.stringify(all.value);
    expect(text).not.toContain(".tsx");
    expect(text).not.toContain("standard_leser");
    expect(text).not.toMatch(/`:\d/);
    expect(text).not.toContain("homepage-datenanker");
    expect(text).not.toContain("is_sponsored");
    expect(all.value.eintraege.find((entry: any) => entry.schluessel === "hero.location").bedingung).toContain("nur ohne Ort am Event");
    expect(all.value.eintraege.find((entry: any) => entry.schluessel === "hero.day_label").bedingung)
      .toBe("Copy-Slot im Gerüst; die Standardseite zeigt ihn nicht");
    const kopf = await run(COPY, { operation: "keys", ort: "standardseite" });
    expect(kopf.value.eintraege.length).toBeGreaterThan(0);
    for (const entry of kopf.value.eintraege) expect(entry.standard_orte.some((ort: string) => ort.startsWith("standardseite"))).toBe(true);
    const system = await run(COPY, { operation: "keys", herkunft: "systemvorgabe" });
    expect(system.value.eintraege).toHaveLength(93);
    expect(system.value.eintraege.map((entry: any) => entry.schluessel)).toContain("hero.tagline");
    expect(parse(COPY, { operation: "keys", herkunft: "erfunden" }).success).toBe(false);
  });

  test("list: GET …/public-hub-copy of the club's event; anzeigbar and sichtbar as words", async () => {
    const answer = {
      fassung: "event-copy/v1", traeger: event, seite: "standardseite", phase: "PRE_EVENT",
      eintraege: [
        { schluessel: "hero.subtitle", typ: "text", wert: "Wir feiern", anzeigbar: true, sichtbar: true, wo: ["standardseite.kopf"] },
        { schluessel: "hero.tagline.PRE_EVENT", typ: "text", wert: "Hallo", anzeigbar: true, sichtbar: false, wo: [], hinweis: "nur_copy_slot" },
        { schluessel: "foo.bar", typ: "text", wert: "alt", anzeigbar: false, sichtbar: false, wo: [], hinweis: "nicht_im_verzeichnis" },
        { schluessel: "anmeldung.body", typ: "zahl", wert: 3, anzeigbar: false, sichtbar: false, wo: [], hinweis: "kein_text" },
      ],
    };
    const { value, requests } = await run(COPY, { operation: "list", event_id: event }, { [`GET ${HUB_COPY}`]: answer });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${EVENT}`, `GET ${HUB_COPY}`]);
    expect(value).toMatchObject({ traeger: event, seite: "standardseite", phase: "PRE_EVENT" });
    expect(value.eintraege[0]).toMatchObject({ schluessel: "hero.subtitle", wert: "Wir feiern", anzeige: "anzeigbar", sichtbarkeit: "sichtbar: standardseite.kopf" });
    expect(value.eintraege[1].sichtbarkeit).toBe("derzeit nicht sichtbar (nur ein Copy-Slot im Gerüst kann ihn zeigen)");
    expect(value.eintraege[2]).toMatchObject({ anzeige: "nicht anzeigbar", hinweis: "nicht_im_verzeichnis" });
    expect(value.eintraege[3]).toMatchObject({ typ: "zahl", wert: 3, anzeige: "nicht anzeigbar" });
  });

  test("list: an event of another club is refused before the texts are read", async () => {
    const { error, requests } = await run(COPY, { operation: "list", event_id: foreign });
    expect((error as any).detail).toBe("event_not_in_club");
    expect(requests.some((r) => r.path.endsWith("/public-hub-copy"))).toBe(false);
  });
});

describe("§ 5.2: the check before sending (set)", () => {
  for (const [name, values, keys] of [
    ["unknown key", { "foo.bar": "x" }, ["foo.bar"]],
    ["phase form of a phase form", { "hero.tagline.PRE_EVENT.extra": "x" }, ["hero.tagline.PRE_EVENT.extra"]],
    ["double name", { "hero.cta": "x" }, ["hero.cta"]],
    ["protected", { "anmeldung.button_register": "x" }, ["anmeldung.button_register"]],
  ] as const) {
    test(`${name}: COPY_KEY_NOT_SHOWN with the key, no request at all`, async () => {
      const { error, requests } = await run(COPY, { operation: "set", event_id: event, values: { ...values, "hero.subtitle": "gültig" } });
      expect(requests).toHaveLength(0);
      expect(isConnectorError(error)).toBe(true);
      const answer = shown(error).structuredContent as Record<string, any>;
      expect(answer.code).toBe("COPY_KEY_NOT_SHOWN");
      expect(answer.keys).toEqual(keys);
      expect(answer.message).toBe(`Text wird nicht angezeigt: ${keys.join(", ")}. Es wurde nichts geändert.`);
      expect(answer.next_command).toBe(`comvenio action call cai.event.23.copy_set_reset --input '{"operation":"keys"}'`);
      expect(PUBLIC_TOOL_ERROR_OUTPUT_SCHEMA.safeParse(answer).success).toBe(true);
    });
  }

  test("a control key as text: COPY_KEY_NOT_SHOWN, cause page layout only in the planner", async () => {
    const { error, requests } = await run(COPY, { operation: "set", event_id: event, values: { _section_order_LIVE: "programm,anmeldung" } });
    expect(requests).toHaveLength(0);
    const answer = shown(error).structuredContent as Record<string, any>;
    expect(answer.code).toBe("COPY_KEY_NOT_SHOWN");
    expect(answer.cause).toStartWith("Seitenaufbau nur im Planer");
  });

  test("a list as value fails the schema (VALIDATION_FAILED of the schema, unchanged)", () => {
    expect(parse(COPY, { operation: "set", event_id: event, values: { _section_hidden_ALL: ["galerie"] } }).success).toBe(false);
  });

  test("leer and zu_lang, key before value, nothing sent", async () => {
    const empty = await run(COPY, { operation: "set", event_id: event, values: { "anmeldung.headline": "" } });
    expect(empty.requests).toHaveLength(0);
    const emptyAnswer = shown(empty.error).structuredContent as Record<string, any>;
    expect(emptyAnswer).toMatchObject({ code: "VALIDATION_FAILED", detail: "copy_value_invalid: leer", keys: ["anmeldung.headline"] });
    expect(emptyAnswer.message).toContain("Dieser Text lässt sich nicht ausblenden");
    const long = await run(COPY, { operation: "set", event_id: event, values: { "hero.subtitle": "x".repeat(201) } });
    const longAnswer = shown(long.error).structuredContent as Record<string, any>;
    expect(longAnswer).toMatchObject({ code: "VALIDATION_FAILED", detail: "copy_value_invalid: zu_lang", keys: ["hero.subtitle"] });
    expect(longAnswer.message).toContain("höchstens 200 Zeichen");
    const both = await run(COPY, { operation: "set", event_id: event, values: { "anmeldung.headline": "", "foo.bar": "x" } });
    expect((shown(both.error).structuredContent as any).code).toBe("COPY_KEY_NOT_SHOWN");
  });

  test("a valid body goes under copy; the answer keeps sichtbarkeit and adds the notices", async () => {
    const sichtbarkeit = [
      { schluessel: "hero.tagline.PRE_EVENT", sichtbar: false, wo: [], hinweis: "nur_copy_slot" },
      { schluessel: "hero.subtitle", sichtbar: true, wo: ["standardseite.kopf"] },
      { schluessel: "anmeldung.body", sichtbar: false, wo: ["abschnitt.anmeldung"], hinweis: "ausgeblendet" },
    ];
    const values = { "hero.tagline.PRE_EVENT": "Wir freuen uns auf dich.", "hero.subtitle": "Wir feiern", "anmeldung.body": "" };
    const { value, requests } = await run(COPY, { operation: "set", event_id: event, values }, {
      [`PATCH ${HUB_COPY}`]: { ok: true, public_hub_copy_overrides: values, sichtbarkeit },
    });
    const patch = requests.find((r) => r.method === "PATCH");
    expect(patch.body).toEqual({ copy: values });
    expect(value.sichtbarkeit).toEqual(sichtbarkeit);
    expect(value.hinweise.map((h: any) => h.art)).toEqual(["warnung", "stelle", "auskunft"]);
    expect(value.hinweise[0].text).toBe("Gespeichert, aber auf dieser Seite derzeit nicht sichtbar: hero.tagline.PRE_EVENT (nur ein Copy-Slot im Gerüst kann ihn zeigen).");
  });

  test("an older service without sichtbarkeit: no notice, no error", async () => {
    const values = { "hero.subtitle": "Wir feiern" };
    const { value } = await run(COPY, { operation: "set", event_id: event, values }, { [`PATCH ${HUB_COPY}`]: { ok: true, public_hub_copy_overrides: values } });
    expect(value.hinweise).toBeUndefined();
  });
});

describe("§ 5.2: the refusals of the event-service", () => {
  const values = { "hero.subtitle": "Wir feiern" };
  test("copy_key_not_shown → COPY_KEY_NOT_SHOWN with the keys", async () => {
    const { error } = await run(COPY, { operation: "set", event_id: event, values }, { [`PATCH ${HUB_COPY}`]: refused("copy_key_not_shown: hero.subtitle") });
    const answer = shown(error).structuredContent as Record<string, any>;
    expect(answer).toMatchObject({ code: "COPY_KEY_NOT_SHOWN", keys: ["hero.subtitle"] });
  });
  test("copy_event_not_carrier → VALIDATION_FAILED naming the festival root, event_id in the answer", async () => {
    const { error } = await run(COPY, { operation: "set", event_id: event, values }, { [`PATCH ${HUB_COPY}`]: refused(`copy_event_not_carrier: ${root}`) });
    const answer = shown(error).structuredContent as Record<string, any>;
    expect(answer).toMatchObject({ code: "VALIDATION_FAILED", detail: "copy_event_not_carrier", event_id: root });
    expect(answer.message).toContain(`Texte gehören an die Festwurzel ${root}; dort setzen.`);
    expect(PUBLIC_TOOL_ERROR_OUTPUT_SCHEMA.safeParse(answer).success).toBe(true);
  });
  test("copy_value_invalid: kein_text → VALIDATION_FAILED with its sentence and keys", async () => {
    const { error } = await run(COPY, { operation: "set", event_id: event, values }, { [`PATCH ${HUB_COPY}`]: refused("copy_value_invalid: kein_text: hero.subtitle") });
    const answer = shown(error).structuredContent as Record<string, any>;
    expect(answer).toMatchObject({ code: "VALIDATION_FAILED", detail: "copy_value_invalid: kein_text", keys: ["hero.subtitle"] });
    expect(answer.message).toContain("Der Wert muss Text sein.");
  });
  test("any other refusal stays as it was", async () => {
    const { error } = await run(COPY, { operation: "set", event_id: event, values }, { [`PATCH ${HUB_COPY}`]: refused("Verein B, Max Mustermann") });
    const answer = shown(error).structuredContent as Record<string, any>;
    expect(answer.code).toBe("VALIDATION_FAILED");
    expect(JSON.stringify(answer)).not.toContain("Max Mustermann");
  });
});

describe("§ 2.1 Nr. 7, § 5.2: reset with keys or key over …/zuruecksetzen", () => {
  const RESET = `POST ${HUB_COPY}/zuruecksetzen`;
  test("keys: any names, also empty, with / and 300 characters long", async () => {
    const keys = ["", "a/b", "x".repeat(300), "foo.bar"];
    const { value, requests } = await run(COPY, { operation: "reset", event_id: event, keys }, { [RESET]: { entfernt: ["foo.bar"], fehlten: ["", "a/b", "x".repeat(300)] } });
    expect(requests.at(-1).body).toEqual({ schluessel: keys });
    expect(value).toEqual({ entfernt: ["foo.bar"], fehlten: ["", "a/b", "x".repeat(300)] });
  });
  test("key as before goes into the list", async () => {
    const { requests } = await run(COPY, { operation: "reset", event_id: event, key: "programm.headline.LIVE" }, { [RESET]: { entfernt: ["programm.headline.LIVE"], fehlten: [] } });
    expect(requests.at(-1)).toMatchObject({ method: "POST", path: `${HUB_COPY}/zuruecksetzen`, body: { schluessel: ["programm.headline.LIVE"] } });
  });
  test("exactly one of key and keys; 1 to 100 names of at most 10 000 characters", () => {
    expect(parse(COPY, { operation: "reset", event_id: event }).success).toBe(false);
    expect(parse(COPY, { operation: "reset", event_id: event, key: "a", keys: ["b"] }).success).toBe(false);
    expect(parse(COPY, { operation: "reset", event_id: event, keys: [] }).success).toBe(false);
    expect(parse(COPY, { operation: "reset", event_id: event, keys: Array.from({ length: 101 }, (_, i) => `k${i}`) }).success).toBe(false);
    expect(parse(COPY, { operation: "reset", event_id: event, keys: ["x".repeat(10_001)] }).success).toBe(false);
    expect(parse(COPY, { operation: "reset", event_id: event, keys: ["x".repeat(10_000)] }).success).toBe(true);
  });
  test("an older event-service without the route (405): each name by DELETE, missing ones named", async () => {
    const old = createConnectorError({ code: "VALIDATION_FAILED", message: "refused", request_id: "synthetic", retryable: false, detail: "Method Not Allowed" });
    const missing = createConnectorError({ code: "NOT_FOUND", message: "refused", request_id: "synthetic", retryable: false });
    const { value, requests } = await run(COPY, { operation: "reset", event_id: event, keys: ["programm.headline.LIVE", "foo.bar"] }, {
      [RESET]: old,
      [`DELETE ${HUB_COPY}/programm.headline.LIVE`]: null,
      [`DELETE ${HUB_COPY}/foo.bar`]: missing,
    });
    expect(requests.filter((r) => r.method === "DELETE")).toHaveLength(2);
    expect(value).toEqual({ entfernt: ["programm.headline.LIVE"], fehlten: ["foo.bar"] });
  });
});

describe("§ 5.4: cai.club.41.event_copy_defaults (club stage)", () => {
  const BASE = `/clubs/${club}/event-copy-defaults`;
  test("domain club, DEV only, manage_club_settings, the three routes of § 3", () => {
    const definition = K8_ACTION_DEFINITIONS[CLUB];
    expect(definition.domain).toBe("club");
    expect(availableIn(CLUB, "development")).toBe(true);
    expect(availableIn(CLUB, "production")).toBe(false);
    const ops = definition.operations;
    expect(Object.keys(ops)).toEqual(["list", "set", "reset"]);
    for (const op of Object.values(ops)) expect(op.permission_policy.all_of).toEqual(["manage_club_settings"]);
    expect(ops.list!.risk_class).toBe("read");
    expect(ops.list!.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template}`)).toEqual(["GET club /clubs/{club_id}/event-copy-defaults/eintraege"]);
    expect(ops.set!.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template}`)).toEqual(["PATCH club /clubs/{club_id}/event-copy-defaults"]);
    expect(ops.reset!.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template}`)).toEqual(["POST club /clubs/{club_id}/event-copy-defaults/zuruecksetzen"]);
    // Every K8 domain has its own tool set; the K8 domains are event, plan and club.
    expect(Object.values(K8_ACTION_DEFINITIONS).filter((item) => item.domain === "club").map((item) => item.action_id)).toEqual([CLUB, "cai.club.48.social_connections"]);
  });
  test("list: the entries with anzeigbar as a word", async () => {
    const answer = { fassung: "event-copy/v1", eintraege: [
      { schluessel: "anmeldung.headline", typ: "text", wert: "Kommt alle", anzeigbar: true },
      { schluessel: "_section_hidden_ALL", typ: "liste", wert: ["galerie"], anzeigbar: false, hinweis: "nur_festanfrage" },
    ] };
    const { value, requests } = await run(CLUB, { operation: "list" }, { [`GET ${BASE}/eintraege`]: answer });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ service: "club" });
    expect(value.eintraege[0]).toMatchObject({ schluessel: "anmeldung.headline", anzeige: "anzeigbar" });
    expect(value.eintraege[1]).toMatchObject({ anzeige: "nicht anzeigbar", hinweis: "nur_festanfrage" });
  });
  test("set: the map is the body itself; same check before sending", async () => {
    const values = { "anmeldung.headline": "Kommt alle" };
    const { value, requests } = await run(CLUB, { operation: "set", values }, { [`PATCH ${BASE}`]: values });
    expect(requests[0]).toMatchObject({ method: "PATCH", service: "club", path: BASE, body: values });
    expect(value).toMatchObject({ "anmeldung.headline": "Kommt alle" });
    const dead = await run(CLUB, { operation: "set", values: { "foo.bar": "x" } });
    expect(dead.requests).toHaveLength(0);
    expect((shown(dead.error, CLUB).structuredContent as any)).toMatchObject({ code: "COPY_KEY_NOT_SHOWN", keys: ["foo.bar"] });
    const control = await run(CLUB, { operation: "set", values: { _section_hidden_ALL: "galerie" } });
    expect((shown(control.error, CLUB).structuredContent as any).cause).toStartWith("Seitenaufbau nur im Planer");
    const service = await run(CLUB, { operation: "set", values }, { [`PATCH ${BASE}`]: refused("copy_value_invalid: zu_lang: anmeldung.headline") });
    expect((shown(service.error, CLUB).structuredContent as any)).toMatchObject({ code: "VALIDATION_FAILED", detail: "copy_value_invalid: zu_lang", keys: ["anmeldung.headline"] });
  });
  test("reset: keys or key over …/zuruecksetzen", async () => {
    const { value, requests } = await run(CLUB, { operation: "reset", keys: ["anmeldung.headline", "tot"] }, { [`POST ${BASE}/zuruecksetzen`]: { entfernt: ["anmeldung.headline"], fehlten: ["tot"] } });
    expect(requests[0].body).toEqual({ schluessel: ["anmeldung.headline", "tot"] });
    expect(value).toEqual({ entfernt: ["anmeldung.headline"], fehlten: ["tot"] });
    expect(parse(CLUB, { operation: "reset", key: "anmeldung.headline" }).success).toBe(true);
    expect(parse(CLUB, { operation: "reset" }).success).toBe(false);
  });
});

describe("§ 1.4: the copy slot event.copy and writer stage 9", () => {
  const SCAFFOLD = `${EVENT}/page-scaffold`;
  const row = "33333333-3333-4333-8333-333333333333";
  const HTML = '<main><h1 data-slot="titel"></h1><p data-slot="tagline"></p></main>';
  const SLOTS = { titel: { kind: "heading", config: { text: "Gründungsfest" } }, tagline: { kind: "event.copy", config: { key: "hero.tagline" } } };
  const stored = { id: row, event_id: event, mode: "scaffold", html: HTML, css: "", slots: SLOTS, rules_version: 9, version: 4, warnings: [] };
  const setBase = { operation: "set", event_id: event, mode: "scaffold", html: HTML, slots: SLOTS, expected_etag: `${row}:4` };
  const etagged = (answer: unknown) => (r: any) => { r.on_etag?.(`"${row}:4"`); return answer; };

  test("the CLI knows writer stage 9 (10 since publication v2); event.copy needs 9", () => {
    expect(SCAFFOLD_WRITER_STAGE).toBeGreaterThanOrEqual(9);
    expect(neededWriterStage({ slots: SLOTS })).toBe(9);
    expect(neededWriterStage({ html: "<header></header>", header: { html: "<header></header>", slots: { k: { kind: "event.copy", config: { key: "hero.tagline" } } } } })).toBe(9);
  });
  test("the slot schema takes event.copy with exactly {key}", () => {
    expect(parse(SCAFFOLD_ID, { ...setBase, formen_stand: 9 }).success).toBe(true);
    for (const config of [undefined, null, {}, { key: 3 }, { key: "hero.tagline", title: "x" }]) {
      const slots = { ...SLOTS, tagline: { kind: "event.copy", ...(config === undefined ? {} : { config }) } };
      expect(parse(SCAFFOLD_ID, { ...setBase, slots }).success, JSON.stringify(config)).toBe(false);
    }
    // publication v2 § 11.1: 10 is the frame slot rahmen; 11 is refused.
    expect(parse(SCAFFOLD_ID, { ...setBase, formen_stand: 11 }).success).toBe(false);
  });
  test("event.copy only in the body: the header offers it not (club-service: body slots only)", () => {
    const header = { html: '<header><nav data-slot="nav"></nav><span data-slot="k"></span></header>', slots: { nav: { kind: "nav" }, k: { kind: "event.copy", config: { key: "hero.tagline" } } } };
    expect(parse(SCAFFOLD_ID, { ...setBase, formen_stand: 9, header }).success).toBe(false);
  });
  test("show → set → preview lossless with formen_stand 9", async () => {
    const show = await run(SCAFFOLD_ID, { operation: "show", event_id: event }, { [`GET ${SCAFFOLD}`]: etagged(stored) });
    expect(show.value.formen_stand_noetig).toBe(9);
    const slots = show.value.scaffold.slots;
    expect(slots.find((slot: any) => slot.name === "tagline")).toEqual({ name: "tagline", kind: "event.copy", config: { key: "hero.tagline" } });
    const set = await run(SCAFFOLD_ID, { ...setBase, slots, formen_stand: 9 }, { [`PUT ${SCAFFOLD}`]: etagged(stored) });
    const body = set.requests.at(-1).body;
    expect(body.slots.tagline).toEqual({ kind: "event.copy", config: { key: "hero.tagline" } });
    expect(body.rules_version).toBe(9);
    const preview = await run(SCAFFOLD_ID, { operation: "preview", event_id: event, html: HTML, slots, formen_stand: 9 }, { [`POST ${SCAFFOLD}/preview`]: { preview_id: "55555555-5555-4555-8555-555555555555", expires_at: null, url: null } });
    expect(preview.requests.at(-1).body.rules_version).toBe(9);
  });
  test("without formen_stand still 6", async () => {
    const set = await run(SCAFFOLD_ID, { ...setBase }, { [`PUT ${SCAFFOLD}`]: etagged(stored) });
    expect(set.requests.at(-1).body.rules_version).toBe(6);
  });
  test("refusals copy_key and slot_platz reach the customer with a sentence", () => {
    const detail = (text: string) => (publicToolError(rc(), "https://mcp.comvenio.app", refused(text), "write", SCAFFOLD_ID).structuredContent as { detail?: string }).detail;
    expect(detail("scaffold_invalid: copy_key")).toBe("scaffold_invalid: copy_key");
    expect(detail("scaffold_invalid: copy_key; phase: LIVE")).toBe("scaffold_invalid: copy_key; phase: LIVE");
    expect(publicReasonSentence("VALIDATION_FAILED", "scaffold_invalid: copy_key", "de")).toContain("event.copy");
    expect(publicReasonSentence("VALIDATION_FAILED", "scaffold_invalid: slot_platz", "de")).toContain("event.copy");
  });
});

describe("through the connector: the refusal before sending reaches the caller as COPY_KEY_NOT_SHOWN", () => {
  const realFetch = globalThis.fetch;
  const sent: string[] = [];
  afterEach(() => {
    globalThis.fetch = realFetch;
    sent.length = 0;
  });
  const context: RequestContext = {
    request_id: "f1f1f1f1-1111-4111-8111-111111111111", surface: "mcp", provider: "openai", subject_id: subject,
    oauth_grant_id: "f2f2f2f2-2222-4222-8222-222222222222", club_id: club, department_id: null,
    scopes: ["club.read", "event.read", "event.write"], capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  };
  function snapshot(): CapabilitySnapshot {
    const now = new Date();
    return {
      subject_id: subject, member_id: "f3f3f3f3-3333-4333-8333-333333333333", club_id: club, department_ids: [],
      permissions: { view_events: true, manage_events: true }, sources: [], capability_version: "C".repeat(43),
      generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
    };
  }
  test("set with foo.bar: isError, keys, nothing sent", async () => {
    globalThis.fetch = (async (url: string | URL | Request) => {
      sent.push(String(url instanceof Request ? url.url : url));
      return Response.json({ detail: "unexpected" }, { status: 404 });
    }) as unknown as typeof fetch;
    const store = new InMemoryDomainStateStore();
    const transportContext: StatelessTransportContext = {
      provider_request: { request_id: context.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: new Date().toISOString() },
      request: context, capability_snapshot: snapshot(), backend_actor_token: "backend-actor-token-0123456789", risk: "write",
    };
    const server = createRuntimeServer({
      environment: "development", api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth",
      public_origin: "https://mcpdev.comvenio.app", context: transportContext, domain_state_store: store, release_scope: "full_connector_v1",
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
    try {
      const answer = await client.callTool({ name: domainToolName(COPY), arguments: { input: { operation: "set", event_id: event, values: { "foo.bar": "x" } }, idempotency_key: "f4f4f4f4-4444-4444-8444-444444444444" } }) as unknown as { isError?: boolean; structuredContent: Record<string, any>; content: { text: string }[] };
      expect(answer.isError).toBe(true);
      expect(answer.structuredContent).toMatchObject({ code: "COPY_KEY_NOT_SHOWN", keys: ["foo.bar"] });
      expect(answer.content[0]!.text).toContain("Text wird nicht angezeigt: foo.bar.");
      expect(sent).toHaveLength(0);
    } finally {
      await client.close();
      await store.close();
    }
  });

  test("cai.club.41 list is registered on DEV and reads the club stage of the club of the sign-in", async () => {
    globalThis.fetch = (async (url: string | URL | Request) => {
      const target = new URL(url instanceof Request ? url.url : String(url));
      sent.push(target.pathname);
      if (target.pathname.endsWith(`/club/clubs/${club}/event-copy-defaults/eintraege`)) {
        return Response.json({ fassung: "event-copy/v1", eintraege: [{ schluessel: "anmeldung.headline", typ: "text", wert: "Kommt alle", anzeigbar: true }] });
      }
      return Response.json({ detail: "unexpected" }, { status: 404 });
    }) as unknown as typeof fetch;
    const clubSnapshot = { ...snapshot(), permissions: { manage_club_settings: true } };
    const store = new InMemoryDomainStateStore();
    const transportContext: StatelessTransportContext = {
      provider_request: { request_id: context.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: new Date().toISOString() },
      request: context, capability_snapshot: clubSnapshot, backend_actor_token: "backend-actor-token-0123456789", risk: "read",
    };
    const server = createRuntimeServer({
      environment: "development", api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth",
      public_origin: "https://mcpdev.comvenio.app", context: transportContext, domain_state_store: store, release_scope: "full_connector_v1",
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
    try {
      const answer = await client.callTool({ name: domainToolName(CLUB), arguments: { input: { operation: "list" } } }) as unknown as { isError?: boolean; structuredContent: Record<string, any> };
      expect(answer.isError).not.toBe(true);
      expect(answer.structuredContent.result.eintraege[0]).toMatchObject({ schluessel: "anmeldung.headline", anzeige: "anzeigbar" });
    } finally {
      await client.close();
      await store.close();
    }
  });
});

describe("§ 5.5: the documentation", () => {
  for (const [file, words] of [
    ["docs/veranstaltungen.md", ["## ", "### Texte der Veranstaltungsseite", "Festwurzel", "Copy-Slot", "event.copy", "\"operation\":\"keys\"", "\"operation\":\"list\"", "**Zurücksetzen**", "cai.club.41.event_copy_defaults", "COPY_KEY_NOT_SHOWN", "copy_event_not_carrier", "copy_value_invalid", "derzeit nicht sichtbar", "hero.tagline.PRE_EVENT", "Standardseite zeigt ihn nicht"]],
    ["docs/en/veranstaltungen.md", ["### Texts of the event page", "festival root", "copy slot", "event.copy", "\"operation\":\"keys\"", "cai.club.41.event_copy_defaults", "COPY_KEY_NOT_SHOWN", "hero.tagline.PRE_EVENT", "standard page does not show it"]],
  ] as const) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      for (const word of words) expect(text, word).toContain(word);
      // The generated table of the keys (gen:docs) with every key of the directory.
      const start = text.indexOf("<!-- gen:docs textschluessel -->");
      const end = text.indexOf("<!-- /gen:docs textschluessel -->");
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      const table = text.slice(start, end);
      for (const entry of EVENT_COPY_ENTRIES) expect(table).toContain(`\`${entry.schluessel}\``);
      // Customer language: no source paths of the platform in the table.
      expect(table).not.toMatch(/\.tsx?:\d/u);
    });
  }
  test("the error article exists in both languages", () => {
    for (const file of ["docs/fehler/copy-key-not-shown.md", "docs/en/fehler/copy-key-not-shown.md"]) {
      expect(readFileSync(resolve(repo, file), "utf8")).toContain("COPY_KEY_NOT_SHOWN");
    }
  });
});
