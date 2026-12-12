// Festival LIVE, stage 1, wave 2 (party comvenio-cli):
// - event-live-status v2 § 6 (LS-A5): cai.event.13 takes `art` (musik|festzug|einzug|gottesdienst|verlosung
//   or null); `list` shows an unknown stored value as it is; the docs name § 1 and `ende_fehlt`.
// - event-lageplan-3d v4 § 4.2 no. 1 and no. 7 (§ 9): way kind `einzug` in surroundings.ways, 2 to 100
//   points, at most one per plan; the docs carry the fixed sentence.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const PROGRAM = "cai.event.13.program_list_add_update_delete_reorder" as const;
const SU = "cai.plan.16.surroundings" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const item = "44444444-4444-4444-8444-444444444444";
const plan = "55555555-5555-4555-8555-555555555555";
const file = "66666666-6666-4666-8666-666666666666";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const EVENT = `/events/${event}`;
const ownEvent = { [`GET ${EVENT}`]: { id: event, title: "Gründungsfest", club_id: club } };
const ARTS = ["musik", "festzug", "einzug", "gottesdienst", "verlosung"] as const;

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
async function run(id: typeof PROGRAM, raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[id].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(id, raw.operation as string, input, context, client);
  expect(K8_ACTION_SCHEMAS[id].output.safeParse(result).success).toBe(true);
  return { result: result as any, requests, write: requests.filter((r) => r.method !== "GET").at(-1) };
}
const parseProgram = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[PROGRAM].input.safeParse({ club_id: club, ...raw });
const row = (extra: Record<string, unknown>) => ({ id: item, event_id: event, club_id: club, area_id: area, title: "Festzug", created_at: "2027-01-01T00:00:00Z", sort_order: 0, ...extra });

describe("event-live-status v2 § 6: art at cai.event.13", () => {
  for (const art of ARTS) {
    test(`add and update take art ${art}`, async () => {
      expect(parseProgram({ operation: "add", event_id: event, item: { area_id: area, title: "Festzug", art } }).success).toBe(true);
      const { requests, result } = await run(PROGRAM, { operation: "update", item_id: item, changes: { art } },
        { [`PATCH /events/program-items/${item}`]: row({ art }) });
      expect(requests.at(-1).body).toMatchObject({ art });
      expect(result.art).toBe(art);
    });
  }
  test("add sends art to the service in the body", async () => {
    const { write } = await run(PROGRAM, { operation: "add", event_id: event, item: { area_id: area, title: "Festzug", art: "festzug" } },
      { ...ownEvent, [`POST ${EVENT}/program-items`]: row({ art: "festzug" }) });
    expect(write.body).toMatchObject({ art: "festzug", title: "Festzug" });
  });
  test("update with null deletes the art (the key is sent as null)", async () => {
    const { write, result } = await run(PROGRAM, { operation: "update", item_id: item, changes: { art: null } },
      { [`PATCH /events/program-items/${item}`]: row({ art: null }) });
    expect(write.body).toEqual({ art: null });
    expect(result.art).toBeNull();
  });
  test("update without art does not send it", async () => {
    const { write } = await run(PROGRAM, { operation: "update", item_id: item, changes: { title: "Neu" } },
      { [`PATCH /events/program-items/${item}`]: row({ title: "Neu" }) });
    expect("art" in write.body).toBe(false);
  });
  test("a value outside the closed list is refused before any call", () => {
    for (const art of ["feuerwerk", "Musik", "essen", "", " musik", 3, true]) {
      expect(parseProgram({ operation: "add", event_id: event, item: { area_id: area, title: "x", art } }).success, String(art)).toBe(false);
      expect(parseProgram({ operation: "update", item_id: item, changes: { art } }).success, String(art)).toBe(false);
    }
  });
  test("list shows art of every row, also an unknown stored value, without an error", async () => {
    const rows = [row({ art: "festzug" }), row({ id: "77777777-7777-4777-8777-777777777777", art: "feuerwerk" }), row({ id: "88888888-8888-4888-8888-888888888888", art: null })];
    const { result } = await run(PROGRAM, { operation: "list", event_id: event }, { ...ownEvent, [`GET ${EVENT}/program-items`]: rows });
    expect(result.map((entry: any) => entry.art)).toEqual(["festzug", "feuerwerk", null]);
  });
  test("an answer after an update with an unknown stored art stays readable", async () => {
    const { result } = await run(PROGRAM, { operation: "update", item_id: item, changes: { title: "Neu" } },
      { [`PATCH /events/program-items/${item}`]: row({ title: "Neu", art: "feuerwerk" }) });
    expect(result.art).toBe("feuerwerk");
  });
});

