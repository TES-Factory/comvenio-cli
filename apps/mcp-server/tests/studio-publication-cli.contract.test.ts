// Contract publication v1 § 7 (§ 7.2 to § 7.6, § 10) and v2 § 3, § 5.3, § 8, § 11.1, § 13 (accepted, DEV only), party
// comvenio-cli (feature 2026-12-20-2/S39): six actions over the event-service's club routes of Studio publications,
// cai.event.52 to .57 (list, show, preview, confirm, reject, withdraw). confirm, reject and withdraw run only with
// `action confirm`; the confirmation sends exactly the sha256, date and phase ETags the preview showed. For an
// `event_app` order show names the review, the size and the output state with its evidence; show names confirmed_by.
// The page skeleton takes the slot `rahmen` at writer stage 10; a stored `rahmen` asks for formen_stand 10.
// Test identifiers only (the repository is public), no real ones.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createConnectorError, publicReasonSentence } from "@comvenio/connector-contracts";

import { availableIn } from "../src/domain-runtime.ts";
import { DEVELOPMENT_RELEASED_ACTION_IDS } from "../src/development-only.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { neededWriterStage, SCAFFOLD_WRITER_STAGE, writerStage } from "../src/tools/event-plan/scaffold-count.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import {
  STUDIO_PUBLIC_SENTENCE, STUDIO_PUBLICATION_ACTION_IDS, STUDIO_REVOCATION_SENTENCE,
} from "../src/tools/event-plan/studio-publication.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";
import { K8_EVENT_ACTION_IDS } from "../src/tools/event-plan/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");

const LIST = "cai.event.52.studio_publication_list" as const;
const SHOW = "cai.event.53.studio_publication_show" as const;
const PREVIEW = "cai.event.54.studio_publication_preview" as const;
const CONFIRM = "cai.event.55.studio_publication_confirm" as const;
const REJECT = "cai.event.56.studio_publication_reject" as const;
const WITHDRAW = "cai.event.57.studio_publication_withdraw" as const;
const ALL = [LIST, SHOW, PREVIEW, CONFIRM, REJECT, WITHDRAW] as const;

const club = "a1a1a1a1-1111-4111-8111-111111111111";
const otherClub = "a2a2a2a2-2222-4222-8222-222222222222";
const event = "b1b1b1b1-1111-4111-8111-111111111111";
const pub = "c1c1c1c1-1111-4111-8111-111111111111";
const pagePub = "c2c2c2c2-2222-4222-8222-222222222222";
const row = "c3c3c3c3-3333-4333-8333-333333333333";
const delivery = "c4c4c4c4-4444-4444-8444-444444444444";
const subject = "d1d1d1d1-1111-4111-8111-111111111111";
const confirmer = "d2d2d2d2-2222-4222-8222-222222222222";
const KEY = "e1e1e1e1-1111-4111-8111-111111111111";
const SHA = "a".repeat(64);
const APP_SHA = "b".repeat(64);

const BASE = `/events/${event}/studio-publications`;
const APP_TARGET = { kind: "event_app", event_id: event, app_key: "faschingsspiel" };
const PAGE_TARGET = { kind: "event_page", event_id: event, phase: null };

const summary = (over: Record<string, unknown> = {}): Record<string, unknown> => JSON.parse(JSON.stringify({
  id: pub, state: "submitted", target: APP_TARGET, target_key: `event_app:${event}:faschingsspiel`, sha256: SHA, content_sha256: null,
  activation: { mode: "immediate", at: null }, submitted_at: "2027-01-10T09:00:00Z", confirm_by: "2027-02-09T09:00:00Z",
  confirmed_at: null, activated_at: null, ended_at: null, reason: null, responsible: null, required_sources: ["events"],
  hint_share_revoked: false, app_sha256: APP_SHA, ...over,
}));
const review = (over: Record<string, unknown> = {}) => ({
  state: "approved", approvals_required: 2, approvals: 2, decided_at: "2027-01-12T14:02:00Z",
  checklist: Array.from({ length: 9 }, (_, i) => ({ nr: i + 1, ok: true, reason_text: null })), static_check: { rules_version: 1, findings: [] }, ...over,
});
const appDetail = (over: Record<string, unknown> = {}, reviewOver: Record<string, unknown> = {}) => ({
  ...summary(over),
  package: { app: { file: { sha256: APP_SHA, bytes: 810172, media_type: "text/html" }, title: "Faschingsspiel TEST", lang: "de", orientation: "any", input: ["pointer", "touch"] }, required_sources: ["events"], data_basis: [] },
  review: review(reviewOver), requires: [], history: [{ at: "2027-01-10T09:00:00Z", type: "publication.submitted", state: "submitted", reason: null, responsible: null }],
  latest_activation: null, takedown_result: null, apps_origin: "https://apps.dev.example",
});
const pageDetail = (over: Record<string, unknown> = {}) => ({
  ...summary({ id: pagePub, target: PAGE_TARGET, target_key: `event_page:${event}:general`, content_sha256: "c".repeat(64), app_sha256: undefined, ...over }),
  package: { content: { html: "<main></main>", css: "", slots: {}, rules_version: 9 }, files: [], required_sources: [], data_basis: [] },
  requires: [], warnings: [], history: [], latest_activation: "2027-01-11T09:00:00Z", takedown_result: null,
  phase_rows: [{ phase: "LIVE", etag: `"${row}:3"`, html: "<main></main>", css: "", slots: {}, rules_version: 9 }],
});
const appOutput = {
  target_key: `event_app:${event}:faschingsspiel`, state: "live", publication_id: pub, sha256: SHA, app_sha256: APP_SHA,
  evidence: { scope: "server", checked_at: "2027-01-21T08:00:00Z", environment: "dev", row: { id: row, version: 1 }, stored_sha256: APP_SHA, delivery_id: delivery, placement: true, set_cookie: false },
};

