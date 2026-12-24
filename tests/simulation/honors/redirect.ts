// Loaded before the CLI and before the connector (bun --preload). Both keep the fixed addresses they are built with; only
// where those lead is changed here, to the played gateway and the local connector. Every other address is refused and
// written down, so no order of this simulation can reach DEV, PROD or anything else outside this machine.
import { appendFileSync } from "node:fs";

const { SIM_ROLE = "", SIM_GATEWAY, SIM_CONNECTOR, SIM_REFUSED } = process.env;
if (!SIM_GATEWAY || !SIM_CONNECTOR || !SIM_REFUSED) throw new Error("the simulation did not name its places");
const LEADS: Record<string, string> = {
  "https://apidev.comvenio.app": SIM_GATEWAY,
  "https://mcpdev.comvenio.app": SIM_CONNECTOR,
};
const direct = globalThis.fetch;

async function led(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const url = new URL(request ? request.url : String(input));
  const to = LEADS[url.origin];
  if (!to) {
    appendFileSync(SIM_REFUSED!, `${SIM_ROLE} ${url.origin}${url.pathname}\n`);
    throw new TypeError("The simulation refuses this address.");
  }
  const headers = new Headers(init?.headers ?? request?.headers);
  headers.set("X-Comvenio-Sim-From", SIM_ROLE);
  if (url.hostname.startsWith("mcp")) headers.set("Host", url.host);
  const target = `${to}${url.pathname}${url.search}`;
  return direct(request ? new Request(target, request) : target, { ...init, headers });
}
globalThis.fetch = Object.assign(led, direct) as typeof fetch;
