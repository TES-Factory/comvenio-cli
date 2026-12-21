// The connector steps of the persona commands (contract dev-personas-kennwort v1 § 3, § 6).
// Admin steps run on the stored browser sign-in of a club admin, the password step on the
// persona's own grant from the key store. Both only after the fixed DEV targets are checked.
import { createHash, randomBytes, randomUUID } from "node:crypto";

import {
  loadStoredOAuthState,
  MACHINE_CLIENT_ID_ENV,
  MACHINE_CLIENT_SECRET_ENV,
  readStoredState,
  type ComvenioCliState,
  type StoredComvenioCliState,
} from "../auth.ts";
import { personaDeviceKeyStore, type DeviceKeyStore } from "../finance-key/keystore.ts";
import { CliConnectorClient, ConnectorClientError } from "../mcp/client.ts";
import { fetchMachineAccessToken } from "../oauth/client.ts";
import { actAsSelection, assertActAsAllows, assertNotActingAs } from "./act-as-env.ts";
import { isPersonaError, PERSONA_ERRORS, PersonaError, type PersonaErrorCode } from "./errors.ts";
import { PersonaKeyStore, type PendingCreate, type PersonaRecord } from "./keystore.ts";
import { grantSecretHash, newGrantSecret, newPassword, passwordHash } from "./secrets.ts";
import { assertStoredSignInIsDev, PERSONA_TARGETS, personaRuntime, type PersonaTargets } from "./targets.ts";

type Json = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const DAY_MS = 24 * 60 * 60 * 1_000;

export type AdminConnection = { client: CliConnectorClient; clubId: string };
export type PersonaConnection = { client: CliConnectorClient; sub: string | null };

export type PersonaDeps = {
  env: Record<string, string | undefined>;
  keystore: PersonaKeyStore;
  admin: () => Promise<AdminConnection>;
  /**
   * The founding persona's own grant (COMVENIO_AS_PERSONA, own-club v1.1 § 5.3) for create and
   * delete in its test club. Absent: the default from act-as.ts.
   */
  founder?: (persona: string) => Promise<AdminConnection>;
  persona: (record: PersonaRecord) => Promise<PersonaConnection>;
  random: (size: number) => Buffer;
  now: () => number;
  /** The persona's own finance device key (COMVENIO_AS_PERSONA), removed with the persona. */
  deviceKey: (id: string) => Pick<DeviceKeyStore, "remove">;
};

/**
 * The admin's stored browser sign-in, checked against the DEV targets before anything is sent.
 * The file is read once; exactly the checked snapshot is loaded (token refresh included), so a
 * sign-in or profile changed in between cannot move the target. A machine grant in the
 * environment means a script runs as that grant: the admin steps then refuse instead of taking
 * the rights of the person signed in on the machine (auth.ts loadState gives the grant priority).
 */
export async function adminConnection(
  env: Record<string, string | undefined> = process.env,
  read: () => StoredComvenioCliState = readStoredState,
  load: (stored: StoredComvenioCliState) => Promise<ComvenioCliState> = (stored) => loadStoredOAuthState(stored, { rejectRedirects: true }),
): Promise<AdminConnection> {
  if (env[MACHINE_CLIENT_ID_ENV] || env[MACHINE_CLIENT_SECRET_ENV]) throw new PersonaError("PERSONA_MACHINE_GRANT_SET");
  // Acting as a persona never borrows the admin's sign-in either, also not with an empty selection.
  assertNotActingAs(env);
  const stored = assertStoredSignInIsDev(env, read);
  const clubId = stored.connector.clubId;
  if (!clubId) throw new PersonaError("PERSONA_TARGET_NOT_DEV");
  const expectedClub = env.COMVENIO_EXPECT_CLUB?.trim();
  if (expectedClub && clubId !== expectedClub) throw new PersonaError("PERSONA_CLUB_NOT_EXPECTED");
  const state = await load(stored);
  if (
    state.gatewayBaseUrl !== PERSONA_TARGETS.gateway || state.oauth.resource !== PERSONA_TARGETS.connector
    || state.clubId !== clubId
  ) {
    throw new PersonaError("PERSONA_TARGET_NOT_DEV");
  }
  // The token is stored apart from the file: a sign-in saved in between could pair this club with
  // another sign-in's token. The token itself names its connector and club (claims `aud`,
  // `club_id`); both must be the checked ones, else nothing is sent.
  const claims = tokenClaims(state.connectorToken);
  if (claims?.aud !== PERSONA_TARGETS.connector) throw new PersonaError("PERSONA_TARGET_NOT_DEV");
  if (claims.club_id !== clubId) {
    throw new PersonaError(expectedClub ? "PERSONA_CLUB_NOT_EXPECTED" : "PERSONA_TARGET_NOT_DEV");
  }
  return {
    client: new CliConnectorClient({ endpoint: PERSONA_TARGETS.connector, access_token: state.connectorToken, reject_redirects: true }),
    clubId,
  };
}

