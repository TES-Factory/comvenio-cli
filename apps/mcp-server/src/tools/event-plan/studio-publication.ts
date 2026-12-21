/**
 * Publications from Comvenio Studio on an event (contract publication v1 § 7, § 10; v2 § 3, § 5.3, § 8, § 13; accepted
 * for DEV only): six actions over the event-service's club routes /events/{event_id}/studio-publications.
 *
 *   cai.event.52.studio_publication_list      GET  …/studio-publications                       (read)
 *   cai.event.53.studio_publication_show      GET  …/studio-publications/{id} and …/output      (read)
 *   cai.event.54.studio_publication_preview   POST …/studio-publications/{id}/preview           (reversible)
 *   cai.event.55.studio_publication_confirm   POST …/studio-publications/{id}/confirm           (confirmed)
 *   cai.event.56.studio_publication_reject    POST …/studio-publications/{id}/reject            (confirmed)
 *   cai.event.57.studio_publication_withdraw  POST …/studio-publications/{id}/withdraw          (confirmed)
 *
 * The service checks manage_events from a club role at the event's department, without the operator bypass (§ 7.1);
 * the CLI reads the event first, and it must belong to the selected club. confirm, reject and withdraw run only with
 * `action confirm`. The preview of confirm reads the order and shows the dialog of v1 § 7.6 and v2 § 8.1; the
 * confirmation sends exactly the sha256, date and phase ETags that preview read (bound), never values of a later read.
 * There is no action for review decisions (v2 § 7.5): reviewing happens in the review surface only.
 */
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";

import type { K8OperationDefinition } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };

export const STUDIO_PUBLICATION_LIST = "cai.event.52.studio_publication_list" as const;
export const STUDIO_PUBLICATION_SHOW = "cai.event.53.studio_publication_show" as const;
export const STUDIO_PUBLICATION_PREVIEW = "cai.event.54.studio_publication_preview" as const;
export const STUDIO_PUBLICATION_CONFIRM = "cai.event.55.studio_publication_confirm" as const;
export const STUDIO_PUBLICATION_REJECT = "cai.event.56.studio_publication_reject" as const;
export const STUDIO_PUBLICATION_WITHDRAW = "cai.event.57.studio_publication_withdraw" as const;
export const STUDIO_PUBLICATION_ACTION_IDS = [
  STUDIO_PUBLICATION_LIST, STUDIO_PUBLICATION_SHOW, STUDIO_PUBLICATION_PREVIEW,
  STUDIO_PUBLICATION_CONFIRM, STUDIO_PUBLICATION_REJECT, STUDIO_PUBLICATION_WITHDRAW,
] as const;
/** The confirmed actions; their preview is built here (preview.ts). */
export const STUDIO_PUBLICATION_CONFIRMED: ReadonlySet<string> = new Set([STUDIO_PUBLICATION_CONFIRM, STUDIO_PUBLICATION_REJECT, STUDIO_PUBLICATION_WITHDRAW]);

/** v1 § 7.6 "Was öffentlich wird", word for word. */
export const STUDIO_PUBLIC_SENTENCE =
  "Das Gerüst genau in dieser Fassung; Termine, Programm und andere Daten in den Bausteinen zeigt die Seite so, wie sie zum Zeitpunkt des Aufrufs in Comvenio öffentlich sind.";
/** v1 § 7.6 "Folgen eines Widerrufs", word for word. */
export const STUDIO_REVOCATION_SENTENCE =
  "Widerruft ihr die Datenfreigabe für Comvenio Studio vor der Aktivierung, wird nicht veröffentlicht. Danach bleibt die Seite, bis ihr sie zurücknehmt.";

const OPEN = new Set(["submitted", "confirmed"]);

// ── paths ────────────────────────────────────────────────────────────────

export const studioPublicationsPath = (eventId: string) => `/events/${encodeURIComponent(eventId)}/studio-publications`;
export const studioPublicationPath = (eventId: string, publicationId: string) =>
  `${studioPublicationsPath(eventId)}/${encodeURIComponent(publicationId)}`;

