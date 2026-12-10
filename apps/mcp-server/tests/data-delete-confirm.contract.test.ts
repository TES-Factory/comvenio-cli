// cai.data.07.delete (Tom 2026-12-10): moving a file to the trash is a
// critical_write like every other deleting action. The first call returns a
// preview naming the file (read like cai.data.02.show), the second call with
// the matching preview_id and confirmation_token deletes. Nothing is deleted
// before the confirmation.
import type { CapabilitySnapshot } from "@comvenio/auth";
import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue, type RequestContext } from "@comvenio/connector-contracts";
import { describe, expect, test } from "bun:test";

import { K12_ACTION_DEFINITIONS } from "../src/tools/content-homepage-news-data/definitions.ts";
import { createK12ToolSets } from "../src/tools/content-homepage-news-data/tool-sets.ts";

const clubId = "33333333-3333-4333-8333-333333333333";
const otherClubId = "44444444-4444-4444-8444-444444444444";
const fileId = "77777777-7777-4777-8777-777777777777";
const folderId = "88888888-8888-4888-8888-888888888888";

const context: RequestContext = {
  request_id: "11111111-1111-4111-8111-111111111111",
  surface: "mcp",
  provider: "anthropic",
  subject_id: "22222222-2222-4222-8222-222222222222",
  oauth_grant_id: "55555555-5555-4555-8555-555555555555",
  club_id: clubId,
  department_id: null,
  scopes: ["files.read", "files.write"],
  capability_version: "A".repeat(43),
  locale: "de-DE",
  timezone: "Europe/Berlin",
};
const capabilitySnapshot: CapabilitySnapshot = {
  subject_id: context.subject_id!,
  member_id: "66666666-6666-4666-8666-666666666666",
  club_id: clubId,
  department_ids: [],
  permissions: { write_files: true },
  sources: [],
  capability_version: context.capability_version!,
  generated_at: new Date().toISOString(),
  observed_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 60_000).toISOString(),
};

const file = (club = clubId) => ({
  id: fileId, club_id: club, filename: "Plakat Sommerfest.pdf", content_type: "application/pdf", size_bytes: 52_431,
  status: "ACTIVE", visibility: "club", context_type: "DATASHARE", context_label: "Vereinsablage", folder_id: folderId,
  is_active: true, uploaded_at: "2026-12-01T10:00:00Z", s3_key: "secret/key",
});

/** Fake content-service: GET /files/{id} answers with `show`, every other call is recorded and returns null. */
function service(show: () => JsonValue) {
  const calls: ComvenioApiRequest[] = [];
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(request);
      if (request.method === "GET" && request.path === `/files/${fileId}`) return show() as T;
      return null as unknown as T;
    },
  };
  const data = createK12ToolSets({ client, write_safety: { execute: async (_request, mutation) => mutation() } }).data;
  const run = (input: Record<string, JsonValue>) => data.execute({ action_id: "cai.data.07.delete", input: { club_id: clubId, ...input }, context, capability_snapshot: capabilitySnapshot });
  return { calls, run, deletes: () => calls.filter((call) => call.method === "DELETE") };
}

function previewOf(result: { result: JsonValue }) {
  const value = result.result as { preview: { preview_id: string; confirmation_token: string; subject: string; summary: string; effects: JsonValue[] } };
  return value.preview;
}

describe("cai.data.07.delete — preview and confirmation (Tom 2026-12-10)", () => {
  test("soft_delete is a critical_write behind the confirmation gate", () => {
    expect(K12_ACTION_DEFINITIONS["cai.data.07.delete"].operations.soft_delete).toMatchObject({ risk_class: "critical_write", execution_gate: "confirmation" });
    expect(K12_ACTION_DEFINITIONS["cai.data.07.delete"].operations.hard_delete).toMatchObject({ risk_class: "critical_write", execution_gate: "confirmation" });
  });

  test("soft_delete first returns a preview naming the file and deletes nothing", async () => {
    const fake = service(() => file());
    const first = await fake.run({ operation: "soft_delete", file_id: fileId });
    expect(first.status).toBe("confirmation_required");
    expect(fake.deletes()).toEqual([]);
    const preview = previewOf(first);
    expect(preview.subject).toContain("Plakat Sommerfest.pdf");
    expect(preview.summary).toContain("Papierkorb");
    expect(preview.effects).toContainEqual({
      type: "file_delete", mode: "trash", file_id: fileId, filename: "Plakat Sommerfest.pdf", content_type: "application/pdf",
      size_bytes: 52_431, context_type: "DATASHARE", context_label: "Vereinsablage", folder_id: folderId, uploaded_at: "2026-12-01T10:00:00Z",
    });
    expect(JSON.stringify(preview)).not.toContain("secret/key");
  });

  test("soft_delete deletes once after the matching confirmation", async () => {
    const fake = service(() => file());
    const preview = previewOf(await fake.run({ operation: "soft_delete", file_id: fileId }));
    const second = await fake.run({ operation: "soft_delete", file_id: fileId, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } });
    expect(second.status).toBe("completed");
    expect(second.result).toEqual({ deleted: true, id: fileId });
    expect(fake.deletes().map((call) => [call.path, call.query ?? {}])).toEqual([[`/files/${fileId}`, {}]]);
  });

  test("a confirmation for another file is refused and deletes nothing", async () => {
    const fake = service(() => file());
    const preview = previewOf(await fake.run({ operation: "soft_delete", file_id: fileId }));
    const other = "99999999-9999-4999-8999-999999999999";
    const error = await fake.run({ operation: "soft_delete", file_id: other, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } }).catch((caught: unknown) => caught);
    expect(isConnectorError(error) && error.code).toBe("CONFIRMATION_MISMATCH");
    expect(fake.deletes()).toEqual([]);
  });

  test("a file of another club yields no preview", async () => {
    const fake = service(() => file(otherClubId));
    const error = await fake.run({ operation: "soft_delete", file_id: fileId }).catch((caught: unknown) => caught);
    expect(isConnectorError(error) && error.code).toBe("TENANT_MISMATCH");
    expect(fake.deletes()).toEqual([]);
  });

  test("soft_delete of a missing file is refused before any preview", async () => {
    const fake = service(() => { throw createConnectorError({ code: "NOT_FOUND", message: "nicht gefunden", request_id: context.request_id, retryable: false }); });
    const error = await fake.run({ operation: "soft_delete", file_id: fileId }).catch((caught: unknown) => caught);
    expect(isConnectorError(error) && error.code).toBe("NOT_FOUND");
    expect(fake.deletes()).toEqual([]);
  });

  test("hard_delete of a file in the trash still previews, with the id only", async () => {
    const fake = service(() => { throw createConnectorError({ code: "NOT_FOUND", message: "File has been deleted", request_id: context.request_id, retryable: false }); });
    const first = await fake.run({ operation: "hard_delete", file_id: fileId });
    expect(first.status).toBe("confirmation_required");
    const preview = previewOf(first);
    expect(preview.summary).toContain("endgültig");
    expect(preview.effects).toContainEqual({ type: "file_delete", mode: "permanent", file_id: fileId, filename: null });
    expect(fake.deletes()).toEqual([]);
    const second = await fake.run({ operation: "hard_delete", file_id: fileId, confirmation: { preview_id: preview.preview_id, confirmation_token: preview.confirmation_token } });
    expect(second.status).toBe("completed");
    expect(fake.deletes().map((call) => call.query)).toEqual([{ hard: "true" }]);
  });
});
