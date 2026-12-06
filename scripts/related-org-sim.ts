// Related organisation (feature 2026-12-06-verbundene-organisation): a sports club passes money on to its own,
// legally separate youth support association (Förderverein) and wants to see that association's budget.
// CLI only (comvenio finance run …), DEV only, standard club 57eb2f95-238c-4f3f-a932-aa8e20959510 in the role
// of the sports club (SV). The support association is NOT simulated: the DEV login is bound to exactly one club
// (club chosen in the OAuth consent, `login --club` is not allowed) and the CLI has no action to create a club.
//
// The run plays the SV side only:
//   1. stand-in budget SANDBOX_YEAR (default 2021; 2022 belongs to the finance-flow simulation, 2023–2026 are
//      closed, 2027 belongs to another test) with the position „Mittelweitergabe an Jugendförderverein“ 10.000 €
//   2. four quarterly transfers of 2.500 € booked on it
//   3. probes what is missing: link a position to another organisation, name the recipient on a booking,
//      read data of another club
//   4. the only workaround today — typing the association's plan into the SV's own budget — and what it does
//      to the SV's totals and spheres
// Every observation lands in SIM_DIR/bericht.json; ids in SIM_DIR/state.json, a rerun skips finished write steps.
// About 25 CLI calls on a first run, about 12 on a rerun.
//
//   COMVENIO_CLI_PROFILE=dev bun run scripts/related-org-sim.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CLI_DIR = join(import.meta.dir, "..");
const HERE = process.env.SIM_DIR ?? join(import.meta.dir, "related-org-sim");
mkdirSync(HERE, { recursive: true });
if (!existsSync(join(HERE, ".gitignore"))) writeFileSync(join(HERE, ".gitignore"), "state.json\nlog.jsonl\nbericht.json\n");
const STATE_FILE = join(HERE, "state.json");
const LOG_FILE = join(HERE, "log.jsonl");
const REPORT_FILE = join(HERE, "bericht.json");
const state: Record<string, any> = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

const DEV_CLUB = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const SANDBOX_YEAR = Number(process.env.SANDBOX_YEAR ?? 2021);
const PREFIX = "[Verbund]";
// A syntactically valid id that belongs to no club we may touch; used only to show that the CLI refuses it.
const FOREIGN_CLUB = "11111111-1111-4111-8111-111111111111";

// ── CLI plumbing (as in finance-flow-sim.ts) ──────────────────────────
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
function fin(area: string, op: string, input: object = {}): any {
  const raw = run(finArgs(area, op, input));
  if (raw.exit !== 0 || !raw.json) throw new Error(`${area} ${op} → exit ${raw.exit}: ${(raw.err || raw.out).slice(0, 800)}`);
  if (raw.json.status && raw.json.status !== "completed") throw new Error(`${area} ${op}: ${JSON.stringify(raw.json).slice(0, 600)}`);
  return raw.json.result ?? raw.json;
}
/** A call whose refusal is itself the finding: never throws. */
function probeRaw(args: string[]): { ok: boolean; answer: string; json: any } {
  const raw = run(args);
  const ok = raw.exit === 0 && (raw.json?.status === undefined || raw.json?.status === "completed");
  return { ok, answer: (ok ? JSON.stringify(raw.json?.result ?? raw.json) : raw.err || raw.out).slice(0, 700), json: raw.json };
}
const probe = (area: string, op: string, input: object) => probeRaw(finArgs(area, op, input));
async function step<T>(key: string, fn: () => T): Promise<T> {
  if (key in state) return state[key];
  const value = fn();
  state[key] = value;
  save();
  console.log(`✓ ${key}`);
  return value;
}

