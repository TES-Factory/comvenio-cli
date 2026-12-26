import { AREA_COLOR_ALLOWED, ASYNC_JOB_HANDLE_SCHEMA, isAreaPaletteColor } from "@comvenio/connector-contracts";
import { z } from "zod";

import { isIanaTimeZone } from "./calendar.ts";
import { FESTIVAL_SETUP_STEPS, festivalSetupAnswer, showsFollowUpState } from "./festival-setup.ts";
import { FESTIVAL_LEAD_MAX, festivalLeadAnswer, showsSentLead } from "./festival-lead.ts";
import { publicAddressAnswer, publicAddressCheckAnswer, showsSavedAddress, SUBPAGE_KEYS } from "./public-address.ts";
import { SCAFFOLD_LIMITS, slotPrecheck } from "./scaffold-count.ts";
import {
  showsConfirmed, showsRejected, showsWithdrawn, studioListOut, studioPreviewOut, studioPublicationDetailOut, studioPublicationWriteOut,
} from "./studio-publication.ts";
import type { K8ActionId, K8ActionSchemaContract, K8ResultCheck } from "./types.ts";

const uuid = z.string().uuid();
const nonEmpty = z.string().trim().min(1).max(500);
const shortText = z.string().trim().min(1).max(180);
const text = z.string().max(20_000);
/** A venue text as the event-service measures it: trimmed, at most `max` Unicode code points. */
const venueText = (max: number) =>
  z.string().trim().refine((value) => [...value].length <= max, `Höchstens ${max} Zeichen.`);
/**
 * One line of public plain text as the event-service checks it (homepage-datenanker v1.5 § 2.1,
 * § 4.1, plain_line.py): no control character (Unicode Cc, also embedded), trimmed, at most `max`
 * code points; blank means none.
 */
const plainLine = (max: number) =>
  z.string().refine((value) => !/\p{Cc}/u.test(value), "Keine Steuerzeichen (auch kein Zeilenumbruch).").trim()
    .refine((value) => [...value].length <= max, `Höchstens ${max} Zeichen.`);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const dateTime = z.string().datetime({ offset: true });
