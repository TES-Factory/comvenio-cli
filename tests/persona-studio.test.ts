// Contract dev-personas-kennwort v2 § E Nr. 2 to Nr. 4, part comvenio-cli: persona birthdate,
// join-club, leave-club with the persona's own grant, and the delete conflicts of § D. Offline: the
// connector and the DEV issuer are answered by a recording fetch; the key store is in memory.
// Synthetic identifiers and values only.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { ComvenioCliState, StoredComvenioCliState } from "../src/auth.ts";
import { PERSONA_VERBS } from "../src/commands/persona.ts";
import { isPersonaError, PERSONA_ERRORS } from "../src/persona/errors.ts";
import {
  adminConnection,
  deletePersona,
  joinPersonaClub,
  leavePersonaClub,
  personaConnection,
  setPersonaBirthdate,
  type PersonaDeps,
} from "../src/persona/flows.ts";
import { memoryBackend, memoryIndex, PersonaKeyStore, type PersonaRecord } from "../src/persona/keystore.ts";
import { PERSONA_TARGETS } from "../src/persona/targets.ts";

const CLUB = "57eb2f95-0000-4000-8000-000000000001";
const FAMILY = "66666666-6666-4666-8666-666666666666";
const PERSONA = "33333333-3333-4333-8333-333333333333";
const OTHER = "55555555-5555-4555-8555-555555555555";
const ADMIN = "77777777-7777-4777-8777-777777777777";
const CLIENT_ID = `cvg_client_${"a".repeat(24)}`;
const SYNTH_SECRET = `cvgs_${"Q".repeat(43)}`;

