import { describe, expect, test } from "bun:test";

import { createConnectorError, type RequestContext } from "@comvenio/connector-contracts";

import { publicToolError } from "../apps/mcp-server/src/public-tool-error.ts";
import { withRefusalNotes } from "../apps/mcp-server/src/refusal-notes.ts";
import { AuthError, LoginOptionError } from "../src/auth.ts";
import {
  PublicCliError,
  cleanDetail,
  formatCliError,
  langArgument,
  resolveCliLang,
  toPublicError,
} from "../src/errors.ts";
import { assertTypedUpload, FILE_UPLOAD_ACTION_ID, type LocalUploadFile } from "../src/commands/action-file-upload.ts";
import { unknownCommandError } from "../src/commands/removed.ts";
import type { DeviceKeyStore } from "../src/finance-key/keystore.ts";
import { openClubSecret } from "../src/finance-key/unlock.ts";
import { ConnectorClientError } from "../src/mcp/client.ts";

const requestId = "11111111-1111-4111-8111-111111111111";

describe("CLI customer errors (01-fehlermodell)", () => {
  test("TC-01: SCOPE_REQUIRED shows code, cause, the login command with all scopes and the help pointer", () => {
    const error = new ConnectorClientError("Fehler SCOPE_REQUIRED: …", {
      error: "insufficient_scope",
      code: "SCOPE_REQUIRED",
      required_scopes: ["admin.write"],
      request_id: requestId,
    });
    const rendered = toPublicError(error, { lang: "de", granted_scopes: ["club.read", "role.read.self"] });
    expect(rendered).toMatchObject({
      code: "SCOPE_REQUIRED",
      next_command: "comvenio login --scopes admin.write,club.read,role.read.self",
      help: "fehler/scope-required",
      request_id: requestId,
      lang: "de",
    });
    const lines = formatCliError(rendered).split("\n");
    expect(lines[0]).toStartWith("Fehler SCOPE_REQUIRED: ");
    expect(lines[0]).toContain("admin.write");
    expect(lines[1]).toBe("→ comvenio login --scopes admin.write,club.read,role.read.self");
    expect(lines[2]).toBe("Mehr: comvenio help fehler SCOPE_REQUIRED");
    expect(formatCliError(rendered)).not.toContain("nicht verfügbar");
  });

  test("an older connector answer with only the internal code still maps", () => {
    const rendered = toPublicError(
      new ConnectorClientError("x", { error: "insufficient_scope", required_scopes: ["club.write"] }),
      { lang: "en", granted_scopes: [] },
    );
    expect(rendered.code).toBe("SCOPE_REQUIRED");
    expect(rendered.next_command).toBe("comvenio login --scopes club.write");
    const permission = toPublicError(new ConnectorClientError("x", { error: "permission_denied" }), { lang: "de" });
    expect(permission.code).toBe("PERMISSION_DENIED");
  });

  test("an older JSON-RPC error with a write timeout still becomes OUTCOME_UNKNOWN", () => {
    const rendered = toPublicError(
      new ConnectorClientError("x", { code: "UPSTREAM_TIMEOUT", retryable: false }),
      { lang: "de" },
    );
    expect(rendered.code).toBe("OUTCOME_UNKNOWN");
  });

  test("JSON shape matches the contract", () => {
    const rendered = toPublicError(new PublicCliError("ACTION_NOT_LISTED", "nicht freigegeben"), { lang: "de" });
    expect(Object.keys(rendered).sort()).toEqual(
      ["cause", "code", "help", "lang", "message", "next_command", "request_id"],
    );
    expect(rendered.next_command).toBe("comvenio action list");
  });

  test("a sentence of the CLI for the person takes the place of the general cause (B-2026-12-22-28-384)", async () => {
    const empty = { load: async () => null } as unknown as DeviceKeyStore;
    const unpaired = await openClubSecret({ callAction: async () => ({}) } as never, empty).catch((error: unknown) => error);
    for (const lang of ["de", "en"] as const) {
      const rendered = toPublicError(unpaired, { lang });
      expect(rendered.code).toBe("CONFLICT");
      expect(rendered.cause).toBe("Dieses Gerät ist für die Finanzdaten des Vereins nicht gekoppelt.");
      expect(rendered.detail).toContain("comvenio finance pair");
      expect(formatCliError(rendered)).not.toMatch(/inzwischen geändert|changed/u);
    }
    const file = { filename: "a.json", mime_type: "application/json", size_bytes: 3, bytes: new Uint8Array(3) } as unknown as LocalUploadFile;
    let refused: unknown;
    try { assertTypedUpload(FILE_UPLOAD_ACTION_ID, { typ: "untertitel" }, file); } catch (error) { refused = error; }
    expect(toPublicError(refused, { lang: "de" }).cause).toBe("untertitel wird als .vtt-Datei hochgeladen.");
    // Without that mark the message stays inside: some are only a technical reason.
    expect(toPublicError(new PublicCliError("CONFLICT", "Hintergrundauftrag failed"), { lang: "de" }).cause).not.toContain("Hintergrundauftrag");
  });

  test("a removed classic command is USAGE_ERROR with a pointer to action list (geraetetoken-abbau-04 DC-3)", () => {
    const rendered = toPublicError(unknownCommandError("member"), { lang: "de" });
    expect(rendered.code).toBe("USAGE_ERROR");
    expect(rendered.detail).toContain("„comvenio member“ gibt es im CLI nicht mehr.");
    expect(rendered.detail).toContain("comvenio action list");
  });

  test("TC-03: an unexpected error is UNKNOWN_ERROR with an ID and without its internal text", () => {
    const rendered = toPublicError(new TypeError("x is undefined at /srv/app/src/x.ts"), { lang: "de" });
    expect(rendered.code).toBe("UNKNOWN_ERROR");
    expect(rendered.request_id).toMatch(/^[0-9a-f-]{36}$/u);
    expect(rendered.detail).toBeUndefined();
    expect(formatCliError(rendered)).not.toContain("x.ts");
    expect(rendered.cause).toContain("Fehlerbericht");
    const unknownConnector = toPublicError(new ConnectorClientError("neu", { error: "brand_new" }), { lang: "de" });
    expect(unknownConnector.code).toBe("UNKNOWN_ERROR");
    expect(unknownConnector.request_id).not.toBeNull();
  });

  test("a multi-line detail is indented line by line", () => {
    const lines = formatCliError(toPublicError(new AuthError("eins\nzwei"), { lang: "de" })).split("\n");
    expect(lines.slice(1, 3)).toEqual(["  eins", "  zwei"]);
  });

  test("TC-05: a detail line never shows the home directory or a URL", () => {
    expect(cleanDetail("State-File nicht gefunden: /Users/kim/.comvenio-cli-state.json", "/Users/kim"))
      .toBe("State-File nicht gefunden: ~/.comvenio-cli-state.json");
    expect(cleanDetail("siehe https://api.comvenio.app/club-service/x jetzt", "/Users/kim")).toBe("siehe <URL> jetzt");
    expect(cleanDetail("Keine Download-URL vom content-service erhalten.", "/Users/kim"))
      .toBe("Keine Download-URL von Comvenio erhalten.");
  });

  test("argument errors are USAGE_ERROR; only wrong login options, not every sign-in problem", () => {
    expect(toPublicError(new Error("--file und --input …"), { lang: "de" }).code).toBe("USAGE_ERROR");
    expect(toPublicError(new AuthError("abgelaufen"), { lang: "de" }).code).toBe("AUTH_REQUIRED");
    expect(toPublicError(new LoginOptionError("Ungültige Umgebung"), { lang: "de" }).code).toBe("USAGE_ERROR");
  });

  test("a tool detail from the connector is shown under the catalog sentence", () => {
    const rendered = toPublicError(new ConnectorClientError("x", {
      error: "validation_failed",
      code: "VALIDATION_FAILED",
      detail: "Der Erinnerungszeitpunkt muss in der Zukunft liegen.",
    }), { lang: "de" });
    expect(formatCliError(rendered).split("\n")[1]).toBe("  Der Erinnerungszeitpunkt muss in der Zukunft liegen.");
  });

  test("a reviewed code with free text after it reaches the CLI as the bare code (BUG 8916dcef)", () => {
    const context: RequestContext = {
      request_id: requestId,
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
    const tool = publicToolError(context, "https://mcp.comvenio.app", createConnectorError({
      code: "VALIDATION_FAILED",
      message: "intern",
      request_id: requestId,
      retryable: false,
      detail: "invalid_args Beleg gehört Verein B",
    }), "write");
    const output = formatCliError(toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "de" }));
    expect(output.split("\n")[1]).toBe("  invalid_args");
    expect(output).not.toContain("Verein B");
  });

  test("TC-04: --lang and LANG select English, default is German", () => {
    expect(langArgument(["action", "list", "--lang", "en"])).toBe("en");
    expect(langArgument(["--lang=en"])).toBe("en");
    expect(resolveCliLang(["--lang", "en"], {})).toBe("en");
    expect(resolveCliLang([], { LANG: "en_US.UTF-8" })).toBe("en");
    expect(resolveCliLang([], {})).toBe("de");
    const english = toPublicError(new PublicCliError("ACTION_NOT_LISTED", "x"), { lang: "en" });
    expect(formatCliError(english)).toStartWith("Error ACTION_NOT_LISTED: This action");
    expect(formatCliError(english)).toContain("More: comvenio help fehler ACTION_NOT_LISTED");
  });
});

