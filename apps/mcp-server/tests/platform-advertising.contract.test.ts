// Contract advertising-portal v2 (accepted 2026-12-24), party comvenio-cli; feature 2026-12-24-1/S8, criterion K13:
// a firm reads its advertising accounts, the packages, its campaigns and bookings, creates and changes campaign and
// creative, submits, pauses, resumes, cancels an offer and asks for a new one. Nothing Comvenio does itself (verify,
// review, offer, payment, activation, refund, figures) has an action.
// The marketing-service is built in parallel: every answer here is a sample of the contract's forms (§ 3 to § 6),
// served through the real API client, so the refusals pass the real error reading. Synthetic values only.
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { CapabilitySnapshot } from "@comvenio/auth";
import { createComvenioApiClient } from "@comvenio/comvenio-client";
import { isConnectorError, publicReasonSentence, type RequestContext } from "@comvenio/connector-contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";

import { DEVELOPMENT_RELEASED_ACTION_IDS } from "../src/development-only.ts";
import { availableIn, domainToolName, fullDomainReviewToolSummaries } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { createRuntimeServer, publishedRuntimeToolNames } from "../src/runtime-tools.ts";
import { ADVERTISING_CATEGORIES } from "../src/tools/identity-club-member-team-role/advertising.ts";
import { K7_ACTION_DEFINITIONS, K7_ACTION_IDS, K7_ACTION_SCHEMAS, createK7ToolSets } from "../src/tools/identity-club-member-team-role/index.ts";
import { containsSensitiveRawValue } from "../src/widgets/confirmation/projector.ts";
// What the service can answer on the routes of these actions, read from its source at the commit named there.
import service_codes from "./fixtures/advertising-service-codes.json" with { type: "json" };

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const club = "a1a1a1a1-1111-4111-8111-111111111111";
const subject = "a2a2a2a2-2222-4222-8222-222222222222";
const firm = "b1b1b1b1-1111-4111-8111-111111111111";
const otherFirm = "b2b2b2b2-2222-4222-8222-222222222222";
const clubSponsor = "b3b3b3b3-3333-4333-8333-333333333333";
const campaignId = "c1c1c1c1-1111-4111-8111-111111111111";
const packageId = "d1d1d1d1-1111-4111-8111-111111111111";
const creativeId = "e1e1e1e1-1111-4111-8111-111111111111";
const olderCreative = "e2e2e2e2-2222-4222-8222-222222222222";
const bookingId = "f1f1f1f1-1111-4111-8111-111111111111";
const newBookingId = "f2f2f2f2-2222-4222-8222-222222222222";
const imageId = "f3f3f3f3-3333-4333-8333-333333333333";

const ACCOUNTS = "cai.advertising.01.account_list" as const;
const PACKAGES = "cai.advertising.02.package_list" as const;
const CAMPAIGNS = "cai.advertising.03.campaign_list" as const;
const SHOW = "cai.advertising.04.campaign_show" as const;
const BOOKINGS = "cai.advertising.05.booking_list" as const;
const CREATE = "cai.advertising.06.campaign_create" as const;
const UPDATE = "cai.advertising.07.campaign_update" as const;
const CREATIVE_CREATE = "cai.advertising.08.creative_create" as const;
const CREATIVE_UPDATE = "cai.advertising.09.creative_update" as const;
const SUBMIT = "cai.advertising.10.campaign_submit" as const;
const PAUSE = "cai.advertising.11.campaign_pause" as const;
const RESUME = "cai.advertising.12.campaign_resume" as const;
const CANCEL = "cai.advertising.13.offer_cancel" as const;
const REQUEST = "cai.advertising.14.offer_request" as const;
const ALL = [ACCOUNTS, PACKAGES, CAMPAIGNS, SHOW, BOOKINGS, CREATE, UPDATE, CREATIVE_CREATE, CREATIVE_UPDATE, SUBMIT, PAUSE, RESUME, CANCEL, REQUEST] as const;
type Id = (typeof ALL)[number];

// The running booking below started five days before, the offer is still open.
beforeAll(() => { setSystemTime(new Date("2027-01-15T09:00:00Z")); });
afterAll(() => { setSystemTime(); });

/** Words a person reads name no action and no field; both stand in the documentation and in `detail`. */
const INTERNAL = /cai\.|\b[a-z]+(?:_[a-z]+)+\b/u;

// ── the contract's forms, with every field of the service's answer models (app/schemas of the marketing-service) ──

type Row = Record<string, any>;
const account = (over: Row = {}): Row => ({
  id: firm, club_id: null, club_department_id: null, company_name: "Radhaus Quendler", website_url: "https://radhaus.example",
  contact_email: "laden@radhaus.example", contact_person: "Kim Quendler", contact_phone: null, address: "Marktstraße 4, 94315 Musterstadt",
  organization_type: "company", logo_file_id: null, logo_url: null, public_description: null, business_confirmed_at: "2026-12-19T09:00:00Z",
  verification_decided_at: "2026-12-20T09:00:00Z", is_verified: true, verification_state: "verified", verification_note: null,
  last_mail: { event: "account_verified", sent: true, at: "2026-12-20T09:00:00Z" },
  created_at: "2026-12-19T09:00:00Z", updated_at: "2026-12-20T09:00:00Z", ...over,
});
const pack = (over: Row = {}): Row => ({
  id: packageId, name: "Startseite 30", description: "30 Tage in den Neuigkeiten", price_cents: 79_000, duration_days: 30, min_duration_days: 30,
  included_impressions: 5_000, max_target_categories: 3, is_active: true, is_featured: true, sort_order: 1, allowed_placements: ["USER_TIMELINE"],
  campaign_source: "platform_network", cost_per_mille_cents: 0, cost_per_click_cents: 0, ...over,
});
const booking = (over: Row = {}): Row => ({
  id: bookingId, campaign_id: campaignId, campaign_name: "Frühjahrscheck", advertiser_id: firm, company_name: "Radhaus Quendler",
  package_id: packageId, package_name: "Startseite 30", status: "pending_payment", price_cents: 79_000, price_paid_cents: 79_000,
  is_paid: false, paid_on: null, payment_reference: null, offer_valid_until: "2027-01-20", offer_expired: false, duration_days: 30,
  included_impressions: 5_000, delivered_impressions: 0, clicks: 0, starts_on: null, ends_on: null, booked_at: "2027-01-06T09:00:00Z",
  cancelled_at: null, cancellation_note: null, refund_cents: null, refunded_at: null, legacy: false, ...over,
});
const running = (over: Row = {}): Row => booking({
  status: "active", is_paid: true, paid_on: "2027-01-08", starts_on: "2027-01-10", ends_on: "2027-02-08", delivered_impressions: 1_200, clicks: 14, ...over,
});
const campaign = (over: Row = {}): Row => ({
  id: campaignId, advertiser_id: firm, company_name: "Radhaus Quendler", name: "Frühjahrscheck", status: "draft", delivery_blocked: null,
  paused_by: null, pause_note: null, paused_at: null, requested_package_id: packageId, requested_package_name: "Startseite 30",
  requested_start_on: "2027-02-01", targeting_config: { categories: ["FUSSBALL", "RADSPORT"], postal_prefixes: ["94"] }, content_version: 3,
  offer_requested_at: null, review_note: null, reviewed_at: null, reviewed_by: null, last_mail: null, submitted_at: null, content_changed_at: "2027-01-02T09:00:00Z",
  created_at: "2027-01-01T09:00:00Z", booking: null,
  // Old fields of v1 stay in the answer and have no effect (§ 4.3).
  campaign_source: "platform_network", placements: [], total_budget_cents: 0, spent_budget_cents: 0, cost_per_mille_cents: 0, cost_per_click_cents: 0,
  impression_limit: null, starts_at: null, ends_at: null, impression_count: 0, click_count: 0, ...over,
});
const creative = (over: Row = {}): Row => ({
  id: creativeId, campaign_id: campaignId, content_version: 3, brand_color: null, aspect_ratio: null, variant_label: null, updated_at: null, placement_type: "USER_TIMELINE", title: "Rad fertig für den Frühling", body: "Check für 49 Euro, ohne Termin.",
  cta_text: "Mehr erfahren", cta_url: "https://radhaus.example/check", hero_image_file_id: null, hero_image_url: null, layout_variant: "IMAGE_TOP",
  created_at: "2027-01-02T09:00:00Z", ...over,
});

type Sent = { method: string; path: string; query: Record<string, string>; body: unknown };
type World = {
  accounts?: Row[]; packages?: Row[]; campaign?: Row | null; creatives?: Row[]; campaigns?: Row[]; bookings?: Row[];
  /** Answers by "METHOD path" (without the service prefix); they win over the world. */
  answers?: Record<string, (body: any) => Response>;
};

/** A booking from before v2 (§ 4.1 "Altbestand"): no days, no offer, and the campaign may be unknown. */
const legacy = (over: Row = {}): Row => booking({ status: "active", duration_days: null, offer_valid_until: null, legacy: true, ...over });

/** The marketing-service of the contract, as far as a firm uses it. */
function marketing(world: World) {
  const sent: Sent[] = [];
  const respond = (method: string, target: URL, body: unknown): Response => {
    const path = target.pathname.replace(/^\/marketing/u, "");
    sent.push({ method, path, query: Object.fromEntries(target.searchParams), body });
    const own = world.answers?.[`${method} ${path}`];
    if (own) return own(body);
    const one = world.campaign === undefined ? campaign() : world.campaign;
    if (method === "GET") {
      if (path === "/advertisers/mine") return Response.json(world.accounts ?? [account()]);
      if (path === "/packages/") return Response.json(world.packages ?? [pack()]);
      if (path === "/campaigns/") return Response.json(world.campaigns ?? (one ? [one] : []));
      if (path === "/bookings/") return Response.json(world.bookings ?? []);
      if (path === `/campaigns/${campaignId}` && one) return Response.json(one);
      if (path === `/campaigns/${campaignId}/creatives/`) return Response.json(world.creatives ?? [creative()]);
      const found = (world.packages ?? [pack()]).find((entry) => path === `/packages/${entry.id}`);
      if (found) return Response.json(found);
      return Response.json({ detail: "Not found" }, { status: 404 });
    }
    return Response.json({ detail: "unexpected" }, { status: 500 });
  };
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = new URL(url instanceof Request ? url.url : String(url));
    return respond(String(init?.method ?? "GET"), target, init?.body ? JSON.parse(String(init.body)) : null);
  }) as unknown as typeof fetch;
  return { sent, fetch: fetchImpl, writes: () => sent.filter((entry) => entry.method !== "GET") };
}

