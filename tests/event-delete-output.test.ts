// event-loeschen v1 § 7, stage 1: the text output of cai.event.45.event_delete preview. The terminal shows the
// connector's German summary with deletion_run_id and plan_hash; the full report stays in --json.
import { describe, expect, test } from "bun:test";

import { formatCallText } from "../src/commands/action-output.ts";

const runId = "44444444-4444-4444-8444-444444444444";
const HASH = "a".repeat(64);
const summary = "Trockenlauf: es wurde nichts gelöscht.\nArt: Festtag\nEvents: 1\nSperrgründe: keine";
const answer = (result: unknown) => ({ action_id: "cai.event.45.event_delete", operation: "preview", status: "completed", result });

describe("cai.event.45.event_delete in the terminal", () => {
  test("preview: the summary, deletion_run_id and plan_hash, the report only with --json", () => {
    const text = formatCallText(answer({ bericht: { deletion_run_id: runId, plan_hash: HASH, event_ids: [runId] }, zusammenfassung: summary }), undefined, "de");
    expect(text).toContain(summary);
    expect(text).toContain(`deletion_run_id: ${runId}`);
    expect(text).toContain(`plan_hash: ${HASH}`);
    expect(text).toContain("--json");
    expect(text).not.toContain('"bericht"');
  });

  test("any other answer stays JSON", () => {
    const text = formatCallText({ action_id: "cai.event.02.show", status: "completed", result: { zusammenfassung: summary } }, undefined, "de");
    expect(text).toContain('"zusammenfassung"');
  });
});
