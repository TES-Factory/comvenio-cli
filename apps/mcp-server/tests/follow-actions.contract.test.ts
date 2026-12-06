import { describe, expect, test } from "bun:test";

import type { ComvenioApiRequest } from "@comvenio/comvenio-client";

import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import { K7_ACTION_HANDLERS } from "../src/tools/identity-club-member-team-role/handlers.ts";

// Follow requests (contract folgeanfragen v1) and the own inbox (contract notify-ohne-verein v1).
const clubId = "11111111-1111-4111-8111-111111111111";
const meId = "22222222-2222-4222-8222-222222222222";
const otherId = "33333333-3333-4333-8333-333333333333";
const followId = "44444444-4444-4444-8444-444444444444";
const noteId = "55555555-5555-4555-8555-555555555555";

type Handler = NonNullable<(typeof K7_ACTION_HANDLERS)["cai.follow.01.request"]>;
type Args = Parameters<Handler>;
type Id = keyof typeof K7_ACTION_DEFINITIONS;
const context = { request_id: "req-1", surface: "cli", club_id: clubId, subject_id: meId } as unknown as Args[1];

function fakeClient(answer: (request: ComvenioApiRequest) => unknown) {
  const requests: ComvenioApiRequest[] = [];
  const client = {
    request: async (request: ComvenioApiRequest) => { requests.push(request); return answer(request); },
  } as unknown as Args[2];
  return { client, requests };
}

