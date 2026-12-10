// Gegenlesen R2 Nr. 3 (dev-personas-kennwort v1): on DEV the connector's token check and actor
// token exchange follow no redirect, so a 307/308 carries neither the bearer token nor the
// internal key to a second address. Real HTTP on loopback; the HTTPS base of the port is mapped
// to it by the injected fetch, which keeps every request option (redirect included).
import { afterAll, beforeAll, expect, test } from "bun:test";

import { HttpActorTokenPort, HttpIntrospectionPort } from "../src/http/index.ts";

const TOKEN = "bearer-token-synthetic-0123456789";
const KEY = "internal-key-synthetic-0123456789";
const second: string[] = [];
let receiver: ReturnType<typeof Bun.serve>;
let redirector: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  receiver = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      second.push(`${request.headers.get("x-internal-api-key") ?? ""} ${await request.text()}`);
      return Response.json({ active: true, client_kind: "machine" });
    },
  });
  redirector = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => new Response(null, { status: 307, headers: { location: `http://127.0.0.1:${receiver.port}${new URL(request.url).pathname}` } }),
  });
});

afterAll(() => {
  receiver?.stop(true);
  redirector?.stop(true);
});

const toLoopback = ((input: string | URL | Request, init?: RequestInit) =>
  fetch(String(input).replace("https://apidev.comvenio.app", `http://127.0.0.1:${redirector.port}`), init)) as typeof fetch;

for (const [name, run] of [
  ["introspection", (reject: boolean) => new HttpIntrospectionPort({ auth_base_url: "https://apidev.comvenio.app/auth", internal_api_key: KEY, fetch: toLoopback, reject_redirects: reject })
    .introspect({ raw_token: TOKEN, request_id: crypto.randomUUID(), audience: "https://mcpdev.comvenio.app/cli", force_fresh: true })],
  ["actor token", (reject: boolean) => new HttpActorTokenPort({ auth_base_url: "https://apidev.comvenio.app/auth", internal_api_key: KEY, fetch: toLoopback, reject_redirects: reject })
    .exchange({ raw_token: TOKEN, request_id: crypto.randomUUID(), audience: "https://mcpdev.comvenio.app/cli" } as never)],
] as const) {
  test(`${name}: a 307 carries neither token nor internal key on; the control run without the refusal does`, async () => {
    second.length = 0;
    await expect(run(true)).rejects.toThrow();
    expect(second).toEqual([]);
    await run(false).catch(() => undefined);
    expect(second.some((entry) => entry.includes(KEY) && entry.includes(TOKEN))).toBe(true);
  });
}
