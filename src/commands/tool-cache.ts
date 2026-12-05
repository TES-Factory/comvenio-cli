import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { stateHome } from "../auth.ts";
import { profileSuffix } from "../profile.ts";

/**
 * What `action call` needs from the tool list: is the action listed, and is it read-only
 * (a read-only action gets no idempotency key). Fetching the full list before every call
 * took about two thirds of a call's time (tools/list ~7 s, tools/call ~4 s on DEV,
 * Turnier-Testserie 2026-12-05), so the two facts are kept for a short time.
 *
 * Only names and the read-only flag are stored, bound to the connector endpoint and a hash
 * of the access token: a new sign-in, another profile or another connector never reuses
 * them. The connector still checks every call itself; a stale entry is dropped when a call
 * fails (`forget`).
 */
export type ToolHint = { name: string; read_only: boolean };
type CacheFile = { endpoint: string; token: string; at: number; tools: ToolHint[] };

export const TOOL_CACHE_TTL_MS = 10 * 60_000;

export function toolCacheFile(): string {
  return join(stateHome(), `.comvenio-cli-tools${profileSuffix()}.json`);
}

/**
 * What the cache is keyed on. A machine grant fetches a fresh access token in every process,
 * so a key on the token never hit and every call listed all tools again (about 1 MB, scenario W
 * 2026-12-05). The grant is the stable identity: key on its client id. The cache holds tool hints
 * only, and a failed call still forgets it and lists again.
 */
export function toolCacheIdentity(state: { connectorToken: string; machineGrant?: true; oauth?: { clientId?: string } }): string {
  return state.machineGrant ? `machine-grant:${state.oauth?.clientId ?? ""}` : state.connectorToken;
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 32);
}

type Lister = { listTools(): Promise<Array<{ name: string; annotations?: unknown }>> };
type Options = { endpoint: string; token: string; file?: string; now?: () => number; ttlMs?: number };

async function readCache(file: string): Promise<CacheFile | null> {
  try {
    const data = JSON.parse(await readFile(file, "utf8")) as CacheFile;
    return Array.isArray(data.tools) ? data : null;
  } catch {
    return null;
  }
}

function hint(tool: { name: string; annotations?: unknown }): ToolHint {
  const annotations = tool.annotations !== null && typeof tool.annotations === "object"
    ? tool.annotations as Record<string, unknown>
    : {};
  return { name: tool.name, read_only: annotations.readOnlyHint === true };
}

/** The hint for one tool: from the cache while fresh, else from a new tools/list. */
export async function findTool(client: Lister, name: string, options: Options): Promise<{ tool: ToolHint | null; cached: boolean }> {
  const file = options.file ?? toolCacheFile();
  const now = (options.now ?? Date.now)();
  const token = tokenHash(options.token);
  const cache = await readCache(file);
  if (cache && cache.endpoint === options.endpoint && cache.token === token && now - cache.at < (options.ttlMs ?? TOOL_CACHE_TTL_MS)) {
    const tool = cache.tools.find((entry) => entry.name === name);
    // A tool missing from a fresh cache may just have been published: ask again.
    if (tool) return { tool, cached: true };
  }
  const tools = (await client.listTools()).map(hint);
  try {
    await writeFile(file, JSON.stringify({ endpoint: options.endpoint, token, at: now, tools } satisfies CacheFile), { mode: 0o600 });
  } catch {
    // Without a writable home the CLI just lists every time.
  }
  return { tool: tools.find((entry) => entry.name === name) ?? null, cached: false };
}

/** Drop the cache after a failed call, so the next call lists again. */
export async function forgetTools(file: string = toolCacheFile()): Promise<void> {
  try {
    await writeFile(file, "{}", { mode: 0o600 });
  } catch {
    // nothing to forget
  }
}
