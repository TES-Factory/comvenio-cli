import { randomUUID } from "node:crypto";

import type { CAC } from "cac";

import { AuthError, loadState, type ComvenioCliState } from "../auth.ts";
import { assertExpectedTarget } from "../expect-target.ts";
import { PublicCliError, resolveCliLang } from "../errors.ts";
import { deviceKeyStoreFor } from "../finance-key/keystore.ts";
import { unlockIfSetUp } from "../finance-key/unlock.ts";
import { needsFinanceUnlock } from "./finance-connector.ts";
import { output, renderTable } from "../format.ts";
import {
  CliConnectorClient,
  ConnectorClientError,
  connectorActionToolName,
  connectorToolActionId,
  isActionId,
} from "../mcp/client.ts";
import { actionNotFound, similarActionsDetail, similarActionsLine } from "./action-not-found.ts";
import {
  FILE_UPLOAD_NAMES,
  assertFileUploadOperation,
  assertNoFileDerivedFields,
  formatFileUploadResult,
  isFileUploadAction,
  runFileUpload,
} from "./action-file-upload.ts";
import { formatActionDescription, formatCallText, formatConfirmText, inputVariants, saveScreenshots } from "./action-output.ts";
import { withFeedbackClient } from "./feedback-client.ts";
import { forgetTools, peekTool, rememberTools, toolCacheIdentity } from "./tool-cache.ts";
import { planPictureHint, preparePlanPicture, savePlanPicture } from "../plan-picture/files.ts";
import { INPUT_OPTION_HELP, readInputObject } from "../util/input.ts";

type Options = {
  file?: string;
  input?: string;
  idempotencyKey?: string;
  previewId?: string;
  confirmationToken?: string;
  screenshots?: string;
  out?: string;
  image?: string;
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
  // A script's binding (COMVENIO_EXPECT_CONNECTOR, COMVENIO_EXPECT_CLUB) against exactly the
  // sign-in the client below is built from.
  assertExpectedTarget(state);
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
  return connectorClientFor(state);
}

/** The connector client of a sign-in. As a persona the token and the body follow no redirect (persona/act-as.ts). */
export function connectorClientFor(state: Pick<ComvenioCliState, "oauth" | "connectorToken" | "persona">): CliConnectorClient {
  return new CliConnectorClient({
    endpoint: state.oauth.resource,
    access_token: state.connectorToken,
    reject_redirects: state.persona !== undefined,
  });
}

