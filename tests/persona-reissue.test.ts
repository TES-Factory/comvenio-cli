// Contract persona-grant-reissue v1, part comvenio-cli (§ 9; A1, A4, F12, F13, F15, F18).
// Offline: the connector and the DEV issuer are answered by a recording fetch; the key store is
// in memory. Synthetic identifiers and values only.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { ComvenioCliState, StoredComvenioCliState } from "../src/auth.ts";
import { isPersonaError } from "../src/persona/errors.ts";
import { adminConnection, personaConnection, reissuePersona, type PersonaDeps } from "../src/persona/flows.ts";
import { memoryBackend, memoryIndex, PersonaKeyStore, type PersonaRecord } from "../src/persona/keystore.ts";
import { grantSecretHash, newGrantSecret } from "../src/persona/secrets.ts";
import { PERSONA_TARGETS } from "../src/persona/targets.ts";

const CLUB = "57eb2f95-0000-4000-8000-000000000001";
const PERSONA = "33333333-3333-4333-8333-333333333333";
const OTHER = "55555555-5555-4555-8555-555555555555";
const GRANT = "44444444-4444-4444-8444-444444444444";
const OLD_GRANT = "66666666-6666-4666-8666-666666666666";
const NEW_CLIENT = `cvg_client_${"b".repeat(24)}`;
const random = (size: number) => Buffer.alloc(size, 0x4d);
const SECRET = newGrantSecret(random);

