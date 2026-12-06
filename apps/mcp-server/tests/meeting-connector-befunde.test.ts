// Meeting connector findings of the meeting-hub check on DEV (B5, B6, B8, B15) and the
// contract meeting-validate-right v1 (can_validate gone).
import { describe, expect, test } from "bun:test";

import { createConnectorError } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K9_ACTION_DEFINITIONS } from "../src/tools/meeting-tournament/definitions.ts";
import { executeK9Operation } from "../src/tools/meeting-tournament/handlers.ts";
import { K9_ACTION_SCHEMAS } from "../src/tools/meeting-tournament/schemas.ts";

type Sent = { method: string; path: string; query?: Record<string, string>; body?: unknown };
function recorder() {
  const sent: Sent[] = [];
  const client = { request: async (r: Sent) => { sent.push(r); return {}; } } as never;
  return { sent, client };
}

const protocolAction = "cai.meeting.02.protocol_list_show_create_update_delete_advance_revert_updates_validat";
const decisionAction = "cai.meeting.06.decision_create_agenda_update_cancel_option_add_options_add_promote";
const club = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const id = "0b6f2c1e-4a3d-4c2b-9e1f-8a7d6c5b4a39";
const context = { request_id: "req-meeting", scopes: ["meeting.write"], club_id: club } as never;

describe("meeting connector findings", () => {
  test("B8: advance takes the phase the caller saw, and only a known phase", () => {
    const schema = K9_ACTION_SCHEMAS[protocolAction].input;
    expect(schema.safeParse({ club_id: club, operation: "advance", protocol_id: id, expected_status: "in_progress" }).success).toBe(true);
    expect(schema.safeParse({ club_id: club, operation: "advance", protocol_id: id }).success).toBe(true);
    expect(schema.safeParse({ club_id: club, operation: "advance", protocol_id: id, expected_status: "irgendwas" }).success).toBe(false);
  });

  test("validate: can_validate no longer opens the approval", () => {
    const op = K9_ACTION_DEFINITIONS[protocolAction].operations.validation ?? Object.values(K9_ACTION_DEFINITIONS).flatMap((d) => Object.values(d.operations)).find((o) => o.permission_policy.backend_audit_refs.includes("k9:validate"));
    const all = Object.values(K9_ACTION_DEFINITIONS).flatMap((d) => Object.values(d.operations)).filter((o) => o.permission_policy.backend_audit_refs.includes("k9:validate"));
    expect(op).toBeDefined();
    for (const o of all) expect(o.permission_policy.any_of).not.toContain("can_validate");
  });

  test("B5: the fixed meeting sentence of a running vote reaches the caller", () => {
    const sentence = "Das Meeting kann nicht beendet werden, solange eine Abstimmung läuft.";
    for (const code of ["CONFLICT", "VALIDATION_FAILED"] as const) {
      const result = publicToolError(context, "https://example.invalid", createConnectorError({ code, message: "intern", detail: sentence, request_id: "req-meeting", retryable: false }), "write", protocolAction);
      expect((result.content[0] as { text: string }).text).toContain(`Grund: ${sentence}`);
    }
    // Any other meeting text stays out (free text is not reviewed).
    const other = publicToolError(context, "https://example.invalid", createConnectorError({ code: "CONFLICT", message: "intern", detail: "Protokoll von Verein X gesperrt", request_id: "req-meeting", retryable: false }), "write", protocolAction);
    expect((other.content[0] as { text: string }).text).not.toContain("Verein X");
  });

  test("B6: a decision carries the club of the sign-in and its agenda item", async () => {
    const { sent, client } = recorder();
    const department = "9d1c3f7a-2b4e-4a6c-8d0f-1e2a3b4c5d6e";
    await executeK9Operation(decisionAction, "create", { club_id: club, operation: "create", agenda_item_id: id, decision: { title: "Beitrag", department_id: department, club_id: "00000000-0000-4000-8000-000000000000" } }, context, client);
    expect(sent[0]!.path).toBe(`/decisions/agenda-item/${id}`);
    expect(sent[0]!.body).toEqual({ title: "Beitrag", department_id: department, agenda_item_id: id, club_id: club });
  });

  test("B8: advance sends expected_status as query, and nothing without it", async () => {
    const { sent, client } = recorder();
    await executeK9Operation(protocolAction, "advance", { club_id: club, operation: "advance", protocol_id: id, expected_status: "in_progress" }, context, client);
    await executeK9Operation(protocolAction, "advance", { club_id: club, operation: "advance", protocol_id: id }, context, client);
    expect(sent[0]!.query).toEqual({ expected_status: "in_progress" });
    expect(sent[1]!.query).toEqual({});
  });
});

describe("B15: the confirmation names its object", () => {
  test("the first id of the operation's path, never the club", async () => {
    const { targetIdOf } = await import("../src/domain-runtime.ts");
    const remove = K9_ACTION_DEFINITIONS[protocolAction].operations.delete!;
    expect(targetIdOf(remove as never, { club_id: club, operation: "delete", protocol_id: id })).toBe(id);
    const list = { backend_routes: [{ normalized_path_template: "/meetings/by_club/{club_id}" }] };
    expect(targetIdOf(list as never, { club_id: club })).toBeNull();
    expect(targetIdOf({ operation: "x", backend_routes: [] } as never, { protocol_id: id })).toBeNull();
  });
});
