// Moderation of the guest feed (moments) of an event (contract guest-feed v2.1 § 1): what the planner
// sees of a post and of its reports, the check that a post or report belongs to the named event, and the
// preview of a release, a canvas decision and a decision over reports. The message-service sends more
// than the CLI passes on: every view lists its fields one by one, so a field a later version adds
// (name or contact of a reporter, the guest's e-mail) never leaves the CLI (GF21-A2).
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

type JsonObject = { [key: string]: JsonValue };

const FEED_MODERATION_PAGE = 200;
const FEED_MODERATION_PAGES = 5;
/** The sentence of the confirmation dialog holds at most 1,000 characters. */
const SUMMARY_MAX = 1_000;

/**
 * guest-feed v2.2 § 1 Nr. 4: the notice that stands instead of an image address, the first that applies.
 * An image goes to the caller's tool only after an explicitly unsuspicious check without an open report.
 */
export const IMAGE_NOTICE = {
  write: "Bild im Planer ansehen",
  reported: "Bild gemeldet, im Planer ansehen",
  suspicious: "Bild auffällig, im Planer ansehen",
  unchecked: "Bild nicht geprüft, im Planer ansehen",
  no_result: "Bild ohne Prüfergebnis, im Planer ansehen",
  withheld: "Bild zurückgehalten, im Planer ansehen",
} as const;
/** guest-feed v2.1 § 1 Nr. 1 (kept for v2.2 as the row "auffaellig"). */
export const IMAGE_SUSPICIOUS_NOTICE = IMAGE_NOTICE.suspicious;
/** guest-feed v2 § 3 Nr. 9: the hint beside the buttons, no checklist. */
export const PERSONS_NOTICE = "Passt die Angabe zu Personen? Minderjährige mit Alkohol nicht freigeben.";

const asObject = (value: JsonValue | undefined): JsonObject => value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};
export const textOrNull = (value: JsonValue | undefined): JsonValue => typeof value === "string" ? value : null;
export const feedCount = (value: JsonValue | undefined): number => typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
const sameId = (left: JsonValue | undefined, right: JsonValue | undefined): boolean =>
  typeof left === "string" && typeof right === "string" && left.toLowerCase() === right.toLowerCase();
