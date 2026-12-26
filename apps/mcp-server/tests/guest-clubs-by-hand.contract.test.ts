// Contract event-festival-guest-clubs v6.1 § 7, § 10, party comvenio-cli (cai.event.29, .33, .34):
// - enter: a club without an invitation, confirmed, the preview says that nothing is sent;
// - invite: reserved_seats, delivery "letter" (no mail, no code comes out of the CLI), allow_same_name;
// - update: reserved_seats (null clears), club_name, cloth_color, table_public, public_consent, club_agreed;
// - list: reserved_seats, seats_needed, entry_marks without user_id (GP-A4); mine never shows them;
// - own groups: reserved_seats, a missing key keeps the value (GP-A6); table suggestion: seats_needed per party;
// - the capability guest_clubs >= v6.1 before every write of a new field, calls without new fields as before.
// The bodies are compared key by key: an action that sends another form would report success and do nothing.
import { describe, expect, test } from "bun:test";
import { z } from "zod";

import { type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, type JsonValue } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { confirmsBeforeWriting } from "../src/tools/event-plan/tool-sets.ts";

type Args = Parameters<typeof executeK8Operation>;
const GC = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as const;
const OG = "cai.event.33.own_group_get_set" as const;
const TB = "cai.event.34.table_suggest_confirm" as const;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const fest = "77777777-7777-4777-8777-777777777771";
const day = "77777777-7777-4777-8777-777777777772";
const guestClub = "22222222-2222-4222-8222-222222222221";
const known = "22222222-2222-4222-8222-222222222222";
const group1 = "55555555-5555-4555-8555-555555555551";
const plan = "44444444-4444-4444-8444-444444444441";
const table1 = "44444444-4444-4444-8444-444444444442";
const person = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const context = { club_id: club, subject_id: person, request_id: "synthetic" } as Args[3];

const LIST = `GET /events/${fest}/guest-clubs`;
const CREATE = `POST /events/${fest}/guest-clubs`;
const PATCH = `PATCH /events/${fest}/guest-clubs/${guestClub}`;
const GROUPS = `/events/${fest}/own-groups`;
const CAPS_URL = `GET /events/${fest}/guest-capabilities`;
const caps = (guest_clubs: string) => ({ guest_clubs, public_sections: "v4", catering: "v4.2", lageplan: "v5", view_codes_enabled: false });
const ownFest = { [`GET /events/${fest}`]: { id: fest, club_id: club, parent_event_id: null } };
const NEW = { ...ownFest, [CAPS_URL]: caps("v6.1") };
const OLD = { ...ownFest, [CAPS_URL]: caps("v6") };

const row = (extra: Record<string, unknown> = {}) => ({
  id: guestClub, event_id: fest, invitation_id: "12121212-1212-4212-8212-121212121212", status: "accepted", club_name: "Trachtenverein Beispiel",
  role: "guest", response_deadline: null, version: "7", delivery: "manual", code_state: "none", code_pending: false,
  attendee_count: null, reserved_seats: null, seats_needed: 0, table_public: false, public_consent: false, effective_cloth_color: null,
  entry_marks: { status: { side: "host", at: "2026-12-26T10:00:00Z", user_id: person } }, ...extra,
});

