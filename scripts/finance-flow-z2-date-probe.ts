// Step 4 of the Z2 flow on DEV: the date probe over the turn of the year (contract
// finance-payment-notes-cli v1 § 7; finanz-fluss v1 RF9). One expense is booked on 30.12. of the
// old stand-in year and paid on 05.01. of the next one:
// - the result stays in the old year (booking day), the money moves in the new year (payment day),
//   and the reconciliation of each year explains the difference as timing;
// - the payment day cannot be set over the turn of the year (409 payment_date_crosses_year) — a
//   payment-date note (kind DAY) moves it;
// - the cash book shows exactly this entry once: on 05.01. of the new year, never in the old one.
// Counter-case: a new booking without a money account is refused, nothing is written.
//
// The expected values are literals in cents; --check verifies them offline. They are the CHANGE
// against the state measured before the booking, so the probe stands beside other sandbox entries.
//
// Only the Comvenio DEV club and only the sandbox of finance-flow-z2 (plans whose notes begin with
// "[Fluss Z2]", its own account). The years must be a chain: the new year starts with the derived
// end balance of the old one, and both reconciliations are even before the first write.
// Run:
//   COMVENIO_CLI_PROFILE=dev bun run scripts/finance-flow-z2-date-probe.ts   # run on DEV
//   bun run scripts/finance-flow-z2-date-probe.ts --check                    # offline
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { brauchtOrt } from "./lokal-ort";
import { join } from "node:path";

import { act, assertDevClub, cli, dayOf, DEV_CLUB, fin, idOf, list, RESERVED_YEARS, runDir, stepKey } from "./finance-flow-z2.ts";

const OLD = Number(process.env.FLUSS_Z2_PROBE_YEAR ?? 2019);
const NEW = OLD + 1;
const PREFIX = "[Fluss Z2]";
const ACCOUNT_NAME = `${PREFIX} Girokonto`;
const POSITION_NAME = `${PREFIX} Datumsprobe Jahreswechsel`;
const DESCRIPTION = `${PREFIX} Datumsprobe: Rechnung Dezember, bezahlt im Januar`;
const WITHOUT_ACCOUNT = `${PREFIX} Datumsprobe: Gegenfall ohne Konto`;

