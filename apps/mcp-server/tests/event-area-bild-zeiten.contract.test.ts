// homepage-datenanker v1.4 § 1.2, § 7 step 4 and v1.4.2 § 2 (2026-12-10):
// - cai.event.09 update sets and clears the image of an area (image_file_id, image_alt <= 200,
//   image_credit <= 120); reads show the fields; add and bulk do not take them (the service
//   accepts the image only on PATCH).
// - Opening hours only over /hours: add, update and bulk no longer send opens_at/closes_at and
//   refuse them with a sentence that names hours_set.
// - Refusals: 422 area_image_invalid: <grund>, 422 area_hours_migrated, 503 design_check_unavailable
//   on the image check, each with its own fixed sentence.
import { describe, expect, test } from "bun:test";

import { createComvenioApiClient, isConnectorError, type RequestContext } from "@comvenio/comvenio-client";
import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const AREA = "cai.event.09.area_list_add_show_update_delete_bulk_copy" as const;
const ANCHOR = "cai.event.38.public_anchor_sources" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const file = "55555555-5555-4555-8555-555555555555";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];
const image = { image_file_id: file, image_alt: "Das Festzelt am Abend", image_credit: "Foto: Musikverein" };

const rc = (): RequestContext => ({
  request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
  subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
  club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
});

const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[AREA].input.safeParse({ club_id: club, ...raw });
const messages = (raw: Record<string, unknown>) => {
  const parsed = parse(raw);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

function fakeClient(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: club, title: "Gründungsfest" };
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}

async function run(action: Args[0], raw: Record<string, unknown>, answers: Record<string, unknown>) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers);
  const result = await executeK8Operation(action, raw.operation as string, input, context, client);
  const output = K8_ACTION_SCHEMAS[action].output.safeParse(result);
  expect(output.success).toBe(true);
  return { result: (output.success ? output.data : result) as any, requests: requests.filter((r) => !(r.method === "GET" && r.path === `/events/${event}`)) };
}

/** The real client against a service that answers the PATCH with `status` and `detail`. */
async function updateRefused(status: number, detail: string) {
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.comvenio.app" }, {
    fetch: async () => new Response(JSON.stringify({ detail }), { status, headers: { "content-type": "application/json" } }),
  });
  const input = K8_ACTION_SCHEMAS[AREA].input.parse({ club_id: club, operation: "update", area_id: area, changes: { image_file_id: file } }) as Args[2];
  try {
    await executeK8Operation(AREA, "update", input, rc(), client);
  } catch (error) {
    if (isConnectorError(error)) return error;
    throw error;
  }
  throw new Error("Expected a connector error");
}

const shown = (error: ReturnType<typeof createConnectorError>) => {
  const answer = publicToolError(rc(), "https://mcp.comvenio.app", error, "write", AREA);
  return { detail: (answer.structuredContent as { detail?: string }).detail, message: (answer.structuredContent as { message: string }).message };
};

describe("cai.event.09: image of an area (v1.4 § 1.2)", () => {
  test("update sends the three image fields", async () => {
    const { requests } = await run(AREA, { operation: "update", area_id: area, changes: image }, { [`PATCH /events/areas/${area}`]: { id: area, ...image } });
    expect(requests[0]).toMatchObject({ method: "PATCH", path: `/events/areas/${area}`, body: image });
  });

  test("null clears the image, alt text and credit", async () => {
    const cleared = { image_file_id: null, image_alt: null, image_credit: null };
    const { requests } = await run(AREA, { operation: "update", area_id: area, changes: cleared }, { [`PATCH /events/areas/${area}`]: { id: area, ...cleared } });
    expect(requests[0].body).toEqual(cleared);
  });

  test("alt text and credit are trimmed and measured like the service", async () => {
    const { requests } = await run(AREA, { operation: "update", area_id: area, changes: { image_alt: "  Zelt  ", image_credit: " Foto " } }, { [`PATCH /events/areas/${area}`]: { id: area } });
    expect(requests[0].body).toEqual({ image_alt: "Zelt", image_credit: "Foto" });
    expect(parse({ operation: "update", area_id: area, changes: { image_alt: "x".repeat(200) } }).success).toBe(true);
    expect(parse({ operation: "update", area_id: area, changes: { image_alt: "x".repeat(201) } }).success).toBe(false);
    expect(parse({ operation: "update", area_id: area, changes: { image_credit: "x".repeat(120) } }).success).toBe(true);
    expect(parse({ operation: "update", area_id: area, changes: { image_credit: "x".repeat(121) } }).success).toBe(false);
    // One emoji is one character for the service (Python len), two UTF-16 units for JavaScript.
    expect(parse({ operation: "update", area_id: area, changes: { image_credit: "🎉".repeat(120) } }).success).toBe(true);
    expect(parse({ operation: "update", area_id: area, changes: { image_file_id: "bild.jpg" } }).success).toBe(false);
  });

  test("add and bulk refuse the image with a sentence that names update", () => {
    expect(messages({ operation: "add", event_id: event, area: { name: "Zelt", image_file_id: file } }).join(" ")).toContain("update");
    expect(messages({ operation: "bulk", event_id: event, areas: [{ name: "Zelt", image_alt: "Zelt" }] }).join(" ")).toContain("update");
  });

  test("show and update answers carry the image fields", async () => {
    const stored = { id: area, event_id: event, name: "Festzelt", ...image, hours_migrated_at: "2026-12-10T08:00:00Z" };
    const { result } = await run(AREA, { operation: "show", area_id: area }, { [`GET /events/areas/${area}`]: stored });
    expect(result).toMatchObject(image);
    const updated = await run(AREA, { operation: "update", area_id: area, changes: { image_alt: "Zelt" } }, { [`PATCH /events/areas/${area}`]: stored });
    expect(updated.result).toMatchObject(image);
  });

  test("the public anchor area keeps the checked image fields", async () => {
    const publicArea = { id: area, event_id: event, name: "Festzelt", ...image };
    const { result } = await run(ANCHOR, { operation: "area", event_id: event, area_id: area }, { [`GET /public/events/${event}/areas/${area}`]: publicArea });
    expect(result.item).toMatchObject(image);
    const list = await run(ANCHOR, { operation: "areas", event_id: event }, { [`GET /public/events/${event}/areas`]: [publicArea] });
    expect(list.result.items[0]).toMatchObject(image);
  });
});