const routes = (id: Id) =>
  K7_ACTION_DEFINITIONS[id].backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template}`);

async function run(id: Id, input: Record<string, unknown>, answer: unknown) {
  const { client, requests } = fakeClient(() => answer);
  const parsed = K7_ACTION_SCHEMAS[id].input.parse(input) as Args[0];
  const raw = await K7_ACTION_HANDLERS[id]!(parsed, context, client);
  return { requests, out: K7_ACTION_SCHEMAS[id].output.parse(raw) };
}

const follow = (status: "pending" | "accepted") => ({
  id: followId, follower_id: meId, following_id: otherId, status, created_at: "2026-12-06T12:00:00Z",
});

describe("cai.follow.* and cai.notification.* definitions", () => {
  const expected: Array<[Id, string, string]> = [
    ["cai.follow.01.request", "POST user /follows/{user_id}", "reversible_write"],
    ["cai.follow.02.unfollow", "DELETE user /follows/{user_id}", "critical_write"],
    ["cai.follow.03.status", "GET user /follows/{user_id}/status", "read"],
    ["cai.follow.04.requests", "GET user /follows/me/requests", "read"],
    ["cai.follow.05.requests_sent", "GET user /follows/me/requests/sent", "read"],
    ["cai.follow.06.accept", "POST user /follows/me/requests/{follower_id}/accept", "reversible_write"],
    ["cai.follow.07.reject", "POST user /follows/me/requests/{follower_id}/reject", "critical_write"],
    ["cai.follow.08.follower_remove", "DELETE user /follows/me/followers/{follower_id}", "critical_write"],
    ["cai.follow.09.followers", "GET user /follows/{user_id}/followers", "read"],
    ["cai.follow.10.following", "GET user /follows/{user_id}/following", "read"],
    ["cai.notification.01.inbox", "GET notify /notifications/inbox", "read"],
  ];

  test.each(expected)("%s calls %s as %s", (id, route, risk) => {
    const definition = K7_ACTION_DEFINITIONS[id];
    expect(routes(id)).toEqual([route]);
    expect(definition.risk_class).toBe(risk as typeof definition.risk_class);
    expect(definition.confirmation).toBe(risk === "critical_write" ? "required" : "none");
    expect(definition.required_scopes).toEqual([risk === "read" ? "club.read" : "club.write"]);
    // Personal actions: no club right, the service acts for the signed-in person.
    expect(definition.permission_policy.all_of).toEqual([]);
    expect(definition.permission_policy.owner_or_self_allowed).toBe(true);
    expect(definition.publication_state).toBe("implemented");
  });
});

describe("cai.follow.* inputs", () => {
  test("a person id is a UUID and nothing else is accepted", () => {
    const request = K7_ACTION_SCHEMAS["cai.follow.01.request"].input;
    expect(request.safeParse({ club_id: clubId, user_id: otherId }).success).toBe(true);
    expect(request.safeParse({ club_id: clubId, user_id: "me" }).success).toBe(false);
    expect(request.safeParse({ club_id: clubId, user_id: otherId, follower_id: meId }).success).toBe(false);
    expect(K7_ACTION_SCHEMAS["cai.follow.06.accept"].input.safeParse({ club_id: clubId, follower_id: otherId }).success).toBe(true);
    expect(K7_ACTION_SCHEMAS["cai.follow.06.accept"].input.safeParse({ club_id: clubId, user_id: otherId }).success).toBe(false);
  });

  test("lists page with limit 1-200 and offset >= 0", () => {
    const list = K7_ACTION_SCHEMAS["cai.follow.04.requests"].input;
    expect(list.safeParse({ club_id: clubId }).success).toBe(true);
    expect(list.safeParse({ club_id: clubId, limit: 200, offset: 0 }).success).toBe(true);
    expect(list.safeParse({ club_id: clubId, limit: 0 }).success).toBe(false);
    expect(list.safeParse({ club_id: clubId, limit: 201 }).success).toBe(false);
    expect(list.safeParse({ club_id: clubId, offset: -1 }).success).toBe(false);
    expect(K7_ACTION_SCHEMAS["cai.follow.09.followers"].input.safeParse({ club_id: clubId, limit: 10 }).success).toBe(false);
  });
});

describe("cai.follow.* handlers", () => {
  test("request asks to follow and returns the pending follow", async () => {
    const { requests, out } = await run("cai.follow.01.request", { club_id: clubId, user_id: otherId }, follow("pending"));
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: "POST", service: "user", path: `/follows/${otherId}` });
    expect(requests[0]!.body).toBeUndefined();
    expect(out).toEqual(follow("pending"));
  });

  test("unfollow deletes the own follow or open request", async () => {
    const { requests, out } = await run("cai.follow.02.unfollow", { club_id: clubId, user_id: otherId }, null);
    expect(requests[0]).toMatchObject({ method: "DELETE", service: "user", path: `/follows/${otherId}` });
    expect(out).toEqual({ unfollowed: true, user_id: otherId });
  });

  test("status names the person and the state of the own follow", async () => {
    const { requests, out } = await run("cai.follow.03.status", { club_id: clubId, user_id: otherId }, {
      is_following: false, follow_status: "pending", follower_count: 12, following_count: 4,
    });
    expect(requests[0]).toMatchObject({ method: "GET", service: "user", path: `/follows/${otherId}/status` });
    expect(out).toEqual({ user_id: otherId, is_following: false, follow_status: "pending", follower_count: 12, following_count: 4 });
  });

  test("request lists send limit and offset only when given and keep only id and name of the other person", async () => {
    const row = { ...follow("pending"), follower_id: otherId, following_id: meId, user: {
      id: otherId, first_name: "Max", last_name: "Muster", avatar_url: "https://cdn.test/a.png", email: "max@example.org",
    } };
    const incoming = await run("cai.follow.04.requests", { club_id: clubId, limit: 20, offset: 40 }, [row]);
    expect(incoming.requests[0]).toMatchObject({ method: "GET", service: "user", path: "/follows/me/requests", query: { limit: "20", offset: "40" } });
    expect(incoming.out).toEqual([{ ...follow("pending"), follower_id: otherId, following_id: meId, user: { id: otherId, first_name: "Max", last_name: "Muster" } }]);

    const sent = await run("cai.follow.05.requests_sent", { club_id: clubId }, [{ ...follow("pending"), user: null }]);
    expect(sent.requests[0]).toMatchObject({ method: "GET", service: "user", path: "/follows/me/requests/sent", query: {} });
    expect(sent.out).toEqual([{ ...follow("pending"), user: null }]);
  });

  test("accept, reject and remove act on the requester id", async () => {
    const accepted = await run("cai.follow.06.accept", { club_id: clubId, follower_id: otherId }, { ...follow("accepted"), follower_id: otherId, following_id: meId });
    expect(accepted.requests[0]).toMatchObject({ method: "POST", service: "user", path: `/follows/me/requests/${otherId}/accept` });
    expect(accepted.out).toMatchObject({ status: "accepted", follower_id: otherId });

    const rejected = await run("cai.follow.07.reject", { club_id: clubId, follower_id: otherId }, null);
    expect(rejected.requests[0]).toMatchObject({ method: "POST", service: "user", path: `/follows/me/requests/${otherId}/reject` });
    expect(rejected.out).toEqual({ rejected: true, follower_id: otherId });

    const removed = await run("cai.follow.08.follower_remove", { club_id: clubId, follower_id: otherId }, null);
    expect(removed.requests[0]).toMatchObject({ method: "DELETE", service: "user", path: `/follows/me/followers/${otherId}` });
    expect(removed.out).toEqual({ removed: true, follower_id: otherId });
  });

  test("follower and following lists of a person", async () => {
    const followers = await run("cai.follow.09.followers", { club_id: clubId, user_id: otherId, limit: 5 }, [follow("accepted")]);
    expect(followers.requests[0]).toMatchObject({ method: "GET", service: "user", path: `/follows/${otherId}/followers`, query: { limit: "5" } });
    expect(followers.out).toEqual([follow("accepted")]);

    const following = await run("cai.follow.10.following", { club_id: clubId, user_id: otherId, offset: 50 }, []);
    expect(following.requests[0]).toMatchObject({ method: "GET", service: "user", path: `/follows/${otherId}/following`, query: { offset: "50" } });
    expect(following.out).toEqual([]);
  });

  test("an unknown follow state is no released answer", () => {
    const output = K7_ACTION_SCHEMAS["cai.follow.01.request"].output;
    expect(output.safeParse({ ...follow("pending"), status: "rejected" }).success).toBe(false);
  });
});

describe("cai.notification.01.inbox", () => {
  const entry = {
    id: noteId, user_id: meId, kind: "user_follow_request", title: "Neue Folgeanfrage", body: "Max Muster möchte dir folgen.",
    data: { follower_id: otherId, follower_name: "Max Muster" }, club_id: null, department_id: null, context_id: followId,
    is_unread: true, created_at: "2026-12-06T12:00:00Z", read_at: null,
  };

  test("reads the own inbox, entries without a club included", async () => {
    const { requests, out } = await run("cai.notification.01.inbox", { club_id: clubId }, [entry]);
    expect(requests[0]).toMatchObject({ method: "GET", service: "notify", path: "/notifications/inbox", query: {} });
    expect(out).toEqual([{
      id: noteId, kind: "user_follow_request", title: "Neue Folgeanfrage", body: "Max Muster möchte dir folgen.",
      data: { follower_id: otherId, follower_name: "Max Muster" }, club_id: null, context_id: followId,
      is_unread: true, created_at: "2026-12-06T12:00:00Z", read_at: null,
    }]);
  });

  test("data keeps the fields of the follow topics and drops everything else", () => {
    const output = K7_ACTION_SCHEMAS["cai.notification.01.inbox"].output;
    const parsed = output.parse([{ ...entry, kind: "user_follow_accepted", data: {
      followed_user_id: otherId, followed_name: "Max Muster", deeplink: "/profile/x", secret: "nope", nested: { a: 1 },
    } }]) as Array<{ data: unknown }>;
    expect(parsed[0]!.data).toEqual({ followed_user_id: otherId, followed_name: "Max Muster", deeplink: "/profile/x" });
    expect(output.safeParse([{ ...entry, data: null }]).success).toBe(true);
  });

  test("unread_only and limit reach the service as unread=1 and limit", async () => {
    const { requests } = await run("cai.notification.01.inbox", { club_id: clubId, unread_only: true, limit: 20 }, []);
    expect(requests[0]!.query).toEqual({ unread: "1", limit: "20" });
    const all = await run("cai.notification.01.inbox", { club_id: clubId, unread_only: false }, []);
    expect(all.requests[0]!.query).toEqual({});
  });

  test("the input is strict and the limit bounded", () => {
    const input = K7_ACTION_SCHEMAS["cai.notification.01.inbox"].input;
    expect(input.safeParse({ club_id: clubId, limit: 201 }).success).toBe(false);
    expect(input.safeParse({ club_id: clubId, user_id: otherId }).success).toBe(false);
  });
});
