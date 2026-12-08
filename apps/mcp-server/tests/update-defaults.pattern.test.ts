import { describe, expect, test } from "bun:test";

import { z } from "zod";

import { fullDomainOperationContracts } from "../src/domain-runtime.ts";
import { changesOf, K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { walk, type JsonSchemaNode } from "./support/output-schema.ts";

// Zod 4 fills a default in even inside .partial()/.optional(): an update that names one field
// silently reset every other field with a create default (2026-12-08: a renamed public area became
// non-public; earlier a multi-day festival became a one-day event, fixed for cai.event.04 in fd125bf).

const uuid = "11111111-1111-4111-8111-111111111111";

/** "<action_id> <field>" of every direct field below `changes` that carries a default. */
function defaultsInChanges(rows: readonly { action_id: string; input_schema: unknown }[]): string[] {
  const hits = new Set<string>();
  for (const row of rows) {
    walk(row.input_schema as JsonSchemaNode, "$", (node, _path, key) => {
      if (key !== "changes") return;
      for (const [name, field] of Object.entries(node.properties ?? {})) if ("default" in field) hits.add(`${row.action_id} ${name}`);
    });
  }
  return [...hits].sort();
}

describe("an update changes only the fields it names", () => {
  test("no field below `changes` carries a default — build the changes with changesOf()", () => {
    expect(defaultsInChanges(fullDomainOperationContracts())).toEqual([]);
  });

  test("the detector finds a default behind partial()", () => {
    const schema = z.object({ changes: z.object({ name: z.string(), is_public: z.boolean().default(false) }).partial() });
    expect(defaultsInChanges([{ action_id: "cai.neu.01", input_schema: z.toJSONSchema(schema) }])).toEqual(["cai.neu.01 is_public"]);
  });

  test("renaming an area leaves is_public alone; creating one still defaults to non-public", () => {
    const input = K8_ACTION_SCHEMAS["cai.event.09.area_list_add_show_update_delete_bulk_copy"].input;
    expect(input.parse({ club_id: uuid, operation: "update", area_id: uuid, changes: { name: "Festplatz" } })).toMatchObject({ changes: { name: "Festplatz" } });
    expect(JSON.stringify(input.parse({ club_id: uuid, operation: "update", area_id: uuid, changes: { name: "Festplatz" } }))).not.toContain("is_public");
    expect(input.parse({ club_id: uuid, operation: "add", event_id: uuid, area: { name: "Festplatz" } })).toMatchObject({ area: { is_public: false } });
  });

  test("changesOf keeps the field rules and rejects unknown fields", () => {
    const schema = changesOf(z.object({ capacity: z.number().min(1).default(8) }));
    expect(schema.parse({})).toEqual({});
    expect(schema.safeParse({ capacity: 0 }).success).toBe(false);
    expect(schema.safeParse({ other: 1 }).success).toBe(false);
  });
});
