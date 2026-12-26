// Contracts event-festival-guest-clubs v1 (§ 7, § 10.13), event-festival-public-sections v1 and
// event-festival-checklist v1 (§ 5), accepted by Tom 2026-12-06: each festival operation reaches
// the event-service path and method of the contract, writes that send mail, replace the parade or
// create areas and tasks need a confirmation, and contact data stays masked.
import { describe, expect, test } from "bun:test";
import { createConnectorError } from "@comvenio/connector-contracts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const guestClub = "33333333-3333-4333-8333-333333333333";
const GC = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as const;
const PA = "cai.event.30.parade_get_set_export" as const;
const FE = "cai.event.31.festival_kinds_profile_template_apply" as const;
const context = { club_id: club, request_id: "synthetic" } as Args[3];

// reads: answers of the preflight reads by path (GET guest-clubs, GET guest-clubs/mine).
function fakeClient(answer: unknown, etag: string | null = null, reads: Record<string, unknown> = {}) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path in reads) return reads[r.path];
      r.on_etag?.(etag);
      return answer;
    },
    requestBytes: async (r: any) => {
      requests.push(r);
      return { content_type: "text/csv", bytes: new TextEncoder().encode("﻿Zugnummer;Gruppe\r\n1;Musikkapelle\r\n") };
    },
  } as unknown as Args[4];
  return { client, requests };
}

async function run(action: typeof GC | typeof PA | typeof FE, raw: Record<string, unknown>, answer: unknown = {}, etag: string | null = null, reads: Record<string, unknown> = {}) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answer, etag, reads);
  const result = await executeK8Operation(action, raw.operation as string, input, context, client);
  return { result, requests };
}

// Preflight reads: the guest club's own row, the planner's list, the festival itself.
const guestRow = { id: guestClub, event_id: event, invited_club_id: club, status: "pending", club_name: "TSV Beispiel" };
// The planner's list and update read the festival first (codex CLI catering v3, finding 1).
const OWN_FEST = { [`/events/${event}`]: { id: event, club_id: club } };
const MINE = {
  [`/events/${event}/guest-clubs/mine`]: [guestRow],
  [`/events/${event}/guest-clubs`]: [guestRow],
  [`/events/${event}`]: { id: event, club_id: club },
};
const cases: Array<[typeof GC | typeof PA | typeof FE, string, Record<string, unknown>, string, string, string]> = [
  [GC, "list", { event_id: event }, "GET", `/events/${event}/guest-clubs`, "read"],
  [GC, "invite", { event_id: event, guest_club: { invited_club_id: club, response_deadline: "2027-05-01T12:00:00+02:00" } }, "POST", `/events/${event}/guest-clubs`, "critical_write"],
  [GC, "resend", { event_id: event, guest_club_id: guestClub }, "POST", `/events/${event}/guest-clubs/${guestClub}/resend`, "critical_write"],
  [GC, "update", { event_id: event, guest_club_id: guestClub, changes: { attendee_count: 40 } }, "PATCH", `/events/${event}/guest-clubs/${guestClub}`, "critical_write"], // guest-clubs v6.1 § 4.4: confirmed only when a public naming is switched on
  [GC, "cancel", { event_id: event, guest_club_id: guestClub }, "DELETE", `/events/${event}/guest-clubs/${guestClub}`, "critical_write"],
  [GC, "respond", { event_id: event, guest_club_id: guestClub, response: { accept: true, attendee_count: 25 } }, "POST", `/events/${event}/guest-clubs/${guestClub}/respond`, "reversible_write"],
  [GC, "mine", { event_id: event }, "GET", `/events/${event}/guest-clubs/mine`, "read"],
  [PA, "get", { event_id: event }, "GET", `/events/${event}/parade`, "read"],
  [PA, "set", { event_id: event, version: "\"abc\"", groups: [] }, "PUT", `/events/${event}/parade`, "critical_write"],
  [FE, "kinds", {}, "GET", "/festival-kinds", "read"],
  [FE, "profile", { event_id: event }, "GET", `/events/${event}/festival-profile`, "read"],
  [FE, "profile_set", { event_id: event, profile: { festival_kind: "founding_anniversary" } }, "PUT", `/events/${event}/festival-profile`, "critical_write"],
  [FE, "template_apply", { event_id: event, kind: "flag_consecration" }, "POST", `/events/${event}/festival-template/apply`, "critical_write"],
];

