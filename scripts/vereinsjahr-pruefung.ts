// Club-year simulation, iteration 6 (goal Z1, Tom 2026-12-08): read the simulated
// years back from DEV and compare them with what the simulation itself booked.
// Read only — no write, no confirmation.
//
// Expected values come from the simulation's own record (state.json of
// vereinsjahr-sim.ts: every booking with its gross amount, the cash movements, the
// cash deposits that went through) and from the scenario (opening 2023 and the
// account of each position) — never from what the hub answers. Compared are:
//   - per position and year: actual revenue or expense,
//   - per money account and year: opening, period revenue and expense (bookings plus
//     cash deposits), balance at year end, and the difference to the statement,
//   - per quarterly cash report: opening, income, expenses, closing.
//
// Only the Comvenio DEV club 57eb2f95-238c-4f3f-a932-aa8e20959510. Run:
//   COMVENIO_CLI_PROFILE=dev VEREIN_SIM_DIR=<dir> bun run scripts/vereinsjahr-pruefung.ts [2023 2024 2025 2026]
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { POSITIONS } from "./vereinsjahr-sim";

const CLI_DIR = join(import.meta.dir, "..");
const HERE = process.env.VEREIN_SIM_DIR ?? join(import.meta.dir, "vereinsjahr-sim");
const DEV_CLUB = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const PREFIX = "[Vereinsjahr]";
const FIRST_YEAR = 2023;
// Opening of the first year, as vereinsjahr-sim.ts sets it by hand.
export const OPENING_FIRST_YEAR = { bank: 2_140_000, cash: 52_000 };
const FLOAT_CENTS = 30_000; // cash kept in the box at each quarter end
const QUARTER_END = ["03-31", "06-30", "09-30", "12-31"];

type Line = { datum: string; position: string; brutto: number };
type Account = "bank" | "cash";
export type Movement = { date: string; account: Account; revenue: number; expense: number };

/** Every movement of a year from the simulation's record, deposits included. */
export function movements(state: Record<string, any>, year: number, cashOpening: number): Movement[] {
  const byName = new Map(POSITIONS.map((p) => [p.name, p]));
  const out: Movement[] = [];
  for (const line of (state[`ust_${year}`] ?? []) as Line[]) {
    const p = byName.get(line.position);
    if (!p) throw new Error(`Posten „${line.position}“ ist im Szenario unbekannt`);
    out.push({ date: line.datum, account: p.account, revenue: p.rev ? line.brutto : 0, expense: p.rev ? 0 : line.brutto });
  }
  // Cash deposits as the simulation computed them: at each quarter end everything
  // above the float goes to the bank — only quarters whose transfer went through.
  const kasse: { date: string; cents: number }[] = state[`kasse_${year}`] ?? [];
  let eingezahlt = 0;
  for (let q = 1; q <= 4; q += 1) {
    const end = `${year}-${QUARTER_END[q - 1]}`;
    const bestand = cashOpening + kasse.filter((m) => m.date <= end).reduce((a, m) => a + m.cents, 0) - eingezahlt;
    const betrag = bestand - FLOAT_CENTS;
    if (betrag <= 0 || !state[`bareinzahlung_${year}_q${q}`]) continue;
    eingezahlt += betrag;
    out.push({ date: end, account: "cash", revenue: 0, expense: betrag });
    out.push({ date: end, account: "bank", revenue: betrag, expense: 0 });
  }
  return out;
}

export function sum(list: Movement[], account: Account, from: string, to: string) {
  const inside = list.filter((m) => m.account === account && m.date >= from && m.date <= to);
  return { revenue: inside.reduce((a, m) => a + m.revenue, 0), expense: inside.reduce((a, m) => a + m.expense, 0) };
}

