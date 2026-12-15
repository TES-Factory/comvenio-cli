// Simulation of the year 2027 for the Comvenio club on DEV — CLI only (comvenio finance run).
// Z5 of the finance hub: one full year booked with a tax profile from the start, closed,
// audited (finance pruefung) and exported; the report reconciles every euro.
//
// Stages (each rerun skips finished steps, state in <local_root>/comvenio-cli/finance-sim-2027):
//   bun run scripts/finance-sim-2027.ts buchen      plan from the closed 2026, VAT defaults, entries, cash reports
//   COMVENIO_AS_PERSONA=<second person> bun run scripts/finance-sim-2027.ts freigeben
//                                                   four-eyes: the second person approves entries and reports
//   bun run scripts/finance-sim-2027.ts abschluss   close, audit check, audit export, reconciliation report
//
// Only the DEV club 57eb2f95 (COMVENIO_CLI_PROFILE=dev): the dates lie in 2027, a simulation
// of a future year must never reach PROD. Ids of the 2026 plan and the money accounts are
// looked up by their simulation names, never created here.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brauchtOrt, lokalOrt } from "./lokal-ort";

const CLI_DIR = join(import.meta.dir, "..");
const HERE = brauchtOrt(lokalOrt("finance-sim-2027", "FINANCE_SIM_2027_DIR"), "FINANCE_SIM_2027_DIR");
mkdirSync(HERE, { recursive: true });
const STATE_FILE = join(HERE, "state.json");
const LOG_FILE = join(HERE, "log.jsonl");
const state: Record<string, any> = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

const DEV_CLUB = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const YEAR = 2027;
const PREFIX = "[Finanz-Simulation]";
const FACTOR = 1.08;

function cli(args: string[]): any {
  const proc = Bun.spawnSync(["bun", "run", "src/index.ts", ...args], { cwd: CLI_DIR, stdout: "pipe", stderr: "pipe", env: process.env });
  const out = proc.stdout.toString().trim();
  const err = proc.stderr.toString().trim();
  writeFileSync(LOG_FILE, JSON.stringify({ at: new Date().toISOString(), args, exit: proc.exitCode, out: out.slice(0, 4000), err: err.slice(0, 2000) }) + "\n", { flag: "a" });
  if (proc.exitCode !== 0) throw new Error(`CLI ${args.slice(0, 4).join(" ")} → exit ${proc.exitCode}: ${(err || out).slice(0, 800)}`);
  try { return JSON.parse(out); } catch { throw new Error(`Keine JSON-Antwort: ${out.slice(0, 400)}`); }
}
const fin = (area: string, op: string, input: object = {}) => {
  const res = cli(["finance", "run", area, op, "--input", JSON.stringify(input)]);
  if (res.widget === "confirmation" || res.confirmation_required) throw new Error(`${area} ${op}: nur Vorschau, nicht ausgeführt`);
  if (res.status && res.status !== "completed") throw new Error(`${area} ${op}: ${JSON.stringify(res).slice(0, 600)}`);
  return res.result ?? res;
};
function step<T>(key: string, fn: () => T): T {
  if (key in state) return state[key];
  const value = fn();
  state[key] = value;
  save();
  console.log(`✓ ${key}`);
  return value;
}
const writeTmp = (body: object) => {
  const file = join(HERE, "tmp-body.json");
  writeFileSync(file, JSON.stringify(body));
  return file;
};

