// Calls of the event-service and the supply-service that had no action (rule 11: every club function comes with its
// CLI action). Forms, bounds and refusals are those of the services on dev:
// - cai.club.48.social_connections: event-service routes/connections.py, routes/social_oauth.py (fest-social-publishing v1 § 2);
// - cai.event.41 festival_hints: routes/festival_overview.py (festival-overview v1 § 4);
// - cai.event.29 organizer_check, own_view_codes, revoke_own_view_code: routes/event_festival.py, routes/guest_club_v6.py
//   (guest-clubs v2 § 11.3, v6 § 2.3); creating a view code stays out, its answer carries the code (v6 § 11, GQ-A4);
// - cai.event.38 festival_day_areas: routes/public.py (event-seite-geruest v5 § 1);
// - cai.event.31 checklist_sync: routes/event_festival_profile.py (event-festival-checklist § 8.2);
// - cai.event.28 staff_menus: supply-service routes/menu.py (menu-sold-out-staff v1.1 § 2);
// - cai.plan.14 point_set: routes/event_map_model.py (event-lageplan-3d v6.1 § 3, LP61-A2, LP61-A4).
import { describe, expect, test } from "bun:test";
import { z } from "zod";

import { createConnectorError, type JsonValue } from "@comvenio/connector-contracts";

import { DEVELOPMENT_RELEASED_ACTION_IDS } from "../src/development-only.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
type ActionId = keyof typeof K8_ACTION_DEFINITIONS;
const SOCIAL = "cai.club.48.social_connections" as ActionId;
const MENU = "cai.event.28.menu_list_assign_unassign" as ActionId;
const GUEST = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as ActionId;
const FESTIVAL = "cai.event.31.festival_kinds_profile_template_apply" as ActionId;
const ANCHOR = "cai.event.38.public_anchor_sources" as ActionId;
const OVERVIEW = "cai.event.41.festival_overview" as ActionId;
const MODEL = "cai.plan.14.model" as ActionId;

const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const fest = "77777777-7777-4777-8777-777777777771";
const day = "77777777-7777-4777-8777-777777777772";
const guestClub = "22222222-2222-4222-8222-222222222221";
const connection = "33333333-3333-4333-8333-333333333331";
const otherConnection = "33333333-3333-4333-8333-333333333332";
const viewCode = "55555555-5555-4555-8555-555555555551";
const otherViewCode = "55555555-5555-4555-8555-555555555552";
const plan = "44444444-4444-4444-8444-444444444441";
const area = "88888888-8888-4888-8888-888888888881";
const otherArea = "88888888-8888-4888-8888-888888888882";
const card = "66666666-6666-4666-8666-666666666661";
const item = "66666666-6666-4666-8666-666666666662";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const CODE = "Zq3_rT9-xW2vB7nM4kL8pQ1sD6fG0hJ5aY3uE9iO2cX";

type Code = "CONFLICT" | "VALIDATION_FAILED" | "NOT_FOUND" | "UPSTREAM_UNAVAILABLE" | "PERMISSION_DENIED";
const upstream = (code: Code, detail: string) => createConnectorError({ code, message: "x", detail, request_id: "r", retryable: false });
/** An older service: the route is missing (404 of FastAPI), or the path has only other methods (405). */
const NO_ROUTE = upstream("NOT_FOUND", "Not Found");
const NO_METHOD = upstream("VALIDATION_FAILED", "Method Not Allowed");
/**
 * Every 404 of a write at the event-service: the client names the expected club (X-Expected-Club-Id), and the service
 * then answers one body for "missing" and "of another club" (event-write-club-guard v1 § 2.3). The texts of its routes
 * ("Noch kein Festprofil", "point not found", …) reach the CLI on reads only.
 */
const GUARDED_404 = upstream("NOT_FOUND", "Not found");

