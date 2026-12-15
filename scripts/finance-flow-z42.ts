// Funding case, decisions, coverage, loan schedule, instalments and liquidity on DEV (goal Z4,
// stage Z4.2; Vertraege/finanz-fluss/v1.3.md § 4 comvenio-cli). The project "Anbau Vereinsheim"
// of the acceptance data set K21 is planned in two stand-in years, taken over, decided, booked
// and read back at the cut-offs F1, F2, 31.12. and 30.06. of the following year; every figure is
// compared with an expected value in cents. Every deviation counts, also 0,01 €.
//
// The expected values are literals (finanz-fluss v1 § 18: independent expected values), taken
// only from the contract v1.3 and the data set. --check verifies offline that they match the
// data set (FINANCE_FLOW_DATASET or Ablage/features/2026-12-06-finanz-hub-fluss/abnahme-datensatz.json);
// without the data set --check fails. The run reads its scenario (bookings, decisions, master
// data) from the same data set.
//
// Isolation: two consecutive stand-in years (FLUSS_Z42_YEAR, default 2014, and the year after),
// outside RESERVED_YEARS and the Z4 year 2021, and 4·n years after 2026, so every date of the
// data set (and the loan schedule up to 2046) keeps its weekday-free calendar: same leap years,
// same last days of February. Own plans, own money account, own project.
//
// No object is ever taken over by its name (v1.3 § 4, Runde 2 Befund 13): the state file keeps
// the club and the ids of the run's own objects. Before the first write — and on every resume,
// before anything else — the run reads every object of the kinds it touches (plans from the first
// stand-in year on, account, project, items, sources, loan, funding case, decisions, positions,
// open items and entries of its plans) and compares them with the state; one without its id in
// the state, a club plan after the second stand-in year (its account openings would be carried
// forward) or a state of another club or year stops the run without a change. A take-over line
// that comes back as taken over before stops it as well. Before every booking, reversal and
// instalment the club plans are read again (also one created since the start stops it) and every
// stored position of the year must stand in its own plan with its source, function and year.
// Before a reversal the entry is read by its detail (the list answers entry_id and leaves out
// plan, account and reversal) and checked against plan, position, account, amount, booking day
// and the description the run gave it; before a decision and an instalment case and loan; before
// OP2 is removed its kind, label, amount and due day and BSD2 with its live item in the plan.
// Messages name fixed labels; a comparison keeps numbers, days and known codes only, a free
// text only as the result of its comparison (Gegenlesen 704caf8d..51b24773, 1–3, 5, 11;
// 51b24773..1aba4c74, 1–3, 7, 12).
//
// Every write is bound to DEV: whoami must name the DEV club, the environment dev and exactly the
// API base https://apidev.comvenio.app and the connector https://mcpdev.comvenio.app/cli; every
// CLI call carries COMVENIO_EXPECT_CONNECTOR and COMVENIO_EXPECT_CLUB, so the process that sends
// checks the sign-in it loaded itself (finding 5). A cut-off already passed counts only with its
// complete stored proof — every comparison recomputed from its stored actual value against
// today's expected value, taken with the same data set; on a resume every passed cut-off is
// checked before the first write, and a write behind a passed cut-off stops the run (finding 6).
//
// Order (v1.3 § 4): decision BSD1, commitment, instalment 1, read F1; instalments 2–7, read F2;
// to the year end (BSD2 with expected_open_item_plan_id, completion of the shell), read 31.12.;
// the following half year up to E14, read 29.01. (OP2 against the repayment), settle OP2, read
// 30.06. Coverage at those cut-offs, schedule, liquidity at F1, F2 and 31.12. with until.
// as_recorded cannot be set on DEV: the order of the writes stands in for
// the days of recording of the data set (erfasst_am), so every read happens before anything the
// data set records later.
//
// Only the Comvenio DEV club 57eb2f95-238c-4f3f-a932-aa8e20959510, checked before the first
// write. The finance data must be unlocked (comvenio finance key-status). Run:
//   COMVENIO_CLI_PROFILE=dev bun run scripts/finance-flow-z42.ts          # run on DEV
//   bun run scripts/finance-flow-z42.ts --check                           # offline
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { brauchtOrt, lokalOrt } from "./lokal-ort";
import { join } from "node:path";

import { act, cli, DEV_CLUB, dayOf, idOf, list } from "./finance-flow-z2";

const HERE = lokalOrt("finance-flow-z42", "FLUSS_Z42_DIR");
const PREFIX = "[Fluss Z4.2]";
// A year that has ended: since finanz-pruefsicherheit v1a the service refuses booking days after
// today (2030/2031 were used before; their DEV plans stay as they are). 2014/2015 are free on DEV
// (checked 2026-12-16) and keep the 4·n rule of yearProblem (2017 did not).
const YEAR = Number(process.env.FLUSS_Z42_YEAR ?? 2014);
const NEXT = YEAR + 1;
/** Years other runs own (Z2 and its date probe, Z4, finance-flow-sim, club year, Z5): never book there. */
export const RESERVED_YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027];
/** A day of the data set (2026/2027) in the stand-in years. */
export const shift = (day: string, year = YEAR) => `${Number(day.slice(0, 4)) - 2026 + year}${day.slice(4)}`;

// ── Expected values (cents), from the contract v1.3 and the data set K21 ────────────────────
type Coverage = {
  cost_forecast_cents: number; equity_cents: number; status: string;
  expected: Record<"coverage_cents" | "own_need_cents" | "buffer_cents" | "missing_cents", number>;
  secured: Record<"coverage_cents" | "own_need_cents" | "buffer_cents" | "missing_cents", number>;
  zuschuss: Record<"valid_claim_cents" | "received_cents" | "repaid_cents" | "repayment_open_cents" | "available_cents" | "expected_cents" | "secured_cents", number>;
  spenden: Record<"planned_cents" | "net_received_cents" | "expected_cents" | "secured_cents", number>;
  darlehen: Record<"committed_cents" | "paid_out_cents" | "expected_cents" | "secured_cents", number>;
};
const F_COVERAGE: Coverage = {
  cost_forecast_cents: 15_100_000, equity_cents: 3_500_000, status: "NICHT_MACHBAR",
  expected: { coverage_cents: 11_200_000, own_need_cents: 3_900_000, buffer_cents: -400_000, missing_cents: 400_000 },
  secured: { coverage_cents: 10_480_000, own_need_cents: 4_620_000, buffer_cents: -1_120_000, missing_cents: 1_120_000 },
  zuschuss: { valid_claim_cents: 4_000_000, received_cents: 2_400_000, repaid_cents: 0, repayment_open_cents: 0, available_cents: 2_400_000, expected_cents: 4_000_000, secured_cents: 4_000_000 },
  spenden: { planned_cents: 1_200_000, net_received_cents: 480_000, expected_cents: 1_200_000, secured_cents: 480_000 },
  darlehen: { committed_cents: 6_000_000, paid_out_cents: 6_000_000, expected_cents: 6_000_000, secured_cents: 6_000_000 },
};
type Flow = [day: string, cents: number, secured: boolean];
type LiquiditySide = { month_end: number[]; low: number; low_on: string; below_threshold: number; low_below_threshold: number };
const F1_FLOWS: Flow[] = [
  ["2026-12-06", -201_462, true], ["2026-12-15", -6_650_000, true], ["2026-12-20", -4_200_000, true],
  ["2026-12-28", 1_600_000, true], ["2026-12-30", -33_577, true], ["2026-12-31", 720_000, false],
];
const F_SIDES: { expected: LiquiditySide; secured: LiquiditySide } = {
  expected: { month_end: [131_384], low: -2_155_039, low_on: "2026-12-20", below_threshold: 868_616, low_below_threshold: 3_155_039 },
  secured: { month_end: [-588_616], low: -2_155_039, low_on: "2026-12-20", below_threshold: 1_588_616, low_below_threshold: 3_155_039 },
};
export const SOLL = {
  coverage: {
    F1: F_COVERAGE,
    F2: F_COVERAGE,
    year_end: {
      cost_forecast_cents: 15_100_000, equity_cents: 3_500_000, status: "NICHT_MACHBAR",
      expected: { coverage_cents: 8_200_000, own_need_cents: 6_900_000, buffer_cents: -3_400_000, missing_cents: 3_400_000 },
      secured: { coverage_cents: 7_840_000, own_need_cents: 7_260_000, buffer_cents: -3_760_000, missing_cents: 3_760_000 },
      zuschuss: { valid_claim_cents: 1_000_000, received_cents: 2_400_000, repaid_cents: 0, repayment_open_cents: 1_400_000, available_cents: 1_000_000, expected_cents: 1_000_000, secured_cents: 1_000_000 },
      spenden: { planned_cents: 1_200_000, net_received_cents: 840_000, expected_cents: 1_200_000, secured_cents: 840_000 },
      darlehen: { committed_cents: 6_000_000, paid_out_cents: 6_000_000, expected_cents: 6_000_000, secured_cents: 6_000_000 },
    } as Coverage,
    mid: {
      cost_forecast_cents: 15_060_000, equity_cents: 3_500_000, status: "NICHT_MACHBAR",
      expected: { coverage_cents: 8_200_000, own_need_cents: 6_860_000, buffer_cents: -3_360_000, missing_cents: 3_360_000 },
      secured: { coverage_cents: 8_040_000, own_need_cents: 7_020_000, buffer_cents: -3_520_000, missing_cents: 3_520_000 },
      zuschuss: { valid_claim_cents: 1_000_000, received_cents: 2_400_000, repaid_cents: 1_400_000, repayment_open_cents: 0, available_cents: 1_000_000, expected_cents: 1_000_000, secured_cents: 1_000_000 },
      spenden: { planned_cents: 1_200_000, net_received_cents: 1_040_000, expected_cents: 1_200_000, secured_cents: 1_040_000 },
      darlehen: { committed_cents: 6_000_000, paid_out_cents: 6_000_000, expected_cents: 6_000_000, secured_cents: 6_000_000 },
    } as Coverage,
  },
  // v1 § 4.2 (PR #160): the rest of the loan at F1 by the entries and by the schedule.
  loan_rest_F1: { rest_by_entries_cents: 5_981_923, rest_by_schedule_cents: 5_872_475 },
  instalments: {
    F1: { due: 7, booked: 1, unclear: 6, unclear_cents: 201_462, interest_cents: 15_500, principal_cents: 18_077 },
    F2: { due: 7, booked: 7, unclear: 0, unclear_cents: 0, interest_cents: 107_514, principal_cents: 127_525 },
    year_end: { due: 8, booked: 8, unclear: 0, unclear_cents: 0, interest_cents: 122_685, principal_cents: 145_931 },
    mid: { due: 14, booked: 14, unclear: 0, unclear_cents: 0, interest_cents: 212_706, principal_cents: 257_372 },
  },
  schedule: {
    rate_cents: 33_577, rows: 240, total_interest_cents: 2_058_491,
    first: { no: 1, due_date: "2026-05-30", interest_cents: 15_500, principal_cents: 18_077, payment_cents: 33_577, rest_cents: 5_981_923 },
    last: { no: 240, due_date: "2046-04-30", interest_cents: 87, principal_cents: 33_501, payment_cents: 33_588, rest_cents: 0 },
    first_year: { rows: 8, interest_cents: 122_685, principal_cents: 145_931 },
  },
  liquidity: {
    F1: { opening_cents: 3_500_000, opening_as_of: "2026-01-01", balance_cents: 8_896_423, threshold_cents: 1_000_000, flows: F1_FLOWS, ...F_SIDES },
    F2: { opening_cents: 3_500_000, opening_as_of: "2026-01-01", balance_cents: 8_694_961, threshold_cents: 1_000_000, flows: F1_FLOWS.slice(1), ...F_SIDES },
    // v1.3 § 4 (31.12. with until=2027-01-31, RF10: the rest of the shell moved to 20.01.2027).
    year_end: {
      until: "2027-01-31", balance_cents: 4_371_384, interior_rest: ["2026-12-31", -4_200_000, true] as Flow,
      expected_month_end: [531_384, -2_902_193], secured_month_end: [171_384, -3_262_193],
      // B8: low on 31.01.2027, below the threshold at the month end and in the month alike.
      expected_low: -2_902_193, secured_low: -3_262_193, low_on: "2027-01-31", threshold_cents: 1_000_000,
      expected_below: 3_902_193, secured_below: 4_262_193,
    },
  },
  // B8 (Gegenlesen 704caf8d..51b24773, 7): the statement of the reach. The low falls below 0 at
  // F1, F2 and 31.12., so the money does not reach — on both sides, with a complete view and no
  // caveat (capital confirmed, schedule there, every completed item with its final costs, B1).
  reach: { F1: "DOES_NOT_REACH", F2: "DOES_NOT_REACH", year_end: "DOES_NOT_REACH" },
  complete: true,
  caveats: { F1: [] as string[], F2: [] as string[], year_end: [] as string[], mid: [] as string[] },
  // B1 (Gegenlesen 704caf8d..51b24773, 14): final costs from the final invoices of the data set,
  // set at the completion; the shell keeps 95.000 € while 20.000 € are still open at 31.12.
  final_costs: {
    F1: { planung: 600_000 },
    F2: { planung: 600_000 },
    year_end: { planung: 600_000, rohbau: 9_500_000 },
    mid: { planung: 600_000, rohbau: 9_500_000, innenausbau: 4_200_000, aussen: 760_000 },
  } as Record<string, Record<string, number>>,
  shell_year_end: { final_cost_cents: 9_500_000, paid_cents: 7_500_000, rest_cents: 2_000_000 },
  // B5 with K21 OP2 (Gegenlesen 704caf8d..51b24773, 15): the repayment of BSD2 stands as open item
  // in the plan of 2026 until E14 (29.01.2027) settles it; between E14 and the settling the
  // coverage reports REPAYMENT_OPEN_ITEM_DIFFERS.
  op2: { kind: "OBLIGATION", label: "Rückforderung Zuschuss", amount_cents: 1_400_000, due_date: "2027-01-31", settled_by: "E14", settled_on: "2027-01-29",
    repaid_cents: 1_400_000, repayment_open_cents: 0, open_item_cents: 1_400_000, caveat: "REPAYMENT_OPEN_ITEM_DIFFERS" },
};