const text = (input: JsonObject, key: string): string => {
  const value = input[key];
  if (typeof value !== "string") throw new Error(`Die validierte Eingabe enthält kein ${key}.`);
  return value;
};
const asObject = (value: JsonValue | undefined): JsonObject =>
  value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};
const conflict = (context: RequestContext, reason: string, message: string) =>
  createConnectorError({ code: "CONFLICT", message, request_id: context.request_id, retryable: false, detail: reason, nothing_written: true });

// ── the service's codes ──────────────────────────────────────────────────

/** The event-service's codes at these routes (v1 § 12, v2 § 17) that get a reviewed reason studio_publication_<code>. */
const SERVICE_CODES: ReadonlySet<string> = new Set([
  "not_previewable", "not_confirmable", "confirmation_mismatch", "confirmation_blocked", "activation_time_passed",
  "review_pending", "reviewer_conflict", "not_withdrawable", "target_changed", "kill_switch", "rules_changed",
]);

/**
 * The reviewed reason of a refusal; undefined keeps it. `confirmation_blocked: <check>` names the check after the
 * colon; the reason keeps the code only (the order is blocked with that check as its reason, show names it).
 */
export function studioPublicationReason(detail: string): string | undefined {
  const word = detail.split(/[\s(:]/u)[0]!;
  return SERVICE_CODES.has(word) ? `studio_publication_${word}` : undefined;
}
export const studioPublicationRefusal = (detail: string, _code: string): string | undefined => studioPublicationReason(detail);

function renamed(error: unknown, context: RequestContext): unknown {
  if (!isConnectorError(error) || error.detail === undefined) return error;
  const reason = studioPublicationReason(error.detail);
  if (reason === undefined) return error;
  return createConnectorError({
    code: error.code, message: error.message, request_id: context.request_id, retryable: error.retryable, detail: reason,
    // The service refuses before it writes (v1 § 7.3 to § 7.5); a blocked confirmation changes only the order's state.
    ...(error.nothing_written === true ? { nothing_written: true as const } : {}),
  });
}

// ── output schemas (the answers of the event-service, unknown fields dropped) ─

const code = z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/u);
const time = z.string().max(64).nullable();
const hex = z.string().regex(/^[0-9a-f]{64}$/u);
const targetOut = z.object({
  kind: z.enum(["event_page", "event_app"]),
  event_id: z.string().uuid(),
  phase: z.enum(["PRE_EVENT", "LIVE", "POST_EVENT"]).nullable().optional(),
  app_key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/u).optional(),
}).strip();
const activationOut = z.object({ mode: z.enum(["immediate", "scheduled"]), at: time }).strip();

/** v1 § 7.2: the list entry of an order (club_summary of the event-service), with app_sha256 of v2 § 5.2. */
export const studioPublicationSummaryOut = z.object({
  id: z.string().uuid(),
  state: code,
  target: targetOut,
  target_key: z.string().max(200),
  sha256: hex,
  content_sha256: hex.nullable(),
  app_sha256: hex.nullable().optional(),
  activation: activationOut,
  submitted_at: time,
  confirm_by: time,
  confirmed_at: time,
  activated_at: time,
  ended_at: time,
  reason: code.nullable(),
  responsible: code.nullable(),
  required_sources: z.array(code).max(20),
  hint_share_revoked: z.boolean(),
}).strip();

const reviewOut = z.object({
  state: z.enum(["pending", "approved", "rejected", "revoked"]),
  approvals_required: z.number().int().min(0).max(10),
  approvals: z.number().int().min(0).max(10),
  decided_at: time,
  // v2 § 5.3: the reason of an unmet point is the reviewer's text (≤ 500), never a name.
  checklist: z.array(z.object({ nr: z.number().int().min(1).max(9), ok: z.boolean(), reason_text: z.string().max(500).nullable() }).strip()).max(9),
  // v2 § 6: the static check's findings as rule and place, never content.
  static_check: z.object({
    rules_version: z.number().int().min(0),
    findings: z.array(z.object({ rule: z.string().regex(/^S[0-9]{1,2}$/u), line: z.number().int().min(0), column: z.number().int().min(0) }).strip()).max(200),
  }).strip().nullable(),
}).strip();

