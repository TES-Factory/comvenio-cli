// homepage-datenanker v1.5 (accepted 2026-12-10, DEV only), § 9 step 4 (comvenio-cli):
// - cai.event.04 update: festival day fields day_title, day_color, day_image_* (§ 4.1);
// - cai.event.09 update: image_kind (§ 3.4); category fun in the public filter of cai.event.38 (§ 3.1);
// - cai.event.13 add/update: place_text with the fixed privacy sentence (§ 2.1);
// - cai.event.18: unpaid_support_confirmed only over the confirmed operation link_support_confirm
//   with the fixed sentence; link_update may only clear it (§ 6.1);
// - cai.plan.04 update: public_stand_date with the fixed planner sentence (§ 7);
// - a change counts as saved only after a successful read-back (§ 2.1, § 4.1, § 9 step 4).
import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import {
  K8_ACTION_SCHEMAS, PLACE_TEXT_NOTICE, PLAN_STAND_NOTICE, SUPPORT_NOTICE,
} from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const EVENT = "cai.event.04.update" as const;
const AREA = "cai.event.09.area_list_add_show_update_delete_bulk_copy" as const;
const PROGRAM = "cai.event.13.program_list_add_update_delete_reorder" as const;
const SPONSOR = "cai.event.18.sponsor_and_sponsor_program_workflows" as const;
const ANCHOR = "cai.event.38.public_anchor_sources" as const;
const PLAN = "cai.plan.04.update" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const item = "66666666-6666-4666-8666-666666666666";
const link = "99999999-9999-4999-8999-999999999999";
const plan = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const file = "55555555-5555-4555-8555-555555555555";
const advertiser = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];

const rc = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
  subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});

const parses = (action: keyof typeof K8_ACTION_SCHEMAS, raw: Record<string, unknown>) =>
  K8_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw }).success;

/**
 * A fake service: answers by "METHOD path"; seq(...) answers one entry per call (the last repeats),
 * so a read-back can see the state after the write.
 */
class Seq { constructor(readonly items: unknown[]) {} }
const seq = (...items: unknown[]) => new Seq(items);

function fakeClient(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const calls: Record<string, number> = {};
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const name = `${r.method} ${r.path}`;
      const answer = answers[name];
      if (answer === undefined) {
        if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: club, title: "Gründungsfest" };
        throw new Error(`unexpected ${name}`);
      }
      if (!(answer instanceof Seq)) return answer;
      const index = Math.min(calls[name] ?? 0, answer.items.length - 1);
      calls[name] = (calls[name] ?? 0) + 1;
      return answer.items[index];
    },
  } as unknown as Args[4];
  return { client, requests };
}

async function run(action: Args[0], raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(action, (raw.operation as string | undefined) ?? "update", input, context, client);
  const output = K8_ACTION_SCHEMAS[action].output.safeParse(result);
  expect(output.success).toBe(true);
  return { result: (output.success ? output.data : result) as any, requests };
}

async function refused(action: Args[0], raw: Record<string, unknown>, answers: Record<string, unknown>) {
  try {
    await run(action, raw, answers);
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}

/** The real client against a service that refuses the write with `status` and `detail`. */
async function serviceRefuses(action: Args[0], raw: Record<string, unknown>, status: number, detail: string) {
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, {
    fetch: async (request: Request | string | URL, init?: RequestInit) => {
      const method = (init?.method ?? (request instanceof Request ? request.method : "GET")).toUpperCase();
      const url = String(request instanceof Request ? request.url : request);
      if (method === "GET" && url.endsWith(`/events/${event}`)) return new Response(JSON.stringify({ id: event, club_id: club }), { status: 200, headers: { "content-type": "application/json" } });
      if (method === "GET" && url.endsWith(`/events/${event}/sponsor-links`)) return new Response(JSON.stringify([{ id: link, event_id: event, advertiser_id: advertiser, sort_order: 0, is_sponsored: true }]), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ detail }), { status, headers: { "content-type": "application/json" } });
    },
  });
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  try {
    await executeK8Operation(action, (raw.operation as string | undefined) ?? "update", input, rc(), client);
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}

const shown = (error: ReturnType<typeof createConnectorError>, action: string) => {
  const answer = publicToolError(rc(), "https://mcp.comvenio.app", error, "write", action);
  return { detail: (answer.structuredContent as { detail?: string }).detail, message: (answer.structuredContent as { message: string }).message };
};

