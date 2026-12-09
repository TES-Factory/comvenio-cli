import { describe, expect, test } from "bun:test";
import { checkSoll, loadDataset, RESERVED_YEARS, SOLL } from "../scripts/finance-flow-z4";

// Goal Z4, stage Z4.1 (finanz-fluss v1.2 § 4): the expected values of the DEV run are
// written down by hand and must follow from the scenario and match the data set K21.
describe("finance-flow-z4", () => {
  test("expected values follow from the scenario", () => {
    expect(checkSoll()).toEqual([]);
  });

  test("expected values match the data set K21 where it is reachable", () => {
    const dataset = loadDataset();
    if (dataset) expect(checkSoll(dataset)).toEqual([]);
  });

  test("a wrong value is caught offline", () => {
    const before = SOLL.totals.paid_cents;
    SOLL.totals.paid_cents = before + 1;
    try {
      expect(checkSoll()).toEqual([`totals.paid_cents: Soll ${before + 1}, aus dem Szenario ${before}`]);
    } finally {
      SOLL.totals.paid_cents = before;
    }
    const loan = SOLL.loan.net_received_cents;
    SOLL.loan.net_received_cents = loan - 1;
    try {
      expect(checkSoll()).toHaveLength(1);
    } finally {
      SOLL.loan.net_received_cents = loan;
    }
  });

  test("the years of the other runs are reserved", () => {
    expect(RESERVED_YEARS).toEqual([2020, 2022, 2023, 2024, 2025, 2026, 2027]);
  });
});
