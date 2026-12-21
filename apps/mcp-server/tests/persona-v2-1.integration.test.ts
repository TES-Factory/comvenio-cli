// Contract dev-personas-kennwort v2.1, part comvenio-cli (Feature 2026-12-20-4/S10): end to end from
// the CLI's persona flows through the CLI's connector client and the real MCP HTTP server of the
// connector to a test auth-service answered here.
// - § 2.20: every promised refusal (and PERSONA_JOIN_UNFINISHED of member-service S7) reaches the
//   CLI under its own code with the next step, without a club id, as an error (exit != 0).
// - § 2.15: `persona birthdate` and cai.persona.07.birthdate answer only {user_id, birthdate_set};
//   the day appears in no answer, no error, no key store entry and no stored connector record.
// - Z6 (§ 2.4 Nr. 3): an actor of a persona, by exchange of its grant, by a token presented directly
//   and in a job, acts only in its grant club; the data of a family club are the same before and
//   after.
// The sign-ins are synthetic; every address other than the local connector is answered here, so no
// request leaves the machine.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import type { JsonValue } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import {
  ExactProviderHintResolver,
  McpHttpServer,
  NullTelemetrySink,
  type AuthenticatedConnectorPrincipal,
  type McpRuntimeOptions,
} from "../src/http/index.ts";
import { createRuntimeAccessPolicy, createRuntimeServer } from "../src/runtime-tools.ts";
import { InMemoryDomainStateStore, type DomainStateStore } from "../src/domain-state-store.ts";
import { DATA_UPLOAD_EXECUTOR } from "../src/jobs/data-upload-executor.ts";
import type { JobExecutionContext } from "../src/jobs/executors.ts";
import type { ComvenioCliState, StoredComvenioCliState } from "../../../src/auth.ts";
import { reportCliError } from "../../../src/cli-error-report.ts";
import { exitCodeFor } from "../../../src/errors.ts";
import { PERSONA_ERRORS, PersonaError, type PersonaErrorCode } from "../../../src/persona/errors.ts";
import {
  adminConnection,
  deletePersona,
  joinPersonaClub,
  leavePersonaClub,
  personaConnection,
  setPersonaBirthdate,
  type PersonaDeps,
} from "../../../src/persona/flows.ts";
import { memoryBackend, memoryIndex, PersonaKeyStore, type PersonaRecord } from "../../../src/persona/keystore.ts";
import { PERSONA_TARGETS } from "../../../src/persona/targets.ts";

const GRANT_CLUB = "57eb2f95-0000-4000-8000-000000000001";
// A club of the persona's test family, not its grant club.
const FAMILY_CLUB = "66666666-6666-4666-8666-666666666666";
const FOUNDED_CLUB = "22222222-2222-4222-8222-222222222222";
const ADMIN = "77777777-7777-4777-8777-777777777777";
const PERSONA = "33333333-3333-4333-8333-333333333333";
const CLIENT_ID = `cvg_client_${"a".repeat(24)}`;
const SYNTH_SECRET = `cvgs_${"Q".repeat(43)}`;
const DAY = "2001-02-03";
const DEV_API = "https://apidev.comvenio.app";
const TOKEN_URL = `${PERSONA_TARGETS.auth}/oauth/token`;
const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu;

