import { createHash } from "node:crypto";

import {
  createConnectorError,
  type AsyncJobResult,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";
import { z } from "zod";

import { FEED_IMAGE_MAX_BYTES, FEED_IMAGE_TYPES, K8_ACTION_SCHEMAS } from "../tools/event-plan/schemas.ts";
import type { JobExecutionContext, JobExecutor } from "./executors.ts";

const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;
const TRANSFER_TIMEOUT_MS = 120_000;

const eventSchema = z.object({ id: z.string().uuid(), club_id: z.string().uuid() }).passthrough();
const ticketSchema = z.object({ ticket: z.string().min(1).max(4_096), expires_at: z.string() }).passthrough();
const uploadResponseSchema = z.object({ file_id: z.string().uuid(), status: z.string() }).passthrough();

const feedImageResultSchema = z.object({
  event_id: z.string().uuid(),
  club_id: z.string().uuid(),
  file_id: z.string().uuid(),
  size_bytes: z.number().int().positive().max(FEED_IMAGE_MAX_BYTES),
}).strict();

type FeedImageInput = {
  club_id: string;
  event_id: string;
  source_file_id: string;
  filename: string;
  content_type: (typeof FEED_IMAGE_TYPES)[number];
  expected_size: number;
};

function failure(context: RequestContext, code: "VALIDATION_FAILED" | "TENANT_MISMATCH" | "CONFLICT" | "UPSTREAM_UNAVAILABLE", message: string, detail?: string): Error {
  return createConnectorError({ code, message, request_id: context.request_id, retryable: false, ...(detail ? { detail } : {}) });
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

/**
 * cai.event.37.feed_image_upload: an image for a moment of the event's guest feed
 * (homepage-datenanker v1.3 § 1.9). The content-service takes a guest-feed image only with an
 * upload ticket of the message-service (guest-feed-approval v1 § 2), stores it public under
 * event-feed/{event_id}/… and strips its metadata; the post (cai.event.36 post) must name it
 * within 60 minutes.
 *
 * Order: the event must belong to the selected club, then the ticket is asked for (the service
 * refuses an event that is not published and public). Only then is the connector file consumed,
 * once; a failure after that point ends the job without a retry. Each side effect starts with a
 * fresh job actor, so a revoked grant stops the job before the next effect.
 */
export const FEED_IMAGE_UPLOAD_EXECUTOR: JobExecutor = Object.freeze({
  action_id: "cai.event.37.feed_image_upload",
  operation: "upload",
  required_scopes: Object.freeze(["event.write", "files.import", "files.write"] as const),
  fair_use_bucket: "import_export" as const,
  cancellable: false,
  async execute(job: JobExecutionContext): Promise<JsonValue> {
    const context = job.envelope.context;
    const input = K8_ACTION_SCHEMAS["cai.event.37.feed_image_upload"].input.parse(job.envelope.input) as FeedImageInput;
    if (!context.club_id || input.club_id !== context.club_id || job.record.handle.club_id !== context.club_id) {
      throw failure(context, "TENANT_MISMATCH", "Das Bild gehört nicht zum ausgewählten Verein.");
    }
    const eventPath = encodeURIComponent(input.event_id);

    // The event first: it must be one of the selected club's (the service checks only the person).
    const event = eventSchema.safeParse(await (await job.freshActor()).request<JsonValue>({
      method: "GET", service: "event", path: `/events/${eventPath}`, context,
    }));
    if (!event.success || event.data.club_id.toLowerCase() !== input.club_id.toLowerCase()) {
      throw failure(context, "VALIDATION_FAILED", "Das Event gehört nicht zum gewählten Verein.", "event_not_in_club");
    }

    const source = await job.file_metadata.getFile(input.source_file_id);
    if (!source || !source.upload_id || source.purpose !== "event_asset") {
      throw failure(context, "CONFLICT", "Die Quelldatei ist nicht als saubere, unverbrauchte Event-Datei verfügbar.");
    }
    if (source.club_id !== context.club_id) {
      throw failure(context, "TENANT_MISMATCH", "Die Datei gehört nicht zum ausgewählten Verein.");
    }
    if (source.mime_type !== input.content_type || source.size_bytes !== input.expected_size || source.size_bytes > FEED_IMAGE_MAX_BYTES) {
      throw failure(context, "VALIDATION_FAILED", "Typ oder Größe des Bildes passen nicht zur Anfrage.");
    }
    if (job.signal?.aborted) throw failure(context, "CONFLICT", "Der Job wurde abgebrochen.");

    // The ticket before the file is consumed: a refused event (not public) costs no upload.
    const ticket = ticketSchema.safeParse(await (await job.freshActor()).request<JsonValue>({
      method: "POST", service: "message", path: `/public/event-feed/${eventPath}/upload-ticket`, context,
      redirect: "manual",
    }));
    if (!ticket.success) {
      throw failure(context, "UPSTREAM_UNAVAILABLE", "Der Dienst hat kein Upload-Ticket für die Momente ausgestellt.");
    }
    await job.reportProgress(20);

    await job.freshActor();
    const consumed = await job.files.consumeCleanUpload({
      context,
      club_id: input.club_id,
      upload_id: source.upload_id,
      file_id: input.source_file_id,
    });
    await job.reportProgress(40);

    const download = await job.objects.createPresignedDownload({
      object_key: consumed.object_key,
      expires_in_seconds: DOWNLOAD_URL_TTL_SECONDS,
    });
    const bytes = await timed(job.signal, async (signal) => {
      const response = await job.fetch(download.url, { method: "GET", signal });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw failure(context, "UPSTREAM_UNAVAILABLE", "Das Bild konnte nicht gelesen werden.");
      }
      return new Uint8Array(await response.arrayBuffer());
    });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (bytes.byteLength !== consumed.size_bytes || sha256 !== consumed.sha256) {
      throw failure(context, "CONFLICT", "Das Bild entspricht nicht der geprüften Fassung.");
    }
    await job.reportProgress(60);

    const form = new FormData();
    form.append("file", new Blob([bytes], { type: input.content_type }), input.filename);
    const uploaded = uploadResponseSchema.safeParse(await (await job.freshActor()).request<JsonValue>({
      method: "POST",
      service: "content",
      path: `/public/event-feed/${eventPath}/upload`,
      context,
      form,
      guest_upload_ticket: ticket.data.ticket,
      // The image goes to this route only; a 307/308 would send it on.
      redirect: "manual",
    }));
    if (!uploaded.success) {
      throw failure(context, "UPSTREAM_UNAVAILABLE", "Der Dienst hat das Bild für die Momente nicht bestätigt.");
    }
    await job.reportProgress(100);
    return feedImageResultSchema.parse({
      event_id: input.event_id,
      club_id: input.club_id,
      file_id: uploaded.data.file_id,
      size_bytes: bytes.byteLength,
    });
  },
  // The job owner learns the file id to name in cai.event.36 post; club and storage stay internal.
  projectResult(output: JsonValue): AsyncJobResult {
    const image = feedImageResultSchema.parse(output);
    return { kind: "feed_image", event_id: image.event_id, file_id: image.file_id, size_bytes: image.size_bytes };
  },
});