function fakeClient(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return structuredClone(answer);
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (id: ActionId, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[id].input.safeParse({ club_id: club, ...raw });
async function call(id: ActionId, raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[id].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  return { answer: executeK8Operation(id, raw.operation as string, input, context, client), requests };
}
async function run(id: ActionId, raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const { answer, requests } = await call(id, raw, answers);
  const result = await answer;
  const checked = K8_ACTION_SCHEMAS[id].output.safeParse(result);
  if (!checked.success) throw new Error(JSON.stringify(checked.error.issues));
  // The published form carries the whole answer: nothing the handler shaped is dropped.
  expect(checked.data).toEqual(result);
  return { result: result as any, requests };
}
async function refused(id: ActionId, raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const { answer, requests } = await call(id, raw, answers);
  const error = await answer.then(() => null, (e) => e);
  if (error === null) throw new Error("not refused");
  return { error: error as any, requests };
}
async function preview(id: ActionId, operation: string, raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const definition = K8_ACTION_DEFINITIONS[id];
  const { client, requests } = fakeClient(answers);
  const shown = await buildEventPreview(definition, definition.operations[operation]!, { club_id: club, operation, ...raw } as never, context, client)
    .then((value) => ({ value, error: null }), (error) => ({ value: null, error }));
  return { ...shown, requests };
}
const writes = (requests: any[]) => requests.filter((r) => r.method !== "GET");
const rc = {
  request_id: "r", surface: "mcp", provider: "anthropic", subject_id: "44444444-4444-4444-8444-444444444444",
  oauth_grant_id: "88888888-8888-4888-8888-888888888888", club_id: club, department_id: null, scopes: ["event.read", "event.write"],
  capability_version: "1", locale: "de-DE", timezone: "Europe/Berlin",
} as any;
const shown = (error: unknown, actionId: string) => {
  const result = publicToolError(rc, "https://mcp.comvenio.app", error, "write", actionId);
  return { detail: (result.structuredContent as { detail?: string }).detail, text: (result.content[0] as { text: string }).text };
};
const op = (id: ActionId, name: string) => K8_ACTION_DEFINITIONS[id].operations[name]!;
const writeRoute = (id: ActionId, name: string) => op(id, name).backend_routes.filter((r) => r.purpose !== "preflight").map((r) => `${r.service} ${r.method} ${r.normalized_path_template}`);

describe("the new operations: class, right and route", () => {
  test("reads are inline, what cannot be taken back or shows publicly is confirmed", () => {
    for (const [id, name] of [[SOCIAL, "list"], [OVERVIEW, "festival_hints"], [GUEST, "organizer_check"], [GUEST, "own_view_codes"], [ANCHOR, "festival_day_areas"], [MENU, "staff_menus"]] as const) {
      expect(op(id, name).risk_class).toBe("read");
      expect(op(id, name).execution_gate).toBe("inline");
    }
    for (const [id, name] of [[SOCIAL, "check"], [FESTIVAL, "checklist_sync"]] as const) {
      expect(op(id, name).risk_class).toBe("reversible_write");
      expect(op(id, name).execution_gate).toBe("write_safety");
    }
    for (const [id, name] of [[SOCIAL, "disconnect"], [GUEST, "revoke_own_view_code"], [MODEL, "point_set"]] as const) {
      expect(op(id, name).risk_class).toBe("critical_write");
      expect(op(id, name).execution_gate).toBe("event_confirmation");
    }
    expect(op(MODEL, "point_set").external_effect).toBe("comvenio_public");
  });
  test("the routes are those of the services", () => {
    expect(writeRoute(SOCIAL, "list")).toEqual(["event GET /clubs/{club_id}/social-connections"]);
    expect(writeRoute(SOCIAL, "check")).toEqual(["event POST /connections/{connection_id}/test"]);
    expect(writeRoute(SOCIAL, "disconnect")).toEqual(["event DELETE /connections/{connection_id}"]);
    expect(writeRoute(OVERVIEW, "festival_hints")).toEqual(["event GET /events/club/{club_id}/festival-hints"]);
    expect(writeRoute(GUEST, "organizer_check")).toEqual(["event GET /events/{event_id}/guest-clubs/organizer-check"]);
    expect(writeRoute(GUEST, "own_view_codes")).toEqual(["event GET /events/{event_id}/guest-clubs/{guest_club_id}/account-view-codes"]);
    expect(writeRoute(GUEST, "revoke_own_view_code")).toEqual(["event DELETE /events/{event_id}/guest-clubs/{guest_club_id}/account-view-codes/{code_id}"]);
    expect(writeRoute(ANCHOR, "festival_day_areas")).toEqual(["event GET /public/events/{event_id}/festtag-bereiche"]);
    expect(writeRoute(FESTIVAL, "checklist_sync")).toEqual(["event POST /events/{event_id}/festival-checklist/sync"]);
    expect(writeRoute(MENU, "staff_menus")).toEqual(["supply GET /menu/events/areas/{event_area_id}/staff-menus"]);
    expect(writeRoute(MODEL, "point_set")).toEqual(["event PATCH /events/map-plans/{plan_id}/model/points/{area_id}"]);
  });
  test("the connections need the club's settings right and stay on DEV", () => {
    expect(op(SOCIAL, "list").required_scopes).toEqual(["club.read"]);
    expect(op(SOCIAL, "check").required_scopes).toEqual(["admin.write"]);
    expect(op(SOCIAL, "disconnect").required_scopes).toEqual(["admin.write"]);
    for (const name of ["list", "check", "disconnect"]) expect(op(SOCIAL, name).permission_policy.all_of).toEqual(["manage_club_settings"]);
    expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(SOCIAL)).toBe(true);
  });
  test("the cards of the bar ask no club role: the service checks the person's area", () => {
    expect(op(MENU, "staff_menus").permission_policy).toMatchObject({ all_of: [], any_of: [] });
  });
  test("connecting an account stays in the browser: no route of the login at Instagram", () => {
    for (const definition of Object.values(K8_ACTION_DEFINITIONS)) for (const operation of Object.values(definition.operations)) {
      for (const r of operation.backend_routes) expect(r.normalized_path_template).not.toMatch(/instagram\/(start|complete|callback)/u);
    }
  });
});

const connectionRow = (extra: Record<string, unknown> = {}) => ({
  id: connection, instagram_user_id: "17841400000000001", instagram_username: "beispielverein", status: "active", lock_reason: null,
  environment: "dev", created_at: "2026-12-20T10:00:00Z", token_expires_at: "2027-02-18T10:00:00Z", ...extra,
});
const CONNECTIONS = `GET /clubs/${club}/social-connections`;
const connections = (...rows: unknown[]) => ({ [CONNECTIONS]: { available: true, connections: rows } });

describe("cai.club.48.social_connections", () => {
  test("list names account, state and expiry, never the account's number at Instagram", async () => {
    const { result } = await run(SOCIAL, { operation: "list" }, connections(connectionRow(), connectionRow({ id: otherConnection, status: "inactive", lock_reason: "token_invalid_or_revoked", token_expires_at: null })));
    expect(result).toEqual({
      available: true,
      connections: [
        { id: connection, instagram_username: "beispielverein", status: "active", lock_reason: null, environment: "dev", created_at: "2026-12-20T10:00:00Z", access_expires_at: "2027-02-18T10:00:00Z" },
        { id: otherConnection, instagram_username: "beispielverein", status: "inactive", lock_reason: "token_invalid_or_revoked", environment: "dev", created_at: "2026-12-20T10:00:00Z", access_expires_at: null },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("17841400000000001");
  });
  test("a lock reason in another form than a code word is not passed on", async () => {
    const { result } = await run(SOCIAL, { operation: "list" }, connections(connectionRow({ status: "inactive", lock_reason: "Fehler bei user@example.org" })));
    expect(result.connections[0].lock_reason).toBe("other");
  });
  test("check asks for a connection of this club and answers the state", async () => {
    const TEST = `POST /connections/${connection}/test`;
    const { result, requests } = await run(SOCIAL, { operation: "check", connection_id: connection }, { ...connections(connectionRow()), [TEST]: { connection_ok: true } });
    expect(result).toEqual({ id: connection, connection_ok: true, lock_reason: null });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([CONNECTIONS, TEST]);
    const broken = await run(SOCIAL, { operation: "check", connection_id: connection }, { ...connections(connectionRow()), [TEST]: { connection_ok: false, reason: "token_invalid_or_revoked" } });
    expect(broken.result).toEqual({ id: connection, connection_ok: false, lock_reason: "token_invalid_or_revoked" });
  });
  test("a connection of another club is refused before anything is sent", async () => {
    for (const operation of ["check", "disconnect"]) {
      const { error, requests } = await refused(SOCIAL, { operation, connection_id: otherConnection }, connections(connectionRow()));
      expect(error.code).toBe("NOT_FOUND");
      expect(writes(requests)).toEqual([]);
      expect(shown(error, SOCIAL)).toMatchObject({ detail: "social_connection_not_found" });
    }
  });
  test("Instagram not reachable: nothing changed, no unknown outcome", async () => {
    const { error } = await refused(SOCIAL, { operation: "check", connection_id: connection }, { ...connections(connectionRow()), [`POST /connections/${connection}/test`]: upstream("UPSTREAM_UNAVAILABLE", "instagram_unavailable") });
    expect(error.code).toBe("CONFLICT");
    expect(shown(error, SOCIAL).detail).toBe("social_instagram_unavailable");
    expect(shown(error, SOCIAL).text).toContain("social_instagram_unavailable");
  });
  test("disconnect says before the confirmation what ends and that only the browser connects again", async () => {
    const { value, requests } = await preview(SOCIAL, "disconnect", { connection_id: connection }, connections(connectionRow()));
    expect(writes(requests)).toEqual([]);
    expect(value!.subject).toBe("Instagram-Verbindung @beispielverein");
    expect(value!.safe_summary).toContain("Geplante Beiträge");
    expect(value!.safe_summary).toContain("im Browser");
    const missing = await preview(SOCIAL, "disconnect", { connection_id: otherConnection }, connections(connectionRow()));
    expect(missing.error).toMatchObject({ code: "NOT_FOUND", detail: "social_connection_not_found" });
  });
  test("a connection that goes between the list and the write keeps its reason", async () => {
    for (const [operation, route] of [["check", `POST /connections/${connection}/test`], ["disconnect", `DELETE /connections/${connection}`]] as const) {
      const { error } = await refused(SOCIAL, { operation, connection_id: connection }, { ...connections(connectionRow()), [route]: GUARDED_404 });
      expect(shown(error, SOCIAL).detail).toBe("social_connection_not_found");
    }
  });
  test("disconnect answers how many planned posts were locked", async () => {
    const { result } = await run(SOCIAL, { operation: "disconnect", connection_id: connection }, { ...connections(connectionRow()), [`DELETE /connections/${connection}`]: { id: connection, status: "inactive", locked_publications: 2 } });
    expect(result).toEqual({ id: connection, status: "inactive", locked_publications: 2 });
  });
});

describe("cai.event.41 festival_hints", () => {
  const HINTS = `GET /events/club/${club}/festival-hints`;
  test("the next festivals of the selected club, without an event id", async () => {
    const row = { event_id: fest, title: "Testfest", start_time: "2027-06-11T16:00:00+00:00", end_time: "2027-06-14T00:00:00+00:00", laeuft: false, planer: true };
    const { result, requests } = await run(OVERVIEW, { operation: "festival_hints" }, { [HINTS]: [row, { ...row, event_id: day, start_time: null, planer: false }] });
    expect(result).toEqual({ festival_hints: [row, { ...row, event_id: day, start_time: null, planer: false }] });
    expect(requests).toHaveLength(1);
    expect((await run(OVERVIEW, { operation: "festival_hints" }, { [HINTS]: [] })).result).toEqual({ festival_hints: [] });
  });
  test("an event id is not taken", () => {
    expect(parse(OVERVIEW, { operation: "festival_hints", event_id: fest }).success).toBe(false);
  });
});

const ownFest = { [`GET /events/${fest}`]: { id: fest, club_id: club, parent_event_id: null, title: "Testfest" } };
const foreignFest = { [`GET /events/${fest}`]: { id: fest, club_id: otherClub, parent_event_id: null, title: "Fremdes Fest" } };

describe("cai.event.29 organizer_check", () => {
  const CHECK = `GET /events/${fest}/guest-clubs/organizer-check`;
  test("the state of the club's data for the privacy notice", async () => {
    const { result } = await run(GUEST, { operation: "organizer_check", event_id: fest }, { ...ownFest, [CHECK]: { state: "incomplete", missing: ["postal_code", "email"] } });
    expect(result).toEqual({ state: "incomplete", missing: ["postal_code", "email"] });
  });
  test("a festival of another club is refused first", async () => {
    const { error, requests } = await refused(GUEST, { operation: "organizer_check", event_id: fest }, foreignFest);
    expect(error.detail).toBe("festival_not_in_club");
    expect(requests).toHaveLength(1);
  });
  test("an older service has no such route: named, not an unknown festival", async () => {
    for (const missing of [NO_ROUTE, NO_METHOD]) {
      const { error } = await refused(GUEST, { operation: "organizer_check", event_id: fest }, { ...ownFest, [CHECK]: missing });
      expect(error.code).toBe("VALIDATION_FAILED");
      expect(shown(error, GUEST).detail).toBe("event_function_unknown_service");
    }
  });
});

describe("cai.event.29 own_view_codes and revoke_own_view_code", () => {
  const MINE = `GET /events/${fest}/guest-clubs/mine`;
  const CODES = `GET /events/${fest}/guest-clubs/${guestClub}/account-view-codes`;
  const REVOKE = `DELETE /events/${fest}/guest-clubs/${guestClub}/account-view-codes/${viewCode}`;
  const mine = { [MINE]: [{ id: guestClub, invited_club_id: club, festival_title: "Testfest" }] };
  const codeRow = { id: viewCode, created_at: "2026-12-20T10:00:00Z", created_via: "account", read_until: "2027-06-20T22:00:00Z", revoked: false };
  test("the guest club's own view codes, never a code itself", async () => {
    const { result } = await run(GUEST, { operation: "own_view_codes", event_id: fest, guest_club_id: guestClub }, { ...mine, [CODES]: [{ ...codeRow, token: CODE, token_hash: "x" }] });
    expect(result).toEqual({ own_view_codes: [codeRow] });
    expect(JSON.stringify(result)).not.toContain(CODE);
  });
  test("an invitation of another club is refused before the codes are read", async () => {
    const foreign = { [MINE]: [{ id: guestClub, invited_club_id: otherClub }] };
    for (const raw of [{ operation: "own_view_codes" }, { operation: "revoke_own_view_code", code_id: viewCode }]) {
      const { error, requests } = await refused(GUEST, { ...raw, event_id: fest, guest_club_id: guestClub }, foreign);
      expect(error.detail).toBe("festival_guest_club_not_in_club");
      expect(requests).toHaveLength(1);
    }
  });
  test("the preview reads only the own invitation, never the host's event", async () => {
    const { value, requests } = await preview(GUEST, "revoke_own_view_code", { event_id: fest, guest_club_id: guestClub, code_id: viewCode }, { ...mine, [CODES]: [codeRow] });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([MINE, CODES]);
    expect(value!.subject).toBe("Ansehen-Code eurer Vereinsseite zu „Testfest“");
    expect(value!.safe_summary).toContain("Dieser Ansehen-Code wird gesperrt");
    const missing = await preview(GUEST, "revoke_own_view_code", { event_id: fest, guest_club_id: guestClub, code_id: otherViewCode }, { ...mine, [CODES]: [codeRow] });
    expect(missing.error).toMatchObject({ code: "NOT_FOUND", detail: "view_code_not_found" });
  });
  test("revoke deletes this one code", async () => {
    const { result, requests } = await run(GUEST, { operation: "revoke_own_view_code", event_id: fest, guest_club_id: guestClub, code_id: viewCode }, { ...mine, [REVOKE]: null });
    expect(result).toEqual({ revoked: true, code_id: viewCode });
    expect(writes(requests).map((r) => `${r.method} ${r.path}`)).toEqual([REVOKE]);
    const { error } = await refused(GUEST, { operation: "revoke_own_view_code", event_id: fest, guest_club_id: guestClub, code_id: viewCode }, { ...mine, [REVOKE]: GUARDED_404 });
    expect(shown(error, GUEST).detail).toBe("view_code_not_found");
  });
  test("an older service has no list of the codes: the preview says so before anything is confirmed", async () => {
    const { error } = await preview(GUEST, "revoke_own_view_code", { event_id: fest, guest_club_id: guestClub, code_id: viewCode }, { ...mine, [CODES]: NO_ROUTE });
    expect(shown(error, GUEST).detail).toBe("event_function_unknown_service");
  });
});

describe("cai.event.38 festival_day_areas", () => {
  const ownDay = { [`GET /events/${day}`]: { id: day, club_id: club, parent_event_id: fest } };
  const AREAS = `GET /public/events/${day}/festtag-bereiche`;
  test("the rows of the page's source for one festival day", async () => {
    const row = { area_id: area, area_event_id: fest, name: "Barzelt", kurztext: null, farbe: "#a1b2c3", von: "2027-06-12T16:00:00Z", bis: "2027-06-13T01:00:00Z" };
    const { result } = await run(ANCHOR, { operation: "festival_day_areas", event_id: day }, { ...ownDay, [AREAS]: [row] });
    expect(result).toEqual({ quelle: "festival_day_areas", items: [row] });
  });
  test("the festival itself, a hidden or an unknown day: the reason names the published day", async () => {
    const { error } = await refused(ANCHOR, { operation: "festival_day_areas", event_id: day }, { ...ownDay, [AREAS]: upstream("NOT_FOUND", "Event not found") });
    expect(shown(error, ANCHOR).detail).toBe("festival_day_not_public");
  });
});

describe("cai.event.31 checklist_sync", () => {
  const SYNC = `POST /events/${fest}/festival-checklist/sync`;
  const PROFILE = `GET /events/${fest}/festival-profile`;
  const withProfile = { ...ownFest, [PROFILE]: { festival_kind: "founding_anniversary" } };
  test("says whether the dates arrived or are still pending", async () => {
    const done = await run(FESTIVAL, { operation: "checklist_sync", event_id: fest }, { ...withProfile, [SYNC]: { event_id: fest, checklist_sync_pending: false, motto: "x" } });
    expect(done.result).toEqual({ checklist_synced: true });
    expect(writes(done.requests)).toHaveLength(1);
    expect(writes(done.requests)[0].body).toBeUndefined();
    const pending = await run(FESTIVAL, { operation: "checklist_sync", event_id: fest }, { ...withProfile, [SYNC]: { event_id: fest, checklist_sync_pending: true } });
    expect(pending.result).toEqual({ checklist_synced: false });
  });
  test("an answer without the field is no success", async () => {
    const answer = await run(FESTIVAL, { operation: "checklist_sync", event_id: fest }, { ...withProfile, [SYNC]: { event_id: fest } });
    expect(answer.result).toEqual({ checklist_synced: null });
  });
  test("a festival without profile, another club's festival, an older service", async () => {
    const none = await refused(FESTIVAL, { operation: "checklist_sync", event_id: fest }, { ...ownFest, [PROFILE]: upstream("NOT_FOUND", "Noch kein Festprofil"), [SYNC]: GUARDED_404 });
    expect(shown(none.error, FESTIVAL).detail).toBe("festival_profile_missing");
    // The profile is read first: without one nothing is sent.
    expect(writes(none.requests)).toEqual([]);
    const foreign = await refused(FESTIVAL, { operation: "checklist_sync", event_id: fest }, foreignFest);
    expect(writes(foreign.requests)).toEqual([]);
    const older = await refused(FESTIVAL, { operation: "checklist_sync", event_id: fest }, { ...withProfile, [SYNC]: NO_ROUTE });
    expect(shown(older.error, FESTIVAL).detail).toBe("event_function_unknown_service");
  });
});

describe("cai.event.28 staff_menus", () => {
  const STAFF = `GET /menu/events/areas/${area}/staff-menus`;
  const answer = {
    schank_modus: "rechenhilfe",
    karten: [{ event_menu_id: card, name: "Barkarte", artikel: [{ menu_item_id: item, name: "Helles", selling_price: "4.50", price_options: [{ label: "0,5 l", price: "4.50", deposit: "2.00" }], deposit: null, age_group: "16", sold_out: true }] }],
  };
  test("the cards of the bar with prices, deposit, age and sold out", async () => {
    const { result, requests } = await run(MENU, { operation: "staff_menus", event_area_id: area, day_event_id: day }, { [STAFF]: { ...answer, day_event_id: day } });
    expect(result).toEqual({ ...answer, day_event_id: day });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ service: "supply", query: { club_id: club, day_event_id: day } });
    const whole = await run(MENU, { operation: "staff_menus", event_area_id: area }, { [STAFF]: answer });
    expect(whole.result).toEqual(answer);
    expect(whole.requests[0].query).toEqual({ club_id: club });
  });
  test("a merged festival needs the day; an older service is named", async () => {
    const needsDay = await refused(MENU, { operation: "staff_menus", event_area_id: area }, { [STAFF]: upstream("VALIDATION_FAILED", "tag_noetig") });
    expect(shown(needsDay.error, MENU).detail).toBe("area_day_tag_noetig");
    const older = await refused(MENU, { operation: "staff_menus", event_area_id: area }, { [STAFF]: NO_ROUTE });
    expect(shown(older.error, MENU).detail).toBe("event_function_unknown_service");
    // The service's own 404 (no right, unknown area) stays a plain "not found".
    const hidden = await refused(MENU, { operation: "staff_menus", event_area_id: area }, { [STAFF]: upstream("NOT_FOUND", "Nicht gefunden.") });
    expect(hidden.error.code).toBe("NOT_FOUND");
  });
});

const TAG = "3f0a9c1d2e4b5a6f7081920a1b2c3d4e";
const storedModel = (point: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  file_id: "12121212-1212-4212-8212-121212121212", night_image_file_id: null, image_file_id: "12121212-1212-4212-8212-121212121213", image_alt: "Plan", note: null,
  credits: [{ text: "Verein", url: null }], rights_confirmed: true, rights_confirmed_at: "2026-12-14T10:00:00Z", rights_confirmed_by: "x", start_night: false, view: null, lights: [],
  groups: [{ id: "essen", name: "Essen und Trinken", color: "#a1b2c3", filter: true }, { id: "kinder", name: "Kinder", color: "#c3b2a1", filter: true }],
  points: [
    { area_id: area, group: "essen", symbol: "zelt", position: [1, 2, 3], image: [10, 20], view: null, provisional: false, ...point },
    { area_id: otherArea, group: null, symbol: null, position: [5, 5, 0], image: null, view: null, provisional: false },
  ],
  size_bytes: 1000, sha256: "a".repeat(64), stale: false, etag: `"${TAG}"`, ...extra,
});
const ownPlan = { [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan, event_id: fest } }, ...ownFest };
const SHOW = `GET /events/map-plans/${plan}/model`;
const PUBLIC = `GET /public/map-plans/${plan}/model`;
const PATCH = `PATCH /events/map-plans/${plan}/model/points/${area}`;
const point = (raw: Record<string, unknown>) => ({ operation: "point_set", plan_id: plan, area_id: area, expected_etag: TAG, ...raw });