function jwt(sub: string, extra: Record<string, unknown> = {}): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part({ sub, client_kind: "machine", ...extra })}.signature`;
}

function subjectOf(token: string): string {
  return (JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as { sub: string }).sub;
}

const adminToken = jwt(ADMIN, { aud: PERSONA_TARGETS.connector, club_id: GRANT_CLUB });
const devStored = (): StoredComvenioCliState => ({
  schemaVersion: 3,
  gatewayBaseUrl: PERSONA_TARGETS.gateway,
  environment: "dev",
  connector: { clientId: `${PERSONA_TARGETS.auth}/oauth/clients/comvenio-cli`, resource: PERSONA_TARGETS.connector, scopes: ["club.read", "club.write"], clubId: GRANT_CLUB },
});
const devState = (stored: StoredComvenioCliState): ComvenioCliState => ({
  schemaVersion: 3, gatewayBaseUrl: PERSONA_TARGETS.gateway, environment: "dev", clubId: GRANT_CLUB,
  connectorToken: adminToken, authMode: "oauth", oauth: stored.connector,
});

function principal(subject: string): AuthenticatedConnectorPrincipal {
  return {
    subject_id: subject,
    oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    client_id: subject === ADMIN ? "https://provider.example/client.json" : CLIENT_ID as `cvg_client_${string}`,
    provider: null,
    // A persona's grant (and its actor token) always names its grant club (v2 § C.5).
    club_id: GRANT_CLUB,
    scopes: ["club.read", "club.write", "admin.write"],
    expires_at_epoch_seconds: Math.floor(Date.now() / 1_000) + 900,
    backend_actor_token: `backend-actor-token-${subject}`,
  };
}

function capability(subject: string): CapabilitySnapshot {
  const now = new Date();
  return {
    subject_id: subject,
    member_id: "99999999-9999-4999-8999-999999999999",
    club_id: GRANT_CLUB,
    department_ids: [],
    permissions: { manage_club_settings: true, manage_club_areas: true },
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

/** Records everything the connector puts into its state store. */
function recordingStore(inner: InMemoryDomainStateStore, log: string[]): DomainStateStore {
  return new Proxy(inner, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        log.push(JSON.stringify(args));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  }) as unknown as DomainStateStore;
}

type Captured = { url: string; method: string; body: string };
type Refusal = { status: number; code: string } | null;

describe("dev-personas-kennwort v2.1 through the CLI and the real connector (S10)", () => {
  const originalFetch = globalThis.fetch;
  const captured: Captured[] = [];
  const stored: string[] = [];
  // The departments per club of the test club-service: Z6 compares them before and after.
  const departments = new Map<string, string[]>();
  // The next answer of the auth-service route under test (null: success).
  const refusals: Record<"birthdate" | "join" | "leave" | "delete", Refusal> = { birthdate: null, join: null, leave: null, delete: null };
  let server: McpHttpServer;
  let baseUrl: string;
  let store: InMemoryDomainStateStore;
  let secrets: Map<string, string>;
  let keystore: PersonaKeyStore;

  const refuse = (refusal: NonNullable<Refusal>) => Response.json({ detail: { code: refusal.code, message: `Verein ${FAMILY_CLUB}` } }, { status: refusal.status });

  beforeAll(async () => {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
      // The CLI's connector client: to the real connector on loopback.
      if (request.url === PERSONA_TARGETS.connector) return originalFetch(`${baseUrl}/cli`, { method: "POST", headers: request.headers, body: await request.text() });
      const url = new URL(request.url);
      if (url.hostname === "127.0.0.1") return originalFetch(input, init);
      const body = await request.text();
      captured.push({ url: request.url, method: request.method, body });
      // The DEV issuer: the persona's grant from the key store gives the persona's token.
      if (request.url === TOKEN_URL) {
        const sub = new URLSearchParams(body).get("client_secret") === SYNTH_SECRET ? PERSONA : "55555555-5555-4555-8555-555555555555";
        return Response.json({ access_token: jwt(sub), token_type: "Bearer", expires_in: 900, scope: "club.read club.write" });
      }
      if (url.pathname === "/auth/oauth/introspect") return Response.json({ active: true, client_kind: "machine" });
      if (url.pathname === "/rights") return Response.json({});
      // The test auth-service (DEV): the persona routes.
      if (url.pathname === `/auth/dev/personas/${PERSONA}/birthdate` && request.method === "PUT") {
        if (refusals.birthdate) return refuse(refusals.birthdate);
        return Response.json({ user_id: PERSONA, birthdate: (JSON.parse(body) as { birthdate: string | null }).birthdate });
      }
      if (url.pathname === `/auth/dev/personas/${PERSONA}/clubs` && request.method === "POST") {
        if (refusals.join) return refuse(refusals.join);
        return Response.json({ user_id: PERSONA, club_id: FAMILY_CLUB, member_id: "abababab-abab-4bab-8bab-abababababab" }, { status: 201 });
      }
      if (url.pathname === `/auth/dev/personas/${PERSONA}/clubs/${FAMILY_CLUB}` && request.method === "DELETE") {
        if (refusals.leave) return refuse(refusals.leave);
        return new Response(null, { status: 204 });
      }
      if (url.pathname === `/auth/dev/personas/${PERSONA}` && request.method === "DELETE") {
        if (refusals.delete) return refuse(refusals.delete);
        return Response.json({ deleted: true });
      }
      // The test club-service: departments of a club.
      const department = /^\/club\/departments\/([0-9a-f-]{36})$/u.exec(url.pathname);
      if (department && request.method === "POST") {
        const club = department[1]!;
        const name = (JSON.parse(body) as { name: string }).name;
        departments.set(club, [...(departments.get(club) ?? []), name]);
        return Response.json({ id: "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd", club_id: club, name }, { status: 201 });
      }
      return Response.json({ detail: "unexpected" }, { status: 599 });
    }) as typeof fetch;
    const authenticator = {
      async authenticate(input: { raw_token: string; request_id: string }) {
        return principal(subjectOf(input.raw_token));
      },
    };
    store = new InMemoryDomainStateStore();
    const recording = recordingStore(store, stored);
    const upstreams = { api_base_url: DEV_API, auth_base_url: `${DEV_API}/auth` };
    const options: McpRuntimeOptions = {
      environment: "development",
      public_origin: "https://mcpdev.comvenio.app",
      edge_shared_secret: null,
      allowed_hosts: ["127.0.0.1"],
      allowed_origins: [],
      upstreams,
      authenticator,
      cli_authenticator: authenticator,
      cli_resource: PERSONA_TARGETS.connector,
      provider_resolver: new ExactProviderHintResolver(),
      capability_resolver: {
        async resolve(input) {
          await fetch(`${DEV_API}/rights`, { headers: { authorization: `Bearer ${input.backend_actor_token}` } });
          return capability(input.context.subject_id!);
        },
      },
      access_policy: createRuntimeAccessPolicy("development", "full_connector_v1"),
      server_factory: (requestContext) => createRuntimeServer({
        domain_state_store: recording,
        environment: "development",
        api_base_url: upstreams.api_base_url,
        auth_base_url: upstreams.auth_base_url,
        public_origin: "https://mcpdev.comvenio.app",
        context: requestContext,
        club_agent_capabilities: [],
        release_scope: "full_connector_v1",
      }),
      readiness_dependencies: [
        { name: "catalog", required: true, async check() { return true; } },
        { name: "auth", required: true, async check() { return true; } },
      ],
      telemetry: new NullTelemetrySink(),
    };
    server = new McpHttpServer(options);
    const address = await server.listen(0, "127.0.0.1");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    try {
      if (server) await server.drain();
    } finally {
      await store?.close();
    }
  });

  beforeEach(async () => {
    for (const key of Object.keys(refusals) as (keyof typeof refusals)[]) refusals[key] = null;
    secrets = new Map();
    keystore = new PersonaKeyStore(() => memoryBackend(secrets), memoryIndex());
    await keystore.save(PERSONA, {
      client_id: CLIENT_ID, client_secret: SYNTH_SECRET, email: "persona-gast-1@personas.comvenio.internal", club_id: GRANT_CLUB,
      password_current: null, password_pending: null,
    } satisfies PersonaRecord);
  });

  function deps(): PersonaDeps {
    return {
      env: {},
      keystore,
      admin: () => adminConnection({}, devStored, async (signIn) => devState(signIn)),
      persona: (record) => personaConnection(record, {}),
      random: (size) => Buffer.alloc(size, 0x41),
      now: () => 1_000_000,
      deviceKey: () => ({ remove: async () => undefined }),
    };
  }

  /** The CLI's error report (stderr and exit code) for a caught error, as `comvenio` prints it. */
  function report(error: unknown): { text: string; exit: number } {
    const lines: string[] = [];
    reportCliError(error, [], { LANG: "de_DE.UTF-8" }, (line) => { lines.push(line); });
    return { text: lines.join("\n"), exit: exitCodeFor(error) };
  }

  describe("§ 2.20: each promised code arrives at the CLI with its next step", () => {
    const cases: { code: PersonaErrorCode; status: number; route: keyof typeof refusals; run: () => Promise<unknown>; step: string }[] = [
      { code: "PERSONA_SCOPE_REQUIRED", status: 403, route: "birthdate", run: () => setPersonaBirthdate({ persona: PERSONA, birthdate: DAY }, deps()), step: "persona delete" },
      { code: "PERSONA_SCOPE_REQUIRED", status: 403, route: "join", run: () => joinPersonaClub({ persona: PERSONA, club: FAMILY_CLUB }, deps()), step: "persona delete" },
      { code: "PERSONA_SCOPE_REQUIRED", status: 403, route: "leave", run: () => leavePersonaClub({ persona: PERSONA, club: FAMILY_CLUB, yes: true }, deps()), step: "persona delete" },
      { code: "PERSONA_NOT_ACTIVE", status: 409, route: "join", run: () => joinPersonaClub({ persona: PERSONA, club: FAMILY_CLUB }, deps()), step: "persona reissue" },
      { code: "PERSONA_JOIN_UNFINISHED", status: 503, route: "join", run: () => joinPersonaClub({ persona: PERSONA, club: FAMILY_CLUB }, deps()), step: "persona leave-club" },
      { code: "PERSONA_DEPENDENTS_REMAIN", status: 409, route: "delete", run: () => deletePersona({ persona: PERSONA, founded_club: FOUNDED_CLUB, yes: true }, deps()), step: "angelegten Personas löschen" },
      { code: "PERSONA_BINDING_AMBIGUOUS", status: 409, route: "delete", run: () => deletePersona({ persona: PERSONA, yes: true }, deps()), step: "Bereinigung von Hand" },
    ];
    for (const { code, status, route, run, step } of cases) {
      test(`${route}: ${status} ${code}`, async () => {
        refusals[route] = { status, code };
        const before = captured.length;
        const error = await run().catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(PersonaError);
        expect((error as PersonaError).persona_code).toBe(code);
        expect((error as PersonaError).code).toBe(PERSONA_ERRORS[code][0]);
        const { text, exit } = report(error);
        expect(exit).not.toBe(0);
        expect(text).toContain(code);
        expect(text).toContain("Nächster Schritt");
        expect(text).toContain(step);
        // No club id: neither the family club the service text named nor any other.
        expect(text).not.toMatch(UUID_TEXT);
        // The refusal came from the auth-service route (through the connector), not before it.
        expect(captured.slice(before).some((entry) => entry.url.startsWith(`${DEV_API}/auth/dev/personas/${PERSONA}`))).toBe(true);
        // The key store entry stays.
        expect(await keystore.load(PERSONA)).not.toBeNull();
      });
    }
  });

  describe("§ 2.15: the birthdate never appears in an output", () => {
    test("set and clear answer only {user_id, birthdate_set}; key store and connector records hold no day", async () => {
      const storedBefore = stored.length;
      const set = await setPersonaBirthdate({ persona: PERSONA, birthdate: DAY }, deps());
      expect(set).toEqual({ user_id: PERSONA, birthdate_set: true });
      const cleared = await setPersonaBirthdate({ persona: PERSONA, birthdate: null }, deps());
      expect(cleared).toEqual({ user_id: PERSONA, birthdate_set: false });
      // The service got the day (it checks it), the outputs do not carry it back.
      expect(captured.some((entry) => entry.body.includes(DAY))).toBe(true);
      expect(JSON.stringify([set, cleared])).not.toContain(DAY);
      expect([...secrets.values()].join("\n")).not.toContain(DAY);
      for (const record of stored.slice(storedBefore)) expect(record).not.toContain(DAY);
    });

    test("a refusal of the service and an invalid day name no date in the CLI's error", async () => {
      refusals.birthdate = { status: 422, code: "PERSONA_BIRTHDATE_INVALID" };
      const refused = await setPersonaBirthdate({ persona: PERSONA, birthdate: "2099-01-01" }, deps()).catch((caught: unknown) => caught);
      expect((refused as PersonaError).persona_code).toBe("PERSONA_BIRTHDATE_INVALID");
      expect(report(refused).text).not.toContain("2099-01-01");
      const malformed = await setPersonaBirthdate({ persona: PERSONA, birthdate: "03.02.2001" }, deps()).catch((caught: unknown) => caught);
      expect((malformed as PersonaError).persona_code).toBe("PERSONA_BIRTHDATE_INVALID");
      expect(report(malformed).text).not.toContain("03.02.2001");
    });
  });

  describe("Z6 (§ 2.4 Nr. 3): a persona acts only in its grant club", () => {
    const department = { name: "Z6 Probe" };

    test("by exchange of its grant (CLI): club_id of a family club is refused, nothing sent, family data unchanged", async () => {
      const familyBefore = JSON.stringify(departments.get(FAMILY_CLUB) ?? []);
      const connection = await personaConnection((await keystore.load(PERSONA))!, {});
      expect(connection.sub).toBe(PERSONA);
      const before = captured.length;
      const error = await connection.client.callAction({
        action_id: "cai.club.08.department_add", input: { club_id: FAMILY_CLUB, department }, idempotency_key: crypto.randomUUID(),
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(Error);
      expect(captured.slice(before).filter((entry) => entry.url.includes("/club/departments/"))).toEqual([]);
      expect(JSON.stringify(departments.get(FAMILY_CLUB) ?? [])).toBe(familyBefore);
    });

    test("by a token presented directly: the effect lands in the grant club only", async () => {
      const familyBefore = JSON.stringify(departments.get(FAMILY_CLUB) ?? []);
      const grantBefore = (departments.get(GRANT_CLUB) ?? []).length;
      const response = await originalFetch(`${baseUrl}/cli`, {
        method: "POST",
        headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18", Authorization: `Bearer ${jwt(PERSONA)}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "cv_club_08_department_add", arguments: { input: { department }, idempotency_key: crypto.randomUUID() } } }),
      });
      const raw = await response.text();
      expect(raw).not.toContain("\"isError\":true");
      expect(departments.get(GRANT_CLUB)?.length).toBe(grantBefore + 1);
      expect(JSON.stringify(departments.get(FAMILY_CLUB) ?? [])).toBe(familyBefore);
      expect(captured.filter((entry) => entry.url.includes(`/departments/${FAMILY_CLUB}`))).toEqual([]);
    });

    test("in a job: an input naming a family club stops before the first effect", async () => {
      const effects: string[] = [];
      const job = {
        envelope: {
          context: { request_id: "req-z6", club_id: GRANT_CLUB, subject_id: PERSONA },
          input: { club_id: FAMILY_CLUB, source_file_id: "e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1", filename: "z6.csv", content_type: "text/csv", expected_size: 10, context_type: "club" },
        },
        record: { handle: { club_id: GRANT_CLUB } },
        file_metadata: { getFile: async () => { effects.push("getFile"); return null; } },
      } as unknown as JobExecutionContext;
      const error = await DATA_UPLOAD_EXECUTOR.execute(job).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(Error);
      expect(effects).toEqual([]);
    });
  });
});
