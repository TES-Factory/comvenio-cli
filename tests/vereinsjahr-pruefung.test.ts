import { describe, expect, test } from "bun:test";
import { DEV_CLUB, depositsFromLog, run, type Deps, type Hub } from "../scripts/vereinsjahr-pruefung";
import { POSITIONS } from "../scripts/vereinsjahr-positions";

// Iteration 6 of the club-year simulation: the expected values come from the
// simulation's own record, never from the hub. Each test runs the whole check
// against a hand-written record and hub and reads the exit code.

const BANK = "acc-bank";
const CASH = "acc-cash";
const NOW = Date.parse("2026-12-08T09:00:00Z");

/** A record of 2023 and 2024: three bookings and a deposit in 2023, one booking in 2024. */
function record(): Record<string, any> {
  const s: Record<string, any> = { accounts: { bank: BANK, cash: CASH } };
  for (const y of [2023, 2024]) {
    s[`plan_${y}`] = `plan-${y}`;
    for (const p of POSITIONS) s[`pos_${p.key}_${y}`] = `pos-${p.key}-${y}`;
    for (const acc of ["bank", "cash"]) for (let q = 1; q <= 4; q += 1) s[`report_${acc}_${y}_q${q}`] = `rep-${acc}-${y}-${q}`;
  }
  s.ust_2023 = [
    { datum: "2023-01-15", position: "Mitgliedsbeiträge", brutto: 100_000 },
    { datum: "2023-02-01", position: "Spielbetrieb Eintritt", brutto: 50_000 },
    { datum: "2023-02-10", position: "Übungsleiterpauschalen", brutto: 20_000 },
  ];
  s.entry_beitraege_2023_0 = "e1";
  s.entry_spielbetrieb_ein_2023_0 = "e2";
  s.entry_uebungsleiter_2023_0 = "e3";
  s.bareinzahlung_2023_q1 = { id: "t1", amount_cents: 72_000 };
  s.opening_bank_2023 = true;
  s.ust_2024 = [{ datum: "2024-05-01", position: "Mitgliedsbeiträge", brutto: 10_000 }];
  s.entry_beitraege_2024_0 = "e4";
  s[`auszug_${BANK}_2024`] = { statement_balance_cents: 2_302_000, statement_date: "2024-12-31" };
  s[`auszug_${CASH}_2024`] = true; // stored before amount and date were kept
  s.stand_2024 = [{ account: { id: BANK }, period_end_balance_cents: 2_302_000 }, { account: { id: CASH }, period_end_balance_cents: 30_000 }];
  return s;
}

// The hub as it should answer — written out by hand, not computed by the check.
const ACTUAL: Record<string, [number, number]> = {
  "pos-beitraege-2023": [100_000, 0],
  "pos-spielbetrieb_ein-2023": [50_000, 0],
  "pos-uebungsleiter-2023": [0, 20_000],
  "pos-beitraege-2024": [10_000, 0],
};
const acct = (id: string, o: number, r: number, e: number, end: number, st: number | null, date: string | null, diff: number | null) => ({
  account: { id }, opening_balance_cents: o, period_revenue_cents: r, period_expense_cents: e, period_end_balance_cents: end,
  statement_balance_cents: st, statement_date: date, difference_cents: diff,
});
const RECON: Record<string, any[]> = {
  "plan-2023": [acct(BANK, 2_140_000, 172_000, 20_000, 2_292_000, 2_140_000, "2022-12-31", 0), acct(CASH, 52_000, 50_000, 72_000, 30_000, null, null, null)],
  "plan-2024": [acct(BANK, 2_292_000, 10_000, 0, 2_302_000, 2_302_000, "2024-12-31", 0), acct(CASH, 30_000, 0, 0, 30_000, 30_000, "2024-12-31", 0)],
};
const flat = (v: number) => [v, 0, 0, v];
const QUARTERS: Record<string, number[][]> = {
  "bank-2023": [[2_140_000, 172_000, 20_000, 2_292_000], flat(2_292_000), flat(2_292_000), flat(2_292_000)],
  "cash-2023": [[52_000, 50_000, 72_000, 30_000], flat(30_000), flat(30_000), flat(30_000)],
  "bank-2024": [flat(2_292_000), [2_292_000, 10_000, 0, 2_302_000], flat(2_302_000), flat(2_302_000)],
  "cash-2024": [flat(30_000), flat(30_000), flat(30_000), flat(30_000)],
};
const QE = ["03-31", "06-30", "09-30", "12-31"];

