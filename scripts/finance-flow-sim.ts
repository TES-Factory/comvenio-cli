// Finance hub as a flow: investment planner → budget → bookkeeping (feature 2026-12-06-finanz-hub-fluss).
// CLI only (comvenio finance run …), DEV only, standard club 57eb2f95-238c-4f3f-a932-aa8e20959510.
//
// The run plays one club that plans an extension of its clubhouse:
//   1. investment plan with items, funding (grant, donation, loan with terms) and a generated scenario
//   2. tries to carry it into the budget of HAUSHALT_YEAR (default 2026) and to link a position to the plan
//   3. carries it by hand into a stand-in budget (SANDBOX_YEAR, default 2022 — the DEV years 2023–2026 are
//      closed by the year simulation and 2027 belongs to another test) and books down payment, grant,
//      loan payout and one loan instalment
//   4. reads both sides again and records where the figures disagree
// Every observation (call, answer excerpt, finding) lands in FLOW_DIR/bericht.json; ids in FLOW_DIR/state.json,
// a rerun skips finished write steps. About 40 CLI calls per full run, no loops over events.
//
//   COMVENIO_CLI_PROFILE=dev bun run scripts/finance-flow-sim.ts
//   bun run scripts/finance-flow-sim.ts --check   (no CLI call: compares the scenario data and an independent
//                                                   loan schedule with the acceptance data set K21)
// Expected figures come from the acceptance data set of the feature (K21), path FINANCE_FLOW_DATASET or
// Ablage/features/2026-12-06-finanz-hub-fluss/abnahme-datensatz.json four levels above this folder.
// A second run writes nothing new (state.json) and only repeats the probes and reads (about 15 calls).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CLI_DIR = join(import.meta.dir, "..");
const HERE = process.env.FLOW_DIR ?? join(import.meta.dir, "finance-flow-sim");
mkdirSync(HERE, { recursive: true });
const STATE_FILE = join(HERE, "state.json");
const LOG_FILE = join(HERE, "log.jsonl");
const REPORT_FILE = join(HERE, "bericht.json");
const state: Record<string, any> = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

const DATASET_FILE = process.env.FINANCE_FLOW_DATASET ?? join(import.meta.dir, "../../../../Ablage/features/2026-12-06-finanz-hub-fluss/abnahme-datensatz.json");
const DS: any = JSON.parse(readFileSync(DATASET_FILE, "utf8"));
const V1 = DS.stichtage["2026-12-06/F1"].ansichten; // the cut-off date of the mockups
const DEV_CLUB = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const HAUSHALT_YEAR = Number(process.env.HAUSHALT_YEAR ?? 2026);
const SANDBOX_YEAR = Number(process.env.SANDBOX_YEAR ?? 2022);
const PREFIX = "[Finanz-Fluss]";

// ── CLI plumbing ────────────────────────────────────────────────────────
type Raw = { exit: number | null; out: string; err: string; json: any };
let calls = 0;
function run(args: string[]): Raw {
  calls += 1;
  const proc = Bun.spawnSync(["bun", "run", "src/index.ts", ...args], { cwd: CLI_DIR, stdout: "pipe", stderr: "pipe", env: process.env });
  const out = proc.stdout.toString().trim();
  const err = proc.stderr.toString().trim();
  writeFileSync(LOG_FILE, JSON.stringify({ at: new Date().toISOString(), args, exit: proc.exitCode, out: out.slice(0, 4000), err: err.slice(0, 2000) }) + "\n", { flag: "a" });
  let json: any = null;
  try { json = JSON.parse(out); } catch { /* not JSON */ }
  return { exit: proc.exitCode, out, err, json };
}
const finArgs = (area: string, op: string, input: object) => ["finance", "run", area, op, "--input", JSON.stringify(input)];
/** A call that must succeed. */
function fin(area: string, op: string, input: object = {}): any {
  const raw = run(finArgs(area, op, input));
  if (raw.exit !== 0 || !raw.json) throw new Error(`${area} ${op} → exit ${raw.exit}: ${(raw.err || raw.out).slice(0, 800)}`);
  if (raw.json.status && raw.json.status !== "completed") throw new Error(`${area} ${op}: ${JSON.stringify(raw.json).slice(0, 600)}`);
  return raw.json.result ?? raw.json;
}
/** A call whose refusal is itself the finding: never throws, returns the answer. */
function probe(area: string, op: string, input: object): { ok: boolean; answer: string } {
  const raw = run(finArgs(area, op, input));
  const ok = raw.exit === 0 && raw.json?.status === "completed";
  return { ok, answer: (ok ? JSON.stringify(raw.json.result) : raw.err || raw.out).slice(0, 700) };
}
async function step<T>(key: string, fn: () => T): Promise<T> {
  if (key in state) return state[key];
  const value = fn();
  state[key] = value;
  save();
  console.log(`✓ ${key}`);
  return value;
}

