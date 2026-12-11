// Contract event-lageplan-3d v3.2 § 6 (party comvenio-cli), DEV only:
// - cai.plan.17.surfaces show: the surfaces of the plan with link, tier, is_sponsored and the marking;
// - set: the whole list with the confirmation word for word and If-Match from show;
// - a changed version and an older service are named, nothing is written.
import { describe, expect, test } from "bun:test";

import { createConnectorError } from "@comvenio/connector-contracts";

import { DEVELOPMENT_RELEASED_ACTION_IDS } from "../src/development-only.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { SURFACES_RIGHTS_SENTENCE, buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const SF = "cai.plan.17.surfaces" as const;
const club = "11111111-1111-4111-8111-111111111111";
const plan = "22222222-2222-4222-8222-222222222222";
const event = "77777777-7777-4777-8777-777777777778";
const day = "77777777-7777-4777-8777-777777777779";
const link1 = "55555555-5555-4555-8555-555555555551";
const link2 = "55555555-5555-4555-8555-555555555552";
const file = "44444444-4444-4444-8444-444444444444";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const SURF = `/events/map-plans/${plan}/surfaces`;
const ownPlan = {
  [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan, event_id: event } },
  [`GET /events/${event}`]: { id: event, club_id: club, parent_event_id: null },
};
const NODES = ["flaeche_dach_1", "flaeche_dach_2", "flaeche_giebel_1", "flaeche_giebel_2"];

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
const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[SF].input.safeParse({ club_id: club, ...raw });
async function run(raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[SF].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(SF, raw.operation as string, input, context, client);
  expect(K8_ACTION_SCHEMAS[SF].output.safeParse(result).success).toBe(true);
  return { result: result as any, requests };
}
async function refused(raw: Record<string, unknown>, answers: Record<string, Answer>) {
  const input = K8_ACTION_SCHEMAS[SF].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const error = await executeK8Operation(SF, raw.operation as string, input, context, client).then(() => null, (e) => e);
  return { error: error as any, requests };
}

