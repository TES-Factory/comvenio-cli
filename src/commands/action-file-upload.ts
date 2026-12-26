// `comvenio action call cai.data.06.upload --file <path>`: uploads a local file
// through the connector's file tools (K15, Anhang G.3) and hands the clean
// connector file to cai.data.06.upload, whose answer is a background job.
//
// Flow: read + hash locally -> cv_file_upload_start_write -> PUT the bytes to
// the one-time upload URL -> cv_file_upload_complete_write (size, SHA-256,
// type and virus scan) until "clean" -> cai.data.06.upload with the file ID
// -> cv_job_status_read until the job has finished; its `result` names the
// file ID in the club's DataShare (Vereinsablage).
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";

import {
  MAX_CONNECTOR_FILE_SIZE_BYTES,
  TYPED_UPLOAD_KINDS,
  TYPED_UPLOADS,
  UPLOAD_HANDLE_TTL_SECONDS,
  isPublicErrorCode,
  typedUploadContentError,
  type TypedUploadKind,
  type ConnectorUploadMime,
  type PublicErrorCode,
  type UploadPurpose,
} from "@comvenio/connector-contracts";

import { PublicCliError } from "../errors.ts";
import { ConnectorClientError, type ConnectorTool } from "../mcp/client.ts";

export const FILE_UPLOAD_ACTION_ID = "cai.data.06.upload";

/** Fields the CLI derives from --file; passing them in --input as well is a contradiction. */
export const FILE_DERIVED_INPUT_FIELDS = ["source_file_id", "filename", "content_type", "expected_size"] as const;

/** Both scopes are needed: files.write for the upload, files.import for the job that consumes it. */
export const FILE_UPLOAD_SCOPES = ["files.import", "files.write"] as const;

/** Club font upload of the design contract (homepage-generator 18). */
export const FONT_UPLOAD_ACTION_ID = "cai.club.15.font_upload";
const CLUB_FONT_MAX_BYTES = 2_097_152;
/** Header image of the own public profile (task a9cc471d). */
export const PROFILE_HEADER_ACTION_ID = "cai.profile.03.header_upload";
const PROFILE_HEADER_MAX_BYTES = 10 * 1024 * 1024;
/** Receipt for a booking entry (Finanzen): PDF or photo up to 20 MB. */
export const FINANCE_RECEIPT_ACTION_ID = "cai.finance.41.receipt_upload";
const FINANCE_RECEIPT_MAX_BYTES = 20 * 1024 * 1024;

/** Image of a moment in the event's guest feed (homepage-datenanker v1.3 § 1.9): JPEG, PNG, WebP or GIF up to 10 MB. */
export const FEED_IMAGE_ACTION_ID = "cai.event.37.feed_image_upload";
const FEED_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

/** Title picture or flyer of an event (cai.event.22 asset_upload): JPEG, PNG, WebP or GIF, a flyer also PDF, up to 10 MB. */
export const EVENT_ASSET_ACTION_ID = "cai.event.22.design_theme_and_asset_workflows";
const EVENT_ASSET_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Actions that take a local file via --file. Each names the scopes its job
 * needs, the step shown while it runs and where to look when the outcome is
 * unknown; the upload itself is the same for all.
 */
