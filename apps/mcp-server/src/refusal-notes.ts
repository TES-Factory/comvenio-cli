/**
 * Sentences the connector itself builds for a refusal and hands beside its code (finanz-fluss v1.5
 * § 6 no. 3, no. 5): built only from checked fields (years, days, amounts, the start of an id),
 * never a sentence or a free text of a service. publicToolError shows them as `notes` and in its
 * text; the CLI renders them in place of the catalog's cause.
 */
import { publicRefusalNotes } from "@comvenio/connector-contracts";

const NOTES = new WeakMap<Error, readonly string[]>();

/** Attaches the sentences to the error (replacing earlier ones) and returns it. */
export function withRefusalNotes<E extends Error>(error: E, notes: readonly string[]): E {
  const checked = publicRefusalNotes(notes);
  if (checked.length > 0) NOTES.set(error, Object.freeze(checked));
  return error;
}

/** The sentences of an error raised with withRefusalNotes, else an empty list. */
export function refusalNotes(error: unknown): readonly string[] {
  return error instanceof Error ? NOTES.get(error) ?? [] : [];
}