const timezone = z.string().min(3).max(100).refine(isIanaTimeZone, "IANA-Zeitzone erforderlich.");
const color = z.string().regex(/^#[0-9a-f]{6}$/iu);
const url = z.string().url().max(2_048);
const email = z.string().email().max(320);
const positive = z.number().positive();
const confirmation = z.object({ preview_id: uuid, confirmation_token: z.string().min(32).max(256) }).strict();
const club = { club_id: uuid } as const;
const confirmable = <T extends z.ZodRawShape>(shape: T) => z.object({ ...club, ...shape, confirmation: confirmation.optional() }).strict();
const plain = <T extends z.ZodRawShape>(shape: T) => z.object({ ...club, ...shape }).strict();
const branch = <N extends string, T extends z.ZodRawShape>(operation: N, shape: T, critical = false) =>
  critical ? confirmable({ operation: z.literal(operation), ...shape }) : plain({ operation: z.literal(operation), ...shape });
/** An address name as the event-service normalizes it (§ 3.1): the service decides; the CLI bounds the length only. */
const addressName = z.string().trim().min(1).max(100);
/** § 4.3: the body of check and set; `preview_confirmed` is not here: only the confirmation sends it. */
const publicAddressFields = {
  event_id: uuid.describe("Kennung des Events (ohne Eltern-Event, keine Vorlage)."),
  path: addressName.describe("Der Pfad der Adresse, etwa gruendungsfest. Comvenio macht ihn klein, ä/ö/ü/ß zu ae/oe/ue/ss, Leerraum zu Bindestrich; erlaubt sind a bis z, Ziffern und Bindestrich, 2 bis 63 Zeichen."),
  preview_title: z.string().trim().min(1).max(90).describe("Titel der Vorschau (1 bis 90 Zeichen). Er ist öffentlich: keine Namen, Telefonnummern oder Anschriften von Personen."),
  preview_description: z.string().trim().max(200).describe("Text der Vorschau (0 bis 200 Zeichen). Er ist öffentlich, wie der Titel."),
  preview_image_file_id: uuid.nullable().optional().describe("Bild aus der Vereinsablage (öffentlich, Typ Bild); ohne Bild erzeugt Comvenio eine Karte aus Titel, Text und Logo."),
  subpage_names: z.object({ map: addressName, program: addressName, area: addressName, moments: addressName, dj: addressName }).partial().strict().optional().describe("Eigene Namen der Unterseiten (Lageplan, Programm, Bereich, Momente, DJ); fehlende bleiben bei der Vorgabe."),
  take_over: z.boolean().optional().describe("true übernimmt einen früheren Pfadnamen eines anderen eigenen Events; braucht das Recht an beiden Events."),
} as const;
const union = (items: [z.ZodObject<any>, z.ZodObject<any>, ...z.ZodObject<any>[]]) => z.discriminatedUnion("operation", items);
const output = z.json();
/** event-copy v1 § 1.2 herkunft. */
const EVENT_COPY_ORIGINS = ["standard", "unerreichbar", "systemvorgabe", "planer"] as const;
/** cai.event.23 set and cai.club.41 set (event-copy v1 § 5.2): unchanged form, strings only, 1-100 keys. */
const copyValues = z.record(z.string().min(1).max(100), z.string().max(5_000))
  .refine((value) => Object.keys(value).length >= 1 && Object.keys(value).length <= 100)
  .describe("Schlüssel-Wert-Paare; nur Schlüssel, die eine Seite zeigen kann (operation keys). Comvenio prüft vor dem Senden.");
/** event-copy v1 § 2.1 Nr. 7, § 5.2: any stored name can be reset; key as before or keys. */
const copyResetNames = {
  key: z.string().min(1).max(100).optional().describe("Ein Schlüssel, wie bisher."),
  keys: z.array(z.string().max(10_000)).min(1).max(100).optional().describe("1 bis 100 gespeicherte Namen, auch nicht anzeigbare (aus list)."),
} as const;
const exactlyOneResetName = (value: { key?: unknown; keys?: unknown }, ctx: z.RefinementCtx) => {
  if ((value.key === undefined) === (value.keys === undefined)) {
    ctx.addIssue({ code: "custom", message: "Genau eines von key und keys angeben.", path: ["keys"] });
  }
};
/**
 * event-copy v1 § 3, § 5.4: the typed answers of the club stage (no open output, BUG da6abb50). A
 * stored value keeps its type down to a list or a flat object of plain values; anything nested
 * deeper the handler shows as its JSON text (copyValueShown).
 */
const copyPlain = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const COPY_VALUE_OUT = z.union([copyPlain, z.array(copyPlain), z.object({}).catchall(copyPlain)]);
// Built when the contracts are built: confirmationPreviewOut is declared further down.
const copyDefaultsOut = () => z.union([
  // reset asks for confirmation first (critical write).
  confirmationPreviewOut,
  z.object({
    fassung: z.string().max(40).optional(),
    eintraege: z.array(z.object({
      schluessel: z.string().max(10_000),
      typ: z.enum(["text", "liste", "zahl", "wahrheitswert", "objekt", "null"]),
      wert: COPY_VALUE_OUT,
      anzeigbar: z.boolean(),
      hinweis: z.string().max(40).optional(),
      anzeige: z.enum(["anzeigbar", "nicht anzeigbar"]),
    }).strip()).max(10_000),
  }).strip(),
  z.object({ entfernt: z.array(z.string().max(10_000)).max(100), fehlten: z.array(z.string().max(10_000)).max(100) }).strip(),
  // set: the stored map of the club stage (club-service answer).
  z.object({}).catchall(COPY_VALUE_OUT),
]);
const contract = (input: z.ZodType, result: z.ZodType = output, results?: Readonly<Record<string, K8ResultCheck>>): K8ActionSchemaContract => ({ input, output: result, ...(results ? { results } : {}) });

const localRange = z.object({
  from: date,
  to: date,
  timezone: timezone.default("Europe/Berlin"),
  from_inclusive: z.literal(true).default(true),
  to_exclusive: z.literal(true).default(true),
}).strict().refine((value) => value.from < value.to, "Der exklusive Endtag muss nach dem Starttag liegen.")
  // Checked here so a longer window is a VALIDATION_FAILED with this sentence; until
  // 2026-12-06 rangeQuery threw it later and the customer saw UNKNOWN_ERROR.
  .refine(
    (value) => (Date.parse(`${value.to}T00:00:00Z`) - Date.parse(`${value.from}T00:00:00Z`)) / 86_400_000 <= 366,
    "Ein Kalenderabruf darf höchstens 366 Tage umfassen; längere Zeiträume bitte in Jahresschritten abfragen.",
  );

const eventFields = {
  title: shortText,
  description: text.nullable().optional(),
  location: z.string().max(1_000).nullable().optional(),
  start_time: dateTime.nullable().optional(),
  end_time: dateTime.nullable().optional(),
  event_type: z.enum(["party", "meeting", "excursion", "training", "competition", "other"]),
  visibility_scope: z.enum(["public", "member", "private", "department", "invite_only"]),
  organizer_type: z.enum(["member", "external"]),
  organizer_member_id: uuid.nullable().optional(),
  external_name: z.string().max(300).nullable().optional(),
  external_email: email.nullable().optional(),
  status: z.enum(["draft", "planned", "confirmed", "archived", "cancelled"]).optional(),
  event_complexity: z.enum(["simple", "multi_day"]).default("simple"),
  has_protocol_support: z.boolean().default(false),
  has_counter_support: z.boolean().default(false),
  has_purchase_support: z.boolean().default(false),
  feature_profile: z.record(z.string().max(80), z.boolean()).refine((value) => Object.keys(value).length <= 30).nullable().optional(),
} as const;
const eventCreate = z.object({ department_id: uuid, ...eventFields }).strict()
  .refine((value) => value.end_time == null || value.start_time == null || Date.parse(value.end_time) >= Date.parse(value.start_time), "Event-Ende liegt vor dem Start.");
const childEventCreate = z.object({ department_id: uuid.optional(), ...eventFields }).strict();
/**
 * Fields of a festival day (homepage-datenanker v1.5 § 4.1, EventUpdate): set at the day's event,
 * public only in the festival's list of days and only while its programme is visible. null clears.
 * The image is checked by the service like the image of an area (day_image_invalid).
 */
export const DAY_IMAGE_KINDS = ["foto", "zeichnung"] as const;
const festivalDayFields = {
  day_title: plainLine(60).nullable().optional().describe("Titel des Festtags ohne Datum, z. B. \"Auftakt\"; höchstens 60 Zeichen. Ohne ihn gilt der Titel des Events."),
  day_color: z.string().regex(/^#[0-9a-f]{3}([0-9a-f]{3})?$/iu, "Farbe als #rgb oder #rrggbb.").nullable().optional().describe("Farbe des Festtags als #rgb oder #rrggbb; Comvenio speichert sie in Kleinbuchstaben."),
  day_image_file_id: uuid.nullable().optional().describe("Bild des Festtags aus der Vereinsablage (Typ Bild, öffentlich, fertig hochgeladen); null entfernt es."),
  day_image_alt: plainLine(200).nullable().optional().describe("Alternativtext des Festtagsbilds, höchstens 200 Zeichen."),
  day_image_credit: plainLine(120).nullable().optional().describe("Bildnachweis des Festtagsbilds, höchstens 120 Zeichen."),
  day_image_kind: z.enum(DAY_IMAGE_KINDS).nullable().optional().describe("foto oder zeichnung; ohne Wert gilt foto."),
};
const eventChanges = z.object({
  title: shortText.optional(), department_id: uuid.optional(), description: text.nullable().optional(), location: z.string().max(1_000).nullable().optional(),
  start_time: dateTime.nullable().optional(), end_time: dateTime.nullable().optional(), event_type: eventFields.event_type.optional(),
  visibility_scope: eventFields.visibility_scope.optional(), organizer_type: eventFields.organizer_type.optional(), organizer_member_id: uuid.nullable().optional(),
  external_name: z.string().max(300).nullable().optional(), external_email: email.nullable().optional(), status: eventFields.status,
  // Without the create default: .default("simple").optional() still fills "simple", so every update
  // turned a multi-day festival into a simple event (found 2026-12-08 with the venue test).
  event_complexity: z.enum(["simple", "multi_day"]).optional(), feature_profile: eventFields.feature_profile,
  has_protocol_support: z.boolean().optional(), has_counter_support: z.boolean().optional(), has_purchase_support: z.boolean().optional(),
  // Structured venue (event-weather-proxy v1.1 § 1, § 6): missing = unchanged, null = clear. The
  // read-only venue fields are not accepted; the service checks the pairs and answers venue_invalid.
  // Same order and measure as venue.py: trim first, then count Unicode code points; "" clears
  // (codex CLI 2026-12-08, finding 3).
  venue_street: venueText(200).nullable().optional(),
  venue_postal_code: venueText(20).nullable().optional(),
  venue_city: venueText(120).nullable().optional(),
  venue_country: z.string().trim().regex(/^(?:[A-Za-z]{2})?$/u).nullable().optional(),
  venue_lat: z.number().finite().min(-90).max(90).nullable().optional(),
  venue_lng: z.number().finite().min(-180).max(180).nullable().optional(),
  venue_geocode: z.boolean().optional().describe("Sendet nur PLZ, Ort und Land an Nominatim (OpenStreetMap Foundation, UK); die Straße nicht."),
  ...festivalDayFields,
}).strict().refine((value) => Object.keys(value).length > 0, "Mindestens eine Änderung ist erforderlich.");

/**
 * The changes of an update: every field optional and without its create default. Zod 4 fills a default in even
 * inside `.partial()`/`.optional()`, so renaming an area sent `is_public: false` along and hid it from guests.
 */
export function changesOf(schema: z.ZodObject): z.ZodObject {
  const fields = Object.entries(schema.shape).map(([name, field]) => [name, field instanceof z.ZodDefault ? field.unwrap() : field]);
  return z.object(Object.fromEntries(fields) as z.ZodRawShape).partial().strict();
}

// Fields of the event-service's EventSeriesCreate/-Update (BUG 39bd671c): a series always hangs on an existing
// template event; department_id is sent as default_department_id. Without defaults, so changes reset nothing.
const seriesFields = {
  title: shortText, template_event_id: uuid, department_id: uuid, description: text.nullable().optional(),
  series_type: z.enum(["RECURRING", "YEARLY_TEMPLATE"]), materialization_mode: z.enum(["AUTO", "MANUAL"]),
  timezone, rrule: z.string().min(3).max(2_000), dtstart: dateTime,
  // 31f24a73: null is an open end (the event-service keeps duration_minutes NULL, instances get no end_time).
  duration_minutes: z.number().int().min(1).max(100_800).nullable(),
};
const seriesData = z.object({
  ...seriesFields,
  series_type: seriesFields.series_type.default("RECURRING"), materialization_mode: seriesFields.materialization_mode.default("AUTO"),
  timezone: timezone.default("Europe/Berlin"), rrule: seriesFields.rrule.optional(),
}).strict().refine((value) => value.series_type === "YEARLY_TEMPLATE" || value.rrule !== undefined, "Eine wiederkehrende Serie braucht eine Regel (rrule).");
const seriesChanges = z.object(seriesFields).partial().strict().refine((value) => Object.keys(value).length > 0);
// Opening hours live only in the table behind /hours (homepage-datenanker v1.4.2 § 2): the old
// columns opens_at/closes_at of the area are refused with a sentence that names hours_set. A
// single window is no list, and mapping it would need a second, non-atomic write.
// kurztext, symbol, sort_order: the public anchor fields of an area (homepage-datenanker v1.3 § 1.1);
// symbol is one value of the catalogue of event-lageplan-3d v1 § 2 (event-service Symbol).
/** Public area categories (homepage-datenanker v1.3 § 0.1; fun: v1.5 § 3.1). */
export const AREA_CATEGORIES = ["stage", "bar", "food", "info", "service", "fun"] as const;
export const AREA_SYMBOLS = ["zelt", "glas", "bar", "wurst", "besteck", "watte", "dosen", "wc", "info"] as const;
export const AREA_HOURS_REFUSAL = "Öffnungszeiten setzt operation hours_set mit der ganzen Liste der Zeitfenster (lesen mit hours_show); opens_at und closes_at am Bereich werden nicht mehr gesendet.";
export const AREA_IMAGE_REFUSAL = "Das Bild eines Bereichs setzt operation update mit image_file_id, image_alt, image_credit und image_kind, nachdem der Bereich angelegt ist.";
const refused = (message: string) => z.never({ error: message }).optional().describe(message);
/**
 * The identifying colour of an area (area-color-palette v1 § 1, § 5, ACP-A1): a value of the fixed
 * palette in upper or lower case, sent as given (the service stores it in lower case), or null for
 * no colour. The message names the allowed values; it reaches the caller through the input check.
 */
export const AREA_COLOR_MESSAGE = `Kennfarbe nur aus der Palette: ${AREA_COLOR_ALLOWED}, groß oder klein geschrieben, oder null für keine Kennfarbe. Eine bisherige Farbe außerhalb der Palette bleibt, wenn update color weglässt.`;
const areaColor = z.string().max(7).refine(isAreaPaletteColor, { message: AREA_COLOR_MESSAGE }).describe(AREA_COLOR_MESSAGE);
const areaData = z.object({
  name: shortText, description: text.nullable().optional(), color: areaColor.nullable().optional(), is_public: z.boolean().default(false), public_description: text.nullable().optional(), area_category: z.string().max(100).nullable().optional().describe("Öffentliche Kategorie: stage, bar, food, info, service oder fun (Spiel und Spaß); andere Werte zeigt die Festseite ohne Kategorietext."),
  opens_at: refused(AREA_HOURS_REFUSAL), closes_at: refused(AREA_HOURS_REFUSAL),
  kurztext: z.string().trim().max(80).nullable().optional().describe("Kurzer Text für die öffentliche Bereichsliste, höchstens 80 Zeichen, nur Text."),
  symbol: z.enum(AREA_SYMBOLS).nullable().optional(),
  sort_order: z.number().int().min(0).max(10_000).nullable().optional().describe("Öffentliche Reihenfolge; ohne Wert gilt Kategorie, dann Name."),
}).strict();
// The event-service takes the image only on PATCH (homepage-datenanker v1.4 § 1.2): add and bulk
// refuse it with a sentence instead of letting the service drop it unnoticed.
const areaCreate = areaData.extend({
  image_file_id: refused(AREA_IMAGE_REFUSAL), image_alt: refused(AREA_IMAGE_REFUSAL), image_credit: refused(AREA_IMAGE_REFUSAL), image_kind: refused(AREA_IMAGE_REFUSAL),
}).strict();
// Image of an area (v1.4 § 1.2, EventAreaUpdate): a file of the club storage, checked by the service
// on write (image, public, ready, read right on the folder); null clears. Alt text and credit are
// trimmed and counted in code points like the service; blank means none.
const areaImage = {
  image_file_id: uuid.nullable().optional().describe("Bild der Vereinsablage (Typ Bild, öffentlich, fertig hochgeladen); null entfernt das Bild."),
  image_alt: venueText(200).nullable().optional().describe("Alternativtext des Bilds, höchstens 200 Zeichen; leer oder null entfernt ihn."),
  image_credit: venueText(120).nullable().optional().describe("Bildnachweis, höchstens 120 Zeichen; leer oder null entfernt ihn."),
  // v1.5 § 3.4: how the page sets the image (the club CSS decides circle or free); empty = foto.
  image_kind: z.enum(DAY_IMAGE_KINDS).nullable().optional().describe("foto oder zeichnung; ohne Wert gilt foto."),
};
// Opening hours of an area (event-service EventAreaHoursSet, at most 21 windows): day follows from
// opens_at (Europe/Berlin) and must match if sent; an end at exactly 00:00 counts to the day before.
// End <= start is refused before any request by the hours_set handler with the service's own reason
// hours_invalid: ende_vor_beginn (fest-planungswarnungen v1 § 8.5); a rule here would answer it as a
// bare input error without that reason.
export const AREA_HOURS_MAX = 21;
const areaHoursWindow = z.object({
  day: date.optional(),
  opens_at: dateTime,
  closes_at: dateTime.describe("Ende des Zeitfensters, nach opens_at; sonst lehnt die Action vor dem Senden mit hours_invalid: ende_vor_beginn ab."),
  note: z.string().trim().max(120).nullable().optional(),
}).strict();
/** festival-areas v1 § 2.4: the version of a day row as days_show gave it; null = a day without a row yet. */
const dayVersion = z.number().int().min(0).nullable().describe("Stand der Tageszeile aus days_show (version); null bei einem Tag ohne Zeile.");
const teamDay = uuid.nullable().optional().describe("Festtag der Einteilung (festival-areas v1 § 3.6); ohne Angabe oder null gilt sie an allen Tagen.");
const areaChanges = changesOf(areaData).extend(areaImage).strict().refine((value) => Object.keys(value).length > 0);
// Field names of the event-service (EventAreaNoteCreate/Update): only the content. Notes are always
// internal; is_public was dropped, the service has no such field and ignored it without an error.
const noteData = z.object({ content: text }).strict();
// Field names of the event-service (EventAreaLeadCreate/Update); club_id and event_area_id are added by
// the connector (from OAuth and area_id). The service calls the label title; role is the connector's
// former name and stays as an alias, so existing calls keep working (simulation on DEV, 2026-12-11).
const leadLabel = z.string().max(160).nullable().optional();
const leadFields = {
  title: leadLabel.describe("Bezeichnung der Leitung, z. B. \"Bereichsleitung\"."),
  role: leadLabel.describe("Früherer Name von title; wird als title gespeichert. Nicht zusammen mit title."),
  is_default: z.boolean().optional().describe("Hauptverantwortliche Leitung dieses Bereichs."),
};
const oneLeadLabel = (value: { title?: unknown; role?: unknown }) => value.title === undefined || value.role === undefined;
const LEAD_LABEL_TWICE = "title und role nicht zusammen angeben: role ist der frühere Name von title.";
// festival-areas v1 § 3.6: the day of a lead at an area of a merged festival; null or missing = every day.
const leadData = z.object({ member_id: uuid.describe("Mitglied, das die Leitung übernimmt (Pflicht)."), ...leadFields, day_event_id: uuid.nullable().optional().describe("Festtag der Leitung (Kennung des Festtags); ohne Angabe oder null gilt sie an allen Tagen.") }).strict().refine(oneLeadLabel, LEAD_LABEL_TWICE);
// The member of a lead does not change (EventAreaLeadUpdate has no member_id): delete and add instead.
const leadChanges = z.object(leadFields).strict()
  .refine((value) => Object.keys(value).length > 0, "Mindestens eine Änderung angeben.")
  .refine(oneLeadLabel, LEAD_LABEL_TWICE);
// Field names of the event-service (EventProgramItemCreate/Update). The columns are unbounded strings;
// the limits here are the connector's. location was dropped: the service has no such field and
// ignored it without an error (found 2026-12-09 for the Jagabluat festival page).
// image_file_id/flyer_file_id: content-service files of the club (header visual, flyer as image or PDF).
// reference_type is free text in the service; the web app writes "tournament" (with reference_id).
// event-live-status v2 § 1: the closed list of `art` (checked on write only; a stored unknown value is read raw).
export const PROGRAM_ARTS = ["musik", "festzug", "einzug", "gottesdienst", "verlosung"] as const;
const programData = z.object({
  title: shortText, description: text.nullable().optional(), start_time: dateTime.nullable().optional(), end_time: dateTime.nullable().optional(),
  time_label: z.string().trim().max(80).nullable().optional().describe("Angezeigte Zeit statt start_time, z. B. \"Fr 16:00\" oder \"ab Einbruch der Dunkelheit\"."),
  icon: z.string().trim().max(80).nullable().optional().describe("Name eines Lucide-Symbols, z. B. \"Music\", \"Beer\", \"Trophy\"."),
  image_file_id: uuid.nullable().optional(), flyer_file_id: uuid.nullable().optional(),
  reference_type: z.string().trim().min(1).max(80).nullable().optional(), reference_id: uuid.nullable().optional(),
  reference_label: z.string().trim().max(300).nullable().optional(), reference_url: z.string().trim().max(2_048).nullable().optional(),
  sort_order: z.number().int().min(0).max(100_000).optional(),
  // event-live-status v2 § 1, § 6: what runs at the item, shown in the 3D plan; null deletes it at update.
  // Only items with a start and an end count as running (ende_fehlt, v1 § 3).
  art: z.enum(PROGRAM_ARTS).nullable().optional().describe("Art des Punkts: musik (Noten und Lichtkegel am Ort), festzug (Figuren auf dem Festzugweg), einzug (Figuren auf dem Einzugsweg des Festplatzes), gottesdienst (ruhendes Zeichen am Ort, keine Figuren), verlosung (keine Wirkung im Plan, nur Text). null: keine Angabe, beim Ändern löscht null die Art. Wirkt nur bei Punkten mit start_time und end_time (sonst ende_fehlt)."),
  // v1.5 § 2.1: the place of an item without an area of its own (only at the default area).
  place_text: plainLine(80).nullable().optional().describe(`Ort eines Punkts ohne eigenen Bereich (nur am Standardbereich), höchstens 80 Zeichen. ${"Dieser Text ist öffentlich sichtbar. Keine Privatadresse und keine Namen von Personen ohne deren Einwilligung."} Ein Wechsel auf einen anderen Bereich ohne place_text löscht ihn.`),
}).strict();
/** The fixed sentence at the place text (homepage-datenanker v1.5 § 2.1). */
export const PLACE_TEXT_NOTICE = "Dieser Text ist öffentlich sichtbar. Keine Privatadresse und keine Namen von Personen ohne deren Einwilligung.";
// Field names of the event-service (EventContactCreate/Update); club_id comes from OAuth.
const contactData = z.object({ name: shortText, role: z.string().max(180).nullable().optional(), email: email.nullable().optional(), phone: z.string().max(100).nullable().optional(), notes: text.nullable().optional(), member_id: uuid.nullable().optional(), priority: z.enum(["normal", "important", "emergency"]).optional(), sort_order: z.number().int().optional(), visibility: z.enum(["public", "members", "admin"]).optional() }).strict();
/** What a place booking stores (EventResourceTargetIn of the event-service): no quantity and no notes. */
const placeKind = z.enum(["object", "room", "building"]);
const resourceTarget = z.object({ target_type: placeKind, target_id: uuid, event_area_id: uuid.optional() }).strict();
// EventAttachmentType and the length of the title as in the event-service. Whether guests see a file is
// decided by the file itself (visibility at the upload), so there is no is_public here.
const attachmentType = z.enum(["content", "counter", "protocol", "tournament", "title_picture", "flyer", "news", "menu", "shoppinglist", "canva_embed"]);
const attachmentText = z.object({ title: z.string().max(255).nullable().optional(), description: text.nullable().optional() }).strict();
const attachmentData = attachmentText.extend({ file_id: uuid, attachment_type: attachmentType }).strict();
const tagData = z.object({ name: shortText, color: color.nullable().optional(), description: text.nullable().optional(), category_id: uuid.nullable().optional() }).strict();
// is_sponsored: a paid placement; the page marks it as advertising (homepage-datenanker v1.3 § 1.5).
const sponsorLinkData = z.object({ advertiser_id: uuid, area_id: uuid.nullable().optional(), tier: z.string().max(160).nullable().optional(), sort_order: z.number().int().default(0), is_sponsored: z.boolean().optional() }).strict();
export const SPONSOR_TIERS = ["gold", "silver", "bronze", "partner", "supporter"] as const;
// PATCH /events/sponsor-links/{id} (EventSponsorLinkUpdate, extra=forbid): only sent fields change;
// area_id null makes the link event-wide.
// "Supported by" needs no confirmation (homepage-datenanker v1.5.2 § 1): unpaid_support_confirmed is
// not taken any more (unknown key of the strict schema); a partner with a return gets is_sponsored.
const sponsorLinkChanges = z.object({
  area_id: uuid.nullable().optional(), tier: z.enum(SPONSOR_TIERS).nullable().optional(),
  sort_order: z.number().int().min(-10_000).max(10_000).optional(), is_sponsored: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Mindestens eine Änderung ist erforderlich.");
const invitationData = z.object({ event_id: uuid, member_id: uuid, status: z.string().max(80).optional(), message: text.nullable().optional() }).strict();
const selectorIds = z.array(uuid).min(1).max(500);
// Field names of the event-service (EventAttendeeRegistrationCreate/Update); the old names
// (participant_count, external_name, …) were dropped by the service without an error.
const registrationData = z.object({ attendee_count: z.number().int().min(1).max(10_000).default(1), contact_name: z.string().max(255).nullable().optional(), contact_email: email.nullable().optional(), contact_phone: z.string().max(64).nullable().optional(), notes: text.nullable().optional() }).strict();
const registrationChanges = registrationData.omit({ attendee_count: true }).extend({ attendee_count: z.number().int().min(1).max(10_000), status: z.enum(["CONFIRMED", "CANCELLED"]) }).partial().strict();
// Fields of the event-service (EventDesignThemeCreate). The PUT is an upsert that replaces the whole
// theme: a field left out is cleared. Until 2026-12-09 the action sent primary_color, accent_color,
// font_family and custom_copy, which the service does not know: every theme_set ended in 422.
// css_vars as the Design Studio writes them (primary, accent, secondary, bg, text, font_heading,
// font_body, spacing_mode, card_radius, shadow_intensity, header_style).
const themeData = z.object({
  name: z.string().trim().min(1).max(255),
  base_brief: text.nullable().optional(),
  css_vars: z.record(z.string().min(1).max(64), z.string().max(200)).refine((value) => Object.keys(value).length <= 60, "Höchstens 60 Variablen.").default({}),
  reference_image_ids: z.array(uuid).max(4).nullable().optional(),
  mood_tags: z.array(z.string().trim().min(1).max(80)).max(20).nullable().optional(),
}).strict();
const syncData = z.object({ provider_id: z.string().min(1).max(160), external_club_id: z.string().min(1).max(300), team_id: uuid.nullable().optional(), active: z.boolean().default(true) }).strict();

const planData = z.object({
  name: shortText, plan_type: z.enum(["gelaende", "fluchtplan", "festumzug", "sonstiges"]).default("gelaende"),
  background_type: z.enum(["satellite", "image"]).default("satellite"), image_file_id: uuid.nullable().optional(),
  center_lat: z.number().min(-90).max(90).nullable().optional(), center_lng: z.number().min(-180).max(180).nullable().optional(), zoom: z.number().int().min(0).max(24).nullable().optional(),
  image_width: z.number().int().positive().max(50_000).nullable().optional(), image_height: z.number().int().positive().max(50_000).nullable().optional(),
  crs_mode: z.enum(["geo", "image"]).default("geo"), sort_order: z.number().int().min(0).max(100_000).nullable().optional(),
  real_width_m: positive.max(100_000).nullable().optional(), real_height_m: positive.max(100_000).nullable().optional(), bounds_radius_m: positive.max(1_000_000).nullable().optional(), inherit_to_days: z.boolean().default(false),
}).strict();
/** The fixed sentence at the planning date (homepage-datenanker v1.5 § 7). */
export const PLAN_STAND_NOTICE = "Der Planungsstand ist öffentlich. Setze ihn nicht, um eine einzelne Zusage oder Absage eines Vereins zu dokumentieren.";
// public_stand_date (v1.5 § 7): a date the planner publishes on purpose, only over PATCH; null
// clears it; a date after today (Europe/Berlin) is refused by the service (plan_stand_in_future).
const planChanges = changesOf(planData).extend({
  public_stand_date: date.nullable().optional().describe(`Planungsstand als Datum JJJJ-MM-TT, höchstens heute; null löscht ihn. ${PLAN_STAND_NOTICE}`),
}).strict().refine((value) => Object.keys(value).length > 0);
const zoneData = z.object({
  name: z.string().max(300).nullable().optional(), color: color.nullable().optional(), geometry: z.string().max(500_000).nullable().optional(),
  crs_mode: z.enum(["geo", "image"]).default("geo"), shape_type: z.enum(["polygon", "polyline"]).default("polygon"), area_id: uuid.nullable().optional(), event_id: uuid.nullable().optional(),
  length_m: positive.max(100_000).nullable().optional(), width_m: positive.max(100_000).nullable().optional(), rotation: z.number().min(-360).max(360).nullable().optional(),
  arrow: z.boolean().default(false), line_weight: positive.max(100).nullable().optional(), label_x: z.number().nullable().optional(), label_y: z.number().nullable().optional(),
}).strict();
const zoneChanges = changesOf(zoneData).refine((value) => Object.keys(value).length > 0);
const position = { lat: z.number().min(-90).max(90).nullable().optional(), lng: z.number().min(-180).max(180).nullable().optional(), pos_x: z.number().nullable().optional(), pos_y: z.number().nullable().optional() } as const;
const tableData = z.object({
  event_id: uuid, plan_id: uuid.nullable().optional(), label: z.string().max(300).nullable().optional(), number: z.number().int().nullable().optional(), capacity: z.number().int().min(1).max(100_000).default(8), ...position,
  shape: z.enum(["round", "rect"]).default("round"), length_m: positive.nullable().optional(), width_m: positive.nullable().optional(), rotation: z.number().min(-360).max(360).default(0),
  furniture_type: z.enum(["beer_set", "round", "standing", "square", "custom"]).default("custom"), area_id: uuid.nullable().optional(), assignment_type: z.enum(["free", "registration", "club", "user"]).default("free"),
  assignment_label: z.string().max(300).nullable().optional(), registration_id: uuid.nullable().optional(), assigned_club_id: uuid.nullable().optional(), assigned_user_id: uuid.nullable().optional(), logo_file_id: uuid.nullable().optional(), assigned_guest_id: uuid.nullable().optional(),
}).strict();
const tableChanges = changesOf(tableData.omit({ event_id: true })).refine((value) => Object.keys(value).length > 0);
const markerData = z.object({ event_id: uuid, plan_id: uuid.nullable().optional(), marker_type: z.string().min(1).max(100), label: z.string().max(300).nullable().optional(), logo_file_id: uuid.nullable().optional(), assigned_club_id: uuid.nullable().optional(), ...position, size: z.number().positive().max(10).default(1), is_public: z.boolean().optional() }).strict();
// is_public: contract event-lageplan-marker-sichtbarkeit v1 § 4 (false = internal marker, hidden for other clubs and guests).
const markerChanges = changesOf(markerData.omit({ event_id: true })).refine((value) => Object.keys(value).length > 0);
const guestData = z.object({ name: shortText, logo_file_id: uuid.nullable().optional() }).strict();

// Festival pages: fields and limits as in event-service app/schemas/event_festival.py.
const guestRole = z.enum(["guest", "patron"]);
// catering v3 § 1.1: one arrival per festival day, always with a time zone (a local time would be
// read as UTC). Left out keeps the list, [] clears it, a list replaces it; null is not offered.
const dayArrival = z.object({ day_event_id: uuid, arrival_at: dateTime }).strict();
const dayArrivals = z.array(dayArrival).max(60)
  .refine((items) => new Set(items.map((item) => item.day_event_id.toLowerCase())).size === items.length, "Je Festtag nur eine Ankunft.");
// guest-clubs v4 § 1.2: only the town or district; "" clears, left out keeps (null is not offered).
// Line breaks, control characters and digit runs of four or more (postcode, house number) are refused.
const locality = z.string().trim()
  .refine((value) => !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value), "Ort ohne Zeilenumbruch oder Steuerzeichen angeben. Nur Ort oder Ortsteil, keine Straße, keine Namen von Personen.")
  .refine((value) => [...value].length <= 80, "Ort höchstens 80 Zeichen. Nur Ort oder Ortsteil, keine Straße, keine Namen von Personen.")
  .refine((value) => !/\d{4,}/u.test(value), "Ort ohne Postleitzahl oder Hausnummer angeben. Nur Ort oder Ortsteil, keine Straße, keine Namen von Personen.");
const guestFields = {
  attendee_count: z.number().int().min(0).max(2_000).nullable().optional(),
  flag_delegation: z.boolean().nullable().optional(),
  band_name: z.string().trim().max(200).nullable().optional(),
  arrival_at: dateTime.nullable().optional(),
  arrival_mode: z.enum(["bus", "car", "walk", "other"]).nullable().optional(),
  bus_count: z.number().int().min(0).max(50).nullable().optional(),
  contact_name: z.string().trim().max(200).nullable().optional(),
  contact_phone: z.string().trim().max(50).nullable().optional(),
  notes: z.string().max(2_000).nullable().optional(),
  // null keeps the list as well (catering v3 § 1.2; codex CLI catering v3, finding 2).
  day_arrivals: dayArrivals.nullish(),
} as const;
// guest-clubs v6.1 § 1: what the host keeps free; whole seats, never 0 ("nothing kept free" is null).
const RESERVED_SEATS_TEXT = "Plätze, die der Gastgeber freihält (1 bis 2000), unabhängig von der gemeldeten Personenzahl; nie weniger als die Personen. Nur für die Festleitung sichtbar.";
const reservedSeats = z.number().int().min(1).max(2_000);
const SAME_NAME_TEXT = "Nur setzen, wenn bewusst ein zweiter Verein mit gleichem Namen gemeint ist (sonst guest_club_exists).";
const addressSource = z.enum(["comvenio_directory", "club_website", "personal_contact", "previous_event", "other"]);
const guestClubInvite = z.object({
  invitation_id: uuid.optional(),
  invited_club_id: uuid.optional(),
  external_email: email.optional(),
  external_club_name: z.string().trim().min(1).max(255).optional(),
  external_contact_name: z.string().trim().max(255).optional(),
  role: guestRole.default("guest"),
  response_deadline: dateTime.optional(),
  message: z.string().max(2_000).optional(),
  // event-festival-guest-clubs v3 § 2: where the mail address comes from (Art. 14 (2) f GDPR).
  address_source: addressSource.optional(),
  address_source_note: z.string().trim().min(1).max(120).optional(),
  // guest-clubs v4 § 1.3: pre-filled from the club's city by the caller, a copy like club_name.
  locality: locality.optional(),
  // guest-clubs v6.1 § 7: a letter needs no mail address and no code comes out of the CLI.
  delivery: z.literal("letter").optional().describe("Einladung per Brief statt E-Mail: external_club_name, response_deadline und address_source angeben. Es geht keine E-Mail hinaus; den Brief mit Code erstellt der Planer."),
  reserved_seats: reservedSeats.optional().describe(RESERVED_SEATS_TEXT),
  allow_same_name: z.literal(true).optional().describe(SAME_NAME_TEXT),
}).strict()
  .refine((value) => [value.invitation_id, value.invited_club_id, value.external_email, value.delivery].filter(Boolean).length === 1, "Genau eins von invitation_id, invited_club_id, external_email oder delivery \"letter\" angeben.")
  .refine((value) => !value.delivery || Boolean(value.external_club_name), { message: "Beim Brief ist der Vereinsname Pflicht.", path: ["external_club_name"] })
  .refine((value) => !value.delivery || value.response_deadline !== undefined, { message: "Beim Brief bitte response_deadline angeben (Rückmeldefrist).", path: ["response_deadline"] })
  .refine((value) => !value.delivery || value.address_source !== undefined, { message: "Beim Brief bitte address_source angeben (woher die Anschrift stammt, Art. 14 DSGVO).", path: ["address_source"] })
  .refine((value) => !value.external_email || Boolean(value.external_club_name), "Für externe Vereine ist der Vereinsname Pflicht.")
  .refine((value) => !value.external_email || value.address_source !== undefined, { message: "Mit external_email bitte address_source angeben (woher die Adresse stammt, Art. 14 DSGVO).", path: ["address_source"] })
  .refine((value) => value.address_source !== "other" || Boolean(value.address_source_note), { message: "Bei address_source \"other\" bitte address_source_note angeben (höchstens 120 Zeichen).", path: ["address_source_note"] })
  .refine((value) => value.address_source_note === undefined || value.address_source === "other", { message: "address_source_note nur zusammen mit address_source \"other\".", path: ["address_source_note"] })
  // guest-clubs v3 § 6.1: a Comvenio club comes from the directory; the source matters for e-mail invitations.
  .refine((value) => !value.invited_club_id || value.address_source === undefined || value.address_source === "comvenio_directory", { message: "Ein Comvenio-Verein stammt aus dem Verzeichnis: address_source weglassen oder \"comvenio_directory\".", path: ["address_source"] });
// guest-clubs v6.1 § 4.1: a club entered by hand is accepted at once and nothing is sent, so there is no
// address, deadline or message; the public naming comes later with update.
const guestClubEnter = z.object({
  external_club_name: z.string().trim().min(1).max(255),
  role: guestRole.default("guest"),
  reserved_seats: reservedSeats.optional().describe(RESERVED_SEATS_TEXT),
  flag_slot: z.number().int().min(0).max(40).optional().describe("Platz 1 bis 40 an der Fahnenwand, nur mit flag_delegation: true."),
  cloth_color: z.union([z.literal(""), color]).optional().describe("Tischdeckenfarbe als #rrggbb."),
  locality: locality.optional(),
  ...guestFields,
  allow_same_name: z.literal(true).optional().describe(SAME_NAME_TEXT),
}).strict();
// Cancelling is final and has its own confirmed operation (cancel), so status knows no "cancelled" here.
const filled = (value: string | null | undefined) => typeof value === "string" && value.trim() !== "";
const guestClubChanges = z.object({
  address_source: addressSource.optional(),
  address_source_note: z.string().trim().min(1).max(120).nullable().optional(),
  role: guestRole.optional(),
  response_deadline: dateTime.optional(),
  status: z.enum(["accepted", "declined"]).optional(),
  guest_id: uuid.optional(),
  // guest-clubs v4 § 1, § 2: locality (internal only); flag_slot 1-40 at the flag wall, 0 clears.
  locality: locality.optional(),
  flag_slot: z.number().int().min(0).max(40).optional(),
  // guest-clubs v6.1 § 1, § 4.3, § 4.4.
  reserved_seats: reservedSeats.nullable().optional().describe(`${RESERVED_SEATS_TEXT} null leert den Wert.`),
  club_name: z.string().trim().min(1).max(255).optional().describe("Neuer Name, nur bei Vereinen ohne Comvenio-Konto."),
  cloth_color: z.union([z.literal(""), color]).optional().describe("Tischdeckenfarbe als #rrggbb, \"\" leert; nur bei von Hand eingetragenen Vereinen."),
  table_public: z.boolean().optional().describe("Name auf dem öffentlichen Sitzplan. true nur bei von Hand eingetragenen Vereinen und nur mit club_agreed: true."),
  public_consent: z.boolean().optional().describe("Name auf der öffentlichen Festseite. true nur bei von Hand eingetragenen Vereinen und nur mit club_agreed: true."),
  club_agreed: z.literal(true).optional().describe("Bestätigung: Der Verein ist mit der öffentlichen Nennung einverstanden. Nie selbst ergänzen, immer den Menschen fragen."),
  allow_same_name: z.literal(true).optional().describe(SAME_NAME_TEXT),
  ...guestFields,
}).strict()
  .refine((value) => Object.keys(value).length > 0, "Mindestens eine Änderung angeben.")
  .refine((value) => value.club_agreed === undefined || value.table_public === true || value.public_consent === true, { message: "club_agreed nur zusammen mit table_public: true oder public_consent: true.", path: ["club_agreed"] })
  .refine((value) => value.allow_same_name === undefined || value.club_name !== undefined || value.locality !== undefined, { message: "allow_same_name nur zusammen mit club_name oder locality.", path: ["allow_same_name"] })
  // guest-clubs v3 § 6.8: the source can be added later; the note goes only with "other".
  .refine((value) => value.address_source !== "other" || filled(value.address_source_note), { message: "Bei address_source \"other\" bitte address_source_note angeben (höchstens 120 Zeichen).", path: ["address_source_note"] })
  .refine((value) => !filled(value.address_source_note) || value.address_source === "other", { message: "address_source_note nur zusammen mit address_source \"other\".", path: ["address_source_note"] });
// contact_informed (v2 § 11.4 c, § 12.2): only the caller can state it, so a festival-day contact
// without it is refused here, before any call. The action never reads or derives it.
const guestClubResponse = z.object({
  accept: z.boolean(),
  public_consent: z.boolean().optional(),
  response_message: z.string().max(2_000).optional(),
  contact_informed: z.literal(true).optional(),
  // catering v1 § 12.8 B2/B3: the club's name on the public seating plan; switching on needs the
  // row version and privacy_notice_version from mine (guest-clubs v3 § 6.9: it carries a ".hash"
  // suffix per guest club), switching off always works.
  table_public: z.boolean().optional(),
  logo_credit: z.string().trim().max(200).optional(),
  // guest-clubs v5 § 1.2: the guest club's own table cloth colour (#rrggbb); missing keeps, "" clears. Never the host's.
  cloth_color: z.union([z.literal(""), color]).optional().describe("Tischdeckenfarbe als #rrggbb; \"\" setzt auf die Vereinsfarbe zurück. Nur der Gastverein setzt sie."),
  // guest-clubs v4 § 1.2: the guest sees and changes its locality ("" clears, like an objection);
  // flag_slot is the planner's alone (the strict object refuses it, as the service does).
  locality: locality.optional(),
  ...guestFields,
}).strict().refine(
  (value) => !(filled(value.contact_name) || filled(value.contact_phone)) || value.contact_informed === true,
  { message: "Mit Ansprechpartner oder Telefon bitte contact_informed: true mitsenden (die Person ist über die Angaben informiert).", path: ["contact_informed"] },
);
// A row version as read (guest club, parade, festival profile); raw or quoted, both are accepted.
const rowVersion = z.string().trim().min(1).max(200);
const paradeGroup = z.object({
  id: uuid.optional(),
  position: z.number().int().min(1).max(999),
  kind: z.enum(["guest_club", "own_group", "band", "vehicle", "other"]),
  guest_club_id: uuid.optional(),
  name: z.string().trim().max(200).optional(),
  assembly_point: z.string().trim().max(200).optional(),
  announcer_text: z.string().max(1_000).optional(),
  internal_note: z.string().max(1_000).optional(),
  // public-sections v3 § 1.1: the flag and up to four festival roles of the group; missing keeps the stored value.
  flag: z.boolean().optional().describe("Die Gruppe trägt eine Fahne."),
  role_ids: z.array(uuid).max(4).optional().describe("Genannte Personen als Festrollen dieses Fests (cai.event.40), nur mit Einwilligung für den Festzug öffentlich. Keine Personennamen im Gruppennamen."),
  // public-sections v4 § 1: never public; missing keeps the stored value, null clears it.
  assembly_at: dateTime.nullable().optional().describe("Treffzeit der Gruppe (mit Zeitzone), nicht öffentlich: nur der eigene Gastverein sieht sie. null leert, Weglassen behält."),
  assembly_plan_id: uuid.nullable().optional().describe("Plan des Festzugs (parade_route.map_plan_id), nur zusammen mit assembly_place_id."),
  assembly_place_id: z.string().min(1).max(32).nullable().optional().describe("Ort der Art assembly in der öffentlichen oder der Gast-Umgebung dieses Plans."),
}).strict()
  .refine((value) => (value.assembly_plan_id === undefined) === (value.assembly_place_id === undefined)
    && (value.assembly_plan_id === null) === (value.assembly_place_id === null), "assembly_plan_id und assembly_place_id nur zusammen senden (beide gesetzt oder beide null).")
  .refine((value) => value.kind !== "guest_club" || Boolean(value.guest_club_id), "Eine Gastvereins-Gruppe braucht guest_club_id.")
  .refine((value) => value.kind === "guest_club" || (Boolean(value.name) && !value.guest_club_id), "Eigene Gruppen brauchen einen Namen und keine guest_club_id.");
const festivalKind = z.enum(["founding_anniversary", "flag_consecration", "festival", "village_fair", "other"]);

// Typed outputs (BUG da6abb50: no new open output). Unknown fields of the service are dropped;
// contact fields arrive masked by redactEventPlanValue (contact_name_masked, contact_phone_masked).
const time = z.string().max(64).nullable().optional();
const optText = (max: number) => z.string().max(max).nullable().optional();
// Festival catering outputs (event-service app/schemas/event_festival_catering.py). Prices come
// as the service serializes a Decimal (string) or as a number.
const price = z.union([z.number(), z.string().max(20)]).nullable().optional();
const mealKind = z.enum(["regular", "vegetarian", "vegan", "child", "other"]);
const mealNoteKind = z.enum(["high_chairs", "late_arrival", "other"]);
// Festival catering stage B (contract event-festival-catering-supply v1 § 12.3, § 13): allergens as
// the festival lead released them. The type stays a string: the service names the 14 types of the
// supply-service, a later one must not break the read.
const allergenRefOut = z.object({ type: z.string().max(40), name: z.string().max(100), symbol: z.string().max(16).nullable().optional() });
const allergenStateOut = z.enum(["released", "not_released", "outdated", "not_linked"]);
const guestMealOptionOut = z.object({
  id: uuid, name: z.string().max(200), kind: mealKind, price_display: price,
  // Stage B (§ 12.3, § 13.1, § 13.4): what guests see; allergen_version is the value the guest
  // club sends back in allergen_versions_seen (null: none needed).
  allergen_state: allergenStateOut.optional(),
  allergens: z.array(allergenRefOut).max(14).optional(),
  allergen_details: optText(300),
  cross_contact_note: optText(300),
  released_at: time,
  allergen_hint: optText(500),
  allergen_notice: optText(1_000),
  allergen_version: optText(80),
  verified_live: z.boolean().optional(),
});
const guestMealOut = z.object({
  id: uuid, day_event_id: uuid, day_title: optText(500), name: z.string().max(200), served_at: time,
  order_deadline_effective: time, order_deadline_passed: z.boolean(),
  options: z.array(guestMealOptionOut).max(12),
  // catering v4.2 § 1.4: where and when the meal is served, and the host's note.
  service: z.object({ area_id: uuid.nullable().optional(), area_name: optText(300), from: time, until: time }).nullable().optional(),
  guest_note: optText(200),
});
const guestMealOrderOut = z.object({
  option_id: uuid, quantity: z.number().int(), meal_id: uuid, meal_name: z.string().max(200), option_name: z.string().max(200),
  kind: mealKind, is_active: z.boolean(), read_only: z.boolean(),
  // Stage B § 12.4, § 13.10: the released allergens changed after the report (also inactive, also after the deadline).
  allergen_changed: z.boolean().optional(),
  allergen_hint: optText(500),
});
const mealReportOut = z.object({ meal_id: uuid, no_meal: z.boolean(), reported_at: z.string().max(64) });
const mealNoteOut = z.object({ kinds: z.array(mealNoteKind).max(3), text: optText(200) });
// ── guest-clubs v6 § 6.7, § 7, § 8.3; public-sections v4 § 2.4; lageplan-3d v5 § 1.4 ───────────────────
const contractVersion = z.string().regex(/^v[0-9]{1,3}(?:\.[0-9]{1,3})?$/u).nullable();
const guestCapabilitiesOut = z.object({
  guest_clubs: contractVersion, public_sections: contractVersion, catering: contractVersion, lageplan: contractVersion,
  view_codes_enabled: z.boolean(),
}).strict();
const viewCodesSummaryOut = z.object({ active: z.number().int().min(0), revoked: z.number().int().min(0) }).strict();
const linkRequestOut = z.object({
  id: uuid, guest_club_id: uuid, club_id: uuid, club_name: optText(255), state: z.string().max(20),
  created_at: time, expires_at: time, approved_at: time,
}).strict();
const GUEST_CONTACT_KEYS = ["contact_label", "contact_phone", "contact_email", "contact_onsite_text"] as const;
/** § 7: a missing key keeps the value, "" clears it; contact fields need contact_kind; no phone number in the label. */
const guestSettingsIn = z.object({
  contact_kind: z.enum(["function", "person_consented"]).optional().describe("function: Funktionskontakt des Vereins; person_consented: die genannte Person hat eingewilligt, auch in die Anzeige für Gastvereine."),
  contact_label: z.string().trim().max(80).optional().describe("Bezeichnung, z. B. „Festbüro“; ohne Telefonnummer."),
  contact_phone: z.string().trim().max(50).optional(),
  contact_email: z.string().trim().max(200).optional(),
  contact_onsite_text: z.string().trim().max(160).optional(),
  other_days_text: z.string().trim().max(300).optional().describe("Hinweis zu den anderen Festtagen für Gastvereine."),
}).strict()
  .refine((value) => Object.keys(value).length > 0, "Mindestens eine Einstellung angeben.")
  .refine((value) => !GUEST_CONTACT_KEYS.some((key) => filled(value[key])) || value.contact_kind !== undefined,
    { message: "Mit Kontaktangaben bitte contact_kind angeben (function oder person_consented).", path: ["contact_kind"] })
  .refine((value) => !/[0-9]{4}/u.test(value.contact_label ?? ""), { message: "Bezeichnung ohne Telefonnummer oder Ziffernfolge.", path: ["contact_label"] });
const guestSettingsOut = z.object({
  contact_kind: optText(40), contact_label: optText(80), contact_phone: optText(50), contact_email: optText(200),
  contact_onsite_text: optText(160), other_days_text: optText(300), contact_confirmed_at: time, version: z.string().max(200).nullable(),
}).strict();
const audience = z.enum(["all_guest_clubs", "flag_delegations", "guest_clubs"]);
const PROGRAM_HINT = "Nicht öffentlich; keine Namen von Personen.";
const guestProgramNoteIn = z.object({
  id: uuid.optional(),
  program_item_id: uuid,
  audience,
  guest_club_ids: z.array(uuid).max(50).optional(),
  note: z.string().trim().min(1).max(200).describe(`Hinweis an einem öffentlichen Programmpunkt. ${PROGRAM_HINT}`),
}).strict();
const guestProgramItemIn = z.object({
  id: uuid.optional(),
  day_event_id: uuid,
  start_time: dateTime,
  end_time: dateTime.optional(),
  time_label: z.string().trim().max(40).optional(),
  title: z.string().trim().min(1).max(120).describe(`Eigener Programmpunkt für Gastvereine. ${PROGRAM_HINT}`),
  place_text: z.string().trim().max(80).optional(),
  area_id: uuid.optional(),
  audience,
  guest_club_ids: z.array(uuid).max(50).optional(),
  note: z.string().trim().max(200).optional(),
  sort_order: z.number().int().min(0).max(10_000).optional(),
}).strict();
const entryWarningOut = z.object({ code: z.string().max(80), text: z.string().max(300) }).strict();
const guestProgramOut = z.object({
  version: z.string().max(200).nullable(),
  notes: z.array(z.object({
    id: uuid, program_item_id: uuid, audience: z.string().max(40), guest_club_ids: z.array(uuid).max(50), note: z.string().max(200),
    warnings: z.array(entryWarningOut).max(10),
  }).strict()).max(200),
  items: z.array(z.object({
    id: uuid, day_event_id: uuid, start_time: z.string().max(64), end_time: time, time_label: optText(40), title: z.string().max(120),
    place_text: optText(80), area_id: uuid.nullable().optional(), audience: z.string().max(40), guest_club_ids: z.array(uuid).max(50),
    note: optText(200), sort_order: z.number().int(), warnings: z.array(entryWarningOut).max(10),
  }).strict()).max(100),
}).strict();
const guestPlaceId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/u);
const meters = z.number().finite();
const guestPoint = z.tuple([meters, meters]);
const guestPlaceIn = z.object({
  id: guestPlaceId,
  kind: z.enum(["bus_stop", "bus_parking", "parking", "assembly", "entrance", "footpath", "info"]),
  name: z.string().trim().min(1).max(60).describe("Name des Orts; keine Vereins- oder Personennamen."),
  text: z.string().trim().max(160).nullable().optional(),
  position: guestPoint.describe("[Ost, Nord] in Metern wie in der Umgebung des Plans."),
}).strict();
const guestWayIn = z.object({
  id: guestPlaceId,
  name: z.string().trim().min(1).max(60).describe("z. B. „Fußweg vom Bus zum Festplatz“; keine Vereins- oder Personennamen."),
  kind: z.enum(["foot", "car"]),
  points: z.array(guestPoint).min(2).max(500),
}).strict();
/** lageplan-3d v5 § 1.4: the sentence the planner confirms with rights_confirmed. */
export const GUEST_SURROUNDINGS_RIGHTS_SENTENCE = "Die Rechte an Karte und Angaben liegen vor. Die Nutzung der genannten Flächen und Wege durch Gastvereine ist mit den Berechtigten abgestimmt.";
const guestSurroundingsIn = {
  rights_confirmed: z.literal(true).describe(GUEST_SURROUNDINGS_RIGHTS_SENTENCE),
  places: z.array(guestPlaceIn).max(10),
  ways: z.array(guestWayIn).max(4),
} as const;
const guestSurroundingsOut = z.object({
  version: z.string().max(200).nullable(),
  rights_confirmed: z.boolean(),
  places: z.array(z.object({ id: z.string().max(32), kind: z.string().max(40), name: z.string().max(60), text: optText(160), position: z.array(z.number()).max(2) }).strict()).max(10),
  ways: z.array(z.object({ id: z.string().max(32), name: z.string().max(60), kind: z.string().max(20), points: z.array(z.array(z.number()).max(2)).max(500) }).strict()).max(4),
  warnings: z.array(z.object({ code: z.string().max(80), way_id: optText(32), place_id: optText(32) }).strict()).max(50),
}).strict();
/** guest-clubs v6.1 § 3: who entered a value; the person's id stays in the service (GP-A4). */
const ENTRY_MARK_FIELDS = [
  "status", "club_name", "attendee_count", "reserved_seats", "flag_delegation", "band_name", "arrival_at", "day_arrivals", "arrival_mode",
  "bus_count", "contact_name", "contact_phone", "notes", "locality", "cloth_color", "table_public", "public_consent",
] as const;
const entryMark = z.object({ side: z.string().max(20), at: time }).optional();
const entryMarksOut = z.object(Object.fromEntries(ENTRY_MARK_FIELDS.map((name) => [name, entryMark])) as Record<(typeof ENTRY_MARK_FIELDS)[number], typeof entryMark>);
const guestClubOut = z.object({
  id: uuid,
  event_id: uuid,
  invitation_id: uuid.optional(),
  status: z.enum(["pending", "accepted", "declined", "cancelled"]),
  club_name: z.string().max(255),
  invited_club_id: uuid.nullable().optional(),
  external_email_masked: z.string().max(400).optional(),
  role: guestRole.optional(),
  response_deadline: time,
  deadline_passed: z.boolean().optional(),
  festival_title: optText(500),
  festival_days: z.array(z.object({ id: uuid.optional(), title: optText(500), start_time: time, end_time: time })).max(60).optional(),
  attendee_count: z.number().int().nullable().optional(),
  flag_delegation: z.boolean().nullable().optional(),
  band_name: optText(200),
  arrival_at: time,
  arrival_mode: z.enum(["bus", "car", "walk", "other"]).nullable().optional(),
  bus_count: z.number().int().nullable().optional(),
  contact_name_masked: z.string().max(10).optional(),
  contact_phone_masked: z.string().max(20).optional(),
  notes: optText(2_000),
  response_message: optText(2_000),
  public_consent: z.boolean().optional(),
  public_consent_at: time,
  consent_text_version: optText(80),
  guest_id: uuid.nullable().optional(),
  responded_at: time,
  mail_status: z.enum(["sent", "failed"]).nullable().optional(),
  mail_sent_at: time,
  // v2 (event-festival-guest-clubs v2 § 3, § 4, § 6); absent while the service is on v1.
  version: z.string().max(200).optional(),
  privacy_notice_complete: z.boolean().optional(),
  consent_text: optText(4_000),
  logo_credit: optText(200),
  has_logo: z.boolean().optional(),
  // The logo file a consent refers to (v2 § 11.5, § 12.8; codex 2026-12-07, finding 10).
  logo_file_id: uuid.nullable().optional(),
  // guest-clubs v5 § 1.6: the own choice, the club's colour as read, and for planners the effective colour.
  cloth_color: z.string().max(7).nullable().optional(),
  club_color: z.string().max(7).nullable().optional(),
  effective_cloth_color: z.string().max(7).nullable().optional(),
  // The connector's sentence when it did not send the colour (older service).
  cloth_notice: optText(300),
  // The host club's notice to the guest club (v2 § 4.1, § 11.15, § 12.6), as the service wrote it.
  privacy_notice: z.object({
    text_version: z.string().max(200),
    state: z.enum(["complete", "incomplete", "unavailable"]).optional(),
    complete: z.boolean().optional(),
    controller: z.object({
      name: optText(300), address: optText(500), email: optText(320), phone: optText(50), imprint_url: optText(2_048),
      legal_form: optText(200), register_number: optText(200), representatives: z.array(z.string().max(400)).max(20).optional(),
      contact_hint: optText(500), homepage_public: z.boolean().optional(),
    }).nullable().optional(),
    data_protection_contact: optText(500), processor: optText(1_000), purposes: optText(2_000), legal_basis: optText(2_000),
    recipients: optText(2_000), retention: optText(2_000), rights: optText(2_000), objection: optText(2_000),
    voluntary: optText(2_000), third_party_hint: optText(1_000), contact_source: optText(1_000),
    // catering v2 § 1.4: the paragraph on the meal note, as text or as {text, text_version}.
    meal_note: z.union([z.string().max(4_000), z.object({ text: z.string().max(4_000), text_version: optText(200) })]).nullable().optional(),
  }).nullable().optional(),
  // Festival catering (catering v1 § 10.13, § 12.8 B3, v2 § 1.3) and the address source (guest-clubs v3 § 2).
  meals: z.array(guestMealOut).max(20).optional(),
  meal_orders: z.array(guestMealOrderOut).max(240).optional(),
  meal_reports: z.array(mealReportOut).max(20).optional(),
  meal_note: mealNoteOut.nullable().optional(),
  meal_note_notice: z.object({ text: z.string().max(4_000), text_version: optText(200) }).nullable().optional(),
  catalog_version: optText(200),
  table_public: z.boolean().optional(),
  table_public_until: time,
  // catering v3 § 1.3 and § 5.1 (planner list): arrival per day; whether name and logo would show
  // on the public seating plan now; how many tables of the festival the club holds.
  day_arrivals: z.array(z.object({ day_event_id: uuid, arrival_at: z.string().max(64) })).max(60).nullable().optional(),
  table_public_seen_at: time,
  table_name_public: z.boolean().optional(),
  table_logo_public: z.boolean().optional(),
  seated_tables: z.number().int().min(0).nullable().optional(),
  address_source: addressSource.nullable().optional(),
  address_source_note: optText(120),
  // guest-clubs v4: locality (internal), flag_slot (never public), the guest club's own tables
  // (account and current link only, also without consent).
  locality: optText(80),
  flag_slot: z.number().int().min(1).max(40).nullable().optional(),
  my_tables: z.array(z.object({ day_event_id: uuid, plan_id: uuid.nullable().optional(), table_id: uuid, number: z.number().int().nullable().optional() })).max(10_000).optional(),
  // Stage B § 12.6: the statement at the meal ({text, text_version}); the filled text stands at each option.
  allergen_notice: z.object({ text: z.string().max(2_000).optional(), text_version: optText(200) }).nullable().optional(),
  // Set by update: bound to the caller's version, to the state read just before, or unprotected
  // while the service checks no versions (v1).
  write_basis: z.enum(["given_version", "current_state", "unprotected"]).optional(),
  write_hint: z.string().max(300).optional(),
  // guest-clubs v6 § 2.2 Nr. 4, § 3, § 4, § 8.4, § 10.3 (planner only): way, code state and read deadline,
  // never a code or a hash. Words stay strings: an unknown later value must not break a read (GQ-A10).
  delivery: optText(20),
  delivery_state: optText(40),
  code_state: optText(20),
  code_pending: z.boolean().optional(),
  code_generation: z.number().int().min(0).nullable().optional(),
  read_until: time,
  opened: z.boolean().optional(),
  code_warnings: z.array(z.string().max(40)).max(10).nullable().optional(),
  pre_link_response_message: optText(2_000),
  // guest-clubs v6.1 § 1 to § 3 (planner only): kept free, what tables are planned for, who entered a value.
  reserved_seats: z.number().int().nullable().optional(),
  seats_needed: z.number().int().min(0).optional(),
  entry_marks: entryMarksOut.nullable().optional(),
  // Set by update: the sent fields whose value is another one now.
  changed: z.array(z.string().max(64)).max(40).optional(),
  change_hint: z.string().max(300).optional(),
});
/** The keys of a guest club row the CLI gives out (guest-clubs v6 GQ-A4: an unknown key never passes). */
export const GUEST_CLUB_READ_KEYS: readonly string[] = Object.freeze(Object.keys(guestClubOut.shape));
/**
 * What the guest club itself sees (mine, respond; guest-clubs v6 § 6.2): the keys of the service's own list. access
 * tells it from a planner's row. The host's seats and marks are no part of it (v6.1 § 5, GP-A4).
 */
const neighbourOut = z.object({ position: z.number().int(), name: optText(300) }).nullable().optional();
const guestOwnRowOut = guestClubOut.omit({ reserved_seats: true, seats_needed: true, entry_marks: true });
const guestSelfOut = guestOwnRowOut.extend({
  access: z.string().max(20),
  server_now: time,
  code_info: z.object({ generation: z.number().int().nullable().optional(), delivery_state: optText(40) }).nullable().optional(),
  parades: z.array(z.object({
    day_event_id: uuid, position: z.number().int(), flag: z.boolean().optional(), assembly_at: time, assembly_text: optText(300),
    assembly_place: z.object({ plan_id: uuid, place_id: z.string().max(40), name: optText(300) }).nullable().optional(),
    announcer_text: optText(1_000), before: neighbourOut, after: neighbourOut,
  })).max(100).optional(),
  program: z.array(z.object({
    program_item_id: uuid.nullable().optional(), guest_item_id: uuid.nullable().optional(), day_event_id: uuid, start_time: time, time_label: optText(200),
    title: optText(500), place_text: optText(500), area_name: optText(300), for_us: z.boolean().optional(), guest_note: optText(500),
  })).max(2_000).optional(),
  next: z.object({ source: z.string().max(40), ref: uuid.nullable().optional(), start_time: time }).nullable().optional(),
  other_days_text: optText(300),
  // The host's contact is addressed to the guest club, so it is not masked (like privacy_notice).
  host_contact: z.object({ label: optText(300), phone: optText(50), email: optText(320), onsite_text: optText(500) }).nullable().optional(),
  arrival: z.object({
    places: z.array(z.object({ plan_id: uuid, place_id: z.string().max(40), kind: optText(40), name: optText(300), text: optText(500), position: z.array(z.number()).max(3).nullable().optional() })).max(500).optional(),
    ways: z.array(z.object({ plan_id: uuid, way_id: z.string().max(40), name: optText(300), kind: optText(40), points: z.array(z.array(z.number()).max(3)).max(1_000).optional() })).max(200).optional(),
  }).nullable().optional(),
  warnings: z.array(z.object({ code: z.string().max(80), text: optText(1_000) })).max(300).optional(),
  changes: z.array(z.object({ id: uuid, at: time, group: z.string().max(40), kind: z.string().max(40), text: optText(1_000) })).max(200).optional(),
  changes_more: z.number().int().min(0).optional(),
  links: z.object({ festival_page: optText(2_048), club_page: optText(2_048) }).nullable().optional(),
  link_request: z.object({ id: uuid, state: z.string().max(20), club_name: optText(300) }).nullable().optional(),
});
// The preview block of EventConfirmationPolicy (preview.ts, preview-confirmation.ts). K8ToolSet
// checks every result against the output schema, the preview too; without this variant every
// confirmed festival operation failed at the preview with UPSTREAM_UNAVAILABLE (simulation
// 2026-12-07, S3). Typed like oPreview of meeting-tournament; unknown fields are dropped.
const previewEffectOut = z.object({
  type: z.string().max(80),
  risk_class: z.string().max(80).optional(),
  external_effect: z.string().max(80).optional(),
  enabled: z.boolean().optional(),
  recoverable: z.boolean().optional(),
  operation: z.string().max(80).optional(),
  from: z.string().max(40).nullable().optional(),
  to: z.string().max(40).nullable().optional(),
  value: z.object({ status: optText(40), visibility_scope: optText(40), start_time: time, end_time: time }).nullable().optional(),
  removed_greetings: z.number().int().min(0).max(100).optional(),
  // publication v1 § 7.6, v2 § 8.1: the lines of the dialog before confirming, rejecting or withdrawing.
  dialog: z.array(z.string().max(600)).max(20).optional(),
  // event-kurzadresse v1 § 4.3 Nr. 4: the address and every public output of a preview as a messenger shows it.
  address_path: z.string().max(100).optional(),
  pages: z.array(z.object({ page: z.string().max(20), address: z.string().max(200), title: z.string().max(200), description: z.string().max(200) }).strip()).max(10).optional(),
  preview_image: z.string().max(300).optional(),
  fallback_card: z.boolean().optional(),
  take_over: z.boolean().optional(),
  // 3D site plan (event-lageplan-3d v1): points of the model, public files, removal.
  points: z.number().int().min(0).max(40).optional(),
  public_files: z.boolean().optional(),
  removed: z.boolean().optional(),
  removed_photos: z.number().int().min(0).max(100).optional(),
  // Greetings that stay off the public page for missing rights (public-sections v2 § 6.2).
  greetings_without_text_rights: z.number().int().min(0).max(100).optional(),
  photos_without_rights: z.number().int().min(0).max(100).optional(),
  // The privacy statement at the meal note, shown before a meal report (catering v2 § 1.2).
  notice: z.string().max(4_000).optional(),
  notice_version: z.string().max(200).nullable().optional(),
  // Table confirmation and own groups: how many tables, parties and public groups it touches.
  tables: z.number().int().min(0).max(100_000).optional(),
  parties: z.number().int().min(0).max(1_000).optional(),
  public_groups: z.number().int().min(0).max(1_000).optional(),
  // template_apply: which kinds of rows the template creates (its switches).
  parts: z.array(z.enum(["days", "areas", "program", "checklist"])).max(4).optional(),
  // Festival catering stage B: bindings changed by set, the released allergen types, the
  // shopping list's scope, and the allergen states of a guest club's report.
  bound: z.number().int().min(0).max(1_000).optional(),
  changed: z.number().int().min(0).max(1_000).optional(),
  releases_reset: z.number().int().min(0).max(1_000).optional(),
  allergens: z.array(z.string().max(40)).max(14).optional(),
  meals: z.number().int().min(0).max(100).nullable().optional(),
  buffer_percent: z.number().min(0).max(50).optional(),
  replace_scope: z.boolean().optional(),
  dropped: z.number().int().min(0).max(500).optional(),
  released: z.number().int().min(0).max(1_000).optional(),
  not_released: z.number().int().min(0).max(1_000).optional(),
  outdated: z.number().int().min(0).max(1_000).optional(),
  not_linked: z.number().int().min(0).max(1_000).optional(),
  missing_seen: z.number().int().min(0).max(1_000).optional(),
  changed_seen: z.number().int().min(0).max(1_000).optional(),
  // The release as given (whole, the dialog may shorten it) and the dish it is for.
  allergen_details: z.string().max(300).optional(),
  cross_contact_note: z.string().max(300).optional(),
  option: z.string().max(500).optional(),
  // guest-feed v2.1: the moment under review (its text and name as the planner shows them, never an
  // address of a suspicious image) and the reports of a decision (never name or contact of a reporter).
  post_id: uuid.optional(),
  text: optText(2_000),
  author_name: optText(400),
  ort: optText(400),
  pruefung: optText(80),
  personen: optText(80),
  leinwand_wunsch: z.boolean().optional(),
  meldung_offen: z.boolean().optional(),
  bild_hinweis: optText(80),
  entscheidung: optText(40),
  pausiert: z.boolean().optional(),
  reports: z.array(z.object({ id: uuid, grund: optText(80), begruendung: optText(1_000), betroffen: optText(40) })).max(51).optional(),
  // festival-areas v1 § 7.4: the run and the plan_hash the confirmation of run or rollback is bound to.
  merge_run_id: uuid.optional(),
  plan_hash: z.string().regex(/^[0-9a-f]{64}$/u).nullable().optional(),
  lauf_status: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u).optional(),
  // festival-announcement v1.1 § 2.6, § 8: the preview of an announcement (count, circle, push as the helpers see it).
  adressiert: z.number().int().min(0).max(100_000).optional(),
  ziel: z.enum(["im_dienst", "alle", "bereiche"]).optional(),
  bereiche: z.number().int().min(0).max(50).optional(),
  push_title: z.string().max(400).optional(),
  push_body: z.string().max(400).optional(),
  gueltig_bis: z.string().max(64).optional(),
  // Options whose release a replacement of the meals resets.
  options: z.array(z.object({
    name: z.string().max(200), menu_item: optText(500), allergens: z.array(z.string().max(40)).max(14),
    state_after: z.enum(["not_released", "not_linked"]), cause: z.enum(["binding", "operator"]),
  })).max(240).optional(),
});
const confirmationPreviewOut = z.object({
  confirmation_required: z.literal(true),
  preview: z.object({
    preview_id: uuid,
    confirmation_token: z.string().min(32).max(256),
    action_id: z.string().max(120),
    operation: z.string().max(80),
    subject: z.string().max(500),
    summary: z.string().max(1_000),
    effects: z.array(previewEffectOut).max(20),
    expires_at: z.string().max(64),
    // The sentence of the confirmation dialog (domain-runtime: at most 1,000 characters).
    safe_summary: z.string().max(1_000).optional(),
    // The exact number of tables a table confirmation or release touches (catering v3 § 2.2).
    affected_count: z.number().int().min(0).optional(),
    // The count is known only after the write (template_apply skips what exists); the impact
    // line of the confirmation view then says what is created instead of a fixed count.
    affected_known: z.literal(false).optional(),
    impact_summary: z.string().max(300).optional(),
  }),
});
const withdrawOut = z.object({ withdrawn: z.literal(true), public_consent: z.literal(false).nullable(), table_public: z.literal(false).nullable() });
const guestClubOutput = z.union([
  confirmationPreviewOut, z.array(guestSelfOut).max(500), z.array(guestClubOut).max(500), guestSelfOut, guestClubOut, z.object({ deleted: z.literal(true), id: uuid }), withdrawOut,
  // guest-clubs v6 § 6.7, § 2.3, § 7, § 8.3; public-sections v4 § 2.4; lageplan-3d v5 § 1 (never a code).
  guestCapabilitiesOut, viewCodesSummaryOut, z.object({ link_requests: z.array(linkRequestOut).max(500) }), linkRequestOut,
  guestSettingsOut, guestProgramOut, guestSurroundingsOut, z.null(),
]);
const paradeGroupOut = z.object({
  id: uuid,
  event_id: uuid.optional(),
  position: z.number().int(),
  kind: z.enum(["guest_club", "own_group", "band", "vehicle", "other"]),
  guest_club_id: uuid.nullable().optional(),
  name: optText(200),
  assembly_point: optText(200),
  announcer_text: optText(1_000),
  internal_note: optText(1_000),
  flag: z.boolean().optional(),
  role_ids: z.array(uuid).max(4).optional(),
  // public-sections v4 § 1.4, § 1.6: the assembly fields and the planner's warning assembly_place_missing.
  assembly_at: time,
  assembly_plan_id: uuid.nullable().optional(),
  assembly_place_id: optText(32),
  warnings: z.array(z.object({ code: z.string().max(80) }).catchall(z.string().max(300))).max(10).optional(),
});
const paradeOutput = z.union([
  confirmationPreviewOut,
  z.object({
    groups: z.array(paradeGroupOut).max(300), version: z.string().max(200).nullable(),
    // public-sections v3 § 1.2: positions whose stored flag or persons could not be carried over (header X-Parade-Carryover-Lost).
    carryover_lost: z.array(z.number().int()).max(300).optional(),
    notice: optText(400),
  }),
  z.object({ filename: z.string().max(100), content_type: z.literal("text/csv"), csv: z.string().max(500_000) }),
]);
const festivalKindOut = z.object({
  kind: festivalKind,
  version: z.number().int(),
  title: z.string().max(200),
  days: z.array(z.object({ offset_days: z.number().int(), title: z.string().max(200), start: z.string().max(5), end: z.string().max(5) })).max(14),
  areas: z.array(z.string().max(200)).max(40),
  program: z.array(z.object({ day: z.number().int(), time: z.string().max(5), title: z.string().max(300) })).max(80),
  checklist: z.array(z.object({
    key: z.string().max(80),
    area: z.string().max(200),
    title: z.string().max(300),
    offset_days: z.number().int(),
    kind: z.enum(["planning", "legal_minimum", "appointment"]),
    legal: z.boolean(),
    hint: z.string().max(1_000),
    anchor: z.enum(["start", "setup", "music"]),
    description: z.string().max(2_000),
  })).max(80),
});
const festivalProfileOut = z.object({
  id: uuid,
  event_id: uuid,
  festival_kind: festivalKind,
  anniversary_years: z.number().int().nullable().optional(),
  founding_year: z.number().int().nullable().optional(),
  motto: optText(300),
  logo_file_id: uuid.nullable().optional(),
  show_countdown: z.boolean().optional(),
  greetings: z.array(z.object({
    author_name: z.string().max(200),
    author_title: optText(200),
    photo_file_id: uuid.nullable().optional(),
    photo_consent: z.boolean().optional(),
    text_rights_confirmed: z.boolean().optional(),
    photo_rights_confirmed: z.boolean().optional(),
    public_basis: z.enum(["consent", "public_office"]).nullable().optional(),
    text: z.string().max(6_000),
    sort_order: z.number().int().optional(),
  })).max(12).optional(),
  travel: z.object({
    address: optText(300), directions: optText(4_000), parking: optText(2_000), bus_parking: optText(2_000),
    public_transport: optText(2_000), shuttle: optText(2_000), accessibility: optText(2_000), accommodation: optText(2_000),
  }).optional(),
  faq: z.array(z.object({ question: z.string().max(300), answer: z.string().max(3_000) })).max(40).optional(),
  chronik: z.array(z.object({ jahr: z.number().int(), titel: z.string().max(80), text: optText(400) })).max(30).optional(),
  show_guest_clubs: z.boolean().optional(),
  show_parade: z.boolean().optional(),
  parade_route: z.object({
    day_event_id: uuid.nullable().optional(),
    map_plan_id: uuid.nullable().optional(),
    polyline: z.array(z.array(z.number()).length(2)).max(500).nullable().optional(),
    start_at: time,
    assembly_text: optText(1_000),
    start_text: optText(120),
    end_text: optText(120),
  }).nullable().optional(),
  festordnung: z.object({
    status: z.enum(["draft", "published"]),
    scope_text: optText(160),
    stand: optText(40),
    rules: z.array(z.object({ kind: z.enum(["gebot", "verbot"]), title: optText(80), text: z.string().max(600), sort_order: z.number().int().optional() })).max(40).optional(),
  }).nullable().optional(),
  setup_day: z.string().max(10).nullable().optional(),
  template_kind: optText(40),
  template_version: z.number().int().nullable().optional(),
  checklist_sync_pending: z.boolean().optional(),
});
// skipped[].reason of the service is a fixed code; the answer names it code (no free-text field).
const templateApplyOut = z.object({
  created_days: z.array(uuid).max(20),
  created_areas: z.array(uuid).max(40),
  created_program_items: z.array(uuid).max(80),
  created_task_ids: z.array(uuid).max(80),
  skipped: z.array(z.object({
    what: z.enum(["day", "area", "program", "task", "checklist"]),
    name: z.string().max(300),
    code: z.enum(["NOT_MULTI_DAY", "EXISTS", "NO_MATCHING_DAY", "OUTSIDE_FESTIVAL", "TASK_SERVICE_UNAVAILABLE", "OTHER"]),
  })).max(200),
});
// The profile as written by PUT festival-profile (event-service FestivalProfileWrite, extra=forbid).
const greetingIn = z.object({
  author_name: z.string().min(1).max(200),
  author_title: z.string().max(200).nullable().optional(),
  photo_file_id: uuid.nullable().optional(),
  photo_consent: z.boolean().default(false),
  // public-sections v2 § 6.2: a greeting shows publicly only with the rights in its text, a photo
  // only with the rights in the photo as well; both are confirmed by the planner.
  text_rights_confirmed: z.boolean().default(false),
  photo_rights_confirmed: z.boolean().default(false),
  public_basis: z.enum(["consent", "public_office"]).nullable().optional(),
  text: z.string().min(1).max(6_000),
  sort_order: z.number().int().default(0),
}).strict().refine((value) => !value.photo_file_id || value.photo_consent, "Ein Foto nur mit Einwilligung (photo_consent: true).");
const travelText = (max: number) => z.string().max(max).nullable().optional();
export const CHRONIK_MAX = 30;
const chronikEntry = z.object({
  jahr: z.number().int().min(1_000).max(2_100),
  titel: z.string().trim().min(1).max(80),
  text: z.string().trim().max(400).nullable().optional(),
}).strict();
const festordnungRule = z.object({
  kind: z.enum(["gebot", "verbot"]),
  title: z.string().trim().min(1).max(80).nullable().optional(),
  text: z.string().trim().min(1).max(600),
  sort_order: z.number().int().default(0),
}).strict();
const festordnungIn = z.object({
  status: z.enum(["draft", "published"]),
  scope_text: z.string().trim().min(1).max(160).nullable().optional().describe("Geltungsbereich, Pflicht bei published (z. B. „Festgelände und Festzelt“); öffentliche Straßen gehören nicht dazu."),
  rules: z.array(festordnungRule).max(40).default([]),
}).strict()
  .refine((value) => value.status !== "published" || (value.scope_text ?? "").trim() !== "", { message: "Geltungsbereich der Festordnung fehlt (scope_text bei published).", path: ["scope_text"] });
const festivalProfileIn = z.object({
  festival_kind: festivalKind,
  anniversary_years: z.number().int().min(1).max(1_000).nullable().optional(),
  founding_year: z.number().int().min(1_000).max(2_100).nullable().optional(),
  motto: z.string().max(300).nullable().optional(),
  logo_file_id: uuid.nullable().optional(),
  show_countdown: z.boolean().default(true),
  greetings: z.array(greetingIn).max(12).default([]),
  travel: z.object({
    address: travelText(300), directions: travelText(4_000), parking: travelText(2_000), bus_parking: travelText(2_000),
    public_transport: travelText(2_000), shuttle: travelText(2_000), accessibility: travelText(2_000), accommodation: travelText(2_000),
  }).strict().default({}),
  faq: z.array(z.object({ question: z.string().min(1).max(300), answer: z.string().min(1).max(3_000) }).strict()).max(40).default([]),
  // The club's history (homepage-datenanker v1.3 § 1.10): events, not persons. Left out, the stored
  // chronicle stays (the service keeps it when the field is missing); [] removes it.
  chronik: z.array(chronikEntry).max(CHRONIK_MAX).optional(),
  show_guest_clubs: z.boolean().default(true),
  show_parade: z.boolean().default(true),
  parade_route: z.object({
    day_event_id: uuid.nullable().optional(),
    map_plan_id: uuid.nullable().optional(),
    polyline: z.array(z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)])).max(500).nullable().optional(),
    start_at: dateTime.nullable().optional(),
    assembly_text: z.string().max(1_000).nullable().optional(),
    // public-sections v3 § 2.1: places of start and end in words; missing keeps, "" or null clears. No private addresses (§ 2.6).
    start_text: z.string().max(120).nullable().optional(),
    end_text: z.string().max(120).nullable().optional(),
  }).strict()
    // § 2.2: the texts alone do not make a route; the service would answer 422 "Route ohne Tag, Zeit oder Plan".
    .refine((route) => {
      const texts = (route.start_text ?? "").trim() !== "" || (route.end_text ?? "").trim() !== "";
      const anchored = Boolean(route.day_event_id || route.start_at || route.map_plan_id || (route.polyline && route.polyline.length > 0) || (route.assembly_text ?? "").trim() !== "");
      return !texts || anchored;
    }, { message: "Route ohne Tag, Zeit oder Plan: start_text und end_text brauchen day_event_id, start_at, map_plan_id, polyline oder assembly_text.", path: ["start_text"] })
    .nullable().optional(),
  setup_day: date.nullable().optional(),
  // public-sections v3 § 3.1: the festival rules kept by the club; missing keeps the stored rules, null removes them.
  festordnung: festordnungIn.nullable().optional(),
}).strict();
const festivalOutput = z.union([
  confirmationPreviewOut,
  z.array(festivalKindOut).max(20),
  z.object({
    profile: festivalProfileOut.nullable(), version: z.string().max(200).nullable(),
    // public-sections v3 § 6: every public free text of profile and parade, for the review before switching the view on.
    durchsicht: z.array(z.object({ feld: z.string().max(120), text: z.string().max(6_000) })).max(2_000).optional(),
  }),
  templateApplyOut,
  z.null(),
]);