// Review 1edc32a6, finding 3: when set stops before its PUT, the CLI says that nothing was written
// — in the terminal text and in --json, in both languages, as the connector answer does.
describe("a tax profile set that stopped before the PUT", () => {
  const context: RequestContext = {
    request_id: requestId,
    surface: "cli",
    provider: null,
    subject_id: "22222222-2222-4222-8222-222222222222",
    oauth_grant_id: "55555555-5555-4555-8555-555555555555",
    club_id: "33333333-3333-4333-8333-333333333333",
    department_id: null,
    scopes: ["club.read", "finance.write"],
    capability_version: null,
    locale: "de-DE",
    timezone: "Europe/Berlin",
  };
  for (const reason of ["tax_profile_read_failed", "tax_profile_stored_invalid"]) {
    const tool = publicToolError(context, "https://mcp.comvenio.app", createConnectorError({
      code: "CONFLICT",
      message: "intern",
      request_id: requestId,
      retryable: false,
      detail: reason,
    }), "write", "cai.finance.42.tax_profile");

    test(`${reason}: the connector answer says it once in its message and once in its text`, () => {
      expect(tool.structuredContent).toMatchObject({ code: "CONFLICT", detail: reason });
      expect(String(tool.structuredContent!.message).split("Es wurde nichts geschrieben.")).toHaveLength(2);
      const text = tool.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
      expect(text.split("Es wurde nichts geschrieben.")).toHaveLength(2);
    });

    test(`${reason}: the terminal text says nothing was written`, () => {
      const rendered = toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "de" });
      expect(formatCliError(rendered)).toContain("Es wurde nichts geschrieben.");
      expect(formatCliError(toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "en" }))).toContain("Nothing was written.");
    });

    test(`${reason}: --json says nothing was written`, () => {
      const rendered = toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "de" });
      const json = JSON.parse(JSON.stringify(rendered, null, 2)) as { code: string; message: string; detail?: string };
      expect(json).toMatchObject({ code: "CONFLICT", detail: reason });
      expect(json.message).toContain("Es wurde nichts geschrieben.");
      const english = toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "en" });
      expect(english.message).toContain("Nothing was written.");
      expect(english.message).not.toContain("geschrieben");
    });
  }

  test("another conflict gets no such sentence", () => {
    const tool = publicToolError(context, "https://mcp.comvenio.app", createConnectorError({
      code: "CONFLICT", message: "intern", request_id: requestId, retryable: false, detail: "tax_profile_year_closed",
    }), "write", "cai.finance.42.tax_profile");
    const rendered = toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "de" });
    expect(formatCliError(rendered)).not.toContain("nichts geschrieben");
  });
});