describe("cai.event.04: festival day fields (v1.5 § 4.1)", () => {
  const day = { day_title: "  Auftakt ", day_color: "#FDEAD2", day_image_file_id: file, day_image_alt: "Trio Voigas im Festzelt", day_image_credit: "Foto: Musikverein", day_image_kind: "zeichnung" };

  test("the schema takes the six fields and refuses what the service refuses", () => {
    expect(parses(EVENT, { event_id: event, changes: day })).toBe(true);
    expect(parses(EVENT, { event_id: event, changes: { day_color: "#abc", day_title: null, day_image_file_id: null } })).toBe(true);
    for (const changes of [{ day_color: "red" }, { day_color: "#abcd" }, { day_title: "x".repeat(61) }, { day_title: "a\u0007b" },
      { day_image_alt: "x".repeat(201) }, { day_image_credit: "x".repeat(121) }, { day_image_kind: "kreis" }, { day_image_file_id: "nope" }]) {
      expect(parses(EVENT, { event_id: event, changes })).toBe(false);
    }
  });

  test("sent as written, saved only after the read-back shows them", async () => {
    const stored = { id: event, club_id: club, title: "Freitag", day_title: "Auftakt", day_color: "#fdead2", day_image_file_id: file, day_image_alt: "Trio Voigas im Festzelt", day_image_credit: "Foto: Musikverein", day_image_kind: "zeichnung" };
    const { result, requests } = await run(EVENT, { event_id: event, changes: day }, {
      [`PATCH /events/${event}`]: stored,
      [`GET /events/${event}`]: seq({ id: event, club_id: club }, stored),
    });
    const patch = requests.find((r) => r.method === "PATCH");
    expect(patch.body).toMatchObject({ day_title: "Auftakt", day_color: "#FDEAD2", day_image_kind: "zeichnung" });
    expect(requests.filter((r) => r.method === "GET" && r.path === `/events/${event}`)).toHaveLength(2);
    expect(result.day_title).toBe("Auftakt");
  });

  test("a service without the fields: not reported as saved", async () => {
    const error = await refused(EVENT, { event_id: event, changes: { day_title: "Auftakt" } }, {
      [`PATCH /events/${event}`]: { id: event, club_id: club, title: "Freitag" },
      [`GET /events/${event}`]: { id: event, club_id: club, title: "Freitag" },
    });
    expect(error.code).toBe("CONFLICT");
    expect(error.detail).toBe("field_not_saved");
    expect(error.message).toContain("day_title");
    expect(shown(error, EVENT).message).toContain(publicReasonSentence("CONFLICT", "field_not_saved", "de")!);
  });

  test("an event change without day fields reads nothing back", async () => {
    const { requests } = await run(EVENT, { event_id: event, changes: { title: "Fest" } }, { [`PATCH /events/${event}`]: { id: event, club_id: club, title: "Fest" } });
    expect(requests.filter((r) => r.method === "GET")).toHaveLength(1);
  });

  test("422 day_image_invalid: <grund> keeps its reason and sentence", async () => {
    const error = await serviceRefuses(EVENT, { event_id: event, changes: { day_image_file_id: file } }, 422, "day_image_invalid: datei_privat");
    expect(error.detail).toBe("day_image_invalid: datei_privat");
    expect(shown(error, EVENT).message).toContain("nicht öffentlich");
    const unknown = await serviceRefuses(EVENT, { event_id: event, changes: { day_image_file_id: file } }, 422, "day_image_invalid: etwas_neues");
    expect(unknown.detail).toBe("day_image_invalid");
  });
});

