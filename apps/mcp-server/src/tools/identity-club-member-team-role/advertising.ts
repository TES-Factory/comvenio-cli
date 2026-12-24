/**
 * Platform advertising of a firm (contract advertising-portal v2, party comvenio-cli; feature 2026-12-24-1/S8, K13):
 * fourteen actions over the marketing-service for the signed-in person's own advertising accounts.
 *
 *   cai.advertising.01.account_list     GET   /advertisers/mine                      (read)
 *   cai.advertising.02.package_list     GET   /packages/                             (read)
 *   cai.advertising.03.campaign_list    GET   /campaigns/                            (read)
 *   cai.advertising.04.campaign_show    GET   /campaigns/{id} and …/creatives/       (read)
 *   cai.advertising.05.booking_list     GET   /bookings/                             (read)
 *   cai.advertising.06.campaign_create  POST  /campaigns/                            (reversible)
 *   cai.advertising.07.campaign_update  PATCH /campaigns/{id}                        (reversible)
 *   cai.advertising.08.creative_create  POST  /campaigns/{id}/creatives/             (reversible)
 *   cai.advertising.09.creative_update  PATCH /campaigns/{id}/creatives/{id}         (confirmed)
 *   cai.advertising.10.campaign_submit  POST  /campaigns/{id}/submit                 (confirmed)
 *   cai.advertising.11.campaign_pause   POST  /campaigns/{id}/pause                  (confirmed)
 *   cai.advertising.12.campaign_resume  POST  /campaigns/{id}/resume                 (reversible)
 *   cai.advertising.13.offer_cancel     POST  /bookings/{id}/cancel                  (confirmed)
 *   cai.advertising.14.offer_request    POST  /campaigns/{id}/request-offer          (confirmed)
 *
 * They act for a person with an advertising account, never for a club: no club right, the club is only the context of
 * the sign-in (as cai.follow.*). What Comvenio does itself (verify, review, offer, payment, activation, stop, refund,
 * packages, figures, settings) has no action. Because the service lets a platform administrator pass everywhere, every
 * action first reads /advertisers/mine and acts only on an account listed there that belongs to no club (A1, A6).
 * A confirmed action runs its preview again on confirm and stops when anything it showed has changed.
 */
import type { ComvenioApiClient, ComvenioHttpMethod } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";

import { containsSensitiveRawValue } from "../../widgets/confirmation/projector.ts";
import type { K7ActionHandler, K7ActionSchemaContract, K7ConfirmationPreparer } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };

/** Contract appendix A: the only target groups a firm can choose. */
export const ADVERTISING_CATEGORIES = [
  "FUSSBALL", "TENNIS", "SCHWIMMEN", "LEICHTATHLETIK", "HANDBALL", "BASKETBALL", "VOLLEYBALL", "GOLF", "REITEN", "TANZEN", "KAMPFSPORT",
  "TISCHTENNIS", "BADMINTON", "HOCKEY", "RUGBY", "KLETTERN", "RADSPORT", "MOTORSPORT", "SKIFAHREN", "SCHIESSEN", "BOGENSCHIESSEN", "SEGELN",
  "RUDERN", "TURNEN", "BOXEN", "RINGEN", "MUSIK", "THEATER", "SCHACH", "KUNST", "LESEN", "FOTOGRAFIE",
] as const;

/** Contract § 4.1: the derived state in every answer. */
const CAMPAIGN_STATES = ["draft", "pending_review", "rejected", "approved", "completed", "paused", "scheduled", "active"] as const;
/** Contract § 6.5. */
const BOOKING_STATES = ["pending_payment", "active", "completed", "cancelled_by_user", "cancelled_by_admin"] as const;
/** Contract § 4.4: the parts a submission can miss; anything else the service might name stays out. */
const SUBMIT_PARTS: ReadonlySet<string> = new Set(["creative", "creative.title", "creative.body", "creative.cta_text", "creative.cta_url", "requested_package_id"]);

// ── inputs ───────────────────────────────────────────────────────────────

const uuid = z.string().uuid();
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const targetingInput = z.object({
  // The package limits the number (max_target_categories, 0 to 10); the service checks it.
  categories: z.array(z.enum(ADVERTISING_CATEGORIES)).max(10).refine(unique).optional(),
  postal_prefixes: z.array(z.string().regex(/^[0-9]{2,3}$/u)).max(20).refine(unique).optional(),
}).strict();
const campaignFields = {
  name: z.string().trim().min(1).max(100),
  requested_package_id: uuid,
  requested_start_on: z.iso.date().nullable(),
  targeting_config: targetingInput,
};
/** § 5: what fits into a creative; one from before v2 may be longer. */
const TEXT_LIMITS = { title: 80, body: 200, cta_text: 30 } as const;
const creativeFields = {
  title: z.string().trim().min(1).max(TEXT_LIMITS.title),
  body: z.string().trim().min(1).max(TEXT_LIMITS.body),
  cta_text: z.string().trim().min(1).max(TEXT_LIMITS.cta_text),
  // Domain, credentials and the rest are the service's rule (422 invalid_link); a preview refuses only what is not https.
  cta_url: z.string().trim().min(1).max(500),
  hero_image_file_id: uuid.nullable(),
};
const named = (changes: Record<string, unknown>) => Object.keys(changes).length > 0;
const accountInput = <T extends readonly [string, ...string[]]>(states: T) =>
  z.object({ club_id: uuid, advertiser_id: uuid, status: z.enum(states).optional() }).strict();
const campaignInput = z.object({ club_id: uuid, campaign_id: uuid }).strict();

// ── answers (unknown fields dropped, the old money fields of v1 with them) ─

const id = uuid;
const text = z.string().max(4_000);
const time = z.string().max(64).nullable().optional();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const count = z.number().int().min(0);

