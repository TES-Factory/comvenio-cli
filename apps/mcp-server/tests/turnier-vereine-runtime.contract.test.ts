import { afterEach, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { RequestContext } from "@comvenio/connector-contracts";

import recorded from "./fixtures/tournament-clubs.json" with { type: "json" };
import recordedWay from "./fixtures/tournament-way.json" with { type: "json" };
import { availableIn, domainToolName, writesNothing } from "../src/domain-runtime.ts";
import { InMemoryDomainStateStore } from "../src/domain-state-store.ts";
import { DEVELOPMENT_ONLY_ACTION_IDS } from "../src/development-only.ts";
import type { StatelessTransportContext } from "../src/http/types.ts";
import { createRuntimeServer } from "../src/runtime-tools.ts";
import { clubs, guest } from "../src/tools/meeting-tournament/clubs.ts";

// The two club actions through the whole runtime: the person reads the sentence of the preview, not a generic one, and
// the answer of the service reaches them. fetch is stubbed; nothing leaves this process.

const HOST = "00000000-0000-4000-8000-00000000c001", GUEST = "00000000-0000-4000-8000-00000000c002";
const CUP = "00000000-0000-4000-8000-000000000003", LIONS = "00000000-0000-4000-8000-000000000017";
const subject = "a5a5a5a5-1111-4111-8111-111111111111", member = "a5a5a5a5-3333-4333-8333-333333333333";
const answers = { ...recorded, presets: recordedWay.exchanges[0] } as unknown as Record<string, { method: string; path: string; status: number; body: Record<string, unknown> }>;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Answer = { isError?: boolean; content: { text: string }[]; structuredContent: Record<string, any>; _meta?: Record<string, any> };
type Call = (action: string, args: Record<string, unknown>) => Promise<Answer>;
/** `confirm` runs what the person read in the preview, as the client does it. */
async function runtime(club_id: string, run: (call: Call, confirm: (preview: Answer) => Promise<Answer>) => Promise<void>) {
  const request: RequestContext = {
    request_id: "a5a5a5a5-4444-4444-8444-444444444444", subject_id: subject, club_id, department_id: null, oauth_grant_id: "a5a5a5a5-5555-4555-8555-555555555555",
    scopes: ["club.read", "club.write", "event.read", "event.write"], provider: null, surface: "cli", capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  };
  const now = new Date();
  const context: StatelessTransportContext = {
    provider_request: { request_id: request.request_id, provider: "openai", client_kind: "chatgpt", authenticated: true, protocol_version: null, received_at: now.toISOString() },
    request, backend_actor_token: "backend-actor-token-0123456789", risk: "write",
    capability_snapshot: { subject_id: subject, member_id: member, club_id, department_ids: [], permissions: { manage_tournaments: true, manage_teams: true }, sources: [], capability_version: "C".repeat(43),
      generated_at: now.toISOString(), observed_at: now.toISOString(), expires_at: new Date(now.getTime() + 60_000).toISOString() },
  };
  const store = new InMemoryDomainStateStore();
  const server = createRuntimeServer({
    // A DEV-only action runs only against the fixed DEV addresses.
    environment: "development", api_base_url: "https://apidev.comvenio.app", auth_base_url: "https://apidev.comvenio.app/auth", public_origin: "https://mcpdev.comvenio.app",
    context, domain_state_store: store, release_scope: "full_connector_v1",
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await client.connect(clientTransport);
  try {
    const tool = async (name: string, args: Record<string, unknown>) => await client.callTool({ name, arguments: args }) as unknown as Answer;
    await run((action, args) => tool(domainToolName(action), args), (preview) => {
      const { preview_id, confirmation_token, idempotency_key } = preview._meta!["comvenio/confirmation"];
      return tool("action_confirm", { preview_id, confirmation_token, idempotency_key });
    });
  } finally {
    await client.close();
    await store.close();
  }
}
/** Answers by recording; a request without one fails the test. */
function serve(names: string[], change: Record<string, Record<string, unknown>> = {}) {
  const sent: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = new URL(url instanceof Request ? url.url : String(url));
    const method = init?.method ?? "GET";
    sent.push(`${method} ${target.pathname.replace(/^\/[a-z]+/u, "")}`);
    const name = names.find((entry) => answers[entry]!.method === method && target.pathname.endsWith(answers[entry]!.path));
    if (!name) throw new Error(`no recording: ${method} ${target.pathname}`);
    return Response.json({ ...answers[name]!.body, ...change[name] }, { status: answers[name]!.status });
  }) as unknown as typeof fetch;
  return sent;
}

/** Answers by rule; "drop" is a request whose answer never arrives. */
function answering(rule: (method: string, path: string, body: Record<string, any> | null) => { status: number; body: unknown } | "drop") {
  const sent: { method: string; body: Record<string, any> | null }[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET", body = init?.body ? JSON.parse(String(init.body)) as Record<string, any> : null;
    if (method !== "GET") sent.push({ method, body });
    const answer = rule(method, new URL(url instanceof Request ? url.url : String(url)).pathname, body);
    if (answer === "drop") throw new TypeError("fetch failed");
    return Response.json(answer.body, { status: answer.status });
  }) as unknown as typeof fetch;
  return sent;
}

