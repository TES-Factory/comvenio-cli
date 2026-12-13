// Deleting a festival day or an event with all its days (contract event-loeschen v1 § 2.1, § 7, § 11;
// cai.event.45.event_delete). Stage 1 builds only the preview: the event-service's dry run, which stores a
// report and deletes nothing. The connector passes the report on with the fields of § 2.1 (and the stage-1
// extras) as the service sent them, adds a short German summary, and turns every refusal of the service
// into its reviewed reason event_delete_<code>, without a second try. Nothing here decides a block.
import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

type JsonObject = { [key: string]: JsonValue };

export const EVENT_DELETE = "cai.event.45.event_delete";

/** The codes of the event-service's refusals of the dry run (event-loeschen v1 § 2.1, § 11; detail.code). */
export const EVENT_DELETE_SERVICE_CODES: readonly string[] = [
  "event_nicht_gefunden", "recht_wurzel_noetig", "fest_wird_umgestellt", "lauf_unterbrochen", "loeschung_laeuft",
];
const SERVICE_CODE_SET: ReadonlySet<string> = new Set(EVENT_DELETE_SERVICE_CODES);
/**
 * The reviewed reasons the caller sees: the service code with the prefix event_delete_, so a bare word such as
 * "fest_wird_umgestellt" of the area merge never gets the sentence of the deletion (public-errors.ts).
 */
export const EVENT_DELETE_REASONS: readonly string[] = EVENT_DELETE_SERVICE_CODES.map((code) => `event_delete_${code}`);

/** The words a report names as blocks (§ 11 "Gründe im Bericht": check and size, blocked, operation). */
export const EVENT_DELETE_REPORT_CODES: readonly string[] = [
  "dienst_nicht_pruefbar", "fremde_zuordnung", "zu_gross",
  "turnier_haengt_dran", "turnier_ohne_spiele", "ehrung_geplant", "finanz_offen", "bestellungen_vorhanden",
  "datei_weiter_freigegeben", "recht_wurzel_noetig", "tag_ohne_zeit",
];

/** The fixed word of a service the event-service did not check in stage 1. */
export const NOT_CHECKED = "nicht geprüft (Stufe 3)";

const CLASSES = ["loeschen", "nur_verbergen", "bleibt", "sperrt", "schon_geloescht", "teilwert", "markiert"] as const;
const CLASS_WORDS: Readonly<Record<(typeof CLASSES)[number], string>> = {
  loeschen: "löschen", nur_verbergen: "nur verbergen", bleibt: "bleibt", sperrt: "sperrt",
  schon_geloescht: "schon gelöscht", teilwert: "Teilwert", markiert: "markiert",
};
const REPORT_FIELDS = [
  "vertrag", "stufe", "deletion_run_id", "art", "event_id", "event_ids", "plan_hash", "gueltig_bis", "bestaetigungen_noetig",
  "gesperrt", "dienste", "personen_betroffen", "im_betrieb", "benachrichtigung_vorgabe", "recht_wurzel_noetig",
] as const;
const BLOCK_FIELDS = ["service", "code", "anzahl"] as const;
const SERVICE_FIELDS = ["service", "vertrag", "plan_hash", "geprueft", "hinweis", "arten"] as const;
const KIND_FIELDS = ["art", ...CLASSES, "codes"] as const;
const PERSON_FIELDS = ["eingeteilte", "eingeladene"] as const;

const CODE = /^[A-Za-z0-9_.:-]{1,120}$/u;

