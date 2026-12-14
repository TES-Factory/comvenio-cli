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
// own money account, so neither simulation sees these bookings. The stand-in years share
// that account, so a year directly after another one starts with its end balance (finanz-fluss
// v1.1a § 1): this run sets its own opening and refuses such a year (finding O-39). The date probe
// over the turn of the year (finance-flow-z2-date-probe.ts) needs exactly such a chain.
//
// Only the Comvenio DEV club 57eb2f95-238c-4f3f-a932-aa8e20959510 — checked before
// the first write. The finance data must be unlocked (comvenio finance key-status).
// Run:
//   COMVENIO_CLI_PROFILE=dev bun run scripts/finance-flow-z2.ts          # run on DEV
//   bun run scripts/finance-flow-z2.ts --check                           # offline
// A repeated run books nothing twice: every write is looked up first (state file,
// then the hub itself).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { brauchtOrt, lokalOrt } from "./lokal-ort";
import { join } from "node:path";

const CLI_DIR = join(import.meta.dir, "..");
const HERE = lokalOrt("finance-flow-z2", "FLUSS_Z2_DIR");
/** Where a run keeps its state, log and report. */
export const runDir = () => HERE;
export const DEV_CLUB = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const PREFIX = "[Fluss Z2]";
const YEAR = Number(process.env.FLUSS_Z2_YEAR ?? 2020);
// Years other runs own: never book there (finding 4 of the review 77e65379..50f10f20).
export const RESERVED_YEARS = [2021, 2022, 2023, 2024, 2025, 2026, 2027, 2030, 2031]; // 2021: finance-flow-z4; 2030/2031: finance-flow-z42
const d = (m: number, day: number) => `${YEAR}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

// ── Scenario ───────────────────────────────────────────────────────────────
export const SCENARIO = {
  opening_cents: 100_000, // bank statement 31.12. of the year before: 1.000,00 €
  expense_planned_cents: 15_000, // budget of the position: 150,00 €
  booking_cents: 10_000, // one expense, booked and paid on the same day: 100,00 €
  bookings: 1, // exactly one booking, no revenue
  revenue_cents: 0,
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

/** What every expected value must be, derived from the scenario alone. */
export function derived(): { before: Record<keyof typeof SOLL.before, number>; after: Record<keyof typeof SOLL.after, number> } {
  const s = SCENARIO;
  const closing = s.opening_cents + s.revenue_cents - s.booking_cents;
  return {
    before: { position_expense_actual: 0, account_revenue: 0, account_expense: 0, account_balance: s.opening_cents },
    after: {
      position_expense_planned: s.expense_planned_cents,
      position_expense_actual: s.booking_cents,
      position_revenue_actual: s.revenue_cents,
      position_remaining: s.expense_planned_cents - s.booking_cents,
      entry_list_count: s.bookings,
      entry_list_expense: s.booking_cents,
      cash_book_opening: s.opening_cents,
      cash_book_rows: s.bookings,
      cash_book_closing: closing,
      account_revenue: s.revenue_cents,
      account_expense: s.booking_cents,
      account_period_end_balance: closing,
      report_opening: s.opening_cents,
      report_income: s.revenue_cents,
      report_expenses: s.booking_cents,
      report_closing: closing,
    },
  };
}

/** Offline: every expected value follows from the scenario (no CLI call). */
export function checkSoll(): string[] {
  const want = derived();
  const wrong: string[] = [];
  for (const phase of ["before", "after"] as const) {
    const soll = SOLL[phase] as Record<string, number>;
    const expected = want[phase] as Record<string, number>;
    for (const key of new Set([...Object.keys(soll), ...Object.keys(expected)])) {
      if (soll[key] !== expected[key]) wrong.push(`${phase}.${key}: Soll ${soll[key]}, aus dem Szenario ${expected[key]}`);
    }
  }
  // The booking lies inside the reported month.
  const [bm, bd] = SCENARIO.booking_date_md;
  const [[fm, fd], [tm, td]] = SCENARIO.report_md;
  const inside = bm * 100 + bd >= fm * 100 + fd && bm * 100 + bd <= tm * 100 + td;
  if (!inside) wrong.push("Buchungstag liegt nicht im Berichtszeitraum");
  return wrong;
}

// ── CLI ────────────────────────────────────────────────────────────────────
let calls = 0;
const TRANSIENT = /\b(AUTH_TEMPORARILY_UNAVAILABLE|RATE_LIMITED)\b/;

/** A stable key per write step: a repeated or parallel run reaches the same write. */
export function stepKey(step: string): string {
  const h = createHash("sha256").update(`${DEV_CLUB}:finance-flow-z2:${YEAR}:${step}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Code, reason and request of a refusal — as JSON (action …) or as the terminal text of finance run. */
