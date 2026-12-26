// A site plan as guests read it, and as the planner reads it (with an internal area and marker), for cai.plan.11 to .13.
import { createConnectorError } from "@comvenio/connector-contracts";

import { executeK8Operation } from "../../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
export const club = "11111111-1111-4111-8111-111111111111";
export const otherClub = "99999999-9999-4999-8999-999999999999";
export const event = "22222222-2222-4222-8222-222222222222";
export const festival = "22222222-2222-4222-8222-222222222223";
export const plan = "33333333-3333-4333-8333-333333333333";
export const draft = "33333333-3333-4333-8333-333333333334";
export const tent = "44444444-4444-4444-8444-444444444441";
export const stage = "44444444-4444-4444-8444-444444444442";
export const way = "44444444-4444-4444-8444-444444444443";
export const toilet = "55555555-5555-4555-8555-555555555551";
export const olderArea = "77777777-7777-4777-8777-777777777771";
const internalZone = "44444444-4444-4444-8444-44444444444f";

const box = (x: number, y: number, w: number, h: number) =>
  JSON.stringify({ type: "Polygon", coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]] });
const publicPlan = {
  plan: { id: plan, event_id: event, name: "Festplatz", crs_mode: "geo", real_width_m: null, real_height_m: null },
  zones: [
    { id: tent, name: "Festzelt", shape_type: "polygon", geometry: box(11, 48, 0.5, 0.5), length_m: 40, width_m: 20, label_x: null, label_y: null, event_id: event },
    { id: stage, name: "Bühne\nsüd", shape_type: "polygon", geometry: box(11.5, 48.5, 0.5, 0.5), length_m: null, width_m: null, label_x: 11.6, label_y: 48.9, event_id: event },
    { id: way, name: "Festzug", shape_type: "polyline", geometry: JSON.stringify({ type: "LineString", coordinates: [[11, 48], [12, 49]] }), length_m: null, width_m: null, event_id: event },
  ],
  legacy_areas: [],
  tables: [{ id: "66666666-6666-4666-8666-666666666661", event_id: event, lat: 48.2, lng: 11.2 }, { id: "66666666-6666-4666-8666-666666666662", event_id: otherClub, lat: 10, lng: 10 }],
  markers: [{ id: toilet, marker_type: "toilet", label: "Toiletten", lat: 48.25, lng: 11.75, pos_x: null, pos_y: null }],
};
const plannerPlan = {
  ...publicPlan,
  zones: [...publicPlan.zones, { id: internalZone, name: "Kasse intern", shape_type: "polygon", geometry: box(5, 40, 1, 1), is_public: false, event_id: event }],
};
export const notFound = () => createConnectorError({ code: "NOT_FOUND", message: "x", request_id: "r", retryable: false });

export const answers = (): Record<string, unknown> => ({
  [`GET /events/${event}`]: { id: event, club_id: club, parent_event_id: festival, title: "Sommerfest" },
  [`GET /events/${festival}`]: { id: festival, club_id: club, title: "Festwoche" },
  [`GET /events/${event}/map-plans`]: [{ id: plan, name: "Festplatz" }, { id: draft, name: "Entwurf" }],
  [`GET /events/map-plans/${plan}/map`]: plannerPlan,
  [`GET /public/map-plans/${plan}/map`]: structuredClone(publicPlan),
  [`GET /public/map-plans/${draft}/map`]: notFound(),
  [`GET /public/clubs/${club}/profile`]: { name: "Musterverein", logo_url: "https://files.example/logo.png" },
});

/** The answers with an older public area on the plan, the kind drawn before plans had zones. */
export const withOlderArea = (geometry = box(12, 49, 0.5, 0.5)): Record<string, unknown> => {
  const replies = answers();
  (replies[`GET /public/map-plans/${plan}/map`] as any).legacy_areas = [{ id: olderArea, name: "Weinlaube", color: null, geometry }];
  return replies;
};

export async function run(id: "cai.plan.11.export" | "cai.plan.12.illustrate" | "cai.plan.13.compose", raw: Record<string, unknown>, replies = answers()) {
  const input = K8_ACTION_SCHEMAS[id].input.parse({ club_id: club, event_id: event, ...raw }) as Args[2];
  const requests: string[] = [];
  const client = {
    request: async (request: { method: string; path: string }) => {
      const key = `${request.method} ${request.path}`;
      requests.push(key);
      const answer = replies[key];
      if (answer === undefined) throw new Error(`unexpected ${key}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Args[4];
  const context = { club_id: club, subject_id: otherClub, request_id: "synthetic" } as Args[3];
  const result = await executeK8Operation(id, id.split(".").at(-1)!, input, context, client);
  const checked = K8_ACTION_SCHEMAS[id].output.safeParse(result);
  if (!checked.success) throw checked.error;
  return { result: result as any, requests };
}
export const refusal = async (...call: Parameters<typeof run>): Promise<{ code: string; detail: string }> => {
  try {
    await run(...call);
  } catch (error) {
    return error as { code: string; detail: string };
  }
  throw new Error("expected a refusal");
};
