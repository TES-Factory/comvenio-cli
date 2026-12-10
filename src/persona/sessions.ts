// Running web-login sessions by name, for `comvenio persona web-logout`. The file names process,
// persona and the loopback CDP port; it holds no secret and no token.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { stateHome } from "../auth.ts";

export type PersonaSession = {
  pid: number;
  persona: string;
  cdp_port: number;
  /** The id of this browser instance in its CDP address; a later browser on the port has another. */
  browser_id: string;
  app_url: string;
  started_at: string;
};

export interface SessionRegistry {
  read(): Record<string, PersonaSession>;
  put(name: string, session: PersonaSession): void;
  remove(name: string): void;
}

export const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/u;

export function fileSessions(path: string = join(stateHome(), ".comvenio-cli-persona-sessions.json")): SessionRegistry {
  const read = (): Record<string, PersonaSession> => {
    if (!existsSync(path)) return {};
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, PersonaSession>;
      return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    } catch {
      return {};
    }
  };
  const write = (value: Record<string, PersonaSession>) => {
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
    try {
      renameSync(temp, path);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  };
  return {
    read,
    put(name, session) {
      write({ ...read(), [name]: session });
    },
    remove(name) {
      const all = read();
      delete all[name];
      write(all);
    },
  };
}

export function memorySessions(): SessionRegistry {
  let all: Record<string, PersonaSession> = {};
  return {
    read: () => ({ ...all }),
    put: (name, session) => { all = { ...all, [name]: session }; },
    remove: (name) => { const next = { ...all }; delete next[name]; all = next; },
  };
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
