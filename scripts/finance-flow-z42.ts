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
// Isolation: two consecutive stand-in years (FLUSS_Z42_YEAR, default 2030, and the year after),
// outside RESERVED_YEARS and the Z4 year 2021, and 4·n years after 2026, so every date of the
// data set (and the loan schedule up to 2046) keeps its weekday-free calendar: same leap years,
// same last days of February. Own plans, own money account, own project.
//
// No object is ever taken over by its name (v1.3 § 4, Runde 2 Befund 13): the state file keeps
// the club and the ids of the run's own objects. Before the first write, and before every later
// creation, the run looks for objects of the same kind; one that exists without its id in the
// state (or a state of another club or year) stops the run without a change.
//
// Order (v1.3 § 4): decision BSD1, commitment, instalment 1, read F1; instalments 2–7, read F2;
// to the year end (BSD2 with expected_open_item_plan_id, completion of the shell), read 31.12.;
// the following half year, read 30.06. Coverage at those cut-offs, schedule, liquidity at F1, F2
// and 31.12. with until. as_recorded cannot be set on DEV: the order of the writes stands in for
// the days of recording of the data set (erfasst_am), so every read happens before anything the
// data set records later.
//
// Only the Comvenio DEV club 57eb2f95-238c-4f3f-a932-aa8e20959510, checked before the first
// write. The finance data must be unlocked (comvenio finance key-status). Run:
//   COMVENIO_CLI_PROFILE=dev bun run scripts/finance-flow-z42.ts          # run on DEV
//   bun run scripts/finance-flow-z42.ts --check                           # offline
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { act, assertDevClub, cli, DEV_CLUB, dayOf, idOf, list } from "./finance-flow-z2";

const HERE = process.env.FLUSS_Z42_DIR ?? join(import.meta.dir, "finance-flow-z42");
const PREFIX = "[Fluss Z4.2]";
const YEAR = Number(process.env.FLUSS_Z42_YEAR ?? 2030);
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
    },
  },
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

