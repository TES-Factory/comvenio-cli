// `comvenio persona …` (contract dev-personas-kennwort v1 § 3–§ 6): test personas of the
// development environment. Grant secret and password are made locally, kept only in the key store
// of the operating system and never printed.
import type { CAC } from "cac";

import { output } from "../format.ts";
import {
  createPersona,
  defaultPersonaDeps,
  deletePersona,
  forgetPersonas,
  foundClubPersona,
  joinPersonaClub,
  leavePersonaClub,
  reissuePersona,
  setPersonaBirthdate,
  setPersonaPassword,
  type CreatedPersona,
} from "../persona/flows.ts";
import { fileSessions } from "../persona/sessions.ts";
import { defaultWebLoginDeps, startWebLogin, webLogout } from "../persona/weblogin.ts";

type Options = {
  firstName?: string;
  lastName?: string;
  clubName?: string;
  clubSlug?: string;
  persona?: string;
  foundedClub?: string;
  club?: string;
  date?: string;
  clear?: boolean;
  app?: string;
  session?: string;
  headed?: boolean;
  yes?: boolean;
  json?: boolean;
};

export const PERSONA_VERBS = [
  "create", "found-club", "reissue", "password", "birthdate", "join-club", "leave-club", "web-login", "web-logout", "delete", "forget",
] as const;

