import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import {
  ASYNC_JOB_RESULT_SCHEMA,
  FINANCE_RECEIPT_FILE_JOB_RESULT_SCHEMA,
  FINANCE_RECEIPT_JOB_RESULT_SCHEMA,
  createConnectorError,
  type JsonValue,
  type RequestContext,
} from "@comvenio/connector-contracts";
import { z } from "zod";

import { FILE_UPLOAD_ACTIONS, financeReceiptResult, formatFileUploadResult } from "../../../src/commands/action-file-upload.ts";
import { SnapshotFileAuthorization } from "../src/jobs/authorization.ts";
import type { JobExecutionContext } from "../src/jobs/executors.ts";
import { FINANCE_RECEIPT_UPLOAD_EXECUTOR } from "../src/jobs/finance-receipt-upload-executor.ts";
import { K14_ACTION_DEFINITIONS, K14_ACTION_SCHEMAS, createK14ToolSet } from "../src/tools/finance/index.ts";
import type { K14MutationRequest } from "../src/tools/finance/types.ts";
import { readReceiptPositionTarget } from "../src/tools/finance/receipt-upload.ts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";

// finance-receipt-upload v1: a receipt for a position before its entry exists (§ 2 to § 5).
// A2 (a file of plan A on an entry in plan B ends with 422 receipt_file_invalid, no entry) is a
// rule of the finance-service; this repository has no harness that runs against it. It is proven
// by the service's own test (tests/test_receipts.py, test_tc05_foreign_or_unfinished_files, case
// "another plan") and by the E445 simulation run of the contract (§ 6), not by a CLI test.
const ACTION = "cai.finance.41.receipt_upload" as const;
const MAX = 20_971_520;
const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const otherClubId = "11111111-1111-4111-8111-111111111111";
const positionId = "2b2c2d2e-af10-4b2c-9d3e-abcdefabcdef";
const otherPositionId = "12121212-1212-4212-8212-121212121212";
const entryId = "33333333-3333-4333-8333-333333333333";
const actorId = "44444444-4444-4444-8444-444444444444";
const planId = "55555555-5555-4555-8555-555555555555";
const sourceFileId = "66666666-6666-4666-8666-666666666666";
const uploadId = "99999999-9999-4999-8999-999999999999";
const receiptFileId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const departmentId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const otherDepartmentId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
// Hex in UUID form that z.string().uuid() rejects (version and variant digits).
const NOT_A_UUID = "11111111-1111-1111-1111-111111111111";
const pdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF\n");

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
const inDepartment: RequestContext = { ...context, department_id: departmentId };
const treasurer: CapabilitySnapshot = {
  member_id: actorId,
  subject_id: actorId,
  club_id: clubId,
  department_ids: [departmentId],
  permissions: { manage_finances: true },
  sources: [],
  capability_version: "test-1",
  generated_at: "2026-12-06T00:00:00Z",
  observed_at: "2026-12-06T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
};

const position = (extra: Record<string, JsonValue> = {}): JsonValue => ({
  id: positionId, club_id: clubId, finance_plan_id: planId, department_id: null, name: "Hallenmiete", ...extra,
});
const entry = (extra: Record<string, JsonValue> = {}): JsonValue => ({
  id: entryId, budget_position_id: positionId, club_id: clubId, finance_plan_id: planId, entry_number: 7,
  receipt_file_id: null, reversal_of_entry_id: null, ...extra,
});
const base = { club_id: clubId, source_file_id: sourceFileId, filename: "rechnung.pdf", content_type: "application/pdf", expected_size: pdf.byteLength } as const;
const positionInput = { ...base, position_id: positionId };
const entryInput = { ...base, entry_id: entryId };