function hub(change: (h: Record<string, any>) => void = () => {}) {
  const positions: Record<string, any> = {};
  for (const y of [2023, 2024]) for (const p of POSITIONS) {
    const id = `pos-${p.key}-${y}`;
    const [rev, exp] = ACTUAL[id] ?? [0, 0];
    positions[id] = { position_id: id, plan_id: `plan-${y}`, name: p.name, revenue_actual_cents: rev, expense_actual_cents: exp };
  }
  const reports: Record<string, any> = {};
  for (const [k, qs] of Object.entries(QUARTERS)) {
    const [acc, y] = k.split("-");
    qs.forEach(([o, i, e, c], n) => {
      reports[`rep-${acc}-${y}-${n + 1}`] = {
        id: `rep-${acc}-${y}-${n + 1}`, money_account_id: acc === "bank" ? BANK : CASH,
        period_start: `${y}-${String(3 * n + 1).padStart(2, "0")}-01`, period_end: `${y}-${QE[n]}`,
        opening_balance_cents: o, total_income_cents: i, total_expenses_cents: e, closing_balance_cents: c,
      };
    });
  }
  const world: Record<string, any> = {
    who: { clubId: DEV_CLUB, environment: "dev" },
    key: { club_set_up: true, unlocked: true, unlocked_until: new Date(NOW + 30 * 60_000).toISOString() },
    positions, recon: structuredClone(RECON), reports,
  };
  change(world);
  const calls: string[] = [];
  const h: Hub = {
    whoami: () => world.who,
    keyStatus: () => world.key,
    position: (id) => { calls.push(`position ${id}`); return world.positions[id]; },
    reconciliation: (plan) => { calls.push(`recon ${plan}`); return { accounts: world.recon[plan] }; },
    cashReport: (id) => { calls.push(`report ${id}`); return { report: world.reports[id] }; },
  };
  return { h, calls };
}

function check(opts: { argv?: string[]; state?: Record<string, any>; log?: string; change?: (h: Record<string, any>) => void } = {}) {
  const lines: string[] = [];
  const files: string[] = [];
  const { h, calls } = hub(opts.change);
  const deps: Deps = {
    loadState: () => opts.state ?? record(),
    loadLog: () => opts.log ?? "",
    hub: h,
    print: (line) => lines.push(line),
    writeFile: (path) => files.push(path),
    now: NOW,
  };
  const code = run(opts.argv ?? ["2023", "2024"], deps);
  return { code, lines, files, calls, text: lines.join("\n") };
}
const withState = (change: (s: Record<string, any>) => void) => { const s = record(); change(s); return s; };

