import { describe, expect, test } from "bun:test";
import { assertDevClub, checkSoll, dayOf, RESERVED_YEARS, SOLL, stepKey } from "../scripts/finance-flow-z2";

// Goal Z2, first section: the expected values of the DEV flow run are written down by
// hand and must follow from the scenario (finanz-fluss v1 § 18).
describe("finance-flow-z2", () => {
  test("expected values follow from the scenario", () => {
    expect(checkSoll()).toEqual([]);
  });

  // Every single expected value, changed by one cent or one row, is caught offline.
  for (const phase of ["before", "after"] as const) {
    for (const key of Object.keys(SOLL[phase])) {
      test(`a wrong ${phase}.${key} is caught`, () => {
        const values = SOLL[phase] as Record<string, number>;
        const before = values[key];
        values[key] = before + 1;
        try {
          expect(checkSoll()).toEqual([`${phase}.${key}: Soll ${before + 1}, aus dem Szenario ${before}`]);
        } finally {
          values[key] = before;
        }
      });
    }
  }

  test("only the DEV club on DEV passes the sign-in check", () => {
    expect(() => assertDevClub({ clubId: "57eb2f95-238c-4f3f-a932-aa8e20959510", environment: "dev" })).not.toThrow();
    // The id somewhere else in the answer (a file path) is not enough.
    expect(() => assertDevClub({ clubId: "0ec34e70-999a-47c4-a1b1-bdb293110fa5", environment: "dev", stateFile: "/x/57eb2f95-238c-4f3f-a932-aa8e20959510" })).toThrow();
    expect(() => assertDevClub({ clubId: "57eb2f95-238c-4f3f-a932-aa8e20959510", environment: "prod" })).toThrow();
  });

  test("write keys are stable UUIDs per step", () => {
    expect(stepKey("entry")).toBe(stepKey("entry"));
    expect(stepKey("entry")).not.toBe(stepKey("report"));
    expect(stepKey("entry")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  test("a day is only read from a real date or timestamp", () => {
    expect(dayOf("2020-06-30")).toBe("2020-06-30");
    expect(dayOf("2020-06-30T23:59:59.999999Z")).toBe("2020-06-30");
    expect(dayOf("2020-06-30x")).toBeNull();
    expect(dayOf(20200630)).toBeNull();
  });

  test("the years of the other runs are reserved", () => {
    expect(RESERVED_YEARS).toEqual([2021, 2022, 2023, 2024, 2025, 2026, 2027, 2030, 2031]);
  });
});
