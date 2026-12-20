import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";

/** The connector's own upload: what the job created with its one presign. */
export interface OwnContentUpload {
  file_id: string;
  club_id: string;
  context_type: string;
  context_id: string | null;
  /** The job's subject; the content-service stores the presigning token's sub as created_by. */
  created_by: string;
}

const finalizedFileSchema = z.object({
  id: z.string().uuid(),
  club_id: z.string().uuid().nullable(),
  context_type: z.string(),
  context_id: z.string().uuid().nullable().optional(),
  status: z.string(),
  size_bytes: z.number().int().nonnegative().nullable().optional(),
  created_by: z.string().uuid().nullable().optional(),
}).passthrough();

// UUIDs are compared without case; null and a missing field count as the same "none".
const norm = (value: string | null | undefined): string | null => value == null ? null : value.toLowerCase();
const same = (a: string | null | undefined, b: string | null | undefined): boolean => norm(a) === norm(b);

/**
 * POST /files/{id}/finalize of the content-service, safe against a replayed request.
 *
 * The connector sends finalize exactly once, but a proxy on the way may deliver
 * it twice (B-2026-12-20-8-01: 200 and then 404 "already finalized" for the same
 * file, the job saw only the 404). On a 404 the file is read back: the job goes
 * on only if it is exactly its own upload (same id, club, context, owner) and is
 * finalized (status ready). Anything else, including a failed read, rethrows the
 * original NOT_FOUND. Returns the finalize answer, or the read-back as its stand-in.
 */
export async function finalizeOwnContentUpload(
  client: ComvenioApiClient,
  context: RequestContext,
  upload: OwnContentUpload,
  options: { redirect?: "manual" } = {},
): Promise<JsonValue> {
  const path = `/files/${encodeURIComponent(upload.file_id)}`;
  try {
    return await client.request<JsonValue>({
      method: "POST",
      service: "content",
      path: `${path}/finalize`,
      context,
      ...(options.redirect ? { redirect: options.redirect } : {}),
    });
  } catch (error) {
    if (!isConnectorError(error) || error.code !== "NOT_FOUND") throw error;
    let file: z.infer<typeof finalizedFileSchema>;
    try {
      const parsed = finalizedFileSchema.safeParse(await client.request<JsonValue>({ method: "GET", service: "content", path, context }));
      if (!parsed.success) throw error;
      file = parsed.data;
    } catch {
      throw error;
    }
    const own = same(file.id, upload.file_id)
      && same(file.club_id, upload.club_id)
      && file.context_type === upload.context_type
      && same(file.context_id, upload.context_id)
      && file.created_by != null && same(file.created_by, upload.created_by);
    if (!own || file.status !== "ready") throw error;
    return { ok: true, size_bytes: file.size_bytes ?? null };
  }
}
