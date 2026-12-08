// Positions of the club-year simulation (vereinsjahr-sim.ts) — without any file
// access, so the read-only check (vereinsjahr-pruefung.ts) can import them without
// touching the simulation's state.

export type Department = "verein" | "sport" | "gesellschaft" | "fussball";
export type EventKey = "jhv" | "arbeitseinsatz" | "sommerfest" | "meisterschaft" | "weihnacht";

// VAT treatment of a position (shadow ledger). rate: output VAT on revenue; vorsteuer:
// share of input VAT that is deductible (1 = fully, 0 = not, 0.25 = mixed use key).
export type Ust = { art: "nicht_steuerbar" | "steuerfrei" | "steuerpflichtig"; satz?: number; vorsteuer?: number; note: string };
export type Pos = { key: string; name: string; category: string; sphere: string; dept: Department; rev?: number; exp?: number; event?: EventKey; account: "bank" | "cash"; ust: Ust };

// Food served on site: 7 % until 2023 (Corona relief), 19 % 2024–2025, 7 % again from 2026 (§ 12 (2) Nr. 15 UStG).
export const speisenSatz = (y: number) => (y <= 2023 || y >= 2026 ? 0.07 : 0.19);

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