export function refusalOf(text: string): { code: string | null; detail: string | null; request: string | null } {
  return {
    code: /"code":\s*"([A-Z_]+)"/.exec(text)?.[1] ?? /^Fehler ([A-Z_]+):/m.exec(text)?.[1] ?? null,
    detail: /"detail":\s*"([a-z_]+)"/.exec(text)?.[1] ?? /^ {2}(?:Grund: )?([a-z]+(?:_[a-z]+)+)$/m.exec(text)?.[1] ?? null,
    request: /"request_id":\s*"([0-9a-f-]+)"/.exec(text)?.[1] ?? /^Anfrage-ID: ([0-9a-f-]+)$/m.exec(text)?.[1] ?? null,
  };
}

export function cli(args: string[]): any {
  let proc: ReturnType<typeof Bun.spawnSync>;
  let out = "";
  let err = "";
  for (let attempt = 1; ; attempt++) {
    calls += 1;
    proc = Bun.spawnSync(["bun", "run", "src/index.ts", ...args], { cwd: CLI_DIR, stdout: "pipe", stderr: "pipe", env: process.env });
    out = (proc.stdout ?? "").toString().trim();
    err = (proc.stderr ?? "").toString().trim();
    // Only the step and its outcome: answers can carry other accounts of the club (finding 10).
    const { code } = refusalOf(err || out);
    // Z4 and Z4.2 import this caller without running Z2, so its folder may not exist yet.
    mkdirSync(brauchtOrt(HERE, "FLUSS_Z2_DIR"), { recursive: true });
    writeFileSync(join(HERE, "log.jsonl"), JSON.stringify({ at: new Date().toISOString(), call: args.slice(0, 4), attempt, exit: proc.exitCode, code }) + "\n", { flag: "a" });
    if (proc.exitCode === 0 || attempt >= 4 || !TRANSIENT.test(err || out)) break;
    Bun.sleepSync(5000 * attempt);
  }
  // Code and request id only: an answer can carry other accounts of the club.
  const { code: errCode, detail, request: reqId } = refusalOf(err || out);
  if (proc.exitCode !== 0) throw new Error(`CLI ${args.slice(0, 4).join(" ")} → exit ${proc.exitCode}, ${errCode ?? "ohne Code"}${detail ? ` (${detail})` : ""}${reqId ? `, Anfrage ${reqId}` : ""}`);
  try { return JSON.parse(out); } catch { throw new Error(`Keine JSON-Antwort von ${args.slice(0, 4).join(" ")}`); }
}
const unwrap = (res: any) => res?.result ?? res?.data ?? res;
export const fin = (area: string, op: string, input: object = {}, key?: string) => {
  // --club: a sign-in changed during the run stops the next call (Gegenlesen 17f70f3, 3).
  const res = cli(["finance", "run", area, op, "--club", DEV_CLUB, "--input", JSON.stringify(input), ...(key ? ["--idempotency-key", stepKey(key)] : [])]);
  if (res.widget === "confirmation" || res.confirmation_required) throw new Error(`${area} ${op}: nur Vorschau`);
  if (res.status && res.status !== "completed") throw new Error(`${area} ${op}: ${JSON.stringify(res).slice(0, 500)}`);
  return unwrap(res);
};
export const act = (id: string, input: object) => unwrap(cli(["action", "call", id, "--input", JSON.stringify(input), "--json"]));
/** A list from an answer — an unknown shape stops the run instead of reading as empty (finding 8). */
export function list(value: any, ...keys: string[]): any[] {
  if (Array.isArray(value)) return value;
  for (const key of keys) if (Array.isArray(value?.[key])) return value[key];
  throw new Error(`Unerwartete Listenantwort (erwartet ${keys.join("/")}, Felder: ${Object.keys(value ?? {}).join(", ").slice(0, 120)})`);
}
/** The day of a date or timestamp field, only when it is one: "2020-06-30x" is not. */
export const dayOf = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/.test(value) ? value.slice(0, 10) : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The id of a created or found record; never `true` or undefined in the state. */
export function idOf(value: any, what: string): string {
  const id = value?.id ?? value?.entry_id ?? value?.plan_id ?? value?.position_id ?? value?.report_id ?? value?.account_id;
  if (typeof id !== "string" || !UUID.test(id)) throw new Error(`${what}: keine Kennung in der Antwort`);
  return id;
}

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
type Pruefung = { schritt: string; feld: string; einheit: "cent" | "anzahl" | "text"; soll: number | string; ist: number | string | null; differenz: number | null; quelle: string };
const pruefungen: Pruefung[] = [];
// Counts are compared like amounts but shown as numbers.
const COUNTS = new Set(["Buchungsliste Anzahl", "Kassenbuch Zeilen"]);
/** Only a real number counts: "", false, [] or a numeric string read as missing (finding 8). */
function vergleiche(schritt: string, feld: string, soll: number, ist: unknown, quelle: string): Pruefung {
  const ok = typeof ist === "number" && Number.isFinite(ist);
  const row: Pruefung = { schritt, feld, einheit: COUNTS.has(feld) ? "anzahl" : "cent", soll, ist: ok ? (ist as number) : null, differenz: ok ? (ist as number) - soll : null, quelle };
  pruefungen.push(row);
  return row;
}
/** A field that must equal a text exactly (date, id); differenz 0 or 1. */
function gleich(schritt: string, feld: string, soll: string, ist: unknown, quelle: string): Pruefung {
  const value = typeof ist === "string" ? ist : null;
  const row: Pruefung = { schritt, feld, einheit: "text", soll, ist: value, differenz: value === null ? null : value === soll ? 0 : 1, quelle };
  pruefungen.push(row);
  return row;
}
const euro = (cents: number | null) => (cents === null ? "—" : `${(cents / 100).toFixed(2).replace(".", ",")} €`);
const zeige = (x: Pruefung, value: number | string | null) =>
  x.einheit === "text" ? (value === null ? "—" : String(value).slice(0, 12)) : x.einheit === "anzahl" ? (value === null ? "—" : String(value)) : euro(value as number | null);

