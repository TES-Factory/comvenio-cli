// Contract event-wochenvorschau v1 § 9.3 (R13), § 10, § 16 Nr. 13 — CLI part:
// - cai.club.11 keeps its id, input, confirmation and critical_write; it reads the mode of the
//   club first (§ 5.9). `neu` creates in the event-service (§ 5.1, ausloeser cli), `alt` keeps the
//   old route and answer (weekly_preview_id null), `umstellung`/`rueckweg` answer the § 10 text.
//   A 404 of the mode route without a code (event-service without part A) counts as `alt`.
// - cai.club.12 takes { club_id, department_id?, plan_id?, limit }; `neu` lists from the
//   event-service, `alt` reads the old route, where plan_id is required.
// - No answer carries share_url or share_token; no action approves, blocks or replaces.
// - Refusals of the services reach the person with the § 10 text, without internal words.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createComvenioApiClient, isConnectorError } from "@comvenio/comvenio-client";
import type { RequestContext } from "@comvenio/connector-contracts";

import { publicToolError } from "../src/public-tool-error.ts";
import { K7_ACTION_HANDLERS } from "../src/tools/identity-club-member-team-role/handlers.ts";
import { K7_ACTION_DEFINITIONS, K7_ACTION_IDS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";

const clubId = "00000000-0000-4000-8000-000000000001";
const departmentId = "00000000-0000-4000-8000-000000000002";
const planId = "00000000-0000-4000-8000-000000000003";
const runId = "00000000-0000-4000-8000-000000000004";
const previewId = "00000000-0000-4000-8000-000000000005";
const userId = "00000000-0000-4000-8000-000000000006";
const teamId = "00000000-0000-4000-8000-000000000007";
const eventId = "00000000-0000-4000-8000-000000000008";

const CREATE = "cai.club.11.weekly_preview_create";
const LIST = "cai.club.12.weekly_preview_list";

const TEXTS = {
  weekly_preview_switch_in_progress: "Die Wochenvorschau wird gerade umgestellt. Bitte versuche es in ein paar Minuten erneut.",
  weekly_preview_moved: "Die Wochenvorschau ist umgezogen. Bitte lade die Seite neu oder aktualisiere die Kommandozeile.",
  weekly_preview_rights: "Dafür brauchst du Veranstaltungsrechte in dieser Abteilung.",
  weekly_preview_not_found: "Wochenvorschau nicht gefunden",
  weekly_preview_source_unavailable: "Die Termine konnten gerade nicht geladen werden. Bitte versuche es gleich noch einmal.",
  idempotency_conflict: "Diese Anfrage wurde schon mit anderen Angaben gestellt.",
  weekly_preview_invalid: "Die Angaben für die Wochenvorschau passen nicht.",
} as const;
const WEEKEND_UNAVAILABLE = "Die Wochenendvorschau gibt es für diesen Verein noch nicht.";
type Code = keyof typeof TEXTS;
const STATUS: Record<Code, number> = {
  weekly_preview_switch_in_progress: 409, weekly_preview_moved: 409, weekly_preview_rights: 403,
  weekly_preview_not_found: 404, weekly_preview_source_unavailable: 502, idempotency_conflict: 409,
  weekly_preview_invalid: 422,
};

const context: RequestContext = {
  request_id: "00000000-0000-4000-8000-0000000000aa", surface: "cli", provider: null, subject_id: userId,
  oauth_grant_id: "00000000-0000-4000-8000-0000000000bb", club_id: clubId, department_id: null,
  scopes: ["club.read", "club.write"], capability_version: "C".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
};

type Handler = NonNullable<(typeof K7_ACTION_HANDLERS)[typeof CREATE]>;
type Args = Parameters<Handler>;

interface Seen { method: string; path: string; query: Record<string, string>; body: unknown }
type Answer = { status: number; body: unknown };

/** The real client against a fake gateway: answers by "<METHOD> <service><path>". */
function gateway(answers: Record<string, Answer>) {
  const seen: Seen[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    seen.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams), body });
    const answer = answers[`${method} ${url.pathname}`];
    if (!answer) return Response.json({ detail: "Not Found" }, { status: 404 });
    return Response.json(answer.body, { status: answer.status });
  }) as unknown as typeof fetch;
  const client = createComvenioApiClient(
    { gatewayBaseUrl: "https://api.example.test" },
    { fetch: fetchImpl, sleep: async () => {} },
  );
  return { client: client as unknown as Args[2], seen };
}

