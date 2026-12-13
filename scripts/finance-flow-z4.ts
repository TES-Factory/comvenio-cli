// Flow investment planner → budget → bookkeeping on DEV (goal Z4, stage Z4.1;
// Vertraege/finanz-fluss/v1.2.md § 3 step 2 and § 4). The project "Anbau Vereinsheim" of
// the acceptance data set K21 is planned, taken over into a club budget and booked down
// to the cut-off 06.12. (version F1); the flow of the project is read back and compared
// with expected values in cents.
//
// The expected values are literals (finanz-fluss v1 § 18: independent expected values).
// --check verifies offline that they follow from the scenario and match the data set
// (FINANCE_FLOW_DATASET or Ablage/features/2026-12-06-finanz-hub-fluss/abnahme-datensatz.json).
//
// Isolation: an own stand-in year (FLUSS_Z4_YEAR, default 2021 — 2020 belongs to the Z2 run,
// 2022 to finance-flow-sim, 2023–2026 to the club-year simulation, 2027 to goal Z5), an own
// money account and an own project; the data set's 2026 dates move into that year.
//
// Only the Comvenio DEV club 57eb2f95-238c-4f3f-a932-aa8e20959510 — checked before the
// first write. The finance data must be unlocked (comvenio finance key-status). Run:
//   COMVENIO_CLI_PROFILE=dev bun run scripts/finance-flow-z4.ts          # run on DEV
//   bun run scripts/finance-flow-z4.ts --check                           # offline
// A repeated run writes nothing twice: state file, stable idempotency keys, and the
// take-over itself answers "already taken over".
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { brauchtOrt, lokalOrt } from "./lokal-ort";
import { join } from "node:path";

import { assertDevClub, cli, dayOf, fin, idOf, list } from "./finance-flow-z2";

const HERE = lokalOrt("finance-flow-z4", "FLUSS_Z4_DIR");
const PREFIX = "[Fluss Z4]";
const YEAR = Number(process.env.FLUSS_Z4_YEAR ?? 2021);
/** Years other runs own: never book there. */
export const RESERVED_YEARS = [2020, 2022, 2023, 2024, 2025, 2026, 2027, 2030, 2031]; // 2030/2031: finance-flow-z42
const d = (md: readonly [number, number]) => `${YEAR}-${String(md[0]).padStart(2, "0")}-${String(md[1]).padStart(2, "0")}`;

// ── Scenario (data set K21, stammdaten and verlauf.buchungen up to 06.12., version F1) ──
type ItemKey = "planung" | "rohbau" | "innenausbau" | "aussen";
type SourceKey = "zuschuss" | "spenden" | "darlehen";
export const SCENARIO = {
  items: [
    { key: "planung", title: "Planung, Statik und Baugenehmigung", phase: 1, cents: 600_000, take_over: true },
    { key: "rohbau", title: "Rohbau", phase: 2, cents: 9_500_000, take_over: true },
    { key: "innenausbau", title: "Innenausbau und Haustechnik", phase: 2, cents: 4_200_000, take_over: true },
    { key: "aussen", title: "Außenanlagen und Zuwegung", phase: 3, cents: 800_000, take_over: false }, // next year
  ] as const,
  sources: [
    { key: "zuschuss", type: "GRANT", title: "Zuschuss Landessportbund", cents: 4_000_000 },
    { key: "spenden", type: "DONATION", title: "Bausteinaktion Mitglieder", cents: 1_200_000 },
    { key: "darlehen", type: "LOAN", title: "Darlehen Sparkasse", cents: 6_000_000 },
  ] as const,
  // Loan slices of the year: principal and interest of its 8 instalments (tilgungsplan.je_jahr).
  loan_principal_year_cents: 145_931,
  loan_interest_year_cents: 122_685,
  opening_cents: 900_000, // Girokonto 01.01.
  // Bookings by payment day; E08 reverses E07 (a reversal pair, not a duplicate).
  bookings: [
    { id: "E01", md: [2, 28], target: "planung", fn: "COST", cents: -600_000 },
    { id: "E02", md: [4, 15], target: "darlehen", fn: "LOAN_PAYOUT", cents: 6_000_000 },
    { id: "E03", md: [4, 30], target: "rohbau", fn: "COST", cents: -2_850_000 },
    { id: "Z001", md: [5, 30], target: "darlehen", fn: "LOAN_INTEREST", cents: -15_500 },
    { id: "T001", md: [5, 30], target: "darlehen", fn: "LOAN_PRINCIPAL", cents: -18_077 },
    { id: "E04", md: [6, 20], target: "spenden", fn: "DONATION", cents: 240_000 },
    { id: "E05", md: [9, 30], target: "zuschuss", fn: "GRANT", cents: 2_400_000 },
    { id: "E06", md: [10, 10], target: "spenden", fn: "DONATION", cents: 240_000 },
    { id: "E07", md: [10, 12], target: "spenden", fn: "DONATION", cents: 240_000 },
  ] as const,
  reversal: { id: "E08", of: "E07", md: [10, 14] as const },
  cut_off_md: [12, 6] as const,
  early_md: [4, 30] as const, // a second cut-off: as_of reads only the bookings up to it
};

