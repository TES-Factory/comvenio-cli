// One point of the 3D model of a plan (contract event-lageplan-3d v6.1 § 3, cai.plan.14.model point_set): the reasons of
// the route and what the person confirms. The write goes under the version the caller read (If-Match), so the preview
// speaks about exactly the model that is changed; a newer one is refused, never retried (LP61-A2).
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import { GUARDED_NOT_FOUND, unknownFunction } from "./older-service.ts";

type JsonObject = { [key: string]: JsonValue };

const asObject = (value: JsonValue | undefined): JsonObject =>
  value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};
const rows = (value: JsonValue | undefined): JsonObject[] => (Array.isArray(value) ? value.map(asObject) : []);
const sameId = (left: JsonValue | undefined, right: JsonValue | undefined): boolean =>
  typeof left === "string" && typeof right === "string" && left.toLowerCase() === right.toLowerCase();
const bare = (tag: string): string => tag.trim().replace(/^W\//u, "").replace(/^"(.*)"$/u, "$1");
const numbers = (value: JsonValue | undefined): number[] | null =>
  Array.isArray(value) && value.every((entry) => typeof entry === "number") ? value as number[] : null;

/**
 * § 3.4: the refusals of the write as the reviewed reasons; plan_point_invalid: <part> passes as it is. The service
 * checks the version before the point, and the preview found the point in exactly this version: a 404 then means that the
 * model is gone.
 */
export function planPointReason(detail: string, code: string): string | undefined {
  if (code === "CONFLICT" && /^Das Modell wurde inzwischen geändert/u.test(detail)) return "plan_model_version_conflict";
  if (code === "NOT_FOUND" && detail === GUARDED_NOT_FOUND) return "plan_model_missing";
  return undefined;
}

/** The body of § 3.1: only the fields the caller named. */
export const planPointBody = (input: JsonObject): JsonObject =>
  Object.fromEntries(["position", "image", "group"].flatMap((name) => (input[name] === undefined ? [] : [[name, input[name]!]])));

/** The answer is the whole model; the point in it must show what was sent (nothing else is a saved change). */
export function planPointSaved(result: JsonValue, input: JsonValue): boolean {
  const sent = asObject(input);
  const point = rows(asObject(asObject(result).model).points).find((row) => sameId(row.area_id, sent.area_id));
  return point !== undefined && ["position", "image", "group"].every((name) =>
    sent[name] === undefined || JSON.stringify(point[name] ?? null) === JSON.stringify(sent[name]));
}

/**
 * What changes, read before the confirmation: the model for planners, and with a group named also the public one. A
 * group shows publicly (name and colour) only while a public point stands in it, so a point can make it public: that
 * is said before anything is confirmed (LP61-A4, E11). What the service would refuse is refused here already.
 */
export async function planPointPreview(
  input: JsonObject, client: ComvenioApiClient, context: RequestContext,
): Promise<{ effects: JsonValue[]; safe_summary: string }> {
  const refuse = (code: "CONFLICT" | "NOT_FOUND" | "VALIDATION_FAILED", detail: string, message: string) =>
    createConnectorError({ code, message, request_id: context.request_id, retryable: false, detail });
  const planPath = encodeURIComponent(String(input.plan_id));
  let model: JsonObject;
  try {
    model = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/map-plans/${planPath}/model`, context }));
  } catch (error) {
    if (isConnectorError(error) && error.code === "NOT_FOUND" && error.detail === "no model") {
      throw refuse("NOT_FOUND", "plan_model_missing", "Dieser Plan hat kein 3D-Modell.");
    }
    throw error;
  }
  // A service before v6.1 names no version and has no route for one point.
  if (typeof model.etag !== "string") throw unknownFunction(context);
  if (bare(model.etag) !== bare(String(input.expected_etag))) {
    throw refuse("CONFLICT", "plan_model_version_conflict", "Das Modell wurde inzwischen geändert.");
  }
  const point = rows(model.points).find((row) => sameId(row.area_id, input.area_id));
  if (!point) throw refuse("NOT_FOUND", "plan_point_not_found", "Zu diesem Bereich gibt es im Modell keinen Punkt.");
  if (model.stale === true) throw refuse("VALIDATION_FAILED", "plan_point_invalid: model", "Das Modell passt nicht mehr zum Plan.");
  if (input.position !== undefined && input.image === undefined && Array.isArray(point.image)) {
    throw refuse("VALIDATION_FAILED", "plan_point_invalid: image", "Der Punkt hat eine Lage im Ersatzbild.");
  }
  const group = typeof input.group === "string" ? rows(model.groups).find((row) => row.id === input.group) : undefined;
  if (typeof input.group === "string" && !group) throw refuse("VALIDATION_FAILED", "plan_point_invalid: group", "Diese Gruppe gibt es im Modell nicht.");

  const sentences: string[] = [];
  const effect: JsonObject = { type: "plan_model_point" };
  if (input.position !== undefined) {
    Object.assign(effect, { position_before: numbers(point.position), position_after: numbers(input.position) });
    sentences.push("Der Punkt bekommt eine neue Lage im 3D-Plan.");
  }
  if (input.image !== undefined) {
    Object.assign(effect, { image_before: numbers(point.image), image_after: numbers(input.image) });
    sentences.push(input.image === null ? "Seine Lage im Ersatzbild entfällt." : "Seine Lage im Ersatzbild wird gesetzt.");
  }
  if (input.group !== undefined) {
    Object.assign(effect, { group_before: typeof point.group === "string" ? point.group : null, group_after: input.group });
    if (!group) {
      sentences.push("Der Punkt gehört danach zu keiner Gruppe.");
    } else {
      const name = typeof group.name === "string" ? group.name : String(group.id);
      sentences.push(`Der Punkt gehört danach zur Gruppe „${name}“.`);
      const page = await publicModel(planPath, client, context);
      const shown = page !== null && rows(page.points).some((row) => sameId(row.area_id, input.area_id));
      if (!(page !== null && rows(page.groups).some((row) => row.id === input.group))) {
        sentences.push(shown
          ? `Die Gruppe „${name}“ wird damit auf der Festseite öffentlich sichtbar (Name und Farbe).`
          : `Die Gruppe „${name}“ wird mit Name und Farbe öffentlich sichtbar, sobald der Punkt öffentlich erscheint.`);
      }
    }
  }
  sentences.push("Alle anderen Punkte und das Modell selbst bleiben, wie sie sind. Öffentlich erscheint ein Punkt nur, wenn sein Bereich öffentlich ist.");
  return { effects: [effect], safe_summary: sentences.join(" ") };
}

/** The model as the page reads it; null while the page shows none (404). Any other failure stops: nothing is claimed. */
async function publicModel(planPath: string, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject | null> {
  try {
    return asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/public/map-plans/${planPath}/model`, context }));
  } catch (error) {
    if (isConnectorError(error) && error.code === "NOT_FOUND") return null;
    throw error;
  }
}
