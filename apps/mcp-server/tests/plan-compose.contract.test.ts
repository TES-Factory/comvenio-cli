// cai.plan.13 compose: the names of the site plan with their place, for a picture on the user's computer.
import { describe, expect, test } from "bun:test";

import { renderPublicError } from "@comvenio/connector-contracts";

import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { answers, club, event, plan, olderArea, refusal, run, stage, tent, toilet, way, withOlderArea } from "./fixtures/plan-picture.ts";

const COMPOSE = "cai.plan.13.compose" as const;

describe("cai.plan.13 compose", () => {
  test("is a read: the picture never reaches Comvenio", () => {
    expect(K8_ACTION_DEFINITIONS[COMPOSE].operations.compose).toMatchObject({ risk_class: "read", required_scopes: ["files.export", "event.read"] });
    expect(() => K8_ACTION_SCHEMAS[COMPOSE].input.parse({ club_id: club, event_id: event, plan_id: plan, illustration_file_id: plan })).toThrow();
  });

  test("gives each name its place from the top left; a way has no label, an internal area is not there", async () => {
    const { result, requests } = await run(COMPOSE, { plan_id: plan });
    expect(result).toEqual({
      event_id: event, plan: { id: plan, name: "Festplatz", crs_mode: "geo" }, draw_lines: true, format: "png",
      labels: [
        // Middle of the corners.
        { text: "Festzelt", kind: "zone", x: 0.25, y: 0.75 },
        // Its own label place; the line break of the name is gone.
        { text: "Bühne süd", kind: "zone", x: 0.6, y: 0.1 },
        { text: "Toiletten", kind: "marker", x: 0.75, y: 0.75 },
      ],
    });
    expect(requests).not.toContain(`GET /events/map-plans/${plan}/map`);
  });

  test("a floor plan counts in pixels from its lower left corner", async () => {
    const replies = answers();
    const answer = replies[`GET /public/map-plans/${plan}/map`] as any;
    Object.assign(answer.plan, { crs_mode: "image", image_width: 1000, image_height: 500 });
    answer.zones = [];
    answer.markers = [{ id: toilet, marker_type: "toilet", label: "Tür", lat: null, lng: null, pos_x: 100, pos_y: 400 }];
    expect((await run(COMPOSE, { plan_id: plan }, replies)).result.labels).toEqual([{ text: "Tür", kind: "marker", x: 0.1, y: 0.2 }]);
  });

  test("a label at the edge stays inside; broken geometry is left out", async () => {
    const replies = answers();
    const answer = replies[`GET /public/map-plans/${plan}/map`] as any;
    answer.zones[1].label_x = 12;
    answer.zones[1].label_y = 49;
    answer.zones[0].geometry = "{";
    const { labels } = (await run(COMPOSE, { plan_id: plan }, replies)).result;
    expect(labels.map((label: any) => [label.text, label.x, label.y])).toEqual([["Bühne süd", 0.97, 0.03], ["Toiletten", 0.75, 0.75]]);
  });

  test("an older area is labelled like a zone, once, and can be hidden", async () => {
    const names = async (input: Record<string, unknown>, replies: Record<string, unknown>) =>
      (await run(COMPOSE, { plan_id: plan, ...input }, replies)).result.labels.map((label: any) => label.text);
    const { labels } = (await run(COMPOSE, { plan_id: plan }, withOlderArea())).result;
    expect(labels).toContainEqual({ text: "Weinlaube", kind: "zone", x: 0.8333, y: 0.1667 });
    expect(await names({ hide_zone_ids: [olderArea] }, withOlderArea())).toEqual(["Festzelt", "Bühne süd", "Toiletten"]);
    // A zone that stands for the area already carries its name.
    for (const link of [{ area_id: olderArea }, { linked_areas: [{ id: olderArea, name: "Weinlaube" }] }]) {
      const replies = withOlderArea();
      Object.assign((replies[`GET /public/map-plans/${plan}/map`] as any).zones[0], link);
      expect(await names({}, replies)).toEqual(["Festzelt", "Bühne süd", "Toiletten"]);
    }
  });

  test("on a floor plan an older area counts only with an outline in its pixels", async () => {
    const floor = (geometry?: string) => {
      const replies = withOlderArea(geometry);
      const answer = replies[`GET /public/map-plans/${plan}/map`] as any;
      Object.assign(answer.plan, { crs_mode: "image", image_width: 1000, image_height: 500 });
      Object.assign(answer, { zones: [], markers: [{ id: toilet, marker_type: "toilet", label: "Tür", lat: null, lng: null, pos_x: 100, pos_y: 400 }] });
      return replies;
    };
    // Longitude and latitude of the map: less than a pixel on the floor plan.
    expect((await run(COMPOSE, { plan_id: plan }, floor())).result.labels.map((label: any) => label.text)).toEqual(["Tür"]);
    const pixels = JSON.stringify({ type: "Polygon", coordinates: [[[400, 200], [600, 200], [600, 300], [400, 300], [400, 200]]] });
    expect((await run(COMPOSE, { plan_id: plan }, floor(pixels))).result.labels).toContainEqual({ text: "Weinlaube", kind: "zone", x: 0.5, y: 0.5 });
  });

  test("a map plan with a single place says that it has no extent, not that nothing is labelled", async () => {
    const replies = answers();
    Object.assign(replies[`GET /public/map-plans/${plan}/map`] as any, { zones: [], tables: [] });
    expect(await refusal(COMPOSE, { plan_id: plan }, replies)).toMatchObject({ code: "CONFLICT", detail: "plan_without_extent" });
    expect(await refusal(COMPOSE, { plan_id: plan, hide_marker_ids: [toilet] }, replies)).toMatchObject({ detail: "plan_without_labels" });
    for (const lang of ["de", "en"] as const) {
      expect(renderPublicError({ code: "CONFLICT", lang, reason: "plan_without_extent" } as never).message).toMatch(lang === "de" ? /keine Ausdehnung/u : /no extent/u);
    }
  });

  test("hidden parts have no label; without any label it says so", async () => {
    const { labels } = (await run(COMPOSE, { plan_id: plan, hide_zone_ids: [tent] })).result;
    expect(labels.map((label: any) => label.text)).toEqual(["Bühne süd", "Toiletten"]);
    expect(await refusal(COMPOSE, { plan_id: plan, hide_zone_ids: [tent, stage, way], hide_marker_ids: [toilet] })).toMatchObject({ code: "CONFLICT", detail: "plan_without_labels" });
  });
});
