// Contract dev-personas-kennwort v1, part comvenio-cli (§ 2.2, § 2.5, § 3.3, § 4.3, § 6, § 12).
// Offline: the connector and the DEV issuer are answered by a recording fetch; the key store is
// in memory. Synthetic identifiers and values only.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { ComvenioCliState, StoredComvenioCliState } from "../src/auth.ts";
import { checkApp, cleanEnvironment, DEFAULT_PROXY_TARGET, dotenvValues, loopbackTarget } from "../src/persona/app.ts";
import { fetchMachineAccessToken, refreshOAuthCredentials, type OAuthRuntime } from "../src/oauth/client.ts";
import { isPersonaError } from "../src/persona/errors.ts";
import {
  adminConnection,
  createPersona,
  deletePersona,
  forgetPersonas,
  foundClubPersona,
  personaConnection,
  setPersonaPassword,
  tokenSubject,
  type PersonaDeps,
} from "../src/persona/flows.ts";
import { memoryBackend, memoryIndex, PersonaKeyStore, type PersonaRecord } from "../src/persona/keystore.ts";
import { grantSecretHash, newGrantSecret, PASSWORD_HASH_FORM } from "../src/persona/secrets.ts";
import { memorySessions, type PersonaSession } from "../src/persona/sessions.ts";
import { PERSONA_TARGETS, personaRuntime } from "../src/persona/targets.ts";
import { freeLoopbackPort, personaBrowserArgs, startWebLogin, webLogout, type Child, type WebLoginDeps } from "../src/persona/weblogin.ts";

const CLUB = "57eb2f95-0000-4000-8000-000000000001";
const PERSONA_ID = "33333333-3333-4333-8333-333333333333";
const FOUNDED = "22222222-2222-4222-8222-222222222222";
const PERSONA = "33333333-3333-4333-8333-333333333333";
const OTHER = "55555555-5555-4555-8555-555555555555";
const CLIENT_ID = `cvg_client_${"a".repeat(24)}`;
const SYNTH_SECRET = `cvgs_${"Q".repeat(43)}`;
const SYNTH_PASSWORD = "synthetic-password-0123456789-ABCDEFGHIJ";

type Captured = { url: string; body: string; authorization: string | null; redirect: string };
const REVOKED_SECRET = `cvgs_${"R".repeat(43)}`;

