import { createHash } from "node:crypto";

import {
  createConnectorError,
  type AsyncJobResult,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";
import { z } from "zod";

import { RECEIPT_UPLOAD_ACTION_ID, readReceiptPositionTarget, readReceiptTarget } from "../tools/finance/receipt-upload.ts";
import { FINANCE_RECEIPT_MAX_BYTES, receiptUploadInput } from "../tools/finance/schemas.ts";
import { finalizeOwnContentUpload } from "./content-finalize.ts";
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

const attachedEntrySchema = z.object({
  id: z.string().uuid(),
  receipt_file_id: z.string().uuid().nullable().optional(),
}).passthrough();

const receiptResultSchema = z.object({
  entry_id: z.string().uuid(),
  file_id: z.string().uuid(),
  size_bytes: z.number().int().positive().max(FINANCE_RECEIPT_MAX_BYTES),
}).strict();

// The stored output of the position way (finance-receipt-upload v1 § 2.4); stored results of
// older jobs have only the entry form above.
const receiptFileResultSchema = z.object({
  position_id: z.string().uuid(),
  file_id: z.string().uuid(),
  size_bytes: z.number().int().positive().max(FINANCE_RECEIPT_MAX_BYTES),
}).strict();
const storedResultSchema = z.union([receiptResultSchema, receiptFileResultSchema]);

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
 * cai.finance.41.receipt_upload: stores one clean connector upload as a
 * finance receipt of the entry's plan (content-service: presign-upload ->
 * PUT -> finalize, context finance_receipt, always private) and attaches it
 * to the entry (finance-service PUT /entries/{entry_id}/receipt), on behalf of
 * the user. Before the one-time consumption the entry is read again: a
 * reversal or an entry that already has a receipt ends the job while the
 * connector file is still unused. Immediately before each side effect a fresh
 * job actor is obtained, so a revoked grant stops the job before the next
 * effect. A failure after the content upload leaves an unattached private
 * receipt file of the plan; a refused attachment leaves the entry unchanged.
 * With position_id instead of entry_id (finance-receipt-upload v1 § 2.3) the
 * position is read again instead, the file goes into the position's plan and
 * the attach step is skipped: the entry is created later with the file id.
 */
