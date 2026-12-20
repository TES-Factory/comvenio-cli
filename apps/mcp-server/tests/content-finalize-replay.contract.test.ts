import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import { DATA_UPLOAD_EXECUTOR } from "../src/jobs/data-upload-executor.ts";
import type { JobExecutionContext, JobExecutor } from "../src/jobs/executors.ts";
import { FINANCE_RECEIPT_UPLOAD_EXECUTOR } from "../src/jobs/finance-receipt-upload-executor.ts";

// B-2026-12-20-8-01: on DEV the content-service logged two finalize requests for the job's one
// file (22:42:01 200, 22:42:02 404 "already finalized", via two different edge proxies); the job
// saw only the 404 and failed with NOT_FOUND although its upload was stored. The plausible cause
// is a replay on the way to the service (not proven). A finalize 404 is accepted only for the
// job's own file, read back as finalized with the job's club, context, owner and exact size.
// Everything else stays the original NOT_FOUND.
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const actorId = "44444444-4444-4444-8444-444444444444";
const otherActorId = "45454545-4545-4545-8545-454545454545";
const positionId = "2b2c2d2e-af10-4b2c-9d3e-abcdefabcdef";
const planId = "55555555-5555-4555-8555-555555555555";
const otherPlanId = "56565656-5656-4656-8656-565656565656";
const sourceFileId = "66666666-6666-4666-8666-666666666666";
const uploadId = "99999999-9999-4999-8999-999999999999";
const fileId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherFileId = "abababab-abab-4bab-8bab-abababababab";
const departmentId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const otherDepartmentId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const subContextId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const otherSubContextId = "efefefef-efef-4fef-8fef-efefefefefef";
const contextId = "f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0";
const pdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF\n");
const thema = new TextEncoder().encode(JSON.stringify({ fassung: 1, farben: { primary: "#b3122e" } }));

const context: RequestContext = {
  request_id: "77777777-7777-4777-8777-777777777777",
  surface: "mcp",
  provider: "anthropic",
  subject_id: actorId,
  oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: clubId,
  department_id: null,
  scopes: ["finance.write", "files.import", "files.write"],
  capability_version: "test-1",
  locale: "de-DE",
  timezone: "Europe/Berlin",
};

const notFound = () => createConnectorError({
  code: "NOT_FOUND", message: "Der Comvenio-Dienst hat die Anfrage abgelehnt: file not found or already finalized",
  request_id: context.request_id, retryable: false,
});

type Case = {
  name: string;
  executor: JobExecutor;
  input: Record<string, JsonValue>;
  bytes: Uint8Array;
  mime: string;
  purpose: string;
  /** The file the content-service stored for exactly this job. */
  stored: Record<string, JsonValue>;
};

const CASES: Case[] = [
  {
    name: "receipt upload (position way)",
    executor: FINANCE_RECEIPT_UPLOAD_EXECUTOR,
    input: { club_id: clubId, source_file_id: sourceFileId, filename: "rechnung.pdf", content_type: "application/pdf", expected_size: pdf.byteLength, position_id: positionId },
    bytes: pdf,
    mime: "application/pdf",
    purpose: "finance_receipt",
    stored: {
      id: fileId, club_id: clubId, club_department_id: null, context_type: "finance_receipt", context_id: planId,
      sub_context_id: null, filename: "rechnung.pdf", content_type: "application/pdf", visibility: "private",
      status: "ready", size_bytes: pdf.byteLength, created_by: actorId,
    },
  },
  {
    name: "data upload",
    executor: DATA_UPLOAD_EXECUTOR,
    input: { club_id: clubId, source_file_id: sourceFileId, filename: "thema.json", content_type: "application/json", expected_size: thema.byteLength, context_type: "club", visibility: "public", typ: "thema" },
    bytes: thema,
    mime: "application/json",
    purpose: "data_upload",
    stored: {
      id: fileId, club_id: clubId, club_department_id: null, context_type: "club", context_id: null,
      sub_context_id: null, filename: "thema.json", content_type: "application/vnd.comvenio.thema+json", visibility: "public",
      status: "ready", size_bytes: thema.byteLength, created_by: actorId,
    },
  },
];

