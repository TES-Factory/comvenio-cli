import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";

import type { ComvenioApiClient, ComvenioApiRequest } from "@comvenio/comvenio-client";
import { ASYNC_JOB_RESULT_SCHEMA, type JsonValue } from "@comvenio/connector-contracts";

import { FILE_UPLOAD_ACTIONS, profileHeaderResult } from "../../../src/commands/action-file-upload.ts";
import { PROFILE_HEADER_UPLOAD_EXECUTOR } from "../src/jobs/profile-header-upload-executor.ts";
import type { JobExecutionContext } from "../src/jobs/executors.ts";
import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";
import { K7_ACTION_HANDLERS, storedDesign } from "../src/tools/identity-club-member-team-role/handlers.ts";

// Header of the own public profile over the CLI (task a9cc471d, Tom 2026-12-04).
const clubId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const sourceFileId = "33333333-3333-4333-8333-333333333333";
const uploadId = "44444444-4444-4444-8444-444444444444";
const headerFileId = "55555555-5555-4555-8555-555555555555";
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const pngSha = createHash("sha256").update(png).digest("hex");

type Handler = NonNullable<(typeof K7_ACTION_HANDLERS)["cai.profile.01.show"]>;
type Args = Parameters<Handler>;
const context = { request_id: "req-1", surface: "cli", club_id: clubId, subject_id: userId } as unknown as Args[1];

function fakeClient(answer: (request: ComvenioApiRequest) => unknown) {
  const requests: ComvenioApiRequest[] = [];
  const client = {
    request: async (request: ComvenioApiRequest) => { requests.push(request); return answer(request); },
  } as unknown as Args[2];
  return { client, requests };
}

const routes = (id: keyof typeof K7_ACTION_DEFINITIONS) =>
  K7_ACTION_DEFINITIONS[id].backend_routes.map((r) => `${r.method} ${r.service} ${r.normalized_path_template}`);

describe("cai.profile.* definitions", () => {
  test("show reads the own profile and the header image", () => {
    expect(K7_ACTION_DEFINITIONS["cai.profile.01.show"].risk_class).toBe("read");
    expect(routes("cai.profile.01.show")).toEqual(["GET user /profile/me", "GET content /avatars/user/{user_id}/header/download-url"]);
  });

  test("design is a reversible write on the design route", () => {
    expect(K7_ACTION_DEFINITIONS["cai.profile.02.design_update"].risk_class).toBe("reversible_write");
    expect(routes("cai.profile.02.design_update")).toEqual(["PUT user /profile/me/design"]);
  });

  test("header upload is a job with file scopes on the header routes", () => {
    const definition = K7_ACTION_DEFINITIONS["cai.profile.03.header_upload"];
    expect(definition.execution_gate).toBe("job");
    expect([...definition.required_scopes].sort()).toEqual(["club.write", "files.import", "files.write"]);
    expect([...PROFILE_HEADER_UPLOAD_EXECUTOR.required_scopes].sort()).toEqual([...definition.required_scopes].sort());
    expect(routes("cai.profile.03.header_upload")).toEqual([
      "POST content /avatars/user/{user_id}/header/presign-upload",
      "POST content /avatars/header/{file_id}/finalize",
    ]);
  });

  test("removing the header is confirmed", () => {
    expect(K7_ACTION_DEFINITIONS["cai.profile.04.header_remove"].confirmation).toBe("required");
    expect(routes("cai.profile.04.header_remove")).toEqual(["DELETE content /avatars/user/{user_id}/header"]);
  });

  test("the CLI knows the upload action with the 10 MB limit", () => {
    expect(FILE_UPLOAD_ACTIONS["cai.profile.03.header_upload"]?.max_bytes).toBe(10 * 1024 * 1024);
    expect(FILE_UPLOAD_ACTIONS["cai.profile.03.header_upload"]?.scopes).toEqual(["club.write", "files.import", "files.write"]);
  });
});

