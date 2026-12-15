// Contract festival-setup v1 (accepted 2026-12-15, DEV only), CLI part (§ 6, § 10 row comvenio-cli, FS-A6),
// with the four steps of festival-setup v2 § 1, § 4 (accepted 2026-12-15); the festival lead in festival-lead-cli.contract.test.ts:
// - cai.event.48.festival_setup reads GET /events/{event_id}/festival-setup and shows the answer of § 2
//   unchanged: null in zustand, zahlen and eingerichtet_at stays null (never 0, never "offen").
// - cai.event.49.festival_setup_set writes the four routes of § 4 (eingerichtet set and reset, a step
//   uebersprungen set and removed), then reads back over the read route and compares with the follow-up
//   state of § 4. Another answer form or a read-back that does not show the state is no success:
//   SAVED_RESPONSE_UNREADABLE in the runtime, never "saved".
// - The service's codes (404 nicht_gefunden, 409 keine_festwurzel / kein_fest, 422 schritt_unbekannt)
//   reach the caller as festival_setup_<code> with fixed sentences.
// The event-service routes are built in parallel: every answer here is a sample of the contract's form.
// Test identifiers only (the repository is public), no real ones.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { CapabilitySnapshot } from "@comvenio/auth";
import { createConnectorError, isConnectorError, publicReasonSentence, type RequestContext } from "@comvenio/connector-contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { availableIn, domainToolName } from "../src/domain-runtime.ts";
import { DEVELOPMENT_RELEASED_ACTION_IDS } from "../src/development-only.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";
import { K8_EVENT_ACTION_IDS } from "../src/tools/event-plan/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const SETUP = "cai.event.48.festival_setup" as const;
const SET = "cai.event.49.festival_setup_set" as const;

const club = "a1a1a1a1-1111-4111-8111-111111111111";
const otherClub = "a2a2a2a2-2222-4222-8222-222222222222";
const fest = "b1b1b1b1-1111-4111-8111-111111111111";
const day = "b2b2b2b2-2222-4222-8222-222222222222";
const subject = "d1d1d1d1-1111-4111-8111-111111111111";
const KEY = "e1e1e1e1-1111-4111-8111-111111111111";

const READ = `/events/${fest}/festival-setup`;
const DONE = `/events/${fest}/festival-setup/eingerichtet`;
const skipPath = (schritt: string) => `/events/${fest}/festival-setup/schritte/${schritt}/uebersprungen`;

type Step = { schritt: string; zustand: string | null; uebersprungen: boolean; raum: string; section: string | null; zahlen: Record<string, number | boolean> | null };
/** § 2, the example of the contract. */
/** festival-setup v2 § 1 (replaces the six steps of v1 § 2): the four basic steps. */
const STEPS: Step[] = [
  { schritt: "tage_ort", zustand: "fertig", uebersprungen: false, raum: "gestalten", section: "stammdaten", zahlen: { tage: 3, ort_gesetzt: true } },
  { schritt: "gelaende_bereiche", zustand: "fertig", uebersprungen: false, raum: "gelaende", section: null, zahlen: { bereiche: 10, mit_leitung: 6 } },
  { schritt: "festleitung_team", zustand: "teilweise", uebersprungen: false, raum: "gestalten", section: "festleitung", zahlen: { festleitung: 1, bereiche: 10, mit_leitung: 6 } },
  { schritt: "gestalten", zustand: "offen", uebersprungen: false, raum: "gestalten", section: "festseite", zahlen: { festseite_angelegt: false, festseite_veroeffentlicht: false, oeffentliche_bereiche: 8 } },
];
const OPEN = {
  event_id: fest, stand: "2026-12-14T10:00:00+01:00", eingerichtet_at: null, eingerichtet_quelle: null,
  unvollstaendig: [] as string[], fertig: 2, schritte: STEPS,
};
/** v2 § 1 Ausl. 2: an area merge under way; the dependent steps are null, never 0 or "offen". */
const UNKNOWN = {
  ...OPEN,
  unvollstaendig: ["umstellung", "bestand"],
  fertig: 1,
  schritte: STEPS.map((step) => ["gelaende_bereiche", "festleitung_team"].includes(step.schritt) ? { ...step, zustand: null, zahlen: null } : step),
};
const DONE_STATE = { ...OPEN, eingerichtet_at: "2026-12-15T09:00:00+01:00", eingerichtet_quelle: "planer" };
const skipped = (state: typeof OPEN, schritt: string, value: boolean) => ({
  ...state, schritte: state.schritte.map((step) => step.schritt === schritt ? { ...step, uebersprungen: value } : step),
});

