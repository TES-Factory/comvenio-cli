// Public error model: every customer-facing error carries a stable code, one
// sentence of cause and the next command. The texts live in exactly one file,
// docs/fehler/katalog.json, which the connector, the CLI and the documentation
// read. Internal connector codes stay unchanged and are mapped here.
import katalog from "../../../docs/fehler/katalog.json" with { type: "json" };

import { AREA_COLOR_ALLOWED } from "./area-color-palette.ts";
import { eventCopyLimits } from "./event-copy.ts";
import type { ConnectorErrorCode } from "./index.ts";

export type PublicErrorLang = "de" | "en";

export interface PublicErrorText {
  message: string;
  cause: string;
}

export interface PublicErrorEntry {
  de: PublicErrorText;
  en: PublicErrorText;
  next_command: string | null;
  help: string;
}

export const PUBLIC_ERROR_CATALOG = katalog as Record<string, PublicErrorEntry>;

export type PublicErrorCode = keyof typeof katalog;

/** Wire shape of a rendered error; also the `--json` output of the CLI. */
export interface PublicError {
  code: PublicErrorCode;
  message: string;
  cause: string;
  next_command: string | null;
  help: string;
  request_id: string | null;
  lang: PublicErrorLang;
}

export function isPublicErrorCode(value: unknown): value is PublicErrorCode {
  return typeof value === "string" && Object.hasOwn(PUBLIC_ERROR_CATALOG, value);
}

/**
 * Maps an internal connector code to its public code.
 *
 * A request without an answer may still have been carried out upstream. For
 * an action with a writing effect that is OUTCOME_UNKNOWN ("check the state
 * instead of repeating"); a read stays an ordinary, repeatable timeout. The
 * effect comes from the action's risk class, never from the HTTP method — a
 * read preview may well be a POST. Without a known effect only the client's
 * own marker counts: it never retries a non-GET, so `retryable: false`.
 */
export function publicErrorCode(input: {
  code: ConnectorErrorCode | string;
  retryable?: boolean;
  effect?: "read" | "write";
}): PublicErrorCode {
  const unanswered = input.code === "UPSTREAM_TIMEOUT" || input.code === "UPSTREAM_UNAVAILABLE";
  // A write whose answer is missing or a server error may have run anyway.
  if (unanswered && input.effect === "write") return "OUTCOME_UNKNOWN";
  if (input.effect === undefined && input.code === "UPSTREAM_TIMEOUT" && input.retryable === false) {
    return "OUTCOME_UNKNOWN";
  }
  return isPublicErrorCode(input.code) ? input.code : "UNKNOWN_ERROR";
}

/**
 * Connector reasons that add one fixed sentence to the public message, bound to the public code
 * they come with. The reason travels as `detail`; the sentence is rendered here, so the
 * connector's answer, the CLI's terminal text and its --json say the same in both languages.
 */
