#!/usr/bin/env bun
/**
 * Which refusals of the marketing-service can the cai.advertising.* actions meet (contract advertising-portal v2)?
 *
 * Reads the Python source of a commit (never the working tree), starts at the routes these actions write to or read
 * from and follows every function a function names. The result is a fixed list with its origin; the contract test
 * platform-advertising.contract.test.ts compares it with the reasons of the connector and needs no other repository.
 * Run it again when the service has a new version:
 *
 *   bun run scripts/advertising-service-codes.ts <path of marketing-service> <commit>           writes the list
 *   bun run scripts/advertising-service-codes.ts <path of marketing-service> <commit> --check   only compares
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { K7_ACTION_DEFINITIONS } from "../apps/mcp-server/src/tools/identity-club-member-team-role/definitions.ts";

const TARGET = resolve(import.meta.dir, "../apps/mcp-server/tests/fixtures/advertising-service-codes.json");
const [root, commit, mode] = process.argv.slice(2);
if (!root || !commit) throw new Error("Usage: advertising-service-codes.ts <path of marketing-service> <commit> [--check]");

function git(...args: string[]): string {
  const run = Bun.spawnSync(["git", "-C", root!, ...args]);
  if (run.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${run.stderr.toString().trim()}`);
  return run.stdout.toString().replace(/\r\n/gu, "\n");
}

type Module = { functions: Map<string, string>; imports: Map<string, { module: string; name: string }>; routes: Map<string, string> };

function read(source: string): Module {
  const text = source.replace(/"""[\s\S]*?"""/gu, '""').replace(/(^|\s)#[^\n]*/gu, "$1");
  const functions = new Map<string, string>();
  // A function reaches to the next line that starts a statement of the module; `)` closes its own signature.
  for (const found of text.matchAll(/^(?:async )?def (\w+)[\s\S]*?(?=^[A-Za-z_@]|(?![\s\S]))/gmu)) functions.set(found[1]!, found[0].replace(/^[^\n(]*\(/u, "("));
  const imports: Module["imports"] = new Map();
  for (const [, module, names] of text.matchAll(/from\s+(app[\w.]*)\s+import\s+(\([^)]*\)|[^\n]+)/gu)) {
    for (const entry of names!.replace(/[()]/gu, "").split(",").map((name) => name.trim()).filter(Boolean)) {
      const [name, alias] = entry.split(/\s+as\s+/u);
      imports.set(alias ?? name!, { module: module!, name: name! });
    }
  }
  const prefix = /APIRouter\([^)]*prefix="([^"]*)"/u.exec(text)?.[1] ?? "";
  const routes = new Map<string, string>();
  for (const [, method, path, name] of text.matchAll(/^@router\.(get|post|patch|put|delete)\(\s*"([^"]*)"[\s\S]*?^(?:async )?def (\w+)/gmu)) {
    routes.set(`${method!.toUpperCase()} ${prefix}${path}`, name!);
  }
  return { functions, imports, routes };
}

/** The two helpers that build every coded refusal; their calls are read, not their own body. */
const HELPERS = "app.utils.api_errors";
const codesIn = (text: string) =>
  [...text.matchAll(/\b(conflict|invalid)\(\s*"(\w+)"/gu)].map((found) => `${found[1] === "conflict" ? 409 : 422} ${found[2]}`);

const sha = git("rev-parse", `${commit}^{commit}`).trim();
const modules = new Map<string, Module>();
for (const file of git("ls-tree", "-r", "--name-only", sha, "app").trim().split("\n").filter((name) => name.endsWith(".py"))) {
  modules.set(file.replace(/(?:\/__init__)?\.py$/u, "").replaceAll("/", "."), read(git("show", `${sha}:${file}`)));
}

/** The source of a function and of everything it names, across the modules of the service. */
function reachable(module: string, name: string, seen = new Map<string, string>()): Map<string, string> {
  const key = `${module}.${name}`;
  const own = modules.get(module);
  const body = own?.functions.get(name);
  if (!own || body === undefined || module === HELPERS || seen.has(key)) return seen;
  seen.set(key, body);
  for (const [, object, attribute] of body.matchAll(/\b([A-Za-z_]\w*)(?:\.(\w+))?/gu)) {
    if (own.functions.has(object!)) reachable(module, object!, seen);
    const from = own.imports.get(object!);
    if (!from) continue;
    reachable(from.module, from.name, seen);
    if (attribute) reachable(`${from.module}.${from.name}`, attribute, seen);
  }
  return seen;
}

const codes: Record<string, string[]> = {};
const texts = new Set<string>();
const missing = new Set<string>();
const used = Object.values(K7_ACTION_DEFINITIONS).filter((definition) => definition.domain === "advertising").flatMap((definition) => definition.backend_routes);
for (const route of [...new Set(used.map((entry) => `${entry.method} ${entry.normalized_path_template}`))].sort()) {
  const [module, own] = [...modules].find(([, entry]) => entry.routes.has(route)) ?? [];
  if (!module || !own) throw new Error(`${route} is not a route of the service at ${sha}`);
  const body = [...reachable(module, own.routes.get(route)!).values()].join("\n");
  const coded = codesIn(body);
  const said = [...body.matchAll(/HTTPException\(\s*status_code=(?:status\.HTTP_)?(\d+)\w*,\s*detail=(?:"([^"]*)"|([^,\n]+))/gu)].map((found) => `${found[1]} ${found[2] ?? `(${found[3]!.trim()})`}`);
  // Whatever is raised in a form this reader does not know must not disappear.
  const raised = (body.match(/\bHTTPException\(/gu) ?? []).length + (body.match(/\b(?:conflict|invalid|gone)\(/gu) ?? []).length;
  if (raised !== coded.length + said.length) throw new Error(`${route}: ${raised} refusals, read ${coded.length + said.length}`);
  codes[route] = [...new Set(coded)].sort();
  for (const text of said) texts.add(text);
  if (codes[route]!.includes("422 campaign_incomplete")) {
    for (const [, part] of body.matchAll(/"(creative\.\w+)"/gu)) missing.add(part!);
    for (const [, part] of body.matchAll(/\bmissing\.append\("(\w+)"\)/gu)) missing.add(part!);
  }
}

const met = new Set(Object.values(codes).flat());
const others = new Set([...modules.values()].flatMap((module) => [...module.functions.values()].flatMap(codesIn)).filter((code) => !met.has(code)));

const list = `${JSON.stringify({
  source: "marketing-service, routes of the cai.advertising.* actions", commit: sha, made_by: "scripts/advertising-service-codes.ts",
  codes, campaign_incomplete_missing: [...missing].sort(), texts: [...texts].sort(), codes_no_action_meets: [...others].sort(),
}, null, 2)}\n`;
if (mode === "--check") {
  const { commit: _old, ...stored } = JSON.parse(readFileSync(TARGET, "utf8"));
  const { commit: _new, ...now } = JSON.parse(list);
  if (JSON.stringify(stored) !== JSON.stringify(now)) {
    console.error(`The refusals of the service at ${sha} differ from the stored list.\n${list}`);
    process.exit(1);
  }
  console.log(`The stored list fits the service at ${sha}.`);
} else {
  writeFileSync(TARGET, list);
  console.log(list);
}