// ── Festival roles with consent per purpose (public-sections v3 § 1.4) ──────────────────────────
// Purposes: consent_parade (named in the public parade), consent_plan (named in the 3D plan, a file that can
// be downloaded). Each purpose is set only with its own time and text version; missing keeps the stored value.
const festivalRoleKind = z.enum(["patron_person", "festival_lead", "festival_mother", "festival_lady", "other"]);
const purposeFields = {
  consent_parade: z.boolean().optional().describe("Einwilligung: Nennung in der öffentlichen Aufstellung des Festzugs. Fehlt das Feld, bleibt der gespeicherte Wert."),
  consent_parade_at: dateTime.nullable().optional(),
  consent_parade_text_version: z.string().trim().min(1).max(60).nullable().optional(),
  consent_plan: z.boolean().optional().describe("Einwilligung: Nennung im 3D-Lageplan als Teil einer herunterladbaren Datei. Fehlt das Feld, bleibt der gespeicherte Wert."),
  consent_plan_at: dateTime.nullable().optional(),
  consent_plan_text_version: z.string().trim().min(1).max(60).nullable().optional(),
} as const;
// festival-roles v1 § 3.4: the type is named by role_type_id (cai.event.42 get); role stays as the old
// enumeration for older callers only. A known row without both keeps its stored type; a new row needs one.
const festivalRoleIn = z.object({
  id: uuid.optional(),
  role_type_id: uuid.optional().describe("Art der Festrolle dieses Fests (cai.event.42.festival_role_types get). Wechsel der Art gilt sofort, Einwilligungen bleiben."),
  role: festivalRoleKind.optional().describe("Nur für ältere Aufrufer: alter Rollenschlüssel statt role_type_id."),
  member_id: uuid.nullable().optional(),
  display_name: z.string().trim().min(1).max(200),
  title: z.string().max(200).nullable().optional(),
  sort_order: z.number().int().default(0),
  is_public: z.boolean().default(false),
  public_basis: z.enum(["consent", "public_office"]).nullable().optional(),
  consent_at: dateTime.nullable().optional(),
  consent_text_version: z.string().trim().min(1).max(60).nullable().optional(),
  is_minor: z.boolean().default(false),
  guardian_confirmed: z.boolean().default(false),
  minor_age_14_plus: z.boolean().nullable().optional(),
  minor_own_consent: z.boolean().default(false),
  ...purposeFields,
}).strict()
  .refine((value) => !value.consent_parade || (value.consent_parade_at && value.consent_parade_text_version), { message: "Einwilligung für den Festzug mit Zeit und Textfassung angeben (consent_parade_at, consent_parade_text_version).", path: ["consent_parade"] })
  .refine((value) => !value.consent_plan || (value.consent_plan_at && value.consent_plan_text_version), { message: "Einwilligung für den 3D-Plan mit Zeit und Textfassung angeben (consent_plan_at, consent_plan_text_version).", path: ["consent_plan"] })
  .refine((value) => !value.is_public || value.public_basis != null, { message: "Öffentlich nur mit Grundlage (Einwilligung oder Amt).", path: ["public_basis"] })
  .refine((value) => value.id !== undefined || value.role_type_id !== undefined || value.role !== undefined, { message: "Bitte eine Festrolle wählen (role_type_id aus cai.event.42.festival_role_types get).", path: ["role_type_id"] });
// role is the mirror for older readers (§ 2.2); any value passes, also one outside the old list (FR-A7).
const festivalRoleOut = z.object({
  id: uuid, event_id: uuid.optional(), role: z.string().max(40).optional(), member_id: uuid.nullable().optional(),
  role_type_id: uuid.nullable().optional(), role_label: optText(200),
  display_name: z.string().max(400), title: optText(400), sort_order: z.number().int(),
  is_public: z.boolean(), public_basis: z.string().max(20).nullable().optional(),
  consent_at: time, consent_text_version: optText(80),
  is_minor: z.boolean().optional(), guardian_confirmed: z.boolean().optional(), minor_age_14_plus: z.boolean().nullable().optional(), minor_own_consent: z.boolean().optional(),
  consent_parade: z.boolean().optional(), consent_parade_at: time, consent_parade_text_version: optText(80),
  consent_plan: z.boolean().optional(), consent_plan_at: time, consent_plan_text_version: optText(80),
});
const festivalRolesOutput = z.union([confirmationPreviewOut, z.object({ roles: z.array(festivalRoleOut).max(100), version: z.string().max(200).nullable() })]);

// ── Festival role types and club templates (festival-roles v1 § 2.1, § 2.3, § 2.4, § 3.1-3.3) ─────────
// Texts are one line (control characters and line breaks are refused like the service does), trimmed by
// the service; an empty optional text means none. Symbols are a fixed list; a symbol unknown to this CLI
// in an answer (newer service) passes as text and shows nothing (FR-A7).
export const FESTIVAL_ROLE_ICONS = ["crown", "star", "flag", "shield", "ribbon", "heart", "wreath", "music", "mug", "target", "person"] as const;
const ROLE_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const roleLine = (max: number) => z.string()
  .refine((value) => !ROLE_CONTROL.test(value), { message: "Bezeichnung ohne Zeilenumbruch" })
  .refine((value) => value.trim().length <= max, { message: `Höchstens ${max} Zeichen` });
const roleTypeFields = {
  label: roleLine(60).refine((value) => value.trim() !== "", { message: "Bitte eine Bezeichnung angeben" })
    .describe("Bezeichnung in der Einzahl, etwa „Festfrau“. Benennt eine Rolle, nie eine Person."),
  label_plural: roleLine(60).nullable().optional().describe("Mehrzahl, etwa „Festfrauen“: eine Karte mit allen Namen ab zwei öffentlichen Personen."),
  short_label: roleLine(4).nullable().optional().describe("Kurzzeichen, höchstens 4 Zeichen."),
  icon: z.enum(FESTIVAL_ROLE_ICONS).nullable().optional(),
  head_text: roleLine(60).nullable().optional().describe("Gesetzt: Die Art steht im Festkopf als „<head_text>: Namen“ (höchstens drei Arten)."),
  sort_order: z.number().int().min(-100_000).max(100_000).default(0),
  im_einsatz_nennen: z.boolean().optional().describe("festival-overview v1.1 § 4.7: Personen dieser Art erscheinen im Einsatz als Ansprechpartner (Name für Helfer und Mitglieder sichtbar; die Telefonnummer nur mit Freigabe der Person). Weggelassen: unverändert. Gibt kein Recht, ändert nichts an der Festseite."),
};
const roleTypeIn = z.object({
  id: uuid.optional().describe("Kennung einer Art dieses Fests (aus get); ohne id entsteht eine neue Art."),
  ...roleTypeFields,
  source_template_id: uuid.nullable().optional().describe("Vorlage des Vereins, aus der die Art stammt (nur zur Anzeige)."),
}).strict();
const roleTemplateIn = z.object({ id: uuid.optional(), ...roleTypeFields }).strict();
const roleTypeOut = z.object({
  id: uuid, event_id: uuid.optional(), label: z.string().max(200), label_plural: optText(200), short_label: optText(40),
  icon: optText(40), head_text: optText(200), sort_order: z.number().int(), legacy_key: optText(40),
  im_einsatz_nennen: z.boolean().optional(),
  source_template_id: uuid.nullable().optional(), person_count: z.number().int().min(0).optional(),
  consented_person_count: z.number().int().min(0).optional(),
});
const roleTemplateOut = z.object({
  id: uuid, label: z.string().max(200), label_plural: optText(200), short_label: optText(40), icon: optText(40),
  head_text: optText(200), sort_order: z.number().int(), im_einsatz_nennen: z.boolean().optional(),
});
const roleSuggestionOut = z.object({ label: z.string().max(200), label_plural: optText(200), head_text: optText(200), icon: optText(40) });
const reviewEntry = z.object({ feld: z.string().max(120), text: z.string().max(6_000) });
const festivalRoleTypesOutput = z.union([
  confirmationPreviewOut,
  z.object({
    types: z.array(roleTypeOut).max(100), version: z.string().max(200).nullable(),
    // § 10.5: the public labels of types with consented persons, with the rule of § 8.3.
    durchsicht: z.array(reviewEntry).max(400).optional(), durchsicht_hinweis: z.string().max(500).optional(),
  }),
  z.object({ club: z.array(roleTemplateOut).max(100), platform: z.array(roleSuggestionOut).max(100) }),
  z.object({ templates: z.array(roleTemplateOut).max(100), version: z.string().max(200).nullable() }),
]);

// ── Festival catering, stage A (contracts event-festival-catering v1 § 2, § 10–12 and v2) ────────
// Inputs as the event-service takes them (extra=forbid there, .strict() here).
const unique = <T>(items: T[], key: (item: T) => string) => new Set(items.map((item) => key(item).toLowerCase())).size === items.length;
const PRICE_TEXT = /^\d{1,6}(?:\.\d{1,2})?$/;
const cents = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
// Who offers the food (stage B § 12.6, § 13.15): a caterer needs a name. On an option left out
// means "as the meal"; the service checks the same (Bitte den Namen des Caterers angeben).
const operator = z.enum(["host_club", "caterer"]);
const operatorFields = {
  operator: operator.nullable().optional(),
  operator_name: z.string().max(200).nullable().optional(),
} as const;
const caterNamed = (value: { operator?: string | null; operator_name?: string | null }) => value.operator !== "caterer" || Boolean(value.operator_name?.trim());
const CATERER_NAME = "Bitte den Namen des Caterers angeben.";
// G3: the read fields of get (event-service MealRead, MealOptionRead). set takes them back so a
// meal goes back exactly as read; the handler never sends them (the service forbids extras).
const readField = z.unknown().optional().describe("Lesefeld aus get; wird beim Speichern nicht gesendet.");
export const MEAL_OPTION_READ_FIELDS = [
  "has_orders", "menu_item_name", "operator_effective", "operator_name_effective", "allergen_state", "proposal_state", "proposal",
  "yield_ok", "yield_confirmed", "yield_hint", "release", "allergens", "deviates_from_proposal", "deviation_hint", "verified_live",
] as const;
export const MEAL_READ_FIELDS = ["day_title", "allergens_unchecked"] as const;
const readFields = (names: readonly string[]) => Object.fromEntries(names.map((name) => [name, readField]));
const mealOptionIn = z.object({
  id: uuid.optional(),
  name: z.string().trim().min(1).max(200),
  kind: mealKind,
  // "Richtpreis je Portion (inkl. MwSt.)" in EUR; null = no price given, 0 = free (catering v1 § 10.18).
  // G3: get returns the price as a decimal string ("12.50"); set takes it back unchanged. The
  // handler sends a number either way (the service takes a Decimal).
  price_display: z.union([
    z.number().min(0).max(999_999.99).refine(cents, "Höchstens zwei Nachkommastellen."),
    z.string().regex(PRICE_TEXT, "Preis als Zahl mit höchstens zwei Nachkommastellen, zum Beispiel 12.50."),
  ]).nullable().optional(),
  is_active: z.boolean().default(true),
  sort_order: z.number().int().min(0).max(10_000).nullable().optional(),
  // Stage B § 12.9: the dish of the club's menu. Left out on an existing option keeps the binding,
  // null unbinds it; any change of the binding resets the option's allergen release.
  menu_item_id: uuid.nullable().optional(),
  ...operatorFields,
  ...readFields(MEAL_OPTION_READ_FIELDS),
}).strict().refine(caterNamed, CATERER_NAME);
/** catering v4.2 § 1.2: only pick-up and procedure, no prices (the service refuses a currency sign or "EUR"). */
export const GUEST_NOTE_HINT = "Hinweis für alle zugesagten Gastvereine: nur Abholung und Ablauf. Keine Preise, keine Zahlungsaufforderung, keine Namen von Personen.";
const guestNote = z.string().max(200, "Höchstens 200 Zeichen.")
  .refine((value) => !/\bEUR\b/iu.test(value) && !/\p{Sc}/u.test(value), "Preise bitte an der Auswahl angeben.");
const mealIn = z.object({
  id: uuid.optional(),
  day_event_id: uuid,
  name: z.string().trim().min(1).max(200),
  served_at: dateTime.nullable().optional(),
  order_deadline: dateTime.nullable().optional(),
  sort_order: z.number().int().min(0).max(10_000).nullable().optional(),
  options: z.array(mealOptionIn).min(1).max(12),
  ...operatorFields,
  // catering v4.2 § 1 (never public): missing at a known id keeps, null clears.
  service_area_id: uuid.nullable().optional().describe("Ausgabe: Bereich desselben Festtags. Sehen nur zugesagte Gastvereine."),
  service_until: dateTime.nullable().optional().describe("Ausgabeende (mit Zeitzone), nach served_at und am Festtag."),
  guest_note: guestNote.nullable().optional().describe(GUEST_NOTE_HINT),
  ...readFields(MEAL_READ_FIELDS),
}).strict().refine((value) => !value.served_at || !value.order_deadline || Date.parse(value.order_deadline) <= Date.parse(value.served_at), "Die Bestellfrist muss vor der Ausgabe liegen.")
  .refine(caterNamed, CATERER_NAME);
