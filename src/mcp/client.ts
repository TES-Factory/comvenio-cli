import { createHash, randomUUID } from "node:crypto";

import { CLI_CALL_META } from "@comvenio/connector-contracts";

type JsonObject = Record<string, unknown>;

type JsonRpcResponse = {
  jsonrpc?: unknown;
  id?: unknown;
  result?: unknown;
  error?: {
    code?: unknown;
    message?: unknown;
    data?: unknown;
  };
};

export type ConnectorTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: unknown;
  _meta?: Record<string, unknown>;
};

/** Prefix of the tool error the MCP SDK sends when the input fails the tool schema (McpError InvalidParams). */
const SDK_INPUT_VALIDATION = "MCP error -32602: Input validation error";

/**
 * Names the rejected fields of that error, e.g. "input.operation: Invalid
 * discriminator value …". The SDK appends the zod issues as JSON; if they
 * cannot be read, the sentence after the prefix stays.
 */
export function inputValidationDetail(text: string): string {
  const start = text.indexOf("[", SDK_INPUT_VALIDATION.length);
  if (start >= 0) {
    try {
      const issues = JSON.parse(text.slice(start)) as unknown;
      if (Array.isArray(issues)) {
        const lines = issues
          .map(object)
          .filter((issue): issue is JsonObject => issue !== null)
          .map((issue) => {
            const path = Array.isArray(issue.path) ? issue.path.join(".") : "";
            const message = typeof issue.message === "string" ? issue.message : "ungültig";
            return path ? `${path}: ${message}` : message;
          });
        if (lines.length > 0) return lines.join("\n");
      }
    } catch {
      // Fall through to the plain sentence.
    }
  }
  return text.slice(SDK_INPUT_VALIDATION.length).replace(/^[:\s]+/u, "").split("\n")[0]!.trim()
    || "Die Eingabe passt nicht zum Schema der Action.";
}

/** An image block of a tool answer (base64, as the MCP content carries it). */
export type ConnectorImage = { data: string; mime_type: string };

function actionArguments(input: { input: JsonObject; idempotency_key?: string }): JsonObject {
  return {
    input: input.input,
    ...(input.idempotency_key ? { idempotency_key: input.idempotency_key } : {}),
  };
}

export function connectorToolActionId(tool: ConnectorTool): string | null {
  const actionId = tool._meta?.["comvenio/actionId"];
  return typeof actionId === "string" && isActionId(actionId)
    ? actionId
    : null;
}

/** DNS failure, refused connection or rejected certificate: the request was never sent. */
export function connectionNeverOpened(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  const text = `${typeof code === "string" ? code : ""} ${error.message}`;
  return /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ConnectionRefused|getaddrinfo|CERT|UNABLE_TO_VERIFY/u.test(text);
}

export class ConnectorClientError extends Error {
  constructor(
    message: string,
    readonly details: unknown = null,
  ) {
    super(message);
    this.name = "ConnectorClientError";
  }
}

/** The request of a write left and no usable answer came back: it may have been carried out. */
function outcomeUnknown(): ConnectorClientError {
  return new ConnectorClientError("Die Antwort des Connectors kam nicht oder nicht lesbar an.", {
    error: "outcome_unknown",
    code: "OUTCOME_UNKNOWN",
    retryable: false,
  });
}

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

/** The form of every canonical action id ("cai.member.01.list"). */
export function isActionId(actionId: string): boolean {
  return /^cai\.[a-z0-9][a-z0-9._-]{2,180}$/u.test(actionId);
}

export function connectorActionToolName(actionId: string): string {
  if (!isActionId(actionId)) {
    // An id of another form names no action: a public code instead of UNKNOWN_ERROR
    // (finding 2026-12-07, `action call member.list`).
    throw new ConnectorClientError("Die Action-ID ist ungültig.", {
      error: "action_not_found",
      code: "ACTION_NOT_FOUND",
    });
  }
  const base = actionId.replace(/^cai\./u, "cv_").replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
  if (base.length <= 64) return base;
  const hash = createHash("sha256").update(actionId).digest("hex").slice(0, 8);
  return `${base.slice(0, 55).replace(/_+$/u, "")}_${hash}`;
}

const AUTH_RETRY_ATTEMPTS = 3;
const AUTH_RETRY_DELAY_MS = 750;

export class CliConnectorClient {
  readonly #endpoint: string;
  readonly #accessToken: string;
  readonly #fetch: typeof fetch;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #redirect: "error" | "follow";