export const PROBE = { amount_cents: 8_000, booked: [12, 30] as const, paid: [1, 5] as const };
const ymd = (year: number, [m, d]: readonly [number, number]) => `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const BOOKED = ymd(OLD, PROBE.booked);
const PAID = ymd(NEW, PROBE.paid);

// Change of each year against the state before the booking, by hand (cents; contract § 7, 4–6).
export const SOLL = {
  // Booked, payment day assumed on 30.12.: result and money both in the old year.
  booked: {
    old: { budget_result_cents: -8_000, money_change_cents: -8_000, timing_cents: 0, closing: -8_000 },
    new: { budget_result_cents: 0, money_change_cents: 0, timing_cents: 0 },
  },
  // Noted on 05.01.: the result stays, the money moves.
  noted: {
    old: { budget_result_cents: -8_000, money_change_cents: 0, timing_cents: 8_000, closing: 0 },
    new: { budget_result_cents: 0, money_change_cents: -8_000, timing_cents: -8_000, closing: -8_000 },
  },
} as const;

/** Offline: the expected values follow from the scenario. */
export function checkSoll(): string[] {
  const wrong: string[] = [];
  const a = PROBE.amount_cents;
  const want = {
    booked: { old: { budget_result_cents: -a, money_change_cents: -a, timing_cents: 0, closing: -a }, new: { budget_result_cents: 0, money_change_cents: 0, timing_cents: 0 } },
    noted: { old: { budget_result_cents: -a, money_change_cents: 0, timing_cents: a, closing: 0 }, new: { budget_result_cents: 0, money_change_cents: -a, timing_cents: -a, closing: -a } },
  };
  if (JSON.stringify(SOLL) !== JSON.stringify(want)) wrong.push("SOLL passt nicht zum Betrag der Probe");
  for (const phase of ["booked", "noted"] as const) {
    for (const side of ["old", "new"] as const) {
      const s = SOLL[phase][side];
      // Money = result + timing, for each year (finanz-fluss v1 § 8).
      if (s.money_change_cents !== s.budget_result_cents + s.timing_cents) wrong.push(`${phase}.${side}: Geld ≠ Ergebnis + Zeitkorrektur`);
    }
  }
  if (PAID.slice(0, 4) === BOOKED.slice(0, 4)) wrong.push("Buchungstag und Zahlungstag liegen im selben Jahr");
  return wrong;
}

// ── Checks ─────────────────────────────────────────────────────────────────
interface Check { step: string; field: string; soll: number | string | boolean; ist: unknown; ok: boolean }
const checks: Check[] = [];
function check(step: string, field: string, soll: Check["soll"], ist: unknown): boolean {
  const ok = typeof ist === typeof soll && ist === soll;
  // A value of another type is named by its type only: an answer can carry foreign texts.
  checks.push({ step, field, soll, ist: ok || typeof ist === "number" || typeof ist === "boolean" || (typeof ist === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(ist)) ? ist : `[${ist === null ? "null" : typeof ist}]`, ok });
  return ok;
}
/** Proofs kept from an earlier run count only complete, for this entry, and compared again. */
export function storedProof(stored: unknown, count: number): Check[] | null {
  if (!Array.isArray(stored) || stored.length !== count) return null;
  return stored.every((c: any) => c && typeof c.field === "string" && c.soll !== undefined && c.soll === c.ist) ? stored.map((c: any) => ({ ...c, ok: true })) : null;
}
const PROOFS_BEFORE = 7;
const PROOFS_BOOKED = 22;

// ── State ──────────────────────────────────────────────────────────────────
const DIR = runDir();
const STATE_FILE = join(DIR, `state-probe-${OLD}.json`);
let state: Record<string, any> = {};
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
const key = (step: string) => stepKey(`date-probe:${OLD}:${step}`);

// ── Reading ────────────────────────────────────────────────────────────────
function sandboxPlan(year: number): string {
  const found = list(fin("plan-period", "list"), "plans", "items").filter((p) => p.year === year && !p.department_id);
  if (found.length !== 1) throw new Error(`Haushalt ${year}: ${found.length} gefunden, genau einer nötig — Abbruch.`);
  const id = idOf(found[0], `Haushalt ${year}`);
  const plan = fin("plan-period", "show", { plan_id: id });
  if (plan.year !== year || plan.department_id || !String(plan.notes ?? "").startsWith(PREFIX)) throw new Error(`Haushalt ${year} gehört nicht zur Sandbox — Abbruch.`);
  if (plan.period_start !== `${year}-01-01` || plan.period_end !== `${year}-12-31`) throw new Error(`Haushalt ${year} ist kein Kalenderjahr — Abbruch.`);
  if (plan.status !== "ACTIVE") throw new Error(`Haushalt ${year} ist ${plan.status}, nicht ACTIVE — Abbruch.`);
  return id;
}
function sandboxAccount(): string {
  const named = list(fin("money-account", "list", { include_archived: true }), "accounts", "items").filter((a) => a.name === ACCOUNT_NAME);
  if (named.length !== 1 || named[0].kind !== "BANK" || named[0].archived_at) throw new Error(`Konto „${ACCOUNT_NAME}“ ist nicht das eine aktive Bankkonto — Abbruch.`);
  return idOf(named[0], "Konto");
}
/** The figures of a year the probe measures, and whether the year is even. */
function yearState(planId: string, accountId: string) {
  const r = fin("result", "reconciliation", { plan_id: planId });
  const side = (rows: any) => list(rows ?? []).find((row) => row.money_account_id === accountId);
  const closing = side(r.closing_by_account)?.cents;
  const opening = side(r.opening_by_account)?.opening_effective_cents;
  const figures = { budget_result_cents: r.budget_result_cents, money_change_cents: r.money_change_cents, timing_cents: r.timing_cents, closing, opening };
  for (const [name, value] of Object.entries(figures)) if (typeof value !== "number") throw new Error(`Überleitung: ${name} fehlt — Abbruch.`);
  return { figures: figures as Record<"budget_result_cents" | "money_change_cents" | "timing_cents" | "closing" | "opening", number>, reconciled: r.reconciled, difference: r.difference_cents, identity: r.identity_difference_cents };
}
function bookRows(planId: string, accountId: string, entryId: string): { day: string | null; effective: string | null; net: number | null }[] {
  const book = fin("money-account", "cash_book", { plan_id: planId, money_account_id: accountId });
  if (book.account?.id !== accountId) throw new Error("Kassenbuch eines anderen Kontos — Abbruch.");
  return list(book, "days").flatMap((day) => [...list(day, "rows"), ...list(day, "account_rows")].filter((row) => row.entry_id === entryId).map((row) => ({
    day: dayOf(day.date), effective: dayOf(row.effective_payment_date), net: typeof row.revenue_cents === "number" && typeof row.expense_cents === "number" ? row.revenue_cents - row.expense_cents : null,
  })));
}
function entriesOf(positionId: string): any[] {
  const answer = act("cai.finance.15.entry_list", { position_id: positionId });
  if (answer?.truncated === true) throw new Error("Die Buchungsliste ist gekürzt — Abbruch.");
  return list(answer, "entries", "items");
}
const idsOf = (rows: any[]) => rows.map((row) => idOf(row, "Buchung")).sort().join(" ");
const payment = (entryId: string) => fin("payment-date", "show", { entry_id: entryId });

// ── Writing with an explicit confirmation ──────────────────────────────────
/** finance run ends with the preview of a critical step; the probe confirms it like a person would. */
function confirmed(area: string, op: string, input: object, step: string): any {
  const shown = cli(["finance", "run", area, op, "--club", DEV_CLUB, "--input", JSON.stringify(input), "--idempotency-key", key(step)]);
  const command = /--preview-id (\S+) --confirmation-token=(\S+) --idempotency-key (\S+)/.exec(String(shown.next_step ?? ""));
  if (!command) throw new Error(`${area} ${op}: keine Vorschau mit Bestätigungsbefehl — Abbruch.`);
  const answer = cli(["action", "confirm", "--preview-id", command[1]!, `--confirmation-token=${command[2]}`, "--idempotency-key", command[3]!, "--json"]);
  return answer?.result ?? answer?.data ?? answer;
}

async function main() {
  if ([OLD, NEW].some((year) => RESERVED_YEARS.includes(year))) throw new Error(`Die Jahre ${OLD}/${NEW} gehören einem anderen Lauf — Abbruch.`);
  if (process.env.FLUSS_Z2_YEAR !== undefined) throw new Error("FLUSS_Z2_YEAR gehört zum anderen Lauf und änderte die Schlüssel dieses Laufs — bitte entfernen.");
  const wrong = checkSoll();
  if (wrong.length) throw new Error(wrong.join("; "));
  mkdirSync(brauchtOrt(DIR, "FLUSS_Z2_DIR"), { recursive: true });
  state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
  report("läuft"); // an aborted run never leaves an older green report behind
  assertDevClub(cli(["whoami", "--json"]));

  const oldPlan = sandboxPlan(OLD);
  const newPlan = sandboxPlan(NEW);
  const accountId = sandboxAccount();
  // The new year starts with the derived end of the old one, and no later plan follows that the
  // probe would carry its money into.
  if (fin("money-account", "cash_book", { plan_id: newPlan, money_account_id: accountId }).opening_derived !== true) throw new Error(`Der Anfang ${NEW} ist nicht abgeleitet — Abbruch.`);
  if (list(fin("plan-period", "list"), "plans", "items").some((p) => !p.department_id && p.year === NEW + 1)) throw new Error(`Auf ${NEW} folgt ein weiterer Haushalt — die Probe würde dort den Anfang ändern. Abbruch.`);
  const positions = list(fin("plan-period", "positions", { plan_id: oldPlan }), "positions", "items").filter((p) => p.name === POSITION_NAME);
  if (positions.length > 1) throw new Error(`Mehrere Posten „${POSITION_NAME}“ — Abbruch.`);

  // Before the first write: a chain of two even years, kept for every later comparison.
  const existing = positions[0] ? entriesOf(idOf(positions[0], "Posten")).filter((e) => e.description === DESCRIPTION) : [];
  if (existing.length > 1) throw new Error(`Die Probebuchung steht ${existing.length}-mal am Posten — Abbruch.`);
  if (state.entry_id && existing[0] && idOf(existing[0], "Buchung") !== state.entry_id) throw new Error("Am Posten steht eine andere Probebuchung als im state — Abbruch.");
  if (state.entry_id && existing.length === 0) throw new Error("Die Probebuchung aus dem state ist am Posten nicht zu finden — Abbruch, es wird nicht neu gebucht.");
  if (existing[0] && (dayOf(existing[0].booking_date) !== BOOKED || existing[0].expense_cents !== PROBE.amount_cents)) throw new Error("Die Probebuchung hat einen anderen Tag oder Betrag — Abbruch.");
  if (existing.length === 0) {
    const before = { old: yearState(oldPlan, accountId), new: yearState(newPlan, accountId) };
    for (const side of ["old", "new"] as const) {
      const year = side === "old" ? OLD : NEW;
      check("vorher", `${year} abgestimmt`, true, before[side].reconciled);
      check("vorher", `${year} Differenz`, 0, before[side].difference);
      check("vorher", `${year} Identitätsdifferenz`, 0, before[side].identity);
    }
    check("vorher", `Anfang ${NEW} = Ende ${OLD}`, before.old.figures.closing, before.new.figures.opening);
    if (checks.length !== PROOFS_BEFORE || checks.some((c) => !c.ok)) { report("abgebrochen"); throw new Error("Die Voraussetzung ist nicht erfüllt — es wird nichts gebucht."); }
    state = { before, checks_before: [...checks] };
    save();
  } else {
    const proof = storedProof(state.checks_before, PROOFS_BEFORE);
    if (!state.before || !proof) throw new Error("Die Probebuchung besteht, aber der Nachweis davor fehlt oder ist unvollständig (state) — kein Nachweis möglich.");
    checks.push(...proof);
  }

  const compare = (step: string, soll: { old: Record<string, number>; new: Record<string, number> }) => {
    for (const side of ["old", "new"] as const) {
      const year = side === "old" ? OLD : NEW;
      const now = yearState(side === "old" ? oldPlan : newPlan, accountId);
      const base = state.before[side].figures;
      for (const [field, value] of Object.entries(soll[side])) check(step, `${year} ${field}`, value, (now.figures as Record<string, number>)[field]! - base[field]);
      check(step, `${year} abgestimmt`, true, now.reconciled);
      check(step, `${year} Differenz`, 0, now.difference);
      check(step, `${year} Identitätsdifferenz`, 0, now.identity);
    }
  };

  const positionId = positions[0] ? idOf(positions[0], "Posten") : idOf(fin("plan-period", "position_create", { plan_id: oldPlan, data: {
    name: POSITION_NAME, category: "Instandhaltung", context_type: "GENERAL", recurring: false, revenue_planned_cents: 0, expense_planned_cents: PROBE.amount_cents,
  } }, `probe:${OLD}:position`), "Posten");
  const entryId = existing[0] ? idOf(existing[0], "Buchung") : idOf(fin("entry", "entry_create", { position_id: positionId, data: {
    description: DESCRIPTION, expense_cents: PROBE.amount_cents, booking_date: BOOKED, money_account_id: accountId,
    receipt_exemption_reason: `${PREFIX} Simulation: Originalbeleg im Ordner ${OLD}, Datumsprobe.`,
  } }, `probe:${OLD}:entry`), "Buchung");
  state.entry_id = entryId;
  save();

  let seen = payment(entryId);
  if (!seen.head) {
    // 1. Booked: the payment day is assumed on the booking day.
    check("gebucht", "Zahlungstag", BOOKED, seen.payment_date);
    check("gebucht", "Herkunft", "ASSUMED", seen.payment_date_origin);
    compare("gebucht", SOLL.booked);
    const there = bookRows(oldPlan, accountId, entryId);
    check("gebucht", `Kassenbuch ${OLD} Zeilen`, 1, there.length);
    check("gebucht", `Kassenbuch ${OLD} Tag`, BOOKED, there[0]?.day);
    check("gebucht", `Kassenbuch ${NEW} Zeilen`, 0, bookRows(newPlan, accountId, entryId).length);

    if (checks.some((c) => !c.ok)) { report("abgebrochen"); throw new Error("Abweichung nach der Buchung — es wird nichts weiter geschrieben."); }

    // 2. set over the turn of the year is refused; the entry stays as it was.
    let refusal = "keine Ablehnung";
    try { confirmed("payment-date", "set", { entry_id: entryId, payment_date: PAID }, "set"); } catch (error) { refusal = /\(([a-z_]+)\)/.exec(String((error as Error).message))?.[1] ?? String((error as Error).message).slice(0, 120); }
    check("set abgelehnt", "Grund", "payment_date_crosses_year", refusal);
    seen = payment(entryId);
    check("set abgelehnt", "Zahlungstag", BOOKED, seen.payment_date);
    check("set abgelehnt", "Herkunft", "ASSUMED", seen.payment_date_origin);
    check("set abgelehnt", "Kopf der Kette", true, seen.head === null);
    state.checks_booked = checks.filter((c) => c.step === "gebucht" || c.step === "set abgelehnt");
    save();
    // A note is never deleted: only over a proven state.
    if (state.checks_booked.length !== PROOFS_BOOKED || checks.some((c) => !c.ok)) { report("abgebrochen"); throw new Error("Abweichung vor dem Vermerk — es wird kein Vermerk geschrieben."); }

    // 3. The note moves the payment day.
    confirmed("payment-date", "note", { entry_id: entryId, kind: "DAY", payment_date: PAID, reason: `${PREFIX} Simulation: Kontoauszug vom ${PAID}` }, "note");
    seen = payment(entryId);
  } else {
    const proof = storedProof(state.checks_booked, PROOFS_BOOKED);
    if (proof) checks.push(...proof);
    else check("gebucht", "Nachweis vor dem Vermerk", "vollständig", "fehlt");
  }

  check("Vermerk", "Art", "DAY", seen.head?.kind);
  check("Vermerk", "Glied", 1, seen.head?.chain_no);
  check("Vermerk", "Tag", PAID, seen.head?.payment_date);
  check("Vermerk", "Buchungstag unverändert", BOOKED, seen.booking_date);
  // The note stands beside the entry: its own day and origin stay as they were recorded.
  check("Vermerk", "gespeicherter Tag unverändert", BOOKED, seen.payment_date);
  check("Vermerk", "Herkunft unverändert", "ASSUMED", seen.payment_date_origin);
  // 4–6, 8. Result in the old year, money in the new one, timing explains both.
  compare("Vermerk", SOLL.noted);
  // 7. The cash book follows the same entry.
  check("Vermerk", `Kassenbuch ${OLD} Zeilen`, 0, bookRows(oldPlan, accountId, entryId).length);
  const paid = bookRows(newPlan, accountId, entryId);
  check("Vermerk", `Kassenbuch ${NEW} Zeilen`, 1, paid.length);
  check("Vermerk", `Kassenbuch ${NEW} Tag`, PAID, paid[0]?.day);
  check("Vermerk", `Kassenbuch ${NEW} wirksamer Tag`, PAID, paid[0]?.effective);
  check("Vermerk", `Kassenbuch ${NEW} Betrag`, -PROBE.amount_cents, paid[0]?.net);

  // Counter-case 1: a new booking without a money account is refused, nothing is written.
  const ids = idsOf(entriesOf(positionId));
  if (entriesOf(positionId).some((e) => e.description === WITHOUT_ACCOUNT)) { check("ohne Konto", "keine frühere Gegenbuchung", true, false); report("abgebrochen"); process.exit(1); }
  let refused = "keine Ablehnung";
  try {
    fin("entry", "entry_create", { position_id: positionId, data: { description: WITHOUT_ACCOUNT, expense_cents: 5_000, booking_date: BOOKED, receipt_exemption_reason: `${PREFIX} Simulation: Gegenfall ohne Konto.` } }, `probe:${OLD}:no-account`);
  } catch (error) { refused = /\(([a-z_]+)\)/.exec(String((error as Error).message))?.[1] ?? String((error as Error).message).slice(0, 120); }
  check("ohne Konto", "Grund", "money_account_required", refused);
  check("ohne Konto", "Buchungen unverändert", true, idsOf(entriesOf(positionId)) === ids);

  if (report("abgeschlossen") > 0) process.exit(1);
}

function report(status: "läuft" | "abgebrochen" | "abgeschlossen"): number {
  const failed = checks.filter((c) => !c.ok).length;
  writeFileSync(join(DIR, `bericht-probe-${OLD}.json`), JSON.stringify({ at: new Date().toISOString(), status, years: [OLD, NEW], entry_id: state.entry_id ?? null, checks, abweichungen: failed, nicht_ausgefuehrt: NOT_RUN }, null, 2));
  if (status === "läuft") return failed;
  for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.step.padEnd(13)} | ${c.field.padEnd(30)} | Soll ${String(c.soll).padStart(26)} | Ist ${String(c.ist)}`);
  for (const line of NOT_RUN) console.log(`○ nicht ausgeführt: ${line}`);
  console.log(`\n${checks.length} Prüfungen, ${failed} Abweichungen, ${NOT_RUN.length} nicht ausgeführt.`);
  return failed;
}
// Contract § 7, counter-case 2 — named, never counted as passed.
const NOT_RUN = ["Alt-Ausgabe ohne Konto (+5.000 Cent Differenz): Die Sandbox hat keinen Knoten ohne nutzbares Geldkonto."];

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const wrong = checkSoll();
    for (const w of wrong) console.log(`✗ ${w}`);
    console.log(wrong.length ? `${wrong.length} Sollwerte passen nicht.` : "Sollwerte passen zum Szenario.");
    process.exit(wrong.length ? 1 : 0);
  }
  main().catch((error) => { if (existsSync(DIR)) report("abgebrochen"); console.error(String(error?.message ?? error)); process.exit(2); });
}