function jwt(sub: string, extra: Record<string, unknown> = {}): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part({ sub, client_kind: "machine", ...extra })}.signature`;
}

/** The admin's connector token as the DEV issuer makes it: audience and club in the claims. */
const adminToken = (club: string, aud: string = "https://mcpdev.comvenio.app/cli") => jwt("77777777-7777-4777-8777-777777777777", { aud, club_id: club });

const devStored = (): StoredComvenioCliState => ({
  schemaVersion: 3,
  gatewayBaseUrl: PERSONA_TARGETS.gateway,
  environment: "dev",
  connector: { clientId: `${PERSONA_TARGETS.auth}/oauth/clients/comvenio-cli`, resource: PERSONA_TARGETS.connector, scopes: ["club.read", "club.write"], clubId: CLUB },
});

const devState = (): ComvenioCliState => ({
  schemaVersion: 3, gatewayBaseUrl: PERSONA_TARGETS.gateway, environment: "dev", clubId: CLUB,
  connectorToken: adminToken(CLUB), authMode: "oauth", oauth: devStored().connector,
});

function record(overrides: Partial<PersonaRecord> = {}): PersonaRecord {
  return {
    client_id: CLIENT_ID, client_secret: SYNTH_SECRET, email: "persona-gast-1@personas.comvenio.internal", club_id: CLUB,
    password_current: null, password_pending: null, ...overrides,
  };
}

type Handler = (tool: string, args: Record<string, unknown>) => Response | Promise<Response>;

describe("persona commands", () => {
  const originalFetch = globalThis.fetch;
  let captured: Captured[];
  let handler: Handler;
  let keystore: PersonaKeyStore;
  let secrets: Map<string, string>;
  let index: ReturnType<typeof memoryIndex>;
  let deviceKeysRemoved: string[];

  const rpc = (body: Record<string, unknown>, result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result });
  const structured = (actionId: string, result: unknown) => ({ structuredContent: { action_id: actionId, result } });
  const preview = (key: string) => ({
    structuredContent: { widget: "confirmation" },
    _meta: { "comvenio/confirmation": { preview_id: "p-1", confirmation_token: "t-1", idempotency_key: key } },
  });
  const failure = (code: string) => ({ isError: true, structuredContent: { error: code.toLowerCase(), code }, content: [{ type: "text", text: code }] });

  beforeEach(() => {
    captured = [];
    deviceKeysRemoved = [];
    secrets = new Map();
    index = memoryIndex();
    keystore = new PersonaKeyStore(() => memoryBackend(secrets), index);
    handler = () => Response.json({ detail: "unexpected" }, { status: 500 });
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
      const body = await request.text();
      captured.push({ url: request.url, body, authorization: request.headers.get("authorization"), redirect: request.redirect });
      if (request.url === `${PERSONA_TARGETS.auth}/oauth/token`) {
        const form = new URLSearchParams(body);
        if (form.get("client_secret") === REVOKED_SECRET) return Response.json({ error: "invalid_client" }, { status: 401 });
        const sub = form.get("client_secret") === SYNTH_SECRET ? PERSONA : OTHER;
        return Response.json({ access_token: jwt(sub), token_type: "Bearer", expires_in: 900, scope: "club.read club.write" });
      }
      if (request.url === PERSONA_TARGETS.connector) {
        const parsed = JSON.parse(body) as { params: { name: string; arguments: Record<string, unknown> } };
        const answer = await handler(parsed.params.name, parsed.params.arguments);
        if (answer.headers.get("x-raw") === "1") return answer;
        return rpc(JSON.parse(body), await answer.json());
      }
      return Response.json({ detail: "unexpected" }, { status: 599 });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function deps(overrides: Partial<PersonaDeps> = {}): PersonaDeps {
    let counter = 0;
    return {
      env: {},
      keystore,
      admin: () => adminConnection({}, devStored, async (stored) => ({ ...devState(), oauth: stored.connector })),
      persona: (stored) => personaConnection(stored, {}),
      // Deterministic synthetic randomness: grant secret and password are known to the test.
      random: (size) => Buffer.alloc(size, 0x41 + (counter++ % 20)),
      now: () => 1_000_000,
      deviceKey: (id) => ({ remove: async () => { deviceKeysRemoved.push(id); } }),
      ...overrides,
    };
  }

  const allText = () => captured.map((entry) => `${entry.url}\n${entry.body}\n${entry.authorization ?? ""}`).join("\n");

  describe("fixed DEV targets (§ 2.2) and swapped targets (§ 2.5)", () => {
    test("the runtime is the fixed DEV triple, whatever the environment says", () => {
      const runtime = personaRuntime({ COMVENIO_ENV: "prod", COMVENIO_CLIENT_ID: CLIENT_ID });
      expect(runtime.gatewayBaseUrl).toBe("https://apidev.comvenio.app");
      expect(runtime.issuer).toBe("https://apidev.comvenio.app/auth");
      expect(runtime.resource).toBe("https://mcpdev.comvenio.app/cli");
    });

    test("COMVENIO_EXPECT_CONNECTOR must name the same connector", () => {
      expect(() => personaRuntime({ COMVENIO_EXPECT_CONNECTOR: "https://mcp.comvenio.app/cli" })).toThrow();
      expect(personaRuntime({ COMVENIO_EXPECT_CONNECTOR: "https://mcpdev.comvenio.app/cli" }).resource).toBe(PERSONA_TARGETS.connector);
    });

    for (const [name, stored] of [
      ["CLI resource on PROD", { ...devStored(), connector: { ...devStored().connector, resource: "https://mcp.comvenio.app/cli" } }],
      ["gateway on PROD", { ...devStored(), gatewayBaseUrl: "https://api.comvenio.app" }],
      ["foreign OAuth client", { ...devStored(), connector: { ...devStored().connector, clientId: "https://api.comvenio.app/auth/oauth/clients/comvenio-cli" } }],
    ] as const) {
      test(`admin sign-in with ${name}: no body and no credentials leave, no secret is made`, async () => {
        let loaded = false;
        const error = await createPersona({ first_name: "Gast" }, deps({
          admin: () => adminConnection({}, () => stored as StoredComvenioCliState, async () => { loaded = true; return devState(); }),
        })).catch((caught: unknown) => caught);
        expect(isPersonaError(error, "PERSONA_TARGET_NOT_DEV")).toBe(true);
        expect(loaded).toBe(false);
        expect(captured).toEqual([]);
        expect(secrets.size).toBe(0);
      });
    }

    for (const [name, targets] of [
      ["auth base of the machine sign-in on PROD", { ...PERSONA_TARGETS, gateway: "https://api.comvenio.app" }],
      ["connector on PROD", { ...PERSONA_TARGETS, connector: "https://mcp.comvenio.app/cli" }],
      ["look-alike gateway", { ...PERSONA_TARGETS, gateway: "https://apidev.comvenio.app.example.test" }],
    ] as const) {
      test(`persona sign-in with ${name}: the grant secret is not sent`, async () => {
        const error = await personaConnection(record(), {}, targets).catch((caught: unknown) => caught);
        expect(isPersonaError(error, "PERSONA_TARGET_NOT_DEV")).toBe(true);
        expect(captured).toEqual([]);
      });
    }

    test("the persona sign-in sends the secret only in the form body to the DEV issuer", async () => {
      const connection = await personaConnection(record(), { COMVENIO_ENV: "prod", COMVENIO_CLIENT_SECRET: "cvgs_other" });
      expect(connection.sub).toBe(PERSONA);
      expect(captured.map((entry) => entry.url)).toEqual(["https://apidev.comvenio.app/auth/oauth/token"]);
      expect(new URLSearchParams(captured[0]!.body).get("resource")).toBe(PERSONA_TARGETS.connector);
    });

    test("a machine grant in the environment: the admin steps refuse and never read the human sign-in", async () => {
      for (const env of [{ COMVENIO_CLIENT_ID: CLIENT_ID, COMVENIO_CLIENT_SECRET: SYNTH_SECRET }, { COMVENIO_CLIENT_ID: CLIENT_ID }, { COMVENIO_CLIENT_SECRET: SYNTH_SECRET }]) {
        let read = 0;
        let loaded = 0;
        const error = await adminConnection(env, () => { read += 1; return devStored(); }, async () => { loaded += 1; return devState(); }).catch((caught: unknown) => caught);
        expect(isPersonaError(error, "PERSONA_MACHINE_GRANT_SET")).toBe(true);
        expect([read, loaded]).toEqual([0, 0]);
      }
      expect(captured).toEqual([]);
    });

    test("the sign-in is read once and exactly the checked snapshot is loaded; COMVENIO_EXPECT_CLUB binds the club", async () => {
      let reads = 0;
      const snapshot = devStored();
      const handed: StoredComvenioCliState[] = [];
      const connection = await adminConnection({}, () => { reads += 1; return snapshot; }, async (stored) => { handed.push(stored); return devState(); });
      expect(reads).toBe(1);
      expect(handed).toEqual([snapshot]);
      expect(handed[0]).toBe(snapshot);
      expect(connection.clubId).toBe(CLUB);
      let loaded = false;
      const other = await adminConnection({ COMVENIO_EXPECT_CLUB: OTHER }, devStored, async () => { loaded = true; return devState(); }).catch((caught: unknown) => caught);
      expect(isPersonaError(other, "PERSONA_CLUB_NOT_EXPECTED")).toBe(true);
      expect(loaded).toBe(false);
      expect((await adminConnection({ COMVENIO_EXPECT_CLUB: CLUB }, devStored, async () => devState())).clubId).toBe(CLUB);
      // A loaded state of another club than the checked one is refused as well.
      const moved = await adminConnection({}, devStored, async () => ({ ...devState(), clubId: OTHER })).catch((caught: unknown) => caught);
      expect(isPersonaError(moved, "PERSONA_TARGET_NOT_DEV")).toBe(true);
      // The token stored apart from the file belongs to another sign-in: its own club decides.
      const otherToken = await adminConnection({}, devStored, async () => ({ ...devState(), connectorToken: adminToken(OTHER) })).catch((caught: unknown) => caught);
      expect(isPersonaError(otherToken, "PERSONA_TARGET_NOT_DEV")).toBe(true);
      const expectedOther = await adminConnection({ COMVENIO_EXPECT_CLUB: CLUB }, devStored, async () => ({ ...devState(), connectorToken: adminToken(OTHER) })).catch((caught: unknown) => caught);
      expect(isPersonaError(expectedOther, "PERSONA_CLUB_NOT_EXPECTED")).toBe(true);
      const prodToken = await adminConnection({}, devStored, async () => ({ ...devState(), connectorToken: adminToken(CLUB, "https://mcp.comvenio.app/cli") })).catch((caught: unknown) => caught);
      expect(isPersonaError(prodToken, "PERSONA_TARGET_NOT_DEV")).toBe(true);
      const opaque = await adminConnection({}, devStored, async () => ({ ...devState(), connectorToken: "opaque-token" })).catch((caught: unknown) => caught);
      expect(isPersonaError(opaque, "PERSONA_TARGET_NOT_DEV")).toBe(true);
      expect(captured).toEqual([]);
    });

    test("every request with a secret or token refuses redirects", async () => {
      await keystore.save(PERSONA, record());
      handler = () => Response.json(structured("cai.persona.05.password", { user_id: PERSONA, password_set_at: "2026-12-10T10:00:00+00:00" }));
      await setPersonaPassword({ persona: PERSONA }, deps());
      handler = () => Response.json(structured("cai.persona.02.list", []));
      await (await deps().admin()).client.callAction({ action_id: "cai.persona.02.list", input: {} });
      expect(captured.length).toBe(3);
      expect(captured.map((entry) => entry.redirect)).toEqual(["error", "error", "error"]);
    });

    test("tokenSubject reads the subject, or nothing", () => {
      expect(tokenSubject(jwt(PERSONA))).toBe(PERSONA);
      expect(tokenSubject("opaque")).toBeNull();
    });
  });

  describe("create (§ 6.2)", () => {
    const created = { user_id: PERSONA, name: "Gast", email: "persona-gast-1@personas.comvenio.internal", grant_id: "44444444-4444-4444-8444-444444444444", expires_at: "2027-01-06T10:00:00+00:00", club_id: CLUB, member_id: null, client_id: CLIENT_ID };

    test("the secret is made and stored first; only its hash travels; the record lands in the key store", async () => {
      const seen: Array<Record<string, unknown>> = [];
      handler = (tool, args) => {
        seen.push({ tool, ...args });
        // At the time of the call the secret is already in the key store.
        expect([...secrets.keys()].some((name) => name.startsWith("dev|pending|"))).toBe(true);
        return Response.json(structured("cai.persona.01.create", created));
      };
      const result = await createPersona({ first_name: "Gast" }, deps());
      const stored = await keystore.require(PERSONA);
      expect(stored.client_secret.startsWith("cvgs_")).toBe(true);
      expect(stored.client_secret).toHaveLength(48);
      expect(seen).toEqual([{ tool: "cv_persona_01_create", input: { first_name: "Gast", client_secret_hash: grantSecretHash(stored.client_secret) }, idempotency_key: expect.any(String) }]);
      expect(allText()).not.toContain(stored.client_secret);
      expect(JSON.stringify(result)).not.toContain(stored.client_secret);
      expect(result).toMatchObject({ user_id: PERSONA, keychain: { service: "comvenio-cli-persona", name: `dev|${PERSONA}` } });
      expect(index.value).toEqual({ personas: [PERSONA], pending: [] });
      expect([...secrets.keys()]).toEqual([`dev|${PERSONA}`]);
    });

    test("an unknown outcome keeps the secret; the same command resends the same key and hash", async () => {
      const calls: Array<Record<string, unknown>> = [];
      handler = (_tool, args) => {
        calls.push(args);
        return calls.length === 1
          ? Response.json(failure("OUTCOME_UNKNOWN"))
          : Response.json(structured("cai.persona.01.create", created));
      };
      const first = await createPersona({ first_name: "Gast" }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(first, "PERSONA_CREATE_UNKNOWN")).toBe(true);
      expect(index.value.pending).toHaveLength(1);
      await createPersona({ first_name: "Gast" }, deps());
      expect(calls[1]).toEqual(calls[0]!);
      expect(index.value.pending).toEqual([]);
    });

    test("a refusal drops the prepared secret", async () => {
      handler = () => Response.json(failure("VALIDATION_FAILED"));
      const error = await createPersona({ first_name: "Gast" }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_CREATE_REJECTED")).toBe(true);
      expect(secrets.size).toBe(0);
    });

    test("found-club without --yes sends nothing; with --yes preview and confirmation", async () => {
      const refused = await foundClubPersona({ first_name: "Gast", club_name: "FEST-SIM Verein", yes: false }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(refused, "PERSONA_CONFIRMATION_REQUIRED")).toBe(true);
      expect(captured).toEqual([]);
      const tools: string[] = [];
      handler = (tool, args) => {
        tools.push(tool);
        if (tool === "action_confirm") {
          return Response.json(structured("cai.persona.04.found_club", {
            ...created, club_id: FOUNDED, founded_club_id: FOUNDED, founded_club: { id: FOUNDED, name: "FEST-SIM Verein", slug: "test-fest-sim" },
          }));
        }
        expect((args.input as Record<string, unknown>).client_secret_hash).toMatch(/^[a-f0-9]{64}$/u);
        return Response.json(preview(String(args.idempotency_key)));
      };
      const result = await foundClubPersona({ first_name: "Gast", club_name: "FEST-SIM Verein", yes: true }, deps());
      expect(tools).toEqual(["cv_persona_04_found_club", "action_confirm"]);
      expect(result.founded_club?.id).toBe(FOUNDED);
      expect((await keystore.require(PERSONA)).club_id).toBe(FOUNDED);
    });
  });

  describe("password (§ 3.3)", () => {
    test("pending first, then only the bcrypt hash; 200 makes it current", async () => {
      await keystore.save(PERSONA, record());
      let pendingAtCall: string | null = null;
      handler = async (tool, args) => {
        expect(tool).toBe("cv_persona_05_password");
        pendingAtCall = (await keystore.require(PERSONA)).password_pending;
        const input = args.input as { user_id: string; password_hash: string };
        expect(input.user_id).toBe(PERSONA);
        expect(PASSWORD_HASH_FORM.test(input.password_hash)).toBe(true);
        expect(await Bun.password.verify(pendingAtCall!, input.password_hash)).toBe(true);
        return Response.json(structured("cai.persona.05.password", { user_id: PERSONA, password_set_at: "2026-12-10T10:00:00+00:00" }));
      };
      const result = await setPersonaPassword({ persona: PERSONA }, deps());
      const stored = await keystore.require(PERSONA);
      expect(pendingAtCall).not.toBeNull();
      expect(Buffer.from(pendingAtCall!, "base64url")).toHaveLength(32);
      expect(stored.password_current).toBe(pendingAtCall!);
      expect(stored.password_pending).toBeNull();
      expect(allText()).not.toContain(pendingAtCall!);
      expect(JSON.stringify(result)).not.toContain(pendingAtCall!);
    });

    test("a grant of another subject sets nothing", async () => {
      await keystore.save(PERSONA, record({ client_secret: `cvgs_${"W".repeat(43)}` }));
      const error = await setPersonaPassword({ persona: PERSONA }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_IDENTITY_MISMATCH")).toBe(true);
      expect(captured.map((entry) => entry.url)).toEqual([`${PERSONA_TARGETS.auth}/oauth/token`]);
      expect((await keystore.require(PERSONA)).password_pending).toBeNull();
    });

    test("a refusal drops pending and keeps current", async () => {
      await keystore.save(PERSONA, record({ password_current: SYNTH_PASSWORD }));
      handler = () => Response.json(failure("PERMISSION_DENIED"));
      const error = await setPersonaPassword({ persona: PERSONA }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_PASSWORD_REJECTED")).toBe(true);
      expect(await keystore.require(PERSONA)).toMatchObject({ password_current: SYNTH_PASSWORD, password_pending: null });
    });

    test("an unknown outcome keeps both, and web-login then refuses before anything starts", async () => {
      await keystore.save(PERSONA, record({ password_current: SYNTH_PASSWORD }));
      handler = () => new Response("not json", { status: 502, headers: { "x-raw": "1" } });
      const error = await setPersonaPassword({ persona: PERSONA }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_PASSWORD_UNKNOWN")).toBe(true);
      const stored = await keystore.require(PERSONA);
      expect(stored.password_current).toBe(SYNTH_PASSWORD);
      expect(stored.password_pending).not.toBeNull();
      const spawned: string[][] = [];
      const webDeps: WebLoginDeps = {
        env: {}, keystore, sessions: memorySessions(), node: "node", driver: "driver.mjs",
        spawn: (cmd) => { spawned.push(cmd); throw new Error("must not spawn"); },
        freePort: async () => 1, browserArgs: personaBrowserArgs, form_timeout_ms: 1, login_timeout_ms: 1, vite_timeout_ms: 1,
      };
      const refused = await startWebLogin({ persona: PERSONA, app: ".", session: "s1", headed: false }, webDeps).catch((caught: unknown) => caught);
      expect(isPersonaError(refused, "PERSONA_PASSWORD_PENDING")).toBe(true);
      expect(spawned).toEqual([]);
    });
  });

  describe("password lock across attempts (§ 3.3)", () => {
    test("unknown, then refused: the first pending stays the lock and web-login keeps refusing", async () => {
      await keystore.save(PERSONA, record({ password_current: SYNTH_PASSWORD }));
      handler = () => new Response("not json", { status: 502, headers: { "x-raw": "1" } });
      await setPersonaPassword({ persona: PERSONA }, deps()).catch(() => undefined);
      const first = (await keystore.require(PERSONA)).password_pending;
      expect(first).not.toBeNull();
      handler = () => Response.json(failure("PERMISSION_DENIED"));
      const error = await setPersonaPassword({ persona: PERSONA }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_PASSWORD_PENDING")).toBe(true);
      expect(await keystore.require(PERSONA)).toMatchObject({ password_current: SYNTH_PASSWORD, password_pending: first });
      // A confirmed change finally releases it.
      handler = () => Response.json(structured("cai.persona.05.password", { user_id: PERSONA, password_set_at: "2026-12-10T10:00:00+00:00" }));
      await setPersonaPassword({ persona: PERSONA }, deps({ random: (size) => Buffer.alloc(size, 0x5a) }));
      const after = await keystore.require(PERSONA);
      expect(after.password_pending).toBeNull();
      expect(after.password_current).not.toBe(SYNTH_PASSWORD);
      expect(after.password_current).not.toBe(first);
    });

    for (const status of [429, 500, 503]) {
      test(`a token answer ${status} is unclear, not a refusal, and forget keeps the entry`, async () => {
        const id = "66666666-6666-4666-8666-666666666666";
        await keystore.save(id, record());
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
          const url = String(input instanceof Request ? input.url : input);
          if (url.endsWith("/oauth/token")) return Response.json({ error: status === 429 ? "rate_limited" : "server_error" }, { status });
          const body = JSON.parse(String(init?.body)) as { id: unknown };
          return Response.json({ jsonrpc: "2.0", id: body.id, result: structured("cai.persona.02.list", []) });
        }) as typeof fetch;
        const error = await personaConnection(record(), {}).catch((caught: unknown) => caught);
        expect(isPersonaError(error, "PERSONA_GRANT_UNREACHABLE")).toBe(true);
        const result = await forgetPersonas(deps());
        expect(result.unverified).toEqual([id]);
        expect(await keystore.load(id)).not.toBeNull();
      });
    }

    test("a sign-in without a clear answer is not a refusal", async () => {
      await keystore.save(PERSONA, record());
      globalThis.fetch = (async () => { throw new TypeError("network down"); }) as unknown as typeof fetch;
      const error = await setPersonaPassword({ persona: PERSONA }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_GRANT_UNREACHABLE")).toBe(true);
    });
  });

  describe("delete and forget (§ 6.4)", () => {
    test("without --yes nothing is sent", async () => {
      await keystore.save(PERSONA, record());
      const error = await deletePersona({ persona: PERSONA, yes: false }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_CONFIRMATION_REQUIRED")).toBe(true);
      expect(captured).toEqual([]);
      expect(await keystore.load(PERSONA)).not.toBeNull();
    });

    test("the entry goes only after {deleted: true, id}", async () => {
      await keystore.save(PERSONA, record());
      let answer: unknown = { deleted: true, id: OTHER };
      handler = (tool, args) => (tool === "action_confirm"
        ? Response.json(structured("cai.persona.03.delete", answer))
        : Response.json(preview(String(args.idempotency_key))));
      const wrongId = await deletePersona({ persona: PERSONA, yes: true }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(wrongId, "PERSONA_DELETE_UNCONFIRMED")).toBe(true);
      expect(await keystore.load(PERSONA)).not.toBeNull();
      handler = (tool, args) => (tool === "action_confirm"
        ? Response.json(failure("UPSTREAM_TIMEOUT"))
        : Response.json(preview(String(args.idempotency_key))));
      await deletePersona({ persona: PERSONA, yes: true }, deps()).catch(() => undefined);
      expect(await keystore.load(PERSONA)).not.toBeNull();
      // codex act-as round 1, no. 9: the persona's finance device key stays until the deletion is confirmed ...
      expect(deviceKeysRemoved).toEqual([]);
      answer = { deleted: true, id: PERSONA };
      handler = (tool, args) => (tool === "action_confirm"
        ? Response.json(structured("cai.persona.03.delete", answer))
        : Response.json(preview(String(args.idempotency_key))));
      expect(await deletePersona({ persona: PERSONA, yes: true }, deps())).toEqual({ deleted: true, id: PERSONA, keychain_removed: true });
      expect(await keystore.load(PERSONA)).toBeNull();
      expect(index.value.personas).toEqual([]);
      // ... and goes with it afterwards.
      expect(deviceKeysRemoved).toEqual([PERSONA]);
    });

    test("a persona of a founded club is deleted with founded_club_id", async () => {
      await keystore.save(PERSONA, record({ club_id: FOUNDED }));
      const inputs: unknown[] = [];
      handler = (tool, args) => {
        if (tool === "action_confirm") return Response.json(structured("cai.persona.03.delete", { deleted: true, id: PERSONA }));
        inputs.push(args.input);
        return Response.json(preview(String(args.idempotency_key)));
      };
      await deletePersona({ persona: PERSONA, yes: true }, deps());
      expect(inputs).toEqual([{ user_id: PERSONA, founded_club_id: FOUNDED }]);
    });

    test("forget removes an entry only when it is not listed and its grant is refused", async () => {
      const gone = "66666666-6666-4666-8666-666666666666";
      const revokedElsewhere = "77777777-7777-4777-8777-777777777777";
      const unlistedAlive = "88888888-8888-4888-8888-888888888888";
      await keystore.save(PERSONA, record());
      await keystore.save(gone, record({ client_secret: REVOKED_SECRET }));
      // A club the admin cannot list: stays even with a refused grant.
      await keystore.save(revokedElsewhere, record({ club_id: FOUNDED, client_secret: REVOKED_SECRET }));
      // Not listed (another origin club, a list without it) but the grant still works: stays.
      await keystore.save(unlistedAlive, record());
      handler = (_tool, args) => ((args.input as Record<string, unknown>).founded_club_id
        ? Response.json(failure("PERMISSION_DENIED"))
        : Response.json(structured("cai.persona.02.list", [{ user_id: PERSONA, name: "Gast", email: "x" }])));
      const result = await forgetPersonas(deps());
      expect(result).toEqual({ removed: [gone], kept: [PERSONA], unverified: [revokedElsewhere, unlistedAlive], pending_removed: 0 });
      expect(deviceKeysRemoved).toEqual([gone]);
      expect(await keystore.load(gone)).toBeNull();
      expect(await keystore.load(revokedElsewhere)).not.toBeNull();
      expect(await keystore.load(unlistedAlive)).not.toBeNull();
    });

    test("forget keeps an unlisted entry when the issuer gives no clear answer", async () => {
      const unclear = "66666666-6666-4666-8666-666666666666";
      await keystore.save(unclear, record({ client_secret: REVOKED_SECRET }));
      handler = () => Response.json(structured("cai.persona.02.list", []));
      const result = await forgetPersonas(deps({ persona: async () => { throw new Error("network down"); } }));
      expect(result.unverified).toEqual([unclear]);
      expect(await keystore.load(unclear)).not.toBeNull();
      expect(deviceKeysRemoved).toEqual([]);
    });
  });

  test("the grant secret has the auth-service format", () => {
    const secret = newGrantSecret();
    expect(secret).toMatch(/^cvgs_[A-Za-z0-9_-]{43}$/u);
    expect(grantSecretHash("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

test("a 307 from the issuer does not carry the grant secret on; the control run without the refusal does", async () => {
  const second: string[] = [];
  const receiver = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) { second.push(await request.text()); return Response.json({}); } });
  const issuer = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null, { status: 307, headers: { location: `http://127.0.0.1:${receiver.port}/oauth/token` } }) });
  const runtime = { issuer: `http://127.0.0.1:${issuer.port}`, resource: PERSONA_TARGETS.connector } as OAuthRuntime;
  try {
    await expect(fetchMachineAccessToken(runtime, { clientId: CLIENT_ID, clientSecret: SYNTH_SECRET }, { rejectRedirects: true })).rejects.toThrow();
    expect(second).toEqual([]);
    await fetchMachineAccessToken(runtime, { clientId: CLIENT_ID, clientSecret: SYNTH_SECRET }).catch(() => undefined);
    expect(second.some((body) => body.includes(SYNTH_SECRET))).toBe(true);
  } finally {
    issuer.stop(true);
    receiver.stop(true);
  }
});

