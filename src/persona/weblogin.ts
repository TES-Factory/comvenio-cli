// `comvenio persona web-login` and `web-logout` (contract dev-personas-kennwort v1 § 4). The CLI
// starts Vite from the given work tree and a Node driver with playwright-core that signs in on the
// normal form. Chromium resolves only loopback and the DEV gateway; the CDP port answers on
// loopback for browser-use. The process stays; when it ends, the browser ends.
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

import { checkApp, cleanEnvironment } from "./app.ts";
import { assertActAsAllows } from "./act-as-env.ts";
import { PersonaError, type PersonaErrorCode } from "./errors.ts";
import type { PersonaKeyStore } from "./keystore.ts";
import { processAlive, SESSION_NAME, type SessionRegistry } from "./sessions.ts";
import { PERSONA_BROWSER_HOSTS, PERSONA_TARGETS, personaRuntime } from "./targets.ts";

/** Chromium flags of § 4.2. The CDP port listens on 127.0.0.1 (Chromium's default). */
export function personaBrowserArgs(cdpPort: number): string[] {
  const rules = ["MAP * ~NOTFOUND", ...PERSONA_BROWSER_HOSTS.map((host) => `EXCLUDE ${host}`)].join(", ");
  return [`--host-resolver-rules=${rules}`, "--no-proxy-server", `--remote-debugging-port=${cdpPort}`];
}

export const DRIVER_PATH = fileURLToPath(new URL("./driver.mjs", import.meta.url));

type SpawnOptions = {
  cwd?: string;
  env: Record<string, string>;
  stdin: "pipe" | "ignore";
  stdout: "pipe" | "ignore";
  stderr: "pipe" | "ignore";
};

export type Child = {
  pid: number;
  stdin?: { write(text: string): unknown; flush?(): unknown; end(): unknown } | null | undefined | number;
  stdout?: ReadableStream<Uint8Array> | null | undefined | number;
  stderr?: ReadableStream<Uint8Array> | null | undefined | number;
  exited: Promise<number>;
  kill(signal?: number | string): void;
};

export type SpawnFn = (cmd: string[], options: SpawnOptions) => Child;

export type WebLoginDeps = {
  env: Record<string, string | undefined>;
  keystore: PersonaKeyStore;
  sessions: SessionRegistry;
  spawn: SpawnFn;
  node: string | null;
  driver: string;
  freePort: () => Promise<number>;
  /** Only the network-block control run of the tests replaces the flags. */
  browserArgs: (cdpPort: number) => string[];
  form_timeout_ms: number;
  login_timeout_ms: number;
  vite_timeout_ms: number;
  /** Tests read the children's output to prove it holds no secret; otherwise it is dropped. */
  observe?: (source: "vite" | "driver", text: string) => void;
  /**
   * The only address the password may go to (§ 4.1): the DEV sign-in. Only the tests with the
   * synthetic app on loopback replace it; the CLI never does.
   */
  login_url?: (appUrl: string) => string;
};

/**
 * The sign-in address the web-page builds: AUTH_SERVICE_URL (`${API_GATEWAY}/auth`, config.ts)
 * plus the form's path `/auth/login` (LoginPage.tsx), so `/auth/auth/login` on the DEV gateway.
 */
export const PERSONA_LOGIN_URL = `${PERSONA_TARGETS.auth}/auth/login`;

export function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export function defaultWebLoginDeps(keystore: PersonaKeyStore, sessions: SessionRegistry, env: Record<string, string | undefined> = process.env): WebLoginDeps {
  return {
    env,
    keystore,
    sessions,
    spawn: (cmd, options) => Bun.spawn(cmd, options) as unknown as Child,
    node: Bun.which("node"),
    driver: DRIVER_PATH,
    freePort: freeLoopbackPort,
    browserArgs: personaBrowserArgs,
    form_timeout_ms: 60_000,
    login_timeout_ms: 60_000,
    vite_timeout_ms: 120_000,
  };
}

const DRIVER_CODES: Record<string, PersonaErrorCode> = {
  BROWSER_UNAVAILABLE: "PERSONA_BROWSER_UNAVAILABLE",
  BROWSER_FAILED: "PERSONA_BROWSER_FAILED",
  LOGIN_FORM_MISSING: "PERSONA_LOGIN_FORM_MISSING",
  LOGIN_REJECTED: "PERSONA_LOGIN_REJECTED",
  LOGIN_FAILED: "PERSONA_LOGIN_FAILED",
  LOGIN_TARGET_NOT_DEV: "PERSONA_LOGIN_TARGET_NOT_DEV",
};

function drain(stream: Child["stdout"], source: "vite" | "driver", observe: WebLoginDeps["observe"]): void {
  if (!stream || typeof stream === "number") return;
  void (async () => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of stream) observe?.(source, decoder.decode(chunk, { stream: true }));
    } catch {
      // The child ended.
    }
  })();
}

