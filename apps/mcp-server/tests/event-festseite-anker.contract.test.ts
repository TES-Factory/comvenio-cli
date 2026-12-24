// Festival page anchors over the CLI (contract homepage-datenanker v1.3, accepted 2026-12-09; the
// services in dev: event-service #208, content-service #91, message-service #104, marketing-service #25).
// - cai.event.09: kurztext, symbol, sort_order of an area; opening hours per day (hours_show/hours_set).
// - cai.event.18: link_update (PATCH sponsor link, is_sponsored); is_sponsored on link_add.
// - cai.event.31: chronik in the festival profile, with the rule on persons in the preview.
// - cai.sponsor.03/04: public_description of a sponsor.
// - cai.event.37: image of a moment (guest-feed upload with ticket), a job, DEV only.
// - cai.event.38: the public anchor sources as a guest reads them, DEV only.
import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { ASYNC_JOB_RESULT_SCHEMA, createConnectorError, publicReasonSentence, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";

import { FILE_UPLOAD_ACTIONS, feedImageResult, formatFileUploadResult } from "../../../src/commands/action-file-upload.ts";
import { availableIn } from "../src/domain-runtime.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import type { JobExecutionContext } from "../src/jobs/executors.ts";
import { FEED_IMAGE_UPLOAD_EXECUTOR } from "../src/jobs/feed-image-upload-executor.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { countSlots } from "../src/tools/event-plan/scaffold-count.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { executeK13Operation } from "../src/tools/sponsor-marketing/handlers.ts";
import { K13_ACTION_SCHEMAS } from "../src/tools/sponsor-marketing/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const event = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const link = "44444444-4444-4444-8444-444444444444";
const file = "55555555-5555-4555-8555-555555555555";
const day = "66666666-6666-4666-8666-666666666666";
const news = "77777777-7777-4777-8777-777777777777";
const sponsor = "88888888-8888-4888-8888-888888888888";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];

const AREA = "cai.event.09.area_list_add_show_update_delete_bulk_copy" as const;
const SPONSOR_LINKS = "cai.event.18.sponsor_and_sponsor_program_workflows" as const;
const FESTIVAL = "cai.event.31.festival_kinds_profile_template_apply" as const;
const IMAGE = "cai.event.37.feed_image_upload" as const;
const ANCHOR = "cai.event.38.public_anchor_sources" as const;

function fakeClient(answers: Record<string, unknown>, eventClub = club) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: eventClub, title: "Gründungsfest" };
      if (r.method === "GET" && r.path === `/events/areas/${area}`) return { id: area, event_id: event, name: "Barzelt" };
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (action: keyof typeof K8_ACTION_SCHEMAS, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw });
const isPreflight = (r: any) => r.method === "GET" && (r.path === `/events/${event}` || r.path === `/events/areas/${area}`);
async function run(action: Args[0], raw: Record<string, unknown>, answers: Record<string, unknown> = {}, eventClub = club) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers, eventClub);
  const result = await executeK8Operation(action, raw.operation as string, input, context, client);
  // The tool set passes on only what the output schema allows (tool-sets.ts): test that answer.
  const parsed = K8_ACTION_SCHEMAS[action].output.safeParse(result);
  expect(parsed.success).toBe(true);
  return { result: parsed.data as any, requests: requests.filter((r) => !isPreflight(r)), all: requests };
}

