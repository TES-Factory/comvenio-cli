import { describe, expect, test } from "bun:test";

import { isConnectorError } from "@comvenio/connector-contracts";

import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";

// Contract cli-organigramm-messenger v1 (draft): org chart positions (club-service) and the club
// messenger (message-service) over OAuth.
const clubId = "11111111-1111-4111-8111-111111111111";
const otherClub = "22222222-2222-4222-8222-222222222222";
const positionId = "33333333-3333-4333-8333-333333333333";
const userId = "44444444-4444-4444-8444-444444444444";
const groupId = "55555555-5555-4555-8555-555555555555";
const departmentId = "66666666-6666-4666-8666-666666666666";
const channelId = "77777777-7777-4777-8777-777777777777";
const messageId = "88888888-8888-4888-8888-888888888888";
const otherUser = "99999999-9999-4999-8999-999999999999";

const position = {
  id: positionId, club_id: clubId, name: "Obmann", description: null, group_id: groupId, department_id: null, max_count: 1,
  order_index: 0, is_default: false, is_active: true, version: 1, created_at: "2026-12-08T10:00:00+00:00", updated_at: null,
  created_by: userId, updated_by: userId, deleted_at: null, deleted_by: null,
};
const channel = {
  id: channelId, club_id: clubId, department_id: null, context_type: "custom", context_id: null, name: "Vorstand",
  description: null, channel_type: "group", status: "active", visibility: "member", auto_created: false, last_message_at: null,
  message_count: 0, created_by: userId, created_at: "2026-12-08T10:00:00+00:00", updated_at: null, is_active: true,
};
const message = (sender: string) => ({
  id: messageId, channel_id: channelId, sender_user_id: sender, club_id: clubId, content: "Servus beinand", message_type: "text",
  reply_to_message_id: null, thread_root_id: null, thread_reply_count: 0, quoted_message: null, is_edited: false, is_pinned: false,
  metadata: { mentions: [otherUser] }, reactions: [{ emoji: "👍", count: 1, user_ids: [otherUser] }], blocked_sender: false,
  created_at: "2026-12-08T10:00:00+00:00", deleted_at: null,
});

const routes = [
  ["cai.club.32.position_list", [["GET", "club", "/positions/by_club/{club_id}"]], "read", "club.read"],
  ["cai.club.33.position_create", [["GET", "club", "/groups/{group_id}"], ["GET", "club", "/departments/by_dep_id/{department_id}"], ["POST", "club", "/positions/{club_id}"]], "reversible_write", "admin.write"],
  ["cai.club.34.position_update", [["GET", "club", "/positions/{position_id}"], ["GET", "club", "/groups/{group_id}"], ["GET", "club", "/departments/by_dep_id/{department_id}"], ["PUT", "club", "/positions/{position_id}"]], "reversible_write", "admin.write"],
  ["cai.club.35.position_delete", [["GET", "club", "/positions/{position_id}"], ["DELETE", "club", "/positions/{position_id}"]], "critical_write", "admin.write"],
  ["cai.club.36.channel_list", [["GET", "message", "/channels/by-club/{club_id}"]], "read", "club.read"],
  ["cai.club.37.channel_create", [["GET", "club", "/departments/by_dep_id/{department_id}"], ["POST", "message", "/channels/"]], "critical_write", "club.write"],
  ["cai.club.38.message_list", [["GET", "message", "/channels/{channel_id}"], ["GET", "message", "/channels/{channel_id}/messages"]], "read", "club.read"],
  ["cai.club.39.message_post", [["GET", "message", "/channels/{channel_id}"], ["GET", "message", "/channels/{channel_id}/members"], ["POST", "message", "/channels/{channel_id}/messages"]], "critical_write", "club.write"],
] as const;

type Call = { method: string; service: string; path: string; query?: Record<string, string>; body?: unknown };

async function run(id: keyof typeof K7_ACTION_SCHEMAS, raw: Record<string, unknown>, answer: (request: Call) => unknown) {
  const { K7_ACTION_HANDLERS } = await import("../src/tools/identity-club-member-team-role/handlers.ts");
  const handler = K7_ACTION_HANDLERS[id];
  if (!handler) throw new Error(`Missing handler ${id}`);
  type Args = Parameters<typeof handler>;
  const context = { club_id: clubId, subject_id: userId, request_id: "a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0" } as unknown as Args[1];
  const calls: Call[] = [];
  const client = { request: async (request: Call) => { calls.push(request); return answer(request); } } as unknown as Args[2];
  const raw_result = await handler(K7_ACTION_SCHEMAS[id].input.parse(raw) as Args[0], context, client);
  return { calls, raw: raw_result, result: K7_ACTION_SCHEMAS[id].output.parse(raw_result) };
}

