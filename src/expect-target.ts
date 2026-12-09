import { AuthError } from "./auth.ts";

/**
 * A script binds every call to one counterpart: COMVENIO_EXPECT_CONNECTOR names the connector
 * resource (the whole address, as `comvenio whoami --json` shows it under connectorUrl) and
 * COMVENIO_EXPECT_CLUB the club. The check runs in the process that sends, against the sign-in
 * this process loaded — a sign-in or profile changed after an earlier whoami stops the call
 * itself, before anything is sent (finance-flow-z42, Gegenlesen 51b24773..1aba4c74, 5).
 */
export function assertExpectedTarget(
  state: { oauth?: { resource?: string; clubId?: string } },
  env: Record<string, string | undefined> = process.env,
): void {
  const connector = env.COMVENIO_EXPECT_CONNECTOR?.trim();
  if (connector && !sameAddress(state.oauth?.resource, connector)) {
    throw new AuthError(
      `Die Anmeldung zeigt nicht auf die erwartete Gegenstelle (COMVENIO_EXPECT_CONNECTOR=${connector}) — es wurde nichts aufgerufen.`,
    );
  }
  const club = env.COMVENIO_EXPECT_CLUB?.trim();
  if (club && state.oauth?.clubId !== club) {
    throw new AuthError(
      `Die Anmeldung gehört nicht zum erwarteten Verein (COMVENIO_EXPECT_CLUB=${club}) — es wurde nichts aufgerufen.`,
    );
  }
}

/** Equal after URL normalisation (scheme, host, port, path); never with a user part, query or fragment. */
function sameAddress(actual: string | undefined, expected: string): boolean {
  try {
    if (!actual) return false;
    const a = new URL(actual);
    const e = new URL(expected);
    return !a.username && !a.password && !a.search && !a.hash && a.href === e.href;
  } catch {
    return false;
  }
}
