import { CLUB_FONT_UPLOAD_EXECUTOR } from "./club-font-upload-executor.ts";
import { DATA_UPLOAD_EXECUTOR } from "./data-upload-executor.ts";
import { EVENT_ASSET_UPLOAD_EXECUTOR } from "./event-asset-upload-executor.ts";
import type { JobExecutor } from "./executors.ts";
import { FEED_IMAGE_UPLOAD_EXECUTOR } from "./feed-image-upload-executor.ts";
import { FINANCE_RECEIPT_UPLOAD_EXECUTOR } from "./finance-receipt-upload-executor.ts";
import { PROFILE_HEADER_UPLOAD_EXECUTOR } from "./profile-header-upload-executor.ts";

/**
 * The job operations the connector can carry out. An operation with a job gate and without an entry here is never
 * offered; the customer documentation reads the same list (scripts/action-inventory.ts).
 */
export const REGISTERED_EXECUTORS: readonly JobExecutor[] = [
  DATA_UPLOAD_EXECUTOR,
  CLUB_FONT_UPLOAD_EXECUTOR,
  PROFILE_HEADER_UPLOAD_EXECUTOR,
  FINANCE_RECEIPT_UPLOAD_EXECUTOR,
  FEED_IMAGE_UPLOAD_EXECUTOR,
  EVENT_ASSET_UPLOAD_EXECUTOR,
];
