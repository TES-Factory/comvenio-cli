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

async function onlyThisMachine(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!/^https?:$/u.test(url.protocol) || HERE.has(url.hostname)) return real(input, init);
  const call = `${init?.method ?? (input instanceof Request ? input.method : "GET")} ${url.origin}${url.pathname}`;
  attempts.push(call);
  throw new Error(`A test must not leave this machine: ${call}`);
}
globalThis.fetch = Object.assign(onlyThisMachine, { preconnect: () => undefined }) as unknown as typeof fetch;

function nobodyLeft(): void {
  const calls = takeRefusedCalls();
  if (calls.length > 0) throw new Error(`A test must not leave this machine. Set the stand-in for fetch before the code that keeps it is built. Refused: ${calls.join(", ")}`);
}
afterEach(nobodyLeft);
afterAll(nobodyLeft);