describe("cai.event.09: image kind (v1.5 § 3.4) and category fun (§ 3.1)", () => {
  test("update takes image_kind foto|zeichnung|null; add and bulk refuse it", () => {
    for (const kind of ["foto", "zeichnung", null]) expect(parses(AREA, { operation: "update", area_id: area, changes: { image_kind: kind } })).toBe(true);
    expect(parses(AREA, { operation: "update", area_id: area, changes: { image_kind: "kreis" } })).toBe(false);
    expect(parses(AREA, { operation: "add", event_id: event, area: { name: "Bar", image_kind: "foto" } })).toBe(false);
  });

  test("image_kind counts as saved after the area is read back", async () => {
    const before = { id: area, event_id: event, name: "Wuiderer Bar" };
    const after = { ...before, image_kind: "zeichnung" };
    const { requests } = await run(AREA, { operation: "update", area_id: area, changes: { image_kind: "zeichnung" } }, {
      [`PATCH /events/areas/${area}`]: after, [`GET /events/areas/${area}`]: after,
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`PATCH /events/areas/${area}`, `GET /events/areas/${area}`]);
    const error = await refused(AREA, { operation: "update", area_id: area, changes: { image_kind: "zeichnung" } }, {
      [`PATCH /events/areas/${area}`]: before, [`GET /events/areas/${area}`]: before,
    });
    expect(error.detail).toBe("field_not_saved");
  });

  test("the public filter takes fun; the anchor answers keep the new fields", async () => {
    expect(parses(ANCHOR, { operation: "areas", event_id: event, kategorie: ["fun", "bar"] })).toBe(true);
    const { result, requests } = await run(ANCHOR, { operation: "areas", event_id: event, kategorie: ["fun"] }, {
      [`GET /public/events/${event}/areas`]: [{ id: area, event_id: event, name: "Schiffsschaukel", area_category: "fun", image_file_id: file, image_kind: "zeichnung" }],
    });
    expect(requests.at(-1).query).toEqual({ area_category: ["fun"] });
    expect(result.items[0].image_kind).toBe("zeichnung");
  });

  test("program, festival days and sponsor links keep place_text, day_* and unpaid_support_confirmed", async () => {
    const program = await run(ANCHOR, { operation: "program", event_id: event }, {
      [`GET /public/events/${event}/program-items`]: [{ id: item, event_id: event, area_id: null, title: "Festzug", sort_order: 0, place_text: "Eingang Giselaweg" }],
    });
    expect(program.result.items[0].place_text).toBe("Eingang Giselaweg");
    const days = await run(ANCHOR, { operation: "festival_days", event_id: event }, {
      [`GET /public/events/${event}/children`]: [{ id: item, title: "Sonntag, 20. Juni: Festtag", day_title: "Festtag", day_color: "#e4007c", day_image_file_id: file, day_image_alt: "Festzug", day_image_credit: "Foto: Verein", day_image_kind: "foto" }],
    });
    expect(days.result.items[0]).toMatchObject({ day_title: "Festtag", day_color: "#e4007c", day_image_kind: "foto" });
    const links = await run(ANCHOR, { operation: "sponsor_links", event_id: event }, {
      [`GET /public/events/${event}/sponsor-links`]: [{ id: link, advertiser_id: advertiser, tier: "supporter", sort_order: 0, is_sponsored: false, unpaid_support_confirmed: true }],
    });
    expect(links.result.items[0].unpaid_support_confirmed).toBe(true);
  });
});

describe("cai.event.13: place text (v1.5 § 2.1)", () => {
  const stored = { id: item, event_id: event, area_id: area, title: "Festzug", sort_order: 0, place_text: "Eingang Giselaweg" };

  test("the schema bounds the text like the service", () => {
    expect(parses(PROGRAM, { operation: "add", event_id: event, item: { title: "Festzug", area_id: area, place_text: "Eingang Giselaweg" } })).toBe(true);
    expect(parses(PROGRAM, { operation: "update", item_id: item, changes: { place_text: null } })).toBe(true);
    for (const text of ["x".repeat(81), "Eingang\u0007Giselaweg", "Ein\ngang"]) {
      expect(parses(PROGRAM, { operation: "add", event_id: event, item: { title: "Festzug", area_id: area, place_text: text } })).toBe(false);
    }
  });

  test("add says the fixed privacy sentence and is saved after the answer shows the text", async () => {
    const { result } = await run(PROGRAM, { operation: "add", event_id: event, item: { title: "Festzug", area_id: area, place_text: "Eingang Giselaweg" } }, {
      [`POST /events/${event}/program-items`]: stored,
    });
    expect(result.place_text).toBe("Eingang Giselaweg");
    expect(result.place_text_notice).toBe(PLACE_TEXT_NOTICE);
    expect(PLACE_TEXT_NOTICE).toBe("Dieser Text ist öffentlich sichtbar. Keine Privatadresse und keine Namen von Personen ohne deren Einwilligung.");
  });

  test("a service that drops place_text: not saved", async () => {
    const error = await refused(PROGRAM, { operation: "update", item_id: item, changes: { place_text: "Eingang" } }, {
      [`PATCH /events/program-items/${item}`]: { id: item, event_id: event, area_id: area, title: "Festzug", sort_order: 0 },
    });
    expect(error.detail).toBe("field_not_saved");
  });

  test("422 program_place_with_area has its own sentence", async () => {
    const error = await serviceRefuses(PROGRAM, { operation: "update", item_id: item, changes: { area_id: area, place_text: "Eingang" } }, 422, "program_place_with_area: place_text only without an area of its own");
    expect(error.detail).toBe("program_place_with_area");
    expect(shown(error, PROGRAM).message).toContain("Standardbereich");
  });
});