function client(handler: (request: ComvenioApiRequest) => JsonValue): { client: ComvenioApiClient; calls: ComvenioApiRequest[] } {
  const calls: ComvenioApiRequest[] = [];
  return {
    calls,
    client: { timeout_ms: 15_000, async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> { calls.push(request); return handler(request) as T; } },
  };
}
function starter() {
  const started: K14MutationRequest[] = [];
  return {
    started,
    port: {
      supports: (actionId: string, operation: string) => actionId === ACTION && operation === "upload",
      async start(request: K14MutationRequest): Promise<JsonValue> {
        started.push(request);
        return { job_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", subject_id: actorId, club_id: clubId, tool_name: "cv_finance_41_receipt_upload", state: "queued", progress_percent: null, created_at: "2026-12-06T10:00:00Z", started_at: null, finished_at: null, expires_at: "2026-12-07T10:00:00Z", result_file_id: null, result: null, error_code: null } as unknown as JsonValue;
      },
    },
  };
}
const refused = (code: "PERMISSION_DENIED" | "NOT_FOUND") => () => {
  throw createConnectorError({ code, message: "refused", request_id: context.request_id, retryable: false });
};

// The position answers of A1 that must end before the connector file is consumed.
const A1_REFUSALS: { name: string; context: RequestContext; answer: (request: ComvenioApiRequest) => JsonValue; code: string }[] = [
  { name: "a position of another club", context, answer: () => position({ club_id: otherClubId }), code: "TENANT_MISMATCH" },
  { name: "a position without club", context, answer: () => position({ club_id: null }), code: "TENANT_MISMATCH" },
  { name: "another department", context: inDepartment, answer: () => position({ department_id: otherDepartmentId }), code: "TENANT_MISMATCH" },
  { name: "a club-wide position (department_id null)", context: inDepartment, answer: () => position({ department_id: null }), code: "TENANT_MISMATCH" },
  { name: "a position without the department_id field", context: inDepartment, answer: () => { const { department_id: _d, ...rest } = position() as Record<string, JsonValue>; return rest; }, code: "TENANT_MISMATCH" },
  { name: "a swapped position id", context, answer: () => position({ id: otherPositionId }), code: "UPSTREAM_UNAVAILABLE" },
  { name: "a refused read (403)", context, answer: refused("PERMISSION_DENIED"), code: "PERMISSION_DENIED" },
  { name: "a refused read (404)", context, answer: refused("NOT_FOUND"), code: "NOT_FOUND" },
];

describe("§ 2.1 input: exactly one of entry_id and position_id", () => {
  const schema = K14_ACTION_SCHEMAS[ACTION].input;

  test("position_id alone and entry_id alone are valid", () => {
    expect(schema.safeParse(positionInput).success).toBe(true);
    expect(schema.safeParse(entryInput).success).toBe(true);
  });

  test("both or neither are invalid", () => {
    expect(schema.safeParse({ ...base, entry_id: entryId, position_id: positionId }).success).toBe(false);
    expect(schema.safeParse(base).success).toBe(false);
  });

  test("position_id is a UUID", () => {
    expect(schema.safeParse({ ...base, position_id: "pos-1" }).success).toBe(false);
  });

  test("the action answers both or neither with VALIDATION_FAILED, before any read or job", async () => {
    for (const bad of [{ ...base, entry_id: entryId, position_id: positionId }, { ...base }]) {
      const { client: adapter, calls } = client(() => position());
      const jobs = starter();
      const finance = createK14ToolSet({ client: adapter, job_starter: jobs.port });
      await expect(finance.execute({ action_id: ACTION, input: bad, context, capability_snapshot: treasurer }))
        .rejects.toMatchObject({ code: "VALIDATION_FAILED" });
      expect(calls).toHaveLength(0);
      expect(jobs.started).toHaveLength(0);
    }
  });

  test("the help names both ways and the minimum CLI by its build identifier", () => {
    const help = z.toJSONSchema(schema, { io: "input" }) as { properties: Record<string, { description?: string }> };
    const forEntry = help.properties.entry_id!.description!;
    const forPosition = help.properties.position_id!.description!;
    expect(forEntry).toContain("position_id");
    expect(forPosition).toContain("entry_id");
    expect(forPosition).toContain("cai.finance.25.entry_correction");
    expect(forPosition).toContain("receipt_file_id");
    // The minimum CLI: a build that contains the commit of the CLI evaluation, as
    // `comvenio --version` shows it (0.1.0+<date>.<commit>).
    expect(forPosition).toContain("comvenio --version");
    expect(forPosition).toContain("0.1.0+<datum>.<commit>");
    expect(forPosition).toContain("6942324");
  });

  test("the definition names the position read as preflight", () => {
    const routes = K14_ACTION_DEFINITIONS[ACTION].operations.upload!.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template} ${r.purpose}`);
    expect(routes).toContain("GET finance /positions/{position_id} preflight");
  });
});

describe("§ 2.2 pre-check with position_id", () => {
  test("returns the position and the plan of the position", async () => {
    const { client: adapter, calls } = client(() => position());
    expect(await readReceiptPositionTarget(adapter, context, positionId)).toEqual({ position_id: positionId, plan_id: planId });
    expect(calls.map((c) => `${c.method} ${c.service} ${c.path}`)).toEqual([`GET finance /positions/${positionId}`]);
  });

  test("the id is compared without case, in every casing", async () => {
    const mixed = "2B2c2D2e-Af10-4B2c-9D3e-AbCdEfAbCdEf";
    for (const [answered, requested] of [
      [positionId.toUpperCase(), positionId],
      [mixed, positionId],
      [positionId, positionId.toUpperCase()],
      [positionId, mixed],
    ]) {
      const { client: adapter } = client(() => position({ id: answered! }));
      expect(await readReceiptPositionTarget(adapter, context, requested!)).toEqual({ position_id: requested!, plan_id: planId });
    }
  });

  test("in a department context the position of that department passes", async () => {
    const { client: adapter } = client(() => position({ department_id: departmentId }));
    expect(await readReceiptPositionTarget(adapter, inDepartment, positionId)).toEqual({ position_id: positionId, plan_id: planId });
  });

  for (const refusal of A1_REFUSALS) {
    test(`refuses ${refusal.name} with ${refusal.code}`, async () => {
      const { client: adapter } = client(refusal.answer);
      await expect(readReceiptPositionTarget(adapter, refusal.context, positionId)).rejects.toMatchObject({ code: refusal.code });
    });
  }

  // The last one is hex in UUID form, but no UUID for the input schema (variant digit 1).
  for (const plan of [null, "plan-2024", 42, NOT_A_UUID]) {
    test(`a plan that is not a UUID (${JSON.stringify(plan)}) ends with UPSTREAM_UNAVAILABLE`, async () => {
      const { client: adapter } = client(() => position({ finance_plan_id: plan }));
      await expect(readReceiptPositionTarget(adapter, context, positionId)).rejects.toMatchObject({
        code: "UPSTREAM_UNAVAILABLE", message: "Der Jahresplan der Position ist nicht feststellbar.",
      });
    });
  }

  test("at the call: a plan that is not a UUID starts no job", async () => {
    const { client: adapter } = client(() => position({ finance_plan_id: NOT_A_UUID }));
    const jobs = starter();
    const finance = createK14ToolSet({ client: adapter, job_starter: jobs.port });
    await expect(finance.execute({ action_id: ACTION, input: positionInput, context, capability_snapshot: treasurer }))
      .rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(jobs.started).toHaveLength(0);
  });

  test("at the call: reads the position, then starts the job with the validated input", async () => {
    const { client: adapter, calls } = client(() => position());
    const jobs = starter();
    const finance = createK14ToolSet({ client: adapter, job_starter: jobs.port });
    await finance.execute({ action_id: ACTION, input: positionInput, context, capability_snapshot: treasurer });
    expect(calls.map((c) => `${c.method} ${c.service} ${c.path}`)).toEqual([`GET finance /positions/${positionId}`]);
    expect(jobs.started).toHaveLength(1);
    expect(jobs.started[0]!.input).toEqual(positionInput);
  });

  for (const refusal of A1_REFUSALS) {
    test(`at the call: ${refusal.name} starts no job`, async () => {
      const { client: adapter } = client(refusal.answer);
      const jobs = starter();
      const finance = createK14ToolSet({ client: adapter, job_starter: jobs.port });
      const input = refusal.context.department_id ? { ...positionInput, department_id: departmentId } : positionInput;
      await expect(finance.execute({ action_id: ACTION, input, context: refusal.context, capability_snapshot: treasurer }))
        .rejects.toMatchObject({ code: refusal.code });
      expect(jobs.started).toHaveLength(0);
    });
  }
});

type HarnessOptions = {
  input?: Record<string, JsonValue>;
  context?: RequestContext;
  bytes?: Uint8Array;
  position?: (request: ComvenioApiRequest) => JsonValue;
  source?: Partial<{ club_id: string; purpose: string; mime_type: string; size_bytes: number }>;
  /** The fresh actor call (1-based) from which the grant counts as revoked. */
  revokeAt?: number;
  /** Club rights the real file authorization sees at the consumption (default: the finance right). */
  rights?: Record<string, boolean>;
  /** The entry the job reads (entry way). */
  entry?: JsonValue;
};

const authorization = (permissions: Record<string, boolean>) =>
  new SnapshotFileAuthorization(async () => ({ ...treasurer, permissions }));

function harness(options: HarnessOptions = {}) {
  const bytes = options.bytes ?? pdf;
  const sha = createHash("sha256").update(bytes).digest("hex");
  const jobContext = options.context ?? context;
  const calls: ComvenioApiRequest[] = [];
  const puts: string[] = [];
  let consumed = 0;
  let actors = 0;
  const api: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(request);
      if (request.method === "GET" && request.path === `/positions/${positionId}`) return (options.position ?? (() => position()))(request) as T;
      if (request.method === "GET" && request.path === `/entries/${entryId}`) return (options.entry ?? entry()) as T;
      if (request.path === "/files/presign-upload") {
        return { file_id: receiptFileId, object_key: "x", upload_url: "https://s3.test/put/receipt", headers: { "Content-Type": "application/pdf" } } as unknown as T;
      }
      if (request.path === `/files/${receiptFileId}/finalize`) return { ok: true, size_bytes: bytes.byteLength } as unknown as T;
      if (request.method === "PUT" && request.path === `/entries/${entryId}/receipt`) return entry({ receipt_file_id: receiptFileId }) as T;
      throw new Error(`unexpected ${request.method} ${request.path}`);
    },
  };
  const job = {
    record: { handle: { club_id: clubId, subject_id: actorId } },
    envelope: { input: options.input ?? positionInput, context: jobContext },
    async freshActor() {
      actors += 1;
      if (options.revokeAt !== undefined && actors >= options.revokeAt) {
        throw createConnectorError({ code: "AUTH_REQUIRED", message: "revoked", request_id: context.request_id, retryable: false });
      }
      return api;
    },
    files: {
      async consumeCleanUpload() {
        // The production file authorization, as the file service runs it before every consumption.
        await authorization(options.rights ?? { manage_finances: true })
          .reauthorize({ context: jobContext, action: "file_consume", purpose: "finance_receipt" });
        consumed += 1;
        return { object_key: "mcp-clean/x", size_bytes: bytes.byteLength, sha256: sha };
      },
    },
    file_metadata: {
      async getFile() {
        return { upload_id: uploadId, club_id: clubId, purpose: "finance_receipt", mime_type: "application/pdf", size_bytes: bytes.byteLength, ...options.source };
      },
    },
    objects: { async createPresignedDownload() { return { url: "https://quarantine.test/get/x", expires_at: "2026-12-06T12:00:00Z" }; } },
    fetch: async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push(url);
        return new Response(null, { status: 200 });
      }
      return new Response(bytes, { status: 200 });
    },
    async reportProgress() {},
  } as unknown as JobExecutionContext;
  return { job, calls, puts, consumed: () => consumed, effects: () => calls.filter((c) => c.method !== "GET").length + puts.length };
}

describe("§ 2.3 job with position_id", () => {
  test("stores the receipt in the plan of the position and attaches nothing", async () => {
    const h = harness();
    const output = await FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job);
    expect(h.consumed()).toBe(1);
    expect(h.calls.map((c) => `${c.method} ${c.service} ${c.path}`)).toEqual([
      `GET finance /positions/${positionId}`,
      "POST content /files/presign-upload",
      `POST content /files/${receiptFileId}/finalize`,
    ]);
    expect(h.calls.some((c) => c.method === "PUT" && c.path.includes("/receipt"))).toBe(false);
    expect(h.calls[1]!.body).toEqual({
      club_id: clubId, filename: "rechnung.pdf", content_type: "application/pdf", visibility: "private",
      context_type: "finance_receipt", context_id: planId, expected_size: pdf.byteLength,
    });
    expect(h.calls.map((c) => c.redirect)).toEqual([undefined, "manual", "manual"]);
    expect(h.puts).toEqual(["https://s3.test/put/receipt"]);
    expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.projectResult!(output)).toEqual({
      kind: "finance_receipt_file", position_id: positionId, file_id: receiptFileId, size_bytes: pdf.byteLength,
    });
  });

  for (const refusal of A1_REFUSALS) {
    test(`A1 in the job: ${refusal.name} ends before the file is consumed`, async () => {
      const h = harness({ context: refusal.context, position: refusal.answer });
      await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: refusal.code });
      expect(h.consumed()).toBe(0);
      expect(h.effects()).toBe(0);
    });
  }

  test("a plan that is not a UUID ends the job before the file is consumed", async () => {
    for (const plan of ["x", NOT_A_UUID]) {
      const h = harness({ position: () => position({ finance_plan_id: plan }) });
      await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
      expect(h.consumed()).toBe(0);
      expect(h.effects()).toBe(0);
    }
  });
});

// A5: the job checks of § 1 hold on both ways.
const WAYS = [
  { way: "position_id", input: positionInput as Record<string, JsonValue> },
  { way: "entry_id", input: entryInput as Record<string, JsonValue> },
];

describe("A5: source file, grant and finance right, per way", () => {
  for (const { way, input } of WAYS) {
    test(`${way}: a source file of another club is refused before it is consumed`, async () => {
      const h = harness({ input, source: { club_id: otherClubId } });
      await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
      expect(h.consumed()).toBe(0);
      expect(h.calls).toHaveLength(0);
    });

    test(`${way}: a source file with another purpose is refused`, async () => {
      const h = harness({ input, source: { purpose: "club_file" } });
      await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
      expect(h.consumed()).toBe(0);
    });

    test(`${way}: another type or size is refused`, async () => {
      for (const source of [{ mime_type: "image/png" }, { size_bytes: pdf.byteLength + 1 }]) {
        const h = harness({ input, source });
        await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
        expect(h.consumed()).toBe(0);
      }
    });

    test(`${way}: a grant revoked between call and job ends the job before the next side effect`, async () => {
      // 1: pre-check read, 2: consumption, 3: presign. Revoked at each of them, nothing after it happens.
      for (const revokeAt of [1, 2, 3]) {
        const h = harness({ input, revokeAt });
        await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
        expect(h.consumed()).toBe(revokeAt >= 3 ? 1 : 0);
        expect(h.effects()).toBe(0);
      }
    });

    test(`${way}: a finance right present at the call and withdrawn before the consumption is refused by the real file authorization`, async () => {
      // At the call the treasurer holds the finance right: the action starts the job.
      const { client: adapter } = client((request) => request.path.startsWith("/entries/") ? entry() : position());
      const jobs = starter();
      await createK14ToolSet({ client: adapter, job_starter: jobs.port })
        .execute({ action_id: ACTION, input, context, capability_snapshot: treasurer });
      expect(jobs.started).toHaveLength(1);
      // The same file authorization opens the consumption while the right is there ...
      await expect(authorization({ manage_finances: true }).reauthorize({ context, action: "file_consume", purpose: "finance_receipt" }))
        .resolves.toEqual({ capability_version: "test-1" });
      // ... and refuses it once the right is gone: the file stays unconsumed, nothing is written.
      const h = harness({ input, rights: {} });
      await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      expect(h.consumed()).toBe(0);
      expect(h.effects()).toBe(0);
      expect(h.calls.filter((c) => c.method !== "GET")).toEqual([]);
    });
  }

  test("position_id: a department changed between call and job ends before the file is consumed", async () => {
    // At the call the position belonged to the department of the context.
    const { client: adapter } = client(() => position({ department_id: departmentId }));
    const jobs = starter();
    await createK14ToolSet({ client: adapter, job_starter: jobs.port })
      .execute({ action_id: ACTION, input: { ...positionInput, department_id: departmentId }, context: inDepartment, capability_snapshot: treasurer });
    expect(jobs.started).toHaveLength(1);
    const h = harness({ input: { ...positionInput, department_id: departmentId }, context: inDepartment, position: () => position({ department_id: otherDepartmentId }) });
    await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(h.consumed()).toBe(0);
    expect(h.effects()).toBe(0);
  });

  test("entry_id: a department of the position changed between call and job ends before the file is consumed", async () => {
    // At the call the entry's position belonged to the department of the context.
    const { client: adapter } = client((request) => request.path.startsWith("/entries/") ? entry() : position({ department_id: departmentId }));
    const jobs = starter();
    await createK14ToolSet({ client: adapter, job_starter: jobs.port })
      .execute({ action_id: ACTION, input: { ...entryInput, department_id: departmentId }, context: inDepartment, capability_snapshot: treasurer });
    expect(jobs.started).toHaveLength(1);
    const h = harness({ input: { ...entryInput, department_id: departmentId }, context: inDepartment, position: () => position({ department_id: otherDepartmentId }) });
    await expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(h.calls.map((c) => c.path)).toEqual([`/entries/${entryId}`, `/positions/${positionId}`]);
    expect(h.consumed()).toBe(0);
    expect(h.effects()).toBe(0);
  });
});

describe("§ 2.4 job result: separate strict form", () => {
  const fileResult = { kind: "finance_receipt_file", position_id: positionId, file_id: receiptFileId, size_bytes: 1 } as const;
  const entryResult = { kind: "finance_receipt", entry_id: entryId, file_id: receiptFileId, size_bytes: 1 } as const;

  test("the new form has exactly kind, position_id, file_id and size_bytes", () => {
    expect(FINANCE_RECEIPT_FILE_JOB_RESULT_SCHEMA.parse(fileResult)).toEqual(fileResult);
    expect(Object.keys(FINANCE_RECEIPT_FILE_JOB_RESULT_SCHEMA.shape).sort()).toEqual(["file_id", "kind", "position_id", "size_bytes"]);
    expect(ASYNC_JOB_RESULT_SCHEMA.safeParse(fileResult).success).toBe(true);
  });

  test("A4: plan, file name or other fields never pass in either form", () => {
    for (const extra of [{ plan_id: planId }, { finance_plan_id: planId }, { filename: "rechnung.pdf" }, { entry_id: entryId }]) {
      expect(FINANCE_RECEIPT_FILE_JOB_RESULT_SCHEMA.safeParse({ ...fileResult, ...extra }).success).toBe(false);
      expect(ASYNC_JOB_RESULT_SCHEMA.safeParse({ ...fileResult, ...extra }).success).toBe(false);
    }
    for (const extra of [{ plan_id: planId }, { filename: "rechnung.pdf" }, { position_id: positionId }]) {
      expect(ASYNC_JOB_RESULT_SCHEMA.safeParse({ ...entryResult, ...extra }).success).toBe(false);
    }
  });

  test("A3: the form of § 1 stays exactly as it is", () => {
    const uuidJson = {
      type: "string",
      format: "uuid",
      pattern: "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$",
    };
    expect(z.toJSONSchema(FINANCE_RECEIPT_JOB_RESULT_SCHEMA) as unknown).toEqual({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        kind: { type: "string", const: "finance_receipt" },
        entry_id: uuidJson,
        file_id: uuidJson,
        size_bytes: { type: "integer", exclusiveMinimum: 0, maximum: MAX },
      },
      required: ["kind", "entry_id", "file_id", "size_bytes"],
      additionalProperties: false,
    });
    expect(ASYNC_JOB_RESULT_SCHEMA.safeParse({ ...entryResult, entry_id: null }).success).toBe(false);
  });

  test("A3/A4: the projections carry exactly the fields of their form", async () => {
    const position = harness();
    const fromPosition = FINANCE_RECEIPT_UPLOAD_EXECUTOR.projectResult!(await FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(position.job)) as unknown as Record<string, unknown>;
    expect(Object.keys(fromPosition).sort()).toEqual(["file_id", "kind", "position_id", "size_bytes"]);
    const byEntry = harness({ input: entryInput });
    const fromEntry = FINANCE_RECEIPT_UPLOAD_EXECUTOR.projectResult!(await FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(byEntry.job)) as unknown as Record<string, unknown>;
    expect(Object.keys(fromEntry).sort()).toEqual(["entry_id", "file_id", "kind", "size_bytes"]);
    expect(byEntry.calls.map((c) => `${c.method} ${c.path}`)).toContain(`PUT /entries/${entryId}/receipt`);
  });

  test("a stored result of an old job keeps its form", () => {
    const stored = { entry_id: entryId, file_id: receiptFileId, size_bytes: 5 };
    expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.projectResult!(stored)).toEqual({ kind: "finance_receipt", ...stored });
  });
});

describe("A6: size bounds on both ways", () => {
  const schema = K14_ACTION_SCHEMAS[ACTION].input;
  for (const { way, input } of WAYS) {
    test(`${way}: 1 byte and exactly ${MAX} bytes are accepted, one more and 0 are refused`, () => {
      expect(schema.safeParse({ ...input, expected_size: 1 }).success).toBe(true);
      expect(schema.safeParse({ ...input, expected_size: MAX }).success).toBe(true);
      expect(schema.safeParse({ ...input, expected_size: MAX + 1 }).success).toBe(false);
      expect(schema.safeParse({ ...input, expected_size: 0 }).success).toBe(false);
    });

    test(`${way}: a 1-byte receipt runs through the job`, async () => {
      const one = new Uint8Array([0x25]);
      const h = harness({ input: { ...input, expected_size: 1 }, bytes: one });
      const result = FINANCE_RECEIPT_UPLOAD_EXECUTOR.projectResult!(await FINANCE_RECEIPT_UPLOAD_EXECUTOR.execute(h.job));
      expect(result).toMatchObject({ size_bytes: 1 });
    });
  }

  test("both result forms take 1 and the maximum, not one more", () => {
    for (const form of [
      { schema: FINANCE_RECEIPT_FILE_JOB_RESULT_SCHEMA, value: { kind: "finance_receipt_file", position_id: positionId, file_id: receiptFileId } },
      { schema: FINANCE_RECEIPT_JOB_RESULT_SCHEMA, value: { kind: "finance_receipt", entry_id: entryId, file_id: receiptFileId } },
    ] as const) {
      expect((form.schema as z.ZodType).safeParse({ ...form.value, size_bytes: 1 }).success).toBe(true);
      expect((form.schema as z.ZodType).safeParse({ ...form.value, size_bytes: MAX }).success).toBe(true);
      expect((form.schema as z.ZodType).safeParse({ ...form.value, size_bytes: MAX + 1 }).success).toBe(false);
    }
  });
});

describe("§ 3 CLI", () => {
  const fileResult = { kind: "finance_receipt_file", position_id: positionId, file_id: receiptFileId, size_bytes: pdf.byteLength };

  test("reads the new form from the job", () => {
    expect(financeReceiptResult({ result: fileResult }) as unknown).toEqual(fileResult);
    expect(financeReceiptResult({ result: { ...fileResult, position_id: 5 } })).toBeNull();
  });

  test("prints the file id and the follow-up step, without an entry", () => {
    const text = formatFileUploadResult({ action_id: ACTION, file: { filename: "rechnung.pdf", content_type: "application/pdf", size_bytes: 33 }, job: { job_id: "j", state: "succeeded" }, result: fileResult, idempotency_key: "k" });
    expect(text).toContain(`Datei-ID ${receiptFileId}`);
    expect(text).toContain("cai.finance.25.entry_correction");
    expect(text).toContain("\"operation\":\"entry_create\"");
    expect(text).toContain(`"position_id":"${positionId}"`);
    expect(text).toContain(`"receipt_file_id":"${receiptFileId}"`);
    expect(text).toContain("money_account_id");
    expect(text).not.toContain("Buchung 3");
    expect(text).not.toContain("entry_show");
    expect(text).not.toContain("angehängt");
  });

  test("the output for entry_id stays as it is", () => {
    const result = { kind: "finance_receipt", entry_id: entryId, file_id: receiptFileId, size_bytes: 33 };
    expect(formatFileUploadResult({ action_id: ACTION, file: { filename: "rechnung.pdf", content_type: "application/pdf", size_bytes: 33 }, job: { job_id: "j", state: "succeeded" }, result, idempotency_key: "k" })).toBe([
      "Hochgeladen: rechnung.pdf (application/pdf, 33 Bytes)",
      "Hintergrundauftrag: j — succeeded",
      `Beleg angehängt: Buchung ${entryId}, Datei-ID ${receiptFileId}`,
      "Idempotenzschlüssel: k",
    ].join("\n"));
  });

  test("while the job runs, the position way speaks of the position, not of an entry", () => {
    const target = FILE_UPLOAD_ACTIONS[ACTION]!;
    const forPosition = target.for_input?.({ position_id: positionId });
    expect(forPosition?.step).not.toContain("Buchung");
    expect(forPosition?.check).not.toContain("entry_show");
    expect(target.for_input?.({ entry_id: entryId }) ?? {}).toEqual({});
  });
});