// Expected values, written down by hand (cents). They must not be derived from the hub.
export const SOLL = {
  totals: { planned_cents: 15_100_000, budgeted_cents: 14_300_000, paid_cents: 3_450_000, received_cents: 8_880_000 },
  paid: { planung: 600_000, rohbau: 2_850_000, innenausbau: 0, aussen: 0 } as Record<ItemKey, number>,
  difference: { planung: 0, rohbau: 0, innenausbau: 0, aussen: -800_000 } as Record<ItemKey, number>,
  received: { zuschuss: 2_400_000, spenden: 480_000, darlehen: 6_000_000 } as Record<SourceKey, number>,
  loan: { repaid_cents: 18_077, interest_cents: 15_500, net_received_cents: 5_981_923 },
  early: { paid_cents: 3_450_000, received_cents: 6_000_000 },
};

const fnOf = (type: string) => ({ GRANT: "GRANT", DONATION: "DONATION", LOAN: "LOAN_PAYOUT" } as Record<string, string>)[type]!;
const before = (md: readonly [number, number], cut: readonly [number, number]) => md[0] * 100 + md[1] <= cut[0] * 100 + cut[1];

/** Every expected value, derived from the scenario alone. */
export function derived(): typeof SOLL {
  const s = SCENARIO;
  const up = (cut: readonly [number, number]) => s.bookings.filter((b) => before(b.md, cut));
  const reversed = (cut: readonly [number, number]) => (before(s.reversal.md, cut) ? s.bookings.find((b) => b.id === s.reversal.of)! : null);
  const sum = (cut: readonly [number, number], pick: (b: (typeof s.bookings)[number]) => boolean) => {
    const r = reversed(cut);
    return up(cut).filter(pick).reduce((t, b) => t + Math.abs(b.cents), 0) - (r && pick(r) ? Math.abs(r.cents) : 0);
  };
  const cut = s.cut_off_md;
  const inflow = (b: { fn: string }) => ["GRANT", "DONATION", "LOAN_PAYOUT"].includes(b.fn);
  const paid = Object.fromEntries(s.items.map((i) => [i.key, sum(cut, (b) => b.fn === "COST" && b.target === i.key)])) as Record<ItemKey, number>;
  const received = Object.fromEntries(s.sources.map((q) => [q.key, sum(cut, (b) => inflow(b) && b.target === q.key)])) as Record<SourceKey, number>;
  const repaid = sum(cut, (b) => b.fn === "LOAN_PRINCIPAL");
  return {
    totals: {
      planned_cents: s.items.reduce((t, i) => t + i.cents, 0),
      budgeted_cents: s.items.filter((i) => i.take_over).reduce((t, i) => t + i.cents, 0),
      paid_cents: sum(cut, (b) => b.fn === "COST"),
      received_cents: sum(cut, inflow),
    },
    paid,
    difference: Object.fromEntries(s.items.map((i) => [i.key, i.take_over ? 0 : -i.cents])) as Record<ItemKey, number>,
    received,
    loan: { repaid_cents: repaid, interest_cents: sum(cut, (b) => b.fn === "LOAN_INTEREST"), net_received_cents: received.darlehen - repaid },
    early: { paid_cents: sum(s.early_md, (b) => b.fn === "COST"), received_cents: sum(s.early_md, inflow) },
  };
}

