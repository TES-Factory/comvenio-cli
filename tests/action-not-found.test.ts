// Finding 2026-12-07 (DEV): `action call member.list` — an action id that names no action —
// ended as UNKNOWN_ERROR ("Ein unerwarteter Fehler …"). It is ACTION_NOT_FOUND with the pointer
// to `comvenio action list` and, where the connection offers similar actions, their ids.
import { describe, expect, test } from "bun:test";

import {
  actionNotFound,
  similarActionIds,
  similarActionsDetail,
  similarActionsLine,
} from "../src/commands/action-not-found.ts";
import { formatCliError, toPublicError } from "../src/errors.ts";
import { CliConnectorClient } from "../src/mcp/client.ts";

const OFFERED = [
  "cai.member.01.list",
  "cai.member.02.show",
  "cai.member.03.add",
  "cai.event.01.list",
  "cai.team.04.member_list",
];

function tool(actionId: string) {
  const name = actionId.replace(/^cai\./u, "cv_").replace(/[^a-z0-9]+/gu, "_");
  return { name, title: actionId, _meta: { "comvenio/actionId": actionId } };
}

function connector(answer: (method: string) => unknown) {
  const methods: string[] = [];
  const client = new CliConnectorClient({
    endpoint: "https://mcp.comvenio.app/cli",
    access_token: "token",
    fetch: (async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { id: string; method: string };
      methods.push(body.method);
      return Response.json({ jsonrpc: "2.0", id: body.id, ...(answer(body.method) as object) });
    }) as typeof fetch,
  });
  return { client, methods };
}

async function caught(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected an error");
}

describe("an action id that names no action", () => {
  test("a call is ACTION_NOT_FOUND with the action list as next command, not UNKNOWN_ERROR", async () => {
    const { client, methods } = connector(() => ({ result: {} }));
    const error = await caught(() => client.callAction({ action_id: "member.list", input: {} }));
    const rendered = toPublicError(error, { lang: "de" });
    expect(rendered.code).toBe("ACTION_NOT_FOUND");
    expect(rendered.next_command).toBe("comvenio action list");
    expect(rendered.request_id).toBeNull();
    expect(formatCliError(rendered).split("\n")[0]).toStartWith("Fehler ACTION_NOT_FOUND: ");
    // Nothing went to the connector.
    expect(methods).toEqual([]);
  });

  test("the error names similar actions of this connection, the closest first", async () => {
    const { client } = connector(() => ({ result: { tools: OFFERED.map(tool) } }));
    const rendered = toPublicError(await actionNotFound("member.list", client, "de"), { lang: "de" });
    expect(rendered.code).toBe("ACTION_NOT_FOUND");
    expect(rendered.detail).toStartWith("Ähnliche Actions: cai.member.01.list");
    expect(formatCliError(rendered)).toContain("cai.member.01.list");
    const english = toPublicError(await actionNotFound("member.list", client, "en"), { lang: "en" });
    expect(english.detail).toStartWith("Similar actions: cai.member.01.list");
  });

  test("a well-formed id the connection does not offer gets the same suggestions (ACTION_NOT_LISTED)", async () => {
    const { client } = connector(() => ({ result: { tools: OFFERED.map(tool) } }));
    expect(await similarActionsDetail("cai.member.list", client, "de"))
      .toStartWith("Ähnliche Actions: cai.member.01.list");
    // The id itself is never its own suggestion.
    expect(similarActionsLine("cai.member.01.list", OFFERED, "de")).not.toContain(": cai.member.01.list");
    expect(similarActionsLine("xyz", OFFERED, "de")).toBeUndefined();
  });

  test("without a readable tool list the error stays ACTION_NOT_FOUND, without suggestions", async () => {
    const { client } = connector(() => ({ error: { code: -32603, message: "down" } }));
    const rendered = toPublicError(await actionNotFound("member.list", client, "de"), { lang: "de" });
    expect(rendered.code).toBe("ACTION_NOT_FOUND");
    expect(rendered.detail).toBeUndefined();
  });
});

describe("similar action ids", () => {
  test.each([
    ["member.list", "cai.member.01.list"],
    ["cai.member.list", "cai.member.01.list"],
    ["cv_member_01_list", "cai.member.01.list"],
    ["membr.lst", "cai.member.01.list"],
    ["member.show", "cai.member.02.show"],
    ["Member.Add", "cai.member.03.add"],
  ])("%s suggests %s first", (wanted, first) => {
    expect(similarActionIds(wanted, OFFERED)[0]).toBe(first);
  });

  test("at most three, and nothing for an unrelated id", () => {
    expect(similarActionIds("member.list", OFFERED).length).toBeLessThanOrEqual(3);
    expect(similarActionIds("xyz", OFFERED)).toEqual([]);
    expect(similarActionIds("member.list", [])).toEqual([]);
  });
});