const accountOut = z.object({
  id, company_name: text, website_url: text.nullable().optional(), address: text.nullable().optional(),
  contact_person: text.nullable().optional(), contact_email: text.nullable().optional(), organization_type: text.nullable().optional(),
  logo_file_id: uuid.nullable().optional(), is_verified: z.boolean(), verification_state: z.enum(["new", "verified", "rejected", "changed"]),
  verification_note: text.nullable().optional(),
  // Null for an account from before v2 that has not said yet that it is no private person (E3).
  business_confirmed_at: z.string().max(64).nullable(), created_at: time, updated_at: time,
}).strip();
const packageOut = z.object({
  id, name: text, description: text.nullable().optional(), price_cents: count, duration_days: z.number().int().min(1),
  included_impressions: count, max_target_categories: count.nullable().optional(), is_featured: z.boolean().optional(),
  allowed_placements: z.array(z.string().max(60)).max(20).optional(),
}).strip();
const bookingOut = z.object({
  // Only a booking from before v2 (`legacy`) has no campaign.
  id, campaign_id: uuid.nullable(), campaign_name: text.nullable().optional(), advertiser_id: uuid, company_name: text.nullable().optional(),
  package_id: uuid.nullable().optional(), package_name: text.nullable().optional(), status: z.enum(BOOKING_STATES),
  price_cents: count, is_paid: z.boolean(), paid_on: day.nullable().optional(), payment_reference: text.nullable().optional(),
  offer_valid_until: day.nullable(), offer_expired: z.boolean(), duration_days: count.nullable(), included_impressions: count.nullable(),
  delivered_impressions: count.nullable(), clicks: count.nullable(), starts_on: day.nullable(), ends_on: day.nullable(), booked_at: time,
  cancelled_at: time, cancellation_note: text.nullable().optional(), refund_cents: count.nullable().optional(), refunded_at: time,
  legacy: z.boolean().optional(),
}).strip();
const campaignOut = z.object({
  id, advertiser_id: uuid, company_name: text.nullable().optional(), name: text, status: z.enum(CAMPAIGN_STATES),
  delivery_blocked: z.enum(["account_not_verified", "ads_disabled"]).nullable(), paused_by: z.enum(["advertiser", "platform"]).nullable(),
  pause_note: text.nullable().optional(), paused_at: time, requested_package_id: uuid.nullable(), requested_package_name: text.nullable().optional(),
  requested_start_on: day.nullable(),
  targeting_config: z.object({ categories: z.array(z.string().max(60)).max(100).optional(), postal_prefixes: z.array(z.string().max(5)).max(100).optional() }).strip(),
  content_version: count, offer_requested_at: time, review_note: text.nullable().optional(), reviewed_at: time, submitted_at: time,
  content_changed_at: time, created_at: time,
  // Always there in v2 (§ 4.3); a service without it answers another contract, and "no booking" would be a guess.
  booking: bookingOut.nullable(),
}).strip();
const creativeOut = z.object({
  id, campaign_id: uuid, title: text.nullable(), body: text.nullable().optional(), cta_text: text.nullable().optional(),
  cta_url: text.nullable().optional(), hero_image_file_id: uuid.nullable().optional(), created_at: time,
}).strip();

type Account = z.infer<typeof accountOut>;
type Package = z.infer<typeof packageOut>;
type Booking = z.infer<typeof bookingOut>;
type Campaign = z.infer<typeof campaignOut>;
type Creative = z.infer<typeof creativeOut>;

const contract = (input: z.ZodType, output: z.ZodType): K7ActionSchemaContract => ({ input, output });

export const ADVERTISING_SCHEMAS = {
  "cai.advertising.01.account_list": contract(z.object({ club_id: uuid }).strict(), z.array(accountOut)),
  "cai.advertising.02.package_list": contract(z.object({ club_id: uuid }).strict(), z.array(packageOut)),
  "cai.advertising.03.campaign_list": contract(accountInput(CAMPAIGN_STATES), z.array(campaignOut)),
  "cai.advertising.04.campaign_show": contract(campaignInput, z.object({ campaign: campaignOut, creative: creativeOut.nullable() }).strict()),
  "cai.advertising.05.booking_list": contract(accountInput(BOOKING_STATES), z.array(bookingOut)),
  "cai.advertising.06.campaign_create": contract(z.object({
    club_id: uuid, advertiser_id: uuid, name: campaignFields.name, requested_package_id: campaignFields.requested_package_id.optional(),
    requested_start_on: campaignFields.requested_start_on.optional(), targeting_config: campaignFields.targeting_config.optional(),
  }).strict(), campaignOut),
  "cai.advertising.07.campaign_update": contract(campaignInput.extend({
    changes: z.object({
      ...campaignFields,
      targeting_config: targetingInput.refine(named).describe("Zielgruppe. Was du nicht nennst, bleibt; eine leere Liste leert das Feld."),
    }).partial().strict().refine(named),
  }).strict(), campaignOut),
  // Partial on purpose: a draft may miss text or link, the submission names what is missing (§ 4.4).
  "cai.advertising.08.creative_create": contract(campaignInput.extend({
    creative: z.object(creativeFields).partial({ body: true, cta_text: true, cta_url: true, hero_image_file_id: true }).strict(),
  }).strict(), creativeOut),
  "cai.advertising.09.creative_update": contract(campaignInput.extend({ changes: z.object(creativeFields).partial().strict().refine(named) }).strict(), creativeOut),
  "cai.advertising.10.campaign_submit": contract(campaignInput, campaignOut),
  "cai.advertising.11.campaign_pause": contract(campaignInput, campaignOut),
  "cai.advertising.12.campaign_resume": contract(campaignInput, campaignOut),
  "cai.advertising.13.offer_cancel": contract(campaignInput, bookingOut),
  "cai.advertising.14.offer_request": contract(campaignInput, campaignOut),
} as const;

