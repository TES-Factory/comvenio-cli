// Contracts accepted by Tom on 2026-12-11 (DEV only), party comvenio-cli:
// - event-festival-guest-clubs v6 § 11, § 6.7, § 14 (GQ-A4, GQ-A8): new operations of cai.event.29 without any code
//   in schema or output, no letter-code and no route with X-Guest-Club-Token, capabilities read before every write;
// - event-festival-public-sections v4 § 1.3, § 4 (PS4-A1): assembly fields of cai.event.30 set with capability check,
//   409 with positions, echo check ("nicht gespeichert"); guest_program_get and guest_program_set;
// - event-festival-catering v4.2 § 2, § 4 (CA42-A1): service fields of cai.event.32 set with capability check and
//   confirm_drop_meal_ids, 409 with the meals;
// - event-lageplan-3d v5 § 1, § 5 (LP5-A2): guest_surroundings_get|set|delete (first creation If-None-Match: *).
import { describe, expect, test } from "bun:test";
import { z } from "zod";

import { type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, type JsonValue } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const GC = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as const;
const PARADE = "cai.event.30.parade_get_set_export" as const;
const MEALS = "cai.event.32.meal_get_set_orders_summary_export_order" as const;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const fest = "77777777-7777-4777-8777-777777777771";
const day = "77777777-7777-4777-8777-777777777772";
const otherFest = "77777777-7777-4777-8777-777777777773";
const guestClub = "22222222-2222-4222-8222-222222222221";
const otherGuestClub = "22222222-2222-4222-8222-222222222222";
const request1 = "33333333-3333-4333-8333-333333333331";
const plan = "44444444-4444-4444-8444-444444444441";
const group1 = "55555555-5555-4555-8555-555555555551";
const group2 = "55555555-5555-4555-8555-555555555552";
const meal1 = "66666666-6666-4666-8666-666666666661";
const meal2 = "66666666-6666-4666-8666-666666666662";
const option1 = "66666666-6666-4666-8666-666666666663";
const area1 = "88888888-8888-4888-8888-888888888881";
const programItem = "88888888-8888-4888-8888-888888888882";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
/** A code as the service creates it (secrets.token_urlsafe(32)): 43 characters of base64url. */
const CODE = "Zq3_rT9-xW2vB7nM4kL8pQ1sD6fG0hJ5aY3uE9iO2cX";
const CODE_FORM = /[A-Za-z0-9_-]{43}/u;

const festRead = { id: fest, club_id: club, parent_event_id: null };
const dayRead = { id: day, club_id: club, parent_event_id: fest };
const ownFest = { [`GET /events/${fest}`]: festRead };
const CAPS_URL = `GET /events/${fest}/guest-capabilities`;
const CAPS = { guest_clubs: "v6", public_sections: "v4", catering: "v4.2", lageplan: "v5", view_codes_enabled: false };
const upstream = (code: "CONFLICT" | "VALIDATION_FAILED" | "NOT_FOUND", detail: string) =>
  createConnectorError({ code, message: "x", detail, request_id: "r", retryable: false });
/** The route is missing on an older service (§ 6.7: everything counts as not there). */
const NO_ROUTE = upstream("NOT_FOUND", "Not Found");

const guestClubRow = (extra: Record<string, unknown> = {}) => ({
  id: guestClub, event_id: fest, invitation_id: "12121212-1212-4212-8212-121212121212", status: "accepted", club_name: "Trachtenverein Beispiel",
  role: "guest", response_deadline: "2027-05-01T10:00:00Z", version: "7", code_state: "active", code_pending: false,
  code_generation: 2, read_until: "2027-06-03T21:59:59Z", delivery: "letter", delivery_state: "letter_printed", opened: true,
  code_warnings: ["code_before_v6"], ...extra,
});