type Answer = unknown;
/** A coded refusal of the service, as the client hands it on. */
const coded = (status: 409 | 422, detail: Record<string, JsonValue>) => ({ __coded: detail, status });
function fakeClient(answers: Record<string, Answer>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`] as any;
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      if (answer && typeof answer === "object" && "__coded" in answer) {
        r.on_error_detail?.(answer.status, answer.__coded);
        throw createConnectorError({ code: answer.status === 409 ? "CONFLICT" : "VALIDATION_FAILED", message: "x", detail: String(answer.__coded.code), request_id: "r", retryable: false, nothing_written: true });
      }
      if (typeof answer === "function") return answer(r);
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
  return { result: checked.data as any, requests };
}
async function refused(id: any, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const error = await executeK8Operation(id, raw.operation as string, input, context, client).then(() => null, (e) => e);
  return { error: error as any, requests };
}
async function preview(id: any, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const definition = K8_ACTION_DEFINITIONS[id as keyof typeof K8_ACTION_DEFINITIONS];
  const { client, requests } = fakeClient(answers);
  const shown = await buildEventPreview(definition, definition.operations[raw.operation as string]!, { club_id: club, ...raw } as never, context, client)
    .then((value) => ({ value, error: null }), (error) => ({ value: null, error }));
  return { ...shown, text: String((shown.value as any)?.safe_summary ?? ""), requests };
}
const writes = (requests: any[]) => requests.filter((r) => r.method !== "GET");
const rc = { request_id: "r", surface: "mcp", provider: "anthropic", subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888", club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
const shown = (error: unknown, actionId: string) => {
  const result = publicToolError(rc, "https://mcp.comvenio.app", error, "write", actionId);
  return { detail: (result.structuredContent as { detail?: string }).detail, text: (result.content[0] as { text: string }).text };
};
const enter = (guest_club: Record<string, unknown>) => ({ operation: "enter", event_id: fest, guest_club });
const invite = (guest_club: Record<string, unknown>) => ({ operation: "invite", event_id: fest, guest_club });
const update = (changes: Record<string, unknown>) => ({ operation: "update", event_id: fest, guest_club_id: guestClub, changes });
const LETTER = { delivery: "letter", external_club_name: "Trachtenverein Beispiel", response_deadline: "2027-05-01T12:00:00+02:00", address_source: "personal_contact" };

describe("enter: a guest club without an invitation (v6.1 § 4)", () => {
  const FULL = {
    external_club_name: "Trachtenverein Beispiel", role: "guest", reserved_seats: 25, flag_slot: 4, cloth_color: "#A1B2C3", locality: "Altenstetten",
    attendee_count: 20, flag_delegation: true, band_name: "Kapelle", arrival_at: "2027-06-05T09:00:00+02:00", arrival_mode: "bus", bus_count: 1,
    contact_name: "Kontakt", contact_phone: "0171 2345678", notes: "Bus", day_arrivals: [{ day_event_id: day, arrival_at: "2027-06-05T09:00:00+02:00" }],
  };

  test("needs a confirmation, goes to no third party and reads the capability first", () => {
    const op = K8_ACTION_DEFINITIONS[GC].operations.enter!;
    expect(op.risk_class).toBe("critical_write");
    expect(op.execution_gate).toBe("event_confirmation");
    expect(op.external_effect).toBe("comvenio_private");
    expect(op.required_scopes).toEqual(["event.write"]);
    expect(op.backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`)).toEqual([
      "GET /events/{event_id}", "GET /events/{event_id}/guest-capabilities", "POST /events/{event_id}/guest-clubs",
    ]);
  });

  test("sends every field and delivery manual, and says what is saved", async () => {
    const { result, requests } = await run(GC, enter(FULL), {
      ...NEW, [CREATE]: row({ ...FULL, club_name: FULL.external_club_name, seats_needed: 25, effective_cloth_color: "#a1b2c3" }),
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /events/${fest}`, CAPS_URL, CREATE]);
    expect(requests[2].body).toEqual({ ...FULL, delivery: "manual" });
    expect(result).toMatchObject({ id: guestClub, status: "accepted", delivery: "manual", code_state: "none", reserved_seats: 25, seats_needed: 25, contact_phone_masked: "***5678" });
    expect(result.write_hint).toContain("nichts verschickt");
    expect(JSON.stringify(result)).not.toContain("0171 2345678");
  });

  test("only the name is needed; a missing field is not sent", async () => {
    const { requests } = await run(GC, enter({ external_club_name: " Trachtenverein Beispiel " }), { ...NEW, [CREATE]: row() });
    expect(requests[2].body).toEqual({ external_club_name: "Trachtenverein Beispiel", role: "guest", delivery: "manual" });
    for (const [key, value] of Object.entries({
      external_club_name: " ", invitation_id: known, invited_club_id: otherClub, external_email: "a@example.org", external_contact_name: "x", message: "x",
      response_deadline: "2027-05-01T12:00:00+02:00", address_source: "other", status: "accepted", table_public: true, public_consent: true, club_agreed: true,
      delivery: "manual", reserved_seats: 0, flag_slot: null, allow_same_name: false, cloth_color: "rot",
    })) expect([key, parse(GC, enter({ external_club_name: "V", [key]: value })).success]).toEqual([key, false]);
    expect(parse(GC, enter({ external_club_name: "V", reserved_seats: 2_000 })).success).toBe(true);
    expect(parse(GC, enter({ external_club_name: "V", reserved_seats: 2_001 })).success).toBe(false);
  });

  test("an answer that does not show a sent field is not reported as saved", async () => {
    const { error } = await refused(GC, enter({ external_club_name: "Trachtenverein Beispiel", reserved_seats: 25, flag_slot: 4, attendee_count: 20 }), {
      ...NEW, [CREATE]: row({ attendee_count: 20 }),
    });
    expect(error).toMatchObject({ detail: "field_not_saved" });
    expect(error.message).toContain("reserved_seats");
    expect(error.message).toContain("flag_slot");
    expect(error.message).not.toContain("attendee_count");
  });

  test("the preview says in words: nothing is sent, the seats, the number", async () => {
    const { value, text, requests } = await preview(GC, enter({ ...FULL, allow_same_name: true }), NEW);
    expect(writes(requests)).toEqual([]);
    expect(text).toContain("nichts verschickt");
    expect(text).toContain("zugesagt");
    expect(text).toContain("25 Plätze");
    expect(text).toContain("20 Personen");
    expect(text).toContain("Fahnenplatz 4");
    expect(text).toContain("gleichen Namen");
    expect(text).not.toContain("0171");
    expect((value as any).effects).toContainEqual({ type: "guest_club_entered", mail: false, reserved_seats: 25, attendee_count: 20 });
    expect(text.length).toBeLessThanOrEqual(1_000);
    const bare = await preview(GC, enter({ external_club_name: "V" }), NEW);
    expect(bare.text).not.toContain("Plätze");
    expect(bare.text).not.toContain("Namen");
  });

  test("an older service: refused in the preview and before the write, nothing goes out", async () => {
    const before = await preview(GC, enter({ external_club_name: "V" }), OLD);
    expect(before.error).toMatchObject({ code: "VALIDATION_FAILED", detail: "guest_service_too_old" });
    const { error, requests } = await refused(GC, enter({ external_club_name: "V" }), OLD);
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "guest_service_too_old" });
    expect(writes(requests)).toEqual([]);
  });

  test("the festival must be the selected club's", async () => {
    const { error, requests } = await refused(GC, enter({ external_club_name: "V" }), { [`GET /events/${fest}`]: { id: fest, club_id: otherClub } });
    expect(error).toMatchObject({ detail: "festival_not_in_club" });
    expect(requests).toHaveLength(1);
  });
});

describe("invite: letter, reserved seats, same name (v6.1 § 7)", () => {
  test("a letter: name, deadline and source go out, no mail address", async () => {
    const { result, requests } = await run(GC, invite({ ...LETTER, reserved_seats: 25, locality: "Altenstetten" }), { ...NEW, [CREATE]: row({ status: "pending", delivery: "letter", reserved_seats: 25 }) });
    expect(requests.at(-1).body).toEqual({ ...LETTER, role: "guest", reserved_seats: 25, locality: "Altenstetten" });
    expect(result).toMatchObject({ delivery: "letter", reserved_seats: 25 });
    expect(result.write_hint).toContain("Brief");
  });

  test("a letter needs name, deadline and source and takes no other way", () => {
    expect(parse(GC, invite(LETTER)).success).toBe(true);
    for (const key of ["external_club_name", "response_deadline", "address_source"]) {
      expect([key, parse(GC, invite({ ...LETTER, [key]: undefined })).success]).toEqual([key, false]);
    }
    expect(parse(GC, invite({ ...LETTER, external_email: "a@example.org" })).success).toBe(false);
    expect(parse(GC, invite({ ...LETTER, invited_club_id: otherClub })).success).toBe(false);
    expect(parse(GC, invite({ ...LETTER, invitation_id: known })).success).toBe(false);
    expect(parse(GC, invite({ ...LETTER, address_source: "other" })).success).toBe(false);
    expect(parse(GC, invite({ ...LETTER, address_source: "other", address_source_note: "Festschrift" })).success).toBe(true);
    expect(parse(GC, invite({ ...LETTER, delivery: "manual" })).success).toBe(false);
    expect(parse(GC, invite({ ...LETTER, delivery: undefined })).success).toBe(false);
    // Only by hand (§ 4.1): the service refuses these when inviting.
    expect(parse(GC, invite({ ...LETTER, attendee_count: 20 })).success).toBe(false);
  });

  test("the preview of a letter: no mail, no code from here", async () => {
    const { text, value } = await preview(GC, invite({ ...LETTER, reserved_seats: 25 }), NEW);
    expect(text).toContain("keine E-Mail");
    expect(text).toContain("Planer");
    expect(text).toContain("25 Plätze");
    expect((value as any).effects).toContainEqual({ type: "guest_club_invited", way: "letter", reserved_seats: 25 });
  });

  test("reserved seats and allow_same_name need v6.1, a call without them goes as before", async () => {
    const mail = { external_email: "a@example.org", external_club_name: "V", address_source: "club_website" };
    for (const extra of [{ reserved_seats: 25 }, { allow_same_name: true }]) {
      const { error, requests } = await refused(GC, invite({ ...mail, ...extra }), OLD);
      expect(error).toMatchObject({ detail: "guest_service_too_old" });
      expect(writes(requests)).toEqual([]);
      expect((await preview(GC, invite({ ...mail, ...extra }), OLD)).error).toMatchObject({ detail: "guest_service_too_old" });
    }
    expect((await refused(GC, invite(LETTER), OLD)).error).toMatchObject({ detail: "guest_service_too_old" });
    const { requests } = await run(GC, invite(mail), { ...ownFest, [CREATE]: row({ delivery: "mail", status: "pending" }) });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /events/${fest}`, CREATE]);
    expect(requests[1].body).toEqual({ ...mail, role: "guest" });
    const same = await run(GC, invite({ ...mail, allow_same_name: true }), { ...NEW, [CREATE]: row({ delivery: "mail", status: "pending" }) });
    expect(same.requests.at(-1).body).toEqual({ ...mail, role: "guest", allow_same_name: true });
  });

  test("an answer without the reserved seats is not reported as saved", async () => {
    const { error } = await refused(GC, invite({ ...LETTER, reserved_seats: 25 }), { ...NEW, [CREATE]: row({ delivery: "letter" }) });
    expect(error).toMatchObject({ detail: "field_not_saved" });
  });
});