type Fail = { code: "CONFLICT" | "NOT_FOUND" | "VALIDATION_FAILED" | "PERMISSION_DENIED"; detail: string };
interface Fake { client: any; requests: any[]; answers: Map<string, unknown>; fails: Map<string, Fail>; eventClub: string }
function fake(): Fake {
  const state: Fake = { client: null, requests: [], answers: new Map(), fails: new Map(), eventClub: club };
  state.client = {
    timeout_ms: 15000,
    request: async (r: any) => {
      state.requests.push(r);
      const route = `${r.method} ${r.path}`;
      const fail = state.fails.get(route);
      if (fail) throw createConnectorError({ code: fail.code, message: "x", request_id: "synthetic", retryable: false, detail: fail.detail });
      if (state.answers.has(route)) {
        const value = state.answers.get(route);
        return typeof value === "function" ? (value as (r: any) => unknown)(r) : value;
      }
      if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: state.eventClub, title: "Faschingsgaudi TEST" };
      throw new Error(`unexpected ${route}`);
    },
  };
  return state;
}
const answer = (f: Fake, route: string, value: unknown) => f.answers.set(route, value);
const capability = {
  subject_id: subject, member_id: "c9c9c9c9-1111-4111-8111-111111111111", club_id: club, department_ids: [], permissions: { manage_events: true, view_events: true },
  sources: [], capability_version: "E".repeat(43), generated_at: "2027-01-10T09:00:00.000Z", observed_at: "2027-01-10T09:00:00.000Z", expires_at: "2099-12-12T12:05:00.000Z",
} as any;
const toolContext = {
  request_id: "f1f1f1f1-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic", subject_id: subject,
  oauth_grant_id: "f2f2f2f2-2222-4222-8222-222222222222", club_id: club, department_id: null, scopes: ["event.write", "event.read"],
  capability_version: "E".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
} as any;
const sets = (f: Fake) => createK8ToolSets({ client: f.client, write_safety: { async execute(_request, mutation) { return mutation(); } } });
const run = (set: ReturnType<typeof sets>, actionId: string, input: Record<string, unknown>) =>
  set.event.execute({ action_id: actionId as never, input: { club_id: club, ...input }, context: toolContext, capability_snapshot: capability, idempotency_key: KEY } as any);
const caught = async (promise: Promise<unknown>) => promise.then(() => null, (error) => error);
const writes = (f: Fake) => f.requests.filter((r) => r.method !== "GET");
const confirmed = async (set: ReturnType<typeof sets>, actionId: string, input: Record<string, unknown>) => {
  const first = await run(set, actionId, input);
  expect(first.status).toBe("confirmation_required");
  const { preview_id, confirmation_token } = (first.result as any).preview;
  return { first, done: await run(set, actionId, { ...input, confirmation: { preview_id, confirmation_token } }) };
};

