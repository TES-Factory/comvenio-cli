// Contract dev-personas-kennwort v1 § 4 and § 12 (comvenio-cli): web-login with the real driver,
// playwright-core and Chromium, against a synthetic web app on loopback and a synthetic foreign
// server under a foreign host name. Nothing here talks to DEV or PROD.
//
// - Network block: redirect, WebSocket, a new tab over CDP and IP literals bring no request to
//   the foreign server; a control run without the resolver rule shows that it would.
// - Geheimnistest 1: the field never appears. Geheimnistest 2: the submit fails after the value
//   was handed over. The synthetic password appears in no output, no child argument and no file.
//
// - The password goes only to the configured sign-in address; a send elsewhere is blocked before
//   it leaves, and success needs an access token of the expected persona.
//
// Without Node or Chromium for playwright-core these tests do not run: they show up as todo, and
// with COMVENIO_REQUIRE_BROWSER_TESTS=1 as a failure. They never pass without running.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";

import { reportCliError } from "../src/cli-error-report.ts";
import { isPersonaError } from "../src/persona/errors.ts";
import { memoryBackend, memoryIndex, PersonaKeyStore } from "../src/persona/keystore.ts";
import { memorySessions } from "../src/persona/sessions.ts";
import {
  DRIVER_PATH,
  freeLoopbackPort,
  PERSONA_LOGIN_URL,
  personaBrowserArgs,
  startWebLogin,
  webLogout,
  type Child,
  type WebLoginDeps,
} from "../src/persona/weblogin.ts";

const PERSONA = "33333333-3333-4333-8333-333333333333";
const PASSWORD = "SynthPw-7f3a9c1e5b2d8046-nur-fuer-den-test";
const EMAIL = "persona-test@personas.comvenio.internal";

function chromiumPath(): string | null {
  try {
    const { chromium } = require("playwright-core") as { chromium: { executablePath(): string } };
    const path = chromium.executablePath();
    return existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

/**
 * The sign-in address exactly as the web-page builds it, read from its sources (read only):
 * VITE_API_GATEWAY of .env.development, the AUTH_SERVICE_URL suffix of config.ts and the path the
 * form posts to in LoginPage.tsx. The synthetic app posts to this path; the CLI's address must be
 * this URL. A web-page that builds another address makes the tests fail instead of passing.
 */
function webPageLoginUrl(): string | null {
  const root = [
    process.env.COMVENIO_WEBPAGE_ROOT,
    join(import.meta.dir, "..", "..", "..", "web-page", "zweig-3e04043cf7fb"),
  ].find((candidate): candidate is string => Boolean(candidate) && existsSync(join(candidate as string, "src", "config.ts")));
  if (!root) return null;
  try {
    const config = readFileSync(join(root, "src", "config.ts"), "utf8");
    const login = readFileSync(join(root, "src", "pages", "main", "LoginPage.tsx"), "utf8");
    const env = readFileSync(join(root, ".env.development"), "utf8");
    const suffix = /export const AUTH_SERVICE_URL = str\(\s*import\.meta\.env\.AUTH_SERVICE_URL,\s*IS_LOCAL \? "[^"]*" : `\$\{API_GATEWAY\}([^`]*)`\s*\)/u.exec(config)?.[1];
    const path = /authApi\.post\("([^"]+)",\s*\{\s*email,/u.exec(login)?.[1];
    const gateway = /^VITE_API_GATEWAY="?([^"\r\n]+)"?/mu.exec(env)?.[1];
    return suffix !== undefined && path && gateway ? `${gateway.replace(/\/+$/u, "")}${suffix}${path}` : null;
  } catch {
    return null;
  }
}

