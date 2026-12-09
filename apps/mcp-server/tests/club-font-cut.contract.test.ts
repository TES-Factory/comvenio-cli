// Contract event-seite-geruest v4 § 5, E10 (stage 3, party comvenio-cli): a club font file with
// its cut. cai.club.15.font_upload takes weight and style (both or neither) and hands them to
// POST /clubs/{club_id}/settings/fonts (club-service: the file joins its family, the same cut
// replaces, the font id of the family stays). Without them nothing changes.
import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { ASYNC_JOB_RESULT_SCHEMA, type JsonValue } from "@comvenio/connector-contracts";

import { CLUB_FONT_UPLOAD_EXECUTOR } from "../src/jobs/club-font-upload-executor.ts";
import type { JobExecutionContext } from "../src/jobs/executors.ts";
import { K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/schemas.ts";

const clubId = "11111111-1111-4111-8111-111111111111";
const sourceFileId = "22222222-2222-4222-8222-222222222222";
const uploadId = "33333333-3333-4333-8333-333333333333";
const newFileId = "44444444-4444-4444-8444-444444444444";
const familyId = "55555555-5555-4555-8555-555555555555";
const ttf = new Uint8Array([
  0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x10, 0x00, 0x00, 0x00, 0x00,
  0x68, 0x65, 0x61, 0x64, 0, 0, 0, 0, 0, 0, 0, 28, 0, 0, 0, 4,
  1, 2, 3, 4,
]);
const ttfSha = createHash("sha256").update(ttf).digest("hex");
const base = {
  club_id: clubId, source_file_id: sourceFileId, filename: "JagaSerif-Bold.ttf", content_type: "font/ttf",
  expected_size: ttf.byteLength, family: "Jaga Serif", lizenz: "OFL 1.1",
};
const schema = K7_ACTION_SCHEMAS["cai.club.15.font_upload"].input;

/** Plays the club-service of stage 3: a cut joins the family and keeps its font id. */
function harness(input: Record<string, unknown>) {
  const calls: ComvenioApiRequest[] = [];
  const family = { id: familyId, family: "Jaga Serif", format: "ttf", lizenz: "OFL 1.1" };
  const client: ComvenioApiClient = {
    timeout_ms: 15000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(request);
      if (request.method === "GET" && request.path === `/clubs/${clubId}/settings`) return { design_settings: { fonts: [family] } } as unknown as T;
      if (request.method === "POST" && request.path === `/fonts/club/${clubId}/upload`) {
        return { font_id: newFileId, family: "Jaga Serif", format: "ttf", size_bytes: ttf.byteLength } as unknown as T;
      }
      if (request.method === "POST" && request.path === `/clubs/${clubId}/settings/fonts`) {
        const body = request.body as Record<string, any>;
        const cut = body.weight !== undefined
          ? { ...family, dateien: [{ id: familyId, format: "ttf", weight: 400, style: "normal", size_bytes: 10 }, { id: body.id, format: "ttf", weight: body.weight, style: body.style, size_bytes: ttf.byteLength }] }
          : { id: body.id, family: body.family, format: body.format, lizenz: body.lizenz };
        return { fonts: [cut], replaced_font_ids: [], moved_roles: [] } as unknown as T;
      }
      throw new Error(`unexpected ${request.method} ${request.path}`);
    },
  };
  const job = {
    record: { handle: { club_id: clubId } },
    envelope: { input, context: { request_id: "req-1", club_id: clubId } },
    async freshActor() { return client; },
    files: { async consumeCleanUpload() { return { object_key: "mcp-clean/x", size_bytes: ttf.byteLength, sha256: ttfSha }; } },
    file_metadata: { async getFile() { return { upload_id: uploadId, club_id: clubId, mime_type: "font/ttf", size_bytes: ttf.byteLength }; } },
    objects: { async createPresignedDownload() { return { url: "https://quarantine.test/get/x", expires_at: "2026-12-10T00:00:00Z" }; } },
    fetch: async () => new Response(ttf, { status: 200 }),
    async reportProgress() {},
  } as unknown as JobExecutionContext;
  return { job, calls };
}

describe("cai.club.15.font_upload with a cut (v4 § 5, E10)", () => {
  test("weight and style only together; weight 100 to 900 in hundreds, style normal or italic", () => {
    expect(schema.safeParse({ ...base, weight: 700, style: "normal" }).success).toBe(true);
    expect(schema.safeParse({ ...base, weight: 400, style: "italic" }).success).toBe(true);
    expect(schema.safeParse({ ...base, weight: 700 }).success).toBe(false);
    expect(schema.safeParse({ ...base, style: "italic" }).success).toBe(false);
    for (const weight of [0, 50, 150, 1000, 700.5]) expect(schema.safeParse({ ...base, weight, style: "normal" }).success, String(weight)).toBe(false);
    expect(schema.safeParse({ ...base, weight: 700, style: "oblique" }).success).toBe(false);
  });
  test("the cut goes to the register; the answer names the font id of the family and the file's cut", async () => {
    const input = { ...base, weight: 700, style: "normal" };
    const { job, calls } = harness(input);
    const output = await CLUB_FONT_UPLOAD_EXECUTOR.execute(job);
    const register = calls.find((call) => call.path === `/clubs/${clubId}/settings/fonts`)!;
    expect(register.body).toEqual({ id: newFileId, family: "Jaga Serif", format: "ttf", lizenz: "OFL 1.1", weight: 700, style: "normal" });
    const result = CLUB_FONT_UPLOAD_EXECUTOR.projectResult!(output) as unknown as Record<string, unknown>;
    expect(result).toMatchObject({ kind: "club_font", font_id: familyId, file_id: newFileId, weight: 700, style: "normal" });
    expect(ASYNC_JOB_RESULT_SCHEMA.safeParse(result).success).toBe(true);
  });
  test("without a cut the body and the answer stay as before", async () => {
    const { job, calls } = harness(base);
    const output = await CLUB_FONT_UPLOAD_EXECUTOR.execute(job);
    const register = calls.find((call) => call.path === `/clubs/${clubId}/settings/fonts`)!;
    expect(register.body).toEqual({ id: newFileId, family: "Jaga Serif", format: "ttf", lizenz: "OFL 1.1" });
    const result = CLUB_FONT_UPLOAD_EXECUTOR.projectResult!(output) as unknown as Record<string, unknown>;
    expect(result).toEqual({ kind: "club_font", font_id: newFileId, family: "Jaga Serif", format: "ttf", size_bytes: ttf.byteLength });
  });
});
