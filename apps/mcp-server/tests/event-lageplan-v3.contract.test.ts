// Contracts event-lageplan-3d v3 § 2, § 7, § 11, event-festival-public-sections v3 § 1, § 2, § 3, § 6
// and event-festival-guest-clubs v5 § 1, § 3 (party comvenio-cli), DEV only:
// - cai.plan.16.surroundings: show, set (If-None-Match / If-Match), remove; the older service is told;
// - cai.plan.14.model: model_persons (the service refuses names for now) and the origin confirmation;
// - cai.event.30 parade: flag, role_ids, the lost-positions header, the older service;
// - cai.event.40.festival_roles: consent per purpose;
// - cai.event.31 profile: start_text, end_text, festordnung, the review of the public texts;
// - cai.event.29 respond: cloth_color only when the own invitation shows club_color.
import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const SU = "cai.plan.16.surroundings" as const;
const MODEL = "cai.plan.14.model" as const;
const PARADE = "cai.event.30.parade_get_set_export" as const;
const ROLES = "cai.event.40.festival_roles" as const;
const FEST = "cai.event.31.festival_kinds_profile_template_apply" as const;
const GUEST = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as const;
const club = "11111111-1111-4111-8111-111111111111";
const plan = "22222222-2222-4222-8222-222222222222";
const event = "77777777-7777-4777-8777-777777777778";
const file = "44444444-4444-4444-8444-444444444444";
const area = "33333333-3333-4333-8333-333333333333";
const role1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const role2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const guestClub = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const group1 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const SURR = `/events/map-plans/${plan}/surroundings`;
const ownPlan = {
  [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan, event_id: event } },
  [`GET /events/${event}`]: { id: event, club_id: club },
};
const ownEvent = { [`GET /events/${event}`]: { id: event, club_id: club } };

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
        if ("__lost" in (answer as object)) r.on_carryover_lost?.((answer as any).__lost);
        return (answer as any).body;
      }
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const notFound = (detail: string) => createConnectorError({ code: "NOT_FOUND", message: "x", detail, request_id: "r", retryable: false });
const upstreamError = (code: "CONFLICT" | "VALIDATION_FAILED", detail: string) => createConnectorError({ code, message: "x", detail, request_id: "r", retryable: false });

