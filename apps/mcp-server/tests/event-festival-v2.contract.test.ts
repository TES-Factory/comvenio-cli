// Contracts event-festival-guest-clubs v2 (§ 2, § 3, § 4.2, § 11.7, § 11.13, § 12.2) and
// event-festival-public-sections v1 (§ 9.1), plus simulation 2026-12-07 (S5, S7): update binds to
// the caller's version or writes onto the state read just before and says so; respond reads the
// guest club's own row for the versions and takes contact_informed only from the caller; mine is
// bound to the selected club; the festival profile is created only with If-None-Match: * and
// replaced only with If-Match. Everything stays compatible with a service still on v1, and the
// fixes of the codex round 2026-12-07 (findings 1–10) are pinned here.
import { describe, expect, test } from "bun:test";
import { createConnectorError } from "@comvenio/connector-contracts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "44444444-4444-4444-8444-444444444444";
const event = "22222222-2222-4222-8222-222222222222";
const guestClub = "33333333-3333-4333-8333-333333333333";
const GC = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as const;
const FE = "cai.event.31.festival_kinds_profile_template_apply" as const;
const context = { club_id: club, request_id: "synthetic" } as Args[3];
const LIST = `/events/${event}/guest-clubs`;
const MINE = `/events/${event}/guest-clubs/mine`;
const ROW = `/events/${event}/guest-clubs/${guestClub}`;
// update reads the festival first (codex CLI catering v3, finding 1).
const OWN_FEST = { [`GET /events/${event}`]: { id: event, club_id: club } };

type Answer = unknown | ((request: any) => unknown);
function fakeClient(answers: Record<string, Answer>, etag: string | null = null) {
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

const parse = (action: typeof GC | typeof FE, raw: Record<string, unknown>) =>
  K8_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw });

async function run(action: typeof GC | typeof FE, raw: Record<string, unknown>, answers: Record<string, Answer>, etag: string | null = null) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers, etag);
  const result = await executeK8Operation(action, raw.operation as string, input, context, client);
  expect(K8_ACTION_SCHEMAS[action].output.safeParse(result).success).toBe(true);
  return { result: result as any, requests };
}

const plannerRow = { id: guestClub, event_id: event, status: "pending", club_name: "TSV Beispiel", version: "r7" };
const selfRow = {
  id: guestClub, event_id: event, invited_club_id: club, status: "pending", club_name: "TSV Beispiel",
  festival_title: "100 Jahre FF Beispiel", festival_days: [], deadline_passed: false, public_consent: false,
  version: "s3", consent_text_version: "festival-guest-consent-v2", consent_text: "Wir sind berechtigt …",
  privacy_notice: {
    text_version: "gc-privacy-2026-12-07+abc", state: "complete", complete: true,
    controller: { name: "SV Beispiel e. V.", address: "Hauptstraße 1, 12345 Beispielort", email: "vorstand@example.org", phone: null, imprint_url: "https://web.comvenio.app/verein/x/impressum" },
    purposes: "Organisation des Fests", retention: "30 Tage nach dem letzten Festtag",
  },
};

