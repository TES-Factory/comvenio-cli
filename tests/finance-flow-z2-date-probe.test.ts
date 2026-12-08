import { describe, expect, test } from "bun:test";

import { neighbours, refusalOf } from "../scripts/finance-flow-z2.ts";
import { checkSoll, PROBE, SOLL, storedProof } from "../scripts/finance-flow-z2-date-probe.ts";

// Contract finance-payment-notes-cli v1 § 7, finding O-39: offline parts of the date probe.
describe("Z2 date probe", () => {
  test("the expected values are those of the contract (cents, old/new year)", () => {
    expect(checkSoll()).toEqual([]);
    expect(PROBE.amount_cents).toBe(8_000);
    expect([SOLL.noted.old.budget_result_cents, SOLL.noted.new.budget_result_cents]).toEqual([-8_000, 0]);
    expect([SOLL.noted.old.money_change_cents, SOLL.noted.new.money_change_cents]).toEqual([0, -8_000]);
    expect([SOLL.noted.old.timing_cents, SOLL.noted.new.timing_cents]).toEqual([8_000, -8_000]);
  });

  test("a stored proof counts only complete and compared again", () => {
    const row = { step: "vorher", field: "2019 Differenz", soll: 0, ist: 0, ok: true };
    expect(storedProof([row, row], 2)).toHaveLength(2);
    for (const bad of [[], [row], [row, { ...row, ist: 5, ok: true }], [row, {}], null, undefined]) expect(storedProof(bad, 2)).toBeNull();
  });

  test("a neighbouring year of the club chains the openings; a department plan or a distant year does not", () => {
    const plans = [{ year: 2017 }, { year: 2019 }, { year: 2021, department_id: "x" }, { year: 2020 }];
    expect(neighbours(plans, 2020)).toEqual([2019]);
    expect(neighbours(plans, 2018)).toEqual([2017, 2019]);
    expect(neighbours(plans, 2015)).toEqual([]);
  });

  test("the reason of a refusal is read from JSON and from the terminal text, never from a sentence", () => {
    expect(refusalOf('{"code": "CONFLICT", "detail": "payment_date_crosses_year", "request_id": "ab-1"}')).toEqual({ code: "CONFLICT", detail: "payment_date_crosses_year", request: "ab-1" });
    const text = "\nFehler VALIDATION_FAILED: Die Eingabe passt nicht zur Action.\n  money_account_required\n→ comvenio action list --json\nAnfrage-ID: a345d61f-ba75\n";
    expect(refusalOf(text)).toEqual({ code: "VALIDATION_FAILED", detail: "money_account_required", request: "a345d61f-ba75" });
    expect(refusalOf("Fehler CONFLICT: Konto von max_mustermann gesperrt\n").detail).toBeNull();
  });
});