const MODE = `GET /event/weekly-previews/club/${clubId}/mode`;
const NEW_CREATE = `POST /event/weekly-previews/club/${clubId}`;
const NEW_LIST = `GET /event/weekly-previews/club/${clubId}`;
const OLD_CREATE = `POST /ai/club-agents/${clubId}/weekly-previews/create`;
const OLD_LIST = `GET /ai/club-agents/${clubId}/weekly-previews`;

const mode = (value: string): Answer => ({ status: 200, body: { mode: value } });
const refusal = (code: Code): Answer => ({ status: STATUS[code], body: { detail: TEXTS[code], code } });

const entry = { event_id: eventId, title: "Training", start_time: "2026-12-14T17:00:00+00:00", end_time: null, location: null };
const previewRead = {
  id: previewId, club_id: clubId, department_id: departmentId, scope: { department_scope: "subtree" },
  range_kind: "next_week", range_start: "2026-12-13T23:00:00+00:00", range_end: "2026-12-20T23:00:00+00:00",
  timezone: "Europe/Berlin", events: [entry], hidden: [], leer: false, zustand: "entwurf", zustand_grund: null,
  version: 1, ausloeser: { art: "cli", automation_id: null, plan_id: null }, ziele: { feed: true, telegram: false },
  entscheidung: null, published_at: null, share_expires_at: "2027-01-03T23:00:00+00:00",
  share_url: "https://example.test/share/weekly-preview/secret-token", ersetzt_durch_id: null,
  zustellungen: [], created_by: userId, created_at: "2026-12-12T10:00:00+00:00",
};
const oldRun = { run_id: runId, plan_id: planId, status: "awaiting_approval", error: null, function_run_id: runId };
const oldSnapshot = {
  id: runId, plan_id: planId, plan_run_id: runId, department_id: departmentId, range_start: "2026-12-13T23:00:00+00:00",
  range_end: "2026-12-20T23:00:00+00:00", events: [entry], hidden: [], share_expires_at: "2027-01-03T23:00:00+00:00",
  publish_at: null, published_at: "2026-12-13T18:00:00+00:00", created_at: "2026-12-12T10:00:00+00:00", share_token: "secret-token",
};

async function call(id: typeof CREATE | typeof LIST, raw: Record<string, unknown>, client: Args[2]) {
  const input = K7_ACTION_SCHEMAS[id].input.parse(raw) as Args[0];
  const answer = await K7_ACTION_HANDLERS[id]!(input, context as Args[1], client);
  return K7_ACTION_SCHEMAS[id].output.parse(answer);
}

async function refused(id: typeof CREATE | typeof LIST, raw: Record<string, unknown>, client: Args[2]) {
  const error = await call(id, raw, client).then(() => null, (caught: unknown) => caught);
  expect(isConnectorError(error)).toBe(true);
  return error as { code: string; detail?: string };
}

function shownText(error: unknown, id: string, effect: "read" | "write"): string {
  const shown = publicToolError(context, "https://mcp.example.test", error, effect, id);
  return (shown.content[0] as { text: string }).text;
}

