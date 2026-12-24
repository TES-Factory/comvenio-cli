import { createHash } from "node:crypto";

import {
  createConnectorError,
  isConnectorError,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";

import { containsSensitiveRawValue } from "../../widgets/confirmation/projector.ts";
import {
  cleanTitle,
  nested,
  ownClubObject,
  record,
  request,
  scalarFields,
  string,
  type JsonObject,
} from "./adapter.ts";
import type { HonorActionId, K7ActionHandler, K7ConfirmationPreparer } from "./types.ts";

// Honors of a club (member-service /honors). The service decides every right. The connector works
// in the club of the sign-in only and stops early: an id that is not found there ends the call
// before anything is sent, a confirmation carries out exactly what its preview named or nothing,
// and an answer that covers fewer honors than asked for says so (`complete: false`).

const HONORS = "/honors";

// ── Refusals and answers ─────────────────────────────────────────────────────

/** A stop of the connector before any write; the sentence for the person belongs to the reason. */
function refusal(context: RequestContext, code: "VALIDATION_FAILED" | "CONFLICT", reason: string, message: string): Error {
  return createConnectorError({ code, message, detail: reason, request_id: context.request_id, retryable: false, nothing_written: true });
}

const idsUnknown = (context: RequestContext) =>
  refusal(context, "VALIDATION_FAILED", "honor_ids_unknown", "Mindestens eine Ehrung ist im Verein der Anmeldung nicht zu finden.");
const alreadyAwarded = (context: RequestContext) =>
  refusal(context, "CONFLICT", "honor_already_awarded", "Mindestens eine Ehrung ist schon als verliehen vermerkt.");
const noneSelected = (context: RequestContext) =>
  refusal(context, "CONFLICT", "honor_none_selected", "Die Planung hat keine passende Ehrung.");
const ruleYearsMissing = (context: RequestContext) =>
  refusal(context, "VALIDATION_FAILED", "honor_rule_years_missing", "Eine Regel nach Jahren braucht min_years ab 1.");
const previewOutdated = (context: RequestContext) =>
  refusal(context, "CONFLICT", "honor_preview_outdated", "Der Stand hat sich seit der Vorschau geändert.");

function unreadable(context: RequestContext): Error {
  return createConnectorError({
    code: "UPSTREAM_UNAVAILABLE", message: "Der Comvenio-Dienst hat keine freigegebene Antwortform geliefert.",
    request_id: context.request_id, retryable: false,
  });
}

function notFound(context: RequestContext): Error {
  return createConnectorError({
    code: "NOT_FOUND", message: "Die angeforderte Ressource wurde nicht gefunden.", request_id: context.request_id, retryable: false,
  });
}

function item(value: JsonValue | undefined, context: RequestContext): JsonObject {
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) throw unreadable(context);
  return value;
}

function items(value: JsonValue | undefined, context: RequestContext): JsonObject[] {
  if (!Array.isArray(value)) throw unreadable(context);
  return value.map((entry) => item(entry, context));
}

const text = (value: JsonValue | undefined): string | null => (typeof value === "string" ? value : null);
const strings = (value: JsonValue | undefined): string[] =>
  (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);
const lowerIds = (value: JsonValue | undefined): string[] => strings(value).map((id) => id.toLowerCase());

/** One value for a state; the confirmation compares it with the state it finds. */
function stateOf(value: JsonValue): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** Only what the preview read and stored counts on confirm; without it nothing is sent. */
function boundIds(bound: JsonObject | undefined, context: RequestContext): string[] {
  const ids = strings(bound?.honor_ids);
  if (ids.length === 0) throw previewMissing(context);
  return ids;
}

function previewMissing(context: RequestContext): Error {
  return createConnectorError({
    code: "CONFIRMATION_MISMATCH", message: "Die Vorschau fehlt; erst die Vorschau erzeugen, dann bestätigen.",
    request_id: context.request_id, retryable: false,
  });
}

// ── What leaves the connector ────────────────────────────────────────────────

const TEXT_LIMIT = 4_000;
/** The named fields without the ids of the persons who created or awarded; long texts end with "…". */
function pick(source: JsonObject, keys: readonly string[]): JsonObject {
  const picked = scalarFields(source, keys);
  for (const [key, value] of Object.entries(picked)) {
    if (typeof value === "string" && value.length > TEXT_LIMIT) picked[key] = `${value.slice(0, TEXT_LIMIT - 1)}…`;
  }
  return picked;
}

const CHAIN_FIELDS = [
  "id", "club_id", "name", "description", "honor_type", "department_id", "interval_years", "start_from_years",
  "default_title_pattern", "auto_cascade_lower", "sort_order", "default_certificate_mode",
  "default_certificate_template_file_id", "watermark_mode", "watermark_file_id", "watermark_opacity",
] as const;
const RULE_FIELDS = [
  "id", "honor_chain_id", "name", "description", "min_years", "sort_order", "award_mode", "certificate_mode",
  "certificate_template_file_id",
] as const;
const HONOR_FIELDS = [
  "id", "member_id", "title", "honor_type", "milestone_years", "due_date", "honored_at", "description", "notes",
  "honor_chain_id", "honor_rule_id", "department_id", "certificate_file_id", "invitation_file_id",
] as const;
const PLANNING_FIELDS = [
  "id", "event_id", "title", "event_title", "event_start_time", "event_end_time", "status", "notes",
  "honor_count", "pending_count", "completed_count", "certificate_count",
] as const;
const TEMPLATE_FIELDS = [
  "tagline", "sender_name", "sender_address", "accent_color", "contact_phone", "contact_email", "contact_website",
  "reference_text", "signature_position_id", "signature_position_label", "schedule_enabled", "schedule_layout",
] as const;

function publicChain(chain: JsonObject): JsonObject {
  const slots = Array.isArray(chain.signature_slots) ? chain.signature_slots : [];
  return {
    ...pick(chain, CHAIN_FIELDS),
    signature_slots: slots.flatMap((slot) => (slot !== null && typeof slot === "object" && !Array.isArray(slot)
      ? [scalarFields(slot, ["position_id", "label", "slot_order"])]
      : [])),
  };
}
const publicRule = (rule: JsonObject): JsonObject => pick(rule, RULE_FIELDS);

const isAwarded = (honor: JsonObject): boolean => typeof honor.honored_at === "string";
function publicHonor(honor: JsonObject): JsonObject {
  return { ...pick(honor, HONOR_FIELDS), status: isAwarded(honor) ? "awarded" : "open" };
}

