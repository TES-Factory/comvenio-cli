// Club-year simulation, iteration 6 (goal Z1, Tom 2026-12-08): read the simulated
// years back from DEV and compare them with what the simulation itself booked.
//
// Expected values come from the simulation's own record — state.json of
// vereinsjahr-sim.ts (every booking with its gross amount, the deposits with the
// amount sent, the statements it stored) and its log.jsonl (the amount of a deposit
// stored before the amount was kept in the state) — and from the scenario (opening
// 2023, the account of each position). Never from what the hub answers. Compared:
//   - per position and year: id, plan, actual revenue AND actual expense,
//   - per money account and year: opening, period revenue and expense (bookings plus
//     deposits), balance at year end, and — where the simulation stored one — the
//     statement: amount, date and the difference the hub derives from it,
//   - per quarterly cash report: account, period, opening, income, expenses, closing.
//
// Outcomes:
//   exit 0  every check agrees (named gaps allowed: what the simulation never recorded),
//   exit 1  at least one deviation,
//   exit 2  stopped: incomplete record, wrong sign-in, locked session, unknown answer.
// An incomplete record stops the check — it never reads as a zero.
//
// Read only. Every read goes through `comvenio action call`, which does not unlock
// the finance data (unlike `finance run`); a session that is not unlocked for long
// enough stops the check before the first read. The report goes to stdout; a file
// only with --out <file>.
// Named limit: the CLI itself may renew the OAuth token of its own profile and keep
// its local tool cache current (src/auth.ts) — local state of the operator's own
// CLI profile, nothing in the hub and nothing of anybody else.
//
// Only the Comvenio DEV club 57eb2f95-238c-4f3f-a932-aa8e20959510. Run:
//   COMVENIO_CLI_PROFILE=dev VEREIN_SIM_DIR=<dir> bun run scripts/vereinsjahr-pruefung.ts [2023 2024 2025 2026] [--out <file>]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brauchtOrt, lokalOrt } from "./lokal-ort";
import { POSITIONS } from "./vereinsjahr-positions";

export const DEV_CLUB = "57eb2f95-238c-4f3f-a932-aa8e20959510";
export const FIRST_YEAR = 2023;
export const LAST_YEAR = 2026;
// Opening of the first year, as vereinsjahr-sim.ts sets it by hand; the bank
// opening carries the statement of the day before.
export const OPENING_FIRST_YEAR = { bank: 2_140_000, cash: 52_000 };
// The unlock must outlast the check (about 110 reads).
export const MIN_UNLOCKED_MS = 10 * 60 * 1000;
const QUARTER_END = ["03-31", "06-30", "09-30", "12-31"];
const ACCOUNTS = ["bank", "cash"] as const;
type Account = (typeof ACCOUNTS)[number];
const ACCOUNT_NAME: Record<Account, string> = { bank: "Girokonto", cash: "Barkasse" };

/** A record or an answer that cannot carry a check: the check stops (exit 2). */
export class Abbruch extends Error {}

export type Movement = { date: string; account: Account; revenue: number; expense: number };
type Line = { datum: string; position: string; brutto: number };
export type Pruefung = { jahr: number; bereich: string; feld: string; soll: number | string | null; ist: number | string | null; differenz: number | null };
export type Luecke = { jahr: number; bereich: string; feld: string; grund: string };

const isCents = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isDay = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0;

// ── The simulation's record ───────────────────────────────────────────────

export type Sent = { amount: number; date: string | null };

