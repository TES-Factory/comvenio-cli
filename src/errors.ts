// Customer-facing error output of the CLI. Every failure is shown as
// "Fehler <CODE>: <message> <cause>", the next command and the help pointer;
// --json prints the same as one object. Texts come from docs/fehler/katalog.json.
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";

import {
  formatPublicError,
  isPublicErrorCode,
  publicCopyKeys,
  publicErrorCode,
  publicFieldNames,
  publicRefusalNotes,
  publicLiveRefusal,
  publicVisibilityRefusal, type VisibilityRefusal,
  type LiveRefusal,
  renderPublicError,
  resolvePublicErrorLang,
  type PublicError,
  type PublicErrorCode,
  type PublicErrorLang,
} from "@comvenio/connector-contracts";

import { AuthError, LoginOptionError } from "./auth.ts";
import { ConnectorClientError } from "./mcp/client.ts";

/**
 * An error the CLI raises itself with a known public code. `detail` is the
 * CLI's own sentence shown under the catalog sentence; `required_scopes`
 * feeds the login command of SCOPE_REQUIRED. The message stays inside, some are only a technical
 * reason; with `explains` it is a sentence for the person and stands in place of the catalog's
 * general cause (B-2026-12-22-28-384).
 */
export class PublicCliError extends Error {
  readonly detail: string | undefined;
  readonly required_scopes: readonly string[];
  readonly explains: boolean;

  constructor(
    readonly code: PublicErrorCode,
    message: string,
    options: { detail?: string; required_scopes?: readonly string[]; explains?: boolean } = {},
  ) {
    super(message);
    this.name = "PublicCliError";
    this.detail = options.detail;
    this.required_scopes = options.required_scopes ?? [];
    this.explains = options.explains ?? false;
  }
}

export type CliPublicError = PublicError & {
  current?: Extract<LiveRefusal, { detail: "live_version_conflict" }>["current"];
  display_version?: number;
  reveal_step?: number;
  reveal_steps?: number;
  t2_reason?: string;
  t2_reason_detail?: string;
  /**
   * The CLI's own sentence for this case where it adds something to the
   * catalog sentence (usage and sign-in errors, tool detail). Cleaned of the
   * home directory and URLs; never set for unexpected errors.
   */
  detail?: string;
  /**
   * SAVED_RESPONSE_UNREADABLE: the id of the saved object, where the connector found it
   * certainly (a UUID). Shown as its own line and in --json.
   */
  saved_id?: string;
  /**
   * The connector's own sentences of a refusal (finanz-fluss v1.5 § 6 no. 3, no. 5), built from
   * checked fields; they take the place of the catalog's cause and stand in --json.
   */
  notes?: string[];
  /** FIELD_NOT_SAVED: the sent fields the read-back did not show (field names only). */
  fields?: string[];
  /** COPY_KEY_NOT_SHOWN and copy_value_invalid (event-copy v1 § 5.2): the refused keys, at most 10. */
  keys?: string[];
  /** copy_event_not_carrier (event-copy v1 § 5.2): the festival root that carries the texts. */
  event_id?: string;
};

const SAVED_ID_ANY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const SAVED_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** Removes what the customer should not see in a detail line: home path, URLs, service names. */
export function cleanDetail(text: string, home: string = homedir()): string {
  let cleaned = text.replace(/https?:\/\/\S+/gu, "<URL>");
  // Internal service names ("content-service") are not the customer's business.
  cleaned = cleaned.replace(/\b(?:vom |von |im |der |dem )?[a-z][a-z0-9]*(?:-[a-z0-9]+)*-service\b/gu, "von Comvenio");
  if (home && home !== "/") cleaned = cleaned.split(home).join("~");
  return cleaned.trim();
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

/** Reads the value of --lang from the raw arguments (also --lang=en). */
export function langArgument(argv: readonly string[]): string | undefined {
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === "--lang") return argv[index + 1];
    if (argument.startsWith("--lang=")) return argument.slice("--lang=".length);
  }
  return undefined;
}

