import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";

import { number, onePlan, planHead, points, position, refusal, text, visiblePlan, type JsonObject, type PlanFrame, type VisiblePlan } from "./plan-picture.ts";

// The names on the site plan with their place in the picture (cai.plan.13 compose, cai.plan.12 illustrate).

export type PlanLabel = { text: string; kind: "zone" | "marker"; x: number; y: number };

/** A place in the frame, 0..1 from the top left; at the very edge a label would be cut off. */
export function place(frame: PlanFrame, [x, y]: [number, number]): { x: number; y: number } {
  const inside = (value: number) => Math.round(Math.min(0.97, Math.max(0.03, value)) * 10_000) / 10_000;
  return {
    x: inside((x - frame.min_x) / (frame.max_x - frame.min_x)),
    y: inside(1 - (y - frame.min_y) / (frame.max_y - frame.min_y)),
  };
}

/** Where the web app writes the name of a zone: its own label place, else the middle of its corners. A way has none. */
export function zoneAnchor(zone: JsonObject, geo: boolean): [number, number] | null {
  if (zone.shape_type === "polyline") return null;
  const x = number(zone.label_x);
  const y = number(zone.label_y);
  if (x !== null && y !== null) return geo && (Math.abs(x) > 180 || Math.abs(y) > 90) ? null : [x, y];
  const ring = points(zone.geometry, geo, true);
  // The last point repeats the first one.
  const corners = ring.length > 1 ? ring.slice(0, -1) : ring;
  if (corners.length === 0) return null;
  return [corners.reduce((sum, point) => sum + point[0], 0) / corners.length, corners.reduce((sum, point) => sum + point[1], 0) / corners.length];
}

/** The names of the zones and markers with their place in the frame. */
export function planLabels(visible: VisiblePlan): PlanLabel[] {
  const { frame, geo } = visible;
  if (!frame) return [];
  const label = (kind: PlanLabel["kind"], name: string | null, anchor: [number, number] | null): PlanLabel[] =>
    name && anchor ? [{ text: name, kind, ...place(frame, anchor) }] : [];
  return [
    ...visible.zones.flatMap((zone) => label("zone", text(zone.name), zoneAnchor(zone, geo))),
    ...visible.markers.flatMap((marker) => label("marker", text(marker.label), position(marker, geo))),
  ].slice(0, 1_000);
}

/** Where nothing has a place yet: only to tell a plan without names from a plan without extent. */
const ANY_FRAME: PlanFrame = { crs: "geo", min_x: 0, min_y: 0, max_x: 1, max_y: 1 };

export function labelled(answer: JsonObject, input: JsonObject, context: RequestContext): { visible: VisiblePlan; labels: PlanLabel[]; frame: PlanFrame } {
  const visible = visiblePlan(answer, input);
  const labels = planLabels({ ...visible, frame: visible.frame ?? ANY_FRAME });
  if (labels.length === 0) throw refusal(context, "CONFLICT", "plan_without_labels", "Auf dem Lageplan ist nichts beschriftet.");
  if (!visible.frame) throw refusal(context, "CONFLICT", "plan_without_extent", "Der Lageplan hat keine Ausdehnung.");
  return { visible, labels, frame: visible.frame };
}

/** cai.plan.13 compose: the labels with their places; the CLI puts them on the picture on the user's computer. */
export async function planCompose(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const { answer } = await onePlan(input, client, context);
  const { visible, labels } = labelled(answer, input, context);
  return { event_id: input.event_id!, plan: planHead(visible.plan), labels, draw_lines: input.draw_lines === true, format: input.format! };
}