// Both orders the preview tries out with dry_run: one of the host, one of a guest club.
const TRIED = [
  [clubs, HOST, "add_team", "add_team_dry_run"],
  [guest, GUEST, "report", "report_dry_run"],
] as const;
for (const [action, club_id, operation, dry] of TRIED) {
  describe(`${operation}: tried out in the preview, then ordered`, () => {
    const { dry_run: _dry, club_id: _club, ...order } = (answers[dry] as unknown as { request: Record<string, unknown> }).request;
    const input = { operation, tournament_id: CUP, ...JSON.parse(JSON.stringify(order).replace('"notice":3', '"notice":1')) };
    const run = async (real: { status: number; body: unknown } | "drop", tried: { status: number; body: unknown } | "drop" = answers[dry]!) => {
      const sent = answering((method, path, body) => method === "POST" ? body!.dry_run ? tried : real
        : path.endsWith("/guest") ? answers.guest_show! : { status: 200, body: { id: CUP, title: "Sommercup" } });
      const idempotency_key = crypto.randomUUID();
      const said: string[] = [];
      // Twice the same order with the same key: a held key lets no second one out.
      await runtime(club_id, async (call, confirm) => {
        for (let turn = 0; turn < 2; turn++) {
          const first = await call(action, { input, idempotency_key });
          said.push((first.isError ? first : await confirm(first)).structuredContent.code);
        }
      });
      return { said, orders: sent.filter((entry) => !entry.body!.dry_run).length };
    };

    test("a refusal after the confirmation wrote nothing: it is said, and the key is free again", async () => {
      for (const [status, detail, code] of [[409, "request_key_reused", "CONFLICT"], [429, "too_many_requests", "RATE_LIMITED"], [503, "service_unavailable", "CONFLICT"]] as const) {
        expect(await run({ status, body: { detail } })).toEqual({ said: [code, code], orders: 2 });
      }
    });

    test("an order without an answer stays unclear and keeps its key", async () => {
      for (const lost of ["drop", { status: 502, body: { detail: "bad gateway" } }] as const) {
        expect(await run(lost)).toEqual({ said: ["OUTCOME_UNKNOWN", "CONFLICT"], orders: 1 });
      }
    });

    test("a try without an answer is a failed read, never an unclear write", async () => {
      const { said, orders } = await run("drop", "drop");
      expect(said).toEqual(["UPSTREAM_UNAVAILABLE", "UPSTREAM_UNAVAILABLE"]);
      expect(orders).toBe(0);
    });
  });
}