/** JSON events of the driver, one per line; anything else on its stdout is ignored. */
function driverEvents(stream: Child["stdout"], observe: WebLoginDeps["observe"]): AsyncGenerator<Record<string, unknown>> {
  return (async function* () {
    if (!stream || typeof stream === "number") return;
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of stream) {
      const text = decoder.decode(chunk, { stream: true });
      observe?.("driver", text);
      buffer += text;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line.startsWith("{")) {
          try {
            yield JSON.parse(line) as Record<string, unknown>;
          } catch {
            // Not an event.
          }
        }
        newline = buffer.indexOf("\n");
      }
    }
  })();
}

async function waitForApp(url: string, vite: Child, timeoutMs: number): Promise<void> {
  let exited = false;
  void vite.exited.then(() => { exited = true; });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !exited) {
    try {
      const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2_000) });
      if (response.status < 500) return;
    } catch {
      // Not up yet.
    }
    await Bun.sleep(250);
  }
  throw new PersonaError("PERSONA_APP_START_FAILED");
}

export type WebLoginHandle = {
  info: { session: string; persona: string; email: string; app_url: string; cdp_url: string };
  /** Resolves when the browser has ended (closed, web-logout, crash). */
  done: Promise<void>;
  /** Closes the browser and stops Vite. */
  stop: () => Promise<void>;
};

export async function startWebLogin(
  input: { persona: string; app: string; session: string; headed: boolean },
  deps: WebLoginDeps,
): Promise<WebLoginHandle> {
  assertActAsAllows(input.persona, deps.env);
  if (!SESSION_NAME.test(input.session)) throw new PersonaError("PERSONA_SESSION_UNKNOWN");
  const running = deps.sessions.read()[input.session];
  if (running && processAlive(running.pid)) throw new PersonaError("PERSONA_SESSION_ACTIVE");
  const stored = await deps.keystore.require(input.persona);
  // dev-personas-help-capture v1 § 2.1: a run bound to a club stops before anything starts or is sent.
  const expectedClub = deps.env.COMVENIO_EXPECT_CLUB?.trim();
  if (expectedClub && stored.club_id !== expectedClub) throw new PersonaError("PERSONA_CLUB_NOT_EXPECTED");
  if (stored.password_pending !== null) throw new PersonaError("PERSONA_PASSWORD_PENDING");
  if (!stored.password_current) throw new PersonaError("PERSONA_NO_PASSWORD");
  // § 2.2: the targets are fixed before the browser starts.
  personaRuntime(deps.env);
  const app = checkApp(input.app);
  if (!deps.node || !existsSync(deps.driver)) throw new PersonaError("PERSONA_BROWSER_UNAVAILABLE");

  const env = cleanEnvironment(deps.env);
  // Vite prefers its environment to the .env files: it gets exactly the checked proxy target.
  const viteEnv = { ...env, UTILS_SERVICE_URL: app.proxy_target };
  const output = deps.observe ? "pipe" : "ignore";
  const vitePort = await deps.freePort();
  const appUrl = `http://127.0.0.1:${vitePort}`;
  const vite = deps.spawn([deps.node, app.vite, "--host", "127.0.0.1", "--port", String(vitePort), "--strictPort"], {
    cwd: app.root, env: viteEnv, stdin: "ignore", stdout: output, stderr: output,
  });
  drain(vite.stdout, "vite", deps.observe);
  drain(vite.stderr, "vite", deps.observe);
  let driver: Child | null = null;
  const stopVite = async () => {
    try {
      vite.kill();
    } catch {
      // Already gone.
    }
    await vite.exited.catch(() => undefined);
  };
  const stopDriver = async () => {
    if (!driver) return;
    const stdin = driver.stdin;
    try {
      if (stdin && typeof stdin === "object") stdin.end();
    } catch {
      // Already closed.
    }
    const finished = await Promise.race([driver.exited.then(() => true), Bun.sleep(15_000).then(() => false)]);
    if (!finished) {
      try {
        driver.kill();
      } catch {
        // Already gone.
      }
    }
  };
  try {
    await waitForApp(`${appUrl}/`, vite, deps.vite_timeout_ms);
    const cdpPort = await deps.freePort();
    driver = deps.spawn([deps.node, deps.driver], { env, stdin: "pipe", stdout: "pipe", stderr: output });
    drain(driver.stderr, "driver", deps.observe);
    const stdin = driver.stdin;
    if (!stdin || typeof stdin !== "object") throw new PersonaError("PERSONA_BROWSER_FAILED");
    // The password travels only in this line on stdin, never in arguments or files.
    stdin.write(`${JSON.stringify({
      app_url: appUrl,
      login_path: "/login",
      login_url: (deps.login_url ?? (() => PERSONA_LOGIN_URL))(appUrl),
      persona_id: input.persona,
      email: stored.email,
      password: stored.password_current,
      args: deps.browserArgs(cdpPort),
      cdp_port: cdpPort,
      headless: !input.headed,
      form_timeout_ms: deps.form_timeout_ms,
      login_timeout_ms: deps.login_timeout_ms,
    })}\n`);
    stdin.flush?.();
    const events = driverEvents(driver.stdout, deps.observe);
    let outcome: PersonaErrorCode | "ok" = "PERSONA_BROWSER_FAILED";
    for await (const event of events) {
      if (event.event === "logged_in") {
        outcome = "ok";
        break;
      }
      if (event.event === "error") {
        outcome = DRIVER_CODES[String(event.code)] ?? "PERSONA_BROWSER_FAILED";
        break;
      }
      if (event.event === "closed") break;
    }
    if (outcome !== "ok") throw new PersonaError(outcome);
    const browserId = await browserIdAt(cdpPort);
    if (!browserId) throw new PersonaError("PERSONA_BROWSER_FAILED");
    const session = {
      pid: process.pid, persona: input.persona, cdp_port: cdpPort, browser_id: browserId, app_url: appUrl, started_at: new Date().toISOString(),
    };
    deps.sessions.put(input.session, session);
    const current = driver;
    // Keep reading so the driver never blocks on a full pipe.
    void (async () => {
      try {
        for await (const _event of events) { /* closed and the like */ }
      } catch {
        // The driver ended.
      }
    })();
    let stopped: Promise<void> | null = null;
    const finish = async () => {
      await stopVite();
      const now = deps.sessions.read()[input.session];
      if (now && now.pid === session.pid && now.cdp_port === session.cdp_port) deps.sessions.remove(input.session);
    };
    const done = current.exited.then(() => finish());
    return {
      info: { session: input.session, persona: input.persona, email: stored.email, app_url: appUrl, cdp_url: `http://127.0.0.1:${cdpPort}` },
      done,
      stop: () => {
        stopped ??= (async () => {
          await stopDriver();
          await done;
        })();
        return stopped;
      },
    };
  } catch (error) {
    await stopDriver();
    await stopVite();
    if (error instanceof PersonaError) throw error;
    throw new PersonaError("PERSONA_BROWSER_FAILED");
  }
}