const historyOut = z.array(z.object({ at: time, type: code, state: code.nullable(), reason: code.nullable(), responsible: code.nullable() }).strip()).max(500);
const fileRefOut = z.object({ sha256: hex, bytes: z.number().int().min(0), media_type: z.string().max(60) }).strip();
const appPackageOut = z.object({
  app: z.object({
    file: fileRefOut, title: z.string().max(80), lang: z.string().max(10),
    orientation: z.enum(["any", "landscape", "portrait"]), input: z.array(z.enum(["pointer", "touch", "keyboard"])).max(3),
  }).strip(),
  required_sources: z.array(code).max(20).nullable().optional(),
}).strip();
/** v1 § 7.5: the result of a take-down (restored or the safe state, with the code of a failed check). */
const takedownOut = z.object({
  restored: z.boolean(),
  code: code.nullable().optional(),
  phase: z.enum(["PRE_EVENT", "LIVE", "POST_EVENT"]).nullable().optional(),
  safe_state: z.enum(["mode_studio"]).nullable().optional(),
  row_id: z.string().uuid().nullable().optional(),
  row_version: z.number().int().nullable().optional(),
  origin: z.string().uuid().nullable().optional(),
}).strip().nullable();
const phaseRowOut = z.object({ phase: z.enum(["PRE_EVENT", "LIVE", "POST_EVENT"]), etag: z.string().max(200), rules_version: z.number().int().min(0).max(99).nullable().optional() }).strip();

/** v1 § 10, v2 § 13: the output state of the order's target with its evidence, freshly determined by the service. */
export const studioOutputOut = z.object({
  target_key: z.string().max(200),
  state: z.enum(["live", "not_delivered", "file_changed", "overwritten", "none", "other_origin", "unknown"]),
  publication_id: z.string().uuid().optional(),
  sha256: hex.optional(),
  content_sha256: hex.optional(),
  app_sha256: hex.optional(),
  evidence: z.object({
    scope: z.literal("server").optional(),
    checked_at: time.optional(),
    environment: z.enum(["dev", "prod"]).optional(),
    reason: code.optional(),
    // v1 § 10 (event_page)
    row_id: z.string().max(64).nullable().optional(),
    row_version: z.number().int().nullable().optional(),
    row_content_sha256: hex.nullable().optional(),
    files_checked: z.array(z.object({ file_id: z.string().uuid(), sha256: hex.nullable(), ok: z.boolean() }).strip()).max(64).nullable().optional(),
    public_etag: z.string().max(200).nullable().optional(),
    delivered: z.boolean().nullable().optional(),
    row_origin: z.string().regex(/^(club|absent|mode_studio|publication:[0-9a-f-]{36}|restored:[0-9a-f-]{36})$/u).nullable().optional(),
    // v2 § 13 (event_app)
    row: z.object({ id: z.string().uuid(), version: z.number().int() }).strip().nullable().optional(),
    stored_sha256: hex.nullable().optional(),
    delivery_id: z.string().uuid().nullable().optional(),
    // v2 § 13: each probe passed (true) or not (false).
    wrapper: z.boolean().optional(),
    status: z.boolean().optional(),
    package: z.boolean().optional(),
    set_cookie: z.boolean().nullable().optional(),
    placement: z.boolean().optional(),
  }).strip().optional(),
}).strip();

/** v1 § 7.2, v2 § 5.3: one order with review, history and its output state; `confirmed_by` as v1 § 6.2 names it. */
export const studioPublicationDetailOut = studioPublicationSummaryOut.extend({
  confirmed_by: z.string().uuid().nullable(),
  // Only for an app (its file, title, language, orientation, input); a page's content stays out (show is no export).
  package: appPackageOut.optional(),
  review: reviewOut.optional(),
  app_bytes: z.number().int().min(0).optional(),
  apps_origin: z.string().max(200).optional(),
  requires: z.array(z.string().uuid()).max(10).optional(),
  // v1 § 6.1: hints of the check without contents, {code, where}.
  warnings: z.array(z.object({ code: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/u).nullable(), where: z.string().regex(/^[^\n<>]{0,200}$/u).nullable() }).strip()).max(50).optional(),
  history: historyOut.optional(),
  latest_activation: time.optional(),
  takedown_result: takedownOut.optional(),
  phase_rows: z.array(phaseRowOut).max(3).optional(),
  output: studioOutputOut,
}).strip();