async function run(id: any, raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(id, raw.operation as string, input, context, client);
  expect(K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].output.safeParse(result).success).toBe(true);
  return { result: result as any, requests };
}
const refused = async (id: any, raw: Record<string, unknown>, answers: Record<string, Answer>) => {
  const input = K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const error = await executeK8Operation(id, raw.operation as string, input, context, client).then(() => null, (e) => e);
  return { error: error as any, requests };
};
const parse = (id: any, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[id as keyof typeof K8_ACTION_SCHEMAS].input.safeParse({ club_id: club, ...raw });

// The sentence of lageplan-3d v3 § 9.1, word for word.
const RIGHTS_SENTENCE = "Ich habe die Rechte an Bild, Flächenbildern und Kartengrundlage und nenne ihre Quelle und Lizenz. Die Umgebung enthält nur öffentliche Angaben: keine Wohnadressen, keine Hausnummern, keine Namen oder Bilder von Personen, keine internen Orte, keine Werbung und keine Wappen oder Namen von Gastvereinen. Festzug, Parken und Zugänge stehen nicht im Bild, nur in den Daten.";

const surroundings = {
  rights_confirmed: true,
  credits: [{ text: "Karte: eigene Zeichnung", url: null }],
  image: { file_id: file, frame: [-500, -540, 330, 380], alt: "Vereinfachte Karte rund um den Festplatz" },
  places: [
    { id: "parkplatz", stage: "umgebung", kind: "parking", name: "Parkplatz", position: [-165, -255], prio: 2 },
    { id: "s-gisela", stage: "umgebung", kind: "street", name: "Giselaweg", position: [-236, -20], angle: 0, prio: 6 },
    { id: "gottesdienst", stage: "festplatz", kind: "service", name: "Gottesdienst", text: "So 11:00 am Feldaltar", position: [-1.6, -28.6, 6.6], image: [48.2, 61.0] },
  ],
  ways: [
    { id: "weg-zufahrt", kind: "car", points: [[-370, 372], [-304, -362]] },
    { id: "weg-festzug", kind: "parade", points: [[-38, -50], [-70, -38], [-38, -50]] },
  ],
  legend: [{ kind: "car", title: "Mit dem Auto", text: "Nur über die Rainer Straße." }],
  surfaces: [{ node: "flaeche_dach_links_1", file_id: file, kind: "performer", credit: "Logo: Musterband" }],
};
const storedSurr = { ...surroundings, rights_confirmed_by: "66666666-6666-4666-8666-666666666666", rights_confirmed_at: "2026-12-11T10:00:00+00:00" };
const etag = '"abc123"';

describe("cai.plan.16.surroundings: routes, rights, release (lageplan-3d v3 § 2.2, § 11)", () => {
  const cases: Array<[string, string, string]> = [["show", "GET", "read"], ["set", "PUT", "critical_write"], ["remove", "DELETE", "critical_write"]];
  for (const [operation, method, risk] of cases) {
    test(`${operation}: ${method} /events/map-plans/{plan_id}/surroundings with manage_events`, () => {
      const definition = K8_ACTION_DEFINITIONS[SU].operations[operation]!;
      expect(definition.risk_class).toBe(risk as never);
      if (operation === "show") expect(definition.permission_policy.all_of).toEqual(["manage_events"]);
      expect(definition.backend_routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/events/map-plans/{plan_id}/map", purpose: "preflight" });
      expect(definition.backend_routes.some((route) => route.method === method && route.normalized_path_template === "/events/map-plans/{plan_id}/surroundings")).toBe(true);
    });
  }
  test("set and remove change the public page and are confirmed", () => {
    for (const name of ["set", "remove"]) {
      expect(K8_ACTION_DEFINITIONS[SU].operations[name]!.external_effect).toBe("comvenio_public");
      expect(K8_ACTION_DEFINITIONS[SU].operations[name]!.execution_gate).toBe("event_confirmation");
    }
  });
  test("released on DEV only", () => {
    expect(availableIn(SU, "development")).toBe(true);
    expect(availableIn(SU, "production")).toBe(false);
  });
});

describe("cai.plan.16.surroundings: input keeps the limits of § 2.3", () => {
  const set = (value: Record<string, unknown>, extra: Record<string, unknown> = { create: true }) => parse(SU, { operation: "set", plan_id: plan, surroundings: value, ...extra });
  test("a full body with create passes, with expected_etag passes", () => {
    expect(set(surroundings).success).toBe(true);
    expect(set(surroundings, { expected_etag: etag }).success).toBe(true);
  });
  test("exactly one of create and expected_etag", () => {
    expect(set(surroundings, {}).success).toBe(false);
    expect(set(surroundings, { create: true, expected_etag: etag }).success).toBe(false);
    expect(parse(SU, { operation: "remove", plan_id: plan }).success).toBe(false);
    expect(parse(SU, { operation: "remove", plan_id: plan, expected_etag: etag }).success).toBe(true);
  });
  test("without the rights confirmation the body never leaves the connector", () => {
    expect(set({ ...surroundings, rights_confirmed: false }).success).toBe(false);
    const { rights_confirmed: _drop, ...rest } = surroundings;
    expect(set(rest).success).toBe(false);
  });
  test("places, ways, legend, surfaces, credits keep their bounds", () => {
    const place = surroundings.places[0]!;
    const bad = [
      { ...surroundings, credits: [] },
      { ...surroundings, credits: Array.from({ length: 6 }, () => ({ text: "x" })) },
      { ...surroundings, places: [{ ...place, id: "Parkplatz" }] },
      { ...surroundings, places: [{ ...place, kind: "unbekannt" }] },
      { ...surroundings, places: [{ ...place, name: "x".repeat(61) }] },
      { ...surroundings, places: [{ ...place, text: "x".repeat(161) }] },
      { ...surroundings, places: [{ ...place, prio: 10 }] },
      { ...surroundings, places: [{ ...place, position: [6000, 0] }] },
      { ...surroundings, places: [place, { ...place }] },
      { ...surroundings, places: Array.from({ length: 61 }, (_, i) => ({ ...place, id: `p${i}` })) },
      { ...surroundings, places: [{ ...place, angle: 10 }] },
      { ...surroundings, places: [{ ...place, stage: "festplatz" }] },
      { ...surroundings, ways: Array.from({ length: 13 }, (_, i) => ({ id: `w${i}`, kind: "car", points: [[0, 0], [1, 1]] })) },
      { ...surroundings, ways: [{ id: "a", kind: "parade", points: [[0, 0], [1, 1]] }, { id: "b", kind: "parade", points: [[0, 0], [1, 1]] }] },
      { ...surroundings, ways: [{ id: "a", kind: "bike", points: [[0, 0], [1, 1]] }] },
      { ...surroundings, ways: [{ id: "a", kind: "car", points: [[0, 0]] }] },
      { ...surroundings, legend: Array.from({ length: 9 }, () => ({ kind: "car", title: "t" })) },
      { ...surroundings, legend: [{ kind: "car", title: "x".repeat(61) }] },
      { ...surroundings, surfaces: [{ node: "dach", file_id: file, kind: "host" }] },
      { ...surroundings, surfaces: [{ node: "flaeche_a", file_id: file, kind: "host" }, ...Array.from({ length: 12 }, (_, i) => ({ node: `flaeche_${i}`, file_id: file, kind: "host" }))] },
      { ...surroundings, image: { ...surroundings.image, frame: [0, 0, 1] } },
      { ...surroundings, extra: true },
    ];
    for (const value of bad) expect(set(value as never).success, JSON.stringify(value).slice(0, 90)).toBe(false);
  });
  test("a performer surface needs its credit (§ 6)", () => {
    expect(set({ ...surroundings, surfaces: [{ node: "flaeche_a", file_id: file, kind: "performer" }] }).success).toBe(false);
  });
});

describe("cai.plan.16.surroundings: handlers", () => {
  test("show answers the stored form with its etag, without who confirmed", async () => {
    const { result, requests } = await run(SU, { operation: "show", plan_id: plan }, {
      ...ownPlan,
      [`GET ${SURR}`]: { __etag: etag, body: storedSurr },
      [`GET /events/map-plans/${plan}/model`]: notFound("Plan model not found"),
      [`GET /events/${event}/festival-profile`]: notFound("Noch kein Festprofil"),
    });
    expect(requests.map((r) => `${r.method} ${r.path}`).slice(0, 3)).toEqual([`GET /events/map-plans/${plan}/map`, `GET /events/${event}`, `GET ${SURR}`]);
    expect(result.etag).toBe("abc123");
    expect(result.surroundings.places).toHaveLength(3);
    expect(result.surroundings.rights_confirmed_at).toBe(storedSurr.rights_confirmed_at);
    expect(JSON.stringify(result)).not.toContain("66666666-6666");
    // § 11: every public text and image is listed for the review.
    const review = JSON.stringify(result.durchsicht);
    for (const text of ["Parkplatz", "Giselaweg", "Feldaltar", "Mit dem Auto", "Rainer Straße", "Vereinfachte Karte", "Logo: Musterband"]) expect(review).toContain(text);
  });
  test("show without data answers null surroundings, not an error", async () => {
    const { result } = await run(SU, { operation: "show", plan_id: plan }, { ...ownPlan, [`GET ${SURR}`]: notFound("no surroundings") });
    expect(result.surroundings).toBeNull();
    expect(result.etag).toBeNull();
  });
  test("an older service (404 without the detail, or 405) is named and nothing is written", async () => {
    for (const error of [notFound("Not Found"), upstreamError("VALIDATION_FAILED", "Method Not Allowed")]) {
      const shown = await refused(SU, { operation: "show", plan_id: plan }, { ...ownPlan, [`GET ${SURR}`]: error });
      expect(shown.error.detail).toBe("surroundings_unknown_service");
      const set = await refused(SU, { operation: "set", plan_id: plan, surroundings, create: true }, { ...ownPlan, [`PUT ${SURR}`]: error });
      expect(set.error.detail).toBe("surroundings_unknown_service");
    }
  });
  test("show warns: parade way without map_plan_id, polyline beside it, start and end texts equal but far apart, missing surface node", async () => {
    const moved = { ...storedSurr, ways: [{ id: "weg-festzug", kind: "parade", points: [[0, 0], [100, 0]] }] };
    const { result } = await run(SU, { operation: "show", plan_id: plan }, {
      ...ownPlan,
      [`GET ${SURR}`]: { __etag: etag, body: moved },
      [`GET /events/map-plans/${plan}/model`]: { surface_nodes: ["flaeche_andere"], file_id: file },
      [`GET /events/${event}/festival-profile`]: { __etag: '"p"', body: { event_id: event, parade_route: { map_plan_id: null, polyline: [[48.9, 12.6]], start_text: "Eingang Giselaweg", end_text: "Eingang Giselaweg" } } },
    });
    const codes = result.warnings.map((w: any) => w.code);
    expect(codes).toContain("parade_plan_not_linked");
    expect(codes).toContain("polyline_hides_plan_route");
    expect(codes).toContain("start_end_text_far_apart");
    expect(codes).toContain("surface_node_missing");
  });
  test("create sends If-None-Match: *, the body without the key names of the input", async () => {
    const { result, requests } = await run(SU, { operation: "set", plan_id: plan, surroundings, create: true }, { ...ownPlan, [`PUT ${SURR}`]: { __etag: etag, body: storedSurr } });
    const put = requests.find((r) => r.method === "PUT");
    expect(put.create_only).toBe(true);
    expect(put.if_match).toBeUndefined();
    expect(put.body.rights_confirmed).toBe(true);
    expect(put.body.places[0].id).toBe("parkplatz");
    expect(result.etag).toBe("abc123");
  });
  test("a change sends If-Match with the etag read", async () => {
    const { requests } = await run(SU, { operation: "set", plan_id: plan, surroundings, expected_etag: "abc123" }, { ...ownPlan, [`PUT ${SURR}`]: { __etag: etag, body: storedSurr } });
    const put = requests.find((r) => r.method === "PUT");
    expect(put.if_match).toBe('"abc123"');
    expect(put.create_only).toBeUndefined();
  });
  test("412 and 428 reach the caller as fixed reasons", async () => {
    const stale = await refused(SU, { operation: "set", plan_id: plan, surroundings, expected_etag: "old" }, { ...ownPlan, [`PUT ${SURR}`]: upstreamError("CONFLICT", "Die Umgebung wurde inzwischen geändert – bitte neu laden") });
    expect(stale.error.detail).toBe("surroundings_version_conflict");
    const exists = await refused(SU, { operation: "set", plan_id: plan, surroundings, create: true }, { ...ownPlan, [`PUT ${SURR}`]: upstreamError("CONFLICT", "Die Umgebung gibt es schon – bitte neu laden") });
    expect(exists.error.detail).toBe("surroundings_version_conflict");
  });
  test("remove sends If-Match and answers the plan id", async () => {
    const { result, requests } = await run(SU, { operation: "remove", plan_id: plan, expected_etag: etag }, { ...ownPlan, [`DELETE ${SURR}`]: null });
    expect(requests.at(-1)).toMatchObject({ method: "DELETE", if_match: etag });
    expect(result).toEqual({ deleted: true, id: plan });
  });
  test("a plan of another club's event is refused before the surroundings route", async () => {
    const { error, requests } = await refused(SU, { operation: "show", plan_id: plan }, { ...ownPlan, [`GET /events/${event}`]: { id: event, club_id: "99999999-9999-4999-8999-999999999999" } });
    expect(error?.detail).toBe("event_not_in_club");
    expect(requests.some((r) => r.path === SURR)).toBe(false);
  });
});

describe("cai.plan.16.surroundings: confirmation preview", () => {
  const definition = K8_ACTION_DEFINITIONS[SU];
  test("set names the sentence of § 9.1 word for word and the public effect", async () => {
    const { client } = fakeClient(ownEvent);
    const preview = await buildEventPreview(definition, definition.operations.set!, { club_id: club, operation: "set", plan_id: plan, surroundings, create: true } as never, context, client);
    expect(preview.safe_summary).toContain(RIGHTS_SENTENCE);
    expect(preview.effects).toContainEqual({ type: "plan_surroundings", places: 3, ways: 2, public: true });
  });
  test("remove says what disappears", async () => {
    const { client } = fakeClient(ownEvent);
    const preview = await buildEventPreview(definition, definition.operations.remove!, { club_id: club, operation: "remove", plan_id: plan, expected_etag: etag } as never, context, client);
    expect(preview.safe_summary).toContain("Umgebung");
  });
});

describe("cai.plan.14.model: model_persons and the origin (§ 7.3, § 6.5, § 11)", () => {
  const model = {
    file_id: file, image_alt: "Festplatz von oben", credits: [{ text: "Modell: Musterverein", url: null }], rights_confirmed: true,
    points: [{ area_id: area, position: [1, 0, 2] }],
  };
  const MODEL_URL = `/events/map-plans/${plan}/model`;
  test("model_persons takes up to 6 role ids", () => {
    expect(parse(MODEL, { operation: "set", plan_id: plan, model: { ...model, model_persons: [role1, role2] } }).success).toBe(true);
    expect(parse(MODEL, { operation: "set", plan_id: plan, model: { ...model, model_persons: Array.from({ length: 7 }, () => role1) } }).success).toBe(false);
    expect(parse(MODEL, { operation: "set", plan_id: plan, model: { ...model, model_persons: ["x"] } }).success).toBe(false);
  });
  test("persons_unavailable is a named reason with an understandable sentence", () => {
    const rc = { request_id: "r", surface: "mcp", provider: "anthropic", subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888", club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
    const error = createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail: "plan_3d_invalid: persons_unavailable", request_id: "r", retryable: false });
    const shown = publicToolError(rc, "https://mcp.comvenio.app", error, "write", MODEL);
    expect((shown.structuredContent as { detail?: string }).detail).toBe("plan_3d_invalid: persons_unavailable");
    const text = (shown.content[0] as { text: string }).text;
    expect(text).toContain("Namen");
    expect(text).toContain("model_persons");
    const persons = createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail: "plan_3d_invalid: persons", request_id: "r", retryable: false });
    expect((publicToolError(rc, "https://mcp.comvenio.app", persons, "write", MODEL).structuredContent as { detail?: string }).detail).toBe("plan_3d_invalid: persons");
  });
  test("with a surroundings set, a model change needs the confirmation that the origin and north stay", async () => {
    const answers = { ...ownPlan, [`GET ${SURR}`]: { __etag: etag, body: storedSurr } };
    const { error, requests } = await refused(MODEL, { operation: "set", plan_id: plan, model }, answers);
    expect(error.detail).toBe("surroundings_origin_unconfirmed");
    expect(requests.some((r) => r.method === "PUT")).toBe(false);
    const ok = await run(MODEL, { operation: "set", plan_id: plan, model, origin_unchanged: true }, { ...answers, [`PUT ${MODEL_URL}`]: { ...model, image_file_id: file, size_bytes: 1, sha256: "a".repeat(64), surface_nodes: ["flaeche_dach_links_1"] } });
    expect(ok.requests.at(-1).method).toBe("PUT");
    expect(ok.result.model.surface_nodes).toEqual(["flaeche_dach_links_1"]);
  });
  test("without surroundings, no confirmation is asked", async () => {
    const { requests } = await run(MODEL, { operation: "set", plan_id: plan, model }, { ...ownPlan, [`GET ${SURR}`]: notFound("no surroundings"), [`PUT ${MODEL_URL}`]: { ...model, image_file_id: file, size_bytes: 1, sha256: "a".repeat(64) } });
    expect(requests.at(-1).method).toBe("PUT");
  });
  test("show names the surface nodes and persons_withheld", async () => {
    const { result } = await run(MODEL, { operation: "show", plan_id: plan }, { ...ownPlan, [`GET ${MODEL_URL}`]: { ...model, image_file_id: file, size_bytes: 1, sha256: "a".repeat(64), surface_nodes: ["flaeche_a"], persons_withheld: true, model_persons: [role1] } });
    expect(result.model.surface_nodes).toEqual(["flaeche_a"]);
    expect(result.persons_withheld).toBe(true);
  });
});