export const PUBLIC_REASON_SENTENCES: Readonly<Record<string, {
  code: PublicErrorCode;
  de: string;
  en: string;
  /**
   * Where the sentence goes: after the message (default), instead of the cause, or after the cause.
   * A sentence with a placeholder ({event_id}, {laenge}) that cannot be filled uses `fallback`.
   */
  place?: "message" | "cause" | "cause_append" | "replace";
  fallback?: { de: string; en: string };
  /** The next step where the general one of the code would contradict the sentence. */
  next_command?: string;
}>> = Object.freeze({
  results_visibility_disabled: {
    code: "CONFLICT", place: "replace",
    de: "Neue Einstellungen für verdeckte Ergebnisse sind derzeit gesperrt. Prüfe die Verfügbarkeit vor dem Anlegen.",
    en: "New hidden result settings are currently disabled. Check availability before creating a tournament.",
  },
  results_visibility_locked: {
    code: "CONFLICT", place: "replace",
    de: "Ab dem ersten Start ist die Einstellung fest. Während der Siegerehrung ist auch das Zurücksetzen gesperrt.",
    en: "The setting is locked after the first start. Reset is also locked during the awards ceremony.",
  },
  results_hidden_knockout: {
    code: "VALIDATION_FAILED", place: "replace",
    de: "Ein Wettbewerb mit reinem K.-o. braucht offene Ergebnisse. Prüfe auch die Nebenwettbewerbe.",
    en: "A straight knockout requires open results. Check the side competitions too.",
  },
  ceremony_disabled: {
    code: "CONFLICT", place: "replace",
    de: "Die Bildsteuerung ist derzeit gesperrt. Prüfe Verfügbarkeit und Betriebsart erneut.",
    en: "Picture controls are currently disabled. Check availability and mode again.",
  },
  ceremony_request_conflict: {
    code: "CONFLICT", place: "replace",
    de: "Die Auftragskennung gehört zu einer anderen Eingabe. Lies den Stand neu und verwende für eine neue Absicht eine neue Kennung.",
    en: "The request ID belongs to another command. Reload the state and use a new ID for a new intent.",
  },
  ceremony_version_conflict: {
    code: "CONFLICT", place: "replace",
    de: "Die Bildversion stimmt nicht mehr. Lies den Stand neu und bestätige die gewünschte Wirkung erneut.",
    en: "The display version has changed. Reload the state and confirm the intended effect again.",
  },
  ceremony_input_too_fast: {
    code: "CONFLICT", place: "replace",
    de: "Zwei Eingaben lagen weniger als 400 Millisekunden auseinander. Lies den Stand neu und entscheide erneut.",
    en: "Two commands were less than 400 milliseconds apart. Reload the state and decide again.",
  },
  ceremony_not_allowed: {
    code: "CONFLICT", place: "replace",
    de: "Das gewünschte Bild ist derzeit nicht erreichbar. Prüfe Abschluss, Endplätze und aktuelles Bild.",
    en: "The requested picture is unavailable. Check completion, final places and the current picture.",
  },
  ceremony_version_required: {
    code: "CONFLICT", place: "replace",
    de: "Ein numerisches Rangziel reicht nicht mehr aus. Lies die Bildversion neu und bestätige den nächsten Bildwechsel.",
    en: "A numeric rank target is no longer sufficient. Read the display version and confirm the next picture change.",
  },
  reveal_run_changed: {
    code: "CONFLICT", place: "replace",
    de: "Das Turnier wurde zurückgesetzt. Lade die aktuelle Durchführung und entscheide erneut.",
    en: "The tournament was reset. Reload the current run and decide again.",
  },
  reveal_not_allowed: {
    code: "CONFLICT", place: "replace",
    de: "Diese Freigabe ist jetzt nicht möglich. Einzelne Plätze kannst du nach dem Abschluss im manuellen Modus aufdecken.",
    en: "This release is unavailable now. Individual places can be revealed after finishing in manual mode.",
  },
  reveal_step_conflict: {
    code: "CONFLICT", place: "replace",
    de: "Du kannst nur die nächste Rangstufe aufdecken. Lade den Stand neu und prüfe den nächsten Schritt.",
    en: "Only the next place can be revealed. Reload the ceremony and check the next step.",
  },
  engagement_off: {
    code: "CONFLICT", place: "replace",
    de: "Tipps, Reaktionen und Jubel sind für dieses Turnier derzeit ausgeschaltet.",
    en: "Predictions, reactions and cheers are currently disabled for this tournament.",
  },
  request_key_reused: {
    code: "CONFLICT", place: "replace",
    de: "Dieser Schlüssel gehört zu einem anderen Auftrag. Prüfe zuerst, ob das Turnier bereits angelegt wurde.",
    en: "This key belongs to a different request. Check whether the tournament already exists.",
  },
  live_version_conflict: {
    code: "CONFLICT", place: "replace",
    de: "Der Live-Stand hat sich geändert. Vergleiche deinen Entwurf mit dem aktuellen Lauf und der Version, bevor du erneut speicherst.",
    en: "The live score has changed. Compare your draft with the current run and version before saving again.",
  },
  goals_in_half_time: {
    code: "VALIDATION_FAILED", place: "replace",
    de: "In der Pause lassen sich Tore nicht ändern. Speichere das Tor in der passenden Halbzeit und wechsle dann in die Pause.",
    en: "Goals cannot be changed at half-time. Save the goal in the correct half, then switch to half-time.",
  },
  // The write coordinator could not keep the result of a write that ran (review 1edc32a6,
  // finding 2): the reservation of the key stays until it expires, 24 hours after it was taken.
  // cai.event.26 clone_next creates the next edition of a yearly series; an event without one
  // has nothing to continue (2026-12-06).
  // FPS-1 (finanz-pruefsicherheit v1a § 3, v1b § 3, § 4, v1c § 1): a technical 422 of the finance-service
  // with its own code. The sentence replaces the general "input does not match the action"
  // (place "replace"); the code stays as the reason line.
  booking_date_in_future: { code: "VALIDATION_FAILED", place: "replace", de: "Das Buchungsdatum liegt nach heute. Gebucht wird höchstens zum heutigen Tag.", en: "The booking date lies after today. Entries are booked for today at the latest." },
  season_not_configured: { code: "VALIDATION_FAILED", place: "replace", de: "Der Verein hat noch keinen Saisonbeginn eingestellt. Den Saisonbeginn in den Finanzeinstellungen festlegen.", en: "The club has no season start yet. Set the season start in the finance settings." },
  period_not_ended: { code: "VALIDATION_FAILED", place: "replace", de: "Die Periode ist noch nicht zu Ende. Abschließen lässt sie sich erst nach ihrem letzten Tag.", en: "The period has not ended yet. It can only be closed after its last day." },
  statement_missing: { code: "VALIDATION_FAILED", place: "replace", de: "Für ein Konto mit Bewegungen fehlt der Auszug zum Periodenende. Je Konto den Auszug zum letzten Tag der Periode erfassen.", en: "An account with movements has no statement for the end of the period. Record the statement of the last day of the period for each account." },
  statement_not_at_period_end: { code: "VALIDATION_FAILED", place: "replace", de: "Der Auszug gehört nicht zum letzten Tag der Periode. Den Auszug zum Periodenende erfassen.", en: "The statement does not belong to the last day of the period. Record the statement for the end of the period." },
  statement_difference: { code: "VALIDATION_FAILED", place: "replace", de: "Der Auszug weicht vom berechneten Bestand ab. Die Differenz vorher buchen oder klären, dann erneut abschließen.", en: "The statement differs from the calculated balance. Book or clarify the difference first, then close again." },
  statement_incomplete: { code: "VALIDATION_FAILED", place: "replace", de: "Saldo und Datum des Auszugs gehören zusammen. Beide Felder zusammen angeben.", en: "The balance and the date of a statement belong together. Send both fields." },
  statement_date_outside_period: { code: "VALIDATION_FAILED", place: "replace", de: "Das Datum des Auszugs liegt außerhalb der Periode oder nach heute.", en: "The date of the statement lies outside the period or after today." },
  statement_negative: { code: "VALIDATION_FAILED", place: "replace", de: "Ein Kassensturz unter null ist kein Zählergebnis. Den gezählten Bestand eintragen (0 oder mehr).", en: "A cash count below zero is not a count. Enter the counted amount (0 or more)." },
  // Prüferjahr 2026-12-19 (Befund B-2026-12-19-5-03): refusals met while booking and closing a year.
  plan_not_bookable: { code: "VALIDATION_FAILED", place: "replace", de: "Der Haushaltsplan ist nicht aktiv. Gebucht wird nur in einem aktiven Plan; den Plan aktivieren oder den Plan des richtigen Jahres wählen.", en: "The budget plan is not active. Entries are booked only in an active plan; activate the plan or choose the plan of the right year." },
  receipt_required: { code: "VALIDATION_FAILED", place: "replace", de: "Die Buchung braucht einen Beleg oder eine Begründung für einen Eigenbeleg. Den Beleg anhängen oder die Begründung angeben.", en: "The entry needs a receipt or a reason for a self-issued receipt. Attach the receipt or give the reason." },
  unapproved_entries_in_period: { code: "VALIDATION_FAILED", place: "replace", de: "Im Jahr warten noch Buchungen auf ihre Freigabe. Erst alle Buchungen freigeben, dann abschließen.", en: "Entries of the year still await approval. Approve all entries first, then close." },
  procedure_doc_invalid: { code: "VALIDATION_FAILED", place: "replace", de: "Die Verfahrensdokumentation wurde nicht gespeichert: ein Abschnitt ist unbekannt, zu lang oder unvollständig, oder die Fassung fehlt, auf der die Änderung beruht (base_version_no, 0 für die erste).", en: "The procedure documentation was not saved: a section is unknown, too long or incomplete, or the version the change is based on is missing (base_version_no, 0 for the first)." },
  receipt_file_invalid: { code: "VALIDATION_FAILED", place: "replace", de: "Die Belegdatei gehört nicht zu diesem Verein und Plan oder ist nicht abrufbar. Es wurde nichts angehängt.", en: "The receipt file does not belong to this club and plan or cannot be retrieved. Nothing was attached." },
  // finance-audit-assignment v2 § 8.1, § 8.2, § 8.4 and v2.1 § 8: the auditor without an account. The
  // codes of the session over the audit link reach only the web app; the CLI has no such session (§ 12).
  // Two 503 of the finance-service come as CONFLICT with the client's mark: refused before any write.
  audit_session_invalid: { code: "AUTH_REQUIRED", place: "replace", de: "Die Sitzung über den Prüflink ist beendet oder abgelaufen. Die Prüferin oder der Prüfer öffnet den Prüflink erneut.", en: "The session over the audit link has ended or expired. The auditor opens the audit link again." },
  audit_link_code_wrong: { code: "AUTH_REQUIRED", place: "replace", de: "Der Code zum Prüflink ist falsch. Nach fünf falschen Codes in Folge ist der Link gesperrt.", en: "The code of the audit link is wrong. Five wrong codes in a row lock the link." },
  no_grant: { code: "PERMISSION_DENIED", place: "replace", de: "Dieses Gerät hat keinen Zugang zu den Finanzdaten des Vereins. Jemand aus der Finanzverwaltung muss es erst freigeben.", en: "This device has no access to the finance data of the club. Someone who manages the finances has to approve it first." },
  audit_link_four_eyes: { code: "PERMISSION_DENIED", place: "replace", de: "Dieses Gerät darf nur eine andere Person freigeben: Wer den Code des Prüflinks kennt, gibt es nicht selbst frei (Vier-Augen-Prinzip).", en: "Only another person may approve this device: whoever knows the code of the audit link does not approve it (four-eyes principle)." },
  audit_remark_not_yours: { code: "PERMISSION_DENIED", place: "replace", de: "Eine Prüfbemerkung zieht nur zurück, wer sie geschrieben hat.", en: "Only the author withdraws an audit remark." },
  audit_link_not_found: { code: "NOT_FOUND", place: "replace", de: "Diesen Prüflink gibt es nicht. Den Link aus der letzten E-Mail vollständig öffnen.", en: "This audit link does not exist. Open the complete link from the latest e-mail." },
  audit_device_not_found: { code: "NOT_FOUND", place: "replace", de: "Dieses Gerät gehört nicht zu dieser Zuweisung oder wurde schon entfernt.", en: "This device does not belong to this assignment or was removed already." },
  audit_remark_not_found: { code: "NOT_FOUND", place: "replace", de: "Diese Prüfbemerkung gibt es nicht.", en: "This audit remark does not exist." },
  audit_link_expired: { code: "CONFLICT", place: "replace", de: "Der Prüflink gilt nicht mehr: Er ist abgelaufen, wurde ersetzt oder die Prüfung ist beendet.", en: "The audit link is no longer valid: it expired, was replaced or the audit has ended." },
  audit_link_locked: { code: "CONFLICT", place: "replace", de: "Der Prüflink ist nach zu vielen falschen Codes gesperrt. Mit reissue einen neuen Link mit neuem Code senden.", en: "The audit link is locked after too many wrong codes. Send a new link with a new code with reissue." },
  audit_link_device_limit: { code: "CONFLICT", place: "replace", de: "Für diese Zuweisung sind schon drei Geräte angemeldet. Erst ein Gerät entfernen, dann das neue anmelden.", en: "Three devices are registered for this assignment already. Remove one before registering another." },
  audit_link_device_removed: { code: "CONFLICT", place: "replace", de: "Dieses Gerät wurde entfernt und lässt sich mit demselben Schlüssel nicht wieder anmelden. Die Person braucht einen neuen Geräteschlüssel: den Prüflink in einem anderen Browser oder Browserprofil öffnen und dort anmelden.", en: "This device was removed and cannot register again with the same key. The person needs a new device key: open the audit link in another browser or browser profile and register there." },
  audit_session_recheck_required: { code: "CONFLICT", place: "replace", de: "Das Konto zur E-Mail-Adresse hat sich seit dem Öffnen des Prüflinks geändert. Die Person meldet sich ab und öffnet den Prüflink erneut.", en: "The account behind the e-mail address changed since the audit link was opened. The person signs out and opens the audit link again." },
  audit_bundle_running: { code: "CONFLICT", place: "replace", de: "Für diese Person entstehen gerade schon Prüfunterlagen. Warten, bis der Download fertig ist.", en: "Audit documents are being prepared for this person already. Wait until the download has finished." },
  audit_auditor_name_similar: { code: "CONFLICT", place: "replace", de: "Für diesen Plan ist schon eine Person mit ähnlichem Namen zugewiesen. Erst nachsehen: „comvenio finance run audit-assignment list --kinds ACCOUNT,LINK“. Ist es dieselbe Person, etwa aus einem Versuch mit unklarem Ausgang, nicht noch einmal anlegen: extend gibt mehr Zeit, und einer Person ohne Konto sendet reissue einen neuen Link mit neuem Code. Nur für eine andere Person mit --confirm-similar-name (confirm_similar_name: true) erneut anlegen.", en: "A person with a similar name is assigned to this plan already. Look first: \"comvenio finance run audit-assignment list --kinds ACCOUNT,LINK\". If it is the same person, for example from an attempt with an unclear outcome, do not create the assignment again: extend gives more time, and reissue sends a person without an account a new link with a new code. Only for another person create it again with --confirm-similar-name (confirm_similar_name: true)." },
  audit_assignment_exists: { code: "CONFLICT", place: "replace", de: "Diese Person ist für diesen Plan schon zugewiesen; „comvenio finance run audit-assignment list --kinds ACCOUNT,LINK“ zeigt die Zuweisung. Mehr Zeit gibt extend. Fehlt einer Person ohne Konto der Link oder der Code, sendet reissue einen neuen Link mit neuem Code.", en: "This person is assigned to this plan already; \"comvenio finance run audit-assignment list --kinds ACCOUNT,LINK\" shows the assignment. extend gives more time. If a person without an account lacks the link or the code, reissue sends a new link with a new code." },
  audit_link_use_reissue: { code: "CONFLICT", place: "replace", de: "Für eine Person ohne Konto gibt es keinen erneuten Hinweis. Mit reissue einen neuen Prüflink mit neuem Code senden.", en: "The notice is not sent again to a person without an account. Send a new audit link with a new code with reissue." },
  audit_assignment_not_link: { code: "CONFLICT", place: "replace", de: "Diese Zuweisung gehört zu einem Mitglied mit Konto und hat keinen Prüflink. Den Hinweis sendet notice erneut.", en: "This assignment belongs to a member with an account and has no audit link. notice sends the notice again." },
  audit_remark_limit: { code: "CONFLICT", place: "replace", de: "Mehr Prüfbemerkungen nimmt diese Zuweisung nicht an: höchstens 100, davon 50 offene.", en: "This assignment takes no more audit remarks: at most 100, 50 of them open." },
  audit_remark_closed: { code: "CONFLICT", place: "replace", de: "Die Prüfbemerkung ist schon zurückgezogen oder beantwortet und lässt sich nicht mehr ändern.", en: "The audit remark was withdrawn or answered already and can no longer be changed." },
  audit_remark_answered: { code: "CONFLICT", place: "replace", de: "Die Prüfbemerkung hat schon eine Antwort; je Bemerkung gibt es genau eine.", en: "The audit remark has an answer already; there is exactly one per remark." },
  // The connector's own refusal (nothing sent): create without an account and reissue answer with the code.
  audit_link_code_cli_only: { code: "CONFLICT", place: "replace", de: "Es wurde nichts angelegt oder gesendet. Der Code des Prüflinks erscheint nicht in KI-Assistenten; eine Person ohne Konto zuweisen oder ihren Prüflink neu senden geht nur in der Web-App unter Finanzen oder im CLI mit „comvenio finance run audit-assignment“.", en: "Nothing was created or sent. The code of the audit link does not appear in AI assistants; assigning a person without an account or sending their audit link again works only in the web app under finances or in the CLI with \"comvenio finance run audit-assignment\"." },
  audit_link_not_configured: { code: "CONFLICT", place: "replace", de: "Es wurde nichts geschrieben. Prüflinks sind in dieser Umgebung noch nicht eingerichtet; bitte den Support von Comvenio informieren.", en: "Nothing was written. Audit links are not set up in this environment yet; please tell the Comvenio support." },
  user_service_unavailable: { code: "CONFLICT", place: "replace", de: "Es wurde nichts geschrieben. Ob zur E-Mail-Adresse ein Konto gehört, ließ sich gerade nicht prüfen; bitte in einigen Minuten erneut versuchen.", en: "Nothing was written. Whether an account belongs to the e-mail address could not be checked just now; try again in a few minutes." },
  // member_service_unavailable on create, reissue and extend, finance_right_unavailable on create, named by the client: refused before any write.
  audit_member_check_unavailable: { code: "CONFLICT", place: "replace", de: "Es wurde nichts geschrieben. Rechte und Mitgliedschaft ließen sich gerade nicht prüfen; bitte in einigen Minuten erneut versuchen.", en: "Nothing was written. Rights and membership could not be checked just now; try again in a few minutes." },
  // An unknown outcome of the two steps whose answer carries the code: the way on, chosen by the connector.
  audit_link_create_unknown: { code: "OUTCOME_UNKNOWN", place: "cause", next_command: "comvenio finance run audit-assignment list --kinds LINK", de: "Ob die Person schon zugewiesen ist, ist offen. Nicht noch einmal anlegen, auch nicht mit --confirm-similar-name, sondern erst nachsehen: „comvenio finance run audit-assignment list --kinds LINK“. Steht die Person dort, fehlt nur der Code: „comvenio finance run audit-assignment reissue <zuweisungs-id>“ sendet einen neuen Link und zeigt einen neuen Code. Steht sie auch nach einer Minute nicht dort, create mit neuem Idempotenzschlüssel wiederholen.", en: "Whether the person is assigned already is open. Do not create the assignment again, not with --confirm-similar-name either, but look first: \"comvenio finance run audit-assignment list --kinds LINK\". If the person is listed, only the code is missing: \"comvenio finance run audit-assignment reissue <assignment-id>\" sends a new link and shows a new code. If the person is still not listed after a minute, repeat create with a new idempotency key." },
  audit_link_reissue_unknown: { code: "OUTCOME_UNKNOWN", place: "cause", next_command: "comvenio finance run audit-assignment list --kinds LINK", de: "Ob der neue Prüflink schon gilt, ist offen; seinen Code zeigt keine Antwort mehr. Erst nachsehen: „comvenio finance run audit-assignment list --kinds LINK“ nennt, wann der Link entstand und wie oft er neu gesendet wurde. Danach „comvenio finance run audit-assignment reissue <zuweisungs-id>“ mit neuem Idempotenzschlüssel noch einmal ausführen: Das ersetzt den Link und zeigt einen neuen Code. Je Zuweisung geht das höchstens fünfmal.", en: "Whether the new audit link is valid already is open; no answer shows its code any more. Look first: \"comvenio finance run audit-assignment list --kinds LINK\" names when the link was made and how often it was sent again. Then run \"comvenio finance run audit-assignment reissue <assignment-id>\" once more with a new idempotency key: it replaces the link and shows a new code. That works at most five times per assignment." },
  // Expense claims and the repeated analysis (cai.finance.25.entry_correction): the way on after an unknown
  // outcome, chosen by the connector, and the limit of three analyses per receipt (429).
  receipt_analyze_unknown: { code: "OUTCOME_UNKNOWN", place: "cause", next_command: "comvenio finance beleg-liste --status all", de: "Ob die Auswertung läuft, ist offen. Erst nachsehen: „comvenio finance beleg-show <beleg-id>“. Steht der Beleg auf PROCESSING, läuft sie; ein weiterer Aufruf verbraucht eine der drei Auswertungen je Beleg.", en: "Whether the analysis is running is open. Check first: \"comvenio finance beleg-show <beleg-id>\". If the receipt is PROCESSING, it is running; another call uses up one of the three analyses per receipt." },
  receipt_approve_claim_unknown: { code: "OUTCOME_UNKNOWN", place: "cause", next_command: "comvenio finance beleg-liste --status all", de: "Ob die Auslage anerkannt ist, ist offen. Erst nachsehen: „comvenio finance beleg-show <beleg-id>“. Steht der Beleg auf APPROVED, ist sie anerkannt; ist er noch offen, eine neue Vorschau erstellen.", en: "Whether the claim is approved is open. Check first: \"comvenio finance beleg-show <beleg-id>\". If the receipt is APPROVED, it is approved; if it is still open, create a new preview." },
  expense_claim_settle_unknown: { code: "OUTCOME_UNKNOWN", place: "cause", next_command: "comvenio finance beleg-liste --status all", de: "Ob die Erstattung gebucht ist, ist offen. Das Geld nicht noch einmal auszahlen, sondern erst nachsehen: „comvenio finance beleg-show <beleg-id>“. Steht der Beleg auf BOOKED, ist sie gebucht; steht er noch auf APPROVED, nach etwa fünf Minuten eine neue Vorschau erstellen. Zeigt er dabei pending_action, genau dessen Angaben verwenden, auch an einem späteren Tag: denselben Tag (settled_on) und dasselbe Geldkonto (money_account_id).", en: "Whether the payout is booked is open. Do not pay the money again, check first: \"comvenio finance beleg-show <beleg-id>\". If the receipt is BOOKED, it is booked; if it is still APPROVED, create a new preview after about five minutes. If it shows pending_action, use exactly its input, on a later day too: the same day (settled_on) and the same money account (money_account_id)." },
  // finance-service #212 (receipt-capture v1.1 § 4): a claim is paid once and never with more than is open;
  // the same code answers the payout, an entry by hand, its change or reversal and the attachment of a receipt.
  claim_maybe_paid: { code: "CONFLICT", place: "replace", de: "Diese Auslage ist vielleicht schon bezahlt: Ihre Auszahlung wurde storniert, und seither steht im Journal der Abteilung mindestens eine Ausgabe, die zu keiner Auslage gehört. Genannt wird jede davon, auch wenn Betrag oder Text nicht passen. Ob eine davon die Auszahlung war, entscheidet ein Mensch, nie ein Assistent. Wenn ja, den Beleg mit receipt_attach an diese Buchung hängen. Wenn nein, expense_claim_settle mit der Kennung jeder genannten Buchung in not_paid_by erneut aufrufen.", en: "This claim may be paid already: its payout was reversed, and since then the journal of the department holds at least one expense that belongs to no claim. Every one of them is named, even if its amount or text does not fit. Whether one of them was the payout is for a person to decide, never for an assistant. If yes, attach the receipt to that entry with receipt_attach. If no, call expense_claim_settle again with the id of every named entry in not_paid_by." },
  claim_nothing_open: { code: "CONFLICT", place: "replace", de: "Es wurde nichts gebucht: Von dieser Auslage ist nichts mehr offen, der anerkannte Betrag ist schon gebucht. Das Geld nicht noch einmal auszahlen. Den Stand neu laden: „comvenio finance beleg-show <beleg-id>“ zeigt die Buchungen der Auslage.", en: "Nothing was booked: nothing of this claim is open any more, the approved amount is booked already. Do not pay the money again. Load the state again: \"comvenio finance beleg-show <beleg-id>\" shows the entries of the claim." },
  // Two answers of every way that puts a receipt on an entry: the receipt lies in the inbox (also a rejected one, a claim before
  // its payout or open again), or it is the receipt of a claim and the entry is higher than what is open of it.
  receipt_scan_open: { code: "CONFLICT", place: "replace", de: "Es wurde nichts gebucht und nichts geändert. Dieser Beleg liegt im Belegeingang, ist keiner Buchung zugeordnet und wird nur von dort zugeordnet: eine Auslage mit receipt_approve_claim anerkennen und mit expense_claim_settle erstatten, einen Beleg des Vereins mit receipt_book buchen. Steht die Buchung schon im Journal, den Beleg mit receipt_attach an sie hängen. Ein abgelehnter Beleg lässt sich nicht mehr zuordnen: Die Datei neu hochladen und die neue Datei verwenden.", en: "Nothing was booked and nothing was changed. This receipt lies in the receipt inbox, is assigned to no entry and is assigned only from there: approve an expense claim with receipt_approve_claim and pay it out with expense_claim_settle, book a receipt of the club with receipt_book. If the entry is in the journal already, attach the receipt to it with receipt_attach. A rejected receipt cannot be assigned any more: upload the file again and use the new file." },
  claim_receipt_overbooked: { code: "CONFLICT", place: "replace", de: "Es wurde nichts gebucht und nichts geändert. Der Beleg gehört zu einer Auslage: Jede Ausgabe mit diesem Beleg zählt als ihre Auszahlung, und dieser Betrag ist höher als das, was von der Auslage noch offen ist. Gehört die Ausgabe nicht zur Auslage, braucht sie ihren eigenen Beleg. Ist eine vorhandene Auszahlung falsch, zuerst sie mit reverse stornieren und die Auslage dann mit expense_claim_settle neu erstatten.", en: "Nothing was booked and nothing was changed. The receipt belongs to an expense claim: every expense with this receipt counts as its payout, and this amount is higher than what is still open of the claim. If the expense does not belong to the claim, it needs its own receipt. If an existing payout is wrong, reverse it with reverse first, then pay the claim out again with expense_claim_settle." },
  claim_amount_changed: { code: "CONFLICT", place: "replace", de: "Der offene Betrag der Auslage hat sich gerade geändert, etwa durch eine Berichtigung, eine Buchung oder ein Storno. Eine neue Vorschau erstellen: Sie zeigt den neuen Betrag.", en: "The open amount of the claim changed just now, for example by a correction, an entry or a reversal. Create a new preview: it shows the new amount." },
  claim_busy: { code: "CONFLICT", place: "replace", de: "Über die Auslage, zu der diese Buchung gehört, wird gerade entschieden. Es wurde nichts geändert. In einem Moment mit denselben Angaben erneut versuchen.", en: "The expense claim this entry belongs to is being decided right now. Nothing was changed. Try again in a moment with the same input." },
  entry_pays_other_claim: { code: "CONFLICT", place: "replace", de: "Diese Buchung bezahlt schon eine andere Auslage. Es wurde nichts geändert. Eine andere Buchung wählen oder die Auslage mit expense_claim_settle erstatten.", en: "This entry pays another expense claim already. Nothing was changed. Choose another entry or pay the claim out with expense_claim_settle." },
  // The attachment repeated: done already, so the sentence speaks of no failure.
  entry_pays_claim_already: { code: "CONFLICT", place: "replace", de: "Diese Buchung ist der Auslage schon zugeordnet, dieser Schritt ist erledigt. Es wurde nichts geändert. Den Stand mit den Buchungen der Auslage zeigt „comvenio finance beleg-show <beleg-id>“.", en: "This entry is assigned to the claim already, this step is done. Nothing was changed. \"comvenio finance beleg-show <beleg-id>\" shows the state with the entries of the claim." },
  entry_no_payout: { code: "CONFLICT", place: "replace", de: "Diese Buchung bezahlt keine Auslage: Sie ist eine Umbuchung zwischen Konten oder Abteilungen oder eine Bestandskorrektur, das Geld bleibt im Verein. Es wurde nichts geändert. Eine andere Buchung wählen oder die Auslage mit expense_claim_settle erstatten.", en: "This entry pays no expense claim: it is a transfer between accounts or departments or a corrected opening balance, the money stays in the club. Nothing was changed. Choose another entry or pay the claim out with expense_claim_settle." },
  amount_mismatch: { code: "CONFLICT", place: "replace", de: "Der Betrag der Buchung passt nicht zu ihrer Auslage. Eine eingereichte Auslage braucht eine Ausgabe über genau ihren Betrag, eine anerkannte höchstens den Betrag, der noch offen ist. Wurde mehr ausgezahlt, zuerst den anerkannten Betrag mit receipt_approve_claim berichtigen. Ist die Auslage schon erstattet, zuerst ihre Buchung mit reverse stornieren, dann mit receipt_approve_claim berichtigen und mit expense_claim_settle neu erstatten.", en: "The amount of the entry does not fit its expense claim. A submitted claim needs an expense of exactly its amount, an approved one at most the amount that is still open. If more was paid out, correct the approved amount with receipt_approve_claim first. If the claim is paid already, reverse its entry with reverse first, then correct it with receipt_approve_claim and pay it out again with expense_claim_settle." },
  settlement_account_invalid: { code: "CONFLICT", place: "replace", de: "Eine Auslage bezahlt nur eine Buchung auf einer Kasse oder einem Bankkonto. Ein solches Geldkonto angeben oder eine andere Buchung wählen.", en: "Only an entry on a cash box or a bank account pays an expense claim. Give such a money account or choose another entry." },
  analysis_limit_reached: { code: "RATE_LIMITED", place: "replace", de: "Dieser Beleg wurde schon dreimal ausgewertet, mehr geht je Beleg nicht; Warten hebt die Grenze nicht auf. Den Beleg von Hand zuordnen: buchen, anhängen oder als Auslage anerkennen.", en: "This receipt was analyzed three times already, more is not possible per receipt; waiting does not lift the limit. Assign the receipt by hand: book it, attach it or approve it as an expense claim." },
  // finance-audit-assignment v2.2 § 5 no. 3: approving a removed, foreign or unknown device.
  device_unknown: { code: "VALIDATION_FAILED", place: "replace", de: "Dieses Gerät ist im Verein nicht angemeldet: Es wurde entfernt, gehört zu einem anderen Verein oder die Kennung stimmt nicht. „comvenio finance grant“ listet die Geräte, die auf Zugang warten.", en: "This device is not registered in the club: it was removed, belongs to another club or the id is wrong. \"comvenio finance grant\" lists the devices that wait for access." },
  // The connector's own refusal (nothing sent): switching the four-eyes rule off needs a confirmation.
  // Named as "action call": an older CLI confirms "finance run settings four_eyes_off" by itself.
  audit_link_four_eyes_off_confirm: { code: "VALIDATION_FAILED", place: "replace", de: "Es wurde nichts geändert. Das Vier-Augen-Prinzip schaltet update nicht ab, das braucht eine Bestätigung: „comvenio action call cai.finance.23.settings --input '{\"operation\":\"four_eyes_off\"}'“ zeigt erst die Folgen. Die anderen Einstellungen ohne audit_link_four_eyes senden.", en: "Nothing was changed. update does not switch the four-eyes principle off, that needs a confirmation: \"comvenio action call cai.finance.23.settings --input '{\"operation\":\"four_eyes_off\"}'\" shows the consequences first. Send the other settings without audit_link_four_eyes." },
  device_id_required: { code: "VALIDATION_FAILED", place: "replace", de: "Zum Entsperren über den Prüflink fehlt die Kennung des Geräts. Den Prüflink im angemeldeten Browser neu laden.", en: "The id of the device is missing for unlocking over the audit link. Reload the audit link in the registered browser." },
  audit_link_approval_declaration_required: { code: "VALIDATION_FAILED", place: "replace", de: "Ein Gerät einer Person ohne Konto gibt nur frei, wer dabei die Erklärung bestätigt. Das geht in der Web-App unter Finanzen, nicht im CLI.", en: "A device of a person without an account is approved only together with the declaration. Do it in the web app under finances, not in the CLI." },
  audit_independence_declaration_required: { code: "VALIDATION_FAILED", place: "replace", de: "Als geprüft bestätigt nur, wer dabei die eigene Unabhängigkeit erklärt. Das geht in der Web-App, nicht im CLI.", en: "Confirming the audit needs the person's own declaration of independence. Do it in the web app, not in the CLI." },
  audit_assignee_ambiguous: { code: "VALIDATION_FAILED", place: "replace", de: "Genau eine Person angeben: ein Mitglied mit Konto (user_id) oder eine Person ohne Konto (Name, E-Mail und Beschluss).", en: "Name exactly one person: a member with an account (user_id) or a person without an account (name, e-mail and appointment)." },
  audit_auditor_invalid: { code: "VALIDATION_FAILED", place: "replace", de: "Die Person ohne Konto braucht einen Namen (2 bis 120 Zeichen, ohne unsichtbare Zeichen) und eine gültige E-Mail-Adresse.", en: "A person without an account needs a name (2 to 120 characters, without invisible characters) and a valid e-mail address." },
  audit_appointment_required: { code: "VALIDATION_FAILED", place: "replace", de: "Der Beschluss, mit dem die Person bestellt wurde, fehlt oder ist zu kurz oder zu lang (3 bis 300 Zeichen).", en: "The resolution that appointed the person is missing, too short or too long (3 to 300 characters)." },
  audit_remark_text_invalid: { code: "VALIDATION_FAILED", place: "replace", de: "Der Text der Prüfbemerkung oder der Antwort braucht 5 bis 2000 Zeichen.", en: "The text of the audit remark or of its answer needs 5 to 2000 characters." },
  audit_remark_entry_invalid: { code: "VALIDATION_FAILED", place: "replace", de: "Die Buchung zur Prüfbemerkung gehört nicht zum geprüften Haushaltsplan.", en: "The entry named in the audit remark does not belong to the audited budget plan." },
  kinds_invalid: { code: "VALIDATION_FAILED", place: "replace", de: "Eine Art in kinds ist unbekannt: list nimmt ACCOUNT und LINK, access_events die Arten des Protokolls (etwa READ, BUNDLE, DEVICE_APPROVED).", en: "A kind in kinds is unknown: list takes ACCOUNT and LINK, access_events the kinds of the protocol (such as READ, BUNDLE, DEVICE_APPROVED)." },
  audit_link_rate_limited: { code: "RATE_LIMITED", place: "replace", de: "Zu viele Versuche am Prüflink. Kurz warten und den Code dann erneut eingeben.", en: "Too many attempts at the audit link. Wait a little and enter the code again." },
  audit_link_reissue_limit: { code: "RATE_LIMITED", place: "replace", de: "Der Prüflink dieser Zuweisung wurde schon fünfmal neu gesendet; Warten hebt die Grenze nicht auf. Die Zuweisung beenden und die Person neu zuweisen.", en: "The audit link of this assignment was sent again five times already; waiting does not lift the limit. End the assignment and assign the person again." },
  member_service_unavailable: { code: "UPSTREAM_UNAVAILABLE", place: "replace", de: "Rechte und Mitgliedschaft ließen sich gerade nicht prüfen. Bitte in einigen Minuten erneut versuchen.", en: "Rights and membership could not be checked just now. Try again in a few minutes." },
  audit_log_unavailable: { code: "UPSTREAM_UNAVAILABLE", place: "replace", de: "Der Zugriff ließ sich nicht protokollieren und wurde deshalb nicht ausgeführt. Bitte später erneut versuchen.", en: "The access could not be recorded and was therefore not carried out. Try again later." },
  event_not_in_yearly_series: {
    code: "VALIDATION_FAILED",
    de: "Das Event gehört zu keiner Jahresserie. Mit cai.event.08 promote_yearly wird es zur Jahresserie; danach legt clone_next die nächste Ausgabe an.",
    en: "The event does not belong to a yearly series. cai.event.08 promote_yearly turns it into one; clone_next then creates the next edition.",
  },
  write_result_not_stored: {
    code: "OUTCOME_UNKNOWN",
    de: "Ihr Ergebnis konnte nicht festgehalten werden: Ein Aufruf mit demselben Idempotenzschlüssel bleibt bis zu 24 Stunden ab dem ersten Aufruf gesperrt und wird erst danach wieder ausgeführt.",
    en: "Its result could not be kept: a call with the same idempotency key stays blocked for up to 24 hours from the first call and only runs again after that.",
  },
  // A later step of the action failed after an earlier write step had succeeded (review
  // 455a784d, finding 2): part of the action is written, so the key stays held as well.
  write_step_partial: {
    code: "OUTCOME_UNKNOWN",
    de: "Ein Teil der Aktion wurde bereits geschrieben: Ein Aufruf mit demselben Idempotenzschlüssel bleibt bis zu 24 Stunden ab dem ersten Aufruf gesperrt und wird erst danach wieder ausgeführt.",
    en: "Part of the action was already written: a call with the same idempotency key stays blocked for up to 24 hours from the first call and only runs again after that.",
  },
  // finance-service 503 recording_clock_behind, read as CONFLICT by the client (steuerprofil v2.9
  // § 6, § 7): the service wrote nothing, its clock lay before or on a recording the step builds
  // on; the same call can be sent again later.
  // event-service page skeleton (event-seite-geruest v1 § 2.2, § 8, § 9.5): 503 read as CONFLICT
  // by the client, the service refused before it wrote anything.
  scaffold_writes_disabled: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Das Gestalten freier Eventseiten ist zurzeit gesperrt; die Seite zeigt weiter ihren bisherigen Stand.", en: "Nothing was written. Designing free event pages is locked at the moment; the page keeps showing its current state." },
  // 3D site plan (event-lageplan-3d v1 § 3): 503 read as CONFLICT, the service checked the files
  // before it stored anything; 413 the model file is larger than 6 MiB.
  file_check_unavailable: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Die Prüfung der Dateien war nicht erreichbar; bitte in einigen Minuten erneut senden.", en: "Nothing was written. The file check could not be reached; send it again in a few minutes." },
  // event-lageplan-3d v3 § 7.2: names of festival roles in the model file are refused until the service can lock the file itself.
  "plan_3d_invalid: persons_unavailable": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Namen von Personen im 3D-Modell (model_persons) sind noch nicht möglich: Comvenio kann die Modelldatei beim Widerruf einer Einwilligung noch nicht selbst sperren. Das Modell ohne model_persons und ohne Namen setzen.", en: "Nothing was changed. Names of persons in the 3D model (model_persons) are not possible yet: Comvenio cannot lock the model file itself when a consent is withdrawn. Set the model without model_persons and without names." },
  "plan_3d_invalid: persons": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Mindestens eine Rolle in model_persons gehört nicht zu diesem Fest. Nur Festrollen dieses Fests (cai.event.40 get) nennen.", en: "Nothing was changed. At least one role in model_persons does not belong to this festival. Name only festival roles of this festival (cai.event.40 get)." },
  // event-lageplan-3d v3 § 2.2, § 2.6, § 11: the surroundings of a 3D plan.
  surroundings_version_conflict: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Die Umgebung wurde inzwischen geändert oder es gibt sie schon. Mit show neu lesen und den neuen etag als expected_etag mitgeben (die Erstanlage mit create: true).", en: "Nothing was written. The surroundings changed in the meantime or already exist. Read them again with show and pass the new etag as expected_etag (the first set with create: true)." },
  surroundings_unknown_service: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Comvenio kennt die Umgebung eines Plans an dieser Stelle noch nicht.", en: "Nothing was written. Comvenio does not know the surroundings of a plan here yet." },
  // event-lageplan-3d v3.2 § 1, § 6: the sponsor surfaces of a 3D plan.
  surfaces_version_conflict: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Die Flächen wurden inzwischen geändert. Mit show neu lesen und den neuen etag als expected_etag mitgeben.", en: "Nothing was written. The surfaces changed in the meantime. Read them again with show and pass the new etag as expected_etag." },
  surfaces_unknown_service: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Comvenio kennt die Sponsorflächen eines Plans an dieser Stelle noch nicht.", en: "Nothing was written. Comvenio does not know the sponsor surfaces of a plan here yet." },
  surroundings_origin_unconfirmed: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Der Plan hat eine Umgebung, deren Orte und Wege in Metern zum Ursprung des Modells stehen. Mit origin_unchanged: true bestätigen, dass das neue Modell denselben Ursprung und dieselbe Nordrichtung hat, sonst die Umgebung neu setzen.", en: "Nothing was written. The plan has surroundings whose places and ways are in metres from the model's origin. Confirm with origin_unchanged: true that the new model has the same origin and north, or set the surroundings again." },
  // event-festival-public-sections v3 § 1.2, § 2.2 and guest-clubs v5 § 1.2: the service's own refusals, as fixed codes.
  parade_role_not_in_festival: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Eine Rolle in role_ids gehört nicht zu diesem Fest oder ist gelöscht. Nur Festrollen dieses Fests nennen (cai.event.40 get).", en: "Nothing was changed. A role in role_ids does not belong to this festival or is deleted. Name only festival roles of this festival (cai.event.40 get)." },
  parade_route_without_anchor: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. start_text und end_text brauchen eine Route: day_event_id, start_at, map_plan_id, polyline oder assembly_text.", en: "Nothing was changed. start_text and end_text need a route: day_event_id, start_at, map_plan_id, polyline or assembly_text." },
  // club-data-read v1 § 4.2, § 4.4: refusals of the release for Comvenio Studio (club-service, after
  // manage_club_settings as a real club role); share_changed is the connector's own stop before a write.
  space_taken: { code: "CONFLICT", de: "Es wurde nichts freigegeben. Diese Bereichskennung gehört schon einem anderen Verein. Die Kennung aus dem Studio-Bereich eures Vereins nehmen.", en: "Nothing was released. This space id already belongs to another club. Use the id shown in your club's Studio space." },
  share_source_unknown: { code: "VALIDATION_FAILED", de: "Es wurde nichts freigegeben. Eine Quelle steht nicht im Register der Freigabe.", en: "Nothing was released. A source is not in the register of the release." },
  source_unknown: { code: "VALIDATION_FAILED", de: "Es wurde nichts freigegeben. Eine Quelle wird auf dieser Umgebung noch nicht angeboten; die Freigabe ohne sie senden.", en: "Nothing was released. A source is not offered on this environment yet; send the release without it." },
  share_not_found: { code: "NOT_FOUND", de: "Der Verein hat keine aktive Freigabe für Comvenio Studio.", en: "The club has no active release for Comvenio Studio." },
  share_changed: { code: "CONFLICT", de: "Es wurde nichts gesendet. Die Freigabe für Comvenio Studio wurde seit der Vorschau geändert; Vorschau neu erzeugen.", en: "Nothing was sent. The release for Comvenio Studio changed since the preview; create the preview again." },
  // comvenio-sign-in v3 § 4.9, § 6: refusals of the club switch for the sign-in with Comvenio Studio;
  // permission_conflict is the connector's own stop before a write.
  notice_outdated: { code: "CONFLICT", de: "Es wurde nichts gesendet. Der Text für die Vereinsleitung hat sich geändert; mit cai.club.45.studio_sign_in_permission_get neu lesen und die Vorschau neu erzeugen.", en: "Nothing was sent. The text for the club board changed; read it again with cai.club.45.studio_sign_in_permission_get and create the preview again." },
  permission_not_found: { code: "NOT_FOUND", de: "Der Verein hat keine aktive Erlaubnis für die Anmeldung mit Comvenio.", en: "The club has no active permission for the sign-in with Comvenio." },
  permission_conflict: { code: "CONFLICT", de: "Es wurde nichts gesendet. Die Erlaubnis für die Anmeldung mit Comvenio wurde seit der Vorschau geändert; Vorschau neu erzeugen.", en: "Nothing was sent. The permission for the sign-in with Comvenio changed since the preview; create the preview again." },
  // festival-roles v1 § 3.1 Nr. 1, § 6, § 10.4: role types of a festival and templates of the club.
  festival_role_types_unavailable: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Festrollen-Arten nicht verfügbar (Dienst zu alt). Festrollen nur mit dem alten Rollenschlüssel (role) setzen oder warten, bis der Dienst sie kennt.", en: "Nothing was written. Festival role types are not available (service too old). Set festival roles only with the old role key (role), or wait until the service knows them." },
  festival_role_type_has_persons: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Eine Festrolle, die entfallen soll, hat noch Personen. Die Personen zuerst mit cai.event.40 set einer anderen Festrolle zuordnen oder entfernen, dann die Arten neu lesen und setzen.", en: "Nothing was written. A festival role that is to go still has persons. First move them to another festival role or remove them with cai.event.40 set, then read the types again and set them." },
  festival_role_templates_other_club: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Festrollen-Vorlagen gibt es nur für den angemeldeten Verein.", en: "Nothing was written. Festival role templates exist only for the signed-in club." },
  // guest-clubs v6 § 6.7, § 11; public-sections v4 § 1.3, § 4; catering v4.2 § 2.2, § 4; lageplan-3d v5 § 1.
  guest_service_too_old: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Dienst zu alt: Der Festdienst kennt diese Angaben für Gastvereine noch nicht (cai.event.29 capabilities). Später erneut senden oder die Angaben weglassen.", en: "Nothing was written. Service too old: the festival service does not know these guest-club fields yet (cai.event.29 capabilities). Send again later or leave the fields out." },
  guest_plan_not_in_festival: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Der Plan gehört nicht zu diesem Fest oder einem seiner Festtage.", en: "Nothing was written. The plan does not belong to this festival or one of its festival days." },
  parade_assembly_other_group: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Treffzeit und Aufstellort der genannten Positionen gehören zu einer anderen Gruppe. Für diese Gruppen assembly_at, assembly_plan_id und assembly_place_id ausdrücklich setzen oder mit null leeren.", en: "Nothing was written. The assembly time and place of the named positions belong to another group. Set assembly_at, assembly_plan_id and assembly_place_id for these groups explicitly or clear them with null." },
  parade_assembly_dropped: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Die Gruppen an den genannten Positionen fehlen, haben aber Treffzeit oder Aufstellort. Die Gruppen mitsenden oder ihre Kennungen in confirm_drop_assembly_group_ids bestätigen.", en: "Nothing was written. The groups at the named positions are missing but have an assembly time or place. Send them along or confirm their ids in confirm_drop_assembly_group_ids." },
  meal_service_lost: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Ausgabe und Hinweis der genannten Mahlzeiten gingen verloren. Die Mahlzeiten mit id senden oder in confirm_drop_meal_ids bestätigen.", en: "Nothing was written. The serving data and note of the named meals would be lost. Send the meals with their id or confirm them in confirm_drop_meal_ids." },
  guest_surroundings_ids_taken: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Eine Kennung eines Gast-Orts oder Gast-Wegs gibt es schon in der öffentlichen Umgebung dieses Plans. Bitte eine andere Kennung wählen.", en: "Nothing was written. An id of a guest place or guest way already exists in the public surroundings of this plan. Choose another id." },
  guest_surroundings_main_plan_only: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Eine Gast-Umgebung gibt es nur an Hauptplänen, nicht an Detailplänen.", en: "Nothing was written. Guest surroundings exist only on main plans, not on detail plans." },
  cloth_color_invalid: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Die Tischdeckenfarbe bitte als #rrggbb senden; \"\" setzt auf die Vereinsfarbe zurück.", en: "Nothing was changed. Send the table cloth colour as #rrggbb; \"\" resets it to the club colour." },
  plan_3d_too_large: { code: "VALIDATION_FAILED", de: "Das 3D-Modell ist größer als 6 MiB. Bitte Texturen verkleinern oder das Modell vereinfachen.", en: "The 3D model is larger than 6 MiB. Shrink its textures or simplify the model." },
  design_check_unavailable: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Die Prüfung des Gerüsts war nicht erreichbar; bitte in einigen Minuten erneut senden.", en: "Nothing was written. The skeleton check could not be reached; send it again in a few minutes." },
  // event-seite-geruest v3 § 2, § 5: phase skeletons are not released yet (503 read as CONFLICT,
  // nothing written); delete without a phase while phase skeletons exist; the CLI stops a delete
  // with a phase itself when the service answers without phases.
  scaffold_phases_disabled: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Gerüste je Phase sind noch nicht freigegeben; das allgemeine Gerüst lässt sich weiter bearbeiten.", en: "Nothing was written. Skeletons per phase are not released yet; the general skeleton can still be edited." },
  phase_scaffolds_exist: { code: "CONFLICT", de: "Zu dieser Eventseite gibt es noch Gerüste je Phase. Erst jede Phase einzeln mit delete und phase löschen, dann das allgemeine Gerüst.", en: "This event page still has skeletons per phase. Delete each phase first with delete and phase, then the general skeleton." },
  scaffold_phases_unknown: { code: "CONFLICT", de: "Der Dienst kennt noch keine Phasengerüste. Es wurde nichts gelöscht.", en: "The service does not know phase skeletons yet. Nothing was deleted." },
  // event-seite-geruest v4 § 12 "Alte CLI": the stored or the written skeleton holds forms of a
  // newer v4 stage than this CLI knows (409, refused before anything is written).
  scaffold_neuere_formen: { code: "CONFLICT", de: "Das Gerüst enthält Gestaltungsformen einer neueren Fassung, die diese Version der CLI nicht kennt; sie würden sonst unbemerkt verloren gehen. Bitte die CLI aktualisieren und erneut senden.", en: "The skeleton holds design forms of a newer version that this version of the CLI does not know; they would otherwise be lost unnoticed. Update the CLI and send again." },
  // event-seite-geruest v5.4 § 4: a recheck that writes back (switch to scaffold) would drop a stored
  // form of writer stage 7; nothing was written, content, versions and mode stay.
  scaffold_formen_verloren: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Die erneute Prüfung hätte ein gespeichertes Video, die Leiste unten oder die Zielscheibe entfernt; die Seite bleibt, wie sie ist. Bitte die Gestaltung mit set und formen_stand 7 neu senden.", en: "Nothing was written. Checking again would have removed a stored video, the bottom bar or the target disc; the page stays as it is. Send the design again with set and formen_stand 7." },
  // v5.4 § 4 "Stufe aus, Form eingereicht" (event-service) and v5.4 § 5 Nr. 2 b, v5.4.1 § 3 (club-service).
  "scaffold_invalid: stufe": { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Video, Leiste unten und Zielscheibe sind auf Comvenio noch nicht freigegeben; ohne diese Formen senden.", en: "Nothing was written. Video, bottom bar and target disc are not released on Comvenio yet; send without these forms." },
  // v5.6 § 1.1 and event-copy v1 § 1.4: the placeholder of event.powered and of a copy slot carries text.
  "scaffold_invalid: slot_platz": { code: "VALIDATION_FAILED", de: "Der Platzhalter von event.powered und von event.copy muss Text tragen können, etwa ein <span>, <div> oder <p>; kein Link, Knopf, Bild, Medium oder Formularfeld.", en: "The placeholder of event.powered and of event.copy must be able to carry text, for example a <span>, <div> or <p>; not a link, button, image, media or form field." },
  // event-copy v1 § 1.4: a copy slot names a key outside the directory of copy keys.
  "scaffold_invalid: copy_key": { code: "VALIDATION_FAILED", de: "Ein Slot event.copy nennt in key keinen Textschlüssel des Verzeichnisses. Die anzeigbaren Schlüssel nennt cai.event.23.copy_set_reset mit operation keys.", en: "A slot event.copy names no copy key of the directory in key. cai.event.23.copy_set_reset with operation keys lists the keys that can be shown." },
  "scaffold_invalid: nav_leiste": { code: "VALIDATION_FAILED", de: "Die Leiste unten ist ungültig: data-nav-leiste=\"unten\" nur am Kopf, data-nav-leiste-breite (320 bis 1100) nur daneben, data-nav-scheibe ohne Wert an genau einem Eintrag des Nav-Slots; alles erst ab Stufe 4.", en: "The bottom bar is invalid: data-nav-leiste=\"unten\" only at the header, data-nav-leiste-breite (320 to 1100) only next to it, data-nav-scheibe without a value at exactly one entry of the nav slot; all only from stage 4 on." },
  // v4 § 7: the part of the skeleton over its slot limit (413 once the service counts per part).
  "scaffold_too_large: slots_haupt": { code: "VALIDATION_FAILED", de: "Im Hauptgerüst stehen mehr als 60 Slots. Inhalte in Ansichten (data-cv-ansicht) oder Dialoge (data-cv-dialog) verlegen oder Slots zusammenfassen.", en: "The main skeleton has more than 60 slots. Move content into views (data-cv-ansicht) or dialogs (data-cv-dialog), or merge slots." },
  "scaffold_too_large: slots_ansicht": { code: "VALIDATION_FAILED", de: "Eine Ansicht (data-cv-ansicht) hat mehr als 20 Slots. Die Ansicht teilen oder Slots zusammenfassen, etwa mehrere Absätze in einem Text-Slot.", en: "A view (data-cv-ansicht) has more than 20 slots. Split the view or merge slots, for example several paragraphs in one text slot." },
  "scaffold_too_large: slots_dialog": { code: "VALIDATION_FAILED", de: "Ein Dialog (data-cv-dialog) hat mehr als 10 Slots. Den Dialog kürzen oder den Inhalt in eine Ansicht verlegen.", en: "A dialog (data-cv-dialog) has more than 10 slots. Shorten the dialog or move its content into a view." },
  "scaffold_too_large: slots_vorlage": { code: "VALIDATION_FAILED", de: "Eine Vorlage (data-cv-vorlage) hat mehr als 20 Slots. Slots zusammenfassen.", en: "A template (data-cv-vorlage) has more than 20 slots. Merge slots." },
  "scaffold_too_large: slots_summe": { code: "VALIDATION_FAILED", de: "Das Gerüst hat ohne den Kopf mehr als 200 Slots. Ansichten zusammenlegen oder Slots zusammenfassen.", en: "The skeleton has more than 200 slots without the header. Merge views or slots." },
  "scaffold_too_large: slots_kopf": { code: "VALIDATION_FAILED", de: "Der eigene Kopf hat mehr als 20 Slots.", en: "The own header has more than 20 slots." },
  // v4 stage 3 (§ 5, § 6 E8): files of the club storage, assets, the design theme and the menu
  // template. A refusal of a file names its place after "; wo: " (no sentence of its own here).
  "scaffold_invalid: img_src": { code: "VALIDATION_FAILED", de: "Feste Bildadressen im HTML gelten nicht mehr, sobald das Gerüst neu geschrieben wird. Bilder als Asset mit <img data-datei=\"name\"> oder als Bild-Slot einbinden.", en: "Fixed image addresses in the HTML no longer count once the skeleton is written anew. Use an asset with <img data-datei=\"name\"> or an image slot." },
  "scaffold_invalid: v4_stufe": { code: "VALIDATION_FAILED", de: "Assets, Design-Themen und Schriftschnitte sind auf Comvenio noch nicht freigegeben. Es wurde nichts geschrieben; ohne diese Felder senden.", en: "Assets, design themes and font cuts are not released on Comvenio yet. Nothing was written; send without these fields." },
  "scaffold_invalid: asset_form": { code: "VALIDATION_FAILED", de: "Die Assets haben eine ungültige Form: höchstens 16, je Name und Datei-ID, jeder Name nur einmal.", en: "The assets have an invalid form: at most 16, each with name and file id, every name once." },
  "scaffold_invalid: asset_unbekannt": { code: "VALIDATION_FAILED", de: "Ein Bild nennt mit data-datei einen Namen, der nicht unter assets steht. Das Asset ergänzen oder den Namen korrigieren.", en: "An image names an asset with data-datei that is not listed in assets. Add the asset or fix the name." },
  "scaffold_invalid: thema_form": { code: "VALIDATION_FAILED", de: "Das Design-Thema hat eine ungültige Form: erlaubt sind fassung (1), farben, schriften und css.", en: "The design theme has an invalid form: allowed are fassung (1), farben, schriften and css." },
  "scaffold_invalid: thema_farbe": { code: "VALIDATION_FAILED", de: "Eine Farbe des Design-Themas ist ungültig: höchstens 32, Namen aus a-z, 0-9 und Bindestrich, Werte als Hex-, rgb()- oder hsl()-Farbe.", en: "A colour of the design theme is invalid: at most 32, names of a-z, 0-9 and hyphen, values as hex, rgb() or hsl() colour." },
  "scaffold_invalid: thema_schrift": { code: "VALIDATION_FAILED", de: "Eine Schrift des Design-Themas ist unbekannt oder ungültig.", en: "A font of the design theme is unknown or invalid." },
  "scaffold_invalid: kartenvorlage_pflicht_fehlt": { code: "VALIDATION_FAILED", de: "In der Kartenvorlage fehlt ein Pflichtfeld: data-pflicht preis, allergene und zusatzstoffe je einmal im Positionsmuster, kartenhinweis einmal außerhalb der Liste.", en: "The menu template lacks a mandatory field: data-pflicht preis, allergene and zusatzstoffe once each in the item pattern, kartenhinweis once outside the list." },
  // event-seite-geruest v5 (§ 1, § 5.1, § 7): a source or filter outside its template, the area of
  // the table plan, the resting state of motion. Fixed words of the caller's own skeleton.
  "scaffold_invalid: data_source_context": { code: "VALIDATION_FAILED", de: "Eine Datenquelle steht außerhalb ihrer Vorlage: festtag und festtag_bereiche nur in <section data-cv-vorlage=\"festtag\">, news_artikel nur in der Vorlage artikel.", en: "A data source stands outside its template: festtag and festtag_bereiche only in <section data-cv-vorlage=\"festtag\">, news_artikel only in the template artikel." },
  // homepage-datenanker v1.5 § 5.2 "Beim Schreiben" (club-service geruest_datenanker).
  "scaffold_invalid: data_preis_unvollstaendig": { code: "VALIDATION_FAILED", de: "Der Ab-Preis der Karte ist unvollständig eingebaut: karte_ab, karte_ab_angebot und karte_ab_pfand stehen samt festen Texten wie „ab“ und „zzgl. Pfand“ in einem Element mit data-wenn=\"karte_ab\"; ein data-wenn darin nennt nur eines der drei Felder.", en: "The menu's starting price is built in incompletely: karte_ab, karte_ab_angebot and karte_ab_pfand, with fixed texts such as \"ab\" and \"zzgl. Pfand\", stand in one element with data-wenn=\"karte_ab\"; a data-wenn inside it names only one of the three fields." },
  "scaffold_invalid: data_filter_forbidden": { code: "VALIDATION_FAILED", de: "Die Vorlage bindet diesen Filter selbst: in der Vorlage bereich kein area_id, in der Vorlage festtag kein day_event_id. Den Filter weglassen.", en: "The template binds this filter itself: no area_id in the template bereich, no day_event_id in the template festtag. Leave the filter out." },
  "scaffold_invalid: tischplan_bereich": { code: "VALIDATION_FAILED", de: "Ein Tischplan-Slot außerhalb der Vorlage bereich braucht in area_id einen öffentlichen Bereich dieses Fests oder eines seiner Festtage.", en: "A table plan slot outside the template bereich needs a public area of this festival or one of its days in area_id." },
  "scaffold_invalid: bewegung_endzustand": { code: "VALIDATION_FAILED", de: "Eine CSS-Regel verbirgt Text oder Bild im ruhenden Zustand (opacity unter 1, visibility: hidden, clip-path oder Verschiebung aus dem Bild); eine Animation darf ihn nur verlassen, nicht ersetzen. Den Grundstil sichtbar setzen.", en: "A CSS rule hides text or an image in the resting state (opacity below 1, visibility: hidden, clip-path or a translation out of view); an animation may only leave it, not replace it. Make the base style visible." },
  menu_template_version_conflict: { code: "CONFLICT", de: "Die Kartenvorlage wurde gerade gleichzeitig übernommen. Mit menu_template_show prüfen und bei Bedarf erneut senden.", en: "The menu template was taken over at the same moment. Check with menu_template_show and send again if needed." },
  // 409 version_conflict of the page skeleton, renamed by the handler: another state than the
  // caller read (or one exists already when create: true was sent).
  scaffold_version_conflict: { code: "CONFLICT", de: "Das Gerüst wurde inzwischen geändert oder besteht schon. Mit show neu lesen und den neuen etag als expected_etag mitgeben.", en: "The skeleton changed in the meantime or exists already. Read it again with show and pass the new etag as expected_etag." },
  // The event row changed or was locked during a preview or its revocation (v1.1 § 3.4).
  scaffold_event_changed: { code: "CONFLICT", de: "Das Event wurde während der Anfrage geändert. Bitte den Schritt erneut senden.", en: "The event changed during the request. Send the step again." },
  // finance-payment-notes-cli v1 § 4.3, the connector's own: the confirmation read the state again and
  // found another one than the preview had shown; nothing was sent, the preview is used up.
  preview_outdated: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Der Stand hat sich seit der Vorschau geändert; bitte eine neue Vorschau anfordern.", en: "Nothing was written. The state changed since the preview; please request a new preview." },
  // finanz-fluss v1.4 § 3 no. 4: the finance-service refused a payment-date note with 422
  // closed_period_confirmation_required — the closed plans it touches are not those confirmed in
  // the preview (a plan was closed or reopened in between). Nothing was written.
  closed_period_confirmation_required: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Der Stand hat sich seit der Vorschau geändert; bitte die Vorschau neu anfordern.", en: "Nothing was written. The state changed since the preview; request a new preview." },
  // finanz-fluss v1.4 § 3 no. 4, the connector's own: the finance-service has no check route for
  // closed years yet (404/405); the note is not sent, because the service could write it without a confirmation.
  // finanz-fluss v1.6 § 3 no. 5, the connector's own: the hint to a closed year does not fit the
  // confirmation even in its short form; no confirmation is offered, nothing was written.
  closed_period_hint_too_long: { code: "CONFLICT", de: "Der Hinweis zum abgeschlossenen Jahr passt auch gekürzt nicht in die Bestätigung (über 1.000 Zeichen). Es wurde nichts geschrieben. Den Vorgang bitte in kleinere Schritte teilen oder melden.", en: "The hint to the closed year does not fit the confirmation even when shortened (over 1,000 characters). Nothing was written. Split the step into smaller ones or report it." },
  // finanz-fluss v1.6 § 2.10 no. 1, the connector's own: a CLI that would confirm a reversal into a closed year by itself
  // (person-confirmation.ts) gets no confirmation.
  cli_update_required: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Diesen Schritt muss ein Mensch nach der Vorschau bestätigen, und diese Fassung des Comvenio-CLI hält dafür nicht an. Das CLI bitte aktualisieren und den Befehl erneut aufrufen.", en: "Nothing was written. A person has to confirm this step after the preview, and this version of the Comvenio CLI does not stop for it. Update the CLI and run the command again." },
  closed_period_check_missing: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Der Finanzdienst kennt die Prüfung auf abgeschlossene Jahre noch nicht.", en: "Nothing was written. The finance service does not know the check for closed years yet." },
  recording_clock_behind: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Bitte den Vorgang in einigen Minuten erneut starten.", en: "Nothing was written. Start the step again in a few minutes." },
  // finance-service 503 switch_evidence_unavailable, read as CONFLICT by the client (finanz-fluss
  // v1.1a § 7): the evidence of the switch to the effective payment day could not be completed,
  // mostly because the finance key of the club was locked; approval, close or carry-over wrote
  // nothing. Any comvenio finance command unlocks again.
  switch_evidence_unavailable: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Der Nachweis der Umstellung auf den wirksamen Zahlungstag ist noch nicht vollständig; bitte die Finanzdaten entsperren und den Vorgang in einigen Minuten erneut starten.", en: "Nothing was written. The evidence of the switch to the effective payment day is not complete yet; unlock the finance data and start the step again in a few minutes." },
  // Tax profile set stopped before its PUT (steuerprofil v1 § 7, review 1edc32a6, finding 3).
  tax_profile_read_failed: { code: "CONFLICT", de: "Es wurde nichts geschrieben.", en: "Nothing was written." },
  tax_profile_stored_invalid: { code: "CONFLICT", de: "Es wurde nichts geschrieben.", en: "Nothing was written." },
  // A year v1 cannot show (steuerprofil v2 § 3.7): the service refuses before it changes
  // anything, also on set and recalculate (Gegenlesen 98d46ef7, 1). True for a read as well.
  tax_profile_needs_v2: { code: "CONFLICT", de: "Es wurde nichts geschrieben.", en: "Nothing was written." },
  // The mark or the preview is stale (steuerprofil v2 § 3.4/3.7): read or preview again.
  tax_profile_revision_mismatch: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Das Steuerprofil wurde inzwischen geändert; bitte neu lesen.", en: "Nothing was written. The tax profile changed meanwhile; read it again." },
  tax_recalculate_preview_stale: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Buchungen des Jahres wurden seit der Vorschau geändert; bitte eine neue Vorschau erstellen.", en: "Nothing was written. Entries of the year changed since the preview; create a new preview." },
  tax_profile_mark_missing: { code: "CONFLICT", de: "Es wurde nichts geschrieben.", en: "Nothing was written." },
  // Allergen review (cai.menu.12.allergen_review confirm, event-lageplan-3d v2 § 4.4), renamed by the
  // handler: 412 the recipes changed since the review, 428 the reviewed version did not arrive.
  // The service leaves the item unconfirmed in both cases.
  allergen_review_stale: { code: "CONFLICT", de: "Die Allergene sind nicht bestätigt: Die geprüfte Fassung ist veraltet, weil sich seit der Prüfung eine Rezeptur oder Zutat geändert hat. Bitte mit review neu laden, erneut prüfen und mit der neuen version erneut bestätigen.", en: "The allergens are not confirmed: the reviewed version is stale because a recipe or ingredient changed since the review. Load it again with review, check it again and confirm again with the new version." },
  allergen_review_version_missing: { code: "VALIDATION_FAILED", de: "Die Allergene sind nicht bestätigt: Die geprüfte Fassung kam nicht mit. Bitte mit review neu laden und mit deren version erneut bestätigen.", en: "The allergens are not confirmed: the reviewed version did not arrive. Load it again with review and confirm again with its version." },
  // Festival pages (event-festival-guest-clubs v2, public-sections v1 § 9.1; codex 2026-12-07):
  // the action stops before its write.
  festival_version_unsupported: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Der Festdienst prüft noch keine Fassungen; bitte ohne version senden.", en: "Nothing was written. The festival service does not check versions yet; send without version." },
  festival_consent_needs_version: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Eine öffentliche Freigabe ist erst möglich, wenn der Festdienst Fassungen prüft; die Rückmeldung ohne Freigabe geht.", en: "Nothing was written. A public consent is only possible once the festival service checks versions; the response without consent works." },
  festival_club_unbound: { code: "CONFLICT", de: "Der Festdienst ordnet Einladungen noch nicht dem gewählten Verein zu; bitte die Einladung in der Web-App öffnen.", en: "The festival service does not bind invitations to the selected club yet; open the invitation in the web app." },
  festival_guest_club_not_in_club: { code: "NOT_FOUND", de: "Es wurde nichts geschrieben. Diese Einladung gehört nicht zum gewählten Verein.", en: "Nothing was written. This invitation does not belong to the selected club." },
  festival_guest_club_missing: { code: "NOT_FOUND", de: "Es wurde nichts geschrieben. Diesen Gastverein gibt es bei diesem Fest nicht.", en: "Nothing was written. This guest club is not part of this festival." },
  // Guest feed (cai.event.36): approve or reject named a post that is not in the event's moderation list.
  // Festival requests (cai.event.39, event-anfrage v1 § 3.3, § 4.4): the service answers a row the
  // person may not read, a foreign or a due row with 404, and a target department outside the club
  // or without manage_sponsors with 409.
  festival_request_not_found: { code: "NOT_FOUND", de: "Es wurde nichts geändert. Diese Festanfrage gibt es nicht mehr oder du darfst sie nicht bearbeiten.", en: "Nothing was changed. This festival request no longer exists or you may not handle it." },
  festival_request_target_invalid: { code: "CONFLICT", de: "Es wurde nichts übernommen. In dieser Abteilung darfst du keine Sponsoren verwalten, oder die Anfrage wurde schon in eine andere Abteilung übernommen.", en: "Nothing was taken over. You may not manage sponsors in this department, or the request was already taken over into another department." },
  // Area colour (area-color-palette v1 § 2 Nr. 2, ACP-A6): the event-service refuses a newly chosen
  // colour outside the palette with 422 farbe_nicht_in_palette (a bulk call as a whole). The
  // sentence names every allowed value, never the refused one.
  farbe_nicht_in_palette: { code: "VALIDATION_FAILED", de: `Es wurde nichts gespeichert. Die Kennfarbe eines Bereichs kommt aus der festen Palette: ${AREA_COLOR_ALLOWED} (groß oder klein geschrieben), oder null für keine Kennfarbe. Eine bisherige Farbe außerhalb der Palette bleibt, wenn update color weglässt.`, en: `Nothing was saved. The identifying colour of an area comes from the fixed palette: ${AREA_COLOR_ALLOWED} (upper or lower case), or null for no colour. An existing colour outside the palette stays when update leaves color out.` },
  // Shift confirmation (shift-confirmation v1 § 1, § 3, SC-A11): the task-service's refusals of a
  // self entry, an assignment, a response, a confirmation or a type change. Each names the state of
  // the caller's own shift or assignment, nothing of another person or club.
  anfrage_noetig: { code: "CONFLICT", de: "Es wurde nichts eingetragen. Die Schicht ist nicht zur Übernahme freigegeben: Ein Selbsteintrag ist dort eine Anfrage, die die Festleitung bestätigt, oder es besteht schon eine Einladung oder Anfrage. Bitte die CLI aktualisieren; mit cai.task.12 show den Zustand ansehen.", en: "Nothing was entered. The shift is not released for taking over: a self entry there is a request the festival management confirms, or an invitation or request exists already. Update the CLI; view the state with cai.task.12 show." },
  schicht_voll: { code: "CONFLICT", de: "Es wurde nichts eingetragen. Die Schicht ist voll besetzt (kein freier Platz, siehe besetzung mit cai.task.02.show).", en: "Nothing was entered. The shift is fully staffed (no free place, see besetzung with cai.task.02.show)." },
  zustand_passt_nicht: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Einteilung ist nicht (mehr) in dem Zustand, den dieser Schritt verlangt (zusagen nur aus invited, bestätigen und ablehnen nur aus requested). Mit cai.task.12 show den Zustand ansehen.", en: "Nothing was changed. The assignment is not (or no longer) in the state this step needs (respond only from invited, confirm and reject only from requested). View the state with cai.task.12 show." },
  schicht_begonnen: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Schicht hat schon begonnen; das geht nur vor Beginn.", en: "Nothing was changed. The shift has already begun; this is only possible before it starts." },
  schicht_vorbei: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Schicht ist vorbei; zusagen geht nur bis zu ihrem Ende.", en: "Nothing was changed. The shift is over; a response is only possible until it ends." },
  schicht_abgesagt: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Schicht ist abgesagt.", en: "Nothing was changed. The shift is cancelled." },
  schicht_abgeschlossen: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Schicht ist abgeschlossen.", en: "Nothing was changed. The shift is completed." },
  keine_schicht: { code: "CONFLICT", de: "Es wurde nichts geändert. Diese Aufgabe ist keine Schicht (system_task_type assign_shift); zusagen, bestätigen und ablehnen gibt es nur an Schichten.", en: "Nothing was changed. This task is no shift (system_task_type assign_shift); respond, confirm and reject exist only for shifts." },
  typwechsel_mit_einteilungen: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Aufgabe hat Einteilungen; ihren Typ von oder zu Schicht erst ändern, wenn alle ausgetragen sind.", en: "Nothing was changed. The task has assignments; change its type from or to shift only after everyone is removed." },
  einteilung_nur_planer: { code: "PERMISSION_DENIED", de: "Es wurde nichts angelegt. Einteilungen an Schichten in einer Sammelanlage oder Kopie verlangen das Recht manage_tasks für die Schicht; ohne dieses Recht die Schichten ohne assignments anlegen.", en: "Nothing was created. Assignments to shifts in a bulk creation or copy need the right manage_tasks for the shift; without it create the shifts without assignments." },
  mitglied_unbekannt: { code: "NOT_FOUND", de: "Es wurde nichts eingetragen. Dieses Mitglied gibt es im Verein der Schicht nicht oder es ist nicht aktiv (member_id, nicht die Benutzerkennung).", en: "Nothing was entered. This member does not exist in the shift's club or is not active (member_id, not the user id)." },
  // task-service codes beside the contract's list (task-service PR #54): an overlap with an own
  // assignment, an unknown assignment, and the member-service out of reach (503, nothing written).
  ueberschneidung: { code: "CONFLICT", de: "Es wurde nichts eingetragen. Die Schicht überschneidet sich mit einer eigenen Einladung oder bestätigten Einteilung zur selben Zeit.", en: "Nothing was entered. The shift overlaps with one of your own invitations or confirmed assignments at the same time." },
  nicht_gefunden: { code: "NOT_FOUND", de: "Es wurde nichts geändert. Diese Einteilung gibt es nicht (mehr), oder sie gehört nicht dir; eine zurückgezogene und neu gestellte Anfrage hat eine neue Kennung (cai.task.12 list).", en: "Nothing was changed. This assignment no longer exists or is not yours; a request withdrawn and made again has a new id (cai.task.12 list)." },
  mitglied_nicht_pruefbar: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Die Mitgliedschaft ließ sich gerade nicht prüfen; bitte in einigen Minuten erneut senden.", en: "Nothing was written. The membership could not be checked just now; send it again in a few minutes." },
  mitglieder_nicht_verfuegbar: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Die Mitglieder ließen sich gerade nicht abrufen; bitte in einigen Minuten erneut senden.", en: "Nothing was written. The members could not be retrieved just now; send it again in a few minutes." },
  // menu-sold-out-staff v1 § 1, MSO-A7: the staff check of the switch route could not run; the
  // supply-service refused before writing (client mark nothing_written).
  pruefung_nicht_moeglich: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Die Prüfung der Berechtigung war gerade nicht möglich; bitte in einigen Minuten erneut senden.", en: "Nothing was written. The permission check was not possible just now; send it again in a few minutes." },
  // Festival overview (festival-overview v1 § 2.1, cai.event.40): 409 of the event-service after
  // its right check on the festival root; the CLI names its own reasons.
  festival_overview_not_root: { code: "CONFLICT", de: "Diese Veranstaltung ist ein Festtag. Die Lage gibt es nur für das ganze Fest: mit der Kennung des Fests (parent_event_id des Festtags, cai.event.02.show) erneut lesen.", en: "This event is a festival day. The overview exists only for the whole festival: read again with the festival's id (the day's parent_event_id, cai.event.02.show)." },
  festival_overview_not_festival: { code: "CONFLICT", de: "Diese Veranstaltung hat kein Festprofil und ist darum kein Fest; die Lage des Fests gibt es erst nach dem Einrichten als Fest (cai.event.31 profile_set oder template_apply).", en: "This event has no festival profile and is therefore no festival; the festival overview exists only once it is set up as a festival (cai.event.31 profile_set or template_apply)." },
  // Festival overview v1.1 (§ 2.1, § 4.8, cai.event.41 and the flag dienstnummer of cai.event.14): 422 after the right check;
  // fixed words of the caller's own request, nothing of another festival or club.
  festival_overview_tag_invalid: { code: "VALIDATION_FAILED", de: "Es wurde nichts gelesen. Der Festtag (tag) ist keine gültige Kennung. Die Festtage des Fests stehen in der Antwort der Lage (tage).", en: "Nothing was read. The festival day (tag) is not a valid id. The days of the festival are listed in the overview (tage)." },
  festival_overview_tag_not_in_festival: { code: "VALIDATION_FAILED", de: "Es wurde nichts gelesen. Dieser Festtag gehört nicht zu diesem Fest. Die Festtage des Fests stehen in der Antwort der Lage (tage).", en: "Nothing was read. This festival day does not belong to this festival. The days of the festival are listed in the overview (tage)." },
  contact_dienstnummer_member: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Kennzeichen Dienstnummer gibt es nur für einen Kontakt ohne Mitglied; die Nummer eines Mitglieds gibt das Mitglied selbst frei.", en: "Nothing was changed. The flag service number exists only for a contact without a member; a member releases their own number." },
  contact_dienstnummer_confirmation_missing: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Ohne ausdrückliche Bestätigung (dienstnummer_bestaetigt: true), dass es eine Dienst- oder Organisationsnummer ist, wird das Kennzeichen nicht gesetzt.", en: "Nothing was changed. Without an explicit confirmation (dienstnummer_bestaetigt: true) that it is a service or organisation number, the flag is not set." },
  // Guest feed (cai.event.36, guest-feed v2.1 § 1, GF21-A3): the post or the report is not in the moderation list of
  // the named event; the CLI stops before it writes.
  feed_post_unknown: { code: "NOT_FOUND", de: "Es wurde nichts geändert. Dieser Beitrag gehört nicht zu diesem Event.", en: "Nothing was changed. This post does not belong to this event." },
  feed_report_unknown: { code: "NOT_FOUND", de: "Es wurde nichts geändert. Diese Meldung gehört nicht zu diesem Event oder nicht zum selben Beitrag wie die erste Meldung.", en: "Nothing was changed. This report does not belong to this event, or not to the same post as the first report." },
  // The message-service's refusals of a release, the canvas and a decision (guest-feed v2 § 3 Nr. 9, § 6; v2.1 § 1).
  neu_pruefen: { code: "CONFLICT", de: "Es wurde nichts freigegeben. Der Beitrag wurde seit der Vorschau geändert. Bitte neu lesen (moderation) und neu freigeben.", en: "Nothing was released. The post was changed since the preview. Read it again (moderation) and release it again." },
  leinwand_nicht_erlaubt: { code: "CONFLICT", de: "Es wurde nichts geändert. Für die Leinwand fehlen der Wunsch des Gasts, der Ort oder die Angabe zu Personen. Mit leinwand: false nur auf der Seite freigeben.", en: "Nothing was changed. The canvas needs the guest's wish, a place and the statement on persons. Release with leinwand: false for the page only." },
  meldung_offen: { code: "CONFLICT", de: "Es wurde nichts freigegeben. Zu diesem Beitrag ist eine Meldung offen; erst über die Meldung entscheiden (report_decide).", en: "Nothing was released. A report on this post is open; decide on the report first (report_decide)." },
  bereits_entschieden: { code: "CONFLICT", de: "Es wurde nichts geändert. Über diese Meldung ist schon entschieden. Mit moderation den Stand lesen.", en: "Nothing was changed. This report is already decided. Read the state with moderation." },
  // guest-feed v2.2 § 1 Nr. 5 (GF22-A2): the CLI's own stop before preview and write: an image that the check did not
  // confirm as unsuspicious, that is reported or held back, or has no statement on persons, is decided only in the planner.
  bild_im_planer_pruefen: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Bild ist gemeldet, wurde nicht als unauffällig geprüft, ist zurückgehalten oder es fehlt die Angabe zu Personen. Bitte im Planer ansehen und dort entscheiden.", en: "Nothing was changed. The image is reported, was not checked as unsuspicious, is held back or lacks the statement on persons. Please look at it in the planner and decide there." },
  nur_entfernen: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Eine betroffene Person hat gemeldet; nur ‚entfernt‘ ist möglich.", en: "Nothing was changed. An affected person has reported; only 'entfernt' is possible." },
  // The emergency brake (cai.event.43, guest-feed v2.1 § 2): the event-service answers a festival day with 422.
  live_pause_requires_festival: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Die Notbremse gilt für das ganze Fest, nicht für einen Festtag. Mit der Kennung des Fests (parent_event_id des Festtags, cai.event.02.show) erneut senden.", en: "Nothing was changed. The emergency brake applies to the whole festival, not to a festival day. Send again with the festival's id (the day's parent_event_id, cai.event.02.show)." },
  // The merge of the day areas of a festival (cai.event.44.area_merge, festival-areas v1 § 7.4): the event-service's
  // codes, prefixed by the connector so a bare word of another service never takes these sentences.
  area_merge_fest_schon_umgestellt: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Bereiche dieses Fests sind schon zusammengeführt; ein neuer Trockenlauf ist nicht nötig. Den Stand zeigt status.", en: "Nothing was changed. The areas of this festival are already merged; a new dry run is not needed. status shows the state." },
  area_merge_fest_wird_umgestellt: { code: "CONFLICT", de: "Es wurde nichts geändert. Für dieses Fest läuft gerade eine Zusammenführung. Mit status warten, bis wird_umgestellt false ist, dann erneut senden.", en: "Nothing was changed. A merge is running for this festival. Wait with status until wird_umgestellt is false, then send again." },
  area_merge_keine_festwurzel: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Diese Veranstaltung ist ein Festtag. Die Zusammenführung gibt es nur für das ganze Fest: mit der Kennung des Fests (parent_event_id des Festtags, cai.event.02.show) erneut senden.", en: "Nothing was changed. This event is a festival day. The merge exists only for the whole festival: send again with the festival's id (the day's parent_event_id, cai.event.02.show)." },
  area_merge_kein_mehrtagesfest: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Diese Veranstaltung ist kein mehrtägiges Fest; die Zusammenführung gibt es nur für ein Fest mit Festtagen.", en: "Nothing was changed. This event is no multi-day festival; the merge exists only for a festival with festival days." },
  area_merge_fest_ohne_tage: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Dieses Fest hat keine Festtage; ohne Festtage gibt es keine Tagesbereiche zum Zusammenführen.", en: "Nothing was changed. This festival has no festival days; without days there are no day areas to merge." },
  area_merge_lauf_unbekannt: { code: "NOT_FOUND", de: "Es wurde nichts geändert. Diesen Lauf gibt es für dieses Fest nicht. Die Läufe zeigt status; einen neuen Lauf legt dry_run an.", en: "Nothing was changed. This run does not exist for this festival. status lists the runs; dry_run creates a new one." },
  area_merge_plan_hash_abweichend: { code: "CONFLICT", de: "Es wurde nichts geändert. Der plan_hash gehört nicht zu diesem Trockenlauf. Genau merge_run_id und plan_hash aus der Antwort von dry_run senden.", en: "Nothing was changed. The plan_hash does not belong to this dry run. Send exactly merge_run_id and plan_hash from the answer of dry_run." },
  area_merge_stand_abweichend: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Daten des Fests haben sich seit dem Trockenlauf geändert; der Lauf ist abgebrochen. Einen neuen Trockenlauf (dry_run) anlegen und dessen Bericht prüfen.", en: "Nothing was changed. The festival's data changed since the dry run; the run stopped. Create a new dry run (dry_run) and check its report." },
  area_merge_gesperrt: { code: "CONFLICT", de: "Es wurde nichts geändert. Der Trockenlauf hat Sperren (blocked) und kann nicht laufen. Die Sperren klären oder per entscheidungen entscheiden, dann einen neuen Trockenlauf anlegen.", en: "Nothing was changed. The dry run has blocks (blocked) and cannot run. Resolve the blocks or decide them with entscheidungen, then create a new dry run." },
  area_merge_lauf_abgebrochen: { code: "CONFLICT", de: "Der Lauf ist abgebrochen; was schon umgehängt war, wurde zurückgespielt (siehe Grund: Schritt, Dienst, Ursache, zurückgespielt). Mit compare prüfen, dann einen neuen Trockenlauf anlegen.", en: "The run stopped; what was already moved was played back (see the reason: step, service, cause, played back). Check with compare, then create a new dry run." },
  area_merge_lauf_nicht_freigebbar: { code: "CONFLICT", de: "Es wurde nichts geändert. Dieser Lauf ist kein offener Trockenlauf mehr (abgebrochen oder zurückgespielt). Einen neuen Trockenlauf (dry_run) anlegen.", en: "Nothing was changed. This run is no open dry run any more (stopped or played back). Create a new dry run (dry_run)." },
  area_merge_lauf_nicht_zurueckspielbar: { code: "CONFLICT", de: "Es wurde nichts geändert. Nur ein gelaufener Lauf lässt sich zurückspielen; ein Trockenlauf hat nichts geändert.", en: "Nothing was changed. Only a run that ran can be played back; a dry run changed nothing." },
  area_merge_lauf_nicht_vergleichbar: { code: "CONFLICT", de: "Vergleichen geht nur nach einem Lauf oder nach dem Zurückspielen; ein Trockenlauf hat nichts geändert.", en: "Comparing works only after a run or after playing it back; a dry run changed nothing." },
  // festival-announcement v1.1 § 10 (cai.event.46.announce, cai.event.47.supply_requests, festival-durchsage.ts): the
  // event-service's codes, prefixed by the connector so a bare word of another service never takes these sentences.
  festival_announcement_vorschau_fehlt: { code: "VALIDATION_FAILED", de: "Es wurde nichts gesendet. Eine Durchsage geht nur mit einer bestätigten Vorschau: mit action call die Vorschau anfordern und mit action confirm bestätigen.", en: "Nothing was sent. An announcement needs a confirmed preview: request it with action call and confirm it with action confirm." },
  festival_announcement_feld_unzulaessig: { code: "VALIDATION_FAILED", de: "Es wurde nichts gesendet. Eine Angabe ist so nicht zulässig (Text 1 bis 180 Zeichen ohne Steuerzeichen, Kreis im_dienst, alle oder bereiche, Bereiche nur des Fests).", en: "Nothing was sent. A value is not allowed this way (text 1 to 180 characters without control characters, circle im_dienst, alle or bereiche, areas of the festival only)." },
  festival_announcement_text_telefonnummer: { code: "VALIDATION_FAILED", de: "Es wurde nichts gesendet. Der Text enthält eine Telefonnummer; er steht im Push auf dem Sperrbildschirm. Die Nummer entfernen (etwa „im Festbüro melden“).", en: "Nothing was sent. The text contains a phone number; it appears in the push on the lock screen. Remove the number (for example „im Festbüro melden“)." },
  festival_announcement_text_email: { code: "VALIDATION_FAILED", de: "Es wurde nichts gesendet. Der Text enthält eine E-Mail-Adresse; er steht im Push auf dem Sperrbildschirm. Die Adresse entfernen.", en: "Nothing was sent. The text contains an e-mail address; it appears in the push on the lock screen. Remove the address." },
  festival_announcement_text_unzulaessig: { code: "VALIDATION_FAILED", de: "Es wurde nichts gesendet. Der Text enthält eine Telefonnummer oder E-Mail-Adresse; er steht im Push auf dem Sperrbildschirm. Sie entfernen.", en: "Nothing was sent. The text contains a phone number or e-mail address; it appears in the push on the lock screen. Remove it." },
  festival_announcement_keine_empfangenden: { code: "VALIDATION_FAILED", de: "Es wurde nichts gesendet. In diesem Kreis ist gerade niemand mit bestätigter Schicht. Einen anderen Kreis wählen (alle oder bereiche).", en: "Nothing was sent. Nobody with a confirmed shift is in this circle right now. Choose another circle (alle or bereiche)." },
  festival_announcement_zu_viele_empfangende: { code: "VALIDATION_FAILED", de: "Es wurde nichts gesendet. Der Kreis hat mehr als 2000 Personen. Einen engeren Kreis wählen (bereiche).", en: "Nothing was sent. The circle has more than 2000 persons. Choose a narrower circle (bereiche)." },
  festival_announcement_vorschau_unbekannt: { code: "NOT_FOUND", de: "Es wurde nichts gesendet. Diese Vorschau gibt es für dich und dieses Fest nicht. Mit action call eine neue Vorschau anfordern.", en: "Nothing was sent. This preview does not exist for you and this festival. Request a new preview with action call." },
  festival_announcement_nicht_gefunden: { code: "NOT_FOUND", de: "Diese Durchsage oder dieses Fest gibt es für dich nicht.", en: "This announcement or festival does not exist for you." },
  festival_announcement_vorschau_passt_nicht: { code: "CONFLICT", de: "Es wurde nichts gesendet. Text, Kreis oder Bereiche weichen von der Vorschau ab. Mit action call eine neue Vorschau anfordern und bestätigen.", en: "Nothing was sent. Text, circle or areas differ from the preview. Request a new preview with action call and confirm it." },
  festival_announcement_vorschau_abgelaufen: { code: "CONFLICT", de: "Es wurde nichts gesendet. Die Vorschau ist älter als 5 Minuten. Mit action call eine neue Vorschau anfordern und bestätigen.", en: "Nothing was sent. The preview is older than 5 minutes. Request a new preview with action call and confirm it." },
  festival_announcement_vorschau_verbraucht: { code: "CONFLICT", de: "Es wurde nichts gesendet. Mit dieser Vorschau ist schon eine Durchsage gesendet worden. Die Liste prüfen (operation list), bevor du neu sendest.", en: "Nothing was sent. An announcement was already sent with this preview. Check the list (operation list) before you send again." },
  festival_announcement_empfaenger_geaendert: { code: "CONFLICT", de: "Es wurde nichts gesendet. Der Empfängerkreis hat sich seit der Vorschau geändert; die neue Zahl steht im Grund (adressiert). Mit action call eine neue Vorschau anfordern und erst nach Prüfung der Zahl bestätigen.", en: "Nothing was sent. The circle of recipients changed since the preview; the new count is in the reason (adressiert). Request a new preview with action call and confirm only after checking the count." },
  festival_announcement_keine_festwurzel: { code: "CONFLICT", de: "Es wurde nichts gesendet. Das ist ein Festtag; Durchsagen gehören zur Festwurzel. Die Kennung des Fests angeben.", en: "Nothing was sent. This is a festival day; announcements belong to the festival root. Give the festival's id." },
  festival_announcement_schluessel_belegt: { code: "CONFLICT", de: "Es wurde nichts gesendet. Dieser Schlüssel gehört schon zu einer anderen Durchsage. Mit einem neuen Idempotenzschlüssel neu anfordern.", en: "Nothing was sent. This key already belongs to another announcement. Request again with a new idempotency key." },
  festival_supply_feld_unzulaessig: { code: "VALIDATION_FAILED", de: "Es wurde nichts gemeldet. Eine Angabe passt nicht zur Artikelart oder ist unzulässig (Menge 1 bis 99, Einheit aus der Liste, Hinweis bis 80 Zeichen, Schankkarte nur des laufenden Festtags).", en: "Nothing was reported. A value does not fit the article kind or is not allowed (amount 1 to 99, unit from the list, note up to 80 characters, bar menu of the running festival day only)." },
  festival_supply_text_unzulaessig: { code: "VALIDATION_FAILED", de: "Es wurde nichts gemeldet. Hinweis oder Artikelname enthalten eine Telefonnummer oder E-Mail-Adresse. Sie entfernen.", en: "Nothing was reported. Note or article name contain a phone number or e-mail address. Remove it." },
  festival_supply_artikel_nicht_auf_karte: { code: "VALIDATION_FAILED", de: "Es wurde nichts gemeldet. Dieser Artikel steht heute nicht auf der Schankkarte dieses Bereichs. Einen Artikel der Karte, Eis, Gläser, Becher oder Sonstiges wählen.", en: "Nothing was reported. This article is not on the bar menu of this area today. Choose an article of the menu, ice, glasses, cups or other." },
  festival_supply_schon_gemeldet: { code: "CONFLICT", de: "Es wurde nichts gemeldet. Du hast denselben Artikel in den letzten 10 Minuten schon gemeldet (Menge und Einheit im Grund); er ist offen oder unterwegs. Nur wenn wirklich mehr fehlt: erneut mit trotzdem: true.", en: "Nothing was reported. You reported the same article within the last 10 minutes (amount and unit in the reason); it is open or on its way. Only if more is really missing: again with trotzdem: true." },
  festival_supply_schluessel_belegt: { code: "CONFLICT", de: "Es wurde nichts gemeldet. Dieser Schlüssel gehört schon zu einer anderen Meldung. Mit einem neuen Idempotenzschlüssel melden.", en: "Nothing was reported. This key already belongs to another request. Report with a new idempotency key." },
  festival_supply_schon_uebernommen: { code: "CONFLICT", de: "Es wurde nichts geändert. Jemand anderes hat diese Meldung schon übernommen. Die Liste neu laden (operation list).", en: "Nothing was changed. Someone else already took over this request. Reload the list (operation list)." },
  festival_supply_schon_gebracht: { code: "CONFLICT", de: "Es wurde nichts geändert. Diese Meldung ist schon gebracht.", en: "Nothing was changed. This request was already brought." },
  festival_supply_stand_veraltet: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Meldung wurde inzwischen geändert. Die Liste neu laden (operation list) und mit der neuen version erneut senden.", en: "Nothing was changed. The request changed in the meantime. Reload the list (operation list) and send again with the new version." },
  festival_supply_keine_festwurzel: { code: "CONFLICT", de: "Das ist ein Festtag; die Nachschub-Liste gehört zur Festwurzel. Die Kennung des Fests angeben.", en: "This is a festival day; the supply list belongs to the festival root. Give the festival's id." },
  festival_supply_nicht_deine_uebernahme: { code: "PERMISSION_DENIED", de: "Es wurde nichts geändert. Diese Meldung hat jemand anderes übernommen; abschließen oder zurückgeben kann nur diese Person oder die Festleitung.", en: "Nothing was changed. Someone else took over this request; only that person or the festival lead can close or return it." },
  festival_supply_nicht_gefunden: { code: "NOT_FOUND", de: "Diese Meldung gibt es in diesem Fest nicht (mehr), oder du darfst sie nicht sehen. Die Liste neu laden (operation list).", en: "This request does not exist in this festival (any more), or you may not see it. Reload the list (operation list)." },
  empfaenger_nicht_ermittelbar: { code: "CONFLICT", de: "Es wurde nichts gesendet. Die Empfänger ließen sich gerade nicht ermitteln (Schichten oder Mitglieder nicht abrufbar); es geht nie an eine leere oder geratene Liste. Bitte in einigen Minuten erneut versuchen.", en: "Nothing was sent. The recipients could not be determined just now (shifts or members not available); it never goes to an empty or guessed list. Try again in a few minutes." },
  // festival-setup v1 § 1 Nr. 2, 3, § 4 (cai.event.48.festival_setup, cai.event.49.festival_setup_set, festival-setup.ts):
  // the event-service's codes, prefixed by the connector so a bare word of another service never takes these sentences.
  festival_setup_nicht_gefunden: { code: "NOT_FOUND", de: "Dieses Fest gibt es für dich nicht: Es ist unbekannt, gehört zu einem anderen Verein, oder dir fehlt das Recht, Veranstaltungen zu verwalten. Es wurde nichts geändert.", en: "This festival does not exist for you: it is unknown, belongs to another club, or you lack the right to manage events. Nothing was changed." },
  festival_setup_keine_festwurzel: { code: "CONFLICT", de: "Diese Veranstaltung ist ein Festtag. Den Einrichtungsstand gibt es nur für das ganze Fest: mit der Kennung des Fests (parent_event_id des Festtags, cai.event.02.show) erneut aufrufen. Es wurde nichts geändert.", en: "This event is a festival day. The setup state exists only for the whole festival: call again with the festival's id (the day's parent_event_id, cai.event.02.show). Nothing was changed." },
  festival_setup_kein_fest: { code: "CONFLICT", de: "Diese Veranstaltung hat kein Festprofil; den Einrichtungsstand gibt es nur für ein Fest. Es wurde nichts geändert.", en: "This event has no festival profile; the setup state exists only for a festival. Nothing was changed." },
  festival_setup_schritt_unbekannt: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Diesen Schritt der Einrichte-Liste kennt Comvenio nicht. Die Schritte stehen im Einrichtungsstand (cai.event.48.festival_setup, schritte).", en: "Nothing was changed. Comvenio does not know this step of the setup list. The steps are listed in the setup state (cai.event.48.festival_setup, schritte)." },
  // festival-setup v2 § 2.3, § 2.4 (cai.event.50.festival_lead, festival-lead.ts): the event-service's codes, prefixed.
  festival_lead_nicht_gefunden: { code: "NOT_FOUND", de: "Dieses Fest gibt es für dich nicht: Es ist unbekannt, gehört zu einem anderen Verein, oder dir fehlt das Recht, Veranstaltungen zu verwalten. Es wurde nichts geändert.", en: "This festival does not exist for you: it is unknown, belongs to another club, or you lack the right to manage events. Nothing was changed." },
  festival_lead_keine_festwurzel: { code: "CONFLICT", de: "Diese Veranstaltung ist ein Festtag. Die Festleitung gibt es nur für das ganze Fest: mit der Kennung des Fests (parent_event_id des Festtags, cai.event.02.show) erneut aufrufen. Es wurde nichts geändert.", en: "This event is a festival day. The festival lead exists only for the whole festival: call again with the festival's id (the day's parent_event_id, cai.event.02.show). Nothing was changed." },
  festival_lead_kein_fest: { code: "CONFLICT", de: "Diese Veranstaltung hat kein Festprofil; eine Festleitung gibt es nur für ein Fest. Es wurde nichts geändert.", en: "This event has no festival profile; a festival lead exists only for a festival. Nothing was changed." },
  festival_lead_auswahl_ohne_recht: { code: "PERMISSION_DENIED", de: "Es wurde nichts geändert. Die Festleitung benennen darf nur, wer zusätzlich die Mitglieder des Vereins sehen darf (Recht „Mitglieder ansehen“ im ganzen Verein).", en: "Nothing was changed. Only someone who may also see the club's members (right \"view members\" club-wide) may name the festival lead." },
  festival_lead_zu_viele: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Die Festleitung sind höchstens zwei Personen.", en: "Nothing was changed. The festival lead is at most two people." },
  festival_lead_doppelt: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Eine Person steht zweimal in der Liste.", en: "Nothing was changed. One person is in the list twice." },
  festival_lead_kein_mitglied: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Mindestens eine Person ist kein aktives Mitglied dieses Vereins (unbekannt, aus einem anderen Verein oder ausgetreten).", en: "Nothing was changed. At least one person is not an active member of this club (unknown, of another club or left)." },
  festival_lead_nicht_pruefbar: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Mitgliedschaft ließ sich gerade nicht prüfen. Bitte in einigen Minuten erneut versuchen.", en: "Nothing was changed. Membership could not be checked just now. Try again in a few minutes." },
  // event-kurzadresse v1 § 4.10 (cai.event.51.public_address, public-address.ts): the event-service's codes, prefixed.
  public_address_disabled: { code: "PERMISSION_DENIED", de: "Die Kurzadresse ist für diesen Verein noch nicht freigeschaltet. Es wurde nichts geändert.", en: "The short address is not yet enabled for this club. Nothing was changed." },
  public_address_take_over_forbidden: { code: "PERMISSION_DENIED", de: "Es wurde nichts geändert. Einen früheren Pfadnamen eines anderen Events übernimmt nur, wer an beiden Events Veranstaltungen verwalten darf.", en: "Nothing was changed. Only someone who may manage events on both events can take over a former path name of another event." },
  public_address_path_taken: { code: "CONFLICT", de: "Es wurde nichts geändert. Diesen Pfad nutzt schon ein anderes Event des Vereins. Einen anderen Pfad wählen.", en: "Nothing was changed. Another event of the club already uses this path. Choose another path." },
  public_address_path_former_reserved: { code: "CONFLICT", de: "Es wurde nichts geändert. Dieser Pfad leitet noch auf ein anderes Event des Vereins weiter. Mit take_over übernehmen oder einen anderen Pfad wählen.", en: "Nothing was changed. This path still redirects to another event of the club. Take it over with take_over or choose another path." },
  public_address_subpage_name_duplicate: { code: "CONFLICT", de: "Es wurde nichts geändert. Zwei Unterseiten dieses Events haben denselben Namen, oder ein Name war früher eine andere Unterseite. Die Namen müssen verschieden sein.", en: "Nothing was changed. Two subpages of this event have the same name, or a name was once another subpage. The names must differ." },
  public_address_former_name_recent: { code: "CONFLICT", de: "Es wurde nichts geändert. Dieser frühere Name ist noch keine 12 Monate früher. Mit confirm_break wirklich freigeben; alte Links dieses Namens führen dann ins Leere.", en: "Nothing was changed. This former name is not yet 12 months old. Release it with confirm_break; old links of this name then lead nowhere." },
  public_address_name_invalid: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Der Name ist nicht erlaubt: a bis z, Ziffern und einzelne Bindestriche, 2 bis 63 Zeichen, keine Kennung in UUID-Form. Umlaute werden zu ae, oe, ue, ss; andere Sonderzeichen gehen nicht.", en: "Nothing was changed. The name is not allowed: a to z, digits and single hyphens, 2 to 63 characters, no UUID form. Umlauts become ae, oe, ue, ss; other special characters are not possible." },
  public_address_name_reserved: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Dieser Pfad ist für Comvenio reserviert (etwa admin, login, impressum). Einen anderen Pfad wählen.", en: "Nothing was changed. This path is reserved for Comvenio (for example admin, login, impressum). Choose another path." },
  public_address_preview_text_invalid: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Titel (1 bis 90 Zeichen) oder Text (bis 200 Zeichen) der Vorschau ist zu lang oder enthält Steuerzeichen, < oder >.", en: "Nothing was changed. The title (1 to 90 characters) or text (up to 200 characters) of the preview is too long or contains control characters, < or >." },
  public_address_preview_not_confirmed: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Die Vorschau ist nicht bestätigt: erst die Vorschau ansehen, dann mit action confirm bestätigen.", en: "Nothing was changed. The preview is not confirmed: look at the preview first, then confirm with action confirm." },
  public_address_preview_image_invalid: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Bild lässt sich nicht verwenden: Es muss ein fertiges, öffentliches Bild aus der Vereinsablage dieses Vereins sein, das du lesen darfst.", en: "Nothing was changed. The image cannot be used: it must be a finished, public image from this club's file storage that you may read." },
  public_address_root_only: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Eine Adresse gibt es nur für ein Event ohne Eltern-Event, das keine Vorlage ist (nicht für einen Festtag).", en: "Nothing was changed. An address exists only for an event without a parent event that is not a template (not for a festival day)." },
  public_address_limit: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Der Verein hat die Höchstzahl belegter Pfadnamen erreicht (100) oder das Event zu viele frühere Unterseiten-Namen (20). Frühere Namen freigeben.", en: "Nothing was changed. The club has reached the maximum of used path names (100) or the event has too many former subpage names (20). Release former names." },
  public_address_body_invalid: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Die Eingabe passt nicht zur Adresse eines Events (ein unbekanntes oder falsches Feld).", en: "Nothing was changed. The input does not fit the address of an event (an unknown or wrong field)." },
  // publication v1 § 12, v2 § 17 (cai.event.52 to .57, studio-publication.ts): the event-service's codes, prefixed.
  studio_publication_not_previewable: { code: "CONFLICT", de: "Es wurde keine Vorschau angelegt. Der Auftrag ist nicht mehr offen; eine Vorschau gibt es nur, solange er eingereicht oder bestätigt ist.", en: "No preview was created. The order is no longer open; a preview exists only while it is submitted or confirmed." },
  studio_publication_not_confirmable: { code: "CONFLICT", de: "Es wurde nichts bestätigt. Der Auftrag wartet nicht mehr auf den Verein (schon bestätigt, beendet oder die Frist ist vorbei). Den Stand mit cai.event.53.studio_publication_show ansehen; Studio reicht bei Bedarf neu ein.", en: "Nothing was confirmed. The order no longer waits for the club (already confirmed, ended, or the deadline has passed). Look at it with cai.event.53.studio_publication_show; Studio submits again if needed." },
  studio_publication_confirmation_mismatch: { code: "CONFLICT", de: "Es wurde nichts bestätigt. Prüfsumme, Termin oder Stand der Phasenzeilen passen nicht mehr zu dem, was die Vorschau gezeigt hat. Neu ansehen und erneut bestätigen.", en: "Nothing was confirmed. The checksum, date or state of the phase rows no longer match what the preview showed. Look again and confirm again." },
  studio_publication_confirmation_blocked: { code: "CONFLICT", de: "Die erneute Prüfung beim Bestätigen ist gescheitert; der Auftrag ist jetzt gesperrt. Den Grund nennt cai.event.53.studio_publication_show im Feld reason. Studio reicht eine neue Fassung ein.", en: "The check on confirming failed; the order is now blocked. cai.event.53.studio_publication_show names the reason in the field reason. Studio submits a new version." },
  studio_publication_activation_time_passed: { code: "CONFLICT", de: "Es wurde nichts bestätigt. Der Termin liegt weniger als 2 Minuten in der Zukunft oder ist vorbei. Studio reicht einen neuen Auftrag mit späterem Termin ein.", en: "Nothing was confirmed. The date is less than 2 minutes ahead or has passed. Studio submits a new order with a later date." },
  studio_publication_review_pending: { code: "CONFLICT", de: "Es wurde nichts bestätigt. Comvenio hat dieses Spiel noch nicht geprüft und freigegeben. Erst nach der Freigabe bestätigen; den Prüfstand zeigt cai.event.53.studio_publication_show.", en: "Nothing was confirmed. Comvenio has not yet reviewed and approved this game. Confirm only after the approval; cai.event.53.studio_publication_show shows the review." },
  studio_publication_reviewer_conflict: { code: "PERMISSION_DENIED", de: "Es wurde nichts bestätigt. Wer dieses Spiel für Comvenio geprüft hat, darf es nicht auch für den Verein bestätigen. Eine andere berechtigte Person bestätigt.", en: "Nothing was confirmed. Whoever reviewed this game for Comvenio may not also confirm it for the club. Another authorised person confirms." },
  studio_publication_not_withdrawable: { code: "CONFLICT", de: "Es wurde nichts zurückgenommen. Der Auftrag ist schon beendet (abgelehnt, zurückgezogen, abgelaufen, gesperrt oder ersetzt).", en: "Nothing was taken back. The order has already ended (rejected, withdrawn, expired, blocked or replaced)." },
  studio_publication_target_changed: { code: "CONFLICT", de: "Es wurde nichts zurückgenommen. Die Seite wurde seit der Veröffentlichung geändert, oder sie wird gerade geändert. Die Änderung mit den gewohnten Werkzeugen zurücknehmen oder erneut versuchen.", en: "Nothing was taken back. The page was changed since the publication, or is being changed right now. Undo the change with the usual tools or try again." },
  studio_publication_kill_switch: { code: "CONFLICT", de: "Es wurde keine Vorschau angelegt. Comvenio hat die Auslieferung von Spielen für diesen Verein oder für alle angehalten, oder die Freigabe dieses Spiels ist entzogen.", en: "No preview was created. Comvenio has stopped delivering games for this club or for all, or the approval of this game has been revoked." },
  studio_publication_rules_changed: { code: "CONFLICT", de: "Es wurde keine Vorschau angelegt. Das Spiel besteht die heutige Prüfung von Comvenio nicht mehr. Studio reicht eine neue Fassung ein.", en: "No preview was created. The game no longer passes Comvenio's current check. Studio submits a new version." },
  studio_publication_state_changed: { code: "CONFLICT", de: "Es wurde nichts zurückgenommen. Der Auftrag hat seinen Zustand seit der Vorschau geändert (etwa inzwischen veröffentlicht). Neu ansehen und erneut bestätigen.", en: "Nothing was taken back. The order changed its state since the preview (for example it went live meanwhile). Look again and confirm again." },
  // publication v2 § 11.1, § 17: the frame slot rahmen.
  "scaffold_invalid: rahmen_config": { code: "VALIDATION_FAILED", de: "Ein Slot rahmen hat eine ungültige Form: app_key (a-z, 0-9, Bindestrich), titel (1 bis 80 Zeichen), hoehe (240 bis 900), optional seitenverhaeltnis und poster_file_id; höchstens zwei je Zeile.", en: "A slot rahmen has an invalid form: app_key (a-z, 0-9, hyphen), titel (1 to 80 characters), hoehe (240 to 900), optionally seitenverhaeltnis and poster_file_id; at most two per row." },
  slot_kind_not_allowed: { code: "VALIDATION_FAILED", de: "Diese Slot-Art ist hier nicht erlaubt: rahmen nie im Kopf und erst, wenn Comvenio ihn freigeschaltet hat; stage nie.", en: "This slot kind is not allowed here: rahmen never in the header and only once Comvenio has enabled it; stage never." },
  // Deleting a festival day or an event (cai.event.45.event_delete, event-loeschen v1 § 2.1, § 11): the event-service's
  // codes of the dry run, prefixed by the connector so a bare word of another service never takes these sentences.
  event_delete_event_nicht_gefunden: { code: "NOT_FOUND", de: "Es wurde nichts gelöscht. Dieses Event gibt es im gewählten Verein nicht (oder es ist schon gelöscht). Die Kennung mit cai.event.01.list oder cai.event.27 list prüfen.", en: "Nothing was deleted. This event does not exist in the selected club (or it is already deleted). Check the id with cai.event.01.list or cai.event.27 list." },
  event_delete_recht_wurzel_noetig: { code: "PERMISSION_DENIED", de: "Es wurde nichts gelöscht. Das Löschen dieses Festtags berührt auch Bereiche oder Strukturen des ganzen Fests; dafür ist „Veranstaltungen verwalten“ auch am Fest nötig. Jemand mit diesem Recht am Fest kann den Festtag löschen.", en: "Nothing was deleted. Deleting this festival day also touches areas or structures of the whole festival; that needs \"manage events\" at the festival too. Someone with this right at the festival can delete the day." },
  event_delete_fest_wird_umgestellt: { code: "CONFLICT", de: "Es wurde nichts gelöscht. Für dieses Fest läuft gerade eine Zusammenführung der Bereiche. Warten, bis sie fertig ist (cai.event.44.area_merge, status), dann die Vorschau erneut anfordern.", en: "Nothing was deleted. The areas of this festival are being merged right now. Wait until it is finished (cai.event.44.area_merge, status), then request the preview again." },
  event_delete_lauf_unterbrochen: { code: "CONFLICT", de: "Es wurde nichts gelöscht. Eine Zusammenführung der Bereiche dieses Fests ist unterbrochen. Erst diese klären (cai.event.44.area_merge, status), dann die Vorschau erneut anfordern.", en: "Nothing was deleted. A merge of the areas of this festival is interrupted. Resolve it first (cai.event.44.area_merge, status), then request the preview again." },
  event_delete_loeschung_laeuft: { code: "CONFLICT", de: "Es wurde nichts gelöscht. Für dieses Fest läuft gerade ein Löschlauf oder eine Wiederherstellung. Später die Vorschau erneut anfordern.", en: "Nothing was deleted. A deletion or a restore is running for this festival right now. Request the preview again later." },
  // festival-areas v1 § 2.3, § 2.4, § 3, § 4 and menu-sold-out-staff v1.1 § 3 (cai.event.09 day routes, cai.event.10/11 with a day,
  // cai.event.28 day_rule and sold_out with a day): the services' codes, prefixed by the connector so a bare word of another service
  // never takes these sentences.
  area_day_fest_nicht_umgestellt: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Die Bereiche dieses Fests sind noch nicht zusammengeführt; Einstellungen je Festtag gibt es erst danach (cai.event.44.area_merge).", en: "Nothing was changed. The areas of this festival are not merged yet; settings per festival day exist only afterwards (cai.event.44.area_merge)." },
  area_day_bereich_gehoert_zum_fest: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Bereiche gehören zum ganzen Fest, nicht zu einem Festtag. Mit der Kennung des Fests (in Klammern, sonst parent_event_id des Festtags, cai.event.02.show) erneut senden und den Tag am Bereich einstellen (days_show, day_set).", en: "Nothing was changed. Areas belong to the whole festival, not to a festival day. Send again with the id of the festival (in brackets, otherwise the parent_event_id of the day, cai.event.02.show) and set the day on the area (days_show, day_set)." },
  area_day_text_leer: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Ein leerer Text wird nicht gespeichert. Zum Zurücksetzen auf den Text des Bereichs public_text: null senden.", en: "Nothing was changed. An empty text is not stored. To go back to the area's text send public_text: null." },
  area_day_stand_veraltet: { code: "CONFLICT", de: "Es wurde nichts geändert. Dieser Tag wurde inzwischen geändert. Mit days_show neu lesen und mit der neuen version erneut senden.", en: "Nothing was changed. This day was changed in the meantime. Read it again with days_show and send again with the new version." },
  area_day_tag_hat_eintraege: { code: "CONFLICT", de: "Es wurde nichts geändert. An diesem Tag gibt es noch Einträge (Anzahl je Art in Klammern: Fenster, Programm, Aufgaben, Schichten, Karten; ? heißt: gerade nicht zählbar). Erst diese Einträge einzeln entfernen oder verschieben, dann den Tag auf inaktiv setzen.", en: "Nothing was changed. This day still has entries (counts in brackets: windows, programme, tasks, shifts, cards; ? means not countable right now). Remove or move these entries one by one first, then set the day inactive." },
  area_day_pruefung_nicht_moeglich: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Einträge dieses Tags ließen sich gerade nicht zählen; ein Tag wird nie blind auf inaktiv gesetzt. Bitte in einigen Minuten erneut senden.", en: "Nothing was changed. The entries of this day could not be counted just now; a day is never set inactive blindly. Send again in a few minutes." },
  area_day_tag_nicht_im_fest: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Dieser Festtag gehört nicht zu diesem Fest. Die Festtage zeigt days_show.", en: "Nothing was changed. This festival day does not belong to this festival. days_show lists the festival days." },
  area_day_bereich_tag_inaktiv: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Der Bereich ist an diesem Festtag nicht aktiv. Erst den Tag aktivieren (day_set mit is_active: true).", en: "Nothing was changed. The area is not active on this festival day. Activate the day first (day_set with is_active: true)." },
  area_day_bereich_nicht_im_fest: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Der Bereich gehört nicht zu diesem Fest oder diesem Festtag. Bereiche liegen am Fest selbst, nicht an einem Festtag.", en: "Nothing was changed. The area does not belong to this festival or this festival day. Areas belong to the festival itself, not to a festival day." },
  area_day_bereich_name_vergeben: { code: "CONFLICT", de: "Es wurde nichts geändert. Dieses Fest hat schon einen Bereich mit diesem Namen (Groß- und Kleinschreibung und doppelte Leerzeichen zählen nicht). Einen anderen Namen wählen.", en: "Nothing was changed. This festival already has an area with this name (case and repeated spaces do not count). Choose another name." },
  area_day_tagesroute_verwenden: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Bei einem zusammengeführten Fest werden die Zeitfenster je Festtag gesetzt: hours_day_set mit day_event_id (Stand aus days_show).", en: "Nothing was changed. At a merged festival the windows are set per festival day: hours_day_set with day_event_id (version from days_show)." },
  area_day_tag_noetig: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Hier ist ein Festtag nötig: day_event_id angeben, bei „alle entfernen“ ausdrücklich auch alle_tage: true.", en: "Nothing was changed. A festival day is needed here: send day_event_id, and for \"remove all\" explicitly alle_tage: true." },
  area_day_tag_passt_nicht: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Der Festtag passt nicht zu dieser Tageskarte; bei einer Tageskarte ist es der Tag, zu dem die Karte gehört.", en: "Nothing was changed. The festival day does not fit this day card; for a day card it is the day the card belongs to." },
  area_day_karte_nicht_am_tag: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Diese Karte gilt an diesem Festtag nicht (Kartenregel eigene oder keine, oder der Bereich ist nicht aktiv). Mit day_rule_show prüfen.", en: "Nothing was changed. This card does not apply on this festival day (card rule eigene or keine, or the area is not active). Check with day_rule_show." },
  area_day_fest_wird_umgestellt: { code: "CONFLICT", de: "Es wurde nichts geändert. Für dieses Fest läuft gerade eine Zusammenführung der Bereiche. Später erneut senden (cai.event.44.area_merge, status).", en: "Nothing was changed. The areas of this festival are being merged right now. Send again later (cai.event.44.area_merge, status)." },
  area_day_bereich_zusammengefuehrt: { code: "CONFLICT", de: "Es wurde nichts geändert. Dieser Tagesbereich wurde in einen Bereich des Fests zusammengeführt. Den Bereich des Fests verwenden.", en: "Nothing was changed. This day area was merged into an area of the festival. Use the festival's area." },
  // festival-areas v1 § 3 Nr. 5 (cai.task.05/06/07 with day_event_id): the task-service's refusals of a festival day,
  // prefixed by the connector so a bare word of another service never takes these sentences.
  task_day_tag_nicht_im_fest: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Dieser Festtag gehört nicht zum Fest des Bereichs der Aufgabe (oder die Aufgabe liegt nicht an einem Bereich einer Veranstaltung). Die Festtage zeigt cai.event.09 days_show.", en: "Nothing was written. This festival day does not belong to the festival of the task's area (or the task is not at an area of an event). cai.event.09 days_show lists the festival days." },
  task_day_tag_passt_nicht: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Die Aufgabe gehört zur Checkliste eines anderen Festtags; day_event_id muss dieser Tag sein.", en: "Nothing was written. The task belongs to the checklist of another festival day; day_event_id must be that day." },
  task_day_fest_nicht_umgestellt: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Die Bereiche dieses Fests sind noch nicht zusammengeführt; einen Festtag an Aufgaben gibt es erst danach (cai.event.44.area_merge). Ohne day_event_id senden.", en: "Nothing was written. The areas of this festival are not merged yet; a festival day on tasks exists only afterwards (cai.event.44.area_merge). Send without day_event_id." },
  task_day_bereich_tag_inaktiv: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Der Bereich ist an diesem Festtag nicht aktiv. Erst den Tag aktivieren (cai.event.09 day_set mit is_active: true).", en: "Nothing was written. The area is not active on this festival day. Activate the day first (cai.event.09 day_set with is_active: true)." },
  task_day_pruefung_nicht_moeglich: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Der Festtag ließ sich gerade nicht prüfen; ohne Prüfung wird nichts gespeichert. Bitte in einigen Minuten erneut senden.", en: "Nothing was written. The festival day could not be checked just now; nothing is stored unchecked. Send again in a few minutes." },
  // shift-confirmation v1.1 § 2, § 7 (cai.task.15.help_offer): the task-service's codes of the help offers, prefixed by the connector.
  help_offer_nicht_gefunden: { code: "NOT_FOUND", de: "Dieses Fest gibt es im gewählten Verein nicht, du darfst es nicht sehen, du bist dort kein aktives Mitglied (für die Liste: dir fehlt „Aufgaben verwalten“ am Fest), oder dieses Angebot gehört nicht dir. Eigene Angebote zeigt help_offers_mine.", en: "This festival does not exist in the selected club, you may not see it, you are no active member there (for the list: you lack \"manage tasks\" at the festival), or this offer is not yours. help_offers_mine lists your own offers." },
  help_offer_keine_festwurzel: { code: "CONFLICT", de: "Es wurde nichts geändert. Das ist ein Festtag; ein Hilfsangebot gilt für das ganze Fest. Die Kennung des Fests angeben (parent_event_id des Festtags, cai.event.02.show).", en: "Nothing was changed. This is a festival day; a help offer applies to the whole festival. Give the festival's id (the parent_event_id of the day, cai.event.02.show)." },
  help_offer_kein_fest: { code: "CONFLICT", de: "Es wurde nichts geändert. Diese Veranstaltung ist kein Fest; Hilfsangebote gibt es nur bei Festen.", en: "Nothing was changed. This event is not a festival; help offers exist only for festivals." },
  help_offer_fest_vorbei: { code: "CONFLICT", de: "Es wurde nichts geändert. Das Fest ist vorbei oder abgesagt; ein neues Hilfsangebot geht nicht mehr, und die Liste zeigt keine Angebote mehr. Zurückziehen geht weiter (help_offer_withdraw).", en: "Nothing was changed. The festival is over or cancelled; a new help offer is no longer possible, and the list shows no offers any more. Withdrawing still works (help_offer_withdraw)." },
  help_offer_fest_wird_umgestellt: { code: "CONFLICT", de: "Es wurde nichts geändert. Für dieses Fest läuft gerade eine Zusammenführung der Bereiche. Später erneut senden; zurückziehen geht jederzeit (help_offer_withdraw, help_offer_withdraw_mine).", en: "Nothing was changed. The areas of this festival are being merged right now. Send again later; withdrawing works at any time (help_offer_withdraw, help_offer_withdraw_mine)." },
  help_offer_zu_viele_angebote: { code: "CONFLICT", de: "Es wurde nichts geändert. Dieses Fest hat schon die höchste Zahl an Hilfsangeboten (2000).", en: "Nothing was changed. This festival already has the highest number of help offers (2000)." },
  help_offer_pruefung_nicht_moeglich: { code: "CONFLICT", de: "Es wurde nichts geändert. Ob du dieses Fest sehen darfst oder wer aktives Mitglied ist, ließ sich gerade nicht prüfen; es wird nie ungeprüft gespeichert und nie eine leere Liste gezeigt. Bitte in einigen Minuten erneut senden.", en: "Nothing was changed. Whether you may see this festival or who is an active member could not be checked just now; nothing is stored unchecked and no empty list is shown. Send again in a few minutes." },
  // Guest feed edit (cai.event.36 edit): the message-service's 403, someone else's post or a hidden one.
  feed_post_not_editable: { code: "PERMISSION_DENIED", de: "Es wurde nichts geändert. Einen Beitrag bearbeiten kann nur, wer ihn geschrieben hat, und nur, solange er nicht ausgeblendet ist. Sonst den Beitrag ausblenden (reject) und neu schreiben (post).", en: "Nothing was changed. A post can be edited only by its author, and only while it is not hidden. Otherwise hide it (reject) and write it anew (post)." },
  // Sponsor link update (cai.event.18 link_update) and area hours (cai.event.09 hours_*): the link
  // is not one of the named event, or the area does not exist (homepage-datenanker v1.3).
  sponsor_link_not_in_event: { code: "NOT_FOUND", de: "Es wurde nichts geändert. Diese Sponsor-Verknüpfung gehört nicht zu diesem Event.", en: "Nothing was changed. This sponsor link does not belong to this event." },
  area_not_found: { code: "NOT_FOUND", de: "Es wurde nichts geändert. Diesen Bereich gibt es nicht.", en: "Nothing was changed. This area does not exist." },
  // Image of an area (homepage-datenanker v1.4 § 1.2): the event-service checks the file in the club
  // storage before it stores anything; 503 of that check renamed by the area handler, because the
  // bare design_check_unavailable names the page skeleton.
  "area_image_invalid: datei_fremd": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Bild ist keine öffentliche Datei der Vereinsablage dieses Vereins (unbekannt, gelöscht oder aus einem anderen Verein). Eine Bilddatei des eigenen Vereins nehmen.", en: "Nothing was changed. The image is no public file of this club's storage (unknown, deleted or of another club). Take an image file of your own club." },
  "area_image_invalid: datei_nicht_fertig": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Bild ist noch nicht fertig hochgeladen. Den Upload abschließen und erneut senden.", en: "Nothing was changed. The image is not completely uploaded yet. Finish the upload and send again." },
  "area_image_invalid: datei_privat": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Bild ist nicht öffentlich. Die Datei öffentlich stellen (cai.data.10.visibility) und erneut senden.", en: "Nothing was changed. The image is not public. Make the file public (cai.data.10.visibility) and send again." },
  "area_image_invalid: datei_ordner": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Du darfst den Ordner des Bilds nicht lesen. Ein Bild aus einem Ordner nehmen, den du lesen darfst.", en: "Nothing was changed. You may not read the folder of the image. Take an image from a folder you may read." },
  "area_image_invalid: datei_typ": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Die Datei ist kein Bild; erlaubt sind JPEG, PNG, WEBP und AVIF.", en: "Nothing was changed. The file is no image; JPEG, PNG, WEBP and AVIF are allowed." },
  "area_image_invalid: v4_stufe": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Bilder an Bereichen sind auf Comvenio noch nicht freigegeben; ohne image_file_id senden.", en: "Nothing was changed. Images of areas are not released on Comvenio yet; send without image_file_id." },
  area_image_invalid: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Bild wurde abgelehnt: Es muss eine öffentliche, fertig hochgeladene Bilddatei der Vereinsablage dieses Vereins sein.", en: "Nothing was changed. The image was refused: it must be a public, completely uploaded image file of this club's storage." },
  area_image_check_unavailable: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Die Prüfung des Bilds in der Vereinsablage war nicht erreichbar; bitte in einigen Minuten erneut senden.", en: "Nothing was written. The check of the image in the club storage could not be reached; send it again in a few minutes." },
  // v1.4.2 § 2: the hours of this area live in its windows (/hours); a changed old column is refused.
  area_hours_migrated: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Die Öffnungszeiten dieses Bereichs werden nur noch als Zeitfenster gepflegt: mit operation hours_set setzen, mit hours_show lesen.", en: "Nothing was changed. The opening hours of this area are kept as time windows only: set them with operation hours_set, read them with hours_show." },
  // fest-planungswarnungen v1 § 7: the refused opening windows by a fixed reason (422, nothing
  // written); the sentence names no day and no time. The bare code is an unknown reason, cut by the
  // hours handler (§ 8.4).
  "hours_invalid: ende_vor_beginn": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Ende muss nach dem Beginn liegen.", en: "Nothing was changed. The end must be after the start." },
  "hours_invalid: zu_lang": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Ein Zeitfenster gilt für einen Tag (höchstens 24 Stunden); bitte je Tag ein Fenster.", en: "Nothing was changed. A time window covers one day (at most 24 hours); please use one window per day." },
  "hours_invalid: tag_passt_nicht": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Der angegebene Tag passt nicht zum Beginn des Zeitfensters.", en: "Nothing was changed. The given day does not match the start of the time window." },
  "hours_invalid: ueberschneidung": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Zwei Zeitfenster überschneiden sich.", en: "Nothing was changed. Two time windows overlap." },
  hours_invalid: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Die Öffnungszeiten sind ungültig.", en: "Nothing was changed. The opening hours are invalid." },
  // fest-planungswarnungen v1 § 6: a table refused with a fixed code (409, nothing written); the
  // sentence is the service's fixed message, never its text.
  table_occupied: { code: "CONFLICT", de: "Es wurde nichts geändert. Der Tisch ist schon belegt – bitte zuerst freigeben oder ersetzen.", en: "Nothing was changed. The table is taken already – release or replace it first." },
  table_occupation_changed: { code: "CONFLICT", de: "Es wurde nichts geändert. Der Tisch wurde inzwischen anders belegt – bitte neu laden.", en: "Nothing was changed. The table was taken differently meanwhile – please reload." },
  table_two_parties: { code: "CONFLICT", de: "Es wurde nichts geändert. Ein Tisch kann nur einer Partei zugeordnet sein.", en: "Nothing was changed. A table can belong to one party only." },
  table_number_taken: { code: "CONFLICT", de: "Es wurde nichts geändert. Diese Tischnummer ist in diesem Plan an diesem Tag schon vergeben.", en: "Nothing was changed. This table number is taken already in this plan on this day." },
  // homepage-datenanker v1.5 (§ 2.1, § 4.1, § 6.1, § 7, § 9 step 4): the new fields of the festival page.
  // Contract event-lageplan-marker-sichtbarkeit v1 § 4.2: the event-service does not know is_public at markers yet.
  marker_visibility_unsupported: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Der Dienst kennt die Sichtbarkeit von Markern („Nur intern“) hier noch nicht; ein Marker bliebe öffentlich.", en: "Nothing was written. The service does not know the visibility of markers (\"internal only\") here yet; a marker would stay public." },
  field_not_saved: { code: "CONFLICT", de: "Die Änderung wurde gesendet, aber beim Zurücklesen fehlte mindestens eines der neuen Felder (Festtag, Ortstext, Bildart, Bestätigung „unentgeltlich“ oder Planungsstand). Die übrigen Felder sind gespeichert. Mit show oder list nachsehen; fehlt das Feld weiter, kennt Comvenio es hier noch nicht.", en: "The change was sent, but reading it back did not show at least one of the new fields (festival day, place text, image kind, unpaid support confirmation or planning date). The other fields are saved. Check with show or list; if the field is still missing, Comvenio does not know it here yet." },
  program_place_with_area: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Einen Ortstext (place_text) hat nur ein Programmpunkt ohne eigenen Bereich, also am Standardbereich. Entweder den Bereich oder den Ortstext weglassen.", en: "Nothing was changed. Only a programme item without an area of its own (at the default area) has a place text (place_text). Leave out either the area or the place text." },
  "day_image_invalid: datei_fremd": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Bild des Festtags ist keine öffentliche Datei der Vereinsablage dieses Vereins (unbekannt, gelöscht oder aus einem anderen Verein). Eine Bilddatei des eigenen Vereins nehmen.", en: "Nothing was changed. The image of the festival day is no public file of this club's storage (unknown, deleted or of another club). Take an image file of your own club." },
  "day_image_invalid: datei_nicht_fertig": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Bild des Festtags ist noch nicht fertig hochgeladen. Den Upload abschließen und erneut senden.", en: "Nothing was changed. The image of the festival day is not completely uploaded yet. Finish the upload and send again." },
  "day_image_invalid: datei_privat": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Bild des Festtags ist nicht öffentlich. Die Datei öffentlich stellen (cai.data.10.visibility) und erneut senden.", en: "Nothing was changed. The image of the festival day is not public. Make the file public (cai.data.10.visibility) and send again." },
  "day_image_invalid: datei_ordner": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Du darfst den Ordner des Festtagsbilds nicht lesen. Ein Bild aus einem Ordner nehmen, den du lesen darfst.", en: "Nothing was changed. You may not read the folder of the festival day's image. Take an image from a folder you may read." },
  "day_image_invalid: datei_typ": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Die Datei ist kein Bild; erlaubt sind JPEG, PNG, WEBP und AVIF.", en: "Nothing was changed. The file is no image; JPEG, PNG, WEBP and AVIF are allowed." },
  "day_image_invalid: v4_stufe": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Bilder an Festtagen sind auf Comvenio noch nicht freigegeben; ohne day_image_file_id senden.", en: "Nothing was changed. Images of festival days are not released on Comvenio yet; send without day_image_file_id." },
  day_image_invalid: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Das Bild des Festtags wurde abgelehnt: Es muss eine öffentliche, fertig hochgeladene Bilddatei der Vereinsablage dieses Vereins sein.", en: "Nothing was changed. The image of the festival day was refused: it must be a public, completely uploaded image file of this club's storage." },
  day_image_check_unavailable: { code: "CONFLICT", de: "Es wurde nichts geschrieben. Die Prüfung des Festtagsbilds in der Vereinsablage war nicht erreichbar; bitte in einigen Minuten erneut senden.", en: "Nothing was written. The check of the festival day's image in the club storage could not be reached; send it again in a few minutes." },
  support_and_sponsored: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Ein Partner ist entweder „gesponsert“ (Werbung) oder unentgeltlich „Supported by“, nie beides. Zuerst „gesponsert“ entfernen (is_sponsored false), wenn er wirklich nichts dafür bekommt.", en: "Nothing was changed. A partner is either sponsored (advertising) or unpaid \"Supported by\", never both. First remove \"sponsored\" (is_sponsored false) if the partner really gets nothing in return." },
  plan_stand_in_future: { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Der Planungsstand darf nicht nach dem heutigen Tag liegen; ein Datum bis heute senden.", en: "Nothing was changed. The planning date must not be after today; send a date up to today." },
  event_not_in_club: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Das Event gehört nicht zum gewählten Verein.", en: "Nothing was written. The event does not belong to the selected club." },
  festival_not_in_club: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Das Fest gehört nicht zum gewählten Verein.", en: "Nothing was written. The festival does not belong to the selected club." },
  // Festival catering (event-festival-catering v1/v2; codex CLI catering 2026-12-07, findings 4 and 8).
  festival_weak_version: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Bitte die Fassung ohne W/ mitsenden, so wie sie gelesen wurde.", en: "Nothing was written. Send the version without W/, as it was read." },
  // event-copy v1 § 5.2: the texts of the event page. Control keys (§ 1.3) are the planner's page
  // layout; the CLI does not offer them, the cause says so (instead of the catalog cause when all
  // refused keys are control keys, after it when only some are).
  copy_key_steuerung: { code: "COPY_KEY_NOT_SHOWN", place: "cause", de: "Seitenaufbau nur im Planer: Reihenfolge und Ausblenden der Abschnitte (_section_…) stellt der Planer der Veranstaltung ein, nicht diese Action.", en: "Page layout only in the planner: the order and hiding of the sections (_section_…) is set in the event planner, not with this action." },
  copy_key_steuerung_teils: { code: "COPY_KEY_NOT_SHOWN", place: "cause_append", de: "Seitenaufbau nur im Planer: Reihenfolge und Ausblenden der Abschnitte (_section_…) stellt der Planer der Veranstaltung ein, nicht diese Action.", en: "Page layout only in the planner: the order and hiding of the sections (_section_…) is set in the event planner, not with this action." },
  copy_event_not_carrier: {
    code: "VALIDATION_FAILED",
    de: "Es wurde nichts geändert. Texte gehören an die Festwurzel {event_id}; dort setzen.",
    en: "Nothing was changed. Texts belong to the festival root {event_id}; set them there.",
    fallback: { de: "Es wurde nichts geändert. Texte gehören an die Festwurzel; dort setzen.", en: "Nothing was changed. Texts belong to the festival root; set them there." },
  },
  "copy_value_invalid: leer": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Dieser Text lässt sich nicht ausblenden; mit operation reset kehrt die Vorgabe zurück.", en: "Nothing was changed. This text cannot be hidden; operation reset brings back the default." },
  "copy_value_invalid: zu_lang": {
    code: "VALIDATION_FAILED",
    de: "Es wurde nichts geändert. Der Text ist länger als erlaubt (höchstens {laenge} Zeichen).",
    en: "Nothing was changed. The text is longer than allowed (at most {laenge} characters).",
    fallback: { de: "Es wurde nichts geändert. Der Text ist länger als erlaubt.", en: "Nothing was changed. The text is longer than allowed." },
  },
  "copy_value_invalid: kein_text": { code: "VALIDATION_FAILED", de: "Es wurde nichts geändert. Der Wert muss Text sein.", en: "Nothing was changed. The value must be text." },
  // event-wochenvorschau v1 § 10 (cai.club.11/12): the fixed texts of the event-service and the
  // ai-service, read back to their code by the handler; cai.club.12 in mode `alt` needs plan_id.
  weekly_preview_rights: { code: "PERMISSION_DENIED", de: "Dafür brauchst du Veranstaltungsrechte in dieser Abteilung.", en: "You need event rights in this department for that." },
  weekly_preview_not_found: { code: "NOT_FOUND", de: "Wochenvorschau nicht gefunden", en: "Weekly preview not found" },
  weekly_preview_switch_in_progress: { code: "CONFLICT", de: "Die Wochenvorschau wird gerade umgestellt. Bitte versuche es in ein paar Minuten erneut.", en: "The weekly preview is being switched over right now. Please try again in a few minutes." },
  weekly_preview_moved: { code: "CONFLICT", de: "Die Wochenvorschau ist umgezogen. Bitte lade die Seite neu oder aktualisiere die Kommandozeile.", en: "The weekly preview has moved. Please reload the page or update the command line." },
  idempotency_conflict: { code: "CONFLICT", de: "Diese Anfrage wurde schon mit anderen Angaben gestellt.", en: "This request was already made with other details." },
  weekly_preview_source_unavailable: { code: "CONFLICT", de: "Die Termine konnten gerade nicht geladen werden. Bitte versuche es gleich noch einmal.", en: "The events could not be loaded right now. Please try again shortly." },
  weekly_preview_invalid: { code: "VALIDATION_FAILED", de: "Die Angaben für die Wochenvorschau passen nicht.", en: "The details for the weekly preview do not fit." },
  weekly_preview_plan_id_required: { code: "VALIDATION_FAILED", de: "Für diesen Verein braucht die Liste noch plan_id (aus der Antwort von cai.club.11.weekly_preview_create).", en: "For this club the list still needs plan_id (from the answer of cai.club.11.weekly_preview_create)." },
  // event-wochenvorschau v1.2 W7, W13 S5/S10.
  weekly_preview_weekend_unavailable: { code: "CONFLICT", de: "Die Wochenendvorschau gibt es für diesen Verein noch nicht.", en: "The weekend preview is not available for this club yet." },
  weekend_club_only: { code: "VALIDATION_FAILED", de: "Das Wochenende gibt es bisher nur für Vereinsautomatisierungen.", en: "The weekend is available only for club automations so far." },
  weekend_not_switched: { code: "VALIDATION_FAILED", de: "Die Wochenendvorschau gibt es für diesen Verein noch nicht.", en: "The weekend preview is not available for this club yet." },
  automation_client_outdated: { code: "CONFLICT", de: "Es wurde nichts geändert. Die Automatisierung nutzt einen Zeitraum, den diese Kommandozeile noch nicht kennt. Bitte lade die Automatisierung neu (cai.club.18.automation_show) und aktualisiere die Kommandozeile.", en: "Nothing was changed. The automation uses a period this command line does not know yet. Please reload the automation (cai.club.18.automation_show) and update the command line." },
  festival_switch_on_needs_versions: { code: "VALIDATION_FAILED", de: "Es wurde nichts geschrieben. Eine Freigabe geht nur mit den gezeigten Fassungen: bitte aus mine version, privacy_notice.text_version (als privacy_notice_version) und bei der Freigabe consent_text_version mitsenden.", en: "Nothing was written. Switching on needs the versions shown: send from mine version, privacy_notice.text_version (as privacy_notice_version) and, for the consent, consent_text_version." },
});