type Options = {
  /** Answer of GET /files/{id} after the finalize 404; a function may throw. */
  readBack?: (() => JsonValue) | null;
  context?: RequestContext;
  input?: Record<string, JsonValue>;
};

function harness(c: Case, options: Options = {}) {
  const sha = createHash("sha256").update(c.bytes).digest("hex");
  const calls: ComvenioApiRequest[] = [];
  let consumed = 0;
  let finalizes = 0;
  const api: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(request);
      if (request.method === "GET" && request.path === `/positions/${positionId}`) {
        return { id: positionId, club_id: clubId, finance_plan_id: planId, department_id: null, name: "Hallenmiete" } as unknown as T;
      }
      if (request.path === "/files/presign-upload") {
        return { file_id: fileId, upload_url: "https://s3.test/put", headers: {} } as unknown as T;
      }
      if (request.method === "POST" && request.path === `/files/${fileId}/finalize`) {
        finalizes += 1;
        // The replayed request already finalized the file: this caller sees only the 404.
        throw notFound();
      }
      if (request.method === "GET" && request.path === `/files/${fileId}` && options.readBack !== null) {
        return (options.readBack ?? (() => c.stored))() as T;
      }
      throw new Error(`unexpected ${request.method} ${request.path}`);
    },
  };
  const job = {
    record: { handle: { club_id: clubId, subject_id: actorId } },
    envelope: { input: options.input ?? c.input, context: options.context ?? context },
    async freshActor() { return api; },
    files: {
      async consumeCleanUpload() {
        consumed += 1;
        return { object_key: "mcp-clean/x", size_bytes: c.bytes.byteLength, sha256: sha };
      },
    },
    file_metadata: {
      async getFile() {
        return { upload_id: uploadId, club_id: clubId, purpose: c.purpose, mime_type: c.mime, size_bytes: c.bytes.byteLength };
      },
    },
    objects: { async createPresignedDownload() { return { url: "https://quarantine.test/get/x", expires_at: "2026-12-20T23:00:00Z" }; } },
    fetch: async (_url: string, init?: RequestInit) => init?.method === "PUT"
      ? new Response(null, { status: 200 })
      : new Response(c.bytes, { status: 200 }),
    async reportProgress() {},
  } as unknown as JobExecutionContext;
  const presigns = () => calls.filter((call) => call.path === "/files/presign-upload").length;
  return { job, calls, consumed: () => consumed, finalizes: () => finalizes, presigns };
}

for (const c of CASES) {
  describe(`${c.name}: finalize answered 404 for the job's own upload`, () => {
    test("the job ends with its result, without a second presign, PUT or finalize", async () => {
      const h = harness(c);
      const output = await c.executor.execute(h.job) as Record<string, JsonValue>;
      expect(output.file_id).toBe(fileId);
      expect(output.size_bytes).toBe(c.bytes.byteLength);
      expect(h.consumed()).toBe(1);
      expect(h.presigns()).toBe(1);
      expect(h.finalizes()).toBe(1);
      const tail = h.calls.slice(-2).map((call) => `${call.method} ${call.service} ${call.path}`);
      expect(tail).toEqual([`POST content /files/${fileId}/finalize`, `GET content /files/${fileId}`]);
      expect(c.executor.projectResult!(output)).toMatchObject({ file_id: fileId, size_bytes: c.bytes.byteLength });
    });

    test("ids are compared without case", async () => {
      const h = harness(c, { readBack: () => ({ ...c.stored, id: fileId.toUpperCase(), club_id: clubId.toUpperCase(), created_by: actorId.toUpperCase() }) });
      expect(((await c.executor.execute(h.job)) as Record<string, JsonValue>).file_id).toBe(fileId);
    });

    test("finalize and its read-back follow no redirect (a 307/308 would send the POST again)", async () => {
      const h = harness(c);
      await c.executor.execute(h.job);
      const tail = h.calls.slice(-2);
      expect(tail.map((call) => call.redirect)).toEqual(["manual", "manual"]);
    });

    const REFUSED: { why: string; readBack: (() => JsonValue) | null }[] = [
      { why: "the file is still UPLOADING", readBack: () => ({ ...c.stored, status: "uploading" }) },
      { why: "the file is deleted", readBack: () => ({ ...c.stored, status: "deleted" }) },
      { why: "the read answers another file", readBack: () => ({ ...c.stored, id: otherFileId }) },
      { why: "the file belongs to another club", readBack: () => ({ ...c.stored, club_id: otherClubId }) },
      { why: "the file has another context type", readBack: () => ({ ...c.stored, context_type: "finance_receipt_inbox" }) },
      { why: "the file has another context id", readBack: () => ({ ...c.stored, context_id: otherPlanId }) },
      { why: "the file was created by someone else", readBack: () => ({ ...c.stored, created_by: otherActorId }) },
      { why: "the file has no owner", readBack: () => ({ ...c.stored, created_by: null }) },
      { why: "the read itself is refused", readBack: () => { throw notFound(); } },
      { why: "the read answers no file entry", readBack: () => ({ ok: true }) },
      { why: "the stored size is missing", readBack: () => { const { size_bytes: _s, ...rest } = c.stored; return rest; } },
      { why: "the stored size is null", readBack: () => ({ ...c.stored, size_bytes: null }) },
      { why: "the stored size is 0", readBack: () => ({ ...c.stored, size_bytes: 0 }) },
      { why: "the stored file is truncated (smaller)", readBack: () => ({ ...c.stored, size_bytes: c.bytes.byteLength - 1 }) },
      { why: "the stored file is larger", readBack: () => ({ ...c.stored, size_bytes: c.bytes.byteLength + 1 }) },
      { why: "the file has a sub-context the job did not send", readBack: () => ({ ...c.stored, sub_context_id: subContextId }) },
    ];
    for (const refused of REFUSED) {
      test(`stays NOT_FOUND when ${refused.why}`, async () => {
        const h = harness(c, { readBack: refused.readBack });
        await expect(c.executor.execute(h.job)).rejects.toMatchObject({ code: "NOT_FOUND" });
        expect(h.presigns()).toBe(1);
        expect(h.finalizes()).toBe(1);
      });
    }
  });
}

