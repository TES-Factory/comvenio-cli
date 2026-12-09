import { createHash } from "node:crypto";

import {
  createConnectorError,
  type AsyncJobResult,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";
import { z } from "zod";

import { CLUB_FONT_MAX_BYTES, K7_ACTION_SCHEMAS } from "../tools/identity-club-member-team-role/schemas.ts";
import type { JobExecutionContext, JobExecutor } from "./executors.ts";

const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;
const TRANSFER_TIMEOUT_MS = 120_000;
const MAX_CLUB_FONTS = 2;

const uploadResponseSchema = z.object({
  font_id: z.string().uuid(),
  family: z.string().min(1).max(64),
  format: z.enum(["woff2", "ttf"]),
  size_bytes: z.number().int().positive().max(CLUB_FONT_MAX_BYTES),
}).passthrough();

const registerEntrySchema = z.object({
  id: z.string().uuid(),
  family: z.string(),
  format: z.enum(["woff2", "ttf"]),
  lizenz: z.string(),
}).passthrough();

// E10: a family may hold its files with their cuts; the family's id is the font id of the roles.
const registerResultSchema = z.object({
  fonts: z.array(z.object({ id: z.string().uuid(), dateien: z.array(z.object({ id: z.string() }).passthrough()).optional() }).passthrough()),
  replaced_font_ids: z.array(z.string()),
  moved_roles: z.array(z.string()),
}).passthrough();

const fontResultSchema = z.object({
  font_id: z.string().uuid(),
  club_id: z.string().uuid(),
  family: z.string().min(1).max(64),
  format: z.enum(["woff2", "ttf"]),
  size_bytes: z.number().int().positive().max(CLUB_FONT_MAX_BYTES),
  // v4 § 5, E10: with a cut, the uploaded file and its cut; font_id is then the family's id.
  file_id: z.string().uuid().optional(),
  weight: z.number().int().min(100).max(900).optional(),
  style: z.enum(["normal", "italic"]).optional(),
}).strict();

type FontUploadInput = {
  club_id: string;
  source_file_id: string;
  filename: string;
  content_type: "font/ttf" | "font/woff2";
  expected_size: number;
  family: string;
  lizenz: string;
  weight?: number;
  style?: "normal" | "italic";
};

type RegisterEntry = { id: string; family: string; format: "woff2" | "ttf"; lizenz: string };

function failure(context: RequestContext, code: "VALIDATION_FAILED" | "TENANT_MISMATCH" | "CONFLICT" | "UPSTREAM_UNAVAILABLE", message: string): Error {
  return createConnectorError({ code, message, request_id: context.request_id, retryable: false });
}

async function timed<T>(signal: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSFER_TIMEOUT_MS);
  const forward = () => controller.abort();
  signal?.addEventListener("abort", forward, { once: true });
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forward);
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** The stored register of the club's design. */
function currentFonts(settings: JsonValue): RegisterEntry[] {
  const design = record(record(settings)?.design_settings);
  return Array.isArray(design?.fonts)
    ? design.fonts.flatMap((entry) => {
      const parsed = registerEntrySchema.safeParse(entry);
      return parsed.success ? [{ id: parsed.data.id, family: parsed.data.family, format: parsed.data.format, lizenz: parsed.data.lizenz }] : [];
    })
    : [];
}

/**
 * cai.club.15.font_upload: moves exactly one clean connector upload (TTF or
 * WOFF2, at most 2 MB) to the content-service font route and registers it with
 * POST /clubs/{club_id}/settings/fonts — one locked write in the club-service
 * that replaces the same family, moves the tokens.type roles that used it and
 * refuses a third family (homepage-generator 18 §11, review K18 R3-2). A third
 * family is also refused before anything is consumed. The connector file is
 * consumed once; a failure after that point ends the job without a retry.
 * Each side effect starts with a fresh job actor, so a revoked grant stops the
 * job before the next effect.
 */