describe("cai.event.30 parade: flag and role_ids (public-sections v3 § 1)", () => {
  const PARADE_URL = `/events/${event}/parade`;
  const group = { position: 1, kind: "own_group", name: "Festdamen", flag: true, role_ids: [role1] };
  test("the fields have their limits", () => {
    expect(parse(PARADE, { operation: "set", event_id: event, version: "v", groups: [group] }).success).toBe(true);
    expect(parse(PARADE, { operation: "set", event_id: event, version: "v", groups: [{ ...group, role_ids: [role1, role1, role1, role1, role1] }] }).success).toBe(false);
    expect(parse(PARADE, { operation: "set", event_id: event, version: "v", groups: [{ ...group, flag: "ja" }] }).success).toBe(false);
  });
  test("a group without the fields sends none (missing keeps)", async () => {
    const { requests } = await run(PARADE, { operation: "set", event_id: event, version: "v", groups: [{ position: 1, kind: "band", name: "Musik" }] }, { ...ownEvent, [`PUT ${PARADE_URL}`]: { __etag: '"n"', body: [{ id: group1, position: 1, kind: "band", name: "Musik", flag: false, role_ids: [] }] } });
    const put = requests.find((r) => r.method === "PUT");
    expect(Object.keys(put.body.groups[0])).not.toContain("flag");
    expect(Object.keys(put.body.groups[0])).not.toContain("role_ids");
  });
  test("the lost positions come from X-Parade-Carryover-Lost", async () => {
    const { result } = await run(PARADE, { operation: "set", event_id: event, version: "v", groups: [group] }, {
      ...ownEvent,
      [`GET ${PARADE_URL}`]: { __etag: '"o"', body: [{ id: group1, position: 1, kind: "own_group", name: "Festdamen", flag: false, role_ids: [] }] },
      [`PUT ${PARADE_URL}`]: { __etag: '"n"', __lost: "3,7", body: [{ id: group1, position: 1, kind: "own_group", name: "Festdamen", flag: true, role_ids: [role1] }] },
    });
    expect(result.carryover_lost).toEqual([3, 7]);
    expect(result.groups[0].flag).toBe(true);
    expect(result.groups[0].role_ids).toEqual([role1]);
  });
  test("an empty header means nothing lost", async () => {
    const { result } = await run(PARADE, { operation: "set", event_id: event, version: "v", groups: [group] }, {
      ...ownEvent,
      [`GET ${PARADE_URL}`]: { __etag: '"o"', body: [{ id: group1, position: 1, kind: "own_group", name: "Festdamen", flag: false, role_ids: [] }] },
      [`PUT ${PARADE_URL}`]: { __etag: '"n"', __lost: "", body: [{ id: group1, position: 1, kind: "own_group", name: "Festdamen", flag: true, role_ids: [role1] }] },
    });
    expect(result.carryover_lost).toEqual([]);
  });
  test("an older service (rows without flag): fahne and persons are not sent, and the caller is told first", async () => {
    const { result, requests } = await run(PARADE, { operation: "set", event_id: event, version: "v", groups: [group] }, {
      ...ownEvent,
      [`GET ${PARADE_URL}`]: { __etag: '"o"', body: [{ id: group1, position: 1, kind: "own_group", name: "Festdamen" }] },
      [`PUT ${PARADE_URL}`]: { __etag: '"n"', body: [{ id: group1, position: 1, kind: "own_group", name: "Festdamen" }] },
    });
    const put = requests.find((r) => r.method === "PUT");
    expect(Object.keys(put.body.groups[0])).not.toContain("flag");
    expect(Object.keys(put.body.groups[0])).not.toContain("role_ids");
    expect(result.notice).toContain("Fahne und Personen nicht gespeichert");
  });
  test("an empty list on an older service is written and the echo says so", async () => {
    const { result } = await run(PARADE, { operation: "set", event_id: event, version: "v", groups: [group] }, {
      ...ownEvent,
      [`GET ${PARADE_URL}`]: { __etag: '"o"', body: [] },
      [`PUT ${PARADE_URL}`]: { __etag: '"n"', body: [{ id: group1, position: 1, kind: "own_group", name: "Festdamen" }] },
    });
    expect(result.notice).toBe("Aufstellung gespeichert; Fahne und Personen nicht gespeichert (Dienst zu alt).");
  });
  test("the confirmation says: names of persons only through festival roles", async () => {
    const definition = K8_ACTION_DEFINITIONS[PARADE];
    const { client } = fakeClient(ownEvent);
    const preview = await buildEventPreview(definition, definition.operations.set!, { club_id: club, operation: "set", event_id: event, version: "v", groups: [group] } as never, context, client);
    expect(preview.safe_summary).toContain("Namen von Personen nur über Festrollen mit Einwilligung für den Festzug, nicht im Gruppennamen");
  });
  test("get shows flag and role_ids", async () => {
    const { result } = await run(PARADE, { operation: "get", event_id: event }, { ...ownEvent, [`GET ${PARADE_URL}`]: { __etag: '"o"', body: [{ id: group1, position: 1, kind: "own_group", name: "Festdamen", flag: true, role_ids: [role1] }] } });
    expect(result.groups[0]).toMatchObject({ flag: true, role_ids: [role1] });
  });
});

