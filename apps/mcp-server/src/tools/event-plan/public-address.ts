/**
 * The short address and the preview of an event (contract event-kurzadresse v1, accepted 2026-12-19, § 4, § 4.9,
 * DEV only): cai.event.51.public_address with show, check, set, delete, release_former_path and
 * release_former_subpage over /events/{event_id}/public-address.
 *
 * set is confirmed: the call shows what a messenger will show (§ 4.3 Nr. 4: the home page, every subpage, the image
 * and the replacement card, the address, the notice), the confirmation sends the whole address with
 * `preview_confirmed: true`. Nothing is sent before the person confirmed. The preview asks the service's check
 * first, so a refused name or a taken path is said before the confirmation, not after it.
 *
 * The service's codes (§ 4.10) become the reviewed reasons public_address_<code>.
 */
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";

import type { K8OperationDefinition } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };

export const PUBLIC_ADDRESS = "cai.event.51.public_address" as const;

/** § 2.2: the technical keys of the subpages and the names they have by default (§ 2.2, O8). */
export const SUBPAGE_DEFAULTS = { map: "lageplan", program: "programm", area: "bereich", moments: "momente", dj: "dj" } as const;
export const SUBPAGE_KEYS = ["map", "program", "area", "moments", "dj"] as const;
/** § 5.4 Nr. 2: the fixed prefix of the title of a subpage; an area adds its own name. */
const TITLE_PREFIX: Readonly<Record<string, string>> = { map: "Lageplan · ", program: "Programm · ", moments: "Momente · ", dj: "DJ · " };

/** § 4.3 Nr. 4: the sentence beside the preview, word for word. */
export const PUBLIC_ADDRESS_NOTICE =
  "Adresse, Titel, Text, Ort und Bild dieser Vorschau sind öffentlich: Jeder, der den Link bekommt, sieht sie, auch ohne Comvenio. "
  + "Bitte keine Namen, Telefonnummern oder Anschriften von Personen (auch nicht im Ort oder in der Adresse) und keine Bilder von Personen ohne deren Einwilligung verwenden. "
  + "Für Inhalt und Bildrechte ist der Verein verantwortlich.";

const asObject = (value: JsonValue | undefined): JsonObject =>
  value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};

const text = (input: JsonObject, key: string): string => {
  const value = input[key];
  if (typeof value !== "string") throw new Error(`Die validierte Eingabe enthält kein ${key}.`);
  return value;
};

export const publicAddressPath = (eventId: string) => `/events/${encodeURIComponent(eventId)}/public-address`;

const variantOut = z.object({ title: z.string().max(200), description: z.string().max(400) }).strip();
const subpageNamesOut = z.object({
  map: z.string().max(63), program: z.string().max(63), area: z.string().max(63), moments: z.string().max(63), dj: z.string().max(63),
}).partial().strip();

/** The answer of § 2.1, never completed: what the service names stays; unknown fields are dropped. */
export const publicAddressAnswer = z.object({
  event_id: z.string().uuid(),
  club_id: z.string().uuid(),
  path: z.string().max(63).nullable(),
  preview_title: z.string().max(90).nullable(),
  preview_description: z.string().max(200).nullable(),
  preview_image_file_id: z.string().uuid().nullable(),
  preview_confirmed_at: z.string().max(64).nullable(),
  // § 2.1: { "<page>": { title, description } } for home, the subpage keys and area:<id>, plus image_sha256 and fallback_card.
  confirmed_variants: z.object({
    home: variantOut.optional(), map: variantOut.optional(), program: variantOut.optional(), moments: variantOut.optional(), dj: variantOut.optional(),
    image_sha256: z.string().max(64).nullable().optional(), fallback_card: z.boolean().optional(),
  }).catchall(z.union([variantOut, z.string().max(64), z.boolean()]).nullable()),
  variants_pending: z.array(z.string().max(80)).max(200),
  subpage_names: subpageNamesOut,
  former_names: z.array(z.object({
    name: z.string().max(63), kind: z.enum(["path", "subpage"]), key: z.string().max(20).nullable(), since: z.string().max(64),
  }).strip()).max(200),
  suggestion: z.object({ title: z.string().max(200), description: z.string().max(400) }).strip(),
  resolves_publicly: z.boolean(),
  public_url: z.string().max(400).nullable(),
  updated_at: z.string().max(64).nullable(),
}).strip();

