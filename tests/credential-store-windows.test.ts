import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { powershellCredentialCommand } from "../src/oauth/credential-store.ts";

// 2026-11-19, Tom-PC (BUG cf4e6e8b): `comvenio login` in a new profile failed with
// "Command failed: powershell.exe … Remove-Item … -ErrorAction SilentlyContinue".
// Removing a missing DPAPI file left $? false, PowerShell exited 1, execFileSync threw.
// Runs only on Windows: it calls the real powershell.exe and DPAPI, inside a temp APPDATA.

const onWindows = process.platform === "win32";
const PROFILE = "probe-test";
let appData = "", savedAppData: string | undefined;

beforeEach(() => {
  savedAppData = process.env.APPDATA;
  appData = mkdtempSync(join(tmpdir(), "comvenio-cli-dpapi-"));
  process.env.APPDATA = appData;
});
afterEach(() => {
  if (savedAppData === undefined) delete process.env.APPDATA;
  else process.env.APPDATA = savedAppData;
  rmSync(appData, { recursive: true, force: true });
});

const credentials = JSON.stringify({
  accessToken: "a".repeat(64), refreshToken: "r".repeat(64), accessExpiresAt: 1_900_000_000,
});
const file = () => join(appData, "Comvenio", `cli-oauth.${PROFILE}.dpapi`);

test.skipIf(!onWindows)("the default profile keeps its file name without a suffix", () => {
  powershellCredentialCommand("write", credentials, "default");
  expect(existsSync(join(appData, "Comvenio", "cli-oauth.dpapi"))).toBe(true);
  expect(powershellCredentialCommand("read", undefined, "default")).toBe(credentials);
  expect(powershellCredentialCommand("delete", undefined, "default")).toBe("");
  expect(powershellCredentialCommand("delete", undefined, "default")).toBe("");
}, 30_000);

test.skipIf(!onWindows)("a path with straight and typographic apostrophes still round-trips", () => {
  const quoted = join(appData, "O'Brien O’Brien");
  mkdirSync(quoted);
  process.env.APPDATA = quoted;
  powershellCredentialCommand("write", credentials, PROFILE);
  expect(existsSync(join(quoted, "Comvenio", `cli-oauth.${PROFILE}.dpapi`))).toBe(true);
  expect(powershellCredentialCommand("read", undefined, PROFILE)).toBe(credentials);
  expect(powershellCredentialCommand("delete", undefined, PROFILE)).toBe("");
  expect(powershellCredentialCommand("delete", undefined, PROFILE)).toBe("");
}, 30_000);

test.skipIf(!onWindows)("deleting a missing DPAPI file in a new profile succeeds", () => {
  expect(existsSync(file())).toBe(false);
  expect(powershellCredentialCommand("delete", undefined, PROFILE)).toBe("");
});

test.skipIf(!onWindows)("writes, reads, deletes and deletes again without an error", () => {
  powershellCredentialCommand("write", credentials, PROFILE);
  expect(existsSync(file())).toBe(true);
  expect(powershellCredentialCommand("read", undefined, PROFILE)).toBe(credentials);
  expect(powershellCredentialCommand("delete", undefined, PROFILE)).toBe("");
  expect(existsSync(file())).toBe(false);
  expect(powershellCredentialCommand("read", undefined, PROFILE)).toBe("");
  expect(powershellCredentialCommand("delete", undefined, PROFILE)).toBe("");
}, 30_000); // seven powershell.exe starts, about one second each

// Turnier-Testserie 2026-12-05: ten CLI processes at once failed with "WriteAllText … wird von
// einem anderen Prozess verwendet". Writes now go through a temp file and a retried move.
test.skipIf(!onWindows)("parallel writers and readers neither fail nor read a half-written file", async () => {
  const { spawn } = await import("node:child_process");
  const script = (n: number) =>
    `import { powershellCredentialCommand as c } from ${JSON.stringify(join(import.meta.dir, "../src/oauth/credential-store.ts"))};` +
    `const v = JSON.stringify({ accessToken: "a${n}".padEnd(64, "x"), refreshToken: "r", accessExpiresAt: ${n} });` +
    `for (let i = 0; i < 3; i++) { c("write", v, ${JSON.stringify(PROFILE)}); const r = c("read", undefined, ${JSON.stringify(PROFILE)}); JSON.parse(r); }`;
  const runs = Array.from({ length: 6 }, (_, n) => new Promise<number>((resolve) => {
    const child = spawn(process.execPath, ["-e", script(n)], { env: { ...process.env, APPDATA: appData }, stdio: "ignore" });
    child.on("close", (code) => resolve(code ?? 1));
  }));
  expect(await Promise.all(runs)).toEqual([0, 0, 0, 0, 0, 0]);
  expect(() => JSON.parse(powershellCredentialCommand("read", undefined, PROFILE))).not.toThrow();
}, 120_000);
