import { describe, expect, test } from "bun:test";

import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";

// Contract club-friendships-cli v1 (Tom 2026-12-07: "Ja, allgemein"): club friendships over OAuth.
const clubId = "11111111-1111-4111-8111-111111111111";
const friendId = "22222222-2222-4222-8222-222222222222";
const friendshipId = "33333333-3333-4333-8333-333333333333";
const userId = "44444444-4444-4444-8444-444444444444";

const friendship = {
  id: friendshipId, club_id: clubId, friend_club_id: friendId, status: "PENDING", requested_by: userId,
  responded_by: null, responded_at: null, message: "Servus", created_at: "2026-12-07T10:00:00+00:00",
};

const routes = [
  ["cai.club.26.friendship_list", [["GET", "/friendships/club/{club_id}"]], "read"],
  ["cai.club.27.friendship_requests", [["GET", "/friendships/club/{club_id}/pending"], ["GET", "/friendships/club/{club_id}/sent"]], "read"],
  ["cai.club.28.friendship_check", [["GET", "/friendships/check"]], "read"],
  ["cai.club.29.friendship_request", [["POST", "/friendships/"]], "critical_write"],
  ["cai.club.30.friendship_respond", [["PATCH", "/friendships/{friendship_id}/respond"]], "critical_write"],
  ["cai.club.31.friendship_end", [["DELETE", "/friendships/{friendship_id}"]], "critical_write"],
] as const;

async function run(id: keyof typeof K7_ACTION_SCHEMAS, raw: Record<string, unknown>, answer: (request: Record<string, unknown>) => unknown) {
  const { K7_ACTION_HANDLERS } = await import("../src/tools/identity-club-member-team-role/handlers.ts");
  const handler = K7_ACTION_HANDLERS[id];
  if (!handler) throw new Error(`Missing handler ${id}`);
  type Args = Parameters<typeof handler>;
  const context = { club_id: clubId } as unknown as Args[1];
  const calls: Array<Record<string, unknown>> = [];
  const client = { request: async (request: Record<string, unknown>) => { calls.push(request); return answer(request); } } as unknown as Args[2];
  const result = await handler(K7_ACTION_SCHEMAS[id].input.parse(raw) as Args[0], context, client);
  return { calls, context, result };
}

