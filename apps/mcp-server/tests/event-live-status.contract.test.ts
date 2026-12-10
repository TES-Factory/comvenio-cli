// Contract event-live-status v1 (party comvenio-cli, § 7 order 4) and the doc part of
// event-seite-geruest v5.2.
// - § 6 "Vorschau mit Zeitpunkt": preview of cai.event.35.page_scaffold takes an optional
//   zeitpunkt. The event-service (PageScaffoldPreviewCreate, origin/dev #232) takes it as an
//   AwareDatetime: a date and time with offset; without offset it answers 422. The moment is bound
//   to the token, it decides over a forced phase (§ 10), and the answer names it.
// - § 3: the planner answer of the program items carries ende_fehlt; the CLI says the same
//   sentence as the planner at add and update of cai.event.13.
// - § 6 table and v5.2 § 1-§ 2, § 6.1: the customer docs (de and en) name the live fields for
//   skeleton builders, the preview with a moment, the menu accent and the box without a menu.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { DEFAULT_WRITER_STAGE } from "../src/tools/event-plan/scaffold-count.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const SCAFFOLD = "cai.event.35.page_scaffold" as const;
const PROGRAM = "cai.event.13.program_list_add_update_delete_reorder" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const item = "44444444-4444-4444-8444-444444444444";
const previewId = "55555555-5555-4555-8555-555555555555";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const EVENT = `/events/${event}`;
const ownEvent = { [`GET ${EVENT}`]: { id: event, title: "Gründungsfest", club_id: club } };
const HINT = "Ohne Ende zeigt die Festseite nicht, dass dieser Punkt gerade läuft.";

