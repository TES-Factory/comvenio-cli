// Guest club flow on the test festival (DEV, 2026-12-10):
// 1. An invitation of a Comvenio club passed the preview and failed only at the confirmation
//    with a bare PERMISSION_DENIED. The service's reason (403 "Vereine müssen in derselben
//    Gemeinschaft oder befreundet sein") is a fixed sentence about the two clubs' relation, not
//    about a right or an object of another club: it reaches the caller, and the preview checks
//    the condition before anything is confirmed.
// 2. `mine` names the notice version `privacy_notice.text_version`, `respond` takes it as
//    `privacy_notice_version`: the refusal says where the value comes from.
// 3. RATE_LIMITED names the real waiting time (retry_after_seconds), not "one minute".
import { describe, expect, test } from "bun:test";
import { createConnectorError, renderPublicError } from "@comvenio/connector-contracts";

import type { RequestContext } from "@comvenio/connector-contracts";
import type { CapabilitySnapshot } from "../../../packages/auth/src/index.ts";
import { publicToolError } from "../src/public-tool-error.ts";
import { K8_ACTION_DEFINITIONS } from "../src/tools/event-plan/definitions.ts";
import { executeK8Operation } from "../src/tools/event-plan/handlers.ts";
import { buildEventPreview } from "../src/tools/event-plan/preview.ts";
import { K8_ACTION_SCHEMAS } from "../src/tools/event-plan/schemas.ts";
import { createK8ToolSets } from "../src/tools/event-plan/tool-sets.ts";