type Answer = unknown | { __etag: string; body: unknown } | { __conflict: JsonValue; code?: "CONFLICT" } | Error;
function fakeClient(answers: Record<string, Answer>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      if (answer && typeof answer === "object" && "__conflict" in (answer as object)) {
        const detail = (answer as { __conflict: JsonValue }).__conflict;
        r.on_error_detail?.(409, detail);
        const code = detail !== null && typeof detail === "object" && !Array.isArray(detail) ? String((detail as any).code) : "conflict";
        throw createConnectorError({ code: "CONFLICT", message: "x", detail: code, request_id: "r", retryable: false });
      }
      if (answer && typeof answer === "object" && "__etag" in (answer as object)) {
        r.on_etag?.((answer as any).__etag);
        return (answer as any).body;
      }
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (id: any, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].input.safeParse({ club_id: club, ...raw });
async function run(id: any, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(id, raw.operation as string, input, context, client);
  const checked = K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].output.safeParse(result);
  if (!checked.success) throw new Error(JSON.stringify(checked.error.issues));
  return { result: result as any, requests };
}
async function refused(id: any, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const error = await executeK8Operation(id, raw.operation as string, input, context, client).then(() => null, (e) => e);
  return { error: error as any, requests };
}
async function preview(id: any, operation: string, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const definition = K8_ACTION_DEFINITIONS[id as keyof typeof K8_ACTION_DEFINITIONS];
  const { client, requests } = fakeClient(answers);
  const shown = await buildEventPreview(definition, definition.operations[operation]!, { club_id: club, operation, ...raw } as never, context, client)
    .then((value) => ({ value, error: null }), (error) => ({ value: null, error }));
  return { ...shown, requests };
}
const writes = (requests: any[]) => requests.filter((r) => r.method !== "GET");
const rc = { request_id: "r", surface: "mcp", provider: "anthropic", subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888", club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
const shown = (error: unknown, actionId: string) => {
  const result = publicToolError(rc, "https://mcp.comvenio.app", error, "write", actionId);
  return { detail: (result.structuredContent as { detail?: string }).detail, text: (result.content[0] as { text: string }).text };
};
/** Every property name a JSON schema knows, at any depth. */
function propertyNames(schema: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) { for (const item of schema) propertyNames(item, out); return out; }
  if (schema === null || typeof schema !== "object") return out;
  for (const [key, value] of Object.entries(schema)) {
    if (key === "properties" && value && typeof value === "object") for (const name of Object.keys(value)) out.add(name);
    propertyNames(value, out);
  }
  return out;
}

const V6_READS = ["capabilities", "view_codes_summary", "link_requests", "guest_settings_get", "guest_program_get", "guest_surroundings_get"];
const V6_CONFIRMED = ["lock_code", "revoke_view_codes", "link_request_decide", "guest_program_set", "guest_surroundings_set", "guest_surroundings_delete"];

describe("guest-clubs v6 § 11: the new operations of cai.event.29", () => {
  test("reads are inline, lock_code, link_request_decide and the replacing writes need a confirmation", () => {
    const ops = K8_ACTION_DEFINITIONS[GC].operations;
    for (const name of V6_READS) expect(ops[name]?.risk_class).toBe("read");
    for (const name of V6_CONFIRMED) {
      expect(ops[name]?.risk_class).toBe("critical_write");
      expect(ops[name]?.execution_gate).toBe("event_confirmation");
    }
    expect(ops.guest_settings_set?.risk_class).toBe("reversible_write");
  });
  test("every write declares the capability read as preflight (§ 6.7)", () => {
    const ops = K8_ACTION_DEFINITIONS[GC].operations;
    for (const name of [...V6_CONFIRMED, "guest_settings_set"]) {
      expect(ops[name]!.backend_routes.some((r) => r.method === "GET" && r.purpose === "preflight" && r.normalized_path_template === "/events/{event_id}/guest-capabilities")).toBe(true);
    }
  });
  // The own view codes (list, revoke) never carry a code: GuestClubViewCodeRead names id, times and origin only. Creating
  // one answers with the code itself and stays out (event-calls-complete.contract.test.ts checks the outputs).
  test("no letter-code, no route with a code, no view code created by the CLI (GQ-A4)", () => {
    for (const definition of Object.values(K8_ACTION_DEFINITIONS)) {
      expect(Object.keys(definition.operations).some((name) => /letter/u.test(name))).toBe(false);
      for (const operation of Object.values(definition.operations)) {
        for (const r of operation.backend_routes) {
          expect(r.normalized_path_template).not.toMatch(/letter-code|\/public\/guest-club|link-request\/\{[a-z_]+\}\/complete/u);
          expect(r.method === "POST" && /view-codes$/u.test(r.normalized_path_template)).toBe(false);
        }
      }
    }
  });
  test("no schema of the festival actions knows a field token (GQ-A4)", () => {
    for (const id of [GC, PARADE, MEALS]) {
      const names = propertyNames(z.toJSONSchema(K8_ACTION_SCHEMAS[id].input, { unrepresentable: "any" }));
      const out = propertyNames(z.toJSONSchema(K8_ACTION_SCHEMAS[id].output, { unrepresentable: "any" }));
      expect([...names].filter((name) => /token/u.test(name) && name !== "confirmation_token")).toEqual([]);
      expect([...out].filter((name) => /token/u.test(name) && name !== "confirmation_token")).toEqual([]);
    }
  });
  test("an answer that carries a code never reaches the output (GQ-A4)", async () => {
    const leaky = { token: CODE, nested: { token: CODE } };
    const answers = {
      ...ownFest, [CAPS_URL]: { ...CAPS, ...leaky },
      [`GET /events/${fest}/guest-clubs`]: [guestClubRow()],
      [`POST /events/${fest}/guest-clubs/${guestClub}/lock-code`]: { __etag: '"8"', body: guestClubRow({ version: "8", code_state: "locked", ...leaky, pending_note: CODE }) },
      [`POST /events/${fest}/guest-clubs/${guestClub}/view-codes/revoke-all`]: guestClubRow({ ...leaky }),
      [`GET /events/${fest}/guest-clubs/${guestClub}/view-codes/summary`]: { active: 2, revoked: 1, ...leaky },
      [`GET /events/${fest}/guest-clubs/link-requests`]: [{ id: request1, guest_club_id: guestClub, club_id: otherClub, club_name: "SV Nachbarort", state: "pending", created_at: "2026-12-11T10:00:00Z", expires_at: "2026-12-25T10:00:00Z", approved_at: null, ...leaky }],
      [`POST /events/${fest}/guest-clubs/${guestClub}/link-requests/${request1}/approve`]: { id: request1, guest_club_id: guestClub, club_id: otherClub, club_name: "SV Nachbarort", state: "approved", created_at: "2026-12-11T10:00:00Z", expires_at: "2026-12-25T10:00:00Z", approved_at: "2026-12-12T10:00:00Z", ...leaky },
    };
    const outputs = [
      (await run(GC, { operation: "capabilities", event_id: fest }, answers)).result,
      (await run(GC, { operation: "lock_code", event_id: fest, guest_club_id: guestClub }, answers)).result,
      (await run(GC, { operation: "revoke_view_codes", event_id: fest, guest_club_id: guestClub }, answers)).result,
      (await run(GC, { operation: "view_codes_summary", event_id: fest, guest_club_id: guestClub }, answers)).result,
      (await run(GC, { operation: "link_requests", event_id: fest }, answers)).result,
      (await run(GC, { operation: "link_request_decide", event_id: fest, guest_club_id: guestClub, request_id: request1, decision: "approve" }, answers)).result,
    ];
    for (const output of outputs) {
      const text = JSON.stringify(output);
      expect(text).not.toMatch(CODE_FORM);
      expect(text).not.toContain("\"token\"");
    }
  });
});