function plannedIds(planning: JsonObject): string[] {
  const entries = Array.isArray(planning.items) ? planning.items : [];
  return entries.flatMap((entry) => (entry !== null && typeof entry === "object" && !Array.isArray(entry) && typeof entry.member_honor_id === "string"
    ? [entry.member_honor_id]
    : []));
}
function storedTemplate(planning: JsonObject): JsonObject | null {
  const stored = planning.invitation_overrides;
  return stored !== null && stored !== undefined && typeof stored === "object" && !Array.isArray(stored) ? stored : null;
}
function publicPlanning(planning: JsonObject): JsonObject {
  const template = storedTemplate(planning);
  return {
    ...pick(planning, PLANNING_FIELDS),
    ...scalarFields(planning, ["invitation_department_id"]),
    honor_ids: plannedIds(planning),
    // The text of the letter is written by the club and kept whole: a cut one could be sent back.
    invitation_template: template === null ? null : {
      ...scalarFields(template, [...TEMPLATE_FIELDS, "body_template"]),
      ...(Array.isArray(template.schedule_program_item_ids) ? { schedule_program_item_ids: strings(template.schedule_program_item_ids) } : {}),
    },
  };
}

function page(list: JsonObject[], input: JsonValue): JsonObject {
  const { limit, offset } = record(input) as { limit: number; offset: number };
  return { items: list.slice(offset, offset + limit), total: list.length, limit, offset };
}

// ── Reads before a write ─────────────────────────────────────────────────────

/** Department, positions and files named for a chain, a rule or a planning are read in the club first. */
async function ownReferences(
  client: ComvenioApiClient,
  context: RequestContext,
  clubId: string,
  named: { departments?: (JsonValue | undefined)[]; positions?: (JsonValue | undefined)[]; files?: (JsonValue | undefined)[] },
): Promise<void> {
  const ids = (values: (JsonValue | undefined)[] | undefined) =>
    [...new Set((values ?? []).filter((value): value is string => typeof value === "string"))];
  await Promise.all([
    ...ids(named.departments).map((id) => ownClubObject(client, context, "club", `/departments/by_dep_id/${id}`, clubId)),
    ...ids(named.positions).map((id) => ownClubObject(client, context, "club", `/positions/${id}`, clubId)),
    ...ids(named.files).map((id) => ownClubObject(client, context, "content", `/files/${id}`, clubId)),
  ]);
}
const slotPositions = (fields: JsonObject): (JsonValue | undefined)[] =>
  (Array.isArray(fields.signature_slots) ? fields.signature_slots.map((slot) => record(slot).position_id) : []);

const ownChain = (client: ComvenioApiClient, context: RequestContext, clubId: string, chainId: string) =>
  ownClubObject(client, context, "member", `${HONORS}/chains/${chainId}`, clubId);
const ownPlanning = (client: ComvenioApiClient, context: RequestContext, clubId: string, planningId: string) =>
  ownClubObject(client, context, "member", `${HONORS}/plannings/${planningId}`, clubId);

/** The rules of a chain as they count now; the detail of the chain still carries deleted ones. */
const chainRules = async (client: ComvenioApiClient, context: RequestContext, chainId: string): Promise<JsonObject[]> =>
  items(await request(client, context, "GET", "member", `${HONORS}/rules/by-chain/${chainId}`), context);

/** A rule has no read of its own: it is found in the list of the club. */
async function ownRule(client: ComvenioApiClient, context: RequestContext, clubId: string, ruleId: string): Promise<JsonObject> {
  const rules = items(await request(client, context, "GET", "member", `${HONORS}/rules/by-club/${clubId}`), context);
  const rule = rules.find((entry) => entry.id === ruleId.toLowerCase() && entry.club_id === clubId);
  if (!rule) throw notFound(context);
  return rule;
}

/** The honors of the club this sign-in may manage, by id; nothing else can be written. */
async function clubHonors(client: ComvenioApiClient, context: RequestContext, clubId: string): Promise<Map<string, JsonObject>> {
  const honors = items(await request(client, context, "GET", "member", `${HONORS}/by-club/${clubId}`), context);
  return new Map(honors.flatMap((honor) => (typeof honor.id === "string" && honor.club_id === clubId ? [[honor.id, honor] as const] : [])));
}

const foundHonors = (all: Map<string, JsonObject>, ids: readonly string[]): JsonObject[] =>
  ids.map((id) => all.get(id)).filter((honor): honor is JsonObject => honor !== undefined);

/** The honors of one member; a member of another club is refused, also for a person in both clubs. */
async function memberHonors(client: ComvenioApiClient, context: RequestContext, clubId: string, path: string): Promise<JsonObject[]> {
  const honors = items(await request(client, context, "GET", "member", path), context);
  if (honors.some((honor) => honor.club_id !== clubId)) {
    throw createConnectorError({
      code: "TENANT_MISMATCH", message: "Das Mitglied gehört nicht zum Verein der Anmeldung.", request_id: context.request_id, retryable: false,
    });
  }
  return honors;
}

/** The honors a call names, by their ids or by a planning, each found in the club of the sign-in. */
async function chosenHonors(
  client: ComvenioApiClient,
  context: RequestContext,
  input: JsonValue,
): Promise<{ honors: JsonObject[]; planning: JsonObject | null; named: boolean }> {
  const clubId = string(input, "club_id");
  const fields = record(input);
  const planning = typeof fields.planning_id === "string" ? await ownPlanning(client, context, clubId, fields.planning_id) : null;
  const all = await clubHonors(client, context, clubId);
  const named = lowerIds(fields.honor_ids);
  if (named.some((id) => !all.has(id))) throw idsUnknown(context);
  const planned = planning === null ? [] : plannedIds(planning);
  if (planning !== null && named.some((id) => !planned.includes(id))) {
    throw refusal(context, "VALIDATION_FAILED", "honor_not_in_planning", "Mindestens eine Ehrung gehört nicht zu dieser Planung.");
  }
  // A planning keeps the entries of honors that were deleted since; they are not in the list any more.
  const honors = foundHonors(all, named.length > 0 ? named : planned);
  return { honors, planning, named: named.length > 0 };
}

/** What a preview says about an honor; a change of it makes the preview outdated. */
const honorState = (honors: JsonObject[]): string => stateOf(honors.map((honor) => [
  honor.id ?? null, honor.member_id ?? null, honor.title ?? null, isAwarded(honor), honor.certificate_file_id ?? null, honor.invitation_file_id ?? null,
]));