const orderItem = z.object({ option_id: uuid, quantity: z.number().int().min(0).max(2_000) }).strict();
const mealReportIn = z.object({
  meal_id: uuid,
  no_meal: z.boolean().default(false),
  items: z.array(orderItem).max(12).default([]),
}).strict()
  .refine((value) => unique(value.items, (item) => item.option_id), "Jede Auswahl darf nur einmal vorkommen.")
  .refine((value) => !value.no_meal || value.items.every((item) => item.quantity === 0), "„Wir essen nicht mit“ und Bestellmengen schließen sich aus.");
// catering v1 § 10.19, § 11.13 and v2 § 1: general hints only; the statement at the field says
// that it goes only to the festival lead and that no health data of single persons belongs here.
const mealNoteIn = z.object({
  kinds: z.array(mealNoteKind).max(3).default([]),
  text: z.string().max(200).nullable().optional().describe("Allgemeiner Hinweis an die Festleitung (z. B. spätere Ankunft). Geht nur an die Festleitung, in keine Küchen- oder Ausgabeliste, gelöscht 30 Tage nach dem letzten Festtag. Keine Angaben zu einzelnen Personen und keine Gesundheitsangaben."),
}).strict().refine((value) => new Set(value.kinds).size === value.kinds.length, "Jeder Hinweis nur einmal.");
const mealReport = {
  // The catalogue version the caller showed (from mine or meals orders): never filled in by the
  // action, so an order is never sent against dishes the caller has not seen (catering v1 § 10.12).
  catalog_version: z.string().trim().min(1).max(64),
  meals: z.array(mealReportIn).max(20).default([]).refine((items) => unique(items, (item) => item.meal_id), "Jede Mahlzeit darf nur einmal vorkommen."),
  meal_note: mealNoteIn.nullable().optional(),
} as const;
// Stage B § 12.5, § 13.4: per ordered bound option the allergen state the guest club was shown
// (allergen_version of mine: the release_version, "not_released" or "outdated"). Taken from the
// read view by the caller, never filled in by the action; a missing value is a 428 of the service.
const allergenVersionsSeen = z.record(uuid, z.string().trim().min(1).max(80))
  .refine((value) => Object.keys(value).length <= 240, "Höchstens 240 Auswahlen.");
// The 14 types of the supply-service (allergen_definitions.json), as the event-service takes them.
export const ALLERGEN_TYPES = ["gluten", "crustaceans", "eggs", "fish", "peanuts", "soy", "lactose", "nuts", "celery", "mustard", "sesame", "sulfites", "lupin", "molluscs"] as const;
const DETAILS_REQUIRED: ReadonlySet<string> = new Set(["gluten", "nuts"]);
const allergenRelease = {
  option_id: uuid,
  version: z.string().trim().min(1).max(200),
  // Required: only an explicit [] releases "none of the 14" (§ 12.3).
  allergens: z.array(z.enum(ALLERGEN_TYPES)).max(14).refine((items) => new Set(items).size === items.length, "Jedes Allergen nur einmal."),
  // The exact kind per Annex II LMIV, required with gluten or nuts (§ 12.2).
  details: z.string().max(300).nullable().optional(),
  cross_contact_note: z.string().max(300).nullable().optional(),
  // The proposal the festival lead saw (meals get, proposal.proposal_version).
  proposal_version: z.string().trim().min(1).max(80),
} as const;
const percent = z.number().min(0).max(50).refine(cents, "Höchstens zwei Nachkommastellen.");
const shoppingScope = {
  // Left out: every meal of the festival; never empty (§ 12.14).
  // Duplicates are merged by the service (§ 12.14); the CLI sends each id once.
  meal_ids: z.array(uuid).min(1).max(100).optional(),
  buffer_percent: percent.default(0),
  replace_scope: z.boolean().default(false),
  drop_unresolved: z.array(uuid).max(500).refine((items) => unique(items, (item) => item), "Jedes Gericht darf nur einmal vorkommen.").default([]),
} as const;
const fourPlaces = (value: number) => Math.abs(value * 10_000 - Math.round(value * 10_000)) < 1e-6;
const shoppingChanges = z.object({
  is_purchased: z.boolean().optional(),
  purchased_on: date.nullable().optional(),
  quantity: z.number().positive().max(999_999.9999).refine(fourPlaces, "Höchstens vier Nachkommastellen.").optional(),
  quantity_manual: z.boolean().optional(),
  purchased_quantity: z.number().min(0).max(999_999.9999).refine(fourPlaces, "Höchstens vier Nachkommastellen.").nullable().optional(),
  actual_cost: z.number().min(0).max(99_999_999.99).refine(cents, "Höchstens zwei Nachkommastellen.").nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Mindestens eine Änderung ist erforderlich.");
const ownGroupIn = z.object({
  id: uuid.optional(),
  label: z.string().trim().min(1).max(200).describe("Gruppenname, keine Personennamen"),
  persons: z.number().int().min(0).max(2_000),
  needs_tables: z.boolean().default(true),
  // catering v1 § 12.8 B5: off by default ("reserviert"); the planner switches it on per group.
  public_on_map: z.boolean().default(false),
  orders: z.array(orderItem).max(240).default([]),
  no_meal: z.array(uuid).max(20).default([]),
  // catering v4 § 2.3: honour places in front (rule honor_front); left out keeps.
  seat_front: z.boolean().optional(),
  // guest-clubs v6.1 § 2: left out keeps the value, null clears it.
  reserved_seats: reservedSeats.nullable().optional().describe("Plätze, die für die Gruppe freigehalten werden (1 bis 2000), nie weniger als persons. Weggelassen bleibt der Wert, null leert ihn."),
}).strict()
  .refine((value) => unique(value.orders, (item) => item.option_id), "Jede Auswahl darf nur einmal vorkommen.")
  .refine((value) => unique(value.no_meal, (item) => item), "Jede Mahlzeit darf nur einmal vorkommen.");
const partyRef = z.union([z.object({ guest_club_id: uuid }).strict(), z.object({ own_group_id: uuid }).strict()]);
const confirmAssignment = z.object({ party: partyRef, table_ids: z.array(uuid).min(1).max(2_000) }).strict();
// catering v4 § 2.1: the rules of the suggestion, each once (the service sorts them).
export const TABLE_RULES = ["bands_stage", "flags_front", "honor_front", "patron_front", "same_locality"] as const;
const tableRules = z.array(z.enum(TABLE_RULES)).max(TABLE_RULES.length).refine((items) => unique(items, (item) => item), "Jede Regel nur einmal.");
const tableIdList = z.array(uuid).max(300).refine((items) => unique(items, (item) => item.toLowerCase()), "Ein Tisch darf nur einmal vorkommen.");

const proposalState = z.enum(["ok", "no_recipe", "empty_recipe", "foreign_ingredient", "not_linked", "unavailable", "not_found"]);
const operatorOut = z.enum(["host_club", "caterer"]);
const mealOptionOut = z.object({
  id: uuid, name: z.string().max(200), kind: mealKind, price_display: price, is_active: z.boolean(),
  sort_order: z.number().int(), has_orders: z.boolean().optional(),
  // Stage B (§ 12.2, § 12.3, § 13): binding, operator, the supply-service's proposal and the
  // festival lead's release. released_by (a person) is left out on purpose.
  menu_item_id: uuid.nullable().optional(),
  menu_item_name: optText(200),
  operator: operatorOut.nullable().optional(),
  operator_name: optText(200),
  operator_effective: operatorOut.optional(),
  operator_name_effective: optText(200),
  allergen_state: allergenStateOut.optional(),
  proposal_state: proposalState.optional(),
  proposal: z.object({ allergens: z.array(allergenRefOut).max(14), proposal_version: z.string().max(80) }).nullable().optional(),
  yield_ok: z.boolean().nullable().optional(),
  yield_confirmed: z.boolean().nullable().optional(),
  yield_hint: optText(200),
  release: z.object({
    allergens: z.array(allergenRefOut).max(14), details: optText(300), cross_contact_note: optText(300),
    release_version: z.string().max(80), proposal_version: optText(80), released_at: time, outdated_at: time,
  }).nullable().optional(),
  allergens: z.array(allergenRefOut).max(14).optional(),
  deviates_from_proposal: z.boolean().nullable().optional(),
  deviation_hint: optText(200),
  verified_live: z.boolean().optional(),
});
const mealOut = z.object({
  id: uuid, day_event_id: uuid, day_title: optText(500), name: z.string().max(200), served_at: time, order_deadline: time,
  sort_order: z.number().int(), options: z.array(mealOptionOut).max(12),
  // catering v4.2 § 1.4: what the planner set for the guest clubs.
  service_area_id: uuid.nullable().optional(),
  service_until: time,
  guest_note: optText(200),
  operator: operatorOut.nullable().optional(),
  operator_name: optText(200),
  // Options without checked allergen data (not released or outdated, § 13.3).
  allergens_unchecked: z.number().int().min(0).optional(),
});
const shoppingStateOut = z.object({
  shopping_list_id: uuid.nullable().optional(),
  scope: z.union([z.literal("all"), z.array(uuid).max(100)]).nullable().optional(),
  buffer_percent: price,
  generated_at: time,
  generation: z.number().int().min(0).optional(),
  // null: the supply-service did not answer ("Aktualität unbekannt", § 12.12).
  stale: z.boolean().nullable().optional(),
});
const mealsOut = z.object({
  version: z.string().max(200), catalog_version: z.string().max(200), meals: z.array(mealOut).max(20),
  // Stage B: the fixed texts for the planner (export hint, confirmation) and the list state.
  allergen_texts: z.object({
    release_confirmation: optText(2_000), export_hint: optText(2_000), yield_hint: optText(500), notice_template: optText(2_000),
    not_released: optText(500), outdated: optText(500), not_linked: optText(500),
  }).optional(),
  shopping: shoppingStateOut.nullable().optional(),
});
// GET …/meals/menu-items (§ 12.11): dishes of the club's own menus, at most 50.
const menuItemsOut = z.object({
  items: z.array(z.object({ id: uuid, name: z.string().max(500), menu_id: uuid, menu_name: optText(500), selling_price: price })).max(50),
});
const amount = z.union([z.number(), z.string().max(40)]).nullable().optional();
// ShoppingListResult of the event-service (§ 4.1, § 12.14, § 13.11). unresolved and changes come
// from the supply-service as it computed them: menu item ids, fixed reasons and numbers, never
// names of another club (§ 12.10). An unknown reason passes as other (handlers.ts).
export const UNRESOLVED_REASONS = ["no_recipe", "empty_recipe", "foreign_ingredient", "not_found"] as const;
const contributionsOut = z.array(z.object({ menu_item_id: uuid, quantity: z.union([z.number(), z.string().max(40)]) })).max(2_000);
const shoppingResultOut = z.object({
  shopping_list_id: uuid.nullable().optional(),
  generation: z.number().int().min(0),
  scope: z.union([z.literal("all"), z.array(uuid).max(100)]),
  buffer_percent: price,
  demand_version: z.string().max(200),
  calc_version: optText(200),
  portions: z.array(z.object({ menu_item_id: uuid, menu_item_name: optText(500), portions: z.number().int() })).max(2_000),
  unlinked_options: z.array(z.object({ option_id: uuid, name: z.string().max(200), portions: z.number().int() })).max(240),
  unresolved: z.array(z.object({ menu_item_id: uuid, reason: z.enum([...UNRESOLVED_REASONS, "other"]) })).max(2_000),
  changes: z.object({
    added: z.number().int().min(0).optional(), updated: z.number().int().min(0).optional(), removed: z.number().int().min(0).optional(),
    kept_purchased: z.number().int().min(0).optional(), kept_manual: z.number().int().min(0).optional(),
    kept_unresolved: z.array(z.object({ menu_item_id: uuid, portions: z.number().int() })).max(2_000).optional(),
  }),
  cost_partial: z.boolean().nullable().optional(),
  total_estimated_cost: amount,
  generated_at: time,
  dry_run: z.boolean(),
  replayed: z.boolean().optional(),
});
// 409 scope_changed of a dry run (§ 12.14, G2): the stored scope and the preview of the new one.
const shoppingScopeOut = z.union([z.literal("all"), z.array(uuid).max(100)]);
const shoppingScopeChangedOut = z.object({
  scope_changed: z.literal(true),
  stored_scope: shoppingScopeOut,
  scope: shoppingScopeOut,
  dry_run: z.literal(true),
  preview: z.object({
    shopping_list_id: uuid.nullable(),
    scope: shoppingScopeOut,
    buffer_percent: price,
    unresolved: z.array(z.object({ menu_item_id: uuid, reason: z.enum([...UNRESOLVED_REASONS, "other"]) })).max(2_000),
    changes: z.object({
      added: z.number().int().min(0).optional(), updated: z.number().int().min(0).optional(), removed: z.number().int().min(0).optional(),
      kept_purchased: z.number().int().min(0).optional(), kept_manual: z.number().int().min(0).optional(),
      kept_unresolved: z.array(z.object({ menu_item_id: uuid, portions: z.number().int() })).max(2_000).optional(),
    }),
  }),
  next_step: z.string().max(500),
});
// One item of the festival list (supply-service festival_shopping.item_payload).
const shoppingItemOut = z.object({
  id: uuid, name: z.string().max(500), ingredient_id: uuid.nullable().optional(), unit: z.string().max(40),
  quantity: amount, required_quantity: amount, purchased_quantity: amount,
  quantity_manual: z.boolean(), is_purchased: z.boolean(), purchased_on: time,
  estimated_cost: amount, actual_cost: amount, cost_unknown: z.boolean().optional(), approximate: z.boolean().optional(),
  generated: z.boolean().optional(), generated_key: optText(200), topup: z.boolean().optional(), needs_more: z.boolean().nullable().optional(),
  // {menu_item_id: quantity} of the service as a list (shoppingItem in handlers.ts).
  contributions: contributionsOut.nullable().optional(),
  notes: optText(2_000),
  version: z.number().int().nullable().optional(),
});
const shoppingListOut = z.object({
  shopping_list_id: uuid, name: optText(500), scope: z.union([z.literal("all"), z.array(uuid).max(100)]).nullable().optional(),
  buffer_percent: amount, generation: z.number().int().nullable().optional(), demand_version: optText(200), calc_version: optText(200),
  current_calc_version: optText(200), calc_stale: z.boolean().nullable().optional(), generated_at: time,
  cost_partial: z.boolean().nullable().optional(), total_estimated_cost: amount, actual_cost: amount,
  portions: z.array(z.object({ menu_item_id: uuid, portions: z.number().int() })).max(2_000).optional(),
  items: z.array(shoppingItemOut).max(5_000),
});
const ownGroupOut = z.object({
  id: uuid, label: z.string().max(200), persons: z.number().int(), needs_tables: z.boolean(), public_on_map: z.boolean(),
  orders: z.array(z.object({ option_id: uuid, quantity: z.number().int() })).max(240), no_meal: z.array(uuid).max(20).optional(),
  reported_meal_ids: z.array(uuid).max(20).optional(), table_count: z.number().int().optional(),
  allergen_changed: z.boolean().optional(),
  seat_front: z.boolean().optional(),
  reserved_seats: z.number().int().nullable().optional(),
  seats_needed: z.number().int().min(0).optional(),
});
const ownGroupsOut = z.object({ version: z.string().max(200), groups: z.array(ownGroupOut).max(100) });
const partyOrdersOut = z.object({
  guest_club_id: uuid, name: z.string().max(255), status: z.enum(["pending", "accepted", "declined", "cancelled"]),
  version: z.string().max(200), persons: z.number().int().nullable().optional(), meal_note: mealNoteOut.nullable().optional(),
  orders: z.array(guestMealOrderOut).max(240), reports: z.array(mealReportOut).max(20),
  // Stage B § 12.4: the released allergens of an ordered dish changed after the report.
  allergen_changed: z.boolean().optional(),
});
const mealOrdersOut = z.object({ catalog_version: z.string().max(200), guest_clubs: z.array(partyOrdersOut).max(2_000), own_groups: ownGroupsOut });
const partyType = z.enum(["guest_club", "own_group"]);
const arrivalState = z.enum(["on_day", "before_day", "after_day", "unknown"]);
const mealSummaryOut = z.object({
  meals: z.array(z.object({
    id: uuid, name: z.string().max(200), day_event_id: uuid, served_at: time,
    options: z.array(z.object({ id: uuid, name: z.string().max(200), kind: mealKind, is_active: z.boolean(), total: z.number().int(), guest_clubs: z.number().int(), own_groups: z.number().int() })).max(12),
    total: z.number().int(),
    parties: z.array(z.object({
      type: partyType, id: uuid, name: z.string().max(255), persons: z.number().int().nullable().optional(), ordered: z.number().int(), exceeds_persons: z.boolean().nullable().optional(), arrival_at: time,
      // catering v3 § 1.4, § 1.5: the arrival that counts for the day of this meal.
      arrival_for_day: time, arrival_state: arrivalState.optional(), arrives_after_meal: z.boolean().optional(),
    })).max(2_100),
    arrives_after_meal_count: z.number().int().min(0).optional(),
    not_reported: z.array(z.object({ type: partyType, guest_club_id: uuid.nullable().optional(), own_group_id: uuid.nullable().optional(), name: z.string().max(255) })).max(2_100),
  })).max(20),
  accepted_persons: z.number().int(),
  own_group_persons: z.number().int(),
});
const partyRefOut = z.object({ guest_club_id: uuid.nullable().optional(), own_group_id: uuid.nullable().optional() });
// inconsistent_tables[].reason of the service is a fixed code; the answer names it code.
// held_by_inactive[].reason of the service (catering v3 § 2.1); an unknown one passes as other.
export const HELD_REASONS = ["declined", "pending", "cancelled", "removed", "group_removed", "no_tables_needed"] as const;
const heldReason = z.enum([...HELD_REASONS, "other"]);
const heldTableOut = z.object({
  table_id: uuid, number: z.number().int().nullable().optional(), seats: z.number().int(),
  party: z.object({ type: partyType, id: uuid, name: z.string().max(255) }),
  reason: heldReason,
});
const tableIssue = z.enum(["capacity", "registration_missing", "club_missing", "user_missing", "unknown_type", "other"]);
const suggestionOut = z.object({
  version: z.string().max(200), day_event_id: uuid, plan_id: uuid,
  seats_free: z.number().int(), seats_needed: z.number().int(), shortfall: z.number().int(),
  assignments: z.array(z.object({
    party: partyRefOut, name: z.string().max(255), persons: z.number().int(), seats_needed: z.number().int().min(0).optional(), already_seated: z.number().int().optional(), table_ids: z.array(uuid).max(5_000), seats: z.number().int(),
    // catering v4 § 2.7, rule mode only: the party's tier (0-4) and whether its tables form no block.
    tier: z.number().int().min(0).max(4).optional(), split: z.boolean().optional(),
  })).max(2_100),
  unassigned: z.array(z.object({ party: partyRefOut, name: z.string().max(255), persons: z.number().int(), seats_needed: z.number().int().min(0).optional(), missing_seats: z.number().int(), tables_needed: z.number().int().min(0).optional() })).max(2_100),
  inconsistent_tables: z.array(z.object({ id: uuid, number: z.number().int().nullable().optional(), code: tableIssue })).max(10_000),
  // catering v3 § 2.1, § 2.4: tables held by parties that need none (go into release as they are),
  // and how many such tables lie in other plans or on other days.
  // Limits follow the service, which caps none of these lists (codex CLI catering v3, finding 3):
  // a valid suggestion must never fail at the output.
  held_by_inactive: z.array(heldTableOut).max(100_000).optional(),
  held_elsewhere: z.array(z.object({ day_event_id: uuid, day_title: z.string().max(5_000), plan_id: uuid.nullable().optional(), tables: z.number().int() })).max(10_000).optional(),
  // catering v3 § 3, § 4: the shortfall in tables and the plan's tables on this and other days.
  typical_capacity: z.number().int().min(1).optional(),
  free_tables_left: z.number().int().min(0).optional(),
  missing_tables: z.number().int().min(0).optional(),
  plan_tables: z.number().int().min(0).optional(),
  plan_tables_other_days: z.array(z.object({ day_event_id: uuid, day_title: z.string().max(5_000), tables: z.number().int() })).max(10_000).optional(),
  // catering v4 § 2.7, rule mode only (the legacy call leaves these out).
  rules: z.array(z.string().max(40)).max(10).optional(),
  release_inactive: z.boolean().optional(),
  rules_applied: z.array(z.string().max(40)).max(10).optional(),
  rules_ignored: z.array(z.object({ rule: z.string().max(40), reason: z.string().max(40) })).max(20).optional(),
  stage_marker_id: uuid.nullable().optional(),
  release: z.array(heldTableOut).max(300).optional(),
  release_truncated: z.boolean().optional(),
});
const releaseOut = z.object({ released: z.array(uuid).min(1).max(500), tables_version: z.string().min(1).max(200) });
// The service confirms up to 5,000 tables in one call: the answer must fit (codex CLI catering, finding 5).
const confirmOut = z.object({
  assigned: z.array(z.object({ table_id: uuid, party: partyRefOut })).max(5_000), tables_version: z.string().max(200),
  // catering v4 § 3: the tables freed and vacated in the same confirmation.
  released: z.array(uuid).max(300).optional(), vacated: z.array(uuid).max(300).optional(),
});
const csvOut = z.object({ filename: z.string().max(100), content_type: z.literal("text/csv"), csv: z.string().max(5_000_000) });
// The printable allergen card (stage B § 12.7, format=html), as the service renders it.
const htmlOut = z.object({ filename: z.string().max(100), content_type: z.literal("text/html"), html: z.string().max(5_000_000) });
// A meal report answers the guest club's own row (account) or the planner's row (host_order).
// The dish search ({items}) comes last: an existing empty shopping list ({shopping_list_id, …,
// items: []}) would otherwise lose its head to it (codex CLI stage B, finding 5).
const mealOutput = z.union([confirmationPreviewOut, mealsOut, mealOrdersOut, mealSummaryOut, csvOut, htmlOut, guestOwnRowOut, shoppingScopeChangedOut, shoppingResultOut, shoppingListOut, shoppingItemOut, menuItemsOut, z.null()]);
// Free event page (contract event-seite-geruest v1 § 2.2, § 5, § 8; club-service internal_design.py).
// One slot schema for service, CLI and browser: the building blocks of § 5.1 and the sections of
// § 5.2. Unknown kinds and keys are refused here, before the call; the service checks again.
export const EVENT_SECTION_KINDS = [
  "event.anmeldung", "event.uebersicht", "event.programm", "event.turniere", "event.bereiche",
  "event.gelaendeplan", "event.wetter", "event.sponsoren", "event.news", "event.gaeste-feed",
  "event.galerie", "event.dj-mode", "event.kontakte", "event.speisekarten", "event.festkopf",
  "event.fest-grussworte", "event.fest-rollen", "event.festzug", "event.gastvereine",
  "event.fest-anreise", "event.fest-faq",
] as const;
// v4 § 7: 60 in the main skeleton, more in views, dialogs and templates, 200 in all. Every key
// counts at least once, so more than 200 keys are refused in every stage of the service; the
// count per part is slotPrecheck's (scaffold-count.ts), in the superRefine of the action.
const SCAFFOLD_MAX_SLOTS = SCAFFOLD_LIMITS.sum;
/** The answer names the first warnings and their total: a stored skeleton never fails at the output (codex round finding 10). */
export const SCAFFOLD_MAX_WARNINGS = 200;
const utf8Bytes = (value: string) => new TextEncoder().encode(value).length;
const maxBytes = (limit: number, label: string) => z.string().refine((value) => utf8Bytes(value) <= limit, `${label}: höchstens ${limit / 1024} KiB.`);
/** Characters as the club-service counts them (code points, not UTF-16 units; codex round finding 8). */
const maxChars = (limit: number) => z.string().refine((value) => [...value].length <= limit, `Höchstens ${limit} Zeichen.`);
const slotText = maxBytes(8 * 1024, "Text eines Slots");
// § 3.2 and club-service event_link_ok: https, mailto, tel and paths of this page (/…, #…, ?…);
// empty is the default of a new link block. http and other schemes are refused.
const slotHref = maxBytes(8 * 1024, "Linkziel").refine((value) => {
  const target = value.replace(/[\u0000-\u0020]/gu, "").replaceAll("\\", "/");
  if (target === "") return true;
  if (target.startsWith("//")) return false;
  return /^[/#?]/u.test(target) || /^(?:https|mailto|tel):/iu.test(target);
}, "Nur Links mit https:, mailto:, tel: oder auf diese Seite (/…, #…, ?…) sind erlaubt.");
const sectionConfig = z.object({ title: maxChars(80).optional() }).strict();
// Data anchors (contract homepage-datenanker v1 Teil A, C.1): a pure slot kind with a source of
// the event register and that source's filters. Which filter a source takes, its type and range
// (R7) and the markup (R8) the club-service judges; its reason comes back as
// "scaffold_invalid: <klasse>". Here only the shape: a known source, plain JSON values.
export const EVENT_DATA_SOURCES = [
  "event", "program", "areas", "contacts", "sponsors", "festival_head", "greetings", "festival_roles",
  "guest_clubs", "parade", "parade_groups", "travel", "faq", "registration",
  // homepage-datenanker v1.3 § 1 (web-page register.json, club-service datenanker_register.json).
  "area", "area_zeiten", "area_programm", "area_partner", "news", "news_artikel", "festtage", "momente", "chronik",
  // homepage-datenanker v1.4 § 4.8: table plan days of an area (club-service behind DATENANKER_V14).
  "area_tischplan_tage",
  // event-seite-geruest v5 § 1: the bound day and its open areas, only in the template festtag
  // (club-service datenanker_register.json behind GERUEST_V5; elsewhere data_source_context).
  "festtag", "festtag_bereiche",
] as const;
/** event-copy v1 § 1.4: the copy slot (writer stage 9). */
export const COPY_SLOT_KIND = "event.copy";
/** publication v2 § 11.1: the frame slot of an app (writer stage 10). */
export const RAHMEN_SLOT_KIND = "rahmen";
const rahmenConfig = z.object({
  app_key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/u).describe("Schlüssel der App desselben Events (a-z, 0-9, Bindestrich, höchstens 40 Zeichen), etwa faschingsspiel. Gezeigt wird nur eine App, die Comvenio geprüft und der Verein bestätigt hat."),
  titel: z.string().max(80).refine((value) => value.trim() !== "", "Der Titel braucht Text.").describe("Sichtbare Überschrift und Name des Startknopfs, 1 bis 80 Zeichen."),
  hoehe: z.number().int().min(240).max(900).describe("Höhe in CSS-Pixeln vor dem Vollbild (240 bis 900)."),
  seitenverhaeltnis: z.enum(["16:9", "4:3", "1:1", "3:4", "9:16"]).optional().describe("Ersetzt die Höhe, wenn gesetzt."),
  poster_file_id: uuid.optional().describe("Bild der Vereinsablage vor dem Start (öffentlich, fertig, Bild)."),
}).strict();
/** v4 § 6 E8: the menu card slot of stage 3 (club-service internal_design SPEISEKARTE_KIND). */
export const MENU_CARD_KIND = "event.speisekarte";
// { title?, bereich_id? }: the area is bound on the page; a foreign or private one stays empty there.
const menuCardConfig = z.object({
  title: maxChars(80).optional(),
  bereich_id: uuid.optional().describe("Öffentlicher Bereich des Events, dessen Karten der Slot zeigt; ohne ihn bleibt der Slot leer."),
}).strict();
/**
 * event-seite-geruest v5 § 3, § 5, § 5.5 (writer stage 6, v5.1 § 1): platform blocks placed like
 * event.speisekarte, with the keys the club-service takes (internal_design V5_BAUSTEINE, behind
 * GERUEST_V5; before that it answers slot_kind). "Hier bist du" acts in the template bereich,
 * "Alle Karten" in a view; elsewhere both stay without effect. The table plan names its area
 * outside the template bereich with area_id; whether that area is public and of the festival
 * the event-service checks (tischplan_bereich). bereich_id is no fallback: the club-service
 * refuses it here (slot_config).
 */
const v5BlockConfig = z.object({ title: maxChars(80).optional() }).strict();
const tablePlanConfig = z.object({
  title: maxChars(80).optional(),
  area_id: uuid.optional().describe("Öffentlicher Bereich des Fests, dessen Tischplan der Slot außerhalb der Vorlage bereich zeigt; dort ist er Pflicht, in der Vorlage bereich gebunden."),
}).strict();
/**
 * v4 § 4, v5.4 § 2 (writer stage 7): the platform video. file_id and poster_file_id are files of
 * the club storage, untertitel_file_id a WebVTT file; whether each is public, ready and of the
 * right type the event-service resolves (vereinsablage-aufloesen v1). The description has no
 * length of its own in v4 § 4 (v5.4 § 5 Nr. 4: not cut to 80 characters); it is held to the 8 KiB
 * of a slot text. The club-service takes the kind only once v4 stage 4 is released (else slot_kind)
 * and never in the header (kopf_slot_kind).
 */
export const VIDEO_KIND = "video";
const videoConfig = z.object({
  file_id: uuid.describe("Video der Vereinsablage (MP4, H.264/AAC, höchstens 20 MiB und 60 s)."),
  poster_file_id: uuid.describe("Standbild der Vereinsablage; es steht, solange das Video nicht läuft, und ersetzt es, wenn es nicht abspielbar ist."),
  untertitel_file_id: uuid.optional().describe("Untertitel als WebVTT der Vereinsablage; Pflicht, wenn im Video gesprochen wird."),
  beschreibung: slotText.optional().describe("Beschreibung des Bildinhalts für Screenreader; Pflicht bei wesentlicher Bildinformation."),
  selbststart: z.boolean().optional().describe("Stumm selbst starten, solange das Video sichtbar ist; nie bei reduzierter Bewegung oder angehaltenem Bewegungsschalter."),
}).strict();
const dataFilterValue = z.union([z.string().max(80), z.number().int(), z.boolean(), z.array(z.string().max(80)).max(50)]);
const dataConfig = z.object({ source: z.enum(EVENT_DATA_SOURCES) }).catchall(dataFilterValue)
  .refine((value) => Object.keys(value).length <= 10, "Höchstens 10 Filter je Datenanker.");
const scaffoldSlot = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("heading"), config: z.object({ text: slotText.optional() }).strict().nullable().optional() }).strict(),
  z.object({ kind: z.literal("text"), config: z.object({ content: slotText.optional() }).strict().nullable().optional() }).strict(),
  z.object({ kind: z.literal("link"), config: z.object({ label: maxChars(120).optional(), href: slotHref.optional(), new_tab: z.boolean().optional() }).strict().nullable().optional() }).strict(),
  z.object({ kind: z.literal("image"), config: z.object({ file_id: uuid, alt: maxChars(300).optional(), credit: maxChars(120).optional() }).strict() }).strict(),
  ...EVENT_SECTION_KINDS.map((kind) => z.object({ kind: z.literal(kind), config: sectionConfig.nullable().optional() }).strict()),
  z.object({ kind: z.literal("data"), config: dataConfig }).strict(),
  // v4 § 6 E8 (stage 3): the platform block of a menu card. A slot of its own, not the whole section
  // event.speisekarten; the club-service takes it only once stage 3 is released (else slot_kind).
  z.object({ kind: z.literal(MENU_CARD_KIND), config: menuCardConfig.nullable().optional() }).strict(),
  // event-seite-geruest v5 (stage 6): "Hier bist du", the table plan and "Alle Karten".
  z.object({ kind: z.literal("event.hier"), config: v5BlockConfig.nullable().optional() }).strict(),
  z.object({ kind: z.literal("event.tischplan"), config: tablePlanConfig.nullable().optional() }).strict(),
  z.object({ kind: z.literal("event.karten_alle"), config: v5BlockConfig.nullable().optional() }).strict(),
  // event-seite-geruest v5.8 § 3.1: the day choice, a block like event.hier ({"kind":"event.tagwahl"};
  // there is no slot kind "block"). Valid only in the template bereich, at most one per template: the
  // club-service checks place and count (vokabular_kontext, vokabular_anzahl); it counts as a slot.
  z.object({ kind: z.literal("event.tagwahl"), config: v5BlockConfig.nullable().optional() }).strict(),
  // event-seite-geruest v5.4 (writer stage 7): the platform video of v4 § 4.
  z.object({ kind: z.literal(VIDEO_KIND), config: videoConfig }).strict(),
  // event-seite-geruest v5.6 § 1 (writer stage 8): the mark "powered by Comvenio", without configuration;
  // the service stores {} (empty forms: config missing, null or {}).
  z.object({ kind: z.literal("event.powered"), config: z.object({}).strict().nullable().optional() }).strict(),
  // event-copy v1 § 1.4 (writer stage 9): the copy slot shows one text key of the directory as plain
  // text; exactly {key}. Whether the key is in the directory the club-service judges (copy_key), so a
  // round trip with a newer directory loses nothing. Body only: the club-service refuses it in the header.
  z.object({ kind: z.literal(COPY_SLOT_KIND), config: z.object({ key: z.string().min(1).max(100).describe("Textschlüssel des Verzeichnisses (cai.event.23.copy_set_reset operation keys), z. B. \"hero.tagline\".") }).strict() }).strict(),
  // publication v2 § 11.1 (writer stage 10): the frame of an app of the same event. The form the club-service checks
  // (geruest_rahmen.check_config); whether the app is active is the event-service's question (inactive: app null).
  // Body only: the club-service refuses it in the header (slot_kind_not_allowed); at most two per row.
  z.object({ kind: z.literal(RAHMEN_SLOT_KIND), config: rahmenConfig }).strict(),
] as unknown as [z.ZodObject<any>, z.ZodObject<any>, ...z.ZodObject<any>[]]);
// The byte limit of all slots (64 KiB) is the service's to judge: it measures its own
// serialization, which a client cannot repeat exactly (codex round finding 9); 413
// scaffold_too_large reaches the caller as a refused input.
const slotName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/u, "Slot-Name: a-z, 0-9 und Bindestrich, höchstens 63 Zeichen.");
const slotMap = z.record(slotName, scaffoldSlot)
  .refine((value) => Object.keys(value).length <= SCAFFOLD_MAX_SLOTS, `Höchstens ${SCAFFOLD_MAX_SLOTS} Slots.`);
