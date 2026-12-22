import { PUBLIC_ERROR_CATALOG, visibilityField, liveRefusal } from "@comvenio/connector-contracts";
import { z } from "zod";

const PUBLIC_ERROR_CODES = Object.keys(PUBLIC_ERROR_CATALOG) as [string, ...string[]];

/**
 * The one public error form of a tool answer: publicToolError (also for what the
 * error boundary catches), insufficientScopeToolResult and the failed run of an
 * agent function all answer `isError` with this structured content.
 *
 * The SDK client (1.29) checks structuredContent against the tool's outputSchema
 * also when isError is set (BUG 4fd71f53). A tool's published outputSchema is
 * therefore the union of its success form and this error form; the server itself
 * validates only successful answers, so its own schemas stay the success form.
 */
export const PUBLIC_TOOL_ERROR_OUTPUT_SCHEMA = z.object({
  error: z.string().min(1),
  code: z.enum(PUBLIC_ERROR_CODES),
  message: z.string(),
  cause: z.string(),
  next_command: z.string().nullable(),
  help: z.string(),
  request_id: z.string().nullable(),
  required_scope: z.string().optional(),
  required_scopes: z.array(z.string()).optional(),
  detail: z.string().optional(),
  display_version: z.int().nonnegative().optional(),
  reveal_step: z.int().nonnegative().optional(),
  reveal_steps: z.int().positive().optional(),
  t2_reason: z.union([visibilityField, liveRefusal.options[1].shape.t2_reason]).optional(),
  t2_reason_detail: liveRefusal.options[1].shape.t2_reason_detail,
  current: liveRefusal.options[0].shape.current.optional(),
  // RATE_LIMITED only: seconds until the limit allows the request again.
  retry_after_seconds: z.number().int().positive().optional(),
  // SAVED_RESPONSE_UNREADABLE only: the id of the saved object, where it is certain.
  saved_id: z.string().uuid().optional(),
  // FIELD_NOT_SAVED only: the sent fields the read-back did not show (field names).
  fields: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u)).max(32).optional(),
  // COPY_KEY_NOT_SHOWN and copy_value_invalid only (event-copy v1 § 5.2): the refused keys, at most 10.
  keys: z.array(z.string().regex(/^(?:\?|[A-Za-z0-9_.-]{1,100})$/u)).max(10).optional(),
  // copy_event_not_carrier only (event-copy v1 § 5.2): the festival root that carries the texts.
  event_id: z.string().uuid().optional(),
}).strict();

function withoutDialect(schema: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _dialect, ...rest } = schema;
  return rest;
}

/** JSON Schema of the error form, in the draft the SDK publishes tool schemas in. */
export const PUBLIC_TOOL_ERROR_OUTPUT_JSON_SCHEMA: Record<string, unknown> = withoutDialect(
  z.toJSONSchema(PUBLIC_TOOL_ERROR_OUTPUT_SCHEMA, { target: "draft-7", io: "output" }) as Record<string, unknown>,
);

/**
 * Published outputSchema of a tool: an object that is either the success form or
 * the public error form. MCP requires `type: "object"` at the top, so the union
 * is an `anyOf` below it, never a bare `anyOf`. Shared definitions of the success
 * form stay at the root, where its `$ref`s ("#/definitions/…") point.
 */
export function withPublicErrorOutput(outputSchema: Record<string, unknown>): Record<string, unknown> {
  const { $schema: dialect, definitions, $defs, ...success } = outputSchema;
  return {
    ...(dialect === undefined ? {} : { $schema: dialect }),
    type: "object",
    ...(definitions === undefined ? {} : { definitions }),
    ...($defs === undefined ? {} : { $defs }),
    anyOf: [success, structuredClone(PUBLIC_TOOL_ERROR_OUTPUT_JSON_SCHEMA)],
  };
}
