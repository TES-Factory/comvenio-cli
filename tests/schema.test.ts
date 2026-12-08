import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const schema = (name: string) =>
  JSON.parse(readFileSync(join(import.meta.dir, "..", "src", "schema", `${name}.json`), "utf8"));

describe("homepage schema", () => {
  const homepage = schema("homepage");
  test("supports managed galleries, selected downloads and mixed tickers", () => {
    expect(homepage.widgets.image_gallery.config).toContainEqual({ name: "source", values: ["club", "files", "event", "recent_events", "folder", "urls"] });
    expect(homepage.widgets.files.config).toContainEqual({ name: "file_ids" });
    for (const name of ["show_events", "show_news", "show_birthdays", "news_limit", "events_limit"]) {
      expect(homepage.widgets.ticker.config).toContainEqual({ name });
    }
  });

  test("supports inline event dates without a second event record", () => {
    const fields = homepage.widgets.event_highlight.config;
    expect(fields.find((field: { name: string }) => field.name === "layout").values).toContain("date");
    expect(fields).toContainEqual({ name: "date_format", values: ["full", "days", "month-year", "weekday-time", "time"] });
    expect(fields).toContainEqual({ name: "series_id" });
    expect(fields).toContainEqual({ name: "date_timezone" });
    expect(homepage.widgets.event_highlight.config_not_read_by_widget ?? []).not.toContain("date_format");
  });

  // BUG d1375112: event_hub_embed hands its whole widget to
  // SpecialEventPromoWidget, which reads cfg.event_id. The field is live.
  test("counts fields read by a widget the embed hands its config to", () => {
    expect(homepage.widgets.event_hub_embed.config).toContainEqual(expect.objectContaining({ name: "event_id" }));
    expect(homepage.widgets.event_hub_embed.config_not_read_by_widget ?? []).not.toContain("event_id");
  });

  test("mirrors all homepage vocabularies", () => {
    // 78 since community-hub 14: community_calendar, community_news, club_directory.
    expect(homepage.widget_count).toBe(78);
    expect(homepage.widget_kinds).toEqual(expect.arrayContaining(["heading", "text", "link"]));
    expect(homepage.slots_contract.slot_name.pattern).toBe("^[a-z0-9][a-z0-9-]{0,62}$");
    expect(homepage.widget_kinds).toContain("event_hub_embed");
    expect(homepage.widget_kinds).toContain("contact_form");
    expect(homepage.widget_kinds).toContain("legal_notice");
    expect(homepage.widgets.legal_notice.config).toContainEqual({ name: "club_name", required: true });
    expect(homepage.widgets.news.config).toContainEqual({
      name: "layout",
      values: ["editorial", "grid", "compact", "magazine"],
    });
    expect(homepage.widgets.news.config).toContainEqual({ name: "detail_label" });
    expect(homepage.widgets.fupa_widget.config).toContainEqual({ name: "widgetId", required: true });
    expect(homepage.widgets.fupa_widget.config).toContainEqual({ name: "hrefLabel" });
    expect(homepage.interaction_contract.required_public_widgets).toEqual([]);
    expect(homepage.widgets.legal_notice.status).toBe("legacy_optional");
    expect(homepage.public_shell_contract.configurable).toBe(false);
    expect(homepage.public_shell_contract.imprint_route).toBe("/impressum");
    expect(homepage.public_shell_contract.availability_rule).toContain("404");
    expect(homepage.public_shell_contract.footer_links).toEqual({
      imprint: "/impressum",
      privacy: "https://www.comvenio.app/datenschutz",
      terms: "https://www.comvenio.app/agb",
      powered_by: "https://www.comvenio.app",
    });
    expect(homepage.interaction_contract.public_detail_routes.event).toContain("/event/");
    expect(homepage.templates).toContain("flex");
    expect(homepage.vocabulary_sync.missing_in_backend).toEqual([]);
    // The ai-service prompt does not know the community widgets yet (community-hub 14
    // §4.7, DC-7: out of scope) — named here so that the gap stays visible.
    expect(homepage.vocabulary_sync.missing_in_prompt).toEqual(["community_calendar", "community_news", "club_directory"]);
    expect(homepage.preview_contract.no_live_write).toBe(true);
    expect(homepage.preview_contract.design_snapshot_version).toBe(1);
    expect(homepage.preview_contract.optional_top_level_fields).toContain("ttl_hours");
    expect(homepage.structure.tab.fields).toContain("navigation_group");
    expect(homepage.structure.tab.navigation_group_contract.max_length).toBe(100);
    expect(homepage.structure.tab.navigation_group_contract.scope).toContain("HomePreviewPage");
    expect(homepage.structure.tab.navigation_group_contract.example).toEqual({
      navigation_group: "Sport",
      child_slugs: ["fussball", "dart"],
    });
  });

  test("publishes all section layouts and styles", () => {
    expect(homepage.structure.section.layout_enum).toHaveLength(8);
    expect(homepage.structure.section.style_variant_enum).toHaveLength(7);
  });
});