describe("cai.event.09: opening hours only over /hours (v1.4.2 § 2)", () => {
  const hours = { opens_at: "2027-06-12T18:00:00+02:00", closes_at: "2027-06-13T02:00:00+02:00" };
  test("add, update and bulk refuse opens_at and closes_at and name hours_set", () => {
    const cases = [
      { operation: "add", event_id: event, area: { name: "Bar", ...hours } },
      { operation: "update", area_id: area, changes: { opens_at: hours.opens_at } },
      { operation: "update", area_id: area, changes: { closes_at: null } },
      { operation: "bulk", event_id: event, areas: [{ name: "Bar", ...hours }] },
    ];
    for (const raw of cases) {
      const text = messages(raw).join(" ");
      expect(text, JSON.stringify(raw)).toContain("hours_set");
    }
  });

  test("update without the old columns still goes through", async () => {
    const { requests } = await run(AREA, { operation: "update", area_id: area, changes: { name: "Barzelt" } }, { [`PATCH /events/areas/${area}`]: { id: area } });
    expect(requests[0].body).toEqual({ name: "Barzelt" });
  });

  test("hours_set writes the whole list with PUT, hours_show reads with GET", async () => {
    const answers = {
      [`GET /events/areas/${area}`]: { id: area, event_id: event },
      [`PUT /events/areas/${area}/hours`]: [],
      [`GET /events/areas/${area}/hours`]: [],
    };
    const set = await run(AREA, { operation: "hours_set", area_id: area, hours: [hours] }, answers);
    expect(set.requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /events/areas/${area}`, `PUT /events/areas/${area}/hours`]);
    expect(set.requests[1].body).toEqual({ hours: [hours] });
    const shownHours = await run(AREA, { operation: "hours_show", area_id: area }, answers);
    expect(shownHours.requests.at(-1)).toMatchObject({ method: "GET", path: `/events/areas/${area}/hours` });
  });
});

describe("refusals of the image and the hours reach the customer", () => {
  const REASONS = ["datei_fremd", "datei_nicht_fertig", "datei_privat", "datei_ordner", "datei_typ", "v4_stufe"];

  test("area_image_invalid: <grund> passes with its own sentence in both languages", () => {
    for (const reason of REASONS) {
      const detail = `area_image_invalid: ${reason}`;
      expect(publicReasonSentence("VALIDATION_FAILED", detail, "de"), detail).not.toBeNull();
      expect(publicReasonSentence("VALIDATION_FAILED", detail, "en"), detail).not.toBeNull();
      const answer = shown(createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail, request_id: "r", retryable: false }));
      expect(answer.detail).toBe(detail);
      expect(answer.message).toContain(publicReasonSentence("VALIDATION_FAILED", detail, "de")!);
    }
  });

  test("the service's 422 area_image_invalid arrives as its reason", async () => {
    const error = await updateRefused(422, "area_image_invalid: datei_privat");
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "area_image_invalid: datei_privat" });
  });

  test("an unknown reason is cut to the code, which has its own sentence", async () => {
    const error = await updateRefused(422, "area_image_invalid: datei_geheim");
    expect(error.detail).toBe("area_image_invalid");
    expect(publicReasonSentence("VALIDATION_FAILED", "area_image_invalid", "de")).not.toBeNull();
    expect(shown(error).detail).toBe("area_image_invalid");
  });

  test("503 design_check_unavailable on the image is the image check's own refusal, nothing written", async () => {
    const error = await updateRefused(503, "design_check_unavailable");
    expect(error).toMatchObject({ code: "CONFLICT", detail: "area_image_check_unavailable", nothing_written: true });
    const sentence = publicReasonSentence("CONFLICT", "area_image_check_unavailable", "de")!;
    expect(sentence).toContain("Bild");
    expect(sentence).not.toContain("Gerüst");
    const answer = shown(error);
    expect(answer.detail).toBe("area_image_check_unavailable");
    expect(answer.message).toContain(sentence);
  });

  test("422 area_hours_migrated arrives as the bare code with its sentence, without the area id", async () => {
    const error = await updateRefused(422, `area_hours_migrated: use PUT /events/areas/${area}/hours for the opening hours`);
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "area_hours_migrated" });
    const sentence = publicReasonSentence("VALIDATION_FAILED", "area_hours_migrated", "de")!;
    expect(sentence).toContain("hours_set");
    const answer = shown(error);
    expect(answer.detail).toBe("area_hours_migrated");
    expect(answer.message).not.toContain(area);
    // The raw service text never passes either, should it reach the error model unmapped.
    const raw = shown(createConnectorError({ code: "VALIDATION_FAILED", message: "x", detail: `area_hours_migrated: use PUT /events/areas/${area}/hours for the opening hours`, request_id: "r", retryable: false }));
    expect(raw.detail).toBe("area_hours_migrated");
  });
});
