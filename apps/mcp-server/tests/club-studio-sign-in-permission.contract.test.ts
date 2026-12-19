import { describe, expect, test } from "bun:test";

import { createConnectorError, isConnectorError, type JsonValue } from "@comvenio/connector-contracts";

import { publishedRuntimeToolNames } from "../src/runtime-tools.ts";
import { DEVELOPMENT_ONLY_TOOL_NAMES, actionToolName } from "../src/development-only.ts";
import { DEVELOPMENT_RELEASED_ACTION_IDS, availableIn, developmentUpstreamsHold } from "../src/domain-runtime.ts";
import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";

// Contract comvenio-sign-in v3 § 4.9, § 6: the club board allows the sign-in with Comvenio for Studio.
const clubId = "11111111-1111-4111-8111-111111111111";
const userId = "44444444-4444-4444-8444-444444444444";
const permId = "22222222-2222-4222-8222-222222222222";
const otherPerm = "33333333-3333-4333-8333-333333333333";
const PATH = `/clubs/${clubId}/studio-sign-in-permission`;
const GET = "cai.club.45.studio_sign_in_permission_get" as const;
const SET = "cai.club.46.studio_sign_in_permission_set" as const;
const REVOKE = "cai.club.47.studio_sign_in_permission_revoke" as const;
const SHA = "8cc6a1b797721d0c87060e270ca6e299f0e0ed89d3800c5198a164b7a9720f05";
const NEW_SHA = "a".repeat(64);

type Call = { method: string; service: string; path: string; body?: JsonValue };
const context = { club_id: clubId, subject_id: userId, request_id: "a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0" };

const PARAGRAPHS = [
  "Mitglieder dürfen ihre Mitgliedschaft an Comvenio Studio geben",
  "Wenn ihr das erlaubt, sieht jedes Mitglied eures Vereins ab 16 Jahren bei der Anmeldung in Comvenio Studio euren Verein. ".repeat(3).trim(),
  "Mit dem Schalter weist ihr Comvenio an, dafür die laufende Mitgliedschaft anzuzeigen. ".repeat(5).trim(),
  "Ihr könnt die Erlaubnis jederzeit hier zurücknehmen. ".repeat(6).trim(),
];
const permission = (over: Record<string, unknown> = {}) => ({
  permission_id: permId, club_id: clubId, notice_sha256: SHA, granted_by: userId, granted_at: "2026-12-19T10:00:00Z",
  revoked_by: null, revoked_at: null, ...over,
});
const overview = (active: unknown, sha = SHA) => ({
  active, history: [], notice: { version: "verein-1", paragraphs: PARAGRAPHS, sha256: sha },
});

async function tools() {
  return import("../src/tools/identity-club-member-team-role/handlers.ts");
}
function gateway(answer: (call: Call) => unknown) {
  const calls: Call[] = [];
  return { calls, client: { request: async (call: Call) => { calls.push(call); return answer(call); } } };
}
async function prepare(id: typeof SET | typeof REVOKE, answer: (call: Call) => unknown) {
  const { K7_CONFIRMATION_PREPARERS } = await tools();
  const { calls, client } = gateway(answer);
  const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId }) as JsonValue;
  const prepared = await K7_CONFIRMATION_PREPARERS[id]!(input, context as never, client as never);
  return { calls, prepared };
}
async function run(id: typeof GET | typeof SET | typeof REVOKE, answer: (call: Call) => unknown, bound?: Record<string, JsonValue>) {
  const { K7_ACTION_HANDLERS } = await tools();
  const { calls, client } = gateway(answer);
  const input = K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId }) as JsonValue;
  const raw = await K7_ACTION_HANDLERS[id]!(input, context as never, client as never, bound);
  return { calls, result: K7_ACTION_SCHEMAS[id].output.parse(raw) as Record<string, unknown> };
}
async function failure(promise: Promise<unknown>): Promise<{ code: string; detail?: string; message: string }> {
  try {
    await promise;
  } catch (error) {
    return isConnectorError(error) ? { code: error.code, detail: error.detail, message: error.message } : { code: "other", message: String(error) };
  }
  return { code: "not refused", message: "" };
}