/** On confirm: the honors of the preview, unchanged, or nothing is sent. */
async function confirmedHonors(client: ComvenioApiClient, context: RequestContext, input: JsonValue, bound: JsonObject | undefined): Promise<JsonObject[]> {
  const ids = boundIds(bound, context);
  const all = await clubHonors(client, context, string(input, "club_id"));
  const honors = foundHonors(all, ids);
  if (honors.length !== ids.length || honorState(honors) !== bound?.state) throw previewOutdated(context);
  return honors;
}

const idsOf = (honors: JsonObject[]): string[] => honors.flatMap((honor) => (typeof honor.id === "string" ? [honor.id] : []));

// ── Sentences of the previews ────────────────────────────────────────────────

const LISTED = 8;
const LIST_CHARS = 420;
const SUMMARY_CHARS = 1_000;

/** A name or title from the club's data as part of a sentence: one line, and nothing the preview must not carry. */
function shown(value: JsonValue | undefined, fallback: string, max = 60): string {
  const line = typeof value === "string" ? cleanTitle(value).slice(0, max).trim() : "";
  return line === "" || containsSensitiveRawValue(line) ? fallback : line;
}
const quoted = (value: JsonValue | undefined): string => `„${shown(value, "ohne Titel")}“`;
const amount = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
const honorsText = (count: number): string => amount(count, "Ehrung", "Ehrungen");

/** The first entries that fit and how many more there are; the number is never left out. */
function listing(entries: readonly string[]): string {
  const taken: string[] = [];
  let length = 0;
  for (const entry of entries.slice(0, LISTED)) {
    if (taken.length > 0 && length + entry.length > LIST_CHARS) break;
    taken.push(entry);
    length += entry.length + 2;
  }
  const more = entries.length - taken.length;
  return more > 0 ? `${taken.join(", ")} und ${more} weitere` : taken.join(", ");
}

function germanDay(value: JsonValue | undefined, context: RequestContext): string | null {
  if (typeof value !== "string") return null;
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (plain) return `${plain[3]}.${plain[2]}.${plain[1]}`;
  const moment = new Date(value);
  if (Number.isNaN(moment.getTime())) return null;
  return new Intl.DateTimeFormat("de-DE", { timeZone: context.timezone, day: "2-digit", month: "2-digit", year: "numeric" }).format(moment);
}

const personName = (person: JsonObject): string =>
  shown([person.first_name, person.last_name].filter((part) => typeof part === "string").join(" "), "ein Mitglied");

/**
 * The names behind the first honors of a preview. The service decides whether this sign-in may read
 * a member; whoever may not sees the titles and the number only.
 */
async function honorEntries(client: ComvenioApiClient, context: RequestContext, clubId: string, honors: JsonObject[]): Promise<string[]> {
  const ids = [...new Set(honors.slice(0, LISTED).flatMap((honor) => text(honor.member_id) ?? []))];
  const names = new Map<string, string>();
  await Promise.all(ids.map(async (id) => {
    try {
      const member = await ownClubObject(client, context, "member", `/members/${id}`, clubId);
      names.set(id, personName(member));
    } catch (error) {
      if (!isConnectorError(error)) throw error;
    }
  }));
  return honors.map((honor) => {
    const name = names.get(text(honor.member_id) ?? "");
    return name === undefined ? quoted(honor.title) : `${quoted(honor.title)} für ${name}`;
  });
}

const sentences = (...parts: (string | false | null)[]): string =>
  parts.filter((part): part is string => typeof part === "string" && part !== "").join(" ").slice(0, SUMMARY_CHARS);

const eventText = (planning: JsonObject, context: RequestContext): string => {
  const day = germanDay(planning.event_start_time, context);
  return `Veranstaltung ${quoted(planning.event_title)}${day ? ` am ${day}` : ""}`;
};

// ── Values the service expects ───────────────────────────────────────────────

/** A plain day is sent as noon UTC, so it stays the same day in every European time zone. */
const awardInstant = (value: string): string => (/^\d{4}-\d{2}-\d{2}$/u.test(value) ? `${value}T12:00:00Z` : value);
const withAwardInstant = (fields: JsonObject): JsonObject =>
  (typeof fields.honored_at === "string" ? { ...fields, honored_at: awardInstant(fields.honored_at) } : fields);

function dueQuery(input: JsonValue, more: JsonObject = {}): JsonObject {
  return { ...scalarFields(record(input), ["club_id", "cutoff_date", "honor_chain_id", "department_id"]), ...more };
}
/** The title the service gives an honor it creates from this due entry; the preview names it like that. */
/** The title the service gives: a level whose name begins with the years stands alone („50 Jahre Mitgliedschaft“). */
function dueTitle(entry: JsonObject): string {
  const name = String(entry.honor_rule_name ?? "").trim();
  return new RegExp(`^${entry.milestone_years} Jahre\\b`, "u").test(name) ? name : `${entry.milestone_years} Jahre – ${entry.honor_rule_name}`;
}
/** One key for a due entry and for the honor created from it. */
const dueKey = (entry: JsonObject): string =>
  JSON.stringify([entry.member_id ?? null, entry.honor_chain_id ?? null, entry.milestone_years ?? null, entry.due_date ?? null, text(entry.title) ?? dueTitle(entry)]);
const dueState = (entries: JsonObject[]): string => stateOf(entries.map(dueKey).sort());

/** What create-from-due would create now. The service only computes here, so a refusal after it has written nothing. */
async function dueNow(client: ComvenioApiClient, context: RequestContext, input: JsonValue): Promise<JsonObject[]> {
  const answer = item(await client.request<JsonValue>({
    method: "POST", service: "member", path: `${HONORS}/compute-due`, context,
    body: dueQuery(input, { include_already_honored: false, highest_only: record(input).highest_only === true }), writes_nothing: true, redirect: "manual",
  }), context);
  return items(answer.results, context).filter((entry) => entry.already_honored !== true);
}

/** A change of the letter keeps what it does not name; null removes a field. */
function mergedTemplate(stored: JsonObject | null, changes: JsonObject): JsonObject | null {
  const merged = Object.fromEntries(Object.entries({ ...stored, ...changes }).filter(([, value]) => value !== null));
  return Object.keys(merged).length > 0 ? merged : null;
}

// ── Previews ─────────────────────────────────────────────────────────────────

const chainState = (chain: JsonObject, rules: JsonObject[]): string => stateOf([chain.name ?? null, rules.map((rule) => rule.id ?? null)]);

