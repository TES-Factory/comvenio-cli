import { z } from "zod";

const uuid = z.string().uuid();
const instant = z.string().datetime({ offset: true });
const toolName = z.string().trim().min(1).max(200).regex(/^[a-z0-9_.:-]+$/u);
const jobErrorCode = z.enum([
  "CONFIG_INVALID",
  "AUTH_REQUIRED",
  "AUTH_TEMPORARILY_UNAVAILABLE",
  "SCOPE_REQUIRED",
  "CLUB_SELECTION_REQUIRED",
  "PERMISSION_DENIED",
  "TENANT_MISMATCH",
  "COMMUNITY_NOT_IN_CLUB",
  "VALIDATION_FAILED",
  "CONFIRMATION_REQUIRED",
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_MISMATCH",
  "CONFLICT",
  "RATE_LIMITED",
  "UPSTREAM_TIMEOUT",
  "UPSTREAM_UNAVAILABLE",
  "NOT_FOUND",
  // A write that was sent and never answered (types.ts JobErrorCode).
  "OUTCOME_UNKNOWN",
]);

export const JOB_STATE_SCHEMA = z.enum([
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "expired",
]);

/**
 * Minimal, non-secret result of a finished job. Discriminated by `kind`;
 * never carries object keys, URLs or hashes.
 */
export const DATASHARE_FILE_JOB_RESULT_SCHEMA = z.object({
  kind: z.literal("datashare_file"),
  file_id: uuid,
  filename: z.string().trim().min(1).max(255),
  content_type: z.string().max(255).regex(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/iu),
  size_bytes: z.number().int().positive(),
}).strict();

/** Club font uploaded and registered for the design contract (homepage-generator 18). */
export const CLUB_FONT_JOB_RESULT_SCHEMA = z.object({
  kind: z.literal("club_font"),
  font_id: uuid,
  family: z.string().trim().min(1).max(64),
  format: z.enum(["woff2", "ttf"]),
  size_bytes: z.number().int().positive().max(2_097_152),
  // event-seite-geruest v4 § 5, E10: a file with its cut joined the family font_id.
  file_id: uuid.optional(),
  weight: z.number().int().min(100).max(900).optional(),
  style: z.enum(["normal", "italic"]).optional(),
}).strict();

/** Header image of the own public profile (task a9cc471d); at most 10 MB. */
export const PROFILE_HEADER_JOB_RESULT_SCHEMA = z.object({
  kind: z.literal("profile_header"),
  file_id: uuid,
  size_bytes: z.number().int().positive().max(10_485_760),
}).strict();

/** Receipt attached to a booking entry (cai.finance.41.receipt_upload); at most 20 MB. */
export const FINANCE_RECEIPT_JOB_RESULT_SCHEMA = z.object({
  kind: z.literal("finance_receipt"),
  entry_id: uuid,
  file_id: uuid,
  size_bytes: z.number().int().positive().max(20_971_520),
}).strict();

/**
 * Receipt stored for a budget position before its entry exists (cai.finance.41.receipt_upload
 * with position_id, finance-receipt-upload v1 § 2.4); at most 20 MB. Plan and file name stay out.
 */
export const FINANCE_RECEIPT_FILE_JOB_RESULT_SCHEMA = z.object({
  kind: z.literal("finance_receipt_file"),
  position_id: uuid,
  file_id: uuid,
  size_bytes: z.number().int().positive().max(20_971_520),
}).strict();

/** Image of a moment in the event's guest feed (cai.event.37.feed_image_upload); at most 10 MB. */
export const FEED_IMAGE_JOB_RESULT_SCHEMA = z.object({
  kind: z.literal("feed_image"),
  event_id: uuid,
  file_id: uuid,
  size_bytes: z.number().int().positive().max(10_485_760),
}).strict();

/**
 * Title picture or flyer of an event (cai.event.22 asset_upload); at most 10 MB. attached: the event links the new file;
 * other_files: older files of the same type it still links. Both null when the links could not be read.
 */