describe("update: the new fields (v6.1 § 1, § 4.3, § 4.4)", () => {
  const answers = (before: Record<string, unknown>, after: Record<string, unknown>, base: Record<string, Answer> = NEW) =>
    ({ ...base, [LIST]: [row(before)], [PATCH]: row({ ...before, ...after }) });

  test("reserved seats: a number sets, null clears, the answer names what changed", async () => {
    const set = await run(GC, update({ reserved_seats: 25 }), answers({}, { reserved_seats: 25, seats_needed: 25 }));
    expect(writes(set.requests)[0].body).toEqual({ reserved_seats: 25 });
    expect(set.result.changed).toEqual(["reserved_seats"]);
    const clear = await run(GC, update({ reserved_seats: null }), answers({ reserved_seats: 25 }, { reserved_seats: null }));
    expect(writes(clear.requests)[0].body).toEqual({ reserved_seats: null });
    expect(clear.result.changed).toEqual(["reserved_seats"]);
    const same = await run(GC, update({ reserved_seats: 25 }), answers({ reserved_seats: 25 }, {}));
    expect(same.result.changed).toEqual([]);
    expect(same.result.change_hint).toContain("nichts geändert");
    expect("change_hint" in set.result).toBe(false);
  });

  test("name and cloth: sent as given, compared with what the service shows", async () => {
    const { result, requests } = await run(GC, update({ club_name: "Trachtenverein Neu", cloth_color: "#A1B2C3", attendee_count: 20 }),
      answers({ attendee_count: 20 }, { club_name: "Trachtenverein Neu", effective_cloth_color: "#a1b2c3" }));
    expect(writes(requests)[0].body).toEqual({ club_name: "Trachtenverein Neu", cloth_color: "#A1B2C3", attendee_count: 20 });
    expect(result.changed).toEqual(["cloth_color", "club_name"]);
  });

  test("a new field the answer does not show is not reported as saved", async () => {
    for (const changes of [{ reserved_seats: 25 }, { club_name: "Neu" }, { cloth_color: "#a1b2c3" }, { table_public: true, club_agreed: true }, { public_consent: true, club_agreed: true }]) {
      const { error } = await refused(GC, update(changes), answers({}, {}));
      expect(error).toMatchObject({ detail: "field_not_saved" });
    }
  });

  test("club_agreed goes with the switch and never alone; the missing agreement keeps its reason", async () => {
    const { requests, result } = await run(GC, update({ table_public: true, club_agreed: true }), answers({}, { table_public: true }));
    expect(writes(requests)[0].body).toEqual({ table_public: true, club_agreed: true });
    expect(result.changed).toEqual(["table_public"]);
    expect(parse(GC, update({ club_agreed: true })).success).toBe(false);
    expect(parse(GC, update({ allow_same_name: true })).success).toBe(false);
    expect(parse(GC, update({ club_agreed: false, table_public: true })).success).toBe(false);
    expect(parse(GC, update({ club_agreed: true, table_public: false })).success).toBe(false);
    expect(parse(GC, update({ allow_same_name: true, notes: "x" })).success).toBe(false);
    expect(parse(GC, update({ allow_same_name: true, club_name: "V" })).success).toBe(true);
    expect(parse(GC, update({ allow_same_name: true, locality: "" })).success).toBe(true);
    expect(parse(GC, update({ club_name: null })).success).toBe(false);
    expect(parse(GC, update({ club_name: " " })).success).toBe(false);
    const { error } = await refused(GC, update({ table_public: true }), { ...answers({}, {}), [PATCH]: coded(422, { code: "club_agreement_missing", message: "x" }) });
    expect(shown(error, GC).detail).toBe("club_agreement_missing");
  });

  test("only switching a public naming on asks for a confirmation", () => {
    const op = K8_ACTION_DEFINITIONS[GC].operations.update!;
    expect(op.execution_gate).toBe("event_confirmation");
    const asks = (changes: Record<string, unknown>) => confirmsBeforeWriting(GC, "update", { club_id: club, ...update(changes) } as never);
    expect(asks({ table_public: true })).toBe(true);
    expect(asks({ public_consent: true, club_agreed: true })).toBe(true);
    for (const changes of [{ table_public: false }, { public_consent: false }, { reserved_seats: 25 }, { club_name: "V" }, { attendee_count: 20 }]) expect(asks(changes)).toBe(false);
    expect(confirmsBeforeWriting(GC, "enter", { club_id: club } as never)).toBe(true);
  });

  test("the preview of a public naming says where the name shows and who answers for the consent", async () => {
    const table = await preview(GC, update({ table_public: true, club_agreed: true, reserved_seats: 25 }), NEW);
    expect(table.text).toContain("Sitzplan");
    expect(table.text).not.toContain("Festseite");
    expect(table.text).toContain("einverstanden");
    expect(table.text).toContain("25 Plätze");
    const page = await preview(GC, update({ public_consent: true, club_agreed: true, reserved_seats: null, attendee_count: 20 }), NEW);
    expect(page.text).toContain("Festseite");
    expect(page.text).toContain("20 Personen");
    expect(page.text).toContain("keine eigenen Plätze");
    const missing = await preview(GC, update({ table_public: true }), NEW);
    expect(missing.error).toMatchObject({ code: "VALIDATION_FAILED", detail: "club_agreement_missing" });
  });

  test("an older service: a new field stops before the write, a known field goes as before", async () => {
    for (const changes of [{ reserved_seats: 25 }, { reserved_seats: null }, { club_name: "V" }, { cloth_color: "" }, { table_public: false }, { public_consent: false }, { locality: "X", allow_same_name: true }]) {
      const { error, requests } = await refused(GC, update(changes), { ...OLD, [LIST]: [row()], [PATCH]: row() });
      expect(error).toMatchObject({ detail: "guest_service_too_old" });
      expect(writes(requests)).toEqual([]);
    }
    const { requests, result } = await run(GC, update({ attendee_count: 20 }), answers({ attendee_count: 10 }, { attendee_count: 20 }, ownFest));
    expect(requests.map((r) => r.method)).toEqual(["GET", "GET", "PATCH"]);
    expect(result.changed).toEqual(["attendee_count"]);
    expect(result.write_hint).toContain("aktuellen Stand");
  });

  test("times are compared as instants, arrivals per day as a set, the masked contact as changed or not", async () => {
    const before = { arrival_at: "2027-06-05T07:00:00Z", day_arrivals: [{ day_event_id: day, arrival_at: "2027-06-05T07:00:00Z" }], contact_name: "A", notes: "x", flag_slot: 4 };
    const { result } = await run(GC, update({ arrival_at: "2027-06-05T09:00:00+02:00", day_arrivals: [{ day_event_id: day.toUpperCase(), arrival_at: "2027-06-05T09:00:00+02:00" }], contact_name: "B", notes: "x", flag_slot: 0 }),
      answers(before, { contact_name: "B", flag_slot: null }));
    expect(result.changed).toEqual(["contact_name", "flag_slot"]);
    expect(JSON.stringify(result)).not.toContain('"B"');
  });
});

