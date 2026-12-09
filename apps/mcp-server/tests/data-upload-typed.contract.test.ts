// Contract event-seite-geruest v4 § 5 (stage 3, party comvenio-cli): typed files of the club
// storage. The content-service's presign-upload takes text/vtt and the theme and card template
// types (content-service files.py ALLOWED_CONTENT_TYPES). cai.data.06.upload takes `typ`
// (thema, kartenvorlage, untertitel): the connector file is the plain carrier (JSON, text), the
// file in the club storage gets the typed content type. The content is checked before it is
// stored: a JSON object, or WebVTT; limits as the club storage reads them.
import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import type { JsonValue } from "@comvenio/connector-contracts";

import { DATA_UPLOAD_EXECUTOR } from "../src/jobs/data-upload-executor.ts";
import type { JobExecutionContext } from "../src/jobs/executors.ts";
import { extensionMatches } from "../src/files/object-inspection.ts";
import { K12_ACTION_SCHEMAS } from "../src/tools/content-homepage-news-data/schemas.ts";

const clubId = "11111111-1111-4111-8111-111111111111";
const sourceFileId = "22222222-2222-4222-8222-222222222222";
const uploadId = "33333333-3333-4333-8333-333333333333";
const storedId = "44444444-4444-4444-8444-444444444444";
const schema = K12_ACTION_SCHEMAS["cai.data.06.upload"].input;
const encode = (text: string) => new TextEncoder().encode(text);
const THEMA = encode(JSON.stringify({ fassung: 1, farben: { primary: "#b3122e" }, css: ".x{color:red}" }));
const VTT = encode("WEBVTT\n\n00:00.000 --> 00:02.000\nFestzug\n");

const input = (bytes: Uint8Array, overrides: Record<string, unknown> = {}) => ({
  club_id: clubId, source_file_id: sourceFileId, filename: "thema.json", content_type: "application/json",
  expected_size: bytes.byteLength, context_type: "club", visibility: "public", typ: "thema", ...overrides,
});

function harness(bytes: Uint8Array, jobInput: Record<string, unknown>, mime = String(jobInput.content_type)) {
  const calls: ComvenioApiRequest[] = [];
  const puts: Array<{ url: string; headers: Record<string, string> }> = [];
  const sha = createHash("sha256").update(bytes).digest("hex");
  const client: ComvenioApiClient = {
    timeout_ms: 15000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(request);
      if (request.path === "/files/presign-upload") return { file_id: storedId, upload_url: "https://storage.test/put", headers: {} } as unknown as T;
      if (request.path === `/files/${storedId}/finalize`) return { ok: true, size_bytes: bytes.byteLength } as unknown as T;
      throw new Error(`unexpected ${request.method} ${request.path}`);
    },
  };
  let consumed = 0;
  const job = {
    record: { handle: { club_id: clubId } },
    envelope: { input: jobInput, context: { request_id: "req-1", club_id: clubId } },
    async freshActor() { return client; },
    files: { async consumeCleanUpload() { consumed += 1; return { object_key: "mcp-clean/x", size_bytes: bytes.byteLength, sha256: sha }; } },
    file_metadata: { async getFile() { return { upload_id: uploadId, club_id: clubId, mime_type: mime, size_bytes: bytes.byteLength }; } },
    objects: { async createPresignedDownload() { return { url: "https://quarantine.test/get/x", expires_at: "2026-12-10T00:00:00Z" }; } },
    fetch: async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push({ url, headers: init.headers as Record<string, string> });
        return new Response(null, { status: 200 });
      }
      return new Response(bytes, { status: 200 });
    },
    async reportProgress() {},
  } as unknown as JobExecutionContext;
  return { job, calls, puts, consumed: () => consumed };
}

