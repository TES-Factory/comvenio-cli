// A retry whose earlier call already started a job is past its last read (review 65a93b90,
// finding 1): when the answer to a successful job start is lost and the retry with the same
// key fails at its pre-read of the entry, the first job may still attach the receipt. The
// answer must not be a failed read with the advice to repeat — and no second job is queued.
// Review e2bbcc3c: only a job of this sign-in and of this input counts — a job of another
// sign-in of the same person, or one for another entry under the same key, leaves the call a
// failed read; and a 503 with a fresh key is a failed read with no job at all.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import type { CapabilitySnapshot } from "@comvenio/auth";
import type { JsonValue, RequestContext } from "@comvenio/connector-contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { domainToolName } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { MemoryFileMetadataStore } from "../src/files/memory-store.ts";
import type { MalwareScannerPort, QuarantineObjectPort } from "../src/files/types.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { JobExecutorRegistry } from "../src/jobs/executors.ts";
import { FairUseService, MemoryFairUseStore, bundledRateLimitConfig } from "../src/jobs/fair-use.ts";
import { FINANCE_RECEIPT_UPLOAD_EXECUTOR } from "../src/jobs/finance-receipt-upload-executor.ts";
import { MemoryJobInputStore } from "../src/jobs/input-store.ts";
import { MemoryJobQueue } from "../src/jobs/memory-queue.ts";
import { JobFilePlatform } from "../src/jobs/platform.ts";
import type { InternalJobRecord } from "../src/jobs/types.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";

const clubId = "0ec34e70-999a-47c4-a1b1-bdb293110fa5";
const subjectId = "c1111111-1111-4111-8111-111111111111";
// Test identifiers, not real ones.
const entryId = "c2222222-2222-4222-8222-222222222222";
const otherEntryId = "c2222222-2222-4222-8222-333333333333";
const otherGrantId = "c4444444-4444-4444-8444-555555555555";
const tool = domainToolName("cai.finance.41.receipt_upload");

const context: RequestContext = {
  request_id: "c3333333-3333-4333-8333-333333333333",
  surface: "mcp",
  provider: "anthropic",
  subject_id: subjectId,
  oauth_grant_id: "c4444444-4444-4444-8444-444444444444",
  club_id: clubId,
  department_id: null,
  scopes: ["club.read", "finance.read", "finance.write", "files.import", "files.write"],
  capability_version: "C".repeat(43),
  locale: "de-DE",
  timezone: "Europe/Berlin",
};

function snapshot(): CapabilitySnapshot {
  const now = new Date();
  return {
    subject_id: subjectId,
    member_id: "c5555555-5555-4555-8555-555555555555",
    club_id: clubId,
    department_ids: [],
    permissions: { manage_finances: true },
    sources: [],
    capability_version: "C".repeat(43),
    generated_at: now.toISOString(),
    observed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 60_000).toISOString(),
  };
}

/** Counts every job that reaches the queue. */
class CountingQueue extends MemoryJobQueue {
  enqueued = 0;
  override async enqueue(record: InternalJobRecord): Promise<InternalJobRecord> {
    this.enqueued += 1;
    return super.enqueue(record);
  }
}

const unused = (): never => { throw new Error("not used"); };
const objects: QuarantineObjectPort = {
  createPresignedUpload: unused, inspect: unused, release: unused, delete: unused, promoteClean: unused, createPresignedDownload: unused,
};
const scanner: MalwareScannerPort = { async scan() { return "clean"; } };