export const EVENT_ASSET_JOB_RESULT_SCHEMA = z.object({
  kind: z.literal("event_asset"),
  event_id: uuid,
  asset_type: z.enum(["FLYER", "TITLE_PICTURE"]),
  file_id: uuid,
  size_bytes: z.number().int().positive().max(10_485_760),
  attached: z.boolean().nullable(),
  other_files: z.number().int().nonnegative().nullable(),
}).strict();

export const ASYNC_JOB_RESULT_SCHEMA = z.discriminatedUnion("kind", [
  DATASHARE_FILE_JOB_RESULT_SCHEMA,
  CLUB_FONT_JOB_RESULT_SCHEMA,
  PROFILE_HEADER_JOB_RESULT_SCHEMA,
  FINANCE_RECEIPT_JOB_RESULT_SCHEMA,
  FINANCE_RECEIPT_FILE_JOB_RESULT_SCHEMA,
  FEED_IMAGE_JOB_RESULT_SCHEMA,
  EVENT_ASSET_JOB_RESULT_SCHEMA,
]);

export const ASYNC_JOB_HANDLE_SCHEMA = z.object({
  job_id: uuid,
  subject_id: uuid,
  club_id: uuid,
  tool_name: toolName,
  state: JOB_STATE_SCHEMA,
  progress_percent: z.number().int().min(0).max(100).nullable(),
  created_at: instant,
  started_at: instant.nullable(),
  finished_at: instant.nullable(),
  expires_at: instant,
  result_file_id: uuid.nullable(),
  // Records stored before this field existed parse with result = null.
  result: ASYNC_JOB_RESULT_SCHEMA.nullable().default(null),
  error_code: jobErrorCode.nullable(),
}).strict();

export const JOB_STATUS_INPUT_SCHEMA = z.object({ club_id: uuid, job_id: uuid }).strict();
export const JOB_CANCEL_INPUT_SCHEMA = JOB_STATUS_INPUT_SCHEMA;

export const FAIR_USE_BUCKET_SCHEMA = z.enum([
  "public_read",
  "private_read",
  "reversible_write",
  "critical_flow",
  "import_export",
  "heavy_job",
  // Receipts of the bookkeeping: many small files per club and year (DEV 2026-12-19:
  // 3 per hour under import_export left a treasurer 60+ hours for 200 receipts).
  "receipt_upload",
]);

export const FAIR_USE_POLICY_SCHEMA = z.object({
  bucket: FAIR_USE_BUCKET_SCHEMA,
  limit: z.number().int().positive().max(100_000),
  window_seconds: z.number().int().positive().max(86_400),
  key_dimensions: z.array(z.enum(["ip", "subject_id", "club_id"])).min(1).max(3),
}).strict().refine((policy) => new Set(policy.key_dimensions).size === policy.key_dimensions.length, {
  message: "Fair-Use-Schlüsseldimensionen dürfen nicht doppelt vorkommen.",
});

export const RATE_LIMIT_CONFIG_SCHEMA = z.object({
  contract_version: z.literal("1.0.0"),
  policies: z.array(FAIR_USE_POLICY_SCHEMA).length(FAIR_USE_BUCKET_SCHEMA.options.length),
  max_concurrent_heavy_jobs_per_subject_club: z.literal(1),
  polling_seconds: z.tuple([
    z.literal(1),
    z.literal(2),
    z.literal(4),
    z.literal(8),
    z.literal(15),
  ]),
  polling_jitter_percent: z.literal(20),
}).strict().superRefine((config, context) => {
  const expected = new Set(FAIR_USE_BUCKET_SCHEMA.options);
  for (const policy of config.policies) expected.delete(policy.bucket);
  if (expected.size > 0 || new Set(config.policies.map((policy) => policy.bucket)).size !== FAIR_USE_BUCKET_SCHEMA.options.length) {
    context.addIssue({
      code: "custom",
      message: "Jeder Fair-Use-Bucket muss genau einmal konfiguriert sein.",
      path: ["policies"],
    });
  }
});

export const RETRY_AFTER_ERROR_SCHEMA = z.object({
  code: z.literal("RATE_LIMITED"),
  message: z.string().trim().min(1).max(500),
  request_id: uuid,
  retryable: z.literal(true),
  retry_after_seconds: z.number().int().positive().max(86_400),
  required_scope: z.never().optional(),
}).strict();