// ── refusals ─────────────────────────────────────────────────────────────

/** The two refusals of the service that say what is missing (§ 2); reviewed for these actions only. */
export const ADVERTISING_ACCESS_REQUIRED = "advertising_access_required";
export const ADVERTISING_VERIFICATION_REQUIRED = "advertising_verification_required";
export const ADVERTISING_REFUSALS: ReadonlySet<string> = new Set([ADVERTISING_ACCESS_REQUIRED, ADVERTISING_VERIFICATION_REQUIRED]);
const FORBIDDEN_TEXTS: Readonly<Record<string, string>> = {
  "Advertiser access required": ADVERTISING_ACCESS_REQUIRED,
  "Advertiser verification required": ADVERTISING_VERIFICATION_REQUIRED,
};
const BUSINESS_CONFIRMATION_REQUIRED = "advertising_business_confirmation_required";
/**
 * The service's codes a firm can meet (§ 1, § 4 to § 6.4), each with its reviewed reason. The contract test compares
 * them with the list scripts/advertising-service-codes.ts reads from the service.
 */
const SERVICE_REASONS: Readonly<Record<string, string>> = {
  club_sponsor_no_platform_ads: "advertising_club_sponsor",
  creative_exists: "advertising_creative_exists",
  invalid_link: "advertising_invalid_link",
  booking_exists: "advertising_booking_exists",
  booking_paid: "advertising_booking_paid",
  paused_by_platform: "advertising_paused_by_platform",
  package_not_available: "advertising_package_not_available",
  start_in_past: "advertising_start_in_past",
  business_confirmation_required: BUSINESS_CONFIRMATION_REQUIRED,
  // Only Comvenio enters a payment (§ 6.3), so no action meets this one; its sentence is there all the same.
  paid_before_offer: "advertising_paid_before_offer",
  // The offer ended in the same moment, or the row is from before v2: there is nothing to cancel.
  booking_state: "advertising_no_open_offer",
  booking_legacy: "advertising_no_open_offer",
};
/** Refusals of the service; a reason nobody has reviewed for these actions is taken out of them. */
const REFUSAL_CODES: ReadonlySet<string> = new Set(["PERMISSION_DENIED", "NOT_FOUND", "CONFLICT", "VALIDATION_FAILED"]);

const asObject = (value: unknown): JsonObject => (value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {});
const stateReason = (status: unknown) =>
  (CAMPAIGN_STATES as readonly unknown[]).includes(status) ? `advertising_campaign_state (status: ${String(status)})` : "advertising_campaign_state";
function incompleteReason(missing: unknown): string {
  const parts = Array.isArray(missing) ? missing.filter((part): part is string => typeof part === "string" && SUBMIT_PARTS.has(part)) : [];
  return parts.length > 0 ? `advertising_campaign_incomplete (missing: ${[...new Set(parts)].join(", ")})` : "advertising_campaign_incomplete";
}

const categoriesReason = (max: unknown) => (typeof max === "number" && Number.isInteger(max) && max >= 0 && max <= 10
  ? `advertising_too_many_categories (max: ${max})` : "advertising_too_many_categories");

function reasonOf(code: string, detail: string | undefined, coded: JsonObject): string | null {
  if (detail === undefined) return null;
  if (code === "PERMISSION_DENIED") return Object.hasOwn(FORBIDDEN_TEXTS, detail) ? FORBIDDEN_TEXTS[detail]! : null;
  const word = detail.split(/[\s(:]/u)[0]!;
  if (word === "campaign_state") return stateReason(coded.status);
  if (word === "campaign_incomplete") return incompleteReason(coded.missing);
  if (word === "too_many_categories") return categoriesReason(coded.max);
  return Object.hasOwn(SERVICE_REASONS, word) ? SERVICE_REASONS[word]! : null;
}

function refusal(context: RequestContext, code: "CONFLICT" | "VALIDATION_FAILED" | "PERMISSION_DENIED", detail: string, message: string): Error {
  return createConnectorError({ code, detail, message, request_id: context.request_id, retryable: false, nothing_written: true });
}
const accessRequired = (context: RequestContext) =>
  refusal(context, "PERMISSION_DENIED", ADVERTISING_ACCESS_REQUIRED, "Die Anmeldung gehört zu keinem solchen Werbekonto.");

// ── requests ─────────────────────────────────────────────────────────────

async function ads(
  client: ComvenioApiClient, context: RequestContext, method: ComvenioHttpMethod, path: string,
  options: { query?: Record<string, string>; body?: JsonValue } = {},
): Promise<JsonValue> {
  const answered: { coded: JsonObject } = { coded: {} };
  try {
    return await client.request<JsonValue>({
      method, service: "marketing", path, context, ...options, on_error_detail: (_status, detail) => { answered.coded = asObject(detail); },
    });
  } catch (error) {
    if (!isConnectorError(error)) throw error;
    // A wished package that no longer exists is one that is not offered; "not found" would seem to mean the ad.
    if (method !== "GET" && error.code === "NOT_FOUND" && error.detail === "Package not found") {
      throw refusal(context, "VALIDATION_FAILED", "advertising_package_not_available", "Das Paket wird nicht angeboten.");
    }
    if (error.detail === undefined || !REFUSAL_CODES.has(error.code)) throw error;
    // Without its reason the person reads the general sentence. The raw word could be a reviewed code of another
    // service (note_required of the finances) and would then speak of something else.
    const detail = reasonOf(error.code, error.detail, answered.coded);
    throw createConnectorError({
      code: error.code, message: error.message, request_id: context.request_id, retryable: error.retryable, ...(detail === null ? {} : { detail }),
    });
  }
}

/** An answer in the contract's form, or an outage: never a state read out of another form. */
function released<T>(schema: z.ZodType<T>, value: unknown, context: RequestContext): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw createConnectorError({
    code: "UPSTREAM_UNAVAILABLE", message: "Der Comvenio-Dienst hat keine freigegebene Antwortform geliefert.", request_id: context.request_id, retryable: false,
  });
}