const prepareChainDelete: K7ConfirmationPreparer = async (input, context, client) => {
  const id = string(input, "chain_id");
  const chain = await ownChain(client, context, string(input, "club_id"), id);
  const rules = await chainRules(client, context, id);
  return {
    safe_summary: sentences(
      `Löscht die Ehrungskette ${quoted(chain.name)}`
        + (rules.length > 0 ? ` mit ${amount(rules.length, "Regel", "Regeln")}: ${listing(rules.map((rule) => quoted(rule.name)))}.` : "; sie hat keine Regeln."),
      "Danach werden nach dieser Kette keine Ehrungen mehr fällig. Schon angelegte und verliehene Ehrungen der Mitglieder bleiben.",
    ),
    bound: { state: chainState(chain, rules) },
    affected: { kind: "deletes", count: 1 + rules.length },
  };
};

const prepareRuleDelete: K7ConfirmationPreparer = async (input, context, client) => {
  const rule = await ownRule(client, context, string(input, "club_id"), string(input, "rule_id"));
  const years = typeof rule.min_years === "number" && rule.min_years > 0 ? ` (${amount(rule.min_years, "Jahr", "Jahre")})` : "";
  return {
    safe_summary: `Löscht die Regel ${quoted(rule.name)}${years} aus ihrer Ehrungskette. Schon angelegte und verliehene Ehrungen der Mitglieder bleiben.`,
    bound: { state: stateOf([rule.name ?? null, rule.min_years ?? null]) },
  };
};

const TOLD_AT_ONCE = "sofort die Nachricht „Du hast eine Ehrung erhalten“ (Postfach, E-Mail oder Push, je nach Einstellung)";

const prepareHonorCreate: K7ConfirmationPreparer = async (input, context, client) => {
  const clubId = string(input, "club_id");
  const honor = nested(input, "honor");
  await ownReferences(client, context, clubId, { departments: [honor.department_id] });
  let who = "ein Mitglied";
  try {
    who = personName(await ownClubObject(client, context, "member", `/members/${string(honor, "member_id")}`, clubId));
  } catch (error) {
    // Without the right to read members the preview stays without a name; the service checks the member's club.
    if (!isConnectorError(error) || error.code !== "PERMISSION_DENIED") throw error;
  }
  const awarded = typeof honor.honored_at === "string";
  return {
    safe_summary: sentences(
      `Legt für ${who} die ${awarded ? "schon verliehene" : "offene"} Ehrung ${quoted(honor.title)} an`
        + ` (fällig am ${germanDay(honor.due_date, context)}${awarded ? `, verliehen am ${germanDay(honor.honored_at, context)}` : ""}).`,
      awarded && record(input).notify_members === true
        ? `Hat das Mitglied ein Comvenio-Konto, bekommt es ${TOLD_AT_ONCE}.`
        : `Das Mitglied bekommt keine Nachricht${awarded ? "; auf Wunsch lässt sich eine mitschicken" : ", solange die Ehrung offen ist"}.`,
      awarded && "Alle, die im Verein Ehrungen sehen dürfen, sehen sie danach.",
    ),
    bound: { member_id: string(honor, "member_id") },
    affected: { kind: "creates", count: 1 },
  };
};

const prepareHonorDelete: K7ConfirmationPreparer = async (input, context, client) => {
  const { honors } = await chosenHonors(client, context, input);
  const awarded = honors.filter(isAwarded).length;
  const documents = honors.filter((honor) => text(honor.certificate_file_id) ?? text(honor.invitation_file_id)).length;
  return {
    safe_summary: sentences(
      `Löscht ${honorsText(honors.length)}: ${listing(await honorEntries(client, context, string(input, "club_id"), honors))}.`,
      awarded > 0 && `Davon ${awarded === 1 ? "ist 1" : `sind ${awarded}`} schon verliehen.`,
      documents > 0 && "Erzeugte Urkunden und Einladungen bleiben in den Dateien des Vereins.",
      "Das lässt sich hier nicht rückgängig machen.",
    ),
    bound: { honor_ids: idsOf(honors), state: honorState(honors) },
    affected: { kind: "deletes", count: honors.length },
  };
};

const prepareHonorMark: K7ConfirmationPreparer = async (input, context, client) => {
  const { honors, planning } = await chosenHonors(client, context, input);
  if (honors.length === 0) throw noneSelected(context);
  const open = honors.filter((honor) => !isAwarded(honor));
  const awarded = honors.filter(isAwarded);
  if (open.length === 0) throw alreadyAwarded(context);
  const fields = record(input);
  // A planning is awarded at its event, as the web app does it, unless the call names a time.
  const given = text(fields.honored_at) ?? text(planning?.event_end_time) ?? text(planning?.event_start_time);
  const honoredAt = given === null ? null : awardInstant(given);
  return {
    safe_summary: sentences(
      `Vermerkt ${honorsText(open.length)} als verliehen (${honoredAt === null ? "heute" : `am ${germanDay(honoredAt, context)}`}): `
        + `${listing(await honorEntries(client, context, string(input, "club_id"), open))}.`,
      awarded.length > 0 && `${honorsText(awarded.length)} ${awarded.length === 1 ? "ist" : "sind"} schon vermerkt und ${awarded.length === 1 ? "bleibt" : "bleiben"} unverändert.`,
      "Alle, die im Verein Ehrungen sehen dürfen, sehen sie danach; Mitglieder mit Comvenio-Konto bekommen einen Eintrag in ihrer Chronik.",
      fields.notify_members === true
        ? `Geehrte mit Comvenio-Konto bekommen ${TOLD_AT_ONCE}.`
        : "Eine Nachricht bekommen die Geehrten nicht; auf Wunsch lässt sich eine mitschicken.",
      fields.publish_feed === true
        ? "Dazu erscheint je Ehrung ein Beitrag im Vereins-Feed (nur für Mitglieder) und im eigenen Feed des Mitglieds."
        : "Im Vereins-Feed erscheint nichts.",
      typeof fields.notes === "string" && open.some((honor) => text(honor.notes)) && "Die neue Notiz ersetzt vorhandene Notizen.",
      planning !== null && `Die Planung ${quoted(planning.title)} wird danach abgeschlossen.`,
    ),
    bound: { honor_ids: idsOf(open), already_awarded_ids: idsOf(awarded), state: honorState(open), honored_at: honoredAt },
    affected: { kind: "updates", count: open.length },
  };
};