// ── CLI, state and comparison ─────────────────────────────────────────────────────────────
/** A stable key per write step of this run and year. */
function key(step: string): string {
  const h = createHash("sha256").update(`${DEV_CLUB}:finance-flow-z42:${YEAR}:${step}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const unwrap = (res: any) => res?.result ?? res?.data ?? res;
function fin(area: string, op: string, input: object = {}, step?: string): any {
  const res = cli(["finance", "run", area, op, "--club", DEV_CLUB, "--input", JSON.stringify(input), ...(step ? ["--idempotency-key", key(step)] : [])]);
  if (res.widget === "confirmation" || res.confirmation_required) throw new Error(`${area} ${op}: nur Vorschau`);
  if (res.status && res.status !== "completed") throw new Error(`${area} ${op}: Status ${String(res.status).slice(0, 40)}`);
  return unwrap(res);
}
/** finance run ends with the preview of these steps; the run confirms it like a person would. */
function confirmed(area: string, op: string, input: object, step: string): any {
  const shown = cli(["finance", "run", area, op, "--club", DEV_CLUB, "--input", JSON.stringify(input), "--idempotency-key", key(step)]);
  const command = /--preview-id (\S+) --confirmation-token=(\S+) --idempotency-key (\S+)/.exec(String(shown.next_step ?? ""));
  if (!command) throw new Error(`${area} ${op}: keine Vorschau mit Bestätigungsbefehl — Abbruch.`);
  return unwrap(cli(["action", "confirm", "--preview-id", command[1]!, `--confirmation-token=${command[2]}`, "--idempotency-key", command[3]!, "--json"]));
}
/** Whether a read finds the object: a 404 is "no", every other failure stops the run. */
function exists(read: () => unknown): boolean {
  try { read(); return true; } catch (error) { if (/NOT_FOUND/.test(String((error as Error).message))) return false; throw error; }
}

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
function collision(what: string): never {
  throw new Error(`Kollision: ${what} besteht schon, die Kennung fehlt aber im state (${STATE_FILE}) — Abbruch ohne Änderung.`);
}

type Pruefung = { schritt: string; feld: string; soll: number | string | boolean; ist: number | string | boolean | null; ok: boolean };
let pruefungen: Pruefung[] = [];
function vergleiche(schritt: string, feld: string, soll: number | string | boolean, ist: unknown): void {
  // A value of another type is named by its type only: an answer can carry free texts.
  const shown = typeof ist === "number" || typeof ist === "boolean" || (typeof ist === "string" && /^[A-Za-z0-9_:.+-]{1,40}$/.test(ist)) ? ist : ist === null || ist === undefined ? null : `[${typeof ist}]`;
  pruefungen.push({ schritt, feld, soll, ist: shown as Pruefung["ist"], ok: typeof ist === typeof soll && ist === soll });
}
const euro = (cents: number) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;
function report(status: string, extra: object = {}): void {
  const abweichungen = pruefungen.filter((x) => !x.ok);
  writeFileSync(join(HERE, `bericht-${YEAR}.json`), JSON.stringify({ at: new Date().toISOString(), status, year: YEAR, club_id: DEV_CLUB, pruefungen, abweichungen: abweichungen.length, ...extra }, null, 2));
}

// ── Reads at a cut-off ─────────────────────────────────────────────────────────────────────
type Ids = { project: string; items: Record<string, string>; sources: Record<string, string>; loan: string };
function readCoverage(schritt: string, ids: Ids, asOf: string, soll: Coverage): any {
  const c = fin("investment-plan", "coverage", { investment_plan_id: ids.project, as_of: asOf });
  vergleiche(schritt, "Deckung verfügbar", true, c.available !== false);
  vergleiche(schritt, "Stichtag", asOf, dayOf(c.as_of));
  vergleiche(schritt, "Kostenprognose", soll.cost_forecast_cents, c.cost_forecast_cents);
  vergleiche(schritt, "Einsatz-Kapital", soll.equity_cents, c.equity_capital?.amount_cents);
  for (const side of ["expected", "secured"] as const) {
    for (const [field] of SIDE_KEYS) vergleiche(schritt, `${side}.${field}`, soll[side][field], c[side]?.[field]);
  }
  // B2: the light only from secured, with its caveats; computed_status never leaves the CLI.
  vergleiche(schritt, "Ampel (secured.status)", soll.status, c.secured?.status);
  vergleiche(schritt, "Hinweise vorhanden", true, Array.isArray(c.status_caveats));
  vergleiche(schritt, "Kapital bestätigt", false, Array.isArray(c.status_caveats) && c.status_caveats.includes("CAPITAL_UNCONFIRMED"));
  for (const source of ["zuschuss", "spenden", "darlehen"] as const) {
    const row = list(c, "sources").find((r) => r.id === ids.sources[source]);
    for (const [field, value] of Object.entries(soll[source])) vergleiche(schritt, `${source}.${field}`, value, row?.[field]);
  }
  return c;
}
function readInstalments(schritt: string, ids: Ids, asOf: string, soll: (typeof SOLL.instalments)["F1"]): void {
  // The list is club-wide: only the rows of this run's loan count.
  const rows = list(fin("investment-plan", "loan_instalments", { as_of: asOf }), "rows").filter((r) => r.loan_detail_id === ids.loan && String(r.due_date) <= asOf);
  const booked = rows.filter((r) => r.state === "BOOKED");
  const unclear = rows.filter((r) => r.state === "DUE_UNCLEAR");
  vergleiche(schritt, "Raten fällig", soll.due, rows.length);
  vergleiche(schritt, "Raten gebucht", soll.booked, booked.length);
  vergleiche(schritt, "Raten ungeklärt", soll.unclear, unclear.length);
  vergleiche(schritt, "ungeklärt Summe", soll.unclear_cents, unclear.reduce((t, r) => t + r.interest_cents + r.principal_cents, 0));
  vergleiche(schritt, "Zins gebucht", soll.interest_cents, booked.reduce((t, r) => t + r.interest_cents, 0));
  vergleiche(schritt, "Tilgung gebucht", soll.principal_cents, booked.reduce((t, r) => t + r.principal_cents, 0));
}
function readLiquidity(schritt: string, ids: Ids, asOf: string, soll: (typeof SOLL.liquidity)["F1"]): void {
  const l = fin("investment-plan", "liquidity", { investment_plan_id: ids.project, as_of: asOf });
  vergleiche(schritt, "Liquidität verfügbar", true, l.available !== false);
  vergleiche(schritt, "Anfang", soll.opening_cents, l.opening_cents);
  vergleiche(schritt, "Anfang am", shift(soll.opening_as_of), dayOf(l.opening_as_of));
  vergleiche(schritt, "Bestand am Stichtag", soll.balance_cents, l.balance_as_of_cents);
  vergleiche(schritt, "Schwelle", soll.threshold_cents, l.threshold_cents);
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
  }
}
function readYearEndLiquidity(schritt: string, ids: Ids): void {
  const y = SOLL.liquidity.year_end;
  const l = fin("investment-plan", "liquidity", { investment_plan_id: ids.project, as_of: `${YEAR}-12-31`, until: shift(y.until) });
  vergleiche(schritt, "Bestand am Stichtag", y.balance_cents, l.balance_as_of_cents);
  const interior = list(l, "open_flows").filter((f) => dayOf(f.date) === shift(y.interior_rest[0]) && f.amount_cents === y.interior_rest[1]);
  vergleiche(schritt, "Innenausbau am 31.12. (gesichert)", 1, interior.filter((f) => f.secured === true).length);
  for (const [side, ends] of [["expected", y.expected_month_end], ["secured", y.secured_month_end]] as const) {
    const got = list(l[side] ?? {}, "month_end_cents");
    vergleiche(schritt, `${side} Monatsenden Anzahl`, ends.length, got.length);
    ends.forEach((cents, n) => vergleiche(schritt, `${side} Monatsende ${n + 1}`, cents, got[n]?.cents));
  }
}
function readSchedule(schritt: string, ids: Ids): void {
  const s = fin("investment-funding", "loan_schedule", { investment_plan_id: ids.project, detail_id: ids.loan, as_of: `${YEAR}-12-06` });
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

/**
 * A cut-off is read once, before the first write that follows it in time (`next`). Once that
 * write began, the stored proof stands for it; without a complete one the cut-off counts as
 * failed — it is never read again over a later stand. A deviation stops the run here.
 */
function stage(name: string, next: string, read: () => void): void {
  const stored = state.proofs?.[name];
  if (next in state) {
    if (Array.isArray(stored) && stored.length > 0 && stored.every((p: Pruefung) => p.ok)) pruefungen.push(...stored);
    else pruefungen.push({ schritt: name, feld: "Nachweis vor dem nächsten Schritt", soll: "vollständig", ist: "fehlt", ok: false });
    return;
  }
  const start = pruefungen.length;
  read();
  state.proofs = { ...state.proofs, [name]: pruefungen.slice(start) };
  save();
  const failed = pruefungen.slice(start).filter((p) => !p.ok);
  if (failed.length) {
    report("abgebrochen");
    for (const p of failed) console.log(`✗ ${p.schritt} ${p.feld}: Soll ${typeof p.soll === "number" ? euro(p.soll) : p.soll}, Ist ${typeof p.ist === "number" ? euro(p.ist) : p.ist}`);
    throw new Error(`Stand ${name}: ${failed.length} Abweichungen — es wird nichts weiter geschrieben. Bericht: bericht-${YEAR}.json`);
  }
  console.log(`✓ Stand ${name}: ${pruefungen.length - start} Prüfungen ohne Abweichung`);
}

// ── Run ────────────────────────────────────────────────────────────────────────────────────
const ACCOUNT_NAME = `${PREFIX} ${YEAR} Girokonto`;
const PLAN_NOTES = `${PREFIX} Ersatzhaushalt für den Nachweis Z4.2 (${YEAR}/${NEXT})`;
const FUNCTION_OF: Record<string, string> = { BAU: "COST", VALUTA: "LOAN_PAYOUT", SPENDE: "DONATION", ZUSCHUSS: "GRANT", ZUSCHUSS_RUECKZAHLUNG: "GRANT_REPAYMENT" };

/** Before the first write: the club, the year and every own object of the state; nothing else of the same kind. */
function preflight(projectTitle: string): void {
  if (Object.keys(state).length && (state.club_id !== DEV_CLUB || state.year !== YEAR)) throw new Error(`Der state gehört zu einem anderen Verein oder Jahr — Abbruch ohne Änderung.`);
  const plans = list(fin("plan-period", "list"), "plans", "items").filter((p) => !p.department_id);
  for (const year of [YEAR, NEXT]) {
    const found = plans.filter((p) => p.year === year);
    const mine = state[`plan_${year}`];
    if (!mine && found.length) collision(`Ein Vereinshaushalt ${year}`);
    if (mine && (found.length !== 1 || idOf(found[0], "Haushalt") !== mine)) throw new Error(`Haushalt ${year}: nicht genau der Plan des state — Abbruch ohne Änderung.`);
    if (mine) {
      const shown = fin("plan-period", "show", { plan_id: mine });
      if (shown.year !== year || shown.department_id || shown.notes !== PLAN_NOTES) throw new Error(`Haushalt ${year} gehört nicht zu diesem Lauf — Abbruch ohne Änderung.`);
    }
  }
  const accounts = list(fin("money-account", "list", { include_archived: true }), "accounts", "items").filter((a) => a.name === ACCOUNT_NAME);
  if (!state.account && accounts.length) collision(`Das Konto „${ACCOUNT_NAME}“`);
  if (state.account && (accounts.length !== 1 || idOf(accounts[0], "Konto") !== state.account)) throw new Error("Konto: nicht genau das Konto des state — Abbruch ohne Änderung.");
  const projects = list(fin("investment-plan", "list"), "plans", "items").map((p) => p.plan ?? p).filter((p) => p.title === projectTitle);
  if (!state.project && projects.length) collision(`Das Vorhaben „${projectTitle}“`);
  if (state.project && (projects.length !== 1 || idOf(projects[0], "Vorhaben") !== state.project)) throw new Error("Vorhaben: nicht genau das Vorhaben des state — Abbruch ohne Änderung.");
}
/** Ids of a list must all be the run's own (state); an unknown one is a collision. */
function onlyOwn(what: string, rows: any[], own: string[]): void {
  if (rows.some((r) => !own.includes(idOf(r, what)))) collision(`${what} ohne Kennung im state`);
}

async function main() {
  const problem = yearProblem(YEAR);
  if (problem) throw new Error(problem);
  if (process.env.FLUSS_Z2_YEAR !== undefined) throw new Error("FLUSS_Z2_YEAR gehört zum Z2-Lauf — bitte entfernen.");
  const dataset = loadDataset();
  if (!dataset) throw new Error("Datensatz K21 nicht gefunden (FINANCE_FLOW_DATASET) — ohne ihn kein Lauf.");
  const wrong = checkSoll(dataset);
  if (wrong.length) throw new Error(`Sollwerte passen nicht zum Datensatz: ${wrong.join("; ")}`);
  const S = dataset.stammdaten;
  const bookings: any[] = dataset.verlauf.buchungen.filter((b: any) => b.art !== "TRANSFER");
  const [bsd1, bsd2] = ["BSD1", "BSD2"].map((id) => dataset.verlauf.bescheide.find((b: any) => b.id === id));
  const projectTitle = `${PREFIX} ${YEAR} ${S.vorhaben.titel}`;
  mkdirSync(HERE, { recursive: true });
  state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
  report("läuft"); // an aborted run never leaves an older green report behind
  assertDevClub(cli(["whoami", "--json"]));
  preflight(projectTitle);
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
  onlyOwn("Investitionsposten", list(fin("investment-item", "list", { investment_plan_id: project }), "items"), Object.values(state.items));
  onlyOwn("Finanzierungsquelle", list(fin("investment-funding", "list", { investment_plan_id: project }), "sources", "items"), Object.values(state.sources));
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
    if (list(fin("plan-period", "positions", { plan_id: planId }), "positions", "items").length) collision(`Posten im Haushalt ${year}`);
    const answer = fin("investment-plan", "take_over", { investment_plan_id: project, data: { finance_plan_id: planId, preview: false, lines } }, step);
    const out: Record<string, string> = {};
    for (const line of list(answer, "lines")) {
      const target = Object.entries({ ...items, ...sources }).find(([, id]) => id === line.target_id)?.[0];
      const created = list(line, "positions");
      if (!target || created.length !== 1) throw new Error(`Übernahme ${year} ${line.function}: ${created.length} Posten statt 1 — Abbruch.`);
      out[`${target}:${line.function}`] = idOf(created[0], "Posten");
    }
    return out;
  });
  const years = dataset.tilgungsplan.je_jahr;
  const line = (type: string, target: string, fn: string, cents: number, over = false) => ({ target_type: type, target_id: target, function: fn, amount_cents: cents, ...(over ? { allow_over_estimate: true } : {}) });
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
    if (list(fin("investment-funding", "decisions", { case_id: caseId })).some((d) => d.document_ref === bsd.id)) collision(`Bescheid ${bsd.id}`);
    return confirmed("investment-funding", "decision_create", { case_id: caseId, data: {
      kind: bsd.art === "BEWILLIGUNG" ? "APPROVAL" : "REVOCATION", decided_on: shift(bsd.datum), valid_claim_cents: bsd.anspruch_cents,
      document_ref: bsd.id, idempotency_key: `finance-flow-z42-${YEAR}-${bsd.id}`, ...extra,
    } }, `decision-${bsd.id}`);
  };
  once("decision_BSD1", () => idOf(decide(bsd1, {}), "Bescheid"));
  const loan = once("loan", () => {
    if (exists(() => fin("investment-funding", "loan_show", { investment_plan_id: project, source_id: sources.darlehen }))) collision("Ein Darlehen an der Quelle");
    return idOf(fin("investment-funding", "loan_create", { investment_plan_id: project, source_id: sources.darlehen, data: {
      lender: `${PREFIX} Sparkasse`, interest_rate_pct: S.darlehen.zins_promille / 10, loan_term_months: S.darlehen.laufzeit_monate, repayment_type: S.darlehen.art,
    } }, "loan"), "Darlehen");
  });
  once("loan_commitment", () => fin("investment-funding", "loan_update", { investment_plan_id: project, detail_id: loan, data: {
    committed_on: shift(S.darlehen.zusage), committed_cents: S.darlehen.betrag_cents, first_due_date: shift(S.darlehen.erste_faelligkeit), due_day: S.darlehen.faellig_am_tag,
  } }, "loan-commitment") && true);
  const ids: Ids = { project, items, sources, loan };

  // ── Bookings, instalments and completions in the order of the data set ──
  state.entries ??= {};
  const book = (b: any) => {
    if (state.entries[b.id]) return;
    const year = Number(b.booking_date.slice(0, 4)) === 2026 ? YEAR : NEXT;
    if (b.storno_von) {
        state.entries[b.id] = idOf(fin("entry", "reverse", { entry_id: state.entries[b.storno_von], data: {
        reason: `${PREFIX} Doppelt erfasst`, booking_date: shift(b.booking_date),
      } }, `entry-${b.id}`), "Storno");
      save();
      console.log(`✓ entry_${b.id}`);
      return;
    }
    const fn = FUNCTION_OF[b.art]!;
    const target = b.ref;
    const positions: Record<string, string> = year === YEAR ? positionsY : state.take_over_next;
    const position = positions?.[`${target}:${fn}`];
    if (!position) throw new Error(`${b.id}: kein Posten ${target}:${fn} im Haushalt ${year} — Abbruch.`);
    const description = `${PREFIX} ${b.id}`;
    if (list(act("cai.finance.15.entry_list", { position_id: position }), "entries", "items").some((e) => e.description === description)) collision(`Buchung ${b.id}`);
    state.entries[b.id] = idOf(fin("entry", "entry_create", { position_id: position, data: {
      description, booking_date: shift(b.booking_date), payment_date: shift(b.booking_date), money_account_id: accountId,
      ...(b.betrag_cents > 0 ? { revenue_cents: b.betrag_cents } : { expense_cents: -b.betrag_cents }),
      receipt_exemption_reason: `${PREFIX} Simulation: Originalbeleg im Ordner ${year}, Blatt ${b.id}.`,
    } }, `entry-${b.id}`), "Buchung");
    save();
    console.log(`✓ entry_${b.id}`);
  };
  const rate = (no: number) => once(`rate_${no}`, () => {
    const group = `RATE-${String(no).padStart(3, "0")}`;
    const interest = bookings.find((b) => b.document_group_id === group && b.art === "ZINS");
    const principal = bookings.find((b) => b.document_group_id === group && b.art === "TILGUNG");
    const answer = confirmed("investment-funding", "instalment_book", { investment_plan_id: project, detail_id: loan, no, data: {
      interest_cents: -interest.betrag_cents, principal_cents: -principal.betrag_cents, booking_date: shift(interest.booking_date),
      payment_date: shift(interest.booking_date), money_account_id: accountId,
      receipt_exemption_reason: `${PREFIX} Simulation: Kontoauszug im Ordner ${interest.booking_date.slice(0, 4) === "2026" ? YEAR : NEXT}, Rate ${no}.`,
    } }, `rate-${no}`);
    return { id: idOf(answer, "Rate"), interest_entry_id: answer.interest_entry_id, principal_entry_id: answer.principal_entry_id };
  });
  const finals: Record<string, number> = Object.fromEntries(S.posten.map((p: any) => [p.key, sumOf(bookings, (b) => b.art === "BAU" && b.ref === p.key && !b.storno_von)]));
  const complete = (k: string) => once(`complete_${k}`, () => fin("investment-item", "complete", { investment_plan_id: project, item_id: items[k], data: {
    completed_on: shift(S.abgeschlossen_am[k]), final_cost_cents: finals[k],
  } }, `complete-${k}`) && true);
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
  const F1 = `${YEAR}-12-06`;
  stage("F1", "rate_2", () => {
    const c = readCoverage("F1 Deckung", ids, F1, SOLL.coverage.F1);
    const row = list(c, "sources").find((r) => r.id === sources.darlehen);
    vergleiche("F1 Darlehen", "Restschuld nach Buchungen", SOLL.loan_rest_F1.rest_by_entries_cents, row?.rest_by_entries_cents);
    vergleiche("F1 Darlehen", "Restschuld nach Plan", SOLL.loan_rest_F1.rest_by_schedule_cents, row?.rest_by_schedule_cents);
    readInstalments("F1 Raten", ids, F1, SOLL.instalments.F1);
    readLiquidity("F1 Liquidität", ids, F1, SOLL.liquidity.F1);
  });
  // Instalments 2–7, recorded on 10.12. (F2).
  for (let no = 2; no <= 7; no++) rate(no);
  stage("F2", "rest_due_rohbau_moved", () => {
    readCoverage("F2 Deckung", ids, F1, SOLL.coverage.F2);
    readInstalments("F2 Raten", ids, F1, SOLL.instalments.F2);
    readLiquidity("F2 Liquidität", ids, F1, SOLL.liquidity.F2);
    readSchedule("Tilgungsplan", ids);
  });

  // To the year end. RF10 (v1.3 § 4): after F1 and F2 the rest of the shell moves to 20.01.
  once("rest_due_rohbau_moved", () => fin("investment-item", "update", { investment_plan_id: project, item_id: items.rohbau, data: { rest_due_date: `${NEXT}-01-20` } }, "rest-due-rohbau-moved") && true);
  until("2026-12-06", dayBefore(bsd2.datum), "2027-01-05");
  // BSD2 with the repayment: the open item goes to the club plan of the day of effect (B5),
  // checked here against the run's own plan of that year.
  const bsd2Done = once("decision_BSD2", () => {
    const shown = fin("plan-period", "show", { plan_id: planY });
    const day = shift(bsd2.datum);
    if (shown.period_start > day || shown.period_end < day) throw new Error(`Der Haushalt ${YEAR} umfasst den ${day} nicht — Abbruch vor dem Bescheid.`);
    const answer = decide(bsd2, { repayment_cents: bsd2.rueckforderung_cents, repayment_due: shift(bsd2.rueckforderung_faellig), expected_open_item_plan_id: planY });
    const warnings = Array.isArray(answer.warnings) ? answer.warnings : [];
    return { id: idOf(answer, "Bescheid"), own_plan: answer.open_item_plan_id === planY, item_created: !warnings.includes("repayment_open_item_not_created") };
  });
  vergleiche("BSD2", "offener Posten im eigenen Haushalt", true, bsd2Done.own_plan);
  vergleiche("BSD2", "offener Posten angelegt", true, bsd2Done.item_created);
  until(bsd2.datum, "2026-12-31", "2027-01-05");
  const YE = `${YEAR}-12-31`;
  stage("31.12.", "take_over_next", () => {
    readCoverage("31.12. Deckung", ids, YE, SOLL.coverage.year_end);
    readInstalments("31.12. Raten", ids, YE, SOLL.instalments.year_end);
    readYearEndLiquidity("31.12. Liquidität", ids);
  });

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
  until("2026-12-31", "2027-06-30", "2027-06-30");
  stage("30.06.", "__end__", () => {
    readCoverage("30.06. Deckung", ids, `${NEXT}-06-30`, SOLL.coverage.mid);
    readInstalments("30.06. Raten", ids, `${NEXT}-06-30`, SOLL.instalments.mid);
  });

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
