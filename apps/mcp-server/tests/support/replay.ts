import type { JsonValue } from "@comvenio/connector-contracts";

/** One answered call, in the order in which the services gave the answers. */
export interface Exchange { service: string; method: string; path: string; query: Record<string, string>; as: string; request: JsonValue; status: number; body: JsonValue }

const canonical = (value: JsonValue): JsonValue => value !== null && typeof value === "object" && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key]!)])) : Array.isArray(value) ? value.map(canonical) : value;
const key = ({ service, method, path, query, as, request }: Omit<Exchange, "status" | "body">) =>
  JSON.stringify(canonical({ service, method, path, query, as, request }));
const reads = (entry: Exchange) => entry.method === "GET" || (entry.request as { dry_run?: boolean } | null)?.dry_run === true;

/**
 * A service that knows exactly the recorded calls: reads in any order up to the next write, every write once, in its
 * place and with the very body the real service accepted. `rest` holds what nobody asked for yet.
 */
export function replay(recording: readonly Exchange[]) {
  const rest = [...recording];
  const answer = (async (url: string | URL, init: RequestInit) => {
    const { pathname, searchParams } = new URL(String(url));
    const [, service, ...path] = pathname.split("/");
    const asked = key({ service: service!, method: String(init.method), path: `/${path.join("/")}`, query: Object.fromEntries(searchParams),
      as: new Headers(init.headers).get("authorization")!, request: init.body ? JSON.parse(String(init.body)) as JsonValue : null });
    const write = rest.findIndex((entry) => !reads(entry));
    const found = rest.findIndex((entry, index) => (write < 0 || index <= write) && key(entry) === asked);
    if (found < 0 || found === write && write > 0) throw new Error(`not recorded here: ${asked}`);
    const [entry] = rest.splice(found, 1);
    return new Response(JSON.stringify(entry!.body), { status: entry!.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetch: answer, rest };
}
