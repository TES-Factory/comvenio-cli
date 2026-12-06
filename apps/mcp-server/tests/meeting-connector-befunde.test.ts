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

  test("B6: a decision carries club, agenda item, protocol and the protocol's department", async () => {
    const department = "9d1c3f7a-2b4e-4a6c-8d0f-1e2a3b4c5d6e";
    const protocol = "3c2b1a09-8f7e-4d6c-9b5a-4e3d2c1b0a99";
    const sent: Sent[] = [];
    const client = { request: async (r: Sent) => { sent.push(r); return r.method === "GET" ? { id: protocol, department_id: department } : {}; } } as never;
    await executeK9Operation(decisionAction, "create", { club_id: club, operation: "create", agenda_item_id: id, protocol_id: protocol, decision: { title: "Beitrag", club_id: "00000000-0000-4000-8000-000000000000" } }, context, client);
    expect(sent[0]).toMatchObject({ method: "GET", path: `/protocols/${protocol}/view` });
    expect(sent[1]!.path).toBe(`/decisions/agenda-item/${id}`);
    expect(sent[1]!.body).toEqual({ title: "Beitrag", agenda_item_id: id, protocol_id: protocol, club_id: club, department_id: department });
    // A department given by the caller is kept and needs no read.
    const { sent: direct, client: plain } = recorder();
    await executeK9Operation(decisionAction, "create", { club_id: club, operation: "create", agenda_item_id: id, protocol_id: protocol, decision: { title: "B", department_id: department } }, context, plain);
    expect(direct).toHaveLength(1);
    // Without protocol_id the input is refused.
    expect(K9_ACTION_SCHEMAS[decisionAction].input.safeParse({ club_id: club, operation: "create", agenda_item_id: id, decision: { title: "B" } }).success).toBe(false);
  });

  test("cancel of a closed decision names its reason (meeting-phase-conflicts v2)", () => {
    for (const sentence of ["Die Entscheidung ist bereits storniert.", "Die Entscheidung ist bereits abgeschlossen und kann nicht mehr storniert werden."]) {
      const result = publicToolError(context, "https://example.invalid", createConnectorError({ code: "CONFLICT", message: "intern", detail: sentence, request_id: "req-meeting", retryable: false }), "write", decisionAction);
      expect((result.content[0] as { text: string }).text).toContain(sentence);
    }
  });

  test("B21 retest 3: every fixed sentence of the approval phase passes, as refusal and as conflict", () => {
    for (const [code, sentence] of [
      ["PERMISSION_DENIED", "Du kannst nur deine eigene Bestätigung widerrufen."],
      ["PERMISSION_DENIED", "Du kannst nur für dich selbst bestätigen."],
      ["PERMISSION_DENIED", "Zum Veröffentlichen brauchst du das Recht, das Protokoll zu verwalten."],
      ["VALIDATION_FAILED", "Eine Bestätigung kann nur während der Freigabe widerrufen werden."],
      ["CONFLICT", "Das Protokoll ist nicht in der Freigabe und kann deshalb nicht veröffentlicht werden."],
    ] as const) {
      const result = publicToolError(context, "https://example.invalid", createConnectorError({ code, message: "intern", detail: sentence, request_id: "req-meeting", retryable: false }), "write", protocolAction);
      expect((result.content[0] as { text: string }).text).toContain(`Grund: ${sentence}`);
    }
    // Free text behind the same code stays cut.
    const other = publicToolError(context, "https://example.invalid", createConnectorError({ code: "PERMISSION_DENIED", message: "intern", detail: "Du kannst nur deine eigene Bestätigung widerrufen. Verein X", request_id: "req-meeting", retryable: false }), "write", protocolAction);
    expect((other.content[0] as { text: string }).text).not.toContain("Verein X");
  });

  test("B21 retest: the refusal names the missing approval role", () => {
    const sentence = "Dazu brauchst du eine Freigaberolle (Schriftführer, Moderator, Vorsitzender).";
    const result = publicToolError(context, "https://example.invalid", createConnectorError({ code: "PERMISSION_DENIED", message: "intern", detail: sentence, request_id: "req-meeting", retryable: false }), "write", protocolAction);
    expect((result.content[0] as { text: string }).text).toContain(`Grund: ${sentence}`);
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

describe("meeting-flow v2", () => {
  const agendaAction = "cai.meeting.03.agenda_list_show_create_update_delete_reorder_start_complete_skip_appr";
  test("next sends the item the caller sees, also null, and the optional fields", async () => {
    const { sent, client } = recorder();
    await executeK9Operation(agendaAction, "next", { club_id: club, operation: "next", protocol_id: id, expected_current_item_id: null }, context, client);
    expect(sent[0]).toMatchObject({ method: "POST", path: `/agenda-management/protocol/${id}/next`, body: { expected_current_item_id: null } });
    const other = "6b3f1a2e-9c4d-4e5f-8a7b-1c2d3e4f5a6b";
    const { sent: s2, client: c2 } = recorder();
    await executeK9Operation(agendaAction, "next", { club_id: club, operation: "next", protocol_id: id, expected_current_item_id: other, close_status: "ongoing", next_item_id: other }, context, c2);
    expect(s2[0]!.body).toEqual({ expected_current_item_id: other, close_status: "ongoing", next_item_id: other });
    expect(K9_ACTION_SCHEMAS[agendaAction].input.safeParse({ club_id: club, operation: "next", protocol_id: id }).success).toBe(false);
  });

  test("the fixed meeting-flow sentences pass as reason", () => {
    for (const [code, sentence] of [
      ["CONFLICT", "Der TOP wurde inzwischen schon gewechselt. Bitte die Seite prüfen."],
      ["CONFLICT", "Der TOP kann nicht gewechselt werden, solange eine Abstimmung läuft."],
      ["VALIDATION_FAILED", "Dieser TOP gehört nicht zur Tagesordnung dieser Sitzung."],
      ["VALIDATION_FAILED", "Der Sprecher nimmt an dieser Sitzung nicht teil."],
      ["PERMISSION_DENIED", "Du kannst nur deine eigenen Notizen ändern."],
      ["VALIDATION_FAILED", "Nachtragen geht nur für Sitzungen, die schon stattgefunden haben."],
      ["CONFLICT", "Für diese Abstimmung sind schon Stimmen mit Namen erfasst; Handzeichen als Zahl gehen dann nicht mehr."],
      ["CONFLICT", "Für diese Abstimmung sind schon Handzeichen als Zahl erfasst; Stimmen mit Namen gehen dann nicht mehr."],
    ] as const) {
      const result = publicToolError(context, "https://example.invalid", createConnectorError({ code, message: "intern", detail: sentence, request_id: "req-meeting", retryable: false }), "write", agendaAction);
      expect((result.content[0] as { text: string }).text).toContain(`Grund: ${sentence}`);
    }
  });
});