export function toPublicError(
  error: unknown,
  options: { lang: PublicErrorLang; granted_scopes?: readonly string[]; machine_grant?: boolean },
): CliPublicError {
  let code: PublicErrorCode = "UNKNOWN_ERROR";
  let requestId: string | null = null;
  let requiredScopes: string[] = [];
  let detail: string | undefined;
  let retryAfter: number | null = null;
  let savedId: string | undefined;
  let fields: string[] = [];
  let keys: string[] = [];
  let eventId: string | undefined;
  let notes: string[] = [];
  let live: LiveRefusal | undefined;
  let visibility: VisibilityRefusal | undefined;

  if (error instanceof PublicCliError) {
    code = error.code;
    requiredScopes = [...error.required_scopes];
    detail = error.detail;
  } else if (error instanceof ConnectorClientError) {
    const data = object(error.details);
    requestId = typeof data?.request_id === "string" ? data.request_id : null;
    // RATE_LIMITED names the waiting time of the answer (test festival 2026-12-10).
    retryAfter = typeof data?.retry_after_seconds === "number" ? data.retry_after_seconds : null;
    requiredScopes = strings(data?.required_scopes);
    if (requiredScopes.length === 0 && typeof data?.required_scope === "string") {
      requiredScopes = [data.required_scope];
    }
    if (typeof data?.error === "string" && isPublicErrorCode(data.code)) {
      // Current connector answer: `code` is already the public code.
      code = data.code;
      if (typeof data.detail === "string") detail = data.detail;
      visibility = publicVisibilityRefusal(code, data);
      if (detail === "live_version_conflict" || detail === "live_invalid") live = publicLiveRefusal(code, data);
      // Saved, the answer unreadable (decision 2026-12-11): the id only as a UUID, never free text.
      if ((code === "SAVED_RESPONSE_UNREADABLE" || code === "FIELD_NOT_SAVED") && typeof data.saved_id === "string" && SAVED_ID.test(data.saved_id)) {
        savedId = data.saved_id;
      }
      // A field the read-back did not show (homepage-datenanker v1.5.3): names only.
      if (code === "FIELD_NOT_SAVED") fields = publicFieldNames(data.fields);
      // The texts of the event page (event-copy v1 § 5.2): key names and the festival root, checked.
      if (code === "COPY_KEY_NOT_SHOWN" || code === "VALIDATION_FAILED") keys = publicCopyKeys(data.keys);
      if (code === "VALIDATION_FAILED" && typeof data.event_id === "string" && SAVED_ID_ANY.test(data.event_id)) eventId = data.event_id;
      // finanz-fluss v1.5 § 6 no. 3, no. 5: the sentences of a payment-date note refused before or at the confirmation.
      if (code === "VALIDATION_FAILED" || code === "CONFLICT") notes = publicRefusalNotes(data.notes, data.detail);
    } else {
      // Older tool answers carry only `error`; JSON-RPC errors only the internal `code`.
      const internal = typeof data?.error === "string"
        ? data.error.toUpperCase()
        : typeof data?.code === "string" ? data.code : "";
      code = internal === "INSUFFICIENT_SCOPE"
        ? "SCOPE_REQUIRED"
        : publicErrorCode({
          code: internal,
          ...(typeof data?.retryable === "boolean" ? { retryable: data.retryable } : {}),
        });
    }
  } else if (error instanceof LoginOptionError) {
    code = "USAGE_ERROR";
    detail = error.message;
  } else if (error instanceof AuthError) {
    code = "AUTH_REQUIRED";
    detail = error.message;
  } else if (error instanceof Error && error.name === "Error") {
    // Plain errors are argument and input checks of the command modules.
    code = "USAGE_ERROR";
    detail = error.message;
  }

  // An unexpected error has no server request; a local ID ties the report to
  // the run (COMVENIO_DEBUG=1 prints the stack next to it).
  if (code === "UNKNOWN_ERROR" && requestId === null) requestId = randomUUID();

  const general = renderPublicError({
    code,
    lang: options.lang,
    request_id: requestId,
    required_scopes: requiredScopes,
    granted_scopes: options.granted_scopes ?? [],
    // A connector reason with a fixed sentence (write_result_not_stored, write_step_partial,
    // "Es wurde nichts geschrieben.") is rendered in the CLI's language, in the terminal text
    // and in --json.
    reason: live?.detail === "live_invalid" ? live.t2_reason_detail ?? detail : detail ?? null,
    retry_after_seconds: retryAfter,
    fields,
    keys,
    event_id: eventId ?? null,
  });
  const rendered = error instanceof PublicCliError && error.explains ? { ...general, cause: cleanDetail(error.message) } : general;
  if (code === "FIELD_NOT_SAVED" && (fields.length > 0 || savedId !== undefined)) {
    // After a create: the entry exists; the field is set on it by a change (v1.5.3 § 2).
    const created = savedId === undefined ? {} : { saved_id: savedId, detail: options.lang === "en" ? `Created, ID: ${savedId}` : `Angelegt, Kennung: ${savedId}` };
    return { ...rendered, ...(fields.length > 0 ? { fields } : {}), ...created };
  }
  // A machine grant cannot sign in again with more scopes; a new grant carries them.
  if (code === "SCOPE_REQUIRED" && options.machine_grant) {
    const missing = requiredScopes.join(", ");
    return {
      ...rendered,
      next_command: null,
      detail: options.lang === "en"
        ? `This machine grant lacks ${missing || "the required scope"}. Create a new grant with it in club settings › Automation.`
        : `Diesem Maschinen-Grant fehlt ${missing || "der nötige Scope"}. Lege in den Vereinseinstellungen › Automation einen neuen Grant damit an.`,
    };
  }
  if (savedId !== undefined) {
    return { ...rendered, saved_id: savedId, detail: `${options.lang === "en" ? "ID" : "Kennung"}: ${savedId}` };
  }
  // event-copy v1 § 5.2: the keys go into --json; the message of COPY_KEY_NOT_SHOWN names them, the
  // cause carries the planner sentence, so no reason line; a refused value names its keys in it.
  const copyExtras = { ...(keys.length > 0 ? { keys } : {}), ...(eventId !== undefined ? { event_id: eventId } : {}) };
  if (code === "COPY_KEY_NOT_SHOWN") return { ...rendered, ...copyExtras };
  if (Object.keys(copyExtras).length > 0) {
    const reason = detail ? cleanDetail(detail) : "";
    const line = reason && keys.length > 0 ? `${reason}: ${keys.join(", ")}` : reason;
    return { ...rendered, ...copyExtras, ...(line ? { detail: line } : {}) };
  }
  const cleaned = detail ? cleanDetail(detail) : "";
  if (notes.length > 0) {
    const withNotes = { ...rendered, cause: notes.join(" "), notes };
    return cleaned ? { ...withNotes, detail: cleaned } : withNotes;
  }
  // A machine grant cannot run `comvenio login`: the way out is the grant in the club
  // settings (the detail line says so), never a browser sign-in.
  const result = code === "AUTH_REQUIRED" && options.machine_grant ? { ...rendered, next_command: null } : rendered;
  return cleaned ? { ...result, detail: cleaned, ...live, ...visibility } : result;
}

export function formatCliError(error: CliPublicError): string {
  const text = formatPublicError(error);
  if (!error.detail) return text;
  const [first, ...rest] = text.split("\n");
  const detail = error.detail.split("\n").map((line) => `  ${line}`);
  if (error.display_version !== undefined) detail.push(`  ${error.lang === "en" ? "Display version" : "Bildversion"} ${error.display_version}`);
  if (error.reveal_step !== undefined) detail.push(`  ${error.lang === "en" ? "Step" : "Schritt"} ${error.reveal_step} / ${error.reveal_steps}`);
  if (error.current) detail.push(`  ${error.lang === "en" ? "Current score" : "Aktueller Stand"}  ${JSON.stringify(error.current)}`);
  if (error.t2_reason && !error.t2_reason_detail) detail.push(`  ${error.t2_reason}`);
  return [first, ...detail, ...rest].join("\n");
}

export function exitCodeFor(error: unknown): number {
  if (error instanceof AuthError) return 2;
  return 1;
}

export function resolveCliLang(argv: readonly string[], env: Record<string, string | undefined>): PublicErrorLang {
  return resolvePublicErrorLang(langArgument(argv), env);
}