describe("definitions: six actions, next free numbers, rights and routes (v1 § 7.6)", () => {
  test("the six ids follow cai.event.51 and stand in the event tool set", () => {
    expect([...STUDIO_PUBLICATION_ACTION_IDS]).toEqual([...ALL]);
    for (const id of ALL) expect(K8_EVENT_ACTION_IDS).toContain(id);
  });

  test("list, show read; preview a reversible write; confirm, reject, withdraw are confirmed", () => {
    const op = (id: (typeof ALL)[number]) => Object.values(K8_ACTION_DEFINITIONS[id].operations)[0]!;
    expect(op(LIST).risk_class).toBe("read");
    expect(op(SHOW).risk_class).toBe("read");
    expect(op(LIST).required_scopes).toEqual(["event.read"]);
    expect(op(SHOW).required_scopes).toEqual(["event.read"]);
    expect(op(PREVIEW).risk_class).toBe("reversible_write");
    for (const id of [CONFIRM, REJECT, WITHDRAW]) {
      expect(op(id).execution_gate).toBe("event_confirmation");
      expect(op(id).required_scopes).toEqual(["event.write"]);
    }
    expect(op(CONFIRM).external_effect).toBe("comvenio_public");
    expect(op(WITHDRAW).external_effect).toBe("comvenio_public");
    for (const id of ALL) expect(op(id).permission_policy.all_of).toEqual(["manage_events"]);
    const routes = (id: (typeof ALL)[number]) => op(id).backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`);
    expect(routes(LIST)).toContain("GET /events/{event_id}/studio-publications");
    expect(routes(SHOW)).toEqual(expect.arrayContaining(["GET /events/{event_id}/studio-publications/{publication_id}", "GET /events/{event_id}/studio-publications/output"]));
    expect(routes(PREVIEW)).toContain("POST /events/{event_id}/studio-publications/{publication_id}/preview");
    expect(routes(CONFIRM)).toContain("POST /events/{event_id}/studio-publications/{publication_id}/confirm");
    expect(routes(REJECT)).toContain("POST /events/{event_id}/studio-publications/{publication_id}/reject");
    expect(routes(WITHDRAW)).toContain("POST /events/{event_id}/studio-publications/{publication_id}/withdraw");
    // v2 § 7.5: no action for review decisions; reviewing happens in the review surface only.
    for (const id of ALL) expect(routes(id).some((r) => r.includes("studio-app-reviews") || r.includes("kill-switches"))).toBe(false);
  });

  test("released on DEV only (v1 accepted for DEV only)", () => {
    for (const id of ALL) {
      expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(id)).toBe(true);
      expect(availableIn(id, "development")).toBe(true);
      expect(availableIn(id, "production")).toBe(false);
    }
  });
});

describe("input: strict, no sha256 or date of the caller's own making", () => {
  const parse = (id: (typeof ALL)[number], raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[id].input.safeParse({ club_id: club, ...raw }).success;
  test("each action takes event and order ids; reject a reason of 1 to 500 characters", () => {
    expect(parse(LIST, { operation: "list", event_id: event })).toBe(true);
    expect(parse(LIST, { operation: "list" })).toBe(false);
    expect(parse(SHOW, { operation: "show", event_id: event, publication_id: pub })).toBe(true);
    expect(parse(SHOW, { operation: "show", event_id: event, publication_id: "kein-uuid" })).toBe(false);
    expect(parse(PREVIEW, { operation: "preview", event_id: event, publication_id: pub })).toBe(true);
    expect(parse(CONFIRM, { operation: "confirm", event_id: event, publication_id: pub })).toBe(true);
    expect(parse(CONFIRM, { operation: "confirm", event_id: event, publication_id: pub, sha256: SHA })).toBe(true);
    expect(parse(CONFIRM, { operation: "confirm", event_id: event, publication_id: pub, sha256: "xyz" })).toBe(false);
    // The date and the phase ETags come from the order the preview read, never from the caller.
    expect(parse(CONFIRM, { operation: "confirm", event_id: event, publication_id: pub, activation_at: "2027-01-20T10:00:00Z" })).toBe(false);
    expect(parse(CONFIRM, { operation: "confirm", event_id: event, publication_id: pub, phase_etags: {} })).toBe(false);
    expect(parse(REJECT, { operation: "reject", event_id: event, publication_id: pub, reason_text: "Passt nicht zum Fest." })).toBe(true);
    expect(parse(REJECT, { operation: "reject", event_id: event, publication_id: pub, reason_text: "" })).toBe(false);
    expect(parse(REJECT, { operation: "reject", event_id: event, publication_id: pub, reason_text: "x".repeat(501) })).toBe(false);
    expect(parse(REJECT, { operation: "reject", event_id: event, publication_id: pub })).toBe(false);
    expect(parse(WITHDRAW, { operation: "withdraw", event_id: event, publication_id: pub })).toBe(true);
    expect(parse(WITHDRAW, { operation: "withdraw", event_id: event, publication_id: pub, reason_text: "x" })).toBe(false);
  });
});

describe("list and show: reads, the event of the selected club", () => {
  test("list reads the orders of the event, newest first as the service gives them", async () => {
    const f = fake();
    answer(f, `GET ${BASE}`, [summary(), summary({ id: pagePub, target: PAGE_TARGET, app_sha256: undefined })]);
    const result = await run(sets(f), LIST, { operation: "list", event_id: event });
    expect(result.status).toBe("completed");
    expect((result.result as any).items.map((i: any) => i.id)).toEqual([pub, pagePub]);
    expect(writes(f)).toEqual([]);
  });

  test("an event of another club is refused before the orders are read", async () => {
    const f = fake();
    f.eventClub = otherClub;
    const error = await caught(run(sets(f), LIST, { operation: "list", event_id: event }));
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "event_not_in_club" });
    expect(f.requests.filter((r) => r.path.startsWith(BASE))).toEqual([]);
  });

  test("show of an event_app: review, size, output state with evidence and placement, confirmed_by", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pub}`, appDetail({ state: "active", confirmed_at: "2027-01-20T10:00:00Z", activated_at: "2027-01-20T10:00:05Z" }));
    answer(f, `GET ${BASE}/output`, appOutput);
    const result = await run(sets(f), SHOW, { operation: "show", event_id: event, publication_id: pub });
    expect(result.status).toBe("completed");
    const shown = result.result as any;
    expect(shown.review).toMatchObject({ state: "approved", approvals_required: 2, approvals: 2 });
    expect(shown.app_bytes).toBe(810172);
    expect(shown.output).toMatchObject({ state: "live", evidence: { placement: true, delivery_id: delivery, stored_sha256: APP_SHA } });
    // v1 § 6.2: confirmed_by is named; the service gives none to the club yet (T21, F9), so it stays null.
    expect(shown).toHaveProperty("confirmed_by", null);
    const output = f.requests.find((r) => r.path === `${BASE}/output`);
    expect(output.query).toEqual({ app_key: "faschingsspiel" });
    expect(writes(f)).toEqual([]);
  });

  test("show passes a confirmed_by the service names", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pub}`, { ...appDetail({ state: "confirmed" }), confirmed_by: confirmer });
    answer(f, `GET ${BASE}/output`, { target_key: appOutput.target_key, state: "none", evidence: { scope: "server", checked_at: "2027-01-21T08:00:00Z", environment: "dev" } });
    const result = await run(sets(f), SHOW, { operation: "show", event_id: event, publication_id: pub });
    expect((result.result as any).confirmed_by).toBe(confirmer);
    expect((result.result as any).output.state).toBe("none");
  });

  test("show of an event_page reads the output of its phase or the general row", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pagePub}`, pageDetail({ target: { kind: "event_page", event_id: event, phase: "LIVE" }, target_key: `event_page:${event}:LIVE` }));
    answer(f, `GET ${BASE}/output`, { target_key: `event_page:${event}:LIVE`, state: "none", evidence: { row_origin: "absent", scope: "server", checked_at: "2027-01-21T08:00:00Z", environment: "dev" } });
    const result = await run(sets(f), SHOW, { operation: "show", event_id: event, publication_id: pagePub });
    expect((result.result as any).output.state).toBe("none");
    expect(f.requests.find((r) => r.path === `${BASE}/output`).query).toEqual({ phase: "LIVE" });
    const g = fake();
    answer(g, `GET ${BASE}/${pagePub}`, pageDetail());
    answer(g, `GET ${BASE}/output`, { target_key: `event_page:${event}:general`, state: "none", evidence: {} });
    await run(sets(g), SHOW, { operation: "show", event_id: event, publication_id: pagePub });
    expect(g.requests.find((r) => r.path === `${BASE}/output`).query).toBeUndefined();
  });
});