describe("cai.plan.14 point_set", () => {
  test("show names the version of the model; a service without it changes nothing", async () => {
    expect((await run(MODEL, { operation: "show", plan_id: plan }, { ...ownPlan, [SHOW]: storedModel() })).result.etag).toBe(TAG);
    const { etag: _etag, ...older } = storedModel();
    expect("etag" in (await run(MODEL, { operation: "show", plan_id: plan }, { ...ownPlan, [SHOW]: older })).result).toBe(false);
  });
  test("sends only the given fields under the version the caller read", async () => {
    const saved = storedModel({ position: [16.2, 21.4, 12.4], image: [64, 23] }, { etag: '"new"' });
    const { result, requests } = await run(MODEL, point({ position: [16.2, 21.4, 12.4], image: [64, 23] }), { ...ownPlan, [PATCH]: saved });
    const [write] = writes(requests);
    expect(write).toMatchObject({ method: "PATCH", if_match: `"${TAG}"`, body: { position: [16.2, 21.4, 12.4], image: [64, 23] } });
    expect(Object.keys(write.body)).toEqual(["position", "image"]);
    expect(result.etag).toBe("new");
    expect(result.model.points).toHaveLength(2);
    const cleared = await run(MODEL, point({ group: null }), { ...ownPlan, [PATCH]: storedModel({ group: null }) });
    expect(writes(cleared.requests)[0].body).toEqual({ group: null });
  });
  test("bounds of § 3.3: at least one field, metres, percent, group id", () => {
    expect(parse(MODEL, point({ position: [1000, -1000, 200] })).success).toBe(true);
    for (const raw of [{}, { position: null }, { position: [1000.1, 0, 0] }, { position: [0, 0, 201] }, { position: [0, 0, -51] }, { position: [0, 0] }, { image: [101, 0] }, { image: [0, -1] }, { group: "Essen" }, { position: [0, 0, 0], area: 1 }]) {
      expect({ raw, ok: parse(MODEL, point(raw)).success }).toEqual({ raw, ok: false });
    }
    expect(parse(MODEL, { ...point({ group: null }), expected_etag: undefined }).success).toBe(false);
    expect(parse(MODEL, { ...point({ group: null }), expected_etag: `W/"${TAG}"` }).success).toBe(false);
  });
  test("the answer must show the sent values (SAVED_RESPONSE_UNREADABLE otherwise)", async () => {
    const check = K8_ACTION_SCHEMAS[MODEL].results!.point_set!;
    const { result } = await run(MODEL, point({ group: "kinder" }), { ...ownPlan, [PATCH]: storedModel({ group: "kinder" }) });
    expect(check(result, point({ group: "kinder" }) as JsonValue)).toBe(true);
    expect(check(result, point({ group: "essen" }) as JsonValue)).toBe(false);
    expect(check(result, point({ position: [9, 9, 9] }) as JsonValue)).toBe(false);
  });
  test("the refusals of § 3.4 carry their part", async () => {
    for (const [error, detail] of [
      [upstream("CONFLICT", "Das Modell wurde inzwischen geändert – bitte neu laden"), "plan_model_version_conflict"],
      // The version is checked before the point, so a 404 under the version of the preview means: the model is gone.
      [GUARDED_404, "plan_model_missing"],
      ...["form", "position", "image", "group", "area", "model", "plan"].map((part) => [upstream("VALIDATION_FAILED", `plan_point_invalid: ${part}`), `plan_point_invalid: ${part}`] as const),
      [NO_ROUTE, "event_function_unknown_service"],
      [NO_METHOD, "event_function_unknown_service"],
    ] as const) {
      const refusedCall = await refused(MODEL, point({ group: null }), { ...ownPlan, [PATCH]: error });
      expect(shown(refusedCall.error, MODEL).detail).toBe(detail);
    }
  });
  test("a plan of another club is refused before the point", async () => {
    const { error, requests } = await refused(MODEL, point({ group: null }), { [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan, event_id: fest } }, ...foreignFest });
    expect(error.detail).toBe("event_not_in_club");
    expect(writes(requests)).toEqual([]);
    const shownPreview = await preview(MODEL, "point_set", point({ group: null }), { [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan, event_id: fest } }, ...foreignFest });
    expect(shownPreview.error).toMatchObject({ detail: "event_not_in_club" });
    expect(shownPreview.requests.some((r: any) => r.path.includes("/model"))).toBe(false);
  });

  const publicModel = (groups: string[], points = [area]) => ({ groups: groups.map((id) => ({ id })), points: points.map((id) => ({ area_id: id })) });
  test("the confirmation names a group that becomes public with this point (LP61-A4, E11)", async () => {
    const becomes = await preview(MODEL, "point_set", point({ group: "kinder" }), { ...ownPlan, [SHOW]: storedModel(), [PUBLIC]: publicModel(["essen"]) });
    expect(becomes.value!.safe_summary).toContain("Die Gruppe „Kinder“ wird damit auf der Festseite öffentlich sichtbar (Name und Farbe).");
    const already = await preview(MODEL, "point_set", point({ group: "kinder" }), { ...ownPlan, [SHOW]: storedModel(), [PUBLIC]: publicModel(["essen", "kinder"]) });
    expect(already.value!.safe_summary).not.toContain("öffentlich sichtbar (Name und Farbe)");
    // The area is not public (or the page shows no model): the group follows as soon as the point shows.
    for (const page of [publicModel(["essen"], [otherArea]), upstream("NOT_FOUND", "Not found")]) {
      const later = await preview(MODEL, "point_set", point({ group: "kinder" }), { ...ownPlan, [SHOW]: storedModel(), [PUBLIC]: page });
      expect(later.value!.safe_summary).toContain("sobald der Punkt öffentlich erscheint");
    }
  });
  test("the public page could not be read: the confirmation claims nothing and warns", async () => {
    const { error } = await preview(MODEL, "point_set", point({ group: "kinder" }), { ...ownPlan, [SHOW]: storedModel(), [PUBLIC]: upstream("UPSTREAM_UNAVAILABLE", "x") });
    expect(error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });
  test("moving a point asks no public page and shows the old and the new place", async () => {
    const { value, requests } = await preview(MODEL, "point_set", point({ position: [16.2, 21.4, 12.4], image: [64, 23] }), { ...ownPlan, [SHOW]: storedModel() });
    expect(requests.some((r: any) => r.path.startsWith("/public/"))).toBe(false);
    expect(value!.effects).toContainEqual(expect.objectContaining({ type: "plan_model_point", position_before: [1, 2, 3], position_after: [16.2, 21.4, 12.4], image_before: [10, 20], image_after: [64, 23] }));
  });
  test("what the service would refuse is said before the confirmation", async () => {
    const cases: [Record<string, unknown>, unknown, string][] = [
      [point({ position: [1, 1, 1] }), storedModel(), "plan_point_invalid: image"],
      [point({ group: "bar" }), storedModel(), "plan_point_invalid: group"],
      [point({ group: null, expected_etag: "veraltet" }), storedModel(), "plan_model_version_conflict"],
      [point({ group: null, area_id: day }), storedModel(), "plan_point_not_found"],
      [point({ group: null }), storedModel({}, { stale: true }), "plan_point_invalid: model"],
      [point({ group: null }), upstream("NOT_FOUND", "no model"), "plan_model_missing"],
      [point({ group: null }), storedModel({}, { etag: undefined }), "event_function_unknown_service"],
    ];
    for (const [raw, model, detail] of cases) {
      const { error } = await preview(MODEL, "point_set", raw, { ...ownPlan, [SHOW]: model });
      expect(error).toMatchObject({ detail });
    }
  });
});

