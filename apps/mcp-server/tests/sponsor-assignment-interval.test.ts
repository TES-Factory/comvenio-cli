import { describe, expect, test } from "bun:test";
import { minimizeAssignment } from "../src/tools/sponsor-marketing/privacy.ts";

const row = { id: "a1", advertiser_id: "s1", sponsorship_product_id: "p1", effective_total_price_cents: 60000, currency: "EUR", status: "active", created_by: "u1" };

describe("sponsor assignments say how often their amount is due", () => {
  test("a price of its own keeps the interval it was agreed with", () => {
    expect(minimizeAssignment({ ...row, billing_interval: "year", effective_billing_interval: "year" })).toMatchObject({ billing_interval: "year", effective_billing_interval: "year" });
  });

  test("without a price of its own the interval of the offer counts", () => {
    expect(minimizeAssignment({ ...row, billing_interval: null, effective_billing_interval: "month" })).toMatchObject({ billing_interval: null, effective_billing_interval: "month" });
  });

  test("an older service names none; the answer does not make one up and keeps the person out", () => {
    const seen = minimizeAssignment(row) as Record<string, unknown>;
    expect("billing_interval" in seen || "effective_billing_interval" in seen || "created_by" in seen).toBe(false);
  });
});
