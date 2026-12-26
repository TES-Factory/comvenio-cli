import { createHash } from "node:crypto";

import {
  createConnectorError,
  isConnectorError,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";
import type { ComvenioApiClient } from "@comvenio/comvenio-client";

import { containsSensitiveRawValue } from "../../widgets/confirmation/projector.ts";
import { cleanTitle, ownClubObject, record, scalarFields, type JsonObject } from "./adapter.ts";
import type { K7ConfirmationPreparer } from "./types.ts";

// What the member actions on groups, positions, departments and duplicates share: refusals before a
// write, reading answers, and the sentences of their previews.

// ── Refusals ─────────────────────────────────────────────────────────────────

/** The two refusals that say which right is missing; every other missing right keeps the general sentence. */
export const CLUB_ROLE_REASONS: ReadonlySet<string> = new Set(["position_needs_club_role", "duplicate_needs_club_role"]);

/** A stop of the connector before any write; the sentence for the person belongs to the reason. */
export function refusal(
  context: RequestContext,
  code: "VALIDATION_FAILED" | "CONFLICT" | "PERMISSION_DENIED",
  reason: string,
  message: string,
): Error {
  return createConnectorError({ code, message, detail: reason, request_id: context.request_id, retryable: false, nothing_written: true });
}

const previewOutdated = (context: RequestContext): Error =>
  refusal(context, "CONFLICT", "member_preview_outdated", "Der Stand hat sich seit der Vorschau geändert.");

function previewMissing(context: RequestContext): Error {
  return createConnectorError({
    code: "CONFIRMATION_MISMATCH", message: "Die Vorschau fehlt; erst die Vorschau erzeugen, dann bestätigen.",
    request_id: context.request_id, retryable: false,
  });
}

export function notFound(context: RequestContext): Error {
  return createConnectorError({
    code: "NOT_FOUND", message: "Die angeforderte Ressource wurde nicht gefunden.", request_id: context.request_id, retryable: false,
  });
}

export function tenantMismatch(context: RequestContext): Error {
  return createConnectorError({
    code: "TENANT_MISMATCH", message: "Das Objekt gehört nicht zum Verein der Anmeldung.", request_id: context.request_id, retryable: false,
  });
}

export type ServiceReason = readonly [code: "VALIDATION_FAILED" | "CONFLICT" | "PERMISSION_DENIED", reason: string, message: string];

/** A refusal of the service with one of these fixed codes, sent before it wrote anything, keeps its reason. */
export async function named<T>(context: RequestContext, reasons: Readonly<Record<string, ServiceReason>>, call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (!isConnectorError(error)) throw error;
    const sent = /^[A-Z][A-Z0-9_]+/u.exec(error.detail ?? "")?.[0];
    const known = sent !== undefined && Object.hasOwn(reasons, sent) ? reasons[sent] : undefined;
    if (known === undefined) throw error;
    throw refusal(context, ...known);
  }
}

// ── Answers of the service ───────────────────────────────────────────────────

export function unreadable(context: RequestContext): Error {
  return createConnectorError({
    code: "UPSTREAM_UNAVAILABLE", message: "Der Comvenio-Dienst hat keine freigegebene Antwortform geliefert.",
    request_id: context.request_id, retryable: false,
  });
}

export function item(value: JsonValue | undefined, context: RequestContext): JsonObject {
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) throw unreadable(context);
  return value;
}

export function items(value: JsonValue | undefined, context: RequestContext): JsonObject[] {
  if (!Array.isArray(value)) throw unreadable(context);
  return value.map((entry) => item(entry, context));
}

export const text = (value: JsonValue | undefined): string | null => (typeof value === "string" ? value : null);

/** One value for a state; the confirmation compares it with the state it finds. */
export const stateOf = (value: JsonValue): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");

const TEXT_LIMIT = 4_000;
/** The named fields only; a long text ends with "…". */
export function pick(source: JsonObject, keys: readonly string[]): JsonObject {
  const picked = scalarFields(source, keys);
  for (const [key, value] of Object.entries(picked)) {
    if (typeof value === "string" && value.length > TEXT_LIMIT) picked[key] = `${value.slice(0, TEXT_LIMIT - 1)}…`;
  }
  return picked;
}

export function page(list: JsonValue[], input: JsonValue): JsonObject {
  const { limit, offset } = record(input) as { limit: number; offset: number };
  return { items: list.slice(offset, offset + limit), total: list.length, limit, offset };
}

