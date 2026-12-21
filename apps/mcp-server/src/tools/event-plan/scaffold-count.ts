/**
 * Slot count rule of the free event page (contract event-seite-geruest v4 § 7, § 12 step 4).
 *
 * Per stored phase row and per preview, once the service has released stage 2:
 *
 *     header         20   counted apart
 *     main skeleton  60   slots outside views, dialogs and templates
 *     per view       20   data-cv-ansicht
 *     per dialog     10   data-cv-dialog
 *     per template   20   data-cv-vorlage (counts like a view, once)
 *     sum           200   all of the above, without the header
 *
 * Before stage 2 the old rule holds: 60 slots in all, header 20.
 *
 * A slot is a key of `slots`. It counts in the part of its first data-slot element outside a
 * data anchor; a key without such an element counts in the main skeleton, so every key counts at
 * least once. A data anchor is one slot; the template inside it never counts. A part is the
 * outermost element with data-cv-ansicht, data-cv-dialog or data-cv-vorlage outside a data
 * anchor; the header has no parts. The parse follows the service's stack parser (Python
 * html.parser): no implied end tags, an end tag closes back to its last open element, an
 * unmatched end tag is ignored. Shared cases: tests/fixtures/zaehlregel_faelle.json.
 *
 * The CLI does not know which stage the service runs. Its own check therefore refuses only what
 * the service refuses in every stage (`slotPrecheck`); everything else is the service's answer.
 */

/**
 * The highest stage whose forms this CLI knows; sent as rules_version by set and preview (v4 § 12).
 * Stage 3: assets, img/SVG image with data-datei and the slot event.speisekarte (v4 § 5, § 6 E8).
 * Stage 6 (event-seite-geruest v5.1 § 1): the template festtag and the slots event.hier,
 * event.tischplan and event.karten_alle of v5. Writer stage 7 (event-seite-geruest v5.4 § 1, § 2,
 * v5.4.1 § 3): the slot kind video and the attributes data-nav-leiste, data-nav-leiste-breite and
 * data-nav-scheibe of v4 stage 4. Writer stage 8 (event-seite-geruest v5.6 § 1.3): the platform block
 * event.powered. Writer stage 9 (event-copy v1 § 1.4): the copy slot event.copy. Writer stage 10 (publication v2
 * § 11.1): the frame slot rahmen of an app of the same event.
 * The connector sends min(formen_stand, 10); without formen_stand it sends 6. 4 and 5 carry no forms (v5.4 § 1, § 4.1).
 * An event-service before v5.4 takes 0 to 6 only and refuses 7 with 422; one before v5.6 refuses 8, one
 * before event-copy v1 refuses 9, one before publication v2 refuses 10.
 */
export const SCAFFOLD_WRITER_STAGE = 10;
/** v5.4 § 2, v5.4.1 § 3: the writer stage of the forms of v4 stage 4. */
const STAGE7 = 7;
/** v5.6 § 1.3: the slot kinds of writer stage 8. */
const STAGE8_SLOT_KINDS = new Set(["event.powered"]);
/** event-copy v1 § 1.4: the slot kinds of writer stage 9 (counted in slots and header.slots, like the service). */
const STAGE9_SLOT_KINDS = new Set(["event.copy"]);
/** publication v2 § 11.1: the slot kinds of writer stage 10 (body only; the service searches slots and header.slots). */
const STAGE10_SLOT_KINDS = new Set(["rahmen"]);
/** v5.4 § 4.1: what set and preview send when the caller names no formen_stand (the stage before 7, unchanged by v5.6). */
export const DEFAULT_WRITER_STAGE = 6;
/** v5.4 § 4.1: rules_version = min(formen_stand, SCAFFOLD_WRITER_STAGE); without formen_stand 6. */
export function writerStage(formenStand: unknown): number {
  return typeof formenStand === "number" && Number.isInteger(formenStand) && formenStand >= 0
    ? Math.min(formenStand, SCAFFOLD_WRITER_STAGE)
    : DEFAULT_WRITER_STAGE;
}
/** The stage from which the count rule of § 7 applies on the service. */
export const COUNT_RULE_STAGE = 2;