describe("cai.event.09: anchor fields and opening hours of an area", () => {
  test("add, update and bulk send kurztext, symbol and sort_order", async () => {
    const fields = { kurztext: "Cocktails und Longdrinks", symbol: "bar", sort_order: 2 };
    const added = await run(AREA, { operation: "add", event_id: event, area: { name: "Barzelt", is_public: true, ...fields } }, { "POST /events/areas/": { id: area } });
    expect(added.requests[0].body).toMatchObject({ name: "Barzelt", ...fields });
    const updated = await run(AREA, { operation: "update", area_id: area, changes: { symbol: null, sort_order: 0 } }, { [`PATCH /events/areas/${area}`]: { id: area } });
    expect(updated.requests[0].body).toEqual({ symbol: null, sort_order: 0 });
    const bulk = await run(AREA, { operation: "bulk", event_id: event, areas: [{ name: "Barzelt", ...fields }] }, { "POST /events/areas/bulk": [{ id: area }] });
    expect(bulk.requests[0].body.areas[0]).toMatchObject(fields);
  });
  test("a symbol outside the catalogue and a kurztext over 80 characters are refused", () => {
    expect(parse(AREA, { operation: "update", area_id: area, changes: { symbol: "bier" } }).success).toBe(false);
    expect(parse(AREA, { operation: "update", area_id: area, changes: { kurztext: "x".repeat(81) } }).success).toBe(false);
    expect(parse(AREA, { operation: "update", area_id: area, changes: { sort_order: -1 } }).success).toBe(false);
  });
  test("hours routes, risk and the area read before them", () => {
    const ops = K8_ACTION_DEFINITIONS[AREA].operations;
    for (const [name, method] of [["hours_show", "GET"], ["hours_set", "PUT"]] as const) {
      expect(ops[name]!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template} ${r.purpose}`)).toEqual([
        "GET /events/areas/{area_id} preflight", "GET /events/{event_id} preflight", `${method} /events/areas/{area_id}/hours ${method === "GET" ? "read" : "mutation"}`,
      ]);
    }
    expect(ops.hours_set!.risk_class).toBe("reversible_write");
    expect(ops.hours_set!.external_effect).toBe("comvenio_public");
  });
  test("hours_set replaces the windows of the area", async () => {
    const hours = [
      { opens_at: "2027-06-18T20:00:00+02:00", closes_at: "2027-06-19T01:00:00+02:00" },
      { day: "2027-06-20", opens_at: "2027-06-20T18:00:00+02:00", closes_at: "2027-06-20T23:00:00+02:00", note: "Letzte Runde 22:30" },
    ];
    const stored = hours.map((h, i) => ({ id: `${i}aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`, area_id: area, day: h.day ?? "2027-06-18", note: null, ...h, created_by: "x" }));
    const { result, requests, all } = await run(AREA, { operation: "hours_set", area_id: area, hours }, { [`PUT /events/areas/${area}/hours`]: stored });
    expect(all.slice(0, 2).map((r) => r.path)).toEqual([`/events/areas/${area}`, `/events/${event}`]);
    expect(requests[0]).toMatchObject({ method: "PUT", service: "event", path: `/events/areas/${area}/hours`, body: { hours } });
    expect(result[1]).toEqual({ id: stored[1]!.id, area_id: area, day: "2027-06-20", opens_at: hours[1]!.opens_at, closes_at: hours[1]!.closes_at, note: "Letzte Runde 22:30" });
    expect(result[0].created_by).toBeUndefined();
  });
  test("an empty list removes all windows; more than 21, an end before the start or a long note are refused", async () => {
    const { requests } = await run(AREA, { operation: "hours_set", area_id: area, hours: [] }, { [`PUT /events/areas/${area}/hours`]: [] });
    expect(requests[0].body).toEqual({ hours: [] });
    const window = { opens_at: "2027-06-18T20:00:00+02:00", closes_at: "2027-06-19T01:00:00+02:00" };
    expect(parse(AREA, { operation: "hours_set", area_id: area, hours: Array.from({ length: 22 }, () => window) }).success).toBe(false);
    // An end before the start is refused by the handler before any request, with the service's own
    // reason hours_invalid: ende_vor_beginn (fest-planungswarnungen v1 § 8.5).
    const reversed = K8_ACTION_SCHEMAS[AREA].input.parse({ club_id: club, operation: "hours_set", area_id: area, hours: [{ opens_at: window.closes_at, closes_at: window.opens_at }] }) as Args[2];
    const refused = fakeClient({});
    await expect(executeK8Operation(AREA, "hours_set", reversed, context, refused.client)).rejects.toMatchObject({ code: "VALIDATION_FAILED", detail: "hours_invalid: ende_vor_beginn" });
    expect(refused.requests).toEqual([]);
    expect(parse(AREA, { operation: "hours_set", area_id: area, hours: [{ ...window, note: "x".repeat(121) }] }).success).toBe(false);
    expect(parse(AREA, { operation: "hours_set", area_id: area, hours: [{ ...window, hinweis: "x" }] }).success).toBe(false);
  });
  test("an area of another club's event is refused before the hours are touched", async () => {
    const input = K8_ACTION_SCHEMAS[AREA].input.parse({ club_id: club, operation: "hours_set", area_id: area, hours: [] }) as Args[2];
    const { client, requests } = fakeClient({}, otherClub);
    await expect(executeK8Operation(AREA, "hours_set", input, context, client)).rejects.toMatchObject({ detail: "event_not_in_club" });
    expect(requests.some((r) => r.path.endsWith("/hours"))).toBe(false);
  });
  test("hours_show reads the windows", async () => {
    const { requests } = await run(AREA, { operation: "hours_show", area_id: area }, { [`GET /events/areas/${area}/hours`]: [] });
    expect(requests[0]).toMatchObject({ method: "GET", path: `/events/areas/${area}/hours` });
  });
});

describe("cai.event.18: link_update and the advertising mark", () => {
  test("link_add sends is_sponsored", async () => {
    const { requests } = await run(SPONSOR_LINKS, { operation: "link_add", event_id: event, link: { advertiser_id: sponsor, tier: "partner", is_sponsored: true } }, { [`POST /events/${event}/sponsor-links`]: { id: link } });
    expect(requests[0].body).toMatchObject({ advertiser_id: sponsor, tier: "partner", is_sponsored: true, club_id: club });
  });
  test("link_update checks the link belongs to the event, then sends only the changes", async () => {
    const { requests } = await run(SPONSOR_LINKS, { operation: "link_update", event_id: event, link_id: link, changes: { tier: "partner", area_id: null, is_sponsored: true } }, {
      [`GET /events/${event}/sponsor-links`]: [{ id: link, advertiser_id: sponsor }],
      [`PATCH /events/sponsor-links/${link}`]: { id: link, tier: "partner", is_sponsored: true },
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /events/${event}/sponsor-links`, `PATCH /events/sponsor-links/${link}`]);
    expect(requests[1].body).toEqual({ tier: "partner", area_id: null, is_sponsored: true });
    const op = K8_ACTION_DEFINITIONS[SPONSOR_LINKS].operations.link_update!;
    expect(op.risk_class).toBe("reversible_write");
    expect(op.backend_routes.at(-1)).toMatchObject({ method: "PATCH", normalized_path_template: "/events/sponsor-links/{link_id}" });
  });
  test("a link of another event changes nothing", async () => {
    const input = K8_ACTION_SCHEMAS[SPONSOR_LINKS].input.parse({ club_id: club, operation: "link_update", event_id: event, link_id: link, changes: { sort_order: 1 } }) as Args[2];
    const { client, requests } = fakeClient({ [`GET /events/${event}/sponsor-links`]: [] });
    await expect(executeK8Operation(SPONSOR_LINKS, "link_update", input, context, client)).rejects.toMatchObject({ code: "NOT_FOUND", detail: "sponsor_link_not_in_event" });
    expect(requests.some((r) => r.method === "PATCH")).toBe(false);
    expect(publicReasonSentence("NOT_FOUND", "sponsor_link_not_in_event", "de")).toContain("Sponsor-Verknüpfung gehört nicht zu diesem Event");
  });
  test("an unknown tier, an unknown field or no change is refused", () => {
    expect(parse(SPONSOR_LINKS, { operation: "link_update", event_id: event, link_id: link, changes: { tier: "platin" } }).success).toBe(false);
    expect(parse(SPONSOR_LINKS, { operation: "link_update", event_id: event, link_id: link, changes: { gesponsert: true } }).success).toBe(false);
    expect(parse(SPONSOR_LINKS, { operation: "link_update", event_id: event, link_id: link, changes: {} }).success).toBe(false);
  });
});

