import { describe, expect, test } from "bun:test";

import { createComvenioApiClient } from "@comvenio/comvenio-client";
import type { RequestContext } from "@comvenio/connector-contracts";
import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import { K7_ACTION_HANDLERS } from "../src/tools/identity-club-member-team-role/handlers.ts";
import { k7SafeSummary } from "../src/domain-runtime.ts";

// Contract pii-scrub v1 (finding B-2026-12-13-1-25): count and blank contact values in stock audit entries.
const clubId = "11111111-1111-4111-8111-111111111111";
const afterId = "22222222-2222-4222-8222-222222222222";
const COUNT = "cai.audit.01.pii_scrub_count" as const;
const RUN = "cai.audit.02.pii_scrub_run" as const;

type Handler = NonNullable<(typeof K7_ACTION_HANDLERS)[typeof COUNT]>;
type Args = Parameters<Handler>;

function recorder(answer: unknown = { dry_run: true }) {
  const requests: Record<string, unknown>[] = [];
  const client = { request: async (request: Record<string, unknown>) => { requests.push(request); return answer; } } as unknown as Args[2];
  return { requests, client };
}

async function call(actionId: typeof COUNT | typeof RUN, raw: Record<string, unknown>) {
  const { requests, client } = recorder();
  const input = K7_ACTION_SCHEMAS[actionId].input.parse(raw) as Args[0];
  await K7_ACTION_HANDLERS[actionId]!(input, { surface: "cli", club_id: clubId } as Args[1], client);
  return requests;
}

const report = {
  dry_run: true,
  batches: 1,
  scanned_entries: 7,
  affected_entries: 5,
  updated_entries: 0,
  unreadable_entries: 1,
  by_target_type: { event_contact: { phone: 2, email: 1 }, club_event_invitation: { external_email: 1 } },
  next_after_id: null,
};