// show answers the slots as a list with their names (a typed output); set and preview take that
// list back as it is, or the object { name: { kind, config } } the service stores.
// The handler turns the list into that object (handlers.ts slotObject); no transform here, so the
// published input schema names both forms.
const namedSlot = z.discriminatedUnion("kind", scaffoldSlot.options.map((option) => option.extend({ name: slotName })) as unknown as [z.ZodObject<any>, z.ZodObject<any>, ...z.ZodObject<any>[]]);
const slotList = z.array(namedSlot)
  .max(SCAFFOLD_MAX_SLOTS, `Höchstens ${SCAFFOLD_MAX_SLOTS} Slots.`)
  .refine((items) => unique(items, (item) => String(item.name)), "Jeder Slot-Name darf nur einmal vorkommen.");
const scaffoldSlots = z.union([slotMap, slotList]);
/** The slots in either form as the object the service stores (only the keys and kinds matter for the count). */
const slotKeys = (value: unknown): Record<string, unknown> => Array.isArray(value)
  ? Object.fromEntries(value.map((item: Record<string, unknown>) => [String(item.name), item]))
  : (value ?? {}) as Record<string, unknown>;
// Own header, fonts and endless motion (event-seite-geruest v2 § 0-§ 2, § 5). Left out of set, a
// field keeps its stored value; null or "" empties it. Which families exist, the markup of the
// header and the motion rules the club-service judges.
const HEADER_MAX_SLOTS = 20;
const headerSlot = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("nav"), config: z.object({}).strict().nullable().optional() }).strict(),
  ...scaffoldSlot.options.filter((option) => ["heading", "text", "link"].includes(option.shape.kind.value)),
] as unknown as [z.ZodObject<any>, z.ZodObject<any>, ...z.ZodObject<any>[]]);
// § 1: exactly one slot of kind nav, in the map and in the list form (club-service kopf_nav_*).
const ONE_NAV = "Genau ein Slot der Art nav im Kopf.";
const headerSlotMap = z.record(slotName, headerSlot)
  .refine((value) => Object.keys(value).length <= HEADER_MAX_SLOTS, `Höchstens ${HEADER_MAX_SLOTS} Slots im Kopf.`)
  .refine((value) => Object.values(value).filter((entry) => entry.kind === "nav").length === 1, ONE_NAV);
const headerSlotList = z.array(z.discriminatedUnion("kind", headerSlot.options.map((option) => option.extend({ name: slotName })) as unknown as [z.ZodObject<any>, z.ZodObject<any>, ...z.ZodObject<any>[]]))
  .max(HEADER_MAX_SLOTS, `Höchstens ${HEADER_MAX_SLOTS} Slots im Kopf.`)
  .refine((items) => unique(items, (item) => String(item.name)), "Jeder Slot-Name darf nur einmal vorkommen.")
  .refine((items) => items.filter((item) => item.kind === "nav").length === 1, ONE_NAV);
const scaffoldHeader = z.object({
  html: maxBytes(16 * 1024, "HTML des Kopfs").refine((value) => value.trim() !== "", "Der Kopf braucht HTML."),
  slots: z.union([headerSlotMap, headerSlotList]),
}).strict();
// Lengths in code points, as the club-service counts them (Python len), not UTF-16 units.
const codePoints = (value: string) => [...value].length;
const eventFont = z.object({
  family: z.string().trim().refine((value) => codePoints(value) >= 1 && codePoints(value) <= 64, "Schriftfamilie: 1 bis 64 Zeichen."),
  source: z.enum(["system", "plattform", "verein"]),
  font_id: uuid.optional(),
  // null is "no weight", as the service reads it.
  weight: z.number().int().min(100).max(900).multipleOf(100).nullable().optional(),
}).strict().refine((font) => (font.source === "verein") === (font.font_id !== undefined), "font_id gehört genau zu source verein.");
// v4 § 5 (stage 3), as homepage-geruest-modus v2 § 5: images of the club storage by name. Name,
// count and uniqueness as the club-service checks them (asset_form); the file itself (own club,
// public, ready, image) the content-service resolves when the skeleton is written.
export const SCAFFOLD_MAX_ASSETS = 16;
const scaffoldAsset = z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/u, "Name eines Assets: a-z am Anfang, dann a-z, 0-9 und Bindestrich, 2 bis 31 Zeichen."),
  file_id: uuid,
}).strict();
const scaffoldAssets = z.array(scaffoldAsset)
  .max(SCAFFOLD_MAX_ASSETS, `Höchstens ${SCAFFOLD_MAX_ASSETS} Assets.`)
  .refine((items) => unique(items, (item) => item.name), "Jeder Asset-Name darf nur einmal vorkommen.");
const scaffoldContent = {
  html: maxBytes(64 * 1024, "HTML").refine((value) => value.trim() !== "", "Das Gerüst braucht HTML."),
  css: maxBytes(32 * 1024, "CSS").optional(),
  slots: scaffoldSlots.optional(),
  header: scaffoldHeader.nullable().optional().describe("Eigener Kopf statt der Plattformleiste; null nimmt ihn weg."),
  fonts: z.object({ heading: eventFont.nullable().optional(), body: eventFont.nullable().optional() }).strict().nullable().optional().describe("Schriften nur dieser Seite; null nimmt die Vereinsschrift."),
  motion_css: maxBytes(8 * 1024, "Bewegungs-CSS").optional().describe("Dauerbewegung, nur mit eigenem Kopf und Bewegungsschalter; leer nimmt sie weg."),
  assets: scaffoldAssets.nullable().optional().describe("Bilder der Vereinsablage mit Namen (höchstens 16) für <img data-datei>, SVG <image data-datei> und var(--cv-bild-<name>); null nimmt sie weg."),
  // event-seite-geruest v5.4 § 4.1, v5.6 § 1.3: the forms the caller knows; the connector sends min(formen_stand, 8), without it 6.
  formen_stand: z.number().int().min(0).max(10).optional().describe("Welche Gestaltungsformen du kennst: 7, wenn du die Formen von Stufe 4 kennst (Slot video, data-nav-leiste, data-nav-leiste-breite, data-nav-scheibe); 8, wenn du zusätzlich den Slot event.powered kennst; 9, wenn du zusätzlich den Copy-Slot event.copy kennst; 10, wenn du zusätzlich den Rahmen-Slot rahmen kennst. Ohne dieses Feld gilt 6; ein gespeichertes Gerüst mit neueren Formen lehnt Comvenio dann ab (scaffold_neuere_formen), damit nichts unbemerkt verloren geht. Nie den Wert rules_version aus show übernehmen."),
} as const;
const scaffoldMode = z.enum(["studio", "scaffold"]);
// event-seite-geruest v3 § 5: the skeleton of one phase; without it the general skeleton.
export const SCAFFOLD_PHASES = ["PRE_EVENT", "LIVE", "POST_EVENT"] as const;
const scaffoldPhase = z.enum(SCAFFOLD_PHASES);
const scaffoldPhaseIn = scaffoldPhase.optional().describe("Phase der Eventseite: PRE_EVENT (vor dem Fest), LIVE (an den Festtagen), POST_EVENT (danach). Ohne dieses Feld das allgemeine Gerüst.");
// The ETag show returned (with or without quotes); the CLI never reads it itself (§ 8).
// A weak ETag (W/…) is refused, not sent as a strong one (codex round finding 4).
const expectedEtag = z.string().trim().min(1).max(200).refine((value) => !/^W\//iu.test(value), "Bitte den etag so senden, wie show ihn liefert (ohne W/).");
// The stored slots as the club-service cleaned them: the fields of § 5, each optional, so a read
// never fails on a field the cleaning left out.
const scaffoldSlotOut = z.object({
  name: z.string().max(80),
  kind: z.string().max(80),
  config: z.object({
    text: z.string().optional(), content: z.string().optional(), label: z.string().optional(), href: z.string().optional(),
    new_tab: z.boolean().optional(), file_id: z.string().optional(), alt: z.string().optional(), credit: z.string().optional(),
    title: z.string().optional(),
    // v4 § 4 video (v5.4 § 5 Nr. 4): the description is not cut to the 80 characters of a filter value.
    poster_file_id: z.string().optional(), untertitel_file_id: z.string().optional(), beschreibung: z.string().optional(), selbststart: z.boolean().optional(),
    // event-copy v1 § 1.4: the key of a copy slot (not cut to the 80 characters of a filter value).
    key: z.string().max(100).optional(),
    // A data anchor: its source and filters (homepage-datenanker v1 §A.1), the caller's own values.
    source: z.string().max(40).optional(),
  }).catchall(dataFilterValue).optional(),
});
// Warnings of the design check (club-service geruest_regeln.Befund): fixed words for class, rule
// and severity, the line, the slot name and an excerpt of the caller's own skeleton.
const scaffoldWarningOut = z.object({
  klasse: z.string().max(80).optional(), regel: z.string().max(20).optional(), schwere: z.string().max(20).optional(),
  zeile: z.number().int().optional(), slot: z.string().max(80).optional(), text: z.string().max(500).optional(),
});
const eventFontOut = z.object({ family: z.string().refine((value) => codePoints(value) <= 80), source: z.string().max(20), font_id: z.string().max(80).optional(), weight: z.number().int().optional() });
const assetOut = z.object({ name: z.string().max(40), file_id: z.string().max(80) });
// event-service datei_verweise {wo, file_id, typ}: the place in the caller's own skeleton and the type.
const FILE_REFERENCES_MAX = 400;
const fileReferenceOut = z.object({ wo: z.string().max(120), file_id: z.string().max(80), typ: z.string().max(20) });
const scaffoldReadOut = z.object({
  scaffold: z.object({
    event_id: uuid.nullable(), mode: scaffoldMode.nullable(), html: z.string(), css: z.string(),
    slots: z.array(scaffoldSlotOut).max(1_000),
    // Optional: a result kept before v2 has none of them.
    header: z.object({ html: z.string(), slots: z.array(scaffoldSlotOut).max(1_000) }).nullable().optional(),
    fonts: z.object({ heading: eventFontOut.optional(), body: eventFontOut.optional() }).nullable().optional(),
    motion_css: z.string().optional(),
    // v4 § 5: the stored assets; a service before stage 3 sends none.
    assets: z.array(assetOut).max(SCAFFOLD_MAX_ASSETS).nullable().optional(),
    rules_version: z.number().int().nullable(), updated_at: z.string().nullable(),
    // v3 § 2, § 5: the row's phase (null = general); only the general row names the stored phase
    // rows, the current phase and its next boundary. Optional: older results and services lack them.
    phase: scaffoldPhase.nullable().optional(),
  }),
  phases: z.array(z.object({ phase: scaffoldPhase, etag: z.string().max(200).nullable(), rules_version: z.number().int().nullable(), updated_at: z.string().nullable() })).max(3).optional(),
  current_phase: scaffoldPhase.nullable().optional(),
  phase_until: z.string().max(40).nullable().optional(),
  // v5.4 § 4.1: the formen_stand set and preview need for a stored form of writer stage 7.
  formen_stand_noetig: z.number().int().min(0).max(10).optional(),
  warnings: z.array(scaffoldWarningOut).max(SCAFFOLD_MAX_WARNINGS),
  warnings_total: z.number().int().min(0).optional(),
  // v4 § 5: the files a write references (only in the answer of set).
  datei_verweise: z.array(fileReferenceOut).max(FILE_REFERENCES_MAX).optional(),
  etag: z.string().max(200).nullable(),
});
const scaffoldDeletedOut = z.object({ deleted: z.literal(true), mode: z.literal("studio"), previews_revoked: z.literal(true) });
// v3 § 5: deleting one phase names it and says that the general page and the other previews stay.
const scaffoldPhaseDeletedOut = z.object({ deleted: z.literal(true), phase: scaffoldPhase, previews_revoked: z.literal("phase"), hint: z.string() });
const scaffoldPreviewOut = z.object({ preview_id: uuid.nullable(), expires_at: z.string().nullable(), url: z.string().max(2_048).nullable(), hint: z.string(), phase: scaffoldPhase.nullable().optional(), zeitpunkt: z.string().max(64).nullable().optional(), datei_verweise: z.array(fileReferenceOut).max(FILE_REFERENCES_MAX).optional() });
// v4 § 6 E8: the checked copy of a menu template (event-service MenuTemplateRead).
const menuTemplateOut = z.object({
  menu_template: z.object({
    file_id: z.string().max(80), sha256: z.string().max(64), html: z.string(), css: z.string(),
    slots: z.array(scaffoldSlotOut).max(1_000), rules_version: z.number().int().nullable(), updated_at: z.string().nullable(),
  }),
  warnings: z.array(scaffoldWarningOut).max(SCAFFOLD_MAX_WARNINGS),
});
const menuTemplateDeletedOut = z.object({ deleted: z.literal(true), menu_template: z.literal(true), hint: z.string() });
// v4 § 5: the checked copy of a design theme (event-service event_design_themes.thema).
const themeTakenOverOut = z.object({
  thema: z.object({
    file_id: z.string().max(80), sha256: z.string().max(64), uebernommen_at: z.string().max(40).nullable(),
    // Colours as a list of name and value; fonts in the form of `fonts` of the skeleton (v2 § 2).
    farben: z.array(z.object({ name: z.string().max(40), wert: z.string().max(80) })).max(32),
    schriften: z.object({ heading: eventFontOut.optional(), body: eventFontOut.optional() }).nullable(), css: z.string(),
  }),
  hint: z.string(),
});
const scaffoldRevokedOut = z.object({ deleted: z.literal(true), id: uuid });
const scaffoldAllRevokedOut = z.object({ deleted: z.literal(true), previews_revoked: z.literal(true) });
const scaffoldOutput = z.union([confirmationPreviewOut, scaffoldReadOut, scaffoldDeletedOut, scaffoldPhaseDeletedOut, scaffoldPreviewOut, scaffoldRevokedOut, scaffoldAllRevokedOut, menuTemplateOut, menuTemplateDeletedOut, themeTakenOverOut, z.null()]);
const ownGroupOutput = z.union([confirmationPreviewOut, ownGroupsOut]);
const tableOutput = z.union([confirmationPreviewOut, suggestionOut, confirmOut, releaseOut]);

// 3D model of a site plan (contract event-lageplan-3d v1 § 2): the limits of the event-service,
// checked before the call so a wrong body never leaves the connector. The service checks the
// files themselves (§ 3) and answers plan_3d_invalid: <part>.
const PLAN_3D_SYMBOLS = ["zelt", "glas", "bar", "wurst", "besteck", "watte", "dosen", "wc", "info"] as const;
// The service's text rule: trimmed, 1-160 characters, no control characters (codex finding 11).
const plan3dText = z.string().trim().min(1)
  .refine((value) => [...value].length <= 160, "Höchstens 160 Zeichen.")
  .refine((value) => !/[\u0000-\u001f]/u.test(value), "Keine Steuerzeichen.");
const groupId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/u, "Gruppen-ID: a-z, 0-9, _ und -, höchstens 32 Zeichen.");
/** https only, without user name or password: the link is public (codex finding 4). */
const httpsLink = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
};
const finite = z.number().finite().min(-100_000).max(100_000);
const imagePercent = z.number().finite().min(0).max(100);
const cameraView = z.object({
  target: z.tuple([finite, finite]),
  distance: z.number().finite().positive().max(5_000),
  azimuth: z.number().finite().min(-360).max(360),
  elevation: z.number().finite().min(-90).max(90),
}).strict();
const plan3dGroup = z.object({ id: groupId, name: plan3dText, color, filter: z.boolean().optional() }).strict();
const plan3dPoint = z.object({
  area_id: uuid,
  group: groupId.nullable().optional(),
  symbol: z.enum(PLAN_3D_SYMBOLS).nullable().optional(),
  position: z.tuple([finite, finite, finite]),
  image: z.tuple([imagePercent, imagePercent]).nullable().optional(),
  view: cameraView.nullable().optional(),
  provisional: z.boolean().optional(),
}).strict();
const plan3dCredit = z.object({
  text: plan3dText,
  url: z.string().trim().max(300).regex(/^https:\/\/[^\s"<>\\`]+$/u, "Nur https-Adressen.").refine(httpsLink, "Nur https-Adressen ohne Benutzername und Kennwort.").nullable().optional(),
}).strict();
// § 2: the service takes the day image from the plan when the model is set and names it in show
// as image_file_id; the body has no such field. A model copied from show is refused with a
// sentence that says where the day image comes from.
export const PLAN_3D_DAY_IMAGE_REFUSAL = "Das Tagesbild kommt vom Plan: Der Dienst übernimmt beim Setzen das Bild des Plans, image_file_id wird nicht mitgesendet (show nennt es nur). Ein anderes Tagesbild: erst das Bild des Plans mit cai.plan.04.update ändern, dann das Modell neu setzen.";
const plan3dModel = z.object({
  file_id: uuid,
  image_file_id: refused(PLAN_3D_DAY_IMAGE_REFUSAL),
  night_image_file_id: uuid.nullable().optional(),
  image_alt: plan3dText,
  note: plan3dText.nullable().optional(),
  credits: z.array(plan3dCredit).min(1).max(5),
  rights_confirmed: z.literal(true, { message: "Die Rechte an Modell, Bildern und Logos müssen vorliegen und bestätigt werden (rights_confirmed: true)." }),
  start_night: z.boolean().optional(),
  view: z.object({ wide: cameraView.nullable().optional(), tall: cameraView.nullable().optional() }).strict().nullable().optional(),
  lights: z.array(z.tuple([finite, finite, finite, z.number().finite().min(0).max(100_000)])).max(8).optional(),
  groups: z.array(plan3dGroup).max(6).optional(),
  // lageplan-3d v2 § 1.4: a detail plan needs no point; the service asks a main plan for one.
  points: z.array(plan3dPoint).max(40).default([]),
  // lageplan-3d v3 § 7.3: festival roles named in the file (at most 6). The service refuses a non-empty list for now
  // (plan_3d_invalid: persons_unavailable), until it can lock the model file itself on a withdrawal.
  model_persons: z.array(uuid).max(6).optional().describe("Festrollen, deren Namen in der Modelldatei stehen (höchstens 6). Der Dienst lehnt das vorerst ab (persons_unavailable)."),
}).strict()
  .refine((value) => unique(value.points, (point) => point.area_id), { message: "Je Bereich höchstens ein Punkt.", path: ["points"] })
  .refine((value) => unique(value.groups ?? [], (group) => group.id), { message: "Jede Gruppen-ID nur einmal.", path: ["groups"] })
  .refine((value) => value.points.every((point) => point.group == null || (value.groups ?? []).some((group) => group.id === point.group)), { message: "Ein Punkt nennt eine Gruppe, die es nicht gibt.", path: ["points"] });
const cameraViewOut = z.object({ target: z.array(z.number()).max(2), distance: z.number(), azimuth: z.number(), elevation: z.number() });
const plan3dModelOut = z.object({
  model: z.object({
    file_id: uuid, night_image_file_id: uuid.nullable(), image_file_id: uuid.nullable(),
    // Output bounds in UTF-16 units: 160 characters of the input may take up to 320 (codex finding 9).
    image_alt: z.string().max(400), note: z.string().max(400).nullable(),
    credits: z.array(z.object({ text: z.string().max(400), url: z.string().max(300).nullable() })).max(5),
    rights_confirmed: z.boolean(), rights_confirmed_at: z.string().max(40).nullable(), start_night: z.boolean(),
    view: z.object({ wide: cameraViewOut.nullable(), tall: cameraViewOut.nullable() }).nullable(),
    lights: z.array(z.array(z.number()).max(4)).max(8),
    groups: z.array(z.object({ id: z.string().max(32), name: z.string().max(400), color: z.string().max(7), filter: z.boolean() })).max(6),
    points: z.array(z.object({
      area_id: uuid, group: z.string().max(32).nullable(), symbol: z.string().max(20).nullable(),
      position: z.array(z.number()).max(3), image: z.array(z.number()).max(2).nullable(), view: cameraViewOut.nullable(), provisional: z.boolean(),
    })).max(40),
    size_bytes: z.number().int().min(0), sha256: z.string().max(64),
    // lageplan-3d v3 § 6.1: the nodes flaeche_… of the file, for the surfaces of the surroundings.
    surface_nodes: z.array(z.string().max(64)).max(200).optional(),
    // § 7.3: the roles declared for this file (once the service takes them).
    model_persons: z.array(uuid).max(6).optional(),
  }),
  // The day image of the plan was swapped or removed: the page shows no 3D until set again (§ 2).
  stale: z.boolean(),
  // § 7.5: a declared role lost its consent; the public model file is withheld until a model without the name is set.
  persons_withheld: z.boolean().optional(),
  persons_task: z.string().max(300).optional(),
  // lageplan-3d v2 § 2.3, § 6: the special names found in an inner model (eingang, fahnenwand_<n>, …).
  special_names: z.array(z.string().max(64)).max(200),
});
// The public plan (catering v4 § 5, lageplan-3d v2 § 1.3): tables only in the public form; the
// tent's public area (tent_area_id) decides which card the tent shows.
const publicPlanTableOut = z.object({
  id: uuid, number: z.number().int().nullable(), capacity: z.number().int(), shape: z.string().max(40), furniture_type: z.string().max(40),
  pos_x: z.number().nullable(), pos_y: z.number().nullable(), rotation: z.number(), length_m: z.number().nullable(), width_m: z.number().nullable(),
  assignment_type: z.string().max(40), label: z.string().max(300).nullable(), assigned_club_id: uuid.nullable(), logo_file_id: uuid.nullable(),
  // The released name of a table ("named") and the credit of its logo; null on a reserved table.
  assignment_label: z.string().max(300).nullable(), logo_credit: z.string().max(300).nullable(),
  is_reserved: z.boolean(),
});
const publicPlanOut = z.object({ plan_id: uuid, tent_area_id: uuid.nullable(), has_model: z.boolean(), tables: z.array(publicPlanTableOut).max(2_000) });
const plan3dRemovedOut = z.object({ deleted: z.literal(true), id: uuid });
const plan3dOutput = z.union([confirmationPreviewOut, plan3dModelOut, plan3dRemovedOut, publicPlanOut]);
// ── Surroundings of a 3D plan (contract event-lageplan-3d v3 § 2) ───────────────────────────────
// Strict like the service. Metres in the frame of the model: [east, north] in the surroundings, [east,
// north, height] on the festival ground. Counts and ids across lists are checked here as well, so a wrong
// body never leaves the connector; the service checks files and the frame (§ 2.6).
const placeText = (max: number) => z.string().trim().min(1)
  .refine((value) => [...value].length <= max, `Höchstens ${max} Zeichen.`)
  .refine((value) => !/[\u0000-\u001f]/u.test(value), "Keine Steuerzeichen.");
const surroundingsId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/u, "ID: a-z, 0-9, _ und -, höchstens 32 Zeichen.");
const AREA_LIMIT_M = 5_000;
const metres = z.number().finite().min(-AREA_LIMIT_M).max(AREA_LIMIT_M);
export const SURROUNDINGS_KINDS = ["festplatz", "parking", "bus_parking", "bus_stop", "access", "entrance", "footpath", "no_access", "assembly", "parade_waypoint", "service", "info", "street"] as const;
export const SURROUNDINGS_GROUND_KINDS = ["office", "service", "info", "entrance", "no_access"] as const;
const surroundingsPlace = z.object({
  id: surroundingsId,
  stage: z.enum(["umgebung", "festplatz"]),
  kind: z.enum([...SURROUNDINGS_KINDS, "office"]),
  name: placeText(60),
  text: placeText(160).nullable().optional(),
  position: z.array(z.number().finite()).min(2).max(3),
  image: z.tuple([imagePercent, imagePercent]).nullable().optional().describe("Nur Festplatz: Lage auf dem Ersatzbild in Prozent von links oben."),
  angle: z.number().finite().min(-180).max(180).nullable().optional().describe("Nur bei kind street: Grad gegen Ost."),
  prio: z.number().int().min(0).max(9).optional(),
}).strict().superRefine((place, ctx) => {
  const bad = (message: string, path: string) => ctx.addIssue({ code: "custom", path: [path], message });
  if (place.stage === "umgebung") {
    if (!(SURROUNDINGS_KINDS as readonly string[]).includes(place.kind)) bad("In der Umgebung gibt es diese Art von Ort nicht.", "kind");
    if (place.position.length !== 2 || place.position.some((value) => Math.abs(value) > AREA_LIMIT_M)) bad("Umgebung: [Ost, Nord] in Metern, höchstens 5.000 m.", "position");
    if (place.image != null) bad("Das Ersatzbild-Maß gibt es nur auf dem Festplatz.", "image");
  } else {
    if (!(SURROUNDINGS_GROUND_KINDS as readonly string[]).includes(place.kind)) bad("Auf dem Festplatz sind nur office, service, info, entrance und no_access erlaubt.", "kind");
    if (place.position.length !== 3 || place.position.some((value, index) => index < 2 ? Math.abs(value) > AREA_LIMIT_M : value < -50 || value > 200)) bad("Festplatz: [Ost, Nord, Höhe], Höhe −50 bis 200 m.", "position");
  }
  if (place.angle != null && place.kind !== "street") bad("angle nur bei kind street.", "angle");
});
const surroundingsWay = z.object({
  id: surroundingsId,
  kind: z.enum(["car", "foot", "parade", "einzug"]),
  points: z.array(z.tuple([metres, metres])).min(2).max(500),
}).strict().refine((way) => way.kind !== "einzug" || way.points.length <= 100, { message: "Ein Weg einzug hat 2 bis 100 Punkte.", path: ["points"] });
const surroundingsLegend = z.object({
  kind: z.enum(["car", "foot", "bus", "no_access", "parade", "service", "info"]),
  title: placeText(60),
  text: placeText(160).nullable().optional(),
}).strict();
const surroundingsSurface = z.object({
  node: z.string().regex(/^flaeche_[a-z0-9][a-z0-9_-]{0,31}$/u, "Knoten: flaeche_<id>."),
  file_id: uuid,
  kind: z.enum(["host", "performer", "platform"]),
  credit: placeText(160).nullable().optional(),
}).strict().refine((surface) => surface.kind !== "performer" || Boolean(surface.credit), { message: "Eine Fläche für einen Auftretenden braucht die Urhebernennung (credit).", path: ["credit"] });
const surroundingsImage = z.object({
  file_id: uuid,
  frame: z.tuple([metres, metres, metres, metres]).describe("[West, Süd, Ost, Nord] in Metern des Modells; das Bild ist nach Norden ausgerichtet."),
  alt: placeText(160),
}).strict().refine((image) => image.frame[0] < image.frame[2] && image.frame[1] < image.frame[3], { message: "Rahmen: West < Ost und Süd < Nord.", path: ["frame"] });
const surroundingsIn = z.object({
  rights_confirmed: z.literal(true, { message: "Die Rechte an Bild, Flächenbildern und Kartengrundlage müssen vorliegen und bestätigt werden (rights_confirmed: true); die Bestätigung steht wörtlich in der Vorschau." }),
  credits: z.array(plan3dCredit).min(1).max(5),
  image: surroundingsImage.nullable().optional(),
  places: z.array(surroundingsPlace).max(80).default([]),
  ways: z.array(surroundingsWay).max(12).default([]),
  legend: z.array(surroundingsLegend).max(8).default([]),
  surfaces: z.array(surroundingsSurface).max(12).default([]),
}).strict()
  .refine((value) => new Set([...value.places.map((place) => place.id), ...value.ways.map((way) => way.id)]).size === value.places.length + value.ways.length, { message: "Jede ID nur einmal über Orte und Wege.", path: ["places"] })
  .refine((value) => value.places.filter((place) => place.stage === "umgebung").length <= 60 && value.places.filter((place) => place.stage === "festplatz").length <= 20, { message: "Höchstens 60 Orte in der Umgebung und 20 auf dem Festplatz.", path: ["places"] })
  .refine((value) => value.places.filter((place) => place.kind === "festplatz").length <= 1, { message: "Höchstens ein Ort mit kind festplatz.", path: ["places"] })
  .refine((value) => value.ways.filter((way) => way.kind === "parade").length <= 1, { message: "Höchstens ein Weg mit kind parade.", path: ["ways"] })
  .refine((value) => value.ways.filter((way) => way.kind === "einzug").length <= 1, { message: "Höchstens ein Weg mit kind einzug.", path: ["ways"] });
const surroundingsOut = z.object({
  rights_confirmed: z.boolean(),
  rights_confirmed_at: z.string().max(40).nullable().optional(),
  credits: z.array(z.object({ text: z.string().max(400), url: z.string().max(300).nullable() })).max(5),
  image: z.object({ file_id: uuid, frame: z.array(z.number()).max(4), alt: z.string().max(400) }).nullable(),
  places: z.array(z.object({
    id: z.string().max(32), stage: z.string().max(12), kind: z.string().max(20), name: z.string().max(400), text: z.string().max(400).nullable(),
    position: z.array(z.number()).max(3), image: z.array(z.number()).max(2).nullable(), angle: z.number().nullable(), prio: z.number().int(),
  })).max(80),
  ways: z.array(z.object({ id: z.string().max(32), kind: z.string().max(10), points: z.array(z.array(z.number()).max(2)).max(500) })).max(12),
  legend: z.array(z.object({ kind: z.string().max(12), title: z.string().max(400), text: z.string().max(400).nullable() })).max(8),
  surfaces: z.array(z.object({ node: z.string().max(64), file_id: uuid, kind: z.string().max(12), credit: z.string().max(400).nullable() })).max(12),
});
const surroundingsReadOut = z.object({
  surroundings: surroundingsOut.nullable(),
  etag: z.string().max(200).nullable(),
  // § 11: every public text and image, for the review before the first public switch.
  durchsicht: z.array(z.object({ feld: z.string().max(120), text: z.string().max(600) })).max(600).optional(),
  warnings: z.array(z.object({ code: z.string().max(60), text: z.string().max(400) })).max(20).optional(),
  hint: optText(600),
});
// ── Sponsor surfaces of a 3D plan (contract event-lageplan-3d v3.2 § 1, § 6) ────────────────────────
const sponsorSurfaceIn = z.object({
  node: z.string().regex(/^flaeche_[a-z0-9][a-z0-9_-]{0,31}$/u, "Knoten: flaeche_<id>."),
  sponsor_link_id: uuid,
  file_id: uuid.nullable().optional(),
}).strict();
const sponsorSurfaceOut = z.object({
  node: z.string().max(64), sponsor_link_id: uuid, file_id: uuid.nullable(),
  tier: z.string().max(20).nullable().optional(), is_sponsored: z.boolean().nullable().optional(), kennzeichnung: z.string().max(200).optional(),
});
const surfacesReadOut = z.object({
  nodes: z.array(z.string().max(64)).max(200),
  surfaces: z.array(sponsorSurfaceOut).max(12),
  rights_confirmed_at: z.string().max(40).nullable().optional(),
  etag: z.string().max(200).nullable(),
});
const surfacesOutput = z.union([confirmationPreviewOut, surfacesReadOut]);
const surroundingsOutput = z.union([confirmationPreviewOut, surroundingsReadOut, z.object({ deleted: z.literal(true), id: uuid })]);
// cai.plan.15.layout (catering v4 § 1, § 4): the layout state of a plan and the answers of its writes.
const layoutShowOut = z.object({
  plan_id: uuid, name: z.string().max(300).nullable(), detail_plan: z.boolean(), layout_locked: z.boolean(), layout_locked_at: z.string().max(64).nullable(),
  keep_clear_zones: z.array(z.object({ id: uuid, name: z.string().max(300).nullable() })).max(2_000),
  tables: z.array(z.object({ id: uuid, number: z.number().int().nullable(), capacity: z.number().int(), pinned: z.boolean(), assigned: z.boolean() })).max(2_000),
});
const layoutPlanOut = z.object({ plan_id: uuid, layout_locked: z.boolean(), layout_locked_at: z.string().max(64).nullable() });
const layoutTableOut = z.object({ id: uuid, number: z.number().int().nullable(), pinned: z.boolean() });
const layoutZoneOut = z.object({ id: uuid, name: z.string().max(300).nullable(), keep_clear: z.boolean() });
const layoutOutput = z.union([confirmationPreviewOut, layoutShowOut, layoutPlanOut, layoutTableOut, layoutZoneOut]);

// Guest feed (moments) of an event: message-service app/routes/message.py, GuestFeedPostCreate and
// its answers PublicEventFeedItem, PublicEventFeedPostResult and EventFeedModerationItem.
// image_file_id names an image the content-service took through its guest-feed upload for exactly
// this event (POST /public/event-feed/{event_id}/upload, object key event-feed/{event_id}/…), at most
// 60 minutes before the post; any other file of the club is refused with 422. The CLI has no
// upload of that kind yet.
export const FEED_BODY_MAX = 500;
// Public anchor sources (cai.event.38): what a guest reads, tagged with the source so the union
// is unambiguous. Fields of persons the page does not show are left out (program: no
// responsible_member_id); the moments answer names every field outside the allowed five.
// A program item without area_id is event-wide (event-service PR #223: hidden default area).
const when = z.string().max(64);
const optWhen = when.nullable().optional();
const optId = uuid.nullable().optional();
const anchorAreaOut = z.object({
  id: uuid, event_id: uuid, name: z.string().max(200), kurztext: optText(80), symbol: z.enum(AREA_SYMBOLS).nullable().optional(),
  sort_order: z.number().int().nullable().optional(), public_description: optText(5_000), area_category: optText(100),
  color: optText(20), is_public: z.boolean().optional(), opens_at: optWhen, closes_at: optWhen,
  // v1.4 § 1.2: present only when the file still met every condition at output, else all three missing.
  image_file_id: optId, image_alt: optText(200), image_credit: optText(120),
  // v1.5 § 3.4: travels with the other three image fields.
  image_kind: optText(12),
});
const anchorHoursOut = z.object({ day: when, opens_at: when, closes_at: when, note: optText(120) });
const anchorProgramOut = z.object({
  id: uuid, event_id: uuid, area_id: optId, title: z.string().max(500), description: optText(5_000), time_label: optText(200),
  start_time: optWhen, end_time: optWhen, icon: optText(100), image_url: optText(2_048), image_file_id: optId, flyer_file_id: optId,
  reference_label: optText(500), reference_url: optText(2_048), sort_order: z.number().int(),
  place_text: optText(80),
});
const anchorSponsorLinkOut = z.object({
  id: uuid, area_id: optId, advertiser_id: uuid, tier: optText(160), sort_order: z.number().int(), is_sponsored: z.boolean(),
  unpaid_support_confirmed: z.boolean().optional(),
});
const anchorDayOut = z.object({
  id: uuid, title: z.string().max(500), start_time: optWhen, end_time: optWhen, parent_event_id: optId,
  // v1.5 § 4.1: only while the programme is visible; the four image fields only together.
  day_title: optText(60), day_color: optText(7), day_image_file_id: optId, day_image_alt: optText(200), day_image_credit: optText(120), day_image_kind: optText(12),
});
const anchorFestivalOut = z.object({
  event_id: uuid, festival_kind: z.string().max(80), anniversary_years: z.number().int().nullable().optional(),
  founding_year: z.number().int().nullable().optional(), motto: optText(300), logo_file_id: optId, show_countdown: z.boolean(),
  greetings: z.array(z.object({ author_name: z.string().max(200), author_title: optText(200), photo_file_id: optId, text: z.string().max(5_000) })).max(20),
  faq: z.array(z.object({ question: z.string().max(300), answer: z.string().max(3_000) })).max(40),
  chronik: z.array(z.object({ jahr: z.number().int(), titel: z.string().max(80), text: optText(400) })).max(30),
  roles: z.array(z.object({ role: z.string().max(80), display_name: z.string().max(200), title: optText(200) })).max(40),
  guest_clubs: z.array(z.object({ name: z.string().max(200), logo_file_id: optId, logo_credit: optText(300), parade_position: z.number().int().nullable().optional() })).max(200),
});
const anchorNewsOut = z.object({
  id: uuid, title: z.string().max(500), teaser: optText(1_000), category: optText(200), published_at: optWhen,
  is_pinned: z.boolean(), cover_image_file_id: optId,
});
// Public event cards (supply-service PublicEventMenuRead): prices as the service serializes a
// Decimal; age_group null = "Altersgrenze ungeprüft"; allergens_confirmed false = "ungeprüft".
const anchorAllergenOut = z.object({ type: z.string().max(40).optional(), name: z.string().max(100), symbol: z.string().max(16).nullable().optional() });
const anchorColorantOut = z.object({ type: z.string().max(40).optional(), name: z.string().max(100), e_number: z.string().max(10).nullable().optional() });
const anchorMoney = z.union([z.number(), z.string().max(20)]).nullable().optional();
const anchorMenuItemOut = z.object({
  id: uuid, name: z.string().max(200), description: optText(5_000), price: anchorMoney,
  price_options: z.array(z.object({ label: z.string().max(80), price: z.union([z.number(), z.string().max(20)]), deposit: anchorMoney })).max(100).optional(),
  category: optText(100), type_of_recipe: optText(40), is_available: z.boolean().optional(),
  allergens: z.array(anchorAllergenOut).max(40).optional(), colorants: z.array(anchorColorantOut).max(40).optional(),
  age_group: z.enum(["none", "teen", "adult"]).nullable().optional(), deposit: anchorMoney,
  allergens_confirmed: z.boolean().optional(), sold_out: z.boolean().optional(),
});
const anchorMenuOut = z.object({
  id: uuid, event_id: uuid, event_area_id: optId, menu_id: uuid, notes: optText(5_000), menu_name: optText(200),
  menu_items: z.array(anchorMenuItemOut).max(1_000),
});
export const MOMENT_FIELDS = ["id", "body", "image_path", "published_at", "club_name"] as const;
const anchorMomentOut = z.object({ id: uuid, body: optText(2_000), image_path: optText(500), published_at: when, club_name: optText(200) });
// The live status (event-live-status v1 § 5, v1.1 §§ 1-3; event-service app/schemas/event_live.py).
// The page forms its anchor fields from it (v1 § 6): status_text from an area's status with
// offen_bis / oeffnet_um, laeuft from a program item's status "laeuft", heute from a day's status "heute".
const liveWhen = when.nullable().optional();
const anchorLiveOut = z.object({
  jetzt: when, phase: z.string().max(40).nullable().optional(), gueltig_bis: when,
  heute_day_event_id: optId, festkalendertag: z.string().max(10).nullable().optional(), gekuerzt: z.boolean(),
  festtage: z.array(z.object({
    day_event_id: uuid, status: z.enum(["heute", "kommt", "vorbei"]).nullable().optional(),
    jetzt_titel: optText(500), jetzt_ort: optText(200), jetzt_weitere: z.number().int().min(0).optional(),
  })).max(100),
  areas: z.array(z.object({
    area_id: uuid, status: z.enum(["offen", "zu", "heute_zu", "vorbei"]).nullable().optional(),
    offen_bis: liveWhen, oeffnet_um: liveWhen, jetzt_titel: optText(500),
    heute_fenster: z.array(z.object({ von: when, bis: when })).max(50).optional(),
    heute_von: liveWhen, heute_bis: liveWhen, heute_weitere: z.number().int().min(0).optional(),
  })).max(200),
  program: z.array(z.object({ item_id: uuid, status: z.enum(["laeuft", "kommt", "vorbei"]).nullable().optional() })).max(500),
});
const tagged = <N extends string, T extends z.ZodType>(quelle: N, items: T, max: number) =>
  z.object({ quelle: z.literal(quelle), items: z.array(items).max(max) }).strict();
const single = <N extends string, T extends z.ZodType>(quelle: N, item: T) => z.object({ quelle: z.literal(quelle), item }).strict();
const anchorOutput = z.discriminatedUnion("quelle", [
  tagged("areas", anchorAreaOut, 500), single("area", anchorAreaOut), tagged("area_hours", anchorHoursOut, 21),
  tagged("program", anchorProgramOut, 1_000), tagged("sponsor_links", anchorSponsorLinkOut, 500), tagged("festival_days", anchorDayOut, 100),
  single("festival", anchorFestivalOut), tagged("news", anchorNewsOut, 50),
  single("news_article", anchorNewsOut.extend({ content: z.string().max(200_000) })),
  z.object({ quelle: z.literal("moments"), items: z.array(anchorMomentOut).max(24), unexpected_fields: z.array(z.string().max(100)).max(100) }).strict(),
  tagged("menus", anchorMenuOut, 200),
  single("live", anchorLiveOut),
]);

// The club's festival requests (event-anfrage v1 § 3.3 "Zeile"). Without inhalt the row names the
// request only: who wrote and what (firma, name, email, telefon, nachricht) stays in the service.
export const FESTIVAL_REQUEST_CONTENT = ["firma", "name", "email", "telefon", "nachricht"] as const;
const festivalRequestRow = z.object({
  id: uuid, event_id: optId, fest_titel: optText(500), zweck: z.enum(["sponsor", "kontakt"]),
  status: z.enum(["offen", "beantwortet"]),
  firma: optText(160), name: optText(120), email: optText(254), telefon: optText(40), nachricht: optText(3_000),
  abgesendet_at: optWhen, letzte_antwort_at: optWhen, loeschen_faellig_at: optWhen,
}).strip();
const festivalRequestStatusOut = z.union([
  z.object({ id: uuid, faellig: z.literal(true) }).strict(),
  z.object({
    id: uuid, zweck: z.enum(["sponsor", "kontakt"]), status: z.enum(["offen", "beantwortet"]),
    letzte_antwort_at: optWhen, loeschen_faellig_at: optWhen, faellig: z.literal(false),
  }).strict(),
]);
/** A calendar day that exists (YYYY-MM-DD); its range is checked by the service (§ 3.6). */
const calendarDay = date.refine((value) => {
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
}, "Ein Kalendertag im Format JJJJ-MM-TT.");
/**
 * menu-sold-out-staff v1 § 3.1, MSO-A9: the switch route answers exactly the card, the item, the new
 * value and the card's version. Another form (the whole card, no version, another item or value) is
 * no success; for the saved switch the runtime reports SAVED_RESPONSE_UNREADABLE with the card's id.
 */
const soldOutAnswer = z.object({ event_menu_id: uuid, menu_item_id: uuid, sold_out: z.boolean(), version: z.number().int().min(0), day_event_id: uuid.optional() }).strict();
const soldOutSwitched: K8ResultCheck = (result, input) => {
  const parsed = soldOutAnswer.safeParse(result);
  const sent = input !== null && typeof input === "object" && !Array.isArray(input) ? input : {};
  return parsed.success && parsed.data.event_menu_id.toLowerCase() === String(sent.event_menu_id).toLowerCase()
    && parsed.data.menu_item_id.toLowerCase() === String(sent.menu_item_id).toLowerCase() && parsed.data.sold_out === sent.sold_out
    // menu-sold-out-staff v1.1 § 3: with a day sent the answer names that day; a service that ignores the field would
    // have switched the whole card and answers without it. A day card names its own day without one being sent.
    && (typeof sent.day_event_id !== "string" || parsed.data.day_event_id?.toLowerCase() === sent.day_event_id.toLowerCase());
};
const DAY_RULE_MODES = ["wie_fest", "eigene", "keine"] as const;
const dayRuleAnswer = z.object({ mode: z.enum(DAY_RULE_MODES), gesetzt: z.boolean(), aktiv: z.boolean(), karten: z.array(uuid).max(500) });
const sentObject = (input: unknown): Record<string, unknown> => input !== null && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
const sameUuid = (left: unknown, right: unknown) => typeof left === "string" && typeof right === "string" && left.toLowerCase() === right.toLowerCase();
/** festival-areas v1 § 4.2 (K28): the rule as sent, set; the answer's cards say what the day shows. */
const dayRuleSaved: K8ResultCheck = (result, input) => {
  const parsed = dayRuleAnswer.safeParse(result);
  return parsed.success && parsed.data.mode === sentObject(input).mode && parsed.data.gesetzt;
};
/** festival-areas v1 § 4.2: reset = back to wie_fest, no rule row. */
const dayRuleReset: K8ResultCheck = (result) => {
  const parsed = dayRuleAnswer.safeParse(result);
  return parsed.success && parsed.data.mode === "wie_fest" && !parsed.data.gesetzt;
};
/** festival-areas v1 § 2.4 (K28): the stored row of this day with the sent state; the version rose. */
const daySaved: K8ResultCheck = (result, input) => {
  const row = sentObject(result);
  const sent = sentObject(input);
  const before = sent.version;
  return sameUuid(row.day_event_id, sent.day_event_id) && row.is_active === sent.is_active && row.public_text === sent.public_text
    && typeof row.version === "number" && Number.isInteger(row.version) && row.version > (typeof before === "number" ? before : 0);
};
/** festival-areas v1 § 2.3 (K28): the answer names the area and the day and holds as many windows as were sent. */
const dayHoursSaved: K8ResultCheck = (result, input) => {
  const row = sentObject(result);
  const sent = sentObject(input);
  return sameUuid(row.area_id, sent.area_id) && sameUuid(row.day_event_id, sent.day_event_id) && Array.isArray(row.windows)
    && Array.isArray(sent.windows) && row.windows.length === sent.windows.length;
};
/**
 * festival-overview v1.1 § 4.8 (K28): the stored contact answers with the flag as sent. An older service
 * that ignores the field answers without it (or with the old value) and the write counts as not saved.
 */
const dienstnummerSaved: K8ResultCheck = (result, input) => {
  const row = sentObject(result);
  const sent = sentObject(input);
  return typeof sent.dienstnummer === "boolean" && row.dienstnummer === sent.dienstnummer;
};
/** The row of a type or template in the answer that belongs to a sent one: by id, else by its label. */
const sentTypeRows = (list: unknown): Record<string, unknown>[] => Array.isArray(list) ? list.map(sentObject) : [];
const sameLabel = (left: unknown, right: unknown) => typeof left === "string" && typeof right === "string" && left.trim() === right.trim();
/**
 * festival-overview v1.1 § 4.7 (K28): every sent row that names im_einsatz_nennen comes back with that
 * value in the stored list. An older service ignores the field: the answer lacks it and the write is
 * reported as not confirmed, never as saved.
 */
const rolesFlagSaved = (listKey: "types" | "templates"): K8ResultCheck => (result, input) => {
  const stored = sentTypeRows(sentObject(result)[listKey]);
  return sentTypeRows(sentObject(input)[listKey]).every((row) => {
    if (typeof row.im_einsatz_nennen !== "boolean") return true;
    const match = stored.find((candidate) => (typeof row.id === "string" ? sameUuid(candidate.id, row.id) : sameLabel(candidate.label, row.label)));
    return match !== undefined && match.im_einsatz_nennen === row.im_einsatz_nennen;
  });
};
const festivalRequestOutput = z.union([
  confirmationPreviewOut,
  z.object({ inhalt: z.boolean(), items: z.array(festivalRequestRow).max(2_000) }).strict(),
  festivalRequestStatusOut,
  z.object({ id: uuid, uebernommen_at: optWhen, advertiser_id: uuid }).strict(),
  z.object({ deleted: z.literal(true), id: uuid }).strict(),
]);

/**
 * The festival's overview (festival-overview v1 § 2.2) as the event-service answers it, never
 * completed or recomputed (§ 8, FO-A10): every field of § 2.2 is required, a figure is a count or
 * null (null stays null, never 0), unvollstaendig and zustaende_bekannt are always there, and the
 * codes of § 2.3 pass as the service sends them (an unknown code or room too). An answer that
 * lacks a field is no state: the tool set answers it as a failed read. Fields outside § 2.2 are
 * left out.
 */
const overviewCount = z.number().int().min(0).nullable();
const overviewDate = date;
const overviewCode = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u);
const overviewIds = z.array(uuid).max(5_000);
const festivalOverviewOutput = z.object({
  event_id: uuid,
  stand: z.string().datetime({ offset: true }),
  fenster_bis: overviewDate,
  unvollstaendig: z.array(z.string().min(1).max(64)).max(10),
  zustaende_bekannt: z.boolean().nullable(),
  kennzahlen: z.object({
    gastvereine: z.object({ eingeladen: overviewCount, zugesagt: overviewCount, abgesagt: overviewCount, antwort_fehlt: overviewCount, mit_problem: overviewCount }).strip().nullable(),
    schichten: z.object({ plaetze_soll: overviewCount, plaetze_bestaetigt: overviewCount, plaetze_offen: overviewCount, eingeladen: overviewCount, angefragt: overviewCount }).strip().nullable(),
    karten: z.object({ bereiche_mit_karte: overviewCount, bereiche_brauchen_karte: overviewCount }).strip().nullable(),
  }).strip(),
  punkte: z.array(z.object({
    regel: overviewCode,
    anzahl: z.number().int().min(0),
    faellig_am: overviewDate.nullable(),
    bezug: z.object({ guest_club_ids: overviewIds.optional(), area_ids: overviewIds.optional(), task_ids: overviewIds.optional() }).strip(),
    raum: overviewCode,
  }).strip()).max(100),
  fristen: z.array(z.object({ art: overviewCode, datum: overviewDate, offen: z.number().int().min(0) }).strip()).max(100),
  anmeldeschluss: overviewDate.nullable(),
  // v1.1 (§ 2.2, § 3): optional, an older service sends none of them (§ 9); never calculated here.
  tag: uuid.nullable().optional(),
  festweit: z.array(overviewCode).max(20).optional(),
  tage: z.array(z.object({ day_event_id: uuid, start_time: z.string().max(64).nullable().optional(), end_time: z.string().max(64).nullable().optional() }).strip()).max(100).optional(),
  schichten_bezug: overviewCode.optional(),
  orte: z.array(z.object({
    area_id: uuid,
    punkte: z.array(overviewCode).max(100),
    schichten: z.object({ soll: overviewCount, bestaetigt: overviewCount, fehlt: overviewCount, eingeladen: overviewCount, angefragt: overviewCount }).strip().nullable(),
    karte: overviewCode.nullable(),
    leitung: z.object({ name: z.string().max(400).nullable(), weitere: z.number().int().min(0) }).strip().nullable(),
  }).strip()).max(2_000).optional(),
}).strip();

