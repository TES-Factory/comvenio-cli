import { describe, expect, test } from "bun:test";
import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { JsonValue } from "@comvenio/connector-contracts";

import { K9_ACTION_DEFINITIONS as definitions } from "../src/tools/meeting-tournament/definitions.ts";
import { executeK9Operation } from "../src/tools/meeting-tournament/handlers.ts";
import { K9_ACTION_SCHEMAS as schemas } from "../src/tools/meeting-tournament/schemas.ts";
import type { K9ActionId } from "../src/tools/meeting-tournament/types.ts";
import { answering, recordedConnector, type Answer, type Row } from "./support/recorded.ts";
import { samePerson, throughRuntime } from "./support/runtime.ts";

// What the three deletions of the old tournament area say and send about the place bookings
// (contract turnier-platzbuchung v1 and v1.1, § 3, § 4, § 6). Names and ids are invented.

const HOST = "00000000-0000-4000-8000-00000000c001";
const TOURNAMENT = "00000000-0000-4000-8000-0000000000a1", MATCH = "00000000-0000-4000-8000-0000000000b2";
const remove = "cai.tournament.11.delete", clear = "cai.tournament.21.matches_clear", drop = "cai.tournament.30.match_delete";
const FINAL = "Das lässt sich nicht rückgängig machen.";
const CANCELS = "Platzbuchungen: Vom Turnier angelegte künftige werden samt Zusatzbuchungen storniert, übrige bleiben im Kalender.";
const KEEPS = "Platzbuchungen: Alle bleiben im Kalender, auch die vom Turnier angelegten.";

const head: Answer = { method: "GET", path: `/tournaments/${TOURNAMENT}`, query: {}, request: null, status: 200, body: { id: TOURNAMENT, title: "Altes Turnier", status: "active" } };

interface Case { action: K9ActionId; input: Row; method: string; path: string; query: Record<string, string>; reads: Answer[]; summary: (booking: string) => string }
const CASES: Case[] = [
  { action: remove, input: { tournament_id: TOURNAMENT }, method: "DELETE", path: `/tournaments/${TOURNAMENT}`, query: {}, reads: [head],
    summary: (booking) => `Turnier „Altes Turnier“ löschen. ${booking} ${FINAL}` },
  { action: clear, input: { tournament_id: TOURNAMENT }, method: "POST", path: `/tournaments/${TOURNAMENT}/matches/clear`, query: { phase: "all" }, reads: [head],
    summary: (booking) => `Spielplan von Turnier „Altes Turnier“ leeren (alle Spiele). ${booking} ${FINAL}` },
  { action: drop, input: { match_id: MATCH }, method: "DELETE", path: `/matches/${MATCH}`, query: {}, reads: [],
    summary: (booking) => `Spiel löschen. ${booking} ${FINAL}` },
];

const written = (order: Case, query: Record<string, string>, status = 200, body: JsonValue = null): Answer =>
  ({ method: order.method, path: order.path, query, request: null, status, body });
const connector = (order: Case, answer: Answer) => recordedConnector({}, HOST, [...order.reads, answer]);

describe("booking on the deletions of the old area", () => {
  test.each(CASES)("$action without booking: nothing is sent, the preview says what is cancelled", async (order) => {
    const { confirmed } = connector(order, written(order, order.query));
    const { summary, write } = await confirmed(order.action, order.input);
    expect(summary).toBe(order.summary(CANCELS));
    expect(write.query).toEqual(order.query);
    expect(write.body).toBeNull();
  });

  test.each(CASES.flatMap((order) => (["cancel", "keep"] as const).map((booking) => ({ ...order, booking }))))(
    "$action sends booking=$booking", async (order) => {
      const query = { ...order.query, booking: order.booking };
      const { confirmed } = connector(order, written(order, query));
      const { summary, write } = await confirmed(order.action, { ...order.input, booking: order.booking });
      expect(summary).toBe(order.summary(order.booking === "keep" ? KEEPS : CANCELS));
      expect(write.query).toEqual(query);
    });

  test.each(CASES)("$action takes no other value, and a confirmation holds only for what was shown", async (order) => {
    expect(schemas[order.action].input.safeParse({ club_id: HOST, ...order.input, booking: "drop" }).success).toBe(false);
    const f = connector(order, written(order, order.query));
    const { confirmation } = await f.preview(order.action, { ...order.input, booking: "keep" });
    expect((await f.refusal(order.action, { ...order.input, confirmation })).code).toBe("CONFIRMATION_MISMATCH");
    expect(f.writes()).toHaveLength(0);
  });
});