describe("pii-scrub v1 § 2: actions of the domain audit", () => {
  test("count is a read without confirmation on the admin route of the log service", () => {
    const definition = K7_ACTION_DEFINITIONS[COUNT];
    expect(definition.domain).toBe("audit");
    expect(definition.backend_routes).toHaveLength(1);
    expect(definition.backend_routes[0]).toMatchObject({ method: "POST", service: "log", normalized_path_template: "/logs/admin/pii-scrub", purpose: "read" });
    expect(definition.risk_class).toBe("read");
    expect(definition.confirmation).toBe("none");
    expect(definition.required_scopes).toEqual(["admin.write"]);
    expect(definition.publication_state).toBe("implemented");
  });

  test("run is a critical write that needs action confirm", () => {
    const definition = K7_ACTION_DEFINITIONS[RUN];
    expect(definition.domain).toBe("audit");
    expect(definition.backend_routes).toEqual([
      expect.objectContaining({ method: "POST", service: "log", normalized_path_template: "/logs/admin/pii-scrub", purpose: "mutation" }),
    ]);
    expect(definition.risk_class).toBe("critical_write");
    expect(definition.confirmation).toBe("required");
    expect(definition.required_scopes).toEqual(["admin.write"]);
  });

  test("count always sends dry_run true and only the named fields", async () => {
    expect((await call(COUNT, { club_id: clubId }))[0]).toMatchObject({ method: "POST", service: "log", path: "/logs/admin/pii-scrub", body: { dry_run: true } });
    const [request] = await call(COUNT, { club_id: clubId, target_types: ["event_contact"], batch_size: 200, after_id: afterId, max_batches: 3 });
    expect(request!.body).toEqual({ dry_run: true, target_types: ["event_contact"], batch_size: 200, after_id: afterId, max_batches: 3 });
  });

  test("run always sends dry_run false with its target types", async () => {
    const [request] = await call(RUN, { club_id: clubId, target_types: ["event_contact", "event_attendee_registration"] });
    expect(request).toMatchObject({ method: "POST", service: "log", path: "/logs/admin/pii-scrub" });
    expect(request!.body).toEqual({ dry_run: false, target_types: ["event_contact", "event_attendee_registration"] });
  });

  test("input is strict: no dry_run field, run needs target types, bounds hold", () => {
    const count = K7_ACTION_SCHEMAS[COUNT].input;
    const run = K7_ACTION_SCHEMAS[RUN].input;
    expect(() => count.parse({ club_id: clubId, dry_run: false })).toThrow();
    expect(() => run.parse({ club_id: clubId, dry_run: true, target_types: ["event_contact"] })).toThrow();
    expect(() => run.parse({ club_id: clubId })).toThrow();
    expect(() => run.parse({ club_id: clubId, target_types: [] })).toThrow();
    expect(() => run.parse({ club_id: clubId, target_types: ["a b"] })).toThrow();
    expect(() => run.parse({ club_id: clubId, target_types: ["x".repeat(65)] })).toThrow();
    expect(() => run.parse({ club_id: clubId, target_types: Array.from({ length: 51 }, (_, i) => `t${i}`) })).toThrow();
    expect(() => count.parse({ club_id: clubId, batch_size: 0 })).toThrow();
    expect(() => count.parse({ club_id: clubId, batch_size: 5001 })).toThrow();
    expect(() => count.parse({ club_id: clubId, max_batches: 0 })).toThrow();
    expect(() => count.parse({ club_id: clubId, after_id: "nicht-uuid" })).toThrow();
  });

  test("output keeps only numbers, the six field names and the cursor", async () => {
    for (const actionId of [COUNT, RUN]) {
      const { client } = recorder({
        ...report,
        values: ["+49 170 5550101"],
        by_target_type: { event_contact: { phone: 2, email: 1, note: 4 }, club_event_invitation: { external_email: 1 } },
      });
      const raw = actionId === RUN ? { club_id: clubId, target_types: ["event_contact"] } : { club_id: clubId };
      const input = K7_ACTION_SCHEMAS[actionId].input.parse(raw) as Args[0];
      const answer = await K7_ACTION_HANDLERS[actionId]!(input, { surface: "cli", club_id: clubId } as Args[1], client);
      const out = K7_ACTION_SCHEMAS[actionId].output.parse(answer) as Record<string, unknown>;
      expect(out).toEqual({
        ...report,
        by_target_type: [{ target_type: "event_contact", phone: 2, email: 1 }, { target_type: "club_event_invitation", external_email: 1 }],
      });
      expect(JSON.stringify(out)).not.toContain("5550101");
    }
  });

  test("output refuses a value where a number belongs", () => {
    expect(() => K7_ACTION_SCHEMAS[COUNT].output.parse({ ...report, by_target_type: [{ target_type: "event_contact", phone: "+49 170 5550101" }] })).toThrow();
    expect(() => K7_ACTION_SCHEMAS[COUNT].output.parse({ ...report, by_target_type: [], scanned_entries: "festwirt@example.org" })).toThrow();
  });

  test("the preview of a run names the target types and that nothing is deleted", () => {
    const summary = k7SafeSummary(RUN, { club_id: clubId, target_types: ["event_contact"] });
    expect(summary).toContain("event_contact");
    expect(summary).toContain("[geleert]");
    expect(summary).toContain("gelöscht wird nichts");
  });
});

describe("pii-scrub v1 § 1.3: the switch is off", () => {
  const rc = (): RequestContext => ({
    request_id: "e1e1e1e1-1111-4111-8111-111111111111", surface: "cli", provider: null,
    subject_id: "33333333-3333-4333-8333-333333333333", oauth_grant_id: "e2e2e2e2-2222-4222-8222-222222222222",
    club_id: clubId, department_id: null, scopes: ["admin.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
  });
  const refusal = (service: string) => createComvenioApiClient({ gatewayBaseUrl: "https://api.example.test" }, {
    fetch: (async () => Response.json({ detail: { code: "pii-scrub-disabled" } }, { status: 403 })) as unknown as typeof fetch,
  }).request({ method: "POST", service, path: "/logs/admin/pii-scrub", body: { dry_run: false, target_types: ["event_contact"] }, context: rc() })
    .then(() => null, (caught: unknown) => caught as { code?: string; detail?: string; nothing_written?: boolean });

  test("403 pii-scrub-disabled of the log service is a refusal with nothing written", async () => {
    expect(await refusal("log")).toMatchObject({ code: "CONFLICT", detail: "pii_scrub_disabled" });
  });

  test("the same 403 of another service stays a permission refusal", async () => {
    expect((await refusal("user"))?.code).toBe("PERMISSION_DENIED");
  });
});