/** One line of a service word for a sentence: no control characters, cut at `max`. */
const clean = (value: string, max: number): string => {
  const line = value.replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

function refuse(context: RequestContext, code: "NOT_FOUND" | "VALIDATION_FAILED", reason: string, message: string): Error {
  return createConnectorError({ code, message, request_id: context.request_id, retryable: false, detail: reason });
}

/**
 * guest-feed v2.2 § 1 Nr. 4: hat_bild of the service marks an image attachment even without a resolvable
 * address; an older service without the field is read as in v2.1. Either sign counts (the safe direction).
 */
function hasImage(row: JsonObject): boolean {
  const filled = (value: JsonValue | undefined) => typeof value === "string" && value !== "";
  const kind = typeof row.media_type === "string" ? row.media_type : "";
  return row.hat_bild === true || filled(row.image_url) || filled(row.thumb_url) || (kind !== "" && kind !== "text");
}

/** A report without a decision (missing, null or blank) is open, also a non-blocking repeated report. */
const undecided = (report: JsonValue): boolean => {
  const decision = asObject(report).entscheidung;
  return typeof decision !== "string" || decision.trim() === "";
};

/** The planner sees a report on the post: a blocking field set, or a report without a decision. */
function reported(row: JsonObject): boolean {
  return row.meldung_offen === true || row.vorlaeufig_verborgen === true || (Array.isArray(row.meldungen) && row.meldungen.some(undecided));
}

/**
 * guest-feed v2.2 § 1 Nr. 1: a row is released only when the check said exactly "unauffaellig", both
 * blocking fields are exactly false, every report is decided with "bleibt" and the team has not hidden it.
 * A missing field or another type counts as not released.
 */
export function feedPostReleased(row: JsonObject): boolean {
  return row.pruefung === "unauffaellig"
    && row.meldung_offen === false && row.vorlaeufig_verborgen === false
    && Array.isArray(row.meldungen) && row.meldungen.every((report) => asObject(report).entscheidung === "bleibt")
    && row.hidden_by_admin === false;
}

/** guest-feed v2.2 § 1 Nr. 4: the notice for an image whose address is not given, the first row that applies. */
function withheldNotice(row: JsonObject): string {
  if (reported(row)) return IMAGE_NOTICE.reported;
  if (row.pruefung === "auffaellig") return IMAGE_NOTICE.suspicious;
  if (row.pruefung === "nicht_geprueft") return IMAGE_NOTICE.unchecked;
  if (row.pruefung !== "unauffaellig") return IMAGE_NOTICE.no_result;
  return IMAGE_NOTICE.withheld;
}

/** The image part of a row: addresses only for a released row of a read; the notice when an image has none. */
function imageFields(row: JsonObject, write: boolean): JsonObject {
  const shown = !write && feedPostReleased(row);
  const image_url = shown ? textOrNull(row.image_url) : null;
  const thumb_url = shown ? textOrNull(row.thumb_url) : null;
  const notice = !hasImage(row) || image_url !== null || thumb_url !== null ? null : write ? IMAGE_NOTICE.write : withheldNotice(row);
  return { image_url, thumb_url, bild_hinweis: notice };
}

const PERSONS_GIVEN: ReadonlySet<string> = new Set(["keine", "einverstanden"]);
const IN_PLANNER = "Bitte im Planer ansehen und dort entscheiden.";

/**
 * guest-feed v2.2 § 1 Nr. 5 (GF22-A2): approve, leinwand true and report_decide bleibt stop before preview
 * and write when the post has an image that is not released (or, for a release, has no statement on
 * persons). report_decide bleibt stops for every post with an image. Text moments are not touched.
 */
export function requireImageReleasable(row: JsonObject, operation: "approve" | "leinwand" | "report_decide", context: RequestContext): void {
  if (!hasImage(row)) return;
  let lead: string | null = null;
  if (operation === "report_decide" || reported(row)) lead = "Das Bild ist gemeldet.";
  else if (row.pruefung !== "unauffaellig") lead = "Das Bild wurde nicht als unauffällig geprüft.";
  else if (!feedPostReleased(row)) lead = "Das Bild ist zurückgehalten.";
  else if (typeof row.personen !== "string" || !PERSONS_GIVEN.has(row.personen)) lead = "Zum Bild fehlt die Angabe zu Personen.";
  if (lead !== null) throw refuse(context, "VALIDATION_FAILED", "bild_im_planer_pruefen", `${lead} ${IN_PLANNER}`);
}

/** One report, field by field (EventFeedReportRead): no name, no contact, whatever the service sends. */
export function feedReportView(value: JsonValue): JsonObject {
  const row = asObject(value);
  return {
    id: row.id ?? null, grund: textOrNull(row.grund), begruendung: textOrNull(row.begruendung), betroffen: textOrNull(row.betroffen),
    // A report blocks until it is decided: a missing word counts as blocking.
    sperrt: row.sperrt !== false, angemeldet: row.angemeldet === true,
    created_at: typeof row.created_at === "string" ? row.created_at : "",
    entscheidung: textOrNull(row.entscheidung), entscheidung_begruendung: textOrNull(row.entscheidung_begruendung),
    entschieden_at: textOrNull(row.entschieden_at),
  };
}

/**
 * A post of the moderation list (EventFeedModerationItem) without guest_name (author_name carries it)
 * and without the guest's e-mail. An image address only for a released row (guest-feed v2.2 § 1 Nr. 2);
 * a write answer never carries one (§ 1 Nr. 3), so a repeat of the call returns none either.
 */
export function feedModerationView(value: JsonValue, write = false): JsonObject {
  const row = asObject(value);
  return {
    id: row.id ?? null, body: textOrNull(row.body), author_name: textOrNull(row.author_name), posted_as_club_id: textOrNull(row.posted_as_club_id),
    ...imageFields(row, write),
    media_type: textOrNull(row.media_type),
    moderation_status: typeof row.moderation_status === "string" ? row.moderation_status : "",
    hidden_by_admin: row.hidden_by_admin === true, flagged_for_review: row.flagged_for_review === true, reported_count: feedCount(row.reported_count),
    created_at: typeof row.created_at === "string" ? row.created_at : "", published_at: textOrNull(row.published_at),
    pruefung: textOrNull(row.pruefung), vorlage_grund: textOrNull(row.vorlage_grund), ort_area_id: textOrNull(row.ort_area_id), ort_herkunft: textOrNull(row.ort_herkunft),
    leinwand_wunsch: row.leinwand_wunsch === true, leinwand: row.leinwand === true, personen: textOrNull(row.personen),
    meldung_offen: row.meldung_offen === true, vorlaeufig_verborgen: row.vorlaeufig_verborgen === true, freigabe_stand: textOrNull(row.freigabe_stand),
    meldungen: Array.isArray(row.meldungen) ? row.meldungen.slice(0, 100).map(feedReportView) : [],
  };
}

/** The answer of a decision over reports, field by field. */
export function feedDecisionView(value: JsonValue): JsonObject {
  const row = asObject(value);
  return {
    report_ids: Array.isArray(row.report_ids) ? row.report_ids.filter((id): id is string => typeof id === "string").slice(0, 100) : [],
    entscheidung: typeof row.entscheidung === "string" ? row.entscheidung : "",
    meldung_offen: row.meldung_offen === true, vorlaeufig_verborgen: row.vorlaeufig_verborgen === true, hidden_by_admin: row.hidden_by_admin === true,
  };
}

/** The freigabe_stand the preview bound, if there is one. */
export function boundStand(bound: JsonObject | undefined): string | undefined {
  return typeof bound?.freigabe_stand === "string" && bound.freigabe_stand !== "" ? bound.freigabe_stand : undefined;
}

/** Reads the event's whole moderation list page by page until `pick` finds what it looks for. */
async function scanModeration<T>(eventId: string, client: ComvenioApiClient, context: RequestContext, pick: (items: JsonObject[]) => T | null): Promise<T | null> {
  for (let page = 0; page < FEED_MODERATION_PAGES; page += 1) {
    const rows = await client.request<JsonValue>({
      method: "GET", service: "message", path: `/event-feed/${encodeURIComponent(eventId)}/moderation`, context,
      query: { include_published: "true", limit: String(FEED_MODERATION_PAGE), offset: String(page * FEED_MODERATION_PAGE) },
    });
    const items = Array.isArray(rows) ? rows.map(asObject) : [];
    const hit = pick(items);
    if (hit !== null) return hit;
    if (items.length < FEED_MODERATION_PAGE) break;
  }
  return null;
}

/** The post's row in the event's whole moderation list (published posts included), or null. */
export function findFeedPost(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject | null> {
  return scanModeration(String(input.event_id), client, context, (items) => items.find((item) => sameId(item.id, input.post_id)) ?? null);
}

/**
 * The post of the call must be in the moderation list of its event, which the CLI has bound to the
 * selected club before (GF21-A3): otherwise a planner of two clubs could decide on a post of the
 * other club in this club's context. Nothing is written before.
 */
export async function requireFeedPost(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonObject> {
  const row = await findFeedPost(input, client, context);
  if (row === null) throw refuse(context, "NOT_FOUND", "feed_post_unknown", "Dieser Beitrag gehört nicht zu diesem Event.");
  return row;
}

/**
 * The report (and every further report of the call) must stand in the `meldungen` of one post of the
 * event's moderation list. The further reports must belong to the same post as the first (v2.1 § 5 Nr. 5).
 */
export async function requireFeedReports(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<{ post: JsonObject; reports: JsonObject[] }> {
  const unknown = () => refuse(context, "NOT_FOUND", "feed_report_unknown", "Diese Meldung gehört nicht zu diesem Event.");
  const post = await scanModeration(String(input.event_id), client, context, (items) =>
    items.find((item) => Array.isArray(item.meldungen) && item.meldungen.some((report) => sameId(asObject(report).id, input.report_id))) ?? null);
  if (post === null) throw unknown();
  const own = (Array.isArray(post.meldungen) ? post.meldungen : []).map(asObject);
  const wanted = [input.report_id, ...(Array.isArray(input.weitere_report_ids) ? input.weitere_report_ids : [])];
  const reports: JsonObject[] = [];
  for (const id of wanted) {
    const report = own.find((item) => sameId(item.id, id));
    if (!report) throw unknown();
    if (!reports.includes(report)) reports.push(report);
  }
  return { post, reports };
}

const PLACE_HOW: Readonly<Record<string, string>> = { qr: "über QR-Code", angabe: "nach Angabe des Gasts", standort: "über den Standort des Geräts" };
const PERSONS_WORDS: Readonly<Record<string, string>> = { keine: "keine erkennbaren Personen", einverstanden: "alle einverstanden (bei Kindern die Eltern)" };
const CHECK_WORDS: Readonly<Record<string, string>> = { unauffaellig: "unauffällig", auffaellig: "auffällig", nicht_geprueft: "nicht geprüft" };

/** A service word in words; an unknown one stays as it is (GF21-A5), a missing one is said so. */
const inWords = (table: Readonly<Record<string, string>>, value: JsonValue | undefined, missing: string): string =>
  typeof value === "string" && value !== "" ? (table[value] ?? clean(value, 60)) : missing;

/** The name of the area, as the planner reads it; null when it cannot be read (the preview then says so). */
async function areaName(eventId: string, areaId: JsonValue | undefined, client: ComvenioApiClient, context: RequestContext): Promise<string | null> {
  try {
    const rows = await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/areas/by-event/${encodeURIComponent(eventId)}`, context });
    const found = Array.isArray(rows) ? rows.map(asObject).find((item) => sameId(item.id, areaId)) : undefined;
    return found && typeof found.name === "string" && found.name.trim() !== "" ? clean(found.name, 100) : null;
  } catch (error) {
    if (isConnectorError(error)) return null;
    throw error;
  }
}

function placeWords(row: JsonObject, name: string | null): string {
  if (typeof row.ort_area_id !== "string" || row.ort_area_id === "") return "kein Ort angegeben";
  const where = name ?? "ein Bereich dieser Veranstaltung";
  const how = typeof row.ort_herkunft === "string" && row.ort_herkunft !== "" ? (PLACE_HOW[row.ort_herkunft] ?? clean(row.ort_herkunft, 40)) : "";
  return how === "" ? where : `${where}, ${how}`;
}

/** The moment as the person who decides sees it (the planner's wording); text and name stay out of the dialog sentence. */
function reviewEffect(row: JsonObject, place: string): JsonObject {
  return {
    type: "feed_post_review", post_id: typeof row.id === "string" ? row.id : null,
    text: typeof row.body === "string" ? row.body.slice(0, 2_000) : null,
    author_name: typeof row.author_name === "string" ? clean(row.author_name, 400) : null,
    ort: place, pruefung: typeof row.pruefung === "string" ? clean(row.pruefung, 80) : null,
    personen: typeof row.personen === "string" ? clean(row.personen, 80) : null,
    leinwand_wunsch: row.leinwand_wunsch === true, meldung_offen: row.meldung_offen === true,
    // The preview never carries an address; the notice follows the table of § 1 Nr. 4.
    bild_hinweis: hasImage(row) ? (feedPostReleased(row) ? null : withheldNotice(row)) : null,
  };
}

function factsSentence(row: JsonObject, place: string): string {
  const parts = [
    `Leinwand-Wunsch des Gasts: ${row.leinwand_wunsch === true ? "ja" : "nein"}.`,
    `Ort: ${place}.`,
    `Personen: ${inWords(PERSONS_WORDS, row.personen, "keine Angabe")}.`,
    `Prüfung: ${inWords(CHECK_WORDS, row.pruefung, "keine Angabe")}.`,
  ];
  if (hasImage(row) && !feedPostReleased(row)) parts.push(`${withheldNotice(row)}.`);
  if (row.meldung_offen === true) parts.push("Eine Meldung ist offen: der Dienst lehnt jede Freigabe ab (meldung_offen).");
  return parts.join(" ");
}

const SEE_EFFECTS = "Text, Name und Ort des Moments stehen in den Wirkungen (feed_post_review).";

/**
 * guest-feed v2.1 § 1 Nr. 2, 3, 4: the preview of a release, of putting a moment on the canvas and of a
 * decision over reports. It reads the post (or report) in the moderation list of the event and refuses
 * before anything is previewed when it is not there. For a release and the canvas it binds the
 * freigabe_stand of the post as read now: the confirmation sends exactly this one (GF21-A1).
 */
export async function feedReviewPreview(
  operation: string,
  input: JsonObject,
  context: RequestContext,
  client: ComvenioApiClient,
): Promise<{ effects: JsonValue[]; safe_summary: string; bound?: JsonObject }> {
  if (operation === "report_decide") return reportDecisionPreview(input, context, client);
  const row = await requireFeedPost(input, client, context);
  if (operation === "approve" || input.leinwand === true) requireImageReleasable(row, operation === "leinwand" ? "leinwand" : "approve", context);
  const place = placeWords(row, typeof row.ort_area_id === "string" ? await areaName(String(input.event_id), row.ort_area_id, client, context) : null);
  const stand = typeof row.freigabe_stand === "string" && row.freigabe_stand !== "" ? row.freigabe_stand : undefined;
  let lead: string;
  const effects: JsonValue[] = [];
  if (operation === "leinwand") {
    effects.push({ type: "feed_post_leinwand" });
    lead = "Der Moment kommt auf die Leinwand der Veranstaltung und ist dort öffentlich zu sehen.";
  } else {
    effects.push({ type: "feed_post_approved" });
    lead = input.leinwand === false
      ? "Nur Seite: Der Moment wird freigegeben und erscheint in den Momenten der öffentlichen Eventseite, nicht auf der Leinwand."
      : input.leinwand === true
        ? "Seite und Leinwand: Der Moment wird freigegeben und erscheint in den Momenten der öffentlichen Eventseite und auf der Leinwand."
        : "Der Moment wird freigegeben und erscheint in den Momenten der öffentlichen Eventseite; auf die Leinwand kommt er, wenn der Gast es wünscht und Ort und Angabe zu Personen vorliegen.";
  }
  effects.push(reviewEffect(row, place));
  const safe = `${lead} ${factsSentence(row, place)} ${PERSONS_NOTICE} ${SEE_EFFECTS}`;
  return { effects, safe_summary: safe.slice(0, SUMMARY_MAX), ...(stand ? { bound: { freigabe_stand: stand } } : {}) };
}

async function reportDecisionPreview(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<{ effects: JsonValue[]; safe_summary: string }> {
  const { post, reports } = await requireFeedReports(input, client, context);
  if (input.entscheidung === "bleibt") requireImageReleasable(post, "report_decide", context);
  const place = placeWords(post, null);
  const decision = input.entscheidung === "entfernt" ? "entfernt" : "bleibt";
  const grounds = [...new Set(reports.map((report) => typeof report.grund === "string" ? clean(report.grund, 40) : "").filter((word) => word !== ""))].slice(0, 5);
  const effects: JsonValue[] = [
    {
      type: "feed_report_decision", post_id: typeof post.id === "string" ? post.id : null, entscheidung: decision,
      reports: reports.slice(0, 51).map((report) => {
        const view = feedReportView(report);
        return { id: view.id ?? null, grund: view.grund ?? null, begruendung: view.begruendung ?? null, betroffen: view.betroffen ?? null };
      }),
    },
    reviewEffect(post, place),
  ];
  const count = reports.length;
  const consequence = decision === "entfernt"
    ? "Folge „entfernt“: verborgen, Mitteilung an Meldende und Absender."
    : "Folge „bleibt“: wieder sichtbar, Mitteilung an Meldende und Absender.";
  const affected = decision === "bleibt" && reports.some((report) => typeof report.betroffen === "string" && report.betroffen !== "");
  const safe = [
    `Entscheidung über ${count} ${count === 1 ? "Meldung" : "Meldungen"}${grounds.length > 0 ? ` (${grounds.join(", ")})` : ""}.`,
    consequence,
    "Die Begründung geht in der Mitteilung an die Meldenden mit.",
    affected ? "Eine betroffene Person hat gemeldet; nur ‚entfernt‘ ist möglich." : "",
    "Meldungen und Moment stehen in den Wirkungen.",
  ].filter((part) => part !== "").join(" ");
  return { effects, safe_summary: safe.slice(0, SUMMARY_MAX) };
}