function object(value: JsonValue | undefined): JsonObject {
  return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function list(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}
/** Only the named fields, each as the service sent it; a field the service left out stays out. */
function pick(value: JsonValue | undefined, fields: readonly string[]): JsonObject {
  const source = object(value);
  return Object.fromEntries(fields.flatMap((field) => (source[field] === undefined ? [] : [[field, source[field]!]])));
}
function word(value: JsonValue | undefined): string {
  return typeof value === "string" && CODE.test(value) ? value : "unbekannt";
}
/** The service name without its technical suffix ("task-service" → "task"), for the summary only. */
function serviceWord(value: JsonValue | undefined): string {
  return word(typeof value === "string" ? value.replace(/-service$/u, "") : value);
}
function count(value: JsonValue | undefined): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/**
 * The report of the dry run with the fields of § 2.1 and the stage-1 extras (stufe; geprueft and hinweis per
 * service; teilwert, markiert and codes per kind), values unchanged. Anything else the service might add
 * (the services' person ids or dependencies of § 4.3 are internal) never passes; the output schema checks
 * every value.
 */
export function eventDeleteReport(value: JsonValue): JsonObject {
  const report = pick(value, REPORT_FIELDS);
  if (Array.isArray(report.gesperrt)) report.gesperrt = report.gesperrt.map((block) => pick(block, BLOCK_FIELDS));
  if (Array.isArray(report.dienste)) {
    report.dienste = report.dienste.map((service) => {
      const row = pick(service, SERVICE_FIELDS);
      if (Array.isArray(row.arten)) row.arten = row.arten.map((kind) => pick(kind, KIND_FIELDS));
      return row;
    });
  }
  if (report.personen_betroffen !== undefined && report.personen_betroffen !== null && typeof report.personen_betroffen === "object" && !Array.isArray(report.personen_betroffen)) {
    report.personen_betroffen = pick(report.personen_betroffen, PERSON_FIELDS);
  }
  return report;
}

/**
 * The short German summary of a report: kind, number of events, blocks, confirmations needed, persons, the
 * sums per service ("nicht geprüft (Stufe 3)" for a service the stage does not check yet) and gueltig_bis.
 * Built from codes and counts only; no free text of a service.
 */
export function eventDeleteSummary(report: JsonObject): string {
  const art = report.art === "festtag" ? "Festtag" : report.art === "event" ? "Event mit allen Festtagen" : "unbekannt";
  const blocks = list(report.gesperrt).map(object);
  const confirmations = list(report.bestaetigungen_noetig).map(word);
  const persons = object(report.personen_betroffen);
  const lines = [
    "Trockenlauf: es wurde nichts gelöscht.",
    `Art: ${art}`,
    `Events: ${list(report.event_ids).length}`,
    `Sperrgründe: ${blocks.length === 0 ? "keine" : blocks.map((block) => `${word(block.code)} (${serviceWord(block.service)}: ${count(block.anzahl)})`).join(", ")}`,
    `Bestätigungen nötig: ${confirmations.length === 0 ? "keine" : confirmations.join(", ")}`,
    `Betroffene Personen: ${count(persons.eingeteilte)} eingeteilt, ${count(persons.eingeladene)} eingeladen`,
    ...(report.recht_wurzel_noetig === true ? ["Recht an der Festwurzel nötig: ja"] : []),
    ...(report.im_betrieb !== null && report.im_betrieb !== undefined ? [`Im Betrieb: ja (${word(object(report.im_betrieb).grund)})`] : []),
    "Summen je Dienst:",
  ];
  for (const service of list(report.dienste).map(object)) {
    if (service.geprueft === false) {
      // Stage 3 services carry the fixed word; a service that did not answer is "nicht prüfbar (<code>)".
      const unreachable = typeof service.hinweis === "string" ? /^nicht prüfbar \(([A-Za-z0-9_.:-]{1,120})\)$/u.exec(service.hinweis) : null;
      lines.push(`  ${serviceWord(service.service)}: ${service.hinweis === NOT_CHECKED || !unreachable ? NOT_CHECKED : `nicht prüfbar (${unreachable[1]})`}`);
      continue;
    }
    const sums = CLASSES.map((name) => [name, list(service.arten).map(object).reduce((sum, kind) => sum + count(kind[name]), 0)] as const);
    lines.push(`  ${serviceWord(service.service)}: ${sums.map(([name, sum]) => `${CLASS_WORDS[name]} ${sum}`).join(", ")}`);
  }
  lines.push(`Gültig bis: ${typeof report.gueltig_bis === "string" ? report.gueltig_bis.slice(0, 64) : "unbekannt"}`);
  return lines.join("\n");
}

/** POST /events/{event_id}/deletion/dry-run as the connector answers it: the report and its summary. */
export function eventDeletePreviewView(value: JsonValue): JsonValue {
  const bericht = eventDeleteReport(value);
  return { bericht, zusammenfassung: eventDeleteSummary(bericht) };
}

/** A refusal of the deletion routes as its reviewed reason; anything else unchanged. */
function mapRefusal(error: unknown, coded: JsonValue | undefined, context: RequestContext): unknown {
  if (!isConnectorError(error)) return error;
  const fromObject = object(coded).code;
  const fromDetail = typeof error.detail === "string" ? error.detail.split(/[\s(:]/u)[0] : undefined;
  const code = typeof fromObject === "string" && SERVICE_CODE_SET.has(fromObject) ? fromObject : fromDetail !== undefined && SERVICE_CODE_SET.has(fromDetail) ? fromDetail : null;
  if (code === null) return error;
  return createConnectorError({ code: error.code, message: error.message, request_id: context.request_id, retryable: false, detail: `event_delete_${code}` });
}

export function eventDeletePath(input: JsonObject, suffix: string): string {
  return `/events/${encodeURIComponent(String(input.event_id))}/deletion${suffix}`;
}

/** The dry run of the event-service (§ 2.1); a refusal becomes its reviewed reason. */
export async function eventDeleteDryRun(input: JsonObject, client: ComvenioApiClient, context: RequestContext): Promise<JsonValue> {
  let coded: JsonValue | undefined;
  try {
    const answer = await client.request<JsonValue>({
      method: "POST", service: "event", path: eventDeletePath(input, "/dry-run"), context,
      on_error_detail: (_status: number, detail: JsonValue) => { coded = detail; },
    });
    return eventDeletePreviewView(answer);
  } catch (error) {
    throw mapRefusal(error, coded, context);
  }
}
