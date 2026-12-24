import {
  createConnectorError,
  isConnectorError,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";
import type {
  ComvenioApiClient,
  ComvenioHttpMethod,
} from "@comvenio/comvenio-client";

import { fieldNotSavedError } from "../../field-not-saved.ts";
import {
  redactAssignment,
  redactClubSettings,
  redactMemberDetail,
  redactMemberList,
  redactMemberListItem,
  redactPermissionMatrix,
  redactPositionRole,
  redactWhoami,
} from "./privacy.ts";
import type { K7ActionHandler, K7ActionId, K7ConfirmationPreparer } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };

function record(value: JsonValue): JsonObject {
  if (value === null || Array.isArray(value) || typeof value !== "object") {
    throw new Error("Die validierte Adaptereingabe ist kein Objekt.");
  }
  return value;
}

function nested(value: JsonValue, key: string): JsonObject {
  const candidate = record(value)[key];
  if (candidate === null || Array.isArray(candidate) || typeof candidate !== "object") {
    throw new Error(`Die validierte Adaptereingabe enthält kein Objekt ${key}.`);
  }
  return candidate;
}

function string(value: JsonValue, key: string): string {
  const candidate = record(value)[key];
  if (typeof candidate !== "string") throw new Error(`Die validierte Adaptereingabe enthält kein ${key}.`);
  return candidate;
}

function without(source: JsonObject, keys: readonly string[]): JsonObject {
  return Object.fromEntries(Object.entries(source).filter(([key]) => !keys.includes(key)));
}

function automationPath(input: JsonValue): string {
  return `/automations/${string(input, "club_id")}/${string(input, "automation_id")}`;
}

function versionQuery(input: JsonValue): Record<string, string> {
  const version = record(input).expected_version;
  return typeof version === "number" ? { expected_version: String(version) } : {};
}

/** Personas of a founded club are bound to the caller's club by an origin note (dev-personas-own-club v1). */
function foundedClubQuery(input: JsonValue): { query?: Record<string, string> } {
  const value = record(input).founded_club_id;
  return typeof value === "string" ? { query: { founded_club_id: value } } : {};
}

const PERSONA_ANSWER_FIELDS = [
  "user_id", "name", "email", "grant_id", "expires_at", "founded_club_id", "club_id", "member_id", "client_id",
] as const;

/**
 * A persona answer of 01/04 reduced to the released fields (dev-personas-kennwort v1 § 6.2): only
 * these reach the caller and the stored record of the write, which a repeat with the same key
 * answers from. An answer that still carries a grant secret comes from an auth-service before
 * § 6.2: it made its own secret and ignored the hash, so the caller's stored secret does not work.
 * That is no success; the write stays an unknown outcome (the key stays held) and the secret is
 * dropped here.
 */
function personaCreatedAnswer(answer: JsonValue, context: RequestContext): JsonObject {
  const source = answer !== null && typeof answer === "object" && !Array.isArray(answer) ? answer : {};
  if (Object.hasOwn(source, "client_secret")) {
    throw createConnectorError({
      code: "UPSTREAM_UNAVAILABLE",
      message: "Der Dienst hat ein eigenes Grant-Secret erzeugt; die Persona ist mit dem gesendeten Hash nicht nutzbar.",
      detail: "PERSONA_SECRET_FROM_SERVICE",
      request_id: context.request_id,
      retryable: false,
    });
  }
  const picked = scalarFields(source, PERSONA_ANSWER_FIELDS);
  const founded = source.founded_club;
  if (founded !== null && typeof founded === "object" && !Array.isArray(founded)) {
    picked.founded_club = scalarFields(founded, ["id", "name", "slug"]);
  }
  return picked;
}

/**
 * Only the named fields, and only with a scalar value (string, number, boolean, null): a field
 * that unexpectedly holds an object or array is dropped whole, so nothing nested reaches the
 * caller or the stored record of the write, which is kept before the output schema is checked.
 */
function scalarFields(source: JsonObject, keys: readonly string[]): JsonObject {
  const picked: JsonObject = {};
  for (const key of keys) {
    const value = source[key];
    if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") picked[key] = value;
  }
  return picked;
}

async function request(
  client: ComvenioApiClient,
  context: RequestContext,
  method: ComvenioHttpMethod,
  service: string,
  path: string,
  options: { query?: Record<string, string>; body?: JsonValue; timeout_ms?: number } = {},
): Promise<JsonValue> {
  return client.request({ method, service, path, context, ...options });
}

/**
 * Creates or changes a team. A member-service that does not know the age class yet drops it without a word
 * (sport-register v1): the answer then lacks it, and the caller hears that everything else was saved.
 */
async function writeTeam(client: ComvenioApiClient, context: RequestContext, method: "POST" | "PATCH", path: string, body: JsonObject): Promise<JsonValue> {
  const saved = await request(client, context, method, "member", path, { body });
  if (body.age_key !== undefined && (saved as JsonObject | null)?.age_key !== body.age_key) throw fieldNotSavedError(context, ["age_key"]);
  return saved;
}

/**
 * Reads an object of the club-service or message-service by id and refuses it unless it belongs
 * to the club of the sign-in (contract cli-organigramm-messenger v1 § 3): the services check only
 * membership in the object's own club, which a person in two clubs also has.
 */
async function ownClubObject(
  client: ComvenioApiClient,
  context: RequestContext,
  service: string,
  path: string,
  clubId: string,
): Promise<JsonObject> {
  const value = await request(client, context, "GET", service, path);
  const item = value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
  if (item.club_id !== clubId) {
    throw createConnectorError({
      code: "TENANT_MISMATCH",
      message: "Das Objekt gehört nicht zum Verein der Anmeldung.",
      request_id: context.request_id,
      retryable: false,
    });
  }
  return item;
}

/** Group and department named for a position must be the club's own (§ 1). */
async function positionReferences(client: ComvenioApiClient, context: RequestContext, clubId: string, fields: JsonObject): Promise<void> {
  if (typeof fields.group_id === "string") await ownClubObject(client, context, "club", `/groups/${fields.group_id}`, clubId);
  if (typeof fields.department_id === "string") {
    await ownClubObject(client, context, "club", `/departments/by_dep_id/${fields.department_id}`, clubId);
  }
}

// Person ids never leave the connector (§§ 1, 2): removed before the write flow stores a result.
const PERSON_FIELDS = ["created_by", "updated_by", "deleted_by", "sender_user_id", "pinned_by", "metadata", "reactions", "quoted_message"] as const;
const DESCRIPTION_LIMIT = 4_000;

/** Drops person ids and shortens a long description with a visible mark (§ 3). */
function publicItem(value: JsonValue): JsonValue {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  const item = without(value, PERSON_FIELDS);
  if (typeof item.description === "string" && item.description.length > DESCRIPTION_LIMIT) {
    item.description = `${item.description.slice(0, DESCRIPTION_LIMIT - 1)}…`;
  }
  return item;
}

