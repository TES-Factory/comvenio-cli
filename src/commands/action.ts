import { randomUUID } from "node:crypto";

import type { CAC } from "cac";

import { AuthError, loadState } from "../auth.ts";
import { PublicCliError } from "../errors.ts";
import { DeviceKeyStore } from "../finance-key/keystore.ts";
import { unlockIfSetUp } from "../finance-key/unlock.ts";
import { output, renderTable } from "../format.ts";
import {
  CliConnectorClient,
  ConnectorClientError,
  connectorActionToolName,
  connectorToolActionId,
} from "../mcp/client.ts";
import {
  FILE_UPLOAD_ACTIONS,
  assertNoFileDerivedFields,
  formatFileUploadResult,
  isFileUploadAction,
  runFileUpload,
} from "./action-file-upload.ts";
import { formatActionDescription, formatCallText, inputVariants, saveScreenshots } from "./action-output.ts";
import { withFeedbackClient } from "./feedback-client.ts";
import { findTool, forgetTools, toolCacheIdentity } from "./tool-cache.ts";
import { INPUT_OPTION_HELP, readInputObject } from "../util/input.ts";

type Options = {
  file?: string;
  input?: string;
  idempotencyKey?: string;
  previewId?: string;
  confirmationToken?: string;
  screenshots?: string;
  json?: boolean;
};

function parseInput(options: Options): Record<string, unknown> {
  // JSON text, @<file> or - (stdin): large inputs do not fit on the command line.
  const value = readInputObject(options.input) ?? {};
  if (
    Object.hasOwn(value, "club_id")
    || Object.hasOwn(value, "subject_id")
    || Object.hasOwn(value, "scopes")
  ) {
    throw new Error(
      "Verein, Benutzer und Scopes werden ausschließlich aus OAuth abgeleitet.",
    );
  }
  return value as Record<string, unknown>;
}

// Auch vom finance-Befehl genutzt: Dort ist die OAuth-Anmeldung der Standardweg.
// `agent chat` uses the same path; `subject` names the caller in the sign-in hint.
export async function connector(subject = "Actions brauchen"): Promise<CliConnectorClient> {
  const state = await loadState();
  if (state.authMode !== "oauth" || !state.oauth?.resource) {
    throw new AuthError(
      `${subject} eine Anmeldung über den Browser. `
      + 'Führe "comvenio login" aus.',
    );
  }
  // KEIN Rueckfall auf `state.token`. Der ist seit dem Nebeneinander der
  // Anmeldewege der GERAETE-Token, sobald einer vorliegt — und der gehoert
  // den Fachdiensten, nie dem Connector. Der Fallback `?? state.token` stand
  // genau hier und schickte ihn an `mcp.comvenio.app`, sobald die
  // OAuth-Aufloesung ausfiel: dieselbe Token-Grenze wie in
  // `03-oauth-connection-lifecycle.md` §11, nur in der Gegenrichtung.
  // Fremdvalidierung Runde 2 (2026-09-21), Befund 1.
  if (!state.connectorToken) {
    throw new AuthError(
      "Die Verbindung trägt nicht mehr (abgelaufen oder widerrufen). "
      + 'Melde dich mit "comvenio login" neu an.',
    );
  }
  return new CliConnectorClient({
    endpoint: state.oauth.resource,
    access_token: state.connectorToken,
  });
}

async function uploadFile(actionId: string, options: Options): Promise<void> {
  if (typeof options.file !== "string" || options.file.length === 0) {
    throw new Error("--file benötigt einen Dateipfad.");
  }
  const input = parseInput(options);
  // Contradicting input fails before the sign-in is even read.
  assertNoFileDerivedFields(input);
  const client = await connector();
  const state = await loadState();
  // A receipt belongs to the finance data: like every finance command, unlock first where the
  // club has set up its key (Datenhoheit Stufe 2, AK-08), so the job finds the data open.
  if (actionId.startsWith("cai.finance.")) await unlockIfSetUp(client, new DeviceKeyStore(state.environment));
  // Ctrl+C ends the run with the hint what happens to the upload; a second one ends the process.
  const controller = new AbortController();
  const onInterrupt = () => controller.abort(new Error("interrupted"));
  process.once("SIGINT", onInterrupt);
  try {
    const result = await runFileUpload({
      path: options.file,
      input,
      action_id: actionId,
      ...(options.idempotencyKey ? { idempotency_key: options.idempotencyKey } : {}),
    }, {
      client,
      granted_scopes: state.oauth?.scopes ?? [],
      signal: controller.signal,
      progress: (_phase, message) => {
        if (!options.json) console.error(message);
      },
    });
    output(result, options.json, () => formatFileUploadResult(result));
  } finally {
    process.removeListener("SIGINT", onInterrupt);
  }
}