test("only a new team tried out with dry_run for the bound club writes nothing", () => {
  const context = { club_id: HOST } as RequestContext;
  const free = { method: "POST" as const, service: "tournament", context, writes_nothing: true as const, redirect: "manual" as const };
  const host = { ...free, path: `/v2/tournaments/${CUP}/clubs/teams`, query: { club_id: HOST, view: "management" }, body: { club: { name: "SV Test" }, dry_run: true } };
  const own = { ...free, path: `/v2/tournaments/${CUP}/guest/teams`, body: { club_id: HOST, dry_run: true } };
  for (const trial of [host, own]) {
    expect(writesNothing(trial)).toBe(true);
    for (const other of [
      { ...trial, body: { ...trial.body, dry_run: false } }, { ...trial, body: { ...trial.body, dry_run: "true" } }, { ...trial, body: undefined },
      { ...trial, method: "PUT" as const }, { ...trial, service: "finance" }, { ...trial, redirect: undefined }, { ...trial, writes_nothing: undefined },
      { ...trial, context: { club_id: GUEST } as RequestContext }, { ...trial, query: { a: "1" } }, { ...trial, path: `${trial.path}/x` },
      { ...trial, path: `/v2/tournaments/${CUP}/clubs/invitations` }, { ...trial, path: `/v2/club-teams/${CUP}/confirm` },
    ]) expect(writesNothing(other)).toBe(false);
  }
  expect(writesNothing({ ...host, query: { ...host.query, club_id: GUEST } })).toBe(false);
  expect(writesNothing({ ...own, body: { ...own.body, club_id: GUEST } })).toBe(false);
});

