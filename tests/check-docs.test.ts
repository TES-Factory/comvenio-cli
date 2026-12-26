import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { REGISTERED_EXECUTORS } from "../apps/mcp-server/src/jobs/registered.ts";
import { loadActionInventory, notOffered, type InventoryAction } from "../scripts/action-inventory.ts";
import { checkDocs, FACHWISSEN_DOMAINS, FACHWISSEN_SECTIONS, generateDocs } from "../scripts/docs-lib.ts";

// A tiny connector catalog: the generated section lists these actions.
const INVENTORY: InventoryAction[] = [
  { action_id: "cai.team.01.list", domain: "team", operations: [{ operation: "list", risk: "read", scopes: ["club.read"] }] },
];

const roots: string[] = [];

function write(root: string, path: string, content: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function topic(lang: "de" | "en", extra = "", omit?: string): string {
  const sections = lang === "de"
    ? ["Wozu", "Voraussetzungen und Rechte", "Abläufe", "Beispiele", "Befehle und Actions", "Fehler"]
    : ["Purpose", "Requirements and permissions", "Workflows", "Examples", "Commands and actions", "Errors"];
  const body = sections.filter((section) => section !== omit).map((section) =>
    section === "Befehle und Actions" || section === "Commands and actions"
      ? `## ${section}\n\n<!-- gen:docs befehle -->\n<!-- /gen:docs -->\n`
      : `## ${section}\n\nText.${extra}\n`).join("\n");
  return `---\nid: teams\nkategorie: thema\ndomaenen: [team]\nstichwoerter: [team]\n---\n\n# Teams\n\n${body}`;
}

function errorArticle(lang: "de" | "en"): string {
  const sections = lang === "de" ? ["Bedeutung", "Typische Ursachen", "Lösung"] : ["Meaning", "Typical causes", "Solution"];
  return `---\nid: fehler/not-found\nkategorie: fehler\nstichwoerter: [x]\n---\n\n# NOT_FOUND\n\n${
    sections.map((section) => `## ${section}\n\nText.\n`).join("\n")}`;
}

/**
 * A hub article (comvenio-cli-doku 07): the topic sections plus "Begriffe und
 * Zusammenhänge" and "Häufige Fragen" with `faqs` question/answer pairs,
 * placed after "Beispiele"; `omit` drops one section.
 */
function hubTopic(lang: "de" | "en", faqs = 3, omit?: string): string {
  const [begriffe, fragen] = FACHWISSEN_SECTIONS[lang];
  const sections = lang === "de"
    ? ["Wozu", "Voraussetzungen und Rechte", "Abläufe", "Beispiele", begriffe!, fragen!, "Befehle und Actions", "Fehler"]
    : ["Purpose", "Requirements and permissions", "Workflows", "Examples", begriffe!, fragen!, "Commands and actions", "Errors"];
  const body = sections.filter((section) => section !== omit).map((section) => {
    if (section === "Befehle und Actions" || section === "Commands and actions") {
      return `## ${section}\n\n<!-- gen:docs befehle -->\n<!-- /gen:docs -->\n`;
    }
    if (section === fragen) {
      return `## ${section}\n\n${Array.from({ length: faqs }, (_, index) => `**Frage ${index + 1}?**\nAntwort.\n`).join("\n")}`;
    }
    return `## ${section}\n\nText.\n`;
  }).join("\n");
  return `---\nid: finanzen\nkategorie: thema\ndomaenen: [finance]\nstichwoerter: [finanzen]\n---\n\n# Finanzen\n\n${body}`;
}

/** A complete, valid documentation tree; each test breaks exactly one thing. */
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "check-docs-"));
  roots.push(root);
  write(root, "src/coverage/domains.json", JSON.stringify({
    domains: [{ id: "team", status: "covered", actions: ["team list"], docs: ["docs/teams.md"] }],
  }));
  write(root, "src/schema/team.json", "{}");
  write(root, "src/commands/team.ts", 'cli.command("team <verb>", "Teams");');
  write(root, "docs/fehler/katalog.json", JSON.stringify({
    NOT_FOUND: { de: { message: "x" }, en: { message: "x" }, help: "fehler/not-found" },
  }));
  write(root, "docs/teams.md", topic("de"));
  write(root, "docs/en/teams.md", topic("en"));
  write(root, "docs/fehler/not-found.md", errorArticle("de"));
  write(root, "docs/en/fehler/not-found.md", errorArticle("en"));
  for (const [path, content] of generateDocs(root, INVENTORY)) write(root, path, content);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("check:docs (02-inhalte-und-pruefung)", () => {
  test("a complete tree has no findings", () => {
    expect(checkDocs(fixture(), INVENTORY)).toEqual([]);
  });

  test("TC-02: an error code without article fails", () => {
    const root = fixture();
    write(root, "docs/fehler/katalog.json", JSON.stringify({
      NOT_FOUND: { de: { message: "x" }, en: { message: "x" }, help: "fehler/not-found" },
      RATE_LIMITED: { de: { message: "x" }, en: { message: "x" }, help: "fehler/rate-limited" },
    }));
    const reasons = checkDocs(root, INVENTORY).map((finding) => finding.reason);
    expect(reasons).toContain("Fehlercode ohne Artikel (de): RATE_LIMITED");
    expect(reasons).toContain("Fehlercode ohne Artikel (en): RATE_LIMITED");
  });

  test("TC-03: an article without English version fails", () => {
    const root = fixture();
    rmSync(join(root, "docs/en/teams.md"));
    expect(checkDocs(root, INVENTORY)).toContainEqual({ file: "docs/teams.md", reason: "Sprachfassung fehlt: docs/en/teams.md" });
  });

  test("TC-04: a missing required section is named", () => {
    const root = fixture();
    write(root, "docs/teams.md", topic("de", "", "Beispiele"));
    expect(checkDocs(root, INVENTORY)).toContainEqual({ file: "docs/teams.md", reason: "Pflichtabschnitt fehlt: Beispiele" });
  });

  test("TC-05: source paths, service names, internal tools and real IDs fail", () => {
    for (const bad of [
      " Siehe src/commands/team.ts.",
      " Der club-service antwortet.",
      " Läuft auf railway.",
      " Mit rts prüfen.",
      " Verein 0ec34e70-999a-47c4-a1b1-bdb293110fa5.",
    ]) {
      const root = fixture();
      write(root, "docs/teams.md", topic("de", bad));
      for (const [path, content] of generateDocs(root, INVENTORY)) write(root, path, content);
      expect(checkDocs(root, INVENTORY).some((finding) => finding.reason.startsWith("Verbotener Inhalt")), bad).toBe(true);
    }
  });

  test("TC-05: placeholder IDs are allowed", () => {
    const root = fixture();
    write(root, "docs/teams.md", topic("de", " Verein 11111111-1111-4111-8111-111111111111."));
    for (const [path, content] of generateDocs(root, INVENTORY)) write(root, path, content);
    expect(checkDocs(root, INVENTORY)).toEqual([]);
  });

  test("TC-06: a generated section that differs from the connector catalog fails, gen:docs repairs it", () => {
    const root = fixture();
    const changed: InventoryAction[] = [...INVENTORY,
      { action_id: "cai.team.02.create", domain: "team", operations: [{ operation: "create", risk: "critical_write", scopes: ["club.write"] }] }];
    expect(checkDocs(root, changed)).toContainEqual({ file: "docs/teams.md", reason: "Erzeugter Stand veraltet — bun run gen:docs" });
    for (const [path, content] of generateDocs(root, changed)) write(root, path, content);
    expect(checkDocs(root, changed)).toEqual([]);
    expect(generateDocs(root, changed).size).toBeGreaterThan(0);
  });

  test("the generated section lists the actions, and a domain without action says so", () => {
    const root = fixture();
    const written = readFileSync(join(root, "docs/teams.md"), "utf8");
    expect(written).toContain("`cai.team.01.list` — list (lesen)");
    expect(written).not.toContain("comvenio team list");
    expect(generateDocs(root, []).get("docs/teams.md")).toContain("Noch keine Action");
  });

  test("an action nobody can call yet is marked, and no article may send the reader there (B-2026-12-22-27-193)", () => {
    const root = fixture();
    const upload = { operation: "add", risk: "reversible_write", scopes: ["files.write"], offered: false };
    const closed: InventoryAction[] = [...INVENTORY,
      { action_id: "cai.team.08.import", domain: "team", operations: [upload] },
      { action_id: "cai.team.09.files", domain: "team", operations: [{ operation: "list", risk: "read", scopes: ["files.read"], offered: true }, upload] }];
    for (const [path, content] of generateDocs(root, closed)) write(root, path, content);
    const written = readFileSync(join(root, "docs/teams.md"), "utf8");
    expect(written).toContain("- `cai.team.08.import` — add (ändern) · Scopes: `files.write` · **noch nicht angeboten**\n");
    expect(written).toContain("`files.write` · `add` **noch nicht angeboten**\n");
    expect(readFileSync(join(root, "docs/en/teams.md"), "utf8")).toContain("**not offered yet**");
    expect(checkDocs(root, closed)).toEqual([]);

    write(root, "docs/teams.md", written.replace("Text.", "Rufe `cai.team.08.import` auf."));
    expect(checkDocs(root, closed).map((finding) => finding.reason)).toEqual(["Action wird noch nicht angeboten: cai.team.08.import"]);
    write(root, "docs/teams.md", written.replace("Text.", "Der Import (`cai.team.08.import`) wird noch nicht angeboten."));
    expect(checkDocs(root, closed)).toEqual([]);
  });

  test("the real inventory: a job is offered exactly when an executor is registered", async () => {
    const inventory = await loadActionInventory(join(import.meta.dir, ".."));
    const byId = new Map(inventory.map((action) => [action.action_id, action]));
    for (const executor of REGISTERED_EXECUTORS) expect(notOffered(byId.get(executor.action_id)!), executor.action_id).toEqual([]);
    expect(notOffered(byId.get("cai.verify.04.homepage")!).map((operation) => operation.operation)).toEqual(["live", "preview"]);
    expect(notOffered(byId.get("cai.meeting.11.attachment_list_add_remove")!).map((operation) => operation.operation)).toEqual(["add"]);
  });

  test("an action domain that no article claims fails; seasonal teams belong to team", () => {
    const root = fixture();
    const orphan: InventoryAction[] = [...INVENTORY,
      { action_id: "cai.ghost.01.list", domain: "ghost", operations: [{ operation: "list", risk: "read", scopes: ["club.read"] }] }];
    expect(checkDocs(root, orphan)).toContainEqual({ file: "scripts/docs-lib.ts", reason: "Actions ohne Artikel: ghost" });
    const seasonal: InventoryAction[] = [...INVENTORY,
      { action_id: "cai.teams.01.list", domain: "teams", operations: [{ operation: "list", risk: "read", scopes: ["club.read"] }] }];
    for (const [path, content] of generateDocs(root, seasonal)) write(root, path, content);
    expect(checkDocs(root, seasonal)).toEqual([]);
    expect(readFileSync(join(root, "docs/teams.md"), "utf8")).toContain("`cai.teams.01.list`");
  });

  test("device tokens are forbidden in customer texts (Tom 2026-09-28)", () => {
    const root = fixture();
    write(root, "docs/teams.md", topic("de", " Anmeldung mit Geräte-Token."));
    for (const [path, content] of generateDocs(root, INVENTORY)) write(root, path, content);
    expect(checkDocs(root, INVENTORY).some((finding) => finding.reason === "Verbotener Inhalt (Geräte-Token)")).toBe(true);
  });

  test("a start marker without end marker fails", () => {
    const root = fixture();
    write(root, "docs/teams.md", topic("de").replace("<!-- /gen:docs -->", ""));
    expect(checkDocs(root, INVENTORY).some((finding) => finding.reason.startsWith("Erzeugter Abschnitt fehlt"))).toBe(true);
  });

  test("an unknown kategorie or diverging language versions fail", () => {
    const root = fixture();
    write(root, "docs/en/teams.md", topic("en").replace("kategorie: thema", "kategorie: archiv"));
    const reasons = checkDocs(root, INVENTORY).map((finding) => finding.reason);
    expect(reasons).toContain("Unbekannte kategorie: archiv");
    expect(reasons).toContain("Sprachfassungen weichen ab (kategorie): docs/en/teams.md");
  });

  test("TC-05: forbidden content in the frontmatter and HTTP routes fail, self-service does not", () => {
    const root = fixture();
    write(root, "docs/teams.md", topic("de").replace("stichwoerter: [team]", "stichwoerter: [src/commands/team.ts]"));
    for (const [path, content] of generateDocs(root, INVENTORY)) write(root, path, content);
    expect(checkDocs(root, INVENTORY).some((finding) => finding.reason === "Verbotener Inhalt (Quellpfad)")).toBe(true);

    const route = fixture();
    write(route, "docs/teams.md", topic("de", " Intern GET /member/teams."));
    for (const [path, content] of generateDocs(route, INVENTORY)) write(route, path, content);
    expect(checkDocs(route, INVENTORY).some((finding) => finding.reason === "Verbotener Inhalt (HTTP-Route)")).toBe(true);

    const selfService = fixture();
    write(selfService, "docs/teams.md", topic("de", " Das Self-Service-Portal und self-service helfen."));
    for (const [path, content] of generateDocs(selfService, INVENTORY)) write(selfService, path, content);
    expect(checkDocs(selfService, INVENTORY)).toEqual([]);
  });

  test("TC-05: a real UUID with a repeated prefix is still found", () => {
    const root = fixture();
    write(root, "docs/teams.md", topic("de", " Verein 00000000-4c2a-4b1d-9e3f-7a6b5c4d3e2f."));
    for (const [path, content] of generateDocs(root, INVENTORY)) write(root, path, content);
    expect(checkDocs(root, INVENTORY).some((finding) => finding.reason === "Verbotener Inhalt (echte Kennung (UUID))")).toBe(true);
  });

  describe("Begriffe und Häufige Fragen (comvenio-cli-doku 07)", () => {
    function withHub(de: string, en = hubTopic("en")): string {
      const root = fixture();
      write(root, "docs/finanzen.md", de);
      write(root, "docs/en/finanzen.md", en);
      for (const [path, content] of generateDocs(root, INVENTORY)) write(root, path, content);
      return root;
    }

    test("TC-01: the template names both sections in German and English", () => {
      const vorlage = readFileSync(join(import.meta.dir, "../docs/_vorlage.md"), "utf8");
      for (const section of [...FACHWISSEN_SECTIONS.de, ...FACHWISSEN_SECTIONS.en]) expect(vorlage).toContain(section);
      expect(FACHWISSEN_SECTIONS).toEqual({
        de: ["Begriffe und Zusammenhänge", "Häufige Fragen"],
        en: ["Concepts and how they connect", "Frequently asked questions"],
      });
    });

    test("a complete hub article has no findings", () => {
      expect(checkDocs(withHub(hubTopic("de")), INVENTORY)).toEqual([]);
    });

    test("TC-02: a hub article without Häufige Fragen is a required-section finding", () => {
      const findings = checkDocs(withHub(hubTopic("de", 3, "Häufige Fragen")), INVENTORY);
      expect(findings).toContainEqual({ file: "docs/finanzen.md", reason: "Pflichtabschnitt fehlt: Häufige Fragen" });
    });

    test("TC-02: the English version is checked with its own headings", () => {
      const findings = checkDocs(withHub(hubTopic("de"), hubTopic("en", 3, "Concepts and how they connect")), INVENTORY);
      expect(findings).toContainEqual({ file: "docs/en/finanzen.md", reason: "Pflichtabschnitt fehlt: Concepts and how they connect" });
    });

    test("TC-06: fewer than three question/answer pairs fail", () => {
      const findings = checkDocs(withHub(hubTopic("de", 2)), INVENTORY);
      expect(findings).toContainEqual({ file: "docs/finanzen.md", reason: "Häufige Fragen nennen nur 2 statt 3 Frage-Antwort-Paare" });
    });

    test("TC-04: other topic articles, homepage included, do not need the sections", () => {
      expect([...FACHWISSEN_DOMAINS].sort()).toEqual(["event", "finance", "meeting", "tournament"]);
      expect(FACHWISSEN_DOMAINS.has("homepage")).toBe(false);
      // The base fixture's team article has neither section and stays clean.
      expect(checkDocs(fixture(), INVENTORY)).toEqual([]);
    });
  });

  test("the index lists both languages and the error articles", () => {
    const root = fixture();
    const index = JSON.parse(generateDocs(root, INVENTORY).get("docs/index.json")!) as {
      artikel: Array<{ id: string; kategorie: string; pfad: { de: string; en: string } }>;
    };
    expect(index.artikel.map((entry) => entry.id)).toEqual(["fehler/not-found", "teams"]);
    expect(index.artikel[1]!.pfad).toEqual({ de: "docs/teams.md", en: "docs/en/teams.md" });
  });
});