type Args = Parameters<typeof executeK8Operation>;
const club = "11111111-1111-4111-8111-111111111111";
const otherClub = "44444444-4444-4444-8444-444444444444";
const fest = "22222222-2222-4222-8222-222222222222";
const guestClub = "33333333-3333-4333-8333-333333333333";
const GC = "cai.event.29.guest_club_list_invite_resend_update_cancel_respond" as const;
const FEST = `/events/${fest}`;
const NOT_CONNECTED = "Vereine müssen in derselben Gemeinschaft oder befreundet sein";
const context = { club_id: club, subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", request_id: "synthetic", scopes: ["event.write"] } as Args[3];

function fakeClient(answers: Record<string, unknown>) {
  const requests: any[] = [];
  const client = {
    request: async (r: any) => {
      requests.push(r);
      const answer = answers[`${r.method} ${r.path}`];
      if (answer === undefined) throw new Error(`unexpected ${r.method} ${r.path}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Args[4];
  return { client, requests };
}

const ownFest = { [`GET ${FEST}`]: { id: fest, title: "FEST-SIM Sommerfest", club_id: club } };

function previewOf(guest: Record<string, unknown>, answers: Record<string, unknown>) {
  const definition = K8_ACTION_DEFINITIONS[GC];
  const input = K8_ACTION_SCHEMAS[GC].input.parse({ club_id: club, operation: "invite", event_id: fest, guest_club: guest });
  const { client, requests } = fakeClient(answers);
  return { promise: buildEventPreview(definition, definition.operations.invite!, input as never, context, client), requests };
}

describe("the reason of a refused invitation reaches the caller", () => {
  const snapshot = (): CapabilitySnapshot => ({
    subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", member_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", club_id: club, department_ids: [],
    permissions: { manage_events: true, view_events: true },
    sources: [{ permission_key: "manage_events", allowed: true, scope: "club", department_id: null, assignment_type: "direct" }],
    capability_version: "A".repeat(43), generated_at: new Date().toISOString(), observed_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString(),
  } as CapabilitySnapshot);
  const toolContext = (): RequestContext => ({
    request_id: "77777777-7777-4777-8777-777777777777", surface: "mcp", provider: "anthropic",
    subject_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", oauth_grant_id: "88888888-8888-4888-8888-888888888888",
    club_id: club, department_id: null, scopes: ["event.read", "event.write"], capability_version: "A".repeat(43), locale: "de-DE", timezone: "Europe/Berlin",
  } as RequestContext);

  async function refusedList(detail: string) {
    const sets = createK8ToolSets({
      client: {
        request: async (r: any) => {
          if (r.path === FEST) return { id: fest, club_id: club };
          throw createConnectorError({ code: "PERMISSION_DENIED", message: "x", detail, request_id: "r", retryable: false });
        },
      } as never,
    });
    return sets.event.execute({ action_id: GC, input: { club_id: club, operation: "list", event_id: fest }, context: toolContext(), capability_snapshot: snapshot() }).then(() => null, (e) => e);
  }

  test("the tool set keeps the service's reason on the refusal", async () => {
    const error = await refusedList(NOT_CONNECTED);
    expect(error?.code).toBe("PERMISSION_DENIED");
    expect(error?.detail).toBe(NOT_CONNECTED);
  });

  test("the fixed sentence is shown as the reason, in text and structured content", async () => {
    const result = publicToolError(context as never, "https://example.invalid", await refusedList(NOT_CONNECTED), "write", GC);
    expect((result.content[0] as { text: string }).text).toContain(`Grund: ${NOT_CONNECTED}`);
    expect((result.structuredContent as { detail?: string }).detail).toBe(NOT_CONNECTED);
  });

  test("any other refusal text stays cut", async () => {
    const result = publicToolError(context as never, "https://example.invalid", await refusedList("Keine Berechtigung für Verein TSV Beispiel"), "write", GC);
    expect(JSON.stringify(result)).not.toContain("TSV Beispiel");
  });
});

describe("the preview of an invitation checks friendship or community first", () => {
  test("not connected: refused with the fixed sentence before any confirmation", async () => {
    const { promise, requests } = previewOf({ invited_club_id: otherClub, address_source: "comvenio_directory" }, {
      ...ownFest, "GET /friendships/check": { are_friends: false, in_same_community: false, can_interact: false, friendship_id: null },
    });
    const error = await promise.then(() => null, (e) => e);
    expect(error?.code).toBe("PERMISSION_DENIED");
    expect(error?.detail).toBe(NOT_CONNECTED);
    const check = requests.find((r) => r.path === "/friendships/check");
    expect(check.service).toBe("club");
    expect(check.query).toEqual({ club_id_a: club, club_id_b: otherClub });
  });

  test("friends or in the same community: the preview is built", async () => {
    const { promise } = previewOf({ invited_club_id: otherClub, address_source: "comvenio_directory" }, {
      ...ownFest, "GET /friendships/check": { are_friends: true, in_same_community: false, can_interact: true, friendship_id: guestClub },
    });
    const preview = await promise;
    expect(preview.subject).toContain("FEST-SIM");
  });

  test("an external guest club by e-mail needs no check", async () => {
    const { promise, requests } = previewOf({ external_email: "vorstand@fest-sim.de", external_club_name: "FEST-SIM Gast", response_deadline: "2027-06-01T00:00:00Z", address_source: "club_website" }, ownFest);
    await promise;
    expect(requests.some((r) => r.path === "/friendships/check")).toBe(false);
  });

  test("the invite operation declares the friendship check as a preflight read", () => {
    const routes = K8_ACTION_DEFINITIONS[GC].operations.invite!.backend_routes;
    expect(routes.some((r) => r.method === "GET" && r.service === "club" && r.normalized_path_template === "/friendships/check")).toBe(true);
  });
});

describe("respond names where the notice version comes from", () => {
  test("switching on without versions names privacy_notice.text_version from mine", async () => {
    const input = K8_ACTION_SCHEMAS[GC].input.parse({ club_id: club, operation: "respond", event_id: fest, guest_club_id: guestClub, response: { accept: true, table_public: true } });
    const { client } = fakeClient({});
    const error = await executeK8Operation(GC, "respond", input as never, context, client).then(() => null, (e) => e);
    expect(error?.code).toBe("VALIDATION_FAILED");
    expect(error?.message).toContain("privacy_notice.text_version");
    // the customer sees the catalog sentence of the reason: it names the field of mine too
    const shown = publicToolError(context as never, "https://example.invalid", error, "write", GC);
    expect((shown.content[0] as { text: string }).text).toContain("privacy_notice.text_version");
  });
});

describe("RATE_LIMITED names the real waiting time", () => {
  const limited = (seconds?: number) => createConnectorError({
    code: "RATE_LIMITED", message: "Das sichere Nutzungslimit ist erreicht.", request_id: "r", retryable: true,
    ...(seconds === undefined ? {} : { retry_after_seconds: seconds }),
  });

  test("the catalog no longer promises one minute", () => {
    const rendered = renderPublicError({ code: "RATE_LIMITED", lang: "de" });
    expect(rendered.cause).not.toContain("nach einer Minute");
  });

  test("with retry_after_seconds the text names the wait in minutes", () => {
    const result = publicToolError(context as never, "https://example.invalid", limited(5400), "write");
    expect((result.content[0] as { text: string }).text).toContain("90 Minuten");
    expect((result.structuredContent as { retry_after_seconds?: number }).retry_after_seconds).toBe(5400);
  });

  test("short waits are named in seconds", () => {
    const rendered = renderPublicError({ code: "RATE_LIMITED", lang: "de", retry_after_seconds: 42 });
    expect(rendered.cause).toContain("42 Sekunden");
    expect(renderPublicError({ code: "RATE_LIMITED", lang: "en", retry_after_seconds: 3600 }).cause).toContain("60 minutes");
  });
});
