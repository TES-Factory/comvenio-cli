import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { ASYNC_JOB_RESULT_SCHEMA, createConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

import { FILE_UPLOAD_ACTIONS, financeReceiptResult, formatFileUploadResult } from "../../../src/commands/action-file-upload.ts";
import { SnapshotFileAuthorization } from "../src/jobs/authorization.ts";
import type { JobExecutionContext } from "../src/jobs/executors.ts";
import { FINANCE_RECEIPT_UPLOAD_EXECUTOR } from "../src/jobs/finance-receipt-upload-executor.ts";
import { K14_ACTION_DEFINITIONS, K14_ACTION_SCHEMAS, createK14ToolSet } from "../src/tools/finance/index.ts";
import type { K14MutationRequest } from "../src/tools/finance/types.ts";
import { readReceiptTarget } from "../src/tools/finance/receipt-upload.ts";

// Receipt for a booking entry over the CLI (Vereinsjahr-Simulation R2).
const ACTION = "cai.finance.41.receipt_upload" as const;
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const positionId = "22222222-2222-4222-8222-222222222222";
const entryId = "33333333-3333-4333-8333-333333333333";
const actorId = "44444444-4444-4444-8444-444444444444";
const planId = "55555555-5555-4555-8555-555555555555";
const sourceFileId = "66666666-6666-4666-8666-666666666666";
const uploadId = "99999999-9999-4999-8999-999999999999";
const receiptFileId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const pdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF\n");
const pdfSha = createHash("sha256").update(pdf).digest("hex");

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
const snapshot = (permissions: Record<string, boolean>): CapabilitySnapshot => ({
  member_id: actorId,
  subject_id: actorId,
  club_id: clubId,
  department_ids: [],
  permissions,
  sources: [],
  capability_version: "test-1",
  generated_at: "2026-12-06T00:00:00Z",
  observed_at: "2026-12-06T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
});
// A treasurer: the finance right, not the general file right.
const treasurer = snapshot({ manage_finances: true });

const entry = (extra: Record<string, JsonValue> = {}): JsonValue => ({
  id: entryId, budget_position_id: positionId, club_id: clubId, finance_plan_id: planId, entry_number: 7,
  description: "Hallenmiete", revenue_cents: null, expense_cents: 12_000, booking_date: "2026-03-01",
  receipt_file_id: null, reversal_of_entry_id: null, source_type: "MANUAL", created_at: "2026-03-01T09:00:00Z", ...extra,
});
const input = { club_id: clubId, entry_id: entryId, source_file_id: sourceFileId, filename: "rechnung.pdf", content_type: "application/pdf", expected_size: pdf.byteLength };

function client(handler: (request: ComvenioApiRequest) => JsonValue): { client: ComvenioApiClient; calls: ComvenioApiRequest[] } {
  const calls: ComvenioApiRequest[] = [];
  return {
    calls,
    client: { timeout_ms: 15_000, async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> { calls.push(request); return handler(request) as T; } },
  };
}
function starter(supported = true) {
  const started: K14MutationRequest[] = [];
  return {
    started,
    port: {
      supports: (actionId: string, operation: string) => supported && actionId === ACTION && operation === "upload",
      async start(request: K14MutationRequest): Promise<JsonValue> {
        started.push(request);
        return { job_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", subject_id: actorId, club_id: clubId, tool_name: "cv_finance_41_receipt_upload", state: "queued", progress_percent: null, created_at: "2026-12-06T10:00:00Z", started_at: null, finished_at: null, expires_at: "2026-12-07T10:00:00Z", result_file_id: null, result: null, error_code: null } as unknown as JsonValue;
      },
    },
  };
}

describe("cai.finance.41.receipt_upload: definition", () => {
  test("a job with the finance and file scopes, opened by the finance right", () => {
    const operation = K14_ACTION_DEFINITIONS[ACTION].operations.upload!;
    expect(operation.execution_gate).toBe("job");
    expect([...operation.required_scopes].sort()).toEqual(["files.import", "files.write", "finance.write"]);
    expect([...FINANCE_RECEIPT_UPLOAD_EXECUTOR.required_scopes].sort()).toEqual([...operation.required_scopes].sort());
    expect(operation.permission_policy.any_of).toEqual(["manage_finances", "manage_club_settings"]);
    expect(operation.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template}`)).toEqual([
      "GET finance /entries/{entry_id}",
      "GET finance /positions/{budget_position_id}",
      // finance-receipt-upload v1 § 2.2: the position read of the position way.
      "GET finance /positions/{position_id}",
      "POST content /files/presign-upload",
      "POST content /files/{file_id}/finalize",
      // B-2026-12-20-8-01: the read-back of the job's own file after a finalize 404.
      "GET content /files/{file_id}",
      "PUT finance /entries/{entry_id}/receipt",
    ]);
  });

  test("takes PDF, JPEG, PNG or WebP up to 20 MB", () => {
    const schema = K14_ACTION_SCHEMAS[ACTION].input;
    expect(schema.safeParse(input).success).toBe(true);
    expect(schema.safeParse({ ...input, content_type: "image/webp" }).success).toBe(true);
    expect(schema.safeParse({ ...input, content_type: "text/plain" }).success).toBe(false);
    expect(schema.safeParse({ ...input, expected_size: 20 * 1024 * 1024 + 1 }).success).toBe(false);
    expect(schema.safeParse({ ...input, receipt_file_id: receiptFileId }).success).toBe(false);
  });

  test("the CLI uploads with the receipt purpose and the 20 MB limit", () => {
    const target = FILE_UPLOAD_ACTIONS[ACTION];
    expect(target?.purpose).toBe("finance_receipt");
    expect(target?.max_bytes).toBe(20 * 1024 * 1024);
    expect(target?.scopes).toEqual(["finance.write", "files.import", "files.write"]);
  });
});

describe("cai.finance.41.receipt_upload: start", () => {
  test("hidden without a background executor, visible with one", () => {
    const { client: adapter } = client(() => null);
    const without = createK14ToolSet({ client: adapter });
    const visible = (set: ReturnType<typeof createK14ToolSet>) =>
      set.listVisible({ context, capability_snapshot: treasurer }).some((definition) => definition.action_id === ACTION);
    expect(visible(without)).toBe(false);
    expect(visible(createK14ToolSet({ client: adapter, job_starter: starter(false).port }))).toBe(false);
    expect(visible(createK14ToolSet({ client: adapter, job_starter: starter().port }))).toBe(true);
  });

  test("reads the entry, then starts the job with the validated input", async () => {
    const { client: adapter, calls } = client(() => entry());
    const jobs = starter();
    const finance = createK14ToolSet({ client: adapter, job_starter: jobs.port });
    const result = await finance.execute({ action_id: ACTION, input, context, capability_snapshot: treasurer });
    expect(calls.map((c) => `${c.method} ${c.service} ${c.path}`)).toEqual([`GET finance /entries/${entryId}`]);
    expect(jobs.started).toHaveLength(1);
    expect(jobs.started[0]!.operation.operation).toBe("upload");
    expect(jobs.started[0]!.input).toEqual(input);
    expect(result).toMatchObject({ action_id: ACTION, status: "completed", result: { state: "queued" } });
  });

  test("an entry with a receipt is refused with the service's code, no job starts", async () => {
    const { client: adapter } = client(() => entry({ receipt_file_id: receiptFileId }));
    const jobs = starter();
    const finance = createK14ToolSet({ client: adapter, job_starter: jobs.port });
    await expect(finance.execute({ action_id: ACTION, input, context, capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "CONFLICT", detail: "receipt_already_set" });
    expect(jobs.started).toHaveLength(0);
  });

  test("a reversal is refused, no job starts", async () => {
    const { client: adapter } = client(() => entry({ reversal_of_entry_id: positionId }));
    const jobs = starter();
    const finance = createK14ToolSet({ client: adapter, job_starter: jobs.port });
    await expect(finance.execute({ action_id: ACTION, input, context, capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "CONFLICT", detail: "entry_reversal_fixed" });
    expect(jobs.started).toHaveLength(0);
  });

  test("an entry of another club is refused, no job starts", async () => {
    const { client: adapter } = client(() => entry({ club_id: otherClubId }));
    const jobs = starter();
    const finance = createK14ToolSet({ client: adapter, job_starter: jobs.port });
    await expect(finance.execute({ action_id: ACTION, input, context, capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(jobs.started).toHaveLength(0);
  });

  test("without the finance right the action is not allowed", async () => {
    const { client: adapter, calls } = client(() => entry());
    const jobs = starter();
    const finance = createK14ToolSet({ client: adapter, job_starter: jobs.port });
    await expect(finance.execute({ action_id: ACTION, input, context, capability_snapshot: snapshot({ write_files: true }) }))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(calls).toHaveLength(0);
    expect(jobs.started).toHaveLength(0);
  });
});

describe("cai.finance.41.receipt_upload: department boundary", () => {
  const departmentId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const otherDepartmentId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const inDepartment: RequestContext = { ...context, department_id: departmentId };
  const answers = (positionDepartment: string | null) => (request: ComvenioApiRequest): JsonValue =>
    request.path === `/entries/${entryId}`
      ? entry()
      : { id: positionId, finance_plan_id: planId, club_id: clubId, department_id: positionDepartment };

  test("in a department context the position decides, even when the entry names its plan", async () => {
    const { client: adapter, calls } = client(answers(departmentId));
    expect(await readReceiptTarget(adapter, inDepartment, entryId)).toEqual({ entry_id: entryId, plan_id: planId });
    expect(calls.map((c) => c.path)).toEqual([`/entries/${entryId}`, `/positions/${positionId}`]);
  });

  test("an entry whose position belongs to another department is refused", async () => {
    const { client: adapter } = client(answers(otherDepartmentId));
    await expect(readReceiptTarget(adapter, inDepartment, entryId)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });

  test("a club-wide position lies outside a department context", async () => {
    const { client: adapter } = client(answers(null));
    await expect(readReceiptTarget(adapter, inDepartment, entryId)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
  });

  test("club-wide, an entry with its plan needs no position read", async () => {
    const { client: adapter, calls } = client(answers(otherDepartmentId));
    expect(await readReceiptTarget(adapter, context, entryId)).toEqual({ entry_id: entryId, plan_id: planId });
    expect(calls.map((c) => c.path)).toEqual([`/entries/${entryId}`]);
  });
});

describe("connector file authorization for receipts", () => {
  const authorization = (permissions: Record<string, boolean>) => new SnapshotFileAuthorization(async () => snapshot(permissions));

  test("the finance right opens upload and consumption of a receipt", async () => {
    for (const action of ["upload_start", "upload_complete", "file_consume"] as const) {
      await expect(authorization({ manage_finances: true }).reauthorize({ context, action, purpose: "finance_receipt" }))
        .resolves.toEqual({ capability_version: "test-1" });
    }
  });

  test("the finance right opens no other file purpose", async () => {
    await expect(authorization({ manage_finances: true }).reauthorize({ context, action: "upload_start", purpose: "club_file" }))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  test("the file right alone does not open a receipt", async () => {
    await expect(authorization({ write_files: true }).reauthorize({ context, action: "upload_start", purpose: "finance_receipt" }))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });
});

function harness(options: { purpose?: string; entry?: JsonValue; attachFails?: boolean } = {}) {
  const calls: ComvenioApiRequest[] = [];
  const puts: string[] = [];
  const putRedirects: (RequestInit["redirect"] | undefined)[] = [];
  let consumed = 0;
  const api: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(request);
      if (request.method === "GET" && request.path === `/entries/${entryId}`) return (options.entry ?? entry()) as T;
      if (request.path === "/files/presign-upload") {
        return { file_id: receiptFileId, object_key: "x", upload_url: "https://s3.test/put/receipt", headers: { "Content-Type": "application/pdf" } } as unknown as T;
      }
      if (request.path === `/files/${receiptFileId}/finalize`) return { ok: true, size_bytes: pdf.byteLength } as unknown as T;
      if (request.method === "PUT" && request.path === `/entries/${entryId}/receipt`) {
        if (options.attachFails) throw createConnectorError({ code: "CONFLICT", message: "x", detail: "receipt_already_set", request_id: context.request_id, retryable: false });
        return entry({ receipt_file_id: receiptFileId }) as T;
      }
      throw new Error(`unexpected ${request.method} ${request.path}`);
    },
  };
  const job = {
    record: { handle: { club_id: clubId, subject_id: actorId } },
    envelope: { input, context },
    async freshActor() { return api; },
    files: {
      async consumeCleanUpload() {
        consumed += 1;
        return { object_key: "mcp-clean/x", size_bytes: pdf.byteLength, sha256: pdfSha };
      },
    },
    file_metadata: {
      async getFile() {
        return { upload_id: uploadId, club_id: clubId, purpose: options.purpose ?? "finance_receipt", mime_type: "application/pdf", size_bytes: pdf.byteLength };
      },
    },
    objects: { async createPresignedDownload() { return { url: "https://quarantine.test/get/x", expires_at: "2026-12-06T12:00:00Z" }; } },
    fetch: async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push(url);
        putRedirects.push(init.redirect);
        return new Response(null, { status: 200 });
      }
      return new Response(pdf, { status: 200 });
    },
    async reportProgress() {},
  } as unknown as JobExecutionContext;
  return { job, calls, puts, putRedirects, consumed: () => consumed };
}

describe("cai.finance.41.receipt_upload: job", () => {
  test("stores the receipt in the plan of the entry and attaches it", async () => {
    const h = harness();
    const output = await FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job);
    expect(h.consumed()).toBe(1);
    expect(h.calls.map((c) => `${c.method} ${c.service} ${c.path}`)).toEqual([
      `GET finance /entries/${entryId}`,
      "POST content /files/presign-upload",
      `POST content /files/${receiptFileId}/finalize`,
      `PUT finance /entries/${entryId}/receipt`,
    ]);
    expect(h.calls[1]!.body).toEqual({
      club_id: clubId, filename: "rechnung.pdf", content_type: "application/pdf", visibility: "private",
      context_type: "finance_receipt", context_id: planId, expected_size: pdf.byteLength,
    });
    expect(h.calls[3]!.body).toEqual({ receipt_file_id: receiptFileId });
    // A redirect after a sent write would send it a second time (Gegenlesen 455a784d, 5): the
    // three writes of the job follow none, the read of the entry may.
    expect(h.calls.map((c) => c.redirect)).toEqual([undefined, "manual", "manual", "manual"]);
    expect(h.puts).toEqual(["https://s3.test/put/receipt"]);
    // The bytes go to the signed address only: a redirect would send them on (Gegenlesen 649702f4, 3).
    expect(h.putRedirects).toEqual(["manual"]);
    const result = FINANCE_RECEIPT_UPLOAD_EXECUTOR.projectResult!(output);
    expect(result).toEqual({ kind: "finance_receipt", entry_id: entryId, file_id: receiptFileId, size_bytes: pdf.byteLength });
    expect(ASYNC_JOB_RESULT_SCHEMA.safeParse(result).success).toBe(true);
    expect(financeReceiptResult({ result }) as unknown).toEqual(result);
    expect(formatFileUploadResult({ action_id: ACTION, file: { filename: "rechnung.pdf" }, job: {}, result, idempotency_key: "k" }))
      .toContain(`Beleg angehängt: Buchung ${entryId}, Datei-ID ${receiptFileId}`);
  });

  test("an entry without its plan takes the plan from its position", async () => {
    const h = harness({ entry: entry({ finance_plan_id: null }) });
    const original = h.job.freshActor;
    const api = await original();
    h.job.freshActor = async () => ({
      timeout_ms: 15_000,
      async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
        if (request.path === `/positions/${positionId}`) {
          h.calls.push(request);
          return { id: positionId, finance_plan_id: planId, club_id: clubId, department_id: null } as unknown as T;
        }
        return api.request<T>(request);
      },
    });
    await FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job);
    expect(h.calls[1]!.path).toBe(`/positions/${positionId}`);
    expect(h.calls[2]!.body).toMatchObject({ context_id: planId });
  });

  test("an entry that got a receipt meanwhile ends the job before the file is used", async () => {
    const h = harness({ entry: entry({ receipt_file_id: receiptFileId }) });
    await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.consumed()).toBe(0);
  });

  test("a file not uploaded as a receipt is refused before it is used", async () => {
    const h = harness({ purpose: "club_file" });
    await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(h.consumed()).toBe(0);
    expect(h.calls).toHaveLength(0);
  });

  test("a refused attachment fails the job", async () => {
    const h = harness({ attachFails: true });
    await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
