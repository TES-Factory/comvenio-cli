// cai.homepage.01.preview with a design snapshot: the club-service preview
// (PreviewCreateRequest) stores design_settings and ttl_hours next to the tabs, so a
// new design can be judged in the preview before anything is written live.
import type { CapabilitySnapshot } from "@comvenio/auth";
import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import { describe, expect, test } from "bun:test";

import { K12_ACTION_SCHEMAS } from "../src/tools/content-homepage-news-data/schemas.ts";
import { createK12ToolSets } from "../src/tools/content-homepage-news-data/tool-sets.ts";

const clubId = "33333333-3333-4333-8333-333333333333";
const previewId = "99999999-9999-4999-8999-999999999999";
const tabs = [{ label: "Start", slug: "start", position: 0, visibility_scope: "public", sections: [] }];
const design = { homepage_template: "flex", tokens: { palette: { ink: "#0B1215", surface: "#F4F6F5" } } };

const context: RequestContext = {
  request_id: "11111111-1111-4111-8111-111111111111",
  surface: "mcp",
  provider: "anthropic",
  subject_id: "22222222-2222-4222-8222-222222222222",
  oauth_grant_id: "55555555-5555-4555-8555-555555555555",
  club_id: clubId,
  department_id: null,
  scopes: ["club.write"],
  capability_version: "A".repeat(43),
  locale: "de-DE",
  timezone: "Europe/Berlin",
};
const capabilitySnapshot: CapabilitySnapshot = {
  subject_id: context.subject_id!,
  member_id: "66666666-6666-4666-8666-666666666666",
  club_id: clubId,
  department_ids: [],
  permissions: { manage_club_settings: true },
  sources: [{ permission_key: "manage_club_settings", allowed: true, scope: "club", department_id: null, assignment_type: "direct" }],
  capability_version: context.capability_version!,
  generated_at: new Date().toISOString(),
  observed_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 60_000).toISOString(),
};

function fakeHomepage(calls: ComvenioApiRequest[]) {
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(request);
      return { preview_id: previewId, expires_at: "2026-12-08T12:00:00Z" } as unknown as T;
    },
  };
  return createK12ToolSets({ client }).homepage;
}

describe("cai.homepage.01.preview — Design-Snapshot", () => {
  const schema = K12_ACTION_SCHEMAS["cai.homepage.01.preview"].input;

  test("nimmt design_settings und ttl_hours an, lehnt fremde Felder und eine Laufzeit über 24 h ab", () => {
    expect(schema.safeParse({ club_id: clubId, tabs }).success).toBe(true);
    expect(schema.safeParse({ club_id: clubId, tabs, design_settings: design, ttl_hours: 24 }).success).toBe(true);
    expect(schema.safeParse({ club_id: clubId, tabs, ttl_hours: 25 }).success).toBe(false);
    expect(schema.safeParse({ club_id: clubId, tabs, ttl_hours: 0 }).success).toBe(false);
    expect(schema.safeParse({ club_id: clubId, tabs, design_snapshot: design }).success).toBe(false);
  });

  test("sendet Design und Laufzeit an die Vorschau-Route des Dienstes", async () => {
    const calls: ComvenioApiRequest[] = [];
    const result = await fakeHomepage(calls).execute({
      action_id: "cai.homepage.01.preview",
      input: { club_id: clubId, tabs, clear_existing: true, design_settings: design, ttl_hours: 24 },
      context,
      capability_snapshot: capabilitySnapshot,
    });
    expect(result.status).toBe("completed");
    expect(calls).toHaveLength(1);
    expect(`${calls[0]!.method} ${calls[0]!.path}`).toBe(`POST /home-config/${clubId}/preview`);
    expect(calls[0]!.body).toEqual({ tabs, clear_existing: true, design_settings: design, ttl_hours: 24 } as never);
  });

  test("jedes Feld wird für sich weitergegeben, null ebenso", async () => {
    for (const [extra, body] of [
      [{ design_settings: design }, { tabs, clear_existing: false, design_settings: design }],
      [{ ttl_hours: 6 }, { tabs, clear_existing: false, ttl_hours: 6 }],
      [{ design_settings: null, ttl_hours: null }, { tabs, clear_existing: false, design_settings: null, ttl_hours: null }],
    ] as const) {
      const calls: ComvenioApiRequest[] = [];
      await fakeHomepage(calls).execute({ action_id: "cai.homepage.01.preview", input: { club_id: clubId, tabs, ...extra }, context, capability_snapshot: capabilitySnapshot });
      expect(calls[0]!.body).toEqual(body as never);
    }
  });

  test("cai.homepage.02.apply bleibt ohne Design-Snapshot: Veröffentlichen schreibt das Design nicht mit", () => {
    const apply = K12_ACTION_SCHEMAS["cai.homepage.02.apply"].input;
    expect(apply.safeParse({ club_id: clubId, tabs }).success).toBe(true);
    expect(apply.safeParse({ club_id: clubId, tabs, design_settings: design }).success).toBe(false);
    expect(apply.safeParse({ club_id: clubId, tabs, ttl_hours: 6 }).success).toBe(false);
  });

  test("ohne Design bleibt der Aufruf wie bisher (nur tabs und clear_existing)", async () => {
    const calls: ComvenioApiRequest[] = [];
    await fakeHomepage(calls).execute({
      action_id: "cai.homepage.01.preview",
      input: { club_id: clubId, tabs },
      context,
      capability_snapshot: capabilitySnapshot,
    });
    expect(calls[0]!.body).toEqual({ tabs, clear_existing: false } as never);
  });
});