/** v1 § 7.3 to § 7.5: the answer of a write: the order, with the outcome of an immediate activation or a take-down. */
export const studioPublicationWriteOut = studioPublicationSummaryOut.extend({
  activation_outcome: z.string().regex(/^[a-z_]{1,40}(?::[a-z_]{1,60})?$/u).nullable().optional(),
  restored: z.boolean().nullable().optional(),
  takedown_result: takedownOut.optional(),
}).strip();

/** v1 § 7.2 (PageScaffoldPreviewCreated without the bare token) or v2 § 8.2 ({preview_url, expires_at}). */
export const studioPreviewOut = z.union([
  z.object({ preview_url: z.string().max(2_048), expires_at: time }).strict(),
  z.object({
    preview_id: z.string().uuid(), expires_at: time, url: z.string().max(2_048).nullable(),
    phase: z.enum(["PRE_EVENT", "LIVE", "POST_EVENT"]).nullable().optional(),
  }).strip(),
]);
export const studioListOut = z.object({ items: z.array(studioPublicationSummaryOut).max(500) }).strict();

// ── results that count as done ───────────────────────────────────────────

const stateOf = (value: unknown, input: unknown): string | null => {
  const answer = asObject(value as JsonValue);
  const id = asObject(input as JsonValue).publication_id;
  return typeof answer.id === "string" && typeof id === "string" && answer.id.toLowerCase() === id.toLowerCase() && typeof answer.state === "string"
    ? answer.state : null;
};
/** v1 § 7.3: confirmed, at once activated, or blocked by a check of the immediate activation. */
export const showsConfirmed = (value: unknown, input: unknown) => ["confirmed", "active", "blocked"].includes(stateOf(value, input) ?? "");
export const showsRejected = (value: unknown, input: unknown) => stateOf(value, input) === "rejected";
export const showsWithdrawn = (value: unknown, input: unknown) => ["withdrawn", "taken_down"].includes(stateOf(value, input) ?? "");

// ── reads ────────────────────────────────────────────────────────────────

/**
 * The preview reads the event first: the service checks only the person's rights, which may cover another club; the
 * event must belong to the selected club. A refusal of the club guard is left to the service (as public-address.ts).
 */
