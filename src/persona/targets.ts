// The fixed DEV targets of the persona commands (contract dev-personas-kennwort v1 § 2.2). They are
// set before any sign-in or browser start; a stored sign-in, an environment variable or a profile
// cannot move them. Without them the machine path would pick PROD (auth.ts, MACHINE_ENVIRONMENT_ENV).
import { readStoredState, type StoredComvenioCliState } from "../auth.ts";
import { oauthRuntime, type OAuthRuntime } from "../oauth/client.ts";
import { PersonaError } from "./errors.ts";

export const PERSONA_TARGETS = Object.freeze({
  gateway: "https://apidev.comvenio.app",
  auth: "https://apidev.comvenio.app/auth",
  connector: "https://mcpdev.comvenio.app/cli",
});

/** Host names the persona browser may resolve (§ 4.2); everything else maps to NOTFOUND. */
export const PERSONA_BROWSER_HOSTS = Object.freeze(["localhost", "127.0.0.1", "apidev.comvenio.app"]);

export type PersonaTargets = { gateway: string; auth: string; connector: string };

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

/**
 * The OAuth runtime of the persona commands, resolved from the fixed targets and checked against
 * them. `targets` exists for the swapped-target tests (§ 2.5); every real call uses the default.
 * COMVENIO_EXPECT_CONNECTOR, when set, must name the same connector (expect-target.ts).
 */
export function personaRuntime(
  env: Record<string, string | undefined> = process.env,
  targets: PersonaTargets = PERSONA_TARGETS,
): OAuthRuntime {
  let runtime: OAuthRuntime;
  try {
    runtime = oauthRuntime(targets.gateway, new URL(targets.connector).origin);
  } catch {
    throw new PersonaError("PERSONA_TARGET_NOT_DEV");
  }
  if (
    runtime.gatewayBaseUrl !== PERSONA_TARGETS.gateway
    || runtime.issuer !== PERSONA_TARGETS.auth
    || runtime.resource !== PERSONA_TARGETS.connector
  ) {
    throw new PersonaError("PERSONA_TARGET_NOT_DEV");
  }
  const expected = env.COMVENIO_EXPECT_CONNECTOR?.trim();
  if (expected && !sameAddress(PERSONA_TARGETS.connector, expected)) {
    throw new PersonaError("PERSONA_TARGET_NOT_DEV");
  }
  return runtime;
}

/**
 * Checks the stored browser sign-in (file only, nothing over the network) against the fixed
 * targets. The admin steps (create, found-club, delete, forget) run only on such a sign-in; a
 * refresh of its token then also goes to the DEV issuer.
 */
export function assertStoredSignInIsDev(
  env: Record<string, string | undefined> = process.env,
  read: () => StoredComvenioCliState = readStoredState,
): StoredComvenioCliState {
  const runtime = personaRuntime(env);
  const stored = read();
  if (
    stored.gatewayBaseUrl !== PERSONA_TARGETS.gateway
    || stored.connector.resource !== runtime.resource
    || stored.connector.clientId !== runtime.clientId
  ) {
    throw new PersonaError("PERSONA_TARGET_NOT_DEV");
  }
  return stored;
}