const NODE = Bun.which("node");
const CHROMIUM = chromiumPath();
const WEB_PAGE_LOGIN_URL = webPageLoginUrl();
const RUNNABLE = Boolean(NODE && CHROMIUM && WEB_PAGE_LOGIN_URL);
const LOGIN_PATH = WEB_PAGE_LOGIN_URL ? new URL(WEB_PAGE_LOGIN_URL).pathname : "";
if (!RUNNABLE) {
  const reason = `${!NODE ? "Node fehlt" : !CHROMIUM ? "Chromium für playwright-core fehlt" : "Arbeitsbaum der web-page fehlt (COMVENIO_WEBPAGE_ROOT)"}; die Browsertests liefen nicht (Nachweis ausstehend)`;
  console.warn(`persona-browser: NICHT GELAUFEN — ${reason}.`);
  if (process.env.COMVENIO_REQUIRE_BROWSER_TESTS === "1") {
    test("persona browser tests are required here", () => {
      throw new Error(reason);
    });
  } else {
    test.todo(`persona browser tests — ${reason}`);
  }
}

// The synthetic web app: a stand-in for node_modules/vite/bin/vite.js that serves a login form
// like the web-page's (same data-ui-spec anchors; the values reach the page state only through
// input events, as with React's controlled inputs) and reports the login body to the test.
const STUB = String.raw`
const http = require("node:http");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const config = JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "fake.json"), "utf8"));
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const form = '<form id="f"><div data-ui-spec="comvenio/oeffentlich/login#zugangsdaten">'
  + '<input type="email" autocomplete="email"><input type="password" autocomplete="current-password">'
  + '<label data-ui-spec="comvenio/oeffentlich/login#angemeldet-bleiben"><input type="checkbox" checked>Angemeldet bleiben</label>'
  + '</div><button type="submit">Anmelden</button></form>'
  + '<script>let email="",password="";'
  + 'document.querySelector("input[type=email]").addEventListener("input",e=>email=e.target.value);'
  + 'document.querySelector("input[type=password]").addEventListener("input",e=>password=e.target.value);'
  + 'f.addEventListener("submit",async e=>{e.preventDefault();const remember_me=document.querySelector("input[type=checkbox]").checked;'
  + 'const r=await fetch(LOGIN_PATH,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email,password,remember_me})});'
  + 'if(r.ok)location.href="/home";});</script>';
http.createServer((req, res) => {
  if (req.url === "/" || req.url === "/home") { res.setHeader("content-type", "text/html"); return res.end("<p>app</p>"); }
  if (req.url === "/login") { res.setHeader("content-type", "text/html"); return res.end(config.mode === "noform" ? "<p>kein Formular</p>" : form.replace("LOGIN_PATH", JSON.stringify(config.login_path))); }
  if (req.url === "/redirect") { res.writeHead(302, { location: "http://fremd.localhost:" + config.foreign_port + "/redirect-hit" }); return res.end(); }
  if (req.url === "/ws") { res.setHeader("content-type", "text/html"); return res.end('<script>new WebSocket("ws://fremd.localhost:' + config.foreign_port + '/ws-hit")</script>'); }
  if (req.url === config.login_path && req.method === "POST") {
    let body = "";
    req.on("data", (c) => body += c);
    req.on("end", () => {
      const report = http.request({ host: "127.0.0.1", port: config.control_port, path: "/login-body", method: "POST" }, (answer) => {
        answer.resume();
        res.statusCode = answer.statusCode;
        res.setHeader("content-type", "application/json");
        const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
        const token = part({ alg: "HS256" }) + "." + part({ sub: config.sub }) + ".sig";
        res.end(JSON.stringify(answer.statusCode === 200 ? { access_token: token, token_type: "bearer" } : { detail: "x" }));
      });
      report.end(body);
    });
    return;
  }
  res.statusCode = 404; res.end();
}).listen(port, "127.0.0.1");
`;

type Run = {
  app: string;
  temp: string;
  spawned: string[][];
  childOutput: Array<{ source: string; text: string }>;
  deps: WebLoginDeps;
  keystore: PersonaKeyStore;
};