/**
 * The contacts in the operation (festival-overview v1.1 § 4.1, § 8) as the event-service answers them,
 * never completed: a number is text or null (null stays null), the codes pass as sent. The answer
 * is read, not stored; a telephone number appears only with the person's release and an own
 * confirmed shift, and only until telefon_bis.
 */
const einsatzKontakteOutput = z.object({
  event_id: uuid,
  stand: z.string().datetime({ offset: true }),
  tag: uuid.nullable(),
  rolle: overviewCode,
  telefon_bis: z.string().datetime({ offset: true }).nullable(),
  unvollstaendig: z.array(z.string().min(1).max(64)).max(10),
  ansprechpartner: z.array(z.object({
    eintrag_id: z.string().min(1).max(64),
    name: z.string().max(400),
    funktionen: z.array(z.string().max(400)).max(20),
    quelle: z.array(overviewCode).max(10).optional(),
    telefon: z.string().max(100).nullable().optional(),
    notfall: z.boolean().optional(),
  }).strip()).max(200),
  meine_schichten: z.array(z.object({
    task_id: uuid,
    area_id: uuid,
    beginn: z.string().max(64).nullable(),
    ende: z.string().max(64).nullable(),
    ansprechpartner: z.string().max(64).nullable(),
    nachfolge: z.object({ beginn: z.string().max(64).nullable().optional(), namen: z.array(z.string().max(200)).max(50), weitere: z.number().int().min(0) }).strip().nullable(),
  }).strip()).max(20),
}).strip();

/** Shared fields of cai.event.41 (festival-overview v1.1 § 2.1, § 4.1): the festival's root and the optional day. */
const overviewEvent = uuid.describe("Kennung der Festwurzel (des Fests, nicht eines Festtags).");
const overviewTag = uuid.optional().describe("Festtag (Kennung des Festtags dieses Fests): nur dieser Tag; ohne Angabe das ganze Fest (festival_overview) bzw. der Tag von heute (einsatz_kontakte).");

/** Image types and size the content-service takes for a guest-feed image (event_feed.py, image_safety.py). */
export const FEED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const FEED_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
/**
 * Title picture and flyer of an event (cai.event.22 asset_upload), as the design studio of the web app takes them:
 * images, a flyer also as PDF. The service would take 200 MB; a picture every visitor loads stays under 10 MB.
 */
export const EVENT_ASSET_TYPES = ["FLYER", "TITLE_PICTURE"] as const;
const EVENT_ASSET_FILE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"] as const;
export type EventAssetFileType = (typeof EVENT_ASSET_FILE_TYPES)[number];
export const EVENT_ASSET_MAX_BYTES = 10 * 1024 * 1024;
const feedPostIn = z.object({
  body: z.string().trim().max(FEED_BODY_MAX).optional(),
  image_file_id: uuid.optional().describe("Nur ein Bild aus dem Gäste-Feed-Upload genau dieses Events, höchstens 60 Minuten vor dem Beitrag hochgeladen; eine andere Datei des Vereins lehnt der Dienst ab."),
  as_club: z.boolean().default(true).describe("Beitrag im Namen des gewählten Vereins (Vereinszeile); der Dienst lässt die Zeile ohne Recht im Verein still weg."),
}).strict().refine((value) => (value.body ?? "") !== "" || value.image_file_id !== undefined, "Text (body) oder Bild (image_file_id) angeben.");
/**
 * The changes of an edit (FeedItemUpdate of the message-service, title and body only): missing =
 * unchanged. The text keeps the 500 characters of a post; an empty title clears it. Visibility,
 * pinning and hiding are not offered: hiding goes over reject, showing again over approve.
 */
export const FEED_TITLE_MAX = 200;
const feedEditIn = z.object({
  title: z.string().trim().max(FEED_TITLE_MAX).optional().describe("Titel des Beitrags; \"\" leert ihn. Die Momente der Eventseite zeigen nur den Text."),
  body: z.string().trim().min(1).max(FEED_BODY_MAX).optional(),
}).strict().refine((value) => value.title !== undefined || value.body !== undefined, "Titel (title) oder Text (body) angeben.");
const feedUrl = z.string().max(8_192).nullable().optional();
const feedItemOut = z.object({
  id: uuid, body: optText(2_000), author_name: optText(400), avatar_url: feedUrl,
  event_id: uuid.nullable().optional(), posted_as_club_id: uuid.nullable().optional(),
  image_url: feedUrl, media_type: optText(20), created_at: z.string().max(64), reaction_count: z.number().int().min(0),
});
const feedPostOut = feedItemOut.extend({ moderation_status: z.string().max(20), awaiting_approval: z.boolean() });
// One report as the planner sees it (guest-feed v2.1 § 1 Nr. 1): no name and no contact of the reporter.
// Unknown values (reason, concerned) are text, never an enum: a new word of the service stays readable.
const feedReportOut = z.object({
  id: uuid, grund: optText(80), begruendung: optText(1_000), betroffen: optText(40), sperrt: z.boolean(), angemeldet: z.boolean(),
  created_at: z.string().max(64), entscheidung: optText(40), entscheidung_begruendung: optText(2_000), entschieden_at: z.string().max(64).nullable().optional(),
});
// Without guest_name: author_name carries the guest's name already; the guest's e-mail never leaves the service.
// The v2 fields (guest-feed v2.1 § 1 Nr. 1) are text as the service words them. An image address only for a
// released row (guest-feed v2.2 § 1 Nr. 1, GF22-A1), never in a write answer; bild_hinweis then says where to look at it.
const feedModerationOut = z.object({
  id: uuid, body: optText(2_000), author_name: optText(400), posted_as_club_id: uuid.nullable().optional(),
  image_url: feedUrl, thumb_url: feedUrl, bild_hinweis: optText(80), media_type: optText(20), moderation_status: z.string().max(20),
  hidden_by_admin: z.boolean(), flagged_for_review: z.boolean(), reported_count: z.number().int().min(0),
  created_at: z.string().max(64), published_at: z.string().max(64).nullable().optional(),
  pruefung: optText(80), vorlage_grund: optText(300), ort_area_id: optText(80), ort_herkunft: optText(80),
  leinwand_wunsch: z.boolean().optional(), leinwand: z.boolean().optional(), personen: optText(80),
  meldung_offen: z.boolean().optional(), vorlaeufig_verborgen: z.boolean().optional(), freigabe_stand: z.string().max(64).nullable().optional(),
  meldungen: z.array(feedReportOut).max(100).optional(),
});
// The answer of a decision over reports (message-service POST /event-feed/reports/{id}/entscheidung).
const feedDecisionOut = z.object({
  report_ids: z.array(uuid).max(100), entscheidung: z.string().max(40),
  meldung_offen: z.boolean(), vorlaeufig_verborgen: z.boolean(), hidden_by_admin: z.boolean(),
});
// An edited post: moderation_status is read after the write; null when that read failed.
const feedEditOut = z.object({
  id: uuid, title: optText(FEED_TITLE_MAX), body: optText(2_000), moderation_status: z.string().max(20).nullable(),
  hidden_by_admin: z.boolean(), flagged_for_review: z.boolean(), updated_at: z.string().max(64).nullable(),
}).strip();
const feedOutput = z.union([confirmationPreviewOut, z.array(feedItemOut).max(100), feedPostOut, z.array(feedModerationOut).max(200), feedModerationOut, feedEditOut, feedDecisionOut]);
// festival-announcement v1.1 § 2.1.1, § 2.4.1: the read count as a number only, never names or person ids.
const annWhen = z.string().max(64).nullable();
const annVersand = z.enum(["angenommen", "ausstehend", "fehlgeschlagen", "keine_empfangenden"]);
const announceSent = z.object({ id: uuid, adressiert: z.number().int().min(0), versand: annVersand, gesendet_at: annWhen, gelesen: z.number().int().min(0) }).strip();
const announceRow = z.object({
  id: uuid, text: z.string().max(400), ziel: z.enum(["im_dienst", "alle", "bereiche"]), area_ids: z.array(uuid).max(50),
  adressiert: z.number().int().min(0), gelesen: z.number().int().min(0), versand: annVersand, gesendet_at: annWhen,
}).strip();
const announceMine = z.object({ id: uuid, event_id: uuid, text: z.string().max(400), gesendet_at: annWhen, gelesen_at: annWhen }).strip();
const announceOutput = z.union([confirmationPreviewOut, announceSent, z.array(announceRow).max(200), z.array(announceMine).max(200)]);
// festival-announcement v1.1 § 6.7: the view per role as the service shapes it; never the reporting person.
const supplyStand = z.enum(["angenommen", "ausstehend", "keine_empfangenden", "fehlgeschlagen"]);
export const supplyView = z.object({
  id: uuid, status: z.enum(["offen", "uebernommen", "gebracht"]), version: z.number().int().min(0),
  artikel_name: z.string().max(200), menge: z.number().int().min(1).max(99), einheit: z.string().max(20), dringlichkeit: z.enum(["bald", "fehlt_jetzt"]),
  offen_seit: annWhen, gebracht_at: annWhen, area_id: uuid, bereich: z.string().max(200).nullable(), hinweis: z.string().max(200).nullable(),
  uebernommen_vorname: z.string().max(100).nullable().optional(), uebernommen_at: annWhen.optional(), ist_meine_uebernahme: z.boolean().optional(),
  eskaliert_at: annWhen.optional(),
  versand: z.union([supplyStand, z.object({ art: z.enum(["meldung", "offen", "unterwegs"]), stand: supplyStand, uebergeben: z.number().int().min(0).nullable().optional() }).strip()]).nullable().optional(),
}).strip();
const supplyReported = z.object({ id: uuid, status: z.literal("offen"), versand: supplyStand, artikel_name: z.string().max(200) }).strip();
const supplyOutput = z.union([supplyReported, supplyView, z.array(supplyView).max(500)]);
// The emergency brake of a festival (guest-feed v2.1 § 2): the value, with the festival's id for a festival day.
const livePauseOut = z.union([confirmationPreviewOut, z.object({ event_id: uuid, pausiert: z.boolean(), fest_id: uuid.optional() }).strict()]);
/**
 * The merge of the day areas (festival-areas v1 § 7.4). The answers carry ids, codes and counts; the
 * connector shapes them (area-merge.ts): a word outside the code form is "unbekannt", maps of the service
 * (services, balance, the set fields of a row, the extras of a block) are lists of pairs, service names
 * without their technical suffix. Never an open output.
 */
const mergeCode = z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/u);
const mergeHash = z.string().regex(/^[0-9a-f]{64}$/u);
const mergeWhen = z.string().max(64).nullable();
const mergePair = z.object({ feld: mergeCode, wert: z.string().max(500) }).strict();
const mergeCount = z.number().int().min(0);
const mergeService = z.object({ name: mergeCode, status: mergeCode, plan_hash: mergeHash.nullable(), gruende: z.array(z.object({ reason: mergeCode, anzahl: mergeCount }).strict()).max(200) }).strict();
const mergeSummary = z.object({
  freigebbar: z.boolean().nullable(),
  paare: z.array(z.object({ art: mergeCode, anzahl: mergeCount }).strict()).max(50),
  hochstufungen: mergeCount,
  sperren: z.array(z.object({ reason: mergeCode, anzahl: mergeCount }).strict()).max(200),
  zeilen: z.array(z.object({ table: mergeCode, action: mergeCode, anzahl: mergeCount }).strict()).max(500),
  dienste: z.array(z.object({ name: mergeCode, status: mergeCode }).strict()).max(50),
}).strict();
const mergeStatusOut = z.object({
  festival_id: uuid, areas_merged_at: mergeWhen, wird_umgestellt: z.boolean(),
  laeufe: z.array(z.object({ merge_run_id: uuid, status: mergeCode, plan_hash: mergeHash.nullable(), created_at: mergeWhen, gesperrt: mergeCount }).strict()).max(100),
}).strict();
const mergeReportOut = z.object({
  merge_run_id: uuid,
  status: mergeCode,
  plan_hash: mergeHash.nullable(),
  freigebbar: z.boolean().optional(),
  wiederholt: z.boolean().optional(),
  areas_merged_at: mergeWhen.optional(),
  festival_id: uuid.nullable(),
  days: z.array(uuid).max(100),
  pairs: z.array(z.object({ from_area_id: uuid, to_area_id: uuid, day_event_id: uuid, kind: mergeCode }).strict()).max(5_000),
  promoted: z.array(z.object({ area_id: uuid, day_event_ids: z.array(uuid).max(100) }).strict()).max(1_000),
  blocked: z.array(z.object({ reason: mergeCode, angaben: z.array(mergePair).max(50) }).strict()).max(5_000),
  rows: z.array(z.object({
    table: mergeCode, row_id: z.string().max(80).nullable(), action: mergeCode, reason: mergeCode.nullable(),
    from_area_id: uuid.nullable(), to_area_id: uuid.nullable(), day_event_id: uuid.nullable(), set: z.array(mergePair).max(50),
  }).strict()).max(50_000),
  matrix: z.array(z.object({ area_id: uuid, day_event_id: uuid, is_active: z.boolean(), public_text: z.string().max(20_000).nullable() }).strict()).max(20_000),
  slots: z.array(z.object({ scaffold_id: uuid, slot: z.string().max(200), area_id: z.string().max(80) }).strict()).max(5_000),
  services: z.array(mergeService).max(50),
  balance: z.array(z.object({ table: mergeCode, action: mergeCode, anzahl: mergeCount }).strict()).max(500),
  rights_equal: z.boolean().nullable(),
  gastausgabe_bereiche: z.array(z.string().max(200)).max(5_000),
  zusammenfassung: mergeSummary,
}).strict();
const mergeRollbackOut = z.object({
  merge_run_id: uuid, status: mergeCode, wiederholt: z.boolean(),
  event_service: z.array(z.object({ ergebnis: mergeCode, anzahl: mergeCount }).strict()).max(20),
  abweichend: z.array(z.object({ table: mergeCode, row_id: z.string().max(80), result: mergeCode }).strict()).max(50_000),
  services: z.array(z.object({ name: mergeCode, status: mergeCode }).strict()).max(50),
}).strict();
const mergeCompareOut = z.object({
  merge_run_id: uuid, status: mergeCode, equal: z.boolean().nullable(), rights_equal: z.boolean().nullable(), guest_equal: z.boolean().nullable(),
  guest_abweichend: z.array(z.string().max(200)).max(5_000),
  services: z.array(z.object({ name: mergeCode, equal: z.boolean().nullable(), rights_equal: z.boolean().nullable(), status: mergeCode.nullable() }).strict()).max(50),
  rows: z.array(z.object({
    table: mergeCode, row_id: z.string().max(80), field: mergeCode, expected: z.string().max(500).nullable(), current: z.string().max(500).nullable(), equal: z.boolean(),
  }).strict()).max(50_000),
}).strict();
const areaMergeOutput = z.union([confirmationPreviewOut, mergeStatusOut, mergeReportOut, mergeRollbackOut, mergeCompareOut]);
/** "<day area id>:<festival day id>" → "festbereich_gewinnt" (F2: the festival area wins, Tom per case). */
const mergeDecisions = z.record(
  z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu),
  z.literal("festbereich_gewinnt"),
).refine((value) => Object.keys(value).length <= 500, "Höchstens 500 Entscheidungen.");
/**
 * The report of the deletion dry run (event-loeschen v1 § 2.1, stage 1): ids, codes, counts and hashes as the
 * event-service sent them (event-delete.ts keeps only these fields), with the connector's German summary built
 * from them. The stage-1 extras (stufe; geprueft and hinweis per service; teilwert, markiert and codes per
 * kind) are optional, later stages may leave them out. Never an open output; person ids never pass (EL-A11).
 */
