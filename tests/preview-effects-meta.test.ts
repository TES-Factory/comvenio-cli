// finance-audit-assignment v1.3 § 5, T10: the typed effects of a preview (may_confirm) travel in
// _meta["comvenio/preview"] beside the confirmation widget; the client hands them to the output as
// preview_effects, so `finance run audit-assignment create` shows may_confirm and its hints.
import { describe, expect, test } from "bun:test";

import { CliConnectorClient } from "../src/mcp/client.ts";

function client(result: object) {
  return new CliConnectorClient({
    endpoint: "https://mcp.comvenio.app/cli",
    access_token: "token",
    fetch: (async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { id: string; method: string };
      return Response.json({ jsonrpc: "2.0", id: body.id, result });
    }) as typeof fetch,
  });
}

describe("preview effects from _meta", () => {
  test("may_confirm false with its hint appears in the result of a preview", async () => {
    const effects = [{ type: "audit_assignment_create", may_confirm: false, confirm_hints: ["valid_until_not_after_period_end"] }];
    const answer = await client({
      structuredContent: { widget: "confirmation" },
      _meta: { "comvenio/confirmation": { preview_id: "p-1", confirmation_token: "t".repeat(43), idempotency_key: "k" }, "comvenio/preview": { effects } },
    }).callTool("cv_finance_48_audit_assignment", {});
    expect(answer.preview_effects).toEqual(effects);
    expect(answer.confirmation).toMatchObject({ preview_id: "p-1" });
  });

  test("an answer without effects stays as it was", async () => {
    const answer = await client({ structuredContent: { widget: "confirmation" } }).callTool("cv_x", {});
    expect(answer).not.toHaveProperty("preview_effects");
  });
});
