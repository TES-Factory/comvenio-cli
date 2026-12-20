import type { ComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, type RequestContext } from "@comvenio/connector-contracts";
import { z } from "zod";

import { assertHerkunft, request } from "./handlers.ts";

export const RECEIPT_UPLOAD_ACTION_ID = "cai.finance.41.receipt_upload" as const;

/** The booking entry a receipt is attached to, and the plan whose receipt context the file goes into. */
export interface ReceiptTarget {
  entry_id: string;
  plan_id: string;
}

// The code goes into `detail`: it is a reviewed finance code (FINANCE_DETAIL_CODES) and
// reaches the caller as "Grund: <code>", like the service's own refusal would.
function conflict(context: RequestContext, code: "entry_reversal_fixed" | "receipt_already_set", message: string): Error {
  return createConnectorError({ code: "CONFLICT", message, detail: code, request_id: context.request_id, retryable: false });
}

/**
 * Reads the entry and checks what the finance-service checks before PUT
 * /entries/{entry_id}/receipt (refuse_attach): a reversal stays as it is, an
 * attached receipt is never replaced. Runs at the start of the action, where
 * the caller sees the reason, and once more in the job before the connector
 * file is consumed. The entry must be proven to belong to the club of the
 * sign-in (assertHerkunft); its plan comes from the entry or, for an entry
 * without the field, from its position.
 */
export async function readReceiptTarget(
  client: ComvenioApiClient,
  context: RequestContext,
  entryId: string,
): Promise<ReceiptTarget> {
  const entry = assertHerkunft(await request(client, context, "GET", `/entries/${encodeURIComponent(entryId)}`), context, "Buchung");
  if (typeof entry.id !== "string" || entry.id.toLowerCase() !== entryId.toLowerCase()) {
    throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "Der Finance-Service hat eine andere Buchung geliefert.", request_id: context.request_id, retryable: false });
  }
  if (typeof entry.reversal_of_entry_id === "string") {
    throw conflict(context, "entry_reversal_fixed", "Eine Stornobuchung bleibt, wie sie ist; der Beleg gehört an die ursprüngliche Buchung.");
  }
  if (typeof entry.receipt_file_id === "string") {
    throw conflict(context, "receipt_already_set", "Die Buchung hat schon einen Beleg; ein Beleg wird nie ersetzt.");
  }
  let planId = typeof entry.finance_plan_id === "string" ? entry.finance_plan_id : null;
  // An entry carries no department of its own: in a department context its
  // position decides (assertHerkunft on the position checks department_id),
  // even when the entry already names its plan.
  const departmentFromPosition = Boolean(context.department_id) && !("department_id" in entry);
  if (!planId || departmentFromPosition) {
    if (typeof entry.budget_position_id !== "string") {
      if (departmentFromPosition) {
        throw createConnectorError({ code: "TENANT_MISMATCH", message: "Buchung: Die Abteilung der Buchung ist nicht feststellbar.", request_id: context.request_id, retryable: false });
      }
      throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "Der Jahresplan der Buchung ist nicht feststellbar.", request_id: context.request_id, retryable: false });
    }
    const position = assertHerkunft(
      await request(client, context, "GET", `/positions/${encodeURIComponent(entry.budget_position_id)}`),
      context,
      "Position",
    );
    planId ??= typeof position.finance_plan_id === "string" ? position.finance_plan_id : null;
    if (!planId) {
      throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "Der Jahresplan der Buchung ist nicht feststellbar.", request_id: context.request_id, retryable: false });
    }
  }
  return { entry_id: entryId, plan_id: planId };
}


/** The budget position a receipt is stored for before its entry exists, and the plan of that position. */
export interface ReceiptPositionTarget {
  position_id: string;
  plan_id: string;
}

// The same UUID validation as the input schema (z.string().uuid()), so a plan id passes here
// only if it would pass there.
const planIdSchema = z.string().uuid();

/**
 * Reads the position a receipt is uploaded for (finance-receipt-upload v1 § 2.2). Runs at the
 * start of the action and once more in the job before the connector file is consumed. A refused
 * read (403/404) ends the action with the translated service error. The position must be exactly
 * the requested one, proven to belong to the club of the sign-in (assertHerkunft) and, in a
 * department context, carry that department as a string: a club-wide position (null) or one
 * without the field is refused. Its plan must be a UUID. Whether the plan is open is not checked
 * here; creating the entry refuses a plan that is not bookable.
 */
export async function readReceiptPositionTarget(
  client: ComvenioApiClient,
  context: RequestContext,
  positionId: string,
): Promise<ReceiptPositionTarget> {
  const position = await request(client, context, "GET", `/positions/${encodeURIComponent(positionId)}`);
  const row = position !== null && typeof position === "object" && !Array.isArray(position) ? position : null;
  if (!row || typeof row.id !== "string" || row.id.toLowerCase() !== positionId.toLowerCase()) {
    throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "Der Finance-Service hat eine andere Position geliefert.", request_id: context.request_id, retryable: false });
  }
  assertHerkunft(row, context, "Position");
  // assertHerkunft lets a row without department_id pass when it names a budget position; a
  // position must carry its own department, so the department context is checked here strictly.
  if (context.department_id && (typeof row.department_id !== "string" || row.department_id !== context.department_id)) {
    throw createConnectorError({ code: "TENANT_MISMATCH", message: "Position: Die Position gehört nicht zur gewählten Abteilung.", request_id: context.request_id, retryable: false });
  }
  if (!planIdSchema.safeParse(row.finance_plan_id).success) {
    throw createConnectorError({ code: "UPSTREAM_UNAVAILABLE", message: "Der Jahresplan der Position ist nicht feststellbar.", request_id: context.request_id, retryable: false });
  }
  return { position_id: positionId, plan_id: row.finance_plan_id as string };
}
