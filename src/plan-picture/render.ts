// The pictures of the site plan (cai.plan.11): the export page of the web app as PNG and PDF.
// Everything is drawn by the browser on this computer; nothing is uploaded.
import { PDFDocument } from "pdf-lib";

import { PublicCliError } from "../errors.ts";
import { evaluate, screenshot, type BrowserPage, type LocalBrowser, type Rect } from "./browser.ts";

/** Another web app than the one of the sign-in, for a local web app. https, or http on this computer. */
export const WEB_BASE_ENV = "COMVENIO_WEB_BASE";
const WEB_BASES: Readonly<Record<string, string>> = { prod: "https://web.comvenio.app", dev: "https://web.dev.comvenio.app" };

export function webBase(environment: string, env: NodeJS.ProcessEnv = process.env): string {
  const named = env[WEB_BASE_ENV]?.trim();
  if (named) {
    const url = URL.canParse(named) ? new URL(named) : null;
    const local = url?.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url && (url.protocol === "https:" || local)) return url.origin;
    throw new Error(`${WEB_BASE_ENV} muss eine https-Adresse oder eine Adresse auf diesem Rechner sein.`);
  }
  const base = WEB_BASES[environment];
  if (!base) throw new Error("Für die Umgebung dieser Anmeldung ist keine Web-App bekannt.");
  return base;
}

export type PageHead = { event_title: string | null; club: { name: string | null; logo_url: string | null } };
export type Frame = { crs: "geo" | "image"; min_x: number; min_y: number; max_x: number; max_y: number };

export type PagePicture = {
  base: string;
  page_path: string;
  /** Title and club for the head of the page; without a sign-in the page cannot read them itself. */
  head: PageHead;
  aerial_image: boolean;
  /** The frame of the plan: an image plan needs a window that holds it. */
  frame: Frame | null;
  /** Only the plan inside its frame, without head and border: the template for an image model. */
  crop: boolean;
};

const ESRI = /(?:^|\.)arcgisonline\.com$/iu;
const READY_LIMIT_MS = 60_000;
const QUIET_MS = 1_000;
const MAP_SHARE = 0.66;
const FIT_PADDING = 12;

/**
 * Which requests of the export page go out. The page needs the web app and Comvenio, and images (a floor plan, a logo)
 * from their storage; the aerial image only when it was asked for. Anything else stays blocked.
 */
export function requestAllowed(url: string, type: string, base: string, aerial: boolean): boolean {
  if (/^(?:data|blob):/iu.test(url)) return true;
  if (!URL.canParse(url)) return false;
  const { hostname, origin } = new URL(url);
  if (ESRI.test(hostname)) return aerial;
  if (origin === base || hostname === "comvenio.app" || hostname.endsWith(".comvenio.app")) return true;
  return type === "Image" && url.startsWith("https://");
}

/** The answers the page cannot read without a sign-in: the event's title, the club's name and logo. */
function headAnswer(url: string, picture: PagePicture): Record<string, unknown> | null {
  const [, clubId, eventId] = /^\/club\/([^/]+)\/event\/([^/]+)\//u.exec(picture.page_path) ?? [];
  const path = URL.canParse(url) ? new URL(url).pathname : "";
  if (eventId && path.endsWith(`/events/${eventId}`)) return { id: eventId, club_id: clubId, title: picture.head.event_title ?? "Veranstaltung" };
  if (clubId && path.endsWith(`/clubs/${clubId}`)) return { id: clubId, name: picture.head.club.name, logo_url: picture.head.club.logo_url };
  return null;
}

/** Leaflet's web map projection and its plain one for a floor plan, in pixels at zoom 0. */
function project(crs: Frame["crs"], x: number, y: number): [number, number] {
  if (crs === "image") return [x, -y];
  const lat = Math.max(Math.min(y, 85.0511287798), -85.0511287798) * Math.PI / 180;
  return [(x + 180) / 360 * 256, (0.5 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / (2 * Math.PI)) * 256];
}

/** Where the frame lies in the map of the export page, which fits it with a padding of 12 and quarter zoom steps. */
export function frameInMap(frame: Frame, map: { width: number; height: number }): Rect {
  const [left, bottom] = project(frame.crs, frame.min_x, frame.min_y);
  const [right, top] = project(frame.crs, frame.max_x, frame.max_y);
  const scale = Math.min((map.width - 2 * FIT_PADDING) / (right - left), (map.height - 2 * FIT_PADDING) / (bottom - top));
  const near = Math.round(Math.log2(scale) / 0.0025) * 0.0025;
  const zoom = Math.max(0, Math.min(frame.crs === "geo" ? 21 : Infinity, Math.floor(near / 0.25) * 0.25));
  const width = (right - left) * 2 ** zoom;
  const height = (bottom - top) * 2 ** zoom;
  return { x: (map.width - width) / 2, y: (map.height - height) / 2, width, height };
}