describe("guest-clubs v6 § 6.7: capabilities before every write", () => {
  test("capabilities binds the festival to the club and names the versions", async () => {
    const { result, requests } = await run(GC, { operation: "capabilities", event_id: fest }, { ...ownFest, [CAPS_URL]: { ...CAPS, view_codes_enabled: true } });
    expect(result).toEqual({ guest_clubs: "v6", public_sections: "v4", catering: "v4.2", lageplan: "v5", view_codes_enabled: true });
    expect(requests.map((r) => r.path)).toEqual([`/events/${fest}`, `/events/${fest}/guest-capabilities`]);
  });
  test("a missing route means nothing is there (§ 6.7)", async () => {
    const { result } = await run(GC, { operation: "capabilities", event_id: fest }, { ...ownFest, [CAPS_URL]: NO_ROUTE });
    expect(result).toEqual({ guest_clubs: null, public_sections: null, catering: null, lageplan: null, view_codes_enabled: false });
  });
  test("a festival of another club is refused before the capabilities are read", async () => {
    const { error, requests } = await refused(GC, { operation: "capabilities", event_id: fest }, { [`GET /events/${fest}`]: { ...festRead, club_id: otherClub } });
    expect(error.detail).toBe("festival_not_in_club");
    expect(requests).toHaveLength(1);
  });
  const older = { ...ownFest, [CAPS_URL]: NO_ROUTE, [`GET /events/${fest}/guest-clubs`]: [guestClubRow()] };
  const v6Writes: Array<Record<string, unknown>> = [
    { operation: "lock_code", event_id: fest, guest_club_id: guestClub },
    { operation: "revoke_view_codes", event_id: fest, guest_club_id: guestClub },
    { operation: "link_request_decide", event_id: fest, guest_club_id: guestClub, request_id: request1, decision: "reject" },
    { operation: "guest_settings_set", event_id: fest, version: "0", settings: { other_days_text: "Am Samstag Bieranstich" } },
  ];
  for (const raw of v6Writes) {
    test(`${String(raw.operation)} on an older service: "Dienst zu alt", nothing written`, async () => {
      const { error, requests } = await refused(GC, raw, older);
      expect(error.detail).toBe("guest_service_too_old");
      expect(error.message).toContain("Dienst zu alt");
      expect(writes(requests)).toEqual([]);
    });
  }
  test("guest_clubs below v6 counts as older", async () => {
    const { error, requests } = await refused(GC, v6Writes[0]!, { ...older, [CAPS_URL]: { ...CAPS, guest_clubs: "v5" } });
    expect(error.detail).toBe("guest_service_too_old");
    expect(writes(requests)).toEqual([]);
  });
  test("guest_program_set without public_sections v4 and guest_surroundings without lageplan v5 write nothing", async () => {
    const caps = { ...CAPS, public_sections: null, lageplan: null };
    const program = await refused(GC, { operation: "guest_program_set", event_id: fest, version: "p1", notes: [], items: [] }, { ...ownFest, [CAPS_URL]: caps });
    expect(program.error.detail).toBe("guest_service_too_old");
    expect(writes(program.requests)).toEqual([]);
    const mapAnswers = { ...ownFest, [CAPS_URL]: caps, [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan, event_id: fest } } };
    const set = await refused(GC, { operation: "guest_surroundings_set", event_id: fest, plan_id: plan, rights_confirmed: true, places: [], ways: [] }, mapAnswers);
    expect(set.error.detail).toBe("guest_service_too_old");
    expect(writes(set.requests)).toEqual([]);
    const del = await refused(GC, { operation: "guest_surroundings_delete", event_id: fest, plan_id: plan, version: "abc" }, mapAnswers);
    expect(del.error.detail).toBe("guest_service_too_old");
    expect(writes(del.requests)).toEqual([]);
  });
  test("the preview stops on an older service before anything is confirmed", async () => {
    const { error } = await preview(GC, "lock_code", { event_id: fest, guest_club_id: guestClub }, older);
    expect(error?.detail).toBe("guest_service_too_old");
  });
});

