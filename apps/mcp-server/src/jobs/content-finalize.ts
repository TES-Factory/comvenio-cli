import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";

/** The connector's own upload: what the job created with its one presign and PUT. */
export interface OwnContentUpload {
  file_id: string;
  club_id: string;
  context_type: string;
  context_id: string | null;
  /** Compared as sent: the content-service stores sub_context_id unchanged (null if not sent). */
  sub_context_id: string | null;
  /**
   * Only an explicitly sent department is compared. Without one the service may assign the
   * club's default department itself (certificate and letter contexts), so it is not compared.
   */
  club_department_id?: string;
  /** The job's subject; the content-service stores the presigning token's sub as created_by. */
  created_by: string;
  /** The exact number of bytes the job PUT; a stored file of another or no size is not its upload. */
  size_bytes: number;
}

const finalizedFileSchema = z.object({
  id: z.string().uuid(),
  club_id: z.string().uuid().nullable(),
  club_department_id: z.string().uuid().nullable().optional(),
  context_type: z.string(),
  context_id: z.string().uuid().nullable().optional(),
  sub_context_id: z.string().uuid().nullable().optional(),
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
 * The connector sends finalize exactly once (redirects are not followed, so a 307/308 cannot
 * send it again). On DEV the service still logged two finalize requests for one file, 200 and
 * then 404 "already finalized", and the job saw only the 404 (B-2026-12-20-8-01); the plausible
 * cause, not proven, is a replay on the way to the service. On a 404 the file is read back: the
 * job goes on only if it is finalized (status ready) and exactly its own upload (same id, club,
 * context, sub-context, sent department, owner and size). Anything else, including a failed
 * read, rethrows the original NOT_FOUND. Returns the finalize answer, or the read-back as its
 * stand-in.
 */
export async function finalizeOwnContentUpload(
  client: ComvenioApiClient,
  context: RequestContext,
  upload: OwnContentUpload,
): Promise<JsonValue> {
  const path = `/files/${encodeURIComponent(upload.file_id)}`;
  try {
    return await client.request<JsonValue>({
      method: "POST",
      service: "content",
      path: `${path}/finalize`,
      context,
      // A sent write follows no redirect: a 307/308 would send it again (Gegenlesen 455a784d, 5).
      redirect: "manual",
    });
  } catch (error) {
    if (!isConnectorError(error) || error.code !== "NOT_FOUND") throw error;
    let file: z.infer<typeof finalizedFileSchema>;
    try {
      const parsed = finalizedFileSchema.safeParse(await client.request<JsonValue>({
        method: "GET", service: "content", path, context, redirect: "manual",
      }));
      if (!parsed.success) throw error;
      file = parsed.data;
    } catch {
      throw error;
    }
    const own = same(file.id, upload.file_id)
      && same(file.club_id, upload.club_id)
      && file.context_type === upload.context_type
      && same(file.context_id, upload.context_id)
      && same(file.sub_context_id, upload.sub_context_id)
      && (upload.club_department_id === undefined || (file.club_department_id != null && same(file.club_department_id, upload.club_department_id)))
      && file.created_by != null && same(file.created_by, upload.created_by)
      && file.size_bytes === upload.size_bytes;
    if (!own || file.status !== "ready") throw error;
    return { ok: true, size_bytes: upload.size_bytes };
  }
}