describe("cai.event.40.festival_roles: consent per purpose (public-sections v3 § 1.4)", () => {
  const ROLES_URL = `/events/${event}/festival-roles`;
  const roleIn = { id: role1, role: "festival_lady", display_name: "Erika Muster", sort_order: 1, is_public: true, public_basis: "consent", consent_at: "2026-12-01T10:00:00Z", consent_text_version: "v1" };
  test("released on DEV only, routes and risk", () => {
    expect(availableIn(ROLES, "development")).toBe(true);
    expect(availableIn(ROLES, "production")).toBe(false);
    expect(K8_ACTION_DEFINITIONS[ROLES].operations.get!.risk_class).toBe("read");
    expect(K8_ACTION_DEFINITIONS[ROLES].operations.set!.risk_class).toBe("critical_write");
    expect(K8_ACTION_DEFINITIONS[ROLES].operations.set!.external_effect).toBe("comvenio_public");
  });
  test("a purpose is set only with time and text version of its own", () => {
    const set = (extra: Record<string, unknown>) => parse(ROLES, { operation: "set", event_id: event, version: "v", roles: [{ ...roleIn, ...extra }] }).success;
    expect(set({})).toBe(true);
    expect(set({ consent_parade: true })).toBe(false);
    expect(set({ consent_parade: true, consent_parade_at: "2026-12-02T10:00:00Z", consent_parade_text_version: "festzug-v1" })).toBe(true);
    expect(set({ consent_plan: true, consent_plan_at: "2026-12-02T10:00:00Z" })).toBe(false);
    expect(set({ consent_plan: true, consent_plan_at: "2026-12-02T10:00:00Z", consent_plan_text_version: "plan-v1" })).toBe(true);
    expect(set({ consent_parade: false })).toBe(true);
  });
  test("get shows the roles with their purposes and the version", async () => {
    const { result } = await run(ROLES, { operation: "get", event_id: event }, { ...ownEvent, [`GET ${ROLES_URL}`]: { __etag: '"r1"', body: [{ ...roleIn, event_id: event, consent_parade: true, consent_parade_at: "2026-12-02T10:00:00Z", consent_parade_text_version: "festzug-v1", consent_plan: false }] } });
    expect(result.version).toBe("r1");
    expect(result.roles[0]).toMatchObject({ id: role1, consent_parade: true, consent_plan: false });
  });
  test("set sends If-Match and only the purpose fields the caller named", async () => {
    const { requests } = await run(ROLES, { operation: "set", event_id: event, version: "r1", roles: [roleIn] }, { ...ownEvent, [`PUT ${ROLES_URL}`]: { __etag: '"r2"', body: [{ ...roleIn, event_id: event }] } });
    const put = requests.find((r) => r.method === "PUT");
    expect(put.if_match).toBe('"r1"');
    expect(Object.keys(put.body.roles[0]).some((k) => k.startsWith("consent_parade") || k.startsWith("consent_plan"))).toBe(false);
  });
  test("a festival of another club is refused before the route", async () => {
    const { error, requests } = await refused(ROLES, { operation: "get", event_id: event }, { [`GET /events/${event}`]: { id: event, club_id: "99999999-9999-4999-8999-999999999999" } });
    expect(error.detail).toBe("festival_not_in_club");
    expect(requests.some((r) => r.path === ROLES_URL)).toBe(false);
  });
  test("the confirmation names the purposes and that copies cannot be recalled", async () => {
    const definition = K8_ACTION_DEFINITIONS[ROLES];
    // festival-roles v1 § 2.2: the preview reads the stored roles to name a new person on a known row.
    const { client } = fakeClient({ ...ownEvent, [`GET ${ROLES_URL}`]: { __etag: '"r1"', body: [{ ...roleIn, event_id: event }] } });
    const preview = await buildEventPreview(definition, definition.operations.set!, { club_id: club, operation: "set", event_id: event, version: "r1", roles: [{ ...roleIn, consent_plan: true, consent_plan_at: "2026-12-02T10:00:00Z", consent_plan_text_version: "plan-v1" }] } as never, context, client);
    expect(preview.safe_summary).toContain("heruntergeladen");
    expect(preview.safe_summary).toContain("nicht zurückgeholt");
  });
});

