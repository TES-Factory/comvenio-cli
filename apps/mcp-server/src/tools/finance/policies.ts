import { createHash, randomBytes, randomUUID } from "node:crypto";

import { createConnectorError, type JsonValue } from "@comvenio/connector-contracts";

import { confirmationMatchHash, InMemoryDomainStateStore, type DomainStateStore } from "../../domain-state-store.ts";
import type { K14ConfirmationPort, K14ConfirmationRequest } from "./types.ts";

// Hinweis für später: Diese Klasse ist die fünfte fast gleiche Bestätigungs-
// Policy im Baum (sponsor, supply, content, meeting). Sie unterscheiden sich
// im Detail — etwa ob die Aktionskennung in den Abdruck eingeht —, deshalb
// wurde hier NICHT vereinheitlicht: Das wäre ein Eingriff in vier laufende
// Bereiche. Wer sie zusammenführt, tut es als eigene Aufgabe mit eigenen Tests.

function canonical(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key]!)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function digest(value: JsonValue): string {
  const safe = value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== "confirmation"))
    : value;
  return createHash("sha256").update(canonical(safe)).digest("hex");
}

export class FinanceConfirmationPolicy implements K14ConfirmationPort {
  readonly #store: DomainStateStore;

  constructor(readonly ttlMs = 10 * 60 * 1_000, stateStore?: DomainStateStore) {
    this.#store = stateStore ?? new InMemoryDomainStateStore();
  }

  async confirmOrPreview(
    request: K14ConfirmationRequest,
    mutation: () => Promise<JsonValue>,
  ): Promise<JsonValue> {
    const actor = request.mutation.context.subject_id;
    const club = request.mutation.context.club_id;
    if (!actor || !club) {
      throw createConnectorError({ code: "PERMISSION_DENIED", message: "Für die Bestätigung fehlt ein gebundener Akteur oder Verein.", request_id: request.mutation.context.request_id, retryable: false });
    }
    const payloadDigest = digest(request.mutation.input);
    const actionId = request.mutation.definition.action_id;
    const operation = request.mutation.operation.operation;
    if (!request.confirmation) {
      const previewId = randomUUID();
      const token = randomBytes(32).toString("base64url");
      const expiresAt = Date.now() + this.ttlMs;
      // The binding (a digest of the state the preview read) rides along, sealed like the record.
      const stored = await this.#store.putConfirmation("finance", previewId, {
        match_hash: confirmationMatchHash(actionId, operation, actor, club, payloadDigest, token),
        ...(request.binding !== undefined ? { binding: request.binding } : {}),
      }, this.ttlMs);
      if (!stored) {
        throw createConnectorError({ code: "CONFLICT", message: "Die Finanz-Vorschau konnte nicht atomar gespeichert werden.", request_id: request.mutation.context.request_id, retryable: true });
      }
      return {
        confirmation_required: true,
        preview: {
          preview_id: previewId, confirmation_token: token, action_id: actionId, operation, subject: request.subject, summary: request.summary, effects: request.effects,
          ...(request.safe_summary !== undefined ? { safe_summary: request.safe_summary } : {}),
          ...(request.affected_known === false ? { affected_known: false } : {}),
          ...(request.affected_count !== undefined ? { affected_count: request.affected_count } : {}),
          expires_at: new Date(expiresAt).toISOString(),
        },
      };
    }
    const pending = await this.#store.consumeConfirmation(
      "finance",
      request.confirmation.preview_id,
      confirmationMatchHash(actionId, operation, actor, club, payloadDigest, request.confirmation.confirmation_token),
    );
    if (!pending) {
      throw createConnectorError({ code: "CONFIRMATION_MISMATCH", message: "Die Bestätigung ist ungültig, abgelaufen oder gehört zu einer anderen Wirkung.", request_id: request.mutation.context.request_id, retryable: false });
    }
    // The state the preview showed has changed since (steuerprofil: another profile, a later
    // update): the confirmed preview no longer describes the effect. The preview is used up.
    if ((pending.binding ?? null) !== (request.binding ?? null)) {
      if (request.binding_stale) throw request.binding_stale(typeof pending.binding === "string" ? pending.binding : null);
      throw createConnectorError({ code: "CONFLICT", message: "Der Stand hat sich seit der Vorschau geändert. Bitte erstelle eine neue Vorschau.", detail: "preview_outdated", request_id: request.mutation.context.request_id, retryable: false });
    }
    return mutation();
  }
}