export const SCAFFOLD_LIMITS = { header: 20, main: 60, sum: 200, oldTotal: 60 } as const;
type PartKind = "ansicht" | "dialog" | "vorlage";
const PART_ATTRS: ReadonlyArray<readonly [string, PartKind, number]> = [
  ["data-cv-ansicht", "ansicht", 20],
  ["data-cv-dialog", "dialog", 10],
  ["data-cv-vorlage", "vorlage", 20],
];
const LIMIT_OF_KIND: Readonly<Record<PartKind, number>> = { ansicht: 20, dialog: 10, vorlage: 20 };

/** The fixed words after "scaffold_too_large: " (event-service geruest_zaehlregel). */
export type SlotPartWord = "slots_haupt" | "slots_ansicht" | "slots_dialog" | "slots_vorlage" | "slots_summe" | "slots_kopf";
export const SLOT_PART_WORDS: readonly SlotPartWord[] = ["slots_haupt", "slots_ansicht", "slots_dialog", "slots_vorlage", "slots_summe", "slots_kopf"];

export type CountedPart = { kind: PartKind; name: string; keys: string[] };
export type SlotCount = { main: string[]; parts: CountedPart[]; total: number };
type Slots = Record<string, unknown>;

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
// html.parser keeps the content of these elements as text: no tag inside them counts.
const CDATA = new Set(["script", "style"]);

type Tag = { kind: "start"; name: string; attrs: Map<string, string | null>; selfClosing: boolean } | { kind: "end"; name: string };

const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
/** Attribute values as html.parser hands them over (character references resolved). */
function unescape(value: string): string {
  return value.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);?/gu, (whole, ref: string) => {
    if (ref.startsWith("#")) {
      const code = ref[1] === "x" || ref[1] === "X" ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[ref.toLowerCase()] ?? whole;
  });
}

/** Start and end tags in document order; comments, declarations and text are skipped. */
function* tags(html: string): Generator<Tag> {
  const length = html.length;
  let at = 0;
  while (at < length) {
    const open = html.indexOf("<", at);
    if (open < 0) return;
    const next = html[open + 1] ?? "";
    if (html.startsWith("<!--", open)) {
      const close = html.indexOf("-->", open + 4);
      if (close < 0) return;
      at = close + 3;
      continue;
    }
    if (next === "!" || next === "?") {
      const close = html.indexOf(">", open + 2);
      if (close < 0) return;
      at = close + 1;
      continue;
    }
    if (next === "/") {
      const match = /^<\/([a-zA-Z][^\t\n\r\f />\0]*)[^>]*>/u.exec(html.slice(open, open + 512));
      if (!match) {
        at = open + 2;
        continue;
      }
      yield { kind: "end", name: match[1]!.toLowerCase() };
      at = open + match[0].length;
      continue;
    }
    const nameMatch = /^<([a-zA-Z][^\t\n\r\f />\0]*)/u.exec(html.slice(open, open + 256));
    if (!nameMatch) {
      at = open + 1;
      continue;
    }
    const name = nameMatch[1]!.toLowerCase();
    let pos = open + nameMatch[0].length;
    const attrs = new Map<string, string | null>();
    let selfClosing = false;
    let closed = false;
    while (pos < length) {
      const char = html[pos]!;
      if (char === ">") {
        closed = true;
        pos += 1;
        break;
      }
      if (/[\s/]/u.test(char)) {
        if (char === "/" && html[pos + 1] === ">") {
          selfClosing = true;
          closed = true;
          pos += 2;
          break;
        }
        pos += 1;
        continue;
      }
      let end = pos;
      while (end < length && !/[\s/>=]/u.test(html[end]!)) end += 1;
      if (end === pos) end = pos + 1; // a lone "=": skip it like html.parser
      const attrName = html.slice(pos, end).toLowerCase();
      pos = end;
      let probe = pos;
      while (probe < length && /\s/u.test(html[probe]!)) probe += 1;
      if (html[probe] === "=") {
        probe += 1;
        while (probe < length && /\s/u.test(html[probe]!)) probe += 1;
        const quote = html[probe];
        let value: string;
        if (quote === "\"" || quote === "'") {
          const close = html.indexOf(quote, probe + 1);
          const stop = close < 0 ? length : close;
          value = html.slice(probe + 1, stop);
          pos = close < 0 ? length : close + 1;
        } else {
          let stop = probe;
          while (stop < length && !/[\s>]/u.test(html[stop]!)) stop += 1;
          value = html.slice(probe, stop);
          pos = stop;
        }
        attrs.set(attrName, unescape(value));
      } else {
        attrs.set(attrName, null);
      }
    }
    if (!closed) return;
    yield { kind: "start", name, attrs, selfClosing };
    at = pos;
    if (CDATA.has(name) && !selfClosing) {
      const close = html.toLowerCase().indexOf(`</${name}`, at);
      if (close < 0) return;
      at = close;
    }
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isAnchor = (entry: unknown) => isRecord(entry) && entry.kind === "data";

/** The slots of the skeleton body per part (§ 7). */
export function countSlots(html: string, slots: Slots): SlotCount {
  // (tag, part index or null, inside an anchor)
  const stack: Array<[string, number | null, boolean]> = [];
  const parts: CountedPart[] = [];
  const placed = new Map<string, Set<number | null>>();
  const order: Array<[string, number | null]> = [];
  for (const tag of tags(html ?? "")) {
    if (tag.kind === "end") {
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stack[index]![0] === tag.name) {
          stack.length = index;
          break;
        }
      }
      continue;
    }
    let [part, inAnchor] = stack.length === 0 ? [null, false] as const : [stack.at(-1)![1], stack.at(-1)![2]] as const;
    const key = tag.attrs.get("data-slot");
    let anchor = false;
    if (key !== undefined && key !== null && !inAnchor) {
      const seen = placed.get(key) ?? new Set<number | null>();
      if (!seen.has(part)) {
        seen.add(part);
        placed.set(key, seen);
        order.push([key, part]);
      }
      anchor = Object.hasOwn(slots, key) && isAnchor(slots[key]);
    }
    if (part === null && !inAnchor) {
      for (const [attr, kind] of PART_ATTRS) {
        if (tag.attrs.has(attr)) {
          parts.push({ kind, name: tag.attrs.get(attr) ?? "", keys: [] });
          part = parts.length - 1;
          break;
        }
      }
    }
    const isVoid = tag.selfClosing || VOID.has(tag.name);
    if (!isVoid) stack.push([tag.name, part, inAnchor || anchor]);
  }
  const main: string[] = [];
  for (const [key, part] of order) {
    if (!Object.hasOwn(slots, key)) continue; // an element without a slot entry is the design check's refusal
    if (part === null) main.push(key);
    else parts[part]!.keys.push(key);
  }
  for (const key of Object.keys(slots)) if (!placed.has(key)) main.push(key);
  return { main, parts, total: main.length + parts.reduce((sum, part) => sum + part.keys.length, 0) };
}