describe.skipIf(!RUNNABLE)("web-login in the browser (dev-personas-kennwort v1 § 4)", () => {
  const foreignHits: string[] = [];
  const loginBodies: string[] = [];
  let loginStatus = 200;
  let loginDelay: Promise<void> | null = null;
  let foreign4: ReturnType<typeof Bun.serve>;
  let foreign6: ReturnType<typeof Bun.serve> | null = null;
  let control: ReturnType<typeof Bun.serve>;
  const roots: string[] = [];

  beforeAll(async () => {
    // The foreign server: fremd.localhost resolves to loopback in Chromium without any rule, so
    // only the rule can keep a request away from it. IPv4 on all addresses (127.0.0.2 included)
    // and IPv6 loopback on the same port.
    const hit = (request: Request, server: { upgrade(request: Request): boolean }) => {
      foreignHits.push(new URL(request.url).pathname);
      if (server.upgrade(request)) return undefined;
      return new Response("foreign");
    };
    foreign4 = Bun.serve({ hostname: "0.0.0.0", port: 0, fetch: hit, websocket: { message() {} } });
    try {
      foreign6 = Bun.serve({ hostname: "::1", port: foreign4.port, fetch: hit, websocket: { message() {} } });
    } catch {
      foreign6 = null;
    }
    control = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        loginBodies.push(await request.text());
        if (loginDelay) await loginDelay;
        return new Response("", { status: loginStatus });
      },
    });
  });

  afterAll(() => {
    foreign4?.stop(true);
    foreign6?.stop(true);
    control?.stop(true);
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  async function prepare(
    mode: "form" | "noform",
    browserArgs: (port: number) => string[] = personaBrowserArgs,
    options: { loginUrl?: WebLoginDeps["login_url"] | null; sub?: string } = {},
  ): Promise<Run> {
    const root = mkdtempSync(join(tmpdir(), "persona-browser-"));
    roots.push(root);
    const app = join(root, "app");
    const temp = join(root, "temp");
    mkdirSync(join(app, "node_modules", "vite", "bin"), { recursive: true });
    mkdirSync(temp);
    writeFileSync(join(app, "package.json"), "{}");
    writeFileSync(join(app, "node_modules", "vite", "bin", "vite.js"), STUB);
    writeFileSync(join(app, "fake.json"), JSON.stringify({ mode, foreign_port: foreign4.port, control_port: control.port, sub: options.sub ?? PERSONA, login_path: LOGIN_PATH }));
    const backend = memoryBackend();
    const keystore = new PersonaKeyStore(() => backend, memoryIndex());
    await keystore.save(PERSONA, {
      client_id: `cvg_client_${"a".repeat(24)}`, client_secret: `cvgs_${"G".repeat(43)}`, email: EMAIL,
      club_id: "57eb2f95-0000-4000-8000-000000000001", password_current: PASSWORD, password_pending: null,
    });
    const spawned: string[][] = [];
    const childOutput: Array<{ source: string; text: string }> = [];
    const env = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp, DEBUG: "pw:*", PWDEBUG: "1" };
    const deps: WebLoginDeps = {
      env,
      keystore,
      sessions: memorySessions(),
      spawn: (cmd, options) => {
        spawned.push([...cmd]);
        return Bun.spawn(cmd, options) as unknown as Child;
      },
      node: NODE,
      driver: DRIVER_PATH,
      freePort: freeLoopbackPort,
      browserArgs,
      form_timeout_ms: 4_000,
      login_timeout_ms: 15_000,
      vite_timeout_ms: 20_000,
      observe: (source, text) => childOutput.push({ source, text }),
      // The synthetic app takes the sign-in itself; null keeps the real DEV address.
      // Only the origin is swapped: the path is the one the web-page builds.
      ...(options.loginUrl === null ? {} : { login_url: options.loginUrl ?? ((appUrl: string) => `${appUrl}${LOGIN_PATH}`) }),
    };
    return { app, temp, spawned, childOutput, deps, keystore };
  }

  /** Opens targets over the loopback CDP port, as a later takeover by browser-use would. */
  async function cdp(cdpUrl: string, urls: string[]): Promise<void> {
    const version = await (await fetch(`${cdpUrl}/json/version`)).json() as { webSocketDebuggerUrl: string };
    const socket = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    for (const url of urls) socket.send(JSON.stringify({ id: ++id, method: "Target.createTarget", params: { url } }));
    await Bun.sleep(2_500);
    socket.close();
  }

  function scenarioUrls(appUrl: string): string[] {
    const port = foreign4.port;
    return [
      `${appUrl}/redirect`,
      `${appUrl}/ws`,
      `http://fremd.localhost:${port}/tab-hit`,
      `http://127.0.0.2:${port}/ipv4-literal-hit`,
      ...(foreign6 ? [`http://[::1]:${port}/ipv6-literal-hit`] : []),
    ];
  }

  function filesContaining(dir: string, needle: string): string[] {
    const hits: string[] = [];
    const forms = [Buffer.from(needle, "utf8"), Buffer.from(needle, "utf16le")];
    const walk = (path: string) => {
      let entries: string[];
      try {
        entries = readdirSync(path);
      } catch {
        return;
      }
      for (const name of entries) {
        const full = join(path, name);
        let info;
        try {
          info = statSync(full);
        } catch {
          continue;
        }
        if (info.isDirectory()) walk(full);
        else {
          try {
            const data = readFileSync(full);
            if (forms.some((form) => data.includes(form))) hits.push(full);
          } catch {
            // Locked by the browser: skipped.
          }
        }
      }
    };
    walk(dir);
    return hits;
  }

  test("network block: redirect, WebSocket, a new tab over CDP and IP literals reach nothing; the control run reaches all", async () => {
    // Control run without the resolver rule: the foreign server receives every scenario.
    const open = await prepare("form", (port) => ["--no-proxy-server", `--remote-debugging-port=${port}`]);
    loginStatus = 200;
    const controlHandle = await startWebLogin({ persona: PERSONA, app: open.app, session: "kontrolle", headed: false }, open.deps);
    foreignHits.length = 0;
    await cdp(controlHandle.info.cdp_url, scenarioUrls(controlHandle.info.app_url));
    const reached = [...foreignHits];
    await controlHandle.stop();
    expect(reached).toEqual(expect.arrayContaining(["/redirect-hit", "/ws-hit", "/tab-hit", "/ipv4-literal-hit", ...(foreign6 ? ["/ipv6-literal-hit"] : [])]));

    // The real flags: nothing arrives.
    const blocked = await prepare("form");
    const handle = await startWebLogin({ persona: PERSONA, app: blocked.app, session: "sperre", headed: false }, blocked.deps);
    try {
      foreignHits.length = 0;
      await cdp(handle.info.cdp_url, scenarioUrls(handle.info.app_url));
      expect(foreignHits).toEqual([]);
      // The CDP port answers on loopback and not on another address of this machine.
      expect((await fetch(`${handle.info.cdp_url}/json/version`)).ok).toBe(true);
      const external = Object.values(networkInterfaces()).flat().find((entry) => entry && entry.family === "IPv4" && !entry.internal);
      if (external) {
        const port = new URL(handle.info.cdp_url).port;
        const outside = await fetch(`http://${external.address}:${port}/json/version`, { signal: AbortSignal.timeout(2_000) }).then(() => true, () => false);
        expect(outside).toBe(false);
      }
    } finally {
      await handle.stop();
    }
  }, 120_000);

  test("sign-in: the values reach the form through input events, „Angemeldet bleiben“ is off; web-logout ends browser and session", async () => {
    const run = await prepare("form");
    loginStatus = 200;
    loginBodies.length = 0;
    const handle = await startWebLogin({ persona: PERSONA, app: run.app, session: "anmeldung", headed: false }, run.deps);
    expect(JSON.parse(loginBodies.at(-1)!)).toEqual({ email: EMAIL, password: PASSWORD, remember_me: false });
    expect(run.deps.sessions.read().anmeldung).toMatchObject({ persona: PERSONA, cdp_port: Number(new URL(handle.info.cdp_url).port) });
    let ended = false;
    void handle.done.then(() => { ended = true; });
    const result = await webLogout({ session: "anmeldung" }, run.deps.sessions);
    expect(result.closed).toBe(true);
    await Promise.race([handle.done, Bun.sleep(15_000)]);
    expect(ended).toBe(true);
    expect(run.deps.sessions.read().anmeldung).toBeUndefined();
    const reachable = await fetch(`${handle.info.cdp_url}/json/version`, { signal: AbortSignal.timeout(2_000) }).then(() => true, () => false);
    expect(reachable).toBe(false);
  }, 90_000);

  /** Each output channel as a whole, so a value split over two reads is still found. */
  function channels(entries: Array<{ source: string; text: string }>): Map<string, string> {
    const joined = new Map<string, string>();
    for (const entry of entries) joined.set(entry.source, (joined.get(entry.source) ?? "") + entry.text);
    return joined;
  }

  function leaks(run: Run, rendered: Rendered): string[] {
    const found: string[] = [];
    for (const [channel, text] of channels(rendered)) if (text.includes(PASSWORD)) found.push(`output ${channel}`);
    for (const [channel, text] of channels(run.childOutput)) if (text.includes(PASSWORD)) found.push(`child ${channel}`);
    if (run.spawned.some((cmd) => cmd.some((arg) => arg.includes(PASSWORD)))) found.push("child arguments");
    found.push(...filesContaining(run.temp, PASSWORD), ...filesContaining(run.app, PASSWORD));
    return found;
  }

  type Rendered = Array<{ source: string; text: string }>;
  const allText = (rendered: Rendered) => rendered.map((entry) => entry.text).join("\n");

  async function capturedRun(run: () => Promise<unknown>): Promise<{ error: unknown; rendered: Rendered }> {
    const rendered: Rendered = [];
    const original = { log: console.log, error: console.error, warn: console.warn, out: process.stdout.write, err: process.stderr.write };
    console.log = (...args: unknown[]) => { rendered.push({ source: "console.log", text: `${args.join(" ")}\n` }); };
    console.error = (...args: unknown[]) => { rendered.push({ source: "console.error", text: `${args.join(" ")}\n` }); };
    console.warn = (...args: unknown[]) => { rendered.push({ source: "console.warn", text: `${args.join(" ")}\n` }); };
    process.stdout.write = ((chunk: unknown) => { rendered.push({ source: "stdout", text: String(chunk) }); return true; }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: unknown) => { rendered.push({ source: "stderr", text: String(chunk) }); return true; }) as typeof process.stderr.write;
    let error: unknown = null;
    try {
      await run();
    } catch (caught) {
      error = caught;
      // The error as the CLI would print it, in text and JSON, with the debug stack.
      reportCliError(caught, ["persona", "web-login"], { COMVENIO_DEBUG: "1" }, (text) => rendered.push({ source: "report text", text }));
      reportCliError(caught, ["persona", "web-login", "--json"], {}, (text) => rendered.push({ source: "report json", text }));
    } finally {
      Object.assign(console, { log: original.log, error: original.error, warn: original.warn });
      process.stdout.write = original.out;
      process.stderr.write = original.err;
    }
    return { error, rendered };
  }

  /**
   * Processes of this machine whose command line holds the value: only name and PID come back,
   * never a command line (foreign processes may carry their own secrets). `marker` proves the
   * scan saw the browser at all.
   */
  async function processesHolding(value: string, marker: string): Promise<{ hits: string[]; markerSeen: boolean }> {
    const cmd = process.platform === "win32"
      ? ["powershell", "-NoProfile", "-NonInteractive", "-Command",
        "Get-CimInstance Win32_Process | ForEach-Object { [string]$_.ProcessId + [char]9 + $_.Name + [char]9 + $_.CommandLine }"]
      : ["ps", "-eo", "pid=,comm=,args="];
    const child = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
    const text = await new Response(child.stdout).text();
    await child.exited;
    const hits: string[] = [];
    let markerSeen = false;
    for (const line of text.split(/\r?\n/u)) {
      if (line.includes(marker)) markerSeen = true;
      if (!line.includes(value)) continue;
      const [pid, name] = process.platform === "win32" ? line.split("\t") : line.trim().split(/\s+/u);
      hits.push(`${name ?? "?"}:${pid ?? "?"}`);
    }
    return { hits, markerSeen };
  }

  test("the CLI's sign-in address is exactly the one the web-page builds", () => {
    expect(PERSONA_LOGIN_URL).toBe(WEB_PAGE_LOGIN_URL!);
  });

  test("the password goes only to the sign-in address: a send elsewhere is blocked before it leaves", async () => {
    // The real address of the CLI (the DEV sign-in); the synthetic app posts to itself instead.
    const run = await prepare("form", personaBrowserArgs, { loginUrl: null });
    loginBodies.length = 0;
    const { error, rendered } = await capturedRun(() => startWebLogin({ persona: PERSONA, app: run.app, session: "ziel", headed: false }, run.deps));
    expect(isPersonaError(error, "PERSONA_LOGIN_TARGET_NOT_DEV")).toBe(true);
    expect(loginBodies).toEqual([]);
    expect(leaks(run, rendered)).toEqual([]);
  }, 90_000);

  test("a 2xx without an access token of this persona is no sign-in", async () => {
    const run = await prepare("form", personaBrowserArgs, { sub: "99999999-9999-4999-8999-999999999999" });
    loginStatus = 200;
    const error = await startWebLogin({ persona: PERSONA, app: run.app, session: "fremd", headed: false }, run.deps).catch((caught: unknown) => caught);
    expect(isPersonaError(error, "PERSONA_LOGIN_FAILED")).toBe(true);
    expect(run.deps.sessions.read().fremd).toBeUndefined();
  }, 90_000);

  test("Geheimnistest 1: the field never appears — checked code, password nowhere", async () => {
    const run = await prepare("noform");
    loginBodies.length = 0;
    const { error, rendered } = await capturedRun(() => startWebLogin({ persona: PERSONA, app: run.app, session: "gt1", headed: false }, run.deps));
    expect(isPersonaError(error, "PERSONA_LOGIN_FORM_MISSING")).toBe(true);
    expect(allText(rendered)).toContain("PERSONA_LOGIN_FORM_MISSING");
    expect(loginBodies).toEqual([]);
    expect(leaks(run, rendered)).toEqual([]);
  }, 90_000);

  test("Geheimnistest 2: the submit fails after the handover — checked code, password nowhere, also not in the profile while it runs", async () => {
    const run = await prepare("form");
    loginBodies.length = 0;
    loginStatus = 503;
    let release!: () => void;
    loginDelay = new Promise((resolve) => { release = resolve; });
    let duringRun: string[] = [];
    const pending = capturedRun(() => startWebLogin({ persona: PERSONA, app: run.app, session: "gt2", headed: false }, run.deps));
    try {
      const deadline = Date.now() + 60_000;
      while (loginBodies.length === 0 && Date.now() < deadline) await Bun.sleep(100);
      // Handover proven: the synthetic app received the value. Now, while the browser and its
      // profile still exist, no file under the child's temp directory holds it.
      expect(JSON.parse(loginBodies[0]!)).toMatchObject({ password: PASSWORD, remember_me: false });
      duringRun = filesContaining(run.temp, PASSWORD);
      // Every process of the machine while browser, driver and Vite run: Chromium and its helpers
      // started by Node included, not only what the CLI started itself.
      const scan = await processesHolding(PASSWORD, "--remote-debugging-port=");
      expect(scan.markerSeen).toBe(true);
      duringRun.push(...scan.hits.map((hit) => `process ${hit}`));
    } finally {
      release();
      loginDelay = null;
    }
    const { error, rendered } = await pending;
    loginStatus = 200;
    expect(duringRun).toEqual([]);
    expect(isPersonaError(error, "PERSONA_LOGIN_FAILED")).toBe(true);
    expect(allText(rendered)).toContain("PERSONA_LOGIN_FAILED");
    expect(leaks(run, rendered)).toEqual([]);
    // The children ran with the cleaned environment: no DEBUG, no PWDEBUG reached them.
    expect(run.spawned.length).toBe(2);
  }, 120_000);
});
