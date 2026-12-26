// cai.plan.11 export: which plans of an event have a picture, and the page of the web app that shows it.
import { describe, expect, test } from "bun:test";

import { renderPublicError } from "@comvenio/connector-contracts";

import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { answers, club, draft, event, festival, notFound, otherClub, plan, refusal, run, stage, tent, toilet } from "./fixtures/plan-picture.ts";

const EXPORT = "cai.plan.11.export" as const;

describe("cai.plan.11 export", () => {
  test("is a read without a job", () => {
    const operation = K8_ACTION_DEFINITIONS[EXPORT].operations.export!;
    expect(operation).toMatchObject({ risk_class: "read", required_scopes: ["files.export", "event.read"] });
    expect(operation.backend_routes.every((route) => route.method === "GET")).toBe(true);
  });

  test("names every plan guests can open and says which one they cannot", async () => {
    const { result, requests } = await run(EXPORT, {});
    expect(result).toEqual({
      event_id: event, format: "png", aerial_image: false,
      head: { event_title: "Sommerfest", club: { name: "Musterverein", logo_url: "https://files.example/logo.png" } },
      plans: [{
        id: plan, name: "Festplatz", crs_mode: "geo", frame: { crs: "geo", min_x: 11, min_y: 48, max_x: 12, max_y: 49 },
        page_path: `/club/${club}/event/${event}/gelaendeplan/export?plan=${plan}`,
      }],
      skipped: [{ id: draft, name: "Entwurf", cause: "not_public" }],
    });
    // The planner's own reading, with internal areas and markers, is never asked.
    expect(requests).not.toContain(`GET /events/map-plans/${plan}/map`);
    expect(JSON.stringify(result)).not.toContain("intern");
  });

  test("draws at most 20 plans and names the others", async () => {
    const replies = answers();
    const planId = (index: number) => `33333333-3333-4333-8333-${String(index).padStart(12, "0")}`;
    replies[`GET /events/${event}/map-plans`] = [{ id: draft, name: "Entwurf" }, ...Array.from({ length: 22 }, (_, index) => ({ id: planId(index), name: `Plan ${index}` }))];
    for (let index = 0; index < 20; index += 1) {
      const answer = structuredClone(replies[`GET /public/map-plans/${plan}/map`]) as any;
      answer.plan.id = planId(index);
      replies[`GET /public/map-plans/${planId(index)}/map`] = answer;
    }
    const { result } = await run(EXPORT, {}, replies);
    expect(result.plans).toHaveLength(20);
    expect(result.skipped).toEqual([
      { id: draft, name: "Entwurf", cause: "not_public" },
      { id: planId(20), name: "Plan 20", cause: "over_limit" },
      { id: planId(21), name: "Plan 21", cause: "over_limit" },
    ]);
  });

  test("the hide settings go to the page as in the web app, and out of the frame", async () => {
    const { result } = await run(EXPORT, { plan_id: plan, hide_zone_ids: [stage, tent], hide_marker_ids: [toilet], hide_tables: true, hide_labels: true, format: "both" });
    const query = new URL(result.plans[0].page_path, "https://x.example").searchParams;
    expect(Object.fromEntries(query)).toEqual({ plan, hideZones: `${stage},${tent}`, hideMarkers: toilet, hideTables: "1", hideLabels: "1" });
  });

  test("a plan of the festival belongs to its day, one of another event does not", async () => {
    const ofFestival = answers();
    (ofFestival[`GET /public/map-plans/${plan}/map`] as any).plan.event_id = festival;
    expect((await run(EXPORT, { plan_id: plan }, ofFestival)).result.plans).toHaveLength(1);

    const foreignFestival = { ...ofFestival, [`GET /events/${festival}`]: { id: festival, club_id: otherClub } };
    expect(await refusal(EXPORT, { plan_id: plan }, foreignFestival)).toMatchObject({ code: "VALIDATION_FAILED", detail: "event_not_in_club" });

    const foreign = answers();
    (foreign[`GET /public/map-plans/${plan}/map`] as any).plan.event_id = otherClub;
    expect(await refusal(EXPORT, { plan_id: plan }, foreign)).toMatchObject({ code: "VALIDATION_FAILED", detail: "plan_not_of_event" });
  });

  test("refuses another club's event before it reads any plan", async () => {
    const replies = { [`GET /events/${event}`]: { id: event, club_id: otherClub } };
    expect(await refusal(EXPORT, {}, replies)).toMatchObject({ code: "VALIDATION_FAILED", detail: "event_not_in_club" });
  });

  test("says why there is no picture, in both languages", async () => {
    const hidden = { ...answers(), [`GET /public/map-plans/${plan}/map`]: notFound() };
    expect(await refusal(EXPORT, {}, hidden)).toMatchObject({ code: "CONFLICT", detail: "plan_not_public" });
    expect(await refusal(EXPORT, { plan_id: plan }, hidden)).toMatchObject({ code: "CONFLICT", detail: "plan_not_public" });
    expect(await refusal(EXPORT, {}, { ...answers(), [`GET /events/${event}/map-plans`]: [] })).toMatchObject({ detail: "event_without_plan" });
    for (const lang of ["de", "en"] as const) {
      expect(renderPublicError({ code: "CONFLICT", lang, reason: "plan_not_public" } as never).message).toMatch(lang === "de" ? /für Gäste noch nicht sichtbar/u : /Guests cannot see/u);
    }
  });

  test("the picture goes without name and logo of the club when they cannot be read", async () => {
    const { result } = await run(EXPORT, {}, { ...answers(), [`GET /public/clubs/${club}/profile`]: notFound() });
    expect(result.head).toEqual({ event_title: "Sommerfest", club: { name: null, logo_url: null } });
  });

  test("the aerial image is off unless asked for", () => {
    expect(K8_ACTION_SCHEMAS[EXPORT].input.parse({ club_id: club, event_id: event })).toMatchObject({ aerial_image: false, format: "png" });
  });
});