function flat(value: unknown, path = ""): Record<string, number> {
  if (typeof value === "number") return { [path]: value };
  return Object.assign({}, ...Object.entries(value as object).map(([k, v]) => flat(v, path ? `${path}.${k}` : k)));
}

/** Offline: every expected value follows from the scenario; with the data set, matches it too. */
export function checkSoll(dataset?: any): string[] {
  const want = flat(derived());
  const soll = flat(SOLL);
  const wrong = [...new Set([...Object.keys(want), ...Object.keys(soll)])]
    .filter((k) => want[k] !== soll[k]).map((k) => `${k}: Soll ${soll[k]}, aus dem Szenario ${want[k]}`);
  if (dataset) {
    const kopf = dataset.stichtage?.["2026-12-06/F1"]?.ansichten?.planer_kopf;
    const pairs: Array<[string, number, unknown]> = [
      ["Datensatz geplant", SOLL.totals.planned_cents, kopf?.geplant_cents],
      ["Datensatz budgetiert", SOLL.totals.budgeted_cents, kopf?.budgetiert_cents],
      ["Datensatz gebucht Bau", SOLL.totals.paid_cents, kopf?.gebucht_bau_cents],
      ["Datensatz Zuflüsse gebucht", SOLL.totals.received_cents, kopf?.zufluesse_gebucht_cents],
      ...SCENARIO.items.map((i): [string, number, unknown] => [`Datensatz gebucht ${i.key}`, SOLL.paid[i.key], kopf?.gebucht_je_posten_cents?.[i.key]]),
      ["Datensatz Tilgung im Jahr", SCENARIO.loan_principal_year_cents, dataset.tilgungsplan?.je_jahr?.["2026"]?.tilgung_cents],
      ["Datensatz Zins im Jahr", SCENARIO.loan_interest_year_cents, dataset.tilgungsplan?.je_jahr?.["2026"]?.zins_cents],
    ];
    const byId = new Map<string, any>((dataset.verlauf?.buchungen ?? []).map((b: any) => [b.id, b]));
    for (const b of [...SCENARIO.bookings, { id: SCENARIO.reversal.id, md: SCENARIO.reversal.md, cents: -SCENARIO.bookings.find((x) => x.id === SCENARIO.reversal.of)!.cents }]) {
      const ds = byId.get(b.id);
      pairs.push([`Datensatz ${b.id} Betrag`, b.cents, ds?.betrag_cents]);
      if (ds?.booking_date !== `2026-${String(b.md[0]).padStart(2, "0")}-${String(b.md[1]).padStart(2, "0")}`) wrong.push(`Datensatz ${b.id} Tag: ${ds?.booking_date ?? "fehlt"}`);
    }
    for (const [name, mine, theirs] of pairs) if (mine !== theirs) wrong.push(`${name}: hier ${mine}, im Datensatz ${String(theirs)}`);
  }
  return wrong;
}