describe("clubs and teams through the runtime", () => {
  test("confirming a team: the person reads who hears of it and what becomes public, then one write", async () => {
    const sent = serve(["team", "confirm"]);
    await runtime(HOST, async (call) => {
      const input = { operation: "confirm", team_id: LIONS, expected_version: 1 };
      const first = await call(clubs, { input, idempotency_key: "a5a5a5a5-6666-4666-8666-666666666666" });
      expect(first.isError).not.toBe(true);
      expect(first.structuredContent.data.preview.safe_summary).toBe("Mannschaft „Löwen“ (TSV Wiesenegg): Bestätigen, Nachricht an TSV Wiesenegg. "
        + "Öffentlich steht sie als „TSV Wiesenegg U11“ im Turnier, ohne Personennamen. Hinweise: Kader zu klein.");
      expect(sent.filter((entry) => !entry.startsWith("GET"))).toEqual([]);
      expect(JSON.stringify(first)).not.toMatch(/Auffaellig|Vroni/u);
    });
  });

  test("an answer to an invitation names the host that gets it", async () => {
    serve(["guest_show", "respond"]);
    await runtime(GUEST, async (call) => {
      const first = await call(guest, { input: { operation: "respond", tournament_id: CUP, invitation_id: "00000000-0000-4000-8000-000000000008", expected_version: 2, answer: "declined" }, idempotency_key: "a5a5a5a5-7777-4777-8777-777777777777" });
      expect(first.structuredContent.data.preview.safe_summary).toBe("Turnier „Sommercup“ von SV Lindenau: Absage an SV Lindenau.");
    });
  });

  test("cancelling, deleting and moving: the person reads which clubs may hear of it, else the general sentence", async () => {
    const tournament_id = answers.told_head!.path.split("/")[3]!;
    const named = "Eingeladene und gemeldete Vereine bekommen je nach Stand eine Nachricht: SC Fichtenau, TSV Wiesenegg, TV Auental.";
    const orders = [
      ["cai.turnier.05.control", { operation: "cancel" }, "Turnier „Sommercup“ absagen. "],
      ["cai.turnier.03.tournament", { operation: "delete" }, "Turnier „Sommercup“ löschen. "],
      ["cai.turnier.03.tournament", { operation: "update", expected_version: 1, changes: { venue: "Halle am Bach" } }, "Ausgabe 00000000…0000004b (Stand 1) – Ort ändern. "],
    ] as const;
    for (const [action, data, start] of orders) {
      const read = async (reads: string[]) => {
        const sent = serve([...reads, "told_head", "presets"]);
        let sentence = "";
        await runtime(HOST, async (call) => {
          const first = await call(action, { input: { ...data, tournament_id }, idempotency_key: crypto.randomUUID() });
          expect(first.isError).not.toBe(true);
          sentence = first.structuredContent.data.preview.safe_summary;
        });
        expect(sent.filter((entry) => !entry.startsWith("GET"))).toEqual([]);
        return sentence;
      };
      const [told, off] = [await read(["told_clubs"]), await read(["told_off"])];
      expect(told).toStartWith(start);
      expect(told).toEndWith(` ${data.operation === "update" ? named.replace("SC Fichtenau, ", "") : named}`);
      expect(off).not.toContain("Vereine");
      if (data.operation !== "update") expect(off).toMatch(/^Comvenio: .* wird erst nach deiner Bestätigung ausgeführt\.$/u);
    }
  });

  test("deleting a tournament that is cancelled or over: the person reads which one, and of no club", async () => {
    const tournament_id = answers.told_head!.path.split("/")[3]!, before = answers.told_head!.body;
    for (const status of ["cancelled", "finished"]) {
      answers.told_head!.body = { ...before, status };
      try {
        const sent = serve(["told_head", "presets"]);
        await runtime(HOST, async (call) => {
          const first = await call("cai.turnier.03.tournament", { input: { operation: "delete", tournament_id }, idempotency_key: crypto.randomUUID() });
          expect(first.structuredContent.data.preview.safe_summary).toBe("Turnier „Sommercup“ löschen.");
        });
        expect(sent.some((entry) => entry.includes("/clubs"))).toBe(false);
      } finally {
        answers.told_head!.body = before;
      }
    }
  });

  test("while the area is off the message says so", async () => {
    serve(["off_guest", "off_invitations"]);
    await runtime(GUEST, async (call) => {
      const refused = await call(guest, { input: { operation: "show", tournament_id: "00000000-0000-4000-8000-00000000002f" } });
      expect(refused.isError).toBe(true);
      expect(refused.structuredContent).toMatchObject({ code: "NOT_FOUND", message: "Der Bereich „Vereine und Teams“ ist für Turniere noch nicht eingeschaltet." });
      expect(refused.content[0]!.text).toContain("noch nicht eingeschaltet");
    });
  });

  test("an age class the member-service does not know is said; the rest is saved and the key is free", async () => {
    const stored = { ...(answers.member_team_update!.body), name: "Löwen" } as Record<string, unknown>;
    delete stored.age_key;
    const sent = answering(() => ({ status: 200, body: stored }));
    await runtime(GUEST, async (call, confirm) => {
      const order = { input: { team_id: stored.id, changes: { name: "Löwen", age_key: "U11" } }, idempotency_key: crypto.randomUUID() };
      const done = await confirm(await call("cai.team.04.update", order));
      expect(done.structuredContent).toMatchObject({ code: "FIELD_NOT_SAVED", message: "Feld nicht übernommen: age_key." });
      expect(done.content[0]!.text).toContain("die übrigen Angaben sind gespeichert");
      expect((await call("cai.team.04.update", order)).isError).not.toBe(true);
    });
    expect(sent.filter((entry) => entry.method === "PATCH")).toHaveLength(1);
  });

  test("both actions exist on DEV only until the release", () => {
    for (const action of [clubs, guest]) {
      expect(DEVELOPMENT_ONLY_ACTION_IDS.has(action)).toBe(true);
      expect([availableIn(action, "development"), availableIn(action, "production")]).toEqual([true, false]);
    }
  });
});
