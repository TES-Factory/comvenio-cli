// The club profile answer (cai.club.01 info, cai.club.02 update) must accept what the club-service
// sends as ClubRead. Before 2026-12-11 the answer reused the input rules: subdomain and slug were
// not nullable, so a club without a Comvenio address (every club founded without one) failed the
// answer check after a successful PUT /clubs/<id> (200). The tool set reports a failed answer check
// as UPSTREAM_UNAVAILABLE, which a write turns into OUTCOME_UNKNOWN (simulation on DEV, 2026-12-11).
import { expect, test } from "bun:test";
import { K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/schemas.ts";

const club = "11111111-1111-4111-8111-111111111111";
const user = "22222222-2222-4222-8222-222222222222";

// A ClubRead as the club-service sends it for a freshly founded club (synthetic values).
const clubRead = {
  id: club, name: "Testverein Kirchdorf", description: null, address: "Waldweg 1", city: "Kirchdorf",
  postal_code: "84000", country: null, state: null, phone_number: null, tax_id: "123/456/789",
  register_number: null, legal_form: null, subdomain: null, slug: null, custom_domain: null,
  email_address: "kontakt@example.org", website_url: null, logo_url: null,
  color_theme_1: null, color_theme_2: null, color_theme_3: null, founded_date: null,
  facebook_url: null, instagram_url: null, twitter_url: null, linkedin_url: null, youtube_url: null, tiktok_url: null,
  default_language: "de", default_timezone: "Europe/Berlin", is_demo: false,
  initial_admin_user_id: user, responsible_member_id: null, has_paid_plan: false, plan_type: null,
  plan_expires_at: null, is_verified: false, verified_at: null,
  is_active: true, created_by: user, created_at: "2026-12-11T08:00:00Z", updated_at: "2026-12-11T09:00:00Z",
  deleted_at: null, deleted_by: null, version: 2, settings: null, federation_memberships: [],
  content_responsible_position_id: null, content_responsible_group_id: null, content_responsible_migration_result: null,
};

for (const action of ["cai.club.01.info", "cai.club.02.update"] as const) {
  test(`${action} accepts a ClubRead without subdomain and slug`, () => {
    expect(K7_ACTION_SCHEMAS[action].output.safeParse(clubRead).success).toBe(true);
  });

  test(`${action} accepts stored values the input rules would refuse`, () => {
    const stored = { ...clubRead, name: "N".repeat(200), description: "D".repeat(3_000), color_theme_1: "#abc", logo_url: "/static/logo.png", email_address: "keine Adresse" };
    expect(K7_ACTION_SCHEMAS[action].output.safeParse(stored).success).toBe(true);
  });

  test(`${action} still drops internal fields of the answer`, () => {
    const answer = K7_ACTION_SCHEMAS[action].output.parse(clubRead) as Record<string, unknown>;
    for (const field of ["tax_id", "created_by", "initial_admin_user_id", "settings", "plan_type", "version"]) expect(field in answer).toBe(false);
    expect(answer).toMatchObject({ id: club, city: "Kirchdorf", subdomain: null, slug: null });
  });
}

test("the update input keeps its rules", () => {
  const input = K7_ACTION_SCHEMAS["cai.club.02.update"].input;
  expect(input.safeParse({ club_id: club, changes: { city: "Kirchdorf" } }).success).toBe(true);
  expect(input.safeParse({ club_id: club, changes: { subdomain: null } }).success).toBe(false);
  expect(input.safeParse({ club_id: club, changes: { color_theme_1: "#abc" } }).success).toBe(false);
});
