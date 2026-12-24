import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";

import { turnierView } from "./handlers.ts";
import { isClubAction } from "./clubs.ts";
import { clubsNotice, clubsPreview, shown } from "./clubs-preview.ts";
import { isHubWrite } from "./hub.ts";
import { hubPreview } from "./hub-preview.ts";
import { fail } from "./management.ts";
import { managementPreview } from "./management-preview.ts";
import { ceremonyRoutes } from "./ceremony.ts";
import { ceremonyPreview } from "./ceremony-preview.ts";
import type { K9ActionDefinition, K9OperationDefinition } from "./types.ts";

type JsonObject = { [key: string]: JsonValue };

function record(value: JsonValue): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function label(value: JsonValue, fallback: string): string {
  const data = record(value);
  for (const key of ["title", "name", "label", "resolution_number", "id"]) if (typeof data[key] === "string" && data[key] !== "") return data[key] as string;
  return fallback;
}

async function subject(input: JsonObject, definition: K9ActionDefinition, context: RequestContext, client: ComvenioApiClient): Promise<{ label: string; state: JsonValue | null }> {
  try {
    if (typeof input.tournament_id === "string") {
      const v2 = definition.action_id.startsWith("cai.turnier.");
      const view = turnierView(definition.action_id, String(input.operation));
      const current = await client.request<JsonValue>({ method: "GET", service: "tournament", path: v2 ? `/v2/tournaments/${input.tournament_id}` : `/tournaments/${input.tournament_id}`, context, ...(v2 && typeof input.club_id === "string" ? { query: { club_id: input.club_id, ...(view ? { view } : {}) } } : {}) });
      return { label: label(current, `Turnier ${input.tournament_id}`), state: { status: record(current).status ?? null } };
    }
    if (typeof input.protocol_id === "string") {
      const current = await client.request<JsonValue>({ method: "GET", service: "meeting", path: `/protocols/${input.protocol_id}/view`, context });
      return { label: label(current, `Sitzung ${input.protocol_id}`), state: { status: record(current).status ?? record(current).phase ?? null } };
    }
    if (typeof input.agenda_item_id === "string") {
      const current = await client.request<JsonValue>({ method: "GET", service: "meeting", path: `/agenda-items/${input.agenda_item_id}`, context });
      return { label: label(current, `Tagesordnungspunkt ${input.agenda_item_id}`), state: { status: record(current).status ?? null } };
    }
  } catch {
    // The mutation remains protected; preview falls back to an opaque resource label.
  }
  return { label: definition.domain === "meeting" ? "Sitzungsobjekt" : "Turnierobjekt", state: null };
}

/** Cancelled, deleted, another start or venue: what the person reads instead of the summary when clubs hear of it. */
async function withClubs(definition: K9ActionDefinition, op: string, input: JsonObject, context: RequestContext, client: ComvenioApiClient, effects: JsonValue[], sentence: string, state: JsonValue | null = null): Promise<{ shown?: string }> {
  const edition = definition.action_id === "cai.turnier.03.tournament";
  const moves = edition && op === "update" && ["starts_at", "venue"].some((key) => key in record(input.changes ?? null));
  const ends = edition && op === "delete" || definition.action_id === "cai.turnier.05.control" && op === "cancel";
  // The confirming step does not ask again and is not bound to the names: neither a club that joined in between nor a
  // lookup that fails may stop a cancellation.
  if (!moves && !ends || input.confirmation) return {};
  // Its clubs have heard of the cancellation, or it took place: the service tells nobody of the deletion.
  const over = ["cancelled", "finished"].includes(String(record(state).status));
  const notice = over ? "" : await clubsNotice(String(input.tournament_id), moves, 1_000 - sentence.length, context, client);
  if (!over && !notice) return {};
  effects.push({ type: "clubs_notice" }); // domain-runtime.ts then shows this sentence instead of the general one
  return { shown: [sentence, notice].filter(Boolean).join(" ") };
}

