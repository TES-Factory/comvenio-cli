// Contract event-weather-proxy v1.1 § 6: cai.event.04.update takes the structured venue, show and
// update read the planner's venue route, venue_invalid passes as a reviewed form.
import { describe, expect, test } from "bun:test";

import { createConnectorError } from "@comvenio/connector-contracts";

import { storedWriteResult } from "../src/domain-runtime.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation, VENUE_ATTRIBUTION } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const context = { club_id: club, request_id: "synthetic", timezone: "Europe/Berlin" } as unknown as Args[3];

const VENUE_ROW = {
  event_id: event,
  venue_street: "Hauptstraße 1",
  venue_postal_code: "83043",
  venue_city: "Bad Aibling",
  venue_country: "DE",
  venue_lat: 47.86,
  venue_lng: 12.01,
  venue_coord_source: "geocoded",
  venue_geocode_status: "ok",
  venue_geocoded_at: "2026-12-08T10:00:00+00:00",
  venue_revision: 3,
  attribution: { text: "x", url: "https://www.openstreetmap.org/copyright" },
  internal_note: "must not pass",
};

function client(venue: () => unknown) {
  const requests: { method: string; path: string; body?: unknown }[] = [];
  const fake = {
    request: async (request: { method: string; path: string; body?: unknown; context: { request_id: string } }) => {
      requests.push({ method: request.method, path: request.path, ...(request.body !== undefined ? { body: request.body } : {}) });
      if (request.method === "GET" && request.path === `/events/${event}/venue`) return venue();
      if (request.method === "GET" && request.path === `/events/${event}`) return { id: event, club_id: club, title: "Fest", start_time: null, end_time: null };
      return { id: event, club_id: club, title: "Fest" };
    },
  } as unknown as Args[4];
  return { fake, requests };
}

const update = (changes: Record<string, unknown>) =>
  K8_ACTION_SCHEMAS["cai.event.04.update"].input.parse({ club_id: club, event_id: event, changes }) as Args[2];
const show = () => K8_ACTION_SCHEMAS["cai.event.02.show"].input.parse({ club_id: club, event_id: event }) as Args[2];
const denied = () => { throw createConnectorError({ code: "PERMISSION_DENIED", message: "x", request_id: "r", retryable: false }); };
const unavailable = () => { throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "x", request_id: "r", retryable: true }); };

describe("input of cai.event.04.update", () => {
  test("takes the writable venue fields and venue_geocode", () => {
    const parsed = K8_ACTION_SCHEMAS["cai.event.04.update"].input.safeParse({ club_id: club, event_id: event, changes: {
      venue_street: "Hauptstraße 1", venue_postal_code: "83043", venue_city: "Bad Aibling", venue_country: "DE", venue_geocode: true,
    } });
    expect(parsed.success).toBe(true);
    expect(K8_ACTION_SCHEMAS["cai.event.04.update"].input.safeParse({ club_id: club, event_id: event, changes: { venue_lat: null, venue_lng: null } }).success).toBe(true);
  });

  test("refuses the read-only fields, bounds and unknown venue keys", () => {
    for (const changes of [
      { venue_coord_source: "manual" }, { venue_revision: 1 }, { venue_geocode_status: "ok" }, { venue_geocoded_at: "2026-12-08" },
      { venue_lat: 91, venue_lng: 0 }, { venue_lat: 0, venue_lng: -181 }, { venue_country: "DEU" }, { venue_street: "x".repeat(201) },
      { venue_postal_code: "x".repeat(21) }, { venue_city: "x".repeat(121) }, { venue_geocode: "yes" }, { venue_name: "Festplatz" },
    ]) {
      expect(K8_ACTION_SCHEMAS["cai.event.04.update"].input.safeParse({ club_id: club, event_id: event, changes }).success, JSON.stringify(changes)).toBe(false);
    }
  });

  test("trims first and counts code points like venue.py; an empty country clears (finding 3)", () => {
    const parse = (changes: Record<string, unknown>) =>
      K8_ACTION_SCHEMAS["cai.event.04.update"].input.safeParse({ club_id: club, event_id: event, changes });
    expect(parse({ venue_country: "" }).success).toBe(true);
    const lower = parse({ venue_country: " de " });
    expect(lower.success).toBe(true);
    expect((lower.data as { changes: { venue_country: string } }).changes.venue_country).toBe("de");
    expect(parse({ venue_city: `  ${"x".repeat(120)}  ` }).success).toBe(true);
    expect(parse({ venue_street: "🏰".repeat(200) }).success).toBe(true);
    expect(parse({ venue_street: "🏰".repeat(201) }).success).toBe(false);
  });

  test("an update without event_complexity sends none (no fallback to a simple event)", () => {
    expect(update({ venue_city: "Rosenheim" })).toEqual({ club_id: club, event_id: event, changes: { venue_city: "Rosenheim" } } as unknown as Args[2]);
    expect((update({ event_complexity: "multi_day" }) as { changes: Record<string, unknown> }).changes).toEqual({ event_complexity: "multi_day" });
  });

  test("the description of venue_geocode names what goes to Nominatim", () => {
    const text = JSON.stringify(K8_ACTION_SCHEMAS["cai.event.04.update"].input.toJSONSchema?.() ?? {});
    expect(text).toContain("Sendet nur PLZ, Ort und Land an Nominatim (OpenStreetMap Foundation, UK); die Straße nicht.");
  });
});