export const FINANCE_RECEIPT_UPLOAD_EXECUTOR: JobExecutor = Object.freeze({
  action_id: RECEIPT_UPLOAD_ACTION_ID,
  operation: "upload",
  required_scopes: Object.freeze(["finance.write", "files.import", "files.write"] as const),
  fair_use_bucket: "receipt_upload" as const,
  cancellable: false,
  async execute(job: JobExecutionContext): Promise<JsonValue> {
    const context = job.envelope.context;
    const input = receiptUploadInput.parse(job.envelope.input);
    if (!context.club_id || input.club_id !== context.club_id || job.record.handle.club_id !== context.club_id) {
      throw failure(context, "TENANT_MISMATCH", "Die Buchung gehört nicht zum ausgewählten Verein.");
    }

    // Pre-check before the one-time consumption: purpose, type and size must match the clean file.
    const source = await job.file_metadata.getFile(input.source_file_id);
    if (!source || !source.upload_id) {
      throw failure(context, "CONFLICT", "Die Quelldatei ist nicht als saubere, unverbrauchte Datei verfügbar.");
    }
    if (source.club_id !== context.club_id) {
      throw failure(context, "TENANT_MISMATCH", "Die Datei gehört nicht zum ausgewählten Verein.");
    }
    // Only a file uploaded as a receipt: its upload was authorized with the finance right.
    if (source.purpose !== "finance_receipt") {
      throw failure(context, "VALIDATION_FAILED", "Die Quelldatei wurde nicht als Beleg hochgeladen.");
    }
    if (source.mime_type !== input.content_type || source.size_bytes !== input.expected_size) {
      throw failure(context, "VALIDATION_FAILED", "Typ oder Größe der Quelldatei passen nicht zur Anfrage.");
    }
    if (job.signal?.aborted) throw failure(context, "CONFLICT", "Der Job wurde abgebrochen.");

    // The entry or position may have changed since the start: read it with the job actor before
    // anything is used up.
    const target = input.position_id !== undefined
      ? await readReceiptPositionTarget(await job.freshActor(), context, input.position_id)
      : await readReceiptTarget(await job.freshActor(), context, String(input.entry_id));
    await job.reportProgress(10);

    // The file authorization of the consumption resolves a fresh snapshot with this actor.
    await job.freshActor();
    const consumed = await job.files.consumeCleanUpload({
      context,
      club_id: input.club_id,
      upload_id: source.upload_id,
      file_id: input.source_file_id,
    });
    await job.reportProgress(25);

    const download = await job.objects.createPresignedDownload({
      object_key: consumed.object_key,
      expires_in_seconds: DOWNLOAD_URL_TTL_SECONDS,
    });
    const bytes = await timed(job.signal, async (signal) => {
      const response = await job.fetch(download.url, { method: "GET", signal });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw failure(context, "UPSTREAM_UNAVAILABLE", "Die Quelldatei konnte nicht gelesen werden.");
      }
      return new Uint8Array(await response.arrayBuffer());
    });
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (bytes.byteLength !== consumed.size_bytes || sha256 !== consumed.sha256) {
      throw failure(context, "CONFLICT", "Die Quelldatei entspricht nicht der geprüften Fassung.");
    }
    await job.reportProgress(40);

    // context_id = plan of the entry: the finance-service accepts only a receipt of that plan.
    const presignClient = await job.freshActor();
    const presigned = presignResponseSchema.safeParse(await presignClient.request<JsonValue>({
      method: "POST",
      service: "content",
      path: "/files/presign-upload",
      context,
      // A sent write follows no redirect: a 307/308 would send it again (Gegenlesen 455a784d, 5).
      redirect: "manual",
      body: {
        club_id: input.club_id,
        filename: input.filename,
        content_type: input.content_type,
        visibility: "private",
        context_type: "finance_receipt",
        context_id: target.plan_id,
        expected_size: input.expected_size,
      },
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
        signal,
        // The bytes go to the signed address only; a 3xx is no success (Gegenlesen 649702f4, 3).
        redirect: "manual",
      });
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok) {
        throw failure(context, "UPSTREAM_UNAVAILABLE", "Die Datei konnte nicht an den Fachservice übertragen werden.");
      }
    });
    await job.reportProgress(65);

    const finalizeClient = await job.freshActor();
    // A replayed finalize answers 404 for the job's own, finalized file: read back, not failed
    // (B-2026-12-20-8-01).
    const finalized = finalizeResponseSchema.safeParse(await finalizeOwnContentUpload(finalizeClient, context, {
      file_id: presigned.data.file_id,
      club_id: input.club_id,
      context_type: "finance_receipt",
      context_id: target.plan_id,
      created_by: job.record.handle.subject_id,
    }, {
      // A sent write follows no redirect: a 307/308 would send it again (Gegenlesen 455a784d, 5).
      redirect: "manual",
    }));
    if (!finalized.success) {
      throw failure(context, "UPSTREAM_UNAVAILABLE", "Der Fachservice hat den Upload nicht bestätigt.");
    }
    await job.reportProgress(85);

    // Position way: nothing is attached; the entry is created later with receipt_file_id.
    if ("position_id" in target) {
      await job.reportProgress(100);
      return receiptFileResultSchema.parse({
        position_id: target.position_id,
        file_id: presigned.data.file_id,
        size_bytes: finalized.data.size_bytes || bytes.byteLength,
      });
    }

    // The finance-service checks the file (ready, same club, finance_receipt of the entry's plan)
    // and the entry once more under a row lock.
    const attachClient = await job.freshActor();
    const attached = attachedEntrySchema.safeParse(await attachClient.request<JsonValue>({
      method: "PUT",
      service: "finance",
      path: `/entries/${encodeURIComponent(target.entry_id)}/receipt`,
      context,
      // A sent write follows no redirect: a 307/308 would send it again (Gegenlesen 455a784d, 5).
      redirect: "manual",
      body: { receipt_file_id: presigned.data.file_id },
    }));
    if (!attached.success || attached.data.receipt_file_id?.toLowerCase() !== presigned.data.file_id.toLowerCase()) {
      throw failure(context, "UPSTREAM_UNAVAILABLE", "Der Finance-Service hat den Beleg nicht bestätigt.");
    }
    await job.reportProgress(100);
    return receiptResultSchema.parse({
      entry_id: target.entry_id,
      file_id: presigned.data.file_id,
      size_bytes: finalized.data.size_bytes || bytes.byteLength,
    });
  },
  // Only the entry or position, the receipt file and its size reach the job owner; plan and file
  // name stay internal.
  projectResult(output: JsonValue): AsyncJobResult {
    const stored = storedResultSchema.parse(output);
    if ("position_id" in stored) {
      return { kind: "finance_receipt_file", position_id: stored.position_id, file_id: stored.file_id, size_bytes: stored.size_bytes };
    }
    return { kind: "finance_receipt", entry_id: stored.entry_id, file_id: stored.file_id, size_bytes: stored.size_bytes };
  },
});