/**
 * A read only a preview or a better reason needs: null when this sign-in may not see it. The write
 * itself is decided by the service, which checks right and club on its own.
 */
export async function ifReadable<T>(read: Promise<T>, more: readonly string[] = []): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if (isConnectorError(error) && ["PERMISSION_DENIED", "SCOPE_REQUIRED", ...more].includes(error.code)) return null;
    throw error;
  }
}

/** A member of the club of the sign-in; null when it may not be read. A member of another club stops the call. */
export const clubMember = (client: ComvenioApiClient, context: RequestContext, clubId: string, memberId: string, more: readonly string[] = []) =>
  ifReadable(ownClubObject(client, context, "member", `/members/${memberId}`, clubId), more);

// ── Preview and confirmation ─────────────────────────────────────────────────
// Both read the same facts: the preview says them, the confirmation carries out only an unchanged state.

type AffectedKind = "creates" | "updates" | "deletes" | "imports";
export interface Facts { state: string; summary: string }
export type FactsReader<T extends Facts = Facts> = (input: JsonValue, context: RequestContext, client: ComvenioApiClient) => Promise<T>;

export const prepared = <T extends Facts>(
  facts: FactsReader<T>,
  kind: AffectedKind | ((found: T) => AffectedKind),
  count: (found: T) => number = () => 1,
): K7ConfirmationPreparer => async (input, context, client) => {
  const found = await facts(input, context, client);
  return { safe_summary: found.summary, bound: { state: found.state }, affected: { kind: typeof kind === "string" ? kind : kind(found), count: count(found) } };
};

/** The facts of the preview, read again; a changed or missing preview ends the call before the write. */
export async function confirmed<T extends Facts>(
  facts: FactsReader<T>, input: JsonValue, context: RequestContext, client: ComvenioApiClient, bound: JsonObject | undefined,
): Promise<T> {
  if (typeof bound?.state !== "string") throw previewMissing(context);
  const found = await facts(input, context, client);
  if (found.state !== bound.state) throw previewOutdated(context);
  return found;
}

// ── Sentences of the previews ────────────────────────────────────────────────

export const SUMMARY_CHARS = 1_000;
const LISTED = 8;

/** A name from the club's data as part of a sentence: one line, and nothing the preview must not carry. */
export function shown(value: JsonValue | undefined, fallback: string, max = 60): string {
  const line = typeof value === "string" ? cleanTitle(value).trim() : "";
  if (line === "" || containsSensitiveRawValue(line)) return fallback;
  return line.length > max ? `${line.slice(0, max - 1).trim()}…` : line;
}
export const quoted = (value: JsonValue | undefined): string => `„${shown(value, "ohne Namen")}“`;
export const amount = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** The name, or „ein Mitglied“ where it may not be read; after „von“ with the other ending. */
export const personName = (person: JsonObject | null, unnamed = "ein Mitglied"): string =>
  shown(person === null ? null : [person.first_name, person.last_name].filter((part) => typeof part === "string").join(" "), unnamed);
export const ofPerson = (person: JsonObject | null): string => `von ${personName(person, "einem Mitglied")}`;

/** The first entries that fit and how many more there are; the number is never left out. */
export function listing(entries: readonly string[], chars = 300, { most = LISTED, by = ", " }: { most?: number; by?: string | undefined } = {}): string {
  const taken: string[] = [];
  let length = 0;
  for (const entry of entries.slice(0, most)) {
    if (taken.length > 0 && length + entry.length > chars) break;
    taken.push(entry);
    length += entry.length + by.length;
  }
  const more = entries.length - taken.length;
  return more > 0 ? `${taken.join(by)} und ${more} weitere` : taken.join(by);
}

export const sentences = (...parts: (string | false | null)[]): string =>
  parts.filter((part): part is string => typeof part === "string" && part !== "").join(" ").slice(0, SUMMARY_CHARS);

export function germanDay(value: JsonValue | undefined): string {
  const plain = /^(\d{4})-(\d{2})-(\d{2})/u.exec(text(value) ?? "");
  return plain ? `${plain[3]}.${plain[2]}.${plain[1]}` : "unbekannt";
}

/** Today as a calendar date in the time zone of the sign-in. */
export function today(context: RequestContext): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: context.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