describe("design schema", () => {
  const design = schema("design");

  test("publishes recipes, body surface and media focus", () => {
    expect(design.look_recipes).toHaveLength(5);
    expect(design.config.look_recipe_id.values).toContain("sport-editorial");
    expect(design.config.bodySurface.values).toEqual(["light", "dark"]);
    expect(design.config.media.focus.default).toEqual({ x: 50, y: 50 });
    expect(design.config.public_header.layout).toEqual({
      values: ["navigation", "brand-left"],
      default: "navigation",
    });
    expect(design.config.public_header.surface.values).toEqual(["light", "dark", "brand"]);
    expect(design.config.public_header.density.default).toBe("comfortable");
    expect(design.config.public_header.sticky.default).toBe(true);
    expect(design.config.public_header.clear).toContain("comvenio action call cai.club.05.design");
    expect(design.config.public_header.clear).toContain('"public_header":null');
    expect(design.design_settings_fields.public_header).toBeUndefined();
    expect(design.source).toContain("AI-docs/concepts/club/homepage-generator/12-public-header-action-contract.md");
  });
});

describe("design schema: scaffold mode and custom_css", () => {
  const design = schema("design");

  test("publishes scaffold, the complete custom_css bans and only action calls", () => {
    expect(design.config.scaffold).toMatchObject({ type: "boolean", default: false });
    const css = design.design_settings_fields.custom_css;
    expect(css.max_bytes).toBe(32768);
    for (const banned of ["url(", "@import", "expression(", "behavior:", "javascript:", "position:fixed", "</style", "<script", "z-index über 50"]) {
      expect(css.forbidden).toContain(banned);
    }
    expect(css.forbidden.join(" ")).toContain("@keyframes");
    expect(css.keyframes).toContain("Stufe 2");
    // Review round 2, point 6: the syntax bans of the service are listed too.
    expect(css.forbidden).toContain("</ außerhalb von Kommentaren und Zeichenketten");
    expect(css.forbidden.some((entry: string) => entry.startsWith("At-Regel-Namen mit Escape-Zeichen"))).toBe(true);
    expect(JSON.stringify(design)).not.toMatch(/comvenio (club|homepage) /u);
  });
});

describe("event schema", () => {
  const event = schema("event");

  test("publishes template and recurrence contracts", () => {
    expect(event.enums.series_type).toEqual(["RECURRING", "YEARLY_TEMPLATE"]);
    expect(event.templates.commands).toContain("instantiate");
    expect(event.series.commands).toContain("materialize");
    expect(event.series.defaults.recurring.frequency).toBe("weekly");
  });
});

