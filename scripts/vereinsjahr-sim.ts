// Club-year simulation 2023–2025 on DEV — a whole club working through its years,
// CLI only. Tom 2026-12-05: "erfinde einen Verein, der einfach wirklich das Jahr
// arbeitet" — members, sponsors, general assembly, summer festival with areas,
// programme, tasks and shopping list, club championship, work day, Christmas party,
// and the books with quarterly cash reports, four-eyes approvals by a second
// person (DEV persona) and the year-end close.
//
// The club is partly entitled to deduct input VAT (Tom 2026-12-05). The finance
// hub books gross amounts only; this script keeps a VAT shadow ledger next to
// every booking, so the report shows what an advance VAT return would need and
// what the hub cannot deliver yet.
//
// Only the Comvenio DEV club 57eb2f95-238c-4f3f-a932-aa8e20959510 — checked
// before the first write. Run:
//   COMVENIO_CLI_PROFILE=dev VEREIN_SIM_DIR=<dir> VEREIN_SIM_PRUEFER=<persona.json> \
//     bun run scripts/vereinsjahr-sim.ts [2023 2024 2025]
// VEREIN_SIM_PRUEFER points to the create answer of cai.persona.01.create (client
// id and secret of the second person); it is read, never logged.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CLI_DIR = join(import.meta.dir, "..");
const HERE = process.env.VEREIN_SIM_DIR ?? join(import.meta.dir, "vereinsjahr-sim");
mkdirSync(join(HERE, "berichte"), { recursive: true });
const STATE_FILE = join(HERE, "state.json");
const LOG_FILE = join(HERE, "log.jsonl");
const FINDINGS_FILE = join(HERE, "befunde.jsonl");
const state: Record<string, any> = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

const DEV_CLUB = "57eb2f95-238c-4f3f-a932-aa8e20959510";
const DEPT = {
  verein: "e0145dad-f3ad-49cb-b312-9fb6d49b4fb9",
  sport: "f7aef4ef-55e7-44cd-9a63-28cf756d0761",
  gesellschaft: "b2b611eb-f8b7-4073-a303-f4b5f0d3dcaf",
  fussball: "8448c246-1bc9-4d8a-9dac-354306d4021d",
};
const PREFIX = "[Vereinsjahr]";
const YEARS = (process.argv.slice(2).length ? process.argv.slice(2) : ["2023", "2024", "2025"]).map(Number);
// The club's first simulated year: growth factors count from it, and only it sets its
// opening by hand — later years derive the opening from the closed year before.
const FIRST_YEAR = 2023;

// ── CLI ────────────────────────────────────────────────────────────────────
function pruefEnv(): Record<string, string> {
  const file = process.env.VEREIN_SIM_PRUEFER;
  if (!file) throw new Error("VEREIN_SIM_PRUEFER fehlt — ohne zweite Person keine Freigabe");
  const text = readFileSync(file, "utf8");
  const r = JSON.parse(text.slice(text.indexOf("{"))).result;
  return { COMVENIO_ENV: "dev", COMVENIO_CLIENT_ID: r.client_id, COMVENIO_CLIENT_SECRET: r.client_secret, COMVENIO_CLI_PROFILE: "persona-kassenpruefer" };
}

// Codes that end the call before it reaches the finance-service: repeating
// them cannot book twice. Anything else (UNKNOWN_ERROR too) stops the run.
const TRANSIENT = /\b(AUTH_TEMPORARILY_UNAVAILABLE|RATE_LIMITED)\b/;

function cli(args: string[], as: "kassier" | "pruefer" = "kassier"): any {
  const env = { ...process.env, ...(as === "pruefer" ? pruefEnv() : {}) };
  let proc: ReturnType<typeof Bun.spawnSync>;
  let out = "";
  let err = "";
  for (let attempt = 1; ; attempt++) {
    proc = Bun.spawnSync(["bun", "run", "src/index.ts", ...args], { cwd: CLI_DIR, stdout: "pipe", stderr: "pipe", env });
    out = (proc.stdout ?? "").toString().trim();
    err = (proc.stderr ?? "").toString().trim();
    writeFileSync(LOG_FILE, JSON.stringify({ at: new Date().toISOString(), as, args, attempt, exit: proc.exitCode, out: out.slice(0, 3000), err: err.slice(0, 1500) }) + "\n", { flag: "a" });
    if (proc.exitCode === 0 || attempt >= 6 || !TRANSIENT.test(err || out)) break;
    Bun.sleepSync(5000 * attempt);
  }
  if (proc.exitCode !== 0) throw new Error(`CLI ${args.slice(0, 5).join(" ")} → exit ${proc.exitCode}: ${(err || out).slice(0, 700)}`);
  try { return JSON.parse(out); } catch { throw new Error(`Keine JSON-Antwort: ${out.slice(0, 300)}`); }
}
const unwrap = (res: any) => res?.result ?? res?.data ?? res;
const fin = (area: string, op: string, input: object = {}, as: "kassier" | "pruefer" = "kassier") => {
  const res = cli(["finance", "run", area, op, "--input", JSON.stringify(input)], as);
  if (res.widget === "confirmation" || res.confirmation_required) throw new Error(`${area} ${op}: nur Vorschau`);
  if (res.status && res.status !== "completed") throw new Error(`${area} ${op}: ${JSON.stringify(res).slice(0, 500)}`);
  return unwrap(res);
};
const act = (id: string, input: object, as: "kassier" | "pruefer" = "kassier") => {
  const key = crypto.randomUUID();
  const res = cli(["action", "call", id, "--input", JSON.stringify(input), "--idempotency-key", key, "--json"], as);
  const preview = res?.confirmation ?? res?.data?.preview;
  if (res?.widget === "confirmation" && preview?.preview_id && preview?.confirmation_token) {
    return unwrap(cli(["action", "confirm", id, "--preview-id", preview.preview_id, "--confirmation-token", preview.confirmation_token, "--idempotency-key", preview.idempotency_key ?? key, "--json"], as));
  }
  if (res?.widget === "confirmation") throw new Error(`${id}: nur Vorschau`);
  return unwrap(res);
};

async function step<T>(key: string, fn: () => T): Promise<T> {
  if (key in state) return state[key];
  const value = fn();
  state[key] = value ?? true;
  save();
  console.log(`✓ ${key}`);
  return value;
}
// A step whose failure is a finding about Comvenio, not a reason to stop the year.
// Approvals, close and reports depend on the order of the year: they are tried
// again on every run instead of being marked as failed once.
const RETRY = new Set(["vier-augen", "abschluss", "steuer"]);
async function soft<T>(key: string, bereich: string, fn: () => T): Promise<T | null> {
  if (key in state) return state[key];
  if (`${key}__fehler` in state && !RETRY.has(bereich)) return null;
  try {
    return await step(key, fn);
  } catch (error: any) {
    const befund = { at: new Date().toISOString(), schritt: key, bereich, fehler: String(error.message).slice(0, 600) };
    writeFileSync(FINDINGS_FILE, JSON.stringify(befund) + "\n", { flag: "a" });
    if (!RETRY.has(bereich)) {
      state[`${key}__fehler`] = befund.fehler;
      save();
    }
    console.log(`△ ${key}: ${befund.fehler.slice(0, 160)}`);
    return null;
  }
}