/**
 * The fixed sentence of a connector reason, or null when the reason has none for this code. Its
 * placeholders are filled from `values` (event-copy v1: {event_id}, {laenge}); without them the
 * reason's fallback sentence is used.
 */
export function publicReasonSentence(
  code: PublicErrorCode,
  reason: string | null | undefined,
  lang: PublicErrorLang,
  values: Record<string, string> = {},
): string | null {
  if (!reason || !Object.hasOwn(PUBLIC_REASON_SENTENCES, reason)) return null;
  const entry = PUBLIC_REASON_SENTENCES[reason]!;
  if (entry.code !== code) return null;
  if (!/\{[a-z_]+\}/u.test(entry[lang])) return entry[lang];
  return fill(entry[lang], values) ?? entry.fallback?.[lang] ?? entry[lang].replace(/\s*\{[a-z_]+\}/gu, "");
}

/** Where a reason's sentence goes (event-copy v1 § 5.2: the planner's cause of control keys). */
function reasonPlace(code: PublicErrorCode, reason: string | null | undefined): "message" | "cause" | "cause_append" | "replace" {
  if (!reason || !Object.hasOwn(PUBLIC_REASON_SENTENCES, reason)) return "message";
  const entry = PUBLIC_REASON_SENTENCES[reason]!;
  return entry.code === code ? entry.place ?? "message" : "message";
}