// ── Run ────────────────────────────────────────────────────────────────────
const ACCOUNT_NAME = `${PREFIX} Girokonto`;
const POSITION_NAME = `${PREFIX} Reparatur Vereinsheim`;
const PLAN_NOTES = `${PREFIX} Ersatzhaushalt für den Fluss-Nachweis Z2`;

/** Every record this run writes to must be its own — also with a loaded state (finding 4). */
function ownPlan(planId: string): void {
  const p = fin("plan-period", "show", { plan_id: planId });
  if (p.year !== YEAR || p.department_id || !String(p.notes ?? "").startsWith(PREFIX)) {
    throw new Error(`Haushalt ${YEAR} gehört nicht zu diesem Lauf — FLUSS_Z2_YEAR anders setzen. Abbruch.`);
  }
}
const isOwnAccount = (a: any) => a.name === ACCOUNT_NAME && a.kind === "BANK" && !a.archived_at;
function ownAccount(accountId: string): void {
  const hits = list(fin("money-account", "list", { include_archived: true }), "accounts", "items").filter((a) => a.id === accountId);
  if (hits.length !== 1 || !isOwnAccount(hits[0])) throw new Error(`Das Konto ist nicht das aktive Bankkonto „${ACCOUNT_NAME}“ — Abbruch.`);
}

function plan(): string {
  const planId = once("plan", () => {
    const found = list(fin("plan-period", "list"), "plans", "items").filter((p) => p.year === YEAR && !p.department_id);
    if (found.length > 1) throw new Error(`Mehrere Haushalte ${YEAR} — Abbruch.`);
    if (found[0]) {
      const id = idOf(found[0], "Haushalt");
      ownPlan(id); // before it is stored: a foreign plan never enters the state
      return id;
    }
    return idOf(fin("plan-period", "create", { data: { year: YEAR, label: `Fluss Z2 ${YEAR}`, available_capital_cents: 0, notes: PLAN_NOTES } }, "plan"), "Haushalt");
  });
  ownPlan(planId);
  return planId;
}

