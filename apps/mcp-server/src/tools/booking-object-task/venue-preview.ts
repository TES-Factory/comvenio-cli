import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type ConnectorErrorCode, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import { amount, list, shown, time } from "../meeting-tournament/clubs-preview.ts";
import { blocks, layouts, REASONS, SPORTS } from "./venues.ts";

// What a person confirms before a write of cai.object.10 and 11 (contract objekt-anlage v1 § 7): the plan or the object
// by its name, what changes, what stays. A booking is never named, only that it stays.

type Row = { [key: string]: JsonValue };
const row = (value?: JsonValue): Row => value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
const rows = (value?: JsonValue): Row[] => Array.isArray(value) ? value.map((item) => row(item)) : [];
const same = (a: JsonValue | undefined, b: JsonValue | undefined) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();
const areas = (n: number) => amount(n, "Spielfläche", "Spielflächen");
const marks = (n: number) => amount(n, "Orientierungspunkt", "Orientierungspunkte");
const named = (items: Row[], room = 200) => list(items.map((item) => shown(item.name, "ohne lesbaren Namen", 24)), room, "items");
const planName = (value: JsonValue | undefined) => `„${shown(value, "ohne lesbaren Namen", 36)}“`;
const sportName = (value: JsonValue | undefined) => SPORTS[value as keyof typeof SPORTS] ?? "andere Sportart";
const location = (plan: Row) => plan.room_id ? "einem Raum zugeordnet" : plan.building_id ? "einem Gebäude zugeordnet" : "";
const FINAL = "Das lässt sich nicht rückgängig machen.";

export interface VenuePreview { subject: string; summary: string; recoverable: boolean }
export const isVenueWrite = (action: string) => action === layouts || action === blocks;