// ── Offline check ──────────────────────────────────────────────────────────────────────────
const sumOf = (rows: any[], pick: (b: any) => boolean) => rows.filter(pick).reduce((t, b) => t + Math.abs(b.betrag_cents), 0);
const DS_COVERAGE_KEYS: Record<string, [string, string][]> = {
  zuschuss: [["valid_claim_cents", "gueltiger_anspruch_cents"], ["received_cents", "erhalten_cents"], ["repaid_cents", "zurueckgezahlt_cents"],
    ["repayment_open_cents", "rueckzahlung_offen_cents"], ["available_cents", "verfuegbarer_projektanteil_cents"], ["expected_cents", "erwartet_cents"], ["secured_cents", "gesichert_cents"]],
  spenden: [["planned_cents", "ziel_cents"], ["net_received_cents", "eingegangen_netto_cents"], ["expected_cents", "erwartet_cents"], ["secured_cents", "gesichert_cents"]],
  darlehen: [["committed_cents", "zugesagt_cents"], ["paid_out_cents", "ausgezahlt_cents"], ["expected_cents", "erwartet_cents"], ["secured_cents", "gesichert_cents"]],
};
const SIDE_KEYS: [keyof Coverage["expected"], string][] = [["coverage_cents", "deckung_cents"], ["own_need_cents", "eigenbedarf_cents"], ["buffer_cents", "puffer_cents"], ["missing_cents", "fehlen_cents"]];
const STANDS = { F1: "2026-12-06/F1", F2: "2026-12-06/F2", year_end: "2026-12-31", mid: "2027-06-30" } as const;

/** Offline: the arithmetic of the expected values; with the data set, every value against it. */
export function checkSoll(dataset?: any): string[] {
  const wrong: string[] = [];
  const same = (name: string, mine: unknown, theirs: unknown) => { if (JSON.stringify(mine) !== JSON.stringify(theirs)) wrong.push(`${name}: hier ${JSON.stringify(mine)}, erwartet ${JSON.stringify(theirs)}`); };
  // Arithmetic of the coverage (v1 § 6): own need = cost − coverage, buffer = capital − own need.
  for (const [stand, c] of Object.entries(SOLL.coverage)) {
    for (const side of ["expected", "secured"] as const) {
      const s = c[side];
      same(`${stand}.${side} Eigenbedarf`, s.own_need_cents, c.cost_forecast_cents - s.coverage_cents);
      same(`${stand}.${side} Puffer`, s.buffer_cents, c.equity_cents - s.own_need_cents);
      same(`${stand}.${side} fehlt`, s.missing_cents, Math.max(0, -s.buffer_cents));
    }
  }
  for (const stand of ["F1", "F2"] as const) {
    const l = SOLL.liquidity[stand];
    for (const side of ["expected", "secured"] as const) {
      same(`Liquidität ${stand}.${side} Unterschreitung im Monat`, l[side].low_below_threshold, l.threshold_cents - l[side].low);
      same(`Liquidität ${stand}.${side} Unterschreitung am Monatsende`, l[side].below_threshold, l.threshold_cents - l[side].month_end.at(-1)!);
    }
  }
  const ye = SOLL.liquidity.year_end;
  same("Liquidität 31.12. Tief erwartet", ye.expected_low, Math.min(...ye.expected_month_end));
  same("Liquidität 31.12. Tief gesichert", ye.secured_low, Math.min(...ye.secured_month_end));
  same("Liquidität 31.12. unter der Schwelle erwartet", ye.expected_below, ye.threshold_cents - ye.expected_low);
  same("Liquidität 31.12. unter der Schwelle gesichert", ye.secured_below, ye.threshold_cents - ye.secured_low);
  // B8: DOES_NOT_REACH exactly when the low falls below 0.
  same("Reichweite F1", SOLL.reach.F1, SOLL.liquidity.F1.secured.low < 0 && SOLL.liquidity.F1.expected.low < 0 ? "DOES_NOT_REACH" : "?");
  same("Reichweite F2", SOLL.reach.F2, SOLL.liquidity.F2.secured.low < 0 && SOLL.liquidity.F2.expected.low < 0 ? "DOES_NOT_REACH" : "?");
  same("Reichweite 31.12.", SOLL.reach.year_end, ye.secured_low < 0 && ye.expected_low < 0 ? "DOES_NOT_REACH" : "?");
  same("OP2 offen nach E14", SOLL.op2.open_item_cents - SOLL.op2.repaid_cents, SOLL.op2.repayment_open_cents);
  const i = SOLL.instalments;
  for (const [stand, s] of Object.entries(i)) same(`Raten ${stand} gebucht + ungeklärt`, s.booked + s.unclear, s.due);
  same("Raten F1 ungeklärt Summe", i.F1.unclear_cents, i.F1.unclear * SOLL.schedule.rate_cents);
  if (!dataset) return wrong;

  // Against the data set.
  for (const [stand, key] of Object.entries(STANDS)) {
    const ds = dataset.stichtage?.[key]?.ansichten ?? {};
    const c = SOLL.coverage[stand as keyof typeof SOLL.coverage];
    same(`Deckung ${stand} Kostenprognose`, c.cost_forecast_cents, ds.deckung?.kosten_prognose_cents);
    same(`Deckung ${stand} Einsatz-Kapital`, c.equity_cents, ds.deckung?.einsatz_kapital_cents);
    for (const side of ["expected", "secured"] as const) {
      const dsSide = ds.deckung?.[side === "expected" ? "erwartet" : "gesichert"];
      for (const [mine, theirs] of SIDE_KEYS) same(`Deckung ${stand}.${side}.${mine}`, c[side][mine], dsSide?.[theirs]);
    }
    same(`Deckung ${stand} Ampel (gesichert)`, c.status, ds.deckung?.gesichert?.ampel);
    for (const [source, keys] of Object.entries(DS_COVERAGE_KEYS)) {
      for (const [mine, theirs] of keys) same(`Deckung ${stand}.${source}.${mine}`, (c as any)[source][mine], ds.deckung?.quellen?.[source]?.[theirs]);
    }
    const r = i[stand as keyof typeof i];
    same(`Raten ${stand} fällig`, r.due, ds.darlehen?.faellig);
    same(`Raten ${stand} gebucht`, r.booked, ds.darlehen?.gebucht);
    same(`Raten ${stand} ungeklärt`, r.unclear, ds.darlehen?.faellig_zahlung_ungeklaert);
    same(`Raten ${stand} ungeklärt Summe`, r.unclear_cents, ds.darlehen?.ungeklaert_summe_cents);
    same(`Raten ${stand} Zins gebucht`, r.interest_cents, ds.darlehen?.zins_gebucht_cents);
    same(`Raten ${stand} Tilgung gebucht`, r.principal_cents, ds.darlehen?.tilgung_gebucht_cents);
  }
  const loan = dataset.stammdaten?.darlehen ?? {};
  const bookings: any[] = dataset.verlauf?.buchungen ?? [];
  same("Restschuld F1 nach Buchungen", SOLL.loan_rest_F1.rest_by_entries_cents, loan.betrag_cents - i.F1.principal_cents);
  same("Restschuld F1 nach Plan", SOLL.loan_rest_F1.rest_by_schedule_cents, loan.betrag_cents - sumOf(bookings, (b) => b.art === "TILGUNG" && b.booking_date <= "2026-12-06"));
  const plan = dataset.tilgungsplan ?? {};
  same("Tilgungsplan Rate", SOLL.schedule.rate_cents, plan.rate_cents);
  same("Tilgungsplan Raten", SOLL.schedule.rows, plan.raten);
  same("Tilgungsplan Zins gesamt", SOLL.schedule.total_interest_cents, Object.values(plan.je_jahr ?? {}).reduce((t: number, y: any) => t + y.zins_cents, 0));
  for (const which of ["first", "last"] as const) {
    const ds = plan[which === "first" ? "erste" : "letzte"] ?? {};
    same(`Tilgungsplan ${which}`, SOLL.schedule[which], { no: ds.nr, due_date: ds.faellig, interest_cents: ds.zins_cents, principal_cents: ds.tilgung_cents, payment_cents: ds.rate_cents, rest_cents: ds.restschuld_cents });
  }
  same("Tilgungsplan erstes Jahr", SOLL.schedule.first_year, { rows: plan.je_jahr?.["2026"]?.raten, interest_cents: plan.je_jahr?.["2026"]?.zins_cents, principal_cents: plan.je_jahr?.["2026"]?.tilgung_cents });
  for (const stand of ["F1", "F2"] as const) {
    const ds = dataset.stichtage?.[STANDS[stand]]?.ansichten?.liquiditaet_vorhaben ?? {};
    const l = SOLL.liquidity[stand];
    same(`Liquidität ${stand} Anfang`, [l.opening_cents, l.opening_as_of], [ds.anfangsbestand_cents, ds.anfangsbestand_am]);
    same(`Liquidität ${stand} Bestand`, l.balance_cents, ds.bestand_stichtag_cents);
    same(`Liquidität ${stand} Schwelle`, l.threshold_cents, ds.schwelle_cents);
    same(`Liquidität ${stand} offene Zahlungen`, l.flows, (ds.offene_zahlungen ?? []).map((f: any) => [f.datum, f.betrag_cents, f.gesichert]));
    for (const side of ["expected", "secured"] as const) {
      const s = ds[side === "expected" ? "erwartet" : "gesichert"] ?? {};
      same(`Liquidität ${stand}.${side}`, [l[side].month_end, l[side].low, l[side].low_on, l[side].below_threshold],
        [[s.monatsende_dezember_cents], s.tief_untermonatig_cents, s.tief_am, s.unterschreitung_schwelle_monatsende_cents]);
    }
  }
  // 31.12. (contract text): from F2 with the bookings up to the year end, the passed rest of the
  // interior work, the donation rest, and in January the shell rest, instalment 9 and the repayment.
  const y = SOLL.liquidity.year_end;
  const after = (from: string, to: string) => bookings.filter((b) => b.booking_date > from && b.booking_date <= to && b.art !== "TRANSFER");
  const balance = SOLL.liquidity.F2.balance_cents + after("2026-12-06", "2026-12-31").filter((b) => !["ZINS", "TILGUNG"].includes(b.art) || b.erfasst_am > "2026-12-10").reduce((t, b) => t + b.betrag_cents, 0);
  same("Liquidität 31.12. Bestand", y.balance_cents, balance);
  const interior = dataset.stammdaten?.posten?.find((p: any) => p.key === "innenausbau")?.ansatz_cents;
  same("Liquidität 31.12. Innenausbau", y.interior_rest, ["2026-12-31", -interior, true]);
  const donationsRest = (dataset.stammdaten?.quellen?.find((q: any) => q.key === "spenden")?.plan_cents ?? 0) - SOLL.coverage.year_end.spenden.net_received_cents;
  const january = sumOf(after("2026-12-31", "2027-01-31"), (b) => b.art === "BAU" || b.art === "ZINS" || b.art === "TILGUNG" || b.art === "ZUSCHUSS_RUECKZAHLUNG");
  same("Liquidität 31.12. Monatsenden gesichert", y.secured_month_end, [balance - interior, balance - interior - january]);
  same("Liquidität 31.12. Monatsenden erwartet", y.expected_month_end, [balance - interior + donationsRest, balance - interior + donationsRest - january]);
  // Final costs: the final invoices (SCHLUSS) dated by the cut-off, of items completed by then.
  const invoices: any[] = dataset.verlauf?.rechnungen ?? [];
  const cutoffs = { F1: "2026-12-06", F2: "2026-12-06", year_end: "2026-12-31", mid: "2027-06-30" } as const;
  for (const [stand, cutoff] of Object.entries(cutoffs)) {
    const finals = Object.fromEntries(invoices.filter((r) => r.art === "SCHLUSS" && r.datum <= cutoff && (dataset.stammdaten?.abgeschlossen_am?.[r.posten] ?? "9999") <= cutoff).map((r) => [r.posten, r.brutto_cents]));
    same(`Schlusskosten ${stand}`, SOLL.final_costs[stand], finals);
  }
  const shellPaid = sumOf(bookings, (b) => b.art === "BAU" && b.ref === "rohbau" && b.booking_date <= "2026-12-31");
  const shellFinal = finalCosts(dataset).rohbau ?? 0;
  same("Rohbau 31.12.", SOLL.shell_year_end, { final_cost_cents: shellFinal, paid_cents: shellPaid, rest_cents: shellFinal - shellPaid });
  const op2 = (dataset.verlauf?.offene_posten ?? []).find((o: any) => o.id === "OP2") ?? {};
  const e14 = bookings.find((b) => b.id === op2.ausgeglichen_durch) ?? {};
  const bsd2 = (dataset.verlauf?.bescheide ?? []).find((b: any) => b.id === op2.beleg) ?? {};
  same("OP2", [SOLL.op2.kind, SOLL.op2.amount_cents, SOLL.op2.settled_by, SOLL.op2.settled_on, SOLL.op2.due_date], [op2.art, op2.betrag_cents, op2.ausgeglichen_durch, op2.ausgeglichen_am, bsd2.rueckforderung_faellig]);
  same("OP2 Zahlung E14", [SOLL.op2.repaid_cents, SOLL.op2.settled_on], [Math.abs(e14.betrag_cents ?? 0), e14.booking_date]);
  return wrong;
}

