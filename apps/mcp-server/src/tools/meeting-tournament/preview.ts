import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";

import { BOOKING_ACTIONS, bookingEffect } from "./booking.ts";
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

/** What is gone for good afterwards. */
const LOSES = /delete|remove|clear|reset|retract|cancel|decline|anonymize/u;

async function subject(input: JsonObject, definition: K9ActionDefinition, context: RequestContext, client: ComvenioApiClient, loses: boolean): Promise<{ label: string; state: JsonValue | null; starts_at?: JsonValue }> {
  try {
    if (typeof input.tournament_id === "string") {
      const v2 = definition.action_id.startsWith("cai.turnier.");
      const view = turnierView(definition.action_id, String(input.operation));
      const current = await client.request<JsonValue>({ method: "GET", service: "tournament", path: v2 ? `/v2/tournaments/${input.tournament_id}` : `/tournaments/${input.tournament_id}`, context, ...(v2 && typeof input.club_id === "string" ? { query: { club_id: input.club_id, ...(view ? { view } : {}) } } : {}) });
      return { label: label(current, `Turnier ${input.tournament_id}`), state: { status: record(current).status ?? null }, starts_at: record(current).starts_at ?? null };
    }
    if (typeof input.protocol_id === "string") {
      const current = await client.request<JsonValue>({ method: "GET", service: "meeting", path: `/protocols/${input.protocol_id}/view`, context });
      return { label: label(current, `Sitzung ${input.protocol_id}`), state: { status: record(current).status ?? record(current).phase ?? null } };
    }
    if (typeof input.agenda_item_id === "string") {
      const current = await client.request<JsonValue>({ method: "GET", service: "meeting", path: `/agenda-items/${input.agenda_item_id}`, context });
      return { label: label(current, `Tagesordnungspunkt ${input.agenda_item_id}`), state: { status: record(current).status ?? null } };
    }
  } catch (error) {
    // Nobody confirms a loss, or a step of a tournament (contract turnier-hub-oberflaeche v6 § 4.2), without what it is
    // about. An older action that loses nothing falls back to an opaque label; its write remains protected.
    if (loses || definition.action_id.startsWith("cai.turnier.")) throw error;
  }
  return { label: definition.domain === "meeting" ? "Sitzungsobjekt" : "Turnierobjekt", state: null };
}

const STATE: Readonly<Record<string, string>> = {
  draft: "Es ist ein Entwurf.", open: "Es hat noch nicht begonnen.", running: "Es läuft gerade.", finished: "Es ist abgeschlossen.", cancelled: "Es ist abgesagt.",
};
const FINAL = "Das lässt sich nicht rückgängig machen.";

/** Cancelling, resetting, anonymizing and deleting: which tournament, how it stands, and what the service then deletes. */
function losing(operation: string, title: string, status: string, context: RequestContext): string {
  const allowed = ({ cancel: ["draft", "open", "running"], reset: ["running", "finished"], anonymize: ["finished", "cancelled"] } as Record<string, string[]>)[operation];
  if (allowed && !allowed.includes(status)) fail(context, `tournament_status_invalid (t2_status: ${status})`);
  const start = (verb: string) => [`Turnier „${shown(title, "ohne lesbaren Titel")}“ ${verb}.`, STATE[status]];
  const begun = status !== "draft" && status !== "open";
  return (operation === "cancel" ? [...start("absagen"), "Die Absage ist endgültig, es lässt sich danach nur noch löschen.",
    begun ? "Ticker, Live-Stände, Daumen, Tipps und Reaktionen werden gelöscht. Anmeldungen, Spiele und Ergebnisse bleiben." : "Ticker, Tipps und Reaktionen werden gelöscht. Anmeldungen bleiben."]
    : operation === "reset" ? [...start("zurücksetzen"), "Danach steht es wieder vor dem Start: Durchgänge, Spiele, Ergebnisse, Endplätze, Siegerehrung, Ticker, Live-Stände, Daumen, Tipps und Reaktionen werden gelöscht. Anmeldungen und Spielflächen bleiben. Wer auf der Warteliste steht, kann nachrücken.", FINAL]
    : operation === "anonymize" ? [...start("anonymisieren"), "Namen und Vereine der Teams, Spielende mit ihren Konten, Einladungslinks, Kontakte eingeladener Vereine, Spielort, Ticker, Live-Stände, Daumen, Tipps und Reaktionen werden gelöscht. Startnummern, Spiele, Ergebnisse, die Namen eingeladener Vereine und ihrer gemeldeten Mannschaften und interne Notizen bleiben.", FINAL]
    : [...start("löschen"), `Anmeldungen, Spielflächen, ${begun ? "Spiele, Ergebnisse, " : ""}Ticker, Tipps und Reaktionen gehen mit verloren.`, FINAL]).filter(Boolean).join(" ");
}

