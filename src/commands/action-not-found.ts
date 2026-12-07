// An action id that names no action (finding 2026-12-07: `action call member.list` ended as
// UNKNOWN_ERROR). The error is ACTION_NOT_FOUND; where this connection offers similar actions,
// their ids follow in the detail line, the closest first.
import type { PublicErrorLang } from "@comvenio/connector-contracts";

import { PublicCliError } from "../errors.ts";
import { type CliConnectorClient, connectorToolActionId } from "../mcp/client.ts";

const MAX_SUGGESTIONS = 3;

/** Words of an id; the prefixes "cai"/"cv" and the running numbers carry no meaning. */
function words(id: string): string[] {
  return id.toLowerCase().split(/[^a-z0-9]+/u)
    .filter((word) => word.length > 0 && word !== "cai" && word !== "cv" && !/^\d+$/u.test(word));
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length]!;
}

/** How well one word of the input matches one word of an action id (0 = not at all). */
function wordMatch(wanted: string, offered: string): number {
  if (wanted === offered) return 1;
  const shorter = wanted.length <= offered.length ? wanted : offered;
  const longer = shorter === wanted ? offered : wanted;
  if (shorter.length >= 3 && longer.startsWith(shorter)) return 0.75;
  if (shorter.length >= 3 && editDistance(wanted, offered) <= (longer.length >= 6 ? 2 : 1)) return 0.5;
  return 0;
}

/**
 * Offered action ids that share words with the input, the closest first: most matching words,
 * then fewest words beyond them, then alphabetically. At most three; none for an unrelated input.
 */
export function similarActionIds(wanted: string, offered: readonly string[]): string[] {
  const wantedWords = words(wanted);
  if (wantedWords.length === 0) return [];
  return offered
    .map((id) => {
      const idWords = words(id);
      const score = wantedWords.reduce(
        (sum, word) => sum + Math.max(0, ...idWords.map((candidate) => wordMatch(word, candidate))),
        0,
      );
      return { id, score, extra: Math.max(0, idWords.length - wantedWords.length) };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.extra - b.extra || a.id.localeCompare(b.id))
    .slice(0, MAX_SUGGESTIONS)
    .map((entry) => entry.id);
}

/** The action ids this connection offers; none when the list cannot be read. */
async function offeredActionIds(client: CliConnectorClient): Promise<string[]> {
  try {
    return (await client.listTools())
      .map(connectorToolActionId)
      .filter((id): id is string => id !== null);
  } catch {
    return [];
  }
}

/** "Ähnliche Actions: …" for the detail line, or undefined when none of `offered` is similar. */
export function similarActionsLine(
  actionId: string,
  offered: readonly string[],
  lang: PublicErrorLang,
): string | undefined {
  const similar = similarActionIds(actionId, offered.filter((id) => id !== actionId));
  return similar.length === 0
    ? undefined
    : `${lang === "en" ? "Similar actions" : "Ähnliche Actions"}: ${similar.join(", ")}`;
}

/** The same line from the tool list of this connection (one more tools/list, on errors only). */
export async function similarActionsDetail(
  actionId: string,
  client: CliConnectorClient,
  lang: PublicErrorLang,
): Promise<string | undefined> {
  return similarActionsLine(actionId, await offeredActionIds(client), lang);
}

/** ACTION_NOT_FOUND for `actionId`, with the similar actions of this connection. */
export async function actionNotFound(
  actionId: string,
  client: CliConnectorClient,
  lang: PublicErrorLang,
): Promise<PublicCliError> {
  const detail = await similarActionsDetail(actionId, client, lang);
  return new PublicCliError(
    "ACTION_NOT_FOUND",
    "Eine Action mit dieser Kennung gibt es nicht.",
    detail ? { detail } : {},
  );
}
