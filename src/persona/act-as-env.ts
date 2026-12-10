// The persona selection COMVENIO_AS_PERSONA, read without loading the persona sign-in itself: every
// command that could touch the admin's sign-in or another persona checks it first.
import { PersonaError } from "./errors.ts";

export const AS_PERSONA_ENV = "COMVENIO_AS_PERSONA";

/**
 * The selected persona, or null when the variable is absent. A variable that is set but empty or
 * blank is an input error: a script with a missing id must never fall back to the admin.
 */
export function actAsSelection(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env[AS_PERSONA_ENV];
  if (raw === undefined) return null;
  const value = raw.trim();
  if (!value) throw new PersonaError("PERSONA_ACT_AS_EMPTY");
  return value;
}

/** For steps that act on the stored admin sign-in (login, logout, the admin persona steps). */
export function assertNotActingAs(env: Record<string, string | undefined> = process.env): void {
  if (env[AS_PERSONA_ENV] !== undefined) throw new PersonaError("PERSONA_ACT_AS_CONFLICT");
}

/** For commands naming a persona with --persona: it has to be the selected one, if any. */
export function assertActAsAllows(persona: string, env: Record<string, string | undefined> = process.env): void {
  const selected = actAsSelection(env);
  if (selected !== null && selected !== persona.trim()) throw new PersonaError("PERSONA_ACT_AS_MISMATCH");
}
