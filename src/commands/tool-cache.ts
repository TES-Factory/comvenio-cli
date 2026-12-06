import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { stateHome } from "../auth.ts";
import { profileSuffix } from "../profile.ts";

/**
 * A hint for `action call`: is an action read-only (a read-only action gets no idempotency key)?
 *
 * `action call` never lists the tools: the connector checks the one called action itself (scope,
 * release, the member's rights) and answers "Tool … not found" for one it does not offer. Listing
 * before a call made the connector build its whole catalog, club-agent lookups and their rights
 * checks included, for every new sign-in; many parallel sign-ins slowed every call down
 * (tournament load test 2026-12-06: rights checks 1-3 s each).
 *
 * The hints are written by the commands that list anyway (`action list`, `action show`). Without a
 * hint a call sends an idempotency key, which the connector ignores for a read.
 *
 * Only names and the read-only flag are stored, bound to the connector endpoint and a hash of the
 * access token: a new sign-in, another profile or another connector never reuses them.
 */
export type ToolHint = { name: string; read_only: boolean };
type CacheFile = { endpoint: string; token: string; at: number; tools: ToolHint[] };

export const TOOL_CACHE_TTL_MS = 10 * 60_000;

export function toolCacheFile(): string {
  return join(stateHome(), `.comvenio-cli-tools${profileSuffix()}.json`);
}

/**
 * What the cache is keyed on. A machine grant fetches a fresh access token in every process,
 * so a key on the token never hit (scenario W 2026-12-05). The grant is the stable identity: key
 * on its client id.
 */
export function toolCacheIdentity(state: { connectorToken: string; machineGrant?: true; oauth?: { clientId?: string } }): string {
  return state.machineGrant ? `machine-grant:${state.oauth?.clientId ?? ""}` : state.connectorToken;
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 32);
}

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

/** The hint for one tool from a fresh cache; never asks the connector. */
export async function peekTool(name: string, options: Options): Promise<ToolHint | null> {
  const cache = await readCache(options.file ?? toolCacheFile());
  const now = (options.now ?? Date.now)();
  if (!cache || cache.endpoint !== options.endpoint || cache.token !== tokenHash(options.token)
    || now - cache.at >= (options.ttlMs ?? TOOL_CACHE_TTL_MS)) return null;
  return cache.tools.find((entry) => entry.name === name) ?? null;
}

/** Keep the hints of a tool list a command fetched anyway. */
export async function rememberTools(
  tools: ReadonlyArray<{ name: string; annotations?: unknown }>,
  options: Options,
): Promise<void> {
  const file = options.file ?? toolCacheFile();
  const entry: CacheFile = { endpoint: options.endpoint, token: tokenHash(options.token), at: (options.now ?? Date.now)(), tools: tools.map(hint) };
  try {
    await writeFile(file, JSON.stringify(entry), { mode: 0o600 });
  } catch {
    // Without a writable home every call just sends an idempotency key.
  }
}

/** Drop the hints, e.g. when the connector no longer offers a tool. */
export async function forgetTools(file: string = toolCacheFile()): Promise<void> {
  try {
    await writeFile(file, "{}", { mode: 0o600 });
  } catch {
    // nothing to forget
  }
}
