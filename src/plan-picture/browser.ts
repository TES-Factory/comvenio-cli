// A picture of a web page or of an HTML text, made with the browser that is installed on this computer. The CLI is one
// compiled file: it brings no browser along and speaks the DevTools protocol itself, over a loopback connection.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/** Path of the browser to use, where the usual places do not fit. */
export const BROWSER_ENV = "COMVENIO_BROWSER";

type Json = Record<string, unknown>;

function candidates(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  if (platform === "win32") {
    const roots = [env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA].filter((root): root is string => !!root);
    return ["Microsoft\\Edge\\Application\\msedge.exe", "Google\\Chrome\\Application\\chrome.exe", "Chromium\\Application\\chrome.exe"]
      .flatMap((path) => roots.map((root) => join(root, path)));
  }
  if (platform === "darwin") {
    return ["Google Chrome", "Microsoft Edge", "Chromium"]
      .flatMap((name) => ["/Applications", join(homedir(), "Applications")].map((root) => `${root}/${name}.app/Contents/MacOS/${name}`));
  }
  const names = ["google-chrome", "google-chrome-stable", "microsoft-edge", "chromium", "chromium-browser"];
  return (env.PATH ?? "").split(":").filter(Boolean).flatMap((root) => names.map((name) => join(root, name)));
}

export function findBrowser(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
): string {
  const named = env[BROWSER_ENV]?.trim();
  if (named) {
    if (exists(named)) return named;
    throw new Error(`${BROWSER_ENV} nennt keinen vorhandenen Browser.`);
  }
  const found = candidates(env, platform).find(exists);
  if (found) return found;
  throw new Error(`Für das Bild braucht das CLI Chrome, Edge oder Chromium auf diesem Rechner. Liegt der Browser an einem anderen Ort, den Pfad in ${BROWSER_ENV} angeben.`);
}

/** One page of the browser; `send` and `on` speak to this page only. */
export type BrowserPage = {
  send(method: string, params?: Json): Promise<Json>;
  on(method: string, listener: (params: Json) => void): void;
};

export type LocalBrowser = { page(): Promise<BrowserPage>; close(): Promise<void> };

const START_LIMIT_MS = 30_000;
const CALL_LIMIT_MS = 60_000;

/** Starts the browser without a window, with an empty profile of its own that is removed on close. */
export async function openBrowser(path: string = findBrowser(), extra: readonly string[] = []): Promise<LocalBrowser> {
  const profile = mkdtempSync(join(tmpdir(), "comvenio-bild-"));
  const child: ChildProcess = spawn(path, [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--disable-background-networking",
    "--disable-component-update", "--hide-scrollbars", "--mute-audio", "--force-color-profile=srgb", ...extra, "about:blank",
  ], { stdio: "ignore", windowsHide: true });
  let ended = false;
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => { ended = true; resolve(); });
    child.once("error", () => { ended = true; resolve(); });
  });
  let socket: WebSocket | null = null;
  // Ctrl+C ends the browser and its profile with the command.
  const onInterrupt = () => { void close().finally(() => process.exit(130)); };
  process.once("SIGINT", onInterrupt);
  const close = async (): Promise<void> => {
    process.removeListener("SIGINT", onInterrupt);
    if (!ended) {
      try { socket?.send(JSON.stringify({ id: 1_000_000_000, method: "Browser.close" })); } catch { /* the connection is gone */ }
      // Edge stays a while after it closed its window.
      await Promise.race([exited, Bun.sleep(1_500)]);
      if (!ended) child.kill();
      await Promise.race([exited, Bun.sleep(5_000)]);
    }
    socket?.close();
    // The browser lets go of its files a moment after it ended.
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // An empty profile left in the temporary folder is no reason to fail the picture.
    }
  };

  try {
    const portFile = join(profile, "DevToolsActivePort");
    const startBy = Date.now() + START_LIMIT_MS;
    let address: string[] = [];
    while (address.length < 2) {
      if (ended) throw new Error("Der Browser ließ sich nicht starten.");
      if (Date.now() > startBy) throw new Error("Der Browser hat nicht rechtzeitig geantwortet.");
      await Bun.sleep(50);
      if (existsSync(portFile)) address = readFileSync(portFile, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
    }
    const connection = new WebSocket(`ws://127.0.0.1:${address[0]}${address[1]}`);
    socket = connection;
    await new Promise<void>((resolve, reject) => {
      connection.addEventListener("open", () => resolve(), { once: true });
      connection.addEventListener("error", () => reject(new Error("Der Browser ließ sich nicht ansprechen.")), { once: true });
    });

    let next = 0;
    const waiting = new Map<number, { resolve: (value: Json) => void; reject: (error: Error) => void }>();
    const listeners: Array<{ session: string; method: string; listener: (params: Json) => void }> = [];
    connection.addEventListener("message", (message) => {
      const data = JSON.parse(String(message.data)) as { id?: number; method?: string; params?: Json; result?: Json; error?: { message?: string }; sessionId?: string };
      if (data.id !== undefined) {
        const call = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.error) call?.reject(new Error(data.error.message ?? "DevTools"));
        else call?.resolve(data.result ?? {});
        return;
      }
      for (const entry of listeners) if (entry.session === data.sessionId && entry.method === data.method) entry.listener(data.params ?? {});
    });
    connection.addEventListener("close", () => {
      for (const call of waiting.values()) call.reject(new Error("Der Browser wurde beendet."));
      waiting.clear();
    });
    const send = (method: string, params: Json = {}, sessionId?: string) => new Promise<Json>((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error("Der Browser hat nicht rechtzeitig geantwortet.")); }, CALL_LIMIT_MS);
      waiting.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      connection.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    return {
      close,
      async page() {
        const { targetId } = await send("Target.createTarget", { url: "about:blank" });
        const session = String((await send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
        return {
          send: (method, params) => send(method, params, session),
          on: (method, listener) => { listeners.push({ session, method, listener }); },
        };
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Evaluates an expression in the page and returns its JSON value. */
export async function evaluate<T>(page: BrowserPage, expression: string): Promise<T> {
  const answer = await page.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (answer.exceptionDetails) throw new Error("Die Seite hat nicht wie erwartet geantwortet.");
  return (answer.result as Json).value as T;
}

export type Rect = { x: number; y: number; width: number; height: number };

/** The part of the page as PNG. */
export async function screenshot(page: BrowserPage, clip: Rect): Promise<Uint8Array> {
  const answer = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 }, captureBeyondViewport: true });
  return new Uint8Array(Buffer.from(String(answer.data), "base64"));
}