const prepareCreateFromDue: K7ConfirmationPreparer = async (input, context, client) => {
  const due = await dueNow(client, context, input);
  if (due.length === 0) throw refusal(context, "CONFLICT", "honor_nothing_due", "Bis zu diesem Stichtag ist keine neue Ehrung fällig.");
  const members = new Set(due.map((entry) => entry.member_id)).size;
  return {
    safe_summary: sentences(
      `Legt ${amount(due.length, "offene Ehrung", "offene Ehrungen")} für ${amount(members, "Mitglied", "Mitglieder")} an, fällig bis ${germanDay(record(input).cutoff_date, context)}: `
        + `${listing(due.map((entry) => `${quoted(dueTitle(entry))} für ${personName({ first_name: entry.member_first_name ?? null, last_name: entry.member_last_name ?? null })}`))}.`,
      record(input).highest_only === true
        ? "Je Mitglied und Kette entsteht nur die höchste erreichte Stufe."
        : due.length > members && "Je Mitglied entstehen alle noch fehlenden Stufen, nicht nur die höchste.",
      "Die Mitglieder bekommen dabei keine Nachricht.",
    ),
    bound: { expected_count: due.length, state: dueState(due) },
    affected: { kind: "creates", count: due.length },
  };
};

const planningState = (planning: JsonObject): string => stateOf([planning.title ?? null, planning.event_title ?? null, plannedIds(planning)]);

const preparePlanningDelete: K7ConfirmationPreparer = async (input, context, client) => {
  const planning = await ownPlanning(client, context, string(input, "club_id"), string(input, "planning_id"));
  return {
    safe_summary: `Löscht die Planung ${quoted(planning.title)} (${eventText(planning, context)}) mit ${honorsText(plannedIds(planning).length)}. `
      + "Die Ehrungen, ihre Urkunden und Einladungen und die Veranstaltung bleiben.",
    bound: { state: planningState(planning) },
    affected: { kind: "deletes", count: 1 },
  };
};

type DocumentKind = "certificate" | "invitation";
const DOCUMENTS = {
  certificate: { field: "certificate_file_id", one: "Urkunde", many: "Urkunden" },
  invitation: { field: "invitation_file_id", one: "Einladung", many: "Einladungen" },
} as const satisfies Record<DocumentKind, { field: string; one: string; many: string }>;

function replacedText(honors: JsonObject[], kind: DocumentKind): string | false {
  const words = DOCUMENTS[kind];
  const existing = honors.filter((honor) => text(honor[words.field])).length;
  return existing > 0 && `${amount(existing, `vorhandene ${words.one} wird`, `vorhandene ${words.many} werden`)} ersetzt. ${filesStay(existing)}`;
}

/** A document that is replaced: the content-service decides about the old file. */
const filesStay = (count: number): string =>
  `${count === 1 ? "Die Datei verschwindet" : "Die Dateien verschwinden"} dabei nur, wenn du Dateien des Vereins endgültig löschen darfst; sonst ${count === 1 ? "bleibt sie" : "bleiben sie"} dort liegen.`;

const prepareCertificateStart: K7ConfirmationPreparer = async (input, context, client) => {
  const { honors, planning } = await chosenHonors(client, context, input);
  if (honors.length === 0) throw noneSelected(context);
  const day = text(record(input).certificate_date) ?? localDay(planning?.event_start_time ?? planning?.event_end_time, context);
  return {
    safe_summary: sentences(
      `Lässt ${amount(honors.length, "Urkunde", "Urkunden")} erzeugen: ${listing(await honorEntries(client, context, string(input, "club_id"), honors))}.`,
      day !== null && `Datum der Verleihung: ${germanDay(day, context)}.`,
      replacedText(honors, "certificate"),
      "Grundlage ist die Vorlage der Regel oder der Kette; ohne Vorlage gestaltet die KI die Urkunde.",
      "Die Urkunden liegen danach in den Dateien des Vereins; an die Mitglieder wird nichts verschickt.",
    ),
    bound: { honor_ids: idsOf(honors), state: honorState(honors), certificate_date: day },
    affected: { kind: "creates", count: honors.length },
  };
};

const prepareInvitationStart: K7ConfirmationPreparer = async (input, context, client) => {
  const chosen = await chosenHonors(client, context, input);
  // Without named honors the letters go to those still to be awarded, not to those already honored.
  const honors = chosen.named ? chosen.honors : chosen.honors.filter((honor) => !isAwarded(honor));
  if (honors.length === 0 || chosen.planning === null) throw noneSelected(context);
  return {
    safe_summary: sentences(
      `Lässt ${amount(honors.length, "Einladung", "Einladungen")} als PDF erzeugen (${eventText(chosen.planning, context)}): `
        + `${listing(await honorEntries(client, context, string(input, "club_id"), honors))}.`,
      "Verschickt wird nichts: Die Briefe liegen danach in den Dateien des Vereins unter Mitglieder/Ehrungen; drucken und verschicken muss sie der Verein selbst.",
      replacedText(honors, "invitation"),
    ),
    bound: { honor_ids: idsOf(honors), state: honorState(honors) },
    affected: { kind: "creates", count: honors.length },
  };
};

const prepareDocumentDelete: K7ConfirmationPreparer = async (input, context, client) => {
  const kind = string(input, "kind") as DocumentKind;
  const words = DOCUMENTS[kind];
  const { honors } = await chosenHonors(client, context, input);
  const present = honors.filter((honor) => text(honor[words.field]));
  const without = honors.filter((honor) => !text(honor[words.field]));
  if (present.length === 0) throw refusal(context, "CONFLICT", "honor_document_missing", "Zu den Ehrungen gibt es kein solches Dokument.");
  return {
    safe_summary: sentences(
      `Löscht ${amount(present.length, words.one, words.many)}: ${listing(await honorEntries(client, context, string(input, "club_id"), present))}.`,
      "Darfst du Dateien des Vereins nicht endgültig löschen, wird nichts gelöscht.",
      "Die Ehrungen selbst bleiben.",
      without.length > 0 && `${honorsText(without.length)} ${without.length === 1 ? "hat" : "haben"} keine ${words.one} und ${without.length === 1 ? "bleibt" : "bleiben"} unberührt.`,
    ),
    bound: { honor_ids: idsOf(present), without_document_ids: idsOf(without), state: honorState(present) },
    affected: { kind: "deletes", count: present.length },
  };
};

/** The day of an instant in the time zone of the sign-in, as the service expects a date. */
function localDay(value: JsonValue | undefined, context: RequestContext): string | null {
  const german = germanDay(value, context);
  return german === null ? null : german.split(".").reverse().join("-");
}