describe("what a cleared schedule answers", () => {
  test("the person reads how many bookings are cancelled and how many stay", async () => {
    const order = CASES[1]!, body = { cleared: 4, phase: "all", bookings_cancelled: 2, bookings_kept: 1 };
    const service = answering({}, [head, written(order, order.query, 200, body)]);
    const person = samePerson();
    const shown = await throughRuntime(HOST, order.action, { ...order.input }, service, { person });
    const confirmation = shown._meta?.["comvenio/confirmation"] as Record<string, unknown>;
    const done = await throughRuntime(HOST, order.action, confirmation, service, { person, confirm: true });
    await person.store.close();
    expect(done.isError).toBeFalsy();
    expect(done.structuredContent.result).toEqual(body);
  });
});

describe("why nothing was deleted", () => {
  const detail = (code: string, match_number: number | null = 3, bookings_cancelled = 0) => ({
    detail: { code, message: "Satz des Dienstes.", reason: "Text of another service", match_number, bookings_cancelled },
  });
  const KEEP = "Soll die Buchung im Kalender bleiben, sende booking: keep mit; dann wird keine Buchung storniert.";
  const REFUSALS: [string, number, JsonValue, string, string][] = [
    ["not allowed", 403, detail("booking_not_allowed"), "PERMISSION_DENIED",
      `Die Platzbuchung von Spiel 3 kann nur stornieren, wer sie angelegt hat oder Buchungen bestätigen darf. Es wurde nichts gelöscht. ${KEEP}`],
    ["refused", 409, detail("booking_not_cancelled", 3, 1), "CONFLICT",
      `Die Platzbuchung von Spiel 3 ließ sich nicht stornieren. 1 Buchung wurde schon storniert und ist vom Spiel gelöst. Es wurde nichts gelöscht. ${KEEP}`],
    ["invalid", 422, detail("booking_not_cancelled", null), "VALIDATION_FAILED",
      `Die Platzbuchung eines Spiels ließ sich nicht stornieren. Es wurde nichts gelöscht. ${KEEP}`],
    // A silent service is a definite answer of the tournament-service, not an unknown outcome.
    ["no answer", 502, detail("booking_not_cancelled", 3, 2), "CONFLICT",
      `Die Platzbuchung von Spiel 3 ließ sich nicht stornieren. 2 Buchungen wurden schon storniert und sind von ihren Spielen gelöst. Es wurde nichts gelöscht. ${KEEP}`],
    ["booked meanwhile", 409, detail("booking_changed"), "CONFLICT",
      "Spiel 3 wurde inzwischen neu gebucht. Es wurde nichts gelöscht. Hole eine neue Vorschau und bestätige noch einmal."],
    ["finished", 409, detail("tournament_finished", null), "CONFLICT",
      "Das Turnier ist beendet. Sein Spielplan mit den Ergebnissen lässt sich nicht mehr leeren. Es wurde nichts gelöscht."],
  ];

  test.each(REFUSALS)("%s", async (_name, status, body, code, sentence) => {
    for (const order of CASES) {
      const f = connector(order, written(order, order.query, status, body));
      const { confirmation } = await f.preview(order.action, order.input);
      const refused = await f.refusal(order.action, { ...order.input, confirmation });
      expect({ code: refused.code, detail: refused.detail }).toEqual({ code, detail: sentence });
      expect(f.writes()).toHaveLength(1);
    }
  });

  test("a 502 without that code stays an unknown outcome", async () => {
    const order = CASES[0]!;
    const f = connector(order, written(order, {}, 502, { detail: "bad gateway" }));
    const { confirmation } = await f.preview(order.action, order.input);
    await expect(f.call(order.action, { ...order.input, confirmation })).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });
});

describe("waiting and order", () => {
  test.each([[remove, { tournament_id: TOURNAMENT }, 120_000], [clear, { tournament_id: TOURNAMENT, phase: "all" }, 120_000], [drop, { match_id: MATCH }, undefined]] as const)(
    "%s waits long enough", async (action, input, timeout) => {
      const sent: ComvenioApiRequest[] = [];
      const client = { timeout_ms: 15000, request: async (request: ComvenioApiRequest) => { sent.push(request); return null; } } as unknown as ComvenioApiClient;
      await executeK9Operation(action, definitions[action].operations[Object.keys(definitions[action].operations)[0]!]!.operation, input, {} as never, client);
      expect(sent.map((request) => request.timeout_ms)).toEqual([timeout]);
    });

  test("a redraw clears the schedule before it resets the tournament", () => {
    const routes = definitions["cai.tournament.23.redraw"].operations.redraw!.backend_routes.map((route) => route.normalized_path_template);
    expect(routes.slice(0, 2)).toEqual(["/tournaments/{tournament_id}/matches/clear", "/tournaments/{tournament_id}/reset"]);
  });
});
