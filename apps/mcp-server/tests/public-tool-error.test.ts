import { describe, expect, test } from "bun:test";

import { createConnectorError, type RequestContext } from "@comvenio/connector-contracts";

import { insufficientScopeToolResult } from "../src/oauth-tool-challenge.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { hasWriteAuthority } from "../src/widgets/confirmation/policy.ts";

const context: RequestContext = {
  request_id: "11111111-1111-4111-8111-111111111111",
  surface: "cli",
  provider: null,
  subject_id: "22222222-2222-4222-8222-222222222222",
  oauth_grant_id: "55555555-5555-4555-8555-555555555555",
  club_id: "33333333-3333-4333-8333-333333333333",
  department_id: null,
  scopes: ["club.read", "role.read.self"],
  capability_version: null,
  locale: "de-DE",
  timezone: "Europe/Berlin",
};

const origin = "https://mcp.comvenio.app";

describe("connector customer errors (01-fehlermodell)", () => {
  test("TC-01: a missing write scope is SCOPE_REQUIRED with all scopes, login command and step-up", () => {
    const result = publicToolError(context, origin, createConnectorError({
      code: "SCOPE_REQUIRED",
      message: "Für diese Aktion fehlt der Anmeldung ein Schreib-Scope.",
      request_id: context.request_id,
      retryable: false,
      required_scope: "admin.write",
      required_scopes: ["admin.write"],
    }), "write");
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: "insufficient_scope",
      code: "SCOPE_REQUIRED",
      required_scopes: ["admin.write"],
      next_command: "comvenio login --scopes admin.write,club.read,role.read.self",
      help: "fehler/scope-required",
      request_id: context.request_id,
    });
    const text = (result.content[0] as { text: string }).text;
    expect(text).toStartWith("Fehler SCOPE_REQUIRED:");
    expect(text).not.toContain("nicht verfügbar");
    expect((result._meta as Record<string, string[]>)["mcp/www_authenticate"]![0]).toContain('scope="admin.write"');
  });

  test("PERMISSION_DENIED names the kinds of right (club or object), not a generic sentence", () => {
    const result = publicToolError(context, origin, createConnectorError({
      code: "PERMISSION_DENIED",
      message: "intern",
      request_id: context.request_id,
      retryable: false,
    }), "read");
    expect(result.structuredContent).toMatchObject({ error: "permission_denied", code: "PERMISSION_DENIED" });
    // A meeting or protocol right is no club right: the sentence names both (B21 retest).
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain("im Verein oder am Objekt selbst");
    expect(text).toContain("Protokoll");
    expect(text).not.toContain("Dir fehlt im Verein");
  });

  test("a conflict keeps the service's reason; a not-found never does (automatisierungen-07 DC-3, DC-8)", () => {
    const conflict = publicToolError(context, origin, createConnectorError({
      code: "CONFLICT",
      message: "intern",
      request_id: context.request_id,
      retryable: false,
      detail: "automation_changed (live_version: 4)",
    }), "write");
    expect(conflict.structuredContent).toMatchObject({ code: "CONFLICT", detail: "automation_changed (live_version: 4)" });
    expect((conflict.content[0] as { text: string }).text).toContain("\nGrund: automation_changed (live_version: 4)\n");
    const missing = publicToolError(context, origin, createConnectorError({
      code: "NOT_FOUND",
      message: "intern",
      request_id: context.request_id,
      retryable: false,
      detail: "automation_not_found",
    }), "read");
    expect(missing.structuredContent).not.toHaveProperty("detail");
    expect((missing.content[0] as { text: string }).text).not.toContain("automation_not_found");
  });

  test("a tournament open only by invitation names that cause, other refusals and 404s keep the catalog sentence (turnier-rahmen v1)", () => {
    const refusal = (code: "PERMISSION_DENIED" | "NOT_FOUND", detail: string) => publicToolError(context, origin, createConnectorError({
      code, message: "intern", request_id: context.request_id, retryable: false, detail,
    }), "write");
    const invitation = refusal("PERMISSION_DENIED", "invitation_required");
    expect(invitation.structuredContent).toMatchObject({ code: "PERMISSION_DENIED", detail: "Für dieses Turnier braucht die Anmeldung eine Einladung der Turnierleitung (invitation_token)." });
    expect(refusal("PERMISSION_DENIED", "Tournament permission required").structuredContent).not.toHaveProperty("detail");
    expect(refusal("NOT_FOUND", "invitation_not_found").structuredContent).not.toHaveProperty("detail");
    expect(refusal("NOT_FOUND", "competition_not_found").structuredContent).not.toHaveProperty("detail");
  });

  test("a stale base on club_page publish keeps tab_changed as reason (community-hub 15 DC-3, BUG 15339d90)", () => {
    const conflict = publicToolError(context, origin, createConnectorError({
      code: "CONFLICT",
      message: "intern",
      request_id: context.request_id,
      retryable: false,
      detail: "tab_changed",
    }), "write");
    expect(conflict.structuredContent).toMatchObject({ code: "CONFLICT", detail: "tab_changed" });
    expect((conflict.content[0] as { text: string }).text).toContain("\nGrund: tab_changed\n");
  });

  test("the sync duplicate conflicts keep their code as reason (calendar-sync-duplicates v1 §3)", () => {
    for (const detail of ["DUPLICATES_CHANGED", "CALENDAR_SYNC_ALREADY_RUNNING"]) {
      const conflict = publicToolError(context, origin, createConnectorError({
        code: "CONFLICT",
        message: "intern",
        request_id: context.request_id,
        retryable: false,
        detail,
      }), "write");
      expect(conflict.structuredContent).toMatchObject({ code: "CONFLICT", detail });
      expect((conflict.content[0] as { text: string }).text).toContain(`
Grund: ${detail}
`);
    }
  });

  test("the community version conflicts keep their reason, code followed by ':' (community-hub 14 DC-3, BUG 947fd9fc)", () => {
    const conflict = (detail: string) => publicToolError(context, origin, createConnectorError({
      code: "CONFLICT",
      message: "intern",
      request_id: context.request_id,
      retryable: false,
      detail,
    }), "write");
    const tabs = "TAB_VERSION_CONFLICT: mindestens eine Seite wurde inzwischen geändert (Tabs: 88888888-8888-4888-8888-888888888888)";
    expect(conflict(tabs).structuredContent).toMatchObject({ code: "CONFLICT", detail: tabs });
    expect((conflict(tabs).content[0] as { text: string }).text).toContain(`\nGrund: ${tabs}\n`);
    const design = "DESIGN_VERSION_CONFLICT: das Design wurde inzwischen geändert, bitte neu laden";
    expect(conflict(design).structuredContent).toMatchObject({ code: "CONFLICT", detail: design });
    expect(conflict("DESIGN_VERSION_CONFLICT").structuredContent).toMatchObject({ detail: "DESIGN_VERSION_CONFLICT" });
    // The ':' only ends a reviewed code; an unreviewed one or a longer word stays out.
    expect(conflict("COMMUNITY_PAGE_FORBIDDEN: diese Seite darfst du nicht bearbeiten").structuredContent).not.toHaveProperty("detail");
    expect(conflict("TAB_VERSION_CONFLICTS: anders").structuredContent).not.toHaveProperty("detail");
    expect(conflict("XTAB_VERSION_CONFLICT: anders").structuredContent).not.toHaveProperty("detail");
    // The ':' is reviewed for these two codes only; the other codes still need their exact
    // form, or free text after "<code>:" would reach the customer (review e20d7bdd).
    expect(conflict("tab_changed: beliebiger Text").structuredContent).not.toHaveProperty("detail");
    expect(conflict("automation_changed: beliebiger Text").structuredContent).not.toHaveProperty("detail");
    const refused = publicToolError(context, origin, createConnectorError({
      code: "VALIDATION_FAILED",
      message: "intern",
      request_id: context.request_id,
      retryable: false,
      detail: "invalid_args: beliebiger Text",
    }), "write");
    expect(refused.structuredContent).not.toHaveProperty("detail");
  });

  test("an unreviewed service reason stays out, even on a refused input (review R3, finance receipts)", () => {
    const foreign = publicToolError(context, origin, createConnectorError({
      code: "VALIDATION_FAILED",
      message: "intern",
      request_id: context.request_id,
      retryable: false,
      detail: "receipt_invalid: file belongs to another club",
    }), "write");
    expect(foreign.structuredContent).not.toHaveProperty("detail");
    expect((foreign.content[0] as { text: string }).text).not.toContain("another club");
  });

  test("a reviewed code keeps only its reviewed form; free text after it is cut to the code (BUG 8916dcef)", () => {
    const answer = (code: "CONFLICT" | "VALIDATION_FAILED", detail: string) => publicToolError(context, origin, createConnectorError({
      code,
      message: "intern",
      request_id: context.request_id,
      retryable: false,
      detail,
    }), "write");
    const uuid = "88888888-8888-4888-8888-888888888888";
    // Free text behind a reviewed code: only the code passes, in text and structuredContent.
    const cut: [code: "CONFLICT" | "VALIDATION_FAILED", detail: string, kept: string][] = [
      ["VALIDATION_FAILED", "invalid_args Beleg gehört Verein B", "invalid_args"],
      ["CONFLICT", "tab_changed von Max Muster im Verein B", "tab_changed"],
      ["CONFLICT", "automation_changed (live_version: 4) Verein B hat geändert", "automation_changed"],
      ["CONFLICT", "automation_changed (live_version: 4, owner: Verein B)", "automation_changed"],
      ["CONFLICT", "automation_changed(live_version: 4)", "automation_changed"],
      ["CONFLICT", "automation_paused (paused_reason: owner_left, limit: 3)", "automation_paused"],
      // Review b729144d: field and unknown paused reasons can carry a name; only reviewed values pass.
      ["VALIDATION_FAILED", "invalid_args (field: Max.Mustermann)", "invalid_args"],
      ["VALIDATION_FAILED", "invalid_args (field: schedule.cron)", "invalid_args"],
      ["CONFLICT", "automation_paused (paused_reason: Verein_B)", "automation_paused"],
      ["CONFLICT", "TAB_VERSION_CONFLICT: Verein B hat die Seite geändert", "TAB_VERSION_CONFLICT"],
      ["CONFLICT", `TAB_VERSION_CONFLICT: mindestens eine Seite wurde inzwischen geändert (Tabs: ${uuid}) und mehr`, "TAB_VERSION_CONFLICT"],
      ["CONFLICT", "TAB_VERSION_CONFLICT: mindestens eine Seite wurde inzwischen geändert (Tabs: Verein B)", "TAB_VERSION_CONFLICT"],
      ["CONFLICT", "DESIGN_VERSION_CONFLICT freier Text", "DESIGN_VERSION_CONFLICT"],
      ["CONFLICT", `DESIGN_VERSION_CONFLICT: das Design wurde inzwischen geändert, bitte neu laden (Tabs: ${uuid})`, "DESIGN_VERSION_CONFLICT"],
      // Review 4a98b68e: a count is an integer, never a name.
      ["CONFLICT", "automation_changed (live_version: Verein_B)", "automation_changed"],
      ["CONFLICT", "automation_limit_reached (limit: Verein_B)", "automation_limit_reached"],
      ["CONFLICT", "automation_changed (live_version: 9007199254740993)", "automation_changed"],
      // Review 4a98b68e: longer than the client's 300 characters, or "..." without the cut.
      ["CONFLICT", `TAB_VERSION_CONFLICT: mindestens eine Seite wurde inzwischen geändert (Tabs: ${Array(10).fill(uuid).join(", ")})`, "TAB_VERSION_CONFLICT"],
      ["CONFLICT", `TAB_VERSION_CONFLICT: mindestens eine Seite wurde inzwischen geändert (Tabs: ${uuid}, Verein B...`, "TAB_VERSION_CONFLICT"],
      ["CONFLICT", `TAB_VERSION_CONFLICT (Tabs: ${uuid}) Verein B`, "TAB_VERSION_CONFLICT"],
      ["CONFLICT", `DESIGN_VERSION_CONFLICT (Tabs: ${uuid})`, "DESIGN_VERSION_CONFLICT"],
    ];
    for (const [code, detail, kept] of cut) {
      const result = answer(code, detail);
      expect(result.structuredContent).toMatchObject({ code, detail: kept });
      const text = (result.content[0] as { text: string }).text;
      expect(text).toContain(`\nGrund: ${kept}\n`);
      expect(text).not.toContain(detail);
      expect(text).not.toContain("Verein B");
    }
    // The reviewed forms pass unchanged: code, extras from client.ts in their order, the fixed texts.
    for (const detail of [
      "automation_limit_reached (limit: 5)",
      "automation_paused (limit: 3, paused_reason: repeated_failures)",
      "automation_paused (paused_reason: actor_lost_permission)",
      // Every safe integer passes, also with 16 digits (review b71abf05).
      "automation_changed (live_version: 9007199254740991)",
      "automation_changed (live_version: 0)",
      "TAB_VERSION_CONFLICT",
      "TAB_VERSION_CONFLICT: die Seite wurde inzwischen geändert, bitte neu laden",
      `TAB_VERSION_CONFLICT: mindestens eine Seite wurde inzwischen geändert (Tabs: ${uuid}, ${uuid})`,
      // {"code": "TAB_VERSION_CONFLICT", "tabs": […]} without a message (review 4a98b68e).
      `TAB_VERSION_CONFLICT (Tabs: ${uuid})`,
    ]) {
      expect(answer("CONFLICT", detail).structuredContent).toMatchObject({ detail });
    }
    // A tab list the client cut at 300 characters keeps its whole ids, nothing else.
    const ids = Array.from({ length: 8 }, (_, index) => `${index}8888888-8888-4888-8888-888888888888`);
    const full = `TAB_VERSION_CONFLICT: mindestens eine Seite wurde inzwischen geändert (Tabs: ${ids.join(", ")})`;
    const cutByClient = `${full.slice(0, 297)}...`;
    const kept = (answer("CONFLICT", cutByClient).structuredContent as { detail: string }).detail;
    expect(kept).toMatch(/^TAB_VERSION_CONFLICT: mindestens eine Seite wurde inzwischen geändert \(Tabs: [0-9a-f-]{36}(, [0-9a-f-]{36})+\)$/u);
    expect(cutByClient.startsWith(kept.slice(0, -1))).toBe(true);
  });

  test("the tournament lifecycle refusals keep their reason as a fixed German sentence (Turnier-Analyse D3)", () => {
    const answer = (code: "CONFLICT" | "VALIDATION_FAILED", detail: string) => publicToolError(context, origin, createConnectorError({
      code,
      message: "intern",
      request_id: context.request_id,
      retryable: false,
      detail,
    }), "write");
    const reason = (code: "CONFLICT" | "VALIDATION_FAILED", detail: string) =>
      (answer(code, detail).structuredContent as { detail?: string }).detail;
    // The tournament-service texts, rebuilt only from enum values and integers.
    expect(reason("VALIDATION_FAILED", "Cannot start tournament. Status: draft"))
      .toBe("Start im Status draft nicht möglich; erst die Anmeldung öffnen (Status registration).");
    // Python 3.11+ formats a str-mixin enum with its class name.
    expect(reason("VALIDATION_FAILED", "Cannot start tournament. Status: TournamentStatusEnum.completed"))
      .toBe("Start im Status completed nicht möglich; erst die Anmeldung öffnen (Status registration).");
    expect(reason("VALIDATION_FAILED", "Not enough confirmed participants. Need 4, have 3"))
      .toBe("Zu wenige bestätigte Teilnehmer: 3 von mindestens 4.");
    expect(reason("VALIDATION_FAILED", "Invalid tournament status transition: draft -> active. Allowed next states: cancelled, registration"))
      .toBe("Statuswechsel draft → active ist nicht erlaubt. Möglich: cancelled, registration.");
    expect(reason("VALIDATION_FAILED", "Invalid tournament status transition: archived -> draft. Allowed next states: none"))
      .toBe("Statuswechsel archived → draft ist nicht erlaubt. Möglich: keiner.");
    expect(reason("CONFLICT", "Draw session must be completed before confirmation"))
      .toBe("Die Auslosung ist noch nicht abgeschlossen; erst alle Ziehungen ausführen.");
    expect(reason("VALIDATION_FAILED", "At least two confirmed participants are required for a draw"))
      .toBe("Für die Auslosung braucht es mindestens zwei bestätigte Teilnehmer.");
    expect(reason("CONFLICT", "A completed or archived tournament cannot be reset for re-draw."))
      .toBe("Ein abgeschlossenes oder archiviertes Turnier lässt sich nicht neu auslosen.");
    // Anything but the exact form stays out: names, other values, trailing text.
    for (const detail of [
      "Cannot start tournament. Status: Verein B",
      "Cannot start tournament. Status: draft und mehr",
      "Not enough confirmed participants. Need 4, have Max",
      "Not enough confirmed participants. Need 99999999999999999999, have 3",
      "Invalid tournament status transition: draft -> active. Allowed next states: Verein B",
      "Draw session must be completed before confirmation von Max",
    ]) {
      const result = answer("VALIDATION_FAILED", detail);
      expect(result.structuredContent).not.toHaveProperty("detail");
      expect((result.content[0] as { text: string }).text).not.toContain(detail);
    }
  });

  test("the Turnier-Kern v2 codes pass as fixed German sentences from counts and fixed words", () => {
    const answer = (code: "CONFLICT" | "VALIDATION_FAILED", detail: string) => publicToolError(context, origin, createConnectorError({
      code, message: "intern", request_id: context.request_id, retryable: false, detail,
    }), "write");
    const reason = (code: "CONFLICT" | "VALIDATION_FAILED", detail: string) => (answer(code, detail).structuredContent as { detail?: string }).detail;
    expect(reason("CONFLICT", "round_not_complete (round: 2, open_games: 3)")).toBe("Durchgang 2: noch 3 Begegnungen ohne bestätigtes Ergebnis.");
    expect(reason("VALIDATION_FAILED", "result_invalid (games_per_match: 4, t2_reason: wins_sum)")).toBe("Die Siege beider Teams müssen zusammen 4 ergeben.");
    expect(reason("VALIDATION_FAILED", "result_invalid (wins: 3, min_points: 45, max_points: 59, t2_reason: points_range)")).toBe("Mit 3 Siegen sind 45 bis 59 Punkte möglich.");
    expect(reason("VALIDATION_FAILED", "raise_exceeds_target (needed: 2)")).toBe("Ein Spiel zählt hier höchstens 2 Punkte. Wurde am Tisch überreizt, als Regelverstoß eintragen (kind: violation, rule: overbid); die Folge legt das Turnier fest.");
    // watten-penalty-rules v1
    expect(reason("VALIDATION_FAILED", "rule_not_active (rule: overbid)")).toBe("Dieses Turnier straft Überreizen nicht; das Spiel mit höchstens dem Bedarf eintragen.");
    expect(reason("VALIDATION_FAILED", "violation_not_applicable (t2_reason: not_tense)")).toBe("Die Seite ist nicht gespannt; gespannt geboten liegt nicht vor.");
    expect(reason("VALIDATION_FAILED", "violation_not_applicable (t2_reason: not_overbid)")).toBe("Die Seite braucht so viele Punkte noch; das ist kein Überreizen.");
    expect(reason("VALIDATION_FAILED", "score_entry_invalid (t2_reason: rule)")).toBe("Die Regel (rule) gehört nur zu einem Regelverstoß (kind: violation) und ist dort Pflicht.");
    expect(reason("CONFLICT", "settings_locked (t2_status: running, t2_setting: tense_bid_rule)")).toBe("Die Einstellung tense_bid_rule lässt sich im Status „läuft“ nicht mehr ändern.");
    expect(reason("CONFLICT", "tournament_status_invalid (t2_status: draft)")).toBe("Im Status „Entwurf“ ist das nicht möglich. Zuerst die Anmeldung öffnen (operation: open).");
    expect(reason("VALIDATION_FAILED", "result_invalid (wins: 2, min_points: 30, max_points: 30, t2_reason: points_range)")).toBe("Mit 2 Siegen sind genau 30 Punkte möglich.");
    expect(reason("CONFLICT", "settings_locked (t2_status: running, t2_setting: games_per_match)")).toBe("Die Einstellung games_per_match lässt sich im Status „läuft“ nicht mehr ändern.");
    expect(reason("CONFLICT", "round_limit_reached (round_count: 3)")).toBe("Alle 3 Durchgänge sind gespielt; jetzt abschließen (finish).");
    expect(reason("VALIDATION_FAILED", "pairings_invalid (missing: 1, unknown: 0, t2_reason: entries_mismatch)")).toBe("Die Paarungen passen nicht zu den Teams: 1 fehlt, 0 sind unbekannt.");
    expect(reason("CONFLICT", "round_not_complete (round: 1, open_games: 1)")).toBe("Durchgang 1: noch 1 Begegnung ohne bestätigtes Ergebnis.");
    expect(reason("CONFLICT", "invite_invalid")).toBe("Dieser Einladungslink gilt nicht mehr: schon benutzt, abgelaufen oder unbekannt. Der Kapitän kann einen neuen erzeugen (invite).");
    expect(reason("VALIDATION_FAILED", "registration_invalid (t2_reason: team_name)")).toBe("Der Teamname fehlt oder ist zu lang.");
    expect(reason("VALIDATION_FAILED", "pairings_invalid (t2_reason: solo_unknown)")).toBe("Ein Einzelspieler der Paarung ist nicht (mehr) offen; die offene Liste zeigt die Operation list.");
    // Frame of the tournament (contract turnier-rahmen v1): the cause, not the general prefix.
    expect(reason("VALIDATION_FAILED", "preset_required")).toBe("Ein Turnier entsteht immer aus einer Vorlage (preset); die Vorlagen zeigt cai.turnier.01.presets.");
    expect(reason("CONFLICT", "competition_in_use")).toBe("Der Wettbewerb lässt sich nicht löschen: Er hat Teilnehmende oder ist der Hauptwettbewerb main.");
    expect(reason("CONFLICT", "competition_key_taken")).toBe("Ein Wettbewerb mit diesem Schlüssel (key) besteht in diesem Turnier schon.");
    expect(reason("VALIDATION_FAILED", "entry_kind_not_allowed")).toBe("Diese Art von Teilnehmenden (pair, team, single) passt nicht zum Wettbewerb.");
    expect(reason("CONFLICT", "invitation_used")).toBe("Diese Einladung ist schon aufgebraucht; die Turnierleitung kann eine neue ausstellen.");
    expect(reason("CONFLICT", "invitation_expired")).toBe("Diese Einladung ist abgelaufen; die Turnierleitung kann eine neue ausstellen (invitations_create).");
    expect(reason("CONFLICT", "invitation_revoked")).toBe("Diese Einladung wurde von der Turnierleitung zurückgezogen.");
    expect(reason("VALIDATION_FAILED", "invitation_competition_mismatch")).toBe("Die Einladung gilt für einen anderen Wettbewerb; competition_id weglassen oder passend wählen.");
    expect(reason("VALIDATION_FAILED", "invitation_invalid (t2_reason: expires_at)")).toBe("Das Ablaufdatum der Einladung (expires_at) muss in der Zukunft liegen.");
    expect(reason("VALIDATION_FAILED", "frame_settings_invalid (t2_reason: result_entry)")).toBe("result_entry erlaubt organizer, report_confirm oder report_final.");
    expect(reason("CONFLICT", "settings_locked (t2_status: running, t2_setting: result_entry)")).toBe("Die Einstellung result_entry lässt sich im Status „läuft“ nicht mehr ändern.");
    expect(reason("CONFLICT", "table_claimed (table_no: 7)")).toBe("Tisch 7 ist gesperrt: Dort schreibt schon jemand anderes. Freigeben kann nur diese Person (release) oder die Turnierleitung. Bei offenen Ergebnissen kann, wer hier mitspielt, vor der Ergebnismeldung mit claim und takeover: true übernehmen.");
    // With hidden results the service names no table (app/v2/service.py): no question mark in its place.
    expect(reason("CONFLICT", "table_claimed")).toStartWith("Der Tisch ist gesperrt: Dort schreibt schon jemand anderes.");
    // Saalbetrieb: the start numbers the leaders hold in their hands.
    expect(reason("VALIDATION_FAILED", "pairings_invalid (start_no: 2, t2_reason: entry_twice)")).toBe("Startnummer 2 steht doppelt in den Paarungen.");
    expect(reason("VALIDATION_FAILED", "pairings_invalid (missing: 3, unknown: 0, t2_reason: entries_mismatch, missing_start_nos: 3,4,5)"))
      .toBe("Die Paarungen passen nicht zu den Teams: 3 fehlen, 0 sind unbekannt. Es fehlen die Startnummern 3, 4, 5.");
    expect(reason("VALIDATION_FAILED", "pairings_invalid (start_no: 99, t2_reason: start_no_unknown)")).toBe("Startnummer 99 gehört zu keinem angemeldeten Team.");
    // Unknown words, names, unreviewed fields: nothing of it reaches the customer.
    for (const detail of [
      "tournament_status_invalid (t2_status: Verein B)",
      "result_invalid (t2_reason: Max Mustermann)",
      "round_not_complete (round: zwei)",
      "round_not_complete (round: 2, field: Max)",
      "settings_invalid (t2_setting: Verein_B)",
      "pairings_invalid (t2_reason: entries_mismatch, missing_start_nos: 3,Max)",
      "t2_unknown_code (round: 2)",
    ]) {
      const result = answer("CONFLICT", detail);
      expect(result.structuredContent).not.toHaveProperty("detail");
      expect((result.content[0] as { text: string }).text).not.toContain("Verein B");
      expect((result.content[0] as { text: string }).text).not.toContain("Max");
    }
  });

  test("TC-03: a foreign error becomes UNKNOWN_ERROR with the request ID", () => {
    const result = publicToolError(context, origin, new TypeError("boom"), "read");
    expect(result.structuredContent).toMatchObject({
      error: "upstream_unavailable",
      code: "UNKNOWN_ERROR",
      request_id: context.request_id,
    });
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain(`Anfrage-ID: ${context.request_id}`);
    expect(text).not.toContain("boom");
  });

  test("an unanswered write says: check the state instead of repeating; a read POST does not", () => {
    const unanswered = (code: "UPSTREAM_TIMEOUT" | "UPSTREAM_UNAVAILABLE") => createConnectorError({
      code,
      message: "intern",
      request_id: context.request_id,
      retryable: false,
    });
    for (const code of ["UPSTREAM_TIMEOUT", "UPSTREAM_UNAVAILABLE"] as const) {
      const write = publicToolError(context, origin, unanswered(code), "write");
      expect(write.structuredContent).toMatchObject({ code: "OUTCOME_UNKNOWN" });
      expect((write.content[0] as { text: string }).text).toContain("Stand prüfen statt wiederholen");
      const read = publicToolError(context, origin, unanswered(code), "read");
      expect(read.structuredContent).toMatchObject({ code });
    }
  });

  test("every scope challenge carries the public fields, also outside publicToolError", () => {
    const result = insufficientScopeToolResult({ public_origin: origin, required_scopes: ["task.read"], context });
    expect(result.structuredContent).toMatchObject({
      error: "insufficient_scope",
      code: "SCOPE_REQUIRED",
      next_command: "comvenio login --scopes club.read,role.read.self,task.read",
      request_id: context.request_id,
    });
  });

  test("write authority needs a writing scope", () => {
    expect(hasWriteAuthority(["club.read", "role.read.self"])).toBe(false);
    expect(hasWriteAuthority(["club.read", "admin.write"])).toBe(true);
    expect(hasWriteAuthority(["files.import"])).toBe(true);
  });
});

