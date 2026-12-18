// Acting as a test persona (COMVENIO_AS_PERSONA): the grant comes from the key store and goes only
// into the form body to the fixed DEV issuer. Offline: a recording fetch answers the issuer, the
// key store is in memory. Synthetic identifiers and values only.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadState, type StoredComvenioCliState } from "../src/auth.ts";
import { reportCliError } from "../src/cli-error-report.ts";
import { connectorClientFor } from "../src/commands/action.ts";
import { deviceKeyStoreFor, DeviceKeyStore, personaDeviceKeyStore, type SecretBackend } from "../src/finance-key/keystore.ts";
import { loadPersonaState, resetActAsTokenCache, type ActAsDeps } from "../src/persona/act-as.ts";
import { isPersonaError } from "../src/persona/errors.ts";
import { adminConnection, setPersonaPassword, type PersonaDeps } from "../src/persona/flows.ts";
import { startWebLogin, type WebLoginDeps } from "../src/persona/weblogin.ts";
import { memoryBackend, memoryIndex, PersonaKeyStore } from "../src/persona/keystore.ts";
import { PERSONA_TARGETS } from "../src/persona/targets.ts";

const PERSONA = "33333333-3333-4333-8333-333333333333";
const CLUB = "57eb2f95-0000-4000-8000-000000000001";
const SECRET = `cvgs_${"S".repeat(43)}`;
const CLIENT_ID = `cvg_client_${"b".repeat(24)}`;
const OTHER_PERSONA = "55555555-5555-4555-8555-555555555555";
const OTHER_CLUB = "57eb2f95-0000-4000-8000-000000000002";
const REPOSITORY = join(import.meta.dir, "..");

type Captured = { url: string; body: string; redirect: string };

