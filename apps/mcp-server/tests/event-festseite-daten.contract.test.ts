// Jagabluat festival page on DEV (2026-12-09): the data the page shows must get in over the CLI.
// - cai.event.09: opening hours of an area went to /hours (homepage-datenanker v1.4.2 § 2); add,
//   update and bulk refuse opens_at/closes_at (event-area-bild-zeiten.contract.test.ts).
// - cai.event.13: time label, icon, image and flyer files and the reference of a programme item;
//   area_id on update. location was dropped: the event-service has no such field.
// - cai.event.22: theme_set sends the event-service's EventDesignThemeCreate (name, css_vars, …).
// - cai.event.36: the event's guest feed (moments) in the message-service: list, post, edit,
//   moderation, approve, reject; every operation is bound to an event of the selected club.
// - cai.event.04: the description of a festival day (a child event) goes over update as well.
import { describe, expect, test } from "bun:test";

import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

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
  // Until v1.4.2 add, update and bulk sent the old columns; the hours now go over hours_set.
  test("add, update and bulk no longer take opens_at and closes_at", () => {
    expect(parse(AREA, { operation: "add", event_id: event, area: { name: "Bar", is_public: true, ...hours } }).success).toBe(false);
    expect(parse(AREA, { operation: "update", area_id: area, changes: { opens_at: null, closes_at: hours.closes_at } }).success).toBe(false);
    expect(parse(AREA, { operation: "bulk", event_id: event, areas: [{ name: "Bar", ...hours }] }).success).toBe(false);
  });
  test("add without the hours sends the area with event and club", async () => {
    const { requests } = await run(AREA, { operation: "add", event_id: event, area: { name: "Bar", is_public: true } }, { "POST /events/areas/": { id: area } });
    expect(requests[0]).toMatchObject({ method: "POST", path: "/events/areas/", body: { name: "Bar", event_id: event, club_id: club } });
    expect(requests[0].body.opens_at).toBeUndefined();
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
      ["edit", "PATCH", "/feeds/items/{post_id}", "critical_write"],
      ["moderation", "GET", "/event-feed/{event_id}/moderation", "read"],
      ["approve", "POST", "/event-feed/posts/{post_id}/approve", "critical_write"],
      ["reject", "POST", "/event-feed/posts/{post_id}/reject", "reversible_write"],
      // guest-feed v2.1 § 1: leinwand and report_decide (tests in guest-feed-v21.contract.test.ts)
      ["leinwand", "POST", "/event-feed/posts/{post_id}/leinwand", "critical_write"],
      ["report_decide", "POST", "/event-feed/reports/{report_id}/entscheidung", "critical_write"],
    ];
    expect(Object.keys(ops).sort()).toEqual(expected.map(([name]) => name).sort());
    for (const [name, method, path, risk] of expected) {
      const operation = ops[name]!;
      expect(operation.risk_class).toBe(risk as never);
      expect(operation.backend_routes[0]).toMatchObject({ method: "GET", service: "event", normalized_path_template: "/events/{event_id}", purpose: "preflight" });
      expect(operation.backend_routes.at(-1)).toMatchObject({ method, service: "message", normalized_path_template: path });
    }
    expect(ops.moderation!.permission_policy.all_of).toEqual(["manage_events"]);
    // Editing is the planner's: manage_events in the event's club, the post checked against the event.
    expect(ops.edit!.permission_policy.all_of).toEqual(["manage_events"]);
    expect(ops.edit!.backend_routes[1]).toMatchObject({ method: "GET", service: "message", normalized_path_template: "/event-feed/{event_id}/moderation", purpose: "preflight" });
    for (const name of ["post", "edit", "approve", "reject", "leinwand", "report_decide"]) expect(ops[name]!.external_effect).toBe("comvenio_public");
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
      await expect(executeK8Operation(FEED, decision, input, context, client)).rejects.toMatchObject({ code: "NOT_FOUND", detail: "feed_post_unknown" });
      expect(requests.some((r) => r.method === "POST")).toBe(false);
    });
  }

  const PATCH_ITEM = `/feeds/items/${post}`;
  const editedItem = { id: post, title: null, body: "Treffpunkt Festbar.", hidden_by_admin: false, flagged_for_review: false, updated_at: "2027-06-13T11:00:00Z", created_by: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };

  test("edit checks the post against the event, sends only the changed fields and reports the moderation state", async () => {
    let reads = 0;
    const { result, requests } = await run(FEED, { operation: "edit", event_id: event, post_id: post, changes: { body: "  Treffpunkt Festbar.  " } }, {
      [`GET ${MODERATION}`]: [{ ...moderationItem, body: (reads++ === 0 ? "Treffpunkt Bierzelt." : "Treffpunkt Festbar."), moderation_status: "approved" }],
      [`PATCH ${PATCH_ITEM}`]: editedItem,
    });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${MODERATION}`, `PATCH ${PATCH_ITEM}`, `GET ${MODERATION}`]);
    expect(requests[1]).toMatchObject({ method: "PATCH", service: "message", path: PATCH_ITEM });
    expect(requests[1].body).toEqual({ body: "Treffpunkt Festbar." });
    expect(result).toMatchObject({ id: post, body: "Treffpunkt Festbar.", title: null, moderation_status: "approved", hidden_by_admin: false });
    // The author's account id stays in the service.
    expect(result.created_by).toBeUndefined();
  });

  test("edit sends a title, and an empty title clears it", async () => {
    const { requests } = await run(FEED, { operation: "edit", event_id: event, post_id: post, changes: { title: "Festzug", body: "Gleich geht's los." } }, {
      [`GET ${MODERATION}`]: [moderationItem], [`PATCH ${PATCH_ITEM}`]: { ...editedItem, title: "Festzug" },
    });
    expect(requests[1].body).toEqual({ title: "Festzug", body: "Gleich geht's los." });
    const cleared = await run(FEED, { operation: "edit", event_id: event, post_id: post, changes: { title: "" } }, {
      [`GET ${MODERATION}`]: [moderationItem], [`PATCH ${PATCH_ITEM}`]: { ...editedItem, title: "" },
    });
    expect(cleared.requests[1].body).toEqual({ title: "" });
  });

  test("edit when the state read after the write fails still answers, without a state", async () => {
    let reads = 0;
    const client = {
      request: async (r: any) => {
        if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: club, title: "Gründungsfest" };
        if (r.method === "GET" && r.path === MODERATION) {
          if (reads++ === 0) return [moderationItem];
          throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "x", request_id: "synthetic", retryable: true });
        }
        if (r.method === "PATCH" && r.path === PATCH_ITEM) return editedItem;
        throw new Error(`unexpected ${r.method} ${r.path}`);
      },
    } as unknown as Args[4];
    const input = K8_ACTION_SCHEMAS[FEED].input.parse({ club_id: club, operation: "edit", event_id: event, post_id: post, changes: { body: "Neu" } }) as Args[2];
    const result = await executeK8Operation(FEED, "edit", input, context, client) as any;
    expect(K8_ACTION_SCHEMAS[FEED].output.safeParse(result).success).toBe(true);
    expect(result).toMatchObject({ id: post, moderation_status: null });
  });

  test("edit needs a change, keeps the 500 characters and takes no other fields", () => {
    expect(parse(FEED, { operation: "edit", event_id: event, post_id: post, changes: {} }).success).toBe(false);
    expect(parse(FEED, { operation: "edit", event_id: event, post_id: post, changes: { body: "   " } }).success).toBe(false);
    expect(parse(FEED, { operation: "edit", event_id: event, post_id: post, changes: { body: "x".repeat(501) } }).success).toBe(false);
    expect(parse(FEED, { operation: "edit", event_id: event, post_id: post, changes: { title: "x".repeat(201) } }).success).toBe(false);
    for (const field of [{ hidden_by_admin: false }, { visibility: "public" }, { pinned_at: "2027-06-13T10:00:00Z" }, { image_file_id: file }]) {
      expect(parse(FEED, { operation: "edit", event_id: event, post_id: post, changes: { body: "Hallo", ...field } }).success).toBe(false);
    }
    expect(parse(FEED, { operation: "edit", post_id: post, changes: { body: "Hallo" } }).success).toBe(false);
  });

  test("edit of a post of another event changes nothing", async () => {
    const input = K8_ACTION_SCHEMAS[FEED].input.parse({ club_id: club, operation: "edit", event_id: event, post_id: post, changes: { body: "Hallo" } }) as Args[2];
    const { client, requests } = fakeClient({ [`GET ${MODERATION}`]: [] });
    await expect(executeK8Operation(FEED, "edit", input, context, client)).rejects.toMatchObject({ code: "NOT_FOUND", detail: "feed_post_unknown" });
    expect(requests.some((r) => r.method === "PATCH")).toBe(false);
  });

  test("edit on an event of another club never reaches the feed", async () => {
    const input = K8_ACTION_SCHEMAS[FEED].input.parse({ club_id: club, operation: "edit", event_id: event, post_id: post, changes: { body: "Hallo" } }) as Args[2];
    const { client, requests } = fakeClient({}, otherClub);
    await expect(executeK8Operation(FEED, "edit", input, context, client)).rejects.toMatchObject({ detail: "event_not_in_club" });
    expect(requests.every((r) => r.service !== "message")).toBe(true);
  });

  test("the service's 403 (someone else's or a hidden post) has its own reason and sentence", async () => {
    const client = {
      request: async (r: any) => {
        if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: club, title: "Gründungsfest" };
        if (r.method === "GET" && r.path === MODERATION) return [moderationItem];
        throw createConnectorError({ code: "PERMISSION_DENIED", message: "x", request_id: "synthetic", retryable: false });
      },
    } as unknown as Args[4];
    const input = K8_ACTION_SCHEMAS[FEED].input.parse({ club_id: club, operation: "edit", event_id: event, post_id: post, changes: { body: "Hallo" } }) as Args[2];
    await expect(executeK8Operation(FEED, "edit", input, context, client)).rejects.toMatchObject({ code: "PERMISSION_DENIED", detail: "feed_post_not_editable" });
    expect(publicReasonSentence("PERMISSION_DENIED", "feed_post_not_editable", "de")).toContain("nur, wer ihn geschrieben hat");
    expect(publicReasonSentence("PERMISSION_DENIED", "feed_post_not_editable", "en")).toContain("only by its author");
  });

  test("preview of edit names the change and the new check, not an approval", async () => {
    const definition = K8_ACTION_DEFINITIONS[FEED];
    const { client } = fakeClient({});
    const edited = await buildEventPreview(definition, definition.operations.edit!, { club_id: club, operation: "edit", event_id: event, post_id: post, changes: { body: "Treffpunkt Festbar." } }, context, client);
    expect(edited.subject).toBe("Gründungsfest");
    expect(edited.safe_summary).toContain("geändert");
    expect(edited.safe_summary).toContain("erneut geprüft");
    expect(edited.safe_summary).not.toContain("freigegeben und erscheint");
    expect(JSON.stringify(edited.effects)).toContain("feed_post_edited");
    // The summary is a fixed sentence: the new text itself is not repeated in it.
    expect(edited.safe_summary).not.toContain("Festbar");
  });

  test("the refusal has its fixed sentence", () => {
    expect(publicReasonSentence("NOT_FOUND", "feed_post_unknown", "de")).toContain("Beitrag gehört nicht zu diesem Event");
  });

  test("preview of post and approve names the public effect", async () => {
    const definition = K8_ACTION_DEFINITIONS[FEED];
    const { client } = fakeClient({});
    const posted = await buildEventPreview(definition, definition.operations.post!, { club_id: club, operation: "post", event_id: event, post: { body: "Hallo", as_club: true } }, context, client);
    expect(posted.subject).toBe("Gründungsfest");
    expect(posted.safe_summary).toContain("öffentlichen Eventseite");
    // approve reads the moderation list: the preview shows the post and binds its stand (guest-feed v2.1).
    const { client: reading } = fakeClient({ [`GET ${MODERATION}`]: [moderationItem], [`GET /events/areas/by-event/${event}`]: [] });
    const approved = await buildEventPreview(definition, definition.operations.approve!, { club_id: club, operation: "approve", event_id: event, post_id: post }, context, reading);
    expect(approved.safe_summary).toContain("freigegeben");
    const { client: foreign } = fakeClient({}, otherClub);
    await expect(buildEventPreview(definition, definition.operations.post!, { club_id: club, operation: "post", event_id: event, post: { body: "Hallo" } }, context, foreign)).rejects.toMatchObject({ detail: "event_not_in_club" });
  });
});

describe("cai.event.04: the description of a festival day", () => {
  const day = "88888888-8888-4888-8888-888888888888";
  test("update on a festival day sends only the description to PATCH /events/{day}", async () => {
    const requests: any[] = [];
    const client = {
      request: async (r: any) => {
        requests.push(r);
        if (r.method === "GET" && r.path === `/events/${day}`) return { id: day, club_id: club, parent_event_id: event, title: "Festtag Samstag" };
        if (r.method === "PATCH" && r.path === `/events/${day}`) return { id: day, club_id: club, parent_event_id: event, title: "Festtag Samstag", description: "Abends in der Festbar." };
        throw new Error(`unexpected ${r.method} ${r.path}`);
      },
    } as unknown as Args[4];
    const input = K8_ACTION_SCHEMAS["cai.event.04.update"].input.parse({ club_id: club, event_id: day, changes: { description: "Abends in der Festbar." } }) as Args[2];
    await executeK8Operation("cai.event.04.update", "update", input, context, client);
    const patch = requests.find((r) => r.method === "PATCH");
    expect(patch).toMatchObject({ service: "event", path: `/events/${day}`, body: { description: "Abends in der Festbar." } });
    expect(Object.keys(patch.body)).toEqual(["description"]);
  });
});
