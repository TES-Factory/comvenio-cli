// event-service #247 (simulation fest-planer-worker 2026-12-11), open points on the connector side:
// (1) template_apply skips a day or program item outside the festival with OUTSIDE_FESTIVAL; the
//     connector reported it as OTHER.
// (2) The confirmation preview of template_apply said "creates 0, updates 1" although the template
//     creates festival days, areas, program items and tasks. The exact number is only known after
//     the service ran (existing rows are skipped), so the preview names what it creates and says the
//     count is unknown, instead of a fixed 0 creates / 1 update.
import { describe, expect, test } from "bun:test";

import { previewImpact } from "../src/domain-runtime.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { EventConfirmationPolicy } from "../src/tools/event-plan/preview-confirmation.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

const FE = "cai.event.31.festival_kinds_profile_template_apply" as const;
const club = "11111111-1111-4111-8111-111111111111";
const event = "22222222-2222-4222-8222-222222222222";
const context = { club_id: club, subject_id: "44444444-4444-4444-8444-444444444444", request_id: "synthetic" } as any;
const festival = { id: event, club_id: club, title: "FEST-SIM Gründungsfest", status: "planned", visibility_scope: "public", start_time: "2027-06-12T18:00:00+02:00", end_time: null };
const client = { request: async () => festival } as any;
const definition = K8_ACTION_DEFINITIONS[FE];
const operation = definition.operations.template_apply!;

function input(raw: Record<string, unknown> = {}) {
  return K8_ACTION_SCHEMAS[FE].input.parse({ club_id: club, operation: "template_apply", event_id: event, kind: "festival", ...raw }) as any;
}

async function previewOf(raw: Record<string, unknown> = {}) {
  const built = await buildEventPreview(definition, operation, input(raw), context, client);
  const result = await new EventConfirmationPolicy().confirmOrPreview(
    { mutation: { definition, operation, input: input(raw), context, capability_snapshot: {} as any }, ...built, confirmation: null },
    async () => ({}),
  );
  const parsed = K8_ACTION_SCHEMAS[FE].output.safeParse(result);
  expect(parsed.success).toBe(true);
  return (parsed.data as any).preview as Record<string, any>;
}

describe("template_apply skip codes", () => {
  test("OUTSIDE_FESTIVAL stays its own code, it is not OTHER", async () => {
    const answer = { created_days: [], created_areas: [], created_program_items: [], created_task_ids: [], skipped: [
      { what: "day", name: "Montag", reason: "OUTSIDE_FESTIVAL" },
      { what: "program", name: "Frühschoppen", reason: "OUTSIDE_FESTIVAL" },
    ] };
    const fake = { request: async (r: any) => (r.method === "GET" ? festival : answer) } as any;
    const result = await executeK8Operation(FE, "template_apply", input(), context, fake);
    expect((result as any).skipped).toEqual([
      { what: "day", name: "Montag", code: "OUTSIDE_FESTIVAL" },
      { what: "program", name: "Frühschoppen", code: "OUTSIDE_FESTIVAL" },
    ]);
    expect(K8_ACTION_SCHEMAS[FE].output.safeParse(result).success).toBe(true);
  });
});

describe("template_apply confirmation preview", () => {
  test("names what it creates and says the count is known only afterwards", async () => {
    const preview = await previewOf();
    expect(preview.safe_summary).toContain("legt Festtage, Bereiche, Programmpunkte und Aufgaben an");
    expect(preview.affected_known).toBe(false);
    expect(preview.effects).toContainEqual({ type: "template_apply", parts: ["days", "areas", "program", "checklist"] });
  });

  test("the switches narrow the list", async () => {
    const preview = await previewOf({ create_program: false, create_checklist: false });
    expect(preview.safe_summary).toContain("legt Festtage und Bereiche an");
    expect(preview.safe_summary).not.toContain("Programmpunkte");
    expect(preview.effects).toContainEqual({ type: "template_apply", parts: ["days", "areas"] });
  });

  test("with every switch off it creates nothing, and says so with the exact count 0", async () => {
    const preview = await previewOf({ create_days: false, create_areas: false, create_program: false, create_checklist: false });
    expect(preview.safe_summary).toContain("legt nichts an");
    expect(preview.affected_known).toBeUndefined();
    expect(preview.affected_count).toBe(0);
  });

  test("the impact of the confirmation view is not 'creates 0, updates 1'", async () => {
    const preview = await previewOf();
    const impact = previewImpact(definition, operation, preview as any);
    expect(impact.updates).toBe(0);
    expect(impact.affected_known).toBe(false);
    expect(impact.summary).toContain("Legt Festtage, Bereiche, Programmpunkte und Aufgaben an");
    expect(impact.summary).toContain("Anzahl erst nach Ausführung bekannt");
  });

  test("another preview keeps its impact (no own count, no own sentence)", () => {
    const series = { source_action: "series list|show|create|update|delete|materialize" } as any;
    expect(previewImpact(series, { operation: "delete" } as any, {} as any)).toMatchObject({ deletes: 1, affected_total: 1 });
    expect(previewImpact(series, { operation: "update" } as any, { affected_known: false } as any).summary)
      .toBe("Eine kritische Comvenio-Wirkung wird ausgeführt. Anzahl erst nach Ausführung bekannt.");
  });
});