const deleteCode = z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/u);
const deleteCount = z.number().int().min(0);
const deleteContract = z.string().regex(/^[a-z0-9-]{1,60}\/[0-9]{1,4}$/u);
const deleteKind = z.object({
  art: deleteCode, loeschen: deleteCount, nur_verbergen: deleteCount, bleibt: deleteCount, sperrt: deleteCount, schon_geloescht: deleteCount,
  teilwert: deleteCount.optional(), markiert: deleteCount.optional(), codes: z.array(deleteCode).max(100).optional(),
}).strict();
const deleteService = z.object({
  service: deleteCode, vertrag: deleteContract.nullable(), plan_hash: mergeHash.nullable(),
  geprueft: z.boolean().optional(), hinweis: z.string().max(200).nullable().optional(),
  arten: z.array(deleteKind).max(200),
}).strict();
// § 3.6: null, or the first reason the target is in operation: the day (null for shifts), the reason word
// (zeitfenster, tag_ohne_zeit, schichten, schichten_unbekannt), the end of the window or the number of shifts.
const deleteInOperation = z.object({
  event_id: uuid.nullable(), grund: deleteCode, bis: z.string().max(64).optional(), anzahl: deleteCount.optional(),
}).strict().nullable();
const deleteReport = z.object({
  vertrag: deleteContract,
  stufe: z.number().int().min(1).max(9).optional(),
  deletion_run_id: uuid,
  art: z.enum(["festtag", "event"]),
  event_id: uuid,
  event_ids: z.array(uuid).min(1).max(101),
  plan_hash: mergeHash,
  gueltig_bis: z.string().max(64),
  bestaetigungen_noetig: z.array(deleteCode).max(20),
  gesperrt: z.array(z.object({ service: deleteCode, code: deleteCode, anzahl: deleteCount }).strict()).max(500),
  dienste: z.array(deleteService).max(50),
  personen_betroffen: z.object({ eingeteilte: deleteCount, eingeladene: deleteCount }).strict(),
  im_betrieb: deleteInOperation,
  benachrichtigung_vorgabe: z.boolean(),
  recht_wurzel_noetig: z.boolean(),
}).strict();
const eventDeleteOutput = z.object({ bericht: deleteReport, zusammenfassung: z.string().max(10_000) }).strict();