describe("cai.event.31 profile: start_text, end_text, festordnung (public-sections v3 § 2, § 3)", () => {
  const profile = { festival_kind: "founding_anniversary", parade_route: { start_at: "2026-07-05T09:00:00+02:00", start_text: "Eingang Giselaweg", end_text: "Eingang Giselaweg", map_plan_id: plan }, festordnung: { status: "published", scope_text: "Festgelände und Festzelt", rules: [{ kind: "gebot", title: "Rücksicht", text: "Bitte Rücksicht nehmen.", sort_order: 1 }, { kind: "verbot", text: "Kein Glas.", sort_order: 1 }] } };
  const set = (value: Record<string, unknown>) => parse(FEST, { operation: "profile_set", event_id: event, profile: value }).success;
  test("the new fields pass with their limits", () => {
    expect(set(profile)).toBe(true);
    expect(set({ ...profile, festordnung: null })).toBe(true);
    expect(set({ ...profile, parade_route: { ...profile.parade_route, start_text: "x".repeat(121) } })).toBe(false);
    expect(set({ ...profile, parade_route: { ...profile.parade_route, end_text: "x".repeat(121) } })).toBe(false);
    expect(set({ ...profile, festordnung: { ...profile.festordnung, status: "final" } })).toBe(false);
    expect(set({ ...profile, festordnung: { status: "published", rules: [] } })).toBe(false);
    expect(set({ ...profile, festordnung: { ...profile.festordnung, scope_text: "x".repeat(161) } })).toBe(false);
    expect(set({ ...profile, festordnung: { ...profile.festordnung, rules: Array.from({ length: 41 }, () => ({ kind: "gebot", text: "a", sort_order: 1 })) } })).toBe(false);
    expect(set({ ...profile, festordnung: { ...profile.festordnung, rules: [{ kind: "pflicht", text: "a", sort_order: 1 }] } })).toBe(false);
    expect(set({ ...profile, festordnung: { ...profile.festordnung, rules: [{ kind: "gebot", text: "", sort_order: 1 }] } })).toBe(false);
    expect(set({ ...profile, festordnung: { ...profile.festordnung, rules: [{ kind: "gebot", text: "x".repeat(601), sort_order: 1 }] } })).toBe(false);
    expect(set({ ...profile, festordnung: { ...profile.festordnung, rules: [{ kind: "gebot", title: "x".repeat(81), text: "a", sort_order: 1 }] } })).toBe(false);
    expect(set({ ...profile, festordnung: { status: "draft", rules: [] } })).toBe(true);
  });
  test("texts alone without day, time or plan are refused before sending (§ 2.2)", () => {
    expect(set({ festival_kind: "festival", parade_route: { start_text: "Eingang" } })).toBe(false);
    expect(set({ festival_kind: "festival", parade_route: { start_text: "Eingang", assembly_text: "am Platz" } })).toBe(true);
  });
  test("the body leaves only the fields the caller named, and a stored echo without them is not a success", async () => {
    const { client, requests } = fakeClient({ ...ownEvent, [`PUT /events/${event}/festival-profile`]: { __etag: '"p2"', body: { id: group1, event_id: event, festival_kind: "founding_anniversary", parade_route: { start_at: "2026-07-05T09:00:00+02:00", map_plan_id: plan } } } });
    const input = K8_ACTION_SCHEMAS[FEST].input.parse({ club_id: club, operation: "profile_set", event_id: event, profile, version: "p1" }) as Args[2];
    const error = await executeK8Operation(FEST, "profile_set", input, context, client).then(() => null, (e) => e);
    expect(requests.find((r) => r.method === "PUT").body.festordnung.status).toBe("published");
    expect(error?.detail).toBe("field_not_saved");
  });
  test("an echo with the fields is a success", async () => {
    const { result } = await run(FEST, { operation: "profile_set", event_id: event, profile, version: "p1" }, { ...ownEvent, [`PUT /events/${event}/festival-profile`]: { __etag: '"p2"', body: { id: group1, event_id: event, festival_kind: "founding_anniversary", parade_route: { start_at: "2026-07-05T09:00:00+02:00", map_plan_id: plan, start_text: "Eingang Giselaweg", end_text: "Eingang Giselaweg" }, festordnung: { ...profile.festordnung, stand: "2026-12-11" } } } });
    expect(result.profile.festordnung.stand).toBe("2026-12-11");
    expect(result.profile.parade_route.start_text).toBe("Eingang Giselaweg");
  });
  test("a profile without the new fields sends none of them (older writers stay untouched)", async () => {
    const { requests } = await run(FEST, { operation: "profile_set", event_id: event, profile: { festival_kind: "festival" }, version: "p1" }, { ...ownEvent, [`PUT /events/${event}/festival-profile`]: { __etag: '"p2"', body: { id: group1, event_id: event, festival_kind: "festival" } } });
    const body = requests.find((r) => r.method === "PUT").body;
    expect(Object.keys(body)).not.toContain("festordnung");
  });
  test("profile with durchsicht lists the public free texts of profile and parade", async () => {
    const { result } = await run(FEST, { operation: "profile", event_id: event, durchsicht: true }, {
      [`GET /events/${event}/festival-profile`]: { __etag: '"p"', body: { id: group1, event_id: event, festival_kind: "festival", motto: "Gemeinsam feiern", faq: [{ question: "Parken?", answer: "Beim Sportplatz." }], parade_route: { start_text: "Eingang Giselaweg", assembly_text: "Aufstellung am Platz", map_plan_id: null }, festordnung: { status: "published", scope_text: "Festgelände", rules: [{ kind: "verbot", text: "Kein Glas", sort_order: 1 }] }, greetings: [{ author_name: "Ernst", text: "Willkommen", sort_order: 1 }], chronik: [{ jahr: 1946, titel: "Gründung", text: "Der Verein entsteht" }] } },
      [`GET /events/${event}/parade`]: { __etag: '"o"', body: [{ id: group1, position: 1, kind: "own_group", name: "Festdamen", announcer_text: "Ansage Text", flag: true, role_ids: [] }] },
      // festival-roles v1 § 10.5: the review reads the role types too (none here).
      [`GET /events/${event}/festival-role-types`]: { __etag: '"f"', body: [] },
    });
    const review = JSON.stringify(result.durchsicht);
    for (const text of ["Gemeinsam feiern", "Beim Sportplatz", "Eingang Giselaweg", "Aufstellung am Platz", "Kein Glas", "Festgelände", "Willkommen", "Gründung", "Festdamen"]) expect(review).toContain(text);
    // internal notes never go out as public texts
    expect(review).not.toContain("internal_note");
  });
  test("the confirmation names the Festordnung and its range", async () => {
    const definition = K8_ACTION_DEFINITIONS[FEST];
    const { client } = fakeClient(ownEvent);
    const preview = await buildEventPreview(definition, definition.operations.profile_set!, { club_id: club, operation: "profile_set", event_id: event, profile } as never, context, client);
    expect(preview.safe_summary).toContain("Festordnung");
    expect(preview.safe_summary).toContain("keine Privatadressen");
  });
});