describe("cai.event.31: chronicle in the festival profile", () => {
  const profile = { festival_kind: "founding_anniversary", chronik: [{ jahr: 1977, titel: "Gründung", text: "Im Gasthaus gegründet." }, { jahr: 2002, titel: "Erstes Waldfest", text: null }] };
  test("profile_set sends the chronicle; left out, the field is not sent", async () => {
    const answers = { [`PUT /events/${event}/festival-profile`]: { id: file, event_id: event, festival_kind: "founding_anniversary", chronik: profile.chronik } };
    const { requests } = await run(FESTIVAL, { operation: "profile_set", event_id: event, profile }, answers);
    expect(requests[0].body.chronik).toEqual(profile.chronik);
    const without = await run(FESTIVAL, { operation: "profile_set", event_id: event, profile: { festival_kind: "founding_anniversary" } }, answers);
    expect("chronik" in without.requests[0].body).toBe(false);
  });
  test("more than 30 entries, a long title or an unknown field are refused", () => {
    const entry = { jahr: 1977, titel: "Gründung" };
    expect(parse(FESTIVAL, { operation: "profile_set", event_id: event, profile: { festival_kind: "founding_anniversary", chronik: Array.from({ length: 31 }, () => entry) } }).success).toBe(false);
    expect(parse(FESTIVAL, { operation: "profile_set", event_id: event, profile: { festival_kind: "founding_anniversary", chronik: [{ jahr: 1977, titel: "x".repeat(81) }] } }).success).toBe(false);
    expect(parse(FESTIVAL, { operation: "profile_set", event_id: event, profile: { festival_kind: "founding_anniversary", chronik: [{ ...entry, foto: file }] } }).success).toBe(false);
    expect(parse(FESTIVAL, { operation: "profile_set", event_id: event, profile: { festival_kind: "founding_anniversary", chronik: [{ jahr: 77, titel: "Gründung" }] } }).success).toBe(false);
  });
  test("the preview states the rule on persons", async () => {
    const definition = K8_ACTION_DEFINITIONS[FESTIVAL];
    const { client } = fakeClient({});
    const preview = await buildEventPreview(definition, definition.operations.profile_set!, { club_id: club, operation: "profile_set", event_id: event, profile }, context, client);
    expect(preview.safe_summary).toContain("Chronik (2 Einträge)");
    expect(preview.safe_summary).toContain("keine Namen, Fotos oder sonstigen Angaben zu Personen ohne deren Einwilligung");
    expect(preview.effects).toContainEqual({ type: "chronicle", entries: 2 });
  });
});

