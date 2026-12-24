import { afterAll, afterEach } from "bun:test";

// Loaded before every test file (`preload` in bunfig.toml): a test never leaves this machine. Whoever keeps the real
// `fetch` instead of a stand-in, also code that was built before the stand-in was set, keeps this one. The call is
// refused before it goes out, and the test fails even if the code under test turns the refusal into a sentence of its own.

const HERE = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);
const real = globalThis.fetch;
let attempts: string[] = [];

/** The calls refused since the last look; whoever expects them takes them away here. */
export function takeRefusedCalls(): string[] {
  const taken = attempts;
  attempts = [];
  return taken;
}

async function onlyThisMachine(input: string | URL | Request, init?: RequestInit, hops = 0): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!/^https?:$/u.test(url.protocol)) return real(input, init);
  if (HERE.has(url.hostname)) {
    // A server of the test may send the call on, and the real fetch would follow it anywhere: every hop is looked at here.
    if ((init?.redirect ?? (input instanceof Request ? input.redirect : "follow")) !== "follow") return real(input, init);
    const again = input instanceof Request ? input.clone() : null;
    const answer = await real(input, { ...init, redirect: "manual" }), to = answer.headers.get("location");
    if (![301, 302, 303, 307, 308].includes(answer.status) || to === null) return answer;
    if (hops >= 20) throw new Error("Too many redirects");
    const next = new URL(to, url), method = init?.method ?? again?.method ?? "GET";
    // As fetch does it: after 303, and after a POST with 301 or 302, the next call is a GET without a body.
    const asks = answer.status === 303 || answer.status < 303 && method === "POST";
    const more = asks ? { ...init, method: "GET", body: undefined } : init;
    return onlyThisMachine(again ? new Request(next, asks ? { headers: again.headers } : again) : next, more, hops + 1);
  }
  const call = `${init?.method ?? (input instanceof Request ? input.method : "GET")} ${url.origin}${url.pathname}`;
  attempts.push(call);
  throw new Error(`A test must not leave this machine: ${call}`);
}
globalThis.fetch = Object.assign((input: string | URL | Request, init?: RequestInit) => onlyThisMachine(input, init), { preconnect: () => undefined }) as unknown as typeof fetch;

function nobodyLeft(): void {
  const calls = takeRefusedCalls();
  if (calls.length > 0) throw new Error(`A test must not leave this machine. Set the stand-in for fetch before the code that keeps it is built. Refused: ${calls.join(", ")}`);
}
afterEach(nobodyLeft);
afterAll(nobodyLeft);