type Fail = { status: number; code: "CONFLICT" | "NOT_FOUND" | "VALIDATION_FAILED"; body: Record<string, unknown> };
interface Fake { client: any; requests: any[]; answers: Map<string, unknown[]>; fails: Map<string, Fail>; eventClub: string }
/** A client stub: answers per route (a list is used in order, the last one stays), refusals as the client builds them. */
function fake(): Fake {
  const state: Fake = { client: null, requests: [], answers: new Map(), fails: new Map(), eventClub: club };
  state.client = {
    timeout_ms: 15000,
    request: async (r: any) => {
      state.requests.push(r);
      const route = `${r.method} ${r.path}`;
      const fail = state.fails.get(route);
      if (fail) {
        r.on_error_detail?.(fail.status, fail.body);
        throw createConnectorError({ code: fail.code, message: "x", request_id: "synthetic", retryable: false, detail: String(fail.body.code) });
      }
      const list = state.answers.get(route);
      if (list && list.length > 0) {
        const answer = list.length > 1 ? list.shift() : list[0];
        if (answer instanceof Error) throw answer;
        return answer;
      }
      if (r.method === "GET" && r.path === `/events/${fest}`) return { id: fest, club_id: state.eventClub, title: "Gründungsfest" };
      throw new Error(`unexpected ${route}`);
    },
  };
  return state;
}
const answer = (f: Fake, route: string, ...values: unknown[]) => f.answers.set(route, values);

const capability = {
  subject_id: subject, member_id: "c1c1c1c1-1111-4111-8111-111111111111", club_id: club, department_ids: [], permissions: { manage_events: true, view_events: true },
  sources: [], capability_version: "E".repeat(43), generated_at: "2026-12-15T09:00:00.000Z", observed_at: "2026-12-15T09:00:00.000Z", expires_at: "2099-12-12T12:05:00.000Z",
} as any;
const toolContext = {
  request_id: "f1f1f1f1-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic", subject_id: subject,
  oauth_grant_id: "f2f2f2f2-2222-4222-8222-222222222222", club_id: club, department_id: null, scopes: ["event.write", "event.read"],
  capability_version: "E".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
} as any;
const sets = (f: Fake) => createK8ToolSets({ client: f.client, write_safety: { async execute(_request, mutation) { return mutation(); } } });
const run = (set: ReturnType<typeof sets>, actionId: string, input: Record<string, unknown>) =>
  set.event.execute({ action_id: actionId as never, input: { club_id: club, ...input }, context: toolContext, capability_snapshot: capability, idempotency_key: KEY } as any);
const caught = async (promise: Promise<unknown>) => promise.then(() => null, (error) => error);
const writes = (f: Fake) => f.requests.filter((r) => r.method !== "GET");
const reads = (f: Fake) => f.requests.filter((r) => r.method === "GET" && r.path === READ);
/** The reset of "eingerichtet" asks for the confirmation first; this confirms it with the preview's token. */
async function confirmed(set: ReturnType<typeof sets>, input: Record<string, unknown>) {
  const first = await run(set, SET, input);
  expect(first.status).toBe("confirmation_required");
  const { preview_id, confirmation_token } = (first.result as any).preview;
  return run(set, SET, { ...input, confirmation: { preview_id, confirmation_token } });
}