/** The first part over its limit (main skeleton, parts in document order, sum), or null. */
export function slotOverflow(html: string, slots: Slots): Exclude<SlotPartWord, "slots_kopf"> | null {
  const counted = countSlots(html, slots);
  if (counted.main.length > SCAFFOLD_LIMITS.main) return "slots_haupt";
  for (const part of counted.parts) if (part.keys.length > LIMIT_OF_KIND[part.kind]) return `slots_${part.kind}`;
  if (counted.total > SCAFFOLD_LIMITS.sum) return "slots_summe";
  return null;
}

export type ScaffoldSlotsInput = { html: string; slots: Slots; header: { html?: string; slots: Slots } | null };

/**
 * The service's answer on the slot counts at the given stage: null, or the 413 detail
 * ("scaffold_too_large", from stage 2 with the part). Body first, then the header.
 */
export function serviceSlotAnswer(input: ScaffoldSlotsInput, stage: number): string | null {
  const countRule = stage >= COUNT_RULE_STAGE;
  if (countRule) {
    const word = slotOverflow(input.html, input.slots);
    if (word !== null) return `scaffold_too_large: ${word}`;
  } else if (Object.keys(input.slots).length > SCAFFOLD_LIMITS.oldTotal) {
    return "scaffold_too_large";
  }
  if (input.header && Object.keys(input.header.slots).length > SCAFFOLD_LIMITS.header) {
    return countRule ? "scaffold_too_large: slots_kopf" : "scaffold_too_large";
  }
  return null;
}