export function registerActionCommands(cli: CAC): void {
  cli
    .command(
      "action <verb> [actionId]",
      "Kanonische Comvenio-Capabilities sicher über den CLI-MCP-Kanal ausführen "
        + "(list | show <id>: Eingabefelder | call <id> | confirm)",
    )
    .option("--file <path>", `Lokale Datei hochladen (nur für ${Object.keys(FILE_UPLOAD_ACTIONS).join(", ")})`)
    .option("--input <json>", `Strikt typisierte Action-Eingabe: ${INPUT_OPTION_HELP}`)
    .option("--idempotency-key <uuid>", "Stabiler Schlüssel für Schreibaktionen")
    .option("--preview-id <uuid>", "Vorschau-ID für action confirm")
    .option("--confirmation-token <token>", "Einmaliges Bestätigungstoken")
    .option("--screenshots <ordner>", "Bilder der Antwort (Screenshot-Actions) als Dateien in diesen Ordner speichern")
    .option("--json", "JSON-Ausgabe (maschinenlesbar)")
    .action(async (
      verb: string,
      actionId: string | undefined,
      options: Options,
    ) => {
      // --file is the upload source of the file actions (DataShare upload, club font), nothing else.
      if (options.file !== undefined && (verb !== "call" || !isFileUploadAction(actionId))) {
        throw new Error(
          `--file ist nur für "action call ${Object.keys(FILE_UPLOAD_ACTIONS).join("\" bzw. \"action call ")}" vorgesehen; `
          + "die Action-Eingabe gehört in --input.",
        );
      }
      if (verb === "call" && actionId !== undefined && isFileUploadAction(actionId) && options.file !== undefined) {
        await uploadFile(actionId, options);
        return;
      }
      // A wrong input (not an object, a club_id) fails before the sign-in is even read (AK-3).
      const callInput = verb === "call" && actionId ? withFeedbackClient(actionId, parseInput(options)) : undefined;
      const client = await connector();
      if (verb === "list") {
        const actions = (await client.listTools())
          .map((tool) => ({
            action_id: connectorToolActionId(tool),
            tool: tool.name,
            title: tool.title ?? null,
            description: tool.description ?? null,
            input_schema: tool.inputSchema ?? null,
            annotations: tool.annotations ?? null,
          }))
          .filter((entry): entry is typeof entry & { action_id: string } =>
            entry.action_id !== null);
        output(actions, options.json, () =>
          renderTable(actions, [
            { header: "Action-ID", width: 64, get: (entry) => entry.action_id },
            { header: "Tool", width: 64, get: (entry) => entry.tool },
            { header: "Titel", width: 50, get: (tool) => tool.title ?? "–" },
          ]));
        return;
      }
      if (verb === "call") {
        if (!actionId) {
          throw new Error("action call benötigt eine kanonische Action-ID.");
        }
        const input = callInput!;
        const toolName = connectorActionToolName(actionId);
        const state = await loadState();
        const cacheKey = { endpoint: state.oauth?.resource ?? "", token: toolCacheIdentity(state) };
        const notListed = () => new PublicCliError(
          "ACTION_NOT_LISTED",
          "Diese Action ist im aktuellen OAuth-, Vereins- und Rechtekontext nicht freigegeben.",
        );
        const found = await findTool(client, toolName, cacheKey);
        if (!found.tool) throw notListed();
        const idempotencyKey = found.tool.read_only
          ? undefined
          : options.idempotencyKey ?? randomUUID();
        let answer: Awaited<ReturnType<typeof client.callActionWithImages>>;
        try {
          answer = await client.callActionWithImages({
            action_id: actionId,
            input,
            ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
          });
        } catch (error) {
          // A coded answer is the action's own refusal: the hint was right. Anything else after
          // a cached hint may mean the action is no longer listed — check the live list once.
          const coded = error instanceof ConnectorClientError
            && error.details !== null && typeof error.details === "object"
            && typeof (error.details as Record<string, unknown>).code === "string";
          if (found.cached && !coded) {
            await forgetTools();
            if (!(await findTool(client, toolName, cacheKey)).tool) throw notListed();
          }
          throw error;
        }
        const result = saveScreenshots(answer.result, answer.images, {
          cwd: process.cwd(),
          ...(options.screenshots ? { dir: options.screenshots } : {}),
        });
        output(
          idempotencyKey ? { ...result, idempotency_key: idempotencyKey } : result,
          options.json,
          () => formatCallText(result, idempotencyKey),
        );
        return;
      }
      if (verb === "show") {
        if (!actionId) {
          throw new Error("action show benötigt eine kanonische Action-ID.");
        }
        const tool = (await client.listTools())
          .find((entry) => entry.name === connectorActionToolName(actionId));
        if (!tool) {
          throw new PublicCliError(
            "ACTION_NOT_LISTED",
            "Diese Action ist im aktuellen OAuth-, Vereins- und Rechtekontext nicht freigegeben.",
          );
        }
        output(
          {
            action_id: actionId,
            title: tool.title ?? null,
            description: tool.description ?? null,
            input: inputVariants(tool.inputSchema),
            input_schema: tool.inputSchema ?? null,
          },
          options.json,
          () => formatActionDescription(actionId, tool),
        );
        return;
      }
      if (verb === "confirm") {
        if (
          !options.previewId
          || !options.confirmationToken
          || !options.idempotencyKey
        ) {
          throw new Error(
            "action confirm benötigt --preview-id, --confirmation-token und --idempotency-key.",
          );
        }
        const result = await client.confirm({
          preview_id: options.previewId,
          confirmation_token: options.confirmationToken,
          idempotency_key: options.idempotencyKey,
        });
        output(result, options.json, () => JSON.stringify(result, null, 2));
        return;
      }
      throw new Error('action unterstützt "list", "show", "call" und "confirm".');
    });
}
