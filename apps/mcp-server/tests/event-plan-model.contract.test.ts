// Contract event-lageplan-3d v1 § 2, § 3, § 6 (party comvenio-cli): the action cai.plan.14.model
// reaches the event-service routes of § 2 (show, set, remove) with manage_events; set and remove
// are confirmed public effects; the body keeps the service's limits; the answer keeps the club's
// own texts and leaves out who confirmed the rights; the refusals of § 3 reach the caller as
// "plan_3d_invalid: <part>"; the action is released on DEV only.
import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { UPLOAD_MIME_RELEASED_WITH } from "../src/job-file-tools.ts";
import { detectBinarySignature, extensionMatches } from "../src/files/object-inspection.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const ID = "cai.plan.14.model" as const;
const club = "11111111-1111-4111-8111-111111111111";
const plan = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const area2 = "34343434-3434-4343-8343-343434343434";
const file = "44444444-4444-4444-8444-444444444444";
const image = "55555555-5555-4555-8555-555555555555";
const confirmer = "66666666-6666-4666-8666-666666666666";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const MODEL = `/events/map-plans/${plan}/model`;
const event = "77777777-7777-4777-8777-777777777778";
const otherClub = "99999999-9999-4999-8999-999999999999";
// planOfClub: the plan's event from its aggregate, then the event's club.
const ownPlan = {
  [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan, event_id: event } },
  [`GET /events/${event}`]: { id: event, club_id: club },
  // lageplan-3d v3 § 6.5: set reads the surroundings (none here, so no origin confirmation is asked).
  [`GET /events/map-plans/${plan}/surroundings`]: createConnectorError({ code: "NOT_FOUND", message: "x", detail: "no surroundings", request_id: "r", retryable: false }),
};

const view = { target: [1, 2], distance: 80, azimuth: 30, elevation: 40 };
const model = {
  file_id: file,
  image_alt: "Festplatz von oben mit Zelt und Bühne",
  credits: [{ text: "Modell: Musterverein", url: "https://example.org" }],
  rights_confirmed: true,
  groups: [{ id: "essen", name: "Essen", color: "#aa3300" }],
  points: [{ area_id: area, group: "essen", symbol: "wurst", position: [1, 0, 2], image: [40, 60], view }],
};
const stored = {
  ...model, night_image_file_id: null, note: null, start_night: false, view: null, lights: [],
  groups: [{ id: "essen", name: "Essen", color: "#aa3300", filter: true }],
  points: [{ ...model.points[0], provisional: false }],
  image_file_id: image, size_bytes: 1234, sha256: "a".repeat(64),
  rights_confirmed_by: confirmer, rights_confirmed_at: "2026-12-09T10:00:00+00:00", stale: false,
};