/** The claims of a connector access token (a JWT), unverified; null when it cannot be read. */
export function tokenClaims(token: string): Record<string, unknown> | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;
    return claims !== null && typeof claims === "object" && !Array.isArray(claims) ? claims as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** The subject of a connector access token (a JWT); null when it cannot be read. */
export function tokenSubject(token: string): string | null {
  const sub = tokenClaims(token)?.sub;
  return typeof sub === "string" ? sub : null;
}

/**
 * Signs in with the persona's grant, in this process only (§ 6.1). The secret goes only into the
 * form body to the fixed DEV issuer; the error names no server text.
 */
export async function personaConnection(
  record: PersonaRecord,
  env: Record<string, string | undefined> = process.env,
  targets: PersonaTargets = PERSONA_TARGETS,
): Promise<PersonaConnection> {
  const runtime = personaRuntime(env, targets);
  let accessToken: string;
  try {
    accessToken = (await fetchMachineAccessToken(
      runtime,
      { clientId: record.client_id, clientSecret: record.client_secret },
      // Fixed DEV targets only: a founder grant may carry admin.write/role.write (own-club v1.1 § 5.2).
      { rejectRedirects: true, allowFounderScopes: true },
    )).accessToken;
  } catch (error) {
    throw new PersonaError(grantRefused(error) ? "PERSONA_GRANT_REJECTED" : "PERSONA_GRANT_UNREACHABLE");
  }
  return {
    client: new CliConnectorClient({ endpoint: PERSONA_TARGETS.connector, access_token: accessToken, reject_redirects: true }),
    sub: tokenSubject(accessToken),
  };
}

/**
 * The issuer refused the grant (400/401/403 or an OAuth error naming the client or grant), as
 * opposed to no or no clear answer: 429, 5xx and transport failures are unclear.
 */
export function grantRefused(error: unknown): boolean {
  return error instanceof Error
    && /^OAuth-Anfrage fehlgeschlagen: (?:invalid_client|invalid_grant|unauthorized_client|HTTP 40[013])$/u.test(error.message);
}

export function defaultPersonaDeps(env: Record<string, string | undefined> = process.env): PersonaDeps {
  return {
    env,
    keystore: new PersonaKeyStore(),
    admin: () => adminConnection(env),
    founder: async (persona) => (await import("./act-as.ts")).founderConnection(persona),
    persona: (record) => personaConnection(record, env),
    random: randomBytes,
    now: Date.now,
    deviceKey: (id) => personaDeviceKeyStore(id),
  };
}

// Answers in which the connector or the service refused the call before anything was written.
const REJECTED = new Set([
  "VALIDATION_FAILED", "PERMISSION_DENIED", "NOT_FOUND", "SCOPE_REQUIRED", "TENANT_MISMATCH",
  "CONFIG_INVALID", "AUTH_REQUIRED", "CLUB_SELECTION_REQUIRED", "RATE_LIMITED",
]);

/** A refusal (the 4xx of § 3.3); anything else, a lost answer too, is an unknown outcome. */
export function definitelyRejected(error: unknown): boolean {
  if (!(error instanceof ConnectorClientError)) return false;
  const details = error.details !== null && typeof error.details === "object" ? error.details as Json : null;
  if (typeof details?.code === "string") return REJECTED.has(details.code);
  // The connector does not offer the tool in this sign-in (protocol answer without a code).
  return /Tool cv_[a-z0-9_]+ not found/u.test(error.message);
}