describe("cai.profile.* inputs", () => {
  const design = K7_ACTION_SCHEMAS["cai.profile.02.design_update"].input;
  const upload = K7_ACTION_SCHEMAS["cai.profile.03.header_upload"].input;

  test("design takes a hex colour or null and a known pattern", () => {
    expect(design.safeParse({ club_id: clubId, design: { farbe: "#336699", muster: "punkte" } }).success).toBe(true);
    expect(design.safeParse({ club_id: clubId, design: { farbe: null, muster: "keins" } }).success).toBe(true);
    expect(design.safeParse({ club_id: clubId, design: { farbe: "blau", muster: "keins" } }).success).toBe(false);
    expect(design.safeParse({ club_id: clubId, design: { farbe: null, muster: "karo" } }).success).toBe(false);
    expect(design.safeParse({ club_id: clubId, design: { farbe: null, muster: "keins" }, user_id: userId }).success).toBe(false);
  });

  test("upload takes JPEG, PNG or WebP up to 10 MB", () => {
    const base = { club_id: clubId, source_file_id: sourceFileId, filename: "titel.png", content_type: "image/png", expected_size: 1000 };
    expect(upload.safeParse(base).success).toBe(true);
    expect(upload.safeParse({ ...base, content_type: "image/gif" }).success).toBe(false);
    expect(upload.safeParse({ ...base, expected_size: 10 * 1024 * 1024 + 1 }).success).toBe(false);
  });
});

describe("cai.profile.* handlers", () => {
  test("show returns design and header image of the signed-in person", async () => {
    const { client, requests } = fakeClient((r) =>
      r.service === "user"
        ? { user_id: userId, profile_data: { interests: [], design: { farbe: "#336699", muster: "punkte" } } }
        : { url: "https://s3.test/header.png", expires_in: 600 });
    const out = await K7_ACTION_HANDLERS["cai.profile.01.show"]!({ club_id: clubId } as Args[0], context, client);
    expect(requests.map((r) => `${r.method} ${r.service} ${r.path}`)).toEqual([
      "GET user /profile/me",
      `GET content /avatars/user/${userId}/header/download-url`,
    ]);
    expect(out).toEqual({ user_id: userId, design: { farbe: "#336699", muster: "punkte" }, header_image: { url: "https://s3.test/header.png", expires_in: 600 } });
    expect(K7_ACTION_SCHEMAS["cai.profile.01.show"].output.safeParse(out).success).toBe(true);
  });

  test("show without header image and without design answers null, not an error", async () => {
    const { client } = fakeClient((r) => {
      if (r.service === "content") throw Object.assign(new Error("not found"), { code: "NOT_FOUND" });
      return { user_id: userId, profile_data: null };
    });
    const out = await K7_ACTION_HANDLERS["cai.profile.01.show"]!({ club_id: clubId } as Args[0], context, client);
    expect(out).toEqual({ user_id: userId, design: null, header_image: null });
  });

  test("design puts exactly colour and pattern on the design route", async () => {
    const { client, requests } = fakeClient(() => ({ profile_data: { design: { farbe: null, muster: "keins" } } }));
    const input = K7_ACTION_SCHEMAS["cai.profile.02.design_update"].input.parse({ club_id: clubId, design: { farbe: null, muster: "keins" } }) as Args[0];
    const out = await K7_ACTION_HANDLERS["cai.profile.02.design_update"]!(input, context, client);
    expect(requests[0]).toMatchObject({ method: "PUT", service: "user", path: "/profile/me/design", body: { farbe: null, muster: "keins" } });
    expect(out).toEqual({ user_id: userId, design: { farbe: null, muster: "keins" } });
  });

  test("remove deletes the header of the signed-in person only", async () => {
    const { client, requests } = fakeClient(() => ({ removed: 1 }));
    await K7_ACTION_HANDLERS["cai.profile.04.header_remove"]!({ club_id: clubId } as Args[0], context, client);
    expect(requests[0]).toMatchObject({ method: "DELETE", service: "content", path: `/avatars/user/${userId}/header` });
  });

  test("without a person in the sign-in nothing is called", async () => {
    const { client, requests } = fakeClient(() => ({}));
    await expect(K7_ACTION_HANDLERS["cai.profile.04.header_remove"]!({ club_id: clubId } as Args[0], { ...context, subject_id: null } as Args[1], client)).rejects.toThrow();
    expect(requests).toHaveLength(0);
  });

  test("an unreadable stored design counts as default pattern or none", () => {
    expect(storedDesign(null)).toBeNull();
    expect(storedDesign({ design: "rot" })).toBeNull();
    expect(storedDesign({ design: { farbe: "kaputt", muster: "karo" } })).toEqual({ farbe: null, muster: "streifen" });
  });
});