test("data upload: a context id that the job did not send stays NOT_FOUND", async () => {
  const c = CASES[1]!;
  const h = harness(c, { readBack: () => ({ ...c.stored, context_id: planId }) });
  await expect(c.executor.execute(h.job)).rejects.toMatchObject({ code: "NOT_FOUND" });
});

describe("data upload: the read-back compares the context the job sent", () => {
  const c = CASES[1]!;
  const sent = { ...c.input, context_type: "event", context_id: contextId, sub_context_id: subContextId };
  const stored = { ...c.stored, context_type: "event", context_id: contextId, sub_context_id: subContextId };
  const inDepartment: RequestContext = { ...context, department_id: departmentId };

  test("its own file with the sent sub-context and department passes", async () => {
    const h = harness(c, { input: sent, context: inDepartment, readBack: () => ({ ...stored, club_department_id: departmentId.toUpperCase() }) });
    expect(((await c.executor.execute(h.job)) as Record<string, JsonValue>).file_id).toBe(fileId);
    expect(h.calls.find((call) => call.path === "/files/presign-upload")!.body).toMatchObject({ club_department_id: departmentId, sub_context_id: subContextId });
  });

  test("without a sent department, a department the service assigned by default is not compared", async () => {
    const h = harness(c, { input: sent, readBack: () => ({ ...stored, club_department_id: otherDepartmentId }) });
    expect(((await c.executor.execute(h.job)) as Record<string, JsonValue>).file_id).toBe(fileId);
  });

  for (const [why, readBack, ctx] of [
    ["another sub-context", () => ({ ...stored, club_department_id: departmentId, sub_context_id: otherSubContextId }), inDepartment],
    ["no sub-context", () => ({ ...stored, club_department_id: departmentId, sub_context_id: null }), inDepartment],
    ["another department than the one sent", () => ({ ...stored, club_department_id: otherDepartmentId }), inDepartment],
    ["no department although one was sent", () => ({ ...stored, club_department_id: null }), inDepartment],
    ["another context id", () => ({ ...stored, context_id: otherFileId }), context],
  ] as const) {
    test(`stays NOT_FOUND with ${why}`, async () => {
      const h = harness(c, { input: sent, context: ctx, readBack });
      await expect(c.executor.execute(h.job)).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(h.presigns()).toBe(1);
      expect(h.finalizes()).toBe(1);
    });
  }
});
