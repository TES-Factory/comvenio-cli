import type { CAC } from "cac";
import { loadState } from "../auth.ts";
import { PublicCliError } from "../errors.ts";
import { output } from "../format.ts";
import { connector } from "./action.ts";
import { AUDIT_AREA, assertAuditOptions, auditTextOptions } from "./finance-audit.ts";
import { assertClubWideOptions, assertKeyOptionTaken, callFinance, checkClubChoice, FINANCE_AREAS, needsFinanceUnlock, runBelege, runClassic, runHub, runPruefung } from "./finance-connector.ts";
import { deviceKeyStoreFor } from "../finance-key/keystore.ts";
import { explainKeyRefusal, keyStatus, pairDevice, unlockIfSetUp, unpairDevice } from "../finance-key/unlock.ts";
import { grantDevice, listWaitingDevices, waitingDevicesText } from "../finance-key/grant.ts";
import { INPUT_OPTION_HELP } from "../util/input.ts";

// Vereins-Buchhaltung des finance-service: Jahresplan, Budgetposten, Buchungen,
// der ganze Finance Hub. Seit dem Geräte-Token-Abbau (geraetetoken-abbau-04)
// nur noch über die OAuth-Anmeldung und die Connector-Aktionen
// (finance-connector.ts); der klassische Weg über den Legacy-Client ist weg.

export type FinanceCommandOpts = {
  json?: boolean;
  club?: string;
  file?: string;
  year?: string;
  department?: string;
  sourceType?: string;
  // Direkte Felder fuer den Alltagsweg — eine Buchung soll keine JSON-Datei
  // brauchen. `--file` bleibt fuer alles Uebrige und hat Vorrang.
  name?: string;
  description?: string;
  category?: string;
  revenue?: string;
  expense?: string;
  date?: string;
  notes?: string;
  capital?: string;
  status?: string;
  // Diese fuenf Endpunkte verlangen einen Rumpf; `reason` ist dort sogar ein
  // Pflichtfeld. Ohne sie antwortet der Dienst mit 422 statt zu arbeiten.
  reason?: string;
  force?: boolean;
  // finance pruefung: set „Haushaltsjahr geprüft“ after a clean audit (16-04).
  kennzeichnen?: boolean;
  overwrite?: boolean;
  includeNonRecurring?: boolean;
  positions?: string;
  // Über die OAuth-Anmeldung (finance-connector.ts):
  account?: string;
  receiptReason?: string;
  // belegerfassung-01/-03: beleg-anhaengen, beleg-buchen.
  entry?: string;
  position?: string;
  // finance-audit-assignment v1.3 § 5: finance run audit-assignment candidates --plan <id>; v2 § 12:
  // create --plan --name --email --appointment-basis --until, extend --until, list|access-events --kinds.
  plan?: string;
  email?: string;
  appointmentBasis?: string;
  until?: string;
  confirmSimilarName?: boolean;
  kinds?: string;
  // belegerfassung-10: beleg-event --event, beleg-event --none, beleg-buchen --event-posten.
  event?: string;
  none?: boolean;
  eventPosten?: boolean;
  input?: string;
  out?: string;
  confirm?: boolean;
  idempotencyKey?: string;
  // finance pair: the device label shown in the web app (default "CLI · <hostname>").
  label?: string;
  // finance grant: the waiting device that gets access to the club key (finance-key-grant-cli v1 § 3).
  device?: string;
};

/**
 * Datenhoheit Stufe 2: the device key of this CLI. These commands manage it and need no unlock
 * before them; every other finance command unlocks with it first (D-08). `grant` lists without
 * an unlock and, with --device, opens and unlocks the club secret itself (finance-key-grant-cli v1).
 */
export const FINANCE_KEY_ACTIONS = new Set(["pair", "unpair", "key-status", "grant"]);

/**
 * Receipt uploads sent the file to the content-service with the device token
 * next to the OAuth sign-in; with the device token they are gone. Named
 * instead of falling through to "unknown action" (DC-3). The way over the
 * sign-in is the action cai.finance.41.receipt_upload with --file.
 */
export const REMOVED_FINANCE_ACTIONS = new Set(["beleg-hochladen", "entry-beleg"]);

export function removedFinanceActionError(action: string): PublicCliError {
  const sentence = `„comvenio finance ${action}“ gibt es im CLI nicht mehr.`;
  return new PublicCliError("USAGE_ERROR", sentence, {
    detail: `${sentence} Einen Beleg hängst du so an eine Buchung: „comvenio action call cai.finance.41.receipt_upload --file <beleg.pdf> --input '{"entry_id":"<buchung>"}'“. Belege ohne Buchung lädst du in der Web-App in den Belegeingang; danach arbeitest du hier mit „comvenio finance beleg-liste“ und „comvenio finance beleg-buchen“ weiter.`,
  });
}