describe("Wochenvorschau: definitions (event-wochenvorschau v1 § 9.3)", () => {
  test("create keeps id, confirmation, critical_write and club.write; it knows the mode, the new and the old route", () => {
    const definition = K7_ACTION_DEFINITIONS[CREATE];
    expect(definition.risk_class).toBe("critical_write");
    expect(definition.confirmation).toBe("required");
    expect(definition.required_scopes).toEqual(["club.write"]);
    const routes = definition.backend_routes.map((item) => `${item.method} ${item.service} ${item.normalized_path_template}`);
    expect(routes).toEqual([
      "GET event /weekly-previews/club/{club_id}/mode",
      "POST event /weekly-previews/club/{club_id}",
      "POST ai /club-agents/{club_id}/weekly-previews/create",
    ]);
  });

  test("list is a read with club.read on the mode, the new and the old list", () => {
    const definition = K7_ACTION_DEFINITIONS[LIST];
    expect(definition.risk_class).toBe("read");
    expect(definition.required_scopes).toEqual(["club.read"]);
    const routes = definition.backend_routes.map((item) => `${item.method} ${item.service} ${item.normalized_path_template}`);
    expect(routes).toEqual([
      "GET event /weekly-previews/club/{club_id}/mode",
      "GET event /weekly-previews/club/{club_id}",
      "GET ai /club-agents/{club_id}/weekly-previews",
    ]);
  });

  test("no action approves, rejects, publishes, blocks or replaces a weekly preview", () => {
    expect(K7_ACTION_IDS.filter((id) => id.includes("weekly_preview"))).toEqual([CREATE, LIST]);
    const tools = resolve(dirname(fileURLToPath(import.meta.url)), "../src/tools");
    const decision = /weekly-previews\/[^"'`]*\/(approve|reject|publish|replace|block|deliveries)/u;
    for (const folder of readdirSync(tools, { withFileTypes: true }).filter((item) => item.isDirectory())) {
      const file = resolve(tools, folder.name, "definitions.ts");
      let text = "";
      try { text = readFileSync(file, "utf8"); } catch { continue; }
      expect(decision.test(text)).toBe(false);
    }
  });

  test("create input: same fields, range next_week/next_7_days/weekend (v1.2 W7), unknown fields refused", () => {
    const schema = K7_ACTION_SCHEMAS[CREATE].input;
    const input = schema.parse({ club_id: clubId, department_id: departmentId }) as Record<string, unknown>;
    expect(input.range).toBe("next_week");
    expect((schema.parse({ club_id: clubId, department_id: departmentId, range: "weekend" }) as Record<string, unknown>).range).toBe("weekend");
    expect(() => schema.parse({ club_id: clubId, department_id: departmentId, range: "today" })).toThrow();
    expect(() => schema.parse({ club_id: clubId, department_id: departmentId, range: "Wochenende" })).toThrow();
    expect(input.telegram).toBe(false);
    expect(() => schema.parse({ club_id: clubId, department_id: departmentId, range: "this_week" })).toThrow();
    expect(() => schema.parse({ club_id: clubId, department_id: departmentId, approve: true })).toThrow();
    expect(() => schema.parse({ club_id: clubId, department_id: departmentId, idempotency_key: "x".repeat(121) })).toThrow();
  });

  test("list input: club_id, department_id?, plan_id?, limit", () => {
    const schema = K7_ACTION_SCHEMAS[LIST].input;
    expect(schema.parse({ club_id: clubId })).toEqual({ club_id: clubId, limit: 20 });
    expect(schema.parse({ club_id: clubId, department_id: departmentId, plan_id: planId, limit: 5 }))
      .toEqual({ club_id: clubId, department_id: departmentId, plan_id: planId, limit: 5 });
    expect(() => schema.parse({ club_id: clubId, zustand: "entwurf" })).toThrow();
    expect(() => schema.parse({ club_id: clubId, limit: 101 })).toThrow();
  });
});

describe("Wochenvorschau anlegen (cai.club.11) je Modus", () => {
  test("neu: reads the mode, then creates in the event-service with ausloeser cli and only contract fields", async () => {
    const { client, seen } = gateway({ [MODE]: mode("neu"), [NEW_CREATE]: { status: 201, body: previewRead } });
    const out = await call(CREATE, {
      club_id: clubId, department_id: departmentId, department_name: "Fußball", team_ids: [teamId],
      range: "next_7_days", telegram: true, idempotency_key: "key-1",
    }, client);
    expect(seen.map((item) => `${item.method} ${item.path}`)).toEqual([MODE, NEW_CREATE]);
    expect(seen[1]!.body).toEqual({
      department_id: departmentId, team_ids: [teamId], range: "next_7_days", telegram: true,
      idempotency_key: "key-1", ausloeser: "cli",
    });
    expect(out).toEqual({
      weekly_preview_id: previewId, status: "entwurf", error: null, run_id: null, plan_id: null, function_run_id: null,
    });
    expect(JSON.stringify(out)).not.toContain("secret-token");
  });

  test("neu: event_ids pass, nothing else is added", async () => {
    const { client, seen } = gateway({ [MODE]: mode("neu"), [NEW_CREATE]: { status: 200, body: previewRead } });
    await call(CREATE, { club_id: clubId, department_id: departmentId, event_ids: [eventId] }, client);
    expect(seen[1]!.body).toEqual({
      department_id: departmentId, event_ids: [eventId], range: "next_week", telegram: false, ausloeser: "cli",
    });
  });

  test("alt: the old route and answer, weekly_preview_id null", async () => {
    const { client, seen } = gateway({ [MODE]: mode("alt"), [OLD_CREATE]: { status: 201, body: oldRun } });
    const out = await call(CREATE, { club_id: clubId, department_id: departmentId, department_name: "Fußball" }, client);
    expect(seen.map((item) => `${item.method} ${item.path}`)).toEqual([MODE, OLD_CREATE]);
    expect(seen[1]!.body).toEqual({ department_id: departmentId, department_name: "Fußball", range: "next_week", telegram: false });
    expect(out).toEqual({ ...oldRun, weekly_preview_id: null });
  });

  test("a 404 of the mode route without a code (event-service without part A) counts as alt", async () => {
    const { client, seen } = gateway({ [OLD_CREATE]: { status: 201, body: oldRun } });
    const out = await call(CREATE, { club_id: clubId, department_id: departmentId }, client) as Record<string, unknown>;
    expect(seen.map((item) => `${item.method} ${item.path}`)).toEqual([MODE, OLD_CREATE]);
    expect(out.weekly_preview_id).toBeNull();
    expect(out.run_id).toBe(runId);
  });

  test("a coded 404 of the mode route (not a member) is refused, nothing is written", async () => {
    const { client, seen } = gateway({ [MODE]: refusal("weekly_preview_not_found") });
    const error = await refused(CREATE, { club_id: clubId, department_id: departmentId }, client);
    expect(error).toMatchObject({ code: "NOT_FOUND", detail: "weekly_preview_not_found" });
    expect(seen).toHaveLength(1);
    expect(shownText(error, CREATE, "write")).toContain(TEXTS.weekly_preview_not_found);
  });

  for (const value of ["umstellung", "rueckweg"]) {
    test(`${value}: the § 10 text, no write`, async () => {
      const { client, seen } = gateway({ [MODE]: mode(value) });
      const error = await refused(CREATE, { club_id: clubId, department_id: departmentId }, client);
      expect(error).toMatchObject({ code: "CONFLICT", detail: "weekly_preview_switch_in_progress" });
      expect(seen).toHaveLength(1);
      expect(shownText(error, CREATE, "write")).toContain(TEXTS.weekly_preview_switch_in_progress);
    });
  }

  test("an unknown mode is refused, no write", async () => {
    const { client, seen } = gateway({ [MODE]: mode("bald") });
    await refused(CREATE, { club_id: clubId, department_id: departmentId }, client);
    expect(seen).toHaveLength(1);
  });

  test("the old route answers 409 weekly_preview_moved: the § 10 text reaches the person", async () => {
    const { client } = gateway({ [MODE]: mode("alt"), [OLD_CREATE]: refusal("weekly_preview_moved") });
    const error = await refused(CREATE, { club_id: clubId, department_id: departmentId }, client);
    expect(error).toMatchObject({ code: "CONFLICT", detail: "weekly_preview_moved" });
    expect(shownText(error, CREATE, "write")).toContain(TEXTS.weekly_preview_moved);
  });

  for (const code of ["weekly_preview_rights", "idempotency_conflict", "weekly_preview_source_unavailable", "weekly_preview_invalid", "weekly_preview_switch_in_progress"] as const) {
    test(`event-service ${STATUS[code]} ${code}: its § 10 text reaches the person`, async () => {
      const { client } = gateway({ [MODE]: mode("neu"), [NEW_CREATE]: refusal(code) });
      const error = await refused(CREATE, { club_id: clubId, department_id: departmentId }, client);
      expect(error.detail).toBe(code);
      const text = shownText(error, CREATE, "write");
      expect(text).toContain(TEXTS[code]);
      expect(text).not.toMatch(/Capability|Skill|Plan|Lauf/u);
    });
  }
});

describe("Wochenvorschauen ansehen (cai.club.12) je Modus", () => {
  test("neu: lists from the event-service with the filters; no share_url, no share_token", async () => {
    const { client, seen } = gateway({
      [MODE]: mode("neu"),
      [NEW_LIST]: { status: 200, body: [{ ...previewRead, zustand: "veroeffentlicht", share_token: "secret-token" }] },
    });
    const rows = await call(LIST, { club_id: clubId, department_id: departmentId, plan_id: planId, limit: 5 }, client) as Array<Record<string, unknown>>;
    expect(seen.map((item) => `${item.method} ${item.path}`)).toEqual([MODE, NEW_LIST]);
    expect(seen[1]!.query).toEqual({ department_id: departmentId, plan_id: planId, limit: "5" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: previewId, department_id: departmentId, zustand: "veroeffentlicht", version: 1, leer: false });
    expect(rows[0]).not.toHaveProperty("share_url");
    expect(rows[0]).not.toHaveProperty("share_token");
    expect(JSON.stringify(rows)).not.toContain("secret-token");
  });

  test("neu: without filters only the limit is sent", async () => {
    const { client, seen } = gateway({ [MODE]: mode("neu"), [NEW_LIST]: { status: 200, body: [] } });
    expect(await call(LIST, { club_id: clubId }, client)).toEqual([]);
    expect(seen[1]!.query).toEqual({ limit: "20" });
  });

  test("alt: the old route with plan_id; the share token stays out", async () => {
    const { client, seen } = gateway({ [MODE]: mode("alt"), [OLD_LIST]: { status: 200, body: [oldSnapshot] } });
    const rows = await call(LIST, { club_id: clubId, plan_id: planId, limit: 10 }, client) as Array<Record<string, unknown>>;
    expect(seen.map((item) => `${item.method} ${item.path}`)).toEqual([MODE, OLD_LIST]);
    expect(seen[1]!.query).toEqual({ plan_id: planId, limit: "10" });
    expect(rows[0]).toMatchObject({ id: runId, plan_id: planId });
    expect(rows[0]).not.toHaveProperty("share_token");
    expect(JSON.stringify(rows)).not.toContain("secret-token");
  });

  test("alt (also a 404 of the mode route) without plan_id: a clear refusal, no old read", async () => {
    const { client, seen } = gateway({});
    const error = await refused(LIST, { club_id: clubId }, client);
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "weekly_preview_plan_id_required" });
    expect(seen).toHaveLength(1);
    expect(shownText(error, LIST, "read")).toContain("plan_id");
  });

  test("umstellung: the § 10 text", async () => {
    const { client, seen } = gateway({ [MODE]: mode("umstellung") });
    const error = await refused(LIST, { club_id: clubId, plan_id: planId }, client);
    expect(error).toMatchObject({ code: "CONFLICT", detail: "weekly_preview_switch_in_progress" });
    expect(seen).toHaveLength(1);
  });

  test("the old list answers 409 weekly_preview_moved: the § 10 text", async () => {
    const { client } = gateway({ [MODE]: mode("alt"), [OLD_LIST]: refusal("weekly_preview_moved") });
    const error = await refused(LIST, { club_id: clubId, plan_id: planId }, client);
    expect(shownText(error, LIST, "read")).toContain(TEXTS.weekly_preview_moved);
  });
});

