// Acting as a test persona (COMVENIO_AS_PERSONA=<user_id>): the CLI signs in with the persona's
// machine grant from the key store, in this process only, like COMVENIO_CLIENT_ID/SECRET. The
// secret never enters the environment, an argument or an output, so no child process inherits
// it. Only DEV: the fixed targets are checked before anything is sent, no redirect is followed,
// and a PROD profile or environment refuses (dev-personas-kennwort v1 § 2.2, § 6.1).
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";

import { readStoredState, STATE_FILE, type ComvenioCliState, type StoredComvenioCliState } from "../auth.ts";
import { fetchMachineAccessToken, type MachineAccessToken } from "../oauth/client.ts";
import { PersonaError } from "./errors.ts";
import { grantRefused, tokenClaims, tokenSubject } from "./flows.ts";
import { PersonaKeyStore } from "./keystore.ts";
import { PERSONA_TARGETS, personaRuntime } from "./targets.ts";

export const AS_PERSONA_ENV = "COMVENIO_AS_PERSONA";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const EXPIRY_SKEW_MS = 30_000;

/** The persona to act as, or null when COMVENIO_AS_PERSONA is not set. */
export function asPersonaFromEnv(env: Record<string, string | undefined> = process.env): string | null {
  const value = env[AS_PERSONA_ENV]?.trim();
  return value ? value : null;
}

export type ActAsDeps = {
  env: Record<string, string | undefined>;
  keystore: PersonaKeyStore;
  /** Whether the active profile has a stored sign-in, and that sign-in. */
  storedSignIn: () => StoredComvenioCliState | null;
};

export function defaultActAsDeps(env: Record<string, string | undefined> = process.env): ActAsDeps {
  return {
    env,
    keystore: new PersonaKeyStore(),
    storedSignIn: () => (existsSync(STATE_FILE) ? readStoredState() : null),
  };
}

// The token of this process, keyed by persona, grant and a hash of the secret.
let tokenCache: { key: string; token: MachineAccessToken } | null = null;

/** Only for tests: forget the in-memory persona token. */
export function resetActAsTokenCache(): void {
  tokenCache = null;
}

/**
 * The CLI state of the persona: a machine grant on the fixed DEV targets. Every refusal comes
 * before the key store is read or anything is sent, except the issuer's own answer.
 */
export async function loadPersonaState(userId: string, deps: ActAsDeps = defaultActAsDeps()): Promise<ComvenioCliState> {
  const { env } = deps;
  if (env.COMVENIO_CLIENT_ID || env.COMVENIO_CLIENT_SECRET) throw new PersonaError("PERSONA_ACT_AS_CONFLICT");
  if (!UUID.test(userId)) throw new PersonaError("PERSONA_NOT_IN_KEYCHAIN");
  // A PROD environment or profile is never redirected to DEV silently: it refuses.
  const environment = env.COMVENIO_ENV?.trim();
  if (environment && environment !== "dev") throw new PersonaError("PERSONA_TARGET_NOT_DEV");
  let stored: StoredComvenioCliState | null;
  try {
    stored = deps.storedSignIn();
  } catch {
    throw new PersonaError("PERSONA_TARGET_NOT_DEV");
  }
  if (stored && stored.gatewayBaseUrl !== PERSONA_TARGETS.gateway) throw new PersonaError("PERSONA_TARGET_NOT_DEV");
  const runtime = personaRuntime(env);
  const record = await deps.keystore.require(userId);
  const key = createHash("sha256").update(`${userId}\n${record.client_id}\n${record.client_secret}`, "utf8").digest("hex");
  let token = tokenCache?.key === key ? tokenCache.token : null;
  if (!token || token.accessExpiresAt <= Date.now() + EXPIRY_SKEW_MS) {
    tokenCache = null;
    try {
      token = await fetchMachineAccessToken(
        runtime,
        { clientId: record.client_id, clientSecret: record.client_secret },
        { rejectRedirects: true },
      );
    } catch (error) {
      throw new PersonaError(grantRefused(error) ? "PERSONA_GRANT_REJECTED" : "PERSONA_GRANT_UNREACHABLE");
    }
    if (tokenSubject(token.accessToken) !== userId) throw new PersonaError("PERSONA_IDENTITY_MISMATCH");
    tokenCache = { key, token };
  }
  const club = tokenClaims(token.accessToken)?.club_id;
  const clubId = typeof club === "string" ? club : undefined;
  return {
    schemaVersion: 3,
    gatewayBaseUrl: PERSONA_TARGETS.gateway,
    environment: "dev",
    ...(clubId ? { clubId } : {}),
    connectorToken: token.accessToken,
    authMode: "oauth",
    oauth: { clientId: record.client_id, resource: runtime.resource, scopes: [...token.scopes], ...(clubId ? { clubId } : {}) },
    machineGrant: true,
    persona: userId,
  };
}