function account(): string {
  const accountId = once("account", () => {
    const all = list(fin("money-account", "list", { include_archived: true }), "accounts", "items");
    const named = all.filter((a) => a.name === ACCOUNT_NAME);
    // A same-named account of another kind or archived is not ours: stop, never write to it.
    if (named.length > 1 || named.some((a) => !isOwnAccount(a))) throw new Error(`Konto „${ACCOUNT_NAME}“ ist mehrdeutig oder nicht das aktive Bankkonto — Abbruch.`);
    const found = named;
    if (found[0]) return idOf(found[0], "Konto");
    return idOf(fin("money-account", "create", { data: { name: ACCOUNT_NAME, kind: "BANK", iban_last4: "2020" } }, "account"), "Konto");
  });
  ownAccount(accountId);
  return accountId;
}

function reconciliationRow(planId: string, accountId: string): any {
  const rows = list(fin("money-account", "reconciliation", { plan_id: planId }), "accounts").filter((r) => (r.account?.id ?? r.account_id) === accountId);
  if (rows.length !== 1) throw new Error(`Konto ${accountId} steht ${rows.length}-mal im Kontoabgleich des Haushalts ${YEAR}`);
  return rows[0];
}

/** Plans of the club that end the day before or begin the day after the stand-in year. */
export function neighbours(plans: any[], year: number): number[] {
  return plans.filter((p) => !p.department_id && (p.year === year - 1 || p.year === year + 1)).map((p) => p.year).sort();
}

/** Sign-in on the DEV club, compared field by field (finding 3). */
export function assertDevClub(who: any): void {
  if (who?.clubId !== DEV_CLUB || who?.environment !== "dev") {
    throw new Error("Angemeldet ist nicht der Comvenio-DEV-Verein auf DEV — Abbruch.");
  }
}