/** Amount and date sent per deposit id, from the simulation's log (transfer_create that went through). */
export function depositsFromLog(text: string): Map<string, Sent> {
  const out = new Map<string, Sent>();
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    let entry: any;
    try { entry = JSON.parse(raw); } catch { continue; }
    const args: unknown[] = Array.isArray(entry?.args) ? entry.args : [];
    if (entry?.exit !== 0 || args[2] !== "money-account" || args[3] !== "transfer_create") continue;
    let amount: unknown;
    let date: unknown;
    try { ({ amount_cents: amount, transfer_date: date } = JSON.parse(String(args[args.indexOf("--input") + 1])).data ?? {}); } catch { continue; }
    let id: unknown;
    try { const res = JSON.parse(entry.out); id = (res?.result ?? res?.data ?? res)?.id; }
    catch { id = /"id":\s*"([^"]+)"/.exec(String(entry.out))?.[1]; }
    if (!isId(id) || !isCents(amount)) continue;
    if (out.has(id) && out.get(id)!.amount !== amount) throw new Abbruch(`Bareinzahlung ${id} steht mit zwei Beträgen im Protokoll`);
    out.set(id, { amount, date: isDay(date) ? date : null });
  }
  return out;
}

export type Year = {
  year: number;
  plan: string;
  positions: Record<string, string>;
  lines: Line[];
  movements: Movement[];
  /** Days of deposits whose amount was never recorded: what depends on them is a gap. */
  unknown: string[];
  gaps: Luecke[];
  statements: Partial<Record<Account, { amount: number; date: string }>>;
  statementGap: Partial<Record<Account, string>>;
  reports: Record<string, string>;
};

/**
 * One year of the record, complete or Abbruch: plan, every position with its id,
 * every booking with an integer gross amount on a known position and its booking id,
 * the deposits with the amount sent, the statements stored, the cash reports.
 */