/** A competition by its name where its tournament is given: the service reads a competition only as part of one. */
async function competitionDeletion(input: JsonObject, context: RequestContext, client: ComvenioApiClient): Promise<{ subject: string; summary: string; bound: JsonValue }> {
  const id = String(input.competition_id);
  const only = "Das geht nur vor dem Start und solange niemand für ihn gemeldet ist.";
  if (typeof input.tournament_id !== "string") {
    const subject = `Wettbewerb ${id.slice(0, 8)}…${id.slice(-8)}`;
    return { subject, bound: { competition_id: id }, summary: `${subject} löschen. ${only} Seinen Namen zeigt die Vorschau, wenn du tournament_id mitgibst. ${FINAL}` };
  }
  const head = record(await client.request<JsonValue>({ method: "GET", service: "tournament", path: `/v2/tournaments/${input.tournament_id}`, context,
    query: { club_id: context.club_id!, view: "management" } }));
  const found = (Array.isArray(head.competitions) ? head.competitions : []).map((item) => record(item)).find((item) => String(item.id).toLowerCase() === id.toLowerCase());
  if (!found) fail(context, "competition_not_found");
  if (found.key === "main") fail(context, "competition_in_use");
  const subject = `Wettbewerb „${shown(found.title, "ohne lesbaren Titel")}“`;
  return { subject, bound: { title: found.title ?? null, tournament: head.title ?? null, status: head.status ?? null },
    summary: `${subject} im Turnier „${shown(head.title, "ohne lesbaren Titel")}“ löschen. ${only} ${FINAL}` };
}

const DAY = 24 * 60 * 60 * 1000;
/** Cancelled, deleted, another start or venue: what the person reads instead of the summary when clubs hear of it. */
async function withClubs(definition: K9ActionDefinition, op: string, input: JsonObject, context: RequestContext, client: ComvenioApiClient, sentence: string, status = "", starts_at: JsonValue = null): Promise<{ shown?: string }> {
  const edition = definition.action_id === "cai.turnier.03.tournament";
  const moves = edition && op === "update" && ["starts_at", "venue"].some((key) => key in record(input.changes ?? null));
  const ends = edition && op === "delete" || definition.action_id === "cai.turnier.05.control" && op === "cancel";
  // The confirming step does not ask again and is not bound to the names: neither a club that joined in between nor a
  // lookup that fails may stop a cancellation.
  // Cancelled or finished: its clubs have heard of it, or it took place. The service tells nobody of the deletion.
  if (!moves && !ends || input.confirmation || ["cancelled", "finished"].includes(status)) return {};
  // A day after its last match nobody hears of a deletion any more; when that was, only the service knows.
  const past = op === "delete" && typeof starts_at === "string" && Date.parse(starts_at) + DAY <= Date.now()
    ? " Liegt das letzte Spiel schon mehr als einen Tag zurück, geht keine Nachricht mehr hinaus." : "";
  const notice = await clubsNotice(String(input.tournament_id), moves, 1_000 - sentence.length - past.length, context, client);
  return notice ? { shown: `${sentence} ${notice}${past}` } : {};
}

