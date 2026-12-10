// Acting as a test persona (COMVENIO_AS_PERSONA): the grant comes from the key store and goes only
// into the form body to the fixed DEV issuer. Offline: a recording fetch answers the issuer, the
// key store is in memory. Synthetic identifiers and values only.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { loadState, type StoredComvenioCliState } from "../src/auth.ts";
import { reportCliError } from "../src/cli-error-report.ts";
import { connectorClientFor } from "../src/commands/action.ts";
import { deviceKeyScope } from "../src/finance-key/keystore.ts";
import { loadPersonaState, resetActAsTokenCache, type ActAsDeps } from "../src/persona/act-as.ts";
import { isPersonaError } from "../src/persona/errors.ts";
import { adminConnection } from "../src/persona/flows.ts";
import { memoryBackend, memoryIndex, PersonaKeyStore } from "../src/persona/keystore.ts";
import { PERSONA_TARGETS } from "../src/persona/targets.ts";

const PERSONA = "33333333-3333-4333-8333-333333333333";
const CLUB = "57eb2f95-0000-4000-8000-000000000001";
const SECRET = `cvgs_${"S".repeat(43)}`;
const CLIENT_ID = `cvg_client_${"b".repeat(24)}`;

type Captured = { url: string; body: string; redirect: string };

function jwt(claims: Record<string, unknown>): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part(claims)}.signature`;
}

const devStored = (gateway = PERSONA_TARGETS.gateway): StoredComvenioCliState => ({
  schemaVersion: 3, gatewayBaseUrl: gateway, environment: gateway === PERSONA_TARGETS.gateway ? "dev" : "prod",
  connector: { clientId: "x", resource: "y", scopes: [], clubId: CLUB },
});

describe("COMVENIO_AS_PERSONA", () => {
  const originalFetch = globalThis.fetch;
  let captured: Captured[];
  let keystore: PersonaKeyStore;
  let subject = PERSONA;

  beforeEach(async () => {
    captured = [];
    subject = PERSONA;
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
        access_token: jwt({ sub: subject, club_id: CLUB, aud: PERSONA_TARGETS.connector }),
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

  test("the persona's finance device key is its own, apart from the admin's", () => {
    expect(deviceKeyScope({ environment: "dev" })).toBe("dev");
    expect(deviceKeyScope({ environment: "dev", persona: PERSONA })).toBe(`dev|persona|${PERSONA}`);
  });
});