export function readYear(state: Record<string, any>, year: number, sent: Map<string, Sent>): Year {
  const plan = state[`plan_${year}`];
  if (!isId(plan)) throw new Abbruch(`Aufzeichnung ${year} fehlt (kein plan_${year})`);
  const lines = state[`ust_${year}`];
  if (!Array.isArray(lines)) throw new Abbruch(`Aufzeichnung ${year} fehlt (keine Buchungen ust_${year})`);
  const accounts = state.accounts;
  if (!isId(accounts?.bank) || !isId(accounts?.cash)) throw new Abbruch("Geldkonten fehlen in der Aufzeichnung");

  const byName = new Map(POSITIONS.map((p) => [p.name, p]));
  const positions: Record<string, string> = {};
  const movements: Movement[] = [];
  for (const p of POSITIONS) {
    const id = state[`pos_${p.key}_${year}`];
    if (!isId(id)) throw new Abbruch(`Posten „${p.name}“ ${year} ohne Kennung in der Aufzeichnung`);
    if (Object.values(positions).includes(id)) throw new Abbruch(`Posten „${p.name}“ ${year}: Kennung doppelt in der Aufzeichnung`);
    positions[p.key] = id;
    const own = lines.filter((l: Line) => l?.position === p.name).length;
    const entries = Object.keys(state).filter((k) => new RegExp(`^entry_${p.key}_${year}_\\d+$`).test(k) && isId(state[k])).length;
    if (own !== entries) throw new Abbruch(`Posten „${p.name}“ ${year}: ${own} Buchungszeilen, aber ${entries} Buchungskennungen`);
  }
  const entryIds = Object.keys(state).filter((k) => new RegExp(`^entry_[a-z_]+_${year}_\\d+$`).test(k)).map((k) => state[k]);
  if (new Set(entryIds).size !== entryIds.length) throw new Abbruch(`Buchungskennungen ${year} doppelt in der Aufzeichnung`);
  for (const line of lines as Line[]) {
    const p = byName.get(line?.position);
    if (!p) throw new Abbruch(`Posten „${line?.position}“ ist im Szenario unbekannt`);
    if (!isDay(line.datum) || !line.datum.startsWith(`${year}-`)) throw new Abbruch(`Buchung „${p.name}“ ${year} ohne gültiges Datum`);
    if (!isCents(line.brutto) || line.brutto <= 0) throw new Abbruch(`Buchung „${p.name}“ ${line.datum} ohne ganzzahligen Centbetrag`);
    movements.push({ date: line.datum, account: p.account, revenue: p.rev ? line.brutto : 0, expense: p.rev ? 0 : line.brutto });
  }

  // Deposits: only those that went through, with the amount that went out (finding 7).
  const unknown: string[] = [];
  const gaps: Luecke[] = [];
  for (let q = 1; q <= 4; q += 1) {
    const rec = state[`bareinzahlung_${year}_q${q}`];
    if (rec === undefined || rec === null || rec === false) continue;
    const date = `${year}-${QUARTER_END[q - 1]}`;
    const id = typeof rec === "object" ? rec.id : rec;
    if (!isId(id)) throw new Abbruch(`Bareinzahlung Q${q}/${year} ohne Transferkennung in der Aufzeichnung`);
    const logged = sent.get(id);
    const stored = typeof rec === "object" && isCents(rec.amount_cents) ? rec.amount_cents : undefined;
    if (stored !== undefined && logged && logged.amount !== stored) throw new Abbruch(`Bareinzahlung Q${q}/${year}: Zustand und Protokoll nennen verschiedene Beträge`);
    if (logged?.date && logged.date !== date) throw new Abbruch(`Bareinzahlung Q${q}/${year}: Protokoll nennt einen anderen Tag`);
    const amount = stored ?? logged?.amount;
    if (!isCents(amount) || amount <= 0) {
      unknown.push(date);
      gaps.push({ jahr: year, bereich: "Bareinzahlung", feld: `Q${q}`, grund: "Betrag weder im Zustand noch im Protokoll aufgezeichnet — davon abhängige Werte sind Lücken" });
      continue;
    }
    movements.push({ date, account: "cash", revenue: 0, expense: amount });
    movements.push({ date, account: "bank", revenue: amount, expense: 0 });
  }

  // Statements the simulation stored: year end (auszug_), and the opening statement of
  // the first bank year (scenario). A statement never stored is a gap (finding 1).
  const statements: Year["statements"] = {};
  const statementGap: Year["statementGap"] = {};
  for (const acc of ACCOUNTS) {
    const key = `auszug_${accounts[acc]}_${year}`;
    const rec = state[key];
    if (rec && typeof rec === "object") {
      if (!isCents(rec.statement_balance_cents) || !isDay(rec.statement_date)) throw new Abbruch(`${key}: Auszug ohne Betrag oder Datum`);
      statements[acc] = { amount: rec.statement_balance_cents, date: rec.statement_date };
    } else if (rec) {
      // Stored before amount and date were kept: the amount sent was the balance the
      // simulation had just read (stand_<year>), the date the 31.12.
      const rows = (Array.isArray(state[`stand_${year}`]) ? state[`stand_${year}`] : []).filter((r: any) => r?.account?.id === accounts[acc]);
      if (rows.length !== 1 || !isCents(rows[0].period_end_balance_cents)) throw new Abbruch(`${key}: gesendeter Auszugsbetrag nicht in stand_${year}`);
      statements[acc] = { amount: rows[0].period_end_balance_cents, date: `${year}-12-31` };
    } else if (year === FIRST_YEAR && acc === "bank" && state[`opening_bank_${year}`]) {
      // Without a year-end statement the opening statement stays the one stored.
      statements[acc] = { amount: OPENING_FIRST_YEAR.bank, date: `${year - 1}-12-31` };
    } else if (`${key}__fehler` in state) {
      statementGap[acc] = `${acc === "bank" ? "Kontoauszug" : "Kassensturz"} zum Jahresende scheiterte in der Simulation`;
    } else {
      statementGap[acc] = `kein ${acc === "bank" ? "Kontoauszug" : "Kassensturz"} hinterlegt`;
    }
  }

  const reports: Record<string, string> = {};
  for (const acc of ACCOUNTS) {
    for (let q = 1; q <= 4; q += 1) {
      const id = state[`report_${acc}_${year}_q${q}`];
      if (!isId(id)) throw new Abbruch(`Kassenbericht ${ACCOUNT_NAME[acc]} Q${q}/${year} fehlt in der Aufzeichnung`);
      reports[`${acc}_${q}`] = id;
    }
  }
  return { year, plan, positions, lines, movements, unknown, gaps, statements, statementGap, reports };
}