function jwt(sub: string, extra: Record<string, unknown> = {}): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part({ sub, client_kind: "machine", ...extra })}.signature`;
}

const adminToken = jwt(ADMIN, { aud: "https://mcpdev.comvenio.app/cli", club_id: CLUB });
const devStored = (): StoredComvenioCliState => ({
  schemaVersion: 3,
  gatewayBaseUrl: PERSONA_TARGETS.gateway,
  environment: "dev",
  connector: { clientId: `${PERSONA_TARGETS.auth}/oauth/clients/comvenio-cli`, resource: PERSONA_TARGETS.connector, scopes: ["club.read", "club.write"], clubId: CLUB },
});
const devState = (): ComvenioCliState => ({
  schemaVersion: 3, gatewayBaseUrl: PERSONA_TARGETS.gateway, environment: "dev", clubId: CLUB,
  connectorToken: adminToken, authMode: "oauth", oauth: devStored().connector,
});

function record(overrides: Partial<PersonaRecord> = {}): PersonaRecord {
  return {
    client_id: CLIENT_ID, client_secret: SYNTH_SECRET, email: "persona-gast-1@personas.comvenio.internal", club_id: CLUB,
    password_current: null, password_pending: null, ...overrides,
  };
}

type Call = { tool: string; args: Record<string, unknown>; authorization: string | null };
type Handler = (tool: string, args: Record<string, unknown>) => unknown;

describe("persona birthdate, join-club, leave-club (v2 § E)", () => {
  const originalFetch = globalThis.fetch;
  let tokenRequests: number;
  let calls: Call[];
  let handler: Handler;
  let keystore: PersonaKeyStore;

  const structured = (actionId: string, result: unknown) => ({ structuredContent: { action_id: actionId, result } });
  const preview = (key: string, summary: string) => ({
    structuredContent: { widget: "confirmation", data: { preview: { safe_summary: summary } } },
    _meta: { "comvenio/confirmation": { preview_id: "p-1", confirmation_token: "t-1", idempotency_key: key } },
  });
  // The connector's public error: code and the bare service code as detail (public-tool-error.ts).
  const failure = (code: string, detail?: string) => ({
    isError: true, structuredContent: { error: code.toLowerCase(), code, ...(detail ? { detail } : {}) }, content: [{ type: "text", text: code }],
  });

  beforeEach(() => {
    tokenRequests = 0;
    calls = [];
    const secrets = new Map<string, string>();
    keystore = new PersonaKeyStore(() => memoryBackend(secrets), memoryIndex());
    handler = () => failure("UNKNOWN_ERROR");
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
      const body = await request.text();
      if (request.url === `${PERSONA_TARGETS.auth}/oauth/token`) {
        tokenRequests += 1;
        const form = new URLSearchParams(body);
        const sub = form.get("client_secret") === SYNTH_SECRET ? PERSONA : OTHER;
        return Response.json({ access_token: jwt(sub), token_type: "Bearer", expires_in: 900, scope: "club.read club.write" });
      }
      if (request.url === PERSONA_TARGETS.connector) {
        const parsed = JSON.parse(body) as { id: unknown; params: { name: string; arguments: Record<string, unknown> } };
        calls.push({ tool: parsed.params.name, args: parsed.params.arguments, authorization: request.headers.get("authorization") });
        return Response.json({ jsonrpc: "2.0", id: parsed.id, result: await handler(parsed.params.name, parsed.params.arguments) });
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
      random: (size) => Buffer.alloc(size, 0x41),
      now: () => 1_000_000,
      deviceKey: () => ({ remove: async () => undefined }),
      ...overrides,
    };
  }

  test("the three verbs are offered", () => {
    for (const verb of ["birthdate", "join-club", "leave-club"]) expect(PERSONA_VERBS as readonly string[]).toContain(verb);
  });

  describe("only with the persona's own grant", () => {
    test("birthdate: the persona's token, exactly {user_id, birthdate}; --clear sends null; the answer has no day (v2.1 § 2.15)", async () => {
      await keystore.save(PERSONA, record());
      handler = (tool, args) => {
        expect(tool).toBe("cv_persona_07_birthdate");
        const input = args.input as { birthdate: string | null };
        return structured("cai.persona.07.birthdate", { user_id: PERSONA, birthdate_set: input.birthdate !== null });
      };
      expect(await setPersonaBirthdate({ persona: PERSONA, birthdate: "2010-06-15" }, deps())).toEqual({ user_id: PERSONA, birthdate_set: true });
      expect(calls[0]!.args.input).toEqual({ user_id: PERSONA, birthdate: "2010-06-15" });
      expect(calls[0]!.authorization).toBe(`Bearer ${jwt(PERSONA)}`);
      expect(calls[0]!.authorization).not.toContain(adminToken);
      expect(await setPersonaBirthdate({ persona: PERSONA, birthdate: null }, deps())).toEqual({ user_id: PERSONA, birthdate_set: false });
      expect(calls[1]!.args.input).toEqual({ user_id: PERSONA, birthdate: null });
    });

    test("birthdate: an answer that contradicts the request (or names the day instead) is no success", async () => {
      await keystore.save(PERSONA, record());
      for (const answer of [{ user_id: PERSONA, birthdate_set: false }, { user_id: PERSONA, birthdate: "2010-06-15" }]) {
        handler = () => structured("cai.persona.07.birthdate", answer);
        const error = await setPersonaBirthdate({ persona: PERSONA, birthdate: "2010-06-15" }, deps()).catch((caught: unknown) => caught);
        expect(isPersonaError(error, "PERSONA_ANSWER_INVALID")).toBe(true);
        expect((error as Error).message).not.toContain("2010-06-15");
      }
    });

    test("a grant of another subject: PERSONA_IDENTITY_MISMATCH, nothing reaches the connector", async () => {
      await keystore.save(PERSONA, record({ client_secret: `cvgs_${"W".repeat(43)}` }));
      for (const run of [
        () => setPersonaBirthdate({ persona: PERSONA, birthdate: "2010-06-15" }, deps()),
        () => joinPersonaClub({ persona: PERSONA, club: FAMILY }, deps()),
        () => leavePersonaClub({ persona: PERSONA, club: FAMILY, yes: true }, deps()),
      ]) {
        const error = await run().catch((caught: unknown) => caught);
        expect(isPersonaError(error, "PERSONA_IDENTITY_MISMATCH")).toBe(true);
      }
      expect(calls).toEqual([]);
    });

    test("COMVENIO_AS_PERSONA with another persona: PERSONA_ACT_AS_MISMATCH before the key store or the issuer", async () => {
      await keystore.save(PERSONA, record());
      const env = { COMVENIO_AS_PERSONA: OTHER };
      for (const run of [
        () => setPersonaBirthdate({ persona: PERSONA, birthdate: "2010-06-15" }, deps({ env })),
        () => joinPersonaClub({ persona: PERSONA, club: FAMILY }, deps({ env })),
        () => leavePersonaClub({ persona: PERSONA, club: FAMILY, yes: false }, deps({ env })),
      ]) {
        const error = await run().catch((caught: unknown) => caught);
        expect(isPersonaError(error, "PERSONA_ACT_AS_MISMATCH")).toBe(true);
      }
      expect(tokenRequests).toBe(0);
      expect(calls).toEqual([]);
    });

    test("the same persona in COMVENIO_AS_PERSONA is allowed", async () => {
      await keystore.save(PERSONA, record());
      handler = () => structured("cai.persona.07.birthdate", { user_id: PERSONA, birthdate_set: true });
      await setPersonaBirthdate({ persona: PERSONA, birthdate: "2010-06-15" }, deps({ env: { COMVENIO_AS_PERSONA: PERSONA } }));
      expect(calls).toHaveLength(1);
    });

    test("no key store entry: PERSONA_NOT_IN_KEYCHAIN, nothing sent", async () => {
      const error = await joinPersonaClub({ persona: PERSONA, club: FAMILY }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_NOT_IN_KEYCHAIN")).toBe(true);
      expect(tokenRequests).toBe(0);
    });
  });

  describe("birthdate input", () => {
    test("a value that is not YYYY-MM-DD is refused before anything is sent", async () => {
      await keystore.save(PERSONA, record());
      for (const bad of ["15.06.2010", "2010-6-15", "2010-06-15T00:00:00Z"]) {
        const error = await setPersonaBirthdate({ persona: PERSONA, birthdate: bad }, deps()).catch((caught: unknown) => caught);
        expect(isPersonaError(error, "PERSONA_BIRTHDATE_INVALID")).toBe(true);
      }
      expect(tokenRequests).toBe(0);
    });

    test("the service's 422 PERSONA_BIRTHDATE_INVALID passes under its own code", async () => {
      await keystore.save(PERSONA, record());
      handler = () => failure("VALIDATION_FAILED", "PERSONA_BIRTHDATE_INVALID");
      const error = await setPersonaBirthdate({ persona: PERSONA, birthdate: "2099-01-01" }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_BIRTHDATE_INVALID")).toBe(true);
      expect((error as { code: string }).code).toBe("VALIDATION_FAILED");
    });
  });

  describe("join-club and leave-club", () => {
    test("join-club sends target_club_id (not the grant club); the answer names the target", async () => {
      await keystore.save(PERSONA, record());
      handler = (tool) => {
        expect(tool).toBe("cv_persona_08_club_join");
        return structured("cai.persona.08.club_join", { user_id: PERSONA, club_id: FAMILY, member_id: "abababab-abab-4bab-8bab-abababababab" });
      };
      const result = await joinPersonaClub({ persona: PERSONA, club: FAMILY }, deps());
      expect(result).toEqual({ user_id: PERSONA, club_id: FAMILY, member_id: "abababab-abab-4bab-8bab-abababababab" });
      expect(calls[0]!.args.input).toEqual({ user_id: PERSONA, target_club_id: FAMILY });
      expect(JSON.stringify(calls[0]!.args)).not.toContain(CLUB);
    });

    test("leave-club without --yes: only the preview, no confirmation, nothing changed", async () => {
      await keystore.save(PERSONA, record());
      handler = (tool, args) => {
        expect(tool).toBe("cv_persona_09_club_leave");
        return preview(String(args.idempotency_key), `Beendet die Mitgliedschaft der Test-Persona ${PERSONA} im Verein ${FAMILY}.`);
      };
      const result = await leavePersonaClub({ persona: PERSONA, club: FAMILY, yes: false }, deps());
      expect(calls.map((call) => call.tool)).toEqual(["cv_persona_09_club_leave"]);
      expect(result).toMatchObject({ left: false, user_id: PERSONA, club_id: FAMILY, next: `comvenio persona leave-club --persona ${PERSONA} --club ${FAMILY} --yes` });
      expect((result as { preview: string }).preview).toContain(FAMILY);
    });

    test("leave-club --yes: preview, then confirmation with the same key", async () => {
      await keystore.save(PERSONA, record());
      handler = (tool, args) => (tool === "action_confirm"
        ? structured("cai.persona.09.club_leave", { left: true, user_id: PERSONA, club_id: FAMILY })
        : preview(String(args.idempotency_key), "Vorschau"));
      const result = await leavePersonaClub({ persona: PERSONA, club: FAMILY, yes: true }, deps());
      expect(result).toEqual({ left: true, user_id: PERSONA, club_id: FAMILY });
      expect(calls.map((call) => call.tool)).toEqual(["cv_persona_09_club_leave", "action_confirm"]);
      expect(calls[0]!.args.input).toEqual({ user_id: PERSONA, target_club_id: FAMILY });
      expect(calls[1]!.args).toMatchObject({ preview_id: "p-1", confirmation_token: "t-1", idempotency_key: calls[0]!.args.idempotency_key });
      for (const call of calls) expect(call.authorization).toBe(`Bearer ${jwt(PERSONA)}`);
    });

    for (const [code, detail, step] of [
      ["PERMISSION_DENIED", "PERSONA_FAMILY_ONLY", "join"],
      ["PERMISSION_DENIED", "PERSONA_SELF_ONLY", "join"],
      ["CONFLICT", "PERSONA_MEMBER_CONFLICT", "join"],
      ["CONFLICT", "PERSONA_HOME_CLUB", "leave"],
      ["NOT_FOUND", "PERSONA_NOT_MEMBER", "leave"],
      ["CONFLICT", "PERSONA_MEMBERSHIP_CHANGED", "leave"],
    ] as const) {
      test(`${step}: ${detail} passes under its own code (${code})`, async () => {
        await keystore.save(PERSONA, record());
        handler = (tool, args) => (step === "leave" && tool !== "action_confirm" ? preview(String(args.idempotency_key), "Vorschau") : failure(code, detail));
        const error = await (step === "join"
          ? joinPersonaClub({ persona: PERSONA, club: FAMILY }, deps())
          : leavePersonaClub({ persona: PERSONA, club: FAMILY, yes: true }, deps())).catch((caught: unknown) => caught);
        expect(isPersonaError(error, detail)).toBe(true);
        expect((error as { code: string }).code).toBe(code);
      });
    }

    test("a --club that is no club id is refused before anything is sent", async () => {
      await keystore.save(PERSONA, record());
      const error = await joinPersonaClub({ persona: PERSONA, club: "jagabluat" }, deps()).catch((caught: unknown) => caught);
      expect(isPersonaError(error, "PERSONA_REQUEST_INVALID")).toBe(true);
      expect(tokenRequests).toBe(0);
    });
  });

  describe("delete with 409 (v2 § D, § E Nr. 4)", () => {
    for (const code of ["PERSONA_FOREIGN_MEMBERSHIP", "PERSONA_MEMBERSHIP_CHANGED"] as const) {
      test(`${code}: explained with the next step, without club ids; the key store entry stays`, async () => {
        await keystore.save(PERSONA, record());
        handler = (tool, args) => (tool === "action_confirm" ? failure("CONFLICT", code) : preview(String(args.idempotency_key), "Vorschau"));
        const error = await deletePersona({ persona: PERSONA, yes: true }, deps()).catch((caught: unknown) => caught);
        expect(isPersonaError(error, code)).toBe(true);
        const message = (error as Error).message;
        expect(message).toContain("Nächster Schritt");
        // The changed membership names the repeat of the same command (it is shared with leave-club).
        expect(message).toContain(code === "PERSONA_FOREIGN_MEMBERSHIP" ? "comvenio persona delete" : "denselben Befehl erneut");
        expect(message).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u);
        expect(await keystore.load(PERSONA)).not.toBeNull();
      });
    }

    test("the fixed sentences of the new codes name no club id", () => {
      for (const code of [
        "PERSONA_FOREIGN_MEMBERSHIP", "PERSONA_MEMBERSHIP_CHANGED", "PERSONA_FAMILY_ONLY", "PERSONA_HOME_CLUB",
        // v2.1 § 2.20 and member-service S7: each also names its next step.
        "PERSONA_SCOPE_REQUIRED", "PERSONA_NOT_ACTIVE", "PERSONA_DEPENDENTS_REMAIN", "PERSONA_BINDING_AMBIGUOUS", "PERSONA_JOIN_UNFINISHED",
      ] as const) {
        expect(PERSONA_ERRORS[code][1]).not.toMatch(/[0-9a-f]{8}-/u);
      }
      for (const code of ["PERSONA_SCOPE_REQUIRED", "PERSONA_NOT_ACTIVE", "PERSONA_DEPENDENTS_REMAIN", "PERSONA_BINDING_AMBIGUOUS", "PERSONA_JOIN_UNFINISHED"] as const) {
        expect(PERSONA_ERRORS[code][1]).toContain("Nächster Schritt");
      }
    });
  });
});