describe("refusals of the service keep their reason (v6.1 § 1.4, § 4)", () => {
  const cases: Array<[string, 409 | 422, Record<string, JsonValue>, string, RegExp]> = [
    ["enter", 409, { code: "guest_club_exists", message: "„Geheim“ steht schon auf der Liste.", guest_club_id: known }, `guest_club_exists (Gastverein: ${known})`, /schon auf der Liste/u],
    ["enter", 422, { code: "reserved_below_reported", message: "Es sind 30 Personen." }, "reserved_below_reported", /Personenzahl/u],
    ["enter", 422, { code: "flag_slot_not_allowed", message: "x" }, "flag_slot_not_allowed", /Fahnenabordnung/u],
    ["enter", 409, { code: "flag_slot_taken", flag_slot: 4, message: "x" }, "flag_slot_taken", /Fahnenplatz/u],
    ["update", 422, { code: "comvenio_club_name", message: "x" }, "comvenio_club_name", /Comvenio-Konto/u],
    ["update", 422, { code: "guest_decides", message: "x" }, "guest_decides", /selbst/u],
    ["update", 409, { code: "guest_club_exists", message: "x", guest_club_id: "kein uuid" }, "guest_club_exists", /schon auf der Liste/u],
  ];
  for (const [operation, status, detail, expected, sentence] of cases) {
    test(`${operation}: ${expected}`, async () => {
      const raw = operation === "enter" ? enter({ external_club_name: "V" }) : update({ club_name: "V" });
      const { error } = await refused(GC, raw, { ...NEW, [LIST]: [row()], [operation === "enter" ? CREATE : PATCH]: coded(status, detail) });
      const out = shown(error, GC);
      expect(out.detail).toBe(expected);
      expect(out.text).toMatch(sentence);
      expect(out.text).not.toContain("Geheim");
      expect(out.text).toContain("nichts geschrieben");
    });
  }

  test("resend without a mail address says so", async () => {
    const { error } = await refused(GC, { operation: "resend", event_id: fest, guest_club_id: guestClub }, {
      ...ownFest, [`POST /events/${fest}/guest-clubs/${guestClub}/resend`]: coded(409, { code: "no_mail_address", message: "x" }),
    });
    expect(shown(error, GC)).toMatchObject({ detail: "no_mail_address", text: expect.stringContaining("Brief") });
  });
});

