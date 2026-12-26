// `comvenio action call cai.plan.11|12|13 --out <ordner>`: the answer of the connector becomes files on this computer.
// The connector checks club, event and visibility and names the page; the picture is drawn here (render.ts).
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { findBrowser, openBrowser, type LocalBrowser } from "./browser.ts";
import { labelledPicture, pagePicture, pictureAsPdf, webBase, type Frame, type Label, type PageHead } from "./render.ts";

type Json = Record<string, unknown>;

export const PLAN_EXPORT_ID = "cai.plan.11.export";
export const PLAN_ILLUSTRATE_ID = "cai.plan.12.illustrate";
export const PLAN_COMPOSE_ID = "cai.plan.13.compose";
const PLAN_PICTURE_IDS: readonly string[] = [PLAN_EXPORT_ID, PLAN_ILLUSTRATE_ID, PLAN_COMPOSE_ID];

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export type PlanPictureOptions = { out?: string; image?: string };
export type PreparedPlanPicture = { action_id: string; folder: string; browser_path: string; image?: { bytes: Uint8Array; mime: string } };

/** The type by the first bytes, never by the name: only what the browser and the page may show. */
export function imageMime(bytes: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Reads exactly the file named. It stays on this computer. */
function readImage(path: string): { bytes: Uint8Array; mime: string } {
  const info = statSync(path, { throwIfNoEntry: false });
  if (!info?.isFile()) throw new Error("--image nennt keine vorhandene Datei.");
  if (info.size > MAX_IMAGE_BYTES) throw new Error("Das Bild aus --image ist größer als 25 MB.");
  const bytes = new Uint8Array(readFileSync(path));
  const mime = imageMime(bytes);
  if (!mime) throw new Error("--image braucht ein Bild als PNG, JPEG oder WebP.");
  return { bytes, mime };
}

/** Options, picture and browser are checked before the sign-in is read: nothing is asked for a run that cannot end. */
export function preparePlanPicture(actionId: string | undefined, options: PlanPictureOptions, cwd: string = process.cwd()): PreparedPlanPicture | null {
  if (options.out === undefined && options.image === undefined) return null;
  if (options.out !== undefined && (actionId === undefined || !PLAN_PICTURE_IDS.includes(actionId))) {
    throw new Error(`--out ist nur für "action call ${PLAN_PICTURE_IDS.join("\" bzw. \"action call ")}" vorgesehen.`);
  }
  if (options.image !== undefined && actionId !== PLAN_COMPOSE_ID) throw new Error(`--image ist nur für "action call ${PLAN_COMPOSE_ID}" vorgesehen.`);
  if (typeof options.out !== "string" || options.out.trim() === "") throw new Error("--out benötigt einen Ordner, in den das CLI die Dateien schreibt.");
  if (actionId !== PLAN_COMPOSE_ID) return { action_id: actionId!, folder: resolve(cwd, options.out), browser_path: findBrowser() };
  if (typeof options.image !== "string" || options.image.trim() === "") throw new Error("Zum Beschriften gehört das Bild: --image <bild>.");
  return { action_id: actionId, folder: resolve(cwd, options.out), image: readImage(resolve(cwd, options.image)), browser_path: findBrowser() };
}

/** What to add to the answer when no files were asked for. */
export function planPictureHint(actionId: string, result: Json): Json {
  if (!PLAN_PICTURE_IDS.includes(actionId)) return result;
  const options = actionId === PLAN_COMPOSE_ID ? "--image <bild> --out <ordner>" : "--out <ordner>";
  return { ...result, files_not_saved: `Dieselbe Action mit ${options} schreibt die Dateien auf diesen Rechner.` };
}

export type Draw = { open: (path: string) => Promise<LocalBrowser>; page: typeof pagePicture; labels: typeof labelledPicture };
const DRAW: Draw = { open: openBrowser, page: pagePicture, labels: labelledPicture };

const fileName = (value: unknown, fallback: string): string => {
  const name = typeof value === "string" ? value.normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 60) : "";
  return name || fallback;
};