function record(value: unknown): Json | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
}

/** The structured result of an action call: `{ action_id, result }` from the connector. */
function actionResult(answer: Json): unknown {
  return "action_id" in answer && "result" in answer ? answer.result : answer;
}

async function callAndConfirm(client: CliConnectorClient, actionId: string, input: Json, key: string): Promise<unknown> {
  const preview = await client.callAction({ action_id: actionId, input, idempotency_key: key });
  const confirmation = record(preview.confirmation);
  if (typeof confirmation?.preview_id !== "string" || typeof confirmation.confirmation_token !== "string") {
    throw new PersonaError("PERSONA_ANSWER_INVALID");
  }
  return actionResult(await client.confirm({
    preview_id: confirmation.preview_id,
    confirmation_token: confirmation.confirmation_token,
    idempotency_key: key,
  }));
}

export type CreatedPersona = {
  user_id: string;
  email: string;
  club_id: string;
  client_id: string;
  grant_id: string | null;
  expires_at: string | null;
  founded_club: { id: string; name: string; slug: string } | null;
  keychain: { service: string; name: string };
};

type CreateRequest =
  | { kind: "create"; first_name: string; last_name?: string }
  | { kind: "found-club"; first_name: string; last_name?: string; club_name: string; club_slug?: string };

/**
 * 01 and 04 (§ 6.2): the grant secret is made and stored first, then only its hash is sent. A
 * lost answer leaves the secret pending; the same command within 24 hours sends the same
 * idempotency key and gets the stored answer of the first call.
 */
async function founder(persona: string, deps: PersonaDeps): Promise<AdminConnection> {
  if (deps.founder) return deps.founder(persona);
  return (await import("./act-as.ts")).founderConnection(persona);
}

async function createWith(request: CreateRequest, deps: PersonaDeps): Promise<CreatedPersona> {
  // own-club v1.1 § 5.3: under COMVENIO_AS_PERSONA only `create` runs, on the founder's own grant;
  // found-club stays with people (the server refuses a persona founder as well).
  const actingAs = actAsSelection(deps.env);
  if (actingAs !== null && request.kind !== "create") throw new PersonaError("PERSONA_ACT_AS_CONFLICT");
  const admin = actingAs !== null ? await founder(actingAs, deps) : await deps.admin();
  const fingerprint = createHash("sha256").update(JSON.stringify([
    request.kind, admin.clubId, request.first_name, request.last_name ?? null,
    request.kind === "found-club" ? request.club_name : null, request.kind === "found-club" ? request.club_slug ?? null : null,
  ])).digest("hex");
  const now = deps.now();
  let pending: PendingCreate | undefined = (await deps.keystore.loadPending())
    .find((entry) => entry.fingerprint === fingerprint && now - entry.created_at < DAY_MS);
  if (!pending) {
    pending = { client_secret: newGrantSecret(deps.random), idempotency_key: randomUUID(), fingerprint, created_at: now };
    await deps.keystore.savePending(pending);
  }
  const input: Json = { first_name: request.first_name, client_secret_hash: grantSecretHash(pending.client_secret) };
  if (request.last_name) input.last_name = request.last_name;
  if (request.kind === "found-club") {
    input.club_name = request.club_name;
    if (request.club_slug) input.club_slug = request.club_slug;
  }
  let answer: unknown;
  try {
    answer = request.kind === "create"
      ? actionResult(await admin.client.callAction({ action_id: "cai.persona.01.create", input, idempotency_key: pending.idempotency_key }))
      : await callAndConfirm(admin.client, "cai.persona.04.found_club", input, pending.idempotency_key);
  } catch (error) {
    if (error instanceof PersonaError) throw error;
    if (definitelyRejected(error)) {
      await deps.keystore.removePending(pending.idempotency_key);
      throw new PersonaError("PERSONA_CREATE_REJECTED");
    }
    throw new PersonaError("PERSONA_CREATE_UNKNOWN");
  }
  const created = record(answer);
  const founded = record(created?.founded_club);
  if (
    !created || typeof created.user_id !== "string" || !UUID.test(created.user_id)
    || typeof created.client_id !== "string" || !created.client_id.startsWith("cvg_client_")
    || typeof created.email !== "string" || !created.email
    || typeof created.club_id !== "string" || !UUID.test(created.club_id)
    || (request.kind === "found-club" && (typeof founded?.id !== "string" || founded.id !== created.club_id))
  ) {
    throw new PersonaError("PERSONA_ANSWER_INVALID");
  }
  await deps.keystore.save(created.user_id, {
    client_id: created.client_id,
    client_secret: pending.client_secret,
    email: created.email,
    club_id: created.club_id,
    password_current: null,
    password_pending: null,
  });
  await deps.keystore.removePending(pending.idempotency_key);
  return {
    user_id: created.user_id,
    email: created.email,
    club_id: created.club_id,
    client_id: created.client_id,
    grant_id: typeof created.grant_id === "string" ? created.grant_id : null,
    expires_at: typeof created.expires_at === "string" ? created.expires_at : null,
    founded_club: founded && typeof founded.id === "string"
      ? { id: founded.id, name: String(founded.name ?? ""), slug: String(founded.slug ?? "") }
      : null,
    keychain: { service: "comvenio-cli-persona", name: `dev|${created.user_id}` },
  };
}

