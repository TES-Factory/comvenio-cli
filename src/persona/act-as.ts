// Acting as a test persona (COMVENIO_AS_PERSONA=<user_id>): the CLI signs in with the persona's
// machine grant from the key store, in this process only, like COMVENIO_CLIENT_ID/SECRET. The
// secret never enters the environment, an argument or an output, so no child process inherits
// it. Only DEV: the fixed targets are checked before anything is sent, no redirect is followed,
// and a PROD profile or environment refuses (dev-personas-kennwort v1 § 2.2, § 6.1).
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";

import { readStoredState, STATE_FILE, type ComvenioCliState, type StoredComvenioCliState } from "../auth.ts";
import { CliConnectorClient } from "../mcp/client.ts";
import { fetchMachineAccessToken, type MachineAccessToken } from "../oauth/client.ts";
import { PersonaError } from "./errors.ts";
import { grantRefused, tokenClaims, tokenSubject, type AdminConnection } from "./flows.ts";
import { PersonaKeyStore } from "./keystore.ts";
import { PERSONA_TARGETS, personaRuntime } from "./targets.ts";

export { AS_PERSONA_ENV } from "./act-as-env.ts";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const EXPIRY_SKEW_MS = 30_000;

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
  // The whole stored target: gateway, environment and connector. A mix (a PROD mark on the DEV
  // gateway, a PROD connector) refuses like a plain PROD sign-in.
  if (stored && (
    stored.gatewayBaseUrl !== PERSONA_TARGETS.gateway
    || stored.environment !== "dev"
    || (stored.connector !== undefined && stored.connector.resource !== PERSONA_TARGETS.connector)
  )) {
    throw new PersonaError("PERSONA_TARGET_NOT_DEV");
  }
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
        // Fixed DEV targets only: a founder grant may carry admin.write/role.write (own-club v1.1 § 5.2).
        { rejectRedirects: true, allowFounderScopes: true },
      );
    } catch (error) {
      throw new PersonaError(grantRefused(error) ? "PERSONA_GRANT_REJECTED" : "PERSONA_GRANT_UNREACHABLE");
    }
    if (tokenSubject(token.accessToken) !== userId) throw new PersonaError("PERSONA_IDENTITY_MISMATCH");
    // The club the token is bound to has to be the persona's origin club from the key store; only
    // an entry without one takes the binding from the issuer's answer.
    const bound = tokenClub(token.accessToken);
    if (record.club_id ? bound !== record.club_id : !bound) throw new PersonaError("PERSONA_CLUB_MISMATCH");
    tokenCache = { key, token };
  }
  const clubId = tokenClub(token.accessToken)!;
  const expectedClub = env.COMVENIO_EXPECT_CLUB?.trim();
  if (expectedClub && clubId !== expectedClub) throw new PersonaError("PERSONA_CLUB_NOT_EXPECTED");
  return {
    schemaVersion: 3,
    gatewayBaseUrl: PERSONA_TARGETS.gateway,
    environment: "dev",
    clubId,
    connectorToken: token.accessToken,
    authMode: "oauth",
    oauth: { clientId: record.client_id, resource: runtime.resource, scopes: [...token.scopes], clubId },
    machineGrant: true,
    persona: userId,
  };
}

function tokenClub(token: string): string | undefined {
  const club = tokenClaims(token)?.club_id;
  return typeof club === "string" && club ? club : undefined;
}

/**
 * The founding persona's own sign-in for `persona create|delete` under COMVENIO_AS_PERSONA
 * (contract dev-personas-own-club v1.1 § 5.3): the persona's grant on the fixed DEV targets, never
 * the admin's. Without admin.write the persona is no founder; then only the token request to the
 * DEV issuer has left, no action. The server checks the founder grant and the club again.
 */
export async function founderConnection(userId: string, deps: ActAsDeps = defaultActAsDeps()): Promise<AdminConnection> {
  const state = await loadPersonaState(userId, deps);
  if (!state.oauth.scopes.includes("admin.write")) throw new PersonaError("PERSONA_ACT_AS_NOT_FOUNDER");
  return {
    client: new CliConnectorClient({ endpoint: PERSONA_TARGETS.connector, access_token: state.connectorToken, reject_redirects: true }),
    clubId: state.clubId!,
  };
}