describe("cai.plan.17.surfaces (event-lageplan-3d v3.2 § 6)", () => {
  test("is a plan action released on DEV only, show reads with manage_events, set is a critical public write", () => {
    expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(SF)).toBe(true);
    const ops = K8_ACTION_DEFINITIONS[SF].operations;
    expect(Object.keys(ops).sort()).toEqual(["set", "show"]);
    expect(ops.show!.risk_class).toBe("read");
    expect(ops.show!.permission_policy.all_of).toEqual(["manage_events"]);
    expect(ops.set!.risk_class).toBe("critical_write");
    expect(ops.set!.external_effect).toBe("comvenio_public");
    expect(ops.set!.execution_gate).toBe("event_confirmation");
    expect(ops.set!.backend_routes.some((r) => r.method === "PUT" && r.normalized_path_template === "/events/map-plans/{plan_id}/surfaces")).toBe(true);
  });

  test("show names node, link, tier, is_sponsored and the marking of each surface", async () => {
    const { result } = await run({ operation: "show", plan_id: plan }, {
      ...ownPlan,
      [`GET ${SURF}`]: { __etag: '"v1"', body: { nodes: NODES, surfaces: [{ node: NODES[0], sponsor_link_id: link1, file_id: null }, { node: NODES[1], sponsor_link_id: link2, file_id: file }], rights_confirmed_at: "2026-12-11T20:00:00Z" } },
      [`GET /events/${event}/sponsor-links`]: [{ id: link1, event_id: event, advertiser_id: "a1", tier: "gold", is_sponsored: true }],
      [`GET /events/${event}/children`]: [{ id: day }],
      [`GET /events/${day}/sponsor-links`]: [{ id: link2, event_id: day, advertiser_id: "a2", tier: "supporter", is_sponsored: false }],
    });
    expect(result.etag).toBe("v1");
    expect(result.nodes).toEqual(NODES);
    expect(result.surfaces).toEqual([
      { node: NODES[0], sponsor_link_id: link1, file_id: null, tier: "gold", is_sponsored: true, kennzeichnung: "Sponsor (fester Werbehinweis)" },
      { node: NODES[1], sponsor_link_id: link2, file_id: file, tier: "supporter", is_sponsored: false, kennzeichnung: "Text sponsoren.unterstuetzt des Fests (Vorgabe „Supported by“)" },
    ]);
  });

  test("set needs the confirmation and the etag; it sends the list with If-Match", async () => {
    const surfaces = [{ node: NODES[0], sponsor_link_id: link1 }];
    expect(parse({ operation: "set", plan_id: plan, surfaces, expected_etag: "v1" }).success).toBe(false);
    expect(parse({ operation: "set", plan_id: plan, surfaces, rights_confirmed: true }).success).toBe(false);
    expect(parse({ operation: "set", plan_id: plan, surfaces: [{ node: "dach", sponsor_link_id: link1 }], rights_confirmed: true, expected_etag: "v1" }).success).toBe(false);
    const { result, requests } = await run({ operation: "set", plan_id: plan, surfaces, rights_confirmed: true, expected_etag: "v1" }, {
      ...ownPlan,
      [`PUT ${SURF}`]: { __etag: '"v2"', body: { nodes: NODES, surfaces: [{ node: NODES[0], sponsor_link_id: link1, file_id: null }], rights_confirmed_at: "x" } },
    });
    const put = requests.find((r) => r.method === "PUT");
    expect(put.if_match).toBe('"v1"');
    expect(put.body).toEqual({ rights_confirmed: true, surfaces: [{ node: NODES[0], sponsor_link_id: link1, file_id: null }] });
    expect(result.etag).toBe("v2");
  });

  test("a changed version and an older service are named, nothing is written", async () => {
    const raw = { operation: "set", plan_id: plan, surfaces: [], rights_confirmed: true, expected_etag: "v1" };
    const conflict = await refused(raw, { ...ownPlan, [`PUT ${SURF}`]: upstream("CONFLICT", "Die Flächen wurden inzwischen geändert – bitte neu laden") });
    expect(conflict.error.detail).toBe("surfaces_version_conflict");
    const older = await refused({ operation: "show", plan_id: plan }, { ...ownPlan, [`GET ${SURF}`]: upstream("NOT_FOUND", "Not Found") });
    expect(older.error.detail).toBe("surfaces_unknown_service");
    const rc = { request_id: "r", surface: "mcp", provider: "anthropic", subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888", club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin" } as any;
    const invalid = upstream("VALIDATION_FAILED", "plan_surfaces_invalid: sponsor");
    expect((publicToolError(rc, "https://mcp.comvenio.app", invalid, "write", SF).structuredContent as { detail?: string }).detail).toBe("plan_surfaces_invalid: sponsor");
    for (const reason of ["surfaces_version_conflict", "surfaces_unknown_service"]) {
      const named = createConnectorError({ code: reason === "surfaces_version_conflict" ? "CONFLICT" : "VALIDATION_FAILED", message: "x", detail: reason, request_id: "r", retryable: false });
      expect((publicToolError(rc, "https://mcp.comvenio.app", named, "write", SF).structuredContent as { detail?: string }).detail).toBe(reason);
    }
  });

  test("the preview names the public effect and the confirmation word for word", async () => {
    const preview = await buildEventPreview(
      K8_ACTION_DEFINITIONS[SF] as any,
      { operation: "set" } as any,
      { club_id: club, plan_id: plan, surfaces: [{ node: NODES[0], sponsor_link_id: link1 }], rights_confirmed: true, expected_etag: "v1" } as any,
      context as any,
      fakeClient(ownPlan).client as any,
    ).catch((e) => e);
    expect(JSON.stringify(preview)).toContain(SURFACES_RIGHTS_SENTENCE);
  });
});