/**
 * The day of a report period bound. The hub answers a day or a UTC timestamp of
 * the day's first or last moment (2026-01-01T00:00:00Z, 2026-03-31T23:59:59.999999Z);
 * anything else stays as it is and so does not match the expected day.
 */
export function periodDay(value: unknown, side: "start" | "end"): unknown {
  if (typeof value !== "string") return value;
  const hit = (side === "start" ? /^(\d{4}-\d{2}-\d{2})(T00:00:00(\.0+)?(Z|\+00:00))?$/ : /^(\d{4}-\d{2}-\d{2})(T23:59:59(\.9+)?(Z|\+00:00))?$/).exec(value);
  return hit ? hit[1] : value;
}

export function sum(list: Movement[], account: Account, from: string, to: string) {
  const inside = list.filter((m) => m.account === account && m.date >= from && m.date <= to);
  return { revenue: inside.reduce((a, m) => a + m.revenue, 0), expense: inside.reduce((a, m) => a + m.expense, 0) };
}

/** Years to check: 2023–2026, each once, in order — anything else stops the check (finding 6). */
export function parseYears(args: string[]): number[] {
  const raw = args.length ? args : ["2023", "2024", "2025", "2026"];
  const years = raw.map((a) => {
    if (!/^\d{4}$/.test(a) || Number(a) < FIRST_YEAR || Number(a) > LAST_YEAR) throw new Abbruch(`Jahr „${a}“ außerhalb ${FIRST_YEAR}–${LAST_YEAR}`);
    return Number(a);
  });
  return [...new Set(years)].sort((a, b) => a - b);
}

// ── Checks ─────────────────────────────────────────────────────────────────

export interface Hub {
  whoami(): any;
  keyStatus(): any;
  position(id: string): any;
  reconciliation(planId: string): any;
  cashReport(id: string): any;
}

/** A list from an answer — an unknown shape stops the check instead of reading as empty. */
function list(value: any, ...keys: string[]): any[] {
  if (Array.isArray(value)) return value;
  for (const key of keys) if (Array.isArray(value?.[key])) return value[key];
  throw new Abbruch(`Unerwartete Listenantwort (erwartet ${keys.join("/")})`);
}

/** Before the first read: the DEV club, and a session unlocked long enough (finding 8). */
export function checkSession(hub: Hub, now = Date.now()): void {
  const who = hub.whoami();
  if (who?.clubId !== DEV_CLUB || who?.environment !== "dev") throw new Abbruch("Angemeldet ist nicht der Comvenio-DEV-Verein auf DEV.");
  const key = hub.keyStatus();
  if (key?.club_set_up === false) return; // no encryption set up: nothing to unlock
  const until = Date.parse(key?.unlocked_until ?? "");
  if (key?.unlocked !== true || !Number.isFinite(until) || until - now < MIN_UNLOCKED_MS) {
    throw new Abbruch("Die Finanzdaten sind nicht (lange genug) entsperrt. Erst entsperren (etwa „comvenio finance run money-account list“), dann prüfen — die Prüfung selbst entsperrt nicht.");
  }
}

