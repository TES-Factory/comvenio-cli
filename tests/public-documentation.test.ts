import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadActionInventory, notOffered } from "../scripts/action-inventory.ts";
import { CLASSIC_COMMANDS, REMOVED_COMMANDS } from "../src/commands/removed.ts";

const repositoryRoot = resolve(import.meta.dir, "..");
const publicTextGlobs = [
  "AGENTS.md",
  "README.md",
  "docs/**/*.md",
  "src/**/*.ts",
  "apps/**/*.md",
  "packages/**/*.md",
  "integrations/**/*.{md,json,yaml,yml}",
] as const;

const personalNamePatterns = [
  new RegExp(`\\b${"To" + "m"}\\b`, "i"),
  new RegExp(`\\b${"Tho" + "mas"}\\b`, "i"),
] as const;

describe("public documentation professionalism", () => {
  test("contains no person-specific developer instructions or attributions", async () => {
    const findings: string[] = [];

    for (const pattern of publicTextGlobs) {
      const glob = new Bun.Glob(pattern);
      for await (const relativePath of glob.scan({ cwd: repositoryRoot, onlyFiles: true })) {
        const content = readFileSync(resolve(repositoryRoot, relativePath), "utf8");
        if (personalNamePatterns.some((namePattern) => namePattern.test(content))) {
          findings.push(relativePath.replaceAll("\\", "/"));
        }
      }
    }

    expect(findings).toEqual([]);
  });
});

// The first two files a person and an agent read (B-2026-12-22-18-243): they explained commands that no longer exist.
describe("README.md and AGENTS.md follow the command surface", () => {
  const entryFiles = ["README.md", "AGENTS.md"] as const;
  const read = (file: string) => readFileSync(resolve(repositoryRoot, file), "utf8");

  test("use no command the CLI no longer carries", () => {
    const gone = [...CLASSIC_COMMANDS, ...Object.keys(REMOVED_COMMANDS)].join("|");
    // As a call („comvenio news list“) and as a short form in backticks („`news preview`“).
    const call = new RegExp(`comvenio (?:${gone})(?![\\w-])|\`(?:${gone}) [a-z][^\`]*\``, "gu");
    const allowed = /gibt es im CLI nicht\n?\s*mehr/u;
    const findings = entryFiles.flatMap((file) => read(file).split(/\n(?=\n|#)/u)
      .filter((paragraph) => !allowed.test(paragraph))
      .flatMap((paragraph) => [...paragraph.matchAll(call)].map((match) => `${file}: ${match[0]}`)));
    expect(findings).toEqual([]);
  });

  test("name only actions that are offered and articles that exist", async () => {
    // From the registry itself: an article also names an action to say that nobody can call it yet (B-2026-12-25-15-09).
    const offered = (await loadActionInventory(repositoryRoot))
      .filter((action) => notOffered(action).length < action.operations.length).map((action) => action.action_id);
    expect(offered).toContain("cai.event.01.list");
    const findings = entryFiles.flatMap((file) => {
      const text = read(file);
      const actions = [...text.matchAll(/cai\.[a-z-]+\.\d+[a-z0-9_.]*[a-z0-9]/gu)].map((match) => match[0])
        .filter((id) => !offered.some((action) => action === id || (/\d$/u.test(id) && action.startsWith(`${id}.`))));
      const articles = [...text.matchAll(/docs\/[\w./-]+\.md/gu)].map((match) => match[0])
        .filter((path) => !existsSync(resolve(repositoryRoot, path)));
      return [...actions, ...articles].map((missing) => `${file}: ${missing}`);
    });
    expect(findings).toEqual([]);
  });
});