describe("§ 6: the two actions, their routes and rights, DEV only", () => {
  test("the next free numbers of the event actions", () => {
    expect(K8_EVENT_ACTION_IDS).toContain(SETUP);
    expect(K8_EVENT_ACTION_IDS).toContain(SET);
  });

  test("the read: manage_events as club role, event.read, the festival of the club first", () => {
    const op = K8_ACTION_DEFINITIONS[SETUP].operations.festival_setup!;
    expect(Object.keys(K8_ACTION_DEFINITIONS[SETUP].operations)).toEqual(["festival_setup"]);
    expect(op.risk_class).toBe("read");
    expect(op.required_scopes).toEqual(["event.read"]);
    expect(op.permission_policy.all_of).toEqual(["manage_events"]);
    expect(op.backend_routes.map((r) => `${r.method} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET /events/{event_id} preflight",
      "GET /events/{event_id}/festival-setup read",
    ]);
  });

  test("the write: eingerichtet (reset confirmed) and uebersprungen, each read back over the read route", () => {
    const ops = K8_ACTION_DEFINITIONS[SET].operations;
    expect(Object.keys(ops).sort()).toEqual(["eingerichtet", "uebersprungen"]);
    expect(ops.eingerichtet!.risk_class).toBe("critical_write");
    expect(ops.eingerichtet!.execution_gate).toBe("event_confirmation");
    expect(ops.uebersprungen!.risk_class).toBe("reversible_write");
    for (const op of Object.values(ops)) {
      expect(op.required_scopes).toEqual(["event.write"]);
      expect(op.permission_policy.all_of).toEqual(["manage_events"]);
      expect(op.external_effect).toBe("comvenio_private");
    }
    expect(ops.eingerichtet!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET /events/{event_id} preflight",
      "PUT /events/{event_id}/festival-setup/eingerichtet mutation",
      "DELETE /events/{event_id}/festival-setup/eingerichtet mutation",
      "GET /events/{event_id}/festival-setup read",
    ]);
    expect(ops.uebersprungen!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
      "GET /events/{event_id} preflight",
      "PUT /events/{event_id}/festival-setup/schritte/{schritt}/uebersprungen mutation",
      "DELETE /events/{event_id}/festival-setup/schritte/{schritt}/uebersprungen mutation",
      "GET /events/{event_id}/festival-setup read",
    ]);
  });

  test("only on DEV", () => {
    for (const id of [SETUP, SET]) {
      expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(id)).toBe(true);
      expect(availableIn(id, "development")).toBe(true);
      expect(availableIn(id, "production")).toBe(false);
    }
  });

  test("input: the festival's id; the four steps of v2 and a boolean, nothing else", () => {
    const read = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[SETUP].input.safeParse({ club_id: club, operation: "festival_setup", ...raw }).success;
    expect(read({ event_id: fest })).toBe(true);
    expect(read({})).toBe(false);
    expect(read({ event_id: "kein-uuid" })).toBe(false);
    expect(read({ event_id: fest, tag: day })).toBe(false);
    const write = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[SET].input.safeParse({ club_id: club, event_id: fest, ...raw }).success;
    expect(write({ operation: "eingerichtet", eingerichtet: true })).toBe(true);
    expect(write({ operation: "eingerichtet", eingerichtet: false })).toBe(true);
    expect(write({ operation: "eingerichtet" })).toBe(false);
    expect(write({ operation: "eingerichtet", eingerichtet: "ja" })).toBe(false);
    for (const schritt of STEPS.map((step) => step.schritt)) {
      expect(write({ operation: "uebersprungen", schritt, uebersprungen: true })).toBe(true);
    }
    expect(write({ operation: "uebersprungen", schritt: "verwaltung", uebersprungen: true })).toBe(false);
    // v2 § 3: the dropped steps are refused before sending
    for (const schritt of ["schichten", "leute_einladen", "gaeste_partner"]) {
      expect(write({ operation: "uebersprungen", schritt, uebersprungen: true })).toBe(false);
    }
    expect(write({ operation: "uebersprungen", schritt: "gestalten" })).toBe(false);
    expect(write({ operation: "uebersprungen", schritt: "gestalten", uebersprungen: true, eingerichtet: true })).toBe(false);
  });
});

describe("§ 2, FS-A6: the read shows the answer unchanged, null stays null", () => {
  test("one GET of the read route, no query, the answer exactly as sent", async () => {
    const f = fake();
    answer(f, `GET ${READ}`, OPEN);
    const result = await run(sets(f), SETUP, { operation: "festival_setup", event_id: fest });
    expect(result.status).toBe("completed");
    expect(result.result).toEqual(OPEN);
    expect(reads(f)).toHaveLength(1);
    expect(reads(f)[0].query ?? {}).toEqual({});
    expect(writes(f)).toEqual([]);
  });

  test("zustand null, zahlen null and eingerichtet_at null reach the caller as null (fixture zustand: null)", async () => {
    const f = fake();
    answer(f, `GET ${READ}`, UNKNOWN);
    const result = await run(sets(f), SETUP, { operation: "festival_setup", event_id: fest });
    expect(result.result).toEqual(UNKNOWN);
    const shown = result.result as any;
    const schichten = shown.schritte.find((step: Step) => step.schritt === "festleitung_team");
    expect(schichten.zustand).toBeNull();
    expect(schichten.zahlen).toBeNull();
    expect(shown.eingerichtet_at).toBeNull();
    expect(shown.eingerichtet_quelle).toBeNull();
    expect(shown.unvollstaendig).toEqual(["umstellung", "bestand"]);
    expect(JSON.stringify(shown)).not.toContain("\"zustand\":\"offen\",\"uebersprungen\":false,\"raum\":\"leute\"");
  });

  test("an unknown step or state passes as sent (a later version); a number this CLI does not know is left out", () => {
    const later = { ...OPEN, schritte: [...STEPS, { schritt: "neuer_schritt", zustand: "neu", uebersprungen: false, raum: "neuer_raum", section: null, zahlen: { neu: 1 } }] };
    expect(K8_ACTION_SCHEMAS[SETUP].output.parse(later)).toEqual({ ...later, schritte: [...STEPS, { ...later.schritte[4]!, zahlen: {} }] });
  });

  test("an answer without a field of § 2 is no state", () => {
    const output = K8_ACTION_SCHEMAS[SETUP].output;
    const without = (key: string) => Object.fromEntries(Object.entries(OPEN).filter(([name]) => name !== key));
    for (const key of ["event_id", "stand", "eingerichtet_at", "eingerichtet_quelle", "unvollstaendig", "fertig", "schritte"]) {
      expect(output.safeParse(without(key)).success).toBe(false);
    }
    const stepWithout = (key: string) => ({ ...OPEN, schritte: [Object.fromEntries(Object.entries(STEPS[2]!).filter(([name]) => name !== key))] });
    for (const key of ["schritt", "zustand", "uebersprungen", "raum", "section", "zahlen"]) {
      expect(output.safeParse(stepWithout(key)).success).toBe(false);
    }
    expect(output.safeParse({ ...OPEN, schritte: [{ ...STEPS[0]!, zahlen: { tage: "drei" } }] }).success).toBe(false);
    expect(output.safeParse({ ...OPEN, schritte: [{ ...STEPS[0]!, zahlen: { tage: -1 } }] }).success).toBe(false);
    expect(output.safeParse({}).success).toBe(false);
    expect(output.safeParse(null).success).toBe(false);
  });

  test("a festival of another club is refused before the state is read", async () => {
    const f = fake();
    f.eventClub = otherClub;
    answer(f, `GET ${READ}`, OPEN);
    const error = await caught(run(sets(f), SETUP, { operation: "festival_setup", event_id: fest }));
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "event_not_in_club" });
    expect(reads(f)).toEqual([]);
  });

  test("§ 1 Nr. 2, 3: 404 nicht_gefunden, 409 keine_festwurzel and kein_fest with their own reasons", async () => {
    for (const [status, code, service, reason] of [
      [404, "NOT_FOUND", "nicht_gefunden", "festival_setup_nicht_gefunden"],
      [409, "CONFLICT", "keine_festwurzel", "festival_setup_keine_festwurzel"],
      [409, "CONFLICT", "kein_fest", "festival_setup_kein_fest"],
    ] as const) {
      const f = fake();
      f.fails.set(`GET ${READ}`, { status, code, body: { code: service, ...(service === "keine_festwurzel" ? { root_event_id: fest } : {}) } });
      const error = await caught(run(sets(f), SETUP, { operation: "festival_setup", event_id: fest }));
      expect(error).toMatchObject({ code, detail: reason });
      const shown = publicToolError(toolContext, "https://mcp.example", error, "read", SETUP);
      expect((shown.structuredContent as any).detail).toBe(reason);
      expect(publicReasonSentence(code, reason, "de")).toBeTruthy();
      expect(publicReasonSentence(code, reason, "en")).toBeTruthy();
    }
  });
});

describe("§ 4: each write route, then read back and compared with its follow-up state", () => {
  test("PUT eingerichtet: no confirmation, one PUT, then the read route; the read-back state is the answer", async () => {
    const f = fake();
    answer(f, `PUT ${DONE}`, DONE_STATE);
    answer(f, `GET ${READ}`, DONE_STATE);
    const result = await run(sets(f), SET, { operation: "eingerichtet", event_id: fest, eingerichtet: true });
    expect(result.status).toBe("completed");
    expect(writes(f).map((r) => `${r.method} ${r.path}`)).toEqual([`PUT ${DONE}`]);
    expect(writes(f)[0].body).toBeUndefined();
    expect(reads(f)).toHaveLength(1);
    expect(f.requests.indexOf(reads(f)[0])).toBeGreaterThan(f.requests.indexOf(writes(f)[0]));
    expect(result.result).toEqual(DONE_STATE);
  });

  test("DELETE eingerichtet: only after the confirmation; eingerichtet_at null read back", async () => {
    const f = fake();
    answer(f, `DELETE ${DONE}`, OPEN);
    answer(f, `GET ${READ}`, OPEN);
    const set = sets(f);
    const first = await run(set, SET, { operation: "eingerichtet", event_id: fest, eingerichtet: false });
    expect(first.status).toBe("confirmation_required");
    expect(writes(f)).toEqual([]);
    expect(JSON.stringify(first.result)).toContain("Einrichte-Liste");
    const { preview_id, confirmation_token } = (first.result as any).preview;
    const result = await run(set, SET, { operation: "eingerichtet", event_id: fest, eingerichtet: false, confirmation: { preview_id, confirmation_token } });
    expect(result.status).toBe("completed");
    expect(writes(f).map((r) => `${r.method} ${r.path}`)).toEqual([`DELETE ${DONE}`]);
    expect(reads(f)).toHaveLength(1);
    expect((result.result as any).eingerichtet_at).toBeNull();
  });

  test("PUT and DELETE uebersprungen of a step: the step's flag read back", async () => {
    for (const value of [true, false]) {
      const f = fake();
      const state = skipped(OPEN, "festleitung_team", value);
      answer(f, `${value ? "PUT" : "DELETE"} ${skipPath("festleitung_team")}`, state);
      answer(f, `GET ${READ}`, state);
      const result = await run(sets(f), SET, { operation: "uebersprungen", event_id: fest, schritt: "festleitung_team", uebersprungen: value });
      expect(result.status).toBe("completed");
      expect(writes(f).map((r) => `${r.method} ${r.path}`)).toEqual([`${value ? "PUT" : "DELETE"} ${skipPath("festleitung_team")}`]);
      expect(reads(f)).toHaveLength(1);
      expect((result.result as any).schritte.find((step: Step) => step.schritt === "festleitung_team").uebersprungen).toBe(value);
    }
  });

  test("a festival of another club is refused before anything is written", async () => {
    const f = fake();
    f.eventClub = otherClub;
    const error = await caught(run(sets(f), SET, { operation: "uebersprungen", event_id: fest, schritt: "gestalten", uebersprungen: true }));
    expect(isConnectorError(error)).toBe(true);
    expect(writes(f)).toEqual([]);
  });

  // FS-A6: never "saved" without the read-back; another form is SAVED_RESPONSE_UNREADABLE in the runtime
  // (the tool set fails the check after the write, see the runtime test below).
  const MISMATCH: [string, Record<string, unknown>, string, unknown, unknown][] = [
    ["PUT eingerichtet, read back without eingerichtet_at", { operation: "eingerichtet", eingerichtet: true }, `PUT ${DONE}`, DONE_STATE, OPEN],
    ["PUT eingerichtet, read back with bestand still open", { operation: "eingerichtet", eingerichtet: true }, `PUT ${DONE}`, DONE_STATE, { ...DONE_STATE, unvollstaendig: ["bestand"] }],
    ["PUT eingerichtet, the write answer without eingerichtet_at", { operation: "eingerichtet", eingerichtet: true }, `PUT ${DONE}`, OPEN, DONE_STATE],
    ["PUT eingerichtet, the write answer of another form", { operation: "eingerichtet", eingerichtet: true }, `PUT ${DONE}`, { ok: true }, DONE_STATE],
    ["PUT eingerichtet, the read-back of another form", { operation: "eingerichtet", eingerichtet: true }, `PUT ${DONE}`, DONE_STATE, { ...DONE_STATE, schritte: undefined }],
    ["PUT eingerichtet, the read-back fails", { operation: "eingerichtet", eingerichtet: true }, `PUT ${DONE}`, DONE_STATE, createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "down", request_id: "synthetic", retryable: true })],
    ["PUT uebersprungen, read back not skipped", { operation: "uebersprungen", schritt: "gestalten", uebersprungen: true }, `PUT ${skipPath("gestalten")}`, skipped(OPEN, "gestalten", true), OPEN],
    ["DELETE uebersprungen, read back still skipped", { operation: "uebersprungen", schritt: "gestalten", uebersprungen: false }, `DELETE ${skipPath("gestalten")}`, OPEN, skipped(OPEN, "gestalten", true)],
    ["PUT uebersprungen, the step missing in the read-back", { operation: "uebersprungen", schritt: "gestalten", uebersprungen: true }, `PUT ${skipPath("gestalten")}`, skipped(OPEN, "gestalten", true), { ...OPEN, schritte: STEPS.filter((step) => step.schritt !== "gestalten") }],
  ];
  for (const [name, input, route, written, readBack] of MISMATCH) {
    test(`${name}: no success (UPSTREAM_UNAVAILABLE in the tool set), one write`, async () => {
      const f = fake();
      answer(f, route, written);
      answer(f, `GET ${READ}`, readBack);
      const error = await caught(run(sets(f), SET, { event_id: fest, ...input }));
      expect(error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
      expect(writes(f)).toHaveLength(1);
    });
  }

  test("DELETE eingerichtet, read back still set: no success", async () => {
    const f = fake();
    answer(f, `DELETE ${DONE}`, OPEN);
    answer(f, `GET ${READ}`, DONE_STATE);
    const error = await caught(confirmed(sets(f), { operation: "eingerichtet", event_id: fest, eingerichtet: false }));
    expect(error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(writes(f)).toHaveLength(1);
  });

  test("422 schritt_unbekannt, 409 and 404 of a write: their reasons, nothing read back", async () => {
    for (const [status, code, service, reason] of [
      [422, "VALIDATION_FAILED", "schritt_unbekannt", "festival_setup_schritt_unbekannt"],
      [409, "CONFLICT", "keine_festwurzel", "festival_setup_keine_festwurzel"],
      [409, "CONFLICT", "kein_fest", "festival_setup_kein_fest"],
      [404, "NOT_FOUND", "nicht_gefunden", "festival_setup_nicht_gefunden"],
    ] as const) {
      const f = fake();
      f.fails.set(`PUT ${skipPath("gestalten")}`, { status, code, body: { code: service } });
      const error = await caught(run(sets(f), SET, { operation: "uebersprungen", event_id: fest, schritt: "gestalten", uebersprungen: true }));
      expect(error).toMatchObject({ code, detail: reason });
      expect(reads(f)).toEqual([]);
      const shown = publicToolError(toolContext, "https://mcp.example", error, "write", SET);
      expect((shown.structuredContent as any).detail).toBe(reason);
      expect(publicReasonSentence(code, reason, "de")).toBeTruthy();
      expect(publicReasonSentence(code, reason, "en")).toBeTruthy();
    }
  });
});

describe("FS-A6 through the connector: saved is success or SAVED_RESPONSE_UNREADABLE, never OUTCOME_UNKNOWN", () => {
  const realFetch = globalThis.fetch;
  const writesSent: string[] = [];
  afterEach(() => {
    globalThis.fetch = realFetch;
    writesSent.length = 0;
  });
  const requestContext: RequestContext = {
    request_id: "a7a7a7a7-1111-4111-8111-111111111111", surface: "mcp", provider: "openai", subject_id: subject,
    oauth_grant_id: "a6a6a6a6-2222-4222-8222-222222222222", club_id: club, department_id: null,
    scopes: ["club.read", "event.read", "event.write"], capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  };
  function snapshot(): CapabilitySnapshot {
    const now = new Date();
    return {
      subject_id: subject, member_id: "a5a5a5a5-3333-4333-8333-333333333333", club_id: club, department_ids: [],
      permissions: { view_events: true, manage_events: true }, sources: [], capability_version: "C".repeat(43),
      generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
    };
  }
  function serve(written: unknown, readBack: unknown) {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = new URL(url instanceof Request ? url.url : String(url));
      const method = init?.method ?? "GET";
      if (method === "GET" && target.pathname.endsWith(`/events/${fest}`)) return Response.json({ id: fest, club_id: club, title: "Gründungsfest" });
      if (method === "GET" && target.pathname.endsWith(READ)) return Response.json(readBack);
      if (method !== "GET") {
        writesSent.push(`${method} ${target.pathname}`);
        if (target.pathname.endsWith(skipPath("gestalten"))) return Response.json(written);
      }
      return Response.json({ detail: "unexpected" }, { status: 404 });
    }) as unknown as typeof fetch;
  }
  type Answer = { isError?: boolean; structuredContent: Record<string, any> };
  async function skip(store: InMemoryDomainStateStore, key: string): Promise<Answer> {
    const transportContext: StatelessTransportContext = {
      provider_request: { request_id: requestContext.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: new Date().toISOString() },
      request: requestContext, capability_snapshot: snapshot(), backend_actor_token: "backend-actor-token-0123456789", risk: "write",
    };
    const server = createRuntimeServer({
      // A DEV-only action runs only against the fixed DEV upstreams (dev-personas-kennwort v1 § 2.3); fetch is stubbed.
      environment: "development", api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth", public_origin: "https://mcpdev.comvenio.app",
      context: transportContext, domain_state_store: store, release_scope: "full_connector_v1",
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
    try {
      return await client.callTool({ name: domainToolName(SET), arguments: { input: { operation: "uebersprungen", event_id: fest, schritt: "gestalten", uebersprungen: true }, idempotency_key: key } }) as unknown as Answer;
    } finally {
      await client.close();
    }
  }

  test("the follow-up state read back: success with the state, one write", async () => {
    const state = skipped(OPEN, "gestalten", true);
    serve(state, state);
    const store = new InMemoryDomainStateStore();
    try {
      const answer = await skip(store, "a4a4a4a4-0001-4001-8001-000000000001");
      expect(answer.isError).not.toBe(true);
      expect(answer.structuredContent.result).toEqual(state);
      expect(writesSent).toHaveLength(1);
      expect(writesSent[0]!.startsWith("PUT ") && writesSent[0]!.endsWith(skipPath("gestalten"))).toBe(true);
    } finally {
      await store.close();
    }
  });

  for (const [name, written, readBack] of [
    ["the read-back does not show the step skipped", skipped(OPEN, "gestalten", true), OPEN],
    ["the write answer of another form", { gespeichert: true }, skipped(OPEN, "gestalten", true)],
  ] as const) {
    test(`${name}: SAVED_RESPONSE_UNREADABLE, never "saved", one write`, async () => {
      serve(written, readBack);
      const store = new InMemoryDomainStateStore();
      try {
        const answer = await skip(store, "a4a4a4a4-0002-4002-8002-000000000002");
        expect(answer.isError).toBe(true);
        expect(answer.structuredContent).toMatchObject({ code: "SAVED_RESPONSE_UNREADABLE" });
        expect(JSON.stringify(answer)).not.toContain("OUTCOME_UNKNOWN");
        expect(writesSent).toHaveLength(1);
      } finally {
        await store.close();
      }
    });
  }
});

describe("§ 6: the documentation names both actions, DEV only and null", () => {
  for (const file of ["docs/veranstaltungen.md", "docs/en/veranstaltungen.md"]) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      const start = text.indexOf("cai.event.48.festival_setup");
      expect(start).toBeGreaterThan(-1);
      const section = text.slice(text.lastIndexOf("\n### ", start), text.indexOf("\n### ", start + 1) === -1 ? undefined : text.indexOf("\n### ", start + 1));
      expect(section).toMatch(/nur DEV|DEV only/u);
      expect(section).toContain("cai.event.49.festival_setup_set");
      expect(section).toContain("SAVED_RESPONSE_UNREADABLE");
      for (const word of ["null", "eingerichtet_at", "uebersprungen"]) expect(section).toContain(word);
    });
  }
  for (const file of ["docs/fehlerbilder.md", "docs/en/fehlerbilder.md"]) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      for (const reason of ["festival_setup_nicht_gefunden", "festival_setup_keine_festwurzel", "festival_setup_kein_fest", "festival_setup_schritt_unbekannt"]) {
        expect(text).toContain(reason);
      }
    });
  }
});