describe("update: with the caller's version or onto the current state (v2 § 3, § 11.13)", () => {
  test("a given version is sent as If-Match", async () => {
    const { result, requests } = await run(GC, { operation: "update", event_id: event, guest_club_id: guestClub, version: "r5", changes: { attendee_count: 40 } }, { ...OWN_FEST, [`GET ${LIST}`]: [plannerRow], [`PATCH ${ROW}`]: plannerRow });
    expect(requests.map((r) => r.method)).toEqual(["GET", "GET", "PATCH"]);
    expect(requests[2]).toMatchObject({ method: "PATCH", path: ROW, if_match: "\"r5\"", body: { attendee_count: 40 } });
    expect(result).toMatchObject({ write_basis: "given_version", write_hint: "Auf die mitgegebene Fassung geschrieben." });
  });

  test("without a version the row is read first and its version sent; the answer says so", async () => {
    const { result, requests } = await run(GC, { operation: "update", event_id: event, guest_club_id: guestClub, changes: { attendee_count: 40 } }, {
      ...OWN_FEST, [`GET ${LIST}`]: [{ ...plannerRow, id: otherClub, version: "x1" }, plannerRow],
      [`PATCH ${ROW}`]: { ...plannerRow, version: "r8" },
    });
    expect(requests.map((r) => r.method)).toEqual(["GET", "GET", "PATCH"]);
    expect(requests[2].if_match).toBe("\"r7\"");
    expect(requests[2].body).toEqual({ attendee_count: 40 });
    expect(result).toMatchObject({ version: "r8", write_basis: "current_state", write_hint: "Ohne mitgegebene Fassung auf den aktuellen Stand geschrieben." });
  });

  test("a service on v1 (no version in the row) gets no If-Match, and the answer says it is unprotected", async () => {
    const { result, requests } = await run(GC, { operation: "update", event_id: event, guest_club_id: guestClub, changes: { notes: "Bus 2" } }, {
      ...OWN_FEST, [`GET ${LIST}`]: [{ ...plannerRow, version: undefined }],
      [`PATCH ${ROW}`]: plannerRow,
    });
    expect(requests[2].if_match).toBeUndefined();
    expect(result).toMatchObject({ write_basis: "unprotected" });
  });

  test("finding 3: a given version is refused while the service checks none (v1), nothing written", async () => {
    const input = K8_ACTION_SCHEMAS[GC].input.parse({ club_id: club, operation: "update", event_id: event, guest_club_id: guestClub, version: "r5", changes: { attendee_count: 40 } }) as Args[2];
    const { client, requests } = fakeClient({ ...OWN_FEST, [`GET ${LIST}`]: [{ ...plannerRow, version: undefined }], [`PATCH ${ROW}`]: plannerRow });
    await expect(executeK8Operation(GC, "update", input, context, client)).rejects.toMatchObject({ code: "CONFLICT", detail: "festival_version_unsupported" });
    expect(requests.map((r) => r.method)).toEqual(["GET", "GET"]);
  });

  test("finding 6: an upper-case id finds its row; a missing row stops the write", async () => {
    const { requests } = await run(GC, { operation: "update", event_id: event, guest_club_id: guestClub.toUpperCase(), changes: { notes: "x" } }, {
      ...OWN_FEST, [`GET ${LIST}`]: [plannerRow],
      [`PATCH ${ROW.replace(guestClub, guestClub.toUpperCase())}`]: plannerRow,
    });
    expect(requests[2].if_match).toBe("\"r7\"");
    const input = K8_ACTION_SCHEMAS[GC].input.parse({ club_id: club, operation: "update", event_id: event, guest_club_id: guestClub, changes: { notes: "x" } }) as Args[2];
    const { client, requests: none } = fakeClient({ ...OWN_FEST, [`GET ${LIST}`]: [{ ...plannerRow, id: otherClub }], [`PATCH ${ROW}`]: plannerRow });
    await expect(executeK8Operation(GC, "update", input, context, client)).rejects.toMatchObject({ code: "NOT_FOUND", detail: "festival_guest_club_missing" });
    expect(none.map((r) => r.method)).toEqual(["GET", "GET"]);
  });

  test("a stale version ends in the conflict, written once and not retried", async () => {
    const conflict = createConnectorError({ code: "CONFLICT", message: "HTTP 412", detail: "Der Gastverein wurde inzwischen geändert", request_id: "synthetic", retryable: false });
    const input = K8_ACTION_SCHEMAS[GC].input.parse({ club_id: club, operation: "update", event_id: event, guest_club_id: guestClub, version: "r5", changes: { attendee_count: 40 } }) as Args[2];
    const { client, requests } = fakeClient({ ...OWN_FEST, [`GET ${LIST}`]: [plannerRow], [`PATCH ${ROW}`]: () => { throw conflict; } });
    await expect(executeK8Operation(GC, "update", input, context, client)).rejects.toMatchObject({ code: "CONFLICT", detail: "Der Gastverein wurde inzwischen geändert" });
    expect(requests.filter((r) => r.method === "PATCH")).toHaveLength(1);
  });

  test("the version must not be empty", () => {
    expect(parse(GC, { operation: "update", event_id: event, guest_club_id: guestClub, version: "", changes: { attendee_count: 1 } }).success).toBe(false);
  });
});