export type Window = { width: number; height: number; scale: number };
const WINDOW_LIMIT = 8_000;
const TOO_LARGE = "Der Grundriss ist für ein Bild zu groß (höchstens etwa 7.500 Pixel breit und 5.000 Pixel hoch).";
const windowOf = (width: number, height: number): Window =>
  ({ width: Math.min(WINDOW_LIMIT, width), height: Math.min(WINDOW_LIMIT, height), scale: Math.max(width, height) > 2_400 ? 1 : 2 });

/** The page does not zoom a floor plan out below one pixel per point: a large one needs a large window. */
export function windowSize(frame: Frame | null): Window {
  if (frame?.crs !== "image") return windowOf(1_440, 1_100);
  const wide = frame.max_x - frame.min_x + 2 * FIT_PADDING;
  const high = frame.max_y - frame.min_y + 2 * FIT_PADDING;
  return windowOf(Math.ceil(Math.max(1_440, wide + 300)), Math.ceil(Math.max(1_100, (high + 10) / MAP_SHARE)));
}

/** A larger window when the map the page gave is still too small for the floor plan, else null. */
export function largerWindow(frame: Frame | null, map: { width: number; height: number }, size: Window): Window | null {
  if (frame?.crs !== "image") return null;
  const wide = Math.ceil(frame.max_x - frame.min_x + 2 * FIT_PADDING - map.width);
  const high = Math.ceil((frame.max_y - frame.min_y + 2 * FIT_PADDING - map.height) / MAP_SHARE);
  if (wide <= 0 && high <= 0) return null;
  const next = windowOf(size.width + Math.max(0, wide), size.height + Math.max(0, high));
  if (next.width === size.width && next.height === size.height) throw new Error(TOO_LARGE);
  return next;
}

async function preparePage(page: BrowserPage, picture: PagePicture): Promise<() => number> {
  let lastTraffic = Date.now();
  const open = new Set<string>();
  page.on("Network.requestWillBeSent", (event) => { open.add(String(event.requestId)); lastTraffic = Date.now(); });
  for (const end of ["Network.loadingFinished", "Network.loadingFailed"]) {
    page.on(end, (event) => { open.delete(String(event.requestId)); lastTraffic = Date.now(); });
  }
  page.on("Fetch.requestPaused", (event) => {
    const requestId = event.requestId;
    const request = event.request as { url: string; method: string; headers: Record<string, string> };
    const answer = headAnswer(request.url, picture);
    const cors = [
      { name: "Access-Control-Allow-Origin", value: picture.base },
      { name: "Access-Control-Allow-Credentials", value: "true" },
      { name: "Access-Control-Allow-Methods", value: "GET, OPTIONS" },
      { name: "Access-Control-Allow-Headers", value: request.headers["Access-Control-Request-Headers"] ?? request.headers["access-control-request-headers"] ?? "Authorization, Content-Type" },
    ];
    const step = answer
      ? page.send("Fetch.fulfillRequest", {
        requestId, responseCode: request.method === "OPTIONS" ? 204 : 200,
        responseHeaders: [...cors, { name: "Content-Type", value: "application/json" }],
        ...(request.method === "OPTIONS" ? {} : { body: Buffer.from(JSON.stringify(answer), "utf8").toString("base64") }),
      })
      : requestAllowed(request.url, String(event.resourceType), picture.base, picture.aerial_image)
        ? page.send("Fetch.continueRequest", { requestId })
        : page.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
    // The page may be gone meanwhile; what is missing shows in the wait below.
    void step.catch(() => undefined);
  });
  await page.send("Network.enable");
  await page.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  return () => (open.size > 0 ? 0 : Date.now() - lastTraffic);
}

const MAP = '[data-export-ready="1"] .leaflet-container';
type PageState = { ready: boolean; title: string; open: number; broken: number };
// An older web app asks for the aerial image by itself: its blocked tiles are no missing pictures.
const pageState = (aerial: boolean) => `(() => {
  const view = document.querySelector('[data-export-ready="1"]');
  const images = view ? [...view.querySelectorAll("img${aerial ? "" : ":not(.leaflet-tile)"}")] : [];
  return {
    ready: !!view && !!view.querySelector(".leaflet-container"),
    title: view ? view.innerText : "",
    open: images.filter((image) => !image.complete).length + (document.fonts.status === "loaded" ? 0 : 1),
    broken: images.filter((image) => image.complete && image.naturalWidth === 0).length,
  };
})()`;

const AERIAL_CLICK = `(() => {
  const button = [...document.querySelectorAll("[data-klick-freigabe] button")].find((entry) => /luftbild|aerial/iu.test(entry.textContent ?? ""));
  button?.click();
  return !!button;
})()`;