describe("routes", () => {
  test("show and update declare the venue read", () => {
    const routes = (actionId: keyof typeof K8_ACTION_DEFINITIONS, name: string) =>
      K8_ACTION_DEFINITIONS[actionId].operations[name]!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template} ${r.purpose}`);
    expect(routes("cai.event.02.show", "show")).toEqual(["GET /events/{event_id} read", "GET /events/{event_id}/venue read"]);
    expect(routes("cai.event.04.update", "update")).toEqual(["GET /events/{event_id} preflight", "PATCH /events/{event_id} mutation", "GET /events/{event_id}/venue read"]);
    expect(K8_ACTION_DEFINITIONS["cai.event.04.update"].operations.update!.risk_class).toBe("reversible_write");
    // The possible Nominatim lookup is a third-party effect (finding 5).
    expect(K8_ACTION_DEFINITIONS["cai.event.04.update"].operations.update!.external_effect).toBe("third_party");
    // Scopes and rights of both operations (finding 7).
    const show = K8_ACTION_DEFINITIONS["cai.event.02.show"].operations.show! as unknown as Record<string, unknown>;
    const upd = K8_ACTION_DEFINITIONS["cai.event.04.update"].operations.update! as unknown as Record<string, unknown>;
    expect(JSON.stringify([show.required_scopes, show.permission_policy])).toContain("event.read");
    expect(JSON.stringify([show.required_scopes, show.permission_policy])).toContain("view_events");
    expect(JSON.stringify([upd.required_scopes, upd.permission_policy])).toContain("event.write");
    expect(JSON.stringify([upd.required_scopes, upd.permission_policy])).toContain("manage_events");
  });
});

describe("cai.event.04.update", () => {
  test("a PATCH with venue fields reads the venue route and passes only its reviewed fields", async () => {
    const { fake, requests } = client(() => VENUE_ROW);
    const answer = await executeK8Operation("cai.event.04.update", "update", update({ venue_postal_code: "83043", venue_geocode: true }), context, fake) as Record<string, unknown>;
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /events/${event}`, `PATCH /events/${event}`, `GET /events/${event}/venue`]);
    expect(requests[1]!.body).toEqual({ venue_postal_code: "83043", venue_geocode: true });
    expect(answer.venue).toEqual({
      venue_street: "Hauptstraße 1", venue_postal_code: "83043", venue_city: "Bad Aibling", venue_country: "DE",
      venue_coord_source: "geocoded", venue_geocode_status: "ok", venue_geocoded_at: "2026-12-08T10:00:00+00:00",
      venue_lat: 47.86, venue_lng: 12.01, venue_revision: 3, attribution: VENUE_ATTRIBUTION,
    });
    expect(VENUE_ATTRIBUTION).toBe("Koordinate ermittelt mit Nominatim · © OpenStreetMap-Mitwirkende (https://www.openstreetmap.org/copyright)");
  });

  test("a manual coordinate carries no attribution", async () => {
    const { fake } = client(() => ({ ...VENUE_ROW, venue_coord_source: "manual", venue_geocode_status: null }));
    const answer = await executeK8Operation("cai.event.04.update", "update", update({ venue_lat: 47.86, venue_lng: 12.01 }), context, fake) as Record<string, Record<string, unknown>>;
    expect(answer.venue!.attribution).toBeNull();
    expect(answer.venue!.venue_coord_source).toBe("manual");
  });

  test("a PATCH without venue fields reads no venue", async () => {
    const { fake, requests } = client(() => VENUE_ROW);
    const answer = await executeK8Operation("cai.event.04.update", "update", update({ title: "Sommerfest" }), context, fake) as Record<string, unknown>;
    expect(requests.some((r) => r.path.endsWith("/venue"))).toBe(false);
    expect("venue" in answer).toBe(false);
  });

  test("a malformed venue answer is a failed read, never an empty venue (finding 4)", async () => {
    for (const bad of [null, {}, { ...VENUE_ROW, venue_lat: 95 }, { ...VENUE_ROW, venue_coord_source: "guess" }, { ...VENUE_ROW, venue_revision: "3" }, { ...VENUE_ROW, venue_geocoded_at: "2026" }]) {
      const { fake } = client(() => bad);
      const answer = await executeK8Operation("cai.event.04.update", "update", update({ venue_city: "Rosenheim" }), context, fake) as Record<string, unknown>;
      expect(answer.venue, JSON.stringify(bad)).toBeNull();
    }
  });

  test("a repeat with the same idempotency key replays no venue (finding 2)", () => {
    const stored = storedWriteResult("cai.event.04.update", "update", { id: event, venue: { venue_street: "Hauptstraße 1" } }) as Record<string, unknown>;
    expect(stored.venue).toBeNull();
    expect(JSON.stringify(stored)).not.toContain("Hauptstraße");
    expect(stored.venue_hint).toContain("cai.event.02.show");
  });

  test("an event of another club gets no venue read (finding 1)", async () => {
    const other = "33333333-3333-4333-8333-333333333333";
    const requests: string[] = [];
    const fake = {
      request: async (request: { method: string; path: string }) => {
        requests.push(`${request.method} ${request.path}`);
        return { id: event, club_id: other, title: "Fest", start_time: null, end_time: null };
      },
    } as unknown as Args[4];
    const answer = await executeK8Operation("cai.event.02.show", "show", show(), context, fake) as Record<string, unknown>;
    expect("venue" in answer).toBe(false);
    expect(requests).toEqual([`GET /events/${event}`]);
  });

  test("a PATCH refused with 422 venue_invalid stays the error and reads no venue (finding 7)", async () => {
    const requests: string[] = [];
    const fake = {
      request: async (request: { method: string; path: string }) => {
        requests.push(`${request.method} ${request.path}`);
        if (request.method === "PATCH") {
          throw createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail: "venue_invalid: coordinate_pair", request_id: "r", retryable: false });
        }
        return { id: event, club_id: club, title: "Fest" };
      },
    } as unknown as Args[4];
    const error = await executeK8Operation("cai.event.04.update", "update", update({ venue_lat: 47.8 }), context, fake).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "venue_invalid: coordinate_pair" });
    expect(requests).toEqual([`GET /events/${event}`, `PATCH /events/${event}`]);
    const shown = publicToolError(context, "https://mcp.comvenio.app", error as never, "write", "cai.event.04.update");
    const text = JSON.stringify(shown);
    expect((shown.structuredContent as { detail?: string }).detail).toBe("venue_invalid: coordinate_pair");
    expect(text).not.toContain("47.8");
  });

  test("a failed venue read after the write leaves venue null instead of an error", async () => {
    const { fake, requests } = client(unavailable);
    const answer = await executeK8Operation("cai.event.04.update", "update", update({ venue_city: "Rosenheim" }), context, fake) as Record<string, unknown>;
    expect(requests.filter((r) => r.method === "PATCH").length).toBe(1);
    expect(answer.venue).toBeNull();
  });
});

