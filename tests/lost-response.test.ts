import { describe, expect, test } from "bun:test";

import { toPublicError } from "../src/errors.ts";
import { CliConnectorClient } from "../src/mcp/client.ts";

// A request that left may have been carried out although its answer never arrived. A write then ends as
// OUTCOME_UNKNOWN ("read the state, do not repeat"), not as UNKNOWN_ERROR ("report this as a bug").
const closed = () => Object.assign(new Error("The socket connection was closed unexpectedly."), { code: "ECONNRESET" });
const refused = () => Object.assign(new Error("Unable to connect."), { code: "ConnectionRefused" });
const brokenBody = () => new Response(new ReadableStream({ pull(controller) { controller.error(closed()); } }));

function connector(answer: () => Response): { client: CliConnectorClient; sent: () => number } {
  let calls = 0;
  const client = new CliConnectorClient({
    endpoint: "https://mcp.example.test/cli",
    access_token: "opaque-connector-access-token",
    sleep: async () => {},
    fetch: (async () => { calls += 1; return answer(); }) as unknown as typeof fetch,
  });
  return { client, sent: () => calls };
}
const confirm = (client: CliConnectorClient) => client.confirm({ preview_id: "p", confirmation_token: "t", idempotency_key: "k" });
const write = (client: CliConnectorClient) => client.callAction({ action_id: "cai.news.02.create", input: {}, idempotency_key: "k" });
const read = (client: CliConnectorClient) => client.callAction({ action_id: "cai.news.01.list", input: {} });
const codeOf = async (run: Promise<unknown>) => run.then(() => "ok", (error) => toPublicError(error, { lang: "de" }).code);

describe("the answer of the connector is lost", () => {
  const lost: [string, () => Response][] = [
    ["connection closed after sending", () => { throw closed(); }],
    ["time-out after sending", () => { throw new DOMException("The operation timed out.", "TimeoutError"); }],
    ["connection closed inside the answer", brokenBody],
    ["error page of a proxy", () => new Response("<html>Bad gateway</html>", { status: 502 })],
    ["cut-off answer", () => new Response('{"jsonrpc":"2.0","id":', { status: 200 })],
  ];
  for (const [name, answer] of lost) {
    test(`${name}: a write has an unknown outcome and is sent once`, async () => {
      for (const send of [confirm, write]) {
        const { client, sent } = connector(answer);
        expect(await codeOf(send(client))).toBe("OUTCOME_UNKNOWN");
        expect(sent()).toBe(1);
      }
    });
    test(`${name}: a read does not claim that something was written`, async () => {
      expect(await codeOf(read(connector(answer).client))).not.toBe("OUTCOME_UNKNOWN");
    });
  }

  test("nothing ran: connection refused, or a page that turns the request away", async () => {
    const never: (() => Response)[] = [() => { throw refused(); }, () => new Response("<html>Too large</html>", { status: 413 })];
    for (const answer of never) for (const send of [confirm, write]) {
      expect(await codeOf(send(connector(answer).client))).not.toBe("OUTCOME_UNKNOWN");
    }
  });
});
