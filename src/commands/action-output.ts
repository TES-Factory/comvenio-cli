// Output of `comvenio action call|show` (K16, community-hub 14): the input
// fields of an action, the confirm command with the same idempotency key and
// screenshots saved as files instead of being dropped.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { eventCopyVisibilityNotice, OWN_ID_ACTIONS, type PublicErrorLang } from "@comvenio/connector-contracts";

import type { ConnectorImage, ConnectorTool } from "../mcp/client.ts";

type Json = Record<string, unknown>;

function object(value: unknown): Json | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
}

export interface InputField {
  name: string;
  type: string;
  required: boolean;
  description: string | null;
  /** Nested fields of an object field that carry their own description (e.g. changes.venue_geocode). */
  nested?: InputField[];
}

export interface InputVariant {
  /** Value of `operation` for grouped actions, otherwise null. */
  operation: string | null;
  fields: InputField[];
}

function typeOf(schema: Json): string {
  if (Array.isArray(schema.enum)) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (typeof schema.type === "string") return schema.type;
  if (Array.isArray(schema.type)) return schema.type.join(" | ");
  const options = (schema.anyOf ?? schema.oneOf) as unknown;
  if (Array.isArray(options)) return options.map((option) => typeOf(object(option) ?? {})).join(" | ");
  return "beliebig";
}

/**
 * The fields of an action input from the tool's JSON schema. Actions wrap
 * their input as { input, idempotency_key }; grouped actions are a union over
 * `operation`, one variant per operation.
 */
export function inputVariants(inputSchema: unknown): InputVariant[] {
  const root = object(inputSchema) ?? {};
  const input = object(object(root.properties)?.input) ?? root;
  const options = (input.oneOf ?? input.anyOf) as unknown;
  const variants = Array.isArray(options) ? options.map(object).filter((v): v is Json => v !== null) : [input];
  return variants.map((variant) => {
    const properties = object(variant.properties) ?? {};
    const required = new Set(Array.isArray(variant.required) ? variant.required.filter((n) => typeof n === "string") : []);
    const operationSchema = object(properties.operation);
    const operation = typeof operationSchema?.const === "string" ? operationSchema.const : null;
    const fields = Object.entries(properties)
      .filter(([name]) => !(operation !== null && name === "operation"))
      .map(([name, schema]) => {
        const field = object(schema) ?? {};
        // An object field shows the nested fields that describe themselves, so a hint such as the
        // third party of changes.venue_geocode is visible in `action show` (codex CLI 2026-12-08, finding 5).
        const inner = object(field.properties) ?? {};
        const innerRequired = new Set(Array.isArray(field.required) ? field.required.filter((n) => typeof n === "string") : []);
        const nested = Object.entries(inner)
          .map(([innerName, innerSchema]) => ({ innerName, innerField: object(innerSchema) ?? {} }))
          .filter(({ innerField }) => typeof innerField.description === "string")
          .map(({ innerName, innerField }) => ({
            name: `${name}.${innerName}`,
            type: typeOf(innerField),
            required: innerRequired.has(innerName),
            description: innerField.description as string,
          }));
        return {
          name,
          type: typeOf(field),
          required: required.has(name),
          description: typeof field.description === "string" ? field.description : null,
          ...(nested.length > 0 ? { nested } : {}),
        };
      });
    return { operation, fields };
  });
}

export function formatActionDescription(actionId: string, tool: ConnectorTool): string {
  const lines = [`${actionId}${tool.title ? ` — ${tool.title}` : ""}`];
  if (tool.description) lines.push("", tool.description);
  const variants = inputVariants(tool.inputSchema);
  lines.push("", "Eingabe (--input, JSON-Objekt):");
  for (const variant of variants) {
    if (variant.operation !== null) lines.push("", `  "operation": "${variant.operation}"`);
    if (variant.fields.length === 0) {
      lines.push("    (keine weiteren Felder)");
      continue;
    }
    for (const field of variant.fields) {
      const mark = field.required ? "Pflicht" : "optional";
      lines.push(`    ${field.name} (${field.type}, ${mark})${field.description ? ` — ${field.description}` : ""}`);
      for (const inner of field.nested ?? []) {
        lines.push(`      ${inner.name} (${inner.type}, ${inner.required ? "Pflicht" : "optional"}) — ${inner.description}`);
      }
    }
  }
  return lines.join("\n");
}

