// `comvenio action call cai.plan.11 --out <ordner>`: the answer of the connector becomes files on this computer.
// The connector checks club, event and visibility and names the page; the picture is drawn here (render.ts).
import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { findBrowser, openBrowser, type LocalBrowser } from "./browser.ts";
import { pagePicture, pictureAsPdf, webBase, type Frame, type PageHead } from "./render.ts";

type Json = Record<string, unknown>;

export const PLAN_EXPORT_ID = "cai.plan.11.export";
const PLAN_PICTURE_IDS: readonly string[] = [PLAN_EXPORT_ID];


export type PlanPictureOptions = { out?: string };
export type PreparedPlanPicture = { action_id: string; folder: string; browser_path: string };

/** Options and browser are checked before the sign-in is read: nothing is asked for a run that cannot end. */
export function preparePlanPicture(actionId: string | undefined, options: PlanPictureOptions, cwd: string = process.cwd()): PreparedPlanPicture | null {
  if (options.out === undefined) return null;
  if (actionId === undefined || !PLAN_PICTURE_IDS.includes(actionId)) {
    throw new Error(`--out ist nur für "action call ${PLAN_PICTURE_IDS.join("\" bzw. \"action call ")}" vorgesehen.`);
  }
  if (typeof options.out !== "string" || options.out.trim() === "") throw new Error("--out benötigt einen Ordner, in den das CLI die Dateien schreibt.");
  return { action_id: actionId, folder: resolve(cwd, options.out), browser_path: findBrowser() };
}

/** What to add to the answer when no files were asked for. */
export function planPictureHint(actionId: string, result: Json): Json {
  if (!PLAN_PICTURE_IDS.includes(actionId)) return result;
  return { ...result, files_not_saved: `Dieselbe Action mit --out <ordner> schreibt die Dateien auf diesen Rechner.` };
}

export type Draw = { open: (path: string) => Promise<LocalBrowser>; page: typeof pagePicture };
const DRAW: Draw = { open: openBrowser, page: pagePicture };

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
  const folder = join(prepared.folder, `lageplan-${time}`);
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
  const base = webBase(context.environment);
  context.progress?.("Zeichne das Bild auf diesem Rechner …");
  const browser = await draw.open(prepared.browser_path);
  try {
    const plans = answer.plans as Array<{ name: string | null; page_path: string; frame: Frame | null }>;
    for (const [index, plan] of plans.entries()) {
      const picture = await draw.page(browser, {
        base, page_path: plan.page_path, head: answer.head as PageHead, aerial_image: answer.aerial_image === true, frame: plan.frame, crop: false,
      });
      missing += picture.missing_images;
      const name = fileName(plan.name, "lageplan");
      await writePicture(plans.length > 1 ? `${index + 1}-${name}` : name, picture.png);
    }
  } finally {
    await browser.close();
  }
  return { ...result, files, ...(missing > 0 ? { files_warning: missingText(missing) } : {}) };
}

const missingText = (count: number): string => `${count} Bild(er) auf der Seite ließen sich nicht laden (etwa Logo, Grundriss oder Luftbild); bitte das Ergebnis ansehen.`;