describe("guest-clubs v6 § 4, § 2.3, § 8.3: lock, view codes, link requests", () => {
  const answers = {
    ...ownFest, [CAPS_URL]: CAPS, [`GET /events/${fest}/guest-clubs`]: [guestClubRow()],
    [`POST /events/${fest}/guest-clubs/${guestClub}/lock-code`]: guestClubRow({ version: "8", code_state: "locked" }),
  };
  test("lock_code sends If-Match with the row version and include_view_codes (default true)", async () => {
    const { result, requests } = await run(GC, { operation: "lock_code", event_id: fest, guest_club_id: guestClub }, answers);
    const post = requests.find((r) => r.method === "POST");
    expect(post.if_match).toBe('"7"');
    expect(post.body).toEqual({ include_view_codes: true });
    expect(result).toMatchObject({ id: guestClub, code_state: "locked", version: "8", read_until: "2027-06-03T21:59:59Z", code_warnings: ["code_before_v6"] });
    const kept = await run(GC, { operation: "lock_code", event_id: fest, guest_club_id: guestClub, include_view_codes: false, version: "\"7\"" }, answers);
    expect(kept.requests.find((r) => r.method === "POST").body).toEqual({ include_view_codes: false });
  });
  test("lock_code for a guest club of another festival is refused before the write", async () => {
    const { error, requests } = await refused(GC, { operation: "lock_code", event_id: fest, guest_club_id: otherGuestClub }, answers);
    expect(error.detail).toBe("festival_guest_club_missing");
    expect(writes(requests)).toEqual([]);
  });
  test("view_codes_summary answers only the counts", async () => {
    const { result } = await run(GC, { operation: "view_codes_summary", event_id: fest, guest_club_id: guestClub }, { ...ownFest, [`GET /events/${fest}/guest-clubs/${guestClub}/view-codes/summary`]: { active: 2, revoked: 1 } });
    expect(result).toEqual({ active: 2, revoked: 1 });
  });
  test("link_request_decide takes approve or reject only and sends If-Match", async () => {
    expect(parse(GC, { operation: "link_request_decide", event_id: fest, guest_club_id: guestClub, request_id: request1, decision: "complete" }).success).toBe(false);
    const row = { id: request1, guest_club_id: guestClub, club_id: otherClub, club_name: "SV Nachbarort", state: "rejected", created_at: "2026-12-11T10:00:00Z", expires_at: "2026-12-25T10:00:00Z", approved_at: null };
    const { result, requests } = await run(GC, { operation: "link_request_decide", event_id: fest, guest_club_id: guestClub, request_id: request1, decision: "reject" }, {
      ...answers, [`POST /events/${fest}/guest-clubs/${guestClub}/link-requests/${request1}/reject`]: row,
    });
    expect(requests.find((r) => r.method === "POST").if_match).toBe('"7"');
    expect(result).toEqual(row);
  });
  test("link_requests lists the requests with the target club's name", async () => {
    const row = { id: request1, guest_club_id: guestClub, club_id: otherClub, club_name: "SV Nachbarort", state: "pending", created_at: "2026-12-11T10:00:00Z", expires_at: "2026-12-25T10:00:00Z", approved_at: null };
    const { result } = await run(GC, { operation: "link_requests", event_id: fest }, { ...ownFest, [`GET /events/${fest}/guest-clubs/link-requests`]: [row] });
    expect(result).toEqual({ link_requests: [row] });
  });
  test("lock_code preview names what ends and what stays", async () => {
    const { value } = await preview(GC, "lock_code", { event_id: fest, guest_club_id: guestClub, include_view_codes: false }, answers);
    expect(value?.safe_summary).toContain("Ansehen-Codes bleiben");
    const all = await preview(GC, "lock_code", { event_id: fest, guest_club_id: guestClub }, answers);
    expect(all.value?.safe_summary).toContain("Ansehen-Codes werden ebenfalls gesperrt");
  });
});