export const FILE_UPLOAD_ACTIONS: Readonly<Record<string, {
  scopes: readonly string[];
  step: string;
  check: string;
  max_bytes?: number;
  /** The one operation of a grouped action that takes a file; the input must name it. */
  operation?: string;
  /** Upload purpose; without it the purpose follows the input's context_type. */
  purpose?: UploadPurpose;
  /**
   * A fixed sentence per error code of a failed job, added to its detail. The job status carries
   * only the code, never the executor's own text; the sentence names the likely way forward.
   */
  failure_hints?: Readonly<Partial<Record<PublicErrorCode, string>>>;
  /** Step and check that differ by the action input (a receipt for a position instead of an entry). */
  for_input?: (input: Record<string, unknown>) => Partial<{ step: string; check: string }>;
}>> = {
  [FILE_UPLOAD_ACTION_ID]: {
    scopes: FILE_UPLOAD_SCOPES,
    step: "Lege die Datei in der Vereinsablage ab …",
    check: "Mit cai.data.01.list prüfen, ob die Datei angekommen ist, statt neu hochzuladen.",
  },
  [FONT_UPLOAD_ACTION_ID]: {
    scopes: ["club.read", "admin.write", ...FILE_UPLOAD_SCOPES],
    step: "Lade die Vereinsschrift hoch und trage sie ein …",
    check: "Mit cai.club.03.settings prüfen, ob die Schrift in design_settings.fonts steht, statt neu hochzuladen.",
    max_bytes: CLUB_FONT_MAX_BYTES,
    // A club keeps any number of families (since 2026-12-10); CONFLICT of this job means the
    // uploaded file was no longer available or no longer the checked version.
    failure_hints: {
      CONFLICT: "Die hochgeladene Schriftdatei war nicht mehr verfügbar. Mit cai.club.03.settings prüfen, ob die Schrift "
        + "schon in design_settings.fonts steht; sonst denselben Befehl neu starten.",
    },
  },
  [PROFILE_HEADER_ACTION_ID]: {
    scopes: ["club.write", ...FILE_UPLOAD_SCOPES],
    step: "Lade das Titelbild deines Profils hoch …",
    check: "Mit cai.profile.01.show prüfen, ob das Titelbild gesetzt ist, statt neu hochzuladen.",
    max_bytes: PROFILE_HEADER_MAX_BYTES,
  },
  // The finance right of the club opens a receipt's upload, not the general file right.
  [FINANCE_RECEIPT_ACTION_ID]: {
    scopes: ["finance.write", ...FILE_UPLOAD_SCOPES],
    step: "Lege den Beleg ab und hänge ihn an die Buchung …",
    check: "Mit cai.finance.17.entry_show prüfen, ob die Buchung einen Beleg hat (receipt_file_id), statt neu hochzuladen.",
    max_bytes: FINANCE_RECEIPT_MAX_BYTES,
    purpose: "finance_receipt",
    // With position_id the receipt is stored for the position; there is no entry yet
    // (finance-receipt-upload v1 § 3).
    for_input: (input) => typeof input.position_id === "string"
      ? {
        step: "Lege den Beleg für die Position ab …",
        check: "Der Beleg ist nicht an eine Buchung gebunden; im Zweifel neu hochladen und die neue Datei-ID beim Anlegen der Buchung verwenden.",
      }
      : {},
  },
  // The image goes public into the guest feed's storage; it shows only with a post (cai.event.36).
  [FEED_IMAGE_ACTION_ID]: {
    scopes: ["event.write", ...FILE_UPLOAD_SCOPES],
    step: "Lade das Bild für die Momente hoch …",
    check: "Ein Bild für die Momente gilt nur 60 Minuten für einen Beitrag; im Zweifel einfach neu hochladen.",
    max_bytes: FEED_IMAGE_MAX_BYTES,
    purpose: "event_asset",
  },
  [EVENT_ASSET_ACTION_ID]: {
    operation: "asset_upload",
    scopes: ["event.write", ...FILE_UPLOAD_SCOPES],
    step: "Lade die Datei für die Eventseite hoch …",
    check: "Mit cai.event.22 asset_list prüfen, ob die neue Datei am Event steht, statt neu hochzuladen.",
    max_bytes: EVENT_ASSET_MAX_BYTES,
    purpose: "event_asset",
    // A second upload links a second file to the event, so an open outcome is looked up first. A job
    // that broke off reports UPSTREAM_UNAVAILABLE, which does not say how far it got.
    failure_hints: {
      VALIDATION_FAILED: "Es wurde nichts gespeichert. Prüfen: Dateiart, Größe (höchstens 10 MB), freier Speicherplatz des Vereins, "
        + "und ob das Event zum gewählten Verein gehört.",
      OUTCOME_UNKNOWN: "Die Datei war schon übergeben. Nicht wiederholen: Nach etwa einer Minute mit cai.event.22 asset_list und "
        + "cai.event.16 list prüfen, ob sie am Event steht; nur wenn sie fehlt, denselben Befehl neu starten.",
      UPSTREAM_UNAVAILABLE: "Vor einem neuen Versuch mit cai.event.22 asset_list prüfen, ob die Datei schon am Event steht.",
    },
  },
};

/** What `action call` names for --file: the action, with its operation where only one takes a file. */
export const FILE_UPLOAD_NAMES: readonly string[] = Object.entries(FILE_UPLOAD_ACTIONS)
  .map(([id, target]) => target.operation ? `${id} (${target.operation})` : id);

/** A grouped action takes --file only for its upload operation; said before the sign-in is read. */
export function assertFileUploadOperation(actionId: string, input: Record<string, unknown>): void {
  const operation = FILE_UPLOAD_ACTIONS[actionId]?.operation;
  if (operation !== undefined && input.operation !== operation) {
    throw new Error(`--file ist bei ${actionId} nur für "operation":"${operation}" vorgesehen.`);
  }
}

