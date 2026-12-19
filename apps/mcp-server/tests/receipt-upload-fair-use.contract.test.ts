// Receipts have their own fair-use bucket (DEV 2026-12-19): under import_export (3 per hour)
// a treasurer needed more than 60 hours for 200 receipts of one year.
import { describe, expect, test } from "bun:test";
import { bundledRateLimitConfig } from "../src/jobs/fair-use.ts";
import { FINANCE_RECEIPT_UPLOAD_EXECUTOR } from "../src/jobs/finance-receipt-upload-executor.ts";
import { DATA_UPLOAD_EXECUTOR } from "../src/jobs/data-upload-executor.ts";

describe("fair use of receipt uploads", () => {
  const policies = bundledRateLimitConfig().policies;
  const policy = (bucket: string) => policies.find((p) => p.bucket === bucket);

  test("the receipt upload uses the bucket receipt_upload", () => {
    expect(FINANCE_RECEIPT_UPLOAD_EXECUTOR.fair_use_bucket).toBe("receipt_upload");
  });

  test("receipt_upload allows 120 per hour per person and club", () => {
    expect(policy("receipt_upload")).toEqual({
      bucket: "receipt_upload", limit: 120, window_seconds: 3600, key_dimensions: ["subject_id", "club_id"],
    });
  });

  test("imports and exports keep 3 per hour", () => {
    expect(DATA_UPLOAD_EXECUTOR.fair_use_bucket).toBe("import_export");
    expect(policy("import_export")?.limit).toBe(3);
    expect(policy("import_export")?.window_seconds).toBe(3600);
  });
});
