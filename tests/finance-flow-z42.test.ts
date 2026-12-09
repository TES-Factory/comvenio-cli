import { describe, expect, test } from "bun:test";
import { checkSoll, loadDataset, RESERVED_YEARS, shift, SOLL, yearProblem } from "../scripts/finance-flow-z42";

// Goal Z4, stage Z4.2 (finanz-fluss v1.3 § 4): the expected values of the DEV run come only from
// the contract and the data set K21; they must agree with each other and with the data set.
describe("finance-flow-z42", () => {
  test("expected values agree with each other", () => {
    expect(checkSoll()).toEqual([]);
  });

  // Without the data set this comparison is skipped and shown as skipped, never green.
  const dataset = loadDataset();
  test.skipIf(!dataset)("expected values match the data set K21", () => {
    expect(checkSoll(dataset)).toEqual([]);
  });

  test.skipIf(!dataset)("a wrong value is caught against the data set", () => {
    const before = SOLL.coverage.year_end.secured.missing_cents;
    SOLL.coverage.year_end.secured.missing_cents = before + 1;
    try {
      expect(checkSoll(dataset).length).toBeGreaterThan(0);
    } finally {
      SOLL.coverage.year_end.secured.missing_cents = before;
    }
    const balance = SOLL.liquidity.year_end.balance_cents;
    SOLL.liquidity.year_end.balance_cents = balance - 1;
    try {
      expect(checkSoll(dataset)).toEqual([`Liquidität 31.12. Bestand: hier ${balance - 1}, erwartet ${balance}`]);
    } finally {
      SOLL.liquidity.year_end.balance_cents = balance;
    }
  });

  test("a wrong value is caught offline by the arithmetic", () => {
    const own = SOLL.coverage.mid.expected.own_need_cents;
    SOLL.coverage.mid.expected.own_need_cents = own + 1;
    try {
      expect(checkSoll().length).toBeGreaterThan(0);
    } finally {
      SOLL.coverage.mid.expected.own_need_cents = own;
    }
  });

  test("stand-in years: free, consecutive, 4·n years after 2026", () => {
    expect(yearProblem(2030)).toBeNull();
    expect(yearProblem(2026)).toContain("anderen Lauf");
    expect(yearProblem(2018)).toContain("anderen Lauf"); // 2019 follows
    expect(yearProblem(2031)).toContain("4·n");
    expect(yearProblem(Number.NaN)).toContain("Jahreszahl");
    expect(RESERVED_YEARS).toEqual([2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027]);
    expect(shift("2026-02-28")).toBe("2030-02-28");
    expect(shift("2027-01-31")).toBe("2031-01-31");
    expect(shift("2046-04-30")).toBe("2050-04-30");
  });
});