export function registerFinanceCommands(cli: CAC): void {
  cli
    .command(
      "finance <action> [id] [operation] [...ids]",
      "Vereins-Buchhaltung und Investitionsplaner über die Anmeldung mit comvenio login — der ganze Finance Hub (finance run <bereich> <operation>)",
    )
    .option("--club <id>", "Nur zur Kontrolle: muss dem Verein der Anmeldung entsprechen")
    .option("--year <jahr>", "Planjahr — Pflicht bei allen plan-*, position-list/create und summary")
    .option("--file <path>", "JSON-Payload; einzelne Optionen überschreiben einzelne Felder daraus")
    .option("--name <text>", "Name einer Budgetposition; finance run audit-assignment create: Name der Person ohne Konto")
    .option("--description <text>", "Beschreibung einer Buchung")
    .option("--category <text>", "Kategorie einer Budgetposition (Vorgabe: Allgemein)")
    .option("--department <id>", "Abteilung: filtert position-list und summary, setzt sie bei create/update")
    .option("--revenue <cent>", "Einnahme in Cent (12,50 € sind 1250)")
    .option("--expense <cent>", "Ausgabe in Cent")
    .option("--date <YYYY-MM-DD>", "Buchungsdatum")
    .option("--capital <cent>", "Verfügbares Kapital des Jahresplans in Cent")
    .option("--status <wert>", "Status beim plan-update")
    .option("--notes <text>", "Notiz bzw. Kommentar")
    .option("--source-type <typ>", "entry-list nach Herkunft filtern (manual, supply, sponsoring, …)")
    .option("--reason <text>", "Begründung — PFLICHT bei plan-reopen (mindestens 3 Zeichen); bei entry-update der Grund der Korrektur (Pflicht, solange die Buchung beanstandet ist)")
    .option("--force", "plan-close auch bei offenen Posten erzwingen")
    .option("--kennzeichnen", "finance pruefung: als „Haushaltsjahr geprüft“ kennzeichnen — der Dienst lehnt das hier ab: Bestätigen kann nur, wem das Jahr zur Prüfung zugewiesen ist, mit eigener Erklärung in der Web-App")
    .option("--overwrite", "position-import-shopping: vorhandene Schätzung überschreiben")
    .option("--include-non-recurring", "plan-copy: auch einmalige Posten übernehmen")
    .option("--positions <ids>", "plan-copy: nur diese Posten übernehmen (Komma-getrennt)")
    .option("--account <id>", "entry-create: Geldkonto der Buchung (Pflicht, sobald der Verein Geldkonten führt)")
    .option("--receipt-reason <text>", "entry-create: Begründung eines Eigenbelegs (10–500 Zeichen), wenn kein Beleg vorliegt")
    .option("--entry <id>", "beleg-anhaengen: die Buchung, an die der Beleg kommt")
    .option("--plan <id>", "finance run audit-assignment candidates|create: der Haushaltsplan, der geprüft wird")
    .option("--email <adresse>", "finance run audit-assignment create: E-Mail der Person ohne Konto; dorthin geht der Prüflink")
    .option("--appointment-basis <text>", "finance run audit-assignment create: Beschluss, mit dem die Person ohne Konto bestellt wurde (3 bis 300 Zeichen)")
    .option("--until <YYYY-MM-DD>", "finance run audit-assignment create|extend: letzter Tag mit Zugang")
    .option("--confirm-similar-name", "finance run audit-assignment create: trotz einer Zuweisung mit ähnlichem Namen anlegen — es ist eine andere Person")
    .option("--kinds <arten>", "finance run audit-assignment list: ACCOUNT,LINK; access-events: Arten des Protokolls (Komma-getrennt)")
    .option("--position <id>", "beleg-buchen: der Posten, auf den der Beleg gebucht wird (etwa der Posten eines Events)")
    .option("--event <id>", "beleg-event: das Event, zu dem der Beleg gehört")
    .option("--none", "beleg-event: das Event des Belegs entfernen")
    .option("--event-posten", "beleg-buchen: statt --position auf den Hauptposten des Events buchen — fehlt er, wird er im Vereinsplan des Eventjahrs angelegt")
    .option("--input <json>", `finance run: Eingabe als ${INPUT_OPTION_HELP} (ohne club_id — der Verein kommt aus der Anmeldung)`)
    .option("--out <datei>", "finance run audit-export download|package: den Prüfexport bzw. das Paket mit Belegen als Datei schreiben (Prüfsumme wird geprüft); finance pruefung: Basisname für <name>.md und <name>.json")
    .option("--no-confirm", "Kritische Schritte nicht selbst bestätigen, sondern die Vorschau ausgeben")
    .option("--idempotency-key <uuid>", "finance run, die Kurzbefehle (etwa entry-create) und finance pruefung --kennzeichnen: fester Schlüssel eines Schreibschritts — ein Wiederholungslauf mit demselben Schlüssel und derselben Eingabe liefert 24 Stunden lang das erste Ergebnis statt einer zweiten Wirkung")
    .option("--label <text>", "finance pair: Name des Geräts in der Web-App (Vorgabe: CLI · <Rechnername>)")
    .option("--device <id>", "finance grant: dem wartenden Gerät mit dieser Kennung Zugang zum Finanzschlüssel des Vereins geben")
    .option("--json", "Maschinenlesbare JSON-Ausgabe")
    .example("  $ comvenio finance pair")
    .example("  $ comvenio finance key-status")
    .example("  $ comvenio finance grant")
    .example("  $ comvenio finance grant --device <geraete-id>")
    .example("  $ comvenio finance run money-account list")
    .example("  $ comvenio finance run cash-report create --input '{\"data\": {\"period_start\": \"2026-01-01\", \"period_end\": \"2026-01-31\", \"money_account_id\": \"…\"}}'")
    .example("  $ comvenio finance pruefung --year 2025 --out pruefung-2025")
    .example("  $ comvenio finance belege --year 2025 --out belege-2025")
    .example("  $ comvenio finance run audit-assignment create --plan <plan-id> --name \"Erika Muster\" --email erika@example.org --appointment-basis \"Mitgliederversammlung 14.03.2026, TOP 5\" --until 2027-03-31")
    .example("  $ comvenio finance run audit-assignment list --kinds ACCOUNT,LINK")
    .example("  $ comvenio finance run audit-assignment reissue <zuweisungs-id>")
    .example("  $ comvenio finance plan-list")
    .example("  $ comvenio finance plan-create --year 2026 --capital 500000")
    .example("  $ comvenio finance position-create --year 2026 --name Sommerfest --expense 120000")
    .example("  $ comvenio finance entry-create <positions-id> --description Getränke --expense 4550 --date 2026-07-01")
    .example("  $ comvenio finance entry-approve <buchungs-id>")
    .example("  $ comvenio finance beleg-event <beleg-id> --event <event-id>")
    .example("  $ comvenio finance beleg-buchen <beleg-id> --event-posten --expense 45900 --date 2026-07-05 --account <konto-id> --description \"Getränke Sommerfest\"")
    .example("  $ comvenio finance beleg-liste")
    .example("  $ comvenio finance beleg-buchen <beleg-id> --position <posten-id> --expense 45900 --date 2026-07-01 --account <konto-id> --description \"Getränke Maifest\"")
    .action(async (action: string, id: string | undefined, operation: string | undefined, ids: string[], given: FinanceCommandOpts) => {
      const opts = action === "run" && id === AUDIT_AREA ? auditTextOptions(given, cli.rawArgs) : given;
      if (REMOVED_FINANCE_ACTIONS.has(action)) throw removedFinanceActionError(action);
      // A wrong option fails before the sign-in, the key status or an unlock (third reading 2).
      if (action === "run") assertClubWideOptions(id, opts, operation);
      assertAuditOptions(action, id, opts, ids);
      assertKeyOptionTaken(action, opts);
      const state = await loadState();
      checkClubChoice(opts.club, state.oauth.clubId);
      const via = await connector();
      const keys = deviceKeyStoreFor(state);
      const write = (actionId: string, input: Parameters<typeof callFinance>[2]) =>
        callFinance(via, actionId, input, { write: true, confirm: opts.confirm !== false });
      if (action === "grant") {
        // finance-key-grant-cli v1 § 2: club context only.
        if (opts.department !== undefined) throw new Error("finance grant gilt für den ganzen Verein — --department ist hier nicht zulässig.");
        if (opts.device === undefined) {
          const waiting = await listWaitingDevices(via);
          output(waiting, opts.json, () => waitingDevicesText(waiting));
          return;
        }
        const granted = await grantDevice(via, write, keys, opts.device);
        output(granted, opts.json, () => JSON.stringify(granted, null, 2));
        return;
      }
      if (FINANCE_KEY_ACTIONS.has(action)) {
        const result = action === "pair"
          ? await pairDevice(write, keys, opts.label)
          : action === "unpair"
          ? await unpairDevice(write, keys)
          : await keyStatus(via, keys);
        output(result, opts.json, () => JSON.stringify(result, null, 2));
        return;
      }
      // Datenhoheit Stufe 2 (AK-08): finance data only with the paired device key. The tax
      // values are law, not data of the club: they need no unlock (steuerprofil v1 § 2).
      const area = action === "run" && id ? FINANCE_AREAS[id] : undefined;
      if (area === undefined || needsFinanceUnlock(area)) await unlockIfSetUp(via, keys);
      const run = async () => action === "run"
        ? await runHub(via, id, operation, opts, ids)
        : action === "pruefung"
        ? await runPruefung(via, opts, id)
        : action === "belege"
        ? await runBelege(via, opts, id)
        : await runClassic(via, action, id, opts);
      // A lock that set in between (30 minutes, a restart of the service) gets its next step.
      const result = await run().catch((error: unknown) => { throw explainKeyRefusal(error); });
      output(result, opts.json, () => JSON.stringify(result, null, 2));
    });
}
