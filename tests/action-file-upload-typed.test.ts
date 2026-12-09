// event-seite-geruest v4 § 5 (stage 3): `comvenio action call cai.data.06.upload --file … --input
// '{"typ":"thema"|"kartenvorlage"|"untertitel", …}'`. The CLI checks carrier, limit and content
// locally, before any network call, with the same rules as the connector.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mimeForFilename, runFileUpload } from "../src/commands/action-file-upload.ts";
import type { ConnectorTool } from "../src/mcp/client.ts";

const directory = mkdtempSync(join(tmpdir(), "comvenio-typed-upload-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));
const localFile = (name: string, content: string) => {
  const path = join(directory, name);
  writeFileSync(path, content);
  return path;
};
const INPUT = { context_type: "club", visibility: "public" };

/** Counts every network step; a local refusal leaves all at zero. */
function untouched() {
  let network = 0;
  const client = {
    async listTools(): Promise<ConnectorTool[]> { network += 1; return []; },
    async callTool(): Promise<Record<string, unknown>> { network += 1; throw new Error("no network expected"); },
    async callAction(): Promise<Record<string, unknown>> { network += 1; throw new Error("no network expected"); },
  };
  const fetchImpl = (async () => { network += 1; return new Response(null, { status: 500 }); }) as typeof fetch;
  return { client, fetchImpl, network: () => network };
}

describe("cai.data.06.upload with typ: local checks", () => {
  const cases: Array<[string, string, Record<string, unknown>, RegExp]> = [
    ["thema.txt", "{}", { typ: "thema" }, /\.json-Datei/u],
    ["karte.json", "[1, 2]", { typ: "kartenvorlage" }, /JSON-Objekt/u],
    ["karte.json", JSON.stringify({ html: "x".repeat(70 * 1024) }), { typ: "kartenvorlage" }, /64 KiB/u],
    ["festzug.vtt", "Kein Untertitel\n", { typ: "untertitel" }, /WebVTT/u],
    ["festzug.json", "{}", { typ: "untertitel" }, /\.vtt-Datei/u],
    ["thema.json", "{}", { typ: "bild" }, /typ ist eines von/u],
  ];
  for (const [name, content, extra, message] of cases) {
    test(`${name} as ${String(extra.typ)} fails before any network call`, async () => {
      const { client, fetchImpl, network } = untouched();
      await expect(runFileUpload({ path: localFile(name, content), input: { ...INPUT, ...extra } }, {
        client: client as never, granted_scopes: ["files.import", "files.write"], fetch: fetchImpl,
      })).rejects.toThrow(message);
      expect(network()).toBe(0);
    });
  }
  test("a .vtt file is uploaded as text", () => {
    expect(mimeForFilename("festzug.vtt")).toBe("text/plain");
  });
});