/** § 4.6: ok, the normalized form and the problems; the CLI shows them unchanged. */
export const publicAddressCheckAnswer = z.object({
  ok: z.boolean(),
  normalized: z.object({ path: z.string().max(200).nullable().optional(), subpage_names: subpageNamesOut.optional() }).strip(),
  // reason: the word of § 3.2 (a fixed set), never free text.
  problems: z.array(z.object({ field: z.string().max(80), code: z.string().max(80), reason: z.enum(["empty", "length", "chars", "hyphen", "uuid_form"]).nullable().optional() }).strip()).max(50),
}).strip();

/** A saved address names the sent path (normalized) and carries the confirmation time; anything else is not "saved". */
export function showsSavedAddress(value: unknown): boolean {
  const parsed = publicAddressAnswer.safeParse(value);
  return parsed.success && parsed.data.path !== null && parsed.data.preview_confirmed_at !== null;
}

// ── the service's codes (§ 4.10) ─────────────────────────────────────────

const SERVICE_CODES: ReadonlySet<string> = new Set([
  "public_address_disabled", "take_over_forbidden", "path_taken", "path_former_reserved", "subpage_name_duplicate", "former_name_recent",
  "name_invalid", "name_reserved", "preview_text_invalid", "preview_not_confirmed", "preview_image_invalid", "public_address_root_only",
  "public_address_limit", "body_invalid",
]);