describe("guest-clubs v6 § 7: guest settings", () => {
  const settings = { event_id: fest, contact_kind: "function", contact_label: "Festbüro", contact_phone: "+49 8000 1", contact_email: "fest@example.org", contact_onsite_text: "Zelteingang links", other_days_text: null, contact_confirmed_at: "2026-12-11T10:00:00Z", version: "3" };
  test("guest_settings_get answers the settings with their version", async () => {
    const { result } = await run(GC, { operation: "guest_settings_get", event_id: fest }, { ...ownFest, [`GET /events/${fest}/guest-settings`]: { __etag: '"3"', body: settings } });
    expect(result).toMatchObject({ contact_kind: "function", contact_phone: "+49 8000 1", version: "3" });
  });
  test("guest_settings_set sends only the given keys with If-Match", async () => {
    const { requests } = await run(GC, { operation: "guest_settings_set", event_id: fest, version: "0", settings: { contact_kind: "function", contact_label: "Festbüro" } }, {
      ...ownFest, [CAPS_URL]: CAPS, [`PUT /events/${fest}/guest-settings`]: { __etag: '"1"', body: { ...settings, contact_phone: null, contact_email: null, contact_onsite_text: null, version: "1" } },
    });
    const put = requests.find((r) => r.method === "PUT");
    expect(put.if_match).toBe('"0"');
    expect(put.body).toEqual({ contact_kind: "function", contact_label: "Festbüro" });
  });
  test("contact fields need contact_kind; a label with four digits in a row is refused (§ 7)", () => {
    expect(parse(GC, { operation: "guest_settings_set", event_id: fest, version: "0", settings: { contact_phone: "+49 8000 1" } }).success).toBe(false);
    expect(parse(GC, { operation: "guest_settings_set", event_id: fest, version: "0", settings: { contact_kind: "function", contact_label: "Festbüro 0170 1234" } }).success).toBe(false);
    expect(parse(GC, { operation: "guest_settings_set", event_id: fest, version: "0", settings: { contact_kind: "anyone", contact_label: "Festbüro" } }).success).toBe(false);
    expect(parse(GC, { operation: "guest_settings_set", event_id: fest, version: "0", settings: {} }).success).toBe(false);
  });
  test("an echo without the sent value is not saved (GQ-A8)", async () => {
    const { error } = await refused(GC, { operation: "guest_settings_set", event_id: fest, version: "3", settings: { other_days_text: "Am Samstag Bieranstich" } }, {
      ...ownFest, [CAPS_URL]: CAPS, [`PUT /events/${fest}/guest-settings`]: { __etag: '"4"', body: { ...settings, version: "4" } },
    });
    expect(error.detail).toBe("field_not_saved");
    expect(error.message).toContain("other_days_text");
  });
});

describe("public-sections v4 § 2.4, § 4: guest program", () => {
  const read = { version: "p1", notes: [{ id: "99999999-9999-4999-8999-999999999991", program_item_id: programItem, audience: "flag_delegations", guest_club_ids: [], note: "Fahnen links vom Altar", warnings: [] }], items: [{ id: "99999999-9999-4999-8999-999999999992", day_event_id: day, start_time: "2027-06-01T09:00:00+02:00", end_time: null, time_label: null, title: "Ehrung der Gastvereine", place_text: "Festzelt", area_id: null, audience: "guest_clubs", guest_club_ids: [guestClub], note: null, sort_order: 0, warnings: [{ code: "guest_program_no_audience", text: "Diesen Eintrag sieht gerade kein Gastverein" }] }] };
  test("guest_program_get answers version, notes and items", async () => {
    const { result } = await run(GC, { operation: "guest_program_get", event_id: fest }, { ...ownFest, [`GET /events/${fest}/guest-program`]: { __etag: '"p1"', body: read } });
    expect(result).toEqual(read);
  });
  test("guest_program_set replaces with If-Match; the input is strict", async () => {
    const body = { notes: [{ program_item_id: programItem, audience: "flag_delegations", note: "Fahnen links vom Altar" }], items: [{ day_event_id: day, start_time: "2027-06-01T09:00:00+02:00", title: "Ehrung der Gastvereine", audience: "guest_clubs", guest_club_ids: [guestClub] }] };
    const { requests } = await run(GC, { operation: "guest_program_set", event_id: fest, version: "p1", ...body }, { ...ownFest, [CAPS_URL]: CAPS, [`PUT /events/${fest}/guest-program`]: { __etag: '"p2"', body: { ...read, version: "p2" } } });
    const put = requests.find((r) => r.method === "PUT");
    expect(put.if_match).toBe('"p1"');
    expect(put.body).toEqual(body);
    expect(parse(GC, { operation: "guest_program_set", event_id: fest, version: "p1", notes: [], items: [], public: true }).success).toBe(false);
    expect(parse(GC, { operation: "guest_program_set", event_id: fest, version: "p1", notes: [{ ...body.notes[0], audience: "everyone" }], items: [] }).success).toBe(false);
    expect(parse(GC, { operation: "guest_program_set", event_id: fest, version: "p1", notes: [], items: [{ ...body.items[0], start_time: "2027-06-01T09:00:00" }] }).success).toBe(false);
  });
  test("the preview says the program is not public", async () => {
    const { value } = await preview(GC, "guest_program_set", { event_id: fest, version: "p1", notes: [], items: [] }, { ...ownFest, [CAPS_URL]: CAPS });
    expect(value?.safe_summary).toContain("Nicht öffentlich");
  });
});