describe("cai.data.06.upload with typ (v4 § 5)", () => {
  test("typ needs its carrier: JSON for thema and kartenvorlage, text for untertitel", () => {
    expect(schema.safeParse(input(THEMA)).success).toBe(true);
    expect(schema.safeParse(input(THEMA, { typ: "kartenvorlage", filename: "karte.json" })).success).toBe(true);
    expect(schema.safeParse(input(VTT, { typ: "untertitel", filename: "festzug.vtt", content_type: "text/plain" })).success).toBe(true);
    expect(schema.safeParse(input(VTT, { typ: "untertitel", filename: "festzug.json" })).success).toBe(false);
    expect(schema.safeParse(input(THEMA, { content_type: "text/plain", filename: "thema.txt" })).success).toBe(false);
    expect(schema.safeParse(input(THEMA, { typ: "bild" })).success).toBe(false);
    // Without typ nothing changes.
    const { typ: _typ, ...plain } = input(THEMA);
    expect(schema.safeParse(plain).success).toBe(true);
  });
  test("the limits of the club storage before anything is consumed", () => {
    expect(schema.safeParse(input(THEMA, { expected_size: 256 * 1024 })).success).toBe(true);
    expect(schema.safeParse(input(THEMA, { expected_size: 256 * 1024 + 1 })).success).toBe(false);
    expect(schema.safeParse(input(THEMA, { typ: "kartenvorlage", expected_size: 64 * 1024 })).success).toBe(true);
    expect(schema.safeParse(input(THEMA, { typ: "kartenvorlage", expected_size: 64 * 1024 + 1 })).success).toBe(false);
    expect(schema.safeParse(input(VTT, { typ: "untertitel", filename: "a.vtt", content_type: "text/plain", expected_size: 512 * 1024 + 1 })).success).toBe(false);
  });
  test("a .vtt file is a text upload", () => {
    expect(extensionMatches("festzug.vtt", "text/plain")).toBe(true);
  });
  test("the theme is stored with its own content type", async () => {
    const jobInput = input(THEMA);
    const { job, calls, puts } = harness(THEMA, jobInput);
    const result = await DATA_UPLOAD_EXECUTOR.execute(job) as Record<string, unknown>;
    const presign = calls.find((call) => call.path === "/files/presign-upload")!;
    expect((presign.body as Record<string, unknown>).content_type).toBe("application/vnd.comvenio.thema+json");
    expect(puts[0]!.headers["Content-Type"]).toBe("application/vnd.comvenio.thema+json");
    expect(result.content_type).toBe("application/vnd.comvenio.thema+json");
  });
  test("subtitles and card templates alike", async () => {
    const vtt = harness(VTT, input(VTT, { typ: "untertitel", filename: "festzug.vtt", content_type: "text/plain" }));
    expect(((await DATA_UPLOAD_EXECUTOR.execute(vtt.job)) as Record<string, unknown>).content_type).toBe("text/vtt");
    const karte = harness(THEMA, input(THEMA, { typ: "kartenvorlage", filename: "karte.json" }));
    expect(((await DATA_UPLOAD_EXECUTOR.execute(karte.job)) as Record<string, unknown>).content_type).toBe("application/vnd.comvenio.kartenvorlage+json");
  });
  test("content that is no JSON object or no WebVTT is refused before presign", async () => {
    const list = encode("[1,2]");
    const notObject = harness(list, input(list));
    await expect(DATA_UPLOAD_EXECUTOR.execute(notObject.job)).rejects.toThrow();
    expect(notObject.calls.some((call) => call.path === "/files/presign-upload")).toBe(false);
    const text = encode("Kein Untertitel\n");
    const notVtt = harness(text, input(text, { typ: "untertitel", filename: "a.vtt", content_type: "text/plain" }));
    await expect(DATA_UPLOAD_EXECUTOR.execute(notVtt.job)).rejects.toThrow();
    expect(notVtt.calls.some((call) => call.path === "/files/presign-upload")).toBe(false);
    // A BOM before WEBVTT is allowed (content-service pruefe_untertitel).
    const bom = encode("﻿WEBVTT\n");
    const withBom = harness(bom, input(bom, { typ: "untertitel", filename: "a.vtt", content_type: "text/plain" }));
    expect(((await DATA_UPLOAD_EXECUTOR.execute(withBom.job)) as Record<string, unknown>).content_type).toBe("text/vtt");
  });
});