export async function buildK9Preview(definition: K9ActionDefinition, operation: K9OperationDefinition, inputValue: JsonValue, context: RequestContext, client: ComvenioApiClient): Promise<{ subject: string; summary: string; shown?: string; bound?: JsonValue; effects: JsonValue[]; configurationDelta?: JsonObject }> {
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
    const { recoverable, ...rest } = await (isClubAction(definition.action_id) ? clubsPreview : hubPreview)(definition.action_id, input, context, client);
    effects.push({ type: "domain_effect", operation: operation.operation, recoverable });
    return { ...rest, effects };
  }
  const management = await managementPreview(definition.action_id, input, context, client);
  if (management) {
    effects.push({ type: "domain_effect", operation: operation.operation, recoverable: management.recoverable });
    return { subject: management.subject, summary: management.summary, effects,
      ...await withClubs(definition, operation.operation, input, context, client, management.summary),
      ...("configurationDelta" in management ? { configurationDelta: management.configurationDelta } : {}) };
  }
  const op = operation.operation, loses = LOSES.test(op);
  if (definition.action_id === "cai.turnier.13.competitions" && op === "delete") {
    effects.push({ type: "destructive_change", recoverable: false });
    return { ...await competitionDeletion(input, context, client), effects };
  }
  const current = await subject(input, definition, context, client, loses);
  if (current.state) effects.push({ type: "current_state", value: current.state });
  if (control && op === "finish") {
    effects.push({ type: "domain_effect", operation: op });
    return { subject: current.label, summary: "Turnier abschließen? Bei automatischer Freigabe werden alle Ergebnisse sichtbar.", effects };
  }
  if (definition.action_id === "cai.turnier.15.matches" && op === "live") {
    effects.push({ type: "destructive_change", recoverable: false });
    return { subject: `Spiel ${input.match_id}`, summary: `Live-Stand in Lauf ${input.run}, Version ${input.version} zurücksetzen?`, effects };
  }
  if (loses) effects.push({ type: "destructive_change", recoverable: false });
  // The confirmation holds only for what was read: started, finished or renamed since then, it needs a new one. The version
  // is not in it, because an entry or a club more changes nothing about what is lost.
  const bound = loses ? { bound: { label: current.label, state: current.state } } : {};
  if (control || definition.action_id === "cai.turnier.03.tournament" && ["delete", "anonymize"].includes(op)) {
    const status = String(record(current.state).status);
    // Deleting while it runs takes the word `confirm` (the service asks for it); for any other it would be a word in advance.
    if (op === "delete" && (status === "running") !== (input.confirm === true)) fail(context, status === "running" ? "confirm_required" : "confirm_only_running");
    const summary = losing(op, current.label, status, context);
    return { subject: current.label, summary, effects, ...bound, ...await withClubs(definition, op, input, context, client, summary, status, current.starts_at) };
  }
  if (BOOKING_ACTIONS.has(definition.action_id)) {
    const title = () => shown(current.label, "ohne lesbaren Titel");
    const phase = ({ group: "Gruppenphase", finals: "Finalrunde", all: "alle Spiele" } as Record<string, string>)[String(input.phase)];
    const what = op === "clear" ? `Spielplan von Turnier „${title()}“ leeren (${phase}).`
      : typeof input.match_id === "string" ? "Spiel löschen." : `Turnier „${title()}“ löschen.`;
    return { subject: current.label, summary: `${what} ${bookingEffect(input.booking)} ${FINAL}`, effects, ...bound };
  }
  if (/publish|approve|promote|confirm|start|complete|advance|close|cast|tally|result/u.test(op)) effects.push({ type: "domain_effect", operation: op });
  if (/bulk|reorder|options_add|proxy_bulk/u.test(op)) effects.push({ type: "mass_effect", operation: op });
  return { subject: current.label, summary: `${definition.source_action}: ${op} benötigt eine zweite, unveränderte Bestätigung.`, effects, ...bound };
}