describe("lageplan-3d v5 § 1, § 5: guest surroundings", () => {
  const surroundings = { version: "abc", rights_confirmed: true, places: [{ id: "bus", kind: "bus_stop", name: "Bushalt Giselaweg", text: null, position: [10, 20] }], ways: [{ id: "weg", name: "Fußweg vom Bus", kind: "foot", points: [[10, 20], [30, 40]] }], warnings: [{ code: "public_way_near_guest_place", way_id: "w1", place_id: "bus" }] };
  const base = { ...ownFest, [CAPS_URL]: CAPS, [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan, event_id: day } }, [`GET /events/${day}`]: dayRead };
  const body = { rights_confirmed: true, places: surroundings.places, ways: surroundings.ways };
  test("the first set creates with If-None-Match: *, a later one sends If-Match", async () => {
    const first = await run(GC, { operation: "guest_surroundings_set", event_id: fest, plan_id: plan, ...body }, { ...base, [`PUT /events/map-plans/${plan}/guest-surroundings`]: { __etag: '"abc"', body: surroundings } });
    const put = first.requests.find((r) => r.method === "PUT");
    expect(put.create_only).toBe(true);
    expect(put.if_match).toBeUndefined();
    expect(put.body).toEqual(body);
    expect(first.result).toEqual(surroundings);
    const later = await run(GC, { operation: "guest_surroundings_set", event_id: fest, plan_id: plan, version: "abc", ...body }, { ...base, [`PUT /events/map-plans/${plan}/guest-surroundings`]: surroundings });
    const second = later.requests.find((r) => r.method === "PUT");
    expect(second.if_match).toBe('"abc"');
    expect(second.create_only).toBeUndefined();
  });
  test("rights_confirmed is required and true; at most 10 places, 4 ways; no club field", () => {
    expect(parse(GC, { operation: "guest_surroundings_set", event_id: fest, plan_id: plan, places: [], ways: [] }).success).toBe(false);
    expect(parse(GC, { operation: "guest_surroundings_set", event_id: fest, plan_id: plan, rights_confirmed: false, places: [], ways: [] }).success).toBe(false);
    const place = (i: number) => ({ id: `p${i}`, kind: "parking", name: `Parkplatz ${i}`, position: [i, i] });
    expect(parse(GC, { operation: "guest_surroundings_set", event_id: fest, plan_id: plan, rights_confirmed: true, places: Array.from({ length: 11 }, (_, i) => place(i)), ways: [] }).success).toBe(false);
    expect(parse(GC, { operation: "guest_surroundings_set", event_id: fest, plan_id: plan, rights_confirmed: true, places: [{ ...place(1), guest_club_id: guestClub }], ways: [] }).success).toBe(false);
  });
  test("a plan of another festival is refused before anything is read or written", async () => {
    const { error, requests } = await refused(GC, { operation: "guest_surroundings_get", event_id: fest, plan_id: plan }, {
      ...ownFest, [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan, event_id: otherFest } }, [`GET /events/${otherFest}`]: { id: otherFest, club_id: club, parent_event_id: null },
    });
    expect(error.detail).toBe("guest_plan_not_in_festival");
    expect(requests.some((r) => /guest-surroundings/u.test(r.path))).toBe(false);
  });
  test("get without guest surroundings answers null; delete sends If-Match", async () => {
    const empty = await run(GC, { operation: "guest_surroundings_get", event_id: fest, plan_id: plan }, { ...base, [`GET /events/map-plans/${plan}/guest-surroundings`]: upstream("NOT_FOUND", "no guest surroundings") });
    expect(empty.result).toBeNull();
    const gone = await run(GC, { operation: "guest_surroundings_delete", event_id: fest, plan_id: plan, version: "abc" }, { ...base, [`DELETE /events/map-plans/${plan}/guest-surroundings`]: null });
    expect(gone.requests.find((r) => r.method === "DELETE").if_match).toBe('"abc"');
    expect(gone.result).toEqual({ deleted: true, id: plan });
  });
  test("the public surroundings action stays as it is (LP5-A2)", () => {
    const routes = Object.values(K8_ACTION_DEFINITIONS["cai.plan.16.surroundings"].operations).flatMap((op) => op.backend_routes.map((r) => r.normalized_path_template));
    expect(routes.some((path) => /guest-surroundings/u.test(path))).toBe(false);
  });
});