test("a 307 on the refresh of the admin sign-in does not carry the refresh token on; the control run does", async () => {
  const refreshToken = "refresh-token-synthetic-0123456789";
  const second: string[] = [];
  const receiver = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) { second.push(await request.text()); return Response.json({}); } });
  const issuer = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null, { status: 307, headers: { location: `http://127.0.0.1:${receiver.port}/oauth/token` } }) });
  const runtime = { issuer: `http://127.0.0.1:${issuer.port}`, resource: PERSONA_TARGETS.connector, clientId: "x", scopes: [] } as unknown as OAuthRuntime;
  const credentials = { accessToken: "a", refreshToken, accessExpiresAt: 0 };
  try {
    await expect(refreshOAuthCredentials(runtime, credentials, { rejectRedirects: true })).rejects.toThrow();
    expect(second).toEqual([]);
    await refreshOAuthCredentials(runtime, credentials).catch(() => undefined);
    expect(second.some((body) => body.includes(refreshToken))).toBe(true);
  } finally {
    issuer.stop(true);
    receiver.stop(true);
  }
});

describe("web app check (§ 4.3)", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "persona-app-"));
    writeFileSync(join(dir, "package.json"), "{}");
    mkdirSync(join(dir, "node_modules", "vite", "bin"), { recursive: true });
    writeFileSync(join(dir, "node_modules", "vite", "bin", "vite.js"), "");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("a foreign UTILS_SERVICE_URL in any env file stops with PERSONA_APP_NOT_DEV", () => {
    for (const file of [".env", ".env.local", ".env.development", ".env.development.local"]) {
      writeFileSync(join(dir, file), "UTILS_SERVICE_URL=https://utils.example.test\n");
      expect(() => checkApp(dir)).toThrow("PERSONA_APP_NOT_DEV");
      rmSync(join(dir, file));
    }
    for (const value of ["http://10.0.0.5:8015", "\"https://api.comvenio.app\"", "${OTHER}", "http://user@127.0.0.1:8015"]) {
      writeFileSync(join(dir, ".env"), `UTILS_SERVICE_URL=${value}\n`);
      expect(() => checkApp(dir)).toThrow("PERSONA_APP_NOT_DEV");
    }
  });

  test("loopback, empty or unset passes", () => {
    for (const value of ["http://127.0.0.1:8015", "http://localhost:8015", "''", ""]) {
      writeFileSync(join(dir, ".env.development"), `UTILS_SERVICE_URL=${value}\nVITE_API_GATEWAY="https://apidev.comvenio.app"\n`);
      expect(checkApp(dir).vite.endsWith("vite.js")).toBe(true);
    }
    expect(loopbackTarget("http://[::1]:8015")).toBe(true);
    expect(dotenvValues("export UTILS_SERVICE_URL='http://x' # note\nUTILS_SERVICE_URL=b", "UTILS_SERVICE_URL")).toEqual(["http://x", "b"]);
  });

  test("the colon form and multi-line values of dotenv are read like Vite reads them", () => {
    for (const text of [
      "UTILS_SERVICE_URL: https://utils.example.test\n",
      "export UTILS_SERVICE_URL: \"https://utils.example.test\"\n",
      "UTILS_SERVICE_URL=\"http://127.0.0.1:8015\nhttps://utils.example.test\"\n",
      "  UTILS_SERVICE_URL   =   https://utils.example.test   # note\r\n",
    ]) {
      writeFileSync(join(dir, ".env"), text);
      expect(() => checkApp(dir)).toThrow("PERSONA_APP_NOT_DEV");
    }
    expect(dotenvValues("UTILS_SERVICE_URL: http://127.0.0.1:9000\n", "UTILS_SERVICE_URL")).toEqual(["http://127.0.0.1:9000"]);
  });

  test("the checked target is what Vite gets: later file and later line win, empty means the default", () => {
    writeFileSync(join(dir, ".env"), "UTILS_SERVICE_URL=http://127.0.0.1:9001\n");
    writeFileSync(join(dir, ".env.development"), "UTILS_SERVICE_URL=http://localhost:9002\nUTILS_SERVICE_URL=http://127.0.0.1:9003\n");
    expect(checkApp(dir).proxy_target).toBe("http://127.0.0.1:9003");
    writeFileSync(join(dir, ".env.development.local"), "UTILS_SERVICE_URL=\n");
    expect(checkApp(dir).proxy_target).toBe(DEFAULT_PROXY_TARGET);
  });

  test("Vite is started with exactly the checked proxy target in its environment", async () => {
    writeFileSync(join(dir, ".env.local"), "UTILS_SERVICE_URL: http://127.0.0.1:9005\n");
    const backend = memoryBackend(new Map());
    const keystore = new PersonaKeyStore(() => backend, memoryIndex());
    await keystore.save(PERSONA_ID, {
      client_id: `cvg_client_${"a".repeat(24)}`, client_secret: `cvgs_${"Q".repeat(43)}`, email: "p@personas.comvenio.internal",
      club_id: "57eb2f95-0000-4000-8000-000000000001", password_current: "synthetic-password-value", password_pending: null,
    });
    const spawned: Array<{ cmd: string[]; env: Record<string, string> }> = [];
    const error = await startWebLogin({ persona: PERSONA_ID, app: dir, session: "s1", headed: false }, {
      env: { PATH: "p", UTILS_SERVICE_URL: "https://utils.example.test" }, keystore, sessions: memorySessions(), node: "node", driver: join(dir, "package.json"),
      spawn: (cmd, options) => {
        spawned.push({ cmd, env: options.env });
        return { pid: 1, exited: Promise.resolve(1), kill() {} } as Child;
      },
      freePort: async () => 1, browserArgs: personaBrowserArgs, form_timeout_ms: 1, login_timeout_ms: 1, vite_timeout_ms: 1,
    }).catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_APP_START_FAILED")).toBe(true);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.env).toEqual({ PATH: "p", UTILS_SERVICE_URL: "http://127.0.0.1:9005" });
    expect(JSON.stringify(spawned)).not.toContain("synthetic-password-value");
  });

  test("not a work tree with Vite: refused", () => {
    rmSync(join(dir, "node_modules"), { recursive: true });
    expect(() => checkApp(dir)).toThrow("PERSONA_APP_INVALID");
  });

  test("children get a cleaned environment", () => {
    const clean = cleanEnvironment({
      PATH: "p", TEMP: "t", DEBUG: "pw:api", PWDEBUG: "1", NODE_OPTIONS: "--require x", UTILS_SERVICE_URL: "https://x",
      VITE_API_GATEWAY: "https://api.comvenio.app", COMVENIO_CLIENT_SECRET: "cvgs_x", AUTH_SERVICE_URL: "https://x",
    });
    expect(clean).toEqual({ PATH: "p", TEMP: "t" });
  });

  test("browser flags of § 4.2", () => {
    expect(personaBrowserArgs(9333)).toEqual([
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE apidev.comvenio.app",
      "--no-proxy-server",
      "--remote-debugging-port=9333",
    ]);
  });
});