export function createPersona(input: { first_name: string; last_name?: string }, deps: PersonaDeps): Promise<CreatedPersona> {
  return createWith({ kind: "create", ...input }, deps);
}

export async function foundClubPersona(
  input: { first_name: string; last_name?: string; club_name: string; club_slug?: string; yes: boolean },
  deps: PersonaDeps,
): Promise<CreatedPersona> {
  // Before the sign-in is even read: without --yes nothing is sent.
  if (!input.yes) throw new PersonaError("PERSONA_CONFIRMATION_REQUIRED");
  const { yes: _yes, ...rest } = input;
  return createWith({ kind: "found-club", ...rest }, deps);
}

/**
 * § 3.3: sign in with the persona's own grant, check the subject, keep the new password as
 * pending first, then send only its bcrypt hash. 200 makes it current, a refusal drops it, an
 * unknown outcome keeps both (web-login then refuses). A pending password of an earlier attempt
 * with unknown outcome stays the lock: a refusal of the next attempt puts it back, so web-login
 * keeps refusing until a change is confirmed.
 */
export async function setPersonaPassword(input: { persona: string }, deps: PersonaDeps): Promise<{ user_id: string; password_set_at: string | null }> {
  assertActAsAllows(input.persona, deps.env);
  const stored = await deps.keystore.require(input.persona);
  const connection = await deps.persona(stored);
  if (connection.sub !== input.persona) throw new PersonaError("PERSONA_IDENTITY_MISMATCH");
  const password = newPassword(deps.random);
  const earlierPending = stored.password_pending;
  await deps.keystore.save(input.persona, { ...stored, password_pending: password });
  let hash: string;
  try {
    hash = await passwordHash(password);
  } catch (error) {
    await deps.keystore.save(input.persona, { ...stored, password_pending: earlierPending });
    throw error;
  }
  let answer: unknown;
  try {
    answer = actionResult(await connection.client.callAction({
      action_id: "cai.persona.05.password",
      input: { user_id: input.persona, password_hash: hash },
      idempotency_key: randomUUID(),
    }));
  } catch (error) {
    if (definitelyRejected(error)) {
      await deps.keystore.save(input.persona, { ...stored, password_pending: earlierPending });
      throw new PersonaError(earlierPending ? "PERSONA_PASSWORD_PENDING" : "PERSONA_PASSWORD_REJECTED");
    }
    throw new PersonaError("PERSONA_PASSWORD_UNKNOWN");
  }
  const result = record(answer);
  if (result?.user_id !== input.persona) throw new PersonaError("PERSONA_PASSWORD_UNKNOWN");
  await deps.keystore.save(input.persona, { ...stored, password_current: password, password_pending: null });
  return { user_id: input.persona, password_set_at: typeof result.password_set_at === "string" ? result.password_set_at : null };
}

export type ReissuedPersona = {
  user_id: string;
  email: string;
  club_id: string;
  grant_id: string;
  expires_at: string;
  replayed: boolean;
  keychain: { service: string; name: string };
  next: string;
};