async function uploadFile(actionId: string, options: Options): Promise<void> {
  if (typeof options.file !== "string" || options.file.length === 0) {
    throw new Error("--file benötigt einen Dateipfad.");
  }
  const input = parseInput(options);
  // Contradicting input fails before the sign-in is even read.
  assertNoFileDerivedFields(input);
  assertFileUploadOperation(actionId, input);
  const client = await connector();
  const state = await loadState();
  // A receipt belongs to the finance data: like every finance command, unlock first where the
  // club has set up its key (Datenhoheit Stufe 2, AK-08), so the job finds the data open.
  if (needsFinanceUnlock(actionId)) await unlockIfSetUp(client, deviceKeyStoreFor(state));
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

/**
 * The connector answers a call of a tool it does not offer in this sign-in, club and rights
 * context with "Tool <name> not found" (uncoded, from the protocol layer).
 */
export function toolNotOffered(error: unknown, toolName: string): boolean {
  if (!(error instanceof ConnectorClientError)) return false;
  const details = error.details;
  const coded = details !== null && typeof details === "object"
    && typeof (details as Record<string, unknown>).code === "string";
  return !coded && error.message.includes(`Tool ${toolName} not found`);
}

async function toolCacheKey(): Promise<{ endpoint: string; token: string }> {
  const state = await loadState();
  return { endpoint: state.oauth?.resource ?? "", token: toolCacheIdentity(state) };
}

/** The tool list for `action list` and `action show`; its hints serve later calls. */
async function listAndRemember(client: CliConnectorClient): Promise<Awaited<ReturnType<CliConnectorClient["listTools"]>>> {
  const tools = await client.listTools();
  await rememberTools(tools, await toolCacheKey());
  return tools;
}

export function registerActionCommands(cli: CAC): void {
  cli
    .command(
      "action <verb> [actionId]",
      "Kanonische Comvenio-Capabilities sicher über den CLI-MCP-Kanal ausführen "
        + "(list | show <id>: Eingabefelder | call <id> | confirm)",
    )
    .option("--file <path>", `Lokale Datei hochladen (nur für ${FILE_UPLOAD_NAMES.join(", ")})`)
    .option("--input <json>", `Strikt typisierte Action-Eingabe: ${INPUT_OPTION_HELP}`)
    .option("--idempotency-key <uuid>", "Stabiler Schlüssel für Schreibaktionen")
    .option("--preview-id <uuid>", "Vorschau-ID für action confirm")
    .option("--confirmation-token <token>", "Einmaliges Bestätigungstoken")
    .option("--screenshots <ordner>", "Bilder der Antwort (Screenshot-Actions) als Dateien in diesen Ordner speichern")
    .option("--out <ordner>", "Bild des Lageplans auf diesem Rechner zeichnen und in diesen Ordner schreiben (cai.plan.11, cai.plan.12, cai.plan.13)")
    .option("--image <bild>", "Eigenes KI-Bild, auf das die Beschriftungen kommen (nur cai.plan.13; bleibt auf diesem Rechner)")
    .option("--json", "JSON-Ausgabe (maschinenlesbar)")
    .action(async (
      verb: string,
      actionId: string | undefined,
      options: Options,
    ) => {
      // --preview-id belongs to confirm. Ignored on a call it could mean the opposite: preview_revoke
      // of a page skeleton without preview_id in --input revokes every preview of the event.
      // Before every other branch: no upload and no sign-in with a refused option.
      if (verb === "call" && options.previewId !== undefined) {
        throw new Error(
          "--preview-id ist nur für \"action confirm\" vorgesehen; bei \"action call\" gehört eine Vorschau-ID als \"preview_id\" in --input.",
        );
      }
      // --file is the upload source of the file actions (DataShare upload, club font), nothing else.
      if (options.file !== undefined && (verb !== "call" || !isFileUploadAction(actionId))) {
        throw new Error(
          `--file ist nur für "action call ${FILE_UPLOAD_NAMES.join("\" bzw. \"action call ")}" vorgesehen; `
          + "die Action-Eingabe gehört in --input.",
        );
      }
      if (verb === "call" && actionId !== undefined && isFileUploadAction(actionId) && options.file !== undefined) {
        await uploadFile(actionId, options);
        return;
      }
      const planPicture = preparePlanPicture(verb === "call" ? actionId : undefined, options);
      // A wrong input (not an object, a club_id) fails before the sign-in is even read (AK-3).
      const callInput = verb === "call" && actionId ? withFeedbackClient(actionId, parseInput(options)) : undefined;
      const client = await connector();
      if (verb === "list") {
        const actions = (await listAndRemember(client))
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
        const lang = resolveCliLang(process.argv, process.env);
        if (!isActionId(actionId)) throw await actionNotFound(actionId, client, lang);
        const input = callInput!;
        const toolName = connectorActionToolName(actionId);
        const cacheKey = await toolCacheKey();
        const notListed = async () => {
          // A typo in a well-formed id ("cai.member.list") lands here as well: name the similar
          // actions of this connection.
          const detail = await similarActionsDetail(actionId, client, lang);
          return new PublicCliError(
            "ACTION_NOT_LISTED",
            "Diese Action ist im aktuellen OAuth-, Vereins- und Rechtekontext nicht freigegeben.",
            detail ? { detail } : {},
          );
        };
        // No tools/list before a call: the connector checks this one action (scope, release,
        // rights) and does not offer it otherwise. A hint from an earlier list only spares a
        // read the idempotency key; without one the key is sent and a read ignores it.
        const hint = await peekTool(toolName, cacheKey);
        const idempotencyKey = hint?.read_only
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
          if (toolNotOffered(error, toolName)) {
            if (hint) await forgetTools();
            throw await notListed();
          }
          throw error;
        }
        const shown = saveScreenshots(answer.result, answer.images, {
          cwd: process.cwd(),
          ...(options.screenshots ? { dir: options.screenshots } : {}),
        });
        const result = planPicture
          ? await savePlanPicture(planPicture, shown, {
            environment: (await loadState()).environment,
            progress: (text) => { if (!options.json) console.error(text); },
          })
          : planPictureHint(actionId, shown);
        output(
          idempotencyKey ? { ...result, idempotency_key: idempotencyKey } : result,
          options.json,
          () => formatCallText(result, idempotencyKey, lang),
        );
        return;
      }
      if (verb === "show") {
        if (!actionId) {
          throw new Error("action show benötigt eine kanonische Action-ID.");
        }
        const lang = resolveCliLang(process.argv, process.env);
        if (!isActionId(actionId)) throw await actionNotFound(actionId, client, lang);
        const tools = await listAndRemember(client);
        const tool = tools.find((entry) => entry.name === connectorActionToolName(actionId));
        if (!tool) {
          const offered = tools.map(connectorToolActionId).filter((id): id is string => id !== null);
          const detail = similarActionsLine(actionId, offered, lang);
          throw new PublicCliError(
            "ACTION_NOT_LISTED",
            "Diese Action ist im aktuellen OAuth-, Vereins- und Rechtekontext nicht freigegeben.",
            detail ? { detail } : {},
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
        output(result, options.json, () => formatConfirmText(result, resolveCliLang(process.argv, process.env)));
        return;
      }
      throw new Error('action unterstützt "list", "show", "call" und "confirm".');
    });
}