describe("public-sections v4 § 1.3, § 4: assembly time and place in cai.event.30 set", () => {
  const group = (extra: Record<string, unknown> = {}) => ({ id: group1, position: 2, kind: "guest_club", guest_club_id: guestClub, ...extra });
  const assembly = { assembly_at: "2027-06-01T08:30:00+02:00", assembly_plan_id: plan, assembly_place_id: "sammel-1" };
  const echo = (extra: Record<string, unknown> = {}) => ({ id: group1, event_id: fest, position: 2, kind: "guest_club", guest_club_id: guestClub, name: "Trachtenverein Beispiel", flag: false, role_ids: [], ...extra });
  test("the schema takes the three fields and confirm_drop_assembly_group_ids; plan and place only together", () => {
    expect(parse(PARADE, { operation: "set", event_id: fest, version: "v", groups: [group(assembly)], confirm_drop_assembly_group_ids: [group2] }).success).toBe(true);
    expect(parse(PARADE, { operation: "set", event_id: fest, version: "v", groups: [group({ assembly_at: null, assembly_plan_id: null, assembly_place_id: null })] }).success).toBe(true);
    expect(parse(PARADE, { operation: "set", event_id: fest, version: "v", groups: [group({ assembly_plan_id: plan })] }).success).toBe(false);
    expect(parse(PARADE, { operation: "set", event_id: fest, version: "v", groups: [group({ assembly_at: "2027-06-01T08:30:00" })] }).success).toBe(false);
  });
  test("an older service: the fields are refused before the write (PS4-A1)", async () => {
    const { error, requests } = await refused(PARADE, { operation: "set", event_id: fest, version: "v", groups: [group(assembly)] }, { ...ownFest, [CAPS_URL]: { ...CAPS, public_sections: null } });
    expect(error.detail).toBe("guest_service_too_old");
    expect(writes(requests)).toEqual([]);
    const noRoute = await refused(PARADE, { operation: "set", event_id: fest, version: "v", groups: [group()], confirm_drop_assembly_group_ids: [group2] }, { ...ownFest, [CAPS_URL]: NO_ROUTE });
    expect(noRoute.error.detail).toBe("guest_service_too_old");
    expect(writes(noRoute.requests)).toEqual([]);
  });
  test("a festival day reads the capabilities of its festival", async () => {
    const { requests } = await run(PARADE, { operation: "set", event_id: day, version: "v", groups: [group(assembly)] }, {
      [`GET /events/${day}`]: dayRead, [CAPS_URL]: CAPS, [`PUT /events/${day}/parade`]: { __etag: '"v2"', body: [echo(assembly)] },
    });
    expect(requests.some((r) => r.path === `/events/${fest}/guest-capabilities`)).toBe(true);
  });
  test("without the new fields nothing changes: no capability read", async () => {
    const { requests } = await run(PARADE, { operation: "set", event_id: fest, version: "v", groups: [group()] }, { ...ownFest, [`PUT /events/${fest}/parade`]: { __etag: '"v2"', body: [echo()] } });
    expect(requests.some((r) => /guest-capabilities/u.test(r.path))).toBe(false);
  });
  test("the fields and confirm_drop_assembly_group_ids are sent; the echo carries them", async () => {
    const { result, requests } = await run(PARADE, { operation: "set", event_id: fest, version: "v", groups: [group(assembly)], confirm_drop_assembly_group_ids: [group2] }, {
      ...ownFest, [CAPS_URL]: CAPS, [`PUT /events/${fest}/parade`]: { __etag: '"v2"', body: [echo({ ...assembly, assembly_at: "2027-06-01T06:30:00Z", warnings: [] })] },
    });
    const put = requests.find((r) => r.method === "PUT");
    expect(put.body).toEqual({ groups: [group(assembly)], confirm_drop_assembly_group_ids: [group2] });
    expect(result.groups[0]).toMatchObject({ assembly_plan_id: plan, assembly_place_id: "sammel-1" });
  });
  test("an echo without the sent fields is not saved, with the positions (PS4-A1, A7)", async () => {
    const { error } = await refused(PARADE, { operation: "set", event_id: fest, version: "v", groups: [group(assembly)] }, {
      ...ownFest, [CAPS_URL]: CAPS, [`PUT /events/${fest}/parade`]: { __etag: '"v2"', body: [echo()] },
    });
    expect(error.detail).toBe("field_not_saved");
    expect(error.message).toContain("assembly_at_position_2");
    expect(error.message).toContain("assembly_place_id_position_2");
  });
  test("409 of § 1.3 names the positions and writes nothing", async () => {
    const other = await refused(PARADE, { operation: "set", event_id: fest, version: "v", groups: [group()] }, {
      ...ownFest, [`PUT /events/${fest}/parade`]: { __conflict: { code: "assembly_other_group", positions: [5, 2], message: "Treffzeit und Aufstellort gehören zu einer anderen Gruppe – bitte ausdrücklich setzen oder leeren" } },
    });
    expect(other.error.code).toBe("CONFLICT");
    expect(other.error.detail).toBe("parade_assembly_other_group (Positionen: 2, 5)");
    const dropped = await refused(PARADE, { operation: "set", event_id: fest, version: "v", groups: [] }, {
      ...ownFest, [`PUT /events/${fest}/parade`]: { __conflict: { code: "assembly_dropped", group_ids: [group2], positions: [3], message: "…" } },
    });
    expect(dropped.error.detail).toBe("parade_assembly_dropped (Positionen: 3)");
    const shownOther = shown(other.error, PARADE);
    expect(shownOther.detail).toBe("parade_assembly_other_group (Positionen: 2, 5)");
    expect(shownOther.text).toContain("Es wurde nichts geschrieben");
  });
});