describe("festival actions follow the contracts", () => {
  for (const [action, operation, raw, method, path, risk] of cases) {
    test(`${action.split(".").slice(0, 3).join(".")} ${operation}: ${method} ${path.replace(event, "{event_id}")}`, async () => {
      const { requests } = await run(action, { operation, ...raw }, {}, null, MINE);
      // The write is the last request; update and respond may read first (v2 § 3, § 11.7).
      expect(requests.at(-1)).toMatchObject({ method, service: "event", path });
      const definition = K8_ACTION_DEFINITIONS[action].operations[operation]!;
      expect(definition.risk_class).toBe(risk as never);
      expect(definition.backend_routes.at(-1)!.method).toBe(method as never);
      expect(definition.execution_gate).toBe(risk === "critical_write" ? "event_confirmation" : risk === "read" ? "inline" : "write_safety");
      expect(definition.required_scopes).toEqual(risk === "read" ? ["event.read"] : ["event.write"]);
    });
  }

  test("invite and resend are marked as mail to third parties", () => {
    for (const operation of ["invite", "resend"]) expect(K8_ACTION_DEFINITIONS[GC].operations[operation]!.external_effect).toBe("third_party");
  });

  test("invite needs exactly one target and a name for external clubs", () => {
    const parse = (guest_club: unknown) => K8_ACTION_SCHEMAS[GC].input.safeParse({ club_id: club, operation: "invite", event_id: event, guest_club }).success;
    expect(parse({ invited_club_id: club })).toBe(true);
    expect(parse({ invited_club_id: club, external_email: "a@example.org", external_club_name: "TSV" })).toBe(false);
    expect(parse({ external_email: "a@example.org" })).toBe(false);
    // guest-clubs v3 § 2: an e-mail invitation names where the address comes from.
    expect(parse({ external_email: "a@example.org", external_club_name: "TSV Beispiel" })).toBe(false);
    expect(parse({ external_email: "a@example.org", external_club_name: "TSV Beispiel", address_source: "club_website" })).toBe(true);
    expect(parse({})).toBe(false);
  });

  test("update knows no cancelled status: cancelling is the confirmed operation cancel", () => {
    const parse = (changes: unknown) => K8_ACTION_SCHEMAS[GC].input.safeParse({ club_id: club, operation: "update", event_id: event, guest_club_id: guestClub, changes }).success;
    expect(parse({ status: "accepted" })).toBe(true);
    expect(parse({ status: "cancelled" })).toBe(false);
    // guest-clubs v6.1 § 4.4: the service judges the missing club_agreed with its own reason.
    expect(parse({ public_consent: true, club_agreed: true })).toBe(true);
    expect(parse({})).toBe(false);
  });

  test("the guest-club body is sent as it was entered", async () => {
    const { requests } = await run(GC, { operation: "invite", event_id: event, guest_club: { invited_club_id: club, role: "patron" } }, {}, null, MINE);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /events/${event}`, `POST /events/${event}/guest-clubs`]);
    expect(requests[1].body).toEqual({ invited_club_id: club, role: "patron" });
  });

  test("contact data of a guest club stays masked", async () => {
    const { result } = await run(GC, { operation: "list", event_id: event }, [
      { id: guestClub, club_name: "TSV Beispiel", contact_name: "Erika Muster", contact_phone: "+49 170 1234567", external_email: "vorstand@example.org", created_by: "x" },
    ], null, OWN_FEST);
    const row = (result as any[])[0];
    expect(row.club_name).toBe("TSV Beispiel");
    expect(row.contact_name).toBeUndefined();
    expect(row.contact_phone).toBeUndefined();
    expect(row.contact_phone_masked).toBe("***4567");
    expect(row.external_email_masked).toBe("v***@e***.org");
    expect(row.created_by).toBeUndefined();
  });

  test("cancel answers the cancelled guest club", async () => {
    const { result } = await run(GC, { operation: "cancel", event_id: event, guest_club_id: guestClub }, null, null, OWN_FEST);
    expect(result).toEqual({ deleted: true, id: guestClub });
  });
});

describe("parade with optimistic locking", () => {
  test("get returns the groups with the version of the ETag", async () => {
    const { result } = await run(PA, { operation: "get", event_id: event }, [{ id: guestClub, position: 1, kind: "band", name: "Musikkapelle" }], "\"v1\"");
    // S5 (simulation 2026-12-07): the version is given out without quotes.
    expect(result).toEqual({ groups: [{ id: guestClub, position: 1, kind: "band", name: "Musikkapelle" }], version: "v1" });
  });

  test("set sends the read version as If-Match and returns the new one", async () => {
    const groups = [{ position: 1, kind: "guest_club", guest_club_id: guestClub }, { position: 2, kind: "band", name: "Blaskapelle" }];
    const { result, requests } = await run(PA, { operation: "set", event_id: event, version: "\"v1\"", groups }, [], "\"v2\"", OWN_FEST);
    expect(requests.at(-1)).toMatchObject({ method: "PUT", if_match: "\"v1\"", body: { groups } });
    expect(result).toEqual({ groups: [], version: "v2" });
  });

  test("If-Match is quoted exactly once, whether the version comes raw, quoted or weak", async () => {
    for (const version of ["v1", "\"v1\"", "W/\"v1\"", " v1 "]) {
      const { requests } = await run(PA, { operation: "set", event_id: event, version, groups: [] }, [], "\"v2\"", OWN_FEST);
      expect(requests.at(-1).if_match).toBe("\"v1\"");
    }
  });

  test("set without version is refused before any request", () => {
    expect(K8_ACTION_SCHEMAS[PA].input.safeParse({ club_id: club, operation: "set", event_id: event, groups: [] }).success).toBe(false);
  });

  test("a guest-club group needs its guest club, an own group a name", () => {
    const parse = (group: unknown) => K8_ACTION_SCHEMAS[PA].input.safeParse({ club_id: club, operation: "set", event_id: event, version: "\"v1\"", groups: [group] }).success;
    expect(parse({ position: 1, kind: "guest_club" })).toBe(false);
    expect(parse({ position: 1, kind: "band" })).toBe(false);
    expect(parse({ position: 1, kind: "band", name: "Kapelle", guest_club_id: guestClub })).toBe(false);
    expect(parse({ position: 0, kind: "band", name: "Kapelle" })).toBe(false);
    expect(parse({ position: 1, kind: "band", name: "Kapelle" })).toBe(true);
  });

  test("export downloads only the announcer list as text without BOM", async () => {
    const { result, requests } = await run(PA, { operation: "export", event_id: event });
    expect(requests[0]).toMatchObject({ method: "GET", path: `/events/${event}/parade/export`, query: { audience: "announcer", format: "csv" } });
    expect(result).toEqual({ filename: "aufstellung-sprecher.csv", content_type: "text/csv", csv: "Zugnummer;Gruppe\r\n1;Musikkapelle\r\n" });
    expect(K8_ACTION_SCHEMAS[PA].input.safeParse({ club_id: club, operation: "export", event_id: event, audience: "lead" }).success).toBe(false);
  });
});

describe("festival kind and template", () => {
  test("template_apply sends kind and switches, defaults on", async () => {
    const { requests } = await run(FE, { operation: "template_apply", event_id: event, kind: "founding_anniversary", create_program: false }, {}, null, OWN_FEST);
    expect(requests.at(-1).body).toEqual({ kind: "founding_anniversary", create_days: true, create_areas: true, create_program: false, create_checklist: true });
  });

  test("skipped reasons become fixed codes, an unknown one OTHER", async () => {
    const answer = { created_days: [], created_areas: [], created_program_items: [], created_task_ids: [], skipped: [
      { what: "area", name: "Festzelt", reason: "EXISTS" },
      { what: "task", name: "gema_setlist", reason: "Verein B: Max Mustermann" },
    ] };
    const { result } = await run(FE, { operation: "template_apply", event_id: event, kind: "festival" }, answer, null, OWN_FEST);
    expect((result as any).skipped).toEqual([
      { what: "area", name: "Festzelt", code: "EXISTS" },
      { what: "task", name: "gema_setlist", code: "OTHER" },
    ]);
    expect(K8_ACTION_SCHEMAS[FE].output.safeParse(result).success).toBe(true);
  });

  test("outputs of every operation fit the published schema", async () => {
    const guest = { id: guestClub, event_id: event, invitation_id: guestClub, status: "pending", club_name: "TSV", role: "guest", contact_phone: "+49 170 1234567" };
    expect(K8_ACTION_SCHEMAS[GC].output.safeParse((await run(GC, { operation: "list", event_id: event }, [guest], null, OWN_FEST)).result).success).toBe(true);
    expect(K8_ACTION_SCHEMAS[PA].output.safeParse((await run(PA, { operation: "export", event_id: event })).result).success).toBe(true);
    expect(K8_ACTION_SCHEMAS[FE].output.safeParse(null).success).toBe(true);
  });

  test("an unknown festival kind is refused", () => {
    expect(K8_ACTION_SCHEMAS[FE].input.safeParse({ club_id: club, operation: "template_apply", event_id: event, kind: "oktoberfest" }).success).toBe(false);
  });

  test("a festival without profile answers null, a missing event stays NOT_FOUND", async () => {
    const input = K8_ACTION_SCHEMAS[FE].input.parse({ club_id: club, operation: "profile", event_id: event }) as Args[2];
    const failing = (detail: string) => ({
      request: async () => { throw createConnectorError({ code: "NOT_FOUND", message: "abgelehnt", request_id: "synthetic", retryable: false, detail }); },
    }) as unknown as Args[4];
    expect(await executeK8Operation(FE, "profile", input, context, failing("Noch kein Festprofil"))).toBeNull();
    await expect(executeK8Operation(FE, "profile", input, context, failing("Event not found"))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