function connectorFailure(error: unknown): { code: string | null; detail: string | null } {
  const details = error instanceof ConnectorClientError ? record(error.details) : null;
  return {
    code: typeof details?.code === "string" ? details.code : null,
    detail: typeof details?.detail === "string" ? details.detail : null,
  };
}

/**
 * persona-grant-reissue v1 § 9: a new grant for an existing persona. The secret is made here and
 * stored as a pending entry first; only its hash is sent. A lost or unclear answer keeps the pending
 * entry, and the same command continues with the same secret (the service answers `replayed` or
 * reissues). The secret never reaches the output.
 */
export async function reissuePersona(
  input: { persona: string; founded_club?: string; yes: boolean },
  deps: PersonaDeps,
): Promise<ReissuedPersona> {
  const persona = input.persona.trim();
  const actingAs = actAsSelection(deps.env);
  // Before anything is read or sent: never the persona itself, never a founded club as founder.
  if (actingAs !== null && actingAs === persona) throw new PersonaError("PERSONA_REISSUE_SELF");
  if (actingAs !== null && input.founded_club !== undefined) throw new PersonaError("PERSONA_ACT_AS_CONFLICT");
  if (!UUID.test(persona)) throw new PersonaError("PERSONA_NOT_IN_KEYCHAIN");
  if (!input.yes) throw new PersonaError("PERSONA_CONFIRMATION_REQUIRED");
  // The fixed DEV targets are checked here, before the key store is touched (§ 3.4).
  const admin = actingAs !== null ? await founder(actingAs, deps) : await deps.admin();
  let pending = await deps.keystore.loadPendingReissue(persona);
  if (!pending) {
    pending = { user_id: persona, client_secret: newGrantSecret(deps.random), created_at: deps.now() };
    await deps.keystore.savePendingReissue(pending);
  }
  const stored = await deps.keystore.load(persona).catch(() => null);
  const founded = actingAs !== null
    ? undefined
    : input.founded_club ?? (stored && stored.club_id !== admin.clubId ? stored.club_id : undefined);
  const body: Json = { user_id: persona, client_secret_hash: grantSecretHash(pending.client_secret) };
  if (founded) body.founded_club_id = founded;
  let answer: unknown;
  try {
    answer = await callAndConfirm(admin.client, "cai.persona.06.reissue", body, randomUUID());
  } catch (error) {
    if (error instanceof PersonaError) throw new PersonaError("PERSONA_REISSUE_UNKNOWN");
    const { code, detail } = connectorFailure(error);
    if (code === "CONFLICT" && detail === "PERSONA_SECRET_REUSED") {
      await deps.keystore.removePendingReissue(persona);
      throw new PersonaError("PERSONA_REISSUE_SUPERSEDED");
    }
    if (code === "CONFLICT" && (detail === "PERSONA_BINDING_AMBIGUOUS" || detail === "PERSONA_SCOPES_EMPTY")) {
      await deps.keystore.removePendingReissue(persona);
      throw new PersonaError("PERSONA_REISSUE_REJECTED");
    }
    if (code === "RATE_LIMITED") throw new PersonaError("PERSONA_REISSUE_RATE");
    // Every other conflict (a running reissue, a held idempotency key) is unclear, not a refusal.
    if (code !== "CONFLICT" && definitelyRejected(error)) {
      await deps.keystore.removePendingReissue(persona);
      throw new PersonaError("PERSONA_REISSUE_REJECTED");
    }
    throw new PersonaError("PERSONA_REISSUE_UNKNOWN");
  }
  const result = record(answer);
  if (
    !result || result.user_id !== persona
    || typeof result.client_id !== "string" || !result.client_id.startsWith("cvg_client_")
    || typeof result.email !== "string" || !result.email
    || typeof result.club_id !== "string" || !UUID.test(result.club_id)
    || typeof result.grant_id !== "string" || typeof result.expires_at !== "string"
  ) {
    // The call may have worked: the pending secret stays for the repeat.
    throw new PersonaError("PERSONA_REISSUE_UNKNOWN");
  }
  const fresh: PersonaRecord = {
    client_id: result.client_id, client_secret: pending.client_secret, email: result.email, club_id: result.club_id,
    password_current: null, password_pending: null,
  };
  await deps.keystore.save(persona, fresh);
  await deps.keystore.removePendingReissue(persona);
  // § 9 Nr. 4: the new grant signs in as exactly this persona.
  const connection = await deps.persona(fresh);
  if (connection.sub !== persona) throw new PersonaError("PERSONA_IDENTITY_MISMATCH");
  return {
    user_id: persona,
    email: result.email,
    club_id: result.club_id,
    grant_id: result.grant_id,
    expires_at: result.expires_at,
    replayed: result.replayed === true,
    keychain: { service: "comvenio-cli-persona", name: `dev|${persona}` },
    next: `comvenio persona password --persona ${persona}`,
  };
}