export type SlotRefusal = { word: SlotPartWord; message: string };
const MESSAGES: Readonly<Record<SlotPartWord, string>> = {
  slots_haupt: `Zu viele Slots im Hauptgerüst: höchstens ${SCAFFOLD_LIMITS.main} außerhalb von Ansichten, Dialogen und Vorlagen.`,
  slots_ansicht: "Zu viele Slots in einer Ansicht (data-cv-ansicht): höchstens 20 je Ansicht.",
  slots_dialog: "Zu viele Slots in einem Dialog (data-cv-dialog): höchstens 10 je Dialog.",
  slots_vorlage: "Zu viele Slots in einer Vorlage (data-cv-vorlage): höchstens 20 je Vorlage.",
  slots_summe: `Zu viele Slots: höchstens ${SCAFFOLD_LIMITS.sum} ohne den Kopf.`,
  slots_kopf: `Höchstens ${SCAFFOLD_LIMITS.header} Slots im Kopf.`,
};

/**
 * The CLI's own check before the call: refused only when the service refuses in every stage
 * (before stage 2 and from stage 2 on), so the CLI is never stricter than the service it talks
 * to. The message names the part of § 7.
 */
export function slotPrecheck(input: ScaffoldSlotsInput): SlotRefusal | null {
  const before = serviceSlotAnswer(input, 0);
  const after = serviceSlotAnswer(input, COUNT_RULE_STAGE);
  if (before === null || after === null) return null;
  const word = after.slice("scaffold_too_large: ".length) as SlotPartWord;
  return { word, message: MESSAGES[word] };
}

/** v5.4 § 2, v5.4.1 § 3: the forms of writer stage 7, recognised by name like the event-service does. */
const STAGE7_SLOT_KINDS = new Set(["video"]);
const STAGE7_ATTRS = new Set(["data-nav-leiste", "data-nav-leiste-breite", "data-nav-scheibe"]);
function htmlHasStage7(html: unknown): boolean {
  if (typeof html !== "string" || !html.toLowerCase().includes("data-nav-")) return false;
  for (const tag of tags(html)) {
    if (tag.kind === "start" && [...tag.attrs.keys()].some((name) => STAGE7_ATTRS.has(name))) return true;
  }
  return false;
}
function slotsHaveKind(slots: unknown, kinds: ReadonlySet<string>): boolean {
  const entries = Array.isArray(slots) ? slots : isRecord(slots) ? Object.values(slots) : [];
  return entries.some((entry) => isRecord(entry) && typeof entry.kind === "string" && kinds.has(entry.kind));
}
function slotsHaveStage7(slots: unknown): boolean {
  const entries = Array.isArray(slots) ? slots : isRecord(slots) ? Object.values(slots) : [];
  return entries.some((entry) => isRecord(entry) && (
    (typeof entry.kind === "string" && STAGE7_SLOT_KINDS.has(entry.kind))
    || (entry.kind === "text" && isRecord(entry.config) && htmlHasStage7(entry.config.content))
  ));
}
/**
 * The writer stage a stored skeleton needs (v5.4 § 4.1: show names it): 10 when the slots or the header slots hold
 * rahmen (publication v2 § 11.1); else 9 when the slots or the header
 * slots hold event.copy (event-copy v1 § 1.4); else 8 when the slots or the header
 * slots hold event.powered (v5.6 § 1.3); else 7 when html, slots, the header or the rich text of a
 * text slot holds a form of v5.4 § 2 / v5.4.1 § 3; else null. Search
 * places as the event-service (geruest_zaehlregel.forms_stage); look-alikes such as
 * data-nav-leisten, data-nav-link, video_x or event.video do not count.
 */
export function neededWriterStage(row: { html?: unknown; slots?: unknown; header?: unknown }): number | null {
  const header = isRecord(row.header) ? row.header : null;
  if (slotsHaveKind(row.slots, STAGE10_SLOT_KINDS) || (header !== null && slotsHaveKind(header.slots, STAGE10_SLOT_KINDS))) return 10;
  if (slotsHaveKind(row.slots, STAGE9_SLOT_KINDS) || (header !== null && slotsHaveKind(header.slots, STAGE9_SLOT_KINDS))) return 9;
  if (slotsHaveKind(row.slots, STAGE8_SLOT_KINDS) || (header !== null && slotsHaveKind(header.slots, STAGE8_SLOT_KINDS))) return 8;
  const found = htmlHasStage7(row.html) || slotsHaveStage7(row.slots)
    || (header !== null && (htmlHasStage7(header.html) || slotsHaveStage7(header.slots)));
  return found ? STAGE7 : null;
}