async function eventOfClub(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<void> {
  let guarded = false;
  let event: JsonObject;
  try {
    event = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(text(input, "event_id"))}`, context, on_club_guard: (value) => { guarded = value; } }));
  } catch (error) {
    if (guarded && isConnectorError(error) && (error.code === "PERMISSION_DENIED" || error.code === "NOT_FOUND")) return;
    throw error;
  }
  if (typeof event.club_id !== "string" || typeof input.club_id !== "string" || event.club_id.toLowerCase() !== input.club_id.toLowerCase()) {
    throw createConnectorError({ code: "VALIDATION_FAILED", message: "Das Event gehört nicht zum gewählten Verein.", request_id: context.request_id, retryable: false, detail: "event_not_in_club" });
  }
}

async function readOrder(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  try {
    return asObject(await client.request<JsonValue>({
      method: "GET", service: "event", path: studioPublicationPath(text(input, "event_id"), text(input, "publication_id")), context,
    }));
  } catch (error) {
    throw renamed(error, context);
  }
}

/** The query of the output route for the order's target (v1 § 10 phase, v2 § 13 app_key); general: none. */
function outputQuery(target: JsonObject): Record<string, string> | undefined {
  if (target.kind === "event_app" && typeof target.app_key === "string") return { app_key: target.app_key };
  if (typeof target.phase === "string") return { phase: target.phase };
  return undefined;
}

/** v1 § 7.2: the list, as the service orders it (newest first). */
export async function studioPublicationList(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const rows = await client.request<JsonValue>({ method: "GET", service: "event", path: studioPublicationsPath(text(input, "event_id")), context });
  return { items: Array.isArray(rows) ? rows : [] };
}

/**
 * v1 § 7.2, § 10, v2 § 5.3, § 13: the order and the output state of its target. For an app the size of the package
 * file stands beside the review (app_bytes). `confirmed_by` is the service's value; the club route names none yet
 * (v1 T21, question F9), so it is null until it does. The package content of a page stays out (show is no export).
 */
export async function studioPublicationShow(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  const order = await readOrder(input, client, context);
  const query = outputQuery(asObject(order.target));
  const output = await client.request<JsonValue>({
    method: "GET", service: "event", path: `${studioPublicationsPath(text(input, "event_id"))}/output`, context, ...(query ? { query } : {}),
  });
  const pkg = asObject(order.package);
  const app = asObject(pkg.app);
  const bytes = asObject(app.file).bytes;
  const { package: _package, phase_rows: phaseRows, ...rest } = order;
  return {
    ...rest,
    confirmed_by: typeof order.confirmed_by === "string" ? order.confirmed_by : null,
    ...(order.target && asObject(order.target).kind === "event_app"
      ? { package: { app, required_sources: pkg.required_sources ?? null }, ...(typeof bytes === "number" ? { app_bytes: bytes } : {}) }
      : {}),
    ...(Array.isArray(phaseRows) ? { phase_rows: phaseRows.map((r) => { const p = asObject(r); return { phase: p.phase ?? null, etag: p.etag ?? null, rules_version: p.rules_version ?? null }; }) } : {}),
    output,
  };
}

/** v1 § 7.2, v2 § 8.2: a preview of 24 hours; the bare token of a page preview stays out (it is in the url). */
export async function studioPublicationPreviewCreate(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  let answer: JsonObject;
  try {
    answer = asObject(await client.request<JsonValue>({
      method: "POST", service: "event", path: `${studioPublicationPath(text(input, "event_id"), text(input, "publication_id"))}/preview`, context,
    }));
  } catch (error) {
    throw renamed(error, context);
  }
  if (typeof answer.preview_url === "string") return { preview_url: answer.preview_url, expires_at: answer.expires_at ?? null };
  return { preview_id: answer.preview_id ?? null, expires_at: answer.expires_at ?? null, url: answer.url ?? null, phase: answer.phase ?? null };
}

// ── the dialog (v1 § 7.6, v2 § 8.1) ──────────────────────────────────────

const BERLIN = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const BERLIN_DAY = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" });
const when = (value: JsonValue | undefined, day = false): string | null => {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return null;
  return (day ? BERLIN_DAY : BERLIN).format(new Date(value));
};
const targetWords = (target: JsonObject): string => target.kind === "event_app"
  ? `Spiel „${typeof target.app_key === "string" ? target.app_key : "?"}“ auf der Festseite`
  : typeof target.phase === "string" ? `Gerüst der Phase ${target.phase}` : "allgemeines Gerüst der Veranstaltungsseite";

/** v1 § 8.3 Nr. 11: the latest moment of the actual activation (date + 24 hours). */
function latestActivation(order: JsonObject): string | null {
  const activation = asObject(order.activation);
  if (activation.mode !== "scheduled" || typeof activation.at !== "string") return null;
  const at = Date.parse(activation.at);
  return Number.isNaN(at) ? null : new Date(at + 24 * 3_600_000).toISOString();
}

function confirmDialog(order: JsonObject): string[] {
  const target = asObject(order.target);
  const activation = asObject(order.activation);
  const sha = typeof order.sha256 === "string" ? order.sha256 : "";
  const lines = [
    "Für wen: Du bestätigst für den gewählten Verein; das beruht auf deinem Recht manage_events (Veranstaltungen verwalten) im Verein oder in der Abteilung der Veranstaltung.",
    `Welche Fassung: Prüfsumme ${sha.slice(0, 12)}…, Ziel: ${targetWords(target)}.`,
  ];
  if (Array.isArray(order.phase_rows) && order.phase_rows.length > 0) {
    const rows = order.phase_rows.map((r) => { const p = asObject(r); return `${String(p.phase)} (Stand ${String(p.etag)})`; });
    lines.push(`Diese Phasenzeilen können dadurch sichtbar werden, in genau diesem Stand: ${rows.join(", ")}.`);
  }
  lines.push(activation.mode === "scheduled"
    ? `Wann: zum Termin ${when(activation.at) ?? "?"}, spätestens ${when(latestActivation(order)) ?? "?"}.`
    : "Wann: sofort.");
  lines.push(`Was öffentlich wird: ${STUDIO_PUBLIC_SENTENCE}`);
  lines.push(`Folgen eines Widerrufs: ${STUDIO_REVOCATION_SENTENCE}`);
  if (target.kind === "event_app") {
    const review = asObject(order.review);
    const bytes = asObject(asObject(asObject(order.package).app).file).bytes;
    const origin = typeof order.apps_origin === "string" ? order.apps_origin : "dem Paket-Ursprung";
    lines.push(`Comvenio hat dieses Spiel geprüft und am ${when(review.decided_at, true) ?? "?"} freigegeben.`);
    lines.push(`Größe: ${typeof bytes === "number" ? bytes : "?"} Byte.`);
    lines.push(`Läuft auf ${origin} ohne Zugriff auf Konten und Daten.`);
    lines.push("Comvenio kann es jederzeit abschalten.");
  }
  return lines;
}

function withdrawDialog(order: JsonObject): string[] {
  const target = asObject(order.target);
  if (order.state === "active") {
    return [
      `Rücknahme: ${targetWords(target)} wird sofort aus der öffentlichen Auslieferung genommen; Vorschauen enden.`,
      target.kind === "event_app"
        ? "Die Zielzeile der App wird geleert; das Spiel ist danach nicht mehr erreichbar. Wieder aktiv wird es nur mit einem neuen Auftrag aus Studio."
        : "Comvenio stellt die vorherige Zeile wieder her, wenn sie die Prüfungen besteht; sonst gilt der sichere Stand (Phasenzeile gelöscht, allgemeine Zeile im Modus studio). Hat jemand die Zeile seit der Aktivierung geändert, lehnt Comvenio ab (target_changed).",
    ];
  }
  return [`Zurückziehen: Der Auftrag (${targetWords(target)}) wird nicht veröffentlicht; er endet mit „withdrawn“.`];
}

/**
 * The preview of confirm, reject and withdraw. It reads the order; a state the service would refuse is said here,
 * before the confirmation. confirm binds the read sha256, date and phase ETags; withdraw binds the read state.
 */
export async function studioPublicationPreview(
  actionId: string,
  operation: K8OperationDefinition,
  input: JsonObject,
  context: RequestContext,
  client: ComvenioApiClient,
): Promise<{ subject: string; summary: string; effects: JsonValue[]; safe_summary?: string; bound?: JsonObject }> {
  const subject = "Veröffentlichung aus Comvenio Studio";
  if (input.confirmation !== undefined) return { subject, summary: "Bestätigt.", effects: [] };
  await eventOfClub(input, client, context);
  const order = await readOrder(input, client, context);
  const state = typeof order.state === "string" ? order.state : "";
  const base: JsonValue[] = [
    { type: "risk", risk_class: operation.risk_class },
    { type: "external_effect", external_effect: operation.external_effect },
    { type: "backend_recheck", enabled: true },
  ];
  if (actionId === STUDIO_PUBLICATION_CONFIRM) {
    if (typeof input.sha256 === "string" && input.sha256 !== order.sha256) {
      throw conflict(context, "studio_publication_confirmation_mismatch", "Die Prüfsumme gehört nicht zu diesem Auftrag.");
    }
    if (state !== "submitted") throw conflict(context, "studio_publication_not_confirmable", "Dieser Auftrag lässt sich nicht bestätigen.");
    if (asObject(order.target).kind === "event_app" && asObject(order.review).state !== "approved") {
      throw conflict(context, "studio_publication_review_pending", "Comvenio hat dieses Spiel noch nicht freigegeben.");
    }
    const activation = asObject(order.activation);
    const etags: JsonObject = {};
    for (const r of Array.isArray(order.phase_rows) ? order.phase_rows : []) {
      const p = asObject(r);
      if (typeof p.phase === "string" && typeof p.etag === "string") etags[p.phase] = p.etag;
    }
    const dialog = confirmDialog(order);
    return {
      subject,
      summary: "Veröffentlichung bestätigen. Erst die Bestätigung sendet genau diese Fassung und diesen Termin.",
      effects: [...base, { type: "studio_publication", dialog }],
      safe_summary: dialog.join(" ").slice(0, 1_000),
      bound: {
        sha256: typeof order.sha256 === "string" ? order.sha256 : "",
        activation_at: activation.mode === "scheduled" && typeof activation.at === "string" ? activation.at : null,
        phase_etags: Object.keys(etags).length > 0 ? etags : null,
      },
    };
  }
  if (actionId === STUDIO_PUBLICATION_REJECT) {
    if (state !== "submitted") throw conflict(context, "studio_publication_not_confirmable", "Dieser Auftrag lässt sich nicht mehr ablehnen.");
    const dialog = [`Ablehnen: Der Auftrag (${targetWords(asObject(order.target))}) endet mit „rejected“. Studio sieht die Begründung, nicht deinen Namen.`];
    return {
      subject, summary: "Veröffentlichung ablehnen. Erst die Bestätigung sendet die Ablehnung mit Begründung.",
      effects: [...base, { type: "studio_publication", dialog }, { type: "destructive_change", recoverable: false }], safe_summary: dialog.join(" "),
    };
  }
  if (!OPEN.has(state) && state !== "active") throw conflict(context, "studio_publication_not_withdrawable", "Dieser Auftrag lässt sich nicht zurücknehmen.");
  const dialog = withdrawDialog(order);
  return {
    subject,
    summary: state === "active" ? "Veröffentlichung zurücknehmen. Erst die Bestätigung nimmt sie aus der Auslieferung." : "Auftrag zurückziehen. Erst die Bestätigung zieht ihn zurück.",
    effects: [...base, { type: "studio_publication", dialog }, { type: "destructive_change", recoverable: false }],
    safe_summary: dialog.join(" ").slice(0, 1_000),
    bound: { state },
  };
}

// ── the confirmed writes ─────────────────────────────────────────────────

async function post(input: JsonObject, client: ComvenioApiClient, context: RequestContext, suffix: string, body?: JsonObject): Promise<JsonValue> {
  try {
    return await client.request<JsonValue>({
      method: "POST", service: "event", path: `${studioPublicationPath(text(input, "event_id"), text(input, "publication_id"))}/${suffix}`, context,
      ...(body ? { body } : {}),
    });
  } catch (error) {
    throw renamed(error, context);
  }
}

/** v1 § 7.3: exactly what the preview read; without a bound preview nothing is sent. */
export async function studioPublicationConfirm(input: JsonObject, client: ComvenioApiClient, context: RequestContext, bound?: JsonObject): Promise<JsonValue> {
  if (!bound || typeof bound.sha256 !== "string" || bound.sha256 === "") {
    throw conflict(context, "studio_publication_confirmation_mismatch", "Die Bestätigung gehört zu keiner gelesenen Fassung.");
  }
  return post(input, client, context, "confirm", { sha256: bound.sha256, activation_at: bound.activation_at ?? null, phase_etags: bound.phase_etags ?? null });
}

export async function studioPublicationReject(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  return post(input, client, context, "reject", { reason_text: text(input, "reason_text") });
}

/**
 * v1 § 7.5: withdraw (open) or take down (active). The state the preview showed is read again first: a take-down of
 * an order confirmed as a withdrawal, or the reverse, is stopped (the person confirmed a different effect).
 */
export async function studioPublicationWithdraw(input: JsonObject, client: ComvenioApiClient, context: RequestContext, bound?: JsonObject): Promise<JsonValue> {
  const order = await readOrder(input, client, context);
  const seen = typeof bound?.state === "string" ? bound.state : null;
  const now = typeof order.state === "string" ? order.state : null;
  if (seen === null || now === null || (seen === "active") !== (now === "active")) {
    throw conflict(context, "studio_publication_state_changed", "Der Auftrag hat seinen Zustand seit der Vorschau geändert.");
  }
  return post(input, client, context, "withdraw");
}
