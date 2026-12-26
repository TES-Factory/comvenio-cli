// --out and --image of `action call cai.plan.11|12|13`: the picture is drawn and written on this computer.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PDFDocument } from "pdf-lib";

import { findBrowser, type LocalBrowser } from "../src/plan-picture/browser.ts";
import { imageMime, planPictureHint, preparePlanPicture, savePlanPicture, type Draw } from "../src/plan-picture/files.ts";
import { frameInMap, labelledHtml, largerWindow, requestAllowed, webBase, windowSize, withoutHiddenAreas } from "../src/plan-picture/render.ts";

const folder = mkdtempSync(join(tmpdir(), "comvenio-plan-test-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
const image = join(folder, "bild.png");
writeFileSync(image, PNG);
const now = new Date("2026-12-25T12:00:00Z");
const context = { environment: "dev", cwd: folder, now };

function drawing() {
  const seen: { pages: any[]; labels: any[]; closed: number } = { pages: [], labels: [], closed: 0 };
  const draw: Draw = {
    open: async () => ({ close: async () => { seen.closed += 1; } }) as unknown as LocalBrowser,
    page: async (_browser, picture) => { seen.pages.push(picture); return { png: PNG, missing_images: 0 }; },
    labels: async (_browser, _image, labels, lines) => { seen.labels.push({ labels, lines }); return PNG; },
  };
  return { seen, draw };
}
const prepared = (action_id: string, extra = {}) => ({ action_id, folder: join(folder, "aus"), browser_path: "browser", ...extra });

describe("options", () => {
  test("--out and --image belong to the plan pictures only", () => {
    expect(preparePlanPicture("cai.event.01.list", {})).toBeNull();
    expect(() => preparePlanPicture("cai.event.01.list", { out: "x" })).toThrow("--out ist nur für");
    expect(() => preparePlanPicture("cai.plan.11.export", { out: "x", image })).toThrow("--image ist nur für");
    expect(() => preparePlanPicture("cai.plan.13.compose", { image })).toThrow("--out benötigt");
    expect(() => preparePlanPicture("cai.plan.13.compose", { out: "x" })).toThrow("--image <bild>");
  });

  test("reads only an image, by its first bytes, up to 25 MB", () => {
    const text = join(folder, "text.png");
    writeFileSync(text, "kein Bild");
    const compose = (path: string) => () => preparePlanPicture("cai.plan.13.compose", { out: "x", image: path }, folder);
    expect(compose("text.png")).toThrow("PNG, JPEG oder WebP");
    expect(compose("fehlt.png")).toThrow("keine vorhandene Datei");
    expect(compose(".")).toThrow("keine vorhandene Datei");
    const large = join(folder, "gross.png");
    writeFileSync(large, new Uint8Array(25 * 1024 * 1024 + 1));
    expect(compose("gross.png")).toThrow("25 MB");
    expect([imageMime(PNG), imageMime(new Uint8Array([0xff, 0xd8, 0xff, 0]))]).toEqual(["image/png", "image/jpeg"]);
    expect(imageMime(new TextEncoder().encode("<svg xmlns="))).toBeNull();
  });

  test("without --out the answer says how to get the files", () => {
    expect(planPictureHint("cai.plan.11.export", {}).files_not_saved).toContain("--out <ordner>");
    expect(planPictureHint("cai.plan.13.compose", {}).files_not_saved).toContain("--image <bild>");
    expect(planPictureHint("cai.event.01.list", { a: 1 })).toEqual({ a: 1 });
  });
});

describe("files", () => {
  const exported = {
    result: {
      format: "both", aerial_image: false, head: { event_title: "Sommerfest", club: { name: null, logo_url: null } },
      plans: [{ name: "../Platz: Süd", page_path: "/club/a/event/b/gelaendeplan/export?plan=1", frame: null }, { name: null, page_path: "/club/a/event/b/gelaendeplan/export?plan=2", frame: null }],
    },
  };

  test("export writes PNG and PDF per plan into a folder of its own, never over a file", async () => {
    const { seen, draw } = drawing();
    const result = await savePlanPicture(prepared("cai.plan.11.export"), exported, context, draw);
    const target = join(folder, "aus", "lageplan-2026-12-25T12-00-00-000Z");
    expect(readdirSync(target).sort()).toEqual(["1-Platz-Süd.pdf", "1-Platz-Süd.png", "2-lageplan.pdf", "2-lageplan.png"]);
    expect(result.files).toHaveLength(4);
    const page = (await PDFDocument.load(readFileSync(join(target, "1-Platz-Süd.pdf")))).getPage(0).getSize();
    expect([Math.round(page.width), Math.round(page.height)]).toEqual([842, 595]);
    expect(seen.pages[0]).toMatchObject({ base: "https://web.dev.comvenio.app", crop: false, aerial_image: false });
    expect(seen.closed).toBe(1);
    await expect(savePlanPicture(prepared("cai.plan.11.export"), exported, context, drawing().draw)).rejects.toThrow(/EEXIST/u);
  });

  test("the browser is closed when drawing fails, and nothing is left behind", async () => {
    const { seen, draw } = drawing();
    const failing: Draw = { ...draw, page: async () => { throw new Error("kaputt"); } };
    await expect(savePlanPicture(prepared("cai.plan.11.export", { folder: join(folder, "leer") }), exported, context, failing)).rejects.toThrow("kaputt");
    expect(seen.closed).toBe(1);
    expect(existsSync(join(folder, "leer"))).toBe(false);
  });

  // compose
  test("compose puts the labels on the picture named", async () => {
    const { seen, draw } = drawing();
    const labels = [{ text: "Festzelt", kind: "zone", x: 0.5, y: 0.5 }];
    const result = await savePlanPicture(
      prepared("cai.plan.13.compose", { image: { bytes: PNG, mime: "image/png" } }),
      { result: { plan: { name: "Festplatz" }, labels, draw_lines: false, format: "png" } }, context, draw,
    );
    expect(seen.labels).toEqual([{ labels, lines: false }]);
    expect(result.files).toEqual([join("aus", "beschriftet-2026-12-25T12-00-00-000Z", "Festplatz.png")]);
  });
  // /compose

  // illustrate
  test("illustrate writes template, plan data, order and the input of the next step", async () => {
    const { seen, draw } = drawing();
    const result = await savePlanPicture(prepared("cai.plan.12.illustrate"), {
      result: {
        plan: { name: "Festplatz" }, frame: { crs: "geo", min_x: 0, min_y: 0, max_x: 1, max_y: 1 }, labels: [], prompt: "Male …", page_path: "/club/a/event/b/gelaendeplan/export?plan=1&hideLabels=1",
        aerial_image: false, notice: "n", next_step: { action_id: "cai.plan.13.compose", input: { event_id: "e", plan_id: "p" } },
      },
    }, context, draw);
    const target = join(folder, "aus", "ki-vorlage-2026-12-25T12-00-00-000Z");
    expect(readdirSync(target).sort()).toEqual(["auftrag.md", "beschriften.json", "plan.json", "vorlage.png"]);
    expect(readFileSync(join(target, "auftrag.md"), "utf8")).toBe("Male …\n");
    expect(JSON.parse(readFileSync(join(target, "beschriften.json"), "utf8"))).toEqual({ event_id: "e", plan_id: "p" });
    expect(Object.keys(JSON.parse(readFileSync(join(target, "plan.json"), "utf8")))).toEqual(["plan", "frame", "labels"]);
    expect(seen.pages[0]).toMatchObject({ crop: true });
    expect(result.next_command).toContain("cai.plan.13.compose --input \"@");
  });
  // /illustrate
});

describe("page", () => {
  test("the web app follows the sign-in; another one only over https or on this computer", () => {
    expect(webBase("prod", {})).toBe("https://web.comvenio.app");
    expect(webBase("dev", { COMVENIO_WEB_BASE: "http://localhost:5173/x" })).toBe("http://localhost:5173");
    expect(() => webBase("dev", { COMVENIO_WEB_BASE: "http://web.example" })).toThrow("https");
    expect(() => webBase("other", {})).toThrow();
  });

  test("Esri only when asked for, other third parties never", () => {
    const base = "https://web.comvenio.app";
    const tile = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/1/1/1";
    expect(requestAllowed(tile, "Image", base, false)).toBe(false);
    expect(requestAllowed(tile, "Image", base, true)).toBe(true);
    expect(requestAllowed("https://api.comvenio.app/event/public/map-plans/1/map", "XHR", base, false)).toBe(true);
    expect(requestAllowed("https://www.googletagmanager.com/gtag/js", "Script", base, true)).toBe(false);
    expect(requestAllowed("https://notcomvenio.app/x", "XHR", base, false)).toBe(false);
    // Images come from Comvenio and its storage only.
    expect(requestAllowed("https://t3.storageapi.dev/bucket/plan.png?sig=1", "Image", base, false)).toBe(true);
    for (const address of [
      "https://images.example/plan.png", "https://t3.storageapi.dev.example/plan.png", "https://x.t3.storageapi.dev/plan.png",
      "http://t3.storageapi.dev/plan.png", "https://t3.storageapi.dev:8443/plan.png", "https://user@t3.storageapi.dev/plan.png",
      "http://api.comvenio.app/plan.png", "https://api.comvenio.app:8443/plan.png",
      "https://localhost/plan.png", "https://127.0.0.1/plan.png", "https://[::1]/plan.png",
      "https://10.0.0.1/plan.png", "https://192.168.1.1/plan.png", "https://169.254.169.254/latest",
    ]) expect(requestAllowed(address, "Image", base, true), address).toBe(false);
    expect(requestAllowed("https://t3.storageapi.dev/bucket/x.js", "Script", base, false)).toBe(false);
    // A web app on this computer (COMVENIO_WEB_BASE) is the page itself.
    expect(requestAllowed("http://localhost:5173/logo.png", "Image", "http://localhost:5173", false)).toBe(true);
  });

  test("an older area that is hidden leaves the plan the page reads", () => {
    const answer = { plan: { id: "p" }, zones: [{ id: "z" }], legacy_areas: [{ id: "a" }, { id: "B" }] };
    const path = "/club/c/event/e/gelaendeplan/export?plan=p&hideZones=b,z";
    expect(JSON.parse(withoutHiddenAreas(JSON.stringify(answer), path))).toEqual({ ...answer, legacy_areas: [{ id: "a" }] });
    expect(withoutHiddenAreas("<html>", path)).toBe("<html>");
    expect(withoutHiddenAreas(JSON.stringify(answer), "/club/c/event/e/gelaendeplan/export?plan=p")).toBe(JSON.stringify(answer));
  });

  test("finds the frame where the page's map puts it", () => {
    // Zoom 0: 1000 × 500 points in a map of 1100 × 700.
    expect(frameInMap({ crs: "image", min_x: 0, min_y: 0, max_x: 1000, max_y: 500 }, { width: 1100, height: 700 })).toEqual({ x: 50, y: 100, width: 1000, height: 500 });
    const geo = frameInMap({ crs: "geo", min_x: 11.499, min_y: 48.0992, max_x: 11.5018, max_y: 48.1009 }, { width: 1310, height: 726 });
    expect(geo.height).toBeLessThanOrEqual(702);
    expect(geo.height * 2 ** 0.25).toBeGreaterThan(702);
    expect(geo.x * 2 + geo.width).toBeCloseTo(1310);
  });

  test("a large floor plan gets a window that holds it, a too large one is refused", () => {
    expect(windowSize(null)).toEqual({ width: 1440, height: 1100, scale: 2 });
    const frame = { crs: "image" as const, min_x: 0, min_y: 0, max_x: 3000, max_y: 1000 };
    const size = windowSize(frame);
    expect(size.width).toBeGreaterThan(3024);
    expect(size.scale).toBe(1);
    expect(largerWindow(frame, { width: 3024, height: 1024 }, size)).toBeNull();
    expect(largerWindow(frame, { width: 2924, height: 1024 }, size)?.width).toBe(size.width + 100);
    const huge = { ...frame, max_x: 20_000 };
    expect(() => largerWindow(huge, { width: 7_900, height: 1024 }, windowSize(huge))).toThrow("zu groß");
  });

  // compose
  test("a name is text on the picture, never markup, and the page loads nothing else", () => {
    const html = labelledHtml("data:image/png;base64,AA", [{ text: "<img src=x onerror=1>\"&", kind: "zone", x: 0.1, y: 0.2 }], true);
    expect(html).toContain("&lt;img src=x onerror=1&gt;&quot;&amp;");
    expect(html).toContain("default-src 'none'; img-src data:");
    expect(html).toContain("left:10.00%;top:20.00%");
    expect(labelledHtml("data:,", [], false)).not.toContain('class="dot"');
  });
  // /compose
});

describe("browser", () => {
  test("takes an installed Edge or Chrome, else says what is missing", () => {
    const edge = join("C:\\Programme", "Microsoft\\Edge\\Application\\msedge.exe");
    expect(findBrowser({ ProgramFiles: "C:\\Programme" }, "win32", (path) => path === edge)).toBe(edge);
    expect(findBrowser({ PATH: "/usr/bin" }, "linux", (path) => path.endsWith("chromium"))).toContain("chromium");
    expect(() => findBrowser({}, "linux", () => false)).toThrow("Chrome, Edge oder Chromium");
    expect(() => findBrowser({ COMVENIO_BROWSER: "/fehlt" }, "linux", () => false)).toThrow("COMVENIO_BROWSER");
  });
});
