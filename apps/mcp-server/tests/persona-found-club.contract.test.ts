import { describe, expect, test } from "bun:test";

import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";

// Contract dev-personas-own-club v1 (Tom 2026-12-07): a test persona founds its own club on DEV.
const clubId = "11111111-1111-4111-8111-111111111111";
const foundedId = "22222222-2222-4222-8222-222222222222";
const userId = "33333333-3333-4333-8333-333333333333";
const grantId = "44444444-4444-4444-8444-444444444444";
const ID = "cai.persona.04.found_club" as const;
// Since dev-personas-kennwort v1 § 6.2 the CLI sends only the hash of its own grant secret.
const secretHash = "c".repeat(64);

const created = {
  user_id: userId, name: "Gast Testperson", email: "persona-gast-1@personas.comvenio.internal",
  grant_id: grantId, expires_at: "2027-01-06T10:00:00+00:00", club_id: foundedId, member_id: null,
  client_id: `cvg_client_${"a".repeat(24)}`,
  founded_club_id: foundedId,
  founded_club: { id: foundedId, name: "FEST-SIM Gastverein 1", slug: "test-fest-sim-gastverein-1-abc123" },
};

async function run(id: keyof typeof K7_ACTION_SCHEMAS, raw: Record<string, unknown>, answer: unknown) {
  const { K7_ACTION_HANDLERS } = await import("../src/tools/identity-club-member-team-role/handlers.ts");
  const handler = K7_ACTION_HANDLERS[id];
  if (!handler) throw new Error(`Missing handler ${id}`);
  type Args = Parameters<typeof handler>;
  const context = { club_id: clubId } as unknown as Args[1];
  const calls: Array<Record<string, unknown>> = [];
  const client = { request: async (request: Record<string, unknown>) => { calls.push(request); return answer; } } as unknown as Args[2];
  const result = await handler(K7_ACTION_SCHEMAS[id].input.parse(raw) as Args[0], context, client);
  return { calls, context, result };
}

describe("Test persona with its own club (dev-personas-own-club v1)", () => {
  test("its own action, confirmed, on the persona route; 01.create keeps its risk class", () => {
    const definition = K7_ACTION_DEFINITIONS[ID];
    expect(definition.domain).toBe("persona");
    expect(definition.backend_routes).toEqual([
      { route_id: null, method: "POST", service: "auth", normalized_path_template: "/dev/personas", purpose: "mutation" },
    ]);
    expect(definition.risk_class).toBe("critical_write");
    expect(definition.confirmation).toBe("required");
    expect(definition.required_scopes).toEqual(["club.write"]);
    expect(K7_ACTION_DEFINITIONS["cai.persona.01.create"].risk_class).toBe("reversible_write");
  });

  test("input is strict and the slug stays in the test namespace", () => {
    const schema = K7_ACTION_SCHEMAS[ID].input;
    const input = { club_id: clubId, first_name: "Gast", club_name: "FEST-SIM Gastverein 1", club_slug: "test-gast-1", client_secret_hash: secretHash };
    expect(schema.parse(input)).toEqual(input);
    expect(() => schema.parse({ ...input, club_slug: "gast-1" })).toThrow();
    expect(() => schema.parse({ ...input, club_name: "ab" })).toThrow();
    expect(() => schema.parse({ ...input, own_club: { name: "x" } })).toThrow();
  });

  test("the handler sends own_club with a long wait and keeps founded_club in the answer", async () => {
    const { calls, context, result } = await run(ID, { club_id: clubId, first_name: "Gast", club_name: "FEST-SIM Gastverein 1", client_secret_hash: secretHash }, created);
    expect(calls).toEqual([{
      method: "POST", service: "auth", path: "/dev/personas", context, timeout_ms: 120_000,
      body: { first_name: "Gast", own_club: { name: "FEST-SIM Gastverein 1" }, client_secret_hash: secretHash },
    }]);
    expect(K7_ACTION_SCHEMAS[ID].output.parse(result)).toEqual(created);
  });

  test("an answer without founded_club is no success", async () => {
    const { founded_club: _dropped, ...withoutClub } = created;
    await expect(run(ID, { club_id: clubId, first_name: "Gast", club_name: "FEST-SIM Gastverein 1", client_secret_hash: secretHash }, withoutClub)).rejects.toThrow();
  });

  test("list and delete pass founded_club_id on; without it nothing changes", async () => {
    const listed = await run("cai.persona.02.list", { club_id: clubId, founded_club_id: foundedId }, []);
    expect(listed.calls[0]).toMatchObject({ method: "GET", path: "/dev/personas", query: { founded_club_id: foundedId } });
    const plain = await run("cai.persona.02.list", { club_id: clubId }, []);
    expect(plain.calls[0]!.query).toBeUndefined();
    const removed = await run("cai.persona.03.delete", { club_id: clubId, user_id: userId, founded_club_id: foundedId }, null);
    expect(removed.calls[0]).toMatchObject({ method: "DELETE", path: `/dev/personas/${userId}`, query: { founded_club_id: foundedId } });
    expect(removed.result).toEqual({ deleted: true, id: userId });
    const rows = K7_ACTION_SCHEMAS["cai.persona.02.list"].output.parse([{ ...created, founded_club_id: foundedId }]) as Array<{ founded_club_id?: string }>;
    expect(rows[0]!.founded_club_id).toBe(foundedId);
  });

  test("the confirmation names the club and the founder role", async () => {
    const { k7SafeSummary } = await import("../src/domain-runtime.ts");
    expect(k7SafeSummary(ID, { club_id: clubId, first_name: "Gast", club_name: "FEST-SIM Gastverein 1" }))
      .toBe("Legt die Test-Persona „Gast Testperson“ und den Verein „FEST-SIM Gastverein 1“ an; die Persona ist dort Gründerin mit allen Vereinsrechten.");
    expect(k7SafeSummary("cai.persona.03.delete", { club_id: clubId })).toBeUndefined();
  });

  test("DEV only: absent from the production catalog", async () => {
    const { availableIn } = await import("../src/domain-runtime.ts");
    expect(availableIn(ID, "production")).toBe(false);
    expect(availableIn(ID, "development")).toBe(true);
  });
});