async function main() {
  if (RESERVED_YEARS.includes(YEAR)) throw new Error(`Das Jahr ${YEAR} gehört einem anderen Lauf — FLUSS_Z2_YEAR anders setzen.`);
  mkdirSync(brauchtOrt(HERE, "FLUSS_Z2_DIR"), { recursive: true });
  state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
  assertDevClub(cli(["whoami", "--json"]));

  // Before the first write: a neighbouring sandbox year would chain the openings (finding O-39).
  const chained = neighbours(list(fin("plan-period", "list"), "plans", "items"), YEAR);
  if (chained.length && !("opening" in state)) throw new Error(`Das Ersatzjahr ${YEAR} grenzt an ${chained.join(", ")}: Der Anfang wird dort abgeleitet, dieser Lauf setzt einen eigenen. FLUSS_Z2_YEAR anders setzen.`);
  const planId = plan();
  const accountId = account();
  once("opening", () => fin("money-account", "opening", { plan_id: planId, account_id: accountId, data: {
    opening_date: d(1, 1), opening_balance_cents: SCENARIO.opening_cents,
    statement_balance_cents: SCENARIO.opening_cents, statement_date: `${YEAR - 1}-12-31`, reason: `${PREFIX} Kontoauszug 31.12.${YEAR - 1}`,
  } }, "opening") && true);

  const positionId = once("position", () => {
    const found = list(fin("plan-period", "positions", { plan_id: planId }), "positions", "items").filter((p) => p.name === POSITION_NAME);
    if (found.length > 1) throw new Error(`Mehrere Posten „${POSITION_NAME}“ — Abbruch.`);
    if (found[0]) return idOf(found[0], "Posten");
    return idOf(fin("plan-period", "position_create", { plan_id: planId, data: {
      name: POSITION_NAME, category: "Instandhaltung", context_type: "GENERAL", recurring: false,
      revenue_planned_cents: 0, expense_planned_cents: SCENARIO.expense_planned_cents,
    } }, "position"), "Posten");
  });
  const shownPosition = act("cai.finance.10.position_show", { position_id: positionId });
  if ((shownPosition.position ?? shownPosition).name !== POSITION_NAME || (shownPosition.position ?? shownPosition).plan_id !== planId) {
    throw new Error(`Posten ${positionId} gehört nicht zu diesem Lauf — Abbruch.`);
  }
  once("plan_active", () => {
    const shown = fin("plan-period", "show", { plan_id: planId });
    if (shown.status === "ACTIVE") return "ACTIVE";
    return fin("plan-period", "update", { plan_id: planId, data: { status: "ACTIVE" } }, "plan_active").status ?? "ACTIVE";
  });

  // Before the booking: nothing spent, the account holds its opening. Kept in the
  // state, so every later report still shows it; a deviation stops the run before
  // anything is booked (finding 5).
  const description = `${PREFIX} Reparatur Eingangstür (Rechnung Schreinerei)`;
  const bookingDate = d(...SCENARIO.booking_date_md);
  const same = (e: any) => e.description === description && dayOf(e.booking_date) === bookingDate && e.expense_cents === SCENARIO.booking_cents;
  const existing = list(act("cai.finance.15.entry_list", { position_id: positionId }), "entries", "items").filter(same);
  if (existing.length > 1) throw new Error(`Die Buchung steht ${existing.length}-mal am Posten — Abbruch.`);
  const booked = "entry" in state || existing.length > 0;
  const validProof = (v: unknown) => Array.isArray(v) && v.length === 4 && v.every((x: any) => x?.differenz === 0 && typeof x?.ist === "number");
  if (!booked) {
    // Not booked yet: always measure afresh — a stored proof never lets a booking through.
    const pos = act("cai.finance.10.position_show", { position_id: positionId });
    const row = reconciliationRow(planId, accountId);
    const vorher = [
      vergleiche("vorher", "Posten Ausgaben-Ist", SOLL.before.position_expense_actual, (pos.position ?? pos).expense_actual_cents, "cai.finance.10.position_show"),
      vergleiche("vorher", "Konto Einnahmen", SOLL.before.account_revenue, row.revenue_cents, "money-account reconciliation"),
      vergleiche("vorher", "Konto Ausgaben", SOLL.before.account_expense, row.expense_cents, "money-account reconciliation"),
      vergleiche("vorher", "Konto Stand", SOLL.before.account_balance, row.computed_balance_cents, "money-account reconciliation"),
    ];
    state.vorher = vorher;
    save();
    if (!validProof(vorher)) throw new Error("Vorher-Prüfung weicht ab oder ist unvollständig — es wird nichts gebucht. Siehe state.vorher.");
  } else if (validProof(state.vorher)) {
    pruefungen.push(...state.vorher);
  } else {
    // A booking without a complete proof before it: the run is incomplete, never green.
    pruefungen.push({ schritt: "vorher", feld: "Vorher-Nachweis", einheit: "anzahl", soll: 4, ist: Array.isArray(state.vorher) ? state.vorher.length : null, differenz: null, quelle: "state.vorher fehlt oder unvollständig" });
  }

  // The booking: one expense, booked and paid on the same day.
  const entryId = once("entry", () => existing[0] ? idOf(existing[0], "Buchung") : idOf(fin("entry", "entry_create", { position_id: positionId, data: {
    description, expense_cents: SCENARIO.booking_cents, booking_date: bookingDate, money_account_id: accountId,
    receipt_exemption_reason: `${PREFIX} Simulation: Originalbeleg im Ordner ${YEAR}, Blatt 1.`,
  } }, "entry"), "Buchung"));

  // After: read everything back through the public actions.
  const a = SOLL.after;
  const pos = act("cai.finance.10.position_show", { position_id: positionId });
  const p = pos.position ?? pos;
  vergleiche("nachher", "Posten Ausgaben-Plan", a.position_expense_planned, p.expense_planned_cents, "cai.finance.10.position_show");
  vergleiche("nachher", "Posten Ausgaben-Ist", a.position_expense_actual, p.expense_actual_cents, "cai.finance.10.position_show");
  vergleiche("nachher", "Posten Einnahmen-Ist", a.position_revenue_actual, p.revenue_actual_cents, "cai.finance.10.position_show");
  // The hub has no field for the rest; it is plan minus actual of the answer above.
  vergleiche("nachher", "Posten Rest (Plan − Ist)", a.position_remaining,
    typeof p.expense_planned_cents === "number" && typeof p.expense_actual_cents === "number" ? p.expense_planned_cents - p.expense_actual_cents : null, "abgeleitet aus position_show");

  // The concrete booking, not only the sums (finding 6).
  const entries = list(act("cai.finance.15.entry_list", { position_id: positionId }), "entries", "items");
  vergleiche("nachher", "Buchungsliste Anzahl", a.entry_list_count, entries.length, "cai.finance.15.entry_list");
  const amounts = entries.map((e) => e.expense_cents ?? 0);
  vergleiche("nachher", "Buchungsliste Ausgaben", a.entry_list_expense, amounts.every((x) => typeof x === "number") ? amounts.reduce((s, x) => s + x, 0) : null, "cai.finance.15.entry_list");
  const entry = entries.find((e) => e.entry_id === entryId);
  gleich("nachher", "Buchung Kennung", entryId, entry?.entry_id, "cai.finance.15.entry_list");
  gleich("nachher", "Buchung Tag", bookingDate, dayOf(entry?.booking_date), "cai.finance.15.entry_list");
  gleich("nachher", "Buchung Text", description, entry?.description, "cai.finance.15.entry_list");
  vergleiche("nachher", "Buchung Ausgabe", SCENARIO.booking_cents, entry?.expense_cents, "cai.finance.15.entry_list");

  const book = fin("money-account", "cash_book", { plan_id: planId, money_account_id: accountId });
  const days = list(book, "days");
  const rows = days.flatMap((day) => list(day, "rows"));
  gleich("nachher", "Kassenbuch Konto", accountId, book.account?.id, "money-account cash_book");
  vergleiche("nachher", "Kassenbuch Anfang", a.cash_book_opening, book.opening_balance_cents, "money-account cash_book");
  vergleiche("nachher", "Kassenbuch Zeilen", a.cash_book_rows, rows.length, "money-account cash_book");
  vergleiche("nachher", "Kassenbuch Endstand", a.cash_book_closing, days.at(-1)?.closing_balance_cents, "money-account cash_book");
  const line = rows.find((r) => r.entry_id === entryId);
  gleich("nachher", "Kassenbuch Zeile Tag", bookingDate, dayOf(line?.booking_date), "money-account cash_book");
  gleich("nachher", "Kassenbuch Zeile Text", description, line?.description, "money-account cash_book");
  gleich("nachher", "Kassenbuch Zeile Posten", positionId, line?.position_id, "money-account cash_book");
  vergleiche("nachher", "Kassenbuch Zeile Ausgabe", SCENARIO.booking_cents, line?.expense_cents, "money-account cash_book");
  vergleiche("nachher", "Kassenbuch Zeile Saldo", a.cash_book_closing, line?.balance_cents, "money-account cash_book");

  const row = reconciliationRow(planId, accountId);
  vergleiche("nachher", "Kontoabgleich Einnahmen", a.account_revenue, row.period_revenue_cents, "money-account reconciliation");
  vergleiche("nachher", "Kontoabgleich Ausgaben", a.account_expense, row.period_expense_cents, "money-account reconciliation");
  vergleiche("nachher", "Kontoabgleich Endstand", a.account_period_end_balance, row.period_end_balance_cents, "money-account reconciliation");

  // The report of exactly this account and month (finding 7).
  const [[fm, fd], [tm, td]] = SCENARIO.report_md;
  const isOurs = (r: any) => String(r.notes ?? "").startsWith(PREFIX) && (r.money_account_id ?? r.account_id) === accountId
    && dayOf(r.period_start) === d(fm, fd) && dayOf(r.period_end) === d(tm, td);
  const reportId = once("report", () => {
    const found = list(fin("cash-report", "list"), "reports", "items").filter(isOurs);
    if (found.length > 1) throw new Error("Mehrere Kassenberichte dieses Laufs — Abbruch.");
    if (found[0]) return idOf(found[0], "Kassenbericht");
    return idOf(fin("cash-report", "create", { data: { period_start: d(fm, fd), period_end: d(tm, td), money_account_id: accountId, notes: `${PREFIX} Kassenbericht Juni ${YEAR}` } }, "report"), "Kassenbericht");
  });
  const report = fin("cash-report", "show", { report_id: reportId });
  const r = report.report ?? report;
  if (!isOurs(r)) throw new Error(`Kassenbericht ${reportId} ist nicht der Juni-Bericht dieses Kontos — Abbruch.`);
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
    const diff = x.differenz === null ? "fehlt" : x.einheit === "text" ? (x.differenz === 0 ? "gleich" : "anders") : zeige(x, x.differenz);
    console.log(`${x.schritt.padEnd(9)} | ${x.feld.padEnd(28)} | ${zeige(x, x.soll).padStart(12)} | ${zeige(x, x.ist).padStart(12)} | ${diff}`);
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