describe("Club friendships over OAuth (club-friendships-cli v1)", () => {
  test("six actions on the club-service routes with risk, scope and confirmation of § 1", () => {
    for (const [id, paths, risk] of routes) {
      const definition = K7_ACTION_DEFINITIONS[id];
      expect(definition.domain).toBe("club");
      expect(definition.backend_routes.map((r) => [r.method, r.service, r.normalized_path_template]))
        .toEqual(paths.map(([method, path]) => [method, "club", path]));
      expect(definition.risk_class).toBe(risk);
      expect(definition.required_scopes).toEqual([risk === "read" ? "club.read" : "club.write"]);
      expect(definition.confirmation).toBe(risk === "critical_write" ? "required" : "none");
    }
  });

  test("not limited to DEV", async () => {
    const { availableIn } = await import("../src/domain-runtime.ts");
    for (const [id] of routes) expect(availableIn(id, "production")).toBe(true);
  });

  test("inputs are strict", () => {
    const request = K7_ACTION_SCHEMAS["cai.club.29.friendship_request"].input;
    expect(request.parse({ club_id: clubId, friend_club_id: friendId })).toEqual({ club_id: clubId, friend_club_id: friendId });
    expect(() => request.parse({ club_id: clubId, friend_club_id: friendId, status: "ACCEPTED" })).toThrow();
    expect(() => request.parse({ club_id: clubId, friend_club_id: friendId, message: "x".repeat(1001) })).toThrow();
    const respond = K7_ACTION_SCHEMAS["cai.club.30.friendship_respond"].input;
    expect(() => respond.parse({ club_id: clubId, friendship_id: friendshipId, status: "ACCEPTED" })).toThrow();
    expect(() => respond.parse({ club_id: clubId, friendship_id: friendshipId })).toThrow();
  });

  test("handlers send exactly path, query and body of § 1", async () => {
    const one = (r: Record<string, unknown>) => ({ method: r.method, service: r.service, path: r.path, query: r.query, body: r.body });
    let out = await run("cai.club.26.friendship_list", { club_id: clubId }, () => [friendship]);
    expect(out.calls.map(one)).toEqual([{ method: "GET", service: "club", path: `/friendships/club/${clubId}`, query: undefined, body: undefined }]);
    out = await run("cai.club.27.friendship_requests", { club_id: clubId }, (r) => (String(r.path).endsWith("/pending") ? [friendship] : []));
    expect(out.calls.map((c) => c.path)).toEqual([`/friendships/club/${clubId}/pending`, `/friendships/club/${clubId}/sent`]);
    expect((K7_ACTION_SCHEMAS["cai.club.27.friendship_requests"].output.parse(out.result) as { incoming: unknown[]; sent: unknown[] }).incoming).toHaveLength(1);
    out = await run("cai.club.28.friendship_check", { club_id: clubId, other_club_id: friendId },
      () => ({ are_friends: true, in_same_community: false, can_interact: true, friendship_id: friendshipId }));
    expect(out.calls.map(one)).toEqual([{ method: "GET", service: "club", path: "/friendships/check", query: { club_id_a: clubId, club_id_b: friendId }, body: undefined }]);
    out = await run("cai.club.29.friendship_request", { club_id: clubId, friend_club_id: friendId, message: "Servus" }, () => friendship);
    expect(out.calls.map(one)).toEqual([{ method: "POST", service: "club", path: "/friendships/", query: { club_id: clubId }, body: { friend_club_id: friendId, message: "Servus" } }]);
    for (const [accept, status] of [[true, "ACCEPTED"], [false, "DECLINED"]] as const) {
      out = await run("cai.club.30.friendship_respond", { club_id: clubId, friendship_id: friendshipId, accept }, () => ({ ...friendship, status }));
      expect(out.calls.map(one)).toEqual([{ method: "PATCH", service: "club", path: `/friendships/${friendshipId}/respond`, query: { club_id: clubId }, body: { status } }]);
    }
    out = await run("cai.club.31.friendship_end", { club_id: clubId, friendship_id: friendshipId }, () => ({ message: "removed" }));
    expect(out.calls.map(one)).toEqual([{ method: "DELETE", service: "club", path: `/friendships/${friendshipId}`, query: { club_id: clubId }, body: undefined }]);
    expect(out.result).toEqual({ deleted: true, id: friendshipId });
  });

  test("no person ids in any output; the request text only where requests are managed (codex finding 1)", () => {
    const { requested_by: _r, responded_by: _s, message: _m, ...clubsOnly } = friendship;
    const listed = K7_ACTION_SCHEMAS["cai.club.26.friendship_list"].output.parse([{ ...friendship, internal_note: "x" }]) as Array<Record<string, unknown>>;
    expect(listed[0]).toEqual(clubsOnly);
    const requested = K7_ACTION_SCHEMAS["cai.club.29.friendship_request"].output.parse(friendship) as Record<string, unknown>;
    expect(requested).toEqual({ ...clubsOnly, message: "Servus" });
    const requests = K7_ACTION_SCHEMAS["cai.club.27.friendship_requests"].output.parse({ incoming: [friendship], sent: [] }) as { incoming: Array<Record<string, unknown>> };
    expect(requests.incoming[0]!.requested_by).toBeUndefined();
  });

  test("the confirmation says what happens", async () => {
    const { k7SafeSummary } = await import("../src/domain-runtime.ts");
    expect(k7SafeSummary("cai.club.29.friendship_request", { club_id: clubId, friend_club_id: friendId }))
      .toBe(`Sendet eine Freundschaftsanfrage an den Verein ${friendId}.`);
    expect(k7SafeSummary("cai.club.30.friendship_respond", { club_id: clubId, friendship_id: friendshipId, accept: true }))
      .toBe(`Nimmt die Freundschaftsanfrage ${friendshipId} an.`);
    expect(k7SafeSummary("cai.club.30.friendship_respond", { club_id: clubId, friendship_id: friendshipId, accept: false }))
      .toBe(`Lehnt die Freundschaftsanfrage ${friendshipId} ab.`);
    expect(k7SafeSummary("cai.club.31.friendship_end", { club_id: clubId, friendship_id: friendshipId }))
      .toBe(`Beendet die Vereinsfreundschaft ${friendshipId}; danach können sich die Vereine nicht mehr gegenseitig zu Festen einladen, außer sie sind in derselben Gemeinschaft.`);
  });
});