export function loadDataset(): any | null {
  const file = process.env.FINANCE_FLOW_DATASET ?? join(import.meta.dir, "../../../../Ablage/features/2026-12-06-finanz-hub-fluss/abnahme-datensatz.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

/** The stand-in years: free, consecutive, 4·n after 2026. */
export function yearProblem(year: number): string | null {
  if (!Number.isInteger(year)) return "FLUSS_Z42_YEAR ist keine Jahreszahl.";
  if (RESERVED_YEARS.includes(year) || RESERVED_YEARS.includes(year + 1)) return `Die Jahre ${year}/${year + 1} gehören einem anderen Lauf — FLUSS_Z42_YEAR anders setzen.`;
  if ((year - 2026) % 4 !== 0) return `Das Jahr ${year} liegt nicht 4·n Jahre nach 2026: Schaltjahre und Fälligkeiten im Februar wichen vom Datensatz ab.`;
  return null;
}

// ── Pure checks of the run (tests/finance-flow-z42.test.ts) ────────────────────────────────
// Every message names fixed labels, never a title or another free text of the club
// (Gegenlesen 704caf8d..51b24773, 11).
// The whole addresses — scheme, host, port and path (Gegenlesen 51b24773..1aba4c74, 5): the API
// base and the connector resource the CLI stores at `comvenio login --env dev` (oauth/client.ts).
export const DEV_GATEWAY_URL = "https://apidev.comvenio.app";
export const DEV_CONNECTOR_URL = "https://mcpdev.comvenio.app/cli";
/** The same address: equal after URL normalisation (default port, trailing slash), no user part. */
export function sameAddress(url: unknown, expected: string): boolean {
  try {
    if (typeof url !== "string") return false;
    const u = new URL(url);
    return !u.username && !u.password && !u.search && !u.hash && u.href === new URL(expected).href;
  } catch {
    return false;
  }
}
/** The counterpart the calls really go to must be DEV: club, environment, API base and connector (finding 4). */
export function devProblem(who: any): string | null {
  if (who?.clubId !== DEV_CLUB) return "Angemeldet ist nicht der Comvenio-DEV-Verein.";
  if (who?.environment !== "dev") return "Die Anmeldung ist nicht als DEV bezeichnet.";
  if (!sameAddress(who?.gatewayBaseUrl, DEV_GATEWAY_URL)) return `Die API-Basis ist nicht genau ${DEV_GATEWAY_URL}.`;
  if (!sameAddress(who?.connectorUrl, DEV_CONNECTOR_URL)) return `Der Connector ist nicht genau ${DEV_CONNECTOR_URL}.`;
  return null;
}
/**
 * The environment of every CLI call of the run: the CLI checks, in the very process that sends,
 * that the sign-in it loaded names this connector and this club (src/expect-target.ts) — a sign-in
 * or profile changed between whoami and the write stops the write itself (finding 5).
 */
export const BOUND_ENV = { COMVENIO_EXPECT_CONNECTOR: DEV_CONNECTOR_URL, COMVENIO_EXPECT_CLUB: DEV_CLUB } as const;

// Codes the run may show as values (R2-12): every other text of an answer is shown only as the
// result of its comparison — a title, a label or a name never reaches report, state or console.
export const KNOWN_CODES = new Set([
  "MACHBAR", "KNAPP", "NICHT_MACHBAR", "OPEN_REVIEW", "REACHES", "DOES_NOT_REACH", "OBLIGATION", "RECEIVABLE",
  "FINAL_COSTS_UNCONFIRMED", "CANCELLED_COMMITMENTS_NOT_TRACKED", "CAPITAL_UNCONFIRMED", "CAPITAL_AFTER_INFLOWS", "CAPITAL_AFTER_AS_OF",
  "REPAYMENT_OPEN_ITEM_DIFFERS", "REJECTED_SOURCE_HAS_INFLOWS", "LOAN_SCHEDULE_UNAVAILABLE", "PRINCIPAL_AHEAD_OF_SCHEDULE",
  "OUTFLOW_UNDATED", "INSTALMENT_GROUP_UNCLEAR", "keine",
]);
const FLOW_FUNCTIONS = new Set(["COST", "GRANT", "GRANT_REPAYMENT", "DONATION", "LOAN_PAYOUT", "LOAN_PRINCIPAL", "LOAN_INTEREST"]);
const STATUS_CODES = new Set(["completed", "confirmation_required", "pending", "accepted", "running", "failed"]);
/** A code of the answer as it may be shown: known, or only that it is unknown. */
export const codeOf = (value: unknown, known: Set<string>) => (typeof value === "string" && known.has(value) ? value : "[unbekannt]");
/** What a comparison keeps of an actual value: numbers, booleans, days and known codes. */
export function shownValue(ist: unknown): number | string | boolean | null {
  if (typeof ist === "number" || typeof ist === "boolean") return ist;
  if (ist === null || ist === undefined) return null;
  if (typeof ist === "string") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(ist)) return ist;
    return ist.split(",").every((code) => KNOWN_CODES.has(code)) ? ist : "[Text]";
  }
  return Array.isArray(ist) ? "[Liste]" : `[${typeof ist}]`;
}

export type Snapshot = {
  plans: any[]; planShown: Record<string, any>; accounts: any[]; projects: any[];
  items?: any[]; sources?: any[]; loans?: any[]; grantCase?: string | null; caseShown?: any; decisions?: any[];
  positions: Record<string, any[]>; openItems: Record<string, any[]>; entries: Record<string, any[]>;
};
/** The entries of instalment bookings the run made (their ids come with the answer). */
function rateEntries(st: Record<string, any>): string[] {
  return Object.entries(st).filter(([k]) => /^rate_\d+$/.test(k)).flatMap(([, v]) => [v?.interest_entry_id, v?.principal_entry_id]).filter((id): id is string => typeof id === "string");
}
/** The id of a row of the entry list: the list answers `entry_id` (privacy.ts minimizeEntry), a detail `id`. */
export const entryIdOf = (row: any): unknown => row?.entry_id ?? row?.id;
type Run = { year: number; next: number; notes: string };
/**
 * Club plans that are not the run's own and reach into its years (finding 5): every one from the
 * first stand-in year on stops the run — a later plan would get the account openings carried
 * forward (money_guard._pull_provisional). Read again before every booking.
 */
export function foreignPlans(plans: any[], st: Record<string, any>, run: Run): string[] {
  const own = new Set([st[`plan_${run.year}`], st[`plan_${run.next}`]].filter(Boolean));
  const out: string[] = [];
  for (const p of plans) {
    if (p?.department_id || own.has(p?.id)) continue;
    const end = typeof p?.period_end === "string" ? p.period_end.slice(0, 10) : `${p?.year}-12-31`;
    if (end < `${run.year}-01-01`) continue;
    out.push(Number(p?.year) > run.next ? `Folgehaushalt ${Number(p?.year)} nach dem zweiten Ersatzjahr (Kontoanfänge würden dort fortgeschrieben)` : `Vereinshaushalt ${Number(p?.year)} ohne Kennung im state`);
  }
  return out;
}
/**
 * Every stored position of a year in its own plan, with its source and its function
 * (Gegenlesen 51b24773..1aba4c74, 2): the key `<item or source>:<function>` of the take-over
 * names the target, the link of the position must name the same target, function and year.
 * The years are checked apart — a position of the second year in the first plan is foreign there.
 */
export function storedPositions(rows: any[], stored: Record<string, unknown> | undefined, expect: { plan: string; year: number; items: Record<string, string>; sources: Record<string, string> }): string[] {
  const out: string[] = [];
  for (const [key, id] of Object.entries(stored ?? {})) {
    const [target, fn] = key.split(":");
    const targetId = expect.items[target!] ?? expect.sources[target!];
    const targetType = expect.items[target!] ? "INVESTMENT_ITEM" : "FUNDING_SOURCE";
    const label = `Posten ${codeOf(fn, FLOW_FUNCTIONS)} ${expect.year}`;
    const found = rows.filter((r) => r?.id === id);
    if (found.length !== 1) { out.push(`${label}: nicht genau einmal im Haushalt ${expect.year} des Laufs`); continue; }
    const p = found[0];
    const link = p.flow_link ?? {};
    if (p.finance_plan_id !== undefined && p.finance_plan_id !== expect.plan) out.push(`${label}: liegt in einem anderen Haushalt`);
    if (!targetId || link.target_id !== targetId || link.target_type !== targetType) out.push(`${label}: hängt nicht an seiner Quelle bzw. seinem Posten des Vorhabens`);
    if (link.function !== fn) out.push(`${label}: hat eine andere Funktion`);
    if (link.slice_year !== undefined && link.slice_year !== null && Number(link.slice_year) !== expect.year) out.push(`${label}: gehört zu einem anderen Jahr`);
  }
  return out;
}
/**
 * Before the first write, also on a resume: every object of the kinds the run touches, against
 * the state (findings 1, 3, 5). An empty list means: nothing foreign, nothing missing.
 */