// The site plan as a picture (plan-picture.ts): the hide settings are those of the export in the web app.
const planPictureParts = {
  hide_zone_ids: z.array(uuid).max(500).default([]).describe("Bereiche des Plans, die im Bild fehlen sollen."),
  hide_marker_ids: z.array(uuid).max(500).default([]).describe("Marker, die im Bild fehlen sollen."),
  hide_tables: z.boolean().default(false).describe("Die Tische weglassen."),
};
const planPictureFormat = z.enum(["png", "pdf", "both"]).default("png");
const planAerialImage = z.boolean().default(false).describe("true lädt das Luftbild von Esri als Hintergrund: Esri erfährt dabei die IP-Adresse dieses Rechners und den Kartenausschnitt. Ohne Angabe bleibt der Hintergrund leer.");
const planPictureHead = { id: uuid, name: z.string().nullable(), crs_mode: z.enum(["geo", "image"]) };
const planFrame = z.object({ crs: z.enum(["geo", "image"]), min_x: z.number(), min_y: z.number(), max_x: z.number(), max_y: z.number() }).strict();
const planPagePath = z.string().regex(/^\/club\/[^/?#]+\/event\/[^/?#]+\/gelaendeplan\/export\?/u);
const planLabelsOut = z.array(z.object({ text: z.string(), kind: z.enum(["zone", "marker"]), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict());
const planExportOut = z.object({
  event_id: uuid, format: z.enum(["png", "pdf", "both"]), aerial_image: z.boolean(),
  head: z.object({ event_title: z.string().nullable(), club: z.object({ name: z.string().nullable(), logo_url: z.string().nullable() }).strict() }).strict(),
  plans: z.array(z.object({ ...planPictureHead, frame: planFrame.nullable(), page_path: planPagePath }).strict()),
  // Plans without a picture: guests cannot open them, or the call had its number of plans already.
  skipped: z.array(z.object({ id: uuid, name: z.string().nullable(), cause: z.enum(["not_public", "over_limit"]) }).strict()),
}).strict();
const planIllustrateOut = z.object({
  event_id: uuid,
  plan: z.object({ ...planPictureHead, real_width_m: z.number().nullable(), real_height_m: z.number().nullable() }).strict(),
  zones: z.array(z.object({ id: uuid, name: z.string().nullable(), shape_type: z.enum(["polygon", "polyline"]), length_m: z.number().nullable(), width_m: z.number().nullable() }).strict()),
  markers: z.array(z.object({ id: uuid, label: z.string().nullable(), marker_type: z.string().nullable() }).strict()),
  table_count: z.number().int().nonnegative(),
  frame: planFrame,
  labels: planLabelsOut, prompt: z.string(), page_path: planPagePath, aerial_image: z.boolean(),
  next_step: z.object({
    action_id: z.literal("cai.plan.13.compose"),
    input: z.object({ event_id: uuid, plan_id: uuid, hide_zone_ids: z.array(uuid).optional(), hide_marker_ids: z.array(uuid).optional(), hide_tables: z.literal(true).optional() }).strict(),
  }).strict(),
  notice: z.string(),
}).strict();
const planComposeOut = z.object({
  event_id: uuid, plan: z.object(planPictureHead).strict(), labels: planLabelsOut, draw_lines: z.boolean(), format: z.enum(["png", "pdf", "both"]),
}).strict();

export const K8_ACTION_SCHEMAS: Readonly<Record<K8ActionId, K8ActionSchemaContract>> = Object.freeze({
  "cai.event.01.list": contract(plain({ range: localRange, view: z.string().max(80).optional(), complexity: z.enum(["simple", "multi_day"]).optional(), limit: z.number().int().min(1).max(200).default(50), cursor: z.string().max(500).optional() })),
  "cai.event.02.show": contract(plain({ event_id: uuid })),
  "cai.event.03.create": contract(plain({ event: eventCreate })),
  "cai.event.04.update": contract(plain({ event_id: uuid, changes: eventChanges })),
  "cai.event.05.publish": contract(confirmable({ event_id: uuid, make_public: z.boolean().default(false) })),
  "cai.event.06.delete": contract(confirmable({ event_id: uuid })),
  "cai.event.07.template_list_create_clone_instantiate": contract(union([
    branch("list", {}), branch("create", { template: eventCreate }), branch("clone", { event_id: uuid, title: shortText.optional() }),
    branch("instantiate", { template_id: uuid, instance: z.object({ start_time: dateTime, end_time: dateTime, title: shortText.optional(), description: text.nullable().optional(), location: z.string().max(1_000).nullable().optional(), visibility_scope: eventFields.visibility_scope.optional(), department_id: uuid.optional(), event_type: eventFields.event_type.optional(), status: eventFields.status, organizer_type: eventFields.organizer_type.optional(), organizer_member_id: uuid.nullable().optional(), external_name: z.string().max(300).nullable().optional(), copy_tags: z.boolean().default(true), copy_areas: z.boolean().default(true), copy_resources: z.boolean().default(true), copy_tasks: z.boolean().default(true), copy_task_assignments: z.boolean().default(false) }).strict() }),
  ])),
  "cai.event.08.series_list_show_create_materialize_promote_recurring_promote_yearly_n": contract(union([
    branch("list", {}), branch("show", { series_id: uuid }), branch("create", { series: seriesData }), branch("update", { series_id: uuid, changes: seriesChanges }),
    branch("delete", { series_id: uuid }, true), branch("materialize", { series_id: uuid, range: localRange }, true), branch("materialize_next", { series_id: uuid, start_time: dateTime }, true),
    branch("promote_recurring", { event_id: uuid, recurrence: z.object({ rrule: z.string().min(3).max(2_000), timezone: timezone.default("Europe/Berlin") }).strict() }, true),
    branch("promote_yearly", { event_id: uuid, recurrence: z.object({ timezone: timezone.default("Europe/Berlin"), years_ahead: z.number().int().min(1).max(20).default(5) }).strict() }, true),
    // b69dd094: attach an existing event to an existing yearly series; idempotent in the event-service.
    branch("assign_series", { event_id: uuid, series_id: uuid }, true),
  ])),
  "cai.event.09.area_list_add_show_update_delete_bulk_copy": contract(union([
    branch("list", { event_id: uuid }), branch("add", { event_id: uuid, area: areaCreate }), branch("show", { area_id: uuid }), branch("update", { area_id: uuid, changes: areaChanges }), branch("delete", { area_id: uuid }, true),
    branch("bulk", { event_id: uuid, areas: z.array(areaCreate).min(1).max(200) }, true), // area-color-palette v1 § 5: the service copies the named areas (source_area_ids, all of one
    // event and never the default area); the copy chooses no colour.
    branch("copy", {
      source_area_ids: z.array(uuid).min(1).max(100).describe("Die zu kopierenden Bereiche, alle aus demselben Event; die Standardfläche nicht."),
      target_event_ids: z.array(uuid).min(1).max(100).describe("Festtage derselben Festfamilie, in die kopiert wird."),
    }, true),
    branch("hours_show", { area_id: uuid }), branch("hours_set", { area_id: uuid, hours: z.array(areaHoursWindow).max(AREA_HOURS_MAX) }),
    // festival-areas v1 § 2.3, § 2.4, § 8: the day rows of an area of a merged festival and the windows of one day.
    // All fields are sent: public_text null = the area's text, version null = a day without row (the stand read by days_show).
    branch("days_show", { area_id: uuid }),
    branch("day_set", {
      area_id: uuid, day_event_id: uuid, is_active: z.boolean(),
      public_text: z.string().max(20_000).nullable().describe("Öffentlicher Text dieses Tags; null = der Text des Bereichs."),
      version: dayVersion,
    }),
    branch("hours_day_set", { area_id: uuid, day_event_id: uuid, windows: z.array(areaHoursWindow).max(AREA_HOURS_MAX), version: dayVersion }),
  ]), output, { day_set: daySaved, hours_day_set: dayHoursSaved }),
  "cai.event.10.assignment_list_add_remove_clear": contract(union([branch("list", { area_id: uuid }), branch("add", { area_id: uuid, event_id: uuid, member_id: uuid, day_event_id: teamDay }), branch("remove", { area_id: uuid, member_id: uuid, day_event_id: uuid.optional().describe("Nur an diesem Festtag entfernen.") }, true),
    // festival-areas v1 § 3.6: at an area of a merged festival "remove all" names a day or says alle_tage explicitly.
    branch("clear", { area_id: uuid, day_event_id: uuid.optional().describe("Nur die Einteilung dieses Festtags entfernen."), alle_tage: z.literal(true).optional().describe("Ausdrücklich alle Tage (bei einem Bereich eines zusammengeführten Fests nötig, wenn kein Festtag genannt ist).") }, true).refine((value) => value.day_event_id === undefined || value.alle_tage === undefined, "Entweder day_event_id oder alle_tage angeben, nicht beides.")])),
  "cai.event.11.lead_list_add_update_delete": contract(union([branch("list", { area_id: uuid }), branch("add", { area_id: uuid, lead: leadData }), branch("update", { lead_id: uuid, changes: leadChanges }), branch("delete", { lead_id: uuid }, true)])),
  "cai.event.12.area_note_list_add_update_delete": contract(union([branch("list", { area_id: uuid, limit: z.number().int().min(1).max(200).default(50), offset: z.number().int().min(0).default(0) }), branch("add", { area_id: uuid, note: noteData }), branch("update", { note_id: uuid, changes: noteData }), branch("delete", { note_id: uuid }, true)])),
  "cai.event.13.program_list_add_update_delete_reorder": contract(union([branch("list", { event_id: uuid }), branch("add", { event_id: uuid, item: programData.extend({ area_id: uuid }).strict() }), branch("update", { item_id: uuid, changes: programData.extend({ area_id: uuid }).partial().strict() }), branch("delete", { item_id: uuid }, true), branch("reorder", { event_id: uuid, item_ids: z.array(uuid).min(1).max(1_000) }, true)])),
  "cai.event.14.contact_list_add_update_delete": contract(union([branch("list", { event_id: uuid }), branch("add", { event_id: uuid, contact: contactData.extend({ area_id: uuid }).strict() }), branch("update", { contact_id: uuid, changes: contactData.extend({ area_id: uuid }).partial().strict() }), branch("delete", { contact_id: uuid }, true), branch("dienstnummer", { contact_id: uuid, dienstnummer: z.boolean().describe("true: die Nummer des Kontakts ist eine Dienst- oder Organisationsnummer (etwa die Leitstelle eines Sanitätsdienstes), keine Privatnummer; false setzt das Kennzeichen zurück."), dienstnummer_bestaetigt: z.boolean().optional().describe("Pflicht bei dienstnummer: true, nur nach ausdrücklicher Bestätigung der Person: „Das ist eine Dienst- oder Organisationsnummer, keine private Nummer“. Nur an einem Kontakt ohne Mitglied.") }, true).superRefine((value, ctx) => {
    if (value.dienstnummer === true && value.dienstnummer_bestaetigt !== true) {
      ctx.addIssue({ code: "custom", message: "dienstnummer_bestaetigt: true angeben: ohne ausdrückliche Bestätigung, dass es eine Dienst- oder Organisationsnummer ist, wird das Kennzeichen nicht gesetzt.", path: ["dienstnummer_bestaetigt"] });
    }
  })]), output, { dienstnummer: dienstnummerSaved }),
  "cai.event.15.resource_list_add_set_remove_link_show_link_update_link_delete_usage_u": contract(union([
    branch("list", { event_id: uuid }), branch("add", { event_id: uuid, resource: resourceTarget }), branch("set", { event_id: uuid, resources: z.array(resourceTarget).max(500) }, true), branch("remove", { event_id: uuid, target_type: placeKind, target_id: uuid }, true),
    branch("link_show", { link_id: uuid }), branch("link_update", { link_id: uuid, changes: resourceTarget.omit({ event_area_id: true }).partial().strict().refine((value) => Object.keys(value).length > 0, "Mindestens eine Änderung angeben.") }), branch("link_delete", { link_id: uuid }, true),
    branch("usage", { target_type: placeKind, target_id: uuid, range: localRange, status: z.string().max(80).optional() }), branch("usage_batch", { targets: z.array(resourceTarget.pick({ target_type: true, target_id: true })).min(1).max(200), range: localRange }),
  ])),
  "cai.event.16.attachment_list_show_add_update_delete": contract(union([branch("list", { event_id: uuid, attachment_type: z.string().max(80).optional() }), branch("show", { attachment_id: uuid }), branch("add", { event_id: uuid, attachment: attachmentData }), branch("update", { attachment_id: uuid, changes: changesOf(attachmentText) }), branch("delete", { attachment_id: uuid }, true)])),
  "cai.event.17.tag_category_and_assignment_workflows": contract(union([
    branch("category_list", {}), branch("category_show", { category_id: uuid }), branch("category_add", { category: tagData.omit({ category_id: true }) }), branch("category_update", { category_id: uuid, changes: tagData.omit({ category_id: true }).partial().strict() }), branch("category_delete", { category_id: uuid }, true),
    branch("tag_list", { category_id: uuid.optional() }), branch("tag_show", { tag_id: uuid }), branch("tag_add", { tag: tagData }), branch("tag_update", { tag_id: uuid, changes: tagData.partial().strict() }), branch("tag_delete", { tag_id: uuid }, true),
    branch("assigned", { event_id: uuid }), branch("assignment_list", { event_id: uuid }), branch("assign", { event_id: uuid, tag_id: uuid }), branch("unassign", { assignment_id: uuid }, true), branch("clear", { event_id: uuid }, true),
  ])),
  "cai.event.18.sponsor_and_sponsor_program_workflows": contract(union([
    branch("link_list", { event_id: uuid }), branch("link_add", { event_id: uuid, link: sponsorLinkData }), branch("link_delete", { link_id: uuid }, true), branch("link_update", { event_id: uuid, link_id: uuid, changes: sponsorLinkChanges }), branch("tier_list", { event_id: uuid }), branch("tier_add", { event_id: uuid, mapping: z.object({ sponsor_tier_id: uuid, event_tier: z.string().max(160) }).strict() }), branch("tier_update", { mapping_id: uuid, changes: z.object({ event_tier: z.string().max(160).optional(), sponsor_tier_id: uuid.optional() }).strict() }), branch("tier_delete", { mapping_id: uuid }, true), branch("tier_sync", { event_id: uuid }, true),
    branch("program_by_sponsor", { link_id: uuid }), branch("program_by_item", { item_id: uuid }), branch("program_add", { link_id: uuid, item_id: uuid }), branch("program_delete", { link_id: uuid, item_id: uuid }, true),
  ])),
  "cai.event.19.invitation_and_club_invitation_workflows": contract(union([
    branch("member_mine", {}), branch("member_list", { event_id: uuid }), branch("member_show", { invitation_id: uuid }), branch("member_add", { invitation: invitationData }), branch("member_add_groups", { event_id: uuid, group_ids: selectorIds }), branch("member_add_departments", { event_id: uuid, department_ids: selectorIds }), branch("member_add_org_groups", { event_id: uuid, organization_group_ids: selectorIds }), branch("member_update", { invitation_id: uuid, changes: invitationData.omit({ event_id: true, member_id: true }).partial().strict() }), branch("member_status", { invitation_id: uuid, status: z.string().min(1).max(80) }), branch("member_delete", { invitation_id: uuid }, true), branch("member_notified", { event_id: uuid }),
    branch("club_list", { event_id: uuid }), branch("club_attending", { event_id: uuid }), branch("club_incoming", {}), branch("club_accepted", { range: localRange.optional() }), branch("club_show", { invitation_id: uuid }), branch("club_add", { event_id: uuid, invited_club_id: uuid, invitation_type: z.enum(["public", "private"]), message: text.nullable().optional() }), branch("club_external", { event_id: uuid, external_email: email, external_club_name: shortText, external_contact_name: z.string().max(300).nullable().optional(), message: text.nullable().optional() }, true), branch("club_self_join", { event_id: uuid }, true), branch("club_update", { invitation_id: uuid, invitation_type: z.enum(["public", "private"]).optional(), message: text.nullable().optional() }), branch("club_respond", { invitation_id: uuid, status: z.enum(["accepted", "declined"]), message: text.nullable().optional() }, true), branch("club_delete", { invitation_id: uuid }, true),
  ])),
  "cai.event.20.registration_list_add_stats_show_update_adjust_delete_aggregate": contract(union([branch("list", { event_id: uuid }), branch("add", { event_id: uuid, registration: registrationData }), branch("stats", { event_id: uuid }), branch("show", { registration_id: uuid }), branch("update", { registration_id: uuid, changes: registrationChanges }), branch("adjust", { registration_id: uuid, participant_count: z.number().int().min(0).max(10_000), reason: text }, true), branch("delete", { registration_id: uuid }, true), branch("aggregate", { invitation_id: uuid })])),
  "cai.event.22.design_theme_and_asset_workflows": contract(union([branch("theme_show", { event_id: uuid }), branch("theme_set", { event_id: uuid, theme: themeData }), branch("theme_delete", { event_id: uuid }, true), branch("asset_list", { event_id: uuid }), branch("asset_upload", {
    event_id: uuid, asset_type: z.enum(EVENT_ASSET_TYPES).describe("TITLE_PICTURE: das Titelbild der Eventseite; FLYER: der Flyer. Die neue Datei ersetzt die bisherige dieser Art."),
    // The CLI fills these four from --file.
    source_file_id: uuid, filename: z.string().trim().min(1).max(255), content_type: z.enum(EVENT_ASSET_FILE_TYPES), expected_size: z.number().int().min(1).max(EVENT_ASSET_MAX_BYTES),
  }).refine((value) => value.content_type !== "application/pdf" || value.asset_type === "FLYER", { message: "Ein PDF geht nur als FLYER; das Titelbild ist ein Bild (JPEG, PNG, WebP oder GIF).", path: ["content_type"] }), branch("asset_delete", { event_id: uuid, asset_id: uuid }, true)])),
  // event-copy v1 § 5: keys (the directory, filters ort and herkunft), list (the stored values), set
  // (values: strings, 1-100 keys; checked against the copy before sending), reset (keys: 1-100 names of
  // up to 10 000 characters, also empty or with "/", or key as before; exactly one of both).
  "cai.event.23.copy_set_reset": contract(union([
    branch("keys", {
      ort: z.string().trim().min(1).max(80).optional().describe("Nur Einträge, deren Standard-Ort so beginnt, z. B. \"standardseite\" oder \"abschnitt.anmeldung\"."),
      herkunft: z.enum(EVENT_COPY_ORIGINS).optional().describe("Nur Einträge dieser Herkunft: standard, unerreichbar, systemvorgabe oder planer."),
    }),
    branch("list", { event_id: uuid }),
    branch("set", { event_id: uuid, values: copyValues }),
    branch("reset", { event_id: uuid, ...copyResetNames }, true).superRefine(exactlyOneResetName),
  ])),
  // event-copy v1 § 3, § 5.4: the club stage; same check before sending as cai.event.23 set.
  "cai.club.41.event_copy_defaults": contract(union([
    branch("list", {}),
    branch("set", { values: copyValues }),
    branch("reset", copyResetNames, true).superRefine(exactlyOneResetName),
  ]), copyDefaultsOut()),
  "cai.event.24.dj_settings_and_request_workflows": contract(union([branch("settings", { event_id: uuid }), branch("requests", { event_id: uuid }), branch("settings_set", { event_id: uuid, enabled: z.boolean().optional(), requests_open: z.boolean().optional(), max_requests_per_user: z.number().int().min(0).max(100).optional() }), branch("request_status", { request_id: uuid, status: z.enum(["played", "rejected", "pending"]) }), branch("reset", { event_id: uuid }, true)])),
  "cai.event.25.external_sync_workflows": contract(union([branch("list", {}), branch("add", { sync: syncData }), branch("show", { sync_id: uuid }), branch("update", { sync_id: uuid, changes: changesOf(syncData) }), branch("delete", { sync_id: uuid }, true), branch("matches", { sync_id: uuid }), branch("run", {}, true), branch("stats", {}), branch("provider_run", { provider_id: z.string().min(1).max(160) }, true)])),
  "cai.event.26.instance_previous_next_compare_clone_next": contract(union([branch("previous", { event_id: uuid }), branch("next", { event_id: uuid }), branch("compare", { event_id: uuid }), branch("clone_next", { event_id: uuid, start_time: dateTime.optional() })])),
  "cai.event.27.child_list_create_invitation_summary": contract(union([branch("list", { event_id: uuid }), branch("create", { event_id: uuid, child: childEventCreate }), branch("invitation_summary", { event_id: uuid })])),
  "cai.event.29.guest_club_list_invite_resend_update_cancel_respond": contract(union([branch("list", { event_id: uuid }), branch("invite", { event_id: uuid, guest_club: guestClubInvite }, true), branch("enter", { event_id: uuid, guest_club: guestClubEnter }, true), branch("resend", { event_id: uuid, guest_club_id: uuid }, true), branch("update", { event_id: uuid, guest_club_id: uuid, version: rowVersion.optional(), changes: guestClubChanges }, true), branch("cancel", { event_id: uuid, guest_club_id: uuid }, true), branch("respond", { event_id: uuid, guest_club_id: uuid, version: rowVersion.optional(), privacy_notice_version: rowVersion.optional(), consent_text_version: rowVersion.optional(), response: guestClubResponse }), branch("mine", { event_id: uuid }), branch("withdraw", { event_id: uuid, guest_club_id: uuid, public_consent: z.literal(false).optional(), table_public: z.literal(false).optional() }),
    // guest-clubs v6 § 11: planner operations without any code (GQ-A4).
    branch("capabilities", { event_id: uuid }),
    branch("lock_code", { event_id: uuid, guest_club_id: uuid, version: rowVersion.optional(), include_view_codes: z.boolean().default(true).describe("Auch alle Ansehen-Codes sperren (Vorgabe).") }, true),
    branch("view_codes_summary", { event_id: uuid, guest_club_id: uuid }),
    branch("revoke_view_codes", { event_id: uuid, guest_club_id: uuid, version: rowVersion.optional() }, true),
    branch("link_requests", { event_id: uuid }),
    branch("link_request_decide", { event_id: uuid, guest_club_id: uuid, request_id: uuid, decision: z.enum(["approve", "reject"]), version: rowVersion.optional() }, true),
    branch("guest_settings_get", { event_id: uuid }),
    branch("guest_settings_set", { event_id: uuid, version: rowVersion, settings: guestSettingsIn }),
    branch("guest_program_get", { event_id: uuid }),
    branch("guest_program_set", { event_id: uuid, version: rowVersion, notes: z.array(guestProgramNoteIn).max(200), items: z.array(guestProgramItemIn).max(100) }, true),
    branch("guest_surroundings_get", { event_id: uuid, plan_id: uuid }),
    branch("guest_surroundings_set", { event_id: uuid, plan_id: uuid, version: rowVersion.optional().describe("Fassung aus guest_surroundings_get; ohne Fassung wird erstmals angelegt."), ...guestSurroundingsIn }, true),
    branch("guest_surroundings_delete", { event_id: uuid, plan_id: uuid, version: rowVersion }, true),
  ]).superRefine((value, ctx) => {
    // Withdrawal only switches off (catering v1 § 12.1, guest-clubs v3 § 1); at least one switch.
    if (value.operation === "withdraw" && value.public_consent === undefined && value.table_public === undefined) {
      ctx.addIssue({ code: "custom", message: "public_consent: false oder table_public: false angeben.", path: ["public_consent"] });
    }
  }), guestClubOutput),
  "cai.event.40.festival_roles": contract(union([
    branch("get", { event_id: uuid }),
    // Replaces the whole list: roles left out are removed, member_id comes from get.
    branch("set", { event_id: uuid, version: rowVersion, roles: z.array(festivalRoleIn).max(100) }, true),
  ]), festivalRolesOutput),
  // festival-roles v1 § 10.2: version is the ETag of get, shared by types and roles (§ 3.0). No
  // confirm_consent_scope: renaming a type with consented persons takes effect at once (question 2).
  "cai.event.42.festival_role_types": contract(union([
    branch("get", { event_id: uuid, durchsicht: z.boolean().optional().describe("Zusätzlich Bezeichnungen, Mehrzahlen, Kopfzeilen und Kurzzeichen der Arten mit eingewilligten Personen zur Durchsicht auflisten (keine Namen in Bezeichnungen).") }),
    branch("set", { event_id: uuid, version: rowVersion, types: z.array(roleTypeIn).max(40) }, true),
    branch("suggestions", { event_id: uuid }),
    branch("templates_get", {}),
    branch("templates_set", { version: rowVersion, templates: z.array(roleTemplateIn).max(40) }, true),
  ]), festivalRoleTypesOutput, { set: rolesFlagSaved("types"), templates_set: rolesFlagSaved("templates") }),
  "cai.event.30.parade_get_set_export": contract(union([branch("get", { event_id: uuid }), branch("set", { event_id: uuid, version: rowVersion, groups: z.array(paradeGroup).max(300), confirm_drop_assembly_group_ids: z.array(uuid).max(300).optional().describe("Gruppen mit Treffzeit oder Aufstellort, die wegfallen dürfen (public-sections v4 § 1.3).") }, true), branch("export", { event_id: uuid })]), paradeOutput),
  "cai.event.31.festival_kinds_profile_template_apply": contract(union([branch("kinds", {}), branch("profile", { event_id: uuid, durchsicht: z.boolean().optional().describe("Zusätzlich alle öffentlichen Freitexte von Profil und Aufstellung zur Durchsicht auflisten (Namen und Privatadressen prüfen).") }), branch("profile_set", { event_id: uuid, version: rowVersion.optional(), profile: festivalProfileIn }, true), branch("template_apply", { event_id: uuid, kind: festivalKind, create_days: z.boolean().default(true), create_areas: z.boolean().default(true), create_program: z.boolean().default(true), create_checklist: z.boolean().default(true) }, true)]), festivalOutput),
  "cai.event.32.meal_get_set_orders_summary_export_order": contract(union([
    branch("get", { event_id: uuid }),
    // catering v4.2 § 2.2: stored meals with service fields that may go.
    branch("set", { event_id: uuid, version: rowVersion, meals: z.array(mealIn).max(20), confirm_drop_meal_ids: z.array(uuid).max(50).optional().describe("Mahlzeiten mit Ausgabe oder Hinweis, die entfallen dürfen (sonst lehnt der Dienst ab).") }, true),
    branch("orders", { event_id: uuid }),
    branch("summary", { event_id: uuid }),
    // allergens: the allergen card for the serving point (stage B § 12.7), CSV like the others.
    branch("export", { event_id: uuid, meal_id: uuid, audience: z.enum(["kitchen", "serving", "allergens"]).default("kitchen"), format: z.enum(["csv", "html"]).default("csv") }),
    // The row version as read (mine or meals orders) is mandatory (codex CLI catering, finding 1).
    branch("order", { event_id: uuid, guest_club_id: uuid, version: rowVersion, ...mealReport, allergen_versions_seen: allergenVersionsSeen.optional() }, true),
    branch("host_order", { event_id: uuid, guest_club_id: uuid, version: rowVersion, ...mealReport }),
    // Stage B (contract event-festival-catering-supply v1 § 12.2, § 12.11-12.16, § 13).
    branch("menu_search", { event_id: uuid, q: z.string().trim().max(100).optional(), limit: z.number().int().min(1).max(50).optional() }),
    branch("allergen_release", { event_id: uuid, ...allergenRelease }, true),
    branch("shopping_preview", { event_id: uuid, ...shoppingScope }),
    branch("shopping_generate", { event_id: uuid, ...shoppingScope, request_id: uuid.optional() }, true),
    branch("shopping_get", { event_id: uuid }),
    branch("shopping_check", { event_id: uuid, item_id: uuid, changes: shoppingChanges }),
  ]).superRefine((value, ctx) => {
    // § 12.2: with gluten or nuts the exact kind is required (422 of the service otherwise).
    // The printable card exists for the allergen card only (§ 12.7).
    if (value.operation === "export" && value.format === "html" && value.audience !== "allergens") {
      ctx.addIssue({ code: "custom", message: "format html gibt es nur für audience allergens.", path: ["format"] });
    }
    if (value.operation !== "allergen_release") return;
    const types = Array.isArray(value.allergens) ? value.allergens as string[] : [];
    const details = typeof value.details === "string" ? value.details.trim() : "";
    if (types.some((type) => DETAILS_REQUIRED.has(type)) && details === "") {
      ctx.addIssue({ code: "custom", message: "Bei Gluten oder Schalenfrüchten bitte die genaue Art angeben (z. B. Weizen, Haselnuss).", path: ["details"] });
    }
  }), mealOutput),
  "cai.event.33.own_group_get_set": contract(union([
    branch("get", { event_id: uuid }),
    branch("set", { event_id: uuid, version: rowVersion, groups: z.array(ownGroupIn).max(100).refine((items) => unique(items.filter((item) => item.id), (item) => item.id!), "Jede Gruppe darf nur einmal vorkommen."), release_tables: z.boolean().default(false) }, true),
  ]), ownGroupOutput),
  // event_id is the festival day (catering v1 § 10.22).
  "cai.event.34.table_suggest_confirm": contract(union([
    // catering v4 § 2.1: without rules the legacy call; rules (also empty) is the rule mode,
    // release_inactive only with it.
    branch("suggest", { event_id: uuid, plan_id: uuid, rules: tableRules.optional(), release_inactive: z.boolean().optional() }),
    // catering v4 § 3: confirm against the same call (rules, release_inactive); assignments may be
    // empty when tables are released or vacated in the same confirmation.
    branch("confirm", {
      event_id: uuid, plan_id: uuid, version: rowVersion, assignments: z.array(confirmAssignment).max(300).default([]),
      rules: tableRules.optional(), release_inactive: z.boolean().optional(),
      release_table_ids: tableIdList.optional().describe("Tische abgesagter Parteien aus release (nie pending), höchstens 300."),
      vacate_table_ids: tableIdList.optional().describe("Bisherige Tische einer Partei auf diesem Plan, die in derselben Bestätigung neue Tische bekommt (Umsetzen)."),
    }, true),
    // catering v3 § 2.2: the suggestion's version as read and the tables of held_by_inactive.
    branch("release", { event_id: uuid, plan_id: uuid, version: rowVersion, table_ids: z.array(uuid).min(1).max(500).refine((items) => unique(items, (item) => item), "Ein Tisch darf nur einmal vorkommen.") }, true),
  ]).superRefine((value, ctx) => {
    if ((value.operation === "suggest" || value.operation === "confirm") && value.release_inactive === true && value.rules === undefined) {
      ctx.addIssue({ code: "custom", path: ["release_inactive"], message: "release_inactive gilt nur zusammen mit rules (Regelmodus)." });
    }
    if (value.operation !== "confirm") return;
    // The union's members are typed loosely (ZodObject<any>): read the lists as arrays.
    const listOf = (entry: unknown): string[] => Array.isArray(entry) ? entry.map(String) : [];
    const released = listOf(value.release_table_ids);
    const vacated = listOf(value.vacate_table_ids);
    if (listOf(value.assignments).length === 0 && released.length === 0 && vacated.length === 0) {
      ctx.addIssue({ code: "custom", path: ["assignments"], message: "Bitte mindestens eine Zuteilung, Freigabe oder Räumung angeben." });
    }
    const vacatedSet = new Set(vacated.map((id) => id.toLowerCase()));
    if (released.some((id) => vacatedSet.has(id.toLowerCase()))) {
      ctx.addIssue({ code: "custom", path: ["release_table_ids"], message: "Ein Tisch kann nicht zugleich freigegeben und geräumt werden." });
    }
  }), tableOutput),
  // Free event page (contract event-seite-geruest v1 § 8): set needs either the ETag of show or
  // create: true (If-None-Match: *), never both and never neither.
  "cai.event.35.page_scaffold": contract(union([
    // v3 § 5: phase at show, set, delete and preview; mode switches the whole page (general row only).
    branch("show", { event_id: uuid, phase: scaffoldPhaseIn }),
    branch("set", { event_id: uuid, mode: scaffoldMode, ...scaffoldContent, expected_etag: expectedEtag.optional(), create: z.literal(true).optional(), phase: scaffoldPhaseIn }, true),
    branch("mode", { event_id: uuid, mode: scaffoldMode, expected_etag: expectedEtag }, true),
    branch("delete", { event_id: uuid, expected_etag: expectedEtag, phase: scaffoldPhaseIn }, true),
    // event-live-status v1 § 6: zeitpunkt (date and time with offset, as the event-service's
    // AwareDatetime) is bound to the token; the preview computes phase and live status for it.
    branch("preview", { event_id: uuid, ...scaffoldContent, ttl_hours: z.number().int().min(1).max(24).optional(), phase: scaffoldPhaseIn,
      zeitpunkt: dateTime.optional().describe("Zeitpunkt mit Versatz, z. B. 2027-06-18T21:30:00+02:00: Die Vorschau zeigt Phase und Live-Status (offen, zu, läuft gerade, heute) für diesen Zeitpunkt; er geht einer gesetzten phase vor.") }),
    // v2 § 11.5: without preview_id every preview of the event.
    branch("preview_revoke", { event_id: uuid, preview_id: uuid.optional().describe("Die eine Vorschau aus preview; ohne dieses Feld werden alle Vorschauen des Events widerrufen.") }),
    // v4 § 6 E8, § 5 (stage 3): the menu template and the design theme, each a file of the club
    // storage that the service reads, checks and keeps as a copy.
    branch("menu_template_show", { event_id: uuid }),
    branch("menu_template_set", { event_id: uuid, file_id: uuid.describe("Kartenvorlage der Vereinsablage (application/vnd.comvenio.kartenvorlage+json, öffentlich).") }, true),
    branch("menu_template_delete", { event_id: uuid }, true),
    branch("theme_take_over", { event_id: uuid, file_id: uuid.describe("Design-Thema der Vereinsablage (application/vnd.comvenio.thema+json, öffentlich).") }, true),
  ]).superRefine((value, ctx) => {
    if (value.operation === "set" || value.operation === "preview") {
      // v4 § 7: refused here only what the service refuses in every stage (scaffold-count.ts).
      const content = value as { html: string; slots?: unknown; header?: { slots: unknown } | null };
      const header = content.header === null || content.header === undefined ? null : { slots: slotKeys(content.header.slots) };
      const refusal = slotPrecheck({ html: content.html, slots: slotKeys(content.slots), header });
      if (refusal !== null) ctx.addIssue({ code: "custom", path: [refusal.word === "slots_kopf" ? "header" : "slots"], message: refusal.message });
    }
    if (value.operation !== "set") return;
    // v3 § 2: a phase row needs mode scaffold; only the general row switches the page.
    if (value.phase !== undefined && value.mode !== "scaffold") {
      ctx.addIssue({ code: "custom", path: ["mode"], message: "Ein Gerüst für eine Phase braucht mode scaffold; ein- und ausgeschaltet wird die Seite über das allgemeine Gerüst." });
    }
    const given = typeof value.expected_etag === "string";
    if (given === (value.create === true)) {
      ctx.addIssue({ code: "custom", path: ["expected_etag"], message: "Entweder expected_etag (aus show) oder create: true für die Erstanlage angeben." });
    }
  }), scaffoldOutput),
  // Guest feed (moments) of an event; every operation names the event (bound to the selected club).
  "cai.event.36.feed_list_post_moderation_approve_reject": contract(union([
    branch("list", { event_id: uuid, limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(100_000).default(0) }),
    branch("post", { event_id: uuid, post: feedPostIn }, true),
    branch("edit", { event_id: uuid, post_id: uuid, changes: feedEditIn }, true),
    branch("moderation", { event_id: uuid, include_published: z.boolean().default(true), limit: z.number().int().min(1).max(200).default(100), offset: z.number().int().min(0).max(100_000).default(0) }),
    branch("approve", { event_id: uuid, post_id: uuid, leinwand: z.boolean().optional().describe("false = nur auf der Seite („Nur Seite“); ohne Angabe gilt der Wunsch des Gasts, wenn Ort und Angabe zu Personen vorliegen.") }, true),
    branch("leinwand", { event_id: uuid, post_id: uuid, leinwand: z.boolean().describe("false nimmt den Moment sofort von der Leinwand; true braucht eine Bestätigung.") }, true),
    branch("report_decide", {
      event_id: uuid, report_id: uuid, entscheidung: z.enum(["bleibt", "entfernt"]),
      begruendung: z.string().trim().min(1).max(1_000).describe("Pflicht; geht in der Mitteilung an die Meldenden mit."),
      weitere_report_ids: z.array(uuid).max(50).optional().describe("Weitere Meldungen desselben Beitrags, über die gleichzeitig entschieden wird."),
    }, true),
    branch("reject", { event_id: uuid, post_id: uuid }),
  ]), feedOutput),
  // The merge of the day areas of a festival (festival-areas v1 § 7.4, § 8): status and compare read, dry_run
  // writes only its report, run and rollback are confirmed.
  "cai.event.44.area_merge": contract(union([
    branch("status", { event_id: uuid.describe("Kennung der Festwurzel (des Fests, nicht eines Festtags).") }),
    branch("dry_run", {
      event_id: uuid.describe("Kennung der Festwurzel."),
      entscheidungen: mergeDecisions.optional().describe("Entscheidungen je gesperrtem Fall mit abweichenden Stammdaten: Schlüssel \"<tagesbereich_id>:<festtag_id>\", Wert \"festbereich_gewinnt\"."),
    }),
    branch("run", {
      event_id: uuid.describe("Kennung der Festwurzel."),
      merge_run_id: uuid.describe("Kennung des Trockenlaufs (dry_run)."),
      plan_hash: mergeHash.describe("plan_hash genau dieses Trockenlaufs; ein anderer Stand wird abgelehnt."),
    }, true),
    branch("rollback", { event_id: uuid.describe("Kennung der Festwurzel."), merge_run_id: uuid.describe("Kennung des Laufs.") }, true),
    branch("compare", { event_id: uuid.describe("Kennung der Festwurzel."), merge_run_id: uuid.describe("Kennung des Laufs.") }),
  ]), areaMergeOutput),
  // festival-announcement v1.1 § 8: announce (preview, then confirmation), the lead's list and the own ones.
  "cai.event.46.announce": contract(union([
    branch("announce", {
      event_id: uuid.describe("Kennung der Festwurzel."),
      text: z.string().trim().min(1).max(180).describe("Text der Durchsage, 1 bis 180 Zeichen. Er steht im Push und damit auf dem Sperrbildschirm: keine Namen, keine Gesundheitsangaben; Telefonnummer und E-Mail-Adresse lehnt Comvenio ab."),
      ziel: z.enum(["im_dienst", "alle", "bereiche"]).describe("im_dienst: Helfer mit Schicht jetzt und in der nächsten Stunde; alle: alle eingeteilten Helfer des Fests; bereiche: Helfer der genannten Bereiche."),
      area_ids: z.array(uuid).min(1).max(50).optional().describe("Nur bei ziel bereiche: 1 bis 50 Bereiche des Fests."),
    }, true).superRefine((value, ctx) => {
      if (value.ziel === "bereiche" && value.area_ids === undefined) ctx.addIssue({ code: "custom", path: ["area_ids"], message: "Bei ziel bereiche die Bereiche angeben (area_ids)." });
      if (value.ziel !== "bereiche" && value.area_ids !== undefined) ctx.addIssue({ code: "custom", path: ["area_ids"], message: "area_ids nur bei ziel bereiche." });
    }),
    branch("list", { event_id: uuid.describe("Kennung der Festwurzel.") }),
    branch("mine", { event_id: uuid.describe("Kennung der Festwurzel.") }),
  ]), announceOutput, { announce: (result) => announceSent.safeParse(result).success }),
  // festival-announcement v1.1 § 6, § 8: supply requests; every state change with the version it read.
  "cai.event.47.supply_requests": contract(union([
    branch("list", { event_id: uuid.describe("Kennung der Festwurzel."), status: z.enum(["offen", "uebernommen", "gebracht"]).optional().describe("Ohne: alle drei Zustände.") }),
    branch("mine", { area_id: uuid.describe("Bereich (Schank), an dem du meldest.") }),
    branch("report", {
      area_id: uuid.describe("Bereich (Schank), für den du meldest."),
      artikel_art: z.enum(["karte", "betrieb", "sonstiges"]).describe("karte: Artikel der Schankkarte des Tages; betrieb: Eis, Gläser, Becher; sonstiges: freier Artikelname."),
      menu_item_id: uuid.optional().describe("Nur bei karte: Artikel der Schankkarte dieses Bereichs am laufenden Festtag."),
      day_event_id: uuid.optional().describe("Nur bei karte: der laufende Festtag der Schankkarte."),
      betrieb: z.enum(["eis", "glaeser", "becher"]).optional().describe("Nur bei betrieb."),
      artikel_text: z.string().trim().min(1).max(40).refine((value) => !/\p{Cc}/u.test(value), "Keine Steuerzeichen.").optional().describe("Nur bei sonstiges: 1 bis 40 Zeichen, ohne Namen und Telefonnummern."),
      menge: z.number().int().min(1).max(99),
      einheit: z.enum(["stueck", "flasche", "kiste", "fass", "sack", "pack"]),
      dringlichkeit: z.enum(["bald", "fehlt_jetzt"]),
      hinweis: z.string().trim().max(80).refine((value) => !/\p{Cc}/u.test(value), "Keine Steuerzeichen.").optional().describe("0 bis 80 Zeichen; nie im Push, sichtbar für die Versorgung und die Festleitung. Keine Namen oder Telefonnummern."),
      trotzdem: z.boolean().optional().describe("true meldet erneut, obwohl dieselbe Meldung in den letzten 10 Minuten schon offen ist."),
    }).superRefine((value, ctx) => {
      const own: Record<string, readonly string[]> = { karte: ["menu_item_id", "day_event_id"], betrieb: ["betrieb"], sonstiges: ["artikel_text"] };
      for (const field of ["menu_item_id", "day_event_id", "betrieb", "artikel_text"] as const) {
        const wanted = own[value.artikel_art]!.includes(field);
        if (wanted && value[field] === undefined) ctx.addIssue({ code: "custom", path: [field], message: `Bei ${value.artikel_art} ${field} angeben.` });
        if (!wanted && value[field] !== undefined) ctx.addIssue({ code: "custom", path: [field], message: `${field} gehört nicht zu ${value.artikel_art}.` });
      }
    }),
    ...(["uebernehmen", "gebracht", "zurueckgeben"] as const).map((name) => branch(name, {
      event_id: uuid.describe("Kennung der Festwurzel der Meldung."),
      request_id: uuid.describe("Kennung der Meldung (aus list)."),
      version: z.number().int().min(0).describe("version der Meldung, wie list sie zuletzt zeigte."),
    })) as [z.ZodObject<any>, z.ZodObject<any>, z.ZodObject<any>],
  ]), supplyOutput, {
    report: (result) => supplyReported.safeParse(result).success,
    uebernehmen: (result) => supplyView.safeParse(result).success,
    gebracht: (result) => supplyView.safeParse(result).success,
    zurueckgeben: (result) => supplyView.safeParse(result).success,
  }),
  // Deleting a festival day or an event (event-loeschen v1 § 7), stage 1: only preview, the dry run without a
  // confirmation. Stage 2 makes this a union with run, status, deleted_list and restore.
  "cai.event.45.event_delete": contract(branch("preview", {
    event_id: uuid.describe("Kennung des Festtags (löscht nur diesen Tag) oder des Events (löscht es mit allen Festtagen)."),
  }), eventDeleteOutput),
  // The emergency brake "Mitmachen pausieren" (guest-feed v2.1 § 2): get reads, set true at once, false confirmed.
  "cai.event.43.live_pause": contract(union([
    branch("get", { event_id: uuid }),
    branch("set", { event_id: uuid, pausiert: z.boolean().describe("true zieht die Notbremse sofort; false löst sie erst nach einer Bestätigung.") }, true),
  ]), livePauseOut),
  // Image of a moment: the CLI fills source_file_id, filename, content_type and expected_size from --file.
  "cai.event.37.feed_image_upload": contract(plain({
    event_id: uuid, source_file_id: uuid, filename: z.string().trim().min(1).max(255),
    content_type: z.enum(FEED_IMAGE_TYPES), expected_size: z.number().int().min(1).max(FEED_IMAGE_MAX_BYTES),
  }), ASYNC_JOB_HANDLE_SCHEMA),
  // Public anchor sources (homepage-datenanker v1.3 § 1): the filters of the page, nothing more.
  "cai.event.38.public_anchor_sources": contract(union([
    branch("areas", { event_id: uuid, kategorie: z.array(z.enum(AREA_CATEGORIES)).min(1).max(AREA_CATEGORIES.length).optional() }),
    branch("area", { event_id: uuid, area_id: uuid }),
    branch("area_hours", { event_id: uuid, area_id: uuid }),
    branch("program", { event_id: uuid, area_id: uuid.optional(), day_event_id: uuid.optional() }),
    branch("sponsor_links", { event_id: uuid, area_id: uuid.optional() }),
    branch("festival_days", { event_id: uuid }),
    branch("festival", { event_id: uuid }),
    branch("news", { event_id: uuid, limit: z.number().int().min(1).max(50).default(12), angepinnt_nur: z.boolean().default(false) }),
    branch("news_article", { event_id: uuid, news_id: uuid }),
    branch("moments", { event_id: uuid, limit: z.number().int().min(1).max(24).default(12), nur_bilder: z.boolean().default(false), day_event_id: uuid.optional() }),
    // The public cards of the event (catering v4 § 7, lageplan-3d v2 § 4.4) as the festival page reads them.
    branch("menus", { event_id: uuid }),
    // event-live-status v1 § 5 "Kein Zeitparameter": the public route takes no moment, so no zeitpunkt.
    branch("live", { event_id: uuid }),
  ]), anchorOutput),
  // event-anfrage v1 § 3.3, § 3.6, § 4.4. inhalt: the content of the row only when asked for.
  "cai.event.39.festival_requests": contract(union([
    branch("list", {
      event_id: uuid.optional(), zweck: z.enum(["sponsor", "kontakt"]).optional(),
      status: z.enum(["offen", "beantwortet", "alle"]).default("offen"),
      inhalt: z.boolean().default(false).describe("true zeigt Firma, Name, E-Mail, Telefon und Nachricht der Anfragen; ohne nur Fest, Zweck, Status und Fristen."),
    }),
    branch("status", {
      anfrage_id: uuid, status: z.enum(["offen", "beantwortet"]),
      antwort_am: calendarDay.optional().describe("Tag der Antwort (Europe/Berlin), Pflicht bei beantwortet; vom Eingangstag bis heute."),
    }).superRefine((value, ctx) => {
      if (value.status === "beantwortet" && value.antwort_am === undefined) ctx.addIssue({ code: "custom", path: ["antwort_am"], message: "Bei beantwortet den Tag der Antwort angeben (antwort_am)." });
      if (value.status === "offen" && value.antwort_am !== undefined) ctx.addIssue({ code: "custom", path: ["antwort_am"], message: "antwort_am nur bei beantwortet." });
    }),
    branch("take_over", { anfrage_id: uuid, club_department_id: uuid.describe("Abteilung des Vereins, in der du Sponsoren verwalten darfst (manage_sponsors).") }, true),
    branch("delete", { anfrage_id: uuid, endgueltig: z.boolean().default(false).describe("true löscht sofort endgültig; sonst ist die Anfrage sofort weg und wird spätestens nach 30 Tagen endgültig gelöscht.") }, true),
  ]), festivalRequestOutput),
  // festival-overview v1 § 2.2, § 8: the festival root's event id; the answer unchanged.
  // festival-overview v1.1 § 8: festival_overview with the optional day (tag), einsatz_kontakte as a read.
  "cai.event.41.festival_overview": contract(union([
    branch("festival_overview", { event_id: overviewEvent, tag: overviewTag }),
    branch("einsatz_kontakte", { event_id: overviewEvent, tag: overviewTag }),
  ]), z.union([festivalOverviewOutput, einsatzKontakteOutput])),
  // festival-setup v1 § 2, § 6: the festival root's event id; the answer of § 2 unchanged (null stays null, FS-A6).
  "cai.event.48.festival_setup": contract(branch("festival_setup", {
    event_id: uuid.describe("Kennung der Festwurzel (des Fests, nicht eines Festtags)."),
  }), festivalSetupAnswer),
  // festival-setup v1 § 4, § 6: "eingerichtet" set (PUT) or reset (DELETE, confirmed), a step skipped (PUT) or not
  // (DELETE). The answer is the state read back over the read route; it must show the follow-up state of § 4.
  "cai.event.49.festival_setup_set": contract(union([
    branch("eingerichtet", {
      event_id: uuid.describe("Kennung der Festwurzel (des Fests, nicht eines Festtags)."),
      eingerichtet: z.boolean().describe("true: das Fest ist eingerichtet, die Einrichte-Liste ist nicht mehr die Startseite; false setzt das zurück (mit Bestätigung), die Liste ist wieder die Startseite."),
    }, true),
    branch("uebersprungen", {
      event_id: uuid.describe("Kennung der Festwurzel (des Fests, nicht eines Festtags)."),
      schritt: z.enum(FESTIVAL_SETUP_STEPS).describe("Schritt der Einrichte-Liste."),
      uebersprungen: z.boolean().describe("true: der Schritt ist für dieses Fest nicht nötig; false: doch nötig. Der Zustand des Schritts bleibt, wie der Dienst ihn rechnet."),
    }),
  ]), z.union([confirmationPreviewOut, festivalSetupAnswer]), { eingerichtet: showsFollowUpState, uebersprungen: showsFollowUpState }),
  // festival-setup v2 § 2.3, § 2.4: read the festival lead, or set it whole (0 to 2 members in order, [] removes it).
  // The answer is the lead read back; it must name exactly the sent member ids in order (FS-A6).
  "cai.event.50.festival_lead": contract(union([
    branch("get", { event_id: uuid.describe("Kennung der Festwurzel (des Fests, nicht eines Festtags).") }),
    branch("set", {
      event_id: uuid.describe("Kennung der Festwurzel (des Fests, nicht eines Festtags)."),
      member_ids: z.array(uuid).max(FESTIVAL_LEAD_MAX).describe("Die ganze Festleitung in Reihenfolge: ein oder zwei aktive Mitglieder des Vereins (Mitgliedskennungen); [] entfernt sie. Die Benennung gibt kein Recht."),
    }),
  ]), festivalLeadAnswer, { set: showsSentLead }),
  // event-kurzadresse v1 § 4, § 4.9: the short address and the preview of an event. set is confirmed (the preview shows
  // what a messenger will show); `preview_confirmed` is never an input, the CLI sends it only after the confirmation.
  // publication v1 § 7, v2 § 5.3, § 8, § 13 (DEV only): the club's view of Studio publications. confirm takes no sha256,
  // date or phase ETags of its own: the confirmation sends what the preview read (an optional sha256 must match it).
  "cai.event.52.studio_publication_list": contract(branch("list", {
    event_id: uuid.describe("Kennung der Veranstaltung."),
  }), studioListOut),
  "cai.event.53.studio_publication_show": contract(branch("show", {
    event_id: uuid.describe("Kennung der Veranstaltung."),
    publication_id: uuid.describe("Kennung des Auftrags (aus cai.event.52.studio_publication_list, Feld id)."),
  }), studioPublicationDetailOut),
  "cai.event.54.studio_publication_preview": contract(branch("preview", {
    event_id: uuid.describe("Kennung der Veranstaltung."),
    publication_id: uuid.describe("Kennung des offenen Auftrags."),
  }), studioPreviewOut),
  "cai.event.55.studio_publication_confirm": contract(branch("confirm", {
    event_id: uuid.describe("Kennung der Veranstaltung."),
    publication_id: uuid.describe("Kennung des Auftrags im Zustand submitted."),
    sha256: z.string().regex(/^[0-9a-f]{64}$/u).optional().describe("Prüfsumme, die du gesehen hast (aus show); weicht sie ab, wird nichts bestätigt."),
  }, true), z.union([confirmationPreviewOut, studioPublicationWriteOut]), { confirm: showsConfirmed }),
  "cai.event.56.studio_publication_reject": contract(branch("reject", {
    event_id: uuid.describe("Kennung der Veranstaltung."),
    publication_id: uuid.describe("Kennung des Auftrags im Zustand submitted."),
    reason_text: z.string().min(1).max(500).refine((value) => value.trim() !== "", "Die Begründung braucht Text.").describe("Begründung für Studio (1 bis 500 Zeichen); Studio sieht sie ohne deinen Namen."),
  }, true), z.union([confirmationPreviewOut, studioPublicationWriteOut]), { reject: showsRejected }),
  "cai.event.57.studio_publication_withdraw": contract(branch("withdraw", {
    event_id: uuid.describe("Kennung der Veranstaltung."),
    publication_id: uuid.describe("Kennung des Auftrags (submitted, confirmed oder active)."),
  }, true), z.union([confirmationPreviewOut, studioPublicationWriteOut]), { withdraw: showsWithdrawn }),
  "cai.event.51.public_address": contract(union([
    branch("show", { event_id: uuid.describe("Kennung des Events (ohne Eltern-Event, keine Vorlage).") }),
    branch("check", { ...publicAddressFields }),
    branch("set", { ...publicAddressFields }, true),
    branch("delete", { event_id: uuid.describe("Kennung des Events.") }),
    branch("release_former_path", {
      event_id: uuid.describe("Kennung des Events."),
      name: addressName.describe("Der frühere Pfadname, der frei werden soll."),
      confirm_break: z.boolean().optional().describe("true, wenn der Name noch keine 12 Monate früher ist (sonst former_name_recent). Alte Links dieses Namens führen dann ins Leere."),
    }, true),
    branch("release_former_subpage", {
      event_id: uuid.describe("Kennung des Events."),
      key: z.enum(SUBPAGE_KEYS).describe("Schlüssel der Unterseite: map, program, area, moments oder dj."),
      name: addressName.describe("Der frühere Name dieser Unterseite, der frei werden soll."),
      confirm_break: z.boolean().optional().describe("true, wenn der Name noch keine 12 Monate früher ist (sonst former_name_recent). Alte Links dieses Namens führen dann ins Leere."),
    }, true),
  ]), z.union([confirmationPreviewOut, publicAddressAnswer, publicAddressCheckAnswer, z.object({ deleted: z.literal(true), id: z.string().max(200) })]), { set: showsSavedAddress }),
  "cai.event.28.menu_list_assign_unassign": contract(union([branch("list", { event_id: uuid }), branch("assign", { event_id: uuid, event_area_id: uuid, menu_id: uuid, notes: text.nullable().optional() }), branch("unassign", { event_menu_id: uuid }, true),
    // menu-sold-out-staff v1 § 5: one item of this card on or off over the switch route (§ 3.1),
    // never the whole list (the list route needs If-Match, § 3.3).
    // menu-sold-out-staff v1.1 § 3, § 5: day_event_id names the festival day of the switch (mandatory at a card of a merged festival).
    branch("sold_out", { event_id: uuid, event_menu_id: uuid, menu_item_id: uuid, sold_out: z.boolean(), day_event_id: uuid.optional().describe("Festtag der Umschaltung; bei einer Karte des Fests (nicht einer Tageskarte) eines zusammengeführten Fests nötig.") }, true),
    // festival-areas v1 § 4.2, § 4.3, § 8: the card rule of an area on one festival day (event_id = the festival day).
    branch("day_rule", { event_id: uuid.describe("Kennung des Festtags."), event_area_id: uuid.describe("Bereich der Festwurzel."), mode: z.enum(DAY_RULE_MODES).describe("wie_fest: die Karten des Fests; eigene: die Karten dieses Tags; keine: an diesem Tag keine Karte.") }, true),
    branch("day_rule_reset", { event_id: uuid.describe("Kennung des Festtags."), event_area_id: uuid.describe("Bereich der Festwurzel.") }, true),
    branch("day_rule_show", { event_id: uuid.describe("Kennung des Fests."), event_area_id: uuid, day_event_id: uuid.optional().describe("Festtag; ohne Angabe die Karten des Fests.") })]), output, { sold_out: soldOutSwitched, day_rule: dayRuleSaved, day_rule_reset: dayRuleReset }),

  "cai.plan.01.list": contract(plain({ event_id: uuid })),
  "cai.plan.02.show": contract(plain({ plan_id: uuid })),
  "cai.plan.03.create": contract(plain({ event_id: uuid, plan: planData })),
  "cai.plan.04.update": contract(plain({ plan_id: uuid, changes: planChanges })),
  "cai.plan.05.delete": contract(confirmable({ plan_id: uuid })),
  "cai.plan.06.zone_list_create_update_delete_link_unlink": contract(union([branch("list", { plan_id: uuid }), branch("create", { plan_id: uuid, zone: zoneData }), branch("update", { zone_id: uuid, changes: zoneChanges }), branch("delete", { zone_id: uuid }, true), branch("link", { zone_id: uuid, area_id: uuid }), branch("unlink", { zone_id: uuid, area_id: uuid }, true)])),
  "cai.plan.07.table_create_duplicate_update_delete": contract(union([branch("create", { table: tableData }), branch("duplicate", { table_id: uuid }), branch("update", { table_id: uuid, changes: tableChanges }), branch("delete", { table_id: uuid }, true)])),
  "cai.plan.08.marker_create_update_delete": contract(union([branch("create", { marker: markerData }), branch("update", { marker_id: uuid, changes: markerChanges }), branch("delete", { marker_id: uuid }, true)])),
  "cai.plan.09.guest_list_add_update_delete": contract(union([branch("list", { event_id: uuid }), branch("add", { event_id: uuid, guest: guestData }), branch("update", { guest_id: uuid, changes: guestData.partial().strict() }), branch("delete", { guest_id: uuid }, true)])),
  "cai.plan.10.detail": contract(plain({ zone_id: uuid, detail_plan: planData.omit({ plan_type: true, sort_order: true, bounds_radius_m: true, inherit_to_days: true }).partial({ name: true }).strict() })),
  "cai.plan.11.export": contract(plain({
    event_id: uuid, plan_id: uuid.optional().describe("Nur dieser Lageplan; ohne Angabe jeder Lageplan des Events, den Gäste sehen."), ...planPictureParts,
    hide_labels: z.boolean().default(false).describe("Die Namen der Bereiche und Tische weglassen."),
    aerial_image: planAerialImage, format: planPictureFormat,
  }), planExportOut),
  "cai.plan.12.illustrate": contract(plain({
    event_id: uuid, plan_id: uuid, style: z.string().trim().min(1).max(500).optional().describe("Der gewünschte Stil in eigenen Worten, etwa „Wasserfarben, herbstlich“."), ...planPictureParts,
    aerial_image: planAerialImage,
  }), planIllustrateOut),
  "cai.plan.13.compose": contract(plain({
    event_id: uuid, plan_id: uuid, ...planPictureParts,
    draw_lines: z.boolean().default(true).describe("Unter jeder Beschriftung eine Linie zum Ort auf dem Plan."), format: planPictureFormat,
  }), planComposeOut),
  "cai.plan.14.model": contract(union([
    branch("show", { plan_id: uuid }),
    branch("set", { plan_id: uuid, model: plan3dModel, origin_unchanged: z.literal(true).optional().describe("Bestätigung (lageplan-3d v3 § 6.5): Das neue Modell hat denselben Ursprung und dieselbe Nordrichtung wie das bisherige. Verlangt, solange eine Umgebung gesetzt ist; sonst die Umgebung neu setzen.") }, true),
    branch("remove", { plan_id: uuid }, true),
    branch("public_map", { plan_id: uuid }),
  ]), plan3dOutput),
  // Surroundings of a main plan (lageplan-3d v3 § 2): set replaces the whole resource; the first set sends
  // create: true (If-None-Match: *), every other write the etag of show (If-Match).
  "cai.plan.16.surroundings": contract(union([
    branch("show", { plan_id: uuid }),
    branch("set", { plan_id: uuid, surroundings: surroundingsIn, expected_etag: expectedEtag.optional(), create: z.literal(true).optional() }, true),
    branch("remove", { plan_id: uuid, expected_etag: expectedEtag }, true),
  ]).superRefine((value, ctx) => {
    if (value.operation !== "set") return;
    const given = typeof value.expected_etag === "string";
    if (given === (value.create === true)) {
      ctx.addIssue({ code: "custom", path: ["expected_etag"], message: "Entweder expected_etag (aus show) oder create: true für die Erstanlage angeben." });
    }
  }), surroundingsOutput),
  // Sponsor surfaces of a main plan (lageplan-3d v3.2 § 1): set replaces the whole list with the etag of show.
  "cai.plan.17.surfaces": contract(union([
    branch("show", { plan_id: uuid }),
    branch("set", {
      plan_id: uuid,
      surfaces: z.array(sponsorSurfaceIn).max(12).refine((list) => new Set(list.map((s) => s.node)).size === list.length, { message: "Jeder Knoten nur einmal." }),
      rights_confirmed: z.literal(true, { message: "Die Bestätigung ist Pflicht (rights_confirmed: true); sie steht wörtlich in der Vorschau." }),
      expected_etag: expectedEtag,
    }, true),
  ]), surfacesOutput),
  "cai.plan.15.layout": contract(union([
    branch("show", { plan_id: uuid }),
    // § 4.1: locking is the acceptance point of the layout.
    branch("lock", { plan_id: uuid }),
    branch("unlock", { plan_id: uuid, reason: z.string().trim().min(1).max(200).describe("Grund des Entsperrens, ohne Personendaten; wird mit Zeit und Person protokolliert.") }, true),
    branch("pin", { plan_id: uuid, table_id: uuid, pinned: z.boolean() }),
    branch("keep_clear", { plan_id: uuid, zone_id: uuid, keep_clear: z.boolean() }),
  ]), layoutOutput),
});