/** The file types the event asset takes, before anything leaves the machine: an image, a flyer also as PDF. */
function assertEventAssetFile(actionId: string, input: Record<string, unknown>, file: LocalUploadFile): void {
  if (actionId !== EVENT_ASSET_ACTION_ID) return;
  if (["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mime_type)) return;
  if (file.mime_type === "application/pdf" && input.asset_type === "FLYER") return;
  throw new PublicCliError("VALIDATION_FAILED", input.asset_type === "FLYER"
    ? "Ein Flyer ist ein Bild (JPEG, PNG, WebP oder GIF) oder ein PDF."
    : "Das Titelbild ist ein Bild (JPEG, PNG, WebP oder GIF).");
}

export function isFileUploadAction(actionId: string | undefined): boolean {
  return actionId !== undefined && Object.hasOwn(FILE_UPLOAD_ACTIONS, actionId);
}

const START_TOOL = "cv_file_upload_start_write";
const COMPLETE_TOOL = "cv_file_upload_complete_write";
const JOB_STATUS_TOOL = "cv_job_status_read";
const REQUIRED_TOOLS = [START_TOOL, COMPLETE_TOOL, JOB_STATUS_TOOL] as const;

/**
 * Accepted filename extensions per MIME type. Copy of UPLOAD_EXTENSIONS in
 * apps/mcp-server/src/files/object-inspection.ts (the server rejects a name
 * whose extension does not match the declared type); a test keeps both equal.
 * Table order decides ambiguous extensions (zip, mp4, webm, ogg): the first
 * entry wins, and the server's content check accepts both readings.
 */
export const UPLOAD_EXTENSIONS: Readonly<Record<ConnectorUploadMime, readonly string[]>> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg", "jpe"],
  "image/webp": ["webp"],
  "image/svg+xml": ["svg"],
  "image/gif": ["gif"],
  "application/pdf": ["pdf"],
  // vtt: subtitles of the club storage, uploaded as text (cai.data.06.upload typ untertitel).
  "text/plain": ["txt", "text", "csv", "tsv", "vtt"],
  "application/json": ["json"],
  "application/zip": ["zip"],
  "application/x-zip-compressed": ["zip"],
  "application/msword": ["doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "application/vnd.oasis.opendocument.text": ["odt"],
  "application/vnd.ms-excel": ["xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
  "application/vnd.ms-powerpoint": ["ppt"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ["pptx"],
  "text/html": ["html", "htm"],
  "video/mp4": ["mp4", "m4v"],
  "video/mpeg": ["mpeg", "mpg"],
  "video/webm": ["webm"],
  "video/ogg": ["ogv", "ogg"],
  "video/quicktime": ["mov", "qt"],
  "video/x-msvideo": ["avi"],
  "video/x-matroska": ["mkv"],
  "video/3gpp": ["3gp"],
  "audio/mpeg": ["mp3"],
  "audio/mp4": ["m4a", "mp4"],
  "audio/ogg": ["ogg", "oga", "opus"],
  "audio/wav": ["wav"],
  "audio/webm": ["webm", "weba"],
  "audio/aac": ["aac"],
  "font/ttf": ["ttf"],
  "font/woff2": ["woff2"],
  "model/gltf-binary": ["glb"],
};

/** Extension (lower case, without dot) -> MIME type; the first table entry wins. */
export const EXTENSION_MIME: ReadonlyMap<string, ConnectorUploadMime> = (() => {
  const map = new Map<string, ConnectorUploadMime>();
  for (const [mime, extensions] of Object.entries(UPLOAD_EXTENSIONS) as Array<[ConnectorUploadMime, readonly string[]]>) {
    for (const extension of extensions) if (!map.has(extension)) map.set(extension, mime);
  }
  return map;
})();

/** Poll sequence of the job contract (1, 2, 4, 8, then 15 seconds) with ±20 % jitter. */
export const POLLING_SECONDS = [1, 2, 4, 8, 15] as const;
const POLLING_JITTER = 0.2;
/** Upper bound for following the background job; the upload phase is bounded by the handle's 15 minutes. */
export const JOB_POLL_LIMIT_MS = 15 * 60 * 1_000;

const RETRYABLE_CODES = new Set([
  "AUTH_TEMPORARILY_UNAVAILABLE",
  "RATE_LIMITED",
  "UPSTREAM_TIMEOUT",
  "UPSTREAM_UNAVAILABLE",
  // A write tool reports an unanswered request as OUTCOME_UNKNOWN; completing is idempotent.
  "OUTCOME_UNKNOWN",
]);

const REJECTION_TEXT: Record<string, string> = {
  MIME_MISMATCH: "Der Inhalt der Datei passt nicht zu ihrer Endung.",
  SIZE_MISMATCH: "Die übertragene Größe weicht von der angekündigten ab.",
  HASH_MISMATCH: "Die Prüfsumme der übertragenen Datei weicht ab.",
  MALWARE: "Der Virenscan hat Schadsoftware gefunden.",
  ARCHIVE_LIMIT_EXCEEDED: "Das Archiv überschreitet die erlaubten Grenzen (Einträge, Größe oder Tiefe).",
  UNSAFE_ARCHIVE: "Das Archiv enthält unsichere Pfade oder Einträge.",
  EXPIRED: "Der Upload wurde nicht innerhalb von 15 Minuten abgeschlossen und ist verfallen.",
};

const EXPIRY_HINT = "Ein nicht abgeschlossener Upload verfällt nach 15 Minuten; danach denselben Befehl neu starten.";

export type LocalUploadFile = {
  path: string;
  filename: string;
  mime_type: ConnectorUploadMime;
  size_bytes: number;
  sha256: string;
  bytes: Uint8Array;
};

export type UploadConnector = {
  listTools(): Promise<ConnectorTool[]>;
  callTool(name: string, arguments_: Record<string, unknown>): Promise<Record<string, unknown>>;
  callAction(input: {
    action_id: string;
    input: Record<string, unknown>;
    idempotency_key?: string;
  }): Promise<Record<string, unknown>>;
};

export type FileUploadPhase = "upload" | "scan" | "job";

export type FileUploadDependencies = {
  client: UploadConnector;
  /** Scopes of the stored sign-in; checked before any network call. */
  granted_scopes: readonly string[];
  fetch?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
  random?: () => number;
  /** Aborts the run (Ctrl+C); the error names what happens to the upload. */
  signal?: AbortSignal;
  progress?: (phase: FileUploadPhase, message: string) => void;
};

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function errorCode(error: unknown): string | null {
  if (!(error instanceof ConnectorClientError)) return null;
  const data = object(error.details);
  if (typeof data?.code === "string") return data.code;
  return typeof data?.error === "string" ? data.error.toUpperCase() : null;
}

function retryAfterMs(error: unknown): number | null {
  const data = error instanceof ConnectorClientError ? object(error.details) : null;
  return typeof data?.retry_after_seconds === "number" && data.retry_after_seconds > 0
    ? data.retry_after_seconds * 1_000
    : null;
}

/** MIME type for a filename by its extension, or null for an unknown extension. */
export function mimeForFilename(filename: string): ConnectorUploadMime | null {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return null;
  return EXTENSION_MIME.get(filename.slice(dot + 1).toLowerCase()) ?? null;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Reads and checks the local file; every failure here happens before any network call. */
export function readUploadFile(path: string): LocalUploadFile {
  const filename = basename(path);
  const mime = mimeForFilename(filename);
  if (!mime) {
    const dot = filename.lastIndexOf(".");
    const extension = dot > 0 && dot < filename.length - 1 ? `.${filename.slice(dot + 1)}` : "ohne Endung";
    throw new Error(
      `Der Dateityp ${extension} kann nicht hochgeladen werden. Erlaubt sind: `
      + `${[...EXTENSION_MIME.keys()].sort().join(", ")}.`,
    );
  }
  if (filename.length > 240) {
    throw new Error("Der Dateiname ist zu lang (höchstens 240 Zeichen).");
  }
  let size: number;
  try {
    const stat = statSync(path);
    if (!stat.isFile()) throw new Error("not a file");
    size = stat.size;
  } catch {
    throw new Error(`Datei nicht gefunden oder nicht lesbar: ${path}`);
  }
  if (size === 0) throw new Error("Die Datei ist leer.");
  if (size > MAX_CONNECTOR_FILE_SIZE_BYTES) {
    throw new Error(
      `Die Datei ist zu groß: höchstens ${MAX_CONNECTOR_FILE_SIZE_BYTES / (1024 * 1024)} MB.`,
    );
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFileSync(path));
  } catch (error) {
    throw new Error(`Datei konnte nicht gelesen werden: ${(error as Error).message}`);
  }
  if (bytes.byteLength !== size) {
    throw new Error("Die Datei hat sich beim Lesen verändert.");
  }
  return { path, filename, mime_type: mime, size_bytes: size, sha256: sha256Hex(bytes), bytes };
}

/**
 * A typed file of the club storage (event-seite-geruest v4 § 5, cai.data.06.upload `typ`): the
 * same carrier, limit and content check as the connector, before anything leaves the machine.
 */
export function assertTypedUpload(actionId: string, input: Record<string, unknown>, file: LocalUploadFile): void {
  if (actionId !== FILE_UPLOAD_ACTION_ID || input.typ === undefined) return;
  if (typeof input.typ !== "string" || !(TYPED_UPLOAD_KINDS as readonly string[]).includes(input.typ)) {
    throw new PublicCliError("VALIDATION_FAILED", `typ ist eines von ${TYPED_UPLOAD_KINDS.join(", ")}.`);
  }
  const kind = input.typ as TypedUploadKind;
  const rule = TYPED_UPLOADS[kind];
  if (file.mime_type !== rule.carrier) {
    const extension = rule.carrier === "application/json" ? ".json" : ".vtt";
    throw new PublicCliError("VALIDATION_FAILED", `${kind} wird als ${extension}-Datei hochgeladen.`);
  }
  if (file.size_bytes > rule.max_bytes) {
    throw new PublicCliError("VALIDATION_FAILED", `${kind}: höchstens ${rule.max_bytes / 1024} KiB.`);
  }
  if (typedUploadContentError(kind, file.bytes) !== null) {
    throw new PublicCliError("VALIDATION_FAILED", kind === "untertitel"
      ? "Die Datei ist kein WebVTT-Untertitel (UTF-8, erste Zeile WEBVTT)."
      : "Die Datei ist kein JSON-Objekt in UTF-8.");
  }
}

/** Rejects --input fields that --file sets itself. */
export function assertNoFileDerivedFields(input: Record<string, unknown>): void {
  const clashing = FILE_DERIVED_INPUT_FIELDS.filter((field) => Object.hasOwn(input, field));
  if (clashing.length > 0) {
    throw new Error(
      `Mit --file setzt das CLI ${clashing.join(", ")} selbst; diese Felder nicht zusätzlich in --input angeben.`,
    );
  }
}

function purposeFor(contextType: unknown): UploadPurpose {
  if (contextType === "event") return "event_asset";
  if (contextType === "news") return "news_asset";
  return "club_file";
}

/** Delay before poll `attempt` (0-based): 1, 2, 4, 8, then 15 s, each ±20 %. */
export function pollDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = POLLING_SECONDS[Math.min(attempt, POLLING_SECONDS.length - 1)]! * 1_000;
  const jitter = (random() * 2 - 1) * POLLING_JITTER;
  return Math.max(0, Math.round(base * (1 + jitter)));
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function uploadIncomplete(detail: string): PublicCliError {
  return new PublicCliError("UPLOAD_TIMEOUT", detail, { detail: `${detail} ${EXPIRY_HINT}` });
}

function jobUnfinished(
  jobId: string,
  state: string,
  check = "Mit cai.data.01.list prüfen, ob die Datei angekommen ist, statt neu hochzuladen.",
): PublicCliError {
  const detail = `Der Hintergrundauftrag ${jobId} war zuletzt im Zustand ${state}. Die Datei ist bereits übergeben: ${check}`;
  return new PublicCliError("OUTCOME_UNKNOWN", detail, { detail });
}

/** The file the job stored in the club's DataShare (Vereinsablage), as the job status reports it. */
export type DataShareFileResult = {
  kind: "datashare_file";
  file_id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
};

/** Reads the job's `result`; anything but a complete DataShare file reference is null. */
export function dataShareFileResult(job: Record<string, unknown>): DataShareFileResult | null {
  const result = object(job.result);
  if (
    result?.kind !== "datashare_file"
    || typeof result.file_id !== "string"
    || typeof result.filename !== "string"
    || typeof result.content_type !== "string"
    || typeof result.size_bytes !== "number"
  ) {
    return null;
  }
  return {
    kind: "datashare_file",
    file_id: result.file_id,
    filename: result.filename,
    content_type: result.content_type,
    size_bytes: result.size_bytes,
  };
}

/** The club font a finished cai.club.15.font_upload job reports, or null. */
export function clubFontResult(job: Record<string, unknown>): Record<string, unknown> | null {
  const result = object(job.result);
  if (
    result?.kind !== "club_font"
    || typeof result.font_id !== "string"
    || typeof result.family !== "string"
    || (result.format !== "ttf" && result.format !== "woff2")
    || typeof result.size_bytes !== "number"
  ) {
    return null;
  }
  // v4 § 5, E10: a file with its cut names its own id and cut; font_id is the family's.
  const cut = typeof result.file_id === "string" && typeof result.weight === "number" && (result.style === "normal" || result.style === "italic")
    ? { file_id: result.file_id, weight: result.weight, style: result.style }
    : {};
  return { kind: "club_font", font_id: result.font_id, family: result.family, format: result.format, size_bytes: result.size_bytes, ...cut };
}

/** The header image a finished cai.profile.03.header_upload job reports, or null. */
export function profileHeaderResult(job: Record<string, unknown>): Record<string, unknown> | null {
  const result = object(job.result);
  if (result?.kind !== "profile_header" || typeof result.file_id !== "string" || typeof result.size_bytes !== "number") return null;
  return { kind: "profile_header", file_id: result.file_id, size_bytes: result.size_bytes };
}

/** The target a receipt upload asked for: an entry (§ 1) or a position (finance-receipt-upload v1 § 2). */
export type ReceiptTarget = { entry_id: string } | { position_id: string };

/** The target named in the action input, or null when it names none. */
export function receiptTargetOf(input: Record<string, unknown>): ReceiptTarget | null {
  if (typeof input.position_id === "string") return { position_id: input.position_id };
  if (typeof input.entry_id === "string") return { entry_id: input.entry_id };
  return null;
}

const sameId = (left: unknown, right: string): boolean => typeof left === "string" && left.toLowerCase() === right.toLowerCase();

/**
 * The receipt a finished cai.finance.41.receipt_upload job reports, or null: attached to an entry
 * (finance_receipt) or stored for a position before its entry exists (finance_receipt_file,
 * finance-receipt-upload v1 § 2.4). With a target, only the form of that target with its id counts.
 */
export function financeReceiptResult(job: Record<string, unknown>, target?: ReceiptTarget): Record<string, unknown> | null {
  const read = readFinanceReceiptResult(job);
  if (!read || !target) return read;
  if ("position_id" in target) return read.kind === "finance_receipt_file" && sameId(read.position_id, target.position_id) ? read : null;
  return read.kind === "finance_receipt" && sameId(read.entry_id, target.entry_id) ? read : null;
}

function readFinanceReceiptResult(job: Record<string, unknown>): Record<string, unknown> | null {
  const result = object(job.result);
  if (result?.kind === "finance_receipt_file") {
    if (typeof result.position_id !== "string" || typeof result.file_id !== "string" || typeof result.size_bytes !== "number") return null;
    return { kind: "finance_receipt_file", position_id: result.position_id, file_id: result.file_id, size_bytes: result.size_bytes };
  }
  if (
    result?.kind !== "finance_receipt"
    || typeof result.entry_id !== "string"
    || typeof result.file_id !== "string"
    || typeof result.size_bytes !== "number"
  ) {
    return null;
  }
  return { kind: "finance_receipt", entry_id: result.entry_id, file_id: result.file_id, size_bytes: result.size_bytes };
}

/** The image a finished cai.event.37.feed_image_upload job reports, or null. */
export function feedImageResult(job: Record<string, unknown>): Record<string, unknown> | null {
  const result = object(job.result);
  if (
    result?.kind !== "feed_image"
    || typeof result.event_id !== "string"
    || typeof result.file_id !== "string"
    || typeof result.size_bytes !== "number"
  ) {
    return null;
  }
  return { kind: "feed_image", event_id: result.event_id, file_id: result.file_id, size_bytes: result.size_bytes };
}

/** The title picture or flyer a finished cai.event.22 asset_upload job reports, or null. */
export function eventAssetResult(job: Record<string, unknown>): Record<string, unknown> | null {
  const result = object(job.result);
  if (
    result?.kind !== "event_asset"
    || typeof result.event_id !== "string"
    || (result.asset_type !== "FLYER" && result.asset_type !== "TITLE_PICTURE")
    || typeof result.file_id !== "string"
    || typeof result.size_bytes !== "number"
  ) {
    return null;
  }
  return {
    kind: "event_asset", event_id: result.event_id, asset_type: result.asset_type, file_id: result.file_id, size_bytes: result.size_bytes,
    attached: typeof result.attached === "boolean" ? result.attached : null,
    other_files: typeof result.other_files === "number" ? result.other_files : null,
  };
}

/** What the event page shows after the upload: the service keeps older files linked and only logs a failed link. */
function eventAssetLines(stored: Record<string, unknown>): string[] {
  const flyer = stored.asset_type === "FLYER";
  const name = flyer ? "Flyer" : "Titelbild";
  const type = flyer ? "flyer" : "title_picture";
  const lines = [`${name} hochgeladen: Datei-ID ${String(stored.file_id)}`];
  if (stored.attached === false) {
    lines.push(`Achtung: Die Datei ist gespeichert, aber nicht mit dem Event verknüpft; die Eventseite zeigt sie noch nicht. Verknüpfen mit cai.event.16 add (attachment_type ${type}).`);
  } else if (stored.attached === null) {
    lines.push("Ob die Eventseite sie zeigt, war nicht lesbar; mit cai.event.16 list nachsehen.");
  }
  if (typeof stored.other_files === "number" && stored.other_files > 0) {
    const older = stored.other_files === 1 ? "hängt noch 1 ältere Datei" : `hängen noch ${stored.other_files} ältere Dateien`;
    lines.push(`Achtung: Am Event ${older} dieser Art; die Eventseite kann ${stored.other_files === 1 ? "sie" : "eine davon"} zeigen. Ansehen mit cai.event.16 list (attachment_type ${type}), entfernen mit cai.event.16 delete.`);
  }
  return lines;
}

const POSITION_RECEIPT_RETRY = "den Beleg neu hochladen und erst mit der neuen Datei-ID weiterarbeiten.";

/** Human-readable summary of a finished upload (the non-JSON output). */
export function formatFileUploadResult(result: Record<string, unknown>): string {
  const file = object(result.file) ?? {};
  const job = object(result.job) ?? {};
  const stored = object(result.result);
  const receiptTarget = object(result.receipt_target);
  if (result.action_id === FINANCE_RECEIPT_ACTION_ID && typeof receiptTarget?.position_id === "string"
    && (stored?.kind !== "finance_receipt_file" || !sameId(stored.position_id, receiptTarget.position_id))) {
    // Position way without a matching result: no entry exists, so nothing points to one.
    return [
      `Hochgeladen: ${String(file.filename)} (${String(file.content_type)}, ${String(file.size_bytes)} Bytes)`,
      `Hintergrundauftrag: ${String(job.job_id)} — ${String(job.state)}`,
      `Beleg: Der Server hat keine passende Datei-ID für die Position gemeldet; ${POSITION_RECEIPT_RETRY}`,
      `Idempotenzschlüssel: ${String(result.idempotency_key)}`,
    ].join("\n");
  }
  if (result.action_id === FINANCE_RECEIPT_ACTION_ID && stored?.kind === "finance_receipt_file") {
    // The receipt belongs to no entry yet: name the file id and the step that creates the entry
    // with it (finance-receipt-upload v1 § 2.5, § 3).
    const followUp = {
      operation: "entry_create",
      position_id: String(stored.position_id),
      data: { receipt_file_id: String(stored.file_id) },
    };
    return [
      `Hochgeladen: ${String(file.filename)} (${String(file.content_type)}, ${String(file.size_bytes)} Bytes)`,
      `Hintergrundauftrag: ${String(job.job_id)} — ${String(job.state)}`,
      `Beleg für die Position abgelegt: Datei-ID ${String(stored.file_id)}`,
      "Nächster Schritt: Buchung mit diesem Beleg anlegen (die übrigen Felder der Buchung in data ergänzen, "
        + "money_account_id, wo der Verein ein Geldkonto verlangt; keine Eigenbeleg-Begründung):",
      `  comvenio action call cai.finance.25.entry_correction --input '${JSON.stringify(followUp)}'`,
      `Idempotenzschlüssel: ${String(result.idempotency_key)}`,
    ].join("\n");
  }
  if (result.action_id === FINANCE_RECEIPT_ACTION_ID) {
    return [
      `Hochgeladen: ${String(file.filename)} (${String(file.content_type)}, ${String(file.size_bytes)} Bytes)`,
      `Hintergrundauftrag: ${String(job.job_id)} — ${String(job.state)}`,
      stored
        ? `Beleg angehängt: Buchung ${String(stored.entry_id)}, Datei-ID ${String(stored.file_id)}`
        : "Beleg: Der Server hat keine Datei-ID gemeldet; mit cai.finance.17.entry_show nachsehen.",
      `Idempotenzschlüssel: ${String(result.idempotency_key)}`,
    ].join("\n");
  }
  if (result.action_id === FEED_IMAGE_ACTION_ID) {
    return [
      `Hochgeladen: ${String(file.filename)} (${String(file.content_type)}, ${String(file.size_bytes)} Bytes)`,
      `Hintergrundauftrag: ${String(job.job_id)} — ${String(job.state)}`,
      stored
        ? `Bild für die Momente: Datei-ID ${String(stored.file_id)}; innerhalb von 60 Minuten mit cai.event.36 post (image_file_id) veröffentlichen`
        : "Bild: Der Server hat keine Datei-ID gemeldet; bitte neu hochladen.",
      `Idempotenzschlüssel: ${String(result.idempotency_key)}`,
    ].join("\n");
  }
  if (result.action_id === EVENT_ASSET_ACTION_ID) {
    return [
      `Hochgeladen: ${String(file.filename)} (${String(file.content_type)}, ${String(file.size_bytes)} Bytes)`,
      `Hintergrundauftrag: ${String(job.job_id)} — ${String(job.state)}`,
      ...(stored ? eventAssetLines(stored) : ["Datei: Der Server hat keine Datei-ID gemeldet; mit cai.event.22 asset_list nachsehen."]),
      `Idempotenzschlüssel: ${String(result.idempotency_key)}`,
    ].join("\n");
  }
  if (result.action_id === PROFILE_HEADER_ACTION_ID) {
    return [
      `Hochgeladen: ${String(file.filename)} (${String(file.content_type)}, ${String(file.size_bytes)} Bytes)`,
      `Hintergrundauftrag: ${String(job.job_id)} — ${String(job.state)}`,
      stored
        ? `Titelbild gesetzt: Datei-ID ${String(stored.file_id)}; es ersetzt das vorige Titelbild deines Profils`
        : "Titelbild: Der Server hat keine Datei-ID gemeldet; mit cai.profile.01.show nachsehen.",
      `Idempotenzschlüssel: ${String(result.idempotency_key)}`,
    ].join("\n");
  }
  if (result.action_id === FONT_UPLOAD_ACTION_ID) {
    return [
      `Hochgeladen: ${String(file.filename)} (${String(file.content_type)}, ${String(file.size_bytes)} Bytes)`,
      `Hintergrundauftrag: ${String(job.job_id)} — ${String(job.state)}`,
      stored
        ? `Vereinsschrift: font_id ${String(stored.font_id)} — ${String(stored.family)} (${String(stored.format)}); `
          + "in tokens.type mit source verein verwenden (cai.club.05.design)"
        : "Vereinsschrift: Der Server hat keine font_id gemeldet; mit cai.club.03.settings nachsehen.",
      `Idempotenzschlüssel: ${String(result.idempotency_key)}`,
    ].join("\n");
  }
  return [
    `Hochgeladen: ${String(file.filename)} (${String(file.content_type)}, ${String(file.size_bytes)} Bytes)`,
    `Hintergrundauftrag: ${String(job.job_id)} — ${String(job.state)}`,
    stored
      ? `Vereinsablage: Datei-ID ${String(stored.file_id)} — ${String(stored.filename)} `
        + `(${String(stored.content_type)}, ${String(stored.size_bytes)} Bytes)`
      : "Vereinsablage: Der Server hat keine Datei-ID gemeldet; mit cai.data.01.list nachsehen.",
    `Idempotenzschlüssel: ${String(result.idempotency_key)}`,
  ].join("\n");
}

/**
 * Runs the whole upload. Returns the finished job, the DataShare file it
 * reports (`result`) and the local file facts; throws a PublicCliError (or the connector's own error) otherwise.
 */
export async function runFileUpload(
  request: {
    path: string;
    input: Record<string, unknown>;
    idempotency_key?: string;
    /** One of FILE_UPLOAD_ACTIONS; cai.data.06.upload when left out. */
    action_id?: string;
  },
  deps: FileUploadDependencies,
): Promise<Record<string, unknown>> {
  const actionId = request.action_id ?? FILE_UPLOAD_ACTION_ID;
  const declared = FILE_UPLOAD_ACTIONS[actionId];
  if (!declared) throw new Error(`--file ist für ${actionId} nicht vorgesehen.`);
  const target = { ...declared, ...declared.for_input?.(request.input) };
  // The receipt target (entry or position) asked for; the job result is checked against it.
  const receiptTarget = actionId === FINANCE_RECEIPT_ACTION_ID ? receiptTargetOf(request.input) : null;
  const fetchImpl = deps.fetch ?? globalThis.fetch.bind(globalThis);
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const signal = deps.signal;
  const progress = deps.progress ?? (() => undefined);

  // Local checks first: nothing leaves the machine for a request that cannot succeed.
  assertNoFileDerivedFields(request.input);
  assertFileUploadOperation(actionId, request.input);
  const file = readUploadFile(request.path);
  if (target.max_bytes !== undefined && file.size_bytes > target.max_bytes) {
    throw new PublicCliError("VALIDATION_FAILED", `Die Datei ist zu groß: höchstens ${target.max_bytes / (1024 * 1024)} MB.`, {
      detail: `${actionId} nimmt höchstens ${target.max_bytes} Bytes an.`,
    });
  }
  assertTypedUpload(actionId, request.input, file);
  assertEventAssetFile(actionId, request.input, file);
  const missingScopes = target.scopes.filter((scope) => !deps.granted_scopes.includes(scope));
  if (missingScopes.length > 0) {
    throw new PublicCliError("SCOPE_REQUIRED", "Für Datei-Uploads fehlen Scopes.", {
      required_scopes: missingScopes,
    });
  }

  const tools = new Set((await deps.client.listTools()).map((tool) => tool.name));
  if (REQUIRED_TOOLS.some((name) => !tools.has(name))) {
    throw new PublicCliError(
      "UPLOAD_NOT_ENABLED",
      "Datei-Upload ist in diesem Verein/auf diesem Server noch nicht eingeschaltet.",
    );
  }

  const aborted = (phase: FileUploadPhase, jobId?: string, state?: string): PublicCliError =>
    phase === "job" && jobId
      ? jobUnfinished(jobId, state ?? "unbekannt", target.check)
      : uploadIncomplete("Der Upload wurde abgebrochen.");
  const wait = async (ms: number, phase: FileUploadPhase, jobId?: string, state?: string) => {
    try {
      await sleep(ms, signal);
    } catch {
      throw aborted(phase, jobId, state);
    }
  };

  // 1. Start: one-time HTTPS upload URL with the exact headers to send.
  progress("upload", `Lade ${file.filename} hoch (${file.size_bytes} Bytes) …`);
  const started = await deps.client.callTool(START_TOOL, {
    filename: file.filename,
    mime_type: file.mime_type,
    size_bytes: file.size_bytes,
    purpose: target.purpose ?? purposeFor(request.input.context_type),
  });
  const uploadId = typeof started.upload_id === "string" ? started.upload_id : null;
  const uploadUrl = typeof started.upload_url === "string" ? started.upload_url : null;
  const headers = object(started.required_headers);
  if (!uploadId || !uploadUrl || !headers || new URL(uploadUrl).protocol !== "https:") {
    throw new PublicCliError("UPSTREAM_UNAVAILABLE", "Der Upload wurde nicht gültig vorbereitet.");
  }
  const expiresAt = typeof started.expires_at === "string" ? Date.parse(started.expires_at) : Number.NaN;
  const uploadDeadline = Math.min(
    Number.isFinite(expiresAt) ? expiresAt : Number.POSITIVE_INFINITY,
    now() + UPLOAD_HANDLE_TTL_SECONDS * 1_000,
  );

  // 2. PUT exactly the required headers; the URL is signed for them.
  if (signal?.aborted) throw aborted("upload");
  let put: Response;
  try {
    put = await fetchImpl(uploadUrl, {
      method: "PUT",
      headers: Object.fromEntries(Object.entries(headers).filter((entry): entry is [string, string] =>
        typeof entry[1] === "string")),
      body: file.bytes,
      // The bytes go to the signed address only; a 3xx is no success (Gegenlesen e440dfc4, 2).
      redirect: "manual",
      signal: AbortSignal.any([
        ...(signal ? [signal] : []),
        AbortSignal.timeout(Math.max(1, uploadDeadline - now())),
      ]),
    });
  } catch {
    throw uploadIncomplete(signal?.aborted
      ? "Der Upload wurde abgebrochen."
      : "Die Übertragung der Datei ist abgebrochen.");
  }
  await put.body?.cancel().catch(() => undefined);
  if (!put.ok) {
    throw uploadIncomplete(`Die Übertragung der Datei wurde abgelehnt (HTTP ${put.status}).`);
  }

  // 3. Complete until clean; completing is idempotent and doubles as the status poll.
  progress("scan", "Prüfe Datei (Größe, Prüfsumme, Dateityp, Virenscan) …");
  let fileId: string | null = null;
  for (let attempt = 0; ; attempt += 1) {
    let handle: Record<string, unknown> | null = null;
    let delay: number | null = null;
    try {
      handle = await deps.client.callTool(COMPLETE_TOOL, {
        upload_id: uploadId,
        completion: { size_bytes: file.size_bytes, sha256: file.sha256 },
      });
    } catch (error) {
      if (!RETRYABLE_CODES.has(errorCode(error) ?? "")) throw error;
      delay = retryAfterMs(error);
    }
    if (handle) {
      const state = handle.state;
      if (state === "clean" && typeof handle.file_id === "string") {
        fileId = handle.file_id;
        break;
      }
      if (state === "rejected" || state === "expired") {
        const code = typeof handle.rejection_code === "string" ? handle.rejection_code : "UNBEKANNT";
        if (state === "expired" || code === "EXPIRED") throw uploadIncomplete(REJECTION_TEXT.EXPIRED!);
        const text = REJECTION_TEXT[code] ?? "Die Datei wurde abgelehnt.";
        throw new PublicCliError("UPLOAD_REJECTED", `Ablehnungsgrund ${code}`, {
          detail: `Ablehnungsgrund ${code}: ${text}`,
        });
      }
      if (state === "consumed") {
        throw new PublicCliError("CONFLICT", "Die Datei wurde bereits verwendet.");
      }
      progress("scan", "Die Prüfung läuft noch …");
    }
    const pause = Math.max(delay ?? 0, pollDelayMs(attempt, random));
    if (now() + pause >= uploadDeadline) {
      throw uploadIncomplete("Die Prüfung der Datei ist nicht rechtzeitig fertig geworden.");
    }
    await wait(pause, "scan");
  }

  // 4. Hand the clean file to the action; its answer is a job handle.
  const idempotencyKey = request.idempotency_key ?? randomUUID();
  progress("job", target.step);
  const call = await deps.client.callAction({
    action_id: actionId,
    input: {
      ...request.input,
      source_file_id: fileId,
      filename: file.filename,
      content_type: file.mime_type,
      expected_size: file.size_bytes,
    },
    idempotency_key: idempotencyKey,
  });
  let job = object(call.result) ?? call;
  const jobId = typeof job.job_id === "string" ? job.job_id : null;
  if (!jobId) {
    const detail = `Die Antwort enthält keinen Hintergrundauftrag. ${target.check}`;
    throw new PublicCliError("OUTCOME_UNKNOWN", detail, { detail });
  }

  // 5. Follow the job with the contract's poll sequence.
  const jobDeadline = now() + JOB_POLL_LIMIT_MS;
  for (let attempt = 0; ; attempt += 1) {
    const state = typeof job.state === "string" ? job.state : "unbekannt";
    if (state === "succeeded") break;
    if (state === "failed" || state === "cancelled" || state === "expired") {
      const reported = job.error_code;
      const code = isPublicErrorCode(reported) ? reported : "UNKNOWN_ERROR";
      const hint = state === "failed" ? target.failure_hints?.[code] : undefined;
      throw new PublicCliError(code, `Hintergrundauftrag ${state}`, {
        detail: `Der Hintergrundauftrag ${jobId} endete im Zustand ${state}.${hint ? ` ${hint}` : ""}`,
      });
    }
    const pause = pollDelayMs(attempt, random);
    if (now() + pause >= jobDeadline) throw jobUnfinished(jobId, state, target.check);
    await wait(pause, "job", jobId, state);
    try {
      job = await deps.client.callTool(JOB_STATUS_TOOL, { job_id: jobId });
    } catch (error) {
      if (!RETRYABLE_CODES.has(errorCode(error) ?? "")) throw error;
    }
  }

  // Position way (finance-receipt-upload v1 § 3): the file id is the only way on. Without a result
  // of the requested position the outcome is unknown; no entry exists to look at.
  const positionTarget = receiptTarget && "position_id" in receiptTarget ? receiptTarget : null;
  if (positionTarget && !financeReceiptResult(job, positionTarget)) {
    const detail = `Der Hintergrundauftrag ${jobId} hat keine passende Datei-ID für die Position gemeldet; ${POSITION_RECEIPT_RETRY}`;
    throw new PublicCliError("OUTCOME_UNKNOWN", detail, { detail });
  }

  return {
    action_id: actionId,
    status: "succeeded",
    job,
    // The requested position travels to the output; the entry way keeps its output unchanged.
    ...(positionTarget ? { receipt_target: positionTarget } : {}),
    // The stored file (DataShare file or club font); null when the server does not report it.
    result: actionId === FONT_UPLOAD_ACTION_ID
      ? clubFontResult(job)
      : actionId === PROFILE_HEADER_ACTION_ID ? profileHeaderResult(job)
        : actionId === FINANCE_RECEIPT_ACTION_ID ? financeReceiptResult(job, receiptTarget ?? undefined)
          : actionId === FEED_IMAGE_ACTION_ID ? feedImageResult(job)
            : actionId === EVENT_ASSET_ACTION_ID ? eventAssetResult(job) : dataShareFileResult(job),
    file: {
      source_file_id: fileId,
      filename: file.filename,
      content_type: file.mime_type,
      size_bytes: file.size_bytes,
      sha256: file.sha256,
    },
    idempotency_key: idempotencyKey,
  };
}