export async function savePlanPicture(
  prepared: PreparedPlanPicture,
  result: Json,
  context: { environment: string; cwd?: string; now?: Date; progress?: (text: string) => void },
  draw: Draw = DRAW,
): Promise<Json> {
  const cwd = context.cwd ?? process.cwd();
  const answer = result.result as Json;
  const time = (context.now ?? new Date()).toISOString().replace(/[:.]/gu, "-");
  const kind = prepared.action_id === PLAN_EXPORT_ID ? "lageplan" : prepared.action_id === PLAN_ILLUSTRATE_ID ? "ki-vorlage" : "beschriftet";
  const folder = join(prepared.folder, `${kind}-${time}`);
  const files: string[] = [];
  // A folder of its own per run, and never over an existing file.
  const write = (name: string, content: Uint8Array | string) => {
    mkdirSync(folder, { recursive: true });
    const path = join(folder, name);
    writeFileSync(path, content, { flag: "wx" });
    files.push(relative(cwd, path) || path);
  };
  const writePicture = async (name: string, png: Uint8Array) => {
    if (answer.format !== "pdf") write(`${name}.png`, png);
    if (answer.format === "pdf" || answer.format === "both") write(`${name}.pdf`, await pictureAsPdf(png));
  };
  let missing = 0;
  const base = prepared.action_id === PLAN_COMPOSE_ID ? "" : webBase(context.environment);
  context.progress?.("Zeichne das Bild auf diesem Rechner …");
  const browser = await draw.open(prepared.browser_path);
  try {
    if (prepared.action_id === PLAN_EXPORT_ID) {
      const plans = answer.plans as Array<{ name: string | null; page_path: string; frame: Frame | null }>;
      for (const [index, plan] of plans.entries()) {
        const picture = await draw.page(browser, {
          base, page_path: plan.page_path, head: answer.head as PageHead, aerial_image: answer.aerial_image === true, frame: plan.frame, crop: false,
        });
        missing += picture.missing_images;
        const name = fileName(plan.name, "lageplan");
        await writePicture(plans.length > 1 ? `${index + 1}-${name}` : name, picture.png);
      }
    } else if (prepared.action_id === PLAN_ILLUSTRATE_ID) {
      const picture = await draw.page(browser, {
        base, page_path: String(answer.page_path), head: { event_title: null, club: { name: null, logo_url: null } },
        aerial_image: answer.aerial_image === true, frame: answer.frame as Frame, crop: true,
      });
      missing = picture.missing_images;
      const { prompt, notice, next_step: next, page_path: _page, aerial_image: _aerial, ...plan } = answer;
      write("vorlage.png", picture.png);
      write("plan.json", `${JSON.stringify(plan, null, 2)}\n`);
      write("auftrag.md", `${String(prompt)}\n`);
      // The settings of the next step as a file: a JSON text on the command line differs from shell to shell.
      write("beschriften.json", `${JSON.stringify((next as Json).input, null, 2)}\n`);
      const input = files.at(-1)!;
      return {
        ...result, files,
        ...(missing > 0 ? { files_warning: missingText(missing) } : {}),
        next_command: `comvenio action call ${PLAN_COMPOSE_ID} --input "@${input}" --image <bild> --out <ordner>`,
      };
    } else {
      await writePicture(fileName((answer.plan as Json).name, "lageplan"), await draw.labels(browser, prepared.image!, answer.labels as Label[], answer.draw_lines === true));
    }
  } finally {
    await browser.close();
  }
  return { ...result, files, ...(missing > 0 ? { files_warning: missingText(missing) } : {}) };
}

const missingText = (count: number): string => `${count} Bild(er) auf der Seite ließen sich nicht laden (etwa Logo, Grundriss oder Luftbild); bitte das Ergebnis ansehen.`;