describe("definitions (comvenio-sign-in v3 § 6)", () => {
  test("three club actions on the routes of the club-service, manage_club_settings", () => {
    const routes = (id: keyof typeof K7_ACTION_DEFINITIONS) =>
      K7_ACTION_DEFINITIONS[id].backend_routes.map((r) => [r.method, r.service, r.normalized_path_template]);
    const route = "/clubs/{club_id}/studio-sign-in-permission";
    expect(routes(GET)).toEqual([["GET", "club", route]]);
    expect(routes(SET)).toEqual([["GET", "club", route], ["PUT", "club", route]]);
    expect(routes(REVOKE)).toEqual([["GET", "club", route], ["DELETE", "club", route]]);
    for (const id of [GET, SET, REVOKE]) {
      expect(K7_ACTION_DEFINITIONS[id].domain).toBe("club");
      expect(K7_ACTION_DEFINITIONS[id].permission_policy.all_of).toEqual(["manage_club_settings"]);
    }
    expect(K7_ACTION_DEFINITIONS[GET].risk_class).toBe("read");
    expect(K7_ACTION_DEFINITIONS[GET].required_scopes).toEqual(["club.read"]);
    for (const id of [SET, REVOKE]) {
      expect(K7_ACTION_DEFINITIONS[id].risk_class).toBe("critical_write");
      expect(K7_ACTION_DEFINITIONS[id].confirmation).toBe("required");
      expect(K7_ACTION_DEFINITIONS[id].required_scopes).toEqual(["club.read", "admin.write"]);
    }
  });

  test("input is strict: only club_id", () => {
    for (const id of [GET, SET, REVOKE]) {
      expect(() => K7_ACTION_SCHEMAS[id].input.parse({ club_id: clubId, notice_sha256: SHA })).toThrow();
    }
  });
});

describe("cai.club.45.studio_sign_in_permission_get", () => {
  test("reads the active permission and the text with its hash", async () => {
    const { calls, result } = await run(GET, () => overview(permission()));
    expect(calls.map((c) => [c.method, c.service, c.path])).toEqual([["GET", "club", PATH]]);
    expect((result.active as Record<string, unknown>).permission_id).toBe(permId);
    expect((result.notice as Record<string, unknown>).version).toBe("verein-1");
  });

  test("no permission: active is null", async () => {
    const { result } = await run(GET, () => overview(null));
    expect(result.active).toBeNull();
  });
});

describe("cai.club.46.studio_sign_in_permission_set", () => {
  test("the preview shows the text word for word within 1000 characters and binds the hash", async () => {
    const { calls, prepared } = await prepare(SET, () => overview(null));
    expect(calls.map((c) => [c.method, c.path])).toEqual([["GET", PATH]]);
    expect(prepared.bound).toEqual({ active_permission_id: null, notice_sha256: SHA });
    expect(prepared.safe_summary.length).toBeLessThanOrEqual(1_000);
    expect(prepared.safe_summary).toContain(PARAGRAPHS[0]!);
    expect(prepared.safe_summary).toContain("verein-1");
    expect(prepared.safe_summary).toContain("cai.club.45.studio_sign_in_permission_get");
  });

  test("an active permission: the preview says nothing changes", async () => {
    const { prepared } = await prepare(SET, () => overview(permission()));
    expect(prepared.safe_summary).toContain("schon aktiv");
    expect(prepared.bound).toEqual({ active_permission_id: permId, notice_sha256: SHA });
  });

  test("confirmation checks text and state, then PUTs the hash of the previewed text", async () => {
    const { calls, result } = await run(SET, (call) => (call.method === "GET" ? overview(null) : permission()),
      { active_permission_id: null, notice_sha256: SHA });
    expect(calls.map((c) => [c.method, c.path])).toEqual([["GET", PATH], ["PUT", PATH]]);
    expect(calls[1]!.body).toEqual({ notice_sha256: SHA });
    expect(result.permission_id).toBe(permId);
  });

  test("a newer text since the preview: CONFLICT notice_outdated, nothing sent", async () => {
    const seen: string[] = [];
    const out = await failure(run(SET, (call) => { seen.push(call.method); return overview(null, NEW_SHA); }, { active_permission_id: null, notice_sha256: SHA }));
    expect(seen).toEqual(["GET"]);
    expect([out.code, out.detail]).toEqual(["CONFLICT", "notice_outdated"]);
  });

  test("a changed state since the preview: CONFLICT permission_conflict, no PUT", async () => {
    const seen: string[] = [];
    const out = await failure(run(SET, (call) => { seen.push(call.method); return overview(permission({ permission_id: otherPerm })); },
      { active_permission_id: null, notice_sha256: SHA }));
    expect([out.code, out.detail]).toEqual(["CONFLICT", "permission_conflict"]);
    expect(seen).toEqual(["GET"]);
  });

  test("without the record of the preview nothing is sent", async () => {
    let sent = 0;
    const out = await failure(run(SET, () => { sent++; return {}; }));
    expect(out.code).toBe("CONFIRMATION_MISMATCH");
    expect(sent).toBe(0);
  });
});