describe("respond: versions read from mine, contact_informed only from the caller (v2 § 4.2, § 11.7, § 12.2)", () => {
  test("reads mine of the selected club and sends row version and text versions", async () => {
    const { requests } = await run(GC, { operation: "respond", event_id: event, guest_club_id: guestClub, version: "s3", privacy_notice_version: "gc-privacy-2026-12-07+abc", consent_text_version: "festival-guest-consent-v2", response: { accept: true, attendee_count: 25, public_consent: true } }, {
      [`GET ${MINE}`]: [selfRow],
      [`POST ${ROW}/respond`]: selfRow,
    });
    expect(requests[0]).toMatchObject({ method: "GET", path: MINE, query: { club_id: club } });
    expect(requests[1]).toMatchObject({ method: "POST", if_match: "\"s3\"" });
    expect(requests[1].body).toEqual({
      accept: true, attendee_count: 25, public_consent: true,
      privacy_notice_version: "gc-privacy-2026-12-07+abc", consent_text_version: "festival-guest-consent-v2",
    });
  });

  test("the consent text version goes along only with public_consent: true", async () => {
    for (const response of [{ accept: true }, { accept: true, public_consent: false }]) {
      const { requests } = await run(GC, { operation: "respond", event_id: event, guest_club_id: guestClub, response }, { [`GET ${MINE}`]: [selfRow], [`POST ${ROW}/respond`]: selfRow });
      expect(requests[1].body.consent_text_version).toBeUndefined();
      expect(requests[1].body.privacy_notice_version).toBe("gc-privacy-2026-12-07+abc");
    }
  });

  test("the caller's version wins over the one read", async () => {
    const { requests } = await run(GC, { operation: "respond", event_id: event, guest_club_id: guestClub, version: "\"s1\"", response: { accept: false } }, { [`GET ${MINE}`]: [selfRow], [`POST ${ROW}/respond`]: selfRow });
    expect(requests[1].if_match).toBe("\"s1\"");
  });

  test("a festival-day contact without contact_informed is refused before any call", () => {
    const respond = (response: Record<string, unknown>) => parse(GC, { operation: "respond", event_id: event, guest_club_id: guestClub, response }).success;
    expect(respond({ accept: true, contact_name: "Erika Muster" })).toBe(false);
    expect(respond({ accept: true, contact_phone: "+49 170 1234567" })).toBe(false);
    expect(respond({ accept: true, contact_name: "Erika Muster", contact_informed: false })).toBe(false);
    expect(respond({ accept: true, contact_name: "Erika Muster", contact_informed: true })).toBe(true);
    expect(respond({ accept: true, contact_name: null })).toBe(true);
    expect(respond({ accept: true, contact_name: "  " })).toBe(true);
    expect(respond({ accept: true })).toBe(true);
  });

  test("contact_informed is sent as the caller gave it, never added by the action", async () => {
    const withContact = await run(GC, { operation: "respond", event_id: event, guest_club_id: guestClub, response: { accept: true, contact_name: "Erika Muster", contact_informed: true } }, { [`GET ${MINE}`]: [{ ...selfRow, contact_name: "Alt" }], [`POST ${ROW}/respond`]: selfRow });
    expect(withContact.requests[1].body).toMatchObject({ contact_name: "Erika Muster", contact_informed: true });
    const without = await run(GC, { operation: "respond", event_id: event, guest_club_id: guestClub, response: { accept: true } }, { [`GET ${MINE}`]: [{ ...selfRow, contact_name: "Alt" }], [`POST ${ROW}/respond`]: selfRow });
    expect("contact_informed" in without.requests[1].body).toBe(false);
  });

  test("finding 5: text versions the caller gives are sent as given", async () => {
    const { requests } = await run(GC, { operation: "respond", event_id: event, guest_club_id: guestClub, version: "s3", privacy_notice_version: "gc-privacy-A", consent_text_version: "festival-guest-consent-v2", response: { accept: true, public_consent: true } }, { [`GET ${MINE}`]: [selfRow], [`POST ${ROW}/respond`]: selfRow });
    expect(requests[1].body).toMatchObject({ privacy_notice_version: "gc-privacy-A", consent_text_version: "festival-guest-consent-v2" });
  });

  test("finding 4: a consent needs the versions the caller showed; a service without versions (v1) takes none", async () => {
    const v1Row = { id: guestClub, event_id: event, status: "pending", club_name: "TSV Beispiel", public_consent: false, consent_text_version: "festival-guest-consent-v1" };
    const input = K8_ACTION_SCHEMAS[GC].input.parse({ club_id: club, operation: "respond", event_id: event, guest_club_id: guestClub, response: { accept: true, public_consent: true } }) as Args[2];
    const { client, requests } = fakeClient({ [`GET ${MINE}`]: [v1Row], [`POST ${ROW}/respond`]: v1Row });
    // codex CLI catering, finding 4: nothing read here stands in for what the caller showed.
    await expect(executeK8Operation(GC, "respond", input, context, client)).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_switch_on_needs_versions" });
    expect(requests).toHaveLength(0);
    const shown = K8_ACTION_SCHEMAS[GC].input.parse({ club_id: club, operation: "respond", event_id: event, guest_club_id: guestClub, version: "s1", privacy_notice_version: "p1", consent_text_version: "festival-guest-consent-v1", response: { accept: true, public_consent: true } }) as Args[2];
    await expect(executeK8Operation(GC, "respond", shown, context, fakeClient({ [`GET ${MINE}`]: [v1Row] }).client)).rejects.toMatchObject({ detail: "festival_version_unsupported" });
    const versioned = K8_ACTION_SCHEMAS[GC].input.parse({ club_id: club, operation: "respond", event_id: event, guest_club_id: guestClub, version: "s1", response: { accept: true } }) as Args[2];
    await expect(executeK8Operation(GC, "respond", versioned, context, fakeClient({ [`GET ${MINE}`]: [v1Row] }).client)).rejects.toMatchObject({ detail: "festival_version_unsupported" });
  });

  test("a row of another club or no row at all: nothing is sent", async () => {
    for (const rows of [[{ ...selfRow, invited_club_id: otherClub }], [], [{ ...selfRow, id: otherClub }], [{ ...selfRow, invited_club_id: otherClub.toUpperCase() }]]) {
      const input = K8_ACTION_SCHEMAS[GC].input.parse({ club_id: club, operation: "respond", event_id: event, guest_club_id: guestClub, response: { accept: true } }) as Args[2];
      const { client, requests } = fakeClient({ [`GET ${MINE}`]: rows, [`POST ${ROW}/respond`]: selfRow });
      await expect(executeK8Operation(GC, "respond", input, context, client)).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(requests.map((r) => r.method)).toEqual(["GET"]);
    }
  });

  test("a service on v1 (no versions in the row) gets the plain response", async () => {
    const v1Row = { id: guestClub, event_id: event, status: "pending", club_name: "TSV Beispiel", consent_text_version: "festival-guest-consent-v1" };
    const { requests } = await run(GC, { operation: "respond", event_id: event, guest_club_id: guestClub, response: { accept: true } }, { [`GET ${MINE}`]: [v1Row], [`POST ${ROW}/respond`]: v1Row });
    expect(requests[1].if_match).toBeUndefined();
    expect(requests[1].body).toEqual({ accept: true });
  });
});

