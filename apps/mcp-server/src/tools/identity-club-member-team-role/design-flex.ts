import { z } from "zod";

import type { JsonValue } from "@comvenio/connector-contracts";

/**
 * Flex vocabulary and scaffold switch of design_settings.custom_template_config
 * (contract homepage-geruest-modus v1 §1, §6). The values mirror the design
 * schema (src/schema/design.json, config). Write schema, read schema and the
 * output filter all use these definitions, so a key the action accepts is
 * also returned by cai.club.05.design and cai.club.03.settings.
 */

/**
 * Media address for the Flex hero: empty, a same-site path ("/bilder/titel.webp";
 * the web uses the value as src as it is) or an http(s) address without
 * user name or password.
 */
export function isSafeMediaUrl(value: string): boolean {
  if (value === "") return true;
  // No whitespace, control characters or backslashes anywhere.
  if (/[\s\u0000-\u001f\u007f\\]/u.test(value)) return false;
  if (value.startsWith("/")) return !value.startsWith("//");
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  // user:pass@host: credentials never belong into a design.
  if (url.username !== "" || url.password !== "") return false;
  // The URL parser drops an empty user part ("https://@host"); the raw text must not carry one either.
  const authority = value.slice(value.indexOf("//") + 2).split(/[/?#]/u)[0] ?? "";
  return !authority.includes("@");
}
const mediaUrl = z.string().max(2_048)
  .refine(isSafeMediaUrl, "leer, Pfad ab / oder http(s)-Adresse ohne Benutzername und Kennwort");
const focus = z.object({
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
}).strict();

export const FLEX_HERO_FIELDS = {
  variant: z.enum(["gradient", "image", "split", "minimal", "video"]).optional(),
  minHeight: z.number().min(360).max(900).optional(),
  align: z.enum(["left", "center"]).optional(),
  overlay: z.number().min(0).max(1).optional(),
  pattern: z.enum(["none", "dots", "grid", "diagonal"]).optional(),
  showStats: z.boolean().optional(),
  accentWord: z.number().int().min(-1).optional(),
  videoUrl: mediaUrl.optional(),
  posterUrl: mediaUrl.optional(),
} as const;
export const FLEX_SECTIONS_FIELDS = {
  rhythm: z.enum(["tight", "normal", "airy"]).optional(),
  container: z.enum(["narrow", "normal", "wide"]).optional(),
  // No length limit in the design schema; an empty list means the default sequence.
  styleCycle: z.array(z.enum(["light", "subtle", "dark", "gradient"])).optional(),
  dividers: z.enum(["none", "line", "angle", "wave"]).optional(),
} as const;
export const FLEX_DECOR_FIELDS = {
  foundedBadge: z.boolean().optional(),
  gradientAccents: z.boolean().optional(),
} as const;
export const FLEX_TYPE_FIELDS = {
  scale: z.enum(["compact", "normal", "bold"]).optional(),
  headingTransform: z.enum(["none", "uppercase"]).optional(),
  headingWeight: z.union([z.literal(600), z.literal(700), z.literal(800), z.literal(900)]).optional(),
} as const;
export const FLEX_MEDIA_FIELDS = {
  focus: focus.optional(),
  mobileFocus: focus.optional(),
} as const;

/** public_header fields (templates share them; contract 12-public-header). */
export const PUBLIC_HEADER_FIELDS = {
  layout: z.enum(["navigation", "brand-left"]).optional(),
  surface: z.enum(["light", "dark", "brand"]).optional(),
  density: z.enum(["compact", "comfortable"]).optional(),
  sticky: z.boolean().optional(),
} as const;
export const publicHeader = z.object(PUBLIC_HEADER_FIELDS).strict();

/**
 * Older keys as the read contract knows them: club-service keeps font_pair
 * and spacing as free strings, so the read accepts any trimmed name.
 */
const freeName = z.string().trim().max(80);
export const LEGACY_READ_FIELDS = {
  font_pair: freeName.optional(),
  spacing: freeName.optional(),
} as const;

const NESTED = {
  hero: FLEX_HERO_FIELDS,
  sections: FLEX_SECTIONS_FIELDS,
  decor: FLEX_DECOR_FIELDS,
  type: FLEX_TYPE_FIELDS,
  media: FLEX_MEDIA_FIELDS,
} as const;

const FLAT = {
  // Scaffold tab switch (§1): only true or false are written.
  scaffold: z.boolean().optional(),
  // The public site hides header and navigation for a landing page; landing wins over scaffold (§3).
  landing: z.boolean().optional(),
  look_recipe_id: z.enum([
    "sport-editorial", "community-documentary", "heritage-modern", "culture-editorial", "festival-live",
  ]).optional(),
  density: z.enum(["compact", "normal", "spacious"]).optional(),
  cornerStyle: z.enum(["sharp", "rounded", "pill"]).optional(),
  accentUsage: z.enum(["subtle", "balanced", "vivid"]).optional(),
  bodySurface: z.enum(["light", "dark"]).optional(),
} as const;

/** Shape fragment for custom_template_config (write and read). */
export const FLEX_TEMPLATE_CONFIG_FIELDS = {
  ...FLAT,
  hero: z.object(FLEX_HERO_FIELDS).strict().optional(),
  sections: z.object(FLEX_SECTIONS_FIELDS).strict().optional(),
  decor: z.object(FLEX_DECOR_FIELDS).strict().optional(),
  type: z.object(FLEX_TYPE_FIELDS).strict().optional(),
  media: z.object(FLEX_MEDIA_FIELDS).strict().optional(),
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function pickFields(
  stored: Record<string, unknown>,
  fields: Record<string, z.ZodType>,
  result: Record<string, JsonValue>,
): void {
  for (const [key, schema] of Object.entries(fields)) {
    if (stored[key] === undefined) continue;
    const parsed = schema.safeParse(stored[key]);
    if (parsed.success && parsed.data !== undefined) result[key] = parsed.data as JsonValue;
  }
}

/**
 * The keys of a stored custom_template_config whose values match the read
 * contract, checked one by one. A stored value outside it (font_pair null, a
 * legacy string for scaffold, an unknown hero variant) is left out instead of
 * failing the whole answer; for scaffold this is the read rule of §1: only
 * boolean true switches it on. A stored object keeps its place even when
 * empty or when all its values were left out (hero: {} stays {}).
 */
export function pickTemplateConfig(stored: Record<string, unknown>): Record<string, JsonValue> {
  const result: Record<string, JsonValue> = {};
  pickFields(stored, LEGACY_READ_FIELDS, result);
  if (stored.public_header === null) {
    result.public_header = null;
  } else if (isRecord(stored.public_header)) {
    const header: Record<string, JsonValue> = {};
    pickFields(stored.public_header, PUBLIC_HEADER_FIELDS, header);
    result.public_header = header;
  }
  pickFields(stored, FLAT, result);
  for (const [key, fields] of Object.entries(NESTED)) {
    const nested = stored[key];
    if (!isRecord(nested)) continue;
    const picked: Record<string, JsonValue> = {};
    pickFields(nested, fields as Record<string, z.ZodType>, picked);
    result[key] = picked;
  }
  return result;
}

/**
 * Style catalog entry (design_settings.styles). The club-service validates the
 * same fields; a preview with a design snapshot needs all four, so the read
 * returns them and nothing else of an entry.
 */
export const styleEntry = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/u),
  // Counted in Unicode code points like the club-service (an emoji is one character).
  label: z.string().refine((value) => {
    const length = [...value].length;
    return length >= 1 && length <= 60;
  }, "label: 1–60 Zeichen"),
  class: z.string().trim().min(1).max(400),
  fuer: z.array(z.enum(["heading", "text", "link"])).min(1),
}).strict();
export const MAX_STYLES = 64;

export function pickStyles(stored: unknown): JsonValue[] | undefined {
  if (!Array.isArray(stored)) return undefined;
  const result: JsonValue[] = [];
  for (const entry of stored) {
    if (!isRecord(entry)) continue;
    const parsed = styleEntry.safeParse({ id: entry.id, label: entry.label, class: entry.class, fuer: entry.fuer });
    if (parsed.success) result.push(parsed.data as JsonValue);
    if (result.length === MAX_STYLES) break;
  }
  return result;
}

/** custom_css limit of the club-service: 32 KiB in UTF-8 bytes. */
export const MAX_CUSTOM_CSS_BYTES = 32 * 1024;
export function customCssWithinLimit(value: string): boolean {
  return new TextEncoder().encode(value).length <= MAX_CUSTOM_CSS_BYTES;
}
