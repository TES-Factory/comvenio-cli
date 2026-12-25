// cai.event.22 asset_upload: title picture and flyer of an event from a local file, over the route of the
// design studio (event-service POST /events/{event_id}/design/assets/upload).
import { createHash } from "node:crypto";
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { ASYNC_JOB_RESULT_SCHEMA, type JsonValue } from "@comvenio/connector-contracts";

import {
  FILE_UPLOAD_ACTIONS,
  assertFileUploadOperation,
  eventAssetResult,
  formatFileUploadResult,
  runFileUpload,
} from "../../../src/commands/action-file-upload.ts";
import { EVENT_ASSET_UPLOAD_EXECUTOR } from "../src/jobs/event-asset-upload-executor.ts";
import type { JobExecutionContext } from "../src/jobs/executors.ts";
import { REGISTERED_EXECUTORS } from "../src/jobs/registered.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";

const ACTION = "cai.event.22.design_theme_and_asset_workflows" as const;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "99999999-9999-4999-8999-999999999999";
const event = "22222222-2222-4222-8222-222222222222";
const sourceFile = "33333333-3333-4333-8333-333333333333";
const uploadId = "44444444-4444-4444-8444-444444444444";
const storedFile = "55555555-5555-4555-8555-555555555555";
const olderFile = "66666666-6666-4666-8666-666666666666";
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const input = {
  club_id: club, operation: "asset_upload", event_id: event, asset_type: "TITLE_PICTURE",
  source_file_id: sourceFile, filename: "titel.png", content_type: "image/png", expected_size: png.byteLength,
};

function harness(options: { eventClub?: string; purpose?: string; fileClub?: string; size?: number; links?: unknown; answer?: Record<string, unknown> } = {}) {
  const calls: ComvenioApiRequest[] = [];
  let consumed = 0;
  let actors = 0;
  const client: ComvenioApiClient = {
    timeout_ms: 15_000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(request);
      if (request.path === `/events/${event}`) return { id: event, club_id: options.eventClub ?? club } as unknown as T;
      if (request.path === `/events/${event}/design/assets/upload`) {
        return { id: uploadId, event_id: event, asset_type: "TITLE_PICTURE", file_id: storedFile, ...options.answer } as unknown as T;
      }
      if (request.path === `/events/${event}/attachments`) {
        if (options.links instanceof Error) throw options.links;
        return (options.links ?? [{ attachment_id: storedFile, attachment_type: "title_picture" }]) as unknown as T;
      }
      throw new Error(`unexpected ${request.method} ${request.path}`);
    },
  };
  const job = {
    record: { handle: { club_id: club } },
    envelope: { input, context: { request_id: "req-1", club_id: club, subject_id: otherClub } },
    async freshActor() { actors += 1; return client; },
    files: { async consumeCleanUpload() { consumed += 1; return { object_key: "mcp-clean/x", size_bytes: png.byteLength, sha256: createHash("sha256").update(png).digest("hex") }; } },
    file_metadata: { async getFile() { return { upload_id: uploadId, club_id: options.fileClub ?? club, purpose: options.purpose ?? "event_asset", mime_type: "image/png", size_bytes: options.size ?? png.byteLength }; } },
    objects: { async createPresignedDownload() { return { url: "https://quarantine.test/get/x", expires_at: "2027-06-18T20:05:00Z" }; } },
    fetch: async () => new Response(png, { status: 200 }),
    async reportProgress() {},
  } as unknown as JobExecutionContext;
  return { job, calls, consumed: () => consumed, actors: () => actors };
}

