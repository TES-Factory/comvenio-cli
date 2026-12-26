import type { ConnectorError, UUID } from "../index.ts";

/**
 * Why a job failed. OUTCOME_UNKNOWN is the public code of a write whose answer is missing: the job
 * sent its request, the service may have carried it out, so the caller looks before repeating.
 */
export type JobErrorCode = ConnectorError["code"] | "OUTCOME_UNKNOWN";

export type JobState =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "expired";

/** File the job stored in the club's DataShare (Vereinsablage); no keys, URLs or hashes. */
export interface DataShareFileJobResult {
  kind: "datashare_file";
  file_id: UUID;
  filename: string;
  content_type: string;
  size_bytes: number;
}

/** Club font the job uploaded and registered in design_settings.fonts (homepage-generator 18). */
export interface ClubFontJobResult {
  kind: "club_font";
  font_id: UUID;
  family: string;
  format: "woff2" | "ttf";
  size_bytes: number;
  /** event-seite-geruest v4 § 5, E10: the uploaded file and its cut, when it joined the family font_id. */
  file_id?: UUID;
  weight?: number;
  style?: "normal" | "italic";
}

/** Header image of the own public profile the job uploaded (task a9cc471d). */
export interface ProfileHeaderJobResult {
  kind: "profile_header";
  file_id: UUID;
  size_bytes: number;
}

/** Receipt the job stored and attached to a booking entry (cai.finance.41.receipt_upload). */
export interface FinanceReceiptJobResult {
  kind: "finance_receipt";
  entry_id: UUID;
  file_id: UUID;
  size_bytes: number;
}

/** Receipt the job stored for a budget position, not attached to an entry (finance-receipt-upload v1 § 2.4). */
export interface FinanceReceiptFileJobResult {
  kind: "finance_receipt_file";
  position_id: UUID;
  file_id: UUID;
  size_bytes: number;
}

/** Image of a moment the job uploaded to the event's guest feed (cai.event.37.feed_image_upload). */
export interface FeedImageJobResult {
  kind: "feed_image";
  event_id: UUID;
  file_id: UUID;
  size_bytes: number;
}

/** Title picture or flyer the job stored for an event (cai.event.22 asset_upload). */
export interface EventAssetJobResult {
  kind: "event_asset";
  event_id: UUID;
  asset_type: "FLYER" | "TITLE_PICTURE";
  file_id: UUID;
  size_bytes: number;
  /** The event links the new file; null when the links could not be read. */
  attached: boolean | null;
  /** Older files of the same type the event still links; null when unread. */
  other_files: number | null;
}

export type AsyncJobResult = DataShareFileJobResult | ClubFontJobResult | ProfileHeaderJobResult | FinanceReceiptJobResult | FinanceReceiptFileJobResult | FeedImageJobResult | EventAssetJobResult;

export interface AsyncJobHandle {
  job_id: UUID;
  subject_id: UUID;
  club_id: UUID;
  tool_name: string;
  state: JobState;
  progress_percent: number | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  expires_at: string;
  result_file_id: UUID | null;
  result: AsyncJobResult | null;
  error_code: JobErrorCode | null;
}

export interface JobStatusTool {
  tool_name: "cv_job_status_read";
  input: { club_id: UUID; job_id: UUID };
  output: AsyncJobHandle;
}

export interface JobCancelTool {
  tool_name: "cv_job_cancel_write";
  input: { club_id: UUID; job_id: UUID };
  output: AsyncJobHandle;
}

export type FairUseBucket =
  | "public_read"
  | "private_read"
  | "reversible_write"
  | "critical_flow"
  | "import_export"
  | "heavy_job"
  | "receipt_upload";

export type FairUseKeyDimension = "ip" | "subject_id" | "club_id";

export interface FairUsePolicy {
  bucket: FairUseBucket;
  limit: number;
  window_seconds: number;
  key_dimensions: FairUseKeyDimension[];
}

export interface RateLimitConfig {
  contract_version: "1.0.0";
  policies: FairUsePolicy[];
  max_concurrent_heavy_jobs_per_subject_club: 1;
  polling_seconds: [1, 2, 4, 8, 15];
  polling_jitter_percent: 20;
}

export interface RetryAfterError extends ConnectorError {
  code: "RATE_LIMITED";
  retryable: true;
  retry_after_seconds: number;
}