export async function venuePreview(action: string, operation: string, input: Row, context: RequestContext, client: ComvenioApiClient): Promise<VenuePreview> {
  const refuse = (code: ConnectorErrorCode, detail: string): never => {
    throw createConnectorError({ code, message: "Die Aktion passt nicht zum aktuellen Stand.", request_id: context.request_id, retryable: false, detail });
  };
  const get = (path: string) => client.request<JsonValue>({ method: "GET", service: "object", path, context });
  /** The thing itself; one of another club reads like one that does not exist. */
  const own = async (path: string, missing: string): Promise<Row> => {
    let found: Row;
    try {
      found = row(await get(path));
    } catch (error) {
      if (isConnectorError(error) && error.code === "NOT_FOUND") return refuse("NOT_FOUND", missing);
      throw error;
    }
    return same(found.club_id, context.club_id) ? found : refuse("NOT_FOUND", missing);
  };
  return action === layouts ? await planPreview() : await blockPreview();

  async function planPreview(): Promise<VenuePreview> {
    const split = (plan: Row) => {
      const items = rows(plan.items);
      return { items, places: items.filter((item) => item.kind === "place"), points: items.filter((item) => item.kind !== "place") };
    };
    const next = split(input);
    if (operation === "create") {
      const linked = next.places.filter((item) => item.object_id).length;
      return { subject: `Anlagenplan ${planName(input.name)}`, recoverable: true, summary: [
        `Anlagenplan ${planName(input.name)} (${sportName(input.sport)}) anlegen${location(input) ? `, ${location(input)},` : ""} mit ${areas(next.places.length)}: ${named(next.places, 400)}${next.points.length ? `; dazu ${marks(next.points.length)}` : ""}.`,
        linked ? `${areas(linked)} ${linked === 1 ? "ist mit einem Buchungsobjekt" : "sind mit Buchungsobjekten"} verbunden.` : "",
        "Alle Mitglieder des Vereins können den Plan sehen.",
      ].filter(Boolean).join(" ") };
    }
    const saved = await own(`/object-layouts/${input.layout_id}`, "LAYOUT_NOT_FOUND");
    if (saved.version !== input.version) refuse("CONFLICT", `LAYOUT_VERSION_CONFLICT (current_version: ${saved.version})`);
    const before = split(saved), subject = `Anlagenplan ${planName(saved.name)}`;
    if (operation === "delete") {
      return { subject, recoverable: false, summary: `${subject} mit ${areas(before.places.length)} löschen. Buchungsobjekte, Buchungen und Sperren bleiben. Turniere behalten die Spielflächen, die sie schon übernommen haben. ${FINAL}` };
    }
    // An element keeps its id over the years: what has a new one is new, what lost its own is gone.
    const old = new Map(before.items.map((item) => [item.id, item])), now = new Map(next.items.map((item) => [item.id, item]));
    const added = (items: Row[]) => items.filter((item) => old.get(item.id!)?.kind !== item.kind);
    const removed = (items: Row[]) => items.filter((item) => now.get(item.id!)?.kind !== item.kind);
    const kept = next.items.filter((item) => old.get(item.id!)?.kind === item.kind).map((item) => [old.get(item.id!)!, item] as const);
    const differs = (...keys: string[]) => kept.filter(([a, b]) => keys.some((key) => (a[key] ?? null) !== (b[key] ?? null)));
    const renamed = differs("name"), moved = differs("x", "y", "w", "h", "r"), relinked = kept.filter(([a, b]) => !same(a.object_id, b.object_id)), other = differs("surface", "parent_id", "mark");
    const [more, fewer, points, fewerPoints] = [added(next.places), removed(before.places), added(next.points), removed(before.points)];
    const reordered = !moved.length && !more.length && !fewer.length && next.items.some((item, at) => item.id !== before.items[at]?.id);
    const parts = [
      input.name !== saved.name ? `neuer Name ${planName(input.name)}` : "",
      input.sport !== saved.sport ? `Sportart ${sportName(input.sport)} statt ${sportName(saved.sport)}` : "",
      !same(input.department_id, saved.department_id) ? "andere Abteilung" : "",
      !same(input.building_id, saved.building_id) || !same(input.room_id, saved.room_id) ? location(input) || "keinem Gebäude oder Raum mehr zugeordnet" : "",
      more.length ? `neu: ${named(more)}` : "", fewer.length ? `entfernt: ${named(fewer)}` : "",
      renamed.length ? `umbenannt: ${list(renamed.map(([a, b]) => `${shown(a.name, "ohne lesbaren Namen", 24)} in ${shown(b.name, "ohne lesbaren Namen", 24)}`), 200, "items")}` : "",
      moved.length ? `${amount(moved.length, "Element", "Elemente")} verschoben oder in der Größe geändert` : "",
      relinked.length ? `${areas(relinked.length)} mit anderem oder ohne Buchungsobjekt` : "",
      other.length ? `${amount(other.length, "Element", "Elemente")} mit anderem Belag, anderer Art oder anderer Zuordnung` : "",
      points.length ? `${marks(points.length)} neu` : "", fewerPoints.length ? `${marks(fewerPoints.length)} entfernt` : "",
      reordered ? "andere Reihenfolge" : "",
    ].filter(Boolean);
    return { subject, recoverable: true, summary: parts.length
      ? `${subject} ändern: ${parts.join("; ")}. Turniere behalten die Spielflächen, die sie schon übernommen haben.` : `${subject}: Es ändert sich nichts, nur die Nummer der Fassung.` };
  }

  async function blockPreview(): Promise<VenuePreview> {
    const reason = (value: JsonValue | undefined) => REASONS[value as keyof typeof REASONS] ?? "nicht lesbar";
    const span = (start: JsonValue | undefined, end: JsonValue | undefined) => {
      const until = end ? `bis ${time(end)}` : "bis die Sperre aufgehoben wird";
      return start ? `${end ? "von" : "ab"} ${time(start)}, ${until}` : `ab sofort, ${until}`;
    };
    const object = async (id: JsonValue | undefined) => {
      const found = await own(`/objects/${id}`, "OBJECT_NOT_FOUND");
      return `„${shown(found.name, "Buchungsobjekt ohne lesbaren Namen", 80)}“`;
    };
    if (operation === "create") {
      const name = await object(input.object_id);
      return { subject: name, recoverable: true, summary: `${name} sperren, ${span(input.start_time, input.end_time)}. Grund: ${reason(input.reason)}. Neue Buchungen in dieser Zeit werden abgelehnt. Bestehende Buchungen und angesetzte Spiele bleiben und müssen einzeln verlegt werden. Mitglieder sehen Sperre und Grund.` };
    }
    // The list holds the blocks of the own club that still run or are to come.
    const all = rows(await get(`/object-blocks/club/${context.club_id}`));
    const block = all.find((item) => same(item.id, input.block_id)) ?? refuse("NOT_FOUND", "BLOCK_NOT_FOUND");
    const name = await object(block.object_id);
    const others = all.filter((item) => item !== block && same(item.object_id, block.object_id)).length;
    return { subject: name, recoverable: true, summary: `Sperre von ${name} aufheben (Grund: ${reason(block.reason)}, ${span(block.start_time, block.end_time)}). ${others
      ? `Für dieses Objekt ${others === 1 ? "bleibt noch 1 andere Sperre" : `bleiben noch ${others} andere Sperren`}.` : "Danach lässt sich das Objekt in dieser Zeit wieder buchen."}` };
  }
}
