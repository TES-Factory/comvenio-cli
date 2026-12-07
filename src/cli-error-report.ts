// The error report of the CLI's entry point: what `comvenio …` writes to stderr when a command
// fails. Its own module so a test can call it with the error of a registered command and read
// what is really written — src/index.ts runs main() on import (Gegenlesen efd5601).
import { MACHINE_CLIENT_ID_ENV, readStoredState } from "./auth.ts";
import { formatCliError, resolveCliLang, toPublicError } from "./errors.ts";

/**
 * Renders a failed command and writes it. Errors always go to stderr so --json stays
 * machine-readable; the exit code stays with the caller (exitCodeFor).
 */
export function reportCliError(
  err: unknown,
  argv: string[],
  env: NodeJS.ProcessEnv,
  write: (text: string) => void = (text) => console.error(text),
): void {
  let grantedScopes: string[] = [];
  try {
    grantedScopes = readStoredState().connector?.scopes ?? [];
  } catch {
    // Without a stored sign-in the login hint simply requests all scopes.
  }
  const rendered = toPublicError(err, {
    lang: resolveCliLang(argv, env),
    granted_scopes: grantedScopes,
    machine_grant: Boolean(env[MACHINE_CLIENT_ID_ENV]),
  });
  if (env.COMVENIO_DEBUG === "1" && err instanceof Error && err.stack) write(err.stack);
  write(argv.includes("--json")
    ? JSON.stringify(rendered, null, 2)
    : `\n${formatCliError(rendered)}\n`);
}