// ── Report ──────────────────────────────────────────────────────────────
type Befund = { nr: string; art: "geht" | "fehlt" | "abweichung" | "grenze"; text: string; aufruf: string; antwort: string };
const befunde: Befund[] = [];
const notiere = (b: Befund) => { befunde.push(b); console.log(`  [${b.art}] ${b.nr}: ${b.text}`); };
const eur = (cents: number | null | undefined) => cents == null ? "—" : `${(cents / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const call = (area: string, op: string, input: object) => `finance run ${area} ${op} --input '${JSON.stringify(input)}'`;
const pick = (o: any, keys: string[]) => Object.fromEntries(keys.map((k) => [k, o?.[k]]));
const DASH_KEYS = ["revenue_planned_cents", "expense_planned_cents", "result_planned_cents", "revenue_actual_cents", "expense_actual_cents", "result_actual_cents"];

// ── Scenario: SV passes 10.000 € a year to its Jugendförderverein ─────
// The association's own plan (what the SV would like to see, aggregated): 20.000 € available.
const FV_PLAN = {
  quellen: [
    { name: "Zuwendung SV Motzing (Mittelweitergabe)", revenue_planned_cents: 1_000_000 },
    { name: "Mitgliedsbeiträge Förderverein", revenue_planned_cents: 600_000 },
    { name: "Spenden und Sponsoren Jugend", revenue_planned_cents: 400_000 },
  ],
  verwendung: [
    { name: "Übungsleiter Jugend", expense_planned_cents: 900_000 },
    { name: "Trainingslager und Turniere", expense_planned_cents: 500_000 },
    { name: "Ausrüstung und Bälle", expense_planned_cents: 400_000 },
    { name: "Rücklage Jugendbus", expense_planned_cents: 200_000 },
  ],
};
const TRANSFERS = [
  { key: "q1", date: "03-31", text: "Mittelweitergabe Jugendförderverein Q1" },
  { key: "q2", date: "06-30", text: "Mittelweitergabe Jugendförderverein Q2" },
  { key: "q3", date: "09-30", text: "Mittelweitergabe Jugendförderverein Q3" },
  { key: "q4", date: "12-15", text: "Mittelweitergabe Jugendförderverein Q4" },
];

async function main() {
  // Club restriction: DEV and the standard club only.
  if (process.env.COMVENIO_CLI_PROFILE !== "dev") throw new Error("Nur mit COMVENIO_CLI_PROFILE=dev — Abbruch.");
  const who = run(["whoami", "--json"]).json;
  if (who?.clubId !== DEV_CLUB || who?.environment !== "dev") throw new Error(`Angemeldet ist ${who?.clubId ?? "unbekannt"} (${who?.environment ?? "?"}) — nur ${DEV_CLUB} auf DEV. Abbruch.`);
  notiere({ nr: "V1", art: "grenze", text: `Die Anmeldung ist an genau einen Verein gebunden (${who.clubId}); der Verein wird im OAuth-Consent gewählt, \`login --club\` ist nicht zulässig. Einen zweiten Verein (Förderverein) kann diese Sitzung nicht bedienen, ohne die Anmeldung zu wechseln, und das CLI hat keine Action, die einen Verein anlegt.`, aufruf: "whoami --json", antwort: JSON.stringify({ clubId: who.clubId, environment: who.environment, scopes: (who.scopes ?? []).filter((s: string) => s.startsWith("finance") || s.startsWith("club")) }) });

  // ── 1. Stand-in budget with the transfer position ────────────────────
  const plans: any[] = fin("plan-period", "list");
  const plan: string = await step(`plan_${SANDBOX_YEAR}`, () => {
    const found = plans.find((p) => p.year === SANDBOX_YEAR && !p.department_id);
    if (found) return found.id;
    return fin("plan-period", "create", { data: { year: SANDBOX_YEAR, label: `Verbund ${SANDBOX_YEAR}`, available_capital_cents: 0, notes: `${PREFIX} Ersatzhaushalt für die Simulation „verbundene Organisation“ (SV-Seite)` } }).id;
  });
  const posMw: string = await step("pos_mittelweitergabe", () => fin("plan-period", "position_create", { plan_id: plan, data: {
    name: "Mittelweitergabe an Jugendförderverein", category: "Mittelweitergabe", position_number: 800, recurring: true,
    expense_planned_cents: 1_000_000, tax_sphere: "IDEELL", context_type: "GENERAL",
    comment: `${PREFIX} § 58 Nr. 1 AO: Empfänger Jugendförderverein (eigener Verein), Zweck Jugendarbeit`,
  } }).id);
  await step("plan_active", () => fin("plan-period", "update", { plan_id: plan, data: { status: "ACTIVE" } }).status);

  // ── 2. Probes: where would the link to the association live? ─────────
  {
    const input = { position_id: posMw, target_type: "CLUB", target_id: FOREIGN_CLUB };
    const r = probe("entry", "position_link_set", input);
    notiere({ nr: "V2", art: r.ok ? "geht" : "fehlt", text: `Posten mit einer anderen Organisation verknüpfen (target_type CLUB): ${r.ok ? "angenommen" : "abgewiesen"}. Verknüpfungsziele sind nur EVENT, EVENT_SERIES, BOOKING_OBJECT, ROOM, BUILDING.`, aufruf: call("entry", "position_link_set", input), antwort: r.answer });
  }
  {
    const r = probeRaw(["finance", "run", "plan-period", "list", "--input", "{}", "--club", FOREIGN_CLUB]);
    notiere({ nr: "V3", art: r.ok ? "abweichung" : "grenze", text: `Daten eines anderen Vereins lesen (--club mit fremder Kennung): ${r.ok ? "ANGENOMMEN – Mandantengrenze prüfen!" : "abgewiesen"}. Die Mandantengrenze hält; eine freigegebene Sicht auf den Plan des Fördervereins gibt es nicht.`, aufruf: `finance run plan-period list --input '{}' --club ${FOREIGN_CLUB}`, antwort: r.answer });
  }

  // ── 3. Book the four transfers ───────────────────────────────────────
  const accounts: any[] = fin("money-account", "list");
  const bank = accounts.find((a) => a.kind === "BANK")?.id;
  if (!bank) throw new Error("Kein Bankkonto im Verein — Abbruch.");
  const entryIds: Record<string, string> = {};
  for (const t of TRANSFERS) entryIds[t.key] = await step(`entry_${t.key}`, () => fin("entry", "entry_create", { position_id: posMw, data: {
    description: t.text, booking_date: `${SANDBOX_YEAR}-${t.date}`, expense_cents: 250_000, money_account_id: bank,
    receipt_exemption_reason: `${PREFIX} Simulation: Überweisungsbeleg und Zuwendungsvertrag liegen beim Kassier.`,
  } }).id);
  // Can the booking name its counterpart organisation? Try an extra field on a fifth, probe-only booking input.
  {
    const input = { position_id: posMw, data: { description: `${PREFIX} Probe Gegenpartei`, booking_date: `${SANDBOX_YEAR}-12-31`, expense_cents: 1, money_account_id: bank, counterparty_club_id: FOREIGN_CLUB, receipt_exemption_reason: `${PREFIX} Probe, wird sofort storniert.` } };
    const r = state.entry_probe ? { ok: true, answer: "(aus state.json)", json: { result: { id: state.entry_probe } } } : probe("entry", "entry_create", input);
    const id = r.json?.result?.id;
    if (r.ok && id && !state.entry_probe) { state.entry_probe = id; save(); }
    let stored = "—";
    if (id) {
      const shown = probe("detail", "entry", { entry_id: id });
      stored = shown.ok ? (shown.answer.includes("counterparty_club_id") ? "gespeichert" : "still verworfen") : `Abruf nicht möglich: ${shown.answer.slice(0, 120)}`;
      if (!state.entry_probe_reversed) {
        const rev = probe("entry", "reverse", { entry_id: id, data: { reason: `${PREFIX} Probe einer Gegenpartei-Angabe, keine echte Zahlung` } });
        state.entry_probe_reversed = rev.ok ? true : rev.answer.slice(0, 200); save();
      }
    }
    notiere({ nr: "V4", art: r.ok ? (stored === "gespeichert" ? "geht" : "fehlt") : "fehlt", text: `Empfänger einer Buchung als Organisation angeben (Feld counterparty_club_id): ${r.ok ? `Buchung angenommen, Feld ${stored}` : "abgewiesen"}. Eine Buchung kennt keine Gegenpartei; der Empfänger steht nur im Freitext. Ein Abgleich gegen den Eingang beim Förderverein hat keinen Schlüssel. Probe-Buchung (0,01 €) storniert: ${state.entry_probe_reversed === true ? "ja" : String(state.entry_probe_reversed ?? "—")}.`, aufruf: call("entry", "entry_create", input), antwort: r.answer });
  }

  // ── 4. What the SV sees today ────────────────────────────────────────
  const dash0 = fin("plan-period", "dashboard", { year: SANDBOX_YEAR });
  const sph0 = fin("plan-period", "sphere_report", { plan_id: plan });
  state.dash_before_workaround = state.dash_before_workaround ?? pick(dash0, DASH_KEYS); save();
  notiere({ nr: "V5", art: "geht", text: `Die Mittelweitergabe ist im SV-Haushalt ein gewöhnlicher Ausgabeposten: Plan ${eur(dash0.expense_planned_cents)}, Ist nach vier Überweisungen ${eur(dash0.expense_actual_cents)}, Sphäre ideell. Was der Förderverein damit macht und was er insgesamt hat, steht nirgends.`, aufruf: call("plan-period", "dashboard", { year: SANDBOX_YEAR }), antwort: JSON.stringify(pick(dash0, DASH_KEYS)) });
  notiere({ nr: "V6", art: "fehlt", text: "Der Sphärenbericht führt die Weitergabe als ideelle Ausgabe; eine eigene Art „Mittelweitergabe § 58 Nr. 1 AO“ (Empfänger, Zweck, Verwendungsnachweis erhalten ja/nein) gibt es nicht.", aufruf: call("plan-period", "sphere_report", { plan_id: plan }), antwort: JSON.stringify(sph0).slice(0, 700) });

  // ── 5. The only workaround today: type the association's plan into the SV's own book ──
  const wa: Record<string, string> = {};
  for (const [i, q] of FV_PLAN.quellen.entries()) wa[`q${i}`] = await step(`wa_q${i}`, () => fin("plan-period", "position_create", { plan_id: plan, data: {
    ...q, name: `FV: ${q.name}`, category: "Externe Planung (Workaround)", position_number: 810 + i, recurring: false, tax_sphere: "IDEELL", context_type: "GENERAL",
    comment: `${PREFIX} Workaround: Plan des Fördervereins im eigenen Buch abgetippt`,
  } }).id);
  for (const [i, v] of FV_PLAN.verwendung.entries()) wa[`v${i}`] = await step(`wa_v${i}`, () => fin("plan-period", "position_create", { plan_id: plan, data: {
    ...v, name: `FV: ${v.name}`, category: "Externe Planung (Workaround)", position_number: 820 + i, recurring: false, tax_sphere: "IDEELL", context_type: "GENERAL",
    comment: `${PREFIX} Workaround: Plan des Fördervereins im eigenen Buch abgetippt`,
  } }).id);
  const dash1 = fin("plan-period", "dashboard", { year: SANDBOX_YEAR });
  const before = state.dash_before_workaround;
  notiere({ nr: "V7", art: "abweichung", text: `Workaround „Plan des Fördervereins im SV-Buch abtippen“: Einnahmen Plan ${eur(before.revenue_planned_cents)} → ${eur(dash1.revenue_planned_cents)}, Ausgaben Plan ${eur(before.expense_planned_cents)} → ${eur(dash1.expense_planned_cents)}. Die 10.000 € des SV zählen doppelt (als eigene Ausgabe und als „FV: Zuwendung SV“-Einnahme), die fremden Beiträge und Spenden stehen als SV-Einnahmen in der ideellen Sphäre. Das ist genau die Vermischung zweier Bücher, die das Feature ausschließt.`, aufruf: call("plan-period", "dashboard", { year: SANDBOX_YEAR }), antwort: JSON.stringify({ vorher: before, nachher: pick(dash1, DASH_KEYS) }) });
  // The workaround positions stay in the stand-in budget, marked with PREFIX and their own category, so a rerun
  // shows the same picture. The SV's own figures are in state.dash_before_workaround.
  const dash2 = dash1;

  // ── 6. Department transfers: the closest two-sided pattern inside one club ──
  {
    const r = probe("transfer", "list", {});
    const n = r.ok ? (JSON.parse(r.answer.length < 700 ? r.answer : "[]") as any[]).length : null;
    notiere({ nr: "V8", art: "grenze", text: `Der nächste vorhandene Baustein ist die Umbuchung zwischen Abteilungen (anlegen → bestätigen/ablehnen → stornieren, zwei verknüpfte Buchungen). Er wirkt nur innerhalb eines Vereins: Ziel ist eine Abteilung desselben Vereins (finance-service app/models/department_transfer.py). Liste im Verein: ${r.ok ? `${n ?? "mehr als eine Seite"} Umbuchungen` : "nicht abrufbar"}.`, aufruf: call("transfer", "list", {}), antwort: r.answer });
  }

  writeFileSync(REPORT_FILE, JSON.stringify({ at: new Date().toISOString(), sandbox_year: SANDBOX_YEAR, plan_id: plan, position_mittelweitergabe: posMw, entries: entryIds, workaround_positions: wa, fv_plan_soll: FV_PLAN, dashboard_end: pick(dash2, DASH_KEYS), cli_calls: calls, befunde }, null, 2));
  console.log(`\n${befunde.length} Befunde, ${calls} CLI-Aufrufe → ${REPORT_FILE}`);
}

main().catch((err) => { console.error(String(err?.message ?? err)); process.exit(1); });
