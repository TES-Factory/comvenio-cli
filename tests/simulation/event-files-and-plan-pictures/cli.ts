// The CLI and the connector without a sign-in: one order per line on stdin, one answer per line on stdout.
// - "tool": the tool sets of the connector with the real API client; with `out` the CLI then writes the pictures.
// - "upload": the --file way of the CLI (runFileUpload); the job starter carries the real executor out at once.
// Every address is local: a request to any other place is refused, the browser resolves no other host. The web app is
// a built one, read only, whose own requests go to the same event-service.
//
//   bun cli.ts <root of the comvenio-cli to be tested> <url of the event-service> <url of the played services> <built web app>
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";

import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";

type Json = Record<string, any>;
const [root, event, others, dist] = process.argv.slice(2) as [string, string, string, string];
const module = async (path: string): Promise<any> => import(pathToFileURL(join(root, path)).href);
/** What the state before the change does not have is null: the order then ends as "not offered", never as a crash. */
const maybe = async (path: string): Promise<any> => existsSync(join(root, path)) ? module(path) : null;

const { createComvenioApiClient } = await module("packages/comvenio-client/src/client.ts");
const { publicToolError } = await module("apps/mcp-server/src/public-tool-error.ts");
const { createK8ToolSets } = await module("apps/mcp-server/src/tools/event-plan/tool-sets.ts");
const { REGISTERED_EXECUTORS } = await module("apps/mcp-server/src/jobs/registered.ts");
const { executorErrorCode, jobFailureCode, jobFailureMessage } = await module("apps/mcp-server/src/jobs/failure-code.ts");
const { runFileUpload, formatFileUploadResult } = await module("src/commands/action-file-upload.ts");
const files = await maybe("src/plan-picture/files.ts");
const render = await maybe("src/plan-picture/render.ts");
const browsers = await maybe("src/plan-picture/browser.ts");

const BASE = "http://127.0.0.1:1";
let writes: Json[] = [];
let reads: string[] = [];
let token = "";
let loseAnswer = false;

const formOf = (form: FormData) => Object.fromEntries([...form.entries()].map(([key, value]) =>
  [key, typeof value === "string" ? value : { name: value.name, type: value.type, size: value.size }]));

const client = createComvenioApiClient({ gatewayBaseUrl: BASE, accessToken: () => token }, {
  fetch: async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin !== BASE) throw new Error(`refused: ${url.origin}`);
    const [, service, ...rest] = url.pathname.split("/");
    const path = `/${rest.join("/")}`;
    const answer = await fetch(`${service === "event" ? event : `${others}/${service}`}${path}${url.search}`, init);
    const method = init?.method ?? "GET";
    if (method === "GET") {
      reads.push(`${service} ${path}`);
      return answer;
    }
    writes.push({
      method, service, path, query: Object.fromEntries(url.searchParams), status: answer.status,
      body: init?.body instanceof FormData ? formOf(init.body) : init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (loseAnswer) {
      // The service has answered and stored; the answer never arrives here.
      await answer.arrayBuffer();
      throw new TypeError("The socket connection was closed unexpectedly.");
    }
    return answer;
  },
});

// --- the file store and the jobs of the connector ------------------------------------------------------------------
const UPLOAD_HOST = "https://upload.example.org";
const store = new Map<string, { bytes: Uint8Array; meta: Json; consumed: boolean }>();
const storeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const file = store.get(url.pathname.slice(1));
  if (url.origin !== UPLOAD_HOST || !file) throw new Error(`refused: ${url.origin}`);
  if (init?.method !== "PUT") return new Response(file.bytes);
  file.bytes = new Uint8Array(init.body as ArrayBuffer);
  return new Response(null, { status: 200 });
};

const executorOf = (action: string, operation: string) =>
  REGISTERED_EXECUTORS.find((entry: Json) => entry.action_id === action && entry.operation === operation);