export function loadDataset(): any | null {
  const file = process.env.FINANCE_FLOW_DATASET ?? join(import.meta.dir, "../../../../Ablage/features/2026-12-06-finanz-hub-fluss/abnahme-datensatz.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

// ── State and comparison ───────────────────────────────────────────────────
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
type Pruefung = { schritt: string; feld: string; soll: number | string; ist: number | string | null; ok: boolean; quelle: string };
const pruefungen: Pruefung[] = [];
function vergleiche(schritt: string, feld: string, soll: number | string | null, ist: unknown, quelle: string): void {
  const value = typeof ist === "number" || typeof ist === "string" ? ist : ist === null ? null : null;
  pruefungen.push({ schritt, feld, soll: soll ?? "null", ist: value, ok: soll === null ? ist === null : value === soll, quelle });
}
/** A refusal the run expects: the code from the CLI error (never the answer body). */
function refusal(fn: () => unknown): string | null {
  try { fn(); return null; } catch (error) { return /\(([a-z_]+)\)/.exec(String((error as Error).message))?.[1] ?? String((error as Error).message).slice(0, 80); }
}

// ── Run ────────────────────────────────────────────────────────────────────
// Run and year in every name: another stand-in year never reaches these records (Gegenlesen 81eea5c8, 10).
const ACCOUNT_NAME = `${PREFIX} ${YEAR} Girokonto`;
const PLAN_NOTES = `${PREFIX} Ersatzhaushalt für den Fluss-Nachweis Z4.1`;
const PROJECT_TITLE = `${PREFIX} ${YEAR} Anbau Vereinsheim: Umkleiden und Mehrzweckraum`;

function plan(): string {
  const id = once("plan", () => {
    const found = list(fin("plan-period", "list"), "plans", "items").filter((p) => p.year === YEAR && !p.department_id);
    if (found.length > 1) throw new Error(`Mehrere Haushalte ${YEAR} — Abbruch.`);
    if (found[0]) return idOf(found[0], "Haushalt");
    return idOf(fin("plan-period", "create", { data: { year: YEAR, label: `Fluss Z4 ${YEAR}`, available_capital_cents: 0, notes: PLAN_NOTES } }, `z4-${YEAR}-plan`), "Haushalt");
  });
  const p = fin("plan-period", "show", { plan_id: id });
  if (p.year !== YEAR || p.department_id || !String(p.notes ?? "").startsWith(PREFIX)) throw new Error(`Haushalt ${YEAR} gehört nicht zu diesem Lauf — FLUSS_Z4_YEAR anders setzen. Abbruch.`);
  return id;
}

function account(): string {
  const id = once("account", () => {
    const named = list(fin("money-account", "list", { include_archived: true }), "accounts", "items").filter((a) => a.name === ACCOUNT_NAME);
    if (named.length > 1 || named.some((a) => a.kind !== "BANK" || a.archived_at)) throw new Error(`Konto „${ACCOUNT_NAME}“ ist mehrdeutig oder nicht aktiv — Abbruch.`);
    if (named[0]) return idOf(named[0], "Konto");
    return idOf(fin("money-account", "create", { data: { name: ACCOUNT_NAME, kind: "BANK", iban_last4: String(YEAR) } }, `z4-${YEAR}-account`), "Konto");
  });
  return id;
}

function project(): { id: string; items: Record<ItemKey, string>; sources: Record<SourceKey, string> } {
  const id = once("project", () => {
    const found = list(fin("investment-plan", "list"), "plans", "items").filter((p) => (p.plan ?? p).title === PROJECT_TITLE);
    if (found.length > 1) throw new Error("Das Vorhaben steht mehrfach — Abbruch.");
    if (found[0]) return idOf(found[0].plan ?? found[0], "Vorhaben");
    return idOf(fin("investment-plan", "create", { data: { title: PROJECT_TITLE, description: `${PREFIX} Datensatz K21`, start_year: YEAR, end_year: YEAR + 1 } }, `z4-${YEAR}-project`), "Vorhaben");
  });
  // Before any write into it: the project of this run and year.
  const shown = fin("investment-plan", "show", { investment_plan_id: id });
  const head = shown.plan ?? shown;
  if (head.title !== PROJECT_TITLE || head.start_year !== YEAR) throw new Error(`Vorhaben ${id} gehört nicht zu diesem Lauf — Abbruch.`);
  const items = {} as Record<ItemKey, string>;
  for (const [n, item] of SCENARIO.items.entries()) {
    items[item.key] = once(`item_${item.key}`, () => idOf(fin("investment-item", "create", { investment_plan_id: id, data: {
      title: item.title, phase: item.phase, estimated_cost_cents: item.cents, order_index: n,
    } }, `z4-${YEAR}-item-${item.key}`), "Posten"));
  }
  const sources = {} as Record<SourceKey, string>;
  for (const source of SCENARIO.sources) {
    sources[source.key] = once(`source_${source.key}`, () => idOf(fin("investment-funding", "create", { investment_plan_id: id, data: {
      title: source.title, source_type: source.type, amount_cents: source.cents, expected_date: `${YEAR}-04-15`,
    } }, `z4-${YEAR}-source-${source.key}`), "Quelle"));
  }
  return { id, items, sources };
}

async function main() {
  if (RESERVED_YEARS.includes(YEAR)) throw new Error(`Das Jahr ${YEAR} gehört einem anderen Lauf — FLUSS_Z4_YEAR anders setzen.`);
  mkdirSync(brauchtOrt(HERE, "FLUSS_Z4_DIR"), { recursive: true });
  state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
  assertDevClub(cli(["whoami", "--json"]));

  const planId = plan();
  const accountId = account();
  once("opening", () => fin("money-account", "opening", { plan_id: planId, account_id: accountId, data: {
    opening_date: `${YEAR}-01-01`, opening_balance_cents: SCENARIO.opening_cents,
    statement_balance_cents: SCENARIO.opening_cents, statement_date: `${YEAR - 1}-12-31`, reason: `${PREFIX} Kontoauszug 31.12.${YEAR - 1}`,
  } }, `z4-${YEAR}-opening`) && true);
  const pr = project();

  const lines = [
    ...SCENARIO.items.filter((i) => i.take_over).map((i) => ({ target_type: "INVESTMENT_ITEM", target_id: pr.items[i.key], function: "COST", amount_cents: i.cents })),
    ...SCENARIO.sources.map((q) => ({ target_type: "FUNDING_SOURCE", target_id: pr.sources[q.key], function: fnOf(q.type), amount_cents: q.cents })),
    { target_type: "FUNDING_SOURCE", target_id: pr.sources.darlehen, function: "LOAN_PRINCIPAL", amount_cents: SCENARIO.loan_principal_year_cents },
    { target_type: "FUNDING_SOURCE", target_id: pr.sources.darlehen, function: "LOAN_INTEREST", amount_cents: SCENARIO.loan_interest_year_cents },
  ];
  const positionsOfPlan = () => list(fin("plan-period", "positions", { plan_id: planId }), "positions", "items").length;

  // Preview: proposes, writes nothing (v1 § 3).
  // A failed preview stops before the take-over; its checks stay in the state, so a later run
  // never reports green over them (Gegenlesen 81eea5c8, 11).
  if (!("take_over" in state)) {
    const count = positionsOfPlan();
    const preview = fin("investment-plan", "take_over", { investment_plan_id: pr.id, data: { finance_plan_id: planId, preview: true, lines } }, `z4-${YEAR}-take-over-preview`);
    const start = pruefungen.length;
    vergleiche("vorschau", "Vorschlagszeilen", lines.length, list(preview, "lines").length, "investment-plan take_over (preview)");
    vergleiche("vorschau", "Posten im Haushalt unverändert", count, positionsOfPlan(), "plan-period positions");
    state.vorschau = pruefungen.slice(start);
    save();
    if (state.vorschau.some((x: Pruefung) => !x.ok)) throw new Error("Die Vorschau weicht ab — es wird nichts übernommen. Siehe state.vorschau.");
  } else if (Array.isArray(state.vorschau) && state.vorschau.length === 2) {
    pruefungen.push(...state.vorschau);
  } else {
    pruefungen.push({ schritt: "vorschau", feld: "Vorschau-Nachweis", soll: 2, ist: null, ok: false, quelle: "state.vorschau fehlt" });
  }
  // Take-over, then once more: the second answers "already taken over" (v1.2 A1).
  const taken = once("take_over", () => fin("investment-plan", "take_over", { investment_plan_id: pr.id, data: { finance_plan_id: planId, preview: false, lines } }, `z4-${YEAR}-take-over`));
  const again = fin("investment-plan", "take_over", { investment_plan_id: pr.id, data: { finance_plan_id: planId, preview: false, lines } }, `z4-${YEAR}-take-over-again`);
  vergleiche("übernahme", "zweiter Aufruf bereits übernommen", "true", String(again.already_taken_over), "investment-plan take_over");
  const position: Record<string, string> = {};
  for (const line of list(taken, "lines")) {
    const target = Object.entries({ ...pr.items, ...pr.sources }).find(([, id]) => id === line.target_id)?.[0];
    const created = list(line, "positions");
    if (!target || created.length !== 1) throw new Error(`Übernahme ${line.function}: ${created.length} Posten statt 1 — Abbruch.`);
    position[`${target}:${line.function}`] = idOf(created[0], "Posten");
  }
  // Over the open rest: refused with its code, nothing written.
  vergleiche("übernahme", "über dem offenen Rest", "take_over_amount_invalid", refusal(() => fin("investment-plan", "take_over", { investment_plan_id: pr.id, data: {
    finance_plan_id: planId, preview: false, lines: [{ target_type: "INVESTMENT_ITEM", target_id: pr.items.aussen, function: "COST", amount_cents: 900_000 }],
  } }, `z4-${YEAR}-take-over-over`)), "investment-plan take_over");

  once("plan_active", () => {
    const shown = fin("plan-period", "show", { plan_id: planId });
    return shown.status === "ACTIVE" ? "ACTIVE" : fin("plan-period", "update", { plan_id: planId, data: { status: "ACTIVE" } }, `z4-${YEAR}-plan-active`).status ?? "ACTIVE";
  });

  const entries: Record<string, string> = {};
  for (const b of SCENARIO.bookings) {
    entries[b.id] = once(`entry_${b.id}`, () => idOf(fin("entry", "entry_create", { position_id: position[`${b.target}:${b.fn}`], data: {
      description: `${PREFIX} ${b.id}`, booking_date: d(b.md), money_account_id: accountId,
      ...(b.cents > 0 ? { revenue_cents: b.cents } : { expense_cents: -b.cents }),
      receipt_exemption_reason: `${PREFIX} Simulation: Originalbeleg im Ordner ${YEAR}, Blatt ${b.id}.`,
    } }, `z4-${YEAR}-entry-${b.id}`), "Buchung"));
  }
  once(`entry_${SCENARIO.reversal.id}`, () => fin("entry", "reverse", { entry_id: entries[SCENARIO.reversal.of], data: {
    reason: `${PREFIX} Doppelt erfasst`, booking_date: d(SCENARIO.reversal.md),
  } }, `z4-${YEAR}-entry-${SCENARIO.reversal.id}`) && true);

  // The flow at the cut-off and at the early cut-off.
  const flow = fin("investment-plan", "flow", { investment_plan_id: pr.id, as_of: d(SCENARIO.cut_off_md) });
  for (const [k, v] of Object.entries(SOLL.totals)) vergleiche("fluss", `Summe ${k}`, v, flow.totals?.[k], "investment-plan flow");
  for (const item of SCENARIO.items) {
    const row = list(flow, "items").find((r) => r.id === pr.items[item.key]);
    vergleiche("fluss", `${item.key} bezahlt`, SOLL.paid[item.key], row?.paid_cents, "investment-plan flow");
    vergleiche("fluss", `${item.key} Differenz`, SOLL.difference[item.key], row?.difference_cents, "investment-plan flow");
    vergleiche("fluss", `${item.key} offene Rechnungen`, null, row?.open_invoice_cents, "investment-plan flow (A3: null)");
    vergleiche("fluss", `${item.key} Prüfzustand`, item.take_over ? "CLASSIFICATION_OPEN" : "null", row?.review_state ?? "null", "investment-plan flow (A5)");
  }
  for (const source of SCENARIO.sources) {
    const row = list(flow, "sources").find((r) => r.id === pr.sources[source.key]);
    vergleiche("fluss", `${source.key} erhalten`, SOLL.received[source.key], row?.received_cents, "investment-plan flow");
    vergleiche("fluss", `${source.key} gesichert`, null, row?.secured_cents, "investment-plan flow (A4: null)");
    vergleiche("fluss", `${source.key} Anspruch`, "DECISIONS_NOT_TRACKED", row?.claim_state, "investment-plan flow (A4)");
  }
  const loan = list(flow, "sources").find((r) => r.id === pr.sources.darlehen);
  vergleiche("fluss", "Darlehen getilgt", SOLL.loan.repaid_cents, loan?.repaid_cents, "investment-plan flow");
  vergleiche("fluss", "Darlehen Zins", SOLL.loan.interest_cents, loan?.interest_cents, "investment-plan flow");
  vergleiche("fluss", "Darlehen netto erhalten", SOLL.loan.net_received_cents, loan?.net_received_cents, "investment-plan flow");
  const early = fin("investment-plan", "flow", { investment_plan_id: pr.id, as_of: d(SCENARIO.early_md) });
  vergleiche("stichtag", "bezahlt", SOLL.early.paid_cents, early.totals?.paid_cents, "investment-plan flow as_of");
  vergleiche("stichtag", "erhalten", SOLL.early.received_cents, early.totals?.received_cents, "investment-plan flow as_of");
  vergleiche("stichtag", "Stichtag in der Antwort", d(SCENARIO.early_md), dayOf(early.as_of), "investment-plan flow as_of");

  const abweichungen = pruefungen.filter((x) => !x.ok);
  writeFileSync(join(HERE, `bericht-${YEAR}.json`), JSON.stringify({ at: new Date().toISOString(), year: YEAR, plan_id: planId, project_id: pr.id, pruefungen, abweichungen: abweichungen.length }, null, 2));
  for (const x of pruefungen) console.log(`${x.ok ? "✓" : "✗"} ${x.schritt.padEnd(10)} ${x.feld.padEnd(36)} Soll ${String(x.soll).padStart(22)} | Ist ${String(x.ist)}`);
  console.log(`\n${pruefungen.length} Prüfungen, ${abweichungen.length} Abweichungen. Bericht: ${join(HERE, `bericht-${YEAR}.json`)}`);
  if (abweichungen.length > 0) process.exit(1);
}

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    // Without the data set the comparison with it did not run: that is no success (Gegenlesen 81eea5c8, 12).
    const dataset = loadDataset();
    const wrong = checkSoll(dataset ?? undefined);
    for (const w of wrong) console.log(`✗ ${w}`);
    if (!dataset) console.log("✗ Datensatz K21 nicht gefunden (FINANCE_FLOW_DATASET) — der Abgleich mit ihm lief nicht.");
    console.log(wrong.length ? `${wrong.length} Sollwerte passen nicht.` : dataset ? "Sollwerte passen zum Szenario und zum Datensatz K21." : "Sollwerte passen zum Szenario.");
    process.exit(wrong.length || !dataset ? 1 : 0);
  }
  main().catch((error) => { console.error(String(error?.message ?? error)); process.exit(2); });
}