describe("preview: one request, the address without the token as a field", () => {
  test("an event_app preview answers the address on the package origin and its end", async () => {
    const f = fake();
    answer(f, `POST ${BASE}/${pub}/preview`, { preview_url: "https://apps.dev.example/v/TOKEN", expires_at: "2027-01-11T09:00:00Z" });
    const result = await run(sets(f), PREVIEW, { operation: "preview", event_id: event, publication_id: pub });
    expect(result.status).toBe("completed");
    expect(result.result).toEqual({ preview_url: "https://apps.dev.example/v/TOKEN", expires_at: "2027-01-11T09:00:00Z" });
    expect(writes(f).map((r) => `${r.method} ${r.path}`)).toEqual([`POST ${BASE}/${pub}/preview`]);
  });

  test("an event_page preview keeps url, id, end and phase, never the bare token", async () => {
    const f = fake();
    answer(f, `POST ${BASE}/${pagePub}/preview`, { preview_id: row, token: "SECRET", expires_at: "2027-01-11T09:00:00Z", url: "https://dev.example/e/x?vorschau=SECRET", phase: null, zeitpunkt: null, datei_verweise: [] });
    const result = await run(sets(f), PREVIEW, { operation: "preview", event_id: event, publication_id: pagePub });
    expect((result.result as any).token).toBeUndefined();
    expect((result.result as any).url).toContain("vorschau=");
  });
});

