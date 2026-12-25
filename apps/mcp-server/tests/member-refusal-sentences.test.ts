// The fixed sentences of the member service reach the caller (B-2026-12-22-27-191); any other text stays out.
import { expect, test } from "bun:test";

import { createConnectorError } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";

const context = { request_id: "req-member", scopes: ["admin.write"], club_id: "57eb2f95-238c-4f3f-a932-aa8e20959510" } as never;
const answer = (detail: string, action = "cai.team.07.resource_list_add_update_remove"): string => {
  const error = createConnectorError({ code: "VALIDATION_FAILED", message: "intern", detail, request_id: "req-member", retryable: false });
  return (publicToolError(context, "https://example.invalid", error, "write", action).content[0] as { text: string }).text;
};

test.each([
  "Diese Abteilung gehört nicht zum Verein oder lässt sich gerade nicht lesen.",
  "Diesen Anbieter gibt es im Verein nicht.",
  "Diesen Platz gibt es im Verein nicht.",
  "Diesen Tag gibt es im Verein nicht.",
  "Diese Familie gibt es im Verein nicht.",
  "Diesen Mitgliedsstatus gibt es im Verein nicht.",
  "Das verantwortliche Mitglied gehört nicht zum Verein.",
  "Eine Familie braucht ein verantwortliches Mitglied.",
  "Eine Mannschaft braucht eine Abteilung.",
])("names the reason: %s", (sentence) => {
  expect(answer(sentence)).toContain(`Grund: ${sentence}`);
});

test("a code of the service becomes a sentence", () => {
  expect(answer("MEMBER_NOT_IN_CLUB", "cai.team.06.member_list_add_update_remove")).toContain("Grund: Das Mitglied gehört nicht zum Verein.");
});

test("nothing around a reviewed sentence gets through", () => {
  for (const detail of ["Diesen Platz gibt es im Verein nicht. Er gehört Verein X.", "Die Familie Muster gibt es im Verein nicht."]) {
    expect(answer(detail)).not.toContain("Grund:");
  }
});