function fakeClient(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[ID].input.safeParse({ club_id: club, ...raw });
async function run(raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[ID].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient({ ...ownPlan, ...answers });
  const result = await executeK8Operation(ID, raw.operation as string, input, context, client);
  expect(K8_ACTION_SCHEMAS[ID].output.safeParse(result).success).toBe(true);
  return { result: result as any, requests };
}

describe("routes, rights and release (§ 2, § 6)", () => {
  const cases: Array<[string, string, string]> = [
    ["show", "GET", "read"],
    ["set", "PUT", "critical_write"],
    ["remove", "DELETE", "critical_write"],
  ];
  for (const [operation, method, risk] of cases) {
    test(`${operation}: ${method} /events/map-plans/{plan_id}/model with manage_events`, () => {
      const definition = K8_ACTION_DEFINITIONS[ID].operations[operation]!;
      expect(definition.risk_class).toBe(risk as never);
      expect(definition.permission_policy.all_of).toEqual(["manage_events"]);
      expect(definition.backend_routes[0]).toMatchObject({ method: "GET", normalized_path_template: "/events/map-plans/{plan_id}/map", purpose: "preflight" });
      expect(definition.backend_routes.at(-1)).toMatchObject({ method, normalized_path_template: "/events/map-plans/{plan_id}/model" });
    });
  }
  test("set and remove change the public page and are confirmed", () => {
    const ops = K8_ACTION_DEFINITIONS[ID].operations;
    for (const name of ["set", "remove"]) {
      expect(ops[name]!.external_effect).toBe("comvenio_public");
      expect(ops[name]!.execution_gate).toBe("event_confirmation");
    }
  });
  test("released on DEV only", () => {
    expect(availableIn(ID, "development")).toBe(true);
    expect(availableIn(ID, "production")).toBe(false);
  });
});

describe("input keeps the limits of § 2", () => {
  test("a full model passes", () => {
    expect(parse({ operation: "set", plan_id: plan, model }).success).toBe(true);
  });
  test("without the rights confirmation the body never leaves the connector", () => {
    expect(parse({ operation: "set", plan_id: plan, model: { ...model, rights_confirmed: false } }).success).toBe(false);
    const { rights_confirmed: _drop, ...rest } = model;
    expect(parse({ operation: "set", plan_id: plan, model: rest }).success).toBe(false);
  });
  // § 2: the service takes the day image from the plan on PUT; show names it as image_file_id.
  // A model copied from show with that field is refused with a sentence that says where the day
  // image comes from, instead of the bare "Unrecognized key".
  test("image_file_id from show is refused with a sentence: the day image comes from the plan", () => {
    const parsed = parse({ operation: "set", plan_id: plan, model: { ...model, image_file_id: image } });
    expect(parsed.success).toBe(false);
    const issues = parsed.success ? [] : parsed.error.issues;
    expect(issues.map((issue) => issue.path.join("."))).toContain("model.image_file_id");
    const text = issues.map((issue) => issue.message).join(" ");
    expect(text).toContain("Tagesbild");
    expect(text).toContain("cai.plan.04.update");
    expect(text).not.toContain("Unrecognized key");
  });

  test("credits, texts, points and groups keep their bounds", () => {
    const bad = [
      { ...model, credits: [] },
      { ...model, credits: [{ text: "x", url: "http://example.org" }] },
      { ...model, image_alt: "x".repeat(161) },
      { ...model, points: Array.from({ length: 41 }, () => model.points[0]) },
      { ...model, points: [model.points[0], { ...model.points[0] }] },
      { ...model, points: [{ ...model.points[0], group: "fehlt" }] },
      { ...model, points: [{ ...model.points[0], symbol: "rakete" }] },
      { ...model, points: [{ ...model.points[0], image: [101, 0] }] },
      { ...model, points: [{ ...model.points[0], view: { ...view, elevation: 91 } }] },
      { ...model, groups: [model.groups[0], { ...model.groups[0] }] },
      { ...model, groups: [{ ...model.groups[0], color: "red" }] },
      { ...model, lights: Array.from({ length: 9 }, () => [0, 0, 0, 1]) },
      { ...model, extra: true },
      // codex round: a public link with credentials, an empty group id, a control character
      { ...model, credits: [{ text: "x", url: "https://user:secret@example.org/" }] },
      { ...model, points: [{ ...model.points[0], group: "" }] },
      { ...model, image_alt: "Festplatz\u0007" },
    ];
    for (const value of bad) expect(parse({ operation: "set", plan_id: plan, model: value }).success, JSON.stringify(value).slice(0, 80)).toBe(false);
    expect(parse({ operation: "set", plan_id: plan, model: { ...model, points: [model.points[0], { ...model.points[0], area_id: area2, group: null }] } }).success).toBe(true);
  });
});

describe("handlers", () => {
  test("set sends the model as the body and answers it without the confirming person", async () => {
    const { result, requests } = await run({ operation: "set", plan_id: plan, model }, { [`PUT ${MODEL}`]: stored });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /events/map-plans/${plan}/map`, `GET /events/${event}`, `GET /events/map-plans/${plan}/surroundings`, `PUT ${MODEL}`]);
    expect(requests[3].body).toMatchObject({ file_id: file, rights_confirmed: true, points: [{ area_id: area }] });
    expect(result.model.image_alt).toBe(model.image_alt);
    expect(result.model.rights_confirmed_at).toBe(stored.rights_confirmed_at);
    expect(JSON.stringify(result)).not.toContain(confirmer);
    expect(result.stale).toBe(false);
  });
  test("show passes a stale model on as stale", async () => {
    const { result } = await run({ operation: "show", plan_id: plan }, { [`GET ${MODEL}`]: { ...stored, stale: true } });
    expect(result.stale).toBe(true);
    expect(result.model.points[0]).toMatchObject({ area_id: area, symbol: "wurst", provisional: false });
  });
  test("remove answers the plan id", async () => {
    const { result, requests } = await run({ operation: "remove", plan_id: plan }, { [`DELETE ${MODEL}`]: null });
    expect(requests.at(-1).method).toBe("DELETE");
    expect(result).toEqual({ deleted: true, id: plan });
  });
});

describe("the plan belongs to the selected club (codex finding 1)", () => {
  for (const operation of ["show", "set", "remove"]) {
    test(`${operation}: a plan of another club's event is refused before the model route`, async () => {
      const input = K8_ACTION_SCHEMAS[ID].input.parse({ club_id: club, operation, plan_id: plan, ...(operation === "set" ? { model } : {}) }) as Args[2];
      const { client, requests } = fakeClient({ ...ownPlan, [`GET /events/${event}`]: { id: event, club_id: otherClub } });
      const error = await executeK8Operation(ID, operation, input, context, client).then(() => null, (e) => e);
      expect(error?.detail).toBe("event_not_in_club");
      expect(requests.some((r) => r.path === MODEL)).toBe(false);
    });
  }
  test("a stored credit link with credentials does not leave the connector", async () => {
    const { result } = await run({ operation: "show", plan_id: plan }, { [`GET ${MODEL}`]: { ...stored, credits: [{ text: "x", url: "https://u:p@example.org/" }] } });
    expect(result.model.credits[0].url).toBeNull();
  });
  test("160 characters of emoji pass input and answer (codex finding 9)", async () => {
    const alt = "😀".repeat(160);
    expect(parse({ operation: "set", plan_id: plan, model: { ...model, image_alt: alt } }).success).toBe(true);
    await run({ operation: "show", plan_id: plan }, { [`GET ${MODEL}`]: { ...stored, image_alt: alt } });
  });
});