async function refused(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return isConnectorError(error) ? error.code : String(error);
  }
  return "not refused";
}

const one = (c: Call) => [c.method, c.service, c.path, c.query, c.body];

describe("Org chart and messenger over OAuth (cli-organigramm-messenger v1)", () => {
  test("eight actions on the service routes with risk, scope and confirmation", () => {
    for (const [id, paths, risk, scope] of routes) {
      const definition = K7_ACTION_DEFINITIONS[id];
      expect(definition.domain).toBe("club");
      expect(definition.backend_routes.map((r) => [r.method, r.service, r.normalized_path_template])).toEqual(paths.map((p) => [...p]));
      expect(definition.risk_class).toBe(risk);
      expect(definition.required_scopes).toEqual([scope]);
      expect(definition.confirmation).toBe(risk === "critical_write" ? "required" : "none");
    }
    for (const id of ["cai.club.33.position_create", "cai.club.34.position_update", "cai.club.35.position_delete"] as const) {
      expect(K7_ACTION_DEFINITIONS[id].permission_policy.all_of).toEqual(["manage_club_areas"]);
    }
  });

  test("not limited to DEV", async () => {
    const { availableIn } = await import("../src/domain-runtime.ts");
    for (const [id] of routes) expect(availableIn(id, "production")).toBe(true);
  });

  test("inputs are strict", () => {
    const create = K7_ACTION_SCHEMAS["cai.club.33.position_create"].input;
    expect(() => create.parse({ club_id: clubId, position: { name: "Kassier", is_default: true } })).toThrow();
    expect(() => create.parse({ club_id: clubId, position: { name: "" } })).toThrow();
    const update = K7_ACTION_SCHEMAS["cai.club.34.position_update"].input;
    expect(() => update.parse({ club_id: clubId, position_id: positionId, changes: {} })).toThrow();
    const channelCreate = K7_ACTION_SCHEMAS["cai.club.37.channel_create"].input;
    expect(() => channelCreate.parse({ club_id: clubId, channel: { name: "Vorstand", context_type: "club_admin" } })).toThrow();
    expect(() => channelCreate.parse({ club_id: clubId, channel: { name: "Jugend", visibility: "department" } })).toThrow();
    expect(() => channelCreate.parse({ club_id: clubId, channel: { name: "Vorstand", channel_type: "direct" } })).toThrow();
    const post = K7_ACTION_SCHEMAS["cai.club.39.message_post"].input;
    expect(() => post.parse({ club_id: clubId, channel_id: channelId, content: "   " })).toThrow();
    expect(() => post.parse({ club_id: clubId, channel_id: channelId, content: "Hallo", message_type: "system" })).toThrow();
    // A reply could land in the thread of another channel (codex finding 1): not offered.
    expect(() => post.parse({ club_id: clubId, channel_id: channelId, content: "Hallo", reply_to_message_id: messageId })).toThrow();
  });

  test("positions: list, create with own group, update and delete after the club check", async () => {
    let out = await run("cai.club.32.position_list", { club_id: clubId }, () => [position]);
    expect(out.calls.map(one)).toEqual([["GET", "club", `/positions/by_club/${clubId}`, undefined, undefined]]);
    const listed = (out.result as Array<Record<string, unknown>>)[0]!;
    for (const field of ["created_by", "updated_by", "deleted_by", "is_active"]) expect(listed[field]).toBeUndefined();

    out = await run("cai.club.33.position_create", { club_id: clubId, position: { name: "Obmann", group_id: groupId, max_count: 1 } },
      (r) => (r.method === "GET" ? { id: groupId, club_id: clubId } : { ...position, description: "x".repeat(5_000) }));
    // The write flow stores the handler's result: no person ids in it (codex finding 10).
    expect(JSON.stringify(out.raw)).not.toContain(userId);
    expect(((out.result as Record<string, unknown>).description as string).length).toBe(4_000);
    expect((out.result as Record<string, unknown>).description as string).toEndWith("…");
    expect(out.calls.map(one)).toEqual([
      ["GET", "club", `/groups/${groupId}`, undefined, undefined],
      ["POST", "club", `/positions/${clubId}`, undefined, { name: "Obmann", group_id: groupId, max_count: 1 }],
    ]);

    out = await run("cai.club.34.position_update", { club_id: clubId, position_id: positionId, changes: { department_id: departmentId, group_id: null } },
      (r) => (r.path.startsWith("/departments") ? { id: departmentId, club_id: clubId } : position));
    expect(out.calls.map(one)).toEqual([
      ["GET", "club", `/positions/${positionId}`, undefined, undefined],
      ["GET", "club", `/departments/by_dep_id/${departmentId}`, undefined, undefined],
      ["PUT", "club", `/positions/${positionId}`, undefined, { department_id: departmentId, group_id: null }],
    ]);

    out = await run("cai.club.35.position_delete", { club_id: clubId, position_id: positionId }, (r) => (r.method === "GET" ? position : { message: "ok" }));
    expect(out.calls.map(one)).toEqual([
      ["GET", "club", `/positions/${positionId}`, undefined, undefined],
      ["DELETE", "club", `/positions/${positionId}`, undefined, undefined],
    ]);
    expect(out.result).toEqual({ deleted: true, id: positionId });
  });

  test("a position, group or department of another club is refused before any write", async () => {
    const foreign = { ...position, club_id: otherClub };
    let calls: Call[] = [];
    const record = (answer: unknown) => (r: Call) => { calls.push(r); return answer; };
    expect(await refused(run("cai.club.35.position_delete", { club_id: clubId, position_id: positionId }, record(foreign)))).toBe("TENANT_MISMATCH");
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
    calls = [];
    expect(await refused(run("cai.club.33.position_create", { club_id: clubId, position: { name: "Obmann", group_id: groupId } }, record({ id: groupId, club_id: otherClub })))).toBe("TENANT_MISMATCH");
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
    calls = [];
    expect(await refused(run("cai.club.34.position_update", { club_id: clubId, position_id: positionId, changes: { department_id: departmentId } },
      (r) => { calls.push(r); return r.path.startsWith("/departments") ? { id: departmentId, club_id: otherClub } : position; }))).toBe("TENANT_MISMATCH");
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET"]);
  });

  test("channels: the club's group channels without direct chats; a new channel is a custom one of the club", async () => {
    const direct = { ...channel, id: messageId, channel_type: "direct", name: "Max & Moritz" };
    const agent = { ...channel, id: groupId, context_type: "club_agent_dm", name: "Club Agent" };
    const foreign = { ...channel, id: otherUser, club_id: otherClub };
    let out = await run("cai.club.36.channel_list", { club_id: clubId }, () => [channel, direct, agent, foreign]);
    expect(out.calls.map(one)).toEqual([["GET", "message", `/channels/by-club/${clubId}`, undefined, undefined]]);
    const listed = out.result as Array<Record<string, unknown>>;
    expect(listed.map((c) => c.id)).toEqual([channelId]);
    expect(listed[0]!.created_by).toBeUndefined();

    out = await run("cai.club.37.channel_create", { club_id: clubId, channel: { name: "Vorstand", description: "Nur Vorstand" } }, () => channel);
    expect(out.calls.map(one)).toEqual([["POST", "message", "/channels/", undefined, {
      name: "Vorstand", description: "Nur Vorstand", channel_type: "group", visibility: "member", club_id: clubId, context_type: "custom",
    }]]);
    expect(JSON.stringify(out.raw)).not.toContain(userId);

    // A department of another club is refused before the channel is created (codex finding 6).
    const calls: Call[] = [];
    expect(await refused(run("cai.club.37.channel_create", { club_id: clubId, channel: { name: "Jugend", visibility: "department", department_id: departmentId } },
      (r) => { calls.push(r); return { id: departmentId, club_id: otherClub }; }))).toBe("TENANT_MISMATCH");
    expect(calls.map((c) => [c.method, c.path])).toEqual([["GET", `/departments/by_dep_id/${departmentId}`]]);
  });

  test("messages: read and post only in a channel of the club, without person ids", async () => {
    let out = await run("cai.club.38.message_list", { club_id: clubId, channel_id: channelId, limit: 20 },
      (r) => (r.path.endsWith("/messages") ? { messages: [message(userId), message(otherUser)], has_more: false, cursor: messageId } : channel));
    expect(out.calls.map(one)).toEqual([
      ["GET", "message", `/channels/${channelId}`, undefined, undefined],
      ["GET", "message", `/channels/${channelId}/messages`, { limit: "20", direction: "before" }, undefined],
    ]);
    const page = out.result as { messages: Array<Record<string, unknown>> };
    expect(page.messages.map((m) => m.own)).toEqual([true, false]);
    // Mentions in the mobile format "@<user id>" (codex finding 2).
    out = await run("cai.club.38.message_list", { club_id: clubId, channel_id: channelId },
      (r) => (r.path.endsWith("/messages") ? { messages: [{ ...message(otherUser), content: `Danke @${userId} und @${otherUser.toUpperCase()} !` }], has_more: false } : channel));
    expect((out.result as { messages: Array<{ content: string }> }).messages[0]!.content).toBe("Danke @Erwähnung und @Erwähnung !");
    const text = JSON.stringify(out.result);
    expect(text).not.toContain(otherUser);
    expect(text).not.toContain(userId);

    out = await run("cai.club.39.message_post", { club_id: clubId, channel_id: channelId, content: "Servus beinand" },
      (r) => (r.path.endsWith("/members") ? [{ user_id: userId, role: "member" }] : r.method === "GET" ? channel : message(userId)));
    expect(out.calls.map(one)).toEqual([
      ["GET", "message", `/channels/${channelId}`, undefined, undefined],
      ["GET", "message", `/channels/${channelId}/members`, undefined, undefined],
      ["POST", "message", `/channels/${channelId}/messages`, undefined, { content: "Servus beinand", message_type: "text" }],
    ]);
    expect((out.result as Record<string, unknown>).own).toBe(true);
    expect(JSON.stringify(out.raw)).not.toContain(userId);
    expect(JSON.stringify(out.raw)).not.toContain(otherUser);

    // A reader with the channel role readonly does not write (codex finding 7).
    const readonly: Call[] = [];
    expect(await refused(run("cai.club.39.message_post", { club_id: clubId, channel_id: channelId, content: "Hallo" },
      (r) => { readonly.push(r); return r.path.endsWith("/members") ? [{ user_id: userId, role: "readonly" }] : channel; }))).toBe("PERMISSION_DENIED");
    expect(readonly.map((c) => c.method)).toEqual(["GET", "GET"]);

    // A personal chat of the club is no club channel, neither to read nor to write (codex finding 9).
    for (const personal of [{ ...channel, channel_type: "direct", context_type: "direct" }, { ...channel, context_type: "club_agent_dm" }]) {
      const sent: Call[] = [];
      expect(await refused(run("cai.club.38.message_list", { club_id: clubId, channel_id: channelId },
        (r) => { sent.push(r); return personal; }))).toBe("TENANT_MISMATCH");
      expect(await refused(run("cai.club.39.message_post", { club_id: clubId, channel_id: channelId, content: "Hallo" },
        (r) => { sent.push(r); return personal; }))).toBe("TENANT_MISMATCH");
      expect(sent.map((c) => c.method)).toEqual(["GET", "GET"]);
    }

    const calls: Call[] = [];
    expect(await refused(run("cai.club.39.message_post", { club_id: clubId, channel_id: channelId, content: "Hallo" },
      (r) => { calls.push(r); return { ...channel, club_id: otherClub }; }))).toBe("TENANT_MISMATCH");
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  });

  test("the confirmation says what happens", async () => {
    const { k7SafeSummary } = await import("../src/domain-runtime.ts");
    expect(k7SafeSummary("cai.club.35.position_delete", { club_id: clubId, position_id: positionId }))
      .toBe(`Löscht die Position ${positionId} aus dem Organigramm des Vereins; sie erscheint dort nicht mehr.`);
    expect(k7SafeSummary("cai.club.37.channel_create", { club_id: clubId, channel: { name: "Vorstand" } }))
      .toBe("Legt im Messenger des Vereins den Kanal „Vorstand“ an.");
    expect(k7SafeSummary("cai.club.39.message_post", { club_id: clubId, channel_id: channelId, content: "x" }))
      .toBe(`Sendet eine Nachricht in den Kanal ${channelId}; wer den Kanal liest, sieht sie und wird je nach Einstellung benachrichtigt.`);
  });
});