/** The reason's own next step, bound to its code like the sentence. */
function reasonNextCommand(code: PublicErrorCode, reason: string | null | undefined): string | null {
  if (!reason || !Object.hasOwn(PUBLIC_REASON_SENTENCES, reason)) return null;
  const entry = PUBLIC_REASON_SENTENCES[reason]!;
  return entry.code === code ? entry.next_command ?? null : null;
}

/** The names of a copy refusal that may be shown (event-copy v1 § 2.1 Nr. 5): `?` or a key-like name, at most 10. */
export function publicCopyKeys(keys: unknown): string[] {
  if (!Array.isArray(keys)) return [];
  return keys.filter((key): key is string => typeof key === "string" && (key === "?" || /^[A-Za-z0-9_.-]{1,100}$/u.test(key))).slice(0, 10);
}

/**
 * The sentences a connector refusal carries beside its code (finanz-fluss v1.5 § 6 no. 3, no. 5):
 * one printable line each, at most 400 characters, at most four. A longer one is never cut; it is
 * left out. The connector builds them only from checked fields, never from a service's text.
 * A refusal that lists what a person has to decide on may be longer (REFUSAL_NOTES_MAX).
 */
export function publicRefusalNotes(notes: unknown, reason?: unknown): string[] {
  if (!Array.isArray(notes)) return [];
  return notes
    .filter((note): note is string => typeof note === "string")
    .map((note) => note.trim())
    .filter((note) => note.length > 0 && note.length <= 400 && !/[\u0000-\u001f\u007f]/u.test(note))
    .slice(0, typeof reason === "string" && Object.hasOwn(REFUSAL_NOTES_MAX, reason) ? REFUSAL_NOTES_MAX[reason] : 4);
}
/** claim_maybe_paid names every entry not_paid_by can take (50, each with its id). */
const REFUSAL_NOTES_MAX: Readonly<Record<string, number>> = { claim_maybe_paid: 20 };