export const CLUB_FONT_UPLOAD_EXECUTOR: JobExecutor = Object.freeze({
  action_id: "cai.club.15.font_upload",
  operation: "execute",
  required_scopes: Object.freeze(["club.read", "admin.write", "files.import", "files.write"] as const),
  fair_use_bucket: "import_export" as const,
  cancellable: false,
  async execute(job: JobExecutionContext): Promise<JsonValue> {
    const context = job.envelope.context;
    const input = K7_ACTION_SCHEMAS["cai.club.15.font_upload"].input.parse(job.envelope.input) as FontUploadInput;
    if (!context.club_id || input.club_id !== context.club_id || job.record.handle.club_id !== context.club_id) {
      throw failure(context, "TENANT_MISMATCH", "Die Schrift gehört nicht zum ausgewählten Verein.");
    }
    const settingsPath = `/clubs/${encodeURIComponent(input.club_id)}/settings`;

    // Capacity first: a third family is refused before the file is consumed or uploaded.
    const before = currentFonts(await (await job.freshActor()).request<JsonValue>({
      method: "GET", service: "club", path: settingsPath, context,
    }));
    if (!before.some((font) => font.family === input.family) && before.length >= MAX_CLUB_FONTS) {
      throw failure(context, "CONFLICT", `Der Verein hat schon ${MAX_CLUB_FONTS} Schriften; zuerst eine entfernen oder dieselbe Familie ersetzen.`);
    }

    const source = await job.file_metadata.getFile(input.source_file_id);
    if (!source || !source.upload_id) {
      throw failure(context, "CONFLICT", "Die Quelldatei ist nicht als saubere, unverbrauchte Datei verfügbar.");
    }
    if (source.club_id !== context.club_id) {
      throw failure(context, "TENANT_MISMATCH", "Die Datei gehört nicht zum ausgewählten Verein.");
    }
    if (source.mime_type !== input.content_type || source.size_bytes !== input.expected_size || source.size_bytes > CLUB_FONT_MAX_BYTES) {
      throw failure(context, "VALIDATION_FAILED", "Typ oder Größe der Schriftdatei passen nicht zur Anfrage.");
    }
    if (job.signal?.aborted) throw failure(context, "CONFLICT", "Der Job wurde abgebrochen.");

    await job.freshActor();
    const consumed = await job.files.consumeCleanUpload({
      context,
      club_id: input.club_id,
      upload_id: source.upload_id,
      file_id: input.source_file_id,
    });
    await job.reportProgress(20);

    const download = await job.objects.createPresignedDownload({
      object_key: consumed.object_key,
      expires_in_seconds: DOWNLOAD_URL_TTL_SECONDS,
    });
    const bytes = await timed(job.signal, async (signal) => {
      const response = await job.fetch(download.url, { method: "GET", signal });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw failure(context, "UPSTREAM_UNAVAILABLE", "Die Schriftdatei konnte nicht gelesen werden.");
      }
      return new Uint8Array(await response.arrayBuffer());
    });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (bytes.byteLength !== consumed.size_bytes || sha256 !== consumed.sha256) {
      throw failure(context, "CONFLICT", "Die Schriftdatei entspricht nicht der geprüften Fassung.");
    }
    await job.reportProgress(40);

    const form = new FormData();
    form.append("file", new Blob([bytes], { type: input.content_type }), input.filename);
    form.append("family", input.family);
    form.append("lizenz", input.lizenz);
    const uploaded = uploadResponseSchema.safeParse(await (await job.freshActor()).request<JsonValue>({
      method: "POST",
      service: "content",
      path: `/fonts/club/${encodeURIComponent(input.club_id)}/upload`,
      context,
      form,
      // The font goes to this route only; a 307/308 would send it on (Gegenlesen f25f6a29, 2).
      redirect: "manual",
    }));
    if (!uploaded.success) {
      throw failure(context, "UPSTREAM_UNAVAILABLE", "Der Fachservice hat die Schrift nicht bestätigt.");
    }
    await job.reportProgress(70);

    // Register in one locked write in the club-service: same family replaces,
    // roles that used it move along, a third family is refused (review K18 R3-2).
    // With a cut (event-seite-geruest v4 § 5, E10) the file joins its family instead: the same
    // cut replaces, the family keeps its font id and no role moves.
    const cut = input.weight !== undefined && input.style !== undefined ? { weight: input.weight, style: input.style } : null;
    const registered = registerResultSchema.safeParse(await (await job.freshActor()).request<JsonValue>({
      method: "POST",
      service: "club",
      path: `${settingsPath}/fonts`,
      context,
      body: { id: uploaded.data.font_id, family: input.family, format: uploaded.data.format, lizenz: input.lizenz, ...(cut ?? {}) },
    }));
    // The family that holds the file: the file itself, or (with a cut) the family listing it.
    const family = registered.success
      ? registered.data.fonts.find((font) => font.id === uploaded.data.font_id || (cut !== null && (font.dateien ?? []).some((file) => file.id === uploaded.data.font_id)))
      : undefined;
    if (!family) {
      throw failure(context, "UPSTREAM_UNAVAILABLE", `Schrift ${uploaded.data.font_id} ist hochgeladen, aber der Verein hat die Eintragung nicht bestätigt.`);
    }
    await job.reportProgress(100);
    return fontResultSchema.parse({
      font_id: cut ? family.id : uploaded.data.font_id,
      club_id: input.club_id,
      family: input.family,
      format: uploaded.data.format,
      size_bytes: uploaded.data.size_bytes,
      ...(cut ? { file_id: uploaded.data.font_id, ...cut } : {}),
    });
  },
  // The job owner learns the font id to use in tokens.type; club and storage stay internal.
  projectResult(output: JsonValue): AsyncJobResult {
    const font = fontResultSchema.parse(output);
    return {
      kind: "club_font",
      font_id: font.font_id,
      family: font.family,
      format: font.format,
      size_bytes: font.size_bytes,
      ...(font.file_id && font.weight !== undefined && font.style ? { file_id: font.file_id, weight: font.weight, style: font.style } : {}),
    };
  },
});