describe("confirmation preview", () => {
  const definition = K8_ACTION_DEFINITIONS[ID];
  test("set names the public files, the rights and that only public areas show", async () => {
    const { client } = fakeClient({});
    const preview = await buildEventPreview(definition, definition.operations.set!, { club_id: club, operation: "set", plan_id: plan, model }, context, client);
    expect(preview.safe_summary).toContain("öffentliche Dateien");
    expect(preview.safe_summary).toContain("Rechte an Modell, Bildern und Logos");
    expect(preview.safe_summary).toContain("nur Punkte öffentlicher Bereiche");
    expect(preview.effects).toContainEqual({ type: "plan_model", points: 1, public_files: true });
    // The effect fields survive the published output schema (codex finding 15).
    const shown = K8_ACTION_SCHEMAS[ID].output.parse({
      confirmation_required: true,
      preview: { preview_id: plan, confirmation_token: "t".repeat(40), action_id: ID, operation: "set", subject: "Plan", summary: preview.safe_summary, effects: preview.effects, expires_at: "2026-12-09T12:00:00Z" },
    }) as { preview: { effects: unknown[] } };
    expect(shown.preview.effects).toContainEqual({ type: "plan_model", points: 1, public_files: true });
  });
  test("remove says that the files stay public until changed", async () => {
    const { client } = fakeClient({});
    const preview = await buildEventPreview(definition, definition.operations.remove!, { club_id: club, operation: "remove", plan_id: plan }, context, client);
    expect(preview.safe_summary).toContain("weiter öffentlich");
  });
});

const rc = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
  subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});