/** The browser behind a loopback CDP port: its socket address on that port and its instance id. */
async function browserAt(cdpPort: number): Promise<{ socket: string; id: string } | null> {
  const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, { signal: AbortSignal.timeout(3_000) });
  const version = await response.json() as { webSocketDebuggerUrl?: unknown };
  if (typeof version.webSocketDebuggerUrl !== "string") return null;
  const socket = new URL(version.webSocketDebuggerUrl);
  const id = /^\/devtools\/browser\/([0-9a-f-]{36})$/u.exec(socket.pathname)?.[1];
  if (socket.protocol !== "ws:" || socket.hostname !== "127.0.0.1" || socket.port !== String(cdpPort) || !id) return null;
  return { socket: socket.href, id };
}

async function browserIdAt(cdpPort: number): Promise<string | null> {
  try {
    return (await browserAt(cdpPort))?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Ends a running web-login: closes exactly the browser of this session (its instance id, not only
 * its port) over the loopback CDP port; the web-login process then stops Vite and ends. No process
 * is killed by number. The entry goes only when the end is confirmed or the session provably
 * ended (its web-login process is gone); otherwise it stays for another attempt.
 */
export async function webLogout(
  input: { session: string },
  sessions: SessionRegistry,
  wait: { timeout_ms: number } = { timeout_ms: 15_000 },
): Promise<{ session: string; closed: boolean }> {
  const session = sessions.read()[input.session];
  if (!session) throw new PersonaError("PERSONA_SESSION_UNKNOWN");
  const forget = () => {
    if (sessions.read()[input.session]?.browser_id === session.browser_id) sessions.remove(input.session);
  };
  const owner = session.pid !== process.pid && processAlive(session.pid);
  let browser: { socket: string; id: string } | null = null;
  try {
    browser = await browserAt(session.cdp_port);
  } catch {
    browser = null;
  }
  if (!browser || browser.id !== session.browser_id) {
    // Not this browser behind the port (none, or a later one): nothing is closed. Ended for sure
    // only when the web-login process is gone as well.
    if (owner) throw new PersonaError("PERSONA_SESSION_UNCONFIRMED");
    forget();
    return { session: input.session, closed: false };
  }
  // Browser.close often ends the browser before it answers; the end is confirmed by the browser
  // instance being gone from its port, not by the answer.
  await new Promise<void>((resolve) => {
    const socket = new WebSocket(browser!.socket);
    const timer = setTimeout(() => { socket.close(); resolve(); }, 5_000);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
    socket.onmessage = () => { clearTimeout(timer); socket.close(); resolve(); };
    socket.onerror = () => { clearTimeout(timer); resolve(); };
    socket.onclose = () => { clearTimeout(timer); resolve(); };
  });
  let acknowledged = false;
  const gone = Date.now() + 10_000;
  while (!acknowledged && Date.now() < gone) {
    acknowledged = (await browserIdAt(session.cdp_port)) !== session.browser_id;
    if (!acknowledged) await Bun.sleep(200);
  }
  if (!acknowledged) throw new PersonaError("PERSONA_SESSION_UNCONFIRMED");
  const deadline = Date.now() + wait.timeout_ms;
  while (owner && processAlive(session.pid) && Date.now() < deadline) await Bun.sleep(200);
  forget();
  return { session: input.session, closed: true };
}
