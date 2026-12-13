import { describe, expect, test } from "bun:test";

import { createComvenioApiClient } from "@comvenio/comvenio-client";
import { createConnectorError, isConnectorError, type JsonValue } from "@comvenio/connector-contracts";

import { K7_ACTION_DEFINITIONS, K7_ACTION_SCHEMAS } from "../src/tools/identity-club-member-team-role/index.ts";

// Contract club-data-read v1 § 4.4: the club releases its data for Comvenio Studio over OAuth.
// club.studio_share.get -> cai.club.42.studio_share_get, .set -> 43, .revoke -> 44 (41 is event_copy_defaults).
const clubId = "11111111-1111-4111-8111-111111111111";
const userId = "44444444-4444-4444-8444-444444444444";
const shareId = "22222222-2222-4222-8222-222222222222";
const otherShare = "33333333-3333-4333-8333-333333333333";
const snapshotId = "55555555-5555-4555-8555-555555555555";
const fileId = "66666666-6666-4666-8666-666666666666";
const space = "festseite-demo";
const PATH = `/clubs/${clubId}/studio-data-share`;
const GET = "cai.club.42.studio_share_get" as const;
const SET = "cai.club.43.studio_share_set" as const;
const REVOKE = "cai.club.44.studio_share_revoke" as const;

type Call = { method: string; service: string; path: string; body?: JsonValue; on_error_detail?: (status: number, detail: JsonValue) => void };
const context = { club_id: clubId, subject_id: userId, request_id: "a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0" };

// The four statements of the dialog (§ 4.4), as the contract words them, without its paragraph signs.
const RECIPIENT = `Empfänger: Comvenio Studio (Produkt von TES), Bereich \`${space}\`.`;
const SCOPE = "Umfang: Studio liest nur, was Comvenio ohne Anmeldung ausgibt und was eure Schalter für Homepage, Termine und News öffentlich stellen. "
  + "Freitexte, Anreise und Bilder können Personen erkennbar machen.";
const COPIES = "Kopien: Studio kann einen festen Stand (Snapshot) samt Bildern als Kopie speichern, um eine Präsentation abzunehmen.";
const REVOCATION = "Widerruf: Nach dem Widerruf liest Studio nichts mehr; offene Ansichten in Studio enden spätestens nach 60 Sekunden; "
  + "gespeicherte Snapshots zeigt Studio nicht mehr an. Eine spätere neue Freigabe macht alte Snapshots nicht wieder sichtbar.";
const ALL_SOURCES = ["club_profile", "events", "event", "program", "areas", "festival_head", "travel", "faq", "sponsors", "menu", "news"];

const share = (over: Record<string, unknown> = {}) => ({
  id: shareId, club_id: clubId, recipient: "comvenio_studio", studio_space_id: space, sources: ["events", "program"],
  register_version: "v1", replaces_share_id: null, granted_by: userId, granted_at: "2026-12-13T10:00:00Z",
  revoked_by: null, revoked_at: null, end_reason: null, note: "Festseite", ...over,
});
const overview = (active: unknown) => ({ active, history: [], snapshots: [] });

function refuse(call: Call, status: number, detail: JsonValue | null, code: Parameters<typeof createConnectorError>[0]["code"], shown?: string): never {
  if (detail !== null) call.on_error_detail?.(status, detail);
  throw createConnectorError({ code, message: "abgelehnt", request_id: context.request_id, retryable: false, ...(shown ? { detail: shown } : {}) });
}

async function tools() {
  return import("../src/tools/identity-club-member-team-role/handlers.ts");
}

function gateway(answer: (call: Call) => unknown) {
  const calls: Call[] = [];
  return { calls, client: { request: async (call: Call) => { calls.push(call); return answer(call); } } };
}

async function prepare(id: typeof SET | typeof REVOKE, raw: Record<string, unknown>, answer: (call: Call) => unknown) {
  const { K7_CONFIRMATION_PREPARERS } = await tools();
  const { calls, client } = gateway(answer);
  const input = K7_ACTION_SCHEMAS[id].input.parse(raw) as JsonValue;
  const prepared = await K7_CONFIRMATION_PREPARERS[id]!(input, context as never, client as never);
  return { calls, prepared };
}

async function run(id: typeof GET | typeof SET | typeof REVOKE, raw: Record<string, unknown>, answer: (call: Call) => unknown, bound?: Record<string, JsonValue>) {
  const { K7_ACTION_HANDLERS } = await tools();
  const { calls, client } = gateway(answer);
  const input = K7_ACTION_SCHEMAS[id].input.parse(raw) as JsonValue;
  const raw_ = await K7_ACTION_HANDLERS[id]!(input, context as never, client as never, bound);
  return { calls, result: K7_ACTION_SCHEMAS[id].output.parse(raw_) as Record<string, unknown> };
}

