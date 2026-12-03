import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cac } from "cac";

import { registerActionCommands } from "../src/commands/action.ts";
import { runHub } from "../src/commands/finance-connector.ts";
import type { CliConnectorClient } from "../src/mcp/client.ts";
import { readInputObject } from "../src/util/input.ts";

// --input in three forms: JSON text, @<file> and @- (stdin). Large inputs such as a whole
// homepage for cai.homepage.02.apply exceed the command-line limit of Windows (~32 KB).

const ordner = mkdtempSync(join(tmpdir(), "comvenio-input-"));
afterAll(() => rmSync(ordner, { recursive: true, force: true }));

/** An input of more than 32 KB, as the homepage apply of a club with six tabs. */
function grosseEingabe(): Record<string, unknown> {
  return { tabs: Array.from({ length: 6 }, (_, i) => ({ slug: `reiter-${i}`, html: "x".repeat(8_000) })), clear_existing: true };
}

describe("--input aus Datei und Standardeingabe", () => {
  test("[AK-1] @datei liest eine UTF-8-JSON-Datei über 32 KB, auch mit BOM", () => {
    const eingabe = grosseEingabe();
    const pfad = join(ordner, "homepage.json");
    writeFileSync(pfad, `﻿${JSON.stringify(eingabe)}`, "utf8");
    expect(JSON.stringify(eingabe).length).toBeGreaterThan(32_768);
    expect(readInputObject(`@${pfad}`)).toEqual(eingabe);
  });

  test("[AK-2] @- liest die Standardeingabe, --input=- ebenso", () => {
    expect(readInputObject("@-", { readStdin: () => '{"operation":"private"}\n' })).toEqual({ operation: "private" });
    expect(readInputObject("-", { readStdin: () => '{"operation":"public"}' })).toEqual({ operation: "public" });
  });

  test("[AK-2] der Parser reicht @- und --input=- als Wert durch", () => {
    for (const [argv, wert] of [[["--input", "@-"], "@-"], [["--input=-"], "-"]] as const) {
      const cli = cac("comvenio");
      let gelesen: unknown;
      cli.command("probe").option("--input <json>", "").action((o: { input?: unknown }) => { gelesen = o.input; });
      cli.parse(["node", "comvenio", "probe", ...argv]);
      expect(gelesen).toBe(wert);
    }
  });

  test("[AK-2] eine leere Standardeingabe wird abgelehnt", () => {
    expect(() => readInputObject("-", { readStdin: () => "  \n" })).toThrow("Standardeingabe ist leer");
  });

  test("[AK-3] JSON-Text verhält sich unverändert, ohne --input gibt es keine Eingabe", () => {
    expect(readInputObject('{"operation":"public"}')).toEqual({ operation: "public" });
    expect(readInputObject(undefined)).toBeUndefined();
    expect(readInputObject("")).toBeUndefined();
  });

  test("[AK-3] fehlende Datei, leerer Pfad, ungültiges JSON und Nicht-Objekt nennen je ihre Quelle", () => {
    expect(() => readInputObject(`@${join(ordner, "fehlt.json")}`)).toThrow("Datei nicht gefunden");
    expect(() => readInputObject("@")).toThrow("braucht einen Dateipfad");
    const kaputt = join(ordner, "kaputt.json");
    writeFileSync(kaputt, "{ kein json", "utf8");
    expect(() => readInputObject(`@${kaputt}`)).toThrow(`Die Eingabe aus der Datei ${kaputt} ist kein gültiges JSON.`);
    expect(() => readInputObject("{ kein json")).toThrow("Die Eingabe aus --input ist kein gültiges JSON.");
    expect(() => readInputObject("-", { readStdin: () => "[1,2]" })).toThrow("Die Eingabe aus der Standardeingabe muss ein JSON-Objekt sein.");
    expect(() => readInputObject("42")).toThrow("muss ein JSON-Objekt sein");
  });

  test("[AK-3] eine Zahl, die der Parser schon umgewandelt hat, bekommt die Objekt-Meldung statt eines TypeError", async () => {
    expect(() => readInputObject(42)).toThrow("Die Eingabe aus --input muss ein JSON-Objekt sein.");
    const cli = cac("comvenio");
    registerActionCommands(cli);
    cli.parse(["node", "comvenio", "action", "call", "cai.homepage.03.show", "--input", "42"], { run: false });
    await expect(Promise.resolve(cli.runMatchedCommand())).rejects.toThrow("muss ein JSON-Objekt sein");
  });

  test("[AK-3] action call lehnt club_id auch aus einer Datei ab, bevor die Anmeldung gelesen wird", async () => {
    const pfad = join(ordner, "mit-verein.json");
    writeFileSync(pfad, JSON.stringify({ club_id: "x", operation: "private" }), "utf8");
    const cli = cac("comvenio");
    registerActionCommands(cli);
    cli.parse(["node", "comvenio", "action", "call", "cai.homepage.03.show", "--input", `@${pfad}`], { run: false });
    await expect(Promise.resolve(cli.runMatchedCommand())).rejects.toThrow("ausschließlich aus OAuth");
  });

  test("[AK-4] finance run --input @datei schickt den Dateiinhalt mit der Operation des Befehls", async () => {
    const pfad = join(ordner, "finanzen.json");
    writeFileSync(pfad, JSON.stringify({ year: 2026 }), "utf8");
    const gesendet: Array<Record<string, unknown>> = [];
    const client = {
      async callAction(request: { action_id: string; input: Record<string, unknown> }) {
        gesendet.push({ action_id: request.action_id, ...request.input });
        return { status: "completed" };
      },
    } as unknown as CliConnectorClient;
    await runHub(client, "plan-period", "list", { input: `@${pfad}` });
    expect(gesendet).toEqual([{ action_id: "cai.finance.21.plan_period", year: 2026, operation: "list" }]);
  });
});