describe("finance-service reasons (Vereinsjahr-Simulation, Bericht 1)", () => {
  const refused = (code: "VALIDATION_FAILED" | "CONFLICT", detail: string) => publicToolError(context, origin, createConnectorError({
    code,
    message: "intern",
    request_id: context.request_id,
    retryable: false,
    detail,
  }), "write");

  test("a reviewed finance code reaches the customer as the bare code", () => {
    expect(refused("VALIDATION_FAILED", "plan_not_closed").structuredContent).toMatchObject({ detail: "plan_not_closed" });
    expect(refused("CONFLICT", "report_stale").structuredContent).toMatchObject({ detail: "report_stale" });
    expect((refused("VALIDATION_FAILED", "audit_errors").content[0] as { text: string }).text).toContain("\nGrund: audit_errors\n");
  });

  test("the text after '<code>:' never passes — it can name an account or a person", () => {
    const granted = refused("VALIDATION_FAILED", "money_account_not_granted: The account Girokonto belongs to Verein; grant it first");
    expect(granted.structuredContent).toMatchObject({ detail: "money_account_not_granted" });
    expect(JSON.stringify(granted)).not.toContain("Girokonto");
    const opening = refused("VALIDATION_FAILED", "booking_before_opening: 2023-01-01 is before the opening of Kasse Max Mustermann");
    expect(opening.structuredContent).toMatchObject({ detail: "booking_before_opening" });
    expect(JSON.stringify(opening)).not.toContain("Mustermann");
  });

  test("the refusals that had only a sentence pass with their new code (Bericht 3, B20)", () => {
    const linked = refused("VALIDATION_FAILED", "position_not_linked_to_event: This EVENT position is not linked to an event — link it first");
    expect(linked.structuredContent).toMatchObject({ detail: "position_not_linked_to_event" });
    expect(refused("VALIDATION_FAILED", "plan_read_only: Finance plan is CLOSED — no changes possible").structuredContent)
      .toMatchObject({ detail: "plan_read_only" });
    expect(refused("CONFLICT", "entry_already_approved: Booking entry already approved").structuredContent)
      .toMatchObject({ detail: "entry_already_approved" });
  });

  test("an unknown or longer word stays out", () => {
    expect(refused("VALIDATION_FAILED", "plan_not_closedx: anders").structuredContent).not.toHaveProperty("detail");
    expect(refused("VALIDATION_FAILED", "Finance plan is DRAFT — no changes possible").structuredContent).not.toHaveProperty("detail");
    expect(refused("VALIDATION_FAILED", "internal: boom").structuredContent).not.toHaveProperty("detail");
  });
});