describe("mine: bound to the selected club (v2 § 2)", () => {
  test("sends club_id; the host's notice stays whole, the guest's contact stays masked (finding 9, 10)", async () => {
    const logo = "55555555-5555-4555-8555-555555555555";
    const row = { ...selfRow, logo_file_id: logo, contact_name: "Erika Muster", privacy_notice: { ...selfRow.privacy_notice, controller: { ...selfRow.privacy_notice.controller, imprint_url: null, legal_form: "eingetragener Verein", register_number: "VR 123", representatives: ["Vorsitzende: Anna Beispiel"] } } };
    const { result, requests } = await run(GC, { operation: "mine", event_id: event }, { [`GET ${MINE}`]: [row, { ...selfRow, id: otherClub, invited_club_id: otherClub }] });
    expect(requests[0]).toMatchObject({ method: "GET", path: MINE, query: { club_id: club } });
    const parsed = K8_ACTION_SCHEMAS[GC].output.parse(result) as any[];
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ version: "s3", logo_file_id: logo, contact_name_masked: "***" });
    expect(parsed[0].contact_name).toBeUndefined();
    expect(parsed[0].privacy_notice.controller).toEqual({ name: "SV Beispiel e. V.", address: "Hauptstraße 1, 12345 Beispielort", email: "vorstand@example.org", phone: null, imprint_url: null, legal_form: "eingetragener Verein", register_number: "VR 123", representatives: ["Vorsitzende: Anna Beispiel"] });
  });

  test("finding 1: a service on v1 (rows without invited_club_id) gives nothing out", async () => {
    const input = K8_ACTION_SCHEMAS[GC].input.parse({ club_id: club, operation: "mine", event_id: event }) as Args[2];
    const { client } = fakeClient({ [`GET ${MINE}`]: [{ ...selfRow, invited_club_id: undefined }] });
    await expect(executeK8Operation(GC, "mine", input, context, client)).rejects.toMatchObject({ code: "CONFLICT", detail: "festival_club_unbound" });
  });

  test("finding 7: mine needs manage_events, read scope", () => {
    const mine = K8_ACTION_DEFINITIONS[GC].operations.mine!;
    expect(mine.risk_class).toBe("read");
    expect(mine.required_scopes).toEqual(["event.read"]);
    expect(JSON.stringify(mine.permission_policy)).toContain("manage_events");
    expect(JSON.stringify(mine.permission_policy)).not.toContain("view_events");
  });
});