async function upstream(status: number, detail: string) {
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, { fetch: async () => new Response(JSON.stringify({ detail }), { status }) });
  try {
    await client.request({ method: "PUT", service: "event", path: MODEL, context: rc(), body: {} });
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}
const shownDetail = (code: "VALIDATION_FAILED" | "CONFLICT", detail: string) =>
  (publicToolError(rc(), "https://mcp.comvenio.app", createConnectorError({ code, message: "x", detail, request_id: "r", retryable: false }), "write", ID).structuredContent as { detail?: string }).detail;

describe("errors of the service (§ 3)", () => {
  test("the parts of plan_3d_invalid pass as '<form>: <part>'", () => {
    for (const part of ["model", "image", "file", "points", "text", "plan"]) {
      expect(shownDetail("VALIDATION_FAILED", `plan_3d_invalid: ${part}`)).toBe(`plan_3d_invalid: ${part}`);
    }
  });
  test("free text behind the form is cut to the form", () => {
    expect(shownDetail("VALIDATION_FAILED", "plan_3d_invalid: Max Mustermann")).toBe("plan_3d_invalid");
  });
  test("413 plan_3d_too_large is a refused input", async () => {
    const error = await upstream(413, "plan_3d_too_large");
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(publicToolError(rc(), "https://mcp.comvenio.app", error, "write", ID).structuredContent).toMatchObject({ detail: "plan_3d_too_large" });
  });
  test("an unmarked CONFLICT file_check_unavailable claims nothing, neither in text nor detail (codex finding 10)", () => {
    const error = createConnectorError({ code: "CONFLICT", message: "x", detail: "file_check_unavailable", request_id: "r", retryable: false });
    const shown = publicToolError(rc(), "https://mcp.comvenio.app", error, "write", ID);
    expect((shown.content[0] as { text: string }).text).not.toContain("Es wurde nichts geschrieben.");
    expect((shown.structuredContent as { detail?: string }).detail).toBeUndefined();
  });
  test("503 file_check_unavailable: nothing was written", async () => {
    const error = await upstream(503, "file_check_unavailable");
    expect(error.code).toBe("CONFLICT");
    expect(error.nothing_written).toBe(true);
    const shown = publicToolError(rc(), "https://mcp.comvenio.app", error, "write", ID);
    expect((shown.content[0] as { text: string }).text).toContain("Es wurde nichts geschrieben.");
    expect(publicReasonSentence("CONFLICT", "file_check_unavailable", "de")).toContain("Es wurde nichts geschrieben.");
  });
});

describe("GLB upload (§ 6)", () => {
  const readerOf = (bytes: Uint8Array) => ({
    size: bytes.byteLength,
    async read(start: number, end: number) { return bytes.slice(start, Math.min(end, bytes.byteLength)); },
  });
  const glb = (length: number, version = 2, declared = length) => {
    const bytes = new Uint8Array(length);
    bytes.set(new TextEncoder().encode("glTF"), 0);
    new DataView(bytes.buffer).setUint32(4, version, true);
    new DataView(bytes.buffer).setUint32(8, declared, true);
    return bytes;
  };
  test("a .glb with the glTF 2.0 header is model/gltf-binary", async () => {
    expect(extensionMatches("lageplan.glb", "model/gltf-binary")).toBe(true);
    expect(extensionMatches("lageplan.gltf", "model/gltf-binary")).toBe(false);
    const bytes = glb(64);
    expect((await detectBinarySignature(bytes, readerOf(bytes)))?.mimes).toEqual(["model/gltf-binary"]);
  });
  test("the GLB upload follows the DEV release of the action (codex finding 2)", () => {
    expect(UPLOAD_MIME_RELEASED_WITH["model/gltf-binary"]).toBe(ID);
    expect(availableIn(UPLOAD_MIME_RELEASED_WITH["model/gltf-binary"]!, "production")).toBe(false);
  });
  test("version 1, a wrong length or a cut header is no GLB", async () => {
    for (const bytes of [glb(64, 1), glb(64, 2, 63), glb(64).slice(0, 8)]) {
      expect((await detectBinarySignature(bytes, readerOf(bytes)))?.mimes ?? []).not.toContain("model/gltf-binary");
    }
  });
});
