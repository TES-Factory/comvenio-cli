import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { findTool, forgetTools } from "../src/commands/tool-cache.ts";

// Turnier-Testserie 2026-12-05: tools/list before every action call took ~7 of ~12 s.
describe("tool hints for action call", () => {
  const tools = [
    { name: "cai_turnier_07_games", annotations: { readOnlyHint: true } },
    { name: "cai_turnier_08_result", annotations: { readOnlyHint: false } },
  ];
  const setup = () => {
    let lists = 0;
    const client = { async listTools() { lists++; return tools; } };
    const file = join(mkdtempSync(join(tmpdir(), "cvn-tools-")), "tools.json");
    return { client, file, lists: () => lists };
  };

  test("a second call within the time window does not list again", async () => {
    const { client, file, lists } = setup();
    let now = 1_000_000;
    const opts = { endpoint: "https://mcp.example/mcp", token: "tok-a", file, now: () => now };
    expect(await findTool(client, "cai_turnier_08_result", opts)).toEqual({ tool: { name: "cai_turnier_08_result", read_only: false }, cached: false });
    now += 60_000;
    expect(await findTool(client, "cai_turnier_07_games", opts)).toEqual({ tool: { name: "cai_turnier_07_games", read_only: true }, cached: true });
    expect(lists()).toBe(1);
    // the file holds names and flags only, never the token
    expect(readFileSync(file, "utf8")).not.toContain("tok-a");
  });

  test("another token, another endpoint, an expired window or an unknown name list again", async () => {
    const { client, file, lists } = setup();
    let now = 0;
    const base = { endpoint: "https://mcp.example/mcp", token: "tok-a", file, now: () => now };
    await findTool(client, "cai_turnier_07_games", base);
    await findTool(client, "cai_turnier_07_games", { ...base, token: "tok-b" });
    await findTool(client, "cai_turnier_07_games", { ...base, endpoint: "https://other/mcp" });
    now = 11 * 60_000;
    await findTool(client, "cai_turnier_07_games", { ...base, endpoint: "https://other/mcp" });
    expect((await findTool(client, "cai_new_99_tool", { ...base, endpoint: "https://other/mcp" })).tool).toBeNull();
    expect(lists()).toBe(5);
  });

  test("forget drops the hints", async () => {
    const { client, file, lists } = setup();
    const opts = { endpoint: "e", token: "t", file, now: () => 5 };
    await findTool(client, "cai_turnier_07_games", opts);
    await forgetTools(file);
    expect((await findTool(client, "cai_turnier_07_games", opts)).cached).toBe(false);
    expect(lists()).toBe(2);
  });
});

test("a machine grant keys the cache on its client id, a sign-in on its token", async () => {
  const { toolCacheIdentity } = await import("../src/commands/tool-cache.ts");
  const a = toolCacheIdentity({ connectorToken: "t1", machineGrant: true, oauth: { clientId: "cvg_client_1" } });
  const b = toolCacheIdentity({ connectorToken: "t2", machineGrant: true, oauth: { clientId: "cvg_client_1" } });
  expect(a).toBe(b);
  expect(toolCacheIdentity({ connectorToken: "t2", machineGrant: true, oauth: { clientId: "cvg_client_2" } })).not.toBe(a);
  expect(toolCacheIdentity({ connectorToken: "t1", oauth: { clientId: "comvenio-cli" } })).toBe("t1");
});