function harness(options: { subject?: string | null; mime?: string; size?: number; putStatus?: number } = {}) {
  const calls: ComvenioApiRequest[] = [];
  const puts: string[] = [];
  const redirects: Array<RequestInit["redirect"]> = [];
  let consumed = 0;
  const client: ComvenioApiClient = {
    timeout_ms: 15000,
    async request<T extends JsonValue>(request: ComvenioApiRequest): Promise<T> {
      calls.push(request);
      if (request.path === `/avatars/user/${userId}/header/presign-upload`) {
        return { file_id: headerFileId, upload_url: "https://s3.test/put/header", headers: { "Content-Type": "image/png" } } as unknown as T;
      }
      if (request.path === `/avatars/header/${headerFileId}/finalize`) return { ok: true, size_bytes: png.byteLength } as unknown as T;
      throw new Error(`unexpected ${request.method} ${request.path}`);
    },
  };
  const subject = options.subject === undefined ? userId : options.subject;
  const job = {
    record: { handle: { club_id: clubId, subject_id: userId } },
    envelope: {
      input: { club_id: clubId, source_file_id: sourceFileId, filename: "titel.png", content_type: "image/png", expected_size: png.byteLength },
      context: { request_id: "req-1", club_id: clubId, subject_id: subject },
    },
    async freshActor() { return client; },
    files: {
      async consumeCleanUpload() {
        consumed += 1;
        return { object_key: "mcp-clean/x", size_bytes: png.byteLength, sha256: pngSha };
      },
    },
    file_metadata: {
      async getFile() {
        return { upload_id: uploadId, club_id: clubId, mime_type: options.mime ?? "image/png", size_bytes: options.size ?? png.byteLength };
      },
    },
    objects: { async createPresignedDownload() { return { url: "https://quarantine.test/get/x", expires_at: "2026-12-05T00:00:00Z" }; } },
    fetch: async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push(url);
        redirects.push(init.redirect);
        return new Response(null, { status: options.putStatus ?? 200 });
      }
      return new Response(png, { status: 200 });
    },
    async reportProgress() {},
  } as unknown as JobExecutionContext;
  return { job, calls, puts, redirects, consumed: () => consumed };
}

describe("cai.profile.03.header_upload job", () => {
  test("presigns on the own header route, uploads the clean bytes and finalizes", async () => {
    const h = harness();
    const output = await PROFILE_HEADER_UPLOAD_EXECUTOR.execute(h.job);
    expect(h.consumed()).toBe(1);
    expect(h.calls.map((c) => `${c.method} ${c.service} ${c.path}`)).toEqual([
      `POST content /avatars/user/${userId}/header/presign-upload`,
      `POST content /avatars/header/${headerFileId}/finalize`,
    ]);
    expect(h.calls[0]!.body).toEqual({ filename: "titel.png", content_type: "image/png" });
    expect(h.puts).toEqual(["https://s3.test/put/header"]);
    expect(h.redirects).toEqual(["manual"]);
    const result = PROFILE_HEADER_UPLOAD_EXECUTOR.projectResult!(output);
    expect(result).toEqual({ kind: "profile_header", file_id: headerFileId, size_bytes: png.byteLength });
    expect(ASYNC_JOB_RESULT_SCHEMA.safeParse(result).success).toBe(true);
    expect(profileHeaderResult({ result }) as unknown).toEqual(result);
  });

  test("a redirected PUT is no success: nothing is finalized (Gegenlesen 17f8052e, 1)", async () => {
    for (const status of [307, 308]) {
      const h = harness({ putStatus: status });
      await expect(PROFILE_HEADER_UPLOAD_EXECUTOR.execute(h.job)).rejects.toBeDefined();
      expect(h.puts).toEqual(["https://s3.test/put/header"]);
      expect(h.calls.some((c) => c.path.endsWith("/finalize"))).toBe(false);
    }
  });

  test("refuses a job without the signed-in person before consuming the file", async () => {
    const h = harness({ subject: null });
    await expect(PROFILE_HEADER_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "TENANT_MISMATCH" });
    expect(h.consumed()).toBe(0);
  });

  test("refuses a file whose type does not match before consuming it", async () => {
    const h = harness({ mime: "image/jpeg" });
    await expect(PROFILE_HEADER_UPLOAD_EXECUTOR.execute(h.job)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(h.consumed()).toBe(0);
  });
});