describe("homepage config sync", () => {
  const homepage = schema("homepage");

  // Die Widget-KINDS haben seit jeher eine Sync-Pruefung (vocabulary_sync).
  // Die FELDER hatten keine — und dort sass die Drift. Gefunden am 2026-08-27
  // an `ticker`, dessen dokumentierte Felder background_color/text_color das
  // Widget nirgends liest.
  test("the check actually ran", () => {
    // Ohne diese Zusicherung waere die Suite gruen, wenn die Pruefung gar
    // nichts ansieht — die teuerste Art von gruen.
    expect(homepage.config_sync.widgets_checked).toBeGreaterThan(50);
    expect(homepage.config_sync.fields_checked).toBeGreaterThan(200);
  });

  test("the counters match the per-widget hints", () => {
    const mitHinweis = Object.values(homepage.widgets as Record<string, any>)
      .filter((w) => Array.isArray(w.config_not_read_by_widget));
    const felder = mitHinweis.reduce(
      (n: number, w: any) => n + w.config_not_read_by_widget.length,
      0,
    );

    expect(homepage.config_sync.widgets_with_unread_fields).toBe(mitHinweis.length);
    expect(homepage.config_sync.unread_fields).toBe(felder);
  });

  test("an empty hint is dropped rather than written", () => {
    for (const [kind, widget] of Object.entries(homepage.widgets as Record<string, any>)) {
      if (widget.config_not_read_by_widget !== undefined) {
        expect(widget.config_not_read_by_widget.length, kind).toBeGreaterThan(0);
      }
    }
  });

  test("every flagged field is one the schema itself documents", () => {
    // Gegenprobe: Ein Hinweis auf ein Feld, das gar nicht im config steht,
    // waere ein Parserfehler — der Leser suchte dann nach einem Phantom.
    for (const [kind, widget] of Object.entries(homepage.widgets as Record<string, any>)) {
      const flagged: string[] = widget.config_not_read_by_widget ?? [];
      const documented = (widget.config ?? []).map((f: any) => f.name);
      for (const name of flagged) {
        expect(documented, `${kind}.${name}`).toContain(name);
      }
    }
  });
});

describe("homepage value sets", () => {
  const homepage = schema("homepage");

  // Die zweite Haelfte der Drift: Der Feldname stimmt, die Wertemenge nicht.
  // `stats` dokumentierte layout: card|bold|minimal, das Widget kennt
  // grid|horizontal|bento — kein einziger Wert traf, und wer einen setzt,
  // bekommt wortlos den Default. config_not_read_by_widget sieht das nicht:
  // Es vergleicht Namen.
  test("the value check actually ran", () => {
    // Ohne diese Zusicherung waere die Suite gruen, wenn die Pruefung keine
    // einzige Wertemenge ansieht.
    expect(typeof homepage.config_sync.widgets_with_wrong_values).toBe("number");
    expect(typeof homepage.config_sync.wrong_values).toBe("number");
    expect(homepage.config_sync.value_sets_checked).toBeGreaterThan(20);
  });

  test("it says how much it could NOT see", () => {
    // Eine Null bei wrong_values liest sich wie eine Entwarnung fuer alle
    // Wertemengen. Sie gilt aber nur fuer die, die lesbar waren — also muss
    // die andere Zahl danebenstehen. Am 2026-08-28 waren 15 von 76 nicht
    // lesbar; alle wurden von Hand geprueft und waren korrekt.
    expect(typeof homepage.config_sync.value_sets_unreadable).toBe("number");

    const mitWerten = Object.values(homepage.widgets as Record<string, any>)
      .flatMap((w) => (w.config ?? []) as any[])
      .filter((f) => Array.isArray(f.values)).length;

    // Jede dokumentierte Wertemenge ist entweder geprueft oder als unlesbar
    // gezaehlt — eine dritte Kategorie gaebe es nur als stille Luecke.
    expect(homepage.config_sync.value_sets_checked + homepage.config_sync.value_sets_unreadable)
      .toBe(mitWerten);
  });

  test("the counters match the per-widget findings", () => {
    const mitBefund = Object.values(homepage.widgets as Record<string, any>)
      .filter((w) => Array.isArray(w.config_values_not_in_widget));
    const werte = mitBefund.reduce(
      (n: number, w: any) =>
        n + w.config_values_not_in_widget.reduce((m: number, f: any) => m + f.unknown.length, 0),
      0,
    );

    expect(homepage.config_sync.widgets_with_wrong_values).toBe(mitBefund.length);
    expect(homepage.config_sync.wrong_values).toBe(werte);
  });

  test("an empty finding is dropped rather than written", () => {
    for (const [kind, widget] of Object.entries(homepage.widgets as Record<string, any>)) {
      if (widget.config_values_not_in_widget === undefined) continue;
      expect(widget.config_values_not_in_widget.length, kind).toBeGreaterThan(0);
      for (const f of widget.config_values_not_in_widget) {
        expect(f.unknown.length, `${kind}.${f.field}`).toBeGreaterThan(0);
      }
    }
  });

  test("every flagged value belongs to a field the schema documents with values", () => {
    // Gegenprobe: Ein Befund an einem Feld ohne dokumentierte Werte waere ein
    // Parserfehler — der Leser suchte dann nach einem Phantom.
    for (const [kind, widget] of Object.entries(homepage.widgets as Record<string, any>)) {
      for (const f of widget.config_values_not_in_widget ?? []) {
        const feld = (widget.config ?? []).find((c: any) => c.name === f.field);
        expect(feld, `${kind}.${f.field}`).toBeTruthy();
        expect(Array.isArray(feld.values), `${kind}.${f.field}`).toBe(true);
        for (const wert of f.unknown) {
          expect(feld.values, `${kind}.${f.field}`).toContain(wert);
        }
      }
    }
  });
});