describe("the reasons reach the caller as sentences", () => {
  test("every reason of these operations has a sentence of its own", () => {
    for (const [detail, code, id] of [
      ["event_function_unknown_service", "VALIDATION_FAILED", MENU], ["social_connection_not_found", "NOT_FOUND", SOCIAL], ["social_instagram_unavailable", "CONFLICT", SOCIAL],
      ["view_code_not_found", "NOT_FOUND", GUEST], ["festival_day_not_public", "NOT_FOUND", ANCHOR], ["festival_profile_missing", "NOT_FOUND", FESTIVAL],
      ["plan_model_version_conflict", "CONFLICT", MODEL], ["plan_model_missing", "NOT_FOUND", MODEL], ["plan_point_not_found", "NOT_FOUND", MODEL],
    ] as const) {
      const { text } = shown(upstream(code, detail), id);
      expect(text).toContain(`Grund: ${detail}`);
      // A 404 names its reason only at its own action.
      if (code === "NOT_FOUND") expect(shown(upstream(code, detail), "cai.event.02.show").text).not.toContain("Grund:");
    }
  });
  test("the published schemas name no secret and no code field", () => {
    const names = JSON.stringify(z.toJSONSchema(K8_ACTION_SCHEMAS[SOCIAL].output, { unrepresentable: "any" }));
    expect(names).not.toMatch(/access_token|instagram_user_id/u);
  });
});