describe("cai.event.02.show", () => {
  test("adds the venue for a planner", async () => {
    const { fake } = client(() => VENUE_ROW);
    const answer = await executeK8Operation("cai.event.02.show", "show", show(), context, fake) as Record<string, Record<string, unknown>>;
    expect(answer.venue!.venue_city).toBe("Bad Aibling");
    expect(answer.venue!.attribution).toBe(VENUE_ATTRIBUTION);
    expect(answer.venue!.internal_note).toBeUndefined();
  });

  test("leaves the venue out without manage_events (403), without an error", async () => {
    const { fake } = client(denied);
    const answer = await executeK8Operation("cai.event.02.show", "show", show(), context, fake) as Record<string, unknown>;
    expect("venue" in answer).toBe(false);
    expect(answer.title).toBe("Fest");
  });

  test("another failure of the venue read stays an error", async () => {
    const { fake } = client(unavailable);
    await expect(executeK8Operation("cai.event.02.show", "show", show(), context, fake)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });
});

describe("venue_invalid", () => {
  const shownDetail = (detail: string) =>
    (publicToolError(context, "https://mcp.comvenio.app", createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail, request_id: "r", retryable: false }), "write", "cai.event.04.update").structuredContent as { detail?: string }).detail;

  test("the reviewed reasons pass as 'venue_invalid: <reason>'", () => {
    for (const reason of ["coordinate_pair", "geocode_with_coordinate", "address_incomplete", "read_only", "unknown_field", "venue_geocode", "venue_street", "venue_postal_code", "venue_city", "venue_country", "venue_lat", "venue_lng"]) {
      expect(shownDetail(`venue_invalid: ${reason}`)).toBe(`venue_invalid: ${reason}`);
    }
  });

  test("a value or free text behind the form is cut to the form", () => {
    expect(shownDetail("venue_invalid: Hauptstraße 1")).toBe("venue_invalid");
    expect(shownDetail("venue_invalid: venue_city Max Mustermann")).toBe("venue_invalid");
  });
});
