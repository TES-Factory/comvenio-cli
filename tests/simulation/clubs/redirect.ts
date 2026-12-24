// Loaded before the CLI and before the connector (bun --preload). Both keep the fixed addresses they are built with; only
// where those lead is changed here, to the played gateway and the local connector. Every other address is refused and
// written down, so no order of this simulation can reach DEV, PROD or anything else outside this machine.
import { appendFileSync } from "node:fs";

const { SIM_ROLE = "", SIM_GATEWAY, SIM_CONNECTOR, SIM_PRODUCTION, SIM_REFUSED, SIM_EDGE, SIM_LOSE, SIM_LOSE_HOW = "closed" } = process.env;
if (!SIM_GATEWAY || !SIM_CONNECTOR || !SIM_PRODUCTION || !SIM_REFUSED) throw new Error("the simulation did not name its places");
const LEADS: Record<string, string> = {
  "https://apidev.comvenio.app": SIM_GATEWAY,
  "https://api.comvenio.app": SIM_GATEWAY,
  "https://mcpdev.comvenio.app": SIM_CONNECTOR,
  "https://mcp.comvenio.app": SIM_PRODUCTION,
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
  if (url.hostname === "mcp.comvenio.app" && SIM_EDGE) headers.set("x-comvenio-edge-secret", SIM_EDGE); // what the edge adds
  const target = `${to}${url.pathname}${url.search}`;
  const loses = SIM_LOSE && url.hostname.startsWith("mcp") && typeof init?.body === "string" && init.body.includes(`"${SIM_LOSE}"`);
  // The order does not even leave: nobody listens, or something on the way turns it away.
  if (loses && SIM_LOSE_HOW === "refused") throw Object.assign(new Error("Unable to connect. Is the computer able to access the url?"), { code: "ConnectionRefused" });
  if (loses && SIM_LOSE_HOW === "413") return new Response("<html>Request Entity Too Large</html>", { status: 413 });
  const answer = await direct(request ? new Request(target, request) : target, { ...init, headers });
  if (!loses) return answer;
  // The connector has done its work, only the CLI does not hear of it.
  const text = await answer.text();
  if (SIM_LOSE_HOW === "cut") return new Response(text.slice(0, text.length / 2), { status: 200, headers: { "Content-Type": "application/json" } });
  if (SIM_LOSE_HOW === "502") return new Response("<html>Bad gateway</html>", { status: 502 });
  if (SIM_LOSE_HOW === "gateway") return Response.json({ error: "Gateway error" }, { status: 502 }); // Comvenio's own gateway
  if (SIM_LOSE_HOW === "timeout") throw new DOMException("The operation timed out.", "TimeoutError");
  throw Object.assign(new Error("The socket connection was closed unexpectedly."), { code: "ECONNRESET" });
}
globalThis.fetch = Object.assign(led, direct) as typeof fetch;