const context: RequestContext = {
  request_id: "a9a9a9a9-1111-4111-8111-111111111111", surface: "mcp", provider: "openai", subject_id: subject,
  oauth_grant_id: "a8a8a8a8-2222-4222-8222-222222222222", club_id: club, department_id: null,
  scopes: ["club.read", "club.write"], capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
};
function snapshot(): CapabilitySnapshot {
  const now = new Date();
  // No right in the club: the actions belong to the person with an advertising account.
  return {
    subject_id: subject, member_id: "a7a7a7a7-3333-4333-8333-333333333333", club_id: club, department_ids: [], permissions: {}, sources: [],
    capability_version: "C".repeat(43), generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}
function toolSet(service: ReturnType<typeof marketing>) {
  const client = createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test" }, { fetch: service.fetch, sleep: async () => {} });
  return createK7ToolSets({ client, write_safety: { async execute(_request, mutation) { return mutation(); } } }).advertising;
}
const call = (action_id: Id, input: Row) => ({ action_id, input: { club_id: club, ...input }, context, capability_snapshot: snapshot() });

async function run(id: Id, input: Row, world: World = {}, bound?: Record<string, any>) {
  const service = marketing(world);
  const { result } = await toolSet(service).execute({ ...call(id, input), ...(bound ? { bound } : {}) });
  return { result: result as any, service };
}
async function preview(id: Id, input: Row, world: World = {}) {
  const service = marketing(world);
  const prepared = await toolSet(service).prepareConfirmation(call(id, input));
  expect(prepared!.safe_summary).not.toMatch(INTERNAL);
  // The confirmation refuses a summary that looks like a raw secret, and one that is too long loses its words.
  expect([containsSensitiveRawValue(prepared!.safe_summary), prepared!.safe_summary.length <= 1_000]).toEqual([false, true]);
  return { ...prepared!, service };
}
async function refused(work: Promise<unknown>) {
  try {
    await work;
  } catch (error) {
    if (!isConnectorError(error)) throw error;
    return error;
  }
  throw new Error("not refused");
}
const shown = (error: unknown, id: Id) =>
  publicToolError(context, "https://mcpdev.comvenio.app", error, K7_ACTION_DEFINITIONS[id].risk_class === "read" ? "read" : "write", id)
    .structuredContent as Record<string, string>;
const json = (body: unknown, status = 200) => () => Response.json(body, { status });

// ── definitions ──────────────────────────────────────────────────────────

describe("the firm's actions and nothing of Comvenio (contract head, party comvenio-cli)", () => {
  test("fourteen actions for the signed-in person: no club right, club.read to read, club.write to write", () => {
    expect(K7_ACTION_IDS.filter((id) => id.startsWith("cai.advertising."))).toEqual([...ALL]);
    const risks: Record<Id, string> = {
      [ACCOUNTS]: "read", [PACKAGES]: "read", [CAMPAIGNS]: "read", [SHOW]: "read", [BOOKINGS]: "read",
      [CREATE]: "reversible_write", [UPDATE]: "reversible_write", [CREATIVE_CREATE]: "reversible_write", [RESUME]: "reversible_write",
      [CREATIVE_UPDATE]: "critical_write", [SUBMIT]: "critical_write", [PAUSE]: "critical_write", [CANCEL]: "critical_write", [REQUEST]: "critical_write",
    };
    for (const id of ALL) {
      const definition = K7_ACTION_DEFINITIONS[id];
      expect([id, definition.risk_class as string]).toEqual([id, risks[id]]);
      expect(definition.domain).toBe("advertising");
      expect(definition.confirmation).toBe(risks[id] === "critical_write" ? "required" : "none");
      expect(definition.required_scopes).toEqual([risks[id] === "read" ? "club.read" : "club.write"]);
      expect(definition.permission_policy.all_of).toEqual([]);
      expect(definition.permission_policy.owner_or_self_allowed).toBe(true);
      expect(definition.backend_routes.every((route) => route.service === "marketing")).toBe(true);
    }
  });

  test("no route of an act of Comvenio: review, verify, booking, payment, activation, packages, figures, settings", () => {
    const writes = ALL.flatMap((id) => K7_ACTION_DEFINITIONS[id].backend_routes)
      .filter((route) => route.purpose === "mutation").map((route) => `${route.method} ${route.normalized_path_template}`);
    expect([...new Set(writes)].sort()).toEqual([
      "PATCH /campaigns/{campaign_id}",
      "PATCH /campaigns/{campaign_id}/creatives/{creative_id}",
      "POST /bookings/{booking_id}/cancel",
      "POST /campaigns/",
      "POST /campaigns/{campaign_id}/creatives/",
      "POST /campaigns/{campaign_id}/pause",
      "POST /campaigns/{campaign_id}/request-offer",
      "POST /campaigns/{campaign_id}/resume",
      "POST /campaigns/{campaign_id}/submit",
    ]);
    const paths = ALL.flatMap((id) => K7_ACTION_DEFINITIONS[id].backend_routes).map((route) => route.normalized_path_template).join(" ");
    for (const word of ["review", "verify", "payment", "activate", "analytics", "config", "stop", "/book ", "/bookings "]) expect(`${paths} `).not.toContain(word);
  });

  test("DEV only until the release of contract v2 on PROD", () => {
    for (const id of ALL) {
      expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(id)).toBe(true);
      expect(availableIn(id, "production")).toBe(false);
      expect(availableIn(id, "development")).toBe(true);
    }
  });

  test("inputs are strict and follow the contract's fields", () => {
    const ok = (id: Id, input: Row) => K7_ACTION_SCHEMAS[id].input.safeParse({ club_id: club, ...input }).success;
    expect(ok(ACCOUNTS, {})).toBe(true);
    expect(ok(ACCOUNTS, { advertiser_id: firm })).toBe(false);
    expect(ok(CAMPAIGNS, {})).toBe(false);
    expect(ok(CAMPAIGNS, { advertiser_id: firm, status: "scheduled" })).toBe(true);
    expect(ok(CAMPAIGNS, { advertiser_id: firm, status: "running" })).toBe(false);
    expect(ok(BOOKINGS, { advertiser_id: firm, status: "pending_payment" })).toBe(true);
    const create = { advertiser_id: firm, name: "Anzeige vom 02.01." };
    expect(ok(CREATE, create)).toBe(true);
    expect(ok(CREATE, { ...create, name: "x".repeat(101) })).toBe(false);
    expect(ok(CREATE, { ...create, requested_start_on: "2027-02-01", requested_package_id: packageId })).toBe(true);
    expect(ok(CREATE, { ...create, requested_start_on: "01.02.2027" })).toBe(false);
    expect(ok(CREATE, { ...create, targeting_config: { categories: ["FUSSBALL"], postal_prefixes: ["94", "943"] } })).toBe(true);
    expect(ok(CREATE, { ...create, targeting_config: { categories: ["KIRCHE"], postal_prefixes: [] } })).toBe(false);
    // Four digits could point at a single club (§ 4.3).
    expect(ok(CREATE, { ...create, targeting_config: { categories: [], postal_prefixes: ["9431"] } })).toBe(false);
    expect(ok(CREATE, { ...create, targeting_config: { categories: [], postal_prefixes: Array.from({ length: 21 }, (_, i) => String(10 + i)) } })).toBe(false);
    expect(ok(CREATE, { ...create, targeting_config: { categories: [], postal_prefixes: [], age: 18 } })).toBe(false);
    expect(ok(CREATE, { ...create, total_budget_cents: 1 })).toBe(false);
    expect(ok(UPDATE, { campaign_id: campaignId, changes: {} })).toBe(false);
    expect(ok(UPDATE, { campaign_id: campaignId, changes: { status: "active" } })).toBe(false);
    expect(ok(CREATIVE_CREATE, { campaign_id: campaignId, creative: { title: "x".repeat(81) } })).toBe(false);
    expect(ok(CREATIVE_CREATE, { campaign_id: campaignId, creative: { title: "Titel", body: "x".repeat(201) } })).toBe(false);
    // Addresses of images are never taken (§ 5).
    expect(ok(CREATIVE_CREATE, { campaign_id: campaignId, creative: { title: "Titel", hero_image_url: "https://radhaus.example/a.png" } })).toBe(false);
    expect(ok(CREATIVE_UPDATE, { campaign_id: campaignId, changes: {} })).toBe(false);
    expect(ok(CREATIVE_UPDATE, { campaign_id: campaignId, changes: { hero_image_file_id: null } })).toBe(true);
    expect(ok(PAUSE, { campaign_id: campaignId, note: "x" })).toBe(false);
  });

  test("the categories are those of appendix A", () => {
    expect(ADVERTISING_CATEGORIES).toHaveLength(32);
    expect(new Set(ADVERTISING_CATEGORIES).size).toBe(32);
    for (const key of ["FUSSBALL", "BOGENSCHIESSEN", "MUSIK", "FOTOGRAFIE"]) expect(ADVERTISING_CATEGORIES as readonly string[]).toContain(key);
  });
});

// ── reads ────────────────────────────────────────────────────────────────