const campaignPath = (campaignId: string) => `/campaigns/${encodeURIComponent(campaignId)}`;
const creativesPath = (campaignId: string) => `${campaignPath(campaignId)}/creatives/`;
const field = (input: JsonValue, key: string): string => {
  const value = asObject(input)[key];
  if (typeof value !== "string") throw new Error(`Die validierte Eingabe enthält kein ${key}.`);
  return value;
};

/** The person's own advertising accounts; an account of a club is a club sponsor and none of them (§ 1.1, A1). */
async function ownAccounts(client: ComvenioApiClient, context: RequestContext): Promise<Account[]> {
  const rows = await ads(client, context, "GET", "/advertisers/mine");
  const own = Array.isArray(rows) ? rows.filter((row) => (asObject(row).club_id ?? null) === null) : rows;
  return released(z.array(accountOut), own, context);
}

async function ownAccount(client: ComvenioApiClient, context: RequestContext, advertiserId: string): Promise<Account> {
  const found = (await ownAccounts(client, context)).find((account) => account.id.toLowerCase() === advertiserId.toLowerCase());
  if (!found) throw accessRequired(context);
  return found;
}

/** The campaign and its account; a campaign of another firm is refused in the words of the service (A6). */
async function ownCampaign(client: ComvenioApiClient, context: RequestContext, input: JsonValue): Promise<{ account: Account; campaign: Campaign }> {
  const accounts = await ownAccounts(client, context);
  if (accounts.length === 0) throw accessRequired(context);
  const campaign = released(campaignOut, await ads(client, context, "GET", campaignPath(field(input, "campaign_id"))), context);
  const account = accounts.find((entry) => entry.id.toLowerCase() === campaign.advertiser_id.toLowerCase());
  if (!account) throw accessRequired(context);
  return { account, campaign };
}

/** The latest booking of this contract; one from before v2 has no effect (§ 4.1 "Altbestand"). */
const currentBooking = (campaign: Campaign): Booking | null => (campaign.booking?.legacy === true ? null : campaign.booking);

/** An offer, or a booking that is planned or running: submitting again leaves it as it is (§ 4.1 "Abschließen"). */
function openBooking(campaign: Campaign): Booking | null {
  const booking = currentBooking(campaign);
  return booking?.status === "pending_payment" || booking?.status === "active" ? booking : null;
}
const isPaid = (booking: Booking) => booking.status === "active" || booking.is_paid;

/** § 5: exactly one creative per campaign; of several old ones the oldest counts. */
async function oneCreative(client: ComvenioApiClient, context: RequestContext, campaignId: string): Promise<Creative | null> {
  const rows = released(z.array(creativeOut), await ads(client, context, "GET", creativesPath(campaignId)), context);
  const age = (row: Creative) => { const at = Date.parse(row.created_at ?? ""); return Number.isNaN(at) ? Number.POSITIVE_INFINITY : at; };
  return rows.reduce<Creative | null>((oldest, row) => (oldest === null || age(row) < age(oldest) ? row : oldest), null);
}

/** The wished package while it is offered; null when it is not (404 or switched off), an outage stays an error. */
async function offeredPackage(client: ComvenioApiClient, context: RequestContext, packageId: string | null): Promise<Package | null> {
  if (packageId === null) return null;
  try {
    const answer = await ads(client, context, "GET", `/packages/${encodeURIComponent(packageId)}`);
    return asObject(answer).is_active === false ? null : released(packageOut, answer, context);
  } catch (error) {
    if (isConnectorError(error) && error.code === "NOT_FOUND") return null;
    throw error;
  }
}

function requireVerified(account: Account, context: RequestContext): void {
  if (!account.is_verified) throw refusal(context, "PERMISSION_DENIED", ADVERTISING_VERIFICATION_REQUIRED, "Das Werbekonto ist nicht verifiziert.");
}
/** Whoever asks for an offer has said that it is no private person (E3); the firm says it in the advertising portal. */
function requireBusinessConfirmation(account: Account, context: RequestContext): void {
  if (account.business_confirmed_at === null) {
    throw refusal(context, "VALIDATION_FAILED", BUSINESS_CONFIRMATION_REQUIRED, "Dem Werbekonto fehlt die Bestätigung, keine Privatperson zu sein.");
  }
}
function requireState(campaign: Campaign, context: RequestContext, ...allowed: Array<Campaign["status"]>): void {
  if (!allowed.includes(campaign.status)) throw refusal(context, "CONFLICT", stateReason(campaign.status), "Der Zustand der Anzeige lässt den Schritt nicht zu.");
}

const HTTPS = /^https:\/\//iu;
const invalidLink = (context: RequestContext) => refusal(context, "VALIDATION_FAILED", "advertising_invalid_link", "Der Link beginnt nicht mit https://.");

// ── words of the confirmations (mockup v1, contract § 6.6 and E5) ─────────