describe("cai.sponsor.03/04: public description of a sponsor", () => {
  const k13 = (actionId: "cai.sponsor.03.add" | "cai.sponsor.04.update", raw: Record<string, unknown>) =>
    K13_ACTION_SCHEMAS[actionId].input.safeParse({ club_id: club, ...raw });
  test("add and update send public_description and read it back", async () => {
    const calls: ComvenioApiRequest[] = [];
    const answer = { id: sponsor, club_id: club, company_name: "Erl-Bräu", public_description: "Brauerei aus Geiselhöring" };
    const client = { timeout_ms: 15_000, async request<T extends JsonValue>(r: ComvenioApiRequest): Promise<T> { calls.push(r); return answer as unknown as T; } } as ComvenioApiClient;
    const addInput = K13_ACTION_SCHEMAS["cai.sponsor.03.add"].input.parse({ club_id: club, department_id: file, company_name: "Erl-Bräu", contact_email: "info@example.org", public_description: "Brauerei aus Geiselhöring" });
    const added = await executeK13Operation("cai.sponsor.03.add", "add", addInput as JsonValue, context as RequestContext, client) as Record<string, JsonValue>;
    expect(calls[0]!.body).toMatchObject({ public_description: "Brauerei aus Geiselhöring" });
    expect(added.public_description).toBe("Brauerei aus Geiselhöring");
    const updateInput = K13_ACTION_SCHEMAS["cai.sponsor.04.update"].input.parse({ club_id: club, operation: "update", sponsor_id: sponsor, changes: { public_description: null } });
    await executeK13Operation("cai.sponsor.04.update", "update", updateInput as JsonValue, context as RequestContext, client);
    expect(calls.at(-1)!.body).toEqual({ public_description: null });
  });
  test("more than 120 characters, a line break or angle brackets are refused", () => {
    expect(k13("cai.sponsor.04.update", { operation: "update", sponsor_id: sponsor, changes: { public_description: "x".repeat(121) } }).success).toBe(false);
    expect(k13("cai.sponsor.04.update", { operation: "update", sponsor_id: sponsor, changes: { public_description: "Zeile\nZwei" } }).success).toBe(false);
    expect(k13("cai.sponsor.04.update", { operation: "update", sponsor_id: sponsor, changes: { public_description: "<b>fett</b>" } }).success).toBe(false);
  });
});