export function check(state: Record<string, any>, years: number[], sent: Map<string, Sent>, hub: Hub) {
  const pruefungen: Pruefung[] = [];
  const luecken: Luecke[] = [];
  const vergleiche = (jahr: number, bereich: string, feld: string, soll: number | string | null, ist: unknown) => {
    // Only a value of the expected kind is shown: free text in an amount field is never printed.
    const value = typeof ist === "number" && Number.isFinite(ist) && typeof soll !== "string" ? ist : typeof ist === "string" && typeof soll === "string" ? ist : null;
    let differenz: number | null = null;
    if (typeof soll === "number" && typeof value === "number") differenz = value - soll;
    else if (typeof soll === "string" && typeof value === "string") differenz = value === soll ? 0 : null;
    pruefungen.push({ jahr, bereich, feld, soll, ist: value, differenz });
  };
  const accounts = state.accounts as Record<Account, string>;

  // The whole chain from the first year, so a selection never skips a year's movements.
  const last = Math.max(...years);
  const chain: Year[] = [];
  for (let y = FIRST_YEAR; y <= last; y += 1) chain.push(readYear(state, y, sent));
  const recorded = new Set<string>();
  for (let y = FIRST_YEAR; y <= last; y += 1) for (let q = 1; q <= 4; q += 1) {
    const rec = state[`bareinzahlung_${y}_q${q}`];
    const id = rec && typeof rec === "object" ? rec.id : rec;
    if (isId(id)) recorded.add(id);
  }
  for (const [id, x] of sent) {
    const y = x.date ? Number(x.date.slice(0, 4)) : null;
    if ((y === null || y <= last) && !recorded.has(id)) throw new Abbruch(`Bareinzahlung ${id} steht im Protokoll, aber nicht in der Aufzeichnung`);
  }
  const unknown = chain.flatMap((c) => c.unknown);
  const blockedBefore = (day: string) => unknown.some((d) => d < day);
  const blockedUpTo = (day: string) => unknown.some((d) => d <= day);
  // A deposit is an expense of the cash box and a revenue of the bank — only those flows hang on it.
  const blockedFlow = (acc: Account, side: "revenue" | "expense", from: string, to: string) =>
    ((acc === "cash" && side === "expense") || (acc === "bank" && side === "revenue")) && unknown.some((d) => d >= from && d <= to);

  const opening: Record<Account, number> = { ...OPENING_FIRST_YEAR };
  for (const rec of chain) {
    const year = rec.year;
    const start = `${year}-01-01`;
    const end = `${year}-12-31`;
    const openingOf = { ...opening };
    for (const acc of ACCOUNTS) {
      const s = sum(rec.movements, acc, start, end);
      opening[acc] = opening[acc] + s.revenue - s.expense;
    }
    if (!years.includes(year)) continue;
    luecken.push(...rec.gaps);
    const gated = (bereich: string, feld: string, blocked: boolean, soll: number, ist: unknown) => {
      if (blocked) luecken.push({ jahr: year, bereich, feld, grund: "hängt an einer Bareinzahlung ohne aufgezeichneten Betrag" });
      else vergleiche(year, bereich, feld, soll, ist);
    };

    // Positions: id, plan and both actual sides (finding 5).
    for (const p of POSITIONS) {
      const id = rec.positions[p.key];
      if (!id) throw new Abbruch(`Posten „${p.name}“ ${year} ohne Kennung`);
      const soll = rec.lines.filter((l) => l.position === p.name).reduce((a, l) => a + l.brutto, 0);
      const shown = hub.position(id);
      const row = shown?.position ?? shown;
      vergleiche(year, "Posten", `${p.name} Kennung`, id, row?.position_id ?? row?.id);
      vergleiche(year, "Posten", `${p.name} Plan`, rec.plan, row?.plan_id);
      vergleiche(year, "Posten", `${p.name} Einnahmen-Ist`, p.rev ? soll : 0, row?.revenue_actual_cents);
      vergleiche(year, "Posten", `${p.name} Ausgaben-Ist`, p.rev ? 0 : soll, row?.expense_actual_cents);
    }

    // Accounts.
    const rows = list(hub.reconciliation(rec.plan), "accounts");
    for (const acc of ACCOUNTS) {
      const hits = rows.filter((r) => (r?.account?.id ?? r?.account_id) === accounts[acc]);
      if (hits.length > 1) throw new Abbruch(`Konto ${ACCOUNT_NAME[acc]} steht ${hits.length}-mal im Kontoabgleich ${year}`);
      const row = hits[0];
      const name = ACCOUNT_NAME[acc];
      const s = sum(rec.movements, acc, start, end);
      gated(name, "Anfang", blockedBefore(start), openingOf[acc], row?.opening_balance_cents);
      gated(name, "Einnahmen im Jahr", blockedFlow(acc, "revenue", start, end), s.revenue, row?.period_revenue_cents);
      gated(name, "Ausgaben im Jahr", blockedFlow(acc, "expense", start, end), s.expense, row?.period_expense_cents);
      gated(name, "Stand 31.12.", blockedUpTo(end), openingOf[acc] + s.revenue - s.expense, row?.period_end_balance_cents);

      // Statement (finding 1): expected from the record, checked on its own terms.
      const st = rec.statements[acc];
      if (st) {
        vergleiche(year, name, "Auszug Betrag", st.amount, row?.statement_balance_cents);
        vergleiche(year, name, "Auszug Stichtag", st.date, row?.statement_date);
        // The hub: balance up to the statement date minus the statement (TC-10).
        const x = st.date < start ? { revenue: 0, expense: 0 } : sum(rec.movements, acc, start, st.date < end ? st.date : end);
        gated(name, "Differenz zum Auszug", blockedUpTo(st.date), openingOf[acc] + x.revenue - x.expense - st.amount, row?.difference_cents);
      } else {
        luecken.push({ jahr: year, bereich: name, feld: "Auszug", grund: rec.statementGap[acc] ?? "kein Auszug hinterlegt" });
        // A statement the simulation never stored must not appear in the hub either.
        if (row && (row.statement_balance_cents != null || row.statement_date != null || row.difference_cents != null)) {
          pruefungen.push({ jahr: year, bereich: name, feld: "Auszug im Hub ohne Aufzeichnung", soll: null, ist: null, differenz: null });
        }
      }

      // Quarterly cash reports of this account, the simulation's own.
      let qStart = openingOf[acc];
      for (let q = 1; q <= 4; q += 1) {
        const from = `${year}-${String(3 * q - 2).padStart(2, "0")}-01`;
        const to = `${year}-${QUARTER_END[q - 1]}`;
        const qs = sum(rec.movements, acc, from, to);
        const reportId = rec.reports[`${acc}_${q}`];
        if (!reportId) throw new Abbruch(`Kassenbericht ${name} Q${q}/${year} fehlt in der Aufzeichnung`);
        const shown = hub.cashReport(reportId);
        const rep = shown?.report ?? shown;
        const label = `${name} Q${q}`;
        // A report of another account stops the check — none of its values are shown.
        if ((rep?.money_account_id ?? rep?.account_id) !== accounts[acc]) throw new Abbruch(`Kassenbericht ${label}/${year} gehört nicht zum Konto der Aufzeichnung`);
        vergleiche(year, "Kassenbericht", `${label} Konto`, accounts[acc], rep?.money_account_id ?? rep?.account_id);
        vergleiche(year, "Kassenbericht", `${label} Beginn`, from, periodDay(rep?.period_start, "start"));
        vergleiche(year, "Kassenbericht", `${label} Ende`, to, periodDay(rep?.period_end, "end"));
        gated("Kassenbericht", `${label} Anfang`, blockedBefore(from), qStart, rep?.opening_balance_cents);
        gated("Kassenbericht", `${label} Einnahmen`, blockedFlow(acc, "revenue", from, to), qs.revenue, rep?.total_income_cents);
        gated("Kassenbericht", `${label} Ausgaben`, blockedFlow(acc, "expense", from, to), qs.expense, rep?.total_expenses_cents);
        gated("Kassenbericht", `${label} Endstand`, blockedUpTo(to), qStart + qs.revenue - qs.expense, rep?.closing_balance_cents);
        qStart = qStart + qs.revenue - qs.expense;
      }
    }
  }
  return { pruefungen, abweichungen: pruefungen.filter((x) => x.differenz !== 0), luecken };
}