describe("reads", () => {
  test("accounts: the own ones with their state; a club sponsor never appears (A1)", async () => {
    const { result, service } = await run(ACCOUNTS, {}, { accounts: [account(), account({ id: clubSponsor, club_id: club, company_name: "Vereinssponsor" })] });
    expect(service.sent).toEqual([{ method: "GET", path: "/advertisers/mine", query: {}, body: null }]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: firm, company_name: "Radhaus Quendler", is_verified: true, verification_state: "verified", business_confirmed_at: "2026-12-19T09:00:00Z",
    });
    expect(result[0]).not.toHaveProperty("club_id");
    expect(result[0]).not.toHaveProperty("last_mail");
  });

  test("packages: price, term and the upper limit of impressions; the old CPM fields stay out", async () => {
    const { result, service } = await run(PACKAGES, {});
    expect(service.sent.map((entry) => [entry.method, entry.path])).toEqual([["GET", "/packages/"]]);
    expect(result).toEqual([{
      id: packageId, name: "Startseite 30", description: "30 Tage in den Neuigkeiten", price_cents: 79_000, duration_days: 30,
      included_impressions: 5_000, max_target_categories: 3, is_featured: true, allowed_placements: ["USER_TIMELINE"],
    }]);
  });

  test("campaigns and bookings of one own account, with the derived state as filter", async () => {
    const list = await run(CAMPAIGNS, { advertiser_id: firm, status: "active" }, { campaigns: [campaign({ status: "active", booking: running() })] });
    expect(list.service.sent.at(-1)).toMatchObject({ path: "/campaigns/", query: { advertiser_id: firm, status: "active" } });
    expect(list.result[0]).toMatchObject({ id: campaignId, status: "active", booking: { status: "active", ends_on: "2027-02-08", delivered_impressions: 1_200 } });
    // The old money fields have no effect any more and would name a second price (A4).
    for (const old of ["campaign_source", "total_budget_cents", "spent_budget_cents", "cost_per_mille_cents", "impression_limit"]) expect(list.result[0]).not.toHaveProperty(old);
    expect(list.result[0].booking).not.toHaveProperty("price_paid_cents");
    const bookings = await run(BOOKINGS, { advertiser_id: firm }, { bookings: [booking({ offer_expired: true })] });
    expect(bookings.service.sent.at(-1)).toMatchObject({ path: "/bookings/", query: { advertiser_id: firm } });
    expect(bookings.result[0]).toMatchObject({ id: bookingId, price_cents: 79_000, offer_expired: true });
    // One old row never hides the others.
    const old = await run(BOOKINGS, { advertiser_id: firm }, { bookings: [booking(), legacy({ campaign_id: null, campaign_name: null })] });
    expect(old.result.map((entry: Row) => [entry.campaign_id, entry.legacy])).toEqual([[campaignId, false], [null, true]]);
  });

  test("a campaign with its one creative; of several old ones the oldest counts (§ 5)", async () => {
    const { result } = await run(SHOW, { campaign_id: campaignId }, { creatives: [creative(), creative({ id: olderCreative, created_at: "2026-05-01T09:00:00Z" })] });
    expect(result.campaign).toMatchObject({ id: campaignId, status: "draft", content_version: 3, booking: null });
    expect(result.creative).toMatchObject({ id: olderCreative, cta_url: "https://radhaus.example/check" });
    expect((await run(SHOW, { campaign_id: campaignId }, { creatives: [] })).result.creative).toBeNull();
  });

  test("an answer without the fields of v2 is no released answer, never an invented state", async () => {
    const { booking: _booking, ...v1 } = campaign();
    const error = await refused(run(CAMPAIGNS, { advertiser_id: firm }, { campaigns: [v1] }));
    expect(error.code).toBe("UPSTREAM_UNAVAILABLE");
    expect((await refused(run(CAMPAIGNS, { advertiser_id: firm }, { campaigns: [campaign({ status: "stopped" })] }))).code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("a failing service is an error, never an empty list", async () => {
    const down = { answers: { "GET /advertisers/mine": json({ detail: "x" }, 503) } };
    expect((await refused(run(ACCOUNTS, {}, down))).code).toBe("UPSTREAM_UNAVAILABLE");
    expect((await refused(run(CAMPAIGNS, { advertiser_id: firm }, down))).code).toBe("UPSTREAM_UNAVAILABLE");
  });
});

// ── only the own account (A6) ────────────────────────────────────────────

describe("only the own advertising account (A6), also for a platform administrator", () => {
  const foreign = { campaign: campaign({ advertiser_id: otherFirm }) };
  const inputs: Array<[Id, Row, boolean]> = [
    [CAMPAIGNS, { advertiser_id: otherFirm }, false], [BOOKINGS, { advertiser_id: otherFirm }, false],
    [CREATE, { advertiser_id: otherFirm, name: "X" }, false], [SHOW, { campaign_id: campaignId }, false],
    [UPDATE, { campaign_id: campaignId, changes: { name: "X" } }, false],
    [CREATIVE_CREATE, { campaign_id: campaignId, creative: { title: "X" } }, false], [RESUME, { campaign_id: campaignId }, false],
    [CREATIVE_UPDATE, { campaign_id: campaignId, changes: { title: "X" } }, true], [SUBMIT, { campaign_id: campaignId }, true],
    [PAUSE, { campaign_id: campaignId }, true], [CANCEL, { campaign_id: campaignId }, true], [REQUEST, { campaign_id: campaignId }, true],
  ];
  test.each(inputs)("%s refuses a foreign id with the same words as the service, nothing is written", async (id, input, critical) => {
    // The service would answer (as it does for the platform): the connector still acts only for an own account.
    const service = marketing(foreign);
    const set = toolSet(service);
    const error = await refused(critical ? set.prepareConfirmation(call(id, input)) : set.execute(call(id, input)));
    expect([error.code, error.detail]).toEqual(["PERMISSION_DENIED", "advertising_access_required"]);
    expect(service.writes()).toEqual([]);
    // The refusal of the service itself reads the same, so nothing tells whether the id exists.
    const said = await refused((critical ? preview : run)(id, input, { answers: {
      [`GET /campaigns/${campaignId}`]: json({ detail: "Advertiser access required" }, 403),
    } }));
    expect(shown(said, id)).toEqual(shown(error, id));
    expect(shown(error, id).message).toContain("Werbekonto");
  });

  test("a club sponsor is no advertising account (A1)", async () => {
    const world = { accounts: [account({ id: clubSponsor, club_id: club })] };
    expect((await refused(run(CAMPAIGNS, { advertiser_id: clubSponsor }, world))).detail).toBe("advertising_access_required");
    const said = await refused(run(CREATE, { advertiser_id: firm, name: "X" }, { answers: { "POST /campaigns/": json({ detail: { code: "club_sponsor_no_platform_ads", message: "intern" } }, 409) } }));
    expect(shown(said, CREATE)).toMatchObject({ code: "CONFLICT", detail: "advertising_club_sponsor" });
    expect(JSON.stringify(shown(said, CREATE))).not.toContain("intern");
  });
});

// ── writes without preview ───────────────────────────────────────────────

describe("creating and changing", () => {
  test("a campaign is created with the contract's fields only", async () => {
    const input = { advertiser_id: firm, name: "Frühjahrscheck", requested_package_id: packageId, requested_start_on: "2027-02-01", targeting_config: { categories: ["RADSPORT"], postal_prefixes: ["94"] } };
    const { result, service } = await run(CREATE, input, { answers: { "POST /campaigns/": json(campaign(), 201) } });
    expect(service.writes()).toEqual([{ method: "POST", path: "/campaigns/", query: {}, body: input }]);
    expect(result).toMatchObject({ id: campaignId, status: "draft" });
  });

  test("a change sends only what was named; no start day is null", async () => {
    const { service } = await run(UPDATE, { campaign_id: campaignId, changes: { requested_start_on: null } }, { answers: { [`PATCH /campaigns/${campaignId}`]: json(campaign({ requested_start_on: null })) } });
    expect(service.writes()).toEqual([{ method: "PATCH", path: `/campaigns/${campaignId}`, query: {}, body: { requested_start_on: null } }]);
  });

  test("a target group keeps what the change does not name; only an empty list empties it", async () => {
    const path = `/campaigns/${campaignId}`;
    const cases: Array<[Row, Row]> = [
      [{ categories: ["TENNIS"] }, { categories: ["TENNIS"], postal_prefixes: ["94"] }],
      [{ postal_prefixes: ["80", "813"] }, { categories: ["FUSSBALL", "RADSPORT"], postal_prefixes: ["80", "813"] }],
      [{ categories: [] }, { categories: [], postal_prefixes: ["94"] }],
      [{ categories: [], postal_prefixes: [] }, { categories: [], postal_prefixes: [] }],
    ];
    for (const [named, whole] of cases) {
      const { result, service } = await run(UPDATE, { campaign_id: campaignId, changes: { name: "Neu", targeting_config: named } }, {
        answers: { [`PATCH ${path}`]: (body: Row) => Response.json(campaign(body)) },
      });
      expect(service.writes()).toEqual([{ method: "PATCH", path, query: {}, body: { name: "Neu", targeting_config: whole } }]);
      // The answer names the target group that counts from now on.
      expect(result.targeting_config).toEqual(whole);
    }
    // Without a named list nobody knows whether "all clubs" was meant.
    expect(K7_ACTION_SCHEMAS[UPDATE].input.safeParse({ club_id: club, campaign_id: campaignId, changes: { targeting_config: {} } }).success).toBe(false);
    expect(JSON.stringify(z.toJSONSchema(K7_ACTION_SCHEMAS[UPDATE].input, { unrepresentable: "any" }))).toContain("Was du nicht nennst, bleibt");
  });

  test("the package is fixed after the booking: booking_exists has its sentence", async () => {
    const error = await refused(run(UPDATE, { campaign_id: campaignId, changes: { requested_package_id: packageId } }, { answers: { [`PATCH /campaigns/${campaignId}`]: json({ detail: { code: "booking_exists" } }, 409) } }));
    expect(shown(error, UPDATE)).toMatchObject({ code: "CONFLICT", detail: "advertising_booking_exists" });
  });

  test("a package that is not offered, too many categories, a day that has passed: each has its sentence", async () => {
    const cases: Array<[Row, string, string]> = [
      [{ code: "package_not_available" }, "advertising_package_not_available", "nicht angeboten"],
      [{ code: "too_many_categories", max: 3 }, "advertising_too_many_categories (max: 3)", "Kategorien"],
      [{ code: "too_many_categories", max: "viele <b>" }, "advertising_too_many_categories", "Kategorien"],
      [{ code: "start_in_past" }, "advertising_start_in_past", "Vergangenheit"],
    ];
    for (const [detail, reason, words] of cases) {
      const changed = await refused(run(UPDATE, { campaign_id: campaignId, changes: { name: "X" } }, { answers: { [`PATCH /campaigns/${campaignId}`]: json({ detail }, 422) } }));
      const created = await refused(run(CREATE, { advertiser_id: firm, name: "X" }, { answers: { "POST /campaigns/": json({ detail }, 422) } }));
      for (const [error, id] of [[changed, UPDATE], [created, CREATE]] as const) {
        expect(shown(error, id)).toMatchObject({ code: "VALIDATION_FAILED", detail: reason });
        expect(shown(error, id).message).toContain(words);
      }
    }
  });

  test("a code nobody has reviewed yet never reaches the person, a German sentence does", async () => {
    for (const [code, status] of [["note_required", 422], ["brand_new_code", 409]] as const) {
      const error = await refused(run(UPDATE, { campaign_id: campaignId, changes: { name: "X" } }, { answers: { [`PATCH /campaigns/${campaignId}`]: json({ detail: { code } }, status) } }));
      const answer = shown(error, UPDATE);
      expect(JSON.stringify(answer)).not.toContain(code);
      expect(answer.message).toMatch(/[a-zäöü]+ [a-zäöü]+/u);
    }
  });

  test("the creative is created without a placement; a second one and a bad link are named", async () => {
    const path = `/campaigns/${campaignId}/creatives/`;
    const input = { campaign_id: campaignId, creative: { title: "Rad fertig", body: "Check", cta_url: "https://radhaus.example", hero_image_file_id: imageId } };
    const made = await run(CREATIVE_CREATE, input, { answers: { [`POST ${path}`]: json(creative({ hero_image_file_id: imageId }), 201) } });
    expect(made.service.writes()).toEqual([{ method: "POST", path, query: {}, body: input.creative }]);
    expect(made.result).toMatchObject({ id: creativeId, hero_image_file_id: imageId });
    expect(made.result).not.toHaveProperty("hero_image_url");
    const second = await refused(run(CREATIVE_CREATE, input, { answers: { [`POST ${path}`]: json({ detail: { code: "creative_exists" } }, 409) } }));
    expect(shown(second, CREATIVE_CREATE).detail).toBe("advertising_creative_exists");
    for (const detail of ["invalid_link", { code: "invalid_link" }]) {
      const link = await refused(run(CREATIVE_CREATE, input, { answers: { [`POST ${path}`]: json({ detail }, 422) } }));
      expect(shown(link, CREATIVE_CREATE)).toMatchObject({ code: "VALIDATION_FAILED", detail: "advertising_invalid_link" });
      expect(shown(link, CREATIVE_CREATE).message).toContain("https://");
    }
  });

  test("an account that is not verified is named, not a missing right in the club", async () => {
    const error = await refused(run(CREATE, { advertiser_id: firm, name: "X" }, { answers: { "POST /campaigns/": json({ detail: "Advertiser verification required" }, 403) } }));
    expect(shown(error, CREATE)).toMatchObject({ code: "PERMISSION_DENIED", detail: "advertising_verification_required" });
    // Waiting helps only while Comvenio reviews; a rejected firm reads the reason and changes its details.
    for (const words of ["nicht verifiziert", "abgelehnt", "Grund", "ändere deine Angaben in der Web-App", "Läuft die Prüfung noch"]) expect(shown(error, CREATE).message).toContain(words);
    // Any other 403 keeps the general sentence.
    const other = await refused(run(CREATE, { advertiser_id: firm, name: "X" }, { answers: { "POST /campaigns/": json({ detail: "Forbidden for user 4711" }, 403) } }));
    expect(shown(other, CREATE).detail).toBeUndefined();
  });

  test("resume: only what the firm paused itself; what Comvenio stopped stays stopped", async () => {
    const own = { campaign: campaign({ status: "paused", paused_by: "advertiser", booking: running() }), answers: { [`POST /campaigns/${campaignId}/resume`]: json(campaign({ status: "active", booking: running() })) } };
    const { result, service } = await run(RESUME, { campaign_id: campaignId }, own);
    expect(service.writes()).toEqual([{ method: "POST", path: `/campaigns/${campaignId}/resume`, query: {}, body: null }]);
    expect(result.status).toBe("active");
    // Refused before it is sent: for an administrator the same route would lift the stop of the platform (§ 4.2).
    const held = marketing({ campaign: campaign({ status: "paused", paused_by: "platform", pause_note: "Zielseite nicht erreichbar", booking: running() }) });
    const error = await refused(toolSet(held).execute(call(RESUME, { campaign_id: campaignId })));
    expect(shown(error, RESUME)).toMatchObject({ code: "CONFLICT", detail: "advertising_paused_by_platform" });
    expect(held.writes()).toEqual([]);
  });

  test("a state that does not allow the step is named with the contract's word", async () => {
    const error = await refused(run(RESUME, { campaign_id: campaignId }, { answers: { [`POST /campaigns/${campaignId}/resume`]: json({ detail: { code: "campaign_state", status: "completed" } }, 409) } }));
    expect(shown(error, RESUME)).toMatchObject({ code: "CONFLICT", detail: "advertising_campaign_state (status: completed)" });
    expect(shown(error, RESUME).message).toContain("Zustand");
    const free = await refused(run(RESUME, { campaign_id: campaignId }, { answers: { [`POST /campaigns/${campaignId}/resume`]: json({ detail: { code: "campaign_state", status: "Kampagne von Firma X" } }, 409) } }));
    expect(shown(free, RESUME).detail).toBe("advertising_campaign_state");
  });
});

// ── writes with preview and confirmation ─────────────────────────────────

/** The largest target group a campaign can have (§ 4.3, § 6.1). */
const every = { categories: [...ADVERTISING_CATEGORIES].sort((a, b) => b.length - a.length).slice(0, 10), postal_prefixes: Array.from({ length: 20 }, (_, i) => String(100 + i)) };

describe("submit: preview with price, term and what binds", () => {
  const bound = { status: "draft", content_version: 3, creative_id: creativeId, package_id: packageId, price_cents: 79_000, duration_days: 30, included_impressions: 5_000, requested_start_on: "2027-02-01",
    target: '{"categories":["FUSSBALL","RADSPORT"],"postal_prefixes":["94"]}' };

  test("the preview names package, net price, term and the contract's binding sentences (§ 6.6)", async () => {
    const { safe_summary, bound: stored, service } = await preview(SUBMIT, { campaign_id: campaignId });
    expect(service.writes()).toEqual([]);
    for (const words of ["„Frühjahrscheck“", "Radhaus Quendler", "Startseite 30", "30 Tage", "bis zu 5.000 Einblendungen", "790,00 € zzgl. USt", "01.02.2027",
      "bindet dich nicht", "14 Tage", "erst mit der Zahlung", "Rad fertig für den Frühling", "https://radhaus.example/check", "Glücksspiel",
      // All of what is handed in for review, and whom it reaches.
      "Check für 49 Euro, ohne Termin.", "„Mehr erfahren“", "Fußball, Radsport", "Postleitzahl 94"]) expect(safe_summary).toContain(words);
    expect(stored).toEqual(bound);
    const all = await preview(SUBMIT, { campaign_id: campaignId }, { campaign: campaign({ targeting_config: { categories: [], postal_prefixes: [] } }) });
    expect(all.safe_summary).toContain("Zielgruppe: alle Vereine");
  });

  test("a wished day that has passed is no promise: the ad starts as soon as possible (§ 6.3)", async () => {
    const { safe_summary } = await preview(SUBMIT, { campaign_id: campaignId }, { campaign: campaign({ requested_start_on: "2027-01-14" }) });
    for (const words of ["so bald wie möglich", "14.01.2027 ist vorbei"]) expect(safe_summary).toContain(words);
    expect((await preview(SUBMIT, { campaign_id: campaignId }, { campaign: campaign({ requested_start_on: "2027-01-15" }) })).safe_summary).toContain("gewünscht ab 15.01.2027");
  });

  test("a link that is not https is refused with its own sentence, in the preview", async () => {
    for (const cta_url of ["http://radhaus.example", "radhaus.example/check"]) {
      const error = await refused(preview(SUBMIT, { campaign_id: campaignId }, { creatives: [creative({ cta_url })] }));
      expect(shown(error, SUBMIT)).toMatchObject({ code: "VALIDATION_FAILED", detail: "advertising_invalid_link" });
      expect(shown(error, SUBMIT).message).toContain("https://");
      expect(shown(error, SUBMIT).message).not.toContain("fehlt");
    }
    // With more to correct, one answer names all of it.
    const both = await refused(preview(SUBMIT, { campaign_id: campaignId }, { creatives: [creative({ body: null, cta_url: "http://radhaus.example" })] }));
    expect(both.detail).toBe("advertising_campaign_incomplete (missing: creative.body, creative.cta_url)");
  });

  test("the longest names still fit the confirmation and keep the binding sentences", async () => {
    const long = (n: number) => "W".repeat(n);
    const { safe_summary } = await preview(SUBMIT, { campaign_id: campaignId }, {
      campaign: campaign({ name: long(100), company_name: long(255), requested_start_on: "2027-01-01", targeting_config: every }), accounts: [account({ company_name: long(255) })], packages: [pack({ name: long(200), price_cents: 123_456_789, included_impressions: 9_999_999, max_target_categories: 10 })],
      creatives: [creative({ title: long(80), body: long(200), cta_text: long(30), cta_url: `https://radhaus.example/${long(470)}` })],
    });
    expect(safe_summary.length).toBeLessThanOrEqual(1_000);
    expect(safe_summary).toContain("https://radhaus.example");
    expect(safe_summary).toContain("erst mit der Zahlung");
    expect(safe_summary).toContain("Kinder");
  });

  test("names that look like contact data never block the confirmation", async () => {
    const { safe_summary } = await preview(SUBMIT, { campaign_id: campaignId }, { campaign: campaign({ name: "laden@radhaus.example" }), creatives: [creative({ cta_url: "https://radhaus.example/a?token=abc" })] });
    expect(containsSensitiveRawValue(safe_summary)).toBe(false);
    expect(safe_summary).toContain("https://radhaus.example");
  });

  test("the confirmation reads again and submits exactly what the preview showed", async () => {
    const path = `/campaigns/${campaignId}/submit`;
    const { result, service } = await run(SUBMIT, { campaign_id: campaignId }, { answers: { [`POST ${path}`]: json(campaign({ status: "pending_review", submitted_at: "2027-01-05T09:00:00Z" })) } }, bound);
    expect(service.writes()).toEqual([{ method: "POST", path, query: {}, body: null }]);
    expect(result.status).toBe("pending_review");
  });

  test("changed content, price or start day since the preview: nothing is sent", async () => {
    const worlds: World[] = [
      { campaign: campaign({ content_version: 4 }) }, { packages: [pack({ price_cents: 99_000 })] }, { packages: [pack({ duration_days: 14 })] },
      { campaign: campaign({ requested_start_on: null }) }, { campaign: campaign({ targeting_config: { categories: ["FUSSBALL"], postal_prefixes: [] } }) },
    ];
    for (const world of worlds) {
      const service = marketing(world);
      const error = await refused(toolSet(service).execute({ ...call(SUBMIT, { campaign_id: campaignId }), bound }));
      expect([error.code, error.detail, error.nothing_written]).toEqual(["CONFLICT", "advertising_changed", true]);
      expect(service.writes()).toEqual([]);
    }
  });

  test("without the record of the preview nothing is sent", async () => {
    const service = marketing({});
    expect((await refused(toolSet(service).execute(call(SUBMIT, { campaign_id: campaignId })))).code).toBe("CONFIRMATION_MISMATCH");
    expect(service.sent).toEqual([]);
  });

  test("what is missing is named before anything is sent, and the same way when the service says it", async () => {
    const missing: Array<[World, string]> = [
      [{ creatives: [] }, "creative"],
      [{ creatives: [creative({ body: null, cta_url: "" })] }, "creative.body, creative.cta_url"],
      // Texts from before v2 may be longer than a creative takes today.
      [{ creatives: [creative({ title: "x".repeat(81), body: "x".repeat(201), cta_text: "x".repeat(31) })] }, "creative.title, creative.body, creative.cta_text"],
      [{ campaign: campaign({ requested_package_id: null }) }, "requested_package_id"],
      // The wished package is no longer offered.
      [{ packages: [] }, "requested_package_id"],
    ];
    for (const [world, names] of missing) {
      const error = await refused(preview(SUBMIT, { campaign_id: campaignId }, world));
      expect([error.code, error.detail]).toEqual(["VALIDATION_FAILED", `advertising_campaign_incomplete (missing: ${names})`]);
    }
    const said = await refused(run(SUBMIT, { campaign_id: campaignId }, { answers: {
      [`POST /campaigns/${campaignId}/submit`]: json({ detail: { code: "campaign_incomplete", missing: ["creative.cta_url", "Freitext <b>"] } }, 422),
    } }, bound));
    expect(shown(said, SUBMIT)).toMatchObject({ code: "VALIDATION_FAILED", detail: "advertising_campaign_incomplete (missing: creative.cta_url)" });
    expect(shown(said, SUBMIT).message).toContain("fehlt");
    // Each part the service can name reaches the person.
    const all = await refused(run(SUBMIT, { campaign_id: campaignId }, { answers: {
      [`POST /campaigns/${campaignId}/submit`]: json({ detail: { code: "campaign_incomplete", missing: service_codes.campaign_incomplete_missing } }, 422),
    } }, bound));
    expect(shown(all, SUBMIT).detail).toBe(`advertising_campaign_incomplete (missing: ${service_codes.campaign_incomplete_missing.join(", ")})`);
  });

  test("more categories than the package allows are named before anything is sent", async () => {
    const error = await refused(preview(SUBMIT, { campaign_id: campaignId }, { packages: [pack({ max_target_categories: 1 })] }));
    expect(shown(error, SUBMIT)).toMatchObject({ code: "VALIDATION_FAILED", detail: "advertising_too_many_categories (max: 1)" });
  });

  test("an outage while reading the package is an error, never a missing package", async () => {
    const error = await refused(preview(SUBMIT, { campaign_id: campaignId }, { answers: { [`GET /packages/${packageId}`]: json({ detail: "x" }, 502) } }));
    expect(error.code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("not from every state, and only with a verified account", async () => {
    for (const status of ["pending_review", "approved", "scheduled", "active", "paused"]) {
      const error = await refused(preview(SUBMIT, { campaign_id: campaignId }, { campaign: campaign({ status }) }));
      expect(error.detail).toBe(`advertising_campaign_state (status: ${status})`);
    }
    for (const status of ["rejected", "completed"]) expect((await preview(SUBMIT, { campaign_id: campaignId }, { campaign: campaign({ status }) })).bound.status).toBe(status);
    const error = await refused(preview(SUBMIT, { campaign_id: campaignId }, { accounts: [account({ is_verified: false, verification_state: "changed" })] }));
    expect(shown(error, SUBMIT).detail).toBe("advertising_verification_required");
  });
});

describe("submit again after a change of text or link: the booking stays as it is (§ 4.1, § 5, § 6.3)", () => {
  const rejected = (over: Row): World => ({ campaign: campaign({ status: "rejected", review_note: "Bitte den Preis nennen", booking: booking(over) }) });
  // Paid long ago, so neither the package nor its price of today count any more.
  const gone = { packages: [], accounts: [account({ business_confirmed_at: null })] };

  test("a running booking: only the content is reviewed, the paid term goes on, no new request", async () => {
    const world: World = { ...gone, campaign: campaign({ status: "rejected", booking: running() }) };
    const { safe_summary, bound, service } = await preview(SUBMIT, { campaign_id: campaignId }, world);
    for (const words of ["Startseite 30", "790,00 € zzgl. USt", "bezahlte Buchung bleibt", "bis 08.02.2027", "verlängert sich nicht", "https://radhaus.example/check", "Glücksspiel"]) expect(safe_summary).toContain(words);
    for (const words of ["Angebot", "bindet dich nicht"]) expect(safe_summary).not.toContain(words);
    expect(service.sent.map((entry) => entry.path)).not.toContain(`/packages/${packageId}`);
    const path = `/campaigns/${campaignId}/submit`;
    const { result, service: sent } = await run(SUBMIT, { campaign_id: campaignId }, { ...world, answers: { [`POST ${path}`]: json(campaign({ status: "pending_review", booking: running() })) } }, bound);
    expect(sent.writes()).toEqual([{ method: "POST", path, query: {}, body: null }]);
    expect(result.status).toBe("pending_review");
  });

  test("a planned booking: the preview names its first day and hands in once", async () => {
    const planned = running({ starts_on: "2027-01-25", ends_on: "2027-02-23" });
    const world: World = { ...gone, campaign: campaign({ status: "rejected", booking: planned }) };
    const { safe_summary, bound } = await preview(SUBMIT, { campaign_id: campaignId }, world);
    for (const words of ["bezahlte Buchung bleibt", "beginnt am 25.01.2027", "23.02.2027", "verlängert sich nicht"]) expect(safe_summary).toContain(words);
    expect(safe_summary).not.toContain("läuft weiter");
    const path = `/campaigns/${campaignId}/submit`;
    const { service } = await run(SUBMIT, { campaign_id: campaignId }, { ...world, answers: { [`POST ${path}`]: json(campaign({ status: "pending_review", booking: planned })) } }, bound);
    expect(service.writes()).toEqual([{ method: "POST", path, query: {}, body: null }]);
  });

  test("a paused booking stays paused after the approval, whoever paused it (§ 4.2)", async () => {
    for (const [paused_by, words] of [["advertiser", "bleibt die Anzeige pausiert, bis du sie fortsetzt"], ["platform", "bleibt die Anzeige angehalten, bis Comvenio sie fortsetzt"]] as const) {
      const world: World = { ...gone, campaign: campaign({ status: "rejected", paused_by, booking: running() }) };
      const { safe_summary, bound } = await preview(SUBMIT, { campaign_id: campaignId }, world);
      expect(safe_summary).toContain(words);
      const path = `/campaigns/${campaignId}/submit`;
      const { service } = await run(SUBMIT, { campaign_id: campaignId }, { ...world, answers: { [`POST ${path}`]: json(campaign({ status: "pending_review", paused_by, booking: running() })) } }, bound);
      expect(service.writes()).toHaveLength(1);
      // Resumed or stopped since the preview: the person reads the new one first.
      const later = marketing({ ...gone, campaign: campaign({ status: "rejected", booking: running() }) });
      expect((await refused(toolSet(later).execute({ ...call(SUBMIT, { campaign_id: campaignId }), bound }))).detail).toBe("advertising_changed");
    }
    // A pause left over from an ended booking says nothing about an offer.
    expect((await preview(SUBMIT, { campaign_id: campaignId }, { campaign: campaign({ status: "rejected", paused_by: "advertiser", booking: booking() }) })).safe_summary).not.toContain("pausiert");
  });

  test("paid and not started: Comvenio starts it after the approval", async () => {
    const { safe_summary } = await preview(SUBMIT, { campaign_id: campaignId }, { ...rejected({ is_paid: true, paid_on: "2027-01-08" }), ...gone });
    for (const words of ["bezahlte Buchung bleibt", "Nach der Freigabe startet Comvenio die Anzeige"]) expect(safe_summary).toContain(words);
    expect(safe_summary).not.toContain("bindet dich nicht");
  });

  test("an unpaid offer stays with its own price; an expired one needs a new request after the approval", async () => {
    // The package costs more today; what counts is the price of the offer (§ 6.2).
    const packages = [pack({ price_cents: 99_000 })];
    const open = await preview(SUBMIT, { campaign_id: campaignId }, { ...rejected({}), packages });
    for (const words of ["790,00 € zzgl. USt", "bis 20.01.2027", "erst mit der Zahlung"]) expect(open.safe_summary).toContain(words);
    const expired = await preview(SUBMIT, { campaign_id: campaignId }, { ...rejected({ offer_expired: true }), packages });
    for (const words of ["galt bis 20.01.2027", "Nach der Freigabe fragst du ein neues an"]) expect(expired.safe_summary).toContain(words);
    for (const { safe_summary } of [open, expired]) {
      expect(safe_summary).not.toContain("990,00");
      expect(safe_summary).not.toContain("fragt ein Angebot an");
    }
    // Unpaid, the service still asks for a package on sale and for the confirmation (§ 4.4, E3).
    expect((await refused(preview(SUBMIT, { campaign_id: campaignId }, { ...rejected({}), packages: [] }))).detail).toBe("advertising_campaign_incomplete (missing: requested_package_id)");
    expect((await refused(preview(SUBMIT, { campaign_id: campaignId }, { ...rejected({}), ...gone, packages }))).detail).toBe("advertising_business_confirmation_required");
  });

  test("the booked limit of categories counts, not the one of the package today: the service judges it", async () => {
    const { safe_summary } = await preview(SUBMIT, { campaign_id: campaignId }, { ...rejected({}), packages: [pack({ max_target_categories: 1 })] });
    expect(safe_summary).toContain("Startseite 30");
  });

  test("paid since the preview: nothing is sent, the person reads the new preview first", async () => {
    const { bound } = await preview(SUBMIT, { campaign_id: campaignId }, rejected({}));
    const later = marketing(rejected({ is_paid: true, paid_on: "2027-01-08" }));
    expect((await refused(toolSet(later).execute({ ...call(SUBMIT, { campaign_id: campaignId }), bound }))).detail).toBe("advertising_changed");
    expect(later.writes()).toEqual([]);
  });

  test("a booking from before v2 is none: the submission asks for an offer", async () => {
    const { safe_summary } = await preview(SUBMIT, { campaign_id: campaignId }, { campaign: campaign({ booking: legacy({ is_paid: true }) }) });
    expect(safe_summary).toContain("fragt ein Angebot an");
  });

  test("the longest names still fit the confirmation", async () => {
    const long = (n: number) => "W".repeat(n);
    for (const over of [running({ package_name: long(200) }), running({ package_name: long(200), starts_on: "2027-01-25" }), booking({ package_name: long(200) }), booking({ package_name: long(200), offer_expired: true })]) {
      const { safe_summary } = await preview(SUBMIT, { campaign_id: campaignId }, {
        campaign: campaign({ status: "rejected", name: long(100), paused_by: "platform", targeting_config: every, booking: { ...over, price_cents: 123_456_789 } }), accounts: [account({ company_name: long(255) })],
        creatives: [creative({ title: long(80), body: long(200), cta_text: long(30), cta_url: `https://radhaus.example/${long(470)}` })],
      });
      expect(safe_summary.length).toBeLessThanOrEqual(1_000);
      expect(safe_summary).toContain("Kinder");
    }
  });
});

describe("the confirmation to be no private person (§ 3, E3)", () => {
  const old = { accounts: [account({ business_confirmed_at: null })] };

  test("without it no submission and no new request; the sentence says where the firm gives it", async () => {
    for (const [id, world] of [[SUBMIT, old], [REQUEST, { ...old, campaign: campaign({ status: "approved" }) }]] as const) {
      const service = marketing(world);
      const error = await refused(toolSet(service).prepareConfirmation(call(id, { campaign_id: campaignId })));
      expect(shown(error, id)).toMatchObject({ code: "VALIDATION_FAILED", detail: "advertising_business_confirmation_required" });
      for (const words of ["Privatperson", "Werbeportal"]) expect(shown(error, id).message).toContain(words);
      expect(service.writes()).toEqual([]);
    }
  });

  test("it stops nothing else: an old account goes on reading, changing and pausing", async () => {
    expect((await run(ACCOUNTS, {}, old)).result[0].business_confirmed_at).toBeNull();
    expect((await preview(PAUSE, { campaign_id: campaignId }, { ...old, campaign: campaign({ status: "active", booking: running() }) })).safe_summary).toContain("Pausiert");
    expect((await preview(CREATIVE_UPDATE, { campaign_id: campaignId, changes: { title: "Neu" } }, old)).safe_summary).toContain("Neu");
  });
});

describe("every refusal of the service has its reason (list read from its source)", () => {
  /** A firm never meets these, though the route can answer them. */
  const NOT_FOR_A_FIRM: Record<string, string> = {
    note_required: "only a platform administrator outside the account; the actions act for own accounts alone",
    paused_by_advertiser: "only a platform administrator outside the account",
    refund_recorded: "only with the note of Comvenio in the body, which no action sends",
    refund_required: "only with the note of Comvenio in the body",
    refund_too_high: "only with the note of Comvenio in the body",
    refund_without_payment: "only with the note of Comvenio in the body",
  };
  const EXTRAS: Record<string, Row> = {
    campaign_state: { status: "draft" }, booking_state: { status: "cancelled_by_admin" }, too_many_categories: { max: 3 }, campaign_incomplete: { missing: ["creative.body"] },
  };
  /** A state in which each action comes as far as its own route. */
  const READY: Record<Id, [Row, World]> = {
    [ACCOUNTS]: [{}, {}], [PACKAGES]: [{}, {}], [CAMPAIGNS]: [{ advertiser_id: firm }, {}], [BOOKINGS]: [{ advertiser_id: firm }, {}], [SHOW]: [{ campaign_id: campaignId }, {}],
    [CREATE]: [{ advertiser_id: firm, name: "X" }, {}], [UPDATE]: [{ campaign_id: campaignId, changes: { name: "X" } }, {}],
    [CREATIVE_CREATE]: [{ campaign_id: campaignId, creative: { title: "X" } }, {}], [CREATIVE_UPDATE]: [{ campaign_id: campaignId, changes: { title: "X" } }, {}],
    [SUBMIT]: [{ campaign_id: campaignId }, {}], [PAUSE]: [{ campaign_id: campaignId }, { campaign: campaign({ status: "active", booking: running() }) }],
    [RESUME]: [{ campaign_id: campaignId }, { campaign: campaign({ status: "paused", paused_by: "advertiser", booking: running() }) }],
    [CANCEL]: [{ campaign_id: campaignId }, { campaign: campaign({ status: "approved", booking: booking() }) }], [REQUEST]: [{ campaign_id: campaignId }, { campaign: campaign({ status: "approved" }) }],
  };
  const routesOf = (id: Id) => K7_ACTION_DEFINITIONS[id].backend_routes.map((route) => `${route.method} ${route.normalized_path_template}`);
  const codesOf = service_codes.codes as Record<string, string[]>;
  async function answered(id: Id, route: string, status: number, detail: unknown) {
    const [input, world] = READY[id];
    const bound = K7_ACTION_DEFINITIONS[id].risk_class === "critical_write" ? (await preview(id, input, world)).bound : undefined;
    const path = route.replace("{campaign_id}", campaignId).replace("{creative_id}", creativeId).replace("{booking_id}", bookingId).replace("{package_id}", packageId);
    return shown(await refused(run(id, input, { ...world, answers: { [path]: json({ detail }, status) } }, bound)), id);
  }

  test("the list names its commit and covers exactly the routes of the actions", () => {
    expect(service_codes.commit).toMatch(/^[0-9a-f]{40}$/u);
    expect(Object.keys(codesOf).sort()).toEqual([...new Set(ALL.flatMap(routesOf))].sort());
  });

  test.each([...ALL])("%s: a sentence in German and English for each code its routes can answer", async (id) => {
    for (const route of routesOf(id)) {
      for (const [status, code] of codesOf[route]!.map((entry) => entry.split(" ") as [string, string])) {
        const answer = await answered(id, route, Number(status), { code, ...EXTRAS[code] });
        if (code in NOT_FOR_A_FIRM) {
          expect([route, code, JSON.stringify(answer).includes(code)]).toEqual([route, code, false]);
          continue;
        }
        expect([route, code, answer.detail]).toEqual([route, code, expect.stringMatching(/^advertising_[a-z_]+/u)]);
        const reason = answer.detail!.split(" ")[0]!;
        for (const language of ["de", "en"] as const) {
          expect([code, publicReasonSentence(Number(status) === 409 ? "CONFLICT" : "VALIDATION_FAILED", reason, language)]).not.toEqual([code, null]);
        }
      }
    }
  });

  test("an exception that no route answers any more leaves the list of exceptions", () => {
    const met = new Set(Object.values(codesOf).flat().map((entry) => entry.split(" ")[1]!));
    expect(Object.keys(NOT_FOR_A_FIRM).filter((code) => !met.has(code))).toEqual([]);
  });

  test("a refusal in words never reaches the person raw", async () => {
    for (const [status, words] of service_codes.texts.map((entry) => [Number(entry.slice(0, 3)), entry.slice(4)] as const)) {
      const answer = await answered(UPDATE, "PATCH /campaigns/{campaign_id}", status, words);
      expect(JSON.stringify(answer)).not.toContain(words);
      expect(answer.message).toMatch(/[a-zäöü]+ [a-zäöü]+/u);
    }
  });

  test("a wished package that no longer exists reads like one that is not offered", async () => {
    for (const [id, route] of [[CREATE, "POST /campaigns/"], [UPDATE, "PATCH /campaigns/{campaign_id}"]] as const) {
      const answer = await answered(id, route, 404, "Package not found");
      expect(answer).toMatchObject({ code: "VALIDATION_FAILED", detail: "advertising_package_not_available" });
    }
    // Any other missing row stays "not found".
    expect((await answered(UPDATE, "PATCH /campaigns/{campaign_id}", 404, "Campaign not found")).code).toBe("NOT_FOUND");
  });

  test("the day of a payment is entered by Comvenio alone, and its refusal has a sentence all the same (§ 6.3)", () => {
    expect(service_codes.codes_no_action_meets).toContain("422 paid_before_offer");
    expect(publicReasonSentence("VALIDATION_FAILED", "advertising_paid_before_offer", "de")).toContain("Angebot");
  });
});

describe("changing the creative: the warning before saving (A2, § 5)", () => {
  const input = { campaign_id: campaignId, changes: { title: "Frische Kanten", cta_url: "https://radhaus.example/neu" } };

  test("the preview says what the state makes of the change", async () => {
    const cases: Array<[Row, string[]]> = [
      [{ status: "draft" }, ["noch nicht eingereicht"]],
      [{ status: "rejected" }, ["erneut ein"]],
      [{ status: "rejected", booking: running() }, ["erneut ein", "Laufzeit läuft weiter bis 08.02.2027"]],
      [{ status: "pending_review" }, ["neue Fassung"]],
      [{ status: "pending_review", booking: running() }, ["neue Fassung", "08.02.2027"]],
      [{ status: "approved" }, ["neu", "nicht starten"]],
      [{ status: "scheduled", booking: running({ starts_on: "2027-01-25" }) }, ["nicht zu sehen", "beginnt am 25.01.2027", "08.02.2027"]],
      [{ status: "rejected", booking: running({ starts_on: "2027-01-25" }) }, ["erneut ein", "beginnt am 25.01.2027"]],
      [{ status: "active", booking: running() }, ["nicht zu sehen", "Laufzeit läuft weiter bis 08.02.2027"]],
      [{ status: "paused", paused_by: "advertiser", booking: running() }, ["nicht zu sehen", "08.02.2027", "bleibt die Anzeige pausiert, bis du sie fortsetzt"]],
      [{ status: "paused", paused_by: "platform", booking: running() }, ["nicht zu sehen", "bleibt die Anzeige angehalten, bis Comvenio sie fortsetzt"]],
      [{ status: "completed", booking: running({ status: "completed" }) }, ["Entwurf"]],
      // A booking from before v2 gives no term (§ 4.1).
      [{ status: "pending_review", booking: legacy({ ends_on: "2026-09-30" }) }, ["neue Fassung"]],
    ];
    for (const [over, words] of cases) {
      const { safe_summary, service } = await preview(CREATIVE_UPDATE, input, { campaign: campaign(over) });
      for (const word of [...words, "Frische Kanten", "https://radhaus.example/neu"]) expect(safe_summary).toContain(word);
      expect(safe_summary).not.toContain("30.09.2026");
      expect(service.writes()).toEqual([]);
    }
  });

  test("what already stands in the ad changes nothing and starts no review", async () => {
    const live = { campaign: campaign({ status: "active", booking: running() }) };
    const { safe_summary } = await preview(CREATIVE_UPDATE, { campaign_id: campaignId, changes: { title: creative().title, hero_image_file_id: null } }, live);
    expect(safe_summary).toContain("steht schon so in der Anzeige");
    expect(safe_summary).not.toContain("nicht zu sehen");
  });

  test("the longest change fits the confirmation", async () => {
    const { safe_summary } = await preview(CREATIVE_UPDATE, { campaign_id: campaignId, changes: {
      title: "W".repeat(80), body: "W".repeat(200), cta_text: "W".repeat(30), cta_url: `https://radhaus.example/${"w".repeat(470)}`, hero_image_file_id: imageId,
    } }, { campaign: campaign({ name: "W".repeat(100), status: "paused", paused_by: "platform", booking: running({ starts_on: "2027-01-25" }) }), accounts: [account({ company_name: "W".repeat(255) })] });
    expect(safe_summary.length).toBeLessThanOrEqual(1_000);
    expect(safe_summary).toContain("nicht zu sehen");
  });

  test("the confirmation changes the one creative; a campaign that went live meanwhile stops it", async () => {
    const path = `/campaigns/${campaignId}/creatives/${creativeId}`;
    const bound = { status: "draft", content_version: 3, creative_id: creativeId, starts_on: null, ends_on: null, paused_by: null };
    expect((await preview(CREATIVE_UPDATE, input)).bound).toEqual(bound);
    const { service, result } = await run(CREATIVE_UPDATE, input, { answers: { [`PATCH ${path}`]: json(creative(input.changes)) } }, bound);
    expect(service.writes()).toEqual([{ method: "PATCH", path, query: {}, body: input.changes }]);
    expect(result).toMatchObject({ id: creativeId, title: "Frische Kanten" });
    const live = marketing({ campaign: campaign({ status: "active", booking: running() }) });
    expect((await refused(toolSet(live).execute({ ...call(CREATIVE_UPDATE, input), bound }))).detail).toBe("advertising_changed");
    expect(live.writes()).toEqual([]);
  });

  test("a new link that is not https is refused in the preview", async () => {
    const error = await refused(preview(CREATIVE_UPDATE, { campaign_id: campaignId, changes: { cta_url: "http://radhaus.example" } }));
    expect(shown(error, CREATIVE_UPDATE)).toMatchObject({ code: "VALIDATION_FAILED", detail: "advertising_invalid_link" });
    // An old link nobody touches does not stop another change.
    expect((await preview(CREATIVE_UPDATE, { campaign_id: campaignId, changes: { title: "Neu" } }, { creatives: [creative({ cta_url: "http://radhaus.example" })] })).safe_summary).toContain("Neu");
  });

  test("a campaign without a creative says how to create one", async () => {
    const error = await refused(preview(CREATIVE_UPDATE, input, { creatives: [] }));
    expect(shown(error, CREATIVE_UPDATE)).toMatchObject({ code: "CONFLICT", detail: "advertising_creative_missing" });
    expect(shown(error, CREATIVE_UPDATE).message).toContain("lege es zuerst an");
  });
});

describe("pause", () => {
  test("the preview says that the paid term keeps running and nothing is refunded", async () => {
    const { safe_summary, bound } = await preview(PAUSE, { campaign_id: campaignId }, { campaign: campaign({ status: "active", booking: running() }) });
    for (const words of ["Frühjahrscheck", "08.02.2027", "auch wenn du pausierst", "Erstattung"]) expect(safe_summary).toContain(words);
    expect(bound).toEqual({ status: "active", booking_id: bookingId, ends_on: "2027-02-08" });
    const planned = await preview(PAUSE, { campaign_id: campaignId }, { campaign: campaign({ status: "scheduled", booking: running({ starts_on: "2027-01-10" }) }) });
    expect(planned.safe_summary).toContain("Beginn am 10.01.2027 bleibt");
  });

  test("the confirmation pauses; any other state is refused", async () => {
    const path = `/campaigns/${campaignId}/pause`;
    const world = { campaign: campaign({ status: "active", booking: running() }), answers: { [`POST ${path}`]: json(campaign({ status: "paused", paused_by: "advertiser", booking: running() })) } };
    const { result, service } = await run(PAUSE, { campaign_id: campaignId }, world, { status: "active", booking_id: bookingId, ends_on: "2027-02-08" });
    expect(service.writes()).toEqual([{ method: "POST", path, query: {}, body: null }]);
    expect(result).toMatchObject({ status: "paused", paused_by: "advertiser" });
    for (const status of ["draft", "approved", "paused", "completed"]) {
      expect((await refused(preview(PAUSE, { campaign_id: campaignId }, { campaign: campaign({ status }) }))).detail).toBe(`advertising_campaign_state (status: ${status})`);
    }
  });
});

describe("cancel the offer (§ 6.4)", () => {
  const open = { campaign: campaign({ status: "approved", booking: booking() }) };

  test("the preview names the offer; the confirmation cancels exactly this booking", async () => {
    const { safe_summary, bound } = await preview(CANCEL, { campaign_id: campaignId }, open);
    for (const words of ["Startseite 30", "790,00 € zzgl. USt", "20.01.2027", "kostet dich nichts", "bleibt gespeichert"]) expect(safe_summary).toContain(words);
    expect(bound).toEqual({ status: "approved", booking_id: bookingId, price_cents: 79_000 });
    const path = `/bookings/${bookingId}/cancel`;
    const { result, service } = await run(CANCEL, { campaign_id: campaignId }, { ...open, answers: { [`POST ${path}`]: json(booking({ status: "cancelled_by_user", cancelled_at: "2027-01-07T09:00:00Z" })) } }, bound);
    expect(service.writes()).toEqual([{ method: "POST", path, query: {}, body: null }]);
    expect(result).toMatchObject({ id: bookingId, status: "cancelled_by_user" });
  });

  test("the way to a new offer depends on the state of the ad (§ 4.2)", async () => {
    const ways: Array<[string, string]> = [
      ["approved", "Ein neues Angebot kannst du danach jederzeit anfragen"],
      ["pending_review", "Ein neues Angebot kannst du anfragen, sobald Comvenio die Anzeige freigegeben hat"],
      ["rejected", "Ein neues Angebot fragst du an, indem du die Anzeige erneut einreichst"],
    ];
    for (const [status, way] of ways) {
      const { safe_summary, bound } = await preview(CANCEL, { campaign_id: campaignId }, { campaign: campaign({ status, booking: booking() }) });
      expect(safe_summary).toContain(way);
      for (const [other, words] of ways) if (other !== status) expect(safe_summary).not.toContain(words);
      expect(bound.status).toBe(status);
    }
  });

  test("a new offer since the preview is never cancelled unseen", async () => {
    const service = marketing({ campaign: campaign({ status: "approved", booking: booking({ id: newBookingId }) }) });
    const error = await refused(toolSet(service).execute({ ...call(CANCEL, { campaign_id: campaignId }), bound: { status: "approved", booking_id: bookingId, price_cents: 79_000 } }));
    expect(error.detail).toBe("advertising_changed");
    expect(service.writes()).toEqual([]);
  });

  test("paid is binding, and without an open offer there is nothing to cancel", async () => {
    for (const paid of [booking({ is_paid: true, paid_on: "2027-01-08" }), running()]) {
      expect((await refused(preview(CANCEL, { campaign_id: campaignId }, { campaign: campaign({ status: "approved", booking: paid }) }))).detail).toBe("advertising_booking_paid");
    }
    for (const none of [null, booking({ status: "cancelled_by_user" }), booking({ status: "cancelled_by_admin" }), booking({ status: "completed", is_paid: true }), legacy(), legacy({ status: "pending_payment" })]) {
      expect((await refused(preview(CANCEL, { campaign_id: campaignId }, { campaign: campaign({ status: "approved", booking: none }) }))).detail).toBe("advertising_no_open_offer");
    }
    // Paid between preview and confirmation: the service refuses, the reason arrives.
    const late = await refused(run(CANCEL, { campaign_id: campaignId }, { ...open, answers: { [`POST /bookings/${bookingId}/cancel`]: json({ detail: { code: "booking_paid" } }, 409) } }, { status: "approved", booking_id: bookingId, price_cents: 79_000 }));
    expect(shown(late, CANCEL)).toMatchObject({ code: "CONFLICT", detail: "advertising_booking_paid" });
    // Withdrawn by Comvenio in the same moment, or a row from before v2.
    for (const detail of [{ code: "booking_state", status: "cancelled_by_admin" }, { code: "booking_legacy" }]) {
      const gone = await refused(run(CANCEL, { campaign_id: campaignId }, { ...open, answers: { [`POST /bookings/${bookingId}/cancel`]: json({ detail }, 409) } }, { status: "approved", booking_id: bookingId, price_cents: 79_000 }));
      expect(shown(gone, CANCEL)).toMatchObject({ code: "CONFLICT", detail: "advertising_no_open_offer" });
    }
  });
});

describe("ask for a new offer (§ 4.2)", () => {
  const path = `/campaigns/${campaignId}/request-offer`;

  test("after a cancelled offer: the preview names the package and that no new review is needed", async () => {
    const world = { campaign: campaign({ status: "approved", booking: booking({ status: "cancelled_by_user" }) }) };
    const { safe_summary, bound } = await preview(REQUEST, { campaign_id: campaignId }, world);
    for (const words of ["Startseite 30", "790,00 € zzgl. USt", "nicht neu geprüft", "bindet dich nicht"]) expect(safe_summary).toContain(words);
    const { result, service } = await run(REQUEST, { campaign_id: campaignId }, { ...world, answers: { [`POST ${path}`]: json(campaign({ status: "approved", offer_requested_at: "2027-01-09T09:00:00Z" })) } }, bound);
    expect(service.writes()).toEqual([{ method: "POST", path, query: {}, body: null }]);
    expect(result.offer_requested_at).toBe("2027-01-09T09:00:00Z");
  });

  test("an expired offer ends with it, and the preview says so", async () => {
    const { safe_summary, bound } = await preview(REQUEST, { campaign_id: campaignId }, { campaign: campaign({ status: "approved", booking: booking({ offer_expired: true }) }) });
    expect(safe_summary).toContain("Das abgelaufene Angebot über 790,00 € zzgl. USt endet damit");
    expect(bound.ending_booking_id).toBe(bookingId);
  });

  test("a request that already lies with Comvenio is named", async () => {
    const waiting = await preview(REQUEST, { campaign_id: campaignId }, { campaign: campaign({ status: "approved", offer_requested_at: "2027-01-09T23:30:00Z" }) });
    expect(waiting.safe_summary).toContain("Deine Anfrage vom 10.01.2027 liegt schon bei Comvenio");
    // An expired offer still has to end, whatever a later submission noted.
    const expired = await preview(REQUEST, { campaign_id: campaignId }, { campaign: campaign({ status: "approved", offer_requested_at: "2027-01-09T09:00:00Z", booking: booking({ offer_expired: true }) }) });
    expect(expired.safe_summary).not.toContain("liegt schon bei Comvenio");
  });

  test("an open offer is not replaced; paid money is never given up by a request", async () => {
    expect((await refused(preview(REQUEST, { campaign_id: campaignId }, { campaign: campaign({ status: "approved", booking: booking() }) }))).detail).toBe("advertising_offer_open");
    // Paid, not activated, the date of the offer has passed: whatever `offer_expired` says, the money counts.
    for (const offer_expired of [false, true]) {
      const paid = campaign({ status: "approved", booking: booking({ is_paid: true, paid_on: "2027-01-22", offer_valid_until: "2027-01-20", offer_expired }) });
      expect((await refused(preview(REQUEST, { campaign_id: campaignId }, { campaign: paid }))).detail).toBe("advertising_booking_paid");
    }
  });

  test("a booking from before v2 neither blocks a request nor ends with it", async () => {
    for (const status of ["active", "pending_payment"]) {
      const { bound, safe_summary } = await preview(REQUEST, { campaign_id: campaignId }, { campaign: campaign({ status: "approved", booking: legacy({ status }) }) });
      expect(bound.ending_booking_id).toBeNull();
      expect(safe_summary).not.toContain("abgelaufene Angebot");
    }
  });

  test("a package that is no longer offered is said, an outage is not taken for it", async () => {
    const world = { campaign: campaign({ status: "approved" }), packages: [] };
    expect((await preview(REQUEST, { campaign_id: campaignId }, world)).safe_summary).toContain("nicht mehr angeboten; wähle am besten zuerst ein Paket");
    // While the expired offer stands, the package is fixed (§ 5); the request ends the offer first.
    const expired = { ...world, campaign: campaign({ status: "approved", booking: booking({ offer_expired: true }) }) };
    expect((await preview(REQUEST, { campaign_id: campaignId }, expired)).safe_summary).toContain("nicht mehr angeboten; wähle danach ein Paket");
    expect((await refused(preview(REQUEST, { campaign_id: campaignId }, { ...world, answers: { [`GET /packages/${packageId}`]: json({}, 503) } }))).code).toBe("UPSTREAM_UNAVAILABLE");
  });

  test("only an approved ad of a verified account", async () => {
    expect((await refused(preview(REQUEST, { campaign_id: campaignId }))).detail).toBe("advertising_campaign_state (status: draft)");
    expect((await refused(preview(REQUEST, { campaign_id: campaignId }, { campaign: campaign({ status: "approved" }), accounts: [account({ is_verified: false })] }))).detail).toBe("advertising_verification_required");
  });
});

// ── through the connector ────────────────────────────────────────────────

describe("through the connector: preview, action_confirm, one write", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  type Answer = { isError?: boolean; structuredContent: Record<string, any>; content: { type: string; text: string }[]; _meta?: Record<string, any> };
  async function connected<T>(store: InMemoryDomainStateStore, work: (client: Client) => Promise<T>): Promise<T> {
    const transportContext: StatelessTransportContext = {
      provider_request: { request_id: context.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: new Date().toISOString() },
      request: context, capability_snapshot: snapshot(), backend_actor_token: "backend-actor-token-0123456789", risk: "write",
    };
    const server = createRuntimeServer({
      environment: "development", api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth", public_origin: "https://mcpdev.comvenio.app",
      context: transportContext, domain_state_store: store, release_scope: "full_connector_v1",
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
    try {
      return await work(client);
    } finally {
      await client.close();
    }
  }

  test("submit shows the confirmation first and writes once on confirm", async () => {
    const service = marketing({ answers: { [`POST /campaigns/${campaignId}/submit`]: json(campaign({ status: "pending_review" })) } });
    globalThis.fetch = service.fetch;
    const store = new InMemoryDomainStateStore();
    try {
      const first = await connected(store, (client) => client.callTool({
        name: domainToolName(SUBMIT), arguments: { input: { campaign_id: campaignId }, idempotency_key: "b7b7b7b7-0001-4001-8001-000000000001" },
      })) as unknown as Answer;
      expect(first.isError).not.toBe(true);
      expect(first.structuredContent.widget).toBe("confirmation");
      expect(JSON.stringify(first.structuredContent)).toContain("790,00 € zzgl. USt");
      expect(service.writes()).toEqual([]);
      const second = await connected(store, (client) => client.callTool({
        name: "action_confirm", arguments: first._meta?.["comvenio/confirmation"] as Record<string, string>,
      })) as unknown as Answer;
      expect(second.isError).not.toBe(true);
      expect(second.structuredContent.result.status).toBe("pending_review");
      expect(service.writes()).toHaveLength(1);
      // Confirmed twice, once more after the answer and once in the same moment: still one write.
      const again = await Promise.all([0, 1].map(() => connected(store, (client) => client.callTool({
        name: "action_confirm", arguments: first._meta?.["comvenio/confirmation"] as Record<string, string>,
      })))) as unknown as Answer[];
      expect(again).toHaveLength(2);
      expect(service.writes()).toHaveLength(1);
    } finally {
      await store.close();
    }
  });

  test("offered on development with its label, absent on production", () => {
    const dev = publishedRuntimeToolNames("development", "full_connector_v1");
    const prod = publishedRuntimeToolNames("production", "full_connector_v1");
    for (const id of ALL) {
      expect(dev).toContain(domainToolName(id));
      expect(prod).not.toContain(domainToolName(id));
    }
    expect(fullDomainReviewToolSummaries("development").find((tool) => tool.name === domainToolName(SUBMIT))?.title).toContain("Plattformwerbung");
  });
});

// ── words and documentation ──────────────────────────────────────────────

describe("reasons and documentation", () => {
  const REASONS: Array<[Parameters<typeof publicReasonSentence>[0], string]> = [
    ["PERMISSION_DENIED", "advertising_access_required"], ["PERMISSION_DENIED", "advertising_verification_required"], ["CONFLICT", "advertising_club_sponsor"],
    ["CONFLICT", "advertising_campaign_state"], ["VALIDATION_FAILED", "advertising_campaign_incomplete"], ["CONFLICT", "advertising_creative_exists"],
    ["CONFLICT", "advertising_creative_missing"], ["VALIDATION_FAILED", "advertising_invalid_link"], ["CONFLICT", "advertising_booking_exists"],
    ["CONFLICT", "advertising_booking_paid"], ["CONFLICT", "advertising_paused_by_platform"], ["CONFLICT", "advertising_no_open_offer"],
    ["CONFLICT", "advertising_offer_open"], ["CONFLICT", "advertising_changed"], ["VALIDATION_FAILED", "advertising_package_not_available"],
    ["VALIDATION_FAILED", "advertising_too_many_categories"], ["VALIDATION_FAILED", "advertising_start_in_past"],
    ["VALIDATION_FAILED", "advertising_business_confirmation_required"], ["VALIDATION_FAILED", "advertising_paid_before_offer"],
  ];

  test("each reason has its sentence in German and English and a row in the error list", () => {
    const de = readFileSync(resolve(repo, "docs/fehlerbilder.md"), "utf8");
    const en = readFileSync(resolve(repo, "docs/en/fehlerbilder.md"), "utf8");
    for (const [code, reason] of REASONS) {
      expect([reason, publicReasonSentence(code, reason, "de")]).not.toEqual([reason, null]);
      expect([reason, publicReasonSentence(code, reason, "en")]).not.toEqual([reason, null]);
      expect(de).toContain(reason);
      expect(en).toContain(reason);
    }
  });

  test("the sentences name no action and no field", () => {
    for (const [code, reason] of REASONS) {
      for (const language of ["de", "en"] as const) expect([reason, publicReasonSentence(code, reason, language)]).toEqual([reason, expect.not.stringMatching(INTERNAL)]);
    }
  });

  test("a paid booking: the pause is offered only for an ad that is planned or running (§ 4.2)", () => {
    expect(publicReasonSentence("CONFLICT", "advertising_booking_paid", "de")).toContain("Sobald sie geplant ist oder läuft, kannst du sie pausieren");
    expect(publicReasonSentence("CONFLICT", "advertising_booking_paid", "en")).toContain("Once it is planned or running, you can pause it");
  });

  test("a refusal of these actions never opens the reason of another action", () => {
    const error = { code: "PERMISSION_DENIED", message: "x", detail: "advertising_access_required", request_id: context.request_id, retryable: false };
    const answer = publicToolError(context, "https://mcpdev.comvenio.app", Object.assign(new Error("x"), error), "read", "cai.member.01.list");
    expect((answer.structuredContent as Record<string, unknown>).detail).toBeUndefined();
  });

  test("the article names every action, the own account, the price rule and what Comvenio does itself", () => {
    const de = readFileSync(resolve(repo, "docs/plattformwerbung.md"), "utf8");
    const en = readFileSync(resolve(repo, "docs/en/plattformwerbung.md"), "utf8");
    for (const id of ALL) {
      expect(de).toContain(id);
      expect(en).toContain(id);
    }
    for (const words of ["zzgl. USt", "Einblendungen", "14 Tage", "Nur DEV", "Privatperson", "business_confirmed_at", "Was du nicht nennst, bleibt"]) expect(de).toContain(words);
    for (const words of ["DEV only", "private person", "business_confirmed_at", "What you do not name stays"]) expect(en).toContain(words);
    for (const key of ADVERTISING_CATEGORIES) expect(de).toContain(key);
  });
});