// The web app shows the page in a frame of limited width that scrolls; the picture needs the whole plan at once.
const FULL_SIZE = `(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(":has([data-export-ready]) { max-width: none !important; max-height: none !important; height: auto !important; overflow: visible !important; }");
  document.adoptedStyleSheets = [sheet];
})()`;

// Only the plan belongs in the picture: notices over the page (cookies) are not answered, just left out, and the buttons
// of the map as well. The source of an aerial image stays on the export.
const PLAN_ONLY = `(() => {
  for (let part = document.querySelector('[data-export-ready="1"]'); part && part !== document.body; part = part.parentElement) {
    for (const other of part.parentElement.children) if (other !== part) other.style.setProperty("opacity", "0", "important");
  }
  for (const part of document.querySelectorAll(".leaflet-control-container .leaflet-control:not(.leaflet-control-attribution)")) part.style.display = "none";
})()`;

const rectOf = (selector: string) => `(() => {
  const box = document.querySelector(${JSON.stringify(selector)});
  const rect = box.getBoundingClientRect();
  return { x: rect.x + scrollX + box.clientLeft, y: rect.y + scrollY + box.clientTop, width: box.clientWidth, height: box.clientHeight };
})()`;

/** Opens the export page and gives its picture, once everything on it has loaded. */
export async function pagePicture(browser: LocalBrowser, picture: PagePicture): Promise<{ png: Uint8Array; missing_images: number }> {
  const page = await browser.page();
  await page.send("Page.enable");
  const quietFor = await preparePage(page, picture);
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: FULL_SIZE });
  let size = windowSize(picture.frame);
  let state = await showPage(page, picture, size, quietFor);
  let map = await evaluate<Rect>(page, rectOf(MAP));
  const larger = largerWindow(picture.frame, map, size);
  if (larger) {
    size = larger;
    state = await showPage(page, picture, size, quietFor);
    map = await evaluate<Rect>(page, rectOf(MAP));
    if (largerWindow(picture.frame, map, size)) throw new Error(TOO_LARGE);
  }
  await evaluate(page, PLAN_ONLY);
  if (!picture.crop) return { png: await screenshot(page, await evaluate<Rect>(page, rectOf('[data-export-ready="1"]'))), missing_images: state.broken };

  // The template is the plan alone, exactly its frame.
  await evaluate(page, `(() => { for (const part of document.querySelectorAll(".leaflet-control-container")) part.style.display = "none"; })()`);
  const inside = frameInMap(picture.frame!, map);
  return { png: await screenshot(page, { ...inside, x: map.x + inside.x, y: map.y + inside.y }), missing_images: state.broken };
}

/** Loads the page in this window and waits until everything on it is there. */
async function showPage(page: BrowserPage, picture: PagePicture, size: Window, quietFor: () => number): Promise<PageState> {
  await page.send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: size.scale, mobile: false });
  await page.send("Page.navigate", { url: `${picture.base}${picture.page_path}` });
  const until = Date.now() + READY_LIMIT_MS;
  let clicked = !picture.aerial_image;
  let state: PageState = { ready: false, title: "", open: 0, broken: 0 };
  for (;;) {
    await Bun.sleep(200);
    // Between two documents there is nothing to ask.
    state = await evaluate<PageState>(page, pageState(picture.aerial_image)).catch(() => ({ ready: false, title: "", open: 0, broken: 0 }));
    if (state.ready && !clicked) {
      // An older web app has no such button and loads the aerial image by itself.
      await evaluate(page, AERIAL_CLICK);
      clicked = true;
      continue;
    }
    if (state.ready && state.open === 0 && quietFor() >= QUIET_MS) return state;
    if (Date.now() > until) {
      const detail = state.ready
        ? "Der Lageplan wurde nicht vollständig geladen; es wurde kein Bild gespeichert."
        : "Die Web-App hat den Lageplan nicht angezeigt; es wurde kein Bild gespeichert.";
      throw new PublicCliError("UPSTREAM_UNAVAILABLE", detail, { detail });
    }
  }
}

/** One picture on one page, A4 in the picture's direction. */
export async function pictureAsPdf(png: Uint8Array): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const image = await pdf.embedPng(png);
  const [width, height] = image.width >= image.height ? [841.89, 595.28] : [595.28, 841.89];
  const margin = 20;
  const ratio = Math.min((width - 2 * margin) / image.width, (height - 2 * margin) / image.height);
  const page = pdf.addPage([width, height]);
  page.drawImage(image, {
    x: (width - image.width * ratio) / 2, y: (height - image.height * ratio) / 2, width: image.width * ratio, height: image.height * ratio,
  });
  return pdf.save();
}