const job_starter = {
  supports: (action: string, operation: string) => executorOf(action, operation) !== undefined,
  async start({ definition, operation, input, context }: Json) {
    const executor = executorOf(definition.action_id, operation.operation);
    if (!executor) throw new Error("not offered: no executor");
    const job_id = crypto.randomUUID();
    const metadata = (id: string) => {
      const file = [...store.values()].find((entry) => entry.meta.file_id === id);
      return file ? { ...file.meta, club_id: context.club_id, mime_type: file.meta.mime_type } : null;
    };
    try {
      const output = await executor.execute({
        record: { handle: { club_id: context.club_id } }, envelope: { input, context },
        freshActor: async () => client,
        files: {
          async consumeCleanUpload({ upload_id }: Json) {
            const file = store.get(upload_id)!;
            if (file.consumed) throw new Error("consumed twice");
            file.consumed = true;
            return { object_key: upload_id, size_bytes: file.bytes.byteLength, sha256: createHash("sha256").update(file.bytes).digest("hex") };
          },
        },
        file_metadata: { getFile: async (id: string) => metadata(id) },
        objects: { createPresignedDownload: async ({ object_key }: Json) => ({ url: `${UPLOAD_HOST}/${object_key}`, expires_at: "2099-01-01T00:00:00Z" }) },
        fetch: storeFetch, reportProgress: async () => undefined,
      });
      return { job_id, state: "succeeded", result: executor.projectResult?.(output) ?? null };
    } catch (error) {
      // The way of the queue: the stored failure text, read back for the job status.
      return { job_id, state: "failed", result: null, error_code: jobFailureCode(jobFailureMessage(executorErrorCode(error))) };
    }
  },
};
const sets = createK8ToolSets({ client, write_safety: { execute: async (_request: unknown, mutation: () => Promise<unknown>) => mutation() }, job_starter });

const SCOPES = ["event.read", "event.write", "files.import", "files.export", "files.write"];
const VERSION = "S".repeat(43);
async function call(line: Json, input: Json): Promise<Json> {
  const context = {
    request_id: crypto.randomUUID(), surface: "mcp", provider: "anthropic", subject_id: line.subject, oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    club_id: line.club, department_id: null, scopes: SCOPES, capability_version: VERSION, locale: "de-DE", timezone: "Europe/Berlin",
  };
  // Every right: the service itself has to refuse whoever has none.
  const capability_snapshot = {
    subject_id: line.subject, member_id: line.subject, club_id: line.club, department_ids: [], permissions: { manage_events: true, view_events: true },
    sources: [], capability_version: VERSION, generated_at: "2026-12-01T00:00:00.000Z", observed_at: "2026-12-01T00:00:00.000Z", expires_at: "2099-01-01T00:00:00.000Z",
  };
  try {
    return await sets[line.action.split(".")[1]].execute({ action_id: line.action, input: { club_id: line.club, ...input }, context, capability_snapshot });
  } catch (error) {
    const shown = publicToolError(context, "https://mcp.example.org", error, writes.length > 0 ? "write" : "read", line.action);
    throw Object.assign(new Error((shown.content[0] as { text: string }).text), {
      code: shown.structuredContent?.code ?? null, detail: shown.structuredContent?.detail ?? null, raw: error instanceof Error ? error.message : String(error),
    });
  }
}

// --- the web app -----------------------------------------------------------------------------------------------------
const TYPES: Record<string, string> = {
  js: "text/javascript", css: "text/css", html: "text/html", svg: "image/svg+xml", woff2: "font/woff2", png: "image/png", json: "application/json", webmanifest: "application/json",
};
let asked: string[] = [];
let planAnswers: string[] = [];
const web = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url);
    const cors = {
      "access-control-allow-origin": request.headers.get("origin") ?? "*", "access-control-allow-credentials": "true",
      "access-control-allow-headers": request.headers.get("access-control-request-headers") ?? "*",
    };
    if (url.pathname.startsWith("/api/")) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      const path = url.pathname.slice(5);
      asked.push(`${request.method} ${path}`);
      if (request.method !== "GET" || !path.startsWith("event/public/")) return Response.json({ detail: "Not authenticated" }, { status: 401, headers: cors });
      const answer = await fetch(`${event}${path.slice(5)}${url.search}`);
      const body = await answer.text();
      planAnswers.push(body);
      return new Response(body, { status: answer.status, headers: { ...cors, "content-type": "application/json" } });
    }
    const file = join(dist, url.pathname);
    const known = TYPES[url.pathname.split(".").pop()!];
    const path = url.pathname !== "/" && known && existsSync(file) ? file : join(dist, "index.html");
    const type = path === file ? known! : "text/html";
    if (!/javascript|html/u.test(type)) return new Response(readFileSync(path), { headers: { "content-type": type } });
    const local = readFileSync(path, "utf8").replace(/(https|wss):\/\/api(?:dev)?\.comvenio\.app/gu, (_all, scheme) => `${scheme === "wss" ? "ws" : "http"}://127.0.0.1:${web.port}/api`);
    return new Response(local, { headers: { "content-type": type } });
  },
});
process.env.COMVENIO_WEB_BASE = `http://127.0.0.1:${web.port}`;