// Review 1edc32a6, finding 2: a write whose result the connector could not keep reports an
// unknown outcome and the lock of its key — in the terminal text and in --json, in both languages.
describe("a write whose result was not kept", () => {
  const context: RequestContext = {
    request_id: requestId,
    surface: "cli",
    provider: null,
    subject_id: "22222222-2222-4222-8222-222222222222",
    oauth_grant_id: "55555555-5555-4555-8555-555555555555",
    club_id: "33333333-3333-4333-8333-333333333333",
    department_id: null,
    scopes: ["club.read", "finance.write"],
    capability_version: null,
    locale: "de-DE",
    timezone: "Europe/Berlin",
  };
  const tool = publicToolError(context, "https://mcp.comvenio.app", createConnectorError({
    code: "UPSTREAM_UNAVAILABLE",
    message: "intern",
    request_id: requestId,
    retryable: false,
    detail: "write_result_not_stored",
  }), "write");

  test("the connector answer names it in its message and text", () => {
    expect(tool.structuredContent).toMatchObject({ code: "OUTCOME_UNKNOWN", detail: "write_result_not_stored" });
    expect(String(tool.structuredContent!.message)).toContain("24 Stunden");
    expect(tool.content.map((part) => (part.type === "text" ? part.text : "")).join(" ")).toContain("24 Stunden");
  });

  test("the CLI shows it in the terminal text and in --json, German and English", () => {
    const de = toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "de" });
    expect(de.code).toBe("OUTCOME_UNKNOWN");
    expect(de.message).toContain("24 Stunden");
    expect(JSON.stringify(de)).toContain("24 Stunden");
    expect(formatCliError(de)).toContain("24 Stunden");
    const en = toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "en" });
    expect(en.message).toContain("24 hours");
    expect(en.message).not.toContain("Stunden");
  });
});