// Seeded random: the same run gives the same amounts.
let seed = 20230101;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const vary = (cents: number, pct = 0.08) => Math.max(100, Math.round(cents * (1 - pct + 2 * pct * rnd()) / 100) * 100);
const d = (y: number, m: number, day: number) => `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
const t = (y: number, m: number, day: number, hh: number, mm = 0) => {
  const summer = m > 3 && m < 11; // close enough for the simulation
  return `${d(y, m, day)}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00${summer ? "+02:00" : "+01:00"}`;
};
const euro = (cents: number) => (cents / 100).toFixed(2).replace(".", ",") + " €";

// ── The club: TSV-Comvenio, a multi-sport club with ~260 members ───────────
// Football (two teams), gymnastics, a club house with a bar (commercial
// operation, VAT), a summer festival and a Christmas party, a shirt sponsor.

// VAT treatment of a position (shadow ledger). rate: output VAT on revenue; vorsteuer:
// share of input VAT that is deductible (1 = fully, 0 = not, 0.25 = mixed use key).
type Ust = { art: "nicht_steuerbar" | "steuerfrei" | "steuerpflichtig"; satz?: number; vorsteuer?: number; note: string };
type Pos = { key: string; name: string; category: string; sphere: string; dept: keyof typeof DEPT; rev?: number; exp?: number; event?: EventKey; account: "bank" | "cash"; ust: Ust };
type EventKey = "jhv" | "arbeitseinsatz" | "sommerfest" | "meisterschaft" | "weihnacht";

// Food served on site: 7 % until 2023 (Corona relief), 19 % 2024–2025, 7 % again from 2026 (§ 12 (2) Nr. 15 UStG).
const speisenSatz = (y: number) => (y <= 2023 || y >= 2026 ? 0.07 : 0.19);

export const POSITIONS: Pos[] = [
  { key: "beitraege", name: "Mitgliedsbeiträge", category: "Mitglieder", sphere: "IDEELL", dept: "verein", rev: 2_650_000, account: "bank", ust: { art: "nicht_steuerbar", note: "echter Mitgliedsbeitrag, kein Leistungsaustausch" } },
  { key: "spenden", name: "Spenden", category: "Mitglieder", sphere: "IDEELL", dept: "verein", rev: 320_000, account: "bank", ust: { art: "nicht_steuerbar", note: "Zuwendung mit Zuwendungsbestätigung" } },
  { key: "zuschuss", name: "Zuschuss Übungsleiter (Landessportbund)", category: "Zuschüsse", sphere: "IDEELL", dept: "sport", rev: 190_000, account: "bank", ust: { art: "nicht_steuerbar", note: "echter Zuschuss" } },
  { key: "uebungsleiter", name: "Übungsleiterpauschalen", category: "Sportbetrieb", sphere: "IDEELL", dept: "sport", exp: 780_000, account: "bank", ust: { art: "nicht_steuerbar", vorsteuer: 0, note: "§ 3 Nr. 26 EStG, je Person bis 3.000 €" } },
  { key: "verband", name: "Verbandsabgaben und Versicherung", category: "Verwaltung", sphere: "IDEELL", dept: "verein", exp: 330_000, account: "bank", ust: { art: "nicht_steuerbar", vorsteuer: 0, note: "Versicherungsteuer, keine Vorsteuer" } },
  { key: "spielbetrieb_ein", name: "Spielbetrieb Eintritt", category: "Sportbetrieb", sphere: "ZWECKBETRIEB", dept: "fussball", rev: 165_000, account: "cash", ust: { art: "steuerpflichtig", satz: 0.07, note: "Zweckbetrieb § 67a AO, ermäßigt § 12 (2) Nr. 8a UStG" } },
  { key: "spielbetrieb_aus", name: "Spielbetrieb Schiedsrichter und Fahrten", category: "Sportbetrieb", sphere: "ZWECKBETRIEB", dept: "fussball", exp: 240_000, account: "bank", ust: { art: "nicht_steuerbar", vorsteuer: 0, note: "Schiedsrichterspesen ohne Umsatzsteuer" } },
  { key: "sommerfest_ein", name: "Sommerfest Einnahmen", category: "Veranstaltungen", sphere: "WIRTSCHAFTLICH", dept: "gesellschaft", rev: 980_000, event: "sommerfest", account: "cash", ust: { art: "steuerpflichtig", satz: 0.19, note: "Getränke 19 %, Speisen vor Ort Satz je Jahr" } },
  { key: "sommerfest_aus", name: "Sommerfest Ausgaben", category: "Veranstaltungen", sphere: "WIRTSCHAFTLICH", dept: "gesellschaft", exp: 560_000, event: "sommerfest", account: "bank", ust: { art: "steuerpflichtig", satz: 0.19, vorsteuer: 1, note: "Wareneinkauf wirtschaftlicher Geschäftsbetrieb, voller Vorsteuerabzug" } },
  { key: "weihnacht_ein", name: "Weihnachtsfeier Eigenanteile", category: "Veranstaltungen", sphere: "IDEELL", dept: "gesellschaft", rev: 70_000, event: "weihnacht", account: "cash", ust: { art: "nicht_steuerbar", note: "Kostenbeteiligung Mitglieder, ideell" } },
  { key: "weihnacht_aus", name: "Weihnachtsfeier Ausgaben", category: "Veranstaltungen", sphere: "IDEELL", dept: "gesellschaft", exp: 210_000, event: "weihnacht", account: "bank", ust: { art: "steuerpflichtig", satz: 0.19, vorsteuer: 0, note: "ideeller Bereich, kein Vorsteuerabzug" } },
  { key: "meisterschaft_ein", name: "Vereinsmeisterschaft Startgelder", category: "Sportbetrieb", sphere: "ZWECKBETRIEB", dept: "sport", rev: 48_000, event: "meisterschaft", account: "cash", ust: { art: "steuerpflichtig", satz: 0.07, note: "sportliche Veranstaltung, ermäßigt" } },
  { key: "meisterschaft_aus", name: "Vereinsmeisterschaft Pokale und Urkunden", category: "Sportbetrieb", sphere: "ZWECKBETRIEB", dept: "sport", exp: 62_000, event: "meisterschaft", account: "bank", ust: { art: "steuerpflichtig", satz: 0.19, vorsteuer: 1, note: "Zweckbetrieb mit steuerpflichtigen Umsätzen" } },
  { key: "sponsoring", name: "Sponsoring Trikotwerbung", category: "Sponsoring", sphere: "WIRTSCHAFTLICH", dept: "fussball", rev: 420_000, account: "bank", ust: { art: "steuerpflichtig", satz: 0.19, note: "aktive Werbeleistung, Regelsatz" } },
  { key: "bande", name: "Bandenwerbung Sportplatz", category: "Sponsoring", sphere: "WIRTSCHAFTLICH", dept: "fussball", rev: 180_000, account: "bank", ust: { art: "steuerpflichtig", satz: 0.19, note: "Werbeleistung, Regelsatz" } },
  { key: "zinsen", name: "Zinsen Tagesgeld", category: "Vermögen", sphere: "VERMOEGENSVERWALTUNG", dept: "verein", rev: 14_000, account: "bank", ust: { art: "nicht_steuerbar", note: "Kapitalertrag" } },
  { key: "vereinsheim", name: "Vereinsheim Energie und Instandhaltung", category: "Vereinsheim", sphere: "IDEELL", dept: "verein", exp: 480_000, account: "bank", ust: { art: "steuerpflichtig", satz: 0.19, vorsteuer: 0.25, note: "gemischte Nutzung, Aufteilungsschlüssel 25 % Schankbetrieb (§ 15 Abs. 4 UStG)" } },
  { key: "verwaltung", name: "Verwaltung und Software", category: "Verwaltung", sphere: "IDEELL", dept: "verein", exp: 96_000, account: "bank", ust: { art: "steuerpflichtig", satz: 0.19, vorsteuer: 0.25, note: "gemischte Nutzung, Aufteilungsschlüssel 25 %" } },
];

const SCHEDULE: Record<string, (y: number) => { date: string; share: number; text: string }[]> = {
  beitraege: (y) => [1, 4, 7, 10].map((m) => ({ date: d(y, m, 15), share: 0.25, text: `Beitragseinzug Q${(m + 2) / 3} ${y} (SEPA)` })),
  spenden: (y) => [3, 6, 11, 12].map((m, i) => ({ date: d(y, m, 8 + i), share: 0.25, text: `Spende Mitglied (Zuwendungsbestätigung ${y}-${String(i + 1).padStart(3, "0")})` })),
  zuschuss: (y) => [{ date: d(y, 9, 20), share: 1, text: `ÜL-Zuschuss Landessportbund ${y}` }],
  uebungsleiter: (y) => Array.from({ length: 12 }, (_, i) => ({ date: d(y, i + 1, 28), share: 1 / 12, text: `Übungsleiterpauschalen ${String(i + 1).padStart(2, "0")}/${y} (4 Übungsleiter)` })),
  verband: (y) => [{ date: d(y, 2, 10), share: 0.6, text: `Verbandsbeitrag BLSV ${y}` }, { date: d(y, 3, 1), share: 0.4, text: `Vereinshaftpflicht und Unfallversicherung ${y}` }],
  spielbetrieb_ein: (y) => [4, 5, 9, 10].map((m) => ({ date: d(y, m, 12), share: 0.25, text: `Eintritt Heimspiele ${String(m).padStart(2, "0")}/${y}` })),
  spielbetrieb_aus: (y) => [4, 5, 9, 10].map((m) => ({ date: d(y, m, 14), share: 0.25, text: `Schiedsrichterkosten ${String(m).padStart(2, "0")}/${y}` })),
  sommerfest_ein: (y) => [{ date: d(y, 7, 15), share: 0.55, text: `Sommerfest ${y}: Getränkeverkauf (Kassenabschluss)` }, { date: d(y, 7, 15), share: 0.45, text: `Sommerfest ${y}: Speisenverkauf (Kassenabschluss)` }],
  sommerfest_aus: (y) => [{ date: d(y, 7, 10), share: 0.6, text: `Sommerfest ${y}: Getränkelieferung Brauerei` }, { date: d(y, 7, 12), share: 0.25, text: `Sommerfest ${y}: Grillgut Metzgerei` }, { date: d(y, 7, 18), share: 0.15, text: `Sommerfest ${y}: GEMA und Zeltverleih` }],
  weihnacht_ein: (y) => [{ date: d(y, 12, 9), share: 1, text: `Weihnachtsfeier ${y}: Eigenanteile` }],
  weihnacht_aus: (y) => [{ date: d(y, 12, 6), share: 0.7, text: `Weihnachtsfeier ${y}: Catering` }, { date: d(y, 12, 11), share: 0.3, text: `Weihnachtsfeier ${y}: Saalmiete und Deko` }],
  meisterschaft_ein: (y) => [{ date: d(y, 9, 16), share: 1, text: `Vereinsmeisterschaft ${y}: Startgelder` }],
  meisterschaft_aus: (y) => [{ date: d(y, 9, 8), share: 1, text: `Vereinsmeisterschaft ${y}: Pokale und Urkunden` }],
  sponsoring: (y) => [{ date: d(y, 3, 31), share: 0.5, text: `Trikotsponsoring Autohaus Berger ${y}, Rate 1` }, { date: d(y, 9, 30), share: 0.5, text: `Trikotsponsoring Autohaus Berger ${y}, Rate 2` }],
  bande: (y) => [{ date: d(y, 2, 15), share: 1, text: `Bandenwerbung Bäckerei Huber ${y}` }],
  zinsen: (y) => [{ date: d(y, 12, 30), share: 1, text: `Zinsgutschrift Tagesgeld ${y}` }],
  vereinsheim: (y) => [1, 3, 5, 7, 9, 11].map((m) => ({ date: d(y, m, 5), share: 1 / 6, text: `Abschlag Strom und Gas ${String(m).padStart(2, "0")}/${y}` })),
  verwaltung: (y) => [{ date: d(y, 1, 20), share: 1, text: `Vereinssoftware Jahreslizenz ${y}` }],
};

const EVENTS: Record<EventKey, (y: number) => { dept: keyof typeof DEPT; data: object }> = {
  jhv: (y) => ({ dept: "verein", data: { title: `${PREFIX} Jahreshauptversammlung ${y}`, event_type: "meeting", start_time: t(y, 3, 17, 19, 30), end_time: t(y, 3, 17, 22), location: "Vereinsheim, Saal", description: "Berichte des Vorstands, Kassenbericht, Bericht der Kassenprüfer, Entlastung, Haushaltsplan." } }),
  arbeitseinsatz: (y) => ({ dept: "verein", data: { title: `${PREFIX} Arbeitseinsatz Frühjahr ${y}`, event_type: "other", start_time: t(y, 4, 15, 9), end_time: t(y, 4, 15, 14), location: "Sportgelände", description: "Platzpflege, Vereinsheim streichen, Hecke schneiden. Brotzeit für alle Helfer." } }),
  sommerfest: (y) => ({ dept: "gesellschaft", data: { title: `${PREFIX} Sommerfest ${y}`, event_type: "party", start_time: t(y, 7, 15, 12), end_time: t(y, 7, 15, 23), location: "Festzelt am Sportplatz", description: "Sommerfest mit Jugendturnier, Grill, Bierausschank und Live-Musik.", has_purchase_support: true } }),
  meisterschaft: (y) => ({ dept: "sport", data: { title: `${PREFIX} Vereinsmeisterschaft ${y}`, event_type: "competition", start_time: t(y, 9, 16, 10), end_time: t(y, 9, 16, 17), location: "Sporthalle", description: "Vereinsmeisterschaft Turnen und Elfmeterschießen, Siegerehrung am Abend." } }),
  weihnacht: (y) => ({ dept: "gesellschaft", data: { title: `${PREFIX} Weihnachtsfeier ${y}`, event_type: "party", start_time: t(y, 12, 9, 18), end_time: t(y, 12, 9, 23, 30), location: "Vereinsheim", description: "Weihnachtsfeier mit Ehrungen, Tombola und Abendessen." } }),
};

const SOMMERFEST_AREAS = [
  { name: "Schenke", description: "Bierausschank und alkoholfreie Getränke" },
  { name: "Grill", description: "Bratwurst, Steak, vegetarische Spieße" },
  { name: "Kasse", description: "Bonverkauf und Wechselgeld" },
  { name: "Aufbau und Abbau", description: "Zelt, Bänke, Strom, Müll" },
];
const SOMMERFEST_PROGRAMM = (y: number) => [
  { title: "Jugendturnier F- und E-Jugend", start_time: t(y, 7, 15, 12), end_time: t(y, 7, 15, 15) },
  { title: "Kaffee und Kuchen", start_time: t(y, 7, 15, 14), end_time: t(y, 7, 15, 17) },
  { title: "Ehrung der Meistermannschaft", start_time: t(y, 7, 15, 18), end_time: t(y, 7, 15, 18, 30) },
  { title: "Live-Musik: Die Lindenauer", start_time: t(y, 7, 15, 19), end_time: t(y, 7, 15, 23) },
];
// Shopping list of the summer festival: [name, quantity, unit, estimate €, actual factor]
const SOMMERFEST_EINKAUF: [string, number, "l" | "kg" | "pc", number][] = [
  ["Fassbier Helles 50 l", 12, "pc", 1450], ["Spezi und Limo Kisten", 20, "pc", 300], ["Mineralwasser Kisten", 15, "pc", 105],
  ["Bratwürste", 40, "kg", 520], ["Nackensteaks", 25, "kg", 400], ["Grillgemüse und Spieße", 8, "kg", 90],
  ["Semmeln", 600, "pc", 210], ["Senf, Ketchup, Servietten", 1, "pc", 85], ["Holzkohle", 60, "kg", 95],
];
const WEIHNACHT_EINKAUF: [string, number, "l" | "kg" | "pc", number][] = [
  ["Tombolapreise", 40, "pc", 380], ["Tischdeko und Kerzen", 1, "pc", 120], ["Glühwein", 30, "l", 150],
];

const MEMBERS: [string, string, string, string][] = [
  ["Anna", "Bauer", "1984-03-12", "2009-05-01"], ["Markus", "Huber", "1979-11-02", "1995-01-01"], ["Sabine", "Wagner", "1990-07-21", "2015-09-01"],
  ["Thomas", "Maier", "1972-01-30", "1988-04-01"], ["Lena", "Schmid", "2008-06-14", "2016-03-01"], ["Felix", "Koch", "2010-09-09", "2017-02-01"],
  ["Julia", "Richter", "1995-12-24", "2020-01-01"], ["Stefan", "Wolf", "1968-04-18", "1990-06-01"], ["Claudia", "Neumann", "1987-08-08", "2012-04-01"],
  ["Jonas", "Schwarz", "2007-02-27", "2015-08-01"], ["Monika", "Zimmermann", "1961-10-05", "1981-01-01"], ["Lukas", "Braun", "2012-05-03", "2019-09-01"],
  ["Petra", "Krüger", "1975-03-19", "2003-02-01"], ["Daniel", "Hofmann", "1993-11-11", "2018-07-01"], ["Sophie", "Hartmann", "2011-01-15", "2018-01-01"],
  ["Andreas", "Lange", "1982-09-29", "2008-03-01"], ["Katrin", "Schmitt", "1988-02-07", "2014-10-01"], ["Max", "Werner", "2009-12-01", "2016-09-01"],
  ["Birgit", "Krause", "1966-06-23", "1986-05-01"], ["Tobias", "Meier", "1998-04-04", "2021-02-01"],
];
const JOINS: Record<number, [string, string, string][]> = {
  2023: [["Emma", "Lehmann", "2015-03-02"], ["Paul", "Schulz", "1991-08-17"]],
  2024: [["Mia", "Köhler", "2016-10-10"], ["Leon", "Herrmann", "2013-04-21"], ["Sandra", "König", "1986-12-03"]],
  2025: [["Noah", "Walter", "2017-07-07"], ["Hannah", "Mayer", "1999-05-28"]],
};
const LEAVES: Record<number, string> = { 2023: "Birgit Krause", 2024: "Tobias Meier", 2025: "Daniel Hofmann" };

// ── VAT shadow ledger ──────────────────────────────────────────────────────
type UstZeile = { datum: string; position: string; text: string; brutto: number; satz: number; netto: number; ust: number; vorsteuer_abziehbar: number; art: string; note: string };
function ustZeile(p: Pos, year: number, date: string, text: string, brutto: number): UstZeile {
  const satz = p.key === "sommerfest_ein" && text.includes("Speisen") ? speisenSatz(year) : p.ust.satz ?? 0;
  const steuer = p.ust.art === "steuerpflichtig" ? Math.round(brutto - brutto / (1 + satz)) : 0;
  const vorsteuer = p.exp && p.ust.vorsteuer ? Math.round(steuer * p.ust.vorsteuer) : 0;
  return { datum: date, position: p.name, text, brutto, satz, netto: brutto - steuer, ust: p.rev ? steuer : 0, vorsteuer_abziehbar: vorsteuer, art: p.ust.art, note: p.ust.note };
}

// ── Run ────────────────────────────────────────────────────────────────────
async function main() {
  const who = JSON.stringify(cli(["whoami", "--json"]));
  if (!who.includes(DEV_CLUB)) throw new Error("Angemeldet ist nicht der Comvenio-DEV-Verein — Abbruch.");
  const pruefer = JSON.stringify(cli(["whoami", "--json"], "pruefer"));
  if (!pruefer.includes(DEV_CLUB)) throw new Error("Die zweite Person ist nicht im Comvenio-DEV-Verein — Abbruch.");

  // Money accounts: reuse the ones of the first DEV run, else create.
  const accounts = await step("accounts", () => {
    const list: any[] = fin("money-account", "list");
    const find = (part: string) => list.find((a) => String(a.name).includes(part))?.id;
    return {
      bank: find("Girokonto") ?? fin("money-account", "create", { data: { name: `${PREFIX} Girokonto Sparkasse`, kind: "BANK", iban_last4: "4711", is_default: true } }).id,
      cash: find("Barkasse") ?? fin("money-account", "create", { data: { name: `${PREFIX} Barkasse Vereinsheim`, kind: "CASH" } }).id,
    };
  }) as { bank: string; cash: string };

  // The departments book on the club's accounts — the club grants them (bereich-als-sicht-01).
  for (const dept of ["sport", "gesellschaft", "fussball"] as const) {
    for (const [name, account] of Object.entries(accounts)) {
      await soft(`kontofreigabe_${name}_${dept}`, "finanzen", () => fin("money-account", "grant_set", { account_id: account, node_kind: "DEPARTMENT", node_id: DEPT[dept], data: {} }) && true);
    }
  }
  await stammdaten();
  for (const year of YEARS) await simulateYear(year, accounts);
  console.log("Vereinsjahre vollständig.");
}

async function stammdaten() {
  // Procedure documentation (GoBD): the club as it works.
  await soft("verfahrensdoku", "finanzen", () => {
    const current = fin("procedure-doc", "show") as any;
    return fin("procedure-doc", "save", { data: {
      base_version_no: current?.current?.version_no ?? current?.version_no ?? 0,
      change_reason: "Vereinsjahr-Simulation 2023–2025: Verein, Umsatzsteuer und Abläufe beschrieben",
      content: {
        verein_angaben: "TSV-Comvenio e. V. (Simulation), Mehrspartenverein mit Fußball, Turnen und Gesellschaft, rund 260 Mitglieder, gemeinnützig (Sport). Geschäftsjahr = Kalenderjahr. Einnahmen-Überschuss-Rechnung nach Sphären. Umsatzsteuer: Regelbesteuerung, Vorsteuer teilweise abziehbar (Schankbetrieb, Sponsoring, Feste); gemischt genutzte Kosten nach Aufteilungsschlüssel 25 %.",
        verantwortliche: [{ rolle: "Kassier", name: "Kassier des Vereins", seit: "2023-01-01" }, { rolle: "Kassenprüfer", name: "Kassenprüfer Lindner", seit: "2023-01-01" }],
        buchungsablauf: "Jeder Geschäftsvorfall wird zeitnah im Finanz-Hub gebucht; Kassenberichte je Quartal und Geldkonto; der Kassenprüfer gibt Buchungen und Berichte frei (Vier-Augen-Prinzip).",
        kassenfuehrung: "Barkasse im Vereinsheim; Festkassen werden am Folgetag abgerechnet und eingezahlt.",
        belegablage: "Belege digital im DataShare, Papierordner je Jahr, Aufbewahrung 10 Jahre (§ 147 AO).",
        bankkonten: "Girokonto Sparkasse (4711).",
      },
    } }).version_no ?? true;
  });

  // Members of the club (fictional, no e-mail — nobody gets mail).
  for (const [first, last, birth, joined] of MEMBERS) {
    await soft(`mitglied_${first}_${last}`, "mitglieder", () => memberId(act("cai.member.03.add", { member: { first_name: first, last_name: last, birthdate: birth, joined_at: joined, city: "Lindenau" } }), `${first} ${last}`));
  }

  // Sponsors with their advertising product.
  for (const [key, company, product, price] of [["berger", "Autohaus Berger", "Trikotwerbung erste Mannschaft", 4200], ["huber", "Bäckerei Huber", "Bandenwerbung 3 m", 1800]] as const) {
    const sponsor = await soft(`sponsor_${key}`, "sponsoring", () => act("cai.sponsor.03.add", { department_id: DEPT.fussball, company_name: company, contact_email: `kontakt@${key}.example.org` }).id);
    if (sponsor) await soft(`sponsor_${key}_produkt`, "sponsoring", () => act("cai.sponsor.08.product_add", { department_id: DEPT.fussball, name: product, default_unit_price_cents: price * 100, description: `Werbeprodukt für ${company}` }).id);
  }
}

async function simulateYear(year: number, accounts: { bank: string; cash: string }) {
  console.log(`── ${year} ──`);
  // Members join and leave.
  for (const [first, last, birth] of JOINS[year] ?? []) {
    await soft(`mitglied_${first}_${last}`, "mitglieder", () => memberId(act("cai.member.03.add", { member: { first_name: first, last_name: last, birthdate: birth, joined_at: d(year, 2 + (first.length % 8), 1), city: "Lindenau" } }), `${first} ${last}`));
  }
  const leaving = LEAVES[year];
  const leaverId = leaving ? resolveMember(leaving) : null;
  if (leaverId) await soft(`austritt_${year}`, "mitglieder", () => act("cai.member.04.update", { member_id: leaverId, changes: { left_at: d(year, 12, 31) } }).id ?? true);

  // Events of the year with their working parts.
  const events: Partial<Record<EventKey, string>> = {};
  for (const [key, make] of Object.entries(EVENTS) as [EventKey, (y: number) => any][]) {
    const e = make(year);
    events[key] = await step(`event_${key}_${year}`, () => {
      try {
        return act("cai.event.03.create", { event: { department_id: DEPT[e.dept as keyof typeof DEPT], visibility_scope: "member", organizer_type: "member", status: "confirmed", ...e.data } }).id;
      } catch (error: any) {
        // A slow create ends in OUTCOME_UNKNOWN and may have happened anyway (B18):
        // look for the event on its day before anything is repeated.
        if (!String(error.message).includes("OUTCOME_UNKNOWN")) throw error;
        const day = String(e.data.start_time).slice(0, 10);
        const found = unwrap(cli(["action", "call", "cai.event.01.list", "--input", JSON.stringify({ range: { from: day, to: day }, limit: 100 }), "--json"]));
        const match = (found?.items ?? []).find((item: any) => item.title === e.data.title);
        if (!match) throw error;
        return match.event_id ?? match.id;
      }
    });
  }
  const fest = events.sommerfest!;
  for (const area of SOMMERFEST_AREAS) {
    await soft(`area_${area.name}_${year}`, "veranstaltung", () => act("cai.event.09.area_list_add_show_update_delete_bulk_copy", { operation: "add", event_id: fest, area }).id);
  }
  for (const [i, item] of SOMMERFEST_PROGRAMM(year).entries()) {
    await soft(`programm_${i}_${year}`, "veranstaltung", () => act("cai.event.13.program_list_add_update_delete_reorder", { operation: "add", event_id: fest, item: { ...item, sort_order: i, area_id: state[`area_Kasse_${year}`] } }).id);
  }
  // Tasks of the festival and of the work day.
  const ctxFest = await soft(`taskctx_sommerfest_${year}`, "aufgaben", () => taskContext("event", fest));
  const ctxWork = await soft(`taskctx_arbeitseinsatz_${year}`, "aufgaben", () => taskContext("event", events.arbeitseinsatz!));
  const tasks: [string | null, string, string, number, number][] = [
    [ctxFest, "Zelt und Bänke bestellen", "Zeltverleih Maier, 300 Plätze", 5, 20],
    [ctxFest, "Ausschankgenehmigung beantragen", "Gestattung nach § 12 GastG beim Ordnungsamt", 5, 31],
    [ctxFest, "Helferplan erstellen", "Schichten Schenke, Grill, Kasse", 6, 30],
    [ctxWork, "Rasen vertikutieren", "Hauptplatz und Trainingsplatz", 4, 15],
    [ctxWork, "Vereinsheim streichen", "Außenfassade Südseite", 4, 15],
  ];
  for (const [i, [ctx, title, description, m, day]] of tasks.entries()) {
    if (!ctx) continue;
    const task = await soft(`task_${i}_${year}`, "aufgaben", () => act("cai.task.05.create", { task: { title: `${title} ${year}`, description, task_context_id: ctx, due_date: `${d(year, m, day)}T18:00:00+02:00`, priority: "medium" } }).id);
    if (task) await soft(`task_${i}_${year}_erledigt`, "aufgaben", () => act("cai.task.09.done", { task_id: task, completed_at: `${d(year, 7, 14)}T20:00:00+02:00` }) && true);
  }

  // Shopping lists of the festival and the Christmas party.
  const einkauf = async (key: string, event: string, rows: typeof SOMMERFEST_EINKAUF) => {
    const steigerung = 1 + 0.04 * (year - 2023);
    const items = rows.map(([name, quantity, unit, eur]) => ({ name, quantity, unit, estimated_cost: Math.round(eur * steigerung * 100) / 100 }));
    const list = await soft(`einkauf_${key}_${year}`, "einkauf", () => act("cai.shopping.07.create", { shopping_list: { name: `${PREFIX} Einkauf ${key} ${year}`, context_type: "event", context_id: event, status: "active", items } }));
    return list;
  };
  const listeFest = await einkauf("Sommerfest", fest, SOMMERFEST_EINKAUF);
  await einkauf("Weihnachtsfeier", events.weihnacht!, WEIHNACHT_EINKAUF);
  // ── Books ────────────────────────────────────────────────────────────
  const planId = await step(`plan_${year}`, () => {
    const existing = (fin("plan-period", "list") as any[]).find((p) => p.year === year && !p.department_id);
    if (existing) return existing.id;
    if (!state[`plan_${year - 1}`]) {
      return fin("plan-period", "create", { data: { year, available_capital_cents: 0, notes: `${PREFIX} Haushaltsplan ${year}` } }).id;
    }
    fin("plan-lifecycle", "next_period", { plan_id: state[`plan_${year - 1}`], data: { include_non_recurring: false } });
    const found = (fin("plan-period", "list") as any[]).find((p) => p.year === year && !p.department_id);
    if (!found) throw new Error(`Folgeplan ${year} nicht gefunden`);
    return found.id;
  });
  // Opening balances: the first year from the bank statement, later years from the
  // closing balance of the year before (identity of balances, checked by the hub).
  if (!state[`plan_${year - 1}`]) {
    await step(`opening_bank_${year}`, () => fin("money-account", "opening", { plan_id: planId, account_id: accounts.bank, data: { opening_date: d(year, 1, 1), opening_balance_cents: 2_140_000, statement_balance_cents: 2_140_000, statement_date: d(year - 1, 12, 31), reason: "Kontoauszug 31.12." } }) && true);
    await step(`opening_cash_${year}`, () => fin("money-account", "opening", { plan_id: planId, account_id: accounts.cash, data: { opening_date: d(year, 1, 1), opening_balance_cents: 52_000, reason: "Kassensturz 31.12." } }) && true);
  }

  const existing: any[] = fin("plan-period", "positions", { plan_id: planId });
  const positions: Record<string, string> = {};
  for (const [i, p] of POSITIONS.entries()) {
    const factor = 1 + 0.03 * (year - FIRST_YEAR);
    const body: any = {
      name: p.name, category: p.category, position_number: i + 1, tax_sphere: p.sphere, recurring: true, department_id: DEPT[p.dept],
      revenue_planned_cents: Math.round((p.rev ?? 0) * factor), expense_planned_cents: Math.round((p.exp ?? 0) * factor),
      ...(p.event ? { context_type: "EVENT", context_id: events[p.event] } : { context_type: "GENERAL" }),
      comment: `Umsatzsteuer: ${p.ust.art}${p.ust.satz ? ` ${p.ust.satz * 100} %` : ""}${p.ust.vorsteuer != null ? `, Vorsteuer ${p.ust.vorsteuer * 100} %` : ""} — ${p.ust.note}`,
    };
    const copy = existing.find((row) => row.name === p.name);
    positions[p.key] = await step(`pos_${p.key}_${year}`, () => {
      if (!copy) {
        try { return fin("plan-period", "position_create", { plan_id: planId, data: body }).id; }
        catch (error: any) {
          // department_id may not be accepted on a club plan position — record and retry without.
          writeFileSync(FINDINGS_FILE, JSON.stringify({ at: new Date().toISOString(), schritt: `pos_${p.key}_${year}`, bereich: "finanzen", fehler: String(error.message).slice(0, 400) }) + "\n", { flag: "a" });
          const { department_id, ...rest } = body;
          return fin("plan-period", "position_create", { plan_id: planId, data: rest }).id;
        }
      }
      // A copy from next_period keeps context_type EVENT but no context_id: link it to
      // this year's event (the spawned CLI call runs synchronously inside soft).
      if (p.event) void soft(`pos_${p.key}_${year}_event`, "finanzen", () => act("cai.finance.11.position_update", { position_id: copy.id, changes: { context_type: "EVENT", context_id: events[p.event!] } }) && true);
      return copy.id;
    });
  }
  // The festival's expense position takes the shopping list's estimate (supply bridge).
  await soft(`einkauf_import_${year}`, "einkauf→finanzen", () => act("cai.finance.13.position_import_shopping", { position_id: positions.sommerfest_aus, overwrite: true }) && true);

  await soft(`beschluss_${year}`, "finanzen", () => fin("result", "resolution_create", { plan_id: planId, data: { question: `Genehmigung des Haushaltsplans ${year}`, order: 1, decision: "Einstimmig angenommen (Jahreshauptversammlung)", decided_at: d(year, 3, 17) } }).id);
  await step(`plan_${year}_active`, () => fin("plan-period", "update", { plan_id: planId, data: { status: "ACTIVE" } }).status ?? true);

  // Bookings, each with its VAT line in the shadow ledger.
  const ust: UstZeile[] = state[`ust_${year}`] ?? [];
  // Cash movements of the year (Bericht 1: the cash box only grew) — for the deposits below.
  const kasse: { date: string; cents: number }[] = state[`kasse_${year}`] ?? [];
  let n = 0;
  for (const p of POSITIONS) {
    const planned = (p.rev ?? p.exp ?? 0) * (1 + 0.03 * (year - FIRST_YEAR));
    for (const [i, b] of SCHEDULE[p.key](year).entries()) {
      n += 1;
      const amount = vary(planned * b.share);
      const key = `entry_${p.key}_${year}_${i}`;
      if (!(key in state)) {
        const zeile = ustZeile(p, year, b.date, b.text, amount);
        const vat = zeile.ust || zeile.vorsteuer_abziehbar ? ` [USt-Schatten: netto ${euro(zeile.netto)}, ${zeile.satz * 100} %, ${p.rev ? `USt ${euro(zeile.ust)}` : `Vorsteuer abziehbar ${euro(zeile.vorsteuer_abziehbar)}`}]` : "";
        await step(key, () => fin("entry", "entry_create", { position_id: positions[p.key], data: {
          description: `${b.text}${vat}`.slice(0, 500), booking_date: b.date, money_account_id: accounts[p.account],
          ...(p.rev ? { revenue_cents: amount } : { expense_cents: amount }),
          receipt_exemption_reason: `Simulation: Originalbeleg im Ordner ${year}, Blatt ${n}.`,
        } }).id);
        ust.push(zeile);
        state[`ust_${year}`] = ust;
        if (p.account === "cash") {
          kasse.push({ date: b.date, cents: p.rev ? amount : -amount });
          state[`kasse_${year}`] = kasse;
        }
        save();
      }
    }
  }

  // Cash deposits (Geldtransit): at each quarter end the cash box keeps 300 € float,
  // the rest goes to the bank — a transfer between the club's own accounts.
  const abgleichStart = await soft(`kasse_eroeffnung_${year}`, "konten", () => {
    const rows: any[] = fin("money-account", "reconciliation", { plan_id: planId }).accounts ?? [];
    return rows.find((r) => r.account?.id === accounts.cash)?.opening_balance_cents ?? 0;
  });
  if (kasse.length > 0 && typeof abgleichStart === "number") {
    let eingezahlt = 0;
    for (let q = 1; q <= 4; q += 1) {
      const end = d(year, 3 * q, [31, 30, 30, 31][q - 1]);
      const bestand = abgleichStart + kasse.filter((m) => m.date <= end).reduce((a, m) => a + m.cents, 0) - eingezahlt;
      const betrag = bestand - 30_000;
      if (betrag <= 0) continue;
      const ok = await soft(`bareinzahlung_${year}_q${q}`, "konten", () => fin("money-account", "transfer_create", { data: {
        from_account_id: accounts.cash, to_account_id: accounts.bank, amount_cents: betrag, transfer_date: end,
        reason: `${PREFIX} Bareinzahlung Q${q}/${year}, Kassenbestand bis auf 300 € Wechselgeld`,
      } }).id);
      if (ok) eingezahlt += betrag;
    }
  }

  // Quarterly cash reports per money account: the treasurer submits, the auditor
  // (second person) approves the entries of the period and then the report.
  for (const [name, account] of Object.entries(accounts)) {
    for (let q = 1; q <= 4; q += 1) {
      const start = d(year, 3 * q - 2, 1);
      const end = d(year, 3 * q, [31, 30, 30, 31][q - 1]);
      const report = await step(`report_${name}_${year}_q${q}`, () => fin("cash-report", "create", { data: { period_start: start, period_end: end, money_account_id: account, notes: `${PREFIX} Kassenbericht Q${q}/${year}` } }).id);
      await step(`report_${name}_${year}_q${q}_submit`, () => fin("cash-report", "submit", { report_id: report }) && true);
      await soft(`report_${name}_${year}_q${q}_entries_ok`, "vier-augen", () => fin("cash-report", "approve_entries", { report_id: report, data: { note: "Belege gesichtet, rechnerisch richtig" } }, "pruefer") && true);
      await soft(`report_${name}_${year}_q${q}_ok`, "vier-augen", () => fin("cash-report", "approve", { report_id: report, data: { note: `Kassenprüfung Q${q}/${year} ohne Beanstandung` } }, "pruefer") && true);
    }
  }

  // Year-end: bank statement and cash count at 31.12. (Bericht 1: the reconciliation
  // stayed open), then checks, close, reports, export.
  const berichte = join(HERE, "berichte");
  const stand: any[] = (await soft(`stand_${year}`, "konten", () => fin("money-account", "reconciliation", { plan_id: planId }).accounts)) || [];
  for (const row of stand) {
    const name = row.account?.id === accounts.cash ? "Kassensturz" : "Kontoauszug";
    await soft(`auszug_${row.account?.id}_${year}`, "konten", () => fin("money-account", "opening", { plan_id: planId, account_id: row.account.id, data: {
      opening_date: row.opening_date, opening_balance_cents: row.opening_balance_cents,
      statement_balance_cents: row.period_end_balance_cents, statement_date: d(year, 12, 31),
      reason: `${name} 31.12.${year}`,
    } }) && true);
  }
  await soft(`pruefung_${year}`, "abschluss", () => { writeFileSync(join(berichte, `pruefung-${year}.json`), JSON.stringify(fin("plan-period", "audit_check", { plan_id: planId }), null, 2)); return true; });
  await soft(`abgleich_${year}`, "abschluss", () => { writeFileSync(join(berichte, `kontenabgleich-${year}.json`), JSON.stringify(fin("money-account", "reconciliation", { plan_id: planId }), null, 2)); return true; });
  await soft(`close_${year}`, "abschluss", () => fin("plan-lifecycle", "close", { plan_id: planId, note: `Jahresabschluss ${year} nach Kassenprüfung` }) && true);
  // The festival's items bought at their actual price (B22: the list answers with
  // shopping_items, not items). Only after the close: the supply poll books a purchase
  // dated today into an ACTIVE plan, on top of the festival's own expense bookings.
  const gekauft: { id: string; estimated_cost: string }[] | null = listeFest && state[`close_${year}`] ? await soft(`einkauf_Sommerfest_${year}_posten`, "einkauf", () => {
    const shown = act("cai.shopping.06.show", { operation: "show", shopping_list_id: listeFest.id ?? listeFest });
    return (shown.shopping_items ?? shown.items ?? []).map((it: any) => ({ id: it.id, estimated_cost: it.estimated_cost }));
  }) : null;
  for (const [i, item] of (gekauft ?? []).entries()) {
    const actual = Math.round(Number(item.estimated_cost) * (0.94 + 0.02 * (i % 4)) * 100) / 100;
    await soft(`einkauf_Sommerfest_${year}_preis_${i}`, "einkauf", () => act("cai.shopping.11.item_update", { item_id: item.id, changes: { actual_cost: actual } }) && true);
    await soft(`einkauf_Sommerfest_${year}_gekauft_${i}`, "einkauf", () => act("cai.shopping.13.purchased", { item_id: item.id, purchased: true }) && true);
  }
  await soft(`sphaeren_${year}`, "steuer", () => { writeFileSync(join(berichte, `sphaeren-${year}.json`), JSON.stringify(fin("plan-period", "sphere_report", { plan_id: planId }), null, 2)); return true; });
  await soft(`steuerbericht_${year}`, "steuer", () => { writeFileSync(join(berichte, `steuerbericht-${year}.json`), JSON.stringify(fin("cash-report", "tax_report", { year }), null, 2)); return true; });
  const exp = await soft(`export_${year}`, "abschluss", () => fin("audit-export", "create", { plan_id: planId }).id);
  if (exp) await soft(`export_${year}_datei`, "abschluss", () => { cli(["finance", "run", "audit-export", "download", "--input", JSON.stringify({ plan_id: planId, export_id: exp }), "--out", join(berichte, `pruefexport-${year}.zip`)]); return true; });

  // What an advance VAT return would need for the year — computed beside the hub.
  const quartal = (date: string) => Math.ceil(Number(date.slice(5, 7)) / 3);
  const ustva = [1, 2, 3, 4].map((q) => {
    const rows = ust.filter((z) => quartal(z.datum) === q);
    const sum = (f: (z: UstZeile) => number) => rows.reduce((a, z) => a + f(z), 0);
    return { quartal: q, umsatz_19_netto: sum((z) => (z.ust && z.satz === 0.19 ? z.netto : 0)), umsatz_7_netto: sum((z) => (z.ust && z.satz === 0.07 ? z.netto : 0)), umsatzsteuer: sum((z) => z.ust), vorsteuer: sum((z) => z.vorsteuer_abziehbar), zahllast: sum((z) => z.ust - z.vorsteuer_abziehbar) };
  });
  writeFileSync(join(berichte, `ust-schatten-${year}.json`), JSON.stringify({ jahr: year, hinweis: "Berechnet außerhalb des Finanz-Hubs: der Hub bucht nur brutto.", voranmeldung: ustva, kleinunternehmer: kleinunternehmer(year, ust, berichte), zeilen: ust }, null, 2));
}

// Section 19 UStG: could the club have been a small business this year? The limits
// depend on the year — until 2024 gross turnover 22,000 € in the prior year and an
// expected 50,000 € in the current one; from 2025 net turnover 25,000 € and
// 100,000 € (Jahressteuergesetz 2024). The club opted for regular taxation
// (section 19 (2) UStG), which binds it for five years; the check shows what a tax
// profile would have to know. Turnover here is the taxable revenue of the shadow
// ledger — an approximation of the "Gesamtumsatz".
function kleinunternehmer(year: number, rows: UstZeile[], berichte: string) {
  const umsatz = (zeilen: UstZeile[]) => {
    const steuerbar = zeilen.filter((z) => z.ust > 0);
    return { netto: steuerbar.reduce((a, z) => a + z.netto, 0), brutto: steuerbar.reduce((a, z) => a + z.netto + z.ust, 0) };
  };
  const neuesRecht = year >= 2025;
  const grenzeVorjahr = neuesRecht ? 2_500_000 : 2_200_000;
  const grenzeLaufend = neuesRecht ? 10_000_000 : 5_000_000;
  const basis = neuesRecht ? "netto" : "brutto";
  const vorjahrDatei = join(berichte, `ust-schatten-${year - 1}.json`);
  const vorjahr = existsSync(vorjahrDatei) ? umsatz(JSON.parse(readFileSync(vorjahrDatei, "utf8")).zeilen) : null;
  const laufend = umsatz(rows);
  const vorjahrCents = vorjahr ? vorjahr[basis] : null;
  return {
    recht: neuesRecht ? "§ 19 UStG ab 2025" : "§ 19 UStG bis 2024",
    basis,
    grenze_vorjahr_cents: grenzeVorjahr,
    grenze_laufend_cents: grenzeLaufend,
    umsatz_vorjahr_cents: vorjahrCents,
    umsatz_laufend_cents: laufend[basis],
    moeglich: vorjahrCents === null ? null : vorjahrCents <= grenzeVorjahr && laufend[basis] <= grenzeLaufend,
    hinweis: "Der Verein hat zur Regelbesteuerung optiert (§ 19 Abs. 2 UStG, fünf Jahre bindend).",
  };
}

// The add answer carries member_id; members of an earlier run stored `true` — find them by name.
function memberId(res: any, name: string): string {
  return res?.member_id ?? res?.id ?? resolveMember(name) ?? true;
}
function resolveMember(name: string): string | null {
  const key = `mitglied_${name.replace(" ", "_")}`;
  if (typeof state[key] === "string") return state[key];
  const rows: any[] = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const page = act("cai.member.01.list", { limit: 100, offset });
    rows.push(...(page.items ?? []));
    if ((page.items ?? []).length < 100) break;
  }
  const hit = rows.find((m) => (m.display_name ?? `${m.first_name} ${m.last_name}`) === name);
  if (hit) { state[key] = hit.member_id ?? hit.id; save(); }
  return hit ? state[key] : null;
}

function taskContext(type: string, id: string): string {
  const res = act("cai.task.11.context_list_show_create_update_delete", { operation: "create", context: { context_type: type, context_id: id, is_default: false } });
  return res.id ?? res.context?.id;
}

// Imported by vereinsjahr-pruefung.ts for POSITIONS: only a direct run simulates.
if (import.meta.main) main().catch((error) => { console.error(`✗ ${error.message}`); process.exit(1); });