async function failure(promise: Promise<unknown>): Promise<{ code: string; message: string; detail?: string; error: unknown }> {
  try {
    await promise;
  } catch (error) {
    return isConnectorError(error)
      ? { code: error.code, message: error.message, detail: error.detail, error }
      : { code: "other", message: String(error), error };
  }
  return { code: "not refused", message: "", error: null };
}

const setInput = (over: Record<string, unknown> = {}) => ({ club_id: clubId, studio_space_id: space, sources: ["program", "events"], ...over });

describe("definitions (club-data-read v1 § 4.3, § 4.4)", () => {
  test("three club actions on the routes of the club-service, manage_club_settings", () => {
    const routes = (id: keyof typeof K7_ACTION_DEFINITIONS) =>
      K7_ACTION_DEFINITIONS[id].backend_routes.map((r) => [r.method, r.service, r.normalized_path_template]);
    const route = "/clubs/{club_id}/studio-data-share";
    expect(routes(GET)).toEqual([["GET", "club", route]]);
    expect(routes(SET)).toEqual([["GET", "club", route], ["PUT", "club", route]]);
    expect(routes(REVOKE)).toEqual([["GET", "club", route], ["DELETE", "club", route]]);
    for (const id of [GET, SET, REVOKE]) {
      expect(K7_ACTION_DEFINITIONS[id].domain).toBe("club");
      expect(K7_ACTION_DEFINITIONS[id].permission_policy.all_of).toEqual(["manage_club_settings"]);
    }
    expect(K7_ACTION_DEFINITIONS[GET].risk_class).toBe("read");
    expect(K7_ACTION_DEFINITIONS[GET].required_scopes).toEqual(["club.read"]);
    for (const id of [SET, REVOKE]) {
      expect(K7_ACTION_DEFINITIONS[id].risk_class).toBe("critical_write");
      expect(K7_ACTION_DEFINITIONS[id].confirmation).toBe("required");
      expect(K7_ACTION_DEFINITIONS[id].required_scopes).toEqual(["club.read", "admin.write"]);
    }
  });

  test("input is strict: space pattern, sources of the register v1, note up to 200", () => {
    const input = K7_ACTION_SCHEMAS[SET].input;
    expect(() => input.parse(setInput({ sources: ALL_SOURCES, note: "x".repeat(200) }))).not.toThrow();
    for (const bad of [
      setInput({ studio_space_id: "Fest" }),
      setInput({ studio_space_id: "-fest" }),
      setInput({ studio_space_id: "ab" }),
      setInput({ studio_space_id: `a${"b".repeat(64)}` }),
      setInput({ sources: [] }),
      setInput({ sources: ["members"] }),
      setInput({ sources: ["events", "events"] }),
      setInput({ note: "x".repeat(201) }),
      setInput({ recipient: "other" }),
    ]) {
      expect(() => input.parse(bad)).toThrow();
    }
    expect(() => K7_ACTION_SCHEMAS[GET].input.parse({ club_id: clubId, space })).toThrow();
    expect(() => K7_ACTION_SCHEMAS[REVOKE].input.parse({ club_id: clubId, share_id: shareId })).toThrow();
  });
});

describe("cai.club.42.studio_share_get", () => {
  test("reads active release, history and snapshot proofs", async () => {
    const proof = {
      snapshot_id: snapshotId, share_id: shareId, register_version: "v1", sources: ["events"], taken_at: "2026-12-13T10:01:00Z",
      completed_at: "2026-12-13T10:01:02Z", studio_ref: "abnahme-1", content_sha256: "a".repeat(64),
      files: [{ file_id: fileId, sha256: "b".repeat(64), size: 1200, content_type: "image/webp" }],
    };
    const ended = share({ id: otherShare, revoked_at: "2026-12-12T10:00:00Z", revoked_by: userId, end_reason: "replaced" });
    const { calls, result } = await run(GET, { club_id: clubId }, () => ({ active: share(), history: [ended], snapshots: [proof] }));
    expect(calls.map((c) => [c.method, c.service, c.path])).toEqual([["GET", "club", PATH]]);
    expect((result.active as Record<string, unknown>).studio_space_id).toBe(space);
    expect((result.history as unknown[])).toHaveLength(1);
    expect((result.snapshots as Array<Record<string, unknown>>)[0]!.files).toEqual(proof.files);
  });

  test("no release: active is null", async () => {
    const { result } = await run(GET, { club_id: clubId }, () => overview(null));
    expect(result.active).toBeNull();
  });
});