describe("RATE_LIMITED names the waiting time of the answer (test festival 2026-12-10)", () => {
  test("the CLI renders retry_after_seconds of the tool answer, not one minute", () => {
    const error = new ConnectorClientError("Fehler RATE_LIMITED: …", {
      error: "rate_limited", code: "RATE_LIMITED", retry_after_seconds: 5400, request_id: requestId,
    });
    const rendered = toPublicError(error, { lang: "de" });
    expect(rendered.code).toBe("RATE_LIMITED");
    expect(rendered.cause).toContain("90 Minuten");
    expect(rendered.cause).not.toContain("nach einer Minute");
  });

  test("finanz-fluss v1.5 § 6 no. 3: the connector's sentences of a refused note reach the terminal and --json, the code stays the detail", () => {
    const context: RequestContext = {
      request_id: requestId, surface: "cli", provider: null, subject_id: "22222222-2222-4222-8222-222222222222",
      oauth_grant_id: "55555555-5555-4555-8555-555555555555", club_id: "33333333-3333-4333-8333-333333333333", department_id: null,
      scopes: ["finance.read", "finance.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
    };
    const sentences = [
      "Ein Vermerk, der Geld in das geprüfte Jahr 2022 oder aus ihm verschiebt, braucht einen Beleg (receipt_file_id), etwa den Kontoauszug. Nichts wurde geschrieben.",
      "Der Vermerk ließe die Kasse (Kasse Kennung cacacaca) am 30.12.2022 im abgeschlossenen Jahr 2022 auf -5,00 € fallen. Das Kassenbuch eines abgeschlossenen Jahres darf nicht unter null fallen. Nichts wurde geschrieben.",
    ];
    const error = withRefusalNotes(createConnectorError({
      code: "VALIDATION_FAILED", message: "intern", request_id: requestId, retryable: false, detail: "payment_date_receipt_required",
    }), sentences);
    const tool = publicToolError(context, "https://mcp.comvenio.app", error, "write");
    expect(tool.structuredContent).toMatchObject({ code: "VALIDATION_FAILED", detail: "payment_date_receipt_required", notes: sentences, cause: sentences.join(" ") });
    const rendered = toPublicError(new ConnectorClientError("x", tool.structuredContent), { lang: "de" });
    expect(rendered.notes).toEqual(sentences);
    const output = formatCliError(rendered);
    expect(output.split("\n")[0]).toContain(sentences[0]!);
    expect(output.split("\n")[0]).toContain(sentences[1]!);
    expect(output.split("\n")[1]).toBe("  payment_date_receipt_required");
    // A line break or an overlong text from an answer is never shown.
    const odd = toPublicError(new ConnectorClientError("x", { ...tool.structuredContent, notes: ["a\nb", "x".repeat(401), 7] }), { lang: "de" });
    expect(odd.notes).toBeUndefined();
  });
});