describe("confirm: the dialog of v1 § 7.6 and v2 § 8.1, the write bound to what it showed", () => {
  test("the call writes nothing and shows for whom, which version, when, what goes public, the revocation and the app notes", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pub}`, appDetail());
    const result = await run(sets(f), CONFIRM, { operation: "confirm", event_id: event, publication_id: pub });
    expect(result.status).toBe("confirmation_required");
    expect(writes(f)).toEqual([]);
    const effect = (result.result as any).preview.effects.find((e: any) => e.type === "studio_publication");
    const dialog: string = effect.dialog.join("\n");
    expect(dialog).toContain("manage_events");
    expect(dialog).toContain(SHA.slice(0, 12));
    expect(dialog).toContain("sofort");
    expect(dialog).toContain(STUDIO_PUBLIC_SENTENCE);
    expect(dialog).toContain(STUDIO_REVOCATION_SENTENCE);
    expect(dialog).toContain("Comvenio hat dieses Spiel geprüft und am 12.01.2027 freigegeben");
    expect(dialog).toContain("810172");
    expect(dialog).toContain("https://apps.dev.example");
    expect(dialog).toContain("ohne Zugriff auf Konten und Daten");
    expect(dialog).toContain("Comvenio kann es jederzeit abschalten");
  });

  test("the confirmation sends exactly the sha256 and date the preview read, once", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pub}`, appDetail());
    answer(f, `POST ${BASE}/${pub}/confirm`, { ...summary({ state: "active", confirmed_at: "2027-01-20T10:00:00Z", activated_at: "2027-01-20T10:00:05Z" }), activation_outcome: "active" });
    const { done } = await confirmed(sets(f), CONFIRM, { operation: "confirm", event_id: event, publication_id: pub, sha256: SHA });
    expect(done.status).toBe("completed");
    expect((done.result as any).state).toBe("active");
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0].body).toEqual({ sha256: SHA, activation_at: null, phase_etags: null });
  });

  test("a scheduled general page sends the date and the phase ETags it showed", async () => {
    const f = fake();
    const at = "2027-01-25T18:00:00Z";
    answer(f, `GET ${BASE}/${pagePub}`, pageDetail({ activation: { mode: "scheduled", at } }));
    answer(f, `POST ${BASE}/${pagePub}/confirm`, { ...summary({ id: pagePub, state: "confirmed", target: PAGE_TARGET, activation: { mode: "scheduled", at } }), activation_outcome: null });
    const { first, done } = await confirmed(sets(f), CONFIRM, { operation: "confirm", event_id: event, publication_id: pagePub });
    const dialog: string = (first.result as any).preview.effects.find((e: any) => e.type === "studio_publication").dialog.join("\n");
    expect(dialog).toContain("LIVE");
    expect(dialog).toContain("26.01.2027");
    expect(done.status).toBe("completed");
    expect(writes(f)[0].body).toEqual({ sha256: SHA, activation_at: at, phase_etags: { LIVE: `"${row}:3"` } });
  });

  test("a sha256 the caller names must be the order's; else nothing is previewed or sent", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pub}`, appDetail());
    const error = await caught(run(sets(f), CONFIRM, { operation: "confirm", event_id: event, publication_id: pub, sha256: "f".repeat(64) }));
    expect(error).toMatchObject({ code: "CONFLICT", detail: "studio_publication_confirmation_mismatch" });
    expect(writes(f)).toEqual([]);
  });

  test("an order not submitted, or an app not yet approved, is refused before the confirmation", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pub}`, appDetail({ state: "active" }));
    expect(await caught(run(sets(f), CONFIRM, { operation: "confirm", event_id: event, publication_id: pub }))).toMatchObject({ code: "CONFLICT", detail: "studio_publication_not_confirmable" });
    const g = fake();
    answer(g, `GET ${BASE}/${pub}`, appDetail({}, { state: "pending", approvals: 1, decided_at: null }));
    expect(await caught(run(sets(g), CONFIRM, { operation: "confirm", event_id: event, publication_id: pub }))).toMatchObject({ code: "CONFLICT", detail: "studio_publication_review_pending" });
    expect(writes(f)).toEqual([]);
    expect(writes(g)).toEqual([]);
  });

  test("a confirmation of changed input is refused and writes nothing", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pub}`, appDetail());
    const set = sets(f);
    const first = await run(set, CONFIRM, { operation: "confirm", event_id: event, publication_id: pub });
    const { preview_id, confirmation_token } = (first.result as any).preview;
    const error = await caught(run(set, CONFIRM, { operation: "confirm", event_id: event, publication_id: pagePub, confirmation: { preview_id, confirmation_token } }));
    expect(error).not.toBeNull();
    expect(writes(f)).toEqual([]);
  });

  test("an answer that does not show the order confirmed is no success", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pub}`, appDetail());
    answer(f, `POST ${BASE}/${pub}/confirm`, summary({ state: "submitted" }));
    const set = sets(f);
    const first = await run(set, CONFIRM, { operation: "confirm", event_id: event, publication_id: pub });
    const { preview_id, confirmation_token } = (first.result as any).preview;
    const error = await caught(run(set, CONFIRM, { operation: "confirm", event_id: event, publication_id: pub, confirmation: { preview_id, confirmation_token } }));
    expect(error).not.toBeNull();
    expect((error as any).code).not.toBe("CONFLICT");
  });
});