// Seeded random for reproducible amounts (another seed than 2024–2026).
let seed = 20270101;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const vary = (cents: number, pct = 0.08) => Math.max(100, Math.round(cents * (1 - pct + 2 * pct * rnd()) / 100) * 100);
const d = (m: number, day: number) => `${YEAR}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

// VAT default per position (steuerprofil v1 § 4). The profile 2027 is REGULAR with a partial
// input tax share; a share of 0 marks the ideal sphere, 10000 the commercial operation, null
// takes the share of the profile (mixed use).
type Vat = { vat_treatment: "NOT_TAXABLE" | "EXEMPT" | "TAXABLE"; vat_rate_bp: number | null; input_tax_share_bp: number | null };
const NT = (share: number | null = null): Vat => ({ vat_treatment: "NOT_TAXABLE", vat_rate_bp: null, input_tax_share_bp: share });
const TX = (rate: number, share: number | null = null): Vat => ({ vat_treatment: "TAXABLE", vat_rate_bp: rate, input_tax_share_bp: share });

type Pos = { key: string; name: string; category: string; sphere: string; rev?: number; exp?: number; recurring?: boolean; account: "bank" | "cash"; vat: Vat };
// The same positions as 2024–2026 (scripts/finance-sim.ts); the names find the copies of the take-over.
const POSITIONS: Pos[] = [
  { key: "beitraege", name: "Mitgliedsbeiträge", category: "Mitglieder", sphere: "IDEELL", rev: 2_400_000, account: "bank", vat: NT() },
  { key: "spenden", name: "Spenden", category: "Mitglieder", sphere: "IDEELL", rev: 300_000, account: "bank", vat: NT() },
  { key: "zuschuss", name: "Zuschuss Übungsleiter (Landessportbund)", category: "Zuschüsse", sphere: "IDEELL", rev: 180_000, account: "bank", vat: NT() },
  { key: "uebungsleiter", name: "Übungsleiterpauschalen", category: "Sportbetrieb", sphere: "IDEELL", exp: 720_000, account: "bank", vat: NT(0) },
  { key: "verband", name: "Verbandsabgaben und Versicherung", category: "Verwaltung", sphere: "IDEELL", exp: 310_000, account: "bank", vat: NT(0) },
  { key: "spielbetrieb_ein", name: "Spielbetrieb Eintritt", category: "Sportbetrieb", sphere: "ZWECKBETRIEB", rev: 150_000, account: "cash", vat: TX(700) },
  { key: "spielbetrieb_aus", name: "Spielbetrieb Schiedsrichter und Fahrten", category: "Sportbetrieb", sphere: "ZWECKBETRIEB", exp: 220_000, account: "bank", vat: NT(0) },
  { key: "sommerfest_ein", name: "Sommerfest Einnahmen", category: "Veranstaltungen", sphere: "WIRTSCHAFTLICH", rev: 850_000, account: "cash", vat: TX(1900) },
  { key: "sommerfest_aus", name: "Sommerfest Ausgaben", category: "Veranstaltungen", sphere: "WIRTSCHAFTLICH", exp: 520_000, account: "bank", vat: TX(1900, 10000) },
  { key: "weihnacht_ein", name: "Weihnachtsfeier Eigenanteile", category: "Veranstaltungen", sphere: "IDEELL", rev: 60_000, account: "cash", vat: NT() },
  { key: "weihnacht_aus", name: "Weihnachtsfeier Ausgaben", category: "Veranstaltungen", sphere: "IDEELL", exp: 180_000, account: "bank", vat: TX(1900, 0) },
  { key: "sponsoring", name: "Sponsoring Trikotwerbung", category: "Sponsoring", sphere: "WIRTSCHAFTLICH", rev: 400_000, account: "bank", vat: TX(1900) },
  { key: "zinsen", name: "Zinsen Tagesgeld", category: "Vermögen", sphere: "VERMOEGENSVERWALTUNG", rev: 12_000, account: "bank", vat: NT() },
  { key: "vereinsheim", name: "Vereinsheim Energie und Instandhaltung", category: "Vereinsheim", sphere: "IDEELL", exp: 450_000, account: "bank", vat: TX(1900) },
  { key: "verwaltung", name: "Verwaltung und Software", category: "Verwaltung", sphere: "IDEELL", exp: 90_000, account: "bank", vat: TX(1900) },
  // Phase 3 of the investment plan "Anbau Vereinsheim" (finance-sim.ts, item 4).
  { key: "anbau_aussen", name: "Anbau Vereinsheim: Außenanlagen und Zuwegung", category: "Investitionen", sphere: "IDEELL", exp: 800_000, recurring: false, account: "bank", vat: TX(1900, 0) },
];

const SCHEDULE: Record<string, { date: string; share: number; text: string }[]> = {
  beitraege: [1, 4, 7, 10].map((m) => ({ date: d(m, 15), share: 0.25, text: `Beitragseinzug Q${(m + 2) / 3} ${YEAR}` })),
  spenden: [3, 6, 11, 12].map((m, i) => ({ date: d(m, 8 + i), share: 0.25, text: `Spende Mitglied (Zuwendungsbestätigung ${YEAR}-${String(i + 1).padStart(3, "0")})` })),
  zuschuss: [{ date: d(9, 20), share: 1, text: `ÜL-Zuschuss Landessportbund ${YEAR}` }],
  uebungsleiter: Array.from({ length: 12 }, (_, i) => ({ date: d(i + 1, 28), share: 1 / 12, text: `Übungsleiterpauschale ${String(i + 1).padStart(2, "0")}/${YEAR}` })),
  verband: [{ date: d(2, 10), share: 0.6, text: `Verbandsbeitrag ${YEAR}` }, { date: d(3, 1), share: 0.4, text: `Vereinshaftpflicht und Unfallversicherung ${YEAR}` }],
  spielbetrieb_ein: [4, 5, 9, 10].map((m) => ({ date: d(m, 12), share: 0.25, text: `Eintritt Heimspiele ${String(m).padStart(2, "0")}/${YEAR}` })),
  spielbetrieb_aus: [4, 5, 9, 10].map((m) => ({ date: d(m, 14), share: 0.25, text: `Schiedsrichterkosten ${String(m).padStart(2, "0")}/${YEAR}` })),
  sommerfest_ein: [{ date: d(7, 13), share: 0.55, text: `Sommerfest ${YEAR}: Getränkeverkauf` }, { date: d(7, 13), share: 0.45, text: `Sommerfest ${YEAR}: Speisenverkauf` }],
  sommerfest_aus: [{ date: d(7, 5), share: 0.6, text: `Sommerfest ${YEAR}: Getränkelieferung` }, { date: d(7, 8), share: 0.25, text: `Sommerfest ${YEAR}: Zeltmiete` }, { date: d(7, 16), share: 0.15, text: `Sommerfest ${YEAR}: GEMA und Genehmigung` }],
  weihnacht_ein: [{ date: d(12, 14), share: 1, text: `Weihnachtsfeier ${YEAR}: Eigenanteile` }],
  weihnacht_aus: [{ date: d(12, 10), share: 0.7, text: `Weihnachtsfeier ${YEAR}: Catering` }, { date: d(12, 15), share: 0.3, text: `Weihnachtsfeier ${YEAR}: Saalmiete` }],
  sponsoring: [{ date: d(3, 31), share: 0.5, text: `Trikotsponsoring ${YEAR}, Rate 1` }, { date: d(9, 30), share: 0.5, text: `Trikotsponsoring ${YEAR}, Rate 2` }],
  zinsen: [{ date: d(12, 30), share: 1, text: `Zinsgutschrift Tagesgeld ${YEAR}` }],
  vereinsheim: [1, 3, 5, 7, 9, 11].map((m) => ({ date: d(m, 5), share: 1 / 6, text: `Abschlag Strom und Gas ${String(m).padStart(2, "0")}/${YEAR}` })),
  verwaltung: [{ date: d(1, 20), share: 1, text: `Vereinssoftware Jahreslizenz ${YEAR}` }],
  anbau_aussen: [{ date: d(5, 20), share: 0.7, text: "Außenanlagen Anbau: Pflaster und Zuwegung" }, { date: d(5, 31), share: 0.3, text: "Außenanlagen Anbau: Bepflanzung, Schlussrechnung" }],
};

const QUARTERS = [1, 2, 3, 4].map((q) => ({ q, start: d(3 * q - 2, 1), end: d(3 * q, [31, 30, 30, 31][q - 1]) }));

function guardClub() {
  if (process.env.COMVENIO_CLI_PROFILE !== "dev") throw new Error("Nur auf DEV: COMVENIO_CLI_PROFILE=dev setzen — Abbruch.");
  const who = JSON.stringify(cli(["whoami", "--json"]));
  if (!who.includes(DEV_CLUB)) throw new Error(`Angemeldet ist nicht der DEV-Verein ${DEV_CLUB} — Abbruch.`);
}

function lookups() {
  const plans = fin("plan-period", "list") as any[];
  const clubPlan = (year: number) => plans.find((p) => p.year === year && !p.department_id);
  const plan2026 = clubPlan(2026);
  if (!plan2026 || plan2026.status !== "CLOSED") throw new Error("Vereinsplan 2026 fehlt oder ist nicht abgeschlossen.");
  const accounts = fin("money-account", "list") as any[];
  const byName = (name: string) => {
    const found = accounts.find((a) => a.name === `${PREFIX} ${name}`);
    if (!found) throw new Error(`Geldkonto „${PREFIX} ${name}“ fehlt.`);
    return found.id as string;
  };
  return { plan2026: plan2026.id as string, plan2027: clubPlan(YEAR)?.id as string | undefined, bank: byName("Girokonto Sparkasse"), cash: byName("Barkasse Vereinsheim") };
}

// ── buchen ──────────────────────────────────────────────────────────────
function buchen() {
  const ids = lookups();
  step("next_period", () => fin("plan-lifecycle", "next_period", { plan_id: ids.plan2026, data: { include_non_recurring: false } }) && true);
  const planId: string = step("plan", () => {
    const found = (fin("plan-period", "list") as any[]).find((p) => p.year === YEAR && !p.department_id);
    if (!found) throw new Error(`Folgeplan ${YEAR} nicht gefunden.`);
    return found.id;
  });
  step("plan_notes", () => fin("plan-period", "update", { plan_id: planId, data: { notes: `${PREFIX} Haushaltsplan ${YEAR} (Z5: Steuerprofil von Beginn an)` } }).id);

  const existing: any[] = fin("plan-period", "positions", { plan_id: planId });
  const positions: Record<string, string> = {};
  for (const [i, p] of POSITIONS.entries()) {
    const body = {
      name: p.name, category: p.category, position_number: i + 1, recurring: p.recurring ?? true,
      revenue_planned_cents: Math.round((p.rev ?? 0) * FACTOR), expense_planned_cents: Math.round((p.exp ?? 0) * FACTOR),
      context_type: "GENERAL",
    };
    const copy = existing.find((row) => row.name === p.name);
    positions[p.key] = step(`pos_${p.key}`, () => {
      if (!copy) return fin("plan-period", "position_create", { plan_id: planId, data: { ...body, tax_sphere: p.sphere } }).id;
      cli(["finance", "position-update", copy.id, "--year", String(YEAR), "--file", writeTmp(body), "--json"]);
      fin("entry", "tax_sphere", { position_id: copy.id, data: { tax_sphere: p.sphere } });
      return copy.id;
    });
    step(`vat_${p.key}`, () => fin("entry", "vat_default", { position_id: positions[p.key], ...p.vat }) && true);
  }

  step("resolution", () => fin("result", "resolution_create", { plan_id: planId, data: { question: `Genehmigung des Haushaltsplans ${YEAR}`, order: 1, decision: "Einstimmig angenommen (Mitgliederversammlung)", decided_at: d(3, 13) } }).id);
  step("plan_active", () => fin("plan-period", "update", { plan_id: planId, data: { status: "ACTIVE" } }).status);

  let n = 0;
  for (const p of POSITIONS) {
    const planned = (p.rev ?? p.exp ?? 0) * FACTOR;
    for (const [i, b] of SCHEDULE[p.key]!.entries()) {
      n += 1;
      const amount = vary(planned * b.share);
      const sheet = n;
      step(`entry_${p.key}_${i}`, () => {
        const entry = fin("entry", "entry_create", { position_id: positions[p.key], data: {
          description: b.text, booking_date: b.date, money_account_id: ids[p.account],
          ...(p.rev ? { revenue_cents: amount } : { expense_cents: amount }),
          receipt_exemption_reason: `Simulation: Originalbeleg in der Papierablage Ordner ${YEAR}, Blatt ${sheet}.`,
        } });
        return { id: entry.id, key: p.key, account: p.account, cents: p.rev ? amount : -amount, vat_treatment: entry.vat_treatment ?? null };
      });
    }
  }

  for (const [name, account] of [["bank", ids.bank], ["cash", ids.cash]] as const) {
    for (const { q, start, end } of QUARTERS) {
      const report = step(`report_${name}_q${q}`, () => fin("cash-report", "create", { data: { period_start: start, period_end: end, money_account_id: account, notes: `${PREFIX} Kassenbericht Q${q}/${YEAR}` } }).id);
      step(`report_${name}_q${q}_submit`, () => { fin("cash-report", "submit", { report_id: report, data: {} }); return true; });
    }
  }
  const ohne = Object.entries(state).filter(([k, v]) => k.startsWith("entry_") && !v.vat_treatment).map(([k]) => k);
  console.log(`Gebucht: ${n} Buchungen, 8 Kassenberichte eingereicht. Ohne USt-Angabe: ${ohne.length}${ohne.length ? ` (${ohne.join(", ")})` : ""}.`);
  console.log("Weiter: die zweite Person gibt frei (Stufe freigeben mit COMVENIO_AS_PERSONA).");
}

// ── freigeben (second person) ───────────────────────────────────────────
function freigeben() {
  if (!process.env.COMVENIO_AS_PERSONA) throw new Error("Freigeben nur als zweite Person: COMVENIO_AS_PERSONA setzen.");
  for (const name of ["bank", "cash"]) {
    for (const { q } of QUARTERS) {
      const report = state[`report_${name}_q${q}`];
      if (!report) throw new Error(`Kassenbericht ${name} Q${q} fehlt — erst Stufe buchen.`);
      const show = fin("cash-report", "show", { report_id: report }) as any;
      if ((show.report_status ?? show.status) === "APPROVED") continue;
      fin("cash-report", "approve_entries", { report_id: report, data: {} });
      fin("cash-report", "approve", { report_id: report, data: { note: `Vier-Augen-Prüfung Q${q}/${YEAR}` } });
      console.log(`✓ freigegeben ${name} Q${q}`);
    }
  }
}

// ── abschluss ───────────────────────────────────────────────────────────
function abschluss() {
  const planId = state.plan;
  if (!planId) throw new Error("Plan 2027 fehlt — erst Stufe buchen.");
  // Year-end statement per account before closing (RECONCILIATION_OPEN): the statement of
  // 31 December goes into the opening of the plan, the opening values stay as they are.
  // In the simulation the bank statement shows exactly the computed balance.
  const reconciliation = fin("money-account", "reconciliation", { plan_id: planId }) as any[];
  for (const z of reconciliation) {
    const id = z.account?.id ?? z.money_account_id;
    if (!z.entry_count || z.statement_balance_cents != null) continue;
    step(`statement_${id}`, () => {
      fin("money-account", "opening", { plan_id: planId, account_id: id, data: {
        opening_date: z.opening_date, opening_balance_cents: z.opening_balance_cents,
        statement_balance_cents: z.period_end_balance_cents, statement_date: d(12, 31),
        reason: `Kontoauszug bzw. Kassensturz zum 31.12.${YEAR}`,
      } });
      return z.period_end_balance_cents;
    });
  }
  step("close", () => { fin("plan-lifecycle", "close", { plan_id: planId, note: `Jahresabschluss ${YEAR} nach Kassenprüfung` }); return true; });

  // Audit check: report as markdown and json in the local place.
  const out = join(HERE, `pruefung-${YEAR}`);
  cli(["finance", "pruefung", "--year", String(YEAR), "--out", out, "--json"]);
  const pruefung = JSON.parse(readFileSync(`${out}.json`, "utf8"));

  const exp = step("export", () => fin("audit-export", "create", { plan_id: planId }).id);
  const zip = join(HERE, `pruefexport-${YEAR}.zip`);
  step("export_file", () => { cli(["finance", "run", "audit-export", "download", "--input", JSON.stringify({ plan_id: planId, export_id: exp }), "--out", zip]); return zip; });

  // Reconciliation: what the script booked against what the service reports.
  const entries = Object.entries(state).filter(([k]) => k.startsWith("entry_")).map(([, v]) => v);
  const sum = (filter: (e: any) => boolean) => entries.filter(filter).reduce((s, e) => s + e.cents, 0);
  const soll = { einnahmen: sum((e) => e.cents > 0), ausgaben: -sum((e) => e.cents < 0), bank: sum((e) => e.account === "bank"), cash: sum((e) => e.account === "cash") };
  writeFileSync(join(HERE, `abgleich-${YEAR}.json`), JSON.stringify({ soll, buchungen: entries.length, pruefung }, null, 2));
  console.log(JSON.stringify({ soll, buchungen: entries.length }, null, 2));
  console.log(`Prüfung: ${out}.md · Export: ${zip} · Abgleich: ${join(HERE, `abgleich-${YEAR}.json`)}`);
}

guardClub();
const stage = process.argv[2];
if (stage === "buchen") buchen();
else if (stage === "freigeben") freigeben();
else if (stage === "abschluss") abschluss();
else throw new Error("Stufe fehlt: buchen | freigeben | abschluss");