export const HONOR_CONFIRMATION_PREPARERS = Object.freeze({
  "cai.member.26.honor_chain_delete": prepareChainDelete,
  "cai.member.30.honor_rule_delete": prepareRuleDelete,
  "cai.member.34.honor_create": prepareHonorCreate,
  "cai.member.36.honor_delete": prepareHonorDelete,
  "cai.member.37.honor_mark": prepareHonorMark,
  "cai.member.39.honor_create_from_due": prepareCreateFromDue,
  "cai.member.44.honor_planning_delete": preparePlanningDelete,
  "cai.member.45.honor_certificate_start": prepareCertificateStart,
  "cai.member.46.honor_invitation_start": prepareInvitationStart,
  "cai.member.47.honor_document_delete": prepareDocumentDelete,
} satisfies Partial<Record<HonorActionId, K7ConfirmationPreparer>>);

// ── Handlers ─────────────────────────────────────────────────────────────────

/** Which of the asked honors the answer names, and which it does not. */
function covered(asked: readonly string[], answered: readonly string[]): { done: string[]; missing: string[] } {
  const named = new Set(answered.map((id) => id.toLowerCase()));
  return { done: asked.filter((id) => named.has(id)), missing: asked.filter((id) => !named.has(id)) };
}

function answeredIds(answer: JsonValue, context: RequestContext): string[] {
  const ids = item(answer, context).honor_ids;
  if (!Array.isArray(ids)) throw unreadable(context);
  return strings(ids);
}

/** A started job is no result yet: the answer says how many honors it covers and where the files show up. */
function started(answer: JsonValue, honors: JsonObject[], kind: DocumentKind, context: RequestContext): JsonObject {
  const body = item(answer, context);
  const accepted = body.total_honors;
  if (typeof accepted !== "number" || !Number.isSafeInteger(accepted) || accepted < 0) throw unreadable(context);
  const running = typeof body.job_id === "string" && body.job_id !== "";
  const { field, one } = DOCUMENTS[kind];
  return {
    kind,
    status: running ? "started" : "unconfirmed",
    complete: running && accepted === honors.length,
    requested_count: honors.length,
    accepted_count: accepted,
    honors: honors.map((honor) => ({ honor_id: honor.id ?? null, previous_file_id: text(honor[field]) })),
    next_step: `Der Auftrag läuft im Hintergrund weiter. Fertig ist eine ${one} erst, wenn cai.member.31.honor_list bei der Ehrung eine neue ${field} zeigt.`,
  };
}