function jwt(sub: string, extra: Record<string, unknown> = {}): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part({ sub, client_kind: "machine", ...extra })}.signature`;
}

const devStored = (): StoredComvenioCliState => ({
  schemaVersion: 3, gatewayBaseUrl: PERSONA_TARGETS.gateway, environment: "dev",
  connector: { clientId: `${PERSONA_TARGETS.auth}/oauth/clients/comvenio-cli`, resource: PERSONA_TARGETS.connector, scopes: ["club.read", "club.write"], clubId: CLUB },
});

const devState = (): ComvenioCliState => ({
  schemaVersion: 3, gatewayBaseUrl: PERSONA_TARGETS.gateway, environment: "dev", clubId: CLUB,
  connectorToken: jwt("77777777-7777-4777-8777-777777777777", { aud: PERSONA_TARGETS.connector, club_id: CLUB }),
  authMode: "oauth", oauth: devStored().connector,
});

const reissued = (extra: Record<string, unknown> = {}) => ({
  user_id: PERSONA, club_id: CLUB, email: "persona-gast-1@personas.comvenio.internal", grant_id: GRANT,
  client_id: NEW_CLIENT, expires_at: "2027-01-13T10:00:00+00:00", revoked_grant_ids: [OLD_GRANT],
  founded_club_id: null, replayed: false, ...extra,
});

type Captured = { url: string; body: string };
type Handler = (tool: string, args: Record<string, unknown>) => Response | Promise<Response>;

describe("persona reissue (§ 9)", () => {
  const originalFetch = globalThis.fetch;
  let captured: Captured[];
  let handler: Handler;
  let keystore: PersonaKeyStore;
  let secrets: Map<string, string>;

  const rpc = (body: Record<string, unknown>, result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result });
  const structured = (result: unknown) => ({ structuredContent: { action_id: "cai.persona.06.reissue", result } });
  const preview = (key: string) => ({
    structuredContent: { widget: "confirmation" },
    _meta: { "comvenio/confirmation": { preview_id: "p-1", confirmation_token: "t-1", idempotency_key: key } },
  });
  const failure = (code: string, detail?: string) => ({
    isError: true, structuredContent: { error: code.toLowerCase(), code, ...(detail ? { detail } : {}) }, content: [{ type: "text", text: code }],
  });
  /** Preview first, then the confirmation answers with `confirm`. */
  const confirmed = (confirm: () => unknown): Handler => (tool, args) => (tool === "action_confirm"
    ? Response.json(confirm())
    : Response.json(preview(String(args.idempotency_key))));

  beforeEach(() => {
    captured = [];
    secrets = new Map();
    keystore = new PersonaKeyStore(() => memoryBackend(secrets), memoryIndex());
    handler = () => Response.json({ detail: "unexpected" }, { status: 500 });
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
      const body = await request.text();
      captured.push({ url: request.url, body });
      if (request.url === `${PERSONA_TARGETS.auth}/oauth/token`) {
        const form = new URLSearchParams(body);
        const sub = form.get("client_secret") === SECRET && form.get("client_id") === NEW_CLIENT ? PERSONA : OTHER;
        return Response.json({ access_token: jwt(sub), token_type: "Bearer", expires_in: 900, scope: "club.read club.write" });
      }
      if (request.url === PERSONA_TARGETS.connector) {
        const parsed = JSON.parse(body) as { params: { name: string; arguments: Record<string, unknown> } };
        return rpc(JSON.parse(body), await (await handler(parsed.params.name, parsed.params.arguments)).json());
      }
      return Response.json({ detail: "unexpected" }, { status: 599 });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function deps(overrides: Partial<PersonaDeps> = {}): PersonaDeps {
    return {
      env: {},
      keystore,
      admin: () => adminConnection({}, devStored, async (stored) => ({ ...devState(), oauth: stored.connector })),
      persona: (stored) => personaConnection(stored, {}),
      random,
      now: () => 1_000_000,
      deviceKey: () => ({ remove: async () => undefined }),
      ...overrides,
    };
  }

  const pending = () => secrets.get(`dev|reissue|${PERSONA}`) ?? null;
  const connectorCalls = () => captured.filter((entry) => entry.url === PERSONA_TARGETS.connector)
    .map((entry) => JSON.parse(entry.body) as { params: { name: string; arguments: Record<string, unknown> } });
  const sentHashes = () => connectorCalls().flatMap((call) => {
    const input = call.params.arguments.input as Record<string, unknown> | undefined;
    return typeof input?.client_secret_hash === "string" ? [input.client_secret_hash] : [];
  });
  const everything = () => `${captured.map((entry) => `${entry.url}\n${entry.body}`).join("\n")}`;

  test("without --yes nothing is read, stored or sent", async () => {
    const error = await reissuePersona({ persona: PERSONA, yes: false }, deps()).catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_CONFIRMATION_REQUIRED")).toBe(true);
    expect(captured).toEqual([]);
    expect(secrets.size).toBe(0);
  });

  test("A1: a sign-in that is not the fixed DEV target sends nothing and stores nothing", async () => {
    const prod = (): StoredComvenioCliState => ({ ...devStored(), gatewayBaseUrl: "https://api.comvenio.app", environment: "prod" });
    const error = await reissuePersona({ persona: PERSONA, yes: true }, deps({
      admin: () => adminConnection({}, prod, async (stored) => ({ ...devState(), oauth: stored.connector })),
    })).catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_TARGET_NOT_DEV")).toBe(true);
    expect(captured).toEqual([]);
    expect(secrets.size).toBe(0);
  });

  test("the persona itself under COMVENIO_AS_PERSONA is refused before anything", async () => {
    const error = await reissuePersona({ persona: PERSONA, yes: true }, deps({ env: { COMVENIO_AS_PERSONA: PERSONA } }))
      .catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_REISSUE_SELF")).toBe(true);
    expect(captured).toEqual([]);
    expect(secrets.size).toBe(0);
  });

  test("F12: without an entry, the new secret lands in the key store, the output names no secret", async () => {
    handler = confirmed(() => structured(reissued()));
    const result = await reissuePersona({ persona: PERSONA, yes: true }, deps());
    expect(connectorCalls().map((call) => call.params.name)).toEqual(["cv_persona_06_reissue", "action_confirm"]);
    expect(sentHashes()).toEqual([grantSecretHash(SECRET)]);
    const stored = await keystore.require(PERSONA);
    expect(stored).toEqual({ client_id: NEW_CLIENT, client_secret: SECRET, email: "persona-gast-1@personas.comvenio.internal",
      club_id: CLUB, password_current: null, password_pending: null } satisfies PersonaRecord);
    expect(pending()).toBeNull();
    // Signed in with the new grant afterwards (§ 9 Nr. 4).
    expect(captured.some((entry) => entry.url === `${PERSONA_TARGETS.auth}/oauth/token`)).toBe(true);
    expect(result).toMatchObject({ user_id: PERSONA, grant_id: GRANT, club_id: CLUB, replayed: false,
      keychain: { service: "comvenio-cli-persona", name: `dev|${PERSONA}` } });
    // A4: the secret travels only in the form body to the DEV issuer, never to the connector or in the result.
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(connectorCalls().map((call) => JSON.stringify(call))).not.toContain(SECRET);
    expect(JSON.stringify(connectorCalls())).not.toContain(SECRET);
  });

  test("an old entry is overwritten, its password is unknown afterwards", async () => {
    await keystore.save(PERSONA, { client_id: `cvg_client_${"c".repeat(24)}`, client_secret: `cvgs_${"O".repeat(43)}`,
      email: "persona-gast-1@personas.comvenio.internal", club_id: CLUB, password_current: "old-password", password_pending: null });
    handler = confirmed(() => structured(reissued()));
    await reissuePersona({ persona: PERSONA, yes: true }, deps());
    const stored = await keystore.require(PERSONA);
    expect(stored.client_secret).toBe(SECRET);
    expect(stored.password_current).toBeNull();
  });

  test("F13: a replayed answer counts like a success with the same secret", async () => {
    handler = confirmed(() => structured(reissued({ replayed: true, revoked_grant_ids: [] })));
    const result = await reissuePersona({ persona: PERSONA, yes: true }, deps());
    expect(result.replayed).toBe(true);
    expect((await keystore.require(PERSONA)).client_secret).toBe(SECRET);
    expect(pending()).toBeNull();
  });

  const unclear: Array<[string, () => unknown, string]> = [
    ["409 PERSONA_REISSUE_RUNNING", () => failure("CONFLICT", "PERSONA_REISSUE_RUNNING"), "PERSONA_REISSUE_UNKNOWN"],
    ["429", () => failure("RATE_LIMITED"), "PERSONA_REISSUE_RATE"],
    ["502/503", () => failure("UPSTREAM_UNAVAILABLE"), "PERSONA_REISSUE_UNKNOWN"],
    ["timeout", () => failure("UPSTREAM_TIMEOUT"), "PERSONA_REISSUE_UNKNOWN"],
    ["unknown conflict", () => failure("CONFLICT"), "PERSONA_REISSUE_UNKNOWN"],
  ];
  for (const [name, answer, code] of unclear) {
    test(`F18: ${name} keeps the pending entry and the repeat sends the same secret`, async () => {
      handler = confirmed(answer);
      const error = await reissuePersona({ persona: PERSONA, yes: true }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, code as never)).toBe(true);
      expect(String((error as Error).message)).not.toContain(SECRET);
      expect(pending()).not.toBeNull();
      expect(await keystore.load(PERSONA)).toBeNull();
      handler = confirmed(() => structured(reissued({ replayed: true, revoked_grant_ids: [] })));
      // Another random source on the second run: the pending secret must still win.
      await reissuePersona({ persona: PERSONA, yes: true }, deps({ random: (size) => Buffer.alloc(size, 0x21) }));
      expect(new Set(sentHashes())).toEqual(new Set([grantSecretHash(SECRET)]));
      expect((await keystore.require(PERSONA)).client_secret).toBe(SECRET);
      expect(pending()).toBeNull();
    });
  }

  test("F15: PERSONA_SECRET_REUSED drops the pending entry and reports SUPERSEDED", async () => {
    handler = confirmed(() => failure("CONFLICT", "PERSONA_SECRET_REUSED"));
    const error = await reissuePersona({ persona: PERSONA, yes: true }, deps()).catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_REISSUE_SUPERSEDED")).toBe(true);
    expect(pending()).toBeNull();
    expect(await keystore.load(PERSONA)).toBeNull();
  });

  const refused: Array<[string, () => unknown]> = [
    ["403", () => failure("PERMISSION_DENIED")],
    ["404", () => failure("NOT_FOUND")],
    ["422", () => failure("VALIDATION_FAILED")],
    ["409 PERSONA_BINDING_AMBIGUOUS", () => failure("CONFLICT", "PERSONA_BINDING_AMBIGUOUS")],
    ["409 PERSONA_SCOPES_EMPTY", () => failure("CONFLICT", "PERSONA_SCOPES_EMPTY")],
  ];
  for (const [name, answer] of refused) {
    test(`a refusal (${name}) wrote nothing: the pending entry goes`, async () => {
      handler = confirmed(answer);
      const error = await reissuePersona({ persona: PERSONA, yes: true }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_REISSUE_REJECTED")).toBe(true);
      expect(pending()).toBeNull();
      expect(await keystore.load(PERSONA)).toBeNull();
    });
  }

  test("an answer for another persona is not stored and keeps the pending entry", async () => {
    handler = confirmed(() => structured(reissued({ user_id: OTHER })));
    const error = await reissuePersona({ persona: PERSONA, yes: true }, deps()).catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_REISSUE_UNKNOWN")).toBe(true);
    expect(await keystore.load(PERSONA)).toBeNull();
    expect(pending()).not.toBeNull();
  });

  test("the sign-in with the new grant must name the persona", async () => {
    handler = confirmed(() => structured(reissued({ client_id: `cvg_client_${"d".repeat(24)}` })));
    const error = await reissuePersona({ persona: PERSONA, yes: true }, deps()).catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_IDENTITY_MISMATCH")).toBe(true);
  });

  test("the founded club of a stored entry travels as founded_club_id", async () => {
    const founded = "22222222-2222-4222-8222-222222222222";
    await keystore.save(PERSONA, { client_id: NEW_CLIENT, client_secret: `cvgs_${"O".repeat(43)}`,
      email: "persona-gast-1@personas.comvenio.internal", club_id: founded, password_current: null, password_pending: null });
    handler = confirmed(() => structured(reissued({ club_id: founded, founded_club_id: founded })));
    await reissuePersona({ persona: PERSONA, yes: true }, deps());
    const first = connectorCalls()[0]!.params.arguments.input as Record<string, unknown>;
    expect(first.founded_club_id).toBe(founded);
    expect(everything()).not.toContain(`cvgs_${"O".repeat(43)}`);
  });
});