function fakeClient(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
async function run(action: typeof SCAFFOLD | typeof PROGRAM, raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(action, raw.operation as string, input, context, client);
  const parsed = K8_ACTION_SCHEMAS[action].output.safeParse(result);
  expect(parsed.success).toBe(true);
  return { result: (parsed.success ? parsed.data : result) as any, requests, write: requests.filter((r) => r.method !== "GET").at(-1) };
}
const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[SCAFFOLD].input.safeParse({ club_id: club, ...raw });

const HTML = '<main><h1 data-slot="titel"></h1></main>';
const SLOTS = { titel: { kind: "heading", config: { text: "Gründungsfest" } } };
const preview = (extra: Record<string, unknown> = {}) => ({ operation: "preview", event_id: event, html: HTML, slots: SLOTS, ...extra });
const created = (extra: Record<string, unknown> = {}) => ({
  [`POST ${EVENT}/page-scaffold/preview`]: { preview_id: previewId, token: "synthetic-token", expires_at: "2027-06-18T20:00:00Z", url: `/club/x/event/${event}/public#t=synthetic-token`, phase: null, datei_verweise: [], ...extra },
});

describe("event-live-status v1 § 6: preview with a moment", () => {
  test("zeitpunkt with offset goes to the service unchanged, next to the writer stage", async () => {
    const moment = "2027-06-18T21:30:00+02:00";
    const { write, result } = await run(SCAFFOLD, preview({ zeitpunkt: moment }), { ...ownEvent, ...created({ zeitpunkt: moment }) });
    expect(write.path).toBe(`${EVENT}/page-scaffold/preview`);
    expect(write.body.zeitpunkt).toBe(moment);
    // Without formen_stand the connector sends 6 (event-seite-geruest v5.4 § 4.1).
    expect(write.body.rules_version).toBe(DEFAULT_WRITER_STAGE);
    expect(result.zeitpunkt).toBe(moment);
    expect(result.hint).toContain("Zeitpunkt");
  });

  test("UTC with Z is a moment with offset too", () => {
    expect(parse(preview({ zeitpunkt: "2027-06-18T19:30:00Z" })).success).toBe(true);
  });

  test("without zeitpunkt the body carries no such field and the answer names none", async () => {
    const { write, result } = await run(SCAFFOLD, preview(), { ...ownEvent, ...created() });
    expect("zeitpunkt" in write.body).toBe(false);
    expect(result.zeitpunkt ?? null).toBeNull();
    expect(result.hint).not.toContain("Zeitpunkt");
  });

  test("zeitpunkt and phase together: both are sent, the service lets the moment decide", async () => {
    const moment = "2027-06-19T15:10:00+02:00";
    const { write } = await run(SCAFFOLD, preview({ zeitpunkt: moment, phase: "LIVE" }), { ...ownEvent, ...created({ zeitpunkt: moment, phase: "LIVE" }) });
    expect(write.body).toMatchObject({ zeitpunkt: moment, phase: "LIVE" });
  });

  for (const bad of ["2027-06-18T21:30:00", "2027-06-18", "Fr 21:30", "", 1781811000]) {
    test(`zeitpunkt without date, time and offset is refused before any call: ${JSON.stringify(bad)}`, () => {
      expect(parse(preview({ zeitpunkt: bad })).success).toBe(false);
    });
  }

  for (const operation of ["show", "set", "preview_revoke"]) {
    test(`only preview takes zeitpunkt, not ${operation}`, () => {
      const base: Record<string, unknown> = operation === "show" ? { operation, event_id: event }
        : operation === "set" ? { operation, event_id: event, mode: "studio", html: HTML, slots: SLOTS, create: true }
        : { operation, event_id: event };
      expect(parse(base).success).toBe(true);
      expect(parse({ ...base, zeitpunkt: "2027-06-18T21:30:00+02:00" }).success).toBe(false);
    });
  }
});

describe("event-live-status v1 § 3: a program item without an end", () => {
  const row = (extra: Record<string, unknown>) => ({ id: item, event_id: event, club_id: club, area_id: area, title: "Eröffnung", created_at: "2027-01-01T00:00:00Z", sort_order: 0, ...extra });

  test("add with a start and without an end: the answer keeps ende_fehlt and adds the planner's sentence", async () => {
    const { result } = await run(PROGRAM, { operation: "add", event_id: event, item: { area_id: area, title: "Eröffnung", start_time: "2027-06-18T19:00:00+02:00" } },
      { ...ownEvent, [`POST ${EVENT}/program-items`]: row({ start_time: "2027-06-18T19:00:00+02:00", end_time: null, ende_fehlt: true }) });
    expect(result.ende_fehlt).toBe(true);
    expect(result.hint).toBe(HINT);
    expect(result.id).toBe(item);
  });

  test("update that removes the end gets the same sentence", async () => {
    const { result } = await run(PROGRAM, { operation: "update", item_id: item, changes: { end_time: null } },
      { [`PATCH /events/program-items/${item}`]: row({ start_time: "2027-06-18T19:00:00+02:00", end_time: null, ende_fehlt: true }) });
    expect(result.hint).toBe(HINT);
  });

  test("with an end, or only with time_label, there is no sentence", async () => {
    for (const answer of [row({ start_time: "2027-06-18T19:00:00+02:00", end_time: "2027-06-18T21:00:00+02:00", ende_fehlt: false }), row({ time_label: "ab Einbruch der Dunkelheit", ende_fehlt: false })]) {
      const { result } = await run(PROGRAM, { operation: "update", item_id: item, changes: { title: "Eröffnung" } }, { [`PATCH /events/program-items/${item}`]: answer });
      expect(result.hint).toBeUndefined();
      expect(result.ende_fehlt).toBe(false);
    }
  });

  test("an answer without ende_fehlt (event-service before event-live-status v1) stays as it is", async () => {
    const answer = row({ start_time: "2027-06-18T19:00:00+02:00", end_time: null });
    const { result } = await run(PROGRAM, { operation: "update", item_id: item, changes: { title: "Eröffnung" } }, { [`PATCH /events/program-items/${item}`]: answer });
    expect(result).toEqual(answer);
  });

  test("add and update keep the redaction of the planner ids", async () => {
    const { result } = await run(PROGRAM, { operation: "update", item_id: item, changes: { end_time: null } },
      { [`PATCH /events/program-items/${item}`]: row({ start_time: "2027-06-18T19:00:00+02:00", end_time: null, ende_fehlt: true, created_by: club, updated_by: club }) });
    expect(result.created_by).toBeUndefined();
    expect(result.updated_by).toBeUndefined();
    expect(result.hint).toBe(HINT);
  });

  test("list passes ende_fehlt of every row through", async () => {
    const rows = [row({ start_time: "2027-06-18T19:00:00+02:00", end_time: null, ende_fehlt: true })];
    const { result } = await run(PROGRAM, { operation: "list", event_id: event }, { ...ownEvent, [`GET ${EVENT}/program-items`]: rows });
    expect(result).toEqual(rows);
  });
});

describe("customer docs: live fields (event-live-status v1 § 6) and menu accent (event-seite-geruest v5.2)", () => {
  const root = join(import.meta.dir, "..", "..", "..");
  const doc = (path: string) => readFileSync(join(root, path), "utf8");
  for (const path of ["docs/veranstaltungen.md", "docs/en/veranstaltungen.md"]) {
    const text = doc(path);
    for (const word of ["status_text", "offen_bis", "oeffnet_um", "jetzt_titel", "`ende`", "`laeuft`", "`heute`", "\"zeitpunkt\"", "ende_fehlt",
      "--karte-akzent", "--karte-akzent-schrift", "--cv-bereich-farbe", "4,5:1", "Die Karte kann gerade nicht angezeigt werden.",
      "Noch keine Karte", "Ohne Karte", "Für diesen Ort ist derzeit keine Karte abrufbar.", "Schon da:", "Alle Karten", "inset(50%)", "1000 px"]) {
      test(`${path} names ${word}`, () => expect(text).toContain(word === "4,5:1" && path.includes("/en/") ? "4.5:1" : word));
    }
  }
  test("the docs give the fixed platform texts of the live status", () => {
    for (const sentence of ["Jetzt offen bis 1 Uhr", "Gerade zu, öffnet um 20 Uhr", "Heute zu, öffnet Samstag um 18 Uhr", "Für dieses Fest geschlossen", "läuft gerade"]) {
      expect(doc("docs/veranstaltungen.md")).toContain(sentence);
      expect(doc("docs/en/veranstaltungen.md")).toContain(sentence);
    }
  });
});