describe("source redirection per repository", () => {
  // Der Generator liest die Arbeitsbaeume, nicht deren main-Stand. Steht ein
  // Baum auf einem fremden Zweig, landet dessen Code im Schema — sichtbar
  // wird das nie, weil das Ergebnis plausibel aussieht. Die Schalter je
  // Repositorium sind der Ausweg; dieser Test haelt sie ehrlich.
  //
  // Die Tabelle steht seit comvenio-cli-doku 08 in quellen.ts, geteilt von
  // gen:schema und gen:web-app-fuehrung; gelesen wird sie gegen beide.
  const script = (name: string) => readFileSync(join(import.meta.dir, "..", "scripts", name), "utf8");
  const tabelle = script("quellen.ts");
  const generator = script("gen-schema.ts") + script("gen-web-app-fuehrung.ts");

  const umleitungen = [...tabelle.matchAll(
    /\{\s*prefix:\s*"([^"]+)",\s*env:\s*"([^"]+)"\s*\}/g,
  )].map((m) => ({ prefix: m[1], env: m[2] }));

  test("the table is read at all", () => {
    // Ohne diese Zusicherung waere der Rest gruen, wenn das Regex nichts trifft.
    expect(umleitungen.length).toBeGreaterThanOrEqual(2);
    expect(umleitungen.map((u) => u.env)).toContain("COMVENIO_AI_SERVICE_ROOT");
    expect(umleitungen.map((u) => u.env)).toContain("COMVENIO_WEBPAGE_ROOT");
    expect(umleitungen.map((u) => u.env)).toContain("COMVENIO_TOOLS_ROOT");
  });

  test("no generator keeps a private copy of the table", () => {
    // Zwei Tabellen waeren zwei Zugriffswege — genau die Klasse, die 08 FAQ
    // ausschliesst: Ein Schalter, der nur in einer Kopie steht, leitet nur
    // die Haelfte um.
    expect(generator).not.toMatch(/QUELL_UMLEITUNGEN\s*[:=]/);
  });

  test("every switch points at a prefix the generator actually reads", () => {
    // Ein Schalter auf ein Praefix, das keine Quelle nutzt, ist ein
    // Versprechen ohne Wirkung: Wer ihn setzt, glaubt umgeleitet zu haben.
    const quellen = [...generator.matchAll(/"((?:Frontend|Backend|comvenio-tools)\/[^"]+)"/g)]
      .map((m) => m[1]);

    for (const { prefix, env } of umleitungen) {
      const genutzt = quellen.some((q) => q.startsWith(prefix));
      expect(genutzt, `${env} zeigt auf ${prefix}, das keine Quelle nutzt`).toBe(true);
    }
  });

  test("every repository the generator reads from can be redirected", () => {
    // Die Gegenrichtung: Aus welchen Repositorien liest der Generator, ohne
    // dass es einen Schalter gibt? Jedes davon vergiftet einen Lauf, sobald
    // sein Arbeitsbaum auf einem fremden Zweig steht.
    const repos = new Set(
      [...generator.matchAll(/"(Backend\/Microservice-Backend\/[a-z-]+|Frontend\/[a-z-]+|comvenio-tools)\//g)]
        .map((m) => m[1] + "/"),
    );
    const ohneSchalter = [...repos].filter(
      (r) => !umleitungen.some((u) => u.prefix === r),
    );

    // Bewusst kein leeres Array erwartet: Die uebrigen Services liefern Enums,
    // die selten driften. Der Test haelt die Zahl fest, damit ein neues
    // Repositorium auffaellt und jemand entscheidet, statt es zu uebersehen.
    expect(ohneSchalter.length).toBeLessThanOrEqual(8);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Die Feldliste kommt aus der Deklaration, nicht mehr aus dem Prompt
//
// Anlass 2026-08-29: Zwei Fremdvalidierungen verwarfen die alte Bauform — eine
// sicherheitsrelevante Freigabeliste, die aus LLM-Prosa entsteht und per Regex
// gegen TypeScript gehalten wird, hat einen unbegrenzten Randfallraum. Jede
// geschlossene Luecke wurde mit einer neuen bezahlt (222 gesperrte Felder,
// dann 19 weitere, die eine Pruefung mit drei bestandenen Gegenproben nicht
// sah).
//
// Der Generator liest jetzt `widget-felder.json` neben der Widget-Registry.
// Diese Tests halten fest, WOHER die Felder kamen — ohne das faellt ein Lauf
// lautlos auf den Prompt zurueck, und niemand sieht es.

describe("Herkunft der Config-Felder", () => {
  const homepage = schema("homepage");

  test("das erzeugte Schema nennt seine Quelle", () => {
    // Ohne diese Angabe ist nicht erkennbar, ob die Deklaration ueberhaupt
    // gelesen wurde — der Rueckfall auf den Prompt sieht im Ergebnis identisch
    // aus. Genau das war der Fehler der alten Bauform: Sie meldete Erfolg fuer
    // etwas, das sie nicht geprueft hatte.
    expect(homepage.config_sync.field_source).toBeDefined();
  });

  test("die committete Fassung stammt aus der Deklaration", () => {
    // Wer mit einem Baum ohne widget-felder.json erzeugt, bekommt den
    // Rueckfall — und darf ihn nicht committen. Dieser Fall faengt das.
    expect(homepage.config_sync.field_source).toBe("widget-felder.json");
  });

  test("alle Felder haben es unveraendert durch den Umbau geschafft", () => {
    // Synchronized main renderer plus managed media and inline dates:
    // 556 declared fields / 139 value sets (contact_form +4, team
    // position_order + highlighted_position_ids +2 on 2026-09-19).
    // 561 since the designer building blocks (2026-09-24): heading text,
    // text content, link label/href/new_tab = +5, no value sets.
    // Keep losses explicit.
    // Sinkt eine der Zahlen, hat die Deklaration etwas verloren, was der
    // Prompt noch trug.
    const felder = Object.values(homepage.widgets as Record<string, { config?: unknown[] }>)
      .reduce((n, w) => n + (w.config?.length ?? 0), 0);
    // 540 since comvenio-cli-doku 06 (2026-09-29): 21 fields no widget reads were removed
    // (config_not_read_by_widget), one of them with a value set; 541 with custom_html/slots,
    // the named slots the gateway must be able to write; 554 with the three community
    // widgets (community-hub 14: 5 + 4 + 4 fields, each with community_id); 559 with the
    // gallery of recent events (homepage-generator 20/01: image_gallery event_count,
    // per_event, include_feed, shuffle, effect).
    expect(felder).toBe(559);
    const mitWerten = Object.values(homepage.widgets as Record<string, { config?: Array<{ values?: unknown }> }>)
      .flatMap((w) => w.config ?? [])
      .filter((f) => Array.isArray(f.values)).length;
    // 142 with view/range_days (community_calendar) and layout/sort (club_directory);
    // 143 with image_gallery/effect (homepage-generator 20/01).
    expect(mitWerten).toBe(143);
  });
});
