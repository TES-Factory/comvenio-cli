import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { toolNotOffered } from "../src/commands/action.ts";
import { forgetTools, peekTool, rememberTools, toolCacheIdentity } from "../src/commands/tool-cache.ts";
import { CliConnectorClient } from "../src/mcp/client.ts";

// Load test 2026-12-06: listing the tools before every action call made the connector build its
// whole catalog per new sign-in. `action call` now never lists; hints come from list/show only.
describe("tool hints for action call", () => {
  const tools = [
    { name: "cv_turnier_07_games", annotations: { readOnlyHint: true } },
    { name: "cv_turnier_08_result", annotations: { readOnlyHint: false } },
  ];
  const file = () => join(mkdtempSync(join(tmpdir(), "cvn-tools-")), "tools.json");

  test("a remembered list answers within the time window, without the token on disk", async () => {
    const f = file();
    let now = 1_000_000;
    const opts = { endpoint: "https://mcp.example/cli", token: "tok-a", file: f, now: () => now };
    expect(await peekTool("cv_turnier_07_games", opts)).toBeNull();
    await rememberTools(tools, opts);
    now += 60_000;
    expect(await peekTool("cv_turnier_07_games", opts)).toEqual({ name: "cv_turnier_07_games", read_only: true });
    expect(await peekTool("cv_turnier_08_result", opts)).toEqual({ name: "cv_turnier_08_result", read_only: false });
    expect(readFileSync(f, "utf8")).not.toContain("tok-a");
  });

  test("another token, another endpoint, an expired window or an unknown name give no hint", async () => {
    const f = file();
    let now = 0;
    const base = { endpoint: "https://mcp.example/cli", token: "tok-a", file: f, now: () => now };
    await rememberTools(tools, base);
    expect(await peekTool("cv_turnier_07_games", { ...base, token: "tok-b" })).toBeNull();
    expect(await peekTool("cv_turnier_07_games", { ...base, endpoint: "https://other/cli" })).toBeNull();
    expect(await peekTool("cv_new_99_tool", base)).toBeNull();
    now = 11 * 60_000;
    expect(await peekTool("cv_turnier_07_games", base)).toBeNull();
  });

  test("forget drops the hints", async () => {
    const f = file();
    const opts = { endpoint: "e", token: "t", file: f, now: () => 5 };
    await rememberTools(tools, opts);
    await forgetTools(f);
    expect(await peekTool("cv_turnier_07_games", opts)).toBeNull();
  });
});

describe("a tool the connector does not offer", () => {
  const answering = (result: unknown) => new CliConnectorClient({
    endpoint: "https://mcp.comvenio.app/cli",
    access_token: "token",
    fetch: (async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { id: string };
      return Response.json({ jsonrpc: "2.0", id: body.id, result });
    }) as typeof fetch,
  });
  // The MCP SDK's answer for an unregistered tool (McpServer, InvalidParams wrapped as a tool error).
  const notFound = (name: string) => ({ isError: true, content: [{ type: "text", text: `MCP error -32602: Tool ${name} not found` }] });

  test("is recognized from the protocol answer, for exactly the called tool", async () => {
    const error = await answering(notFound("cv_turnier_12_play"))
      .callAction({ action_id: "cai.turnier.12.play", input: {} }).catch((e: unknown) => e);
    expect(toolNotOffered(error, "cv_turnier_12_play")).toBe(true);
    expect(toolNotOffered(error, "cv_turnier_08_result")).toBe(false);
  });

  test("a coded refusal of the action itself is not mistaken for it", async () => {
    const error = await answering({
      isError: true,
      structuredContent: { code: "PERMISSION_DENIED", message: "Tool cv_turnier_12_play not found" },
      content: [{ type: "text", text: "Tool cv_turnier_12_play not found" }],
    }).callAction({ action_id: "cai.turnier.12.play", input: {} }).catch((e: unknown) => e);
    expect(toolNotOffered(error, "cv_turnier_12_play")).toBe(false);
    expect(toolNotOffered(new Error("Tool cv_turnier_12_play not found"), "cv_turnier_12_play")).toBe(false);
  });
});

test("a machine grant keys the cache on its client id, a sign-in on its token", () => {
  const a = toolCacheIdentity({ connectorToken: "t1", machineGrant: true, oauth: { clientId: "cvg_client_1" } });
  const b = toolCacheIdentity({ connectorToken: "t2", machineGrant: true, oauth: { clientId: "cvg_client_1" } });
  expect(a).toBe(b);
  expect(toolCacheIdentity({ connectorToken: "t2", machineGrant: true, oauth: { clientId: "cvg_client_2" } })).not.toBe(a);
  expect(toolCacheIdentity({ connectorToken: "t1", oauth: { clientId: "comvenio-cli" } })).toBe("t1");
});