export const HONOR_ACTION_HANDLERS = Object.freeze({
  async "cai.member.22.honor_chain_list"(input, context, client) {
    return items(await request(client, context, "GET", "member", `${HONORS}/chains/by-club/${string(input, "club_id")}`), context).map(publicChain);
  },
  async "cai.member.23.honor_chain_show"(input, context, client) {
    const id = string(input, "chain_id");
    const chain = await ownChain(client, context, string(input, "club_id"), id);
    return { ...publicChain(chain), rules: (await chainRules(client, context, id)).map(publicRule) };
  },
  async "cai.member.24.honor_chain_create"(input, context, client) {
    const clubId = string(input, "club_id");
    const chain = nested(input, "chain");
    await ownReferences(client, context, clubId, {
      departments: [chain.department_id], positions: slotPositions(chain),
      files: [chain.default_certificate_template_file_id, chain.watermark_file_id],
    });
    return publicChain(item(await request(client, context, "POST", "member", `${HONORS}/chains`, { body: { ...chain, club_id: clubId } }), context));
  },
  async "cai.member.25.honor_chain_update"(input, context, client) {
    const clubId = string(input, "club_id");
    const id = string(input, "chain_id");
    const changes = nested(input, "changes");
    await ownChain(client, context, clubId, id);
    await ownReferences(client, context, clubId, {
      departments: [changes.department_id], positions: slotPositions(changes),
      files: [changes.default_certificate_template_file_id, changes.watermark_file_id],
    });
    return publicChain(item(await request(client, context, "PATCH", "member", `${HONORS}/chains/${id}`, { body: changes }), context));
  },
  async "cai.member.26.honor_chain_delete"(input, context, client, bound) {
    if (typeof bound?.state !== "string") throw previewMissing(context);
    const id = string(input, "chain_id");
    const chain = await ownChain(client, context, string(input, "club_id"), id);
    if (chainState(chain, await chainRules(client, context, id)) !== bound.state) throw previewOutdated(context);
    await request(client, context, "DELETE", "member", `${HONORS}/chains/${id}`);
    return { deleted: true, id };
  },
  async "cai.member.27.honor_rule_list"(input, context, client) {
    const clubId = string(input, "club_id");
    const chainId = record(input).chain_id;
    if (typeof chainId === "string") await ownChain(client, context, clubId, chainId);
    const path = typeof chainId === "string" ? `by-chain/${chainId}` : `by-club/${clubId}`;
    return items(await request(client, context, "GET", "member", `${HONORS}/rules/${path}`), context).map(publicRule);
  },
  async "cai.member.28.honor_rule_create"(input, context, client) {
    const clubId = string(input, "club_id");
    const rule = nested(input, "rule");
    await ownReferences(client, context, clubId, { files: [rule.certificate_template_file_id] });
    return publicRule(item(await request(client, context, "POST", "member", `${HONORS}/rules`, {
      body: { min_years: 0, ...rule, club_id: clubId },
    }), context));
  },
  async "cai.member.29.honor_rule_update"(input, context, client) {
    const clubId = string(input, "club_id");
    const id = string(input, "rule_id");
    const changes = nested(input, "changes");
    const rule = { ...await ownRule(client, context, clubId, id), ...changes };
    // As on create: without years every member would be due at once. A change of other fields asks nothing.
    const years = changes.min_years !== undefined || changes.award_mode !== undefined;
    if (years && rule.award_mode !== "MANUAL" && !(typeof rule.min_years === "number" && rule.min_years > 0)) throw ruleYearsMissing(context);
    await ownReferences(client, context, clubId, { files: [changes.certificate_template_file_id] });
    return publicRule(item(await request(client, context, "PATCH", "member", `${HONORS}/rules/${id}`, { body: changes }), context));
  },
  async "cai.member.30.honor_rule_delete"(input, context, client, bound) {
    if (typeof bound?.state !== "string") throw previewMissing(context);
    const id = string(input, "rule_id");
    const rule = await ownRule(client, context, string(input, "club_id"), id);
    if (stateOf([rule.name ?? null, rule.min_years ?? null]) !== bound.state) throw previewOutdated(context);
    await request(client, context, "DELETE", "member", `${HONORS}/rules/${id}`);
    return { deleted: true, id };
  },

  async "cai.member.31.honor_list"(input, context, client) {
    const clubId = string(input, "club_id");
    const { member_id: memberId, status } = record(input);
    const honors = typeof memberId === "string"
      ? await memberHonors(client, context, clubId, `${HONORS}/by-member/${memberId}`)
      : [...(await clubHonors(client, context, clubId)).values()];
    return page(honors.map(publicHonor).filter((honor) => status === undefined || honor.status === status), input);
  },
  async "cai.member.32.honor_awarded"(input, context, client) {
    const honors = await memberHonors(client, context, string(input, "club_id"), `${HONORS}/by-member/${string(input, "member_id")}/confirmed`);
    return page(honors.map(publicHonor), input);
  },
  async "cai.member.33.honor_show"(input, context, client) {
    return publicHonor(await ownClubObject(client, context, "member", `${HONORS}/${string(input, "honor_id")}`, string(input, "club_id")));
  },
  async "cai.member.34.honor_create"(input, context, client, bound) {
    const clubId = string(input, "club_id");
    const honor = nested(input, "honor");
    if (bound?.member_id !== honor.member_id) throw previewMissing(context);
    return publicHonor(item(await request(client, context, "POST", "member", `${HONORS}/`, {
      body: { ...withAwardInstant(honor), club_id: clubId, notify_members: record(input).notify_members === true },
    }), context));
  },
  async "cai.member.35.honor_update"(input, context, client) {
    const id = string(input, "honor_id").toLowerCase();
    const changes = nested(input, "changes");
    const honor = (await clubHonors(client, context, string(input, "club_id"))).get(id);
    if (!honor) throw notFound(context);
    // Awarding shows the honor to the club: that is honor_mark with its preview, not a silent change.
    if (typeof changes.honored_at === "string" && !isAwarded(honor)) {
      throw refusal(context, "VALIDATION_FAILED", "honor_mark_needed", "Eine offene Ehrung wird mit cai.member.37.honor_mark vermerkt.");
    }
    return publicHonor(item(await request(client, context, "PATCH", "member", `${HONORS}/${id}`, { body: withAwardInstant(changes) }), context));
  },
  async "cai.member.36.honor_delete"(input, context, client, bound) {
    const ids = idsOf(await confirmedHonors(client, context, input, bound));
    const answer = await request(client, context, "POST", "member", `${HONORS}/bulk-delete`, { body: { honor_ids: ids } });
    const { done, missing } = covered(ids, answeredIds(answer, context));
    return { complete: missing.length === 0, requested_count: ids.length, deleted_count: done.length, deleted_ids: done, missing_ids: missing };
  },
  async "cai.member.37.honor_mark"(input, context, client, bound) {
    const ids = idsOf(await confirmedHonors(client, context, input, bound));
    const fields = record(input);
    const honoredAt = text(bound?.honored_at);
    const answer = items(await request(client, context, "POST", "member", `${HONORS}/bulk-mark-honored`, {
      body: {
        honor_ids: ids,
        publish_feed: fields.publish_feed === true,
        notify_members: fields.notify_members === true,
        ...(honoredAt === null ? {} : { honored_at: honoredAt }),
        ...(typeof fields.notes === "string" ? { notes: fields.notes } : {}),
      },
    }), context);
    const marked = answer.filter(isAwarded);
    const { done, missing } = covered(ids, idsOf(marked));
    const planningCompleted = typeof fields.planning_id === "string"
      ? missing.length === 0 && await completePlanning(client, context, fields.planning_id)
      : null;
    return {
      complete: missing.length === 0 && planningCompleted !== false,
      requested_count: ids.length,
      marked_count: done.length,
      marked_ids: done,
      missing_ids: missing,
      already_awarded_ids: strings(bound?.already_awarded_ids),
      honored_at: text(marked[0]?.honored_at),
      planning_completed: planningCompleted,
    };
  },

  async "cai.member.38.honor_due"(input, context, client) {
    const fields = record(input);
    const answer = item(await request(client, context, "POST", "member", `${HONORS}/compute-due`, {
      body: dueQuery(input, { include_already_honored: fields.include_recorded === true, highest_only: fields.highest_only === true }),
    }), context);
    const due = items(answer.results, context).map((entry): JsonObject => ({
      ...scalarFields(entry, ["member_id", "honor_chain_id", "honor_type", "milestone_years", "due_date", "department_id"]),
      first_name: text(entry.member_first_name),
      last_name: text(entry.member_last_name),
      chain_name: text(entry.honor_chain_name),
      // Without a rule of its own the service repeats the chain id here.
      honor_rule_id: entry.honor_rule_id === entry.honor_chain_id ? null : text(entry.honor_rule_id),
      rule_name: text(entry.honor_rule_name),
      existing_honor_id: text(entry.existing_honor_id),
      status: entry.already_honored === true ? "awarded" : text(entry.existing_honor_id) ? "open" : "due",
    }));
    return { cutoff_date: string(input, "cutoff_date"), total_due: due.filter((entry) => entry.status === "due").length, ...page(due, input) };
  },
  async "cai.member.39.honor_create_from_due"(input, context, client, bound) {
    const expected = bound?.expected_count;
    if (typeof expected !== "number" || typeof bound?.state !== "string") throw previewMissing(context);
    if (dueState(await dueNow(client, context, input)) !== bound.state) throw previewOutdated(context);
    // The service computes the due honors once more while it writes: the answer is compared with the preview too.
    const created = items(await request(client, context, "POST", "member", `${HONORS}/create-from-due`, {
      body: dueQuery(input, { highest_only: record(input).highest_only === true }),
    }), context);
    return {
      complete: dueState(created) === bound.state,
      expected_count: expected,
      created_count: created.length,
      created: created.slice(0, MAX_CREATED_SHOWN).map(publicHonor),
    };
  },

  async "cai.member.40.honor_planning_list"(input, context, client) {
    return items(await request(client, context, "GET", "member", `${HONORS}/plannings/by-club/${string(input, "club_id")}`), context)
      .map((planning) => pick(planning, PLANNING_FIELDS));
  },
  async "cai.member.41.honor_planning_show"(input, context, client) {
    return publicPlanning(await ownPlanning(client, context, string(input, "club_id"), string(input, "planning_id")));
  },
  async "cai.member.42.honor_planning_create"(input, context, client) {
    const clubId = string(input, "club_id");
    const planning = nested(input, "planning");
    const template = planning.invitation_template === undefined ? {} : nested(planning, "invitation_template");
    // Title and time come from the event itself, never from the caller.
    const event = await ownClubObject(client, context, "event", `/events/${string(planning, "event_id")}`, clubId);
    await ownReferences(client, context, clubId, { departments: [planning.invitation_department_id], positions: [template.signature_position_id] });
    const all = await clubHonors(client, context, clubId);
    const ids = lowerIds(planning.honor_ids);
    if (ids.some((id) => !all.has(id))) throw idsUnknown(context);
    if (ids.some((id) => isAwarded(all.get(id)!))) throw alreadyAwarded(context);
    return publicPlanning(item(await request(client, context, "POST", "member", `${HONORS}/plannings`, {
      body: {
        ...scalarFields(planning, ["title", "status", "notes", "invitation_department_id"]),
        club_id: clubId,
        honor_ids: ids,
        event_id: event.id ?? string(planning, "event_id"),
        event_title: string(event, "title"),
        event_start_time: text(event.start_time),
        event_end_time: text(event.end_time),
        ...(planning.invitation_template === undefined ? {} : { invitation_overrides: mergedTemplate(null, template) }),
      },
    }), context));
  },
  async "cai.member.43.honor_planning_update"(input, context, client) {
    const clubId = string(input, "club_id");
    const id = string(input, "planning_id");
    const changes = nested(input, "changes");
    const template = changes.invitation_template === undefined ? {} : nested(changes, "invitation_template");
    const planning = await ownPlanning(client, context, clubId, id);
    await ownReferences(client, context, clubId, { departments: [changes.invitation_department_id], positions: [template.signature_position_id] });
    return publicPlanning(item(await request(client, context, "PATCH", "member", `${HONORS}/plannings/${id}`, {
      body: {
        ...scalarFields(changes, ["title", "status", "notes", "invitation_department_id"]),
        // The service replaces the whole letter: what the change does not name is sent along.
        ...(changes.invitation_template === undefined ? {} : { invitation_overrides: mergedTemplate(storedTemplate(planning), template) }),
      },
    }), context));
  },
  async "cai.member.44.honor_planning_delete"(input, context, client, bound) {
    if (typeof bound?.state !== "string") throw previewMissing(context);
    const id = string(input, "planning_id");
    const planning = await ownPlanning(client, context, string(input, "club_id"), id);
    if (planningState(planning) !== bound.state) throw previewOutdated(context);
    await request(client, context, "DELETE", "member", `${HONORS}/plannings/${id}`);
    return { deleted: true, id };
  },

  async "cai.member.45.honor_certificate_start"(input, context, client, bound) {
    const honors = await confirmedHonors(client, context, input, bound);
    const day = text(bound?.certificate_date);
    return started(await request(client, context, "POST", "member", `${HONORS}/start-certificate-job`, {
      body: {
        club_id: string(input, "club_id"),
        honor_ids: idsOf(honors),
        ...(day === null ? {} : { certificate_date: day }),
        ...scalarFields(record(input), ["date_format"]),
      },
    }), honors, "certificate", context);
  },
  async "cai.member.46.honor_invitation_start"(input, context, client, bound) {
    const honors = await confirmedHonors(client, context, input, bound);
    return started(await request(client, context, "POST", "member", `${HONORS}/start-invitation-job`, {
      body: { club_id: string(input, "club_id"), honor_ids: idsOf(honors), planning_id: string(input, "planning_id") },
    }), honors, "invitation", context);
  },
  async "cai.member.47.honor_document_delete"(input, context, client, bound) {
    const kind = string(input, "kind") as DocumentKind;
    const honors = await confirmedHonors(client, context, input, bound);
    const ids = idsOf(honors);
    const answer = await request(client, context, "POST", "member", `${HONORS}/bulk-delete-${kind}s`, { body: { honor_ids: ids } })
      .catch((error: unknown) => {
        // The only conflict of these routes: the storage kept every file, so nothing was changed.
        if (!isConnectorError(error) || error.code !== "CONFLICT") throw error;
        throw refusal(context, "CONFLICT", "honor_documents_kept", "Der Dateispeicher hat das Löschen abgelehnt.");
      });
    const { done, missing } = covered(ids, answeredIds(answer, context));
    // The service keeps the link where the storage kept the file; whether the others are gone is asked where they were stored.
    const files = new Map(honors.map((honor) => [honor.id as string, honor[DOCUMENTS[kind].field] as string]));
    const remaining = await remainingFiles(client, context, ids.map((id) => files.get(id)!));
    const deleted = done.filter((id) => !remaining.includes(files.get(id)!));
    return {
      kind,
      complete: missing.length === 0 && remaining.length === 0,
      requested_count: ids.length,
      deleted_count: deleted.length,
      deleted_ids: deleted,
      missing_ids: missing,
      without_document_ids: strings(bound?.without_document_ids),
      remaining_file_ids: remaining,
      ...(remaining.length > 0 ? {
        next_step: sentences(
          missing.length > 0 && `Bei ${honorsText(missing.length)} hat der Dateispeicher das Löschen abgelehnt; Datei und Verweis bleiben. Bitte später noch einmal versuchen.`,
          done.length > deleted.length && `Bei ${honorsText(done.length - deleted.length)} ist der Verweis entfernt, die Datei aber nicht gelöscht oder ihre Löschung nicht bestätigt. `
            + "Löschen kann sie in den Dateien des Vereins, wer dort endgültig löschen darf.",
        ),
      } : {}),
    };
  },
} satisfies Record<HonorActionId, K7ActionHandler>);

