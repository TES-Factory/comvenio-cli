// cai.plan.12 illustrate: the kit for an AI picture of the site plan. Comvenio makes no picture and calls no AI service.
import { describe, expect, test } from "bun:test";

import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { club, event, plan, olderArea, run, stage, tent, toilet, withOlderArea } from "./fixtures/plan-picture.ts";

const ILLUSTRATE = "cai.plan.12.illustrate" as const;

describe("cai.plan.12 illustrate", () => {
  test("reads only and asks no AI service", () => {
    const operation = K8_ACTION_DEFINITIONS[ILLUSTRATE].operations.illustrate!;
    expect(operation).toMatchObject({ risk_class: "read", required_scopes: ["files.export", "event.read"] });
    expect(operation.backend_routes.map((route) => [route.method, route.service])).toEqual([["GET", "event"], ["GET", "event"]]);
  });

  test("gives order, plan data and the page of the template without labels", async () => {
    const { result } = await run(ILLUSTRATE, { plan_id: plan, style: "Wasserfarben,\nherbstlich" });
    expect(result.prompt).toContain("- Stil: Wasserfarben, herbstlich\n");
    expect(result.prompt).toContain("Kein Text, keine Schrift");
    expect(result.prompt).toContain("- Bereich: Festzelt (40 × 20 m), Mitte bei 25 % von links und 75 % von oben");
    expect(result.prompt).toContain("- Weg: Festzug");
    expect(result.prompt).toContain("- Punkt: Toiletten, Mitte bei 75 % von links und 75 % von oben");
    expect(result.prompt).toContain("- Tische: 1");
    expect(new URL(result.page_path, "https://x.example").searchParams.get("hideLabels")).toBe("1");
    expect(result.notice).toMatch(/malt hier kein Bild.*keine KI-Kosten/u);
    expect(result.labels.map((label: any) => label.text)).toEqual(["Festzelt", "Bühne süd", "Toiletten"]);
  });

  test("an older area stands in order and plan data, unless it is hidden", async () => {
    const { result } = await run(ILLUSTRATE, { plan_id: plan }, withOlderArea());
    expect(result.prompt).toContain("- Bereich: Weinlaube, Mitte bei 83 % von links und 17 % von oben");
    expect(result.zones).toContainEqual({ id: olderArea, name: "Weinlaube", shape_type: "polygon", length_m: null, width_m: null });
    const hidden = (await run(ILLUSTRATE, { plan_id: plan, hide_zone_ids: [olderArea] }, withOlderArea())).result;
    expect(JSON.stringify(hidden)).not.toContain("Weinlaube");
    expect(hidden.frame).toEqual({ crs: "geo", min_x: 11, min_y: 48, max_x: 12, max_y: 49 });
  });

  test("internal areas and markers are in neither order, plan data nor template", async () => {
    const { result, requests } = await run(ILLUSTRATE, { plan_id: plan });
    expect(JSON.stringify(result)).not.toContain("intern");
    expect(requests).toEqual([`GET /events/${event}`, `GET /public/map-plans/${plan}/map`]);
  });

  test("the next step repeats what is hidden and is a valid input of compose", async () => {
    const { result } = await run(ILLUSTRATE, { plan_id: plan, hide_zone_ids: [stage], hide_marker_ids: [toilet], hide_tables: true });
    expect(result.next_step).toEqual({
      action_id: "cai.plan.13.compose",
      input: { event_id: event, plan_id: plan, hide_zone_ids: [stage], hide_marker_ids: [toilet], hide_tables: true },
    });
    expect(K8_ACTION_SCHEMAS["cai.plan.13.compose"].input.safeParse({ club_id: club, ...result.next_step.input }).success).toBe(true);
    // Each of these stands in the order as long as it is not hidden.
    const shown = (await run(ILLUSTRATE, { plan_id: plan })).result.prompt;
    for (const line of ["- Bereich: Bühne süd", "- Punkt: Toiletten", "- Tische:"]) {
      expect(shown).toContain(line);
      expect(result.prompt).not.toContain(line);
    }
    expect(result.prompt).toContain("- Bereich: Festzelt");
    expect(result.markers).toEqual([]);
    expect(result.labels.map((label: any) => label.text)).toEqual(["Festzelt"]);
    expect(result.zones.map((zone: any) => zone.id)).not.toContain(stage);
    expect(result.zones.map((zone: any) => zone.id)).toContain(tent);
    expect(result.table_count).toBe(0);
  });
});