/** Mentions are written as "@<user id>" into the text (mobile app): shown as "@Erwähnung". */
const MENTION = /@[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;

/** A message without the sender's id: only whether the caller wrote it (§ 2). */
function publicMessage(value: JsonValue, context: RequestContext): JsonValue {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  const sender = value.sender_user_id;
  const message = publicItem(value) as JsonObject;
  if (typeof message.content === "string") message.content = message.content.replace(MENTION, "@Erwähnung");
  return { ...message, own: typeof sender === "string" && sender === context.subject_id };
}

// Personal chats (direct messages, the club agent, inboxes, support) are not club channels (§ 2).
const PERSONAL_CONTEXTS = new Set(["direct", "club_agent_dm", "automation_inbox", "agent_session", "support_channel", "feedback_channel"]);
function isClubChannel(item: JsonObject, clubId: string): boolean {
  return item.club_id === clubId && (item.channel_type === "group" || item.channel_type === "announcement")
    && !PERSONAL_CONTEXTS.has(String(item.context_type));
}

/** Reads a channel and refuses it unless it is a club channel of the sign-in's club. */
async function ownClubChannel(client: ComvenioApiClient, context: RequestContext, channelId: string, clubId: string): Promise<JsonObject> {
  const channel = await ownClubObject(client, context, "message", `/channels/${channelId}`, clubId);
  if (!isClubChannel(channel, clubId)) {
    throw createConnectorError({ code: "TENANT_MISMATCH", message: "Das ist kein Kanal des Vereins.", request_id: context.request_id, retryable: false });
  }
  return channel;
}

async function mutableRole(
  client: ComvenioApiClient,
  context: RequestContext,
  roleId: string,
): Promise<JsonObject> {
  const current = await request(client, context, "GET", "role", `/roles/${roleId}`);
  const role = record(current);
  if (role.is_protected === true) {
    throw new Error("Geschützte Rollen dürfen nicht verändert werden.");
  }
  return role;
}

// Contract calendar-sync-duplicates v1 §2: the counts the cleanup shows and the
// fingerprint (sha256 hex over the event ids to remove) it sends back.
const DUPLICATE_COUNTS = [
  "fixtures", "keep_count", "remove_count", "remove_cancelled_count", "skipped_count", "ambiguous_fixtures",
] as const;
const FINGERPRINT = /^[0-9a-f]{64}$/u;

interface DuplicatePlan {
  counts: Record<(typeof DUPLICATE_COUNTS)[number], number>;
  fingerprint: string;
}

async function duplicatePlan(
  client: ComvenioApiClient,
  context: RequestContext,
  subscriptionId: string,
): Promise<DuplicatePlan> {
  const answer = await request(client, context, "GET", "event", `/calendar-subscriptions/${subscriptionId}/duplicates`);
  const invalid = () => new Error("Der Fachservice hat keine gültige Duplikat-Vorschau geliefert.");
  if (answer === null || Array.isArray(answer) || typeof answer !== "object") throw invalid();
  const counts = {} as DuplicatePlan["counts"];
  for (const key of DUPLICATE_COUNTS) {
    const value = answer[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid();
    counts[key] = value;
  }
  const fingerprint = answer.fingerprint;
  if (typeof fingerprint !== "string" || !FINGERPRINT.test(fingerprint)) throw invalid();
  return { counts, fingerprint };
}

function alreadyClean(subscriptionId: string, plan: DuplicatePlan): JsonValue {
  return {
    subscription_id: subscriptionId,
    removed_count: 0,
    skipped_count: plan.counts.skipped_count,
    dismissed_clarifications: 0,
    already_clean: true,
    preview: plan.counts,
  };
}

function rows(value: JsonValue): JsonValue[] {
  if (!Array.isArray(value)) throw new Error("Der Fachservice hat keine Liste geliefert.");
  return value;
}

function permissionRecord(value: JsonValue): Record<string, boolean> {
  const entries = rows(value).map((entry) => {
    const item = record(entry);
    if (typeof item.permission_key !== "string" || typeof item.allowed !== "boolean") {
      throw new Error("Der Fachservice hat eine ungültige Permission geliefert.");
    }
    return [item.permission_key, item.allowed] as const;
  });
  return Object.fromEntries(entries);
}

async function currentPermissionMatrix(
  client: ComvenioApiClient,
  context: RequestContext,
  roleId: string,
): Promise<Record<string, boolean>> {
  const [current, definitions] = await Promise.all([
    request(client, context, "GET", "role", `/permissions/by-role/${roleId}`),
    request(client, context, "GET", "role", "/permission-definitions/"),
  ]);
  const currentValues = permissionRecord(current);
  for (const definition of rows(definitions)) {
    const key = record(definition).key;
    if (typeof key === "string" && !(key in currentValues)) currentValues[key] = false;
  }
  return Object.fromEntries(Object.entries(currentValues).sort(([left], [right]) => left.localeCompare(right)));
}

function valuesRecord(value: JsonValue): Record<string, boolean> {
  return Object.fromEntries(rows(value).map((entry) => {
    const item = record(entry);
    if (typeof item.permission_key !== "string" || typeof item.allowed !== "boolean") {
      throw new Error("Die validierte Permission-Matrix ist ungültig.");
    }
    return [item.permission_key, item.allowed] as const;
  }));
}


// ── Remove a club font family (homepage-geruest-modus v2.3 § 4.1) ─────────────

const FONT_ROLE_NAMES: Record<string, string> = { heading: "Überschrift", body: "Fließtext" };
const FONT_PHASE_NAMES: Record<string, string> = {
  PRE_EVENT: "vor der Veranstaltung", LIVE: "während der Veranstaltung", POST_EVENT: "nach der Veranstaltung",
};

// The sentence travels as `detail` as well; public-tool-error.ts lets only its reviewed forms
// (FONT_REFUSAL_FORMS) reach the customer (homepage-geruest-modus v2.3 § 4.1).
function fontError(context: RequestContext, code: Parameters<typeof createConnectorError>[0]["code"], message: string, retryable = false): Error {
  return createConnectorError({ code, message, detail: message, request_id: context.request_id, retryable });
}

/** A title as one line without quotation marks, so the sentence keeps its reviewed form. */
function cleanTitle(value: string): string {
  return value.replace(/[„“”"\s]+/gu, " ").trim().slice(0, 120).trim();
}

/** A club-service call of the font removal with its coded refusal (`{"detail": {"code": …}}`) kept. */
async function fontCall(
  client: ComvenioApiClient,
  context: RequestContext,
  method: ComvenioHttpMethod,
  path: string,
  options: { if_match?: string; body?: JsonValue } = {},
): Promise<{ value?: JsonValue; error?: unknown; status?: number; coded?: JsonObject }> {
  let status: number | undefined;
  let coded: JsonObject | undefined;
  try {
    const value = await client.request({
      method, service: "club", path, context, ...options,
      on_error_detail: (answer: number, detail: JsonValue) => {
        status = answer;
        if (detail !== null && typeof detail === "object" && !Array.isArray(detail)) coded = detail;
      },
    });
    return { value };
  } catch (error) {
    return { error, status, coded };
  }
}

async function eventTitle(client: ComvenioApiClient, context: RequestContext, eventId: unknown, titles: Map<string, string>): Promise<string> {
  const fallback = "eine Veranstaltung des Vereins";
  if (typeof eventId !== "string") return fallback;
  const known = titles.get(eventId);
  if (known !== undefined) return known;
  let title = fallback;
  try {
    const event = await request(client, context, "GET", "event", `/events/${eventId}`);
    const cleaned = event !== null && typeof event === "object" && !Array.isArray(event) && typeof event.title === "string"
      ? cleanTitle(event.title) : "";
    if (cleaned) title = `„${cleaned}“`;
  } catch {
    // Not readable for this sign-in: the neutral name stays.
  }
  titles.set(eventId, title);
  return title;
}

/** Where the family is still used, in customer language, with the way forward (§ 4.1). */
async function fontUsageText(client: ComvenioApiClient, context: RequestContext, usage: JsonObject): Promise<string> {
  const titles = new Map<string, string>();
  const parts: string[] = [];
  const roles = Array.isArray(usage.rollen) ? usage.rollen.filter((role): role is string => typeof role === "string") : [];
  for (const role of roles) if (FONT_ROLE_NAMES[role]) parts.push(`die Schriftrolle „${FONT_ROLE_NAMES[role]}“`);
  const pages = Array.isArray(usage.geruest) ? usage.geruest.slice(0, 10) : [];
  for (const hit of pages) {
    const item = hit !== null && typeof hit === "object" && !Array.isArray(hit) ? hit : {};
    const phase = typeof item.phase === "string" ? FONT_PHASE_NAMES[item.phase] : undefined;
    parts.push(`die Veranstaltungsseite von ${await eventTitle(client, context, item.event_id, titles)}${phase ? ` (${phase})` : ""}`);
  }
  const themes = Array.isArray(usage.themen) ? usage.themen.slice(0, 10) : [];
  for (const hit of themes) {
    const item = hit !== null && typeof hit === "object" && !Array.isArray(hit) ? hit : {};
    parts.push(`das Design-Thema von ${await eventTitle(client, context, item.event_id, titles)}`);
  }
  const more = (Array.isArray(usage.geruest) ? usage.geruest.length : 0) + (Array.isArray(usage.themen) ? usage.themen.length : 0)
    - pages.length - themes.length;
  if (more > 0) parts.push(`${more} weitere Stellen`);
  return `Die Schrift wird noch verwendet: ${parts.join(", ")}. `
    + "Erst die Schriftrolle im Vereinsdesign (cai.club.05.design) bzw. die Veranstaltungsseite oder das Thema auf eine andere Schrift umstellen, dann entfernen.";
}

/** The refusals of usage and removal by their code (§ 4.1 table). */
async function fontRefusal(
  client: ComvenioApiClient,
  context: RequestContext,
  answer: { error?: unknown; status?: number; coded?: JsonObject },
  phase: "preview" | "confirm",
): Promise<Error> {
  const code = typeof answer.coded?.code === "string" ? answer.coded.code : null;
  if (code === "font_in_use" && answer.coded) {
    const back = answer.coded.zurueckgesetzt === true ? "Die Schrift wurde gerade verwendet und bleibt eingetragen. " : "";
    return fontError(context, "CONFLICT", back + await fontUsageText(client, context, answer.coded));
  }
  if (code === "font_changed") return fontError(context, "CONFLICT", "Die Schrift wurde inzwischen geändert; Vorschau neu erzeugen.");
  if (code === "font_not_found") return fontError(context, "NOT_FOUND", "Diese Vereinsschrift gibt es nicht.");
  if (code === "font_cut_not_removable") return fontError(context, "VALIDATION_FAILED", "Einzelne Schnitte lassen sich noch nicht entfernen.");
  if (code === "font_id_ambiguous") {
    return fontError(context, "CONFLICT", "Die Kennung ist im Schriftregister des Vereins nicht eindeutig; bitte den Support kontaktieren.");
  }
  if (code === "font_usage_unavailable") {
    const back = answer.coded?.zurueckgesetzt === true ? " Die Schrift bleibt eingetragen." : "";
    return fontError(context, "UPSTREAM_UNAVAILABLE",
      `Ob die Schrift noch verwendet wird, ist gerade nicht feststellbar; nichts wurde entfernt.${back} Bitte später erneut versuchen.`, true);
  }
  if (phase === "preview" && code === null && isConnectorError(answer.error)
    && (answer.error.code === "NOT_FOUND" || (answer.error.code === "VALIDATION_FAILED" && /405|Method Not Allowed/u.test(answer.error.message)))) {
    return fontError(context, "UPSTREAM_UNAVAILABLE", "Das Entfernen von Vereinsschriften ist noch nicht verfügbar.");
  }
  return answer.error instanceof Error ? answer.error : fontError(context, "UPSTREAM_UNAVAILABLE", "Der Comvenio-Dienst hat nicht geantwortet.", true);
}

function fontPath(input: JsonValue): string {
  return `/clubs/${string(input, "club_id")}/settings/fonts/${string(input, "font_id")}`;
}

/** The preview: reads the usage; a used family gets no preview, a free one its sentence and the ETag. */
const prepareFontRemove: K7ConfirmationPreparer = async (input, context, client) => {
  const answer = await fontCall(client, context, "GET", `${fontPath(input)}/usage`);
  if (answer.value === undefined) throw await fontRefusal(client, context, answer, "preview");
  const usage = record(answer.value);
  const etag = usage.etag;
  const family = typeof usage.family === "string" ? usage.family.slice(0, 64) : "";
  const files = Array.isArray(usage.file_ids) ? usage.file_ids.length : 0;
  if (typeof etag !== "string" || !etag || !family || files < 1) {
    throw fontError(context, "UPSTREAM_UNAVAILABLE", "Der Comvenio-Dienst hat keine freigegebene Antwortform geliefert.");
  }
  if (usage.entfernbar !== true) throw fontError(context, "CONFLICT", await fontUsageText(client, context, usage));
  return {
    safe_summary: `Die Vereinsschrift „${family}“ (${files} ${files === 1 ? "Datei" : "Dateien"}) wird aus den Vereinsschriften entfernt. `
      + "Keine Schriftrolle, keine Veranstaltungsseite und kein Thema nutzt sie. "
      + "Die Schriftdateien bleiben gespeichert, bleiben öffentlich abrufbar und stehen mit ihren Kennungen in der Dateiliste des Vereins, "
      + "die jeder ohne Anmeldung einsehen kann. Die Familie kann mit den vorhandenen Datei-IDs wieder eingetragen oder neu hochgeladen werden.",
    bound: { etag, family, file_ids: usage.file_ids as JsonValue },
  };
};

/**
 * PUT of the settings. A list of fonts without a registered family is refused by the club-service
 * (409 font_remove_required, homepage-geruest-modus v2.3 § 2.3); the caller learns the way to remove one.
 */
async function settingsWrite(client: ComvenioApiClient, context: RequestContext, clubId: string, body: JsonObject): Promise<JsonValue> {
  const answer = await fontCall(client, context, "PUT", `/clubs/${clubId}/settings`, { body });
  if (answer.value !== undefined) return answer.value;
  if (answer.coded?.code === "font_remove_required") {
    const missing = Array.isArray(answer.coded.missing)
      ? answer.coded.missing.filter((value): value is string => typeof value === "string" && UUID_TEXT.test(value)).slice(0, 20)
      : [];
    throw fontError(context, "CONFLICT",
      "Die Schriftliste ließe eingetragene Vereinsschriften weg"
      + (missing.length ? ` (${missing.join(", ")})` : "")
      + ". Um eine einzelne Vereinsschrift aus dem Register zu entfernen, verwende die Aktion ‚Schrift entfernen‘ (cai.club.40.font_remove); "
      + "zum Ändern die vollständige Liste aus cai.club.03.settings senden.");
  }
  throw answer.error;
}

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

// ── Weekly preview (event-wochenvorschau v1 § 9.3, § 10) ──────────────────────

/**
 * The § 10 texts of the event-service and the ai-service (`{"detail": "<text>", "code": …}`),
 * read back to their code: the client keeps the text as `detail`, and only a reviewed code
 * reaches the person, with its fixed sentence (public-errors.ts). Any other text keeps the
 * generic answer of its status.
 */
const WEEKLY_PREVIEW_TEXTS: ReadonlyMap<string, { code: "PERMISSION_DENIED" | "NOT_FOUND" | "CONFLICT" | "VALIDATION_FAILED"; reason: string; nothing_written?: true }> = new Map([
  ["Dafür brauchst du Veranstaltungsrechte in dieser Abteilung.", { code: "PERMISSION_DENIED", reason: "weekly_preview_rights" }],
  ["Wochenvorschau nicht gefunden", { code: "NOT_FOUND", reason: "weekly_preview_not_found" }],
  ["Die Wochenvorschau wird gerade umgestellt. Bitte versuche es in ein paar Minuten erneut.", { code: "CONFLICT", reason: "weekly_preview_switch_in_progress" }],
  ["Die Wochenvorschau ist umgezogen. Bitte lade die Seite neu oder aktualisiere die Kommandozeile.", { code: "CONFLICT", reason: "weekly_preview_moved" }],
  ["Diese Anfrage wurde schon mit anderen Angaben gestellt.", { code: "CONFLICT", reason: "idempotency_conflict" }],
  ["Die Angaben für die Wochenvorschau passen nicht.", { code: "VALIDATION_FAILED", reason: "weekly_preview_invalid" }],
  // 502: the events could not be read; the service refused before it stored anything.
  ["Die Termine konnten gerade nicht geladen werden. Bitte versuche es gleich noch einmal.", { code: "CONFLICT", reason: "weekly_preview_source_unavailable", nothing_written: true }],
]);

function weeklyPreviewRefusal(context: RequestContext, reason: string): Error {
  return createConnectorError({ code: "CONFLICT", message: "Die Wochenvorschau ist gerade nicht möglich.", detail: reason, request_id: context.request_id, retryable: false });
}

/** Runs one call of the weekly preview and turns a § 10 text into its reviewed code. */
async function weeklyPreviewCall(context: RequestContext, run: () => Promise<JsonValue>): Promise<JsonValue> {
  try {
    return await run();
  } catch (error) {
    const known = isConnectorError(error) && error.detail !== undefined ? WEEKLY_PREVIEW_TEXTS.get(error.detail) : undefined;
    if (!known) throw error;
    throw createConnectorError({
      code: known.code,
      message: "Der Comvenio-Dienst hat die Wochenvorschau abgelehnt.",
      detail: known.reason,
      request_id: context.request_id,
      retryable: false,
      ...(known.nothing_written ? { nothing_written: true as const } : {}),
    });
  }
}

/**
 * § 5.9: the mode of the club. A 404 without a § 10 text means the event-service has no weekly
 * preview yet (part A not delivered): no club can be switched, so the mode is `alt` (as the
 * ai-service reads it). `rueckweg` counts as `umstellung`; both, and an unknown answer, stop here.
 */
async function weeklyPreviewMode(client: ComvenioApiClient, context: RequestContext, clubId: string): Promise<"alt" | "neu"> {
  let answer: JsonValue;
  try {
    answer = await weeklyPreviewCall(context, () => request(client, context, "GET", "event", `/weekly-previews/club/${clubId}/mode`));
  } catch (error) {
    if (isConnectorError(error) && error.code === "NOT_FOUND" && error.detail !== "weekly_preview_not_found") return "alt";
    throw error;
  }
  const mode = answer !== null && typeof answer === "object" && !Array.isArray(answer) ? answer.mode : undefined;
  if (mode === "alt" || mode === "neu") return mode;
  if (mode === "umstellung" || mode === "rueckweg") throw weeklyPreviewRefusal(context, "weekly_preview_switch_in_progress");
  // Nothing was sent yet: a refusal, not an unknown outcome.
  throw createConnectorError({
    code: "CONFLICT",
    message: "Der Stand der Wochenvorschau ist gerade nicht lesbar.",
    request_id: context.request_id,
    retryable: false,
  });
}

/** v1.2 W4.4, S5: every range of weekly_preview.create this CLI can show and keep. */
const AUTOMATION_KNOWN_RANGES = ["next_week", "next_7_days", "this_week", "today", "weekend"] as const;

/**
 * S10: the ai-service answers an outdated client with 409 {"detail": "automation_changed",
 * "reason": "automation_client_outdated"}; the client writes it as "automation_changed (reason:
 * automation_client_outdated)". The bare code counts as well.
 */
function isClientOutdated(detail: string | undefined): boolean {
  if (detail === undefined) return false;
  return detail === "automation_client_outdated"
    || (detail.startsWith("automation_changed (") && /(?:\(|, )reason: automation_client_outdated(?:,|\))/u.test(detail));
}

/**
 * v1.2 W5.2, W13 S1, S10: saving weekend is refused with 422 {"detail": "capability_input_invalid",
 * "field": "range", "reason": "weekend_club_only" | "weekend_not_switched"}; the client writes it as
 * "capability_input_invalid (field: range, reason: <reason>)". Each reason gets its own reviewed
 * code with the fixed sentence; any other refusal stays as it was.
 */
const WEEKEND_SAVE_REASONS: ReadonlySet<string> = new Set(["weekend_club_only", "weekend_not_switched"]);
const WEEKEND_SAVE_DETAIL = /^capability_input_invalid \((?:[^)]*, )?reason: ([a-z_]+)(?:,[^)]*)?\)$/u;

function weekendSaveRefusal(context: RequestContext, error: unknown): unknown {
  if (!isConnectorError(error) || error.code !== "VALIDATION_FAILED" || error.detail === undefined) return error;
  const reason = WEEKEND_SAVE_DETAIL.exec(error.detail)?.[1];
  if (reason === undefined || !WEEKEND_SAVE_REASONS.has(reason)) return error;
  return createConnectorError({
    code: "VALIDATION_FAILED",
    message: "Die Automatisierung wurde nicht gespeichert.",
    detail: reason,
    request_id: context.request_id,
    retryable: false,
  });
}

// Release of club data for Comvenio Studio (contract club-data-read v1 § 4.4). The confirmation
// carries the statements of the dialog; the contract's paragraph signs stay out of the customer text.
const STUDIO_SHARE_REGISTER_ORDER = [
  "club_profile", "events", "event", "program", "areas", "festival_head",
  "travel", "faq", "sponsors", "menu", "news",
] as const;
const STUDIO_SHARE_SCOPE = "Umfang: Studio liest nur, was Comvenio ohne Anmeldung ausgibt und was eure Schalter für Homepage, Termine und News öffentlich stellen. "
  + "Freitexte, Anreise und Bilder können Personen erkennbar machen.";
const STUDIO_SHARE_COPIES = "Kopien: Studio kann einen festen Stand (Snapshot) samt Bildern als Kopie speichern, um eine Präsentation abzunehmen.";
const STUDIO_SHARE_REVOCATION = "Widerruf: Nach dem Widerruf liest Studio nichts mehr; offene Ansichten in Studio enden spätestens nach 60 Sekunden; "
  + "gespeicherte Snapshots zeigt Studio nicht mehr an. Eine spätere neue Freigabe macht alte Snapshots nicht wieder sichtbar.";
const STUDIO_SPACE_TEXT = /^[a-z0-9][a-z0-9-]{2,63}$/u;

function studioSharePath(input: JsonValue): string {
  return `/clubs/${string(input, "club_id")}/studio-data-share`;
}

function studioRecipient(spaceId: string): string {
  return `Empfänger: Comvenio Studio (Produkt von TES), Bereich \`${spaceId}\`.`;
}

/** Sources in the order of the register; only known keys are named. */
function studioSourceList(value: JsonValue | undefined): string {
  const given = Array.isArray(value) ? value : [];
  return STUDIO_SHARE_REGISTER_ORDER.filter((source) => given.includes(source)).join(", ");
}

/** The active release as the club-service reads it, reduced to what a confirmation names. */
async function activeStudioShare(client: ComvenioApiClient, context: RequestContext, input: JsonValue): Promise<{ id: string; space: string; sources: string } | null> {
  const overview = await request(client, context, "GET", "club", studioSharePath(input));
  const active = overview !== null && typeof overview === "object" && !Array.isArray(overview) ? overview.active : undefined;
  if (active === null) return null;
  if (active === undefined || typeof active !== "object" || Array.isArray(active)
    || typeof active.id !== "string" || !UUID_TEXT.test(active.id)
    || typeof active.studio_space_id !== "string" || !STUDIO_SPACE_TEXT.test(active.studio_space_id)) {
    throw createConnectorError({
      code: "UPSTREAM_UNAVAILABLE", message: "Der Comvenio-Dienst hat keine freigegebene Antwortform geliefert.",
      request_id: context.request_id, retryable: false,
    });
  }
  return { id: active.id, space: active.studio_space_id, sources: studioSourceList(active.sources) };
}

function studioShareChanged(context: RequestContext): Error {
  return createConnectorError({
    code: "CONFLICT", message: "Die Freigabe für Comvenio Studio wurde seit der Vorschau geändert; nichts wurde gesendet.",
    detail: "share_changed", request_id: context.request_id, retryable: false, nothing_written: true,
  });
}

const prepareStudioShareSet: K7ConfirmationPreparer = async (input, context, client) => {
  const active = await activeStudioShare(client, context, input);
  const space = string(input, "studio_space_id");
  const effect = active === null
    ? ""
    : active.space === space
      ? ` Ersetzt die bestehende Freigabe für diesen Bereich (bisher: ${active.sources}).`
      : ` Widerruft die bestehende Freigabe für Bereich \`${active.space}\`; deren Snapshots zeigt Studio nicht mehr an.`;
  return {
    safe_summary: `Gibt Daten des Vereins für Comvenio Studio frei.${effect} ${studioRecipient(space)} `
      + `Quellen: ${studioSourceList(record(input).sources)}. ${STUDIO_SHARE_SCOPE} ${STUDIO_SHARE_COPIES} ${STUDIO_SHARE_REVOCATION}`,
    bound: { active_share_id: active?.id ?? null },
  };
};

const prepareStudioShareRevoke: K7ConfirmationPreparer = async (input, context, client) => {
  const active = await activeStudioShare(client, context, input);
  if (active === null) {
    throw createConnectorError({
      code: "NOT_FOUND", message: "Der Verein hat keine aktive Freigabe für Comvenio Studio.",
      detail: "share_not_found", request_id: context.request_id, retryable: false,
    });
  }
  return {
    safe_summary: `Widerruft die Freigabe der Vereinsdaten für Comvenio Studio. ${studioRecipient(active.space)} `
      + `Quellen bisher: ${active.sources}. ${STUDIO_SHARE_REVOCATION}`,
    bound: { share_id: active.id, studio_space_id: active.space },
  };
};

// Club switch for the sign-in with Comvenio Studio (contract comvenio-sign-in v3 § 4.9, § 6). The text
// `verein-1` belongs to the club-service; the connector shows it and sends back only its hash.
const SIGN_IN_PATH_SUFFIX = "studio-sign-in-permission";
const SHA256_TEXT = /^[0-9a-f]{64}$/u;
const SUMMARY_MAX = 1_000;

function signInPath(input: JsonValue): string {
  return `/clubs/${string(input, "club_id")}/${SIGN_IN_PATH_SUFFIX}`;
}

type SignInState = { active_id: string | null; notice_sha256: string; version: string; paragraphs: string[] };

/** The permission as the club-service reads it, reduced to what a confirmation names and binds. */
async function signInState(client: ComvenioApiClient, context: RequestContext, input: JsonValue): Promise<SignInState> {
  const overview = await request(client, context, "GET", "club", signInPath(input));
  const body = overview !== null && typeof overview === "object" && !Array.isArray(overview) ? overview : {};
  const active = body.active;
  const notice = body.notice !== null && typeof body.notice === "object" && !Array.isArray(body.notice) ? body.notice : {};
  const paragraphs = Array.isArray(notice.paragraphs) ? notice.paragraphs.filter((p): p is string => typeof p === "string") : [];
  const activeId = active !== null && active !== undefined && typeof active === "object" && !Array.isArray(active) ? active.permission_id : null;
  if ((active !== null && !(typeof activeId === "string" && UUID_TEXT.test(activeId)))
    || typeof notice.sha256 !== "string" || !SHA256_TEXT.test(notice.sha256) || typeof notice.version !== "string" || paragraphs.length === 0) {
    throw createConnectorError({
      code: "UPSTREAM_UNAVAILABLE", message: "Der Comvenio-Dienst hat keine freigegebene Antwortform geliefert.",
      request_id: context.request_id, retryable: false,
    });
  }
  return { active_id: active === null ? null : (activeId as string), notice_sha256: notice.sha256, version: notice.version, paragraphs };
}

function signInChanged(context: RequestContext, detail: "permission_conflict" | "notice_outdated"): Error {
  return createConnectorError({
    code: "CONFLICT", detail, request_id: context.request_id, retryable: false, nothing_written: true,
    message: detail === "notice_outdated"
      ? "Der Text für die Vereinsleitung hat sich seit der Vorschau geändert; nichts wurde gesendet."
      : "Die Erlaubnis für die Anmeldung mit Comvenio wurde seit der Vorschau geändert; nichts wurde gesendet.",
  });
}

const prepareSignInSet: K7ConfirmationPreparer = async (input, context, client) => {
  const state = await signInState(client, context, input);
  const head = state.active_id === null
    ? "Erlaubt die Anmeldung mit Comvenio für Comvenio Studio: Mitglieder dürfen ihre Mitgliedschaft an Comvenio Studio geben. "
    : "Die Erlaubnis ist schon aktiv; es ändert sich nichts. ";
  const tail = ` Text ${state.version} (Prüfsumme ${state.notice_sha256.slice(0, 12)}); alle Absätze: cai.club.45.studio_sign_in_permission_get, Feld notice.`;
  // The confirmation holds 1000 characters: the paragraphs of the text in their order, word for word,
  // as many as fit whole; the complete text stays readable through the get action.
  let shown = "";
  for (const paragraph of state.paragraphs) {
    const next = shown === "" ? paragraph : `${shown} ${paragraph}`;
    if (head.length + next.length + tail.length > SUMMARY_MAX) break;
    shown = next;
  }
  return {
    safe_summary: `${head}${shown}${tail}`.slice(0, SUMMARY_MAX),
    bound: { active_permission_id: state.active_id, notice_sha256: state.notice_sha256 },
  };
};

const prepareSignInRevoke: K7ConfirmationPreparer = async (input, context, client) => {
  const state = await signInState(client, context, input);
  if (state.active_id === null) {
    throw createConnectorError({
      code: "NOT_FOUND", message: "Der Verein hat keine aktive Erlaubnis für die Anmeldung mit Comvenio.",
      detail: "permission_not_found", request_id: context.request_id, retryable: false,
    });
  }
  return {
    safe_summary: "Nimmt die Erlaubnis zurück, dass Mitglieder ihre Mitgliedschaft an Comvenio Studio geben dürfen. "
      + "Ab dann zeigt und gibt Comvenio den Verein bei keiner neuen Anmeldung mehr weiter; bereits erteilte "
      + "Einwilligungen von Mitgliedern und gesendete Anfragen bleiben unberührt.",
    bound: { permission_id: state.active_id },
  };
};

function studioPreviewMissing(context: RequestContext): Error {
  return createConnectorError({
    code: "CONFIRMATION_MISMATCH", message: "Die Vorschau fehlt; erst die Vorschau erzeugen, dann bestätigen.",
    request_id: context.request_id, retryable: false,
  });
}

/**
 * dev-personas-kennwort v2 § E Nr. 1: the self actions 07 to 09. Only the persona itself, with its
 * own grant; another person is refused before anything is sent (the auth-service checks the actor
 * token again, § B.1, § C.2).
 */
function personaSelf(input: JsonValue, context: RequestContext, message: string): string {
  const userId = string(input, "user_id");
  if (userId !== context.subject_id) {
    throw createConnectorError({ code: "PERMISSION_DENIED", message, request_id: context.request_id, retryable: false });
  }
  return userId;
}

/** § C.4: the preview of leaving names the persona and the target club; nothing is read or sent. */
const preparePersonaClubLeave: K7ConfirmationPreparer = async (input, context) => {
  const userId = personaSelf(input, context, "Aus einem Verein tritt nur die Persona selbst aus.");
  const target = string(input, "target_club_id");
  return {
    safe_summary: `Beendet die Mitgliedschaft der Test-Persona ${userId} im Verein ${target} (Testfamilie, nur DEV). `
      + "Der Datensatz wird gelöscht markiert; ist die Mitgliedschaft dort verändert worden (weitere Rolle, Abteilung, "
      + "Position oder Foto), bleibt sie unverändert und der Dienst antwortet mit PERSONA_MEMBERSHIP_CHANGED.",
    bound: { user_id: userId, target_club_id: target },
  };
};

const PERSONA_REISSUE_FIELDS = [
  "user_id", "club_id", "email", "grant_id", "client_id", "expires_at", "founded_club_id", "replayed",
] as const;

/** persona-grant-reissue v1 § 4: a persona never reissues itself; refused before anything is sent. */
function refusePersonaSelf(input: JsonValue, context: RequestContext): string {
  const userId = string(input, "user_id");
  if (userId === context.subject_id) {
    throw createConnectorError({
      code: "PERMISSION_DENIED", message: "Eine Persona stellt ihren eigenen Zugang nicht neu aus.",
      request_id: context.request_id, retryable: false,
    });
  }
  return userId;
}

/**
 * § 8: the preview names the persona's active grant with grant_id and created_at, read from the
 * club's persona list (the reissue ends the access of every machine that holds it, § 2.5).
 */
const preparePersonaReissue: K7ConfirmationPreparer = async (input, context, client) => {
  const userId = refusePersonaSelf(input, context);
  const listed = await request(client, context, "GET", "auth", "/dev/personas", foundedClubQuery(input));
  const row = (Array.isArray(listed) ? listed : [])
    .map((entry) => (entry !== null && typeof entry === "object" && !Array.isArray(entry) ? entry : {}) as JsonObject)
    .find((entry) => entry.user_id === userId);
  const text = (value: JsonValue | undefined) => (typeof value === "string" ? value.slice(0, 120) : null);
  const name = text(row?.name);
  const who = name ? `„${name}“ (${userId})` : userId;
  const grantId = text(row?.grant_id);
  const summary = grantId
    ? `Stellt den Zugang der Test-Persona ${who} neu aus. Widerrufen wird ihr aktiver Zugang ${grantId}, `
      + `ausgestellt ${text(row?.created_at) ?? "unbekannt"}; jeder andere Rechner mit diesem Zugang verliert ihn.`
    : `Stellt den Zugang der Test-Persona ${who} neu aus. Die Liste des Vereins zeigt für sie keinen aktiven Zugang.`;
  return { safe_summary: summary, bound: { active_grant_id: grantId } };
};

export const K7_CONFIRMATION_PREPARERS: Readonly<Partial<Record<K7ActionId, K7ConfirmationPreparer>>> = Object.freeze({
  "cai.persona.06.reissue": preparePersonaReissue,
  "cai.persona.09.club_leave": preparePersonaClubLeave,
  "cai.club.40.font_remove": prepareFontRemove,
  "cai.club.43.studio_share_set": prepareStudioShareSet,
  "cai.club.44.studio_share_revoke": prepareStudioShareRevoke,
  "cai.club.46.studio_sign_in_permission_set": prepareSignInSet,
  "cai.club.47.studio_sign_in_permission_revoke": prepareSignInRevoke,
});

const handlers: Partial<Record<K7ActionId, K7ActionHandler>> = {
  async "cai.whoami.01.whoami"(_input, context, client) {
    return redactWhoami(await request(client, context, "GET", "user", "/users/me"), context);
  },

  async "cai.club.02.update"(input, context, client) {
    const clubId = string(input, "club_id");
    return request(client, context, "PUT", "club", `/clubs/${clubId}`, { body: nested(input, "changes") });
  },
  async "cai.club.03.settings"(input, context, client) {
    const result = await request(client, context, "GET", "club", `/clubs/${string(input, "club_id")}/settings`);
    return redactClubSettings(result);
  },
  async "cai.club.04.settings_update"(input, context, client) {
    return redactClubSettings(await settingsWrite(client, context, string(input, "club_id"), nested(input, "settings")));
  },
  async "cai.club.05.design"(input, context, client) {
    return redactClubSettings(await settingsWrite(client, context, string(input, "club_id"), { design_settings: nested(input, "design_settings") }));
  },
  async "cai.club.06.department_list"(input, context, client) {
    const data = record(input);
    const suffix = data.tree === true ? "/tree" : "";
    return request(client, context, "GET", "club", `/departments/by_club/${string(input, "club_id")}${suffix}`);
  },
  async "cai.club.07.department_show"(input, context, client) {
    return request(client, context, "GET", "club", `/departments/by_dep_id/${string(input, "department_id")}`);
  },
  async "cai.club.08.department_add"(input, context, client) {
    return request(client, context, "POST", "club", `/departments/${string(input, "club_id")}`, {
      body: nested(input, "department"),
    });
  },
  async "cai.club.09.department_update"(input, context, client) {
    return request(client, context, "PUT", "club", `/departments/${string(input, "department_id")}`, {
      body: nested(input, "changes"),
    });
  },
  async "cai.club.10.department_delete"(input, context, client) {
    const id = string(input, "department_id");
    await request(client, context, "DELETE", "club", `/departments/${id}`);
    return { deleted: true, id };
  },
  async "cai.club.11.weekly_preview_create"(input, context, client): Promise<JsonValue> {
    const clubId = string(input, "club_id");
    const mode = await weeklyPreviewMode(client, context, clubId);
    // v1.2 W7, F2: only the new way has the weekend. The old way refuses before any write and
    // never retries with a week (WV-A17); `umstellung`/`rueckweg` already stopped above (S10).
    if (mode === "alt" && record(input).range === "weekend") {
      throw weeklyPreviewRefusal(context, "weekly_preview_weekend_unavailable");
    }
    if (mode === "alt") {
      const run = await weeklyPreviewCall(context, () => request(client, context, "POST", "ai",
        `/club-agents/${clubId}/weekly-previews/create`, { body: without(record(input), ["club_id"]) }));
      const answer: JsonObject = { ...record(run), weekly_preview_id: null };
      return answer;
    }
    // § 5.1: only fields of the contract (the service answers unknown ones with 422).
    const values = record(input);
    const body: JsonObject = { department_id: string(input, "department_id") };
    for (const key of ["team_ids", "event_ids", "range", "telegram", "idempotency_key"] as const) {
      if (values[key] !== undefined) body[key] = values[key]!;
    }
    body.ausloeser = "cli";
    const preview = record(await weeklyPreviewCall(context, () => request(client, context, "POST", "event",
      `/weekly-previews/club/${clubId}`, { body })));
    return {
      weekly_preview_id: preview.id ?? null,
      status: preview.zustand ?? null,
      error: null,
      run_id: null,
      plan_id: null,
      function_run_id: null,
    };
  },
  async "cai.club.12.weekly_preview_list"(input, context, client) {
    const clubId = string(input, "club_id");
    const values = record(input);
    const mode = await weeklyPreviewMode(client, context, clubId);
    if (mode === "alt") {
      if (typeof values.plan_id !== "string") {
        throw createConnectorError({
          code: "VALIDATION_FAILED",
          message: "Die alte Wochenvorschau-Liste braucht plan_id.",
          detail: "weekly_preview_plan_id_required",
          request_id: context.request_id,
          retryable: false,
        });
      }
      const query: Record<string, string> = { plan_id: values.plan_id };
      if (typeof values.limit === "number") query.limit = String(values.limit);
      const rows = await weeklyPreviewCall(context, () => request(client, context, "GET", "ai",
        `/club-agents/${clubId}/weekly-previews`, { query }));
      const list = Array.isArray(rows) ? rows : [];
      // The old list reads one plan; a department filter is applied here.
      return typeof values.department_id === "string"
        ? list.filter((row) => row !== null && typeof row === "object" && !Array.isArray(row) && row.department_id === values.department_id)
        : list;
    }
    const query: Record<string, string> = {};
    for (const key of ["department_id", "plan_id"] as const) {
      if (typeof values[key] === "string") query[key] = values[key] as string;
    }
    if (typeof values.limit === "number") query.limit = String(values.limit);
    const rows = await weeklyPreviewCall(context, () => request(client, context, "GET", "event",
      `/weekly-previews/club/${clubId}`, { query }));
    return (Array.isArray(rows) ? rows : []).map((row) => {
      const item = row !== null && typeof row === "object" && !Array.isArray(row) ? row : {};
      const origin = item.ausloeser !== null && typeof item.ausloeser === "object" && !Array.isArray(item.ausloeser)
        ? item.ausloeser : {};
      // § 5.2 read form in the old list's shape; share address and token never leave.
      return {
        ...without(item, ["share_url", "share_token", "ausloeser"]),
        plan_id: typeof origin.plan_id === "string" ? origin.plan_id : null,
        plan_run_id: null,
        publish_at: null,
      };
    });
  },
  async "cai.club.13.forum_board_list"(input, context, client) {
    return request(client, context, "GET", "message", "/forum/boards", {
      query: { club_id: string(input, "club_id"), flat: "true" },
    });
  },
  async "cai.club.14.forum_thread_list"(input, context, client) {
    const query: Record<string, string> = { board_id: string(input, "board_id") };
    const values = record(input);
    if (typeof values.limit === "number") query.limit = String(values.limit);
    if (typeof values.offset === "number") query.offset = String(values.offset);
    if (typeof values.status === "string") query.status = values.status;
    return request(client, context, "GET", "message", "/forum/threads", { query });
  },

  // Automatisierungen (automatisierungen-07): plain pass-through to the routes of 01; the
  // service decides visibility and rights.
  async "cai.club.16.automation_list"(input, context, client) {
    const values = record(input);
    const query: Record<string, string> = {};
    for (const key of ["kind", "department_id", "capability_id"]) {
      if (typeof values[key] === "string") query[key] = values[key];
    }
    return request(client, context, "GET", "ai", `/automations/${string(input, "club_id")}`, { query });
  },
  async "cai.club.17.automation_options"(input, context, client) {
    const values = record(input);
    const query: Record<string, string> = { kind: string(input, "kind") };
    if (typeof values.capability_id === "string") query.capability_id = values.capability_id;
    return request(client, context, "GET", "ai", `/automations/${string(input, "club_id")}/options`, { query });
  },
  async "cai.club.18.automation_show"(input, context, client) {
    return request(client, context, "GET", "ai", automationPath(input));
  },
  async "cai.club.19.automation_runs"(input, context, client) {
    return request(client, context, "GET", "ai", `${automationPath(input)}/runs`);
  },
  async "cai.club.20.automation_create"(input, context, client) {
    try {
      return await request(client, context, "POST", "ai", `/automations/${string(input, "club_id")}`, {
        body: nested(input, "automation"),
      });
    } catch (error) {
      throw weekendSaveRefusal(context, error);
    }
  },
  async "cai.club.21.automation_update"(input, context, client) {
    const changes = nested(input, "changes");
    // event-wochenvorschau v1.2 W4.4, W13 S5: with args, name the ranges this CLI knows, so the
    // ai-service refuses instead of letting an unknown stored range be replaced silently.
    const body: JsonObject = changes.args === undefined ? changes : { ...changes, known_ranges: [...AUTOMATION_KNOWN_RANGES] };
    try {
      return await request(client, context, "PATCH", "ai", automationPath(input), { body });
    } catch (error) {
      error = weekendSaveRefusal(context, error);
      if (isConnectorError(error) && isClientOutdated(error.detail)) {
        throw createConnectorError({
          code: "CONFLICT",
          message: "Die Automatisierung wurde nicht geändert.",
          detail: "automation_client_outdated",
          request_id: context.request_id,
          retryable: false,
        });
      }
      throw error;
    }
  },
  async "cai.club.22.automation_pause"(input, context, client) {
    return request(client, context, "POST", "ai", `${automationPath(input)}/pause`, { query: versionQuery(input) });
  },
  async "cai.club.23.automation_resume"(input, context, client) {
    return request(client, context, "POST", "ai", `${automationPath(input)}/resume`, { query: versionQuery(input) });
  },
  async "cai.club.24.automation_run"(input, context, client) {
    return request(client, context, "POST", "ai", `${automationPath(input)}/run`, {
      body: without(record(input), ["club_id", "automation_id"]),
    });
  },
  async "cai.club.25.automation_delete"(input, context, client) {
    const id = string(input, "automation_id");
    await request(client, context, "DELETE", "ai", automationPath(input), { query: versionQuery(input) });
    return { deleted: true, id };
  },
  // Club friendships (contract club-friendships-cli v1).
  async "cai.club.26.friendship_list"(input, context, client) {
    return request(client, context, "GET", "club", `/friendships/club/${string(input, "club_id")}`);
  },
  async "cai.club.27.friendship_requests"(input, context, client) {
    const base = `/friendships/club/${string(input, "club_id")}`;
    const incoming = await request(client, context, "GET", "club", `${base}/pending`);
    const sent = await request(client, context, "GET", "club", `${base}/sent`);
    return { incoming, sent };
  },
  async "cai.club.28.friendship_check"(input, context, client) {
    return request(client, context, "GET", "club", "/friendships/check", {
      query: { club_id_a: string(input, "club_id"), club_id_b: string(input, "other_club_id") },
    });
  },
  async "cai.club.29.friendship_request"(input, context, client) {
    const body: JsonObject = { friend_club_id: string(input, "friend_club_id") };
    const message = record(input).message;
    if (typeof message === "string") body.message = message;
    return request(client, context, "POST", "club", "/friendships/", { query: { club_id: string(input, "club_id") }, body });
  },
  async "cai.club.30.friendship_respond"(input, context, client) {
    const status = record(input).accept === true ? "ACCEPTED" : "DECLINED";
    return request(client, context, "PATCH", "club", `/friendships/${string(input, "friendship_id")}/respond`, {
      query: { club_id: string(input, "club_id") }, body: { status },
    });
  },
  async "cai.club.31.friendship_end"(input, context, client) {
    const id = string(input, "friendship_id");
    await request(client, context, "DELETE", "club", `/friendships/${id}`, { query: { club_id: string(input, "club_id") } });
    return { deleted: true, id };
  },
  // Org chart positions (contract cli-organigramm-messenger v1 § 1).
  async "cai.club.32.position_list"(input, context, client) {
    const value = await request(client, context, "GET", "club", `/positions/by_club/${string(input, "club_id")}`);
    return Array.isArray(value) ? value.map(publicItem) : value;
  },
  async "cai.club.33.position_create"(input, context, client) {
    const clubId = string(input, "club_id");
    const position = nested(input, "position");
    await positionReferences(client, context, clubId, position);
    return publicItem(await request(client, context, "POST", "club", `/positions/${clubId}`, { body: position }));
  },
  async "cai.club.34.position_update"(input, context, client) {
    const clubId = string(input, "club_id");
    const id = string(input, "position_id");
    await ownClubObject(client, context, "club", `/positions/${id}`, clubId);
    const changes = nested(input, "changes");
    await positionReferences(client, context, clubId, changes);
    return publicItem(await request(client, context, "PUT", "club", `/positions/${id}`, { body: changes }));
  },
  async "cai.club.35.position_delete"(input, context, client) {
    const id = string(input, "position_id");
    await ownClubObject(client, context, "club", `/positions/${id}`, string(input, "club_id"));
    await request(client, context, "DELETE", "club", `/positions/${id}`);
    return { deleted: true, id };
  },
  // Club messenger (contract cli-organigramm-messenger v1 § 2). Personal chats stay out.
  async "cai.club.36.channel_list"(input, context, client) {
    const clubId = string(input, "club_id");
    const value = await request(client, context, "GET", "message", `/channels/by-club/${clubId}`);
    if (!Array.isArray(value)) return value;
    return value
      .filter((item) => item !== null && typeof item === "object" && !Array.isArray(item) && isClubChannel(item, clubId))
      .map(publicItem);
  },
  async "cai.club.37.channel_create"(input, context, client) {
    const clubId = string(input, "club_id");
    const channel = nested(input, "channel");
    // The service stores the department of a custom channel unchecked (§ 3).
    if (typeof channel.department_id === "string") {
      await ownClubObject(client, context, "club", `/departments/by_dep_id/${channel.department_id}`, clubId);
    }
    return publicItem(await request(client, context, "POST", "message", "/channels/", {
      body: { ...channel, club_id: clubId, context_type: "custom" },
    }));
  },
  async "cai.club.38.message_list"(input, context, client) {
    const data = record(input);
    const channelId = string(input, "channel_id");
    await ownClubChannel(client, context, channelId, string(input, "club_id"));
    const query: Record<string, string> = { limit: String(data.limit), direction: String(data.direction) };
    if (typeof data.cursor === "string") query.cursor = data.cursor;
    const page = record(await request(client, context, "GET", "message", `/channels/${channelId}/messages`, { query }));
    const messages = Array.isArray(page.messages) ? page.messages.map((item) => publicMessage(item, context)) : page.messages;
    return { ...page, messages: messages ?? null };
  },
  async "cai.club.39.message_post"(input, context, client) {
    const channelId = string(input, "channel_id");
    await ownClubChannel(client, context, channelId, string(input, "club_id"));
    // The service lets a channel member with the role readonly write (§ 3): refused here.
    const members = await request(client, context, "GET", "message", `/channels/${channelId}/members`);
    const own = Array.isArray(members)
      ? members.find((m) => m !== null && typeof m === "object" && !Array.isArray(m) && m.user_id === context.subject_id)
      : undefined;
    if (own !== undefined && own !== null && typeof own === "object" && !Array.isArray(own) && own.role === "readonly") {
      throw createConnectorError({ code: "PERMISSION_DENIED", message: "In diesem Kanal darfst du nur lesen.", request_id: context.request_id, retryable: false });
    }
    const body: JsonObject = { content: string(input, "content"), message_type: "text" };
    return publicMessage(await request(client, context, "POST", "message", `/channels/${channelId}/messages`, { body }), context);
  },

  // Confirmed removal: the ETag read in the preview goes as If-Match (§ 4.1); without it nothing is sent.
  async "cai.club.40.font_remove"(input, context, client, bound) {
    const etag = bound?.etag;
    if (typeof etag !== "string" || !etag) {
      throw fontError(context, "CONFIRMATION_MISMATCH", "Die Vorschau fehlt; erst die Vorschau erzeugen, dann bestätigen.");
    }
    const answer = await fontCall(client, context, "DELETE", fontPath(input), { if_match: etag });
    if (answer.value !== undefined) return answer.value;
    const lost = answer.coded === undefined && isConnectorError(answer.error)
      && (answer.error.code === "UPSTREAM_TIMEOUT" || answer.error.code === "UPSTREAM_UNAVAILABLE");
    if (!lost) throw await fontRefusal(client, context, answer, "confirm");
    // The answer is lost after the DELETE went out: the register says whether the family is still there.
    const fontId = string(input, "font_id").toLowerCase();
    let settings: JsonObject;
    try {
      settings = record(await request(client, context, "GET", "club", `/clubs/${string(input, "club_id")}/settings`));
    } catch {
      throw fontError(context, "UPSTREAM_UNAVAILABLE",
        "Die Verbindung brach nach dem Entfernen ab; ob die Schrift entfernt wurde, ist unbekannt. Bitte die Vereinsschriften neu lesen (cai.club.03.settings).", true);
    }
    const design = settings.design_settings !== null && typeof settings.design_settings === "object" && !Array.isArray(settings.design_settings)
      ? settings.design_settings : {};
    const fonts = Array.isArray(design.fonts) ? design.fonts : [];
    const still = fonts.some((font) => font !== null && typeof font === "object" && !Array.isArray(font)
      && typeof font.id === "string" && font.id.toLowerCase() === fontId);
    if (still) {
      throw fontError(context, "UPSTREAM_UNAVAILABLE",
        "Die Verbindung brach ab; die Schrift ist weiterhin eingetragen, nichts wurde entfernt. Bitte erneut versuchen.", true);
    }
    return {
      fonts,
      removed: { font_id: fontId, family: typeof bound?.family === "string" ? bound.family : "", file_ids: bound?.file_ids ?? [] },
      file_kept: true,
    };
  },

  // Release of club data for Comvenio Studio (contract club-data-read v1 § 4.4).
  async "cai.club.42.studio_share_get"(input, context, client) {
    return request(client, context, "GET", "club", studioSharePath(input));
  },
  // Confirmed release: sent only while the release the preview named is still the active one.
  async "cai.club.43.studio_share_set"(input, context, client, bound) {
    if (bound === undefined || !Object.hasOwn(bound, "active_share_id")) throw studioPreviewMissing(context);
    const active = await activeStudioShare(client, context, input);
    if ((active?.id ?? null) !== bound.active_share_id) throw studioShareChanged(context);
    const data = record(input);
    const body: JsonObject = { studio_space_id: string(input, "studio_space_id"), sources: data.sources ?? [] };
    if (typeof data.note === "string") body.note = data.note;
    return request(client, context, "PUT", "club", studioSharePath(input), { body });
  },
  // Confirmed revocation of the release the preview named; a lost answer is resolved by reading it.
  async "cai.club.44.studio_share_revoke"(input, context, client, bound) {
    const shareId = bound?.share_id;
    const space = bound?.studio_space_id;
    if (typeof shareId !== "string" || typeof space !== "string") throw studioPreviewMissing(context);
    const active = await activeStudioShare(client, context, input);
    if (active?.id !== shareId) throw studioShareChanged(context);
    const revoked = { revoked: true, share_id: shareId, studio_space_id: space };
    try {
      await request(client, context, "DELETE", "club", studioSharePath(input));
      return revoked;
    } catch (error) {
      const lost = isConnectorError(error) && (error.code === "UPSTREAM_TIMEOUT" || error.code === "UPSTREAM_UNAVAILABLE");
      if (!lost) throw error;
    }
    let after: { id: string } | null;
    try {
      after = await activeStudioShare(client, context, input);
    } catch {
      throw createConnectorError({
        code: "UPSTREAM_UNAVAILABLE", retryable: true, request_id: context.request_id,
        message: "Die Verbindung brach nach dem Widerruf ab; ob die Freigabe widerrufen wurde, ist unbekannt. Bitte die Freigabe neu lesen (cai.club.42.studio_share_get).",
      });
    }
    if (after?.id === shareId) {
      throw createConnectorError({
        code: "UPSTREAM_UNAVAILABLE", retryable: true, request_id: context.request_id,
        message: "Die Verbindung brach ab; die Freigabe besteht weiterhin, nichts wurde widerrufen. Bitte erneut versuchen.",
      });
    }
    return revoked;
  },

  // Club switch for the sign-in with Comvenio Studio (contract comvenio-sign-in v3 § 4.9, § 6).
  async "cai.club.45.studio_sign_in_permission_get"(input, context, client) {
    return request(client, context, "GET", "club", signInPath(input));
  },
  // Confirmed permission: sent only while the state and the text the preview named are still current;
  // the body carries the hash of that text, so the club-service answers 409 notice_outdated on a newer one.
  async "cai.club.46.studio_sign_in_permission_set"(input, context, client, bound) {
    if (bound === undefined || !Object.hasOwn(bound, "active_permission_id") || typeof bound.notice_sha256 !== "string") {
      throw studioPreviewMissing(context);
    }
    const state = await signInState(client, context, input);
    if (state.notice_sha256 !== bound.notice_sha256) throw signInChanged(context, "notice_outdated");
    if (state.active_id !== bound.active_permission_id) throw signInChanged(context, "permission_conflict");
    return request(client, context, "PUT", "club", signInPath(input), { body: { notice_sha256: bound.notice_sha256 } });
  },
  // Confirmed revocation of the permission the preview named; a lost answer is resolved by reading it.
  async "cai.club.47.studio_sign_in_permission_revoke"(input, context, client, bound) {
    const permissionId = bound?.permission_id;
    if (typeof permissionId !== "string") throw studioPreviewMissing(context);
    const state = await signInState(client, context, input);
    if (state.active_id !== permissionId) throw signInChanged(context, "permission_conflict");
    const revoked = { revoked: true, permission_id: permissionId };
    try {
      await request(client, context, "DELETE", "club", signInPath(input));
      return revoked;
    } catch (error) {
      const lost = isConnectorError(error) && (error.code === "UPSTREAM_TIMEOUT" || error.code === "UPSTREAM_UNAVAILABLE");
      if (!lost) throw error;
    }
    let after: SignInState;
    try {
      after = await signInState(client, context, input);
    } catch {
      throw createConnectorError({
        code: "UPSTREAM_UNAVAILABLE", retryable: true, request_id: context.request_id,
        message: "Die Verbindung brach nach der Rücknahme ab; ob die Erlaubnis zurückgenommen wurde, ist unbekannt. Bitte neu lesen (cai.club.45.studio_sign_in_permission_get).",
      });
    }
    if (after.active_id === permissionId) {
      throw createConnectorError({
        code: "UPSTREAM_UNAVAILABLE", retryable: true, request_id: context.request_id,
        message: "Die Verbindung brach ab; die Erlaubnis besteht weiterhin, nichts wurde zurückgenommen. Bitte erneut versuchen.",
      });
    }
    return revoked;
  },

  async "cai.member.01.list"(input, context, client) {
    const data = record(input);
    const limit = data.limit as number;
    const offset = data.offset as number;
    const result = await request(client, context, "GET", "member", `/members/by_club/${string(input, "club_id")}`, {
      query: { limit: String(limit), offset: String(offset) },
    });
    return redactMemberList(result, { limit, offset });
  },
  async "cai.member.02.show"(input, context, client) {
    return redactMemberDetail(await request(client, context, "GET", "member", `/members/${string(input, "member_id")}`));
  },
  async "cai.member.03.add"(input, context, client) {
    const result = await request(client, context, "POST", "member", "/members/", {
      body: { club_id: string(input, "club_id"), ...nested(input, "member") },
    });
    return redactMemberListItem(result);
  },
  async "cai.member.04.update"(input, context, client) {
    const result = await request(client, context, "PATCH", "member", `/members/${string(input, "member_id")}`, {
      body: nested(input, "changes"),
    });
    return redactMemberListItem(result);
  },
  async "cai.member.05.remove"(input, context, client) {
    const id = string(input, "member_id");
    await request(client, context, "DELETE", "member", `/members/${id}`);
    return { deleted: true, id };
  },
  async "cai.member.07.family_list"(input, context, client) {
    return request(client, context, "GET", "member", `/families/by_club/${string(input, "club_id")}`);
  },
  async "cai.member.08.family_show"(input, context, client) {
    return request(client, context, "GET", "member", `/families/${string(input, "family_id")}`);
  },
  async "cai.member.09.family_add"(input, context, client) {
    return request(client, context, "POST", "member", "/families/", {
      body: { club_id: string(input, "club_id"), ...nested(input, "family") },
    });
  },
  async "cai.member.10.family_update"(input, context, client) {
    return request(client, context, "PATCH", "member", `/families/${string(input, "family_id")}`, {
      body: nested(input, "changes"),
    });
  },
  async "cai.member.11.family_delete"(input, context, client) {
    const id = string(input, "family_id");
    await request(client, context, "DELETE", "member", `/families/${id}`);
    return { deleted: true, id };
  },
  async "cai.member.12.status_list"(input, context, client) {
    return request(client, context, "GET", "member", `/membership-status/by_club/${string(input, "club_id")}`);
  },
  async "cai.member.13.status_show"(input, context, client) {
    return request(client, context, "GET", "member", `/membership-status/${string(input, "status_id")}`);
  },
  async "cai.member.14.status_add"(input, context, client) {
    return request(client, context, "POST", "member", "/membership-status/", {
      body: { club_id: string(input, "club_id"), ...nested(input, "status") },
    });
  },
  async "cai.member.15.status_update"(input, context, client) {
    return request(client, context, "PATCH", "member", `/membership-status/${string(input, "status_id")}`, {
      body: nested(input, "changes"),
    });
  },
  async "cai.member.16.status_delete"(input, context, client) {
    const id = string(input, "status_id");
    await request(client, context, "DELETE", "member", `/membership-status/${id}`);
    return { deleted: true, id };
  },
  async "cai.member.17.period_list"(input, context, client) {
    return request(client, context, "GET", "member", `/membership-periods/member/${string(input, "member_id")}`);
  },
  async "cai.member.18.period_show"(input, context, client) {
    return request(client, context, "GET", "member", `/membership-periods/${string(input, "period_id")}`);
  },
  async "cai.member.19.period_add"(input, context, client) {
    return request(client, context, "POST", "member", "/membership-periods/", {
      body: { club_id: string(input, "club_id"), ...nested(input, "period") },
    });
  },
  async "cai.member.20.period_update"(input, context, client) {
    return request(client, context, "PATCH", "member", `/membership-periods/${string(input, "period_id")}`, {
      body: nested(input, "changes"),
    });
  },
  async "cai.member.21.period_delete"(input, context, client) {
    const id = string(input, "period_id");
    await request(client, context, "DELETE", "member", `/membership-periods/${id}`);
    return { deleted: true, id };
  },

  async "cai.team.01.list"(input, context, client) {
    return request(client, context, "GET", "member", `/teams/by-club/${string(input, "club_id")}`);
  },
  async "cai.team.02.show"(input, context, client) {
    return request(client, context, "GET", "member", `/teams/${string(input, "team_id")}`);
  },
  async "cai.team.03.create"(input, context, client) {
    return writeTeam(client, context, "POST", "/teams/", { club_id: string(input, "club_id"), ...nested(input, "team") });
  },
  async "cai.team.04.update"(input, context, client) {
    return writeTeam(client, context, "PATCH", `/teams/${string(input, "team_id")}`, nested(input, "changes"));
  },
  async "cai.team.05.delete"(input, context, client) {
    const id = string(input, "team_id");
    await request(client, context, "DELETE", "member", `/teams/${id}`);
    return { deleted: true, id };
  },
  async "cai.team.06.member_list_add_update_remove"(input, context, client) {
    const data = record(input);
    const teamId = string(input, "team_id");
    if (data.operation === "list") {
      return { operation: "list", items: await request(client, context, "GET", "member", `/teams/${teamId}/members`) } as JsonValue;
    }
    const memberId = string(input, "member_id");
    if (data.operation === "add") {
      const item = await request(client, context, "POST", "member", `/teams/${teamId}/members`, {
        body: without(data, ["operation", "club_id", "team_id"]),
      });
      return { operation: "add", item } as JsonValue;
    }
    if (data.operation === "update") {
      const item = await request(client, context, "PATCH", "member", `/teams/${teamId}/members/${memberId}`, {
        body: nested(input, "changes"),
      });
      return { operation: "update", item } as JsonValue;
    }
    await request(client, context, "DELETE", "member", `/teams/${teamId}/members/${memberId}`);
    return { operation: "remove", deleted: true, team_id: teamId, member_id: memberId } as JsonValue;
  },
  async "cai.team.07.resource_list_add_update_remove"(input, context, client) {
    const data = record(input);
    const teamId = string(input, "team_id");
    if (data.operation === "list") {
      return { operation: "list", items: await request(client, context, "GET", "member", `/teams/${teamId}/resource-priorities`) } as JsonValue;
    }
    if (data.operation === "add") {
      const item = await request(client, context, "POST", "member", `/teams/${teamId}/resource-priorities`, {
        body: without(data, ["operation", "club_id", "team_id"]),
      });
      return { operation: "add", item } as JsonValue;
    }
    const priorityId = string(input, "priority_id");
    if (data.operation === "update") {
      const item = await request(client, context, "PATCH", "member", `/teams/${teamId}/resource-priorities/${priorityId}`, {
        body: nested(input, "changes"),
      });
      return { operation: "update", item } as JsonValue;
    }
    await request(client, context, "DELETE", "member", `/teams/${teamId}/resource-priorities/${priorityId}`);
    return { operation: "remove", deleted: true, id: priorityId } as JsonValue;
  },

  // ── Saisonale Mannschaften (K9) — mirrors `comvenio teams` 1:1 ──
  async "cai.teams.01.list"(input, context, client) {
    const data = record(input);
    if (typeof data.department_id === "string") {
      const suffix = data.include_descendants === true ? "?include_descendants=true" : "";
      return request(client, context, "GET", "member", `/teams/by-department/${data.department_id}${suffix}`);
    }
    return request(client, context, "GET", "member", `/teams/by-club/${string(input, "club_id")}`);
  },
  async "cai.teams.02.show"(input, context, client) {
    return request(client, context, "GET", "member", `/teams/${string(input, "team_id")}`);
  },
  async "cai.teams.03.create"(input, context, client) {
    return writeTeam(client, context, "POST", "/teams/", { club_id: string(input, "club_id"), ...nested(input, "team") });
  },
  async "cai.teams.04.update"(input, context, client) {
    return writeTeam(client, context, "PATCH", `/teams/${string(input, "team_id")}`, nested(input, "changes"));
  },
  async "cai.teams.05.archive"(input, context, client) {
    // Archive is the sanctioned end state — hard delete stays CLI-/tool-free
    // for teams with history (backend 409 TEAM_HAS_HISTORY_USE_ARCHIVE).
    return request(client, context, "PATCH", "member", `/teams/${string(input, "team_id")}`, {
      body: { archived_at: new Date().toISOString() },
    });
  },
  async "cai.teams.06.season_list"(input, context, client) {
    return request(client, context, "GET", "member", `/teams/${string(input, "team_id")}/seasons`);
  },
  async "cai.teams.07.season_create"(input, context, client) {
    return request(client, context, "POST", "member", `/teams/${string(input, "team_id")}/seasons`, {
      body: nested(input, "season"),
    });
  },
  async "cai.teams.08.season_correct"(input, context, client) {
    return request(client, context, "POST", "member",
      `/team-seasons/${string(input, "team_season_id")}/historical-corrections`, {
        body: { reason: string(input, "reason"), patch: nested(input, "patch") },
      });
  },
  async "cai.teams.09.season_activate"(input, context, client) {
    return request(client, context, "POST", "member",
      `/team-seasons/${string(input, "team_season_id")}/transitions/activate`);
  },
  async "cai.teams.10.season_complete"(input, context, client) {
    return request(client, context, "POST", "member",
      `/team-seasons/${string(input, "team_season_id")}/transitions/complete`);
  },
  async "cai.teams.11.roster_list"(input, context, client) {
    return request(client, context, "GET", "member",
      `/team-seasons/${string(input, "team_season_id")}/members`);
  },
  async "cai.teams.12.roster_add"(input, context, client) {
    const data = record(input);
    return request(client, context, "POST", "member",
      `/team-seasons/${string(input, "team_season_id")}/members`, {
        body: without(data, ["club_id", "team_season_id"]),
      });
  },
  async "cai.teams.13.roster_update"(input, context, client) {
    return request(client, context, "PATCH", "member",
      `/team-season-members/${string(input, "roster_id")}`, {
        body: nested(input, "changes"),
      });
  },
  async "cai.teams.14.roster_remove"(input, context, client) {
    const rosterId = string(input, "roster_id");
    await request(client, context, "DELETE", "member", `/team-season-members/${rosterId}`);
    return { removed: true, roster_id: rosterId };
  },
  async "cai.teams.15.roster_carry_over_preview"(input, context, client) {
    return request(client, context, "POST", "member",
      `/team-seasons/${string(input, "team_season_id")}/roster-preview`, {
        body: { source_season_id: string(input, "source_season_id") },
      });
  },
  async "cai.teams.16.roster_carry_over"(input, context, client) {
    const data = record(input);
    return request(client, context, "POST", "member",
      `/team-seasons/${string(input, "team_season_id")}/roster-carry-over`, {
        body: { source_season_id: string(input, "source_season_id"), member_ids: data.member_ids ?? [] },
      });
  },
  async "cai.teams.17.competition_list"(input, context, client) {
    return request(client, context, "GET", "member",
      `/team-seasons/${string(input, "team_season_id")}/competitions`);
  },
  async "cai.teams.18.competition_create"(input, context, client) {
    return request(client, context, "POST", "member",
      `/team-seasons/${string(input, "team_season_id")}/competitions`, {
        body: nested(input, "competition"),
      });
  },
  async "cai.teams.19.competition_update"(input, context, client) {
    return request(client, context, "PATCH", "member",
      `/team-season-competitions/${string(input, "competition_id")}`, {
        body: nested(input, "changes"),
      });
  },
  async "cai.teams.20.competition_delete"(input, context, client) {
    const competitionId = string(input, "competition_id");
    await request(client, context, "DELETE", "member", `/team-season-competitions/${competitionId}`);
    return { deleted: true, competition_id: competitionId };
  },
  async "cai.teams.21.ical_list"(input, context, client) {
    return request(client, context, "GET", "event",
      `/team-seasons/${string(input, "team_season_id")}/calendar-subscriptions`);
  },
  async "cai.teams.22.ical_create"(input, context, client) {
    // AK-N-02: the raw URL only travels in the request body; the response
    // schema exposes masked_url exclusively.
    return request(client, context, "POST", "event",
      `/team-seasons/${string(input, "team_season_id")}/calendar-subscriptions`, {
        body: { url: string(input, "url") },
      });
  },
  async "cai.teams.23.ical_preview"(input, context, client) {
    return request(client, context, "POST", "event",
      `/calendar-subscriptions/${string(input, "subscription_id")}/preview`);
  },
  async "cai.teams.24.ical_activate"(input, context, client) {
    const data = record(input);
    return request(client, context, "POST", "event",
      `/calendar-subscriptions/${string(input, "subscription_id")}/activate`, {
        body: { preview_token: string(input, "preview_token"), mappings: data.mappings ?? {} },
      });
  },
  async "cai.teams.25.ical_deactivate"(input, context, client) {
    return request(client, context, "POST", "event",
      `/calendar-subscriptions/${string(input, "subscription_id")}/deactivate`);
  },
  async "cai.teams.26.sync_now"(input, context, client) {
    return request(client, context, "POST", "event",
      `/calendar-subscriptions/${string(input, "subscription_id")}/sync`);
  },
  async "cai.teams.27.sync_runs"(input, context, client) {
    const data = record(input);
    return request(client, context, "GET", "event",
      `/calendar-subscriptions/${string(input, "subscription_id")}/runs`, {
        query: { limit: String(data.limit), offset: String(data.offset) },
      });
  },
  async "cai.teams.28.clarification_list"(input, context, client) {
    return request(client, context, "GET", "event",
      `/team-seasons/${string(input, "team_season_id")}/sync-clarifications`);
  },
  async "cai.teams.29.clarification_resolve"(input, context, client) {
    return request(client, context, "POST", "event",
      `/sync-clarifications/${string(input, "clarification_id")}/resolve`, {
        body: nested(input, "resolution"),
      });
  },
  async "cai.teams.30.termin_list"(input, context, client) {
    return request(client, context, "GET", "event",
      `/team-seasons/${string(input, "team_season_id")}/events`, { query: { limit: "500" } });
  },
  async "cai.teams.31.termin_create"(input, context, client) {
    return request(client, context, "POST", "event",
      `/team-seasons/${string(input, "team_season_id")}/termine`, {
        body: nested(input, "termin"),
      });
  },
  async "cai.teams.32.termin_update"(input, context, client) {
    return request(client, context, "PATCH", "event",
      `/team-seasons/${string(input, "team_season_id")}/termine/${string(input, "event_id")}`, {
        body: nested(input, "termin"),
      });
  },
  async "cai.teams.33.sync_duplicates"(input, context, client) {
    return request(client, context, "GET", "event",
      `/calendar-subscriptions/${string(input, "subscription_id")}/duplicates`);
  },
  async "cai.teams.34.sync_duplicates_cleanup"(input, context, client) {
    const subscriptionId = string(input, "subscription_id");
    const plan = await duplicatePlan(client, context, subscriptionId);
    // Nothing to remove: the service would answer 409 DUPLICATES_CHANGED to an empty set.
    if (plan.counts.remove_count === 0) return alreadyClean(subscriptionId, plan);
    try {
      const result = record(await request(client, context, "POST", "event",
        `/calendar-subscriptions/${subscriptionId}/duplicates/cleanup`, {
          body: { fingerprint: plan.fingerprint },
        }));
      return { ...result, already_clean: false, preview: plan.counts };
    } catch (error) {
      // Contract v1 §3: a second cleanup finds nothing and answers DUPLICATES_CHANGED.
      // Only a fresh preview with nothing left counts as already cleaned; any other
      // change of the set passes through, so the caller looks at the new preview.
      if (isConnectorError(error) && error.code === "CONFLICT" && error.detail === "DUPLICATES_CHANGED") {
        const fresh = await duplicatePlan(client, context, subscriptionId);
        if (fresh.counts.remove_count === 0) return alreadyClean(subscriptionId, fresh);
      }
      throw error;
    }
  },

  async "cai.role.01.list"(input, context, client) {
    return request(client, context, "GET", "role", `/roles/by-club/${string(input, "club_id")}`);
  },
  async "cai.role.02.show"(input, context, client) {
    return request(client, context, "GET", "role", `/roles/${string(input, "role_id")}`);
  },
  async "cai.role.03.create"(input, context, client) {
    return request(client, context, "POST", "role", "/roles/", {
      body: { club_id: string(input, "club_id"), ...nested(input, "role") },
    });
  },
  async "cai.role.04.update"(input, context, client) {
    const roleId = string(input, "role_id");
    await mutableRole(client, context, roleId);
    return request(client, context, "PATCH", "role", `/roles/${roleId}`, { body: nested(input, "changes") });
  },
  async "cai.role.05.delete"(input, context, client) {
    const id = string(input, "role_id");
    await mutableRole(client, context, id);
    await request(client, context, "DELETE", "role", `/roles/${id}`);
    return { deleted: true, id };
  },
  async "cai.role.06.permission_defs"(_input, context, client) {
    return request(client, context, "GET", "role", "/permission-definitions/");
  },
  async "cai.role.07.permission_set"(input, context, client) {
    const data = record(input);
    const roleId = string(input, "role_id");
    await mutableRole(client, context, roleId);
    const before = await currentPermissionMatrix(client, context, roleId);
    const result = await request(client, context, "POST", "role", `/roles/${roleId}/permissions/apply`, {
      body: {
        values: { [string(input, "permission_key")]: data.allowed as boolean },
        replace: false,
        expected_before: before,
      },
    });
    return redactPermissionMatrix(result);
  },
  async "cai.role.08.permissions_show_apply"(input, context, client) {
    const data = record(input);
    const roleId = string(input, "role_id");
    if (data.operation === "show") {
      return { operation: "show", permissions: await request(client, context, "GET", "role", `/permissions/by-role/${roleId}`) } as JsonValue;
    }
    await mutableRole(client, context, roleId);
    const before = await currentPermissionMatrix(client, context, roleId);
    const supplied = valuesRecord(data.values!);
    const replace = data.replace === true;
    const values = replace
      ? Object.fromEntries(Object.keys(before).map((key) => [key, supplied[key] ?? false]))
      : supplied;
    const result = await request(client, context, "POST", "role", `/roles/${roleId}/permissions/apply`, {
      body: { values, replace, expected_before: before },
    });
    return { operation: "apply", result: redactPermissionMatrix(result) } as JsonValue;
  },
  async "cai.role.09.assign"(input, context, client) {
    const data = record(input);
    const clubId = string(input, "club_id");
    const memberId = string(input, "member_id");
    await request(client, context, "GET", "role", `/member-role-assignments/by-member/${memberId}`, {
      query: { club_id: clubId },
    });
    const result = await request(client, context, "POST", "role", "/member-role-assignments/", {
      body: {
        club_id: clubId,
        member_id: memberId,
        role_id: string(input, "role_id"),
        scope: string(input, "scope"),
        department_id: data.department_id ?? null,
      },
    });
    return redactAssignment(result);
  },
  async "cai.role.10.unassign"(input, context, client) {
    const id = string(input, "assignment_id");
    await request(client, context, "GET", "role", `/member-role-assignments/by_id/${id}`);
    await request(client, context, "DELETE", "role", `/member-role-assignments/${id}`);
    return { deleted: true, id };
  },
  async "cai.role.11.assignments"(input, context, client) {
    const selector = nested(input, "selector");
    let path: string;
    let query: Record<string, string> | undefined;
    if (selector.type === "role") path = `/member-role-assignments/by-role/${selector.role_id}`;
    else if (selector.type === "member") {
      path = `/member-role-assignments/by-member/${selector.member_id}`;
      query = { club_id: string(input, "club_id") };
    } else if (selector.type === "department") path = `/member-role-assignments/by-department/${selector.department_id}`;
    else path = `/member-role-assignments/by-club/${string(input, "club_id")}`;
    return rows(await request(client, context, "GET", "role", path, { query })).map(redactAssignment);
  },
  async "cai.role.12.position_link"(input, context, client) {
    const data = record(input);
    const positionId = string(input, "position_id");
    await request(client, context, "GET", "role", `/position-roles/by-position/${positionId}`);
    const result = await request(client, context, "POST", "role", "/position-roles/", {
      body: {
        club_id: string(input, "club_id"),
        position_id: positionId,
        role_id: string(input, "role_id"),
        department_id: data.department_id ?? null,
      },
    });
    return redactPositionRole(result);
  },
  async "cai.role.13.position_unlink"(input, context, client) {
    const id = string(input, "assignment_id");
    await request(client, context, "GET", "role", `/position-roles/${id}`);
    await request(client, context, "DELETE", "role", `/position-roles/${id}`);
    return { deleted: true, id };
  },
  async "cai.role.14.position_list"(input, context, client) {
    return rows(await request(client, context, "GET", "role", `/position-roles/by-position/${string(input, "position_id")}`))
      .map(redactPositionRole);
  },
  // The user-service forwards to the RTS; no club and no user id leave with it.
  async "cai.feedback.01.create"(input, context, client) {
    return request(client, context, "POST", "user", "/users/me/feedback", {
      body: { ...nested(input, "feedback"), context: feedbackContext(context.surface, record(input).client ?? null) },
    });
  },
  async "cai.feedback.02.list"(_input, context, client) {
    return request(client, context, "GET", "user", "/users/me/feedback");
  },
  async "cai.chronicle.01.backfill"(_input, context, client) {
    return request(client, context, "POST", "user", "/chronicle/admin/backfill");
  },
  async "cai.persona.01.create"(input, context, client) {
    const source = record(input);
    const body = Object.fromEntries((["first_name", "last_name", "client_secret_hash"] as const).flatMap((k) => (source[k] === undefined ? [] : [[k, source[k]!]])));
    return personaCreatedAnswer(await request(client, context, "POST", "auth", "/dev/personas", { body }), context);
  },
  async "cai.persona.02.list"(input, context, client) {
    return request(client, context, "GET", "auth", "/dev/personas", foundedClubQuery(input));
  },
  async "cai.persona.03.delete"(input, context, client) {
    await request(client, context, "DELETE", "auth", `/dev/personas/${encodeURIComponent(string(input, "user_id"))}`,
      foundedClubQuery(input));
    return { deleted: true, id: string(input, "user_id") };
  },
  async "cai.persona.04.found_club"(input, context, client) {
    const source = record(input);
    const ownClub: JsonObject = { name: string(input, "club_name") };
    if (typeof source.club_slug === "string") ownClub.slug = source.club_slug;
    const body: JsonObject = {
      first_name: string(input, "first_name"), own_club: ownClub, client_secret_hash: string(input, "client_secret_hash"),
    };
    if (typeof source.last_name === "string") body.last_name = source.last_name;
    // auth-service waits up to 120 s for the create_club job (contract dev-personas-own-club v1).
    const created = record(await request(client, context, "POST", "auth", "/dev/personas", { body, timeout_ms: 120_000 }));
    const founded = created.founded_club;
    if (founded === null || typeof founded !== "object" || Array.isArray(founded) || typeof founded.id !== "string") {
      throw new Error("Die Persona wurde ohne bestätigten eigenen Verein gemeldet.");
    }
    return personaCreatedAnswer(created, context);
  },
  // Contract dev-personas-kennwort v1 § 3.1: the persona itself, with its own grant. The
  // auth-service checks the actor token again; the connector refuses another person before
  // anything is sent.
  async "cai.persona.05.password"(input, context, client) {
    const userId = string(input, "user_id");
    if (userId !== context.subject_id) {
      throw createConnectorError({
        code: "PERMISSION_DENIED", message: "Das Kennwort setzt nur die Persona selbst.",
        request_id: context.request_id, retryable: false,
      });
    }
    const answer = await request(client, context, "POST", "auth", `/dev/personas/${encodeURIComponent(userId)}/password`, {
      body: { password_hash: string(input, "password_hash") },
    });
    return scalarFields(answer !== null && typeof answer === "object" && !Array.isArray(answer) ? answer : {}, ["user_id", "password_set_at"]);
  },
  // Contract persona-grant-reissue v1 § 8: only the hash travels; an answer that carries a secret or
  // a hash, or names another persona, is an error of the action (fail closed), never passed on.
  async "cai.persona.06.reissue"(input, context, client) {
    const userId = refusePersonaSelf(input, context);
    const answer = await request(client, context, "POST", "auth", `/dev/personas/${encodeURIComponent(userId)}/reissue`, {
      body: { client_secret_hash: string(input, "client_secret_hash") }, ...foundedClubQuery(input),
    });
    const source = answer !== null && typeof answer === "object" && !Array.isArray(answer) ? answer : {};
    if (Object.hasOwn(source, "client_secret") || Object.hasOwn(source, "client_secret_hash") || source.user_id !== userId) {
      throw createConnectorError({
        code: "UPSTREAM_UNAVAILABLE", message: "Die Antwort des Dienstes hatte nicht die freigegebene Form.",
        detail: "PERSONA_REISSUE_ANSWER_INVALID", request_id: context.request_id, retryable: false,
      });
    }
    const picked = scalarFields(source, PERSONA_REISSUE_FIELDS);
    picked.revoked_grant_ids = Array.isArray(source.revoked_grant_ids)
      ? source.revoked_grant_ids.filter((id): id is string => typeof id === "string")
      : [];
    return picked;
  },
  // dev-personas-kennwort v2 § B.1: the body is exactly {"birthdate": "YYYY-MM-DD" | null}.
  async "cai.persona.07.birthdate"(input, context, client) {
    const userId = personaSelf(input, context, "Das Geburtsdatum setzt nur die Persona selbst.");
    const birthdate = record(input).birthdate;
    const answer = await request(client, context, "PUT", "auth", `/dev/personas/${encodeURIComponent(userId)}/birthdate`, {
      body: { birthdate: typeof birthdate === "string" ? birthdate : null },
    });
    const source = answer !== null && typeof answer === "object" && !Array.isArray(answer) ? answer : {};
    // v2.1 § 2.15 Nr. 3: only whether a day is set, never the day itself.
    return { user_id: source.user_id ?? null, birthdate_set: typeof source.birthdate === "string" };
  },
  // § C.2: target_club_id goes to the route as club_id; the OAuth club stays the grant's club.
  async "cai.persona.08.club_join"(input, context, client) {
    const userId = personaSelf(input, context, "Einem Verein tritt nur die Persona selbst bei.");
    const answer = await request(client, context, "POST", "auth", `/dev/personas/${encodeURIComponent(userId)}/clubs`, {
      body: { club_id: string(input, "target_club_id") },
    });
    return scalarFields(answer !== null && typeof answer === "object" && !Array.isArray(answer) ? answer : {}, ["user_id", "club_id", "member_id"]);
  },
  // § C.4: 204 without a body.
  async "cai.persona.09.club_leave"(input, context, client) {
    const userId = personaSelf(input, context, "Aus einem Verein tritt nur die Persona selbst aus.");
    const target = string(input, "target_club_id");
    await request(client, context, "DELETE", "auth", `/dev/personas/${encodeURIComponent(userId)}/clubs/${encodeURIComponent(target)}`);
    return { left: true, user_id: userId, club_id: target };
  },
  async "cai.profile.01.show"(_input, context, client) {
    const userId = signedInUser(context);
    const profile = record(await request(client, context, "GET", "user", "/profile/me"));
    let header: JsonValue = null;
    try {
      header = await request(client, context, "GET", "content", `/avatars/user/${encodeURIComponent(userId)}/header/download-url`);
    } catch (error) {
      // No header image is a valid state, not a failure.
      if ((error as { code?: string }).code !== "NOT_FOUND") throw error;
    }
    return { user_id: userId, design: storedDesign(profile.profile_data ?? null), header_image: header };
  },
  async "cai.profile.02.design_update"(input, context, client) {
    const userId = signedInUser(context);
    const profile = record(await request(client, context, "PUT", "user", "/profile/me/design", { body: nested(input, "design") }));
    return { user_id: userId, design: storedDesign(profile.profile_data ?? null) ?? nested(input, "design") };
  },
  async "cai.profile.04.header_remove"(_input, context, client) {
    const userId = signedInUser(context);
    return request(client, context, "DELETE", "content", `/avatars/user/${encodeURIComponent(userId)}/header`);
  },
  // Follow requests (contract folgeanfragen v1): the user-service acts for the JWT subject only.
  async "cai.follow.01.request"(input, context, client) {
    return request(client, context, "POST", "user", `/follows/${encodeURIComponent(string(input, "user_id"))}`);
  },
  async "cai.follow.02.unfollow"(input, context, client) {
    const userId = string(input, "user_id");
    await request(client, context, "DELETE", "user", `/follows/${encodeURIComponent(userId)}`);
    return { unfollowed: true, user_id: userId };
  },
  async "cai.follow.03.status"(input, context, client) {
    const userId = string(input, "user_id");
    const status = record(await request(client, context, "GET", "user", `/follows/${encodeURIComponent(userId)}/status`));
    return { user_id: userId, ...status };
  },
  async "cai.follow.04.requests"(input, context, client) {
    return rows(await request(client, context, "GET", "user", "/follows/me/requests", { query: pageQuery(input) }));
  },
  async "cai.follow.05.requests_sent"(input, context, client) {
    return rows(await request(client, context, "GET", "user", "/follows/me/requests/sent", { query: pageQuery(input) }));
  },
  async "cai.follow.06.accept"(input, context, client) {
    return request(client, context, "POST", "user", `/follows/me/requests/${encodeURIComponent(string(input, "follower_id"))}/accept`);
  },
  async "cai.follow.07.reject"(input, context, client) {
    const followerId = string(input, "follower_id");
    await request(client, context, "POST", "user", `/follows/me/requests/${encodeURIComponent(followerId)}/reject`);
    return { rejected: true, follower_id: followerId };
  },
  async "cai.follow.08.follower_remove"(input, context, client) {
    const followerId = string(input, "follower_id");
    await request(client, context, "DELETE", "user", `/follows/me/followers/${encodeURIComponent(followerId)}`);
    return { removed: true, follower_id: followerId };
  },
  async "cai.follow.09.followers"(input, context, client) {
    const path = `/follows/${encodeURIComponent(string(input, "user_id"))}/followers`;
    return rows(await request(client, context, "GET", "user", path, { query: pageQuery(input) }));
  },
  async "cai.follow.10.following"(input, context, client) {
    const path = `/follows/${encodeURIComponent(string(input, "user_id"))}/following`;
    return rows(await request(client, context, "GET", "user", path, { query: pageQuery(input) }));
  },
  // The inbox is never filtered by club: entries without a club (club_id null) come along.
  async "cai.notification.01.inbox"(input, context, client) {
    const data = record(input);
    const query: Record<string, string> = {};
    if (data.unread_only === true) query.unread = "1";
    if (typeof data.limit === "number") query.limit = String(data.limit);
    return rows(await request(client, context, "GET", "notify", "/notifications/inbox", { query }));
  },
};

/** limit/offset of a follow list, only when given (the user-service defaults to 50 and 0). */
function pageQuery(input: JsonValue): Record<string, string> {
  const data = record(input);
  const query: Record<string, string> = {};
  if (typeof data.limit === "number") query.limit = String(data.limit);
  if (typeof data.offset === "number") query.offset = String(data.offset);
  return query;
}

/** The signed-in person; profile actions never act on anyone else. */
function signedInUser(context: RequestContext): string {
  if (!context.subject_id) throw new Error("Die Anmeldung nennt keine Person.");
  return context.subject_id;
}

/** profile_data.design as stored by the user-service, or null. */
export function storedDesign(profileData: JsonValue): JsonValue {
  if (profileData === null || Array.isArray(profileData) || typeof profileData !== "object") return null;
  const design = profileData.design;
  if (design === null || Array.isArray(design) || typeof design !== "object") return null;
  const farbe = typeof design.farbe === "string" && /^#[0-9a-f]{6}$/iu.test(design.farbe) ? design.farbe : null;
  const muster = design.muster === "punkte" || design.muster === "keins" ? design.muster : "streifen";
  return { farbe, muster };
}

// "cli/<agent> <version>" shows the team that an agent entered the feedback through the CLI (task 15c9ab96).
export function feedbackContext(surface: string, client: JsonValue): string {
  const fields = client !== null && typeof client === "object" && !Array.isArray(client) ? client : {};
  const agent = typeof fields.agent === "string" && fields.agent.trim() ? fields.agent.trim() : "unbekannt";
  const version = typeof fields.version === "string" && fields.version.trim() ? ` ${fields.version.trim()}` : "";
  return `${surface}/${agent}${version}`.slice(0, 500);
}

export const K7_ACTION_HANDLERS = Object.freeze(handlers);