/**
 * Text output of `action call`: the answer, then the idempotency key and —
 * for a critical write — the complete confirm command with the SAME key.
 * A different key on confirm is CONFIRMATION_MISMATCH (K16).
 */
export function formatCallText(result: Json, idempotencyKey: string | undefined, lang: PublicErrorLang = "de"): string {
  const lines = [areaMergeText(result, lang) ?? eventDeleteText(result, lang) ?? JSON.stringify(result, null, 2), ...copyNotices(result, lang)];
  const confirmation = object(result.confirmation);
  const key = typeof confirmation?.idempotency_key === "string" ? confirmation.idempotency_key : idempotencyKey;
  if (
    confirmation
    && typeof confirmation.preview_id === "string"
    && typeof confirmation.confirmation_token === "string"
    && key
  ) {
    lines.push(
      "",
      "Bestätigen (derselbe Idempotenzschlüssel wie beim Aufruf):",
      `  comvenio action confirm --preview-id ${confirmation.preview_id} `
        + `--confirmation-token=${confirmation.confirmation_token} --idempotency-key ${key}`,
    );
  } else if (key) {
    const own = OWN_ID_ACTIONS.has(String(result.action_id)) ? "; nach OUTCOME_UNKNOWN neuer Idempotenzschlüssel, gleiche client_op_id oder client_entry_id" : "";
    lines.push("", `Idempotenzschlüssel: ${key} (bei einer Wiederholung unverändert mit --idempotency-key angeben${own})`);
  }
  return lines.join("\n");
}

/** Text output of `action confirm`: the answer as JSON, a merge report as its summary. */
export function formatConfirmText(result: Json, lang: PublicErrorLang = "de"): string {
  return areaMergeText(result, lang) ?? JSON.stringify(result, null, 2);
}

/**
 * The preview of cai.event.45.event_delete (event-loeschen v1 § 7, stage 1) as the connector's summary with
 * deletion_run_id and plan_hash; the full report stays in --json. null for any other answer.
 */
function eventDeleteText(result: Json, lang: PublicErrorLang): string | null {
  if (result.action_id !== "cai.event.45.event_delete") return null;
  const answer = object(result.result);
  const report = object(answer?.bericht);
  if (!answer || !report || typeof answer.zusammenfassung !== "string") return null;
  return [
    answer.zusammenfassung,
    `deletion_run_id: ${typeof report.deletion_run_id === "string" ? report.deletion_run_id : "–"}`,
    `plan_hash: ${typeof report.plan_hash === "string" ? report.plan_hash : "–"}`,
    lang === "en" ? "The full report (services, kinds, codes): the same call with --json." : "Der volle Bericht (Dienste, Arten, Codes): derselbe Aufruf mit --json.",
  ].join("\n");
}

/**
 * A report of cai.event.44.area_merge (dry_run, run; festival-areas v1 § 7.4) as its summary: state, run id
 * and plan_hash, pairs per kind, promoted areas, blocks per reason, rows per table and action, services.
 * The full row list stays in --json. null for any other answer (also a confirmation preview).
 */
function areaMergeText(result: Json, lang: PublicErrorLang): string | null {
  if (result.action_id !== undefined && result.action_id !== "cai.event.44.area_merge") return null;
  const report = object(result.result);
  const summary = object(report?.zusammenfassung);
  if (!report || !summary || typeof report.merge_run_id !== "string") return null;
  const en = lang === "en";
  const rows = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object).filter((row): row is Json => row !== null) : []);
  const yesNo = (value: unknown) => (value === true ? (en ? "yes" : "ja") : value === false ? (en ? "no" : "nein") : "–");
  const none = en ? "none" : "keine";
  const pairs = rows(summary.paare).map((row) => `${String(row.art)} ${String(row.anzahl)}`).join(", ") || none;
  const lines = [
    `Status: ${String(report.status)}`,
    `merge_run_id: ${report.merge_run_id}`,
    `plan_hash: ${typeof report.plan_hash === "string" ? report.plan_hash : "–"}`,
    ...(typeof report.freigebbar === "boolean" ? [`${en ? "Releasable" : "Freigebbar"}: ${yesNo(report.freigebbar)}`] : []),
    ...(typeof report.wiederholt === "boolean" ? [`${en ? "Repeated" : "Wiederholt"}: ${yesNo(report.wiederholt)}`] : []),
    `${en ? "Rights equal" : "Rechte gleich"}: ${yesNo(report.rights_equal)}`,
    `${en ? "Pairs" : "Paare"}: ${pairs}`,
    `${en ? "Promoted areas" : "Hochstufungen"}: ${String(summary.hochstufungen ?? 0)}`,
  ];
  const block = (title: string, entries: string[]) => {
    lines.push(`${title}:${entries.length === 0 ? ` ${none}` : ""}`);
    for (const entry of entries) lines.push(`  ${entry}`);
  };
  block(en ? "Blocks" : "Sperren", rows(summary.sperren).map((row) => `${String(row.reason)}: ${String(row.anzahl)}`));
  block(en ? "Rows" : "Zeilen", rows(summary.zeilen).map((row) => `${String(row.table)} ${String(row.action)}: ${String(row.anzahl)}`));
  block(en ? "Services" : "Dienste", rows(summary.dienste).map((row) => `${String(row.name)}: ${String(row.status)}`));
  lines.push(en
    ? "All rows, blocks with their details and the day matrix: the same call with --json."
    : "Alle Zeilen, Sperren mit Angaben und die Tagesmatrix: derselbe Aufruf mit --json.");
  return lines.join("\n");
}

