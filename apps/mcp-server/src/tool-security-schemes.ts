import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { normalizeObjectSchema } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import { toJsonSchemaCompat } from "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js";
import {
  ListToolsRequestSchema,
  type ListToolsResult,
} from "@modelcontextprotocol/sdk/types.js";

import { withPublicErrorOutput } from "./public-error-output.ts";
import { deepFreeze, memoizeByIdentity } from "./schema-cache.ts";

export type ToolSecurityScheme =
  | { type: "noauth" }
  | { type: "oauth2"; scopes: string[] };

type RawRequestHandler = (
  request: unknown,
  extra: unknown,
) => Promise<unknown> | unknown;

interface ToolListHandlerRegistry {
  _requestHandlers: Map<string, RawRequestHandler>;
}

interface ToolListResult {
  tools: Array<{
    name: string;
    _meta?: Record<string, unknown>;
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

function isToolListResult(value: unknown): value is ToolListResult {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const tools = (value as { tools?: unknown }).tools;
  return Array.isArray(tools)
    && tools.every((tool) =>
      tool !== null
      && typeof tool === "object"
      && !Array.isArray(tool)
      && typeof (tool as { name?: unknown }).name === "string");
}

/** The fields of an SDK 1.29 registered tool that tools/list publishes. */
interface RegisteredToolView {
  title?: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations?: unknown;
  execution?: unknown;
  _meta?: Record<string, unknown>;
  enabled: boolean;
}

interface RegisteredToolRegistry {
  _registeredTools?: Record<string, RegisteredToolView>;
}

type JsonSchemaObject = Record<string, unknown>;
type ObjectSchema = NonNullable<ReturnType<typeof normalizeObjectSchema>>;

// What the SDK's own list handler (server/mcp.js, setToolRequestHandlers) publishes for a
// tool without an object input schema.
const EMPTY_OBJECT_JSON_SCHEMA: JsonSchemaObject = deepFreeze({ type: "object", properties: {} });

// JSON Schema per zod schema object. The conversion is a pure function of the schema, and
// the domain schemas are shared across requests (schema-cache.ts), so each one is
// converted once per process instead of on every tools/list (~0.8–3.8 s per list before,
// connector CPU 2026-12-06). Keyed weakly: a schema built for one request only is dropped
// with it. Values are frozen, because every response shares them.
const INPUT_JSON_SCHEMAS = new WeakMap<object, JsonSchemaObject>();
const OUTPUT_JSON_SCHEMAS = new WeakMap<object, JsonSchemaObject>();

function inputJsonSchema(schema: unknown): JsonSchemaObject {
  const object = normalizeObjectSchema(schema as Parameters<typeof normalizeObjectSchema>[0]);
  if (!object) return EMPTY_OBJECT_JSON_SCHEMA;
  return memoizeByIdentity(INPUT_JSON_SCHEMAS, object, () => deepFreeze(
    toJsonSchemaCompat(object, { strictUnions: true, pipeStrategy: "input" }) as JsonSchemaObject,
  ));
}

/** Published output schema: the success form or the public error form (BUG 4fd71f53). */
function outputJsonSchema(schema: unknown): JsonSchemaObject | undefined {
  if (!schema) return undefined;
  const object = normalizeObjectSchema(schema as Parameters<typeof normalizeObjectSchema>[0]);
  if (!object) return undefined;
  return memoizeByIdentity(OUTPUT_JSON_SCHEMAS, object as ObjectSchema, () => deepFreeze(withPublicErrorOutput(
    toJsonSchemaCompat(object, { strictUnions: true, pipeStrategy: "output" }) as JsonSchemaObject,
  )));
}

function withSecuritySchemes(
  tool: ToolListResult["tools"][number],
  securitySchemesByTool: ReadonlyMap<string, readonly ToolSecurityScheme[]>,
): ToolListResult["tools"][number] {
  const configured = securitySchemesByTool.get(tool.name);
  if (!configured) return tool;
  const securitySchemes = structuredClone(configured);
  return {
    ...tool,
    securitySchemes,
    _meta: {
      ...(tool._meta ?? {}),
      securitySchemes: structuredClone(securitySchemes),
    },
  };
}

/**
 * The projection on top of the SDK's own list (the behaviour before the schema cache).
 * Kept as the reference for the equivalence test of the cached list.
 */
function projectSdkToolList(
  result: unknown,
  securitySchemesByTool: ReadonlyMap<string, readonly ToolSecurityScheme[]>,
): ListToolsResult {
  if (!isToolListResult(result)) {
    throw new Error("Der MCP-SDK-Handler hat keine gültige Tool-Liste geliefert.");
  }
  return {
    ...result,
    tools: result.tools.map((listed) => {
      // Every published outputSchema also admits the public error form (BUG 4fd71f53).
      const tool = listed.outputSchema !== null && typeof listed.outputSchema === "object"
        ? { ...listed, outputSchema: withPublicErrorOutput(listed.outputSchema as Record<string, unknown>) }
        : listed;
      return withSecuritySchemes(tool, securitySchemesByTool);
    }),
  } as unknown as ListToolsResult;
}

const SDK_REFERENCE_LISTS = new WeakMap<McpServer, () => Promise<ListToolsResult>>();

/**
 * The tool list of a server as the SDK's own handler builds it, with the projection that
 * applied before the schema cache. Not used to answer requests: it is the reference the
 * tests compare the cached list against.
 */
export async function sdkReferenceToolList(server: McpServer): Promise<ListToolsResult> {
  const reference = SDK_REFERENCE_LISTS.get(server);
  if (!reference) throw new Error("Für diesen Server ist keine Tool-Liste installiert.");
  return reference();
}

/**
 * SDK 1.29 keeps unknown registration fields but does not project the Apps SDK
 * `securitySchemes` extension into `tools/list`. Keep this adapter isolated and
 * fail closed if the pinned SDK changes its handler registry.
 *
 * The list is built here from the registered tools, field for field as the SDK's own
 * handler builds it, but with the JSON Schema conversion cached per schema object.
 * Which tools appear is unchanged: exactly the tools registered on this request's server.
 */
export function installToolSecuritySchemeProjection(
  server: McpServer,
  securitySchemesByTool: ReadonlyMap<string, readonly ToolSecurityScheme[]>,
): void {
  const registry = server.server as unknown as ToolListHandlerRegistry;
  const originalHandler = registry._requestHandlers.get("tools/list");
  if (!originalHandler) {
    throw new Error("Der MCP-SDK-Handler für tools/list ist nicht initialisiert.");
  }
  const registeredTools = (server as unknown as RegisteredToolRegistry)._registeredTools;
  if (registeredTools === null || typeof registeredTools !== "object") {
    throw new Error("Das MCP-SDK führt seine registrierten Tools nicht mehr unter _registeredTools.");
  }
  SDK_REFERENCE_LISTS.set(server, async () => projectSdkToolList(
    await originalHandler({ method: "tools/list", params: {} }, {}),
    securitySchemesByTool,
  ));

  server.server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: Object.entries(registeredTools)
      .filter(([, tool]) => tool.enabled)
      .map(([name, tool]) => {
        const outputSchema = outputJsonSchema(tool.outputSchema);
        const listed = {
          name,
          title: tool.title,
          description: tool.description,
          inputSchema: inputJsonSchema(tool.inputSchema),
          annotations: tool.annotations,
          execution: tool.execution,
          _meta: tool._meta,
          ...(outputSchema ? { outputSchema } : {}),
        };
        return withSecuritySchemes(listed, securitySchemesByTool);
      }),
  }) as unknown as ListToolsResult);
}