// ── CLI (read only) ────────────────────────────────────────────────────────
let calls = 0;
function cli(args: string[]): any {
  calls += 1;
  const proc = Bun.spawnSync(["bun", "run", "src/index.ts", ...args], { cwd: CLI_DIR, stdout: "pipe", stderr: "pipe", env: process.env });
  const out = (proc.stdout ?? "").toString().trim();
  const err = (proc.stderr ?? "").toString().trim();
  if (proc.exitCode !== 0) throw new Error(`CLI ${args.slice(0, 4).join(" ")} → exit ${proc.exitCode}: ${(err || out).slice(0, 500)}`);
  return JSON.parse(out);
}
const unwrap = (res: any) => res?.result ?? res?.data ?? res;
const fin = (area: string, op: string, input: object = {}) => unwrap(cli(["finance", "run", area, op, "--input", JSON.stringify(input)]));
const act = (id: string, input: object) => unwrap(cli(["action", "call", id, "--input", JSON.stringify(input), "--json"]));
/** A list from an answer — an unknown shape stops the check instead of reading as empty. */
function list(value: any, ...keys: string[]): any[] {
  if (Array.isArray(value)) return value;
  for (const key of keys) if (Array.isArray(value?.[key])) return value[key];
  throw new Error(`Unerwartete Listenantwort (erwartet ${keys.join("/")}): ${JSON.stringify(value).slice(0, 200)}`);
}

type Pruefung = { jahr: number; bereich: string; feld: string; soll: number; ist: number | null; differenz: number | null };
const pruefungen: Pruefung[] = [];
function vergleiche(jahr: number, bereich: string, feld: string, soll: number, ist: unknown) {
  const ok = typeof ist === "number" && Number.isFinite(ist);
  pruefungen.push({ jahr, bereich, feld, soll, ist: ok ? (ist as number) : null, differenz: ok ? (ist as number) - soll : null });
}
// What the simulation never recorded (a statement it did not store): named, never
// counted as agreement and never as an amount deviation.
type Luecke = { jahr: number; bereich: string; feld: string; grund: string };
const luecken: Luecke[] = [];
const euro = (cents: number | null) => (cents === null ? "—" : `${(cents / 100).toFixed(2).replace(".", ",")} €`);

