import { describe, expect, test } from "bun:test";
import { checkSoll, SCENARIO, SOLL } from "../scripts/finance-flow-z2";

// Goal Z2, first section: the expected values of the DEV flow run are written down by
// hand and must follow from the scenario (finanz-fluss v1 § 18).
describe("finance-flow-z2", () => {
  test("expected values follow from the scenario", () => {
    expect(checkSoll()).toEqual([]);
  });

  test("a wrong expected value is caught", () => {
    const before = SOLL.after.report_closing;
    SOLL.after.report_closing = before + 1;
    try {
      expect(checkSoll()).toEqual([`after.report_closing: Soll ${before + 1}, aus dem Szenario ${SCENARIO.opening_cents - SCENARIO.booking_cents}`]);
    } finally {
      SOLL.after.report_closing = before;
    }
  });
});