/** The field names of a FIELD_NOT_SAVED answer that may be shown: names only, at most 32. */
export function publicFieldNames(fields: unknown): string[] {
  if (!Array.isArray(fields)) return [];
  const names = fields.filter((field): field is string => typeof field === "string" && /^[a-z][a-z0-9_]{0,63}$/u.test(field));
  return [...new Set(names)].slice(0, 32);
}

/** --lang wins, then LC_ALL/LANG of the environment, otherwise German. */
export function resolvePublicErrorLang(
  explicit: string | undefined,
  env: Record<string, string | undefined> = {},
): PublicErrorLang {
  for (const raw of [explicit, env.LC_ALL, env.LANG]) {
    if (!raw) continue;
    const lang = raw.trim().toLowerCase().slice(0, 2);
    if (lang === "en") return "en";
    if (lang === "de") return "de";
    if (raw === explicit) break;
  }
  return "de";
}

function fill(template: string, values: Record<string, string>): string | null {
  let missing = false;
  const filled = template.replace(/\{([a-z_]+)\}/gu, (_, key: string) => {
    const value = values[key];
    if (value === undefined || value === "") missing = true;
    return value ?? "";
  });
  return missing ? null : filled;
}

/**
 * Renders a catalog entry. A template whose placeholder cannot be filled is
 * dropped rather than shown half-empty: SCOPE_REQUIRED without known scopes
 * falls back to a plain login, which requests all scopes.
 */