/** One line of the firm's own text, cut; a value the confirmation may not show in clear is left out. */
function shown(value: string | null | undefined, max: number): string {
  const line = [...(value ?? "").replace(/[\u0000-\u001f\u007f-\u009f„“”"]/gu, " ").replace(/\s+/gu, " ").trim()];
  const cut = line.length > max ? `${line.slice(0, max - 1).join("")}…` : line.join("");
  return containsSensitiveRawValue(cut) ? "(nicht angezeigt)" : cut;
}
function shownLink(value: string | null | undefined, max = 80): string {
  const line = shown(value, max);
  if (line !== "(nicht angezeigt)") return line;
  try {
    return shown(new URL(value ?? "").origin, max);
  } catch {
    return line;
  }
}
const german = (iso: string) => iso.split("-").reverse().join(".");
/** The calendar day of a moment, as the service counts days (§ 1.5). */
const berlinDay = (at: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(at);
const whole = new Intl.NumberFormat("de-DE");
const cents = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Net, always with the note (E3). */
const price = (value: number) => `${cents.format(value / 100)} € zzgl. USt`;
const days = (value: number) => (value === 1 ? "1 Tag" : `${whole.format(value)} Tage`);
const packageWords = (entry: Package, max = 50) =>
  `Paket „${shown(entry.name, Math.min(50, max))}“: ${days(entry.duration_days)}, bis zu ${whole.format(entry.included_impressions)} Einblendungen, ${price(entry.price_cents)}.`;
const bookingWords = (booking: Booking, max = 50) =>
  `Paket „${shown(booking.package_name, Math.min(50, max))}“, ${booking.duration_days === null ? "" : `${days(booking.duration_days)}, `}${price(booking.price_cents)}`;
/** "Fußball": the keys of appendix A write ß as SS. */
const categoryWord = (key: string) => key.charAt(0) + key.slice(1).toLowerCase().replace("ss", "ß");
function targetWords({ categories = [], postal_prefixes = [] }: Campaign["targeting_config"], max: number): string {
  const parts = [
    ...(categories.length === 0 ? [] : [shown(categories.map(categoryWord).join(", "), max)]),
    ...(postal_prefixes.length === 0 ? [] : [`Postleitzahl ${shown(postal_prefixes.join(", "), 30)}`]),
  ];
  return parts.length === 0 ? "alle Vereine" : parts.join("; ");
}
/** A confirmation shows at most 1,000 characters; the longest texts of the firm are cut until it fits. */
function fitting(sentence: (max: number) => string): string {
  let max = 200;
  while (max > 20 && sentence(max).length > 1_000) max -= 5;
  return sentence(max);
}
const adName = (campaign: Campaign, max = 50) => `„${shown(campaign.name, Math.min(50, max))}“`;
const firmName = (account: Account, max = 50) => shown(account.company_name, Math.min(50, max));

const BINDING = "Die Anfrage ist kostenlos und bindet dich nicht. Das Angebot gilt 14 Tage. Bis zu deiner Zahlung brichst du es kostenlos ab, "
  + "erst mit der Zahlung wird es verbindlich. Danach verlängert eine Pause oder eine eigene Änderung die Laufzeit nicht.";
const NOT_ACCEPTED = "Nicht angenommen: Alkohol, Tabak und Vapes, Glücksspiel und Sportwetten, Erotik, Waffen, Parteien und politische Anliegen, "
  + "Heilmittel mit Heilversprechen, Kredite, direkte Kaufaufforderungen an Kinder.";

// ── confirmed actions: preview, and the same preview again on confirm ─────

/** What a creative still needs or has to correct (§ 4.4); beyond https the link is the service's rule. */
function missingContent(creative: Creative | null): string[] {
  if (creative === null) return ["creative"];
  const size = (value: string | null | undefined) => [...(value ?? "").trim()].length;
  return [
    ...(["title", "body"] as const).filter((key) => size(creative[key]) < 1 || size(creative[key]) > TEXT_LIMITS[key]),
    ...(size(creative.cta_text) > TEXT_LIMITS.cta_text ? ["cta_text"] : []),
    ...(HTTPS.test(creative.cta_url?.trim() ?? "") ? [] : ["cta_url"]),
  ].map((key) => `creative.${key}`);
}

/** The booked term of a planned or running ad and who paused it: what a new review leaves as it is (§ 4.2, § 6.6). */
function bookedTerm(campaign: Campaign): { starts_on: string | null; ends_on: string | null; paused_by: Campaign["paused_by"] } {
  const booking = currentBooking(campaign);
  // A pause left over from an ended booking has no effect; the next activation clears it (§ 6.3).
  return booking?.status === "active"
    ? { starts_on: booking.starts_on, ends_on: booking.ends_on, paused_by: campaign.paused_by }
    : { starts_on: null, ends_on: null, paused_by: null };
}
function termWords({ starts_on, ends_on, paused_by }: ReturnType<typeof bookedTerm>): string {
  if (ends_on === null) return "";
  const term = starts_on !== null && starts_on > berlinDay(new Date())
    ? `beginnt am ${german(starts_on)}, endet am ${german(ends_on)}` : `läuft weiter bis ${german(ends_on)}`;
  const pause = paused_by === null ? "" : paused_by === "platform"
    ? " Auch nach der Freigabe bleibt die Anzeige angehalten, bis Comvenio sie fortsetzt." : " Auch nach der Freigabe bleibt die Anzeige pausiert, bis du sie fortsetzt.";
  return ` Die bezahlte Laufzeit ${term} und verlängert sich nicht.${pause}`;
}

/** What becomes of an offer or booking when a changed or rejected ad is submitted again (§ 5, § 6.3, § 6.6). */
function bookingStays(booking: Booking, campaign: Campaign, max: number): string {
  const booked = bookingWords(booking, max);
  if (booking.status === "active") {
    return `Deine bezahlte Buchung bleibt: ${booked}. Bis zur Freigabe ist die Anzeige nicht zu sehen.${termWords(bookedTerm(campaign))}`;
  }
  if (isPaid(booking)) return `Deine bezahlte Buchung bleibt: ${booked}. Nach der Freigabe startet Comvenio die Anzeige.`;
  const until = booking.offer_valid_until === null ? "" : ` bis ${german(booking.offer_valid_until)}`;
  return booking.offer_expired
    ? `Dein Angebot galt${until}: ${booked}. Nach der Freigabe fragst du ein neues an.`
    : `Dein Angebot gilt weiter${until}: ${booked}. Bis zu deiner Zahlung brichst du es kostenlos ab, erst mit der Zahlung wird es verbindlich.`;
}

const prepareSubmit: K7ConfirmationPreparer = async (input, context, client) => {
  const { account, campaign } = await ownCampaign(client, context, input);
  requireState(campaign, context, "draft", "rejected", "completed");
  requireVerified(account, context);
  const booking = openBooking(campaign);
  // Paid: the booking holds what was agreed, only the content is reviewed again. Otherwise it is a request for the package.
  const paid = booking !== null && isPaid(booking);
  if (!paid) requireBusinessConfirmation(account, context);
  const creative = await oneCreative(client, context, campaign.id);
  const wished = paid ? null : await offeredPackage(client, context, campaign.requested_package_id);
  const missing = [...missingContent(creative), ...(paid || wished !== null ? [] : ["requested_package_id"])];
  if (creative === null || missing.length > 0) {
    // A link that is there and not allowed is not "missing"; with more to correct one answer names all of it.
    if (missing.length === 1 && creative?.cta_url?.trim() && missing[0] === "creative.cta_url") throw invalidLink(context);
    throw refusal(context, "VALIDATION_FAILED", incompleteReason(missing), "Der Anzeige fehlen Angaben zum Einreichen.");
  }
  const head = (max: number) => `Reicht die Anzeige ${adName(campaign, max)} von ${firmName(account, max)} zur Prüfung ein`;
  const ad = (max: number) => `Titel: „${shown(creative.title, Math.min(80, max))}“, Text: „${shown(creative.body, max)}“, `
    + `Knopf: „${shown(creative.cta_text?.trim() || "Mehr erfahren", 30)}“, Link: ${shownLink(creative.cta_url, Math.min(80, Math.max(50, max)))}. `
    + `Zielgruppe: ${targetWords(campaign.targeting_config, max)}.`;
  const { categories = [], postal_prefixes = [] } = campaign.targeting_config;
  const content = {
    status: campaign.status, content_version: campaign.content_version, creative_id: creative.id, target: JSON.stringify({ categories, postal_prefixes }),
  };
  if (booking !== null) {
    // Its limit of categories is the booked one (§ 6.2); no answer names it, so the service judges the target group.
    return {
      safe_summary: fitting((max) => `${head(max)}. ${bookingStays(booking, campaign, max)} ${ad(max)} ${NOT_ACCEPTED}`),
      bound: { ...content, ...bookedTerm(campaign), booking_id: booking.id, paid, offer_expired: booking.offer_expired, price_cents: booking.price_cents },
    };
  }
  const offered = wished!; // without a booking a missing package has been refused above
  const most = offered.max_target_categories ?? null;
  if (most !== null && categories.length > most) {
    throw refusal(context, "VALIDATION_FAILED", categoriesReason(most), "Die Zielgruppe hat mehr Kategorien, als das Paket erlaubt.");
  }
  const day = campaign.requested_start_on;
  // The service starts on the later one of the wished day and the day of the activation (§ 6.3).
  const start = day === null ? "so bald wie möglich"
    : day < berlinDay(new Date()) ? `so bald wie möglich, dein Wunschtag ${german(day)} ist vorbei` : `gewünscht ab ${german(day)}`;
  return {
    safe_summary: fitting((max) => `${head(max)} und fragt ein Angebot an. ${packageWords(offered, max)} Beginn: ${start}. ${ad(max)} ${BINDING} ${NOT_ACCEPTED}`),
    bound: {
      ...content, package_id: offered.id, price_cents: offered.price_cents,
      duration_days: offered.duration_days, included_impressions: offered.included_impressions, requested_start_on: campaign.requested_start_on,
    },
  };
};

/** § 5 "Änderung nach dem Einreichen": what the state makes of a changed text, link or image. */
function changeEffect(campaign: Campaign): string {
  const term = termWords(bookedTerm(campaign));
  switch (campaign.status) {
    case "draft": return "Die Anzeige ist noch nicht eingereicht.";
    case "rejected": return `Die Anzeige ist abgelehnt; reiche sie nach der Änderung erneut ein.${term}`;
    case "pending_review": return `Die Anzeige wird gerade geprüft; Comvenio prüft dann die neue Fassung.${term}`;
    case "approved": return "Nach dem Speichern prüft Comvenio die Anzeige neu. Bis zur Freigabe kann sie nicht starten.";
    case "completed": return "Die Anzeige ist beendet und wird mit der Änderung wieder ein Entwurf.";
    default: return `Nach dem Speichern prüft Comvenio die Anzeige neu. Bis zur Freigabe ist sie nicht zu sehen.${term}`;
  }
}

const prepareCreativeUpdate: K7ConfirmationPreparer = async (input, context, client) => {
  const { account, campaign } = await ownCampaign(client, context, input);
  const creative = await oneCreative(client, context, campaign.id);
  if (creative === null) throw refusal(context, "CONFLICT", "advertising_creative_missing", "Die Anzeige hat noch kein Werbemittel.");
  const changes = asObject(asObject(input).changes);
  const said = (key: string) => (typeof changes[key] === "string" ? changes[key] : null);
  if (said("cta_url") !== null && !HTTPS.test(said("cta_url")!)) throw invalidLink(context);
  const parts = [
    ...(said("title") === null ? [] : [`Titel „${shown(said("title"), 80)}“`]),
    ...(said("body") === null ? [] : [`Text „${shown(said("body"), 200)}“`]),
    ...(said("cta_text") === null ? [] : [`Knopf „${shown(said("cta_text"), 30)}“`]),
    ...(said("cta_url") === null ? [] : [`Link ${shownLink(said("cta_url"))}`]),
    ...(changes.hero_image_file_id === undefined ? [] : [changes.hero_image_file_id === null ? "ohne Bild" : "neues Bild"]),
  ];
  // The service stores only what differs; without a difference there is no new version and no review.
  const differs = Object.entries(changes).some(([key, value]) => (value ?? null) !== (creative[key as keyof Creative] ?? null));
  const effect = differs ? changeEffect(campaign) : "Das steht schon so in der Anzeige; es ändert sich nichts, und Comvenio prüft nicht neu.";
  return {
    safe_summary: `Ändert die Anzeige ${adName(campaign)} von ${firmName(account)}. Neu: ${parts.join(", ")}. ${effect}`,
    bound: { status: campaign.status, content_version: campaign.content_version, creative_id: creative.id, ...bookedTerm(campaign) },
  };
};

const preparePause: K7ConfirmationPreparer = async (input, context, client) => {
  const { account, campaign } = await ownCampaign(client, context, input);
  requireState(campaign, context, "active", "scheduled");
  const booking = released(bookingOut.extend({ starts_on: day, ends_on: day }), currentBooking(campaign), context);
  const start = campaign.status === "scheduled"
    ? `Der Beginn am ${german(booking.starts_on)} bleibt; solange sie pausiert ist, erscheint sie auch danach nicht.`
    : "Sie ist dann nicht mehr zu sehen.";
  return {
    safe_summary: `Pausiert die Anzeige ${adName(campaign)} von ${firmName(account)}. ${start} Die bezahlte Laufzeit endet am ${german(booking.ends_on)}, `
      + "auch wenn du pausierst. Eine Erstattung gibt es dafür nicht. Bis dahin kannst du sie jederzeit fortsetzen.",
    bound: { status: campaign.status, booking_id: booking.id, ends_on: booking.ends_on },
  };
};

/** Paid money binds (§ 6.4, § 6.6): such a booking is neither cancelled nor given up by a new request. */
function refusePaid(booking: Booking | null, context: RequestContext): void {
  if (booking !== null && isPaid(booking)) {
    throw refusal(context, "CONFLICT", "advertising_booking_paid", "Die Buchung ist bezahlt.");
  }
}

/** How the firm gets another offer after it has cancelled this one (§ 4.2, § 4.4). */
function nextOffer(campaign: Campaign): string {
  if (campaign.status === "approved") return "Ein neues Angebot kannst du danach jederzeit anfragen.";
  if (campaign.status === "pending_review") return "Ein neues Angebot kannst du anfragen, sobald Comvenio die Anzeige freigegeben hat.";
  return `Ein neues Angebot fragst du an, indem du die Anzeige ${campaign.status === "rejected" ? "erneut " : ""}einreichst.`;
}

const prepareOfferCancel: K7ConfirmationPreparer = async (input, context, client) => {
  const { campaign } = await ownCampaign(client, context, input);
  const booking = openBooking(campaign);
  refusePaid(booking, context);
  if (booking === null) {
    throw refusal(context, "CONFLICT", "advertising_no_open_offer", "Für die Anzeige liegt kein offenes Angebot vor.");
  }
  const until = booking.offer_valid_until === null ? "" : `, gültig bis ${german(booking.offer_valid_until)}`;
  return {
    safe_summary: `Bricht das Angebot für die Anzeige ${adName(campaign)} ab: ${bookingWords(booking)}${until}. `
      + `Es verfällt und kostet dich nichts. Deine Anzeige bleibt gespeichert. ${nextOffer(campaign)}`,
    bound: { status: campaign.status, booking_id: booking.id, price_cents: booking.price_cents },
  };
};

const prepareOfferRequest: K7ConfirmationPreparer = async (input, context, client) => {
  const { account, campaign } = await ownCampaign(client, context, input);
  requireState(campaign, context, "approved");
  requireVerified(account, context);
  requireBusinessConfirmation(account, context);
  const open = openBooking(campaign);
  // Paid after its last day an offer is not over (§ 6.3); the money is never given up here.
  refusePaid(open, context);
  if (open !== null && !open.offer_expired) throw refusal(context, "CONFLICT", "advertising_offer_open", "Für die Anzeige liegt schon ein Angebot vor.");
  const wished = await offeredPackage(client, context, campaign.requested_package_id);
  const wish = wished !== null
    ? packageWords(wished)
    : `${campaign.requested_package_id === null ? "Ein Wunschpaket ist nicht gewählt" : "Dein Wunschpaket wird nicht mehr angeboten"}; wähle ${open === null ? "am besten zuerst" : "danach"} ein Paket für die Kampagne.`;
  // The submission or an earlier request asked already, and no offer has answered it yet (§ 4.2).
  const asked = open === null && campaign.offer_requested_at ? new Date(campaign.offer_requested_at) : null;
  const waiting = asked === null || Number.isNaN(asked.getTime()) ? "" : `Deine Anfrage vom ${german(berlinDay(asked))} liegt schon bei Comvenio; noch einmal anfragen musst du nicht. `;
  return {
    safe_summary: `${waiting}Fragt für die Anzeige ${adName(campaign)} von ${firmName(account)} ein neues Angebot an; sie wird dafür nicht neu geprüft. `
      + `${open === null ? "" : `Das abgelaufene Angebot über ${price(open.price_cents)} endet damit. `}${wish} ${BINDING}`,
    bound: {
      content_version: campaign.content_version, offer_requested_at: campaign.offer_requested_at ?? null, ending_booking_id: open?.id ?? null, package_id: wished?.id ?? null, price_cents: wished?.price_cents ?? null,
      duration_days: wished?.duration_days ?? null, included_impressions: wished?.included_impressions ?? null,
    },
  };
};

const same = (left: JsonObject, right: JsonObject) => {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => left[key] === right[key]);
};

/** Runs the preview again and sends only when it still shows what the person confirmed. */
function confirmed(
  prepare: K7ConfirmationPreparer,
  send: (input: JsonValue, bound: JsonObject, request: (method: ComvenioHttpMethod, path: string, body?: JsonValue) => Promise<JsonValue>) => Promise<JsonValue>,
): K7ActionHandler {
  return async (input, context, client, bound) => {
    if (!bound) {
      throw createConnectorError({
        code: "CONFIRMATION_MISMATCH", message: "Die Vorschau fehlt; erst die Vorschau erzeugen, dann bestätigen.", request_id: context.request_id, retryable: false,
      });
    }
    const now = await prepare(input, context, client);
    if (!same(now.bound, bound)) throw refusal(context, "CONFLICT", "advertising_changed", "Die Anzeige, ihr Angebot oder das Paket wurde seit der Vorschau geändert.");
    return send(input, now.bound, (method, path, body) => ads(client, context, method, path, body === undefined ? {} : { body }));
  };
}

export const ADVERTISING_PREPARERS = Object.freeze({
  "cai.advertising.09.creative_update": prepareCreativeUpdate,
  "cai.advertising.10.campaign_submit": prepareSubmit,
  "cai.advertising.11.campaign_pause": preparePause,
  "cai.advertising.13.offer_cancel": prepareOfferCancel,
  "cai.advertising.14.offer_request": prepareOfferRequest,
}) satisfies Readonly<Record<string, K7ConfirmationPreparer>>;

// ── handlers ─────────────────────────────────────────────────────────────

/** A list of one own account, filtered by the derived state when given. */
const accountList = (path: string): K7ActionHandler => async (input, context, client) => {
  const account = await ownAccount(client, context, field(input, "advertiser_id"));
  const status = asObject(input).status;
  return ads(client, context, "GET", path, { query: { advertiser_id: account.id, ...(typeof status === "string" ? { status } : {}) } });
};
const step = (name: string) => async (input: JsonValue, _bound: JsonObject, request: (method: ComvenioHttpMethod, path: string) => Promise<JsonValue>) =>
  request("POST", `${campaignPath(field(input, "campaign_id"))}/${name}`);

export const ADVERTISING_HANDLERS = {
  "cai.advertising.01.account_list": async (_input, context, client) => z.json().parse(await ownAccounts(client, context)),
  "cai.advertising.02.package_list": async (_input, context, client) => ads(client, context, "GET", "/packages/"),
  "cai.advertising.03.campaign_list": accountList("/campaigns/"),
  "cai.advertising.04.campaign_show": async (input, context, client) => {
    const { campaign } = await ownCampaign(client, context, input);
    return z.json().parse({ campaign, creative: await oneCreative(client, context, campaign.id) });
  },
  "cai.advertising.05.booking_list": accountList("/bookings/"),
  "cai.advertising.06.campaign_create": async (input, context, client) => {
    const { club_id: _club, ...body } = asObject(input);
    await ownAccount(client, context, field(input, "advertiser_id"));
    return ads(client, context, "POST", "/campaigns/", { body });
  },
  "cai.advertising.07.campaign_update": async (input, context, client) => {
    const { campaign } = await ownCampaign(client, context, input);
    const changes = asObject(asObject(input).changes);
    // The service replaces the target group as a whole (§ 4.3): what the change does not name is sent as it stands.
    const body: JsonObject = changes.targeting_config === undefined ? changes
      : { ...changes, targeting_config: { categories: [], postal_prefixes: [], ...campaign.targeting_config, ...asObject(changes.targeting_config) } };
    return ads(client, context, "PATCH", campaignPath(campaign.id), { body });
  },
  "cai.advertising.08.creative_create": async (input, context, client) => {
    const { campaign } = await ownCampaign(client, context, input);
    return ads(client, context, "POST", creativesPath(campaign.id), { body: asObject(asObject(input).creative) });
  },
  "cai.advertising.09.creative_update": confirmed(prepareCreativeUpdate, async (input, bound, request) =>
    request("PATCH", `${creativesPath(field(input, "campaign_id"))}${field(bound, "creative_id")}`, asObject(asObject(input).changes))),
  "cai.advertising.10.campaign_submit": confirmed(prepareSubmit, step("submit")),
  "cai.advertising.11.campaign_pause": confirmed(preparePause, step("pause")),
  "cai.advertising.12.campaign_resume": async (input, context, client) => {
    const { campaign } = await ownCampaign(client, context, input);
    // For a platform administrator the same route lifts the stop of the platform (§ 4.2); that is no act of the firm.
    if (campaign.paused_by === "platform") throw refusal(context, "CONFLICT", "advertising_paused_by_platform", "Comvenio hat die Anzeige angehalten.");
    return ads(client, context, "POST", `${campaignPath(campaign.id)}/resume`);
  },
  "cai.advertising.13.offer_cancel": confirmed(prepareOfferCancel, async (_input, bound, request) =>
    request("POST", `/bookings/${encodeURIComponent(field(bound, "booking_id"))}/cancel`)),
  "cai.advertising.14.offer_request": confirmed(prepareOfferRequest, step("request-offer")),
} satisfies Record<string, K7ActionHandler>;