describe("cai.club.43.studio_share_set", () => {
  test("the preview names recipient, sources, scope, copies and revocation (§ 4.4 dialog)", async () => {
    const { calls, prepared } = await prepare(SET, setInput(), () => overview(null));
    expect(calls.map((c) => [c.method, c.path])).toEqual([["GET", PATH]]);
    expect(prepared.bound).toEqual({ active_share_id: null });
    expect(prepared.safe_summary).toBe(
      "Gibt Daten des Vereins für Comvenio Studio frei. "
      + `${RECIPIENT} Quellen: events, program. ${SCOPE} ${COPIES} ${REVOCATION}`,
    );
  });

  test("the preview names what happens to an active release", async () => {
    const same = await prepare(SET, setInput(), () => overview(share({ sources: ["events"] })));
    expect(same.prepared.safe_summary).toContain("Ersetzt die bestehende Freigabe für diesen Bereich (bisher: events).");
    expect(same.prepared.bound).toEqual({ active_share_id: shareId });
    const other = await prepare(SET, setInput(), () => overview(share({ studio_space_id: "alter-bereich" })));
    expect(other.prepared.safe_summary).toContain(
      "Widerruft die bestehende Freigabe für Bereich `alter-bereich`; deren Snapshots zeigt Studio nicht mehr an.",
    );
  });

  test("the longest preview stays within the 1000 characters of a confirmation", async () => {
    const longSpace = `a${"b".repeat(63)}`;
    const { prepared } = await prepare(SET, setInput({ studio_space_id: longSpace, sources: ALL_SOURCES }),
      () => overview(share({ studio_space_id: `c${"d".repeat(63)}` })));
    expect(prepared.safe_summary.length).toBeLessThanOrEqual(1_000);
    expect(prepared.safe_summary).toContain(ALL_SOURCES.join(", "));
  });

  test("confirmation checks the release is unchanged, then PUTs the body", async () => {
    const { calls, result } = await run(SET, setInput({ note: "Festseite" }), (call) => (call.method === "GET" ? overview(null) : share()),
      { active_share_id: null });
    expect(calls.map((c) => [c.method, c.path])).toEqual([["GET", PATH], ["PUT", PATH]]);
    expect(calls[1]!.body).toEqual({ studio_space_id: space, sources: ["program", "events"], note: "Festseite" });
    expect(result.id).toBe(shareId);
  });

  test("a release changed since the preview: CONFLICT share_changed, nothing sent", async () => {
    const { client, calls } = gateway(() => overview(share({ id: otherShare })));
    const { K7_ACTION_HANDLERS } = await tools();
    const input = K7_ACTION_SCHEMAS[SET].input.parse(setInput()) as JsonValue;
    const out = await failure(K7_ACTION_HANDLERS[SET]!(input, context as never, client as never, { active_share_id: shareId }));
    expect([out.code, out.detail]).toEqual(["CONFLICT", "share_changed"]);
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  });

  test("without the record of the preview nothing is sent", async () => {
    let sent = 0;
    const out = await failure(run(SET, setInput(), () => { sent++; return {}; }));
    expect(out.code).toBe("CONFIRMATION_MISMATCH");
    expect(sent).toBe(0);
  });
});

