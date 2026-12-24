import { afterEach, describe, expect, test } from "bun:test";

import { takeRefusedCalls } from "./support/no-network.ts";

describe("no test leaves this machine", () => {
  const kept = globalThis.fetch;
  afterEach(() => { globalThis.fetch = kept; });

  test("a call to another host is refused before it goes out", async () => {
    await expect(fetch("https://api.example.test/clubs?token=x", { method: "POST" })).rejects.toThrow("A test must not leave this machine: POST https://api.example.test/clubs");
    await expect(fetch(new Request("https://api.example.test/clubs"))).rejects.toThrow("GET https://api.example.test/clubs");
    // The query stays out of the output: it may hold a key.
    expect(takeRefusedCalls()).toEqual(["POST https://api.example.test/clubs", "GET https://api.example.test/clubs"]);
  });

  test("code that kept fetch before the stand-in was set is refused too, and swallowing the refusal does not hide it", async () => {
    const client = { fetch: globalThis.fetch };
    globalThis.fetch = (async () => new Response("stand-in")) as unknown as typeof fetch;
    expect(await client.fetch("https://api.example.test/tournaments").catch(() => "unreachable")).toBe("unreachable");
    expect(takeRefusedCalls()).toEqual(["GET https://api.example.test/tournaments"]);
  });

  test("a server of the test itself still answers", async () => {
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("here") });
    try {
      expect(await (await fetch(`http://127.0.0.1:${server.port}/`)).text()).toBe("here");
    } finally {
      await server.stop(true);
    }
    expect(takeRefusedCalls()).toEqual([]);
  });

  test("a server of the test itself cannot send a call away", async () => {
    const seen: string[] = [];
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => {
      const { pathname } = new URL(request.url);
      seen.push(`${request.method} ${pathname} ${await request.text()}`);
      const to = { "/away": "https://api.example.test/clubs?token=x", "/round": "/away", "/303": "/here", "/307": "/here", "/loop": "/loop" }[pathname];
      return to ? new Response(null, { status: pathname === "/303" ? 303 : pathname === "/307" ? 307 : 302, headers: { location: to } }) : new Response("here");
    } });
    const at = (path: string) => `http://127.0.0.1:${server.port}${path}`;
    try {
      await expect(fetch(at("/away"))).rejects.toThrow("A test must not leave this machine: GET https://api.example.test/clubs");
      await expect(fetch(new Request(at("/round")))).rejects.toThrow("GET https://api.example.test/clubs");
      expect(takeRefusedCalls()).toEqual(["GET https://api.example.test/clubs", "GET https://api.example.test/clubs"]);
      // Within this machine a redirect works as ever: 303 asks with GET, 307 sends the same again.
      seen.length = 0;
      expect(await (await fetch(at("/303"), { method: "POST", body: "a" })).text()).toBe("here");
      expect(await (await fetch(at("/307"), { method: "POST", body: "b" })).text()).toBe("here");
      expect(await (await fetch(new Request(at("/307"), { method: "PUT", body: "c" }))).text()).toBe("here");
      expect(seen).toEqual(["POST /303 a", "GET /here ", "POST /307 b", "POST /here b", "PUT /307 c", "PUT /here c"]);
      await expect(fetch(at("/loop"))).rejects.toThrow("redirect");
      // Whoever does not follow reads the answer itself.
      expect((await fetch(at("/away"), { redirect: "manual" })).status).toBe(302);
      await expect(fetch(at("/away"), { redirect: "error" })).rejects.toThrow();
    } finally {
      await server.stop(true);
    }
    expect(takeRefusedCalls()).toEqual([]);
  });

  test("the test run fails when a test tries it", () => {
    for (const cwd of [`${import.meta.dir}/..`, `${import.meta.dir}/../apps/mcp-server`]) {
      const run = Bun.spawnSync([process.execPath, "test", `${import.meta.dir}/support/leaves-the-machine.ts`], { cwd, stdout: "pipe", stderr: "pipe" });
      const output = run.stderr.toString() + run.stdout.toString();
      expect(output).toContain("Refused: GET https://api.example.test/swallowed");
      expect(run.exitCode).not.toBe(0);
    }
  });
});
