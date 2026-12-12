// festival-areas v1 § 7.4, § 8: the text output of cai.event.44.area_merge. The dry run shows its summary
// (pairs per kind, promoted areas, blocks per reason, rows per table and action, services) with
// merge_run_id and plan_hash; the full row list stays in --json.
import { describe, expect, test } from "bun:test";

import { formatCallText, formatConfirmText } from "../src/commands/action-output.ts";

const runId = "44444444-4444-4444-8444-444444444444";
const rowA = "55555555-5555-4555-8555-555555555501";
const HASH = "a".repeat(64);
const report = {
  merge_run_id: runId, plan_hash: HASH, status: "trockenlauf", freigebbar: false, rights_equal: true,
  rows: [{ table: "event_program_items", row_id: rowA, action: "umhaengen", reason: null, from_area_id: null, to_area_id: null, day_event_id: null, set: [] }],
  zusammenfassung: {
    freigebbar: false,
    paare: [{ art: "paar", anzahl: 3 }, { art: "standard", anzahl: 2 }],
    hochstufungen: 1,
    sperren: [{ reason: "stammdaten_abweichend", anzahl: 2 }, { reason: "zeile_gesperrt", anzahl: 1 }],
    zeilen: [{ table: "event_program_items", action: "umhaengen", anzahl: 4 }],
    dienste: [{ name: "supply", status: "bereit" }, { name: "task", status: "gesperrt" }],
  },
};
const answer = (operation: string, result: unknown) => ({ action_id: "cai.event.44.area_merge", operation, status: "completed", result });

describe("cai.event.44.area_merge in the terminal", () => {
  test("dry_run: summary, run id and plan_hash, no row list", () => {
    const text = formatCallText(answer("dry_run", report), "77777777-7777-4777-8777-777777777777", "de");
    expect(text).toContain(`merge_run_id: ${runId}`);
    expect(text).toContain(`plan_hash: ${HASH}`);
    expect(text).toContain("Freigebbar: nein");
    expect(text).toContain("Paare: paar 3, standard 2");
    expect(text).toContain("Hochstufungen: 1");
    expect(text).toContain("stammdaten_abweichend: 2");
    expect(text).toContain("zeile_gesperrt: 1");
    expect(text).toContain("event_program_items umhaengen: 4");
    expect(text).toContain("supply: bereit");
    expect(text).toContain("task: gesperrt");
    expect(text).toContain("--json");
    // The rows are not printed one by one.
    expect(text).not.toContain(rowA);
    expect(text).toContain("Idempotenzschlüssel");
  });

  test("English labels", () => {
    const text = formatCallText(answer("dry_run", report), undefined, "en");
    expect(text).toContain("Releasable: no");
    expect(text).toContain("Pairs: paar 3, standard 2");
  });

  test("run after the confirmation: the same summary", () => {
    const text = formatConfirmText(answer("run", { ...report, status: "gelaufen", wiederholt: false, freigebbar: undefined }), "de");
    expect(text).toContain("Status: gelaufen");
    expect(text).toContain(`merge_run_id: ${runId}`);
    expect(text).not.toContain(rowA);
  });

  test("a confirmation preview and other operations stay JSON", () => {
    const preview = { action_id: "cai.event.44.area_merge", operation: "run", status: "confirmation_required", result: { confirmation_required: true, preview: {} } };
    expect(formatCallText(preview, undefined, "de")).toContain("\"confirmation_required\": true");
    const status = answer("status", { festival_id: runId, areas_merged_at: null, wird_umgestellt: false, laeufe: [] });
    expect(formatCallText(status, undefined, "de")).toContain("\"wird_umgestellt\": false");
    expect(formatConfirmText({ action_id: "cai.event.02.show", result: { id: 1 } }, "de")).toBe(JSON.stringify({ action_id: "cai.event.02.show", result: { id: 1 } }, null, 2));
  });
});