function required(value: unknown, option: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${option} fehlt.`);
  return value.trim();
}

function createdText(created: CreatedPersona): string {
  return [
    `Persona ${created.user_id} angelegt (${created.email}).`,
    created.founded_club ? `Eigener Verein: ${created.founded_club.name} (${created.founded_club.id}).` : null,
    `Grant-Secret im Schlüsselbund: ${created.keychain.service} / ${created.keychain.name}.`,
    `Nächster Schritt: comvenio persona password --persona ${created.user_id}`,
  ].filter(Boolean).join("\n");
}

export function registerPersonaCommands(cli: CAC): void {
  cli
    .command(
      "persona <verb>",
      "Test-Personas der Entwicklungsumgebung (create | found-club | reissue | password | birthdate | join-club | leave-club | web-login | web-logout | delete | forget)",
    )
    .option("--first-name <name>", "Vorname der Persona (create, found-club)")
    .option("--last-name <name>", "Nachname der Persona (create, found-club)")
    .option("--club-name <name>", "Name des eigenen Testvereins (found-club)")
    .option("--club-slug <slug>", "Kurzname des Testvereins, beginnt mit test- (found-club)")
    .option("--persona <user_id>", "Kennung der Persona (reissue, password, birthdate, join-club, leave-club, web-login, delete)")
    .option("--date <JJJJ-MM-TT>", "Geburtsdatum der Persona (birthdate)")
    .option("--clear", "Geburtsdatum entfernen (birthdate)")
    .option("--club <club_id>", "Verein der Testfamilie (join-club, leave-club)")
    .option("--founded-club <club_id>", "Gegründeter Verein der Persona (reissue, delete)")
    .option("--app <arbeitsbaum>", "Arbeitsbaum der Web-App (web-login)")
    .option("--session <name>", "Name der Browsersitzung (web-login, web-logout)")
    .option("--headed", "Browserfenster zeigen (web-login)")
    .option("--yes", "Schritt mit Bestätigung ausführen (found-club, reissue, leave-club, delete)")
    .option("--json", "JSON-Ausgabe (maschinenlesbar)")
    .action(async (verb: string, options: Options) => {
      const deps = defaultPersonaDeps();
      if (verb === "create") {
        const created = await createPersona({
          first_name: required(options.firstName, "--first-name"),
          ...(options.lastName ? { last_name: options.lastName.trim() } : {}),
        }, deps);
        output(created, options.json, () => createdText(created));
        return;
      }
      if (verb === "found-club") {
        const created = await foundClubPersona({
          first_name: required(options.firstName, "--first-name"),
          ...(options.lastName ? { last_name: options.lastName.trim() } : {}),
          club_name: required(options.clubName, "--club-name"),
          ...(options.clubSlug ? { club_slug: options.clubSlug.trim() } : {}),
          yes: options.yes === true,
        }, deps);
        output(created, options.json, () => createdText(created));
        return;
      }
      if (verb === "reissue") {
        // persona-grant-reissue v1 § 9 Nr. 5: never the secret, also not with --json.
        const result = await reissuePersona({
          persona: required(options.persona, "--persona"),
          ...(options.foundedClub ? { founded_club: options.foundedClub.trim() } : {}),
          yes: options.yes === true,
        }, deps);
        output(result, options.json, () => [
          `Zugang der Persona ${result.user_id} neu ausgestellt (${result.email})${result.replayed ? "; schon vorher wirksam" : ""}.`,
          `Grant ${result.grant_id}, gültig bis ${result.expires_at}.`,
          `Grant-Secret im Schlüsselbund: ${result.keychain.service} / ${result.keychain.name}.`,
          `Nächster Schritt: ${result.next}`,
        ].join("\n"));
        return;
      }
      if (verb === "password") {
        const result = await setPersonaPassword({ persona: required(options.persona, "--persona") }, deps);
        output(result, options.json, () => `Kennwort für ${result.user_id} gesetzt und im Schlüsselbund abgelegt.`);
        return;
      }
      // dev-personas-kennwort v2 § E Nr. 2: with the persona's own grant from the key store.
      if (verb === "birthdate") {
        const date = typeof options.date === "string" ? options.date.trim() : undefined;
        if ((date === undefined) === (options.clear !== true)) throw new Error("Genau eines von --date <JJJJ-MM-TT> oder --clear angeben.");
        const result = await setPersonaBirthdate({ persona: required(options.persona, "--persona"), birthdate: date ?? null }, deps);
        // v2.1 § 2.15: the day itself is never shown.
        output(result, options.json, () => (result.birthdate_set
          ? `Geburtsdatum der Persona ${result.user_id} gesetzt.`
          : `Geburtsdatum der Persona ${result.user_id} entfernt.`));
        return;
      }
      if (verb === "join-club") {
        const result = await joinPersonaClub({ persona: required(options.persona, "--persona"), club: required(options.club, "--club") }, deps);
        output(result, options.json, () => `Persona ${result.user_id} ist dem Verein ${result.club_id} beigetreten (Mitglied).`);
        return;
      }
      if (verb === "leave-club") {
        const result = await leavePersonaClub({
          persona: required(options.persona, "--persona"), club: required(options.club, "--club"), yes: options.yes === true,
        }, deps);
        output(result, options.json, () => (result.left
          ? `Persona ${result.user_id} ist aus dem Verein ${result.club_id} ausgetreten.`
          : [`Vorschau, nichts geändert: ${result.preview}`, `Bestätigen: ${result.next}`].join("\n")));
        return;
      }
      if (verb === "delete") {
        const result = await deletePersona({
          persona: required(options.persona, "--persona"),
          ...(options.foundedClub ? { founded_club: options.foundedClub.trim() } : {}),
          yes: options.yes === true,
        }, deps);
        output(result, options.json, () => `Persona ${result.id} gelöscht${result.keychain_removed ? "; Schlüsselbund-Eintrag entfernt" : ""}.`);
        return;
      }
      if (verb === "forget") {
        const result = await forgetPersonas(deps);
        output(result, options.json, () => [
          `Entfernt: ${result.removed.length}, bleibt: ${result.kept.length}, ungeprüft: ${result.unverified.length}.`,
          result.pending_removed ? `Verfallene vorbereitete Grant-Secrets entfernt: ${result.pending_removed}.` : null,
        ].filter(Boolean).join("\n"));
        return;
      }
      if (verb === "web-logout") {
        const result = await webLogout({ session: required(options.session, "--session") }, fileSessions());
        output(result, options.json, () => (result.closed ? `Sitzung ${result.session} beendet.` : `Sitzung ${result.session} lief nicht mehr; Eintrag entfernt.`));
        return;
      }
      if (verb === "web-login") {
        const handle = await startWebLogin({
          persona: required(options.persona, "--persona"),
          app: required(options.app, "--app"),
          session: required(options.session, "--session"),
          headed: options.headed === true,
        }, defaultWebLoginDeps(deps.keystore, fileSessions()));
        output({ ...handle.info, running: true }, options.json, () => [
          `Angemeldet als ${handle.info.email} (Sitzung ${handle.info.session}).`,
          `Web-App: ${handle.info.app_url}`,
          `CDP für browser-use: ${handle.info.cdp_url}`,
          `Beenden: Strg+C oder comvenio persona web-logout --session ${handle.info.session}`,
        ].join("\n"));
        const stop = () => void handle.stop();
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
        await handle.done;
        process.removeListener("SIGINT", stop);
        process.removeListener("SIGTERM", stop);
        return;
      }
      throw new Error(`persona unterstützt ${PERSONA_VERBS.join(", ")}.`);
    });
}
