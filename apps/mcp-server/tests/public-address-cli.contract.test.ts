// Contract event-kurzadresse v1 (accepted 2026-12-19, DEV only), CLI part (§ 4, § 4.9):
// cai.event.51.public_address with show (GET), check (POST check, writes nothing), set (PUT, confirmed: the preview
// shows what a messenger will show, only the confirmation sends preview_confirmed: true), delete (DELETE) and the
// release of former names (DELETE, confirmed, confirm_break). The service's codes (§ 4.10) reach the caller as reasons.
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
import { PUBLIC_ADDRESS_NOTICE } from "../src/tools/event-plan/public-address.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";
import { K8_EVENT_ACTION_IDS } from "../src/tools/event-plan/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const ADDRESS = "cai.event.51.public_address" as const;

const club = "a1a1a1a1-1111-4111-8111-111111111111";
const otherClub = "a2a2a2a2-2222-4222-8222-222222222222";
const event = "b1b1b1b1-1111-4111-8111-111111111111";
const image = "b2b2b2b2-2222-4222-8222-222222222222";
const subject = "d1d1d1d1-1111-4111-8111-111111111111";
const KEY = "e1e1e1e1-1111-4111-8111-111111111111";

const BASE = `/events/${event}/public-address`;
const SET = { operation: "set", event_id: event, path: "Gründungsfest", preview_title: "Gründungsfest TEST", preview_description: "12.06.2027 · Festplatz" };

const saved = {
  event_id: event, club_id: club, path: "gruendungsfest", preview_title: "Gründungsfest TEST", preview_description: "12.06.2027 · Festplatz",
  preview_image_file_id: null, preview_confirmed_at: "2026-12-19T10:00:00+01:00", confirmed_variants: { home: { title: "Gründungsfest TEST", description: "12.06.2027 · Festplatz" } },
  variants_pending: [] as string[], subpage_names: { map: "lageplan", program: "programm", area: "bereich", moments: "momente", dj: "dj" },
  former_names: [] as never[], suggestion: { title: "Gründungsfest", description: "12.06.2027 · Festplatz" }, resolves_publicly: false, public_url: null, updated_at: "2026-12-19T10:00:00+01:00",
};
const CHECK_OK = { ok: true, normalized: { path: "gruendungsfest", subpage_names: saved.subpage_names }, problems: [] as unknown[] };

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
      if (state.answers.has(route)) return state.answers.get(route);
      if (r.method === "GET" && r.path === `/events/${event}`) return { id: event, club_id: state.eventClub, title: "Gründungsfest" };
      if (r.method === "DELETE") return null;
      throw new Error(`unexpected ${route}`);
    },
  };
  return state;
}
const answer = (f: Fake, route: string, value: unknown) => f.answers.set(route, value);
const capability = {
  subject_id: subject, member_id: "c1c1c1c1-1111-4111-8111-111111111111", club_id: club, department_ids: [], permissions: { manage_events: true, view_events: true },
  sources: [], capability_version: "E".repeat(43), generated_at: "2026-12-19T09:00:00.000Z", observed_at: "2026-12-19T09:00:00.000Z", expires_at: "2099-12-12T12:05:00.000Z",
} as any;
const toolContext = {
  request_id: "f1f1f1f1-1111-4111-8111-111111111111", surface: "mcp", provider: "anthropic", subject_id: subject,
  oauth_grant_id: "f2f2f2f2-2222-4222-8222-222222222222", club_id: club, department_id: null, scopes: ["event.write", "event.read"],
  capability_version: "E".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
} as any;
const sets = (f: Fake) => createK8ToolSets({ client: f.client, write_safety: { async execute(_request, mutation) { return mutation(); } } });
const run = (set: ReturnType<typeof sets>, input: Record<string, unknown>) =>
  set.event.execute({ action_id: ADDRESS as never, input: { club_id: club, ...input }, context: toolContext, capability_snapshot: capability, idempotency_key: KEY } as any);
const caught = async (promise: Promise<unknown>) => promise.then(() => null, (error) => error);
const writes = (f: Fake) => f.requests.filter((r) => r.method !== "GET" && !r.path.endsWith("/check"));