  constructor(input: {
    endpoint: string;
    access_token: string;
    fetch?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    /** Refuse any redirect, so the bearer token and the body reach no second address. */
    reject_redirects?: boolean;
  }) {
    const endpoint = new URL(input.endpoint);
    if (
      endpoint.protocol !== "https:"
      || endpoint.username
      || endpoint.password
      || endpoint.search
      || endpoint.hash
      || endpoint.pathname !== "/cli"
    ) {
      throw new ConnectorClientError(
        "Der CLI-Connector muss eine kanonische HTTPS-/cli-Ressource sein.",
      );
    }
    if (!input.access_token || /[\s\r\n]/u.test(input.access_token)) {
      throw new ConnectorClientError("Der OAuth-Access-Token ist ungültig.");
    }
    this.#endpoint = endpoint.toString().replace(/\/$/u, "");
    this.#accessToken = input.access_token;
    this.#fetch = input.fetch ?? globalThis.fetch.bind(globalThis);
    this.#sleep = input.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#redirect = input.reject_redirects ? "error" : "follow";
  }

  // AUTH_TEMPORARILY_UNAVAILABLE is raised while the server builds the access
  // context — before any tool runs — and is marked retryable. Retrying exactly
  // this code cannot execute an action twice; every other error is final.
  async #request(method: string, params?: JsonObject, writes = false): Promise<JsonObject> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.#requestOnce(method, params, writes);
      } catch (error) {
        const data = error instanceof ConnectorClientError ? object(error.details) : null;
        if (data?.code !== "AUTH_TEMPORARILY_UNAVAILABLE" || data.retryable !== true
          || attempt >= AUTH_RETRY_ATTEMPTS) throw error;
        await this.#sleep(AUTH_RETRY_DELAY_MS * attempt);
      }
    }
  }

  async #requestOnce(method: string, params: JsonObject | undefined, writes: boolean): Promise<JsonObject> {
    const id = randomUUID();
    let response: Response;
    try {
      response = await this.#fetch(this.#endpoint, {
      method: "POST",
      redirect: this.#redirect,
      headers: {
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${this.#accessToken}`,
        "Content-Type": "application/json",
        "MCP-Protocol-Version": "2025-06-18",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method,
        ...(params ? { params } : {}),
        }),
      });
    } catch (error) {
      // The request never reached the connector (name not resolvable, connection
      // refused, certificate rejected): nothing can have run, so this is a plain
      // UPSTREAM_UNAVAILABLE, not an unknown error. After anything else — a
      // timeout, a closed connection — a write may have been carried out.
      if (connectionNeverOpened(error)) {
        throw new ConnectorClientError("Der Comvenio-Connector ist nicht erreichbar.", {
          error: "upstream_unavailable",
          code: "UPSTREAM_UNAVAILABLE",
          retryable: true,
        });
      }
      throw writes ? outcomeUnknown() : error;
    }
    // A 4xx turned the request away before any tool ran.
    const mayHaveRun = writes && (response.status < 400 || response.status >= 500);
    let raw: string;
    try {
      raw = await response.text();
    } catch (error) {
      throw mayHaveRun ? outcomeUnknown() : error;
    }
    let payload: JsonRpcResponse | null = null;
    try {
      payload = object(JSON.parse(raw)) as JsonRpcResponse | null;
    } catch { /* no JSON */ }
    // Only the connector's own answer to this request says how a write ended; its refusals carry the id null. Anything
    // else leaves that open, also readable JSON: the gateway reports a lost connection as {"error":"Gateway error"}.
    const answered = payload !== null && (object(payload.error)
      ? payload.id === id || payload.id === null || payload.id === undefined
      : payload.id === id && object(payload.result) !== null);
    if (mayHaveRun && !answered) throw outcomeUnknown();
    if (!payload) {
      throw new ConnectorClientError(
        `Der Connector hat keine gültige JSON-Antwort geliefert (HTTP ${response.status}).`,
      );
    }
    if (!response.ok || payload.error) {
      const message = typeof payload.error?.message === "string"
        ? payload.error.message
        : `Connector-Anfrage fehlgeschlagen (HTTP ${response.status}).`;
      throw new ConnectorClientError(message, payload.error?.data ?? payload);
    }
    if (payload.id !== id) {
      throw new ConnectorClientError("Die Connector-Antwort gehört zu einer anderen Anfrage.");
    }
    const result = object(payload.result);
    if (!result) {
      throw new ConnectorClientError("Die Connector-Antwort enthält kein gültiges Ergebnis.");
    }
    return result;
  }

  async listTools(): Promise<ConnectorTool[]> {
    const result = await this.#request("tools/list");
    if (!Array.isArray(result.tools)) {
      throw new ConnectorClientError("Die Connector-Toolliste ist ungültig.");
    }
    return result.tools.map((entry) => {
      const tool = object(entry);
      if (!tool || typeof tool.name !== "string") {
        throw new ConnectorClientError("Die Connector-Toolliste enthält einen ungültigen Eintrag.");
      }
      return tool as ConnectorTool;
    });
  }

  async callTool(name: string, arguments_: JsonObject): Promise<JsonObject> {
    return (await this.callToolWithImages(name, arguments_)).result;
  }

  /**
   * Like callTool, plus the image blocks of the answer: screenshots travel as
   * MCP image content, not in structuredContent (data_in_content, K16).
   */
  async callToolWithImages(
    name: string,
    arguments_: JsonObject,
  ): Promise<{ result: JsonObject; images: ConnectorImage[] }> {
    if (!/^[a-z][a-z0-9_]{2,63}$/u.test(name)) {
      throw new ConnectorClientError("Der Connector-Toolname ist ungültig.");
    }
    const result = await this.#request("tools/call", {
      name,
      arguments: arguments_,
      // A write says that this CLI stops for a person: without it the connector confirms no reversal into a closed year.
      ...(typeof arguments_.idempotency_key === "string" ? { _meta: CLI_CALL_META } : {}),
      // A write always carries an idempotency key. So does a read the CLI has no hint about yet; it then ends as
      // OUTCOME_UNKNOWN as well, which asks for nothing harmful.
    }, typeof arguments_.idempotency_key === "string");
    if (result.isError === true) {
      const structured = object(result.structuredContent);
      const content = Array.isArray(result.content) ? result.content : [];
      const firstText = content
        .map(object)
        .find((entry) => entry?.type === "text" && typeof entry.text === "string");
      if (!structured && typeof firstText?.text === "string" && firstText.text.startsWith(SDK_INPUT_VALIDATION)) {
        // The SDK rejected the input before any handler ran; it answers with text
        // only, which the CLI showed as UNKNOWN_ERROR without the field (K16).
        throw new ConnectorClientError(firstText.text, {
          error: "validation_failed",
          code: "VALIDATION_FAILED",
          retryable: false,
          detail: inputValidationDetail(firstText.text),
        });
      }
      throw new ConnectorClientError(
        typeof firstText?.text === "string"
          ? firstText.text
          : "Die Comvenio-Aktion wurde abgelehnt.",
        structured,
      );
    }
    const structured = object(result.structuredContent);
    if (!structured) {
      throw new ConnectorClientError("Die Comvenio-Antwort enthält kein strukturiertes Ergebnis.");
    }
    // A critical write answers with a confirmation widget; the credential for
    // action_confirm travels in _meta (widget-only), not in structuredContent.
    const credential = object(object(result._meta)?.["comvenio/confirmation"]);
    const images = (Array.isArray(result.content) ? result.content : [])
      .map(object)
      .filter((entry): entry is JsonObject =>
        entry?.type === "image" && typeof entry.data === "string" && typeof entry.mimeType === "string")
      .map((entry) => ({ data: entry.data as string, mime_type: entry.mimeType as string }));
    // The typed effects of a preview (may_confirm and its hints) travel in _meta beside the widget.
    const preview = object(object(result._meta)?.["comvenio/preview"]);
    const withCredential = credential ? { ...structured, confirmation: credential } : structured;
    return {
      result: preview && Array.isArray(preview.effects) ? { ...withCredential, preview_effects: preview.effects } : withCredential,
      images,
    };
  }

  callAction(input: {
    action_id: string;
    input: JsonObject;
    idempotency_key?: string;
  }): Promise<JsonObject> {
    return this.callTool(connectorActionToolName(input.action_id), actionArguments(input));
  }

  callActionWithImages(input: {
    action_id: string;
    input: JsonObject;
    idempotency_key?: string;
  }): Promise<{ result: JsonObject; images: ConnectorImage[] }> {
    return this.callToolWithImages(connectorActionToolName(input.action_id), actionArguments(input));
  }

  async whoami(): Promise<JsonObject> {
    try {
      return await this.callTool("cv_whoami_read", {});
    } catch (error) {
      // The connector hides a tool whose scope the grant lacks; tools/call
      // then answers "Tool … not found". For whoami that means club.read is
      // missing — say so instead of an unknown error.
      if (error instanceof ConnectorClientError && /cv_whoami_read not found/u.test(error.message)) {
        throw new ConnectorClientError(error.message, {
          error: "insufficient_scope",
          required_scopes: ["club.read"],
        });
      }
      throw error;
    }
  }

  confirm(input: {
    preview_id: string;
    confirmation_token: string;
    idempotency_key: string;
  }): Promise<JsonObject> {
    return this.callTool("action_confirm", input);
  }
}
