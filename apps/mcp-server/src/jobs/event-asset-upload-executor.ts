import { createHash } from "node:crypto";

import {
  createConnectorError,
  type AsyncJobResult,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";
import { z } from "zod";

import { EVENT_ASSET_MAX_BYTES, EVENT_ASSET_TYPES, K8_ACTION_SCHEMAS, type EventAssetFileType } from "../tools/event-plan/schemas.ts";
import type { JobExecutionContext, JobExecutor } from "./executors.ts";
import { JobOutcomeUnknownError, sendJobWrite } from "./failure-code.ts";

const ACTION_ID = "cai.event.22.design_theme_and_asset_workflows" as const;
const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;
const TRANSFER_TIMEOUT_MS = 120_000;
/**
 * The service passes the file on to the storage within the same request and allows 60 s for that
 * step alone (event-service content_service.py), so the client's 15 s would give up too early.
 */
const STORE_TIMEOUT_MS = 120_000;

/** The attachment type the event page reads per asset type (event-service event_design.py _att_type_str). */
const ATTACHMENT_TYPE = { TITLE_PICTURE: "title_picture", FLYER: "flyer" } as const;

const eventSchema = z.object({ id: z.string().uuid(), club_id: z.string().uuid() }).passthrough();
const assetSchema = z.object({
  event_id: z.string().uuid(),
  asset_type: z.enum(EVENT_ASSET_TYPES),
  file_id: z.string().uuid(),
}).passthrough();
const attachmentsSchema = z.array(z.object({ attachment_id: z.string().uuid(), attachment_type: z.string() }).passthrough());

const resultSchema = z.object({
  event_id: z.string().uuid(),
  asset_type: z.enum(EVENT_ASSET_TYPES),
  file_id: z.string().uuid(),
  size_bytes: z.number().int().positive().max(EVENT_ASSET_MAX_BYTES),
  attached: z.boolean().nullable(),
  other_files: z.number().int().nonnegative().nullable(),
}).strict();

type AssetUploadInput = {
  club_id: string;
  event_id: string;
  asset_type: (typeof EVENT_ASSET_TYPES)[number];
  source_file_id: string;
  filename: string;
  content_type: EventAssetFileType;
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
 * cai.event.22 asset_upload: the title picture or the flyer of an event, over the same route as the
 * design studio of the web app. The service stores the file, replaces the asset of the same type and
 * links the file to the event, which is what the event page shows.
 *
 * Order: the event must belong to the selected club (the service checks only the person), then the
 * file facts, then the connector file is consumed, once; a failure after that point ends the job
 * without a retry. Each side effect starts with a fresh job actor.
 *
 * From the moment the file is sent, only a refusal of the service is a failure. No answer, a server
 * error or an answer that does not confirm this event and type ends as OUTCOME_UNKNOWN: a second
 * upload would link a second title picture to the event.
 *
 * The service only logs a link that failed and keeps older files of the type linked. So the links are
 * read back: `attached` says whether the new file is linked, `other_files` how many others still are.
 * A failed read back leaves both null; the upload itself already happened.
 */
export const EVENT_ASSET_UPLOAD_EXECUTOR: JobExecutor = Object.freeze({
  action_id: ACTION_ID,
  operation: "asset_upload",
  required_scopes: Object.freeze(["event.write", "files.import", "files.write"] as const),
  fair_use_bucket: "import_export" as const,
  cancellable: false,
  async execute(job: JobExecutionContext): Promise<JsonValue> {
    const context = job.envelope.context;
    const input = K8_ACTION_SCHEMAS[ACTION_ID].input.parse(job.envelope.input) as AssetUploadInput;
    if (!context.club_id || input.club_id !== context.club_id || job.record.handle.club_id !== context.club_id) {
      throw failure(context, "TENANT_MISMATCH", "Die Datei gehört nicht zum ausgewählten Verein.");
    }
    const eventPath = `/events/${encodeURIComponent(input.event_id)}`;

    const event = eventSchema.safeParse(await (await job.freshActor()).request<JsonValue>({
      method: "GET", service: "event", path: eventPath, context,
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
    if (source.mime_type !== input.content_type || source.size_bytes !== input.expected_size || source.size_bytes > EVENT_ASSET_MAX_BYTES) {
      throw failure(context, "VALIDATION_FAILED", "Typ oder Größe der Datei passen nicht zur Anfrage.");
    }
    if (job.signal?.aborted) throw failure(context, "CONFLICT", "Der Job wurde abgebrochen.");

    await job.freshActor();
    const consumed = await job.files.consumeCleanUpload({
      context,
      club_id: input.club_id,
      upload_id: source.upload_id,
      file_id: input.source_file_id,
    });
    await job.reportProgress(30);

    const download = await job.objects.createPresignedDownload({
      object_key: consumed.object_key,
      expires_in_seconds: DOWNLOAD_URL_TTL_SECONDS,
    });
    const bytes = await timed(job.signal, async (signal) => {
      const response = await job.fetch(download.url, { method: "GET", signal });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw failure(context, "UPSTREAM_UNAVAILABLE", "Die Datei konnte nicht gelesen werden.");
      }
      return new Uint8Array(await response.arrayBuffer());
    });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (bytes.byteLength !== consumed.size_bytes || sha256 !== consumed.sha256) {
      throw failure(context, "CONFLICT", "Die Datei entspricht nicht der geprüften Fassung.");
    }
    await job.reportProgress(50);

    const form = new FormData();
    form.append("asset_type", input.asset_type);
    form.append("file", new Blob([bytes], { type: input.content_type }), input.filename);
    const client = await job.freshActor();
    const stored = assetSchema.safeParse(await sendJobWrite(() => client.request<JsonValue>({
      method: "POST",
      service: "event",
      path: `${eventPath}/design/assets/upload`,
      context,
      form,
      timeout_ms: STORE_TIMEOUT_MS,
      // The file goes to this route only; a 307/308 would send it on.
      redirect: "manual",
    })));
    if (
      !stored.success
      || stored.data.event_id.toLowerCase() !== input.event_id.toLowerCase()
      || stored.data.asset_type !== input.asset_type
    ) {
      throw new JobOutcomeUnknownError("The service did not confirm the file for this event.");
    }
    // The file is stored: a progress report that fails no longer changes the result.
    await job.reportProgress(80).catch(() => undefined);

    const linked = await readLinks(job, eventPath, input.asset_type);
    const fileId = stored.data.file_id;
    const isNew = (id: string) => id.toLowerCase() === fileId.toLowerCase();
    await job.reportProgress(100).catch(() => undefined);
    return resultSchema.parse({
      event_id: input.event_id,
      asset_type: input.asset_type,
      file_id: fileId,
      size_bytes: bytes.byteLength,
      attached: linked ? linked.some(isNew) : null,
      other_files: linked ? linked.filter((id) => !isNew(id)).length : null,
    });
  },
  projectResult(output: JsonValue): AsyncJobResult {
    return { kind: "event_asset", ...resultSchema.parse(output) };
  },
});

/** The files of the asset's type linked to the event, or null when they could not be read. */
async function readLinks(job: JobExecutionContext, eventPath: string, assetType: AssetUploadInput["asset_type"]): Promise<string[] | null> {
  const type = ATTACHMENT_TYPE[assetType];
  try {
    const rows = attachmentsSchema.safeParse(await (await job.freshActor()).request<JsonValue>({
      method: "GET", service: "event", path: `${eventPath}/attachments`, query: { attachment_type: type }, context: job.envelope.context,
    }));
    return rows.success ? rows.data.filter((row) => row.attachment_type === type).map((row) => row.attachment_id) : null;
  } catch {
    return null;
  }
}