describe("cai.club.44.studio_share_revoke", () => {
  test("the preview names the space and the effect of the revocation", async () => {
    const { prepared } = await prepare(REVOKE, { club_id: clubId }, () => overview(share()));
    expect(prepared.bound).toEqual({ share_id: shareId, studio_space_id: space });
    expect(prepared.safe_summary).toBe(
      "Widerruft die Freigabe der Vereinsdaten für Comvenio Studio. "
      + `${RECIPIENT} Quellen bisher: events, program. ${REVOCATION}`,
    );
  });

  test("no active release: NOT_FOUND share_not_found already in the preview", async () => {
    const out = await failure(prepare(REVOKE, { club_id: clubId }, () => overview(null)));
    expect([out.code, out.detail]).toEqual(["NOT_FOUND", "share_not_found"]);
  });

  test("confirmation DELETEs and names what was revoked", async () => {
    const { calls, result } = await run(REVOKE, { club_id: clubId }, (call) => (call.method === "GET" ? overview(share()) : null),
      { share_id: shareId, studio_space_id: space });
    expect(calls.map((c) => [c.method, c.path])).toEqual([["GET", PATH], ["DELETE", PATH]]);
    expect(result).toEqual({ revoked: true, share_id: shareId, studio_space_id: space });
  });

  test("a release changed since the preview: CONFLICT share_changed, no DELETE", async () => {
    for (const now of [overview(null), overview(share({ id: otherShare }))]) {
      const { client, calls } = gateway(() => now);
      const { K7_ACTION_HANDLERS } = await tools();
      const input = K7_ACTION_SCHEMAS[REVOKE].input.parse({ club_id: clubId }) as JsonValue;
      const out = await failure(K7_ACTION_HANDLERS[REVOKE]!(input, context as never, client as never, { share_id: shareId, studio_space_id: space }));
      expect([out.code, out.detail]).toEqual(["CONFLICT", "share_changed"]);
      expect(calls.map((c) => c.method)).toEqual(["GET"]);
    }
  });

  test("answer lost after the DELETE: the release decides what is reported", async () => {
    const bound = { share_id: shareId, studio_space_id: space };
    let gets = 0;
    const lost = (after: unknown) => (call: Call) => {
      if (call.method === "DELETE") refuse(call, 0, null, "UPSTREAM_TIMEOUT");
      gets++;
      return gets === 1 ? overview(share()) : after;
    };
    const gone = await run(REVOKE, { club_id: clubId }, lost(overview(null)), bound);
    expect(gone.result).toEqual({ revoked: true, share_id: shareId, studio_space_id: space });
    gets = 0;
    const still = await failure(run(REVOKE, { club_id: clubId }, lost(overview(share())), bound));
    expect(still.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(still.message).toContain("besteht weiterhin");
  });

  test("without the record of the preview nothing is sent", async () => {
    let sent = 0;
    const out = await failure(run(REVOKE, { club_id: clubId }, () => { sent++; return {}; }));
    expect(out.code).toBe("CONFIRMATION_MISMATCH");
    expect(sent).toBe(0);
  });
});

describe("refusals of the club-service reach the customer as reviewed codes", () => {
  const gatewayContext = {
    request_id: context.request_id, surface: "mcp", provider: "anthropic", subject_id: userId,
    oauth_grant_id: "77777777-7777-4777-8777-777777777777", club_id: clubId, department_id: null,
    scopes: ["club.read", "admin.write"], capability_version: null, locale: "de-DE", timezone: "Europe/Berlin",
  };

  test("the client reads {\"detail\": {\"error\": \"<code>\"}} like a coded detail", async () => {
    for (const [status, code, expected] of [
      [409, "space_taken", "CONFLICT"],
      [422, "share_source_unknown", "VALIDATION_FAILED"],
      [422, "source_unknown", "VALIDATION_FAILED"],
      [404, "share_not_found", "NOT_FOUND"],
    ] as const) {
      const client = createComvenioApiClient(
        { gatewayBaseUrl: "https://api.example.invalid" },
        { fetch: async () => new Response(JSON.stringify({ detail: { error: code } }), { status }) },
      );
      const out = await failure(client.request({ method: "PUT", service: "club", path: PATH, context: gatewayContext as never }));
      expect([out.code, out.detail]).toEqual([expected, code]);
    }
  });

  async function published(error: unknown, actionId: string) {
    const { publicToolError } = await import("../src/public-tool-error.ts");
    const answer = publicToolError({ request_id: "req", scopes: ["admin.write"] } as never, "https://example.invalid", error, "write", actionId);
    return {
      text: (answer.content[0] as { text: string }).text,
      detail: (answer.structuredContent as Record<string, unknown>).detail,
    };
  }
  const coded = (code: Parameters<typeof createConnectorError>[0]["code"], detail: string) =>
    createConnectorError({ code, message: "intern", detail, request_id: "req", retryable: false });

  test("space_taken, share_source_unknown, source_unknown and share_changed pass with their sentence", async () => {
    for (const [code, detail, words] of [
      ["CONFLICT", "space_taken", "gehört schon einem anderen Verein"],
      ["VALIDATION_FAILED", "share_source_unknown", "nicht im Register"],
      ["VALIDATION_FAILED", "source_unknown", "noch nicht angeboten"],
      ["CONFLICT", "share_changed", "Vorschau neu erzeugen"],
    ] as const) {
      const out = await published(coded(code, detail), SET);
      expect(out.detail).toBe(detail);
      expect(out.text).toContain(words);
    }
  });

  test("share_not_found names the missing release and its reason for the revocation", async () => {
    const out = await published(coded("NOT_FOUND", "share_not_found"), REVOKE);
    expect(out.detail).toBe("share_not_found");
    expect(out.text).toContain("keine aktive Freigabe für Comvenio Studio");
    expect(out.text).toContain("Grund: share_not_found");
    // Another 404 of the revocation keeps the catalog sentence.
    expect((await published(coded("NOT_FOUND", "club_not_found"), REVOKE)).detail).toBeUndefined();
  });
});