describe("catering v4.2 § 2, § 4: service fields in cai.event.32 set", () => {
  const meal = (extra: Record<string, unknown> = {}) => ({ id: meal1, day_event_id: day, name: "Mittagessen", served_at: "2027-06-01T12:00:00+02:00", options: [{ id: option1, name: "Schweinebraten", kind: "regular" }], ...extra });
  const service = { service_area_id: area1, service_until: "2027-06-01T14:00:00+02:00", guest_note: "Essensmarken liegen im Festbüro, bei Ankunft abholen." };
  const mealsRead = (extra: Record<string, unknown> = {}) => ({ version: "m2", catalog_version: "c1", meals: [{ id: meal1, day_event_id: day, name: "Mittagessen", served_at: "2027-06-01T10:00:00Z", order_deadline: null, sort_order: 0, options: [], ...extra }] });
  test("the schema takes the fields and confirm_drop_meal_ids; prices are refused in the note", () => {
    expect(parse(MEALS, { operation: "set", event_id: fest, version: "m1", meals: [meal(service)], confirm_drop_meal_ids: [meal2] }).success).toBe(true);
    expect(parse(MEALS, { operation: "set", event_id: fest, version: "m1", meals: [meal({ guest_note: "Marke 5 EUR" })] }).success).toBe(false);
    expect(parse(MEALS, { operation: "set", event_id: fest, version: "m1", meals: [meal({ guest_note: "Marke 5 €" })] }).success).toBe(false);
    expect(parse(MEALS, { operation: "set", event_id: fest, version: "m1", meals: [meal({ guest_note: "x".repeat(201) })] }).success).toBe(false);
  });
  test("an older service: the fields are refused before the write (CA42-A1)", async () => {
    const { error, requests } = await refused(MEALS, { operation: "set", event_id: fest, version: "m1", meals: [meal(service)] }, { ...ownFest, [CAPS_URL]: { ...CAPS, catering: null } });
    expect(error.detail).toBe("guest_service_too_old");
    expect(writes(requests)).toEqual([]);
  });
  test("without the new fields nothing changes: no capability read", async () => {
    const { requests } = await run(MEALS, { operation: "set", event_id: fest, version: "m1", meals: [meal()] }, { ...ownFest, [`PUT /events/${fest}/meals`]: mealsRead() });
    expect(requests.some((r) => /guest-capabilities/u.test(r.path))).toBe(false);
  });
  test("the fields and confirm_drop_meal_ids go to the service and come back", async () => {
    const { result, requests } = await run(MEALS, { operation: "set", event_id: fest, version: "m1", meals: [meal(service)], confirm_drop_meal_ids: [meal2] }, {
      ...ownFest, [CAPS_URL]: CAPS, [`PUT /events/${fest}/meals`]: mealsRead({ ...service, service_until: "2027-06-01T12:00:00Z" }),
    });
    const put = requests.find((r) => r.method === "PUT");
    expect(put.body.meals[0]).toMatchObject(service);
    expect(put.body.confirm_drop_meal_ids).toEqual([meal2]);
    expect(result.meals[0]).toMatchObject({ service_area_id: area1, guest_note: service.guest_note });
  });
  test("409 of § 2.2 names the meals and writes nothing", async () => {
    const { error } = await refused(MEALS, { operation: "set", event_id: fest, version: "m1", meals: [] }, {
      ...ownFest, [`PUT /events/${fest}/meals`]: { __conflict: { code: "meal_service_lost", meal_ids: [meal2, meal1], message: "Ausgabe und Hinweis von „Mittagessen“ gingen verloren – bitte mit id senden oder bestätigen" } },
    });
    expect(error.detail).toBe(`meal_service_lost (Mahlzeiten: ${meal1}, ${meal2})`);
    expect(shown(error, MEALS).detail).toBe(`meal_service_lost (Mahlzeiten: ${meal1}, ${meal2})`);
  });
});

describe("refusals as the customer sees them", () => {
  test("guest_service_too_old says Dienst zu alt and that nothing was written", async () => {
    const { error } = await refused(GC, { operation: "lock_code", event_id: fest, guest_club_id: guestClub }, { ...ownFest, [CAPS_URL]: NO_ROUTE, [`GET /events/${fest}/guest-clubs`]: [guestClubRow()] });
    const { detail, text } = shown(error, GC);
    expect(detail).toBe("guest_service_too_old");
    expect(text).toContain("Dienst zu alt");
    expect(text).toContain("Es wurde nichts geschrieben");
  });
  test("a forged list form of another code does not pass", () => {
    const forged = createConnectorError({ code: "CONFLICT", message: "x", detail: "parade_assembly_other_group (Positionen: Max Muster)", request_id: "r", retryable: false });
    expect(shown(forged, PARADE).detail).toBe("parade_assembly_other_group");
  });
});