function jwt(claims: Record<string, unknown>): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part(claims)}.signature`;
}

const devStored = (gateway = PERSONA_TARGETS.gateway): StoredComvenioCliState => ({
  schemaVersion: 3, gatewayBaseUrl: gateway, environment: gateway === PERSONA_TARGETS.gateway ? "dev" : "prod",
  connector: { clientId: "x", resource: PERSONA_TARGETS.connector, scopes: [], clubId: CLUB },
});

describe("COMVENIO_AS_PERSONA", () => {
  const originalFetch = globalThis.fetch;
  let captured: Captured[];
  let keystore: PersonaKeyStore;
  let subject = PERSONA;
  let tokenClub: string | undefined = CLUB;

  beforeEach(async () => {
    captured = [];
    subject = PERSONA;
    tokenClub = CLUB;
    resetActAsTokenCache();
    const backend = memoryBackend(new Map());
    keystore = new PersonaKeyStore(() => backend, memoryIndex());
    await keystore.save(PERSONA, {
      client_id: CLIENT_ID, client_secret: SECRET, email: "persona@personas.comvenio.internal", club_id: CLUB,
      password_current: null, password_pending: null,
    });
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
      captured.push({ url: request.url, body: await request.text(), redirect: request.redirect });
      return Response.json({
        access_token: jwt({ sub: subject, ...(tokenClub ? { club_id: tokenClub } : {}), aud: PERSONA_TARGETS.connector }),
        token_type: "Bearer", expires_in: 900, scope: "club.read finance.read",
      });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.COMVENIO_AS_PERSONA;
  });

  const deps = (overrides: Partial<ActAsDeps> = {}): ActAsDeps => ({ env: {}, keystore, storedSignIn: () => null, ...overrides });

  test("signs in as the persona on the fixed DEV targets; the secret only in the form body, no redirect followed", async () => {
    const state = await loadPersonaState(PERSONA, deps({ storedSignIn: () => devStored() }));
    expect(state).toMatchObject({
      gatewayBaseUrl: "https://apidev.comvenio.app", environment: "dev", clubId: CLUB, persona: PERSONA, machineGrant: true,
      oauth: { clientId: CLIENT_ID, resource: "https://mcpdev.comvenio.app/cli", clubId: CLUB },
    });
    expect(captured.map((entry) => [entry.url, entry.redirect])).toEqual([["https://apidev.comvenio.app/auth/oauth/token", "error"]]);
    const form = new URLSearchParams(captured[0]!.body);
    expect([form.get("grant_type"), form.get("client_id"), form.get("client_secret")]).toEqual(["client_credentials", CLIENT_ID, SECRET]);
    expect(JSON.stringify(state).includes(SECRET)).toBe(false);
    // The token is kept for the process: a second load sends nothing.
    await loadPersonaState(PERSONA, deps());
    expect(captured).toHaveLength(1);
  });

  test("the secret reaches neither the environment nor a child process nor any output", async () => {
    const rendered: string[] = [];
    const original = { log: console.log, error: console.error, out: process.stdout.write, err: process.stderr.write };
    console.log = (...args: unknown[]) => { rendered.push(args.join(" ")); };
    console.error = (...args: unknown[]) => { rendered.push(args.join(" ")); };
    process.stdout.write = ((chunk: unknown) => { rendered.push(String(chunk)); return true; }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: unknown) => { rendered.push(String(chunk)); return true; }) as typeof process.stderr.write;
    try {
      await loadPersonaState(PERSONA, deps());
      subject = "99999999-9999-4999-8999-999999999999";
      resetActAsTokenCache();
      const error = await loadPersonaState(PERSONA, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_IDENTITY_MISMATCH")).toBe(true);
      reportCliError(error, ["action", "call"], { COMVENIO_DEBUG: "1" }, (text) => rendered.push(text));
      reportCliError(error, ["action", "call", "--json"], {}, (text) => rendered.push(text));
    } finally {
      Object.assign(console, { log: original.log, error: original.error });
      process.stdout.write = original.out;
      process.stderr.write = original.err;
    }
    expect(rendered.join("").includes(SECRET)).toBe(false);
    expect(process.argv.join(" ").includes(SECRET)).toBe(false);
    expect(Object.values(process.env).some((value) => value?.includes(SECRET))).toBe(false);
    globalThis.fetch = originalFetch;
    const child = Bun.spawn([process.execPath, "-e", "process.stdout.write(JSON.stringify([process.env, process.argv]))"], { stdout: "pipe" });
    const inherited = await new Response(child.stdout).text();
    await child.exited;
    expect(inherited.length).toBeGreaterThan(0);
    expect(inherited.includes(SECRET)).toBe(false);
  });

  test("without a key store entry: a fixed code, nothing sent", async () => {
    for (const id of ["44444444-4444-4444-8444-444444444444", "not-a-uuid"]) {
      const error = await loadPersonaState(id, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_NOT_IN_KEYCHAIN")).toBe(true);
    }
    expect(captured).toEqual([]);
  });

  test("PROD environment, PROD profile or another connector: refused before anything is sent", async () => {
    const refusals = [
      deps({ env: { COMVENIO_ENV: "prod" } }),
      deps({ storedSignIn: () => devStored("https://api.comvenio.app") }),
      deps({ storedSignIn: () => { throw new Error("unreadable"); } }),
      deps({ env: { COMVENIO_EXPECT_CONNECTOR: "https://mcp.comvenio.app/cli" } }),
    ];
    for (const refused of refusals) {
      const error = await loadPersonaState(PERSONA, refused).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_TARGET_NOT_DEV")).toBe(true);
    }
    expect(captured).toEqual([]);
  });

  test("a machine grant in the environment excludes acting as a persona, and the reverse", async () => {
    const error = await loadPersonaState(PERSONA, deps({ env: { COMVENIO_CLIENT_ID: CLIENT_ID } })).catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_ACT_AS_CONFLICT")).toBe(true);
    const admin = await adminConnection({ COMVENIO_AS_PERSONA: PERSONA }, () => devStored(), async () => { throw new Error("must not load"); })
      .catch((caught: unknown) => caught);
    expect(isPersonaError(admin, "PERSONA_ACT_AS_CONFLICT")).toBe(true);
    expect(captured).toEqual([]);
  });

  test("a refused or unanswered grant gives a fixed code", async () => {
    globalThis.fetch = (async () => Response.json({ error: "invalid_client" }, { status: 401 })) as unknown as typeof fetch;
    expect(isPersonaError(await loadPersonaState(PERSONA, deps()).catch((caught: unknown) => caught), "PERSONA_GRANT_REJECTED")).toBe(true);
    globalThis.fetch = (async () => Response.json({ error: "rate_limited" }, { status: 429 })) as unknown as typeof fetch;
    expect(isPersonaError(await loadPersonaState(PERSONA, deps()).catch((caught: unknown) => caught), "PERSONA_GRANT_UNREACHABLE")).toBe(true);
  });

  test("every command's sign-in takes this path when COMVENIO_AS_PERSONA is set", async () => {
    process.env.COMVENIO_AS_PERSONA = "not-a-uuid";
    const error = await loadState().catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_NOT_IN_KEYCHAIN")).toBe(true);
    expect(captured).toEqual([]);
  });

  test("the connector calls of a persona follow no redirect; other sign-ins keep their behaviour", async () => {
    const state = await loadPersonaState(PERSONA, deps());
    captured = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
      captured.push({ url: request.url, body: "", redirect: request.redirect });
      return new Response(null, { status: 307, headers: { location: "https://elsewhere.invalid/cli" } });
    }) as typeof fetch;
    await connectorClientFor(state).whoami().catch(() => undefined);
    await connectorClientFor({ ...state, persona: undefined }).whoami().catch(() => undefined);
    expect(captured.map((entry) => [entry.url, entry.redirect])).toEqual([
      ["https://mcpdev.comvenio.app/cli", "error"],
      ["https://mcpdev.comvenio.app/cli", "follow"],
    ]);
  });

  // codex round 1, no. 2: a set but empty selection is an input error, never a fall back to the admin.
  test("an empty or blank COMVENIO_AS_PERSONA is an input error, without reading the stored sign-in", async () => {
    for (const value of ["", "   "]) {
      process.env.COMVENIO_AS_PERSONA = value;
      const error = await loadState().catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_ACT_AS_EMPTY")).toBe(true);
      const admin = await adminConnection({ COMVENIO_AS_PERSONA: value }, () => { throw new Error("must not read"); })
        .catch((caught: unknown) => caught);
      expect(isPersonaError(admin, "PERSONA_ACT_AS_CONFLICT")).toBe(true);
    }
    expect(captured).toEqual([]);
  });

  // codex round 1, no. 7: the whole stored target, not only the gateway.
  test("a stored sign-in mixing DEV and PROD refuses before anything is sent", async () => {
    const mixed: StoredComvenioCliState[] = [
      { ...devStored(), environment: "prod" },
      { ...devStored(), connector: { ...devStored().connector!, resource: "https://mcp.comvenio.app/cli" } },
      { ...devStored("https://api.comvenio.app"), environment: "dev" },
    ];
    for (const stored of mixed) {
      const error = await loadPersonaState(PERSONA, deps({ storedSignIn: () => stored })).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_TARGET_NOT_DEV")).toBe(true);
    }
    expect(captured).toEqual([]);
    expect((await loadPersonaState(PERSONA, deps({ storedSignIn: () => devStored() }))).persona).toBe(PERSONA);
  });

  // codex round 1, no. 8: the token's club against the persona's origin club in the key store.
  test("a token for another club than the key store entry is refused and not kept", async () => {
    tokenClub = OTHER_CLUB;
    for (let round = 0; round < 2; round += 1) {
      const error = await loadPersonaState(PERSONA, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_CLUB_MISMATCH")).toBe(true);
    }
    // Nothing was cached: the second attempt asked the issuer again.
    expect(captured).toHaveLength(2);
    tokenClub = undefined;
    resetActAsTokenCache();
    expect(isPersonaError(await loadPersonaState(PERSONA, deps()).catch((caught: unknown) => caught), "PERSONA_CLUB_MISMATCH")).toBe(true);
    tokenClub = CLUB;
    const expected = await loadPersonaState(PERSONA, deps({ env: { COMVENIO_EXPECT_CLUB: OTHER_CLUB } })).catch((caught: unknown) => caught);
    expect(isPersonaError(expected, "PERSONA_CLUB_NOT_EXPECTED")).toBe(true);
  });

  test("without a club in the key store entry the binding comes from the issuer's answer", async () => {
    // The key store validates a club on every entry; an entry without one comes only from a stub.
    const stored = await keystore.require(PERSONA);
    const withoutClub = { require: async () => ({ ...stored, club_id: "" }) } as unknown as PersonaKeyStore;
    tokenClub = OTHER_CLUB;
    const state = await loadPersonaState(PERSONA, deps({ keystore: withoutClub }));
    expect([state.clubId, state.oauth.clubId]).toEqual([OTHER_CLUB, OTHER_CLUB]);
  });

  // codex round 1, no. 5: an explicit --persona must not differ from the selected persona.
  // Since dev-personas-own-club v1.1 § 5.3 `delete` of another persona runs on the founder's own
  // grant instead (tests/persona-founder.test.ts); password and web-login keep refusing.
  test("password and web-login refuse a --persona other than COMVENIO_AS_PERSONA before the key store", async () => {
    let touched = 0;
    const untouchable = new PersonaKeyStore(() => { touched += 1; throw new Error("must not touch"); }, memoryIndex());
    const env = { COMVENIO_AS_PERSONA: PERSONA };
    const personaDeps = {
      env, keystore: untouchable,
      admin: async () => { throw new Error("must not sign in"); },
      persona: async () => { throw new Error("must not sign in"); },
      random: () => Buffer.alloc(0), now: () => 0,
    } as unknown as PersonaDeps;
    const results = [
      await setPersonaPassword({ persona: OTHER_PERSONA }, personaDeps).catch((caught: unknown) => caught),
      await startWebLogin(
        { persona: OTHER_PERSONA, app: "unused", session: "s1", headed: false },
        { env, keystore: untouchable, sessions: { read: () => ({}) } } as unknown as WebLoginDeps,
      ).catch((caught: unknown) => caught),
    ];
    for (const error of results) expect(isPersonaError(error, "PERSONA_ACT_AS_MISMATCH")).toBe(true);
    const blank = await setPersonaPassword({ persona: PERSONA }, { ...personaDeps, env: { COMVENIO_AS_PERSONA: " " } })
      .catch((caught: unknown) => caught);
    expect(isPersonaError(blank, "PERSONA_ACT_AS_EMPTY")).toBe(true);
    expect(touched).toBe(0);
    expect(captured).toEqual([]);
  });

  // dev-personas-help-capture v1 § 2.1 and § 11: web-login bound to another club starts nothing.
  test("web-login refuses a persona outside COMVENIO_EXPECT_CLUB before Vite, driver or any request", async () => {
    const started: string[] = [];
    const record = { club_id: OTHER_CLUB, password_pending: null, password_current: "x", email: "p@personas.invalid" };
    const loginDeps = (env: Record<string, string>) => ({
      env, keystore: { require: async () => record }, sessions: { read: () => ({}) },
      node: "node", driver: "missing-driver",
      spawn: () => { started.push("spawn"); throw new Error("must not spawn"); },
      freePort: async () => { started.push("port"); throw new Error("must not pick a port"); },
    }) as unknown as WebLoginDeps;
    const input = { persona: PERSONA, app: "unused", session: "s1", headed: false };
    const refused = await startWebLogin(input, loginDeps({ COMVENIO_AS_PERSONA: PERSONA, COMVENIO_EXPECT_CLUB: ` ${CLUB} ` }))
      .catch((caught: unknown) => caught);
    expect(isPersonaError(refused, "PERSONA_CLUB_NOT_EXPECTED")).toBe(true);
    // Same club or no binding: the check passes and web-login goes on to its usual next checks.
    for (const env of [{ COMVENIO_AS_PERSONA: PERSONA, COMVENIO_EXPECT_CLUB: OTHER_CLUB }, { COMVENIO_AS_PERSONA: PERSONA }]) {
      const next = await startWebLogin(input, loginDeps(env)).catch((caught: unknown) => caught);
      expect(isPersonaError(next, "PERSONA_CLUB_NOT_EXPECTED")).toBe(false);
    }
    expect(started).toEqual([]);
    expect(captured).toEqual([]);
  });

  // codex round 1, no. 1: login and logout never touch the stored admin sign-in while acting as a persona.
  test("login and logout refuse while COMVENIO_AS_PERSONA is set and leave the stored sign-in alone", () => {
    const home = mkdtempSync(join(tmpdir(), "actas-home-"));
    try {
      const profile = "actas-selftest";
      const stateFile = join(home, `.comvenio-cli-state.${profile}.json`);
      const stored = JSON.stringify(devStored());
      writeFileSync(stateFile, stored);
      const env = { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, LANG: "C", COMVENIO_CLI_PROFILE: profile, COMVENIO_AS_PERSONA: PERSONA };
      // http:// makes an unguarded login stop at its own option check, before any network.
      for (const args of [["logout", "--json"], ["login", "--env", "dev", "--gateway", "http://127.0.0.1:9", "--json"]]) {
        const run = Bun.spawnSync([process.execPath, "src/index.ts", ...args], { cwd: REPOSITORY, env, stdout: "pipe", stderr: "pipe" });
        expect(run.exitCode).not.toBe(0);
        expect(`${run.stdout.toString()}${run.stderr.toString()}`).toContain("PERSONA_ACT_AS_CONFLICT");
        expect(existsSync(stateFile)).toBe(true);
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test("the persona's finance device key is its own, apart from the admin's and from the CLI profile", async () => {
    const names: string[] = [];
    const backend: SecretBackend = {
      get: async (name) => { names.push(name); return null; },
      set: async () => undefined,
      delete: async () => true,
    };
    await new DeviceKeyStore("dev", () => backend).load();
    await personaDeviceKeyStore(PERSONA, () => backend).load();
    expect(names).toEqual(["default|dev", `persona|dev|${PERSONA}`]);
    expect(deviceKeyStoreFor({ environment: "dev", persona: PERSONA })).toBeInstanceOf(DeviceKeyStore);
  });
});
