import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";

import { labelled, place, zoneAnchor } from "./plan-labels.ts";
import { ids, number, onePlan, pagePath, planHead, position, text, visiblePlan, type JsonObject, type VisiblePlan } from "./plan-picture.ts";

// The kit for an AI picture of the site plan (cai.plan.12 illustrate): template page, plan data and the order for the
// image model of the user. Comvenio makes no picture here and calls no AI service, so the club has no AI costs.

const NO_PICTURE_NOTICE = "Comvenio malt hier kein Bild, und deinem Verein entstehen keine KI-Kosten. Das Bild erzeugst du mit deinem eigenen Bildmodell aus dem Auftragstext und der Vorlage; danach setzt cai.plan.13.compose die echten Beschriftungen darauf.";
const DEFAULT_STYLE = "freundliche 3D-Illustration, sommerliches Vereinsfest";

/** The hide settings to repeat in the next step, so picture, prompt and labels show the same parts. */
const hideSettings = (input: JsonObject): JsonObject => ({
  ...(ids(input.hide_zone_ids).size > 0 ? { hide_zone_ids: [...ids(input.hide_zone_ids)] } : {}),
  ...(ids(input.hide_marker_ids).size > 0 ? { hide_marker_ids: [...ids(input.hide_marker_ids)] } : {}),
  ...(input.hide_tables === true ? { hide_tables: true } : {}),
});

const metres = (zone: JsonObject): string => {
  const length = number(zone.length_m);
  const width = number(zone.width_m);
  return length !== null && width !== null ? ` (${length} × ${width} m)` : "";
};

/** The order for the image model. The names come from the plan; the picture itself stays without any text. */
export function illustrationPrompt(visible: VisiblePlan, style: string | null): string {
  const { frame, geo } = visible;
  // The template carries no names, so the order says where each part lies.
  const where = (anchor: [number, number] | null): string => {
    if (!frame || !anchor) return "";
    const { x, y } = place(frame, anchor);
    return `, Mitte bei ${Math.round(x * 100)} % von links und ${Math.round(y * 100)} % von oben`;
  };
  return [
    `Male den Lageplan „${text(visible.plan.name) ?? "Lageplan"}“ als Bild. Die beigelegte Vorlage zeigt, was wo liegt.`,
    "",
    "Vorgaben:",
    "- Blick von oben, leicht schräg. Norden bleibt oben, nichts drehen und nichts spiegeln.",
    "- Lage und Größenverhältnisse genau wie in der Vorlage; derselbe Ausschnitt bis zum Rand, dasselbe Seitenverhältnis.",
    "- Kein Text, keine Schrift, keine Zahlen und keine Logos im Bild. Die Beschriftung kommt später darauf.",
    "- Die farbigen Flächen, Linien und Symbole der Vorlage nicht mitmalen; zeige stattdessen, was sie meinen (ein Zelt als Zelt, eine Bühne als Bühne).",
    "- Mindestens 1600 Pixel breit, wenn das Seitenverhältnis es zulässt.",
    `- Stil: ${style ?? DEFAULT_STYLE}`,
    "",
    "Diese Teile gehören ins Bild:",
    ...visible.zones.map((zone) => zone.shape_type === "polyline"
      ? `- Weg: ${text(zone.name) ?? "Weg"}`
      : `- Bereich: ${text(zone.name) ?? "ohne Namen"}${metres(zone)}${where(zoneAnchor(zone, geo))}`),
    ...visible.markers.map((marker) => `- Punkt: ${text(marker.label) ?? text(marker.marker_type) ?? "Punkt"}${where(position(marker, geo))}`),
    ...(visible.tables.length > 0 ? [`- Tische: ${visible.tables.length}`] : []),
  ].join("\n");
}

/** cai.plan.12 illustrate: template page, plan data and the prompt for the user's own image model. No picture is made. */
export async function planIllustrate(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const { answer } = await onePlan(input, client, context);
  const { visible, labels, frame } = labelled(answer, input, context);
  return {
    event_id: input.event_id!,
    plan: { ...planHead(visible.plan), real_width_m: number(visible.plan.real_width_m), real_height_m: number(visible.plan.real_height_m) },
    zones: visible.zones.map((zone) => ({
      id: zone.id ?? null, name: text(zone.name), shape_type: zone.shape_type === "polyline" ? "polyline" : "polygon",
      length_m: number(zone.length_m), width_m: number(zone.width_m),
    })),
    markers: visible.markers.map((marker) => ({ id: marker.id ?? null, label: text(marker.label), marker_type: text(marker.marker_type) })),
    table_count: visible.tables.length,
    frame, labels,
    prompt: illustrationPrompt(visible, text(input.style)),
    // The template without labels: a text on it would end up in the AI picture.
    page_path: pagePath({ ...input, hide_labels: true }, String(visible.plan.id)),
    aerial_image: input.aerial_image === true,
    next_step: { action_id: "cai.plan.13.compose", input: { event_id: input.event_id!, plan_id: input.plan_id!, ...hideSettings(input) } },
    notice: NO_PICTURE_NOTICE,
  };
}
