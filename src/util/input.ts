// The --input value of `action call|confirm` and `finance run` in one of three forms:
//   '{…}'      JSON text (the original form),
//   @<path>    a UTF-8 JSON file — for inputs beyond the command-line limit
//              (about 32 KB on Windows, e.g. a whole homepage for cai.homepage.02.apply),
//   @-         standard input, e.g. `… | comvenio action call <id> --input @-` (as in curl);
//              `--input=-` means the same. A bare `--input -` never arrives: the option
//              parser takes the lone "-" for a missing value.
// No JSON text starts with "@", and "-" alone is no JSON object, so the forms never overlap.
import { existsSync, readFileSync } from "node:fs";

export type InputSource = {
  /** Reads standard input completely; injectable for tests. */
  readStdin?: () => string;
  /** Reads a file as UTF-8; injectable for tests. */
  readFile?: (path: string) => string;
  /** Checks a path; injectable for tests. */
  exists?: (path: string) => boolean;
};

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Where the JSON came from, for the error messages. */
function istStdin(raw: string): boolean {
  return raw === "@-" || raw === "-";
}

function origin(raw: string): string {
  if (istStdin(raw)) return "der Standardeingabe";
  if (raw.startsWith("@")) return `der Datei ${raw.slice(1)}`;
  return "--input";
}

/** The raw JSON text behind an --input value, read from a file or stdin if asked for. */
export function inputText(raw: string, source: InputSource = {}): string {
  if (istStdin(raw)) {
    const text = (source.readStdin ?? (() => readFileSync(0, "utf8")))();
    if (text.trim().length === 0) {
      throw new Error("--input @-: Die Standardeingabe ist leer.");
    }
    return stripBom(text);
  }
  if (raw.startsWith("@")) {
    const path = raw.slice(1);
    if (path.length === 0) {
      throw new Error("--input @ braucht einen Dateipfad, z. B. --input @eingabe.json.");
    }
    if (!(source.exists ?? existsSync)(path)) {
      throw new Error(`--input: Datei nicht gefunden: ${path}`);
    }
    try {
      return stripBom((source.readFile ?? ((p: string) => readFileSync(p, "utf8")))(path));
    } catch (err) {
      throw new Error(`--input: Datei konnte nicht gelesen werden: ${(err as Error).message}`);
    }
  }
  return raw;
}

/**
 * The --input value as a JSON object, or `undefined` when the option is absent.
 * Throws a plain Error naming the source when the text is no JSON or no object.
 */
export function readInputObject(raw: string | undefined, source: InputSource = {}): Record<string, unknown> | undefined {
  if (raw === undefined || raw === "") return undefined;
  const text = inputText(raw, source);
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    throw new Error(`Die Eingabe aus ${origin(raw)} ist kein gültiges JSON.`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Die Eingabe aus ${origin(raw)} muss ein JSON-Objekt sein.`);
  }
  return value as Record<string, unknown>;
}

/** Help text shared by every --input option. */
export const INPUT_OPTION_HELP = "JSON-Objekt, @<datei> (UTF-8-JSON) oder @- (Standardeingabe)";
