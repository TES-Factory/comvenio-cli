import { createHash } from "node:crypto";

import {
  createConnectorError,
  type AsyncJobResult,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";
import { z } from "zod";

import { K7_ACTION_SCHEMAS, PROFILE_HEADER_MAX_BYTES } from "../tools/identity-club-member-team-role/schemas.ts";
import type { JobExecutionContext, JobExecutor } from "./executors.ts";

const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;
const TRANSFER_TIMEOUT_MS = 120_000;

const presignResponseSchema = z.object({
  file_id: z.string().uuid(),
  upload_url: z.string().url().refine((value) => value.startsWith("https://")),
  headers: z.record(z.string(), z.unknown()),
}).passthrough();

const finalizeResponseSchema = z.object({
  ok: z.literal(true),
  size_bytes: z.number().int().nonnegative().nullable().optional(),
}).passthrough();

const headerResultSchema = z.object({
  file_id: z.string().uuid(),
  user_id: z.string().uuid(),
  size_bytes: z.number().int().positive().max(PROFILE_HEADER_MAX_BYTES),
}).strict();

type HeaderUploadInput = {
  club_id: string;
  source_file_id: string;
  filename: string;
  content_type: "image/jpeg" | "image/png" | "image/webp";
  expected_size: number;
};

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

function stringHeaders(value: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] =>
    typeof entry[1] === "string" && !/[\r\n]/u.test(entry[1])));
}

/**
 * cai.profile.03.header_upload (task a9cc471d): moves exactly one clean
 * connector upload (JPEG, PNG or WebP, at most 10 MB) to the header image of
 * the signed-in person in the content-service: presign-upload, PUT, finalize
 * on /avatars/user/{user_id}/header — the route accepts only the own person,
 * so the job acts for context.subject_id and nobody else. The upload file
 * belongs to the connected club (that is where the connector stores it); the
 * image itself is person-level and paid by Comvenio. The connector file is
 * consumed once; a failure after that point ends the job without a retry.
 * Each side effect starts with a fresh job actor.
 */
export const PROFILE_HEADER_UPLOAD_EXECUTOR: JobExecutor = Object.freeze({
  action_id: "cai.profile.03.header_upload",
  operation: "execute",
  required_scopes: Object.freeze(["club.write", "files.import", "files.write"] as const),
  fair_use_bucket: "import_export" as const,
  cancellable: false,
  async execute(job: JobExecutionContext): Promise<JsonValue> {
    const context = job.envelope.context;
    const input = K7_ACTION_SCHEMAS["cai.profile.03.header_upload"].input.parse(job.envelope.input) as HeaderUploadInput;
    if (!context.club_id || input.club_id !== context.club_id || job.record.handle.club_id !== context.club_id) {
      throw failure(context, "TENANT_MISMATCH", "Die Datei gehört nicht zum ausgewählten Verein.");
    }
    const userId = context.subject_id;
    if (!userId || job.record.handle.subject_id !== userId) {
      throw failure(context, "TENANT_MISMATCH", "Das Titelbild gehört nicht zur angemeldeten Person.");
    }

    const source = await job.file_metadata.getFile(input.source_file_id);
    if (!source || !source.upload_id) {
      throw failure(context, "CONFLICT", "Die Quelldatei ist nicht als saubere, unverbrauchte Datei verfügbar.");
    }
    if (source.club_id !== context.club_id) {
      throw failure(context, "TENANT_MISMATCH", "Die Datei gehört nicht zum ausgewählten Verein.");
    }
    if (source.mime_type !== input.content_type || source.size_bytes !== input.expected_size || source.size_bytes > PROFILE_HEADER_MAX_BYTES) {
      throw failure(context, "VALIDATION_FAILED", "Typ oder Größe des Titelbilds passen nicht zur Anfrage.");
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
        throw failure(context, "UPSTREAM_UNAVAILABLE", "Das Titelbild konnte nicht gelesen werden.");
      }
      return new Uint8Array(await response.arrayBuffer());
    });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (bytes.byteLength !== consumed.size_bytes || sha256 !== consumed.sha256) {
      throw failure(context, "CONFLICT", "Das Titelbild entspricht nicht der geprüften Fassung.");
    }
    await job.reportProgress(40);

    const userPath = `/avatars/user/${encodeURIComponent(userId)}/header`;
    const presigned = presignResponseSchema.safeParse(await (await job.freshActor()).request<JsonValue>({
      method: "POST",
      service: "content",
      path: `${userPath}/presign-upload`,
      context,
      body: { filename: input.filename, content_type: input.content_type },
    }));
    if (!presigned.success) {
      throw failure(context, "UPSTREAM_UNAVAILABLE", "Der Fachservice hat keinen gültigen Upload vorbereitet.");
    }
    // The PUT itself is not bound to the grant: check it once more right before the transfer.
    await job.freshActor();
    await timed(job.signal, async (signal) => {
      const response = await job.fetch(presigned.data.upload_url, {
        method: "PUT",
        headers: { ...stringHeaders(presigned.data.headers), "Content-Type": input.content_type },
        body: bytes,
        // The bytes go to the signed address only; a 3xx is no success (Gegenlesen 17f8052e, 1).
        redirect: "manual",
        signal,
      });
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok) {
        throw failure(context, "UPSTREAM_UNAVAILABLE", "Das Titelbild konnte nicht an den Fachservice übertragen werden.");
      }
    });
    await job.reportProgress(80);

    const finalized = finalizeResponseSchema.safeParse(await (await job.freshActor()).request<JsonValue>({
      method: "POST",
      service: "content",
      path: `/avatars/header/${encodeURIComponent(presigned.data.file_id)}/finalize`,
      context,
    }));
    if (!finalized.success) {
      throw failure(context, "UPSTREAM_UNAVAILABLE", "Der Fachservice hat das Titelbild nicht bestätigt.");
    }
    await job.reportProgress(100);
    return headerResultSchema.parse({
      file_id: presigned.data.file_id,
      user_id: userId,
      size_bytes: finalized.data.size_bytes || bytes.byteLength,
    });
  },
  // The job owner learns the stored file; storage keys and URLs stay internal.
  projectResult(output: JsonValue): AsyncJobResult {
    const stored = headerResultSchema.parse(output);
    return { kind: "profile_header", file_id: stored.file_id, size_bytes: stored.size_bytes };
  },
});