describe("festival profile: create with If-None-Match, replace with If-Match (public-sections v1 § 9.1, S7)", () => {
  const profile = { festival_kind: "founding_anniversary", anniversary_years: 100, motto: "Hundert Jahre" };
  const FEST = { [`GET /events/${event}`]: { id: event, club_id: club, title: "100 Jahre" } };

  test("without a version the write may only create", async () => {
    const { result, requests } = await run(FE, { operation: "profile_set", event_id: event, profile }, { ...FEST, [`PUT /events/${event}/festival-profile`]: { id: guestClub, event_id: event, ...profile } }, "\"p1\"");
    expect(requests[1]).toMatchObject({ method: "PUT", create_only: true });
    expect(requests[1].if_match).toBeUndefined();
    expect(requests[1].body).toMatchObject({ ...profile, show_countdown: true, greetings: [], travel: {}, faq: [], show_guest_clubs: true, show_parade: true });
    expect(result).toMatchObject({ profile: { festival_kind: "founding_anniversary" }, version: "p1" });
  });

  test("with a version it replaces only that version", async () => {
    const { requests } = await run(FE, { operation: "profile_set", event_id: event, version: "W/\"p1\"", profile }, { ...FEST, [`PUT /events/${event}/festival-profile`]: { id: guestClub, event_id: event, ...profile } }, "\"p2\"");
    expect(requests[1].if_match).toBe("\"p1\"");
    expect(requests[1].create_only).toBeUndefined();
  });

  test("finding 2: the festival of another club is not written", async () => {
    const input = K8_ACTION_SCHEMAS[FE].input.parse({ club_id: club, operation: "profile_set", event_id: event, profile }) as Args[2];
    const { client, requests } = fakeClient({ [`GET /events/${event}`]: { id: event, club_id: otherClub }, [`PUT /events/${event}/festival-profile`]: {} });
    await expect(executeK8Operation(FE, "profile_set", input, context, client)).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "festival_not_in_club" });
    expect(requests.map((r) => r.method)).toEqual(["GET"]);
  });

  test("finding 8: the preview names dropped greetings and photos that will be deleted", async () => {
    const photo = "66666666-6666-4666-8666-666666666666";
    const current = { id: guestClub, event_id: event, ...profile, greetings: [{ author_name: "Landrat", text: "Grüß Gott", photo_file_id: photo, photo_consent: true }, { author_name: "Pfarrer", text: "Segen" }] };
    const input = K8_ACTION_SCHEMAS[FE].input.parse({ club_id: club, operation: "profile_set", event_id: event, version: "p1", profile }) as any;
    const { client } = fakeClient({ ...FEST, [`GET /events/${event}/festival-profile`]: current });
    const preview = await buildEventPreview(K8_ACTION_DEFINITIONS[FE], K8_ACTION_DEFINITIONS[FE].operations.profile_set!, input, context, client);
    expect(preview.effects).toContainEqual({ type: "profile_replacement", removed_greetings: 2, removed_photos: 1 });
    expect(preview.effects).toContainEqual({ type: "destructive_change", recoverable: false });
  });

  test("profile_set is confirmed and public", () => {
    const definition = K8_ACTION_DEFINITIONS[FE].operations.profile_set!;
    expect(definition.risk_class).toBe("critical_write");
    expect(definition.execution_gate).toBe("event_confirmation");
    expect(definition.external_effect).toBe("comvenio_public");
  });

  test("the profile is checked like FestivalProfileWrite before any call", () => {
    const set = (value: Record<string, unknown>) => parse(FE, { operation: "profile_set", event_id: event, profile: { festival_kind: "festival", ...value } }).success;
    expect(set({})).toBe(true);
    expect(set({ greetings: [{ author_name: "Bürgermeisterin", text: "Grüß Gott", photo_file_id: guestClub }] })).toBe(false);
    expect(set({ greetings: [{ author_name: "Bürgermeisterin", text: "Grüß Gott", photo_file_id: guestClub, photo_consent: true, public_basis: "public_office" }] })).toBe(true);
    expect(set({ parade_route: { polyline: [[48.9, 12.6]] } })).toBe(true);
    expect(set({ parade_route: { polyline: [[91, 12.6]] } })).toBe(false);
    expect(set({ parade_route: { polyline: [[48.9]] } })).toBe(false);
    expect(set({ setup_day: "2027-06-10" })).toBe(true);
    expect(set({ setup_day: "10.06.2027" })).toBe(false);
    expect(set({ anniversary_years: 0 })).toBe(false);
    expect(set({ travel: { parking: "Sportplatz", wifi: "x" } })).toBe(false);
    expect(set({ show_rights: true })).toBe(false);
    expect(parse(FE, { operation: "profile_set", event_id: event, profile: {} }).success).toBe(false);
  });

  test("profile answers the profile with its version, null without one", async () => {
    const { result } = await run(FE, { operation: "profile", event_id: event }, { [`GET /events/${event}/festival-profile`]: { id: guestClub, event_id: event, ...profile } }, "\"p4\"");
    expect(result).toMatchObject({ profile: { motto: "Hundert Jahre" }, version: "p4" });
    const input = K8_ACTION_SCHEMAS[FE].input.parse({ club_id: club, operation: "profile", event_id: event }) as Args[2];
    const missing = createConnectorError({ code: "NOT_FOUND", message: "HTTP 404", detail: "Noch kein Festprofil", request_id: "synthetic", retryable: false });
    const { client } = fakeClient({ [`GET /events/${event}/festival-profile`]: () => { throw missing; } });
    expect(await executeK8Operation(FE, "profile", input, context, client)).toBeNull();
  });
});

describe("refusals before the write carry their fixed sentence", () => {
  for (const [code, reason, sentence] of [
    ["CONFLICT", "festival_version_unsupported", "Der Festdienst prüft noch keine Fassungen"],
    ["CONFLICT", "festival_consent_needs_version", "Eine öffentliche Freigabe ist erst möglich"],
    ["CONFLICT", "festival_club_unbound", "noch nicht dem gewählten Verein zu"],
    ["NOT_FOUND", "festival_guest_club_not_in_club", "gehört nicht zum gewählten Verein"],
    ["VALIDATION_FAILED", "festival_not_in_club", "Das Fest gehört nicht zum gewählten Verein"],
    ["VALIDATION_FAILED", "festival_weak_version", "ohne W/"],
    ["VALIDATION_FAILED", "festival_switch_on_needs_versions", "Eine Freigabe geht nur mit den gezeigten Fassungen"],
  ] as const) {
    test(reason, () => {
      const result = publicToolError({ request_id: "r", scopes: ["event.write"] } as never, "https://example.org", createConnectorError({ code, message: "intern", detail: reason, request_id: "r", retryable: false }), "write", GC);
      expect(JSON.stringify(result)).toContain(sentence);
    });
  }
});