describe("receipt upload: a retry after a lost job start answer", () => {
  const unreadable = new Set<string>();
  const entryReads: number[] = [];
  let api: ReturnType<typeof Bun.serve>;
  const queue = new CountingQueue();
  const platform = new JobFilePlatform({
    queue,
    fair_use: new FairUseService(bundledRateLimitConfig(), new MemoryFairUseStore()),
    inputs: new MemoryJobInputStore(),
    file_metadata: new MemoryFileMetadataStore(),
    objects,
    scanner,
    registry: new JobExecutorRegistry([FINANCE_RECEIPT_UPLOAD_EXECUTOR]),
    tool_name: domainToolName,
  });

  beforeAll(() => {
    api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const url = new URL(request.url);
        const id = [entryId, otherEntryId].find((candidate) => url.pathname.endsWith(`/entries/${candidate}`));
        if (id && request.method === "GET") {
          entryReads.push(Date.now());
          if (unreadable.has(id)) return Response.json({ detail: "down" }, { status: 503 });
          return Response.json({
            id, budget_position_id: "c6666666-6666-4666-8666-666666666666", club_id: clubId,
            finance_plan_id: "c7777777-7777-4777-8777-777777777777", entry_number: 7, description: "Hallenmiete",
            revenue_cents: null, expense_cents: 12_000, booking_date: "2026-03-01", receipt_file_id: null,
            reversal_of_entry_id: null, source_type: "MANUAL", created_at: "2026-03-01T09:00:00Z",
          });
        }
        return Response.json({ detail: "unexpected" }, { status: 404 });
      },
    });
  });

  afterAll(async () => { await api?.stop(true); });

  async function call(arguments_: Record<string, JsonValue>, grantId = context.oauth_grant_id!) {
    const transportContext: StatelessTransportContext = {
      provider_request: {
        request_id: context.request_id, provider: "anthropic", client_kind: "claude", authenticated: true,
        protocol_version: null, received_at: new Date().toISOString(),
      },
      request: { ...context, oauth_grant_id: grantId },
      capability_snapshot: snapshot(),
      backend_actor_token: "backend-actor-token-0123456789",
      risk: "write",
    };
    const server = createRuntimeServer({
      environment: "development",
      api_base_url: `http://127.0.0.1:${api.port}`,
      public_origin: "https://mcpdev.comvenio.app",
      context: transportContext,
      domain_state_store: new InMemoryDomainStateStore(),
      release_scope: "full_connector_v1",
      job_files: platform,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
    try {
      return await client.callTool({ name: tool, arguments: arguments_ });
    } finally {
      await client.close();
    }
  }

  const upload = (entry: string, key: string) => ({
    input: { entry_id: entry, source_file_id: "c8888888-8888-4888-8888-888888888888", filename: "rechnung.pdf", content_type: "application/pdf", expected_size: 1_024 },
    idempotency_key: key,
  });
  const codeOf = (answer: Awaited<ReturnType<typeof call>>) => (answer.structuredContent as { code?: string } | undefined)?.code;

  test("a 503 with a fresh key is a failed read, and no job is queued (review e2bbcc3c, finding 3)", async () => {
    unreadable.add(entryId);
    try {
      const answer = await call(upload(entryId, "ca000000-0000-4000-8000-000000000001"));
      expect(answer.isError).toBe(true);
      expect(codeOf(answer)).toBe("UPSTREAM_UNAVAILABLE");
      expect(queue.enqueued).toBe(0);
    } finally {
      unreadable.delete(entryId);
    }
  });

  test("the retry's failed pre-read is no failed read with the advice to repeat, and one job stays queued", async () => {
    const arguments_ = {
      input: { entry_id: entryId, source_file_id: "c8888888-8888-4888-8888-888888888888", filename: "rechnung.pdf", content_type: "application/pdf", expected_size: 1_024 },
      idempotency_key: "c9999999-9999-4999-8999-999999999999",
    };
    // First call: the job starts; its answer is lost on the way back.
    const first = await call(arguments_);
    expect(first.isError).not.toBe(true);
    expect(queue.enqueued).toBe(1);
    // The retry with the same key cannot read the entry.
    unreadable.add(entryId);
    const retry = await call(arguments_);
    const code = (retry.structuredContent as { code?: string; state?: string } | undefined)?.code;
    if (retry.isError) expect(code).toBe("OUTCOME_UNKNOWN");
    else expect(retry.structuredContent).toMatchObject({ result: { state: "queued" } });
    expect(code).not.toBe("UPSTREAM_UNAVAILABLE");
    expect(queue.enqueued).toBe(1);
    unreadable.delete(entryId);
  });

  test("a job of another sign-in of the same person is not this call's job (review e2bbcc3c, finding 1)", async () => {
    const key = "ca000000-0000-4000-8000-000000000002";
    const started = await call(upload(entryId, key));
    expect(started.isError).not.toBe(true);
    const before = queue.enqueued;
    // The second sign-in cannot read the entry: a failed read, as without any job.
    unreadable.add(entryId);
    try {
      const unread = await call(upload(entryId, key), otherGrantId);
      expect(unread.isError).toBe(true);
      expect(codeOf(unread)).toBe("UPSTREAM_UNAVAILABLE");
    } finally {
      unreadable.delete(entryId);
    }
    // Readable, it gets no handle of the other sign-in's job either.
    const read = await call(upload(entryId, key), otherGrantId);
    expect(read.isError).toBe(true);
    expect(codeOf(read)).toBe("CONFLICT");
    expect(JSON.stringify(read)).not.toContain((started.structuredContent as { result: { job_id: string } }).result.job_id);
    expect(queue.enqueued).toBe(before);
  });

  test("a job for entry A does not make a call for entry B under the same key a write (review e2bbcc3c, finding 2)", async () => {
    const key = "ca000000-0000-4000-8000-000000000003";
    const started = await call(upload(entryId, key));
    expect(started.isError).not.toBe(true);
    const before = queue.enqueued;
    unreadable.add(otherEntryId);
    try {
      const other = await call(upload(otherEntryId, key));
      expect(other.isError).toBe(true);
      expect(codeOf(other)).toBe("UPSTREAM_UNAVAILABLE");
    } finally {
      unreadable.delete(otherEntryId);
    }
    expect(queue.enqueued).toBe(before);
  });
});
