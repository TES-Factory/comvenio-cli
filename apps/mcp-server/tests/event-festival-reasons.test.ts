// Simulation 2026-12-07 finding S4: the event-service refused a festival day with
// 400 "Gastvereine gehören zum Fest, nicht zum Festtag", the caller saw only
// VALIDATION_FAILED. The fixed festival sentences name a rule of the festival, never a
// name, a contact or an object of another club, so they pass like the meeting sentences.
import { describe, expect, test } from "bun:test";
import { createConnectorError } from "@comvenio/connector-contracts";
import { publicToolError } from "../src/public-tool-error.ts";

const context = { request_id: "req-festival", scopes: ["event.write"] } as never;
const action = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond";

function text(code: "CONFLICT" | "VALIDATION_FAILED", detail: string): string {
  const result = publicToolError(context, "https://example.invalid", createConnectorError({ code, message: "intern", detail, request_id: "req-festival", retryable: false }), "write", action);
  return (result.content[0] as { text: string }).text;
}

describe("fixed festival sentences reach the caller", () => {
  for (const [code, sentence] of [
    ["VALIDATION_FAILED", "Gastvereine gehören zum Fest, nicht zum Festtag"],
    ["CONFLICT", "Die Rückmeldefrist ist vorbei – bitte direkt beim Gastgeber melden"],
    ["CONFLICT", "Bitte zuerst eine Rückmeldefrist festlegen"],
    ["CONFLICT", "Jemand hat die Liste inzwischen geändert – bitte neu laden"],
    ["VALIDATION_FAILED", "Bitte die gelesene Fassung mitschicken (If-Match)"],
    ["VALIDATION_FAILED", "Jede Zugnummer darf nur einmal vorkommen"],
    ["CONFLICT", "Jemand hat das Festprofil inzwischen geändert – bitte neu laden"],
    ["CONFLICT", "Der Gastverein wurde inzwischen geändert"],
    ["VALIDATION_FAILED", "Neues Festprofil bitte mit If-None-Match: * anlegen"],
    ["CONFLICT", "Bitte zuerst Anschrift und E-Mail des Vereins in den Vereinsangaben ergänzen"],
  ] as const) {
    test(sentence, () => expect(text(code, sentence)).toContain(`Grund: ${sentence}`));
  }

  test("a sentence with a club name stays out", () => {
    expect(text("CONFLICT", "TSV Beispiel hat abgesagt")).not.toContain("TSV Beispiel");
  });

  test("the existence of a foreign club stays out", () => {
    expect(text("VALIDATION_FAILED", "Diesen Verein gibt es nicht")).not.toContain("Diesen Verein gibt es nicht");
  });
});