describe("reject and withdraw: confirmed, one request each", () => {
  test("reject sends the reason only after the confirmation", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pub}`, appDetail());
    answer(f, `POST ${BASE}/${pub}/reject`, summary({ state: "rejected", reason: "rejected_by_club", responsible: "club", ended_at: "2027-01-20T10:00:00Z" }));
    const input = { operation: "reject", event_id: event, publication_id: pub, reason_text: "Passt nicht zum Fest." };
    const { first, done } = await confirmed(sets(f), REJECT, input);
    expect((first.result as any).preview.summary).toContain("ablehnen");
    expect(done.status).toBe("completed");
    expect(writes(f).map((r) => `${r.method} ${r.path}`)).toEqual([`POST ${BASE}/${pub}/reject`]);
    expect(writes(f)[0].body).toEqual({ reason_text: "Passt nicht zum Fest." });
  });

  test("withdraw of an active order is a take-down: the preview says so, the write has no body", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pub}`, appDetail({ state: "active" }));
    answer(f, `POST ${BASE}/${pub}/withdraw`, { ...summary({ state: "taken_down", reason: "taken_down_by_club", responsible: "club" }), restored: null, takedown_result: { restored: false } });
    const { first, done } = await confirmed(sets(f), WITHDRAW, { operation: "withdraw", event_id: event, publication_id: pub });
    const dialog: string = (first.result as any).preview.effects.find((e: any) => e.type === "studio_publication").dialog.join("\n");
    expect(dialog).toContain("Rücknahme");
    expect(done.status).toBe("completed");
    expect((done.result as any).state).toBe("taken_down");
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0].body).toBeUndefined();
  });

  test("withdraw stops when the order changed its state since the preview", async () => {
    const f = fake();
    let state = "submitted";
    answer(f, `GET ${BASE}/${pub}`, () => appDetail({ state }));
    const set = sets(f);
    const first = await run(set, WITHDRAW, { operation: "withdraw", event_id: event, publication_id: pub });
    const { preview_id, confirmation_token } = (first.result as any).preview;
    state = "active";
    const error = await caught(run(set, WITHDRAW, { operation: "withdraw", event_id: event, publication_id: pub, confirmation: { preview_id, confirmation_token } }));
    expect(error).toMatchObject({ code: "CONFLICT", detail: "studio_publication_state_changed" });
    expect(writes(f)).toEqual([]);
  });

  test("an order in an end state is not withdrawable, said before the confirmation", async () => {
    const f = fake();
    answer(f, `GET ${BASE}/${pub}`, appDetail({ state: "rejected" }));
    expect(await caught(run(sets(f), WITHDRAW, { operation: "withdraw", event_id: event, publication_id: pub }))).toMatchObject({ code: "CONFLICT", detail: "studio_publication_not_withdrawable" });
  });
});