describe("reading: list and mine", () => {
  test("list shows both numbers and the marks without a user (GP-A2, GP-A4)", async () => {
    const { result } = await run(GC, { operation: "list", event_id: fest }, { ...ownFest, [LIST]: [row({
      reserved_seats: 25, attendee_count: 30, seats_needed: 30,
      entry_marks: { attendee_count: { side: "guest", at: "2026-12-26T10:00:00Z", user_id: null }, contact_name: { side: "host", at: "2026-12-26T10:00:00Z", user_id: person }, later_field: { side: "host", at: "2026-12-26T10:00:00Z", user_id: person } },
    })] });
    expect(result[0]).toMatchObject({ reserved_seats: 25, attendee_count: 30, seats_needed: 30 });
    expect(result[0].entry_marks).toEqual({ attendee_count: { side: "guest", at: "2026-12-26T10:00:00Z" }, contact_name: { side: "host", at: "2026-12-26T10:00:00Z" } });
    expect(JSON.stringify(result)).not.toContain(person);
    expect(JSON.stringify(result)).not.toContain("user_id");
  });

  const self = {
    ...row({ delivery: undefined, code_state: undefined, code_pending: undefined, invited_club_id: club, status: "accepted" }),
    festival_title: "Fest", festival_days: [], deadline_passed: false, consent_text_version: "c1", consent_text: "x", privacy_notice: { text_version: "p1", controller: { name: "V", email: "fest@example.org" } },
    access: "account", read_until: "2027-06-06T21:59:59Z", server_now: "2027-06-05T09:00:00+02:00", code_info: null,
    parades: [{ day_event_id: day, position: 3, flag: true, assembly_at: "2027-06-05T07:30:00Z", assembly_text: "Schulhof", assembly_place: { plan_id: plan, place_id: "p1", name: "Schulhof" }, announcer_text: "Es kommt …", before: { position: 2, name: null }, after: null }],
    program: [{ program_item_id: known, guest_item_id: null, day_event_id: day, start_time: "2027-06-05T08:00:00Z", time_label: null, title: "Festzug", place_text: "Dorf", area_name: null, for_us: true, guest_note: "Bitte früh" }],
    next: { source: "program", ref: known, start_time: "2027-06-05T08:00:00Z" }, other_days_text: "Kommt gern",
    host_contact: { label: "Festbüro", phone: "0800 1234567", email: "fest@example.org", onsite_text: "Zelteingang" },
    arrival: { places: [{ plan_id: plan, place_id: "p1", kind: "parking", name: "P1", text: null, position: [1, 2] }], ways: [{ plan_id: plan, way_id: "w1", name: "Weg", kind: "walk", points: [[1, 2], [3, 4]] }] },
    warnings: [{ code: "arrival_after_assembly", text: "Eure Ankunft liegt nach der Treffzeit." }],
    changes: [{ id: group1, at: "2027-06-01T08:00:00Z", group: "table", kind: "assigned", text: "Tisch 4" }], changes_more: 2,
    links: { festival_page: "https://web.comvenio.app/e/1", club_page: null }, link_request: null,
    meals: [{ id: known, day_event_id: day, name: "Mittag", served_at: null, order_deadline_effective: null, order_deadline_passed: false, options: [], service: { area_id: null, area_name: "Zelt", from: "2027-06-05T10:00:00Z", until: null }, guest_note: "Marken" }],
  };

  test("mine shows everything the service sends to the guest club, and never the host's seats", async () => {
    const { result } = await run(GC, { operation: "mine", event_id: fest }, { [`GET /events/${fest}/guest-clubs/mine`]: [self] });
    for (const key of ["access", "read_until", "server_now", "parades", "program", "next", "other_days_text", "host_contact", "arrival", "warnings", "changes", "changes_more", "links", "link_request", "meals", "code_info"] as const) {
      expect([key, result[0][key]]).toEqual([key, self[key]]);
    }
    expect(result[0].privacy_notice.controller.email).toBe("fest@example.org");
    for (const key of ["reserved_seats", "seats_needed", "entry_marks"]) expect(key in result[0]).toBe(false);
  });

  test("an older service without access still answers mine", async () => {
    const { access: _a, parades: _p, ...older } = self;
    const { result } = await run(GC, { operation: "mine", event_id: fest }, { [`GET /events/${fest}/guest-clubs/mine`]: [older] });
    expect(result[0].id).toBe(guestClub);
    for (const key of ["reserved_seats", "seats_needed", "entry_marks"]) expect(key in result[0]).toBe(false);
  });

  test("no schema of the three actions knows a user id", () => {
    for (const id of [GC, OG, TB]) {
      expect(JSON.stringify(z.toJSONSchema(K8_ACTION_SCHEMAS[id].output, { unrepresentable: "any" }))).not.toContain("user_id");
    }
  });
});