/** dev-personas-kennwort v2 § B to § D: the service codes the CLI passes on under their own name. */
const PERSONA_SERVICE_CODES: ReadonlySet<string> = new Set([
  "PERSONA_SELF_ONLY", "PERSONA_CLUB_NOT_ALLOWED", "PERSONA_ONLY", "PERSONA_ROLE_FORBIDDEN", "PERSONA_NOT_FOUND",
  "PERSONA_BIRTHDATE_INVALID", "PERSONA_REQUEST_INVALID", "PERSONA_FAMILY_ONLY", "PERSONA_MEMBER_CONFLICT",
  "PERSONA_HOME_CLUB", "PERSONA_NOT_MEMBER", "PERSONA_MEMBERSHIP_CHANGED", "PERSONA_FOREIGN_MEMBERSHIP",
  // v2.1 § 2.20 and member-service S7 (handed on by the auth-service at the join).
  "PERSONA_SCOPE_REQUIRED", "PERSONA_NOT_ACTIVE", "PERSONA_DEPENDENTS_REMAIN", "PERSONA_BINDING_AMBIGUOUS",
  "PERSONA_JOIN_UNFINISHED",
]);

/** § E Nr. 3: a promised refusal of the service becomes the CLI error of the same code; else the error itself. */
function servicePersonaError(error: unknown): unknown {
  const { detail } = connectorFailure(error);
  const code = detail?.split(/[\s(:]/u)[0] ?? "";
  return PERSONA_SERVICE_CODES.has(code) && code in PERSONA_ERRORS ? new PersonaError(code as PersonaErrorCode) : error;
}

/**
 * v2 § E Nr. 2: the persona's own grant from the key store, like `persona password` (v1 § 3.3). A
 * selection COMVENIO_AS_PERSONA of another persona is refused before anything is read or sent; the
 * token has to name exactly this persona.
 */
async function ownPersonaConnection(persona: string, deps: PersonaDeps): Promise<PersonaConnection> {
  assertActAsAllows(persona, deps.env);
  if (!UUID.test(persona)) throw new PersonaError("PERSONA_NOT_IN_KEYCHAIN");
  const stored = await deps.keystore.require(persona);
  const connection = await deps.persona(stored);
  if (connection.sub !== persona) throw new PersonaError("PERSONA_IDENTITY_MISMATCH");
  return connection;
}

const BIRTHDATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u;

/**
 * v2 § B.1: the persona sets (YYYY-MM-DD) or removes (null) its own birthdate. v2.1 § 2.15: the
 * answer is only {user_id, birthdate_set}; the day itself never appears in an output or an error.
 */
export async function setPersonaBirthdate(
  input: { persona: string; birthdate: string | null },
  deps: PersonaDeps,
): Promise<{ user_id: string; birthdate_set: boolean }> {
  const persona = input.persona.trim();
  if (input.birthdate !== null && !BIRTHDATE.test(input.birthdate)) throw new PersonaError("PERSONA_BIRTHDATE_INVALID");
  const connection = await ownPersonaConnection(persona, deps);
  let answer: unknown;
  try {
    answer = actionResult(await connection.client.callAction({
      action_id: "cai.persona.07.birthdate",
      input: { user_id: persona, birthdate: input.birthdate },
      idempotency_key: randomUUID(),
    }));
  } catch (error) {
    throw servicePersonaError(error);
  }
  const result = record(answer);
  // The action answers {user_id, birthdate_set}; it must say what was asked for (set or removed).
  if (result?.user_id !== persona || result.birthdate_set !== (input.birthdate !== null)) {
    throw new PersonaError("PERSONA_ANSWER_INVALID");
  }
  return { user_id: persona, birthdate_set: result.birthdate_set };
}

/** v2 § C.2: the persona joins a club of its test family; the target travels as target_club_id. */
export async function joinPersonaClub(
  input: { persona: string; club: string },
  deps: PersonaDeps,
): Promise<{ user_id: string; club_id: string; member_id: string | null }> {
  const persona = input.persona.trim();
  const club = input.club.trim();
  if (!UUID.test(club)) throw new PersonaError("PERSONA_REQUEST_INVALID");
  const connection = await ownPersonaConnection(persona, deps);
  let answer: unknown;
  try {
    answer = actionResult(await connection.client.callAction({
      action_id: "cai.persona.08.club_join",
      input: { user_id: persona, target_club_id: club },
      idempotency_key: randomUUID(),
    }));
  } catch (error) {
    throw servicePersonaError(error);
  }
  const result = record(answer);
  if (result?.user_id !== persona || result.club_id !== club) throw new PersonaError("PERSONA_ANSWER_INVALID");
  return { user_id: persona, club_id: club, member_id: typeof result.member_id === "string" ? result.member_id : null };
}

export type PersonaClubLeave =
  | { left: true; user_id: string; club_id: string }
  | { left: false; preview: string; user_id: string; club_id: string; next: string };

/**
 * v2 § C.4: leaving is a critical write. Without --yes only the connector's preview is made and
 * shown (nothing is confirmed, nothing changes); with --yes the preview is confirmed.
 */
export async function leavePersonaClub(
  input: { persona: string; club: string; yes: boolean },
  deps: PersonaDeps,
): Promise<PersonaClubLeave> {
  const persona = input.persona.trim();
  const club = input.club.trim();
  if (!UUID.test(club)) throw new PersonaError("PERSONA_REQUEST_INVALID");
  const connection = await ownPersonaConnection(persona, deps);
  const body: Json = { user_id: persona, target_club_id: club };
  const key = randomUUID();
  try {
    if (!input.yes) {
      const preview = await connection.client.callAction({ action_id: "cai.persona.09.club_leave", input: body, idempotency_key: key });
      const confirmation = record(preview.confirmation);
      if (typeof confirmation?.preview_id !== "string") throw new PersonaError("PERSONA_ANSWER_INVALID");
      // The confirmation widget carries the connector's summary in data.preview.safe_summary.
      const shown = record(record(preview.data)?.preview)?.safe_summary;
      const summary = typeof shown === "string" ? shown : `Beendet die Mitgliedschaft der Test-Persona ${persona} im Verein ${club}.`;
      return {
        left: false, preview: summary, user_id: persona, club_id: club,
        next: `comvenio persona leave-club --persona ${persona} --club ${club} --yes`,
      };
    }
    const result = record(await callAndConfirm(connection.client, "cai.persona.09.club_leave", body, key));
    if (result?.left !== true || result.user_id !== persona || result.club_id !== club) throw new PersonaError("PERSONA_ANSWER_INVALID");
    return { left: true, user_id: persona, club_id: club };
  } catch (error) {
    if (error instanceof PersonaError) throw error;
    throw servicePersonaError(error);
  }
}

/** § 6.4: 03 with confirmation; the key store entry goes only after `{deleted: true, id}`. */
export async function deletePersona(
  input: { persona: string; founded_club?: string; yes: boolean },
  deps: PersonaDeps,
): Promise<{ deleted: true; id: string; keychain_removed: boolean }> {
  // own-club v1.1 § 5.3: under COMVENIO_AS_PERSONA the founder deletes another persona of its test
  // club on its own grant; itself and founded clubs stay refused, before anything is read or sent.
  const actingAs = actAsSelection(deps.env);
  if (actingAs !== null && (actingAs === input.persona.trim() || input.founded_club !== undefined)) {
    throw new PersonaError("PERSONA_ACT_AS_CONFLICT");
  }
  if (!UUID.test(input.persona)) throw new PersonaError("PERSONA_NOT_IN_KEYCHAIN");
  if (!input.yes) throw new PersonaError("PERSONA_CONFIRMATION_REQUIRED");
  const admin = actingAs !== null ? await founder(actingAs, deps) : await deps.admin();
  const stored = await deps.keystore.load(input.persona);
  const founded = actingAs !== null
    ? undefined
    : input.founded_club ?? (stored && stored.club_id !== admin.clubId ? stored.club_id : undefined);
  const body: Json = { user_id: input.persona };
  if (founded) body.founded_club_id = founded;
  let answer: unknown;
  try {
    answer = await callAndConfirm(admin.client, "cai.persona.03.delete", body, randomUUID());
  } catch (error) {
    // v2 § D, § E Nr. 4: 409 PERSONA_MEMBERSHIP_CHANGED or PERSONA_FOREIGN_MEMBERSHIP name the next
    // step, never a club; the key store entry stays.
    throw servicePersonaError(error);
  }
  const result = record(answer);
  if (result?.deleted !== true || result.id !== input.persona) throw new PersonaError("PERSONA_DELETE_UNCONFIRMED");
  const listed = deps.keystore.listed().includes(input.persona);
  if (stored || listed) await deps.keystore.remove(input.persona);
  // The persona's finance device key goes with it: nobody can sign in as the persona any more.
  await deps.deviceKey(input.persona).remove();
  return { deleted: true, id: input.persona, keychain_removed: Boolean(stored) };
}

async function listedIds(client: CliConnectorClient, foundedClub?: string): Promise<Set<string>> {
  const answer = actionResult(await client.callAction({
    action_id: "cai.persona.02.list",
    input: foundedClub ? { founded_club_id: foundedClub } : {},
  }));
  if (!Array.isArray(answer)) throw new PersonaError("PERSONA_ANSWER_INVALID");
  return new Set(answer.map(record).flatMap((row) => (typeof row?.user_id === "string" ? [row.user_id] : [])));
}

/**
 * § 6.4: removes key store entries of personas that no longer exist. The list shows only
 * personas with an active grant, so a missing row alone proves nothing (a revoked grant, another
 * origin club): an entry goes only when the persona is not listed AND the DEV issuer refuses its
 * grant. Then nothing the entry holds can act any more. Every other case stays (unverified), also
 * an entry whose club the admin cannot list. Pending grant secrets older than 24 hours can no
 * longer be resumed and go as well.
 */
export async function forgetPersonas(deps: PersonaDeps): Promise<{ removed: string[]; kept: string[]; unverified: string[]; pending_removed: number }> {
  const admin = await deps.admin();
  const own = await listedIds(admin.client);
  const others = new Map<string, Set<string> | null>();
  const removed: string[] = [];
  const kept: string[] = [];
  const unverified: string[] = [];
  for (const id of deps.keystore.listed()) {
    const stored = await deps.keystore.load(id);
    if (!stored) {
      await deps.keystore.remove(id);
      await deps.deviceKey(id).remove();
      removed.push(id);
      continue;
    }
    let ids: Set<string> | null = own;
    if (stored.club_id !== admin.clubId) {
      if (!others.has(stored.club_id)) {
        try {
          others.set(stored.club_id, await listedIds(admin.client, stored.club_id));
        } catch {
          others.set(stored.club_id, null);
        }
      }
      ids = others.get(stored.club_id) ?? null;
    }
    if (ids?.has(id)) {
      kept.push(id);
      continue;
    }
    let refused = false;
    try {
      await deps.persona(stored);
    } catch (error) {
      refused = isPersonaError(error, "PERSONA_GRANT_REJECTED");
    }
    if (ids !== null && refused) {
      await deps.keystore.remove(id);
      await deps.deviceKey(id).remove();
      removed.push(id);
    } else {
      unverified.push(id);
    }
  }
  let pendingRemoved = 0;
  const now = deps.now();
  const readable = new Set((await deps.keystore.loadPending()).filter((entry) => now - entry.created_at < DAY_MS).map((entry) => entry.idempotency_key));
  for (const key of deps.keystore.pendingKeys()) {
    if (readable.has(key)) continue;
    await deps.keystore.removePending(key);
    pendingRemoved += 1;
  }
  return { removed, kept, unverified, pending_removed: pendingRemoved };
}