export function collisions(snap: Snapshot, st: Record<string, any>, run: Run): string[] {
  const out: string[] = foreignPlans(snap.plans, st, run);
  const ownPlan: Record<number, string | undefined> = { [run.year]: st[`plan_${run.year}`], [run.next]: st[`plan_${run.next}`] };
  for (const year of [run.year, run.next]) {
    const id = ownPlan[year];
    if (!id) continue;
    const shown = snap.planShown[id];
    if (snap.plans.filter((p) => p.id === id).length !== 1 || shown?.year !== year || shown?.department_id || shown?.notes !== run.notes) out.push(`Haushalt ${year} des Laufs fehlt oder gehört nicht zu diesem Lauf`);
  }
  const single = (label: string, rows: any[], id: string | undefined) => {
    if (!id && rows.length) out.push(`${label} ohne Kennung im state`);
    if (id && (rows.length !== 1 || rows[0]?.id !== id)) out.push(`${label}: nicht genau das Objekt des state`);
  };
  single("Konto des Laufs", snap.accounts, st.account);
  single("Vorhaben des Laufs", snap.projects, st.project);
  if (st.project) {
    const known = (label: string, rows: any[] | undefined, ids: unknown[]) => { if ((rows ?? []).some((r) => !ids.includes(r?.id))) out.push(`${label} ohne Kennung im state`); };
    known("Investitionsposten", snap.items, Object.values(st.items ?? {}));
    known("Finanzierungsquelle", snap.sources, Object.values(st.sources ?? {}));
    const loans = snap.loans ?? [];
    if (st.loan ? !(loans.length === 1 && loans[0]?.id === st.loan && loans[0]?.funding_source_id === st.sources?.darlehen) : loans.length) out.push("Darlehen: nicht genau das Darlehen des state an der Darlehensquelle");
    if (!st.case && snap.grantCase) out.push("Fördervorgang an der Zuschussquelle ohne Kennung im state");
    if (st.case) {
      const problem = caseProblem(snap.caseShown, { id: st.case, project: st.project, source: st.sources?.zuschuss });
      if (problem) out.push(problem);
      known("Bescheid", snap.decisions, [st.decision_BSD1, st.decision_BSD2?.id].filter(Boolean));
    }
  }
  // Each year only with its own positions: the first take-over in the first plan, the second in the second.
  const storedOf: Record<number, Record<string, unknown> | undefined> = { [run.year]: st.take_over_first, [run.next]: st.take_over_next };
  const items = st.decision_BSD2?.op2 && !st.op2_settled ? [st.decision_BSD2.op2] : [];
  const entries = [...Object.values(st.entries ?? {}), ...rateEntries(st)];
  for (const [year, id] of Object.entries(ownPlan)) {
    if (!id) continue;
    const positions = Object.values(storedOf[Number(year)] ?? {});
    if ((snap.positions[id] ?? []).some((r) => !positions.includes(r?.id))) out.push(`Haushaltsposten im Haushalt ${year} ohne Kennung im state`);
    out.push(...storedPositions(snap.positions[id] ?? [], storedOf[Number(year)], { plan: id, year: Number(year), items: st.items ?? {}, sources: st.sources ?? {} }));
    if ((snap.openItems[id] ?? []).some((r) => !items.includes(r?.id))) out.push(`Offener Posten im Haushalt ${year} ohne Kennung im state`);
  }
  // The entry list answers entry_id (Gegenlesen 51b24773..1aba4c74, 1).
  for (const rows of Object.values(snap.entries)) if (rows.some((r) => !entries.includes(entryIdOf(r)))) out.push("Buchung auf einem Posten des Laufs ohne Kennung im state");
  return [...new Set(out)];
}
/** The take-over of the run creates every position anew; one taken over before stops it (finding 3). */
export function takeOverPositions(answer: any, targets: Record<string, string>, year: number): Record<string, string> {
  const lines = list(answer, "lines");
  // Atomic for the run: one line taken over before, and nothing of the answer is kept.
  const taken = lines.find((l) => l?.already_taken_over === true);
  if (taken) throw new Error(`Übernahme ${year}: Posten bestand schon (${codeOf(taken.function, FLOW_FUNCTIONS)}) — Abbruch ohne weiteres Schreiben.`);
  const out: Record<string, string> = {};
  for (const line of lines) {
    const target = Object.entries(targets).find(([, id]) => id === line?.target_id)?.[0];
    const created = list(line, "positions");
    if (!target || created.length !== 1) throw new Error(`Übernahme ${year}: ${created.length} Posten statt 1 — Abbruch.`);
    out[`${target}:${line.function}`] = idOf(created[0], "Posten");
  }
  return out;
}
/**
 * The entry a reversal targets, from its detail (`detail entry` — the list carries neither plan,
 * account nor reversal; Gegenlesen 51b24773..1aba4c74, 1): plan, position, account, amount, the
 * booking day and the description the run gave it — E06 and E07 differ only in day and
 * description (finding 3) — no reversal itself, not reversed yet, in no payment group.
 */
export function reversalProblem(detail: any, expect: { id: string; plan: string; position: string; account: string; cents: number; booking_date: string; description: string }): string | null {
  const entry = detail?.entry;
  if (!entry || entry.id !== expect.id) return "Die Buchung zum Storno ist nicht die Buchung des state";
  if (entry.finance_plan_id !== expect.plan || (detail.plan?.id !== undefined && detail.plan.id !== expect.plan)) return "Die Buchung zum Storno liegt in einem anderen Haushalt";
  if (entry.budget_position_id !== expect.position) return "Die Buchung zum Storno liegt auf einem anderen Posten";
  if (entry.money_account_id !== expect.account) return "Die Buchung zum Storno liegt auf einem anderen Konto";
  if ((entry.revenue_cents ?? 0) - (entry.expense_cents ?? 0) !== expect.cents) return "Die Buchung zum Storno hat einen anderen Betrag";
  if (dayOf(entry.booking_date) !== expect.booking_date) return "Die Buchung zum Storno hat einen anderen Buchungstag";
  // Only the result of the comparison: the description is a free text (R2-12).
  if (entry.description !== expect.description) return "Die Buchung zum Storno trägt nicht die Beschreibung des Laufs";
  if (entry.reversal_of_entry_id) return "Die Buchung zum Storno ist selbst ein Storno";
  if (entry.reversed_by_entry_id) return "Die Buchung zum Storno ist schon storniert";
  if (entry.document_group_id) return "Die Buchung zum Storno liegt in einer Zahlungsgruppe";
  return null;
}
/**
 * The open item OP2 right before it is removed (Gegenlesen 51b24773..1aba4c74, 7): the stored id
 * in the run's plan, kind, label, amount and due day of the repayment of BSD2, and the decision
 * itself with that repayment and a live open item in that plan. The item answer of the service
 * carries no decision link (PlanOpenItemRead); the decision list names the plan of its live item
 * (open_item_plans), and the label of an item cannot be changed — so the only item of that label
 * in the plan is the item of BSD2. Where the item answer names its decision one day, it must be BSD2.
 */
export function op2Problem(items: any[], decisions: any[], expect: { id: string; plan: string; decision: string; amount_cents: number; due_date: string; label: string }): string | null {
  const found = items.filter((o) => o?.id === expect.id);
  if (found.length !== 1) return "OP2 steht nicht genau einmal im Haushalt des Laufs";
  if (items.filter((o) => o?.label === expect.label).length !== 1) return "Im Haushalt steht nicht genau ein Posten mit der Bezeichnung der Rückforderung";
  const o = found[0];
  if (o.plan_id !== undefined && o.plan_id !== expect.plan) return "OP2 liegt in einem anderen Haushalt";
  if (o.kind !== "OBLIGATION") return "OP2 ist keine Verbindlichkeit";
  if (o.label !== expect.label) return "OP2 trägt nicht die Bezeichnung der Rückforderung";
  if (o.amount_cents !== expect.amount_cents) return "OP2 hat einen anderen Betrag als die Rückforderung von BSD2";
  if (dayOf(o.due_date) !== expect.due_date) return "OP2 hat eine andere Fälligkeit als die Rückforderung von BSD2";
  if (o.funding_case_decision_id !== undefined && o.funding_case_decision_id !== expect.decision) return "OP2 gehört zu einem anderen Bescheid";
  const bsd2 = decisions.filter((d) => d?.id === expect.decision);
  if (bsd2.length !== 1) return "BSD2 steht nicht im Fördervorgang des Laufs";
  if (bsd2[0].repayment_cents !== expect.amount_cents || dayOf(bsd2[0].repayment_due) !== expect.due_date) return "BSD2 trägt eine andere Rückforderung";
  if (bsd2[0].open_item_plan_id !== expect.plan) return "BSD2 hat keinen lebenden offenen Posten im Haushalt des Laufs";
  return null;
}
/** The one open item a decision created: new since the read before it, with its repayment. */
export function createdOpenItem(before: any[], after: any[], expect: { amount_cents: number; due_date: string; label: string }): string | null {
  const known = new Set(before.map((o) => o?.id));
  const fresh = after.filter((o) => !known.has(o?.id));
  const match = fresh.filter((o) => o?.kind === "OBLIGATION" && o?.label === expect.label && o?.amount_cents === expect.amount_cents && dayOf(o?.due_date) === expect.due_date);
  return fresh.length === 1 && match.length === 1 && typeof match[0].id === "string" ? match[0].id : null;
}
/** The stored funding case belongs to the grant source of the project (finding 2). */
export function caseProblem(found: any, expect: { id: string; project: string; source: string | undefined }): string | null {
  return found?.id === expect.id && found?.investment_plan_id === expect.project && found?.funding_source_id === expect.source
    ? null : "Fördervorgang des state gehört nicht zur Zuschussquelle des Vorhabens";
}
/** The stored loan belongs to the loan source of the project (finding 2). */
export function loanProblem(rows: any[], expect: { id: string; source: string | undefined }): string | null {
  const found = rows.filter((r) => r?.id === expect.id);
  return found.length === 1 && found[0].funding_source_id === expect.source ? null : "Darlehen des state gehört nicht zur Darlehensquelle des Vorhabens";
}