describe("the service's codes become reviewed reasons with sentences de/en", () => {
  const CASES: [string, string, "PERMISSION_DENIED" | "CONFLICT", string][] = [
    [CONFIRM, "confirm", "CONFLICT", "not_confirmable"],
    [CONFIRM, "confirm", "CONFLICT", "confirmation_mismatch"],
    [CONFIRM, "confirm", "CONFLICT", "confirmation_blocked: share_missing"],
    [CONFIRM, "confirm", "CONFLICT", "activation_time_passed"],
    [CONFIRM, "confirm", "CONFLICT", "review_pending"],
    [CONFIRM, "confirm", "PERMISSION_DENIED", "reviewer_conflict"],
    [WITHDRAW, "withdraw", "CONFLICT", "not_withdrawable"],
    [WITHDRAW, "withdraw", "CONFLICT", "target_changed"],
  ];
  for (const [actionId, operation, code, service] of CASES) {
    const reason = `studio_publication_${service.split(":")[0]}`;
    test(`${operation}: ${service} gives ${reason}`, async () => {
      const f = fake();
      answer(f, `GET ${BASE}/${pub}`, appDetail(operation === "withdraw" ? { state: "active" } : {}));
      f.fails.set(`POST ${BASE}/${pub}/${operation}`, { code, detail: service });
      const set = sets(f);
      const first = await run(set, actionId, { operation, event_id: event, publication_id: pub });
      const { preview_id, confirmation_token } = (first.result as any).preview;
      const error = await caught(run(set, actionId, { operation, event_id: event, publication_id: pub, confirmation: { preview_id, confirmation_token } }));
      expect(error).toMatchObject({ code, detail: reason });
      const shown = publicToolError(toolContext, "https://mcp.example", error, "write", actionId);
      expect((shown.structuredContent as any).detail).toBe(reason);
      expect(publicReasonSentence(code, reason, "de")).toBeTruthy();
      expect(publicReasonSentence(code, reason, "en")).toBeTruthy();
    });
  }
  for (const service of ["not_previewable", "kill_switch", "rules_changed"]) {
    const reason = `studio_publication_${service}`;
    test(`preview: ${service} gives ${reason}`, async () => {
      const f = fake();
      f.fails.set(`POST ${BASE}/${pub}/preview`, { code: "CONFLICT", detail: service });
      const error = await caught(run(sets(f), PREVIEW, { operation: "preview", event_id: event, publication_id: pub }));
      expect(error).toMatchObject({ code: "CONFLICT", detail: reason });
      expect(publicReasonSentence("CONFLICT", reason, "de")).toBeTruthy();
      expect(publicReasonSentence("CONFLICT", reason, "en")).toBeTruthy();
    });
  }
  test("the connector's own reasons have sentences", () => {
    for (const reason of ["studio_publication_state_changed", "studio_publication_not_withdrawable", "studio_publication_review_pending"]) {
      expect(publicReasonSentence("CONFLICT", reason, "de")).toBeTruthy();
      expect(publicReasonSentence("CONFLICT", reason, "en")).toBeTruthy();
    }
  });
});

