// Simulation 2026-12-07 finding S3: the confirmed festival operations (guest-club invite,
// resend and cancel, parade set, template apply) failed already at the preview with
// UPSTREAM_UNAVAILABLE "Der Fachservice hat keine freigegebene Event-/Plan-Antwort geliefert."
// Cause: K8ToolSet.execute checks every result, also the preview block of
// EventConfirmationPolicy, against the published output schema of the action
// (tool-sets.ts). The typed outputs of cai.event.29/30/31 knew no preview block, so the
// check failed before any write. This test builds the real preview of every operation with
// execution_gate "event_confirmation" and checks it against the published output schema.
import { describe, expect, test } from "bun:test";

import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { EventConfirmationPolicy } from "../src/tools/event-plan/preview-confirmation.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const context = { club_id: club, subject_id: "44444444-4444-4444-8444-444444444444", request_id: "synthetic" } as any;
const request = "33333333-3333-4333-8333-333333333333";
const post = "55555555-5555-4555-8555-555555555555";
const report = "66666666-6666-4666-8666-666666666666";
const mergeRun = "77777777-7777-4777-8777-777777777777";
const planHash = "c".repeat(64);
const client = {
  // The festival of the selected club: the festival previews check it first (catering stage B, codex finding 1).
  // The festival requests' preview reads the club's list of requests instead (event-anfrage v1 § 3.3).
  request: async (r: any) => r.service === "club" && r.path === `/clubs/${club}/event-anfragen`
    ? [{ id: request, event_id: event, fest_titel: "FEST-SIM Gründungsfest", zweck: "sponsor", status: "offen" }]
    // The guest-club operations of v6 § 11 read the capabilities before the preview (§ 6.7).
    // The moderation of the guest feed (guest-feed v2.1): the post and its report must stand in the event's list.
    : r.path === `/event-feed/${event}/moderation`
    ? [{ id: post, body: "Hallo", author_name: "Gast", moderation_status: "pending", pruefung: "unauffaellig", freigabe_stand: "2027-06-13T10:00:00Z", meldungen: [{ id: report, grund: "sonstiges", begruendung: "x", sperrt: true }] }]
    : r.path === `/events/areas/by-event/${event}`
    ? []
    // The merge of the day areas (festival-areas v1 § 7.4): run and rollback read the runs; a run that ran passes both previews.
    : r.path === `/events/${event}/areas/merge`
    ? { festival_id: event, areas_merged_at: null, wird_umgestellt: false, laeufe: [{ merge_run_id: mergeRun, status: "gelaufen", plan_hash: planHash, created_at: null, gesperrt: 0 }] }
    // The check of the short address (event-kurzadresse v1 § 4.6): the preview of set asks it first.
    : r.path === `/events/${event}/public-address/check`
    ? { ok: true, normalized: { path: "gruendungsfest", subpage_names: {} }, problems: [] }
    // An order from Comvenio Studio (publication v1 § 7.2): confirm, reject and withdraw read it before the preview.
    : r.path === `/events/${event}/studio-publications/${post}`
    ? { id: post, state: "submitted", target: { kind: "event_page", event_id: event, phase: null }, target_key: `event_page:${event}:general`, sha256: "d".repeat(64), content_sha256: "e".repeat(64), activation: { mode: "immediate", at: null }, phase_rows: [] }
    // The announcement's own preview (festival-announcement v1.1 § 2.6).
    : r.path === `/events/${event}/announcements/vorschau`
    ? { vorschau_id: post, adressiert: 31, gueltig_bis: "2027-06-12T18:05:00+02:00", push: { title: "Durchsage: FEST-SIM Gründungsfest", body: "TEST" } }
    // A view code of the guest club's own page (guest-clubs v6 § 2.3): the own invitation and its codes, never the event.
    : r.path === `/events/${event}/guest-clubs/mine`
    ? [{ id: post, invited_club_id: club, festival_title: "FEST-SIM Gründungsfest" }]
    : r.path === `/events/${event}/guest-clubs/${post}/account-view-codes`
    ? [{ id: report, created_at: "2027-01-01T10:00:00Z", created_via: "account", read_until: null, revoked: false }]
    // One point of the 3D model (event-lageplan-3d v6.1 § 3): the plan's event, the model, the model of the page.
    : r.path === `/events/map-plans/${post}/map`
    ? { plan: { id: post, event_id: event } }
    : r.path === `/events/map-plans/${post}/model`
    ? { etag: '"v1"', stale: false, groups: [{ id: "essen", name: "Essen" }], points: [{ area_id: report, group: null, position: [1, 2, 3], image: [10, 20] }] }
    : r.path === `/public/map-plans/${post}/model`
    ? { groups: [], points: [{ area_id: report }] }
    // The club's Instagram connections (fest-social-publishing v1 § 2).
    : r.path === `/clubs/${club}/social-connections`
    ? { available: true, connections: [{ id: post, instagram_username: "beispielverein", status: "active", lock_reason: null }] }
    : r.path === `/events/${event}/guest-capabilities`
    ? { guest_clubs: "v6", public_sections: "v4", catering: "v4.2", lageplan: "v5", view_codes_enabled: false }
    : ({ id: event, club_id: club, title: "FEST-SIM Gründungsfest", status: "planned", visibility_scope: "public", start_time: "2027-06-12T18:00:00+02:00", end_time: null }),
} as any;

