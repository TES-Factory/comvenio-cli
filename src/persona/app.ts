// The web app for `comvenio persona web-login` (contract dev-personas-kennwort v1 § 4.3): the CLI
// starts Vite itself from the given work tree, with a cleaned environment. The Vite dev proxy
// runs in the Node process outside the browser's network block; its only target is
// UTILS_SERVICE_URL (else 127.0.0.1:8015). A work tree whose .env files point it elsewhere is
// refused before anything starts.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { PersonaError } from "./errors.ts";

// The files Vite reads in development mode, in rising priority.
export const VITE_ENV_FILES = [".env", ".env.local", ".env.development", ".env.development.local"] as const;

/** Values of one key in a dotenv text (every occurrence; the last one wins in Vite). */
export function dotenvValues(text: string, key: string): string[] {
  const values: string[] = [];
  for (const raw of text.split(/\r?\n/u)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/u.exec(raw);
    if (!match || match[1] !== key) continue;
    let value = match[2]!.trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'" || quote === "`") && value.lastIndexOf(quote) > 0) {
      value = value.slice(1, value.lastIndexOf(quote));
    } else {
      value = value.replace(/\s+#.*$/u, "").trim();
    }
    values.push(value);
  }
  return values;
}

/** An empty value falls back to the loopback default; anything not plainly loopback is refused. */
export function loopbackTarget(value: string): boolean {
  if (value === "") return true;
  // Variable expansion could resolve to anything: not plainly loopback.
  if (value.includes("$")) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return host === "localhost" || host === "[::1]" || /^127(?:\.\d{1,3}){3}$/u.test(host);
}

/** Checks the work tree and returns the Vite entry point. */
export function checkApp(dir: string): { root: string; vite: string } {
  const root = resolve(dir);
  const vite = join(root, "node_modules", "vite", "bin", "vite.js");
  try {
    if (!statSync(root).isDirectory() || !existsSync(join(root, "package.json")) || !existsSync(vite)) {
      throw new Error("invalid");
    }
  } catch {
    throw new PersonaError("PERSONA_APP_INVALID");
  }
  for (const file of VITE_ENV_FILES) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      throw new PersonaError("PERSONA_APP_NOT_DEV");
    }
    if (dotenvValues(text, "UTILS_SERVICE_URL").some((value) => !loopbackTarget(value))) {
      throw new PersonaError("PERSONA_APP_NOT_DEV");
    }
  }
  return { root, vite };
}

// What a child process of web-login keeps from the environment. Everything else goes: service
// URLs and VITE_* (Vite would prefer them to the .env files), NODE_OPTIONS (could load code),
// DEBUG and PWDEBUG (§ 4.4), sign-in variables of the CLI.
const KEPT = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "SYSTEMDRIVE", "TEMP", "TMP", "TMPDIR", "HOME",
  "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES",
  "PROGRAMFILES(X86)", "COMMONPROGRAMFILES", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS",
  "LANG", "XDG_RUNTIME_DIR", "XDG_CACHE_HOME", "DISPLAY", "WAYLAND_DISPLAY", "PLAYWRIGHT_BROWSERS_PATH",
]);

export function cleanEnvironment(env: Record<string, string | undefined>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && KEPT.has(name.toUpperCase())) clean[name] = value;
  }
  return clean;
}