export function renderPublicError(input: {
  code: PublicErrorCode;
  lang: PublicErrorLang;
  request_id?: string | null;
  required_scopes?: readonly string[];
  granted_scopes?: readonly string[];
  /** A connector reason (`detail`); a reason of PUBLIC_REASON_SENTENCES adds its sentence. */
  reason?: string | null;
  /** Waiting time of a RATE_LIMITED answer (Retry-After, fair-use bucket); named in the cause. */
  retry_after_seconds?: number | null;
  /** FIELD_NOT_SAVED: the sent fields the read-back did not show; only field names are named. */
  fields?: readonly string[] | null;
  /** event-copy v1 § 5.2: the keys of COPY_KEY_NOT_SHOWN (named in the message) or of copy_value_invalid. */
  keys?: readonly string[] | null;
  /** event-copy v1 § 5.2: the festival root of copy_event_not_carrier (a UUID). */
  event_id?: string | null;
}): PublicError {
  const entry = PUBLIC_ERROR_CATALOG[input.code] ?? PUBLIC_ERROR_CATALOG.UNKNOWN_ERROR!;
  const required = [...new Set(input.required_scopes ?? [])].sort();
  const login = [...new Set([...(input.granted_scopes ?? []), ...required])].sort();
  const values: Record<string, string> = {
    required_scopes: required.join(", "),
    login_scopes: login.join(","),
  };
  const text = entry[input.lang];
  const cause = fill(text.cause, values);
  const nextCommand = entry.next_command === null ? null : fill(entry.next_command, values);
  const keys = publicCopyKeys(input.keys);
  const limits = eventCopyLimits(keys);
  const sentence = publicReasonSentence(input.code, input.reason, input.lang, {
    ...(typeof input.event_id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(input.event_id) ? { event_id: input.event_id } : {}),
    ...(limits.length > 0 ? { laenge: limits.join(input.lang === "en" ? " or " : " bzw. ") } : {}),
  });
  const place = reasonPlace(input.code, input.reason);
  const wait = input.code === "RATE_LIMITED" ? waitSentence(input.retry_after_seconds, input.lang) : null;
  const catalogCause = cause ?? text.cause.replace(/\s*\{[a-z_]+\}/gu, "");
  const shownCause = sentence && place === "cause" ? sentence : sentence && place === "cause_append" ? `${catalogCause} ${sentence}` : catalogCause;
  // "Feld nicht übernommen: public_stand_date." (homepage-datenanker v1.5.3, decision 2026-12-11).
  const fields = input.code === "FIELD_NOT_SAVED" ? publicFieldNames(input.fields) : [];
  // "Text wird nicht angezeigt: foo.bar. Es wurde nichts geändert." (event-copy v1 § 5.2).
  const named = input.code === "COPY_KEY_NOT_SHOWN" && keys.length > 0
    ? text.message.replace(/^([^.]*)\./u, `$1: ${keys.join(", ")}.`)
    : null;
  const message = named ?? (fields.length > 0 ? `${text.message.replace(/\.$/u, "")}: ${fields.join(", ")}.` : text.message);
  return {
    code: input.code,
    message: sentence && place === "message" ? `${message} ${sentence}` : sentence && place === "replace" ? sentence : message,
    cause: wait ? `${shownCause} ${wait}` : sentence && place === "replace" ? "" : shownCause,
    next_command: reasonNextCommand(input.code, input.reason) ?? nextCommand
      ?? (input.code === "SCOPE_REQUIRED" ? "comvenio login" : entry.next_command),
    help: entry.help,
    request_id: input.request_id ?? null,
    lang: input.lang,
  };
}