describe("own groups and table suggestion", () => {
  const set = (group: Record<string, unknown>) => ({ operation: "set", event_id: fest, version: "g2", groups: [{ label: "Helfer", persons: 12, ...group }] });
  const answer = (extra: Record<string, unknown> = {}) => ({ version: "g3", groups: [{ id: group1, label: "Helfer", persons: 12, needs_tables: true, public_on_map: false, orders: [], reserved_seats: null, seats_needed: 12, ...extra }] });

  test("reserved_seats goes only when named; null clears (GP-A6)", async () => {
    const kept = await run(OG, set({}), { ...ownFest, [`PUT ${GROUPS}`]: answer({ reserved_seats: 20, seats_needed: 20 }) });
    expect(kept.requests.map((r) => r.method)).toEqual(["GET", "PUT"]);
    expect("reserved_seats" in kept.requests[1].body.groups[0]).toBe(false);
    expect(kept.result.groups[0]).toMatchObject({ reserved_seats: 20, seats_needed: 20 });
    const cleared = await run(OG, set({ id: group1, reserved_seats: null }), { ...NEW, [`PUT ${GROUPS}`]: answer() });
    expect(cleared.requests.at(-1).body.groups[0].reserved_seats).toBeNull();
    const named = await run(OG, set({ reserved_seats: 20 }), { ...NEW, [`PUT ${GROUPS}`]: answer({ reserved_seats: 20, seats_needed: 20 }) });
    expect(named.requests.at(-1).body.groups[0].reserved_seats).toBe(20);
  });

  test("an older service or an answer without the number: no success", async () => {
    const old = await refused(OG, set({ reserved_seats: 20 }), { ...OLD, [`PUT ${GROUPS}`]: answer() });
    expect(old.error).toMatchObject({ detail: "guest_service_too_old" });
    expect(writes(old.requests)).toEqual([]);
    expect((await preview(OG, set({ reserved_seats: 20 }), OLD)).error).toMatchObject({ detail: "guest_service_too_old" });
    const lost = await refused(OG, set({ reserved_seats: 20 }), { ...NEW, [`PUT ${GROUPS}`]: answer() });
    expect(lost.error).toMatchObject({ detail: "field_not_saved" });
    expect(lost.error.message).toContain("reserved_seats_gruppe_1");
  });

  test("the preview names the seats, the refusal names the group by its position", async () => {
    const { text } = await preview(OG, set({ reserved_seats: 20 }), NEW);
    expect(text).toContain("20 Plätze");
    const { error } = await refused(OG, { operation: "set", event_id: fest, version: "g2", groups: [{ label: "A", persons: 1 }, { label: "Geheim", persons: 12, reserved_seats: 5 }] }, {
      ...NEW, [`PUT ${GROUPS}`]: coded(422, { code: "reserved_below_reported", label: "Geheim", message: "x" }),
    });
    const out = shown(error, OG);
    expect(out.detail).toBe("reserved_below_reported (Position: 2)");
    expect(out.text).not.toContain("Geheim");
  });

  test("the suggestion keeps seats_needed per party", async () => {
    const base = { version: "s1", day_event_id: day, plan_id: plan, seats_free: 0, seats_needed: 25, shortfall: 0, inconsistent_tables: [] };
    const { result } = await run(TB, { operation: "suggest", event_id: day, plan_id: plan }, {
      [`GET /events/${day}`]: { id: day, club_id: club },
      [`GET /events/${day}/table-suggestion`]: { ...base,
        assignments: [{ party: { guest_club_id: guestClub }, name: "V", persons: 20, seats_needed: 25, table_ids: [table1], seats: 25 }],
        unassigned: [{ party: { own_group_id: group1 }, name: "H", persons: 12, seats_needed: 20, missing_seats: 20 }] },
    });
    expect(result.assignments[0]).toMatchObject({ persons: 20, seats_needed: 25 });
    expect(result.unassigned[0]).toMatchObject({ persons: 12, seats_needed: 20 });
  });
});