// Contract event-wochenvorschau v1.2 W7, W8.2, W9 Nr. 12, W13 S10: only the new way gets the
// weekend; every other mode refuses before any write and never falls back to a week.
describe("Wochenendvorschau (cai.club.11, range weekend) je Modus", () => {
  test("neu: weekend reaches the event-service unchanged", async () => {
    const weekendRead = { ...previewRead, range_kind: "weekend" };
    const { client, seen } = gateway({ [MODE]: mode("neu"), [NEW_CREATE]: { status: 201, body: weekendRead } });
    const out = await call(CREATE, { club_id: clubId, department_id: departmentId, range: "weekend" }, client);
    expect(seen.map((item) => `${item.method} ${item.path}`)).toEqual([MODE, NEW_CREATE]);
    expect(seen[1]!.body).toEqual({ department_id: departmentId, range: "weekend", telegram: false, ausloeser: "cli" });
    expect(out).toMatchObject({ weekly_preview_id: previewId, status: "entwurf" });
  });

  test("alt: refused before any write with its own reason, no second try with a week", async () => {
    const { client, seen } = gateway({ [MODE]: mode("alt"), [OLD_CREATE]: { status: 201, body: oldRun } });
    const error = await refused(CREATE, { club_id: clubId, department_id: departmentId, range: "weekend" }, client);
    expect(error).toMatchObject({ code: "CONFLICT", detail: "weekly_preview_weekend_unavailable" });
    expect(seen.map((item) => `${item.method} ${item.path}`)).toEqual([MODE]);
    const text = shownText(error, CREATE, "write");
    expect(text).toContain(WEEKEND_UNAVAILABLE);
    expect(text).not.toMatch(/Capability|Skill|Plan|Lauf/u);
  });

  test("alt through a 404 of the mode route without a code: the same refusal, nothing written", async () => {
    const { client, seen } = gateway({ [OLD_CREATE]: { status: 201, body: oldRun } });
    const error = await refused(CREATE, { club_id: clubId, department_id: departmentId, range: "weekend" }, client);
    expect(error).toMatchObject({ code: "CONFLICT", detail: "weekly_preview_weekend_unavailable" });
    expect(seen).toHaveLength(1);
  });

  for (const value of ["umstellung", "rueckweg"]) {
    test(`${value}: the switch text of § 10 comes first (S10), nothing written`, async () => {
      const { client, seen } = gateway({ [MODE]: mode(value) });
      const error = await refused(CREATE, { club_id: clubId, department_id: departmentId, range: "weekend" }, client);
      expect(error).toMatchObject({ code: "CONFLICT", detail: "weekly_preview_switch_in_progress" });
      expect(seen).toHaveLength(1);
      expect(shownText(error, CREATE, "write")).toContain(TEXTS.weekly_preview_switch_in_progress);
    });
  }

  test("an older event-service answers 422: the § 10 text, exactly one create, no week", async () => {
    const { client, seen } = gateway({ [MODE]: mode("neu"), [NEW_CREATE]: refusal("weekly_preview_invalid") });
    const error = await refused(CREATE, { club_id: clubId, department_id: departmentId, range: "weekend" }, client);
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "weekly_preview_invalid" });
    expect(seen.map((item) => `${item.method} ${item.path}`)).toEqual([MODE, NEW_CREATE]);
    expect(seen.some((item) => (item.body as Record<string, unknown> | undefined)?.range === "next_week")).toBe(false);
    expect(shownText(error, CREATE, "write")).toContain(TEXTS.weekly_preview_invalid);
  });

  test("a week stays as before in mode alt (WV-A19)", async () => {
    const { client, seen } = gateway({ [MODE]: mode("alt"), [OLD_CREATE]: { status: 201, body: oldRun } });
    await call(CREATE, { club_id: clubId, department_id: departmentId, range: "next_7_days" }, client);
    expect(seen.map((item) => `${item.method} ${item.path}`)).toEqual([MODE, OLD_CREATE]);
  });
});