// ── Run ────────────────────────────────────────────────────────────────────

export type Deps = {
  loadState(): Record<string, any>;
  loadLog(): string;
  hub: Hub;
  print(line: string): void;
  writeFile(path: string, text: string): void;
  now?: number;
};

const show = (v: number | string | null) => (v === null ? "—" : typeof v === "string" ? v : `${(v / 100).toFixed(2).replace(".", ",")} €`);

/** The whole check; returns the exit code (0 agrees, 1 deviation, 2 stopped). */
export function run(argv: string[], deps: Deps): number {
  try {
    const outAt = argv.indexOf("--out");
    const outFile = outAt >= 0 ? argv[outAt + 1] : undefined;
    if (outAt >= 0 && !outFile) throw new Abbruch("--out ohne Dateiname");
    const years = parseYears(argv.filter((_, i) => outAt < 0 || (i !== outAt && i !== outAt + 1)));
    const state = deps.loadState();
    const sent = depositsFromLog(deps.loadLog());
    checkSession(deps.hub, deps.now);
    const { pruefungen, abweichungen, luecken } = check(state, years, sent, deps.hub);
    for (const x of luecken) deps.print(`○ ${x.jahr} ${x.bereich} | ${x.feld}: Lücke — ${x.grund}`);
    for (const x of abweichungen) {
      deps.print(`△ ${x.jahr} ${x.bereich} | ${x.feld}: Soll ${show(x.soll)}, Ist ${show(x.ist)}${typeof x.differenz === "number" ? `, Differenz ${show(x.differenz)}` : ""}`);
    }
    deps.print(`${years.join(", ")}: ${pruefungen.length} Prüfungen, ${abweichungen.length} Abweichungen, ${luecken.length} Lücken.`);
    if (outFile) {
      deps.writeFile(outFile, JSON.stringify({ at: new Date(deps.now ?? Date.now()).toISOString(), years, pruefungen: pruefungen.length, abweichungen, luecken }, null, 2));
      deps.print(`Bericht: ${outFile}`);
    }
    return abweichungen.length > 0 ? 1 : 0;
  } catch (error: any) {
    deps.print(`✗ Abbruch: ${String(error?.message ?? error)}`);
    return 2;
  }
}