describe("cai.event.22 asset_upload: definition and input", () => {
  test("a job on the design studio's route, bound to the event of the club, that the connector offers", () => {
    const operation = K8_ACTION_DEFINITIONS[ACTION].operations.asset_upload!;
    expect(operation.execution_gate).toBe("job");
    expect(operation.risk_class).toBe("reversible_write");
    expect(operation.permission_policy).toEqual(K8_ACTION_DEFINITIONS[ACTION].operations.theme_set!.permission_policy);
    expect(operation.backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template}`)).toEqual([
      "GET event /events/{event_id}", "POST event /events/{event_id}/design/assets/upload", "GET event /events/{event_id}/attachments",
    ]);
    expect(REGISTERED_EXECUTORS.some((e) => e.action_id === ACTION && e.operation === "asset_upload")).toBe(true);
    expect([...EVENT_ASSET_UPLOAD_EXECUTOR.required_scopes].sort()).toEqual([...operation.required_scopes].sort());
    expect([...FILE_UPLOAD_ACTIONS[ACTION]!.scopes].sort()).toEqual([...operation.required_scopes].sort());
  });

  test("images up to 10 MB, a PDF only as flyer, no file id of the club storage", () => {
    const schema = K8_ACTION_SCHEMAS[ACTION].input;
    expect(schema.safeParse(input).success).toBe(true);
    expect(schema.safeParse({ ...input, asset_type: "FLYER", content_type: "application/pdf" }).success).toBe(true);
    expect(schema.safeParse({ ...input, content_type: "application/pdf" }).success).toBe(false);
    expect(schema.safeParse({ ...input, content_type: "image/svg+xml" }).success).toBe(false);
    expect(schema.safeParse({ ...input, expected_size: 10 * 1024 * 1024 + 1 }).success).toBe(false);
    expect(schema.safeParse({ club_id: club, operation: "asset_upload", event_id: event, asset_type: "FLYER", file_id: olderFile }).success).toBe(false);
  });
});

describe("cai.event.22 asset_upload: job", () => {
  test("reads the event, consumes the file once, uploads it and reads the link back", async () => {
    const h = harness();
    const output = await EVENT_ASSET_UPLOAD_EXECUTOR.execute(h.job);
    expect(h.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `GET /events/${event}`, `POST /events/${event}/design/assets/upload`, `GET /events/${event}/attachments`,
    ]);
    expect(h.consumed()).toBe(1);
    expect(h.actors()).toBe(4);
    const upload = h.calls[1]!;
    expect(upload.redirect).toBe("manual");
    expect(upload.form!.get("asset_type")).toBe("TITLE_PICTURE");
    expect((upload.form!.get("file") as File).name).toBe("titel.png");
    expect((upload.form!.get("file") as File).type).toBe("image/png");
    expect(h.calls[2]!.query).toEqual({ attachment_type: "title_picture" });
    const result = EVENT_ASSET_UPLOAD_EXECUTOR.projectResult!(output);
    expect(result).toEqual({ kind: "event_asset", event_id: event, asset_type: "TITLE_PICTURE", file_id: storedFile, size_bytes: png.byteLength, attached: true, other_files: 0 });
    expect(ASYNC_JOB_RESULT_SCHEMA.safeParse(result).success).toBe(true);
    expect(eventAssetResult({ result }) as unknown).toEqual(result);
  });

  test("a link the service lost and older files are reported, not hidden", async () => {
    const lost = await EVENT_ASSET_UPLOAD_EXECUTOR.execute(harness({ links: [{ attachment_id: olderFile, attachment_type: "title_picture" }] }).job);
    expect(lost).toMatchObject({ attached: false, other_files: 1 });
    const unread = await EVENT_ASSET_UPLOAD_EXECUTOR.execute(harness({ links: new Error("503") }).job);
    expect(unread).toMatchObject({ file_id: storedFile, attached: null, other_files: null });
  });

  test("another club's event or file, another purpose or size consume nothing", async () => {
    for (const [options, expected] of [
      [{ eventClub: otherClub }, { detail: "event_not_in_club" }],
      [{ fileClub: otherClub }, { code: "TENANT_MISMATCH" }],
      [{ purpose: "finance_receipt" }, { code: "CONFLICT" }],
      [{ size: 12 }, { code: "VALIDATION_FAILED" }],
    ] as const) {
      const h = harness(options);
      await expect(EVENT_ASSET_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject(expected);
      expect(h.consumed()).toBe(0);
      expect(h.calls.every((c) => c.method === "GET")).toBe(true);
    }
  });

  test("an answer for another event or type is no success", async () => {
    for (const answer of [{ event_id: olderFile }, { asset_type: "FLYER" }, { file_id: null }]) {
      await expect(EVENT_ASSET_UPLOAD_EXECUTOR.execute(harness({ answer }).job)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    }
  });
});

describe("cai.event.22 asset_upload: --file in the CLI", () => {
  const directory = mkdtempSync(join(tmpdir(), "comvenio-event-asset-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  const local = (name: string, size = 4) => { const path = join(directory, name); writeFileSync(path, new Uint8Array(size)); return path; };
  const called: string[] = [];
  const refuse = (path: string, fields: Record<string, unknown>) => runFileUpload({ path, action_id: ACTION, input: { event_id: event, ...fields } }, {
    client: {
      async listTools() { called.push("list"); return []; },
      async callTool(name: string) { called.push(name); return {}; },
      async callAction() { called.push("action"); return {}; },
    },
    granted_scopes: ["event.write", "files.import", "files.write"],
  });

  test("only the operation asset_upload takes a file", async () => {
    expect(() => assertFileUploadOperation(ACTION, { operation: "theme_set" })).toThrow('"operation":"asset_upload"');
    expect(() => assertFileUploadOperation(ACTION, { operation: "asset_upload" })).not.toThrow();
    expect(() => assertFileUploadOperation("cai.data.06.upload", {})).not.toThrow();
    await expect(refuse(local("a.png"), { operation: "asset_delete" })).rejects.toThrow("asset_upload");
  });

  test("a wrong type or a file over 10 MB stops before any call", async () => {
    await expect(refuse(local("plan.pdf"), { operation: "asset_upload", asset_type: "TITLE_PICTURE" })).rejects.toThrow("Titelbild ist ein Bild");
    await expect(refuse(local("text.txt"), { operation: "asset_upload", asset_type: "FLYER" })).rejects.toThrow("Flyer ist ein Bild");
    await expect(refuse(local("gross.png", 10 * 1024 * 1024 + 1), { operation: "asset_upload", asset_type: "TITLE_PICTURE" })).rejects.toThrow("10 MB");
    expect(called).toEqual([]);
  });

  test("the answer names what the event page shows", () => {
    const text = (extra: Record<string, unknown>) => formatFileUploadResult({
      action_id: ACTION, file: { filename: "titel.png" }, job: {}, idempotency_key: "k",
      result: { kind: "event_asset", asset_type: "TITLE_PICTURE", file_id: storedFile, attached: true, other_files: 0, ...extra },
    });
    expect(text({})).toContain(`Titelbild hochgeladen: Datei-ID ${storedFile}`);
    expect(text({})).not.toContain("Achtung");
    expect(text({ other_files: 2 })).toContain("noch 2 ältere Dateien");
    expect(text({ attached: false })).toContain("nicht mit dem Event verknüpft");
    expect(text({ attached: null, other_files: null })).toContain("nicht lesbar");
  });
});
