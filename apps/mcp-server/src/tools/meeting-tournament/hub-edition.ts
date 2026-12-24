import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";

import { shown } from "./clubs-preview.ts";
import { newTrack, PLACE_LIMIT, placeName } from "./hub.ts";
import { configuration, fail, timestamp, type Row } from "./management.ts";

// What the hub adds to cai.turnier.03 (contract turnier-hub-oberflaeche v2 § 3.3, § 3.4 and turnier-ansicht v2 § 10): a
// tournament in a line of its series, with its playing areas and its registration from the start; the times of the
// rounds; who takes part and who enters live scores.

const uuid = z.string().uuid();
const lower = (value: string) => value.toLowerCase();
const only = <T>(rows: T[], key: (row: T) => unknown) => new Set(rows.map(key)).size === rows.length;

export const creation = {
  track_id: uuid.optional(), track: newTrack.optional(),
  places: z.array(z.object({ name: placeName, parent_name: placeName.optional() }).strict()).max(PLACE_LIMIT)
    .refine((rows) => only(rows, (row) => lower(row.name)), { message: "Jeder Name nur einmal." }).optional(),
  registration: z.object(configuration).strict().optional(),
};
export const CREATION = Object.keys(creation);
type Created = { track_id?: unknown; track?: unknown; series_id?: unknown };
export const oneLine = (v: Created) => !(v.track_id && v.track) && (!(v.track_id || v.track) || !!v.series_id);
export const oneLineIssue = { path: ["track_id"], message: "Eine Linie (track_id oder track, nicht beides) gehört zu einer Serie (series_id)." };

const roundTime = z.object({ round: z.number().int().min(1).max(20), starts_at: timestamp, status: z.enum(["planned", "binding"]) }).strict();
export const changes = {
  /** The whole plan: what does not stand here has no time any more. */
  round_schedule: z.array(roundTime).max(20).refine((rows) => only(rows, (row) => row.round), { message: "Jeder Durchgang nur einmal." }).optional(),
  track_id: uuid.nullable().optional(),
  engagement: z.object({ reactions: z.boolean(), tips: z.boolean(), cheers: z.boolean() }).partial().strict().refine((v) => Object.keys(v).length > 0).optional(),
  live_scores: z.enum(["off", "management", "reporters"]).optional(),
};
export const CHANGES = Object.keys(changes);

const row = (value?: JsonValue): Row => value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
const rows = (value?: JsonValue): Row[] => Array.isArray(value) ? value.map((item) => row(item)) : [];
const berlin = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const WORDS: Record<string, string> = { reactions: "Reaktionen", tips: "Tipps", cheers: "Daumen" };
const LIVE: Record<string, string> = {
  off: "Live-Stände ausschalten, es gibt dann keine mehr.", management: "Live-Stände trägt nur die Turnierleitung ein.",
  reporters: "Live-Stände dürfen auch die Spielenden des jeweiligen Spiels eintragen.",
};
/** `reporters` reaches only as far as the players may report results (turnier-ansicht v2 § 4). */
const mayReport = (change: Row, state: Row) => {
  const frame = { ...row(state.frame_settings), ...row(change.frame_settings) };
  return frame.result_entry === "report_confirm" || frame.result_entry === "report_final";
};

/** The sentences for the fields above; `adults`: whether the tournament is one for adults after this change. */
export async function editionText(change: Row, state: Row, adults: boolean, context: RequestContext, client: ComvenioApiClient): Promise<string> {
  const text: string[] = [];
  const reach = { public: " Sie stehen öffentlich auf der Turnierseite.", members: " Die Mitglieder sehen sie." }[String(state.visibility)] ?? "";
  if (Array.isArray(change.round_schedule)) {
    const times = rows(change.round_schedule).sort((a, b) => Number(a.round) - Number(b.round));
    const rounds = row(state.settings).round_count;
    if (state.sport !== "watten" || typeof rounds === "number" && times.some((time) => Number(time.round) > rounds)) fail(context, "tournament_invalid (t2_reason: round_schedule)");
    text.push(times.length ? `Rundenzeiten: ${times.map((time, at) => `${at ? "" : "Durchgang "}${time.round} am ${berlin.format(new Date(String(time.starts_at)))} Uhr, ${time.status === "binding" ? "verbindlich" : "geplant"}`).join("; ")}. Das ersetzt alle bisherigen Zeiten.${reach}`
      : "Alle Rundenzeiten entfernen.");
  }
  if (change.track_id !== undefined) {
    if (change.track_id !== null && !state.series_id) fail(context, "track_without_series");
    const lines = state.series_id ? rows((await client.request<Row>({
      method: "GET", service: "tournament", path: `/v2/series/${state.series_id}/tracks`, query: { club_id: context.club_id!, view: "management" }, context,
    })).tracks) : [];
    const named = (id?: JsonValue) => { const line = lines.find((item) => lower(String(item.id)) === lower(String(id))); return line ? `„${shown(line.title, "ohne lesbaren Titel", 195)}“` : null; };
    const before = state.track_id ? named(state.track_id) : null;
    if (change.track_id === null) text.push(`Das Turnier gehört danach zu keiner Linie${before ? `, bisher zu ${before}` : ""}.`);
    else text.push(`Das Turnier der Linie ${named(change.track_id) ?? fail(context, "not_found")} zuordnen${before ? `, bisher ${before}` : ""}.`);
  }
  const taking = Object.entries(row(change.engagement)).map(([key, on]) => `${WORDS[key]} ${on ? "an" : "aus"}`);
  if (taking.length) text.push(`Mitmachen: ${taking.join(", ")}.`);
  if (typeof change.live_scores === "string") {
    // The service would answer 200 and keep "management" (settings.py, privacy_fields).
    if (change.live_scores !== "management" && !adults) fail(context, "live_scores_adults_only");
    text.push(change.live_scores === "reporters" && !mayReport(change, state)
      ? "Live-Stände trägt trotzdem nur die Turnierleitung ein, weil auch die Ergebnisse nur sie einträgt." : LIVE[change.live_scores]!);
  }
  return text.join(" ");
}
