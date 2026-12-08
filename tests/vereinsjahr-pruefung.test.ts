import { describe, expect, test } from "bun:test";
import { movements, sum } from "../scripts/vereinsjahr-pruefung";

// Iteration 6 of the club-year simulation: the expected values come from the
// simulation's own record, never from the hub.
describe("vereinsjahr-pruefung", () => {
  const state = {
    ust_2023: [
      { datum: "2023-01-15", position: "Mitgliedsbeiträge", brutto: 100_000 },
      { datum: "2023-02-01", position: "Spielbetrieb Eintritt", brutto: 50_000 },
      { datum: "2023-02-10", position: "Übungsleiterpauschalen", brutto: 20_000 },
    ],
    kasse_2023: [{ date: "2023-02-01", cents: 50_000 }],
    bareinzahlung_2023_q1: "x",
  };

  test("bookings land on the position's account, revenue or expense", () => {
    const m = movements(state, 2023, 10_000);
    expect(sum(m, "bank", "2023-01-01", "2023-01-31")).toEqual({ revenue: 100_000, expense: 0 });
    expect(sum(m, "bank", "2023-02-01", "2023-02-28")).toEqual({ revenue: 0, expense: 20_000 });
  });

  test("a cash deposit moves everything above the float, only when it went through", () => {
    const m = movements(state, 2023, 10_000);
    // 10.000 opening + 50.000 takings − 30.000 float = 30.000 to the bank at 31.03.
    expect(sum(m, "cash", "2023-03-31", "2023-03-31")).toEqual({ revenue: 0, expense: 30_000 });
    expect(sum(m, "bank", "2023-03-31", "2023-03-31")).toEqual({ revenue: 30_000, expense: 0 });
    const without = movements({ ...state, bareinzahlung_2023_q1: undefined }, 2023, 10_000);
    expect(sum(without, "cash", "2023-03-31", "2023-03-31").expense).toBe(0);
  });

  test("an unknown position stops the check", () => {
    expect(() => movements({ ust_2023: [{ datum: "2023-01-01", position: "Unbekannt", brutto: 1 }] }, 2023, 0)).toThrow();
  });
});