describe("cai.event.29 respond: cloth_color (guest-clubs v5 § 1, § 3)", () => {
  const MINE = `/events/${event}/guest-clubs/mine`;
  const RESPOND = `/events/${event}/guest-clubs/${guestClub}/respond`;
  const mine = (extra: Record<string, unknown>) => [{ id: guestClub, invited_club_id: club, version: "v1", privacy_notice: { text_version: "n1" }, consent_text_version: "c1", ...extra }];
  test("the format is checked before sending", () => {
    const ok = (cloth_color: string) => parse(GUEST, { operation: "respond", event_id: event, guest_club_id: guestClub, response: { accept: true, cloth_color } }).success;
    expect(ok("#a1b2c3")).toBe(true);
    expect(ok("")).toBe(true);
    expect(ok("rot")).toBe(false);
    expect(ok("#abc")).toBe(false);
  });
  test("the planner's update knows the colour since guest-clubs v6.1 § 4.3 (only clubs entered by hand; the service decides)", () => {
    expect(parse(GUEST, { operation: "update", event_id: event, guest_club_id: guestClub, changes: { cloth_color: "#a1b2c3" } }).success).toBe(true);
  });
  test("with club_color in the own invitation the colour is sent", async () => {
    const { requests, result } = await run(GUEST, { operation: "respond", event_id: event, guest_club_id: guestClub, response: { accept: true, cloth_color: "#a1b2c3" } }, { [`GET ${MINE}`]: mine({ club_color: "#112233", cloth_color: null }), [`POST ${RESPOND}`]: { id: guestClub, event_id: event, status: "accepted", club_name: "Gast", cloth_color: "#a1b2c3", club_color: "#112233" } });
    expect(requests.find((r) => r.method === "POST").body.cloth_color).toBe("#a1b2c3");
    expect(result.cloth_color).toBe("#a1b2c3");
    expect(result.cloth_notice).toBeUndefined();
  });
  test("without club_color (older service) the colour is not sent, said before; accept goes through", async () => {
    const { requests, result } = await run(GUEST, { operation: "respond", event_id: event, guest_club_id: guestClub, response: { accept: true, cloth_color: "#a1b2c3" } }, { [`GET ${MINE}`]: mine({}), [`POST ${RESPOND}`]: { id: guestClub, event_id: event, status: "accepted", club_name: "Gast" } });
    expect(Object.keys(requests.find((r) => r.method === "POST").body)).not.toContain("cloth_color");
    expect(result.status).toBe("accepted");
    expect(result.cloth_notice).toContain("Tischdeckenfarbe nicht gesendet");
  });
  test("a response without cloth_color reads no extra and sends none", async () => {
    const { requests } = await run(GUEST, { operation: "respond", event_id: event, guest_club_id: guestClub, response: { accept: false } }, { [`GET ${MINE}`]: mine({ club_color: null }), [`POST ${RESPOND}`]: { id: guestClub, event_id: event, status: "declined", club_name: "Gast" } });
    expect(Object.keys(requests.find((r) => r.method === "POST").body)).not.toContain("cloth_color");
  });
  test("the list for planners shows the effective colour", async () => {
    const { result } = await run(GUEST, { operation: "list", event_id: event }, { ...ownEvent, [`GET /events/${event}/guest-clubs`]: [{ id: guestClub, event_id: event, status: "accepted", club_name: "Gast", effective_cloth_color: "#112233" }] });
    expect(result[0].effective_cloth_color).toBe("#112233");
  });
});