describe("cai.event.38: public anchor sources", () => {
  test("routes, read only, DEV only", () => {
    const ops = K8_ACTION_DEFINITIONS[ANCHOR].operations;
    const expected: Array<[string, string, string]> = [
      ["areas", "event", "/public/events/{event_id}/areas"],
      ["area", "event", "/public/events/{event_id}/areas/{area_id}"],
      ["area_hours", "event", "/public/events/{event_id}/areas/{area_id}/hours"],
      ["program", "event", "/public/events/{event_id}/program-items"],
      ["sponsor_links", "event", "/public/events/{event_id}/sponsor-links"],
      ["festival_days", "event", "/public/events/{event_id}/children"],
      ["festival", "event", "/public/events/{event_id}/festival"],
      ["news", "content", "/public/events/{event_id}/news"],
      ["news_article", "content", "/public/events/{event_id}/news/{news_id}"],
      ["moments", "message", "/public/event-feed/{event_id}/anker"],
      // Saalplanung (lageplan-3d v2 § 4.4): the public cards with age_group, deposit, sold_out.
      ["menus", "supply", "/menu/events/{event_id}/public-menus"],
      // event-live-status v1 § 5: the live status the page reads (cli-luecken-fest B-20).
      ["live", "event", "/public/events/{event_id}/live"],
      // event-seite-geruest v5 § 1: the areas open on one festival day.
      ["festival_day_areas", "event", "/public/events/{event_id}/festtag-bereiche"],
    ];
    expect(Object.keys(ops).sort()).toEqual(expected.map(([name]) => name).sort());
    for (const [name, service, path] of expected) {
      expect(ops[name]!.risk_class).toBe("read");
      expect(ops[name]!.backend_routes[0]).toMatchObject({ normalized_path_template: "/events/{event_id}", purpose: "preflight" });
      expect(ops[name]!.backend_routes.at(-1)).toMatchObject({ method: "GET", service, normalized_path_template: path });
    }
    expect(availableIn(ANCHOR, "development")).toBe(true);
    expect(availableIn(ANCHOR, "production")).toBe(false);
  });
  test("the filters of the page go into the query", async () => {
    // The programme of a festival day is read under the day's id, as the page does (cli-luecken-fest B-16).
    const program = await run(ANCHOR, { operation: "program", event_id: event, area_id: area, day_event_id: day }, {
      [`GET /public/events/${event}/children`]: [{ id: day, title: "Freitag", start_time: "2027-06-18T18:00:00+02:00" }],
      [`GET /public/events/${day}/program-items`]: [],
    });
    expect(program.requests[1]).toMatchObject({ service: "event", path: `/public/events/${day}/program-items`, query: { area_id: area } });
    const areas = await run(ANCHOR, { operation: "areas", event_id: event, kategorie: ["bar", "food"] }, { [`GET /public/events/${event}/areas`]: [] });
    expect(areas.requests[0].query).toEqual({ area_category: ["bar", "food"] });
    const partners = await run(ANCHOR, { operation: "sponsor_links", event_id: event, area_id: area }, { [`GET /public/events/${event}/sponsor-links`]: [] });
    expect(partners.requests[0].query).toEqual({ area_id: area });
    const newsList = await run(ANCHOR, { operation: "news", event_id: event, angepinnt_nur: true }, { [`GET /public/events/${event}/news`]: [] });
    expect(newsList.requests[0]).toMatchObject({ service: "content", query: { limit: "12", pinned_only: "true" } });
    const article = await run(ANCHOR, { operation: "news_article", event_id: event, news_id: news }, { [`GET /public/events/${event}/news/${news}`]: { id: news, club_id: club, title: "Festzeltbetrieb", is_pinned: false, content: "<p>Ab 18 Uhr</p>", author_id: sponsor } });
    expect(article.requests[0].service).toBe("content");
    expect(article.result).toMatchObject({ quelle: "news_article", item: { id: news, title: "Festzeltbetrieb" } });
    expect(article.result.item.author_id).toBeUndefined();
    const moments = await run(ANCHOR, { operation: "moments", event_id: event, nur_bilder: true, day_event_id: day }, { [`GET /public/event-feed/${event}/anker`]: [] });
    expect(moments.requests[0]).toMatchObject({ service: "message", query: { limit: "12", nur_bilder: "true", day_event_id: day } });
    const hours = await run(ANCHOR, { operation: "area_hours", event_id: event, area_id: area }, { [`GET /public/events/${event}/areas/${area}/hours`]: [] });
    expect(hours.requests[0].path).toBe(`/public/events/${event}/areas/${area}/hours`);
  });
  test("moments name every field outside the allowed five, so a name or a profile picture shows", async () => {
    const clean = { id: news, body: "Prost!", image_path: `/public/event-feed/${event}/anker/${news}/image`, published_at: "2027-06-18T20:00:00Z", club_name: null };
    const ok = await run(ANCHOR, { operation: "moments", event_id: event }, { [`GET /public/event-feed/${event}/anker`]: [clean] });
    expect(ok.result).toEqual({ quelle: "moments", items: [clean], unexpected_fields: [] });
    const leaking = await run(ANCHOR, { operation: "moments", event_id: event }, { [`GET /public/event-feed/${event}/anker`]: [{ ...clean, author_name: "Max", avatar_url: "https://x" }] });
    expect(leaking.result.unexpected_fields).toEqual(["author_name", "avatar_url"]);
    expect(leaking.result.items[0].author_name).toBeUndefined();
  });
  test("a program item leaves out the responsible member", async () => {
    const item = { id: news, event_id: event, area_id: area, title: "Trio Voigas", time_label: "21 Uhr", sort_order: 1, responsible_member_id: sponsor, created_by: null };
    const { result } = await run(ANCHOR, { operation: "program", event_id: event }, { [`GET /public/events/${event}/children`]: [], [`GET /public/events/${event}/program-items`]: [item] });
    expect(result.items[0]).toEqual({ id: news, event_id: event, area_id: area, title: "Trio Voigas", time_label: "21 Uhr", sort_order: 1 });
  });
  test("an event-wide program item without area passes the answer check", async () => {
    // event-service PR #223: items at the hidden default area leave with area_id null.
    const item = { id: news, event_id: event, area_id: null, title: "Festzug", time_label: "9 Uhr", sort_order: 0 };
    const { result } = await run(ANCHOR, { operation: "program", event_id: event }, { [`GET /public/events/${event}/children`]: [], [`GET /public/events/${event}/program-items`]: [item] });
    expect(result.items[0]).toEqual(item);
    expect(K8_ACTION_SCHEMAS[ANCHOR].output.safeParse(result).success).toBe(true);
  });
  test("an event of another club is refused before a public route is read", async () => {
    const input = K8_ACTION_SCHEMAS[ANCHOR].input.parse({ club_id: club, operation: "moments", event_id: event }) as Args[2];
    const { client, requests } = fakeClient({}, otherClub);
    await expect(executeK8Operation(ANCHOR, "moments", input, context, client)).rejects.toMatchObject({ detail: "event_not_in_club" });
    expect(requests.every((r) => r.service !== "message")).toBe(true);
  });
  test("unknown filters are refused", () => {
    expect(parse(ANCHOR, { operation: "areas", event_id: event, kategorie: ["kirche"] }).success).toBe(false);
    expect(parse(ANCHOR, { operation: "festival_days", event_id: event, area_id: area }).success).toBe(false);
    expect(parse(ANCHOR, { operation: "moments", event_id: event, limit: 25 }).success).toBe(false);
  });
});

