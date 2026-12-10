import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import { containsSensitiveRawValue } from "../../widgets/confirmation/projector.ts";
import { executeK12Operation } from "./handlers.ts";
import type { K12ActionDefinition, K12OperationDefinition } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };
function record(value: JsonValue): JsonObject { return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function identifier(input: JsonObject): string { for (const key of ["news_id", "file_id", "folder_id", "right_id", "paper_id", "community_id", "club_id"]) if (typeof input[key] === "string") return String(input[key]); return "Vereinsinhalt"; }

const FILE_DETAILS = ["content_type", "size_bytes", "context_type", "context_label", "folder_id", "uploaded_at"] as const;

// cai.data.07.delete (Tom 2026-12-10): the preview names the file, read like
// cai.data.02.show (same route, same club check, same minimization). A file
// already in the trash is no longer readable there; its permanent deletion
// is previewed with the id only.
function fileSize(bytes: JsonValue | undefined): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1_024) return `${bytes} Byte`;
  const [value, unit] = bytes < 1_048_576 ? [bytes / 1_024, "KB"] : [bytes / 1_048_576, "MB"];
  return `${value.toFixed(1).replace(".", ",")} ${unit}`;
}

// The sentence of the confirmation widget (follow-up of #390): name, type, size
// and folder. The widget refuses a sentence with a value that looks like an
// IBAN, an e-mail address or a secret; such a file name is left out instead of
// losing the whole preview.
function fileSafeSummary(fileId: string, permanent: boolean, shown: JsonObject | null): string {
  const effect = permanent ? "wird endgültig gelöscht; das ist nicht rückgängig zu machen." : "wird in den Papierkorb gelegt; mit cai.data.08.restore wiederherstellbar.";
  if (shown === null) return `Die Datei ${fileId} ${effect}`;
  const rawName = typeof shown.filename === "string" ? shown.filename.replace(/[„“”"\s]+/gu, " ").trim().slice(0, 120).trim() : "";
  const name = rawName !== "" && !containsSensitiveRawValue(rawName) ? rawName : null;
  const parts = [
    typeof shown.content_type === "string" && shown.content_type !== "" ? shown.content_type : null,
    fileSize(shown.size_bytes),
    typeof shown.folder_id === "string" ? `Ordner ${shown.folder_id}` : "ohne Ordner",
  ].filter((part): part is string => part !== null && !containsSensitiveRawValue(part));
  return name === null
    ? `Die Datei (Name nicht angezeigt; ${parts.join(", ")}) ${effect}`
    : `Die Datei „${name}“ (${parts.join(", ")}) ${effect}`;
}

async function filePreview(operation: K12OperationDefinition, data: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<{ subject: string; summary: string; safe_summary: string; effect: JsonObject }> {
  const fileId = String(data.file_id);
  const permanent = operation.operation === "hard_delete";
  let shown: JsonObject | null = null;
  try { shown = record(await executeK12Operation("cai.data.02.show", "show", { club_id: data.club_id!, file_id: fileId }, context, client)); }
  catch (error) { if (!(permanent && isConnectorError(error) && error.code === "NOT_FOUND")) throw error; }
  const filename = shown !== null && typeof shown.filename === "string" ? shown.filename : null;
  const details: JsonObject = {};
  if (shown !== null) for (const key of FILE_DETAILS) if (shown[key] !== undefined) details[key] = shown[key]!;
  const named = filename === null ? `Datei ${fileId}` : `Datei „${filename}“ (${fileId})`;
  return {
    subject: named,
    safe_summary: fileSafeSummary(fileId, permanent, shown),
    summary: permanent ? `${named} endgültig löschen; nicht rückgängig zu machen.` : `${named} in den Papierkorb legen; mit cai.data.08.restore wiederherstellbar.`,
    effect: { type: "file_delete", mode: permanent ? "permanent" : "trash", file_id: fileId, filename, ...details },
  };
}

export async function buildK12Preview(definition: K12ActionDefinition, operation: K12OperationDefinition, input: JsonValue, context: RequestContext, client: ComvenioApiClient): Promise<{ subject: string; summary: string; safe_summary?: string; effects: JsonValue[] }> {
  const data = record(input);
  if (definition.action_id === "cai.data.07.delete") {
    const file = await filePreview(operation, data, context, client);
    return { subject: file.subject, summary: file.summary, safe_summary: file.safe_summary, effects: [{ type: "backend_mutation", action_id: definition.action_id, operation: operation.operation, target: identifier(data), external_effect: operation.external_effect }, file.effect] };
  }
  const effects: JsonValue[] = [{ type: "backend_mutation", action_id: definition.action_id, operation: operation.operation, target: identifier(data), external_effect: operation.external_effect }];
  if (definition.action_id === "cai.homepage.02.apply") effects.push({ type: "homepage_publication", clear_existing: data.clear_existing === true, tab_count: Array.isArray(data.tabs) ? data.tabs.length : 0 });
  if (definition.action_id === "cai.community.03.apply") effects.push({ type: "community_page_publication", community_id: typeof data.community_id === "string" ? data.community_id : null, clear_existing: data.clear_existing === true, tab_count: Array.isArray(data.tabs) ? data.tabs.length : 0 });
  if (definition.action_id === "cai.community.05.design") effects.push({ type: "community_design_publication", community_id: typeof data.community_id === "string" ? data.community_id : null });
  if (definition.action_id === "cai.community.06.club_page") effects.push({ type: "community_club_page_publication", community_id: typeof data.community_id === "string" ? data.community_id : null, club_id: typeof data.club_id === "string" ? data.club_id : null, operation: operation.operation, tab_id: typeof data.tab_id === "string" ? data.tab_id : null, label: typeof data.label === "string" ? data.label : null, section_count: Array.isArray(data.sections) ? data.sections.length : 0 });
  if (definition.domain === "news") effects.push({ type: "news_publication_state", may_change_public_content: operation.external_effect === "comvenio_public" });
  if (definition.action_id === "cai.data.35.export_members_bookings") effects.push({ type: "personal_data_export", entity: operation.operation, delivery: "connector_file_reference" });
  if (definition.action_id === "cai.data.28.folder_right_bulk") effects.push({ type: "bulk_rights_change", count: Array.isArray(data.rights) ? data.rights.length : 0 });
  return { subject: identifier(data), summary: `${definition.source_action}: ${operation.operation}`, effects };
}
