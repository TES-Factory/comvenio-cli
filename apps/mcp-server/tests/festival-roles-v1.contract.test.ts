// Contract festival-roles v1 (accepted by Tom 2026-12-11, DEV only), party comvenio-cli (§ 10, § 13.3):
// - cai.event.40.festival_roles: role_type_id and role_label pass, set names the type by role_type_id,
//   role stays optional for older callers, an unknown role does not break get (FR-A7), a new person on a
//   known row is named in the preview (§ 2.2), the older service stops a typed set without writing (§ 6);
// - cai.event.42.festival_role_types: get (with durchsicht), set, suggestions, templates_get, templates_set;
//   one confirmation for every write, no extra question and no confirm_consent_scope (question 2, FR-A0);
// - cai.event.31 profile durchsicht takes up the public labels of the role types (§ 10.5).
import { describe, expect, test } from "bun:test";

import { type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const ROLES = "cai.event.40.festival_roles" as const;
const TYPES = "cai.event.42.festival_role_types" as const;
const FEST = "cai.event.31.festival_kinds_profile_template_apply" as const;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const event = "77777777-7777-4777-8777-777777777778";
const role1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const role2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const member1 = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1";
const member2 = "dddddddd-dddd-4ddd-8ddd-ddddddddddd2";
const typeFestfrau = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
const typeSchirm = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2";
const typeEmpty = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3";
const template1 = "ffffffff-ffff-4fff-8fff-fffffffffff1";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const ownEvent = { [`GET /events/${event}`]: { id: event, club_id: club } };
const ROLES_URL = `/events/${event}/festival-roles`;
const TYPES_URL = `/events/${event}/festival-role-types`;
const SUGGESTIONS_URL = `/events/${event}/festival-role-types/suggestions`;
const TEMPLATES_URL = `/clubs/${club}/festival-role-templates`;

/** The sentence of § 10.1 that every write of cai.event.40 set confirms. */
const NO_RIGHTS = "Festrollen geben keine Rechte. Wer planen soll, braucht eine Rolle im Verein.";
/** The sentence of § 2.2 for a new person on a known row. */
const NEW_PERSON = "Neue Person: Einwilligungen bitte neu erfassen.";
/** The sentence of § 6 for an older service. */
const OLD_SERVICE = "Festrollen-Arten nicht verfügbar (Dienst zu alt).";

type Answer = unknown | { __etag: string; body: unknown } | Error;
function fakeClient(answers: Record<string, Answer>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      if (answer && typeof answer === "object" && "__etag" in (answer as object)) {
        r.on_etag?.((answer as any).__etag);
        return (answer as any).body;
      }
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const upstream = (code: "CONFLICT" | "VALIDATION_FAILED" | "NOT_FOUND", detail: string) =>
  createConnectorError({ code, message: "x", detail, request_id: "r", retryable: false });

async function run(id: any, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(id, raw.operation as string, input, context, client);
  const checked = K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].output.safeParse(result);
  if (!checked.success) throw new Error(JSON.stringify(checked.error.issues));
  return { result: result as any, requests };
}
async function refused(id: any, raw: Record<string, unknown>, answers: Record<string, Answer>, clubId = club) {
  const input = K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].input.parse({ club_id: clubId, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const error = await executeK8Operation(id, raw.operation as string, input, context, client).then(() => null, (e) => e);
  return { error: error as any, requests };
}
const parse = (id: any, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].input.safeParse({ club_id: club, ...raw });
async function preview(id: any, operation: string, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const definition = K8_ACTION_DEFINITIONS[id as keyof typeof K8_ACTION_DEFINITIONS];
  const { client, requests } = fakeClient(answers);
  const shown = await buildEventPreview(definition, definition.operations[operation]!, { club_id: club, operation, ...raw } as never, context, client)
    .then((value) => ({ value, error: null }), (error) => ({ value: null, error }));
  return { ...shown, requests };
}

const rc = { request_id: "r", surface: "mcp", provider: "anthropic", subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888", club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
const shown = (error: unknown, actionId: string) => {
  const result = publicToolError(rc, "https://mcp.comvenio.app", error, "write", actionId);
  return { detail: (result.structuredContent as { detail?: string }).detail, text: (result.content[0] as { text: string }).text };
};

const consented = { is_public: true, public_basis: "consent", consent_at: "2026-12-01T10:00:00Z", consent_text_version: "v1" };
const storedRole = (extra: Record<string, unknown> = {}) => ({
  id: role1, event_id: event, role: "festival_lady", role_type_id: typeFestfrau, role_label: "Festfrau",
  member_id: member1, display_name: "Erika Muster", title: null, sort_order: 1, ...consented,
  is_minor: false, guardian_confirmed: false, minor_age_14_plus: null, minor_own_consent: false,
  consent_parade: true, consent_parade_at: "2026-12-02T10:00:00Z", consent_parade_text_version: "festzug-v1",
  consent_plan: false, consent_plan_at: null, ...extra,
});
const typeRead = (id: string, label: string, extra: Record<string, unknown> = {}) => ({
  id, event_id: event, label, label_plural: null, short_label: null, icon: null, head_text: null, sort_order: 0,
  legacy_key: null, source_template_id: null, person_count: 0, consented_person_count: 0, ...extra,
});
const storedTypes = [
  typeRead(typeFestfrau, "Festfrau", { label_plural: "Festfrauen", short_label: "FF", icon: "ribbon", sort_order: 0, person_count: 2, consented_person_count: 2, legacy_key: "festival_lady" }),
  typeRead(typeSchirm, "Schirmherr", { head_text: "Schirmherrschaft", icon: "shield", sort_order: 1, person_count: 1, consented_person_count: 1 }),
  typeRead(typeEmpty, "Festwirt", { label_plural: "Festwirte", short_label: "FW", sort_order: 2 }),
];

describe("cai.event.40.festival_roles: role types (festival-roles v1 § 3.4, § 10.1)", () => {
  test("get passes role_type_id and role_label on", async () => {
    const { result } = await run(ROLES, { operation: "get", event_id: event }, { ...ownEvent, [`GET ${ROLES_URL}`]: { __etag: '"f1"', body: [storedRole()] } });
    expect(result.roles[0]).toMatchObject({ id: role1, role_type_id: typeFestfrau, role_label: "Festfrau", role: "festival_lady" });
    expect(result.version).toBe("f1");
  });
  test("get with an unknown role and without role_label does not break (FR-A7)", async () => {
    const { result } = await run(ROLES, { operation: "get", event_id: event }, {
      ...ownEvent,
      [`GET ${ROLES_URL}`]: { __etag: '"f1"', body: [
        storedRole({ role: "festival_king", role_type_id: null, role_label: undefined }),
        storedRole({ id: role2, role: "constructor", role_label: "Schützenkönig" }),
      ] },
    });
    expect(result.roles.map((row: any) => row.role)).toEqual(["festival_king", "constructor"]);
    expect(result.roles[0].role_type_id).toBeNull();
    expect(result.roles[1].role_label).toBe("Schützenkönig");
  });
  test("set takes role_type_id without role; role stays optional and keeps the old list", () => {
    const row = { id: role1, display_name: "Erika Muster", member_id: member1, sort_order: 1, ...consented };
    expect(parse(ROLES, { operation: "set", event_id: event, version: "v", roles: [{ ...row, role_type_id: typeFestfrau }] }).success).toBe(true);
    expect(parse(ROLES, { operation: "set", event_id: event, version: "v", roles: [{ ...row, role: "festival_lady" }] }).success).toBe(true);
    // A known row without both keeps its stored type (§ 3.4 Nr. 2).
    expect(parse(ROLES, { operation: "set", event_id: event, version: "v", roles: [row] }).success).toBe(true);
    // A new row needs a type (§ 3.4 Nr. 3).
    expect(parse(ROLES, { operation: "set", event_id: event, version: "v", roles: [{ display_name: "Neu" }] }).success).toBe(false);
    expect(parse(ROLES, { operation: "set", event_id: event, version: "v", roles: [{ display_name: "Neu", role_type_id: typeFestfrau }] }).success).toBe(true);
    // The old keys stay an enumeration; a label is no key.
    expect(parse(ROLES, { operation: "set", event_id: event, version: "v", roles: [{ ...row, role: "Festfrau" }] }).success).toBe(false);
    // Question 2: there is no confirm_consent_scope.
    expect(parse(ROLES, { operation: "set", event_id: event, version: "v", roles: [{ ...row, role_type_id: typeFestfrau }], confirm_consent_scope: true }).success).toBe(false);
    expect(parse(ROLES, { operation: "set", event_id: event, version: "v", roles: [{ ...row, role_type_id: typeFestfrau, confirm_consent_scope: true }] }).success).toBe(false);
  });
  test("set with role_type_id reads the role types first, then sends role_type_id with If-Match", async () => {
    const { requests } = await run(ROLES, { operation: "set", event_id: event, version: "f1", roles: [{ id: role1, role_type_id: typeSchirm, member_id: member1, display_name: "Erika Muster", sort_order: 1, ...consented }] }, {
      ...ownEvent,
      [`GET ${TYPES_URL}`]: { __etag: '"f1"', body: storedTypes },
      [`PUT ${ROLES_URL}`]: { __etag: '"f2"', body: [storedRole({ role_type_id: typeSchirm, role_label: "Schirmherr", role: "other" })] },
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /events/${event}`, `GET ${TYPES_URL}`, `PUT ${ROLES_URL}`]);
    const put = requests.at(-1);
    expect(put.if_match).toBe('"f1"');
    expect(put.body.roles[0].role_type_id).toBe(typeSchirm);
    expect(Object.keys(put.body.roles[0])).not.toContain("role");
    expect(JSON.stringify(put.body)).not.toContain("confirm_consent_scope");
  });
  test("set with only old keys goes without the type read (older service, § 6)", async () => {
    const { requests } = await run(ROLES, { operation: "set", event_id: event, version: "f1", roles: [{ id: role1, role: "festival_lady", member_id: member1, display_name: "Erika Muster", sort_order: 1, ...consented }] }, {
      ...ownEvent,
      [`PUT ${ROLES_URL}`]: { __etag: '"f2"', body: [storedRole({ role_type_id: undefined, role_label: undefined })] },
    });
    expect(requests.some((r) => r.path === TYPES_URL)).toBe(false);
    expect(requests.at(-1).body.roles[0].role).toBe("festival_lady");
  });
  for (const [name, answer] of [["404", upstream("NOT_FOUND", "Not Found")], ["405", upstream("VALIDATION_FAILED", "Method Not Allowed")]] as const) {
    test(`set with role_type_id at an older service (${name} on the types) stops without writing`, async () => {
      const { error, requests } = await refused(ROLES, { operation: "set", event_id: event, version: "f1", roles: [{ id: role1, role_type_id: typeFestfrau, display_name: "Erika Muster", member_id: member1 }] }, {
        ...ownEvent, [`GET ${TYPES_URL}`]: answer,
      });
      expect(error.detail).toBe("festival_role_types_unavailable");
      expect(error.message).toBe(OLD_SERVICE);
      expect(requests.some((r) => r.method === "PUT")).toBe(false);
      expect(shown(error, ROLES).text).toContain("Dienst zu alt");
    });
  }
  test("the preview of set says that festival roles grant no rights; a type change asks nothing more", async () => {
    const { value, error } = await preview(ROLES, "set", { event_id: event, version: "f1", roles: [{ id: role1, role_type_id: typeSchirm, member_id: member1, display_name: "Erika Muster", sort_order: 1, ...consented }] }, {
      ...ownEvent,
      [`GET ${TYPES_URL}`]: { __etag: '"f1"', body: storedTypes },
      [`GET ${ROLES_URL}`]: { __etag: '"f1"', body: [storedRole()] },
    });
    expect(error).toBeNull();
    expect(value!.safe_summary).toContain(NO_RIGHTS);
    expect(value!.safe_summary).not.toContain(NEW_PERSON);
    expect(JSON.stringify(value)).not.toContain("confirm_consent_scope");
  });
  test("the preview names a new person when name or member of a known row changes (§ 2.2)", async () => {
    const base = { id: role1, role_type_id: typeFestfrau, sort_order: 1, ...consented };
    const answers = { ...ownEvent, [`GET ${TYPES_URL}`]: { __etag: '"f1"', body: storedTypes }, [`GET ${ROLES_URL}`]: { __etag: '"f1"', body: [storedRole()] } };
    const renamed = await preview(ROLES, "set", { event_id: event, version: "f1", roles: [{ ...base, member_id: member1, display_name: "Erika Neu" }] }, answers);
    expect(renamed.value!.safe_summary).toContain(NEW_PERSON);
    const other = await preview(ROLES, "set", { event_id: event, version: "f1", roles: [{ ...base, member_id: member2, display_name: "Erika Muster" }] }, answers);
    expect(other.value!.safe_summary).toContain(NEW_PERSON);
    // Trim and Unicode NFC: the same name is the same person.
    const same = await preview(ROLES, "set", { event_id: event, version: "f1", roles: [{ ...base, member_id: member1, display_name: " Erika Muster " }] }, answers);
    expect(same.value!.safe_summary).not.toContain(NEW_PERSON);
    // A new row is no new person on a known row.
    const added = await preview(ROLES, "set", { event_id: event, version: "f1", roles: [{ ...base, member_id: member1, display_name: "Erika Muster" }, { role_type_id: typeFestfrau, display_name: "Anna Neu" }] }, answers);
    expect(added.value!.safe_summary).not.toContain(NEW_PERSON);
  });
  test("the preview of a typed set at an older service stops before anything is confirmed", async () => {
    const { error } = await preview(ROLES, "set", { event_id: event, version: "f1", roles: [{ id: role1, role_type_id: typeFestfrau, display_name: "Erika Muster" }] }, {
      ...ownEvent, [`GET ${TYPES_URL}`]: upstream("NOT_FOUND", "Not Found"), [`GET ${ROLES_URL}`]: { __etag: '"f1"', body: [storedRole()] },
    });
    expect(error?.detail).toBe("festival_role_types_unavailable");
  });
});

describe("cai.event.42.festival_role_types: routes, risk, release (§ 3.1-3.3, § 10.2)", () => {
  const cases: Array<[string, string, string, string]> = [
    ["get", "GET", "/events/{event_id}/festival-role-types", "read"],
    ["set", "PUT", "/events/{event_id}/festival-role-types", "critical_write"],
    ["suggestions", "GET", "/events/{event_id}/festival-role-types/suggestions", "read"],
    ["templates_get", "GET", "/clubs/{club_id}/festival-role-templates", "read"],
    ["templates_set", "PUT", "/clubs/{club_id}/festival-role-templates", "critical_write"],
  ];
  for (const [operation, method, path, risk] of cases) {
    test(`${operation}: ${method} ${path}, ${risk}`, () => {
      const definition = K8_ACTION_DEFINITIONS[TYPES].operations[operation]!;
      expect(definition.risk_class).toBe(risk as never);
      expect(definition.required_scopes).toEqual(risk === "read" ? ["event.read"] : ["event.write"]);
      expect(definition.backend_routes.some((route) => route.method === method && route.normalized_path_template === path && route.purpose !== "preflight")).toBe(true);
      if (risk === "critical_write") expect(definition.execution_gate).toBe("event_confirmation");
    });
  }
  test("set changes the public page, templates_set only the club's proposals", () => {
    expect(K8_ACTION_DEFINITIONS[TYPES].operations.set!.external_effect).toBe("comvenio_public");
    expect(K8_ACTION_DEFINITIONS[TYPES].operations.templates_set!.external_effect).toBe("comvenio_private");
  });
  test("released on DEV only", () => {
    expect(availableIn(TYPES, "development")).toBe(true);
    expect(availableIn(TYPES, "production")).toBe(false);
  });
});

describe("cai.event.42.festival_role_types: input keeps the limits of § 2.1, § 2.4", () => {
  const set = (types: unknown[], extra: Record<string, unknown> = {}) => parse(TYPES, { operation: "set", event_id: event, version: "f1", types, ...extra }).success;
  const one = (extra: Record<string, unknown>) => set([{ label: "Festfrau", sort_order: 0, ...extra }]);
  test("a full type passes; set needs the version read with get", () => {
    expect(one({ id: typeFestfrau, label_plural: "Festfrauen", short_label: "FF", icon: "ribbon", head_text: null, source_template_id: template1 })).toBe(true);
    expect(set([])).toBe(true);
    expect(parse(TYPES, { operation: "set", event_id: event, types: [] }).success).toBe(false);
  });
  test("lengths, symbols and line breaks", () => {
    expect(one({ label: "" })).toBe(false);
    expect(one({ label: "x".repeat(61) })).toBe(false);
    expect(one({ label_plural: "x".repeat(61) })).toBe(false);
    expect(one({ head_text: "x".repeat(61) })).toBe(false);
    expect(one({ short_label: "ABCDE" })).toBe(false);
    expect(one({ short_label: "ABCD" })).toBe(true);
    expect(one({ icon: "church" })).toBe(false);
    for (const icon of ["crown", "star", "flag", "shield", "ribbon", "heart", "wreath", "music", "mug", "target", "person"]) expect(one({ icon })).toBe(true);
    expect(one({ label: "Fest\nfrau" })).toBe(false);
    expect(one({ head_text: "Schirm herrschaft" })).toBe(false);
  });
  test("at most 40 types; legacy_key, counts and confirm_consent_scope are not writable", () => {
    expect(set(Array.from({ length: 40 }, (_, index) => ({ label: `Rolle ${index}`, sort_order: index })))).toBe(true);
    expect(set(Array.from({ length: 41 }, (_, index) => ({ label: `Rolle ${index}`, sort_order: index })))).toBe(false);
    expect(one({ legacy_key: "festival_lady" })).toBe(false);
    expect(one({ person_count: 1 })).toBe(false);
    expect(one({ confirm_consent_scope: true })).toBe(false);
    expect(set([{ label: "Festfrau", sort_order: 0 }], { confirm_consent_scope: true })).toBe(false);
  });
  test("templates: at most 40, no source_template_id, no other club", () => {
    const tset = (templates: unknown[], extra: Record<string, unknown> = {}) => parse(TYPES, { operation: "templates_set", version: "t1", templates, ...extra }).success;
    expect(tset([{ label: "Festfrau", label_plural: "Festfrauen", icon: "ribbon", sort_order: 0 }])).toBe(true);
    expect(tset(Array.from({ length: 41 }, (_, index) => ({ label: `Vorlage ${index}`, sort_order: index })))).toBe(false);
    expect(tset([{ label: "Festfrau", sort_order: 0, source_template_id: template1 }])).toBe(false);
    expect(tset([{ label: "Festfrau", sort_order: 0 }], { target_club_id: otherClub })).toBe(false);
    expect(parse(TYPES, { operation: "templates_get", target_club_id: otherClub }).success).toBe(false);
  });
});

describe("cai.event.42.festival_role_types: handlers", () => {
  test("get shows the types with their counts and the version shared with the roles", async () => {
    const { result, requests } = await run(TYPES, { operation: "get", event_id: event }, { ...ownEvent, [`GET ${TYPES_URL}`]: { __etag: '"f1"', body: storedTypes } });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /events/${event}`, `GET ${TYPES_URL}`]);
    expect(result.version).toBe("f1");
    expect(result.types).toHaveLength(3);
    expect(result.types[0]).toMatchObject({ id: typeFestfrau, label: "Festfrau", label_plural: "Festfrauen", legacy_key: "festival_lady", person_count: 2, consented_person_count: 2 });
    expect(result.durchsicht).toBeUndefined();
  });
  test("an unknown symbol of a newer service does not break get (FR-A7)", async () => {
    const { result } = await run(TYPES, { operation: "get", event_id: event }, { ...ownEvent, [`GET ${TYPES_URL}`]: { __etag: '"f1"', body: [typeRead(typeFestfrau, "Festfrau", { icon: "church-new" })] } });
    expect(result.types[0].label).toBe("Festfrau");
  });
  test("get with durchsicht lists the public labels of types with consented persons and the rule of § 8.3", async () => {
    const { result } = await run(TYPES, { operation: "get", event_id: event, durchsicht: true }, { ...ownEvent, [`GET ${TYPES_URL}`]: { __etag: '"f1"', body: storedTypes } });
    const review = JSON.stringify(result.durchsicht);
    for (const text of ["Festfrau", "Festfrauen", "FF", "Schirmherr", "Schirmherrschaft"]) expect(review).toContain(text);
    // A type without a public person shows nowhere (§ 4.1), so the review leaves it out.
    expect(review).not.toContain("Festwirt");
    expect(result.durchsicht_hinweis).toContain("nie eine Person");
  });
  test("a festival of another club is refused before the route", async () => {
    const { error, requests } = await refused(TYPES, { operation: "get", event_id: event }, { [`GET /events/${event}`]: { id: event, club_id: otherClub } });
    expect(error.detail).toBe("festival_not_in_club");
    expect(requests.some((r) => r.path === TYPES_URL)).toBe(false);
  });
  for (const [name, answer] of [["404", upstream("NOT_FOUND", "Not Found")], ["405", upstream("VALIDATION_FAILED", "Method Not Allowed")]] as const) {
    test(`get at an older service (${name}) says so`, async () => {
      const { error } = await refused(TYPES, { operation: "get", event_id: event }, { ...ownEvent, [`GET ${TYPES_URL}`]: answer });
      expect(error.detail).toBe("festival_role_types_unavailable");
      expect(error.message).toBe(OLD_SERVICE);
    });
    test(`set at an older service (${name}) writes nothing`, async () => {
      const { error, requests } = await refused(TYPES, { operation: "set", event_id: event, version: "f1", types: [{ label: "Festfrau", sort_order: 0 }] }, { ...ownEvent, [`GET ${TYPES_URL}`]: answer });
      expect(error.detail).toBe("festival_role_types_unavailable");
      expect(requests.some((r) => r.method === "PUT")).toBe(false);
    });
  }
  test("an empty list with an ETag is a new service without types, not an older one", async () => {
    const { result } = await run(TYPES, { operation: "get", event_id: event }, { ...ownEvent, [`GET ${TYPES_URL}`]: { __etag: '"empty"', body: [] } });
    expect(result).toMatchObject({ types: [], version: "empty" });
  });
  test("set sends the version as If-Match and only the fields of the contract", async () => {
    const { requests, result } = await run(TYPES, { operation: "set", event_id: event, version: "f1", types: [
      { id: typeFestfrau, label: "Festjungfrau", label_plural: "Festfrauen", short_label: "FF", icon: "ribbon", sort_order: 0 },
      { label: "Schützenkönig", label_plural: "Schützenkönige", icon: "crown", sort_order: 1, source_template_id: template1 },
    ] }, {
      ...ownEvent,
      [`GET ${TYPES_URL}`]: { __etag: '"f1"', body: storedTypes },
      [`PUT ${TYPES_URL}`]: { __etag: '"f2"', body: [typeRead(typeFestfrau, "Festjungfrau", { label_plural: "Festfrauen", person_count: 2, consented_person_count: 2 })] },
    });
    const put = requests.find((r) => r.method === "PUT");
    expect(put.if_match).toBe('"f1"');
    expect(Object.keys(put.body)).toEqual(["types"]);
    expect(put.body.types[1]).toEqual({ label: "Schützenkönig", label_plural: "Schützenkönige", icon: "crown", sort_order: 1, source_template_id: template1 });
    expect(result.version).toBe("f2");
  });
  test("renaming a type with consented persons asks nothing more and sends no confirm_consent_scope (question 2, FR-A0)", async () => {
    const answers = { ...ownEvent, [`GET ${TYPES_URL}`]: { __etag: '"f1"', body: storedTypes }, [`PUT ${TYPES_URL}`]: { __etag: '"f2"', body: [typeRead(typeFestfrau, "Festjungfrau", { person_count: 2, consented_person_count: 2 })] } };
    const raw = { event_id: event, version: "f1", types: [{ id: typeFestfrau, label: "Festjungfrau", sort_order: 0 }, { id: typeSchirm, label: "Schirmherr", head_text: "Ehrenschutz", sort_order: 1 }, { id: typeEmpty, label: "Festwirt", sort_order: 2 }] };
    const shownPreview = await preview(TYPES, "set", raw, answers);
    expect(shownPreview.error).toBeNull();
    expect(JSON.stringify(shownPreview.value)).not.toContain("confirm_consent_scope");
    expect(shownPreview.value!.safe_summary).not.toMatch(/Einwilligung(en)? (erneut|neu) (bestätigen|einholen)/u);
    const { requests } = await run(TYPES, { operation: "set", ...raw }, answers);
    const put = requests.find((r) => r.method === "PUT");
    expect(JSON.stringify(put.body)).not.toContain("confirm_consent_scope");
    expect(put.body.types[0]).toEqual({ id: typeFestfrau, label: "Festjungfrau", sort_order: 0 });
  });
  test("the preview of set names the public effect and the rule on names", async () => {
    const { value } = await preview(TYPES, "set", { event_id: event, version: "f1", types: [{ label: "Festfrau", sort_order: 0 }] }, { ...ownEvent, [`GET ${TYPES_URL}`]: { __etag: '"f1"', body: storedTypes } });
    expect(value!.safe_summary).toContain("vollständig ersetzt");
    expect(value!.safe_summary).toContain("nie eine Person");
    expect(value!.safe_summary).toContain("Festrollen geben keine Rechte.");
  });
  test("a type that should go but still has persons: 409 with a fixed reason", async () => {
    const { error } = await refused(TYPES, { operation: "set", event_id: event, version: "f1", types: [] }, {
      ...ownEvent, [`GET ${TYPES_URL}`]: { __etag: '"f1"', body: storedTypes },
      [`PUT ${TYPES_URL}`]: upstream("CONFLICT", "Die Festrolle „Festfrau Carolin“ hat noch Personen"),
    });
    expect(error.detail).toBe("festival_role_type_has_persons");
    const publicError = shown(error, TYPES);
    expect(publicError.detail).toBe("festival_role_type_has_persons");
    expect(publicError.text).not.toContain("Carolin");
    expect(publicError.text).toContain("Personen");
  });
  test("a stale version (412) passes as the service's fixed sentence", () => {
    const stale = upstream("CONFLICT", "Jemand hat die Liste inzwischen geändert – bitte neu laden");
    expect(shown(stale, TYPES).detail).toBe("Jemand hat die Liste inzwischen geändert – bitte neu laden");
  });
  test("the 422 sentences of § 2 and § 3 pass word for word", () => {
    for (const sentence of [
      "Festrolle gehört nicht zu diesem Fest",
      "Diese Festrolle gibt es schon",
      "Höchstens 40 Festrollen je Fest",
      "Höchstens drei Festrollen im Festkopf",
      "Diese Vorlage gehört nicht zum ausrichtenden Verein",
      "Diese Festrolle gibt es bei diesem Fest nicht. Bitte die Seite neu laden oder die CLI aktualisieren.",
      "Bitte eine Festrolle wählen",
      "Diese Vorlage gehört nicht zu diesem Verein",
      "Höchstens 40 Vorlagen je Verein",
    ]) expect(shown(upstream("VALIDATION_FAILED", sentence), TYPES).detail).toBe(sentence);
  });
  test("suggestions: the club's templates first, then the platform's, nothing is created", async () => {
    const { result, requests } = await run(TYPES, { operation: "suggestions", event_id: event }, {
      ...ownEvent,
      [`GET ${SUGGESTIONS_URL}`]: { club: [{ id: template1, label: "Festfrau", label_plural: "Festfrauen", short_label: null, icon: "ribbon", head_text: null, sort_order: 0 }], platform: [{ label: "Schirmherr", label_plural: "Schirmherren", head_text: "Schirmherrschaft", icon: "shield" }] },
    });
    expect(result.club[0].label).toBe("Festfrau");
    expect(result.platform[0].head_text).toBe("Schirmherrschaft");
    expect(requests.every((r) => r.method === "GET")).toBe(true);
  });
  test("templates_get works on the club of the sign-in", async () => {
    const { result, requests } = await run(TYPES, { operation: "templates_get" }, { [`GET ${TEMPLATES_URL}`]: { __etag: '"t1"', body: [{ id: template1, label: "Festfrau", label_plural: "Festfrauen", short_label: null, icon: "ribbon", head_text: null, sort_order: 0 }] } });
    expect(requests.map((r) => r.path)).toEqual([TEMPLATES_URL]);
    expect(result).toMatchObject({ templates: [{ id: template1, label: "Festfrau" }], version: "t1" });
  });
  test("templates_set sends If-Match and the templates of the club of the sign-in", async () => {
    const { requests } = await run(TYPES, { operation: "templates_set", version: "t1", templates: [{ id: template1, label: "Festfrau", sort_order: 0 }] }, {
      [`GET ${TEMPLATES_URL}`]: { __etag: '"t1"', body: [] },
      [`PUT ${TEMPLATES_URL}`]: { __etag: '"t2"', body: [{ id: template1, label: "Festfrau", label_plural: null, short_label: null, icon: null, head_text: null, sort_order: 0 }] },
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${TEMPLATES_URL}`, `PUT ${TEMPLATES_URL}`]);
    expect(requests[1].if_match).toBe('"t1"');
    expect(requests[1].body).toEqual({ templates: [{ id: template1, label: "Festfrau", sort_order: 0 }] });
  });
  test("templates at an older service: get says so, set writes nothing", async () => {
    const read = await refused(TYPES, { operation: "templates_get" }, { [`GET ${TEMPLATES_URL}`]: upstream("NOT_FOUND", "Not Found") });
    expect(read.error.detail).toBe("festival_role_types_unavailable");
    const write = await refused(TYPES, { operation: "templates_set", version: "t1", templates: [] }, { [`GET ${TEMPLATES_URL}`]: upstream("VALIDATION_FAILED", "Method Not Allowed") });
    expect(write.error.detail).toBe("festival_role_types_unavailable");
    expect(write.requests.some((r) => r.method === "PUT")).toBe(false);
  });
  test("templates_* never work on another club than the sign-in's (§ 10.4)", async () => {
    for (const raw of [{ operation: "templates_get" }, { operation: "templates_set", version: "t1", templates: [] }]) {
      const { error, requests } = await refused(TYPES, raw, {}, otherClub);
      expect(error.detail).toBe("festival_role_templates_other_club");
      expect(requests).toHaveLength(0);
    }
  });
  test("templates_set is confirmed and its preview says the templates change no festival", async () => {
    const { value } = await preview(TYPES, "templates_set", { version: "t1", templates: [{ label: "Festfrau", sort_order: 0 }] }, {});
    expect(value!.safe_summary).toContain("Vorlagen");
    expect(value!.safe_summary).toContain("kein bestehendes Fest");
  });
});

describe("cai.event.31 profile durchsicht takes up the role types (§ 10.5)", () => {
  const profileAnswers = {
    [`GET /events/${event}/festival-profile`]: { __etag: '"p"', body: { id: event, event_id: event, festival_kind: "festival", motto: "Gemeinsam feiern" } },
    [`GET /events/${event}/parade`]: { __etag: '"o"', body: [] },
  };
  test("the labels of types with consented persons are listed", async () => {
    const { result } = await run(FEST, { operation: "profile", event_id: event, durchsicht: true }, { ...profileAnswers, [`GET ${TYPES_URL}`]: { __etag: '"f1"', body: storedTypes } });
    const review = JSON.stringify(result.durchsicht);
    for (const text of ["Gemeinsam feiern", "Festfrauen", "Schirmherrschaft"]) expect(review).toContain(text);
    expect(review).not.toContain("Festwirt");
  });
  test("an older service without types leaves them out", async () => {
    const { result } = await run(FEST, { operation: "profile", event_id: event, durchsicht: true }, { ...profileAnswers, [`GET ${TYPES_URL}`]: upstream("NOT_FOUND", "Not Found") });
    expect(JSON.stringify(result.durchsicht)).toContain("Gemeinsam feiern");
  });
});
