/**
 * Sentences the connector itself builds for a refusal and hands beside its code (finanz-fluss v1.5
 * § 6 no. 3, no. 5): built only from checked fields (years, days, amounts, the start of an id),
 * never a sentence of a service. The one free text is the description of an entry
 * (claim_maybe_paid, expense-claims.ts), shortened and left out when it holds an account number,
 * an address or a link. publicToolError shows them as `notes` and in its
 * text; the CLI renders them in place of the catalog's cause.
 */
import { createConnectorError, publicRefusalNotes, type RequestContext } from "@comvenio/connector-contracts";

const NOTES = new WeakMap<Error, readonly string[]>();

/** Attaches the sentences to the error (replacing earlier ones) and returns it. */
export function withRefusalNotes<E extends Error>(error: E, notes: readonly string[]): E {
  const { detail } = error as { detail?: unknown };
  // Before the answer is written the detail is still the text of the service: its code counts.
  const checked = publicRefusalNotes(notes, typeof detail === "string" ? detail.split(":", 1)[0] : undefined);
  if (checked.length > 0) NOTES.set(error, Object.freeze(checked));
  return error;
}

/** A CONFLICT whose sentence reaches the person: the public answer drops a bare message (B-2026-12-22-28-385). */
export function conflictSaying(context: RequestContext, message: string, retryable: boolean): Error {
  return withRefusalNotes(createConnectorError({ code: "CONFLICT", message, request_id: context.request_id, retryable }), [message]);
}

/** The sentences of an error raised with withRefusalNotes, else an empty list. */
export function refusalNotes(error: unknown): readonly string[] {
  return error instanceof Error ? NOTES.get(error) ?? [] : [];
}