/** The files that are not known to be gone: only the 404 of the content-service says that. */
async function remainingFiles(client: ComvenioApiClient, context: RequestContext, files: string[]): Promise<string[]> {
  const there: string[] = [];
  for (let start = 0; start < files.length; start += FILES_AT_ONCE) {
    const asked = await Promise.all(files.slice(start, start + FILES_AT_ONCE).map(async (id) => {
      try {
        await request(client, context, "GET", "content", `/files/${id}`);
      } catch (error) {
        if (!isConnectorError(error)) throw error;
        if (error.code === "NOT_FOUND") return [];
      }
      return [id];
    }));
    there.push(...asked.flat());
  }
  return there;
}
const FILES_AT_ONCE = 10;

/** `created` shows at most this many; `created_count` always names all of them. */
const MAX_CREATED_SHOWN = 200;

/** The awards are written: a planning that does not close is part of the answer, not a failure of them. */
async function completePlanning(client: ComvenioApiClient, context: RequestContext, planningId: string): Promise<boolean> {
  try {
    const planning = await request(client, context, "PATCH", "member", `${HONORS}/plannings/${planningId}`, { body: { status: "COMPLETED" } });
    return planning !== null && typeof planning === "object" && !Array.isArray(planning) && planning.status === "COMPLETED";
  } catch (error) {
    if (!isConnectorError(error)) throw error;
    return false;
  }
}