/** The reviewed reason of a refusal of these routes; undefined keeps the refusal. */
export function publicAddressReason(detail: string): string | undefined {
  const word = detail.split(/[\s(:]/u)[0]!;
  if (!SERVICE_CODES.has(word)) return undefined;
  return word.startsWith("public_address_") ? word : `public_address_${word}`;
}

function renamed(error: unknown, context: RequestContext): unknown {
  if (!isConnectorError(error) || error.detail === undefined) return error;
  const reason = publicAddressReason(error.detail);
  if (reason === undefined) return error;
  return createConnectorError({
    code: error.code, message: error.message, request_id: context.request_id, retryable: error.retryable, detail: reason,
    // The service refuses every 4xx of these routes before it writes (§ 4.2).
    ...(error.code === "CONFLICT" || error.code === "VALIDATION_FAILED" || error.nothing_written === true ? { nothing_written: true as const } : {}),
  });
}

// ── bodies ───────────────────────────────────────────────────────────────

/** § 4.3, § 4.6: the body of check and set; `preview_confirmed` only with set after the confirmation. */
export function publicAddressBody(input: JsonObject, confirmed: boolean): JsonObject {
  return {
    path: text(input, "path"),
    preview_title: text(input, "preview_title"),
    preview_description: text(input, "preview_description"),
    ...(input.preview_image_file_id !== undefined ? { preview_image_file_id: input.preview_image_file_id } : {}),
    ...(input.subpage_names !== undefined ? { subpage_names: input.subpage_names } : {}),
    ...(input.take_over === true ? { take_over: true } : {}),
    ...(confirmed ? { preview_confirmed: true } : {}),
  };
}

/** The refusals of the routes become their reasons; used by the declared route specs. */
export const publicAddressRefusal = (detail: string, _code: string): string | undefined => publicAddressReason(detail);

/** The check query of a release: § 3.5 Nr. 5 `confirm_break=true`. */
export const confirmBreakQuery = (input: JsonObject): Record<string, string> | undefined =>
  input.confirm_break === true ? { confirm_break: "true" } : undefined;

// ── the event must belong to the selected club ───────────────────────────

/**
 * The service checks only the person's rights, which may cover another club. The event is read first and must belong
 * to the selected club; a refusal of the club guard (event-write-club-guard v1) is left to the service.
 */
async function eventOfClub(eventId: string, input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<void> {
  let guarded = false;
  let event: JsonObject;
  try {
    event = asObject(await client.request<JsonValue>({ method: "GET", service: "event", path: `/events/${encodeURIComponent(eventId)}`, context, on_club_guard: (value) => { guarded = value; } }));
  } catch (error) {
    if (guarded && isConnectorError(error) && (error.code === "PERMISSION_DENIED" || error.code === "NOT_FOUND")) return;
    throw error;
  }
  if (typeof event.club_id !== "string" || typeof input.club_id !== "string" || event.club_id.toLowerCase() !== input.club_id.toLowerCase()) {
    throw createConnectorError({ code: "VALIDATION_FAILED", message: "Das Event gehört nicht zum gewählten Verein.", request_id: context.request_id, retryable: false, detail: "event_not_in_club" });
  }
}

// ── set: the preview (§ 4.3 Nr. 4) and the confirmed write ───────────────

/** What the service's check says about the sent values; a problem is refused before the confirmation. */
async function checkedAddress(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<{ path: string; names: JsonObject }> {
  let answer: JsonObject;
  try {
    answer = asObject(await client.request<JsonValue>({ method: "POST", service: "event", path: `${publicAddressPath(text(input, "event_id"))}/check`, body: publicAddressBody(input, false), context }));
  } catch (error) {
    throw renamed(error, context);
  }
  const problems = Array.isArray(answer.problems) ? answer.problems.map(asObject) : [];
  const normalized = asObject(answer.normalized);
  if (answer.ok !== true || problems.length > 0 || typeof normalized.path !== "string") {
    const first = problems[0] ?? {};
    const reason = typeof first.code === "string" ? publicAddressReason(first.code) : undefined;
    throw createConnectorError({
      code: "VALIDATION_FAILED", message: "Diese Adresse lässt sich so nicht speichern.", request_id: context.request_id, retryable: false,
      detail: reason ?? "public_address_name_invalid", nothing_written: true,
    });
  }
  return { path: normalized.path, names: asObject(normalized.subpage_names) };
}

/**
 * The preview of set: every public output as a messenger shows it (home, each subpage with its fixed prefix), the
 * image (or the replacement card), the address and the notice. Areas show their own name at the time of the service's
 * output (§ 5.4 Nr. 2); they are named in the sentence, not computed here. A confirmation reads nothing again.
 */
export async function publicAddressPreview(
  operation: K8OperationDefinition,
  input: JsonObject,
  context: RequestContext,
  client: ComvenioApiClient,
): Promise<{ subject: string; summary: string; effects: JsonValue[]; safe_summary?: string }> {
  const subject = "Kurzadresse und Vorschau eines Events";
  if (input.confirmation !== undefined) return { subject, summary: "Adresse und Vorschau speichern.", effects: [] };
  const eventId = text(input, "event_id");
  await eventOfClub(eventId, input, client, context);
  const { path, names } = await checkedAddress(input, client, context);
  const title = text(input, "preview_title");
  const description = text(input, "preview_description");
  const named = (key: string): string => (typeof names[key] === "string" ? (names[key] as string) : SUBPAGE_DEFAULTS[key as keyof typeof SUBPAGE_DEFAULTS]);
  const pages: JsonValue[] = [{ page: "home", address: `/${path}`, title, description }];
  for (const key of ["map", "program", "moments", "dj"] as const) {
    pages.push({ page: key, address: `/${path}/${named(key)}`, title: `${TITLE_PREFIX[key]}${title}`.slice(0, 200), description });
  }
  const image = typeof input.preview_image_file_id === "string" ? `Bild ${input.preview_image_file_id} aus der Vereinsablage (1200 × 630, mittig zugeschnitten)` : "Keine Bilddatei: die erzeugte Karte aus Titel, Text und Logo";
  return {
    subject,
    summary: `Adresse /${path} und Vorschau speichern. Erst die Bestätigung speichert. Danach ist sie öffentlich, sobald das Event öffentlich auflösbar ist.`,
    effects: [
      { type: "risk", risk_class: operation.risk_class },
      { type: "external_effect", external_effect: operation.external_effect },
      { type: "backend_recheck", enabled: true },
      {
        type: "public_address", address_path: `/${path}`, pages, preview_image: image,
        // The replacement card shows when the image becomes invalid or the storage does not answer (§ 4.3 Nr. 4).
        fallback_card: true, notice: PUBLIC_ADDRESS_NOTICE,
        ...(input.take_over === true ? { take_over: true } : {}),
      },
    ],
    safe_summary: `Adresse /${path} setzen; Titel, Text und Bild sind öffentlich. ${PUBLIC_ADDRESS_NOTICE}`.slice(0, 1000),
  };
}

/** The confirmed write: the whole address with `preview_confirmed: true`; the answer must show it saved. */
export async function publicAddressSet(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  await eventOfClub(text(input, "event_id"), input, client, context);
  try {
    return await client.request<JsonValue>({ method: "PUT", service: "event", path: publicAddressPath(text(input, "event_id")), body: publicAddressBody(input, true), context });
  } catch (error) {
    throw renamed(error, context);
  }
}
