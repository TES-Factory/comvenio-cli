// --out of `action call cai.plan.11`: the picture is drawn and written on this computer.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PDFDocument } from "pdf-lib";

import { findBrowser, type LocalBrowser } from "../src/plan-picture/browser.ts";
import { planPictureHint, preparePlanPicture, savePlanPicture, type Draw } from "../src/plan-picture/files.ts";
import { frameInMap, largerWindow, requestAllowed, webBase, windowSize } from "../src/plan-picture/render.ts";

const folder = mkdtempSync(join(tmpdir(), "comvenio-plan-test-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
const now = new Date("2026-12-25T12:00:00Z");
const context = { environment: "dev", cwd: folder, now };

function drawing() {
  const seen: { pages: any[]; closed: number } = { pages: [], closed: 0 };
  const draw: Draw = {
    open: async () => ({ close: async () => { seen.closed += 1; } }) as unknown as LocalBrowser,
    page: async (_browser, picture) => { seen.pages.push(picture); return { png: PNG, missing_images: 0 }; },
  };
  return { seen, draw };
}
const prepared = (action_id: string, extra = {}) => ({ action_id, folder: join(folder, "aus"), browser_path: "browser", ...extra });

describe("options", () => {
  test("--out belongs to the plan pictures only", () => {
    expect(preparePlanPicture("cai.event.01.list", {})).toBeNull();
    expect(() => preparePlanPicture("cai.event.01.list", { out: "x" })).toThrow("--out ist nur für");
    expect(() => preparePlanPicture("cai.plan.11.export", { out: "" })).toThrow("--out benötigt");
  });

  test("without --out the answer says how to get the files", () => {
    expect(planPictureHint("cai.plan.11.export", {}).files_not_saved).toContain("--out <ordner>");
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
    expect(requestAllowed("https://storage.example/plan.png", "Image", base, false)).toBe(true);
    expect(requestAllowed("https://www.googletagmanager.com/gtag/js", "Script", base, true)).toBe(false);
    expect(requestAllowed("https://notcomvenio.app/x", "XHR", base, false)).toBe(false);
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
