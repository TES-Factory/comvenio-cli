// Where the simulation and test-run scripts keep their local data (state, logs, reports).
// Their data can show club data, so it never lies in this repository: the default is
// <local_root>/comvenio-cli/<name> of the product around this checkout (the nearest
// produkt.json above it). An environment variable per script overrides it. Without
// either, no place is declared and the script stops before it writes.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The local place for `name`, or "" when none is declared. Never throws, so importing a script stays safe. */
export function lokalOrt(name: string, envName: string): string {
  const fromEnv = process.env[envName];
  if (fromEnv) return fromEnv;
  let dir = import.meta.dir;
  for (;;) {
    const file = join(dir, "produkt.json");
    if (existsSync(file)) {
      try {
        const localRoot = (JSON.parse(readFileSync(file, "utf8")) as { local_root?: unknown }).local_root;
        return typeof localRoot === "string" && localRoot ? join(dir, localRoot, "comvenio-cli", name) : "";
      } catch {
        return "";
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return "";
    dir = parent;
  }
}

/** The place itself; stops with a message when none is declared. Call before the first write. */
export function brauchtOrt(dir: string, envName: string): string {
  if (!dir) throw new Error(`Kein Ort erklärt: ${envName} setzen oder local_root in produkt.json des Produkts eintragen.`);
  return dir;
}