/** What stands on the page the picture is taken of, words and signs apart: all of it, and on the plan alone. */
const PAGE_TEXT = `(() => {
  const lines = (part) => {
    const all = (part?.innerText ?? "").split("\\n").map((line) => line.trim()).filter(Boolean).sort();
    return { worte: all.filter((line) => /\\p{L}/u.test(line)), zeichen: all.filter((line) => !/\\p{L}/u.test(line)) };
  };
  const view = document.querySelector('[data-export-ready="1"]');
  return { page: lines(view), plan: lines(view?.querySelector(".leaflet-container")) };
})()`;
let texts: Json[] = [];
function drawing(): Json {
  let last: unknown = null;
  return {
    async open(path: string) {
      const browser = await browsers.openBrowser(path, ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"]);
      return { ...browser, page: async () => (last = await browser.page()) };
    },
    async page(browser: unknown, picture: unknown) {
      const drawn = await render.pagePicture(browser, picture);
      texts.push(await browsers.evaluate(last, PAGE_TEXT));
      return drawn;
    },
    labels: render.labelledPicture,
  };
}

async function pdfFacts(path: string): Promise<Json> {
  const pdf = await PDFDocument.load(readFileSync(path));
  const { width, height } = pdf.getPage(0).getSize();
  const pictures = pdf.context.enumerateIndirectObjects().flatMap(([, part]) => {
    if (!(part instanceof PDFRawStream) || part.dict.get(PDFName.of("Subtype")) !== PDFName.of("Image")) return [];
    return [[Number(String(part.dict.get(PDFName.of("Width")))), Number(String(part.dict.get(PDFName.of("Height"))))]];
  });
  return { pages: pdf.getPageCount(), size: [Math.round(width), Math.round(height)], pictures: [...new Set(pictures.map(String))] };
}

async function tool(line: Json): Promise<Json> {
  let preview: Json | null = null;
  let before = 0;
  let answer = await call(line, line.input);
  if (answer.status === "confirmation_required") {
    preview = answer.result.preview;
    before = writes.length;
    if (!line.confirm) return { asked: true, before, result: null };
    answer = await call(line, { ...line.input, confirmation: { preview_id: preview!.preview_id, confirmation_token: preview!.confirmation_token } });
  }
  if (!line.out) return { asked: preview !== null, before, result: answer.result };
  const prepared = files.preparePlanPicture(line.action, { out: line.out, ...(line.image ? { image: line.image } : {}) }, line.out);
  const saved = await files.savePlanPicture(prepared, { action_id: line.action, result: answer.result }, { environment: "dev", cwd: line.out }, drawing());
  const pdfs = Object.fromEntries(await Promise.all((saved.files as string[]).filter((name) => name.endsWith(".pdf")).map(async (name) => [name, await pdfFacts(join(line.out, name))])));
  return { asked: false, before, result: answer.result, files: saved.files, warning: saved.files_warning ?? null, next: saved.next_command ?? null, pdfs };
}

async function upload(line: Json): Promise<Json> {
  const uploads: UploadConnector = {
    async listTools() { return ["cv_file_upload_start_write", "cv_file_upload_complete_write", "cv_job_status_read"].map((name) => ({ name })); },
    async callTool(name, input) {
      if (/start/u.test(name)) {
        const upload_id = crypto.randomUUID();
        store.set(upload_id, { bytes: new Uint8Array(), consumed: false, meta: { ...input, upload_id, file_id: crypto.randomUUID() } });
        return { upload_id, upload_url: `${UPLOAD_HOST}/${upload_id}`, required_headers: { "content-type": input.mime_type }, expires_at: "2099-01-01T00:00:00Z" };
      }
      return { state: "clean", file_id: store.get(input.upload_id)!.meta.file_id };
    },
    callAction: async ({ input }) => call(line, input),
  };
  const result = await runFileUpload({ path: line.path, action_id: line.action, input: line.input }, {
    client: uploads, granted_scopes: SCOPES, fetch: storeFetch, sleep: async () => undefined,
  });
  return { asked: false, before: 0, result: result.result, text: formatFileUploadResult(result) };
}
type UploadConnector = { listTools(): Promise<Json[]>; callTool(name: string, input: Json): Promise<Json>; callAction(input: Json): Promise<Json> };

for await (const text of createInterface({ input: process.stdin })) {
  if (text.trim() === "") continue;
  const line = JSON.parse(text) as Json;
  token = line.token;
  loseAnswer = line.lose === true;
  writes = []; reads = []; asked = []; planAnswers = []; texts = [];
  let answer: Json;
  try {
    answer = { error: null, ...await (line.kind === "upload" ? upload(line) : tool(line)) };
  } catch (error) {
    const known = error as { code?: string; detail?: string; raw?: string; message: string };
    answer = { asked: false, before: 0, result: null, error: { code: known.code ?? null, detail: known.detail ?? null, text: [known.message, known.detail].filter(Boolean).join(" "), raw: known.raw ?? known.message } };
  }
  process.stdout.write(`${JSON.stringify({ files: [], pdfs: {}, warning: null, ...answer, writes, reads, asked_by_page: asked, plan_answers: planAnswers, page_texts: texts })}\n`);
}
web.stop(true);
process.exit(0);