async function main() {
  const years = (process.argv.slice(2).length ? process.argv.slice(2) : ["2023", "2024", "2025", "2026"]).map(Number);
  const stateFile = join(HERE, "state.json");
  if (!existsSync(stateFile)) throw new Error(`Kein Zustand der Simulation unter ${stateFile}`);
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  const who = cli(["whoami", "--json"]);
  if (who?.clubId !== DEV_CLUB || who?.environment !== "dev") throw new Error("Angemeldet ist nicht der Comvenio-DEV-Verein auf DEV — Abbruch.");
  const accounts = state.accounts as Record<Account, string>;

  // The opening of every later year is the expected closing of the year before.
  let opening: Record<Account, number> = { ...OPENING_FIRST_YEAR };
  for (let y = FIRST_YEAR; y < Math.min(...years); y += 1) {
    const earlier = movements(state, y, opening.cash);
    for (const acc of ["bank", "cash"] as Account[]) {
      const s = sum(earlier, acc, `${y}-01-01`, `${y}-12-31`);
      opening[acc] = opening[acc] + s.revenue - s.expense;
    }
  }

  for (const year of years) {
    const planId = state[`plan_${year}`];
    const moves = movements(state, year, opening.cash);

    // Positions.
    for (const p of POSITIONS) {
      const id = state[`pos_${p.key}_${year}`];
      if (!id) {
        luecken.push({ jahr: year, bereich: "Posten", feld: p.name, grund: "Posten nie angelegt (kein pos_ im Zustand)" });
        continue;
      }
      const soll = (state[`ust_${year}`] ?? []).filter((l: Line) => l.position === p.name).reduce((a: number, l: Line) => a + l.brutto, 0);
      const shown = act("cai.finance.10.position_show", { position_id: id });
      const row = shown.position ?? shown;
      vergleiche(year, "Posten", `${p.name} (${p.rev ? "Einnahmen" : "Ausgaben"}-Ist)`, soll, p.rev ? row.revenue_actual_cents : row.expense_actual_cents);
    }

    // Accounts.
    const rows = list(fin("money-account", "reconciliation", { plan_id: planId }), "accounts");
    for (const acc of ["bank", "cash"] as Account[]) {
      const hits = rows.filter((r) => (r.account?.id ?? r.account_id) === accounts[acc]);
      if (hits.length > 1) throw new Error(`Konto ${accounts[acc]} steht ${hits.length}-mal im Kontoabgleich ${year}`);
      const row = hits[0];
      const name = acc === "bank" ? "Girokonto" : "Barkasse";
      const s = sum(moves, acc, `${year}-01-01`, `${year}-12-31`);
      vergleiche(year, name, "Anfang", opening[acc], row?.opening_balance_cents);
      vergleiche(year, name, "Einnahmen im Jahr", s.revenue, row?.period_revenue_cents);
      vergleiche(year, name, "Ausgaben im Jahr", s.expense, row?.period_expense_cents);
      vergleiche(year, name, "Stand 31.12.", opening[acc] + s.revenue - s.expense, row?.period_end_balance_cents);
      if (row && row.statement_balance_cents == null) {
        luecken.push({ jahr: year, bereich: name, feld: "Differenz zum Auszug", grund: `kein ${acc === "bank" ? "Kontoauszug" : "Kassensturz"} zum Jahresende hinterlegt` });
      } else {
        vergleiche(year, name, "Differenz zum Auszug", 0, row?.difference_cents);
      }

      // Quarterly cash reports of this account.
      let start = opening[acc];
      for (let q = 1; q <= 4; q += 1) {
        const from = `${year}-${String(3 * q - 2).padStart(2, "0")}-01`;
        const to = `${year}-${QUARTER_END[q - 1]}`;
        const qs = sum(moves, acc, from, to);
        // The report the simulation itself created and recorded; account and period checked.
        const reportId = state[`report_${acc}_${year}_q${q}`];
        const shown = reportId ? fin("cash-report", "show", { report_id: reportId }) : null;
        const rep = shown ? (shown.report ?? shown) : null;
        if (rep && ((rep.money_account_id ?? rep.account_id) !== accounts[acc] || !String(rep.period_start).startsWith(from) || !String(rep.period_end).startsWith(to))) {
          throw new Error(`Kassenbericht ${reportId} passt nicht zu ${name} Q${q}/${year}`);
        }
        const label = `${name} Q${q}`;
        vergleiche(year, "Kassenbericht", `${label} Anfang`, start, rep?.opening_balance_cents);
        vergleiche(year, "Kassenbericht", `${label} Einnahmen`, qs.revenue, rep?.total_income_cents);
        vergleiche(year, "Kassenbericht", `${label} Ausgaben`, qs.expense, rep?.total_expenses_cents);
        vergleiche(year, "Kassenbericht", `${label} Endstand`, start + qs.revenue - qs.expense, rep?.closing_balance_cents);
        start = start + qs.revenue - qs.expense;
      }
      opening = { ...opening, [acc]: opening[acc] + s.revenue - s.expense };
    }
  }

  const abweichungen = pruefungen.filter((x) => x.differenz !== 0);
  mkdirSync(join(HERE, "berichte"), { recursive: true });
  const file = join(HERE, "berichte", `iteration6-pruefung-${years.join("-")}.json`);
  writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), years, cli_calls: calls, pruefungen: pruefungen.length, abweichungen, luecken }, null, 2));
  for (const x of luecken) console.log(`○ ${x.jahr} ${x.bereich} | ${x.feld}: Lücke — ${x.grund}`);
  for (const x of abweichungen) {
    console.log(`△ ${x.jahr} ${x.bereich} | ${x.feld}: Soll ${euro(x.soll)}, Ist ${euro(x.ist)}, Differenz ${x.differenz === null ? "fehlt" : euro(x.differenz)}`);
  }
  console.log(`${pruefungen.length} Prüfungen, ${abweichungen.length} Abweichungen, ${luecken.length} Lücken, ${calls} CLI-Aufrufe. Bericht: ${file}`);
  if (abweichungen.length > 0) process.exit(1);
}

if (import.meta.main) main().catch((error) => { console.error(String(error?.message ?? error)); process.exit(2); });
