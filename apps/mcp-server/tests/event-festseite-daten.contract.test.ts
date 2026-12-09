// Jagabluat festival page on DEV (2026-12-09): the data the page shows must get in over the CLI.
// - cai.event.09: opening hours of an area (opens_at, closes_at) on add, update and bulk.
// - cai.event.13: time label, icon, image and flyer files and the reference of a programme item;
//   area_id on update. location was dropped: the event-service has no such field.
// - cai.event.22: theme_set sends the event-service's EventDesignThemeCreate (name, css_vars, …).
// - cai.event.36: the event's guest feed (moments) in the message-service: list, post,
//   moderation, approve, reject; every operation is bound to an event of the selected club.
import { describe, expect, test } from "bun:test";

import { publicReasonSentence } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const event = "22222222-2222-4222-8222-222222222222";
const area = "33333333-3333-4333-8333-333333333333";
const item = "44444444-4444-4444-8444-444444444444";
const file = "55555555-5555-4555-8555-555555555555";
const post = "66666666-6666-4666-8666-666666666666";
const tournament = "77777777-7777-4777-8777-777777777777";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic" } as Args[3];

const AREA = "cai.event.09.area_list_add_show_update_delete_bulk_copy" as const;
const PROGRAM = "cai.event.13.program_list_add_update_delete_reorder" as const;
const DESIGN = "cai.event.22.design_theme_and_asset_workflows" as const;
const FEED = "cai.event.36.feed_list_post_moderation_approve_reject" as const;