export async function buildK9Preview(definition: K9ActionDefinition, operation: K9OperationDefinition, inputValue: JsonValue, context: RequestContext, client: ComvenioApiClient): Promise<{ subject: string; summary: string; shown?: string; effects: JsonValue[]; configurationDelta?: JsonObject }> {
  const input = record(inputValue);
  const control = definition.action_id === "cai.turnier.05.control";
  const effects: JsonValue[] = [
    { type: "risk", risk_class: operation.risk_class },
    { type: "backend_rbac_recheck", enabled: true },
  ];
  if (control && Object.hasOwn(ceremonyRoutes, operation.operation)) {
    const { summary, publishes } = await ceremonyPreview(operation.operation, input, context, client);
    effects.push({ type: "domain_effect", operation: operation.operation, recoverable: !publishes });
    return { subject: "Siegerehrung", summary, effects };
  }
  if (isClubAction(definition.action_id) || isHubWrite(definition.action_id, operation.operation)) {
    const { subject, summary, recoverable } = await (isClubAction(definition.action_id) ? clubsPreview : hubPreview)(definition.action_id, input, context, client);
    effects.push({ type: "domain_effect", operation: operation.operation, recoverable });
    return { subject, summary, effects };
  }
  const management = await managementPreview(definition.action_id, input, context, client);
  if (management) {
    effects.push({ type: "domain_effect", operation: operation.operation, recoverable: management.recoverable });
    return { subject: management.subject, summary: management.summary, effects,
      ...await withClubs(definition, operation.operation, input, context, client, effects, management.summary),
      ...("configurationDelta" in management ? { configurationDelta: management.configurationDelta } : {}) };
  }
  const current = await subject(input, definition, context, client);
  if (current.state) effects.push({ type: "current_state", value: current.state });
  if (control) {
    if (operation.operation === "finish") {
      effects.push({ type: "domain_effect", operation: "finish" });
      return { subject: current.label, summary: "Turnier abschließen? Bei automatischer Freigabe werden alle Ergebnisse sichtbar.", effects };
    }
  }
  if (definition.action_id === "cai.turnier.15.matches" && operation.operation === "live") {
    effects.push({ type: "destructive_change", recoverable: false });
    return { subject: `Spiel ${input.match_id}`, summary: `Live-Stand in Lauf ${input.run}, Version ${input.version} zurücksetzen?`, effects };
  }
  // Deleting while it runs takes the word `confirm` (the service asks for it), and the person reads that it is running.
  const running = definition.action_id === "cai.turnier.03.tournament" && operation.operation === "delete" && record(current.state).status === "running";
  if (running && input.confirm !== true) fail(context, "confirm_required");
  if (running) effects.push({ type: "running_tournament" });
  const sentence = `Turnier${current.state ? ` „${shown(current.label, "ohne lesbaren Titel")}“` : ""} ${control ? "absagen" : "löschen"}.${running
    ? " Es läuft gerade: Spiele, Ergebnisse, Tipps und Reaktionen gehen verloren. Das lässt sich nicht rückgängig machen." : ""}`;
  if (/delete|remove|clear|reset|retract|cancel|decline/u.test(operation.operation)) effects.push({ type: "destructive_change", recoverable: false });
  if (/publish|approve|promote|confirm|start|complete|advance|close|cast|tally|result/u.test(operation.operation)) effects.push({ type: "domain_effect", operation: operation.operation });
  if (/bulk|reorder|options_add|proxy_bulk/u.test(operation.operation)) effects.push({ type: "mass_effect", operation: operation.operation });
  return {
    subject: current.label,
    summary: `${definition.source_action}: ${operation.operation} benötigt eine zweite, unveränderte Bestätigung.`,
    effects,
    ...(running && !input.confirmation ? { shown: sentence } : {}),
    ...await withClubs(definition, operation.operation, input, context, client, effects, sentence, current.state),
  };
}
