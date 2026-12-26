// The tool sets of the connector with the real API client, one order per line on stdin, one answer per line on stdout.
// The two addresses are local; a request to any other place is refused. Every write is reported with its body and status.
//
//   bun cli.ts <url of the event-service> <url of the played services>
import { createInterface } from "node:readline";

import { createComvenioApiClient } from "../../../packages/comvenio-client/src/client.ts";
import { publicToolError } from "../../../apps/mcp-server/src/public-tool-error.ts";
import { createK8ToolSets } from "../../../apps/mcp-server/src/tools/event-plan/tool-sets.ts";

const [event, others] = process.argv.slice(2) as [string, string];
const BASE = "http://127.0.0.1:1";
let writes: Array<Record<string, unknown>> = [];
let reads: string[] = [];
let token = "";
/** The counter-check: what an older service would do to a new field, drop it in silence. */
const DROP = process.env.SIM_DROP_NEW_FIELDS === "1" ? ["reserved_seats", "club_name", "cloth_color"] : [];
const sent = (body: string): string => JSON.stringify(JSON.parse(body, (key, value) => DROP.includes(key) ? undefined : value));

const client = createComvenioApiClient({ gatewayBaseUrl: BASE, accessToken: () => token }, {
  fetch: async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin !== BASE) throw new Error(`refused: ${url.origin}`);
    const [, service, ...rest] = url.pathname.split("/");
    const target = service === "event" ? `${event}/${rest.join("/")}${url.search}` : `${others}/${service}/${rest.join("/")}${url.search}`;
    const answer = await fetch(target, typeof init?.body === "string" ? { ...init, body: sent(init.body) } : init);
    const method = init?.method ?? "GET";
    if (method === "GET") reads.push(`${service} /${rest.join("/")}`);
    else writes.push({ method, service, path: `/${rest.join("/")}`, body: init?.body ? JSON.parse(sent(String(init.body))) : null, status: answer.status });
    return answer;
  },
});
const sets = createK8ToolSets({ client, write_safety: { async execute(_request, mutation) { return mutation(); } } });
const VERSION = "S".repeat(43);

async function order(line: { action: string; input: Record<string, unknown>; token: string; subject: string; club: string; confirm: boolean }) {
  token = line.token;
  writes = []; reads = [];
  const context = {
    request_id: crypto.randomUUID(), surface: "mcp", provider: "anthropic", subject_id: line.subject, oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    club_id: line.club, department_id: null, scopes: ["event.read", "event.write"], capability_version: VERSION, locale: "de-DE", timezone: "Europe/Berlin",
  };
  const snapshot = {
    subject_id: line.subject, member_id: line.subject, club_id: line.club, department_ids: [], permissions: { manage_events: true, view_events: true },
    sources: [], capability_version: VERSION, generated_at: "2026-12-01T00:00:00.000Z", observed_at: "2026-12-01T00:00:00.000Z", expires_at: "2099-01-01T00:00:00.000Z",
  };
  const run = (extra: object = {}) => sets.event.execute({ action_id: line.action, input: { club_id: line.club, ...line.input, ...extra }, context, capability_snapshot: snapshot } as never);
  let preview: { safe_summary?: string; preview_id: string; confirmation_token: string } | null = null;
  let before = 0;
  try {
    let answer = await run();
    if (answer.status === "confirmation_required") {
      preview = (answer.result as { preview: NonNullable<typeof preview> }).preview;
      before = writes.length;
      if (line.confirm) answer = await run({ confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } });
    }
    return { asked: preview !== null, preview: preview?.safe_summary ?? null, before, result: line.confirm || preview === null ? answer.result : null, error: null, writes, reads };
  } catch (error) {
    const shown = publicToolError(context as never, "https://mcp.example.org", error, "write", line.action);
    const content = shown.structuredContent as { code?: string; detail?: string } | undefined;
    return {
      asked: preview !== null, preview: preview?.safe_summary ?? null, before, result: null, writes, reads,
      error: { detail: content?.detail ?? null, text: (shown.content[0] as { text: string }).text, raw: error instanceof Error ? error.message : String(error) },
    };
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() !== "") process.stdout.write(`${JSON.stringify(await order(JSON.parse(line)))}\n`);
}
