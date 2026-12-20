import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FINANCE_RECEIPT_ACTION_ID, formatFileUploadResult, runFileUpload } from "../src/commands/action-file-upload.ts";
import { PublicCliError } from "../src/errors.ts";
import type { ConnectorTool } from "../src/mcp/client.ts";

// finance-receipt-upload v1 § 3: the CLI keeps the requested target (entry or position) until the
// output and checks the job result's form and target id against it (Gegenlesen codex Runde 1 Bau, 4).
const UPLOAD_ID = "11111111-1111-4111-8111-111111111111";
const SOURCE_FILE_ID = "22222222-2222-4222-8222-222222222222";
const JOB_ID = "33333333-3333-4333-8333-333333333333";
const RECEIPT_FILE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const POSITION_ID = "2b2c2d2e-af10-4b2c-9d3e-abcdefabcdef";
const OTHER_POSITION_ID = "3c3d3e3f-bf20-4c3d-8e4f-bcdefabcdefa";
const ENTRY_ID = "4d4e4f40-cf30-4d4e-9f50-cdefabcdefab";
const OTHER_ENTRY_ID = "5e5f5051-df40-4e5f-8061-defabcdefabc";
const SCOPES = ["finance.write", "files.import", "files.write"];

const directory = mkdtempSync(join(tmpdir(), "comvenio-receipt-target-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));
const pdfPath = join(directory, "rechnung.pdf");
writeFileSync(pdfPath, "%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF\n");

function fakeClient(result: Record<string, unknown> | null) {
  return {
    async listTools(): Promise<ConnectorTool[]> {
      return ["cv_file_upload_start_write", "cv_file_upload_complete_write", "cv_job_status_read", "cv_finance_41_receipt_upload"].map((name) => ({ name }));
    },
    async callTool(name: string, arguments_: Record<string, unknown>): Promise<Record<string, unknown>> {
      if (name === "cv_file_upload_start_write") {
        return { upload_id: UPLOAD_ID, state: "pending", upload_url: "https://uploads.example.test/q?sig=1", required_headers: { "Content-Type": arguments_.mime_type }, file_id: null, rejection_code: null, expires_at: new Date(Date.now() + 900_000).toISOString() };
      }
      if (name === "cv_file_upload_complete_write") return { upload_id: UPLOAD_ID, state: "clean", file_id: SOURCE_FILE_ID, rejection_code: null };
      if (name === "cv_job_status_read") return { job_id: JOB_ID, state: "succeeded", error_code: null, result };
      throw new Error(`unexpected tool ${name}`);
    },
    async callAction(): Promise<Record<string, unknown>> {
      return { status: "queued", result: { job_id: JOB_ID, state: "queued", error_code: null } };
    },
  };
}

async function upload(input: Record<string, unknown>, result: Record<string, unknown> | null) {
  return runFileUpload({ path: pdfPath, input, action_id: FINANCE_RECEIPT_ACTION_ID, idempotency_key: "77777777-7777-4777-8777-777777777777" }, {
    client: fakeClient(result) as never,
    granted_scopes: SCOPES,
    fetch: (async () => new Response(null, { status: 200 })) as unknown as typeof fetch,
    sleep: async () => undefined,
    random: () => 0.5,
  });
}

const fileForm = (positionId: string) => ({ kind: "finance_receipt_file", position_id: positionId, file_id: RECEIPT_FILE_ID, size_bytes: 33 });
const entryForm = (entryId: string) => ({ kind: "finance_receipt", entry_id: entryId, file_id: RECEIPT_FILE_ID, size_bytes: 33 });

async function refusal(promise: Promise<unknown>): Promise<PublicCliError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PublicCliError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("receipt upload: the requested target decides the output", () => {
  test("position way: the matching file form is the result, the target travels with it", async () => {
    const result = await upload({ position_id: POSITION_ID }, fileForm(POSITION_ID));
    expect(result.result).toEqual(fileForm(POSITION_ID));
    expect(result.receipt_target).toEqual({ position_id: POSITION_ID });
    expect(formatFileUploadResult(result)).toContain(`Datei-ID ${RECEIPT_FILE_ID}`);
  });

  test("position way: the id is compared without case", async () => {
    const result = await upload({ position_id: POSITION_ID.toUpperCase() }, fileForm(POSITION_ID));
    expect(result.result).toEqual(fileForm(POSITION_ID));
  });

  for (const [name, answer] of [
    ["no result", null],
    ["the entry form", entryForm(ENTRY_ID)],
    ["the file form of another position", fileForm(OTHER_POSITION_ID)],
    ["a file form without file id", { ...fileForm(POSITION_ID), file_id: 5 }],
  ] as const) {
    test(`position way: ${name} ends with an error of its own, without entry or booking`, async () => {
      const error = await refusal(upload({ position_id: POSITION_ID }, answer as Record<string, unknown> | null));
      expect(error.code).toBe("OUTCOME_UNKNOWN");
      const text = `${error.message} ${String(error.detail)}`;
      expect(text).toContain(JOB_ID);
      expect(text).not.toContain("entry_show");
      expect(text).not.toMatch(/Buchung/u);
    });
  }

  test("entry way: the matching entry form stays as it is, with no extra field", async () => {
    const result = await upload({ entry_id: ENTRY_ID }, entryForm(ENTRY_ID));
    expect(result.result).toEqual(entryForm(ENTRY_ID));
    expect(Object.hasOwn(result, "receipt_target")).toBe(false);
    expect(formatFileUploadResult(result)).toContain(`Beleg angehängt: Buchung ${ENTRY_ID}, Datei-ID ${RECEIPT_FILE_ID}`);
  });

  for (const [name, answer] of [
    ["the file form", fileForm(POSITION_ID)],
    ["the entry form of another entry", entryForm(OTHER_ENTRY_ID)],
  ] as const) {
    test(`entry way: ${name} counts as no result (the output of § 1 is kept)`, async () => {
      const result = await upload({ entry_id: ENTRY_ID }, answer);
      expect(result.result).toBeNull();
      expect(formatFileUploadResult(result)).toContain("cai.finance.17.entry_show");
    });
  }

  test("the formatter: a position target without a matching result prints its own line", () => {
    for (const stored of [null, entryForm(ENTRY_ID), fileForm(OTHER_POSITION_ID)]) {
      const text = formatFileUploadResult({
        action_id: FINANCE_RECEIPT_ACTION_ID, receipt_target: { position_id: POSITION_ID },
        file: { filename: "rechnung.pdf" }, job: { job_id: JOB_ID }, result: stored, idempotency_key: "k",
      });
      expect(text).not.toContain("entry_show");
      expect(text).not.toMatch(/Buchung/u);
      expect(text).toContain("keine passende Datei-ID");
    }
  });
});