// ── Report ──────────────────────────────────────────────────────────────
// soll: the expected figure after the feature; every finding has one (legal review rounds 1 and 2, data set K21).
type Befund = { nr: string; art: "verbunden" | "doppelt" | "abweichung" | "bruch"; text: string; aufruf: string; antwort: string; soll: string };
const befunde: Befund[] = [];
const notiere = (b: Befund) => { befunde.push(b); console.log(`  [${b.art}] ${b.nr}: ${b.text}${b.soll ? `
      soll: ${b.soll}` : ""}`); };
const eur = (cents: number | null | undefined) => cents == null ? "—" : `${(cents / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const call = (area: string, op: string, input: object) => `finance run ${area} ${op} --input '${JSON.stringify(input)}'`;

// ── Scenario data: extension of the clubhouse (as in finance-sim.ts, run invest) ──
const ITEMS = [
  { key: "planung", title: "Planung, Statik und Baugenehmigung", estimated_cost_cents: 600_000, planned_date: "2026-02-28", phase: 1, order_index: 1 },
  { key: "rohbau", title: "Rohbau", estimated_cost_cents: 9_500_000, planned_date: "2026-06-30", phase: 2, order_index: 2 },
  { key: "ausbau", title: "Innenausbau und Haustechnik", estimated_cost_cents: 4_200_000, planned_date: "2026-11-30", phase: 2, order_index: 3 },
  { key: "aussen", title: "Außenanlagen und Zuwegung", estimated_cost_cents: 800_000, planned_date: "2027-05-31", phase: 3, order_index: 4 },
];
const FUNDING = [
  { key: "zuschuss", title: "Zuschuss Landessportbund Sportstättenbau", source_type: "GRANT", amount_cents: 4_000_000, expected_date: "2026-09-30", conditions: "Förderquote bis 30 %, Antrag vor Baubeginn" },
  { key: "spende", title: "Bausteinaktion Mitglieder", source_type: "DONATION", amount_cents: 1_200_000, expected_date: "2026-12-31" },
  { key: "darlehen", title: "Darlehen Sparkasse", source_type: "LOAN", amount_cents: 6_000_000, expected_date: "2026-04-15" },
];
const LOAN_TERMS = { lender: "Sparkasse", interest_rate_pct: 3.1, loan_term_months: 240, repayment_type: "ANNUITY" };

// ── Check against the data set, without any CLI call ─────────────────────
function check(): number {
  const diffs: string[] = [];
  const eq = (what: string, a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push(`${what}: Skript ${JSON.stringify(a)} ≠ Datensatz ${JSON.stringify(b)}`); };
  const dsItems: any[] = DS.stammdaten.posten;
  ITEMS.forEach((it, i) => { eq(`Posten ${it.key} Betrag`, it.estimated_cost_cents, dsItems[i].ansatz_cents); eq(`Posten ${it.key} Datum`, it.planned_date, dsItems[i].geplant_bis); });
  const dsSources: any[] = DS.stammdaten.quellen;
  FUNDING.forEach((f, i) => { eq(`Quelle ${f.key} Typ`, f.source_type, dsSources[i].typ); eq(`Quelle ${f.key} Betrag`, f.amount_cents, dsSources[i].plan_cents); });
  const loan = DS.stammdaten.darlehen;
  eq("Darlehen Zins", LOAN_TERMS.interest_rate_pct * 10, loan.zins_promille);
  eq("Darlehen Laufzeit", LOAN_TERMS.loan_term_months, loan.laufzeit_monate);
  // Independent schedule: monthly interest on the balance, half up; the last instalment takes the rest.
  const i = loan.zins_promille / 12000, n = loan.laufzeit_monate, P = loan.betrag_cents;
  const rate = Math.round(P * i / (1 - Math.pow(1 + i, -n)));
  eq("Rate", rate, DS.tilgungsplan.rate_cents);
  const perYear: Record<string, { raten: number; zins_cents: number; tilgung_cents: number; summe_cents: number }> = {};
  let bal = P;
  for (let k = 1; k <= n; k++) {
    const z = Math.round(bal * i + 1e-9);
    const t = k === n ? bal : rate - z;
    bal -= t;
    const y = String(2026 + Math.floor((4 + k - 1) / 12));
    const p = (perYear[y] ??= { raten: 0, zins_cents: 0, tilgung_cents: 0, summe_cents: 0 });
    p.raten += 1; p.zins_cents += z; p.tilgung_cents += t; p.summe_cents += z + t;
  }
  for (const y of Object.keys(DS.tilgungsplan.je_jahr)) eq(`Tilgungsplan ${y}`, perYear[y], DS.tilgungsplan.je_jahr[y]);
  // The figures this run books must be events of the data set.
  const amounts = new Set((DS.verlauf.buchungen as any[]).map((b) => Math.abs(b.betrag_cents)));
  for (const c of [2_850_000, 2_400_000, 6_000_000]) if (!amounts.has(c)) diffs.push(`Buchung ${c} fehlt im Datensatz`);
  for (const d of diffs) console.log(`  Abweichung: ${d}`);
  console.log(`Prüfung gegen ${DATASET_FILE}: ${diffs.length} Abweichungen`);
  return diffs.length ? 1 : 0;
}

async function main() {
  if (process.argv.includes("--check")) process.exit(check());
  // Club restriction: DEV and the standard club only.
  if (process.env.COMVENIO_CLI_PROFILE !== "dev") throw new Error("Nur mit COMVENIO_CLI_PROFILE=dev — Abbruch.");
  const who = run(["whoami", "--json"]).json;
  if (who?.clubId !== DEV_CLUB || who?.environment !== "dev") throw new Error(`Angemeldet ist ${who?.clubId ?? "unbekannt"} (${who?.environment ?? "?"}) — nur ${DEV_CLUB} auf DEV. Abbruch.`);

  // ── 1. Investment plan ────────────────────────────────────────────────
  const inv: string = await step("inv_plan", () => fin("investment-plan", "create", { data: {
    title: `${PREFIX} Anbau Vereinsheim: Umkleiden und Mehrzweckraum`,
    description: "Anbau mit zwei Umkleiden, Sanitär und Mehrzweckraum. Planung und Rohbau 2026, Außenanlagen 2027.",
    start_year: 2026, end_year: 2027, available_capital_cents: 3_500_000, monthly_operating_surplus_cents: 150_000, safety_threshold_cents: 1_000_000,
  } }).id);
  const itemIds: Record<string, string> = {};
  for (const { key, ...item } of ITEMS) itemIds[key] = await step(`inv_item_${key}`, () => fin("investment-item", "create", { investment_plan_id: inv, data: item }).id);
  const fundIds: Record<string, string> = {};
  for (const { key, ...source } of FUNDING) fundIds[key] = await step(`inv_fund_${key}`, () => fin("investment-funding", "create", { investment_plan_id: inv, data: source }).id);
  await step("inv_loan_terms", () => fin("investment-funding", "loan_create", { investment_plan_id: inv, source_id: fundIds.darlehen, data: LOAN_TERMS }).id);
  const scen: string = await step("inv_scenario", () => fin("investment-scenario", "create", { investment_plan_id: inv, data: { title: "Zuschuss, Spende und Darlehen", is_preferred: true } }).id);
  await step("inv_scenario_generated", () => { fin("investment-scenario", "auto_generate", { scenario_id: scen }); return true; });

  // ── 2. Read the planner before anything is booked ────────────────────
  const dash0 = fin("investment-plan", "dashboard", { investment_plan_id: inv });
  const f0 = dash0.feasibility, s0 = dash0.funding;
  notiere({ nr: "S1", art: "abweichung", text: `Eine Ansicht, zwei Eigenanteile: Kennzahl „Lücke“ (funding_summary) ${eur(s0.own_share_cents)}, Machbarkeit (feasibility) rechnet mit Eigenanteil ${eur(f0.own_share_cents)} und sagt ${f0.status} (Puffer ${eur(f0.buffer_cents)}). Das Darlehen zählt in der einen Summe als Mittel, in der anderen nicht.`, soll: `K5: zwei getrennte Größen. Erwartete Deckung ${eur(s0.total_funding_cents)} → Eigenbedarf ${eur(f0.total_cost_cents - s0.total_funding_cents)}, nach Einsatz-Kapital fehlen ${eur(f0.total_cost_cents - s0.total_funding_cents - f0.available_capital_cents)} → NICHT_MACHBAR. Gesichert (gültiger Anspruch bzw. Eingang netto) vor jeder Bewilligung 0 €. Datensatz 06.12.2026: erwartet fehlen ${eur(V1.deckung.erwartet.fehlen_cents)}, gesichert fehlen ${eur(V1.deckung.gesichert.fehlen_cents)}.`, aufruf: call("investment-plan", "dashboard", { investment_plan_id: inv }), antwort: JSON.stringify({ feasibility: f0, funding: { total_funding_cents: s0.total_funding_cents, own_share_cents: s0.own_share_cents, funding_ratio_pct: s0.funding_ratio_pct } }) });
  notiere({ nr: "S2", art: "abweichung", text: `„Gesichert“ ${eur(s0.total_funding_cents)}, obwohl jede Quelle noch EXPECTED (nicht beantragt) ist; die Summe zählt alles außer REJECTED.`, soll: `K5: „gesichert“ = gültiger Anspruch nach dem letzten Bescheid bzw. Eingänge abzüglich Rückzahlungen; hier 0 €. Nach Teilwiderruf (Datensatz 31.12.2026) zählt der Zuschuss ${eur(DS.stichtage["2026-12-31"].ansichten.deckung.quellen.zuschuss.gesichert_cents)}, nicht ${eur(DS.stichtage["2026-12-31"].ansichten.deckung.quellen.zuschuss.erhalten_cents)}.`, aufruf: call("investment-plan", "dashboard", { investment_plan_id: inv }), antwort: JSON.stringify(s0.by_type) });
  const loan = fin("investment-funding", "loan_show", { investment_plan_id: inv, source_id: fundIds.darlehen });
  state.loan_monthly = loan.monthly_payment_cents; save();

  // ── 3. Carry it into the budget of HAUSHALT_YEAR ─────────────────────
  const plans: any[] = fin("plan-period", "list");
  const haushalt = plans.find((p) => p.year === HAUSHALT_YEAR && !p.department_id);
  {
    const tryInput = { plan_id: haushalt?.id ?? "00000000-0000-0000-0000-000000000000", data: { name: `${PREFIX} Anbau Vereinsheim: Rohbau`, category: "Investitionen", expense_planned_cents: 9_500_000, recurring: false, tax_sphere: "IDEELL" } };
    const tryPos = probe("plan-period", "position_create", tryInput);
    notiere({ nr: "S3", art: "bruch", text: `Haushalt ${HAUSHALT_YEAR} hat Status ${haushalt?.status ?? "fehlt"}; Posten für das Vorhaben anlegen: ${tryPos.ok ? "angenommen" : "abgewiesen"}. Ein Vorhaben über zwei Jahre hat keinen Ort, wenn eines der Jahre abgeschlossen ist.`, soll: "K2/K14: Abweisung mit plan_closed (409) und dem nächsten offenen Plan als Ziel; der offene Rest kommt einmal per Übertrag.", aufruf: call("plan-period", "position_create", tryInput), antwort: tryPos.answer });
    const linkInput = { position_id: "00000000-0000-0000-0000-000000000000", target_type: "INVESTMENT", target_id: inv };
    const tryLink = probe("entry", "position_link_set", linkInput);
    notiere({ nr: "S4", art: "bruch", text: "Einen Posten mit dem Investitionsplan verknüpfen: target_type kennt nur EVENT, EVENT_SERIES, BOOKING_OBJECT, ROOM, BUILDING.", soll: "K1: Verknüpfung über finanz-fluss v1 (PUT /positions/{id}/flow-link mit INVESTMENT_ITEM bzw. FUNDING_SOURCE).", aufruf: call("entry", "position_link_set", linkInput), antwort: tryLink.answer });
  }

  // ── 4. By hand into the stand-in budget, then book ───────────────────
  const sandboxPlan: string = await step(`sandbox_plan_${SANDBOX_YEAR}`, () => {
    const found = plans.find((p) => p.year === SANDBOX_YEAR && !p.department_id);
    if (found) return found.id;
    return fin("plan-period", "create", { data: { year: SANDBOX_YEAR, label: `Fluss ${SANDBOX_YEAR}`, available_capital_cents: 3_500_000, notes: `${PREFIX} Ersatzhaushalt für die Fluss-Simulation (Haushalt ${HAUSHALT_YEAR} ist auf DEV abgeschlossen)` } }).id;
  });
  // Every figure below is typed again from the investment plan — there is no take-over.
  const y = SANDBOX_YEAR;
  const POS = [
    { key: "rohbau", name: "Anbau Vereinsheim: Rohbau", expense_planned_cents: 9_500_000 },
    { key: "zuschuss", name: "Zuschuss LSB Sportstättenbau", revenue_planned_cents: 4_000_000 },
    { key: "spende", name: "Bausteinaktion Anbau (Spenden)", revenue_planned_cents: 1_200_000 },
    { key: "darlehen_ein", name: "Darlehen Sparkasse: Auszahlung", revenue_planned_cents: 6_000_000 },
    { key: "darlehen_rate", name: "Darlehen Sparkasse: Zins und Tilgung", expense_planned_cents: (state.loan_monthly ?? 0) * 8 },
  ];
  const posIds: Record<string, string> = {};
  for (const [i, { key, ...p }] of POS.entries()) posIds[key] = await step(`pos_${key}`, () => fin("plan-period", "position_create", { plan_id: sandboxPlan, data: {
    ...p, category: "Investitionen", position_number: 900 + i, recurring: false, tax_sphere: "IDEELL", context_type: "GENERAL",
    comment: `${PREFIX} von Hand aus dem Investitionsplan übernommen`,
  } }).id);
  await step("sandbox_active", () => fin("plan-period", "update", { plan_id: sandboxPlan, data: { status: "ACTIVE" } }).status);
  const accounts: any[] = fin("money-account", "list");
  const bank = accounts.find((a) => a.kind === "BANK")?.id;
  if (!bank) throw new Error("Kein Bankkonto im Verein — Abbruch.");
  const BOOKINGS = [
    { key: "anzahlung", pos: "rohbau", description: "Rohbau Anbau: Anzahlung 30 %", booking_date: `${y}-04-30`, expense_cents: 2_850_000 },
    { key: "zuschuss", pos: "zuschuss", description: "Zuschuss LSB Sportstättenbau: 1. Rate", booking_date: `${y}-09-30`, revenue_cents: 2_400_000 },
    { key: "darlehen", pos: "darlehen_ein", description: "Darlehen Sparkasse: Auszahlung", booking_date: `${y}-04-15`, revenue_cents: 6_000_000 },
    { key: "rate", pos: "darlehen_rate", description: "Darlehen Sparkasse: Rate Mai (Zins und Tilgung)", booking_date: `${y}-05-30`, expense_cents: state.loan_monthly ?? 0 },
  ];
  for (const { key, pos, ...b } of BOOKINGS) await step(`entry_${key}`, () => fin("entry", "entry_create", { position_id: posIds[pos], data: {
    ...b, money_account_id: bank, receipt_exemption_reason: `${PREFIX} Simulation: Beleg liegt in der Bauakte des Vorhabens.`,
  } }).id);

  // ── 5. Read both sides again ─────────────────────────────────────────
  const dash1 = fin("investment-plan", "dashboard", { investment_plan_id: inv });
  const items: any[] = fin("investment-item", "list", { investment_plan_id: inv });
  const sources: any[] = fin("investment-funding", "list", { investment_plan_id: inv });
  const haus = fin("plan-period", "dashboard", { year: SANDBOX_YEAR });
  const rohbau = items.find((i) => i.id === itemIds.rohbau);
  const zuschuss = sources.find((s) => s.id === fundIds.zuschuss);
  notiere({ nr: "S5", art: "doppelt", text: `Nach der Anzahlung (${eur(2_850_000)} gebucht) zeigt der Posten „Rohbau“ im Investitionsplan actual_cost ${eur(rohbau?.actual_cost_cents)} und Status ${rohbau?.status}. Ist-Kosten und Status pflegt der Nutzer ein zweites Mal von Hand.`, soll: `K3: gebucht ${eur(2_850_000)} aus der Buchung, ohne Handpflege; COMPLETED erst nach Bestätigung. Datensatz 06.12.2026: Rohbau ${eur(V1.planer_kopf.gebucht_je_posten_cents.rohbau)}.`, aufruf: call("investment-item", "list", { investment_plan_id: inv }), antwort: JSON.stringify({ title: rohbau?.title, status: rohbau?.status, actual_cost_cents: rohbau?.actual_cost_cents }) });
  notiere({ nr: "S6", art: "doppelt", text: `Nach dem Zuschusseingang (${eur(2_400_000)} gebucht) steht die Quelle weiter auf ${zuschuss?.status}; die Vorfinanzierungswarnung bleibt (${JSON.stringify(dash1.feasibility.prefinancing_warning)}).`, soll: `K3/K16: erhalten ${eur(2_400_000)} aus der Buchung, Anspruch laut Bescheid getrennt; Datensatz 06.12.2026: Anspruch ${eur(V1.deckung.quellen.zuschuss.gueltiger_anspruch_cents)}, erhalten ${eur(V1.deckung.quellen.zuschuss.erhalten_cents)}.`, aufruf: call("investment-funding", "list", { investment_plan_id: inv }), antwort: JSON.stringify({ title: zuschuss?.title, status: zuschuss?.status, actual_date: zuschuss?.actual_date }) });
  const rate = state.loan_monthly ?? 0;
  // Interest share of the first instalment: principal × yearly rate / 12 (R4).
  const zins1 = Math.round(6_000_000 * LOAN_TERMS.interest_rate_pct / 100 / 12);
  notiere({ nr: "S7", art: "abweichung", text: `Haushalt ${SANDBOX_YEAR}: Ergebnis Ist ${eur(haus.result_actual_cents)}, Vermögensprognose ${eur(haus.asset_forecast_cents)}. Darin zählt die Darlehensauszahlung (${eur(6_000_000)}) als Einnahme und die ganze Rate (${eur(rate)}, Zins und Tilgung) als Ausgabe. Ohne Auszahlung und Rate wäre das Ergebnis ${eur(haus.result_actual_cents - 6_000_000 + rate)}; ergebniswirksam ist davon nur der Zinsanteil (${eur(zins1)}). Einen Buchungsweg „Darlehen, nicht ergebniswirksam“ gibt es nicht; nur der Geldtransit ist aus den Summen ausgenommen.`, soll: `R1/R4/K4: Haushaltsergebnis ${eur(haus.result_actual_cents - 6_000_000 + rate - zins1)} (Zahlungen ohne Valuta und Tilgung, mit Zins); Veränderung Geldbestand ${eur(haus.result_actual_cents)}; Folgeanfangsbestand aus den Geldkonten, nicht Startkapital + Ergebnis.`, aufruf: call("plan-period", "dashboard", { year: SANDBOX_YEAR }), antwort: JSON.stringify({ revenue_planned_cents: haus.revenue_planned_cents, expense_planned_cents: haus.expense_planned_cents, revenue_actual_cents: haus.revenue_actual_cents, expense_actual_cents: haus.expense_actual_cents, result_planned_cents: haus.result_planned_cents, result_actual_cents: haus.result_actual_cents, asset_forecast_cents: haus.asset_forecast_cents }) });
  notiere({ nr: "S8", art: "abweichung", text: `Investitionsplan unverändert: Gesamtkosten ${eur(dash1.feasibility.total_cost_cents)}, Machbarkeit ${dash1.feasibility.status}, Einsatz-Kapital ${eur(dash1.feasibility.available_capital_cents)} — der Haushalt hat ${eur(2_850_000)} Bauausgaben und ${eur(8_400_000)} Zuflüsse gebucht, der Plan weiß davon nichts.`, soll: `K3/K5: der Plan zeigt gebucht ${eur(2_850_000)} und Zuflüsse ${eur(8_400_000)} aus den Buchungen; Datensatz 06.12.2026: Bau ${eur(V1.planer_kopf.gebucht_bau_cents)}, Zuflüsse ${eur(V1.planer_kopf.zufluesse_gebucht_cents)}.`, aufruf: call("investment-plan", "dashboard", { investment_plan_id: inv }), antwort: JSON.stringify({ feasibility: dash1.feasibility, preferred_liquidity: dash1.preferred_liquidity }) });
  notiere({ nr: "S9", art: "verbunden", text: `Verbunden ist nur der Weg Posten → Buchung: die Buchungen erscheinen als Ist am Posten (Ausgaben Ist ${eur(haus.expense_actual_cents)}, Einnahmen Ist ${eur(haus.revenue_actual_cents)}).`, soll: "bleibt so; je Bankbewegung genau eine Buchung, Konto und Projekt je einmal verändert (Runde 2, Befund 3).", aufruf: call("plan-period", "dashboard", { year: SANDBOX_YEAR }), antwort: JSON.stringify({ revenue_actual_cents: haus.revenue_actual_cents, expense_actual_cents: haus.expense_actual_cents }) });

  const lines: any[] = fin("investment-scenario", "cashflow_list", { scenario_id: scen });
  const surplus = lines.filter((l) => l.entry_type === "INCOME");
  const last = lines[lines.length - 1];
  notiere({ nr: "S10", art: "doppelt", text: `Das Szenario rechnet mit dem von Hand getippten „laufenden Überschuss“ (${eur(surplus[0]?.amount_cents)} je Jahr) über ${surplus.length} Jahre bis ${last?.period} und endet bei ${eur(last?.resulting_liquidity_cents)}. Der Ersatzhaushalt plant ein Ergebnis von ${eur(haus.result_planned_cents)}; das ist kein laufender Überschuss, denn es enthält Vorhaben und Darlehen (R7). Beide Zahlen kennen einander nicht. Die Jahresrate heißt im Szenario „Tilgung“ und enthält den Zins.`, soll: `K6: kein getippter Überschuss; Prognose ab Stichtag nur mit offenen Zahlungen, getrennt erwartet und gesichert. Datensatz 06.12.2026: Monatsende Dezember erwartet ${eur(V1.liquiditaet_vorhaben.erwartet.monatsende_dezember_cents)}, gesichert ${eur(V1.liquiditaet_vorhaben.gesichert.monatsende_dezember_cents)}, Tief im Monat ${eur(V1.liquiditaet_vorhaben.erwartet.tief_untermonatig_cents)}.`, aufruf: call("investment-scenario", "cashflow_list", { scenario_id: scen }), antwort: JSON.stringify({ zeilen: lines.length, erste: lines.slice(0, 3).map((l) => [l.period, l.entry_type, l.title, l.amount_cents, l.resulting_liquidity_cents]), letzte: [last?.period, last?.entry_type, last?.title, last?.amount_cents, last?.resulting_liquidity_cents] }) });

  const rateRows = (period: string) => lines.filter((l) => l.entry_type === "LOAN_OUT" && l.period === period).reduce((sum, l) => sum - l.amount_cents, 0);
  const raten = (period: string) => rate ? Math.round(rateRows(period) / rate) : 0;
  const lastYear = String(last?.period ?? "");
  notiere({ nr: "S11", art: "abweichung", text: `Der Ratengenerator beginnt im Auszahlungsmonat (15.04.2026): ${raten("2026")} Raten 2026, ${raten(lastYear)} Raten ${lastYear}. Eine erste Fälligkeit, Teilabruf oder Schlussrate kennt er nicht.`, soll: `K13: erste Fälligkeit Mai 2026 → ${DS.tilgungsplan.je_jahr["2026"].raten} Raten 2026 (${eur(DS.tilgungsplan.je_jahr["2026"].summe_cents)}), 12 je Jahr 2027–2045 (${eur(DS.tilgungsplan.je_jahr["2027"].summe_cents)}), ${DS.tilgungsplan.je_jahr["2046"].raten} Raten 2046 (${eur(DS.tilgungsplan.je_jahr["2046"].summe_cents)}).`, aufruf: call("investment-scenario", "cashflow_list", { scenario_id: scen }), antwort: JSON.stringify({ "2026": rateRows("2026"), [lastYear]: rateRows(lastYear) }) });

  writeFileSync(REPORT_FILE, JSON.stringify({ at: new Date().toISOString(), haushalt_year: HAUSHALT_YEAR, sandbox_year: SANDBOX_YEAR, investment_plan_id: inv, sandbox_plan_id: sandboxPlan, cli_calls: calls, befunde }, null, 2));
  console.log(`\n${befunde.length} Befunde, ${calls} CLI-Aufrufe → ${REPORT_FILE}`);
}

main().catch((err) => { console.error(String(err?.message ?? err)); process.exit(1); });