// publication v2 § 11.1, § 21 (Ältere Gegenseiten): the slot `rahmen` is writer stage 10. A CLI below 10 gets 409
// scaffold_neuere_formen from the service and never deletes it unnoticed.
describe("rahmen in the page skeleton, writer stage 10", () => {
  const ID = "cai.event.35.page_scaffold" as const;
  type Args = Parameters<typeof executeK8Operation>;
  const context = { club_id: club, subject_id: subject, request_id: "synthetic" } as Args[3];
  const SCAFFOLD = `/events/${event}/page-scaffold`;
  const HTML = '<main><h1 data-slot="titel"></h1><div data-slot="spiel"></div></main>';
  const RAHMEN = { kind: "rahmen", config: { app_key: "faschingsspiel", titel: "Faschingsspiel", hoehe: 600 } };
  const SLOTS = { titel: { kind: "heading", config: { text: "Faschingsgaudi" } }, spiel: RAHMEN };
  const setBase = { operation: "set", event_id: event, mode: "scaffold", html: HTML, slots: SLOTS, expected_etag: `${row}:4` };
  const stored = { id: row, event_id: event, mode: "scaffold", html: HTML, css: "", slots: SLOTS, rules_version: 10, version: 4, warnings: [] };
  const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[ID].input.safeParse({ club_id: club, ...raw }).success;
  function client(answers: Record<string, unknown>) {
    const requests: any[] = [];
    return {
      requests,
      client: {
        request: async (r: any) => {
          requests.push(r);
          const value = answers[`${r.method} ${r.path}`];
          if (value === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
          if (value instanceof Error) throw value;
          r.on_etag?.(`"${row}:4"`);
          return value;
        },
      } as unknown as Args[4],
    };
  }
  const own = { [`GET /events/${event}`]: { id: event, club_id: club, title: "Faschingsgaudi" } };

  test("the CLI knows writer stage 10; formen_stand takes 10, refuses 11", () => {
    expect(SCAFFOLD_WRITER_STAGE).toBe(10);
    expect(writerStage(10)).toBe(10);
    expect(writerStage(12)).toBe(10);
    expect(parse({ ...setBase, formen_stand: 10 })).toBe(true);
    expect(parse({ ...setBase, formen_stand: 11 })).toBe(false);
  });

  test("the schema takes rahmen with app_key, titel and hoehe or seitenverhaeltnis, poster optional; nothing else", () => {
    expect(parse(setBase)).toBe(true);
    expect(parse({ ...setBase, slots: { ...SLOTS, spiel: { kind: "rahmen", config: { ...RAHMEN.config, seitenverhaeltnis: "16:9", poster_file_id: delivery } } } })).toBe(true);
    for (const config of [
      { ...RAHMEN.config, app_key: "Fasching" }, { ...RAHMEN.config, titel: "" }, { ...RAHMEN.config, titel: "x".repeat(81) },
      { ...RAHMEN.config, hoehe: 239 }, { ...RAHMEN.config, hoehe: 901 }, { ...RAHMEN.config, hoehe: 600.5 },
      { ...RAHMEN.config, seitenverhaeltnis: "2:1" }, { ...RAHMEN.config, poster_file_id: "x" }, { ...RAHMEN.config, paket_id: "x" },
      { app_key: "faschingsspiel", titel: "Faschingsspiel" },
    ]) expect(parse({ ...setBase, slots: { ...SLOTS, spiel: { kind: "rahmen", config } } }), JSON.stringify(config)).toBe(false);
  });

  test("rahmen never in the header", () => {
    const header = { html: '<header><nav data-slot="nav"></nav><div data-slot="r"></div></header>', slots: { nav: { kind: "nav" }, r: RAHMEN } };
    expect(parse({ ...setBase, header })).toBe(false);
  });

  test("show of a stored rahmen asks for formen_stand 10; set with it sends rules_version 10", async () => {
    const shown = client({ ...own, [`GET ${SCAFFOLD}`]: stored });
    const showInput = K8_ACTION_SCHEMAS[ID].input.parse({ club_id: club, operation: "show", event_id: event }) as Args[2];
    const result = await executeK8Operation(ID, "show", showInput, context, shown.client) as any;
    expect(result.formen_stand_noetig).toBe(10);
    expect(neededWriterStage({ slots: SLOTS })).toBe(10);
    const set = client({ ...own, [`PUT ${SCAFFOLD}`]: stored });
    const setInput = K8_ACTION_SCHEMAS[ID].input.parse({ club_id: club, ...setBase, formen_stand: 10 }) as Args[2];
    await executeK8Operation(ID, "set", setInput, context, set.client);
    expect(set.requests.at(-1).body.rules_version).toBe(10);
    expect(set.requests.at(-1).body.slots.spiel).toEqual(RAHMEN);
  });

  test("a writer below 10 gets scaffold_neuere_formen and nothing is deleted", async () => {
    const refused = createConnectorError({ code: "CONFLICT", message: "x", request_id: "r", retryable: false, detail: "scaffold_neuere_formen" });
    const { client: c, requests } = client({ ...own, [`PUT ${SCAFFOLD}`]: refused });
    const input = K8_ACTION_SCHEMAS[ID].input.parse({ club_id: club, ...setBase, slots: { titel: SLOTS.titel }, html: '<main><h1 data-slot="titel"></h1></main>', formen_stand: 9 }) as Args[2];
    const error = await caught(executeK8Operation(ID, "set", input, context, c));
    expect(error).toMatchObject({ code: "CONFLICT", detail: "scaffold_neuere_formen" });
    expect(requests.filter((r) => r.method === "DELETE")).toEqual([]);
  });

  test("the club-service's refusals of rahmen reach the customer with a sentence", () => {
    for (const detail of ["scaffold_invalid: rahmen_config", "slot_kind_not_allowed"]) {
      const error = createConnectorError({ code: "VALIDATION_FAILED", message: "x", request_id: "r", retryable: false, detail });
      expect((publicToolError(toolContext, "https://mcp.example", error, "write", ID).structuredContent as any).detail).toBe(detail);
      expect(publicReasonSentence("VALIDATION_FAILED", detail, "de")).toBeTruthy();
      expect(publicReasonSentence("VALIDATION_FAILED", detail, "en")).toBeTruthy();
    }
  });
});

describe("documentation", () => {
  for (const file of ["docs/veranstaltungen.md", "docs/en/veranstaltungen.md"]) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      for (const id of ALL) expect(text).toContain(id);
      expect(text).toContain("rahmen");
    });
  }
  for (const file of ["docs/fehlerbilder.md", "docs/en/fehlerbilder.md"]) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      for (const reason of ["studio_publication_review_pending", "studio_publication_confirmation_mismatch", "studio_publication_target_changed", "studio_publication_state_changed"]) expect(text).toContain(reason);
    });
  }
});