describe("public error reasons of the new routes", () => {
  const rc = { request_id: "r", surface: "mcp", provider: "anthropic", subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888", club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as RequestContext;
  const shown = (code: "VALIDATION_FAILED" | "CONFLICT", detail: string) =>
    (publicToolError(rc, "https://mcp.comvenio.app", createConnectorError({ code, message: "x", detail, request_id: "r", retryable: false }), "write", SU).structuredContent as { detail?: string }).detail;
  test("the parts of plan_surroundings_invalid pass as '<form>: <part>'", () => {
    for (const part of ["places", "ways", "legend", "text", "credits", "image", "surfaces", "plan"]) {
      expect(shown("VALIDATION_FAILED", `plan_surroundings_invalid: ${part}`)).toBe(`plan_surroundings_invalid: ${part}`);
    }
    expect(shown("VALIDATION_FAILED", "plan_surroundings_invalid: Max Mustermann")).toBe("plan_surroundings_invalid");
  });
  test("the connector's own reasons pass", () => {
    for (const reason of ["surroundings_version_conflict", "surroundings_unknown_service", "surroundings_origin_unconfirmed"]) {
      expect(shown(reason === "surroundings_version_conflict" ? "CONFLICT" : "VALIDATION_FAILED", reason)).toBe(reason);
    }
  });
  test("the service's own texts map to codes with a sentence", async () => {
    const roles = await refused(PARADE, { operation: "set", event_id: event, version: "v", groups: [{ position: 1, kind: "own_group", name: "A", role_ids: [role1] }] }, {
      ...ownEvent,
      [`GET /events/${event}/parade`]: { __etag: '"o"', body: [] },
      [`PUT /events/${event}/parade`]: upstreamError("VALIDATION_FAILED", "Rolle gehört nicht zu diesem Fest"),
    });
    expect(roles.error.detail).toBe("parade_role_not_in_festival");
    const color = await refused(GUEST, { operation: "respond", event_id: event, guest_club_id: guestClub, response: { accept: true, cloth_color: "#a1b2c3" } }, {
      [`GET /events/${event}/guest-clubs/mine`]: [{ id: guestClub, invited_club_id: club, version: "v1", club_color: null }],
      [`POST /events/${event}/guest-clubs/${guestClub}/respond`]: upstreamError("VALIDATION_FAILED", "Value error, Farbe bitte als #rrggbb"),
    });
    expect(color.error.detail).toBe("cloth_color_invalid");
    const route = await refused(FEST, { operation: "profile_set", event_id: event, profile: { festival_kind: "festival", parade_route: { start_text: "Eingang", assembly_text: "x" } }, version: "p" }, {
      ...ownEvent,
      [`PUT /events/${event}/festival-profile`]: upstreamError("VALIDATION_FAILED", "Value error, Route ohne Tag, Zeit oder Plan"),
    });
    expect(route.error.detail).toBe("parade_route_without_anchor");
  });
});