function fakeClient(answers: Record<string, unknown>, eventClub = club) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: eventClub, title: "Gründungsfest" };
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}
const parse = (action: keyof typeof K8_ACTION_SCHEMAS, raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[action].input.safeParse({ club_id: club, ...raw });
async function run(action: Args[0], raw: Record<string, unknown>, answers: Record<string, unknown> = {}, eventClub = club) {
  const input = K8_ACTION_SCHEMAS[action].input.parse({ club_id: club, ...raw }) as Args[2];
  const { client, requests } = fakeClient(answers, eventClub);
  const result = await executeK8Operation(action, raw.operation as string, input, context, client);
  expect(K8_ACTION_SCHEMAS[action].output.safeParse(result).success).toBe(true);
  // The tests look at the call to the service, not at the club check before it.
  return { result: result as any, requests: requests.filter((r) => !(r.method === "GET" && r.path === `/events/${event}`)) };
}

describe("cai.event.09: opening hours of an area", () => {
  const hours = { opens_at: "2027-06-12T18:00:00+02:00", closes_at: "2027-06-13T02:00:00+02:00" };
  test("add sends opens_at and closes_at", async () => {
    const { requests } = await run(AREA, { operation: "add", event_id: event, area: { name: "Bar", is_public: true, ...hours } }, { "POST /events/areas/": { id: area } });
    expect(requests[0]).toMatchObject({ method: "POST", path: "/events/areas/", body: { name: "Bar", event_id: event, club_id: club, ...hours } });
  });
  test("update sends only the hours, null clears", async () => {
    const { requests } = await run(AREA, { operation: "update", area_id: area, changes: { opens_at: null, closes_at: hours.closes_at } }, { [`PATCH /events/areas/${area}`]: { id: area } });
    expect(requests[0].body).toEqual({ opens_at: null, closes_at: hours.closes_at });
  });
  test("bulk takes the hours per area", async () => {
    const { requests } = await run(AREA, { operation: "bulk", event_id: event, areas: [{ name: "Bar", ...hours }] }, { "POST /events/areas/bulk": [{ id: area }] });
    expect(requests[0].body.areas[0]).toMatchObject(hours);
  });
  test("a time without time zone is refused before any call", () => {
    expect(parse(AREA, { operation: "add", event_id: event, area: { name: "Bar", opens_at: "2027-06-12T18:00:00" } }).success).toBe(false);
  });
});

describe("cai.event.13: image, time label and reference of a programme item", () => {
  const fields = {
    time_label: "Sa ab 18 Uhr", icon: "Music", image_file_id: file, flyer_file_id: file,
    reference_type: "tournament", reference_id: tournament, reference_label: "Watten-Turnier", reference_url: "/t/watten",
  };
  test("add sends the new fields with area and club", async () => {
    const { requests } = await run(PROGRAM, { operation: "add", event_id: event, item: { area_id: area, title: "Festzug", ...fields } }, { [`POST /events/${event}/program-items`]: { id: item } });
    expect(requests[0]).toMatchObject({ method: "POST", path: `/events/${event}/program-items`, body: { area_id: area, club_id: club, title: "Festzug", ...fields } });
  });
  test("update sends the new fields and area_id", async () => {
    const { requests } = await run(PROGRAM, { operation: "update", item_id: item, changes: { area_id: area, image_file_id: null, time_label: "So 10 Uhr" } }, { [`PATCH /events/program-items/${item}`]: { id: item } });
    expect(requests[0].body).toEqual({ area_id: area, image_file_id: null, time_label: "So 10 Uhr" });
  });
  test("location, which the service does not know, is refused", () => {
    expect(parse(PROGRAM, { operation: "add", event_id: event, item: { area_id: area, title: "Festzug", location: "Dorfplatz" } }).success).toBe(false);
    expect(parse(PROGRAM, { operation: "update", item_id: item, changes: { location: "Dorfplatz" } }).success).toBe(false);
  });
  test("an image id that is no UUID is refused", () => {
    expect(parse(PROGRAM, { operation: "update", item_id: item, changes: { image_file_id: "bild.jpg" } }).success).toBe(false);
  });
});

describe("cai.event.22: theme_set sends EventDesignThemeCreate", () => {
  test("name, css_vars and mood_tags with event_id and club_id", async () => {
    const theme = { name: "Festdesign", css_vars: { primary: "#123456", font_heading: "Inter" }, mood_tags: ["festlich"] };
    const { requests } = await run(DESIGN, { operation: "theme_set", event_id: event, theme }, { [`PUT /events/${event}/design/theme`]: { id: item } });
    expect(requests[0]).toMatchObject({ method: "PUT", path: `/events/${event}/design/theme`, body: { ...theme, event_id: event, club_id: club } });
  });
  test("without name, or with the old fields, the body never leaves the connector", () => {
    expect(parse(DESIGN, { operation: "theme_set", event_id: event, theme: { css_vars: {} } }).success).toBe(false);
    expect(parse(DESIGN, { operation: "theme_set", event_id: event, theme: { name: "X", primary_color: "#123456" } }).success).toBe(false);
  });
  test("css_vars default to an empty set, at most four reference images", () => {
    const parsed = parse(DESIGN, { operation: "theme_set", event_id: event, theme: { name: "X" } });
    expect(parsed.success && (parsed.data as any).theme.css_vars).toEqual({});
    expect(parse(DESIGN, { operation: "theme_set", event_id: event, theme: { name: "X", reference_image_ids: [file, file, file, file, file] } }).success).toBe(false);
  });
});

describe("cai.event.36: guest feed (moments)", () => {
  const feedItem = {
    id: post, body: "Der Festzug ist gestartet!", author_name: "Trachtenverein", avatar_url: null, context_id: event, event_id: event,
    tournament_id: null, match_id: null, posted_as_club_id: club, image_url: null, media_type: "text", created_at: "2027-06-13T10:00:00Z", reaction_count: 2,
  };
  const moderationItem = {
    id: post, body: "Hallo", guest_name: "Gast Muster", author_name: "Gast Muster", posted_as_club_id: null, match_id: null, image_url: null,
    media_type: "text", moderation_status: "pending", hidden_by_admin: false, flagged_for_review: false, reported_count: 0,
    created_at: "2027-06-13T10:00:00Z", published_at: null,
  };
  const MODERATION = `/event-feed/${event}/moderation`;

  test("routes, risk and release", () => {
    const ops = K8_ACTION_DEFINITIONS[FEED].operations;
    const expected: Array<[string, string, string, string]> = [
      ["list", "GET", "/public/event-feed/{event_id}", "read"],
      ["post", "POST", "/public/event-feed/{event_id}/posts", "critical_write"],
      ["moderation", "GET", "/event-feed/{event_id}/moderation", "read"],
      ["approve", "POST", "/event-feed/posts/{post_id}/approve", "critical_write"],
      ["reject", "POST", "/event-feed/posts/{post_id}/reject", "reversible_write"],
    ];
    expect(Object.keys(ops).sort()).toEqual(expected.map(([name]) => name).sort());
    for (const [name, method, path, risk] of expected) {
      const operation = ops[name]!;
      expect(operation.risk_class).toBe(risk as never);
      expect(operation.backend_routes[0]).toMatchObject({ method: "GET", service: "event", normalized_path_template: "/events/{event_id}", purpose: "preflight" });
      expect(operation.backend_routes.at(-1)).toMatchObject({ method, service: "message", normalized_path_template: path });
    }
    expect(ops.moderation!.permission_policy.all_of).toEqual(["manage_events"]);
    for (const name of ["post", "approve", "reject"]) expect(ops[name]!.external_effect).toBe("comvenio_public");
    expect(availableIn(FEED, "development")).toBe(true);
    expect(availableIn(FEED, "production")).toBe(false);
  });

  test("list reads the public feed with limit and offset and keeps only the public fields", async () => {
    const { result, requests } = await run(FEED, { operation: "list", event_id: event }, { [`GET /public/event-feed/${event}`]: [feedItem] });
    expect(requests[0]).toMatchObject({ method: "GET", service: "message", path: `/public/event-feed/${event}`, query: { limit: "50", offset: "0" } });
    expect(result[0]).toEqual({
      id: post, body: feedItem.body, author_name: "Trachtenverein", avatar_url: null, event_id: event, posted_as_club_id: club,
      image_url: null, media_type: "text", created_at: feedItem.created_at, reaction_count: 2,
    });
  });

  test("post sends body and the club's byline; the answer says whether it waits", async () => {
    const { result, requests } = await run(FEED, { operation: "post", event_id: event, post: { body: "  Der Festzug ist gestartet!  " } }, {
      [`POST /public/event-feed/${event}/posts`]: { ...feedItem, moderation_status: "approved", awaiting_approval: false },
    });
    expect(requests[0]).toMatchObject({ method: "POST", service: "message", path: `/public/event-feed/${event}/posts` });
    expect(requests[0].body).toEqual({ body: "Der Festzug ist gestartet!", posted_as_club_id: club });
    expect(result).toMatchObject({ id: post, moderation_status: "approved", awaiting_approval: false });
  });

  test("post with an image and without the byline", async () => {
    const { requests } = await run(FEED, { operation: "post", event_id: event, post: { image_file_id: file, as_club: false } }, {
      [`POST /public/event-feed/${event}/posts`]: { ...feedItem, body: null, moderation_status: "pending", awaiting_approval: true },
    });
    expect(requests[0].body).toEqual({ image_file_id: file });
  });

  test("post needs text or image and keeps the service's 500 characters", () => {
    expect(parse(FEED, { operation: "post", event_id: event, post: {} }).success).toBe(false);
    expect(parse(FEED, { operation: "post", event_id: event, post: { body: "   " } }).success).toBe(false);
    expect(parse(FEED, { operation: "post", event_id: event, post: { body: "x".repeat(501) } }).success).toBe(false);
    expect(parse(FEED, { operation: "post", event_id: event, post: { body: "Hallo", guest_email: "a@b.de" } }).success).toBe(false);
  });

  test("an event of another club is refused before the feed is touched", async () => {
    const input = K8_ACTION_SCHEMAS[FEED].input.parse({ club_id: club, operation: "post", event_id: event, post: { body: "Hallo" } }) as Args[2];
    const { client, requests } = fakeClient({}, otherClub);
    await expect(executeK8Operation(FEED, "post", input, context, client)).rejects.toMatchObject({ detail: "event_not_in_club" });
    expect(requests.every((r) => r.service !== "message")).toBe(true);
  });

  test("moderation reads the whole feed and leaves out guest_name", async () => {
    const { result, requests } = await run(FEED, { operation: "moderation", event_id: event }, { [`GET ${MODERATION}`]: [moderationItem] });
    expect(requests[0]).toMatchObject({ method: "GET", service: "message", path: MODERATION, query: { include_published: "true", limit: "100", offset: "0" } });
    expect(result[0].guest_name).toBeUndefined();
    expect(result[0]).toMatchObject({ id: post, author_name: "Gast Muster", moderation_status: "pending" });
  });

  for (const decision of ["approve", "reject"] as const) {
    test(`${decision} checks that the post belongs to the event, then decides`, async () => {
      const { result, requests } = await run(FEED, { operation: decision, event_id: event, post_id: post }, {
        [`GET ${MODERATION}`]: [moderationItem],
        [`POST /event-feed/posts/${post}/${decision}`]: { ...moderationItem, moderation_status: decision === "approve" ? "approved" : "rejected" },
      });
      expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${MODERATION}`, `POST /event-feed/posts/${post}/${decision}`]);
      expect(requests[0].query).toMatchObject({ include_published: "true" });
      expect(result.moderation_status).toBe(decision === "approve" ? "approved" : "rejected");
    });

    test(`${decision} of a post of another event changes nothing`, async () => {
      const input = K8_ACTION_SCHEMAS[FEED].input.parse({ club_id: club, operation: decision, event_id: event, post_id: post }) as Args[2];
      const { client, requests } = fakeClient({ [`GET ${MODERATION}`]: [] });
      await expect(executeK8Operation(FEED, decision, input, context, client)).rejects.toMatchObject({ code: "NOT_FOUND", detail: "feed_post_not_in_event" });
      expect(requests.some((r) => r.method === "POST")).toBe(false);
    });
  }

  test("the refusal has its fixed sentence", () => {
    expect(publicReasonSentence("NOT_FOUND", "feed_post_not_in_event", "de")).toContain("Beitrag gehört nicht zu diesem Event");
  });

  test("preview of post and approve names the public effect", async () => {
    const definition = K8_ACTION_DEFINITIONS[FEED];
    const { client } = fakeClient({});
    const posted = await buildEventPreview(definition, definition.operations.post!, { club_id: club, operation: "post", event_id: event, post: { body: "Hallo", as_club: true } }, context, client);
    expect(posted.subject).toBe("Gründungsfest");
    expect(posted.safe_summary).toContain("öffentlichen Eventseite");
    const approved = await buildEventPreview(definition, definition.operations.approve!, { club_id: club, operation: "approve", event_id: event, post_id: post }, context, client);
    expect(approved.safe_summary).toContain("freigegeben");
    const { client: foreign } = fakeClient({}, otherClub);
    await expect(buildEventPreview(definition, definition.operations.post!, { club_id: club, operation: "post", event_id: event, post: { body: "Hallo" } }, context, foreign)).rejects.toMatchObject({ detail: "event_not_in_club" });
  });
});