/**
 * After cai.event.23 set (event-copy v1 § 5.2): one line per entry of `sichtbarkeit` in the CLI's
 * language — a warning for a form that is saved but not visible now (Exit 0, never an error), the
 * information "hidden", or the matching place. --json keeps `sichtbarkeit` unchanged instead.
 */
function copyNotices(result: Json, lang: PublicErrorLang): string[] {
  if (result.action_id !== "cai.event.23.copy_set_reset" || result.operation !== "set") return [];
  const rows = object(result.result)?.sichtbarkeit;
  if (!Array.isArray(rows)) return [];
  const label = { warnung: lang === "en" ? "Warning" : "Warnung", auskunft: lang === "en" ? "Note" : "Auskunft", stelle: lang === "en" ? "Place" : "Stelle" };
  const notices = rows.flatMap((row) => {
    const notice = eventCopyVisibilityNotice(object(row) ?? {}, lang);
    return notice ? [`${label[notice.art]}: ${notice.text}`] : [];
  });
  return notices.length > 0 ? ["", ...notices] : [];
}

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

function fileStem(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,40}$/u.test(value) ? value : null;
}

/**
 * Screenshots of an answer (MCP image content, K16). Without `dir` nothing is
 * written — a read stays a read — and the answer names the option. With `dir`
 * every call gets its own folder `<dir>/<preview>-<time>/`; files are created
 * exclusively (never overwritten, never through an existing link). Entries
 * marked `data_in_content` name their `file` only if the number of images
 * matches; otherwise the files are listed with a warning.
 */
export function saveScreenshots(
  result: Json,
  images: readonly ConnectorImage[],
  options: { cwd: string; dir?: string; now?: Date },
): Json {
  if (images.length === 0) return result;
  if (!options.dir) {
    return {
      ...result,
      screenshots_not_saved: `${images.length} Bild(er) in der Antwort; mit --screenshots <ordner> als Dateien speichern.`,
    };
  }
  const inner = object(result.result) ?? {};
  const entries = Array.isArray(inner.screenshots) ? inner.screenshots : [];
  const marked = entries.filter((value) => object(value)?.data_in_content === true).length;
  const time = (options.now ?? new Date()).toISOString().replace(/[:.]/gu, "-");
  const folder = join(resolve(options.cwd, options.dir), `${fileStem(inner.preview_id) ?? "screenshots"}-${time}`);
  mkdirSync(folder, { recursive: true });

  const files = images.map((image, index) => {
    const path = join(folder, `${index + 1}.${EXTENSIONS[image.mime_type] ?? "bin"}`);
    writeFileSync(path, Buffer.from(image.data, "base64"), { flag: "wx" });
    return relative(options.cwd, path);
  });
  if (marked !== images.length) {
    return {
      ...result,
      screenshot_files: files,
      screenshot_warning: `${images.length} Bild(er), aber ${marked} markierte Einträge — Zuordnung nicht eindeutig, Dateien in Reihenfolge der Antwort.`,
    };
  }
  let next = 0;
  const screenshots = entries.map((value) => {
    const entry = object(value);
    if (!entry || entry.data_in_content !== true) return value;
    const { data_in_content: _shown, ...rest } = entry;
    return { ...rest, file: files[next++] };
  });
  return { ...result, result: { ...inner, screenshots }, screenshot_files: files };
}