// The real loader: Vite's own loadEnv from the web-page of this workspace, where present. It
// proves both points the check relies on: the colon form is read, and the value in the
// environment beats every .env file.
const WEB_PAGE_VITE = [
  process.env.COMVENIO_WORKSPACE && join(process.env.COMVENIO_WORKSPACE, "Frontend", "web-page", "node_modules", "vite", "dist", "node", "index.js"),
  join(import.meta.dir, "..", "..", "..", "..", "Sourcecode", "Frontend", "web-page", "node_modules", "vite", "dist", "node", "index.js"),
].find((path): path is string => Boolean(path) && existsSync(path as string));
if (!WEB_PAGE_VITE) console.warn("persona-cli: Vite der web-page nicht gefunden — Gegenprobe mit loadEnv ÜBERSPRUNGEN.");

describe.skipIf(!WEB_PAGE_VITE)("Vite loadEnv of the web-page (§ 4.3)", () => {
  test("reads the colon form and prefers the environment to the files", async () => {
    const { loadEnv } = await import(pathToFileURL(WEB_PAGE_VITE!).href) as { loadEnv(mode: string, dir: string, prefixes: string): Record<string, string> };
    const dir = mkdtempSync(join(tmpdir(), "persona-vite-"));
    const before = process.env.UTILS_SERVICE_URL;
    try {
      writeFileSync(join(dir, ".env.development"), "UTILS_SERVICE_URL: https://utils.example.test\n");
      delete process.env.UTILS_SERVICE_URL;
      expect(loadEnv("development", dir, "").UTILS_SERVICE_URL).toBe("https://utils.example.test");
      expect(dotenvValues("UTILS_SERVICE_URL: https://utils.example.test\n", "UTILS_SERVICE_URL")).toEqual(["https://utils.example.test"]);
      process.env.UTILS_SERVICE_URL = "http://127.0.0.1:9007";
      expect(loadEnv("development", dir, "").UTILS_SERVICE_URL).toBe("http://127.0.0.1:9007");
    } finally {
      if (before === undefined) delete process.env.UTILS_SERVICE_URL;
      else process.env.UTILS_SERVICE_URL = before;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("web-logout closes only its own browser and keeps an unconfirmed end (§ 4.5)", () => {
  const BROWSER_ID = "11111111-2222-4333-8444-555555555555";
  let living: ReturnType<typeof Bun.spawn> | null = null;

  afterEach(() => {
    living?.kill();
    living = null;
  });

  async function deadPid(): Promise<number> {
    const child = Bun.spawn([process.execPath, "-e", "0"]);
    await child.exited;
    return child.pid;
  }

  function livePid(): number {
    living = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 60000)"]);
    return living.pid;
  }

  function session(pid: number, port: number): PersonaSession {
    return { pid, persona: PERSONA_ID, cdp_port: port, browser_id: BROWSER_ID, app_url: "http://127.0.0.1:1", started_at: "2026-12-10T10:00:00Z" };
  }

  test("nothing behind the port and the web-login process gone: the entry goes", async () => {
    const sessions = memorySessions();
    sessions.put("s", session(await deadPid(), await freeLoopbackPort()));
    expect(await webLogout({ session: "s" }, sessions)).toEqual({ session: "s", closed: false });
    expect(sessions.read().s).toBeUndefined();
  });

  test("nothing behind the port but the web-login process still runs: unconfirmed, the entry stays", async () => {
    const sessions = memorySessions();
    sessions.put("s", session(livePid(), await freeLoopbackPort()));
    const error = await webLogout({ session: "s" }, sessions).catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_SESSION_UNCONFIRMED")).toBe(true);
    expect(sessions.read().s).toBeDefined();
  });

  test("another browser on the reused port is not closed", async () => {
    let upgrades = 0;
    const other = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request, server) {
        if (server.upgrade(request)) { upgrades += 1; return undefined; }
        return Response.json({ webSocketDebuggerUrl: `ws://127.0.0.1:${server.port}/devtools/browser/99999999-8888-4777-8666-555555555555` });
      },
      websocket: { message() {} },
    });
    try {
      const sessions = memorySessions();
      sessions.put("s", session(livePid(), other.port));
      const error = await webLogout({ session: "s" }, sessions).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_SESSION_UNCONFIRMED")).toBe(true);
      expect(sessions.read().s).toBeDefined();
      sessions.put("t", session(await deadPid(), other.port));
      expect(await webLogout({ session: "t" }, sessions)).toEqual({ session: "t", closed: false });
      expect(sessions.read().t).toBeUndefined();
      expect(upgrades).toBe(0);
    } finally {
      other.stop(true);
    }
  });
});