describe("cai.event.37: image of a moment", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const pngSha = createHash("sha256").update(png).digest("hex");
  const uploadId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const sourceFileId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const storedFileId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const jobContext: RequestContext = {
    request_id: "77777777-7777-4777-8777-777777777771", surface: "mcp", provider: "anthropic", subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    oauth_grant_id: "88888888-8888-4888-8888-888888888881", club_id: club, department_id: null, scopes: ["event.write", "files.import", "files.write"],
    capability_version: "test-1", locale: "de-DE", timezone: "Europe/Berlin",
  };
  const input = { club_id: club, event_id: event, source_file_id: sourceFileId, filename: "festzelt.png", content_type: "image/png", expected_size: png.byteLength };

  function harness(options: { eventClub?: string; purpose?: string; ticketFails?: boolean } = {}) {
    const calls: ComvenioApiRequest[] = [];
    let consumed = 0;
    const api: ComvenioApiClient = {
      timeout_ms: 15_000,
      async request<T extends JsonValue>(r: ComvenioApiRequest): Promise<T> {
        calls.push(r);
        if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: options.eventClub ?? club } as unknown as T;
        if (r.path === `/public/event-feed/${event}/upload-ticket`) {
          if (options.ticketFails) throw new Error("Event not found");
          return { ticket: "eyJhIjoxfQ.c2ln", expires_at: "2027-06-18T20:15:00Z" } as unknown as T;
        }
        if (r.path === `/public/event-feed/${event}/upload`) return { file_id: storedFileId, url: "https://s3.test/x", status: "ready" } as unknown as T;
        throw new Error(`unexpected ${r.method} ${r.path}`);
      },
    };
    const job = {
      record: { handle: { club_id: club } },
      envelope: { input, context: jobContext },
      async freshActor() { return api; },
      files: { async consumeCleanUpload() { consumed += 1; return { object_key: "mcp-clean/x", size_bytes: png.byteLength, sha256: pngSha }; } },
      file_metadata: { async getFile() { return { upload_id: uploadId, club_id: club, purpose: options.purpose ?? "event_asset", mime_type: "image/png", size_bytes: png.byteLength }; } },
      objects: { async createPresignedDownload() { return { url: "https://quarantine.test/get/x", expires_at: "2027-06-18T20:05:00Z" }; } },
      fetch: async () => new Response(png, { status: 200 }),
      async reportProgress() {},
    } as unknown as JobExecutionContext;
    return { job, calls, consumed: () => consumed };
  }

  test("a job with the event and file scopes, DEV only, and --file in the CLI", () => {
    const operation = K8_ACTION_DEFINITIONS[IMAGE].operations.upload!;
    expect(operation.execution_gate).toBe("job");
    expect([...operation.required_scopes].sort()).toEqual(["event.write", "files.import", "files.write"]);
    expect(operation.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template}`)).toEqual([
      "GET event /events/{event_id}", "POST message /public/event-feed/{event_id}/upload-ticket", "POST content /public/event-feed/{event_id}/upload",
    ]);
    expect(availableIn(IMAGE, "development")).toBe(true);
    expect(availableIn(IMAGE, "production")).toBe(false);
    expect(FILE_UPLOAD_ACTIONS[IMAGE]).toMatchObject({ purpose: "event_asset", max_bytes: 10 * 1024 * 1024 });
  });

  test("reads the event, asks for the ticket, then consumes the file and uploads it with the ticket", async () => {
    const h = harness();
    const output = await FEED_IMAGE_UPLOAD_EXECUTOR.execute(h.job);
    expect(h.calls.map((c) => `${c.method} ${c.service} ${c.path}`)).toEqual([
      `GET event /events/${event}`, `POST message /public/event-feed/${event}/upload-ticket`, `POST content /public/event-feed/${event}/upload`,
    ]);
    expect(h.consumed()).toBe(1);
    const upload = h.calls[2]!;
    expect(upload.guest_upload_ticket).toBe("eyJhIjoxfQ.c2ln");
    expect(upload.form).toBeInstanceOf(FormData);
    expect((upload.form!.get("file") as File).type).toBe("image/png");
    expect(h.calls.slice(1).map((c) => c.redirect)).toEqual(["manual", "manual"]);
    const result = FEED_IMAGE_UPLOAD_EXECUTOR.projectResult!(output);
    expect(result).toEqual({ kind: "feed_image", event_id: event, file_id: storedFileId, size_bytes: png.byteLength });
    expect(ASYNC_JOB_RESULT_SCHEMA.safeParse(result).success).toBe(true);
    expect(feedImageResult({ result }) as unknown).toEqual(result);
    expect(formatFileUploadResult({ action_id: IMAGE, file: { filename: "festzelt.png" }, job: {}, result, idempotency_key: "k" }))
      .toContain(`Datei-ID ${storedFileId}; innerhalb von 60 Minuten mit cai.event.36 post`);
  });

  test("an event of another club, a refused ticket or another upload purpose consume nothing", async () => {
    const foreign = harness({ eventClub: otherClub });
    await expect(FEED_IMAGE_UPLOAD_EXECUTOR.execute(foreign.job)).rejects.toMatchObject({ detail: "event_not_in_club" });
    expect(foreign.consumed()).toBe(0);
    const refused = harness({ ticketFails: true });
    await expect(FEED_IMAGE_UPLOAD_EXECUTOR.execute(refused.job)).rejects.toThrow();
    expect(refused.consumed()).toBe(0);
    const purpose = harness({ purpose: "finance_receipt" });
    await expect(FEED_IMAGE_UPLOAD_EXECUTOR.execute(purpose.job)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(purpose.consumed()).toBe(0);
  });

  test("only JPEG, PNG, WebP and GIF up to 10 MB", () => {
    const schema = K8_ACTION_SCHEMAS[IMAGE].input;
    expect(schema.safeParse(input).success).toBe(true);
    expect(schema.safeParse({ ...input, content_type: "image/svg+xml" }).success).toBe(false);
    expect(schema.safeParse({ ...input, expected_size: 10 * 1024 * 1024 + 1 }).success).toBe(false);
  });
});

describe("cai.event.35: data anchors of homepage-datenanker v1.3 in the skeleton", () => {
  const SCAFFOLD = "cai.event.35.page_scaffold" as const;
  const slotsWith = (config: Record<string, unknown>) => ({ operation: "preview", event_id: event, html: '<div data-slot="a"></div>', css: "", slots: { a: { kind: "data", config } } });
  test("every new source of the event register is a valid data slot", () => {
    const sources: Array<[string, Record<string, unknown>]> = [
      ["area", { area_id: area }], ["area_zeiten", { area_id: area, limit: 7 }], ["area_programm", { area_id: area, day_event_id: day }],
      ["area_partner", { area_id: area, limit: 2 }], ["news", { limit: 3, angepinnt_nur: false }], ["news_artikel", {}],
      ["festtage", { limit: 7 }], ["momente", { limit: 12, nur_bilder: true, day_event_id: day }], ["chronik", { limit: 10 }],
      ["program", { day_event_id: day, area_id: area, limit: 1 }],
    ];
    for (const [source, filters] of sources) {
      expect(parse(SCAFFOLD, slotsWith({ source, ...filters })).success).toBe(true);
    }
  });
  test("v1.4 § 4.8: the table plan days of an area are a valid data slot", () => {
    expect(parse(SCAFFOLD, slotsWith({ source: "area_tischplan_tage", area_id: area })).success).toBe(true);
  });
  test("a source outside the register is refused before the call", () => {
    expect(parse(SCAFFOLD, slotsWith({ source: "gaeste" })).success).toBe(false);
  });
});

// Contract event-seite-geruest v5.8 § 3 and § 7 (accepted 2026-12-13, DEV only): the day choice
// block event.tagwahl and the day marks data-cv-tag="wort|titel", data-cv-tag-link and
// data-cv-alle-tage, valid only in the template bereich. Reading (verbindlich): the slot is
// {"kind":"event.tagwahl"} like event.hier (v5), there is no slot kind "block". The CLI checks the
// form; the place (template bereich), the mark values and the count are the club-service's
// (§ 3.4), and its fixed words reach the caller unchanged.
describe("cai.event.35: day choice event.tagwahl and day marks (event-seite-geruest v5.8 § 3, § 7)", () => {
  const SCAFFOLD = "cai.event.35.page_scaffold" as const;
  const ROW = "abababab-abab-4bab-8bab-abababababab";
  const BEREICH = [
    '<main><h1 data-slot="titel"></h1></main>',
    '<section data-cv-vorlage="bereich" aria-label="Bereich">',
    '<div data-slot="b-tage"></div>',
    '<header data-slot="b-kopf"><a data-cv-tag-link></a> / <span data-field="name"></span><p data-cv-tag="titel"></p></header>',
    '<div data-slot="b-zeiten-t"></div>',
    "</section>",
  ].join("");
  const BEREICH_SLOTS = {
    titel: { kind: "heading", config: { text: "Gründungsfest" } },
    "b-tage": { kind: "event.tagwahl" },
    "b-kopf": { kind: "data", config: { source: "area" } },
    "b-zeiten-t": { kind: "text", config: { content: 'Geöffnet <span data-cv-tag="wort"></span> <a data-cv-alle-tage></a>' } },
  };
  const setBase = { operation: "set", event_id: event, mode: "scaffold", html: BEREICH, slots: BEREICH_SLOTS, expected_etag: `${ROW}:4` };
  const previewBase = { operation: "preview", event_id: event, html: BEREICH, slots: BEREICH_SLOTS };

  test("the block passes the input check in the template bereich (set and preview, map and list form)", () => {
    expect(parse(SCAFFOLD, setBase).success).toBe(true);
    expect(parse(SCAFFOLD, previewBase).success).toBe(true);
    const list = Object.entries(BEREICH_SLOTS).map(([name, slot]) => ({ name, ...slot }));
    expect(parse(SCAFFOLD, { ...setBase, slots: list }).success).toBe(true);
    expect(parse(SCAFFOLD, { ...previewBase, slots: list, phase: "LIVE" }).success).toBe(true);
  });
  test("its config is the one of event.hier: only title, at most 80 characters", () => {
    const withConfig = (config: unknown) => parse(SCAFFOLD, { ...setBase, slots: { ...BEREICH_SLOTS, "b-tage": { kind: "event.tagwahl", config } } }).success;
    expect(withConfig(null)).toBe(true);
    expect(withConfig({})).toBe(true);
    expect(withConfig({ title: "Tage" })).toBe(true);
    expect(withConfig({ title: "x".repeat(81) })).toBe(false);
    expect(withConfig({ area_id: area })).toBe(false);
    expect(withConfig({ block: "event.tagwahl" })).toBe(false);
  });
  test("there is no slot kind block, and look-alikes stay unknown", () => {
    for (const slot of [{ kind: "block", config: { block: "event.tagwahl" } }, { kind: "event.tagwahl_x" }, { kind: "event.tageswahl" }, { kind: "tagwahl" }]) {
      expect(parse(SCAFFOLD, { ...setBase, slots: { ...BEREICH_SLOTS, "b-tage": slot } }).success, JSON.stringify(slot)).toBe(false);
    }
  });
  test("the block has no place in the header", () => {
    const header = { html: '<nav data-slot="nav"><a data-nav-link="verein"></a></nav><div data-slot="t"></div>', slots: { nav: { kind: "nav" }, t: { kind: "event.tagwahl" } } };
    expect(parse(SCAFFOLD, { ...setBase, header }).success).toBe(false);
  });
  test("the block counts as a slot of the template bereich (count rule v4 § 7 unchanged)", () => {
    const counted = countSlots(BEREICH, BEREICH_SLOTS);
    expect(counted.main).toEqual(["titel"]);
    expect(counted.parts.find((part) => part.kind === "vorlage" && part.name === "bereich")?.keys).toEqual(["b-tage", "b-kopf", "b-zeiten-t"]);
    expect(counted.total).toBe(4);
  });
  test("set and preview send the block and the marks as written", async () => {
    const stored = { id: ROW, event_id: event, mode: "scaffold", html: BEREICH, css: "", slots: { ...BEREICH_SLOTS, "b-tage": { kind: "event.tagwahl", config: {} } }, rules_version: 2, version: 5, warnings: [] };
    const set = await run(SCAFFOLD, setBase, { [`PUT /events/${event}/page-scaffold`]: stored });
    expect(set.requests.at(-1).body.slots["b-tage"]).toEqual({ kind: "event.tagwahl" });
    expect(set.requests.at(-1).body.html).toBe(BEREICH);
    const preview = await run(SCAFFOLD, previewBase, { [`POST /events/${event}/page-scaffold/preview`]: { preview_id: file, expires_at: null, url: null } });
    expect(preview.requests.at(-1).body.slots["b-tage"]).toEqual({ kind: "event.tagwahl" });
  });

  // The club-service refuses (§ 3.4); the answer is mocked like in the other contract tests.
  const OUTSIDE = '<main><h1 data-slot="titel"></h1><p data-cv-tag="wort"></p><a data-cv-alle-tage></a></main>';
  const REFUSALS: Array<[string, Record<string, unknown>, string]> = [
    ["the block outside the template bereich", { html: '<main><h1 data-slot="titel"></h1><div data-slot="b-tage"></div></main>', slots: { titel: BEREICH_SLOTS.titel, "b-tage": { kind: "event.tagwahl" } } }, "vokabular_kontext"],
    ["a day mark outside the template bereich", { html: OUTSIDE, slots: { titel: BEREICH_SLOTS.titel } }, "vokabular_attribut"],
    ["data-cv-tag with another value", { html: BEREICH.replace('data-cv-tag="titel"', 'data-cv-tag="datum"') }, "vokabular_attribut"],
    ["two event.tagwahl in one template", { html: BEREICH.replace('<div data-slot="b-zeiten-t"></div>', '<div data-slot="b-zeiten-t"></div><div data-slot="b-tage-2"></div>'), slots: { ...BEREICH_SLOTS, "b-tage-2": { kind: "event.tagwahl" } } }, "vokabular_anzahl"],
  ];
  const refusingClient = (detail: string) => {
    const requests: any[] = [];
    const client = {
      request: async (r: any) => {
        requests.push(r);
        if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: club, title: "Gründungsfest" };
        throw createConnectorError({ code: "VALIDATION_FAILED", message: "Das Gerüst ist ungültig.", detail, request_id: "r", retryable: false });
      },
    } as unknown as Args[4];
    return { client, requests };
  };
  const rc = (): RequestContext => ({
    request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
    subject_id: "44444444-4444-4444-8444-444444444444", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
  });
  for (const [name, change, word] of REFUSALS) {
    for (const base of [setBase, previewBase]) {
      test(`${name}: the CLI sends it, the club-service's ${word} reaches the caller unchanged (${base.operation})`, async () => {
        const raw = { ...base, ...change };
        expect(parse(SCAFFOLD, raw).success).toBe(true);
        const detail = `scaffold_invalid: ${word}`;
        const { client, requests } = refusingClient(detail);
        const input = K8_ACTION_SCHEMAS[SCAFFOLD].input.parse({ club_id: club, ...raw }) as Args[2];
        let thrown: unknown;
        try {
          await executeK8Operation(SCAFFOLD, base.operation, input, context, client);
        } catch (error) {
          thrown = error;
        }
        expect(requests.some((r) => r.method !== "GET")).toBe(true);
        expect((thrown as { code?: string }).code).toBe("VALIDATION_FAILED");
        expect((thrown as { detail?: string }).detail).toBe(detail);
        const shown = publicToolError(rc(), "https://mcp.comvenio.app", thrown as any, "write", SCAFFOLD).structuredContent as { detail?: string };
        expect(shown.detail).toBe(detail);
      });
    }
  }
});