// ── CLI, state and comparison ─────────────────────────────────────────────────────────────
/** A stable key per write step of this run and year. */
function key(step: string): string {
  const h = createHash("sha256").update(`${DEV_CLUB}:finance-flow-z42:${YEAR}:${step}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const unwrap = (res: any) => res?.result ?? res?.data ?? res;
/**
 * Before every write the counterpart is bound to DEV (finding 4): whoami tells club, environment,
 * API base and connector; the CLI state file it reads from is hashed, and when it changed since,
 * whoami is asked again before the write.
 */
let bound: { file: string | null; hash: string | null } | null = null;
const fileHash = (file: string | null) => (file && existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : null);
function bindDev(checkOrder = true): void {
  // Every CLI call of the run checks connector and club in its own process (BOUND_ENV); whoami
  // here tells the environment and the API base on top, again whenever the state file changed.
  Object.assign(process.env, BOUND_ENV);
  if (checkOrder) guardOrder();
  if (bound && fileHash(bound.file) === bound.hash) return;
  const who = cli(["whoami", "--json"]);
  const problem = devProblem(who);
  if (problem) throw new Error(`${problem} Abbruch vor dem Schreiben.`);
  const file = typeof who.stateFile === "string" ? who.stateFile : null;
  bound = { file, hash: fileHash(file) };
}
function fin(area: string, op: string, input: object = {}, step?: string): any {
  if (step) bindDev();
  const res = cli(["finance", "run", area, op, "--club", DEV_CLUB, "--input", JSON.stringify(input), ...(step ? ["--idempotency-key", key(step)] : [])]);
  if (res.widget === "confirmation" || res.confirmation_required) throw new Error(`${area} ${op}: nur Vorschau`);
  if (res.status && res.status !== "completed") throw new Error(`${area} ${op}: Status ${codeOf(res.status, STATUS_CODES)}`);
  return unwrap(res);
}
/** finance run ends with the preview of these steps; the run confirms it like a person would. */
function confirmed(area: string, op: string, input: object, step: string): any {
  bindDev();
  const shown = cli(["finance", "run", area, op, "--club", DEV_CLUB, "--input", JSON.stringify(input), "--idempotency-key", key(step)]);
  const command = /--preview-id (\S+) --confirmation-token=(\S+) --idempotency-key (\S+)/.exec(String(shown.next_step ?? ""));
  if (!command) throw new Error(`${area} ${op}: keine Vorschau mit Bestätigungsbefehl — Abbruch.`);
  bindDev();
  return unwrap(cli(["action", "confirm", "--preview-id", command[1]!, `--confirmation-token=${command[2]}`, "--idempotency-key", command[3]!, "--json"]));
}
/**
 * The cut-offs in their order, and how many of them this run has passed so far. A write while a
 * later cut-off already stands in the state means a step before it is missing: it would land
 * behind a proof that was taken without it (Gegenlesen 51b24773..1aba4c74, 6).
 */
export const STAGE_ORDER = [["F1", "rate_2"], ["F2", "rest_due_rohbau_moved"], ["31.12.", "take_over_next"], ["29.01. OP2", "op2_settled"], ["30.06.", "__end__"]] as const;
let stagesPassed = 0;
export function orderProblem(st: Record<string, any>, passed: number): string | null {
  const ahead = STAGE_ORDER.slice(passed).find(([, next]) => next in st);
  return ahead ? `Ein Schreibschritt vor dem schon überschrittenen Stand ${ahead[0]} fehlt im state` : null;
}
function guardOrder(): void {
  const problem = orderProblem(state, stagesPassed);
  if (problem) throw new Error(`${problem} — Abbruch vor dem Schreiben.`);
}
/** Whether a read finds the object: a 404 is "no", every other failure stops the run. */
function exists(read: () => unknown): boolean {
  try { read(); return true; } catch (error) { if (/NOT_FOUND/.test(String((error as Error).message))) return false; throw error; }
}
/** Reads of a cut-off go through this, so the set of comparisons can be taken without a call. */
export type Get = (area: string, op: string, input: object) => any;
const live: Get = (area, op, input) => (area === "entry-list" ? act("cai.finance.15.entry_list", input) : fin(area, op, input));
// `detail entry` answers { entry, plan, money_account, … } — the entry with plan, account,
// reversal and payment day, which the list leaves out (Gegenlesen 51b24773..1aba4c74, 1).
/** An answer with every list a read expects, all empty: the comparisons stay, the values are missing. */
const EMPTY: Get = () => ({ rows: [], sources: [], items: [], entries: [], open_flows: [], expected: { month_end_cents: [] }, secured: { month_end_cents: [] } });

const STATE_FILE = join(HERE, `state-${YEAR}.json`);
let state: Record<string, any> = {};
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
function once<T>(name: string, fn: () => T): T {
  if (name in state) return state[name];
  const value = fn();
  state[name] = value ?? true;
  save();
  console.log(`✓ ${name}`);
  return value;
}

type Pruefung = { schritt: string; feld: string; soll: number | string | boolean; ist: number | string | boolean | null; ok: boolean };
let pruefungen: Pruefung[] = [];
/** Whether a stored comparison holds — recomputed from `ist`, never taken from `ok` (finding 6). */
export const holds = (p: Pick<Pruefung, "soll" | "ist">) => typeof p.ist === typeof p.soll && p.ist === p.soll;
function vergleiche(schritt: string, feld: string, soll: number | string | boolean, ist: unknown): void {
  // Only numbers, booleans, days and known codes are kept (R2-12); a free text is compared by the
  // caller and handed in as the boolean result. Every expected text is a day or a known code, so
  // the kept value equals the expected value exactly when the actual one did.
  pruefungen.push({ schritt, feld, soll, ist: shownValue(ist), ok: typeof ist === typeof soll && ist === soll });
}
/** Caveats as one comparable word: "keine" or the codes in order. */
const caveatsOf = (value: unknown) => (Array.isArray(value) ? (value.length ? value.join(",") : "keine") : null);
const euro = (cents: number) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;
function report(status: string, extra: object = {}): void {
  const abweichungen = pruefungen.filter((x) => !x.ok);
  writeFileSync(join(HERE, `bericht-${YEAR}.json`), JSON.stringify({ at: new Date().toISOString(), status, year: YEAR, club_id: DEV_CLUB, pruefungen, abweichungen: abweichungen.length, ...extra }, null, 2));
}

// ── Reads at a cut-off ─────────────────────────────────────────────────────────────────────
export type Ids = { project: string; items: Record<string, string>; sources: Record<string, string>; loan: string };
type Stand = keyof typeof SOLL.caveats;
export function readCoverage(get: Get, schritt: string, ids: Ids, asOf: string, soll: Coverage, stand: Stand): any {
  const c = get("investment-plan", "coverage", { investment_plan_id: ids.project, as_of: asOf });
  vergleiche(schritt, "Deckung verfügbar", true, c.available !== false);
  vergleiche(schritt, "Stichtag", asOf, dayOf(c.as_of));
  vergleiche(schritt, "Kostenprognose", soll.cost_forecast_cents, c.cost_forecast_cents);
  vergleiche(schritt, "Einsatz-Kapital", soll.equity_cents, c.equity_capital?.amount_cents);
  for (const side of ["expected", "secured"] as const) {
    for (const [field] of SIDE_KEYS) vergleiche(schritt, `${side}.${field}`, soll[side][field], c[side]?.[field]);
  }
  // B2: the light only from secured, with its caveats; computed_status never leaves the CLI.
  vergleiche(schritt, "Ampel (secured.status)", soll.status, c.secured?.status);
  vergleiche(schritt, "Hinweise", caveatsOf(SOLL.caveats[stand])!, caveatsOf(c.status_caveats));
  for (const source of ["zuschuss", "spenden", "darlehen"] as const) {
    const row = list(c, "sources").find((r) => r.id === ids.sources[source]);
    for (const [field, value] of Object.entries(soll[source])) vergleiche(schritt, `${source}.${field}`, value, row?.[field]);
  }
  // B1: the final costs of the completed items, from the final invoices.
  for (const [item, cents] of Object.entries(SOLL.final_costs[stand]!)) {
    vergleiche(schritt, `${item}.final_cost_cents`, cents, list(c, "items").find((r) => r.id === ids.items[item])?.final_cost_cents);
  }
  return c;
}
/**
 * Instalments of the run's loan (finding 13): the counts and the open amount from the list (an
 * unclear rate counts only its open components), the booked interest and principal from the
 * run's own entries — the list carries the planned amounts.
 */
export function readInstalments(get: Get, schritt: string, ids: Ids, asOf: string, soll: (typeof SOLL.instalments)["F1"]): void {
  const rows = list(get("investment-plan", "loan_instalments", { as_of: asOf }), "rows").filter((r) => r.loan_detail_id === ids.loan && String(r.due_date) <= asOf);
  const booked = rows.filter((r) => r.state === "BOOKED");
  const unclear = rows.filter((r) => r.state === "DUE_UNCLEAR");
  vergleiche(schritt, "Raten fällig", soll.due, rows.length);
  vergleiche(schritt, "Raten gebucht", soll.booked, booked.length);
  vergleiche(schritt, "Raten ungeklärt", soll.unclear, unclear.length);
  vergleiche(schritt, "ungeklärt Summe", soll.unclear_cents, unclearCents(unclear));
  // Each own entry by its detail: the list carries neither plan nor reversal (finding 1).
  const details = new Map<string, any>();
  for (const r of booked) for (const part of ["interest_entry_id", "principal_entry_id"] as const) {
    const id = state[`rate_${r.no}`]?.[part];
    if (typeof id === "string") details.set(id, get("detail", "entry", { entry_id: id }));
  }
  const own = ownLoanPositions(state);
  vergleiche(schritt, "Zins gebucht (eigene Buchungen)", soll.interest_cents, bookedCents(booked, state, details, "interest_entry_id", own));
  vergleiche(schritt, "Tilgung gebucht (eigene Buchungen)", soll.principal_cents, bookedCents(booked, state, details, "principal_entry_id", own));
}
/** The run's plans and its interest and principal positions, per part of a rate. */
export type OwnLoan = { plans: string[]; interest_entry_id: string[]; principal_entry_id: string[] };
export function ownLoanPositions(st: Record<string, any>): OwnLoan {
  const takes = [st.take_over_first, st.take_over_next].filter(Boolean);
  return {
    plans: [st[`plan_${YEAR}`], st[`plan_${NEXT}`]].filter((id): id is string => typeof id === "string"),
    interest_entry_id: takes.map((p) => p["darlehen:LOAN_INTEREST"]).filter(Boolean),
    principal_entry_id: takes.map((p) => p["darlehen:LOAN_PRINCIPAL"]).filter(Boolean),
  };
}
/** The open amount of unclear rates: only the components the service names as open. */
export function unclearCents(rows: any[]): number {
  return rows.reduce((t, r) => t + (Array.isArray(r.open_components) ? r.open_components : [])
    .reduce((u: number, part: string) => u + (part === "INTEREST" ? r.interest_cents : part === "PRINCIPAL" ? r.principal_cents : Number.NaN), 0), 0);
}
/**
 * Booked interest or principal from the details of the run's own entries of the booked rates:
 * the entry of the state, on the run's interest or principal position, in a plan of the run, no
 * reversal and not reversed. Any other entry is no value (NaN), so the comparison fails.
 */
export function bookedCents(booked: any[], st: Record<string, any>, details: Map<string, any>, part: "interest_entry_id" | "principal_entry_id", own: OwnLoan): number {
  return booked.reduce((t, r) => {
    const id = st[`rate_${r.no}`]?.[part];
    const e = typeof id === "string" ? details.get(id)?.entry : undefined;
    const mine = e && e.id === id && own[part].includes(e.budget_position_id) && own.plans.includes(e.finance_plan_id) && !e.reversed_by_entry_id && !e.reversal_of_entry_id;
    return t + (mine ? (e.expense_cents ?? 0) - (e.revenue_cents ?? 0) : Number.NaN);
  }, 0);
}
function readSide(schritt: string, l: any, side: "expected" | "secured", reach: string): void {
  vergleiche(schritt, `${side} Reichweite`, reach, l[side]?.reach);
  vergleiche(schritt, `${side} vollständig`, SOLL.complete, l[side]?.complete);
}
export function readLiquidity(get: Get, schritt: string, ids: Ids, asOf: string, soll: (typeof SOLL.liquidity)["F1"], stand: "F1" | "F2"): void {
  const l = get("investment-plan", "liquidity", { investment_plan_id: ids.project, as_of: asOf });
  vergleiche(schritt, "Liquidität verfügbar", true, l.available !== false);
  vergleiche(schritt, "Anfang", soll.opening_cents, l.opening_cents);
  vergleiche(schritt, "Anfang am", shift(soll.opening_as_of), dayOf(l.opening_as_of));
  vergleiche(schritt, "Bestand am Stichtag", soll.balance_cents, l.balance_as_of_cents);
  vergleiche(schritt, "Schwelle", soll.threshold_cents, l.threshold_cents);
  vergleiche(schritt, "Hinweise", caveatsOf(SOLL.caveats[stand])!, caveatsOf(l.status_caveats));
  const flows = list(l, "open_flows");
  vergleiche(schritt, "offene Zahlungen Anzahl", soll.flows.length, flows.length);
  soll.flows.forEach(([day, cents, secured], n) => {
    vergleiche(schritt, `Zahlung ${n + 1} Tag`, shift(day), dayOf(flows[n]?.date));
    vergleiche(schritt, `Zahlung ${n + 1} Betrag`, cents, flows[n]?.amount_cents);
    vergleiche(schritt, `Zahlung ${n + 1} gesichert`, secured, flows[n]?.secured);
  });
  for (const side of ["expected", "secured"] as const) {
    const s = soll[side];
    const ends = list(l[side] ?? {}, "month_end_cents");
    vergleiche(schritt, `${side} Monatsenden Anzahl`, s.month_end.length, ends.length);
    s.month_end.forEach((cents, n) => vergleiche(schritt, `${side} Monatsende ${n + 1}`, cents, ends[n]?.cents));
    vergleiche(schritt, `${side} Tief`, s.low, l[side]?.intra_month_low_cents);
    vergleiche(schritt, `${side} Tief am`, shift(s.low_on), dayOf(l[side]?.intra_month_low_on));
    vergleiche(schritt, `${side} unter der Schwelle (Monatsende)`, s.below_threshold, l[side]?.below_threshold_cents);
    vergleiche(schritt, `${side} unter der Schwelle (Tief)`, s.low_below_threshold, l[side]?.intra_month_low_below_threshold_cents);
    readSide(schritt, l, side, SOLL.reach[stand]);
  }
}
export function readYearEndLiquidity(get: Get, schritt: string, ids: Ids): void {
  const y = SOLL.liquidity.year_end;
  const l = get("investment-plan", "liquidity", { investment_plan_id: ids.project, as_of: `${YEAR}-12-31`, until: shift(y.until) });
  vergleiche(schritt, "Bestand am Stichtag", y.balance_cents, l.balance_as_of_cents);
  vergleiche(schritt, "Hinweise", caveatsOf(SOLL.caveats.year_end)!, caveatsOf(l.status_caveats));
  const interior = list(l, "open_flows").filter((f) => dayOf(f.date) === shift(y.interior_rest[0]) && f.amount_cents === y.interior_rest[1]);
  vergleiche(schritt, "Innenausbau am 31.12. (gesichert)", 1, interior.filter((f) => f.secured === true).length);
  for (const [side, ends, low, below] of [["expected", y.expected_month_end, y.expected_low, y.expected_below], ["secured", y.secured_month_end, y.secured_low, y.secured_below]] as const) {
    const got = list(l[side] ?? {}, "month_end_cents");
    vergleiche(schritt, `${side} Monatsenden Anzahl`, ends.length, got.length);
    ends.forEach((cents, n) => vergleiche(schritt, `${side} Monatsende ${n + 1}`, cents, got[n]?.cents));
    vergleiche(schritt, `${side} Tief`, low, l[side]?.intra_month_low_cents);
    vergleiche(schritt, `${side} Tief am`, shift(y.low_on), dayOf(l[side]?.intra_month_low_on));
    vergleiche(schritt, `${side} unter der Schwelle (Monatsende)`, below, l[side]?.below_threshold_cents);
    vergleiche(schritt, `${side} unter der Schwelle (Tief)`, below, l[side]?.intra_month_low_below_threshold_cents);
    readSide(schritt, l, side, SOLL.reach.year_end);
  }
}
function readSchedule(get: Get, schritt: string, ids: Ids): void {
  const s = get("investment-funding", "loan_schedule", { investment_plan_id: ids.project, detail_id: ids.loan, as_of: `${YEAR}-12-06` });
  const rows = list(s, "rows");
  const soll = SOLL.schedule;
  vergleiche(schritt, "Rate", soll.rate_cents, s.rate_cents);
  vergleiche(schritt, "Raten", soll.rows, rows.length);
  vergleiche(schritt, "Zins gesamt (Plan)", soll.total_interest_cents, s.schedule_total_interest_cents);
  for (const which of ["first", "last"] as const) {
    const want = soll[which];
    const row = rows.find((r) => r.no === want.no);
    vergleiche(schritt, `${which} Fälligkeit`, shift(want.due_date), dayOf(row?.due_date));
    for (const field of ["interest_cents", "principal_cents", "payment_cents", "rest_cents"] as const) vergleiche(schritt, `${which} ${field}`, want[field], row?.[field]);
  }
  const firstYear = rows.filter((r) => String(r.due_date).startsWith(String(YEAR)));
  vergleiche(schritt, "erstes Jahr Raten", soll.first_year.rows, firstYear.length);
  vergleiche(schritt, "erstes Jahr Zins", soll.first_year.interest_cents, firstYear.reduce((t, r) => t + r.interest_cents, 0));
  vergleiche(schritt, "erstes Jahr Tilgung", soll.first_year.principal_cents, firstYear.reduce((t, r) => t + r.principal_cents, 0));
}

type Expected = Pick<Pruefung, "schritt" | "feld" | "soll">;
/** The comparisons a cut-off makes — field and expected value — taken without any call. */
export function expectedChecks(read: (get: Get) => void): Expected[] {
  const outer = pruefungen;
  pruefungen = [];
  try {
    read(EMPTY);
    return pruefungen.map(({ schritt, feld, soll }) => ({ schritt, feld, soll }));
  } finally {
    pruefungen = outer;
  }
}
type Proof = { dataset: string; checks: Pruefung[] };
/**
 * A stored proof stands for a cut-off only when it is complete (finding 6): the data set it was
 * taken with, every comparison of the cut-off with today's expected value, and all of them ok.
 */
export function proofProblem(stored: unknown, expected: Expected[], dataset: string): string | null {
  const proof = stored as Proof | undefined;
  if (!proof || !Array.isArray(proof.checks)) return "kein gespeicherter Nachweis";
  if (proof.dataset !== dataset) return "Nachweis mit einem anderen Datensatzstand";
  if (proof.checks.length !== expected.length) return `Nachweis mit ${proof.checks.length} statt ${expected.length} Prüfungen`;
  const gap = expected.findIndex((want, n) => proof.checks[n]?.schritt !== want.schritt || proof.checks[n]?.feld !== want.feld || proof.checks[n]?.soll !== want.soll);
  if (gap >= 0) return `Nachweis weicht bei „${expected[gap]!.schritt} ${expected[gap]!.feld}“ vom heutigen Sollwert ab`;
  // Every stored actual value against today's expected value; the stored `ok` counts for nothing.
  const failed = proof.checks.filter((p) => !holds(p)).length;
  return failed ? `Nachweis mit ${failed} Abweichungen` : null;
}

/**
 * A cut-off is read once, before the first write that follows it in time (`next`). Once that
 * write began, only a complete stored proof stands for it; otherwise the run stops before the
 * next write — the cut-off is never read again over a later stand. A deviation stops the run.
 */
let datasetStand = "";
type StageName = (typeof STAGE_ORDER)[number][0];
/** The reads of the cut-offs, set in main; they take every id from the state when they run. */
let stageReads: Record<StageName, (get: Get) => void> | null = null;
const nextOf = (name: StageName) => STAGE_ORDER.find(([n]) => n === name)![1];
/** A cut-off already passed (its next write is in the state) stands only with its complete proof. */
function passedProblem(name: StageName): string | null {
  return proofProblem(state.proofs?.[name], expectedChecks(stageReads![name]), datasetStand);
}
/**
 * On a resume, before the first write: every cut-off already passed, with its proof recomputed
 * against today's expected values (Gegenlesen 51b24773..1aba4c74, 6). One without a complete
 * proof stops the run before anything is written — also a missing earlier step cannot run first.
 */
function verifyPassed(): void {
  for (const [name, next] of STAGE_ORDER) {
    if (!(next in state)) continue;
    const problem = passedProblem(name);
    if (problem) {
      report("abgebrochen");
      throw new Error(`Stand ${name}: ${problem} — Abbruch vor dem ersten Schreiben.`);
    }
  }
}
function stage(name: StageName): void {
  const read = stageReads![name];
  const expected = expectedChecks(read);
  if (nextOf(name) in state) {
    const problem = passedProblem(name);
    if (problem) {
      report("abgebrochen");
      throw new Error(`Stand ${name}: ${problem} — es wird nichts weiter geschrieben.`);
    }
    pruefungen.push(...(state.proofs[name] as Proof).checks.map((p) => ({ ...p, ok: holds(p) })));
    stagesPassed += 1;
    return;
  }
  const start = pruefungen.length;
  read(live);
  const checks = pruefungen.slice(start);
  state.proofs = { ...state.proofs, [name]: { dataset: datasetStand, checks } satisfies Proof };
  save();
  const failed = checks.filter((p) => !p.ok);
  if (failed.length || checks.length !== expected.length) {
    report("abgebrochen");
    for (const p of failed) console.log(`✗ ${p.schritt} ${p.feld}: Soll ${typeof p.soll === "number" ? euro(p.soll) : p.soll}, Ist ${typeof p.ist === "number" ? euro(p.ist) : p.ist}`);
    throw new Error(`Stand ${name}: ${failed.length} Abweichungen — es wird nichts weiter geschrieben. Bericht: bericht-${YEAR}.json`);
  }
  stagesPassed += 1;
  console.log(`✓ Stand ${name}: ${checks.length} Prüfungen ohne Abweichung`);
}
/** The final costs per item: the final invoices (SCHLUSS) of the data set, gross (B1). */
export function finalCosts(dataset: any): Record<string, number> {
  return Object.fromEntries((dataset?.verlauf?.rechnungen ?? []).filter((r: any) => r.art === "SCHLUSS").map((r: any) => [r.posten, r.brutto_cents]));
}

// ── Run ────────────────────────────────────────────────────────────────────────────────────
const ACCOUNT_NAME = `${PREFIX} ${YEAR} Girokonto`;
const PLAN_NOTES = `${PREFIX} Ersatzhaushalt für den Nachweis Z4.2 (${YEAR}/${NEXT})`;
const FUNCTION_OF: Record<string, string> = { BAU: "COST", VALUTA: "LOAN_PAYOUT", SPENDE: "DONATION", ZUSCHUSS: "GRANT", ZUSCHUSS_RUECKZAHLUNG: "GRANT_REPAYMENT" };

/** Every object of the kinds the run touches, as it stands now (reads only). */
function readSnapshot(projectTitle: string): Snapshot {
  const own = [state[`plan_${YEAR}`], state[`plan_${NEXT}`]].filter((id): id is string => typeof id === "string");
  const snap: Snapshot = {
    plans: list(fin("plan-period", "list"), "plans", "items").filter((p) => !p.department_id),
    planShown: Object.fromEntries(own.map((id) => [id, fin("plan-period", "show", { plan_id: id })])),
    accounts: list(fin("money-account", "list", { include_archived: true }), "accounts", "items").filter((a) => a.name === ACCOUNT_NAME),
    projects: list(fin("investment-plan", "list"), "plans", "items").map((p) => p.plan ?? p).filter((p) => p.title === projectTitle),
    positions: {}, openItems: {}, entries: {},
  };
  if (typeof state.project === "string") {
    snap.items = list(fin("investment-item", "list", { investment_plan_id: state.project }), "items");
    snap.sources = list(fin("investment-funding", "list", { investment_plan_id: state.project }), "sources", "items");
    snap.loans = list(fin("investment-plan", "loan_details", { investment_plan_id: state.project }), "loan_details", "items");
    if (state.sources?.zuschuss && !state.case) {
      snap.grantCase = list(fin("investment-plan", "coverage", { investment_plan_id: state.project }), "sources").find((r) => r.id === state.sources.zuschuss)?.funding_case_id ?? null;
    }
    if (state.case) {
      snap.caseShown = fin("investment-funding", "funding_case_show", { case_id: state.case });
      snap.decisions = list(fin("investment-funding", "decisions", { case_id: state.case }));
    }
  }
  for (const id of own) {
    snap.positions[id] = list(fin("plan-period", "positions", { plan_id: id }), "positions", "items");
    snap.openItems[id] = list(fin("result", "open_items", { plan_id: id }), "items", "open_items");
    for (const position of snap.positions[id]!) if (typeof position?.id === "string") snap.entries[position.id] = list(act("cai.finance.15.entry_list", { position_id: position.id }), "entries", "items");
  }
  return snap;
}

async function main() {
  const problem = yearProblem(YEAR);
  if (problem) throw new Error(problem);
  if (process.env.FLUSS_Z2_YEAR !== undefined) throw new Error("FLUSS_Z2_YEAR gehört zum Z2-Lauf — bitte entfernen.");
  const dataset = loadDataset();
  if (!dataset) throw new Error("Datensatz K21 nicht gefunden (FINANCE_FLOW_DATASET) — ohne ihn kein Lauf.");
  const wrong = checkSoll(dataset);
  if (wrong.length) throw new Error(`Sollwerte passen nicht zum Datensatz: ${wrong.join("; ")}`);
  datasetStand = createHash("sha256").update(JSON.stringify(dataset)).digest("hex");
  const S = dataset.stammdaten;
  const bookings: any[] = dataset.verlauf.buchungen.filter((b: any) => b.art !== "TRANSFER");
  const [bsd1, bsd2] = ["BSD1", "BSD2"].map((id) => dataset.verlauf.bescheide.find((b: any) => b.id === id));
  const projectTitle = `${PREFIX} ${YEAR} ${S.vorhaben.titel}`;
  mkdirSync(brauchtOrt(HERE, "FLUSS_Z42_DIR"), { recursive: true });
  state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
  report("läuft"); // an aborted run never leaves an older green report behind
  bindDev(false);
  if (Object.keys(state).length && (state.club_id !== DEV_CLUB || state.year !== YEAR)) throw new Error("Der state gehört zu einem anderen Verein oder Jahr — Abbruch ohne Änderung.");
  // Before the first write and on every resume: everything that exists against the state.
  const found = collisions(readSnapshot(projectTitle), state, { year: YEAR, next: NEXT, notes: PLAN_NOTES });
  if (found.length) throw new Error(`Kollision: ${found.join("; ")} (${STATE_FILE}) — Abbruch ohne Änderung.`);
  // The reads of the cut-offs take every id from the state when they run, so a resume can check
  // every cut-off already passed before its first write (finding 6).
  const stateIds = (): Ids => ({ project: state.project, items: state.items ?? {}, sources: state.sources ?? {}, loan: state.loan });
  const F1 = `${YEAR}-12-06`;
  const YE = `${YEAR}-12-31`;
  const E14 = shift(SOLL.op2.settled_on);
  stageReads = {
    "F1": (get) => {
      const ids = stateIds();
      const c = readCoverage(get, "F1 Deckung", ids, F1, SOLL.coverage.F1, "F1");
      const row = list(c, "sources").find((r) => r.id === ids.sources.darlehen);
      vergleiche("F1 Darlehen", "Restschuld nach Buchungen", SOLL.loan_rest_F1.rest_by_entries_cents, row?.rest_by_entries_cents);
      vergleiche("F1 Darlehen", "Restschuld nach Plan", SOLL.loan_rest_F1.rest_by_schedule_cents, row?.rest_by_schedule_cents);
      readInstalments(get, "F1 Raten", ids, F1, SOLL.instalments.F1);
      readLiquidity(get, "F1 Liquidität", ids, F1, SOLL.liquidity.F1, "F1");
    },
    "F2": (get) => {
      const ids = stateIds();
      readCoverage(get, "F2 Deckung", ids, F1, SOLL.coverage.F2, "F2");
      readInstalments(get, "F2 Raten", ids, F1, SOLL.instalments.F2);
      readLiquidity(get, "F2 Liquidität", ids, F1, SOLL.liquidity.F2, "F2");
      readSchedule(get, "Tilgungsplan", ids);
    },
    "31.12.": (get) => {
      const ids = stateIds();
      const c = readCoverage(get, "31.12. Deckung", ids, YE, SOLL.coverage.year_end, "year_end");
      // B1 counter-check: the shell keeps its invoice amount while 20.000 € are still open.
      const shell = list(c, "items").find((r) => r.id === ids.items.rohbau);
      for (const [field, cents] of Object.entries(SOLL.shell_year_end)) vergleiche("31.12. Rohbau", field, cents, shell?.[field]);
      readInstalments(get, "31.12. Raten", ids, YE, SOLL.instalments.year_end);
      readYearEndLiquidity(get, "31.12. Liquidität", ids);
    },
    // Up to E14, which pays the repayment back (finding 15): OP2 still stands and the coverage
    // reports that it differs from the open repayment.
    "29.01. OP2": (get) => {
      const ids = stateIds();
      const c = get("investment-plan", "coverage", { investment_plan_id: ids.project, as_of: E14 });
      const grant = list(c, "sources").find((r) => r.id === ids.sources.zuschuss);
      vergleiche("29.01. Zuschuss", "repaid_cents", SOLL.op2.repaid_cents, grant?.repaid_cents);
      vergleiche("29.01. Zuschuss", "repayment_open_cents", SOLL.op2.repayment_open_cents, grant?.repayment_open_cents);
      vergleiche("29.01. Zuschuss", "open_item_cents", SOLL.op2.open_item_cents, grant?.open_item_cents);
      vergleiche("29.01. Deckung", `Hinweis ${SOLL.op2.caveat}`, true, Array.isArray(c.status_caveats) && c.status_caveats.includes(SOLL.op2.caveat));
      const op2 = list(get("result", "open_items", { plan_id: state[`plan_${YEAR}`] }), "items", "open_items").find((o) => o.id === state.decision_BSD2?.op2);
      vergleiche("29.01. OP2", "Art", SOLL.op2.kind, op2?.kind);
      // The label only as the result of the comparison (R2-12).
      vergleiche("29.01. OP2", "Bezeichnung wie die Rückforderung", true, op2?.label === SOLL.op2.label);
      vergleiche("29.01. OP2", "Betrag", SOLL.op2.amount_cents, op2?.amount_cents);
      vergleiche("29.01. OP2", "fällig", shift(SOLL.op2.due_date), dayOf(op2?.due_date));
    },
    "30.06.": (get) => {
      const ids = stateIds();
      readCoverage(get, "30.06. Deckung", ids, `${NEXT}-06-30`, SOLL.coverage.mid, "mid");
      readInstalments(get, "30.06. Raten", ids, `${NEXT}-06-30`, SOLL.instalments.mid);
      vergleiche("30.06. OP2", "offene Posten im Haushalt", 0, list(get("result", "open_items", { plan_id: state[`plan_${YEAR}`] }), "items", "open_items").length);
    },
  };
  verifyPassed();
  if (!state.club_id) { state.club_id = DEV_CLUB; state.year = YEAR; save(); }

  // ── Plans, account, project ──
  for (const year of [YEAR, NEXT]) {
    const id = once(`plan_${year}`, () => idOf(fin("plan-period", "create", { data: { year, label: `Fluss Z4.2 ${year}`, available_capital_cents: 0, notes: PLAN_NOTES } }, `plan-${year}`), "Haushalt"));
    once(`plan_${year}_active`, () => (fin("plan-period", "show", { plan_id: id }).status === "ACTIVE" ? "ACTIVE" : fin("plan-period", "update", { plan_id: id, data: { status: "ACTIVE" } }, `plan-${year}-active`).status ?? "ACTIVE"));
  }
  const planY: string = state[`plan_${YEAR}`];
  const planNext: string = state[`plan_${NEXT}`];
  // No opening: the liquidity starts from the confirmed capital, not from the account (B8).
  const accountId = once("account", () => idOf(fin("money-account", "create", { data: { name: ACCOUNT_NAME, kind: "BANK", iban_last4: String(YEAR) } }, "account"), "Konto"));
  const project = once("project", () => idOf(fin("investment-plan", "create", { data: {
    title: projectTitle, description: `${PREFIX} Datensatz K21`, start_year: YEAR, end_year: NEXT, available_capital_cents: S.einsatz_kapital.betrag_cents,
  } }, "project"), "Vorhaben"));
  state.items ??= {};
  state.sources ??= {};
  for (const [n, p] of S.posten.entries()) {
    if (!state.items[p.key]) { state.items[p.key] = idOf(fin("investment-item", "create", { investment_plan_id: project, data: {
      title: p.titel, phase: p.phase, estimated_cost_cents: p.ansatz_cents, planned_date: shift(p.geplant_bis), order_index: n,
    } }, `item-${p.key}`), "Posten"); save(); }
  }
  for (const q of S.quellen) {
    if (!state.sources[q.key]) { state.sources[q.key] = idOf(fin("investment-funding", "create", { investment_plan_id: project, data: {
      title: q.titel, source_type: q.typ, amount_cents: q.plan_cents,
    } }, `source-${q.key}`), "Quelle"); save(); }
  }
  const items: Record<string, string> = state.items;
  const sources: Record<string, string> = state.sources;

  // ── Capital (B9, with the confirmed amount), payment plan of 06.12., threshold ──
  const ek = S.einsatz_kapital;
  once("capital", () => fin("investment-plan", "update", { investment_plan_id: project, data: {
    safety_threshold_cents: S.sicherheitsschwelle_cents, available_capital_as_of: shift(ek.stichtag), available_capital_origin: ek.herkunft,
    available_capital_binding: ek.bindung, available_capital_contains_project_inflows: ek.enthaelt_darlehen, available_capital_confirmed_cents: ek.betrag_cents,
  } }, "capital") && true);
  const plan0612 = S.zahlungsplan_stand_2026_12_06;
  for (const k of ["rohbau", "innenausbau"]) {
    once(`rest_due_${k}`, () => fin("investment-item", "update", { investment_plan_id: project, item_id: items[k], data: { rest_due_date: shift(plan0612[k]) } }, `rest-due-${k}`) && true);
  }
  once("donation_date", () => fin("investment-funding", "update", { investment_plan_id: project, source_id: sources.spenden, data: { expected_date: shift(plan0612.spenden_rest) } }, "donation-date") && true);

  // ── Take-over into the first year (items of the year, every function of the sources) ──
  const takeOver = (year: number, planId: string, lines: object[], step: string): Record<string, string> => once(step, () => {
    if (list(fin("plan-period", "positions", { plan_id: planId }), "positions", "items").length) throw new Error(`Haushaltsposten im Haushalt ${year} vor der Übernahme — Abbruch ohne Änderung.`);
    return takeOverPositions(fin("investment-plan", "take_over", { investment_plan_id: project, data: { finance_plan_id: planId, preview: false, lines } }, step), { ...items, ...sources }, year);
  });
  const years = dataset.tilgungsplan.je_jahr;
  // The club is nonprofit, so the service refuses a line without a sphere (take_over_sphere_required).
  // One sphere for all: coverage, instalments and liquidity do not read it; the split of the data set is not proven here.
  const line = (type: string, target: string, fn: string, cents: number, over = false) => ({ target_type: type, target_id: target, function: fn, amount_cents: cents, tax_sphere: "IDEELL", ...(over ? { allow_over_estimate: true } : {}) });
  const positionsY = takeOver(YEAR, planY, [
    ...S.posten.filter((p: any) => p.haushaltsjahr === 2026).map((p: any) => line("INVESTMENT_ITEM", items[p.key]!, "COST", p.ansatz_cents)),
    line("FUNDING_SOURCE", sources.zuschuss!, "GRANT", S.quellen.find((q: any) => q.key === "zuschuss").plan_cents),
    line("FUNDING_SOURCE", sources.spenden!, "DONATION", S.quellen.find((q: any) => q.key === "spenden").plan_cents),
    line("FUNDING_SOURCE", sources.darlehen!, "LOAN_PAYOUT", S.darlehen.betrag_cents),
    line("FUNDING_SOURCE", sources.darlehen!, "LOAN_PRINCIPAL", years["2026"].tilgung_cents),
    line("FUNDING_SOURCE", sources.darlehen!, "LOAN_INTEREST", years["2026"].zins_cents),
  ], "take_over_first");

  // ── Funding case and decision BSD1 (B4, B5), commitment of the loan (B6) ──
  const caseId = once("case", () => idOf(confirmed("investment-funding", "funding_case_create", { investment_plan_id: project, source_id: sources.zuschuss, data: {
    basis: "DECISION", purpose: bsd1.zweck, conditions: String(bsd1.auflage).replace(/\b2027\b/g, String(NEXT)), conditions_check: { state: "MET" },
    instalments: [
      { reference: "1. Rate", due_date: shift(bookings.find((b) => b.art === "ZUSCHUSS").booking_date), amount_cents: bookings.find((b) => b.art === "ZUSCHUSS").betrag_cents },
      { reference: "Schlussrate", due_date: shift(plan0612.zuschuss_schlussrate), amount_cents: bsd1.anspruch_cents - bookings.find((b) => b.art === "ZUSCHUSS").betrag_cents },
    ],
  } }, "case"), "Fördervorgang"));
  const decide = (bsd: any, extra: object) => {
    // Before the decision: the stored case is the case of the grant source of the project (finding 2).
    const problem = caseProblem(fin("investment-funding", "funding_case_show", { case_id: caseId }), { id: caseId, project, source: sources.zuschuss });
    if (problem) throw new Error(`${problem} — Abbruch vor dem Bescheid ${bsd.id}.`);
    if (list(fin("investment-funding", "decisions", { case_id: caseId })).some((d) => d.document_ref === bsd.id)) throw new Error(`Bescheid ${bsd.id} besteht schon ohne Kennung im state — Abbruch ohne Änderung.`);
    return confirmed("investment-funding", "decision_create", { case_id: caseId, data: {
      kind: bsd.art === "BEWILLIGUNG" ? "APPROVAL" : "REVOCATION", decided_on: shift(bsd.datum), valid_claim_cents: bsd.anspruch_cents,
      document_ref: bsd.id, idempotency_key: `finance-flow-z42-${YEAR}-${bsd.id}`, ...extra,
    } }, `decision-${bsd.id}`);
  };
  once("decision_BSD1", () => idOf(decide(bsd1, {}), "Bescheid"));
  const loan = once("loan", () => {
    if (exists(() => fin("investment-funding", "loan_show", { investment_plan_id: project, source_id: sources.darlehen }))) throw new Error("Darlehen an der Darlehensquelle besteht schon ohne Kennung im state — Abbruch ohne Änderung.");
    return idOf(fin("investment-funding", "loan_create", { investment_plan_id: project, source_id: sources.darlehen, data: {
      lender: `${PREFIX} Sparkasse`, interest_rate_pct: S.darlehen.zins_promille / 10, loan_term_months: S.darlehen.laufzeit_monate, repayment_type: S.darlehen.art,
    } }, "loan"), "Darlehen");
  });
  once("loan_commitment", () => fin("investment-funding", "loan_update", { investment_plan_id: project, detail_id: loan, data: {
    committed_on: shift(S.darlehen.zusage), committed_cents: S.darlehen.betrag_cents, first_due_date: shift(S.darlehen.erste_faelligkeit), due_day: S.darlehen.faellig_am_tag,
  } }, "loan-commitment") && true);
  // ── Bookings, instalments and completions in the order of the data set ──
  state.entries ??= {};
  const yearOf = (b: any) => (Number(b.booking_date.slice(0, 4)) === 2026 ? YEAR : NEXT);
  const planOf = (year: number) => (year === YEAR ? planY : planNext);
  const positionOf = (b: any): string => {
    const positions: Record<string, string> = yearOf(b) === YEAR ? positionsY : state.take_over_next;
    const position = positions?.[`${b.ref}:${FUNCTION_OF[b.art]}`];
    if (!position) throw new Error(`${b.id}: kein Posten ${b.ref}:${FUNCTION_OF[b.art]} im Haushalt ${yearOf(b)} — Abbruch.`);
    return position;
  };
  /**
   * Before every booking, reversal and instalment (Gegenlesen 51b24773..1aba4c74, 2 and 5): no
   * foreign club plan from the first stand-in year on — also none created since the start — and
   * every stored position of the year in its own plan with its source and function.
   */
  const beforeBooking = (year: number, what: string) => {
    const plans = list(fin("plan-period", "list"), "plans", "items").filter((p) => !p.department_id);
    const rows = list(fin("plan-period", "positions", { plan_id: planOf(year) }), "positions", "items");
    const problems = [
      ...foreignPlans(plans, state, { year: YEAR, next: NEXT, notes: PLAN_NOTES }),
      ...storedPositions(rows, year === YEAR ? positionsY : state.take_over_next, { plan: planOf(year), year, items, sources }),
    ];
    if (problems.length) throw new Error(`${[...new Set(problems)].join("; ")} — Abbruch vor ${what}.`);
  };
  const book = (b: any) => {
    if (state.entries[b.id]) return;
    if (b.storno_von) {
      // Before the reversal: the stored id is the run's entry — by its detail — on its position,
      // plan, account, amount, day and description, not reversed yet (findings 1–3).
      const original = bookings.find((x) => x.id === b.storno_von);
      const position = positionOf(original);
      const id = state.entries[b.storno_von];
      beforeBooking(yearOf(original), `dem Storno ${b.id}`);
      const problem = reversalProblem(fin("detail", "entry", { entry_id: id }), {
        id, plan: planOf(yearOf(original)), position, account: accountId, cents: original.betrag_cents,
        booking_date: shift(original.booking_date), description: `${PREFIX} ${original.id}`,
      });
      if (problem) throw new Error(`${problem} (${b.storno_von}) — Abbruch vor dem Storno.`);
      state.entries[b.id] = idOf(fin("entry", "reverse", { entry_id: id, data: {
        reason: `${PREFIX} Doppelt erfasst`, booking_date: shift(b.booking_date),
      } }, `entry-${b.id}`), "Storno");
      save();
      console.log(`✓ entry_${b.id}`);
      return;
    }
    const position = positionOf(b);
    const description = `${PREFIX} ${b.id}`;
    beforeBooking(yearOf(b), `der Buchung ${b.id}`);
    if (list(act("cai.finance.15.entry_list", { position_id: position }), "entries", "items").some((e) => e.description === description)) throw new Error(`Buchung ${b.id} besteht schon ohne Kennung im state — Abbruch ohne Änderung.`);
    state.entries[b.id] = idOf(fin("entry", "entry_create", { position_id: position, data: {
      description, booking_date: shift(b.booking_date), payment_date: shift(b.booking_date), money_account_id: accountId,
      ...(b.betrag_cents > 0 ? { revenue_cents: b.betrag_cents } : { expense_cents: -b.betrag_cents }),
      receipt_exemption_reason: `${PREFIX} Simulation: Originalbeleg im Ordner ${yearOf(b)}, Blatt ${b.id}.`,
    } }, `entry-${b.id}`), "Buchung");
    save();
    console.log(`✓ entry_${b.id}`);
  };
  const rate = (no: number) => once(`rate_${no}`, () => {
    // Before the instalment: the stored loan is the loan of the loan source (finding 2).
    const problem = loanProblem(list(fin("investment-plan", "loan_details", { investment_plan_id: project }), "loan_details", "items"), { id: loan, source: sources.darlehen });
    if (problem) throw new Error(`${problem} — Abbruch vor Rate ${no}.`);
    const group = `RATE-${String(no).padStart(3, "0")}`;
    const interest = bookings.find((b) => b.document_group_id === group && b.art === "ZINS");
    const principal = bookings.find((b) => b.document_group_id === group && b.art === "TILGUNG");
    beforeBooking(yearOf(interest), `Rate ${no}`);
    const answer = confirmed("investment-funding", "instalment_book", { investment_plan_id: project, detail_id: loan, no, data: {
      interest_cents: -interest.betrag_cents, principal_cents: -principal.betrag_cents, booking_date: shift(interest.booking_date),
      payment_date: shift(interest.booking_date), money_account_id: accountId,
      receipt_exemption_reason: `${PREFIX} Simulation: Kontoauszug im Ordner ${yearOf(interest)}, Rate ${no}.`,
    } }, `rate-${no}`);
    return { id: idOf(answer, "Rate"), interest_entry_id: answer.interest_entry_id, principal_entry_id: answer.principal_entry_id };
  });
  // B1: the final costs are the final invoices of the data set, not the payments (finding 14).
  const finals = finalCosts(dataset);
  const complete = (k: string) => once(`complete_${k}`, () => {
    if (typeof finals[k] !== "number") throw new Error(`Keine Schlussrechnung für ${k} im Datensatz — Abbruch vor der Fertigmeldung.`);
    return fin("investment-item", "complete", { investment_plan_id: project, item_id: items[k], data: {
      completed_on: shift(S.abgeschlossen_am[k]), final_cost_cents: finals[k],
    } }, `complete-${k}`) && true;
  });
  const plain = bookings.filter((b) => b.art !== "ZINS" && b.art !== "TILGUNG");
  /**
   * Everything the data set dates in (from, to] and records by `recordedBy`, in the order of the
   * days; the completions of the window last, after its bookings (as the service's K21 build does:
   * the outdoor works are completed on 20.05. and still booked on 31.05. and 10.06.).
   */
  const until = (from: string, to: string, recordedBy: string) => {
    const events: Array<[string, () => void]> = [];
    for (const b of plain) if (b.booking_date > from && b.booking_date <= to && b.erfasst_am <= recordedBy) events.push([b.booking_date, () => book(b)]);
    for (const b of bookings) if (b.art === "ZINS" && b.booking_date > from && b.booking_date <= to && b.erfasst_am <= recordedBy) events.push([b.booking_date, () => rate(Number(b.document_group_id.split("-")[1]))]);
    events.sort((a, b) => a[0].localeCompare(b[0]));
    for (const [k, day] of Object.entries(S.abgeschlossen_am) as [string, string][]) if (day > from && day <= to) events.push([day, () => complete(k)]);
    for (const [, run] of events) run();
  };
  const dayBefore = (day: string) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };

  // Up to F1: everything dated and recorded by 06.12., instalment 1 included (2–7 are recorded on 10.12.).
  until("2025-12-31", "2026-12-06", "2026-12-06");
  stage("F1");
  // Instalments 2–7, recorded on 10.12. (F2).
  for (let no = 2; no <= 7; no++) rate(no);
  stage("F2");

  // To the year end. RF10 (v1.3 § 4): after F1 and F2 the rest of the shell moves to 20.01.
  once("rest_due_rohbau_moved", () => fin("investment-item", "update", { investment_plan_id: project, item_id: items.rohbau, data: { rest_due_date: `${NEXT}-01-20` } }, "rest-due-rohbau-moved") && true);
  until("2026-12-06", dayBefore(bsd2.datum), "2027-01-05");
  // BSD2 with the repayment: the open item goes to the club plan of the day of effect (B5),
  // checked here against the run's own plan of that year. OP2 is the one item the decision added
  // to that plan, with its repayment (finding 7).
  const repayment = { amount_cents: bsd2.rueckforderung_cents, due_date: shift(bsd2.rueckforderung_faellig), label: SOLL.op2.label };
  const bsd2Done = once("decision_BSD2", () => {
    const shown = fin("plan-period", "show", { plan_id: planY });
    const day = shift(bsd2.datum);
    if (shown.period_start > day || shown.period_end < day) throw new Error(`Der Haushalt ${YEAR} umfasst den ${day} nicht — Abbruch vor dem Bescheid.`);
    const before = list(fin("result", "open_items", { plan_id: planY }), "items", "open_items");
    const answer = decide(bsd2, { repayment_cents: repayment.amount_cents, repayment_due: repayment.due_date, expected_open_item_plan_id: planY });
    const warnings = Array.isArray(answer.warnings) ? answer.warnings : [];
    const after = list(fin("result", "open_items", { plan_id: planY }), "items", "open_items");
    return { id: idOf(answer, "Bescheid"), own_plan: answer.open_item_plan_id === planY, item_created: !warnings.includes("repayment_open_item_not_created"), op2: createdOpenItem(before, after, repayment) };
  });
  vergleiche("BSD2", "offener Posten im eigenen Haushalt", true, bsd2Done.own_plan);
  vergleiche("BSD2", "offener Posten angelegt", true, bsd2Done.item_created);
  vergleiche("BSD2", "genau ein neuer offener Posten mit der Rückforderung", true, typeof bsd2Done.op2 === "string");
  until(bsd2.datum, "2026-12-31", "2027-01-05");
  stage("31.12.");

  // The following half year: take-over into the second plan (haushalt_2027), bookings,
  // instalments 9–14, completions with final costs.
  const next = dataset.haushalt_2027.posten;
  state.take_over_next = takeOver(NEXT, planNext, [
    line("INVESTMENT_ITEM", items.rohbau!, "COST", -next.rohbau_schlussrechnung_cents, true),
    line("INVESTMENT_ITEM", items.innenausbau!, "COST", -next.innenausbau_uebertrag_cents, true),
    line("INVESTMENT_ITEM", items.aussen!, "COST", -next.aussenanlagen_scheibe_cents, true),
    line("FUNDING_SOURCE", sources.zuschuss!, "GRANT_REPAYMENT", -next.zuschuss_rueckforderung_cents),
    line("FUNDING_SOURCE", sources.spenden!, "DONATION", next.spenden_rest_cents, true),
    line("FUNDING_SOURCE", sources.darlehen!, "LOAN_PRINCIPAL", -next.darlehen_tilgung_finanzierung_cents),
    line("FUNDING_SOURCE", sources.darlehen!, "LOAN_INTEREST", -next.darlehenszins_cents),
  ], "take_over_next");
  save();
  // Up to E14 (stage "29.01. OP2"); then the run settles OP2 the only way the service offers —
  // the open item of the plan is removed (B5: no partial settling, § 0).
  until("2026-12-31", SOLL.op2.settled_on, "2027-06-30");
  stage("29.01. OP2");
  once("op2_settled", () => {
    const op2 = state.decision_BSD2?.op2;
    if (typeof op2 !== "string") throw new Error("OP2: keine Kennung im state — Abbruch vor dem Ausgleich.");
    // Right before the removal: the item is still the item of BSD2 (finding 7).
    const problem = op2Problem(list(fin("result", "open_items", { plan_id: planY }), "items", "open_items"), list(fin("investment-funding", "decisions", { case_id: caseId })),
      { id: op2, plan: planY, decision: state.decision_BSD2.id, ...repayment });
    if (problem) throw new Error(`${problem} — Abbruch vor dem Ausgleich von OP2.`);
    fin("result", "open_item_delete", { plan_id: planY, item_id: op2 }, "op2-settle");
    return true;
  });
  until(SOLL.op2.settled_on, "2027-06-30", "2027-06-30");
  stage("30.06.");

  const abweichungen = pruefungen.filter((x) => !x.ok);
  report(abweichungen.length ? "abweichend" : "grün", { plans: [planY, planNext], project_id: project });
  for (const x of abweichungen) console.log(`✗ ${x.schritt} ${x.feld}: Soll ${typeof x.soll === "number" ? euro(x.soll) : x.soll}, Ist ${typeof x.ist === "number" ? euro(x.ist) : x.ist}`);
  console.log(`${pruefungen.length} Prüfungen, ${abweichungen.length} Abweichungen. Bericht: ${join(HERE, `bericht-${YEAR}.json`)}`);
  if (abweichungen.length) process.exit(1);
}

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    // Without the data set the comparison with it did not run: that is no success.
    const dataset = loadDataset();
    const wrong = checkSoll(dataset ?? undefined);
    const problem = yearProblem(YEAR);
    for (const w of [...wrong, ...(problem ? [problem] : [])]) console.log(`✗ ${w}`);
    if (!dataset) console.log("✗ Datensatz K21 nicht gefunden (FINANCE_FLOW_DATASET) — der Abgleich mit ihm lief nicht.");
    console.log(wrong.length || problem ? `${wrong.length + (problem ? 1 : 0)} Fehler.` : dataset ? "Sollwerte passen zum Vertrag und zum Datensatz K21." : "Sollwerte in sich stimmig.");
    process.exit(wrong.length || problem || !dataset ? 1 : 0);
  }
  main().catch((error) => { console.error(String(error?.message ?? error)); process.exit(2); });
}