describe("vereinsjahr-pruefung", () => {
  test("the hand-written world agrees: exit 0, the never-stored cash count of 2023 is the only gap", () => {
    const r = check();
    expect(r.code).toBe(0);
    expect(r.text).toContain("281 Prüfungen, 0 Abweichungen, 1 Lücken");
    expect(r.text).toContain("○ 2023 Barkasse | Auszug: Lücke — kein Kassensturz hinterlegt");
  });

  describe("finding 1: statements", () => {
    test("a stored statement that the hub lost is a deviation, not a gap", () => {
      const r = check({ change: (w) => { Object.assign(w.recon["plan-2024"][0], { statement_balance_cents: null, statement_date: null, difference_cents: null }); } });
      expect(r.code).toBe(1);
      expect(r.text).toContain("2024 Girokonto | Auszug Betrag");
    });
    test("difference 0 with a wrong amount or date is still a deviation", () => {
      expect(check({ change: (w) => { w.recon["plan-2024"][0].statement_balance_cents = 2_000_000; } }).code).toBe(1);
      expect(check({ change: (w) => { w.recon["plan-2024"][0].statement_date = "2024-11-30"; } }).code).toBe(1);
    });
    test("a statement in the hub the simulation never stored is a deviation", () => {
      const r = check({ change: (w) => { w.recon["plan-2023"][1].statement_balance_cents = 30_000; } });
      expect(r.code).toBe(1);
      expect(r.text).toContain("Auszug ohne Aufzeichnung");
    });
    test("the old record format reads the amount sent from stand_<year>", () => {
      const r = check({ state: withState((s) => { s.stand_2024[1].period_end_balance_cents = 31_000; }) });
      expect(r.code).toBe(1);
      expect(r.text).toContain("2024 Barkasse | Auszug Betrag");
    });
  });

  describe("finding 2: an incomplete record stops, never reads as zero", () => {
    test.each([
      ["year missing", (s: any) => { delete s.ust_2023; }],
      ["gross amount null", (s: any) => { s.ust_2023[0].brutto = null; }],
      ["gross amount in euro", (s: any) => { s.ust_2023[0].brutto = 1000.5; }],
      ["position id missing", (s: any) => { delete s.pos_spenden_2023; }],
      ["booking id missing", (s: any) => { delete s.entry_beitraege_2023_0; }],
      ["cash report missing", (s: any) => { delete s.report_cash_2024_q3; }],
    ])("%s → exit 2", (_name, change) => {
      const r = check({ state: withState(change as (s: Record<string, any>) => void) });
      expect(r.code).toBe(2);
      expect(r.text).toContain("✗ Abbruch");
    });
  });

  test("finding 3: the report goes to stdout; a file only with --out", () => {
    expect(check().files).toEqual([]);
    const r = check({ argv: ["2023", "2024", "--out", "bericht.json"] });
    expect(r.code).toBe(0);
    expect(r.files).toEqual(["bericht.json"]);
  });

  describe("finding 5: each position by id, plan and both sides", () => {
    test("revenue right but a stray expense → deviation", () => {
      expect(check({ change: (w) => { w.positions["pos-beitraege-2023"].expense_actual_cents = 500; } }).code).toBe(1);
    });
    test("another position with the same amount → deviation", () => {
      expect(check({ change: (w) => { w.positions["pos-beitraege-2023"].position_id = "pos-spenden-2023"; } }).code).toBe(1);
      expect(check({ change: (w) => { w.positions["pos-beitraege-2023"].plan_id = "plan-2024"; } }).code).toBe(1);
    });
  });

  describe("finding 6: years", () => {
    test("2024 alone still runs the chain from 2023 for its opening", () => {
      const r = check({ argv: ["2024"] });
      expect(r.code).toBe(0);
      expect(r.calls.some((c) => c.includes("2023"))).toBe(false);
    });
    test("duplicates and order do not change the result", () => {
      expect(check({ argv: ["2024", "2023", "2024"] }).text).toContain("281 Prüfungen");
    });
    test.each([["2022"], ["2027"], ["abc"]])("%s → exit 2", (year) => {
      expect(check({ argv: [year] }).code).toBe(2);
    });
    test("a selected later year without a record stops", () => {
      expect(check({ argv: ["2025"] }).code).toBe(2);
    });
  });

  describe("finding 7: deposits use the amount sent", () => {
    const log = JSON.stringify({ exit: 0, args: ["finance", "run", "money-account", "transfer_create", "--input", JSON.stringify({ data: { amount_cents: 72_000 } })], out: JSON.stringify({ result: { id: "t1" } }) });
    test("an id-only record takes the amount from the log", () => {
      expect(depositsFromLog(log).get("t1")).toBe(72_000);
      const r = check({ state: withState((s) => { s.bareinzahlung_2023_q1 = "t1"; }), log });
      expect(r.code).toBe(0);
    });
    test("without an amount in state or log: a named gap, no recomputed figure", () => {
      const r = check({ state: withState((s) => { s.bareinzahlung_2023_q1 = "t1"; }) });
      expect(r.code).toBe(0);
      expect(r.text).toContain("○ 2023 Bareinzahlung | Q1: Lücke");
      expect(r.text).toContain("○ 2024 Girokonto | Anfang: Lücke");
      expect(r.text).not.toContain("△");
    });
    test("a different amount sent is a deviation", () => {
      expect(check({ state: withState((s) => { s.bareinzahlung_2023_q1.amount_cents = 70_000; }) }).code).toBe(1);
    });
  });

  describe("finding 8: read only, the session is checked before the first read", () => {
    test.each([
      ["locked", (w: any) => { w.key.unlocked = false; }],
      ["unlocked for too short", (w: any) => { w.key.unlocked_until = new Date(NOW + 60_000).toISOString(); }],
      ["another club", (w: any) => { w.who.clubId = "other"; }],
      ["prod", (w: any) => { w.who.environment = "prod"; }],
    ])("%s → exit 2 without a single read", (_name, change) => {
      const r = check({ change: change as (h: Record<string, any>) => void });
      expect(r.code).toBe(2);
      expect(r.calls).toEqual([]);
    });
    test("no encryption set up: nothing to unlock", () => {
      expect(check({ change: (w) => { w.key = { club_set_up: false }; } }).code).toBe(0);
    });
  });
});