const confirmed = Object.values(K8_ACTION_DEFINITIONS).flatMap((definition) =>
  Object.values(definition.operations)
    .filter((operation) => operation.execution_gate === "event_confirmation")
    .map((operation) => [definition, operation] as const));

describe("the preview of every confirmed event operation fits its published output", () => {
  test("there are confirmed festival operations to check", () => {
    const names = confirmed.map(([definition, operation]) => `${definition.action_id}:${operation.operation}`);
    for (const name of [
      "cai.event.29.guest_club_list_invite_resend_update_cancel_respond:invite",
      "cai.event.29.guest_club_list_invite_resend_update_cancel_respond:resend",
      "cai.event.29.guest_club_list_invite_resend_update_cancel_respond:cancel",
      "cai.event.30.parade_get_set_export:set",
      "cai.event.31.festival_kinds_profile_template_apply:template_apply",
      // Festival catering (contract event-festival-catering v1 § 7, v2 § 4).
      "cai.event.32.meal_get_set_orders_summary_export_order:set",
      "cai.event.32.meal_get_set_orders_summary_export_order:order",
      "cai.event.33.own_group_get_set:set",
      "cai.event.34.table_suggest_confirm:confirm",
      // catering v3 § 2.2
      "cai.event.34.table_suggest_confirm:release",
      // catering supply v1 § 12.2, § 12.14 (stage B)
      "cai.event.32.meal_get_set_orders_summary_export_order:allergen_release",
      "cai.event.32.meal_get_set_orders_summary_export_order:shopping_generate",
    ]) expect(names).toContain(name);
  });

  for (const [definition, operation] of confirmed) {
    test(`${definition.action_id} ${operation.operation}`, async () => {
      const input = { club_id: club, operation: operation.operation, event_id: event, anfrage_id: request, post_id: post, report_id: report, entscheidung: "bleibt", begruendung: "Passt.", merge_run_id: mergeRun, plan_hash: planHash, text: "TEST", ziel: "alle", path: "Gründungsfest", preview_title: "TEST", preview_description: "TEST", name: "sommerfest", key: "map", guest_club_id: post, code_id: report, plan_id: post, area_id: report, expected_etag: "v1", position: [4, 5, 6], image: [30, 40], group: "essen", connection_id: post, publication_id: post, reason_text: "TEST" };
      const preview = await buildEventPreview(definition, operation, input, context, client);
      let wrote = false;
      const result = await new EventConfirmationPolicy().confirmOrPreview(
        { mutation: { definition, operation, input, context, capability_snapshot: {} as any }, ...preview, confirmation: null },
        async () => { wrote = true; return {}; },
      );
      expect(wrote).toBe(false);
      expect((result as any).confirmation_required).toBe(true);
      const parsed = K8_ACTION_SCHEMAS[definition.action_id].output.safeParse(result);
      expect(parsed.success).toBe(true);
      // The block reaches the caller whole: preview_id and token are what `action confirm` needs.
      expect((parsed.data as any).preview.preview_id).toBe((result as any).preview.preview_id);
      expect((parsed.data as any).preview.confirmation_token).toBe((result as any).preview.confirmation_token);
    });
  }
});