describe("definition: the next free number, the operations, rights and routes", () => {
  test("six operations; reads need event.read, writes event.write; set and the releases are confirmed", () => {
    expect(K8_EVENT_ACTION_IDS).toContain(ADDRESS);
    const ops = K8_ACTION_DEFINITIONS[ADDRESS].operations;
    expect(Object.keys(ops).sort()).toEqual(["check", "delete", "release_former_path", "release_former_subpage", "set", "show"]);
    expect(ops.show!.risk_class).toBe("read");
    expect(ops.check!.risk_class).toBe("read");
    expect(ops.show!.required_scopes).toEqual(["event.read"]);
    expect(ops.check!.required_scopes).toEqual(["event.read"]);
    for (const name of ["set", "delete", "release_former_path", "release_former_subpage"]) expect(ops[name]!.required_scopes).toEqual(["event.write"]);
    expect(ops.set!.execution_gate).toBe("event_confirmation");
    expect(ops.delete!.risk_class).toBe("reversible_write");
    expect(ops.release_former_path!.execution_gate).toBe("event_confirmation");
    expect(ops.release_former_subpage!.execution_gate).toBe("event_confirmation");
    for (const op of Object.values(ops)) expect(op.permission_policy.all_of).toEqual(["manage_events"]);
    expect(ops.set!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`)).toContain("PUT /events/{event_id}/public-address");
    expect(ops.release_former_subpage!.backend_routes.map((r) => `${r.method} ${r.normalized_path_template}`))
      .toContain("DELETE /events/{event_id}/public-address/former/subpage/{key}/{name}");
  });

  test("released on DEV only", () => {
    expect(DEVELOPMENT_RELEASED_ACTION_IDS.has(ADDRESS)).toBe(true);
    expect(availableIn(ADDRESS, "development")).toBe(true);
    expect(availableIn(ADDRESS, "production")).toBe(false);
  });
});

describe("input: the values of § 4.3, never preview_confirmed", () => {
  const parse = (raw: Record<string, unknown>) => K8_ACTION_SCHEMAS[ADDRESS].input.safeParse({ club_id: club, ...raw }).success;
  test("set and check take path, title, text, image, names, take_over; nothing else", () => {
    expect(parse(SET)).toBe(true);
    expect(parse({ ...SET, operation: "check" })).toBe(true);
    expect(parse({ ...SET, preview_image_file_id: image, subpage_names: { map: "plan" }, take_over: true })).toBe(true);
    expect(parse({ ...SET, preview_image_file_id: null })).toBe(true);
    expect(parse({ ...SET, preview_confirmed: true })).toBe(false);
    expect(parse({ ...SET, subpage_names: { sponsors: "x" } })).toBe(false);
    expect(parse({ ...SET, preview_title: "" })).toBe(false);
    expect(parse({ ...SET, preview_title: "x".repeat(91) })).toBe(false);
    expect(parse({ ...SET, preview_description: "x".repeat(201) })).toBe(false);
    expect(parse({ ...SET, preview_image_file_id: "kein-uuid" })).toBe(false);
  });
  test("show, delete, release: event id, name, key", () => {
    expect(parse({ operation: "show", event_id: event })).toBe(true);
    expect(parse({ operation: "delete", event_id: event })).toBe(true);
    expect(parse({ operation: "release_former_path", event_id: event, name: "sommerfest" })).toBe(true);
    expect(parse({ operation: "release_former_path", event_id: event, name: "sommerfest", confirm_break: true })).toBe(true);
    expect(parse({ operation: "release_former_path", event_id: event })).toBe(false);
    expect(parse({ operation: "release_former_subpage", event_id: event, key: "map", name: "plan" })).toBe(true);
    expect(parse({ operation: "release_former_subpage", event_id: event, key: "sponsors", name: "plan" })).toBe(false);
  });
});

describe("show and check: one read, the answer unchanged", () => {
  test("show reads GET and gives the answer; the event must belong to the club", async () => {
    const f = fake();
    answer(f, `GET ${BASE}`, saved);
    const result = await run(sets(f), { operation: "show", event_id: event });
    expect(result.status).toBe("completed");
    expect(result.result).toEqual(saved);
    expect(writes(f)).toEqual([]);
    const g = fake();
    g.eventClub = otherClub;
    const error = await caught(run(sets(g), { operation: "show", event_id: event }));
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "event_not_in_club" });
    expect(g.requests.filter((r) => r.path === BASE)).toEqual([]);
  });

  test("check posts the body without preview_confirmed and shows ok, normalized and problems unchanged", async () => {
    const f = fake();
    const problems = { ok: false, normalized: { path: "gruendungsfest", subpage_names: saved.subpage_names }, problems: [{ field: "path", code: "path_taken", reason: null }] };
    answer(f, `POST ${BASE}/check`, problems);
    const result = await run(sets(f), { ...SET, operation: "check" });
    expect(result.result).toEqual(problems);
    const sent = f.requests.find((r) => r.method === "POST");
    expect(sent.body).toEqual({ path: "Gründungsfest", preview_title: "Gründungsfest TEST", preview_description: "12.06.2027 · Festplatz" });
    expect(writes(f)).toEqual([]);
  });
});

describe("set: preview first, writing only with the confirmation", () => {
  test("the call writes nothing and shows the pages, the image, the replacement card and the notice word for word", async () => {
    const f = fake();
    answer(f, `POST ${BASE}/check`, CHECK_OK);
    const result = await run(sets(f), SET);
    expect(result.status).toBe("confirmation_required");
    expect(writes(f)).toEqual([]);
    const shown = (result.result as any).preview;
    const effect = shown.effects.find((e: any) => e.type === "public_address");
    expect(effect.address_path).toBe("/gruendungsfest");
    expect(effect.pages.map((p: any) => `${p.page} ${p.address} | ${p.title}`)).toEqual([
      "home /gruendungsfest | Gründungsfest TEST",
      "map /gruendungsfest/lageplan | Lageplan · Gründungsfest TEST",
      "program /gruendungsfest/programm | Programm · Gründungsfest TEST",
      "moments /gruendungsfest/momente | Momente · Gründungsfest TEST",
      "dj /gruendungsfest/dj | DJ · Gründungsfest TEST",
    ]);
    expect(effect.fallback_card).toBe(true);
    expect(effect.notice).toBe(PUBLIC_ADDRESS_NOTICE);
    expect(effect.preview_image).toContain("erzeugte Karte");
    expect(shown.safe_summary).toContain("öffentlich");
  });

  test("a chosen image is named in the preview", async () => {
    const f = fake();
    answer(f, `POST ${BASE}/check`, CHECK_OK);
    const result = await run(sets(f), { ...SET, preview_image_file_id: image });
    const effect = (result.result as any).preview.effects.find((e: any) => e.type === "public_address");
    expect(effect.preview_image).toContain(image);
  });

  test("the confirmation sends the whole address with preview_confirmed true, once", async () => {
    const f = fake();
    answer(f, `POST ${BASE}/check`, CHECK_OK);
    answer(f, `PUT ${BASE}`, saved);
    const set = sets(f);
    const first = await run(set, { ...SET, preview_image_file_id: image, take_over: true });
    const { preview_id, confirmation_token } = (first.result as any).preview;
    const done = await run(set, { ...SET, preview_image_file_id: image, take_over: true, confirmation: { preview_id, confirmation_token } });
    expect(done.status).toBe("completed");
    expect(done.result).toEqual(saved);
    expect(writes(f)).toHaveLength(1);
    expect(writes(f)[0].body).toEqual({
      path: "Gründungsfest", preview_title: "Gründungsfest TEST", preview_description: "12.06.2027 · Festplatz",
      preview_image_file_id: image, take_over: true, preview_confirmed: true,
    });
  });

  test("a confirmation of changed values is refused and writes nothing", async () => {
    const f = fake();
    answer(f, `POST ${BASE}/check`, CHECK_OK);
    const set = sets(f);
    const first = await run(set, SET);
    const { preview_id, confirmation_token } = (first.result as any).preview;
    const error = await caught(run(set, { ...SET, preview_title: "Anderer Titel", confirmation: { preview_id, confirmation_token } }));
    expect(error).not.toBeNull();
    expect(writes(f)).toEqual([]);
  });

  test("an answer that does not show the address saved is no success", async () => {
    const f = fake();
    answer(f, `POST ${BASE}/check`, CHECK_OK);
    answer(f, `PUT ${BASE}`, { ...saved, preview_confirmed_at: null });
    const set = sets(f);
    const first = await run(set, SET);
    const { preview_id, confirmation_token } = (first.result as any).preview;
    const error = await caught(run(set, { ...SET, confirmation: { preview_id, confirmation_token } }));
    expect(error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  test("a problem of the check is refused before the confirmation, with its reason", async () => {
    const f = fake();
    answer(f, `POST ${BASE}/check`, { ok: false, normalized: { path: "admin", subpage_names: saved.subpage_names }, problems: [{ field: "path", code: "name_reserved", reason: null }] });
    const error = await caught(run(sets(f), { ...SET, path: "admin" }));
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "public_address_name_reserved" });
    expect(writes(f)).toEqual([]);
  });

  test("an event of another club is refused before anything is sent", async () => {
    const f = fake();
    f.eventClub = otherClub;
    const error = await caught(run(sets(f), SET));
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", detail: "event_not_in_club" });
    expect(f.requests.filter((r) => r.path.startsWith(BASE))).toEqual([]);
  });
});

describe("delete and the release of former names", () => {
  test("delete sends one DELETE and answers deleted", async () => {
    const f = fake();
    const result = await run(sets(f), { operation: "delete", event_id: event });
    expect(result.result).toEqual({ deleted: true, id: event });
    expect(writes(f).map((r) => `${r.method} ${r.path}`)).toEqual([`DELETE ${BASE}`]);
  });

  test("release_former_path: preview first, then DELETE with confirm_break only when asked", async () => {
    const f = fake();
    const set = sets(f);
    const input = { operation: "release_former_path", event_id: event, name: "sommerfest", confirm_break: true };
    const first = await run(set, input);
    expect(first.status).toBe("confirmation_required");
    expect(writes(f)).toEqual([]);
    const { preview_id, confirmation_token } = (first.result as any).preview;
    const done = await run(set, { ...input, confirmation: { preview_id, confirmation_token } });
    expect(done.status).toBe("completed");
    expect(writes(f).map((r) => `${r.method} ${r.path}`)).toEqual([`DELETE ${BASE}/former/path/sommerfest`]);
    expect(writes(f)[0].query).toEqual({ confirm_break: "true" });
  });

  test("release_former_subpage names the key; without confirm_break no query", async () => {
    const f = fake();
    const set = sets(f);
    const input = { operation: "release_former_subpage", event_id: event, key: "map", name: "plan" };
    const first = await run(set, input);
    const { preview_id, confirmation_token } = (first.result as any).preview;
    await run(set, { ...input, confirmation: { preview_id, confirmation_token } });
    expect(writes(f).map((r) => `${r.method} ${r.path}`)).toEqual([`DELETE ${BASE}/former/subpage/map/plan`]);
    expect(writes(f)[0].query).toBeUndefined();
  });
});

describe("§ 4.10: the service's codes become reviewed reasons", () => {
  const CASES: [string, "PERMISSION_DENIED" | "CONFLICT" | "VALIDATION_FAILED", string][] = [
    ["public_address_disabled", "PERMISSION_DENIED", "public_address_disabled"],
    ["take_over_forbidden", "PERMISSION_DENIED", "public_address_take_over_forbidden"],
    ["path_taken", "CONFLICT", "public_address_path_taken"],
    ["path_former_reserved", "CONFLICT", "public_address_path_former_reserved"],
    ["subpage_name_duplicate", "CONFLICT", "public_address_subpage_name_duplicate"],
    ["former_name_recent", "CONFLICT", "public_address_former_name_recent"],
    ["name_invalid", "VALIDATION_FAILED", "public_address_name_invalid"],
    ["name_reserved", "VALIDATION_FAILED", "public_address_name_reserved"],
    ["preview_text_invalid", "VALIDATION_FAILED", "public_address_preview_text_invalid"],
    ["preview_not_confirmed", "VALIDATION_FAILED", "public_address_preview_not_confirmed"],
    ["preview_image_invalid: file_not_public", "VALIDATION_FAILED", "public_address_preview_image_invalid"],
    ["public_address_root_only", "VALIDATION_FAILED", "public_address_root_only"],
    ["public_address_limit", "VALIDATION_FAILED", "public_address_limit"],
    ["body_invalid", "VALIDATION_FAILED", "public_address_body_invalid"],
  ];
  for (const [service, code, reason] of CASES) {
    test(`${service} gives ${reason} with sentences in both languages`, async () => {
      const f = fake();
      answer(f, `POST ${BASE}/check`, CHECK_OK);
      f.fails.set(`PUT ${BASE}`, { code, detail: service });
      const set = sets(f);
      const first = await run(set, SET);
      const { preview_id, confirmation_token } = (first.result as any).preview;
      const error = await caught(run(set, { ...SET, confirmation: { preview_id, confirmation_token } }));
      expect(error).toMatchObject({ code, detail: reason });
      const shown = publicToolError(toolContext, "https://mcp.example", error, "write", ADDRESS);
      expect((shown.structuredContent as any).detail).toBe(reason);
      expect(publicReasonSentence(code, reason, "de")).toBeTruthy();
      expect(publicReasonSentence(code, reason, "en")).toBeTruthy();
    });
  }
});

describe("documentation", () => {
  for (const file of ["docs/veranstaltungen.md", "docs/en/veranstaltungen.md"]) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      expect(text).toContain(ADDRESS);
      expect(text).toContain("release_former_subpage");
    });
  }
  for (const file of ["docs/fehlerbilder.md", "docs/en/fehlerbilder.md"]) {
    test(file, () => {
      const text = readFileSync(resolve(repo, file), "utf8");
      for (const reason of ["public_address_path_taken", "public_address_name_reserved", "public_address_former_name_recent"]) expect(text).toContain(reason);
    });
  }
});