describe("cai.event.18: unpaid support (v1.5 § 6.1)", () => {
  const row = (confirmed: boolean) => ({ id: link, event_id: event, advertiser_id: advertiser, tier: "supporter", sort_order: 0, is_sponsored: false, unpaid_support_confirmed: confirmed });

  test("link_update may clear the confirmation, never set it", () => {
    expect(parses(SPONSOR, { operation: "link_update", event_id: event, link_id: link, changes: { unpaid_support_confirmed: false } })).toBe(true);
    const parsed = K8_ACTION_SCHEMAS[SPONSOR].input.safeParse({ club_id: club, operation: "link_update", event_id: event, link_id: link, changes: { unpaid_support_confirmed: true } });
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain("link_support_confirm");
  });

  test("link_support_confirm is a confirmed write with the fixed sentence in its preview", async () => {
    const operation = K8_ACTION_DEFINITIONS[SPONSOR].operations.link_support_confirm!;
    expect(operation.risk_class).toBe("critical_write");
    expect(operation.execution_gate).toBe("event_confirmation");
    expect(operation.external_effect).toBe("comvenio_public");
    expect(SUPPORT_NOTICE).toBe("Supported by nur ohne Gegenleistung. Bekommt der Partner etwas dafür, etwa Werbung für Geld, Ware oder eine Leistung, setze ‚gesponsert‘.");
    const input = { club_id: club, operation: "link_support_confirm", event_id: event, link_id: link };
    const client = { request: async () => ({ id: event, club_id: club, title: "Gründungsfest", status: "planned" }) } as any;
    const preview = await buildEventPreview(K8_ACTION_DEFINITIONS[SPONSOR], operation, input, context, client);
    expect(preview.safe_summary).toContain(SUPPORT_NOTICE);
  });

  test("the write sets only the confirmation; saved after the link list shows it", async () => {
    const { result, requests } = await run(SPONSOR, { operation: "link_support_confirm", event_id: event, link_id: link }, {
      [`GET /events/${event}/sponsor-links`]: seq([row(false)], [row(true)]),
      [`PATCH /events/sponsor-links/${link}`]: row(true),
    });
    expect(requests.find((r) => r.method === "PATCH").body).toEqual({ unpaid_support_confirmed: true });
    expect(result.unpaid_support_confirmed).toBe(true);
    expect(result.notice).toBe(SUPPORT_NOTICE);
  });

  test("a service that does not keep it: not saved", async () => {
    const error = await refused(SPONSOR, { operation: "link_support_confirm", event_id: event, link_id: link }, {
      [`GET /events/${event}/sponsor-links`]: [row(false)],
      [`PATCH /events/sponsor-links/${link}`]: row(false),
    });
    expect(error.detail).toBe("field_not_saved");
  });

  test("422 support_and_sponsored has its own sentence", async () => {
    const error = await serviceRefuses(SPONSOR, { operation: "link_support_confirm", event_id: event, link_id: link }, 422, "support_and_sponsored");
    expect(error.detail).toBe("support_and_sponsored");
    expect(shown(error, SPONSOR).message).toContain("gesponsert");
  });
});

describe("cai.plan.04: planning date (v1.5 § 7)", () => {
  const aggregate = (date: string | null) => ({ plan: { id: plan, event_id: event, background_type: "image", public_stand_date: date }, zones: [], tables: [] });

  test("set and cleared; the fixed sentence; saved after the plan is read back", async () => {
    expect(parses(PLAN, { plan_id: plan, changes: { public_stand_date: "2026-12-09" } })).toBe(true);
    expect(parses(PLAN, { plan_id: plan, changes: { public_stand_date: null } })).toBe(true);
    expect(parses(PLAN, { plan_id: plan, changes: { public_stand_date: "09.12.2026" } })).toBe(false);
    const { result, requests } = await run(PLAN, { plan_id: plan, changes: { public_stand_date: "2026-12-09" } }, {
      [`PATCH /events/map-plans/${plan}`]: aggregate("2026-12-09").plan,
      [`GET /events/map-plans/${plan}/map`]: aggregate("2026-12-09"),
    });
    expect(requests[0].body).toEqual({ public_stand_date: "2026-12-09" });
    expect(result.notice).toBe(PLAN_STAND_NOTICE);
    expect(PLAN_STAND_NOTICE).toBe("Der Planungsstand ist öffentlich. Setze ihn nicht, um eine einzelne Zusage oder Absage eines Vereins zu dokumentieren.");
    const error = await refused(PLAN, { plan_id: plan, changes: { public_stand_date: "2026-12-09" } }, {
      [`PATCH /events/map-plans/${plan}`]: aggregate(null).plan,
      [`GET /events/map-plans/${plan}/map`]: { plan: { id: plan, event_id: event, background_type: "image" } },
    });
    expect(error.detail).toBe("field_not_saved");
  });

  test("422 plan_stand_in_future has its own sentence", async () => {
    const error = await serviceRefuses(PLAN, { plan_id: plan, changes: { public_stand_date: "2099-01-01" } }, 422, "plan_stand_in_future");
    expect(error.detail).toBe("plan_stand_in_future");
    expect(shown(error, PLAN).message).toContain("heutigen");
  });
});
