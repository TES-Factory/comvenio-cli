import { describe, expect, test } from "bun:test";

import { redactClubSettings } from "../src/tools/identity-club-member-team-role/privacy.ts";
import { K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/schemas.ts";
import { createK7ToolSets } from "../src/tools/identity-club-member-team-role/tool-sets.ts";
import { K7_ACTION_DEFINITIONS } from "../src/tools/identity-club-member-team-role/definitions.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const clubId = "11111111-1111-4111-8111-111111111111";

// Shape club-service returns for a club whose homepage was redesigned (2026-09-28):
// the read failed with „keine freigegebene Antwortform“ and hid nav/on_nav.
const stored = {
  organization_type: "sports_club",
  design_settings: {
    homepage_theme: "modern",
    homepage_template: "flex",
    primary_color: "#12306E",
    logo_url: "https://cdn.example.org/wappen.png",
    sidebar_style: "slide",
    sidebar_color_mode: "dark",
    custom_template_config: { font_pair: "grotesk-serif", spacing: "normal", unknown_extension: true },
    tokens: {
      palette: { surface: "#FFFFFF", ink: "#16202E", accent: "#2457D6", on_accent: "#FFFFFF", nav: "#12306E", on_nav: "#FFFFFF" },
      radius: { sm: 4, md: 8 },
      spacing_scale: 1,
      type_scale: 1.1,
      shadow_level: 2,
    },
    styles: [{ id: "internal" }],
  },
};

describe("club design settings contract", () => {
  test("a read keeps every palette role, numeric tokens and free design names", () => {
    const redacted = redactClubSettings(stored) as Record<string, any>;
    const parsed = K7_ACTION_SCHEMAS["cai.club.03.settings"].output.parse(redacted) as Record<string, any>;
    const design = parsed.design_settings;
    expect(design.sidebar_color_mode).toBe("dark");
    expect(design.tokens.palette.nav).toBe("#12306E");
    expect(design.tokens.palette.on_nav).toBe("#FFFFFF");
    expect(design.tokens.radius).toEqual({ sm: 4, md: 8 });
    expect(design.custom_template_config.font_pair).toBe("grotesk-serif");
    expect(design.logo_url).toBe("https://cdn.example.org/wappen.png");
    // Only the picked fields leave the connector.
    // A malformed style entry is dropped; the catalog itself is returned (homepage-geruest-modus v1 §6).
    expect(design.styles).toEqual([]);
    expect(design.custom_template_config.unknown_extension).toBeUndefined();
  });

  test("a palette value that is not hex is dropped, not passed on", () => {
    const redacted = redactClubSettings({
      design_settings: { tokens: { palette: { nav: "url(javascript:x)", on_nav: "#FFFFFF" } } },
    }) as Record<string, any>;
    expect(redacted.design_settings.tokens.palette).toEqual({ on_nav: "#FFFFFF" });
  });

  test("a design write accepts the modes and tokens the web writes", () => {
    const input = K7_ACTION_SCHEMAS["cai.club.05.design"].input.parse({
      club_id: clubId,
      design_settings: {
        sidebar_color_mode: "light",
        tokens: { palette: { nav: "#12306E", on_nav: "#FFFFFF" }, shadow_level: 1 },
      },
    }) as Record<string, any>;
    expect(input.design_settings.sidebar_color_mode).toBe("light");
  });

  test("a design write still rejects unknown modes and malformed tokens", () => {
    const schema = K7_ACTION_SCHEMAS["cai.club.05.design"].input;
    expect(() => schema.parse({ club_id: clubId, design_settings: { sidebar_color_mode: "rainbow" } })).toThrow();
    expect(() => schema.parse({ club_id: clubId, design_settings: { tokens: { palette: { nav: "blue" } } } })).toThrow();
    expect(() => schema.parse({ club_id: clubId, design_settings: { tokens: { shadow_level: 7 } } })).toThrow();
  });

  describe("font roles and the club font register (homepage-generator 18)", () => {
    const fontId = "3f2b6c1e-8a4d-4f7b-9c2e-1d5a6b7c8d9e";
    const schema = K7_ACTION_SCHEMAS["cai.club.05.design"].input;
    const write = (designSettings: Record<string, unknown>) =>
      schema.safeParse({ club_id: clubId, design_settings: designSettings });

    test("TC-01: a platform heading font and a system body font are accepted", () => {
      const result = write({
        tokens: {
          type: {
            heading: { family: "Merriweather", source: "plattform", weight: 700 },
            body: { family: "sans-serif", source: "system" },
          },
        },
      });
      expect(result.success).toBe(true);
    });

    test("TC-08: a club font needs a font_id, a platform family must not be source verein", () => {
      expect(write({ tokens: { type: { heading: { family: "Jaga Serif", source: "verein" } } } }).success).toBe(false);
      expect(write({ tokens: { type: { heading: { family: "Lato", source: "verein", font_id: fontId } } } }).success).toBe(false);
      expect(write({
        fonts: [{ id: fontId, family: "Jaga Serif", format: "ttf", lizenz: "OFL 1.1" }],
        tokens: { type: { heading: { family: "Jaga Serif", source: "verein", font_id: fontId } } },
      }).success).toBe(true);
    });

    test("families, sources, weights and roles outside the contract are refused", () => {
      expect(write({ tokens: { type: { heading: { family: "Georgia", source: "system" } } } }).success).toBe(false);
      expect(write({ tokens: { type: { heading: { family: "Comic Sans", source: "plattform" } } } }).success).toBe(false);
      expect(write({ tokens: { type: { heading: { family: "Lato", source: "plattform", weight: 450 } } } }).success).toBe(false);
      expect(write({ tokens: { type: { heading: { family: "Lato", source: "plattform", font_id: fontId } } } }).success).toBe(false);
      expect(write({ tokens: { type: { title: { family: "Lato", source: "plattform" } } } }).success).toBe(false);
    });

    test("the register holds any number of fonts with id, family, format and licence", () => {
      const font = { id: fontId, family: "Jaga Serif", format: "woff2", lizenz: "OFL 1.1" };
      expect(write({ fonts: [font] }).success).toBe(true);
      expect(write({ fonts: [font, { ...font, id: "4f2b6c1e-8a4d-4f7b-9c2e-1d5a6b7c8d9e", family: "Jaga Sans" }, { ...font, id: "5f2b6c1e-8a4d-4f7b-9c2e-1d5a6b7c8d9e", family: "Jaga Display" }] }).success).toBe(true);
      expect(write({ fonts: [{ ...font, format: "otf" }] }).success).toBe(false);
      expect(write({ fonts: [{ ...font, lizenz: "" }] }).success).toBe(false);
      expect(write({ fonts: [{ ...font, id: "../../etc" }] }).success).toBe(false);
    });

    test("review R1: a stored weight null reads as not set; duplicate register ids are refused", () => {
      const redacted = redactClubSettings({
        design_settings: { tokens: { type: { body: { family: "Lato", source: "plattform", weight: null } } } },
      }) as Record<string, any>;
      const parsed = K7_ACTION_SCHEMAS["cai.club.03.settings"].output.parse(redacted) as Record<string, any>;
      expect(parsed.design_settings.tokens.type.body).toEqual({ family: "Lato", source: "plattform" });
      const font = { id: fontId, family: "Jaga Serif", format: "ttf", lizenz: "OFL 1.1" };
      expect(write({ fonts: [font, { ...font, family: "Jaga Sans" }] }).success).toBe(false);
    });

    test("DC-8: a role whose club font is not registered is named in font_hinweise", () => {
      const redacted = redactClubSettings({
        design_settings: {
          tokens: { type: { heading: { family: "Jaga Serif", source: "verein", font_id: fontId } } },
          fonts: [],
        },
      }) as Record<string, any>;
      const parsed = K7_ACTION_SCHEMAS["cai.club.03.settings"].output.parse(redacted) as Record<string, any>;
      expect(parsed.design_settings.font_hinweise).toEqual([
        { rolle: "heading", font_id: fontId, hinweis: "Schrift nicht im Register: Web und App zeigen die Rückfallschrift." },
      ]);
    });

    test("a read returns the font roles and the register, nothing else", () => {
      const redacted = redactClubSettings({
        design_settings: {
          tokens: {
            type: {
              heading: { family: "Jaga Serif", source: "verein", font_id: fontId, weight: 700, css: "x" },
              caption: { family: "Lato", source: "plattform" },
            },
          },
          fonts: [{ id: fontId, family: "Jaga Serif", format: "ttf", lizenz: "OFL 1.1", storage_key: "s3://x" }],
        },
      }) as Record<string, any>;
      const parsed = K7_ACTION_SCHEMAS["cai.club.03.settings"].output.parse(redacted) as Record<string, any>;
      expect(parsed.design_settings.tokens.type).toEqual({
        heading: { family: "Jaga Serif", source: "verein", font_id: fontId, weight: 700 },
      });
      expect(parsed.design_settings.fonts).toEqual([{ id: fontId, family: "Jaga Serif", format: "ttf", lizenz: "OFL 1.1" }]);
      expect(parsed.design_settings.font_hinweise).toBeUndefined();
    });
  });
});

// Contract homepage-geruest-modus v1 §6 and §8 (comvenio-cli): scaffold,
// landing and the Flex vocabulary go through write schema, answer and read.
describe("scaffold mode and Flex vocabulary (homepage-geruest-modus v1)", () => {
  const userId = "22222222-2222-4222-8222-222222222222";
  const context = {
    request_id: "66666666-6666-4666-8666-666666666666", surface: "cli", provider: null, subject_id: userId,
    oauth_grant_id: "77777777-7777-4777-8777-777777777777", club_id: clubId, department_id: null,
    scopes: ["club.read", "admin.write"], capability_version: "A".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  } as const;
  const snapshot = {
    subject_id: userId, member_id: "88888888-8888-4888-8888-888888888888", club_id: clubId, department_ids: [],
    permissions: { manage_club_settings: true }, sources: [],
    capability_version: context.capability_version, generated_at: new Date().toISOString(),
    observed_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const styles = [{ id: "titel-gross", label: "Titel groß", class: "cv-titel", fuer: ["heading"] }];

  /** A club-service stand-in: PUT merges design_settings shallowly, GET returns the stored settings. */
  function fakeClubService(initialDesign: Record<string, unknown> = {}) {
    const stored: Record<string, any> = {
      organization_type: "sports_club",
      design_settings: { homepage_template: "flex", styles, area_templates: [{ id: "intern" }], ...initialDesign },
    };
    const sent: Array<{ method: string; path: string; body: unknown }> = [];
    const client = {
      timeout_ms: 15_000,
      async request(request: { method: string; path: string; body?: any }) {
        sent.push({ method: request.method, path: request.path, body: request.body ?? null });
        if (request.method === "PUT") {
          stored.design_settings = { ...stored.design_settings, ...request.body.design_settings };
        }
        return structuredClone(stored);
      },
    };
    const club = createK7ToolSets({ client: client as never, write_safety: { async execute(_request, mutation) { return mutation(); } } }).club;
    const run = async (action_id: string, input: Record<string, unknown>) =>
      (await club.execute({ action_id: action_id as never, input: { club_id: clubId, ...input } as never, context: context as never, capability_snapshot: snapshot as never })).result as Record<string, any>;
    return { run, sent, stored };
  }

  const customTemplateConfig = {
    scaffold: false,
    landing: false,
    look_recipe_id: "heritage-modern",
    hero: { variant: "video", minHeight: 720, overlay: 0.3, videoUrl: "https://cdn.example.org/clip.mp4" },
    sections: { rhythm: "tight", styleCycle: ["dark", "light"] },
    type: { headingWeight: 700 },
    media: { focus: { x: 40, y: 30 } },
    bodySurface: "dark",
  };

  test("05.design writes scaffold, landing and nested Flex fields; answer and 03.settings return them", async () => {
    const { run, sent } = fakeClubService();
    const answer = await run("cai.club.05.design", { design_settings: { custom_template_config: customTemplateConfig } });
    expect(sent[0]).toMatchObject({ method: "PUT", body: { design_settings: { custom_template_config: customTemplateConfig } } });
    expect(answer.design_settings.custom_template_config).toEqual(customTemplateConfig);

    const read = await run("cai.club.03.settings", {});
    expect(read.design_settings.custom_template_config).toEqual(customTemplateConfig);
    expect(read.design_settings.custom_template_config.scaffold).toBe(false);
    expect(read.design_settings.custom_template_config.landing).toBe(false);
    expect(read.design_settings.custom_template_config.hero.minHeight).toBe(720);
    // The style catalog comes along so a preview with the complete design keeps slot styles.
    expect(read.design_settings.styles).toEqual(styles);
    expect(read.design_settings.area_templates).toBeUndefined();
  });

  test("scaffold true round-trips", async () => {
    const { run } = fakeClubService();
    await run("cai.club.05.design", { design_settings: { custom_template_config: { scaffold: true } } });
    const read = await run("cai.club.03.settings", {});
    expect(read.design_settings.custom_template_config).toEqual({ scaffold: true });
  });

  test("unknown keys and values outside the vocabulary are rejected on write", () => {
    const schema = K7_ACTION_SCHEMAS["cai.club.05.design"].input;
    const write = (config: Record<string, unknown>) =>
      schema.safeParse({ club_id: clubId, design_settings: { custom_template_config: config } }).success;
    expect(write(customTemplateConfig)).toBe(true);
    expect(write({ unknown_extension: true })).toBe(false);
    expect(write({ hero: { variant: "gradient", sparkle: true } })).toBe(false);
    expect(write({ scaffold: "true" })).toBe(false);
    expect(write({ hero: { minHeight: 1200 } })).toBe(false);
    expect(write({ hero: { overlay: 1.5 } })).toBe(false);
    expect(write({ hero: { videoUrl: "javascript:alert(1)" } })).toBe(false);
    expect(write({ type: { headingWeight: 650 } })).toBe(false);
    expect(write({ sections: { styleCycle: ["neon"] } })).toBe(false);
    expect(write({ media: { focus: { x: 120, y: 0 } } })).toBe(false);
    expect(write({ look_recipe_id: "club-special" })).toBe(false);
    expect(write({ bodySurface: "auto" })).toBe(false);
  });

  test("an unknown key is refused before anything reaches the service", async () => {
    const { run, sent } = fakeClubService();
    await expect(run("cai.club.05.design", { design_settings: { custom_template_config: { glitter: true } } }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(sent).toHaveLength(0);
  });

  test("a stored legacy scaffold string or an invalid Flex value reads as absent, not as a failure", () => {
    const redacted = redactClubSettings({
      design_settings: {
        custom_template_config: {
          scaffold: "true",
          landing: "no",
          hero: { variant: "laser", minHeight: 640 },
          density: "huge",
          cornerStyle: "pill",
        },
        styles: [...styles, { id: "Kaputt!", label: "x", class: "y", fuer: ["text"] }],
      },
    }) as Record<string, any>;
    const parsed = K7_ACTION_SCHEMAS["cai.club.03.settings"].output.parse(redacted) as Record<string, any>;
    expect(parsed.design_settings.custom_template_config).toEqual({ hero: { minHeight: 640 }, cornerStyle: "pill" });
    expect(parsed.design_settings.styles).toEqual(styles);
  });

  test("custom_css is limited to 32 KiB in bytes like the service", () => {
    const schema = K7_ACTION_SCHEMAS["cai.club.05.design"].input;
    const css = (length: number) => ".a{}".padEnd(length, " ");
    expect(schema.safeParse({ club_id: clubId, design_settings: { custom_css: css(32 * 1024) } }).success).toBe(true);
    expect(schema.safeParse({ club_id: clubId, design_settings: { custom_css: css(32 * 1024 + 1) } }).success).toBe(false);
    // Multi-byte characters count in bytes: 11 000 × "ä" are 22 000 bytes, 17 000 are 34 000.
    expect(schema.safeParse({ club_id: clubId, design_settings: { custom_css: `/*${"ä".repeat(11_000)}*/` } }).success).toBe(true);
    expect(schema.safeParse({ club_id: clubId, design_settings: { custom_css: `/*${"ä".repeat(17_000)}*/` } }).success).toBe(false);
  });

  // Second round (review of the first build): points 1–7.
  describe("review round 2", () => {
    test("1: a bad legacy value (font_pair null) is dropped one by one; scaffold stays, answer and read", async () => {
      const { run } = fakeClubService({
        custom_template_config: { font_pair: null, spacing: 7, public_header: { layout: "sideways", sticky: false } },
      });
      const answer = await run("cai.club.05.design", { design_settings: { custom_template_config: { scaffold: true } } });
      // The service merges shallowly: the stored object is replaced by the written one.
      expect(answer.design_settings.custom_template_config).toEqual({ scaffold: true });

      const legacy = fakeClubService({
        custom_template_config: {
          font_pair: null, spacing: 7, scaffold: true, public_header: { layout: "sideways", sticky: false },
        },
      });
      const read = await legacy.run("cai.club.03.settings", {});
      expect(read.design_settings.custom_template_config).toEqual({ scaffold: true, public_header: { sticky: false } });
      const written = await legacy.run("cai.club.05.design", { design_settings: { primary_color: "#112233" } });
      expect(written.design_settings.custom_template_config).toEqual({ scaffold: true, public_header: { sticky: false } });
    });

    test("2: video and poster addresses with user name or password are refused on write and dropped on read", () => {
      const schema = K7_ACTION_SCHEMAS["cai.club.05.design"].input;
      const hero = (h: Record<string, unknown>) =>
        schema.safeParse({ club_id: clubId, design_settings: { custom_template_config: { hero: h } } }).success;
      expect(hero({ videoUrl: "https://user:pass@cdn.example.org/clip.mp4" })).toBe(false);
      expect(hero({ posterUrl: "https://user@cdn.example.org/p.webp" })).toBe(false);
      expect(hero({ posterUrl: "https://@cdn.example.org/p.webp" })).toBe(false);
      expect(hero({ posterUrl: "https://cdn.example.org/p.webp?mail=a@b.de" })).toBe(true);
      const redacted = redactClubSettings({
        design_settings: { custom_template_config: { hero: {
          videoUrl: "https://user:pass@cdn.example.org/clip.mp4", posterUrl: "https://cdn.example.org/p.webp",
        } } },
      }) as Record<string, any>;
      const parsed = K7_ACTION_SCHEMAS["cai.club.03.settings"].output.parse(redacted) as Record<string, any>;
      expect(parsed.design_settings.custom_template_config.hero).toEqual({ posterUrl: "https://cdn.example.org/p.webp" });
    });

    test("3: styleCycle has no length limit beyond the design schema; same-site paths are accepted", () => {
      const schema = K7_ACTION_SCHEMAS["cai.club.05.design"].input;
      const config = (c: Record<string, unknown>) =>
        schema.safeParse({ club_id: clubId, design_settings: { custom_template_config: c } }).success;
      expect(config({ sections: { styleCycle: Array(20).fill("light") } })).toBe(true);
      expect(config({ sections: { styleCycle: [] } })).toBe(true);
      expect(config({ hero: { posterUrl: "/bilder/titel.webp", videoUrl: "/videos/clip.mp4" } })).toBe(true);
      expect(config({ hero: { posterUrl: "//evil.example.org/p.webp" } })).toBe(false);
      expect(config({ hero: { posterUrl: "javascript:alert(1)" } })).toBe(false);
      expect(config({ hero: { posterUrl: "/bilder/a b.webp" } })).toBe(false);
      expect(config({ hero: { posterUrl: "/bilder\\titel.webp" } })).toBe(false);
    });

    test("4: a style label is counted in code points; 60 emoji pass, 61 do not, in answer and read", async () => {
      const at60 = { id: "emoji-60", label: "🎉".repeat(60), class: "cv-a", fuer: ["text"] };
      const at61 = { id: "emoji-61", label: "🎉".repeat(61), class: "cv-b", fuer: ["text"] };
      const { run } = fakeClubService({ styles: [at60, at61] });
      const answer = await run("cai.club.05.design", { design_settings: { primary_color: "#112233" } });
      expect(answer.design_settings.styles).toEqual([at60]);
      const read = await run("cai.club.03.settings", {});
      expect(read.design_settings.styles).toEqual([at60]);
    });

    test("5: an explicitly stored empty object comes back as {}", async () => {
      const { run } = fakeClubService();
      const answer = await run("cai.club.05.design", {
        design_settings: { custom_template_config: { hero: {}, sections: {}, public_header: {} } },
      });
      expect(answer.design_settings.custom_template_config).toEqual({ hero: {}, sections: {}, public_header: {} });
      const read = await run("cai.club.03.settings", {});
      expect(read.design_settings.custom_template_config).toEqual({ hero: {}, sections: {}, public_header: {} });
    });

    test("7: the docs name admin.write for the design and club.write for preview and publish, as the actions do", () => {
      expect(K7_ACTION_DEFINITIONS["cai.club.05.design"].required_scopes).toEqual(["admin.write"]);
      const root = join(import.meta.dir, "..", "..", "..", "docs");
      const de = readFileSync(join(root, "homepage.md"), "utf8");
      const en = readFileSync(join(root, "en", "homepage.md"), "utf8");
      expect(de).toContain("**Design ändern** (`cai.club.05.design`): Scope `admin.write`.");
      expect(de).toMatch(/Seite vorschauen und veröffentlichen\*\* \(`cai\.homepage\.01\.preview`,[\s\S]*?\): Scope `club\.write`\./u);
      expect(en).toContain("**Changing the design** (`cai.club.05.design`): scope `admin.write`.");
      expect(en).toMatch(/Previewing and publishing the page\*\* \(`cai\.homepage\.01\.preview`,[\s\S]*?\): scope `club\.write`\./u);
      expect(de).not.toMatch(/cai\.club\.05\.design`,\s*`cai\.homepage\.02\.apply`\) brauchen/u);
    });
  });
});
