// Checked error codes of the persona commands (contract dev-personas-kennwort v1 § 4.4): a failure
// shows one of these codes and a fixed sentence, never the text of a library, a browser or a
// server answer. The code rides on a public CLI code, so exit codes and --json stay as elsewhere.
import type { PublicErrorCode } from "@comvenio/connector-contracts";

import { PublicCliError } from "../errors.ts";

export const PERSONA_ERRORS = {
  PERSONA_TARGET_NOT_DEV: ["CONFIG_INVALID", "Die Anmeldung zeigt nicht auf die festen Ziele der Entwicklungsumgebung; es wurde nichts gesendet."],
  PERSONA_KEYCHAIN_UNAVAILABLE: ["CONFIG_INVALID", "Der Schlüsselbund des Betriebssystems ist nicht erreichbar; Personas werden nur dort gespeichert."],
  PERSONA_NOT_IN_KEYCHAIN: ["USAGE_ERROR", "Zu dieser Persona liegt kein Eintrag im Schlüsselbund."],
  PERSONA_GRANT_REJECTED: ["AUTH_REQUIRED", "Die Anmeldung mit dem Grant der Persona wurde abgelehnt (widerrufen, abgelaufen oder unbekannt)."],
  PERSONA_IDENTITY_MISMATCH: ["PERMISSION_DENIED", "Der Grant im Schlüsselbund gehört nicht zu dieser Persona; es wurde nichts gesetzt."],
  PERSONA_HASH_INVALID: ["UNKNOWN_ERROR", "Der Kennwort-Hash hat nicht die verlangte Form; es wurde nichts gesendet."],
  PERSONA_PASSWORD_REJECTED: ["PERMISSION_DENIED", "Das Kennwort wurde nicht gesetzt; das vorbereitete Kennwort ist verworfen."],
  PERSONA_PASSWORD_UNKNOWN: ["OUTCOME_UNKNOWN", "Ob das Kennwort gesetzt wurde, ist unbekannt. „comvenio persona password“ erneut ausführen; bis dahin verweigert web-login."],
  PERSONA_PASSWORD_PENDING: ["OUTCOME_UNKNOWN", "Ein Kennwortwechsel hat einen unbekannten Ausgang. Zuerst „comvenio persona password“ erneut ausführen."],
  PERSONA_NO_PASSWORD: ["USAGE_ERROR", "Für diese Persona ist noch kein Kennwort gesetzt. Zuerst „comvenio persona password“ ausführen."],
  PERSONA_CONFIRMATION_REQUIRED: ["USAGE_ERROR", "Dieser Schritt braucht --yes; ohne wurde nichts gesendet."],
  PERSONA_CREATE_REJECTED: ["PERMISSION_DENIED", "Die Persona wurde nicht angelegt."],
  PERSONA_CREATE_UNKNOWN: ["OUTCOME_UNKNOWN", "Ob die Persona angelegt wurde, ist unbekannt. Denselben Befehl innerhalb von 24 Stunden wiederholen."],
  PERSONA_ANSWER_INVALID: ["UNKNOWN_ERROR", "Die Antwort hatte nicht die erwartete Form."],
  PERSONA_DELETE_UNCONFIRMED: ["OUTCOME_UNKNOWN", "Das Löschen ist nicht bestätigt; der Eintrag im Schlüsselbund bleibt."],
  PERSONA_APP_NOT_DEV: ["CONFIG_INVALID", "Der Arbeitsbaum setzt für den Dev-Proxy ein Ziel außerhalb von Loopback (UTILS_SERVICE_URL); es wurde nichts gestartet."],
  PERSONA_APP_INVALID: ["USAGE_ERROR", "--app ist kein Arbeitsbaum der Web-App mit installiertem Vite."],
  PERSONA_APP_START_FAILED: ["UNKNOWN_ERROR", "Der Entwicklungsserver der Web-App ist nicht gestartet."],
  PERSONA_BROWSER_UNAVAILABLE: ["CONFIG_INVALID", "Node oder Chromium für playwright-core fehlt auf diesem Rechner."],
  PERSONA_BROWSER_FAILED: ["UNKNOWN_ERROR", "Der Browser ist nicht gestartet oder unerwartet beendet."],
  PERSONA_LOGIN_FORM_MISSING: ["UNKNOWN_ERROR", "Das Anmeldeformular ist nicht erschienen; es wurde kein Kennwort eingetragen."],
  PERSONA_LOGIN_REJECTED: ["AUTH_REQUIRED", "Die Anmeldung mit Kennwort wurde abgelehnt."],
  PERSONA_LOGIN_FAILED: ["UPSTREAM_UNAVAILABLE", "Die Anmeldung ist fehlgeschlagen."],
  PERSONA_SESSION_ACTIVE: ["USAGE_ERROR", "Unter diesem Namen läuft schon eine Sitzung."],
  PERSONA_SESSION_UNKNOWN: ["USAGE_ERROR", "Unter diesem Namen läuft keine Sitzung."],
  PERSONA_SESSION_UNCONFIRMED: ["OUTCOME_UNKNOWN", "Das Ende der Browsersitzung ist nicht bestätigt; der Eintrag bleibt für einen erneuten Versuch."],
  PERSONA_MACHINE_GRANT_SET: ["USAGE_ERROR", "COMVENIO_CLIENT_ID oder COMVENIO_CLIENT_SECRET ist gesetzt; die Admin-Schritte laufen nur mit der gespeicherten Anmeldung eines Menschen. Es wurde nichts gesendet."],
  PERSONA_CLUB_NOT_EXPECTED: ["CONFIG_INVALID", "Die Anmeldung gehört nicht zum erwarteten Verein (COMVENIO_EXPECT_CLUB); es wurde nichts gesendet."],
  PERSONA_GRANT_UNREACHABLE: ["UPSTREAM_UNAVAILABLE", "Die Anmeldung mit dem Grant der Persona hat keine eindeutige Antwort bekommen."],
  PERSONA_ACT_AS_CONFLICT: ["USAGE_ERROR", "COMVENIO_AS_PERSONA schließt COMVENIO_CLIENT_ID, COMVENIO_CLIENT_SECRET, login, logout und die Admin-Schritte der Persona-Befehle aus; es wurde nichts gesendet."],
  PERSONA_ACT_AS_EMPTY: ["USAGE_ERROR", "COMVENIO_AS_PERSONA ist gesetzt, aber leer; erwartet wird die Kennung einer Persona. Es wurde nichts gesendet."],
  PERSONA_ACT_AS_NOT_FOUNDER: ["PERMISSION_DENIED", "Die Persona aus COMVENIO_AS_PERSONA ist keine Gründungs-Persona mit admin.write; Personas legt sie nur in ihrem selbst gegründeten Testverein an. Es wurde keine Aktion gesendet."],
  PERSONA_ACT_AS_MISMATCH: ["USAGE_ERROR", "--persona weicht von COMVENIO_AS_PERSONA ab; es wurde nichts gelesen und nichts gesendet."],
  PERSONA_CLUB_MISMATCH: ["PERMISSION_DENIED", "Das Token der Persona gehört nicht zu ihrem Verein im Schlüsselbund; es wurde nichts übernommen."],
  // persona-grant-reissue v1 § 9 Nr. 6.
  PERSONA_REISSUE_SELF: ["USAGE_ERROR", "Eine Persona stellt ihren eigenen Zugang nicht neu aus; es wurde nichts gesendet."],
  PERSONA_REISSUE_UNKNOWN: ["OUTCOME_UNKNOWN", "Ob der Zugang neu ausgestellt wurde, ist unbekannt. Das vorbereitete Secret bleibt im Schlüsselbund; denselben Befehl später wiederholen."],
  PERSONA_REISSUE_REJECTED: ["PERMISSION_DENIED", "Der Zugang wurde nicht neu ausgestellt; es wurde nichts geändert."],
  PERSONA_REISSUE_RATE: ["RATE_LIMITED", "Zu viele Neuausstellungen in der letzten Stunde. Das vorbereitete Secret bleibt im Schlüsselbund; denselben Befehl später wiederholen."],
  PERSONA_REISSUE_SUPERSEDED: ["CONFLICT", "Ein anderer Vorgang hat den Zugang inzwischen ersetzt; das vorbereitete Secret ist verworfen."],
  // dev-personas-kennwort v2 § B to § D: the auth-service's promised refusals, passed on under their own code.
  PERSONA_SELF_ONLY: ["PERMISSION_DENIED", "Das darf nur die Persona selbst mit ihrem eigenen aktiven Zugang; es wurde nichts geändert."],
  PERSONA_CLUB_NOT_ALLOWED: ["PERMISSION_DENIED", "Der Verein der Persona ist für Test-Personas nicht freigegeben; es wurde nichts geändert."],
  PERSONA_ONLY: ["PERMISSION_DENIED", "Das Konto ist keine Test-Persona; es wurde nichts geändert."],
  PERSONA_ROLE_FORBIDDEN: ["PERMISSION_DENIED", "Das Konto hat eine Rolle, für die das nicht vorgesehen ist; es wurde nichts geändert."],
  PERSONA_NOT_FOUND: ["NOT_FOUND", "Die Persona wurde nicht gefunden; es wurde nichts geändert."],
  PERSONA_BIRTHDATE_INVALID: ["VALIDATION_FAILED", "Das Geburtsdatum ist ungültig: erlaubt ist ein Kalendertag JJJJ-MM-TT von 1900-01-01 bis heute, oder --clear. Es wurde nichts geändert."],
  PERSONA_REQUEST_INVALID: ["VALIDATION_FAILED", "Die Anfrage hatte nicht die verlangte Form; es wurde nichts geändert."],
  PERSONA_FAMILY_ONLY: ["PERMISSION_DENIED", "Der Verein gehört nicht zur Testfamilie der Persona, steht nicht in der Freigabeliste des Durchlaufs oder ist ihr eigener Verein; es wurde nichts geändert."],
  PERSONA_MEMBER_CONFLICT: ["CONFLICT", "Im Verein gibt es schon einen Eintrag mit diesem Konto oder dieser Adresse (auch eine offene Einladung oder einen gelöschten Eintrag von Hand); es wurde nichts geändert."],
  PERSONA_HOME_CLUB: ["CONFLICT", "Aus ihrem eigenen Verein tritt eine Persona nicht aus; dafür „comvenio persona delete“. Es wurde nichts geändert."],
  PERSONA_NOT_MEMBER: ["NOT_FOUND", "Die Persona ist in diesem Verein nicht Mitglied; es wurde nichts geändert."],
  PERSONA_MEMBERSHIP_CHANGED: ["CONFLICT", "Eine Mitgliedschaft der Persona in einem Verein ihrer Testfamilie wurde dort verändert (weitere Rolle, Abteilung, Position oder Foto) und bleibt bestehen; Zugang und Konto bleiben. Nächster Schritt: Der Verwalter dieses Vereins beendet die Mitgliedschaft von Hand, danach denselben Befehl erneut ausführen; schon beendete Mitgliedschaften bleiben beendet, der Aufruf setzt fort."],
  PERSONA_FOREIGN_MEMBERSHIP: ["CONFLICT", "Die Persona ist Mitglied in einem Verein außerhalb ihrer Testfamilie (von Hand angelegt, Herkunftsverein, nicht mehr freigegeben oder ausgeschlossen); es wurde nichts gelöscht. Nächster Schritt: Der Verwalter dieses Vereins beendet die Mitgliedschaft von Hand, danach „comvenio persona delete“ erneut."],
  // dev-personas-kennwort v2.1 § 2.20: further promised refusals, each with its next step and without a club id.
  PERSONA_SCOPE_REQUIRED: ["PERMISSION_DENIED", "Der Zugang der Persona hat kein Schreibrecht (club.write); es wurde nichts geändert. Nächster Schritt: Persona durch einen Verwalter löschen lassen („comvenio persona delete“)."],
  PERSONA_NOT_ACTIVE: ["CONFLICT", "Die Persona hat keinen aktiven Zugang; es wurde nichts geändert. Nächster Schritt: Zugang neu ausstellen („comvenio persona reissue“, als Verwalter) oder „comvenio persona delete“."],
  PERSONA_DEPENDENTS_REMAIN: ["CONFLICT", "Im Testverein dieser Gründungs-Persona gibt es noch Personas, die sie angelegt hat; es wurde nichts gelöscht. Nächster Schritt: Zuerst die von dieser Gründungs-Persona angelegten Personas löschen, danach „comvenio persona delete“ erneut."],
  PERSONA_BINDING_AMBIGUOUS: ["CONFLICT", "Die Zugänge der Persona gehören zu mehr als einem Verein oder Herkunftsverein (mehrdeutige Bindung); es wurde nichts geändert. Nächster Schritt: Bereinigung von Hand durch den Betrieb der Plattform; bis dahin nichts wiederholen."],
  // member-service S7: the member role is assigned, the row stayed hidden; a repetition is safe (v2.1 § 2.8, § 2.13).
  PERSONA_JOIN_UNFINISHED: ["CONFLICT", "Der Beitritt wurde nicht abgeschlossen: Die Mitgliedschaft ist angelegt, aber noch verborgen und erscheint in keiner Mitgliederliste. Nächster Schritt: „comvenio persona leave-club“ mit demselben Verein und --yes beendet sie, danach „comvenio persona join-club“ erneut; oder „comvenio persona delete“."],
  PERSONA_LOGIN_TARGET_NOT_DEV:["CONFIG_INVALID", "Die Web-App wollte das Kennwort nicht an die Anmeldung der Entwicklungsumgebung schicken; der Versand wurde gesperrt."],
} as const satisfies Record<string, readonly [PublicErrorCode, string]>;

export type PersonaErrorCode = keyof typeof PERSONA_ERRORS;

/** A checked persona failure: the persona code leads the detail line, then its fixed sentence. */
export class PersonaError extends PublicCliError {
  constructor(readonly persona_code: PersonaErrorCode) {
    const [code, sentence] = PERSONA_ERRORS[persona_code];
    super(code, `${persona_code}: ${sentence}`, { detail: `${persona_code}: ${sentence}` });
    this.name = "PersonaError";
  }
}

export function isPersonaError(error: unknown, code?: PersonaErrorCode): error is PersonaError {
  return error instanceof PersonaError && (code === undefined || error.persona_code === code);
}
