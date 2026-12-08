// Flow budget planning → bookkeeping on DEV (goal Z2, first section; Tom 2026-12-08
// "Zuschnitt so"). One ordinary budget position is booked down through the public
// finance actions, and every figure is read back and compared with a fixed expected
// value in cents: position actual, remaining budget, booking list, cash book,
// account reconciliation and cash report of the account.
//
// The expected values are written down here as literals, not computed from what the
// hub answers (finanz-fluss v1 § 18: independent expected values). --check verifies
// offline that they follow from the scenario.
//
// Isolation: own stand-in year (FLUSS_Z2_YEAR, default 2020 — 2022 belongs to
// finance-flow-sim, 2023–2026 to the club-year simulation, 2027 to goal Z5) and an
// own money account, so neither simulation sees these bookings.
//
// Only the Comvenio DEV club 57eb2f95-238c-4f3f-a932-aa8e20959510 — checked before
// the first write. The finance data must be unlocked (comvenio finance key-status).
// Run:
//   COMVENIO_CLI_PROFILE=dev bun run scripts/finance-flow-z2.ts          # run on DEV
//   bun run scripts/finance-flow-z2.ts --check                           # offline
// A repeated run books nothing twice: every write is looked up first (state file,
// then the hub itself).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CLI_DIR = join(import.meta.dir, "..");
const HERE = process.env.FLUSS_Z2_DIR ?? join(import.meta.dir, "finance-flow-z2");
const DEV_CLUB = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const PREFIX = "[Fluss Z2]";
const YEAR = Number(process.env.FLUSS_Z2_YEAR ?? 2020);
const d = (m: number, day: number) => `${YEAR}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

// ── Scenario ───────────────────────────────────────────────────────────────
export const SCENARIO = {
  opening_cents: 100_000, // bank statement 31.12. of the year before: 1.000,00 €
  expense_planned_cents: 15_000, // budget of the position: 150,00 €
  booking_cents: 10_000, // one expense, booked and paid on the same day: 100,00 €
  booking_date_md: [6, 15] as const,
  report_md: [[6, 1], [6, 30]] as const, // cash report of the account for June
};

// Expected values, written down by hand (cents). They must not be derived from the hub.
export const SOLL = {
  before: { position_expense_actual: 0, account_revenue: 0, account_expense: 0, account_balance: 100_000 },
  after: {
    position_expense_planned: 15_000,
    position_expense_actual: 10_000,
    position_revenue_actual: 0,
    position_remaining: 5_000,
    entry_list_count: 1,
    entry_list_expense: 10_000,
    cash_book_opening: 100_000,
    cash_book_rows: 1,
    cash_book_closing: 90_000,
    account_revenue: 0,
    account_expense: 10_000,
    account_period_end_balance: 90_000,
    report_opening: 100_000,
    report_income: 0,
    report_expenses: 10_000,
    report_closing: 90_000,
  },
};

/** Offline: the expected values follow from the scenario (no CLI call). */
export function checkSoll(): string[] {
  const s = SCENARIO;
  const a = SOLL.after;
  const wrong: string[] = [];
  const expect = (name: string, soll: number, derived: number) => {
    if (soll !== derived) wrong.push(`${name}: Soll ${soll}, aus dem Szenario ${derived}`);
  };
  expect("before.account_balance", SOLL.before.account_balance, s.opening_cents);
  expect("after.position_expense_planned", a.position_expense_planned, s.expense_planned_cents);
  expect("after.position_expense_actual", a.position_expense_actual, s.booking_cents);
  expect("after.position_remaining", a.position_remaining, s.expense_planned_cents - s.booking_cents);
  expect("after.entry_list_expense", a.entry_list_expense, s.booking_cents);
  expect("after.cash_book_opening", a.cash_book_opening, s.opening_cents);
  expect("after.cash_book_closing", a.cash_book_closing, s.opening_cents - s.booking_cents);
  expect("after.account_expense", a.account_expense, s.booking_cents);
  expect("after.account_period_end_balance", a.account_period_end_balance, s.opening_cents - s.booking_cents);
  expect("after.report_opening", a.report_opening, s.opening_cents);
  expect("after.report_expenses", a.report_expenses, s.booking_cents);
  expect("after.report_closing", a.report_closing, s.opening_cents - s.booking_cents);
  // The booking lies inside the reported month.
  const [bm, bd] = s.booking_date_md;
  const [[fm, fd], [tm, td]] = s.report_md;
  const inside = bm * 100 + bd >= fm * 100 + fd && bm * 100 + bd <= tm * 100 + td;
  if (!inside) wrong.push("Buchungstag liegt nicht im Berichtszeitraum");
  return wrong;
}

// ── CLI ────────────────────────────────────────────────────────────────────
let calls = 0;
const TRANSIENT = /\b(AUTH_TEMPORARILY_UNAVAILABLE|RATE_LIMITED)\b/;

function cli(args: string[]): any {
  let proc: ReturnType<typeof Bun.spawnSync>;
  let out = "";
  let err = "";
  for (let attempt = 1; ; attempt++) {
    calls += 1;
    proc = Bun.spawnSync(["bun", "run", "src/index.ts", ...args], { cwd: CLI_DIR, stdout: "pipe", stderr: "pipe", env: process.env });
    out = (proc.stdout ?? "").toString().trim();
    err = (proc.stderr ?? "").toString().trim();
    writeFileSync(join(HERE, "log.jsonl"), JSON.stringify({ at: new Date().toISOString(), args, attempt, exit: proc.exitCode, out: out.slice(0, 3000), err: err.slice(0, 1500) }) + "\n", { flag: "a" });
    if (proc.exitCode === 0 || attempt >= 4 || !TRANSIENT.test(err || out)) break;
    Bun.sleepSync(5000 * attempt);
  }
  if (proc.exitCode !== 0) throw new Error(`CLI ${args.slice(0, 4).join(" ")} → exit ${proc.exitCode}: ${(err || out).slice(0, 700)}`);
  try { return JSON.parse(out); } catch { throw new Error(`Keine JSON-Antwort: ${out.slice(0, 300)}`); }
}
const unwrap = (res: any) => res?.result ?? res?.data ?? res;
const fin = (area: string, op: string, input: object = {}) => {
  const res = cli(["finance", "run", area, op, "--input", JSON.stringify(input)]);
  if (res.widget === "confirmation" || res.confirmation_required) throw new Error(`${area} ${op}: nur Vorschau`);
  if (res.status && res.status !== "completed") throw new Error(`${area} ${op}: ${JSON.stringify(res).slice(0, 500)}`);
  return unwrap(res);
};
const act = (id: string, input: object) => unwrap(cli(["action", "call", id, "--input", JSON.stringify(input), "--json"]));
const list = (value: any, ...keys: string[]): any[] => {
  if (Array.isArray(value)) return value;
  for (const key of keys) if (Array.isArray(value?.[key])) return value[key];
  return [];
};

// ── State ──────────────────────────────────────────────────────────────────
// Loaded in main(): importing this module (tests, --check) writes nothing.
const STATE_FILE = join(HERE, `state-${YEAR}.json`);
let state: Record<string, any> = {};
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
function once<T>(key: string, fn: () => T): T {
  if (key in state) return state[key];
  const value = fn();
  state[key] = value ?? true;
  save();
  console.log(`✓ ${key}`);
  return value;
}

// ── Comparison ─────────────────────────────────────────────────────────────
type Pruefung = { schritt: string; feld: string; einheit: "cent" | "anzahl"; soll: number; ist: number | null; differenz: number | null; quelle: string };
const pruefungen: Pruefung[] = [];
// Counts are compared like amounts but shown as numbers.
const COUNTS = new Set(["Buchungsliste Anzahl", "Kassenbuch Zeilen"]);
function vergleiche(schritt: string, feld: string, soll: number, ist: unknown, quelle: string) {
  const value = typeof ist === "number" ? ist : ist == null ? null : Number(ist);
  const ok = value !== null && Number.isFinite(value);
  pruefungen.push({ schritt, feld, einheit: COUNTS.has(feld) ? "anzahl" : "cent", soll, ist: ok ? value : null, differenz: ok ? (value as number) - soll : null, quelle });
}
const euro = (cents: number | null) => (cents === null ? "—" : `${(cents / 100).toFixed(2).replace(".", ",")} €`);
const zeige = (x: Pruefung, value: number | null) => (x.einheit === "anzahl" ? (value === null ? "—" : String(value)) : euro(value));

// ── Run ────────────────────────────────────────────────────────────────────
function plan(): string {
  return once("plan", () => {
    const found = list(fin("plan-period", "list"), "plans", "items").find((p) => p.year === YEAR && !p.department_id);
    if (found) {
      // Only a plan this script created: never book into someone else's year.
      if (!String(found.notes ?? "").includes(PREFIX) && !String(found.label ?? "").includes("Fluss Z2")) {
        throw new Error(`Haushalt ${YEAR} gibt es schon und gehört nicht zu diesem Lauf (${found.id}) — FLUSS_Z2_YEAR anders setzen.`);
      }
      return found.id;
    }
    return fin("plan-period", "create", { data: { year: YEAR, label: `Fluss Z2 ${YEAR}`, available_capital_cents: 0, notes: `${PREFIX} Ersatzhaushalt für den Fluss-Nachweis Z2` } }).id;
  });
}

function account(): string {
  return once("account", () => {
    const name = `${PREFIX} Girokonto`;
    const found = list(fin("money-account", "list", { include_archived: false }), "accounts", "items").find((a) => a.name === name);
    return found?.id ?? fin("money-account", "create", { data: { name, kind: "BANK", iban_last4: "2020" } }).id;
  });
}

function reconciliationRow(planId: string, accountId: string): any {
  const rows = list(fin("money-account", "reconciliation", { plan_id: planId }), "accounts");
  const row = rows.find((r) => (r.account?.id ?? r.account_id) === accountId);
  if (!row) throw new Error(`Konto ${accountId} fehlt im Kontoabgleich des Haushalts ${YEAR}`);
  return row;
}

async function main() {
  mkdirSync(HERE, { recursive: true });
  state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
  const who = JSON.stringify(cli(["whoami", "--json"]));
  if (!who.includes(DEV_CLUB)) throw new Error("Angemeldet ist nicht der Comvenio-DEV-Verein — Abbruch.");

  const planId = plan();
  const accountId = account();
  once("opening", () => fin("money-account", "opening", { plan_id: planId, account_id: accountId, data: {
    opening_date: d(1, 1), opening_balance_cents: SCENARIO.opening_cents,
    statement_balance_cents: SCENARIO.opening_cents, statement_date: `${YEAR - 1}-12-31`, reason: `${PREFIX} Kontoauszug 31.12.${YEAR - 1}`,
  } }) && true);

  const positionName = `${PREFIX} Reparatur Vereinsheim`;
  const positionId = once("position", () => {
    const found = list(fin("plan-period", "positions", { plan_id: planId }), "positions", "items").find((p) => p.name === positionName);
    return found?.id ?? fin("plan-period", "position_create", { plan_id: planId, data: {
      name: positionName, category: "Instandhaltung", context_type: "GENERAL", recurring: false,
      revenue_planned_cents: 0, expense_planned_cents: SCENARIO.expense_planned_cents,
    } }).id;
  });
  once("plan_active", () => {
    const shown = fin("plan-period", "show", { plan_id: planId });
    if (shown.status === "ACTIVE") return "ACTIVE";
    return fin("plan-period", "update", { plan_id: planId, data: { status: "ACTIVE" } }).status ?? "ACTIVE";
  });

  // Before the booking: nothing spent, the account holds its opening.
  const description = `${PREFIX} Reparatur Eingangstür (Rechnung Schreinerei)`;
  const existing = list(act("cai.finance.15.entry_list", { position_id: positionId }), "entries", "items").filter((e) => e.description === description && !e.reversal_of_entry_id);
  if (!("entry" in state) && existing.length === 0) {
    const pos = act("cai.finance.10.position_show", { position_id: positionId });
    const row = reconciliationRow(planId, accountId);
    vergleiche("vorher", "Posten Ausgaben-Ist", SOLL.before.position_expense_actual, (pos.position ?? pos).expense_actual_cents, "cai.finance.10.position_show");
    vergleiche("vorher", "Konto Einnahmen", SOLL.before.account_revenue, row.revenue_cents, "money-account reconciliation");
    vergleiche("vorher", "Konto Ausgaben", SOLL.before.account_expense, row.expense_cents, "money-account reconciliation");
    vergleiche("vorher", "Konto Stand", SOLL.before.account_balance, row.computed_balance_cents, "money-account reconciliation");
  }

  // The booking: one expense, booked and paid on the same day.
  const entryId = once("entry", () => existing[0]?.id ?? fin("entry", "entry_create", { position_id: positionId, data: {
    description, expense_cents: SCENARIO.booking_cents, booking_date: d(...SCENARIO.booking_date_md), money_account_id: accountId,
    receipt_exemption_reason: `${PREFIX} Simulation: Originalbeleg im Ordner ${YEAR}, Blatt 1.`,
  } }).id);

  // After: read everything back through the public actions.
  const a = SOLL.after;
  const pos = act("cai.finance.10.position_show", { position_id: positionId });
  const p = pos.position ?? pos;
  vergleiche("nachher", "Posten Ausgaben-Plan", a.position_expense_planned, p.expense_planned_cents, "cai.finance.10.position_show");
  vergleiche("nachher", "Posten Ausgaben-Ist", a.position_expense_actual, p.expense_actual_cents, "cai.finance.10.position_show");
  vergleiche("nachher", "Posten Einnahmen-Ist", a.position_revenue_actual, p.revenue_actual_cents, "cai.finance.10.position_show");
  vergleiche("nachher", "Posten Rest (Plan − Ist)", a.position_remaining, p.expense_planned_cents - p.expense_actual_cents, "abgeleitet aus position_show");

  const entries = list(act("cai.finance.15.entry_list", { position_id: positionId }), "entries", "items").filter((e) => !e.deleted_at);
  vergleiche("nachher", "Buchungsliste Anzahl", a.entry_list_count, entries.length, "cai.finance.15.entry_list");
  vergleiche("nachher", "Buchungsliste Ausgaben", a.entry_list_expense, entries.reduce((s, e) => s + (e.expense_cents ?? 0), 0), "cai.finance.15.entry_list");

  const book = fin("money-account", "cash_book", { plan_id: planId, money_account_id: accountId });
  const days: any[] = book.days ?? [];
  const rows = days.flatMap((day) => day.rows ?? []);
  vergleiche("nachher", "Kassenbuch Anfang", a.cash_book_opening, book.opening_balance_cents, "money-account cash_book");
  vergleiche("nachher", "Kassenbuch Zeilen", a.cash_book_rows, rows.length, "money-account cash_book");
  vergleiche("nachher", "Kassenbuch Endstand", a.cash_book_closing, days.at(-1)?.closing_balance_cents ?? book.opening_balance_cents, "money-account cash_book");

  const row = reconciliationRow(planId, accountId);
  vergleiche("nachher", "Kontoabgleich Einnahmen", a.account_revenue, row.period_revenue_cents, "money-account reconciliation");
  vergleiche("nachher", "Kontoabgleich Ausgaben", a.account_expense, row.period_expense_cents, "money-account reconciliation");
  vergleiche("nachher", "Kontoabgleich Endstand", a.account_period_end_balance, row.period_end_balance_cents, "money-account reconciliation");

  const [[fm, fd], [tm, td]] = SCENARIO.report_md;
  const reportId = once("report", () => {
    const found = list(fin("cash-report", "list"), "reports", "items").find((r) =>
      String(r.notes ?? "").includes(PREFIX) && (r.money_account_id ?? r.account_id) === accountId && String(r.period_start).startsWith(d(fm, fd)));
    return found?.id ?? fin("cash-report", "create", { data: { period_start: d(fm, fd), period_end: d(tm, td), money_account_id: accountId, notes: `${PREFIX} Kassenbericht Juni ${YEAR}` } }).id;
  });
  const report = fin("cash-report", "show", { report_id: reportId });
  const r = report.report ?? report;
  vergleiche("nachher", "Kassenbericht Anfang", a.report_opening, r.opening_balance_cents, "cash-report show");
  vergleiche("nachher", "Kassenbericht Einnahmen", a.report_income, r.total_income_cents, "cash-report show");
  vergleiche("nachher", "Kassenbericht Ausgaben", a.report_expenses, r.total_expenses_cents, "cash-report show");
  vergleiche("nachher", "Kassenbericht Endstand", a.report_closing, r.closing_balance_cents, "cash-report show");

  const abweichungen = pruefungen.filter((x) => x.differenz !== 0);
  const bericht = {
    at: new Date().toISOString(), year: YEAR, plan_id: planId, account_id: accountId, position_id: positionId, entry_id: entryId, report_id: reportId,
    cli_calls: calls, pruefungen, abweichungen: abweichungen.length,
  };
  writeFileSync(join(HERE, `bericht-${YEAR}.json`), JSON.stringify(bericht, null, 2));
  console.log("\nSchritt   | Feld                         | Soll         | Ist          | Differenz");
  for (const x of pruefungen) {
    console.log(`${x.schritt.padEnd(9)} | ${x.feld.padEnd(28)} | ${zeige(x, x.soll).padStart(12)} | ${zeige(x, x.ist).padStart(12)} | ${x.differenz === null ? "fehlt" : zeige(x, x.differenz)}`);
  }
  console.log(`\n${pruefungen.length} Prüfungen, ${abweichungen.length} Abweichungen, ${calls} CLI-Aufrufe. Bericht: ${join(HERE, `bericht-${YEAR}.json`)}`);
  if (abweichungen.length > 0) process.exit(1);
}

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const wrong = checkSoll();
    for (const w of wrong) console.log(`✗ ${w}`);
    console.log(wrong.length ? `${wrong.length} Sollwerte passen nicht zum Szenario.` : "Sollwerte passen zum Szenario.");
    process.exit(wrong.length ? 1 : 0);
  }
  main().catch((error) => { console.error(String(error?.message ?? error)); process.exit(2); });
}