// ── CLI (read only, action call) ───────────────────────────────────────────
function cli(args: string[]): any {
  const proc = Bun.spawnSync(["bun", "run", "src/index.ts", ...args], { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe", env: process.env });
  const out = (proc.stdout ?? "").toString().trim();
  if (proc.exitCode !== 0) {
    // Only the code of the answer, not its text (it may quote finance data).
    const code = /finance_locked|\b[A-Z][A-Z_]{3,}\b/.exec((proc.stderr ?? "").toString() + out)?.[0] ?? "unbekannt";
    throw new Abbruch(`CLI ${args.slice(0, 3).join(" ")} → exit ${proc.exitCode} (${code})`);
  }
  try { return JSON.parse(out); } catch { throw new Abbruch(`CLI ${args.slice(0, 3).join(" ")}: keine JSON-Antwort`); }
}
const read = (id: string, input: object) => {
  const res = cli(["action", "call", id, "--input", JSON.stringify(input), "--json"]);
  return res?.result ?? res?.data ?? res;
};
const cliHub: Hub = {
  whoami: () => cli(["whoami", "--json"]),
  keyStatus: () => cli(["finance", "key-status", "--json"]),
  position: (id) => read("cai.finance.10.position_show", { position_id: id }),
  reconciliation: (planId) => read("cai.finance.24.money_account", { operation: "reconciliation", plan_id: planId }),
  cashReport: (id) => read("cai.finance.26.cash_report", { operation: "show", report_id: id }),
};

if (import.meta.main) {
  const dir = brauchtOrt(lokalOrt("vereinsjahr-sim", "VEREIN_SIM_DIR"), "VEREIN_SIM_DIR");
  const code = run(process.argv.slice(2), {
    loadState: () => {
      const file = join(dir, "state.json");
      if (!existsSync(file)) throw new Abbruch(`Kein Zustand der Simulation unter ${file}`);
      return JSON.parse(readFileSync(file, "utf8"));
    },
    loadLog: () => (existsSync(join(dir, "log.jsonl")) ? readFileSync(join(dir, "log.jsonl"), "utf8") : ""),
    hub: cliHub,
    print: (line) => console.log(line),
    // Never overwrites (not the state, not an earlier report).
    writeFile: (path, text) => writeFileSync(path, text, { flag: "wx" }),
  });
  process.exit(code);
}