describe("event-lageplan-3d v4 § 4.2: way kind einzug (§ 9)", () => {
  const points = (n: number) => Array.from({ length: n }, (_, i) => [i, i]);
  const surroundings = (ways: unknown[]) => ({
    rights_confirmed: true, credits: [{ text: "Karte: eigene Zeichnung", url: null }], places: [], ways, legend: [], surfaces: [],
  });
  const set = (ways: unknown[]) => K8_ACTION_SCHEMAS[SU].input.safeParse({ club_id: club, operation: "set", plan_id: plan, create: true, surroundings: surroundings(ways) });
  test("einzug with 2 and with 100 points passes, with 1 and with 101 points is refused", () => {
    expect(set([{ id: "weg-einzug", kind: "einzug", points: points(2) }]).success).toBe(true);
    expect(set([{ id: "weg-einzug", kind: "einzug", points: points(100) }]).success).toBe(true);
    expect(set([{ id: "weg-einzug", kind: "einzug", points: points(1) }]).success).toBe(false);
    expect(set([{ id: "weg-einzug", kind: "einzug", points: points(101) }]).success).toBe(false);
  });
  test("a second einzug in one plan is refused, one einzug beside a parade way passes", () => {
    expect(set([{ id: "a", kind: "einzug", points: points(2) }, { id: "b", kind: "einzug", points: points(2) }]).success).toBe(false);
    expect(set([{ id: "a", kind: "einzug", points: points(2) }, { id: "b", kind: "parade", points: points(2) }, { id: "c", kind: "car", points: points(2) }]).success).toBe(true);
  });
  test("the other way kinds keep their limits, an unknown kind is refused", () => {
    expect(set([{ id: "a", kind: "parade", points: points(500) }]).success).toBe(true);
    expect(set([{ id: "a", kind: "bahn", points: points(2) }]).success).toBe(false);
  });
  test("a stored plan with an einzug way reads back", () => {
    const stored = { ...surroundings([{ id: "weg-einzug", kind: "einzug", points: points(2) }]), rights_confirmed_at: null, image: null };
    expect(K8_ACTION_SCHEMAS[SU].output.safeParse({ surroundings: stored, etag: '"e"' }).success).toBe(true);
  });
});

describe("customer docs name art and the einzug way (de and en)", () => {
  const root = join(import.meta.dir, "..", "..", "..");
  const doc = (path: string) => readFileSync(join(root, path), "utf8");
  for (const path of ["docs/veranstaltungen.md", "docs/en/veranstaltungen.md"]) {
    const text = doc(path);
    for (const word of ["\"art\"", ...ARTS.map((art) => `\`${art}\``), "ende_fehlt", "program_art_unknown", "kind: einzug"]) {
      test(`${path} names ${word}`, () => expect(text).toContain(word));
    }
  }
  test("the German doc carries the fixed sentence of the einzug way word for word", () => {
    expect(doc("docs/veranstaltungen.md")).toContain("Weg vom Aufstellplatz auf dem Festplatz bis zum Zelteingang; nur sichtbar, solange ein Programmpunkt der Art ‚Einzug‘ läuft.");
  });
});