describe("cai.club.47.studio_sign_in_permission_revoke", () => {
  test("the preview names the effect and binds the permission", async () => {
    const { prepared } = await prepare(REVOKE, () => overview(permission()));
    expect(prepared.bound).toEqual({ permission_id: permId });
    expect(prepared.safe_summary).toContain("Nimmt die Erlaubnis zurück");
  });

  test("no active permission: NOT_FOUND permission_not_found already in the preview", async () => {
    const out = await failure(prepare(REVOKE, () => overview(null)));
    expect([out.code, out.detail]).toEqual(["NOT_FOUND", "permission_not_found"]);
  });

  test("confirmation DELETEs and names what was revoked", async () => {
    const { calls, result } = await run(REVOKE, (call) => (call.method === "GET" ? overview(permission()) : null), { permission_id: permId });
    expect(calls.map((c) => [c.method, c.path])).toEqual([["GET", PATH], ["DELETE", PATH]]);
    expect(result).toEqual({ revoked: true, permission_id: permId });
  });

  test("a changed state since the preview: CONFLICT permission_conflict, no DELETE", async () => {
    for (const now of [overview(null), overview(permission({ permission_id: otherPerm }))]) {
      const seen: string[] = [];
      const out = await failure(run(REVOKE, (call) => { seen.push(call.method); return now; }, { permission_id: permId }));
      expect([out.code, out.detail]).toEqual(["CONFLICT", "permission_conflict"]);
      expect(seen).toEqual(["GET"]);
    }
  });

  test("answer lost after the DELETE: the state decides what is reported", async () => {
    let gets = 0;
    const lost = (after: unknown) => (call: Call) => {
      if (call.method === "DELETE") throw createConnectorError({ code: "UPSTREAM_TIMEOUT", message: "x", request_id: context.request_id, retryable: true });
      gets++;
      return gets === 1 ? overview(permission()) : after;
    };
    const gone = await run(REVOKE, lost(overview(null)), { permission_id: permId });
    expect(gone.result).toEqual({ revoked: true, permission_id: permId });
    gets = 0;
    const still = await failure(run(REVOKE, lost(overview(permission())), { permission_id: permId }));
    expect(still.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(still.message).toContain("besteht weiterhin");
  });
});

describe("refusals reach the customer as reviewed codes", () => {
  async function published(error: unknown, actionId: string) {
    const { publicToolError } = await import("../src/public-tool-error.ts");
    const answer = publicToolError({ request_id: "req", scopes: ["admin.write"] } as never, "https://example.invalid", error, "write", actionId);
    return {
      text: (answer.content[0] as { text: string }).text,
      detail: (answer.structuredContent as Record<string, unknown>).detail,
    };
  }
  const coded = (code: Parameters<typeof createConnectorError>[0]["code"], detail: string) =>
    createConnectorError({ code, message: "intern", detail, request_id: "req", retryable: false });

  test("notice_outdated and permission_conflict pass with their sentence", async () => {
    for (const [detail, words] of [["notice_outdated", "Text für die Vereinsleitung"], ["permission_conflict", "Vorschau neu erzeugen"]] as const) {
      const out = await published(coded("CONFLICT", detail), SET);
      expect(out.detail).toBe(detail);
      expect(out.text).toContain(words);
    }
  });

  test("permission_not_found names the missing permission for the revocation", async () => {
    const out = await published(coded("NOT_FOUND", "permission_not_found"), REVOKE);
    expect(out.detail).toBe("permission_not_found");
    expect(out.text).toContain("keine aktive Erlaubnis");
    // Another 404 of the revocation keeps the catalog sentence.
    expect((await published(coded("NOT_FOUND", "club_not_found"), REVOKE)).detail).toBeUndefined();
  });
});

describe("release on DEV only until v3 goes to PROD (comvenio-sign-in v3 § 9 Nr. 1.5, 7 f.)", () => {
  test("all three actions are DEV-only: offered on development, absent on production", () => {
    for (const id of [GET, SET, REVOKE]) {
      expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(id)).toBe(true);
      expect(availableIn(id, "development")).toBe(true);
      expect(availableIn(id, "production")).toBe(false);
      expect(DEVELOPMENT_ONLY_TOOL_NAMES.has(actionToolName(id))).toBe(true);
    }
  });

  test("the published tool catalog lists them on development and not on production", () => {
    const names = [GET, SET, REVOKE].map(actionToolName);
    const prod = publishedRuntimeToolNames("production", "full_connector_v1");
    const dev = publishedRuntimeToolNames("development", "full_connector_v1");
    for (const name of names) {
      expect(prod).not.toContain(name);
      expect(dev).toContain(name);
    }
  });

  test("a call runs only while the connector points to the DEV upstreams", () => {
    expect(developmentUpstreamsHold({ api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth" })).toBe(true);
    expect(developmentUpstreamsHold({ api_base_url: "https://api.comvenio.app", auth_base_url: "https://api.comvenio.app/auth" })).toBe(false);
    expect(developmentUpstreamsHold(undefined)).toBe(false);
  });
});