/**
 * The real waiting time of a RATE_LIMITED answer. The limits differ by kind of request (a minute
 * for reads and writes, an hour for uploads and imports, bucket import_export), so the catalog
 * cause names no fixed time; the answer's own value is named here (test festival 2026-12-10:
 * "after a minute" was shown for about 90 minutes).
 */
export function waitSentence(seconds: number | null | undefined, lang: PublicErrorLang): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  const whole = Math.ceil(seconds);
  if (whole < 90) {
    return lang === "en" ? `Wait about ${whole} seconds, then repeat the same command.` : `Bitte etwa ${whole} Sekunden warten, dann denselben Befehl wiederholen.`;
  }
  const minutes = Math.ceil(whole / 60);
  return lang === "en" ? `Wait about ${minutes} minutes, then repeat the same command.` : `Bitte etwa ${minutes} Minuten warten, dann denselben Befehl wiederholen.`;
}

/** Plain-text form shared by the CLI and the connector's text content. */
export function formatPublicError(error: PublicError): string {
  const reference = error.lang === "en" ? "Request ID" : "Anfrage-ID";
  const more = error.lang === "en" ? "More" : "Mehr";
  const label = error.lang === "en" ? "Error" : "Fehler";
  return [
    `${label} ${error.code}: ${error.message}${error.cause ? ` ${error.cause}` : ""}`,
    ...(error.next_command ? [`→ ${error.next_command}`] : []),
    `${more}: comvenio help fehler ${error.code}`,
    ...(error.request_id ? [`${reference}: ${error.request_id}`] : []),
  ].join("\n");
}
